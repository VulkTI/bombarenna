'use strict';

const { COLS, FLAME_MS, HALF, ROWS, SHRINK_BOUNDS, TILE, T_BRICK, T_EMPTY, T_WALL } = require('../config.js');
const { NUKE_RADIUS, nukeBlastCellsAt } = require('../nuke.js');
const { CHARS, cleanChar } = require('../characters.js');
const { dirDelta, isSupercharged, key, stepMsForPlayer } = require('../util.js');
const { BOT_LEVELS, botPerfect, botPrecisionOf } = require('./traits.js');
const { peekNextShrink } = require('../arena/shrink.js');
const { boxCells, commitContinuous, dirFromVec, sweepContinuous, tryPushFrozenBomb } = require('../movement.js');
const { bombAt, solidBombAt } = require('../bombs.js');
const { botDeadline, botFleeReplanMs, botLv } = require('./ai.js');
const { addBoltDanger, bombBlastCellSet, botBlindRadius, botSeesCell, dangerAtBox } = require('./danger.js');
const { botUseAbility } = require('./nuke.js');


// ---- Boneco de Neve: Toque Congelante + empurrão (v2: uso perfeito + precision) ----
// Regras do servidor: só congela bomba comum (a NUKE é imune) a até 1 casa; a
// bomba congelada explode em freezeMs; empurrar = andar contra ela, 1 casa a
// cada pushMs; o pavio NÃO renova; outra explosão em cadeia detona a congelada.
// O planejador "perfeito" só gasta a habilidade quando o uso é comprovadamente
// útil, nesta ordem:
//   A) SALVA-VIDAS: sem congelar o bot não tem fuga; congelar a bomba que causa
//      o bloqueio cria uma rota segura dentro do novo prazo (com margem), e
//      nenhuma outra bomba o mata antes/junto.
//   B) ABATE FORÇADO: congela a própria bomba (preferida) ou uma inimiga ao
//      alcance e empurra por um corredor até uma casa F; o plano inteiro é
//      validado ANTES de congelar: nº de empurrões × pushMs + chegar ao apoio +
//      fuga do bot cabe no prazo com margem, TODAS as casas que o inimigo
//      alcança antes da explosão em F estão cobertas (bomba em F + cadeias, com
//      blink da Maga e escudo do Robô exigindo 2 explosões) e o bot tem fuga
//      depois do último empurrão. Nunca congela bomba inimiga que já mataria o
//      dono no pavio atual; para de empurrar quando a bomba chega em F.
//      B2) ATAQUE EMPURRADO (pressão, só bomba própria): quando a morte não é
//      garantida mas a explosão em F cobre a casa atual do inimigo e a maior
//      parte das casas que ele alcança até T (poucas casas de fuga), congela e
//      empurra com as MESMAS garantias de segurança do B.
//   EMPURRÃO DE FUGA: uma bomba já congelada (de qualquer Neve) que bloqueia a
//      única rota de fuga é empurrada para o lado/longe até abrir caminho; o
//      plano valida apoio, cadência, espera segura e fuga depois do último
//      empurrão. O salva-vidas A também considera congelar + empurrar a bomba
//      que bloqueia (A2), desde que o empurrão realmente abra uma fuga segura.
//   C) BLOQUEIO TÁTICO (raro): bomba prestes a explodir que é o único caminho
//      de um inimigo até um power-up (ou até o miolo 5×5 no fechamento), com o
//      bot fora de perigo e sem chance de o dono já estar condenado.
//   D) Senão, guarda a habilidade. Bombas frescas de inimigo que não ameaçam o
//      bot e não têm plano de empurrão NÃO são congeladas.
// `precision` (0..1): perto de 1 o bot executa o plano ótimo; longe de 1 ele
// erra pela escada: deixa passar, escolhe alvo pior, empurra uma casa a mais,
// congela "no chute" (heurística antiga, sem plano) ou aceita margem menor.
const NEVE_SAFETY_MS = 350;      // margem extra de fuga do plano perfeito (ms)
const NEVE_MAX_PUSHES = 6;       // comprimento máximo do corredor de empurrões

function botCheb(ax, ay, bx, by) {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}
function botBombEligibleToFreeze(b, now) {
  return !!b && !b.exploding && !b.heldBy && !b.flying && !(b.frozenUntil > now) && b.kind !== 'nuke' && b.explodeAt > now + 150;
}

// Simula as bombas da sala com modificações (mover, remover ou mudar o pavio
// de uma bomba) e reações EM CADEIA: uma bomba atingida pela explosão de outra
// explode no mesmo instante. Devolve { bombs, danger }: cada bomba com
// `explodeAt` efetivo e o conjunto de casas `blast`; `danger[y][x]` = instante
// em que a casa começa a queimar (inclui chamas ativas e o próximo anel do
// fechamento da arena, como o dangerMap).
// `mods`: Map(id -> { x?, y?, ex?, ey?, explodeAt?, remove? }).
function botSimBombs(room, mods, now, p) {
  const list = [];
  // Nevasca do Laboratório: na escuridão o bot só simula bombas visíveis
  // (as do plano em `mods` são sempre conhecidas, pois estão ao alcance).
  const blind = botBlindRadius(room, p, now);
  for (const b of room.bombs) {
    if (b.exploding) continue;
    const m = mods ? mods.get(b.id) : null;
    if (m && m.remove) continue;
    if (blind > 0 && !m && !botSeesCell(p, b.x, b.y, blind)) continue;
    const x = m && m.x != null ? m.x : b.x;
    const y = m && m.y != null ? m.y : b.y;
    const nuke = b.kind === 'nuke';
    const ex = m && m.ex != null ? m.ex : nuke && Number.isFinite(b.ex) ? b.ex : (x + 0.5) * TILE;
    const ey = m && m.ey != null ? m.ey : nuke && Number.isFinite(b.ey) ? b.ey : (y + 0.5) * TILE;
    list.push({
      id: b.id, x, y, ex, ey, kind: b.kind || 'default', range: b.range,
      explodeAt: m && m.explodeAt != null ? m.explodeAt : b.explodeAt,
      blast: null,
    });
  }
  const bombCells = new Set(list.map((b) => key(b.x, b.y)));
  for (const b of list) {
    const set = new Set();
    if (b.kind === 'nuke') {
      for (const [x, y] of nukeBlastCellsAt(b.ex, b.ey, b.range || NUKE_RADIUS, room.map)) set.add(key(x, y));
    } else {
      set.add(key(b.x, b.y));
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        for (let i = 1; i <= b.range; i++) {
          const x = b.x + dx * i, y = b.y + dy * i;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
          const tile = room.map[y][x];
          if (tile === T_WALL) break;
          set.add(key(x, y));
          if (tile === T_BRICK) break;
          if (bombCells.has(key(x, y))) break; // para na bomba, mas a atinge (cadeia)
        }
      }
    }
    b.blast = set;
  }
  // Reação em cadeia: propaga o menor explodeAt para as bombas atingidas.
  for (let pass = 0; pass <= list.length; pass++) {
    let changed = false;
    for (const a of list) {
      for (const b of list) {
        if (a === b || a.explodeAt >= b.explodeAt) continue;
        if (a.blast.has(key(b.x, b.y))) { b.explodeAt = a.explodeAt; changed = true; }
      }
    }
    if (!changed) break;
  }
  // Mapa de perigo (mesma semântica do dangerMap, porém com as bombas simuladas).
  const danger = Array.from({ length: ROWS }, () => new Float64Array(COLS).fill(Infinity));
  const evArena = room.events;
  if (evArena && evArena.bounds && !evArena.shrinkDone && evArena.nextShrinkAt != null) {
    const shrinkAt = evArena.nextShrinkAt;
    const next = peekNextShrink(room);
    if (next) for (const [x, y] of next.cells) if (shrinkAt < danger[y][x]) danger[y][x] = shrinkAt;
  }
  addBoltDanger(room, danger, p, now);
  const immuneCommon = !!(p && cleanChar(p.char) === 'robo' && isSupercharged(p, now));
  for (const f of room.flames) {
    if (immuneCommon && f.kind !== 'nuke') continue;
    if (blind > 0 && !botSeesCell(p, f.x, f.y, blind)) continue;
    if (f.until > now && now < danger[f.y][f.x]) danger[f.y][f.x] = now;
  }
  for (const b of list) {
    if (immuneCommon && b.kind !== 'nuke') continue;
    for (const k of b.blast) {
      const i = k.indexOf(',');
      const x = Number(k.slice(0, i));
      const y = Number(k.slice(i + 1));
      if (b.explodeAt < danger[y][x]) danger[y][x] = b.explodeAt;
    }
  }
  return { bombs: list, danger };
}

// Fuga cronometrada a pé partindo de (sx, sy) no instante startTime: procura
// uma casa que não queime dentro da janela (danger > deadline, isto é, fora de
// todas as explosões consideradas) chegando antes do fogo em cada casa, com
// `safetyMs` de margem extra por casa (quanto maior a precisão, mais cedo o bot
// quer estar a salvo). As bombas de `sim` bloqueiam o caminho.
function botTimedEscape(room, sx, sy, startTime, sim, stepMs, now, safetyMs, deadline) {
  const dl = deadline != null ? deadline : botDeadline(now);
  const margin = safetyMs != null ? safetyMs : 0;
  if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) return { ok: false, steps: Infinity, path: [] };
  if (room.map[sy][sx] !== T_EMPTY) return { ok: false, steps: Infinity, path: [] };
  const danger = sim.danger;
  const dStart = danger[sy][sx];
  if (dStart > dl) return { ok: true, steps: 0, path: [] };
  // A casa inicial vai queimar dentro da janela: o primeiro passo (stepMs) tem
  // de começar e terminar antes do fogo. A margem de segurança (350 ms no plano
  // perfeito; reduzida em (1 − precision) × 400 ms) entra aqui também — sem ela
  // (precisão mínima), basta não estar já em cima do fogo (120 ms).
  const firstStep = Math.min(stepMs + 40, 120 + Math.max(0, margin));
  if (dStart <= startTime + firstStep) return { ok: false, steps: Infinity, path: [] };
  const blocked = new Set(sim.bombs.map((b) => key(b.x, b.y)));
  blocked.delete(key(sx, sy));
  const nodes = [{ x: sx, y: sy, parent: -1, d: 0 }];
  const seen = new Set([key(sx, sy)]);
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.d < 18) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        const k = key(nx, ny);
        if (blocked.has(k) || seen.has(k)) continue;
        const arrive = startTime + (cur.d + 1) * stepMs;
        if (arrive >= dl) continue;
        const dHere = danger[ny][nx];
        if (dHere <= dl && dHere <= arrive + stepMs + 100 + margin) continue;
        const idx = nodes.length;
        nodes.push({ x: nx, y: ny, parent: head, d: cur.d + 1 });
        seen.add(k);
        if (dHere > dl) {
          const path = [];
          for (let i = idx; i >= 0; i = nodes[i].parent) {
            path.push({ x: nodes[i].x, y: nodes[i].y });
            if (nodes[i].parent === -1) break;
          }
          path.reverse();
          return { ok: true, steps: cur.d + 1, path };
        }
      }
    }
    head++;
  }
  return { ok: false, steps: Infinity, path: [] };
}

// Caminho até uma casa de apoio do empurrão (usado no plano de abate): pode
// atravessar casas que vão queimar DEPOIS (a bomba congelada explode em
// freezeMs), desde que cada casa seja alcançada antes de pegar fogo — com a
// margem `safetyMs`. [] = já está na casa; null = não dá para chegar.
function botTimedPath(room, p, danger, now, tx, ty, safetyMs) {
  if (p.cx === tx && p.cy === ty) return [];
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return null;
  if (room.map[ty][tx] !== T_EMPTY || solidBombAt(room, tx, ty)) return null;
  const stepMs = stepMsForPlayer(p, now);
  const margin = safetyMs != null ? safetyMs : 0;
  const nodes = [{ x: p.cx, y: p.cy, parent: -1, d: 0 }];
  const seen = new Set([key(p.cx, p.cy)]);
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.x === tx && cur.y === ty) {
      const cells = [];
      for (let i = head; i >= 0; i = nodes[i].parent) cells.push({ x: nodes[i].x, y: nodes[i].y });
      cells.reverse();
      cells.shift();
      return cells;
    }
    if (cur.d < 16) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY || solidBombAt(room, nx, ny)) continue;
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        const arrive = now + (cur.d + 1) * stepMs;
        if (danger[ny][nx] <= arrive + 120 + margin) continue; // chega antes de queimar
        seen.add(k);
        nodes.push({ x: nx, y: ny, parent: head, d: cur.d + 1 });
      }
    }
    head++;
  }
  return null;
}

// Casas que o inimigo `q` consegue alcançar até o instante T (a pé, na
// velocidade dele: floor((T-now)/stepMs) passos). Inclui o Salto Arcano da
// Maga (uma vez, se a recarga estiver pronta até T: vai a qualquer casa vazia
// e sem bomba a até 3 casas em linha reta, atravessando paredes/tijolos/bombas).
// Para "morte garantida" o inimigo é tratado como perfeito: anda desde já, na
// velocidade máxima, sem latência de reação.
function botEnemyReachable(room, q, now, T, sim) {
  const stepMs = stepMsForPlayer(q, now);
  const total = Math.max(0, Math.floor((T - now) / stepMs));
  const blocked = new Set(sim.bombs.map((b) => key(b.x, b.y)));
  const free = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS && room.map[y][x] === T_EMPTY && !blocked.has(key(x, y));
  const dist = new Map();
  const queue = [];
  const push = (x, y, used, d) => {
    const k = used + ':' + key(x, y);
    if (dist.has(k)) return;
    dist.set(k, d);
    queue.push({ x, y, used, d });
  };
  if (q.cx >= 0 && q.cy >= 0 && q.cx < COLS && q.cy < ROWS) push(q.cx, q.cy, 0, 0);
  const canBlink = cleanChar(q.char) === 'maga' && (q.abilityReadyAt || 0) <= T;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.d >= total) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (free(nx, ny)) push(nx, ny, cur.used, cur.d + 1);
    }
    if (canBlink && !cur.used) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        for (let i = 1; i <= CHARS.maga.range; i++) {
          const nx = cur.x + dx * i, ny = cur.y + dy * i;
          if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) break;
          if (free(nx, ny)) push(nx, ny, 1, cur.d + 1);
        }
      }
    }
  }
  const cells = new Set();
  for (const k of dist.keys()) cells.add(k.slice(k.indexOf(':') + 1));
  return cells;
}

// O inimigo Robô tem escudo disponível no instante T? (ativo até depois de T
// ou recarga pronta até T: ele pode erguer o escudo antes da explosão).
function botEnemyShieldReady(q, T) {
  if (cleanChar(q.char) !== 'robo') return false;
  if ((q.shieldUntil || 0) > T) return true;
  return (q.abilityReadyAt || 0) <= T;
}

// Cobertura letal no instante T: casas atingidas por chamas ATIVAS em T (de
// alguma explosão que estourou até T e ainda não apagou) e o conjunto de ids
// de explosões distintas que cobrem cada casa (o Robô com escudo absorve 1
// explosão; duas explosões diferentes ao mesmo tempo o matam).
function botLethalCoverageAt(sim, T) {
  const cov = new Map();
  for (const b of sim.bombs) {
    if (!(b.explodeAt <= T && T < b.explodeAt + FLAME_MS)) continue;
    for (const k of b.blast) {
      let set = cov.get(k);
      if (!set) { set = new Set(); cov.set(k, set); }
      set.add(b.id);
    }
  }
  return cov;
}

// Um Neve inimigo consegue encostar numa casa vizinha de (tx, ty) a tempo de
// empurrar a bomba antes dela explodir em T? (empurrar exige ficar a 1 casa de
// distância; o primeiro empurrão é imediato.)
function botEnemyReachesNeighbor(room, q, now, T, sim, tx, ty) {
  const stepMs = stepMsForPlayer(q, now);
  const budget = Math.floor((T - now - CHARS.neve.pushMs) / stepMs);
  if (budget < 0) return false;
  const nbrs = new Set();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = tx + dx, y = ty + dy;
    if (x >= 0 && y >= 0 && x < COLS && y < ROWS) nbrs.add(key(x, y));
  }
  const blocked = new Set(sim.bombs.map((b) => key(b.x, b.y)));
  const startK = key(q.cx, q.cy);
  if (nbrs.has(startK) && !blocked.has(startK)) return true;
  const seen = new Set([startK]);
  const queue = [{ x: q.cx, y: q.cy, d: 0 }];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.d >= budget) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      const k = key(nx, ny);
      if (blocked.has(k) || seen.has(k)) continue;
      if (nbrs.has(k)) return true;
      seen.add(k);
      queue.push({ x: nx, y: ny, d: cur.d + 1 });
    }
  }
  return false;
}

// O dono `q` da bomba `b` já morreria no pavio ATUAL (sem congelar)? Usa a
// mesma simulação de fuga do inimigo (a pé, blink da Maga, escudo do Robô
// exigindo 2 explosões e empurrão de um Neve). Se sim, congelar só daria mais
// tempo e o salvaria — nunca congelar essa bomba.
function botEnemyDoomedAtFuse(room, q, now, b) {
  if (!b || b.kind === 'nuke') return false;
  const T = b.explodeAt;
  if (!(T > now)) return false;
  const sim = botSimBombs(room, null, now, q);
  if (cleanChar(q.char) === 'neve' && botEnemyReachesNeighbor(room, q, now, T, sim, b.x, b.y)) return false;
  const reach = botEnemyReachable(room, q, now, T, sim);
  const cov = botLethalCoverageAt(sim, T);
  const need = botEnemyShieldReady(q, T) ? 2 : 1;
  for (const k of reach) {
    const set = cov.get(k);
    if (!set || set.size < need) return false;
  }
  return true;
}

// Tempo (ms) estimado, de forma conservadora, até o bot encostar na bomba e o
// primeiro empurrão sair: andar até a casa de apoio (BFS `walk`) + virar e
// atravessar a casa até encostar na bomba + 60 ms de folga. Usado tanto na
// validação do plano (antes de congelar) quanto no executor (a cada decisão),
// para que um bot no meio da casa não atrase o empurrão além do previsto.
function botNevePushEta(p, sx, sy, walk, stepMs) {
  const speed = TILE / stepMs;
  const inSupport = p.cx === sx && p.cy === sy;
  // Da casa de apoio (centro) até a caixa encostar na bomba: meia casa menos
  // meia caixa (+4 px de folga). Antes usava quase uma casa inteira e
  // superestimava ~150 ms por empurrão, derrubando planos apertados.
  const touch = TILE / 2 - HALF + 4;
  const px = inSupport
    ? touch
    : (walk && walk.length ? walk.length : 1) * TILE + touch;
  return Math.ceil(px / speed) + 60;
}

// B) Planos de ABATE FORÇADO válidos para as bombas ao alcance do bot.
// Devolve os planos ordenados do melhor (menos empurrões, bomba própria
// preferida, mais inimigos condenados, mais margem) para o pior.
function botNeveKillPlans(room, p, now, safetyMs, lv) {
  const plans = [];
  const stepMs = stepMsForPlayer(p, now);
  const T = now + CHARS.neve.freezeMs;
  const deadline = botDeadline(now);
  const pushMs = CHARS.neve.pushMs;
  const blind = botBlindRadius(room, p, now);
  const enemies = [...room.players.values()].filter((q) => q !== p && q.inRound && q.alive && (blind <= 0 || botSeesCell(p, q.cx, q.cy, blind)));
  if (!enemies.length) return plans;
  for (const b of room.bombs) {
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    // Regra de ouro: bomba inimiga que já mataria o dono no pavio atual não é congelada.
    if (b.ownerId !== p.id) {
      const owner = room.players.get(b.ownerId);
      if (owner && owner.inRound && owner.alive && botEnemyDoomedAtFuse(room, owner, now, b)) continue;
    }
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const sx = b.x - dx, sy = b.y - dy;
      if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) continue;
      if (room.map[sy][sx] !== T_EMPTY || solidBombAt(room, sx, sy)) continue;
      let corridor = 0;
      for (let k = 1; k <= NEVE_MAX_PUSHES; k++) {
        const fx = b.x + dx * k, fy = b.y + dy * k;
        if (fx < 0 || fy < 0 || fx >= COLS || fy >= ROWS) break;
        if (room.map[fy][fx] !== T_EMPTY || bombAt(room, fx, fy)) break;
        corridor = k;
      }
      if (!corridor) continue;
      // Caminho até a casa de apoio (atrás da bomba) considerando as OUTRAS bombas.
      const simOthers = botSimBombs(room, new Map([[b.id, { remove: true }]]), now, p);
      const walk = botTimedPath(room, p, simOthers.danger, now, sx, sy, safetyMs);
      if (!walk) continue;
      const t0 = now + botNevePushEta(p, sx, sy, walk, stepMs); // chegar ao apoio, encostar e empurrar
      if (simOthers.danger[sy][sx] <= t0 + 120) continue;
      for (let k = 1; k <= corridor; k++) {
        const tLast = t0 + (k - 1) * pushMs;
        if (tLast + Math.max(0, safetyMs) > T) break; // mais empurrões só aumentariam o tempo
        const Fx = b.x + dx * k, Fy = b.y + dy * k;
        const sim = botSimBombs(room, new Map([[b.id, {
          x: Fx, y: Fy, ex: (Fx + 0.5) * TILE, ey: (Fy + 0.5) * TILE, explodeAt: T,
        }]]), now, p);
        // Enquanto espera a recarga do empurrão, o bot fica nas casas B0..B(k-2).
        let waitSafe = true;
        for (let i = 0; i <= k - 2; i++) {
          const wx = b.x + dx * i, wy = b.y + dy * i;
          const leaveAt = t0 + (i + 1) * pushMs;
          if (simOthers.danger[wy][wx] <= leaveAt + 120 + Math.min(safetyMs, 150)) { waitSafe = false; break; }
        }
        if (!waitSafe) continue;
        // Depois do último empurrão o bot está em F - 2·dir e precisa ter fuga.
        const ex = Fx - 2 * dx, ey = Fy - 2 * dy;
        const esc = botTimedEscape(room, ex, ey, tLast, sim, stepMs, now, safetyMs, deadline);
        if (!esc.ok) continue;
        // Outro Neve inimigo ao alcance de encostar na bomba em F poderia empurrá-la: sem garantia.
        let neveBlocks = false;
        for (const o of enemies) {
          if (cleanChar(o.char) !== 'neve') continue;
          if (botEnemyReachesNeighbor(room, o, now, T, sim, Fx, Fy)) { neveBlocks = true; break; }
        }
        if (neveBlocks) continue;
        // Morte garantida: toda casa alcançável pelo inimigo até T está coberta.
        const cov = botLethalCoverageAt(sim, T);
        const deadIds = [];
        for (const q of enemies) {
          const reach = botEnemyReachable(room, q, now, T, sim);
          const need = botEnemyShieldReady(q, T) ? 2 : 1;
          let dead = true;
          for (const cell of reach) {
            const set = cov.get(cell);
            if (!set || set.size < need) { dead = false; break; }
          }
          if (dead) deadIds.push(q.id);
        }
        if (!deadIds.length) continue;
        plans.push({
          bombId: b.id, dir, dx, dy, k, F: { x: Fx, y: Fy }, startB: { x: b.x, y: b.y },
          enemyIds: deadIds, t0, tLast, margin: T - tLast, safetyMs, own: b.ownerId === p.id,
        });
      }
    }
  }
  plans.sort((a, c) =>
    (a.k - c.k) || (Number(c.own) - Number(a.own)) || (c.enemyIds.length - a.enemyIds.length) || (c.margin - a.margin));
  return plans;
}

// B2) ATAQUE EMPURRADO (pressão): a própria bomba do bot, congelada, é
// empurrada até uma casa F que aperta o cerco a um inimigo. Diferente do plano
// B (morte garantida), aceita quando a explosão em F cobre a casa atual do
// inimigo e a maior parte das casas que ele alcança até T — as garantias de
// SEGURANÇA do bot (apoio, cadência, fuga depois do último empurrão) são as
// mesmas do plano B.
const NEVE_PRESS_MIN_COVER = 0.55; // fração mínima das casas alcançáveis pelo inimigo cobertas em F
const NEVE_PRESS_MAX_OPEN = 3;     // máximo de casas de fuga do inimigo fora da explosão
function botNevePressPlans(room, p, now, safetyMs, lv) {
  const plans = [];
  const stepMs = stepMsForPlayer(p, now);
  const T = now + CHARS.neve.freezeMs;
  const deadline = botDeadline(now);
  const pushMs = CHARS.neve.pushMs;
  const blind = botBlindRadius(room, p, now);
  const enemies = [...room.players.values()].filter((q) => q !== p && q.inRound && q.alive && (blind <= 0 || botSeesCell(p, q.cx, q.cy, blind)));
  if (!enemies.length) return plans;
  for (const b of room.bombs) {
    if (b.ownerId !== p.id) continue;
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const sx = b.x - dx, sy = b.y - dy;
      if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) continue;
      if (room.map[sy][sx] !== T_EMPTY || solidBombAt(room, sx, sy)) continue;
      let corridor = 0;
      for (let k = 1; k <= NEVE_MAX_PUSHES; k++) {
        const fx = b.x + dx * k, fy = b.y + dy * k;
        if (fx < 0 || fy < 0 || fx >= COLS || fy >= ROWS) break;
        if (room.map[fy][fx] !== T_EMPTY || bombAt(room, fx, fy)) break;
        corridor = k;
      }
      if (!corridor) continue;
      const simOthers = botSimBombs(room, new Map([[b.id, { remove: true }]]), now, p);
      const walk = botTimedPath(room, p, simOthers.danger, now, sx, sy, safetyMs);
      if (!walk) continue;
      const t0 = now + botNevePushEta(p, sx, sy, walk, stepMs);
      if (simOthers.danger[sy][sx] <= t0 + 120) continue;
      for (let k = 1; k <= corridor; k++) {
        const tLast = t0 + (k - 1) * pushMs;
        if (tLast + Math.max(0, safetyMs) > T) break;
        const Fx = b.x + dx * k, Fy = b.y + dy * k;
        const sim = botSimBombs(room, new Map([[b.id, {
          x: Fx, y: Fy, ex: (Fx + 0.5) * TILE, ey: (Fy + 0.5) * TILE, explodeAt: T,
        }]]), now, p);
        let waitSafe = true;
        for (let i = 0; i <= k - 2; i++) {
          const wx = b.x + dx * i, wy = b.y + dy * i;
          const leaveAt = t0 + (i + 1) * pushMs;
          if (simOthers.danger[wy][wx] <= leaveAt + 120 + Math.min(safetyMs, 150)) { waitSafe = false; break; }
        }
        if (!waitSafe) continue;
        const ex = Fx - 2 * dx, ey = Fy - 2 * dy;
        const esc = botTimedEscape(room, ex, ey, tLast, sim, stepMs, now, safetyMs, deadline);
        if (!esc.ok) continue;
        const cov = botLethalCoverageAt(sim, T);
        let pressScore = 0, pressFoes = [], bestFracHere = 0, minOpenHere = Infinity;
        for (const q of enemies) {
          const need = botEnemyShieldReady(q, T) ? 2 : 1;
          const curSet = cov.get(key(q.cx, q.cy));
          const curHit = !!(curSet && curSet.size >= need);
          const reach = botEnemyReachable(room, q, now, T, sim);
          let covered = 0;
          for (const cell of reach) {
            const set = cov.get(cell);
            if (set && set.size >= need) covered++;
          }
          const open = reach.size - covered;
          const frac = reach.size ? covered / reach.size : 0;
          if (!curHit) continue;
          if (frac >= NEVE_PRESS_MIN_COVER && open <= NEVE_PRESS_MAX_OPEN) {
            pressFoes.push(q.id);
            pressScore += frac * 10 - open * 1.2 + (botEnemyShieldReady(q, T) ? -3 : 0);
            if (frac > bestFracHere) bestFracHere = frac;
            if (open < minOpenHere) minOpenHere = open;
          }
        }
        if (!pressFoes.length) continue;
        plans.push({
          bombId: b.id, dir, dx, dy, k, F: { x: Fx, y: Fy }, startB: { x: b.x, y: b.y },
          enemyIds: pressFoes, t0, tLast, margin: T - tLast, safetyMs, own: true,
          pressScore, cover: bestFracHere, open: minOpenHere,
        });
      }
    }
  }
  plans.sort((a, c) => (c.pressScore - a.pressScore) || (a.k - c.k) || (c.margin - a.margin));
  return plans;
}

// A) SALVA-VIDAS: só devolve uma bomba se o bot NÃO consegue fugir sem congelar
// e congelá-la (novo prazo = now + freezeMs, com cadeias) cria uma fuga viável
// com a margem pedida. A bomba escolhida é a de pavio mais apertado que resolve.
function botNeveFindSave(room, p, now, safetyMs) {
  const stepMs = stepMsForPlayer(p, now);
  const deadline = botDeadline(now);
  const simNow = botSimBombs(room, null, now, p);
  if (botTimedEscape(room, p.cx, p.cy, now, simNow, stepMs, now, safetyMs, deadline).ok) return null;
  const T = now + CHARS.neve.freezeMs;
  let best = null;
  for (const b of room.bombs) {
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    if (b.explodeAt >= T) continue; // congelar não aumentaria o prazo
    // Regra de ouro (D): bomba inimiga que já mataria o dono no pavio atual
    // não é congelada nem para se salvar — congelar só daria vida extra a ele.
    if (b.ownerId !== p.id) {
      const owner = room.players.get(b.ownerId);
      if (owner && owner.inRound && owner.alive && botEnemyDoomedAtFuse(room, owner, now, b)) continue;
    }
    const sim = botSimBombs(room, new Map([[b.id, { explodeAt: T }]]), now, p);
    const esc = botTimedEscape(room, p.cx, p.cy, now, sim, stepMs, now, safetyMs, deadline);
    if (!esc.ok) continue;
    const score = -b.explodeAt - esc.steps * 15;
    if (!best || score > best.score) best = { bomb: b, score, steps: esc.steps };
  }
  if (!best) {
    // A2) salva-vidas com EMPURRÃO: congelar a bomba que bloqueia não cria uma
    // fuga a pé com ela parada, mas congelá-la e empurrá-la para o lado/longe
    // abre a rota antes do novo prazo. O planejador valida apoio, cadência,
    // espera segura e fuga depois do último empurrão.
    for (const b of room.bombs) {
      if (!botBombEligibleToFreeze(b, now)) continue;
      if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
      if (b.explodeAt >= T) continue;
      if (b.ownerId !== p.id) {
        const owner = room.players.get(b.ownerId);
        if (owner && owner.inRound && owner.alive && botEnemyDoomedAtFuse(room, owner, now, b)) continue;
      }
      const plans = botNevePushEscapePlans(room, p, now, safetyMs, { freezeId: b.id, freezeExplodeAt: T });
      if (!plans.length) continue;
      const plan = plans[0];
      const score = -b.explodeAt - plan.k * 90 - plan.steps * 15;
      if (!best || score > best.score) best = { bomb: b, score, steps: plan.k + plan.steps, push: true, plan };
    }
  }
  return best;
}

// Distância (passos) de (sx,sy) até (tx,ty) por casas vazias, considerando as
// bombas atuais; `openBombId` simula a bomba já explodida (casa liberada).
function botDistTo(room, sx, sy, tx, ty, openBombId, maxSteps) {
  if (sx === tx && sy === ty) return 0;
  const blocked = new Set();
  for (const b of room.bombs) {
    if (b.exploding) continue;
    if (openBombId != null && b.id === openBombId) continue;
    blocked.add(key(b.x, b.y));
  }
  const seen = new Set([key(sx, sy)]);
  const q = [{ x: sx, y: sy, d: 0 }];
  let head = 0;
  while (head < q.length) {
    const cur = q[head++];
    if (cur.d >= maxSteps) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      const k = key(nx, ny);
      if (blocked.has(k) || seen.has(k)) continue;
      const d = cur.d + 1;
      if (nx === tx && ny === ty) return d;
      seen.add(k);
      q.push({ x: nx, y: ny, d });
    }
  }
  return null;
}

// C) Ganho comprovável do bloqueio: a bomba `b` (prestes a explodir) é o
// "tampão" que impede um inimigo de alcançar em poucos passos um power-up (ou
// o miolo 5×5 antes do fechamento). Se a casa da bomba estivesse livre, o
// inimigo chegaria bem mais rápido (>= 3 passos de diferença) e em <= 6 passos.
function botNeveBlockGain(room, p, b, now) {
  const ev = room.events;
  const shrinkSoon = !!(ev && ev.bounds && !ev.shrinkDone && ev.nextShrinkAt != null && ev.nextShrinkAt - now <= 15000);
  const inCurBounds = (x, y) => !!(ev && ev.bounds) && x >= ev.bounds.l && x <= ev.bounds.r && y >= ev.bounds.t && y <= ev.bounds.b;
  const goals = [];
  const blind = botBlindRadius(room, p, now);
  const blast = bombBlastCellSet(room, b);
  for (const u of room.powerups) {
    if (blind > 0 && !botSeesCell(p, u.x, u.y, blind)) continue;
    if (!blast.has(key(u.x, u.y))) goals.push({ x: u.x, y: u.y, shrink: false });
  }
  if (shrinkSoon) {
    for (let y = SHRINK_BOUNDS.t; y <= SHRINK_BOUNDS.b; y++) {
      for (let x = SHRINK_BOUNDS.l; x <= SHRINK_BOUNDS.r; x++) {
        if (inCurBounds(x, y)) continue;
        if (room.map[y][x] !== T_EMPTY || solidBombAt(room, x, y)) continue;
        goals.push({ x, y, shrink: true });
      }
    }
  }
  if (!goals.length) return 0;
  let gain = 0;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
    for (const g of goals) {
      if (g.shrink && inCurBounds(q.cx, q.cy)) continue;
      const open = botDistTo(room, q.cx, q.cy, g.x, g.y, b.id, 8);
      if (open == null || open > 6 || open <= 1) continue;
      const blocked = botDistTo(room, q.cx, q.cy, g.x, g.y, null, 8);
      if (blocked != null && blocked <= 6 && blocked - open < 3) continue;
      gain += g.shrink ? 1 : 2;
    }
  }
  return gain;
}

// C) BLOQUEIO TÁTICO: só bomba prestes a explodir (congelar estende o bloqueio
// por ~2 s), com o bot inteiramente fora de perigo na janela, que não seja de
// um inimigo já condenado (congelar o salvaria) e com ganho comprovável.
function botNeveFindBlock(room, p, now, safetyMs) {
  const deadline = botDeadline(now);
  const T = now + CHARS.neve.freezeMs;
  let best = null;
  for (const b of room.bombs) {
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    if (b.explodeAt - now >= 900) continue;
    if (b.ownerId !== p.id) {
      const owner = room.players.get(b.ownerId);
      if (owner && owner.inRound && owner.alive && botEnemyDoomedAtFuse(room, owner, now, b)) continue;
    }
    const sim = botSimBombs(room, new Map([[b.id, { explodeAt: T }]]), now, p);
    if (dangerAtBox(sim.danger, p.x, p.y) <= deadline) continue; // fuga garantida: fora de todo perigo
    const gain = botNeveBlockGain(room, p, b, now);
    if (gain <= 0) continue;
    if (!best || gain > best.gain) best = { bomb: b, gain };
  }
  return best;
}

// Heurística ANTIGA ("no chute"): congela qualquer bomba comum adjacente que
// tenha inimigo na área de explosão, que ameace o bot com pavio curto ou que
// seja a própria bomba perto de um inimigo. Hoje só é executada como ERRO de
// baixa precisão — é exatamente o comportamento que parecia "burro".
function botNeveNaiveTarget(room, p, now) {
  let best = null;
  const blind = botBlindRadius(room, p, now);
  for (const b of room.bombs) {
    if (!botBombEligibleToFreeze(b, now)) continue;
    if (botCheb(b.x, b.y, p.cx, p.cy) > 1) continue;
    const set = bombBlastCellSet(room, b);
    let enemiesHit = 0;
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
      const bc = boxCells(q.x, q.y);
      let hit = false;
      for (let cy = bc.t; cy <= bc.b && !hit; cy++) {
        for (let cx = bc.l; cx <= bc.r; cx++) if (set.has(key(cx, cy))) { hit = true; break; }
      }
      if (hit) enemiesHit++;
    }
    const bc = boxCells(p.x, p.y);
    let ownHit = false;
    for (let cy = bc.t; cy <= bc.b && !ownHit; cy++) {
      for (let cx = bc.l; cx <= bc.r; cx++) if (set.has(key(cx, cy))) { ownHit = true; break; }
    }
    let nearEnemy = 99;
    if (b.ownerId === p.id) {
      for (const q of room.players.values()) {
        if (q === p || !q.inRound || !q.alive) continue;
        if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
        nearEnemy = Math.min(nearEnemy, Math.abs(q.cx - b.x) + Math.abs(q.cy - b.y));
      }
    }
    let score = 0;
    const delay = b.explodeAt - now;
    if (enemiesHit > 0) score += 10 + enemiesHit * 3;
    if (ownHit && delay < 900) score += 8;
    if (b.ownerId === p.id && nearEnemy >= 1 && nearEnemy <= 4) score += 6;
    if (score <= 0) continue;
    if (!best || score > best.score) best = { bomb: b, score };
  }
  return best ? best.bomb : null;
}

// Escada de erros do Neve conforme a precisão: com probabilidade P executa o
// plano ótimo; com 1 - P sorteia um erro (mais graves e mais frequentes quanto
// menor a precisão): skip (deixa passar) · target (alvo pior) · overpush
// (empurra uma casa a mais) · naive (congela no chute, heurística antiga) ·
// margin (aceita fuga com a margem reduzida em (1 - P) · 400 ms).
function botNevePickError(lv) {
  const P = botPrecisionOf(lv);
  if (P >= 1) return null; // gênio perfeito: nunca erra e nem consome RNG
  if (Math.random() < P) return null;
  const q = 1 - P;
  const table = [
    ['skip', 1],
    ['target', 1],
    ['overpush', 0.6 + 0.8 * q],
    ['naive', 0.3 + 1.5 * q * q],
    ['margin', 0.5 + 0.7 * q],
  ];
  let total = 0;
  for (const it of table) total += it[1];
  let r = Math.random() * total;
  for (const [tier, weight] of table) {
    r -= weight;
    if (r <= 0) return { tier, cut: (1 - P) * 400 };
  }
  return { tier: 'skip', cut: (1 - P) * 400 };
}

// Decide e executa o congelamento. `inDanger` = o bot está no ramo de perigo do
// botThink: a prioridade é A) salva-vidas e, se ele não se aplica (o bot tem
// fuga), B) abate forçado — o plano já validado garante a fuga depois do
// último empurrão. Fora de perigo: B, C) bloqueio tático, D) guardar. Quando o
// plano B é aceito, grava `p.ai.nevePlan` (executado por botNeveRunPlan) e
// devolve true.
function botNeveFreeze(room, p, now, danger, lv, inDanger) {
  if (cleanChar(p.char) !== 'neve') return false;
  if (p.frozenBombId) {
    const cur = room.bombs.find((b) => b.id === p.frozenBombId && !b.exploding);
    if (cur) return false;
    p.frozenBombId = 0;
  }
  if (now < (p.abilityReadyAt || 0)) return false;
  const P = botPrecisionOf(lv);
  const err = botNevePickError(lv);
  const cut = err && err.tier === 'margin' ? err.cut : 0;
  const safetyMs = Math.max(0, NEVE_SAFETY_MS - cut);
  const dirFor = (b) => dirFromVec(b.x - p.cx, b.y - p.cy) || p.dir || 2;
  const tryFreeze = (b, why, extra) => {
    if (!b) return false;
    const meta = Object.assign({
      why, target: b.id, bombId: b.id, precision: Math.round(P * 100) / 100, err: err ? err.tier : null,
    }, extra || {});
    const res = botUseAbility(room, p, dirFor(b), now, meta);
    return !!(res && res.ok);
  };
  const freezeNaive = () => tryFreeze(botNeveNaiveTarget(room, p, now), 'congelar-chute');
  const randomAdjacent = (exceptId) => {
    const list = room.bombs.filter((b) =>
      botBombEligibleToFreeze(b, now) && botCheb(b.x, b.y, p.cx, p.cy) <= 1 && b.id !== exceptId);
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
  };
  // B) abate forçado: só congela se o plano inteiro já está validado (corredor,
  // prazo, cobertura letal e fuga do bot). Devolve true quando congelou e
  // gravou o plano; false quando não havia plano (ou o congelamento falhou).
  const tryKillPlan = () => {
    const plans = botNeveKillPlans(room, p, now, safetyMs, lv);
    if (!plans.length) return false;
    let plan = plans[0];
    if (err && err.tier === 'target') {
      plan = plans[Math.floor(Math.random() * plans.length)]; // alvo pior entre os planos válidos
    } else if (err && err.tier === 'overpush') {
      // empurra uma casa a mais do que o necessário, se o corredor permitir
      const longer = plans.find((pl) => pl.bombId === plan.bombId && pl.dir === plan.dir && pl.k === plan.k + 1);
      if (longer) plan = longer;
    }
    const b = room.bombs.find((x) => x.id === plan.bombId);
    if (!b) return false;
    const ok = tryFreeze(b, 'abater', {
      planK: plan.k, planFx: plan.F.x, planFy: plan.F.y, planEnemies: plan.enemyIds.length,
    });
    if (!ok) return false;
    p.ai.nevePlan = {
      bombId: plan.bombId, dir: plan.dir, dx: plan.dx, dy: plan.dy,
      startB: plan.startB, F: plan.F, k: plan.k, enemyIds: plan.enemyIds,
      safetyMs: plan.safetyMs, frozenAt: now,
    };
    p.ai.neveEscape = null;
    return true;
  };
  // B2) ataque empurrado: usa a própria bomba congelada para pressionar o
  // inimigo (mesmas garantias de segurança do plano B). Só vale quando o bot
  // está no plano ótimo (precision perto de 1 ou erro de margem); com erros
  // de alvo/empurrão a escada de baixa precisão continua mandando.
  const tryPressPlan = () => {
    if (err && err.tier !== 'margin') return false;
    const plans = botNevePressPlans(room, p, now, safetyMs, lv);
    if (!plans.length) return false;
    const plan = plans[0];
    const b = room.bombs.find((x) => x.id === plan.bombId);
    if (!b) return false;
    const ok = tryFreeze(b, 'abater', {
      planK: plan.k, planFx: plan.F.x, planFy: plan.F.y, planEnemies: plan.enemyIds.length, planPress: 1,
    });
    if (!ok) return false;
    p.ai.nevePlan = {
      bombId: plan.bombId, dir: plan.dir, dx: plan.dx, dy: plan.dy,
      startB: plan.startB, F: plan.F, k: plan.k, enemyIds: plan.enemyIds,
      safetyMs: plan.safetyMs, frozenAt: now,
    };
    p.ai.neveEscape = null;
    return true;
  };

  if (inDanger) {
    // Em perigo a prioridade é A) salva-vidas: sem congelar o bot não alcança
    // uma casa segura antes da explosão; congelar a bomba que bloqueia precisa
    // criar uma rota segura dentro do novo prazo. Só se A não se aplica (o bot
    // consegue fugir) é que B) abate forçado é considerado.
    const save = botNeveFindSave(room, p, now, safetyMs);
    if (save) {
      // O plano de congelar + empurrar (A2) já foi validado aqui: congela e
      // compromete o plano no mesmo ato para o executor não sortear outro erro
      // nem revalidar com margem mais apertada logo em seguida.
      const freezeSave = () => {
        const ok = tryFreeze(save.bomb, 'salvar');
        if (ok && save.push && save.plan) {
          const cur = room.bombs.find((x) => x.id === save.bomb.id);
          if (cur) botNeveCommitEscape(p.ai, cur, save.plan);
        }
        return ok;
      };
      if (!err || err.tier === 'margin') return freezeSave(); // margin já usada em safetyMs
      if (err.tier === 'skip') return false; // deixa passar a ação boa
      if (err.tier === 'naive' || err.tier === 'overpush') return freezeNaive();
      return tryFreeze(randomAdjacent(save.bomb.id), 'congelar-erro'); // target: alvo pior
    }
    if (err && err.tier === 'skip') return false;
    if (err && err.tier === 'naive') return freezeNaive();
    if (tryKillPlan()) return true;
    if (tryPressPlan()) return true;
    if (err && (err.tier === 'target' || err.tier === 'overpush')) {
      return tryFreeze(randomAdjacent(null), 'congelar-erro');
    }
    return false; // sem salva-vidas nem plano de abate: foge
  }

  // Fora de perigo: B) abate forçado, C) bloqueio tático, D) guarda a habilidade.
  if (err && err.tier === 'naive') return freezeNaive();
  if (err && err.tier === 'skip') return false;
  if (tryKillPlan()) return true;
  if (tryPressPlan()) return true;
  if (err && (err.tier === 'target' || err.tier === 'overpush')) {
    // Não havia plano ótimo: com baixa precisão, congela uma bomba qualquer ao alcance.
    return tryFreeze(randomAdjacent(null), 'congelar-erro');
  }
  const block = botNeveFindBlock(room, p, now, safetyMs);
  if (block) return tryFreeze(block.bomb, 'bloquear');
  return false;
}

// Executor do plano B (abate forçado): leva o bot até a casa de apoio, empurra
// a bomba congelada pelo corredor até F e confere a cada passo se o plano ainda
// cabe no prazo e se há fuga depois do último empurrão. Ao chegar em F, para
// de empurrar (o inimigo já está condenado) e devolve false para o botThink
// seguir para a fuga. Devolve true quando assumiu o movimento deste think.
function botNeveRunPlan(room, p, now, danger, lv) {
  const ai = p.ai;
  const pg = ai.nevePlan;
  if (!pg) return false;
  const b = room.bombs.find((x) => x.id === pg.bombId && !x.exploding && x.frozenUntil > now);
  if (!b || p.frozenBombId !== b.id) { ai.nevePlan = null; return false; }
  // Se todos os alvos do plano já morreram, não há mais o que empurrar.
  const anyAlive = pg.enemyIds.some((id) => {
    const q = room.players.get(id);
    return q && q.inRound && q.alive;
  });
  if (!anyAlive) { ai.nevePlan = null; ai.pushGoal = null; return false; }
  const { dx, dy, F, startB, dir } = pg;
  const pushedNow = (b.x - startB.x) * dx + (b.y - startB.y) * dy;
  if (!Number.isInteger(pushedNow) || pushedNow < 0 || pushedNow > pg.k) { ai.nevePlan = null; return false; }
  if (b.x === F.x && b.y === F.y) {
    // Bomba na casa final: inimigo condenado; para de empurrar e foge.
    ai.nevePlan = null;
    ai.pushGoal = null;
    if (ai.mode === 'push') { ai.mode = 'idle'; ai.path.length = 0; }
    return false;
  }
  const remaining = pg.k - pushedNow;
  const stepMs = stepMsForPlayer(p, now);
  const deadline = botDeadline(now);
  const T = b.explodeAt; // congelar não renova o pavio
  if (T <= now + 150) { ai.nevePlan = null; return false; }
  const pushMs = CHARS.neve.pushMs;
  const safetyMs = pg.safetyMs != null ? pg.safetyMs : NEVE_SAFETY_MS;
  const sx = b.x - dx, sy = b.y - dy;
  if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) { ai.nevePlan = null; return false; }
  if (room.map[sy][sx] !== T_EMPTY || solidBombAt(room, sx, sy)) { ai.nevePlan = null; return false; }
  // As OUTRAS bombas continuam valendo; a congelada do plano não conta como
  // ameaça enquanto o plano estiver de pé (o timing abaixo garante a saída).
  const simOthers = botSimBombs(room, new Map([[b.id, { remove: true }]]), now, p);
  const walk = botTimedPath(room, p, simOthers.danger, now, sx, sy, safetyMs);
  if (!walk) { ai.nevePlan = null; return false; }
  // Instante realista do próximo empurrão: quando o bot chega à casa de apoio,
  // vira e encosta na bomba (estimativa conservadora) ou quando a recarga do
  // empurrão libera (nextPushAt), o que vier depois. Os empurrões seguintes
  // saem a cada pushMs.
  const arrive = now + botNevePushEta(p, sx, sy, walk, stepMs);
  const t0 = Math.max(arrive, b.nextPushAt || 0);
  const tLast = t0 + (remaining - 1) * pushMs;
  if (tLast + Math.max(0, safetyMs) > T) { ai.nevePlan = null; return false; }
  if (simOthers.danger[sy][sx] <= t0 + 120) { ai.nevePlan = null; return false; }
  for (let i = pushedNow; i <= pg.k - 2; i++) {
    const wx = startB.x + dx * i, wy = startB.y + dy * i;
    const leaveAt = t0 + (i - pushedNow + 1) * pushMs;
    if (simOthers.danger[wy][wx] <= leaveAt + 120) { ai.nevePlan = null; return false; }
  }
  const simFinal = botSimBombs(room, new Map([[b.id, {
    x: F.x, y: F.y, ex: (F.x + 0.5) * TILE, ey: (F.y + 0.5) * TILE, explodeAt: T,
  }]]), now, p);
  const ex = F.x - 2 * dx, ey = F.y - 2 * dy;
  const esc = botTimedEscape(room, ex, ey, tLast, simFinal, stepMs, now, safetyMs, deadline);
  if (!esc.ok) { ai.nevePlan = null; return false; }
  ai.pushGoal = { bomb: b.id, dir, bx: b.x, by: b.y, sx, sy };
  ai.mode = 'push';
  ai.fleeing = false;
  ai.waitUntil = 0;
  if (walk.length === 0) {
    // Já na casa de apoio: caminha/encosta na bomba; se a recarga do empurrão
    // ainda não liberou, fica pressionando contra ela (o bump só dispara
    // quando nextPushAt chega) em vez de parar longe e perder tempo.
    ai.path = [{ x: (b.x + 0.5) * TILE, y: (b.y + 0.5) * TILE }];
  } else {
    ai.path = walk.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
  }
  ai.thinkAt = now + botFleeReplanMs(lv);
  return true;
}

// EMPURRÃO DE FUGA: uma bomba CONGELADA (de qualquer Neve, inclusive a
// própria) que bloqueia a única rota de fuga pode ser empurrada para o lado ou
// para longe até abrir caminho. Avalia cada bomba congelada e cada direção:
// o bot precisa alcançar a casa de apoio a tempo, empurrar k casas respeitando
// a cadência (pushMs), sobreviver às outras bombas enquanto espera e ter fuga
// segura da posição final considerando a bomba congelada na casa nova (F)
// explodindo no pavio original (com cadeias). Só devolve planos quando SEM
// empurrar não há fuga segura a pé. `opts.freezeId`/`freezeExplodeAt` permitem
// avaliar um alvo que acabou de ser congelado (plano A com empurrão).
function botNevePushEscapePlans(room, p, now, safetyMs, opts) {
  const stepMs = stepMsForPlayer(p, now);
  const deadline = botDeadline(now);
  const pushMs = CHARS.neve.pushMs;
  const freezeId = opts && opts.freezeId != null ? opts.freezeId : null;
  const freezeExplodeAt = opts && opts.freezeExplodeAt != null ? opts.freezeExplodeAt : null;
  const simAll = botSimBombs(room, freezeId != null ? new Map([[freezeId, { explodeAt: freezeExplodeAt }]]) : null, now, p);
  if (botTimedEscape(room, p.cx, p.cy, now, simAll, stepMs, now, safetyMs, deadline).ok) return [];
  const plans = [];
  for (const b of room.bombs) {
    if (b.exploding || b.kind === 'nuke') continue; // NUKE nunca é congelada nem empurrada
    const isFreezeTarget = freezeId != null && b.id === freezeId;
    if (!(b.frozenUntil > now) && !isFreezeTarget) continue;
    const E = isFreezeTarget && freezeExplodeAt != null ? freezeExplodeAt : b.explodeAt;
    if (!(E > now + 150)) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const sx = b.x - dx, sy = b.y - dy;
      if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) continue;
      if (room.map[sy][sx] !== T_EMPTY || solidBombAt(room, sx, sy)) continue;
      let corridor = 0;
      for (let k = 1; k <= NEVE_MAX_PUSHES; k++) {
        const fx = b.x + dx * k, fy = b.y + dy * k;
        if (fx < 0 || fy < 0 || fx >= COLS || fy >= ROWS) break;
        if (room.map[fy][fx] !== T_EMPTY || bombAt(room, fx, fy)) break;
        corridor = k;
      }
      if (!corridor) continue;
      const walk = botTimedPath(room, p, simAll.danger, now, sx, sy, safetyMs);
      if (!walk) continue;
      const arrive = now + botNevePushEta(p, sx, sy, walk, stepMs);
      const t0 = Math.max(arrive, b.nextPushAt || 0);
      for (let k = 1; k <= corridor; k++) {
        const tLast = t0 + (k - 1) * pushMs;
        if (tLast + Math.max(0, safetyMs) > E) break;
        const Fx = b.x + dx * k, Fy = b.y + dy * k;
        let waitSafe = simAll.danger[sy][sx] > t0 + 120;
        for (let i = 1; i < k && waitSafe; i++) {
          // Depois do i-ésimo empurrão a bomba está em B(i) e o bot ocupa
          // B(i-2), caminhando até o apoio B(i-1) do empurrão seguinte.
          const simStage = botSimBombs(room, new Map([[b.id, {
            x: b.x + dx * i, y: b.y + dy * i,
            ex: (b.x + dx * i + 0.5) * TILE, ey: (b.y + dy * i + 0.5) * TILE, explodeAt: E,
          }]]), now, p);
          const leaveAt = t0 + i * pushMs;
          const c1x = b.x + dx * (i - 2), c1y = b.y + dy * (i - 2);
          const c2x = b.x + dx * (i - 1), c2y = b.y + dy * (i - 1);
          if (simStage.danger[c1y][c1x] <= leaveAt + 120 || simStage.danger[c2y][c2x] <= leaveAt + 120) waitSafe = false;
        }
        if (!waitSafe) continue;
        const simFinal = botSimBombs(room, new Map([[b.id, {
          x: Fx, y: Fy, ex: (Fx + 0.5) * TILE, ey: (Fy + 0.5) * TILE, explodeAt: E,
        }]]), now, p);
        const ex = Fx - 2 * dx, ey = Fy - 2 * dy;
        const esc = botTimedEscape(room, ex, ey, tLast, simFinal, stepMs, now, safetyMs, deadline);
        if (!esc.ok) continue;
        plans.push({
          bombId: b.id, dir, dx, dy, k, F: { x: Fx, y: Fy }, startB: { x: b.x, y: b.y },
          t0, tLast, margin: E - tLast, explodeAt: E, safetyMs, steps: esc.steps, walk,
        });
      }
    }
  }
  plans.sort((a, c) => (a.k - c.k) || (c.margin - a.margin) || (a.steps - c.steps));
  return plans;
}

// Compromete um plano de empurrão de fuga no estado da IA (bomba, direção,
// destino final F, origem e prazo). Diferente de ai.nevePlan (abate forçado),
// é usado quando a bomba congelada bloqueia a única rota de saída.
function botNeveCommitEscape(ai, b, plan) {
  ai.neveEscape = {
    bombId: b.id, dir: plan.dir, dx: plan.dx, dy: plan.dy,
    k: plan.k, F: { x: plan.F.x, y: plan.F.y },
    startB: { x: plan.startB.x, y: plan.startB.y },
    explodeAt: plan.explodeAt, safetyMs: plan.safetyMs,
  };
}

// Executor do empurrão de fuga: chamado no ramo de perigo do botThink. Devolve
// true quando assumiu o movimento (ir à casa de apoio e empurrar); false quando
// não há plano (ex.: já existe fuga a pé) e o botThink deve seguir o fluxo
// normal. Um plano escolhido fica COMPROMETIDO em ai.neveEscape: os ciclos
// seguintes não sorteiam outro erro nem rejeitam o plano por revalidação
// conservadora (o timing já foi validado na escolha). Só é abandonado se a
// bomba sumir/mudar, se outra bomba bloquear o apoio ou se o prazo acabar;
// assim que a bomba chega em F, para de empurrar e a fuga normal age.
function botNeveEscapePush(room, p, now, lv) {
  const ai = p.ai;
  if (cleanChar(p.char) !== 'neve') return false;
  if (ai.neveEscapeCheckedAt === now) return false;
  ai.neveEscapeCheckedAt = now;
  if (p.stunUntil && now < p.stunUntil) return false;
  const P = botPrecisionOf(lv);
  const drop = () => {
    ai.neveEscape = null;
    ai.pushGoal = null;
    if (ai.mode === 'push') { ai.mode = 'idle'; ai.path.length = 0; }
    return false;
  };
  if (ai.neveEscape) {
    // Execução de plano comprometido (A2 ou decisão anterior).
    const pg = ai.neveEscape;
    const b = room.bombs.find((x) => x.id === pg.bombId && !x.exploding && x.frozenUntil > now);
    if (!b || b.kind === 'nuke') return drop();
    const pushedNow = (b.x - pg.startB.x) * pg.dx + (b.y - pg.startB.y) * pg.dy;
    if (!Number.isInteger(pushedNow) || pushedNow < 0 || pushedNow > pg.k) return drop();
    if (pushedNow >= pg.k) {
      // Gênio perfeito: terminou os empurrões mas ainda pode estar no apoio
      // atrás da bomba; caminha até a casa que a bomba liberou antes de
      // replanejar a fuga (ali as saídas laterais ficam livres).
      const freedX = b.x - pg.dx, freedY = b.y - pg.dy;
      if (botPerfect(lv) && (p.cx !== freedX || p.cy !== freedY)) {
        ai.pushGoal = null;
        ai.mode = 'push';
        ai.fleeing = false;
        ai.waitUntil = 0;
        ai.path = [{ x: (freedX + 0.5) * TILE, y: (freedY + 0.5) * TILE }];
        ai.thinkAt = now + botFleeReplanMs(lv);
        return true;
      }
      return drop(); // chegou em F: libera a fuga normal
    }
    const E = b.explodeAt;
    if (!(E > now + 120)) return drop();
    const sx = b.x - pg.dx, sy = b.y - pg.dy;
    if (sx < 0 || sy < 0 || sx >= COLS || sy >= ROWS) return drop();
    if (room.map[sy][sx] !== T_EMPTY || solidBombAt(room, sx, sy)) return drop();
    const safetyMs = pg.safetyMs != null ? pg.safetyMs : NEVE_SAFETY_MS;
    const simAll = botSimBombs(room, new Map([[b.id, {
      x: b.x, y: b.y, ex: (b.x + 0.5) * TILE, ey: (b.y + 0.5) * TILE, explodeAt: E,
    }]]), now, p);
    const walk = botTimedPath(room, p, simAll.danger, now, sx, sy, Math.min(safetyMs, 120));
    if (!walk) return drop();
    const stepMs = stepMsForPlayer(p, now);
    const pushMs = CHARS.neve.pushMs;
    const eta = botNevePushEta(p, sx, sy, walk, stepMs);
    const t0 = Math.max(now + eta, b.nextPushAt || 0);
    const tLast = t0 + (pg.k - pushedNow - 1) * pushMs;
    if (tLast + 80 > E) return drop();
    ai.pushGoal = { bomb: b.id, dir: pg.dir, bx: b.x, by: b.y, sx, sy };
    ai.mode = 'push';
    ai.fleeing = false;
    ai.waitUntil = 0;
    // Já na casa de apoio: caminha/encosta na bomba e espera pressionado a
    // recarga do empurrão (o bump só dispara quando nextPushAt chega).
    ai.path = walk.length === 0
      ? [{ x: (b.x + 0.5) * TILE, y: (b.y + 0.5) * TILE }]
      : walk.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
    ai.thinkAt = now + botFleeReplanMs(lv);
    return true;
  }
  const err = botPerfect(lv) ? null : botNevePickError(lv);
  const cut = err && err.tier === 'margin' ? err.cut : 0;
  const safetyMs = Math.max(0, NEVE_SAFETY_MS - cut);
  const plans = botNevePushEscapePlans(room, p, now, safetyMs);
  if (!plans.length) return drop();
  if (err && (err.tier === 'skip' || err.tier === 'target' || err.tier === 'naive')) return drop();
  let plan = plans[0];
  if (err && err.tier === 'overpush') {
    const same = plans.filter((pl) => pl.bombId === plan.bombId && pl.dir === plan.dir);
    if (same.length) plan = same[same.length - 1];
  }
  const b = room.bombs.find((x) => x.id === plan.bombId);
  if (!b) return drop();
  const sx = b.x - plan.dx, sy = b.y - plan.dy;
  const walk = plan.walk || [];
  botNeveCommitEscape(ai, b, plan);
  ai.pushGoal = { bomb: b.id, dir: plan.dir, bx: b.x, by: b.y, sx, sy };
  ai.mode = 'push';
  ai.fleeing = false;
  ai.waitUntil = 0;
  ai.path = walk.length === 0
    ? [{ x: (b.x + 0.5) * TILE, y: (b.y + 0.5) * TILE }]
    : walk.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
  ai.thinkAt = now + botFleeReplanMs(lv);
  return true;
}

// Compatibilidade (testes/ferramentas): devolve o melhor plano de abate
// forçado para as bombas atualmente ao alcance do Neve (sem congelar nada).
function botNevePushPlan(room, p, now, danger, lv) {
  if (cleanChar(p.char) !== 'neve') return null;
  const plans = botNeveKillPlans(room, p, now, NEVE_SAFETY_MS, lv || BOT_LEVELS.medium);
  return plans.length ? plans[0] : null;
}

// Encostado numa bomba congelada e andando contra ela: chama a mesma regra do
// servidor (tryPushFrozenBomb). Se ainda houver folga entre a caixa e a casa
// da bomba, aproxima até tocar a borda antes de empurrar.
function botNeveBump(room, p, dir, now) {
  const ai = p.ai;
  const [dx, dy] = dirDelta(dir);
  const bx = p.cx + dx, by = p.cy + dy;
  const bomb = bombAt(room, bx, by);
  if (!bomb || bomb.exploding || !(bomb.frozenUntil > now)) return false;
  let res = tryPushFrozenBomb(room, p, dir, now);
  if (!res.ok) {
    let tx = p.x, ty = p.y;
    if (dx > 0) tx = bx * TILE - HALF - 0.02;
    else if (dx < 0) tx = (bx + 1) * TILE + HALF + 0.02;
    else if (dy > 0) ty = by * TILE - HALF - 0.02;
    else ty = (by + 1) * TILE + HALF + 0.02;
    if (sweepContinuous(room, p, tx, ty, null)) {
      commitContinuous(room, p, tx, ty, dir, now);
      res = tryPushFrozenBomb(room, p, dir, now);
    }
  }
  if (res.ok) {
    ai.thinkAt = Math.min(ai.thinkAt, botPerfect(botLv(p)) ? now : now + 70);
    return true;
  }
  return false;
}

module.exports = {
  NEVE_SAFETY_MS,
  NEVE_MAX_PUSHES,
  botCheb,
  botBombEligibleToFreeze,
  botSimBombs,
  botTimedEscape,
  botTimedPath,
  botEnemyReachable,
  botEnemyShieldReady,
  botLethalCoverageAt,
  botEnemyReachesNeighbor,
  botEnemyDoomedAtFuse,
  botNevePushEta,
  botNeveKillPlans,
  NEVE_PRESS_MIN_COVER,
  NEVE_PRESS_MAX_OPEN,
  botNevePressPlans,
  botNeveFindSave,
  botDistTo,
  botNeveBlockGain,
  botNeveFindBlock,
  botNeveNaiveTarget,
  botNevePickError,
  botNeveFreeze,
  botNeveRunPlan,
  botNevePushEscapePlans,
  botNeveCommitEscape,
  botNeveEscapePush,
  botNevePushPlan,
  botNeveBump,
};
