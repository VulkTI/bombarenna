'use strict';

// Registro das habilidades/hooks dos personagens (etapa 1 do registro).
// Cada arquivo `src/server/characters/abilities/<id-do-personagem>.js` exporta
// `{ id, use, ...hooks }`; o `id` precisa bater com `ability.id` no manifesto.
// Novos personagens são descobertos automaticamente (sem editar este arquivo).

const fs = require('fs');
const path = require('path');
const manifest = require('../../../../shared/characters.js');
const registry = require('../registry.js');

const abilityModules = new Map();

function loadAbilityModules() {
  if (abilityModules.size) return abilityModules;
  const dir = __dirname;
  const files = fs.readdirSync(dir)
    .filter((f) => f.endsWith('.js') && f !== 'index.js')
    .sort();
  for (const file of files) {
    const charId = file.slice(0, -3);
    const entry = manifest.getCharacter(charId);
    if (!entry) {
      throw new Error(`habilidade "${file}": personagem "${charId}" não existe em shared/characters.js`);
    }
    const mod = require(path.join(dir, file));
    if (!mod || typeof mod.use !== 'function') {
      throw new Error(`habilidade "${file}": precisa exportar use()`);
    }
    if (mod.id !== entry.ability.id) {
      throw new Error(`habilidade "${file}": id "${mod.id}" diverge do manifesto ("${entry.ability.id}")`);
    }
    abilityModules.set(charId, mod);
    const def = {
      id: charId,
      abilityId: mod.id,
      abilityKind: manifest.abilityKindOf(entry),
      abilityHandler: mod.use,
      pushFrozenBomb: mod.pushFrozenBomb || null,
    };
    for (const hook of registry.ABILITY_HOOKS) {
      if (mod[hook] != null) def[hook] = mod[hook];
    }
    if (!registry.hasCharacter(charId)) registry.registerAbility(def);
  }
  return abilityModules;
}

loadAbilityModules();

module.exports = {
  abilityModules,
  loadAbilityModules,
  getAbilityModule: (charId) => abilityModules.get(charId) || null,
};
