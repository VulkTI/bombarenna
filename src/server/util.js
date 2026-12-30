'use strict';

const { CODE_ALPHABET, NAME_MAX, STEP_BASE, STEP_FACTOR, TILE, allowedMapId } = require('./config.js');
const { rooms } = require('./state.js');
const { rules: RULES, maps: MAP_REGISTRY } = require('../../shared');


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

function sortedPlayers(room) {
  return [...room.players.values()].sort((a, b) => a.slot - b.slot);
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

// v1.5: a bomba padrão e o NUKE ocupam o mesmo slot (a padrão recarrega; o
// NUKE é consumido do estoque e devolve a bomba padrão em seguida).
function isDefaultSlot(kind) {
  return kind === 'default' || kind === 'nuke';
}

// Posição (centro, em px) de qualquer jogador: humanos e bots usam x/y contínuos.
function playerPos(p) {
  return { x: p.x, y: p.y };
}

module.exports = {
  traceBot,
  stepMsFor,
  speedMultFor,
  isSupercharged,
  isRobotBoltLocked,
  stepMsForPlayer,
  playerSpeedPxPerMs,
  speedPxPerMs,
  shuffle,
  cleanVisibility,
  makeSettings,
  dirDelta,
  isMoving,
  key,
  cleanName,
  cleanPid,
  newPid,
  makeCode,
  send,
  sortedPlayers,
  playerPos,
  updateTemporaryBuffs,
  isDefaultSlot,
};
