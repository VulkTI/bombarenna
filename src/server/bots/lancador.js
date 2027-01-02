'use strict';

const { COLS, ROWS, TILE, T_BRICK, T_WALL } = require('../config.js');
const { dirDelta, traceBot } = require('../util.js');
const { BOT_PREDICT_MS, botPerfect, botPrecisionOf } = require('./traits.js');
const { boxCells, dirFromVec } = require('../movement.js');
const { nearestCell } = require('../bombs.js');
const {
  confirmThrow, isThrowableBomb, resolveThrowTarget, isThrowCharacter, throwConfigFor,
} = require('../abilities.js');
const { botFleeReplanMs, botLv } = require('./ai.js');
const { botPlanFlee, botPredictPos, dangerAtBox, dangerMap } = require('./danger.js');
const { botUseAbility } = require('./nuke.js');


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
function botLancadorBestTarget(room, p, px, py, bombRange, enemies, now) {
  const cfg = throwConfigFor(p && p.char);
  const range = cfg.range;
  const flightSpeed = Math.max(0.05, Number(cfg.flightSpeed) || 0.25);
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
          if (botLancadorBlastHitsBox(blast, q.x, q.y)) { hit += 1; continue; }
          // Previsão: alvo andando para dentro do raio no instante do impacto.
          if (BOT_PREDICT_MS && now != null) {
            const distPx = Math.hypot((target.x - px) * TILE, (target.y - py) * TILE);
            const ms = 220 + distPx / flightSpeed;
            const pred = botPredictPos(room, q, now, ms, null);
            if ((pred.cx !== q.cx || pred.cy !== q.cy) && botLancadorBlastHitsBox(blast, pred.x, pred.y)) hit += 1;
          }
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
  if (!isThrowCharacter(p.char)) return null;
  if (p.aimBombId) return null;
  if (now < (p.abilityReadyAt || 0)) return null;
  const P = botPrecisionOf(lv);
  const perfect = botPerfect(lv);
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
    const tg = botLancadorBestTarget(room, p, px, py, b.range || 1, enemies, now);
    if (tg && (!best || tg.score > best.score)) {
      best = { bombId: b.id, tx: tg.tx, ty: tg.ty, dir: tg.dir, score: tg.score, why: 'lancar' };
    }
  }
  if (!best) return null;
  // Gênio perfeito: sempre executa o melhor arremesso e confirma sem atraso.
  if (!perfect && Math.random() > 0.45 + 0.55 * P) return null;
  best.delay = perfect ? 0 : Math.round(110 + (1 - P) * 260);
  return best;
}
// Vale plantar uma bomba só para pegá-la e arremessá-la? (tem alvo que atinge
// um adversário sem cobrir o bot, contando o alcance da bomba do próprio bot).
function botLancadorThrowWorthPlanting(room, p, now, lv) {
  if (!isThrowCharacter(p.char) || p.aimBombId) return false;
  if (now < (p.abilityReadyAt || 0)) return false;
  const [px, py] = nearestCell(p);
  const enemies = [];
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    enemies.push(q);
  }
  if (!enemies.length) return false;
  if (!botLancadorBestTarget(room, p, px, py, p.range || 1, enemies, now)) return false;
  if (botPerfect(lv)) return true;
  const P = botPrecisionOf(lv);
  return Math.random() <= 0.45 + 0.55 * P;
}
// Inicia a mira do Lançador bot (pega a bomba e agenda a confirmação). Usado
// tanto fora de perigo quanto em perigo (ex.: acabou de plantar a própria
// bomba para arremessar antes que ela exploda).
function botLancadorStartThrow(room, p, now, danger, lv) {
  const ai = p.ai;
  if (!isThrowCharacter(p.char) || p.aimBombId) return false;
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
  ai.thinkAt = botPerfect(lv) ? now : now + Math.max(60, plan.delay + 40);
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
    ai.thinkAt = now + botFleeReplanMs(botLv(p));
    return;
  }
  botUseAbility(room, p, p.dir || 2, now, { why: 'cancelar-sem-alvo', bombId: bomb.id });
  ai.throwAim = null;
  ai.mode = 'idle';
  ai.thinkAt = botPerfect(botLv(p)) ? now : now + 120;
}

module.exports = {
  botLancadorBlastCells,
  botLancadorBlastHitsBox,
  botLancadorBestTarget,
  botLancadorThrowPlan,
  botLancadorThrowWorthPlanting,
  botLancadorStartThrow,
  botUpdateThrowAim,
};
