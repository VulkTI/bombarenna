'use strict';

// Agregador para o servidor Node (CommonJS). No navegador, os dois módulos são
// carregados separadamente por <script src="/shared/rules.js"> e maps.js.
module.exports = {
  rules: require('./rules.js'),
  maps: require('./maps.js'),
};
