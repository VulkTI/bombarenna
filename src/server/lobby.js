'use strict';

const { MAX_PLAYERS, SPAWNS, TILE } = require('./config.js');
const { seq } = require('./state.js');
const { send } = require('./util.js');
const { broadcastRoom } = require('./rooms.js');


// ---------------------------------------------------------------------------
// Troca de vaga no lobby (v1.4.0)
// - Vaga com bot: troca na hora, sem pedir permissão.
// - Vaga com outro jogador humano: o dono da vaga recebe um pedido e aceita
//   ou recusa; só então as vagas (e as cores/spawns) são trocadas.
// ---------------------------------------------------------------------------
function placePlayerInSlot(p, slot) {
  p.slot = slot;
  const sp = SPAWNS[slot];
  p.color = sp.color;
  p.cx = sp.x;
  p.cy = sp.y;
  p.nx = sp.x;
  p.ny = sp.y;
  p.prog = 0;
  p.x = (sp.x + 0.5) * TILE;
  p.y = (sp.y + 0.5) * TILE;
}

function swapSlots(room, a, b) {
  const sa = a.slot;
  const sb = b.slot;
  placePlayerInSlot(a, sb);
  placePlayerInSlot(b, sa);
}

// v1.4.1: o anfitrião arrasta um card (dele, de outro jogador ou de um bot)
// para uma vaga livre do lobby; leva cor e ponto de nascimento da nova vaga.
function movePlayerToSlot(room, p, slot) {
  if (!p || !Number.isInteger(slot) || slot < 0 || slot >= MAX_PLAYERS) return false;
  if ([...room.players.values()].some((q) => q.slot === slot && q.id !== p.id)) return false;
  if (p.slot === slot) return false;
  clearSwapRequestsFor(room, p.id);
  placePlayerInSlot(p, slot);
  return true;
}

function clearSwapRequestsFor(room, pid) {
  for (const [id, req] of [...room.swapRequests]) {
    if (req.fromId !== pid && req.toId !== pid) continue;
    room.swapRequests.delete(id);
    const otherId = req.fromId === pid ? req.toId : req.fromId;
    const other = room.players.get(otherId);
    const who = room.players.get(pid);
    const name = who ? who.name : 'Jogador';
    if (other && !other.isBot && other.ws) {
      send(other.ws, { t: 'swapCancelled', id, toName: name });
    }
  }
}

function cancelAllSwaps(room, notify) {
  const list = [...room.swapRequests.values()];
  room.swapRequests.clear();
  if (!notify) return;
  for (const req of list) {
    for (const id of [req.fromId, req.toId]) {
      const p = room.players.get(id);
      if (p && !p.isBot && p.ws) send(p.ws, { t: 'swapCancelled', id });
    }
  }
}

function requestSlotSwap(room, p, slot, now) {
  if (room.phase !== 'lobby') {
    send(p.ws, { t: 'error', code: 'SWAP_LOBBY', msg: 'A troca de vagas só funciona na sala de espera.' });
    return;
  }
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_PLAYERS || slot === p.slot) return;
  const target = [...room.players.values()].find((q) => q.slot === slot);
  if (!target) {
    send(p.ws, { t: 'error', code: 'SWAP_EMPTY', msg: 'Essa vaga está livre.' });
    return;
  }
  // 1) Bot: troca instantânea, sem permissões extras.
  if (target.isBot) {
    clearSwapRequestsFor(room, p.id);
    clearSwapRequestsFor(room, target.id);
    swapSlots(room, p, target);
    broadcastRoom(room);
    send(p.ws, {
      t: 'swapDone', instant: true, id: 'instant', fromId: p.id, fromName: p.name,
      toId: target.id, toName: target.name, slot: p.slot,
    });
    return;
  }
  // 2) Outro jogador humano: precisa estar conectado e aceitar o pedido.
  if (!target.connected || !target.ws || target.ws.readyState !== 1) {
    send(p.ws, { t: 'error', code: 'SWAP_OFFLINE', msg: `${target.name} está desconectado no momento.` });
    return;
  }
  // Um pedido de saída por jogador: repetir para o mesmo alvo não duplica.
  let existing = null;
  for (const [id, req] of room.swapRequests) {
    if (req.fromId === p.id) existing = { id, req };
  }
  if (existing) {
    if (existing.req.toId === target.id) {
      send(p.ws, { t: 'swapSent', id: existing.id, toId: target.id, toName: target.name });
      return;
    }
    room.swapRequests.delete(existing.id);
    const oldTarget = room.players.get(existing.req.toId);
    if (oldTarget && oldTarget.ws) send(oldTarget.ws, { t: 'swapCancelled', id: existing.id, toName: p.name });
  }
  // O alvo só pode ter um pedido de entrada por vez (evita modais empilhados).
  for (const req of room.swapRequests.values()) {
    if (req.toId === target.id || req.fromId === target.id) {
      send(p.ws, { t: 'error', code: 'SWAP_BUSY', msg: `${target.name} já está resolvendo outro pedido de troca.` });
      return;
    }
  }
  const req = { id: 'swap-' + (++seq.swap), fromId: p.id, toId: target.id, createdAt: now };
  room.swapRequests.set(req.id, req);
  send(target.ws, {
    t: 'swapRequest',
    id: req.id,
    fromId: p.id,
    fromName: p.name,
    fromSlot: p.slot,
    toId: target.id,
    toName: target.name,
    toSlot: target.slot,
  });
  send(p.ws, { t: 'swapSent', id: req.id, toId: target.id, toName: target.name });
}

function answerSlotSwap(room, p, msg) {
  const req = room.swapRequests.get(String(msg.id));
  if (!req || req.toId !== p.id) return;
  room.swapRequests.delete(req.id);
  const from = room.players.get(req.fromId);
  // v1.4.2: o pedido pode vir de um bot (o anfitrião arrastou o card do bot
  // sobre o de outro jogador); por isso bot também é um solicitante válido.
  if (room.phase !== 'lobby' || !from) {
    if (from && from.ws) send(from.ws, { t: 'swapCancelled', id: req.id, toName: p.name });
    return;
  }
  const host = room.players.get(room.hostId);
  const notifyHost = req.byHost && host && host.ws && host.id !== from.id && host.id !== p.id;
  const accept = msg.accept === true;
  if (!accept) {
    if (from.ws) send(from.ws, { t: 'swapDeclined', id: req.id, toName: p.name });
    if (notifyHost) send(host.ws, { t: 'swapDeclined', id: req.id, toName: p.name });
    return;
  }
  swapSlots(room, from, p);
  broadcastRoom(room);
  if (from.ws) send(from.ws, { t: 'swapDone', id: req.id, toName: p.name, slot: from.slot });
  if (notifyHost) send(host.ws, { t: 'swapDone', id: req.id, toName: p.name, slot: from.slot });
  send(p.ws, { t: 'swapDone', id: req.id, toName: from.name, slot: p.slot });
}

// v1.4.2: um card arrastado e solto sobre uma vaga OCUPADA. O anfitrião pode
// arrastar qualquer card; os demais jogadores só o próprio card. Com bot (ou
// quando quem arrasta troca com o próprio card) a troca é instantânea — vale
// arrastar tanto o card do jogador para cima do bot quanto o card do bot para
// cima do jogador. Com outro jogador humano, vira um pedido de troca em nome
// do card arrastado (que pode ser o do anfitrião, o de outro humano ou o de
// um bot), e o dono da vaga precisa aceitar.
function dragCardToOccupied(room, actor, dragged, occupant, now) {
  const byHost = actor.id === room.hostId;
  if (occupant.isBot || occupant.id === actor.id) {
    clearSwapRequestsFor(room, dragged.id);
    clearSwapRequestsFor(room, occupant.id);
    const draggedSlot = dragged.slot;
    swapSlots(room, dragged, occupant);
    broadcastRoom(room);
    const payload = {
      t: 'swapDone', instant: true, byHost, id: 'drag-swap',
      fromId: dragged.id, fromName: dragged.name, toId: occupant.id, toName: occupant.name,
      slot: draggedSlot,
    };
    send(actor.ws, payload);
    // Se o anfitrião trocou o card de outro humano com o de um bot (ou com o
    // próprio card do anfitrião), avisa o jogador movido também.
    if (dragged.id !== actor.id && dragged.ws) {
      send(dragged.ws, { ...payload, slot: dragged.slot });
    }
    return;
  }
  if (!occupant.connected || !occupant.ws || occupant.ws.readyState !== 1) {
    send(actor.ws, { t: 'error', code: 'SWAP_OFFLINE', msg: `${occupant.name} está desconectado no momento.` });
    return;
  }
  let existing = null;
  for (const [id, req] of room.swapRequests) {
    if (req.fromId === dragged.id) existing = { id, req };
  }
  if (existing) {
    if (existing.req.toId === occupant.id) {
      send(actor.ws, { t: 'swapSent', id: existing.id, toId: occupant.id, toName: occupant.name });
      return;
    }
    room.swapRequests.delete(existing.id);
    const oldTarget = room.players.get(existing.req.toId);
    if (oldTarget && !oldTarget.isBot && oldTarget.ws) {
      send(oldTarget.ws, { t: 'swapCancelled', id: existing.id, toName: dragged.name });
    }
  }
  for (const req of room.swapRequests.values()) {
    if (req.toId === occupant.id || req.fromId === occupant.id) {
      send(actor.ws, { t: 'error', code: 'SWAP_BUSY', msg: `${occupant.name} já está resolvendo outro pedido de troca.` });
      return;
    }
  }
  const req = { id: 'swap-' + (++seq.swap), fromId: dragged.id, toId: occupant.id, byHost, createdAt: now };
  room.swapRequests.set(req.id, req);
  send(occupant.ws, {
    t: 'swapRequest',
    id: req.id,
    fromId: dragged.id,
    fromName: dragged.name,
    fromSlot: dragged.slot,
    toId: occupant.id,
    toName: occupant.name,
    toSlot: occupant.slot,
  });
  send(actor.ws, { t: 'swapSent', id: req.id, toId: occupant.id, toName: occupant.name });
}

module.exports = {
  placePlayerInSlot,
  swapSlots,
  movePlayerToSlot,
  clearSwapRequestsFor,
  cancelAllSwaps,
  requestSlotSwap,
  answerSlotSwap,
  dragCardToOccupied,
};
