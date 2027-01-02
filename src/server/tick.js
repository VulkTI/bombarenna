'use strict';

const { MATCH_TARGET, ROUND_DELAY_MS, TICK_MS } = require('./config.js');
const { cleanChar, randomOtherChar } = require('./characters.js');
const registry = require('./characters/registry.js');
require('./characters/abilities/index.js');
const { playerPos, updateTemporaryBuffs } = require('./util.js');
const { BOT_CHAR_SWAP_CHANCE } = require('./bots/traits.js');
const { updateArenaEvents } = require('./arena-bridge.js');
const { broadcastRoom } = require('./rooms.js');
const { abortToLobby, startRound } = require('./lifecycle.js');
const { killCheck, processExplosions } = require('./effects.js');
const { updateRevProjectiles } = require('./characters/abilities/revenante.js');
const { dropHeldBomb, sweepLancadorState, updateFlyingBombs } = require('./abilities.js');
const { broadcastState } = require('./snapshot.js');
const { updateBotContinuous } = require('./bots/think.js');


// ---------------------------------------------------------------------------
// Loop de jogo
// ---------------------------------------------------------------------------
function tickRoom(room, now) {
  const dt = Math.max(20, Math.min(70, now - (room.lastTick || now - TICK_MS)));
  room.lastTick = now;

  if (room.phase === 'playing') {
    // 0) buffs temporários: +alcance (10 s) e +velocidade (7 s) voltam ao base
    for (const p of room.players.values()) updateTemporaryBuffs(room, p, now);

    // 1) movimento: humanos são simulados no próprio cliente (mensagem 'move');
    // bots usam o mesmo núcleo contínuo por pixel, com IA de waypoints aqui.
    for (const p of room.players.values()) {
      if (p.isBot && p.inRound && p.alive) updateBotContinuous(room, p, now, dt);
    }

    // 1.5) v1.4.2: sem empurrão automático — o Boneco de Neve só empurra a
    // bomba congelada andando contra ela (tratado em applyClientMove/bump).

    // 2) chamas expiradas + pouso das bombas arremessadas + explosões
    room.flames = room.flames.filter((f) => f.until > now);
    updateFlyingBombs(room, now);
    processExplosions(room, now);
    // 2.5) projéteis do Revenante: voo, colisão e desintegração do alvo
    updateRevProjectiles(room, now);

    // 3) mortes e powerups queimados
    killCheck(room, now);

    // 3.2) Efeitos temporários que esgotaram o tempo limite (ex.: Campo de
    // Força do Robô sem ser estilhaçado) — hook `expireTimed` do personagem.
    for (const p of room.players.values()) {
      const def = registry.getCharacter(cleanChar(p.char));
      if (def && typeof def.expireTimed === 'function') def.expireTimed(room, p, now);
    }

    // 3.5) eventos da arena: fechamento em anéis e evento especial do mapa (com aviso)
    updateArenaEvents(room, now);
    // 3.6) v1.9: solta bombas na mão de quem morreu (ex.: anel) e limpa travas
    sweepLancadorState(room, now);

    // 4) fim de rodada? Último de pé vence; se o tempo limite (1–3 min) zerar
    // com 2+ jogadores vivos, a rodada termina em empate por tempo e CADA
    // SOBREVIVENTE ganha 1 ponto.
    const alive = [];
    for (const p of room.players.values()) if (p.inRound && p.alive) alive.push(p);
    const timedOut = alive.length > 1 && room.events && now >= room.events.limitAt;
    if (alive.length <= 1 || timedOut) {
      room.winnerId = !timedOut && alive.length === 1 ? alive[0].id : null;
      room.lastRoundReason = timedOut ? 'timeout' : room.winnerId ? 'lastAlive' : 'wipe';
      if (room.winnerId) alive[0].score += 1;
      if (timedOut) for (const p of alive) p.score += 1;
      const winner = room.winnerId ? room.players.get(room.winnerId) : null;
      // Campeão da partida: o vencedor da rodada ou, no empate por tempo, o
      // sobrevivente que bateu a meta (maior placar; empate desempata pela vaga).
      const champion = winner
        ? (winner.score >= MATCH_TARGET ? winner : null)
        : timedOut
          ? alive.filter((p) => p.score >= MATCH_TARGET).sort((a, b) => b.score - a.score || a.slot - b.slot)[0] || null
          : null;
      room.fx.push({ k: 'roundEnd', winnerId: room.winnerId, reason: room.lastRoundReason });
      for (const p of room.players.values()) {
        // v1.9: fim de rodada solta a bomba na mão (pavio preservado)
        if (p.aimBombId) dropHeldBomb(room, p, now);
        p.aimBombId = 0;
        p.inputDir = 0;
        p.tapDir = 0;
        p.tapUntil = 0;
        p.bombPressed = false;
      }
      if (champion) {
        room.phase = 'matchEnd';
        room.championId = champion.id;
        room.nextRoundAt = null;
        // v1.4.1: ao fim da partida cada bot tem chance de trocar de personagem.
        for (const p of room.players.values()) {
          if (!p.isBot) continue;
          if (Math.random() < BOT_CHAR_SWAP_CHANCE) {
            const next = randomOtherChar(p.char);
            if (next !== p.char) {
              // Efeitos transitórios são exclusivos de cada personagem (ex.:
              // Campo de Força do Robô): o hook `clearTransient` descarta o que
              // o próximo personagem não pode herdar.
              const oldDef = registry.getCharacter(cleanChar(p.char));
              if (oldDef && typeof oldDef.clearTransient === 'function') oldDef.clearTransient(p);
              p.char = next;
            }
          }
        }
      } else {
        room.phase = 'roundEnd';
        room.nextRoundAt = now + ROUND_DELAY_MS;
      }
      broadcastRoom(room);
      broadcastState(room, now);
      return;
    }

    broadcastState(room, now);
    return;
  }

  if (room.phase === 'roundEnd') {
    if (room.nextRoundAt != null && now >= room.nextRoundAt) {
      const humans = [...room.players.values()].filter((p) => p.connected || p.isBot).length;
      if (room.players.size < 2 || humans < 1) {
        abortToLobby(room);
      } else {
        startRound(room, now);
      }
    } else {
      broadcastState(room, now);
    }
    return;
  }

  if (room.phase === 'matchEnd') {
    // estado raramente necessário (overlay é montado no cliente); envia a cada ~500ms
    if (now - (room._lastEndBroadcast || 0) > 500) {
      room._lastEndBroadcast = now;
      broadcastState(room, now);
    }
  }
}

module.exports = {
  tickRoom,
};
