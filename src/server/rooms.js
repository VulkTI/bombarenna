'use strict';

const { BOT_NAMES, MATCH_TARGET, MAX_PLAYERS, SPAWNS, STEP_BASE, TILE } = require('./config.js');
const { cleanChar, randomChar } = require('./characters.js');
const { rooms, seq } = require('./state.js');
const { cleanName, makeSettings, send, shuffle, sortedPlayers } = require('./util.js');
const { cleanBotLevel } = require('./bots/traits.js');
const { sendStateTo } = require('./snapshot.js');
const { makeBotAi } = require('./bots/ai.js');


// ---------------------------------------------------------------------------
// Salas e jogadores
// ---------------------------------------------------------------------------
function createRoom(code, rawSettings) {
  const room = {
    code,
    players: new Map(),
    spectators: new Map(),
    joinRequests: new Map(),
    swapRequests: new Map(),
    settings: makeSettings(rawSettings),
    hostId: null,
    phase: 'lobby', // lobby | playing | roundEnd | matchEnd
    map: null,
    bombs: [],
    projectiles: [],
    flames: [],
    powerups: [],
    fx: [],
    round: 0,
    winnerId: null,
    championId: null,
    lastRoundReason: null,
    nextRoundAt: null,
    lastTick: 0,
    events: null,
    // Saco embaralhado das borboletas da Borboleta Ladra (0..4): sobrevive
    // entre rodadas da sala para revezar quem é a ladra sem repetir a
    // anterior; recriado quando esvazia.
    thiefBag: [],
    thiefLastIdx: -1,
    createdAt: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

// Resumo das salas para o menu "Entrar em sala" e para a seção "Ao vivo".
// Salas com visibilidade 'code' nunca aparecem aqui. Ordem: públicas com vaga
// (ordem aleatória a cada consulta) → públicas cheias → públicas bloqueadas →
// privadas. "live" traz as partidas públicas que qualquer um pode assistir.
function roomsApiPayload() {
  const now = Date.now();
  const open = [];
  const full = [];
  const blocked = [];
  const priv = [];
  const live = [];
  for (const room of rooms.values()) {
    if (room.settings.visibility === 'code') continue;
    const players = room.players.size;
    const inGame = room.phase !== 'lobby';
    const host = room.hostId ? room.players.get(room.hostId) : null;
    const item = {
      code: room.code,
      visibility: room.settings.visibility,
      phase: room.phase,
      inGame,
      players,
      max: MAX_PLAYERS,
      full: players >= MAX_PLAYERS,
      allowJoin: room.settings.allowJoin,
      allowSpectators: room.settings.allowSpectators,
      hostName: host ? host.name : '',
      spectators: room.spectators.size,
      round: room.round,
      target: MATCH_TARGET,
      mapId: room.settings.mapId,
      timeLimitSec: room.settings.timeLimitSec,
      difficulty: room.settings.difficulty,
      createdAt: room.createdAt,
    };
    if (room.settings.visibility === 'public') {
      if (!room.settings.allowJoin) blocked.push(item);
      else if (item.full) full.push(item);
      else open.push(item);
      if (room.settings.allowSpectators && (room.phase === 'playing' || room.phase === 'roundEnd')) {
        const alive = [...room.players.values()].filter((p) => p.inRound && p.alive).length;
        live.push({
          code: room.code,
          phase: room.phase,
          round: room.round,
          target: MATCH_TARGET,
          alive,
          players,
          max: MAX_PLAYERS,
          spectators: room.spectators.size,
          hostName: item.hostName,
          mapId: room.settings.mapId,
          timeLimitSec: room.settings.timeLimitSec,
          createdAt: room.createdAt,
        });
      }
    } else if (room.settings.visibility === 'private') {
      priv.push(item);
    }
  }
  shuffle(open);
  shuffle(priv);
  live.sort((a, b) => b.players - a.players || b.spectators - a.spectators || a.createdAt - b.createdAt);
  return { ok: true, now, rooms: [...open, ...full, ...blocked, ...priv], live };
}

function freeSlot(room) {
  const used = new Set();
  for (const p of room.players.values()) used.add(p.slot);
  for (let s = 0; s < MAX_PLAYERS; s++) if (!used.has(s)) return s;
  return -1;
}

function makePlayer(room, { id, name, slot, isBot, ws, botLevel, char }) {
  const sp = SPAWNS[slot];
  const level = isBot ? cleanBotLevel(botLevel) : null;
  return {
    id,
    name,
    isBot,
    botLevel: level,
    char: isBot ? (char ? cleanChar(char) : randomChar()) : cleanChar(char),
    ws: ws || null,
    connected: true,
    dcAt: 0,
    slot,
    color: sp.color,
    score: 0,
    // estado dentro da rodada
    inRound: false,
    waiting: false,
    alive: false,
    cx: sp.x,
    cy: sp.y,
    nx: sp.x,
    ny: sp.y,
    prog: 0,
    stepMs: STEP_BASE,
    // posição contínua em pixels (centro do jogador) — usada pelos humanos
    x: (sp.x + 0.5) * TILE,
    y: (sp.y + 0.5) * TILE,
    lastMoveAt: 0,
    moveTokens: 0,
    moveTokenAt: 0,
    dir: 0,
    inputDir: 0, // usado pelos bots (IA)
    moveSeq: 0,  // último seq de 'move' processado (movimento do cliente)
    tapDir: 0,
    tapUntil: 0,
    bombPressed: false,
    // Bombas (v1.4.0): 1 bomba padrão que recarrega + bombas extras (+bomba)
    // que não recarregam e só são usadas enquanto a padrão está em recarga.
    bombsMax: 1,
    extraBombs: 0,
    nuke: 0,                  // v1.5: cargas de NUKE (substitui a bomba padrão)
    activeBombs: 0,
    activeDefault: 0,
    range: 1,
    rangeUntil: 0,
    speed: 0,
    speedUntil: 0,
    // Habilidades ativas / efeitos temporários
    shieldUntil: 0,
    shieldUsed: false,        // v1.4.1: o Campo de Força absorve só 1 explosão
    shieldGraceBoom: 0,       // id da explosão absorvida (chamas dela não ferem mais)
    shieldGraceUntil: 0,
    frozenBombId: 0,          // bomba congelada pelo Boneco de Neve (trava a recarga)
    // v1.9: Lançador — bomba segurada na mira (o CD da bomba cobre o arremesso)
    aimBombId: 0,
    // v1.9: Lançador — CD de plantar travado pelo arremesso: durante o voo
    // fica em 100% e, quando a bomba cai no chão, o CD normal anda até
    // `plantLockUntil` (pouso + FUSE_MS). Enquanto não zera, não planta nada.
    plantLockUntil: 0,
    teleportSeq: 0,           // v1.4.1: epoch de teleporte (reconciliação do cliente)
    abilityReadyAt: 0,
    pushReadyAt: 0,
    // v1.8: Raio da Arena Voltaica — Supercharged (Robô), Shock (não-Robôs) e
    // Atordoamento (Nuke em Robô Supercharged).
    superchargedUntil: 0,
    superchargedTotal: 0,
    superchargedAt: 0,
    superchargedPotency: 0,
    // v1.9: CD fixo do Robô para receber outro raio (ms absolutos).
    boltCdUntil: 0,
    // v1.8: Map boomId → instante até quando as chamas de uma explosão já
    // absorvida pelo Supercharged (corte/Nuke) não ferem mais; sobrevive ao
    // fim do efeito para o Robô não morrer queimado pela explosão que negou.
    superCutBooms: null,
    stunUntil: 0,
    shockUntil: 0,
    shockSlow: 0,
    dazeUntil: 0,
    dazeSlow: 0,
    ai: isBot ? makeBotAi(level) : null,
  };
}

function addHuman(room, pid, name, ws, char) {
  const slot = freeSlot(room);
  if (slot === -1) return null;
  const p = makePlayer(room, { id: pid, name, slot, isBot: false, ws, char });
  room.players.set(pid, p);
  if (!room.hostId) room.hostId = pid;
  return p;
}

function addBot(room, opts) {
  const o = opts || {};
  let slot = Number.isInteger(o.slot) && o.slot >= 0 && o.slot < MAX_PLAYERS ? o.slot : freeSlot(room);
  if (slot !== -1 && [...room.players.values()].some((p) => p.slot === slot)) slot = freeSlot(room);
  if (slot === -1) return null;
  let base = BOT_NAMES[0];
  for (const n of BOT_NAMES) {
    if (![...room.players.values()].some((p) => p.name === 'Bot ' + n)) {
      base = n;
      break;
    }
  }
  const level = cleanBotLevel(o.level || o.difficulty);
  const id = 'bot-' + (++seq.bot);
  const p = makePlayer(room, { id, name: 'Bot ' + base, slot, isBot: true, ws: null, botLevel: level, char: o.char });
  p.connected = true;
  room.players.set(id, p);
  return p;
}

function requestsList(room) {
  return [...room.joinRequests.values()].map((r) => ({ id: r.id, pid: r.pid, name: r.name, as: r.as, at: r.createdAt }));
}

function roomInfo(room, opts) {
  const info = {
    code: room.code,
    phase: room.phase,
    hostId: room.hostId,
    target: MATCH_TARGET,
    settings: { ...room.settings },
    spectators: room.spectators.size,
    players: sortedPlayers(room).map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      slot: p.slot,
      isBot: p.isBot,
      botLevel: p.isBot ? p.botLevel : undefined,
      char: p.char,
      connected: p.connected,
      score: p.score,
    })),
  };
  if (opts && opts.forHost) info.requests = requestsList(room);
  return info;
}

function broadcastRoom(room) {
  if (!rooms.has(room.code)) return;
  const base = { t: 'room', ...roomInfo(room) };
  const baseStr = JSON.stringify(base);
  let hostStr = null;
  if (room.joinRequests.size) {
    const host = room.hostId ? room.players.get(room.hostId) : null;
    if (host) hostStr = JSON.stringify({ ...base, requests: requestsList(room) });
  }
  // O anfitrião sempre recebe a lista de pedidos (vazia quando não há nenhum),
  // para o painel de aprovação sumir assim que o último pedido é resolvido.
  const hostId = room.hostId;
  for (const p of room.players.values()) {
    if (p.isBot || !p.ws || p.ws.readyState !== 1) continue;
    let data = baseStr;
    if (p.id === hostId) data = hostStr || JSON.stringify({ ...base, requests: [] });
    try { p.ws.send(data); } catch (_) { /* ignora */ }
  }
  for (const sp of room.spectators.values()) {
    if (sp.ws && sp.ws.readyState === 1) {
      try { sp.ws.send(baseStr); } catch (_) { /* ignora */ }
    }
  }
}

// Espectadores: assistem à partida sem ocupar vaga nem poder agir.
function canWatchDirect(room) {
  return !!room.settings.allowSpectators && room.phase !== 'lobby' && room.settings.visibility !== 'private';
}

function addSpectator(room, ws, name) {
  const id = 'spec-' + (++seq.spec);
  const sp = { id, name: cleanName(name), ws, joinedAt: Date.now() };
  ws.role = 'spectator';
  ws.roomCode = room.code;
  ws.pid = null;
  ws.pendingPid = null;
  ws.pendingReq = null;
  ws.pendingRoom = null;
  room.spectators.set(ws, sp);
  send(ws, { t: 'spectating', you: { id, spectator: true }, ...roomInfo(room) });
  if (room.map) sendStateTo(ws, room, Date.now());
  broadcastRoom(room);
  return sp;
}

function detachSpectator(ws) {
  if (ws.roomCode) {
    const room = rooms.get(ws.roomCode);
    if (room) room.spectators.delete(ws);
  }
  if (ws.role === 'spectator') ws.role = null;
  ws.roomCode = null;
}

function kickAllSpectators(room, code, msg) {
  const list = [...room.spectators.keys()];
  room.spectators.clear();
  for (const ws of list) {
    if (ws.roomCode === room.code) ws.roomCode = null;
    if (ws.role === 'spectator') ws.role = null;
    send(ws, { t: 'kicked', code, msg });
    try { ws.close(4002, 'Transmissão encerrada'); } catch (_) { /* ignora */ }
  }
}

module.exports = {
  createRoom,
  roomsApiPayload,
  freeSlot,
  makePlayer,
  addHuman,
  addBot,
  requestsList,
  roomInfo,
  broadcastRoom,
  canWatchDirect,
  addSpectator,
  detachSpectator,
  kickAllSpectators,
};
