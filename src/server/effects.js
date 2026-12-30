'use strict';

// Explosões, chamas, morte e efeitos do Raio. As regras específicas de cada
// personagem (Robô: Campo de Força/Supercharged/Shock; Neve: recarga do Toque
// Congelante) vivem nos handlers de src/server/characters/abilities/ e são
// chamadas por hooks do registro — este módulo só conhece o fluxo genérico.

const { FLAME_MS, TILE, T_BRICK, T_WALL } = require('./config.js');
const { NUKE_RADIUS, bombCenter, nukeBlastCellsAt } = require('./nuke.js');
const { CHARS, cleanChar } = require('./characters.js');
const { dirDelta, isDefaultSlot, key, playerPos, traceBot, updateTemporaryBuffs } = require('./util.js');
const { boxCells, stopPlayer } = require('./movement.js');
const { bombAt, destroyBrick } = require('./bombs.js');
const { dropHeldBomb } = require('./abilities/throw.js');
const { rules: RULES } = require('../../shared');
const registry = require('./characters/registry.js');
require('./characters/abilities/index.js');

const flameApi = { traceBot, stopPlayer };

// Shock (não-Robôs): stun sem ações + lentidão (× p) com multiplicador
// 1 − 0,5p; ambos contados a partir do impacto e renovados por um novo raio
// (não acumulam). Normal: stun 1 s × p e lentidão 3 s × p. Modo difícil
// (`room.settings.difficulty === 'hard'`): stun 2 s × p e lentidão 5 s × p.
// Personagens com hook `immuneToBolt` (Robô fora do CD) não levam Shock.
function applyShock(room, p, potency, now) {
  if (!p || !p.inRound || !p.alive) return;
  const def = registry.getCharacter(cleanChar(p.char));
  if (def && typeof def.immuneToBolt === 'function' && def.immuneToBolt(p, now)) return;
  const hard = !!(room && room.settings && room.settings.difficulty === 'hard');
  const stunMs = hard ? RULES.BOLT_HARD_STUN_MS : RULES.BOLT_STUN_MS;
  const shockMs = hard ? RULES.BOLT_HARD_SHOCK_MS : RULES.BOLT_SHOCK_MS;
  const pot = Math.max(0, Math.min(1, Number(potency) || 0));
  p.stunUntil = now + stunMs * pot;
  p.shockUntil = now + shockMs * pot;
  p.shockSlow = RULES.BOLT_SHOCK_SLOW * pot;
  p.inputDir = 0;
  p.tapDir = 0;
  p.tapUntil = 0;
  p.bombPressed = false;
  // v1.9: Shock no meio da mira solta a bomba na casa atual, sem CD.
  if (room && p.aimBombId) dropHeldBomb(room, p, now);
  if (p.isBot && p.ai) {
    p.ai.nukeHold = null;
    p.ai.nukeArmedAt = 0;
    p.ai.shieldPending = 0;
  }
  updateTemporaryBuffs(room, p, now);
}

// v1.9: raio na casa alvo é letal para não-Robôs e para o Robô durante o CD
// para receber raio (nesse CD ele é como qualquer outro personagem).
function killByBolt(room, p, now) {
  if (!p || !p.alive) return;
  p.alive = false;
  p.inputDir = 0;
  if (room) {
    if (p.aimBombId) dropHeldBomb(room, p, now);
  }
  const pos = playerPos(p);
  const dx = Math.floor(pos.x / TILE), dy = Math.floor(pos.y / TILE);
  stopPlayer(p);
  room.fx.push({ k: 'die', x: dx, y: dy, color: p.color, id: p.id, cause: 'bolt' });
  traceBot(room, { t: 'die', id: p.id, at: now, x: pos.x, y: pos.y, by: null, kind: 'bolt', boom: null, self: false });
}

function processExplosions(room, now) {
  const queue = room.bombs.filter((b) => b.explodeAt <= now);
  while (queue.length) {
    const bomb = queue.shift();
    if (bomb.exploding) continue;
    const bi = room.bombs.indexOf(bomb);
    if (bi === -1) continue;
    bomb.exploding = true;
    room.bombs.splice(bi, 1);
    // v1.9: bomba na mão de quem mira que explode solta a mira do portador.
    if (bomb.heldBy) {
      const hp = room.players.get(bomb.heldBy);
      if (hp && hp.aimBombId === bomb.id) hp.aimBombId = 0;
    }
    // Bomba roubada pela borboleta já liberou o slot do dono ao ser pega
    // (thiefDetached); não desconta duas vezes quando explode depois.
    if (bomb.owner && !bomb.thiefDetached) {
      bomb.owner.activeBombs = Math.max(0, bomb.owner.activeBombs - 1);
      if (isDefaultSlot(bomb.kind)) bomb.owner.activeDefault = Math.max(0, (bomb.owner.activeDefault || 0) - 1);
    }
    // v1.4.1: a recarga do Toque Congelante só começa quando a bomba congelada
    // explode (hook do personagem que congelou; fallback histórico do Neve).
    if (bomb.frozenBy) {
      const fowner = room.players.get(bomb.frozenBy);
      if (fowner && fowner.frozenBombId === bomb.id) {
        const fdef = registry.getCharacter(cleanChar(fowner.char));
        if (fdef && typeof fdef.onOwnBombExploded === 'function') {
          fdef.onOwnBombExploded(room, fowner, bomb, now);
        } else {
          fowner.frozenBombId = 0;
          fowner.abilityReadyAt = now + CHARS.neve.cooldownMs;
        }
      }
    }
    const bchar = bomb.char || (bomb.owner && bomb.owner.char) || 'robo';

    const cells = [];
    const chained = (x, y) => {
      const other = bombAt(room, x, y);
      if (!other || other.exploding) return;
      // Reação em cadeia: a bomba atingida explode na hora (mesmo congelada).
      other.explodeAt = now;
      other.frozenUntil = 0;
      if (!other.queued) {
        other.queued = true;
        queue.push(other);
      }
    };
    if (bomb.kind === 'nuke') {
      // v2: NUKE cobre o círculo medido do centro exato (ex, ey em px) — o
      // ponto onde o lançamento começou — até o centro de cada casa, com raio
      // 2 + 0,25 por carga de +alcance capturada no lançamento. Paredes fixas e
      // limites ficam de fora; tijolos são destruídos e bombas no círculo
      // entram em reação em cadeia.
      const cen = bombCenter(bomb);
      for (const [x, y] of nukeBlastCellsAt(cen.ex, cen.ey, bomb.range || NUKE_RADIUS, room.map)) {
        const tile = room.map[y][x];
        if (tile === T_BRICK) {
          cells.push([x, y]);
          destroyBrick(room, x, y, now);
          continue;
        }
        cells.push([x, y]);
        chained(x, y);
      }
    } else {
      cells.push([bomb.x, bomb.y]);
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        for (let i = 1; i <= bomb.range; i++) {
          const x = bomb.x + dx * i;
          const y = bomb.y + dy * i;
          const tile = room.map[y][x];
          if (tile === T_WALL) break;
          if (tile === T_BRICK) {
            cells.push([x, y]);
            destroyBrick(room, x, y, now);
            break;
          }
          cells.push([x, y]);
          const other = bombAt(room, x, y);
          if (other && !other.exploding) {
            chained(x, y);
            break;
          }
        }
      }
    }

    const boomCen = bombCenter(bomb);
    room.fx.push({
      k: 'boom', x: bomb.x, y: bomb.y, ex: boomCen.ex, ey: boomCen.ey,
      range: bomb.range, char: bchar, owner: bomb.ownerId, kind: bomb.kind,
    });
    traceBot(room, {
      t: 'explode', bomb: bomb.id, kind: bomb.kind || 'default', owner: bomb.ownerId,
      x: bomb.x, y: bomb.y, ex: boomCen.ex, ey: boomCen.ey, range: bomb.range, cells: cells.length, at: now,
    });
    for (const [x, y] of cells) {
      room.flames.push({ x, y, until: now + FLAME_MS, created: now, char: bchar, owner: bomb.ownerId, boom: bomb.id, kind: bomb.kind || 'default' });
    }
  }
}

function killCheck(room, now) {
  const active = room.flames.filter((f) => f.until > now);
  if (active.length) {
    const byCell = new Map();
    for (const f of active) {
      const k = key(f.x, f.y);
      let list = byCell.get(k);
      if (!list) { list = []; byCell.set(k, list); }
      list.push(f);
    }
    for (const p of room.players.values()) {
      if (!p.inRound || !p.alive) continue;
      const pos = playerPos(p);
      const c = boxCells(pos.x, pos.y);
      const hits = [];
      for (let cy = c.t; cy <= c.b; cy++) {
        for (let cx = c.l; cx <= c.r; cx++) {
          const list = byCell.get(key(cx, cy));
          if (list) for (const f of list) hits.push(f);
        }
      }
      if (!hits.length) continue;
      // v1.4.1: as chamas da explosão já absorvida pelo Campo de Força não
      // ferem o Robô; qualquer outra explosão (nova) é letal.
      const grace = p.shieldGraceUntil && now <= p.shieldGraceUntil ? p.shieldGraceBoom : 0;
      let effective = grace ? hits.filter((f) => f.boom !== grace) : hits;
      // v1.8: chamas de explosões já absorvidas pelo Supercharged (corte/Nuke)
      // não ferem mais — mesmo depois de o efeito acabar.
      effective = effective.filter((f) => !superBoomGraceActive(p, f.boom != null ? f.boom : -1, now));
      if (!effective.length) continue;
      const dx = Math.floor(pos.x / TILE), dy = Math.floor(pos.y / TILE);
      const def = registry.getCharacter(cleanChar(p.char));
      // Estado inicial do personagem para este tick (ex.: Robô captura se está
      // Supercharged no instante do impacto).
      const guard = def && typeof def.flameGuard === 'function' ? def.flameGuard(p, now) : null;
      // Cada explosão é contada UMA vez por jogador, mesmo com vários focos.
      const seenBooms = new Set();
      for (const f of effective) {
        if (!p.alive) break;
        const boomId = f.boom != null ? f.boom : -1;
        if (seenBooms.has(boomId)) continue;
        seenBooms.add(boomId);
        // Hook do personagem: absorve/nega o dano desta explosão (Robô).
        if (def && typeof def.onFlameHit === 'function' &&
            def.onFlameHit(flameApi, guard, { room, p, now, flame: f, boomId, pos })) {
          continue;
        }
        p.alive = false;
        p.inputDir = 0;
        // v1.9: morrer mirando solta a bomba na casa atual (pavio preservado).
        if (p.aimBombId) dropHeldBomb(room, p, now);
        traceBot(room, {
          t: 'die', id: p.id, at: now, x: pos.x, y: pos.y,
          by: f.owner, kind: f.kind || null, boom: f.boom != null ? f.boom : null,
          self: f.owner === p.id,
        });
        stopPlayer(p);
        room.fx.push({ k: 'die', x: dx, y: dy, color: p.color, id: p.id });
        break;
      }
    }
    room.powerups = room.powerups.filter((u) => {
      const burned = active.some((f) => f.x === u.x && f.y === u.y && f.created > u.created);
      if (burned) room.fx.push({ k: 'burn', x: u.x, y: u.y });
      return !burned;
    });
  }
}

// A graça das chamas já absorvidas pelo Supercharged (superCutBooms) continua
// sendo um estado genérico de explosão: qualquer personagem que absorva uma
// chama pode registrá-la via `superBoomGraceSet`.
function superBoomGraceActive(p, boomId, now) {
  const m = p.superCutBooms;
  if (!(m instanceof Map)) return false;
  const until = m.get(boomId);
  if (until == null) return false;
  if (now <= until) return true;
  m.delete(boomId);
  return false;
}
function superBoomGraceSet(p, boomId, now) {
  if (!(p.superCutBooms instanceof Map)) p.superCutBooms = new Map();
  p.superCutBooms.set(boomId, now + FLAME_MS + 150);
}

module.exports = {
  superBoomGraceActive,
  superBoomGraceSet,
  applyShock,
  killByBolt,
  processExplosions,
  killCheck,
};
