'use strict';

// Lançador — Arremesso: pega uma bomba comum próxima e entra em mira. A
// mecânica inteira (handler ativo, mira, voo, confirmação e cancelamento) vive
// em src/server/abilities/throw.js e é reutilizada por qualquer personagem
// cujo manifesto declare `ability.kind === 'throw'`.
const { throwAbilityUse } = require('../../abilities/throw.js');

module.exports = {
  id: 'throw',
  use: throwAbilityUse,
};
