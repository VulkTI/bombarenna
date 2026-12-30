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
const { rules: RULES, maps: MAP_REGISTRY } = require('./shared');
const createArenaEvents = require('./src/server/arena-events.js');

// A partir da V1.8.0 nenhum mapa fica bloqueado: Campos Gramados foi liberado
// para todos os jogadores (o bloqueio por ambiente do Render, da V1.7, foi
// removido). `lockedMapIds` continua no /healthz e no /api/maps (vazio) para
// compatibilidade, e o servidor ainda respeita a lista caso volte a ter algum.
const LOCKED_MAP_IDS = [];
function isMapLocked(id) {
  return LOCKED_MAP_IDS.includes(id);
}
function allowedMapId(id) {
  const clean = MAP_REGISTRY.cleanMapId(id);
  return isMapLocked(clean) ? MAP_REGISTRY.DEFAULT_MAP_ID : clean;
}

// ---------------------------------------------------------------------------
// Constantes do jogo (tabuleiro e regras compartilhadas em shared/rules.js)
// ---------------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
const COLS = RULES.COLS;
const ROWS = RULES.ROWS;
const MATCH_TARGET = RULES.MATCH_TARGET;
const MAX_PLAYERS = RULES.MAX_PLAYERS;
const T_EMPTY = 0;
const T_WALL = 1;
const T_BRICK = 2;

// Os tempos abaixo valem como padrão do jogo; ARENA_* permite encurtá-los
// apenas nos testes (o /healthz continua informando os valores efetivos).
let FUSE_MS = 2200;               // tempo até a bomba explodir (ARENA_FUSE_MS nos testes)
const FLAME_MS = Math.max(20, envNumber('ARENA_FLAME_MS', 480));           // duração das chamas
const ROUND_DELAY_MS = envNumber('ARENA_ROUND_DELAY_MS', 5200);           // intervalo entre rodadas
const TICK_MS = Math.max(10, envNumber('ARENA_TICK_MS', 50));              // 20 ticks por segundo
const GRACE_MS = envNumber('ARENA_GRACE_MS', 25000);          // tempo para reconectar após cair

const STEP_BASE = Math.max(10, envNumber('ARENA_STEP_BASE', 300));           // ms por casa no nível de velocidade 0
const STEP_FACTOR = 0.86;        // redução por nível de velocidade
// v1.5: acúmulos de power-ups limitados a 3x (exceto +bomba, que continua
// guardando até MAX_EXTRAS). +alcance base é 1, então o efetivo máximo é 4.
const MAX_SPEED = 3;
const MAX_RANGE_STACKS = 3;
const MAX_RANGE = 1 + MAX_RANGE_STACKS;
const MAX_BOMBS = 6;
const MAX_EXTRAS = MAX_BOMBS - 1; // bombas extras que podem ficar guardadas
// v1.5: NUKE substitui a bomba padrão. O jogador segura o botão por 0,45 s para
// lançá-la no ponto exato (em px) onde começou a segurar; a explosão cobre um
// círculo de raio 2 casas, que cresce +0,25 casa por carga de +alcance ativa no
// lançamento (máx. 2,75 com 3 cargas). A cobertura é medida do centro exato do
// NUKE (px) até o centro de cada casa: a casa entra se a distância for <= raio*TILE.
const MAX_NUKE_STACKS = 3;
const NUKE_RADIUS = 2;
const NUKE_RADIUS_STEP = 0.25;
const NUKE_RADIUS_MAX = NUKE_RADIUS + NUKE_RADIUS_STEP * MAX_RANGE_STACKS; // 2.75
const NUKE_HOLD_MS = 450;
const NUKE_TARGET_MAX_DIST = 6;  // distância máx. (Manhattan) entre jogador e alvo
const NUKE_BLAST_CACHE = new Map();
const NUKE_BLAST_CACHE_MAX = 600;
// Casas cobertas pelo NUKE com centro exato (ex, ey em px) e raio em casas:
// inclui (x, y) se o centro da casa ((x+0.5)*TILE, (y+0.5)*TILE) estiver a uma
// distância <= raio*TILE + epsilon do centro do NUKE. Paredes fixas (T_WALL)
// ficam de fora quando o mapa é informado; tijolos e casas livres entram.
// Centralizado no meio da casa o resultado é idêntico ao círculo por deslocamento
// de casas (raio 2 = 13 casas); deslocado, o formato muda (ex.: centro na quina
// da casa: 12 casas no raio 2 e 24 no raio 2,75).
function nukeBlastCellsAt(ex, ey, radius, map) {
  const r = Number(radius) > 0 ? Number(radius) : NUKE_RADIUS;
  const lim = r * TILE + 1e-6;
  const c0x = Math.floor(ex / TILE);
  const c0y = Math.floor(ey / TILE);
  const cacheKey = map ? '' : r.toFixed(3) + '|' + ex.toFixed(2) + '|' + ey.toFixed(2);
  let cells = map ? null : NUKE_BLAST_CACHE.get(cacheKey);
  if (cells) return cells;
  cells = [];
  const span = Math.ceil(r) + 1;
  const y0 = Math.max(0, c0y - span);
  const y1 = Math.min(ROWS - 1, c0y + span);
  const x0 = Math.max(0, c0x - span);
  const x1 = Math.min(COLS - 1, c0x + span);
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5) * TILE - ey;
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5) * TILE - ex;
      if (dx * dx + dy * dy > lim * lim) continue;
      if (map && map[y][x] === T_WALL) continue;
      cells.push([x, y]);
    }
  }
  if (!map) {
    if (NUKE_BLAST_CACHE.size >= NUKE_BLAST_CACHE_MAX) NUKE_BLAST_CACHE.clear();
    NUKE_BLAST_CACHE.set(cacheKey, cells);
  }
  return cells;
}
function nukeRadiusFor(p) {
  const range = p && Number.isFinite(Number(p.range)) ? Number(p.range) : 1;
  const stacks = Math.max(0, Math.min(MAX_RANGE_STACKS, Math.round(range) - 1));
  return NUKE_RADIUS + NUKE_RADIUS_STEP * stacks;
}
// Centro do NUKE em px: a bomba comum fica sempre no centro da casa atual
// (x, y) — inclusive depois de empurrada congelada pelo Boneco de Neve —;
// só o NUKE usa o ponto exato em px (ex, ey) capturado no lançamento.
function bombCenter(b) {
  const nuke = !!b && b.kind === 'nuke';
  const ex = nuke && Number.isFinite(b.ex) ? b.ex : (b.x + 0.5) * TILE;
  const ey = nuke && Number.isFinite(b.ey) ? b.ey : (b.y + 0.5) * TILE;
  return { ex, ey };
}
let POWERUP_CHANCE = 0.36;

// Movimento contínuo (por pixel): cada jogador tem uma caixa de colisão
// quadrada centrada em (x, y). A velocidade percebida é a mesma de antes:
// uma casa (TILE px) a cada stepMsFor(speed) ms.
const TILE = RULES.TILE;
const HALF = 13;                 // meia largura da caixa de colisão (px)
const MAP_W = COLS * TILE;
const MAP_H = ROWS * TILE;
// Cobertura do NUKE centralizado no meio de uma casa (raio base 2 = 13 casas).
// Usada no /healthz e como referência de compatibilidade com o formato antigo.
const NUKE_BLAST_CENTERED = nukeBlastCellsAt(Math.floor(COLS / 2) * TILE + TILE / 2, Math.floor(ROWS / 2) * TILE + TILE / 2, NUKE_RADIUS);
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

// Borboleta Ladra de Bombas: ARENA_THIEF_AT_MS=3000,9000 força o cronograma
// (ms desde o início da rodada) e ARENA_THIEF_BUTTERFLY=0..4 escolhe a
// borboleta do cenário — só para testes determinísticos; sem as envs cada
// sala usa um saco embaralhado (RULES.thiefButterflyBag) que reveza as 5
// borboletas sem repetir a anterior (todas em até 5 rodadas).
const THIEF_TEST_AT_MS = String(process.env.ARENA_THIEF_AT_MS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '')
  .map((s) => Number(s))
  .filter((v) => Number.isFinite(v) && v >= 0)
  .sort((a, b) => a - b);
const THIEF_TEST_BUTTERFLY = (() => {
  const n = Number(process.env.ARENA_THIEF_BUTTERFLY);
  return Number.isInteger(n) && n >= 0 && n < RULES.THIEF_BUTTERFLIES ? n : null;
})();
// ARENA_THIEF_VISIT_AT_MS=4000,16000 força as visitas casuais (ms desde o
// início da rodada) e ARENA_THIEF_VISIT_MS=11000 define a duração delas —
// também só para testes determinísticos; sem as envs vale o cronograma
// semeado de buildThiefVisitSchedule.
const THIEF_TEST_VISIT_AT_MS = String(process.env.ARENA_THIEF_VISIT_AT_MS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '')
  .map((s) => Number(s))
  .filter((v) => Number.isFinite(v) && v >= 0)
  .sort((a, b) => a - b);
const THIEF_TEST_VISIT_MS = Math.max(2000, Math.min(60000, envNumber('ARENA_THIEF_VISIT_MS', 11000)));

// Habilidades ativas e tempos de cada personagem (v1.4.0).
// Os padrões são os do jogo; ARENA_* permite encurtar cooldowns em testes.
const CHARS = {
  robo: {
    id: 'robo',
    ability: 'shield',
    shieldMs: Math.max(100, envNumber('ARENA_SHIELD_MS', 2500)),
    cooldownMs: Math.max(100, envNumber('ARENA_ROBO_CD_MS', 5000)),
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
  // v1.9: Lançador — pega uma bomba comum próxima, mira e arremessa.
  // v1.9.1: alcance em raio circular (distância euclidiana) de até 3 casas.
  lancador: {
    id: 'lancador',
    ability: 'throw',
    range: 3,
    minFuseMs: Math.max(0, envNumber('ARENA_LANCADOR_MIN_FUSE_MS', 1000)),
    // v1.9: velocidade fixa do voo em px/ms — a duração cresce com a distância.
    flightSpeed: Math.max(0, envNumber('ARENA_LANCADOR_FLIGHT_SPEED', 0.25)),
    cooldownMs: Math.max(0, envNumber('ARENA_LANCADOR_CD_MS', 7000)),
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

// Eventos da arena (cronograma derivado do tempo limite em shared/rules.js):
// fechamento em anéis de T/3 a 2T/3 e o evento especial do mapa (Raio da
// Arena Voltaica) com a 1ª marcação em T/4 e último impacto em T − 3 s.
const SHRINK_BOUNDS = { ...RULES.SHRINK_BOUNDS };

// Ordem dos slots: 0=sup. esquerdo, 1=inf. direito (diagonal com 2 jogadores),
// 2=sup. direito, 3=inf. esquerdo.
const SPAWNS = [
  { x: 1, y: 1, color: '#ff5d6c' },
  { x: 13, y: 11, color: '#4aa8ff' },
  { x: 13, y: 1, color: '#ffd23f' },
  { x: 1, y: 11, color: '#4ee07a' },
];

const BOT_NAMES = ['Bit', 'Byte', 'Bug', 'Buzz'];

// ---------------------------------------------------------------------------
// Precisão dos bots (0..1): fonte ÚNICA da dificuldade de inteligência.
// ---------------------------------------------------------------------------
// Quanto mais perto de 1, mais perto do jogo perfeito o bot joga; quanto mais
// perto de 0, mais erra, demora, hesita e desperdiça recursos. Todos os níveis
// andam na MESMA velocidade dos humanos (sem stepFactor): a precisão só muda
// decisão/reação. `botTraits(precision)` deriva TODOS os traços por fórmulas
// monótonas e suaves (seguras em [0,1]) — mudar a dificuldade no futuro é
// trocar um número só (ou usar ARENA_BOT_PRECISION=0..1 em testes/dev).
// Valores combinados para o jogo: Fácil 0.35 · Médio 0.60 · Difícil 0.80.
const BOT_PRECISION_DEFAULTS = { easy: 0.35, medium: 0.60, hard: 0.80 };
const BOT_PRECISION_OVERRIDE = (() => {
  const raw = process.env.ARENA_BOT_PRECISION;
  if (raw == null || String(raw).trim() === '') return null;
  const v = Number(raw);
  if (!Number.isFinite(v)) return null;
  return Math.max(0, Math.min(1, v));
})();
function clamp01(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(1, n)); // NaN → 0; ±Infinity → 0/1
}
// Fórmulas (q = 1 - p; p = precisão):
//   reactMin/Max  = 560 - 400·p^1.4  /  820 - 560·p^1.4   (ms)
//   hesitate      = 0.34·q^1.6 de chance, 80+80·q .. 160+300·q ms
//   escapeSlip    = 0.5·q^2.2
//   jitter        = 0.04 + 1.1·q^2
//   bombChance    = 1 - q^1.2            (0.05..1)
//   cdMin/cdMax   = 400 + 2600·q^1.4  /  800 + 4400·q^1.6  (ms)
//   chase         = clamp(1.2·p - 0.42, 0, 1)
//   nukeMinScore  = 8 + 11·q^1.4
//   nukePatience  = 2400 + 3600·q^1.3   (ms)
//   nukeDelay     = 300 + 800·q^1.5 .. 700 + 1700·q^1.5  (ms)
//   abilityDelay  = 70 + 260·q^1.4      (ms)
function botTraits(precision) {
  const p = clamp01(precision);
  const q = 1 - p;
  const reactMin = Math.round(560 - 400 * Math.pow(p, 1.4));
  const reactMax = Math.round(820 - 560 * Math.pow(p, 1.4));
  const hesitateMin = Math.round(80 + 80 * q);
  const hesitateMax = Math.round(160 + 300 * q);
  const cdMin = Math.round(400 + 2600 * Math.pow(q, 1.4));
  const cdMax = Math.max(cdMin + 100, Math.round(800 + 4400 * Math.pow(q, 1.6)));
  const nukeDelayMin = Math.round(300 + 800 * Math.pow(q, 1.5));
  const nukeDelayMax = Math.max(nukeDelayMin + 100, Math.round(700 + 1700 * Math.pow(q, 1.5)));
  return {
    precision: p,
    reactMin, reactMax,
    hesitateChance: 0.34 * Math.pow(q, 1.6),
    hesitateMin, hesitateMax,
    escapeSlip: 0.5 * Math.pow(q, 2.2),
    jitter: 0.04 + 1.1 * q * q,
    bombChance: Math.max(0.05, Math.min(1, 1 - Math.pow(q, 1.2))),
    cdMin, cdMax,
    chase: Math.max(0, Math.min(1, 1.2 * p - 0.42)),
    nukeMinScore: 8 + 11 * Math.pow(q, 1.4),
    nukePatienceMs: Math.round(2400 + 3600 * Math.pow(q, 1.3)),
    nukeDelayMin, nukeDelayMax,
    abilityDelay: Math.round(70 + 260 * Math.pow(q, 1.4)),
    fleeReplanMs: 110,
  };
}
function makeBotLevel(key, label, precision) {
  const value = BOT_PRECISION_OVERRIDE != null ? BOT_PRECISION_OVERRIDE : precision;
  return Object.assign({ key, label }, botTraits(value));
}
const BOT_LEVELS = {
  easy: makeBotLevel('easy', 'Fácil', BOT_PRECISION_DEFAULTS.easy),
  medium: makeBotLevel('medium', 'Médio', BOT_PRECISION_DEFAULTS.medium),
  hard: makeBotLevel('hard', 'Difícil', BOT_PRECISION_DEFAULTS.hard),
};
function botPrecisionOf(lv) {
  return lv && Number.isFinite(Number(lv.precision)) ? clamp01(lv.precision) : 0.6;
}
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

// Gancho de diagnóstico para ferramentas de desenvolvimento (scripts/botlab.js):
// quando room.devTrace é um array, os eventos da partida (bombas, explosões,
// habilidades, mortes...) são registrados nele. No jogo oficial room.devTrace é
// undefined e a função não faz nada.
function traceBot(room, ev) {
  if (room && room.devTrace) room.devTrace.push(ev);
}

function stepMsFor(speed) {
  return Math.round(STEP_BASE * Math.pow(STEP_FACTOR, speed));
}

// Multiplicador efetivo de velocidade (v1.8): base × Supercharged × (1 −
// lentidão do Shock) × (1 − redução do Atordoamento), exatamente a mesma
// fórmula usada na previsão do cliente.
function speedMultFor(p, now) {
  if (!p) return 1;
  const t = Number.isFinite(now) ? now : Date.now();
  let m = 1;
  if (p.superchargedUntil && t < p.superchargedUntil) {
    m *= 1 + RULES.BOLT_SPEED_BONUS * (p.superchargedPotency || 0);
  }
  if (p.shockUntil && t < p.shockUntil) m *= 1 - (p.shockSlow || 0);
  if (p.dazeUntil && t < p.dazeUntil) m *= 1 - (p.dazeSlow || 0);
  return m;
}
function isSupercharged(p, now) {
  const t = Number.isFinite(now) ? now : Date.now();
  return !!(p && p.superchargedUntil && t < p.superchargedUntil);
}
// v1.9: CD fixo do Robô para receber um raio. Durante o CD ele é tratado
// pelo raio como qualquer outro personagem (casa alvo é letal; cruz dá Shock).
function isRobotBoltLocked(p, now) {
  if (!p || (p.char || 'robo') !== 'robo') return false;
  const until = p.boltCdUntil || 0;
  if (!(until > 0)) return false;
  return now == null ? true : now < until;
}
// Tempo de passo do jogador: bots e humanos usam exatamente a mesma velocidade
// para o mesmo nível de +velocidade (mais os multiplicadores temporários).
// A dificuldade do bot é só de inteligência (decisão/reação), nunca de
// velocidade de caminhada.
function stepMsForPlayer(p, now) {
  const base = stepMsFor(p.speed);
  const m = speedMultFor(p, now);
  return m === 1 ? base : Math.max(1, Math.round(base / m));
}
function playerSpeedPxPerMs(p, now) {
  return TILE / stepMsForPlayer(p, now);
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
    mapId: allowedMapId(s.mapId),
    timeLimitSec: RULES.cleanTimeLimitSec(s.timeLimitSec),
    difficulty: RULES.cleanDifficulty(s.difficulty),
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
// Regras e registro de mapas compartilhados com o navegador (/shared/*.js).
const SHARED_DIR = path.join(__dirname, 'shared');
// Comentário legado: os OGGs ficam em public/assets/audio (ver /sons abaixo).
const SOUNDS_DIR = path.join(PUBLIC_DIR, 'assets', 'audio');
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
  '.webp': 'image/webp',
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
      // v1.9: Lançador (alcance em casas, CD, pavio mínimo e velocidade do voo)
      lancadorRange: CHARS.lancador.range,
      lancadorCooldownMs: CHARS.lancador.cooldownMs,
      lancadorMinFuseMs: CHARS.lancador.minFuseMs,
      lancadorFlightSpeed: CHARS.lancador.flightSpeed,
      shieldExplosions: 1,
      botSwapChance: BOT_CHAR_SWAP_CHANCE,
      // Precisão efetiva de cada nível (0..1): fonte única da dificuldade dos
      // bots. ARENA_BOT_PRECISION (teste/dev) sobrescreve os três de uma vez.
      botPrecision: {
        easy: BOT_LEVELS.easy.precision,
        medium: BOT_LEVELS.medium.precision,
        hard: BOT_LEVELS.hard.precision,
      },
      botPrecisionOverride: BOT_PRECISION_OVERRIDE,
      // Tempo limite da rodada e eventos da arena (fonte: shared/rules.js)
      timeLimitOptionsSec: RULES.TIME_LIMIT_OPTIONS_SEC,
      defaultTimeLimitSec: RULES.DEFAULT_TIME_LIMIT_SEC,
      // Dificuldade da sala: 'normal' (padrão) | 'hard'
      difficulties: RULES.DIFFICULTY_OPTIONS,
      defaultDifficulty: 'normal',
      mapIds: MAP_REGISTRY.listMaps().map((m) => m.id),
      defaultMapId: MAP_REGISTRY.DEFAULT_MAP_ID,
      // v1.7: mapa bloqueado no servidor real do Render (cadeado/em breve).
      lockedMapIds: LOCKED_MAP_IDS,
      // v1.8: Raio da Arena Voltaica (fonte: shared/rules.js)
      boltWarnMs: RULES.BOLT_WARN_MS,
      boltBaseIntervalMs: RULES.BOLT_BASE_INTERVAL_MS,
      boltMinIntervalMs: RULES.BOLT_MIN_INTERVAL_MS,
      boltIntervalDecay: RULES.BOLT_INTERVAL_DECAY,
      boltEndGuardMs: RULES.BOLT_END_GUARD_MS,
      boltBaseSuperchargedMs: RULES.BOLT_BASE_SUPERCHARGED_MS,
      boltRobotCdMs: RULES.BOLT_ROBOT_CD_MS,
      boltSpeedBonus: RULES.BOLT_SPEED_BONUS,
      boltCdReduction: RULES.BOLT_CD_REDUCTION,
      boltStunMs: RULES.BOLT_STUN_MS,
      boltShockMs: RULES.BOLT_SHOCK_MS,
      boltShockSlow: RULES.BOLT_SHOCK_SLOW,
      boltHardStunMs: RULES.BOLT_HARD_STUN_MS,
      boltHardShockMs: RULES.BOLT_HARD_SHOCK_MS,
      boltHardIntervalDecay: RULES.BOLT_HARD_INTERVAL_DECAY,
      boltHardFirstFrac: RULES.BOLT_HARD_FIRST_FRAC,
      nukeDazeMs: RULES.NUKE_DAZE_MS,
      nukeDazeMin: RULES.NUKE_DAZE_MIN,
      nukeDazeMax: RULES.NUKE_DAZE_MAX,
      // v1.9: Rajada de Vento de Campos Gramados (fonte: shared/rules.js)
      gustDir: RULES.GUST_DIR,
      gustFirstFrac: RULES.GUST_FIRST_FRAC,
      gustFirstMinMs: RULES.GUST_FIRST_MIN_MS,
      gustMinGapMs: RULES.GUST_MIN_GAP_MS,
      gustMaxGapMs: RULES.GUST_MAX_GAP_MS,
      gustMinDurationMs: RULES.GUST_MIN_DURATION_MS,
      gustMaxDurationMs: RULES.GUST_MAX_DURATION_MS,
      gustEndGuardMs: RULES.GUST_END_GUARD_MS,
      gustSpeedMin: RULES.GUST_SPEED_MIN,
      gustSpeedMax: RULES.GUST_SPEED_MAX,
      gustEnvelopeMs: RULES.GUST_ENVELOPE_MS,
      gustSceneLeadMs: RULES.GUST_SCENE_LEAD_MS,
      gustSceneReleaseMs: RULES.GUST_SCENE_RELEASE_MS,
      gustScenePeak: RULES.GUST_SCENE_PEAK,
      // Borboleta Ladra de Bombas (fonte: shared/rules.js)
      thiefSpeed: RULES.THIEF_SPEED,
      thiefStrikeSpeed: RULES.THIEF_STRIKE_SPEED,
      thiefFleeSpeed: RULES.THIEF_FLEE_SPEED,
      thiefJoinMs: RULES.THIEF_JOIN_MS,
      thiefDropSafetyMs: RULES.THIEF_DROP_SAFETY_MS,
      thiefOrbitR: RULES.THIEF_ORBIT_R,
      thiefOrbitW: RULES.THIEF_ORBIT_W,
      thiefHoverMs: RULES.THIEF_HOVER_MS,
      thiefSafetyMs: RULES.THIEF_SAFETY_MS,
      thiefCarryMinMs: RULES.THIEF_CARRY_MIN_MS,
      thiefCarryMaxMs: RULES.THIEF_CARRY_MAX_MS,
      thiefRoundEndMarginMs: RULES.THIEF_ROUND_END_MARGIN_MS,
      thiefMinCarryMs: RULES.THIEF_MIN_CARRY_MS,
      thiefFirstMinMs: RULES.THIEF_FIRST_MIN_MS,
      thiefFirstMinFrac: RULES.THIEF_FIRST_MIN_FRAC,
      thiefFirstMaxFrac: RULES.THIEF_FIRST_MAX_FRAC,
      thiefGapMinMs: RULES.THIEF_GAP_MIN_MS,
      thiefGapMaxMs: RULES.THIEF_GAP_MAX_MS,
      thiefEndGuardMs: RULES.THIEF_END_GUARD_MS,
      thiefNoneFrac: RULES.THIEF_NONE_FRAC,
      thiefOneFrac: RULES.THIEF_ONE_FRAC,
      thiefTwoFrac: RULES.THIEF_TWO_FRAC,
      thiefMaxAttempts: RULES.THIEF_MAX_ATTEMPTS,
      thiefInvMax: RULES.THIEF_INV_MAX,
      thiefButterflies: RULES.THIEF_BUTTERFLIES,
      thiefVisitMinMs: RULES.THIEF_VISIT_MIN_MS,
      thiefVisitMaxMs: RULES.THIEF_VISIT_MAX_MS,
      thiefVisitGapMinMs: RULES.THIEF_VISIT_GAP_MIN_MS,
      thiefVisitGapMaxMs: RULES.THIEF_VISIT_GAP_MAX_MS,
      thiefVisitMax: RULES.THIEF_VISIT_MAX,
      thiefHardCoverScore: RULES.THIEF_HARD_COVER_SCORE,
      thiefHardTargetBonus: RULES.THIEF_HARD_TARGET_BONUS,
      thiefHardExitScore: RULES.THIEF_HARD_EXIT_SCORE,
      thiefTrapIdleMs: RULES.THIEF_TRAP_IDLE_MS,
      thiefTrapIdleBonus: RULES.THIEF_TRAP_IDLE_BONUS,
      thiefTrapKillBonus: RULES.THIEF_TRAP_KILL_BONUS,
      thiefTrapReactMs: RULES.THIEF_TRAP_REACT_MS,
      thiefTrapWindowMs: RULES.THIEF_TRAP_WINDOW_MS,
      thiefHardMaxAttempts: RULES.THIEF_HARD_MAX_ATTEMPTS,
      thiefHardFirstMinMs: RULES.THIEF_HARD_FIRST_MIN_MS,
      thiefHardGapMinMs: RULES.THIEF_HARD_GAP_MIN_MS,
      thiefHardGapMaxMs: RULES.THIEF_HARD_GAP_MAX_MS,
      thiefTestAtMs: THIEF_TEST_AT_MS,
      thiefTestButterfly: THIEF_TEST_BUTTERFLY,
      thiefTestVisitAtMs: THIEF_TEST_VISIT_AT_MS,
      thiefTestVisitMs: THIEF_TEST_VISIT_MS,
      fuseMs: FUSE_MS,
      // v1.5: tetos de acúmulo (3x; +bomba inalterado) e regras do NUKE
      maxSpeedStacks: MAX_SPEED,
      maxRangeStacks: MAX_RANGE_STACKS,
      maxRange: MAX_RANGE,
      maxExtraBombs: MAX_EXTRAS,
      maxNukeStacks: MAX_NUKE_STACKS,
      nukeRadius: NUKE_RADIUS,
      nukeRadiusStep: NUKE_RADIUS_STEP,
      nukeRadiusMax: NUKE_RADIUS_MAX,
      nukeHoldMs: NUKE_HOLD_MS,
      nukeTargetMaxDist: NUKE_TARGET_MAX_DIST,
      // Cobertura com o NUKE centralizado no meio de uma casa (raio base 2).
      nukeBlastCells: NUKE_BLAST_CENTERED.length,
    }));
    return;
  }

  if (url.pathname === '/api/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(roomsApiPayload()));
    return;
  }

  if (url.pathname === '/api/maps') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, defaultMapId: MAP_REGISTRY.DEFAULT_MAP_ID, lockedMapIds: LOCKED_MAP_IDS, maps: MAP_REGISTRY.listMaps() }));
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
  // /sons/<arquivo>.ogg é um alias legado de /assets/audio/<arquivo>.ogg;
  // /shared/<arquivo>.js vem de shared/; o restante vem de public/.
  let baseDir = PUBLIC_DIR;
  if (rel === '/sons' || rel.startsWith('/sons/')) {
    baseDir = SOUNDS_DIR;
    rel = rel.slice('/sons'.length) || '/';
  } else if (rel === '/shared' || rel.startsWith('/shared/')) {
    baseDir = SHARED_DIR;
    rel = rel.slice('/shared'.length) || '/';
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
  const id = 'bot-' + (++botSeq);
  const p = makePlayer(room, { id, name: 'Bot ' + base, slot, isBot: true, ws: null, botLevel: level, char: o.char });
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
  }
  // v1.8: expiração dos efeitos do Raio / Atordoamento.
  if (p.superchargedUntil && now >= p.superchargedUntil) {
    p.superchargedUntil = 0;
    p.superchargedTotal = 0;
    p.superchargedAt = 0;
    p.superchargedPotency = 0;
    // p.superCutBooms (graça das chamas já absorvidas) NÃO é limpo aqui.
  }
  if (p.stunUntil && now >= p.stunUntil) p.stunUntil = 0;
  if (p.shockUntil && now >= p.shockUntil) {
    p.shockUntil = 0;
    p.shockSlow = 0;
  }
  if (p.dazeUntil && now >= p.dazeUntil) {
    p.dazeUntil = 0;
    p.dazeSlow = 0;
  }
  if (p.boltCdUntil && now >= p.boltCdUntil) p.boltCdUntil = 0;
  p.stepMs = stepMsForPlayer(p, now);
}

// Quantas bombas o jogador ainda consegue plantar agora: 1 se a padrão estiver
// pronta, mais o estoque de extras. A padrão tem prioridade sempre que recarrega.
// v1.9: Lançador — durante a mira não pode plantar; depois do arremesso o
// CD de plantar fica travado em 100% durante o voo e só começa a andar (do
// 100% ao 0%, no pavio normal) quando a bomba cai no chão — não dá para
// plantar nada (nem extra/NUKE) enquanto `now < p.plantLockUntil`.
function canPlantBomb(p, now) {
  if (p && p.aimBombId) return false;
  if (now != null && p && now < (p.plantLockUntil || 0)) return false;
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

function collectPowerup(room, p, now, cx, cy) {
  const px = Number.isInteger(cx) ? cx : Math.floor(p.x / TILE);
  const py = Number.isInteger(cy) ? cy : Math.floor(p.y / TILE);
  const idx = room.powerups.findIndex((u) => u.x === px && u.y === py);
  if (idx === -1) return;
  updateTemporaryBuffs(room, p, now);
  const u = room.powerups[idx];
  room.powerups.splice(idx, 1);
  traceBot(room, { t: 'pickup', id: p.id, kind: u.k, x: px, y: py, at: now });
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
  room.fx.push({ k: 'pickup', x: px, y: py, kind: u.k, id: p.id, char: p.char });
}

// Posição (centro, em px) de qualquer jogador: humanos e bots usam x/y contínuos.
function playerPos(p) {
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
    if (b.heldBy || b.flying) continue;
    if (b.x >= c.l && b.x <= c.r && b.y >= c.t && b.y <= c.b) out.add(key(b.x, b.y));
  }
  return out;
}

// A bomba numa casa que a caixa já ocupava ao começar o passo só continua
// ignorada enquanto o passo não aproxima o centro do jogador dessa casa: o
// jogador consegue sair (a bomba plantada sob os pés) e nunca voltar para
// dentro dela — antes bastava encostar a caixa na casa da bomba para atravessá-la.
function bombEscapeAllowed(fromX, fromY, x, y, bx, by) {
  const x0 = bx * TILE, x1 = x0 + TILE, y0 = by * TILE, y1 = y0 + TILE;
  const dist = (px, py) => Math.max(0, x0 - px, px - x1) + Math.max(0, y0 - py, py - y1);
  return dist(x, y) >= dist(fromX, fromY) - 1e-9;
}

// A caixa do jogador só pode ocupar casas vazias (paredes/tijolos bloqueiam) e
// sem bombas, exceto as já ignoradas (a bomba sob o jogador ao sair dela).
function canOccupy(room, x, y, ignoreBombs, fromX, fromY) {
  if (x < HALF || y < HALF || x > MAP_W - HALF || y > MAP_H - HALF) return false;
  const c = boxCells(x, y);
  for (let cy = c.t; cy <= c.b; cy++) {
    for (let cx = c.l; cx <= c.r; cx++) {
      if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return false;
      if (room.map[cy][cx] !== T_EMPTY) return false;
      if (bombAt(room, cx, cy)) {
        const ignored = ignoreBombs && ignoreBombs.has(key(cx, cy)) &&
          bombEscapeAllowed(fromX, fromY, x, y, cx, cy);
        if (!ignored) return false;
      }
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
// v1.9: durante a Rajada de Vento (Campos Gramados) o cliente também prevê o
// empurrão para a esquerda; `extraSpeed` (px/ms da rajada ativa) entra no
// reabastecimento e no teto para o relato continuar válido.
function refillMoveTokens(p, now, extraSpeed) {
  const v = playerSpeedPxPerMs(p, now);
  const boost = Math.max(0, Number(extraSpeed) || 0);
  const cap = (v + boost) * MOVE_ALLOW_MS + 2;
  const dt = Math.max(0, now - (p.moveTokenAt || now));
  if (p.moveTokens == null) p.moveTokens = cap;
  p.moveTokens = Math.min(cap, p.moveTokens + (v + boost) * dt);
  p.moveTokenAt = now;
  return cap;
}

// ---------------------------------------------------------------------------
// Núcleo de movimento contínuo (px) compartilhado por humanos e bots
// ---------------------------------------------------------------------------
// A caixa do jogador (HALF px) anda de (p.x, p.y) até (x, y) em linha reta; a
// colisão é conferida em amostras de até 6 px com canOccupy/bombsOverlapping
// (paredes, tijolos, bombas e limites). Com opts.avoidFlames (bots), amostras
// sobre chamas ativas também são recusadas — o bot nunca pisa no fogo visível.
function boxInActiveFlames(room, x, y, now, p) {
  if (!room.flames.length) return false;
  const c = boxCells(x, y);
  const superRobo = !!(p && (p.char || 'robo') === 'robo' && isSupercharged(p, now));
  for (const f of room.flames) {
    if (f.until <= now || f.x < c.l || f.x > c.r || f.y < c.t || f.y > c.b) continue;
    // v1.8: Robô Supercharged atravessa chamas de bombas comuns (imune);
    // chamas de Nuke continuam valendo.
    if (superRobo && f.kind !== 'nuke') continue;
    return true;
  }
  return false;
}
function dirFromVec(dx, dy) {
  if (!dx && !dy) return 0;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 4 : 3;
  return dy >= 0 ? 2 : 1;
}
function sweepContinuous(room, p, x, y, opts) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < HALF || y < HALF || x > MAP_W - HALF || y > MAP_H - HALF) return false;
  const ignore = bombsOverlapping(room, p.x, p.y);
  const dist = Math.hypot(x - p.x, y - p.y);
  const steps = Math.max(1, Math.ceil(dist / 6));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const nx = p.x + (x - p.x) * t;
    const ny = p.y + (y - p.y) * t;
    if (!canOccupy(room, nx, ny, ignore, p.x, p.y)) return false;
    if (opts && opts.avoidFlames && boxInActiveFlames(room, nx, ny, opts.now, p)) return false;
  }
  return true;
}
// Efetiva a posição contínua já validada por sweepContinuous: atualiza dir 1–4
// pelo vetor (quando informado), a casa atual (cx, cy = floor(x/TILE, y/TILE)),
// os campos de grade (nx, ny, prog) e coleta power-up quando a casa muda.
function commitContinuous(room, p, x, y, dir, now) {
  const prevCx = Math.floor(p.x / TILE), prevCy = Math.floor(p.y / TILE);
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
  if (tx !== prevCx || ty !== prevCy) collectPowerup(room, p, now, tx, ty);
  return tx !== prevCx || ty !== prevCy;
}

// Movimento autoritativo do cliente (por pixel): o jogador local simula a
// posição contínua (60 fps) e envia (x, y) em px. O servidor confere velocidade
// máxima (crédito de movimento), limites, colisão em amostras do trajeto
// (paredes, tijolos e bombas) e aplica a posição, coletando power-ups.
function applyClientMove(room, p, msg, now) {
  const seq = Number(msg.seq);
  if (!Number.isInteger(seq) || seq <= 0 || seq <= p.moveSeq) return false;
  p.moveSeq = seq;
  // v1.8: durante o stun do Shock o servidor ignora o movimento.
  if (p.stunUntil && now < p.stunUntil) return false;
  // v1.9: Lançador mirando fica imóvel no servidor.
  if (p.aimBombId) return false;

  const x = Number(msg.x), y = Number(msg.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < HALF || y < HALF || x > MAP_W - HALF || y > MAP_H - HALF) return false;

  refillMoveTokens(p, now, gustSpeedAt(room, now));
  const dist = Math.hypot(x - p.x, y - p.y);
  if (dist > p.moveTokens + 0.5) return false;

  if (!sweepContinuous(room, p, x, y, null)) return false;

  const dir = Number(msg.dir) | 0;
  p.moveTokens -= dist;
  commitContinuous(room, p, x, y, dir >= 1 && dir <= 4 ? dir : 0, now);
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

// Movimento legado por grade (não é mais usado pelos bots, que têm o núcleo
// contínuo próprio; mantido para referência/testes de compatibilidade).
function updateMovement(room, p, now, dt) {
  if (isMoving(p)) {
    p.prog += dt;
    if (p.prog >= p.stepMs) {
      const overflow = p.prog - p.stepMs;
      p.cx = p.nx;
      p.cy = p.ny;
      p.prog = 0;
      collectPowerup(room, p, now, p.cx, p.cy);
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
  for (const b of room.bombs) {
    if (b.heldBy || b.flying) continue; // na mão / em voo não ocupa o chão
    if (b.x === x && b.y === y) return b;
  }
  return null;
}

// Casa atual do jogador: o chão sob o centro exato da caixa (px). Vale para
// humanos e bots (que agora andam por pixel).
function nearestCell(p) {
  return [Math.floor(p.x / TILE), Math.floor(p.y / TILE)];
}

// Planta a bomba. Bombas comuns ficam com o centro no meio da casa (x, y);
// o NUKE guarda também o centro exato em px (ex, ey) capturado no lançamento —
// a casa ocupada (x, y) é sempre floor(ex/TILE), floor(ey/TILE).
function spawnBomb(room, p, now, kind, x, y, rid, ex, ey) {
  const range = kind === 'nuke' ? nukeRadiusFor(p) : p.range;
  const id = ++bombSeq;
  const cenX = kind === 'nuke' && Number.isFinite(ex) ? ex : (x + 0.5) * TILE;
  const cenY = kind === 'nuke' && Number.isFinite(ey) ? ey : (y + 0.5) * TILE;
  // v1.8: bomba comum plantada por Robô Supercharged tem pavio reduzido
  // (−30%·p); o Nuke não é afetado e bombas já plantadas mantêm o seu.
  let fuseMs = FUSE_MS;
  if (kind !== 'nuke' && (p.char || 'robo') === 'robo' && isSupercharged(p, now)) {
    fuseMs = FUSE_MS * (1 - RULES.BOLT_CD_REDUCTION * (p.superchargedPotency || 0));
  }
  room.bombs.push({
    id,
    x,
    y,
    ex: cenX,
    ey: cenY,
    ownerId: p.id,
    owner: p,
    kind,
    char: p.char || 'robo',
    range,
    placedAt: now,
    fuseMs,
    explodeAt: now + fuseMs,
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
  const fxDrop = { k: 'drop', x, y, ex: cenX, ey: cenY, id: p.id, req: rid, kind, char: p.char || 'robo' };
  room.fx.push(fxDrop);
  traceBot(room, { t: 'plant', id: p.id, kind, x, y, ex: cenX, ey: cenY, range, at: now });
  return true;
}

function placeBomb(room, p, now, req) {
  if (!p.alive || !p.inRound) return false;
  if (p.stunUntil && now < p.stunUntil) return false;
  updateTemporaryBuffs(room, p, now);
  if (p.aimBombId) return false;
  // v1.9: CD de plantar do Lançador travado pelo arremesso (voo + CD normal).
  if (now < (p.plantLockUntil || 0)) return false;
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

// v1.5: valida o alvo do NUKE capturado quando o botão começou a ser segurado.
// O cliente decide o momento (0,45 s) e manda o centro exato em px {ex, ey};
// por compatibilidade, {x, y} (casas) ainda é aceito e vale o centro da casa.
// O servidor confere que o alvo está dentro do mapa, que a casa resultante
// (floor(ex/TILE), floor(ey/TILE)) é uma casa vazia e sem bomba, e que a
// distância Manhattan entre essa casa e a casa atual do jogador é <= 6.
function nukeTargetCell(room, p, msg) {
  const m = msg && typeof msg === 'object' ? msg : {};
  const hasPx = m.ex !== undefined || m.ey !== undefined;
  let ex;
  let ey;
  if (hasPx) {
    ex = Number(m.ex);
    ey = Number(m.ey);
    if (!Number.isFinite(ex) || !Number.isFinite(ey)) return null;
    if (ex < 0 || ey < 0 || ex > MAP_W || ey > MAP_H) return null;
  } else {
    const cx = Number(m.x);
    const cy = Number(m.y);
    if (!Number.isInteger(cx) || !Number.isInteger(cy)) return null;
    if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return null;
    ex = (cx + 0.5) * TILE;
    ey = (cy + 0.5) * TILE;
  }
  const x = Math.floor(ex / TILE);
  const y = Math.floor(ey / TILE);
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
  if (room.map[y][x] !== T_EMPTY) return null;
  if (bombAt(room, x, y)) return null;
  const [px, py] = nearestCell(p);
  if (Math.abs(x - px) + Math.abs(y - py) > NUKE_TARGET_MAX_DIST) return null;
  return { x, y, ex, ey };
}

function placeNuke(room, p, now, msg, req) {
  if (!p.alive || !p.inRound) return false;
  if (p.stunUntil && now < p.stunUntil) return false;
  updateTemporaryBuffs(room, p, now);
  if (p.aimBombId) return false;
  // v1.9: CD de plantar do Lançador travado pelo arremesso (voo + CD normal).
  if (now < (p.plantLockUntil || 0)) return false;
  if ((p.nuke || 0) < 1) return false;
  if ((p.activeDefault || 0) >= 1) return false; // NUKE ocupa o slot da padrão
  if (p.activeBombs >= MAX_BOMBS) return false;
  const target = nukeTargetCell(room, p, msg);
  if (!target) return false;
  const rid = Number.isInteger(req) && req > 0 ? req : null;
  return spawnBomb(room, p, now, 'nuke', target.x, target.y, rid, target.ex, target.ey);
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
  traceBot(room, { t: 'brick', x, y, at: now });
  if (Math.random() < POWERUP_CHANCE) {
    room.powerups.push({ x, y, k: rollPowerup(), created: now });
  }
}

// ---------------------------------------------------------------------------
// Eventos da arena (módulo em src/server/arena-events.js)
// ---------------------------------------------------------------------------
// O cronograma vem de shared/rules.js (tempo limite da rodada): fechamento em
// anéis de T/3 a 2T/3 e evento especial do mapa (marcação com 2 s de aviso,
// 1ª em T/4, impactos até T − 3 s). Mapas sem evento especial só têm os anéis.
// Os eventos antigos de abertura de paredes fixas e de paredes azuis foram
// removidos por completo.
// v1.8: efeitos do Raio da Arena Voltaica usados pelo evento e pelas explosões.
function endSupercharged(p) {
  p.superchargedUntil = 0;
  p.superchargedTotal = 0;
  p.superchargedAt = 0;
  p.superchargedPotency = 0;
  // A graça das chamas (superCutBooms) permanece válida até expirar sozinha.
}

// v1.8: chamas da mesma explosão já absorvida pelo Supercharged (corte de 50%
// ou Nuke) não ferem o Robô, mesmo nos ticks seguintes e mesmo depois de o
// efeito acabar (ex.: Nuke que nega o dano e deixa o Robô atordoado).
function superBoomGraceActive(p, boomId, now) {
  const m = p.superCutBooms;
  if (!(m instanceof Map)) return false;
  const until = m.get(boomId);
  if (until == null) return false;
  if (now <= until) return true;
  m.delete(boomId);
  return false;
}
function superBoomGraceSet(p, boomId, now) {
  if (!(p.superCutBooms instanceof Map)) p.superCutBooms = new Map();
  p.superCutBooms.set(boomId, now + FLAME_MS + 150);
}

// Shock (não-Robôs): stun sem ações + lentidão (× p) com multiplicador
// 1 − 0,5p; ambos contados a partir do impacto e renovados por um novo raio
// (não acumulam). Normal: stun 1 s × p e lentidão 3 s × p. Modo difícil
// (`room.settings.difficulty === 'hard'`): stun 2 s × p e lentidão 5 s × p.
function applyShock(room, p, potency, now) {
  if (!p || !p.inRound || !p.alive) return;
  // Robôs são imunes ao Shock, exceto durante o CD para receber raio: nesse
  // período o Robô é tratado como qualquer outro personagem (inclusive Shock).
  if ((p.char || 'robo') === 'robo' && !isRobotBoltLocked(p, now)) return;
  const hard = !!(room && room.settings && room.settings.difficulty === 'hard');
  const stunMs = hard ? RULES.BOLT_HARD_STUN_MS : RULES.BOLT_STUN_MS;
  const shockMs = hard ? RULES.BOLT_HARD_SHOCK_MS : RULES.BOLT_SHOCK_MS;
  const pot = Math.max(0, Math.min(1, Number(potency) || 0));
  p.stunUntil = now + stunMs * pot;
  p.shockUntil = now + shockMs * pot;
  p.shockSlow = RULES.BOLT_SHOCK_SLOW * pot;
  p.inputDir = 0;
  p.tapDir = 0;
  p.tapUntil = 0;
  p.bombPressed = false;
  // v1.9: Shock no meio da mira do Lançador solta a bomba na casa atual, sem CD.
  if (room && p.aimBombId) dropHeldBomb(room, p, now);
  if (p.isBot && p.ai) {
    p.ai.nukeHold = null;
    p.ai.nukeArmedAt = 0;
    p.ai.shieldPending = 0;
  }
  updateTemporaryBuffs(room, p, now);
}

// Supercharged (Robô no alvo do raio): duração 6 s × p, velocidade 1 + 1,5p,
// CD/pavio −30%·p, imune a explosões (anel continua matando). Renova com
// duração cheia e potência do novo raio.
function applySupercharged(room, p, potency, now) {
  if (!p || !p.inRound || !p.alive) return;
  const pot = Math.max(0, Math.min(1, Number(potency) || 0));
  const total = RULES.BOLT_BASE_SUPERCHARGED_MS * pot;
  // Recarga em andamento do Campo de Força: restante × (1 − 0,3p).
  if (p.abilityReadyAt && p.abilityReadyAt > now) {
    const rem = p.abilityReadyAt - now;
    p.abilityReadyAt = now + rem * (1 - RULES.BOLT_CD_REDUCTION * pot);
  }
  p.superchargedUntil = now + total;
  p.superchargedTotal = total;
  p.superchargedAt = now;
  p.superchargedPotency = pot;
  // p.superCutBooms (graça das chamas já absorvidas) é preservado na renovação:
  // o mesmo boomId ainda queimando não corta o efeito de novo.
  p.stunUntil = 0;
  p.shockUntil = 0;
  p.shockSlow = 0;
  updateTemporaryBuffs(room, p, now);
}

// Corte de 50% do Supercharged: novoTotal = total/2; restante = novoTotal −
// decorrido; se ≤ 0 o efeito acaba na hora.
function cutSupercharged(room, p, now) {
  if (!p || !p.inRound || !p.alive) return;
  if (!isSupercharged(p, now)) return;
  const elapsed = Math.max(0, now - p.superchargedAt);
  const newTotal = p.superchargedTotal / 2;
  const remaining = newTotal - elapsed;
  if (remaining <= 0) {
    endSupercharged(p);
    updateTemporaryBuffs(room, p, now);
    return;
  }
  p.superchargedTotal = newTotal;
  p.superchargedUntil = now + remaining;
  updateTemporaryBuffs(room, p, now);
}

// v1.9: raio na casa alvo é letal para não-Robôs e para o Robô durante o CD
// para receber raio (nesse CD ele é como qualquer outro personagem).
function killByBolt(room, p, now) {
  if (!p || !p.alive) return;
  p.alive = false;
  p.inputDir = 0;
  if (room) {
    if (p.aimBombId) dropHeldBomb(room, p, now);
  }
  const pos = playerPos(p);
  const dx = Math.floor(pos.x / TILE), dy = Math.floor(pos.y / TILE);
  stopPlayer(p);
  room.fx.push({ k: 'die', x: dx, y: dy, color: p.color, id: p.id, cause: 'bolt' });
  traceBot(room, { t: 'die', id: p.id, at: now, x: pos.x, y: pos.y, by: null, kind: 'bolt', boom: null, self: false });
}

// Nuke em Robô Supercharged: dano negado, perde o Supercharged e recebe
// Atordoamento de 3 s (só velocidade): 1% + 19% × (1 − restante/total).
// v1.9: se o Campo de Força estiver ativo junto com o Supercharged, é o
// escudo que absorve o Nuke (ver killCheck): o Supercharged é preservado e
// não há Atordoamento. O escudo sozinho não absorve Nuke (o Robô morre).
function nukeHitSupercharged(room, p, now) {
  const total = p.superchargedTotal || 0;
  const elapsed = Math.max(0, now - p.superchargedAt);
  const rem = Math.max(0, total - elapsed);
  const frac = total > 0 ? Math.max(0, Math.min(1, rem / total)) : 0;
  const slow = RULES.NUKE_DAZE_MIN + (RULES.NUKE_DAZE_MAX - RULES.NUKE_DAZE_MIN) * (1 - frac);
  endSupercharged(p);
  p.dazeUntil = now + RULES.NUKE_DAZE_MS;
  p.dazeSlow = slow;
  updateTemporaryBuffs(room, p, now);
}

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

function processExplosions(room, now) {
  const queue = room.bombs.filter((b) => b.explodeAt <= now);
  while (queue.length) {
    const bomb = queue.shift();
    if (bomb.exploding) continue;
    const bi = room.bombs.indexOf(bomb);
    if (bi === -1) continue;
    bomb.exploding = true;
    room.bombs.splice(bi, 1);
    // v1.9: bomba na mão do Lançador que explode solta a mira do portador.
    if (bomb.heldBy) {
      const hp = room.players.get(bomb.heldBy);
      if (hp && hp.aimBombId === bomb.id) hp.aimBombId = 0;
    }
    // Bomba roubada pela borboleta já liberou o slot do dono ao ser pega
    // (thiefDetached); não desconta duas vezes quando explode depois.
    if (bomb.owner && !bomb.thiefDetached) {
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
      // v2: NUKE cobre o círculo medido do centro exato (ex, ey em px) — o
      // ponto onde o lançamento começou — até o centro de cada casa, com raio
      // 2 + 0,25 por carga de +alcance capturada no lançamento. Paredes fixas e
      // limites ficam de fora; tijolos são destruídos e bombas no círculo
      // entram em reação em cadeia.
      const cen = bombCenter(bomb);
      for (const [x, y] of nukeBlastCellsAt(cen.ex, cen.ey, bomb.range || NUKE_RADIUS, room.map)) {
        const tile = room.map[y][x];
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

    const boomCen = bombCenter(bomb);
    room.fx.push({
      k: 'boom', x: bomb.x, y: bomb.y, ex: boomCen.ex, ey: boomCen.ey,
      range: bomb.range, char: bchar, owner: bomb.ownerId, kind: bomb.kind,
    });
    traceBot(room, {
      t: 'explode', bomb: bomb.id, kind: bomb.kind || 'default', owner: bomb.ownerId,
      x: bomb.x, y: bomb.y, ex: boomCen.ex, ey: boomCen.ey, range: bomb.range, cells: cells.length, at: now,
    });
    for (const [x, y] of cells) {
      room.flames.push({ x, y, until: now + FLAME_MS, created: now, char: bchar, owner: bomb.ownerId, boom: bomb.id, kind: bomb.kind || 'default' });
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
      let effective = grace ? hits.filter((f) => f.boom !== grace) : hits;
      // v1.8: chamas de explosões já absorvidas pelo Supercharged (corte/Nuke)
      // não ferem mais — mesmo depois de o efeito acabar.
      effective = effective.filter((f) => !superBoomGraceActive(p, f.boom != null ? f.boom : -1, now));
      if (!effective.length) continue;
      const dx = Math.floor(pos.x / TILE), dy = Math.floor(pos.y / TILE);
      const isRobo = (p.char || 'robo') === 'robo';
      // v1.8: se o Robô está Supercharged neste instante, TODAS as explosões
      // presentes são absorvidas (cada uma corta 50%; Nuke aplica Atordoamento).
      // Cada explosão é contada UMA vez por jogador, mesmo com vários focos.
      const superAtStart = isRobo && isSupercharged(p, now);
      const seenBooms = new Set();
      for (const f of effective) {
        if (!p.alive) break;
        const boomId = f.boom != null ? f.boom : -1;
        if (seenBooms.has(boomId)) continue;
        seenBooms.add(boomId);
        if (superAtStart) {
          // Grava a graça das chamas desta explosão (sobrevive ao fim do efeito).
          superBoomGraceSet(p, boomId, now);
          if (f.kind === 'nuke') {
            // v1.9: Supercharged + Campo de Força ativo: o escudo absorve o
            // Nuke e se estilhaça; o Supercharged é preservado e não há
            // Atordoamento (nega também os efeitos negativos do Nuke).
            if (p.shieldUntil && now < p.shieldUntil && !p.shieldUsed) {
              p.shieldUntil = 0;
              p.shieldUsed = true;
              p.shieldGraceBoom = boomId;
              p.shieldGraceUntil = now + FLAME_MS + 150;
              room.fx.push({ k: 'shieldBreak', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
              traceBot(room, { t: 'shieldBreak', id: p.id, at: now, boom: boomId });
            } else if (isSupercharged(p, now)) {
              // Nuke: dano negado, perde Supercharged e recebe Atordoamento.
              nukeHitSupercharged(room, p, now);
              traceBot(room, { t: 'nukeDaze', id: p.id, at: now, boom: boomId, dazeSlow: p.dazeSlow, dazeUntil: p.dazeUntil });
            }
            continue; // dano negado
          }
          // Explosão de bomba (própria/alheia): nega o dano e corta o total
          // pela metade (1× por explosão).
          if (isSupercharged(p, now)) {
            cutSupercharged(room, p, now);
            traceBot(room, { t: 'superCut', id: p.id, at: now, boom: boomId, total: p.superchargedTotal, until: p.superchargedUntil });
          }
          continue;
        }
        if (p.shieldUntil && now < p.shieldUntil && !p.shieldUsed && f.kind !== 'nuke') {
          // O Campo de Força absorve UMA explosão (exceto Nuke: escudo sozinho
          // não salva da Nuke) e se estilhaça; as demais explosões (inclusive
          // no mesmo instante) atingem o Robô.
          p.shieldUntil = 0;
          p.shieldUsed = true;
          p.shieldGraceBoom = boomId;
          p.shieldGraceUntil = now + FLAME_MS + 150;
          room.fx.push({ k: 'shieldBreak', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
          traceBot(room, { t: 'shieldBreak', id: p.id, at: now, boom: boomId });
          continue;
        }
        p.alive = false;
        p.inputDir = 0;
        // v1.9: morrer mirando solta a bomba na casa atual (pavio preservado).
        if (p.aimBombId) dropHeldBomb(room, p, now);
        traceBot(room, {
          t: 'die', id: p.id, at: now, x: pos.x, y: pos.y,
          by: f.owner, kind: f.kind || null, boom: f.boom != null ? f.boom : null,
          self: f.owner === p.id,
        });
        stopPlayer(p);
        room.fx.push({ k: 'die', x: dx, y: dy, color: p.color, id: p.id });
        break;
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
// Habilidades ativas dos personagens (v1.4.0)
// - Robô: Campo de força (imune a explosões por 2,5 s; recarga de 5 s).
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
// A bomba NUKE nunca entra: ela é imune ao Toque Congelante (nerf v2), então
// `nearbyBomb` pula NUKEs e, se houver outra bomba comum elegível na mesma
// vizinhança, é a comum que pode ser escolhida.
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
    if (b.kind === 'nuke') continue; // NUKE é imune ao congelamento
    const frozen = b.frozenUntil > now;
    if (needFrozen != null && frozen !== needFrozen) continue;
    return b;
  }
  return null;
}
// Existe bomba NUKE (não explodindo) a até 1 casa do jogador? Usada só para
// dar o aviso específico NUKE_IMMUNE quando não há bomba comum para congelar.
function adjacentNuke(room, p) {
  for (const b of room.bombs) {
    if (!b || b.exploding || b.kind !== 'nuke') continue;
    if (Math.max(Math.abs(b.x - p.cx), Math.abs(b.y - p.cy)) <= 1) return b;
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
const FROZEN_TOUCH_EPS = 3; // px de tolerância para considerar a caixa encostada na bomba
function frozenPushTargetFree(room, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return false;
  if (room.map[ty][tx] !== T_EMPTY) return false;
  return !bombAt(room, tx, ty);
}
// v1.6: a bomba congelada que o Boneco de Neve está empurrando é achada pela
// geometria da caixa (não pela casa do centro): a caixa, estendida 3 px na
// direção do movimento, precisa sobrepor a casa da bomba, a bomba precisa
// estar à frente do centro do jogador e a sobreposição lateral é que decide
// quando há duas candidatas. Assim andar encostado numa quina/canto da bomba
// (centro na casa vizinha na diagonal) também empurra.
function frozenBombAhead(room, x, y, dir, now) {
  const [dx, dy] = dirDelta(dir);
  if (!dx && !dy) return null;
  let reachLo = x - HALF;
  let reachHi = x + HALF;
  let perpLo = y - HALF;
  let perpHi = y + HALF;
  if (dx > 0) reachHi += FROZEN_TOUCH_EPS + 0.1;
  else if (dx < 0) reachLo -= FROZEN_TOUCH_EPS + 0.1;
  else if (dy > 0) perpHi += FROZEN_TOUCH_EPS + 0.1;
  else perpLo -= FROZEN_TOUCH_EPS + 0.1;
  let best = null;
  let bestOverlap = 0;
  let bestDist = 0;
  for (const b of room.bombs) {
    if (b.exploding || b.heldBy || b.flying || !(b.frozenUntil > now)) continue;
    const x0 = b.x * TILE;
    const x1 = x0 + TILE;
    const y0 = b.y * TILE;
    const y1 = y0 + TILE;
    const cx = x0 + TILE / 2;
    const cy = y0 + TILE / 2;
    // A bomba tem de estar à frente do centro da caixa na direção do empurrão.
    if (dx !== 0 ? dx * (cx - x) <= 0.5 : dy * (cy - y) <= 0.5) continue;
    let along;
    let overlap;
    let dist;
    if (dx !== 0) {
      along = Math.min(reachHi, x1) - Math.max(reachLo, x0);
      overlap = Math.min(y + HALF, y1) - Math.max(y - HALF, y0);
      dist = Math.abs(y - cy);
    } else {
      along = Math.min(perpHi, y1) - Math.max(perpLo, y0);
      overlap = Math.min(x + HALF, x1) - Math.max(x - HALF, x0);
      dist = Math.abs(x - cx);
    }
    if (along <= 0.05 || overlap <= 0.05) continue;
    if (!best || overlap > bestOverlap + 0.01 || (Math.abs(overlap - bestOverlap) <= 0.01 && dist < bestDist)) {
      best = b;
      bestOverlap = overlap;
      bestDist = dist;
    }
  }
  return best;
}
function tryPushFrozenBomb(room, p, dir, now) {
  if (cleanChar(p.char) !== 'neve') return { ok: false, quiet: true };
  if (dir < 1 || dir > 4) return { ok: false, quiet: true };
  const cfg = CHARS.neve;
  const [dx, dy] = dirDelta(dir);
  const bomb = frozenBombAhead(room, p.x, p.y, dir, now);
  if (!bomb) return { ok: false, quiet: true };
  const bx = bomb.x;
  const by = bomb.y;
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
  // Centraliza de novo no px: o centro visual (ex/ey) acompanha a casa nova.
  bomb.ex = (tx + 0.5) * TILE;
  bomb.ey = (ty + 0.5) * TILE;
  bomb.nextPushAt = now + cfg.pushMs;
  p.dir = pdx > 0 ? 4 : pdx < 0 ? 3 : pdy > 0 ? 2 : 1;
  room.fx.push({ k: 'push', x: bx, y: by, tx, ty, id: bomb.id, owner: p.id, char: 'neve' });
  traceBot(room, { t: 'push', id: p.id, bomb: bomb.id, from: [bx, by], to: [tx, ty], at: now });
  return { ok: true, changed: true };
}

// ---------------------------------------------------------------------------
// v1.9: Lançador
// ---------------------------------------------------------------------------
// Bomba comum elegível: default/extra (não NUKE), viva, no chão, não
// congelada, na casa do jogador ou numa das 4 vizinhas ortogonais.
function isThrowableBomb(room, p, b, now) {
  if (!b || b.exploding || b.heldBy || b.flying) return false;
  if (b.kind !== 'default' && b.kind !== 'extra') return false;
  if (b.frozenUntil && b.frozenUntil > now) return false;
  const [px, py] = nearestCell(p);
  return Math.abs(b.x - px) + Math.abs(b.y - py) <= 1;
}

// Mais próxima do centro do jogador (px até o centro da bomba); empate: a
// própria bomba primeiro, depois a de menor id.
function nearestThrowableBomb(room, p, now) {
  let best = null;
  let bd = Infinity;
  let bOwn = false;
  for (const b of room.bombs) {
    if (!isThrowableBomb(room, p, b, now)) continue;
    const bx = (b.x + 0.5) * TILE;
    const by = (b.y + 0.5) * TILE;
    const d = Math.hypot(p.x - bx, p.y - by);
    const own = b.ownerId === p.id;
    if (!best || d < bd - 1e-9 ||
        (Math.abs(d - bd) <= 1e-9 && ((own && !bOwn) || (own === bOwn && b.id < best.id)))) {
      best = b;
      bd = d;
      bOwn = own;
    }
  }
  return best;
}

// Solta a bomba que está na mão na casa atual do jogador, sem mexer no pavio
// (sem reset) e sem iniciar recarga.
function dropHeldBomb(room, p, now) {
  let bomb = null;
  for (const b of room.bombs) if (b.heldBy === p.id) { bomb = b; break; }
  if (p.aimBombId) p.aimBombId = 0;
  if (!bomb || bomb.exploding) return bomb;
  const [cx, cy] = nearestCell(p);
  bomb.heldBy = 0;
  bomb.flying = null;
  bomb.x = cx;
  bomb.y = cy;
  bomb.ex = (cx + 0.5) * TILE;
  bomb.ey = (cy + 0.5) * TILE;
  if (room && Array.isArray(room.fx)) {
    room.fx.push({ k: 'throwCancel', x: cx, y: cy, id: p.id, bomb: bomb.id, owner: bomb.ownerId });
  }
  return bomb;
}

// Células de uma linha reta (Bresenham) da casa do jogador até o alvo,
// excluindo a origem. Usada para seguir a direção do cursor quando ele aponta
// além do alcance de 3 casas ou fora do mapa.
function throwLineCells(px, py, tx, ty) {
  const cells = [];
  if (tx === px && ty === py) return cells;
  let x = px;
  let y = py;
  const dx = Math.abs(tx - px);
  const dy = Math.abs(ty - py);
  const sx = px < tx ? 1 : -1;
  const sy = py < ty ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard < 64; guard++) {
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
    cells.push([x, y]);
    if (x === tx && y === ty) break;
  }
  return cells;
}

// Alvo efetivo do arremesso (mira livre dentro do raio circular de 3 casas,
// distância euclidiana): o arco passa por cima de tijolo/bomba/jogador/power-up
// E de paredes, então qualquer casa T_EMPTY sem bomba no chão e diferente da
// casa do jogador pode receber a bomba.
//  - Cursor dentro do mapa e do raio numa casa válida: pousa exatamente ali.
//  - Cursor dentro do mapa e do raio numa casa inválida (parede/tijolo/bomba):
//    escolhe a casa válida mais próxima dela dentro do raio (empate: mais
//    perto de quem arremessa; depois y/x para ser determinístico).
//  - Cursor além do raio ou fora do mapa/arena: percorre a reta na direção
//    apontada enquanto a casa estiver dentro do raio circular de 3 casas e usa a
//    casa válida mais distante nessa direção.
// Sem casa válida devolve null (NO_SPACE).
function resolveThrowTarget(room, p, wantX, wantY) {
  if (!room || !room.map || !p) return null;
  const tx = Number(wantX);
  const ty = Number(wantY);
  if (!Number.isInteger(tx) || !Number.isInteger(ty)) return null;
  const [px, py] = nearestCell(p);
  if (tx === px && ty === py) return null;
  const range = CHARS.lancador.range;
  const valid = (x, y) =>
    x >= 0 && y >= 0 && x < COLS && y < ROWS &&
    !(x === px && y === py) &&
    room.map[y][x] === T_EMPTY && !bombAt(room, x, y);
  const inMap = tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS;
  const inRange = (tx - px) * (tx - px) + (ty - py) * (ty - py) <= range * range;
  if (!inMap || !inRange) {
    // Fora do raio/mapa: maior distância válida (até 3 casas, dentro do
    // círculo) na direção do cursor.
    const line = throwLineCells(px, py, tx, ty);
    let farthest = null;
    for (const [x, y] of line) {
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      const ddx = x - px;
      const ddy = y - py;
      if (ddx * ddx + ddy * ddy > range * range) break;
      if (valid(x, y)) farthest = { x, y };
    }
    return farthest;
  }
  const gx = tx;
  const gy = ty;
  if (valid(gx, gy)) return { x: gx, y: gy };
  let best = null;
  let bestDg = Infinity;
  let bestDo = Infinity;
  const y0 = Math.max(0, py - range);
  const y1 = Math.min(ROWS - 1, py + range);
  const x0 = Math.max(0, px - range);
  const x1 = Math.min(COLS - 1, px + range);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!valid(x, y)) continue;
      const ddx = x - px;
      const ddy = y - py;
      if (ddx * ddx + ddy * ddy > range * range) continue; // fora do raio circular
      const dg = (x - gx) * (x - gx) + (y - gy) * (y - gy);
      const dorig = (x - px) * (x - px) + (y - py) * (y - py);
      if (dg < bestDg || (dg === bestDg && dorig < bestDo) ||
          (dg === bestDg && dorig === bestDo && (!best || y < best.y || (y === best.y && x < best.x)))) {
        best = { x, y };
        bestDg = dg;
        bestDo = dorig;
      }
    }
  }
  return best;
}

// Confirma o arremesso da bomba na mão: valida o alvo, ajusta
// o pavio mínimo, inicia o voo, marca a recarga e ocupa o CD de plantar de
// quem arremessou durante todo o voo. Se a bomba é a padrão do próprio
// arremessador ela continua ocupando o slot dele (o CD normal segue até
// explodir); se é de outro dono (ou extra própria), o arremesso ocupa o CD
// da padrão só no voo e updateFlyingBombs devolve no pouso.
function confirmThrow(room, p, msg, now) {
  if (!p || !p.alive || !p.inRound) return { ok: false, code: 'DEAD', msg: 'Não dá para lançar agora.' };
  if (p.stunUntil && now < p.stunUntil) return { ok: false, code: 'STUNNED', msg: 'Atordoado pelo Shock — aguarde.' };
  if (cleanChar(p.char) !== 'lancador' || !p.aimBombId) {
    return { ok: false, code: 'NOT_AIMING', msg: 'Use a habilidade para segurar uma bomba primeiro.' };
  }
  const bomb = room.bombs.find((b) => b.id === p.aimBombId && b.heldBy === p.id && !b.exploding);
  if (!bomb) {
    p.aimBombId = 0;
    return { ok: false, code: 'NO_BOMB', msg: 'A bomba não está mais na mão.' };
  }
  const target = resolveThrowTarget(room, p, msg && msg.x, msg && msg.y);
  if (!target) return { ok: false, code: 'NO_SPACE', msg: 'Não há casa livre para a bomba cair.' };
  const cfg = CHARS.lancador;
  const fromX = Number.isFinite(bomb.ex) ? bomb.ex : (bomb.x + 0.5) * TILE;
  const fromY = Number.isFinite(bomb.ey) ? bomb.ey : (bomb.y + 0.5) * TILE;
  const toX = (target.x + 0.5) * TILE;
  const toY = (target.y + 0.5) * TILE;
  bomb.heldBy = 0;
  p.aimBombId = 0;
  bomb.x = target.x;
  bomb.y = target.y;
  bomb.ex = toX;
  bomb.ey = toY;
  bomb.explodeAt = Math.max(bomb.explodeAt, now + cfg.minFuseMs);
  // v1.9: voo em arco com velocidade fixa (px/ms): a duração é a distância em
  // px entre os centros dividida pela velocidade — o que é fixo é a velocidade.
  const flightDist = Math.hypot(toX - fromX, toY - fromY);
  const speed = Math.max(0, cfg.flightSpeed);
  const dur = speed > 0 ? flightDist / speed : 0;
  bomb.flying = { fromX, fromY, toX: target.x, toY: target.y, startAt: now, landAt: now + dur, dur };
  // v1.9: CD de plantar do Lançador — fica travado em 100% durante todo o voo
  // e, quando a bomba cai no chão, começa a andar do 100% ao 0% no tempo
  // normal de plantar (FUSE_MS). Não dá para plantar nada enquanto não zera.
  // A bomba padrão do próprio arremessador continua no slot normal
  // (`activeDefault`) até explodir; a de outro dono (ou extra) não mexe no
  // slot, só no CD de plantar. Se outro Lançador re-arremessar a bomba, o CD
  // de plantar do arremessador anterior é liberado.
  const prevThrownBy = bomb.thrownBy || 0;
  if (prevThrownBy && prevThrownBy !== p.id) {
    const prev = room.players.get(prevThrownBy);
    if (prev) prev.plantLockUntil = 0;
  }
  p.plantLockUntil = now + dur + FUSE_MS;
  bomb.thrownBy = p.id;
  p.abilityReadyAt = now + cfg.cooldownMs;
  p.inputDir = 0;
  p.tapDir = 0;
  p.tapUntil = 0;
  stopPlayer(p);
  p.lastMoveAt = now;
  room.fx.push({
    k: 'throw', id: p.id, bomb: bomb.id, owner: bomb.ownerId, char: 'lancador',
    fx: fromX, fy: fromY, x: target.x, y: target.y, tx: target.x, ty: target.y, ms: dur,
  });
  traceBot(room, { t: 'throw', id: p.id, bomb: bomb.id, owner: bomb.ownerId, fromX, fromY, x: target.x, y: target.y, at: now });
  return { ok: true, changed: true };
}

// Aterrissa as bombas em voo (fim da animação): viram bomba comum no chão.
function updateFlyingBombs(room, now) {
  for (const b of room.bombs) {
    if (!b.flying) continue;
    if (now < b.flying.landAt) continue;
    const f = b.flying;
    b.flying = null;
    b.x = f.toX;
    b.y = f.toY;
    b.ex = (f.toX + 0.5) * TILE;
    b.ey = (f.toY + 0.5) * TILE;
    b.placedAt = now;
    // v1.9: o CD de plantar de quem arremessou NÃO destrava aqui: ele começa a
    // andar no pouso e só zera em `plantLockUntil` (pouso + FUSE_MS).
    room.fx.push({ k: 'throwLand', id: b.id, owner: b.ownerId, x: f.toX, y: f.toY, ex: b.ex, ey: b.ey, char: 'lancador' });
  }
}

// Mantém coerente a mira do Lançador depois de mortes/anéis/borboleta:
// bomba presa a um jogador morto/fora da rodada cai na casa dele; mira de
// bomba que sumiu é limpa (o CD da bomba é devolvido no pouso ou em
// processExplosions/sealCells se a bomba sumir ainda em voo).
function sweepLancadorState(room, now) {
  for (const p of room.players.values()) {
    if (p.aimBombId) {
      const b = room.bombs.find((x) => x.id === p.aimBombId);
      if (!p.alive || !p.inRound) {
        if (b && b.heldBy === p.id && !b.exploding) dropHeldBomb(room, p, now);
        p.aimBombId = 0;
      } else if (!b || b.heldBy !== p.id || b.exploding) {
        p.aimBombId = 0;
      }
    }
  }
  for (const b of room.bombs) {
    if (!b.heldBy) continue;
    const hp = room.players.get(b.heldBy);
    if (!hp || !hp.alive || !hp.inRound || hp.aimBombId !== b.id) {
      const cx = b.x, cy = b.y;
      b.heldBy = 0;
      b.ex = (cx + 0.5) * TILE;
      b.ey = (cy + 0.5) * TILE;
      if (hp && hp.aimBombId === b.id) hp.aimBombId = 0;
    }
  }
}

function useAbility(room, p, msg, now) {
  if (!p.alive || !p.inRound) return { ok: false, quiet: true };
  if (p.stunUntil && now < p.stunUntil) return { ok: false, code: 'STUNNED', msg: 'Atordoado pelo Shock — aguarde.' };
  updateTemporaryBuffs(room, p, now);
  const char = cleanChar(p.char);
  const cfg = CHARS[char];
  const dir = abilityDir(p, msg);

  if (char === 'lancador') {
    if (p.aimBombId) {
      // Cancela a mira: solta a bomba na casa atual, com o pavio que restava
      // (sem reset) e sem iniciar recarga.
      const dropped = dropHeldBomb(room, p, now);
      if (dropped) traceBot(room, { t: 'throwCancel', id: p.id, bomb: dropped.id, x: dropped.x, y: dropped.y, at: now });
      p.inputDir = 0;
      p.tapDir = 0;
      p.tapUntil = 0;
      return { ok: true, changed: true };
    }
    if (now < (p.abilityReadyAt || 0)) {
      return { ok: false, code: 'COOLDOWN', msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).` };
    }
    let target = null;
    const wantId = msg && Number.isInteger(msg.bombId) ? msg.bombId : null;
    if (wantId != null) {
      const want = room.bombs.find((b) => b.id === wantId);
      if (want && isThrowableBomb(room, p, want, now)) target = want;
      else return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba comum para lançá-la.' };
    } else {
      target = nearestThrowableBomb(room, p, now);
      if (!target) return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba comum para lançá-la.' };
    }
    const [cx, cy] = nearestCell(p);
    target.heldBy = p.id;
    target.flying = null;
    target.x = cx;
    target.y = cy;
    target.ex = (cx + 0.5) * TILE;
    target.ey = (cy + 0.5) * TILE;
    p.aimBombId = target.id;
    p.inputDir = 0;
    p.tapDir = 0;
    p.tapUntil = 0;
    p.dir = dir;
    stopPlayer(p);
    p.lastMoveAt = now;
    room.fx.push({ k: 'throwGrab', id: p.id, bomb: target.id, x: cx, y: cy, owner: target.ownerId, char: 'lancador' });
    traceBot(room, { t: 'throwGrab', id: p.id, bomb: target.id, owner: target.ownerId, at: now });
    return { ok: true, changed: true };
  }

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
    // A bomba NUKE é imune ao Toque Congelante (humanos e bots): não pode ser
    // congelada por nenhuma via, não altera pavio/posição, não gasta a
    // habilidade, não trava frozenBombId e não entra em recarga.
    let target = null;
    const wantId = msg && Number.isInteger(msg.bombId) ? msg.bombId : null;
    if (wantId != null) {
      // Alvo explícito (usado pela IA dos bots para escolher a bomba exata):
      // precisa estar ao alcance (Chebyshev <= 1), vivo, não congelado e não ser
      // NUKE. É ESTRITO: se o alvo pedido não vale, não troca por outra bomba.
      const want = room.bombs.find((b) => b.id === wantId);
      if (want && want.kind === 'nuke') {
        return { ok: false, code: 'NUKE_IMMUNE', msg: 'Não dá para congelar a bomba nuclear.' };
      }
      if (want && !want.exploding && !want.heldBy && !want.flying && !(want.frozenUntil > now) &&
          Math.max(Math.abs(want.x - p.cx), Math.abs(want.y - p.cy)) <= 1) {
        target = want;
      } else {
        return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba para congelá-la.' };
      }
    } else {
      target = nearbyBomb(room, p, dir, false, now);
      if (!target) {
        if (adjacentNuke(room, p)) {
          return { ok: false, code: 'NUKE_IMMUNE', msg: 'Não dá para congelar a bomba nuclear.' };
        }
        return { ok: false, code: 'NO_BOMB', msg: 'Chegue perto de uma bomba para congelá-la.' };
      }
    }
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
    // v1.8: Supercharged reduz o CD da habilidade em 30%·p.
    const cdFactor = isSupercharged(p, now) ? 1 - RULES.BOLT_CD_REDUCTION * (p.superchargedPotency || 0) : 1;
    p.abilityReadyAt = now + cfg.cooldownMs * cdFactor;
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
        // v1.8: Raio da Arena Voltaica — Supercharged/Shock/Atordoamento
        supercharged: isSupercharged(p, now)
          ? {
              left: Math.max(0, p.superchargedUntil - now),
              total: p.superchargedTotal,
              potency: p.superchargedPotency,
            }
          : null,
        boltCdLeft: p.boltCdUntil && now < p.boltCdUntil ? Math.max(0, p.boltCdUntil - now) : 0,
        stunLeft: p.stunUntil && now < p.stunUntil ? Math.max(0, p.stunUntil - now) : 0,
        shockLeft: p.shockUntil && now < p.shockUntil ? Math.max(0, p.shockUntil - now) : 0,
        shockSlow: p.shockUntil && now < p.shockUntil ? p.shockSlow : 0,
        dazeLeft: p.dazeUntil && now < p.dazeUntil ? Math.max(0, p.dazeUntil - now) : 0,
        dazeSlow: p.dazeUntil && now < p.dazeUntil ? p.dazeSlow : 0,
        freezing: !!p.frozenBombId,
        // v1.9: Lançador — bomba segurada na mira (CD da bomba via activeDefault)
        aimBombId: p.aimBombId || 0,
        // v1.9: Lançador — CD de plantar travado pelo arremesso (ms restantes;
        // no voo fica acima de FUSE_MS = 100% travado e no pouso começa a andar)
        plantLockLeft: p.plantLockUntil ? Math.max(0, p.plantLockUntil - now) : 0,
        // v1.4.1: epoch de teleporte — quando muda, o cliente adota a posição do
        // servidor na hora (corrige o Salto Arcano que ficava preso no lugar antigo).
        tp: p.teleportSeq || 0,
      };
    }),
    bombs: room.bombs.map((b) => {
      const frozen = !!b.frozenUntil && b.frozenUntil > now;
      const cen = bombCenter(b);
      return {
        id: b.id,
        x: b.x,
        y: b.y,
        // v2: centro exato em px (o NUKE guarda o ponto capturado no
        // lançamento; a bomba comum fica no meio da casa). O cliente usa
        // ex/ey para desenhar a queda, o círculo e o estouro no pixel certo.
        ex: Math.round(cen.ex * 100) / 100,
        ey: Math.round(cen.ey * 100) / 100,
        left: Math.max(0, b.explodeAt - now),
        fuseMs: b.fuseMs || FUSE_MS,
        range: b.range,
        owner: b.ownerId,
        req: b.req != null ? b.req : undefined,
        kind: b.kind || 'default',
        char: b.char || (b.owner && b.owner.char) || 'robo',
        frozen,
        frozenLeft: frozen ? Math.max(0, b.frozenUntil - now) : 0,
        // v1.9: Lançador — bomba na mão de um jogador / em voo até a casa de pouso
        held: b.heldBy || 0,
        thrower: b.thrownBy || 0,
        flying: b.flying
          ? {
              fx: Math.round(b.flying.fromX * 100) / 100,
              fy: Math.round(b.flying.fromY * 100) / 100,
              tx: b.flying.toX,
              ty: b.flying.toY,
              left: Math.max(0, b.flying.landAt - now),
              dur: b.flying.dur,
            }
          : undefined,
      };
    }),
    flames: room.flames.map((f) => ({ x: f.x, y: f.y, left: Math.max(0, f.until - now), char: f.char || 'robo' })),
    powerups: room.powerups.map((u) => ({ x: u.x, y: u.y, k: u.k })),
    winnerId: room.winnerId,
    championId: room.championId,
    lastRoundReason: room.lastRoundReason || null,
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

    // 1) movimento: humanos são simulados no próprio cliente (mensagem 'move');
    // bots usam o mesmo núcleo contínuo por pixel, com IA de waypoints aqui.
    for (const p of room.players.values()) {
      if (p.isBot && p.inRound && p.alive) updateBotContinuous(room, p, now, dt);
    }

    // 1.5) v1.4.2: sem empurrão automático — o Boneco de Neve só empurra a
    // bomba congelada andando contra ela (tratado em applyClientMove/bump).

    // 2) chamas expiradas + pouso das bombas arremessadas + explosões
    room.flames = room.flames.filter((f) => f.until > now);
    updateFlyingBombs(room, now);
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

    // 3.5) eventos da arena: fechamento em anéis e evento especial do mapa (com aviso)
    updateArenaEvents(room, now);
    // 3.6) v1.9: solta bombas na mão de quem morreu (ex.: anel) e limpa travas
    sweepLancadorState(room, now);

    // 4) fim de rodada? Último de pé vence; se o tempo limite (1–3 min) zerar
    // com 2+ jogadores vivos, a rodada termina em empate por tempo e CADA
    // SOBREVIVENTE ganha 1 ponto.
    const alive = [];
    for (const p of room.players.values()) if (p.inRound && p.alive) alive.push(p);
    const timedOut = alive.length > 1 && room.events && now >= room.events.limitAt;
    if (alive.length <= 1 || timedOut) {
      room.winnerId = !timedOut && alive.length === 1 ? alive[0].id : null;
      room.lastRoundReason = timedOut ? 'timeout' : room.winnerId ? 'lastAlive' : 'wipe';
      if (room.winnerId) alive[0].score += 1;
      if (timedOut) for (const p of alive) p.score += 1;
      const winner = room.winnerId ? room.players.get(room.winnerId) : null;
      // Campeão da partida: o vencedor da rodada ou, no empate por tempo, o
      // sobrevivente que bateu a meta (maior placar; empate desempata pela vaga).
      const champion = winner
        ? (winner.score >= MATCH_TARGET ? winner : null)
        : timedOut
          ? alive.filter((p) => p.score >= MATCH_TARGET).sort((a, b) => b.score - a.score || a.slot - b.slot)[0] || null
          : null;
      room.fx.push({ k: 'roundEnd', winnerId: room.winnerId, reason: room.lastRoundReason });
      for (const p of room.players.values()) {
        // v1.9: fim de rodada solta a bomba na mão (pavio preservado)
        if (p.aimBombId) dropHeldBomb(room, p, now);
        p.aimBombId = 0;
        p.inputDir = 0;
        p.tapDir = 0;
        p.tapUntil = 0;
        p.bombPressed = false;
      }
      if (champion) {
        room.phase = 'matchEnd';
        room.championId = champion.id;
        room.nextRoundAt = null;
        // v1.4.1: ao fim da partida cada bot tem chance de trocar de personagem.
        for (const p of room.players.values()) {
          if (!p.isBot) continue;
          if (Math.random() < BOT_CHAR_SWAP_CHANCE) {
            const next = randomOtherChar(p.char);
            if (next !== p.char) {
              // O Campo de Força é exclusivo do Robô: ao trocar de personagem,
              // descarta o escudo ativo para a Maga/Neve não herdar a bolha.
              p.shieldUntil = 0;
              p.shieldUsed = false;
              p.shieldGraceBoom = 0;
              p.shieldGraceUntil = 0;
              p.char = next;
            }
          }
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
// IA dos bots (v2: movimento contínuo + habilidades + NUKE)
// ---------------------------------------------------------------------------
// Os bots jogam com as mesmas regras dos humanos: andam por pixel com o núcleo
// contínuo (HALF=13, colisão em amostras <= 6 px, crédito de movimento), param
// no meio da casa, contornam quinas, coletam power-ups ao mudar de casa, usam
// habilidades (Robô/Maga/Neve) e o NUKE (carga de 0,45 s parado, centro exato
// em px). O nível controla só inteligência/decisão: latência de reação,
// cadência de decisão, hesitações, erros de fuga e a qualidade das escolhas.
// A velocidade é a mesma dos humanos para todos os níveis — inclusive na fuga
// (sem bônus de corrida): a única vantagem dos bots é a inteligência deles.
const BOT_SAFE_EXTRA_MS = 600;            // margem além do maior pavio possível
// Margem extra para o bot conseguir SAIR de uma casa antes do perigo chegar
// (além do tempo de um passo): o fechamento/evento especial mata pela caixa
// (HALF = 13 px), então entrar numa casa que fecha "em cima da hora" é morte.
const BOT_EXIT_MARGIN_MS = 450;
// Janela de segurança da arena: o bot trata como "zona de fuga" qualquer casa
// dos anéis que ainda vão fechar (ou das casas marcadas pelo evento especial)
// que vão virar parede nos próximos 14 s. Tempo de sobra para atravessar o corredor do anel
// (as vezes com tijolos bloqueando a saída) e sair para o miolo.
const BOT_ARENA_AVOID_MS = 14000;
// Ao atravessar uma casa que vai virar parede, folga extra além de um passo:
// evita rotas que rasparam o fechamento do anel (ex.: fugir de bomba correndo
// pelo próprio anel nos últimos instantes).
const BOT_ARENA_TRANSIT_EXTRA_MS = 1200;
// Enquanto o anel vai fechar em breve, o bot não planta bomba (comum ou NUKE)
// a até 2 casas dele: a explosão bloquearia a rota de fuga para dentro do
// anel e o deixaria prensado contra a parede que está subindo.
const BOT_RING_PLANT_QUIET_MS = 4500;
const BOT_RING_PLANT_BUFFER = 2;

function botArenaQuiet(room, p, now) {
  const ev = room.events;
  if (!ev || ev.shrinkDone || ev.nextShrinkAt == null || !ev.bounds) return false;
  if (ev.nextShrinkAt - now > BOT_RING_PLANT_QUIET_MS) return false;
  const b = ev.bounds;
  const dist = Math.min(p.cx - b.l, b.r - p.cx, p.cy - b.t, b.b - p.cy);
  return dist <= BOT_RING_PLANT_BUFFER;
}
const BOT_NUKE_OFFSETS = [0.5, 0.3, 0.7]; // centros fracionários (caixa cabe na casa)

function botLv(p) {
  return BOT_LEVELS[p.botLevel] || BOT_LEVELS.medium;
}
function botReactionMs(lv) {
  return lv.reactMin + Math.random() * Math.max(0, lv.reactMax - lv.reactMin);
}
function botDeadline(now) {
  return now + Math.max(FUSE_MS, CHARS.neve.freezeMs) + BOT_SAFE_EXTRA_MS;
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
    // fuga
    fleeing: false,
    slipped: false,
    slipDir: 0,
  };
}

function resetBotAi(p, now) {
  const level = cleanBotLevel(p.ai && p.ai.level ? p.ai.level : p.botLevel);
  p.ai = makeBotAi(level);
  p.ai.bombCooldown = now + 350 + Math.random() * 500;
  p.ai.thinkAt = now + 100 + Math.random() * 200;
  p.ai.nukeEvalAt = now + 250;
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

// Mapa de perigo (ms em que cada casa começa a queimar; Infinity = livre).
// v2: o NUKE marca as casas cobertas pelo círculo medido do centro exato da
// bomba (ex, ey em px) até o centro da casa — inclusive o alvo em pixel
// fracionário e as bombas de outros bots/humanos (lidas do snapshot/room).
// Perigo só dos eventos da arena: todos os anéis que ainda vão fechar (cada
// casa vira parede no seu shrinkTimes[i]) e as casas marcadas pelo evento
// especial (viram parede em events.pending.at). Sem cronograma (compatibilidade), usa nextShrinkAt na
// borda atual de bounds.
// Limites do miolo projetados para o instante t (aplica os anéis agendados
// até t a partir do estado atual).
function projectedBoundsAt(room, t) {
  const ev = room.events;
  if (!ev || !ev.bounds) return null;
  const b = { l: ev.bounds.l, r: ev.bounds.r, t: ev.bounds.t, b: ev.bounds.b };
  if (!ev.schedule) return b;
  const target = RULES.SHRINK_BOUNDS;
  const times = ev.schedule.shrinkTimes || [];
  for (let i = ev.shrinkIdx || 0; i < times.length; i++) {
    if (ev.startedAt + times[i] > t) break;
    if (b.l < target.l) b.l += 1;
    if (b.r > target.r) b.r -= 1;
    if (b.t < target.t) b.t += 1;
    if (b.b > target.b) b.b -= 1;
  }
  return b;
}

// Casas afetadas por um raio pendente: sempre a cruz de alcance 1 (alvo + 4
// vizinhos ortogonais, na ordem alvo/+x/−x/+y/−y), recortada nos limites do
// mapa — inclusive em arena pequena (7×5/5×5). Não existe mais raio fraco.
function boltAreaForStrike(room, s) {
  const cells = [[s.x, s.y], [s.x + 1, s.y], [s.x - 1, s.y], [s.x, s.y + 1], [s.x, s.y - 1]];
  return cells.filter(([x, y]) => x >= 0 && y >= 0 && x < COLS && y < ROWS);
}

// Marca a área dos raios pendentes como perigo no instante do impacto. Bots
// não-Robôs tratam a cruz como zona de perigo nos 2 s até o impacto;
// bots Robô fora do CD não precisam fugir (não levam Shock). Durante o CD
// para receber raio, o Robô trata a área como qualquer outro personagem.
function addBoltDanger(room, d, p, now) {
  const ev = room.events;
  if (!ev || ev.kind !== 'voltaic-gem' || !Array.isArray(ev.pending) || !ev.pending.length) return;
  if (p && cleanChar(p.char) === 'robo' && !isRobotBoltLocked(p, now)) return;
  for (const s of ev.pending) {
    for (const [x, y] of boltAreaForStrike(room, s)) {
      if (s.at < d[y][x]) d[y][x] = s.at;
    }
  }
}

function arenaDangerMap(room, p, now) {
  const d = Array.from({ length: ROWS }, () => new Float64Array(COLS).fill(Infinity));
  const evArena = room.events;
  if (evArena && evArena.bounds && !evArena.shrinkDone && evArena.schedule) {
    // TODOS os anéis que ainda vão fechar, cada um com o seu instante (não só
    // o próximo): em rodadas curtas (1:00) os anéis fecham a cada ~6,7 s e o
    // bot precisa enxergar o anel seguinte antes de o anterior fechar para
    // atravessar o corredor/abrir tijolos com a janela de fuga inteira.
    const target = RULES.SHRINK_BOUNDS;
    const b = { l: evArena.bounds.l, r: evArena.bounds.r, t: evArena.bounds.t, b: evArena.bounds.b };
    const times = evArena.schedule.shrinkTimes || [];
    const add = (x, y, at) => { if (at < d[y][x]) d[y][x] = at; };
    for (let i = evArena.shrinkIdx; i < times.length; i++) {
      const at = evArena.startedAt + times[i];
      let any = false;
      // Mesma ordem de peekNextShrink: colunas esquerda/direita (t..b) e
      // linhas cima/baixo (l..r) com os limites ANTES deste passo.
      if (b.l < target.l) { for (let y = b.t; y <= b.b; y++) add(b.l, y, at); any = true; }
      if (b.r > target.r) { for (let y = b.t; y <= b.b; y++) add(b.r, y, at); any = true; }
      if (b.t < target.t) { for (let x = b.l; x <= b.r; x++) add(x, b.t, at); any = true; }
      if (b.b > target.b) { for (let x = b.l; x <= b.r; x++) add(x, b.b, at); any = true; }
      if (!any) break;
      if (b.l < target.l) b.l += 1;
      if (b.r > target.r) b.r -= 1;
      if (b.t < target.t) b.t += 1;
      if (b.b > target.b) b.b -= 1;
    }
  } else if (evArena && evArena.bounds && !evArena.shrinkDone && evArena.nextShrinkAt != null) {
    // Compatibilidade para eventos sem cronograma (testes antigos): marca a
    // borda atual dos limites como o próximo anel a fechar.
    const b = evArena.bounds;
    const at = evArena.nextShrinkAt;
    for (let y = b.t; y <= b.b; y++) {
      if (at < d[y][b.l]) d[y][b.l] = at;
      if (at < d[y][b.r]) d[y][b.r] = at;
    }
    for (let x = b.l; x <= b.r; x++) {
      if (at < d[b.t][x]) d[b.t][x] = at;
      if (at < d[b.b][x]) d[b.b][x] = at;
    }
  }
  addBoltDanger(room, d, p, now);
  return d;
}

// Conta quantas casas vazias (mapa) encostam nesta casa. 1 = beco sem saída.
function botOpenNeighbors(room, x, y) {
  let n = 0;
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (room.map[ny][nx] === T_EMPTY) n++;
  }
  return n;
}

// Casa vazia ligada ao miolo final da arena por um caminho de casas vazias
// (tijolos e paredes bloqueiam). Muda conforme os tijolos são quebrados.
function arenaCoreReach(room) {
  const reach = Array.from({ length: ROWS }, () => new Uint8Array(COLS));
  const core = RULES.SHRINK_BOUNDS;
  const queue = [];
  for (let y = core.t; y <= core.b; y++) {
    for (let x = core.l; x <= core.r; x++) {
      if (room.map[y][x] === T_EMPTY && !reach[y][x]) {
        reach[y][x] = 1;
        queue.push([x, y]);
      }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head];
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (reach[ny][nx] || room.map[ny][nx] !== T_EMPTY) continue;
      reach[ny][nx] = 1;
      queue.push([nx, ny]);
    }
  }
  return reach;
}

function dangerMap(room, extraBomb, now, p, excludeBombId) {
  // Fechamento da arena: o próximo anel que vira parede (aviso vermelho) vira
  // perigo a partir do instante do fechamento — os bots saem do anel antes de
  // ele fechar, em vez de serem esmagados como qualquer jogador distraído.
  const d = arenaDangerMap(room, p, now);
  // v1.8: Robô Supercharged é imune a explosões de bombas comuns (inclusive
  // as próprias) e atravessa essas chamas; só Nuke e anéis o ameaçam.
  const immuneCommon = !!(p && cleanChar(p.char) === 'robo' && isSupercharged(p, now));
  // Chamas ativas bloqueiam a casa agora (não são "explosão futura"): marca o
  // instante atual, então nunca contam como destino seguro e são desviadas.
  for (const f of room.flames) {
    if (immuneCommon && f.kind !== 'nuke') continue;
    if (f.until > now && now < d[f.y][f.x]) d[f.y][f.x] = now;
  }
  const bombs = extraBomb ? room.bombs.concat([extraBomb]) : room.bombs;
  for (const b of bombs) {
    if (excludeBombId != null && b.id === excludeBombId) continue;
    // Imune só enquanto o Supercharged ainda estiver ativo no instante da
    // explosão: se o efeito acabar antes do pavio, a bomba comum volta a ferir
    // (plantar perto dela confiando na imunidade que expira era morte certa).
    if (immuneCommon && b.kind !== 'nuke' && isSupercharged(p, b.explodeAt)) continue;
    const t = b.explodeAt;
    if (b.kind === 'nuke') {
      const cen = bombCenter(b);
      const lim = Number(b.range) > 0 ? b.range : NUKE_RADIUS;
      for (const [x, y] of nukeBlastCellsAt(cen.ex, cen.ey, lim, room.map)) {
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
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
        const tile = room.map[y][x];
        if (tile === T_WALL) break;
        if (t < d[y][x]) d[y][x] = t;
        if (tile === T_BRICK) break;
      }
    }
  }
  return d;
}

// Menor instante de perigo entre as casas tocadas pela caixa do jogador.
function dangerAtBox(danger, x, y) {
  const c = boxCells(x, y);
  let m = Infinity;
  for (let cy = c.t; cy <= c.b; cy++) {
    for (let cx = c.l; cx <= c.r; cx++) {
      if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return -Infinity;
      if (danger[cy][cx] < m) m = danger[cy][cx];
    }
  }
  return m;
}
function boxTouchesCellPx(x, y, cx, cy) {
  const c = boxCells(x, y);
  return cx >= c.l && cx <= c.r && cy >= c.t && cy <= c.b;
}

// Dá para plantar (bomba comum ou o NUKE da próxima carga) e ainda escapar a
// pé? O fantasma da explosão é medido na posição exata (px) do bot.
function botEscapeInfo(room, p, now, nukeNext) {
  const pcx = p.cx, pcy = p.cy;
  const ghost = nukeNext
    ? { x: pcx, y: pcy, ex: p.x, ey: p.y, range: nukeRadiusFor(p), explodeAt: now + FUSE_MS, kind: 'nuke' }
    : { x: pcx, y: pcy, range: p.range, explodeAt: now + FUSE_MS, kind: 'default' };
  const danger = dangerMap(room, ghost, now, p);
  const stepMs = stepMsForPlayer(p, now);
  const exitMargin = stepMs + BOT_EXIT_MARGIN_MS;
  const deadline = botDeadline(now);
  const queue = [{ x: pcx, y: pcy, d: 0 }];
  const seen = new Set([key(pcx, pcy)]);
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.d > 0 && danger[cur.y][cur.x] > deadline) return { ok: true, steps: cur.d, danger };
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
      if (danger[ny][nx] <= arrive + exitMargin) continue;
      queue.push({ x: nx, y: ny, d: cur.d + 1 });
    }
  }
  return { ok: false, steps: Infinity, danger };
}

function canBombSafely(room, p, now) {
  const nukeNext = (p.nuke || 0) > 0 && (p.activeDefault || 0) < 1;
  return botEscapeInfo(room, p, now, nukeNext).ok;
}

// Rota de fuga a pé a partir da casa atual: BFS até a primeira casa sem perigo
// nenhum (tempo de chegada com margem). Retorna { cells, firstDir, safe }.
// Sem rota segura, escolhe o corredor que mais atrasa a explosão.
function botFleePath(room, p, now, danger) {
  const stepMs = stepMsForPlayer(p, now);
  const exitMargin = stepMs + BOT_EXIT_MARGIN_MS;
  const deadline = botDeadline(now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  const scx = p.cx, scy = p.cy;
  // Alcança o miolo final (5×5) a pé, sem quebrar tijolo? Quem já está ligado
  // ao miolo não foge para bolsões sem saída (ex.: uma casa cercada de tijolos
  // atrás do anel, que vira o próximo anel em seguida). Quem ainda está preso
  // num bolsão fechado mantém o comportamento antigo até abrir caminho.
  const coreReach = arenaCoreReach(room);
  const coreOk = !!coreReach[scy][scx];
  // "Casa segura" para a fuga: livre de bombas/chamas dentro do prazo, fora
  // do próximo anel/evento especial que fecha nos próximos segundos e ligada ao
  // miolo do mapa. Sem isso o bot parava em cima da fronteira do anel e
  // ficava oscilando até ser esmagado.
  const cellSafe = (x, y) => danger[y][x] > deadline && arenaDanger[y][x] > arenaCut && (!coreOk || coreReach[y][x]);
  // O bot só atravessa casas que vão virar parede (anel/evento especial) quando
  // já está numa dessas casas e precisa sair para uma casa segura. Quem está
  // em casa segura nunca planeja uma rota que entra no anel.
  const startInArena = arenaDanger[scy][scx] <= arenaCut;
  const arenaPass = (x, y, arrive) => {
    const closeAt = arenaDanger[y][x];
    if (startInArena) return closeAt > arrive + exitMargin + BOT_ARENA_TRANSIT_EXTRA_MS;
    return closeAt > arenaCut;
  };
  // A casa atual já é segura, mas a caixa do jogador pode estar encostando numa
  // casa vizinha que vai queimar (o bot parou em cima da fronteira ao fugir).
  // Não há para onde correr: basta voltar ao centro da casa atual. Sem isso o
  // BFS só olha os vizinhos, não acha rota segura, e o fallback manda atravessar
  // a fronteira de volta — o bot oscila entre as duas casas até o fogo chegar.
  if (cellSafe(scx, scy)) {
    const ccx = (scx + 0.5) * TILE, ccy = (scy + 0.5) * TILE;
    const off = Math.hypot(p.x - ccx, p.y - ccy) > 1.5;
    const cells = off ? [{ x: scx, y: scy }] : [];
    const firstDir = off ? (dirFromVec(ccx - p.x, ccy - p.y) || 0) : 0;
    return { cells, firstDir, safe: true };
  }
  const nodes = [];
  const seen = new Set([key(scx, scy)]);
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    const nx = scx + dx, ny = scy + dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (room.map[ny][nx] !== T_EMPTY) continue;
    if (bombAt(room, nx, ny)) continue;
    const k = key(nx, ny);
    if (seen.has(k)) continue;
    // Chega na vizinha em 1 passo; ela precisa continuar segura por mais um
    // passo + margem para dar tempo de atravessá-la e sair antes do perigo.
    if (danger[ny][nx] <= now + stepMs + exitMargin) continue;
    // Célula do anel: só dá para atravessar quando o bot já está ameaçado
    // pela arena e ainda há tempo de sair antes de fechar; o objetivo final
    // é sempre uma casa fora do anel.
    if (!arenaPass(nx, ny, now + stepMs)) continue;
    seen.add(k);
    nodes.push({ x: nx, y: ny, parent: -1, root: nodes.length, dir, d: 1 });
  }
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cellSafe(cur.x, cur.y)) {
      const cells = [];
      let i = head;
      while (i >= 0) {
        cells.push({ x: nodes[i].x, y: nodes[i].y });
        i = nodes[i].parent;
      }
      cells.reverse();
      return { cells, firstDir: nodes[cur.root].dir, safe: true };
    }
    // 48 passos = mapa inteiro: dá para contornar o anel inteiro (inclusive
    // por dentro de casas do próprio anel ainda abertas) até achar uma saída.
    if (cur.d < 48) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        if (bombAt(room, nx, ny)) continue;
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        const arrive = now + (cur.d + 1) * stepMs;
        if (danger[ny][nx] <= arrive + exitMargin) continue;
        // atravessar o anel só enquanto dá tempo de chegar e sair antes de fechar
        if (!arenaPass(nx, ny, arrive)) continue;
        seen.add(k);
        nodes.push({ x: nx, y: ny, parent: head, root: cur.root, dir, d: cur.d + 1 });
      }
    }
    head++;
  }
  // Sem rota 100% segura: corre para a direção que deixa a caixa longe das
  // chamas/anel pelo maior tempo (avança enquanto o corredor continuar
  // "menos pior"). Casa fora do anel/evento especial vence qualquer casa que
  // vai virar parede (mesmo que ela "demore mais" para fechar que a explosão):
  // entrar no anel é cair numa armadilha, não é fuga.
  // Quanto a casa atual ainda aguenta (bomba/anel) e quanto dá para alcançar
  // adiante. O fallback só anda se ganhar tempo de verdade: sem isso dois
  // vizinhos igualmente cobertos faziam o bot oscilar de um para o outro até o
  // fogo chegar. O alcance olha até 5 passos (com curvas) exigindo que cada
  // casa ainda esteja livre na chegada — assim um corredor que faz curva e abre
  // numa casa melhor continua valendo, mesmo que o primeiro passo tenha o mesmo
  // prazo da casa atual.
  const cellT = (x, y) => Math.min(danger[y][x], arenaDanger[y][x]);
  const curT = cellT(scx, scy);
  const reachT = (nx, ny) => {
    if (danger[ny][nx] <= now + stepMs + exitMargin) return -Infinity;
    let best = cellT(nx, ny);
    const seen = new Set([key(scx, scy), key(nx, ny)]);
    let frontier = [{ x: nx, y: ny, d: 1 }];
    while (frontier.length) {
      const next = [];
      for (const cur of frontier) {
        if (cur.d >= 5) continue;
        for (let dir = 1; dir <= 4; dir++) {
          const [dx, dy] = dirDelta(dir);
          const x = cur.x + dx, y = cur.y + dy;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
          if (room.map[y][x] !== T_EMPTY || bombAt(room, x, y)) continue;
          const k = key(x, y);
          if (seen.has(k)) continue;
          seen.add(k);
          const d = cur.d + 1;
          if (danger[y][x] <= now + d * stepMs + exitMargin) continue;
          const t = cellT(x, y);
          if (t > best) best = t;
          next.push({ x, y, d });
        }
      }
      frontier = next;
    }
    return best;
  };
  // Beco sem saída (só encosta nesta casa) é armadilha quando o anel fecha;
  // só entra nele em último caso (ex.: é a única casa fora da explosão).
  const pickFallback = (deadEnds) => {
    let bDir = 0, bT = -Infinity, bLen = 1, bArenaOk = false;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = scx + dx, ny = scy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY || bombAt(room, nx, ny)) continue;
      if ((botOpenNeighbors(room, nx, ny) <= 1) !== deadEnds) continue;
      const arenaOk = arenaDanger[ny][nx] > arenaCut;
      if (bArenaOk && !arenaOk) continue;
      let t = cellT(nx, ny);
      let len = 1;
      for (let i = 2; i <= 4; i++) {
        const mx = scx + dx * i, my = scy + dy * i;
        if (mx < 0 || my < 0 || mx >= COLS || my >= ROWS) break;
        if (room.map[my][mx] !== T_EMPTY || bombAt(room, mx, my)) break;
        if (arenaDanger[my][mx] <= arenaCut) break; // não alonga a fuga pelo anel
        if (botOpenNeighbors(room, mx, my) <= 1) break;
        const mt = cellT(mx, my);
        if (mt > t + 150) { t = mt; len = i; } else break;
      }
      const score = Math.max(t, reachT(nx, ny));
      if (!(score > curT + 1)) continue; // não troca uma casa perdida por outra igual
      if (arenaOk && !bArenaOk) {
        bArenaOk = true;
        bT = -Infinity;
      }
      if (score > bT) { bT = score; bDir = dir; bLen = len; }
    }
    return bDir ? { dir: bDir, len: bLen } : null;
  };
  const pick = pickFallback(false) || pickFallback(true);
  const bestDir = pick ? pick.dir : 0;
  const bestLen = pick ? pick.len : 1;
  if (!bestDir) {
    // Nenhuma direção ganha tempo: termina de centralizar na casa atual em vez
    // de parar atravessado na fronteira (com a caixa invadindo a casa vizinha
    // que vai queimar). Já no centro, fica parado.
    const ccx = (scx + 0.5) * TILE, ccy = (scy + 0.5) * TILE;
    const off = Math.hypot(p.x - ccx, p.y - ccy) > 1.5;
    const cells = off ? [{ x: scx, y: scy }] : [];
    const firstDir = off ? (dirFromVec(ccx - p.x, ccy - p.y) || 0) : 0;
    return { cells, firstDir, safe: false };
  }
  const [dx, dy] = dirDelta(bestDir);
  const cells = [];
  for (let i = 1; i <= bestLen; i++) cells.push({ x: scx + dx * i, y: scy + dy * i });
  return { cells, firstDir: bestDir, safe: false };
}

function botEscapeDir(room, p, now, danger) {
  return botFleePath(room, p, now, danger).firstDir;
}

// Existe tijolo destrutível encostado nesta casa? (abrir caminho vale como alvo)
function adjacentBrick(room, x, y) {
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (room.map[ny][nx] === T_BRICK) return true;
  }
  return false;
}

// Navegação por grade (BFS) só por casas completamente livres de perigo:
// pontua power-ups (perto), tijolos adjacentes (abrir caminho) e casas
// adjacentes a inimigos (encurralar, conforme chase/jitter do nível).
function botNavigatePath(room, p, danger, lv, now) {
  const cfg = lv || BOT_LEVELS.medium;
  // Só passa por casas que continuam seguras depois de entrar, atravessar e
  // sair com folga (evita planejar rota através de um anel que vai fechar).
  const deadline = botDeadline(now) + BOT_EXIT_MARGIN_MS + stepMsForPlayer(p, now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  const enemyAdj = new Set();
  if (cfg.chase > 0) {
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = q.cx + dx, ny = q.cy + dy;
        if (nx >= 0 && ny >= 0 && nx < COLS && ny < ROWS && room.map[ny][nx] === T_EMPTY) {
          enemyAdj.add(key(nx, ny));
        }
      }
    }
  }
  const powerups = new Set(room.powerups.map((u) => key(u.x, u.y)));
  const nodes = [{ x: p.cx, y: p.cy, d: 0, parent: -1 }];
  const seen = new Set([key(p.cx, p.cy)]);
  let head = 0;
  let bestIdx = -1;
  let bestScore = Infinity;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.d > 0) {
      let score = Infinity;
      if (powerups.has(key(cur.x, cur.y))) score = cur.d;
      if (adjacentBrick(room, cur.x, cur.y)) score = Math.min(score, cur.d * 1.3 + 2);
      if (enemyAdj.has(key(cur.x, cur.y))) score = Math.min(score, cur.d * (0.55 + cfg.chase * 0.6) + 1);
      if (score < Infinity) {
        const s = score + Math.random() * cfg.jitter;
        if (s < bestScore) { bestScore = s; bestIdx = head; }
      }
    }
    if (cur.d < 40) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        if (bombAt(room, nx, ny)) continue;
        if (danger[ny][nx] <= deadline) continue;
        if (arenaDanger[ny][nx] <= arenaCut) continue; // próximo anel/evento especial
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        seen.add(k);
        nodes.push({ x: nx, y: ny, d: cur.d + 1, parent: head });
      }
    }
    head++;
  }
  if (bestIdx === -1) return null;
  const cells = [];
  for (let i = bestIdx; i >= 0; i = nodes[i].parent) {
    if (nodes[i].d === 0) break;
    cells.push({ x: nodes[i].x, y: nodes[i].y });
  }
  cells.reverse();
  return { cells, goal: cells[cells.length - 1] };
}

function botNavigate(room, p, danger, lv, now) {
  const res = botNavigatePath(room, p, danger, lv, now);
  if (!res || !res.cells.length) return 0;
  return dirFromVec(res.cells[0].x - p.cx, res.cells[0].y - p.cy);
}

// Sem alvo (sem tijolo/power-up/inimigo por perto): escolhe um ponto livre a
// algumas casas de distância e caminha até lá — explora o mapa em vez de ficar
// parado, mas com pausas naturais entre um destino e outro.
function botWanderPath(room, p, danger, now) {
  const deadline = botDeadline(now) + BOT_EXIT_MARGIN_MS + stepMsForPlayer(p, now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  const nodes = [{ x: p.cx, y: p.cy, d: 0, parent: -1 }];
  const seen = new Set([key(p.cx, p.cy)]);
  const far = [];
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.d >= 3) far.push(head);
    if (cur.d < 8) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        if (bombAt(room, nx, ny)) continue;
        if (danger[ny][nx] <= deadline) continue;
        if (arenaDanger[ny][nx] <= arenaCut) continue; // próximo anel/evento especial
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        seen.add(k);
        nodes.push({ x: nx, y: ny, d: cur.d + 1, parent: head });
      }
    }
    head++;
  }
  if (!far.length) return null;
  const pick = far[Math.floor(Math.random() * far.length)];
  const cells = [];
  for (let i = pick; i >= 0; i = nodes[i].parent) {
    if (nodes[i].d === 0) break;
    cells.push({ x: nodes[i].x, y: nodes[i].y });
  }
  cells.reverse();
  return cells;
}

// Caminho até uma casa específica (usado para reposicionar o NUKE e para o
// Boneco de Neve chegar atrás da bomba congelada). [] = já está na casa;
// null = não dá para chegar a pé por casas livres de perigo.
function botReachPath(room, p, danger, now, tx, ty) {
  if (p.cx === tx && p.cy === ty) return [];
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return null;
  if (room.map[ty][tx] !== T_EMPTY || bombAt(room, tx, ty)) return null;
  const deadline = botDeadline(now) + BOT_EXIT_MARGIN_MS + stepMsForPlayer(p, now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  if (arenaDanger[ty][tx] <= arenaCut) return null; // destino dentro do anel/evento especial
  const nodes = [{ x: p.cx, y: p.cy, parent: -1 }];
  const seen = new Set([key(p.cx, p.cy)]);
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.x === tx && cur.y === ty) {
      const cells = [];
      for (let i = head; i >= 0; i = nodes[i].parent) cells.push({ x: nodes[i].x, y: nodes[i].y });
      cells.reverse();
      cells.shift();
      return cells;
    }
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (bombAt(room, nx, ny)) continue;
      if (danger[ny][nx] <= deadline) continue;
      if (arenaDanger[ny][nx] <= arenaCut) continue; // próximo anel/evento especial
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      nodes.push({ x: nx, y: ny, parent: head });
    }
    head++;
  }
  return null;
}

// A bomba comum vale a pena? Inimigo dentro do alcance (caixa tocando qualquer
// casa da linha de fogo) ou tijolo logo à frente (abre caminho/power-up).
function botWantsBomb(room, p, now) {
  const enemies = [];
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    enemies.push(q);
  }
  // v1.8: Robô Supercharged é agressivo — planta cedo quando há um adversário
  // vivo por perto (mesmo sem linha de fogo direta), para encurralar.
  if (cleanChar(p.char) === 'robo' && isSupercharged(p, now)) {
    for (const q of enemies) {
      const d = Math.abs(q.cx - p.cx) + Math.abs(q.cy - p.cy);
      if (d <= (p.range || 1) + 1) return true;
    }
  }
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    for (let i = 1; i <= p.range; i++) {
      const x = p.cx + dx * i;
      const y = p.cy + dy * i;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      const tile = room.map[y][x];
      if (tile === T_WALL) break;
      if (tile === T_BRICK) return true;
      for (const q of enemies) if (boxTouchesCellPx(q.x, q.y, x, y)) return true;
      if (bombAt(room, x, y)) break;
    }
  }
  return false;
}

// Casas cobertas pela explosão de uma bomba já existente (para o congelamento
// do Boneco de Neve avaliar se ela ajuda a atingir um inimigo).
function bombBlastCellSet(room, b) {
  const out = new Set();
  if (b.kind === 'nuke') {
    const cen = bombCenter(b);
    for (const [x, y] of nukeBlastCellsAt(cen.ex, cen.ey, b.range || NUKE_RADIUS, room.map)) out.add(key(x, y));
    return out;
  }
  if (room.map[b.y][b.x] !== T_WALL) out.add(key(b.x, b.y));
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    for (let i = 1; i <= b.range; i++) {
      const x = b.x + dx * i;
      const y = b.y + dy * i;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      const tile = room.map[y][x];
      if (tile === T_WALL) break;
      out.add(key(x, y));
      if (tile === T_BRICK) break;
      if (bombAt(room, x, y)) break;
    }
  }
  return out;
}

// Avalia um ponto de lançamento do NUKE (centro exato ex, ey em px): inimigos
// atingidos (peso alto), tijolos que abre, power-ups queimados (evita), se
// cobre o próprio bot e o bônus de fechamento da arena (região central).
function botNukeEval(room, p, now, ex, ey, radius) {
  const cells = nukeBlastCellsAt(ex, ey, radius, room.map);
  const set = new Set();
  for (const [x, y] of cells) set.add(y * COLS + x);
  let enemies = 0;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    const b = boxCells(q.x, q.y);
    let hit = false;
    for (let cy = b.t; cy <= b.b && !hit; cy++) {
      for (let cx = b.l; cx <= b.r; cx++) if (set.has(cy * COLS + cx)) { hit = true; break; }
    }
    if (hit) enemies++;
  }
  let bricks = 0;
  let center = 0;
  const sb = SHRINK_BOUNDS;
  for (const [x, y] of cells) {
    if (room.map[y][x] === T_BRICK) bricks++;
    if (x >= sb.l && x <= sb.r && y >= sb.t && y <= sb.b) center++;
  }
  let lost = 0;
  for (const u of room.powerups) if (set.has(u.y * COLS + u.x)) lost++;
  let selfHit = 0;
  {
    const b = boxCells(p.x, p.y);
    outer: for (let cy = b.t; cy <= b.b; cy++) {
      for (let cx = b.l; cx <= b.r; cx++) if (set.has(cy * COLS + cx)) { selfHit = 1; break outer; }
    }
  }
  const ev = room.events;
  let closing = 0;
  if (ev && !ev.shrinkDone) {
    if (ev.shrinking) closing = 1;
    else if (ev.nextShrinkAt != null && ev.nextShrinkAt - now < 20000) closing = 0.5;
  }
  const score = enemies * 20 + bricks * 1.1 - lost * 4 - selfHit * 2.5 + closing * center * 0.6 + cells.length * 0.04;
  return { score, enemies, bricks, lost, selfHit, cells: cells.length };
}

// Casas alcançáveis a pé (por casas livres de perigo) até maxDist passos.
function botReachableCells(room, p, danger, now, maxDist) {
  const deadline = botDeadline(now);
  const queue = [{ x: p.cx, y: p.cy, d: 0 }];
  const seen = new Set([key(p.cx, p.cy)]);
  const out = [];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    out.push(cur);
    if (cur.d >= maxDist) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (bombAt(room, nx, ny)) continue;
      if (danger[ny][nx] <= deadline) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push({ x: nx, y: ny, d: cur.d + 1 });
    }
  }
  return out;
}

// Escolhe onde lançar o NUKE: testa o ponto exato atual e pontos fracionários
// (0,3/0,5/0,7) das casas alcançáveis a pé, com o raio efetivo (2,0–2,75).
// Rejeita se não houver fuga a pé depois da explosão (evita autodano) ou se a
// pontuação não paga o custo. A paciência do nível vai baixando o limiar com o
// tempo — o bot não guarda o NUKE para sempre.
function botChooseNuke(room, p, now, danger, lv) {
  const radius = nukeRadiusFor(p);
  let anyEnemy = false;
  for (const q of room.players.values()) {
    if (q !== p && q.inRound && q.alive) { anyEnemy = true; break; }
  }
  if (!anyEnemy) return null;
  if (!p.ai.nukeArmedAt) p.ai.nukeArmedAt = now;
  const waited = now - p.ai.nukeArmedAt;
  const patience = lv.nukePatienceMs;
  const relax = Math.max(0, Math.min(1, (waited - patience * 0.5) / patience));
  const minScore = lv.nukeMinScore * (1 - 0.72 * relax);
  const reach = botReachableCells(room, p, danger, now, 4);
  let best = null;
  for (const c of reach) {
    for (let oy = 0; oy < BOT_NUKE_OFFSETS.length; oy++) {
      for (let ox = 0; ox < BOT_NUKE_OFFSETS.length; ox++) {
        const ex = (c.x + BOT_NUKE_OFFSETS[ox]) * TILE;
        const ey = (c.y + BOT_NUKE_OFFSETS[oy]) * TILE;
        const E = botNukeEval(room, p, now, ex, ey, radius);
        if (E.enemies === 0 && E.bricks === 0) continue;
        const s = E.score - c.d * 0.45;
        if (!best || s > best.s) best = { s, ex, ey, cx: c.x, cy: c.y, d: c.d, E };
      }
    }
  }
  // O pixel exato onde o bot está agora (capturado no início da carga): tem
  // preferência leve quando o valor é equivalente.
  {
    const E = botNukeEval(room, p, now, p.x, p.y, radius);
    const s = E.score + 0.6;
    if (!best || s > best.s) best = { s, ex: p.x, ey: p.y, cx: p.cx, cy: p.cy, d: 0, E };
  }
  if (!best || best.s < minScore) return null;
  let ex = best.ex;
  let ey = best.ey;
  // Se o melhor ponto é a própria casa e está a poucos pixels do bot, lança do
  // pixel exato atual (sem andar): a carga congela a posição no início do hold.
  if (best.d === 0 && Math.hypot(ex - p.x, ey - p.y) <= 13) {
    ex = p.x;
    ey = p.y;
  }
  const here = best.d === 0 && Math.hypot(ex - p.x, ey - p.y) <= 1;
  // Precisa existir fuga a pé depois de lançar (mapa de perigo real + NUKE).
  const ghost = { x: best.cx, y: best.cy, ex, ey, range: radius, explodeAt: now + FUSE_MS, kind: 'nuke' };
  const probe = {
    cx: best.cx, cy: best.cy, x: ex, y: ey, speed: p.speed, isBot: true, botLevel: p.botLevel,
    char: p.char, superchargedUntil: p.superchargedUntil, superchargedPotency: p.superchargedPotency,
  };
  const dghost = dangerMap(room, ghost, now, probe);
  const flee = botFleePath(room, probe, now, dghost);
  if (!flee.safe || !flee.cells.length) return null;
  return {
    here, ex, ey, cx: best.cx, cy: best.cy, score: best.s,
    cells: best.E.cells, enemies: best.E.enemies, bricks: best.E.bricks,
  };
}

function botFaceDir(room, p) {
  let best = null;
  let bd = Infinity;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    const d = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
    if (d < bd) { bd = d; best = q; }
  }
  if (!best) return p.dir || 2;
  return dirFromVec(best.x - p.x, best.y - p.y) || 2;
}

// NUKE do bot: o hold começa no instante do tick (o bot fica imóvel 0,45 s) e
// só então placeNuke é chamado com o centro exato {ex, ey} capturado no início.
function botStartNukeHold(room, p, now, ex, ey) {
  const ai = p.ai;
  ai.nukeHold = { startedAt: now, ex, ey, dir: botFaceDir(room, p) };
  ai.mode = 'nukeHold';
  ai.path.length = 0;
  ai.nukeGo = null;
  ai.pushGoal = null;
  ai.neveEscape = null;
  ai.fleeing = false;
  ai.waitUntil = 0;
  p.inputDir = 0;
  p.dir = ai.nukeHold.dir;
  traceBot(room, { t: 'nukeCharge', id: p.id, ex, ey, radius: nukeRadiusFor(p), at: now });
}

function botAbortNuke(room, p, now, why) {
  const h = p.ai.nukeHold;
  if (!h) return;
  traceBot(room, { t: 'nukeAbort', id: p.id, ex: h.ex, ey: h.ey, held: now - h.startedAt, why, at: now });
  p.ai.nukeHold = null;
  p.ai.mode = 'idle';
  p.ai.nukeEvalAt = now + 450;
  p.ai.thinkAt = Math.min(p.ai.thinkAt, now + 50);
}

function botUpdateNukeHold(room, p, now) {
  const ai = p.ai;
  const lv = botLv(p);
  const h = ai.nukeHold;
  const held = now - h.startedAt;
  // fogo chegando no ponto antes de completar a carga: aborta e foge
  const danger = dangerMap(room, null, now, p);
  const hitAt = dangerAtBox(danger, p.x, p.y);
  if (hitAt <= now + 80) {
    botAbortNuke(room, p, now, 'fogo');
    return;
  }
  // baixa precisão: às vezes se atrapalha e solta cedo (não gasta a carga)
  if (held < NUKE_HOLD_MS - 55 && Math.random() < (1 - botPrecisionOf(lv)) * 0.012) {
    botAbortNuke(room, p, now, 'hesitou');
    return;
  }
  if (held < NUKE_HOLD_MS) {
    p.inputDir = 0;
    return;
  }
  const radius = nukeRadiusFor(p);
  const ok = placeNuke(room, p, now, { ex: h.ex, ey: h.ey }, null);
  if (!ok) {
    traceBot(room, { t: 'nukeFail', id: p.id, ex: h.ex, ey: h.ey, at: now });
    p.ai.nukeHold = null;
    p.ai.mode = 'idle';
    p.ai.nukeEvalAt = now + 500;
    p.ai.thinkAt = Math.min(p.ai.thinkAt, now + 150);
    return;
  }
  const cells = nukeBlastCellsAt(h.ex, h.ey, radius, room.map).length;
  const bomb = room.bombs[room.bombs.length - 1];
  traceBot(room, {
    t: 'nukeLaunch', id: p.id, bomb: bomb ? bomb.id : null, ex: h.ex, ey: h.ey,
    radius, cells, held: Math.round(held), at: now,
  });
  ai.nukeHold = null;
  ai.nukeArmedAt = 0;
  ai.nukeEvalAt = now + 800;
  ai.bombCooldown = Math.max(ai.bombCooldown, now + lv.nukeDelayMin + Math.random() * (lv.nukeDelayMax - lv.nukeDelayMin));
  // foge na hora com o mapa de perigo real (o próprio NUKE recém-plantado entra)
  const after = dangerMap(room, null, now, p);
  botPlanFlee(room, p, now, after, true);
  ai.thinkAt = now + Math.max(60, lv.fleeReplanMs || 110);
}

// Monta o plano de fuga: caminho por casas seguras até longe de todas as
// explosões. `immediate` = fuga do próprio plantio (sem erro de deslize).
function botPlanFlee(room, p, now, danger, immediate) {
  const ai = p.ai;
  ai.boltSeek = null;
  const lv = botLv(p);
  const stepMs = stepMsForPlayer(p, now);
  let res = botFleePath(room, p, now, danger);
  // Fácil (escapeSlip) às vezes se atrapalha e escolhe uma saída lateral que
  // não é a rota segura — desde que não seja entrar em chamas imediatas.
  if (!immediate && lv.escapeSlip && !ai.slipped && res.cells.length > 1 && Math.random() < lv.escapeSlip) {
    const opts = [];
    const arenaDanger = arenaDangerMap(room, p, now);
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = p.cx + dx, ny = p.cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY || bombAt(room, nx, ny)) continue;
      // o deslize é uma saída lateral pior, nunca para uma casa que fecha em cima
      if (danger[ny][nx] <= now + 2 * stepMs + BOT_EXIT_MARGIN_MS + 400) continue;
      if (arenaDanger[ny][nx] <= now + BOT_ARENA_AVOID_MS) continue;
      if (nx === res.cells[0].x && ny === res.cells[0].y) continue;
      opts.push({ x: nx, y: ny });
    }
    if (opts.length) {
      const pick = opts[Math.floor(Math.random() * opts.length)];
      res = { cells: [pick], firstDir: dirFromVec(pick.x - p.cx, pick.y - p.cy), safe: false };
      ai.slipped = true;
      ai.slipDir = res.firstDir;
      traceBot(room, { t: 'slip', id: p.id, at: now, to: [pick.x, pick.y] });
    }
  }
  ai.path = res.cells.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
  ai.mode = 'flee';
  ai.fleeing = true;
  ai.waitUntil = 0;
  ai.pushGoal = null;
  ai.nevePlan = null;
  ai.neveEscape = null;
  ai.nukeGo = null;
  return res;
}

// Executa uma habilidade pelo mesmo useAbility do servidor e registra no trace
// de desenvolvimento o sucesso/falha (para o botlab medir uso de habilidades).
function botUseAbility(room, p, dir, now, meta) {
  const msg = { dir };
  if (meta && meta.bombId != null) msg.bombId = meta.bombId; // alvo explícito do Neve
  const res = useAbility(room, p, msg, now);
  const ev = {
    t: 'ability', id: p.id, char: cleanChar(p.char), dir, ok: !!(res && res.ok),
    code: res && res.code ? res.code : null, at: now,
  };
  if (meta) for (const k of Object.keys(meta)) ev[k] = meta[k];
  traceBot(room, ev);
  return res;
}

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
    ai.shieldPending = now + lv.abilityDelay + (1 - botPrecisionOf(lv)) * 140;
    return;
  }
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
  const margin = FUSE_MS - info.steps * stepMs;
  if (margin > 650) return false;
  if (Math.random() > botPrecisionOf(lv)) return false;
  const res = botUseAbility(room, p, p.dir || 2, now, { why: 'preventivo' });
  return !!(res && res.ok);
}

// ---- Maga: Salto Arcano ---------------------------------------------------
// Avalia as 4 direções: o pouso é a casa vazia/sem bomba mais distante (até 3,
// atravessando paredes, tijolos e bombas). Escolhe o pouso mais seguro (ou,
// com objetivo, o mais perto dele) — com baixa habilidade pode escolher outro.
function botBlinkBest(room, p, now, danger, goal) {
  const cfg = CHARS.maga;
  const deadline = botDeadline(now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  const px = p.cx, py = p.cy;
  const coreReach = arenaCoreReach(room);
  const startCore = !!coreReach[py][px];
  let best = null;
  let anySafe = null;
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    let tx = null, ty = null, ti = 0;
    for (let i = 1; i <= cfg.range; i++) {
      const x = px + dx * i, y = py + dy * i;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      if (room.map[y][x] === T_EMPTY && !bombAt(room, x, y)) { tx = x; ty = y; ti = i; }
    }
    if (tx == null) continue;
    const d = danger[ty][tx];
    // pousar numa casa que fecha em menos de ~0,75 s é cair na armadilha do anel
    if (d <= now + 750) continue;
    // e nunca pousar dentro do próximo anel do fechamento: o salto pode cair
    // num bolsão sem saída que vira parede em poucos segundos
    if (arenaDanger[ty][tx] <= arenaCut) continue;
    // nem num beco sem saída / bolsão desligado do miolo (a menos que o próprio
    // bot já esteja num): passar por cima de tijolo para pegar power-up num
    // buraco de 1 casa é entrar numa armadilha que só fecha com a arena
    if (botOpenNeighbors(room, tx, ty) <= 1) continue;
    if (startCore && !coreReach[ty][tx]) continue;
    const safe = d > deadline;
    if (safe && !anySafe) anySafe = { dir, tx, ty };
    let newDist = 0;
    if (goal) {
      if (!safe) continue;
      const curDist = Math.abs(px - goal.x) + Math.abs(py - goal.y);
      newDist = Math.abs(tx - goal.x) + Math.abs(ty - goal.y);
      if (newDist >= curDist) continue;
    }
    let s = 0;
    if (safe) s += 1e6 + ti * 30;
    else s += Math.min(d, deadline) * 0.001 + ti * 10;
    if (goal) s -= newDist * 10;
    if (!best || s > best.s) best = { dir, tx, ty, ti, safe, s };
  }
  return { best, anySafe };
}

// ---- Boneco de Neve: Toque Congelante + empurrão (v2: uso perfeito + precision) ----
// Regras do servidor: só congela bomba comum (a NUKE é imune) a até 1 casa; a
// bomba congelada explode em freezeMs; empurrar = andar contra ela, 1 casa a
// cada pushMs; o pavio NÃO renova; outra explosão em cadeia detona a congelada.
// O planejador "perfeito" só gasta a habilidade quando o uso é comprovadamente
// útil, nesta ordem:
//   A) SALVA-VIDAS: sem congelar o bot não tem fuga; congelar a bomba que causa
//      o bloqueio cria uma rota segura dentro do novo prazo (com margem), e
//      nenhuma outra bomba o mata antes/junto.
//   B) ABATE FORÇADO: congela a própria bomba (preferida) ou uma inimiga ao
//      alcance e empurra por um corredor até uma casa F; o plano inteiro é
//      validado ANTES de congelar: nº de empurrões × pushMs + chegar ao apoio +
//      fuga do bot cabe no prazo com margem, TODAS as casas que o inimigo
//      alcança antes da explosão em F estão cobertas (bomba em F + cadeias, com
//      blink da Maga e escudo do Robô exigindo 2 explosões) e o bot tem fuga
//      depois do último empurrão. Nunca congela bomba inimiga que já mataria o
//      dono no pavio atual; para de empurrar quando a bomba chega em F.
//      B2) ATAQUE EMPURRADO (pressão, só bomba própria): quando a morte não é
//      garantida mas a explosão em F cobre a casa atual do inimigo e a maior
//      parte das casas que ele alcança até T (poucas casas de fuga), congela e
//      empurra com as MESMAS garantias de segurança do B.
//   EMPURRÃO DE FUGA: uma bomba já congelada (de qualquer Neve) que bloqueia a
//      única rota de fuga é empurrada para o lado/longe até abrir caminho; o
//      plano valida apoio, cadência, espera segura e fuga depois do último
//      empurrão. O salva-vidas A também considera congelar + empurrar a bomba
//      que bloqueia (A2), desde que o empurrão realmente abra uma fuga segura.
//   C) BLOQUEIO TÁTICO (raro): bomba prestes a explodir que é o único caminho
//      de um inimigo até um power-up (ou até o miolo 5×5 no fechamento), com o
//      bot fora de perigo e sem chance de o dono já estar condenado.
//   D) Senão, guarda a habilidade. Bombas frescas de inimigo que não ameaçam o
//      bot e não têm plano de empurrão NÃO são congeladas.
// `precision` (0..1): perto de 1 o bot executa o plano ótimo; longe de 1 ele
// erra pela escada: deixa passar, escolhe alvo pior, empurra uma casa a mais,
// congela "no chute" (heurística antiga, sem plano) ou aceita margem menor.
const NEVE_SAFETY_MS = 350;      // margem extra de fuga do plano perfeito (ms)
const NEVE_MAX_PUSHES = 6;       // comprimento máximo do corredor de empurrões

function botCheb(ax, ay, bx, by) {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}
function botBombEligibleToFreeze(b, now) {
  return !!b && !b.exploding && !b.heldBy && !b.flying && !(b.frozenUntil > now) && b.kind !== 'nuke' && b.explodeAt > now + 150;
}

// Simula as bombas da sala com modificações (mover, remover ou mudar o pavio
// de uma bomba) e reações EM CADEIA: uma bomba atingida pela explosão de outra
// explode no mesmo instante. Devolve { bombs, danger }: cada bomba com
// `explodeAt` efetivo e o conjunto de casas `blast`; `danger[y][x]` = instante
// em que a casa começa a queimar (inclui chamas ativas e o próximo anel do
// fechamento da arena, como o dangerMap).
// `mods`: Map(id -> { x?, y?, ex?, ey?, explodeAt?, remove? }).
function botSimBombs(room, mods, now, p) {
  const list = [];
  for (const b of room.bombs) {
    if (b.exploding) continue;
    const m = mods ? mods.get(b.id) : null;
    if (m && m.remove) continue;
    const x = m && m.x != null ? m.x : b.x;
    const y = m && m.y != null ? m.y : b.y;
    const nuke = b.kind === 'nuke';
    const ex = m && m.ex != null ? m.ex : nuke && Number.isFinite(b.ex) ? b.ex : (x + 0.5) * TILE;
    const ey = m && m.ey != null ? m.ey : nuke && Number.isFinite(b.ey) ? b.ey : (y + 0.5) * TILE;
    list.push({
      id: b.id, x, y, ex, ey, kind: b.kind || 'default', range: b.range,
      explodeAt: m && m.explodeAt != null ? m.explodeAt : b.explodeAt,
      blast: null,
    });
  }
  const bombCells = new Set(list.map((b) => key(b.x, b.y)));
  for (const b of list) {
    const set = new Set();
    if (b.kind === 'nuke') {
      for (const [x, y] of nukeBlastCellsAt(b.ex, b.ey, b.range || NUKE_RADIUS, room.map)) set.add(key(x, y));
    } else {
      set.add(key(b.x, b.y));
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        for (let i = 1; i <= b.range; i++) {
          const x = b.x + dx * i, y = b.y + dy * i;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
          const tile = room.map[y][x];
          if (tile === T_WALL) break;
          set.add(key(x, y));
          if (tile === T_BRICK) break;
          if (bombCells.has(key(x, y))) break; // para na bomba, mas a atinge (cadeia)
        }
      }
    }
    b.blast = set;
  }
  // Reação em cadeia: propaga o menor explodeAt para as bombas atingidas.
  for (let pass = 0; pass <= list.length; pass++) {
    let changed = false;
    for (const a of list) {
      for (const b of list) {
        if (a === b || a.explodeAt >= b.explodeAt) continue;
        if (a.blast.has(key(b.x, b.y))) { b.explodeAt = a.explodeAt; changed = true; }
      }
    }
    if (!changed) break;
  }
  // Mapa de perigo (mesma semântica do dangerMap, porém com as bombas simuladas).
  const danger = Array.from({ length: ROWS }, () => new Float64Array(COLS).fill(Infinity));
  const evArena = room.events;
  if (evArena && evArena.bounds && !evArena.shrinkDone && evArena.nextShrinkAt != null) {
    const shrinkAt = evArena.nextShrinkAt;
    const next = peekNextShrink(room);
    if (next) for (const [x, y] of next.cells) if (shrinkAt < danger[y][x]) danger[y][x] = shrinkAt;
  }
  addBoltDanger(room, danger, p, now);
  const immuneCommon = !!(p && cleanChar(p.char) === 'robo' && isSupercharged(p, now));
  for (const f of room.flames) {
    if (immuneCommon && f.kind !== 'nuke') continue;
    if (f.until > now && now < danger[f.y][f.x]) danger[f.y][f.x] = now;
  }
  for (const b of list) {
    if (immuneCommon && b.kind !== 'nuke') continue;
    for (const k of b.blast) {
      const i = k.indexOf(',');
      const x = Number(k.slice(0, i));
      const y = Number(k.slice(i + 1));
      if (b.explodeAt < danger[y][x]) danger[y][x] = b.explodeAt;
    }
  }
  return { bombs: list, danger };
}

// Fuga cronometrada a pé partindo de (sx, sy) no instante startTime: procura
// uma casa que não queime dentro da janela (danger > deadline, isto é, fora de
// todas as explosões consideradas) chegando antes do fogo em cada casa, com
// `safetyMs` de margem extra por casa (quanto maior a precisão, mais cedo o bot
// quer estar a salvo). As bombas de `sim` bloqueiam o caminho.
function botTimedEscape(room, sx, sy, startTime, sim, stepMs, now, safetyMs, deadline) {
  const dl = deadline != null ? deadline : botDeadline(now);
  const margin = safetyMs != null ? safetyMs : 0;
  if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) return { ok: false, steps: Infinity, path: [] };
  if (room.map[sy][sx] !== T_EMPTY) return { ok: false, steps: Infinity, path: [] };
  const danger = sim.danger;
  const dStart = danger[sy][sx];
  if (dStart > dl) return { ok: true, steps: 0, path: [] };
  // A casa inicial vai queimar dentro da janela: o primeiro passo (stepMs) tem
  // de começar e terminar antes do fogo. A margem de segurança (350 ms no plano
  // perfeito; reduzida em (1 − precision) × 400 ms) entra aqui também — sem ela
  // (precisão mínima), basta não estar já em cima do fogo (120 ms).
  const firstStep = Math.min(stepMs + 40, 120 + Math.max(0, margin));
  if (dStart <= startTime + firstStep) return { ok: false, steps: Infinity, path: [] };
  const blocked = new Set(sim.bombs.map((b) => key(b.x, b.y)));
  blocked.delete(key(sx, sy));
  const nodes = [{ x: sx, y: sy, parent: -1, d: 0 }];
  const seen = new Set([key(sx, sy)]);
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.d < 18) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        const k = key(nx, ny);
        if (blocked.has(k) || seen.has(k)) continue;
        const arrive = startTime + (cur.d + 1) * stepMs;
        if (arrive >= dl) continue;
        const dHere = danger[ny][nx];
        if (dHere <= dl && dHere <= arrive + stepMs + 100 + margin) continue;
        const idx = nodes.length;
        nodes.push({ x: nx, y: ny, parent: head, d: cur.d + 1 });
        seen.add(k);
        if (dHere > dl) {
          const path = [];
          for (let i = idx; i >= 0; i = nodes[i].parent) {
            path.push({ x: nodes[i].x, y: nodes[i].y });
            if (nodes[i].parent === -1) break;
          }
          path.reverse();
          return { ok: true, steps: cur.d + 1, path };
        }
      }
    }
    head++;
  }
  return { ok: false, steps: Infinity, path: [] };
}

// Caminho até uma casa de apoio do empurrão (usado no plano de abate): pode
// atravessar casas que vão queimar DEPOIS (a bomba congelada explode em
// freezeMs), desde que cada casa seja alcançada antes de pegar fogo — com a
// margem `safetyMs`. [] = já está na casa; null = não dá para chegar.
function botTimedPath(room, p, danger, now, tx, ty, safetyMs) {
  if (p.cx === tx && p.cy === ty) return [];
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return null;
  if (room.map[ty][tx] !== T_EMPTY || bombAt(room, tx, ty)) return null;
  const stepMs = stepMsForPlayer(p, now);
  const margin = safetyMs != null ? safetyMs : 0;
  const nodes = [{ x: p.cx, y: p.cy, parent: -1, d: 0 }];
  const seen = new Set([key(p.cx, p.cy)]);
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.x === tx && cur.y === ty) {
      const cells = [];
      for (let i = head; i >= 0; i = nodes[i].parent) cells.push({ x: nodes[i].x, y: nodes[i].y });
      cells.reverse();
      cells.shift();
      return cells;
    }
    if (cur.d < 16) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY || bombAt(room, nx, ny)) continue;
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        const arrive = now + (cur.d + 1) * stepMs;
        if (danger[ny][nx] <= arrive + 120 + margin) continue; // chega antes de queimar
        seen.add(k);
        nodes.push({ x: nx, y: ny, parent: head, d: cur.d + 1 });
      }
    }
    head++;
  }
  return null;
}

// Casas que o inimigo `q` consegue alcançar até o instante T (a pé, na
// velocidade dele: floor((T-now)/stepMs) passos). Inclui o Salto Arcano da
// Maga (uma vez, se a recarga estiver pronta até T: vai a qualquer casa vazia
// e sem bomba a até 3 casas em linha reta, atravessando paredes/tijolos/bombas).
// Para "morte garantida" o inimigo é tratado como perfeito: anda desde já, na
// velocidade máxima, sem latência de reação.
function botEnemyReachable(room, q, now, T, sim) {
  const stepMs = stepMsForPlayer(q, now);
  const total = Math.max(0, Math.floor((T - now) / stepMs));
  const blocked = new Set(sim.bombs.map((b) => key(b.x, b.y)));
  const free = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS && room.map[y][x] === T_EMPTY && !blocked.has(key(x, y));
  const dist = new Map();
  const queue = [];
  const push = (x, y, used, d) => {
    const k = used + ':' + key(x, y);
    if (dist.has(k)) return;
    dist.set(k, d);
    queue.push({ x, y, used, d });
  };
  if (q.cx >= 0 && q.cy >= 0 && q.cx < COLS && q.cy < ROWS) push(q.cx, q.cy, 0, 0);
  const canBlink = cleanChar(q.char) === 'maga' && (q.abilityReadyAt || 0) <= T;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.d >= total) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (free(nx, ny)) push(nx, ny, cur.used, cur.d + 1);
    }
    if (canBlink && !cur.used) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        for (let i = 1; i <= CHARS.maga.range; i++) {
          const nx = cur.x + dx * i, ny = cur.y + dy * i;
          if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) break;
          if (free(nx, ny)) push(nx, ny, 1, cur.d + 1);
        }
      }
    }
  }
  const cells = new Set();
  for (const k of dist.keys()) cells.add(k.slice(k.indexOf(':') + 1));
  return cells;
}

// O inimigo Robô tem escudo disponível no instante T? (ativo até depois de T
// ou recarga pronta até T: ele pode erguer o escudo antes da explosão).
function botEnemyShieldReady(q, T) {
  if (cleanChar(q.char) !== 'robo') return false;
  if ((q.shieldUntil || 0) > T) return true;
  return (q.abilityReadyAt || 0) <= T;
}

// Cobertura letal no instante T: casas atingidas por chamas ATIVAS em T (de
// alguma explosão que estourou até T e ainda não apagou) e o conjunto de ids
// de explosões distintas que cobrem cada casa (o Robô com escudo absorve 1
// explosão; duas explosões diferentes ao mesmo tempo o matam).
function botLethalCoverageAt(sim, T) {
  const cov = new Map();
  for (const b of sim.bombs) {
    if (!(b.explodeAt <= T && T < b.explodeAt + FLAME_MS)) continue;
    for (const k of b.blast) {
      let set = cov.get(k);
      if (!set) { set = new Set(); cov.set(k, set); }
      set.add(b.id);
    }
  }
  return cov;
}

// Um Neve inimigo consegue encostar numa casa vizinha de (tx, ty) a tempo de
// empurrar a bomba antes dela explodir em T? (empurrar exige ficar a 1 casa de
// distância; o primeiro empurrão é imediato.)
function botEnemyReachesNeighbor(room, q, now, T, sim, tx, ty) {
  const stepMs = stepMsForPlayer(q, now);
  const budget = Math.floor((T - now - CHARS.neve.pushMs) / stepMs);
  if (budget < 0) return false;
  const nbrs = new Set();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = tx + dx, y = ty + dy;
    if (x >= 0 && y >= 0 && x < COLS && y < ROWS) nbrs.add(key(x, y));
  }
  const blocked = new Set(sim.bombs.map((b) => key(b.x, b.y)));
  const startK = key(q.cx, q.cy);
  if (nbrs.has(startK) && !blocked.has(startK)) return true;
  const seen = new Set([startK]);
  const queue = [{ x: q.cx, y: q.cy, d: 0 }];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.d >= budget) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      const k = key(nx, ny);
      if (blocked.has(k) || seen.has(k)) continue;
      if (nbrs.has(k)) return true;
      seen.add(k);
      queue.push({ x: nx, y: ny, d: cur.d + 1 });
    }
  }
  return false;
}

// O dono `q` da bomba `b` já morreria no pavio ATUAL (sem congelar)? Usa a
// mesma simulação de fuga do inimigo (a pé, blink da Maga, escudo do Robô
// exigindo 2 explosões e empurrão de um Neve). Se sim, congelar só daria mais
// tempo e o salvaria — nunca congelar essa bomba.
function botEnemyDoomedAtFuse(room, q, now, b) {
  if (!b || b.kind === 'nuke') return false;
  const T = b.explodeAt;
  if (!(T > now)) return false;
  const sim = botSimBombs(room, null, now, q);
  if (cleanChar(q.char) === 'neve' && botEnemyReachesNeighbor(room, q, now, T, sim, b.x, b.y)) return false;
  const reach = botEnemyReachable(room, q, now, T, sim);
  const cov = botLethalCoverageAt(sim, T);
  const need = botEnemyShieldReady(q, T) ? 2 : 1;
  for (const k of reach) {
    const set = cov.get(k);
    if (!set || set.size < need) return false;
  }
  return true;
}

// Tempo (ms) estimado, de forma conservadora, até o bot encostar na bomba e o
// primeiro empurrão sair: andar até a casa de apoio (BFS `walk`) + virar e
// atravessar a casa até encostar na bomba + 60 ms de folga. Usado tanto na
// validação do plano (antes de congelar) quanto no executor (a cada decisão),
// para que um bot no meio da casa não atrase o empurrão além do previsto.
function botNevePushEta(p, sx, sy, walk, stepMs) {
  const speed = TILE / stepMs;
  const inSupport = p.cx === sx && p.cy === sy;
  // Da casa de apoio (centro) até a caixa encostar na bomba: meia casa menos
  // meia caixa (+4 px de folga). Antes usava quase uma casa inteira e
  // superestimava ~150 ms por empurrão, derrubando planos apertados.
  const touch = TILE / 2 - HALF + 4;
  const px = inSupport
    ? touch
    : (walk && walk.length ? walk.length : 1) * TILE + touch;
  return Math.ceil(px / speed) + 60;
}

// B) Planos de ABATE FORÇADO válidos para as bombas ao alcance do bot.
// Devolve os planos ordenados do melhor (menos empurrões, bomba própria
// preferida, mais inimigos condenados, mais margem) para o pior.
function botNeveKillPlans(room, p, now, safetyMs, lv) {
  const plans = [];
  const stepMs = stepMsForPlayer(p, now);
  const T = now + CHARS.neve.freezeMs;
  const deadline = botDeadline(now);
  const pushMs = CHARS.neve.pushMs;
  const enemies = [...room.players.values()].filter((q) => q !== p && q.inRound && q.alive);
  if (!enemies.length) return plans;
  for (const b of room.bombs) {
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    // Regra de ouro: bomba inimiga que já mataria o dono no pavio atual não é congelada.
    if (b.ownerId !== p.id) {
      const owner = room.players.get(b.ownerId);
      if (owner && owner.inRound && owner.alive && botEnemyDoomedAtFuse(room, owner, now, b)) continue;
    }
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const sx = b.x - dx, sy = b.y - dy;
      if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) continue;
      if (room.map[sy][sx] !== T_EMPTY || bombAt(room, sx, sy)) continue;
      let corridor = 0;
      for (let k = 1; k <= NEVE_MAX_PUSHES; k++) {
        const fx = b.x + dx * k, fy = b.y + dy * k;
        if (fx < 0 || fy < 0 || fx >= COLS || fy >= ROWS) break;
        if (room.map[fy][fx] !== T_EMPTY || bombAt(room, fx, fy)) break;
        corridor = k;
      }
      if (!corridor) continue;
      // Caminho até a casa de apoio (atrás da bomba) considerando as OUTRAS bombas.
      const simOthers = botSimBombs(room, new Map([[b.id, { remove: true }]]), now, p);
      const walk = botTimedPath(room, p, simOthers.danger, now, sx, sy, safetyMs);
      if (!walk) continue;
      const t0 = now + botNevePushEta(p, sx, sy, walk, stepMs); // chegar ao apoio, encostar e empurrar
      if (simOthers.danger[sy][sx] <= t0 + 120) continue;
      for (let k = 1; k <= corridor; k++) {
        const tLast = t0 + (k - 1) * pushMs;
        if (tLast + Math.max(0, safetyMs) > T) break; // mais empurrões só aumentariam o tempo
        const Fx = b.x + dx * k, Fy = b.y + dy * k;
        const sim = botSimBombs(room, new Map([[b.id, {
          x: Fx, y: Fy, ex: (Fx + 0.5) * TILE, ey: (Fy + 0.5) * TILE, explodeAt: T,
        }]]), now, p);
        // Enquanto espera a recarga do empurrão, o bot fica nas casas B0..B(k-2).
        let waitSafe = true;
        for (let i = 0; i <= k - 2; i++) {
          const wx = b.x + dx * i, wy = b.y + dy * i;
          const leaveAt = t0 + (i + 1) * pushMs;
          if (simOthers.danger[wy][wx] <= leaveAt + 120 + Math.min(safetyMs, 150)) { waitSafe = false; break; }
        }
        if (!waitSafe) continue;
        // Depois do último empurrão o bot está em F - 2·dir e precisa ter fuga.
        const ex = Fx - 2 * dx, ey = Fy - 2 * dy;
        const esc = botTimedEscape(room, ex, ey, tLast, sim, stepMs, now, safetyMs, deadline);
        if (!esc.ok) continue;
        // Outro Neve inimigo ao alcance de encostar na bomba em F poderia empurrá-la: sem garantia.
        let neveBlocks = false;
        for (const o of enemies) {
          if (cleanChar(o.char) !== 'neve') continue;
          if (botEnemyReachesNeighbor(room, o, now, T, sim, Fx, Fy)) { neveBlocks = true; break; }
        }
        if (neveBlocks) continue;
        // Morte garantida: toda casa alcançável pelo inimigo até T está coberta.
        const cov = botLethalCoverageAt(sim, T);
        const deadIds = [];
        for (const q of enemies) {
          const reach = botEnemyReachable(room, q, now, T, sim);
          const need = botEnemyShieldReady(q, T) ? 2 : 1;
          let dead = true;
          for (const cell of reach) {
            const set = cov.get(cell);
            if (!set || set.size < need) { dead = false; break; }
          }
          if (dead) deadIds.push(q.id);
        }
        if (!deadIds.length) continue;
        plans.push({
          bombId: b.id, dir, dx, dy, k, F: { x: Fx, y: Fy }, startB: { x: b.x, y: b.y },
          enemyIds: deadIds, t0, tLast, margin: T - tLast, safetyMs, own: b.ownerId === p.id,
        });
      }
    }
  }
  plans.sort((a, c) =>
    (a.k - c.k) || (Number(c.own) - Number(a.own)) || (c.enemyIds.length - a.enemyIds.length) || (c.margin - a.margin));
  return plans;
}

// B2) ATAQUE EMPURRADO (pressão): a própria bomba do bot, congelada, é
// empurrada até uma casa F que aperta o cerco a um inimigo. Diferente do plano
// B (morte garantida), aceita quando a explosão em F cobre a casa atual do
// inimigo e a maior parte das casas que ele alcança até T — as garantias de
// SEGURANÇA do bot (apoio, cadência, fuga depois do último empurrão) são as
// mesmas do plano B.
const NEVE_PRESS_MIN_COVER = 0.55; // fração mínima das casas alcançáveis pelo inimigo cobertas em F
const NEVE_PRESS_MAX_OPEN = 3;     // máximo de casas de fuga do inimigo fora da explosão
function botNevePressPlans(room, p, now, safetyMs, lv) {
  const plans = [];
  const stepMs = stepMsForPlayer(p, now);
  const T = now + CHARS.neve.freezeMs;
  const deadline = botDeadline(now);
  const pushMs = CHARS.neve.pushMs;
  const enemies = [...room.players.values()].filter((q) => q !== p && q.inRound && q.alive);
  if (!enemies.length) return plans;
  for (const b of room.bombs) {
    if (b.ownerId !== p.id) continue;
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const sx = b.x - dx, sy = b.y - dy;
      if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) continue;
      if (room.map[sy][sx] !== T_EMPTY || bombAt(room, sx, sy)) continue;
      let corridor = 0;
      for (let k = 1; k <= NEVE_MAX_PUSHES; k++) {
        const fx = b.x + dx * k, fy = b.y + dy * k;
        if (fx < 0 || fy < 0 || fx >= COLS || fy >= ROWS) break;
        if (room.map[fy][fx] !== T_EMPTY || bombAt(room, fx, fy)) break;
        corridor = k;
      }
      if (!corridor) continue;
      const simOthers = botSimBombs(room, new Map([[b.id, { remove: true }]]), now, p);
      const walk = botTimedPath(room, p, simOthers.danger, now, sx, sy, safetyMs);
      if (!walk) continue;
      const t0 = now + botNevePushEta(p, sx, sy, walk, stepMs);
      if (simOthers.danger[sy][sx] <= t0 + 120) continue;
      for (let k = 1; k <= corridor; k++) {
        const tLast = t0 + (k - 1) * pushMs;
        if (tLast + Math.max(0, safetyMs) > T) break;
        const Fx = b.x + dx * k, Fy = b.y + dy * k;
        const sim = botSimBombs(room, new Map([[b.id, {
          x: Fx, y: Fy, ex: (Fx + 0.5) * TILE, ey: (Fy + 0.5) * TILE, explodeAt: T,
        }]]), now, p);
        let waitSafe = true;
        for (let i = 0; i <= k - 2; i++) {
          const wx = b.x + dx * i, wy = b.y + dy * i;
          const leaveAt = t0 + (i + 1) * pushMs;
          if (simOthers.danger[wy][wx] <= leaveAt + 120 + Math.min(safetyMs, 150)) { waitSafe = false; break; }
        }
        if (!waitSafe) continue;
        const ex = Fx - 2 * dx, ey = Fy - 2 * dy;
        const esc = botTimedEscape(room, ex, ey, tLast, sim, stepMs, now, safetyMs, deadline);
        if (!esc.ok) continue;
        const cov = botLethalCoverageAt(sim, T);
        let pressScore = 0, pressFoes = [], bestFracHere = 0, minOpenHere = Infinity;
        for (const q of enemies) {
          const need = botEnemyShieldReady(q, T) ? 2 : 1;
          const curSet = cov.get(key(q.cx, q.cy));
          const curHit = !!(curSet && curSet.size >= need);
          const reach = botEnemyReachable(room, q, now, T, sim);
          let covered = 0;
          for (const cell of reach) {
            const set = cov.get(cell);
            if (set && set.size >= need) covered++;
          }
          const open = reach.size - covered;
          const frac = reach.size ? covered / reach.size : 0;
          if (!curHit) continue;
          if (frac >= NEVE_PRESS_MIN_COVER && open <= NEVE_PRESS_MAX_OPEN) {
            pressFoes.push(q.id);
            pressScore += frac * 10 - open * 1.2 + (botEnemyShieldReady(q, T) ? -3 : 0);
            if (frac > bestFracHere) bestFracHere = frac;
            if (open < minOpenHere) minOpenHere = open;
          }
        }
        if (!pressFoes.length) continue;
        plans.push({
          bombId: b.id, dir, dx, dy, k, F: { x: Fx, y: Fy }, startB: { x: b.x, y: b.y },
          enemyIds: pressFoes, t0, tLast, margin: T - tLast, safetyMs, own: true,
          pressScore, cover: bestFracHere, open: minOpenHere,
        });
      }
    }
  }
  plans.sort((a, c) => (c.pressScore - a.pressScore) || (a.k - c.k) || (c.margin - a.margin));
  return plans;
}

// A) SALVA-VIDAS: só devolve uma bomba se o bot NÃO consegue fugir sem congelar
// e congelá-la (novo prazo = now + freezeMs, com cadeias) cria uma fuga viável
// com a margem pedida. A bomba escolhida é a de pavio mais apertado que resolve.
function botNeveFindSave(room, p, now, safetyMs) {
  const stepMs = stepMsForPlayer(p, now);
  const deadline = botDeadline(now);
  const simNow = botSimBombs(room, null, now, p);
  if (botTimedEscape(room, p.cx, p.cy, now, simNow, stepMs, now, safetyMs, deadline).ok) return null;
  const T = now + CHARS.neve.freezeMs;
  let best = null;
  for (const b of room.bombs) {
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    if (b.explodeAt >= T) continue; // congelar não aumentaria o prazo
    // Regra de ouro (D): bomba inimiga que já mataria o dono no pavio atual
    // não é congelada nem para se salvar — congelar só daria vida extra a ele.
    if (b.ownerId !== p.id) {
      const owner = room.players.get(b.ownerId);
      if (owner && owner.inRound && owner.alive && botEnemyDoomedAtFuse(room, owner, now, b)) continue;
    }
    const sim = botSimBombs(room, new Map([[b.id, { explodeAt: T }]]), now, p);
    const esc = botTimedEscape(room, p.cx, p.cy, now, sim, stepMs, now, safetyMs, deadline);
    if (!esc.ok) continue;
    const score = -b.explodeAt - esc.steps * 15;
    if (!best || score > best.score) best = { bomb: b, score, steps: esc.steps };
  }
  if (!best) {
    // A2) salva-vidas com EMPURRÃO: congelar a bomba que bloqueia não cria uma
    // fuga a pé com ela parada, mas congelá-la e empurrá-la para o lado/longe
    // abre a rota antes do novo prazo. O planejador valida apoio, cadência,
    // espera segura e fuga depois do último empurrão.
    for (const b of room.bombs) {
      if (!botBombEligibleToFreeze(b, now)) continue;
      if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
      if (b.explodeAt >= T) continue;
      if (b.ownerId !== p.id) {
        const owner = room.players.get(b.ownerId);
        if (owner && owner.inRound && owner.alive && botEnemyDoomedAtFuse(room, owner, now, b)) continue;
      }
      const plans = botNevePushEscapePlans(room, p, now, safetyMs, { freezeId: b.id, freezeExplodeAt: T });
      if (!plans.length) continue;
      const plan = plans[0];
      const score = -b.explodeAt - plan.k * 90 - plan.steps * 15;
      if (!best || score > best.score) best = { bomb: b, score, steps: plan.k + plan.steps, push: true, plan };
    }
  }
  return best;
}

// Distância (passos) de (sx,sy) até (tx,ty) por casas vazias, considerando as
// bombas atuais; `openBombId` simula a bomba já explodida (casa liberada).
function botDistTo(room, sx, sy, tx, ty, openBombId, maxSteps) {
  if (sx === tx && sy === ty) return 0;
  const blocked = new Set();
  for (const b of room.bombs) {
    if (b.exploding) continue;
    if (openBombId != null && b.id === openBombId) continue;
    blocked.add(key(b.x, b.y));
  }
  const seen = new Set([key(sx, sy)]);
  const q = [{ x: sx, y: sy, d: 0 }];
  let head = 0;
  while (head < q.length) {
    const cur = q[head++];
    if (cur.d >= maxSteps) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      const k = key(nx, ny);
      if (blocked.has(k) || seen.has(k)) continue;
      const d = cur.d + 1;
      if (nx === tx && ny === ty) return d;
      seen.add(k);
      q.push({ x: nx, y: ny, d });
    }
  }
  return null;
}

// C) Ganho comprovável do bloqueio: a bomba `b` (prestes a explodir) é o
// "tampão" que impede um inimigo de alcançar em poucos passos um power-up (ou
// o miolo 5×5 antes do fechamento). Se a casa da bomba estivesse livre, o
// inimigo chegaria bem mais rápido (>= 3 passos de diferença) e em <= 6 passos.
function botNeveBlockGain(room, p, b, now) {
  const ev = room.events;
  const shrinkSoon = !!(ev && ev.bounds && !ev.shrinkDone && ev.nextShrinkAt != null && ev.nextShrinkAt - now <= 15000);
  const inCurBounds = (x, y) => !!(ev && ev.bounds) && x >= ev.bounds.l && x <= ev.bounds.r && y >= ev.bounds.t && y <= ev.bounds.b;
  const goals = [];
  const blast = bombBlastCellSet(room, b);
  for (const u of room.powerups) if (!blast.has(key(u.x, u.y))) goals.push({ x: u.x, y: u.y, shrink: false });
  if (shrinkSoon) {
    for (let y = SHRINK_BOUNDS.t; y <= SHRINK_BOUNDS.b; y++) {
      for (let x = SHRINK_BOUNDS.l; x <= SHRINK_BOUNDS.r; x++) {
        if (inCurBounds(x, y)) continue;
        if (room.map[y][x] !== T_EMPTY || bombAt(room, x, y)) continue;
        goals.push({ x, y, shrink: true });
      }
    }
  }
  if (!goals.length) return 0;
  let gain = 0;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    for (const g of goals) {
      if (g.shrink && inCurBounds(q.cx, q.cy)) continue;
      const open = botDistTo(room, q.cx, q.cy, g.x, g.y, b.id, 8);
      if (open == null || open > 6 || open <= 1) continue;
      const blocked = botDistTo(room, q.cx, q.cy, g.x, g.y, null, 8);
      if (blocked != null && blocked <= 6 && blocked - open < 3) continue;
      gain += g.shrink ? 1 : 2;
    }
  }
  return gain;
}

// C) BLOQUEIO TÁTICO: só bomba prestes a explodir (congelar estende o bloqueio
// por ~2 s), com o bot inteiramente fora de perigo na janela, que não seja de
// um inimigo já condenado (congelar o salvaria) e com ganho comprovável.
function botNeveFindBlock(room, p, now, safetyMs) {
  const deadline = botDeadline(now);
  const T = now + CHARS.neve.freezeMs;
  let best = null;
  for (const b of room.bombs) {
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    if (b.explodeAt - now >= 900) continue;
    if (b.ownerId !== p.id) {
      const owner = room.players.get(b.ownerId);
      if (owner && owner.inRound && owner.alive && botEnemyDoomedAtFuse(room, owner, now, b)) continue;
    }
    const sim = botSimBombs(room, new Map([[b.id, { explodeAt: T }]]), now, p);
    if (dangerAtBox(sim.danger, p.x, p.y) <= deadline) continue; // fuga garantida: fora de todo perigo
    const gain = botNeveBlockGain(room, p, b, now);
    if (gain <= 0) continue;
    if (!best || gain > best.gain) best = { bomb: b, gain };
  }
  return best;
}

// Heurística ANTIGA ("no chute"): congela qualquer bomba comum adjacente que
// tenha inimigo na área de explosão, que ameace o bot com pavio curto ou que
// seja a própria bomba perto de um inimigo. Hoje só é executada como ERRO de
// baixa precisão — é exatamente o comportamento que parecia "burro".
function botNeveNaiveTarget(room, p, now) {
  let best = null;
  for (const b of room.bombs) {
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    const set = bombBlastCellSet(room, b);
    let enemiesHit = 0;
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      const bc = boxCells(q.x, q.y);
      let hit = false;
      for (let cy = bc.t; cy <= bc.b && !hit; cy++) {
        for (let cx = bc.l; cx <= bc.r; cx++) if (set.has(key(cx, cy))) { hit = true; break; }
      }
      if (hit) enemiesHit++;
    }
    const bc = boxCells(p.x, p.y);
    let ownHit = false;
    for (let cy = bc.t; cy <= bc.b && !ownHit; cy++) {
      for (let cx = bc.l; cx <= bc.r; cx++) if (set.has(key(cx, cy))) { ownHit = true; break; }
    }
    let nearEnemy = 99;
    if (b.ownerId === p.id) {
      for (const q of room.players.values()) {
        if (q === p || !q.inRound || !q.alive) continue;
        nearEnemy = Math.min(nearEnemy, Math.abs(q.cx - b.x) + Math.abs(q.cy - b.y));
      }
    }
    let score = 0;
    const delay = b.explodeAt - now;
    if (enemiesHit > 0) score += 10 + enemiesHit * 3;
    if (ownHit && delay < 900) score += 8;
    if (b.ownerId === p.id && nearEnemy >= 1 && nearEnemy <= 4) score += 6;
    if (score <= 0) continue;
    if (!best || score > best.score) best = { bomb: b, score };
  }
  return best ? best.bomb : null;
}

// Escada de erros do Neve conforme a precisão: com probabilidade P executa o
// plano ótimo; com 1 - P sorteia um erro (mais graves e mais frequentes quanto
// menor a precisão): skip (deixa passar) · target (alvo pior) · overpush
// (empurra uma casa a mais) · naive (congela no chute, heurística antiga) ·
// margin (aceita fuga com a margem reduzida em (1 - P) · 400 ms).
function botNevePickError(lv) {
  const P = botPrecisionOf(lv);
  if (Math.random() < P) return null;
  const q = 1 - P;
  const table = [
    ['skip', 1],
    ['target', 1],
    ['overpush', 0.6 + 0.8 * q],
    ['naive', 0.3 + 1.5 * q * q],
    ['margin', 0.5 + 0.7 * q],
  ];
  let total = 0;
  for (const it of table) total += it[1];
  let r = Math.random() * total;
  for (const [tier, weight] of table) {
    r -= weight;
    if (r <= 0) return { tier, cut: (1 - P) * 400 };
  }
  return { tier: 'skip', cut: (1 - P) * 400 };
}

// Decide e executa o congelamento. `inDanger` = o bot está no ramo de perigo do
// botThink: a prioridade é A) salva-vidas e, se ele não se aplica (o bot tem
// fuga), B) abate forçado — o plano já validado garante a fuga depois do
// último empurrão. Fora de perigo: B, C) bloqueio tático, D) guardar. Quando o
// plano B é aceito, grava `p.ai.nevePlan` (executado por botNeveRunPlan) e
// devolve true.
function botNeveFreeze(room, p, now, danger, lv, inDanger) {
  if (cleanChar(p.char) !== 'neve') return false;
  if (p.frozenBombId) {
    const cur = room.bombs.find((b) => b.id === p.frozenBombId && !b.exploding);
    if (cur) return false;
    p.frozenBombId = 0;
  }
  if (now < (p.abilityReadyAt || 0)) return false;
  const P = botPrecisionOf(lv);
  const err = botNevePickError(lv);
  const cut = err && err.tier === 'margin' ? err.cut : 0;
  const safetyMs = Math.max(0, NEVE_SAFETY_MS - cut);
  const dirFor = (b) => dirFromVec(b.x - p.cx, b.y - p.cy) || p.dir || 2;
  const tryFreeze = (b, why, extra) => {
    if (!b) return false;
    const meta = Object.assign({
      why, target: b.id, bombId: b.id, precision: Math.round(P * 100) / 100, err: err ? err.tier : null,
    }, extra || {});
    const res = botUseAbility(room, p, dirFor(b), now, meta);
    return !!(res && res.ok);
  };
  const freezeNaive = () => tryFreeze(botNeveNaiveTarget(room, p, now), 'congelar-chute');
  const randomAdjacent = (exceptId) => {
    const list = room.bombs.filter((b) =>
      botBombEligibleToFreeze(b, now) && botCheb(b.x, b.y, p.cx, p.cy) <= 1 && b.id !== exceptId);
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
  };
  // B) abate forçado: só congela se o plano inteiro já está validado (corredor,
  // prazo, cobertura letal e fuga do bot). Devolve true quando congelou e
  // gravou o plano; false quando não havia plano (ou o congelamento falhou).
  const tryKillPlan = () => {
    const plans = botNeveKillPlans(room, p, now, safetyMs, lv);
    if (!plans.length) return false;
    let plan = plans[0];
    if (err && err.tier === 'target') {
      plan = plans[Math.floor(Math.random() * plans.length)]; // alvo pior entre os planos válidos
    } else if (err && err.tier === 'overpush') {
      // empurra uma casa a mais do que o necessário, se o corredor permitir
      const longer = plans.find((pl) => pl.bombId === plan.bombId && pl.dir === plan.dir && pl.k === plan.k + 1);
      if (longer) plan = longer;
    }
    const b = room.bombs.find((x) => x.id === plan.bombId);
    if (!b) return false;
    const ok = tryFreeze(b, 'abater', {
      planK: plan.k, planFx: plan.F.x, planFy: plan.F.y, planEnemies: plan.enemyIds.length,
    });
    if (!ok) return false;
    p.ai.nevePlan = {
      bombId: plan.bombId, dir: plan.dir, dx: plan.dx, dy: plan.dy,
      startB: plan.startB, F: plan.F, k: plan.k, enemyIds: plan.enemyIds,
      safetyMs: plan.safetyMs, frozenAt: now,
    };
    p.ai.neveEscape = null;
    return true;
  };
  // B2) ataque empurrado: usa a própria bomba congelada para pressionar o
  // inimigo (mesmas garantias de segurança do plano B). Só vale quando o bot
  // está no plano ótimo (precision perto de 1 ou erro de margem); com erros
  // de alvo/empurrão a escada de baixa precisão continua mandando.
  const tryPressPlan = () => {
    if (err && err.tier !== 'margin') return false;
    const plans = botNevePressPlans(room, p, now, safetyMs, lv);
    if (!plans.length) return false;
    const plan = plans[0];
    const b = room.bombs.find((x) => x.id === plan.bombId);
    if (!b) return false;
    const ok = tryFreeze(b, 'abater', {
      planK: plan.k, planFx: plan.F.x, planFy: plan.F.y, planEnemies: plan.enemyIds.length, planPress: 1,
    });
    if (!ok) return false;
    p.ai.nevePlan = {
      bombId: plan.bombId, dir: plan.dir, dx: plan.dx, dy: plan.dy,
      startB: plan.startB, F: plan.F, k: plan.k, enemyIds: plan.enemyIds,
      safetyMs: plan.safetyMs, frozenAt: now,
    };
    p.ai.neveEscape = null;
    return true;
  };

  if (inDanger) {
    // Em perigo a prioridade é A) salva-vidas: sem congelar o bot não alcança
    // uma casa segura antes da explosão; congelar a bomba que bloqueia precisa
    // criar uma rota segura dentro do novo prazo. Só se A não se aplica (o bot
    // consegue fugir) é que B) abate forçado é considerado.
    const save = botNeveFindSave(room, p, now, safetyMs);
    if (save) {
      // O plano de congelar + empurrar (A2) já foi validado aqui: congela e
      // compromete o plano no mesmo ato para o executor não sortear outro erro
      // nem revalidar com margem mais apertada logo em seguida.
      const freezeSave = () => {
        const ok = tryFreeze(save.bomb, 'salvar');
        if (ok && save.push && save.plan) {
          const cur = room.bombs.find((x) => x.id === save.bomb.id);
          if (cur) botNeveCommitEscape(p.ai, cur, save.plan);
        }
        return ok;
      };
      if (!err || err.tier === 'margin') return freezeSave(); // margin já usada em safetyMs
      if (err.tier === 'skip') return false; // deixa passar a ação boa
      if (err.tier === 'naive' || err.tier === 'overpush') return freezeNaive();
      return tryFreeze(randomAdjacent(save.bomb.id), 'congelar-erro'); // target: alvo pior
    }
    if (err && err.tier === 'skip') return false;
    if (err && err.tier === 'naive') return freezeNaive();
    if (tryKillPlan()) return true;
    if (tryPressPlan()) return true;
    if (err && (err.tier === 'target' || err.tier === 'overpush')) {
      return tryFreeze(randomAdjacent(null), 'congelar-erro');
    }
    return false; // sem salva-vidas nem plano de abate: foge
  }

  // Fora de perigo: B) abate forçado, C) bloqueio tático, D) guarda a habilidade.
  if (err && err.tier === 'naive') return freezeNaive();
  if (err && err.tier === 'skip') return false;
  if (tryKillPlan()) return true;
  if (tryPressPlan()) return true;
  if (err && (err.tier === 'target' || err.tier === 'overpush')) {
    // Não havia plano ótimo: com baixa precisão, congela uma bomba qualquer ao alcance.
    return tryFreeze(randomAdjacent(null), 'congelar-erro');
  }
  const block = botNeveFindBlock(room, p, now, safetyMs);
  if (block) return tryFreeze(block.bomb, 'bloquear');
  return false;
}

// Executor do plano B (abate forçado): leva o bot até a casa de apoio, empurra
// a bomba congelada pelo corredor até F e confere a cada passo se o plano ainda
// cabe no prazo e se há fuga depois do último empurrão. Ao chegar em F, para
// de empurrar (o inimigo já está condenado) e devolve false para o botThink
// seguir para a fuga. Devolve true quando assumiu o movimento deste think.
function botNeveRunPlan(room, p, now, danger, lv) {
  const ai = p.ai;
  const pg = ai.nevePlan;
  if (!pg) return false;
  const b = room.bombs.find((x) => x.id === pg.bombId && !x.exploding && x.frozenUntil > now);
  if (!b || p.frozenBombId !== b.id) { ai.nevePlan = null; return false; }
  // Se todos os alvos do plano já morreram, não há mais o que empurrar.
  const anyAlive = pg.enemyIds.some((id) => {
    const q = room.players.get(id);
    return q && q.inRound && q.alive;
  });
  if (!anyAlive) { ai.nevePlan = null; ai.pushGoal = null; return false; }
  const { dx, dy, F, startB, dir } = pg;
  const pushedNow = (b.x - startB.x) * dx + (b.y - startB.y) * dy;
  if (!Number.isInteger(pushedNow) || pushedNow < 0 || pushedNow > pg.k) { ai.nevePlan = null; return false; }
  if (b.x === F.x && b.y === F.y) {
    // Bomba na casa final: inimigo condenado; para de empurrar e foge.
    ai.nevePlan = null;
    ai.pushGoal = null;
    if (ai.mode === 'push') { ai.mode = 'idle'; ai.path.length = 0; }
    return false;
  }
  const remaining = pg.k - pushedNow;
  const stepMs = stepMsForPlayer(p, now);
  const deadline = botDeadline(now);
  const T = b.explodeAt; // congelar não renova o pavio
  if (T <= now + 150) { ai.nevePlan = null; return false; }
  const pushMs = CHARS.neve.pushMs;
  const safetyMs = pg.safetyMs != null ? pg.safetyMs : NEVE_SAFETY_MS;
  const sx = b.x - dx, sy = b.y - dy;
  if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) { ai.nevePlan = null; return false; }
  if (room.map[sy][sx] !== T_EMPTY || bombAt(room, sx, sy)) { ai.nevePlan = null; return false; }
  // As OUTRAS bombas continuam valendo; a congelada do plano não conta como
  // ameaça enquanto o plano estiver de pé (o timing abaixo garante a saída).
  const simOthers = botSimBombs(room, new Map([[b.id, { remove: true }]]), now, p);
  const walk = botTimedPath(room, p, simOthers.danger, now, sx, sy, safetyMs);
  if (!walk) { ai.nevePlan = null; return false; }
  // Instante realista do próximo empurrão: quando o bot chega à casa de apoio,
  // vira e encosta na bomba (estimativa conservadora) ou quando a recarga do
  // empurrão libera (nextPushAt), o que vier depois. Os empurrões seguintes
  // saem a cada pushMs.
  const arrive = now + botNevePushEta(p, sx, sy, walk, stepMs);
  const t0 = Math.max(arrive, b.nextPushAt || 0);
  const tLast = t0 + (remaining - 1) * pushMs;
  if (tLast + Math.max(0, safetyMs) > T) { ai.nevePlan = null; return false; }
  if (simOthers.danger[sy][sx] <= t0 + 120) { ai.nevePlan = null; return false; }
  for (let i = pushedNow; i <= pg.k - 2; i++) {
    const wx = startB.x + dx * i, wy = startB.y + dy * i;
    const leaveAt = t0 + (i - pushedNow + 1) * pushMs;
    if (simOthers.danger[wy][wx] <= leaveAt + 120) { ai.nevePlan = null; return false; }
  }
  const simFinal = botSimBombs(room, new Map([[b.id, {
    x: F.x, y: F.y, ex: (F.x + 0.5) * TILE, ey: (F.y + 0.5) * TILE, explodeAt: T,
  }]]), now, p);
  const ex = F.x - 2 * dx, ey = F.y - 2 * dy;
  const esc = botTimedEscape(room, ex, ey, tLast, simFinal, stepMs, now, safetyMs, deadline);
  if (!esc.ok) { ai.nevePlan = null; return false; }
  ai.pushGoal = { bomb: b.id, dir, bx: b.x, by: b.y, sx, sy };
  ai.mode = 'push';
  ai.fleeing = false;
  ai.waitUntil = 0;
  if (walk.length === 0) {
    // Já na casa de apoio: caminha/encosta na bomba; se a recarga do empurrão
    // ainda não liberou, fica pressionando contra ela (o bump só dispara
    // quando nextPushAt chega) em vez de parar longe e perder tempo.
    ai.path = [{ x: (b.x + 0.5) * TILE, y: (b.y + 0.5) * TILE }];
  } else {
    ai.path = walk.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
  }
  ai.thinkAt = now + 110;
  return true;
}

// EMPURRÃO DE FUGA: uma bomba CONGELADA (de qualquer Neve, inclusive a
// própria) que bloqueia a única rota de fuga pode ser empurrada para o lado ou
// para longe até abrir caminho. Avalia cada bomba congelada e cada direção:
// o bot precisa alcançar a casa de apoio a tempo, empurrar k casas respeitando
// a cadência (pushMs), sobreviver às outras bombas enquanto espera e ter fuga
// segura da posição final considerando a bomba congelada na casa nova (F)
// explodindo no pavio original (com cadeias). Só devolve planos quando SEM
// empurrar não há fuga segura a pé. `opts.freezeId`/`freezeExplodeAt` permitem
// avaliar um alvo que acabou de ser congelado (plano A com empurrão).
function botNevePushEscapePlans(room, p, now, safetyMs, opts) {
  const stepMs = stepMsForPlayer(p, now);
  const deadline = botDeadline(now);
  const pushMs = CHARS.neve.pushMs;
  const freezeId = opts && opts.freezeId != null ? opts.freezeId : null;
  const freezeExplodeAt = opts && opts.freezeExplodeAt != null ? opts.freezeExplodeAt : null;
  const simAll = botSimBombs(room, freezeId != null ? new Map([[freezeId, { explodeAt: freezeExplodeAt }]]) : null, now, p);
  if (botTimedEscape(room, p.cx, p.cy, now, simAll, stepMs, now, safetyMs, deadline).ok) return [];
  const plans = [];
  for (const b of room.bombs) {
    if (b.exploding || b.kind === 'nuke') continue; // NUKE nunca é congelada nem empurrada
    const isFreezeTarget = freezeId != null && b.id === freezeId;
    if (!(b.frozenUntil > now) && !isFreezeTarget) continue;
    const E = isFreezeTarget && freezeExplodeAt != null ? freezeExplodeAt : b.explodeAt;
    if (!(E > now + 150)) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const sx = b.x - dx, sy = b.y - dy;
      if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) continue;
      if (room.map[sy][sx] !== T_EMPTY || bombAt(room, sx, sy)) continue;
      let corridor = 0;
      for (let k = 1; k <= NEVE_MAX_PUSHES; k++) {
        const fx = b.x + dx * k, fy = b.y + dy * k;
        if (fx < 0 || fy < 0 || fx >= COLS || fy >= ROWS) break;
        if (room.map[fy][fx] !== T_EMPTY || bombAt(room, fx, fy)) break;
        corridor = k;
      }
      if (!corridor) continue;
      const walk = botTimedPath(room, p, simAll.danger, now, sx, sy, safetyMs);
      if (!walk) continue;
      const arrive = now + botNevePushEta(p, sx, sy, walk, stepMs);
      const t0 = Math.max(arrive, b.nextPushAt || 0);
      for (let k = 1; k <= corridor; k++) {
        const tLast = t0 + (k - 1) * pushMs;
        if (tLast + Math.max(0, safetyMs) > E) break;
        const Fx = b.x + dx * k, Fy = b.y + dy * k;
        let waitSafe = simAll.danger[sy][sx] > t0 + 120;
        for (let i = 1; i < k && waitSafe; i++) {
          // Depois do i-ésimo empurrão a bomba está em B(i) e o bot ocupa
          // B(i-2), caminhando até o apoio B(i-1) do empurrão seguinte.
          const simStage = botSimBombs(room, new Map([[b.id, {
            x: b.x + dx * i, y: b.y + dy * i,
            ex: (b.x + dx * i + 0.5) * TILE, ey: (b.y + dy * i + 0.5) * TILE, explodeAt: E,
          }]]), now, p);
          const leaveAt = t0 + i * pushMs;
          const c1x = b.x + dx * (i - 2), c1y = b.y + dy * (i - 2);
          const c2x = b.x + dx * (i - 1), c2y = b.y + dy * (i - 1);
          if (simStage.danger[c1y][c1x] <= leaveAt + 120 || simStage.danger[c2y][c2x] <= leaveAt + 120) waitSafe = false;
        }
        if (!waitSafe) continue;
        const simFinal = botSimBombs(room, new Map([[b.id, {
          x: Fx, y: Fy, ex: (Fx + 0.5) * TILE, ey: (Fy + 0.5) * TILE, explodeAt: E,
        }]]), now, p);
        const ex = Fx - 2 * dx, ey = Fy - 2 * dy;
        const esc = botTimedEscape(room, ex, ey, tLast, simFinal, stepMs, now, safetyMs, deadline);
        if (!esc.ok) continue;
        plans.push({
          bombId: b.id, dir, dx, dy, k, F: { x: Fx, y: Fy }, startB: { x: b.x, y: b.y },
          t0, tLast, margin: E - tLast, explodeAt: E, safetyMs, steps: esc.steps, walk,
        });
      }
    }
  }
  plans.sort((a, c) => (a.k - c.k) || (c.margin - a.margin) || (a.steps - c.steps));
  return plans;
}

// Compromete um plano de empurrão de fuga no estado da IA (bomba, direção,
// destino final F, origem e prazo). Diferente de ai.nevePlan (abate forçado),
// é usado quando a bomba congelada bloqueia a única rota de saída.
function botNeveCommitEscape(ai, b, plan) {
  ai.neveEscape = {
    bombId: b.id, dir: plan.dir, dx: plan.dx, dy: plan.dy,
    k: plan.k, F: { x: plan.F.x, y: plan.F.y },
    startB: { x: plan.startB.x, y: plan.startB.y },
    explodeAt: plan.explodeAt, safetyMs: plan.safetyMs,
  };
}

// Executor do empurrão de fuga: chamado no ramo de perigo do botThink. Devolve
// true quando assumiu o movimento (ir à casa de apoio e empurrar); false quando
// não há plano (ex.: já existe fuga a pé) e o botThink deve seguir o fluxo
// normal. Um plano escolhido fica COMPROMETIDO em ai.neveEscape: os ciclos
// seguintes não sorteiam outro erro nem rejeitam o plano por revalidação
// conservadora (o timing já foi validado na escolha). Só é abandonado se a
// bomba sumir/mudar, se outra bomba bloquear o apoio ou se o prazo acabar;
// assim que a bomba chega em F, para de empurrar e a fuga normal age.
function botNeveEscapePush(room, p, now, lv) {
  const ai = p.ai;
  if (cleanChar(p.char) !== 'neve') return false;
  if (ai.neveEscapeCheckedAt === now) return false;
  ai.neveEscapeCheckedAt = now;
  if (p.stunUntil && now < p.stunUntil) return false;
  const P = botPrecisionOf(lv);
  const drop = () => {
    ai.neveEscape = null;
    ai.pushGoal = null;
    if (ai.mode === 'push') { ai.mode = 'idle'; ai.path.length = 0; }
    return false;
  };
  if (ai.neveEscape) {
    // Execução de plano comprometido (A2 ou decisão anterior).
    const pg = ai.neveEscape;
    const b = room.bombs.find((x) => x.id === pg.bombId && !x.exploding && x.frozenUntil > now);
    if (!b || b.kind === 'nuke') return drop();
    const pushedNow = (b.x - pg.startB.x) * pg.dx + (b.y - pg.startB.y) * pg.dy;
    if (!Number.isInteger(pushedNow) || pushedNow < 0 || pushedNow > pg.k) return drop();
    if (pushedNow >= pg.k) return drop(); // chegou em F: libera a fuga normal
    const E = b.explodeAt;
    if (!(E > now + 120)) return drop();
    const sx = b.x - pg.dx, sy = b.y - pg.dy;
    if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) return drop();
    if (room.map[sy][sx] !== T_EMPTY || bombAt(room, sx, sy)) return drop();
    const safetyMs = pg.safetyMs != null ? pg.safetyMs : NEVE_SAFETY_MS;
    const simAll = botSimBombs(room, new Map([[b.id, {
      x: b.x, y: b.y, ex: (b.x + 0.5) * TILE, ey: (b.y + 0.5) * TILE, explodeAt: E,
    }]]), now, p);
    const walk = botTimedPath(room, p, simAll.danger, now, sx, sy, Math.min(safetyMs, 120));
    if (!walk) return drop();
    const stepMs = stepMsForPlayer(p, now);
    const pushMs = CHARS.neve.pushMs;
    const eta = botNevePushEta(p, sx, sy, walk, stepMs);
    const t0 = Math.max(now + eta, b.nextPushAt || 0);
    const tLast = t0 + (pg.k - pushedNow - 1) * pushMs;
    if (tLast + 80 > E) return drop();
    ai.pushGoal = { bomb: b.id, dir: pg.dir, bx: b.x, by: b.y, sx, sy };
    ai.mode = 'push';
    ai.fleeing = false;
    ai.waitUntil = 0;
    // Já na casa de apoio: caminha/encosta na bomba e espera pressionado a
    // recarga do empurrão (o bump só dispara quando nextPushAt chega).
    ai.path = walk.length === 0
      ? [{ x: (b.x + 0.5) * TILE, y: (b.y + 0.5) * TILE }]
      : walk.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
    ai.thinkAt = now + 110;
    return true;
  }
  const err = P >= 1 ? null : botNevePickError(lv);
  const cut = err && err.tier === 'margin' ? err.cut : 0;
  const safetyMs = Math.max(0, NEVE_SAFETY_MS - cut);
  const plans = botNevePushEscapePlans(room, p, now, safetyMs);
  if (!plans.length) return drop();
  if (err && (err.tier === 'skip' || err.tier === 'target' || err.tier === 'naive')) return drop();
  let plan = plans[0];
  if (err && err.tier === 'overpush') {
    const same = plans.filter((pl) => pl.bombId === plan.bombId && pl.dir === plan.dir);
    if (same.length) plan = same[same.length - 1];
  }
  const b = room.bombs.find((x) => x.id === plan.bombId);
  if (!b) return drop();
  const sx = b.x - plan.dx, sy = b.y - plan.dy;
  const walk = plan.walk || [];
  botNeveCommitEscape(ai, b, plan);
  ai.pushGoal = { bomb: b.id, dir: plan.dir, bx: b.x, by: b.y, sx, sy };
  ai.mode = 'push';
  ai.fleeing = false;
  ai.waitUntil = 0;
  ai.path = walk.length === 0
    ? [{ x: (b.x + 0.5) * TILE, y: (b.y + 0.5) * TILE }]
    : walk.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
  ai.thinkAt = now + 110;
  return true;
}

// Compatibilidade (testes/ferramentas): devolve o melhor plano de abate
// forçado para as bombas atualmente ao alcance do Neve (sem congelar nada).
function botNevePushPlan(room, p, now, danger, lv) {
  if (cleanChar(p.char) !== 'neve') return null;
  const plans = botNeveKillPlans(room, p, now, NEVE_SAFETY_MS, lv || BOT_LEVELS.medium);
  return plans.length ? plans[0] : null;
}

// Encostado numa bomba congelada e andando contra ela: chama a mesma regra do
// servidor (tryPushFrozenBomb). Se ainda houver folga entre a caixa e a casa
// da bomba, aproxima até tocar a borda antes de empurrar.
function botNeveBump(room, p, dir, now) {
  const ai = p.ai;
  const [dx, dy] = dirDelta(dir);
  const bx = p.cx + dx, by = p.cy + dy;
  const bomb = bombAt(room, bx, by);
  if (!bomb || bomb.exploding || !(bomb.frozenUntil > now)) return false;
  let res = tryPushFrozenBomb(room, p, dir, now);
  if (!res.ok) {
    let tx = p.x, ty = p.y;
    if (dx > 0) tx = bx * TILE - HALF - 0.02;
    else if (dx < 0) tx = (bx + 1) * TILE + HALF + 0.02;
    else if (dy > 0) ty = by * TILE - HALF - 0.02;
    else ty = (by + 1) * TILE + HALF + 0.02;
    if (sweepContinuous(room, p, tx, ty, null)) {
      commitContinuous(room, p, tx, ty, dir, now);
      res = tryPushFrozenBomb(room, p, dir, now);
    }
  }
  if (res.ok) {
    ai.thinkAt = Math.min(ai.thinkAt, now + 70);
    return true;
  }
  return false;
}

// Primeiro power-up alcançável a pé (para a Maga saber se algum ficou
// inalcançável e vale a pena pular parede/tijolo até ele).
function botNearestPowerupCell(room, p, danger, now) {
  const deadline = botDeadline(now);
  let best = null;
  let bd = 999;
  for (const u of room.powerups) {
    if (danger[u.y][u.x] <= deadline) continue;
    if (bombAt(room, u.x, u.y)) continue;
    const d = Math.abs(u.x - p.cx) + Math.abs(u.y - p.cy);
    if (d >= 1 && d < bd) { bd = d; best = u; }
  }
  return best;
}

// Decisão de alto nível (chamada a cada reactMin..reactMax ms conforme o nível).
// Bot preso num bolsão do anel (sem rota a pé até uma casa segura): em vez de
// só correr em círculos até ser esmagado, procura uma casa do bolsão encostada
// num tijolo que, explodido, abre caminho para dentro do mapa — desde que
// ainda dê tempo de a bomba explodir, as chamas apagarem e o bot escapar antes
// de o anel/parede fechar. Casas do anel só são atravessadas com folga; a fuga
// da própria bomba é validada por botEscapeInfo na casa do plantio.
function botArenaBreakout(room, p, now, arenaDanger) {
  const ai = p.ai;
  const stepMs = stepMsForPlayer(p, now);
  const exitMargin = stepMs + BOT_EXIT_MARGIN_MS;
  const scx = p.cx, scy = p.cy;
  const core = RULES.SHRINK_BOUNDS;
  const coreX = (core.l + core.r) / 2, coreY = (core.t + core.b) / 2;
  // 0-1 BFS a partir do miolo final: quantos tijolos faltam quebrar para
  // chegar até ele andando (tijolo custa 1, casa vazia custa 0). O alvo do
  // rompimento passa a ser o tijolo que mais aproxima do miolo — e não só o
  // mais perto geometricamente, que gastava a bomba num beco da borda.
  const INF = 1e9;
  const dig = Array.from({ length: ROWS }, () => new Int32Array(COLS).fill(INF));
  const dq = [];
  for (let y = core.t; y <= core.b; y++) {
    for (let x = core.l; x <= core.r; x++) {
      if (room.map[y][x] === T_EMPTY) { dig[y][x] = 0; dq.push([x, y]); }
    }
  }
  while (dq.length) {
    let bi = 0;
    for (let i = 1; i < dq.length; i++) if (dig[dq[i][1]][dq[i][0]] < dig[dq[bi][1]][dq[bi][0]]) bi = i;
    const [cx, cy] = dq.splice(bi, 1)[0];
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const tile = room.map[ny][nx];
      if (tile === T_WALL) continue;
      const nd = dig[cy][cx] + (tile === T_BRICK ? 1 : 0);
      if (nd < dig[ny][nx]) { dig[ny][nx] = nd; dq.push([nx, ny]); }
    }
  }
  const nodes = [{ x: scx, y: scy, parent: -1, d: 0, dir: 0 }];
  const seen = new Set([key(scx, scy)]);
  let best = null;
  for (let head = 0; head < nodes.length && head < 70; head++) {
    const cur = nodes[head];
    const arrive = now + cur.d * stepMs;
    let brickDist = Infinity;
    let brick = null;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const bx = cur.x + dx, by = cur.y + dy;
      if (bx < 0 || by < 0 || bx >= COLS || by >= ROWS) continue;
      if (room.map[by][bx] !== T_BRICK) continue;
      const dist = dig[by][bx] * 100 + Math.abs(bx - coreX) + Math.abs(by - coreY);
      if (dist < brickDist) { brickDist = dist; brick = [bx, by]; }
    }
    if (brick) {
      const leaveAt = arrive + FUSE_MS + FLAME_MS + 2 * exitMargin + 250;
      const closeAt = arenaDanger[cur.y][cur.x];
      if (closeAt > leaveAt) {
        const probe = cur.d === 0 ? p : {
          cx: cur.x, cy: cur.y, x: (cur.x + 0.5) * TILE, y: (cur.y + 0.5) * TILE,
          range: p.range, speed: p.speed,
        };
        if (botEscapeInfo(room, probe, arrive, false).ok) {
          const score = cur.d + 0.35 * brickDist;
          if (!best || score < best.score) best = { idx: head, d: cur.d, x: cur.x, y: cur.y, brick, score };
        }
      }
    }
    if (cur.d >= 12) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (bombAt(room, nx, ny)) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      const na = now + (cur.d + 1) * stepMs;
      // Atravessar casa do anel só com folga para chegar, parar, explodir e sair.
      if (arenaDanger[ny][nx] <= now + BOT_ARENA_AVOID_MS &&
          !(arenaDanger[ny][nx] > na + exitMargin + BOT_ARENA_TRANSIT_EXTRA_MS)) continue;
      seen.add(k);
      nodes.push({ x: nx, y: ny, parent: head, d: cur.d + 1, dir });
    }
  }
  if (!best) return false;
  if (best.d > 0) {
    // Caminha até a casa do plantio; o próximo botThink reavalia (e planta ao chegar).
    const path = [];
    for (let i = best.idx; i > 0; i = nodes[i].parent) {
      path.push({ x: (nodes[i].x + 0.5) * TILE, y: (nodes[i].y + 0.5) * TILE });
    }
    path.reverse();
    ai.path = path;
    ai.mode = 'flee';
    ai.fleeing = true;
    ai.waitUntil = 0;
    ai.pushGoal = null;
    ai.nevePlan = null;
    ai.neveEscape = null;
    ai.nukeGo = null;
    ai.thinkAt = now + Math.max(60, botLv(p).fleeReplanMs || 110);
    return 1; // a caminho do ponto de plantio
  }
  if (now < (ai.bombCooldown || 0)) return false;
  const ccx = (scx + 0.5) * TILE, ccy = (scy + 0.5) * TILE;
  if (Math.hypot(p.x - ccx, p.y - ccy) > 6) {
    // A bomba fica na casa atual: volta ao centro para não deslizar para a vizinha.
    ai.path = [{ x: ccx, y: ccy }];
    ai.mode = 'flee';
    ai.fleeing = true;
    ai.waitUntil = 0;
    ai.thinkAt = now + 70;
    return 1;
  }
  if (!p.alive || !p.inRound || p.activeBombs >= MAX_BOMBS) return false;
  if (!botEscapeInfo(room, p, now, false).ok) return false;
  if (!placeBomb(room, p, now, null)) return false;
  traceBot(room, { t: 'arenaBreakout', id: p.id, at: now, cell: [scx, scy], brick: best.brick });
  const lv = botLv(p);
  ai.bombCooldown = now + lv.cdMin + Math.random() * (lv.cdMax - lv.cdMin);
  return 2; // bomba plantada
}

// v1.8: bot Robô — busca o alvo de um raio pendente para virar Supercharged.
// Só vale se o alvo é chão vazio, sem bomba/chama iminente e alcançável a pé
// com folga antes do impacto. Se já estiver Supercharged, só busca quando o
// efeito atual está perto de acabar e a potência nova é >= a atual.
function botBoltCellClear(room, tx, ty, at, now) {
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return false;
  if (room.map[ty][tx] !== T_EMPTY || bombAt(room, tx, ty)) return false;
  for (const f of room.flames) {
    if (f.until > now && f.x === tx && f.y === ty) return false;
  }
  for (const b of room.bombs) {
    if (b.exploding) continue;
    let hits = false;
    if (b.kind === 'nuke') {
      const cen = bombCenter(b);
      for (const [x, y] of nukeBlastCellsAt(cen.ex, cen.ey, b.range || NUKE_RADIUS, room.map)) {
        if (x === tx && y === ty) { hits = true; break; }
      }
    } else if (b.x === tx && b.y === ty) {
      hits = true;
    } else {
      for (let dir = 1; dir <= 4 && !hits; dir++) {
        const [dx, dy] = dirDelta(dir);
        for (let i = 1; i <= b.range; i++) {
          const x = b.x + dx * i, y = b.y + dy * i;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
          const tile = room.map[y][x];
          if (tile === T_WALL) break;
          if (x === tx && y === ty) { hits = true; break; }
          if (tile === T_BRICK) break;
          if (bombAt(room, x, y)) break;
        }
      }
    }
    if (hits && b.explodeAt <= at + 250) return false;
  }
  return true;
}

function botBoltSeekTarget(room, p, now, danger) {
  if (cleanChar(p.char) !== 'robo' || !p.alive || !p.inRound) return null;
  // v1.9: durante o CD para receber raio o Robô não pode absorver outro raio
  // (seria como qualquer outro personagem: morreria na casa alvo).
  if (isRobotBoltLocked(p, now)) return null;
  const ev = room.events;
  if (!ev || ev.kind !== 'voltaic-gem' || !Array.isArray(ev.pending) || !ev.pending.length) return null;
  const already = isSupercharged(p, now);
  if (already) {
    const rem = Math.max(0, p.superchargedUntil - now);
    const nearEnd = rem <= Math.max(1200, (p.superchargedTotal || 1) * 0.35);
    if (!nearEnd) return null;
  }
  for (const s of ev.pending) {
    if (s.at <= now) continue;
    if (already && s.potency < (p.superchargedPotency || 0) - 1e-9) continue;
    const tx = s.x, ty = s.y;
    if (!botBoltCellClear(room, tx, ty, s.at, now)) continue;
    if (p.cx === tx && p.cy === ty) return { x: tx, y: ty, at: s.at, potency: s.potency, path: [] };
    const path = botReachPath(room, p, danger, now, tx, ty);
    if (path == null) continue;
    const stepMs = stepMsForPlayer(p, now);
    const travel = (path.length + 1) * stepMs;
    if (now + travel + 250 > s.at) continue; // não chega com folga antes do impacto
    return { x: tx, y: ty, at: s.at, potency: s.potency, path };
  }
  return null;
}

// Adversário vivo mais próximo (distância Manhattan em casas).
function botNearestEnemy(room, p) {
  let best = null;
  let bd = Infinity;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    const d = Math.abs(q.cx - p.cx) + Math.abs(q.cy - p.cy);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

// Rota de caça do Robô Supercharged: casa livre mais próxima do adversário
// (a própria casa dele ou vizinhança a até 2 casas) alcançável a pé.
function botHuntPath(room, p, danger, now, tgt) {
  let best = null;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > 2) continue;
      const tx = tgt.cx + dx, ty = tgt.cy + dy;
      if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) continue;
      if (room.map[ty][tx] !== T_EMPTY || bombAt(room, tx, ty)) continue;
      const path = botReachPath(room, p, danger, now, tx, ty);
      if (path == null) continue;
      const score = path.length + (Math.abs(dx) + Math.abs(dy)) * 0.01;
      if (!best || score < best.score) best = { x: tx, y: ty, path, score };
    }
  }
  return best;
}

// ---- v1.9: Lançador (IA) ---------------------------------------------------
// Células da explosão de uma bomba comum pousada em (tx, ty).
function botLancadorBlastCells(room, tx, ty, range) {
  const cells = [[tx, ty]];
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    for (let i = 1; i <= range; i++) {
      const x = tx + dx * i;
      const y = ty + dy * i;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      const tile = room.map[y][x];
      if (tile === T_WALL) break;
      cells.push([x, y]);
      if (tile === T_BRICK) break;
    }
  }
  return cells;
}
function botLancadorBlastHitsBox(cells, x, y) {
  const c = boxCells(x, y);
  for (const [cx, cy] of cells) {
    if (cx >= c.l && cx <= c.r && cy >= c.t && cy <= c.b) return true;
  }
  return false;
}
// Melhor casa de pouso (raio circular de até 3 casas, 8 direções, com recuo/limite do servidor)
// para uma bomba de alcance `bombRange` na mão do bot: a explosão precisa
// atingir um adversário sem pegar o próprio bot. Devolve o alvo ou null.
function botLancadorBestTarget(room, p, px, py, bombRange, enemies) {
  const range = CHARS.lancador.range;
  let best = null;
  const seen = new Set();
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      for (let d = 1; d <= range; d++) {
        const ix = px + dx * d;
        const iy = py + dy * d;
        if (ix < 0 || iy < 0 || ix >= COLS || iy >= ROWS) break;
        const target = resolveThrowTarget(room, p, ix, iy);
        if (!target) continue;
        const k = target.x + ',' + target.y;
        if (seen.has(k)) continue;
        seen.add(k);
        const blast = botLancadorBlastCells(room, target.x, target.y, bombRange || 1);
        if (botLancadorBlastHitsBox(blast, p.x, p.y)) continue;
        let hit = 0;
        for (const q of enemies) {
          if (botLancadorBlastHitsBox(blast, q.x, q.y)) hit += 1;
        }
        if (!hit) continue;
        let bricks = 0;
        for (const [cx, cy] of blast) {
          if (room.map[cy][cx] === T_BRICK) bricks += 1;
        }
        const dist = Math.max(Math.abs(target.x - px), Math.abs(target.y - py));
        const score = hit * 10 + bricks * 0.8 + dist * 0.15;
        if (!best || score > best.score) {
          best = { tx: target.x, ty: target.y, score, dir: dirFromVec(dx, dy) || p.dir || 2 };
        }
      }
    }
  }
  return best;
}
// Procura uma bomba comum elegível perto do bot com um alvo válido (ver
// botLancadorBestTarget). Devolve o plano ou null.
function botLancadorThrowPlan(room, p, now, danger, lv) {
  if (cleanChar(p.char) !== 'lancador') return null;
  if (p.aimBombId) return null;
  if (now < (p.abilityReadyAt || 0)) return null;
  const P = botPrecisionOf(lv);
  const [px, py] = nearestCell(p);
  const enemies = [];
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    enemies.push(q);
  }
  if (!enemies.length) return null;
  let best = null;
  for (const b of room.bombs) {
    if (!isThrowableBomb(room, p, b, now)) continue;
    if (b.explodeAt <= now + 80) continue;
    const tg = botLancadorBestTarget(room, p, px, py, b.range || 1, enemies);
    if (tg && (!best || tg.score > best.score)) {
      best = { bombId: b.id, tx: tg.tx, ty: tg.ty, dir: tg.dir, score: tg.score, why: 'lancar' };
    }
  }
  if (!best) return null;
  if (Math.random() > 0.45 + 0.55 * P) return null;
  best.delay = Math.round(110 + (1 - P) * 260);
  return best;
}
// Vale plantar uma bomba só para pegá-la e arremessá-la? (tem alvo que atinge
// um adversário sem cobrir o bot, contando o alcance da bomba do próprio bot).
function botLancadorThrowWorthPlanting(room, p, now, lv) {
  if (cleanChar(p.char) !== 'lancador' || p.aimBombId) return false;
  if (now < (p.abilityReadyAt || 0)) return false;
  const [px, py] = nearestCell(p);
  const enemies = [];
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    enemies.push(q);
  }
  if (!enemies.length) return false;
  if (!botLancadorBestTarget(room, p, px, py, p.range || 1, enemies)) return false;
  const P = botPrecisionOf(lv);
  return Math.random() <= 0.45 + 0.55 * P;
}
// Inicia a mira do Lançador bot (pega a bomba e agenda a confirmação). Usado
// tanto fora de perigo quanto em perigo (ex.: acabou de plantar a própria
// bomba para arremessar antes que ela exploda).
function botLancadorStartThrow(room, p, now, danger, lv) {
  const ai = p.ai;
  if (cleanChar(p.char) !== 'lancador' || p.aimBombId) return false;
  const plan = botLancadorThrowPlan(room, p, now, danger, lv);
  if (!plan) return false;
  const res = botUseAbility(room, p, plan.dir, now, { why: plan.why, bombId: plan.bombId, tx: plan.tx, ty: plan.ty });
  if (!res || !res.ok) return false;
  ai.throwAim = { bombId: plan.bombId, tx: plan.tx, ty: plan.ty, at: now + plan.delay, startedAt: now };
  ai.mode = 'throwAim';
  ai.path.length = 0;
  ai.waitUntil = 0;
  p.inputDir = 0;
  p.dir = plan.dir;
  ai.thinkAt = now + Math.max(60, plan.delay + 40);
  return true;
}
// Executa a mira do Lançador bot: fica imóvel, cancela se um perigo externo
// chegar antes de confirmar (solta a bomba e foge) ou confirma no alvo e foge.
function botUpdateThrowAim(room, p, now) {
  const ai = p.ai;
  p.inputDir = 0;
  const plan = ai.throwAim;
  const bomb = room.bombs.find((b) => b.id === p.aimBombId && b.heldBy === p.id && !b.exploding);
  if (!bomb) {
    if (ai.throwAim) ai.throwAim = null;
    ai.mode = 'idle';
    ai.thinkAt = now;
    return;
  }
  if (!plan || plan.bombId !== bomb.id) {
    const res = botUseAbility(room, p, p.dir || 2, now, { why: 'cancelar', bombId: bomb.id });
    if (res && res.ok) ai.thinkAt = now;
    return;
  }
  const ext = dangerAtBox(dangerMap(room, null, now, p, bomb.id), p.x, p.y);
  const waitLeft = Math.max(0, plan.at - now);
  if (ext <= now + waitLeft + 240) {
    const res = botUseAbility(room, p, p.dir || 2, now, { why: 'cancelar-perigo', bombId: bomb.id });
    ai.throwAim = null;
    ai.mode = 'idle';
    ai.thinkAt = now;
    if (res && res.ok) botPlanFlee(room, p, now, dangerMap(room, null, now, p), true);
    return;
  }
  // pavio quase acabando na mão: confirma já (o arremesso garante pavio mínimo)
  if (bomb.explodeAt - now <= 420 && now < plan.at) plan.at = now;
  if (now < plan.at) return;
  const res = confirmThrow(room, p, { x: plan.tx, y: plan.ty }, now);
  if (res && res.ok) {
    traceBot(room, { t: 'throwConfirm', id: p.id, bomb: bomb.id, x: plan.tx, y: plan.ty, at: now });
    ai.throwAim = null;
    ai.mode = 'idle';
    ai.path.length = 0;
    const after = dangerMap(room, null, now, p);
    botPlanFlee(room, p, now, after, true);
    ai.thinkAt = now + Math.max(60, botLv(p).fleeReplanMs || 110);
    return;
  }
  botUseAbility(room, p, p.dir || 2, now, { why: 'cancelar-sem-alvo', bombId: bomb.id });
  ai.throwAim = null;
  ai.mode = 'idle';
  ai.thinkAt = now + 120;
}

function botThink(room, p, now) {
  const ai = p.ai;
  const lv = botLv(p);
  if (p.stunUntil && now < p.stunUntil) { p.inputDir = 0; return; }
  if (p.aimBombId) { p.inputDir = 0; return; }
  if (ai.nukeHold) return;
  // já está indo para um ponto de lançamento: mantém o trajeto até a avaliação
  if (ai.mode === 'nukeGo' && ai.path.length && now < ai.nukeEvalAt) {
    ai.thinkAt = Math.min(ai.nukeEvalAt, now + 100);
    return;
  }
  const danger = dangerMap(room, null, now, p);
  const arenaDanger = arenaDangerMap(room, p, now);
  const deadline = botDeadline(now);
  const char = cleanChar(p.char);
  let inDanger = dangerAtBox(danger, p.x, p.y) < deadline;
  // Zona de fuga da arena: casa atual (ou encostada na caixa) que vira parede
  // nos próximos BOT_ARENA_AVOID_MS (próximo anel do fechamento ou evento especial
  // marcado). O bot sai com antecedência — atravessar o corredor do anel pode
  // exigir contornar tijolos, e o fechamento mata pela caixa (HALF = 13 px).
  const arenaThreat = dangerAtBox(arenaDanger, p.x, p.y) < now + BOT_ARENA_AVOID_MS;
  // Boneco de Neve com plano de abate forçado (B) já validado e congelado: o
  // executor assume o movimento (leva à casa de apoio e empurra até F). A bomba
  // do plano não conta como ameaça enquanto o timing fecha; qualquer outra
  // bomba/chama/anel que atrapalhe invalida o plano e devolve false, e o fluxo
  // normal (fuga) segue.
  if (char === 'neve' && ai.nevePlan) {
    if (botNeveRunPlan(room, p, now, danger, lv)) return;
    inDanger = dangerAtBox(danger, p.x, p.y) < deadline;
  }
  // Boneco de Neve empurrando uma bomba congelada para abrir a fuga: o
  // executor reavalia a cada decisão e para sozinho quando já há fuga a pé.
  if (char === 'neve' && ai.neveEscape) {
    if (botNeveEscapePush(room, p, now, lv)) return;
    inDanger = dangerAtBox(danger, p.x, p.y) < deadline;
  }

  if (inDanger || arenaThreat) {
    // ---- v1.9: Lançador em perigo — arremessar a bomba para longe (ex.: a
    // própria bomba recém-plantada) em vez de só fugir e deixá-la explodir.
    if (char === 'lancador' && botLancadorStartThrow(room, p, now, danger, lv)) return;
    // ---- Fuga ----
    if (inDanger && char === 'neve') {
      // A) salva-vidas: só congela se a bomba bloqueia a fuga e congelá-la cria
      // uma rota segura dentro do novo prazo; depois foge pelo mapa atualizado.
      // Se A não se aplica, B) abate forçado pode gravar um plano validado
      // (que já inclui a fuga depois do último empurrão): executa o plano.
      if (botNeveFreeze(room, p, now, danger, lv, true)) {
        if (ai.nevePlan && botNeveRunPlan(room, p, now, danger, lv)) return;
        if (botNeveEscapePush(room, p, now, lv)) return;
        botPlanFlee(room, p, now, dangerMap(room, null, now, p), false);
        ai.thinkAt = now + 90;
        return;
      }
    }
    // Armadilha: bomba congelada bloqueando a única rota de fuga → empurra.
    if (char === 'neve' && botNeveEscapePush(room, p, now, lv)) return;
    const flee = botFleePath(room, p, now, danger);
    // Sem rota segura a pé e com o anel como única ameaça (ex.: bolsão atrás de
    // tijolos no canto do spawn, comum em rodadas de 1:00): abre caminho com
    // uma bomba no tijolo em vez de ficar preso até ser esmagado.
    if (arenaThreat && !inDanger && !flee.safe) {
      const broke = botArenaBreakout(room, p, now, arenaDanger);
      if (broke) {
        // 1 = só andando até o ponto de plantio (mantém ai.path); 2 = plantou.
        if (broke === 2) botPlanFlee(room, p, now, dangerMap(room, null, now, p), true);
        ai.thinkAt = now + Math.max(60, lv.fleeReplanMs || 110);
        return;
      }
    }
    if (inDanger && char === 'maga' && (!flee.safe || !flee.cells.length) && now >= (p.abilityReadyAt || 0)) {
      // encurralada / sem fuga a pé: Salto Arcano para o pouso mais seguro
      const bb = botBlinkBest(room, p, now, danger, null);
      if (bb.best) {
        let dir = bb.best.dir;
        if (Math.random() > botPrecisionOf(lv) && bb.anySafe && bb.anySafe.dir !== dir) dir = bb.anySafe.dir;
        const res = botUseAbility(room, p, dir, now, { why: 'encurralada' });
        if (res && res.ok) {
          ai.path.length = 0;
          ai.mode = 'idle';
          ai.fleeing = false;
          ai.waitUntil = 0;
          ai.thinkAt = now + 70 + lv.abilityDelay;
          return;
        }
      }
    }
    botRoboConsider(room, p, now, lv, inDanger && (!flee.safe || !flee.cells.length));
    botPlanFlee(room, p, now, danger, false);
    ai.thinkAt = now + Math.max(60, lv.fleeReplanMs || 110);
    return;
  }

  // fora de perigo: limpa os estados de fuga
  ai.fleeing = false;
  ai.slipped = false;
  if (ai.mode === 'flee') { ai.mode = 'idle'; ai.path.length = 0; }

  // ---- v1.8: Robô busca o alvo do raio pendente (modo "buscar raio") ----
  if (char === 'robo' && !p.ai.boltSeek) {
    const seek = botBoltSeekTarget(room, p, now, danger);
    if (seek) {
      ai.path = (seek.path && seek.path.length)
        ? seek.path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }))
        : [{ x: (seek.x + 0.5) * TILE, y: (seek.y + 0.5) * TILE }];
      ai.boltSeek = { x: seek.x, y: seek.y, at: seek.at, potency: seek.potency };
      ai.mode = 'boltSeek';
      ai.fleeing = false;
      ai.waitUntil = 0;
      ai.thinkAt = now + 120;
      traceBot(room, { t: 'boltSeek', id: p.id, x: seek.x, y: seek.y, at: seek.at, now });
      return;
    }
  }

  // ---- v1.8: Robô Supercharged — agressivo (escudo sem economizar) ----
  const superRobo = char === 'robo' && isSupercharged(p, now);
  if (superRobo) botRoboConsider(room, p, now, lv, false);

  // ---- Boneco de Neve: B) abate forçado · C) bloqueio tático · D) guardar ----
  if (char === 'neve') {
    if (botNeveFreeze(room, p, now, danger, lv, false)) {
      if (ai.nevePlan && botNeveRunPlan(room, p, now, danger, lv)) return;
      ai.thinkAt = now + 110;
      return;
    }
  }

  // ---- v1.9: Lançador — pegar bomba comum próxima, mirar e confirmar ----
  if (char === 'lancador' && botLancadorStartThrow(room, p, now, danger, lv)) return;

  // ---- NUKE: avaliar lançamento / reposicionar para um pixel melhor ----
  if (!botArenaQuiet(room, p, now) && (p.nuke || 0) > 0 && (p.activeDefault || 0) < 1 && p.activeBombs < MAX_BOMBS &&
      (now >= ai.nukeEvalAt || ai.mode === 'nukeGo')) {
    const pick = botChooseNuke(room, p, now, danger, lv);
    ai.nukeEvalAt = now + 140 + (1 - botPrecisionOf(lv)) * 160;
    if (pick) {
      if (pick.here) {
        // local apertado demais? o Robô pode erguer o escudo antes de começar
        botRoboRiskyPlant(room, p, now, lv, botEscapeInfo(room, p, now, true));
        botStartNukeHold(room, p, now, p.x, p.y);
        ai.thinkAt = now + NUKE_HOLD_MS + 120;
        return;
      }
      if (Math.random() < 0.82 + 0.18 * botPrecisionOf(lv)) {
        const toCell = botReachPath(room, p, danger, now, pick.cx, pick.cy);
        if (toCell) {
          ai.path = toCell.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
          ai.path.push({ x: pick.ex, y: pick.ey });
          ai.mode = 'nukeGo';
          ai.nukeGo = { ex: pick.ex, ey: pick.ey, cx: pick.cx, cy: pick.cy, at: now };
          ai.thinkAt = now + 170;
          traceBot(room, {
            t: 'nukeMove', id: p.id, ex: pick.ex, ey: pick.ey, cx: pick.cx, cy: pick.cy, cells: pick.cells,
            enemies: pick.enemies, bricks: pick.bricks, score: Math.round(pick.score * 10) / 10, at: now,
          });
          return;
        }
      }
    } else {
      ai.nukeGo = null;
      if (ai.mode === 'nukeGo') { ai.mode = 'idle'; ai.path.length = 0; }
    }
  }
  if ((p.nuke || 0) <= 0 || (p.activeDefault || 0) >= 1) ai.nukeArmedAt = 0;

  // ---- Bomba comum ----
  // v1.9: Lançador pode plantar já pensando em arremessar (alvo que atinge um
  // adversário a até 5 casas + alcance da bomba).
  const lancadorThrowPlant = char === 'lancador' && canPlantBomb(p, now) &&
    botLancadorThrowWorthPlanting(room, p, now, lv);
  if (
    !botArenaQuiet(room, p, now) &&
    now >= ai.bombCooldown &&
    canPlantBomb(p, now) && p.activeBombs < MAX_BOMBS &&
    (botWantsBomb(room, p, now) || lancadorThrowPlant) &&
    (superRobo || lancadorThrowPlant || Math.random() < lv.bombChance)
  ) {
    const info = botEscapeInfo(room, p, now, false);
    if (info.ok) {
      botRoboRiskyPlant(room, p, now, lv, info);
      if (placeBomb(room, p, now, null)) {
        ai.bombCooldown = superRobo
          ? now + 150 + Math.round((1 - botPrecisionOf(lv)) * 500)
          : now + lv.cdMin + Math.random() * (lv.cdMax - lv.cdMin);
        if (lancadorThrowPlant) {
          // Fica na casa e reavalia em seguida: o próximo think pega a bomba
          // para arremessar (ou foge, se o plano não valer mais).
          ai.path.length = 0;
          ai.mode = 'idle';
          ai.waitUntil = 0;
          ai.thinkAt = now + 40;
          traceBot(room, { t: 'lancadorPlant', id: p.id, at: now });
          return;
        }
        const after = dangerMap(room, null, now, p);
        botPlanFlee(room, p, now, after, true);
        ai.thinkAt = now + Math.max(60, lv.fleeReplanMs || 110);
        return;
      }
    }
  }

  // ---- v1.8: Robô Supercharged persegue o adversário vivo mais próximo ----
  if (superRobo) {
    const tgt = botNearestEnemy(room, p);
    if (tgt) {
      const hunt = botHuntPath(room, p, danger, now, tgt);
      if (hunt) {
        if (hunt.path.length) {
          ai.path = hunt.path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
        } else {
          ai.path = [{ x: (hunt.x + 0.5) * TILE, y: (hunt.y + 0.5) * TILE }];
        }
        ai.mode = 'hunt';
        ai.goal = { x: tgt.cx, y: tgt.cy };
        ai.waitUntil = 0;
        ai.thinkAt = now + 110;
        return;
      }
    }
  }

  // ---- Maga: atravessar parede/tijolo rumo a power-up ou sair de cerco ----
  const nav = botNavigatePath(room, p, danger, lv, now);
  if (char === 'maga' && now >= (p.abilityReadyAt || 0)) {
    const navGoalPu = nav && room.powerups.some((u) => u.x === nav.goal.x && u.y === nav.goal.y);
    if (room.powerups.length && (!nav || !navGoalPu)) {
      const target = botNearestPowerupCell(room, p, danger, now);
      if (target && Math.random() < 0.35 + 0.5 * botPrecisionOf(lv)) {
        const bb = botBlinkBest(room, p, now, danger, target);
        if (bb.best) {
          const res = botUseAbility(room, p, bb.best.dir, now, { why: 'powerup', tx: bb.best.tx, ty: bb.best.ty });
          if (res && res.ok) {
            ai.path.length = 0; ai.mode = 'idle';
            ai.thinkAt = now + 70 + lv.abilityDelay;
            return;
          }
        }
      }
    } else if (!nav && Math.random() < 0.3 + 0.5 * botPrecisionOf(lv)) {
      const bb = botBlinkBest(room, p, now, danger, null);
      if (bb.best && bb.best.safe && bb.best.ti >= 2) {
        const res = botUseAbility(room, p, bb.best.dir, now, { why: 'cerco', tx: bb.best.tx, ty: bb.best.ty });
        if (res && res.ok) {
          ai.path.length = 0; ai.mode = 'idle';
          ai.thinkAt = now + 70 + lv.abilityDelay;
          return;
        }
      }
    }
  }

  // ---- Navegação / exploração ----
  if (nav && nav.cells.length) {
    if (!ai.path.length && Math.random() < lv.hesitateChance) {
      ai.waitUntil = now + lv.hesitateMin + Math.random() * (lv.hesitateMax - lv.hesitateMin);
      traceBot(room, { t: 'hesitate', id: p.id, ms: Math.round(ai.waitUntil - now), at: now });
    }
    ai.path = nav.cells.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
    ai.mode = 'roam';
    ai.goal = nav.goal;
  } else {
    const wander = botWanderPath(room, p, danger, now);
    ai.path = wander ? wander.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE })) : [];
    ai.mode = wander ? 'roam' : 'idle';
    ai.goal = null;
  }
  ai.thinkAt = now + botReactionMs(lv);
}

// Execução por tick (20 Hz): carga do NUKE, escudo agendado, decisão na
// cadência do nível e o andar contínuo por waypoints até o próximo.
function updateBotContinuous(room, p, now, dt) {
  const ai = p.ai;
  // v1.8: durante o stun do Shock o bot não age (não anda, não planta, não
  // usa habilidade nem Nuke); depois volta a agir com a lentidão.
  if (p.stunUntil && now < p.stunUntil) {
    p.inputDir = 0;
    if (ai.nukeHold) { ai.nukeHold = null; ai.nukeArmedAt = 0; }
    ai.shieldPending = 0;
    return;
  }
  // v1.9: Lançador segurando bomba na mira — imóvel até confirmar/cancelar.
  if (p.aimBombId) {
    botUpdateThrowAim(room, p, now);
    return;
  }
  // Modo "buscar raio": segue até a casa alvo e espera parado o impacto.
  if (ai.boltSeek) {
    const s = ai.boltSeek;
    const ev = room.events;
    const live = !!(ev && Array.isArray(ev.pending) &&
      ev.pending.some((q) => q.x === s.x && q.y === s.y && Math.abs(q.at - s.at) < 0.5));
    const dNow = live ? dangerAtBox(dangerMap(room, null, now, p), p.x, p.y) : Infinity;
    const abortSeek = live && now < s.at - 100 && dNow < now + 800;
    if (!live || now >= s.at + 80 || abortSeek) {
      ai.boltSeek = null;
      if (ai.mode === 'boltSeek') { ai.mode = 'idle'; ai.path.length = 0; }
      ai.thinkAt = now;
    } else {
      const tx = (s.x + 0.5) * TILE, ty = (s.y + 0.5) * TILE;
      if (Math.hypot(p.x - tx, p.y - ty) <= 3) {
        p.inputDir = 0;
        return;
      }
      if (now >= ai.thinkAt) {
        const danger = dangerMap(room, null, now, p);
        const path = botReachPath(room, p, danger, now, s.x, s.y);
        if (path && path.length) {
          ai.path = path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
        } else {
          ai.path = [{ x: tx, y: ty }];
        }
        ai.thinkAt = now + 140;
      }
      if (!ai.path.length) ai.path = [{ x: tx, y: ty }];
      if (now < ai.waitUntil) { p.inputDir = 0; return; }
      botFollowPath(room, p, now, dt);
      botStuckCheck(room, p, now);
      return;
    }
  }
  if (ai.nukeHold) {
    p.inputDir = 0;
    botUpdateNukeHold(room, p, now);
    return;
  }
  if (ai.shieldPending && now >= ai.shieldPending) {
    const due = ai.shieldPending;
    ai.shieldPending = 0;
    if (now <= due + 900 && (p.shieldUntil || 0) <= now && now >= (p.abilityReadyAt || 0)) {
      const latency = Math.max(0, Math.round(now - (ai.shieldSetAt != null ? ai.shieldSetAt : now)));
      botUseAbility(room, p, p.dir || 2, now, { why: 'reativo', latency });
    }
  }
  if (now >= ai.thinkAt) botThink(room, p, now);
  if (!ai.path.length) {
    p.inputDir = 0;
    if (ai.mode === 'flee') ai.thinkAt = Math.min(ai.thinkAt, now + 30);
    else if (ai.mode === 'idle') ai.thinkAt = Math.min(ai.thinkAt, now + 80);
    botStuckCheck(room, p, now);
    return;
  }
  if (now < ai.waitUntil) { p.inputDir = 0; return; }
  botFollowPath(room, p, now, dt);
  botStuckCheck(room, p, now);
}

// Anda pelos waypoints do plano consumindo o crédito de movimento do bot, com
// colisão em amostras de até 6 px (sweepContinuous) e sem parar nas curvas:
// ao chegar num waypoint, o restante do tempo do tick segue para o próximo.
function botFollowPath(room, p, now, dt) {
  const ai = p.ai;
  const v = botSpeedPxPerMs(p, now);
  refillBotTokens(p, now);
  let budget = Math.min(v * dt, p.moveTokens);
  let guard = 0;
  while (budget > 0.02 && ai.path.length && guard++ < 8) {
    const wp = ai.path[0];
    const dx = wp.x - p.x, dy = wp.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d <= 0.55) { ai.path.shift(); continue; }
    const stepLen = Math.min(budget, d);
    const nx = p.x + (dx / d) * stepLen;
    const ny = p.y + (dy / d) * stepLen;
    if (sweepContinuous(room, p, nx, ny, { avoidFlames: true, now })) {
      commitContinuous(room, p, nx, ny, dirFromVec(dx, dy), now);
      p.moveTokens -= stepLen;
      budget -= stepLen;
      continue;
    }
    // bloqueado: tenta deslizar num eixo só (contornar quina) e, para o
    // Boneco de Neve, empurrar a bomba congelada que estiver à frente.
    const sgnX = Math.abs(dx) > 0.5 ? Math.sign(dx) : 0;
    const sgnY = Math.abs(dy) > 0.5 ? Math.sign(dy) : 0;
    let slid = false;
    if (sgnX && sgnY) {
      for (const off of [[sgnX * stepLen * 0.75, 0], [0, sgnY * stepLen * 0.75]]) {
        const ux = off[0], uy = off[1];
        if (sweepContinuous(room, p, p.x + ux, p.y + uy, { avoidFlames: true, now })) {
          const used = Math.hypot(ux, uy);
          commitContinuous(room, p, p.x + ux, p.y + uy, dirFromVec(ux, uy), now);
          p.moveTokens -= used;
          budget -= used;
          slid = true;
          break;
        }
      }
    }
    if (slid) continue;
    const dir = dirFromVec(dx, dy);
    if (cleanChar(p.char) === 'neve' && ai.mode === 'push') {
      const bomb = bombAt(room, p.cx + dirDelta(dir)[0], p.cy + dirDelta(dir)[1]);
      if (bomb && bomb.frozenUntil > now && botNeveBump(room, p, dir, now)) break;
    }
    // bloqueado: replaneja logo (respiro curto para não repetir no mesmo tick)
    ai.thinkAt = Math.min(ai.thinkAt, now + 45);
    break;
  }
}

// Detecção de travamento: 550 ms tentando andar (plano ativo, sem hesitar) e a
// posição quase não mudou. Na primeira janela registra e força replanejamento;
// na segunda descarta o plano e escolhe outro destino.
function botStuckCheck(room, p, now) {
  const ai = p.ai;
  if (!ai.stuckAt) ai.stuckAt = now;
  if (ai.lastX == null) { ai.lastX = p.x; ai.lastY = p.y; }
  ai.movedWindow = (ai.movedWindow || 0) + Math.hypot(p.x - ai.lastX, p.y - ai.lastY);
  ai.lastX = p.x;
  ai.lastY = p.y;
  if (now - ai.stuckAt < 550) return;
  const moved = ai.movedWindow;
  ai.movedWindow = 0;
  ai.stuckAt = now;
  if (ai.mode === 'push' || ai.mode === 'nukeHold' || now < ai.waitUntil) {
    ai.stuckCount = 0;
    return;
  }
  if (moved < 4 && ai.path.length) {
    ai.stuckCount = (ai.stuckCount || 0) + 1;
    traceBot(room, { t: 'stuck', id: p.id, mode: ai.mode, at: now });
    if (ai.stuckCount >= 2) {
      ai.path.length = 0;
      ai.mode = 'idle';
      ai.stuckCount = 0;
      ai.thinkAt = now + 40;
    } else {
      ai.thinkAt = Math.min(ai.thinkAt, now + 30);
    }
  } else {
    ai.stuckCount = 0;
  }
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
      // Numa partida em que só há bots além deste jogador, sair da partida
      // não fecha a sala: o jogador volta ao lobby com os bots (mantém a vaga
      // e o posto de anfitrião). Para fechar a sala, sai de novo pelo lobby.
      if (room.phase !== 'lobby') {
        const onlyBotsLeft = [...room.players.values()].every((q) => q.id === p.id || q.isBot);
        if (onlyBotsLeft) {
          abortToLobby(room);
          return;
        }
      }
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

    case 'throw': {
      // v1.9: confirma o arremesso do Lançador na casa alvo (x, y). O servidor
      // valida/recua o alvo e só então inicia o voo e a recarga.
      const req = Number.isInteger(msg.req) && msg.req > 0 ? msg.req : null;
      if (room.phase !== 'playing' || !p.inRound || !p.alive) {
        send(p.ws, { t: 'throwDenied', req, code: 'NOT_PLAYING', msg: 'Não dá para lançar agora.' });
        return;
      }
      const res = confirmThrow(room, p, msg, now);
      if (res && res.ok) broadcastState(room, now);
      else send(p.ws, { t: 'throwDenied', req, code: (res && res.code) || 'NO_SPACE', msg: (res && res.msg) || 'Não foi possível lançar a bomba.' });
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
      // Mapa e tempo limite só podem ser trocados no lobby (valem para a
      // próxima partida); durante a partida ficam travados no que começou.
      if (room.phase === 'lobby') {
        // No Render real o mapa bloqueado nunca entra (nem por pedido manual).
        if (raw.mapId !== undefined) next.mapId = allowedMapId(raw.mapId);
        if (raw.timeLimitSec !== undefined) next.timeLimitSec = RULES.cleanTimeLimitSec(raw.timeLimitSec);
        if (raw.difficulty !== undefined) next.difficulty = RULES.cleanDifficulty(raw.difficulty);
      }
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
  createRoundEvents: arenaEvents.createRoundEvents,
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
  getFuseMs: () => FUSE_MS,
  setFuseMs: (v) => { FUSE_MS = v; },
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

