'use strict';

/*
 * BOMBARENA — servidor autoritativo (Node + ws)
 * Salas em memória, rodadas estilo Bomberman para 2–4 jogadores (humanos e bots).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const APP_VERSION = require('./package.json').version;

// ---------------------------------------------------------------------------
// Constantes do jogo
// ---------------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
const COLS = 15;
const ROWS = 13;
const T_EMPTY = 0;
const T_WALL = 1;
const T_BRICK = 2;

const FUSE_MS = 2200;            // tempo até a bomba explodir
const FLAME_MS = 480;            // duração das chamas
const ROUND_DELAY_MS = 5200;     // intervalo entre rodadas
const MATCH_TARGET = 3;          // vitórias para vencer a partida
const TICK_MS = 50;              // 20 ticks por segundo
const GRACE_MS = 25000;          // tempo para reconectar após cair
const MAX_PLAYERS = 4;

const STEP_BASE = 145;           // ms por casa no nível de velocidade 0
const STEP_FACTOR = 0.86;        // redução por nível de velocidade
const MAX_SPEED = 4;
const MAX_RANGE = 6;
const MAX_BOMBS = 6;
const POWERUP_CHANCE = 0.36;

function envNumber(name, def) {
  const raw = process.env[name];
  if (raw == null || raw === '') return def;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : def;
}

const BRICK_CHANCE = Math.min(1, envNumber('ARENA_BRICK_CHANCE', 0.72));

// Eventos da arena por rodada: paredes fixas começam a sumir e, se a rodada
// demorar, a área jogável fecha em anéis até sobrar um quadrado central 5x5.
const WALL_OPEN_START_MS = envNumber('ARENA_WALL_START_MS', 30000);
const WALL_OPEN_EVERY_MS = envNumber('ARENA_WALL_EVERY_MS', 2500);
const SHRINK_START_MS = envNumber('ARENA_SHRINK_START_MS', 60000);
const SHRINK_STEP_MS = envNumber('ARENA_SHRINK_STEP_MS', 1600);
const SHRINK_W = 5;
const SHRINK_H = 5;
const SHRINK_BOUNDS = {
  l: Math.floor((COLS - SHRINK_W) / 2),
  r: Math.floor((COLS - SHRINK_W) / 2) + SHRINK_W - 1,
  t: Math.floor((ROWS - SHRINK_H) / 2),
  b: Math.floor((ROWS - SHRINK_H) / 2) + SHRINK_H - 1,
};

// Ordem dos slots: 0=sup. esquerdo, 1=inf. direito (diagonal com 2 jogadores),
// 2=sup. direito, 3=inf. esquerdo.
const SPAWNS = [
  { x: 1, y: 1, color: '#ff5d6c' },
  { x: 13, y: 11, color: '#4aa8ff' },
  { x: 13, y: 1, color: '#ffd23f' },
  { x: 1, y: 11, color: '#4ee07a' },
];

const BOT_NAMES = ['Bit', 'Byte', 'Bug', 'Buzz'];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NAME_MAX = 14;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const rooms = new Map();
let botSeq = 0;

function stepMsFor(speed) {
  return Math.round(STEP_BASE * Math.pow(STEP_FACTOR, speed));
}

function dirDelta(d) {
  switch (d) {
    case 1: return [0, -1];
    case 2: return [0, 1];
    case 3: return [-1, 0];
    case 4: return [1, 0];
    default: return [0, 0];
  }
}

function isMoving(p) {
  return p.nx !== p.cx || p.ny !== p.cy;
}

function key(x, y) {
  return x + ',' + y;
}

function cleanName(raw) {
  let s = typeof raw === 'string' ? raw : '';
  s = s.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, NAME_MAX);
  return s || 'Jogador';
}

function cleanPid(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return /^[A-Za-z0-9_-]{6,48}$/.test(s) ? s : null;
}

function newPid() {
  return 'p' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 8);
}

function makeCode() {
  for (let attempt = 0; attempt < 500; attempt++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
  return 'S' + Math.floor(100 + Math.random() * 900);
}

function send(ws, obj) {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(obj));
  } catch (_) {
    /* ignora sockets quebrados */
  }
}

// ---------------------------------------------------------------------------
// HTTP: arquivos estáticos + healthcheck
// ---------------------------------------------------------------------------
const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  if (url.pathname === '/healthz') {
    let players = 0;
    for (const r of rooms.values()) players += r.players.size;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      ok: true,
      rooms: rooms.size,
      players,
      version: APP_VERSION,
      // Ajuda a confirmar qual commit está publicado no Render (env automática RENDER_GIT_COMMIT).
      commit: process.env.RENDER_GIT_COMMIT || null,
      clientMove: true,
    }));
    return;
  }

  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch (_) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  if (rel === '/') rel = '/index.html';

  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Não encontrado');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

// ---------------------------------------------------------------------------
// Salas e jogadores
// ---------------------------------------------------------------------------
function createRoom(code) {
  const room = {
    code,
    players: new Map(),
    hostId: null,
    phase: 'lobby', // lobby | playing | roundEnd | matchEnd
    map: null,
    bombs: [],
    flames: [],
    powerups: [],
    fx: [],
    round: 0,
    winnerId: null,
    championId: null,
    nextRoundAt: null,
    lastTick: 0,
    events: null,
    createdAt: Date.now(),
  };
  rooms.set(code, room);
  return room;
}

function freeSlot(room) {
  const used = new Set();
  for (const p of room.players.values()) used.add(p.slot);
  for (let s = 0; s < MAX_PLAYERS; s++) if (!used.has(s)) return s;
  return -1;
}

function makePlayer(room, { id, name, slot, isBot, ws }) {
  const sp = SPAWNS[slot];
  return {
    id,
    name,
    isBot,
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
    dir: 0,
    inputDir: 0, // usado pelos bots (IA)
    moveSeq: 0,  // último seq de 'move' processado (movimento do cliente)
    tapDir: 0,
    tapUntil: 0,
    bombPressed: false,
    bombsMax: 1,
    activeBombs: 0,
    range: 1,
    speed: 0,
    ai: isBot ? { bombCooldown: 0 } : null,
  };
}

function addHuman(room, pid, name, ws) {
  const slot = freeSlot(room);
  if (slot === -1) return null;
  const p = makePlayer(room, { id: pid, name, slot, isBot: false, ws });
  room.players.set(pid, p);
  if (!room.hostId) room.hostId = pid;
  return p;
}

function addBot(room) {
  const slot = freeSlot(room);
  if (slot === -1) return null;
  let base = BOT_NAMES[0];
  for (const n of BOT_NAMES) {
    if (![...room.players.values()].some((p) => p.name === 'Bot ' + n)) {
      base = n;
      break;
    }
  }
  const id = 'bot-' + (++botSeq);
  const p = makePlayer(room, { id, name: 'Bot ' + base, slot, isBot: true, ws: null });
  p.connected = true;
  room.players.set(id, p);
  return p;
}

function sortedPlayers(room) {
  return [...room.players.values()].sort((a, b) => a.slot - b.slot);
}

function roomInfo(room) {
  return {
    code: room.code,
    phase: room.phase,
    hostId: room.hostId,
    target: MATCH_TARGET,
    players: sortedPlayers(room).map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      slot: p.slot,
      isBot: p.isBot,
      connected: p.connected,
      score: p.score,
    })),
  };
}

function broadcastRoom(room) {
  const data = JSON.stringify({ t: 'room', ...roomInfo(room) });
  for (const p of room.players.values()) {
    if (!p.isBot && p.ws && p.ws.readyState === 1) {
      try { p.ws.send(data); } catch (_) { /* ignora */ }
    }
  }
}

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

function startMatch(room) {
  for (const p of room.players.values()) p.score = 0;
  room.round = 0;
  room.championId = null;
  startRound(room, Date.now());
}

function startRound(room, now) {
  room.round += 1;
  room.phase = 'playing';
  room.map = generateMap();
  room.bombs = [];
  room.flames = [];
  room.powerups = [];
  room.fx = [];
  room.winnerId = null;
  room.nextRoundAt = null;
  room.lastTick = now;
  room._lastEndBroadcast = 0;
  room.events = {
    nextWallAt: now + WALL_OPEN_START_MS,
    nextShrinkAt: now + SHRINK_START_MS,
    shrinking: false,
    shrinkDone: false,
    wallsOpened: 0,
    side: 0,
    bounds: { l: 1, r: COLS - 2, t: 1, b: ROWS - 2 },
  };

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
    p.dir = 0;
    p.inputDir = 0;
    p.moveSeq = 0;
    p.tapDir = 0;
    p.tapUntil = 0;
    p.bombPressed = false;
    p.bombsMax = 1;
    p.activeBombs = 0;
    p.range = 1;
    p.speed = 0;
    if (p.ai) p.ai.bombCooldown = now + 350 + Math.random() * 500;
  }

  room.fx.push({ k: 'roundStart', round: room.round });
  broadcastRoom(room);
  broadcastState(room, now);
}

function abortToLobby(room) {
  room.phase = 'lobby';
  room.map = null;
  room.bombs = [];
  room.flames = [];
  room.powerups = [];
  room.fx = [];
  room.round = 0;
  room.winnerId = null;
  room.championId = null;
  room.nextRoundAt = null;
  room.events = null;
  for (const p of room.players.values()) {
    p.inRound = false;
    p.waiting = false;
    p.alive = false;
    p.activeBombs = 0;
    p.inputDir = 0;
    p.moveSeq = 0;
    p.tapDir = 0;
    p.tapUntil = 0;
    p.bombPressed = false;
  }
  broadcastRoom(room);
}

// ---------------------------------------------------------------------------
// Movimento
// ---------------------------------------------------------------------------
function canWalk(room, x, y) {
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
  if (room.map[y][x] !== T_EMPTY) return false;
  return !bombAt(room, x, y);
}

function stopPlayer(p) {
  p.nx = p.cx;
  p.ny = p.cy;
  p.prog = 0;
}

function tryStartMove(room, p, d) {
  if (!d) return false;
  const [dx, dy] = dirDelta(d);
  const tx = p.cx + dx;
  const ty = p.cy + dy;
  if (!canWalk(room, tx, ty)) return false;
  p.dir = d;
  p.nx = tx;
  p.ny = ty;
  p.prog = 0;
  p.stepMs = stepMsFor(p.speed);
  return true;
}

function onArrive(room, p, now) {
  const idx = room.powerups.findIndex((u) => u.x === p.cx && u.y === p.cy);
  if (idx === -1) return;
  const u = room.powerups[idx];
  room.powerups.splice(idx, 1);
  if (u.k === 'b') p.bombsMax = Math.min(MAX_BOMBS, p.bombsMax + 1);
  else if (u.k === 'f') p.range = Math.min(MAX_RANGE, p.range + 1);
  else if (u.k === 's') {
    p.speed = Math.min(MAX_SPEED, p.speed + 1);
    p.stepMs = stepMsFor(p.speed);
  }
  room.fx.push({ k: 'pickup', x: p.cx, y: p.cy, kind: u.k, id: p.id });
}

// Movimento autoritativo do cliente: o jogador local simula os passos (60 fps)
// e envia o estado (casa atual, casa alvo, progresso e direção). O servidor
// confere continuidade e regras (paredes, tijolos, bombas) antes de aplicar.
function applyClientMove(room, p, msg, now) {
  const seq = Number(msg.seq);
  if (!Number.isInteger(seq) || seq <= 0 || seq <= p.moveSeq) return false;
  p.moveSeq = seq;

  const cx = msg.cx, cy = msg.cy, nx = msg.nx, ny = msg.ny;
  if (![cx, cy, nx, ny].every(Number.isInteger)) return false;
  if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return false;
  if (room.map[cy][cx] !== T_EMPTY) return false;

  // Continuidade: precisa estar na casa atual do servidor ou ter chegado ao alvo anterior.
  const atCurrent = cx === p.cx && cy === p.cy;
  const atTarget = cx === p.nx && cy === p.ny;
  if (!atCurrent && !atTarget) return false;

  const dir = Number(msg.dir) | 0;
  const stationary = nx === cx && ny === cy;
  if (!stationary) {
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) return false;
    if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) return false;
    if (dir < 1 || dir > 4) return false;
    const [dx, dy] = dirDelta(dir);
    if (cx + dx !== nx || cy + dy !== ny) return false;
    if (room.map[ny][nx] !== T_EMPTY) return false;
    if (bombAt(room, nx, ny)) return false;
  }

  // Chegou a uma nova casa: coleta power-up e assume a posição informada.
  if (cx !== p.cx || cy !== p.cy) {
    p.cx = cx;
    p.cy = cy;
    p.nx = cx;
    p.ny = cy;
    p.prog = 0;
    onArrive(room, p, now);
  }

  p.stepMs = stepMsFor(p.speed);
  if (dir >= 1 && dir <= 4) p.dir = dir;
  if (stationary) {
    p.nx = cx;
    p.ny = cy;
    p.prog = 0;
  } else {
    p.nx = nx;
    p.ny = ny;
    const raw = Number(msg.prog);
    p.prog = Math.max(0, Math.min(p.stepMs - 1, Number.isFinite(raw) ? raw : 0));
  }
  return true;
}

// Direção efetiva do jogador: a tecla segurada ou, se foi um toque rápido que
// chegou e saiu antes do próximo tick, o passo garantido dentro da janela.
function movementDir(p, now) {
  if (p.inputDir) return p.inputDir;
  if (p.tapDir && now <= p.tapUntil) return p.tapDir;
  return 0;
}

function updateMovement(room, p, now, dt) {
  if (isMoving(p)) {
    p.prog += dt;
    if (p.prog >= p.stepMs) {
      const overflow = p.prog - p.stepMs;
      p.cx = p.nx;
      p.cy = p.ny;
      p.prog = 0;
      onArrive(room, p, now);
      if (p.isBot) botChoose(room, p, now);
      const d = movementDir(p, now);
      if (d && tryStartMove(room, p, d)) {
        p.prog = Math.max(0, Math.min(overflow, p.stepMs - 1));
        if (!p.inputDir) {
          p.tapDir = 0;
          p.tapUntil = 0;
        }
      } else {
        if (!p.inputDir) {
          p.tapDir = 0;
          p.tapUntil = 0;
        }
        stopPlayer(p);
      }
    }
  } else {
    if (p.isBot) botChoose(room, p, now);
    const d = movementDir(p, now);
    if (d && tryStartMove(room, p, d)) {
      if (!p.inputDir) {
        p.tapDir = 0;
        p.tapUntil = 0;
      }
    } else {
      if (!p.inputDir) {
        p.tapDir = 0;
        p.tapUntil = 0;
      }
      stopPlayer(p);
    }
  }
}

// ---------------------------------------------------------------------------
// Bombas, tijolos e explosões
// ---------------------------------------------------------------------------
function bombAt(room, x, y) {
  for (const b of room.bombs) if (b.x === x && b.y === y) return b;
  return null;
}

function nearestCell(p) {
  if (isMoving(p) && p.prog / p.stepMs > 0.5) return [p.nx, p.ny];
  return [p.cx, p.cy];
}

function placeBomb(room, p, now) {
  if (!p.alive || !p.inRound) return false;
  if (p.activeBombs >= p.bombsMax) return false;
  const [x, y] = nearestCell(p);
  if (room.map[y][x] !== T_EMPTY) return false;
  if (bombAt(room, x, y)) return false;
  room.bombs.push({
    x,
    y,
    ownerId: p.id,
    owner: p,
    range: p.range,
    placedAt: now,
    explodeAt: now + FUSE_MS,
    exploding: false,
    queued: false,
  });
  p.activeBombs += 1;
  room.fx.push({ k: 'drop', x, y, id: p.id });
  return true;
}

function rollPowerup() {
  const r = Math.random();
  if (r < 0.4) return 'f';
  if (r < 0.72) return 'b';
  return 's';
}

function destroyBrick(room, x, y, now) {
  room.map[y][x] = T_EMPTY;
  room.fx.push({ k: 'brick', x, y });
  if (Math.random() < POWERUP_CHANCE) {
    room.powerups.push({ x, y, k: rollPowerup(), created: now });
  }
}

// ---------------------------------------------------------------------------
// Eventos da arena: abertura de paredes fixas e fechamento gradual até 5x5
// ---------------------------------------------------------------------------
// Paredes fixas internas (pilares) ainda de pé dentro da área jogável atual.
function interiorFixedWalls(room) {
  const b = room.events && room.events.bounds;
  const out = [];
  if (!b) return out;
  for (let y = b.t; y <= b.b; y++) {
    for (let x = b.l; x <= b.r; x++) {
      if ((x & 1) === 0 && (y & 1) === 0 && room.map[y][x] === T_WALL) out.push([x, y]);
    }
  }
  return out;
}

function openFixedWall(room) {
  const ev = room.events;
  const walls = interiorFixedWalls(room);
  if (!walls.length) return false;
  const [x, y] = walls[Math.floor(Math.random() * walls.length)];
  room.map[y][x] = T_EMPTY;
  ev.wallsOpened += 1;
  room.fx.push({ k: 'unwall', x, y });
  return true;
}

// Fecha uma faixa de casas virando paredes; o que estiver nelas é esmagado/limpo.
function sealCells(room, cells) {
  const sealed = new Set(cells.map(([x, y]) => key(x, y)));
  room.bombs = room.bombs.filter((b) => {
    if (!sealed.has(key(b.x, b.y))) return true;
    if (b.owner) b.owner.activeBombs = Math.max(0, b.owner.activeBombs - 1);
    return false;
  });
  room.powerups = room.powerups.filter((u) => !sealed.has(key(u.x, u.y)));
  room.flames = room.flames.filter((f) => !sealed.has(key(f.x, f.y)));
  for (const [x, y] of cells) room.map[y][x] = T_WALL;

  for (const p of room.players.values()) {
    if (!p.inRound || !p.alive) continue;
    const here = sealed.has(key(p.cx, p.cy));
    const target = (p.nx !== p.cx || p.ny !== p.cy) && sealed.has(key(p.nx, p.ny));
    if (!here && !target) continue;
    p.alive = false;
    p.inputDir = 0;
    stopPlayer(p);
    room.fx.push({ k: 'die', x: p.cx, y: p.cy, color: p.color, id: p.id, cause: 'wall' });
  }
}

function nextShrinkStep(room) {
  const ev = room.events;
  const b = ev.bounds;
  const target = SHRINK_BOUNDS;
  const sides = ['l', 'r', 't', 'b'];
  let pick = null;
  for (let i = 0; i < 4; i++) {
    const s = sides[ev.side % 4];
    ev.side = (ev.side + 1) % 4;
    if (s === 'l' && b.l < target.l) { pick = 'l'; break; }
    if (s === 'r' && b.r > target.r) { pick = 'r'; break; }
    if (s === 't' && b.t < target.t) { pick = 't'; break; }
    if (s === 'b' && b.b > target.b) { pick = 'b'; break; }
  }
  if (!pick) {
    ev.shrinkDone = true;
    ev.nextShrinkAt = null;
    return false;
  }

  const cells = [];
  if (pick === 'l') {
    for (let y = b.t; y <= b.b; y++) cells.push([b.l, y]);
    b.l += 1;
  } else if (pick === 'r') {
    for (let y = b.t; y <= b.b; y++) cells.push([b.r, y]);
    b.r -= 1;
  } else if (pick === 't') {
    for (let x = b.l; x <= b.r; x++) cells.push([x, b.t]);
    b.t += 1;
  } else {
    for (let x = b.l; x <= b.r; x++) cells.push([x, b.b]);
    b.b -= 1;
  }
  sealCells(room, cells);
  room.fx.push({ k: 'shrink', cells, side: pick, w: b.r - b.l + 1, h: b.b - b.t + 1 });

  if (b.l >= target.l && b.r <= target.r && b.t >= target.t && b.b <= target.b) {
    ev.shrinkDone = true;
    ev.nextShrinkAt = null;
  }
  return true;
}

function updateArenaEvents(room, now) {
  const ev = room.events;
  if (!ev) return;
  if (!ev.shrinking) {
    if (now >= ev.nextWallAt) {
      openFixedWall(room);
      ev.nextWallAt = now + WALL_OPEN_EVERY_MS;
    }
    if (now >= ev.nextShrinkAt) {
      ev.shrinking = true;
      ev.nextWallAt = null;
    }
  }
  if (ev.shrinking && !ev.shrinkDone && now >= ev.nextShrinkAt) {
    const changed = nextShrinkStep(room);
    if (changed && !ev.shrinkDone) ev.nextShrinkAt = now + SHRINK_STEP_MS;
  }
}

function arenaEventInfo(room, now) {
  const ev = room.events;
  if (!ev) return null;
  const b = ev.bounds;
  const wallsLeft = !ev.shrinking && !ev.shrinkDone ? interiorFixedWalls(room).length : 0;
  return {
    shrinking: ev.shrinking,
    done: ev.shrinkDone,
    wallIn: !ev.shrinking && !ev.shrinkDone && wallsLeft > 0 ? Math.max(0, ev.nextWallAt - now) : null,
    shrinkIn: !ev.shrinkDone && ev.nextShrinkAt != null ? Math.max(0, ev.nextShrinkAt - now) : null,
    opened: ev.wallsOpened,
    w: Math.max(0, b.r - b.l + 1),
    h: Math.max(0, b.b - b.t + 1),
    targetW: SHRINK_W,
    targetH: SHRINK_H,
  };
}

function processExplosions(room, now) {
  const queue = room.bombs.filter((b) => b.explodeAt <= now);
  while (queue.length) {
    const bomb = queue.shift();
    if (bomb.exploding) continue;
    const bi = room.bombs.indexOf(bomb);
    if (bi === -1) continue;
    bomb.exploding = true;
    room.bombs.splice(bi, 1);
    if (bomb.owner) bomb.owner.activeBombs = Math.max(0, bomb.owner.activeBombs - 1);

    const cells = [[bomb.x, bomb.y]];
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      for (let i = 1; i <= bomb.range; i++) {
        const x = bomb.x + dx * i;
        const y = bomb.y + dy * i;
        const tile = room.map[y][x];
        if (tile === T_WALL) break;
        if (tile === T_BRICK) {
          cells.push([x, y]);
          destroyBrick(room, x, y, now);
          break;
        }
        cells.push([x, y]);
        const other = bombAt(room, x, y);
        if (other && !other.exploding) {
          other.explodeAt = now;
          if (!other.queued) {
            other.queued = true;
            queue.push(other);
          }
          break;
        }
      }
    }

    room.fx.push({ k: 'boom', x: bomb.x, y: bomb.y, range: bomb.range });
    for (const [x, y] of cells) {
      room.flames.push({ x, y, until: now + FLAME_MS, created: now });
    }
  }
}

function killCheck(room, now) {
  const active = room.flames.filter((f) => f.until > now);
  if (active.length) {
    const flameSet = new Set(active.map((f) => key(f.x, f.y)));
    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) continue;
      const hitCurrent = flameSet.has(key(p.cx, p.cy));
      const hitTarget = isMoving(p) && flameSet.has(key(p.nx, p.ny));
      if (hitCurrent || hitTarget) {
        p.alive = false;
        p.inputDir = 0;
        stopPlayer(p);
        room.fx.push({ k: 'die', x: p.cx, y: p.cy, color: p.color, id: p.id });
      }
    }
    room.powerups = room.powerups.filter((u) => {
      const burned = active.some((f) => f.x === u.x && f.y === u.y && f.created > u.created);
      if (burned) room.fx.push({ k: 'burn', x: u.x, y: u.y });
      return !burned;
    });
  }
}

// ---------------------------------------------------------------------------
// Snapshot da rodada
// ---------------------------------------------------------------------------
function snapshot(room, now) {
  const mapStr = room.map ? room.map.map((row) => row.join('')).join('') : '';
  return {
    t: 'state',
    phase: room.phase,
    round: room.round,
    target: MATCH_TARGET,
    now,
    map: mapStr,
    players: sortedPlayers(room).map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      bot: p.isBot,
      conn: p.connected,
      score: p.score,
      alive: p.alive,
      inRound: p.inRound,
      cx: p.cx,
      cy: p.cy,
      nx: p.nx,
      ny: p.ny,
      prog: p.prog,
      step: p.stepMs,
      dir: p.dir,
      seq: p.moveSeq,
      bombs: p.bombsMax,
      active: p.activeBombs,
      range: p.range,
      speed: p.speed,
    })),
    bombs: room.bombs.map((b) => ({
      x: b.x,
      y: b.y,
      left: Math.max(0, b.explodeAt - now),
      range: b.range,
      owner: b.ownerId,
    })),
    flames: room.flames.map((f) => ({ x: f.x, y: f.y, left: Math.max(0, f.until - now) })),
    powerups: room.powerups.map((u) => ({ x: u.x, y: u.y, k: u.k })),
    winnerId: room.winnerId,
    championId: room.championId,
    nextIn: room.nextRoundAt != null ? Math.max(0, room.nextRoundAt - now) : null,
    event: room.phase === 'playing' ? arenaEventInfo(room, now) : null,
    fx: room.fx.length ? room.fx : undefined,
  };
}

function broadcastState(room, now) {
  if (!room.map) return;
  const snap = snapshot(room, now);
  room.fx = [];
  const data = JSON.stringify(snap);
  for (const p of room.players.values()) {
    if (!p.isBot && p.ws && p.ws.readyState === 1) {
      try { p.ws.send(data); } catch (_) { /* ignora */ }
    }
  }
}

function sendStateTo(ws, room, now) {
  if (!room.map) return;
  send(ws, snapshot(room, now));
}

// ---------------------------------------------------------------------------
// Loop de jogo
// ---------------------------------------------------------------------------
function tickRoom(room, now) {
  const dt = Math.max(20, Math.min(70, now - (room.lastTick || now - TICK_MS)));
  room.lastTick = now;

  if (room.phase === 'playing') {
    // 1) pedidos de bomba (humanos)
    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) {
        p.bombPressed = false;
        continue;
      }
      if (p.bombPressed) {
        placeBomb(room, p, now);
        p.bombPressed = false;
      }
    }

    // 2) movimento: humanos são simulados no próprio cliente (mensagem 'move'); bots aqui
    for (const p of room.players.values()) {
      if (p.isBot && p.inRound && p.alive) updateMovement(room, p, now, dt);
    }

    // 3) chamas expiradas + explosões
    room.flames = room.flames.filter((f) => f.until > now);
    processExplosions(room, now);

    // 4) mortes e powerups queimados
    killCheck(room, now);

    // 4.5) eventos da arena: paredes fixas somem e a área fecha até 5x5
    updateArenaEvents(room, now);

    // 5) fim de rodada?
    const alive = [];
    for (const p of room.players.values()) if (p.inRound && p.alive) alive.push(p);
    if (alive.length <= 1) {
      room.winnerId = alive.length === 1 ? alive[0].id : null;
      if (alive.length === 1) alive[0].score += 1;
      const winner = room.winnerId ? room.players.get(room.winnerId) : null;
      room.fx.push({ k: 'roundEnd', winnerId: room.winnerId });
      for (const p of room.players.values()) {
        p.inputDir = 0;
        p.tapDir = 0;
        p.tapUntil = 0;
        p.bombPressed = false;
      }
      if (winner && winner.score >= MATCH_TARGET) {
        room.phase = 'matchEnd';
        room.championId = winner.id;
        room.nextRoundAt = null;
      } else {
        room.phase = 'roundEnd';
        room.nextRoundAt = now + ROUND_DELAY_MS;
      }
      broadcastRoom(room);
      broadcastState(room, now);
      return;
    }

    broadcastState(room, now);
    return;
  }

  if (room.phase === 'roundEnd') {
    if (room.nextRoundAt != null && now >= room.nextRoundAt) {
      const humans = [...room.players.values()].filter((p) => p.connected || p.isBot).length;
      if (room.players.size < 2 || humans < 1) {
        abortToLobby(room);
      } else {
        startRound(room, now);
      }
    } else {
      broadcastState(room, now);
    }
    return;
  }

  if (room.phase === 'matchEnd') {
    // estado raramente necessário (overlay é montado no cliente); envia a cada ~500ms
    if (now - (room._lastEndBroadcast || 0) > 500) {
      room._lastEndBroadcast = now;
      broadcastState(room, now);
    }
  }
}

// ---------------------------------------------------------------------------
// IA dos bots
// ---------------------------------------------------------------------------
function dangerMap(room, extraBomb, now) {
  const d = Array.from({ length: ROWS }, () => new Float64Array(COLS).fill(Infinity));
  // Chamas ativas bloqueiam a casa agora (não são "explosão futura"): marca o
  // instante atual, então nunca contam como destino seguro e são desviadas.
  for (const f of room.flames) {
    if (f.until > now && now < d[f.y][f.x]) d[f.y][f.x] = now;
  }
  const bombs = extraBomb ? room.bombs.concat([extraBomb]) : room.bombs;
  for (const b of bombs) {
    const t = b.explodeAt;
    if (t < d[b.y][b.x]) d[b.y][b.x] = t;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      for (let i = 1; i <= b.range; i++) {
        const x = b.x + dx * i;
        const y = b.y + dy * i;
        const tile = room.map[y][x];
        if (tile === T_WALL) break;
        if (t < d[y][x]) d[y][x] = t;
        if (tile === T_BRICK) break;
      }
    }
  }
  return d;
}

function canBombSafely(room, p, now) {
  const ghost = { x: p.cx, y: p.cy, range: p.range, explodeAt: now + FUSE_MS };
  const danger = dangerMap(room, ghost, now);
  const stepMs = stepMsFor(p.speed);
  const deadline = now + FUSE_MS + 550;
  const queue = [{ x: p.cx, y: p.cy, d: 0 }];
  const seen = new Set([key(p.cx, p.cy)]);
  while (queue.length) {
    const cur = queue.shift();
    if (cur.d > 0 && danger[cur.y][cur.x] > deadline) return true;
    if (cur.d >= 12) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (bombAt(room, nx, ny)) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      const arrive = now + (cur.d + 1) * stepMs;
      if (danger[ny][nx] <= arrive + stepMs + 100) continue;
      queue.push({ x: nx, y: ny, d: cur.d + 1 });
    }
  }
  return false;
}

function botEscapeDir(room, p, now, danger) {
  const stepMs = stepMsFor(p.speed);
  const deadline = now + FUSE_MS + 550;
  const queue = [{ x: p.cx, y: p.cy, d: 0, first: 0 }];
  const seen = new Set([key(p.cx, p.cy)]);
  while (queue.length) {
    const cur = queue.shift();
    if (cur.d > 0 && danger[cur.y][cur.x] > deadline) return cur.first;
    if (cur.d >= 14) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (bombAt(room, nx, ny)) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      const arrive = now + (cur.d + 1) * stepMs;
      if (danger[ny][nx] <= arrive + stepMs + 100) continue;
      queue.push({ x: nx, y: ny, d: cur.d + 1, first: cur.d === 0 ? dir : cur.first });
    }
  }
  // Sem rota totalmente segura: vai para o vizinho com chamas mais tardias.
  let bestDir = 0;
  let bestT = -1;
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    const nx = p.cx + dx;
    const ny = p.cy + dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (room.map[ny][nx] !== T_EMPTY || bombAt(room, nx, ny)) continue;
    const t = danger[ny][nx];
    if (t > bestT) {
      bestT = t;
      bestDir = dir;
    }
  }
  return bestDir;
}

function botWantsBomb(room, p) {
  const enemies = new Set();
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    enemies.add(key(q.cx, q.cy));
    if (isMoving(q)) enemies.add(key(q.nx, q.ny));
  }
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    for (let i = 1; i <= p.range; i++) {
      const x = p.cx + dx * i;
      const y = p.cy + dy * i;
      const tile = room.map[y][x];
      if (tile === T_WALL) break;
      if (tile === T_BRICK) return true;
      if (enemies.has(key(x, y))) return true;
      if (bombAt(room, x, y)) break;
    }
  }
  return false;
}

function adjacentBrick(room, x, y) {
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    const nx = x + dx;
    const ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < COLS && ny < ROWS && room.map[ny][nx] === T_BRICK) return true;
  }
  return false;
}

function botNavigate(room, p, danger) {
  // casas adjacentes a inimigos também são alvos (para chegar perto e cercar)
  const enemyAdj = new Set();
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    for (const [ex, ey] of [[q.cx, q.cy], [q.nx, q.ny]]) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = ex + dx;
        const ny = ey + dy;
        if (nx >= 0 && ny >= 0 && nx < COLS && ny < ROWS && room.map[ny][nx] === T_EMPTY) {
          enemyAdj.add(key(nx, ny));
        }
      }
    }
  }
  const powerups = new Set(room.powerups.map((u) => key(u.x, u.y)));
  const queue = [{ x: p.cx, y: p.cy, d: 0, first: 0 }];
  const seen = new Set([key(p.cx, p.cy)]);
  const options = [];
  let best = null;

  while (queue.length) {
    const cur = queue.shift();
    if (cur.d > 0) {
      let score = Infinity;
      if (powerups.has(key(cur.x, cur.y))) score = cur.d;
      if (adjacentBrick(room, cur.x, cur.y)) score = Math.min(score, cur.d * 1.3 + 2);
      if (enemyAdj.has(key(cur.x, cur.y))) score = Math.min(score, cur.d * 1.1 + 1);
      if (score < Infinity) {
        const s = score + Math.random() * 0.25;
        if (!best || s < best.score) best = { score: s, dir: cur.first };
      }
    }
    if (cur.d >= 40) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (bombAt(room, nx, ny)) continue;
      if (danger[ny][nx] !== Infinity) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      if (cur.d === 0) options.push(dir);
      queue.push({ x: nx, y: ny, d: cur.d + 1, first: cur.d === 0 ? dir : cur.first });
    }
  }
  if (best) return best.dir;
  return options.length ? options[Math.floor(Math.random() * options.length)] : 0;
}

function botChoose(room, p, now) {
  const danger = dangerMap(room, null, now);
  const here = danger[p.cy][p.cx];
  if (here !== Infinity) {
    p.inputDir = botEscapeDir(room, p, now, danger);
    return;
  }
  if (
    now >= p.ai.bombCooldown &&
    p.activeBombs < p.bombsMax &&
    botWantsBomb(room, p) &&
    canBombSafely(room, p, now)
  ) {
    if (placeBomb(room, p, now)) {
      p.ai.bombCooldown = now + 1100 + Math.random() * 700;
      const after = dangerMap(room, null, now);
      p.inputDir = botEscapeDir(room, p, now, after);
      return;
    }
  }
  p.inputDir = botNavigate(room, p, danger);
}

// ---------------------------------------------------------------------------
// WebSocket: conexões e mensagens
// ---------------------------------------------------------------------------
const wss = new WebSocketServer({ server, maxPayload: 4096 });

function attachWs(ws, room, p) {
  ws.roomCode = room.code;
  ws.pid = p.id;
}

function joinedPayload(room, p) {
  return { t: 'joined', you: { id: p.id, host: room.hostId === p.id }, ...roomInfo(room) };
}

function removePlayer(room, p) {
  if (!room.players.has(p.id)) return;
  room.players.delete(p.id);
  if (room.hostId === p.id) {
    const humans = [...room.players.values()].filter((q) => !q.isBot);
    const next = humans.find((q) => q.connected) || humans[0] || null;
    room.hostId = next ? next.id : null;
  }
  const anyHuman = [...room.players.values()].some((q) => !q.isBot);
  if (!anyHuman) {
    rooms.delete(room.code);
    return;
  }
  if (room.phase !== 'lobby' && room.players.size < 2) {
    abortToLobby(room);
    return;
  }
  broadcastRoom(room);
}

function handleMessage(ws, msg, now) {
  switch (msg.t) {
    case 'create': {
      if (ws.roomCode) return;
      const pid = cleanPid(msg.pid) || newPid();
      const name = cleanName(msg.name);
      const room = createRoom(makeCode());
      const p = addHuman(room, pid, name, ws);
      attachWs(ws, room, p);
      send(ws, joinedPayload(room, p));
      broadcastRoom(room);
      return;
    }

    case 'join': {
      if (ws.roomCode) return;
      const code = typeof msg.room === 'string' ? msg.room.trim().toUpperCase() : '';
      const room = rooms.get(code);
      if (!room) {
        send(ws, { t: 'error', code: 'NO_ROOM', msg: 'Sala não encontrada. Confira o código ou crie uma nova sala.' });
        return;
      }
      const pid = cleanPid(msg.pid) || newPid();
      let p = room.players.get(pid);
      if (p && p.isBot) p = null;

      if (p) {
        // reconexão / nova aba com o mesmo id
        if (p.ws && p.ws !== ws) {
          try { p.ws.close(4001, 'Outra aba conectou'); } catch (_) { /* ignora */ }
        }
        p.ws = ws;
        p.connected = true;
        p.dcAt = 0;
        p.moveSeq = 0; // o cliente recomeça a numeração ao reconectar
        attachWs(ws, room, p);
        send(ws, joinedPayload(room, p));
        broadcastRoom(room);
        if (room.phase !== 'lobby') sendStateTo(ws, room, now);
        return;
      }

      if (room.players.size >= MAX_PLAYERS) {
        send(ws, { t: 'error', code: 'FULL', msg: 'Sala cheia (máximo 4 jogadores).' });
        return;
      }
      const slot = freeSlot(room);
      if (slot === -1) {
        send(ws, { t: 'error', code: 'FULL', msg: 'Sala cheia (máximo 4 jogadores).' });
        return;
      }
      const name = cleanName(msg.name);
      p = addHuman(room, pid, name, ws);
      if (room.phase !== 'lobby') {
        p.waiting = true;
        p.inRound = false;
        p.alive = false;
      }
      attachWs(ws, room, p);
      send(ws, joinedPayload(room, p));
      broadcastRoom(room);
      if (room.phase !== 'lobby') sendStateTo(ws, room, now);
      return;
    }
  }

  // Demais mensagens exigem um jogador já conectado a uma sala.
  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  if (!room) return;
  const p = room.players.get(ws.pid);
  if (!p || p.isBot || p.ws !== ws) return;

  switch (msg.t) {
    case 'leave': {
      ws.roomCode = null;
      ws.pid = null;
      p.ws = null;
      removePlayer(room, p);
      return;
    }

    case 'addBot': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      if (room.players.size >= MAX_PLAYERS) {
        send(ws, { t: 'error', msg: 'A sala já está cheia.' });
        return;
      }
      addBot(room);
      broadcastRoom(room);
      return;
    }

    case 'removeBot': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      const bot = room.players.get(String(msg.id));
      if (bot && bot.isBot) {
        room.players.delete(bot.id);
        broadcastRoom(room);
      }
      return;
    }

    case 'start': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      if (room.players.size < 2) {
        send(ws, { t: 'error', msg: 'Chame pelo menos mais um jogador (ou adicione um bot) para começar.' });
        return;
      }
      startMatch(room);
      return;
    }

    case 'rematch': {
      if (room.hostId !== p.id || room.phase !== 'matchEnd') return;
      if (room.players.size < 2) {
        abortToLobby(room);
        return;
      }
      startMatch(room);
      return;
    }

    case 'toLobby': {
      if (room.hostId !== p.id || room.phase !== 'matchEnd') return;
      abortToLobby(room);
      return;
    }

    case 'move': {
      if (room.phase !== 'playing' || !p.inRound || !p.alive) return;
      applyClientMove(room, p, msg, now);
      return;
    }

    case 'bomb': {
      if (room.phase !== 'playing' || !p.inRound || !p.alive) return;
      p.bombPressed = true;
      return;
    }

    case 'ping': {
      send(ws, { t: 'pong' });
      return;
    }
  }
}

function handleClose(ws) {
  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  const pid = ws.pid;
  ws.roomCode = null;
  ws.pid = null;
  if (!room || !pid) return;
  const p = room.players.get(pid);
  if (!p || p.ws !== ws) return;
  p.ws = null;
  p.connected = false;
  p.dcAt = Date.now();
  p.inputDir = 0;
  p.tapDir = 0;
  p.tapUntil = 0;
  p.bombPressed = false;
  if (room.phase === 'lobby') {
    // Na sala de espera não há carência: desconectou, liberou a vaga na hora.
    ws.roomCode = null;
    ws.pid = null;
    removePlayer(room, p);
    return;
  }
  broadcastRoom(room);
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.roomCode = null;
  ws.pid = null;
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

