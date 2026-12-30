'use strict';

const { envNumber } = require('./config.js');


// Habilidades ativas e tempos de cada personagem (v1.4.0).
// Os padrões são os do jogo; ARENA_* permite encurtar cooldowns em testes.
const CHARS = {
  robo: {
    id: 'robo',
    ability: 'shield',
    shieldMs: Math.max(100, envNumber('ARENA_SHIELD_MS', 2500)),
    cooldownMs: Math.max(100, envNumber('ARENA_ROBO_CD_MS', 5000)),
  },
  neve: {
    id: 'neve',
    ability: 'freeze',
    freezeMs: Math.max(200, envNumber('ARENA_FREEZE_MS', 3000)),
    pushMs: Math.max(40, envNumber('ARENA_PUSH_MS', 750)),
    cooldownMs: Math.max(0, envNumber('ARENA_NEVE_CD_MS', 5000)),
  },
  maga: {
    id: 'maga',
    ability: 'blink',
    range: 3,
    cooldownMs: Math.max(0, envNumber('ARENA_MAGA_CD_MS', 8000)),
  },
  // v1.9: Lançador — pega uma bomba comum próxima, mira e arremessa.
  // v1.9.1: alcance em raio circular (distância euclidiana) de até 3 casas.
  lancador: {
    id: 'lancador',
    ability: 'throw',
    range: 3,
    minFuseMs: Math.max(0, envNumber('ARENA_LANCADOR_MIN_FUSE_MS', 1000)),
    // v1.9: velocidade fixa do voo em px/ms — a duração cresce com a distância.
    flightSpeed: Math.max(0, envNumber('ARENA_LANCADOR_FLIGHT_SPEED', 0.25)),
    cooldownMs: Math.max(0, envNumber('ARENA_LANCADOR_CD_MS', 7000)),
  },
};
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
};
