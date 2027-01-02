'use strict';

const { BRICK_CHANCE, COLS, MOVE_ALLOW_MS, ROWS, SPAWNS, STEP_BASE, THIEF_TEST_AT_MS, THIEF_TEST_BUTTERFLY, THIEF_TEST_VISIT_AT_MS, THIEF_TEST_VISIT_MS, TILE, T_BRICK, T_EMPTY, T_WALL } = require('./config.js');
const { speedPxPerMs, stepMsForPlayer } = require('./util.js');
const { arenaEvents } = require('./arena-bridge.js');
const { broadcastRoom, kickAllSpectators } = require('./rooms.js');
const { cancelAllSwaps } = require('./lobby.js');
const { broadcastState } = require('./snapshot.js');
const { resetBotAi } = require('./bots/ai.js');
const { rules: RULES, maps: MAP_REGISTRY } = require('../../shared');


// ---------------------------------------------------------------------------
// Mapa e início de partida/rodada
// ---------------------------------------------------------------------------
function generateMap() {
  const map = Array.from({ length: ROWS }, () => new Array(COLS).fill(T_EMPTY));
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1) map[y][x] = T_WALL;
      else if (x % 2 === 0 && y % 2 === 0) map[y][x] = T_WALL;
      else map[y][x] = Math.random() < BRICK_CHANCE ? T_BRICK : T_EMPTY;
    }
  }
  // limpa o “L” de cada spawn (casa + duas saídas)
  for (const sp of SPAWNS) {
    const ox = sp.x === 1 ? 1 : -1;
    const oy = sp.y === 1 ? 1 : -1;
    map[sp.y][sp.x] = T_EMPTY;
    map[sp.y][sp.x + ox] = T_EMPTY;
    map[sp.y + oy][sp.x] = T_EMPTY;
  }
  return map;
}

function startMatch(room, now) {
  cancelAllSwaps(room, true);
  for (const p of room.players.values()) p.score = 0;
  room.round = 0;
  room.championId = null;
  startRound(room, typeof now === 'number' && Number.isFinite(now) ? now : Date.now());
}

// Saca a próxima borboleta (índice 0..4) do saco embaralhado da sala:
// enquanto o saco tem índices, nenhum se repete na sala (as 5 se revezam em
// até 5 rodadas) e um saco novo nunca começa pelo último sorteado. O RNG é
// semeado por sala + início da rodada (determinístico para a mesma sala e
// horário; não consome Math.random das tentativas de roubo). Assinatura
// legada preservada por compatibilidade: function drawRoomThiefButterfly(room, now)
// — sem `exclude` o saque é exatamente o de antes; com `exclude` (Set de
// índices já usados na rodada) escolhe um índice distinto para os slots extras.
function drawRoomThiefButterfly(room, now, exclude) {
  const n = RULES.THIEF_BUTTERFLIES;
  const used = exclude && typeof exclude.has === 'function' ? exclude : null;
  if (!Array.isArray(room.thiefBag)) room.thiefBag = [];
  if (!room.thiefBag.length) {
    const seedRng = typeof RULES.mulberry32 === 'function'
      ? RULES.mulberry32(RULES.hashSeed(String(room.code || '') + ':' + Math.round(Number(now) || 0)))
      : Math.random;
    room.thiefBag = typeof RULES.thiefButterflyBag === 'function'
      ? RULES.thiefButterflyBag(seedRng, Number.isInteger(room.thiefLastIdx) ? room.thiefLastIdx : -1)
      : Array.from({ length: n }, (_, i) => i);
  }
  if (!used) {
    const idx = room.thiefBag.shift();
    if (!Number.isInteger(idx) || idx < 0 || idx >= n) return 0;
    room.thiefLastIdx = idx;
    return idx;
  }
  // Slots extras da rodada: saca o próximo índice do saco que ainda não foi
  // usado nesta rodada; os excluídos encontrados voltam para o fim do saco
  // (rotação determinística, sem laço infinito). Se o saco só tiver índices
  // já usados, cai no menor índice livre (fallback determinístico).
  const skipped = [];
  let picked = null;
  while (room.thiefBag.length) {
    const idx = room.thiefBag.shift();
    if (!Number.isInteger(idx) || idx < 0 || idx >= n) continue;
    if (!used.has(idx)) { picked = idx; break; }
    skipped.push(idx);
  }
  for (let i = 0; i < skipped.length; i++) room.thiefBag.push(skipped[i]);
  if (picked == null) {
    for (let i = 0; i < n; i++) if (!used.has(i)) { picked = i; break; }
  }
  if (picked == null) picked = 0;
  room.thiefLastIdx = picked;
  return picked;
}

function startRound(room, now) {
  room.round += 1;
  room.phase = 'playing';
  room.map = generateMap();
  room.bombs = [];
  room.projectiles = [];
  room.flames = [];
  room.powerups = [];
  room.fx = [];
  room.winnerId = null;
  room.lastRoundReason = null;
  room.nextRoundAt = null;
  room.lastTick = now;
  room._lastEndBroadcast = 0;
  const sched = RULES.buildRoundSchedule(room.settings.timeLimitSec * 1000);
  // Anéis (fechamento) + eventos especiais declarados pelo mapa (lista de
  // shared/maps.js: 'voltaic-gem' na Arena Voltaica; 'meadow-gust' +
  // 'borboleta-ladra' juntos em Campos Gramados); mapas sem evento
  // (eventsFor → []) jogam só com os anéis. O número de jogadores da sala
  // escala as tentativas/lanes da Borboleta Ladra (espectadores não contam).
  const playerCount = room.players.size;
  // (legado: createRoundEvents(sched, now, MAP_REGISTRY.eventsFor(room.settings.mapId)))
  room.events = arenaEvents.createRoundEvents(sched, now, MAP_REGISTRY.eventsFor(room.settings.mapId), undefined, undefined, playerCount, room.settings.difficulty);
  // Overrides de teste da Borboleta Ladra (envs ARENA_THIEF_*; ver topo).
  if (room.events && room.events.thief) {
    // Sem override, o índice sorteado por buildThiefSchedule é substituído
    // pelo saque do saco embaralhado da sala (variedade visível: âmbar, azul,
    // lilás e pêssego se revezam como ladra).
    room.events.thief.idx = THIEF_TEST_BUTTERFLY != null
      ? THIEF_TEST_BUTTERFLY
      : drawRoomThiefButterfly(room, now);
    // Slots extras (rodadas com 2+ jogadores): cada borboleta recebe um
    // índice distinto dos já usados nesta rodada.
    const usedThiefIdx = new Set([room.events.thief.idx]);
    const thiefSlots = Array.isArray(room.events.thieves) ? room.events.thieves : [room.events.thief];
    for (let i = 1; i < thiefSlots.length; i++) {
      const slot = thiefSlots[i];
      if (!slot || slot === room.events.thief) continue;
      slot.idx = drawRoomThiefButterfly(room, now, usedThiefIdx);
      usedThiefIdx.add(slot.idx);
    }
    if (THIEF_TEST_AT_MS.length) room.events.thiefPlan = THIEF_TEST_AT_MS.map((at) => ({ at }));
    if (THIEF_TEST_VISIT_AT_MS.length) {
      room.events.thiefVisits = THIEF_TEST_VISIT_AT_MS.map((at) => ({ at, ms: THIEF_TEST_VISIT_MS }));
      room.events.thiefVisitIdx = 0;
    }
  }

  for (const p of room.players.values()) {
    const sp = SPAWNS[p.slot];
    p.inRound = true;
    p.waiting = false;
    p.alive = true;
    p.cx = sp.x;
    p.cy = sp.y;
    p.nx = sp.x;
    p.ny = sp.y;
    p.prog = 0;
    p.stepMs = STEP_BASE;
    p.x = (sp.x + 0.5) * TILE;
    p.y = (sp.y + 0.5) * TILE;
    p.lastMoveAt = now;
    p.moveTokens = speedPxPerMs(0) * MOVE_ALLOW_MS + 2;
    p.moveTokenAt = now;
    p.dir = 0;
    p.inputDir = 0;
    p.moveSeq = 0;
    p.tapDir = 0;
    p.tapUntil = 0;
    p.bombPressed = false;
    p.bombsMax = 1;
    p.extraBombs = 0;
    p.nuke = 0;
    p.activeBombs = 0;
    p.activeDefault = 0;
    p.range = 1;
    p.rangeUntil = 0;
    p.speed = 0;
    p.speedUntil = 0;
    p.stepMs = stepMsForPlayer(p);
    p.shieldUntil = 0;
    p.shieldUsed = false;
    p.shieldGraceBoom = 0;
    p.shieldGraceUntil = 0;
    p.frozenBombId = 0;
    p.aimBombId = 0;
    p.plantLockUntil = 0;
    p.teleportSeq = 0;
    p.abilityReadyAt = 0;
    p.pushReadyAt = 0;
    p.superchargedUntil = 0;
    p.superchargedTotal = 0;
    p.superchargedAt = 0;
    p.superchargedPotency = 0;
    p.boltCdUntil = 0;
    p.superCutBooms = null;
    p.stunUntil = 0;
    p.shockUntil = 0;
    p.shockSlow = 0;
    p.dazeUntil = 0;
    p.dazeSlow = 0;
    if (p.ai) resetBotAi(p, now);
  }

  room.fx.push({ k: 'roundStart', round: room.round });
  broadcastRoom(room);
  broadcastState(room, now);
}

function abortToLobby(room) {
  room.phase = 'lobby';
  room.map = null;
  room.bombs = [];
  room.projectiles = [];
  room.flames = [];
  room.powerups = [];
  room.fx = [];
  room.round = 0;
  room.winnerId = null;
  room.championId = null;
  room.nextRoundAt = null;
  room.events = null;
  kickAllSpectators(room, 'TO_LOBBY', 'A partida terminou e a sala voltou para a espera.');
  for (const p of room.players.values()) {
    p.inRound = false;
    p.waiting = false;
    p.alive = false;
    p.activeBombs = 0;
    p.activeDefault = 0;
    p.extraBombs = 0;
    p.nuke = 0;
    p.range = 1;
    p.rangeUntil = 0;
    p.speed = 0;
    p.speedUntil = 0;
    p.stepMs = stepMsForPlayer(p);
    p.shieldUntil = 0;
    p.shieldUsed = false;
    p.shieldGraceBoom = 0;
    p.shieldGraceUntil = 0;
    p.frozenBombId = 0;
    p.aimBombId = 0;
    p.plantLockUntil = 0;
    p.teleportSeq = 0;
    p.abilityReadyAt = 0;
    p.pushReadyAt = 0;
    p.inputDir = 0;
    p.moveSeq = 0;
    p.tapDir = 0;
    p.tapUntil = 0;
    p.bombPressed = false;
    p.superchargedUntil = 0;
    p.superchargedTotal = 0;
    p.superchargedAt = 0;
    p.superchargedPotency = 0;
    p.boltCdUntil = 0;
    p.superCutBooms = null;
    p.stunUntil = 0;
    p.shockUntil = 0;
    p.shockSlow = 0;
    p.dazeUntil = 0;
    p.dazeSlow = 0;
  }
  broadcastRoom(room);
}

module.exports = {
  generateMap,
  startMatch,
  drawRoomThiefButterfly,
  startRound,
  abortToLobby,
};
