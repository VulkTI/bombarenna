'use strict';

// Estratégia de bot do Robô: Campo de Força reativo/preventivo, busca do alvo
// do raio pendente e modo Supercharged agressivo.
const { TILE, getFuseMs } = require('../../config.js');
const { cleanChar } = require('../../characters.js');
const { isSupercharged, stepMsForPlayer, traceBot } = require('../../util.js');
const { BOT_ECON_ROBO, botPerfect, botPrecisionOf } = require('../../bots/traits.js');
const { botUseAbility } = require('../../bots/nuke.js');
const { botBoltSeekTarget } = require('../../bots/danger.js');
const { botFleeReplanMs, botLv } = require('../../bots/ai.js');

// ---- Robô: Campo de Força -------------------------------------------------
// Reativo quando a explosão vai alcançá-lo e não há fuga a pé (agenda o escudo
// com a latência do nível); preventivo quando vai plantar em local apertado;
// Fácil/Médio às vezes gastam o escudo mesmo podendo fugir (desperdício).
function botRoboConsider(room, p, now, lv, trapped) {
  if (cleanChar(p.char) !== 'robo') return;
  const ai = p.ai;
  if ((p.shieldUntil || 0) > now) return;
  if (now < (p.abilityReadyAt || 0)) return;
  // v1.8: Robô Supercharged usa o Campo de Força sem economizar.
  if (isSupercharged(p, now)) {
    ai.shieldSetAt = now;
    botUseAbility(room, p, p.dir || 2, now, { why: 'supercharged' });
    return;
  }
  if (ai.shieldPending && now < ai.shieldPending + 900) return;
  if (trapped) {
    ai.shieldSetAt = now;
    // Gênio perfeito: escudo reativo na hora, sem latência de reação.
    if (botPerfect(lv)) {
      botUseAbility(room, p, p.dir || 2, now, { why: 'reativo', latency: 0 });
      return;
    }
    ai.shieldPending = now + lv.abilityDelay + (1 - botPrecisionOf(lv)) * 140;
    return;
  }
  // Economia do escudo: com adversário por perto, guarda o Campo de Força para
  // uma emergência real em vez de desperdiçá-lo numa ameaça que dá para fugir.
  if (BOT_ECON_ROBO) {
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      if (Math.abs(q.cx - p.cx) + Math.abs(q.cy - p.cy) <= 3) return;
    }
  }
  // Gênio perfeito nunca desperdiça o escudo numa ameaça que dá para fugir.
  if (botPerfect(lv)) return;
  if (Math.random() < (1 - botPrecisionOf(lv)) * 0.6) {
    ai.shieldSetAt = now;
    ai.shieldPending = now + lv.abilityDelay;
  }
}

function botRoboRiskyPlant(room, p, now, lv, info) {
  if (cleanChar(p.char) !== 'robo' || !info || !info.ok) return false;
  if ((p.shieldUntil || 0) > now) return true;
  if (now < (p.abilityReadyAt || 0)) return false;
  const stepMs = stepMsForPlayer(p, now);
  const margin = getFuseMs() - info.steps * stepMs;
  if (margin > 650) return false;
  if (!botPerfect(lv) && Math.random() > botPrecisionOf(lv)) return false;
  const res = botUseAbility(room, p, p.dir || 2, now, { why: 'preventivo' });
  return !!(res && res.ok);
}

// ---- v1.8: Robô busca o alvo do raio pendente (modo "buscar raio") --------
function seekBolt(room, p, now, danger) {
  const ai = p.ai;
  if (ai.boltSeek) return false;
  const seek = botBoltSeekTarget(room, p, now, danger);
  if (!seek) return false;
  ai.path = (seek.path && seek.path.length)
    ? seek.path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }))
    : [{ x: (seek.x + 0.5) * TILE, y: (seek.y + 0.5) * TILE }];
  ai.boltSeek = { x: seek.x, y: seek.y, at: seek.at, potency: seek.potency };
  ai.mode = 'boltSeek';
  ai.fleeing = false;
  ai.waitUntil = 0;
  ai.thinkAt = now + botFleeReplanMs(botLv(p));
  traceBot(room, { t: 'boltSeek', id: p.id, x: seek.x, y: seek.y, at: seek.at, now });
  return true;
}

module.exports = {
  id: 'robo',
  considerReactive: botRoboConsider,
  considerProactive: (room, p, now, lv) => botRoboConsider(room, p, now, lv, false),
  riskyPlant: botRoboRiskyPlant,
  seekBolt,
  isSupercharged: (p, now) => isSupercharged(p, now),
};
