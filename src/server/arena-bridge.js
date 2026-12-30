'use strict';

// Ponte entre o núcleo do jogo e o módulo de eventos de arena
// (src/server/arena-events.js). O arena-events recebe as funções do jogo por
// injeção; a pilha de módulos é acíclica (arena-events não importa movimento
// nem efeitos, e movimento/snapshot usam arena-info/arena-shrink), então as
// dependências entram aqui diretamente, sem require tardio.

const createArenaEvents = require('./arena-events.js');
const { T_EMPTY, T_WALL, T_BRICK, COLS, ROWS, TILE, FLAME_MS } = require('./config.js');
const { key, traceBot, playerPos, isDefaultSlot } = require('./util.js');
const { bombAt } = require('./bombs.js');
const { nukeBlastCellsAt, NUKE_RADIUS } = require('./nuke.js');
const { boxHitsSet, stopPlayer, sweepContinuous, commitContinuous } = require('./movement.js');
const { applyShock, killByBolt } = require('./effects.js');

const arenaEvents = createArenaEvents({
  T_EMPTY, T_WALL, COLS, ROWS, TILE,
  key, bombAt, boxHitsSet, isDefaultSlot, stopPlayer, traceBot, playerPos,
  applyShock, killByBolt,
  sweepContinuous, commitContinuous,
  // Borboleta Ladra de Bombas (evento próprio de Campos Gramados).
  T_BRICK, nukeBlastCellsAt, nukeRadius: NUKE_RADIUS, flameMs: FLAME_MS,
});

const { peekNextShrink, updateArenaEvents, arenaEventInfo, gustSpeedAt } = arenaEvents;

module.exports = {
  arenaEvents,
  peekNextShrink,
  updateArenaEvents,
  arenaEventInfo,
  gustSpeedAt,
};
