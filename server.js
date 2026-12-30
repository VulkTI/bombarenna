/*
 * BOMBARENA — servidor autoritativo (Node + ws)
 * Salas em memória, rodadas estilo Bomberman para 2–4 jogadores (humanos e bots).
 *
 * Este arquivo é o ponto de composição: cria o servidor HTTP/WebSocket, liga o
 * protocolo e os temporizadores do jogo oficial (`node server.js`) e reexporta
 * a API interna usada por testes e ferramentas de desenvolvimento. A lógica
 * fica nos módulos de src/server/ (veja docs/arquitetura.md).
 */

'use strict';

const { WebSocketServer } = require('ws');

const { server } = require('./src/server/http.js');
const config = require('./src/server/config.js');
const util = require('./src/server/util.js');
const nuke = require('./src/server/nuke.js');
const characters = require('./src/server/characters.js');
// Registra e valida handlers de habilidade + estratégias de bot de cada
// personagem do manifesto (falha rápida se faltar alguma peça).
require('./src/server/characters/index.js');
const state = require('./src/server/state.js');
const arenaBridge = require('./src/server/arena-bridge.js');
const roomsMod = require('./src/server/rooms.js');
const lobby = require('./src/server/lobby.js');
const lifecycle = require('./src/server/lifecycle.js');
const movement = require('./src/server/movement.js');
const bombs = require('./src/server/bombs.js');
const effectsMod = require('./src/server/effects.js');
const abilities = require('./src/server/abilities.js');
const snapshotMod = require('./src/server/snapshot.js');
const tickMod = require('./src/server/tick.js');
const botTraitsMod = require('./src/server/bots/traits.js');
const botAi = require('./src/server/bots/ai.js');
const botDanger = require('./src/server/bots/danger.js');
const botNuke = require('./src/server/bots/nuke.js');
const botNeve = require('./src/server/bots/neve.js');
const botLancador = require('./src/server/bots/lancador.js');
const botThinkMod = require('./src/server/bots/think.js');
const protocol = require('./src/server/protocol.js');

const {
  PORT, TICK_MS, GRACE_MS, REQUEST_TTL_MS, FUSE_MS, FLAME_MS, STEP_BASE, ROUND_DELAY_MS, MATCH_TARGET,
  COLS, ROWS, TILE, T_EMPTY, T_WALL, T_BRICK,
  getFuseMs, setFuseMs,
} = config;
const { rooms } = state;
const { send, stepMsForPlayer, playerSpeedPxPerMs, speedMultFor, isSupercharged, isRobotBoltLocked, updateTemporaryBuffs } = util;
const { handleMessage, handleClose, removePlayer, cancelRoomRequests } = protocol;
const { createRoom, addHuman, addBot, broadcastRoom, kickAllSpectators } = roomsMod;
const { startMatch, startRound, abortToLobby } = lifecycle;
const { tickRoom } = tickMod;
const { snapshot, broadcastState } = snapshotMod;
const { placeBomb, placeNuke, nukeTargetCell, spawnBomb } = bombs;
const { applyShock, killByBolt, killCheck, processExplosions } = effectsMod;
// Regras de Raio/Supercharged do Robô: vivem no módulo do personagem e são
// reexportadas aqui só para manter a API interna de testes (server.js).
const {
  applySupercharged, endSupercharged, cutSupercharged, nukeHitSupercharged,
} = require('./src/server/characters/abilities/robo.js');
const { useAbility, isThrowableBomb, nearestThrowableBomb, dropHeldBomb, throwLineCells, resolveThrowTarget, confirmThrow } = abilities;
const { updateFlyingBombs, sweepLancadorState } = abilities;
const {
  nukeBlastCellsAt, nukeRadiusFor, bombCenter, NUKE_RADIUS, NUKE_RADIUS_STEP, NUKE_RADIUS_MAX, NUKE_HOLD_MS,
  NUKE_TARGET_MAX_DIST,
} = nuke;
const { cleanChar, CHARS } = characters;
const { botTraits, BOT_PRECISION_DEFAULTS, BOT_PRECISION_OVERRIDE, cleanBotLevel, BOT_LEVELS } = botTraitsMod;
const { makeBotAi, resetBotAi } = botAi;
const {
  dangerMap, canBombSafely, botEscapeDir, botNavigate, botWantsBomb, botFleePath, botNavigatePath, botWanderPath,
  botReachPath, botEscapeInfo,
} = botDanger;
const { botThink, updateBotContinuous } = botThinkMod;
const { botChooseNuke, botNukeEval } = botNuke;
const { blinkBest: botBlinkBest } = require('./src/server/characters/strategies/maga.js');
const {
  botNevePushPlan, botNeveFreeze, botNeveRunPlan, botNeveKillPlans, botNevePressPlans, botNevePushEscapePlans,
  botNeveEscapePush, botNeveFindSave, botSimBombs,
} = botNeve;
const { botLancadorThrowPlan, botUpdateThrowAim } = botLancador;
const { projectedBoundsAt, boltAreaForStrike, addBoltDanger, botBoltSeekTarget } = botDanger;
const { updateArenaEvents, arenaEventInfo, peekNextShrink } = arenaBridge;
const { canPlantBomb, tryPushFrozenBomb, updateMovement } = movement;

const wss = new WebSocketServer({ server, maxPayload: 4096 });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.roomCode = null;
  ws.pid = null;
  ws.role = null;
  ws.pendingReq = null;
  ws.pendingRoom = null;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data) => {
    if (!data || data.length > 4096) return;
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch (_) {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    try {
      handleMessage(ws, msg, Date.now());
    } catch (err) {
      console.error('Erro ao processar mensagem:', err);
    }
  });
  ws.on('close', () => handleClose(ws));
  ws.on('error', () => { /* o evento close cuida da limpeza */ });
});

// ---------------------------------------------------------------------------
// Temporizadores
// ---------------------------------------------------------------------------
// Quando o módulo é importado por ferramentas de desenvolvimento (ex.:
// scripts/botlab.js) ou testes, nada é agendado nem escutado: o jogo só sobe
// com `node server.js` (require.main === module). Os timers ficam dentro do
// bloco abaixo para o servidor oficial funcionar exatamente igual.
let startServer = null;
if (require.main === module) {
// Loop principal do jogo (20 Hz)
setInterval(() => {
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    if (room.phase === 'lobby') continue;
    try {
      tickRoom(room, now);
    } catch (err) {
      console.error('Erro no tick da sala', room.code, err);
    }
  }
}, TICK_MS);

// Limpeza: remove quem caiu há muito tempo, garante host válido, apaga salas vazias
setInterval(() => {
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    let changed = false;
    for (const [id, req] of [...room.joinRequests]) {
      if (now - req.createdAt > REQUEST_TTL_MS) {
        room.joinRequests.delete(id);
        if (req.ws) {
          if (req.ws.pendingReq === id) {
            req.ws.pendingReq = null;
            req.ws.pendingRoom = null;
          }
          send(req.ws, { t: 'error', code: 'REQUEST_TIMEOUT', msg: 'O anfitrião não respondeu ao pedido de entrada.' });
        }
        changed = true;
      }
    }
    for (const p of [...room.players.values()]) {
      if (p.isBot) continue;
      if (!p.connected && p.dcAt && now - p.dcAt > GRACE_MS) {
        room.players.delete(p.id);
        changed = true;
      }
    }
    const humans = [...room.players.values()].filter((p) => !p.isBot);
    if (humans.length === 0 || room.players.size === 0) {
      rooms.delete(room.code);
      kickAllSpectators(room, 'ROOM_CLOSED', 'A sala foi encerrada.');
      cancelRoomRequests(room, { t: 'error', code: 'ROOM_CLOSED', msg: 'A sala foi encerrada.' });
      continue;
    }
    if (!room.hostId || !room.players.has(room.hostId) || room.players.get(room.hostId).isBot) {
      const nextHost = humans.find((p) => p.connected) || humans[0];
      if (room.hostId !== nextHost.id) {
        room.hostId = nextHost.id;
        changed = true;
      }
    }
    if (changed) {
      if (room.phase !== 'lobby' && room.players.size < 2) abortToLobby(room);
      else broadcastRoom(room);
    }
  }
}, 5000);

// Heartbeat dos sockets
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      try { ws.terminate(); } catch (_) { /* ignora */ }
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch (_) { /* ignora */ }
  }
}, 30000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Bombarena rodando em http://localhost:${PORT}`);
});
}

// API interna exportada para testes/ferramentas de desenvolvimento
// (scripts/botlab.js). O jogo oficial não usa estes exports: `node server.js`
// executa o mesmo fluxo de antes.
module.exports = {
  server,
  wss,
  rooms,
  createRoom,
  addHuman,
  addBot,
  removePlayer,
  startMatch,
  startRound,
  abortToLobby,
  tickRoom,
  snapshot,
  broadcastState,
  handleMessage,
  placeBomb,
  placeNuke,
  nukeTargetCell,
  spawnBomb,
  useAbility,
  isThrowableBomb,
  nearestThrowableBomb,
  dropHeldBomb,
  throwLineCells,
  resolveThrowTarget,
  confirmThrow,
  updateFlyingBombs,
  sweepLancadorState,
  botLancadorThrowPlan,
  botUpdateThrowAim,
  canPlantBomb,
  tryPushFrozenBomb,
  updateArenaEvents,
  arenaEventInfo,
  peekNextShrink,
  createRoundEvents: arenaBridge.arenaEvents.createRoundEvents,
  dangerMap,
  canBombSafely,
  botEscapeDir,
  botNavigate,
  botWantsBomb,
  botFleePath,
  botNavigatePath,
  botWanderPath,
  botReachPath,
  botThink,
  botEscapeInfo,
  botNevePushPlan,
  botNeveFreeze,
  botNeveRunPlan,
  botNeveKillPlans,
  botNevePressPlans,
  botNevePushEscapePlans,
  botNeveEscapePush,
  botNeveFindSave,
  botSimBombs,
  botTraits,
  BOT_PRECISION_DEFAULTS,
  BOT_PRECISION_OVERRIDE,
  botBlinkBest,
  botChooseNuke,
  botNukeEval,
  nukeBlastCellsAt,
  nukeRadiusFor,
  bombCenter,
  makeBotAi,
  resetBotAi,
  updateBotContinuous,
  updateMovement,
  cleanChar,
  cleanBotLevel,
  CHARS,
  BOT_LEVELS,
  COLS,
  ROWS,
  TILE,
  T_EMPTY,
  T_WALL,
  T_BRICK,
  NUKE_RADIUS,
  NUKE_RADIUS_STEP,
  NUKE_RADIUS_MAX,
  NUKE_HOLD_MS,
  NUKE_TARGET_MAX_DIST,
  FUSE_MS,
  FLAME_MS,
  TICK_MS,
  STEP_BASE,
  ROUND_DELAY_MS,
  MATCH_TARGET,
  getFuseMs,
  setFuseMs,
  stepMsForPlayer,
  playerSpeedPxPerMs,
  speedMultFor,
  isSupercharged,
  isRobotBoltLocked,
  updateTemporaryBuffs,
  applyShock,
  applySupercharged,
  endSupercharged,
  cutSupercharged,
  nukeHitSupercharged,
  killByBolt,
  killCheck,
  processExplosions,
  projectedBoundsAt,
  boltAreaForStrike,
  addBoltDanger,
  botBoltSeekTarget,
};
