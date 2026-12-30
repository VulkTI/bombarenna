'use strict';

// Ponte entre o núcleo do jogo e o módulo de eventos de arena
// (src/server/arena-events.js). O arena-events recebe as funções do jogo por
// injeção; as dependências de movimento e efeitos são resolvidas na hora da
// chamada para evitar ciclos de require entre arena-bridge, movement e effects.

const createArenaEvents = require('./arena-events.js');
const { T_EMPTY, T_WALL, T_BRICK, COLS, ROWS, TILE, FLAME_MS } = require('./config.js');
const { key, traceBot, playerPos, isSupercharged, isRobotBoltLocked, isDefaultSlot } = require('./util.js');
const { bombAt } = require('./bombs.js');
const { nukeBlastCellsAt, NUKE_RADIUS } = require('./nuke.js');

// Wrappers tardios: o require só acontece quando o evento de arena chama a
// função, quebrando o ciclo de carregamento com movement/effects.
function boxHitsSet(...args) { return require('./movement.js').boxHitsSet(...args); }
function stopPlayer(...args) { return require('./movement.js').stopPlayer(...args); }
function sweepContinuous(...args) { return require('./movement.js').sweepContinuous(...args); }
function commitContinuous(...args) { return require('./movement.js').commitContinuous(...args); }
function applyShock(...args) { return require('./effects.js').applyShock(...args); }
function applySupercharged(...args) { return require('./effects.js').applySupercharged(...args); }
function cutSupercharged(...args) { return require('./effects.js').cutSupercharged(...args); }
function killByBolt(...args) { return require('./effects.js').killByBolt(...args); }

const arenaEvents = createArenaEvents({
  T_EMPTY, T_WALL, COLS, ROWS, TILE,
  key, bombAt, boxHitsSet, isDefaultSlot, stopPlayer, traceBot, playerPos,
  applyShock, applySupercharged, cutSupercharged,
  isRobotBoltLocked, killByBolt,
  sweepContinuous, commitContinuous,
  // Borboleta Ladra de Bombas (evento próprio de Campos Gramados).
  T_BRICK, nukeBlastCellsAt, nukeRadius: NUKE_RADIUS, flameMs: FLAME_MS,
  isSupercharged,
});

const { peekNextShrink, updateArenaEvents, arenaEventInfo, gustSpeedAt } = arenaEvents;

module.exports = {
  arenaEvents,
  peekNextShrink,
  updateArenaEvents,
  arenaEventInfo,
  gustSpeedAt,
};
