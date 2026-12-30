'use strict';

// Lançador — Arremesso: pega uma bomba comum próxima e entra em mira; a mira,
// o voo e a confirmação ficam em src/server/abilities.js.
const { cleanChar } = require('../../characters.js');

module.exports = {
  id: 'throw',
  use(api, { room, p, msg, now, dir }) {
    const { dropHeldBomb, traceBot, isThrowableBomb, nearestThrowableBomb, nearestCell, TILE, stopPlayer } = api;
    const char = cleanChar(p.char);
    if (p.aimBombId) {
      // Cancela a mira: solta a bomba na casa atual, com o pavio que restava
      // (sem reset) e sem iniciar recarga.
      const dropped = dropHeldBomb(room, p, now);
      if (dropped) traceBot(room, { t: 'throwCancel', id: p.id, bomb: dropped.id, x: dropped.x, y: dropped.y, at: now });
      p.inputDir = 0;
      p.tapDir = 0;
      p.tapUntil = 0;
      return { ok: true, changed: true };
    }
    if (now < (p.abilityReadyAt || 0)) {
      return { ok: false, code: 'COOLDOWN', msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).` };
    }
    let target = null;
    const wantId = msg && Number.isInteger(msg.bombId) ? msg.bombId : null;
    if (wantId != null) {
      const want = room.bombs.find((b) => b.id === wantId);
      if (want && isThrowableBomb(room, p, want, now)) target = want;
      else return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba comum para lançá-la.' };
    } else {
      target = nearestThrowableBomb(room, p, now);
      if (!target) return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba comum para lançá-la.' };
    }
    const [cx, cy] = nearestCell(p);
    target.heldBy = p.id;
    target.flying = null;
    target.x = cx;
    target.y = cy;
    target.ex = (cx + 0.5) * TILE;
    target.ey = (cy + 0.5) * TILE;
    p.aimBombId = target.id;
    p.inputDir = 0;
    p.tapDir = 0;
    p.tapUntil = 0;
    p.dir = dir;
    stopPlayer(p);
    p.lastMoveAt = now;
    room.fx.push({ k: 'throwGrab', id: p.id, bomb: target.id, x: cx, y: cy, owner: target.ownerId, char });
    traceBot(room, { t: 'throwGrab', id: p.id, bomb: target.id, owner: target.ownerId, at: now });
    return { ok: true, changed: true };
  },
};
