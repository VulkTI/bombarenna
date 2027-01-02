'use strict';

// Estado compartilhado mutável do servidor: o registro de salas e os contadores
// de ids (bots, espectadores, pedidos de entrada, trocas de vaga e bombas).
// Fica isolado num módulo para que todos os outros compartilhem a mesma
// instância sem depender uns dos outros.

// code -> room
const rooms = new Map();

// Contadores de ids sequenciais (mantidos em um objeto para serem mutáveis
// entre módulos).
const seq = { bot: 0, spec: 0, req: 0, swap: 0, bomb: 0, proj: 0 };

module.exports = { rooms, seq };
