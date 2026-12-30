'use strict';

// Helpers da mecânica de congelamento de bombas (habilidade do Boneco de Neve
// e de qualquer personagem futuro com `ability.kind === 'freeze'`).

const { dirDelta, key } = require('../util.js');
const { bombAt, nearestCell } = require('../bombs.js');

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

module.exports = { nearbyBomb, adjacentNuke };
