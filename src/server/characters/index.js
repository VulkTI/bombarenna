'use strict';

// Ponto de registro completo dos personagens do servidor: carrega os handlers
// de habilidade (etapa 1, automática por arquivo em abilities/) e anexa a
// estratégia de bot de cada personagem (etapa 2, automática por arquivo em
// strategies/). Se faltar qualquer peça, o carregamento falha na hora.

const manifest = require('../../../shared/characters.js');
const abilities = require('./abilities/index.js');
const strategies = require('./strategies/index.js');
const registry = require('./registry.js');

for (const entry of manifest.listCharacters()) {
  const ability = abilities.getAbilityModule(entry.id);
  if (!ability) {
    throw new Error(`personagem "${entry.id}" sem handler de habilidade em src/server/characters/abilities/${entry.id}.js`);
  }
  if (!registry.hasCharacter(entry.id)) {
    throw new Error(`personagem "${entry.id}" não foi registrado em src/server/characters/abilities/index.js`);
  }
  if (!registry.getCharacter(entry.id).strategy) {
    const strategy = strategies.strategyForCharacter(entry.id);
    if (!strategy) {
      throw new Error(`personagem "${entry.id}" sem estratégia de bot "${entry.bot.strategy}" em src/server/characters/strategies/`);
    }
    registry.attachStrategy(entry.id, strategy);
  }
}

module.exports = Object.assign({}, registry, { strategies, abilities, manifest });
