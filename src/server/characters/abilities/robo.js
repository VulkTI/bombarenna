'use strict';

// Robô — Campo de Força + regras do Raio (Supercharged/Shock) e absorção de
// explosões. Toda a lógica específica do Robô que antes ficava espalhada em
// effects.js/tick.js/arena-events.js vive aqui, exposta como hooks do registro
// de personagens; os módulos genéricos só despacham.
const RULES = require('../../../../shared/rules.js');
const { FLAME_MS } = require('../../config.js');
const {
  isSupercharged, isRobotBoltLocked, playerPos, traceBot, updateTemporaryBuffs,
} = require('../../util.js');

// v1.8: fim do Supercharged (estado zerado; a graça das chamas permanece até
// expirar sozinha).
function endSupercharged(p) {
  p.superchargedUntil = 0;
  p.superchargedTotal = 0;
  p.superchargedAt = 0;
  p.superchargedPotency = 0;
}

// v1.8: chamas da mesma explosão já absorvida pelo Supercharged (corte de 50%
// ou Nuke) não ferem o Robô, mesmo nos ticks seguintes e mesmo depois de o
// efeito acabar (ex.: Nuke que nega o dano e deixa o Robô atordoado).
function superBoomGraceActive(p, boomId, now) {
  const m = p.superCutBooms;
  if (!(m instanceof Map)) return false;
  const until = m.get(boomId);
  if (until == null) return false;
  if (now <= until) return true;
  m.delete(boomId);
  return false;
}
function superBoomGraceSet(p, boomId, now) {
  if (!(p.superCutBooms instanceof Map)) p.superCutBooms = new Map();
  p.superCutBooms.set(boomId, now + FLAME_MS + 150);
}

// Supercharged (Robô no alvo do raio): duração 6 s × p, velocidade 1 + 1,5p,
// CD/pavio −30%·p, imune a explosões (anel continua matando). Renova com
// duração cheia e potência do novo raio.
function applySupercharged(room, p, potency, now) {
  if (!p || !p.inRound || !p.alive) return;
  const pot = Math.max(0, Math.min(1, Number(potency) || 0));
  const total = RULES.BOLT_BASE_SUPERCHARGED_MS * pot;
  // Recarga em andamento do Campo de Força: restante × (1 − 0,3p).
  if (p.abilityReadyAt && p.abilityReadyAt > now) {
    const rem = p.abilityReadyAt - now;
    p.abilityReadyAt = now + rem * (1 - RULES.BOLT_CD_REDUCTION * pot);
  }
  p.superchargedUntil = now + total;
  p.superchargedTotal = total;
  p.superchargedAt = now;
  p.superchargedPotency = pot;
  // p.superCutBooms (graça das chamas já absorvidas) é preservado na renovação:
  // o mesmo boomId ainda queimando não corta o efeito de novo.
  p.stunUntil = 0;
  p.shockUntil = 0;
  p.shockSlow = 0;
  updateTemporaryBuffs(room, p, now);
}

// Corte de 50% do Supercharged: novoTotal = total/2; restante = novoTotal −
// decorrido; se ≤ 0 o efeito acaba na hora.
function cutSupercharged(room, p, now) {
  if (!p || !p.inRound || !p.alive) return;
  if (!isSupercharged(p, now)) return;
  const elapsed = Math.max(0, now - p.superchargedAt);
  const newTotal = p.superchargedTotal / 2;
  const remaining = newTotal - elapsed;
  if (remaining <= 0) {
    endSupercharged(p);
    updateTemporaryBuffs(room, p, now);
    return;
  }
  p.superchargedTotal = newTotal;
  p.superchargedUntil = now + remaining;
  updateTemporaryBuffs(room, p, now);
}

// Nuke em Robô Supercharged: dano negado, perde o Supercharged e recebe
// Atordoamento de 3 s (só velocidade): 1% + 19% × (1 − restante/total).
// v1.9: se o Campo de Força estiver ativo junto com o Supercharged, é o
// escudo que absorve o Nuke (ver onFlameHit): o Supercharged é preservado e
// não há Atordoamento. O escudo sozinho não absorve Nuke (o Robô morre).
function nukeHitSupercharged(room, p, now) {
  const total = p.superchargedTotal || 0;
  const elapsed = Math.max(0, now - p.superchargedAt);
  const rem = Math.max(0, total - elapsed);
  const frac = total > 0 ? Math.max(0, Math.min(1, rem / total)) : 0;
  const slow = RULES.NUKE_DAZE_MIN + (RULES.NUKE_DAZE_MAX - RULES.NUKE_DAZE_MIN) * (1 - frac);
  endSupercharged(p);
  p.dazeUntil = now + RULES.NUKE_DAZE_MS;
  p.dazeSlow = slow;
  updateTemporaryBuffs(room, p, now);
}

// Estado inicial antes de avaliar as chamas de uma explosão (killCheck):
// o Supercharged é capturado no início do tick, como antes.
function flameGuard(p, now) {
  return { superAtStart: isSupercharged(p, now) };
}

// Tenta absorver uma explosão (chama) para o Robô. Devolve true quando o dano
// é negado (o chamador pula a chama) ou false para seguir o fluxo letal.
function onFlameHit(api, guard, { room, p, now, flame: f, boomId, pos }) {
  if (guard.superAtStart) {
    // v1.8: se o Robô está Supercharged neste instante, TODAS as explosões
    // presentes são absorvidas (cada uma corta 50%; Nuke aplica Atordoamento).
    // Grava a graça das chamas desta explosão (sobrevive ao fim do efeito).
    superBoomGraceSet(p, boomId, now);
    if (f.kind === 'nuke') {
      // v1.9: Supercharged + Campo de Força ativo: o escudo absorve o Nuke e
      // se estilhaça; o Supercharged é preservado e não há Atordoamento (nega
      // também os efeitos negativos do Nuke).
      if (p.shieldUntil && now < p.shieldUntil && !p.shieldUsed) {
        p.shieldUntil = 0;
        p.shieldUsed = true;
        p.shieldGraceBoom = boomId;
        p.shieldGraceUntil = now + FLAME_MS + 150;
        room.fx.push({ k: 'shieldBreak', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
        traceBot(room, { t: 'shieldBreak', id: p.id, at: now, boom: boomId });
      } else if (isSupercharged(p, now)) {
        // Nuke: dano negado, perde Supercharged e recebe Atordoamento.
        nukeHitSupercharged(room, p, now);
        traceBot(room, { t: 'nukeDaze', id: p.id, at: now, boom: boomId, dazeSlow: p.dazeSlow, dazeUntil: p.dazeUntil });
      }
      return true; // dano negado
    }
    // Explosão de bomba (própria/alheia): nega o dano e corta o total pela
    // metade (1× por explosão).
    if (isSupercharged(p, now)) {
      cutSupercharged(room, p, now);
      traceBot(room, { t: 'superCut', id: p.id, at: now, boom: boomId, total: p.superchargedTotal, until: p.superchargedUntil });
    }
    return true;
  }
  if (p.shieldUntil && now < p.shieldUntil && !p.shieldUsed && f.kind !== 'nuke') {
    // O Campo de Força absorve UMA explosão (exceto Nuke: escudo sozinho não
    // salva da Nuke) e se estilhaça; as demais explosões (inclusive no mesmo
    // instante) atingem o Robô.
    p.shieldUntil = 0;
    p.shieldUsed = true;
    p.shieldGraceBoom = boomId;
    p.shieldGraceUntil = now + FLAME_MS + 150;
    room.fx.push({ k: 'shieldBreak', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
    traceBot(room, { t: 'shieldBreak', id: p.id, at: now, boom: boomId });
    return true;
  }
  return false;
}

// Robôs são imunes ao Shock do Raio, exceto durante o CD para receber raio.
function immuneToBolt(p, now) {
  return (p.char || 'robo') === 'robo' && !isRobotBoltLocked(p, now);
}

// Candidato especial do Raio (Robô fora do CD): no alvo ganha Supercharged;
// na cruz entra na lista de corte de 50% caso nenhum Robô elegível esteja no alvo.
function isBoltCharged(p, now) {
  return (p.char || 'robo') === 'robo' && !isRobotBoltLocked(p, now);
}

function onBoltTarget(room, p, potency, now) {
  applySupercharged(room, p, potency, now);
  // v1.9: receber raio inicia o CD fixo para receber outro (não escala com a
  // potência).
  p.boltCdUntil = now + RULES.BOLT_ROBOT_CD_MS;
}

function onBoltAdjacentCut(room, p, now) {
  cutSupercharged(room, p, now);
}

// A Borboleta Ladra não considera armadilha a casa cujo dono sobrevive à
// explosão da bomba largada (Robô Supercharged ou Campo de Força ainda não usado).
function ignoresTrapExplosion(p, kind, boomAt) {
  if (kind === 'nuke') return false;
  return isSupercharged(p, boomAt) || !!(p.shieldUntil && p.shieldUntil > boomAt && !p.shieldUsed);
}

// Expiração do Campo de Força pelo tempo limite (tick).
function expireTimed(room, p, now) {
  if (p.shieldUntil && now >= p.shieldUntil) {
    p.shieldUntil = 0;
    if (p.inRound && p.alive) {
      const pos = playerPos(p);
      room.fx.push({ k: 'shieldEnd', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
    }
  }
}

// Ao trocar de personagem (fim de partida), descarta efeitos exclusivos.
function clearTransient(p) {
  p.shieldUntil = 0;
  p.shieldUsed = false;
  p.shieldGraceBoom = 0;
  p.shieldGraceUntil = 0;
}

// v2.1.1: atingido pelo Tiro Desintegrador do Revenante — o Robô vira Robô
// normal: perde o Supercharged e o Campo de Força ativo (se houver) se
// desfaz. A graça das chamas já absorvidas (superCutBooms) é preservada para
// não ferir de novo uma explosão que já tinha sido negada.
function onDisrupt(room, p, now) {
  endSupercharged(p);
  if (p.shieldUntil && now < p.shieldUntil) {
    p.shieldUntil = 0;
    p.shieldUsed = true;
    p.shieldGraceBoom = 0;
    p.shieldGraceUntil = 0;
    if (room && Array.isArray(room.fx) && p.inRound && p.alive) {
      room.fx.push({ k: 'shieldEnd', x: p.cx, y: p.cy, px: p.x, py: p.y, id: p.id, char: 'robo' });
    }
  }
  updateTemporaryBuffs(room, p, now);
}

module.exports = {
  id: 'shield',
  use(api, { room, p, now, dir, cfg }) {
    const { isSupercharged: superNow } = api;
    if (now < (p.abilityReadyAt || 0)) {
      return { ok: false, code: 'COOLDOWN', msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).` };
    }
    p.shieldUntil = now + cfg.shieldMs;
    p.shieldUsed = false;
    p.shieldGraceBoom = 0;
    p.shieldGraceUntil = 0;
    // v1.8: Supercharged reduz o CD da habilidade em 30%·p.
    const cdFactor = superNow(p, now) ? 1 - RULES.BOLT_CD_REDUCTION * (p.superchargedPotency || 0) : 1;
    p.abilityReadyAt = now + cfg.cooldownMs * cdFactor;
    p.dir = dir;
    room.fx.push({ k: 'ability', ability: 'shield', kind: 'shield', x: p.cx, y: p.cy, px: p.x, py: p.y, id: p.id, char: 'robo', ms: cfg.shieldMs });
    return { ok: true, changed: true };
  },
  // Funções de regra específicas do Robô (usadas por effects/tick/arena).
  endSupercharged,
  superBoomGraceActive,
  superBoomGraceSet,
  applySupercharged,
  cutSupercharged,
  nukeHitSupercharged,
  // Hooks do registro de personagens.
  flameGuard,
  onFlameHit,
  immuneToBolt,
  isBoltCharged,
  onBoltTarget,
  onBoltAdjacentCut,
  ignoresTrapExplosion,
  expireTimed,
  clearTransient,
  onDisrupt,
};
