'use strict';

// Estratégia de bot do Boneco de Neve: planos de congelar/empurrar (abate
// forçado, bloqueio tático, salva-vidas) e empurrão da bomba congelada.
const { dirDelta } = require('../../util.js');
const { bombAt } = require('../../bombs.js');
const { botNeveBump, botNeveEscapePush, botNeveFreeze, botNeveRunPlan } = require('../../bots/neve.js');
const { botPlanFlee, dangerMap } = require('../../bots/danger.js');
const { botPerfect } = require('../../bots/traits.js');

module.exports = {
  id: 'neve',
  // Plano de abate forçado já validado (ai.nevePlan): o executor assume o movimento.
  hasPendingPlan: (p) => !!p.ai.nevePlan,
  runPendingPlan: (room, p, now, danger, lv) => botNeveRunPlan(room, p, now, danger, lv),
  // Empurrão de bomba congelada para abrir a fuga (ai.neveEscape).
  hasPendingEscape: (p) => !!p.ai.neveEscape,
  runPendingEscape: (room, p, now, lv) => botNeveEscapePush(room, p, now, lv),
  // Em perigo: salva-vidas (congela se a bomba bloqueia a fuga) e depois foge.
  onInDanger(room, p, now, danger, lv) {
    const ai = p.ai;
    if (botNeveFreeze(room, p, now, danger, lv, true)) {
      if (ai.nevePlan && botNeveRunPlan(room, p, now, danger, lv)) return true;
      if (botNeveEscapePush(room, p, now, lv)) return true;
      botPlanFlee(room, p, now, dangerMap(room, null, now, p), false);
      ai.thinkAt = botPerfect(lv) ? now : now + 90;
      return true;
    }
    return false;
  },
  // Armadilha: bomba congelada bloqueando a única rota de fuga → empurra.
  onEscapePush: (room, p, now, lv) => botNeveEscapePush(room, p, now, lv),
  // Fora de perigo: abate forçado (B) / bloqueio tático (C) / guardar (D).
  onCalm(room, p, now, danger, lv) {
    const ai = p.ai;
    if (botNeveFreeze(room, p, now, danger, lv, false)) {
      if (ai.nevePlan && botNeveRunPlan(room, p, now, danger, lv)) return true;
      ai.thinkAt = botPerfect(lv) ? now : now + 110;
      return true;
    }
    return false;
  },
  // Bloqueado no follow-path: empurra a bomba congelada à frente.
  onFollowBlocked(room, p, dir, now, ai) {
    if (ai.mode !== 'push') return false;
    const bomb = bombAt(room, p.cx + dirDelta(dir)[0], p.cy + dirDelta(dir)[1]);
    return !!(bomb && bomb.frozenUntil > now && botNeveBump(room, p, dir, now));
  },
};
