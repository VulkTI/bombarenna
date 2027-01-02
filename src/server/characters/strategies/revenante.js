'use strict';

// Estratégia de bot do Revenante (v2 — tiro estratégico): o Tiro Desintegrador
// desintegra tijolos/bombas e atordoa personagens por 1 s. O bot:
//  - dá prioridade a personagens na linha de tiro, mira com a latência do
//    nível e só atira depois (se o alvo sair da linha, cancela a mira);
//  - sem ninguém na linha, procura uma casa alcançável e segura de onde
//    consiga mirar em linha reta no adversário mais próximo (posicionamento);
//  - guarda o tiro quando há adversário por perto em vez de gastá-lo em um
//    tijolo qualquer (mas atira no tijolo que abre a linha para um adversário);
//  - bombas comuns/congeladas na linha continuam sendo alvos valiosos (somem
//    sem explodir); a NUKE é imune e atravessada sem colisão, bombas extras
//    são imunes e não são alvejadas;
//  - em perigo, atira de imediato num adversário alinhado e próximo para
//    atordoá-lo enquanto foge.
const { COLS, ROWS, TILE, T_EMPTY, T_WALL, T_BRICK } = require('../../config.js');
const { CHARS } = require('../../characters.js');
const { dirDelta } = require('../../util.js');
const { bombAt } = require('../../bombs.js');
const { botPrecisionOf } = require('../../bots/traits.js');
const { botBlindRadius, botSeesCell, botNearestEnemy, botReachPath } = require('../../bots/danger.js');
const { botUseAbility } = require('../../bots/nuke.js');

const REV_SEEK_TTL_MS = 2600;    // tempo máximo se deslocando para abrir linha de tiro
const REV_SEEK_PATH_MAX = 5;     // no máximo 5 casas de deslocamento tático
const REV_SEEK_ENEMY_MAX = 9;    // só persegue alvo a até 9 casas (Manhattan)
const REV_DEFEND_RANGE = 5;      // em perigo, atordoa alvo alinhado a até 5 casas

// Procura um adversário vivo mais adiante no mesmo raio (mesma casa/linha),
// usado para pontuar o tijolo que, ao ser desintegrado, abre a linha de tiro.
function revEnemyBeyond(room, p, cx, cy, dir, fromStep, range, blind) {
  const [dx, dy] = dirDelta(dir);
  for (let i = fromStep; i <= range; i++) {
    const x = cx + dx * i, y = cy + dy * i;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
    if (blind > 0 && !botSeesCell(p, x, y, blind)) return false;
    const tile = room.map[y][x];
    if (tile === T_WALL) return false;
    if (tile === T_BRICK) continue; // vários tijolos na linha: o primeiro ainda abre caminho
    const bmid = bombAt(room, x, y);
    if (bmid && bmid.kind !== 'nuke') return false; // bomba na frente segura o tiro (NUKE é atravessada)
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      if (Math.floor(q.x / TILE) !== x || Math.floor(q.y / TILE) !== y) continue;
      if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
      return true;
    }
  }
  return false;
}

// O que o projétil disparado de (cx, cy) na direção `dir` atinge primeiro:
// personagem (prioridade máxima), bomba, tijolo (com bônus se houver um
// adversário atrás dele) ou nada (parede/borda/alcance).
function revScanFromCell(room, p, cx, cy, dir, range, blind) {
  const [dx, dy] = dirDelta(dir);
  for (let i = 1; i <= range; i++) {
    const x = cx + dx * i, y = cy + dy * i;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    if (blind > 0 && !botSeesCell(p, x, y, blind)) return null;
    const tile = room.map[y][x];
    if (tile === T_WALL) return null;
    if (tile === T_BRICK) {
      const opens = revEnemyBeyond(room, p, cx, cy, dir, i + 1, range, blind);
      return {
        kind: 'brick', dir, tx: x, ty: y, dist: i, opensOnChar: opens,
        score: (opens ? 95 : 30) - i,
      };
    }
    const bomb = bombAt(room, x, y);
    if (bomb) {
      // v2: só bomba comum/congelada é alvo; a NUKE é atravessada sem colisão
      // (segue a varredura) e a bomba extra é imune e para o tiro.
      if (bomb.kind === 'nuke') continue;
      if (bomb.kind === 'extra') return null;
      return { kind: 'bomb', dir, tx: x, ty: y, dist: i, score: 60 - i };
    }
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      if (Math.floor(q.x / TILE) !== x || Math.floor(q.y / TILE) !== y) continue;
      if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
      return { kind: 'char', dir, tx: x, ty: y, dist: i, score: 140 - i * 4, target: q.id };
    }
  }
  return null;
}

// Varre as 4 direções a partir da casa atual e devolve o melhor alvo de cada
// tipo (personagem, bomba, tijolo) e o melhor geral (maior pontuação).
function revScanAll(room, p, range, blind) {
  const px = Math.floor(p.x / TILE), py = Math.floor(p.y / TILE);
  const byDir = {};
  let best = null, bestChar = null, bestBomb = null, bestBrick = null;
  for (let dir = 1; dir <= 4; dir++) {
    const c = revScanFromCell(room, p, px, py, dir, range, blind);
    if (!c) continue;
    byDir[dir] = c;
    if (!best || c.score > best.score) best = c;
    if (c.kind === 'char' && (!bestChar || c.score > bestChar.score)) bestChar = c;
    if (c.kind === 'bomb' && (!bestBomb || c.score > bestBomb.score)) bestBomb = c;
    if (c.kind === 'brick' && (!bestBrick || c.score > bestBrick.score)) bestBrick = c;
  }
  return { byDir, best, bestChar, bestBomb, bestBrick };
}

// A casa (tx, ty) tem linha de tiro limpa no eixo até o adversário (ex, ey)?
function revLaneClear(room, p, tx, ty, ex, ey, range, blind) {
  const dx = ex - tx, dy = ey - ty;
  if (dx !== 0 && dy !== 0) return false;
  const dist = Math.abs(dx) + Math.abs(dy);
  if (dist < 1 || dist > range) return false;
  const sx = Math.sign(dx), sy = Math.sign(dy);
  for (let i = 1; i <= dist; i++) {
    const x = tx + sx * i, y = ty + sy * i;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
    if (blind > 0 && !botSeesCell(p, x, y, blind)) return false;
    if (i < dist) {
      const bmid = bombAt(room, x, y);
      if (room.map[y][x] !== T_EMPTY || (bmid && bmid.kind !== 'nuke')) return false;
    }
  }
  return true;
}

// Melhor casa alcançável (e segura, segundo o mapa de perigo) de onde o bot
// consiga atirar em linha reta no adversário `tgt`. Prefere pouco deslocamento
// e distância curta de tiro (menos tempo de voo para o alvo desviar).
function revFindLane(room, p, now, danger, tgt, range, blind) {
  const ex = tgt.cx, ey = tgt.cy;
  const cells = [];
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    for (let i = 1; i <= range; i++) {
      const tx = ex + dx * i, ty = ey + dy * i;
      if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) break;
      if (room.map[ty][tx] !== T_EMPTY || bombAt(room, tx, ty)) break;
      if (tx === p.cx && ty === p.cy) continue;
      const md = Math.abs(tx - p.cx) + Math.abs(ty - p.cy);
      if (md > REV_SEEK_PATH_MAX) continue;
      if (!revLaneClear(room, p, tx, ty, ex, ey, range, blind)) continue;
      cells.push({ x: tx, y: ty, dist: i, md });
    }
  }
  cells.sort((a, b) => (a.md * 2 + a.dist) - (b.md * 2 + b.dist));
  const limit = Math.min(cells.length, 8);
  for (let i = 0; i < limit; i++) {
    const c = cells[i];
    const path = botReachPath(room, p, danger, now, c.x, c.y);
    if (!path || !path.length || path.length > REV_SEEK_PATH_MAX) continue;
    return { x: c.x, y: c.y, path };
  }
  return null;
}

function revStartAim(p, now, lv, cand) {
  const ai = p.ai;
  ai.revAimDir = cand.dir;
  ai.revAimAt = now + (lv.abilityDelay || 0);
  ai.revSeek = null;
  ai.path.length = 0;
  ai.mode = 'aim';
  ai.goal = { x: cand.tx, y: cand.ty, kind: cand.kind };
  ai.waitUntil = 0;
  p.inputDir = 0;
  ai.thinkAt = ai.revAimAt;
}

function revResetAim(p) {
  const ai = p.ai;
  ai.revAimDir = 0;
  ai.revAimAt = 0;
  if (ai.mode === 'aim') {
    ai.mode = 'idle';
    ai.path.length = 0;
    ai.goal = null;
  }
}

function revFire(room, p, now, lv, cand, why) {
  let dir = cand.dir;
  // Imprecisão: com baixa precisão pode trocar a direção por outra (inclusive
  // uma sem alvo); todos os níveis acabam atirando.
  if (Math.random() > botPrecisionOf(lv)) dir = 1 + Math.floor(Math.random() * 4);
  return botUseAbility(room, p, dir, now, {
    why: why || 'tiro', target: cand.kind, tx: cand.tx, ty: cand.ty,
  });
}

// Em perigo (chamado antes de fugir): tiro defensivo imediato num adversário
// alinhado e próximo, para atordoá-lo por 1 s enquanto o bot escapa.
function revDefensiveShot(room, p, now, lv) {
  const ai = p.ai;
  if (p.stunUntil && now < p.stunUntil) return;
  if (now < (p.abilityReadyAt || 0)) return;
  const range = Math.min(CHARS.revenante.range, REV_DEFEND_RANGE);
  const blind = botBlindRadius(room, p, now);
  const px = Math.floor(p.x / TILE), py = Math.floor(p.y / TILE);
  let best = null;
  for (let dir = 1; dir <= 4; dir++) {
    const c = revScanFromCell(room, p, px, py, dir, range, blind);
    if (c && c.kind === 'char' && (!best || c.dist < best.dist)) best = c;
  }
  if (!best) return;
  ai.revAimDir = 0;
  ai.revAimAt = 0;
  ai.revSeek = null;
  if (ai.mode === 'aim' || ai.mode === 'revSeek') {
    ai.mode = 'idle';
    ai.path.length = 0;
    ai.goal = null;
  }
  revFire(room, p, now, lv, best, 'defensivo');
}

function onCalm(room, p, now, danger, lv) {
  const ai = p.ai;
  if (p.stunUntil && now < p.stunUntil) return false;
  if (now < (p.abilityReadyAt || 0)) {
    revResetAim(p);
    ai.revSeek = null;
    return false;
  }
  // Entrou em perigo/fuga desde a última mira: a mira antiga não vale mais.
  if (ai.mode !== 'aim' && ai.mode !== 'revSeek') {
    ai.revAimDir = 0;
    ai.revAimAt = 0;
    ai.revSeek = null;
  }
  const range = CHARS.revenante.range;
  const blind = botBlindRadius(room, p, now);
  const scan = revScanAll(room, p, range, blind);
  const enemyNear = botNearestEnemy(room, p, now);

  // 1) Mira em andamento: mantém a direção enquanto houver alvo nela; quando
  // o tempo de mira do nível termina, atira. Alvo personagem que saiu da linha
  // cancela a mira (nada de atirar no vazio).
  if (ai.revAimDir && ai.revAimAt > 0) {
    const cur = scan.byDir[ai.revAimDir];
    const aimedKind = ai.goal && ai.goal.kind;
    const lost = !cur || (aimedKind === 'char' && cur.kind !== 'char');
    if (!lost) {
      if (now < ai.revAimAt) { ai.thinkAt = ai.revAimAt; return true; }
      const res = revFire(room, p, now, lv, cur, 'tiro');
      ai.revAimDir = 0;
      ai.revAimAt = 0;
      ai.goal = null;
      if (ai.mode === 'aim') { ai.mode = 'idle'; ai.path.length = 0; }
      ai.thinkAt = now + 60;
      return !!res; // reservado para diagnóstico; o turno termina de qualquer forma
    }
    revResetAim(p);
  }

  // 2) Personagem na linha de tiro: alvo prioritário — para, mira e atira.
  if (scan.bestChar) {
    revStartAim(p, now, lv, scan.bestChar);
    return true;
  }

  // 3) Sem personagem na linha: procura uma casa com linha limpa no
  // adversário mais próximo e se desloca até ela (poucas casas, só em local
  // seguro segundo o mapa de perigo).
  if (enemyNear) {
    const md = Math.abs(enemyNear.cx - p.cx) + Math.abs(enemyNear.cy - p.cy);
    const seek = ai.revSeek;
    const valid = !!(seek && now - seek.at < REV_SEEK_TTL_MS && seek.targetId === enemyNear.id &&
      md <= REV_SEEK_ENEMY_MAX &&
      !(p.cx === seek.tx && p.cy === seek.ty) &&
      revLaneClear(room, p, seek.tx, seek.ty, enemyNear.cx, enemyNear.cy, range, blind));
    if (valid && ai.mode === 'revSeek' && ai.path.length) {
      // destino ainda vale: segue o caminho até a casa de tiro
      ai.thinkAt = now + 110;
      return true;
    }
    if (md <= REV_SEEK_ENEMY_MAX) {
      const lane = revFindLane(room, p, now, danger, enemyNear, range, blind);
      if (lane) {
        ai.path = lane.path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
        ai.mode = 'revSeek';
        ai.goal = { x: lane.x, y: lane.y, kind: 'line' };
        ai.revSeek = { tx: lane.x, ty: lane.y, at: now, targetId: enemyNear.id };
        ai.waitUntil = 0;
        ai.thinkAt = now + 110;
        return true;
      }
    }
    ai.revSeek = null;
    if (ai.mode === 'revSeek') { ai.mode = 'idle'; ai.path.length = 0; ai.goal = null; }
  } else if (ai.mode === 'revSeek' || ai.revSeek) {
    ai.revSeek = null;
    ai.mode = 'idle'; ai.path.length = 0; ai.goal = null;
  }

  // 4) Sem alvo personagem: bomba na linha é sempre um bom alvo (some sem
  // explodir); tijolo só quando não há adversário por perto ou quando abre a
  // linha de tiro para alguém atrás dele.
  if (scan.bestBomb) {
    revStartAim(p, now, lv, scan.bestBomb);
    return true;
  }
  if (scan.bestBrick && (scan.bestBrick.opensOnChar || !enemyNear)) {
    revStartAim(p, now, lv, scan.bestBrick);
    return true;
  }
  return false;
}

module.exports = {
  id: 'revenante',
  considerReactive: revDefensiveShot,
  onCalm,
};
