'use strict';

// Despacho das habilidades ativas dos personagens. As checagens comuns
// (vivo/em rodada, atordoado, buffs, direção) ficam aqui; cada personagem tem
// seu handler em src/server/characters/abilities/<id>.js, descoberto
// automaticamente pelo registro (sem require tardio e sem ciclos).
// As mecânicas reutilizáveis (arremesso, congelamento) vivem em
// src/server/abilities/*.js e são reexportadas para manter a API de server.js.

const {
  COLS, MOVE_ALLOW_MS, ROWS, TILE, T_EMPTY,
} = require('./config.js');
const { CHARS, cleanChar } = require('./characters.js');
const {
  dirDelta, isSupercharged, speedPxPerMs, traceBot, updateTemporaryBuffs,
} = require('./util.js');
const { collectPowerup, stopPlayer } = require('./movement.js');
const { bombAt, solidBombAt, nearestCell } = require('./bombs.js');
const registry = require('./characters/registry.js');
// Garante que os handlers de todos os personagens do manifesto estão registrados.
require('./characters/abilities/index.js');
const throwAbility = require('./abilities/throw.js');
const freezeAbility = require('./abilities/freeze.js');

const {
  nearbyBomb, adjacentNuke,
} = freezeAbility;
const {
  isThrowCharacter, throwConfigFor, isThrowableBomb, nearestThrowableBomb,
  dropHeldBomb, throwLineCells, resolveThrowTarget, confirmThrow,
  updateFlyingBombs, sweepHeldBombs, sweepLancadorState,
} = throwAbility;

// Direção enviada pelo cliente (1..4); fallback para o olhar atual do jogador.
function abilityDir(p, msg) {
  const d = Number(msg && msg.dir);
  if (Number.isInteger(d) && d >= 1 && d <= 4) return d;
  if (p.dir >= 1 && p.dir <= 4) return p.dir;
  return 2;
}

// Dependências injetadas nos handlers por personagem
// (src/server/characters/abilities/<id>.js). Mantém os handlers isolados, sem
// precisarem importar este módulo (evita ciclos).
const abilityApi = {
  dropHeldBomb,
  isThrowableBomb,
  nearestThrowableBomb,
  nearbyBomb,
  adjacentNuke,
  traceBot,
  stopPlayer,
  isSupercharged,
  dirDelta,
  bombAt,
  solidBombAt,
  collectPowerup,
  speedPxPerMs,
  nearestCell,
  TILE,
  COLS,
  ROWS,
  T_EMPTY,
  MOVE_ALLOW_MS,
};

function useAbility(room, p, msg, now) {
  if (!p.alive || !p.inRound) return { ok: false, quiet: true };
  if (p.stunUntil && now < p.stunUntil) return { ok: false, code: 'STUNNED', msg: 'Atordoado pelo Shock — aguarde.' };
  updateTemporaryBuffs(room, p, now);
  const char = cleanChar(p.char);
  const cfg = CHARS[char];
  const dir = abilityDir(p, msg);
  const def = registry.getCharacter(char);
  if (!def || typeof def.abilityHandler !== 'function') return { ok: false, quiet: true };
  return def.abilityHandler(abilityApi, { room, p, msg, now, dir, cfg });
}

module.exports = {
  abilityDir,
  nearbyBomb,
  adjacentNuke,
  isThrowCharacter,
  throwConfigFor,
  isThrowableBomb,
  nearestThrowableBomb,
  dropHeldBomb,
  throwLineCells,
  resolveThrowTarget,
  confirmThrow,
  updateFlyingBombs,
  sweepHeldBombs,
  sweepLancadorState,
  useAbility,
};
