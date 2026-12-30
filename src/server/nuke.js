'use strict';

const { COLS, MAX_RANGE_STACKS, ROWS, TILE, T_WALL } = require('./config.js');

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
// Cobertura do NUKE centralizado no meio de uma casa (raio base 2 = 13 casas).
// Usada no /healthz e como referência de compatibilidade com o formato antigo.
const NUKE_BLAST_CENTERED = nukeBlastCellsAt(Math.floor(COLS / 2) * TILE + TILE / 2, Math.floor(ROWS / 2) * TILE + TILE / 2, NUKE_RADIUS);

module.exports = {
  NUKE_RADIUS,
  NUKE_RADIUS_STEP,
  NUKE_RADIUS_MAX,
  NUKE_HOLD_MS,
  NUKE_TARGET_MAX_DIST,
  NUKE_BLAST_CACHE,
  NUKE_BLAST_CACHE_MAX,
  nukeBlastCellsAt,
  nukeRadiusFor,
  bombCenter,
  NUKE_BLAST_CENTERED,
};
