'use strict';

const { COLS, MAP_H, MAP_W, MAX_BOMBS, POWERUP_CHANCE, POWERUP_KINDS, ROWS, TILE, T_EMPTY, getFuseMs } = require('./config.js');
const { NUKE_TARGET_MAX_DIST, nukeRadiusFor } = require('./nuke.js');
const { seq } = require('./state.js');
const { isDefaultSlot, isSupercharged, traceBot, updateTemporaryBuffs } = require('./util.js');
const { rules: RULES, maps: MAP_REGISTRY } = require('../../shared');

let powerupKindSeq = 0;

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

// Bombas que têm caixa de colisão (bloqueiam o andar). v2: a NUKE não tem
// caixa de colisão — jogadores e bots podem passar por cima dela; ela continua
// em room.bombs para pavio, explosão, congelamento e plantio.
function solidBombAt(room, x, y) {
  for (const b of room.bombs) {
    if (b.heldBy || b.flying) continue;
    if (b.kind === 'nuke') continue;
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
  const id = ++seq.bomb;
  const cenX = kind === 'nuke' && Number.isFinite(ex) ? ex : (x + 0.5) * TILE;
  const cenY = kind === 'nuke' && Number.isFinite(ey) ? ey : (y + 0.5) * TILE;
  // v1.8: bomba comum plantada por Robô Supercharged tem pavio reduzido
  // (−30%·p); o Nuke não é afetado e bombas já plantadas mantêm o seu.
  let fuseMs = getFuseMs();
  if (kind !== 'nuke' && (p.char || 'robo') === 'robo' && isSupercharged(p, now)) {
    fuseMs = getFuseMs() * (1 - RULES.BOLT_CD_REDUCTION * (p.superchargedPotency || 0));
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

module.exports = {
  powerupKindSeq,
  bombAt,
  solidBombAt,
  nearestCell,
  spawnBomb,
  placeBomb,
  nukeTargetCell,
  placeNuke,
  rollPowerup,
  destroyBrick,
};
