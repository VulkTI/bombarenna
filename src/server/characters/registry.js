'use strict';

// Registro de personagens do servidor. O manifesto (shared/characters.js) diz
// QUAIS personagens existem e quais peças cada um tem; aqui cada personagem
// recebe seu handler de habilidade e sua estratégia de bot. defineCharacter
// valida a coerência entre o manifesto e o código registrado.

const manifest = require('../../../shared/characters.js');

const characters = new Map();

function defineCharacter(def) {
  if (!def || typeof def !== 'object') throw new Error('defineCharacter: definição inválida');
  const id = def.id;
  const entry = manifest.getCharacter(id);
  if (!entry) throw new Error(`defineCharacter: personagem "${id}" não existe em shared/characters.js`);
  if (characters.has(id)) throw new Error(`defineCharacter: personagem "${id}" já registrado`);
  if (typeof def.abilityHandler !== 'function') {
    throw new Error(`defineCharacter(${id}): abilityHandler ausente (src/server/characters/abilities/${id}.js)`);
  }
  if (def.abilityId !== entry.ability.id) {
    throw new Error(`defineCharacter(${id}): abilityId "${def.abilityId}" diverge do manifesto ("${entry.ability.id}")`);
  }
  if (def.pushFrozenBomb != null && typeof def.pushFrozenBomb !== 'function') {
    throw new Error(`defineCharacter(${id}): pushFrozenBomb precisa ser função`);
  }
  const strategy = def.strategy;
  if (!strategy || typeof strategy !== 'object' || typeof strategy.id !== 'string') {
    throw new Error(`defineCharacter(${id}): estratégia de bot ausente`);
  }
  if (strategy.id !== entry.bot.strategy) {
    throw new Error(`defineCharacter(${id}): estratégia "${strategy.id}" diverge do manifesto ("${entry.bot.strategy}")`);
  }
  const record = {
    id,
    manifest: entry,
    abilityId: entry.ability.id,
    abilityHandler: def.abilityHandler,
    pushFrozenBomb: def.pushFrozenBomb || null,
    strategy,
  };
  characters.set(id, record);
  return record;
}

function getCharacter(id) {
  return characters.get(id) || null;
}
function requireCharacter(id) {
  const c = characters.get(id);
  if (!c) throw new Error(`personagem "${id}" não registrado em src/server/characters/index.js`);
  return c;
}
function hasCharacter(id) {
  return characters.has(id);
}
function listCharacters() {
  return [...characters.values()];
}

module.exports = {
  defineCharacter,
  getCharacter,
  requireCharacter,
  hasCharacter,
  listCharacters,
};
