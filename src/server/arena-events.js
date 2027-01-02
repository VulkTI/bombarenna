'use strict';

/*
 * Eventos da arena por rodada — servidor autoritativo.
 *
 * Cronograma (derivado do tempo limite em shared/rules.js):
 *  - fechamento em anéis (vermelho): começa em T/3 e termina em 2T/3;
 *  - eventos especiais do mapa (`room.events.specs/kinds`, lista vinda de
 *    shared/maps.js; podem coexistir na mesma rodada e cada um tem plano e
 *    estado próprios):
 *      · 'voltaic-gem' → Raio da Arena Voltaica (Arena Voltaica): marcação
 *                        de 2 s no bloco alvo e impacto sempre em cruz de
 *                        alcance 1 (alvo + 4 vizinhos ortogonais recortados
 *                        no mapa, inclusive em arena pequena) — cronograma
 *                        em buildBoltSchedule(limitMs, difficulty); `plan`
 *                        guarda as marcações.
 *      · 'meadow-gust' → Rajada de Vento (Campos Gramados, primário/legado):
 *                        rajadas aleatórias (buildGustSchedule) que empurram
 *                        todos os jogadores vivos para a esquerda, respeitando
 *                        paredes/tijolos/bombas; `plan` guarda as rajadas.
 *      · 'borboleta-ladra' → Borboleta Ladra de Bombas (Campos Gramados,
 *                        coexiste com a Rajada de Vento): persegue um alvo
 *                        sorteado, rouba uma bomba dele (pausando o pavio),
 *                        carrega pelo mapa e larga numa casa livre;
 *                        `thiefPlan` guarda os horários das tentativas (com
 *                        `lane` a partir de 2 jogadores: uma borboleta por
 *                        lane em `ev.thieves`; `ev.thief` é a lane 0).
 *    `ev.kind`/`ev.spec` são o 1º evento (primário/legado); `ev.gust` e
 *    `ev.thief` podem estar ativos ao mesmo tempo. Mapas sem evento especial
 *    só têm o fechamento em anéis: `kind` fica null, `specs`/`kinds` vazios,
 *    `plan`/`thiefPlan` vazios e nada é agendado.
 *
 * O impacto do raio nunca vira parede nem destrói nada. A casa ALVO é letal
 * para não-Robôs e para o Robô durante o CD fixo para receber raio (nesse CD
 * ele é como qualquer outro personagem); Robô no alvo fora do CD ganha
 * Supercharged (renova). Nos blocos adjacentes (cruz de 5 casas) vale o
 * comportamento atual: não-Robôs (e Robô em CD) levam Shock; Robô
 * Supercharged na cruz de um alvo sem Robô tem o efeito cortado pela metade.
 * Os efeitos genéricos entram por injeção (applyShock/killByBolt) e as
 * reações de personagem ao raio vêm dos hooks do registro de personagens
 * (isBoltCharged/onBoltTarget/onBoltAdjacentCut — ex.: Robô ganha
 * Supercharged). A rajada também move os jogadores pelo mesmo núcleo contínuo
 * do servidor (sweepContinuous/commitContinuous, injetados), coletando
 * power-ups ao cruzar de casa.
 */
const RULES = require('../../shared/rules.js');
const { cleanChar } = require('./characters.js');
const registry = require('./characters/registry.js');
// Garante que os hooks de todos os personagens do manifesto estão registrados.
require('./characters/abilities/index.js');
const { peekNextShrink } = require('./arena/shrink.js');
const { arenaEventInfo, gustSpeedAt, thiefItemLane } = require('./arena-info.js');
const createThiefEngine = require('./arena/thief.js');

module.exports = function createArenaEvents(deps) {
  const {
    T_EMPTY, T_WALL, COLS, ROWS, TILE,
    key, bombAt, boxHitsSet, isDefaultSlot, stopPlayer, traceBot, playerPos,
    applyShock, killByBolt,
    sweepContinuous, commitContinuous,
  } = deps;
  // Dependências da Borboleta Ladra de Bombas (com padrões seguros para
  // testes unitários do módulo sem o server.js inteiro).
  const T_BRICK = Number.isFinite(deps.T_BRICK) ? deps.T_BRICK : 2;
  const FLAME_MS = Number.isFinite(deps.flameMs) && deps.flameMs > 0 ? deps.flameMs : 480;
  const NUKE_RADIUS = Number.isFinite(deps.nukeRadius) && deps.nukeRadius > 0 ? deps.nukeRadius : 2;
  const MAP_W = COLS * TILE;
  const MAP_H = ROWS * TILE;
  // Mesma meia-largura da caixa do jogador no servidor (HALF em server.js):
  // usada para não largar a bomba roubada sob os pés de ninguém.
  const THIEF_PLAYER_HALF = 13;

  // Fecha uma faixa de casas virando paredes; o que estiver nelas é esmagado/limpo.
  // Usado pelos anéis do fechamento.
  function sealCells(room, cells, now) {
    const sealed = new Set(cells.map(([x, y]) => key(x, y)));
    room.bombs = room.bombs.filter((b) => {
      if (!sealed.has(key(b.x, b.y))) return true;
      if (b.owner && !b.thiefDetached) {
        b.owner.activeBombs = Math.max(0, b.owner.activeBombs - 1);
        if (isDefaultSlot(b.kind)) b.owner.activeDefault = Math.max(0, (b.owner.activeDefault || 0) - 1);
      }
      if (b.frozenBy) {
        const fo = room.players.get(b.frozenBy);
        if (fo && fo.frozenBombId === b.id) fo.frozenBombId = 0;
      }
      return false;
    });
    room.powerups = room.powerups.filter((u) => !sealed.has(key(u.x, u.y)));
    room.flames = room.flames.filter((f) => !sealed.has(key(f.x, f.y)));
    for (const [x, y] of cells) room.map[y][x] = T_WALL;

    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) continue;
      const here = sealed.has(key(p.cx, p.cy));
      const target = (p.nx !== p.cx || p.ny !== p.cy) && sealed.has(key(p.nx, p.ny));
      if (!here && !target && !boxHitsSet(room, p, sealed)) continue;
      p.alive = false;
      p.inputDir = 0;
      const pos = playerPos(p);
      const dx = Math.floor(pos.x / TILE), dy = Math.floor(pos.y / TILE);
      stopPlayer(p);
      room.fx.push({ k: 'die', x: dx, y: dy, color: p.color, id: p.id, cause: 'wall' });
      traceBot(room, { t: 'die', id: p.id, at: now, x: pos.x, y: pos.y, by: null, kind: 'arena', boom: null, self: false });
    }
  }

  function nextShrinkStep(room, now) {
    const ev = room.events;
    const b = ev.bounds;
    const next = peekNextShrink(room);
    if (!next) {
      ev.shrinkDone = true;
      ev.nextShrinkAt = null;
      return false;
    }
    const sides = next.sides;
    if (sides.includes('l')) b.l += 1;
    if (sides.includes('r')) b.r -= 1;
    if (sides.includes('t')) b.t += 1;
    if (sides.includes('b')) b.b -= 1;
    sealCells(room, next.cells, now);
    room.fx.push({ k: 'shrink', cells: next.cells, sides, w: b.r - b.l + 1, h: b.b - b.t + 1 });

    const sched = ev.schedule;
    ev.shrinkIdx += 1;
    if (peekNextShrink(room) && ev.shrinkIdx < sched.shrinkTimes.length) {
      ev.nextShrinkAt = ev.startedAt + sched.shrinkTimes[ev.shrinkIdx];
    } else {
      ev.shrinkDone = true;
      ev.nextShrinkAt = null;
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // Registro de eventos especiais por `kind`
  // -------------------------------------------------------------------------

  // v1.9.1: alvo do raio sempre em áreas livres — sorteio uniforme entre as
  // casas T_EMPTY dentro dos limites atuais do miolo, em qualquer modo
  // (Normal ou Difícil): nunca parede fixa nem tijolo (bomba, power-up ou
  // personagem em cima de uma casa livre continuam podendo ser atingidos).
  // Sem nenhuma casa livre no miolo, cai no sorteio uniforme do miolo como
  // fallback para não travar o evento.
  function pickBoltTarget(room) {
    const ev = room.events;
    const b = ev.bounds;
    if (room.map) {
      const free = [];
      for (let y = b.t; y <= b.b; y++) {
        const row = room.map[y];
        if (!row) continue;
        for (let x = b.l; x <= b.r; x++) if (row[x] === T_EMPTY) free.push([x, y]);
      }
      if (free.length) {
        const pick = free[Math.floor(Math.random() * free.length)];
        return { x: pick[0], y: pick[1] };
      }
    }
    const w = Math.max(1, b.r - b.l + 1);
    const h = Math.max(1, b.b - b.t + 1);
    const x = b.l + Math.floor(Math.random() * w);
    const y = b.t + Math.floor(Math.random() * h);
    return { x, y };
  }

  // Dispara um raio: sempre cruz de alcance 1 (alvo + 4 vizinhos ortogonais,
  // na ordem alvo/+x/−x/+y/−y), recortada só nos limites do mapa — inclusive
  // em arena pequena (7×5 / 5×5). Não existe mais raio fraco.
  function fireBolt(room, strike, now) {
    const tx = strike.x;
    const ty = strike.y;
    const cells = [];
    const seen = new Set();
    const addCell = (x, y) => {
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return;
      const k = key(x, y);
      if (seen.has(k)) return;
      seen.add(k);
      cells.push([x, y]);
    };
    addCell(tx, ty);
    addCell(tx + 1, ty);
    addCell(tx - 1, ty);
    addCell(tx, ty + 1);
    addCell(tx, ty - 1);
    const areaSet = new Set(cells.map(([x, y]) => key(x, y)));
    const targetSet = new Set([key(tx, ty)]);
    // Personagens "carregados pelo raio" (hook isBoltCharged — ex.: Robô
    // fora do CD) na cruz, fora do alvo: candidatos ao corte de 50% caso
    // nenhum deles esteja na casa alvo.
    const adjacentCharged = [];

    let robotHit = false;
    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) continue;
      const def = registry.getCharacter(cleanChar(p.char));
      const charged = !!(def && typeof def.isBoltCharged === 'function' && def.isBoltCharged(p, now));
      const inTarget = boxHitsSet(room, p, targetSet);
      const inArea = boxHitsSet(room, p, areaSet);
      if (!inArea) continue;
      if (charged) {
        if (inTarget) {
          robotHit = true;
          // v1.9: o hook do personagem aplica o efeito do alvo (ex.: Robô
          // ganha Supercharged e inicia o CD fixo para receber outro raio).
          def.onBoltTarget(room, p, strike.potency, now);
        } else {
          adjacentCharged.push({ p, def });
        }
      } else if (inTarget) {
        // Casa alvo é letal para não-Robôs e para o Robô durante o CD para
        // receber raio (nesse CD ele é como qualquer outro personagem).
        if (typeof killByBolt === 'function') killByBolt(room, p, now);
      } else if (typeof applyShock === 'function') {
        // Blocos adjacentes: Shock nos não-Robôs e no Robô em CD (nesse CD
        // ele é como qualquer outro personagem: sem o corte de 50%).
        applyShock(room, p, strike.potency, now);
      }
    }
    // Personagem carregado na cruz de um alvo SEM personagem carregado: o
    // impacto corta o efeito pela metade (1× por impacto). Com alguém
    // carregado no alvo, os demais da área não sofrem nada.
    if (!robotHit && adjacentCharged.length) {
      for (const { p, def } of adjacentCharged) def.onBoltAdjacentCut(room, p, now);
    }

    room.fx.push({
      k: 'boltStrike',
      x: tx,
      y: ty,
      cells: cells.map(([x, y]) => ({ x, y })),
      robotHit,
      // Mantido por compatibilidade com o cliente/snapshot: não há mais raio fraco.
      weak: false,
      potency: strike.potency,
    });
  }

  // -------------------------------------------------------------------------
  // Rajada de Vento (evento especial `meadow-gust`, Campos Gramados)
  // -------------------------------------------------------------------------
  // Empurra um jogador (humano ou bot) para a esquerda em `dist` px, sem
  // atravessar paredes/tijolos/bombas: tenta o passo inteiro e, se bloquear,
  // aproxima por busca binária até encostar no obstáculo. Mantém o núcleo
  // contínuo (x/y, cx/cy, nx/ny, prog) e coleta power-up ao mudar de casa.
  function pushPlayerLeft(room, p, dist, now) {
    if (!(dist > 0.001) || !p.inRound || !p.alive) return 0;
    if (typeof sweepContinuous !== 'function' || typeof commitContinuous !== 'function') return 0;
    const fromX = p.x;
    const y = p.y;
    let moved = 0;
    if (sweepContinuous(room, p, fromX - dist, y, null)) {
      moved = dist;
    } else {
      let lo = 0;
      let hi = dist;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        if (sweepContinuous(room, p, fromX - mid, y, null)) lo = mid;
        else hi = mid;
      }
      moved = lo;
    }
    if (moved > 0.01) commitContinuous(room, p, fromX - moved, y, 0, now);
    return moved;
  }

  // Rajadas: cada item de ev.plan é { startAt, endAt, durationMs, speed, power }
  // em ms relativos a ev.startedAt. `ev.gust` guarda a rajada ativa (ou null).
  function tickGust(room, ev, now) {
    const plan = Array.isArray(ev.plan) ? ev.plan : [];
    // Inicia todas as rajadas cujo horário chegou (ignora as que já passaram
    // inteiras num tick muito atrasado) e encerra a anterior se ainda estiver ativa.
    while (ev.idx < plan.length) {
      const g = plan[ev.idx];
      const absStart = ev.startedAt + g.startAt;
      if (now < absStart) break;
      ev.idx += 1;
      if (now >= ev.startedAt + g.endAt) continue;
      if (ev.gust) {
        ev.gust = null;
        room.fx.push({ k: 'gustEnd' });
      }
      ev.gust = {
        idx: ev.idx - 1,
        startAt: absStart,
        endAt: ev.startedAt + g.endAt,
        speed: g.speed,
        power: g.power,
        lastAt: now,
      };
      room.fx.push({
        k: 'gustStart',
        dir: RULES.GUST_DIR,
        speed: g.speed,
        power: g.power,
        durationMs: g.endAt - g.startAt,
      });
    }
    const cur = ev.gust;
    if (!cur) return;
    if (now >= cur.endAt) {
      ev.gust = null;
      room.fx.push({ k: 'gustEnd' });
      return;
    }
    const dt = Math.max(0, Math.min(120, now - cur.lastAt));
    cur.lastAt = now;
    if (dt <= 0) return;
    // Transição suave: a velocidade nominal é multiplicada pelo envelope
    // (0 no início/fim, rampa em smoothstep de até 0,9 s), então a rajada
    // começa e termina sem solavanco. O cliente usa a mesma função.
    const env = RULES.gustEnvelope(now - cur.startAt, cur.endAt - cur.startAt);
    const dist = cur.speed * env * dt;
    if (!(dist > 0)) return;
    for (const p of room.players.values()) pushPlayerLeft(room, p, dist, now);
  }

  // Nevasca no Laboratório (`lab-blizzard`): evento do Laboratório Abandonado.
  // `ev.plan` é o cronograma de buildLabSchedule (normal: 1 nevasca fixa de
  // 15 s em T/2; difícil: lista `events[]` aleatória de 10–20 s). Cada
  // nevasca emite, em ordem: `labArrive` (chegada, 2 s antes), `labStart`
  // (porta fechando), `labPowerDown` (escuridão total), `labPowerRestore`
  // (luz voltando) e `labEnd` (fim). `ev.idx` aponta para o próximo fx ainda
  // não emitido; ticks atrasados emitem todos os vencidos em ordem.
  function labCues(plan) {
    const list = plan && Array.isArray(plan.events) && plan.events.length ? plan.events : (plan ? [plan] : []);
    const cues = [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || !Number.isFinite(Number(e.startAt))) continue;
      if (e.arriveAt != null) cues.push({ at: Number(e.arriveAt) || 0, k: 'labArrive' });
      cues.push({ at: Number(e.startAt) || 0, k: 'labStart' });
      cues.push({ at: Number(e.darkAt) || 0, k: 'labPowerDown' });
      cues.push({ at: Number(e.restoreAt) || 0, k: 'labPowerRestore' });
      cues.push({ at: Number(e.endAt) || 0, k: 'labEnd' });
    }
    cues.sort((a, b) => a.at - b.at);
    return cues;
  }
  function tickLab(room, ev, now) {
    const plan = ev.plan;
    if (!plan || typeof plan !== 'object') return;
    if (!Array.isArray(ev.labCues)) ev.labCues = labCues(plan);
    const cues = ev.labCues;
    if (!Number.isInteger(ev.idx) || ev.idx < 0) ev.idx = 0;
    while (ev.idx < cues.length && now >= ev.startedAt + cues[ev.idx].at) {
      room.fx.push({ k: cues[ev.idx].k });
      ev.idx += 1;
    }
  }

  // Motor da Borboleta Ladra de Bombas: módulo próprio (arena/thief.js).
  const { makeThiefState, tickThief } = createThiefEngine({
    deps, RULES, T_EMPTY, T_WALL, T_BRICK, COLS, ROWS, TILE, MAP_W, MAP_H,
    FLAME_MS, NUKE_RADIUS, THIEF_PLAYER_HALF, key, bombAt, playerPos,
    isDefaultSlot, registry, cleanChar, thiefItemLane,
  });


  // Raio: fila de marcações (2 s de aviso) -> impacto. Marcas encostadas
  // (intervalo de 2 s) e ticks atrasados podem deixar mais de uma pendente;
  // o loop processa tudo em ordem cronológica.
  function tickBolt(room, ev, now, handler) {
    if (!Array.isArray(ev.pending)) ev.pending = [];
    const plan = ev.plan || [];
    let guard = 0;
    while (guard++ < 256) {
      if (ev.pending.length && now >= ev.pending[0].at) {
        const strike = ev.pending.shift();
        handler.fire(room, strike, now);
        ev.placed += 1;
        continue;
      }
      if (ev.idx >= plan.length) break;
      const st = plan[ev.idx];
      if (now < ev.startedAt + st.markAt) break;
      const target = handler.pick(room);
      ev.pending.push({
        x: target.x,
        y: target.y,
        at: ev.startedAt + st.at,
        markAt: ev.startedAt + st.markAt,
        potency: st.potency,
      });
      ev.idx += 1;
    }
  }

  const EVENT_KINDS = {
    'voltaic-gem': {
      name: 'Raio da Arena Voltaica',
      warnMs: RULES.BOLT_WARN_MS,
      endGuardMs: RULES.BOLT_END_GUARD_MS,
      buildPlan: (sched, rng, difficulty) => RULES.buildBoltSchedule(sched.limitMs, difficulty).strikes,
      pick: (room) => pickBoltTarget(room),
      fire: (room, strike, now) => fireBolt(room, strike, now),
      tick: (room, ev, now, handler) => tickBolt(room, ev, now, handler),
    },
    'meadow-gust': {
      name: 'Rajada de Vento',
      warnMs: 0,
      endGuardMs: RULES.GUST_END_GUARD_MS,
      buildPlan: (sched, rng) => RULES.buildGustSchedule(sched.limitMs, rng).gusts,
      tick: (room, ev, now) => tickGust(room, ev, now),
    },
    'borboleta-ladra': {
      name: 'Borboleta Ladra',
      warnMs: 0,
      endGuardMs: RULES.THIEF_END_GUARD_MS,
      // `thiefPlan` guarda só os horários das tentativas; o índice da
      // borboleta sorteada fica em ev.thiefIdx (ver createRoundEvents). No
      // modo difícil o plano de botes muda (mais tentativas, mais cedo,
      // intervalos mais curtos), não só a largada-armadilha.
      buildPlan: (sched, rng, difficulty) =>
        RULES.buildThiefSchedule(sched.limitMs, rng, undefined, difficulty).attempts,
      tick: (room, ev, now) => tickThief(room, ev, now),
    },
    'lab-blizzard': {
      name: 'Nevasca no Laboratório',
      warnMs: 0,
      endGuardMs: RULES.LAB_END_GUARD_MS,
      // `ev.plan` guarda o cronograma (objeto com startAt/arriveAt/darkAt/
      // restoreAt/endAt e, no difícil, `events[]`): no normal a nevasca é
      // única e fixa (15 s em T/2); no difícil é aleatória, de 10–20 s,
      // frequente após os 10 s iniciais (rng/difficulty vindos de
      // createRoundEvents). O snapshot expõe o estado contínuo em
      // `event.lab` (ver labSnapshot em arena-info.js).
      buildPlan: (sched, rng, difficulty) => RULES.buildLabSchedule(sched.limitMs, difficulty, rng),
      tick: (room, ev, now) => tickLab(room, ev, now),
    },
  };

  // Sem evento especial: o mapa só tem o fechamento em anéis.
  function handlerFor(kind) {
    return Object.prototype.hasOwnProperty.call(EVENT_KINDS, kind) ? EVENT_KINDS[kind] : null;
  }

  // Normaliza um evento especial do mapa; null quando o kind não existe.
  function normalizeSpec(spec) {
    const r = spec && typeof spec === 'object' ? spec : {};
    const handler = handlerFor(r.kind);
    if (!handler) return null;
    const out = { kind: r.kind, name: handler.name };
    if (typeof r.name === 'string' && r.name.trim()) out.name = r.name;
    return out;
  }

  // Normaliza a lista de eventos de um mapa: aceita um evento solto (legado),
  // uma lista (shared/maps.js → eventsFor) ou nada; descarta inválidos e
  // repetidos preservando a ordem declarada no mapa.
  function normalizeSpecs(spec) {
    const raw = Array.isArray(spec) ? spec : (spec ? [spec] : []);
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      const norm = normalizeSpec(item);
      if (!norm || seen.has(norm.kind)) continue;
      seen.add(norm.kind);
      out.push(norm);
    }
    return out;
  }

  // Monta o estado dos eventos de uma rodada: anéis + eventos especiais do
  // mapa (podem coexistir e rodar juntos, ex.: Rajada de Vento + Borboleta
  // Ladra em Campos Gramados), cada um com plano e estado próprios. `rng` é
  // injetável nos testes (padrão Math.random, resolvido no momento do
  // sorteio para respeitar substitutos temporários de Math.random) e é
  // consumido na ordem de `specs`: primeiro a Rajada (buildGustSchedule) e
  // depois a Borboleta (buildThiefSchedule, com `playerCount` opcional para
  // escalar tentativas/lanes por jogador; ausente = 1 lane legada, e
  // `difficulty` para o plano de botes do modo difícil; ausente = normal).
  function createRoundEvents(sched, startedAt, spec, rng, seed, playerCount, difficulty) {
    const specs = normalizeSpecs(spec);
    // Dificuldade da sala ('normal' padrão | 'hard'): normalizada antes de
    // montar os planos para os eventos do mapa (ex.: Borboleta Ladra e Raio).
    const hard = (typeof RULES.cleanDifficulty === 'function'
      ? RULES.cleanDifficulty(difficulty) === 'hard'
      : difficulty === 'hard');
    const diff = hard ? 'hard' : 'normal';
    const kinds = specs.map((s) => s.kind);
    const primary = specs[0] || null;
    const hasGust = kinds.includes('meadow-gust');
    const hasThief = kinds.includes('borboleta-ladra');
    let plan = [];
    let thiefPlan = [];
    let thiefIdx = 0;
    let thiefLanes = 1;
    for (const norm of specs) {
      const handler = handlerFor(norm.kind);
      if (!handler) continue;
      if (norm.kind === 'borboleta-ladra') {
        // `diff` também define o plano de botes: no difícil a borboleta dá
        // mais tentativas, mais cedo e com intervalos mais curtos.
        const sch = RULES.buildThiefSchedule(sched.limitMs, rng, playerCount, diff);
        thiefPlan = sch.attempts;
        thiefIdx = sch.butterfly;
        thiefLanes = Math.max(1, sch.lanes || 1);
      } else {
        plan = handler.buildPlan(sched, rng, diff);
      }
    }
    // Um slot/borboleta por lane (1 jogador = 1 lane; até MAX_PLAYERS). Cada
    // slot começa com um índice temporário distinto (o servidor distribui os
    // índices definitivos no saque do saco da sala); `ev.thief` é o slot 0.
    let thieves = null;
    if (hasThief) {
      thieves = [];
      for (let lane = 0; lane < thiefLanes; lane++) {
        const laneIdx = (thiefIdx + lane) % RULES.THIEF_BUTTERFLIES;
        thieves.push(makeThiefState(laneIdx, lane));
      }
    }
    // Visitas casuais: RNG próprio semeado (mesmo cronograma para todos os
    // clientes; não consome o rng das tentativas). `seed` opcional vem do
    // servidor (código da sala + início) para variar por rodada.
    let thiefVisits = [];
    if (hasThief && typeof RULES.buildThiefVisitSchedule === 'function') {
      const seedStr = seed != null
        ? String(seed)
        : startedAt + ':' + (sched && sched.limitMs != null ? sched.limitMs : 0);
      const seedNum = typeof RULES.hashSeed === 'function' ? RULES.hashSeed(seedStr) : (Number(startedAt) || 1);
      const visitRng = typeof RULES.mulberry32 === 'function' ? RULES.mulberry32(seedNum) : Math.random;
      thiefVisits = RULES.buildThiefVisitSchedule(sched.limitMs, visitRng).visits;
    }
    const shrinkTimes = sched.shrinkTimes || [];
    const hasRings = shrinkTimes.length > 0;
    return {
      // Primeiro evento do mapa (compatibilidade) + lista completa.
      kind: primary ? primary.kind : null,
      spec: primary,
      specs,
      kinds,
      // Dificuldade da sala normalizada: `hard` liga os eventos no modo
      // difícil (Borboleta Ladra com plano de botes mais frequente/cedo e
      // armadilhas; Raio mais frequente/forte e começando mais cedo).
      hard,
      difficulty: diff,
      hasGust,
      // Rajada de Vento (`hasGust`) ou Raio (`voltaic-gem`, único): plano e
      // ponteiro de progresso.
      plan,
      idx: 0,
      // Borboleta Ladra (`ev.thief` existe): horários das tentativas (com
      // `lane` a partir de 2 jogadores), quantas já foram liberadas, quantidade
      // de lanes/borboletas e estado do slot primário (`thief` === `thieves[0]`).
      thiefPlan,
      thiefIdx: 0,
      thiefLanes: hasThief ? thiefLanes : 0,
      // Visitas casuais da borboleta: horários/duração (RNG semeado próprio)
      // e ponteiro de progresso.
      thiefVisits,
      thiefVisitIdx: 0,
      rng: typeof rng === 'function' ? rng : null,
      warnMs: primary && handlerFor(primary.kind) ? handlerFor(primary.kind).warnMs : 0,
      pending: [],
      placed: 0,
      // Rajada de Vento: rajada ativa (ou null).
      gust: null,
      // Borboleta Ladra: estado do slot primário e de todos os slots (ou null
      // quando o mapa não a tem). `thief` é a mesma referência de `thieves[0]`.
      thief: hasThief && thieves ? thieves[0] : null,
      thieves,
      shrinkIdx: 0,
      shrinkDone: !hasRings,
      shrinking: false,
      nextShrinkAt: hasRings ? startedAt + shrinkTimes[0] : null,
      // Miolo inicial 13×11 (1..COLS-2 × 1..ROWS-2); o fechamento aperta 1 casa
      // de cada lado que ainda pode diminuir até o quadrado central 5×5.
      bounds: { l: 1, r: COLS - 2, t: 1, b: ROWS - 2 },
      schedule: sched,
      startedAt,
      limitAt: startedAt + sched.limitMs,
    };
  }

  function updateArenaEvents(room, now) {
    const ev = room.events;
    if (!ev) return;
    const sched = ev.schedule;

    // 1) Fechamento em anéis: cada passo vira parede 1 casa de cada lado.
    let guardShrink = 0;
    while (!ev.shrinkDone && ev.nextShrinkAt != null && now >= ev.nextShrinkAt && guardShrink++ < 32) {
      ev.shrinking = true;
      if (!nextShrinkStep(room, now)) break;
    }

    // 2) Eventos especiais do mapa, na ordem declarada (podem coexistir:
    // Rajada de Vento e Borboleta Ladra em Campos Gramados). Mapa sem evento
    // especial (`specs` vazio) para aqui: só anéis. Cada tick usa só o seu
    // plano/estado (Rajada: plan/idx/gust; Borboleta: thiefPlan/thiefIdx/thief;
    // Raio: plan/idx/pending/placed).
    const specs = Array.isArray(ev.specs) ? ev.specs : [];
    for (const spec of specs) {
      const handler = handlerFor(spec.kind);
      if (handler) handler.tick(room, ev, now, handler);
    }
  }

  return {
    peekNextShrink, updateArenaEvents, arenaEventInfo, sealCells,
    createRoundEvents, EVENT_KINDS, gustSpeedAt,
  };
};
