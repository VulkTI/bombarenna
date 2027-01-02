'use strict';

const { MAX_PLAYERS, MAX_SPECTATORS, roomMapId } = require('./config.js');
const { cleanChar } = require('./characters.js');
const { rooms, seq } = require('./state.js');
const { cleanName, cleanPid, cleanVisibility, makeCode, newPid, send } = require('./util.js');
const { cleanBotLevel } = require('./bots/traits.js');
const { addBot, addHuman, addSpectator, broadcastRoom, createRoom, detachSpectator, freeSlot, kickAllSpectators, roomInfo } = require('./rooms.js');
const { answerSlotSwap, clearSwapRequestsFor, dragCardToOccupied, movePlayerToSlot, requestSlotSwap } = require('./lobby.js');
const { abortToLobby, startMatch } = require('./lifecycle.js');
const { applyClientMove } = require('./movement.js');
const { placeBomb, placeNuke } = require('./bombs.js');
const { confirmThrow, useAbility } = require('./abilities.js');
const { broadcastState, sendStateTo } = require('./snapshot.js');
const { rules: RULES, maps: MAP_REGISTRY } = require('../../shared');


function attachWs(ws, room, p) {
  ws.roomCode = room.code;
  ws.pid = p.id;
  ws.role = 'player';
  ws.pendingReq = null;
  ws.pendingRoom = null;
}

function joinedPayload(room, p) {
  const isHost = room.hostId === p.id;
  return {
    t: 'joined',
    you: { id: p.id, host: isHost },
    ...roomInfo(room, isHost ? { forHost: true } : undefined),
  };
}

function normalizeCode(raw) {
  return typeof raw === 'string' ? raw.trim().toUpperCase().slice(0, 8) : '';
}

function watchBlockReason(room) {
  if (!room.settings.allowSpectators) {
    return { code: 'WATCH_OFF', msg: 'Esta sala não permite espectadores.' };
  }
  if (room.phase === 'lobby') {
    return { code: 'NOT_LIVE', msg: 'A partida ainda não começou nesta sala.' };
  }
  if (room.spectators.size >= MAX_SPECTATORS) {
    return { code: 'WATCH_FULL', msg: 'Limite de espectadores atingido nesta sala.' };
  }
  return null;
}

function notifyHostOfRequest(room, req) {
  const host = room.hostId ? room.players.get(room.hostId) : null;
  if (!host || host.isBot || !host.ws) return;
  send(host.ws, {
    t: 'joinRequest',
    id: req.id,
    pid: req.pid,
    name: req.name,
    as: req.as,
    at: req.createdAt,
  });
}

// Pedido de entrada (jogar ou assistir) em sala privada: fica pendente até o
// anfitrião responder com 'joinDecision'.
function addJoinRequest(room, ws, pid, name, as, now, char) {
  const req = { id: 'req-' + (++seq.req), pid, name, ws, as, char: cleanChar(char), createdAt: now };
  ws.pendingReq = req.id;
  ws.pendingRoom = room.code;
  room.joinRequests.set(req.id, req);
  send(ws, { t: 'requestSent', id: req.id, code: room.code, as });
  notifyHostOfRequest(room, req);
  broadcastRoom(room);
  return req;
}

function cancelPendingForWs(ws, notifyMsg) {
  const code = ws.pendingRoom;
  const id = ws.pendingReq;
  ws.pendingReq = null;
  ws.pendingRoom = null;
  if (!code || !id) return;
  const room = rooms.get(code);
  if (!room) return;
  const req = room.joinRequests.get(id);
  if (!req || req.ws !== ws) return;
  room.joinRequests.delete(id);
  if (notifyMsg) send(ws, notifyMsg);
  broadcastRoom(room);
}

function cancelRoomRequests(room, notifyMsg) {
  const list = [...room.joinRequests.values()];
  room.joinRequests.clear();
  for (const req of list) {
    if (!req.ws) continue;
    if (req.ws.pendingReq === req.id) {
      req.ws.pendingReq = null;
      req.ws.pendingRoom = null;
    }
    if (notifyMsg) send(req.ws, notifyMsg);
  }
}

function attachNewPlayer(room, ws, pid, name, now, char) {
  const p = addHuman(room, pid, name, ws, char);
  if (!p) return null;
  if (room.phase !== 'lobby') {
    p.waiting = true;
    p.inRound = false;
    p.alive = false;
  }
  attachWs(ws, room, p);
  send(ws, joinedPayload(room, p));
  broadcastRoom(room);
  if (room.phase !== 'lobby') sendStateTo(ws, room, now);
  return p;
}

function removePlayer(room, p) {
  if (!room.players.has(p.id)) return;
  clearSwapRequestsFor(room, p.id);
  room.players.delete(p.id);
  if (room.hostId === p.id) {
    const humans = [...room.players.values()].filter((q) => !q.isBot);
    const next = humans.find((q) => q.connected) || humans[0] || null;
    room.hostId = next ? next.id : null;
  }
  const anyHuman = [...room.players.values()].some((q) => !q.isBot);
  if (!anyHuman) {
    rooms.delete(room.code);
    kickAllSpectators(room, 'ROOM_CLOSED', 'A sala foi encerrada.');
    cancelRoomRequests(room, { t: 'error', code: 'ROOM_CLOSED', msg: 'A sala foi encerrada.' });
    return;
  }
  if (room.phase !== 'lobby' && room.players.size < 2) {
    abortToLobby(room);
    return;
  }
  broadcastRoom(room);
}

function handleMessage(ws, msg, now) {
  switch (msg.t) {
    case 'create': {
      if (ws.roomCode) return;
      const pid = cleanPid(msg.pid) || newPid();
      const name = cleanName(msg.name);
      const room = createRoom(makeCode(), msg.settings);
      const p = addHuman(room, pid, name, ws, cleanChar(msg.char));
      attachWs(ws, room, p);
      send(ws, joinedPayload(room, p));
      broadcastRoom(room);
      return;
    }

    case 'join': {
      if (ws.roomCode) return;
      const code = normalizeCode(msg.room);
      const room = rooms.get(code);
      if (!room) {
        send(ws, { t: 'error', code: 'NO_ROOM', msg: 'Sala não encontrada. Confira o código ou crie uma nova sala.' });
        return;
      }
      const pid = cleanPid(msg.pid) || newPid();
      let p = room.players.get(pid);
      if (p && p.isBot) p = null;

      if (p) {
        // reconexão / nova aba com o mesmo id
        if (p.ws && p.ws !== ws) {
          try { p.ws.close(4001, 'Outra aba conectou'); } catch (_) { /* ignora */ }
        }
        p.ws = ws;
        p.connected = true;
        p.dcAt = 0;
        p.moveSeq = 0; // o cliente recomeça a numeração ao reconectar
        attachWs(ws, room, p);
        send(ws, joinedPayload(room, p));
        broadcastRoom(room);
        if (room.phase !== 'lobby') sendStateTo(ws, room, now);
        return;
      }

      if (!room.settings.allowJoin) {
        send(ws, { t: 'error', code: 'JOIN_BLOCKED', msg: 'A entrada de novos jogadores está bloqueada nesta sala.' });
        return;
      }
      if (room.players.size >= MAX_PLAYERS || freeSlot(room) === -1) {
        send(ws, { t: 'error', code: 'FULL', msg: 'Sala cheia (máximo 4 jogadores).' });
        return;
      }
      const name = cleanName(msg.name);
      const char = cleanChar(msg.char);
      if (room.settings.visibility === 'private') {
        if (ws.pendingReq) cancelPendingForWs(ws, null);
        addJoinRequest(room, ws, pid, name, 'player', now, char);
        return;
      }
      attachNewPlayer(room, ws, pid, name, now, char);
      return;
    }

    case 'spectate': {
      if (ws.roomCode) return;
      const code = normalizeCode(msg.room);
      const room = rooms.get(code);
      if (!room) {
        send(ws, { t: 'error', code: 'NO_ROOM', msg: 'Sala não encontrada.' });
        return;
      }
      const why = watchBlockReason(room);
      if (why) {
        send(ws, { t: 'error', code: why.code, msg: why.msg });
        return;
      }
      if (room.settings.visibility === 'private') {
        if (ws.pendingReq) cancelPendingForWs(ws, null);
        addJoinRequest(room, ws, null, cleanName(msg.name), 'spectator', now);
        return;
      }
      addSpectator(room, ws, msg.name);
      return;
    }
  }

  // Demais mensagens exigem um jogador já conectado a uma sala.
  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  if (!room) return;

  // Espectador só pode sair.
  if (ws.role === 'spectator') {
    if (msg.t === 'leave') {
      detachSpectator(ws);
      broadcastRoom(room);
      send(ws, { t: 'left' });
    }
    return;
  }

  const p = room.players.get(ws.pid);
  if (!p || p.isBot || p.ws !== ws) return;

  switch (msg.t) {
    case 'leave': {
      // Numa partida em que só há bots além deste jogador, sair da partida
      // não fecha a sala: o jogador volta ao lobby com os bots (mantém a vaga
      // e o posto de anfitrião). Para fechar a sala, sai de novo pelo lobby.
      if (room.phase !== 'lobby') {
        const onlyBotsLeft = [...room.players.values()].every((q) => q.id === p.id || q.isBot);
        if (onlyBotsLeft) {
          abortToLobby(room);
          return;
        }
      }
      ws.roomCode = null;
      ws.pid = null;
      p.ws = null;
      removePlayer(room, p);
      return;
    }

    case 'addBot': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      if (room.players.size >= MAX_PLAYERS) {
        send(ws, { t: 'error', msg: 'A sala já está cheia.' });
        return;
      }
      const wantSlot = Number.isInteger(msg.slot) ? msg.slot : undefined;
      if (wantSlot !== undefined && [...room.players.values()].some((q) => q.slot === wantSlot)) {
        send(ws, { t: 'error', msg: 'Essa vaga já está ocupada.' });
        return;
      }
      const added = addBot(room, { slot: wantSlot, level: msg.difficulty || msg.level });
      if (!added) {
        send(ws, { t: 'error', msg: 'Não há vaga livre para o bot.' });
        return;
      }
      broadcastRoom(room);
      return;
    }

    case 'removeBot': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      const bot = room.players.get(String(msg.id));
      if (bot && bot.isBot) {
        clearSwapRequestsFor(room, bot.id);
        room.players.delete(bot.id);
        broadcastRoom(room);
      }
      return;
    }

    // v1.5.3: o anfitrião pode remover um jogador humano da sala no lobby,
    // como já faz com os bots. O removido recebe 'kicked' e a vaga é liberada.
    case 'removePlayer': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      const target = room.players.get(String(msg.id));
      if (!target || target.isBot || target.id === p.id) return;
      const tws = target.ws;
      target.ws = null;
      target.connected = false;
      if (tws) {
        if (tws.roomCode === room.code) tws.roomCode = null;
        if (tws.pid === target.id) tws.pid = null;
        if (tws.role === 'player') tws.role = null;
        send(tws, { t: 'kicked', code: 'REMOVED', msg: 'Você foi removido da sala pelo anfitrião.' });
        try { tws.close(4002, 'Removido da sala'); } catch (_) { /* ignora */ }
      }
      removePlayer(room, target);
      return;
    }

    case 'setBotLevel': {
      // v1.4.2.6: clicar no ícone do bot (no card) troca a dificuldade dele sem
      // remover/recriar; qualquer jogador do lobby pode fazer isso.
      if (room.phase !== 'lobby') return;
      const bot = room.players.get(String(msg.id));
      if (!bot || !bot.isBot) return;
      const level = cleanBotLevel(msg.difficulty || msg.level);
      if (bot.botLevel === level) return;
      bot.botLevel = level;
      broadcastRoom(room);
      return;
    }

    case 'start': {
      if (room.hostId !== p.id || room.phase !== 'lobby') return;
      if (!MAP_REGISTRY.isMapId(room.settings.mapId)) {
        send(ws, { t: 'error', code: 'NO_MAP', msg: 'Escolha um mapa nas configurações da sala antes de iniciar a partida.' });
        return;
      }
      if (room.players.size < 2) {
        send(ws, { t: 'error', msg: 'Chame pelo menos mais um jogador (ou adicione um bot) para começar.' });
        return;
      }
      startMatch(room);
      return;
    }

    case 'rematch': {
      if (room.hostId !== p.id || room.phase !== 'matchEnd') return;
      if (room.players.size < 2) {
        abortToLobby(room);
        return;
      }
      startMatch(room);
      return;
    }

    case 'toLobby': {
      if (room.hostId !== p.id || room.phase !== 'matchEnd') return;
      abortToLobby(room);
      return;
    }

    case 'move': {
      if (room.phase !== 'playing' || !p.inRound || !p.alive) return;
      applyClientMove(room, p, msg, now);
      return;
    }

    case 'swapSlot': {
      if (!p.ws) return;
      requestSlotSwap(room, p, Number(msg.slot), now);
      return;
    }

    case 'swapDecision': {
      answerSlotSwap(room, p, msg);
      return;
    }

    case 'moveSlot': {
      // v1.4.2: arrastar um card para uma vaga livre (move) ou sobre outro
      // card (troca de lugar). O anfitrião arrasta qualquer card (o próprio,
      // o de outro jogador ou o de um bot); os demais só arrastam o próprio.
      if (room.phase !== 'lobby') {
        send(ws, { t: 'error', code: 'MOVE_LOBBY', msg: 'Só dá para mover os cards na sala de espera.' });
        return;
      }
      const target = room.players.get(String(msg.id));
      const slot = Number(msg.slot);
      if (!target || !Number.isInteger(slot) || slot < 0 || slot >= MAX_PLAYERS) return;
      if (room.hostId !== p.id && target.id !== p.id) {
        send(ws, { t: 'error', code: 'MOVE_HOST', msg: 'Só o anfitrião pode mover o card de outro jogador.' });
        return;
      }
      if (target.slot === slot) return;
      const occupant = [...room.players.values()].find((q) => q.slot === slot);
      if (occupant) {
        dragCardToOccupied(room, p, target, occupant, now);
        return;
      }
      if (movePlayerToSlot(room, target, slot)) {
        broadcastRoom(room);
        send(ws, { t: 'slotMoved', id: target.id, name: target.name, slot, color: target.color });
      }
      return;
    }

    case 'char': {
      if (room.phase !== 'lobby') {
        send(p.ws, { t: 'error', code: 'CHAR_LOBBY', msg: 'Escolha o personagem na sala de espera.' });
        return;
      }
      const next = cleanChar(msg.char);
      if (next === p.char) return;
      p.char = next;
      broadcastRoom(room);
      return;
    }

    case 'ability': {
      if (room.phase !== 'playing' || !p.inRound || !p.alive) return;
      const res = useAbility(room, p, msg, now);
      if (res && res.ok) {
        if (res.changed) broadcastState(room, now);
      } else if (res && !res.quiet) {
        send(p.ws, { t: 'abilityDenied', code: res.code || 'NO_ABILITY', msg: res.msg || 'Não foi possível usar a habilidade.' });
      }
      return;
    }

    case 'throw': {
      // v1.9: confirma o arremesso do Lançador na casa alvo (x, y). O servidor
      // valida/recua o alvo e só então inicia o voo e a recarga.
      const req = Number.isInteger(msg.req) && msg.req > 0 ? msg.req : null;
      if (room.phase !== 'playing' || !p.inRound || !p.alive) {
        send(p.ws, { t: 'throwDenied', req, code: 'NOT_PLAYING', msg: 'Não dá para lançar agora.' });
        return;
      }
      const res = confirmThrow(room, p, msg, now);
      if (res && res.ok) broadcastState(room, now);
      else send(p.ws, { t: 'throwDenied', req, code: (res && res.code) || 'NO_SPACE', msg: (res && res.msg) || 'Não foi possível lançar a bomba.' });
      return;
    }

    case 'bomb': {
      const req = Number.isInteger(msg.req) && msg.req > 0 ? msg.req : null;
      const deny = () => {
        if (req != null) send(p.ws, { t: 'bombDenied', req });
      };
      if (room.phase !== 'playing' || !p.inRound || !p.alive) {
        deny();
        return;
      }
      // O servidor é a autoridade: valida a bomba e a explosão. A bomba é
      // validada/plantada na hora (sem esperar o próximo tick) e confirmada no
      // snapshot imediato; o cliente a antecipa localmente (render + cooldown).
      if (placeBomb(room, p, now, req)) broadcastState(room, now);
      else deny();
      return;
    }

    case 'nuke': {
      // v1.5: lançamento do NUKE (segurar o botão por 0,45 s no cliente). O
      // servidor só valida (vivo, tem NUKE, slot padrão livre, alvo razoável).
      const req = Number.isInteger(msg.req) && msg.req > 0 ? msg.req : null;
      const deny = () => {
        if (req != null) send(p.ws, { t: 'bombDenied', req });
      };
      if (room.phase !== 'playing' || !p.inRound || !p.alive) {
        deny();
        return;
      }
      if (placeNuke(room, p, now, msg, req)) broadcastState(room, now);
      else deny();
      return;
    }

    case 'settings': {
      if (room.hostId !== p.id) return;
      const raw = msg.settings && typeof msg.settings === 'object' ? msg.settings : msg;
      const next = { ...room.settings };
      if (raw.visibility !== undefined) next.visibility = cleanVisibility(raw.visibility);
      if (raw.allowSpectators !== undefined) next.allowSpectators = raw.allowSpectators !== false;
      if (raw.allowJoin !== undefined) next.allowJoin = raw.allowJoin !== false;
      // Mapa e tempo limite só podem ser trocados no lobby (valem para a
      // próxima partida); durante a partida ficam travados no que começou.
      if (room.phase === 'lobby') {
        // No Render real o mapa bloqueado nunca entra (nem por pedido manual).
        if (raw.mapId !== undefined) next.mapId = roomMapId(raw.mapId);
        if (raw.timeLimitSec !== undefined) next.timeLimitSec = RULES.cleanTimeLimitSec(raw.timeLimitSec);
        if (raw.difficulty !== undefined) next.difficulty = RULES.cleanDifficulty(raw.difficulty);
      }
      const turnedOff = room.settings.allowSpectators && !next.allowSpectators;
      room.settings = next;
      if (turnedOff) {
        kickAllSpectators(room, 'WATCH_OFF', 'O anfitrião desativou os espectadores nesta sala.');
      }
      broadcastRoom(room);
      return;
    }

    case 'joinDecision': {
      if (room.hostId !== p.id) return;
      const req = room.joinRequests.get(String(msg.id));
      if (!req) return;
      room.joinRequests.delete(req.id);
      const rws = req.ws;
      if (rws) {
        if (rws.pendingReq === req.id) {
          rws.pendingReq = null;
          rws.pendingRoom = null;
        }
        if (rws.readyState !== 1) {
          broadcastRoom(room);
          return;
        }
      }
      const accept = msg.accept === true;
      if (!accept) {
        send(rws, {
          t: 'error',
          code: 'DENIED',
          msg: req.as === 'spectator'
            ? 'O anfitrião não autorizou a transmissão.'
            : 'O anfitrião não autorizou sua entrada na sala.',
        });
        broadcastRoom(room);
        return;
      }
      if (req.as === 'spectator') {
        const why = rws.roomCode ? { code: 'DENIED', msg: 'Não foi possível assistir agora.' } : watchBlockReason(room);
        if (why) {
          if (rws) send(rws, { t: 'error', code: why.code, msg: why.msg });
        } else {
          addSpectator(room, rws, req.name);
        }
        broadcastRoom(room);
        return;
      }
      if (rws.roomCode) {
        // já está em outra sala; apenas ignora
      } else if (!room.settings.allowJoin) {
        send(rws, { t: 'error', code: 'JOIN_BLOCKED', msg: 'A entrada de novos jogadores está bloqueada nesta sala.' });
      } else if (room.players.size >= MAX_PLAYERS || freeSlot(room) === -1) {
        send(rws, { t: 'error', code: 'FULL', msg: 'Sala cheia (máximo 4 jogadores).' });
      } else if (room.players.has(req.pid)) {
        send(rws, { t: 'error', code: 'DENIED', msg: 'Este nome de jogador já está em uso na sala.' });
      } else {
        attachNewPlayer(room, rws, req.pid, req.name, now, req.char);
      }
      broadcastRoom(room);
      return;
    }

    case 'rename': {
      // v1.9.3: nome (e foto de perfil) só podem ser trocados fora da partida.
      if (room.phase !== 'lobby') {
        send(ws, { t: 'error', code: 'RENAME_LOCKED', msg: 'Não dá para trocar nome ou foto durante a partida.' });
        return;
      }
      const name = cleanName(msg.name);
      if (name === p.name) return;
      p.name = name;
      broadcastRoom(room);
      if (room.phase === 'playing' || room.phase === 'roundEnd') broadcastState(room, now);
      return;
    }

    case 'ping': {
      send(ws, { t: 'pong' });
      return;
    }
  }
}

function handleClose(ws) {
  if (ws.role === 'spectator') {
    const code = ws.roomCode;
    detachSpectator(ws);
    const r = code ? rooms.get(code) : null;
    if (r) broadcastRoom(r);
    return;
  }
  cancelPendingForWs(ws, null);
  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  const pid = ws.pid;
  ws.roomCode = null;
  ws.pid = null;
  if (!room || !pid) return;
  const p = room.players.get(pid);
  if (!p || p.ws !== ws) return;
  p.ws = null;
  p.connected = false;
  p.dcAt = Date.now();
  p.inputDir = 0;
  p.tapDir = 0;
  p.tapUntil = 0;
  p.bombPressed = false;
  if (room.phase === 'lobby') {
    // Na sala de espera não há carência: desconectou, liberou a vaga na hora.
    ws.roomCode = null;
    ws.pid = null;
    removePlayer(room, p);
    return;
  }
  broadcastRoom(room);
}

module.exports = {
  attachWs,
  joinedPayload,
  normalizeCode,
  watchBlockReason,
  notifyHostOfRequest,
  addJoinRequest,
  cancelPendingForWs,
  cancelRoomRequests,
  attachNewPlayer,
  removePlayer,
  handleMessage,
  handleClose,
};
