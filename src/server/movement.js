'use strict';

const { COLS, HALF, MAP_H, MAP_W, MAX_EXTRAS, MAX_NUKE_STACKS, MAX_RANGE, MAX_SPEED, MOVE_ALLOW_MS, RANGE_BUFF_MS, ROWS, SPEED_BUFF_MS, TILE, T_EMPTY } = require('./config.js');
const { CHARS, cleanChar } = require('./characters.js');
const { dirDelta, isMoving, isSupercharged, key, playerPos, playerSpeedPxPerMs, stepMsForPlayer, traceBot, updateTemporaryBuffs } = require('./util.js');
const { gustSpeedAt } = require('./arena-bridge.js');
const { bombAt } = require('./bombs.js');
const { broadcastState } = require('./snapshot.js');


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

module.exports = {
  canPlantBomb,
  canWalk,
  stopPlayer,
  tryStartMove,
  collectPowerup,
  boxCells,
  bombsOverlapping,
  bombEscapeAllowed,
  canOccupy,
  boxHitsSet,
  refillMoveTokens,
  boxInActiveFlames,
  dirFromVec,
  sweepContinuous,
  commitContinuous,
  applyClientMove,
  movementDir,
  updateMovement,
  CORNER_SIDE_EPS,
  FROZEN_TOUCH_EPS,
  frozenPushTargetFree,
  frozenBombAhead,
  tryPushFrozenBomb,
};
