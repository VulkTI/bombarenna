'use strict';

// Maga — Salto Arcano: teleporta até `range` casas na direção escolhida,
// atravessando paredes, tijolos e bombas.
module.exports = {
  id: 'blink',
  use(api, { room, p, now, dir, cfg }) {
    const { nearestCell, dirDelta, COLS, ROWS, T_EMPTY, solidBombAt, TILE, speedPxPerMs, MOVE_ALLOW_MS, collectPowerup } = api;
    if (now < (p.abilityReadyAt || 0)) {
      return { ok: false, code: 'COOLDOWN', msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).` };
    }
    const [px, py] = nearestCell(p);
    const [dx, dy] = dirDelta(dir);
    let tx = null;
    let ty = null;
    for (let i = 1; i <= cfg.range; i++) {
      const x = px + dx * i;
      const y = py + dy * i;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      if (room.map[y][x] === T_EMPTY && !solidBombAt(room, x, y)) {
        tx = x;
        ty = y;
      }
    }
    if (tx == null || ty == null) {
      return { ok: false, code: 'NO_SPACE', msg: 'Não há para onde teleportar nessa direção.' };
    }
    const fromX = p.x;
    const fromY = p.y;
    p.x = (tx + 0.5) * TILE;
    p.y = (ty + 0.5) * TILE;
    p.cx = tx;
    p.cy = ty;
    p.nx = tx;
    p.ny = ty;
    p.prog = 0;
    p.dir = dir;
    p.inputDir = 0;
    p.tapDir = 0;
    p.tapUntil = 0;
    p.lastMoveAt = now;
    p.moveTokens = speedPxPerMs(p.speed) * MOVE_ALLOW_MS + 2;
    p.moveTokenAt = now;
    p.teleportSeq = (p.teleportSeq || 0) + 1;
    p.abilityReadyAt = now + cfg.cooldownMs;
    room.fx.push({ k: 'blink', fx: fromX, fy: fromY, x: p.x, y: p.y, tx, ty, dir, id: p.id, char: 'maga', tp: p.teleportSeq });
    collectPowerup(room, p, now);
    return { ok: true, changed: true };
  },
};
