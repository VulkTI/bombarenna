'use strict';

// Registro de estratégias de bot por personagem. Cada estratégia é um objeto
// com `id` e hooks opcionais chamados por src/server/bots/think.js (e pelo
// follow-path). O id precisa bater com `bot.strategy` em shared/characters.js.
// Para um personagem novo: crie src/server/characters/strategies/<id>.js,
// registre abaixo e declare o mesmo id no manifesto.

const manifest = require('../../../../shared/characters.js');

const STRATEGY_HOOKS = Object.freeze([
  'hasPendingPlan', 'runPendingPlan', 'hasPendingEscape', 'runPendingEscape',
  'onDangerStart', 'onInDanger', 'onEscapePush', 'onTrapped', 'considerReactive',
  'seekBolt', 'isSupercharged', 'considerProactive', 'onCalm', 'onCalmStart',
  'riskyPlant', 'throwWorthPlanting', 'afterThrowPlantPlaced', 'onRoam',
  'onFollowBlocked', 'updateAim', 'blinkBest',
]);

const strategies = new Map();

function defineStrategy(strategy) {
  if (!strategy || typeof strategy !== 'object') throw new Error('defineStrategy: estratégia inválida');
  if (typeof strategy.id !== 'string' || !strategy.id) throw new Error('defineStrategy: id ausente');
  if (strategies.has(strategy.id)) throw new Error(`defineStrategy: estratégia "${strategy.id}" já registrada`);
  for (const key of Object.keys(strategy)) {
    if (key === 'id') continue;
    if (!STRATEGY_HOOKS.includes(key)) {
      throw new Error(`defineStrategy(${strategy.id}): hook desconhecido "${key}"`);
    }
    if (typeof strategy[key] !== 'function') {
      throw new Error(`defineStrategy(${strategy.id}): hook "${key}" precisa ser função`);
    }
  }
  strategies.set(strategy.id, strategy);
  return strategy;
}

function getStrategy(id) {
  return strategies.get(id) || null;
}
function strategyForCharacter(charId) {
  const entry = manifest.getCharacter(charId);
  if (!entry) return null;
  return strategies.get(entry.bot.strategy) || null;
}
function listStrategies() {
  return [...strategies.values()];
}

defineStrategy(require('./robo.js'));
defineStrategy(require('./neve.js'));
defineStrategy(require('./maga.js'));
defineStrategy(require('./lancador.js'));

module.exports = {
  STRATEGY_HOOKS,
  defineStrategy,
  getStrategy,
  strategyForCharacter,
  listStrategies,
};
