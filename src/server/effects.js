'use strict';

const { FLAME_MS, TILE, T_BRICK, T_WALL } = require('./config.js');
const { NUKE_RADIUS, bombCenter, nukeBlastCellsAt } = require('./nuke.js');
const { CHARS } = require('./characters.js');
const { dirDelta, isDefaultSlot, isRobotBoltLocked, isSupercharged, key, playerPos, traceBot, updateTemporaryBuffs } = require('./util.js');
const { boxCells, stopPlayer } = require('./movement.js');
const { bombAt, destroyBrick } = require('./bombs.js');
const { dropHeldBomb } = require('./abilities.js');
const { rules: RULES, maps: MAP_REGISTRY } = require('../../shared');


// ---------------------------------------------------------------------------
// Eventos da arena (módulo em src/server/arena-events.js)
// ---------------------------------------------------------------------------
// O cronograma vem de shared/rules.js (tempo limite da rodada): fechamento em
// anéis de T/3 a 2T/3 e evento especial do mapa (marcação com 2 s de aviso,
// 1ª em T/4, impactos até T − 3 s). Mapas sem evento especial só têm os anéis.
// Os eventos antigos de abertura de paredes fixas e de paredes azuis foram
// removidos por completo.
// v1.8: efeitos do Raio da Arena Voltaica usados pelo evento e pelas explosões.
function endSupercharged(p) {
  p.superchargedUntil = 0;
  p.superchargedTotal = 0;
  p.superchargedAt = 0;
  p.superchargedPotency = 0;
  // A graça das chamas (superCutBooms) permanece válida até expirar sozinha.
}

// v1.8: chamas da mesma explosão já absorvida pelo Supercharged (corte de 50%
// ou Nuke) não ferem o Robô, mesmo nos ticks seguintes e mesmo depois de o
// efeito acabar (ex.: Nuke que nega o dano e deixa o Robô atordoado).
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

// Shock (não-Robôs): stun sem ações + lentidão (× p) com multiplicador
// 1 − 0,5p; ambos contados a partir do impacto e renovados por um novo raio
// (não acumulam). Normal: stun 1 s × p e lentidão 3 s × p. Modo difícil
// (`room.settings.difficulty === 'hard'`): stun 2 s × p e lentidão 5 s × p.
function applyShock(room, p, potency, now) {
  if (!p || !p.inRound || !p.alive) return;
  // Robôs são imunes ao Shock, exceto durante o CD para receber raio: nesse
  // período o Robô é tratado como qualquer outro personagem (inclusive Shock).
  if ((p.char || 'robo') === 'robo' && !isRobotBoltLocked(p, now)) return;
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
  // v1.9: Shock no meio da mira do Lançador solta a bomba na casa atual, sem CD.
  if (room && p.aimBombId) dropHeldBomb(room, p, now);
  if (p.isBot && p.ai) {
    p.ai.nukeHold = null;
    p.ai.nukeArmedAt = 0;
    p.ai.shieldPending = 0;
  }
  updateTemporaryBuffs(room, p, now);
}

// Supercharged (Robô no alvo do raio): duração 6 s × p, velocidade 1 + 1,5p,
// CD/pavio −30%·p, imune a explosões (anel continua matando). Renova com
// duração cheia e potência do novo raio.
function applySupercharged(room, p, potency, now) {
  if (!p || !p.inRound || !p.alive) return;
  const pot = Math.max(0, Math.min(1, Number(potency) || 0));
  const total = RULES.BOLT_BASE_SUPERCHARGED_MS * pot;
  // Recarga em andamento do Campo de Força: restante × (1 − 0,3p).
  if (p.abilityReadyAt && p.abilityReadyAt > now) {
    const rem = p.abilityReadyAt - now;
    p.abilityReadyAt = now + rem * (1 - RULES.BOLT_CD_REDUCTION * pot);
  }
  p.superchargedUntil = now + total;
  p.superchargedTotal = total;
  p.superchargedAt = now;
  p.superchargedPotency = pot;
  // p.superCutBooms (graça das chamas já absorvidas) é preservado na renovação:
  // o mesmo boomId ainda queimando não corta o efeito de novo.
  p.stunUntil = 0;
  p.shockUntil = 0;
  p.shockSlow = 0;
  updateTemporaryBuffs(room, p, now);
}

// Corte de 50% do Supercharged: novoTotal = total/2; restante = novoTotal −
// decorrido; se ≤ 0 o efeito acaba na hora.
function cutSupercharged(room, p, now) {
  if (!p || !p.inRound || !p.alive) return;
  if (!isSupercharged(p, now)) return;
  const elapsed = Math.max(0, now - p.superchargedAt);
  const newTotal = p.superchargedTotal / 2;
  const remaining = newTotal - elapsed;
  if (remaining <= 0) {
    endSupercharged(p);
    updateTemporaryBuffs(room, p, now);
    return;
  }
  p.superchargedTotal = newTotal;
  p.superchargedUntil = now + remaining;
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

// Nuke em Robô Supercharged: dano negado, perde o Supercharged e recebe
// Atordoamento de 3 s (só velocidade): 1% + 19% × (1 − restante/total).
// v1.9: se o Campo de Força estiver ativo junto com o Supercharged, é o
// escudo que absorve o Nuke (ver killCheck): o Supercharged é preservado e
// não há Atordoamento. O escudo sozinho não absorve Nuke (o Robô morre).
function nukeHitSupercharged(room, p, now) {
  const total = p.superchargedTotal || 0;
  const elapsed = Math.max(0, now - p.superchargedAt);
  const rem = Math.max(0, total - elapsed);
  const frac = total > 0 ? Math.max(0, Math.min(1, rem / total)) : 0;
  const slow = RULES.NUKE_DAZE_MIN + (RULES.NUKE_DAZE_MAX - RULES.NUKE_DAZE_MIN) * (1 - frac);
  endSupercharged(p);
  p.dazeUntil = now + RULES.NUKE_DAZE_MS;
  p.dazeSlow = slow;
  updateTemporaryBuffs(room, p, now);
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
    // v1.9: bomba na mão do Lançador que explode solta a mira do portador.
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
    // v1.4.1: a recarga do Toque Congelante só começa quando a bomba congelada explode.
    if (bomb.frozenBy) {
      const fowner = room.players.get(bomb.frozenBy);
      if (fowner && fowner.frozenBombId === bomb.id) {
        fowner.frozenBombId = 0;
        fowner.abilityReadyAt = now + CHARS.neve.cooldownMs;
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
      const isRobo = (p.char || 'robo') === 'robo';
      // v1.8: se o Robô está Supercharged neste instante, TODAS as explosões
      // presentes são absorvidas (cada uma corta 50%; Nuke aplica Atordoamento).
      // Cada explosão é contada UMA vez por jogador, mesmo com vários focos.
      const superAtStart = isRobo && isSupercharged(p, now);
      const seenBooms = new Set();
      for (const f of effective) {
        if (!p.alive) break;
        const boomId = f.boom != null ? f.boom : -1;
        if (seenBooms.has(boomId)) continue;
        seenBooms.add(boomId);
        if (superAtStart) {
          // Grava a graça das chamas desta explosão (sobrevive ao fim do efeito).
          superBoomGraceSet(p, boomId, now);
          if (f.kind === 'nuke') {
            // v1.9: Supercharged + Campo de Força ativo: o escudo absorve o
            // Nuke e se estilhaça; o Supercharged é preservado e não há
            // Atordoamento (nega também os efeitos negativos do Nuke).
            if (p.shieldUntil && now < p.shieldUntil && !p.shieldUsed) {
              p.shieldUntil = 0;
              p.shieldUsed = true;
              p.shieldGraceBoom = boomId;
              p.shieldGraceUntil = now + FLAME_MS + 150;
              room.fx.push({ k: 'shieldBreak', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
              traceBot(room, { t: 'shieldBreak', id: p.id, at: now, boom: boomId });
            } else if (isSupercharged(p, now)) {
              // Nuke: dano negado, perde Supercharged e recebe Atordoamento.
              nukeHitSupercharged(room, p, now);
              traceBot(room, { t: 'nukeDaze', id: p.id, at: now, boom: boomId, dazeSlow: p.dazeSlow, dazeUntil: p.dazeUntil });
            }
            continue; // dano negado
          }
          // Explosão de bomba (própria/alheia): nega o dano e corta o total
          // pela metade (1× por explosão).
          if (isSupercharged(p, now)) {
            cutSupercharged(room, p, now);
            traceBot(room, { t: 'superCut', id: p.id, at: now, boom: boomId, total: p.superchargedTotal, until: p.superchargedUntil });
          }
          continue;
        }
        if (p.shieldUntil && now < p.shieldUntil && !p.shieldUsed && f.kind !== 'nuke') {
          // O Campo de Força absorve UMA explosão (exceto Nuke: escudo sozinho
          // não salva da Nuke) e se estilhaça; as demais explosões (inclusive
          // no mesmo instante) atingem o Robô.
          p.shieldUntil = 0;
          p.shieldUsed = true;
          p.shieldGraceBoom = boomId;
          p.shieldGraceUntil = now + FLAME_MS + 150;
          room.fx.push({ k: 'shieldBreak', x: p.cx, y: p.cy, px: pos.x, py: pos.y, id: p.id, char: 'robo' });
          traceBot(room, { t: 'shieldBreak', id: p.id, at: now, boom: boomId });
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

module.exports = {
  endSupercharged,
  superBoomGraceActive,
  superBoomGraceSet,
  applyShock,
  applySupercharged,
  cutSupercharged,
  killByBolt,
  nukeHitSupercharged,
  processExplosions,
  killCheck,
};
