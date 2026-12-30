'use strict';

const { envNumber } = require('./config.js');
const { characterIds, getCharacter } = require('../../shared/characters.js');


// Habilidades ativas e tempos de cada personagem (v1.4.0).
// Os dados-base vêm do manifesto único em shared/characters.js; aqui o servidor
// aplica as sobrescritas de ambiente ARENA_* (para encurtar cooldowns em
// testes) com os mesmos pisos de antes. A ordem dos campos em CHARS segue
// `serverFields` do manifesto (contrato de snapshot/testes).
function buildServerChars() {
  const out = {};
  for (const id of characterIds()) {
    const def = getCharacter(id);
    const row = { id: def.id, ability: def.ability.id };
    for (const field of def.serverFields) {
      let value = def.params[field];
      const env = def.env && def.env[field];
      if (env) value = Math.max(env.min, envNumber(env.name, value));
      row[field] = value;
    }
    out[id] = row;
  }
  return out;
}

const CHARS = buildServerChars();
function cleanChar(v) {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(CHARS, v) ? v : 'robo';
}
const CHAR_IDS = Object.keys(CHARS);
function randomChar() {
  return CHAR_IDS[Math.floor(Math.random() * CHAR_IDS.length)];
}
function randomOtherChar(cur) {
  const others = CHAR_IDS.filter((id) => id !== cur);
  if (!others.length) return cur;
  return others[Math.floor(Math.random() * others.length)];
}

module.exports = {
  CHARS,
  cleanChar,
  CHAR_IDS,
  randomChar,
  randomOtherChar,
  buildServerChars,
};
