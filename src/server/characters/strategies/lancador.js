'use strict';

// Estratégia de bot do Lançador: planejar/arremessar bombas, plantar já
// pensando no arremesso e confirmar/cancelar a mira.
const { traceBot } = require('../../util.js');
const { botLancadorStartThrow, botLancadorThrowWorthPlanting, botUpdateThrowAim } = require('../../bots/lancador.js');
const { botPerfect } = require('../../bots/traits.js');
const { botLv } = require('../../bots/ai.js');

module.exports = {
  id: 'lancador',
  // Em perigo: arremessar a bomba para longe em vez de só fugir.
  onDangerStart: (room, p, now, danger, lv) => botLancadorStartThrow(room, p, now, danger, lv),
  // Fora de perigo: pegar bomba comum próxima, mirar e confirmar.
  onCalmStart: (room, p, now, danger, lv) => botLancadorStartThrow(room, p, now, danger, lv),
  throwWorthPlanting: (room, p, now, lv) => botLancadorThrowWorthPlanting(room, p, now, lv),
  afterThrowPlantPlaced(room, p, now, ai) {
    // Fica na casa e reavalia em seguida: o próximo think pega a bomba para
    // arremessar (ou foge, se o plano não valer mais).
    ai.path.length = 0;
    ai.mode = 'idle';
    ai.waitUntil = 0;
    ai.thinkAt = botPerfect(botLv(p)) ? now : now + 40;
    traceBot(room, { t: 'lancadorPlant', id: p.id, at: now });
    return true;
  },
  updateAim: (room, p, now) => botUpdateThrowAim(room, p, now),
};
