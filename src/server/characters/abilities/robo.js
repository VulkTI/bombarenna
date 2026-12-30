'use strict';

// Robô — Campo de Força: absorve 1 explosão (ou expira em shieldMs).
const RULES = require('../../../../shared/rules.js');

module.exports = {
  id: 'shield',
  use(api, { room, p, now, dir, cfg }) {
    const { isSupercharged } = api;
    if (now < (p.abilityReadyAt || 0)) {
      return { ok: false, code: 'COOLDOWN', msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).` };
    }
    p.shieldUntil = now + cfg.shieldMs;
    p.shieldUsed = false;
    p.shieldGraceBoom = 0;
    p.shieldGraceUntil = 0;
    // v1.8: Supercharged reduz o CD da habilidade em 30%·p.
    const cdFactor = isSupercharged(p, now) ? 1 - RULES.BOLT_CD_REDUCTION * (p.superchargedPotency || 0) : 1;
    p.abilityReadyAt = now + cfg.cooldownMs * cdFactor;
    p.dir = dir;
    room.fx.push({ k: 'ability', ability: 'shield', kind: 'shield', x: p.cx, y: p.cy, px: p.x, py: p.y, id: p.id, char: 'robo', ms: cfg.shieldMs });
    return { ok: true, changed: true };
  },
};
