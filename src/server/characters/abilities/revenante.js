'use strict';

// Revenante — Tiro Desintegrador: projétil ciano que viaja em linha reta até
// atingir o primeiro alvo: tijolo, bomba comum ou congelada são desintegrados
// (a NUKE é atravessada sem colisão; bombas extras são imunes e só recebem
// impacto); personagem atingido fica atordoado por 1 s, perde buffs/efeitos
// ativos (Supercharged/Campo de Força, Toque Congelante, mira do Lançador) e
// tem a habilidade especial e a bomba (recarga) bloqueadas, com a animação
// de desintegração no cliente, sem fade-out; paredes, bordas e o limite de
// alcance só geram impacto.
const { COLS, HALF, ROWS, TILE, T_WALL, T_BRICK, getFuseMs } = require('../../config.js');
const { CHARS, cleanChar } = require('../../characters.js');
const { dirDelta, isDefaultSlot, stepMsForPlayer } = require('../../util.js');
const { bombAt, destroyBrick } = require('../../bombs.js');
const { bombCenter } = require('../../nuke.js');
const { seq } = require('../../state.js');
const registry = require('../registry.js');

const REV_SPAWN_AHEAD = 30; // px a partir do centro da casa do atirador (além da borda de 24 px)
const REV_SUBSTEP = 4;      // px por sub-amostra de colisão
const CHAR_HIT_PAD = 5;     // folga da caixa do personagem (HALF + 5)
const REV_STUN_MS = 1000;   // personagem atingido fica atordoado por 1 s
const REV_SPEED_DEFAULT = 0.25844; // px/ms (30% mais lento que 0,3692)
const REV_RANGE_DEFAULT = 5;       // casas (padrão do manifesto)
const REV_RANGE_PER_STACK = 1;     // +1 casa por carga de +alcance (p.range 1..4)
const REV_SPEED_PER_STACK = 0.2;   // +20% de velocidade por nível de +velocidade (p.speed 0..3)

function r2(v) { return Math.round(v * 100) / 100; }

// Alcance efetivo do tiro em casas: base do personagem + 1 casa por carga de
// +alcance ativa (p.range = 1 sem buff, até 4 com 3 acúmulos).
function shotRangeFor(p, cfg) {
  const base = cfg && cfg.range > 0 ? cfg.range : REV_RANGE_DEFAULT;
  const stacks = Math.max(0, (p && Number.isFinite(p.range) ? p.range : 1) - 1);
  return base + stacks * REV_RANGE_PER_STACK;
}

// Velocidade efetiva do projétil em px/ms: base do personagem × (1 + 0,2 por
// nível de +velocidade ativo).
function shotSpeedFor(p, cfg) {
  const base = cfg && cfg.speed > 0 ? cfg.speed : REV_SPEED_DEFAULT;
  const stacks = Math.max(0, p && Number.isFinite(p.speed) ? p.speed : 0);
  return base * (1 + REV_SPEED_PER_STACK * stacks);
}

// Libera a recarga do Toque Congelante quando uma bomba congelada some sem
// explodir (desintegrada pelo Tiro Desintegrador).
function releaseFrozenBomb(room, bomb, now) {
  if (!bomb || !bomb.frozenBy) return;
  const fowner = room.players.get(bomb.frozenBy);
  if (!fowner || fowner.frozenBombId !== bomb.id) return;
  const fdef = registry.getCharacter(cleanChar(fowner.char));
  if (fdef && typeof fdef.onOwnBombExploded === 'function') {
    fdef.onOwnBombExploded(room, fowner, bomb, now);
  } else {
    fowner.frozenBombId = 0;
    fowner.abilityReadyAt = now + (CHARS.neve ? CHARS.neve.cooldownMs : 5000);
  }
}

function destroyBombByShot(room, bomb, now) {
  const bi = room.bombs.indexOf(bomb);
  if (bi === -1) return false;
  room.bombs.splice(bi, 1);
  if (bomb.heldBy) {
    const hp = room.players.get(bomb.heldBy);
    if (hp && hp.aimBombId === bomb.id) hp.aimBombId = 0;
  }
  if (bomb.owner && !bomb.thiefDetached) {
    bomb.owner.activeBombs = Math.max(0, bomb.owner.activeBombs - 1);
    if (isDefaultSlot(bomb.kind)) bomb.owner.activeDefault = Math.max(0, (bomb.owner.activeDefault || 0) - 1);
  }
  releaseFrozenBomb(room, bomb, now);
  return true;
}

// Neutraliza o personagem atingido (v2.1.1): perde buffs e efeitos ativos
// (hook `onDisrupt` de cada personagem — Robô volta ao normal sem
// Supercharged/Campo de Força; Neve solta a bomba congelada), a habilidade
// especial entra em recarga cheia (cooldownMs do personagem) e a bomba
// padrão entra em recarga: o CD de plantar fica travado pelo tempo do pavio
// (mesmo bloqueio usado pelo Lançador), impedindo plantar padrão, extra ou
// NUKE até recarregar.
function disruptCharacter(room, q, now) {
  const cid = cleanChar(q.char);
  const cdef = registry.getCharacter(cid);
  if (cdef && typeof cdef.onDisrupt === 'function') {
    cdef.onDisrupt(room, q, now);
  } else if (cid === 'robo') {
    // Fallback sem registro (ex.: teste unitário direto da habilidade).
    q.superchargedUntil = 0;
    q.superchargedTotal = 0;
    q.superchargedAt = 0;
    q.superchargedPotency = 0;
    q.shieldUntil = 0;
    q.shieldUsed = false;
  } else if (cid === 'neve') {
    q.frozenBombId = 0;
  }
  const ccfg = CHARS[cid] || {};
  const cdMs = Number.isFinite(ccfg.cooldownMs) && ccfg.cooldownMs > 0 ? ccfg.cooldownMs : 5000;
  q.abilityReadyAt = Math.max(q.abilityReadyAt || 0, now + cdMs);
  const reloadMs = Math.max(0, getFuseMs());
  q.plantLockUntil = Math.max(q.plantLockUntil || 0, now + reloadMs);
  q.stepMs = stepMsForPlayer(q, now);
}

// Personagem atingido: não morre — fica atordoado por 1 s (mesmo efeito de
// parada do stun do Shock, sem a lentidão), é neutralizado (buffs/habilidade/
// bomba em recarga) e recebe a animação de desintegração no cliente (sem
// fade-out: o personagem continua desenhado).
function stunCharacter(room, q, proj, now) {
  if (!q || !q.alive) return;
  const until = now + REV_STUN_MS;
  q.stunUntil = Math.max(q.stunUntil || 0, until);
  q.inputDir = 0;
  q.tapDir = 0;
  q.tapUntil = 0;
  q.bombPressed = false;
  if (q.aimBombId) {
    // require tardio evita ciclo movement.js -> abilities/index.js -> revenante.js
    require('../../abilities/throw.js').dropHeldBomb(room, q, now);
  }
  disruptCharacter(room, q, now);
  // stopPlayer(q)
  q.nx = q.cx;
  q.ny = q.cy;
  q.prog = 0;
  if (q.isBot && q.ai) {
    q.ai.nukeHold = null;
    q.ai.nukeArmedAt = 0;
    q.ai.shieldPending = 0;
  }
  room.fx.push({
    k: 'revDisintegrate', target: 'char', pid: proj.id, id: q.id,
    x: r2(q.x), y: r2(q.y), dir: q.dir, char: cleanChar(q.char),
    bot: !!q.isBot, botLevel: q.isBot ? q.botLevel : undefined, at: now,
  });
}

// Ponto de contato na face da casa (cx, cy) atingida por um projétil retilíneo.
function facePoint(proj, cx, cy) {
  if (proj.dx > 0) return { x: cx * TILE, y: proj.y };
  if (proj.dx < 0) return { x: (cx + 1) * TILE, y: proj.y };
  if (proj.dy > 0) return { x: proj.x, y: cy * TILE };
  return { x: proj.x, y: (cy + 1) * TILE };
}

// Verifica o que o projétil atingiu na posição atual. Devolve o alvo ou null.
function collideAt(room, proj) {
  const cx = Math.floor(proj.x / TILE);
  const cy = Math.floor(proj.y / TILE);
  if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) {
    let x = proj.x, y = proj.y;
    if (cx < 0) x = 0; else if (cx >= COLS) x = COLS * TILE;
    if (cy < 0) y = 0; else if (cy >= ROWS) y = ROWS * TILE;
    return { target: 'edge', x, y };
  }
  const tile = room.map[cy][cx];
  if (tile === T_WALL) {
    const p = facePoint(proj, cx, cy);
    return { target: 'wall', x: p.x, y: p.y };
  }
  if (tile === T_BRICK) {
    const p = facePoint(proj, cx, cy);
    return { target: 'brick', x: p.x, y: p.y, cx, cy };
  }
  const bomb = bombAt(room, cx, cy);
  // v2: a NUKE não tem colisão com o Tiro Desintegrador — o projétil passa
  // através dela (sem impacto e sem destruir) e segue para o que estiver
  // atrás. Bomba extra é imune e para o projétil (só impacto).
  if (bomb && bomb.kind !== 'nuke') {
    const cen = bombCenter(bomb);
    const immune = bomb.kind === 'extra';
    return { target: 'bomb', x: cen.ex, y: cen.ey, bomb, immune };
  }
  for (const q of room.players.values()) {
    if (q.id === proj.ownerId) continue;
    if (!q.inRound || !q.alive) continue;
    const qcx = Math.floor(q.x / TILE), qcy = Math.floor(q.y / TILE);
    const sameCell = qcx === cx && qcy === cy;
    const inBox = Math.abs(q.x - proj.x) <= HALF + CHAR_HIT_PAD && Math.abs(q.y - proj.y) <= HALF + CHAR_HIT_PAD;
    if (sameCell || inBox) return { target: 'char', x: q.x, y: q.y, q };
  }
  return null;
}

function resolveHit(room, proj, now, hit) {
  const target = hit.target;
  room.fx.push({
    k: 'revHit', pid: proj.id, x: r2(hit.x), y: r2(hit.y), dir: proj.dir, target, at: now,
  });
  if (target === 'brick') {
    const { cx, cy } = hit;
    room.fx.push({
      k: 'revDisintegrate', target: 'brick', pid: proj.id, x: cx, y: cy,
      cx: (cx + 0.5) * TILE, cy: (cy + 0.5) * TILE, at: now,
    });
    destroyBrick(room, cx, cy, now);
  } else if (target === 'bomb') {
    if (hit.immune) return; // NUKE/extra: só impacto, a bomba continua intacta
    const bomb = hit.bomb;
    const cen = bombCenter(bomb);
    const frozen = !!(bomb.frozenUntil && bomb.frozenUntil > now);
    const bchar = bomb.char || (bomb.owner && bomb.owner.char) || 'robo';
    if (destroyBombByShot(room, bomb, now)) {
      room.fx.push({
        k: 'revDisintegrate', target: 'bomb', pid: proj.id, x: bomb.x, y: bomb.y,
        cx: r2(cen.ex), cy: r2(cen.ey), char: cleanChar(bchar), frozen, at: now,
      });
    }
  } else if (target === 'char') {
    stunCharacter(room, hit.q, proj, now);
  }
}

// Avança todos os projéteis do Revenante no tick: colisão por sub-amostras de
// até 4 px, impacto em todos os alvos e desintegração do primeiro atingido.
function updateRevProjectiles(room, now) {
  const list = room.projectiles;
  if (!list || !list.length) return;
  for (let i = list.length - 1; i >= 0; i--) {
    const proj = list[i];
    const last = proj.lastAt != null ? proj.lastAt : proj.at;
    let dt = now - last;
    if (!(dt > 0)) continue;
    if (dt > 200) dt = 200;
    proj.lastAt = now;
    const speed = proj.speed > 0 ? proj.speed : REV_SPEED_DEFAULT;
    let budget = Math.min(speed * dt, Math.max(0, proj.maxDist - proj.traveled));
    let done = false;
    while (budget > 1e-6 && !done) {
      const step = Math.min(REV_SUBSTEP, budget);
      budget -= step;
      proj.x += proj.dx * step;
      proj.y += proj.dy * step;
      proj.traveled += step;
      const hit = collideAt(room, proj);
      if (hit) {
        resolveHit(room, proj, now, hit);
        done = true;
      } else if (proj.traveled >= proj.maxDist - 1e-6) {
        resolveHit(room, proj, now, { target: 'range', x: proj.x, y: proj.y });
        done = true;
      }
    }
    if (!done && proj.traveled >= proj.maxDist - 1e-6) {
      resolveHit(room, proj, now, { target: 'range', x: proj.x, y: proj.y });
      done = true;
    }
    if (done) {
      const idx = list.indexOf(proj);
      if (idx !== -1) list.splice(idx, 1);
    }
  }
}

module.exports = {
  id: 'railshot',
  use(api, { room, p, now, dir, cfg }) {
    if (now < (p.abilityReadyAt || 0)) {
      return {
        ok: false, code: 'COOLDOWN',
        msg: `Habilidade recarregando (${Math.ceil((p.abilityReadyAt - now) / 1000)} s).`,
      };
    }
    const [dx, dy] = dirDelta(dir);
    const [cx, cy] = api.nearestCell(p);
    const sx = (cx + 0.5) * TILE + dx * REV_SPAWN_AHEAD;
    const sy = (cy + 0.5) * TILE + dy * REV_SPAWN_AHEAD;
    const id = ++seq.proj;
    const speed = shotSpeedFor(p, cfg);
    const maxDist = Math.max(1, shotRangeFor(p, cfg)) * TILE;
    p.dir = dir;
    p.abilityReadyAt = now + cfg.cooldownMs;
    room.projectiles.push({
      id, x: sx, y: sy, dir, dx, dy,
      ownerId: p.id, at: now, lastAt: now,
      speed, maxDist, traveled: 0,
    });
    room.fx.push({ k: 'revShoot', id: p.id, pid: id, x: r2(p.x), y: r2(p.y), dir, at: now });
    room.fx.push({ k: 'revCharge', id: p.id, at: now });
    return { ok: true, changed: true };
  },
  updateRevProjectiles,
  shotRangeFor,
  shotSpeedFor,
};
