'use strict';

/*
 * Eventos da arena por rodada — servidor autoritativo.
 *
 * Cronograma (derivado do tempo limite em shared/rules.js):
 *  - fechamento em anéis (vermelho): começa em T/3 e termina em 2T/3;
 *  - evento especial do mapa (`room.events.kind`, vindo de shared/maps.js):
 *      · 'voltaic-gem' → Raio da Arena Voltaica: marcação de 2 s no bloco
 *                        alvo e impacto (cruz de alcance 1 se forte, só o
 *                        alvo se fraco) — cronograma em buildBoltSchedule.
 *      · 'meadow-gust' → Rajada de Vento (Campos Gramados): rajadas
 *                        aleatórias (buildGustSchedule) que empurram todos os
 *                        jogadores vivos para a esquerda, respeitando
 *                        paredes/tijolos/bombas; `plan` guarda as rajadas.
 *    Mapas sem evento especial só têm o fechamento em anéis: `kind` fica
 *    null, `plan` vazio e nada é agendado.
 *
 * O impacto do raio nunca vira parede nem destrói nada. A casa ALVO é letal
 * para não-Robôs e para o Robô durante o CD fixo para receber raio (nesse CD
 * ele é como qualquer outro personagem); Robô no alvo fora do CD ganha
 * Supercharged (renova). Nos blocos adjacentes (cruz do raio forte) vale o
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
  } = deps;

  // Fecha uma faixa de casas virando paredes; o que estiver nelas é esmagado/limpo.
  // Usado pelos anéis do fechamento.
  function sealCells(room, cells, now) {
    const sealed = new Set(cells.map(([x, y]) => key(x, y)));
    room.bombs = room.bombs.filter((b) => {
      if (!sealed.has(key(b.x, b.y))) return true;
      if (b.owner) {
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

  // Alvo do raio: sorteio uniforme entre TODAS as casas do miolo atual
  // (inclusive parede fixa, tijolo, bomba, power-up ou personagem).
  function pickBoltTarget(room) {
    const b = room.events.bounds;
    const w = Math.max(1, b.r - b.l + 1);
    const h = Math.max(1, b.b - b.t + 1);
    const x = b.l + Math.floor(Math.random() * w);
    const y = b.t + Math.floor(Math.random() * h);
    return { x, y };
  }

  // Dispara um raio: forte (cruz de alcance 1) enquanto o miolo tiver
  // largura >= 7 e altura >= 7; fraco (só o alvo) em 7×5 / 5×5. A força é
  // decidida no impacto pelos limites daquele instante.
  function fireBolt(room, strike, now) {
    const ev = room.events;
    const b = ev.bounds;
    const strong = (b.r - b.l + 1) >= RULES.BOLT_WEAK_BELOW && (b.b - b.t + 1) >= RULES.BOLT_WEAK_BELOW;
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
    if (strong) {
      addCell(tx + 1, ty);
      addCell(tx - 1, ty);
      addCell(tx, ty + 1);
      addCell(tx, ty - 1);
    }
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
      weak: !strong,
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
    if (!ev || ev.kind !== 'meadow-gust') return null;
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
      buildPlan: (sched) => RULES.buildBoltSchedule(sched.limitMs).strikes,
      pick: (room) => pickBoltTarget(room),
      fire: (room, strike, now) => fireBolt(room, strike, now),
      tick: (room, ev, now, handler) => tickBolt(room, ev, now, handler),
    },
    'meadow-gust': {
      name: 'Rajada de Vento',
      warnMs: 0,
      endGuardMs: RULES.GUST_END_GUARD_MS,
      buildPlan: (sched) => RULES.buildGustSchedule(sched.limitMs).gusts,
      tick: (room, ev, now) => tickGust(room, ev, now),
    },
  };

  // Sem evento especial: o mapa só tem o fechamento em anéis.
  function handlerFor(kind) {
    return Object.prototype.hasOwnProperty.call(EVENT_KINDS, kind) ? EVENT_KINDS[kind] : null;
  }

  // Normaliza o evento especial do mapa; null quando o mapa não tem evento.
  function normalizeSpec(spec) {
    const r = spec && typeof spec === 'object' ? spec : {};
    const handler = handlerFor(r.kind);
    if (!handler) return null;
    const out = { kind: r.kind, name: handler.name };
    if (typeof r.name === 'string' && r.name.trim()) out.name = r.name;
    return out;
  }

  // Monta o estado dos eventos de uma rodada: anéis + evento especial do mapa.
  function createRoundEvents(sched, startedAt, spec) {
    const norm = normalizeSpec(spec);
    const handler = norm ? handlerFor(norm.kind) : null;
    const plan = handler ? handler.buildPlan(sched) : [];
    const shrinkTimes = sched.shrinkTimes || [];
    const hasRings = shrinkTimes.length > 0;
    return {
      kind: norm ? norm.kind : null,
      spec: norm,
      plan,
      warnMs: handler ? handler.warnMs : 0,
      idx: 0,
      pending: [],
      placed: 0,
      // Rajada de Vento: rajada ativa (ou null); usado só por 'meadow-gust'.
      gust: null,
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

    // 2) Evento especial do mapa (Raio ou Rajada de Vento). Mapa sem evento
    // especial (handler null) para aqui: só anéis.
    const handler = handlerFor(ev.kind);
    if (!handler) return;
    handler.tick(room, ev, now, handler);
  }

  function arenaEventInfo(room, now) {
    const ev = room.events;
    if (!ev) return null;
    const sched = ev.schedule;
    const b = ev.bounds;
    const spec = ev.spec || {};
    const preview = !ev.shrinkDone ? peekNextShrink(room) : null;
    const handler = handlerFor(ev.kind);
    // `strikes` é só do Raio (voltaic-gem): nos demais kinds (inclusive
    // meadow-gust, cujo ev.plan guarda rajadas) fica zerado.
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
      kind: ev.kind || null,
      name: spec.name || null,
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
      // Só para 'meadow-gust' (nos demais kinds fica null): rajada ativa,
      // próxima rajada, força/direção e contagem (para HUD e MapFx).
      gust: gustSnapshot(ev, now),
    };
  }

  return {
    peekNextShrink, updateArenaEvents, arenaEventInfo, sealCells,
    createRoundEvents, EVENT_KINDS, gustSpeedAt,
  };
};
