'use strict';

const { MAX_BOMBS, TILE } = require('../config.js');
const { NUKE_HOLD_MS } = require('../nuke.js');
const { cleanChar } = require('../characters.js');
const { dirDelta, isSupercharged, traceBot } = require('../util.js');
const { BOT_ARENA_AVOID_MS, botPrecisionOf } = require('./traits.js');
const { canPlantBomb, commitContinuous, dirFromVec, sweepContinuous } = require('../movement.js');
const { bombAt, placeBomb } = require('../bombs.js');
const { botDeadline, botLv, botReactionMs, botSpeedPxPerMs, refillBotTokens } = require('./ai.js');
const { arenaDangerMap, botArenaBreakout, botArenaQuiet, botBoltSeekTarget, botEscapeInfo, botFleePath, botHuntPath, botNavigatePath, botNearestEnemy, botNearestPowerupCell, botPlanFlee, botReachPath, botWanderPath, botWantsBomb, dangerAtBox, dangerMap } = require('./danger.js');
const { botBlinkBest, botChooseNuke, botRoboConsider, botRoboRiskyPlant, botStartNukeHold, botUpdateNukeHold, botUseAbility } = require('./nuke.js');
const { botNeveBump, botNeveEscapePush, botNeveFreeze, botNeveRunPlan } = require('./neve.js');
const { botLancadorStartThrow, botLancadorThrowWorthPlanting, botUpdateThrowAim } = require('./lancador.js');


function botThink(room, p, now) {
  const ai = p.ai;
  const lv = botLv(p);
  if (p.stunUntil && now < p.stunUntil) { p.inputDir = 0; return; }
  if (p.aimBombId) { p.inputDir = 0; return; }
  if (ai.nukeHold) return;
  // já está indo para um ponto de lançamento: mantém o trajeto até a avaliação
  if (ai.mode === 'nukeGo' && ai.path.length && now < ai.nukeEvalAt) {
    ai.thinkAt = Math.min(ai.nukeEvalAt, now + 100);
    return;
  }
  const danger = dangerMap(room, null, now, p);
  const arenaDanger = arenaDangerMap(room, p, now);
  const deadline = botDeadline(now);
  const char = cleanChar(p.char);
  let inDanger = dangerAtBox(danger, p.x, p.y) < deadline;
  // Zona de fuga da arena: casa atual (ou encostada na caixa) que vira parede
  // nos próximos BOT_ARENA_AVOID_MS (próximo anel do fechamento ou evento especial
  // marcado). O bot sai com antecedência — atravessar o corredor do anel pode
  // exigir contornar tijolos, e o fechamento mata pela caixa (HALF = 13 px).
  const arenaThreat = dangerAtBox(arenaDanger, p.x, p.y) < now + BOT_ARENA_AVOID_MS;
  // Boneco de Neve com plano de abate forçado (B) já validado e congelado: o
  // executor assume o movimento (leva à casa de apoio e empurra até F). A bomba
  // do plano não conta como ameaça enquanto o timing fecha; qualquer outra
  // bomba/chama/anel que atrapalhe invalida o plano e devolve false, e o fluxo
  // normal (fuga) segue.
  if (char === 'neve' && ai.nevePlan) {
    if (botNeveRunPlan(room, p, now, danger, lv)) return;
    inDanger = dangerAtBox(danger, p.x, p.y) < deadline;
  }
  // Boneco de Neve empurrando uma bomba congelada para abrir a fuga: o
  // executor reavalia a cada decisão e para sozinho quando já há fuga a pé.
  if (char === 'neve' && ai.neveEscape) {
    if (botNeveEscapePush(room, p, now, lv)) return;
    inDanger = dangerAtBox(danger, p.x, p.y) < deadline;
  }

  if (inDanger || arenaThreat) {
    // ---- v1.9: Lançador em perigo — arremessar a bomba para longe (ex.: a
    // própria bomba recém-plantada) em vez de só fugir e deixá-la explodir.
    if (char === 'lancador' && botLancadorStartThrow(room, p, now, danger, lv)) return;
    // ---- Fuga ----
    if (inDanger && char === 'neve') {
      // A) salva-vidas: só congela se a bomba bloqueia a fuga e congelá-la cria
      // uma rota segura dentro do novo prazo; depois foge pelo mapa atualizado.
      // Se A não se aplica, B) abate forçado pode gravar um plano validado
      // (que já inclui a fuga depois do último empurrão): executa o plano.
      if (botNeveFreeze(room, p, now, danger, lv, true)) {
        if (ai.nevePlan && botNeveRunPlan(room, p, now, danger, lv)) return;
        if (botNeveEscapePush(room, p, now, lv)) return;
        botPlanFlee(room, p, now, dangerMap(room, null, now, p), false);
        ai.thinkAt = now + 90;
        return;
      }
    }
    // Armadilha: bomba congelada bloqueando a única rota de fuga → empurra.
    if (char === 'neve' && botNeveEscapePush(room, p, now, lv)) return;
    const flee = botFleePath(room, p, now, danger);
    // Sem rota segura a pé e com o anel como única ameaça (ex.: bolsão atrás de
    // tijolos no canto do spawn, comum em rodadas de 1:00): abre caminho com
    // uma bomba no tijolo em vez de ficar preso até ser esmagado.
    if (arenaThreat && !inDanger && !flee.safe) {
      const broke = botArenaBreakout(room, p, now, arenaDanger);
      if (broke) {
        // 1 = só andando até o ponto de plantio (mantém ai.path); 2 = plantou.
        if (broke === 2) botPlanFlee(room, p, now, dangerMap(room, null, now, p), true);
        ai.thinkAt = now + Math.max(60, lv.fleeReplanMs || 110);
        return;
      }
    }
    if (inDanger && char === 'maga' && (!flee.safe || !flee.cells.length) && now >= (p.abilityReadyAt || 0)) {
      // encurralada / sem fuga a pé: Salto Arcano para o pouso mais seguro
      const bb = botBlinkBest(room, p, now, danger, null);
      if (bb.best) {
        let dir = bb.best.dir;
        if (Math.random() > botPrecisionOf(lv) && bb.anySafe && bb.anySafe.dir !== dir) dir = bb.anySafe.dir;
        const res = botUseAbility(room, p, dir, now, { why: 'encurralada' });
        if (res && res.ok) {
          ai.path.length = 0;
          ai.mode = 'idle';
          ai.fleeing = false;
          ai.waitUntil = 0;
          ai.thinkAt = now + 70 + lv.abilityDelay;
          return;
        }
      }
    }
    botRoboConsider(room, p, now, lv, inDanger && (!flee.safe || !flee.cells.length));
    botPlanFlee(room, p, now, danger, false);
    ai.thinkAt = now + Math.max(60, lv.fleeReplanMs || 110);
    return;
  }

  // fora de perigo: limpa os estados de fuga
  ai.fleeing = false;
  ai.slipped = false;
  if (ai.mode === 'flee') { ai.mode = 'idle'; ai.path.length = 0; }

  // ---- v1.8: Robô busca o alvo do raio pendente (modo "buscar raio") ----
  if (char === 'robo' && !p.ai.boltSeek) {
    const seek = botBoltSeekTarget(room, p, now, danger);
    if (seek) {
      ai.path = (seek.path && seek.path.length)
        ? seek.path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }))
        : [{ x: (seek.x + 0.5) * TILE, y: (seek.y + 0.5) * TILE }];
      ai.boltSeek = { x: seek.x, y: seek.y, at: seek.at, potency: seek.potency };
      ai.mode = 'boltSeek';
      ai.fleeing = false;
      ai.waitUntil = 0;
      ai.thinkAt = now + 120;
      traceBot(room, { t: 'boltSeek', id: p.id, x: seek.x, y: seek.y, at: seek.at, now });
      return;
    }
  }

  // ---- v1.8: Robô Supercharged — agressivo (escudo sem economizar) ----
  const superRobo = char === 'robo' && isSupercharged(p, now);
  if (superRobo) botRoboConsider(room, p, now, lv, false);

  // ---- Boneco de Neve: B) abate forçado · C) bloqueio tático · D) guardar ----
  if (char === 'neve') {
    if (botNeveFreeze(room, p, now, danger, lv, false)) {
      if (ai.nevePlan && botNeveRunPlan(room, p, now, danger, lv)) return;
      ai.thinkAt = now + 110;
      return;
    }
  }

  // ---- v1.9: Lançador — pegar bomba comum próxima, mirar e confirmar ----
  if (char === 'lancador' && botLancadorStartThrow(room, p, now, danger, lv)) return;

  // ---- NUKE: avaliar lançamento / reposicionar para um pixel melhor ----
  if (!botArenaQuiet(room, p, now) && (p.nuke || 0) > 0 && (p.activeDefault || 0) < 1 && p.activeBombs < MAX_BOMBS &&
      (now >= ai.nukeEvalAt || ai.mode === 'nukeGo')) {
    const pick = botChooseNuke(room, p, now, danger, lv);
    ai.nukeEvalAt = now + 140 + (1 - botPrecisionOf(lv)) * 160;
    if (pick) {
      if (pick.here) {
        // local apertado demais? o Robô pode erguer o escudo antes de começar
        botRoboRiskyPlant(room, p, now, lv, botEscapeInfo(room, p, now, true));
        botStartNukeHold(room, p, now, p.x, p.y);
        ai.thinkAt = now + NUKE_HOLD_MS + 120;
        return;
      }
      if (Math.random() < 0.82 + 0.18 * botPrecisionOf(lv)) {
        const toCell = botReachPath(room, p, danger, now, pick.cx, pick.cy);
        if (toCell) {
          ai.path = toCell.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
          ai.path.push({ x: pick.ex, y: pick.ey });
          ai.mode = 'nukeGo';
          ai.nukeGo = { ex: pick.ex, ey: pick.ey, cx: pick.cx, cy: pick.cy, at: now };
          ai.thinkAt = now + 170;
          traceBot(room, {
            t: 'nukeMove', id: p.id, ex: pick.ex, ey: pick.ey, cx: pick.cx, cy: pick.cy, cells: pick.cells,
            enemies: pick.enemies, bricks: pick.bricks, score: Math.round(pick.score * 10) / 10, at: now,
          });
          return;
        }
      }
    } else {
      ai.nukeGo = null;
      if (ai.mode === 'nukeGo') { ai.mode = 'idle'; ai.path.length = 0; }
    }
  }
  if ((p.nuke || 0) <= 0 || (p.activeDefault || 0) >= 1) ai.nukeArmedAt = 0;

  // ---- Bomba comum ----
  // v1.9: Lançador pode plantar já pensando em arremessar (alvo que atinge um
  // adversário a até 5 casas + alcance da bomba).
  const lancadorThrowPlant = char === 'lancador' && canPlantBomb(p, now) &&
    botLancadorThrowWorthPlanting(room, p, now, lv);
  if (
    !botArenaQuiet(room, p, now) &&
    now >= ai.bombCooldown &&
    canPlantBomb(p, now) && p.activeBombs < MAX_BOMBS &&
    (botWantsBomb(room, p, now) || lancadorThrowPlant) &&
    (superRobo || lancadorThrowPlant || Math.random() < lv.bombChance)
  ) {
    const info = botEscapeInfo(room, p, now, false);
    if (info.ok) {
      botRoboRiskyPlant(room, p, now, lv, info);
      if (placeBomb(room, p, now, null)) {
        ai.bombCooldown = superRobo
          ? now + 150 + Math.round((1 - botPrecisionOf(lv)) * 500)
          : now + lv.cdMin + Math.random() * (lv.cdMax - lv.cdMin);
        if (lancadorThrowPlant) {
          // Fica na casa e reavalia em seguida: o próximo think pega a bomba
          // para arremessar (ou foge, se o plano não valer mais).
          ai.path.length = 0;
          ai.mode = 'idle';
          ai.waitUntil = 0;
          ai.thinkAt = now + 40;
          traceBot(room, { t: 'lancadorPlant', id: p.id, at: now });
          return;
        }
        const after = dangerMap(room, null, now, p);
        botPlanFlee(room, p, now, after, true);
        ai.thinkAt = now + Math.max(60, lv.fleeReplanMs || 110);
        return;
      }
    }
  }

  // ---- v1.8: Robô Supercharged persegue o adversário vivo mais próximo ----
  if (superRobo) {
    const tgt = botNearestEnemy(room, p);
    if (tgt) {
      const hunt = botHuntPath(room, p, danger, now, tgt);
      if (hunt) {
        if (hunt.path.length) {
          ai.path = hunt.path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
        } else {
          ai.path = [{ x: (hunt.x + 0.5) * TILE, y: (hunt.y + 0.5) * TILE }];
        }
        ai.mode = 'hunt';
        ai.goal = { x: tgt.cx, y: tgt.cy };
        ai.waitUntil = 0;
        ai.thinkAt = now + 110;
        return;
      }
    }
  }

  // ---- Maga: atravessar parede/tijolo rumo a power-up ou sair de cerco ----
  const nav = botNavigatePath(room, p, danger, lv, now);
  if (char === 'maga' && now >= (p.abilityReadyAt || 0)) {
    const navGoalPu = nav && room.powerups.some((u) => u.x === nav.goal.x && u.y === nav.goal.y);
    if (room.powerups.length && (!nav || !navGoalPu)) {
      const target = botNearestPowerupCell(room, p, danger, now);
      if (target && Math.random() < 0.35 + 0.5 * botPrecisionOf(lv)) {
        const bb = botBlinkBest(room, p, now, danger, target);
        if (bb.best) {
          const res = botUseAbility(room, p, bb.best.dir, now, { why: 'powerup', tx: bb.best.tx, ty: bb.best.ty });
          if (res && res.ok) {
            ai.path.length = 0; ai.mode = 'idle';
            ai.thinkAt = now + 70 + lv.abilityDelay;
            return;
          }
        }
      }
    } else if (!nav && Math.random() < 0.3 + 0.5 * botPrecisionOf(lv)) {
      const bb = botBlinkBest(room, p, now, danger, null);
      if (bb.best && bb.best.safe && bb.best.ti >= 2) {
        const res = botUseAbility(room, p, bb.best.dir, now, { why: 'cerco', tx: bb.best.tx, ty: bb.best.ty });
        if (res && res.ok) {
          ai.path.length = 0; ai.mode = 'idle';
          ai.thinkAt = now + 70 + lv.abilityDelay;
          return;
        }
      }
    }
  }

  // ---- Navegação / exploração ----
  if (nav && nav.cells.length) {
    if (!ai.path.length && Math.random() < lv.hesitateChance) {
      ai.waitUntil = now + lv.hesitateMin + Math.random() * (lv.hesitateMax - lv.hesitateMin);
      traceBot(room, { t: 'hesitate', id: p.id, ms: Math.round(ai.waitUntil - now), at: now });
    }
    ai.path = nav.cells.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
    ai.mode = 'roam';
    ai.goal = nav.goal;
  } else {
    const wander = botWanderPath(room, p, danger, now);
    ai.path = wander ? wander.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE })) : [];
    ai.mode = wander ? 'roam' : 'idle';
    ai.goal = null;
  }
  ai.thinkAt = now + botReactionMs(lv);
}

// Execução por tick (20 Hz): carga do NUKE, escudo agendado, decisão na
// cadência do nível e o andar contínuo por waypoints até o próximo.
function updateBotContinuous(room, p, now, dt) {
  const ai = p.ai;
  // v1.8: durante o stun do Shock o bot não age (não anda, não planta, não
  // usa habilidade nem Nuke); depois volta a agir com a lentidão.
  if (p.stunUntil && now < p.stunUntil) {
    p.inputDir = 0;
    if (ai.nukeHold) { ai.nukeHold = null; ai.nukeArmedAt = 0; }
    ai.shieldPending = 0;
    return;
  }
  // v1.9: Lançador segurando bomba na mira — imóvel até confirmar/cancelar.
  if (p.aimBombId) {
    botUpdateThrowAim(room, p, now);
    return;
  }
  // Modo "buscar raio": segue até a casa alvo e espera parado o impacto.
  if (ai.boltSeek) {
    const s = ai.boltSeek;
    const ev = room.events;
    const live = !!(ev && Array.isArray(ev.pending) &&
      ev.pending.some((q) => q.x === s.x && q.y === s.y && Math.abs(q.at - s.at) < 0.5));
    const dNow = live ? dangerAtBox(dangerMap(room, null, now, p), p.x, p.y) : Infinity;
    const abortSeek = live && now < s.at - 100 && dNow < now + 800;
    if (!live || now >= s.at + 80 || abortSeek) {
      ai.boltSeek = null;
      if (ai.mode === 'boltSeek') { ai.mode = 'idle'; ai.path.length = 0; }
      ai.thinkAt = now;
    } else {
      const tx = (s.x + 0.5) * TILE, ty = (s.y + 0.5) * TILE;
      if (Math.hypot(p.x - tx, p.y - ty) <= 3) {
        p.inputDir = 0;
        return;
      }
      if (now >= ai.thinkAt) {
        const danger = dangerMap(room, null, now, p);
        const path = botReachPath(room, p, danger, now, s.x, s.y);
        if (path && path.length) {
          ai.path = path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
        } else {
          ai.path = [{ x: tx, y: ty }];
        }
        ai.thinkAt = now + 140;
      }
      if (!ai.path.length) ai.path = [{ x: tx, y: ty }];
      if (now < ai.waitUntil) { p.inputDir = 0; return; }
      botFollowPath(room, p, now, dt);
      botStuckCheck(room, p, now);
      return;
    }
  }
  if (ai.nukeHold) {
    p.inputDir = 0;
    botUpdateNukeHold(room, p, now);
    return;
  }
  if (ai.shieldPending && now >= ai.shieldPending) {
    const due = ai.shieldPending;
    ai.shieldPending = 0;
    if (now <= due + 900 && (p.shieldUntil || 0) <= now && now >= (p.abilityReadyAt || 0)) {
      const latency = Math.max(0, Math.round(now - (ai.shieldSetAt != null ? ai.shieldSetAt : now)));
      botUseAbility(room, p, p.dir || 2, now, { why: 'reativo', latency });
    }
  }
  if (now >= ai.thinkAt) botThink(room, p, now);
  if (!ai.path.length) {
    p.inputDir = 0;
    if (ai.mode === 'flee') ai.thinkAt = Math.min(ai.thinkAt, now + 30);
    else if (ai.mode === 'idle') ai.thinkAt = Math.min(ai.thinkAt, now + 80);
    botStuckCheck(room, p, now);
    return;
  }
  if (now < ai.waitUntil) { p.inputDir = 0; return; }
  botFollowPath(room, p, now, dt);
  botStuckCheck(room, p, now);
}

// Anda pelos waypoints do plano consumindo o crédito de movimento do bot, com
// colisão em amostras de até 6 px (sweepContinuous) e sem parar nas curvas:
// ao chegar num waypoint, o restante do tempo do tick segue para o próximo.
function botFollowPath(room, p, now, dt) {
  const ai = p.ai;
  const v = botSpeedPxPerMs(p, now);
  refillBotTokens(p, now);
  let budget = Math.min(v * dt, p.moveTokens);
  let guard = 0;
  while (budget > 0.02 && ai.path.length && guard++ < 8) {
    const wp = ai.path[0];
    const dx = wp.x - p.x, dy = wp.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d <= 0.55) { ai.path.shift(); continue; }
    const stepLen = Math.min(budget, d);
    const nx = p.x + (dx / d) * stepLen;
    const ny = p.y + (dy / d) * stepLen;
    if (sweepContinuous(room, p, nx, ny, { avoidFlames: true, now })) {
      commitContinuous(room, p, nx, ny, dirFromVec(dx, dy), now);
      p.moveTokens -= stepLen;
      budget -= stepLen;
      continue;
    }
    // bloqueado: tenta deslizar num eixo só (contornar quina) e, para o
    // Boneco de Neve, empurrar a bomba congelada que estiver à frente.
    const sgnX = Math.abs(dx) > 0.5 ? Math.sign(dx) : 0;
    const sgnY = Math.abs(dy) > 0.5 ? Math.sign(dy) : 0;
    let slid = false;
    if (sgnX && sgnY) {
      for (const off of [[sgnX * stepLen * 0.75, 0], [0, sgnY * stepLen * 0.75]]) {
        const ux = off[0], uy = off[1];
        if (sweepContinuous(room, p, p.x + ux, p.y + uy, { avoidFlames: true, now })) {
          const used = Math.hypot(ux, uy);
          commitContinuous(room, p, p.x + ux, p.y + uy, dirFromVec(ux, uy), now);
          p.moveTokens -= used;
          budget -= used;
          slid = true;
          break;
        }
      }
    }
    if (slid) continue;
    const dir = dirFromVec(dx, dy);
    if (cleanChar(p.char) === 'neve' && ai.mode === 'push') {
      const bomb = bombAt(room, p.cx + dirDelta(dir)[0], p.cy + dirDelta(dir)[1]);
      if (bomb && bomb.frozenUntil > now && botNeveBump(room, p, dir, now)) break;
    }
    // bloqueado: replaneja logo (respiro curto para não repetir no mesmo tick)
    ai.thinkAt = Math.min(ai.thinkAt, now + 45);
    break;
  }
}

// Detecção de travamento: 550 ms tentando andar (plano ativo, sem hesitar) e a
// posição quase não mudou. Na primeira janela registra e força replanejamento;
// na segunda descarta o plano e escolhe outro destino.
function botStuckCheck(room, p, now) {
  const ai = p.ai;
  if (!ai.stuckAt) ai.stuckAt = now;
  if (ai.lastX == null) { ai.lastX = p.x; ai.lastY = p.y; }
  ai.movedWindow = (ai.movedWindow || 0) + Math.hypot(p.x - ai.lastX, p.y - ai.lastY);
  ai.lastX = p.x;
  ai.lastY = p.y;
  if (now - ai.stuckAt < 550) return;
  const moved = ai.movedWindow;
  ai.movedWindow = 0;
  ai.stuckAt = now;
  if (ai.mode === 'push' || ai.mode === 'nukeHold' || now < ai.waitUntil) {
    ai.stuckCount = 0;
    return;
  }
  if (moved < 4 && ai.path.length) {
    ai.stuckCount = (ai.stuckCount || 0) + 1;
    traceBot(room, { t: 'stuck', id: p.id, mode: ai.mode, at: now });
    if (ai.stuckCount >= 2) {
      ai.path.length = 0;
      ai.mode = 'idle';
      ai.stuckCount = 0;
      ai.thinkAt = now + 40;
    } else {
      ai.thinkAt = Math.min(ai.thinkAt, now + 30);
    }
  } else {
    ai.stuckCount = 0;
  }
}

module.exports = {
  botThink,
  updateBotContinuous,
  botFollowPath,
  botStuckCheck,
};
