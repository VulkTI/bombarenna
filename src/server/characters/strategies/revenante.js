'use strict';

// Estratégia de bot do Revenante (v2.1 — tiro tático):
//  - o Tiro Desintegrador desintegra tijolos/bombas comuns e atordoa/neutraliza
//    por 1 s o primeiro personagem atingido (remove Supercharged/Campo de Força,
//    põe habilidade e bomba em recarga); alcance/velocidade escalam com os
//    buffs +alcance/+velocidade do bot;
//  - prioridade de alvo: personagem que não consegue escapar da explosão
//    (abate com o stun) > personagem mirando bomba ou segurando NUKE (o stun
//    cancela a mira/carga) > tijolo (válido no início da rodada, para abrir
//    linha ou quando não há inimigo por perto). Quem só passa na linha não
//    leva tiro: a recarga é guardada para um abate ou interrupção de verdade;
//  - sem ficar parado mirando: atira assim que o alvo está na linha e continua
//    o movimento normal; a mira/deslocamento é cancelada assim que o perigo
//    começa;
//  - bomba comum/congelada na linha só é alvejada em emergência: quando o bot
//    está sem fuga a pé e a bomba o ameaça ou bloqueia a saída (ou quando a
//    bomba vai explodir antes de o projétil chegar, o tiro é guardado);
//  - deslocamento tático (revSeek) curto, por casas seguras e sem beco sem
//    saída, só enquanto a habilidade está pronta.
const { COLS, ROWS, TILE, T_EMPTY, T_WALL, T_BRICK } = require('../../config.js');
const { CHARS } = require('../../characters.js');
const { dirDelta, isSupercharged, stepMsForPlayer } = require('../../util.js');
const { bombAt } = require('../../bombs.js');
const { shotRangeFor, shotSpeedFor } = require('../abilities/revenante.js');
const { BOT_PREDICT_MS, botPerfect, botPrecisionOf } = require('../../bots/traits.js');
const { botFleeReplanMs } = require('../../bots/ai.js');
const {
  botBlindRadius, botSeesCell, botReachPath, botOpenNeighbors, botPredictPos,
  dangerMap, dangerAtBox, bombBlastCellSet, boxTouchesCellPx,
} = require('../../bots/danger.js');
const { botUseAbility } = require('../../bots/nuke.js');

const REV_SEEK_TTL_MS = 2600;       // tempo máximo se deslocando para abrir linha de tiro
const REV_SEEK_PATH_MAX = 3;        // no máximo 3 casas de deslocamento tático
const REV_SEEK_ENEMY_MAX = 7;       // só persegue alvo a até 7 casas (Manhattan)
const REV_DEFEND_RANGE = 5;         // em perigo, atordoa alvo alinhado a até 5 casas
const REV_PREFERRED_RANGE = 5;      // tiros normais só até 5 casas (menos tempo de voo)
const REV_OPENING_MS = 8000;        // início da rodada: tijolo vale como alvo
const REV_BRICK_SAFE_DIST = 4;      // sem inimigo a até 4 casas, quebrar tijolo é seguro
const REV_SEEK_LOOKAHEAD_MS = 3000; // procura linha só para alvo que vai explodir em breve
const REV_STUN_MS = 1000;           // espelha REV_STUN_MS da habilidade
const REV_STUN_MARGIN_MS = 160;     // folga de reação depois do stun
const REV_SPAWN_AHEAD = 30;         // espelha REV_SPAWN_AHEAD da habilidade (px)
const REV_TRAVEL_MARGIN_MS = 140;   // latência/tick na conta de chegada do projétil

// Tempo aproximado do projétil até entrar na casa do alvo a `dist` casas.
// `speed` deve ser a velocidade efetiva do tiro (shotSpeedFor com o +velocidade
// ativo do bot); sem ela, usa a velocidade base do manifesto.
function revTravelMs(dist, speed) {
  const s = speed > 0 ? speed : CHARS.revenante.speed;
  const px = Math.max(0, dist * TILE - REV_SPAWN_AHEAD);
  return s > 0 ? px / s : 0;
}

// Existe adversário vivo a até `maxDist` casas (Manhattan), respeitando a
// escuridão do Laboratório?
function revEnemyNear(room, p, now, maxDist) {
  const blind = botBlindRadius(room, p, now);
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
    const d = Math.abs(q.cx - p.cx) + Math.abs(q.cy - p.cy);
    if (d <= maxDist) return true;
  }
  return false;
}

// A explosão da bomba cobre a caixa do jogador?
function revBombCoversBox(room, bomb, x, y) {
  for (const k of bombBlastCellSet(room, bomb)) {
    const cut = k.indexOf(',');
    const cx = Number(k.slice(0, cut)), cy = Number(k.slice(cut + 1));
    if (boxTouchesCellPx(x, y, cx, cy)) return true;
  }
  return false;
}

// Procura um adversário vivo mais adiante no mesmo raio (mesma casa/linha),
// usado para pontuar o tijolo que, ao ser desintegrado, abre a linha de tiro.
function revEnemyBeyond(room, p, cx, cy, dir, fromStep, range, blind) {
  const [dx, dy] = dirDelta(dir);
  for (let i = fromStep; i <= range; i++) {
    const x = cx + dx * i, y = cy + dy * i;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
    if (blind > 0 && !botSeesCell(p, x, y, blind)) return false;
    const tile = room.map[y][x];
    if (tile === T_WALL) return false;
    if (tile === T_BRICK) continue; // vários tijolos na linha: o primeiro ainda abre caminho
    const bmid = bombAt(room, x, y);
    if (bmid && bmid.kind !== 'nuke') return false; // bomba na frente segura o tiro (NUKE é atravessada)
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      if (Math.floor(q.x / TILE) !== x || Math.floor(q.y / TILE) !== y) continue;
      if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
      return true;
    }
  }
  return false;
}

// O que o projétil disparado de (cx, cy) na direção `dir` atinge primeiro:
// personagem (prioridade máxima), bomba, tijolo (com bônus se houver um
// adversário atrás dele) ou nada (parede/borda/alcance).
function revScanFromCell(room, p, cx, cy, dir, range, blind) {
  const [dx, dy] = dirDelta(dir);
  for (let i = 1; i <= range; i++) {
    const x = cx + dx * i, y = cy + dy * i;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    if (blind > 0 && !botSeesCell(p, x, y, blind)) return null;
    const tile = room.map[y][x];
    if (tile === T_WALL) return null;
    if (tile === T_BRICK) {
      const opens = revEnemyBeyond(room, p, cx, cy, dir, i + 1, range, blind);
      return {
        kind: 'brick', dir, tx: x, ty: y, dist: i, opensOnChar: opens,
        score: (opens ? 95 : 30) - i,
      };
    }
    const bomb = bombAt(room, x, y);
    if (bomb) {
      // v2: só bomba comum/congelada é alvo; a NUKE é atravessada sem colisão
      // (segue a varredura) e a bomba extra é imune e para o tiro.
      if (bomb.kind === 'nuke') continue;
      if (bomb.kind === 'extra') return null;
      return { kind: 'bomb', dir, tx: x, ty: y, dist: i, bomb, score: 60 - i };
    }
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      if (Math.floor(q.x / TILE) !== x || Math.floor(q.y / TILE) !== y) continue;
      if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
      return { kind: 'char', dir, tx: x, ty: y, dist: i, target: q.id };
    }
  }
  return null;
}

// A casa (tx, ty) tem linha de tiro limpa no eixo até o adversário (ex, ey)?
function revLaneClear(room, p, tx, ty, ex, ey, range, blind) {
  const dx = ex - tx, dy = ey - ty;
  if (dx !== 0 && dy !== 0) return false;
  const dist = Math.abs(dx) + Math.abs(dy);
  if (dist < 1 || dist > range) return false;
  const sx = Math.sign(dx), sy = Math.sign(dy);
  for (let i = 1; i <= dist; i++) {
    const x = tx + sx * i, y = ty + sy * i;
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
    if (blind > 0 && !botSeesCell(p, x, y, blind)) return false;
    if (i < dist) {
      const bmid = bombAt(room, x, y);
      if (room.map[y][x] !== T_EMPTY || (bmid && bmid.kind !== 'nuke')) return false;
    }
  }
  return true;
}

// O alvo está condenado: a explosão começa antes de o stun de 1 s terminar?
// Com BOT_PREDICT_MS, o teste usa a posição prevista do alvo no impacto (quem
// anda para longe da explosão a tempo deixa de ser abate garantido; quem anda
// para dentro dela passa a ser).
function revTargetDoomed(room, q, now, travelMs, dangerAll) {
  const supercharged = isSupercharged(q, now);
  const hitAt = now + travelMs;
  let x = q.x, y = q.y;
  if (BOT_PREDICT_MS) {
    const pred = botPredictPos(room, q, now, travelMs, null);
    if (pred.cx !== q.cx || pred.cy !== q.cy) { x = pred.x; y = pred.y; }
  }
  const lethalAt = dangerAtBox(dangerAll, x, y);
  if (!Number.isFinite(lethalAt)) return false;
  if (!(lethalAt > now && lethalAt <= hitAt + REV_STUN_MS + REV_STUN_MARGIN_MS)) return false;
  // v2.1.1: o tiro neutraliza o Supercharged/Campo de Força ao acertar — se a
  // explosão vier DEPOIS do impacto, o Robô deixa de ser imune e morre; se a
  // explosão explode antes de o projétil chegar, o Supercharged ainda absorve.
  if (supercharged && lethalAt <= hitAt) return false;
  return true;
}

// Melhor personagem na linha de tiro (um por direção, o primeiro alvo de cada).
// Pontuação: abate garantido > alvo ocupado (mira/NUKE) > perto. Tiros normais
// além de REV_PREFERRED_RANGE só valem se houver abate/interrupção.
function revPickChar(room, p, now, range, blind, dangerAll, allowFar, requireValue) {
  const px = Math.floor(p.x / TILE), py = Math.floor(p.y / TILE);
  const shotSpeed = shotSpeedFor(p, CHARS.revenante);
  let best = null;
  for (let dir = 1; dir <= 4; dir++) {
    const c = revScanFromCell(room, p, px, py, dir, range, blind);
    if (!c || c.kind !== 'char' || c.target == null) continue;
    const q = room.players.get(c.target);
    if (!q) continue;
    const travel = revTravelMs(c.dist, shotSpeed);
    const doomed = revTargetDoomed(room, q, now, travel, dangerAll);
    const busy = !!(q.aimBombId || (q.ai && q.ai.nukeHold));
    if (requireValue && !doomed && !busy) continue; // calmo: não gasta o tiro em quem não vai morrer/atrapalhar
    if (!allowFar && c.dist > REV_PREFERRED_RANGE && !doomed && !busy) continue;
    let score = 140 - c.dist * 4;
    if (doomed) score += 140;
    if (busy) score += 80;
    const cand = Object.assign({}, c, { travel, doomed, busy, score });
    if (!best || score > best.score) best = cand;
  }
  return best;
}

// Melhor tijolo na linha: abrir linha para alguém, início da rodada ou quebra
// de tijolo quando não há inimigo por perto (até REV_PREFERRED_RANGE casas).
function revPickBrick(room, p, now, range, blind) {
  const ev = room.events;
  const early = !!(ev && Number.isFinite(ev.startedAt) && now - ev.startedAt <= REV_OPENING_MS);
  const safeBreak = early || !revEnemyNear(room, p, now, REV_BRICK_SAFE_DIST);
  const px = Math.floor(p.x / TILE), py = Math.floor(p.y / TILE);
  let best = null;
  for (let dir = 1; dir <= 4; dir++) {
    const c = revScanFromCell(room, p, px, py, dir, range, blind);
    if (!c || c.kind !== 'brick') continue;
    if (!(c.opensOnChar || (c.dist <= REV_PREFERRED_RANGE && safeBreak))) continue;
    if (!best || c.score > best.score) best = c;
  }
  return best;
}

// Bomba na linha que está encurralando o bot: prioriza a que cobre a caixa
// dele; se nenhuma cobre, aceita qualquer bomba comum/congelada na linha
// (pode ser a que bloqueia a única saída). Só dispara se o projétil chegar
// antes do pavio.
function revPickEmergencyBomb(room, p, now, trapped) {
  if (!trapped) return null;
  const blind = botBlindRadius(room, p, now);
  const range = shotRangeFor(p, CHARS.revenante);
  const shotSpeed = shotSpeedFor(p, CHARS.revenante);
  const px = Math.floor(p.x / TILE), py = Math.floor(p.y / TILE);
  let best = null;
  for (let dir = 1; dir <= 4; dir++) {
    const c = revScanFromCell(room, p, px, py, dir, range, blind);
    if (!c || c.kind !== 'bomb' || !c.bomb) continue;
    const bomb = c.bomb;
    const travel = revTravelMs(c.dist, shotSpeed) + REV_TRAVEL_MARGIN_MS;
    if (bomb.explodeAt - now <= travel) continue;
    const covers = revBombCoversBox(room, bomb, p.x, p.y);
    const urgency = Math.max(0, 2600 - Math.max(0, bomb.explodeAt - now));
    const score = (covers ? 10000 : 0) + urgency + (c.dist === 1 ? 200 : 0);
    if (!best || score > best.score) {
      best = Object.assign({}, c, { travel, covers, score });
    }
  }
  return best;
}

// Melhor adversário para o deslocamento tático: só vale a pena abrir linha
// para quem está ocupado (mirando bomba / segurando NUKE) ou prestes a ser
// pego por uma explosão. Quem só anda por perto não é perseguido.
function revPickSeekTarget(room, p, now, danger, blind) {
  let best = null;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
    const md = Math.abs(q.cx - p.cx) + Math.abs(q.cy - p.cy);
    if (md > REV_SEEK_ENEMY_MAX) continue;
    const busy = !!(q.aimBombId || (q.ai && q.ai.nukeHold));
    const lethalAt = isSupercharged(q, now) ? Infinity : dangerAtBox(danger, q.x, q.y);
    const soon = Number.isFinite(lethalAt) && lethalAt > now && lethalAt - now <= REV_SEEK_LOOKAHEAD_MS;
    if (!busy && !soon) continue;
    const score = (busy ? 200 : 0) + (soon ? 120 : 0) - md * 3;
    if (!best || score > best.score) best = { q, busy, lethalAt, md, score };
  }
  return best;
}

// Melhor casa alcançável (e segura) de onde o bot consiga atirar em linha reta
// no adversário `tgt`. Prefere pouco deslocamento e distância curta de tiro.
function revFindLane(room, p, now, danger, tgt, range, blind) {
  const ex = tgt.cx, ey = tgt.cy;
  const cells = [];
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    for (let i = 1; i <= range; i++) {
      const tx = ex + dx * i, ty = ey + dy * i;
      if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) break;
      if (room.map[ty][tx] !== T_EMPTY || bombAt(room, tx, ty)) break;
      if (tx === p.cx && ty === p.cy) continue;
      if (botOpenNeighbors(room, tx, ty) <= 1) continue; // não entra em beco sem saída
      if (danger[ty][tx] <= now + 1200) continue; // casa segura só para já
      const md = Math.abs(tx - p.cx) + Math.abs(ty - p.cy);
      if (md > REV_SEEK_PATH_MAX) continue;
      if (!revLaneClear(room, p, tx, ty, ex, ey, range, blind)) continue;
      cells.push({ x: tx, y: ty, dist: i, md });
    }
  }
  cells.sort((a, b) => (a.md * 2 + a.dist) - (b.md * 2 + b.dist));
  const limit = Math.min(cells.length, 8);
  for (let i = 0; i < limit; i++) {
    const c = cells[i];
    const path = botReachPath(room, p, danger, now, c.x, c.y);
    if (!path || !path.length || path.length > REV_SEEK_PATH_MAX) continue;
    return { x: c.x, y: c.y, path, dist: c.dist };
  }
  return null;
}

function revResetAim(p) {
  const ai = p.ai;
  ai.revAimDir = 0;
  ai.revAimAt = 0;
  ai.revSeek = null;
}

function revClearSeek(p) {
  const ai = p.ai;
  ai.revSeek = null;
  if (ai.mode === 'revSeek' || ai.mode === 'aim') {
    ai.mode = 'idle';
    ai.path.length = 0;
    ai.goal = null;
  }
}

function revFire(room, p, now, lv, cand, why) {
  let dir = cand.dir;
  // Imprecisão: com baixa precisão pode trocar a direção por outra (inclusive
  // uma sem alvo); todos os níveis acabam atirando. O gênio perfeito acerta sempre.
  if (!botPerfect(lv) && Math.random() > botPrecisionOf(lv)) dir = 1 + Math.floor(Math.random() * 4);
  return botUseAbility(room, p, dir, now, {
    why: why || 'tiro', target: cand.kind, tx: cand.tx, ty: cand.ty,
  });
}

// Em perigo (chamado antes de fugir): sem saída a pé, tenta desintegrar a bomba
// que o encurrala; senão atordoa um adversário alinhado e próximo, priorizando
// quem está condenado pela explosão ou ocupado mirando/segurando NUKE.
function revReactive(room, p, now, lv, trapped) {
  const ai = p.ai;
  if (p.stunUntil && now < p.stunUntil) return false;
  revResetAim(p);
  revClearSeek(p);
  if (now < (p.abilityReadyAt || 0)) return false;

  const bombCand = revPickEmergencyBomb(room, p, now, trapped);
  if (bombCand) {
    revFire(room, p, now, lv, bombCand, 'bomba-defensiva');
    return true;
  }

  const blind = botBlindRadius(room, p, now);
  const range = Math.min(shotRangeFor(p, CHARS.revenante), REV_DEFEND_RANGE);
  const dangerAll = dangerMap(room, null, now, p);
  const cand = revPickChar(room, p, now, range, blind, dangerAll, true, false);
  if (!cand) return false;
  // Em perigo: o tiro em adversário só vale se for abate garantido ou
  // interrupção de mira/NUKE; atordoar quem não vai morrer só gasta a recarga.
  if (!cand.doomed && !cand.busy) return false;
  const why = cand.doomed ? 'defensivo-abate' : 'defensivo-nuke';
  revFire(room, p, now, lv, cand, why);
  return true;
}

function onCalm(room, p, now, danger, lv) {
  const ai = p.ai;
  if (p.stunUntil && now < p.stunUntil) return false;
  if (now < (p.abilityReadyAt || 0)) {
    revResetAim(p);
    revClearSeek(p);
    return false;
  }

  const range = shotRangeFor(p, CHARS.revenante);
  const shotSpeed = shotSpeedFor(p, CHARS.revenante);
  const blind = botBlindRadius(room, p, now);

  // 1) Personagem na linha: só gasta o tiro se for abate garantido (o alvo
  // não escapa da explosão durante o stun) ou para interromper mira/NUKE.
  // Quem só está passando na linha não leva tiro: guarda a recarga para matar.
  const charCand = revPickChar(room, p, now, range, blind, danger, false, true);
  if (charCand) {
    revResetAim(p);
    revClearSeek(p);
    const why = charCand.doomed ? 'abate' : 'interromper';
    revFire(room, p, now, lv, charCand, why);
    return false;
  }

  // 2) Sem personagem na linha: tijolo (abrir linha, início da rodada ou
  // quebra segura longe de inimigos). Não gasta o tiro em bomba à toa no calmo.
  const brickCand = revPickBrick(room, p, now, range, blind);
  if (brickCand) {
    revResetAim(p);
    revClearSeek(p);
    revFire(room, p, now, lv, brickCand, brickCand.opensOnChar ? 'tijolo-linha' : 'tijolo');
    return false;
  }

  // 3) Sem tiro na linha: deslocamento tático curto para abrir ângulo de tiro,
  // mas só para alvo que vale o tiro (ocupado ou prestes a explodir) e por rota
  // segura; o deslocamento é cancelado ao entrar em perigo.
  const enemy = revPickSeekTarget(room, p, now, danger, blind);
  if (enemy) {
    const q = enemy.q;
    const seek = ai.revSeek;
    const valid = !!(seek && now - seek.at < REV_SEEK_TTL_MS && seek.targetId === q.id &&
      !(p.cx === seek.tx && p.cy === seek.ty) &&
      revLaneClear(room, p, seek.tx, seek.ty, q.cx, q.cy, range, blind));
    if (valid && ai.mode === 'revSeek' && ai.path.length) {
      ai.thinkAt = now + botFleeReplanMs(lv);
      return true;
    }
    const lane = revFindLane(room, p, now, danger, q, range, blind);
    if (lane) {
      const walk = lane.path.length * stepMsForPlayer(p, now);
      const travel = revTravelMs(lane.dist, shotSpeed);
      const inTime = enemy.busy || enemy.lethalAt - now >= walk + travel + 120;
      if (inTime) {
        ai.path = lane.path.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
        ai.mode = 'revSeek';
        ai.goal = { x: lane.x, y: lane.y, kind: 'line' };
        ai.revSeek = { tx: lane.x, ty: lane.y, at: now, targetId: q.id };
        ai.waitUntil = 0;
        ai.thinkAt = now + botFleeReplanMs(lv);
        return true;
      }
    }
    revResetAim(p);
    revClearSeek(p);
    return false;
  }
  if (ai.mode === 'revSeek' || ai.revSeek) {
    revResetAim(p);
    revClearSeek(p);
  }
  return false;
}

module.exports = {
  id: 'revenante',
  considerReactive: revReactive,
  onCalm,
};
