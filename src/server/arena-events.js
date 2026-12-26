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
 *    Mapas sem evento especial (ex.: Campos Gramados) só têm o fechamento em
 *    anéis: `kind` fica null, `plan` vazio e nenhum raio é agendado.
 *
 * O impacto do raio nunca vira parede nem destrói nada: Robô no alvo ganha
 * Supercharged (renova); não-Robôs na área levam Shock. Os efeitos vivem no
 * servidor e entram por injeção (applyShock/applySupercharged/cutSupercharged)
 * para o módulo continuar puro e testável.
 */
const RULES = require('../../shared/rules.js');

module.exports = function createArenaEvents(deps) {
  const {
    T_EMPTY, T_WALL, COLS, ROWS, TILE,
    key, bombAt, boxHitsSet, isDefaultSlot, stopPlayer, traceBot, playerPos,
    applyShock, applySupercharged, cutSupercharged,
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
    const dead = [];

    let robotHit = false;
    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) continue;
      const isRobot = (p.char || 'robo') === 'robo';
      const inTarget = boxHitsSet(room, p, targetSet);
      const inArea = boxHitsSet(room, p, areaSet);
      if (!inArea) continue;
      if (isRobot) {
        if (inTarget) {
          robotHit = true;
          if (typeof applySupercharged === 'function') applySupercharged(room, p, strike.potency, now);
        } else if (!robotHit) {
          dead.push(p);
        }
      } else if (typeof applyShock === 'function') {
        applyShock(room, p, strike.potency, now);
      }
    }
    // Robô Supercharged na cruz de um alvo SEM Robô: a explosão do raio corta
    // o Supercharged pela metade (1× por impacto). Com Robô no alvo, os outros
    // Robôs da área não sofrem nada.
    if (!robotHit && dead.length && typeof cutSupercharged === 'function') {
      for (const p of dead) cutSupercharged(room, p, now);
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

  const EVENT_KINDS = {
    'voltaic-gem': {
      warnMs: RULES.BOLT_WARN_MS,
      endGuardMs: RULES.BOLT_END_GUARD_MS,
      pick: (room) => pickBoltTarget(room),
      fire: (room, strike, now) => fireBolt(room, strike, now),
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
    const out = { kind: r.kind, name: 'Raio da Arena Voltaica' };
    if (typeof r.name === 'string' && r.name.trim()) out.name = r.name;
    return out;
  }

  // Monta o estado dos eventos de uma rodada: anéis + evento especial do mapa.
  function createRoundEvents(sched, startedAt, spec) {
    const norm = normalizeSpec(spec);
    const handler = norm ? handlerFor(norm.kind) : null;
    const plan = handler ? RULES.buildBoltSchedule(sched.limitMs).strikes : [];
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

    // 2) Raio da Arena Voltaica: fila de marcações (2 s de aviso) -> impacto.
    // Marcas encostadas (intervalo de 2 s) e ticks atrasados podem deixar mais
    // de uma pendente; o loop processa tudo em ordem cronológica.
    // Mapa sem evento especial (handler null) para aqui: só anéis.
    const handler = handlerFor(ev.kind);
    if (!handler) return;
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

  function arenaEventInfo(room, now) {
    const ev = room.events;
    if (!ev) return null;
    const sched = ev.schedule;
    const b = ev.bounds;
    const spec = ev.spec || {};
    const preview = !ev.shrinkDone ? peekNextShrink(room) : null;
    const handler = handlerFor(ev.kind);
    const pending = Array.isArray(ev.pending) ? ev.pending : [];
    const warnMs = handler ? handler.warnMs : 0;
    const pendingInfo = pending.map((s) => ({
      x: s.x,
      y: s.y,
      in: Math.max(0, s.at - now),
      potency: s.potency,
      warnMs,
    }));
    const plan = ev.plan || [];
    const nextAt = pending.length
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
        placed: ev.placed || 0,
        total: plan.length,
        pending: pendingInfo,
        nextIn: nextAt != null ? Math.max(0, nextAt - now) : null,
        marking: pendingInfo.length > 0,
        warnMs,
      },
    };
  }

  return {
    peekNextShrink, updateArenaEvents, arenaEventInfo, sealCells,
    createRoundEvents, EVENT_KINDS,
  };
};
