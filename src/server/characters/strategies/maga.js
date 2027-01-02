'use strict';

// Estratégia de bot da Maga: Salto Arcano para escapar de cerco, buscar
// power-ups atravessando obstáculos e sair de bolsões.
const { COLS, ROWS, T_EMPTY } = require('../../config.js');
const { CHARS } = require('../../characters.js');
const { dirDelta } = require('../../util.js');
const { BOT_ECON_MAGA, BOT_ARENA_AVOID_MS, botPerfect, botPrecisionOf } = require('../../bots/traits.js');
const { botDeadline, botFleeReplanMs } = require('../../bots/ai.js');
const { arenaCoreReach, arenaDangerMap, botBlindRadius, botNearestPowerupCell, botOpenNeighbors, botSeesCell } = require('../../bots/danger.js');
const { solidBombAt } = require('../../bombs.js');
const { botUseAbility } = require('../../bots/nuke.js');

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
      if (room.map[y][x] === T_EMPTY && !solidBombAt(room, x, y)) { tx = x; ty = y; ti = i; }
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

// Encurralada / sem fuga a pé: Salto Arcano para o pouso mais seguro.
function onTrapped(room, p, now, danger, lv, flee) {
  if (flee.safe && flee.cells.length) return false;
  if (now < (p.abilityReadyAt || 0)) return false;
  const ai = p.ai;
  const bb = botBlinkBest(room, p, now, danger, null);
  if (bb.best) {
    let dir = bb.best.dir;
    if (!botPerfect(lv) && Math.random() > botPrecisionOf(lv) && bb.anySafe && bb.anySafe.dir !== dir) dir = bb.anySafe.dir;
    const res = botUseAbility(room, p, dir, now, { why: 'encurralada' });
    if (res && res.ok) {
      ai.path.length = 0;
      ai.mode = 'idle';
      ai.fleeing = false;
      ai.waitUntil = 0;
      ai.thinkAt = botPerfect(lv) ? now : now + 70 + lv.abilityDelay;
      return true;
    }
  }
  return false;
}

// Atravessar parede/tijolo rumo a power-up ou sair de cerco.
function onRoam(room, p, now, nav, danger, lv) {
  if (now < (p.abilityReadyAt || 0)) return false;
  const ai = p.ai;
  // Na escuridão da nevasca (Laboratório) só enxerga power-ups dentro de 2 casas.
  const blind = botBlindRadius(room, p, now);
  const visiblePu = blind > 0 ? room.powerups.filter((u) => botSeesCell(p, u.x, u.y, blind)) : room.powerups;
  const navGoalPu = nav && visiblePu.some((u) => u.x === nav.goal.x && u.y === nav.goal.y);
  // Economia da habilidade: com adversário por perto, guarda o Salto para
  // escapar de cerco em vez de gastá-lo correndo atrás de power-up.
  if (BOT_ECON_MAGA) {
    let enemyNear = false;
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
      if (Math.abs(q.cx - p.cx) + Math.abs(q.cy - p.cy) <= 2) { enemyNear = true; break; }
    }
    if (enemyNear) return false;
  }
  const perfect = botPerfect(lv);
  const afterBlink = perfect ? now : now + 70 + lv.abilityDelay;
  if (visiblePu.length && (!nav || !navGoalPu)) {
    const target = botNearestPowerupCell(room, p, danger, now);
    // Gênio perfeito sempre aproveita o Salto para um power-up vantajoso.
    if (target && (perfect || Math.random() < 0.35 + 0.5 * botPrecisionOf(lv))) {
      const bb = botBlinkBest(room, p, now, danger, target);
      if (bb.best) {
        if (BOT_ECON_MAGA) {
          // não pousa colado num adversário só para pegar power-up
          let risky = false;
          for (const q of room.players.values()) {
            if (q === p || !q.inRound || !q.alive) continue;
            if (Math.abs(q.cx - bb.best.tx) + Math.abs(q.cy - bb.best.ty) <= 2) { risky = true; break; }
          }
          if (risky) return false;
        }
        const res = botUseAbility(room, p, bb.best.dir, now, { why: 'powerup', tx: bb.best.tx, ty: bb.best.ty });
        if (res && res.ok) {
          ai.path.length = 0; ai.mode = 'idle';
          ai.thinkAt = afterBlink;
          return true;
        }
      }
    }
  } else if (!nav && (perfect || Math.random() < 0.3 + 0.5 * botPrecisionOf(lv))) {
    const bb = botBlinkBest(room, p, now, danger, null);
    if (bb.best && bb.best.safe && bb.best.ti >= 2) {
      const res = botUseAbility(room, p, bb.best.dir, now, { why: 'cerco', tx: bb.best.tx, ty: bb.best.ty });
      if (res && res.ok) {
        ai.path.length = 0; ai.mode = 'idle';
        ai.thinkAt = afterBlink;
        return true;
      }
    }
  }
  return false;
}

module.exports = {
  id: 'maga',
  blinkBest: botBlinkBest,
  onTrapped,
  onRoam,
};
