'use strict';

// Registro de personagens do servidor. O manifesto (shared/characters.js) diz
// QUAIS personagens existem e quais peças cada um tem; aqui cada personagem
// recebe seu handler de habilidade (com hooks opcionais de regras) e sua
// estratégia de bot. O registro é preenchido em duas etapas para não criar
// ciclos de require:
//   1. src/server/characters/abilities/index.js registra os handlers/hooks
//      (capacidades) de cada personagem;
//   2. src/server/characters/index.js anexa as estratégias de bot.
// Módulos genéricos (abilities.js, effects.js, movement.js, arena-events.js)
// dependem só deste registro, nunca das estratégias/bots.

const manifest = require('../../../shared/characters.js');

// Hooks opcionais que um handler de habilidade pode expor para regras que
// acontecem fora do uso ativo (explosões, raio, fim de efeito etc.). Mantém o
// código genérico livre de `if (char === 'robo'/'neve'/...)`.
const ABILITY_HOOKS = Object.freeze([
  'pushFrozenBomb',       // empurrão passivo da bomba congelada (movement.js)
  'immuneToBolt',         // imune ao Shock do Raio (effects.applyShock)
  'isBoltCharged',        // personagem especial do Raio (Robô fora do CD)
  'onBoltTarget',         // efeito ao ser atingido no alvo do Raio
  'onBoltAdjacentCut',    // efeito ao estar na cruz de um alvo sem especial
  'onOwnBombExploded',    // gancho quando uma bomba presa ao personagem explode
  'flameGuard',           // estado inicial antes de avaliar chamas (killCheck)
  'onFlameHit',           // tenta absorver uma chama (retorna true = absorvida)
  'expireTimed',          // expiração de efeitos temporários no tick
  'clearTransient',       // limpa efeitos transitórios ao trocar de personagem
  'ignoresTrapExplosion', // não conta como armadilha letal da Borboleta
  'onDisrupt',            // neutraliza efeitos ativos ao ser atingido pelo Tiro Desintegrador
]);

const characters = new Map();

function abilityKindOf(entry) {
  return manifest.abilityKindOf ? manifest.abilityKindOf(entry) : (entry.ability.kind || entry.ability.id);
}

function validateBase(def) {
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
  if (def.abilityKind != null && def.abilityKind !== abilityKindOf(entry)) {
    throw new Error(`defineCharacter(${id}): abilityKind "${def.abilityKind}" diverge do manifesto ("${abilityKindOf(entry)}")`);
  }
  const hooks = {};
  for (const key of ABILITY_HOOKS) {
    const fn = def[key];
    if (fn == null) continue;
    if (typeof fn !== 'function') throw new Error(`defineCharacter(${id}): hook "${key}" precisa ser função`);
    hooks[key] = fn;
  }
  const record = Object.assign({
    id,
    manifest: entry,
    abilityId: entry.ability.id,
    abilityKind: abilityKindOf(entry),
    abilityHandler: def.abilityHandler,
    pushFrozenBomb: hooks.pushFrozenBomb || null,
    hooks,
    strategy: null,
  }, hooks);
  // A estratégia pode vir junto (defineCharacter completo, usado em testes) ou
  // ser anexada depois por attachStrategy (registro em duas etapas).
  if (def.strategy != null) attachStrategyToRecord(record, def.strategy);
  return record;
}

function attachStrategyToRecord(record, strategy) {
  const id = record.id;
  if (!strategy || typeof strategy !== 'object' || typeof strategy.id !== 'string') {
    throw new Error(`defineCharacter(${id}): estratégia de bot ausente`);
  }
  if (strategy.id !== record.manifest.bot.strategy) {
    throw new Error(`defineCharacter(${id}): estratégia "${strategy.id}" diverge do manifesto ("${record.manifest.bot.strategy}")`);
  }
  record.strategy = strategy;
}

// Etapa 1: capacidade/habilidade do personagem (sem estratégia ainda).
function registerAbility(def) {
  const record = validateBase(def);
  characters.set(record.id, record);
  return record;
}

// Etapa 2: anexa a estratégia de bot ao registro já criado.
function attachStrategy(id, strategy) {
  const record = characters.get(id);
  if (!record) throw new Error(`attachStrategy: personagem "${id}" sem handler de habilidade registrado`);
  attachStrategyToRecord(record, strategy);
  return record;
}

// API completa (registra habilidade + estratégia de uma vez); usada pelo
// índice de personagens e pelos testes de contrato.
function defineCharacter(def) {
  if (!def || typeof def !== 'object') throw new Error('defineCharacter: definição inválida');
  if (def.strategy == null) {
    throw new Error(`defineCharacter(${def.id}): estratégia de bot ausente`);
  }
  const record = registerAbility(def);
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
  ABILITY_HOOKS,
  registerAbility,
  attachStrategy,
  defineCharacter,
  getCharacter,
  requireCharacter,
  hasCharacter,
  listCharacters,
};
