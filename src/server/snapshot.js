'use strict';

const { MATCH_TARGET, getFuseMs } = require('./config.js');
const { bombCenter } = require('./nuke.js');
const { isSupercharged, playerPos, send, sortedPlayers, updateTemporaryBuffs } = require('./util.js');
const { arenaEventInfo } = require('./arena-info.js');


// ---------------------------------------------------------------------------
// Snapshot da rodada
// ---------------------------------------------------------------------------
function snapshot(room, now) {
  const mapStr = room.map ? room.map.map((row) => row.join('')).join('') : '';
  return {
    t: 'state',
    phase: room.phase,
    round: room.round,
    target: MATCH_TARGET,
    now,
    map: mapStr,
    players: sortedPlayers(room).map((p) => {
      updateTemporaryBuffs(room, p, now);
      const pos = playerPos(p);
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        char: p.char || 'robo',
        bot: p.isBot,
        botLevel: p.isBot ? p.botLevel : undefined,
        conn: p.connected,
        score: p.score,
        alive: p.alive,
        inRound: p.inRound,
        cx: p.cx,
        cy: p.cy,
        nx: p.nx,
        ny: p.ny,
        prog: p.prog,
        step: p.stepMs,
        // posição contínua em px (centro) — humanos andam por pixel; bots derivam da grade
        x: Math.round(pos.x * 100) / 100,
        y: Math.round(pos.y * 100) / 100,
        dir: p.dir,
        seq: p.moveSeq,
        // Bombas: 1 padrão (recarrega) + estoque de extras (+bomba, não recarrega)
        bombs: 1 + (p.extraBombs || 0),
        extra: p.extraBombs || 0,
        // v1.5: cargas de NUKE armadas (a próxima bomba padrão vira NUKE)
        nuke: p.nuke || 0,
        active: p.activeBombs,
        activeDefault: p.activeDefault || 0,
        // Poderes temporários: range/speed efetivos e tempo restante (ms)
        range: p.range,
        rangeLeft: p.rangeUntil ? Math.max(0, p.rangeUntil - now) : 0,
        speed: p.speed,
        speedLeft: p.speedUntil ? Math.max(0, p.speedUntil - now) : 0,
        // Habilidade ativa
        abilityCd: Math.max(0, (p.abilityReadyAt || 0) - now),
        shieldLeft: p.shieldUntil ? Math.max(0, p.shieldUntil - now) : 0,
        // v1.8: Raio da Arena Voltaica — Supercharged/Shock/Atordoamento
        supercharged: isSupercharged(p, now)
          ? {
              left: Math.max(0, p.superchargedUntil - now),
              total: p.superchargedTotal,
              potency: p.superchargedPotency,
            }
          : null,
        boltCdLeft: p.boltCdUntil && now < p.boltCdUntil ? Math.max(0, p.boltCdUntil - now) : 0,
        stunLeft: p.stunUntil && now < p.stunUntil ? Math.max(0, p.stunUntil - now) : 0,
        shockLeft: p.shockUntil && now < p.shockUntil ? Math.max(0, p.shockUntil - now) : 0,
        shockSlow: p.shockUntil && now < p.shockUntil ? p.shockSlow : 0,
        dazeLeft: p.dazeUntil && now < p.dazeUntil ? Math.max(0, p.dazeUntil - now) : 0,
        dazeSlow: p.dazeUntil && now < p.dazeUntil ? p.dazeSlow : 0,
        freezing: !!p.frozenBombId,
        // v1.9: Lançador — bomba segurada na mira (CD da bomba via activeDefault)
        aimBombId: p.aimBombId || 0,
        // v1.9: Lançador — CD de plantar travado pelo arremesso (ms restantes;
        // no voo fica acima de getFuseMs() = 100% travado e no pouso começa a andar)
        plantLockLeft: p.plantLockUntil ? Math.max(0, p.plantLockUntil - now) : 0,
        // v1.4.1: epoch de teleporte — quando muda, o cliente adota a posição do
        // servidor na hora (corrige o Salto Arcano que ficava preso no lugar antigo).
        tp: p.teleportSeq || 0,
      };
    }),
    bombs: room.bombs.map((b) => {
      const frozen = !!b.frozenUntil && b.frozenUntil > now;
      const cen = bombCenter(b);
      return {
        id: b.id,
        x: b.x,
        y: b.y,
        // v2: centro exato em px (o NUKE guarda o ponto capturado no
        // lançamento; a bomba comum fica no meio da casa). O cliente usa
        // ex/ey para desenhar a queda, o círculo e o estouro no pixel certo.
        ex: Math.round(cen.ex * 100) / 100,
        ey: Math.round(cen.ey * 100) / 100,
        left: Math.max(0, b.explodeAt - now),
        fuseMs: b.fuseMs || getFuseMs(),
        range: b.range,
        owner: b.ownerId,
        req: b.req != null ? b.req : undefined,
        kind: b.kind || 'default',
        char: b.char || (b.owner && b.owner.char) || 'robo',
        frozen,
        frozenLeft: frozen ? Math.max(0, b.frozenUntil - now) : 0,
        // v1.9: Lançador — bomba na mão de um jogador / em voo até a casa de pouso
        held: b.heldBy || 0,
        thrower: b.thrownBy || 0,
        flying: b.flying
          ? {
              fx: Math.round(b.flying.fromX * 100) / 100,
              fy: Math.round(b.flying.fromY * 100) / 100,
              tx: b.flying.toX,
              ty: b.flying.toY,
              left: Math.max(0, b.flying.landAt - now),
              dur: b.flying.dur,
            }
          : undefined,
      };
    }),
    flames: room.flames.map((f) => ({ x: f.x, y: f.y, left: Math.max(0, f.until - now), char: f.char || 'robo' })),
    powerups: room.powerups.map((u) => ({ x: u.x, y: u.y, k: u.k })),
    // Projéteis do Revenante (Tiro Desintegrador): só aparece quando há algum
    // em voo, para manter o snapshot idêntico sem Revenante em campo.
    projectiles: room.projectiles && room.projectiles.length
      ? room.projectiles.map((pr) => ({
          id: pr.id,
          x: Math.round(pr.x * 100) / 100,
          y: Math.round(pr.y * 100) / 100,
          dir: pr.dir,
          owner: pr.ownerId,
          at: pr.at,
          // v2.1.1: velocidade/alcance efetivos do disparo (buff de +velocidade
          // e +alcance do Revenante no momento do tiro) para a previsão local.
          speed: pr.speed,
          maxDist: pr.maxDist,
        }))
      : undefined,
    winnerId: room.winnerId,
    championId: room.championId,
    lastRoundReason: room.lastRoundReason || null,
    nextIn: room.nextRoundAt != null ? Math.max(0, room.nextRoundAt - now) : null,
    event: room.phase === 'playing' ? arenaEventInfo(room, now) : null,
    fx: room.fx.length ? room.fx : undefined,
  };
}

function broadcastState(room, now) {
  if (!room.map) return;
  const snap = snapshot(room, now);
  room.fx = [];
  const data = JSON.stringify(snap);
  for (const p of room.players.values()) {
    if (!p.isBot && p.ws && p.ws.readyState === 1) {
      try { p.ws.send(data); } catch (_) { /* ignora */ }
    }
  }
  for (const sp of room.spectators.values()) {
    if (sp.ws && sp.ws.readyState === 1) {
      try { sp.ws.send(data); } catch (_) { /* ignora */ }
    }
  }
}

function sendStateTo(ws, room, now) {
  if (!room.map) return;
  send(ws, snapshot(room, now));
}

module.exports = {
  snapshot,
  broadcastState,
  sendStateTo,
};
