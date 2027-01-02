'use strict';

const { COLS, FLAME_MS, MAX_BOMBS, ROWS, TILE, T_BRICK, T_EMPTY, T_WALL, getFuseMs } = require('../config.js');
const { NUKE_RADIUS, bombCenter, nukeBlastCellsAt, nukeRadiusFor } = require('../nuke.js');
const { cleanChar } = require('../characters.js');
const { dirDelta, isRobotBoltLocked, isSupercharged, key, stepMsForPlayer, traceBot } = require('../util.js');
const { BOT_ARENA_AVOID_MS, BOT_ARENA_TRANSIT_EXTRA_MS, BOT_EXIT_MARGIN_MS, BOT_LEVELS, BOT_RING_PLANT_BUFFER, BOT_RING_PLANT_QUIET_MS } = require('./traits.js');
const { boxCells, dirFromVec } = require('../movement.js');
const { bombAt, solidBombAt, placeBomb } = require('../bombs.js');
const { botDeadline, botLv } = require('./ai.js');
const { rules: RULES, maps: MAP_REGISTRY } = require('../../../shared');


// Visão dos bots na nevasca do Laboratório (`lab-blizzard`): durante a
// escuridão (darkness >= 0.5) eles enxergam só RULES.LAB_VISIBILITY_TILES
// casas ao redor de si — o mesmo buraco de visão dos jogadores. Fora do
// evento ou em outros mapas devolve 0 (sem limite).
function botBlindRadius(room, p, now) {
  if (!room || !room.events || !p) return 0;
  const ev = room.events;
  const kinds = Array.isArray(ev.kinds) ? ev.kinds : null;
  const hasLab = kinds ? kinds.indexOf('lab-blizzard') >= 0 : ev.kind === 'lab-blizzard';
  if (!hasLab || !ev.plan) return 0;
  const st = RULES.labStateAt(ev.plan, Math.max(0, (Number(now) || 0) - (Number(ev.startedAt) || 0)));
  return st && st.darkness >= 0.5 ? RULES.LAB_VISIBILITY_TILES : 0;
}
// A entidade na casa (x, y) está dentro do campo de visão `blind` (0 = tudo)?
// Raio circular de `blind` casas, como o buraco de visão desenhado no cliente.
function botSeesCell(p, x, y, blind) {
  if (!(blind > 0)) return true;
  if (!p || p.cx == null || p.cy == null) return true;
  const dx = x - p.cx, dy = y - p.cy;
  return dx * dx + dy * dy <= blind * blind + 1e-9;
}

function botArenaQuiet(room, p, now) {
  const ev = room.events;
  if (!ev || ev.shrinkDone || ev.nextShrinkAt == null || !ev.bounds) return false;
  if (ev.nextShrinkAt - now > BOT_RING_PLANT_QUIET_MS) return false;
  const b = ev.bounds;
  const dist = Math.min(p.cx - b.l, b.r - p.cx, p.cy - b.t, b.b - p.cy);
  return dist <= BOT_RING_PLANT_BUFFER;
}

// Mapa de perigo (ms em que cada casa começa a queimar; Infinity = livre).
// v2: o NUKE marca as casas cobertas pelo círculo medido do centro exato da
// bomba (ex, ey em px) até o centro da casa — inclusive o alvo em pixel
// fracionário e as bombas de outros bots/humanos (lidas do snapshot/room).
// Perigo só dos eventos da arena: todos os anéis que ainda vão fechar (cada
// casa vira parede no seu shrinkTimes[i]) e as casas marcadas pelo evento
// especial (viram parede em events.pending.at). Sem cronograma (compatibilidade), usa nextShrinkAt na
// borda atual de bounds.
// Limites do miolo projetados para o instante t (aplica os anéis agendados
// até t a partir do estado atual).
function projectedBoundsAt(room, t) {
  const ev = room.events;
  if (!ev || !ev.bounds) return null;
  const b = { l: ev.bounds.l, r: ev.bounds.r, t: ev.bounds.t, b: ev.bounds.b };
  if (!ev.schedule) return b;
  const target = RULES.SHRINK_BOUNDS;
  const times = ev.schedule.shrinkTimes || [];
  for (let i = ev.shrinkIdx || 0; i < times.length; i++) {
    if (ev.startedAt + times[i] > t) break;
    if (b.l < target.l) b.l += 1;
    if (b.r > target.r) b.r -= 1;
    if (b.t < target.t) b.t += 1;
    if (b.b > target.b) b.b -= 1;
  }
  return b;
}

// Casas afetadas por um raio pendente: sempre a cruz de alcance 1 (alvo + 4
// vizinhos ortogonais, na ordem alvo/+x/−x/+y/−y), recortada nos limites do
// mapa — inclusive em arena pequena (7×5/5×5). Não existe mais raio fraco.
function boltAreaForStrike(room, s) {
  const cells = [[s.x, s.y], [s.x + 1, s.y], [s.x - 1, s.y], [s.x, s.y + 1], [s.x, s.y - 1]];
  return cells.filter(([x, y]) => x >= 0 && y >= 0 && x < COLS && y < ROWS);
}

// Marca a área dos raios pendentes como perigo no instante do impacto. Bots
// não-Robôs tratam a cruz como zona de perigo nos 2 s até o impacto;
// bots Robô fora do CD não precisam fugir (não levam Shock). Durante o CD
// para receber raio, o Robô trata a área como qualquer outro personagem.
function addBoltDanger(room, d, p, now) {
  const ev = room.events;
  if (!ev || ev.kind !== 'voltaic-gem' || !Array.isArray(ev.pending) || !ev.pending.length) return;
  if (p && cleanChar(p.char) === 'robo' && !isRobotBoltLocked(p, now)) return;
  for (const s of ev.pending) {
    for (const [x, y] of boltAreaForStrike(room, s)) {
      if (s.at < d[y][x]) d[y][x] = s.at;
    }
  }
}

function arenaDangerMap(room, p, now) {
  const d = Array.from({ length: ROWS }, () => new Float64Array(COLS).fill(Infinity));
  const evArena = room.events;
  if (evArena && evArena.bounds && !evArena.shrinkDone && evArena.schedule) {
    // TODOS os anéis que ainda vão fechar, cada um com o seu instante (não só
    // o próximo): em rodadas curtas (1:00) os anéis fecham a cada ~6,7 s e o
    // bot precisa enxergar o anel seguinte antes de o anterior fechar para
    // atravessar o corredor/abrir tijolos com a janela de fuga inteira.
    const target = RULES.SHRINK_BOUNDS;
    const b = { l: evArena.bounds.l, r: evArena.bounds.r, t: evArena.bounds.t, b: evArena.bounds.b };
    const times = evArena.schedule.shrinkTimes || [];
    const add = (x, y, at) => { if (at < d[y][x]) d[y][x] = at; };
    for (let i = evArena.shrinkIdx; i < times.length; i++) {
      const at = evArena.startedAt + times[i];
      let any = false;
      // Mesma ordem de peekNextShrink: colunas esquerda/direita (t..b) e
      // linhas cima/baixo (l..r) com os limites ANTES deste passo.
      if (b.l < target.l) { for (let y = b.t; y <= b.b; y++) add(b.l, y, at); any = true; }
      if (b.r > target.r) { for (let y = b.t; y <= b.b; y++) add(b.r, y, at); any = true; }
      if (b.t < target.t) { for (let x = b.l; x <= b.r; x++) add(x, b.t, at); any = true; }
      if (b.b > target.b) { for (let x = b.l; x <= b.r; x++) add(x, b.b, at); any = true; }
      if (!any) break;
      if (b.l < target.l) b.l += 1;
      if (b.r > target.r) b.r -= 1;
      if (b.t < target.t) b.t += 1;
      if (b.b > target.b) b.b -= 1;
    }
  } else if (evArena && evArena.bounds && !evArena.shrinkDone && evArena.nextShrinkAt != null) {
    // Compatibilidade para eventos sem cronograma (testes antigos): marca a
    // borda atual dos limites como o próximo anel a fechar.
    const b = evArena.bounds;
    const at = evArena.nextShrinkAt;
    for (let y = b.t; y <= b.b; y++) {
      if (at < d[y][b.l]) d[y][b.l] = at;
      if (at < d[y][b.r]) d[y][b.r] = at;
    }
    for (let x = b.l; x <= b.r; x++) {
      if (at < d[b.t][x]) d[b.t][x] = at;
      if (at < d[b.b][x]) d[b.b][x] = at;
    }
  }
  addBoltDanger(room, d, p, now);
  return d;
}

// Conta quantas casas vazias (mapa) encostam nesta casa. 1 = beco sem saída.
function botOpenNeighbors(room, x, y) {
  let n = 0;
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (room.map[ny][nx] === T_EMPTY) n++;
  }
  return n;
}

// Casa vazia ligada ao miolo final da arena por um caminho de casas vazias
// (tijolos e paredes bloqueiam). Muda conforme os tijolos são quebrados.
function arenaCoreReach(room) {
  const reach = Array.from({ length: ROWS }, () => new Uint8Array(COLS));
  const core = RULES.SHRINK_BOUNDS;
  const queue = [];
  for (let y = core.t; y <= core.b; y++) {
    for (let x = core.l; x <= core.r; x++) {
      if (room.map[y][x] === T_EMPTY && !reach[y][x]) {
        reach[y][x] = 1;
        queue.push([x, y]);
      }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head];
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (reach[ny][nx] || room.map[ny][nx] !== T_EMPTY) continue;
      reach[ny][nx] = 1;
      queue.push([nx, ny]);
    }
  }
  return reach;
}

function dangerMap(room, extraBomb, now, p, excludeBombId) {
  // Fechamento da arena: o próximo anel que vira parede (aviso vermelho) vira
  // perigo a partir do instante do fechamento — os bots saem do anel antes de
  // ele fechar, em vez de serem esmagados como qualquer jogador distraído.
  const d = arenaDangerMap(room, p, now);
  // v1.8: Robô Supercharged é imune a explosões de bombas comuns (inclusive
  // as próprias) e atravessa essas chamas; só Nuke e anéis o ameaçam.
  const immuneCommon = !!(p && cleanChar(p.char) === 'robo' && isSupercharged(p, now));
  // Nevasca do Laboratório: na escuridão só entram no mapa de perigo as
  // chamas e bombas visíveis dentro do campo de visão de 2 casas (a bomba
  // fantasma plantada pelo próprio bot é sempre visível).
  const blind = p ? botBlindRadius(room, p, now) : 0;
  // Chamas ativas bloqueiam a casa agora (não são "explosão futura"): marca o
  // instante atual, então nunca contam como destino seguro e são desviadas.
  for (const f of room.flames) {
    if (immuneCommon && f.kind !== 'nuke') continue;
    if (blind > 0 && !botSeesCell(p, f.x, f.y, blind)) continue;
    if (f.until > now && now < d[f.y][f.x]) d[f.y][f.x] = now;
  }
  const bombs = extraBomb ? room.bombs.concat([extraBomb]) : room.bombs;
  for (const b of bombs) {
    if (excludeBombId != null && b.id === excludeBombId) continue;
    if (blind > 0 && b !== extraBomb && !botSeesCell(p, b.x, b.y, blind)) continue;
    // Imune só enquanto o Supercharged ainda estiver ativo no instante da
    // explosão: se o efeito acabar antes do pavio, a bomba comum volta a ferir
    // (plantar perto dela confiando na imunidade que expira era morte certa).
    if (immuneCommon && b.kind !== 'nuke' && isSupercharged(p, b.explodeAt)) continue;
    const t = b.explodeAt;
    if (b.kind === 'nuke') {
      const cen = bombCenter(b);
      const lim = Number(b.range) > 0 ? b.range : NUKE_RADIUS;
      for (const [x, y] of nukeBlastCellsAt(cen.ex, cen.ey, lim, room.map)) {
        if (t < d[y][x]) d[y][x] = t;
      }
      continue;
    }
    if (t < d[b.y][b.x]) d[b.y][b.x] = t;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      for (let i = 1; i <= b.range; i++) {
        const x = b.x + dx * i;
        const y = b.y + dy * i;
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
        const tile = room.map[y][x];
        if (tile === T_WALL) break;
        if (t < d[y][x]) d[y][x] = t;
        if (tile === T_BRICK) break;
      }
    }
  }
  return d;
}

// Menor instante de perigo entre as casas tocadas pela caixa do jogador.
function dangerAtBox(danger, x, y) {
  const c = boxCells(x, y);
  let m = Infinity;
  for (let cy = c.t; cy <= c.b; cy++) {
    for (let cx = c.l; cx <= c.r; cx++) {
      if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return -Infinity;
      if (danger[cy][cx] < m) m = danger[cy][cx];
    }
  }
  return m;
}
function boxTouchesCellPx(x, y, cx, cy) {
  const c = boxCells(x, y);
  return cx >= c.l && cx <= c.r && cy >= c.t && cy <= c.b;
}

// Dá para plantar (bomba comum ou o NUKE da próxima carga) e ainda escapar a
// pé? O fantasma da explosão é medido na posição exata (px) do bot.
function botEscapeInfo(room, p, now, nukeNext) {
  const pcx = p.cx, pcy = p.cy;
  const ghost = nukeNext
    ? { x: pcx, y: pcy, ex: p.x, ey: p.y, range: nukeRadiusFor(p), explodeAt: now + getFuseMs(), kind: 'nuke' }
    : { x: pcx, y: pcy, range: p.range, explodeAt: now + getFuseMs(), kind: 'default' };
  const danger = dangerMap(room, ghost, now, p);
  const stepMs = stepMsForPlayer(p, now);
  const exitMargin = stepMs + BOT_EXIT_MARGIN_MS;
  const deadline = botDeadline(now);
  const queue = [{ x: pcx, y: pcy, d: 0 }];
  const seen = new Set([key(pcx, pcy)]);
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.d > 0 && danger[cur.y][cur.x] > deadline) return { ok: true, steps: cur.d, danger };
    if (cur.d >= 14) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (solidBombAt(room, nx, ny)) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      const arrive = now + (cur.d + 1) * stepMs;
      if (danger[ny][nx] <= arrive + exitMargin) continue;
      queue.push({ x: nx, y: ny, d: cur.d + 1 });
    }
  }
  return { ok: false, steps: Infinity, danger };
}

function canBombSafely(room, p, now) {
  const nukeNext = (p.nuke || 0) > 0 && (p.activeDefault || 0) < 1;
  return botEscapeInfo(room, p, now, nukeNext).ok;
}

// Rota de fuga a pé a partir da casa atual: BFS até a primeira casa sem perigo
// nenhum (tempo de chegada com margem). Retorna { cells, firstDir, safe }.
// Sem rota segura, escolhe o corredor que mais atrasa a explosão.
function botFleePath(room, p, now, danger) {
  const stepMs = stepMsForPlayer(p, now);
  const exitMargin = stepMs + BOT_EXIT_MARGIN_MS;
  const deadline = botDeadline(now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  const scx = p.cx, scy = p.cy;
  // Alcança o miolo final (5×5) a pé, sem quebrar tijolo? Quem já está ligado
  // ao miolo não foge para bolsões sem saída (ex.: uma casa cercada de tijolos
  // atrás do anel, que vira o próximo anel em seguida). Quem ainda está preso
  // num bolsão fechado mantém o comportamento antigo até abrir caminho.
  const coreReach = arenaCoreReach(room);
  const coreOk = !!coreReach[scy][scx];
  // "Casa segura" para a fuga: livre de bombas/chamas dentro do prazo, fora
  // do próximo anel/evento especial que fecha nos próximos segundos e ligada ao
  // miolo do mapa. Sem isso o bot parava em cima da fronteira do anel e
  // ficava oscilando até ser esmagado.
  const cellSafe = (x, y) => danger[y][x] > deadline && arenaDanger[y][x] > arenaCut && (!coreOk || coreReach[y][x]);
  // O bot só atravessa casas que vão virar parede (anel/evento especial) quando
  // já está numa dessas casas e precisa sair para uma casa segura. Quem está
  // em casa segura nunca planeja uma rota que entra no anel.
  const startInArena = arenaDanger[scy][scx] <= arenaCut;
  const arenaPass = (x, y, arrive) => {
    const closeAt = arenaDanger[y][x];
    if (startInArena) return closeAt > arrive + exitMargin + BOT_ARENA_TRANSIT_EXTRA_MS;
    return closeAt > arenaCut;
  };
  // A casa atual já é segura, mas a caixa do jogador pode estar encostando numa
  // casa vizinha que vai queimar (o bot parou em cima da fronteira ao fugir).
  // Não há para onde correr: basta voltar ao centro da casa atual. Sem isso o
  // BFS só olha os vizinhos, não acha rota segura, e o fallback manda atravessar
  // a fronteira de volta — o bot oscila entre as duas casas até o fogo chegar.
  if (cellSafe(scx, scy)) {
    const ccx = (scx + 0.5) * TILE, ccy = (scy + 0.5) * TILE;
    const off = Math.hypot(p.x - ccx, p.y - ccy) > 1.5;
    const cells = off ? [{ x: scx, y: scy }] : [];
    const firstDir = off ? (dirFromVec(ccx - p.x, ccy - p.y) || 0) : 0;
    return { cells, firstDir, safe: true };
  }
  const nodes = [];
  const seen = new Set([key(scx, scy)]);
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    const nx = scx + dx, ny = scy + dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (room.map[ny][nx] !== T_EMPTY) continue;
    if (solidBombAt(room, nx, ny)) continue;
    const k = key(nx, ny);
    if (seen.has(k)) continue;
    // Chega na vizinha em 1 passo; ela precisa continuar segura por mais um
    // passo + margem para dar tempo de atravessá-la e sair antes do perigo.
    if (danger[ny][nx] <= now + stepMs + exitMargin) continue;
    // Célula do anel: só dá para atravessar quando o bot já está ameaçado
    // pela arena e ainda há tempo de sair antes de fechar; o objetivo final
    // é sempre uma casa fora do anel.
    if (!arenaPass(nx, ny, now + stepMs)) continue;
    seen.add(k);
    nodes.push({ x: nx, y: ny, parent: -1, root: nodes.length, dir, d: 1 });
  }
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cellSafe(cur.x, cur.y)) {
      const cells = [];
      let i = head;
      while (i >= 0) {
        cells.push({ x: nodes[i].x, y: nodes[i].y });
        i = nodes[i].parent;
      }
      cells.reverse();
      return { cells, firstDir: nodes[cur.root].dir, safe: true };
    }
    // 48 passos = mapa inteiro: dá para contornar o anel inteiro (inclusive
    // por dentro de casas do próprio anel ainda abertas) até achar uma saída.
    if (cur.d < 48) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        if (solidBombAt(room, nx, ny)) continue;
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        const arrive = now + (cur.d + 1) * stepMs;
        if (danger[ny][nx] <= arrive + exitMargin) continue;
        // atravessar o anel só enquanto dá tempo de chegar e sair antes de fechar
        if (!arenaPass(nx, ny, arrive)) continue;
        seen.add(k);
        nodes.push({ x: nx, y: ny, parent: head, root: cur.root, dir, d: cur.d + 1 });
      }
    }
    head++;
  }
  // Sem rota 100% segura: corre para a direção que deixa a caixa longe das
  // chamas/anel pelo maior tempo (avança enquanto o corredor continuar
  // "menos pior"). Casa fora do anel/evento especial vence qualquer casa que
  // vai virar parede (mesmo que ela "demore mais" para fechar que a explosão):
  // entrar no anel é cair numa armadilha, não é fuga.
  // Quanto a casa atual ainda aguenta (bomba/anel) e quanto dá para alcançar
  // adiante. O fallback só anda se ganhar tempo de verdade: sem isso dois
  // vizinhos igualmente cobertos faziam o bot oscilar de um para o outro até o
  // fogo chegar. O alcance olha até 5 passos (com curvas) exigindo que cada
  // casa ainda esteja livre na chegada — assim um corredor que faz curva e abre
  // numa casa melhor continua valendo, mesmo que o primeiro passo tenha o mesmo
  // prazo da casa atual.
  const cellT = (x, y) => Math.min(danger[y][x], arenaDanger[y][x]);
  const curT = cellT(scx, scy);
  const reachT = (nx, ny) => {
    if (danger[ny][nx] <= now + stepMs + exitMargin) return -Infinity;
    let best = cellT(nx, ny);
    const seen = new Set([key(scx, scy), key(nx, ny)]);
    let frontier = [{ x: nx, y: ny, d: 1 }];
    while (frontier.length) {
      const next = [];
      for (const cur of frontier) {
        if (cur.d >= 5) continue;
        for (let dir = 1; dir <= 4; dir++) {
          const [dx, dy] = dirDelta(dir);
          const x = cur.x + dx, y = cur.y + dy;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
          if (room.map[y][x] !== T_EMPTY || solidBombAt(room, x, y)) continue;
          const k = key(x, y);
          if (seen.has(k)) continue;
          seen.add(k);
          const d = cur.d + 1;
          if (danger[y][x] <= now + d * stepMs + exitMargin) continue;
          const t = cellT(x, y);
          if (t > best) best = t;
          next.push({ x, y, d });
        }
      }
      frontier = next;
    }
    return best;
  };
  // Beco sem saída (só encosta nesta casa) é armadilha quando o anel fecha;
  // só entra nele em último caso (ex.: é a única casa fora da explosão).
  const pickFallback = (deadEnds) => {
    let bDir = 0, bT = -Infinity, bLen = 1, bArenaOk = false;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = scx + dx, ny = scy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY || solidBombAt(room, nx, ny)) continue;
      if ((botOpenNeighbors(room, nx, ny) <= 1) !== deadEnds) continue;
      const arenaOk = arenaDanger[ny][nx] > arenaCut;
      if (bArenaOk && !arenaOk) continue;
      let t = cellT(nx, ny);
      let len = 1;
      for (let i = 2; i <= 4; i++) {
        const mx = scx + dx * i, my = scy + dy * i;
        if (mx < 0 || my < 0 || mx >= COLS || my >= ROWS) break;
        if (room.map[my][mx] !== T_EMPTY || solidBombAt(room, mx, my)) break;
        if (arenaDanger[my][mx] <= arenaCut) break; // não alonga a fuga pelo anel
        if (botOpenNeighbors(room, mx, my) <= 1) break;
        const mt = cellT(mx, my);
        if (mt > t + 150) { t = mt; len = i; } else break;
      }
      const score = Math.max(t, reachT(nx, ny));
      if (!(score > curT + 1)) continue; // não troca uma casa perdida por outra igual
      if (arenaOk && !bArenaOk) {
        bArenaOk = true;
        bT = -Infinity;
      }
      if (score > bT) { bT = score; bDir = dir; bLen = len; }
    }
    return bDir ? { dir: bDir, len: bLen } : null;
  };
  const pick = pickFallback(false) || pickFallback(true);
  const bestDir = pick ? pick.dir : 0;
  const bestLen = pick ? pick.len : 1;
  if (!bestDir) {
    // Nenhuma direção ganha tempo: termina de centralizar na casa atual em vez
    // de parar atravessado na fronteira (com a caixa invadindo a casa vizinha
    // que vai queimar). Já no centro, fica parado.
    const ccx = (scx + 0.5) * TILE, ccy = (scy + 0.5) * TILE;
    const off = Math.hypot(p.x - ccx, p.y - ccy) > 1.5;
    const cells = off ? [{ x: scx, y: scy }] : [];
    const firstDir = off ? (dirFromVec(ccx - p.x, ccy - p.y) || 0) : 0;
    return { cells, firstDir, safe: false };
  }
  const [dx, dy] = dirDelta(bestDir);
  const cells = [];
  for (let i = 1; i <= bestLen; i++) cells.push({ x: scx + dx * i, y: scy + dy * i });
  return { cells, firstDir: bestDir, safe: false };
}

function botEscapeDir(room, p, now, danger) {
  return botFleePath(room, p, now, danger).firstDir;
}

// Existe tijolo destrutível encostado nesta casa? (abrir caminho vale como alvo)
function adjacentBrick(room, x, y) {
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (room.map[ny][nx] === T_BRICK) return true;
  }
  return false;
}

// Navegação por grade (BFS) só por casas completamente livres de perigo:
// pontua power-ups (perto), tijolos adjacentes (abrir caminho) e casas
// adjacentes a inimigos (encurralar, conforme chase/jitter do nível).
function botNavigatePath(room, p, danger, lv, now) {
  const cfg = lv || BOT_LEVELS.medium;
  // Só passa por casas que continuam seguras depois de entrar, atravessar e
  // sair com folga (evita planejar rota através de um anel que vai fechar).
  const deadline = botDeadline(now) + BOT_EXIT_MARGIN_MS + stepMsForPlayer(p, now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  const blind = botBlindRadius(room, p, now);
  const enemyAdj = new Set();
  if (cfg.chase > 0) {
    for (const q of room.players.values()) {
      if (q === p || !q.inRound || !q.alive) continue;
      if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = q.cx + dx, ny = q.cy + dy;
        if (nx >= 0 && ny >= 0 && nx < COLS && ny < ROWS && room.map[ny][nx] === T_EMPTY) {
          enemyAdj.add(key(nx, ny));
        }
      }
    }
  }
  const powerups = new Set();
  for (const u of room.powerups) {
    if (blind > 0 && !botSeesCell(p, u.x, u.y, blind)) continue;
    powerups.add(key(u.x, u.y));
  }
  const nodes = [{ x: p.cx, y: p.cy, d: 0, parent: -1 }];
  const seen = new Set([key(p.cx, p.cy)]);
  let head = 0;
  let bestIdx = -1;
  let bestScore = Infinity;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.d > 0) {
      let score = Infinity;
      if (powerups.has(key(cur.x, cur.y))) score = cur.d;
      if (adjacentBrick(room, cur.x, cur.y)) score = Math.min(score, cur.d * 1.3 + 2);
      if (enemyAdj.has(key(cur.x, cur.y))) score = Math.min(score, cur.d * (0.55 + cfg.chase * 0.6) + 1);
      if (score < Infinity) {
        const s = score + Math.random() * cfg.jitter;
        if (s < bestScore) { bestScore = s; bestIdx = head; }
      }
    }
    if (cur.d < 40) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        if (solidBombAt(room, nx, ny)) continue;
        if (danger[ny][nx] <= deadline) continue;
        if (arenaDanger[ny][nx] <= arenaCut) continue; // próximo anel/evento especial
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        seen.add(k);
        nodes.push({ x: nx, y: ny, d: cur.d + 1, parent: head });
      }
    }
    head++;
  }
  if (bestIdx === -1) return null;
  const cells = [];
  for (let i = bestIdx; i >= 0; i = nodes[i].parent) {
    if (nodes[i].d === 0) break;
    cells.push({ x: nodes[i].x, y: nodes[i].y });
  }
  cells.reverse();
  return { cells, goal: cells[cells.length - 1] };
}

function botNavigate(room, p, danger, lv, now) {
  const res = botNavigatePath(room, p, danger, lv, now);
  if (!res || !res.cells.length) return 0;
  return dirFromVec(res.cells[0].x - p.cx, res.cells[0].y - p.cy);
}

// Sem alvo (sem tijolo/power-up/inimigo por perto): escolhe um ponto livre a
// algumas casas de distância e caminha até lá — explora o mapa em vez de ficar
// parado, mas com pausas naturais entre um destino e outro.
function botWanderPath(room, p, danger, now) {
  const deadline = botDeadline(now) + BOT_EXIT_MARGIN_MS + stepMsForPlayer(p, now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  const nodes = [{ x: p.cx, y: p.cy, d: 0, parent: -1 }];
  const seen = new Set([key(p.cx, p.cy)]);
  const far = [];
  let head = 0;
  while (head < nodes.length) {
    const cur = nodes[head];
    if (cur.d >= 3) far.push(head);
    if (cur.d < 8) {
      for (let dir = 1; dir <= 4; dir++) {
        const [dx, dy] = dirDelta(dir);
        const nx = cur.x + dx, ny = cur.y + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        if (room.map[ny][nx] !== T_EMPTY) continue;
        if (solidBombAt(room, nx, ny)) continue;
        if (danger[ny][nx] <= deadline) continue;
        if (arenaDanger[ny][nx] <= arenaCut) continue; // próximo anel/evento especial
        const k = key(nx, ny);
        if (seen.has(k)) continue;
        seen.add(k);
        nodes.push({ x: nx, y: ny, d: cur.d + 1, parent: head });
      }
    }
    head++;
  }
  if (!far.length) return null;
  const pick = far[Math.floor(Math.random() * far.length)];
  const cells = [];
  for (let i = pick; i >= 0; i = nodes[i].parent) {
    if (nodes[i].d === 0) break;
    cells.push({ x: nodes[i].x, y: nodes[i].y });
  }
  cells.reverse();
  return cells;
}

// Caminho até uma casa específica (usado para reposicionar o NUKE e para o
// Boneco de Neve chegar atrás da bomba congelada). [] = já está na casa;
// null = não dá para chegar a pé por casas livres de perigo.
function botReachPath(room, p, danger, now, tx, ty) {
  if (p.cx === tx && p.cy === ty) return [];
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return null;
  if (room.map[ty][tx] !== T_EMPTY || solidBombAt(room, tx, ty)) return null;
  const deadline = botDeadline(now) + BOT_EXIT_MARGIN_MS + stepMsForPlayer(p, now);
  const arenaDanger = arenaDangerMap(room, p, now);
  const arenaCut = now + BOT_ARENA_AVOID_MS;
  if (arenaDanger[ty][tx] <= arenaCut) return null; // destino dentro do anel/evento especial
  const nodes = [{ x: p.cx, y: p.cy, parent: -1 }];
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
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (solidBombAt(room, nx, ny)) continue;
      if (danger[ny][nx] <= deadline) continue;
      if (arenaDanger[ny][nx] <= arenaCut) continue; // próximo anel/evento especial
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      nodes.push({ x: nx, y: ny, parent: head });
    }
    head++;
  }
  return null;
}

// A bomba comum vale a pena? Inimigo dentro do alcance (caixa tocando qualquer
// casa da linha de fogo) ou tijolo logo à frente (abre caminho/power-up).
function botWantsBomb(room, p, now) {
  const blind = botBlindRadius(room, p, now);
  const enemies = [];
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
    enemies.push(q);
  }
  // v1.8: Robô Supercharged é agressivo — planta cedo quando há um adversário
  // vivo por perto (mesmo sem linha de fogo direta), para encurralar.
  if (cleanChar(p.char) === 'robo' && isSupercharged(p, now)) {
    for (const q of enemies) {
      const d = Math.abs(q.cx - p.cx) + Math.abs(q.cy - p.cy);
      if (d <= (p.range || 1) + 1) return true;
    }
  }
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    for (let i = 1; i <= p.range; i++) {
      const x = p.cx + dx * i;
      const y = p.cy + dy * i;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      const tile = room.map[y][x];
      if (tile === T_WALL) break;
      if (tile === T_BRICK) return true;
      for (const q of enemies) if (boxTouchesCellPx(q.x, q.y, x, y)) return true;
      if (bombAt(room, x, y)) break;
    }
  }
  return false;
}

// Casas cobertas pela explosão de uma bomba já existente (para o congelamento
// do Boneco de Neve avaliar se ela ajuda a atingir um inimigo).
function bombBlastCellSet(room, b) {
  const out = new Set();
  if (b.kind === 'nuke') {
    const cen = bombCenter(b);
    for (const [x, y] of nukeBlastCellsAt(cen.ex, cen.ey, b.range || NUKE_RADIUS, room.map)) out.add(key(x, y));
    return out;
  }
  if (room.map[b.y][b.x] !== T_WALL) out.add(key(b.x, b.y));
  for (let dir = 1; dir <= 4; dir++) {
    const [dx, dy] = dirDelta(dir);
    for (let i = 1; i <= b.range; i++) {
      const x = b.x + dx * i;
      const y = b.y + dy * i;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      const tile = room.map[y][x];
      if (tile === T_WALL) break;
      out.add(key(x, y));
      if (tile === T_BRICK) break;
      if (bombAt(room, x, y)) break;
    }
  }
  return out;
}

// Casas alcançáveis a pé (por casas livres de perigo) até maxDist passos.
function botReachableCells(room, p, danger, now, maxDist) {
  const deadline = botDeadline(now);
  const queue = [{ x: p.cx, y: p.cy, d: 0 }];
  const seen = new Set([key(p.cx, p.cy)]);
  const out = [];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    out.push(cur);
    if (cur.d >= maxDist) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (solidBombAt(room, nx, ny)) continue;
      if (danger[ny][nx] <= deadline) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push({ x: nx, y: ny, d: cur.d + 1 });
    }
  }
  return out;
}

// Monta o plano de fuga: caminho por casas seguras até longe de todas as
// explosões. `immediate` = fuga do próprio plantio (sem erro de deslize).
function botPlanFlee(room, p, now, danger, immediate) {
  const ai = p.ai;
  ai.boltSeek = null;
  const lv = botLv(p);
  const stepMs = stepMsForPlayer(p, now);
  let res = botFleePath(room, p, now, danger);
  // Fácil (escapeSlip) às vezes se atrapalha e escolhe uma saída lateral que
  // não é a rota segura — desde que não seja entrar em chamas imediatas.
  if (!immediate && lv.escapeSlip && !ai.slipped && res.cells.length > 1 && Math.random() < lv.escapeSlip) {
    const opts = [];
    const arenaDanger = arenaDangerMap(room, p, now);
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = p.cx + dx, ny = p.cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY || solidBombAt(room, nx, ny)) continue;
      // o deslize é uma saída lateral pior, nunca para uma casa que fecha em cima
      if (danger[ny][nx] <= now + 2 * stepMs + BOT_EXIT_MARGIN_MS + 400) continue;
      if (arenaDanger[ny][nx] <= now + BOT_ARENA_AVOID_MS) continue;
      if (nx === res.cells[0].x && ny === res.cells[0].y) continue;
      opts.push({ x: nx, y: ny });
    }
    if (opts.length) {
      const pick = opts[Math.floor(Math.random() * opts.length)];
      res = { cells: [pick], firstDir: dirFromVec(pick.x - p.cx, pick.y - p.cy), safe: false };
      ai.slipped = true;
      ai.slipDir = res.firstDir;
      traceBot(room, { t: 'slip', id: p.id, at: now, to: [pick.x, pick.y] });
    }
  }
  ai.path = res.cells.map((c) => ({ x: (c.x + 0.5) * TILE, y: (c.y + 0.5) * TILE }));
  ai.mode = 'flee';
  ai.fleeing = true;
  ai.waitUntil = 0;
  ai.pushGoal = null;
  ai.nevePlan = null;
  ai.neveEscape = null;
  ai.nukeGo = null;
  return res;
}

// Primeiro power-up alcançável a pé (para a Maga saber se algum ficou
// inalcançável e vale a pena pular parede/tijolo até ele).
function botNearestPowerupCell(room, p, danger, now) {
  const deadline = botDeadline(now);
  const blind = botBlindRadius(room, p, now);
  let best = null;
  let bd = 999;
  for (const u of room.powerups) {
    if (blind > 0 && !botSeesCell(p, u.x, u.y, blind)) continue;
    if (danger[u.y][u.x] <= deadline) continue;
    if (solidBombAt(room, u.x, u.y)) continue;
    const d = Math.abs(u.x - p.cx) + Math.abs(u.y - p.cy);
    if (d >= 1 && d < bd) { bd = d; best = u; }
  }
  return best;
}

// Decisão de alto nível (chamada a cada reactMin..reactMax ms conforme o nível).
// Bot preso num bolsão do anel (sem rota a pé até uma casa segura): em vez de
// só correr em círculos até ser esmagado, procura uma casa do bolsão encostada
// num tijolo que, explodido, abre caminho para dentro do mapa — desde que
// ainda dê tempo de a bomba explodir, as chamas apagarem e o bot escapar antes
// de o anel/parede fechar. Casas do anel só são atravessadas com folga; a fuga
// da própria bomba é validada por botEscapeInfo na casa do plantio.
function botArenaBreakout(room, p, now, arenaDanger) {
  const ai = p.ai;
  const stepMs = stepMsForPlayer(p, now);
  const exitMargin = stepMs + BOT_EXIT_MARGIN_MS;
  const scx = p.cx, scy = p.cy;
  const core = RULES.SHRINK_BOUNDS;
  const coreX = (core.l + core.r) / 2, coreY = (core.t + core.b) / 2;
  // 0-1 BFS a partir do miolo final: quantos tijolos faltam quebrar para
  // chegar até ele andando (tijolo custa 1, casa vazia custa 0). O alvo do
  // rompimento passa a ser o tijolo que mais aproxima do miolo — e não só o
  // mais perto geometricamente, que gastava a bomba num beco da borda.
  const INF = 1e9;
  const dig = Array.from({ length: ROWS }, () => new Int32Array(COLS).fill(INF));
  const dq = [];
  for (let y = core.t; y <= core.b; y++) {
    for (let x = core.l; x <= core.r; x++) {
      if (room.map[y][x] === T_EMPTY) { dig[y][x] = 0; dq.push([x, y]); }
    }
  }
  while (dq.length) {
    let bi = 0;
    for (let i = 1; i < dq.length; i++) if (dig[dq[i][1]][dq[i][0]] < dig[dq[bi][1]][dq[bi][0]]) bi = i;
    const [cx, cy] = dq.splice(bi, 1)[0];
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const tile = room.map[ny][nx];
      if (tile === T_WALL) continue;
      const nd = dig[cy][cx] + (tile === T_BRICK ? 1 : 0);
      if (nd < dig[ny][nx]) { dig[ny][nx] = nd; dq.push([nx, ny]); }
    }
  }
  const nodes = [{ x: scx, y: scy, parent: -1, d: 0, dir: 0 }];
  const seen = new Set([key(scx, scy)]);
  let best = null;
  for (let head = 0; head < nodes.length && head < 70; head++) {
    const cur = nodes[head];
    const arrive = now + cur.d * stepMs;
    let brickDist = Infinity;
    let brick = null;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const bx = cur.x + dx, by = cur.y + dy;
      if (bx < 0 || by < 0 || bx >= COLS || by >= ROWS) continue;
      if (room.map[by][bx] !== T_BRICK) continue;
      const dist = dig[by][bx] * 100 + Math.abs(bx - coreX) + Math.abs(by - coreY);
      if (dist < brickDist) { brickDist = dist; brick = [bx, by]; }
    }
    if (brick) {
      const leaveAt = arrive + getFuseMs() + FLAME_MS + 2 * exitMargin + 250;
      const closeAt = arenaDanger[cur.y][cur.x];
      if (closeAt > leaveAt) {
        const probe = cur.d === 0 ? p : {
          cx: cur.x, cy: cur.y, x: (cur.x + 0.5) * TILE, y: (cur.y + 0.5) * TILE,
          range: p.range, speed: p.speed,
        };
        if (botEscapeInfo(room, probe, arrive, false).ok) {
          const score = cur.d + 0.35 * brickDist;
          if (!best || score < best.score) best = { idx: head, d: cur.d, x: cur.x, y: cur.y, brick, score };
        }
      }
    }
    if (cur.d >= 12) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const [dx, dy] = dirDelta(dir);
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (room.map[ny][nx] !== T_EMPTY) continue;
      if (solidBombAt(room, nx, ny)) continue;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      const na = now + (cur.d + 1) * stepMs;
      // Atravessar casa do anel só com folga para chegar, parar, explodir e sair.
      if (arenaDanger[ny][nx] <= now + BOT_ARENA_AVOID_MS &&
          !(arenaDanger[ny][nx] > na + exitMargin + BOT_ARENA_TRANSIT_EXTRA_MS)) continue;
      seen.add(k);
      nodes.push({ x: nx, y: ny, parent: head, d: cur.d + 1, dir });
    }
  }
  if (!best) return false;
  if (best.d > 0) {
    // Caminha até a casa do plantio; o próximo botThink reavalia (e planta ao chegar).
    const path = [];
    for (let i = best.idx; i > 0; i = nodes[i].parent) {
      path.push({ x: (nodes[i].x + 0.5) * TILE, y: (nodes[i].y + 0.5) * TILE });
    }
    path.reverse();
    ai.path = path;
    ai.mode = 'flee';
    ai.fleeing = true;
    ai.waitUntil = 0;
    ai.pushGoal = null;
    ai.nevePlan = null;
    ai.neveEscape = null;
    ai.nukeGo = null;
    ai.thinkAt = now + Math.max(60, botLv(p).fleeReplanMs || 110);
    return 1; // a caminho do ponto de plantio
  }
  if (now < (ai.bombCooldown || 0)) return false;
  const ccx = (scx + 0.5) * TILE, ccy = (scy + 0.5) * TILE;
  if (Math.hypot(p.x - ccx, p.y - ccy) > 6) {
    // A bomba fica na casa atual: volta ao centro para não deslizar para a vizinha.
    ai.path = [{ x: ccx, y: ccy }];
    ai.mode = 'flee';
    ai.fleeing = true;
    ai.waitUntil = 0;
    ai.thinkAt = now + 70;
    return 1;
  }
  if (!p.alive || !p.inRound || p.activeBombs >= MAX_BOMBS) return false;
  if (!botEscapeInfo(room, p, now, false).ok) return false;
  if (!placeBomb(room, p, now, null)) return false;
  traceBot(room, { t: 'arenaBreakout', id: p.id, at: now, cell: [scx, scy], brick: best.brick });
  const lv = botLv(p);
  ai.bombCooldown = now + lv.cdMin + Math.random() * (lv.cdMax - lv.cdMin);
  return 2; // bomba plantada
}

// v1.8: bot Robô — busca o alvo de um raio pendente para virar Supercharged.
// Só vale se o alvo é chão vazio, sem bomba/chama iminente e alcançável a pé
// com folga antes do impacto. Se já estiver Supercharged, só busca quando o
// efeito atual está perto de acabar e a potência nova é >= a atual.
function botBoltCellClear(room, tx, ty, at, now) {
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return false;
  if (room.map[ty][tx] !== T_EMPTY || solidBombAt(room, tx, ty)) return false;
  for (const f of room.flames) {
    if (f.until > now && f.x === tx && f.y === ty) return false;
  }
  for (const b of room.bombs) {
    if (b.exploding) continue;
    let hits = false;
    if (b.kind === 'nuke') {
      const cen = bombCenter(b);
      for (const [x, y] of nukeBlastCellsAt(cen.ex, cen.ey, b.range || NUKE_RADIUS, room.map)) {
        if (x === tx && y === ty) { hits = true; break; }
      }
    } else if (b.x === tx && b.y === ty) {
      hits = true;
    } else {
      for (let dir = 1; dir <= 4 && !hits; dir++) {
        const [dx, dy] = dirDelta(dir);
        for (let i = 1; i <= b.range; i++) {
          const x = b.x + dx * i, y = b.y + dy * i;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
          const tile = room.map[y][x];
          if (tile === T_WALL) break;
          if (x === tx && y === ty) { hits = true; break; }
          if (tile === T_BRICK) break;
          if (bombAt(room, x, y)) break;
        }
      }
    }
    if (hits && b.explodeAt <= at + 250) return false;
  }
  return true;
}

function botBoltSeekTarget(room, p, now, danger) {
  if (cleanChar(p.char) !== 'robo' || !p.alive || !p.inRound) return null;
  // v1.9: durante o CD para receber raio o Robô não pode absorver outro raio
  // (seria como qualquer outro personagem: morreria na casa alvo).
  if (isRobotBoltLocked(p, now)) return null;
  const ev = room.events;
  if (!ev || ev.kind !== 'voltaic-gem' || !Array.isArray(ev.pending) || !ev.pending.length) return null;
  const already = isSupercharged(p, now);
  if (already) {
    const rem = Math.max(0, p.superchargedUntil - now);
    const nearEnd = rem <= Math.max(1200, (p.superchargedTotal || 1) * 0.35);
    if (!nearEnd) return null;
  }
  for (const s of ev.pending) {
    if (s.at <= now) continue;
    if (already && s.potency < (p.superchargedPotency || 0) - 1e-9) continue;
    const tx = s.x, ty = s.y;
    if (!botBoltCellClear(room, tx, ty, s.at, now)) continue;
    if (p.cx === tx && p.cy === ty) return { x: tx, y: ty, at: s.at, potency: s.potency, path: [] };
    const path = botReachPath(room, p, danger, now, tx, ty);
    if (path == null) continue;
    const stepMs = stepMsForPlayer(p, now);
    const travel = (path.length + 1) * stepMs;
    if (now + travel + 250 > s.at) continue; // não chega com folga antes do impacto
    return { x: tx, y: ty, at: s.at, potency: s.potency, path };
  }
  return null;
}

// Adversário vivo mais próximo (distância Manhattan em casas). Na escuridão
// da nevasca (now informado) só considera adversários dentro da visão de 2 casas.
function botNearestEnemy(room, p, now) {
  let best = null;
  let bd = Infinity;
  const blind = now != null ? botBlindRadius(room, p, now) : 0;
  for (const q of room.players.values()) {
    if (q === p || !q.inRound || !q.alive) continue;
    if (blind > 0 && !botSeesCell(p, q.cx, q.cy, blind)) continue;
    const d = Math.abs(q.cx - p.cx) + Math.abs(q.cy - p.cy);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

// Rota de caça do Robô Supercharged: casa livre mais próxima do adversário
// (a própria casa dele ou vizinhança a até 2 casas) alcançável a pé.
function botHuntPath(room, p, danger, now, tgt) {
  let best = null;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > 2) continue;
      const tx = tgt.cx + dx, ty = tgt.cy + dy;
      if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) continue;
      if (room.map[ty][tx] !== T_EMPTY || solidBombAt(room, tx, ty)) continue;
      const path = botReachPath(room, p, danger, now, tx, ty);
      if (path == null) continue;
      const score = path.length + (Math.abs(dx) + Math.abs(dy)) * 0.01;
      if (!best || score < best.score) best = { x: tx, y: ty, path, score };
    }
  }
  return best;
}

module.exports = {
  botBlindRadius,
  botSeesCell,
  botArenaQuiet,
  projectedBoundsAt,
  boltAreaForStrike,
  addBoltDanger,
  arenaDangerMap,
  botOpenNeighbors,
  arenaCoreReach,
  dangerMap,
  dangerAtBox,
  boxTouchesCellPx,
  botEscapeInfo,
  canBombSafely,
  botFleePath,
  botEscapeDir,
  adjacentBrick,
  botNavigatePath,
  botNavigate,
  botWanderPath,
  botReachPath,
  botWantsBomb,
  bombBlastCellSet,
  botReachableCells,
  botPlanFlee,
  botNearestPowerupCell,
  botArenaBreakout,
  botBoltCellClear,
  botBoltSeekTarget,
  botNearestEnemy,
  botHuntPath,
};
