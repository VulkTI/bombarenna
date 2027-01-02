'use strict';

const { MOVE_ALLOW_MS, TILE, getFuseMs } = require('../config.js');
const { CHARS } = require('../characters.js');
const { stepMsForPlayer } = require('../util.js');
const { BOT_LEVELS, BOT_SAFE_EXTRA_MS, botPerfect, botPrecisionOf, cleanBotLevel } = require('./traits.js');


function botLv(p) {
  return BOT_LEVELS[p.botLevel] || BOT_LEVELS.medium;
}
// Cadência de decisão: o gênio perfeito reavalia a cada tick (reação imediata).
function botReactionMs(lv) {
  if (botPerfect(lv)) return 0;
  return lv.reactMin + Math.random() * Math.max(0, lv.reactMax - lv.reactMin);
}
// Replanejamento após fugir/plantar/empurrar: imediato no gênio perfeito.
function botFleeReplanMs(lv) {
  if (botPerfect(lv)) return 0;
  return Math.max(60, lv.fleeReplanMs || 110);
}
// Espera mínima antes do próximo plantio. O gênio perfeito não tem pausa
// artificial: planta assim que a regra do jogo permitir (slot/lançador livres).
function botBombCooldownMs(lv, now, superRobo) {
  if (botPerfect(lv)) return now;
  if (superRobo) return now + 150 + Math.round((1 - botPrecisionOf(lv)) * 500);
  return now + lv.cdMin + Math.random() * (lv.cdMax - lv.cdMin);
}
// Pausa após lançar o NUKE: nenhuma no gênio perfeito.
function botNukeCooldownMs(lv, now) {
  if (botPerfect(lv)) return now;
  return now + lv.nukeDelayMin + Math.random() * (lv.nukeDelayMax - lv.nukeDelayMin);
}
function botDeadline(now) {
  return now + Math.max(getFuseMs(), CHARS.neve.freezeMs) + BOT_SAFE_EXTRA_MS;
}
function cellCenterPx(cx, cy) {
  return { x: (cx + 0.5) * TILE, y: (cy + 0.5) * TILE };
}

function makeBotAi(level) {
  return {
    level: cleanBotLevel(level),
    bombCooldown: 0,
    thinkAt: 0,
    path: [],            // waypoints em px (centros de casas; o último pode ser um pixel exato)
    mode: 'idle',        // 'idle' | 'flee' | 'roam' | 'nukeGo' | 'push' | 'boltSeek' | 'hunt'
    goal: null,
    boltSeek: null,      // v1.8: { x, y, at, potency } — indo para o alvo do raio
    waitUntil: 0,        // hesitação: fica parado até este instante
    lastX: 0,
    lastY: 0,
    stuckAt: 0,
    stuckCount: 0,
    movedWindow: 0,
    blockedAt: -1,
    // habilidades
    shieldPending: 0,
    // Neve
    pushGoal: null,      // { bomb, dir, bx, by, sx, sy }
    nevePlan: null,      // plano de abate forçado validado antes de congelar (B)
    neveEscape: null,    // empurrão de fuga: bomba congelada que bloqueia a rota
    neveEscapeCheckedAt: -1,
    // NUKE
    nukeHold: null,      // { startedAt, ex, ey, dir }
    nukeGo: null,        // { ex, ey, cx, cy, at }
    nukeArmedAt: 0,
    nukeEvalAt: 0,
    // v1.9: Lançador — mirada em andamento { bombId, tx, ty, at, startedAt }
    throwAim: null,
    // Revenante — mira do Tiro Desintegrador em andamento e deslocamento
    // tático para uma casa com linha de tiro limpa no adversário
    revAimDir: 0,
    revAimAt: 0,
    revSeek: null,       // { tx, ty, at, targetId } — indo para a casa de tiro
    // fuga
    fleeing: false,
    slipped: false,
    slipDir: 0,
  };
}

function resetBotAi(p, now) {
  const level = cleanBotLevel(p.ai && p.ai.level ? p.ai.level : p.botLevel);
  p.ai = makeBotAi(level);
  const lv = BOT_LEVELS[level] || BOT_LEVELS.medium;
  if (botPerfect(lv)) {
    p.ai.bombCooldown = now;
    p.ai.thinkAt = now;
    p.ai.nukeEvalAt = now;
  } else {
    p.ai.bombCooldown = now + 350 + Math.random() * 500;
    p.ai.thinkAt = now + 100 + Math.random() * 200;
    p.ai.nukeEvalAt = now + 250;
  }
  p.ai.lastX = p.x;
  p.ai.lastY = p.y;
  p.ai.stuckAt = now;
  p.inputDir = 0;
}

// Velocidade efetiva do bot em px/ms: exatamente o mesmo passo do humano
// (stepMsForPlayer) convertido para pixel, andando ou fugindo (sem bônus).
function botSpeedPxPerMs(p, now) {
  return TILE / stepMsForPlayer(p, now);
}
// Crédito de movimento dos bots: mesma janela MOVE_ALLOW_MS e mesma velocidade
// máxima dos humanos.
function refillBotTokens(p, now) {
  const vmax = botSpeedPxPerMs(p, now);
  const cap = vmax * MOVE_ALLOW_MS + 2;
  const dt = Math.max(0, now - (p.moveTokenAt || now));
  if (p.moveTokens == null) p.moveTokens = cap;
  p.moveTokens = Math.min(cap, p.moveTokens + vmax * dt);
  p.moveTokenAt = now;
  return cap;
}

module.exports = {
  botLv,
  botReactionMs,
  botFleeReplanMs,
  botBombCooldownMs,
  botNukeCooldownMs,
  botDeadline,
  cellCenterPx,
  makeBotAi,
  resetBotAi,
  botSpeedPxPerMs,
  refillBotTokens,
};
