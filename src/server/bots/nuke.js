'use strict';

const { COLS, ROWS, SHRINK_BOUNDS, TILE, T_BRICK, getFuseMs } = require('../config.js');
const { NUKE_HOLD_MS, nukeBlastCellsAt, nukeRadiusFor } = require('../nuke.js');
const { cleanChar } = require('../characters.js');
const { traceBot } = require('../util.js');
const { BOT_NUKE_OFFSETS, botPerfect, botPrecisionOf } = require('./traits.js');
const { boxCells, dirFromVec } = require('../movement.js');
const { placeNuke } = require('../bombs.js');
const { useAbility } = require('../abilities.js');
const { botFleeReplanMs, botLv, botNukeCooldownMs } = require('./ai.js');
const { botBlindRadius, botFleePath, botPlanFlee, botReachableCells, botSeesCell, dangerAtBox, dangerMap } = require('./danger.js');


// Avalia um ponto de lançamento do NUKE (centro exato ex, ey em px): inimigos
// atingidos (peso alto), tijolos que abre, power-ups queimados (evita), se
// cobre o próprio bot e o bônus de fechamento da arena (região central).
function botNukeEval(room, p, now, ex, ey, radius) {
  const cells = nukeBlastCellsAt(ex, ey, radius, room.map);
  const set = new Set();
  for (const [x, y] of cells) set.add(y * COLS + x);
  // Nevasca do Laboratório: na escuridão o bot só mira inimigos/power-ups
  // dentro do campo de visão de 2 casas (não enxerga o resto da arena).
  const blind = botBlindRadius(room, p, now);
  let enemies = 0;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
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
  for (const u of room.powerups) {
    if (blind > 0 && !botSeesCell(p, u.x, u.y, blind)) continue;
    if (set.has(u.y * COLS + u.x)) lost++;
  }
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

// Escolhe onde lançar o NUKE: testa o ponto exato atual e pontos fracionários
// (0,3/0,5/0,7) das casas alcançáveis a pé, com o raio efetivo (2,0–2,75).
// Rejeita se não houver fuga a pé depois da explosão (evita autodano) ou se a
// pontuação não paga o custo. A paciência do nível vai baixando o limiar com o
// tempo — o bot não guarda o NUKE para sempre.
function botChooseNuke(room, p, now, danger, lv) {
  const radius = nukeRadiusFor(p);
  const blind = botBlindRadius(room, p, now);
  let anyEnemy = false;
  for (const q of room.players.values()) {
    if (q !== p && q.inRound && q.alive && (blind <= 0 || botSeesCell(p, q.cx, q.cy, blind))) { anyEnemy = true; break; }
  }
  if (!anyEnemy) return null;
  if (!p.ai.nukeArmedAt) p.ai.nukeArmedAt = now;
  const waited = now - p.ai.nukeArmedAt;
  const patience = lv.nukePatienceMs;
  // Gênio perfeito não baixa o próprio critério por impaciência: só lança
  // quando o melhor ponto realmente paga o limiar ótimo.
  const relax = botPerfect(lv) ? 0 : Math.max(0, Math.min(1, (waited - patience * 0.5) / patience));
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
  const ghost = { x: best.cx, y: best.cy, ex, ey, range: radius, explodeAt: now + getFuseMs(), kind: 'nuke' };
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

function botFaceDir(room, p, now) {
  let best = null;
  let bd = Infinity;
  const blind = now != null ? botBlindRadius(room, p, now) : 0;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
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
  ai.nukeHold = { startedAt: now, ex, ey, dir: botFaceDir(room, p, now) };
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
  const perfect = botPerfect(botLv(p));
  p.ai.nukeHold = null;
  p.ai.mode = 'idle';
  p.ai.nukeEvalAt = perfect ? now : now + 450;
  p.ai.thinkAt = Math.min(p.ai.thinkAt, perfect ? now : now + 50);
}

function botUpdateNukeHold(room, p, now) {
  const ai = p.ai;
  const lv = botLv(p);
  const perfect = botPerfect(lv);
  const h = ai.nukeHold;
  const held = now - h.startedAt;
  // fogo chegando no ponto antes de completar a carga: aborta e foge.
  // Gênio perfeito antecipa: se o fogo chega antes de a carga terminar (com
  // folga para sair), nem espera o último instante.
  const danger = dangerMap(room, null, now, p);
  const hitAt = dangerAtBox(danger, p.x, p.y);
  const fireLimit = perfect ? Math.max(80, NUKE_HOLD_MS - held + 80) : 80;
  if (hitAt <= now + fireLimit) {
    botAbortNuke(room, p, now, 'fogo');
    return;
  }
  // baixa precisão: às vezes se atrapalha e solta cedo (não gasta a carga)
  if (!perfect && held < NUKE_HOLD_MS - 55 && Math.random() < (1 - botPrecisionOf(lv)) * 0.012) {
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
    p.ai.nukeEvalAt = perfect ? now : now + 500;
    p.ai.thinkAt = Math.min(p.ai.thinkAt, perfect ? now : now + 150);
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
  ai.nukeEvalAt = perfect ? now : now + 800;
  ai.bombCooldown = Math.max(ai.bombCooldown, botNukeCooldownMs(lv, now));
  // foge na hora com o mapa de perigo real (o próprio NUKE recém-plantado entra)
  const after = dangerMap(room, null, now, p);
  botPlanFlee(room, p, now, after, true);
  ai.thinkAt = now + botFleeReplanMs(lv);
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

module.exports = {
  botNukeEval,
  botChooseNuke,
  botFaceDir,
  botStartNukeHold,
  botAbortNuke,
  botUpdateNukeHold,
  botUseAbility,
};
