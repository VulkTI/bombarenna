'use strict';

/*
 * Eventos da arena por rodada — servidor autoritativo.
 *
 * Cronograma (derivado do tempo limite em shared/rules.js):
 *  - fechamento em anéis (vermelho): começa em T/3 e termina em 2T/3;
 *  - paredes azuis: marcação 3 s antes, colocação a cada 4 s de 3T/4 até
 *    T − 3 s, uma casa por vez, só em casas livres que mantenham a arena
 *    conectada e com um mínimo jogável de casas.
 *
 * O evento de retirada de paredes fixas foi removido por completo (v1.6).
 * As dependências do servidor (colisão, bombas, fx etc.) entram por injeção
 * para o módulo continuar puro e testável.
 */
const RULES = require('../../shared/rules.js');

module.exports = function createArenaEvents(deps) {
  const {
    T_EMPTY, T_WALL, COLS, ROWS, TILE,
    key, bombAt, boxHitsSet, isDefaultSlot, stopPlayer, traceBot, playerPos,
  } = deps;

  // Fecha uma faixa de casas virando paredes; o que estiver nelas é esmagado/limpo.
  // Usado tanto pelos anéis do fechamento quanto pela subida das paredes azuis.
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

  // A parede azul só pode nascer numa casa vazia que, depois de virar parede,
  // deixe todas as casas livres restantes conectadas e em número >= mínimo.
  // Assim ninguém fica preso num bolsão sem saída e a arena nunca fica sem chão.
  function wallKeepsArenaConnected(room, tx, ty) {
    const free = [];
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (room.map[y][x] !== T_EMPTY || (x === tx && y === ty)) continue;
        free.push([x, y]);
      }
    }
    if (free.length < RULES.WALL_MIN_FREE_CELLS) return false;
    const seen = new Uint8Array(COLS * ROWS);
    const start = free[0];
    const queue = [start];
    seen[start[1] * COLS + start[0]] = 1;
    let reached = 1;
    for (let head = 0; head < queue.length; head++) {
      const [x, y] = queue[head];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (nx === tx && ny === ty) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        const idx = ny * COLS + nx;
        if (seen[idx]) continue;
        seen[idx] = 1;
        reached += 1;
        queue.push([nx, ny]);
      }
    }
    return reached === free.length;
  }

  function pickWallCell(room) {
    const ev = room.events;
    const b = ev.bounds;
    const pendingKeys = new Set();
    if (ev.wallPending) for (const [x, y] of ev.wallPending.cells) pendingKeys.add(key(x, y));
    const powerKeys = new Set(room.powerups.map((u) => key(u.x, u.y)));
    const candidates = [];
    for (let y = b.t; y <= b.b; y++) {
      for (let x = b.l; x <= b.r; x++) {
        if (room.map[y][x] !== T_EMPTY) continue;
        const k = key(x, y);
        if (pendingKeys.has(k) || powerKeys.has(k) || bombAt(room, x, y)) continue;
        const one = new Set([k]);
        let occupied = false;
        for (const p of room.players.values()) {
          if (p.inRound && p.alive && boxHitsSet(room, p, one)) { occupied = true; break; }
        }
        if (occupied) continue;
        if (!wallKeepsArenaConnected(room, x, y)) continue;
        candidates.push([x, y]);
      }
    }
    if (!candidates.length) return null;
    return candidates[Math.floor(Math.random() * candidates.length)];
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

    // 2) Paredes azuis: marcação (3 s antes) -> colocação. Um pulso sem
    // candidato válido é pulado; o loop trata ticks atrasados sem perder passos.
    let guard = 0;
    while (guard++ < 64) {
      if (ev.wallPending && now >= ev.wallPending.at) {
        const cells = ev.wallPending.cells;
        ev.wallPending = null;
        sealCells(room, cells, now);
        ev.wallsPlaced += 1;
        ev.wallIdx += 1;
        room.fx.push({ k: 'wallRise', cells: cells.map(([x, y]) => ({ x, y })) });
        continue;
      }
      if (ev.wallPending) break; // aguardando o fim dos 3 s de aviso
      if (ev.wallIdx >= sched.wallPlacements.length) break;
      const placeAt = ev.startedAt + sched.wallPlacements[ev.wallIdx];
      if (now < placeAt - sched.wallWarnMs) break;
      const cell = pickWallCell(room);
      if (!cell) {
        ev.wallIdx += 1;
        continue;
      }
      ev.wallPending = { cells: [cell], at: placeAt, markedAt: now };
    }
  }

  function arenaEventInfo(room, now) {
    const ev = room.events;
    if (!ev) return null;
    const sched = ev.schedule;
    const b = ev.bounds;
    const preview = !ev.shrinkDone ? peekNextShrink(room) : null;
    const pending = ev.wallPending;
    const pendingInfo = pending
      ? {
          cells: pending.cells.map(([x, y]) => ({ x, y })),
          in: Math.max(0, pending.at - now),
          warnMs: sched.wallWarnMs,
        }
      : null;
    const nextWallAt = pending
      ? pending.at
      : ev.wallIdx < sched.wallPlacements.length
        ? ev.startedAt + sched.wallPlacements[ev.wallIdx]
        : null;
    return {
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
      wallWarnMs: sched.wallWarnMs,
      wallCadenceMs: sched.wallCadenceMs,
      limitMs: sched.limitMs,
      limitIn: Math.max(0, ev.limitAt - now),
      elapsedMs: Math.max(0, now - ev.startedAt),
      walls: {
        placed: ev.wallsPlaced,
        total: sched.wallPlacements.length,
        pending: pendingInfo,
        nextIn: nextWallAt != null ? Math.max(0, nextWallAt - now) : null,
        marking: !!pending,
      },
    };
  }

  return { peekNextShrink, updateArenaEvents, arenaEventInfo, sealCells, pickWallCell };
};
