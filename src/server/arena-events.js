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
 * Os efeitos vivem no servidor e entram por injeção (applyShock/
 * applySupercharged/cutSupercharged/isRobotBoltLocked/killByBolt) para o
 * módulo continuar puro e testável. A rajada também move os jogadores
 * pelo mesmo núcleo contínuo do servidor (sweepContinuous/commitContinuous,
 * injetados), coletando power-ups ao cruzar de casa.
 */
const RULES = require('../../shared/rules.js');

module.exports = function createArenaEvents(deps) {
  const {
    T_EMPTY, T_WALL, COLS, ROWS, TILE,
    key, bombAt, boxHitsSet, isDefaultSlot, stopPlayer, traceBot, playerPos,
    applyShock, applySupercharged, cutSupercharged,
    isRobotBoltLocked, killByBolt,
    sweepContinuous, commitContinuous,
    isSupercharged,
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

  // Próximo anel que o fechamento vai virar parede (sem alterar o estado):
  // fecha 1 bloco de cada lado que ainda pode diminuir, sem repetir as quinas.
  // Usado para executar o passo e para o aviso antecipado no cliente.
  function peekNextShrink(room) {
    const ev = room.events;
    if (!ev || !ev.bounds) return null;
    const b = ev.bounds;
    const target = RULES.SHRINK_BOUNDS;
    const sides = [];
    const cells = [];
    const seen = new Set();
    const add = (x, y) => {
      const k = key(x, y);
      if (seen.has(k)) return;
      seen.add(k);
      cells.push([x, y]);
    };
    if (b.l < target.l) {
      sides.push('l');
      for (let y = b.t; y <= b.b; y++) add(b.l, y);
    }
    if (b.r > target.r) {
      sides.push('r');
      for (let y = b.t; y <= b.b; y++) add(b.r, y);
    }
    if (b.t < target.t) {
      sides.push('t');
      for (let x = b.l; x <= b.r; x++) add(x, b.t);
    }
    if (b.b > target.b) {
      sides.push('b');
      for (let x = b.l; x <= b.r; x++) add(x, b.b);
    }
    return cells.length ? { sides, cells } : null;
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

  // Alvo do raio: no modo normal, sorteio uniforme entre TODAS as casas do
  // miolo atual (inclusive parede fixa, tijolo, bomba, power-up ou
  // personagem). No modo difícil (`room.events.hard`), o raio só cai em
  // blocos livres — casas T_EMPTY dentro dos limites atuais do miolo (sem
  // parede fixa nem tijolo; bomba, power-up ou personagem em cima de uma casa
  // livre continuam podendo ser atingidos). Sem nenhuma casa livre no miolo,
  // cai no sorteio uniforme do miolo como fallback.
  function pickBoltTarget(room) {
    const ev = room.events;
    const b = ev.bounds;
    if (ev && ev.hard && room.map) {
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
    // Robôs fora do alvo (na cruz) sem CD: candidatos ao corte de 50% caso
    // nenhum Robô elegível esteja na casa alvo.
    const adjacentRobots = [];

    let robotHit = false;
    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) continue;
      const isRobot = (p.char || 'robo') === 'robo';
      const locked = isRobot && typeof isRobotBoltLocked === 'function' && isRobotBoltLocked(p, now);
      const inTarget = boxHitsSet(room, p, targetSet);
      const inArea = boxHitsSet(room, p, areaSet);
      if (!inArea) continue;
      if (isRobot && !locked) {
        if (inTarget) {
          robotHit = true;
          if (typeof applySupercharged === 'function') applySupercharged(room, p, strike.potency, now);
          // v1.9: receber raio inicia o CD fixo para receber outro (não
          // escala com a potência).
          p.boltCdUntil = now + RULES.BOLT_ROBOT_CD_MS;
        } else {
          adjacentRobots.push(p);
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
    // Robô Supercharged na cruz de um alvo SEM Robô: a explosão do raio corta
    // o Supercharged pela metade (1× por impacto). Com Robô no alvo, os outros
    // Robôs da área não sofrem nada.
    if (!robotHit && adjacentRobots.length && typeof cutSupercharged === 'function') {
      for (const p of adjacentRobots) cutSupercharged(room, p, now);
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

  // Rajada ativa no instante `now` (0 quando não há): usada para liberar o
  // crédito de movimento extra do cliente durante o empurrão. Já inclui o
  // envelope suave (a velocidade instantânea, não o pico nominal).
  function gustSpeedAt(room, now) {
    const ev = room && room.events;
    const g = ev && ev.gust;
    if (!g || now < g.startAt || now >= g.endAt) return 0;
    return g.speed * RULES.gustEnvelope(now - g.startAt, g.endAt - g.startAt);
  }

  function gustSnapshot(ev, now) {
    if (!ev || !ev.hasGust) return null;
    const plan = Array.isArray(ev.plan) ? ev.plan : [];
    const cur = ev.gust;
    const active = !!(cur && now >= cur.startAt && now < cur.endAt);
    const nextAt = ev.idx < plan.length ? ev.startedAt + plan[ev.idx].startAt : null;
    return {
      active,
      dir: RULES.GUST_DIR,
      speed: active ? cur.speed : 0,
      power: active ? cur.power : 0,
      left: active ? Math.max(0, cur.endAt - now) : 0,
      durationMs: active ? Math.max(1, cur.endAt - cur.startAt) : 0,
      in: nextAt != null ? Math.max(0, nextAt - now) : null,
      count: ev.idx || 0,
      total: plan.length,
    };
  }

  // -------------------------------------------------------------------------
  // Borboleta Ladra de Bombas (evento especial `borboleta-ladra`, Campos Gramados)
  // -------------------------------------------------------------------------
  // Evento próprio, independente da Rajada de Vento. O estado vive em
  // ev.thief (coordenadas em px do tabuleiro 720×624 = 15×13 casas; ela pode
  // extrapolar para o cenário de fundo, exceto enquanto carrega a bomba).
  // Fases:
  //  - 'idle'  : fora de cena (antes da 1ª tentativa, entre tentativas ou
  //              depois de desistir/largar tudo);
  //  - 'hunt'  : persegue o alvo sorteado (órbita ao redor dele) evitando as
  //              áreas de explosão de todas as bombas; se o alvo plantar (ou
  //              já tiver plantado) uma bomba que dá tempo de roubar, parte
  //              para o bote;
  //  - 'strike': bote único até a bomba do alvo (voo visível, sem teleporte);
  //              se outra bomba ameaçar o caminho, aborta e foge;
  //  - 'flee'  : foge para a casa segura mais próxima; quando o perigo passa
  //              volta a perseguir o mesmo alvo, ou desiste se for o NUKE do
  //              próprio alvo (ou se o alvo morreu);
  //  - 'carry' : carrega a bomba roubada (fora de room.bombs, pavio pausado)
  //              circulando dentro dos limites atuais da arena; ao vencer o
  //              prazo sorteado (antecipado se a rodada for acabar), larga
  //              numa casa T_EMPTY livre, sem aviso nenhum;
  //  - 'leave' : sai voando para fora do tabuleiro (desistiu ou acabou).
  // Ela pode morrer nas chamas; se morrer carregando, a bomba volta para
  // room.bombs na casa da morte com explodeAt = now (explode no próximo tick).
  const clampThief = (v) => Math.max(0, Math.min(0.999999, Number(v) || 0));

  function nukeCellsLocal(ex, ey, radius, map) {
    const r = Number(radius) > 0 ? Number(radius) : NUKE_RADIUS;
    const lim = r * TILE + 1e-6;
    const c0x = Math.floor(ex / TILE);
    const c0y = Math.floor(ey / TILE);
    const span = Math.ceil(r) + 1;
    const cells = [];
    for (let y = Math.max(0, c0y - span); y <= Math.min(ROWS - 1, c0y + span); y++) {
      for (let x = Math.max(0, c0x - span); x <= Math.min(COLS - 1, c0x + span); x++) {
        const dx = (x + 0.5) * TILE - ex;
        const dy = (y + 0.5) * TILE - ey;
        if (dx * dx + dy * dy > lim * lim) continue;
        if (map && map[y][x] === T_WALL) continue;
        cells.push([x, y]);
      }
    }
    return cells;
  }
  const nukeBlastCells = typeof deps.nukeBlastCellsAt === 'function' ? deps.nukeBlastCellsAt : nukeCellsLocal;

  function thiefBombCenter(b) {
    if (b && b.kind === 'nuke' && Number.isFinite(b.ex) && Number.isFinite(b.ey)) return { x: b.ex, y: b.ey };
    return { x: (b.x + 0.5) * TILE, y: (b.y + 0.5) * TILE };
  }

  // Casas cobertas pela explosão de uma bomba (mesma geometria do
  // processExplosions do servidor: cruz que para em parede/tijolo/bomba, ou
  // círculo do NUKE descontando paredes fixas).
  function thiefBombBlast(room, b) {
    if (b.kind === 'nuke') {
      const cen = thiefBombCenter(b);
      return nukeBlastCells(cen.x, cen.y, b.range || NUKE_RADIUS, room.map);
    }
    const cells = [[b.x, b.y]];
    const range = Math.max(1, Number(b.range) || 1);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let d = 0; d < 4; d++) {
      for (let i = 1; i <= range; i++) {
        const x = b.x + dirs[d][0] * i;
        const y = b.y + dirs[d][1] * i;
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
        const tile = room.map[y][x];
        if (tile === T_WALL) break;
        cells.push([x, y]);
        if (tile === T_BRICK) break;
        if (bombAt(room, x, y)) break;
      }
    }
    return cells;
  }

  // Ameaças atuais: bombas ainda no tabuleiro (exceto `excludeId`) com a área
  // que elas cobrem e a janela [explodeAt, endAt] em que a área é perigosa
  // (explosão + chama + folga de THIEF_FLAME_GRACE_MS), mais as chamas ativas
  // (inclusive de bombas que já explodiram e saíram de room.bombs).
  function thiefThreats(room, now, excludeId) {
    const out = [];
    const flameCells = new Set();
    for (const f of room.flames) if (f && f.until > now) flameCells.add(key(f.x, f.y));
    if (flameCells.size) out.push({ id: null, ownerId: null, cells: flameCells, explodeAt: now, endAt: now + FLAME_MS, nuke: false });
    for (const b of room.bombs) {
      if (!b || b.exploding) continue;
      if (excludeId != null && b.id === excludeId) continue;
      const endAt = b.explodeAt + FLAME_MS + RULES.THIEF_FLAME_GRACE_MS;
      if (endAt < now) continue;
      const cells = thiefBombBlast(room, b);
      if (!cells.length) continue;
      out.push({ id: b.id, ownerId: b.ownerId, cells: new Set(cells.map((c) => key(c[0], c[1]))), explodeAt: b.explodeAt, endAt, nuke: b.kind === 'nuke' });
    }
    return out;
  }

  function cellDanger(threats, cx, cy) {
    const k = key(cx, cy);
    for (let i = 0; i < threats.length; i++) if (threats[i].cells.has(k)) return true;
    return false;
  }

  function thiefCell(x, y) {
    const cx = Math.floor(x / TILE), cy = Math.floor(y / TILE);
    if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return null;
    return { x: cx, y: cy };
  }

  // O trecho percorrido neste tick toca alguma casa perigosa (bomba/chama)?
  // A amostragem a cada 8 px garante que ela não atravesse uma faixa de fogo
  // entre o início e o fim do passo (passos de até ~22 px no bote).
  function thiefSegmentDanger(threats, x0, y0, x1, y1, allow) {
    const dx = x1 - x0, dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(dist / 8));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const c = thiefCell(x0 + dx * t, y0 + dy * t);
      if (!c || !cellDanger(threats, c.x, c.y)) continue;
      if (allow && c.x === allow.x && c.y === allow.y) continue;
      return true;
    }
    return false;
  }

  function thiefPointDanger(threats, x, y) {
    const c = thiefCell(x, y);
    return !!(c && cellDanger(threats, c.x, c.y));
  }

  function thiefCellAllowed(threats, x, y, bounds) {
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
    if (bounds && (x < bounds.l || x > bounds.r || y < bounds.t || y > bounds.b)) return false;
    return !cellDanger(threats, x, y);
  }

  function cellCenter(x, y) {
    return { x: (x + 0.5) * TILE, y: (y + 0.5) * TILE };
  }

  // Limites atuais da arena em casas (o miolo que o fechamento em anéis
  // ainda não selou).
  function thiefCellBounds(ev) {
    const b = ev && ev.bounds ? ev.bounds : null;
    if (!b) return { l: 0, r: COLS - 1, t: 0, b: ROWS - 1 };
    return {
      l: Math.max(0, b.l | 0), r: Math.min(COLS - 1, b.r | 0),
      t: Math.max(0, b.t | 0), b: Math.min(ROWS - 1, b.b | 0),
    };
  }

  // BFS (4 vizinhos, voando por cima de paredes/tijolos) em casas seguras a
  // partir de (sx,sy). Guarda o primeiro passo e a profundidade de cada casa
  // visitada. Grade 15×13: barato.
  function thiefBfsSafe(threats, sx, sy, bounds) {
    const seen = new Map();
    const q = [{ x: sx, y: sy, first: null, steps: 0 }];
    seen.set(key(sx, sy), q[0]);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let qi = 0; qi < q.length; qi++) {
      const cur = q[qi];
      for (let di = 0; di < 4; di++) {
        const nx = cur.x + dirs[di][0], ny = cur.y + dirs[di][1];
        if (!thiefCellAllowed(threats, nx, ny, bounds)) continue;
        const nk = key(nx, ny);
        if (seen.has(nk)) continue;
        const first = cur.first || { x: nx, y: ny };
        const node = { x: nx, y: ny, first, steps: cur.steps + 1 };
        seen.set(nk, node);
        q.push(node);
      }
    }
    return { seen, q };
  }

  // Distância (px, arredondada para cima) de uma rota segura do ponto atual
  // até (tx,ty): linha reta se o trecho é livre; senão BFS por casas seguras
  // (contorna bombas/chamas). Infinity se não houver rota segura.
  function thiefRouteDist(threats, x0, y0, tx, ty, bounds) {
    const lim = bounds || null;
    const straight = Math.hypot(tx - x0, ty - y0);
    if (!thiefSegmentDanger(threats, x0, y0, tx, ty, null)) return straight;
    const sc = thiefCell(x0, y0), tc = thiefCell(tx, ty);
    if (!sc || !tc) return Infinity;
    if (!thiefCellAllowed(threats, sc.x, sc.y, lim)) return Infinity;
    if (!thiefCellAllowed(threats, tc.x, tc.y, lim)) return Infinity;
    const { seen } = thiefBfsSafe(threats, sc.x, sc.y, lim);
    const node = seen.get(key(tc.x, tc.y));
    if (!node) return Infinity;
    return node.steps * TILE + TILE;
  }

  // Próximo ponto de uma rota segura até (tx,ty) — usado na perseguição,
  // ronda, bote, fuga e saída quando o voo direto cruza perigo. Devolve o
  // centro da próxima casa (primeiro passo) ou null se não houver rota.
  function thiefSafeWaypoint(threats, x0, y0, tx, ty, bounds) {
    const sc = thiefCell(x0, y0);
    const tc = thiefCell(tx, ty);
    if (!sc) {
      // Fora do tabuleiro (poleiro/cenário): procura a casa segura da
      // componente alcançável mais próxima de onde ela está, com visada livre.
      let root = null;
      if (tc && thiefCellAllowed(threats, tc.x, tc.y, bounds)) root = tc;
      else {
        let best = null, bestD = Infinity;
        const l = bounds ? Math.max(0, bounds.l) : 0;
        const r = bounds ? Math.min(COLS - 1, bounds.r) : COLS - 1;
        const t = bounds ? Math.max(0, bounds.t) : 0;
        const b = bounds ? Math.min(ROWS - 1, bounds.b) : ROWS - 1;
        for (let y = t; y <= b; y++) {
          for (let x = l; x <= r; x++) {
            if (!thiefCellAllowed(threats, x, y, bounds)) continue;
            const c = cellCenter(x, y);
            const d = (c.x - tx) * (c.x - tx) + (c.y - ty) * (c.y - ty);
            if (d < bestD) { bestD = d; best = { x, y }; }
          }
        }
        root = best;
      }
      if (!root) return null;
      const { q } = thiefBfsSafe(threats, root.x, root.y, bounds);
      let goal = null, goalD = Infinity;
      for (let i = 0; i < q.length; i++) {
        const c = cellCenter(q[i].x, q[i].y);
        if (thiefSegmentDanger(threats, x0, y0, c.x, c.y, null)) continue;
        const d = (c.x - x0) * (c.x - x0) + (c.y - y0) * (c.y - y0);
        if (d < goalD) { goalD = d; goal = c; }
      }
      return goal;
    }
    if (!thiefCellAllowed(threats, sc.x, sc.y, bounds)) return null;
    const { seen } = thiefBfsSafe(threats, sc.x, sc.y, bounds);
    const targetOk = tc && thiefCellAllowed(threats, tc.x, tc.y, bounds);
    let bestNode = null, bestD = Infinity;
    if (targetOk) bestNode = seen.get(key(tc.x, tc.y)) || null;
    else {
      for (const node of seen.values()) {
        const c = cellCenter(node.x, node.y);
        const d = (c.x - tx) * (c.x - tx) + (c.y - ty) * (c.y - ty);
        if (d < bestD) { bestD = d; bestNode = node; }
      }
    }
    if (!bestNode || !bestNode.first) return null;
    return cellCenter(bestNode.first.x, bestNode.first.y);
  }

  // Casa segura mais próxima para escapar AGORA de uma casa ameaçada (a casa
  // atual pode estar na área de uma bomba que ainda vai explodir; o trajeto
  // não pode cruzar outra casa perigosa).
  function thiefEscapeWaypoint(threats, x0, y0, bounds) {
    const sc = thiefCell(x0, y0);
    let best = null, bestD = Infinity;
    const l = bounds ? Math.max(0, bounds.l) : 0;
    const r = bounds ? Math.min(COLS - 1, bounds.r) : COLS - 1;
    const t = bounds ? Math.max(0, bounds.t) : 0;
    const b = bounds ? Math.min(ROWS - 1, bounds.b) : ROWS - 1;
    for (let y = t; y <= b; y++) {
      for (let x = l; x <= r; x++) {
        if (!thiefCellAllowed(threats, x, y, bounds)) continue;
        const c = cellCenter(x, y);
        const d = (c.x - x0) * (c.x - x0) + (c.y - y0) * (c.y - y0);
        if (d >= bestD) continue;
        if (thiefSegmentDanger(threats, x0, y0, c.x, c.y, sc)) continue;
        bestD = d; best = c;
      }
    }
    return best;
  }

  // Navegação com waypoint comprometido (anti-vaivém): ao cruzar uma área
  // de perigo, a borboleta escolhe UM waypoint seguro (primeiro passo da
  // rota BFS / casa segura mais próxima) e voa até ele sem reconsiderar o
  // passinho direto a cada tick. O waypoint é limpo ao chegar, se a casa
  // virar perigo, se as ameaças mudarem, se o destino mudar de casa, se a
  // fase mudar (clearNav nos inícios/reset) ou após um timeout curto.
  // Constantes locais (não alteram shared/rules.js).
  const THIEF_NAV_ARRIVE = 6;     // px: distância para considerar o waypoint alcançado
  const THIEF_NAV_TTL_MS = 1800;  // ms: validade máxima de um waypoint comprometido

  function thiefClearNav(th) {
    th.navX = null; th.navY = null;
    th.navTtl = 0; th.navAfter = null; th.navSig = null;
  }

  function thiefThreatSig(threats) {
    let s = '';
    for (let i = 0; i < threats.length; i++) {
      const t = threats[i];
      if (!t) continue;
      if (t.id != null) s += t.id + ':' + t.endAt + ':' + t.cells.size + '|';
      else s += 'f:' + t.cells.size + ':' + (t.cells.size ? t.cells.values().next().value : '') + '|';
    }
    return s;
  }

  function thiefDestKey(tx, ty) {
    const c = thiefCell(tx, ty);
    return c ? key(c.x, c.y) : 'out';
  }

  // Segue o waypoint comprometido (se válido). Devolve true se moveu neste
  // tick; false se não há waypoint válido (estado limpo) ou se o passo
  // cruzaria perigo (estado limpo; quem chamou recalcula).
  function thiefStepNav(th, dt, speed, threats, bounds, allow) {
    if (th.navX == null || th.navY == null) return false;
    th.navTtl -= dt;
    if (!(th.navTtl > 0)) { thiefClearNav(th); return false; }
    const nc = thiefCell(th.navX, th.navY);
    if (!nc || !thiefCellAllowed(threats, nc.x, nc.y, bounds)) { thiefClearNav(th); return false; }
    if (th.navSig !== thiefThreatSig(threats)) { thiefClearNav(th); return false; }
    const wdx = th.navX - th.x, wdy = th.navY - th.y, wd = Math.hypot(wdx, wdy);
    if (wd <= THIEF_NAV_ARRIVE) { thiefClearNav(th); return false; }
    const step = speed * dt;
    const mx = th.x + (wdx / wd) * Math.min(step, wd);
    const my = th.y + (wdy / wd) * Math.min(step, wd);
    if (thiefSegmentDanger(threats, th.x, th.y, mx, my, allow)) { thiefClearNav(th); return false; }
    stepThief(th, th.navX, th.navY, dt, speed);
    if (Math.hypot(th.navX - th.x, th.navY - th.y) <= THIEF_NAV_ARRIVE) thiefClearNav(th);
    return true;
  }

  // Passo de escape (casa atual em perigo): vai para a casa segura mais
  // próxima com segmento livre, sem atravessar outra casa em perigo, com o
  // waypoint de escape comprometido até chegar (em um sentido só).
  function thiefStepEscape(th, dt, speed, threats, bounds) {
    if (!(dt > 0) || !(speed > 0)) return false;
    const sc = thiefCell(th.x, th.y);
    if (th.navX != null && th.navAfter !== '#escape') thiefClearNav(th);
    if (th.navX != null && thiefStepNav(th, dt, speed, threats, bounds, sc)) return true;
    const wp = thiefEscapeWaypoint(threats, th.x, th.y, bounds);
    if (!wp) return false;
    const wc = thiefCell(wp.x, wp.y);
    if (!wc || !thiefCellAllowed(threats, wc.x, wc.y, bounds)) return false;
    const dx = wp.x - th.x, dy = wp.y - th.y;
    if (!(Math.hypot(dx, dy) > 1e-6)) return false;
    th.navX = wp.x; th.navY = wp.y;
    th.navTtl = THIEF_NAV_TTL_MS;
    th.navAfter = '#escape';
    th.navSig = thiefThreatSig(threats);
    return thiefStepNav(th, dt, speed, threats, bounds, sc);
  }

  // Movimento seguro (todas as fases): voa direto se o trecho é livre; se
  // cruzar perigo, contorna por casas seguras (BFS) rumo ao destino com
  // waypoint comprometido (sem vaivém na borda da área de perigo); se já
  // estiver numa casa ameaçada, escapa para a casa segura mais próxima.
  // Nunca avança para uma casa em perigo.
  function thiefMove(th, tx, ty, dt, speed, threats, bounds) {
    if (!(dt > 0) || !(speed > 0)) return false;
    const sc = thiefCell(th.x, th.y);
    if (sc && cellDanger(threats, sc.x, sc.y)) {
      thiefClearNav(th);
      return thiefStepEscape(th, dt, speed, threats, bounds);
    }
    const destKey = thiefDestKey(tx, ty);
    if (th.navX != null) {
      if (th.navAfter !== destKey) thiefClearNav(th);
      // Com a linha reta inteira até o destino livre, volta ao voo direto.
      else if (!thiefSegmentDanger(threats, th.x, th.y, tx, ty, sc)) thiefClearNav(th);
    }
    if (th.navX != null && thiefStepNav(th, dt, speed, threats, bounds, sc)) return true;
    const dx = tx - th.x, dy = ty - th.y;
    const dist = Math.hypot(dx, dy);
    if (!(dist > 1e-6)) return false;
    const step = speed * dt;
    const nx = th.x + (dx / dist) * Math.min(step, dist);
    const ny = th.y + (dy / dist) * Math.min(step, dist);
    if (!thiefSegmentDanger(threats, th.x, th.y, nx, ny, sc)) {
      stepThief(th, tx, ty, dt, speed);
      return true;
    }
    const wp = thiefSafeWaypoint(threats, th.x, th.y, tx, ty, bounds);
    if (!wp) return false;
    const wc = thiefCell(wp.x, wp.y);
    if (!wc || !thiefCellAllowed(threats, wc.x, wc.y, bounds)) return false;
    const wdx = wp.x - th.x, wdy = wp.y - th.y;
    if (!(Math.hypot(wdx, wdy) > 1e-6)) return false;
    th.navX = wp.x; th.navY = wp.y;
    th.navTtl = THIEF_NAV_TTL_MS;
    th.navAfter = destKey;
    th.navSig = thiefThreatSig(threats);
    return thiefStepNav(th, dt, speed, threats, bounds, sc);
  }

  // Poleiro da borboleta no cenário (fora do tabuleiro), em px do tabuleiro.
  function thiefRoostFor(th) {
    if (typeof RULES.thiefRoost === 'function') return RULES.thiefRoost(th.idx);
    const m = RULES.THIEF_SPAWN_MARGIN;
    return { x: -m, y: TILE * 2 };
  }

  function targetBombsOf(room, targetId) {
    if (targetId == null) return [];
    const out = [];
    // v1.9: bomba na mão do Lançador ou em voo não é alvo de roubo.
    for (const b of room.bombs) if (b && !b.exploding && !b.heldBy && !b.flying && b.ownerId === targetId) out.push(b);
    return out;
  }

  function targetHasNuke(room, targetId) {
    for (const b of room.bombs) {
      if (b && !b.exploding && !b.heldBy && !b.flying && b.ownerId === targetId && b.kind === 'nuke') return true;
    }
    return false;
  }

  // Parâmetros de voo/perseguição da borboleta. No modo difícil (`ev.hard`) a
  // borboleta é bem mais agressiva (constantes THIEF_HARD_*): orbita mais
  // perto, quase sem hesitação, voa/bota mais rápido, com menos margem de
  // segurança (alcança bombas mais longe) e carrega/larga mais depressa. No
  // normal (ou sem `ev`) valem as constantes THIEF_* de sempre.
  function thiefTuning(ev) {
    const hard = !!(ev && ev.hard);
    return {
      speed: hard ? RULES.THIEF_HARD_SPEED : RULES.THIEF_SPEED,
      strikeSpeed: hard ? RULES.THIEF_HARD_STRIKE_SPEED : RULES.THIEF_STRIKE_SPEED,
      detour: hard ? RULES.THIEF_HARD_STRIKE_DETOUR : RULES.THIEF_STRIKE_DETOUR,
      safetyMs: hard ? RULES.THIEF_HARD_SAFETY_MS : RULES.THIEF_SAFETY_MS,
      reconfirmMs: hard ? RULES.THIEF_HARD_RECONFIRM_MS : RULES.THIEF_RECONFIRM_MS,
      orbitR: hard ? RULES.THIEF_HARD_ORBIT_R : RULES.THIEF_ORBIT_R,
      orbitW: hard ? RULES.THIEF_HARD_ORBIT_W : RULES.THIEF_ORBIT_W,
      hoverMs: hard ? RULES.THIEF_HARD_HOVER_MS : RULES.THIEF_HOVER_MS,
      hoverGapMs: hard ? RULES.THIEF_HARD_HOVER_GAP_MS : RULES.THIEF_HOVER_GAP_MS,
      carryMinMs: hard ? RULES.THIEF_HARD_CARRY_MIN_MS : RULES.THIEF_CARRY_MIN_MS,
      carryMaxMs: hard ? RULES.THIEF_HARD_CARRY_MAX_MS : RULES.THIEF_CARRY_MAX_MS,
    };
  }

  // Tempo de voo (rota × fator de curva / velocidade do bote) + margem de
  // segurança. `margin` = margem de segurança na decisão do bote; na
  // reconferência em andamento usa a margem de reconfirmação (a grande já foi
  // gasta uma vez). Os valores vêm de thiefTuning (hard = THIEF_HARD_*).
  function thiefFlightMs(dist, margin, ev) {
    const cfg = thiefTuning(ev);
    const sp = cfg.strikeSpeed || cfg.speed;
    const detour = cfg.detour || 1;
    const m = margin == null ? cfg.safetyMs : margin;
    return (Math.max(0, dist) * detour) / sp + m;
  }

  // Dá tempo de voar até a bomba antes de explodir? (rota segura real até a
  // bomba × fator de curva / velocidade do bote + margem <= pavio restante).
  // Não pega NUKE nem bomba congelada; cada bomba só pode ser alvo de um
  // bote (th.tried); não cruza a área de outra bomba/chama no caminho.
  function thiefCanSteal(room, th, b, now, threats, ev) {
    if (!b || b.exploding) return false;
    if (b.kind === 'nuke') return false;
    if (b.frozenUntil && b.frozenUntil > now) return false;
    if (th.tried.indexOf(b.id) !== -1) return false;
    const cfg = thiefTuning(ev);
    const left = b.explodeAt - now;
    if (!(left > cfg.safetyMs + 1)) return false;
    const c = thiefBombCenter(b);
    const ths = threats || thiefThreats(room, now, b.id);
    const route = thiefRouteDist(ths, th.x, th.y, c.x, c.y);
    if (!Number.isFinite(route)) return false;
    return thiefFlightMs(route, null, ev) <= left + 1e-9;
  }

  // Melhor bomba do alvo que ainda dá tempo de roubar com segurança (a mais
  // urgente: menor explodeAt). Devolve { bomb, threats } ou null.
  function thiefPickSteal(room, th, target, now, ev) {
    const list = targetBombsOf(room, target.id);
    list.sort((a, b) => a.explodeAt - b.explodeAt);
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!thiefCanSteal(room, th, b, now, null, ev)) continue;
      const threats = thiefThreats(room, now, b.id);
      return { bomb: b, threats };
    }
    return null;
  }

  function thiefLateTargetBomb(room, th, target, now, ev) {
    const cfg = thiefTuning(ev);
    const list = targetBombsOf(room, target.id);
    for (const b of list) {
      if (!b || b.exploding || b.kind === 'nuke') continue;
      if (b.frozenUntil && b.frozenUntil > now) continue;
      if (th.tried.indexOf(b.id) !== -1) continue;
      const left = b.explodeAt - now;
      if (!(left > 0)) continue;
      if (left <= cfg.safetyMs + 1) return true;
      const c = thiefBombCenter(b);
      const threats = thiefThreats(room, now, b.id);
      const route = thiefRouteDist(threats, th.x, th.y, c.x, c.y);
      if (!Number.isFinite(route)) continue;
      if (thiefFlightMs(route, null, ev) > left + 1e-9) return true;
    }
    return false;
  }

  function turnThiefToward(th, target, dt) {
    let d = target - th.rot;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const lim = RULES.THIEF_TURN_RATE * Math.max(0, dt);
    if (lim <= 0) return;
    th.rot = Math.abs(d) <= lim ? target : th.rot + Math.sign(d) * lim;
    while (th.rot > Math.PI) th.rot -= Math.PI * 2;
    while (th.rot < -Math.PI) th.rot += Math.PI * 2;
  }

  // Move a borboleta em direção a (tx, ty) por no máximo speed×dt px; mantém
  // direção (vx/vy), rotação suave do corpo e o rastro recente (th.path).
  function stepThief(th, tx, ty, dt, speed) {
    const dx = tx - th.x, dy = ty - th.y;
    const dist = Math.hypot(dx, dy);
    if (!(dist > 1e-6) || !(dt > 0)) return dist;
    const step = Math.max(0, speed * dt);
    const nx = step < dist ? th.x + (dx / dist) * step : tx;
    const ny = step < dist ? th.y + (dy / dist) * step : ty;
    const mx = nx - th.x, my = ny - th.y;
    const moved = Math.hypot(mx, my);
    th.x = nx;
    th.y = ny;
    if (moved > 1e-9) {
      th.vx = mx / moved;
      th.vy = my / moved;
      turnThiefToward(th, Math.atan2(my, mx), dt);
      const last = th.path.length ? th.path[th.path.length - 1] : null;
      if (!last || Math.hypot(th.x - last.x, th.y - last.y) >= 4) {
        th.path.push({ x: th.x, y: th.y });
        while (th.path.length > RULES.THIEF_PATH_MAX) th.path.shift();
      }
    }
    return Math.max(0, dist - moved);
  }

  // Alvo elegível: vivo na rodada e sem NUKE plantado (com NUKE ela foge e
  // desiste daquele alvo, então ele nem entra no sorteio). O sorteio é
  // aleatório e independe de o jogador já ter bomba no tabuleiro — a ladra
  // primeiro ronda o alvo e só dá o bote quando ele planta uma bomba (mesma
  // sequência nos modos normal e difícil).
  function pickThiefTarget(room, rng) {
    const list = [];
    for (const p of room.players.values()) {
      if (p.inRound && p.alive && !targetHasNuke(room, p.id)) list.push(p);
    }
    if (!list.length) return null;
    list.sort((a, b) => ((a.slot || 0) - (b.slot || 0)) || String(a.id).localeCompare(String(b.id)));
    return list[Math.floor(clampThief(rng()) * list.length)];
  }

  function makeThiefState(idx, lane) {
    const i = Math.max(0, Math.min(RULES.THIEF_BUTTERFLIES - 1, idx | 0));
    const ln = Number.isInteger(lane) && lane > 0 ? lane : 0;
    const roost = thiefRoostFor({ idx: i });
    return {
      idx: i,
      lane: ln,
      phase: 'idle',
      x: roost.x, y: roost.y, rot: 0, vx: 0, vy: 0,
      targetId: null, strikeId: null, fleeReason: null,
      path: [], tried: [],
      orbitA: 0, orbitDir: 1,
      hoverUntil: 0, hoverNextAt: 0,
      sessions: 0, botes: 0, steals: 0, drops: 0, visits: 0,
      // Modo difícil: instante (ms) em que pode sair para a próxima sessão
      // depois de largar a bomba; 0 = livre. Não é zerado no reset do idle
      // (a pausa continua contando enquanto ela volta ao poleiro).
      coolUntil: 0,
      bomb: null,
      wanderX: null, wanderY: null, wanderAt: 0,
      leaveX: null, leaveY: null,
      navX: null, navY: null, navTtl: 0, navAfter: null, navSig: null,
      visitPhase: null, visitUntil: 0, visitX: null, visitY: null, visitAt: 0,
      visitNextMs: 0, resumeHunt: false,
      lastAt: 0,
      // Plano da lane deste slot (atualizado no início de cada tick do slot).
      planTotal: 0, unlocked: 0,
    };
  }

  // Lane de um item de ev.thiefPlan (item sem `lane` pertence à lane 0).
  function thiefItemLane(item) {
    const l = Number(item && item.lane);
    return Number.isInteger(l) && l > 0 ? l : 0;
  }

  // Estatísticas do plano da lane do slot: total de itens da lane e quantos
  // já foram liberados até `now`. Cada slot só enxerga a própria lane.
  function thiefSlotPlanStats(ev, th, now) {
    const plan = Array.isArray(ev && ev.thiefPlan) ? ev.thiefPlan : [];
    const lane = th && Number.isInteger(th.lane) && th.lane > 0 ? th.lane : 0;
    let total = 0, unlocked = 0;
    for (let i = 0; i < plan.length; i++) {
      const item = plan[i];
      if (!item || thiefItemLane(item) !== lane) continue;
      total += 1;
      if (now >= ev.startedAt + item.at) unlocked += 1;
    }
    return { total, unlocked };
  }

  function resetThiefIdle(th) {
    th.phase = 'idle';
    th.targetId = null;
    th.strikeId = null;
    th.fleeReason = null;
    th.tried = [];
    th.vx = 0; th.vy = 0;
    th.path = [];
    th.hoverUntil = 0; th.hoverNextAt = 0;
    th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
    th.leaveX = null; th.leaveY = null;
    thiefClearNav(th);
    th.visitPhase = null; th.visitUntil = 0; th.visitX = null; th.visitY = null; th.visitAt = 0;
    th.visitNextMs = 0; th.resumeHunt = false;
  }

  // Saída: volta para o poleiro dela no cenário (fora do tabuleiro).
  function chooseLeavePoint(th) {
    const r = thiefRoostFor(th);
    th.leaveX = r.x;
    th.leaveY = r.y;
  }

  function startThiefLeave(room, ev, th, now, reason) {
    th.phase = 'leave';
    th.visitPhase = null;
    th.strikeId = null;
    th.fleeReason = null;
    th.hoverUntil = 0;
    th.visitNextMs = 0; th.resumeHunt = false;
    th.vx = 0; th.vy = 0;
    thiefClearNav(th);
    chooseLeavePoint(th);
    room.fx.push({ k: 'thiefEnd', idx: th.idx, reason: reason || 'done' });
  }

  function startThiefFlee(room, ev, th, now, reason) {
    th.phase = 'flee';
    th.strikeId = null;
    th.fleeReason = reason || 'threat';
    th.hoverUntil = 0;
    thiefClearNav(th);
  }

  // Início de uma tentativa: escolhe o alvo entre TODOS os personagens
  // jogando (humanos e bots vivos na rodada) e sai do poleiro da borboleta
  // no cenário (mesma posição do índice dela) voando devagar até o alvo.
  function startThiefAttempt(room, ev, th, now) {
    const rng = ev.rng || Math.random;
    const target = pickThiefTarget(room, rng);
    if (!target) return false;
    const roost = thiefRoostFor(th);
    th.x = roost.x;
    th.y = roost.y;
    const tp = playerPos(target);
    th.rot = Math.atan2(tp.y - th.y, tp.x - th.x);
    th.vx = Math.cos(th.rot);
    th.vy = Math.sin(th.rot);
    th.sessions += 1;
    th.coolUntil = 0;
    th.targetId = target.id;
    th.strikeId = null;
    th.fleeReason = null;
    th.tried = [];
    th.orbitDir = clampThief(rng()) < 0.5 ? -1 : 1;
    th.orbitA = clampThief(rng()) * Math.PI * 2;
    th.hoverUntil = 0;
    th.hoverNextAt = now + 1800 + clampThief(rng()) * 1600;
    th.path = [{ x: th.x, y: th.y }];
    th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
    th.leaveX = null; th.leaveY = null;
    thiefClearNav(th);
    th.visitPhase = null; th.visitUntil = 0;
    th.visitNextMs = 0; th.resumeHunt = false;
    th.phase = 'hunt';
    th.lastAt = now;
    room.fx.push({ k: 'thiefStart', idx: th.idx, x: Math.round(th.x * 10) / 10, y: Math.round(th.y * 10) / 10, targetId: target.id });
    return true;
  }

  function startThiefStrike(room, ev, th, now, bomb, target) {
    th.strikeId = bomb.id;
    // Bote único: cada bomba só pode ser alvo de um bote, e cada item do
    // plano libera no máximo um bote (limite da rodada).
    th.tried.push(bomb.id);
    while (th.tried.length > 24) th.tried.shift();
    th.botes += 1;
    th.phase = 'strike';
    th.fleeReason = null;
    th.hoverUntil = 0;
    thiefClearNav(th);
    room.fx.push({ k: 'thiefDive', idx: th.idx, bombId: bomb.id, x: bomb.x, y: bomb.y, ownerId: target.id });
  }

  // Pega a bomba do tabuleiro: some de room.bombs (colisão, bots etc.), o
  // pavio é pausado (fuseLeft guardado) e ela vai para o inventário (máx. 1).
  function grabThiefBomb(room, ev, th, now, bomb) {
    if (th.bomb) return false;
    const idx = room.bombs.indexOf(bomb);
    if (idx === -1) return false;
    // v1.9: a borboleta não pega bomba na mão do Lançador nem em voo.
    if (bomb.heldBy || bomb.flying) return false;
    if (bomb.kind === 'nuke' || (bomb.frozenUntil && bomb.frozenUntil > now)) return false;
    const left = bomb.explodeAt - now;
    if (!(left > 0)) return false;
    const rng = ev.rng || Math.random;
    const fuseLeft = Math.max(1, left);
    room.bombs.splice(idx, 1);
    // A bomba deixa de contar no tabuleiro (colisão, bots etc.) e libera o
    // slot do dono uma única vez; `thiefDetached` evita descontar de novo
    // quando ela explodir depois de largada (ver processExplosions).
    if (bomb.owner && !bomb.thiefDetached) {
      bomb.thiefDetached = true;
      bomb.owner.activeBombs = Math.max(0, bomb.owner.activeBombs - 1);
      if (isDefaultSlot(bomb.kind)) bomb.owner.activeDefault = Math.max(0, (bomb.owner.activeDefault || 0) - 1);
    }
    // Se o Boneco de Neve já tinha descongelado a bomba, solta a trava do
    // Toque Congelante (mesmo tratamento de sealCells) antes de limpar frozenBy.
    if (bomb.frozenBy) {
      const fo = room.players.get(bomb.frozenBy);
      if (fo && fo.frozenBombId === bomb.id) fo.frozenBombId = 0;
    }
    bomb.frozenUntil = 0;
    bomb.frozenBy = null;
    bomb.exploding = false;
    bomb.queued = false;
    const carryCfg = thiefTuning(ev);
    const carryMs = Math.round(carryCfg.carryMinMs + clampThief(rng()) * (carryCfg.carryMaxMs - carryCfg.carryMinMs));
    // Antecipa a largada se a rodada estiver perto de acabar, mas carrega ao
    // menos THIEF_MIN_CARRY_MS depois de roubar.
    const dropAt = Math.min(now + carryMs, Math.max(now + RULES.THIEF_MIN_CARRY_MS, ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS));
    const bombChar = bomb.char || (bomb.owner && bomb.owner.char) || 'robo';
    th.bomb = {
      ref: bomb,
      bombId: bomb.id,
      kind: bomb.kind || 'default',
      char: bombChar,
      ownerId: bomb.ownerId,
      fuseLeft,
      fuseMs: bomb.fuseMs || 0,
      carryMs,
      dropAt,
      grabbedAt: now,
      stealCell: { x: bomb.x, y: bomb.y }, // casa do plantio: nunca devolver a bomba ali
      dropCell: null,   // casa-alvo da largada física (null = nenhuma válida ainda)
      dropPickAt: 0,    // próxima tentativa de escolher casa-alvo (throttle)
      trap: false,      // casa-alvo escolhida para armar armadilha (cobre alguém)
    };
    th.steals += 1;
    th.strikeId = null;
    th.phase = 'carry';
    th.hoverUntil = 0;
    th.hoverNextAt = now + 1600 + clampThief(rng()) * 1400;
    th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
    thiefClearNav(th);
    const cen = thiefBombCenter(bomb);
    room.fx.push({
      k: 'thiefSteal', idx: th.idx, bombId: bomb.id, x: bomb.x, y: bomb.y,
      ex: cen.x, ey: cen.y, bx: cen.x, by: cen.y,
      kind: th.bomb.kind, ownerId: bomb.ownerId, carryMs, fuseLeft: Math.round(fuseLeft),
    });
    return true;
  }

  // Limites em px da arena atual (miolo que o fechamento em anéis ainda não
  // selou), com folga THIEF_CARRY_PAD nas bordas.
  function thiefCarryBounds(ev) {
    const b = ev.bounds;
    const pad = RULES.THIEF_CARRY_PAD;
    return {
      x0: b.l * TILE + pad, x1: (b.r + 1) * TILE - pad,
      y0: b.t * TILE + pad, y1: (b.b + 1) * TILE - pad,
    };
  }

  // Jogador (vivo, na rodada) em cima da casa? Confere a casa do centro e a
  // caixa do jogador (mesma meia-largura HALF do servidor).
  function thiefPlayerOnCell(room, cx, cy) {
    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) continue;
      const pos = playerPos(p);
      const l = Math.floor((pos.x - THIEF_PLAYER_HALF) / TILE);
      const r = Math.floor((pos.x + THIEF_PLAYER_HALF - 0.001) / TILE);
      const t = Math.floor((pos.y - THIEF_PLAYER_HALF) / TILE);
      const b = Math.floor((pos.y + THIEF_PLAYER_HALF - 0.001) / TILE);
      if (cx >= l && cx <= r && cy >= t && cy <= b) return true;
      if (p.cx === cx && p.cy === cy) return true;
      if (p.nx === cx && p.ny === cy) return true;
    }
    return false;
  }

  // Ponto de passeio/ronda: centro de uma casa segura dentro dos limites
  // (em casas) com um leve jitter que não sai da casa; prefere pontos a pelo
  // menos `minDist` px do ponto atual para dar voos amplos e lentos.
  function thiefRoamPoint(th, rng, threats, cb, px, minDist, maxDist) {
    const cands = [];
    for (let y = cb.t; y <= cb.b; y++) {
      for (let x = cb.l; x <= cb.r; x++) {
        if (!thiefCellAllowed(threats, x, y, cb)) continue;
        const c = cellCenter(x, y);
        const cpx = Math.max(px.x0 + 2, Math.min(px.x1 - 2, c.x));
        const cpy = Math.max(px.y0 + 2, Math.min(px.y1 - 2, c.y));
        cands.push({ x: cpx, y: cpy, d: Math.hypot(cpx - th.x, cpy - th.y) });
      }
    }
    if (!cands.length) return null;
    const far = cands.filter((c) => c.d >= minDist);
    let pool = far.length ? far : cands;
    if (maxDist != null) {
      const near = pool.filter((c) => c.d <= maxDist);
      if (near.length) pool = near;
    }
    const pick = pool[Math.floor(clampThief(rng()) * pool.length)];
    // jitter de até ±9 px: continua dentro da mesma casa (meia casa = 24 px)
    const jx = (clampThief(rng()) - 0.5) * 18;
    const jy = (clampThief(rng()) - 0.5) * 18;
    return {
      x: Math.max(px.x0 + 2, Math.min(px.x1 - 2, pick.x + jx)),
      y: Math.max(px.y0 + 2, Math.min(px.y1 - 2, pick.y + jy)),
    };
  }

  // Casas T_EMPTY livres dentro dos limites atuais da arena: sem parede,
  // tijolo, bomba/NUKE, chama, power-up, jogador em cima e fora da área de
  // explosão de qualquer bomba ativa (presente ou futura).
  function thiefDropCells(room, ev, now, threats) {
    const b = ev.bounds;
    const out = [];
    const occupied = new Set();
    for (const bomb of room.bombs) if (bomb) occupied.add(key(bomb.x, bomb.y));
    for (const u of room.powerups) if (u) occupied.add(key(u.x, u.y));
    const burning = new Set();
    for (const f of room.flames) if (f && f.until > now) burning.add(key(f.x, f.y));
    for (let y = b.t; y <= b.b; y++) {
      for (let x = b.l; x <= b.r; x++) {
        const k = key(x, y);
        if (room.map[y][x] !== T_EMPTY) continue;
        if (occupied.has(k) || burning.has(k)) continue;
        if (threats && cellDanger(threats, x, y)) continue;
        if (thiefPlayerOnCell(room, x, y)) continue;
        out.push({ x, y });
      }
    }
    return out;
  }

  // A casa `cell` está livre para receber a bomba agora? (T_EMPTY dentro
  // dos limites atuais da arena, sem bomba/power-up/chama/jogador e fora da
  // área de explosão de qualquer bomba/chama atual).
  function thiefDropCellFree(room, ev, now, cell, threats) {
    if (!cell) return false;
    const b = ev.bounds;
    if (cell.x < b.l || cell.x > b.r || cell.y < b.t || cell.y > b.b) return false;
    if (cell.x < 0 || cell.y < 0 || cell.x >= COLS || cell.y >= ROWS) return false;
    if (room.map[cell.y][cell.x] !== T_EMPTY) return false;
    for (const bomb of room.bombs) if (bomb && bomb.x === cell.x && bomb.y === cell.y) return false;
    for (const u of room.powerups) if (u && u.x === cell.x && u.y === cell.y) return false;
    for (const f of room.flames) if (f && f.until > now && f.x === cell.x && f.y === cell.y) return false;
    if (threats && cellDanger(threats, cell.x, cell.y)) return false;
    if (thiefPlayerOnCell(room, cell.x, cell.y)) return false;
    return true;
  }

  // Largar em `cell` ainda dá tempo de sair da área da própria bomba com o
  // pavio `fuseLeft` e a folga THIEF_DROP_SAFETY_MS? (mesma conta da largada
  // segura: passo de fuga até o ponto seguro mais próximo + folga).
  function thiefDropEscapeOk(room, ev, bomb, cell, threats, fuseLeft) {
    const cen = cellCenter(cell.x, cell.y);
    const testBomb = { kind: bomb.kind, x: cell.x, y: cell.y, ex: cen.x, ey: cen.y, range: bomb.range };
    const blast = thiefBombBlast(room, testBomb);
    const extra = threats.concat([{
      id: bomb.id,
      cells: new Set(blast.map((c) => key(c[0], c[1]))),
      explodeAt: 0,
      endAt: Infinity,
    }]);
    const wp = thiefEscapeWaypoint(extra, cen.x, cen.y, thiefCellBounds(ev));
    if (!wp) return false;
    const esc = Math.hypot(wp.x - cen.x, wp.y - cen.y);
    return esc / RULES.THIEF_FLEE_SPEED + RULES.THIEF_DROP_SAFETY_MS <= fuseLeft;
  }

  // A caixa do jogador (mesma meia-largura THIEF_PLAYER_HALF) ou a casa
  // atual/próxima dele é coberta pela explosão da bomba de teste?
  function thiefBlastHitsPlayer(blastSet, p) {
    if (blastSet.has(key(p.cx, p.cy))) return true;
    if (Number.isFinite(p.nx) && Number.isFinite(p.ny) && blastSet.has(key(p.nx, p.ny))) return true;
    const pos = playerPos(p);
    const l = Math.floor((pos.x - THIEF_PLAYER_HALF) / TILE);
    const r = Math.floor((pos.x + THIEF_PLAYER_HALF - 0.001) / TILE);
    const t = Math.floor((pos.y - THIEF_PLAYER_HALF) / TILE);
    const b = Math.floor((pos.y + THIEF_PLAYER_HALF - 0.001) / TILE);
    for (let y = t; y <= b; y++) {
      for (let x = l; x <= r; x++) {
        if (blastSet.has(key(x, y))) return true;
      }
    }
    return false;
  }

  // Quantas saídas ortogonais da casa (cx,cy) do jogador continuam livres
  // fora da explosão: casa T_EMPTY dentro dos limites atuais da arena, sem
  // bomba e fora do blast (paredes/tijolos já não são T_EMPTY).
  function thiefTrapExits(room, ev, blastSet, cx, cy) {
    const b = ev && ev.bounds ? ev.bounds : { l: 0, r: COLS - 1, t: 0, b: ROWS - 1 };
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let exits = 0;
    for (let d = 0; d < 4; d++) {
      const x = cx + dirs[d][0], y = cy + dirs[d][1];
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
      if (x < b.l || x > b.r || y < b.t || y > b.b) continue;
      if (room.map[y][x] !== T_EMPTY) continue;
      if (blastSet.has(key(x, y))) continue;
      let occupied = false;
      for (const bomb of room.bombs) {
        if (bomb && bomb.x === x && bomb.y === y) { occupied = true; break; }
      }
      if (occupied) continue;
      exits++;
    }
    return exits;
  }

  // Jogador "moscando": parado no centro da casa (sem andar) há pelo menos
  // THIEF_TRAP_IDLE_MS — o alvo mais certeiro da bomba-armadilha.
  function thiefPlayerIdle(p, now) {
    if (!p) return false;
    const cx = Number.isFinite(p.cx) ? p.cx : Math.floor((Number(p.x) || 0) / TILE);
    const cy = Number.isFinite(p.cy) ? p.cy : Math.floor((Number(p.y) || 0) / TILE);
    const px = Number.isFinite(p.x) ? p.x : (cx + 0.5) * TILE;
    const py = Number.isFinite(p.y) ? p.y : (cy + 0.5) * TILE;
    if (Math.hypot(px - (cx + 0.5) * TILE, py - (cy + 0.5) * TILE) > 4) return false;
    if (Number.isFinite(p.nx) && Number.isFinite(p.ny) && (p.nx !== cx || p.ny !== cy)) return false;
    if (now == null) return true;
    const idleMs = Number.isFinite(RULES.THIEF_TRAP_IDLE_MS) ? RULES.THIEF_TRAP_IDLE_MS : 600;
    const last = Number(p.lastMoveAt) || 0;
    return last <= 0 || now - last >= idleMs;
  }

  // Menor número de passos (casas T_EMPTY dentro dos limites atuais da
  // arena, sem bomba no caminho) da casa (sx,sy) do jogador até uma casa fora
  // da explosão `blastSet`; 0 se a casa atual já está fora; Infinity se não
  // houver fuga alcançável. `blockKey` é a casa da bomba largada (obstáculo:
  // o jogador não atravessa a própria bomba para fugir).
  function thiefEscapeSteps(room, ev, blastSet, sx, sy, blockKey) {
    const startK = key(sx, sy);
    if (!blastSet.has(startK)) return 0;
    const b = ev && ev.bounds ? ev.bounds : { l: 0, r: COLS - 1, t: 0, b: ROWS - 1 };
    if (sx < b.l || sx > b.r || sy < b.t || sy > b.b) return 0;
    const blocked = new Set();
    for (const bomb of room.bombs) if (bomb) blocked.add(key(bomb.x, bomb.y));
    if (blockKey && blockKey !== startK) blocked.add(blockKey);
    const seen = new Set([startK]);
    const qx = [sx], qy = [sy], qd = [0];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let qi = 0; qi < qx.length; qi++) {
      const x = qx[qi], y = qy[qi], d = qd[qi];
      if (d > 0 && !blastSet.has(key(x, y))) return d;
      for (let k = 0; k < 4; k++) {
        const nx = x + dirs[k][0], ny = y + dirs[k][1];
        if (nx < b.l || nx > b.r || ny < b.t || ny > b.b) continue;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        const nk = key(nx, ny);
        if (seen.has(nk) || blocked.has(nk)) continue;
        seen.add(nk); qx.push(nx); qy.push(ny); qd.push(d + 1);
      }
    }
    return Infinity;
  }

  // Explosão geométrica da bomba roubada se fosse largada na casa `cell`
  // (mesma geometria de thiefBombBlast: range/ex da bomba original).
  function thiefTestBlast(room, item, cell) {
    const ref = (item && item.ref) || {};
    const cen = cellCenter(cell.x, cell.y);
    const testBomb = {
      kind: (item && item.kind) || ref.kind || 'default',
      x: cell.x, y: cell.y, ex: cen.x, ey: cen.y, range: ref.range,
    };
    return thiefBombBlast(room, testBomb);
  }

  // O jogador sobrevive à explosão da bomba roubada em `boomAt`? Robô
  // Supercharged é imune a bomba comum e o Campo de Força ainda não usado
  // absorve uma explosão: nesses casos a casa não conta como armadilha.
  function thiefPlayerImmuneToDrop(p, item, boomAt) {
    if (!p) return true;
    const kind = (item && item.kind) || (item && item.ref && item.ref.kind) || 'default';
    if (kind === 'nuke') return false;
    if ((p.char || 'robo') === 'robo' && typeof isSupercharged === 'function' && isSupercharged(p, boomAt)) return true;
    if (p.shieldUntil && p.shieldUntil > boomAt && !p.shieldUsed) return true;
    return false;
  }

  // Inteligência de armadilha (nos dois modos, normal e difícil): pontuação
  // de soltar a bomba roubada na casa `cell` como ARMADILHA LETAL. Simula a
  // explosão da bomba ali (mesma geometria de thiefBombBlast; a bomba roubada
  // já saiu de room.bombs, então a casa de origem está livre) e só pontua
  // jogadores vivos que a explosão cobre E que não conseguem sair dela antes
  // do pavio acabar: passos de fuga em BFS (paredes, tijolos, outras bombas,
  // limites atuais e a própria bomba largada como obstáculo) × passo do
  // jogador + THIEF_TRAP_REACT_MS + atordoamento restante > item.fuseLeft.
  // Cobrir sem matar (ex.: quem está em campo aberto e pode dar um passo para
  // fora da cruz) vale 0: não é armadilha. Por jogador morto soma
  // THIEF_HARD_COVER_SCORE + THIEF_HARD_TARGET_BONUS se for o alvo do roubo +
  // THIEF_HARD_EXIT_SCORE por saída ortogonal bloqueada/tranca (4 − saídas
  // livres fora do blast) + THIEF_TRAP_IDLE_BONUS se está "moscando" (parado
  // no centro da casa há THIEF_TRAP_IDLE_MS) + THIEF_TRAP_KILL_BONUS.
  function thiefTrapScore(room, ev, th, item, cell, now) {
    if (!cell || !item) return 0;
    const blast = thiefTestBlast(room, item, cell);
    if (!blast.length) return 0;
    const blastSet = new Set(blast.map((c) => key(c[0], c[1])));
    const blockKey = key(cell.x, cell.y);
    const cover = Number.isFinite(RULES.THIEF_HARD_COVER_SCORE) ? RULES.THIEF_HARD_COVER_SCORE : 100;
    const targetBonus = Number.isFinite(RULES.THIEF_HARD_TARGET_BONUS) ? RULES.THIEF_HARD_TARGET_BONUS : 60;
    const exitScore = Number.isFinite(RULES.THIEF_HARD_EXIT_SCORE) ? RULES.THIEF_HARD_EXIT_SCORE : 25;
    const idleBonus = Number.isFinite(RULES.THIEF_TRAP_IDLE_BONUS) ? RULES.THIEF_TRAP_IDLE_BONUS : 80;
    const killBonus = Number.isFinite(RULES.THIEF_TRAP_KILL_BONUS) ? RULES.THIEF_TRAP_KILL_BONUS : 120;
    const reactMs = Number.isFinite(RULES.THIEF_TRAP_REACT_MS) ? RULES.THIEF_TRAP_REACT_MS : 260;
    const fuseLeft = Math.max(0, Number(item.fuseLeft) || 0);
    const boomAt = now + fuseLeft;
    const targetId = th ? th.targetId : null;
    let score = 0;
    for (const p of room.players.values()) {
      if (!p || !p.inRound || !p.alive) continue;
      if (!thiefBlastHitsPlayer(blastSet, p)) continue;
      if (thiefPlayerImmuneToDrop(p, item, boomAt)) continue;
      const pos = playerPos(p);
      const pcx = Number.isFinite(p.cx) ? p.cx : Math.floor(pos.x / TILE);
      const pcy = Number.isFinite(p.cy) ? p.cy : Math.floor(pos.y / TILE);
      const stepMs = Number.isFinite(p.stepMs) && p.stepMs > 0 ? p.stepMs : 300;
      const stunMs = p.stunUntil && p.stunUntil > now ? p.stunUntil - now : 0;
      const esc = thiefEscapeSteps(room, ev, blastSet, pcx, pcy, blockKey);
      if (Number.isFinite(esc) && esc * stepMs + reactMs + stunMs <= fuseLeft) continue;
      score += cover;
      if (targetId != null && p.id === targetId) score += targetBonus;
      const exits = thiefTrapExits(room, ev, blastSet, pcx, pcy);
      score += exitScore * Math.max(0, 4 - exits);
      if (thiefPlayerIdle(p, now)) score += idleBonus;
      score += killBonus;
    }
    return score;
  }

  // Casa-alvo da largada ainda é válida neste instante? (revalidada a cada
  // tick do voo: dentro dos limites atuais, livre, sem perigo, com fuga segura
  // — exceto sob pressão de fim de rodada — e alcançável por rota segura a
  // partir da posição atual). Casa de armadilha (normal e difícil) perde a
  // validade se a explosão deixar de matar algum jogador (fora do fim de
  // rodada forçado), para ela reescolher.
  function thiefDropTargetValid(room, ev, th, now, item, cell, threats, cb) {
    if (!item || !cell) return false;
    if (!thiefDropCellFree(room, ev, now, cell, threats)) return false;
    const force = now >= ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS;
    const fuseLeft = Math.max(1, item.fuseLeft);
    if (!force && !thiefDropEscapeOk(room, ev, item.ref, cell, threats, fuseLeft)) return false;
    if (item.trap && !force && thiefTrapScore(room, ev, th, item, cell, now) <= 0) return false;
    const cen = cellCenter(cell.x, cell.y);
    return Number.isFinite(thiefRouteDist(threats, th.x, th.y, cen.x, cen.y, cb));
  }

  // Escolhe a casa-alvo da largada: livre/segura e alcançável por rota segura
  // dentro dos limites atuais. Inteligência de armadilha (normal e difícil):
  // entre as casas que MATAM algum jogador (thiefTrapScore > 0: ele não tem
  // fuga antes do pavio), prefere a de maior pontuação (desempatando pela
  // menor rota/ETA; sorteio só entre empates exatos) — e a casa-armadilha é
  // atacada assim que a borboleta chega, sem esperar o dropAt. Sem armadilha
  // letal, continua carregando (rondando o alvo) até dropAt +
  // THIEF_TRAP_WINDOW_MS (ou o fim da rodada, force, que aceita qualquer casa
  // livre alcançável e escolhe a mais próxima). No descarte, NUNCA devolve a
  // bomba na casa onde ela foi roubada (item.stealCell) se houver outra opção
  // e prefere uma casa cuja explosão não cobre ninguém, a mais longe possível
  // do alvo — o roubo leva a bomba para longe em vez de entregá-la de volta.
  // null se não houver nenhuma casa livre/segura alcançável.
  function thiefPickDropTarget(room, ev, th, now, item, threats, cb, rng) {
    const cells = thiefDropCells(room, ev, now, threats);
    if (!cells.length) return null;
    const force = now >= ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS;
    const fuseLeft = Math.max(1, item.fuseLeft);
    const travel = Math.max(0.001, RULES.THIEF_SPEED);
    const windowMs = RULES.THIEF_TRAP_WINDOW_MS || 0;
    const trapDeadline = force || now >= item.dropAt + windowMs;
    const stealKey = item.stealCell ? key(item.stealCell.x, item.stealCell.y) : null;
    const target = th && th.targetId != null ? room.players.get(th.targetId) : null;
    const tpos = target && target.inRound && target.alive ? playerPos(target) : null;
    const build = (allowUnsafeEscape) => {
      const out = [];
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        if (!allowUnsafeEscape && !thiefDropEscapeOk(room, ev, item.ref, cell, threats, fuseLeft)) continue;
        const cen = cellCenter(cell.x, cell.y);
        const route = thiefRouteDist(threats, th.x, th.y, cen.x, cen.y, cb);
        if (!Number.isFinite(route)) continue;
        const ck = key(cell.x, cell.y);
        const trap = thiefTrapScore(room, ev, th, item, cell, now);
        let cover = 0, hitsTarget = false;
        if (!trap) {
          // Só para o descarte: quantos jogadores a explosão cobriria e se
          // cobre o alvo (o descarte prefere uma casa que não acerta ninguém).
          const blast = thiefTestBlast(room, item, cell);
          const blastSet = new Set(blast.map((b) => key(b[0], b[1])));
          for (const p of room.players.values()) {
            if (!p || !p.inRound || !p.alive) continue;
            if (!thiefBlastHitsPlayer(blastSet, p)) continue;
            cover++;
            if (target && p.id === target.id) hitsTarget = true;
          }
        }
        const dT = tpos ? Math.hypot(cen.x - tpos.x, cen.y - tpos.y) : 0;
        out.push({
          x: cell.x, y: cell.y, route, eta: route / travel, trap, cover, hitsTarget, dT,
          steal: stealKey != null && ck === stealKey,
        });
      }
      return out;
    };
    let cands = build(false);
    if (!cands.length && force) cands = build(true);
    if (!cands.length) return null;
    if (force) {
      // Fim de rodada: larga o mais perto possível, mas nunca de volta na
      // casa onde a bomba foi roubada se houver outra casa livre.
      const pool = cands.filter((c) => !c.steal);
      const list = (pool.length ? pool : cands).sort((a, b) => a.route - b.route);
      return { x: list[0].x, y: list[0].y, route: list[0].route, trap: false };
    }
    const traps = cands.filter((c) => c.trap > 0);
    if (traps.length) {
      let best = 0;
      for (const c of traps) if (c.trap > best) best = c.trap;
      const top = traps.filter((c) => c.trap === best);
      let minEta = Infinity;
      for (const c of top) if (c.eta < minEta) minEta = c.eta;
      const tied = top.filter((c) => c.eta <= minEta + 1e-6);
      const pick = tied[Math.floor(clampThief(rng()) * tied.length)];
      return { x: pick.x, y: pick.y, route: pick.route, trap: true };
    }
    if (!trapDeadline) return null;
    // Descarte sem armadilha letal: nunca a casa do plantio se houver outra;
    // entre as casas que não cobrem ninguém (ou cobrem o mínimo), a mais
    // distante do alvo (desempate: menor rota).
    const noSteal = cands.filter((c) => !c.steal);
    const pool0 = noSteal.length ? noSteal : cands;
    const harmless = pool0.filter((c) => c.cover === 0);
    let pool = harmless.length ? harmless : pool0.filter((c) => !c.hitsTarget);
    if (!pool.length) pool = pool0;
    const minCover = Math.min(...pool.map((c) => c.cover));
    pool = pool.filter((c) => c.cover === minCover);
    let pick = pool[0];
    for (const c of pool) {
      if (c.dT > pick.dT + 1e-6 || (Math.abs(c.dT - pick.dT) <= 1e-6 && c.route < pick.route)) pick = c;
    }
    return { x: pick.x, y: pick.y, route: pick.route, trap: false };
  }

  // Ponto de passeio lento ao redor da casa-alvo enquanto ainda é cedo para
  // ir até ela: casa segura dentro dos limites atuais, a até
  // THIEF_DROP_ROAM_R px do centro do alvo e a pelo menos 40 px da posição
  // atual (para o voo ser visível). null se não houver (fica pairando).
  function thiefDropRoamPoint(th, rng, threats, cb, target, px) {
    const cen = cellCenter(target.x, target.y);
    const cands = [];
    for (let y = cb.t; y <= cb.b; y++) {
      for (let x = cb.l; x <= cb.r; x++) {
        if (x === target.x && y === target.y) continue;
        if (!thiefCellAllowed(threats, x, y, cb)) continue;
        const c = cellCenter(x, y);
        if (Math.hypot(c.x - cen.x, c.y - cen.y) > RULES.THIEF_DROP_ROAM_R) continue;
        if (Math.hypot(c.x - th.x, c.y - th.y) < 40) continue;
        cands.push({
          x: Math.max(px.x0 + 2, Math.min(px.x1 - 2, c.x)),
          y: Math.max(px.y0 + 2, Math.min(px.y1 - 2, c.y)),
        });
      }
    }
    if (!cands.length) return null;
    return cands[Math.floor(clampThief(rng()) * cands.length)];
  }

  // Solta a bomba roubada NA casa-alvo `cell`, exatamente onde a borboleta
  // está: exige que ela esteja de fato na casa (mesma célula e a até
  // THIEF_DROP_R px do centro) — nunca teleporta a bomba. A bomba volta ao
  // tabuleiro com o pavio retomado de onde parou e o fx thiefDrop usa o ponto
  // real (casa + centro). Se ainda houver tentativas no plano e o alvo estiver
  // vivo, volta a perseguir o alvo; senão sai.
  function dropThiefBomb(room, ev, th, now, cell) {
    const item = th.bomb;
    if (!item || !cell) return false;
    const cur = thiefCell(th.x, th.y);
    if (!cur || cur.x !== cell.x || cur.y !== cell.y) return false;
    const cen = cellCenter(cell.x, cell.y);
    if (Math.hypot(th.x - cen.x, th.y - cen.y) > RULES.THIEF_DROP_R) return false;
    const b = item.ref;
    const fuseLeft = Math.max(1, item.fuseLeft);
    b.x = cell.x;
    b.y = cell.y;
    b.ex = cen.x;
    b.ey = cen.y;
    b.placedAt = now;
    b.explodeAt = now + fuseLeft;
    b.frozenUntil = 0;
    b.frozenBy = null;
    b.nextPushAt = 0;
    b.exploding = false;
    b.queued = false;
    room.bombs.push(b);
    th.bomb = null;
    th.drops += 1;
    th.hoverUntil = 0;
    th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
    thiefClearNav(th);
    room.fx.push({
      k: 'thiefDrop', idx: th.idx, bombId: b.id, x: cell.x, y: cell.y,
      ex: b.ex, ey: b.ey, bx: b.ex, by: b.ey,
      kind: item.kind, ownerId: b.ownerId,
    });
    if (ev.hard) {
      // Modo difícil: depois de cada largada ela sai de vez (volta ao
      // poleiro) e só inicia uma nova sessão — sorteando outro alvo — depois
      // de uma pausa aleatória (THIEF_HARD_GAP_MIN_MS..MAX_MS).
      const rng = ev.rng || Math.random;
      th.coolUntil = now + RULES.THIEF_HARD_GAP_MIN_MS +
        clampThief(rng()) * (RULES.THIEF_HARD_GAP_MAX_MS - RULES.THIEF_HARD_GAP_MIN_MS);
      startThiefLeave(room, ev, th, now, 'done');
    } else {
      const planTotal = Number.isInteger(th.planTotal)
        ? th.planTotal
        : thiefSlotPlanStats(ev, th, now).total;
      const target = room.players.get(th.targetId);
      if (th.botes < planTotal && target && target.inRound && target.alive && now < ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS) {
        th.phase = 'hunt';
      } else {
        startThiefLeave(room, ev, th, now, 'done');
      }
    }
    return true;
  }

  function thiefInFlames(room, th, now) {
    const c = thiefCell(th.x, th.y);
    if (!c) return false;
    for (const f of room.flames) {
      if (f && f.until > now && f.x === c.x && f.y === c.y) return true;
    }
    return false;
  }

  // Morreu nas chamas: se estava carregando, a bomba volta ao tabuleiro na
  // casa da morte e explode ali mesmo (explodeAt = now; o próximo
  // processExplosions a detona).
  function killThief(room, ev, th, now) {
    const px = th.x, py = th.y;
    const cx = Math.max(0, Math.min(COLS - 1, Math.floor(px / TILE)));
    const cy = Math.max(0, Math.min(ROWS - 1, Math.floor(py / TILE)));
    let hadBomb = false;
    if (th.bomb) {
      const b = th.bomb.ref;
      b.x = cx; b.y = cy;
      b.ex = (cx + 0.5) * TILE; b.ey = (cy + 0.5) * TILE;
      b.placedAt = now;
      b.explodeAt = now;
      b.frozenUntil = 0;
      b.frozenBy = null;
      b.nextPushAt = 0;
      b.exploding = false;
      b.queued = false;
      room.bombs.push(b);
      th.bomb = null;
      hadBomb = true;
    }
    room.fx.push({ k: 'thiefDie', idx: th.idx, x: cx, y: cy, px: Math.round(px * 10) / 10, py: Math.round(py * 10) / 10, bx: px, by: py, hadBomb });
    th.coolUntil = 0;
    resetThiefIdle(th);
  }

  // -----------------------------------------------------------------------
  // Visitas casuais (mesma borboleta do cenário, sem interação nenhuma):
  //   visitIn (sai do poleiro e desce para dentro da arena) → visit (passeia
  //   devagar com pausas e voos amplos, só desviando de fogo/bombas) →
  //   visitOut (volta ao poleiro). Sem roubo, sem alvo, sem bomba. Se uma
  //   tentativa de roubo for liberada no meio, a visita encerra e ela volta.
  // -----------------------------------------------------------------------
  function startThiefVisit(room, ev, th, now, item) {
    const roost = thiefRoostFor(th);
    const ms = Math.max(2000, Math.round(item && item.ms ? item.ms : RULES.THIEF_VISIT_MIN_MS));
    th.x = roost.x;
    th.y = roost.y;
    th.phase = 'visitIn';
    th.visitPhase = 'in';
    th.visitUntil = now + ms;
    th.visitX = null; th.visitY = null; th.visitAt = 0;
    thiefClearNav(th);
    // targetId/tried são preservados para retomar a perseguição depois da
    // visita quando ela interrompeu uma ronda; no snapshot ficam ocultos
    // durante a visita (targetId/strikeId null).
    th.strikeId = null; th.fleeReason = null;
    th.visitNextMs = 0;
    th.hoverUntil = 0; th.hoverNextAt = 0;
    th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
    th.leaveX = null; th.leaveY = null;
    th.visits = (th.visits || 0) + 1;
    th.rot = Math.atan2(MAP_H / 2 - th.y, MAP_W / 2 - th.x);
    th.vx = Math.cos(th.rot); th.vy = Math.sin(th.rot);
    th.path = [{ x: th.x, y: th.y }];
    th.lastAt = now;
    room.fx.push({
      k: 'thiefVisitStart', idx: th.idx,
      x: Math.round(th.x * 10) / 10, y: Math.round(th.y * 10) / 10,
      ms, phase: 'in',
    });
  }

  // Visita devida durante uma ronda (perseguição sem bote disponível agora):
  // primeiro sobe de volta ao poleiro; só então desce para a visita casual.
  function startThiefVisitHome(room, ev, th, now, item) {
    th.phase = 'visitHome';
    th.visitPhase = 'home';
    th.visitNextMs = Math.max(2000, Math.round(item && item.ms ? item.ms : RULES.THIEF_VISIT_MIN_MS));
    th.resumeHunt = true;
    th.hoverUntil = 0;
    th.vx = 0; th.vy = 0;
    thiefClearNav(th);
    chooseLeavePoint(th);
  }

  function finishThiefVisit(room, ev, th, now, reason) {
    const roost = thiefRoostFor(th);
    room.fx.push({
      k: 'thiefVisitEnd', idx: th.idx, reason: reason || 'done',
      x: Math.round(roost.x * 10) / 10, y: Math.round(roost.y * 10) / 10,
      px: Math.round(th.x * 10) / 10, py: Math.round(th.y * 10) / 10,
      visited: th.visits || 0,
    });
    const resume = th.resumeHunt === true;
    const tid = th.targetId;
    const tried = Array.isArray(th.tried) ? th.tried.slice() : [];
    const orbitA = th.orbitA, orbitDir = th.orbitDir;
    resetThiefIdle(th);
    if (!resume) return;
    // Retoma a mesma perseguição (mesmo alvo, mesmas bombas já tentadas) se
    // a oportunidade atual ainda não foi usada e o alvo continua na rodada.
    const target = room.players.get(tid);
    const unlocked = Number.isInteger(th.unlocked) ? th.unlocked : 0;
    const canResume = !!(target && target.inRound && target.alive &&
      th.botes < unlocked && unlocked <= th.sessions &&
      now < ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS);
    if (!canResume) return;
    const rng = ev.rng || Math.random;
    th.phase = 'hunt';
    th.targetId = tid;
    th.tried = tried;
    th.orbitA = orbitA;
    th.orbitDir = orbitDir;
    th.x = roost.x; th.y = roost.y;
    th.path = [{ x: th.x, y: th.y }];
    const pos = playerPos(target);
    th.rot = Math.atan2(pos.y - th.y, pos.x - th.x);
    th.vx = Math.cos(th.rot); th.vy = Math.sin(th.rot);
    th.hoverUntil = 0;
    th.hoverNextAt = now + 1400 + clampThief(rng()) * 1200;
    th.lastAt = now;
  }

  // Próxima visita casual devida (null se não há ou se ainda não chegou a
  // hora). Visitas atrasadas demais ou sem tempo hábil antes do fim são
  // puladas; quando devolvida, a visita já foi consumida do cronograma.
  function thiefClaimVisit(ev, now) {
    const visits = Array.isArray(ev.thiefVisits) ? ev.thiefVisits : [];
    let vi = Number.isInteger(ev.thiefVisitIdx) && ev.thiefVisitIdx > 0 ? ev.thiefVisitIdx : 0;
    while (vi < visits.length) {
      const v = visits[vi];
      const due = ev.startedAt + v.at;
      if (now >= due + RULES.THIEF_VISIT_MISS_MS || now >= ev.limitAt - RULES.THIEF_VISIT_LEAD_MS) { vi += 1; continue; }
      break;
    }
    ev.thiefVisitIdx = vi;
    if (vi >= visits.length) return null;
    const item = visits[vi];
    if (now < ev.startedAt + item.at) return null;
    ev.thiefVisitIdx = vi + 1;
    return item;
  }

  function tickThiefVisit(room, ev, th, now, dt, theftDue) {
    const rng = ev.rng || Math.random;
    const r = thiefCarryBounds(ev);
    const px = {
      x0: Math.min(r.x0, r.x1), x1: Math.max(r.x0, r.x1),
      y0: Math.min(r.y0, r.y1), y1: Math.max(r.y0, r.y1),
    };
    const cb = thiefCellBounds(ev);
    const threats = thiefThreats(room, now, null);
    const roost = thiefRoostFor(th);
    if (now >= ev.limitAt - 150) {
      finishThiefVisit(room, ev, th, now, 'roundEnd');
      return;
    }
    if (th.phase === 'visitIn') {
      // Desce até um ponto de entrada perto da borda (primeiro trecho da
      // visita) e só vira para casa com tempo de sobra para voltar ao poleiro.
      const backMs = Math.hypot(roost.x - th.x, roost.y - th.y) / RULES.THIEF_SPEED + 300;
      if (theftDue || now + backMs >= th.visitUntil) {
        th.phase = 'visitOut'; th.visitPhase = 'out'; th.vx = 0; th.vy = 0;
        return;
      }
      if (th.visitX == null || th.visitY == null || Math.hypot(th.visitX - th.x, th.visitY - th.y) < 10) {
        const p = thiefRoamPoint(th, rng, threats, cb, px, 160, 360);
        if (!p) {
          th.phase = 'visitOut'; th.visitPhase = 'out'; th.vx = 0; th.vy = 0;
          return;
        }
        th.visitX = p.x; th.visitY = p.y; th.visitAt = now + RULES.THIEF_WANDER_RETARGET_MS;
      }
      const inCell = thiefCell(th.x, th.y);
      if (inCell && cellDanger(threats, inCell.x, inCell.y)) {
        if (!thiefStepEscape(th, dt, RULES.THIEF_FLEE_SPEED, threats, cb)) { th.vx = 0; th.vy = 0; }
        return;
      }
      const ok = thiefMove(th, th.visitX, th.visitY, dt, RULES.THIEF_SPEED, threats, cb);
      if (!ok) {
        th.vx = 0; th.vy = 0;
        th.visitX = null; th.visitY = null;
        return;
      }
      if (Math.hypot(th.visitX - th.x, th.visitY - th.y) < 10) {
        th.phase = 'visit'; th.visitPhase = 'wander';
        th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
        thiefClearNav(th);
        th.hoverUntil = 0;
        th.hoverNextAt = now + 900 + clampThief(rng()) * 1300;
      }
      return;
    }
    if (th.phase === 'visit') {
      const distHome = Math.hypot(roost.x - th.x, roost.y - th.y);
      const returnMs = distHome / RULES.THIEF_SPEED + 300;
      if (theftDue || now + returnMs >= th.visitUntil) {
        th.phase = 'visitOut'; th.visitPhase = 'out'; th.vx = 0; th.vy = 0;
        return;
      }
      const curCell = thiefCell(th.x, th.y);
      if (curCell && cellDanger(threats, curCell.x, curCell.y)) {
        th.hoverUntil = 0;
        th.wanderX = null; th.wanderY = null;
        if (!thiefStepEscape(th, dt, RULES.THIEF_FLEE_SPEED, threats, cb)) { th.vx = 0; th.vy = 0; }
        return;
      }
      if (now < th.hoverUntil) {
        th.vx = 0; th.vy = 0;
        return;
      }
      if (now >= th.hoverNextAt) {
        th.hoverUntil = now + RULES.THIEF_HOVER_MS * (0.8 + 0.4 * clampThief(rng()));
        th.hoverNextAt = th.hoverUntil + RULES.THIEF_HOVER_GAP_MS * (0.8 + 0.4 * clampThief(rng()));
        th.vx = 0; th.vy = 0;
        return;
      }
      if (th.wanderX == null || th.wanderY == null || now >= th.wanderAt ||
          Math.hypot(th.wanderX - th.x, th.wanderY - th.y) < 12) {
        const p = thiefRoamPoint(th, rng, threats, cb, px, RULES.THIEF_ROAM_MIN_DIST);
        if (!p) {
          th.phase = 'visitOut'; th.visitPhase = 'out'; th.vx = 0; th.vy = 0;
          return;
        }
        th.wanderX = p.x; th.wanderY = p.y;
        th.wanderAt = now + RULES.THIEF_WANDER_RETARGET_MS;
      }
      const ok = thiefMove(th, th.wanderX, th.wanderY, dt, RULES.THIEF_SPEED, threats, cb);
      if (!ok) { th.vx = 0; th.vy = 0; th.wanderX = null; th.wanderY = null; }
      return;
    }
    if (th.phase === 'visitOut') {
      const dist = Math.hypot(roost.x - th.x, roost.y - th.y);
      if (dist < 14 || now >= th.visitUntil + 2500) {
        finishThiefVisit(room, ev, th, now, theftDue ? 'theft' : (now >= ev.limitAt - 150 ? 'roundEnd' : 'done'));
        return;
      }
      const curCell = thiefCell(th.x, th.y);
      if (curCell && cellDanger(threats, curCell.x, curCell.y)) {
        if (!thiefStepEscape(th, dt, RULES.THIEF_FLEE_SPEED, threats, null)) { th.vx = 0; th.vy = 0; }
        return;
      }
      const ok = thiefMove(th, roost.x, roost.y, dt, RULES.THIEF_SPEED, threats, null);
      if (!ok) { th.vx = 0; th.vy = 0; }
    }
  }

  // Volta ao poleiro para então descer na visita casual (a visita venceu
  // durante uma ronda; `resumeHunt` guarda que ela deve retomar a
  // perseguição depois de voltar ao cenário).
  function tickThiefVisitHome(room, ev, th, now, dt) {
    if (now >= ev.limitAt - 150) { resetThiefIdle(th); return; }
    if (th.leaveX == null || th.leaveY == null) chooseLeavePoint(th);
    const dist = Math.hypot(th.leaveX - th.x, th.leaveY - th.y);
    if (dist < 14) {
      const ms = th.visitNextMs || RULES.THIEF_VISIT_MIN_MS;
      startThiefVisit(room, ev, th, now, { ms });
      return;
    }
    const threats = thiefThreats(room, now, null);
    const curCell = thiefCell(th.x, th.y);
    if (curCell && cellDanger(threats, curCell.x, curCell.y)) {
      if (!thiefStepEscape(th, dt, RULES.THIEF_FLEE_SPEED, threats, null)) { th.vx = 0; th.vy = 0; }
      return;
    }
    if (!thiefMove(th, th.leaveX, th.leaveY, dt, RULES.THIEF_SPEED, threats, null)) { th.vx = 0; th.vy = 0; }
  }

  // Perseguição: ronda lenta e ampla ao redor do alvo, com pausas
  // (hesitação) e desvio de qualquer área de bomba/chama. Se uma bomba do
  // alvo dá tempo de roubar com segurança, parte para o bote único. Se uma
  // visita casual venceu, volta ao poleiro, visita e depois retoma.
  function tickThiefHunt(room, ev, th, now, dt) {
    const rng = ev.rng || Math.random;
    const cfg = thiefTuning(ev);
    const target = room.players.get(th.targetId);
    // Alvo morreu (ou saiu da rodada): volta ao poleiro; a tentativa não é
    // gasta e, ao chegar (idle), ela tenta de novo com outro alvo elegível.
    if (!target || !target.inRound || !target.alive) { startThiefLeave(room, ev, th, now, 'targetDead'); return; }
    if (now >= ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS) { startThiefLeave(room, ev, th, now, 'roundEnd'); return; }
    // NUKE plantado pelo próprio alvo: foge, deixa aquele alvo (volta ao
    // poleiro) e tenta de novo com outro alvo sem NUKE — sem gastar o bote.
    if (targetHasNuke(room, th.targetId)) { startThiefFlee(room, ev, th, now, 'nuke'); return; }
    // Visita casual devida (só a borboleta primária faz visitas): independente
    // das tentativas de roubo, ela sobe ao poleiro, desce para passear e
    // depois retoma esta perseguição.
    if (th === ev.thief) {
      const dueVisit = thiefClaimVisit(ev, now);
      if (dueVisit) { startThiefVisitHome(room, ev, th, now, dueVisit); return; }
    }
    const planTotal = Number.isInteger(th.planTotal) ? th.planTotal : 0;
    const unlocked = Number.isInteger(th.unlocked) ? th.unlocked : 0;
    const canDive = th.botes < unlocked && th.botes < planTotal && (ev.hard || th.botes < RULES.THIEF_MAX_ATTEMPTS) &&
      now < ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS - RULES.THIEF_MIN_CARRY_MS;
    if (canDive) {
      const pick = thiefPickSteal(room, th, target, now, ev);
      if (pick) {
        const cc = thiefCell(th.x, th.y);
        if (cc && cellDanger(pick.threats, cc.x, cc.y)) {
          // Outra bomba ameaça agora: primeiro foge (não gasta o bote).
          const late = thiefLateTargetBomb(room, th, target, now, ev);
          startThiefFlee(room, ev, th, now, late ? 'late' : 'threat');
          return;
        }
        startThiefStrike(room, ev, th, now, pick.bomb, target);
        return;
      }
    }
    const threats = thiefThreats(room, now, null);
    const curCell = thiefCell(th.x, th.y);
    if (curCell && cellDanger(threats, curCell.x, curCell.y)) {
      const late = thiefLateTargetBomb(room, th, target, now, ev);
      startThiefFlee(room, ev, th, now, late ? 'late' : 'threat');
      return;
    }
    if (dt > 0) {
      if (now < th.hoverUntil) {
        th.vx = 0; th.vy = 0;
        return;
      }
      if (now >= th.hoverNextAt) {
        th.hoverUntil = now + cfg.hoverMs * (0.8 + 0.4 * clampThief(rng()));
        th.hoverNextAt = th.hoverUntil + cfg.hoverGapMs * (0.8 + 0.4 * clampThief(rng()));
        th.vx = 0; th.vy = 0;
        return;
      }
      th.orbitA += th.orbitDir * cfg.orbitW * dt;
    }
    const pos = playerPos(target);
    let gx = pos.x + Math.cos(th.orbitA) * cfg.orbitR;
    let gy = pos.y + Math.sin(th.orbitA) * cfg.orbitR * RULES.THIEF_ORBIT_SQUASH;
    if (thiefPointDanger(threats, gx, gy)) {
      // Ponto da órbita dentro de uma área de perigo: desliza o ângulo no
      // sentido da órbita até um ponto seguro, mantendo a ronda.
      for (let k = 1; k <= 12; k++) {
        const a = th.orbitA + th.orbitDir * k * (Math.PI / 12);
        const sx = pos.x + Math.cos(a) * cfg.orbitR;
        const sy = pos.y + Math.sin(a) * cfg.orbitR * RULES.THIEF_ORBIT_SQUASH;
        if (!thiefPointDanger(threats, sx, sy)) { gx = sx; gy = sy; break; }
      }
    }
    if (!thiefMove(th, gx, gy, dt, cfg.speed, threats, null)) { th.vx = 0; th.vy = 0; }
  }

  // Modo difícil: o bote que abre sem pegar a bomba (bomba sumiu/congelou,
  // ameaça, alvo morreu/saiu/plantou NUKE ou não deu tempo) devolve a vaga do
  // plano — a borboleta tenta de novo em vez de perder o bote da rodada.
  function refundHardBote(ev, th) {
    if (ev && ev.hard && th && th.botes > 0) th.botes -= 1;
  }

  function tickThiefStrike(room, ev, th, now, dt) {
    const cfg = thiefTuning(ev);
    const target = room.players.get(th.targetId);
    if (!target || !target.inRound || !target.alive) { refundHardBote(ev, th); th.strikeId = null; startThiefLeave(room, ev, th, now, 'targetDead'); return; }
    if (targetHasNuke(room, th.targetId)) { refundHardBote(ev, th); th.strikeId = null; startThiefFlee(room, ev, th, now, 'nuke'); return; }
    if (now >= ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS) { refundHardBote(ev, th); th.strikeId = null; startThiefLeave(room, ev, th, now, 'roundEnd'); return; }
    // Bomba sumiu (explodiu em cadeia etc.) ou congelou no meio do voo: aborta.
    const bomb = room.bombs.find((b) => b && b.id === th.strikeId && !b.exploding);
    if (!bomb || bomb.kind === 'nuke' || bomb.heldBy || bomb.flying || (bomb.frozenUntil && bomb.frozenUntil > now)) {
      refundHardBote(ev, th);
      th.strikeId = null;
      thiefClearNav(th);
      th.phase = 'hunt';
      return;
    }
    const c = thiefBombCenter(bomb);
    const dist = Math.hypot(c.x - th.x, c.y - th.y);
    // Outras bombas continuam valendo como ameaça (a do bote é a única ignorada).
    const threats = thiefThreats(room, now, bomb.id);
    const curCell = thiefCell(th.x, th.y);
    if (curCell && cellDanger(threats, curCell.x, curCell.y)) {
      refundHardBote(ev, th);
      th.strikeId = null;
      startThiefFlee(room, ev, th, now, 'threat');
      return;
    }
    // Já em cima da bomba e com o trecho livre: pega.
    if (dist <= RULES.THIEF_CATCH_R && !thiefSegmentDanger(threats, th.x, th.y, c.x, c.y, null)) {
      if (!grabThiefBomb(room, ev, th, now, bomb)) { refundHardBote(ev, th); th.strikeId = null; thiefClearNav(th); th.phase = 'hunt'; }
      return;
    }
    const left = bomb.explodeAt - now;
    // Reconfere com a rota segura real (contorna outras bombas/chamas) e a
    // margem de reação: sem tempo (ou rota bloqueada), foge.
    const route = thiefRouteDist(threats, th.x, th.y, c.x, c.y);
    if (!(left > 0) || !Number.isFinite(route) || thiefFlightMs(route, cfg.reconfirmMs, ev) > left + 1e-9) {
      refundHardBote(ev, th);
      th.strikeId = null;
      startThiefFlee(room, ev, th, now, 'late');
      return;
    }
    if (!thiefMove(th, c.x, c.y, dt, cfg.strikeSpeed, threats, null)) {
      th.vx = 0; th.vy = 0;
      return;
    }
    if (Math.hypot(c.x - th.x, c.y - th.y) <= RULES.THIEF_CATCH_R &&
        !thiefSegmentDanger(threats, th.x, th.y, c.x, c.y, null)) {
      if (!grabThiefBomb(room, ev, th, now, bomb)) { refundHardBote(ev, th); th.strikeId = null; thiefClearNav(th); th.phase = 'hunt'; }
    }
  }

  // Perigo local (casa atual ou vizinhança de raio 1 casa): usado na fuga
  // para a borboleta pousar/pairar parada na casa segura até a explosão e as
  // chamas ao redor passarem de verdade, em vez de voltar a perseguir e
  // oscilar na borda da área de perigo.
  function thiefLocalDanger(threats, th) {
    const c = thiefCell(th.x, th.y);
    if (!c) return false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = c.x + dx, y = c.y + dy;
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
        if (cellDanger(threats, x, y)) return true;
      }
    }
    return false;
  }

  function tickThiefFlee(room, ev, th, now, dt) {
    const target = room.players.get(th.targetId);
    let reason = th.fleeReason || 'threat';
    if (reason !== 'nuke') {
      if (!target || !target.inRound || !target.alive) { startThiefLeave(room, ev, th, now, 'targetDead'); return; }
      if (targetHasNuke(room, th.targetId)) { th.fleeReason = 'nuke'; reason = 'nuke'; }
      if (now >= ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS) { startThiefLeave(room, ev, th, now, 'roundEnd'); return; }
    }
    const threats = thiefThreats(room, now, null);
    const curCell = thiefCell(th.x, th.y);
    const inDanger = !!(curCell && cellDanger(threats, curCell.x, curCell.y));
    if (reason === 'nuke') {
      if (!inDanger) { startThiefLeave(room, ev, th, now, 'nuke'); return; }
      // NUKE cobre quase toda a arena: sai voando para o poleiro em passo de
      // fuga, desviando só das outras bombas/chamas ativas.
      thiefClearNav(th);
      const others = [];
      for (let i = 0; i < threats.length; i++) if (!threats[i].nuke) others.push(threats[i]);
      const roost = thiefRoostFor(th);
      if (!thiefMove(th, roost.x, roost.y, dt, RULES.THIEF_FLEE_SPEED, others, null)) { th.vx = 0; th.vy = 0; }
      return;
    }
    if (inDanger) {
      // Casa atual ameaçada: voa em um sentido só até a casa segura mais próxima.
      if (!thiefStepEscape(th, dt, RULES.THIEF_FLEE_SPEED, threats, null)) { th.vx = 0; th.vy = 0; }
      return;
    }
    if (thiefLocalDanger(threats, th)) {
      // Já está numa casa segura, mas o perigo ainda ronda a vizinhança:
      // pousa/paira parada aqui (sem vaivém) até o perigo local passar.
      thiefClearNav(th);
      th.vx = 0; th.vy = 0;
      return;
    }
    // Perigo local passou: volta a perseguir o mesmo alvo.
    thiefClearNav(th);
    th.phase = 'hunt';
    th.fleeReason = null;
    th.strikeId = null;
  }

  function tickThiefCarry(room, ev, th, now, dt) {
    const item = th.bomb;
    if (!item) { resetThiefIdle(th); return; }
    if (now >= ev.limitAt) {
      // Fim da rodada sem conseguir soltar fisicamente (sem casa livre/segura
      // ou sem tempo de chegar): sai com a bomba — não devolve ao tabuleiro
      // nem teleporta; o estado zera junto com a rodada.
      th.bomb = null;
      resetThiefIdle(th);
      return;
    }
    const r = thiefCarryBounds(ev);
    const px = {
      x0: Math.min(r.x0, r.x1), x1: Math.max(r.x0, r.x1),
      y0: Math.min(r.y0, r.y1), y1: Math.max(r.y0, r.y1),
    };
    const cb = thiefCellBounds(ev);
    const rng = ev.rng || Math.random;
    const threats = thiefThreats(room, now, null);
    const curCell = thiefCell(th.x, th.y);
    const force = now >= ev.limitAt - RULES.THIEF_ROUND_END_MARGIN_MS;
    // Casa-alvo de armadilha (cobre algum jogador) é atacada na hora e solta
    // assim que a borboleta estiver fisicamente em cima, sem esperar o dropAt
    // sorteado. Sem armadilha, a largada numa casa segura qualquer só acontece
    // depois de dropAt + THIEF_TRAP_WINDOW_MS (ou no fim da rodada, force);
    // atraso/fim de rodada continuam usando o passo de fuga.
    const due = now >= item.dropAt || force;
    const trapRun = !force && !!item.trap;
    const trapDeadline = force || now >= item.dropAt + (RULES.THIEF_TRAP_WINDOW_MS || 0);
    const dropNow = trapRun || trapDeadline;
    if (curCell && cellDanger(threats, curCell.x, curCell.y)) {
      // Casa atual ameaçada: escapa para a casa segura mais próxima dentro
      // dos limites atuais (sem atravessar fogo/bomba).
      th.hoverUntil = 0;
      th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
      item.dropCell = null;
      item.trap = false;
      if (!thiefStepEscape(th, dt, RULES.THIEF_FLEE_SPEED, threats, cb)) { th.vx = 0; th.vy = 0; }
      return;
    }
    if (curCell && !thiefCellAllowed(threats, curCell.x, curCell.y, cb)) {
      // Fora dos limites atuais (o anel fechou): volta suavemente para dentro.
      const tx = Math.max(px.x0, Math.min(px.x1, th.x));
      const ty = Math.max(px.y0, Math.min(px.y1, th.y));
      if (!thiefMove(th, tx, ty, dt, RULES.THIEF_FLEE_SPEED, threats, cb)) { th.vx = 0; th.vy = 0; }
      return;
    }
    // Revalida o alvo em voo (jogador pisou, casa fechou/saiu dos limites,
    // bomba/chama nova, sem rota ou sem fuga segura): invalida para escolher
    // outra casa e redirecionar.
    if (item.dropCell && !thiefDropTargetValid(room, ev, th, now, item, item.dropCell, threats, cb)) {
      item.dropCell = null;
      item.trap = false;
      th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
    }
    if (!item.dropCell && now >= (item.dropPickAt || 0)) {
      const pick = thiefPickDropTarget(room, ev, th, now, item, threats, cb, rng);
      if (pick) {
        item.dropCell = { x: pick.x, y: pick.y };
        item.trap = !!pick.trap;
        th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
      } else {
        item.dropPickAt = now + RULES.THIEF_DROP_RETRY_MS;
      }
    }
    if (item.dropCell) {
      const cell = item.dropCell;
      const cen = cellCenter(cell.x, cell.y);
      const distC = Math.hypot(cen.x - th.x, cen.y - th.y);
      const atCell = !!(curCell && curCell.x === cell.x && curCell.y === cell.y && distC <= RULES.THIEF_DROP_R);
      if (atCell) {
        if (dropNow) {
          // Está fisicamente em cima da casa-alvo e chegou a hora: solta.
          if (dropThiefBomb(room, ev, th, now, cell)) return;
          item.dropCell = null;
          item.trap = false;
          item.dropPickAt = now + RULES.THIEF_DROP_RETRY_MS;
          th.vx = 0; th.vy = 0;
          return;
        }
        // Chegou cedo: paira na casa-alvo esperando o dropAt.
        th.vx = 0; th.vy = 0;
        th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
        return;
      }
      const route = thiefRouteDist(threats, th.x, th.y, cen.x, cen.y, cb);
      const eta = Number.isFinite(route) ? route / RULES.THIEF_SPEED : Infinity;
      const remaining = item.dropAt - now;
      if (dropNow || remaining <= eta + RULES.THIEF_DROP_ETA_PAD_MS) {
        // Voa para a casa-alvo por rota segura; na hora da largada (armadilha
        // ou prazo vencido) acelera no passo de fuga para fechar a armadilha
        // antes de o alvo escapar (continua sendo voo físico, sem teleporte).
        const spd = dropNow ? RULES.THIEF_FLEE_SPEED : RULES.THIEF_SPEED;
        if (!thiefMove(th, cen.x, cen.y, dt, spd, threats, cb)) { th.vx = 0; th.vy = 0; }
        const nc = thiefCell(th.x, th.y);
        if (dropNow && nc && nc.x === cell.x && nc.y === cell.y && Math.hypot(cen.x - th.x, cen.y - th.y) <= RULES.THIEF_DROP_R) {
          dropThiefBomb(room, ev, th, now, cell);
        }
        return;
      }
      // Ainda é cedo: passeia devagar perto da casa-alvo (sem se afastar
      // demais nem entrar em perigo/bomba/chama/jogador).
      if (th.wanderX == null || th.wanderY == null || now >= th.wanderAt ||
          Math.hypot(th.wanderX - th.x, th.wanderY - th.y) < 12) {
        const p = thiefDropRoamPoint(th, rng, threats, cb, cell, px);
        if (p) { th.wanderX = p.x; th.wanderY = p.y; th.wanderAt = now + RULES.THIEF_WANDER_RETARGET_MS; }
        else { th.wanderX = null; th.wanderY = null; th.vx = 0; th.vy = 0; return; }
      }
      if (!thiefMove(th, th.wanderX, th.wanderY, dt, RULES.THIEF_SPEED, threats, cb)) {
        th.vx = 0; th.vy = 0;
        th.wanderX = null; th.wanderY = null;
      }
      return;
    }
    // Sem casa-alvo válida agora (nenhuma armadilha letal): continua rondando
    // o alvo com a bomba na mão (pavio pausado), de olho numa janela de
    // armadilha, e tenta de novo a cada THIEF_DROP_RETRY_MS. Sem alvo vivo
    // (ou com NUKE), passeia livre pela arena.
    const orbitTarget = room.players.get(th.targetId);
    if (orbitTarget && orbitTarget.inRound && orbitTarget.alive && !targetHasNuke(room, th.targetId)) {
      const cfg = thiefTuning(ev);
      if (dt > 0) th.orbitA += th.orbitDir * cfg.orbitW * dt;
      const tp = playerPos(orbitTarget);
      const clampX = (v) => Math.max(px.x0 + 2, Math.min(px.x1 - 2, v));
      const clampY = (v) => Math.max(px.y0 + 2, Math.min(px.y1 - 2, v));
      let gx = clampX(tp.x + Math.cos(th.orbitA) * cfg.orbitR);
      let gy = clampY(tp.y + Math.sin(th.orbitA) * cfg.orbitR * RULES.THIEF_ORBIT_SQUASH);
      if (thiefPointDanger(threats, gx, gy)) {
        for (let k = 1; k <= 12; k++) {
          const a = th.orbitA + th.orbitDir * k * (Math.PI / 12);
          const sx = clampX(tp.x + Math.cos(a) * cfg.orbitR);
          const sy = clampY(tp.y + Math.sin(a) * cfg.orbitR * RULES.THIEF_ORBIT_SQUASH);
          if (!thiefPointDanger(threats, sx, sy)) { gx = sx; gy = sy; break; }
        }
      }
      if (!thiefMove(th, gx, gy, dt, RULES.THIEF_SPEED, threats, cb)) { th.vx = 0; th.vy = 0; }
      return;
    }
    if (now < th.hoverUntil) {
      th.vx = 0; th.vy = 0;
    } else if (now >= th.hoverNextAt) {
      th.hoverUntil = now + RULES.THIEF_HOVER_MS * (0.8 + 0.4 * clampThief(rng()));
      th.hoverNextAt = th.hoverUntil + RULES.THIEF_HOVER_GAP_MS * (0.8 + 0.4 * clampThief(rng()));
      th.vx = 0; th.vy = 0;
    } else {
      if (th.wanderX == null || th.wanderY == null || now >= th.wanderAt ||
          Math.hypot(th.wanderX - th.x, th.wanderY - th.y) < 12) {
        const p = thiefRoamPoint(th, rng, threats, cb, px, RULES.THIEF_ROAM_MIN_DIST);
        if (p) { th.wanderX = p.x; th.wanderY = p.y; th.wanderAt = now + RULES.THIEF_WANDER_RETARGET_MS; }
        else { th.wanderX = null; th.wanderY = null; }
      }
      if (th.wanderX != null) {
        if (!thiefMove(th, th.wanderX, th.wanderY, dt, RULES.THIEF_SPEED, threats, cb)) { th.vx = 0; th.vy = 0; th.wanderX = null; th.wanderY = null; }
      } else { th.vx = 0; th.vy = 0; }
    }
  }

  function tickThiefLeave(room, ev, th, now, dt) {
    if (now >= ev.limitAt) { resetThiefIdle(th); return; }
    if (th.leaveX == null || th.leaveY == null) chooseLeavePoint(th);
    const dist = Math.hypot(th.leaveX - th.x, th.leaveY - th.y);
    if (dist < 14) { resetThiefIdle(th); return; }
    const threats = thiefThreats(room, now, null);
    const curCell = thiefCell(th.x, th.y);
    if (curCell && cellDanger(threats, curCell.x, curCell.y)) {
      if (!thiefStepEscape(th, dt, RULES.THIEF_FLEE_SPEED, threats, null)) { th.vx = 0; th.vy = 0; }
      return;
    }
    if (!thiefMove(th, th.leaveX, th.leaveY, dt, RULES.THIEF_SPEED, threats, null)) { th.vx = 0; th.vy = 0; }
  }

  // Tick de um slot (borboleta/lane) do evento: atualiza as estatísticas do
  // plano da lane do slot, libera os itens cujo horário chegou, inicia a
  // tentativa (ou, só no slot primário, a visita casual) quando ocioso, checa
  // a morte nas chamas (excepcional: todas as fases evitam fogo/bombas) e
  // roda a fase atual. Cada slot mantém o próprio estado/plano da lane.
  function tickThiefSlot(room, ev, th, now) {
    const dt = th.lastAt > 0 ? Math.max(0, Math.min(120, now - th.lastAt)) : 0;
    th.lastAt = now;
    const stats = thiefSlotPlanStats(ev, th, now);
    th.planTotal = stats.total;
    th.unlocked = stats.unlocked;
    const primary = th === ev.thief;
    // Cada item do plano é um bote devido: abrir mão do alvo (morreu ou pegou
    // NUKE) não gasta a tentativa — ela volta ao poleiro (leave → idle) e
    // tenta de novo com outro alvo elegível. Só o bote consome a vaga.
    const canAttempt = th.botes < th.unlocked && th.botes < th.planTotal &&
      (ev.hard || th.botes < RULES.THIEF_MAX_ATTEMPTS) && now < ev.limitAt - RULES.THIEF_END_GUARD_MS &&
      now >= (th.coolUntil || 0);
    // Visita casual só é encurtada por um item NOVO do plano (slot liberado
    // que ainda não virou sessão): se a visita interrompeu uma perseguição, o
    // bote pendente dela espera a visita terminar e é retomado no fim.
    const theftDue = canAttempt && th.unlocked > th.sessions;
    if (th.phase === 'idle') {
      // Cada item do plano da lane libera no máximo um bote; o roubo tem
      // prioridade sobre a visita casual quando os dois vencem no mesmo tick.
      if (canAttempt && startThiefAttempt(room, ev, th, now)) return;
      if (!primary) return;
      const item = thiefClaimVisit(ev, now);
      if (item) startThiefVisit(room, ev, th, now, item);
      return;
    }
    if (thiefInFlames(room, th, now)) { killThief(room, ev, th, now); return; }
    if (th.phase === 'hunt') tickThiefHunt(room, ev, th, now, dt);
    else if (th.phase === 'strike') tickThiefStrike(room, ev, th, now, dt);
    else if (th.phase === 'flee') tickThiefFlee(room, ev, th, now, dt);
    else if (th.phase === 'carry') tickThiefCarry(room, ev, th, now, dt);
    else if (th.phase === 'leave') tickThiefLeave(room, ev, th, now, dt);
    else if (th.phase === 'visitHome') tickThiefVisitHome(room, ev, th, now, dt);
    else if (th.phase === 'visitIn' || th.phase === 'visit' || th.phase === 'visitOut') {
      tickThiefVisit(room, ev, th, now, dt, theftDue);
    }
  }

  // Tick do evento: avança o ponteiro global legado (ev.thiefIdx) e roda
  // todos os slots (ev.thieves; fallback [ev.thief]) em ordem estável, slot 0
  // primeiro, sem duplicar. Os slots podem ficar ativos ao mesmo tempo.
  function tickThief(room, ev, now) {
    const list = Array.isArray(ev.thieves) && ev.thieves.length
      ? ev.thieves
      : (ev.thief ? [ev.thief] : []);
    if (!list.length) return;
    const plan = Array.isArray(ev.thiefPlan) ? ev.thiefPlan : [];
    while (ev.thiefIdx < plan.length && now >= ev.startedAt + plan[ev.thiefIdx].at) ev.thiefIdx += 1;
    if (!Number.isInteger(ev.thiefVisitIdx) || ev.thiefVisitIdx < 0) ev.thiefVisitIdx = 0;
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const th = list[i];
      if (!th || seen.has(th)) continue;
      seen.add(th);
      tickThiefSlot(room, ev, th, now);
    }
  }

  // Estado de um slot da Borboleta Ladra no snapshot: mesmo formato para
  // todos os slots, com `total`/`unlocked`/`nextIn`/`inv.maxSteals`
  // calculados pela lane do slot. Só o slot primário (`ev.thief`) faz visitas
  // casuais; nos demais o bloco `visit` fica sempre inativo.
  function thiefSlotSnapshot(ev, th, now) {
    const plan = Array.isArray(ev.thiefPlan) ? ev.thiefPlan : [];
    const lane = th && Number.isInteger(th.lane) && th.lane > 0 ? th.lane : 0;
    const primary = !!(ev && th === ev.thief);
    let total = 0, unlocked = 0, nextAt = null;
    for (let i = 0; i < plan.length; i++) {
      const it = plan[i];
      if (!it || thiefItemLane(it) !== lane) continue;
      total += 1;
      const atAbs = ev.startedAt + it.at;
      if (now >= atAbs) unlocked += 1;
      else if (nextAt == null) nextAt = atAbs;
    }
    const phase = th.phase || 'idle';
    const active = phase !== 'idle';
    // `visitHome` = subindo de volta ao poleiro para então descer na visita
    // casual (fase 'home' no estado da visita; ainda suprime o índice no bando).
    const visitActive = primary && (phase === 'visitHome' || phase === 'visitIn' || phase === 'visit' || phase === 'visitOut');
    const visitPhase = phase === 'visitHome' ? 'home' : phase === 'visitIn' ? 'in' : phase === 'visit' ? 'wander' : phase === 'visitOut' ? 'out' : null;
    const visits = Array.isArray(ev.thiefVisits) ? ev.thiefVisits : [];
    const vIdx = Number.isInteger(ev.thiefVisitIdx) ? ev.thiefVisitIdx : 0;
    const nextVisitAt = primary && vIdx < visits.length ? ev.startedAt + visits[vIdx].at : null;
    const item = th.bomb || null;
    const bomb = item ? {
      id: item.bombId,
      kind: item.kind,
      char: item.char,
      owner: item.ownerId != null ? item.ownerId : null,
      fuseLeft: Math.round(item.fuseLeft),
      fuseMs: Math.round(item.fuseMs || 0),
      carryMs: Math.round(item.carryMs),
    } : null;
    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const idx = Number.isInteger(th.idx) ? th.idx : 0;
    const pathSnap = active && Array.isArray(th.path)
      ? th.path.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10])
      : [];
    const rotSnap = active ? Math.round((Number(th.rot) || 0) * 1000) / 1000 : 0;
    return {
      active,
      phase,
      idx,
      lane,
      x: active ? r2(th.x) : null,
      y: active ? r2(th.y) : null,
      rot: rotSnap,
      vx: active ? Math.round((Number(th.vx) || 0) * 1000) / 1000 : 0,
      vy: active ? Math.round((Number(th.vy) || 0) * 1000) / 1000 : 0,
      path: pathSnap,
      targetId: active && !visitActive && th.targetId != null ? th.targetId : null,
      strikeId: active && !visitActive && th.strikeId != null ? th.strikeId : null,
      flee: active && phase === 'flee' ? (th.fleeReason || 'threat') : null,
      carrying: !!(active && bomb),
      bomb,
      inv: {
        used: bomb ? 1 : 0,
        max: RULES.THIEF_INV_MAX,
        steals: th.steals || 0,
        drops: th.drops || 0,
        botes: th.botes || 0,
        sessions: th.sessions || 0,
        visits: th.visits || 0,
        maxSteals: total,
        maxAttempts: RULES.THIEF_MAX_ATTEMPTS,
      },
      carryLeft: bomb ? Math.max(0, Math.round(item.dropAt - now)) : null,
      carryMs: bomb ? Math.round(item.carryMs) : null,
      nextIn: nextAt != null ? Math.max(0, nextAt - now) : null,
      total,
      unlocked,
      // Visita casual (mesma borboleta do cenário): ativa/fase/posição/rota/
      // rotação/tempo restante, independente das tentativas de roubo.
      visit: primary ? {
        active: visitActive,
        phase: visitPhase,
        idx,
        x: visitActive ? r2(th.x) : null,
        y: visitActive ? r2(th.y) : null,
        rot: visitActive ? rotSnap : 0,
        path: visitActive ? pathSnap : [],
        left: !visitActive ? 0 : phase === 'visitHome'
          ? Math.max(0, Math.round(th.visitNextMs || 0))
          : Math.max(0, Math.round(th.visitUntil - now)),
        count: th.visits || 0,
        total: visits.length,
        nextIn: nextVisitAt != null ? Math.max(0, Math.round(nextVisitAt - now)) : null,
      } : {
        active: false,
        phase: null,
        idx,
        x: null,
        y: null,
        rot: 0,
        path: [],
        left: 0,
        count: th.visits || 0,
        total: 0,
        nextIn: null,
      },
    };
  }

  // Estado da Borboleta Ladra primária (lane 0) no snapshot (null quando o
  // mapa não declara o evento): índice da borboleta, fase, posição/rotação/
  // trajeto no tabuleiro, alvo, bomba roubada (ícone), inventário e visita.
  function thiefSnapshot(ev, now) {
    if (!ev || !ev.thief) return null;
    return thiefSlotSnapshot(ev, ev.thief, now);
  }

  // Snapshot de todos os slots (uma borboleta por lane; slot 0 primeiro).
  function thiefSnapshots(ev, now) {
    if (!ev) return [];
    const list = Array.isArray(ev.thieves) && ev.thieves.length
      ? ev.thieves
      : (ev.thief ? [ev.thief] : []);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i]) out.push(thiefSlotSnapshot(ev, list[i], now));
    }
    return out;
  }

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

  function arenaEventInfo(room, now) {
    const ev = room.events;
    if (!ev) return null;
    const sched = ev.schedule;
    const b = ev.bounds;
    const spec = ev.spec || {};
    const preview = !ev.shrinkDone ? peekNextShrink(room) : null;
    const handler = handlerFor(ev.kind);
    // `strikes` é só do Raio (voltaic-gem): nos mapas sem o Raio (inclusive
    // Campos Gramados, cujo ev.plan guarda as rajadas da Rajada de Vento)
    // fica zerado.
    const bolt = ev.kind === 'voltaic-gem';
    const pending = Array.isArray(ev.pending) ? ev.pending : [];
    const warnMs = bolt && handler ? handler.warnMs : 0;
    const pendingInfo = bolt ? pending.map((s) => ({
      x: s.x,
      y: s.y,
      in: Math.max(0, s.at - now),
      potency: s.potency,
      warnMs,
    })) : [];
    const plan = bolt && Array.isArray(ev.plan) ? ev.plan : [];
    const nextAt = !bolt
      ? null
      : pending.length
        ? pending[0].at
        : ev.idx < plan.length
          ? ev.startedAt + plan[ev.idx].at
          : null;
    return {
      // Evento primário (compatibilidade) + lista de eventos do mapa; cada
      // estado (gust/thief) é independente e pode estar ativo ao mesmo tempo.
      kind: ev.kind || null,
      name: spec.name || null,
      difficulty: ev.difficulty || 'normal',
      kinds: Array.isArray(ev.kinds) ? ev.kinds.slice() : [],
      events: Array.isArray(ev.specs) ? ev.specs.map((s) => ({ kind: s.kind, name: s.name })) : [],
      shrinking: !!ev.shrinking,
      done: !!ev.shrinkDone,
      shrinkIn: !ev.shrinkDone && ev.nextShrinkAt != null ? Math.max(0, ev.nextShrinkAt - now) : null,
      ringIndex: ev.shrinkIdx,
      ringCount: sched.shrinkTimes.length,
      w: Math.max(0, b.r - b.l + 1),
      h: Math.max(0, b.b - b.t + 1),
      targetW: RULES.SHRINK_W,
      targetH: RULES.SHRINK_H,
      bounds: { l: b.l, r: b.r, t: b.t, b: b.b },
      nextSides: preview ? preview.sides : null,
      shrinkPreviewMs: sched.shrinkPreviewMs,
      blinkMs: sched.shrinkBlinkMs,
      limitMs: sched.limitMs,
      limitIn: Math.max(0, ev.limitAt - now),
      elapsedMs: Math.max(0, now - ev.startedAt),
      strikes: {
        placed: bolt ? (ev.placed || 0) : 0,
        total: bolt ? plan.length : 0,
        pending: pendingInfo,
        nextIn: bolt && nextAt != null ? Math.max(0, nextAt - now) : null,
        marking: pendingInfo.length > 0,
        warnMs,
      },
      // Rajada de Vento (null quando o mapa não declara `meadow-gust`): rajada
      // ativa, próxima rajada, força/direção e contagem (para HUD e MapFx).
      gust: gustSnapshot(ev, now),
      // Borboleta Ladra (null quando o mapa não declara `borboleta-ladra`):
      // borboleta ativa, fase, posição/rotação/trajeto, alvo, bomba roubada e
      // inventário. Em Campos Gramados `gust` e `thief` vêm ambos preenchidos.
      // `thieves` traz o snapshot de todos os slots (uma borboleta por lane).
      thief: thiefSnapshot(ev, now),
      thieves: thiefSnapshots(ev, now),
    };
  }

  return {
    peekNextShrink, updateArenaEvents, arenaEventInfo, sealCells,
    createRoundEvents, EVENT_KINDS, gustSpeedAt,
  };
};
