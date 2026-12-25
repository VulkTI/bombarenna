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

// Os tempos abaixo valem como padrão do jogo; ARENA_* permite encurtá-los
// apenas nos testes (o /healthz continua informando os valores efetivos).
let FUSE_MS = 2200;               // tempo até a bomba explodir (ARENA_FUSE_MS nos testes)
const FLAME_MS = Math.max(20, envNumber('ARENA_FLAME_MS', 480));           // duração das chamas
const ROUND_DELAY_MS = envNumber('ARENA_ROUND_DELAY_MS', 5200);           // intervalo entre rodadas
const MATCH_TARGET = 3;          // vitórias para vencer a partida
const TICK_MS = Math.max(10, envNumber('ARENA_TICK_MS', 50));              // 20 ticks por segundo
const GRACE_MS = envNumber('ARENA_GRACE_MS', 25000);          // tempo para reconectar após cair
const MAX_PLAYERS = 4;

const STEP_BASE = Math.max(10, envNumber('ARENA_STEP_BASE', 145));           // ms por casa no nível de velocidade 0
const STEP_FACTOR = 0.86;        // redução por nível de velocidade
// v1.5: acúmulos de power-ups limitados a 3x (exceto +bomba, que continua
// guardando até MAX_EXTRAS). +alcance base é 1, então o efetivo máximo é 4.
const MAX_SPEED = 3;
const MAX_RANGE_STACKS = 3;
const MAX_RANGE = 1 + MAX_RANGE_STACKS;
const MAX_BOMBS = 6;
const MAX_EXTRAS = MAX_BOMBS - 1; // bombas extras que podem ficar guardadas
// v1.5: NUKE substitui a bomba padrão. O jogador segura o botão por 0,45 s para
// lançá-la na casa-alvo; a explosão cobre um círculo de raio 2 casas, que cresce
// +0,5 casa por carga de +alcance ativa no lançamento (máx. 3,5 com 3 cargas).
const MAX_NUKE_STACKS = 3;
const NUKE_RADIUS = 2;
const NUKE_RADIUS_STEP = 0.5;
const NUKE_HOLD_MS = 450;
const NUKE_TARGET_MAX_DIST = 6;  // distância máx. (Manhattan) entre jogador e alvo
const NUKE_BLAST_CACHE = new Map();
function nukeBlastDeltas(radius) {
  const r = Number(radius) > 0 ? Number(radius) : NUKE_RADIUS;
  const key = r.toFixed(2);
  let deltas = NUKE_BLAST_CACHE.get(key);
  if (!deltas) {
    deltas = [];
    const lim = Math.ceil(r);
    for (let ndy = -lim; ndy <= lim; ndy++) {
      for (let ndx = -lim; ndx <= lim; ndx++) {
        if (ndx * ndx + ndy * ndy <= r * r + 1e-9) deltas.push([ndx, ndy]);
      }
    }
    NUKE_BLAST_CACHE.set(key, deltas);
  }
  return deltas;
}
function nukeRadiusFor(p) {
  const range = p && Number.isFinite(Number(p.range)) ? Number(p.range) : 1;
  const stacks = Math.max(0, Math.min(MAX_RANGE_STACKS, Math.round(range) - 1));
  return NUKE_RADIUS + NUKE_RADIUS_STEP * stacks;
}
const NUKE_BLAST_DELTAS = nukeBlastDeltas(NUKE_RADIUS);
let POWERUP_CHANCE = 0.36;

// Movimento contínuo (por pixel): cada jogador tem uma caixa de colisão
// quadrada centrada em (x, y). A velocidade percebida é a mesma de antes:
// uma casa (TILE px) a cada stepMsFor(speed) ms.
const TILE = 48;
const HALF = 13;                 // meia largura da caixa de colisão (px)
const MAP_W = COLS * TILE;
const MAP_H = ROWS * TILE;
const MOVE_ALLOW_MS = 260;       // folga na validação de velocidade (jitter/rajadas)
const MAX_SPECTATORS = 20;
const REQUEST_TTL_MS = 45000;    // tempo para o anfitrião responder um pedido de entrada

function envNumber(name, def) {
  const raw = process.env[name];
  if (raw == null || raw === '') return def;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : def;
}

let BRICK_CHANCE = Math.min(1, envNumber('ARENA_BRICK_CHANCE', 0.72));
FUSE_MS = Math.max(60, envNumber('ARENA_FUSE_MS', FUSE_MS));
POWERUP_CHANCE = Math.min(1, envNumber('ARENA_POWERUP_CHANCE', POWERUP_CHANCE));

// Power-ups temporários (v1.4.0): +alcance dura 10 s e +velocidade dura 7 s.
// Os tempos podem ser encurtados por variáveis ARENA_* apenas nos testes.
const RANGE_BUFF_MS = Math.max(50, envNumber('ARENA_RANGE_MS', 10000));
const SPEED_BUFF_MS = Math.max(50, envNumber('ARENA_SPEED_MS', 7000));

// Fila de tipos de power-up só para testes determinísticos:
// ARENA_POWERUP_KINDS=f,s,b,n faz os próximos tijolos derrubados revelarem esses tipos.
const POWERUP_KINDS = String(process.env.ARENA_POWERUP_KINDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((k) => k === 'b' || k === 'f' || k === 's' || k === 'n');
let powerupKindSeq = 0;

// Habilidades ativas e tempos de cada personagem (v1.4.0).
// Os padrões são os do jogo; ARENA_* permite encurtar cooldowns em testes.
const CHARS = {
  robo: {
    id: 'robo',
    ability: 'shield',
    shieldMs: Math.max(100, envNumber('ARENA_SHIELD_MS', 2500)),
    cooldownMs: Math.max(100, envNumber('ARENA_ROBO_CD_MS', 9000)),
  },
  neve: {
    id: 'neve',
    ability: 'freeze',
    freezeMs: Math.max(200, envNumber('ARENA_FREEZE_MS', 3000)),
    pushMs: Math.max(40, envNumber('ARENA_PUSH_MS', 750)),
    cooldownMs: Math.max(0, envNumber('ARENA_NEVE_CD_MS', 5000)),
  },
  maga: {
    id: 'maga',
    ability: 'blink',
    range: 3,
    cooldownMs: Math.max(0, envNumber('ARENA_MAGA_CD_MS', 8000)),
  },
};
function cleanChar(v) {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(CHARS, v) ? v : 'robo';
}
const CHAR_IDS = Object.keys(CHARS);
function randomChar() {
  return CHAR_IDS[Math.floor(Math.random() * CHAR_IDS.length)];
}
function randomOtherChar(cur) {
  const others = CHAR_IDS.filter((id) => id !== cur);
  if (!others.length) return cur;
  return others[Math.floor(Math.random() * others.length)];
}
// v1.4.1: bots entram com personagem aleatório e podem trocar ao fim da partida.
const BOT_CHAR_SWAP_CHANCE = Math.min(1, envNumber('ARENA_BOT_SWAP_CHANCE', 0.5));

// Eventos da arena por rodada: paredes fixas começam a sumir e, se a rodada
// demorar, a área jogável fecha em anéis até sobrar um quadrado central 5x5.
const WALL_OPEN_START_MS = envNumber('ARENA_WALL_START_MS', 30000);
const WALL_OPEN_EVERY_MS = envNumber('ARENA_WALL_EVERY_MS', 2500);
const WALL_WARN_MS = 1000;       // parede avisa (chacoalha) 1 s antes de sumir
const SHRINK_START_MS = envNumber('ARENA_SHRINK_START_MS', 60000);
// Cada passo fecha 1 bloco de cada lado (um anel). O intervalo padrão é igual à
// janela de aviso: a área vermelha aparece exatamente 10 s antes de fechar.
const SHRINK_STEP_MS = envNumber('ARENA_SHRINK_STEP_MS', 10000);
const SHRINK_PREVIEW_MS = 10000; // aviso vermelho só nos 10 s antes de cada fechamento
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
// Níveis de dificuldade dos bots. A arte de cada nível fica em public/bots/.
// easy: reage devagar, erra a fuga às vezes e demora para soltar bombas;
// medium: comportamento equilibrado (abre caminho, pega power-ups e foge);
// hard: decide rápido, anda um pouco mais rápido e caça jogadores.
const BOT_LEVELS = {
  easy: { key: 'easy', label: 'Fácil', bombChance: 0.36, cdMin: 2400, cdMax: 4200, escapeSlip: 0.24, chase: 0, jitter: 0.7, stepFactor: 1.06 },
  medium: { key: 'medium', label: 'Médio', bombChance: 0.86, cdMin: 1100, cdMax: 1800, escapeSlip: 0.05, chase: 1.0, jitter: 0.25, stepFactor: 1.0 },
  hard: { key: 'hard', label: 'Difícil', bombChance: 1, cdMin: 450, cdMax: 850, escapeSlip: 0, chase: 0.75, jitter: 0.04, stepFactor: 0.9 },
};
function cleanBotLevel(v) {
  return v === 'easy' || v === 'hard' ? v : 'medium';
}
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NAME_MAX = 14;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const rooms = new Map();
let botSeq = 0;
let specSeq = 0;
let reqSeq = 0;
let swapSeq = 0;
let bombSeq = 0;

function stepMsFor(speed) {
  return Math.round(STEP_BASE * Math.pow(STEP_FACTOR, speed));
}

// Tempo de passo do jogador: humanos usam a velocidade normal; cada nível de
// bot aplica seu fator (o Difícil é um pouco mais rápido, o Fácil mais lento).
function stepMsForPlayer(p) {
  const base = stepMsFor(p.speed);
  if (p && p.isBot) {
    const lv = BOT_LEVELS[p.botLevel];
    if (lv && lv.stepFactor !== 1) return Math.max(90, Math.round(base * lv.stepFactor));
  }
  return base;
}

function speedPxPerMs(speed) {
  return TILE / stepMsFor(speed);
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function cleanVisibility(v) {
  return v === 'code' || v === 'private' ? v : 'public';
}

function makeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    visibility: cleanVisibility(s.visibility),
    allowSpectators: s.allowSpectators !== false,
    allowJoin: s.allowJoin !== false,
  };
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
// Sons e trilha ficam em bomberman/sons/ogg (junto dos fontes e do LEIA-ME em
// bomberman/sons/) e são servidos em /sons/*.ogg, sem duplicar os arquivos.
const SOUNDS_DIR = path.join(__dirname, 'sons', 'ogg');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg',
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
    let spectators = 0;
    for (const r of rooms.values()) {
      players += r.players.size;
      spectators += r.spectators.size;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      ok: true,
      rooms: rooms.size,
      players,
      spectators,
      version: APP_VERSION,
      // Ajuda a confirmar qual commit está publicado no Render (env automática RENDER_GIT_COMMIT).
      commit: process.env.RENDER_GIT_COMMIT || null,
      clientMove: true,
      pixelMove: true,
      // v1.4.0: personagens, habilidades ativas, power-ups temporários e +bomba extra
      chars: Object.keys(CHARS),
      rangeBuffMs: RANGE_BUFF_MS,
      speedBuffMs: SPEED_BUFF_MS,
      freezeMs: CHARS.neve.freezeMs,
      pushMs: CHARS.neve.pushMs,
      shieldExplosions: 1,
      botSwapChance: BOT_CHAR_SWAP_CHANCE,
      fuseMs: FUSE_MS,
      // v1.5: tetos de acúmulo (3x; +bomba inalterado) e regras do NUKE
      maxSpeedStacks: MAX_SPEED,
      maxRangeStacks: MAX_RANGE_STACKS,
      maxRange: MAX_RANGE,
      maxExtraBombs: MAX_EXTRAS,
      maxNukeStacks: MAX_NUKE_STACKS,
      nukeRadius: NUKE_RADIUS,
      nukeRadiusStep: NUKE_RADIUS_STEP,
      nukeRadiusMax: NUKE_RADIUS + NUKE_RADIUS_STEP * MAX_RANGE_STACKS,
      nukeHoldMs: NUKE_HOLD_MS,
      nukeTargetMaxDist: NUKE_TARGET_MAX_DIST,
      nukeBlastCells: NUKE_BLAST_DELTAS.length,
    }));
    return;
  }

  if (url.pathname === '/api/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(roomsApiPayload()));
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
  // /sons/<arquivo>.ogg → sons/ogg/<arquivo>.ogg; o restante vem de public/.
  let baseDir = PUBLIC_DIR;
  if (rel === '/sons' || rel.startsWith('/sons/')) {
    baseDir = SOUNDS_DIR;
    rel = rel.slice('/sons'.length) || '/';
  }
  if (baseDir === PUBLIC_DIR && rel === '/') rel = '/index.html';

  const file = path.normalize(path.join(baseDir, rel));
  if (file !== baseDir && !file.startsWith(baseDir + path.sep)) {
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
      'Cache-Control': path.extname(file).toLowerCase() === '.ogg' ? 'public, max-age=86400' : 'no-cache',
    });
    res.end(data);
  });
});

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
    char: isBot ? randomChar() : cleanChar(char),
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
    teleportSeq: 0,           // v1.4.1: epoch de teleporte (reconciliação do cliente)
    abilityReadyAt: 0,
    pushReadyAt: 0,
    ai: isBot ? { level, bombCooldown: 0 } : null,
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
  const id = 'bot-' + (++botSeq);
  const p = makePlayer(room, { id, name: 'Bot ' + base, slot, isBot: true, ws: null, botLevel: level, char: 'robo' });
  p.connected = true;
  room.players.set(id, p);
  return p;
}

function sortedPlayers(room) {
  return [...room.players.values()].sort((a, b) => a.slot - b.slot);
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
  const id = 'spec-' + (++specSeq);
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
  cancelAllSwaps(room, true);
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
    bounds: { l: 1, r: COLS - 2, t: 1, b: ROWS - 2 },
    warnWall: null, // { x, y } da parede escolhida que vai sumir (aviso de 1 s)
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
    p.teleportSeq = 0;
    p.abilityReadyAt = 0;
    p.pushReadyAt = 0;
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
    p.teleportSeq = 0;
    p.abilityReadyAt = 0;
    p.pushReadyAt = 0;
    p.inputDir = 0;
    p.moveSeq = 0;
    p.tapDir = 0;
    p.tapUntil = 0;
    p.bombPressed = false;
  }
  broadcastRoom(room);
}

// ---------------------------------------------------------------------------
// Troca de vaga no lobby (v1.4.0)
// - Vaga com bot: troca na hora, sem pedir permissão.
// - Vaga com outro jogador humano: o dono da vaga recebe um pedido e aceita
//   ou recusa; só então as vagas (e as cores/spawns) são trocadas.
// ---------------------------------------------------------------------------
function placePlayerInSlot(p, slot) {
  p.slot = slot;
  const sp = SPAWNS[slot];
  p.color = sp.color;
  p.cx = sp.x;
  p.cy = sp.y;
  p.nx = sp.x;
  p.ny = sp.y;
  p.prog = 0;
  p.x = (sp.x + 0.5) * TILE;
  p.y = (sp.y + 0.5) * TILE;
}

function swapSlots(room, a, b) {
  const sa = a.slot;
  const sb = b.slot;
  placePlayerInSlot(a, sb);
  placePlayerInSlot(b, sa);
}

// v1.4.1: o anfitrião arrasta um card (dele, de outro jogador ou de um bot)
// para uma vaga livre do lobby; leva cor e ponto de nascimento da nova vaga.
function movePlayerToSlot(room, p, slot) {
  if (!p || !Number.isInteger(slot) || slot < 0 || slot >= MAX_PLAYERS) return false;
  if ([...room.players.values()].some((q) => q.slot === slot && q.id !== p.id)) return false;
  if (p.slot === slot) return false;
  clearSwapRequestsFor(room, p.id);
  placePlayerInSlot(p, slot);
  return true;
}

function clearSwapRequestsFor(room, pid) {
  for (const [id, req] of [...room.swapRequests]) {
    if (req.fromId !== pid && req.toId !== pid) continue;
    room.swapRequests.delete(id);
    const otherId = req.fromId === pid ? req.toId : req.fromId;
    const other = room.players.get(otherId);
    const who = room.players.get(pid);
    const name = who ? who.name : 'Jogador';
    if (other && !other.isBot && other.ws) {
      send(other.ws, { t: 'swapCancelled', id, toName: name });
    }
  }
}

function cancelAllSwaps(room, notify) {
  const list = [...room.swapRequests.values()];
  room.swapRequests.clear();
  if (!notify) return;
  for (const req of list) {
    for (const id of [req.fromId, req.toId]) {
      const p = room.players.get(id);
      if (p && !p.isBot && p.ws) send(p.ws, { t: 'swapCancelled', id });
    }
  }
}

function requestSlotSwap(room, p, slot, now) {
  if (room.phase !== 'lobby') {
    send(p.ws, { t: 'error', code: 'SWAP_LOBBY', msg: 'A troca de vagas só funciona na sala de espera.' });
    return;
  }
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_PLAYERS || slot === p.slot) return;
  const target = [...room.players.values()].find((q) => q.slot === slot);
  if (!target) {
    send(p.ws, { t: 'error', code: 'SWAP_EMPTY', msg: 'Essa vaga está livre.' });
    return;
  }
  // 1) Bot: troca instantânea, sem permissões extras.
  if (target.isBot) {
    clearSwapRequestsFor(room, p.id);
    clearSwapRequestsFor(room, target.id);
    swapSlots(room, p, target);
    broadcastRoom(room);
    send(p.ws, {
      t: 'swapDone', instant: true, id: 'instant', fromId: p.id, fromName: p.name,
      toId: target.id, toName: target.name, slot: p.slot,
    });
    return;
  }
  // 2) Outro jogador humano: precisa estar conectado e aceitar o pedido.
  if (!target.connected || !target.ws || target.ws.readyState !== 1) {
    send(p.ws, { t: 'error', code: 'SWAP_OFFLINE', msg: `${target.name} está desconectado no momento.` });
    return;
  }
  // Um pedido de saída por jogador: repetir para o mesmo alvo não duplica.
  let existing = null;
  for (const [id, req] of room.swapRequests) {
    if (req.fromId === p.id) existing = { id, req };
  }
  if (existing) {
    if (existing.req.toId === target.id) {
      send(p.ws, { t: 'swapSent', id: existing.id, toId: target.id, toName: target.name });
      return;
    }
    room.swapRequests.delete(existing.id);
    const oldTarget = room.players.get(existing.req.toId);
    if (oldTarget && oldTarget.ws) send(oldTarget.ws, { t: 'swapCancelled', id: existing.id, toName: p.name });
  }
  // O alvo só pode ter um pedido de entrada por vez (evita modais empilhados).
  for (const req of room.swapRequests.values()) {
    if (req.toId === target.id || req.fromId === target.id) {
      send(p.ws, { t: 'error', code: 'SWAP_BUSY', msg: `${target.name} já está resolvendo outro pedido de troca.` });
      return;
    }
  }
  const req = { id: 'swap-' + (++swapSeq), fromId: p.id, toId: target.id, createdAt: now };
  room.swapRequests.set(req.id, req);
  send(target.ws, {
    t: 'swapRequest',
    id: req.id,
    fromId: p.id,
    fromName: p.name,
    fromSlot: p.slot,
    toId: target.id,
    toName: target.name,
    toSlot: target.slot,
  });
  send(p.ws, { t: 'swapSent', id: req.id, toId: target.id, toName: target.name });
}

function answerSlotSwap(room, p, msg) {
  const req = room.swapRequests.get(String(msg.id));
  if (!req || req.toId !== p.id) return;
  room.swapRequests.delete(req.id);
  const from = room.players.get(req.fromId);
  // v1.4.2: o pedido pode vir de um bot (o anfitrião arrastou o card do bot
  // sobre o de outro jogador); por isso bot também é um solicitante válido.
  if (room.phase !== 'lobby' || !from) {
    if (from && from.ws) send(from.ws, { t: 'swapCancelled', id: req.id, toName: p.name });
    return;
  }
  const host = room.players.get(room.hostId);
  const notifyHost = req.byHost && host && host.ws && host.id !== from.id && host.id !== p.id;
  const accept = msg.accept === true;
  if (!accept) {
    if (from.ws) send(from.ws, { t: 'swapDeclined', id: req.id, toName: p.name });
    if (notifyHost) send(host.ws, { t: 'swapDeclined', id: req.id, toName: p.name });
    return;
  }
  swapSlots(room, from, p);
  broadcastRoom(room);
  if (from.ws) send(from.ws, { t: 'swapDone', id: req.id, toName: p.name, slot: from.slot });
  if (notifyHost) send(host.ws, { t: 'swapDone', id: req.id, toName: p.name, slot: from.slot });
  send(p.ws, { t: 'swapDone', id: req.id, toName: from.name, slot: p.slot });
}

// v1.4.2: um card arrastado e solto sobre uma vaga OCUPADA. O anfitrião pode
// arrastar qualquer card; os demais jogadores só o próprio card. Com bot (ou
// quando quem arrasta troca com o próprio card) a troca é instantânea — vale
// arrastar tanto o card do jogador para cima do bot quanto o card do bot para
// cima do jogador. Com outro jogador humano, vira um pedido de troca em nome
// do card arrastado (que pode ser o do anfitrião, o de outro humano ou o de
// um bot), e o dono da vaga precisa aceitar.
function dragCardToOccupied(room, actor, dragged, occupant, now) {
  const byHost = actor.id === room.hostId;
  if (occupant.isBot || occupant.id === actor.id) {
    clearSwapRequestsFor(room, dragged.id);
    clearSwapRequestsFor(room, occupant.id);
    const draggedSlot = dragged.slot;
    swapSlots(room, dragged, occupant);
    broadcastRoom(room);
    const payload = {
      t: 'swapDone', instant: true, byHost, id: 'drag-swap',
      fromId: dragged.id, fromName: dragged.name, toId: occupant.id, toName: occupant.name,
      slot: draggedSlot,
    };
    send(actor.ws, payload);
    // Se o anfitrião trocou o card de outro humano com o de um bot (ou com o
    // próprio card do anfitrião), avisa o jogador movido também.
    if (dragged.id !== actor.id && dragged.ws) {
      send(dragged.ws, { ...payload, slot: dragged.slot });
    }
    return;
  }
  if (!occupant.connected || !occupant.ws || occupant.ws.readyState !== 1) {
    send(actor.ws, { t: 'error', code: 'SWAP_OFFLINE', msg: `${occupant.name} está desconectado no momento.` });
    return;
  }
  let existing = null;
  for (const [id, req] of room.swapRequests) {
    if (req.fromId === dragged.id) existing = { id, req };
  }
  if (existing) {
    if (existing.req.toId === occupant.id) {
      send(actor.ws, { t: 'swapSent', id: existing.id, toId: occupant.id, toName: occupant.name });
      return;
    }
    room.swapRequests.delete(existing.id);
    const oldTarget = room.players.get(existing.req.toId);
    if (oldTarget && !oldTarget.isBot && oldTarget.ws) {
      send(oldTarget.ws, { t: 'swapCancelled', id: existing.id, toName: dragged.name });
    }
  }
  for (const req of room.swapRequests.values()) {
    if (req.toId === occupant.id || req.fromId === occupant.id) {
      send(actor.ws, { t: 'error', code: 'SWAP_BUSY', msg: `${occupant.name} já está resolvendo outro pedido de troca.` });
      return;
    }
  }
  const req = { id: 'swap-' + (++swapSeq), fromId: dragged.id, toId: occupant.id, byHost, createdAt: now };
  room.swapRequests.set(req.id, req);
  send(occupant.ws, {
    t: 'swapRequest',
    id: req.id,
    fromId: dragged.id,
    fromName: dragged.name,
    fromSlot: dragged.slot,
    toId: occupant.id,
    toName: occupant.name,
    toSlot: occupant.slot,
  });
  send(actor.ws, { t: 'swapSent', id: req.id, toId: occupant.id, toName: occupant.name });
}

// ---------------------------------------------------------------------------
// Buffs temporários (power-ups) e habilidades ativas
// ---------------------------------------------------------------------------
// +alcance e +velocidade são temporários: ao vencer o prazo, o jogador volta ao
// valor base (alcance 1, velocidade 0). As bombas extras (+bomba) são um
// estoque à parte e não recarregam — por isso não são tocadas aqui.
function updateTemporaryBuffs(room, p, now) {
  if (p.rangeUntil && now >= p.rangeUntil) {
    p.range = 1;
    p.rangeUntil = 0;
  }
  if (p.speedUntil && now >= p.speedUntil) {
    p.speed = 0;
    p.speedUntil = 0;
    p.stepMs = stepMsForPlayer(p);
  }
}

// Quantas bombas o jogador ainda consegue plantar agora: 1 se a padrão estiver
// pronta, mais o estoque de extras. A padrão tem prioridade sempre que recarrega.
function canPlantBomb(p) {
  return (p.activeDefault || 0) < 1 || (p.extraBombs || 0) > 0;
}

// v1.5: a bomba padrão e o NUKE ocupam o mesmo slot (a padrão recarrega; o
// NUKE é consumido do estoque e devolve a bomba padrão em seguida).
function isDefaultSlot(kind) {
  return kind === 'default' || kind === 'nuke';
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
  p.stepMs = stepMsForPlayer(p);
  return true;
}

function collectPowerup(room, p, now) {
  const idx = room.powerups.findIndex((u) => u.x === p.cx && u.y === p.cy);
  if (idx === -1) return;
  updateTemporaryBuffs(room, p, now);
  const u = room.powerups[idx];
  room.powerups.splice(idx, 1);
  if (u.k === 'b') {
    // Bomba extra: fica guardada e só é usada quando a padrão está recarregando.
    p.extraBombs = Math.min(MAX_EXTRAS, (p.extraBombs || 0) + 1);
  } else if (u.k === 'f') {
    // +alcance temporário: +1 casa e recomeça a contagem de 10 s.
    p.range = Math.min(MAX_RANGE, p.range + 1);
    p.rangeUntil = now + RANGE_BUFF_MS;
  } else if (u.k === 's') {
    // +velocidade temporário: +1 nível (até 3x) e recomeça a contagem de 7 s.
    p.speed = Math.min(MAX_SPEED, p.speed + 1);
    p.speedUntil = now + SPEED_BUFF_MS;
    p.stepMs = stepMsForPlayer(p);
  } else if (u.k === 'n') {
    // v1.5: NUKE fica armado como arma da bomba padrão (até 3 cargas).
    p.nuke = Math.min(MAX_NUKE_STACKS, (p.nuke || 0) + 1);
  }
  room.fx.push({ k: 'pickup', x: p.cx, y: p.cy, kind: u.k, id: p.id, char: p.char });
}

// Posição (centro, em px) de qualquer jogador: humanos usam x/y contínuos;
// bots derivam da interpolação casa atual → casa alvo (prog/stepMs).
function playerPos(p) {
  if (p.isBot) {
    const t = isMoving(p) ? Math.max(0, Math.min(1, p.prog / p.stepMs)) : 0;
    return {
      x: (p.cx + (p.nx - p.cx) * t + 0.5) * TILE,
      y: (p.cy + (p.ny - p.cy) * t + 0.5) * TILE,
    };
  }
  return { x: p.x, y: p.y };
}

function boxCells(x, y) {
  return {
    l: Math.floor((x - HALF) / TILE),
    r: Math.floor((x + HALF - 0.001) / TILE),
    t: Math.floor((y - HALF) / TILE),
    b: Math.floor((y + HALF - 0.001) / TILE),
  };
}

// Chaves das casas com bomba que a caixa do jogador já ocupa na posição atual
// (inclui a bomba que ele acabou de plantar na própria casa): essas não o bloqueiam.
function bombsOverlapping(room, x, y) {
  const out = new Set();
  const c = boxCells(x, y);
  for (const b of room.bombs) {
    if (b.x >= c.l && b.x <= c.r && b.y >= c.t && b.y <= c.b) out.add(key(b.x, b.y));
  }
  return out;
}

// A caixa do jogador só pode ocupar casas vazias (paredes/tijolos bloqueiam) e
// sem bombas, exceto as já ignoradas (a bomba sob o jogador ao sair dela).
function canOccupy(room, x, y, ignoreBombs) {
  if (x < HALF || y < HALF || x > MAP_W - HALF || y > MAP_H - HALF) return false;
  const c = boxCells(x, y);
  for (let cy = c.t; cy <= c.b; cy++) {
    for (let cx = c.l; cx <= c.r; cx++) {
      if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return false;
      if (room.map[cy][cx] !== T_EMPTY) return false;
      if (bombAt(room, cx, cy) && !(ignoreBombs && ignoreBombs.has(key(cx, cy)))) return false;
    }
  }
  return true;
}

// A caixa do jogador toca alguma casa do conjunto? (chamas, paredes fechadas)
function boxHitsSet(room, p, set) {
  const pos = playerPos(p);
  const c = boxCells(pos.x, pos.y);
  for (let cy = c.t; cy <= c.b; cy++) {
    for (let cx = c.l; cx <= c.r; cx++) if (set.has(key(cx, cy))) return true;
  }
  return false;
}

// Crédito de movimento (px): reabastece na velocidade máxima permitida pelo
// nível de velocidade do jogador, com um pequeno acúmulo para rajadas/atraso.
function refillMoveTokens(p, now) {
  const v = speedPxPerMs(p.speed);
  const cap = v * MOVE_ALLOW_MS + 2;
  const dt = Math.max(0, now - (p.moveTokenAt || now));
  if (p.moveTokens == null) p.moveTokens = cap;
  p.moveTokens = Math.min(cap, p.moveTokens + v * dt);
  p.moveTokenAt = now;
  return cap;
}

// Movimento autoritativo do cliente (por pixel): o jogador local simula a
// posição contínua (60 fps) e envia (x, y) em px. O servidor confere velocidade
// máxima (crédito de movimento), limites, colisão em amostras do trajeto
// (paredes, tijolos e bombas) e aplica a posição, coletando power-ups.
function applyClientMove(room, p, msg, now) {
  const seq = Number(msg.seq);
  if (!Number.isInteger(seq) || seq <= 0 || seq <= p.moveSeq) return false;
  p.moveSeq = seq;

  const x = Number(msg.x), y = Number(msg.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < HALF || y < HALF || x > MAP_W - HALF || y > MAP_H - HALF) return false;

  refillMoveTokens(p, now);
  const dist = Math.hypot(x - p.x, y - p.y);
  if (dist > p.moveTokens + 0.5) return false;

  const ignore = bombsOverlapping(room, p.x, p.y);
  const steps = Math.max(1, Math.ceil(dist / 6));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!canOccupy(room, p.x + (x - p.x) * t, p.y + (y - p.y) * t, ignore)) return false;
  }

  const dir = Number(msg.dir) | 0;
  const prevCx = p.cx, prevCy = p.cy;
  p.moveTokens -= dist;
  p.lastMoveAt = now;
  p.x = x;
  p.y = y;
  if (dir >= 1 && dir <= 4) p.dir = dir;
  const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
  p.cx = tx;
  p.cy = ty;
  p.nx = tx;
  p.ny = ty;
  p.prog = 0;
  if (tx !== prevCx || ty !== prevCy) collectPowerup(room, p, now);
  // v1.4.2: bump = o Boneco de Neve está andando contra uma bomba congelada
  // (a posição x/y não muda nessa mensagem; o empurrão move a bomba).
  if (msg.bump === true || msg.bump === 1) {
    const pushed = tryPushFrozenBomb(room, p, dir, now);
    // Empurrou: manda o estado na hora para os clientes verem a bomba sair.
    if (pushed && pushed.changed) broadcastState(room, now);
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
      collectPowerup(room, p, now);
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

function spawnBomb(room, p, now, kind, x, y, rid) {
  const range = kind === 'nuke' ? nukeRadiusFor(p) : p.range;
  const id = ++bombSeq;
  room.bombs.push({
    id,
    x,
    y,
    ownerId: p.id,
    owner: p,
    kind,
    char: p.char || 'robo',
    range,
    placedAt: now,
    explodeAt: now + FUSE_MS,
    frozenUntil: 0,
    frozenBy: null,
    nextPushAt: 0,
    exploding: false,
    queued: false,
    req: rid,
  });
  p.activeBombs += 1;
  if (isDefaultSlot(kind)) p.activeDefault = (p.activeDefault || 0) + 1;
  if (kind === 'nuke') p.nuke = Math.max(0, (p.nuke || 0) - 1);
  room.fx.push({ k: 'drop', x, y, id: p.id, req: rid, kind, char: p.char || 'robo' });
  return true;
}

function placeBomb(room, p, now, req) {
  if (!p.alive || !p.inRound) return false;
  updateTemporaryBuffs(room, p, now);
  if (p.activeBombs >= MAX_BOMBS) return false;
  // A bomba padrão tem prioridade; quando ela está em recarga, uma bomba do
  // estoque extra (+bomba) é consumida — extras não recarregam. O NUKE só é
  // lançado ao segurar o botão por 0,45 s (placeNuke); o toque rápido planta
  // sempre uma bomba comum.
  let kind;
  if ((p.activeDefault || 0) < 1) kind = 'default';
  else if ((p.extraBombs || 0) > 0) kind = 'extra';
  else return false;
  const [x, y] = nearestCell(p);
  if (room.map[y][x] !== T_EMPTY) return false;
  if (bombAt(room, x, y)) return false;
  if (kind === 'extra') p.extraBombs = Math.max(0, p.extraBombs - 1);
  const rid = Number.isInteger(req) && req > 0 ? req : null;
  return spawnBomb(room, p, now, kind, x, y, rid);
}

// v1.5: valida e planta o NUKE na casa-alvo capturada quando o botão começou a
// ser segurado. O cliente decide o momento (0,45 s); o servidor confere que o
// jogador está vivo, tem NUKE, o slot padrão está livre e o alvo é uma casa
// vazia, sem bomba, a uma distância razoável do jogador.
function nukeTargetCell(room, p, msg) {
  const x = Number(msg && msg.x);
  const y = Number(msg && msg.y);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
  if (room.map[y][x] !== T_EMPTY) return null;
  if (bombAt(room, x, y)) return null;
  const [px, py] = nearestCell(p);
  if (Math.abs(x - px) + Math.abs(y - py) > NUKE_TARGET_MAX_DIST) return null;
  return [x, y];
}

function placeNuke(room, p, now, msg, req) {
  if (!p.alive || !p.inRound) return false;
  updateTemporaryBuffs(room, p, now);
  if ((p.nuke || 0) < 1) return false;
  if ((p.activeDefault || 0) >= 1) return false; // NUKE ocupa o slot da padrão
  if (p.activeBombs >= MAX_BOMBS) return false;
  const target = nukeTargetCell(room, p, msg);
  if (!target) return false;
  const [x, y] = target;
  const rid = Number.isInteger(req) && req > 0 ? req : null;
  return spawnBomb(room, p, now, 'nuke', x, y, rid);
}

function rollPowerup() {
  if (POWERUP_KINDS.length) return POWERUP_KINDS[powerupKindSeq++ % POWERUP_KINDS.length];
  const r = Math.random();
  if (r < 0.34) return 'f';
  if (r < 0.6) return 'b';
  if (r < 0.85) return 's';
  return 'n';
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

function pickFixedWall(room) {
  const walls = interiorFixedWalls(room);
  if (!walls.length) return null;
  return walls[Math.floor(Math.random() * walls.length)];
}

function openFixedWall(room, cell) {
  const ev = room.events;
  const walls = interiorFixedWalls(room);
  if (!walls.length) return false;
  let x, y;
  if (cell && room.map[cell[1]] && room.map[cell[1]][cell[0]] === T_WALL) {
    [x, y] = cell;
  } else {
    [x, y] = walls[Math.floor(Math.random() * walls.length)];
  }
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
    if (b.owner) {
      b.owner.activeBombs = Math.max(0, b.owner.activeBombs - 1);
      if (isDefaultSlot(b.kind)) b.owner.activeDefault = Math.max(0, (b.owner.activeDefault || 0) - 1);
    }
    if (b.frozenBy) {
      const fo = room.players.get(b.frozenBy);
      if (fo && fo.frozenBombId === b.id) fo.frozenBombId = 0;
    }
    return false;
  });
  room.powerups = room.powerups.filter((u) => !sealed.has(key(u.x, u.y)));
  room.flames = room.flames.filter((f) => !sealed.has(key(f.x, f.y)));
  for (const [x, y] of cells) room.map[y][x] = T_WALL;

  for (const p of room.players.values()) {
    if (!p.inRound || !p.alive) continue;
    const here = sealed.has(key(p.cx, p.cy));
    const target = (p.nx !== p.cx || p.ny !== p.cy) && sealed.has(key(p.nx, p.ny));
    if (!here && !target && !boxHitsSet(room, p, sealed)) continue;
    p.alive = false;
    p.inputDir = 0;
    const pos = playerPos(p);
    const dx = Math.floor(pos.x / TILE), dy = Math.floor(pos.y / TILE);
    stopPlayer(p);
    room.fx.push({ k: 'die', x: dx, y: dy, color: p.color, id: p.id, cause: 'wall' });
  }
}

// Próximo anel que o fechamento vai virar parede (sem alterar o estado): fecha
// exatamente 1 bloco de cada lado que ainda pode diminuir (esquerda, direita,
// cima e baixo), sem repetir as quinas. Usado tanto para executar o passo
// quanto para o cliente desenhar o aviso antecipado da área que vai diminuir.
function peekNextShrink(room) {
  const ev = room.events;
  if (!ev || !ev.bounds) return null;
  const b = ev.bounds;
  const target = SHRINK_BOUNDS;
  const sides = [];
  const cells = [];
  const seen = new Set();
  const add = (x, y) => {
    const k = key(x, y);
    if (seen.has(k)) return;
    seen.add(k);
    cells.push([x, y]);
  };
  if (b.l < target.l) {
    sides.push('l');
    for (let y = b.t; y <= b.b; y++) add(b.l, y);
  }
  if (b.r > target.r) {
    sides.push('r');
    for (let y = b.t; y <= b.b; y++) add(b.r, y);
  }
  if (b.t < target.t) {
    sides.push('t');
    for (let x = b.l; x <= b.r; x++) add(x, b.t);
  }
  if (b.b > target.b) {
    sides.push('b');
    for (let x = b.l; x <= b.r; x++) add(x, b.b);
  }
  return cells.length ? { sides, cells } : null;
}

function nextShrinkStep(room) {
  const ev = room.events;
  const b = ev.bounds;
  const target = SHRINK_BOUNDS;
  const next = peekNextShrink(room);
  if (!next) {
    ev.shrinkDone = true;
    ev.nextShrinkAt = null;
    return false;
  }
  const sides = next.sides;
  if (sides.includes('l')) b.l += 1;
  if (sides.includes('r')) b.r -= 1;
  if (sides.includes('t')) b.t += 1;
  if (sides.includes('b')) b.b -= 1;
  sealCells(room, next.cells);
  room.fx.push({ k: 'shrink', cells: next.cells, sides, w: b.r - b.l + 1, h: b.b - b.t + 1 });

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
    const wallsBeforeShrink = ev.nextShrinkAt == null || ev.nextWallAt == null || ev.nextWallAt <= ev.nextShrinkAt;
    // 1) escolhe a parede 1 s antes e guarda para o tremor/aviso do cliente
    if (
      !ev.warnWall &&
      ev.nextWallAt != null &&
      wallsBeforeShrink &&
      interiorFixedWalls(room).length > 0 &&
      now >= ev.nextWallAt - WALL_WARN_MS
    ) {
      const cell = pickFixedWall(room);
      if (cell) ev.warnWall = { x: cell[0], y: cell[1] };
    }
    // 2) no horário marcado a parede avisada some (com VFX de desmanche)
    if (ev.nextWallAt != null && now >= ev.nextWallAt) {
      const cell = ev.warnWall ? [ev.warnWall.x, ev.warnWall.y] : pickFixedWall(room);
      if (cell && openFixedWall(room, cell)) {
        ev.nextWallAt = now + WALL_OPEN_EVERY_MS;
      } else {
        ev.nextWallAt = null;
      }
      ev.warnWall = null;
    }
    if (ev.nextWallAt == null || interiorFixedWalls(room).length === 0) {
      ev.nextWallAt = null;
      ev.warnWall = null;
    }
    if (ev.nextShrinkAt != null && now >= ev.nextShrinkAt) {
      ev.shrinking = true;
      ev.nextWallAt = null;
      ev.warnWall = null;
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
  const preview = !ev.shrinkDone ? peekNextShrink(room) : null;
  const opening = ev.warnWall && ev.nextWallAt != null
    ? { x: ev.warnWall.x, y: ev.warnWall.y, in: Math.max(0, ev.nextWallAt - now) }
    : null;
  return {
    shrinking: ev.shrinking,
    done: ev.shrinkDone,
    wallIn: !ev.shrinking && !ev.shrinkDone && wallsLeft > 0 && ev.nextWallAt != null ? Math.max(0, ev.nextWallAt - now) : null,
    shrinkIn: !ev.shrinkDone && ev.nextShrinkAt != null ? Math.max(0, ev.nextShrinkAt - now) : null,
    opened: ev.wallsOpened,
    w: Math.max(0, b.r - b.l + 1),
    h: Math.max(0, b.b - b.t + 1),
    targetW: SHRINK_W,
    targetH: SHRINK_H,
    // Aviso antecipado para o cliente: área que vai diminuir, parede que vai
    // sumir e janelas de tempo para a intensidade do aviso.
    bounds: { l: b.l, r: b.r, t: b.t, b: b.b },
    nextSides: preview ? preview.sides : null,
    openingWall: opening,
    shrinkStartMs: SHRINK_START_MS,
    shrinkStepMs: SHRINK_STEP_MS,
    shrinkPreviewMs: SHRINK_PREVIEW_MS,
    wallWarnMs: WALL_WARN_MS,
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
    if (bomb.owner) {
      bomb.owner.activeBombs = Math.max(0, bomb.owner.activeBombs - 1);
      if (isDefaultSlot(bomb.kind)) bomb.owner.activeDefault = Math.max(0, (bomb.owner.activeDefault || 0) - 1);
    }
    // v1.4.1: a recarga do Toque Congelante só começa quando a bomba congelada explode.
    if (bomb.frozenBy) {
      const fowner = room.players.get(bomb.frozenBy);
      if (fowner && fowner.frozenBombId === bomb.id) {
        fowner.frozenBombId = 0;
        fowner.abilityReadyAt = now + CHARS.neve.cooldownMs;
      }
    }
    const bchar = bomb.char || (bomb.owner && bomb.owner.char) || 'robo';

    const cells = [];
    const chained = (x, y) => {
      const other = bombAt(room, x, y);
      if (!other || other.exploding) return;
      // Reação em cadeia: a bomba atingida explode na hora (mesmo congelada).
      other.explodeAt = now;
      other.frozenUntil = 0;
      if (!other.queued) {
        other.queued = true;
        queue.push(other);
      }
    };
    if (bomb.kind === 'nuke') {
      // v1.5: NUKE cobre um círculo (raio base 2 + 0,5 por carga de +alcance
      // capturada no lançamento). Paredes fixas e limites só ficam de fora;
      // tijolos são destruídos e bombas no círculo entram em reação em cadeia.
      for (const [dx, dy] of nukeBlastDeltas(bomb.range || NUKE_RADIUS)) {
        const x = bomb.x + dx;
        const y = bomb.y + dy;
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
        const tile = room.map[y][x];
        if (tile === T_WALL) continue;
        if (tile === T_BRICK) {
          cells.push([x, y]);
          destroyBrick(room, x, y, now);
          continue;
        }
        cells.push([x, y]);
        chained(x, y);
      }
    } else {
      cells.push([bomb.x, bomb.y]);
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
            chained(x, y);
            break;
          }
        }
      }
    }

    room.fx.push({ k: 'boom', x: bomb.x, y: bomb.y, range: bomb.range, char: bchar, owner: bomb.ownerId, kind: bomb.kind });
    for (const [x, y] of cells) {
      room.flames.push({ x, y, until: now + FLAME_MS, created: now, char: bchar, owner: bomb.ownerId, boom: bomb.id });
    }
  }
}

function killCheck(room, now) {
  const active = room.flames.filter((f) => f.until > now);
  if (active.length) {
    const byCell = new Map();
    for (const f of active) {
      const k = key(f.x, f.y);
      let list = byCell.get(k);
      if (!list) { list = []; byCell.set(k, list); }
      list.push(f);
    }
    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) continue;
      const pos = playerPos(p);
      const c = boxCells(pos.x, pos.y);
      const hits = [];
      for (let cy = c.t; cy <= c.b; cy++) {
        for (let cx = c.l; cx <= c.r; cx++) {
          const list = byCell.get(key(cx, cy));
          if (list) for (const f of list) hits.push(f);
        }
      }
      if (!hits.length) continue;
      // v1.4.1: as chamas da explosão já absorvida pelo Campo de Força não
      // ferem o Robô; qualquer outra explosão (nova) é letal.
      const grace = p.shieldGraceUntil && now <= p.shieldGraceUntil ? p.shieldGraceBoom : 0;
      const effective = grace ? hits.filter((f) => f.boom !== grace) : hits;
      if (!effective.length) continue;
      if (p.shieldUntil && now < p.shieldUntil && !p.shieldUsed) {
        // O Campo de Força absorve UMA explosão e se estilhaça; as demais
        // explosões (inclusive no mesmo instante) atingem o Robô.
        const boomId = effective[0].boom != null ? effective[0].boom : -1;
        p.shieldUntil = 0;
        p.shieldUsed = true;
        p.shieldGraceBoom = boomId;
        p.shieldGraceUntil = now + FLAME_MS + 150;
        room.fx.push({ k: 'shieldBreak', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
        if (!effective.some((f) => (f.boom != null ? f.boom : -1) !== boomId)) continue;
      }
      p.alive = false;
      p.inputDir = 0;
      const dx = Math.floor(pos.x / TILE), dy = Math.floor(pos.y / TILE);
      stopPlayer(p);
      room.fx.push({ k: 'die', x: dx, y: dy, color: p.color, id: p.id });
    }
    room.powerups = room.powerups.filter((u) => {
      const burned = active.some((f) => f.x === u.x && f.y === u.y && f.created > u.created);
      if (burned) room.fx.push({ k: 'burn', x: u.x, y: u.y });
      return !burned;
    });
  }
}

// ---------------------------------------------------------------------------
// Habilidades ativas dos personagens (v1.4.0)
// - Robô: Campo de força (imune a explosões por 2,5 s; recarga de 9 s).
// - Boneco de Neve: congela uma bomba próxima por 3 s (ela explode ao fim do
//   prazo) e, andando contra ela, empurra a bomba congelada 1 casa a cada 0,75 s.
// - Maga: teleporta até 3 casas na direção do olhar, atravessando paredes,
//   tijolos e bombas (recarga de 8 s).
// ---------------------------------------------------------------------------
function abilityDir(p, msg) {
  const d = Number(msg && msg.dir);
  if (Number.isInteger(d) && d >= 1 && d <= 4) return d;
  if (p.dir >= 1 && p.dir <= 4) return p.dir;
  return 2;
}

// Bomba congelada (ou não congelada, conforme needFrozen) ao alcance dos
// gravetos: a casa do jogador ou uma das 8 vizinhas, priorizando a frente.
function nearbyBomb(room, p, dir, needFrozen, now) {
  const [px, py] = nearestCell(p);
  const [fdx, fdy] = dirDelta(dir);
  const order = [[px + fdx, py + fdy], [px, py]];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      order.push([px + dx, py + dy]);
    }
  }
  const seen = new Set();
  for (const [x, y] of order) {
    const k = key(x, y);
    if (seen.has(k)) continue;
    seen.add(k);
    const b = bombAt(room, x, y);
    if (!b || b.exploding) continue;
    const frozen = b.frozenUntil > now;
    if (needFrozen != null && frozen !== needFrozen) continue;
    return b;
  }
  return null;
}

// v1.4.2: empurrão manual do Boneco de Neve. A bomba congelada só é empurrada
// quando o Boneco de Neve está literalmente andando contra ela: a caixa do
// jogador encostada na casa da bomba e o movimento apontando para essa casa
// (o cliente manda `move` com bump: 1; ficar parado ao lado ou só olhar para
// ela não empurra). Cada empurrão anda 1 bloco e respeita a recarga de 0,75 s
// (pushMs). O Boneco de Neve não entra na casa da bomba nesse instante: no
// próximo quadro ele caminha para a casa que a bomba liberou.
// v1.4.2.6: se a bomba está travada numa quina (casa de destino bloqueada),
// o empurrão desvia para o lado livre conforme o encosto do Boneco de Neve:
// ex. bomba no canto sup. esquerdo, Neve embaixo e mais à esquerda do centro
// da bomba → empurra para a direita.
const CORNER_SIDE_EPS = 1; // px de deslocamento lateral para escolher o lado na quina
function frozenPushTargetFree(room, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return false;
  if (room.map[ty][tx] !== T_EMPTY) return false;
  return !bombAt(room, tx, ty);
}
function tryPushFrozenBomb(room, p, dir, now) {
  if (cleanChar(p.char) !== 'neve') return { ok: false, quiet: true };
  if (dir < 1 || dir > 4) return { ok: false, quiet: true };
  const cfg = CHARS.neve;
  const [dx, dy] = dirDelta(dir);
  const bx = p.cx + dx;
  const by = p.cy + dy;
  const bomb = bombAt(room, bx, by);
  if (!bomb || bomb.exploding || bomb.frozenUntil <= now) return { ok: false, quiet: true };
  // Encostado na borda da casa da bomba (a caixa tem 26 px e o cliente anda em
  // passos de até 1,25 px; 3 px de tolerância para o toque).
  const touching =
    dx > 0 ? p.x + HALF >= bx * TILE - 3 :
    dx < 0 ? p.x - HALF <= (bx + 1) * TILE + 3 :
    dy > 0 ? p.y + HALF >= by * TILE - 3 :
    p.y - HALF <= (by + 1) * TILE + 3;
  if (!touching) return { ok: false, quiet: true };
  if (now < (bomb.nextPushAt || 0)) return { ok: false, quiet: true };
  let pdx = dx;
  let pdy = dy;
  if (!frozenPushTargetFree(room, bx + pdx, by + pdy)) {
    // Quina: escolhe o lado perpendicular oposto ao deslocamento lateral do
    // Boneco de Neve em relação ao centro da bomba (esquerda → direita etc.).
    if (dx === 0) {
      const off = p.x - (bx + 0.5) * TILE;
      if (off < -CORNER_SIDE_EPS) { pdx = 1; pdy = 0; }
      else if (off > CORNER_SIDE_EPS) { pdx = -1; pdy = 0; }
      else return { ok: false, quiet: true };
    } else {
      const off = p.y - (by + 0.5) * TILE;
      if (off < -CORNER_SIDE_EPS) { pdx = 0; pdy = 1; }
      else if (off > CORNER_SIDE_EPS) { pdx = 0; pdy = -1; }
      else return { ok: false, quiet: true };
    }
    if (!frozenPushTargetFree(room, bx + pdx, by + pdy)) return { ok: false, quiet: true };
  }
  const tx = bx + pdx;
  const ty = by + pdy;
  bomb.x = tx;
  bomb.y = ty;
  bomb.nextPushAt = now + cfg.pushMs;
  p.dir = pdx > 0 ? 4 : pdx < 0 ? 3 : pdy > 0 ? 2 : 1;
  room.fx.push({ k: 'push', x: bx, y: by, tx, ty, id: bomb.id, owner: p.id, char: 'neve' });
  return { ok: true, changed: true };
}

function useAbility(room, p, msg, now) {
  if (!p.alive || !p.inRound) return { ok: false, quiet: true };
  updateTemporaryBuffs(room, p, now);
  const char = cleanChar(p.char);
  const cfg = CHARS[char];
  const dir = abilityDir(p, msg);

  if (char === 'neve') {
    // v1.4.2: a habilidade só congela — o empurrão é manual (andando contra a
    // bomba congelada). Enquanto a bomba congelada não explodiu, não dá para
    // congelar outra: a recarga de 5 s só começa no instante em que ela explode.
    if (p.frozenBombId) {
      const cur = room.bombs.find((b) => b.id === p.frozenBombId && !b.exploding);
      if (cur) return { ok: false, code: 'COOLDOWN', msg: 'Aguarde a bomba congelada explodir.' };
      p.frozenBombId = 0;
    }
    if (now < (p.abilityReadyAt || 0)) {
      return { ok: false, code: 'COOLDOWN', msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).` };
    }
    const target = nearbyBomb(room, p, dir, false, now);
    if (!target) return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba para congelá-la.' };
    target.frozenUntil = now + cfg.freezeMs;
    target.explodeAt = now + cfg.freezeMs; // após o prazo congelada, explode na hora
    target.frozenBy = p.id;
    target.nextPushAt = 0; // o primeiro empurrão (andando contra ela) sai na hora
    p.frozenBombId = target.id;
    p.dir = dir;
    room.fx.push({ k: 'freeze', x: target.x, y: target.y, id: target.id, owner: p.id, char: 'neve', ms: cfg.freezeMs });
    return { ok: true, changed: true };
  }

  if (now < (p.abilityReadyAt || 0)) {
    return { ok: false, code: 'COOLDOWN', msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).` };
  }

  if (char === 'robo') {
    p.shieldUntil = now + cfg.shieldMs;
    p.shieldUsed = false;
    p.shieldGraceBoom = 0;
    p.shieldGraceUntil = 0;
    p.abilityReadyAt = now + cfg.cooldownMs;
    p.dir = dir;
    room.fx.push({ k: 'ability', ability: 'shield', kind: 'shield', x: p.cx, y: p.cy, px: p.x, py: p.y, id: p.id, char: 'robo', ms: cfg.shieldMs });
    return { ok: true, changed: true };
  }

  // Maga: teleporte até 3 casas na direção escolhida, atravessando obstáculos.
  const [px, py] = nearestCell(p);
  const [dx, dy] = dirDelta(dir);
  let tx = null;
  let ty = null;
  for (let i = 1; i <= cfg.range; i++) {
    const x = px + dx * i;
    const y = py + dy * i;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
    if (room.map[y][x] === T_EMPTY && !bombAt(room, x, y)) {
      tx = x;
      ty = y;
    }
  }
  if (tx == null || ty == null) {
    return { ok: false, code: 'NO_SPACE', msg: 'Não há para onde teleportar nessa direção.' };
  }
  const fromX = p.x;
  const fromY = p.y;
  p.x = (tx + 0.5) * TILE;
  p.y = (ty + 0.5) * TILE;
  p.cx = tx;
  p.cy = ty;
  p.nx = tx;
  p.ny = ty;
  p.prog = 0;
  p.dir = dir;
  p.inputDir = 0;
  p.tapDir = 0;
  p.tapUntil = 0;
  p.lastMoveAt = now;
  p.moveTokens = speedPxPerMs(p.speed) * MOVE_ALLOW_MS + 2;
  p.moveTokenAt = now;
  p.teleportSeq = (p.teleportSeq || 0) + 1;
  p.abilityReadyAt = now + cfg.cooldownMs;
  room.fx.push({ k: 'blink', fx: fromX, fy: fromY, x: p.x, y: p.y, tx, ty, dir, id: p.id, char: 'maga', tp: p.teleportSeq });
  collectPowerup(room, p, now);
  return { ok: true, changed: true };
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
    players: sortedPlayers(room).map((p) => {
      updateTemporaryBuffs(room, p, now);
      const pos = playerPos(p);
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        char: p.char || 'robo',
        bot: p.isBot,
        botLevel: p.isBot ? p.botLevel : undefined,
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
        // posição contínua em px (centro) — humanos andam por pixel; bots derivam da grade
        x: Math.round(pos.x * 100) / 100,
        y: Math.round(pos.y * 100) / 100,
        dir: p.dir,
        seq: p.moveSeq,
        // Bombas: 1 padrão (recarrega) + estoque de extras (+bomba, não recarrega)
        bombs: 1 + (p.extraBombs || 0),
        extra: p.extraBombs || 0,
        // v1.5: cargas de NUKE armadas (a próxima bomba padrão vira NUKE)
        nuke: p.nuke || 0,
        active: p.activeBombs,
        activeDefault: p.activeDefault || 0,
        // Poderes temporários: range/speed efetivos e tempo restante (ms)
        range: p.range,
        rangeLeft: p.rangeUntil ? Math.max(0, p.rangeUntil - now) : 0,
        speed: p.speed,
        speedLeft: p.speedUntil ? Math.max(0, p.speedUntil - now) : 0,
        // Habilidade ativa
        abilityCd: Math.max(0, (p.abilityReadyAt || 0) - now),
        shieldLeft: p.shieldUntil ? Math.max(0, p.shieldUntil - now) : 0,
        freezing: !!p.frozenBombId,
        // v1.4.1: epoch de teleporte — quando muda, o cliente adota a posição do
        // servidor na hora (corrige o Salto Arcano que ficava preso no lugar antigo).
        tp: p.teleportSeq || 0,
      };
    }),
    bombs: room.bombs.map((b) => {
      const frozen = !!b.frozenUntil && b.frozenUntil > now;
      return {
        id: b.id,
        x: b.x,
        y: b.y,
        left: Math.max(0, b.explodeAt - now),
        range: b.range,
        owner: b.ownerId,
        req: b.req != null ? b.req : undefined,
        kind: b.kind || 'default',
        char: b.char || (b.owner && b.owner.char) || 'robo',
        frozen,
        frozenLeft: frozen ? Math.max(0, b.frozenUntil - now) : 0,
      };
    }),
    flames: room.flames.map((f) => ({ x: f.x, y: f.y, left: Math.max(0, f.until - now), char: f.char || 'robo' })),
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
  for (const sp of room.spectators.values()) {
    if (sp.ws && sp.ws.readyState === 1) {
      try { sp.ws.send(data); } catch (_) { /* ignora */ }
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
    // 0) buffs temporários: +alcance (10 s) e +velocidade (7 s) voltam ao base
    for (const p of room.players.values()) updateTemporaryBuffs(room, p, now);

    // 1) movimento: humanos são simulados no próprio cliente (mensagem 'move'); bots aqui
    for (const p of room.players.values()) {
      if (p.isBot && p.inRound && p.alive) updateMovement(room, p, now, dt);
    }

    // 1.5) v1.4.2: sem empurrão automático — o Boneco de Neve só empurra a
    // bomba congelada andando contra ela (tratado em applyClientMove/bump).

    // 2) chamas expiradas + explosões
    room.flames = room.flames.filter((f) => f.until > now);
    processExplosions(room, now);

    // 3) mortes e powerups queimados
    killCheck(room, now);

    // 3.2) Campo de Força que esgotou o tempo limite (sem ser estilhaçado)
    for (const p of room.players.values()) {
      if (p.shieldUntil && now >= p.shieldUntil) {
        p.shieldUntil = 0;
        if (p.inRound && p.alive) {
          const pos = playerPos(p);
          room.fx.push({ k: 'shieldEnd', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
        }
      }
    }

    // 3.5) eventos da arena: paredes fixas somem e a área fecha até 5x5
    updateArenaEvents(room, now);

    // 4) fim de rodada?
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
        // v1.4.1: ao fim da partida cada bot tem chance de trocar de personagem.
        for (const p of room.players.values()) {
          if (!p.isBot) continue;
          if (Math.random() < BOT_CHAR_SWAP_CHANCE) p.char = randomOtherChar(p.char);
        }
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
    if (b.kind === 'nuke') {
      // v1.5: área de explosão do NUKE é o círculo do raio da bomba (paredes
      // fixas e limites ficam de fora; tijolos e casas além deles são atingidos).
      for (const [dx, dy] of nukeBlastDeltas(b.range || NUKE_RADIUS)) {
        const x = b.x + dx;
        const y = b.y + dy;
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
        if (room.map[y][x] === T_WALL) continue;
        if (t < d[y][x]) d[y][x] = t;
      }
      continue;
    }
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
  const nukeNext = (p.nuke || 0) > 0 && (p.activeDefault || 0) < 1;
  const ghost = {
    x: p.cx,
    y: p.cy,
    range: nukeNext ? nukeRadiusFor(p) : p.range,
    explodeAt: now + FUSE_MS,
    kind: nukeNext ? 'nuke' : 'default',
  };
  const danger = dangerMap(room, ghost, now);
  const stepMs = stepMsForPlayer(p);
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
  const stepMs = stepMsForPlayer(p);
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

function botNavigate(room, p, danger, lv) {
  const cfg = lv || BOT_LEVELS.medium;
  // casas adjacentes a inimigos também são alvos (para chegar perto e cercar)
  const enemyAdj = new Set();
  if (cfg.chase > 0) {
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
      if (enemyAdj.has(key(cur.x, cur.y))) score = Math.min(score, cur.d * (0.55 + cfg.chase * 0.6) + 1);
      if (score < Infinity) {
        const s = score + Math.random() * cfg.jitter;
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
  const lv = BOT_LEVELS[p.ai.level] || BOT_LEVELS.medium;
  const danger = dangerMap(room, null, now);
  const here = danger[p.cy][p.cx];
  if (here !== Infinity) {
    // Fácil às vezes entra em pânico e corre para uma saída errada.
    if (lv.escapeSlip && Math.random() < lv.escapeSlip) {
      const opts = [];
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = p.cx + dx;
        const ny = p.cy + dy;
        if (nx >= 0 && ny >= 0 && nx < COLS && ny < ROWS && room.map[ny][nx] === T_EMPTY && !bombAt(room, nx, ny)) opts.push(dir);
      }
      p.inputDir = opts.length ? opts[Math.floor(Math.random() * opts.length)] : botEscapeDir(room, p, now, danger);
      return;
    }
    p.inputDir = botEscapeDir(room, p, now, danger);
    return;
  }
  if (
    now >= p.ai.bombCooldown &&
    canPlantBomb(p) &&
    p.activeBombs < MAX_BOMBS &&
    botWantsBomb(room, p) &&
    Math.random() < lv.bombChance &&
    canBombSafely(room, p, now)
  ) {
    if (placeBomb(room, p, now)) {
      p.ai.bombCooldown = now + lv.cdMin + Math.random() * (lv.cdMax - lv.cdMin);
      const after = dangerMap(room, null, now);
      p.inputDir = botEscapeDir(room, p, now, after);
      return;
    }
  }
  p.inputDir = botNavigate(room, p, danger, lv);
}

// ---------------------------------------------------------------------------
// WebSocket: conexões e mensagens
// ---------------------------------------------------------------------------
const wss = new WebSocketServer({ server, maxPayload: 4096 });

function attachWs(ws, room, p) {
  ws.roomCode = room.code;
  ws.pid = p.id;
  ws.role = 'player';
  ws.pendingReq = null;
  ws.pendingRoom = null;
}

function joinedPayload(room, p) {
  const isHost = room.hostId === p.id;
  return {
    t: 'joined',
    you: { id: p.id, host: isHost },
    ...roomInfo(room, isHost ? { forHost: true } : undefined),
  };
}

function normalizeCode(raw) {
  return typeof raw === 'string' ? raw.trim().toUpperCase().slice(0, 8) : '';
}

function watchBlockReason(room) {
  if (!room.settings.allowSpectators) {
    return { code: 'WATCH_OFF', msg: 'Esta sala não permite espectadores.' };
  }
  if (room.phase === 'lobby') {
    return { code: 'NOT_LIVE', msg: 'A partida ainda não começou nesta sala.' };
  }
  if (room.spectators.size >= MAX_SPECTATORS) {
    return { code: 'WATCH_FULL', msg: 'Limite de espectadores atingido nesta sala.' };
  }
  return null;
}

function notifyHostOfRequest(room, req) {
  const host = room.hostId ? room.players.get(room.hostId) : null;
  if (!host || host.isBot || !host.ws) return;
  send(host.ws, {
    t: 'joinRequest',
    id: req.id,
    pid: req.pid,
    name: req.name,
    as: req.as,
    at: req.createdAt,
  });
}

// Pedido de entrada (jogar ou assistir) em sala privada: fica pendente até o
// anfitrião responder com 'joinDecision'.
function addJoinRequest(room, ws, pid, name, as, now, char) {
  const req = { id: 'req-' + (++reqSeq), pid, name, ws, as, char: cleanChar(char), createdAt: now };
  ws.pendingReq = req.id;
  ws.pendingRoom = room.code;
  room.joinRequests.set(req.id, req);
  send(ws, { t: 'requestSent', id: req.id, code: room.code, as });
  notifyHostOfRequest(room, req);
  broadcastRoom(room);
  return req;
}

function cancelPendingForWs(ws, notifyMsg) {
  const code = ws.pendingRoom;
  const id = ws.pendingReq;
  ws.pendingReq = null;
  ws.pendingRoom = null;
  if (!code || !id) return;
  const room = rooms.get(code);
  if (!room) return;
  const req = room.joinRequests.get(id);
  if (!req || req.ws !== ws) return;
  room.joinRequests.delete(id);
  if (notifyMsg) send(ws, notifyMsg);
  broadcastRoom(room);
}

function cancelRoomRequests(room, notifyMsg) {
  const list = [...room.joinRequests.values()];
  room.joinRequests.clear();
  for (const req of list) {
    if (!req.ws) continue;
    if (req.ws.pendingReq === req.id) {
      req.ws.pendingReq = null;
      req.ws.pendingRoom = null;
    }
    if (notifyMsg) send(req.ws, notifyMsg);
  }
}

function attachNewPlayer(room, ws, pid, name, now, char) {
  const p = addHuman(room, pid, name, ws, char);
  if (!p) return null;
  if (room.phase !== 'lobby') {
    p.waiting = true;
    p.inRound = false;
    p.alive = false;
  }
  attachWs(ws, room, p);
  send(ws, joinedPayload(room, p));
  broadcastRoom(room);
  if (room.phase !== 'lobby') sendStateTo(ws, room, now);
  return p;
}

function removePlayer(room, p) {
  if (!room.players.has(p.id)) return;
  clearSwapRequestsFor(room, p.id);
  room.players.delete(p.id);
  if (room.hostId === p.id) {
    const humans = [...room.players.values()].filter((q) => !q.isBot);
    const next = humans.find((q) => q.connected) || humans[0] || null;
    room.hostId = next ? next.id : null;
  }
  const anyHuman = [...room.players.values()].some((q) => !q.isBot);
  if (!anyHuman) {
    rooms.delete(room.code);
    kickAllSpectators(room, 'ROOM_CLOSED', 'A sala foi encerrada.');
    cancelRoomRequests(room, { t: 'error', code: 'ROOM_CLOSED', msg: 'A sala foi encerrada.' });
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
      const room = createRoom(makeCode(), msg.settings);
      const p = addHuman(room, pid, name, ws, cleanChar(msg.char));
      attachWs(ws, room, p);
      send(ws, joinedPayload(room, p));
      broadcastRoom(room);
      return;
    }

    case 'join': {
      if (ws.roomCode) return;
      const code = normalizeCode(msg.room);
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

      if (!room.settings.allowJoin) {
        send(ws, { t: 'error', code: 'JOIN_BLOCKED', msg: 'A entrada de novos jogadores está bloqueada nesta sala.' });
        return;
      }
      if (room.players.size >= MAX_PLAYERS || freeSlot(room) === -1) {
        send(ws, { t: 'error', code: 'FULL', msg: 'Sala cheia (máximo 4 jogadores).' });
        return;
      }
      const name = cleanName(msg.name);
      const char = cleanChar(msg.char);
      if (room.settings.visibility === 'private') {
        if (ws.pendingReq) cancelPendingForWs(ws, null);
        addJoinRequest(room, ws, pid, name, 'player', now, char);
        return;
      }
      attachNewPlayer(room, ws, pid, name, now, char);
      return;
    }

    case 'spectate': {
      if (ws.roomCode) return;
      const code = normalizeCode(msg.room);
      const room = rooms.get(code);
      if (!room) {
        send(ws, { t: 'error', code: 'NO_ROOM', msg: 'Sala não encontrada.' });
        return;
      }
      const why = watchBlockReason(room);
      if (why) {
        send(ws, { t: 'error', code: why.code, msg: why.msg });
        return;
      }
      if (room.settings.visibility === 'private') {
        if (ws.pendingReq) cancelPendingForWs(ws, null);
        addJoinRequest(room, ws, null, cleanName(msg.name), 'spectator', now);
        return;
      }
      addSpectator(room, ws, msg.name);
      return;
    }
  }

  // Demais mensagens exigem um jogador já conectado a uma sala.
  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  if (!room) return;

  // Espectador só pode sair.
  if (ws.role === 'spectator') {
    if (msg.t === 'leave') {
      detachSpectator(ws);
      broadcastRoom(room);
      send(ws, { t: 'left' });
    }
    return;
  }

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
      const wantSlot = Number.isInteger(msg.slot) ? msg.slot : undefined;
      if (wantSlot !== undefined && [...room.players.values()].some((q) => q.slot === wantSlot)) {
        send(ws, { t: 'error', msg: 'Essa vaga já está ocupada.' });
        return;
      }
      const added = addBot(room, { slot: wantSlot, level: msg.difficulty || msg.level });
      if (!added) {
        send(ws, { t: 'error', msg: 'Não há vaga livre para o bot.' });
        return;
      }
      broadcastRoom(room);
      return;
    }

    case 'removeBot': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      const bot = room.players.get(String(msg.id));
      if (bot && bot.isBot) {
        clearSwapRequestsFor(room, bot.id);
        room.players.delete(bot.id);
        broadcastRoom(room);
      }
      return;
    }

    // v1.5.3: o anfitrião pode remover um jogador humano da sala no lobby,
    // como já faz com os bots. O removido recebe 'kicked' e a vaga é liberada.
    case 'removePlayer': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      const target = room.players.get(String(msg.id));
      if (!target || target.isBot || target.id === p.id) return;
      const tws = target.ws;
      target.ws = null;
      target.connected = false;
      if (tws) {
        if (tws.roomCode === room.code) tws.roomCode = null;
        if (tws.pid === target.id) tws.pid = null;
        if (tws.role === 'player') tws.role = null;
        send(tws, { t: 'kicked', code: 'REMOVED', msg: 'Você foi removido da sala pelo anfitrião.' });
        try { tws.close(4002, 'Removido da sala'); } catch (_) { /* ignora */ }
      }
      removePlayer(room, target);
      return;
    }

    case 'setBotLevel': {
      // v1.4.2.6: clicar no ícone do bot (no card) troca a dificuldade dele sem
      // remover/recriar; qualquer jogador do lobby pode fazer isso.
      if (room.phase !== 'lobby') return;
      const bot = room.players.get(String(msg.id));
      if (!bot || !bot.isBot) return;
      const level = cleanBotLevel(msg.difficulty || msg.level);
      if (bot.botLevel === level) return;
      bot.botLevel = level;
      broadcastRoom(room);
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

    case 'swapSlot': {
      if (!p.ws) return;
      requestSlotSwap(room, p, Number(msg.slot), now);
      return;
    }

    case 'swapDecision': {
      answerSlotSwap(room, p, msg);
      return;
    }

    case 'moveSlot': {
      // v1.4.2: arrastar um card para uma vaga livre (move) ou sobre outro
      // card (troca de lugar). O anfitrião arrasta qualquer card (o próprio,
      // o de outro jogador ou o de um bot); os demais só arrastam o próprio.
      if (room.phase !== 'lobby') {
        send(ws, { t: 'error', code: 'MOVE_LOBBY', msg: 'Só dá para mover os cards na sala de espera.' });
        return;
      }
      const target = room.players.get(String(msg.id));
      const slot = Number(msg.slot);
      if (!target || !Number.isInteger(slot) || slot < 0 || slot >= MAX_PLAYERS) return;
      if (room.hostId !== p.id && target.id !== p.id) {
        send(ws, { t: 'error', code: 'MOVE_HOST', msg: 'Só o anfitrião pode mover o card de outro jogador.' });
        return;
      }
      if (target.slot === slot) return;
      const occupant = [...room.players.values()].find((q) => q.slot === slot);
      if (occupant) {
        dragCardToOccupied(room, p, target, occupant, now);
        return;
      }
      if (movePlayerToSlot(room, target, slot)) {
        broadcastRoom(room);
        send(ws, { t: 'slotMoved', id: target.id, name: target.name, slot, color: target.color });
      }
      return;
    }

    case 'char': {
      if (room.phase !== 'lobby') {
        send(p.ws, { t: 'error', code: 'CHAR_LOBBY', msg: 'Escolha o personagem na sala de espera.' });
        return;
      }
      const next = cleanChar(msg.char);
      if (next === p.char) return;
      p.char = next;
      broadcastRoom(room);
      return;
    }

    case 'ability': {
      if (room.phase !== 'playing' || !p.inRound || !p.alive) return;
      const res = useAbility(room, p, msg, now);
      if (res && res.ok) {
        if (res.changed) broadcastState(room, now);
      } else if (res && !res.quiet) {
        send(p.ws, { t: 'abilityDenied', code: res.code || 'NO_ABILITY', msg: res.msg || 'Não foi possível usar a habilidade.' });
      }
      return;
    }

    case 'bomb': {
      const req = Number.isInteger(msg.req) && msg.req > 0 ? msg.req : null;
      const deny = () => {
        if (req != null) send(p.ws, { t: 'bombDenied', req });
      };
      if (room.phase !== 'playing' || !p.inRound || !p.alive) {
        deny();
        return;
      }
      // O servidor é a autoridade: valida a bomba e a explosão. A bomba é
      // validada/plantada na hora (sem esperar o próximo tick) e confirmada no
      // snapshot imediato; o cliente a antecipa localmente (render + cooldown).
      if (placeBomb(room, p, now, req)) broadcastState(room, now);
      else deny();
      return;
    }

    case 'nuke': {
      // v1.5: lançamento do NUKE (segurar o botão por 0,45 s no cliente). O
      // servidor só valida (vivo, tem NUKE, slot padrão livre, alvo razoável).
      const req = Number.isInteger(msg.req) && msg.req > 0 ? msg.req : null;
      const deny = () => {
        if (req != null) send(p.ws, { t: 'bombDenied', req });
      };
      if (room.phase !== 'playing' || !p.inRound || !p.alive) {
        deny();
        return;
      }
      if (placeNuke(room, p, now, msg, req)) broadcastState(room, now);
      else deny();
      return;
    }

    case 'settings': {
      if (room.hostId !== p.id) return;
      const raw = msg.settings && typeof msg.settings === 'object' ? msg.settings : msg;
      const next = { ...room.settings };
      if (raw.visibility !== undefined) next.visibility = cleanVisibility(raw.visibility);
      if (raw.allowSpectators !== undefined) next.allowSpectators = raw.allowSpectators !== false;
      if (raw.allowJoin !== undefined) next.allowJoin = raw.allowJoin !== false;
      const turnedOff = room.settings.allowSpectators && !next.allowSpectators;
      room.settings = next;
      if (turnedOff) {
        kickAllSpectators(room, 'WATCH_OFF', 'O anfitrião desativou os espectadores nesta sala.');
      }
      broadcastRoom(room);
      return;
    }

    case 'joinDecision': {
      if (room.hostId !== p.id) return;
      const req = room.joinRequests.get(String(msg.id));
      if (!req) return;
      room.joinRequests.delete(req.id);
      const rws = req.ws;
      if (rws) {
        if (rws.pendingReq === req.id) {
          rws.pendingReq = null;
          rws.pendingRoom = null;
        }
        if (rws.readyState !== 1) {
          broadcastRoom(room);
          return;
        }
      }
      const accept = msg.accept === true;
      if (!accept) {
        send(rws, {
          t: 'error',
          code: 'DENIED',
          msg: req.as === 'spectator'
            ? 'O anfitrião não autorizou a transmissão.'
            : 'O anfitrião não autorizou sua entrada na sala.',
        });
        broadcastRoom(room);
        return;
      }
      if (req.as === 'spectator') {
        const why = rws.roomCode ? { code: 'DENIED', msg: 'Não foi possível assistir agora.' } : watchBlockReason(room);
        if (why) {
          if (rws) send(rws, { t: 'error', code: why.code, msg: why.msg });
        } else {
          addSpectator(room, rws, req.name);
        }
        broadcastRoom(room);
        return;
      }
      if (rws.roomCode) {
        // já está em outra sala; apenas ignora
      } else if (!room.settings.allowJoin) {
        send(rws, { t: 'error', code: 'JOIN_BLOCKED', msg: 'A entrada de novos jogadores está bloqueada nesta sala.' });
      } else if (room.players.size >= MAX_PLAYERS || freeSlot(room) === -1) {
        send(rws, { t: 'error', code: 'FULL', msg: 'Sala cheia (máximo 4 jogadores).' });
      } else if (room.players.has(req.pid)) {
        send(rws, { t: 'error', code: 'DENIED', msg: 'Este nome de jogador já está em uso na sala.' });
      } else {
        attachNewPlayer(room, rws, req.pid, req.name, now, req.char);
      }
      broadcastRoom(room);
      return;
    }

    case 'rename': {
      const name = cleanName(msg.name);
      if (name === p.name) return;
      p.name = name;
      broadcastRoom(room);
      if (room.phase === 'playing' || room.phase === 'roundEnd') broadcastState(room, now);
      return;
    }

    case 'ping': {
      send(ws, { t: 'pong' });
      return;
    }
  }
}

function handleClose(ws) {
  if (ws.role === 'spectator') {
    const code = ws.roomCode;
    detachSpectator(ws);
    const r = code ? rooms.get(code) : null;
    if (r) broadcastRoom(r);
    return;
  }
  cancelPendingForWs(ws, null);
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

