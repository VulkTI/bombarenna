'use strict';

const { COLS, MOVE_ALLOW_MS, ROWS, TILE, T_EMPTY, getFuseMs } = require('./config.js');
const { CHARS, cleanChar } = require('./characters.js');
const { dirDelta, isSupercharged, key, speedPxPerMs, traceBot, updateTemporaryBuffs } = require('./util.js');
const { collectPowerup, stopPlayer } = require('./movement.js');
const { bombAt, nearestCell } = require('./bombs.js');
const { rules: RULES, maps: MAP_REGISTRY } = require('../../shared');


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
  // normal de plantar (getFuseMs()). Não dá para plantar nada enquanto não zera.
  // A bomba padrão do próprio arremessador continua no slot normal
  // (`activeDefault`) até explodir; a de outro dono (ou extra) não mexe no
  // slot, só no CD de plantar. Se outro Lançador re-arremessar a bomba, o CD
  // de plantar do arremessador anterior é liberado.
  const prevThrownBy = bomb.thrownBy || 0;
  if (prevThrownBy && prevThrownBy !== p.id) {
    const prev = room.players.get(prevThrownBy);
    if (prev) prev.plantLockUntil = 0;
  }
  const FUSE_MS = getFuseMs();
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
    // andar no pouso e só zera em `plantLockUntil` (pouso + getFuseMs()).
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

// Dependências injetadas nos handlers por personagem
// (src/server/characters/abilities/<id>.js). Mantém os handlers isolados, sem
// precisarem importar este módulo (evita ciclos com o registro de personagens).
const abilityApi = {
  dropHeldBomb,
  isThrowableBomb,
  nearestThrowableBomb,
  nearbyBomb,
  adjacentNuke,
  traceBot,
  stopPlayer,
  isSupercharged,
  dirDelta,
  bombAt,
  collectPowerup,
  speedPxPerMs,
  nearestCell,
  TILE,
  COLS,
  ROWS,
  T_EMPTY,
  MOVE_ALLOW_MS,
};

function useAbility(room, p, msg, now) {
  if (!p.alive || !p.inRound) return { ok: false, quiet: true };
  if (p.stunUntil && now < p.stunUntil) return { ok: false, code: 'STUNNED', msg: 'Atordoado pelo Shock — aguarde.' };
  updateTemporaryBuffs(room, p, now);
  const char = cleanChar(p.char);
  const cfg = CHARS[char];
  const dir = abilityDir(p, msg);
  // require tardio: quebra o ciclo abilities -> characters/index -> strategies -> bots -> abilities.
  const def = require('./characters/index.js').getCharacter(char);
  if (!def || typeof def.abilityHandler !== 'function') return { ok: false, quiet: true };
  return def.abilityHandler(abilityApi, { room, p, msg, now, dir, cfg });
}

module.exports = {
  abilityDir,
  nearbyBomb,
  adjacentNuke,
  isThrowableBomb,
  nearestThrowableBomb,
  dropHeldBomb,
  throwLineCells,
  resolveThrowTarget,
  confirmThrow,
  updateFlyingBombs,
  sweepLancadorState,
  useAbility,
};
