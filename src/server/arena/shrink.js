'use strict';

// Helpers puros do fechamento em anéis (sem dependência de movimento/efeitos,
// para poderem ser usados por snapshot, bots e pelo módulo de eventos sem
// criar ciclos de require).

const RULES = require('../../../shared/rules.js');
const { key } = require('../util.js');

// Próximo anel que o fechamento vai virar parede (sem alterar o estado):
// fecha 1 bloco de cada lado que ainda pode diminuir, sem repetir as quinas.
// Usado para executar o passo e para o aviso antecipado no cliente.
function peekNextShrink(room) {
  const ev = room.events;
  if (!ev || !ev.bounds) return null;
  const b = ev.bounds;
  const target = RULES.SHRINK_BOUNDS;
  const sides = [];
  const cells = [];
  const seen = new Set();
  const add = (x, y) => {
    const k = key(x, y);
    if (seen.has(k)) return;
    seen.add(k);
    cells.push([x, y]);
  };
  if (b.l < target.l) {
    sides.push('l');
    for (let y = b.t; y <= b.b; y++) add(b.l, y);
  }
  if (b.r > target.r) {
    sides.push('r');
    for (let y = b.t; y <= b.b; y++) add(b.r, y);
  }
  if (b.t < target.t) {
    sides.push('t');
    for (let x = b.l; x <= b.r; x++) add(x, b.t);
  }
  if (b.b > target.b) {
    sides.push('b');
    for (let x = b.l; x <= b.r; x++) add(x, b.b);
  }
  return cells.length ? { sides, cells } : null;
}

module.exports = { peekNextShrink };
