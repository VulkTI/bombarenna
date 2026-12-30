'use strict';

// Ponto de registro dos personagens do servidor: para cada personagem do
// manifesto (shared/characters.js) liga o handler de habilidade
// (abilities/<id>.js) e a estratégia de bot (strategies/). Se faltar qualquer
// peça, defineCharacter lança erro já no carregamento (falha rápida).

const manifest = require('../../../shared/characters.js');
const strategies = require('./strategies/index.js');
const registry = require('./registry.js');

const ABILITY_MODULES = {
  robo: require('./abilities/robo.js'),
  neve: require('./abilities/neve.js'),
  maga: require('./abilities/maga.js'),
  lancador: require('./abilities/lancador.js'),
};

for (const entry of manifest.listCharacters()) {
  const ability = ABILITY_MODULES[entry.id];
  if (!ability) {
    throw new Error(`personagem "${entry.id}" sem handler de habilidade em src/server/characters/abilities/`);
  }
  registry.defineCharacter({
    id: entry.id,
    abilityId: ability.id,
    abilityHandler: ability.use,
    pushFrozenBomb: ability.pushFrozenBomb || null,
    strategy: strategies.strategyForCharacter(entry.id),
  });
}

module.exports = Object.assign({}, registry, { strategies, manifest });
