'use strict';

/*
 * Teste de fumaça do servidor Bombarena.
 * Sobe o servidor em uma porta de teste e simula clientes WebSocket reais.
 * Uso: node test/smoke.js
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

// Código-fonte do servidor para as verificações estáticas: lê o manifesto
// compartilhado, todos os módulos de src/server/ (descobertos automaticamente,
// em ordem determinística) e o ponto de composição server.js. Novos módulos
// entram sozinhos, sem lista manual para manter.
function readServerSource() {
  const root = path.join(__dirname, '..');
  const files = ['shared/characters.js'];
  const walk = (rel) => {
    const dir = path.join(root, rel);
    for (const name of fs.readdirSync(dir).sort()) {
      const childRel = rel + '/' + name;
      const st = fs.statSync(path.join(root, childRel));
      if (st.isDirectory()) walk(childRel);
      else if (name.endsWith('.js')) files.push(childRel);
    }
  };
  walk('src/server');
  files.push('server.js');
  return files.map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
}

// Código-fonte do subsistema de eventos da arena (eventos, projeção,
// fechamento em anéis, motor da borboleta e ponte de injeção).
function readArenaSource() {
  const root = path.join(__dirname, '..');
  const rels = [
    'src/server/arena-events.js', 'src/server/arena-info.js', 'src/server/arena-bridge.js',
    'src/server/arena/shrink.js', 'src/server/arena/thief.js',
  ];
  return rels.map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
}

// SMOKE_PORT permite rodar a suíte em outra porta quando a 3999 está ocupada
// (ex.: por outro worktree rodando os testes ao mesmo tempo).
const PORT = Number(process.env.SMOKE_PORT) || 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}`;
const TILE = 48;
const STEP_BASE0 = 300; // ms por casa no nível de velocidade 0 (STEP_BASE padrão do servidor)
const SPEED0 = TILE / STEP_BASE0; // px/ms no nível de velocidade 0 (mesma conta do servidor)

let passed = 0;

function assert(cond, label) {
  if (!cond) throw new Error('FALHOU: ' + label);
  passed++;
  console.log('  ok  ' + label);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

class TestClient {
  constructor(ws) {
    this.ws = ws;
    this.queue = [];
    this.waiters = [];
    this.lastState = null;
    this.lastRoom = null;
    this.closed = false;
    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch (_) {
        return;
      }
      if (msg.t === 'state') this.lastState = msg;
      if (msg.t === 'room') this.lastRoom = msg;
      this.queue.push(msg);
      this.flush();
    });
    ws.on('close', () => {
      this.closed = true;
    });
  }

  // Resolve os waiters em ordem cronológica: o primeiro que casar com alguma
  // mensagem da fila consome tudo até ela (mensagens mais antigas ficam obsoletas).
  flush() {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (let wi = 0; wi < this.waiters.length; wi++) {
        const w = this.waiters[wi];
        let idx = -1;
        for (let i = 0; i < this.queue.length; i++) {
          let ok = false;
          try {
            ok = w.pred(this.queue[i]);
          } catch (_) {
            ok = false;
          }
          if (ok) {
            idx = i;
            break;
          }
        }
        if (idx !== -1) {
          const m = this.queue[idx];
          this.queue.splice(0, idx + 1);
          clearTimeout(w.timer);
          this.waiters.splice(wi, 1);
          w.resolve(m);
          progressed = true;
          break;
        }
      }
    }
  }

  static async connect(url = WS_URL) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return new TestClient(ws);
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  // Relato de movimento client-side por pixel (como o game.js envia): seq incremental.
  move(state) {
    this.moveSeq = (this.moveSeq || 0) + 1;
    this.send({ t: 'move', seq: this.moveSeq, ...state });
    return this.moveSeq;
  }

  drain() {
    this.queue.length = 0;
  }

  waitFor(pred, timeout = 6000, label = 'mensagem') {
    const idx = this.queue.findIndex((m) => {
      try {
        return pred(m);
      } catch (_) {
        return false;
      }
    });
    if (idx !== -1) {
      const matched = this.queue[idx];
      this.queue.splice(0, idx + 1);
      return Promise.resolve(matched);
    }
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      w.timer = setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i !== -1) this.waiters.splice(i, 1);
        reject(new Error(`timeout esperando ${label}`));
      }, timeout);
      this.waiters.push(w);
    });
  }

  waitState(pred, timeout = 6000, label = 'state') {
    return this.waitFor((m) => m.t === 'state' && pred(m), timeout, label);
  }

  close() {
    try {
      this.ws.close();
    } catch (_) {
      /* ignora */
    }
  }
}

async function waitHealth(base = BASE, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(base + '/healthz');
      if (res.ok) return await res.json();
    } catch (_) {
      /* ainda subindo */
    }
    await sleep(100);
  }
  throw new Error('servidor não respondeu ao healthz');
}

async function apiRooms(base = BASE) {
  const res = await fetch(base + '/api/rooms', { cache: 'no-store' });
  if (!res.ok) throw new Error('/api/rooms respondeu ' + res.status);
  return res.json();
}

// Sobe um servidor temporário com variáveis ARENA_* próprias (tempos curtos) e
// garante o encerramento no fim do teste.
async function withTestServer(port, env, fn) {
  const base = `http://127.0.0.1:${port}`;
  const url = `ws://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, ARENA_BOT_PRECISION: '', PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  try {
    await waitHealth(base, 8000);
    return await fn({ base, url, health: await waitHealth(base) });
  } catch (err) {
    err.message += '\n--- log do servidor de teste ---\n' + logs;
    throw err;
  } finally {
    try {
      child.kill();
    } catch (_) {
      /* ignora */
    }
    await sleep(150);
  }
}

// Anda por pixel na velocidade normal (nível 0), enviando posições parciais a
// cada ~50 ms como o cliente faz. O crédito de movimento do servidor acompanha.
async function walkPx(client, from, to, opts = {}) {
  const stepMs = opts.stepMs || 50;
  const chunk = opts.chunk != null ? opts.chunk : SPEED0 * stepMs;
  const [fx, fy] = from;
  const [tx, ty] = to;
  const total = Math.hypot(tx - fx, ty - fy);
  if (total < 0.01) return;
  const dir = tx !== fx ? (tx > fx ? 4 : 3) : (ty > fy ? 2 : 1);
  let travelled = 0;
  while (travelled < total - 0.01) {
    travelled = Math.min(total, travelled + chunk);
    const t = travelled / total;
    client.move({ x: round2(fx + (tx - fx) * t), y: round2(fy + (ty - fy) * t), dir });
    await sleep(stepMs);
  }
}

async function testRoomWithBots() {
  console.log('\n[1] Sala com 2 humanos + 2 bots (movimento por pixel)');
  const a = await TestClient.connect();
  a.send({ t: 'create', name: 'Ana', pid: 'ana123456' });
  const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Ana');
  assert(ja.you.host === true, 'criador vira anfitrião');
  assert(ja.players.length === 1, 'sala começa com 1 jogador');
  const code = ja.code;

  const b = await TestClient.connect();
  b.send({ t: 'join', room: code, name: 'Bia', pid: 'bia123456' });
  const jb = await b.waitFor((m) => m.t === 'joined', 3000, 'joined Bia');
  assert(jb.you.host === false, 'segundo jogador não é anfitrião');
  assert(jb.players.length === 2, 'sala com 2 jogadores');
  assert(jb.players.find((p) => p.id === 'bia123456').slot === 1, 'Bia pega o slot 1 (diagonal)');

  a.send({ t: 'addBot' });
  await a.waitFor((m) => m.t === 'room' && m.players.length === 3, 3000, 'room 3');
  a.send({ t: 'addBot' });
  await b.waitFor((m) => m.t === 'room' && m.players.length === 4, 3000, 'room 4');
  assert(true, 'dois bots adicionados');

  // não-host não inicia
  b.send({ t: 'start' });
  await sleep(150);
  assert(!b.lastState, 'não-anfitrião não consegue iniciar');

  a.send({ t: 'start' });
  const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início da partida');
  assert(s0.map.length === 15 * 13, 'mapa tem 195 casas');
  assert(s0.players.length === 4 && s0.players.every((p) => p.alive && p.inRound), '4 jogadores vivos na rodada');
  const ana = s0.players.find((p) => p.id === 'ana123456');
  const bia = s0.players.find((p) => p.id === 'bia123456');
  assert(ana.cx === 1 && ana.cy === 1, 'Ana nasce em (1,1)');
  assert(ana.x === 72 && ana.y === 72, 'Ana nasce no centro da casa em px (72, 72)');
  assert(bia.cx === 13 && bia.cy === 11, 'Bia nasce em (13,11)');
  assert(bia.x === 648 && bia.y === 552, 'Bia nasce no centro da casa em px (648, 552)');
  assert(
    s0.players.every((p) => typeof p.name === 'string' && p.name.trim().length > 0) &&
      ana.name === 'Ana' && bia.name === 'Bia' &&
      s0.players.filter((p) => p.bot).length === 2 &&
      s0.players.filter((p) => p.bot).every((p) => /^Bot /.test(p.name)),
    'v1.8.1: snapshot traz name para todos os jogadores (humanos Ana/Bia e bots "Bot ...") — dado já existia; o cliente é que limitava o apelido a p.bot'
  );
  assert(s0.map[1 * 15 + 2] === '0' && s0.map[2 * 15 + 1] === '0', 'saídas do spawn estão livres');
  assert(s0.event && s0.event.w === 13 && s0.event.h === 11, 'evento da arena começa com área 13x11');
  assert(s0.event && s0.event.w === 13 && s0.event.h === 11, 'evento da arena começa com área 13x11');
  assert(
    typeof s0.event.strikes.nextIn === 'number' && typeof s0.event.shrinkIn === 'number' && typeof s0.event.limitIn === 'number' &&
      s0.event.kind === 'voltaic-gem' && s0.event.name === 'Raio da Arena Voltaica' &&
      !('icon' in s0.event) && !('tone' in s0.event) && !('pendingLabel' in s0.event) && !('nextLabel' in s0.event) &&
      Array.isArray(s0.event.strikes.pending) && s0.event.strikes.pending.length === 0 &&
      s0.event.strikes.total === 28 && s0.event.strikes.placed === 0 && s0.event.strikes.marking === false &&
      s0.event.ringCount === 4 && s0.event.limitMs === 90000,
    'v1.8.0: snapshot do mapa padrão (Arena Voltaica) traz tempo limite (1:30), 4 anéis e o evento Raio da Arena Voltaica (28 raios em 1:30; sem icon/tone/labels; strikes.pending é array vazio)'
  );
  assert(
    Array.isArray(s0.event.nextSides) && s0.event.nextSides.join(',') === 'l,r,t,b' && s0.event.bounds &&
      s0.event.bounds.l === 1 && s0.event.bounds.r === 13 && s0.event.bounds.t === 1 && s0.event.bounds.b === 11 &&
      s0.event.strikes.warnMs === 2000 && !('cadenceMs' in s0.event.strikes),
    'snapshot traz o aviso antecipado da área que vai fechar (1 bloco de cada lado) e o aviso de 2 s do raio (sem cadenceMs)'
  );
  assert(
    s0.event.shrinkPreviewMs === 5000 && s0.event.shrinkIn > 0 && s0.event.shrinkIn <= 30000 &&
      s0.event.strikes.nextIn > 0 && s0.event.strikes.nextIn <= 24500,
    'fechamento começa em T/3 (0:30 no limite padrão de 1:30), com prévia de min(10 s, intervalo/2) = 5 s; primeiro impacto do raio em T/4 + 2 s = 24,5 s (marcação em T/4 = 22,5 s)'
  );

  // Movimento contínuo por pixel: Bia sobe 24 px (metade de uma casa) e para entre casas.
  const BIA = 'bia123456';
  const ANA = 'ana123456';
  const biaOf = (m) => m.players.find((q) => q.id === BIA);
  const anaOf = (m) => m.players.find((q) => q.id === ANA);
  b.drain();
  b.move({ x: 648, y: 528, dir: 1 });
  const sHalf = await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.y === 528 && p.cy === 11 && p.cx === 13;
  }, 2000, 'Bia entre as casas');
  const pHalf = biaOf(sHalf);
  assert(pHalf.y === 528 && pHalf.x === 648, 'servidor aceita posição intermediária por pixel (meia casa)');
  assert(pHalf.cy === 11 && pHalf.cx === 13, 'casa do centro continua (13,11) enquanto anda entre casas');
  await sleep(350);
  const pStill = biaOf(b.lastState);
  assert(pStill.y === 528 && pStill.cy === 11, 'jogador para entre as casas e permanece lá sem novos relatos');

  // Retoma depois de reabastecer o crédito de movimento e chega ao centro da casa (13,10)
  await sleep(150);
  b.move({ x: 648, y: 504, dir: 1 });
  const sCell = await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.y === 504 && p.cy === 10;
  }, 2000, 'Bia na casa (13,10)');
  assert(biaOf(sCell).cx === 13 && biaOf(sCell).cy === 10, 'Bia chega ao centro da casa (13,10) andando por pixel');

  // Validação no servidor: parede (borda direita) e teleporte são recusados sem mudar a posição
  await sleep(80);
  const seqWall = b.move({ x: 678, y: 504, dir: 4 });
  const sWall = await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.seq === seqWall;
  }, 1500, 'processamento do movimento contra a parede');
  const wallPos = biaOf(sWall);
  assert(wallPos.x === 648 && wallPos.y === 504 && wallPos.cy === 10, 'servidor recusa movimento contra a parede');
  const seqTp = b.move({ x: 360, y: 360, dir: 1 });
  const sTp = await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.seq === seqTp;
  }, 1500, 'processamento do teleporte');
  const tpPos = biaOf(sTp);
  assert(tpPos.x === 648 && tpPos.y === 504 && tpPos.cy === 10, 'servidor recusa teleporte/salto acima da velocidade');

  // Volta ao spawn e testa movimento horizontal por pixel até a casa (12,11).
  // Anda em passos parciais como o cliente real (~50 ms): com STEP_BASE=300 o
  // crédito de rajada é 0,16*260+2 = 43,6 px, então um salto único de 48 px é
  // recusado pelo servidor (comportamento correto de velocidade).
  await walkPx(b, [648, 504], [648, 552]);
  await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.y === 552 && p.cx === 13 && p.cy === 11;
  }, 2000, 'Bia de volta ao spawn');
  assert(true, 'Bia volta a andar normalmente após relatos recusados');
  await sleep(150);
  await walkPx(b, [648, 552], [600, 552]);
  const sLeft = await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.x === 600 && p.cx === 12 && p.cy === 11;
  }, 2000, 'Bia na casa (12,11)');
  assert(biaOf(sLeft).cx === 12 && biaOf(sLeft).x === 600, 'movimento horizontal por pixel entra na casa (12,11)');
  await sleep(150);
  await walkPx(b, [600, 552], [648, 552]);
  await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.x === 648 && p.cx === 13 && p.cy === 11;
  }, 2000, 'Bia de volta ao spawn (2)');
  assert(true, 'Bia retorna ao spawn andando para a direita');

  // Toque rápido: Ana desce ~53 px (um toque curto), para e depois volta ao spawn
  a.drain();
  await walkPx(a, [72, 72], [72, 125]);
  const sTap = await a.waitState((m) => {
    const p = anaOf(m);
    return p && p.y === 125 && p.cy === 2;
  }, 1500, 'toque curto de Ana');
  assert(anaOf(sTap).cy === 2 && anaOf(sTap).y === 125, 'toque curto desce cerca de uma casa e para');
  await sleep(300);
  const tapLater = anaOf(a.lastState);
  assert(tapLater.y === 125 && tapLater.cy === 2, 'Ana permanece parada após o toque curto');
  await sleep(200);
  await walkPx(a, [72, 125], [72, 72]);
  await a.waitState((m) => {
    const p = anaOf(m);
    return p && p.y === 72 && p.cy === 1 && p.cx === 1;
  }, 1500, 'Ana voltou ao spawn');
  assert(true, 'segundo toque curto volta ao spawn');

  // Bomba da Ana no próprio spawn -> Ana morre
  a.send({ t: 'bomb' });
  const sBomb = await a.waitFor(
    (m) => m.t === 'state' && m.bombs.some((bm) => bm.x === 1 && bm.y === 1 && bm.owner === ANA),
    1500,
    'bomba em (1,1)'
  );
  assert(sBomb.bombs.some((bm) => bm.x === 1 && bm.y === 1 && bm.owner === ANA), 'bomba colocada no próprio spawn');
  const bombInfo = sBomb.bombs.find((bm) => bm.x === 1 && bm.y === 1);
  assert(typeof bombInfo.left === 'number' && bombInfo.left > 0, 'snapshot da bomba traz o tempo restante (para o escurecimento do botão)');

  const sBoom = await a.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.x === 1 && f.y === 1), 4000, 'explosão');
  assert(sBoom.flames.length > 0, 'explosão gerou chamas');
  const boomFx = sBoom.fx.find((f) => f.k === 'boom' && f.x === 1 && f.y === 1);
  assert(boomFx.range === 1, 'alcance inicial da explosão é 1');
  const bombCells = sBoom.flames.map((f) => `${f.x},${f.y}`);
  assert(
    bombCells.includes('1,1') && bombCells.includes('2,1') && bombCells.includes('1,2'),
    'chamas em cruz a partir de (1,1)'
  );

  const sDead = await a.waitState((m) => {
    const p = anaOf(m);
    return p && p.alive === false;
  }, 1500, 'Ana eliminada');
  const sawDieFx = [...(sBoom.fx || []), ...(sDead.fx || [])].some((f) => f.k === 'die');
  assert(sawDieFx, 'evento de morte enviado');
  assert(sDead.phase === 'playing', 'rodada continua com os bots vivos');

  // Bots devem se mexer ou colocar bomba
  await sleep(2500);
  const latest = a.lastState;
  const botMoved = latest.players.some(
    (p) => p.bot && ((p.cx !== (p.slot === 2 ? 13 : 1)) || (p.cy !== (p.slot === 3 ? 11 : 1)))
  );
  assert(botMoved, 'bots se movimentam sozinhos');
  assert(latest.players.every((p) => typeof p.alive === 'boolean'), 'estado consistente após alguns segundos');

  const health = await waitHealth();
  assert(health.ok === true, 'healthz continua ok');
  assert(
    typeof health.version === 'string' && /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(health.version) && health.version === '1.9.1',
    'healthz informa a versão do jogo (v1.9.1)'
  );
  assert(
    Array.isArray(health.timeLimitOptionsSec) && health.timeLimitOptionsSec.join(',') === '90,120,150,180' &&
      health.defaultTimeLimitSec === 90 && Array.isArray(health.mapIds) && health.mapIds.includes('arena-voltaica') && health.mapIds.includes('campos-gramados') &&
      health.mapIds.includes('laboratorio-abandonado') &&
      health.mapIds.length === 3 && health.defaultMapId === 'arena-voltaica' &&
      !('gemWarnMs' in health) && !('gemCadenceMs' in health) &&
      health.boltWarnMs === 2000 && health.boltBaseIntervalMs === 5000 && health.boltMinIntervalMs === 2000 &&
      health.boltIntervalDecay === 0.8 && health.boltEndGuardMs === 3000 && health.boltBaseSuperchargedMs === 6000 &&
      health.boltRobotCdMs === 12000 &&
      health.boltSpeedBonus === 1.5 && health.boltCdReduction === 0.3 && health.boltStunMs === 1000 &&
      health.boltShockMs === 3000 && health.boltShockSlow === 0.5 && !('boltWeakBelow' in health) &&
      health.boltHardStunMs === 2000 && health.boltHardShockMs === 5000 && health.boltHardIntervalDecay === 0.6 &&
      health.boltHardFirstFrac === 1 / 6 &&
      health.nukeDazeMs === 3000 && health.nukeDazeMin === 0.01 && health.nukeDazeMax === 0.2 &&
      health.gustDir === -1 && health.gustFirstFrac === 0.12 && health.gustFirstMinMs === 5000 &&
      health.gustMinGapMs === 5000 && health.gustMaxGapMs === 9000 && health.gustMinDurationMs === 2600 &&
      health.gustMaxDurationMs === 4200 && health.gustEndGuardMs === 3000 && health.gustSpeedMin === 0.06 && health.gustSpeedMax === 0.1 &&
      health.gustEnvelopeMs === 900 && health.gustSceneLeadMs === 2000 && health.gustSceneReleaseMs === 2000 && health.gustScenePeak === 2,
    'v1.9: healthz informa tempo limite (90–180 s, padrão 90), mapas (arena-voltaica + campos-gramados + laboratorio-abandonado), as constantes do Raio (aviso 2 s, base 5 s, piso 2 s, decaimento 0,8, guarda 3 s, Supercharged 6 s, CD fixo do Robô para receber raio 12 s, +150% velocidade, −30% CD, Shock 1 s/3 s/−50%, modo difícil stun 2 s / lentidão 5 s / decaimento 0,6, sem boltWeakBelow, Atordoamento 3 s/1%–20%) e as da Rajada de Vento (direção -1, 12%/5 s, intervalo 5–9 s, duração 2,6–4,2 s, guarda 3 s, pico 0,06–0,10 px/ms, envelope 0,9 s, aceleração do cenário com 2 s de antecedência, pico 2× e 2 s de retorno) — sem gemWarnMs/gemCadenceMs'
  );
  assert(health.clientMove === true && health.pixelMove === true, 'healthz indica movimento por pixel validado no servidor');
  assert(typeof health.spectators === 'number', 'healthz informa o total de espectadores');
  assert(
    Array.isArray(health.chars) && health.chars.length === 4 && ['robo', 'neve', 'maga', 'lancador'].every((c) => health.chars.includes(c)),
    'healthz (padrão) lista os 4 personagens (v1.9.1 inclui lancador)'
  );
  assert(
    health.rangeBuffMs === 10000 && health.speedBuffMs === 7000,
    'healthz (padrão) informa +alcance 10 s e +velocidade 7 s'
  );
  assert(typeof health.freezeMs === 'number' && health.freezeMs === 3000 && health.pushMs === 750, 'healthz (padrão) informa congelar 3 s e empurrar a cada 0,75 s (v1.4.2.6)');
  assert(
    health.maxSpeedStacks === 3 && health.maxRangeStacks === 3 && health.maxRange === 4 && health.maxExtraBombs === 5,
    'healthz informa tetos: +velocidade 3, +alcance 3 acúmulos/máx. 4, +bomba inalterado 5 extras'
  );
  assert(
    health.maxNukeStacks === 3 && health.nukeRadius === 2 && health.nukeRadiusStep === 0.25 && health.nukeRadiusMax === 2.75 &&
      health.nukeHoldMs === 450 && health.nukeTargetMaxDist === 6 && health.nukeBlastCells === 13,
    'healthz informa regras do NUKE (0,45 s, raio base 2 + 0,25 por +alcance até 2,75, 13 casas no centro)'
  );

  // Limpeza: sair encerra a sala (sem ficar em carência)
  a.send({ t: 'leave' });
  await sleep(80);
  b.send({ t: 'leave' });
  await sleep(120);
  a.close();
  b.close();
  await sleep(200);
}

async function testBotLevels() {
  console.log('\n[1b] Bots por vaga e dificuldade (Fácil / Médio / Difícil)');
  const a = await TestClient.connect();
  a.send({ t: 'create', name: 'Dona', pid: 'donahost01' });
  const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Dona');
  const code = ja.code;
  const b = await TestClient.connect();
  await hostAndJoin(code).create(b, 'Beto', 'betoguest1');
  const room2 = await a.waitFor((m) => m.t === 'room' && m.players.length === 2, 3000, 'room 2');
  assert(room2.players.every((p) => !p.isBot && !p.botLevel), 'sala começa com 2 humanos sem nível de bot');

  // Vaga 4 (slot 3) recebe bot Difícil
  a.send({ t: 'addBot', slot: 3, difficulty: 'hard' });
  const room3 = await a.waitFor((m) => m.t === 'room' && m.players.length === 3, 3000, 'bot hard na vaga 3');
  const hard = room3.players.find((p) => p.isBot);
  assert(hard && hard.slot === 3 && hard.botLevel === 'hard', 'addBot aceita vaga explícita e dificuldade Difícil');

  // Vaga ocupada é recusada com aviso
  a.drain();
  a.send({ t: 'addBot', slot: 3, difficulty: 'easy' });
  const errSlot = await a.waitFor((m) => m.t === 'error', 2000, 'erro vaga ocupada');
  assert(/ocupada/i.test(errSlot.msg), 'não deixa colocar bot em vaga já ocupada');
  assert(a.lastRoom.players.length === 3, 'sala continua com 3 após tentativa inválida');

  // Dificuldade desconhecida cai no Médio; removeBot libera a vaga de novo
  a.drain();
  a.send({ t: 'addBot', slot: 2, difficulty: 'turbo' });
  const roomM = await a.waitFor((m) => m.t === 'room' && m.players.length === 4, 3000, 'bot médio na vaga 2');
  const med = roomM.players.find((p) => p.isBot && p.slot === 2);
  assert(med && med.botLevel === 'medium', 'dificuldade desconhecida vira Médio');
  a.send({ t: 'removeBot', id: med.id });
  const roomR = await a.waitFor((m) => m.t === 'room' && m.players.length === 3 && !m.players.some((p) => p.id === med.id), 3000, 'bot removido');
  assert(roomR.players.some((p) => p.id === hard.id), 'remover um bot mantém o outro');
  a.send({ t: 'addBot', slot: 2, difficulty: 'easy' });
  const room4 = await a.waitFor((m) => m.t === 'room' && m.players.length === 4, 3000, 'bot easy na vaga 2');
  const easy = room4.players.find((p) => p.isBot && p.slot === 2);
  assert(easy && easy.botLevel === 'easy', 'addBot aceita vaga explícita e dificuldade Fácil');

  // Não-anfitrião não coloca bot (sala cheia ou não)
  b.drain();
  b.send({ t: 'addBot', slot: 0, difficulty: 'easy' });
  await sleep(180);
  assert(!b.queue.some((m) => m.t === 'room' && m.players.some((p) => p.slot === 0 && p.isBot)), 'não-anfitrião não adiciona bot');

  // v1.4.2.6: clicar no ícone do bot troca a dificuldade dele (sem remover/recriar)
  a.drain();
  a.send({ t: 'setBotLevel', id: hard.id, difficulty: 'medium' });
  const roomLv1 = await a.waitFor((m) => m.t === 'room' && m.players.some((p) => p.id === hard.id && p.botLevel === 'medium'), 3000, 'setBotLevel hard→medium');
  assert(
    roomLv1.players.some((p) => p.id === hard.id && p.botLevel === 'medium' && p.slot === 3) && roomLv1.players.length === 4,
    'anfitrião troca a dificuldade do bot existente mantendo id e vaga (Difícil → Médio)'
  );
  b.drain();
  b.send({ t: 'setBotLevel', id: hard.id, difficulty: 'hard' });
  const roomLv2 = await a.waitFor((m) => m.t === 'room' && m.players.some((p) => p.id === hard.id && p.botLevel === 'hard'), 3000, 'setBotLevel medium→hard (convidado)');
  assert(
    roomLv2.players.some((p) => p.id === hard.id && p.botLevel === 'hard' && p.slot === 3),
    'convidado no lobby também troca a dificuldade do bot existente (Médio → Difícil)'
  );
  a.send({ t: 'setBotLevel', id: easy.id, difficulty: 'turbo' });
  const roomLv3 = await a.waitFor((m) => m.t === 'room' && m.players.some((p) => p.id === easy.id && p.botLevel === 'medium'), 3000, 'setBotLevel inválido');
  assert(roomLv3.players.some((p) => p.id === easy.id && p.botLevel === 'medium'), 'dificuldade inválida no setBotLevel vira Médio');
  a.send({ t: 'setBotLevel', id: easy.id, difficulty: 'easy' });
  await a.waitFor((m) => m.t === 'room' && m.players.some((p) => p.id === easy.id && p.botLevel === 'easy'), 3000, 'setBotLevel de volta para Fácil');
  a.send({ t: 'setBotLevel', id: 'bot-inexistente', difficulty: 'hard' });
  a.send({ t: 'setBotLevel', id: 'donahost01', difficulty: 'hard' });
  await sleep(60);
  assert(
    a.lastRoom.players.find((p) => p.id === hard.id).botLevel === 'hard' &&
      a.lastRoom.players.find((p) => p.id === 'donahost01').botLevel == null,
    'setBotLevel ignora id inexistente e jogador humano'
  );

  // Partida: snapshot traz botLevel e TODOS andam no mesmo passo (bots e humano: 300 ms; a dificuldade é só de inteligência)
  a.drain();
  b.drain();
  a.send({ t: 'start' });
  const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'partida com bots');
  const sh0 = s0.players.find((p) => p.id === hard.id);
  const se0 = s0.players.find((p) => p.id === easy.id);
  assert(sh0 && sh0.bot === true && sh0.botLevel === 'hard', 'snapshot do bot Difícil traz botLevel hard');
  assert(se0 && se0.bot === true && se0.botLevel === 'easy', 'snapshot do bot Fácil traz botLevel easy');

  // v2: bots têm posição contínua em px (x, y) e já saem andando do spawn; o
  // passo efetivo (step): bots e humano usam a MESMA velocidade base (300 ms/casa);
  // a dificuldade do bot muda só inteligência/decisão, nunca a velocidade.
  const sh0Step = sh0.step;
  const sd0 = s0.players.find((p) => p.id === 'donahost01');
  assert(
    sh0Step === 300 && sd0 && sd0.step === 300 && se0.step === 300,
    `humano e bots andam no mesmo passo base (${sd0 && sd0.step}/${sh0Step}/${se0.step} ms, esperado 300/300/300)`
  );
  let easyStep = 0;
  let hardStep = 0;
  const spawnH = sh0.x + ',' + sh0.y;
  const spawnE = se0.x + ',' + se0.y;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && (!easyStep || !hardStep)) {
    const st = a.lastState;
    if (st && st.players) {
      const h = st.players.find((p) => p.id === hard.id);
      const e = st.players.find((p) => p.id === easy.id);
      if (h && h.alive && Number.isFinite(h.x) && h.x + ',' + h.y !== spawnH) hardStep = h.step;
      if (e && e.alive && Number.isFinite(e.x) && e.x + ',' + e.y !== spawnE) easyStep = e.step;
    }
    if (!easyStep || !hardStep) await sleep(40);
  }
  assert(hardStep === 300, `bot Difícil anda no mesmo passo do humano (passo ${hardStep} ms, esperado 300)`);
  assert(easyStep === 300, `bot Fácil anda no mesmo passo do humano (passo ${easyStep} ms, esperado 300)`);

  // Limpeza
  a.send({ t: 'leave' });
  await sleep(80);
  b.send({ t: 'leave' });
  await sleep(120);
  a.close();
  b.close();
  await sleep(200);
}

// v1.3.1: a bomba é validada e plantada pelo servidor na hora (sem esperar o
// tick), com req ecoado no snapshot e bombDenied {req} quando recusada; o
// cliente antecipa render/som/cooldown localmente e reconcilia pelo req.
async function testBombPredictionAck() {
  console.log('\n[1c] Bomba: confirmação imediata do servidor, req e recusa');
  const a = await TestClient.connect();
  a.send({ t: 'create', name: 'Pipa', pid: 'pipahost01' });
  const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Pipa');
  const code = ja.code;
  a.send({ t: 'addBot' });
  await a.waitFor((m) => m.t === 'room' && m.players.length === 2, 3000, 'sala com bot');
  a.send({ t: 'start' });
  await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'partida começou');
  a.drain();
  const t0 = Date.now();
  a.send({ t: 'bomb', req: 7001 });
  const sAck = await a.waitState(
    (m) =>
      m.bombs.some((b) => b.owner === 'pipahost01' && b.req === 7001) &&
      (m.fx || []).some((f) => f.k === 'drop' && f.req === 7001),
    1500,
    'confirmação imediata da bomba'
  );
  const dt = Date.now() - t0;
  const b1 = sAck.bombs.find((b) => b.req === 7001);
  assert(b1 && b1.x === 1 && b1.y === 1 && b1.left > 2100, 'bomba é validada/plantada na hora e volta no snapshot com req e left cheio');
  assert(dt < 150, `confirmação chega sem esperar o próximo tick (${dt} ms)`);
  a.send({ t: 'bomb', req: 7002 });
  const denied = await a.waitFor((m) => m.t === 'bombDenied' && m.req === 7002, 1500, 'bombDenied');
  assert(denied.req === 7002, 'bomba sem estoque é recusada com bombDenied {req}');
  assert(a.lastState.bombs.filter((b) => b.owner === 'pipahost01').length === 1, 'recusa não cria bomba extra');

  a.send({ t: 'leave' });
  await sleep(100);
  a.close();
  await sleep(150);
}

function hostAndJoin(code) {
  return {
    async create(c, name, pid) {
      c.send(code ? { t: 'join', room: code, name, pid } : { t: 'create', name, pid });
      return c.waitFor((m) => m.t === 'joined', 3000, 'joined ' + name);
    },
  };
}

async function testTwoHumansFullMatch() {
  console.log('\n[2] Dois humanos: rodadas, morte, reconexão e partida completa');
  const hr = hostAndJoin(null);
  const c = await TestClient.connect();
  const jc = await hr.create(c, 'Caio', 'caio123456');
  const code = jc.code;
  const d = await TestClient.connect();
  await hostAndJoin(code).create(d, 'Duda', 'duda123456');

  c.send({ t: 'start' });
  await d.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'round 1');

  // Caio se explode de propósito: Duda vence a rodada
  c.send({ t: 'bomb' });
  let end = await d.waitState((m) => m.phase === 'roundEnd', 5000, 'fim da rodada 1');
  assert(end.winnerId === 'duda123456', 'Duda vence a rodada 1');
  assert(end.players.find((p) => p.id === 'duda123456').score === 1, 'placar 1x0');
  assert(end.nextIn > 0 && end.nextIn <= 5200, 'contagem para próxima rodada');

  // Ainda dá tempo de reconectar o Duda durante o intervalo
  d.close();
  await sleep(300);
  const d2 = await TestClient.connect();
  const jd2 = await hostAndJoin(code).create(d2, 'Duda', 'duda123456');
  assert(jd2.you.id === 'duda123456' && jd2.phase === 'roundEnd', 'reconexão mantém id e fase');
  assert(jd2.players.find((p) => p.id === 'duda123456').score === 1, 'reconexão mantém placar');
  const sd2 = await d2.waitState((m) => m.phase === 'roundEnd', 1500, 'estado após reconexão');
  assert(sd2.winnerId === 'duda123456', 'estado da rodada chega para quem reconectou');
  await d2.waitState((m) => m.phase === 'playing' && m.round === 2, 8000, 'round 2');

  c.send({ t: 'bomb' });
  end = await d2.waitState((m) => m.phase === 'roundEnd', 5000, 'fim da rodada 2');
  assert(end.players.find((p) => p.id === 'duda123456').score === 2, 'placar 2x0');
  await d2.waitState((m) => m.phase === 'playing' && m.round === 3, 8000, 'round 3');

  c.send({ t: 'bomb' });
  const matchEnd = await d2.waitState((m) => m.phase === 'matchEnd', 5000, 'fim da partida');
  assert(matchEnd.championId === 'duda123456', 'Duda é campeã com 3 vitórias');
  assert(matchEnd.nextIn === null, 'sem contagem automática no fim da partida');

  // Revanche só pelo anfitrião
  d2.send({ t: 'rematch' });
  await sleep(200);
  assert(c.lastState.phase === 'matchEnd', 'não-anfitrião não inicia revanche');

  c.send({ t: 'rematch' });
  const rematch = await d2.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'revanche');
  assert(rematch.players.every((p) => p.score === 0), 'revanche zera o placar');
  assert(rematch.players.every((p) => p.alive), 'revanche começa com todos vivos');

  // Entrar com código inexistente
  const e = await TestClient.connect();
  e.send({ t: 'join', room: 'ZZZZ', name: 'Eva', pid: 'eva123456' });
  const err = await e.waitFor((m) => m.t === 'error', 2000, 'erro de sala inexistente');
  assert(/não encontrada/i.test(err.msg), 'sala inexistente retorna erro amigável');

  // Limpeza: os dois saem e a sala é encerrada
  c.send({ t: 'leave' });
  await sleep(100);
  d2.send({ t: 'leave' });
  await sleep(150);
  c.close();
  d2.close();
  e.close();
  await sleep(200);
}

async function testRoomFullAndLeave() {
  console.log('\n[3] Sala cheia, saída e entrada no meio da partida');
  const c1 = await TestClient.connect();
  const j1 = await hostAndJoin(null).create(c1, 'Um', 'humano1111');
  const code = j1.code;
  const c2 = await TestClient.connect();
  await hostAndJoin(code).create(c2, 'Dois', 'humano2222');
  const c3 = await TestClient.connect();
  await hostAndJoin(code).create(c3, 'Três', 'humano3333');

  c1.send({ t: 'addBot' });
  await c1.waitFor((m) => m.t === 'room' && m.players.length === 4, 3000, 'sala com 4');
  const c5 = await TestClient.connect();
  c5.send({ t: 'join', room: code, name: 'Cinco', pid: 'humano5555' });
  const err = await c5.waitFor((m) => m.t === 'error', 2000, 'sala cheia');
  assert(/cheia/i.test(err.msg), 'quinta pessoa recebe aviso de sala cheia');

  // c1, c2, c3 e o bot iniciam juntos
  c1.send({ t: 'start' });
  const s = await c3.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'partida em andamento');
  const p3 = s.players.find((p) => p.id === 'humano3333');
  assert(p3 && p3.inRound === true && p3.alive === true, 'quem já estava na sala entra na rodada');

  // c2 sai no meio da rodada; a sala continua (c1 + c3 + bot)
  c2.send({ t: 'leave' });
  const roomAfter = await c1.waitFor(
    (m) => m.t === 'room' && m.players.every((p) => p.id !== 'humano2222'),
    3000,
    'sala sem c2'
  );
  assert(roomAfter.players.length === 3, 'sala continua após saída de um jogador');

  // c5 tenta de novo agora que vagou uma vaga: entra com a partida rolando e espera a próxima rodada
  c5.drain();
  c5.send({ t: 'join', room: code, name: 'Cinco', pid: 'humano5555' });
  const j5 = await c5.waitFor((m) => m.t === 'joined', 3000, 'joined Cinco');
  assert(j5.phase === 'playing' && j5.players.length === 4, 'Cinco entra com a partida em andamento');
  const s5 = await c5.waitState((m) => m.phase === 'playing', 3000, 'estado para Cinco');
  const p5 = s5.players.find((p) => p.id === 'humano5555');
  assert(p5 && p5.inRound === false && p5.alive === false, 'quem chega no meio da rodada espera a próxima');
  const s3 = await c3.waitState((m) => m.players.some((p) => p.id === 'humano5555'), 1500, 'Cinco no estado de c3');
  assert(s3.players.find((p) => p.id === 'humano5555').inRound === false, 'os demais veem o recém-chegado como espera');

  // Limpeza: todos saem (a sala é encerrada quando não sobra humano)
  c5.send({ t: 'leave' });
  await sleep(70);
  c1.send({ t: 'leave' });
  await sleep(70);
  c3.send({ t: 'leave' });
  await sleep(120);
  c5.close();
  c1.close();
  c3.close();
  await sleep(200);
}

async function testLobbyDisconnectFreesSlot() {
  console.log('\n[4] Lobby: desconectar libera a vaga na hora');
  const a = await TestClient.connect();
  const ja = await hostAndJoin(null).create(a, 'Ana', 'lobbyhost1');
  const code = ja.code;
  const b = await TestClient.connect();
  await hostAndJoin(code).create(b, 'Bia', 'lobbyguest1');
  a.send({ t: 'addBot' });
  await a.waitFor((m) => m.t === 'room' && m.players.length === 3, 2000, 'sala com 3');
  a.send({ t: 'addBot' });
  await a.waitFor((m) => m.t === 'room' && m.players.length === 4, 2000, 'sala com 4');

  // Bia fecha a aba no lobby: a vaga tem de vagar na hora, sem carência.
  const t0 = Date.now();
  b.close();
  const room3 = await a.waitFor(
    (m) => m.t === 'room' && m.players.length === 3 && m.players.every((p) => p.id !== 'lobbyguest1'),
    1500,
    'vaga liberada na hora'
  );
  assert(Date.now() - t0 < 1200, 'desconexão no lobby libera a vaga imediatamente');
  assert(!room3.players.some((p) => p.id === 'lobbyguest1'), 'quem desconectou no lobby saiu da sala de espera');

  // Outra pessoa entra já na vaga que era dela.
  const d = await TestClient.connect();
  const jd = await hostAndJoin(code).create(d, 'Duda', 'lobbyguest2');
  assert(jd.players.length === 4, 'sala volta a ficar cheia com a nova pessoa');
  assert(jd.players.some((p) => p.id === 'lobbyguest2' && p.slot === 1), 'nova pessoa ocupa na hora a vaga liberada');

  // Se a anfitriã desconecta no lobby, a vaga dela também é liberada e Duda vira anfitriã.
  a.close();
  const hostRoom = await d.waitFor(
    (m) => m.t === 'room' && m.hostId === 'lobbyguest2' && m.players.length === 3,
    1500,
    'host passa para Duda'
  );
  assert(hostRoom.players.every((p) => p.id !== 'lobbyhost1'), 'anfitriã desconectada também perde a vaga na hora');
  d.send({ t: 'start' });
  const started = await d.waitState((m) => m.phase === 'playing' && m.round === 1, 2500, 'partida iniciada por Duda');
  assert(
    started.players.length === 3 &&
      started.players.some((p) => p.id === 'lobbyguest2') &&
      started.players.filter((p) => p.bot).length === 2,
    'nova anfitriã inicia a partida com a vaga recém-liberada'
  );
  // Limpeza v1.6.0: em partida só com bots o primeiro "sair" volta ao lobby;
  // o segundo fecha a sala (só restariam bots).
  d.send({ t: 'leave' });
  await d.waitFor((m) => m.t === 'room' && m.phase === 'lobby', 2000, 'volta ao lobby com bots');
  d.send({ t: 'leave' });
  await sleep(150);
  d.close();
  await sleep(250);
}

async function testArenaEvents() {
  console.log('\n[5] Eventos da arena: fechamento em anéis, Rajada de Vento em Campos Gramados, mapa/tempo e empate');
  const PORT2 = 3998;
  const BASE2 = `http://127.0.0.1:${PORT2}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT2), ARENA_BRICK_CHANCE: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  const url = `ws://127.0.0.1:${PORT2}`;
  try {
    await waitHealth(BASE2, 8000);
    const a = await TestClient.connect(url);
    a.send({
      t: 'create', name: 'Ana', pid: 'evtana12345',
      // v1.9: Campos Gramados tem a Rajada de Vento (meadow-gust) além dos anéis.
      settings: { timeLimitSec: 90, mapId: 'campos-gramados', visibility: 'public' },
    });
    const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Ana');
    const code = ja.code;
    assert(
      ja.settings && ja.settings.timeLimitSec === 90 && ja.settings.mapId === 'campos-gramados',
      'v1.6.2: anfitriã cria a sala com mapa campos-gramados e tempo limite de 1:30 (90 s)'
    );
    const b = await TestClient.connect(url);
    b.send({ t: 'join', room: code, name: 'Bia', pid: 'evtbia12345' });
    await b.waitFor((m) => m.t === 'joined', 3000, 'joined Bia');
    const c = await TestClient.connect(url);
    c.send({ t: 'join', room: code, name: 'Caio', pid: 'evtcaio1234' });
    await c.waitFor((m) => m.t === 'joined', 3000, 'joined Caio');

    a.drain();
    a.send({ t: 'start' });
    const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início da rodada');
    const fixed0 = s0.map.split('').filter((ch) => ch === '1').length;
    assert(
      s0.event && s0.event.kind === 'meadow-gust' && s0.event.name === 'Rajada de Vento' && !('icon' in s0.event) && !('tone' in s0.event) &&
        s0.event.limitMs === 90000 && s0.event.ringCount === 4 && s0.event.strikes.total === 0 &&
        s0.event.strikes.nextIn === null && s0.event.strikes.placed === 0 &&
        Array.isArray(s0.event.strikes.pending) && s0.event.strikes.pending.length === 0 &&
        s0.event.strikes.warnMs === 0 && !('cadenceMs' in s0.event.strikes) &&
        s0.event.shrinkPreviewMs === 5000 && s0.event.strikes.marking === false &&
        s0.event.gust && s0.event.gust.active === false && s0.event.gust.dir === -1 && s0.event.gust.speed === 0 &&
        s0.event.gust.left === 0 && s0.event.gust.power === 0 && s0.event.gust.durationMs === 0 &&
        s0.event.gust.count === 0 && s0.event.gust.total >= 3 && s0.event.gust.in === 10800 &&
        // Eventos do prado coexistem: lista com os dois kinds + estado
        // independente de cada um no mesmo snapshot (gust e thief).
        Array.isArray(s0.event.kinds) && s0.event.kinds.join(',') === 'meadow-gust,borboleta-ladra' &&
        Array.isArray(s0.event.events) && s0.event.events.length === 2 &&
        s0.event.events[0].kind === 'meadow-gust' && s0.event.events[0].name === 'Rajada de Vento' &&
        s0.event.events[1].kind === 'borboleta-ladra' && s0.event.events[1].name === 'Borboleta Ladra' &&
        !!s0.event.thief && s0.event.thief.phase === 'idle' && s0.event.thief.active === false &&
        s0.event.thief.inv.max === 1 && s0.event.thief.total <= 3,
      'v1.9+: Campos Gramados declara Rajada de Vento (primário/legado: kind meadow-gust, name Rajada de Vento, gust agendado com primeira rajada em 10,8 s = 12% de 90 s, direção -1) E Borboleta Ladra (kind borboleta-ladra) juntas — snapshot traz kinds/events com os dois, gust e thief (idle) no mesmo estado, strikes zerado + fechamento em anéis (4 anéis, prévia de 5 s)'
    );

    // Mapa e tempo só podem mudar no lobby: durante a partida o pedido é ignorado.
    a.send({ t: 'settings', settings: { timeLimitSec: 180, mapId: 'mapa-inexistente' } });
    const locked = await a.waitFor((m) => m.t === 'room' && m.settings, 1500, 'sala travada em partida');
    assert(
      locked.settings.timeLimitSec === 90 && locked.settings.mapId === 'campos-gramados',
      'durante a partida o servidor ignora troca de tempo limite e mapa (continua 1:30 em campos-gramados)'
    );

    // Sem tijolos no mapa de teste: Ana e Bia correm por pixel até o miolo
    // (colunas 1 e 13 e linha 7 são corredores sem paredes fixas) e param em
    // células-abrigo do quadrado central 5×5 com parede fixa à esquerda:
    // (7,6) para Ana e (7,4) para Bia — a Rajada de Vento só as empurra até
    // encostar na parede (x 360 → ~349), então sobrevivem aos anéis.
    // Caio fica no corredor (13,1): a rajada o empurra para a esquerda ao longo
    // da linha 1 (102–330 px por rajada, com rampa suave) e o primeiro anel
    // (T/3 = 30 s) o esmaga.
    const walkA = walkPx(a, [72, 72], [72, 360])
      .then(() => walkPx(a, [72, 360], [360, 360]))
      .then(() => walkPx(a, [360, 360], [360, 312]));
    const walkB = walkPx(b, [648, 552], [648, 360])
      .then(() => walkPx(b, [648, 360], [360, 360]))
      .then(() => walkPx(b, [360, 360], [360, 216]));

    let placed = null;
    let firstShrink = null;
    let crushed = null;
    let doneSnap = null;
    let lastPlay = null;
    let sawSpecial = false;
    let sawRiseFx = false;
    let sawGustStart = false;
    let sawGustEnd = false;
    let sawGustActive = false;
    let sawGustPush = false;
    let gustSpeedOk = true;
    let lastCaioX = null;
    let caioMinX = null;
    let timeUp = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 96000) {
      const s = await a.waitState(() => true, 3000, 'estado dos eventos');
      const fx = s.fx || [];
      if (s.phase === 'playing' && s.event) {
        const ev = s.event;
        if (ev.kind !== 'meadow-gust' || ev.name !== 'Rajada de Vento' || ev.strikes.total !== 0 || ev.strikes.placed !== 0 ||
          !Array.isArray(ev.strikes.pending) || ev.strikes.pending.length !== 0 || ev.strikes.warnMs !== 0 || !ev.gust ||
          !ev.thief || !Array.isArray(ev.kinds) || ev.kinds.join(',') !== 'meadow-gust,borboleta-ladra') sawSpecial = true;
        if (ev.gust) {
          const g = ev.gust;
          if (g.dir !== -1 || !(g.total >= 3) || !(g.count >= 0 && g.count <= g.total)) sawSpecial = true;
          if (g.active) {
            sawGustActive = true;
            if (!(g.speed >= 0.06 - 1e-9 && g.speed <= 0.10 + 1e-9) || !(g.left > 0) ||
              !(g.durationMs >= 2600 && g.durationMs <= 4200) || !(g.power >= 0 && g.power <= 1)) gustSpeedOk = false;
          } else if (g.speed !== 0 || g.left !== 0 || g.power !== 0 || g.durationMs !== 0) {
            gustSpeedOk = false;
          }
        }
      }
      for (const f of fx) {
        if (f.k === 'wallRise' || f.k === 'gemStrike' || f.k === 'boltStrike') sawRiseFx = true;
        if (f.k === 'gustStart') sawGustStart = true;
        if (f.k === 'gustEnd') sawGustEnd = true;
      }
      const shrink = fx.find((f) => f.k === 'shrink');
      if (shrink && !firstShrink) {
        firstShrink = {
          allWalls: shrink.cells.every(([x, y]) => s.map[y * 15 + x] === '1'),
          count: shrink.cells.length,
          sides: Array.isArray(shrink.sides) ? shrink.sides.join(',') : '',
          shrinking: !!(s.event && s.event.shrinking),
          w: shrink.w,
          h: shrink.h,
          elapsed: s.event ? s.event.elapsedMs : null,
        };
      }
      const caio = s.players.find((p) => p.id === 'evtcaio1234');
      if (caio) {
        if (caioMinX == null || caio.x < caioMinX) caioMinX = caio.x;
        if (s.phase === 'playing' && s.event && s.event.gust && s.event.gust.active &&
          lastCaioX != null && caio.x < lastCaioX - 0.5) sawGustPush = true;
        lastCaioX = caio.x;
      }
      if (!crushed && caio && caio.alive === false) {
        crushed = {
          phase: s.phase,
          tile: s.map[1 * 15 + 13],
          dieWall: fx.some((f) => f.k === 'die' && f.id === 'evtcaio1234' && f.cause === 'wall'),
          caioX: caio.x,
        };
      }
      if (!placed) {
        const pa = s.players.find((p) => p.id === 'evtana12345');
        const pb = s.players.find((p) => p.id === 'evtbia12345');
        if (pa && pb && pa.cx === 7 && pa.cy === 6 && pb.cx === 7 && pb.cy === 4) {
          placed = { phase: s.phase, ax: pa.x, ay: pa.y, bx: pb.x, by: pb.y };
        }
      }
      if (s.phase === 'playing' && s.event) {
        lastPlay = s;
        if (s.event.done && !doneSnap) doneSnap = s;
      }
      if (s.phase === 'roundEnd' || s.phase === 'matchEnd') {
        timeUp = s;
        break;
      }
    }
    await Promise.all([walkA, walkB]);
    assert(placed && placed.phase === 'playing', 'jogadores chegam aos abrigos do miolo andando por pixel antes do fechamento (T/3 = 30 s)');
    const doneAna = doneSnap && doneSnap.players.find((p) => p.id === 'evtana12345');
    const doneBia = doneSnap && doneSnap.players.find((p) => p.id === 'evtbia12345');
    assert(
      doneAna && doneBia && Math.abs(doneAna.y - 312) <= 2 && Math.abs(doneBia.y - 216) <= 2 &&
        doneAna.x >= 348.5 && doneAna.x <= 349.5 && doneBia.x >= 348.5 && doneBia.x <= 349.5 &&
        doneAna.x < placed.ax - 5 && doneBia.x < placed.bx - 5,
      'v1.9: a Rajada de Vento empurrou Ana e Bia para a esquerda (direção -1) até encostarem na parede fixa à esquerda de (7,6)/(7,4) (x 360 → ~349), sem atravessar nem mudar de y — ' +
        JSON.stringify({ placed, ana: doneAna && { x: doneAna.x, y: doneAna.y }, bia: doneBia && { x: doneBia.x, y: doneBia.y } })
    );
    assert(
      firstShrink && firstShrink.shrinking && firstShrink.allWalls && firstShrink.count === 2 * (13 + 11) - 4 &&
        firstShrink.sides === 'l,r,t,b' && firstShrink.w === 11 && firstShrink.h === 9 &&
        firstShrink.elapsed >= 29000 && firstShrink.elapsed <= 31500,
      'primeiro anel fecha em T/3 (~30 s): 1 bloco de cada lado, 44 casas viram parede, área 11×9 — ' +
        JSON.stringify(firstShrink)
    );
    assert(
      crushed && crushed.phase === 'playing' && crushed.tile === '1' && crushed.dieWall &&
        caioMinX != null && caioMinX <= 547 && caioMinX >= 61 && sawGustPush,
      'Caio no corredor (13,1) foi empurrado pelas rajadas para a esquerda com o empurrão suave (x 648 → até ~61, ~102–330 px por rajada, direção -1) e esmagado pelo primeiro anel — ' +
        JSON.stringify({ crushed, caioMinX, sawGustPush })
    );
    assert(
      doneSnap && doneSnap.event.w === 5 && doneSnap.event.h === 5 && doneSnap.event.shrinkIn === null &&
        doneSnap.event.nextSides === null && doneSnap.event.strikes.placed === 0 && doneSnap.event.strikes.nextIn === null &&
        doneSnap.event.kind === 'meadow-gust' && doneSnap.event.elapsedMs >= 59000 && doneSnap.event.elapsedMs <= 61500 &&
        doneSnap.event.gust && doneSnap.event.gust.dir === -1 && doneSnap.event.gust.total >= 3 &&
        doneSnap.event.thief && doneSnap.event.kinds.join(',') === 'meadow-gust,borboleta-ladra',
      'fechamento termina em 2T/3 (~60 s) no quadrado central 5×5; a Rajada de Vento e a Borboleta Ladra (eventos coexistentes do prado) não interferem nos anéis e a rajada mantém o plano (direção -1)'
    );
    let outsideAllWalls = true;
    for (let y = 0; y < 13; y++) {
      for (let x = 0; x < 15; x++) {
        const inside = x >= 5 && x <= 9 && y >= 4 && y <= 8;
        if (!inside && doneSnap.map[y * 15 + x] !== '1') outsideAllWalls = false;
      }
    }
    assert(outsideAllWalls, 'tudo fora do quadrado central 5×5 virou parede');
    // Miolo 5×5: 6 paredes fixas (x e y pares) + 19 casas livres. Sem evento
    // especial, nenhuma casa do miolo muda depois do fechamento dos anéis.
    let centerFree = 0;
    let centerUnchanged = !!lastPlay;
    if (lastPlay) {
      for (let y = 4; y <= 8; y++) {
        for (let x = 5; x <= 9; x++) {
          if (lastPlay.map[y * 15 + x] === '0') centerFree++;
          if (lastPlay.map[y * 15 + x] !== s0.map[y * 15 + x]) centerUnchanged = false;
        }
      }
    }
    assert(
      lastPlay && lastPlay.event && lastPlay.event.kind === 'meadow-gust' && lastPlay.event.elapsedMs >= 80000 &&
        lastPlay.event.thief && lastPlay.event.kinds.join(',') === 'meadow-gust,borboleta-ladra' &&
        centerFree === 19 && centerUnchanged && !sawSpecial && !sawRiseFx &&
        gustSpeedOk && sawGustActive && sawGustStart && sawGustEnd && sawGustPush && caioMinX <= 547 && caioMinX >= 61,
      'v1.9: Campos Gramados — depois dos anéis (~60 s) o miolo 5×5 segue intacto (19 casas livres + 6 paredes fixas, igual ao início) até o tempo acabar; a Rajada de Vento soprou (fx gustStart/gustEnd, pico 0,06–0,10 px/ms com envelope suave de 0,9 s, duração 2,6–4,2 s, poder 0–1) empurrando os jogadores para a esquerda (Caio 648 → ~61–546), sem wallRise, gemStrike nem boltStrike — ' +
        JSON.stringify({
          el: lastPlay && lastPlay.event ? lastPlay.event.elapsedMs : null,
          kind: lastPlay && lastPlay.event ? lastPlay.event.kind : 'sem-event',
          centerFree, centerUnchanged, sawSpecial, sawRiseFx, gustSpeedOk, sawGustActive, sawGustStart, sawGustEnd, sawGustPush, caioMinX, crushed,
        })
    );
    assert(
      timeUp && timeUp.phase === 'roundEnd' && timeUp.winnerId === null && timeUp.lastRoundReason === 'timeout' &&
        (timeUp.fx || []).some((f) => f.k === 'roundEnd' && f.reason === 'timeout' && f.winnerId === null) && timeUp.event === null,
      'aos 90 s com 2 vivos a rodada termina em empate por tempo (lastRoundReason timeout, sem vencedor, fx roundEnd de timeout)'
    );
    const upAna = timeUp.players.find((p) => p.id === 'evtana12345');
    const upBia = timeUp.players.find((p) => p.id === 'evtbia12345');
    const upCaio = timeUp.players.find((p) => p.id === 'evtcaio1234');
    assert(
      upAna && upBia && upAna.alive && upBia.alive && upAna.score === 1 && upBia.score === 1 &&
        upCaio && upCaio.score === 0 && firstShrink && fixed0 > 0,
      'no empate por tempo cada sobrevivente ganha +1 ponto (Ana e Bia com 1; Caio, esmagado pelo anel, com 0) e os dois continuam vivos'
    );
    a.close();
    b.close();
    c.close();
    await sleep(200);
  } finally {
    try { child.kill(); } catch (_) { /* ignora */ }
    if (process.exitCode) console.error(logs);
  }
}

async function testSettingsAndPrivateRoom() {
  console.log('\n[6] Configurações da sala, visibilidade e aprovação do anfitrião');
  const a = await TestClient.connect();
  const ja = await hostAndJoin(null).create(a, 'Ana', 'setana12345');
  const code = ja.code;
  assert(
    ja.settings && ja.settings.visibility === 'public' && ja.settings.allowSpectators === true && ja.settings.allowJoin === true,
    'sala nasce pública, com espectadores e entrada liberados'
  );
  assert(Array.isArray(ja.requests) && ja.requests.length === 0, 'anfitrião recebe a lista de pedidos (vazia)');

  const b = await TestClient.connect();
  const jb = await hostAndJoin(code).create(b, 'Bia', 'setbia12345');
  assert(jb.settings.visibility === 'public' && jb.requests === undefined, 'convidado não recebe pedidos nem poderes de anfitrião');

  // Não-anfitrião não muda configurações
  b.send({ t: 'settings', settings: { visibility: 'private', allowJoin: false } });
  await sleep(150);
  assert(
    a.lastRoom && a.lastRoom.settings.visibility === 'public' && a.lastRoom.settings.allowJoin === true,
    'apenas o anfitrião altera as configurações'
  );

  // Anfitrião muda para privada; todos recebem
  b.drain();
  a.send({ t: 'settings', settings: { visibility: 'private' } });
  const roomPriv = await b.waitFor((m) => m.t === 'room' && m.settings.visibility === 'private', 2000, 'sala virou privada');
  assert(roomPriv.settings.visibility === 'private', 'anfitrião muda a sala para privada e todos são avisados');

  // C pede para entrar: não entra direto, vira pedido para o anfitrião
  const c = await TestClient.connect();
  a.drain();
  c.send({ t: 'join', room: code, name: 'Caio', pid: 'setcaio1234' });
  const reqSent = await c.waitFor((m) => m.t === 'requestSent', 2000, 'requestSent Caio');
  assert(reqSent.as === 'player' && reqSent.code === code, 'sala privada: entrar vira pedido pendente');
  const reqHost = await a.waitFor((m) => m.t === 'joinRequest' && m.name === 'Caio', 2000, 'joinRequest no anfitrião');
  assert(reqHost.as === 'player' && reqHost.id === reqSent.id, 'anfitrião recebe o pedido com id e tipo');
  const roomReq = await a.waitFor((m) => m.t === 'room' && Array.isArray(m.requests) && m.requests.length === 1, 2000, 'room com pedido');
  assert(roomReq.requests[0].name === 'Caio' && roomReq.requests[0].as === 'player', 'lista de pedidos aparece só para o anfitrião');
  assert(roomReq.requests[0].id === reqHost.id, 'pedido na lista traz o id para o anfitrião aprovar/recusar pela tela');
  assert(roomReq.players.length === 2, 'quem pediu ainda não ocupa vaga');
  await sleep(120);
  assert(!c.lastState || c.lastState.players.length === 2, 'solicitante não recebe estado da sala antes de ser aceito');

  // Anfitrião recusa
  a.drain();
  a.send({ t: 'joinDecision', id: reqHost.id, accept: false });
  const denied = await c.waitFor((m) => m.t === 'error', 2000, 'erro ao recusar');
  assert(denied.code === 'DENIED', 'pedido recusado retorna DENIED');
  const roomNoReq = await a.waitFor((m) => m.t === 'room' && Array.isArray(m.requests) && m.requests.length === 0, 2000, 'pedido removido');
  assert(roomNoReq.players.length === 2, 'pedido recusado não coloca ninguém na sala');

  // C pede de novo e é aceito
  a.drain();
  c.drain();
  c.send({ t: 'join', room: code, name: 'Caio', pid: 'setcaio1234' });
  await c.waitFor((m) => m.t === 'requestSent', 2000, 'segundo pedido');
  const reqHost2 = await a.waitFor((m) => m.t === 'joinRequest' && m.name === 'Caio', 2000, 'segundo joinRequest');
  a.send({ t: 'joinDecision', id: reqHost2.id, accept: true });
  const jc = await c.waitFor((m) => m.t === 'joined', 2000, 'Caio aceito');
  assert(jc.you.id === 'setcaio1234' && jc.players.length === 3, 'pedido aceito coloca o jogador na sala');
  assert(jc.settings.visibility === 'private', 'aceito entra com as configurações atuais');

  // Bloquear a entrada de novos jogadores
  b.drain();
  a.send({ t: 'settings', settings: { allowJoin: false } });
  const roomBlocked = await b.waitFor((m) => m.t === 'room' && m.settings.allowJoin === false, 2000, 'entrada bloqueada');
  assert(roomBlocked.settings.allowJoin === false && roomBlocked.settings.visibility === 'private', 'bloquear entrada mantém a visibilidade');
  const d = await TestClient.connect();
  d.send({ t: 'join', room: code, name: 'Duda', pid: 'setduda1234' });
  const blockedErr = await d.waitFor((m) => m.t === 'error', 2000, 'erro de entrada bloqueada');
  assert(blockedErr.code === 'JOIN_BLOCKED', 'quem tenta entrar com a entrada bloqueada recebe JOIN_BLOCKED');

  // Renomear
  a.drain();
  b.send({ t: 'rename', name: 'Beatriz' });
  const roomRenamed = await a.waitFor((m) => m.t === 'room' && m.players.some((p) => p.id === 'setbia12345' && p.name === 'Beatriz'), 2000, 'nome atualizado');
  assert(roomRenamed.players.find((p) => p.id === 'setbia12345').name === 'Beatriz', 'jogador troca de nome na sala');

  // Voltar para pública e liberar entrada: próxima pessoa entra direto
  a.drain();
  a.send({ t: 'settings', settings: { visibility: 'public', allowJoin: true } });
  await a.waitFor((m) => m.t === 'room' && m.settings.visibility === 'public' && m.settings.allowJoin === true, 2000, 'sala pública de novo');
  d.drain();
  d.send({ t: 'join', room: code, name: 'Duda', pid: 'setduda1234' });
  const jd = await d.waitFor((m) => m.t === 'joined', 2000, 'Duda entrou direto');
  assert(jd.players.length === 4, 'sala pública com vaga aceita entrada direta');

  a.close();
  b.close();
  c.close();
  d.close();
  await sleep(200);
}

async function testSpectators() {
  console.log('\n[7] Espectadores: assistir sem ocupar vaga, bloqueios e remoção');
  const a = await TestClient.connect();
  const ja = await hostAndJoin(null).create(a, 'Ana', 'specana12345');
  const code = ja.code;
  a.send({ t: 'addBot' });
  await a.waitFor((m) => m.t === 'room' && m.players.length === 2, 2000, 'sala com bot');

  // Ainda no lobby: não há transmissão
  const w0 = await TestClient.connect();
  w0.send({ t: 'spectate', room: code, name: 'Curioso' });
  const errLobby = await w0.waitFor((m) => m.t === 'error', 2000, 'erro NOT_LIVE');
  assert(errLobby.code === 'NOT_LIVE', 'não dá para assistir antes de a partida começar');

  a.drain();
  a.send({ t: 'start' });
  await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'partida começou');

  // w1 assiste à partida pública em andamento
  const w1 = await TestClient.connect();
  w1.send({ t: 'spectate', room: code, name: 'Olho' });
  const sp1 = await w1.waitFor((m) => m.t === 'spectating', 2000, 'spectating');
  assert(sp1.you.spectator === true && /^spec-/.test(sp1.you.id), 'espectador recebe id próprio (spec-N)');
  assert(sp1.phase === 'playing' && sp1.players.length === 2, 'espectador recebe o resumo da partida');
  const ws1 = await w1.waitState((m) => m.phase === 'playing' && m.players.length === 2, 2000, 'estado para o espectador');
  assert(Array.isArray(ws1.bombs) && ws1.players.some((p) => p.id === 'specana12345'), 'espectador recebe o estado em tempo real');
  const roomW = await a.waitFor((m) => m.t === 'room' && m.spectators === 1, 2000, 'espectador contabilizado');
  assert(roomW.players.length === 2, 'espectador não ocupa vaga de jogador');
  assert(roomW.players.every((p) => p.id !== sp1.you.id), 'espectador não aparece como jogador');

  // Espectador não age: bomba, movimento e configurações são ignorados
  w1.send({ t: 'bomb' });
  w1.send({ t: 'move', seq: 1, x: 360, y: 360, dir: 1 });
  w1.send({ t: 'settings', settings: { allowSpectators: false } });
  await sleep(220);
  assert(a.lastState.players.length === 2, 'espectador não vira jogador nem mexe na sala');
  const pa1 = a.lastState.players.find((p) => p.id === 'specana12345');
  assert(pa1.x === 72 && pa1.y === 72, 'ações do espectador não movem ninguém');
  assert(a.lastState.bombs.every((bm) => bm.owner !== sp1.you.id), 'ações do espectador não plantam bombas');
  assert(a.lastRoom.settings.allowSpectators === true, 'espectador não altera configurações');

  // Sai da transmissão
  w1.drain();
  w1.send({ t: 'leave' });
  await w1.waitFor((m) => m.t === 'left', 1500, 'left do espectador');
  await a.waitFor((m) => m.t === 'room' && m.spectators === 0, 2000, 'espectador removido');
  assert(true, 'espectador sai e a contagem volta a zero');

  // Sala privada: assistir vira pedido para o anfitrião
  a.drain();
  a.send({ t: 'settings', settings: { visibility: 'private' } });
  await a.waitFor((m) => m.t === 'room' && m.settings.visibility === 'private', 2000, 'sala privada');
  const w2 = await TestClient.connect();
  w2.send({ t: 'spectate', room: code, name: 'Penetra' });
  const reqSp = await w2.waitFor((m) => m.t === 'requestSent', 2000, 'pedido para assistir');
  assert(reqSp.as === 'spectator', 'assistir sala privada exige pedido');
  const reqHost = await a.waitFor((m) => m.t === 'joinRequest' && m.as === 'spectator', 2000, 'joinRequest spectator');
  assert(reqHost.name === 'Penetra', 'anfitrião vê quem quer assistir');
  const roomWithReq = await a.waitFor((m) => m.t === 'room' && Array.isArray(m.requests) && m.requests.length === 1, 2000, 'pedido no room do anfitrião');
  assert(roomWithReq.requests[0].as === 'spectator' && roomWithReq.requests[0].name === 'Penetra', 'pedido de transmissão aparece para o anfitrião');
  assert(roomWithReq.requests[0].id === reqHost.id, 'pedido de transmissão na lista traz o id');
  assert(roomWithReq.spectators === 0, 'quem só pediu ainda não assiste');

  // Recusa
  a.drain();
  a.send({ t: 'joinDecision', id: reqHost.id, accept: false });
  const errDeny = await w2.waitFor((m) => m.t === 'error', 2000, 'transmissão recusada');
  assert(errDeny.code === 'DENIED', 'anfitrião recusa quem quer assistir');
  const roomNoReq = await a.waitFor((m) => m.t === 'room' && Array.isArray(m.requests) && m.requests.length === 0, 2000, 'pedido de transmissão removido');
  assert(roomNoReq.spectators === 0, 'pedido recusado não libera a transmissão');

  // w3 pede e é aceito
  const w3 = await TestClient.connect();
  w3.send({ t: 'spectate', room: code, name: 'Amiga' });
  await w3.waitFor((m) => m.t === 'requestSent', 2000, 'pedido da Amiga');
  const reqHost3 = await a.waitFor((m) => m.t === 'joinRequest' && m.name === 'Amiga', 2000, 'joinRequest Amiga');
  a.drain();
  a.send({ t: 'joinDecision', id: reqHost3.id, accept: true });
  const sp3 = await w3.waitFor((m) => m.t === 'spectating', 2000, 'Amiga assistindo');
  assert(sp3.you && sp3.you.spectator === true && sp3.phase === 'playing', 'pedido aceito libera a transmissão');
  const roomSp3 = await a.waitFor((m) => m.t === 'room' && m.spectators === 1, 2000, 'Amiga contabilizada');
  assert(roomSp3.requests.length === 0, 'pedido aceito sai da lista do anfitrião');

  // Anfitrião desliga espectadores: quem está assistindo é removido
  w3.drain();
  a.drain();
  a.send({ t: 'settings', settings: { allowSpectators: false } });
  const kicked = await w3.waitFor((m) => m.t === 'kicked', 2000, 'kicked WATCH_OFF');
  assert(kicked.code === 'WATCH_OFF', 'desligar espectadores encerra a transmissão de quem estava assistindo');
  await a.waitFor((m) => m.t === 'room' && m.settings.allowSpectators === false && m.spectators === 0, 2000, 'sala sem espectadores');
  await sleep(80);
  assert(w3.closed === true, 'conexão do espectador removido é fechada');
  const w4 = await TestClient.connect();
  w4.send({ t: 'spectate', room: code, name: 'Tarde' });
  const errOff = await w4.waitFor((m) => m.t === 'error', 2000, 'erro WATCH_OFF');
  assert(errOff.code === 'WATCH_OFF', 'sala sem espectadores recusa novos pedidos');

  // Religar espectadores em sala pública: w5 assiste e é avisado quando a sala acaba
  a.drain();
  a.send({ t: 'settings', settings: { allowSpectators: true, visibility: 'public' } });
  await a.waitFor((m) => m.t === 'room' && m.settings.allowSpectators === true && m.settings.visibility === 'public', 2000, 'espectadores religados');
  const w5 = await TestClient.connect();
  w5.send({ t: 'spectate', room: code, name: 'Última' });
  await w5.waitFor((m) => m.t === 'spectating', 2000, 'w5 assistindo');
  w5.drain();
  // v1.6.0: a partida só tem Ana e um bot — o primeiro "sair" volta ao lobby
  // (a sala continua), encerra a transmissão e avisa o espectador (TO_LOBBY).
  a.drain();
  a.send({ t: 'leave' });
  const kickedLobby = await w5.waitFor((m) => m.t === 'kicked', 2000, 'kicked TO_LOBBY');
  const backLobby = await a.waitFor((m) => m.t === 'room' && m.phase === 'lobby', 2000, 'sala de volta ao lobby');
  assert(
    kickedLobby.code === 'TO_LOBBY' && backLobby.players.length === 2 && backLobby.players.some((p) => p.id === 'specana12345') &&
      backLobby.players.some((p) => p.isBot),
    'sair de partida só com bots volta ao lobby (jogador e bot mantidos) e encerra a transmissão avisando o espectador (TO_LOBBY)'
  );
  await sleep(80);
  assert(w5.closed === true, 'conexão do espectador é fechada quando a transmissão acaba');
  // Já no lobby, sair de verdade fecha a sala (só restariam bots).
  a.send({ t: 'leave' });
  await sleep(150);
  const roomsAfter = await apiRooms();
  assert(!roomsAfter.rooms.some((r) => r.code === code), 'sair de novo pelo lobby fecha a sala de vez');

  const health = await waitHealth();
  assert(health.spectators === 0, 'healthz zera espectadores após as remoções');
  a.close();
  w0.close();
  w1.close();
  w2.close();
  w3.close();
  w4.close();
  w5.close();
  await sleep(200);
}

async function testRoomsApi() {
  console.log('\n[8] /api/rooms: lista de salas, ordem, códigos ocultos e transmissões ao vivo');
  const clients = [];
  const track = (c) => {
    clients.push(c);
    return c;
  };
  const mk = async (name, pid, settings) => {
    const c = track(await TestClient.connect());
    c.send(settings ? { t: 'create', name, pid, settings } : { t: 'create', name, pid });
    const j = await c.waitFor((m) => m.t === 'joined', 3000, 'joined ' + name);
    return { c, j, code: j.code };
  };
  const addBots = async (c, n) => {
    for (let i = 0; i < n; i++) {
      c.send({ t: 'addBot' });
      await c.waitFor((m) => m.t === 'room' && m.players.length === 2 + i, 2000, 'bot ' + (i + 1));
    }
  };
  const startWithBot = async (c) => {
    c.send({ t: 'addBot' });
    await c.waitFor((m) => m.t === 'room' && m.players.length === 2, 2000, 'bot');
    c.drain();
    c.send({ t: 'start' });
    await c.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'rodada 1');
  };

  const rPub = await mk('Pub', 'api-pub-0001');
  const rPub2 = await mk('Pub2', 'api-pub-0002');
  const rCode = await mk('Code', 'api-code-0001', { visibility: 'code' });
  const rPriv = await mk('Priv', 'api-priv-0001', { visibility: 'private' });
  const rFull = await mk('Full', 'api-full-0001');
  await addBots(rFull.c, 3);
  const rBlocked = await mk('Block', 'api-block-0001');
  rBlocked.c.send({ t: 'settings', settings: { allowJoin: false } });
  await rBlocked.c.waitFor((m) => m.t === 'room' && m.settings.allowJoin === false, 2000, 'entrada bloqueada');

  // Salas em jogo
  const rLive = await mk('Live', 'api-live-0001');
  await startWithBot(rLive.c);
  const rNoWatch = await mk('NoWatch', 'api-nowatch1', { allowSpectators: false });
  await startWithBot(rNoWatch.c);
  const rCodeGame = await mk('CodeGame', 'api-codegame', { visibility: 'code' });
  await startWithBot(rCodeGame.c);
  const rPrivGame = await mk('PrivGame', 'api-privgame', { visibility: 'private' });
  await startWithBot(rPrivGame.c);

  const data = await apiRooms();
  assert(data.ok === true && Array.isArray(data.rooms) && Array.isArray(data.live), '/api/rooms responde com salas e transmissões');
  const codes = data.rooms.map((r) => r.code);
  assert(!codes.includes(rCode.code) && !codes.includes(rCodeGame.code), 'salas com visibilidade CÓDIGO não aparecem na lista');
  const idx = (c) => codes.indexOf(c);
  assert(
    idx(rPub.code) >= 0 && idx(rPub2.code) >= 0 && idx(rPriv.code) >= 0 && idx(rFull.code) >= 0 &&
      idx(rBlocked.code) >= 0 && idx(rLive.code) >= 0 && idx(rPrivGame.code) >= 0,
    'salas públicas e privadas aparecem na lista'
  );

  // Ordem: públicas com vaga (aleatórias) → públicas cheias → públicas bloqueadas → privadas
  const groupOf = (r) => (r.visibility === 'private' ? 3 : !r.allowJoin ? 2 : r.full ? 1 : 0);
  const groups = data.rooms.map(groupOf);
  assert(groups.every((g, i) => i === 0 || g >= groups[i - 1]), 'ordem: públicas com vaga → públicas cheias → públicas bloqueadas → privadas');
  const byCode = (c) => data.rooms.find((r) => r.code === c);
  assert(
    groupOf(byCode(rPub.code)) === 0 && groupOf(byCode(rFull.code)) === 1 &&
      groupOf(byCode(rBlocked.code)) === 2 && groupOf(byCode(rPriv.code)) === 3 &&
      groupOf(byCode(rLive.code)) === 0 && groupOf(byCode(rPrivGame.code)) === 3,
    'cada sala cai no grupo certo'
  );
  const openOnes = data.rooms.filter((r) => groupOf(r) === 0);
  assert(
    openOnes.length >= 3 && openOnes.every((r) => r.visibility === 'public' && r.allowJoin && !r.full && r.players < r.max),
    'públicas com vaga têm visibilidade pública, entrada liberada e lugares livres'
  );
  const firstNonOpen = groups.findIndex((g) => g !== 0);
  assert(firstNonOpen === -1 || groups.slice(0, firstNonOpen).every((g) => g === 0), 'todas as públicas com vaga vêm antes das demais');

  // Transmissões ao vivo
  const liveCodes = data.live.map((r) => r.code);
  assert(liveCodes.includes(rLive.code), 'partida pública em andamento com espectadores aparece em “Ao vivo”');
  assert(!liveCodes.includes(rNoWatch.code), 'partida com espectadores desligados não aparece em “Ao vivo”');
  assert(!liveCodes.includes(rCodeGame.code), 'partida de sala CÓDIGO não aparece em “Ao vivo”');
  assert(!liveCodes.includes(rPrivGame.code), 'partida de sala privada não aparece em “Ao vivo”');
  assert(!liveCodes.includes(rPub.code) && !liveCodes.includes(rFull.code) && !liveCodes.includes(rBlocked.code), 'salas no lobby não aparecem em “Ao vivo”');
  const liveItem = data.live.find((r) => r.code === rLive.code);
  assert(
    liveItem.phase === 'playing' && liveItem.players === 2 && liveItem.max === 4 &&
      liveItem.target === 3 && typeof liveItem.alive === 'number' && liveItem.hostName === 'Live' && liveItem.round === 1,
    'item ao vivo traz fase, rodada, jogadores, vivos e anfitrião'
  );
  const pubItem = byCode(rPub.code);
  assert(
    pubItem.visibility === 'public' && pubItem.phase === 'lobby' && pubItem.inGame === false &&
      pubItem.players === 1 && pubItem.max === 4 && pubItem.full === false && pubItem.allowJoin === true &&
      pubItem.allowSpectators === true && pubItem.hostName === 'Pub' && typeof pubItem.spectators === 'number',
    'item da lista traz os campos esperados'
  );
  const liveRoomItem = byCode(rLive.code);
  assert(liveRoomItem.inGame === true && liveRoomItem.phase === 'playing', 'sala em jogo é marcada com inGame');
  const privItem = byCode(rPriv.code);
  assert(privItem.visibility === 'private' && privItem.inGame === false && privItem.allowJoin === true, 'sala privada aparece marcada como privada');

  // Públicas com vaga em ordem aleatória a cada consulta
  const openOrder = (d) => d.rooms.filter((r) => groupOf(r) === 0).map((r) => r.code).join(',');
  const orders = new Set();
  for (let i = 0; i < 24; i++) orders.add(openOrder(await apiRooms()));
  assert(orders.size >= 2, 'públicas com vaga aparecem em ordem aleatória a cada consulta');

  // Limpeza: nas salas em jogo só com bots, o primeiro "sair" (v1.6.0) volta
  // ao lobby e o segundo fecha a sala; quem já estava no lobby fecha no primeiro.
  for (const cl of clients) {
    try {
      cl.send({ t: 'leave' });
    } catch (_) {
      /* ignora */
    }
  }
  await sleep(120);
  for (const cl of clients) {
    try {
      cl.send({ t: 'leave' });
    } catch (_) {
      /* ignora */
    }
  }
  await sleep(200);
  const after = await apiRooms();
  assert(
    !after.rooms.some((r) => [rPub.code, rPub2.code, rCode.code, rPriv.code, rFull.code, rBlocked.code, rLive.code, rNoWatch.code, rCodeGame.code, rPrivGame.code].includes(r.code)) &&
      !after.live.some((r) => r.code === rLive.code),
    'salas encerradas somem da lista e das transmissões'
  );
  for (const cl of clients) cl.close();
  await sleep(200);
}

async function stepToCell(client, from, to, pauseMs = 70) {
  if (pauseMs) await sleep(pauseMs);
  const c = (v) => (v + 0.5) * TILE;
  await walkPx(client, [c(from[0]), c(from[1])], [c(to[0]), c(to[1])], { stepMs: 50 });
}

// [9] Lobby v1.4.0: personagens e troca de vaga (bot na hora; humano aceita/recusa)
async function testLobbySwapAndChars() {
  console.log('\n[9] Lobby v1.4.0: personagens e troca de vaga (bot na hora; humano aceita/recusa)');
  const AID = 'swapana1234';
  const BID = 'swapbia1234';
  const a = await TestClient.connect();
  a.send({ t: 'create', name: 'Ana', pid: AID, char: 'maga' });
  const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Ana troca');
  const code = ja.code;
  assert(ja.you.host === true && ja.players.length === 1, 'sala de troca criada');
  assert(ja.players[0].char === 'maga', 'criador entra com o personagem escolhido (Maga)');

  const b = await TestClient.connect();
  b.send({ t: 'join', room: code, name: 'Bia', pid: BID, char: 'neve' });
  const jb = await b.waitFor((m) => m.t === 'joined', 3000, 'joined Bia troca');
  const biaJoin = jb.players.find((p) => p.id === BID);
  assert(biaJoin && biaJoin.char === 'neve' && biaJoin.slot === 1, 'convidada entra com personagem (Boneco de Neve) no slot 1');

  // Trocar para vaga livre é recusado
  b.send({ t: 'swapSlot', slot: 2 });
  const errEmpty = await b.waitFor((m) => m.t === 'error' && m.code === 'SWAP_EMPTY', 2000, 'erro vaga vazia');
  assert(/livre/i.test(errEmpty.msg), 'trocar para vaga vazia é recusado com aviso');

  // Só o anfitrião adiciona bot; bot fica no slot 2
  b.send({ t: 'addBot', slot: 2 });
  await sleep(120);
  assert(a.lastRoom.players.length === 2, 'não-anfitrião não adiciona bot');
  a.send({ t: 'addBot', slot: 2, difficulty: 'hard' });
  const rBot = await a.waitFor((m) => m.t === 'room' && m.players.some((p) => p.isBot && p.slot === 2), 3000, 'bot no slot 2');
  const bot = rBot.players.find((p) => p.isBot);
  assert(bot && bot.botLevel === 'hard' && ['robo', 'neve', 'maga', 'lancador'].includes(bot.char), 'bot entra na vaga escolhida com dificuldade e personagem aleatório (v1.4.1; v1.9.1 inclui lancador)');

  // Troca com bot é instantânea
  const botColorBefore = bot.color;
  a.drain();
  a.send({ t: 'swapSlot', slot: 2 });
  const doneBot = await a.waitFor((m) => m.t === 'swapDone' && m.instant === true, 3000, 'swapDone bot');
  assert(doneBot.toName === bot.name && doneBot.slot === 2, 'pedido de vaga com bot confirma na hora');
  await sleep(80);
  const anaAfterBot = a.lastRoom.players.find((p) => p.id === AID);
  const botAfter = a.lastRoom.players.find((p) => p.isBot);
  assert(anaAfterBot.slot === 2 && botAfter.slot === 0, 'humano e bot trocam de vaga');
  assert(anaAfterBot.color === botColorBefore && botAfter.color === '#ff5d6c', 'cores/spawns acompanham as vagas trocadas');

  // Troca entre humanos: Ana (slot 2) pede a vaga de Bia (slot 1)
  b.drain();
  a.drain();
  a.send({ t: 'swapSlot', slot: 1 });
  const req1 = await b.waitFor((m) => m.t === 'swapRequest', 3000, 'swapRequest Bia');
  const sent1 = await a.waitFor((m) => m.t === 'swapSent', 3000, 'swapSent Ana');
  assert(req1.fromName === 'Ana' && req1.toName === 'Bia' && req1.fromSlot === 2 && req1.toSlot === 1, 'pedido de troca chega ao dono da vaga com nomes e vagas');
  assert(sent1.id === req1.id && sent1.toName === 'Bia', 'quem pediu recebe confirmação de envio');
  a.send({ t: 'swapSlot', slot: 1 });
  const sentDup = await a.waitFor((m) => m.t === 'swapSent' && m.id === req1.id, 2000, 'swapSent repetido');
  assert(sentDup.id === req1.id, 'repetir o pedido para o mesmo alvo não cria outro pedido');

  // Bia recusa
  b.send({ t: 'swapDecision', id: req1.id, accept: false });
  const declined = await a.waitFor((m) => m.t === 'swapDeclined' && m.id === req1.id, 2000, 'swapDeclined');
  assert(declined.toName === 'Bia', 'recusa avisa quem pediu');
  await sleep(80);
  assert(
    a.lastRoom.players.find((p) => p.id === AID).slot === 2 && a.lastRoom.players.find((p) => p.id === BID).slot === 1,
    'recusa mantém as vagas'
  );

  // Novo pedido e Bia aceita
  a.send({ t: 'swapSlot', slot: 1 });
  const req2 = await b.waitFor((m) => m.t === 'swapRequest' && m.id !== req1.id, 3000, 'swapRequest 2');
  b.send({ t: 'swapDecision', id: req2.id, accept: true });
  const [doneA, doneB] = await Promise.all([
    a.waitFor((m) => m.t === 'swapDone' && m.id === req2.id, 3000, 'swapDone Ana'),
    b.waitFor((m) => m.t === 'swapDone' && m.id === req2.id, 3000, 'swapDone Bia'),
  ]);
  assert(doneA.slot === 1 && doneB.slot === 2, 'aceite troca as vagas dos dois');
  await sleep(80);
  const anaNow = a.lastRoom.players.find((p) => p.id === AID);
  const biaNow = a.lastRoom.players.find((p) => p.id === BID);
  assert(
    anaNow.slot === 1 && biaNow.slot === 2 && anaNow.color === '#4aa8ff' && biaNow.color === '#ffd23f',
    'troca entre humanos aplica vaga e cor/spawn de cada uma'
  );

  // v1.4.2: arrastar cards — o anfitrião arrasta qualquer card (o próprio, o
  // de outro jogador ou o de um bot); os demais arrastam o próprio card.
  // Vaga livre move; soltar sobre outro card troca (bot na hora, arrastando o
  // card do jogador OU o do bot; outro humano recebe pedido para aceitar).
  // Estado aqui: Ana (anfitriã) na vaga 1, Bia na 2, bot na 0, vaga 3 livre.
  b.drain();
  b.send({ t: 'moveSlot', id: AID, slot: 3 });
  const moveDenied = await b.waitFor((m) => m.t === 'error', 2000, 'moveSlot negado para não-anfitrião');
  assert(moveDenied.code === 'MOVE_HOST', 'não-anfitrião não arrasta o card de outro jogador (MOVE_HOST)');
  await sleep(60);
  assert(a.lastRoom.players.find((p) => p.id === AID).slot === 1, 'não-anfitrião não move o card do anfitrião');

  a.drain();
  a.send({ t: 'moveSlot', id: bot.id, slot: 3 });
  const movedBot = await a.waitFor((m) => m.t === 'slotMoved' && m.id === bot.id, 3000, 'slotMoved bot');
  assert(movedBot.slot === 3 && movedBot.color === '#4ee07a', 'anfitrião arrasta o card do bot para uma vaga livre (leva a cor da vaga)');
  await sleep(80);
  let rNow = a.lastRoom.players;
  assert(rNow.find((p) => p.id === bot.id).slot === 3 && rNow.find((p) => p.id === bot.id).color === '#4ee07a', 'bot aparece na vaga nova para todos');

  // Bia (não-anfitriã, vaga 2) arrasta o próprio card para uma vaga livre (0)
  b.drain();
  a.drain();
  b.send({ t: 'moveSlot', id: BID, slot: 0 });
  const movedBia = await b.waitFor((m) => m.t === 'slotMoved' && m.id === BID, 3000, 'slotMoved próprio card (Bia)');
  assert(movedBia.slot === 0 && movedBia.color === '#ff5d6c', 'não-anfitrião arrasta o próprio card para uma vaga livre');
  await sleep(80);
  assert(a.lastRoom.players.find((p) => p.id === BID).slot === 0, 'o card do próprio jogador aparece na vaga nova para todos');

  // Bia (vaga 0) arrasta o próprio card sobre o card do bot (vaga 3): troca na hora
  b.drain();
  b.send({ t: 'moveSlot', id: BID, slot: 3 });
  const botSwapByPlayer = await b.waitFor((m) => m.t === 'swapDone' && m.instant === true, 3000, 'swapDone bot (arrastando o próprio card)');
  assert(
    botSwapByPlayer.fromId === BID && botSwapByPlayer.toId === bot.id && botSwapByPlayer.byHost === false,
    'arrastar o próprio card sobre o card do bot troca de lugar na hora'
  );
  await sleep(80);
  rNow = a.lastRoom.players;
  assert(
    rNow.find((p) => p.id === BID).slot === 3 && rNow.find((p) => p.isBot).slot === 0 &&
      rNow.find((p) => p.id === BID).color === '#4ee07a' && rNow.find((p) => p.isBot).color === '#ff5d6c',
    'jogador e bot trocam de vaga (e de cor/spawn) arrastando o card do jogador'
  );

  // O anfitrião arrasta o card do BOT (vaga 0) sobre o próprio card (vaga 1):
  // como o dono da vaga de destino é quem arrasta, a troca é instantânea.
  a.drain();
  a.send({ t: 'moveSlot', id: bot.id, slot: 1 });
  const botSwapByHost = await a.waitFor((m) => m.t === 'swapDone' && m.instant === true && m.fromId === bot.id, 3000, 'swapDone bot (arrastando o card do bot)');
  assert(
    botSwapByHost.toId === AID && botSwapByHost.toName === 'Ana' && botSwapByHost.byHost === true,
    'anfitrião arrasta o card do bot sobre o próprio card e a troca é instantânea'
  );
  await sleep(80);
  rNow = a.lastRoom.players;
  assert(rNow.find((p) => p.isBot).slot === 1 && rNow.find((p) => p.id === AID).slot === 0, 'bot e Ana trocam de vaga arrastando o card do bot');

  // Bia (vaga 3) arrasta o próprio card sobre o card de Ana (anfitriã, vaga 0):
  // com outro humano vira pedido de troca — Ana aceita.
  a.drain();
  b.drain();
  b.send({ t: 'moveSlot', id: BID, slot: 0 });
  const reqDrag = await a.waitFor((m) => m.t === 'swapRequest', 3000, 'swapRequest por arraste para a anfitriã');
  const sentDrag = await b.waitFor((m) => m.t === 'swapSent', 3000, 'swapSent por arraste de Bia');
  assert(
    reqDrag.fromId === BID && reqDrag.toId === AID && reqDrag.fromName === 'Bia' && reqDrag.toName === 'Ana' &&
      sentDrag.id === reqDrag.id,
    'arrastar o próprio card sobre outro jogador humano envia pedido de troca (não troca sozinho)'
  );
  await sleep(60);
  assert(a.lastRoom.players.find((p) => p.id === BID).slot === 3, 'pedido pendente ainda não muda as vagas');
  a.send({ t: 'swapDecision', id: reqDrag.id, accept: true });
  const [dragDoneA, dragDoneB] = await Promise.all([
    a.waitFor((m) => m.t === 'swapDone' && m.id === reqDrag.id, 3000, 'swapDone Ana (arraste)'),
    b.waitFor((m) => m.t === 'swapDone' && m.id === reqDrag.id, 3000, 'swapDone Bia (arraste)'),
  ]);
  assert(dragDoneA.slot === 3 && dragDoneB.slot === 0, 'aceite do pedido feito por arraste troca as vagas');
  await sleep(80);
  rNow = a.lastRoom.players;
  assert(rNow.find((p) => p.id === BID).slot === 0 && rNow.find((p) => p.id === AID).slot === 3, 'Bia e Ana trocam de vaga depois do aceite');

  // O anfitrião arrasta o card do bot (vaga 1) sobre Bia (vaga 0): Bia recebe o
  // pedido em nome do bot e aceita.
  a.drain();
  b.drain();
  a.send({ t: 'moveSlot', id: bot.id, slot: 0 });
  const reqBotDrag = await b.waitFor((m) => m.t === 'swapRequest' && m.fromId === bot.id, 3000, 'swapRequest em nome do bot');
  const sentBotDrag = await a.waitFor((m) => m.t === 'swapSent' && m.toId === BID, 3000, 'swapSent do anfitrião (bot)');
  assert(
    reqBotDrag.fromId === bot.id && reqBotDrag.toId === BID && reqBotDrag.fromName === bot.name && reqBotDrag.toName === 'Bia' &&
      sentBotDrag.id === reqBotDrag.id,
    'anfitrião arrastando o card do bot sobre um humano envia pedido de troca em nome do bot'
  );
  b.send({ t: 'swapDecision', id: reqBotDrag.id, accept: true });
  const [botReqDoneB, botReqDoneA] = await Promise.all([
    b.waitFor((m) => m.t === 'swapDone' && m.id === reqBotDrag.id, 3000, 'swapDone Bia (bot)'),
    a.waitFor((m) => m.t === 'swapDone' && m.id === reqBotDrag.id, 3000, 'swapDone anfitrião (bot)'),
  ]);
  assert(botReqDoneB.slot === 1 && botReqDoneA.slot === 0, 'aceite da troca em nome do bot troca bot e humano');
  await sleep(80);
  rNow = a.lastRoom.players;
  assert(rNow.find((p) => p.isBot).slot === 0 && rNow.find((p) => p.id === BID).slot === 1, 'bot e Bia trocam de vaga após o aceite');

  // O anfitrião arrasta o card de Bia (vaga 1) sobre o próprio card (vaga 3):
  // como quem arrasta é o dono da vaga de destino, a troca é instantânea.
  a.drain();
  b.drain();
  a.send({ t: 'moveSlot', id: BID, slot: 3 });
  const selfHostSwap = await a.waitFor((m) => m.t === 'swapDone' && m.instant === true && m.fromId === BID, 3000, 'swapDone anfitrião com o próprio card');
  await b.waitFor((m) => m.t === 'swapDone' && m.instant === true && m.fromId === BID, 2000, 'Bia avisada da troca com o card do anfitrião');
  assert(selfHostSwap.toId === AID && selfHostSwap.toName === 'Ana', 'anfitrião arrastando um card sobre o próprio card troca na hora');
  await sleep(80);
  rNow = a.lastRoom.players;
  assert(rNow.find((p) => p.id === BID).slot === 3 && rNow.find((p) => p.id === AID).slot === 1, 'Bia e Ana trocam de vaga na troca instantânea');

  // Pedido pendente é cancelado quando a partida começa (Ana na vaga 1 pede a vaga 3 de Bia)
  b.drain();
  a.drain();
  a.send({ t: 'swapSlot', slot: 3 });
  await b.waitFor((m) => m.t === 'swapRequest', 3000, 'swapRequest 3');
  a.send({ t: 'start' });
  const canc = await b.waitFor((m) => m.t === 'swapCancelled', 3000, 'swapCancelled no início');
  assert(typeof canc.id === 'string' && canc.id.length > 0, 'pedido pendente é cancelado quando a partida começa');
  const st = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'partida iniciada');
  assert(
    st.players.find((p) => p.id === AID).char === 'maga' && st.players.find((p) => p.id === BID).char === 'neve',
    'partida começa com os personagens escolhidos'
  );

  // Fora do lobby, arrastar cards é recusado
  a.drain();
  a.send({ t: 'moveSlot', id: bot.id, slot: 1 });
  const moveLobbyOnly = await a.waitFor((m) => m.t === 'error', 2000, 'moveSlot durante a partida');
  assert(moveLobbyOnly.code === 'MOVE_LOBBY', 'cards só podem ser movidos no lobby (MOVE_LOBBY)');

  a.send({ t: 'leave' });
  b.send({ t: 'leave' });
  await sleep(150);
  a.close();
  b.close();
  await sleep(200);
}

// [10] Personagens e habilidades ativas
async function testCharactersAndAbilities() {
  console.log('\n[10] Personagens e habilidades ativas (Robô, Boneco de Neve e Maga)');
  await withTestServer(3997, {
    ARENA_BRICK_CHANCE: '0',
    // Passo base 300 ms/casa: andar 1 casa leva 300 ms, então o pavio e o
    // congelamento têm folga para o Boneco de Neve voltar, congelar, se
    // aproximar de novo e dar o 2º empurrão antes de a bomba explodir.
    ARENA_FUSE_MS: '600',
    ARENA_SHIELD_MS: '2000',
    ARENA_ROBO_CD_MS: '700',
    ARENA_FREEZE_MS: '1500',
    ARENA_PUSH_MS: '600',
    ARENA_NEVE_CD_MS: '1000',
    ARENA_MAGA_CD_MS: '350',
    ARENA_WALL_START_MS: '60000',
    ARENA_SHRINK_START_MS: '120000',
  }, async ({ url, health }) => {
    assert(
      Array.isArray(health.chars) && health.chars.length === 4 && ['robo', 'neve', 'maga', 'lancador'].every((c) => health.chars.includes(c)),
      'healthz lista os 4 personagens (robo, neve, maga, lancador)'
    );
    assert(health.freezeMs === 1500 && health.pushMs === 600, 'healthz informa tempos de congelar/empurrar do Boneco de Neve');
    assert(health.shieldExplosions === 1, 'healthz informa que o Campo de Força absorve 1 explosão');

    const A = await TestClient.connect(url);
    // v1.6.0 final: estes cenários longos de habilidade não testam a arena;
    // usam 3:00 (como o antigo padrão) para o fechamento não interferir.
    A.send({ t: 'create', name: 'Robo', pid: 'robo1234567', char: 'robo', settings: { timeLimitSec: 180 } });
    const ja = await A.waitFor((m) => m.t === 'joined', 3000, 'joined Robo');
    const B = await TestClient.connect(url);
    B.send({ t: 'join', room: ja.code, name: 'Neve', pid: 'neve1234567', char: 'neve' });
    await B.waitFor((m) => m.t === 'joined', 3000, 'joined Neve');
    const C = await TestClient.connect(url);
    C.send({ t: 'join', room: ja.code, name: 'Maga', pid: 'maga1234567', char: 'maga' });
    await C.waitFor((m) => m.t === 'joined', 3000, 'joined Maga');
    const D = await TestClient.connect(url);
    D.send({ t: 'join', room: ja.code, name: 'Robo2', pid: 'robo2234567', char: 'robo' });
    await D.waitFor((m) => m.t === 'joined', 3000, 'joined Robo2');
    A.send({ t: 'char', char: 'invalido' });
    await sleep(80);
    const roomNow = A.lastRoom.players.find((p) => p.id === 'robo1234567');
    assert(roomNow && roomNow.char === 'robo', 'personagem inválido é normalizado para o padrão (Robô)');

    A.send({ t: 'start' });
    await A.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início partida habilidades');
    const P = (m, id) => m.players.find((p) => p.id === id);

    // ----- Robô (A, slot 0 em 1,1): Campo de Força -----
    const ROBO = 'robo1234567';
    A.drain();
    A.send({ t: 'bomb', req: 101 });
    const sDropA = await A.waitState((m) => m.fx && m.fx.some((f) => f.k === 'drop' && f.req === 101), 2000, 'bomba do Robô');
    const dropA = sDropA.fx.find((f) => f.k === 'drop' && f.req === 101);
    assert(dropA.char === 'robo' && dropA.kind === 'default', 'bomba do Robô é visual elétrico/clássico e nasce como padrão');
    A.send({ t: 'ability', dir: 1 });
    const sShield = await A.waitState((m) => {
      const p = P(m, ROBO);
      return p && p.shieldLeft > 0 && p.abilityCd > 0;
    }, 2000, 'escudo do Robô');
    const pShield = P(sShield, ROBO);
    assert(pShield.shieldLeft > 0 && pShield.shieldLeft <= 2000 && pShield.abilityCd > 0, 'Robô ativa o Campo de Força temporário e entra em recarga');
    assert(
      Array.isArray(sShield.fx) && sShield.fx.some((f) => f.k === 'ability' && f.ability === 'shield' && f.char === 'robo'),
      'Campo de Força tem efeito visual próprio'
    );
    A.drain();
    A.send({ t: 'ability', dir: 1 });
    const cdRobo = await A.waitFor((m) => m.t === 'abilityDenied', 1500, 'abilityDenied recarga Robô');
    assert(cdRobo.code === 'COOLDOWN' && /recarregando/i.test(cdRobo.msg), 'habilidade em recarga avisa e não reativa');
    const sBoomA = await A.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.char === 'robo'), 2500, 'explosão do Robô');
    assert(P(sBoomA, ROBO).alive === true, 'escudo do Robô absorve a própria explosão');
    assert(
      P(sBoomA, ROBO).shieldLeft === 0 && sBoomA.fx.some((f) => f.k === 'shieldBreak' && f.id === ROBO && f.char === 'robo'),
      'Campo de Força se estilhaça ao absorver 1 explosão (fx shieldBreak)'
    );
    // Depois do escudo expirar, uma nova bomba sem escudo mata o Robô
    const sNoShield = await A.waitState((m) => {
      const p = P(m, ROBO);
      return p && p.shieldLeft === 0 && p.abilityCd === 0 && m.bombs.length === 0;
    }, 2500, 'Robô sem escudo');
    assert(P(sNoShield, ROBO).alive === true, 'Robô continua vivo após o escudo expirar');
    A.drain();
    A.send({ t: 'bomb', req: 102 });
    const sBoomA2 = await A.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.char === 'robo'), 2500, 'explosão sem escudo');
    assert(P(sBoomA2, ROBO).alive === false, 'sem o escudo ativo, a explosão derruba o Robô (habilidade é temporária)');

    // ----- Boneco de Neve (B, slot 1 em 13,11): congelar e empurrar andando -----
    const NEVE = 'neve1234567';
    // v1.4.2: o empurrão agora é manual. B anda até (12,11), planta a bomba lá,
    // volta para (13,11) e congela a bomba olhando para a esquerda (dir 3).
    await sleep(60);
    await walkPx(B, [648, 552], [600, 552], { stepMs: 50 });
    B.drain();
    B.send({ t: 'bomb', req: 201 });
    const sDropB = await B.waitState((m) => m.fx && m.fx.some((f) => f.k === 'drop' && f.req === 201), 2000, 'bola de neve');
    const dropB = sDropB.fx.find((f) => f.k === 'drop' && f.req === 201);
    const bombB = sDropB.bombs.find((b) => b.owner === NEVE);
    assert(dropB.char === 'neve' && bombB && bombB.char === 'neve' && bombB.kind === 'default' && !bombB.frozen, 'Boneco de Neve planta a bomba padrão (bola de neve com cordinha)');
    assert(bombB.x === 12 && bombB.y === 11, 'bomba do Boneco de Neve nasce na casa (12,11)');
    await walkPx(B, [600, 552], [648, 552], { stepMs: 50 });
    await sleep(50);
    const tFreeze = Date.now();
    B.drain();
    B.send({ t: 'ability', dir: 3 });
    const sFrozen = await B.waitState((m) => m.fx && m.fx.some((f) => f.k === 'freeze' && f.char === 'neve'), 2000, 'congelar bomba');
    const frozenB = sFrozen.bombs.find((b) => b.id === bombB.id);
    assert(frozenB && frozenB.x === 12 && frozenB.y === 11 && frozenB.frozen === true && frozenB.frozenLeft > 0 && frozenB.frozenLeft <= 1500, 'Toque Congelante congela a bomba por 3 s (1500 ms no teste)');
    const nf1 = P(sFrozen, NEVE);
    assert(nf1.freezing === true, 'snapshot marca freezing enquanto a bomba congelada está no mapa');
    assert(nf1.abilityCd === 0, 'congelar não inicia a recarga na hora: ela só começa quando a bomba congelada explode (v1.4.1)');
    // v1.4.2: ficar parado ao lado (ou só olhar para ela) NÃO empurra sozinho.
    B.drain();
    let autoPushSeen = false;
    try {
      await B.waitFor((m) => m.t === 'state' && m.fx && m.fx.some((f) => f.k === 'push'), 210, 'empurrão automático (não deve ocorrer)');
      autoPushSeen = true;
    } catch (_) {
      autoPushSeen = false;
    }
    assert(!autoPushSeen, 'v1.4.2: a bomba congelada não é mais empurrada sozinha (parado/olhando não empurra)');
    assert(
      B.lastState && B.lastState.bombs.some((b) => b.id === bombB.id && b.x === 12 && b.y === 11),
      'bomba congelada continua na mesma casa enquanto o Boneco de Neve está parado'
    );
    // Bump sem estar encostado na borda da casa da bomba também não empurra
    B.drain();
    B.move({ x: 648, y: 552, dir: 3, bump: 1 });
    await sleep(45);
    assert(
      !B.queue.some((m) => m.t === 'state' && m.fx && m.fx.some((f) => f.k === 'push')) &&
        B.lastState.bombs.some((b) => b.id === bombB.id && b.x === 12 && b.y === 11),
      'v1.4.2: bump a distância (sem encostar na bomba) não empurra'
    );
    // Encosta na bomba (centro em x=637 = borda da casa 12 + meia caixa 13) e
    // manda o bump como o cliente faz ao andar contra ela (dir 3 = esquerda).
    B.move({ x: 637, y: 552, dir: 3 });
    await sleep(20);
    B.drain();
    B.move({ x: 637, y: 552, dir: 3, bump: 1 });
    const sPush1 = await B.waitState((m) => m.fx && m.fx.some((f) => f.k === 'push' && f.char === 'neve' && f.tx === 11), 1000, 'primeiro empurrão manual');
    const pushed1 = sPush1.bombs.find((b) => b.id === bombB.id);
    const pushFx1 = sPush1.fx.find((f) => f.k === 'push' && f.char === 'neve');
    assert(
      pushed1 && pushed1.x === 11 && pushed1.y === 11 && pushed1.frozen === true &&
        pushFx1 && pushFx1.x === 12 && pushFx1.tx === 11 && pushFx1.ty === 11,
      'v1.4.2: Boneco de Neve empurra a bomba congelada 1 bloco ao andar/encostar nela (12,11 → 11,11)'
    );
    assert(P(sPush1, NEVE).x === 637 && P(sPush1, NEVE).cx === 13, 'o empurrão não move o Boneco de Neve para a casa da bomba (ele continua encostado)');
    // Anda até encostar de novo (centro x=589 = borda da casa 11 + 13) em passos
    // reais de pixel (1 casa = 300 ms na velocidade base) e tenta empurrar de
    // novo. A cadência é pushMs (600 ms no teste; 0,75 s no jogo).
    const p1Wall = Date.now();
    await walkPx(B, [637, 552], [589, 552], { stepMs: 50 });
    B.drain();
    B.move({ x: 589, y: 552, dir: 3, bump: 1 });
    await sleep(25);
    assert(
      !B.queue.some((m) => m.t === 'state' && m.fx && m.fx.some((f) => f.k === 'push')) &&
        B.lastState.bombs.some((b) => b.id === bombB.id && b.x === 11 && b.y === 11),
      'v1.4.2: empurrão repetido antes da cadência (pushMs) é ignorado'
    );
    const waitPush = 665 - (Date.now() - p1Wall);
    if (waitPush > 0) await sleep(waitPush);
    B.drain();
    B.move({ x: 589, y: 552, dir: 3, bump: 1 });
    const sPush2 = await B.waitState((m) => m.fx && m.fx.some((f) => f.k === 'push' && f.char === 'neve' && f.tx === 10), 1000, 'segundo empurrão manual');
    const pushed2 = sPush2.bombs.find((b) => b.id === bombB.id);
    assert(pushed2 && pushed2.x === 10 && pushed2.y === 11, 'segundo empurrão manual move a bomba congelada mais 1 bloco (11,11 → 10,11)');
    assert(sPush2.now - sPush1.now >= 600, 'empurrões manuais respeitam a cadência (pushMs; 0,75 s no jogo v1.4.2.6)');
    // A bomba saiu de alcance/encosto: ficar parado não a move mais.
    await sleep(150);
    assert(
      B.lastState.bombs.some((b) => b.id === bombB.id && b.x === 10 && b.y === 11 && b.frozen === true),
      'bomba congelada só é empurrada quando o Boneco de Neve anda contra ela (parado, fica onde está)'
    );
    // Com a bomba congelada ainda no mapa, não dá para congelar outra
    B.drain();
    B.send({ t: 'ability', dir: 1 });
    const waitFrozen = await B.waitFor((m) => m.t === 'abilityDenied', 1200, 'abilityDenied aguardando bomba congelada');
    assert(waitFrozen.code === 'COOLDOWN' && /congelada/i.test(waitFrozen.msg), 'enquanto a bomba congelada não explodir, o Toque Congelante não congela outra');
    // Aos ~600 ms do congelamento (pavio normal era 450 ms), a bomba congelada ainda existe
    const waitMs = 600 - (Date.now() - tFreeze);
    if (waitMs > 0) await sleep(waitMs);
    B.drain();
    await B.waitState((m) => m.t === 'state', 600, 'estado após 600 ms de congelamento');
    assert(
      B.lastState && B.lastState.bombs.some((b) => b.id === bombB.id && b.frozen === true),
      'bomba congelada não explode no fim do pavio normal (450 ms)'
    );
    const sBoomB = await B.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.char === 'neve'), 2500, 'explosão da bola de neve');
    const nf2 = P(sBoomB, NEVE);
    assert(
      !sBoomB.bombs.some((b) => b.id === bombB.id) && nf2.alive === true,
      'bomba congelada explode ao fim do prazo e o Boneco de Neve está a salvo'
    );
    assert(nf2.freezing === false && nf2.abilityCd > 0, 'a recarga do Toque Congelante só começa quando a bomba congelada explode (v1.4.1)');
    // Recém-explodida a bomba, a recarga está de fato contando (avisa em vez de congelar)
    B.drain();
    B.send({ t: 'ability', dir: 1 });
    const cdNeve = await B.waitFor((m) => m.t === 'abilityDenied', 1200, 'abilityDenied recarga Neve pós-explosão');
    assert(cdNeve.code === 'COOLDOWN' && /recarregando/i.test(cdNeve.msg), 'depois da explosão, o Toque Congelante entra em recarga');
    // Depois da recarga (1000 ms no teste) sem bomba por perto, avisa NO_BOMB
    await sleep(1050);
    B.drain();
    B.send({ t: 'ability', dir: 1 });
    const noBomb = await B.waitFor((m) => m.t === 'abilityDenied', 1500, 'abilityDenied sem bomba');
    assert(noBomb.code === 'NO_BOMB' && /bomba/i.test(noBomb.msg), 'Toque Congelante sem bomba por perto avisa');

    // ----- Maga (C, slot 2 em 13,1): Salto Arcano -----
    const MAGA = 'maga1234567';
    C.drain();
    C.send({ t: 'ability', dir: 3 });
    const sBlink = await C.waitState((m) => m.fx && m.fx.some((f) => f.k === 'blink' && f.char === 'maga'), 2000, 'blink da Maga');
    const cBlink = P(sBlink, MAGA);
    assert(cBlink.cx === 10 && cBlink.cy === 1 && cBlink.x === 504 && cBlink.y === 72, 'Salto Arcano teleporta até 3 casas na direção do olhar');
    assert(cBlink.abilityCd > 0, 'teleporte inicia a recarga da Maga');
    const blinkFx = sBlink.fx.find((f) => f.k === 'blink' && f.char === 'maga');
    assert(
      cBlink.tp === 1 && blinkFx && blinkFx.tp === 1 && blinkFx.x === 504 && blinkFx.y === 72 && blinkFx.dir === 3,
      'Salto Arcano avisa o cliente na hora (epoch tp no snapshot e no fx blink com destino)'
    );
    C.drain();
    C.send({ t: 'ability', dir: 3 });
    const cdMaga = await C.waitFor((m) => m.t === 'abilityDenied', 1500, 'abilityDenied recarga Maga');
    assert(cdMaga.code === 'COOLDOWN', 'Maga não teleporta durante a recarga');
    // Vai até (12,1) e teleporta para baixo atravessando a parede fixa (12,2) até (12,3)
    await sleep(70);
    await walkPx(C, [504, 72], [600, 72], { stepMs: 50 });
    const sAt12 = await C.waitState((m) => {
      const p = P(m, MAGA);
      return p && p.cx === 12 && p.cy === 1 && p.x === 600 && p.y === 72 && p.abilityCd === 0;
    }, 2500, 'Maga em (12,1) pronta');
    assert(P(sAt12, MAGA).x === 600 && P(sAt12, MAGA).abilityCd === 0, 'Maga anda por pixel até (12,1) e a recarga termina');
    C.send({ t: 'ability', dir: 2 });
    const sBlink2 = await C.waitState((m) => {
      const p = P(m, MAGA);
      return p && p.cx === 12 && p.cy === 3;
    }, 2000, 'blink através da parede');
    const pBlink2 = P(sBlink2, MAGA);
    assert(
      pBlink2.cx === 12 && pBlink2.cy === 3 && pBlink2.x === 600 && pBlink2.y === 168,
      'Salto Arcano atravessa a parede fixa (12,2) e para na casa livre (12,3)'
    );
    assert(pBlink2.tp === 2, 'novo Salto Arcano incrementa o epoch de teleporte (tp)');

    // ----- Robô 2 (D, slot 3 em 1,11): escudo de 1 explosão e expiração natural -----
    const ROBO2 = 'robo2234567';
    D.drain();
    D.send({ t: 'ability', dir: 4 });
    const sShieldD = await D.waitState((m) => {
      const p = P(m, ROBO2);
      return p && p.shieldLeft > 0;
    }, 2000, 'escudo do Robô 2');
    assert(P(sShieldD, ROBO2).shieldLeft <= 2000 && P(sShieldD, ROBO2).abilityCd > 0, 'Robô 2 ativa o Campo de Força');
    // Sem nenhuma explosão, o escudo expira sozinho (2000 ms no teste) com fx shieldEnd
    const sShieldEnd = await D.waitState((m) => m.fx && m.fx.some((f) => f.k === 'shieldEnd' && f.id === ROBO2), 3500, 'expiração natural do escudo');
    const pdEnd = P(sShieldEnd, ROBO2);
    assert(
      pdEnd.alive === true && pdEnd.shieldLeft === 0 && sShieldEnd.fx.some((f) => f.k === 'shieldEnd' && f.char === 'robo'),
      'escudo sem uso expira com fx shieldEnd e o Robô continua vivo'
    );
    assert(pdEnd.abilityCd === 0, 'a recarga do Robô 2 já terminou quando o escudo expira');
    // Novo escudo: absorve a 1ª explosão e se estilhaça; a 2ª explosão (dentro dos 2 s) derruba o Robô
    D.drain();
    D.send({ t: 'ability', dir: 4 });
    await D.waitState((m) => {
      const p = P(m, ROBO2);
      return p && p.shieldLeft > 0;
    }, 2000, 'segundo escudo do Robô 2');
    const tShield2 = Date.now();
    D.send({ t: 'bomb', req: 401 });
    const sBoomD1 = await D.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.owner === ROBO2), 2500, 'primeira explosão do Robô 2');
    const pd1 = P(sBoomD1, ROBO2);
    assert(
      pd1.alive === true && pd1.shieldLeft === 0 && sBoomD1.fx.some((f) => f.k === 'shieldBreak' && f.id === ROBO2),
      'Campo de Força absorve 1 explosão e se estilhaça'
    );
    D.send({ t: 'bomb', req: 402 });
    const sBoomD2 = await D.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.owner === ROBO2), 2500, 'segunda explosão do Robô 2');
    assert(P(sBoomD2, ROBO2).alive === false, 'a 2ª explosão derruba o Robô mesmo dentro da janela de 2 s do escudo (absorve só 1)');
    assert(Date.now() - tShield2 < 2000, 'a segunda explosão aconteceu antes de o escudo de 2 s expirar');

    for (const cl of [A, B, C, D]) {
      try { cl.send({ t: 'leave' }); } catch (_) { /* ignora */ }
    }
    await sleep(150);
    for (const cl of [A, B, C, D]) cl.close();
    await sleep(200);
  });
}

// [10c] v1.4.2.6: Boneco de Neve empurra bomba congelada travada numa quina
// para o lado livre conforme o encosto lateral (e cadência padrão de 0,75 s).
async function testNeveCornerPush() {
  console.log('\n[10c] Boneco de Neve v1.4.2.6: empurrão desviado numa quina');
  await withTestServer(3994, {
    ARENA_BRICK_CHANCE: '0',
    ARENA_FUSE_MS: '2500',
    ARENA_FREEZE_MS: '3000',
    ARENA_PUSH_MS: '140',
    ARENA_NEVE_CD_MS: '1000',
    ARENA_WALL_START_MS: '60000',
    ARENA_SHRINK_START_MS: '120000',
  }, async ({ url, health }) => {
    assert(health.pushMs === 140, 'servidor de teste da quina usa cadência encurtada (140 ms)');
    const A = await TestClient.connect(url);
    A.send({ t: 'create', name: 'Neve', pid: 'nevequina001', char: 'neve', settings: { timeLimitSec: 180 } });
    const ja = await A.waitFor((m) => m.t === 'joined', 3000, 'joined Neve quina');
    const B = await TestClient.connect(url);
    B.send({ t: 'join', room: ja.code, name: 'Parado', pid: 'parado000001' });
    await B.waitFor((m) => m.t === 'joined', 3000, 'joined parado');
    A.send({ t: 'start' });
    await A.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início teste quina');
    const P = (m, id) => m.players.find((p) => p.id === id);
    const NEVE = 'nevequina001';

    // A nasce no slot 0, casa (1,1) — canto superior esquerdo (paredes em cima
    // e à esquerda; casa (2,1) à direita está livre).
    A.drain();
    A.send({ t: 'bomb', req: 1 });
    const sDrop = await A.waitState((m) => m.fx && m.fx.some((f) => f.k === 'drop' && f.req === 1), 2000, 'bomba na quina');
    const bomb = sDrop.bombs.find((b) => b.owner === NEVE);
    assert(bomb && bomb.x === 1 && bomb.y === 1, 'bomba nasce na casa do canto superior esquerdo (1,1)');
    await walkPx(A, [72, 72], [72, 112], { stepMs: 50 });
    await sleep(40);
    A.drain();
    A.send({ t: 'ability', dir: 1 });
    const sFrozen = await A.waitState((m) => m.fx && m.fx.some((f) => f.k === 'freeze' && f.id === bomb.id), 2000, 'congelar bomba na quina');
    const fz = sFrozen.bombs.find((b) => b.id === bomb.id);
    assert(fz && fz.frozen === true && fz.x === 1 && fz.y === 1, 'bomba da quina congelada em (1,1)');
    // Centralizado embaixo da bomba (x=72 = centro): alvo de cima é parede e não
    // há deslocamento lateral para escolher o lado → não empurra.
    A.move({ x: 72, y: 112, dir: 1 });
    await sleep(20);
    A.drain();
    A.move({ x: 72, y: 112, dir: 1, bump: 1 });
    await sleep(45);
    assert(
      !A.queue.some((m) => m.t === 'state' && m.fx && m.fx.some((f) => f.k === 'push')) &&
        A.lastState.bombs.some((b) => b.id === bomb.id && b.x === 1 && b.y === 1),
      'centralizado embaixo da bomba na quina não empurra (sem lado escolhido)'
    );
    // Mais pra esquerda que pra direita (x=64 < centro 72): empurrar de baixo
    // para cima contra a parede de cima desvia para a direita (2,1).
    await walkPx(A, [72, 112], [64, 112], { stepMs: 50 });
    await sleep(20);
    A.drain();
    A.move({ x: 64, y: 112, dir: 1, bump: 1 });
    const sPush = await A.waitState((m) => m.t === 'state' && m.fx && m.fx.some((f) => f.k === 'push' && f.id === bomb.id), 1500, 'empurrão desviado na quina');
    const pushed = sPush.bombs.find((b) => b.id === bomb.id);
    const fxPush = sPush.fx.find((f) => f.k === 'push' && f.id === bomb.id);
    assert(
      pushed && pushed.x === 2 && pushed.y === 1 && pushed.frozen === true &&
        fxPush && fxPush.x === 1 && fxPush.y === 1 && fxPush.tx === 2 && fxPush.ty === 1,
      'v1.4.2.6: bomba travada na quina sup. esquerda, Neve embaixo e à esquerda do centro → empurra para a direita (1,1 → 2,1)'
    );
    assert(P(sPush, NEVE).y === 112 && P(sPush, NEVE).cy === 2, 'o empurrão desviado não move o Boneco de Neve para a casa da bomba');
    for (const cl of [A, B]) {
      try { cl.send({ t: 'leave' }); } catch (_) { /* ignora */ }
    }
    await sleep(150);
    for (const cl of [A, B]) cl.close();
    await sleep(200);
  });
}

// [10b] v1.4.1: bots com personagem aleatório e troca ao fim da partida
async function testBotRandomCharAndSwap() {
  console.log('\n[10b] Bots v1.4.1: personagem aleatório e troca ao fim da partida');
  await withTestServer(3995, {
    ARENA_BRICK_CHANCE: '0',
    ARENA_FUSE_MS: '150',
    ARENA_BOT_SWAP_CHANCE: '1',
    ARENA_WALL_START_MS: '60000',
    ARENA_SHRINK_START_MS: '120000',
  }, async ({ url, health }) => {
    assert(health.botSwapChance === 1 && health.shieldExplosions === 1, 'healthz informa botSwapChance e shieldExplosions');
    const a = await TestClient.connect(url);
    a.send({ t: 'create', name: 'Host', pid: 'bothost12345', settings: { timeLimitSec: 180 } });
    const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined host bots');
    const CHARS = ['robo', 'neve', 'maga', 'lancador'];

    // Vários bots seguidos no lobby: o personagem é sorteado a cada um (não é sempre robô)
    const seen = [];
    let prevBotId = null;
    for (let i = 0; i < 12; i++) {
      a.send({ t: 'addBot', slot: 1, difficulty: 'medium' });
      const room = await a.waitFor(
        (m) => m.t === 'room' && m.players.length === 2 && m.players.some((p) => p.isBot && p.slot === 1 && p.id !== prevBotId),
        3000,
        'bot aleatório ' + (i + 1)
      );
      const b = room.players.find((p) => p.isBot);
      seen.push(b.char);
      prevBotId = b.id;
      a.send({ t: 'removeBot', id: b.id });
      await a.waitFor((m) => m.t === 'room' && m.players.length === 1, 3000, 'removeBot ' + (i + 1));
    }
    assert(seen.every((c) => CHARS.includes(c)), 'todo bot recebe um personagem válido (robo, neve, maga ou lancador)');
    assert(new Set(seen).size >= 2, 'bots entram com personagem aleatório (não sempre o mesmo)');

    // Bot final entra e joga a partida até o fim (o anfitrião se explode em cada rodada)
    a.send({ t: 'addBot', slot: 1, difficulty: 'medium' });
    const roomBot = await a.waitFor((m) => m.t === 'room' && m.players.some((p) => p.isBot), 3000, 'bot final');
    const bot = roomBot.players.find((p) => p.isBot);
    const charBefore = bot.char;
    a.send({ t: 'start' });
    await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'round 1 bots');
    for (let r = 1; r <= 3; r++) {
      if (r > 1) await a.waitState((m) => m.phase === 'playing' && m.round === r, 8000, 'round ' + r + ' bots');
      a.send({ t: 'bomb' });
      if (r < 3) {
        const end = await a.waitState((m) => m.phase === 'roundEnd', 4000, 'roundEnd ' + r + ' bots');
        const bNow = end.players.find((p) => p.id === bot.id);
        assert(end.winnerId === bot.id && bNow.score === r && bNow.alive === true, 'bot vence a rodada ' + r + ' e o placar sobe');
      } else {
        const matchEnd = await a.waitState((m) => m.phase === 'matchEnd', 4000, 'matchEnd bots');
        const bAfter = matchEnd.players.find((p) => p.id === bot.id);
        assert(matchEnd.championId === bot.id && bAfter.score === 3, 'bot é o campeão da partida');
        assert(CHARS.includes(bAfter.char) && bAfter.char !== charBefore, 'ao fim da partida o bot troca de personagem (chance 1 no teste)');
        assert(
          a.lastRoom && a.lastRoom.phase === 'matchEnd' && a.lastRoom.players.find((p) => p.id === bot.id).char === bAfter.char,
          'a sala também mostra o personagem novo do bot no fim da partida'
        );
        // Revanche mantém o personagem sorteado
        a.drain();
        a.send({ t: 'rematch' });
        const st2 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'revanche bots');
        assert(st2.players.find((p) => p.id === bot.id).char === bAfter.char, 'revanche mantém o personagem novo do bot');
      }
    }
    a.send({ t: 'leave' });
    await sleep(150);
    a.close();
    await sleep(200);
  });
}

// [11] Power-ups temporários (+alcance 10 s, +velocidade 7 s) e +bomba extra sem recarga
async function testTemporaryPowerups() {
  console.log('\n[11] Power-ups temporários e +bomba extra (padrão tem prioridade; extra não recarrega)');
  // v2 (STEP_BASE = 300 ms/casa): cada passo caminha 1 casa (300 ms + 70 ms de
  // pausa). O pavio precisa caber as 7 casas entre a 1ª e a 3ª bomba do bloco 5
  // (~2,7 s) para a padrão ainda estar ativa quando a 2ª extra é plantada.
  const FUSE = 3600;
  const RANGE_MS = 700;
  const SPEED_MS = 500;
  await withTestServer(3996, {
    ARENA_BRICK_CHANCE: '1',
    ARENA_POWERUP_CHANCE: '1',
    ARENA_POWERUP_KINDS: 'f,s,b,b',
    ARENA_FUSE_MS: String(FUSE),
    ARENA_RANGE_MS: String(RANGE_MS),
    ARENA_SPEED_MS: String(SPEED_MS),
    ARENA_WALL_START_MS: '120000',
    ARENA_SHRINK_START_MS: '240000',
  }, async ({ url }) => {
    const AID = 'buffana12345';
    const a = await TestClient.connect(url);
    a.send({ t: 'create', name: 'Ana', pid: AID, char: 'robo', settings: { timeLimitSec: 180 } });
    const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Ana buffs');
    const b = await TestClient.connect(url);
    b.send({ t: 'join', room: ja.code, name: 'Bia', pid: 'buffbia12345', char: 'maga' });
    await b.waitFor((m) => m.t === 'joined', 3000, 'joined Bia buffs');
    a.send({ t: 'start' });
    const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início partida buffs');
    const P = (m) => m.players.find((p) => p.id === AID);
    const p0 = P(s0);
    assert(p0.range === 1 && p0.rangeLeft === 0 && p0.speed === 0 && p0.speedLeft === 0, 'jogador começa com alcance 1 e velocidade 0 (sem buffs)');
    assert(p0.bombs === 1 && p0.extra === 0 && p0.activeDefault === 0, 'jogador começa com 1 bomba padrão e nenhuma extra');
    const BASE_STEP = p0.step;

    const waitClear = (label) => a.waitState((m) => m.bombs.length === 0 && m.flames.length === 0 && m.powerups.length >= 0 && m.now > 0, 9000, label);
    const waitDrop = (req, kind, label) =>
      a.waitState((m) => m.fx && m.fx.some((f) => f.k === 'drop' && f.req === req && f.kind === kind), 2500, label);

    // 1) +alcance: bomba em (2,1) revela 'f' em (3,1)
    await stepToCell(a, [1, 1], [2, 1]);
    a.drain();
    a.send({ t: 'bomb', req: 11 });
    await waitDrop(11, 'default', 'bomba inicial');
    await stepToCell(a, [2, 1], [1, 1]);
    await stepToCell(a, [1, 1], [1, 2]);
    const sF = await a.waitState((m) => m.powerups.some((u) => u.x === 3 && u.y === 1 && u.k === 'f'), 5500, 'power-up +alcance revelado');
    assert(sF.powerups.some((u) => u.x === 3 && u.y === 1 && u.k === 'f'), 'tijolo derrubado revela +alcance');
    await waitClear('fim da explosão 1');
    assert(P(a.lastState).alive === true, 'Ana sobrevive à primeira explosão');
    await stepToCell(a, [1, 2], [1, 1]);
    await stepToCell(a, [1, 1], [2, 1]);
    await stepToCell(a, [2, 1], [3, 1]);
    const sRange = await a.waitState((m) => P(m).range === 2 && P(m).rangeLeft > 0, 2000, 'coleta +alcance');
    const pRange = P(sRange);
    assert(pRange.range === 2 && pRange.rangeLeft > 0 && pRange.rangeLeft <= RANGE_MS, '+alcance sobe o alcance para 2 com prazo temporário (10 s no jogo)');
    assert(!sRange.powerups.some((u) => u.x === 3 && u.y === 1), 'power-up +alcance some ao ser coletado');
    const sRangeBack = await a.waitState((m) => P(m).range === 1 && P(m).rangeLeft === 0, 2500, '+alcance expira');
    assert(P(sRangeBack).range === 1 && P(sRangeBack).rangeLeft === 0, '+alcance volta ao valor base quando o prazo termina');

    // 2) +velocidade: bomba em (3,1) revela 's' em (3,2) e 'b' em (4,1)
    a.drain();
    a.send({ t: 'bomb', req: 12 });
    await waitDrop(12, 'default', 'segunda bomba');
    await stepToCell(a, [3, 1], [2, 1]);
    await stepToCell(a, [2, 1], [1, 1]);
    const sSReveal = await a.waitState((m) => m.powerups.some((u) => u.x === 3 && u.y === 2 && u.k === 's') && m.powerups.some((u) => u.x === 4 && u.y === 1 && u.k === 'b'), 5500, 'power-ups revelados');
    assert(
      sSReveal.powerups.some((u) => u.k === 's' && u.x === 3 && u.y === 2) && sSReveal.powerups.some((u) => u.k === 'b' && u.x === 4 && u.y === 1),
      'bomba revela +velocidade e +bomba em tijolos vizinhos'
    );
    await waitClear('fim da explosão 2');
    await stepToCell(a, [1, 1], [2, 1]);
    await stepToCell(a, [2, 1], [3, 1]);
    await stepToCell(a, [3, 1], [3, 2]);
    const sSpeed = await a.waitState((m) => P(m).speed === 1 && P(m).speedLeft > 0, 2000, 'coleta +velocidade');
    const pSpeed = P(sSpeed);
    assert(pSpeed.speed === 1 && pSpeed.speedLeft > 0 && pSpeed.speedLeft <= SPEED_MS, '+velocidade sobe o nível para 1 com prazo temporário (7 s no jogo)');
    assert(pSpeed.step < BASE_STEP, '+velocidade reduz o tempo por casa do jogador');
    const sSpeedBack = await a.waitState((m) => P(m).speed === 0 && P(m).speedLeft === 0 && P(m).step === BASE_STEP, 2500, '+velocidade expira');
    assert(P(sSpeedBack).speed === 0 && P(sSpeedBack).step === BASE_STEP, '+velocidade volta ao valor base quando o prazo termina');

    // 3) +bomba em (4,1): vira estoque extra (não recarrega)
    await stepToCell(a, [3, 2], [3, 1]);
    await stepToCell(a, [3, 1], [4, 1]);
    const sExtra1 = await a.waitState((m) => P(m).extra === 1 && P(m).bombs === 2, 2000, 'coleta +bomba');
    assert(P(sExtra1).extra === 1 && P(sExtra1).bombs === 2 && P(sExtra1).range === 1 && P(sExtra1).speed === 0, '+bomba adiciona 1 bomba extra ao estoque (sem afetar buffs temporários)');

    // 4) Bomba padrão em (4,1) tem prioridade e revela outro +bomba em (5,1)
    a.drain();
    a.send({ t: 'bomb', req: 13 });
    const sDrop13 = await waitDrop(13, 'default', 'padrão com extra no estoque');
    assert(P(sDrop13).extra === 1 && P(sDrop13).activeDefault === 1 && P(sDrop13).active === 1, 'com a padrão pronta, ela é usada primeiro e a extra fica guardada');
    await stepToCell(a, [4, 1], [3, 1]);
    await stepToCell(a, [3, 1], [2, 1]);
    const sBReveal = await a.waitState((m) => m.powerups.some((u) => u.x === 5 && u.y === 1 && u.k === 'b'), 5500, 'segundo +bomba revelado');
    assert(sBReveal.powerups.some((u) => u.x === 5 && u.y === 1 && u.k === 'b'), 'explosão revela outro +bomba');
    await waitClear('fim da explosão 3');
    const sAfterDefault = a.lastState;
    assert(
      P(sAfterDefault).alive === true && P(sAfterDefault).activeDefault === 0 && P(sAfterDefault).extra === 1 && P(sAfterDefault).bombs === 2,
      'padrão recarrega sozinha e o estoque extra continua igual (não recarrega nem é consumido)'
    );

    // Coleta o segundo +bomba em (5,1): estoque extra vai a 2
    await stepToCell(a, [2, 1], [3, 1]);
    await stepToCell(a, [3, 1], [4, 1]);
    await stepToCell(a, [4, 1], [5, 1]);
    const sExtra2 = await a.waitState((m) => P(m).extra === 2 && P(m).bombs === 3, 2000, 'coleta segundo +bomba');
    assert(P(sExtra2).extra === 2 && P(sExtra2).bombs === 3, 'segundo +bomba acumula no estoque (2 extras, 3 bombas no total)');

    // 5) Planta 1 padrão + 2 extras e tenta a 4ª (recusada); extras não recarregam depois
    //    Bombas em (5,1) [padrão], (3,2) [extra] e (1,2) [extra]; Ana termina segura em (2,1).
    a.drain();
    a.send({ t: 'bomb', req: 14 });
    const sDrop14 = await waitDrop(14, 'default', 'padrão com 2 extras');
    assert(P(sDrop14).extra === 2 && P(sDrop14).activeDefault === 1 && P(sDrop14).active === 1, 'padrão continua tendo prioridade mesmo com 2 extras guardadas');
    await stepToCell(a, [5, 1], [4, 1]);
    await stepToCell(a, [4, 1], [3, 1]);
    await stepToCell(a, [3, 1], [3, 2]);
    a.send({ t: 'bomb', req: 15 });
    const sDrop15 = await waitDrop(15, 'extra', 'primeira extra');
    assert(P(sDrop15).extra === 1 && P(sDrop15).activeDefault === 1 && P(sDrop15).active === 2, 'com a padrão ativa, a próxima bomba consome 1 extra');
    await stepToCell(a, [3, 2], [3, 1]);
    await stepToCell(a, [3, 1], [2, 1]);
    await stepToCell(a, [2, 1], [1, 1]);
    await stepToCell(a, [1, 1], [1, 2]);
    a.send({ t: 'bomb', req: 16 });
    const sDrop16 = await waitDrop(16, 'extra', 'segunda extra');
    assert(P(sDrop16).extra === 0 && P(sDrop16).activeDefault === 1 && P(sDrop16).active === 3, 'segunda extra é consumida mantendo a padrão ativa');
    a.send({ t: 'bomb', req: 17 });
    const denied17 = await a.waitFor((m) => m.t === 'bombDenied' && m.req === 17, 1500, 'bombDenied sem extras');
    assert(denied17.req === 17, 'sem padrão livre e sem extras, a bomba é recusada');
    await stepToCell(a, [1, 2], [1, 1]);
    await stepToCell(a, [1, 1], [2, 1]);
    const sAllDone = await a.waitState((m) => m.bombs.length === 0 && m.flames.length === 0 && m.now > 0, 12000, 'fim das 3 explosões');
    const pDone = P(sAllDone);
    assert(
      pDone.alive === true && pDone.active === 0 && pDone.activeDefault === 0 && pDone.extra === 0 && pDone.bombs === 1,
      'após explodir, as extras não voltam (estoque 0; só a padrão recarregada)'
    );
    await sleep(150);
    a.drain();
    a.send({ t: 'bomb', req: 18 });
    const sDrop18 = await waitDrop(18, 'default', 'padrão de volta');
    assert(P(sDrop18).extra === 0 && P(sDrop18).activeDefault === 1 && P(sDrop18).active === 1, 'padrão recarregada volta a ser usada; nenhuma extra é recriada');

    for (const cl of [a, b]) {
      try { cl.send({ t: 'leave' }); } catch (_) { /* ignora */ }
    }
    await sleep(150);
    for (const cl of [a, b]) cl.close();
    await sleep(200);
  });
}

// [12] v1.5.0: tetos de acúmulo (+velocidade 3, +alcance 4 casas, +bomba 5 extras), NUKE (3 cargas, raio 2)
// e reset completo na rodada seguinte
async function testV15PowerupCapsAndNukeFlow() {
  console.log('\n[12] v1.5.0: tetos de acúmulo, NUKE (3 cargas, raio 2) e reset da rodada');
  const kinds = [
    ...Array(5).fill('n'),   // 0-4: primeiros tijolos revelam NUKE
    'f', 'f', 'f', 'f',      // 5-8: +alcance
    's', 's', 's', 's',      // 9-12: +velocidade
    'b', 'b', 'b', 'b',      // 13-16: +bomba
    ...Array(6).fill('b'),   // 17-22: +bomba (extra após as cargas de NUKE)
    ...Array(17).fill('b'),  // 23-39: preenche a fila
  ];
  await withTestServer(3992, {
    ARENA_BRICK_CHANCE: '1',
    ARENA_POWERUP_CHANCE: '1',
    ARENA_POWERUP_KINDS: kinds.join(','),
    ARENA_FUSE_MS: '1500',
    ARENA_RANGE_MS: '60000',
    ARENA_SPEED_MS: '60000',
    ARENA_WALL_START_MS: '120000',
    ARENA_SHRINK_START_MS: '240000',
  }, async ({ url }) => {
    const ANA = 'v15ana123456';
    const BIA = 'v15bia123456';
    const a = await TestClient.connect(url);
    // v1.6.0 final: cenário longo (4 NUKEs + buffs) usa 3:00 para a arena não
    // fechar durante o teste (o fechamento em si é coberto no bloco [5]).
    a.send({ t: 'create', name: 'Ana', pid: ANA, char: 'robo', settings: { timeLimitSec: 180 } });
    const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Ana v1.5');
    const b = await TestClient.connect(url);
    b.send({ t: 'join', room: ja.code, name: 'Bia', pid: BIA, char: 'maga' });
    await b.waitFor((m) => m.t === 'joined', 3000, 'joined Bia v1.5');
    a.send({ t: 'start' });
    const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início partida v1.5');
    const P = (m, id = ANA) => m.players.find((p) => p.id === id);
    const p0 = P(s0);
    assert(
      p0.range === 1 && p0.speed === 0 && p0.extra === 0 && p0.nuke === 0 && p0.bombs === 1 && p0.activeDefault === 0,
      'v1.5: jogador começa com alcance 1, velocidade 0, sem extras, sem NUKE e com 1 bomba padrão'
    );

    const walkCells = async (...cells) => {
      for (let i = 0; i + 1 < cells.length; i++) {
        await stepToCell(a, cells[i], cells[i + 1], i === 0 ? 70 : 0);
      }
    };
    const dash = async (...cells) => {
      for (let i = 0; i + 1 < cells.length; i++) {
        await stepToCell(a, cells[i], cells[i + 1], 0);
      }
    };
    const waitDrop = (req, kind, label) =>
      a.waitState((m) => m.fx && m.fx.some((f) => f.k === 'drop' && f.req === req && f.kind === kind), 2500, label);
    const waitBoom = (x, y, kind, label) =>
      a.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.kind === kind && f.x === x && f.y === y), 3500, label);
    const waitClear = (label) => a.waitState((m) => m.bombs.length === 0 && m.flames.length === 0 && m.now > 0, 9000, label);

    // 1) Bomba padrão em (2,1) quebra o tijolo (3,1) -> revela 'n' (índice 0)
    await walkCells([1, 1], [2, 1]);
    a.drain();
    a.send({ t: 'bomb', req: 1 });
    await waitDrop(1, 'default', 'bomba inicial');
    await dash([2, 1], [1, 1], [1, 2]);
    await waitBoom(2, 1, 'default', 'explosão 1');
    await waitClear('fim explosão 1');
    a.drain();
    await walkCells([1, 2], [1, 1], [2, 1], [3, 1]);
    const sN1 = await a.waitState(
      (m) => P(m).nuke === 1 && !m.powerups.some((u) => u.x === 3 && u.y === 1),
      2500,
      'coleta 1º NUKE em (3,1)'
    );
    assert(P(sN1).nuke === 1 && !sN1.powerups.some((u) => u.x === 3 && u.y === 1), 'v1.5: tijolo (3,1) revela e Ana coleta a 1ª carga de NUKE');

    // 2) Toque rápido com NUKE armado planta bomba comum ('default') sem consumir o NUKE;
    //    a bomba comum é plantada em (1,1) (cercada só por casas já vazias) para não
    //    queimar os tijolos que o NUKE seguinte vai revelar.
    //    Depois, segurar o botão (msg 'nuke') lança o NUKE em (3,1) (raio 2), consome a carga e quebra 4 tijolos.
    await walkCells([3, 1], [2, 1], [1, 1]);
    a.drain();
    a.send({ t: 'bomb', req: 2 });
    const sdQuick = await waitDrop(2, 'default', 'drop comum com NUKE armado');
    const bQuick = sdQuick.bombs.find((x) => x.x === 1 && x.y === 1);
    assert(
      bQuick && bQuick.kind === 'default' && bQuick.owner === ANA && bQuick.req === 2 && P(sdQuick).nuke === 1 && P(sdQuick).activeDefault === 1,
      'quick-tap com NUKE armado planta bomba comum (default) e mantém a carga de NUKE'
    );
    await dash([1, 1], [2, 1], [3, 1]);
    await waitBoom(1, 1, 'default', 'explosão comum com NUKE armado');
    await waitClear('fim explosão comum com NUKE armado');
    a.drain();
    a.send({ t: 'nuke', x: 3, y: 1, req: 20 });
    const sd2 = await waitDrop(20, 'nuke', 'drop NUKE 1');
    const b2 = sd2.bombs.find((x) => x.x === 3 && x.y === 1);
    assert(
      b2 && b2.kind === 'nuke' && b2.range === 2 && b2.owner === ANA && b2.req === 20 && P(sd2).nuke === 0 && P(sd2).activeDefault === 1,
      'v1.5: segurar botão (msg nuke) planta bomba kind nuke (raio 2), consome 1 carga e ocupa o slot da padrão'
    );
    await dash([3, 1], [2, 1], [1, 1], [1, 2]);
    await waitBoom(3, 1, 'nuke', 'explosão NUKE 1');
    await waitClear('fim explosão NUKE 1');
    a.drain();
    await walkCells([1, 2], [1, 1], [2, 1], [3, 1], [4, 1]);
    const sN2 = await a.waitState(
      (m) => P(m).nuke === 1 && !m.powerups.some((u) => u.x === 4 && u.y === 1),
      2500,
      'coleta NUKE em (4,1)'
    );
    assert(P(sN2).nuke === 1 && !sN2.powerups.some((u) => u.x === 4 && u.y === 1), 'v1.5: 1ª carga coletada após o 1º NUKE (4,1)');
    a.drain();
    await walkCells([4, 1], [5, 1]);
    const sN3 = await a.waitState(
      (m) => P(m).nuke === 2 && !m.powerups.some((u) => u.x === 5 && u.y === 1),
      2500,
      'coleta NUKE em (5,1)'
    );
    assert(P(sN3).nuke === 2 && !sN3.powerups.some((u) => u.x === 5 && u.y === 1), 'v1.5: 2ª carga de NUKE acumulada (5,1)');
    a.drain();
    await walkCells([5, 1], [4, 1], [3, 1], [3, 2]);
    const sN4 = await a.waitState(
      (m) => P(m).nuke === 3 && !m.powerups.some((u) => u.x === 3 && u.y === 2),
      2500,
      'coleta NUKE em (3,2)'
    );
    assert(P(sN4).nuke === 3 && !sN4.powerups.some((u) => u.x === 3 && u.y === 2), 'v1.5: 3ª carga de NUKE acumulada (3,2)');
    a.drain();
    await walkCells([3, 2], [3, 3]);
    const sN5 = await a.waitState(
      (m) => P(m).nuke === 3 && !m.powerups.some((u) => u.x === 3 && u.y === 3),
      2500,
      'coleta 4º NUKE capado em (3,3)'
    );
    assert(P(sN5).nuke === 3 && !sN5.powerups.some((u) => u.x === 3 && u.y === 3), 'v1.5: 4ª carga de NUKE é coletada mas não passa de 3 (teto)');

    // 3) 2º NUKE em (3,3): quebra 4 'f' e 2 's' na ordem (1,3),(2,3),(4,3),(5,3),(3,4),(3,5)
    a.drain();
    a.send({ t: 'nuke', x: 3, y: 3, req: 3 });
    const sd3 = await waitDrop(3, 'nuke', 'drop NUKE 2');
    assert(P(sd3).nuke === 2 && P(sd3).activeDefault === 1, 'v1.5: 2º NUKE gasta mais 1 carga de NUKE (3 -> 2)');
    await dash([3, 3], [3, 2], [3, 1], [4, 1]);
    await waitBoom(3, 3, 'nuke', 'explosão NUKE 2');
    await waitClear('fim explosão NUKE 2');
    a.drain();
    await walkCells([4, 1], [3, 1], [3, 2], [3, 3], [2, 3]);
    const sF1 = await a.waitState(
      (m) => P(m).range === 2 && !m.powerups.some((u) => u.x === 2 && u.y === 3),
      2500,
      'coleta +alcance em (2,3)'
    );
    assert(P(sF1).range === 2, 'v1.5: +alcance sobe 1 -> 2 (2,3)');
    a.drain();
    await walkCells([2, 3], [1, 3]);
    const sF2 = await a.waitState(
      (m) => P(m).range === 3 && !m.powerups.some((u) => u.x === 1 && u.y === 3),
      2500,
      'coleta +alcance em (1,3)'
    );
    assert(P(sF2).range === 3, 'v1.5: +alcance sobe 2 -> 3 (1,3)');
    a.drain();
    await walkCells([1, 3], [2, 3], [3, 3], [4, 3]);
    const sF3 = await a.waitState(
      (m) => P(m).range === 4 && !m.powerups.some((u) => u.x === 4 && u.y === 3),
      2500,
      'coleta +alcance em (4,3)'
    );
    assert(P(sF3).range === 4, 'v1.5: +alcance sobe 3 -> 4 (4,3), máximo de 4 casas');
    a.drain();
    await walkCells([4, 3], [5, 3]);
    const sF4 = await a.waitState(
      (m) => P(m).range === 4 && !m.powerups.some((u) => u.x === 5 && u.y === 3),
      2500,
      'coleta 4º +alcance capado em (5,3)'
    );
    assert(P(sF4).range === 4 && !sF4.powerups.some((u) => u.x === 5 && u.y === 3), 'v1.5: 4º acúmulo de +alcance é coletado mas não passa de 4 casas');
    a.drain();
    await walkCells([5, 3], [4, 3], [3, 3], [3, 4]);
    const sS1 = await a.waitState(
      (m) => P(m).speed === 1 && !m.powerups.some((u) => u.x === 3 && u.y === 4),
      2500,
      'coleta +velocidade em (3,4)'
    );
    assert(P(sS1).speed === 1, 'v1.5: +velocidade sobe 0 -> 1 (3,4)');
    a.drain();
    await walkCells([3, 4], [3, 5]);
    const sS2 = await a.waitState(
      (m) => P(m).speed === 2 && !m.powerups.some((u) => u.x === 3 && u.y === 5),
      2500,
      'coleta +velocidade em (3,5)'
    );
    assert(P(sS2).speed === 2, 'v1.5: +velocidade sobe 1 -> 2 (3,5)');

    // 4) 3º NUKE em (3,5): com o +alcance ativo (range 4) o raio cresce para
    // 2 + 0,25·3 = 2,75 casas; quebra os tijolos no círculo, revelando
    // +velocidade (1,4)/(5,4) e vários +bomba.
    a.drain();
    a.send({ t: 'nuke', x: 3, y: 5, req: 4 });
    const sd4 = await waitDrop(4, 'nuke', 'drop NUKE 3');
    const bNuke3 = sd4.bombs.find((b) => b.kind === 'nuke' && b.x === 3 && b.y === 5);
    assert(
      P(sd4).nuke === 1 && P(sd4).activeDefault === 1 && bNuke3 && bNuke3.range === 2.75,
      'v2: 3º NUKE gasta 1 carga (2 -> 1) e, com range 4, é lançado com raio 2,75 (2 + 0,25·3)'
    );
    await dash([3, 5], [3, 4], [3, 3], [3, 2], [3, 1]);
    await waitBoom(3, 5, 'nuke', 'explosão NUKE 3');
    await waitClear('fim explosão NUKE 3');
    a.drain();
    await walkCells([3, 1], [3, 2], [3, 3], [2, 3], [1, 3], [1, 4]);
    const sS3 = await a.waitState(
      (m) => P(m).speed === 3 && !m.powerups.some((u) => u.x === 1 && u.y === 4),
      3000,
      'coleta +velocidade em (1,4)'
    );
    assert(P(sS3).speed === 3, 'v1.5: +velocidade sobe 2 -> 3 (1,4), máximo de 3 níveis');
    a.drain();
    await walkCells([1, 4], [1, 3], [2, 3], [3, 3], [4, 3], [5, 3], [5, 4]);
    const sS4 = await a.waitState(
      (m) => P(m).speed === 3 && !m.powerups.some((u) => u.x === 5 && u.y === 4),
      3000,
      'coleta 4º +velocidade capado em (5,4)'
    );
    assert(P(sS4).speed === 3 && !sS4.powerups.some((u) => u.x === 5 && u.y === 4), 'v1.5: 4º acúmulo de +velocidade é coletado mas não passa de 3');
    a.drain();
    await walkCells([5, 4], [5, 5], [4, 5], [3, 5], [2, 5], [1, 5], [1, 6]);
    const sB1 = await a.waitState(
      (m) => P(m).extra === 5 && P(m).bombs === 6 && !m.powerups.some((u) => u.x === 1 && u.y === 6),
      4000,
      'coleta +bombas até (1,6)'
    );
    assert(P(sB1).extra === 5 && P(sB1).bombs === 6, 'v1.5: 5 +bombas no caminho (5,5),(4,5),(2,5),(1,5),(1,6) acumulam 5 extras (6 bombas)');
    a.drain();
    await walkCells([1, 6], [1, 5], [2, 5], [3, 5], [3, 6]);
    const sB6 = await a.waitState(
      (m) => P(m).extra === 5 && P(m).bombs === 6 && !m.powerups.some((u) => u.x === 3 && u.y === 6),
      3000,
      'coleta 6º +bomba capado em (3,6)'
    );
    assert(
      P(sB6).extra === 5 && P(sB6).bombs === 6 && !sB6.powerups.some((u) => u.x === 3 && u.y === 6),
      'v1.5: 6º +bomba é coletado mas o estoque extra continua limitado a 5 (comportamento antigo, não 3)'
    );

    // 5) 4º NUKE em (3,7): última carga; com +alcance (range 4) o raio também
    // é 2,75. Ana foge para (3,3), fora do círculo (dy = -4 > 2,75).
    a.drain();
    a.send({ t: 'nuke', x: 3, y: 7, req: 5 });
    const sd5 = await waitDrop(5, 'nuke', 'drop NUKE 4');
    const bNuke4 = sd5.bombs.find((b) => b.kind === 'nuke' && b.x === 3 && b.y === 7);
    assert(
      P(sd5).nuke === 0 && P(sd5).activeDefault === 1 && bNuke4 && bNuke4.range === 2.75,
      'v2: 4º NUKE zera as cargas de NUKE (1 -> 0) e mantém o raio 2,75 com range 4'
    );
    await dash([3, 6], [3, 5], [3, 4], [3, 3]);
    const sBoom4 = await waitBoom(3, 7, 'nuke', 'explosão NUKE 4');
    await waitClear('fim explosão NUKE 4');
    assert(
      P(sBoom4).alive === true && P(sBoom4).nuke === 0 && P(sBoom4).extra === 5,
      'v2: Ana escapa do 4º NUKE em (3,3) (fora do raio 2,75), com 0 cargas e 5 extras guardados'
    );

    // 6) Reset por rodada: bomba padrão em (3,3) mata Ana (alcance 4 ainda ativo); Bia vence e a rodada 2 zera tudo
    a.drain();
    a.send({ t: 'bomb', req: 6 });
    const sd6 = await waitDrop(6, 'default', 'bomba padrão após as cargas de NUKE');
    assert(P(sd6).nuke === 0 && P(sd6).activeDefault === 1 && P(sd6).range === 4, 'v1.5: sem NUKE, o botão volta a plantar a bomba padrão (com o alcance 4 ainda ativo)');
    const sEnd = await a.waitState((m) => m.phase === 'roundEnd' && m.winnerId === BIA, 5000, 'fim da rodada com Bia viva');
    assert(P(sEnd).alive === false && P(sEnd, BIA).alive === true, 'v1.5: Ana morre na própria bomba padrão e Bia vence a rodada');
    const s2 = await a.waitState((m) => m.phase === 'playing' && m.round === 2, 10000, 'rodada 2');
    const p2 = P(s2);
    assert(
      p2.alive === true && p2.cx === 1 && p2.cy === 1 && p2.nuke === 0 && p2.extra === 0 && p2.bombs === 1 &&
        p2.range === 1 && p2.rangeLeft === 0 && p2.speed === 0 && p2.speedLeft === 0 && p2.activeDefault === 0 && p2.active === 0,
      'v1.5: rodada 2 reseta Ana no spawn (1,1) sem NUKE, sem extras, alcance 1, velocidade 0 e bomba padrão livre'
    );
    const pBia2 = P(s2, BIA);
    assert(pBia2.alive === true && pBia2.nuke === 0 && pBia2.extra === 0 && pBia2.bombs === 1, 'v1.5: rodada 2 também zera o NUKE de Bia');

    for (const cl of [a, b]) {
      try { cl.send({ t: 'leave' }); } catch (_) { /* ignora */ }
    }
    await sleep(150);
    for (const cl of [a, b]) cl.close();
    await sleep(200);
  });
}

// [13] v1.5.0: validação do lançamento de NUKE no servidor (carga, alvo, distância, slot ocupado e círculo de raio 2)
async function testV15NukeThrowValidation() {
  console.log('\n[13] v1.5.0: validação do lançamento de NUKE (cargas, alvo, distância, slot e círculo de raio 2)');
  await withTestServer(3993, {
    ARENA_BRICK_CHANCE: '1',
    ARENA_POWERUP_CHANCE: '1',
    ARENA_POWERUP_KINDS: 'n,n,n,n,n,s,s,s,s,b,b,b,b,n,n,b,b',
    ARENA_FUSE_MS: '1500',
    ARENA_RANGE_MS: '60000',
    ARENA_SPEED_MS: '60000',
    ARENA_WALL_START_MS: '120000',
    ARENA_SHRINK_START_MS: '240000',
  }, async ({ url }) => {
    const ANA = 'v15nukeana12';
    const BIA = 'v15nukebia12';
    const a = await TestClient.connect(url);
    a.send({ t: 'create', name: 'Ana', pid: ANA, char: 'robo', settings: { timeLimitSec: 180 } });
    const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Ana nuke');
    const b = await TestClient.connect(url);
    b.send({ t: 'join', room: ja.code, name: 'Bia', pid: BIA, char: 'maga' });
    await b.waitFor((m) => m.t === 'joined', 3000, 'joined Bia nuke');
    a.send({ t: 'start' });
    const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início partida nuke');
    const P = (m, id = ANA) => m.players.find((p) => p.id === id);
    assert(P(s0).nuke === 0 && P(s0).bombs === 1 && P(s0).extra === 0, 'v1.5: Ana começa sem NUKE e sem extras');

    const walkCells = async (...cells) => {
      for (let i = 0; i + 1 < cells.length; i++) {
        await stepToCell(a, cells[i], cells[i + 1], i === 0 ? 70 : 0);
      }
    };
    const dash = async (...cells) => {
      for (let i = 0; i + 1 < cells.length; i++) {
        await stepToCell(a, cells[i], cells[i + 1], 0);
      }
    };
    const waitDrop = (req, kind, label) =>
      a.waitState((m) => m.fx && m.fx.some((f) => f.k === 'drop' && f.req === req && f.kind === kind), 2500, label);
    const waitBoom = (x, y, kind, label) =>
      a.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.kind === kind && f.x === x && f.y === y), 3500, label);
    const waitClear = (label) => a.waitState((m) => m.bombs.length === 0 && m.flames.length === 0 && m.now > 0, 9000, label);

    // Setup: 3 cargas de NUKE — tijolo (3,1) revela a 1ª; NUKE em (3,1) revela (4,1),(5,1),(3,2),(3,3)
    await walkCells([1, 1], [2, 1]);
    a.drain();
    a.send({ t: 'bomb', req: 1 });
    await waitDrop(1, 'default', 'bomba inicial nuke');
    await dash([2, 1], [1, 1], [1, 2]);
    await waitBoom(2, 1, 'default', 'explosão 1 nuke');
    await waitClear('fim explosão 1 nuke');
    a.drain();
    await walkCells([1, 2], [1, 1], [2, 1], [3, 1]);
    const sN1 = await a.waitState(
      (m) => P(m).nuke === 1 && !m.powerups.some((u) => u.x === 3 && u.y === 1),
      2500,
      'coleta 1º NUKE'
    );
    assert(P(sN1).nuke === 1, 'v1.5: Ana coleta a 1ª carga de NUKE em (3,1)');

    a.drain();
    a.send({ t: 'nuke', x: 3, y: 1, req: 2 });
    const sd2 = await waitDrop(2, 'nuke', 'drop NUKE setup');
    assert(P(sd2).nuke === 0 && P(sd2).activeDefault === 1, 'v1.5: 1º NUKE é lançado pela casa (3,1)');
    await dash([3, 1], [2, 1], [1, 1], [1, 2]);
    await waitBoom(3, 1, 'nuke', 'explosão NUKE setup');
    await waitClear('fim explosão NUKE setup');

    a.drain();
    await walkCells([1, 2], [1, 1], [2, 1], [3, 1], [4, 1]);
    const sN2 = await a.waitState(
      (m) => P(m).nuke === 1 && !m.powerups.some((u) => u.x === 4 && u.y === 1),
      2500,
      'coleta NUKE em (4,1)'
    );
    assert(P(sN2).nuke === 1, 'v1.5: 2ª carga de NUKE coletada em (4,1)');
    a.drain();
    await walkCells([4, 1], [5, 1]);
    const sN3 = await a.waitState(
      (m) => P(m).nuke === 2 && !m.powerups.some((u) => u.x === 5 && u.y === 1),
      2500,
      'coleta NUKE em (5,1)'
    );
    assert(P(sN3).nuke === 2, 'v1.5: 3ª carga de NUKE coletada em (5,1)');
    a.drain();
    await walkCells([5, 1], [4, 1], [3, 1], [3, 2]);
    const sN4 = await a.waitState(
      (m) => P(m).nuke === 3 && !m.powerups.some((u) => u.x === 3 && u.y === 2),
      2500,
      'coleta NUKE em (3,2)'
    );
    assert(P(sN4).nuke === 3 && P(sN4).activeDefault === 0 && P(sN4).extra === 0, 'v1.5: Ana acumula 3 cargas de NUKE em (3,2), sem gastar nem ter extras');

    // Recusas: Bia sem carga, e Ana com alvo fora do mapa, parede, longe (>6) ou coordenada não inteira
    b.drain();
    b.send({ t: 'nuke', x: 12, y: 11, req: 101 });
    const d101 = await b.waitFor((m) => m.t === 'bombDenied' && m.req === 101, 1500, 'bombDenied NUKE sem carga (Bia)');
    assert(d101.req === 101, 'v1.5: Bia sem NUKE é recusada ao tentar lançar em (12,11)');
    const deny = async (req, msg, label) => {
      a.drain();
      a.send(msg);
      const dm = await a.waitFor((m) => m.t === 'bombDenied' && m.req === req, 1500, label);
      assert(dm.req === req, label);
      return dm;
    };
    await deny(102, { t: 'nuke', x: 20, y: 1, req: 102 }, 'v1.5: alvo fora do mapa (20,1) é recusado');
    await deny(103, { t: 'nuke', x: 2, y: 2, req: 103 }, 'v1.5: alvo em parede fixa (2,2) é recusado');
    await deny(104, { t: 'nuke', x: 1, y: 11, req: 104 }, 'v1.5: alvo longe (>6 casas: (1,11)) é recusado');
    await deny(105, { t: 'nuke', x: 3.5, y: 2, req: 105 }, 'v1.5: alvo com coordenada não inteira (3.5,2) é recusado');
    assert(P(a.lastState).nuke === 3 && a.lastState.bombs.length === 0, 'v1.5: recusas não gastam NUKE nem plantam bomba');

    // Lançamento válido a 3 casas: (3,2) -> (5,1)
    a.drain();
    a.send({ t: 'nuke', x: 5, y: 1, req: 110 });
    const sDrop = await a.waitState(
      (m) => m.fx && m.fx.some((f) => f.k === 'drop' && f.req === 110 && f.kind === 'nuke' && f.x === 5 && f.y === 1),
      2500,
      'drop NUKE válido em (5,1)'
    );
    const drop110 = sDrop.fx.find((f) => f.k === 'drop' && f.req === 110);
    const bDrop = sDrop.bombs.find((bb) => bb.x === 5 && bb.y === 1);
    assert(
      drop110 && drop110.kind === 'nuke' && drop110.x === 5 && drop110.y === 1 && drop110.char === 'robo',
      'v1.5: fx drop do NUKE válido traz kind nuke, alvo (5,1) e personagem'
    );
    assert(
      bDrop && bDrop.kind === 'nuke' && bDrop.range === 2 && bDrop.owner === ANA && bDrop.req === 110,
      'v1.5: bomba lançada em (5,1) tem kind nuke, range 2, dono Ana e req 110'
    );
    assert(P(sDrop).nuke === 2 && P(sDrop).activeDefault === 1 && P(sDrop).active === 1, 'v1.5: lançamento válido consome 1 carga (3 -> 2) e ocupa o slot padrão');

    // Slot ocupado: com o NUKE em campo, outro lançamento para (4,1) é recusado
    a.send({ t: 'nuke', x: 4, y: 1, req: 111 });
    const d111 = await a.waitFor((m) => m.t === 'bombDenied' && m.req === 111, 1500, 'bombDenied slot ocupado');
    assert(d111.req === 111 && P(a.lastState).nuke === 2 && a.lastState.bombs.length === 1, 'v1.5: com o NUKE em campo, outro lançamento é recusado sem gastar carga');

    // Explosão: Ana fica em (3,2), fora do círculo de raio 2 centrado em (5,1) (dx=-2, dy=1 -> 5 > 4)
    const sBoom = await a.waitState(
      (m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.kind === 'nuke' && f.x === 5 && f.y === 1 && f.range === 2),
      3500,
      'boom NUKE válido em (5,1)'
    );
    const gotFlames = sBoom.flames.map((f) => f.x + ',' + f.y).sort();
    const expFlames = ['3,1', '4,1', '5,1', '6,1', '7,1', '5,2', '5,3'].sort();
    assert(JSON.stringify(gotFlames) === JSON.stringify(expFlames), 'v1.5: explosão do NUKE cobre 7 casas do círculo (paredes fixas e OOB ficam de fora)');
    assert(sBoom.map.length === 15 * 13, 'v1.5: mapa do snapshot tem 15×13 casas');
    const at = (x, y) => sBoom.map[y * 15 + x];
    assert(at(6, 1) === '0' && at(7, 1) === '0' && at(5, 2) === '0' && at(5, 3) === '0', 'v1.5: NUKE em (5,1) destrói os 4 tijolos do círculo: (6,1), (7,1), (5,2) e (5,3)');
    assert(at(8, 1) === '2', 'v1.5: tijolo (8,1) fora do círculo de raio 2 continua de pé');
    assert(at(4, 0) === '1' && at(4, 2) === '1' && at(6, 2) === '1', 'v1.5: paredes fixas dentro do círculo do NUKE ((4,0), (4,2), (6,2)) continuam de pé');
    assert(at(4, 1) === '0', 'v1.5: casa (4,1) do círculo (já sem tijolo) segue vazia');
    const pBoom = P(sBoom);
    assert(
      pBoom.nuke === 2 && pBoom.activeDefault === 0 && pBoom.active === 0 && pBoom.alive === true && pBoom.extra === 0 && sBoom.bombs.length === 0,
      'v1.5: após o NUKE explodir, a bomba padrão recarrega (slot livre), Ana continua viva e com 2 cargas'
    );

    for (const cl of [a, b]) {
      try { cl.send({ t: 'leave' }); } catch (_) { /* ignora */ }
    }
    await sleep(150);
    for (const cl of [a, b]) cl.close();
    await sleep(200);
  });
}

// [14] v1.5.3: anfitrião remove humano no lobby, Maga com recarga de 8 s e
// NUKE com raio ampliado por +alcance (2 + 0,5 por carga) no servidor.
async function testV153LobbyRemoveMagaNukeRange() {
  console.log('\n[14] v1.5.3: remover humano no lobby, Maga 8 s e raio do NUKE com +alcance');
  const kinds = ['f', 'n', 'n', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b', 'b'];
  await withTestServer(3994, {
    ARENA_BRICK_CHANCE: '1',
    ARENA_POWERUP_CHANCE: '1',
    ARENA_POWERUP_KINDS: kinds.join(','),
    ARENA_FUSE_MS: '1500',
    ARENA_RANGE_MS: '60000',
    ARENA_SPEED_MS: '60000',
    ARENA_WALL_START_MS: '120000',
    ARENA_SHRINK_START_MS: '240000',
  }, async ({ url }) => {
    const HOST = 'v153host123';
    const GUEST = 'v153guest12';
    const THIRD = 'v153third12';
    const a = await TestClient.connect(url);
    a.send({ t: 'create', name: 'Ana', pid: HOST, char: 'robo', settings: { timeLimitSec: 180 } });
    const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Ana v1.5.3');
    const b = await TestClient.connect(url);
    b.send({ t: 'join', room: ja.code, name: 'Bia', pid: GUEST, char: 'maga' });
    await b.waitFor((m) => m.t === 'joined', 3000, 'joined Bia v1.5.3');
    const c = await TestClient.connect(url);
    c.send({ t: 'join', room: ja.code, name: 'Caio', pid: THIRD, char: 'robo' });
    const jc = await c.waitFor((m) => m.t === 'joined', 3000, 'joined Caio v1.5.3');
    assert(jc.players.length === 3 && jc.you.host === false && jc.hostId === HOST, 'v1.5.3: sala com 3 humanos começa com Ana anfitriã');

    // Não-anfitrião não remove ninguém; anfitrião não remove a si mesmo
    b.drain();
    b.send({ t: 'removePlayer', id: THIRD });
    a.drain();
    a.send({ t: 'removePlayer', id: HOST });
    await sleep(220);
    assert(
      a.lastRoom.players.length === 3 && a.lastRoom.players.some((p) => p.id === THIRD) && !c.closed && !c.queue.some((m) => m.t === 'kicked'),
      'v1.5.3: não-anfitrião não remove humano e o anfitrião não consegue remover a si mesmo'
    );

    // Anfitrião remove Caio (humano): Caio recebe kicked e a vaga some para os demais
    a.drain();
    c.drain();
    a.send({ t: 'removePlayer', id: THIRD });
    const kicked = await c.waitFor((m) => m.t === 'kicked' && m.code === 'REMOVED', 3000, 'kicked REMOVED de Caio');
    const room2 = await a.waitFor(
      (m) => m.t === 'room' && m.players.length === 2 && !m.players.some((p) => p.id === THIRD),
      3000,
      'sala sem Caio'
    );
    const bRoom = await b.waitFor(
      (m) => m.t === 'room' && m.players.length === 2 && !m.players.some((p) => p.id === THIRD),
      3000,
      'Bia vê sala sem Caio'
    );
    assert(
      kicked.msg && /removido/i.test(kicked.msg) && room2.players.length === 2 && bRoom.players.length === 2 &&
        room2.players.some((p) => p.id === HOST) && room2.players.some((p) => p.id === GUEST),
      'v1.5.3: anfitrião remove jogador humano no lobby; removido recebe kicked e a sala fica com os demais'
    );
    await sleep(220);
    assert(c.closed === true, 'v1.5.3: conexão do jogador removido é encerrada pelo servidor');

    // Inicia a partida: remoção fora do lobby é ignorada
    a.send({ t: 'start' });
    const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início partida v1.5.3');
    const P = (m, id) => m.players.find((p) => p.id === id);
    assert(P(s0, HOST).alive && P(s0, GUEST).alive, 'v1.5.3: partida começa com os 2 humanos restantes');
    a.drain();
    b.drain();
    a.send({ t: 'removePlayer', id: GUEST });
    await sleep(200);
    assert(
      a.lastRoom.players.length === 2 && b.lastRoom.players.length === 2 && !b.closed && !b.queue.some((m) => m.t === 'kicked'),
      'v1.5.3: removePlayer é ignorado fora da fase lobby'
    );

    // Maga (Bia) com recarga padrão de 8 s
    b.drain();
    b.send({ t: 'ability', dir: 3 });
    const sBlink = await b.waitState((m) => m.fx && m.fx.some((f) => f.k === 'blink' && f.id === GUEST), 2000, 'blink da Maga 8 s');
    const bia = P(sBlink, GUEST);
    assert(
      bia.abilityCd > 7000 && bia.abilityCd <= 8000,
      `v1.5.3: Salto Arcano da Maga entra em recarga padrão de 8 s (abilityCd=${bia.abilityCd})`
    );

    // ANA (Robô, spawn 1,1): coleta +alcance e NUKE e lança com o buff ativo
    const walkCells = async (...cells) => {
      for (let i = 0; i + 1 < cells.length; i++) {
        await stepToCell(a, cells[i], cells[i + 1], i === 0 ? 70 : 0);
      }
    };
    const dash = async (...cells) => {
      for (let i = 0; i + 1 < cells.length; i++) {
        await stepToCell(a, cells[i], cells[i + 1], 0);
      }
    };
    const waitDrop = (req, kind, label) =>
      a.waitState((m) => m.fx && m.fx.some((f) => f.k === 'drop' && f.req === req && f.kind === kind), 2500, label);
    const waitBoom = (x, y, kind, label) =>
      a.waitState((m) => m.fx && m.fx.some((f) => f.k === 'boom' && f.kind === kind && f.x === x && f.y === y), 3500, label);
    const waitClear = (label) => a.waitState((m) => m.bombs.length === 0 && m.flames.length === 0 && m.now > 0, 9000, label);

    // 1) bomba padrão em (2,1) quebra o tijolo (3,1) -> revela 'f' (+alcance)
    await walkCells([1, 1], [2, 1]);
    a.drain();
    a.send({ t: 'bomb', req: 1 });
    await waitDrop(1, 'default', 'bomba 1 v1.5.3');
    await dash([2, 1], [1, 1], [1, 2]);
    await waitBoom(2, 1, 'default', 'explosão 1 v1.5.3');
    await waitClear('fim explosão 1 v1.5.3');
    a.drain();
    await walkCells([1, 2], [1, 1], [2, 1], [3, 1]);
    const sF = await a.waitState((m) => P(m, HOST).range === 2 && !m.powerups.some((u) => u.x === 3 && u.y === 1), 2500, 'coleta +alcance (3,1)');
    assert(P(sF, HOST).range === 2 && P(sF, HOST).nuke === 0, 'v1.5.3: Ana coleta +alcance em (3,1) e fica com alcance 2');

    // 2) bomba padrão em (3,1) com alcance 2 quebra (3,2) e (4,1) -> revela 2 NUKEs
    a.drain();
    a.send({ t: 'bomb', req: 2 });
    await waitDrop(2, 'default', 'bomba 2 v1.5.3');
    await dash([3, 1], [2, 1], [1, 1], [1, 2]);
    await waitBoom(3, 1, 'default', 'explosão 2 v1.5.3');
    await waitClear('fim explosão 2 v1.5.3');
    a.drain();
    await walkCells([1, 2], [1, 1], [2, 1], [3, 1], [4, 1]);
    const sN = await a.waitState((m) => P(m, HOST).nuke === 1 && !m.powerups.some((u) => u.x === 4 && u.y === 1), 2500, 'coleta NUKE (4,1)');
    assert(P(sN, HOST).nuke === 1 && P(sN, HOST).range === 2, 'v1.5.3: Ana coleta 1 carga de NUKE em (4,1) com +alcance ativo (range 2)');

    // 3) volta para (3,1) e lança o NUKE em (4,1): raio 2 + 0,25*1 = 2,25
    await walkCells([4, 1], [3, 1]);
    a.drain();
    a.send({ t: 'nuke', x: 4, y: 1, req: 3 });
    const sDrop = await waitDrop(3, 'nuke', 'drop NUKE 2,25');
    const bNuke = sDrop.bombs.find((bb) => bb.kind === 'nuke' && bb.x === 4 && bb.y === 1);
    assert(bNuke && bNuke.range === 2.25, `v2: NUKE lançado com +alcance (range 2) tem raio 2,25 (obtido ${bNuke && bNuke.range})`);
    await dash([3, 1], [2, 1], [1, 1]);
    const sBoom = await waitBoom(4, 1, 'nuke', 'explosão NUKE raio 2,25');
    const boomFx = sBoom.fx.find((f) => f.k === 'boom' && f.kind === 'nuke' && f.x === 4 && f.y === 1);
    const flames = sBoom.flames.map((f) => f.x + ',' + f.y);
    assert(
      boomFx.range === 2.25 && flames.includes('3,3') && flames.includes('5,3') && flames.includes('4,3'),
      'v2: explosão do NUKE com +alcance cobre o círculo de raio 2,25 (inclui (3,3) e (5,3), além do raio 2)'
    );
    const at = (x, y) => sBoom.map[y * 15 + x];
    assert(
      at(3, 3) === '0' && at(5, 3) === '0' && at(4, 3) === '0' && at(3, 2) === '0',
      'v2: tijolos (3,3), (4,3), (5,3) e (3,2) são destruídos pelo NUKE de raio 2,25'
    );
    const aliveAna = P(sBoom, HOST);
    assert(aliveAna && aliveAna.alive === true && aliveAna.nuke === 0 && aliveAna.activeDefault === 0, 'v1.5.3: Ana escapa do próprio NUKE e a carga é consumida');

    // (a Bia está viva; encerra a sala no fim)
    for (const cl of [a, b]) {
      try { cl.send({ t: 'leave' }); } catch (_) { /* ignora */ }
    }
    await sleep(120);
    for (const cl of [a, b]) cl.close();
    await sleep(200);
  });
}

// v2: testes in-process do servidor (require('../server.js') não abre porta nem
// agenda timers). Cobrem o NUKE fracionário (centro em px, raio 2,00–2,75),
// validação do alvo, snapshot ex/ey, explosão com tijolos/parede/cadeia,
// dangerMap fracionário e o anel do fechamento da arena.
async function testV2NukeFractional() {
  console.log('\n[15] v2: NUKE fracionário 2,00–2,75 (centro em px), snapshot ex/ey, perigo fracionário e anel da arena');
  const S = require('../server.js');
  const T = S.TILE;
  const cellSet = (cells) => new Set(cells.map(([x, y]) => x + ',' + y));
  const eqSets = (a, b) => a.size === b.size && [...a].every((k) => b.has(k));
  const openMap = () => Array.from({ length: S.ROWS }, (_, y) =>
    Array.from({ length: S.COLS }, (_, x) =>
      x === 0 || y === 0 || x === S.COLS - 1 || y === S.ROWS - 1 ? S.T_WALL : S.T_EMPTY));
  const count = (ex, ey, r) => S.nukeBlastCellsAt(ex, ey, r).length;

  // Cobertura medida do centro exato (px) até o centro de cada casa.
  assert(
    S.NUKE_RADIUS_STEP === 0.25 && S.NUKE_RADIUS_MAX === 2.75 && S.NUKE_HOLD_MS === 450 && S.NUKE_RADIUS === 2,
    'v2: constantes do NUKE (raio base 2, passo 0,25, teto 2,75, carga 0,45 s)'
  );
  assert(
    count(7.5 * T, 6.5 * T, 2) === 13 && count(8.5 * T, 6.5 * T, 2) === 13 &&
      count(7.5 * T, 6.5 * T, 2.25) === 21 && count(7.5 * T, 6.5 * T, 2.5) === 21 && count(7.5 * T, 6.5 * T, 2.75) === 21,
    'v2: NUKE centralizado no meio da casa cobre 13 casas no raio 2 e 21 nos raios 2,25/2,5/2,75'
  );
  assert(
    count(7 * T, 6 * T, 2) === 12 && count(7 * T, 6 * T, 2.25) === 16 && count(7 * T, 6 * T, 2.75) === 24,
    'v2: centro na quina exata da casa cobre 12 casas no raio 2, 16 no raio 2,25 e 24 no raio 2,75 (contra 21 centralizado)'
  );
  assert(
    count(7 * T, 6 * T + 0.25 * T, 2) === 14 && count(7 * T, 6 * T + 0.25 * T, 2.75) === 24,
    'v2: centro fracionário na borda (0; 0,25) cobre 14 casas no raio 2 e 24 no raio 2,75 (formato medido em px, não em casas)'
  );
  const mWall = openMap();
  mWall[6][8] = S.T_WALL;
  mWall[6][6] = S.T_BRICK;
  const cw = S.nukeBlastCellsAt(7.5 * T, 6.5 * T, 2, mWall);
  assert(
    cw.length === 12 && !cw.some(([x, y]) => x === 8 && y === 6) && cw.some(([x, y]) => x === 6 && y === 6),
    'v2: nukeBlastCellsAt exclui parede fixa (T_WALL) do círculo e mantém o tijolo (T_BRICK), que será destruído'
  );
  const edge = S.nukeBlastCellsAt(0.5 * T, 0.5 * T, 2.75, openMap());
  assert(
    edge.length > 0 && edge.every(([x, y]) => x >= 0 && y >= 0 && x < S.COLS && y < S.ROWS) &&
      S.nukeBlastCellsAt(7.5 * T, 6.5 * T, 2, openMap()).length === 13,
    'v2: nukeBlastCellsAt nunca sai dos limites do mapa e mantém 13 casas no raio 2 centralizado em mapa aberto'
  );
  const rr = (r) => S.nukeRadiusFor({ range: r });
  assert(
    rr(1) === 2 && rr(2) === 2.25 && rr(3) === 2.5 && rr(4) === 2.75 && rr(5) === 2.75 && rr(0) === 2 &&
      rr(undefined) === 2 && S.nukeRadiusFor(undefined) === 2 && S.nukeRadiusFor(null) === 2,
    'v2: nukeRadiusFor = 2 + 0,25 por carga de +alcance, com teto 2,75 (range 4+) e base 2'
  );
  const cd = S.bombCenter({ x: 8, y: 6 });
  const cn = S.bombCenter({ x: 8, y: 6, kind: 'nuke', ex: 8 * T + 17.3, ey: 6 * T + 30 });
  const cm = S.bombCenter({ x: 8, y: 6, kind: 'default', ex: 3 * T + 5, ey: 4 * T + 7 });
  assert(
    cd.ex === 8.5 * T && cd.ey === 6.5 * T && cn.ex === 8 * T + 17.3 && cn.ey === 6 * T + 30 &&
      cm.ex === 8.5 * T && cm.ey === 6.5 * T &&
      S.bombCenter({ x: 8, y: 6, kind: 'nuke', ex: NaN, ey: null }).ex === 8.5 * T,
    'v2: bombCenter usa ex/ey só para o NUKE (kind nuke) e o meio da casa para bombas comuns (inclusive empurradas)'
  );

  const room = S.createRoom('V2NUK', { visibility: 'private', allowSpectators: false });
  try {
    const now0 = 1000;
    const p = S.addBot(room, { level: 'hard', char: 'robo' });
    const q = S.addBot(room, { level: 'hard', char: 'maga' });
    S.startMatch(room, now0);
    room.map = openMap();
    room.powerups = [];
    room.bricks = [];
    // bots congelados no lugar durante o teste: 'push' sem caminho não força novo think
    p.ai.thinkAt = 1e12;
    q.ai.thinkAt = 1e12;
    p.ai.mode = 'push';
    q.ai.mode = 'push';
    p.ai.path = [];
    q.ai.path = [];
    const place = (pl, x, y) => {
      pl.x = (x + 0.5) * T;
      pl.y = (y + 0.5) * T;
      pl.cx = x;
      pl.cy = y;
      pl.nx = x;
      pl.ny = y;
      pl.prog = 0;
    };
    place(p, 7, 6);

    // ---- validação do alvo: nukeTargetCell / placeNuke ----
    assert(
      S.nukeTargetCell(room, p, { ex: NaN, ey: 318 }) === null &&
        S.nukeTargetCell(room, p, { ex: 401, ey: Infinity }) === null &&
        S.nukeTargetCell(room, p, { ex: -1, ey: 318 }) === null &&
        S.nukeTargetCell(room, p, { ex: S.COLS * T + 1, ey: 318 }) === null &&
        S.nukeTargetCell(room, p, { ex: 401, ey: S.ROWS * T + 1 }) === null &&
        S.nukeTargetCell(room, p, { ex: S.COLS * T, ey: 318 }) === null &&
        S.nukeTargetCell(room, p, null) === null &&
        S.nukeTargetCell(room, p, {}) === null,
      'v2: nukeTargetCell rejeita ex/ey não finitos, fora do mapa (inclusive na borda exata) e mensagem sem alvo'
    );
    room.map[5][3] = S.T_WALL;
    assert(
      S.nukeTargetCell(room, p, { ex: 3 * T + 5, ey: 5 * T + 5 }) === null &&
        S.nukeTargetCell(room, p, { x: 3, y: 5 }) === null,
      'v2: nukeTargetCell rejeita casa que não é T_EMPTY (parede), tanto em px quanto no legado {x,y}'
    );
    room.map[5][3] = S.T_EMPTY;
    room.bombs.push({ id: 777001, x: 8, y: 6, kind: 'default', range: 1, explodeAt: now0 + 99999, exploding: false, ownerId: q.id, owner: q });
    assert(
      S.nukeTargetCell(room, p, { ex: 8 * T + 17.3, ey: 6 * T + 30 }) === null &&
        S.nukeTargetCell(room, p, { x: 8, y: 6 }) === null,
      'v2: nukeTargetCell rejeita casa que já tem bomba'
    );
    room.bombs.length = 0;
    place(p, 1, 1);
    assert(
      S.nukeTargetCell(room, p, { ex: 8 * T + 17.3, ey: 6 * T + 30 }) === null &&
        S.nukeTargetCell(room, p, { x: 8, y: 6 }) === null &&
        S.nukeTargetCell(room, p, { x: 7, y: 1 }) !== null &&
        S.nukeTargetCell(room, p, { x: 8, y: 1 }) === null,
      'v2: nukeTargetCell exige distância Manhattan <= 6 da casa atual até o alvo (aceita 6, rejeita 7, em px e legado)'
    );
    place(p, 7, 6);
    const tLeg = S.nukeTargetCell(room, p, { x: 8, y: 6 });
    const tPx = S.nukeTargetCell(room, p, { ex: 8 * T + 17.3, ey: 6 * T + 30 });
    assert(
      tLeg.x === 8 && tLeg.y === 6 && tLeg.ex === 8.5 * T && tLeg.ey === 6.5 * T &&
        tPx.x === 8 && tPx.y === 6 && tPx.ex === 8 * T + 17.3 && tPx.ey === 6 * T + 30 &&
        S.nukeTargetCell(room, p, { x: 8.5, y: 6 }) === null &&
        S.nukeTargetCell(room, p, { x: S.COLS, y: 6 }) === null &&
        S.nukeTargetCell(room, p, { x: 8, y: -1 }) === null,
      'v2: nukeTargetCell aceita {ex,ey} em px finito (casa = floor(ex/T),floor(ey/T)) e o legado {x,y} inteiro (centro da casa); rejeita legado fracionário/fora do mapa'
    );
    p.nuke = 1;
    room.map[5][3] = S.T_WALL;
    const badPx = S.placeNuke(room, p, now0, { ex: NaN, ey: 318 }, 11);
    const badWall = S.placeNuke(room, p, now0, { x: 3, y: 5 }, 11);
    const badWall2 = S.placeNuke(room, p, now0, { ex: 3 * T + 5, ey: 5 * T + 5 }, 11);
    const badFar = S.placeNuke(room, p, now0, { ex: S.COLS * T + 1, ey: 6 * T + 30 }, 11);
    room.map[5][3] = S.T_EMPTY;
    assert(
      badPx === false && badWall === false && badFar === false && badWall2 === false && room.bombs.length === 0 &&
        p.nuke === 1 && p.activeDefault === 0 && p.activeBombs === 0,
      'v2: placeNuke rejeita alvo inválido (NaN, parede, fora do mapa) sem consumir a carga nem ocupar o slot'
    );

    // Grava o fx que o broadcastState limpa ao fim de cada tick.
    const fxLog = [];
    let fxStore = room.fx;
    Object.defineProperty(room, 'fx', {
      configurable: true,
      enumerable: true,
      get() {
        return fxStore;
      },
      set(v) {
        if (Array.isArray(fxStore) && fxStore.length) for (const f of fxStore) fxLog.push(f);
        fxStore = v;
      },
    });

    // ---- 1) NUKE em pixel fracionário (raio 2) ----
    room.map[5][8] = S.T_WALL;
    room.map[6][9] = S.T_BRICK;
    room.map[6][10] = S.T_BRICK;
    const ex1 = 8 * T + 17.3;
    const ey1 = 6 * T + 30;
    const expect1 = cellSet(S.nukeBlastCellsAt(ex1, ey1, 2, room.map));
    assert(
      expect1.size === 10 && expect1.has('8,6') && !expect1.has('8,5') && expect1.has('9,6') && !expect1.has('10,6'),
      'v2: círculo do 1º NUKE fracionário (raio 2) cobre 10 casas neste mapa, exclui a parede (8,5) e o tijolo de fora (10,6)'
    );
    const ok1 = S.placeNuke(room, p, now0, { ex: ex1, ey: ey1 }, 21);
    const b1 = room.bombs.find((b) => b.kind === 'nuke');
    assert(
      ok1 && b1 && b1.x === 8 && b1.y === 6 && b1.ex === ex1 && b1.ey === ey1 && b1.range === 2 && b1.req === 21 &&
        p.nuke === 0 && p.activeDefault === 1 && p.activeBombs === 1 && room.devTrace === undefined,
      'v2: placeNuke cria bomba kind nuke com centro exato ex/ey em px, casa floor(ex/T),floor(ey/T), raio 2, consome a carga e ocupa o slot da padrão (sem trace fora do botlab)'
    );
    const snap1 = S.snapshot(room, now0);
    assert(
      snap1.bombs.length === 1 && snap1.bombs[0].kind === 'nuke' && snap1.bombs[0].x === 8 && snap1.bombs[0].y === 6 &&
        snap1.bombs[0].ex === round2(ex1) && snap1.bombs[0].ey === round2(ey1),
      'v2: snapshot expõe ex/ey (arredondados a 2 casas) e x/y da bomba nuke'
    );
    const dropFx = room.fx.find((f) => f.k === 'drop' && f.req === 21);
    assert(
      dropFx && dropFx.kind === 'nuke' && dropFx.x === 8 && dropFx.y === 6 && dropFx.ex === ex1 && dropFx.ey === ey1,
      'v2: fx drop do NUKE carrega x/y da casa e ex/ey do pixel exato'
    );
    // Bomba comum de outro bot dentro do círculo: reação em cadeia sem casas extras fora do círculo.
    const okChain = S.spawnBomb(room, q, now0, 'default', 8, 7, 22);
    assert(okChain === true && room.bombs.length === 2, 'v2: bomba comum (8,7) dentro do círculo é plantada para a reação em cadeia');
    place(p, 2, 1); // Ana sai da área antes do estouro
    room.devTrace = [];
    const explodeAt = now0 + S.FUSE_MS;
    S.tickRoom(room, explodeAt);
    const booms = fxLog.filter((f) => f.k === 'boom');
    const boomN = booms.find((f) => f.kind === 'nuke');
    const boomC = booms.find((f) => f.kind === 'default');
    assert(
      boomN && boomN.x === 8 && boomN.y === 6 && boomN.ex === ex1 && boomN.ey === ey1 && boomN.range === 2 && boomN.owner === p.id &&
        boomC && boomC.x === 8 && boomC.y === 7 && boomC.owner === q.id && room.bombs.length === 0,
      'v2: fx boom do NUKE sai com x/y da casa e ex/ey do centro em px; a bomba comum dentro do círculo estoura em reação em cadeia'
    );
    const flameKeys = new Set(room.flames.map((f) => f.x + ',' + f.y));
    assert(
      eqSets(flameKeys, expect1) && flameKeys.size === 10,
      'v2: chamas do NUKE fracionário = exatamente nukeBlastCellsAt(ex, ey, raio, mapa) (10 casas; paredes e limites fora)'
    );
    assert(
      room.map[6][9] === S.T_EMPTY && room.map[6][10] === S.T_BRICK && room.map[5][8] === S.T_WALL &&
        fxLog.some((f) => f.k === 'brick' && f.x === 9 && f.y === 6) &&
        !fxLog.some((f) => f.k === 'brick' && f.x === 10 && f.y === 6),
      'v2: explosão fracionária destrói o tijolo dentro do círculo (9,6), preserva o de fora (10,6) e a parede (8,5)'
    );
    const expTr = room.devTrace.filter((e) => e.t === 'explode');
    const expN = expTr.find((e) => e.kind === 'nuke');
    const expD = expTr.find((e) => e.kind === 'default');
    assert(
      expN && expN.ex === ex1 && expN.ey === ey1 && expN.x === 8 && expN.y === 6 && expN.range === 2 && expN.cells === 10 &&
        expD && expD.cells === 5 && expD.x === 8 && expD.y === 7 && room.devTrace.some((e) => e.t === 'brick' && e.x === 9 && e.y === 6),
      'v2: trace (dev-only) explode registra ex/ey/raio/casas do NUKE (10) e da reação em cadeia (5)'
    );
    assert(p.alive === true && q.alive === true && p.activeDefault === 0 && p.activeBombs === 0, 'v2: Ana (fora da área) e Bia sobrevivem ao 1º NUKE; slots são liberados');

    // ---- 2) NUKE com +alcance (range 4 -> raio 2,75), alvo legado {x,y} ----
    const t1 = explodeAt + 100;
    p.range = 4;
    p.nuke = 1;
    place(p, 7, 6);
    room.devTrace.length = 0;
    const ok2 = S.placeNuke(room, p, t1, { x: 8, y: 6 }, 22);
    const b2 = room.bombs.find((b) => b.kind === 'nuke');
    const snap2 = S.snapshot(room, t1);
    assert(
      ok2 && b2 && b2.x === 8 && b2.y === 6 && b2.ex === 8.5 * T && b2.ey === 6.5 * T && b2.range === 2.75 && b2.req === 22 &&
        p.nuke === 0 &&
        snap2.bombs.length === 1 && snap2.bombs[0].ex === 8.5 * T && snap2.bombs[0].ey === 6.5 * T && snap2.bombs[0].range === 2.75,
      'v2: segundo NUKE com +alcance (range 4) tem raio 2,75; o legado {x,y} vira o centro da casa em ex/ey (snapshot confirma)'
    );
    const plantTr = room.devTrace.find((e) => e.t === 'plant' && e.kind === 'nuke' && e.id === p.id);
    assert(
      plantTr && plantTr.ex === 8.5 * T && plantTr.ey === 6.5 * T && plantTr.range === 2.75,
      'v2: trace (dev-only) plant registra o NUKE com ex/ey e raio 2,75'
    );
    const expect2 = cellSet(S.nukeBlastCellsAt(8.5 * T, 6.5 * T, 2.75, room.map));
    assert(
      expect2.size === 20 && expect2.has('10,6') && expect2.has('7,4') && !expect2.has('8,5'),
      'v2: círculo do NUKE com +alcance (raio 2,75) cobre 20 casas neste mapa (inclui o tijolo (10,6) e exclui a parede (8,5))'
    );
    place(p, 2, 1);
    const boomAt2 = t1 + S.FUSE_MS;
    S.tickRoom(room, boomAt2);
    const nukeBooms = fxLog.filter((f) => f.k === 'boom' && f.kind === 'nuke');
    const boom2 = nukeBooms[nukeBooms.length - 1];
    const flame2 = new Set(room.flames.map((f) => f.x + ',' + f.y));
    assert(
      nukeBooms.length === 2 && boom2 && boom2.x === 8 && boom2.y === 6 && boom2.ex === 8.5 * T && boom2.ey === 6.5 * T && boom2.range === 2.75 &&
        eqSets(flame2, expect2) && room.map[6][10] === S.T_EMPTY && room.map[5][8] === S.T_WALL,
      'v2: explosão do NUKE com +alcance (2,75) estoura no centro exato, queima exatamente as 20 casas e destrói o tijolo (10,6)'
    );

    // ---- 3) dangerMap fracionário: círculo medido do centro ex/ey ----
    const evSave = room.events;
    room.events = null;
    room.flames = [];
    room.bombs = [];
    room.powerups = [];
    const exF = 8 * T + 17.3;
    const eyF = 6 * T + 30;
    room.bombs.push({
      id: 990001, kind: 'nuke', x: 8, y: 6, ex: exF, ey: eyF, range: 2, explodeAt: 5000, exploding: false, ownerId: p.id, owner: p,
    });
    const dm = S.dangerMap(room, null, 4000);
    const expDanger = cellSet(S.nukeBlastCellsAt(exF, eyF, 2, room.map));
    const markedKeys = [];
    let markedBad = 0;
    for (let y = 0; y < S.ROWS; y++) {
      for (let x = 0; x < S.COLS; x++) {
        if (dm[y][x] === 5000) markedKeys.push(x + ',' + y);
        else if (dm[y][x] !== Infinity) markedBad++;
      }
    }
    assert(
      expDanger.size === 10 && markedBad === 0 && eqSets(new Set(markedKeys), expDanger) &&
        dm[6][8] === 5000 && dm[6][9] === 5000 && dm[6][10] === Infinity && dm[5][8] === Infinity && dm[2][1] === Infinity,
      'v2: dangerMap fracionário marca exatamente as 10 casas de nukeBlastCellsAt(ex,ey,2,mapa) no instante da explosão (tijolo fora e parede não)'
    );

    // ---- 4) anel do fechamento da arena no dangerMap ----
    room.bombs = [];
    room.events = { bounds: { l: 4, r: 10, t: 3, b: 9 }, shrinkDone: false, nextShrinkAt: 5000 };
    const dr = S.dangerMap(room, null, 4000);
    const ring = new Set();
    for (let y = 3; y <= 9; y++) {
      ring.add('4,' + y);
      ring.add('10,' + y);
    }
    for (let x = 4; x <= 10; x++) {
      ring.add(x + ',3');
      ring.add(x + ',9');
    }
    let ringMarked = 0;
    let ringOk = true;
    for (let y = 0; y < S.ROWS; y++) {
      for (let x = 0; x < S.COLS; x++) {
        const k = x + ',' + y;
        if (ring.has(k)) {
          if (dr[y][x] === 5000) ringMarked++;
          else ringOk = false;
        } else if (dr[y][x] !== Infinity) ringOk = false;
      }
    }
    assert(
      ring.size === 24 && ringMarked === 24 && ringOk && dr[3][4] === 5000 && dr[9][10] === 5000 && dr[4][5] === Infinity && dr[6][7] === Infinity,
      'v2: dangerMap marca as 24 casas do próximo anel do fechamento (4..10 × 3..9 rumo ao alvo 5×5) com o instante nextShrinkAt e deixa o miolo livre'
    );
    room.events = { bounds: { l: 4, r: 10, t: 3, b: 9 }, shrinkDone: true, nextShrinkAt: 5000 };
    const dd = S.dangerMap(room, null, 4000);
    room.events = { bounds: { l: 4, r: 10, t: 3, b: 9 }, shrinkDone: false, nextShrinkAt: null };
    const dn = S.dangerMap(room, null, 4000);
    assert(
      dd[3][4] === Infinity && dn[3][4] === Infinity && dd[6][7] === Infinity && dn[6][7] === Infinity,
      'v2: sem próximo fechamento (shrinkDone ou nextShrinkAt nulo) o dangerMap não marca anel'
    );

    // ---- 5) fechamento do anel: vira parede, mata quem está no anel (trace die arena) e poupa o miolo ----
    // v1.6.2: eventos com cronograma derivado do tempo limite (shared/rules.js).
    // Aqui o último anel (7×7 → 5×5) já está marcado para os 6 s e o evento
    // especial do mapa já terminou (plan vazio) para isolar o fechamento.
    const RULES = require('../shared/rules.js');
    const MAPS = require('../shared/maps.js');
    const schedFim = RULES.buildRoundSchedule(60000);
    room.events = {
      kind: null, spec: null, startedAt: 0, limitAt: 60000, schedule: { ...schedFim },
      plan: [], idx: 0, pending: [], placed: 0, warnMs: 0,
      shrinkIdx: 3, nextShrinkAt: 6000, shrinking: true, shrinkDone: false,
      bounds: { l: 4, r: 10, t: 3, b: 9 },
    };
    room.bombs = [];
    room.flames = [];
    room.powerups = [];
    place(p, 4, 6);
    place(q, 7, 6);
    p.alive = true;
    q.alive = true;
    room.phase = 'playing';
    room.devTrace.length = 0;
    S.tickRoom(room, 6010);
    const traceOut = room.devTrace.slice();
    const pDie = traceOut.find((e) => e.t === 'die' && e.id === p.id);
    const evNow = room.events;
    assert(
      p.alive === false && q.alive === true && pDie && pDie.kind === 'arena' && pDie.boom === null &&
        typeof pDie.at === 'number' && evNow.bounds.l === 5 && evNow.bounds.r === 9 && evNow.bounds.t === 4 && evNow.bounds.b === 8 &&
        evNow.shrinkDone === true &&
        room.map[6][4] === S.T_WALL && room.map[6][10] === S.T_WALL && room.map[3][7] === S.T_WALL && room.map[9][7] === S.T_WALL &&
        room.map[6][7] === S.T_EMPTY &&
        fxLog.some((f) => f.k === 'shrink' && Array.isArray(f.cells) && f.cells.length === 24 && f.w === 5 && f.h === 5),
      'v2: fechamento do anel sela 24 casas em paredes (4..10 × 3..9 → 5×5), mata quem está no anel com trace die arena e poupa o miolo'
    );
    assert(
      traceOut.some((e) => e.t === 'die' && e.id === p.id && e.kind === 'arena' && e.x === 4.5 * T && e.y === 6.5 * T) &&
        room.winnerId === q.id,
      'v2: vítima do anel registra posição em px no trace e a rodada termina com o sobrevivente do miolo'
    );
    room.events = evSave;
  } finally {
    delete room.fx;
    room.fx = [];
    S.rooms.delete(room.code);
  }
}

// v2: botlab headless (scripts/botlab.js) rodando partidas reais com o servidor
// in-process, clock virtual e seed determinística. Cobre movimento contínuo,
// habilidades, empurrão da Neve, NUKE com carga >= 0,45 s, fuga e ausência de
// travamento (stuckPlan baixo, todos andando).
async function testV2BotlabHeadless() {
  console.log('\n[16] v2: botlab headless — bots contínuos, habilidades, empurrão, NUKE (hold ≥ 0,45 s) e fuga');
  const { runBotlab, formatReport } = require('../scripts/botlab.js');
  const opts = { bots: 4, difficulty: 'hard,easy,medium,hard', chars: 'robo,neve,maga,robo', maxTime: 600000, seed: 5, quiet: true };
  const t0 = Date.now();
  const res = await runBotlab(opts);
  const wallMs = Date.now() - t0;
  const s = res.summary;
  const ev = res.events;
  // Regras, não números congelados de uma execução: a partida roda até o tempo virtual ou até alguém vencer a partida
  // (fim-de-partida), concluindo rodadas completas. (Mudanças de velocidade/equilíbrio alteram rodadas e contagens.)
  assert(
    res.meta && res.meta.tool === 'botlab (dev-only)' && s.seed === 5 && s.virtualMs > 0 && s.virtualMs <= 600000 &&
      ((s.stopReason === 'tempo' && s.virtualMs === 600000 && s.phase === 'playing') ||
        (s.stopReason === 'fim-de-partida' && s.phase === 'matchEnd')) &&
      wallMs < 60000 && s.roundsPlayed >= 1 && s.round >= 1,
    `v2 botlab: partida headless (seed 5, 4 bots, até 600 s virtuais) roda em ${wallMs} ms reais, conclui ${s.roundsPlayed} rodada(s) e termina por ${s.stopReason === 'fim-de-partida' ? 'fim de partida' : 'tempo'} (${Math.round(s.virtualMs / 1000)} s virtuais)`
  );
  // A dificuldade pedida é respeitada; o personagem pode ter sido trocado ao fim da partida (regra do jogo).
  const validChars = ['robo', 'neve', 'maga', 'lancador', 'revenante'];
  assert(
    s.players.length === 4 && s.players.map((p) => p.level).join(',') === 'hard,easy,medium,hard' &&
      s.players.every((p) => validChars.includes(p.char)),
    `v2 botlab: dificuldades batem com o pedido (hard,easy,medium,hard) e personagens são válidos (${s.players.map((p) => p.char + '/' + p.level).join(', ')})`
  );
  // Movimento contínuo: posições fora do centro da casa nas amostras, curvas e pico de velocidade.
  const offCenter = (v) => {
    const r = ((v % 48) + 48) % 48;
    return Math.abs(r - 24) > 0.15;
  };
  const midSamples = res.samples.filter((sm) => sm.p.some((a) => a[4] === 1 && (offCenter(a[1]) || offCenter(a[2])))).length;
  assert(
    midSamples > 500 && s.midCellStops > 0 &&
      s.players.every((p) => p.movedPx > 3000 && p.turns > 0 && p.speedCruiseCellsPerSec > 3 && p.maxSpeedCellsPerSec >= p.speedCruiseCellsPerSec),
    `v2 botlab: bots andam por pixel (${midSamples} amostras fora do centro da casa, ${s.midCellStops} paradas entre casas) e todos se movimentam (movedPx > 3000, curvas > 0, cruzeiro > 3 casas/s; pico nunca abaixo do cruzeiro)`
  );
  // Velocidade: bots não têm bônus de fuga — o cruzeiro é o mesmo do humano (3,33 casas/s no nível 0) e o pico
  // acima dele só pode vir de +velocidade coletado (os dois lados usam o mesmo stepMsForPlayer). Reação rápida a bombas alheias.
  // Com o padrão de 1:30 o seed 5 termina a partida em ~164 s (3 rodadas) e registra ~29 reações (antes, com 3:00, passava de 50).
  assert(
    s.players.every((p) => Math.abs(p.speedCruiseCellsPerSec - 1000 / 300) < 0.02) &&
      s.reactionSamples > 20 && s.reactionAvgMs != null && s.reactionAvgMs < 200,
    `v2 botlab: bots andam no mesmo cruzeiro do humano (3,33 casas/s), sem bônus de fuga (pico ${s.players.map((p) => p.maxSpeedCellsPerSec).join('/')} só por +velocidade) e reagem a bombas alheias (${s.reactionSamples} reações, média ~${s.reactionAvgMs} ms)`
  );
  // Sem travamento: stuckPlan baixo por bot e nenhum bot parado muito tempo sem plano.
  // (Com a regra v1.9 de Nuke × Campo de Força a seed 5 joga 6 rodadas e o Robô
  // hard chega a 9 amostras travado-com-plano, ainda 0,1% do total.)
  assert(
    s.stuckPlan <= 20 && s.players.every((p) => p.stuckPlan <= 10) && s.idleWait < 600 &&
      ev.filter((e) => e.t === 'stuck').length <= 40,
    `v2 botlab: sem travamento — travado-com-plano=${s.stuckPlan} (máx por bot ${Math.max(...s.players.map((p) => p.stuckPlan))}), parado-sem-plano=${s.idleWait}, replanejamentos por stuck=${ev.filter((e) => e.t === 'stuck').length}`
  );
  // Habilidades: todos os três personagens usam a ativa e todas dão certo.
  // No fim da partida (matchEnd) os bots podem trocar de personagem por sorteio
  // (regra do jogo, RNG da seed), então identificamos cada bot pelo personagem
  // INICIAL em res.meta.bots e pegamos as estatísticas pelo id — nunca pelo
  // p.char final, que pode ter mudado depois do último abate.
  const by = s.abilities.byCharWhy;
  const botByChar = (r, ch) => {
    const m = (r.meta && r.meta.bots || []).find((b) => b.char === ch);
    return m ? r.summary.players.find((p) => p.id === m.id) : null;
  };
  const neve = botByChar(res, 'neve');
  const maga = botByChar(res, 'maga');
  const robos = (res.meta.bots || []).filter((b) => b.char === 'robo').map((b) => s.players.find((p) => p.id === b.id));
  const magaOk = (by['maga:powerup:ok'] || 0) + (by['maga:cerco:ok'] || 0) + (by['maga:encurralada:ok'] || 0);
  // Revisão precision/Neve: o Neve só congela com critério (salvar/abater/bloquear)
  // ou erra pela escada de baixa precisão (congelar-chute = ingênuo; congelar-erro =
  // alvo pior/empurrar demais). Nada do comportamento antigo ("congelar" genérico) pode voltar.
  const neveWhys = ['salvar', 'abater', 'bloquear', 'congelar-erro', 'congelar-chute'];
  const neveValid = neveWhys.reduce((n, w) => n + (by['neve:' + w + ':ok'] || 0), 0);
  const neveStray = Object.keys(by).filter((k) => k.startsWith('neve:') && !neveWhys.some((w) => k === 'neve:' + w + ':ok'));
  const neveEv = ev.filter((e) => e.t === 'ability' && e.char === 'neve');
  const neveErrOk = new Set([null, 'target', 'overpush', 'naive', 'margin']);
  assert(
    s.abilities.total >= 20 && s.abilities.ok === s.abilities.total && s.abilities.failed === 0 &&
      (by['robo:reativo:ok'] || 0) >= 4 && neveValid >= 4 && neveStray.length === 0 && magaOk >= 4 &&
      robos.every((p) => p.abilityOk >= 2) && maga.abilityOk >= 4 && neve.abilityOk >= 4,
    `v2 botlab: habilidades usadas por Robô (reativo=${by['robo:reativo:ok'] || 0}), Maga (powerup=${by['maga:powerup:ok'] || 0}, cerco=${by['maga:cerco:ok'] || 0}, encurralada=${by['maga:encurralada:ok'] || 0}) e Neve (${neveWhys.map((w) => w + '=' + (by['neve:' + w + ':ok'] || 0)).join(', ')}) sem falhas (total ${s.abilities.total})`
  );
  assert(
    neveEv.length === neve.abilityOk && neveEv.every((e) => e.ok && neveWhys.includes(e.why) && neveErrOk.has(e.err) &&
      (e.err === null ? ['salvar', 'abater', 'bloquear'].includes(e.why) : e.err === 'naive' ? e.why === 'congelar-chute' : true) &&
      e.precision === neve.precision && e.precision === 0.35),
    `v2 botlab: Neve (easy, precisão 0.35) só usa os motivos novos da IA — critério (salvar/abater/bloquear) ou erro da escada (chute/erro) — com a precisão efetiva registrada no evento (${neveEv.length} eventos)`
  );
  // Boneco de Neve: empurrões contabilizados batem com os eventos push do trace
  // (o empurrão forçado do plano B é verificado deterministicamente no bloco [17]).
  const pushEv = ev.filter((e) => e.t === 'push');
  assert(
    pushEv.length === neve.pushes &&
      pushEv.every((e) => e.id === neve.id && Array.isArray(e.from) && Array.isArray(e.to) && e.bomb != null) &&
      neve.abilityOk >= neve.pushes,
    `v2 botlab: empurrões do Neve batem com os eventos push do trace (${neve.pushes} empurrões, ${pushEv.length} eventos push; empurrão do plano B coberto no bloco [17])`
  );
  // NUKE: regras de carga/lançamento/aborto (sem congelar contagens da execução).
  const launched = s.nukes.list.filter((n) => n.status === 'launched');
  const aborted = s.nukes.list.filter((n) => n.status === 'aborted');
  const charging = s.nukes.list.filter((n) => n.status === 'charging');
  const radii = new Set(launched.map((n) => n.radius));
  const validRadii = [2, 2.25, 2.5, 2.75];
  assert(
    s.nukes.charges >= 1 && s.nukes.launches >= 1 && launched.length === s.nukes.launches &&
      s.nukes.charges === launched.length + aborted.length + charging.length && s.nukes.aborted === aborted.length &&
      launched.every((n) => n.heldMs != null && n.heldMs >= 450 && n.launchAt - n.chargeAt >= 450 && n.cells > 0) &&
      aborted.every((n) => n.heldMs != null && n.heldMs < 450 && n.launchAt == null && n.abortWhy) &&
      charging.every((n) => n.heldMs == null) &&
      s.nukes.explosions >= 1 && s.nukes.explosions <= s.nukes.launches &&
      // v1.9: Campo de Força sozinho não absorve mais Nuke; com a seed 5 os bots
      // ainda fogem a pé (a IA não conta com o escudo), mas podem ser encurralados
      // por outra bomba durante a fuga e morrer para o próprio Nuke (2 de 9; com
      // o raio sempre em cruz na v1.7.7 o fim de rodada fica mais perigoso: 3 de 15).
      s.nukes.selfHarm <= 3 && s.nukes.totalVictims >= 0 && s.nukes.totalVictims <= s.nukes.explosions,
    `v2 botlab: NUKE — ${s.nukes.launches} lançamento(s) de ${s.nukes.charges} carga(s), todos com hold >= 450 ms, ${aborted.length} aborto(s) abaixo de 450 ms sem lançar, ${charging.length} em andamento, ${s.nukes.explosions} explosão(ões), autodano=${s.nukes.selfHarm}, vítimas=${s.nukes.totalVictims}`
  );
  assert(
    launched.every((n) => validRadii.includes(n.radius)) && ev.filter((e) => e.t === 'nukeLaunch').length === launched.length &&
      ev.filter((e) => e.t === 'nukeCharge').length === s.nukes.charges &&
      ev.some((e) => e.t === 'nukeCharge' && Math.abs(e.ex - Math.round(e.ex / 24) * 24) > 0.01),
    `v2 botlab: NUKE usa raios válidos (${[...radii].sort((a, b) => a - b).join('/')} ∈ 2/2,25/2,5/2,75) e captura centro em px fracionário na carga`
  );
  const planted = s.plants.default + s.plants.extra + s.plants.nuke;
  assert(
    planted > 0 && s.plants.default > 0 && s.plants.extra >= 0 && s.plants.nuke === s.nukes.launches && s.bricksBroken > 0 &&
      s.deaths >= 0 && s.selfDeaths >= 0 && s.selfDeaths <= s.deaths,
    `v2 botlab: ${planted} bombas plantadas (${s.plants.default} padrão, ${s.plants.extra} extra, ${s.plants.nuke} NUKE = lançamentos), ${s.bricksBroken} tijolos quebrados, ${s.deaths} mortes (${s.selfDeaths} autodano)`
  );
  const rep = formatReport(res);
  assert(
    /Botlab \(dev\) — seed=5/.test(rep) && rep.includes(`NUKE: cargas=${s.nukes.charges}`) &&
      new RegExp(`Habilidades: total=${s.abilities.total} ok=${s.abilities.ok} falhas=0`).test(rep) &&
      rep.includes(`empurrões=${neve.pushes}`) && /Rodadas:/.test(rep),
    'v2 botlab: formatReport gera o relatório legível (cabeçalho, rodadas, NUKE, habilidades e empurrões)'
  );
  // Segunda seed: repete as mesmas regras e cobre o empurrão da bomba congelada pelo Boneco de Neve.
  const res3 = await runBotlab({ ...opts, seed: 3 });
  const l3 = res3.summary.nukes;
  const aborted3 = l3.list.filter((n) => n.status === 'aborted');
  const launched3 = l3.list.filter((n) => n.status === 'launched');
  const charging3 = l3.list.filter((n) => n.status === 'charging');
  const neve3 = botByChar(res3, 'neve'); // personagem inicial (pode trocar no matchEnd)
  const pushEv3 = res3.events.filter((e) => e.t === 'push');
  assert(
    res3.summary.seed === 3 && res3.summary.roundsPlayed >= 1 && l3.launches >= 1 && launched3.length === l3.launches &&
      l3.charges === launched3.length + aborted3.length + charging3.length && l3.aborted === aborted3.length &&
      launched3.every((n) => n.heldMs != null && n.heldMs >= 450 && n.launchAt - n.chargeAt >= 450 && n.cells > 0) &&
      aborted3.every((n) => n.heldMs != null && n.heldMs < 450 && n.launchAt == null && n.abortWhy) &&
      charging3.every((n) => n.heldMs == null) && res3.summary.abilities.failed === 0,
    'v2 botlab: seed 3 repete as regras — todo lançamento com hold >= 450 ms; aborto só com hold < 450 ms e sem lançar; carga em andamento não lança; habilidades sem falha'
  );
  assert(
    pushEv3.length === neve3.pushes &&
      pushEv3.every((e) => e.id === neve3.id && Array.isArray(e.from) && Array.isArray(e.to) && e.bomb != null) &&
      neve3.abilityOk >= neve3.pushes && res3.summary.abilities.ok === res3.summary.abilities.total,
    `v2 botlab: seed 3 — empurrões do Neve batem com os eventos push do trace (${neve3.pushes} empurrões, ${pushEv3.length} eventos push) e todas as habilidades dão certo`
  );
  // v1.6.0 final: os bots não podem mais ser esmagados pelo fechamento da
  // arena/paredes azuis (antes morriam presos no anel ou em bolsões sem saída).
  const arenaDeaths = (r) => r.events.filter((e) => e.t === 'die' && e.kind === 'arena');
  const arena5 = arenaDeaths(res);
  const arena3 = arenaDeaths(res3);
  assert(
    arena5.length === 0 && arena3.length === 0 && s.roundsPlayed >= 1 && res3.summary.roundsPlayed >= 1,
    `v1.6.0 final botlab: nenhum bot morre esmagado pela arena nas seeds 5 e 3 (${s.roundsPlayed} + ${res3.summary.roundsPlayed} rodadas, ${arena5.length} + ${arena3.length} mortes por arena)`
  );
}

// [17] Precisão dos bots como fonte única de dificuldade, override de teste,
// nova IA do Boneco de Neve (critérios A/B/C/D) e NUKE imune ao congelamento.
async function testPrecisionNeveNuke() {
  console.log('\n[17] Precisão dos bots (fonte única), IA do Boneco de Neve (A/B/C/D) e NUKE imune');
  const S = require('../server.js');
  const T = S.TILE;
  const NOW0 = 900000;
  let seqRoom = 0;
  const emptyMap = () => Array.from({ length: S.ROWS }, (_, y) =>
    Array.from({ length: S.COLS }, (_, x) =>
      (x === 0 || y === 0 || x === S.COLS - 1 || y === S.ROWS - 1 ? S.T_WALL : S.T_EMPTY)));
  const wall = (room, x, y) => { room.map[y][x] = S.T_WALL; };
  const put = (p, x, y) => {
    p.cx = x; p.cy = y; p.nx = x; p.ny = y;
    p.x = (x + 0.5) * T; p.y = (y + 0.5) * T;
  };
  const lvOf = (precision) => Object.assign({ key: 't', label: 'Teste' }, S.botTraits(precision));
  const makeRoom = (enemyChar) => {
    const room = S.createRoom('T' + (++seqRoom), {});
    const neve = S.addBot(room, { slot: 0, char: 'neve', level: 'medium' });
    const enemy = S.addBot(room, { slot: 1, char: enemyChar || 'robo', level: 'medium' });
    S.startRound(room, NOW0 - 5000);
    room.map = emptyMap();
    room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
    room.devTrace = [];
    return { room, neve, enemy };
  };
  const addBomb = (room, owner, placedAt, kind, x, y, ex, ey) => {
    S.spawnBomb(room, owner, placedAt, kind, x, y, null, ex, ey);
    return room.bombs[room.bombs.length - 1];
  };

  // --- botTraits: defaults, fórmulas monótonas, limites e segurança ---
  assert(
    S.BOT_PRECISION_DEFAULTS.easy === 0.35 && S.BOT_PRECISION_DEFAULTS.medium === 0.6 && S.BOT_PRECISION_DEFAULTS.hard === 0.8,
    'precisão: defaults combinados Fácil 0,35 · Médio 0,60 · Difícil 0,80 em BOT_PRECISION_DEFAULTS'
  );
  const up = ['bombChance', 'chase'];
  const down = ['reactMin', 'reactMax', 'hesitateChance', 'hesitateMin', 'hesitateMax', 'escapeSlip', 'jitter', 'cdMin', 'cdMax',
    'nukeMinScore', 'nukePatienceMs', 'nukeDelayMin', 'nukeDelayMax', 'abilityDelay'];
  let prevT = null, tSane = true, tMono = true, tWhy = '';
  for (let i = 0; i <= 100; i++) {
    const t = S.botTraits(i / 100);
    for (const k of Object.keys(t)) if (!Number.isFinite(t[k])) { tSane = false; tWhy = k + ' não finito em p=' + (i / 100); }
    if (!(t.reactMin <= t.reactMax && t.hesitateMin <= t.hesitateMax && t.cdMin <= t.cdMax && t.cdMin > 0 && t.cdMax > 0 &&
      t.nukeDelayMin <= t.nukeDelayMax && t.nukeDelayMin > 0 && t.hesitateChance >= 0 && t.hesitateChance <= 1 &&
      t.escapeSlip >= 0 && t.escapeSlip <= 1 && t.jitter >= 0 && t.bombChance >= 0.05 && t.bombChance <= 1 &&
      t.chase >= 0 && t.chase <= 1 && t.nukeMinScore >= 0 && t.abilityDelay > 0 && t.fleeReplanMs > 0 &&
      t.reactMin > 0 && t.nukePatienceMs > 0 && t.hesitateMin >= 0)) {
      tSane = false; tWhy = 'limites violados em p=' + (i / 100);
    }
    if (prevT) {
      for (const k of up) if (t[k] < prevT[k] - 1e-12) { tMono = false; tWhy = k + ' caiu em p=' + (i / 100); }
      for (const k of down) if (t[k] > prevT[k] + 1e-12) { tMono = false; tWhy = k + ' subiu em p=' + (i / 100); }
    }
    prevT = t;
  }
  assert(tSane, 'botTraits: traços finitos, positivos e dentro dos limites em p=0..1 (passo 0,01)' + (tSane ? '' : ' — ' + tWhy));
  assert(tMono, 'botTraits: fórmulas monótonas (reação/hesitação/vacilo/jitter/cadência/NUKE/abilityDelay caem; bombChance/chase sobem com p)' + (tMono ? '' : ' — ' + tWhy));
  const t0 = S.botTraits(0), t1 = S.botTraits(1);
  assert(
    t0.reactMin === 560 && t0.reactMax === 820 && t0.bombChance === 0.05 && t0.chase === 0 && t0.cdMin === 3000 && t0.cdMax === 5200 &&
      t1.reactMin === 160 && t1.reactMax === 260 && t1.bombChance === 1 && t1.chase === 0.78 && t1.hesitateChance === 0 &&
      t1.escapeSlip === 0 && t1.cdMin === 400 && t1.cdMax === 800 && t1.abilityDelay === 70 && t1.nukeMinScore === 8 &&
      S.botTraits(NaN).precision === 0 && S.botTraits(-3).precision === 0 && S.botTraits(9).precision === 1,
    'botTraits: extremos p=0 (560–820 ms, 5% bomba, sem chase) e p=1 (160–260 ms, 100%, sem erros) + clamp seguro fora de [0,1]'
  );
  assert(!/pushSkill/.test(readServerSource().match(/function botTraits[\s\S]*?function botPrecisionOf/)[0]) &&
    /BOT_PRECISION_DEFAULTS = \{ easy: 0\.35, medium: 0\.60, hard: 0\.80 \}/.test(readServerSource()),
    'precision é a fonte única: BOT_PRECISION_DEFAULTS + botTraits(p) sem pushSkill');

  // --- D) bomba fresca de inimigo sem plano: perfeito guarda; baixa precisão erra pela escada ---
  const freshCase = (level) => {
    const { room, neve, enemy } = makeRoom('robo');
    put(neve, 5, 5); put(enemy, 6, 8);
    const now = NOW0 + 1000;
    enemy.range = 2; enemy.abilityReadyAt = now + 99999;
    addBomb(room, enemy, now - 200, 'default', 6, 6);
    put(neve, 5, 5);
    S.botNeveFreeze(room, neve, now, null, lvOf(level), false);
    return { frozen: room.bombs[0].frozenUntil > now, trace: room.devTrace.filter((e) => e.t === 'ability') };
  };
  let perfectFreezes = 0;
  for (let i = 0; i < 40; i++) if (freshCase(1).frozen) perfectFreezes++;
  assert(perfectFreezes === 0, 'Neve D (precision=1): 40/40 guarda a habilidade diante de bomba fresca de inimigo sem plano (não congela por estar na área)');
  const errRates = {};
  for (const P of [0.1, 0.35, 0.6, 0.8]) {
    let c = 0;
    const tiers = {};
    for (let i = 0; i < 300; i++) {
      const r = freshCase(P);
      if (r.frozen) { c++; const ev = r.trace.find((e) => e.ok); const k = (ev && ev.err) || '?'; tiers[k] = (tiers[k] || 0) + 1; }
    }
    errRates[P] = c / 300;
    assert(!tiers.margin, `Neve D (precision=${P.toFixed(2)}): erros de congelamento usam a escada (skip/target/overpush/naive), não margem`);
  }
  assert(
    errRates[0.1] > errRates[0.35] && errRates[0.35] > errRates[0.6] && errRates[0.6] > errRates[0.8] && errRates[0.8] < 0.2,
    `Neve D: taxa de congelamento errado cai conforme a precisão sobe (${Object.entries(errRates).map(([k, v]) => k + '→' + (100 * v).toFixed(1) + '%').join(', ')})`
  );

  // --- D) inimigo já condenado pelo pavio: perfeito não congela; baixa precisão congela por engano ---
  const doomedCase = (level) => {
    const { room, neve, enemy } = makeRoom('robo');
    put(enemy, 5, 10);
    wall(room, 4, 10); wall(room, 6, 10); wall(room, 5, 11);
    const now = NOW0 + 1000;
    enemy.abilityReadyAt = now + 99999;
    const b = addBomb(room, enemy, now, 'default', 5, 9); // range 1 cobre o dono em (5,10)
    put(neve, 4, 8);
    S.botNeveFreeze(room, neve, now, null, lvOf(level), false);
    return b.frozenUntil > now;
  };
  let doomedPerf = 0;
  for (let i = 0; i < 30; i++) if (doomedCase(1)) doomedPerf++;
  let doomedLow = 0;
  for (let i = 0; i < 200; i++) if (doomedCase(0.1)) doomedLow++;
  assert(doomedPerf === 0 && doomedLow > 20,
    `Neve D: bomba inimiga que já mataria o dono no pavio atual nunca congela no perfeito (0/30) e às vezes congela com precision=0.10 (${doomedLow}/200 erro visível)`);

  // --- D) NUKE adjacente nunca é congelada pela IA (nem com erro) ---
  let nukeFrozen = 0, nukeUsed = 0;
  for (let i = 0; i < 120; i++) {
    const { room, neve, enemy } = makeRoom('robo');
    put(neve, 5, 5); put(enemy, 6, 8); enemy.range = 2;
    const now = NOW0 + 1000;
    const nb = addBomb(room, enemy, now - 200, 'nuke', 6, 6, 6.5 * T, 6.5 * T);
    put(neve, 5, 5);
    S.botNeveFreeze(room, neve, now, null, lvOf(i % 2 ? 1 : 0.1), false);
    if (nb.frozenUntil > now || nb.explodeAt !== nb.placedAt + S.FUSE_MS) nukeFrozen++;
    const ev = room.devTrace.find((e) => e.t === 'ability');
    if (ev && ev.ok) nukeUsed++;
  }
  assert(nukeFrozen === 0 && nukeUsed === 0, 'Neve D: a IA nunca congela (nem gasta a habilidade em) bomba NUKE adjacente — 120 tentativas com precision 1.00 e 0.10');

  // --- B) abate forçado: plano validado antes de congelar + executor empurra até F e foge ---
  const killRoom = (opts = {}) => {
    const { room, neve, enemy } = makeRoom(opts.enemyChar || 'robo');
    for (let y = 5; y <= 10; y++) { wall(room, 4, y); wall(room, 6, y); }
    wall(room, 5, 11);
    put(neve, 5, 5); put(enemy, 5, 10);
    const now = NOW0 + 1000;
    enemy.abilityReadyAt = opts.ready ? 0 : now + 99999;
    const b = addBomb(room, neve, now, 'default', 5, 6);
    b.explodeAt = now + 2000;
    put(neve, 5, 5);
    return { room, neve, enemy, b, now, danger: S.dangerMap(room, null, now) };
  };
  {
    const { room, neve, enemy, b, now, danger } = killRoom();
    const plans = S.botNeveKillPlans(room, neve, now, 350, lvOf(1));
    const best = plans[0];
    assert(best && best.k === 3 && best.dir === 2 && best.F.x === 5 && best.F.y === 9 && best.enemyIds.length === 1 && best.own === true,
      'Neve B: plano ótimo validado antes de congelar (própria bomba em (5,6), dir baixo, F=(5,9), 3 empurrões, inimigo condenado)');
    assert(S.botNeveFindSave(room, neve, now, 350) === null, 'Neve A>B: com fuga a pé disponível, A não se aplica e B é considerado');
    const res = S.botNeveFreeze(room, neve, now, danger, lvOf(1), true);
    assert(res === true && b.frozenUntil === now + S.CHARS.neve.freezeMs && b.explodeAt === now + S.CHARS.neve.freezeMs && neve.frozenBombId === b.id &&
      neve.ai.nevePlan && neve.ai.nevePlan.k === 3 && neve.ai.nevePlan.F.x === 5 && neve.ai.nevePlan.F.y === 9,
      'Neve B: em perigo sem A (fuga possível), congela a própria bomba com o plano gravado em ai.nevePlan (novo prazo now+3000)');
    room.lastTick = now;
    let enemyDeadAt = null;
    for (let t = now + 50; t <= now + 4200; t += 50) {
      S.tickRoom(room, t);
      if (!enemyDeadAt && !enemy.alive) enemyDeadAt = t - now;
    }
    const pushYs = room.devTrace.filter((e) => e.t === 'push').map((e) => e.to[1]);
    assert(pushYs.join(',') === '7,8,9', `Neve B: executor empurra exatamente 3 casas até F (6→7→8→9) e para de empurrar (${pushYs.join(',')})`);
    assert(neve.alive === true && enemy.alive === false && enemyDeadAt >= 2900 && enemyDeadAt <= 3100,
      `Neve B: ao condenar o inimigo o bot para de empurrar e foge; inimigo morre na explosão em F (t=+${enemyDeadAt} ms) e o bot sobrevive`);
  }
  {
    const { room, neve, now, danger } = killRoom({ ready: true });
    const plans = S.botNeveKillPlans(room, neve, now, 350, lvOf(1));
    const res = S.botNeveFreeze(room, neve, now, danger, lvOf(1), true);
    assert(plans.length === 0 && res === false && room.bombs[0].frozenUntil === 0,
      'Neve D: Robô com escudo pronto (1 explosão não basta) não é condenado — não congela');
    const m = killRoom({ enemyChar: 'maga', ready: true });
    const plansM = S.botNeveKillPlans(m.room, m.neve, m.now, 350, lvOf(1));
    assert(plansM.length === 0 && S.botNeveFreeze(m.room, m.neve, m.now, m.danger, lvOf(1), true) === false,
      'Neve D: Maga com Salto Arcano pronto alcança casa fora da explosão — não congela');
    const n = killRoom({ enemyChar: 'neve' });
    const plansN = S.botNeveKillPlans(n.room, n.neve, n.now, 350, lvOf(1));
    assert(plansN.length === 0, 'Neve D: Neve inimigo que alcança a vizinhança de F poderia empurrar a bomba — sem plano de abate');
  }

  // --- A) salva-vidas: só congela se cria fuga viável no novo prazo ---
  const saveRoom = (blockExit) => {
    const { room, neve, enemy } = makeRoom('robo');
    for (let x = 2; x <= 9; x++) { wall(room, x, 5); wall(room, x, 7); }
    if (blockExit) {
      for (const x of [10, 11, 12]) { wall(room, x, 5); wall(room, x, 7); }
      wall(room, 10, 6);
      wall(room, 4, 6); // nem empurrar a bomba para longe abre fuga: não há empurrão válido
    }
    put(neve, 6, 6); put(enemy, 13, 11);
    const now = NOW0 + 1000;
    enemy.range = 4; enemy.abilityReadyAt = now + 99999;
    const b = addBomb(room, enemy, now - 1800, 'default', 5, 6); // range 4, explode em now+400
    b.range = 4;
    put(neve, 6, 6);
    return { room, neve, b, now, danger: S.dangerMap(room, null, now) };
  };
  {
    const { room, neve, b, now, danger } = saveRoom(false);
    const save = S.botNeveFindSave(room, neve, now, 350);
    assert(save && save.bomb && save.bomb.id === b.id, 'Neve A: sem congelar não há fuga; congelar a bomba que bloqueia cria rota segura dentro do novo prazo');
    const res = S.botNeveFreeze(room, neve, now, danger, lvOf(1), true);
    const ev = room.devTrace.find((e) => e.t === 'ability');
    assert(res === true && b.frozenUntil === now + 3000 && b.explodeAt === now + 3000 && neve.frozenBombId === b.id && !neve.ai.nevePlan &&
      ev && ev.why === 'salvar' && ev.err === null && ev.bombId === b.id,
      'Neve A (precision=1): salva-se congelando só a bomba que bloqueia (why=salvar, sem plano B, sem erro)');
    const blocked = saveRoom(true);
    assert(S.botNeveFindSave(blocked.room, blocked.neve, blocked.now, 350) === null &&
      S.botNeveFreeze(blocked.room, blocked.neve, blocked.now, blocked.danger, lvOf(1), true) === false && blocked.b.frozenUntil === 0,
      'Neve D: se congelar (nem congelar + empurrar) não cria fuga viável, não gasta a habilidade');
  }

  // --- Empurrão de FUGA: bomba congelada bloqueando a única rota; o Neve empurra e sobrevive ---
  const trapRoom = (opts = {}) => {
    const { room, neve, enemy } = makeRoom('robo');
    wall(room, 5, 6);
    for (const x of [6, 7, 8, 9, 10]) { wall(room, x, 5); wall(room, x, 7); }
    wall(room, 11, 6);
    room.map[5][9] = S.T_EMPTY; room.map[4][9] = S.T_EMPTY; // ramificação segura (9,5)→(9,4)
    put(neve, 6, 6); put(enemy, 13, 11);
    const now = NOW0 + 1000;
    enemy.abilityReadyAt = now + 99999;
    let b;
    if (opts.enemyFresh) {
      // Bomba inimiga FRESCA bloqueando o corredor: sem congelar+empurrar, o Neve morre.
      enemy.range = 2;
      b = addBomb(room, enemy, now - 800, 'default', 7, 6);
      b.explodeAt = now + 1200;
    } else {
      neve.range = 2;
      b = addBomb(room, opts.enemyOwned ? enemy : neve, now - 500, 'default', 7, 6);
      b.explodeAt = now + S.CHARS.neve.freezeMs;
      b.frozenUntil = b.explodeAt;
      b.frozenBy = neve.id; b.nextPushAt = 0;
      neve.frozenBombId = b.id;
    }
    put(neve, 6, 6);
    return { room, neve, enemy, b, now, danger: S.dangerMap(room, null, now) };
  };
  {
    const { room, neve, b, now } = trapRoom();
    const plans = S.botNevePushEscapePlans(room, neve, now, 350);
    assert(plans.length >= 1 && plans[0].dir === 4 && plans[0].k === 2 && plans[0].F.x === 9 && plans[0].F.y === 6 &&
      plans.some((pl) => pl.k === 3 && pl.F.x === 10),
      `Neve empurrão de fuga: bomba congelada em (7,6) bloqueando o corredor → planos validados empurram para a direita (k=2→F=(9,6); k=3→F=(10,6)) (${plans.map((pl) => 'k=' + pl.k).join(',')})`);
    const unfrozen = trapRoom();
    unfrozen.b.frozenUntil = 0; unfrozen.b.explodeAt = unfrozen.now + S.FUSE_MS;
    assert(S.botNevePushEscapePlans(unfrozen.room, unfrozen.neve, unfrozen.now, 350).length === 0 &&
      S.botNeveEscapePush(unfrozen.room, unfrozen.neve, unfrozen.now, lvOf(1)) === false && !unfrozen.neve.ai.neveEscape,
      'Neve empurrão de fuga: bomba não congelada não é empurrada (só bomba congelada entra no plano de fuga)');
    S.BOT_LEVELS.testperfect = lvOf(1);
    const origRandom = Math.random;
    Math.random = () => 0.5; // determinístico no tick
    try {
      neve.botLevel = 'testperfect';
      room.lastTick = now;
      for (let t = now + 50; t <= now + 3300; t += 50) S.tickRoom(room, t);
    } finally { Math.random = origRandom; delete S.BOT_LEVELS.testperfect; }
    const pushes = room.devTrace.filter((e) => e.t === 'push');
    assert(pushes.length === 2 && pushes[0].from.join(',') === '7,6' && pushes[0].to.join(',') === '8,6' &&
      pushes[1].from.join(',') === '8,6' && pushes[1].to.join(',') === '9,6' && b.x === 9 && b.y === 6,
      `Neve empurrão de fuga: executor empurra a congelada 7,6→8,6→9,6 e para (${pushes.map((e) => e.from.join(',') + '→' + e.to.join(',')).join(' ')})`);
    assert(neve.alive === true, 'Neve empurrão de fuga: ao empurrar a bomba que bloqueava o corredor o bot sobrevive à explosão (precision=1)');
  }
  {
    const { room, neve, b, now } = trapRoom({ enemyFresh: true });
    const danger = S.dangerMap(room, null, now);
    const save = S.botNeveFindSave(room, neve, now, 350);
    assert(save && save.bomb.id === b.id && save.push === true,
      'Neve A2 (salva-vidas com empurrão): bomba inimiga fresca bloqueando a única fuga → congelar + empurrar é aceito como salva-vidas');
    const res = S.botNeveFreeze(room, neve, now, danger, lvOf(1), true);
    const ev = room.devTrace.find((e) => e.t === 'ability');
    assert(res === true && b.frozenUntil === now + S.CHARS.neve.freezeMs && b.explodeAt === now + S.CHARS.neve.freezeMs &&
      ev && ev.why === 'salvar' && ev.err === null && ev.bombId === b.id && !neve.ai.nevePlan,
      'Neve A2 (precision=1): congela a bomba inimiga que bloqueia (why=salvar, sem plano B, sem erro)');
    S.BOT_LEVELS.testperfect = lvOf(1);
    const origRandom = Math.random;
    Math.random = () => 0.5;
    try {
      neve.botLevel = 'testperfect';
      room.lastTick = now;
      for (let t = now + 50; t <= now + 3300; t += 50) S.tickRoom(room, t);
    } finally { Math.random = origRandom; delete S.BOT_LEVELS.testperfect; }
    const pushes = room.devTrace.filter((e) => e.t === 'push');
    assert(pushes.length === 2 && pushes[0].to.join(',') === '8,6' && pushes[1].to.join(',') === '9,6' && neve.alive === true,
      `Neve A2: depois de congelar, o executor empurra a bomba 7,6→8,6→9,6 e o bot sobrevive (${pushes.length} empurrões)`);
  }
  {
    // Regressão do bug relatado: corredor/beco com bomba inimiga de alcance 3.
    // Congelar + empurrar 3 casas (7,6→8,6→9,6→10,6) é a única fuga; o executor
    // não pode derrubar o plano na reavaliação por margem conservadora.
    const { room, neve, enemy } = makeRoom('robo');
    const now = NOW0 + 1000;
    wall(room, 5, 6); wall(room, 6, 5); wall(room, 6, 7);
    for (const x of [7, 8]) { wall(room, x, 5); wall(room, x, 7); }
    wall(room, 11, 6);
    enemy.range = 3; enemy.abilityReadyAt = now + 99999;
    put(neve, 6, 6); put(enemy, 13, 11);
    const b = addBomb(room, enemy, now - 1000, 'default', 7, 6);
    b.explodeAt = now + 1500; b.range = 3;
    put(neve, 6, 6);
    S.BOT_LEVELS.testperfect = lvOf(1);
    const origRandom = Math.random;
    Math.random = () => 0.5;
    try {
      neve.botLevel = 'testperfect';
      room.lastTick = now;
      for (let t = now + 50; t <= now + 5000; t += 50) S.tickRoom(room, t);
    } finally { Math.random = origRandom; delete S.BOT_LEVELS.testperfect; }
    const ab = room.devTrace.filter((e) => e.t === 'ability' && e.char === 'neve' && e.ok);
    const pushes = room.devTrace.filter((e) => e.t === 'push');
    assert(ab.length === 1 && ab[0].why === 'salvar' && b.frozenUntil > 0 &&
      pushes.length === 3 && pushes.map((e) => e.to.join(',')).join(' ') === '8,6 9,6 10,6' && b.x === 10 && b.y === 6 &&
      neve.alive === true,
      `Neve (regressão): corredor com bomba de alcance 3 → congela, empurra 3 casas (7,6→8,6→9,6→10,6) e sobrevive (${pushes.length} empurrões, alive=${neve.alive})`);
  }
  {
    // A2 com precisão média: o acerto do congelamento é sorteado uma única vez.
    // Depois de congelar, o executor NÃO pode sortear outro erro (skip/target/
    // naive) e largar o plano comprometido — antes o RNG 0,99/0,10 virava skip
    // logo no tick seguinte e o Neve ficava sem empurrar.
    const { room, neve, b, now } = trapRoom({ enemyFresh: true });
    const origRandom = Math.random;
    const seq = [0.1, 0.99, 0.1];
    let idx = 0;
    Math.random = () => (idx < seq.length ? seq[idx++] : 0.5);
    S.BOT_LEVELS.testweak = lvOf(0.6);
    let esc = null;
    try {
      neve.botLevel = 'testweak';
      const danger = S.dangerMap(room, null, now);
      const froze = S.botNeveFreeze(room, neve, now, danger, lvOf(0.6), true);
      esc = neve.ai.neveEscape;
      assert(froze === true && esc && esc.bombId === b.id && esc.dir === 4 && esc.k === 2 && esc.F.x === 9 && esc.F.y === 6,
        'Neve A2 (precision 0.6): ao congelar, o plano de empurrão já fica comprometido em ai.neveEscape (bomba, direção, k e F)');
      room.lastTick = now;
      for (let t = now + 50; t <= now + 3300; t += 50) S.tickRoom(room, t);
    } finally { Math.random = origRandom; delete S.BOT_LEVELS.testweak; }
    const ab = room.devTrace.filter((e) => e.t === 'ability' && e.char === 'neve');
    const pushes = room.devTrace.filter((e) => e.t === 'push');
    assert(ab.length === 1 && ab[0].ok === true && ab[0].why === 'salvar' && ab[0].err === null &&
      pushes.length === 2 && pushes.map((e) => e.to.join(',')).join(' ') === '8,6 9,6' && neve.alive === true,
      `Neve A2 (precision 0.6, RNG adversário 0,99/0,10): executa o plano comprometido sem re-sortear erro — 2 empurrões e sobrevive (${pushes.length} empurrões, alive=${neve.alive})`);
  }
  {
    // Segurança: empurrar para um beco que continua na explosão da congelada não salva → sem plano.
    const { room, neve, b, now } = trapRoom();
    wall(room, 9, 5); wall(room, 9, 4);
    b.range = 4; // qualquer casa final cobre a casa para onde o empurrador recua
    const plans = S.botNevePushEscapePlans(room, neve, now, 350);
    const acted = S.botNeveEscapePush(room, neve, now, lvOf(1));
    assert(plans.length === 0 && acted === false && !neve.ai.neveEscape && neve.ai.mode !== 'push',
      'Neve empurrão de fuga (segurança): empurrar para um beco ainda coberto pela explosão não é aceito (0 planos, não entra em modo push)');
  }
  {
    // Escada de erros também no empurrão de fuga: precision=1 não sorteia (nem consome RNG).
    const origRandom = Math.random;
    try {
      const { room, neve, now } = trapRoom();
      Math.random = () => { throw new Error('RNG chamado com precision=1'); };
      const okP1 = S.botNeveEscapePush(room, neve, now, lvOf(1));
      Math.random = origRandom;
      assert(okP1 === true && neve.ai.neveEscape && neve.ai.neveEscape.dir === 4 && neve.ai.mode === 'push',
        'Neve empurrão de fuga: precision=1 assume o plano ótimo sem sortear erro (não consome RNG)');
      const tryLow = (r1, r2) => {
        const t = trapRoom();
        const seq = [r1, r2];
        let i = 0;
        Math.random = () => (i < seq.length ? seq[i++] : 0.5);
        let acted;
        try { acted = S.botNeveEscapePush(t.room, t.neve, t.now, lvOf(0.35)); } finally { Math.random = origRandom; }
        return { acted, t };
      };
      const skip = tryLow(0.999, 0);
      const target = tryLow(0.999, 0.25);
      const naive = tryLow(0.999, 0.75);
      const over = tryLow(0.999, 0.45);
      const margin = tryLow(0.999, 0.95);
      const good = tryLow(0.01, 0.5);
      assert(skip.acted === false && target.acted === false && naive.acted === false &&
        !skip.t.neve.ai.neveEscape && !target.t.neve.ai.neveEscape && !naive.t.neve.ai.neveEscape &&
        skip.t.neve.ai.mode !== 'push' && target.t.neve.ai.mode !== 'push' && naive.t.neve.ai.mode !== 'push',
        'Neve empurrão de fuga (precision 0.35): erros skip/target/naive deixam passar o empurrão (não assume o plano)');
      assert(over.acted === true && over.t.neve.ai.neveEscape && over.t.neve.ai.mode === 'push' &&
        margin.acted === true && margin.t.neve.ai.neveEscape && margin.t.neve.ai.mode === 'push' &&
        good.acted === true && good.t.neve.ai.neveEscape && good.t.neve.ai.mode === 'push',
        'Neve empurrão de fuga (precision 0.35): erros overpush/margin e o acerto executam o empurrão de fuga');
    } finally { Math.random = origRandom; }
  }
  {
    // NUKE nunca entra em plano de empurrão/congelamento, nem num estado artificial de congelada.
    const t = trapRoom();
    const { room, neve, enemy, now } = t;
    room.bombs = []; room.flames = []; room.powerups = []; room.devTrace = [];
    put(neve, 6, 6); put(enemy, 13, 11);
    const nk = addBomb(room, neve, now - 100, 'nuke', 7, 6);
    nk.range = 2; nk.frozenUntil = now + 3000; nk.explodeAt = now + 3000; nk.nextPushAt = 0;
    assert(S.botNevePushEscapePlans(room, neve, now, 350).length === 0 &&
      S.botNevePressPlans(room, neve, now, 350, lvOf(1)).length === 0 &&
      S.botNeveFreeze(room, neve, now, S.dangerMap(room, null, now), lvOf(1), true) === false &&
      nk.frozenUntil === now + 3000 && nk.explodeAt === now + 3000,
      'Neve empurrão (NUKE): a IA nunca planeja empurrar/congelar bomba nuclear, nem num estado artificial de congelada');
  }

  // --- B2) ataque empurrado (pressão): própria bomba congelada empurrada até F cobre a saída do inimigo ---
  {
    const { room, neve, enemy } = makeRoom('robo');
    for (let y = 5; y <= 10; y++) { wall(room, 4, y); wall(room, 6, y); }
    wall(room, 5, 11); wall(room, 5, 12); wall(room, 4, 11); wall(room, 6, 11); wall(room, 7, 10); wall(room, 6, 12);
    room.map[10][6] = S.T_EMPTY; // nicho em (6,10): o inimigo alcança 3 casas, só 2 ficam cobertas
    neve.range = 2;
    put(neve, 5, 5); put(enemy, 5, 10);
    const now = NOW0 + 1000;
    enemy.abilityReadyAt = now + 99999;
    const b = addBomb(room, neve, now, 'default', 5, 6);
    b.explodeAt = now + 1500;
    put(neve, 5, 5);
    const danger = S.dangerMap(room, null, now);
    const kill = S.botNeveKillPlans(room, neve, now, 350, lvOf(1));
    const press = S.botNevePressPlans(room, neve, now, 350, lvOf(1));
    const best = press[0];
    assert(kill.length === 0 && best && best.k === 2 && best.F.x === 5 && best.F.y === 8 && best.enemyIds.length === 1 &&
      best.cover >= 0.55 && best.open <= 3,
      `Neve B2: sem morte garantida (inimigo alcança nicho fora da explosão), o plano de ataque empurrado cobre 2/3 das casas e empurra a própria bomba até F=(5,8) (${best ? 'cover=' + best.cover.toFixed(2) + ', open=' + best.open : 'sem plano'})`);
    const res = S.botNeveFreeze(room, neve, now, danger, lvOf(1), true);
    const ev = room.devTrace.find((e) => e.t === 'ability');
    assert(res === true && b.frozenUntil === now + 3000 && neve.ai.nevePlan && neve.ai.nevePlan.k === 2 && neve.ai.nevePlan.F.y === 8 &&
      ev && ev.why === 'abater' && ev.err === null && ev.planPress === 1,
      'Neve B2: congela a própria bomba com why=abater (planPress=1) e grava o plano validado');
    S.BOT_LEVELS.testperfect = lvOf(1);
    const origRandom = Math.random;
    Math.random = () => 0.5;
    try {
      neve.botLevel = 'testperfect';
      room.lastTick = now;
      for (let t = now + 50; t <= now + 3300; t += 50) S.tickRoom(room, t);
    } finally { Math.random = origRandom; delete S.BOT_LEVELS.testperfect; }
    const pushes = room.devTrace.filter((e) => e.t === 'push');
    assert(pushes.length === 2 && pushes[0].from.join(',') === '5,6' && pushes[0].to.join(',') === '5,7' &&
      pushes[1].from.join(',') === '5,7' && pushes[1].to.join(',') === '5,8' && neve.alive === true,
      `Neve B2: executor empurra a própria bomba congelada 5,6→5,7→5,8 e o bot sobrevive à explosão (${pushes.map((e) => e.from.join(',') + '→' + e.to.join(',')).join(' ')})`);
  }
  {
    // Partida real (botlab, seed fixa): 4× Neve difícil usa empurrão ofensivo (B2) e de fuga, sem empurrar NUKE.
    const { runBotlab } = require('../scripts/botlab.js');
    const res = await runBotlab({ bots: 4, difficulty: 'hard,hard,hard,hard', chars: 'neve,neve,neve,neve', rounds: 4, seed: 5, quiet: true });
    const ev = res.events;
    const pushes = ev.filter((e) => e.t === 'push');
    const pressEv = ev.filter((e) => e.t === 'ability' && e.char === 'neve' && e.ok && e.why === 'abater' && e.planPress === 1);
    const nukePush = pushes.filter((e) => {
      const ex = ev.find((x) => x.t === 'explode' && x.bomb === e.bomb);
      return ex && ex.kind === 'nuke';
    });
    assert(res.summary.roundsPlayed >= 1 && pushes.length > 0 && pressEv.length > 0 && nukePush.length === 0 &&
      pushes.every((e) => e.id != null && e.bomb != null && Array.isArray(e.from) && Array.isArray(e.to)),
      `Neve empurrão (botlab seed 5, 4× Neve difícil): ${pushes.length} empurrão(ões) do Neve, ${pressEv.length} plano(s) B2 (abater com empurrão) e 0 empurrão de NUKE`);
  }

  // --- Humano Neve × NUKE (mesma regra do servidor: nearbyBomb pula NUKE; aviso NUKE_IMMUNE sem gastar/recarregar) ---
  {
    const room = S.createRoom('H' + (++seqRoom), {});
    const neve = S.addHuman(room, 'humneve00001', 'Neve', null, 'neve');
    const outro = S.addHuman(room, 'humoutro0001', 'Outro', null, 'robo');
    S.startRound(room, NOW0 - 5000);
    room.map = emptyMap(); room.bombs = []; room.flames = []; room.fx = []; room.devTrace = [];
    put(neve, 5, 5); put(outro, 13, 11); neve.dir = 4;
    const now = NOW0 + 1000;
    const nuke = addBomb(room, outro, now - 300, 'nuke', 6, 5, 6.5 * T, 5.5 * T);
    const pavio = nuke.explodeAt;
    const res = S.useAbility(room, neve, { dir: 4 }, now);
    assert(
      res && res.ok === false && res.code === 'NUKE_IMMUNE' && res.msg === 'Não dá para congelar a bomba nuclear.',
      'NUKE (Neve humano, só NUKE ao alcance): recusa com NUKE_IMMUNE e o aviso "Não dá para congelar a bomba nuclear."'
    );
    assert(
      nuke.explodeAt === pavio && nuke.frozenUntil === 0 && nuke.frozenBy == null && neve.frozenBombId === 0 &&
        neve.abilityReadyAt === 0 && !room.fx.some((f) => f.k === 'freeze'),
      'NUKE (Neve humano): pavio e posição intactos, sem frozenUntil, sem travar frozenBombId, sem recarga e sem fx de congelamento'
    );
    // Com uma bomba comum vizinha além da NUKE, o Toque Congelante pula a NUKE e congela a comum.
    const comum = addBomb(room, outro, now - 300, 'default', 5, 6);
    const res2 = S.useAbility(room, neve, { dir: 4 }, now);
    assert(
      res2 && res2.ok === true && comum.frozenUntil === now + S.CHARS.neve.freezeMs && comum.explodeAt === now + S.CHARS.neve.freezeMs &&
        neve.frozenBombId === comum.id && nuke.frozenUntil === 0 && nuke.explodeAt === pavio && room.fx.some((f) => f.k === 'freeze' && f.id === comum.id),
      'NUKE (Neve humano): com NUKE na frente e bomba comum vizinha, o Toque Congelante pula a NUKE e congela a comum'
    );
  }

  // --- Fuga: caixa encostada numa vizinha perigosa com a casa atual segura ---
  // Regressão do caso visto in-game com precision=1: parado na fronteira entre
  // duas casas, o BFS antigo só olhava os vizinhos e o fallback atravessava a
  // fronteira de volta — o bot oscilava entre as duas casas até o fogo chegar.
  {
    const fr = S.createRoom('FLEE1', { visibility: 'private', allowSpectators: false });
    fr.map = Array.from({ length: S.ROWS }, () => Array(S.COLS).fill(S.T_EMPTY));
    fr.bombs = [];
    const now = 50000;
    const dg = Array.from({ length: S.ROWS }, () => new Float64Array(S.COLS).fill(Infinity));
    dg[11][13] = now + 2000; // vizinha de baixo (13,11) vai queimar; (13,10) está segura
    const CC = (c) => (c + 0.5) * S.TILE;
    const pBot = { char: 'neve', cx: 13, cy: 10, x: CC(13) - 24, y: CC(10) + 1, speed: 0 };
    const f1 = S.botFleePath(fr, pBot, now, dg);
    assert(f1.safe === true && f1.cells.length === 1 && f1.cells[0].x === 13 && f1.cells[0].y === 10 && f1.firstDir === 4,
      'fuga: com a caixa encostada numa vizinha perigosa e a casa atual segura, volta ao centro da própria casa (não oscila na fronteira)');
    const f2 = S.botFleePath(fr, { ...pBot, x: CC(13), y: CC(10) }, now, dg);
    assert(f2.safe === true && f2.cells.length === 0, 'fuga: já no centro da casa segura fica parado (caminho vazio)');
    const dgBad = Array.from({ length: S.ROWS }, () => new Float64Array(S.COLS).fill(Infinity));
    dgBad[10][13] = now + 500; // agora a própria casa vai queimar
    const f3 = S.botFleePath(fr, pBot, now, dgBad);
    assert(f3.safe === true && f3.cells.length >= 1 && !(f3.cells[0].x === 13 && f3.cells[0].y === 10),
      'fuga: com a própria casa prestes a queimar, o caminho sai para outra casa');
  }

  // --- Bomba congelada empurrada pelo Neve: o centro visual (ex/ey) acompanha a casa nova ---
  // Regressão do bug "bloco de bomba sem colisão": depois do empurrão, o snapshot
  // continuava mandando ex/ey da casa antiga (centro gravado no plantio), então o
  // cliente desenhava o bloco na casa antiga (onde não havia mais colisão) e o
  // Neve parecia atravessá-lo ao entrar na casa liberada.
  {
    const room = S.createRoom('PUSH' + (++seqRoom), {});
    const neve = S.addHuman(room, 'hpush0000001', 'Neve', null, 'neve');
    const outro = S.addHuman(room, 'hpush0000002', 'Outro', null, 'robo');
    S.startRound(room, NOW0 - 5000);
    room.map = emptyMap(); room.bombs = []; room.flames = []; room.fx = [];
    const now = NOW0 + 2000;
    put(neve, 4, 5); put(outro, 1, 1);
    const b = addBomb(room, outro, now - 300, 'default', 3, 5);
    neve.abilityReadyAt = 0;
    const fr = S.useAbility(room, neve, { dir: 3 }, now);
    assert(fr && fr.ok === true && b.frozenUntil > now, 'empurrão: Toque Congelante congela a bomba comum vizinha em (3,5)');
    // Encosta o Neve na borda direita da bomba (como o cliente faz ao andar contra ela) e empurra para a esquerda.
    neve.x = 4 * T - 13 + 2; neve.y = (5 + 0.5) * T; neve.cx = 4; neve.cy = 5;
    const before = S.snapshot(room, now + 10).bombs.find((x) => x.id === b.id);
    const push = S.tryPushFrozenBomb(room, neve, 3, now + 10);
    const after = S.snapshot(room, now + 20).bombs.find((x) => x.id === b.id);
    assert(before && before.ex === 3.5 * T && before.ey === 5.5 * T && push && push.ok === true && push.changed === true &&
      b.x === 2 && b.y === 5 && b.ex === 2.5 * T && b.ey === 5.5 * T &&
      after && after.x === 2 && after.y === 5 && after.ex === 2.5 * T && after.ey === 5.5 * T,
      'empurrão: bomba congelada movida de (3,5) para (2,5) tem x/y e centro visual ex/ey no centro da casa nova (snapshot acompanha)');
    const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'game.js'), 'utf8');
    const centerFn = (gameSrc.match(/function bombCenterPx\(b\) \{[\s\S]*?\n  \}/) || [''])[0];
    assert(/kind === 'nuke'/.test(centerFn) && /\(b\.x \+ 0\.5\) \* TILE/.test(centerFn) && /\(b\.y \+ 0\.5\) \* TILE/.test(centerFn),
      'empurrão: no cliente, bombCenterPx só usa ex/ey do NUKE; bomba comum é sempre desenhada no centro da casa atual (x,y)');
  }

  // --- v1.6: empurrão por geometria da caixa (regressão do bug "não empurra
  // encostado de lado/quina"). Antes a bomba era procurada pela casa do centro
  // + 1 na direção; com o Boneco de Neve encostado de lado numa bomba (centro
  // na casa diagonal), a caixa ficava bloqueada mas o empurrão não saía.
  {
    const mk = () => {
      const room = S.createRoom('PUSHG' + (++seqRoom), {});
      const neve = S.addHuman(room, 'hpushg000001', 'Neve', null, 'neve');
      const outro = S.addHuman(room, 'hpushg000002', 'Outro', null, 'robo');
      S.startRound(room, NOW0 - 5000);
      room.map = emptyMap(); room.bombs = []; room.flames = []; room.fx = [];
      put(outro, 1, 1);
      const now = NOW0 + 2000;
      const b = addBomb(room, outro, now - 300, 'default', 6, 5);
      b.frozenUntil = now + 5000; b.explodeAt = now + 5000; b.nextPushAt = 0;
      neve.dir = 4;
      return { room, neve, b, now };
    };
    // Lado esquerdo da bomba (6,5), caixa encostada e sobreposta só 5 px na
    // vertical: centro do Neve na casa (5,4) — diagonal da bomba.
    {
      const { room, neve, b, now } = mk();
      neve.x = 6 * T - 13 - 0.5; neve.y = 5 * T - 8; // caixa encosta no lado esquerdo e sobrepõe 5 px do topo da bomba; centro na linha 4
      neve.cx = Math.floor(neve.x / T); neve.cy = Math.floor(neve.y / T);
      assert(neve.cx === 5 && neve.cy === 4, 'regressão v1.6: Neve encostado no lado esquerdo da bomba fica com o centro na casa diagonal (5,4)');
      const push = S.tryPushFrozenBomb(room, neve, 4, now + 10);
      assert(push && push.ok === true && b.x === 7 && b.y === 5, 'regressão v1.6: encostado de lado (centro na diagonal) empurra a bomba congelada para a direita (6,5 → 7,5)');
    }
    // Quina inferior esquerda da bomba: centro do Neve na casa (5,6), caixa
    // sobrepõe 4 px na horizontal e empurra para cima.
    {
      const { room, neve, b, now } = mk();
      neve.x = 6 * T - 9; neve.y = 6 * T; // x=279 (casa 5), y=288 (casa 6)
      neve.cx = Math.floor(neve.x / T); neve.cy = Math.floor(neve.y / T);
      assert(neve.cx === 5 && neve.cy === 6, 'regressão v1.6: Neve encostado na quina inferior esquerda fica com o centro na casa diagonal (5,6)');
      const push = S.tryPushFrozenBomb(room, neve, 1, now + 10);
      assert(push && push.ok === true && b.x === 6 && b.y === 4, 'regressão v1.6: encostado na quina (centro na diagonal) empurra a bomba congelada para cima (6,5 → 6,4)');
    }
    // Longe da bomba (mesma casa do centro + direção, mas sem encostar) e
    // empurrando para o lado oposto não empurra.
    {
      const { room, neve, b, now } = mk();
      put(neve, 5, 5);
      const far = S.tryPushFrozenBomb(room, neve, 4, now + 10);
      const away = S.tryPushFrozenBomb(room, neve, 3, now + 20);
      assert((!far || !far.ok) && (!away || !away.ok) && b.x === 6 && b.y === 5, 'regressão v1.6: sem encostar na caixa (ou empurrando para longe da bomba) não há empurrão');
    }
  }

  // --- Colisão: bomba sob os pés pode ser deixada, mas não reatravessada encostando a caixa ---
  // Regressão do buraco do "ignore": com a caixa ainda cobrindo a casa da bomba
  // (ex.: acabou de sair da própria bomba e parou com o centro na casa vizinha),
  // o passo de volta era aceito e o jogador atravessava a bomba inteira.
  {
    const room = S.createRoom('ESC' + (++seqRoom), {});
    const robo = S.addHuman(room, 'hesc00000001', 'Robo', null, 'robo');
    S.addHuman(room, 'hesc00000002', 'Outro', null, 'robo');
    S.startRound(room, NOW0 - 5000);
    room.map = emptyMap(); room.bombs = []; room.flames = []; room.fx = [];
    const ws = { roomCode: room.code, pid: robo.id, role: 'player', readyState: 1, send() {} };
    robo.ws = ws;
    const move = (seq, x, y, dir, at) => S.handleMessage(ws, { t: 'move', seq, x, y, dir }, at);
    const now = NOW0 + 2000;
    put(robo, 3, 5);
    addBomb(room, robo, now - 100, 'default', 3, 5);
    move(1, 170, 264, 4, now);
    assert(robo.x === 170, 'colisão: bomba sob os pés deixa sair andando para a direita');
    robo.x = 194.5; robo.cx = 4;
    move(2, 193, 264, 3, now + 30);
    assert(robo.x === 194.5, 'colisão: com a caixa encostada na casa da bomba (x=194,5) o passo de volta para dentro é recusado');
    move(3, 196, 264, 4, now + 60);
    assert(robo.x === 196, 'colisão: o mesmo jogador continua livre para se afastar da bomba');
    robo.char = 'neve';
    room.bombs[0].frozenUntil = now + 1000;
    robo.x = 194.5; robo.cx = 4;
    move(4, 193, 264, 3, now + 90);
    assert(robo.x === 194.5, 'colisão: bomba congelada/Neve também não é atravessada quando a caixa só encosta na casa dela');
  }

  // --- Fuga sem rota 100% segura (fallback): sem oscilar nem parar na fronteira ---
  {
    const mk = () => {
      const room = S.createRoom('FB' + (++seqRoom), {});
      room.map = emptyMap();
      room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
      room.devTrace = [];
      return room;
    };
    const dgAll = (v) => Array.from({ length: S.ROWS }, () => new Float64Array(S.COLS).fill(v));
    const CC = (c) => (c + 0.5) * T;
    const pAt = (x, y, ox = 0, oy = 0) => ({ char: 'robo', cx: x, cy: y, x: CC(x) + ox, y: CC(y) + oy, speed: 0 });
    const now = NOW0 + 1000;
    // (1) Corredor de duas casas com o mesmo prazo e sem saída: fica parado nas duas.
    {
      const room = mk();
      for (const [x, y] of [[9, 10], [10, 9], [10, 11], [11, 9], [11, 11], [12, 10]]) wall(room, x, y);
      const dg = dgAll(now + 1500);
      const fA = S.botFleePath(room, pAt(10, 10), now, dg);
      const fB = S.botFleePath(room, pAt(11, 10), now, dg);
      assert(fA.safe === false && fA.cells.length === 0 && fA.firstDir === 0 &&
        fB.safe === false && fB.cells.length === 0 && fB.firstDir === 0,
        'fuga (fallback): duas casas vizinhas com o mesmo prazo e sem saída → fica parado nas duas (não oscila A↔B)');
    }
    // (2) Curva do corredor: o primeiro passo tem o mesmo prazo da casa atual, mas
    // abre numa casa melhor — continua andando até ela e para lá.
    {
      const room = mk();
      for (const [x, y] of [[9, 10], [10, 9], [10, 11], [10, 12], [11, 11], [12, 10], [12, 9], [11, 8], [12, 11], [11, 12]]) wall(room, x, y);
      const dg = dgAll(now + 1500);
      dg[9][11] = now + 3300;
      const fA = S.botFleePath(room, pAt(10, 10), now, dg);
      const fB = S.botFleePath(room, pAt(11, 10), now, dg);
      const fC = S.botFleePath(room, pAt(11, 9), now, dg);
      assert(fA.safe === false && fA.firstDir === 4 && fA.cells.length === 1 && fA.cells[0].x === 11 && fA.cells[0].y === 10 &&
        fB.safe === false && fB.firstDir === 1 && fB.cells.length === 1 && fB.cells[0].x === 11 && fB.cells[0].y === 9 &&
        fC.safe === false && fC.cells.length === 0 && fC.firstDir === 0,
        'fuga (fallback): corredor que faz curva rumo a uma casa melhor continua andando (A→B→C) e para em C, sem congelar no primeiro passo empatado');
    }
    // (3) Sem direção melhor, termina de centralizar em vez de parar atravessado
    // na fronteira (a caixa invadindo a casa vizinha que vai queimar).
    {
      const room = mk();
      for (const [x, y] of [[9, 10], [10, 9], [10, 11], [11, 9], [11, 11], [12, 10]]) wall(room, x, y);
      const dg = dgAll(now + 1500);
      const f = S.botFleePath(room, pAt(10, 10, 20, 0), now, dg);
      assert(f.safe === false && f.cells.length === 1 && f.cells[0].x === 10 && f.cells[0].y === 10 && f.firstDir === 3,
        `fuga (fallback): fora do centro e sem direção melhor, volta ao centro da própria casa (cells=${JSON.stringify(f.cells)}, dir=${f.firstDir})`);
    }
    // (4) Beco sem saída como último recurso: é a única casa fora da explosão.
    {
      const room = mk();
      for (const [x, y] of [[10, 7], [12, 7], [10, 8], [12, 8], [10, 9], [12, 9], [10, 10], [12, 10]]) wall(room, x, y);
      const dg = dgAll(now + 1900);
      dg[10][11] = now + 3300;
      const f = S.botFleePath(room, pAt(11, 9), now, dg);
      assert(f.safe === false && f.firstDir === 2 && f.cells.length === 1 && f.cells[0].x === 11 && f.cells[0].y === 10,
        `fuga (fallback): beco sem saída com mais prazo é aceito como último recurso quando nenhuma outra direção escapa (cells=${JSON.stringify(f.cells)}, dir=${f.firstDir})`);
    }
  }

  // --- Robô Supercharged: imunidade a bombas comuns só até o efeito acabar ---
  {
    const { room, enemy } = makeRoom('robo');
    const now = NOW0 + 1000;
    put(enemy, 2, 2);
    room.bombs = []; room.flames = [];
    S.applySupercharged(room, enemy, 0.5, now);
    const until = enemy.superchargedUntil;
    const b1 = addBomb(room, enemy, now - 100, 'default', 5, 5);
    b1.explodeAt = until - 200; b1.range = 1;
    const b2 = addBomb(room, enemy, now - 100, 'default', 9, 9);
    b2.explodeAt = until + 1000; b2.range = 1;
    const b3 = addBomb(room, enemy, now - 100, 'default', 3, 3);
    b3.explodeAt = until; b3.range = 1;
    const dg = S.dangerMap(room, null, now, enemy);
    assert(until > now + 500 && S.isSupercharged(enemy, until - 200) && !S.isSupercharged(enemy, until) &&
      dg[5][5] === Infinity && dg[9][9] === until + 1000 && dg[3][3] === until,
      `Robô Supercharged: bomba comum explodindo depois do fim do efeito (ou exatamente no fim) continua sendo perigo no dangerMap; só a que explode antes é ignorada (${dg[5][5]}, ${dg[9][9] - now}, ${dg[3][3] - now} vs until=${until - now})`);
  }

  // --- /healthz: precisão efetiva + override ARENA_BOT_PRECISION (clamp/inválido) ---
  const mainHealth = await (await fetch(BASE + '/healthz')).json();
  assert(
    mainHealth.botPrecision && mainHealth.botPrecision.easy === 0.35 && mainHealth.botPrecision.medium === 0.6 && mainHealth.botPrecision.hard === 0.8 &&
      mainHealth.botPrecisionOverride === null,
    '/healthz sem override expõe botPrecision {easy:0.35, medium:0.60, hard:0.80} e botPrecisionOverride null'
  );
  await withTestServer(3991, { ARENA_BOT_PRECISION: '0.5' }, async ({ health }) => {
    assert(health.botPrecision.easy === 0.5 && health.botPrecision.medium === 0.5 && health.botPrecision.hard === 0.5 && health.botPrecisionOverride === 0.5,
      'ARENA_BOT_PRECISION=0.5 aplica 0.5 aos três níveis e aparece em botPrecisionOverride');
  });
  await withTestServer(3991, { ARENA_BOT_PRECISION: '7' }, async ({ health }) => {
    assert(health.botPrecision.easy === 1 && health.botPrecision.hard === 1 && health.botPrecisionOverride === 1,
      'ARENA_BOT_PRECISION acima de 1 é limitado a 1 (clamp)');
  });
  await withTestServer(3991, { ARENA_BOT_PRECISION: '-2' }, async ({ health }) => {
    assert(health.botPrecision.easy === 0 && health.botPrecision.hard === 0 && health.botPrecisionOverride === 0,
      'ARENA_BOT_PRECISION negativo é limitado a 0 (clamp)');
  });
  await withTestServer(3991, { ARENA_BOT_PRECISION: 'abc' }, async ({ health }) => {
    assert(health.botPrecision.easy === 0.35 && health.botPrecision.medium === 0.6 && health.botPrecision.hard === 0.8 && health.botPrecisionOverride === null,
      'ARENA_BOT_PRECISION inválido é ignorado e valem os defaults 0.35/0.60/0.80');
  });
}

// [18] v1.6: regras compartilhadas (cronograma derivado do tempo limite),
// registro de mapas (fonte única de tema/assets) e rotas /shared + /api/maps.
async function testV16SharedRulesAndMaps() {
  console.log('\n[18] v1.6: regras compartilhadas, cronograma por tempo limite, mapas e assets');
  const RULES = require('../shared/rules.js');
  const MAPS = require('../shared/maps.js');
  assert(
    Array.isArray(RULES.TIME_LIMIT_OPTIONS_SEC) && RULES.TIME_LIMIT_OPTIONS_SEC.join(',') === '90,120,150,180' &&
      RULES.DEFAULT_TIME_LIMIT_SEC === 90 && RULES.SHRINK_RINGS === 4 && RULES.SHRINK_W === 5 && RULES.SHRINK_H === 5 &&
      !('ARENA_MIN_FREE_CELLS' in RULES) && !('GEM_WARN_MS' in RULES) && !('buildEventTimes' in RULES) &&
      !('WALL_WARN_MS' in RULES) && !('WALL_CADENCE_MS' in RULES) && !('WALL_END_GUARD_MS' in RULES),
    'shared/rules.js: opções 90–180 s (passo 30 s, padrão 90 = 1:30, sem 1:00), 4 anéis até 5×5; removidos ARENA_MIN_FREE_CELLS, GEM_* e buildEventTimes; nenhuma constante de paredes azuis (v1.8.0)'
  );
  const cleaned = [60, 90, 120, 150, 180].map((s) => RULES.cleanTimeLimitSec(s));
  const invalids = [0, 30, 59, 61, 200, 3600, -10, null, undefined, 'abc', NaN].map((v) => RULES.cleanTimeLimitSec(v));
  assert(
    cleaned.join(',') === '90,90,120,150,180' && invalids.every((v) => v === 90),
    'cleanTimeLimitSec aceita só 90/120/150/180 (60 cai no padrão 90) e cai no padrão 90 (1:30) para qualquer outro valor'
  );
  let schedOk = true;
  let schedWhy = '';
  for (const sec of RULES.TIME_LIMIT_OPTIONS_SEC) {
    const T = sec * 1000;
    const sc = RULES.buildRoundSchedule(T);
    const interval = (sc.shrinkEndAt - sc.shrinkStartAt) / (RULES.SHRINK_RINGS - 1);
    const preview = Math.max(1000, Math.min(10000, Math.floor(interval / 2)));
    if (
      sc.limitMs !== T || sc.shrinkStartAt !== Math.round(T / 3) || sc.shrinkEndAt !== Math.round((2 * T) / 3) ||
      sc.shrinkTimes.length !== RULES.SHRINK_RINGS || sc.shrinkTimes[0] !== Math.round(T / 3) ||
      sc.shrinkTimes[sc.shrinkTimes.length - 1] !== Math.round((2 * T) / 3) ||
      sc.shrinkPreviewMs !== preview || sc.shrinkBlinkMs !== 3000 ||
      'wallPlacements' in sc || 'wallStartAt' in sc || 'wallWarnMs' in sc || 'wallCadenceMs' in sc
    ) {
      schedOk = false;
      schedWhy = `T=${sec}s → ${JSON.stringify(sc)}`;
    }
  }
  assert(schedOk, 'buildRoundSchedule deriva tudo de T: anéis de T/3 a 2T/3, prévia min(10 s, intervalo/2), sem campos de paredes azuis (v1.7.1)' + (schedOk ? '' : ' — ' + schedWhy));
  const sc90 = RULES.buildRoundSchedule(90000);
  assert(
    sc90.shrinkTimes.join(',') === '30000,40000,50000,60000' && sc90.shrinkPreviewMs === 5000 &&
      RULES.formatClock(90000) === '1:30' && RULES.formatClock(65000) === '1:05' && RULES.formatClock(0) === '0:00',
    'tempo padrão 1:30: anéis em 30/40/50/60 s (prévia 5 s, pisca 3 s)'
  );
  const sc180 = RULES.buildRoundSchedule(180000);
  assert(
    sc180.shrinkTimes.join(',') === '60000,80000,100000,120000' && sc180.shrinkPreviewMs === 10000,
    'opção 3:00: anéis em 60/80/100/120 s (prévia 10 s, pisca 3 s)'
  );
  // v1.6.1: 1:00 deixou de existir; 60 s cai no padrão 1:30.
  assert(RULES.cleanTimeLimitSec(60) === 90 && !RULES.TIME_LIMIT_OPTIONS_SEC.includes(60), 'v1.6.1: opção de 1:00 removida (60 s cai no padrão 1:30)');

  // Registro de mapas: fonte única de tema e assets; arquivos existem e são JPG.
  const maps = MAPS.listMaps();
  const vol = MAPS.getMap('arena-voltaica');
  const themeJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'arena-voltaica', 'theme.json'), 'utf8'));
  let assetsOk = true;
  for (const key of ['thumb', 'lobbyBg', 'matchUltrawide', 'matchPortrait']) {
    const rel = vol.assets && vol.assets[key];
    const url = MAPS.assetUrl(vol, key);
    const file = rel && path.join(__dirname, '..', 'public', 'assets', 'maps', 'arena-voltaica', rel);
    if (!rel || !/\.jpg$/.test(rel) || url !== '/assets/maps/arena-voltaica/' + rel || !fs.existsSync(file) || fs.statSync(file).size < 10000) assetsOk = false;
    if (!themeJson.assets || themeJson.assets[key] !== rel) assetsOk = false;
  }
  // v1.8.0: Raio da Arena Voltaica — constantes e cronograma (buildBoltSchedule).
  const bolt1 = RULES.buildBoltSchedule(90000);
  const bolt2 = RULES.buildBoltSchedule(120000);
  const bolt3 = RULES.buildBoltSchedule(60000);
  const boltTimes1 = bolt1.strikes.map((s) => s.at);
  let boltOk = true;
  let boltWhy = '';
  for (const sec of RULES.TIME_LIMIT_OPTIONS_SEC) {
    const T = sec * 1000;
    const sc = RULES.buildBoltSchedule(T);
    if (sc.firstMarkAt !== T / 4) { boltOk = false; boltWhy = 'firstMark ' + sec; }
    let prev = sc.firstMarkAt;
    for (let i = 0; i < sc.strikes.length; i++) {
      const s = sc.strikes[i];
      // g(n) = max(2 s, 5 s×0,8^(n−1)) é o intervalo DEPOIS do n-ésimo impacto;
      // o vão entre o impacto i (0-based) e o anterior usa o g(i) (potência do anterior).
      const g = Math.max(RULES.BOLT_MIN_INTERVAL_MS, RULES.BOLT_BASE_INTERVAL_MS * Math.pow(RULES.BOLT_INTERVAL_DECAY, Math.max(0, i - 1)));
      const expP = Math.max(RULES.BOLT_MIN_INTERVAL_MS / RULES.BOLT_BASE_INTERVAL_MS, Math.pow(RULES.BOLT_INTERVAL_DECAY, i));
      if (i === 0 && s.at !== T / 4 + 2000) { boltOk = false; boltWhy = 'first at ' + sec; }
      if (i > 0 && Math.abs((s.at - prev) - Math.round(g * 1000) / 1000) > 1e-6) { boltOk = false; boltWhy = 'gap ' + sec + ' #' + i + ' ' + (s.at - prev) + ' vs ' + g; }
      if (Math.abs(s.potency - Math.round(expP * 1e6) / 1e6) > 1e-9) { boltOk = false; boltWhy = 'pot ' + sec + ' #' + i; }
      if (s.markAt !== s.at - 2000) { boltOk = false; boltWhy = 'mark ' + sec + ' #' + i; }
      prev = s.at;
    }
    if (sc.strikes[sc.strikes.length - 1].at > T - 3000 + 1e-9) { boltOk = false; boltWhy = 'guard ' + sec; }
  }
  assert(
    RULES.BOLT_WARN_MS === 2000 && RULES.BOLT_BASE_INTERVAL_MS === 5000 && RULES.BOLT_MIN_INTERVAL_MS === 2000 && RULES.BOLT_INTERVAL_DECAY === 0.8 &&
      RULES.BOLT_END_GUARD_MS === 3000 && RULES.BOLT_BASE_SUPERCHARGED_MS === 6000 && RULES.BOLT_ROBOT_CD_MS === 12000 && RULES.BOLT_SPEED_BONUS === 1.5 &&
      RULES.BOLT_CD_REDUCTION === 0.3 && RULES.BOLT_STUN_MS === 1000 && RULES.BOLT_SHOCK_MS === 3000 && RULES.BOLT_SHOCK_SLOW === 0.5 &&
      RULES.BOLT_HARD_STUN_MS === 2000 && RULES.BOLT_HARD_SHOCK_MS === 5000 && RULES.BOLT_HARD_INTERVAL_DECAY === 0.6 &&
      !('BOLT_WEAK_BELOW' in RULES) && RULES.NUKE_DAZE_MS === 3000 && RULES.NUKE_DAZE_MIN === 0.01 && RULES.NUKE_DAZE_MAX === 0.2 && !('GEM_WARN_MS' in RULES),
    'v1.8.0: constantes do Raio (aviso 2 s, intervalo base 5 s, piso 2 s, decaimento 0,8, guarda 3 s, Supercharged 6 s, CD fixo do Robô para receber raio 12 s, +150%/s, −30% CD, Shock 1 s/3 s/−50%, modo difícil stun 2 s / lentidão 5 s / decaimento 0,6, sem BOLT_WEAK_BELOW) e do Atordoamento (3 s, 1%–20%)'
  );
  assert(
    boltOk && bolt1.firstMarkAt === 22500 && bolt1.strikes.length === 28 &&
      bolt1.strikes[0].at === 24500 && bolt1.strikes[0].potency === 1 &&
      bolt1.strikes[1].at === 29500 && bolt1.strikes[1].potency === 0.8 &&
      bolt1.strikes[4].at === 39260 && Math.abs(bolt1.strikes[4].potency - 0.4096) < 1e-9 &&
      bolt1.strikes[5].at === 41308 && bolt1.strikes[5].potency === 0.4 &&
      boltTimes1.slice(6).join(',') === '43308,45308,47308,49308,51308,53308,55308,57308,59308,61308,63308,65308,67308,69308,71308,73308,75308,77308,79308,81308,83308,85308' &&
      bolt2.strikes.length === 40 && bolt3.strikes.length === 17 && bolt1.strikes[27].at === 85308,
    'v1.8.0: buildBoltSchedule — T/4 marca, +2 s impacta, g(n)=max(2 s, 5 s×0,8^(n−1)), piso 40%; 1:30 → 28 raios (1º 24,5 s, 6º 41,308 s, 7º–28º de 43,308 a 85,308 s), 1:00 → 17, 2:00 → 40; último ≤ T−3 s' + (boltOk ? '' : ' — ' + boltWhy)
  );
  // v1.9: Rajada de Vento (evento especial `meadow-gust` de Campos Gramados):
  // constantes e cronograma aleatório (rng injetável).
  const gustMin = RULES.buildGustSchedule(90000, () => 0);
  const gustMax = RULES.buildGustSchedule(90000, () => 0.999999);
  const gustMid = RULES.buildGustSchedule(180000, () => 0.5);
  let gustOk = true;
  let gustWhy = '';
  for (const sec of RULES.TIME_LIMIT_OPTIONS_SEC) {
    const T = sec * 1000;
    for (const rng of [() => 0, () => 0.25, () => 0.5, () => 0.75, () => 0.999999]) {
      const sc = RULES.buildGustSchedule(T, rng);
      const firstAt = Math.max(RULES.GUST_FIRST_MIN_MS, Math.round(T * RULES.GUST_FIRST_FRAC));
      if (sc.firstAt !== firstAt) { gustOk = false; gustWhy = 'firstAt ' + sec; }
      if (!sc.gusts.length) { gustOk = false; gustWhy = 'vazio ' + sec; }
      if (sc.gusts[0] && sc.gusts[0].startAt !== firstAt) { gustOk = false; gustWhy = 'first ' + sec; }
      for (let i = 0; i < sc.gusts.length; i++) {
        const g = sc.gusts[i];
        if (g.endAt - g.startAt !== g.durationMs) { gustOk = false; gustWhy = 'dur ' + sec + ' #' + i; }
        if (!(g.durationMs >= RULES.GUST_MIN_DURATION_MS && g.durationMs <= RULES.GUST_MAX_DURATION_MS)) { gustOk = false; gustWhy = 'durfaixa ' + sec + ' #' + i; }
        if (!(g.speed >= RULES.GUST_SPEED_MIN - 1e-9 && g.speed <= RULES.GUST_SPEED_MAX + 1e-9)) { gustOk = false; gustWhy = 'speed ' + sec + ' #' + i; }
        if (!(g.power >= 0 && g.power <= 1)) { gustOk = false; gustWhy = 'power ' + sec + ' #' + i; }
        if (g.endAt > T - RULES.GUST_END_GUARD_MS) { gustOk = false; gustWhy = 'guard ' + sec + ' #' + i; }
        if (i > 0) {
          const gap = g.startAt - sc.gusts[i - 1].endAt;
          if (gap < RULES.GUST_MIN_GAP_MS - 1 || gap > RULES.GUST_MAX_GAP_MS + 1) { gustOk = false; gustWhy = 'gap ' + sec + ' #' + i + ' ' + gap; }
        }
      }
    }
  }
  assert(
    RULES.GUST_DIR === -1 && RULES.GUST_FIRST_FRAC === 0.12 && RULES.GUST_FIRST_MIN_MS === 5000 &&
      RULES.GUST_MIN_GAP_MS === 5000 && RULES.GUST_MAX_GAP_MS === 9000 &&
      RULES.GUST_MIN_DURATION_MS === 2600 && RULES.GUST_MAX_DURATION_MS === 4200 && RULES.GUST_END_GUARD_MS === 3000 &&
      RULES.GUST_SPEED_MIN === 0.06 && RULES.GUST_SPEED_MAX === 0.10 && RULES.GUST_ENVELOPE_MS === 900 &&
      RULES.GUST_SCENE_LEAD_MS === 2000 && RULES.GUST_SCENE_RELEASE_MS === 2000 && RULES.GUST_SCENE_PEAK === 2 &&
      typeof RULES.gustEnvelope === 'function' && typeof RULES.gustSceneEnvelope === 'function' &&
      RULES.gustSceneEnvelope(14199, 16200, 18800) === 0 && RULES.gustSceneEnvelope(14200, 16200, 18800) === 0 &&
      RULES.gustSceneEnvelope(15200, 16200, 18800) === 0.5 && RULES.gustSceneEnvelope(16200, 16200, 18800) === 1 &&
      RULES.gustSceneEnvelope(17500, 16200, 18800) === 1 && RULES.gustSceneEnvelope(18800, 16200, 18800) === 1 &&
      RULES.gustSceneEnvelope(19800, 16200, 18800) === 0.5 && RULES.gustSceneEnvelope(20800, 16200, 18800) === 0 &&
      RULES.gustSceneEnvelope(20801, 16200, 18800) === 0 && RULES.gustSceneEnvelope(0, 0, 0) === 1 &&
      RULES.gustSceneEnvelope(1000, 2000, 1000) === 0 &&
      RULES.gustEnvelope(0, 2600) === 0 && RULES.gustEnvelope(2600, 2600) === 0 &&
      RULES.gustEnvelope(900, 2600) === 1 && RULES.gustEnvelope(1300, 2600) === 1 && RULES.gustEnvelope(1700, 2600) === 1 &&
      Math.abs(RULES.gustEnvelope(450, 2600) - 0.5) < 1e-9 && Math.abs(RULES.gustEnvelope(2600 - 450, 2600) - 0.5) < 1e-9 &&
      Math.abs(RULES.gustEnvelope(100, 2000) - (() => { const u = 100 / 700; return u * u * (3 - 2 * u); })()) < 1e-9 &&
      RULES.gustEnvelope(0, 0) === 0 && RULES.gustEnvelope(-100, 2600) === 0 && RULES.gustEnvelope(3000, 2600) === 0 &&
      (() => { let acc = 0; for (let t = 0.5; t < 2600; t += 1) acc += RULES.gustEnvelope(t, 2600); return Math.abs(acc - 1700) < 2; })() &&
      (() => { let acc = 0; for (let t = 0.5; t < 4200; t += 1) acc += RULES.gustEnvelope(t, 4200); return Math.abs(acc - 3300) < 2; })() &&
      (() => { let acc = 0; for (let t = 0.5; t < 2000; t += 1) acc += RULES.gustEnvelope(t, 2000); return Math.abs(acc - 1300) < 2; })() &&
      gustOk && gustMin.firstAt === 10800 && gustMin.gusts.length === 10 &&
      gustMin.gusts[0].startAt === 10800 && gustMin.gusts[0].endAt === 13400 && gustMin.gusts[0].durationMs === 2600 &&
      gustMin.gusts[0].speed === 0.06 && gustMin.gusts[0].power === 0 && gustMin.gusts[1].startAt === 18400 &&
      gustMax.gusts.length === 6 && gustMax.gusts[0].durationMs === 4200 && gustMax.gusts[0].speed === 0.1 && gustMax.gusts[0].power === 1 &&
      gustMax.gusts[5].endAt === 81000 && gustMid.gusts.length === 15 && gustMid.gusts[0].startAt === 21600 &&
      typeof RULES.buildGustSchedule(90000) === 'object' && RULES.buildGustSchedule(90000).gusts.length >= 3 &&
      (() => {
        let k = 0;
        const seq = [0.1, 0.9, 0.3, 0.6, 0.4, 0.8, 0.2, 0.7];
        const a = RULES.buildGustSchedule(90000, () => seq[(k++) % seq.length]);
        const b = RULES.buildGustSchedule(90000, () => 0.5);
        return JSON.stringify(a.gusts) !== JSON.stringify(b.gusts) && a.gusts.length >= 3;
      })(),
    'v1.9: Rajada de Vento — constantes (direção -1, 1ª em max(5 s, 12% de T), duração 2,6–4,2 s, intervalo 5–9 s, pico 0,06–0,10 px/ms, envelope suave de 0,9 s — 0 no início/fim, smoothstep até 1, 1 no platô, deslocamento efetivo speed×(duração−0,9 s) = 102–330 px — e fim ≤ T−3 s), aceleração do cenário (0 até 2 s antes, smoothstep até 0.5 no meio da rampa e 1 no início, platô durante a rajada, 0.5 em 2 s após o fim e 0 no fim da rampa) e buildGustSchedule aleatório (1:30 → 10 rajadas no mínimo / 6 no máximo; 3:00 → 15); ' + (gustOk ? 'ok' : gustWhy)
  );
  const gram = MAPS.getMap('campos-gramados');
  const gramTheme = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'campos-gramados', 'theme.json'), 'utf8'));
  const lab = MAPS.getMap('laboratorio-abandonado');
  const labTheme = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'laboratorio-abandonado', 'theme.json'), 'utf8'));
  const evVol = MAPS.eventFor('arena-voltaica');
  const evGram = MAPS.eventFor('campos-gramados');
  const evLab = MAPS.eventFor('laboratorio-abandonado');
  const volEvents = MAPS.eventsFor('arena-voltaica');
  const gramEvents = MAPS.eventsFor('campos-gramados');
  const labEvents = MAPS.eventsFor('laboratorio-abandonado');
  assert(
    maps.length === 3 && vol && vol.id === 'arena-voltaica' && vol.name === 'Arena Voltaica' && MAPS.DEFAULT_MAP_ID === 'arena-voltaica' &&
      MAPS.cleanMapId('arena-voltaica') === 'arena-voltaica' && MAPS.cleanMapId('nao-existe') === 'arena-voltaica' &&
      MAPS.cleanMapId(null) === 'arena-voltaica' && MAPS.isMapId('arena-voltaica') && MAPS.isMapId('campos-gramados') &&
      MAPS.isMapId('laboratorio-abandonado') && !MAPS.isMapId('nao-existe') &&
      themeJson.id === 'arena-voltaica' && themeJson.name === vol.name &&
      gram && gram.id === 'campos-gramados' && gram.name === 'Campos Gramados' && MAPS.cleanMapId('campos-gramados') === 'campos-gramados' &&
      gramTheme.id === 'campos-gramados' && gramTheme.name === gram.name &&
      lab && lab.id === 'laboratorio-abandonado' && lab.name === 'Laboratório Abandonado' &&
      MAPS.cleanMapId('laboratorio-abandonado') === 'laboratorio-abandonado' &&
      labTheme.id === 'laboratorio-abandonado' && labTheme.name === lab.name &&
      ['thumb', 'lobbyBg', 'matchUltrawide', 'matchPortrait'].every((k) => {
        const rel = gram.assets && gram.assets[k];
        return !!rel && /^[\w-]+\.jpg$/.test(rel) && MAPS.assetUrl(gram, k) === '/assets/maps/campos-gramados/' + rel &&
          !!(gramTheme.assets && gramTheme.assets[k] === rel);
      }) && MAPS.assetUrl(gram, 'thumb') === '/assets/maps/campos-gramados/thumb.jpg' &&
      ['thumb', 'lobbyBg', 'matchUltrawide', 'matchPortrait'].every((k) => {
        const rel = lab.assets && lab.assets[k];
        return !!rel && /^[\w-]+\.jpg$/.test(rel) && MAPS.assetUrl(lab, k) === '/assets/maps/laboratorio-abandonado/' + rel &&
          !!(labTheme.assets && labTheme.assets[k] === rel);
      }) && MAPS.assetUrl(lab, 'thumb') === '/assets/maps/laboratorio-abandonado/thumb.jpg',
    'v1.7.0: shared/maps.js tem 3 mapas (Arena Voltaica padrão + Campos Gramados + Laboratório Abandonado, cada um com arte própria thumb/lobbyBg/matchUltrawide/matchPortrait); ids inválidos caem no padrão; theme.json dos três bate com o registro'
  );
  assert(
    gram.fx && gram.fx.sprites && gram.fx.sprites.butterfly === 'fx/butterfly-sheet.webp' && gram.fx.sprites.pollen === 'fx/pollen-sprite.webp' &&
      vol.fx && vol.fx.sprites && vol.fx.sprites.gemIdle === 'fx/gem-idle-sheet.webp' && vol.fx.sprites.gemCharge === 'fx/gem-charge-sheet.webp' &&
      vol.fx.sprites.gemDischarge === 'fx/gem-discharge-sheet.webp' &&
      vol.fx.sprites.boltArrive === 'fx/bolt-arrive-sheet.webp' && vol.fx.sprites.boltBurst === 'fx/bolt-burst-sheet.webp' &&
      vol.fx.sprites.boltBurstSingle === 'fx/bolt-burst-single-sheet.webp' && vol.fx.sprites.boltMark === 'fx/bolt-mark-sheet.webp' &&
      !('crystal' in vol.fx.sprites) && !('rune' in vol.fx.sprites) &&
      !('crystal' in themeJson.fx.sprites) && !('rune' in themeJson.fx.sprites) &&
      themeJson.fx.sprites.boltMark === 'fx/bolt-mark-sheet.webp' && themeJson.fx.sprites.gemDischarge === 'fx/gem-discharge-sheet.webp' &&
      MAPS.fxAssetUrl(gram, 'fx/pollen-sprite.webp') === '/assets/maps/campos-gramados/fx/pollen-sprite.webp' &&
      MAPS.fxAssetUrl(vol, 'fx/gem-idle-sheet.webp') === '/assets/maps/arena-voltaica/fx/gem-idle-sheet.webp' &&
      MAPS.fxAssetUrl(vol, 'fx/bolt-burst-sheet.webp') === '/assets/maps/arena-voltaica/fx/bolt-burst-sheet.webp' &&
      typeof themeJson.fx.sprites === 'object' && typeof gramTheme.fx.sprites === 'object',
    'v1.8.0: fx.sprites declara os sprites de FX por mapa (Arena Voltaica: gema idle/carga/descarga + boltArrive/boltBurst/boltBurstSingle/boltMark; Campos Gramados: borboleta e pólen), sem crystal/rune, e fxAssetUrl resolve a URL'
  );
  assert(
    assetsOk && vol.arena && vol.arena.floor && vol.arena.wall && vol.arena.wall.mid && vol.arena.brick && vol.arena.brick.top &&
      vol.lobby && vol.lobby.accent && vol.lobby.accentText && vol.lobby.bg && vol.match && vol.match.accent && vol.match.hudSurface,
    'mapa Arena Voltaica tem thumb/lobbyBg/matchUltrawide/matchPortrait em JPG (arquivos reais em public/assets/maps/arena-voltaica) e paletas de arena, lobby e partida'
  );
  assert(
    evVol.kind === 'voltaic-gem' && evVol.name === 'Raio da Arena Voltaica' &&
      !('icon' in evVol) && !('tone' in evVol) && !('pendingLabel' in evVol) && !('nextLabel' in evVol) &&
      MAPS.normalizeEvent({ kind: 'voltaic-gem' }).name === 'Raio da Arena Voltaica' &&
      MAPS.normalizeEvent({ kind: 'voltaic-gem', name: 'Outro' }).name === 'Outro' &&
      vol.fx && vol.fx.ambient === 'storm' && vol.fx.gem && vol.fx.gem.x === 50 && vol.fx.gem.y === 11.5 && vol.fx.gem.portraitY === 12.5 &&
      vol.fx.gem.color === '#ffb23e' && vol.fx.gem.glow === '#a77bff' &&
      evGram && evGram.kind === 'meadow-gust' && evGram.name === 'Rajada de Vento' &&
      !('icon' in evGram) && !('tone' in evGram) && !('pendingLabel' in evGram) && !('nextLabel' in evGram) &&
      MAPS.normalizeEvent({ kind: 'meadow-gust' }).name === 'Rajada de Vento' &&
      MAPS.normalizeEvent({ kind: 'meadow-gust', name: 'Outro Vento' }).name === 'Outro Vento' &&
      MAPS.EVENT_KINDS.join(',') === 'voltaic-gem,meadow-gust,borboleta-ladra,lab-blizzard' &&
      evLab && evLab.kind === 'lab-blizzard' && evLab.name === 'Nevasca no Laboratório' &&
      MAPS.normalizeEvent({ kind: 'lab-blizzard' }).name === 'Nevasca no Laboratório' &&
      MAPS.normalizeEvent({ kind: 'lab-blizzard', name: 'Outra Nevasca' }).name === 'Outra Nevasca' &&
      Array.isArray(labEvents) && labEvents.length === 1 && labEvents[0].kind === 'lab-blizzard' && lab.events && lab.events.length === 1 &&
      JSON.stringify(lab.events) === JSON.stringify(labEvents) &&
      // Contrato de lista de eventos: `event` é o primário/legado (1º de
      // `eventsFor`); Campos Gramados declara Rajada + Borboleta juntas e a
      // Arena Voltaica continua com o Raio sozinho.
      Array.isArray(volEvents) && volEvents.length === 1 && volEvents[0].kind === 'voltaic-gem' && vol.events && vol.events.length === 1 &&
      Array.isArray(gramEvents) && gramEvents.length === 2 &&
      gramEvents[0].kind === 'meadow-gust' && gramEvents[0].name === 'Rajada de Vento' &&
      gramEvents[1].kind === 'borboleta-ladra' && gramEvents[1].name === 'Borboleta Ladra' &&
      gram.events && gram.events.length === 2 && JSON.stringify(gram.events) === JSON.stringify(gramEvents) &&
      MAPS.normalizeEvent({ kind: 'borboleta-ladra' }).name === 'Borboleta Ladra' &&
      MAPS.normalizeEvents([{ kind: 'borboleta-ladra' }, { kind: 'meadow-gust', name: 'Rajada de Vento' }, { kind: 'borboleta-ladra' }, { kind: 'walls' }]).map((e) => e.kind).join(',') === 'borboleta-ladra,meadow-gust' &&
      MAPS.normalizeEvents(null).length === 0 && MAPS.normalizeEvents({ kind: 'voltaic-gem' }).length === 1 &&
      gram.fx && gram.fx.ambient === 'meadow' && !gram.fx.gem &&
      gram.arena && gram.arena.floor === '#2f6b2e' && gram.arena.wall && gram.arena.wall.mid === '#5c6f36' &&
      gram.arena.brick && gram.arena.brick.top === '#c98a4b' && gram.lobby && gram.lobby.accent === '#ffd166' &&
      gram.lobby.bg === '#07160c' && gram.match && gram.match.accent === '#ffd166' && gram.match.hudSurface === 'rgba(8, 24, 14, 0.78)' &&
      themeJson.event && themeJson.event.kind === 'voltaic-gem' && themeJson.event.name === 'Raio da Arena Voltaica' &&
      Object.keys(themeJson.event).length === 2 &&
      gramTheme.event && gramTheme.event.kind === 'meadow-gust' && gramTheme.event.name === 'Rajada de Vento' &&
      Object.keys(gramTheme.event).length === 2 && JSON.stringify(gramTheme.event) === JSON.stringify(evGram) &&
      Array.isArray(gramTheme.events) && gramTheme.events.length === 2 &&
      JSON.stringify(gramTheme.events) === JSON.stringify(gramEvents) &&
      gramTheme.events.every((e) => Object.keys(e).length === 2) &&
      MAPS.eventFor('nao-existe') === null && MAPS.eventsFor('nao-existe').length === 0 &&
      MAPS.normalizeEvent({ kind: 'invalido' }) === null && MAPS.normalizeEvent({ kind: 'walls' }) === null &&
      MAPS.mergeTheme(gram).fx.ambient === 'meadow' && MAPS.mergeTheme(gram).event.kind === 'meadow-gust' &&
      MAPS.mergeTheme(gram).events.length === 2 && MAPS.mergeTheme(gram).events[1].kind === 'borboleta-ladra' &&
      MAPS.mergeTheme(gramTheme).events.length === 2 && MAPS.mergeTheme(themeJson).events.length === 1 &&
      MAPS.mergeTheme(themeJson).events[0].kind === 'voltaic-gem',
    'v1.9+: Arena Voltaica declara só o evento voltaic-gem "Raio da Arena Voltaica" ({kind,name}, sem icon/tone/labels, gema em fx.gem); Campos Gramados declara os DOIS eventos — meadow-gust "Rajada de Vento" (primário/legado em `event`/`eventFor`) e borboleta-ladra "Borboleta Ladra" ({kind,name}, lista `events`/`eventsFor` espelhada no theme.json e em normalizeEvents/mergeTheme), mantendo paleta verde e ambient meadow; EVENT_KINDS = voltaic-gem,meadow-gust,borboleta-ladra'
  );
  // Contrato de mapa firmado: pacote Mapa + Tema + Thumb/arte + Evento(s)
  // únicos + Trilha sonora. Os dois mapas cumprem; qualquer peça faltando,
  // evento repetido/desconhecido ou trilha ausente é rejeitado.
  const mapContract = require('../src/server/map-contract.js');
  const contractCheck = mapContract.checkMaps(MAPS);
  const cloneMap = (m) => JSON.parse(JSON.stringify(m));
  const badNoThumb = cloneMap(vol); delete badNoThumb.assets.thumb;
  const badNoTheme = cloneMap(vol); delete badNoTheme.match;
  const badNoEvent = cloneMap(vol); badNoEvent.events = [];
  const badDupEvent = cloneMap(vol); badDupEvent.events = [badDupEvent.events[0], badDupEvent.events[0]];
  const badUnknownEvent = cloneMap(vol); badUnknownEvent.events = [{ kind: 'invalido', name: 'X' }]; badUnknownEvent.event = badUnknownEvent.events[0];
  const badNoMusic = cloneMap(vol); delete badNoMusic.music;
  const badPrimary = cloneMap(vol); badPrimary.event = { kind: 'meadow-gust', name: 'Rajada de Vento' };
  const dupMap = cloneMap(gram); dupMap.id = 'mapa-duplicado';
  const dupAcross = MAPS.validateMaps({ 'arena-voltaica': vol, 'campos-gramados': gram, 'mapa-duplicado': dupMap });
  assert(
    contractCheck.ok && contractCheck.errors.length === 0 && MAPS.MAP_ERRORS && Object.keys(MAPS.MAP_ERRORS).length === 0 &&
      MAPS.validateMap(vol, 'arena-voltaica').ok && MAPS.validateMap(gram, 'campos-gramados').ok &&
      !MAPS.validateMap(badNoThumb, 'arena-voltaica').ok && !MAPS.validateMap(badNoTheme, 'arena-voltaica').ok &&
      !MAPS.validateMap(badNoEvent, 'arena-voltaica').ok && !MAPS.validateMap(badDupEvent, 'arena-voltaica').ok &&
      !MAPS.validateMap(badUnknownEvent, 'arena-voltaica').ok && !MAPS.validateMap(badNoMusic, 'arena-voltaica').ok &&
      !MAPS.validateMap(badPrimary, 'arena-voltaica').ok &&
      !MAPS.validateMap(Object.assign(cloneMap(vol), { id: 'outro-id' }), 'arena-voltaica').ok &&
      !dupAcross.ok && dupAcross.maps['mapa-duplicado'] && dupAcross.maps['mapa-duplicado'].errors.some((e) => /repetido/.test(e)) &&
      vol.music.key === 'musicVoltaic' && vol.music.file === 'assets/audio/bombarena_arena_voltaica.ogg' &&
      gram.music.key === 'musicMeadow' && gram.music.file === 'assets/audio/bombarena_campos_gramados.ogg' &&
      lab.music.key === 'musicLab' && lab.music.file === 'assets/audio/bombarena_laboratorio_abandonado.ogg' &&
      themeJson.music && themeJson.music.key === vol.music.key && themeJson.music.file === vol.music.file &&
      gramTheme.music && gramTheme.music.key === gram.music.key && gramTheme.music.file === gram.music.file &&
      labTheme.music && labTheme.music.key === lab.music.key && labTheme.music.file === lab.music.file &&
      MAPS.validateMap(lab, 'laboratorio-abandonado').ok &&
      Array.isArray(themeJson.events) && themeJson.events.length === 1 && JSON.stringify(themeJson.events) === JSON.stringify(volEvents) &&
      Array.isArray(labTheme.events) && labTheme.events.length === 1 && JSON.stringify(labTheme.events) === JSON.stringify(labEvents) &&
      JSON.stringify(labTheme.event) === JSON.stringify(evLab) && labTheme.description === lab.description &&
      themeJson.description === vol.description &&
      MAPS.MAP_CONTRACT.assets.join(',') === 'thumb,lobbyBg,matchUltrawide,matchPortrait' &&
      ['thumb.jpg', 'lobby-bg.jpg', 'match-ultrawide.jpg', 'match-portrait.jpg', 'theme.json'].every((rel) =>
        fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'campos-gramados', rel))) &&
      ['thumb.jpg', 'lobby-bg.jpg', 'match-ultrawide.jpg', 'match-portrait.jpg', 'theme.json'].every((rel) =>
        fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'laboratorio-abandonado', rel))),
    'contrato de mapas firmado: cada mapa exige Mapa (id/textos), Tema completo + theme.json espelhado, Thumb/arte (4 JPGs), Evento(s) únicos (>=1 kind de EVENT_KINDS, sem repetir no mapa nem entre mapas, event = events[0]) e Trilha sonora (music.key/file existentes e ligados a SOUND_FILES/SOUND_GAIN); Arena Voltaica, Campos Gramados e Laboratório Abandonado cumprem e variações incompletas são rejeitadas' +
      (contractCheck.ok ? '' : ' — ' + contractCheck.errors.join('; '))
  );
  const wmG = gram.fx && gram.fx.windmill;
  const wmT = gramTheme.fx && gramTheme.fx.windmill;
  assert(
    gram.fx && gram.fx.sprites.windmillRotor === 'fx/windmill-rotor.webp' && gramTheme.fx.sprites.windmillRotor === 'fx/windmill-rotor.webp' &&
      wmG && wmT && wmG.spriteKey === 'windmillRotor' && wmT.spriteKey === 'windmillRotor' &&
      wmG.hub === 0.855 && wmT.hub === 0.855 && wmG.rotor === 1.3 && wmT.rotor === 1.3 &&
      wmG.speed === 0.8 && wmT.speed === 0.8 && wmG.phase0 === 0.34 && wmT.phase0 === 0.34 &&
      wmG.wide.cx === 0.805 && wmG.wide.baseY === 0.430 && wmG.wide.h === 0.245 &&
      wmG.portrait.cx === 0.775 && wmG.portrait.baseY === 0.2435 && wmG.portrait.h === 0.116 &&
      wmT.wide.cx === 0.805 && wmT.wide.baseY === 0.430 && wmT.wide.h === 0.245 &&
      wmT.portrait.cx === 0.775 && wmT.portrait.baseY === 0.2435 && wmT.portrait.h === 0.116 &&
      MAPS.fxAssetUrl(gram, 'fx/windmill-rotor.webp') === '/assets/maps/campos-gramados/fx/windmill-rotor.webp' &&
      !vol.fx.windmill && !themeJson.fx.windmill && !gram.fx.gem,
    'v1.8.0: Campos Gramados anima o rotor do moinho no MapFx (fx.windmill com eixo/cubo, lado do sprite, velocidade, fase e âncoras larga 2048×864 (21:9) e retrato 9:16 iguais em shared/maps.js e theme.json; sprite fx/windmill-rotor.webp); Arena Voltaica não tem windmill'
  );
  // v1.8.x: cenário de Campos Gramados no #mapFx (fx.meadow): flores que
  // balançam (sprites RGBA recortados da arte), vento oeste (windDir -1),
  // pólen/pétalas e borboletas voando; tudo espelhado no theme.json.
  const mdG = gram.fx && gram.fx.meadow;
  const mdT = gramTheme.fx && gramTheme.fx.meadow;
  const okBfly = (arr, n) => Array.isArray(arr) && arr.length === n && arr.every((b) =>
    b && typeof b === 'object' &&
    ['x', 'y', 'rx', 'ry', 'drift', 'size', 'period', 'phase'].every((k) => Number.isFinite(b[k])) &&
    b.x > 0.05 && b.x < 0.95 && b.y > 0.3 && b.y < 0.95 && b.size > 0 && b.size < 0.15 && b.period >= 10 && b.drift > 0 &&
    typeof b.filter === 'string');
  const okSway = (sw) => sw && Array.isArray(sw.wide) && sw.wide.length === 2 && Array.isArray(sw.portrait) && sw.portrait.length === 1 &&
    sw.wide[0].key === 'swayWideL' && JSON.stringify(sw.wide[0].rect) === JSON.stringify([0, 465, 680, 399]) &&
    sw.wide[1].key === 'swayWideR' && JSON.stringify(sw.wide[1].rect) === JSON.stringify([1357, 430, 691, 434]) &&
    sw.portrait[0].key === 'swayPortrait' && JSON.stringify(sw.portrait[0].rect) === JSON.stringify([0, 1161, 1080, 759]) &&
    sw.wide.concat(sw.portrait).every((L) => Number.isFinite(L.phase) && L.rect[0] >= 0 && L.rect[1] >= 0 && L.rect[0] + L.rect[2] <= 2048 && L.rect[1] + L.rect[3] <= 1920);
  assert(
    gram.fx.sprites.swayWideL === 'fx/meadow-sway-wide-l.webp' && gram.fx.sprites.swayWideR === 'fx/meadow-sway-wide-r.webp' &&
      gram.fx.sprites.swayPortrait === 'fx/meadow-sway-portrait.webp' &&
      gramTheme.fx.sprites.swayWideL === gram.fx.sprites.swayWideL && gramTheme.fx.sprites.swayWideR === gram.fx.sprites.swayWideR &&
      gramTheme.fx.sprites.swayPortrait === gram.fx.sprites.swayPortrait &&
      mdG && mdT && mdG.windDir === -1 && mdT.windDir === -1 && okSway(mdG.sway) && okSway(mdT.sway) &&
      okBfly(mdG.butterflies, 5) && okBfly(mdG.butterfliesPortrait, 5) &&
      JSON.stringify(mdG) === JSON.stringify(mdT) &&
      MAPS.fxAssetUrl(gram, 'fx/meadow-sway-wide-l.webp') === '/assets/maps/campos-gramados/fx/meadow-sway-wide-l.webp' &&
      !vol.fx.meadow && !themeJson.fx.meadow,
    'v1.8.x: Campos Gramados declara fx.meadow (vento oeste windDir -1; 3 camadas RGBA de flores que balançam com rect na arte 2048×864/1080×1920; 5 borboletas na larga + 5 no retrato) espelhado em shared/maps.js e theme.json; Arena Voltaica não tem meadow'
  );
  // v1.8.x: bandeirola do moinho e raios de sol animados no #mapFx de Campos
  // Gramados (saíram do JPG; espelhados no theme.json; só neste mapa).
  const flG = wmG && wmG.flag;
  const flT = wmT && wmT.flag;
  const sunG = gram.fx.sun;
  const sunT = gramTheme.fx.sun;
  const okRays = (o, n, x, y, r, len) => o && o.x === x && o.y === y && o.r === r && o.len === len &&
    Array.isArray(o.fade) && o.fade.length === 2 && o.fade[0] > 0 && o.fade[1] > o.fade[0] && o.fade[1] < 0.5 &&
    Array.isArray(o.rays) && o.rays.length === n &&
    o.rays.every((ray) => Array.isArray(ray) && ray.length === 3 && ray.every(Number.isFinite) &&
      ray[0] > 0 && ray[0] < Math.PI && ray[1] > 0.01 && ray[1] < 0.08 && ray[2] >= 0.35 && ray[2] <= 1);
  assert(
    gram.fx.sprites.windmillFlag === 'fx/windmill-flag-sheet.webp' && gramTheme.fx.sprites.windmillFlag === 'fx/windmill-flag-sheet.webp' &&
      MAPS.fxAssetUrl(gram, 'fx/windmill-flag-sheet.webp') === '/assets/maps/campos-gramados/fx/windmill-flag-sheet.webp' &&
      flG && flT && flG.spriteKey === 'windmillFlag' && flT.spriteKey === 'windmillFlag' &&
      flG.frames === 12 && flT.frames === 12 && flG.fps === 13 && flT.fps === 13 &&
      flG.attachX === 0.90 && flT.attachX === 0.90 && flG.attachY === 0.50 && flT.attachY === 0.50 &&
      flG.top === 1.344 && flT.top === 1.344 && flG.w === 0.18 && flT.w === 0.18 && flG.h === 0.09 && flT.h === 0.09 &&
      JSON.stringify(flG) === JSON.stringify(flT) &&
      sunG && sunT && JSON.stringify(sunG) === JSON.stringify(sunT) &&
      JSON.stringify(sunG.color) === JSON.stringify([255, 208, 138]) && sunG.strength === 0.25 && sunG.glow === 0.11 &&
      okRays(sunG.wide, 13, 0.848, 0.070, 0.68, 0.62) && okRays(sunG.portrait, 11, 0.255, 0.078, 0.36, 0.26) &&
      !vol.fx.sun && !themeJson.fx.sun && !vol.fx.sprites.windmillFlag && !('windmillFlag' in themeJson.fx.sprites),
    'v1.8.x: Campos Gramados anima no #mapFx a bandeirola do moinho (fx.windmill.flag: sprite sheet windmillFlag 12 quadros a 13 fps, amarra no mastro, âncora no topo do moinho, vento oeste/esquerda) e os raios de sol (fx.sun: leque aditivo de 13 feixes na arte larga e 11 no retrato, mesmo sorteio do god_rays, fade antes das colinas), espelhados em theme.json; Arena Voltaica não tem flag/sun'
  );

  // v1.8.x: gemas secundárias e destroços flutuantes (100% visuais no cliente).
  {
    const okGem = (g, art, x, y, r, aim) => g && g.art === art && g.x === x && g.y === y && g.r === r && g.aim === aim &&
      typeof g.id === 'string' && g.id.length > 0 && g.spread > 0 && Array.isArray(g.ev) && g.ev.length === 3 &&
      g.ev[0] > 0 && g.ev[1] > 0 && g.ev[2] >= 0 && g.ev[1] > g.ev[0];
    const okDeb = (arr, n, w, h) => Array.isArray(arr) && arr.length === n &&
      arr.every((d) => Array.isArray(d) && d.length === 7 && typeof d[0] === 'string' && /^[a-z]+\d+$/.test(d[0]) &&
        [1, 2, 3, 4, 5, 6].every((k) => Number.isFinite(d[k])) && d[3] > 0 && d[4] > 0 && d[5] >= 0 && d[5] + d[3] <= w && d[6] >= 0 && d[6] + d[4] <= h);
    assert(
      vol.fx.gems.length === 4 && themeJson.fx.gems.length === 4 &&
        okGem(vol.fx.gems[0], 'wide', 1668, 246, 14, -90) && okGem(vol.fx.gems[1], 'wide', 1928, 416, 30, 180) &&
        okGem(vol.fx.gems[2], 'portrait', 149, 1508, 17, -65) && okGem(vol.fx.gems[3], 'portrait', 931, 1508, 17, -115) &&
        JSON.stringify(vol.fx.gems.map((g) => g.id)) === JSON.stringify(themeJson.fx.gems.map((g) => g.id)) &&
        okDeb(vol.fx.debris.wide, 22, 512, 248) && okDeb(vol.fx.debris.portrait, 9, 512, 248) &&
        JSON.stringify(vol.fx.debris) === JSON.stringify(themeJson.fx.debris) &&
        vol.fx.sprites.debris === 'fx/debris-sheet.webp' && themeJson.fx.sprites.debris === 'fx/debris-sheet.webp' &&
        MAPS.fxAssetUrl(vol, 'fx/debris-sheet.webp') === '/assets/maps/arena-voltaica/fx/debris-sheet.webp' &&
        !gram.fx.gems && !gram.fx.debris && !('debris' in gram.fx.sprites),
      'v1.8.x: Arena Voltaica declara 4 gemas secundárias visuais (2 wide: torre direita e moinho; 2 retrato: pedestais) com posição/raio/leque/agenda em fx.gems e 31 destroços flutuantes em fx.debris (22 wide + 9 retrato, tuplas dentro do atlas 512×248), espelhados no theme.json; Campos Gramados não tem gemas/destroços extras'
    );
  }

  // Rotas: /api/maps e /shared/*.js (e sem escape de diretório).
  const apiRes = await fetch(BASE + '/api/maps');
  const api = await apiRes.json();
  assert(
    apiRes.ok && api.ok === true && api.defaultMapId === 'arena-voltaica' && Array.isArray(api.maps) && api.maps.length === 3 &&
      api.maps[0].id === 'arena-voltaica' && api.maps[0].assets && api.maps[0].assets.thumb === 'thumb.jpg' &&
      api.maps[1].id === 'campos-gramados' && api.maps[1].name === 'Campos Gramados' && api.maps[0].event && api.maps[0].event.kind === 'voltaic-gem' &&
      api.maps[1].event && api.maps[1].event.kind === 'meadow-gust' && api.maps[1].event.name === 'Rajada de Vento' &&
      Array.isArray(api.maps[1].events) && api.maps[1].events.length === 2 &&
      api.maps[1].events[0].kind === 'meadow-gust' && api.maps[1].events[0].name === 'Rajada de Vento' &&
      api.maps[1].events[1].kind === 'borboleta-ladra' && api.maps[1].events[1].name === 'Borboleta Ladra' &&
      Array.isArray(api.maps[0].events) && api.maps[0].events.length === 1 && api.maps[0].events[0].kind === 'voltaic-gem' &&
      api.maps[1].assets && api.maps[1].assets.thumb === 'thumb.jpg' && api.maps[1].fx && api.maps[1].fx.sprites && api.maps[1].fx.sprites.butterfly === 'fx/butterfly-sheet.webp' &&
      api.maps[2].id === 'laboratorio-abandonado' && api.maps[2].name === 'Laboratório Abandonado' &&
      api.maps[2].event && api.maps[2].event.kind === 'lab-blizzard' && api.maps[2].event.name === 'Nevasca no Laboratório' &&
      Array.isArray(api.maps[2].events) && api.maps[2].events.length === 1 && api.maps[2].events[0].kind === 'lab-blizzard' &&
      api.maps[2].music && api.maps[2].music.key === 'musicLab' &&
      api.maps[2].assets && api.maps[2].assets.thumb === 'thumb.jpg' &&
      api.maps[2].fx && api.maps[2].fx.ambient === 'lab' && api.maps[2].fx.lab && api.maps[2].fx.lab.wide && api.maps[2].fx.lab.portrait,
    'GET /api/maps devolve o registro de mapas (3 mapas: arena-voltaica com evento voltaic-gem; campos-gramados com os dois eventos — `event`/events[0] meadow-gust "Rajada de Vento" + events[1] borboleta-ladra "Borboleta Ladra" —; laboratorio-abandonado com lab-blizzard "Nevasca no Laboratório", trilha musicLab e fx.lab; todos com assets) em JSON'
  );
  for (const rel of ['thumb.jpg', 'lobby-bg.jpg', 'match-ultrawide.jpg', 'match-portrait.jpg', 'theme.json']) {
    const r = await fetch(BASE + '/assets/maps/laboratorio-abandonado/' + rel);
    const buf = Buffer.from(await r.arrayBuffer());
    const okType = rel.endsWith('.jpg') ? /image\/jpeg/.test(r.headers.get('content-type') || '') : /application\/json/.test(r.headers.get('content-type') || '');
    assert(r.ok && okType && buf.length > 1000, 'Laboratório Abandonado: asset próprio servido em /assets/maps/laboratorio-abandonado/' + rel);
  }
  for (const rel of ['thumb.jpg', 'lobby-bg.jpg', 'match-ultrawide.jpg', 'match-portrait.jpg']) {
    const r = await fetch(BASE + '/assets/maps/campos-gramados/' + rel);
    const buf = Buffer.from(await r.arrayBuffer());
    assert(r.ok && /image\/jpeg/.test(r.headers.get('content-type') || '') && buf.length > 10000 && buf[0] === 0xff && buf[1] === 0xd8,
      'v1.7.0: arte própria de Campos Gramados servida em /assets/maps/campos-gramados/' + rel);
  }
  for (const rel of ['arena-voltaica/fx/gem-idle-sheet.webp', 'arena-voltaica/fx/gem-charge-sheet.webp',
    'arena-voltaica/fx/gem-discharge-sheet.webp', 'arena-voltaica/fx/debris-sheet.webp',
    'arena-voltaica/fx/bolt-arrive-sheet.webp', 'arena-voltaica/fx/bolt-burst-sheet.webp',
    'arena-voltaica/fx/bolt-burst-single-sheet.webp', 'arena-voltaica/fx/bolt-mark-sheet.webp',
    'campos-gramados/fx/butterfly-sheet.webp', 'campos-gramados/fx/pollen-sprite.webp', 'campos-gramados/fx/windmill-rotor.webp',
    'campos-gramados/fx/windmill-flag-sheet.webp',
    'campos-gramados/fx/meadow-sway-wide-l.webp', 'campos-gramados/fx/meadow-sway-wide-r.webp', 'campos-gramados/fx/meadow-sway-portrait.webp']) {
    const r = await fetch(BASE + '/assets/maps/' + rel);
    const buf = Buffer.from(await r.arrayBuffer());
    assert(r.ok && /image\/webp/.test(r.headers.get('content-type') || '') && buf.length > 200 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP',
      'v1.8.0: sprite de FX servido em /assets/maps/' + rel + ' (WebP)');
  }
  // Dimensões esperadas dos sprites do Raio (quadros × lado): chegada 3×128, cruz 8×192, casa única 8×64, marcação 8×64;
  // gema (256 px/quadro): ociosa 12×256, carga 16×256, descarga 12×256.
  const webpDims = (f, dir = 'arena-voltaica') => {
    const b = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', dir, 'fx', f));
    const riff = b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
    if (!riff) return null;
    // VP8L (lossless): assinatura 0x2f + largura/altura de 14 bits em little-endian.
    const i = b.indexOf(Buffer.from([0x56, 0x50, 0x38, 0x4c]));
    if (i >= 0) {
      // Layout: "VP8L" + tamanho do chunk (4 bytes) + assinatura 0x2f + dims (4 bytes).
      const bits = b.readUInt32LE(i + 9);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    // VP8 (lossy com alfa): "VP8 " + tamanho + frame tag (3 bytes) + start code 9d 01 2a + dims 14 bits.
    const j = b.indexOf(Buffer.from([0x56, 0x50, 0x38, 0x20]));
    if (j >= 0 && b[j + 11] === 0x9d && b[j + 12] === 0x01 && b[j + 13] === 0x2a) {
      return { w: b.readUInt16LE(j + 14) & 0x3fff, h: b.readUInt16LE(j + 16) & 0x3fff };
    }
    return null;
  };
  const dimsOk =
    JSON.stringify(webpDims('bolt-arrive-sheet.webp')) === JSON.stringify({ w: 384, h: 128 }) &&
    JSON.stringify(webpDims('bolt-burst-sheet.webp')) === JSON.stringify({ w: 1536, h: 192 }) &&
    JSON.stringify(webpDims('bolt-burst-single-sheet.webp')) === JSON.stringify({ w: 512, h: 64 }) &&
    JSON.stringify(webpDims('bolt-mark-sheet.webp')) === JSON.stringify({ w: 512, h: 64 }) &&
    JSON.stringify(webpDims('gem-idle-sheet.webp')) === JSON.stringify({ w: 3072, h: 256 }) &&
    JSON.stringify(webpDims('gem-charge-sheet.webp')) === JSON.stringify({ w: 4096, h: 256 }) &&
    JSON.stringify(webpDims('gem-discharge-sheet.webp')) === JSON.stringify({ w: 3072, h: 256 }) &&
    JSON.stringify(webpDims('debris-sheet.webp')) === JSON.stringify({ w: 512, h: 248 });
  const goneCrystal = await fetch(BASE + '/assets/maps/arena-voltaica/fx/crystal-tile.webp');
  await goneCrystal.arrayBuffer();
  const goneRune = await fetch(BASE + '/assets/maps/arena-voltaica/fx/rune-cell.webp');
  await goneRune.arrayBuffer();
  assert(
    dimsOk && goneCrystal.status === 404 && goneRune.status === 404,
    'v1.8.0: sprites do Raio têm as dimensões esperadas (chegada 384×128 = 3×128, cruz 1536×192 = 8×192, casa única 512×64 = 8×64, marcação 512×64 = 8×64), os da gema também (ociosa 3072×256 = 12×256, carga 4096×256 = 16×256, descarga 3072×256 = 12×256), o atlas de destroços 512×248 (22 wide + 9 retrato) e crystal-tile/rune-cell foram removidos (404)'
  );
  const rotorB = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'campos-gramados', 'fx', 'windmill-rotor.webp'));
  assert(
    JSON.stringify(webpDims('windmill-rotor.webp', 'campos-gramados')) === JSON.stringify({ w: 1024, h: 1024 }) &&
      rotorB.indexOf(Buffer.from('ALPH')) > 0 && rotorB.length > 20000,
    'v1.8.0: rotor do moinho de Campos Gramados é um WebP 1024×1024 com canal alfa (fx/windmill-rotor.webp)'
  );
  // v1.8.x: arte de Campos Gramados em 21:9 (2048×864) + camadas RGBA das flores
  // que balançam (recortadas da arte, mesmas dimensões dos rects declarados).
  const jpgDims = (rel) => {
    const b = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'campos-gramados', rel));
    if (b[0] !== 0xff || b[1] !== 0xd8) return null;
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xc3) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
    return null;
  };
  const swayFiles = ['meadow-sway-wide-l.webp', 'meadow-sway-wide-r.webp', 'meadow-sway-portrait.webp'];
  const swayBufs = swayFiles.map((f) => fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'campos-gramados', 'fx', f)));
  assert(
    JSON.stringify(jpgDims('match-ultrawide.jpg')) === JSON.stringify({ w: 2048, h: 864 }) &&
      JSON.stringify(jpgDims('match-portrait.jpg')) === JSON.stringify({ w: 1080, h: 1920 }) &&
      JSON.stringify(webpDims('meadow-sway-wide-l.webp', 'campos-gramados')) === JSON.stringify({ w: 680, h: 399 }) &&
      JSON.stringify(webpDims('meadow-sway-wide-r.webp', 'campos-gramados')) === JSON.stringify({ w: 691, h: 434 }) &&
      JSON.stringify(webpDims('meadow-sway-portrait.webp', 'campos-gramados')) === JSON.stringify({ w: 1080, h: 759 }) &&
      swayBufs.every((b) => b.indexOf(Buffer.from('ALPH')) > 0 && b.length > 20000),
    'v1.8.x: match-ultrawide.jpg de Campos Gramados em 21:9 (2048×864), match-portrait.jpg 1080×1920 e as 3 camadas de flores que balançam são WebP com alfa (wide-l 680×399, wide-r 691×434, portrait 1080×759 = rects de fx.meadow.sway)'
  );
  // v1.8.x: bandeirola do moinho em sprite sheet horizontal (12 quadros de
  // 144×72 = 1728×72, WebP com alfa) gerada por scripts/gen-campos-art.py.
  const flagBuf = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'campos-gramados', 'fx', 'windmill-flag-sheet.webp'));
  assert(
    JSON.stringify(webpDims('windmill-flag-sheet.webp', 'campos-gramados')) === JSON.stringify({ w: 1728, h: 72 }) &&
      flagBuf.indexOf(Buffer.from('ALPH')) > 0 && flagBuf.length > 5000 && flagBuf.length < 200000,
    'v1.8.x: bandeirola do moinho de Campos Gramados é um WebP 1728×72 com alfa (12 quadros de 144×72 em fx/windmill-flag-sheet.webp)'
  );
  const rulesRes = await fetch(BASE + '/shared/rules.js');
  const rulesTxt = await rulesRes.text();
  const mapsRes = await fetch(BASE + '/shared/maps.js');
  const mapsTxt = await mapsRes.text();
  assert(
    rulesRes.ok && /javascript/.test(rulesRes.headers.get('content-type') || '') && /TIME_LIMIT_OPTIONS_SEC/.test(rulesTxt) &&
      mapsRes.ok && /javascript/.test(mapsRes.headers.get('content-type') || '') && /arena-voltaica/.test(mapsTxt) &&
      !/^\s*(?:const|let|var)\s+\w+\s*=\s*require\(/m.test(rulesTxt) && /root\.Bombarena\.rules\s*=/.test(rulesTxt) &&
      /root\.Bombarena\.maps\s*=/.test(mapsTxt) && /buildRoundSchedule/.test(rulesTxt),
    'servidor entrega /shared/rules.js e /shared/maps.js como JavaScript para o navegador (mesma fonte do servidor, UMD sem dependências)'
  );
  const sharedTrav = await fetch(BASE + '/shared/%2e%2e/server.js');
  assert(sharedTrav.status === 403 || sharedTrav.status === 404 || sharedTrav.status === 400, 'rota /shared não escapa da pasta shared');
  await sharedTrav.arrayBuffer();
  for (const rel of ['thumb.jpg', 'lobby-bg.jpg', 'match-ultrawide.jpg', 'match-portrait.jpg', 'theme.json']) {
    const r = await fetch(BASE + '/assets/maps/arena-voltaica/' + rel);
    const okType = rel.endsWith('.jpg') ? /image\/jpeg/.test(r.headers.get('content-type') || '') : /application\/json/.test(r.headers.get('content-type') || '');
    const buf = await r.arrayBuffer();
    assert(r.ok && okType && buf.byteLength > 1000, 'asset do mapa servido em /assets/maps/arena-voltaica/' + rel);
  }
  const gramThemeRes = await fetch(BASE + '/assets/maps/campos-gramados/theme.json');
  const gramThemeTxt = await gramThemeRes.text();
  assert(
    gramThemeRes.ok && /application\/json/.test(gramThemeRes.headers.get('content-type') || '') && /campos-gramados/.test(gramThemeTxt),
    'v1.6.2: theme.json de Campos Gramados é servido em /assets/maps/campos-gramados/theme.json'
  );
}

// [19] v1.6.0 final: no empate por tempo cada sobrevivente ganha +1 ponto; se
// algum sobrevivente atinge a meta (3), a partida acaba na hora e o campeão é
// o de maior placar (empate desempata pela menor vaga). O abate normal (1 vivo)
// continua dando +1 só ao vencedor.
async function testV160TimeoutScoring() {
  console.log('\n[19] v1.6.0 final: empate por tempo (+1 por sobrevivente) e campeão antecipado');
  const S = require('../server.js');
  const T = S.TILE;
  const NOW0 = 800000;
  const work = [];
  let seq = 0;
  const make = (scoreA, scoreB, killB) => {
    const room = S.createRoom('F' + (++seq), { timeLimitSec: 90 });
    const a = S.addBot(room, { slot: 0, char: 'robo', level: 'easy' });
    const b = S.addBot(room, { slot: 1, char: 'maga', level: 'easy' });
    const c = S.addBot(room, { slot: 2, char: 'neve', level: 'easy' });
    // Jogadores estáticos: isola a regra de fim de rodada (sem IA dos bots).
    for (const p of [a, b, c]) p.isBot = false;
    S.startRound(room, NOW0);
    room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
    // v1.9: raio na casa alvo é letal; o teste isola só o fim de rodada por tempo.
    room.events.plan = []; room.events.idx = 0; room.events.pending = []; room.events.placed = 0;
    a.cx = 6; a.cy = 6; a.nx = 6; a.ny = 6; a.x = 6.5 * T; a.y = 6.5 * T;
    b.cx = 8; b.cy = 6; b.nx = 8; b.ny = 6; b.x = 8.5 * T; b.y = 6.5 * T;
    c.alive = false; // terceiro jogador não sobrevive até o fim do tempo
    a.score = scoreA; b.score = scoreB;
    if (killB) b.alive = false;
    work.push(room.code);
    return { room, a, b, c };
  };
  try {
    // 1) Ninguém bate a meta: empate por tempo, cada sobrevivente soma +1.
    const r1 = make(1, 0);
    S.tickRoom(r1.room, NOW0 + 90001);
    assert(
      r1.room.phase === 'roundEnd' && r1.room.winnerId === null && r1.room.lastRoundReason === 'timeout' &&
        r1.a.score === 2 && r1.b.score === 1 && r1.c.score === 0 && r1.room.championId === null &&
        r1.a.alive === true && r1.b.alive === true && r1.c.alive === false &&
        typeof r1.room.nextRoundAt === 'number' && r1.room.nextRoundAt > NOW0 + 90001,
      'empate por tempo aos 90 s: Ana 1→2 e Bia 0→1 (+1 por sobrevivente), Caio segue com 0; lastRoundReason timeout, sem vencedor e próxima rodada agendada'
    );

    // 2) Os dois sobreviventes chegam à meta (2→3): campeão é o de menor vaga.
    const r2 = make(2, 2);
    S.tickRoom(r2.room, NOW0 + 90001);
    assert(
      r2.a.score === 3 && r2.b.score === 3 && r2.room.phase === 'matchEnd' && r2.room.championId === r2.a.id &&
        r2.room.winnerId === null && r2.room.lastRoundReason === 'timeout' && r2.room.nextRoundAt === null,
      'empate por tempo com os dois em 2 pontos: ambos vão a 3, a partida termina em matchEnd e o campeão é o da vaga 0 (desempate pela menor vaga)'
    );

    // 3) Só a vaga 1 bate a meta (2→3): ela é a campeã, mesmo com a vaga 0 somando ponto.
    const r3 = make(1, 2);
    S.tickRoom(r3.room, NOW0 + 90001);
    assert(
      r3.a.score === 2 && r3.b.score === 3 && r3.room.phase === 'matchEnd' && r3.room.championId === r3.b.id &&
        r3.room.winnerId === null && r3.room.lastRoundReason === 'timeout',
      'empate por tempo com Bia (vaga 1) indo de 2 a 3 pontos: Bia é a campeã da partida (matchEnd), mesmo com Ana somando +1 (1→2)'
    );

    // 4) Só a vaga 0 bate a meta (2→3), vaga 1 fica em 2: campeã é a vaga 0.
    const r4 = make(2, 1);
    S.tickRoom(r4.room, NOW0 + 90001);
    assert(
      r4.a.score === 3 && r4.b.score === 2 && r4.room.phase === 'matchEnd' && r4.room.championId === r4.a.id &&
        r4.room.winnerId === null && r4.room.lastRoundReason === 'timeout',
      'empate por tempo com Ana (vaga 0) indo de 2 a 3 pontos: Ana é a campeã (matchEnd) e Bia soma +1 (1→2) sem vencer a partida'
    );

    // 5) Sem empate por tempo (restou 1 vivo antes do limite): +1 só para o vencedor.
    const r5 = make(0, 0, true);
    S.tickRoom(r5.room, NOW0 + 1000);
    assert(
      r5.room.phase === 'roundEnd' && r5.room.winnerId === r5.a.id && r5.room.lastRoundReason === 'lastAlive' &&
        r5.room.championId === null && r5.a.score === 1 && r5.b.score === 0,
      'abate normal antes do tempo (Bia morreu, Ana viva): Ana vence a rodada e ganha +1 (1×0), sem empate por tempo'
    );

    // 6) v1.8.0 (fix): bot Robô com Campo de Força ativo que vira outro
    // personagem no matchEnd não pode herdar a bolha de escudo do Robô.
    {
      const room = S.createRoom('F' + (++seq), { timeLimitSec: 90 });
      const bot = S.addBot(room, { slot: 0, char: 'robo', level: 'easy' });
      const human = S.addHuman(room, 'h2', 'Humano', null, 'maga');
      S.startRound(room, NOW0);
      room.map = Array.from({ length: S.ROWS }, (_, y) =>
        Array.from({ length: S.COLS }, (_, x) =>
          x === 0 || y === 0 || x === S.COLS - 1 || y === S.ROWS - 1 ? S.T_WALL : S.T_EMPTY));
      const ev = room.events;
      ev.plan = []; ev.idx = 0; ev.pending = []; ev.placed = 0;
      const put = (p, x, y) => {
        p.cx = x; p.cy = y; p.nx = x; p.ny = y; p.prog = 0;
        p.x = (x + 0.5) * T; p.y = (y + 0.5) * T; p.dir = 0; p.inputDir = 0;
      };
      put(bot, 6, 6); put(human, 8, 6);
      room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
      bot.score = 2; human.score = 2;
      const limitAt = ev.limitAt;
      const cast = S.useAbility(room, bot, { dir: 4 }, limitAt - 1000);
      assert(
        cast && cast.ok && bot.shieldUntil === limitAt - 1000 + S.CHARS.robo.shieldMs && bot.char === 'robo',
        'v1.8.0: bot Robô ativa o Campo de Força 1 s antes do tempo limite (escudo ainda ativo no matchEnd)'
      );
      room.lastTick = limitAt - 40;
      const origRandom = Math.random;
      Math.random = () => 0; // chance 1: troca de personagem garantida
      try { S.tickRoom(room, limitAt + 10); } finally { Math.random = origRandom; }
      const snap = S.snapshot(room, limitAt + 10);
      const sb = snap.players.find((p) => p.id === bot.id);
      assert(
        room.phase === 'matchEnd' && room.championId === bot.id && sb.alive === true && sb.char !== 'robo' &&
          sb.shieldLeft === 0 && bot.shieldUntil === 0 && bot.shieldUsed === false,
        'v1.8.0 (fix): no matchEnd o bot campeão troca de personagem e o Campo de Força do Robô é descartado — Maga/Neve não herda a bolha de escudo'
      );
      work.push(room.code);
    }
  } finally {
    for (const code of work) S.rooms.delete(code);
  }
}

// [20] v1.6.0 final: partida só com o jogador + bots — sair da partida volta
// ao lobby da mesma sala (jogador, vaga, anfitrião e bots mantidos; dá para
// jogar de novo); sair de novo já no lobby fecha a sala.
async function testV160LeaveBotsToLobby() {
  console.log('\n[20] v1.6.0 final: sair de partida só com bots volta ao lobby com os bots');
  const ANA = 'leavana12345';
  const a = await TestClient.connect();
  const ja = await hostAndJoin(null).create(a, 'Ana', ANA);
  const code = ja.code;
  assert(ja.settings.timeLimitSec === 90, 'sala criada sem configurações nasce com tempo limite padrão de 90 s (1:30)');
  a.send({ t: 'addBot', difficulty: 'easy', slot: 1 });
  await a.waitFor((m) => m.t === 'room' && m.players.length === 2, 3000, 'bot 1');
  a.send({ t: 'addBot', difficulty: 'easy', slot: 2 });
  const room3 = await a.waitFor((m) => m.t === 'room' && m.players.length === 3, 3000, 'bot 2');
  const botIds = room3.players.filter((p) => p.isBot).map((p) => p.id);
  a.drain();
  a.send({ t: 'start' });
  const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'início da partida');
  assert(s0.players.length === 3 && s0.players.filter((p) => p.bot).length === 2, 'partida começa com Ana e 2 bots');
  a.drain();
  a.send({ t: 'leave' });
  const back = await a.waitFor((m) => m.t === 'room' && m.phase === 'lobby', 3000, 'volta ao lobby');
  assert(
    back.players.length === 3 && back.hostId === ANA && back.settings.timeLimitSec === 90 &&
      back.players.some((p) => p.id === ANA && p.slot === 0) &&
      botIds.every((id) => back.players.some((p) => p.id === id && p.isBot)) &&
      botIds.length === 2,
    'sair da partida só com bots devolve a sala ao lobby mantendo Ana (anfitriã, mesma vaga) e os 2 bots'
  );
  // A conexão continua viva: a mesma sala pode iniciar outra partida.
  a.drain();
  a.send({ t: 'start' });
  const s1 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'nova partida');
  assert(
    s1.players.length === 3 && s1.players.every((p) => p.alive && p.inRound) && s1.players.filter((p) => p.bot).length === 2,
    'a sala continua utilizável depois de voltar ao lobby: nova partida começa com Ana e os 2 bots vivos'
  );
  a.send({ t: 'leave' });
  await a.waitFor((m) => m.t === 'room' && m.phase === 'lobby', 3000, 'lobby de novo');
  a.send({ t: 'leave' });
  await sleep(200);
  const rooms = await apiRooms();
  assert(
    !rooms.rooms.some((r) => r.code === code) && !rooms.live.some((r) => r.code === code),
    'sair de novo, já no lobby, fecha a sala de vez (some da lista e das transmissões ao vivo)'
  );
  assert(a.closed === false, 'a conexão do jogador não é fechada ao voltar ao lobby');
  a.close();
  await sleep(200);
}

// [21] v1.8.0: Raio da Arena Voltaica — servidor in-process com timestamps
// sintéticos (sem rede): agenda/potência, fila de marcações, impacto sempre
// em cruz de 5 casas, modo difícil (cronograma/Shock), nada destruído, Shock,
// Supercharged, corte de 50%, Nuke/Atordoamento, snapshot/fx e IA dos bots.
async function testV18VoltaicBolt() {
  console.log('\n[21] v1.8.0: Raio da Arena Voltaica — agenda/fila, cruz de 5 casas, modo difícil, Shock, Supercharged, corte 50%, Nuke/Atordoamento, snapshot e bots');
  const S = require('../server.js');
  const RULES = require('../shared/rules.js');
  const T = S.TILE;
  const NOW0 = 900000;
  const openMap = () => Array.from({ length: S.ROWS }, (_, y) =>
    Array.from({ length: S.COLS }, (_, x) =>
      x === 0 || y === 0 || x === S.COLS - 1 || y === S.ROWS - 1 ? S.T_WALL : S.T_EMPTY));
  const place = (p, x, y) => {
    p.cx = x; p.cy = y; p.nx = x; p.ny = y; p.prog = 0;
    p.x = (x + 0.5) * T; p.y = (y + 0.5) * T;
    p.dir = 0; p.inputDir = 0;
  };
  // Centro exato da quina (x, y): a caixa do jogador cobre as 4 casas ao redor.
  const placeCorner = (p, x, y) => {
    p.x = x * T; p.y = y * T;
    p.cx = x - 1; p.cy = y - 1; p.nx = p.cx; p.ny = p.cy; p.prog = 0;
    p.dir = 0; p.inputDir = 0;
  };
  let seq = 0;
  const work = [];
  const mkRoom = (mapId, timeLimitSec) => {
    const room = S.createRoom('B18' + (++seq), {
      visibility: 'private', allowSpectators: false,
      mapId: mapId || 'arena-voltaica', timeLimitSec: timeLimitSec || 180,
    });
    work.push(room.code);
    return room;
  };
  const human = (room, id, char) => S.addHuman(room, id, id, null, char);
  // Cria a sala com humanos estáticos (sem IA nem clientes), mapa aberto e o
  // cronograma automático do raio desligado (o teste enfileira o que precisar).
  const startRoom = (room, now0, chars) => {
    const ps = chars.map(([id, ch]) => human(room, id, ch));
    S.startMatch(room, now0);
    room.map = openMap();
    room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
    const ev = room.events;
    ev.plan = []; ev.idx = 0; ev.pending = []; ev.placed = 0;
    return ps;
  };
  const queueBolt = (room, x, y, at, potency) => {
    room.events.pending.push({ x, y, at: NOW0 + at, markAt: NOW0 + at - 2000, potency });
  };
  const flame = (x, y, boom, kind, now, owner) => ({
    x, y, boom, kind: kind || 'default', until: now + 5000, created: now, char: 'robo', owner: owner || 'h2',
  });
  const snaps = (room, now) => S.snapshot(room, now);
  const snapP = (room, id, now) => snaps(room, now).players.find((q) => q.id === id);
  const boltFx = (room) => room.fx.filter((f) => f.k === 'boltStrike');
  const withRandom = (v, fn) => {
    const orig = Math.random;
    Math.random = () => v;
    try { return fn(); } finally { Math.random = orig; }
  };

  try {
    // -----------------------------------------------------------------------
    // A) Agenda, potência, fila de marcações e snapshot de event.strikes.
    // -----------------------------------------------------------------------
    {
      const s90 = RULES.buildBoltSchedule(90000);
      const s60 = RULES.buildBoltSchedule(60000);
      const s120 = RULES.buildBoltSchedule(120000);
      const last90 = s90.strikes[s90.strikes.length - 1];
      const last60 = s60.strikes[s60.strikes.length - 1];
      const last120 = s120.strikes[s120.strikes.length - 1];
      assert(
        RULES.BOLT_WARN_MS === 2000 && RULES.BOLT_BASE_INTERVAL_MS === 5000 && RULES.BOLT_MIN_INTERVAL_MS === 2000 &&
          RULES.BOLT_INTERVAL_DECAY === 0.8 && RULES.BOLT_END_GUARD_MS === 3000 && RULES.BOLT_BASE_SUPERCHARGED_MS === 6000 &&
          RULES.BOLT_ROBOT_CD_MS === 12000 &&
          RULES.BOLT_SPEED_BONUS === 1.5 && RULES.BOLT_CD_REDUCTION === 0.3 && RULES.BOLT_STUN_MS === 1000 &&
          RULES.BOLT_SHOCK_MS === 3000 && RULES.BOLT_SHOCK_SLOW === 0.5 &&
          RULES.BOLT_HARD_STUN_MS === 2000 && RULES.BOLT_HARD_SHOCK_MS === 5000 && RULES.BOLT_HARD_INTERVAL_DECAY === 0.6 &&
          !('BOLT_WEAK_BELOW' in RULES) &&
          RULES.NUKE_DAZE_MS === 3000 && RULES.NUKE_DAZE_MIN === 0.01 && RULES.NUKE_DAZE_MAX === 0.2 &&
          RULES.BOLT_WARN_MS === 2000 && RULES.BOLT_BASE_SUPERCHARGED_MS === 6000 && RULES.BOLT_SPEED_BONUS === 1.5 &&
          RULES.BOLT_CD_REDUCTION === 0.3 && RULES.BOLT_STUN_MS === 1000 && RULES.BOLT_SHOCK_MS === 3000 && RULES.BOLT_SHOCK_SLOW === 0.5 &&
          RULES.NUKE_DAZE_MS === 3000 && RULES.NUKE_DAZE_MIN === 0.01 && RULES.NUKE_DAZE_MAX === 0.2 && RULES.buildEventTimes === undefined && RULES.GEM_WARN_MS === undefined,
        'v1.8/v1.10: constantes BOLT_*/NUKE_DAZE_* em shared/rules.js (aviso 2 s, base 5 s, piso 2 s, decay 0,8, guarda 3 s, Supercharged 6 s, CD fixo do Robô para receber raio 12 s, +150%, −30%, Shock 1 s/3 s/50%, modo difícil stun 2 s / lentidão 5 s / decay 0,6, sem BOLT_WEAK_BELOW, Atordoamento 3 s 1%–20%) e GEM_*/buildEventTimes removidos'
      );
      assert(
        s90.firstMarkAt === 22500 && s90.strikes.length === 28 &&
          s90.strikes[0].at === 24500 && s90.strikes[0].markAt === 22500 && s90.strikes[0].potency === 1 &&
          s90.strikes[1].at === 29500 && s90.strikes[1].potency === 0.8 && s90.strikes[2].at === 33500 && s90.strikes[2].potency === 0.64 &&
          s90.strikes[3].at === 36700 && s90.strikes[3].potency === 0.512 && s90.strikes[4].at === 39260 && s90.strikes[4].potency === 0.4096 &&
          s90.strikes[5].at === 41308 && s90.strikes[5].potency === 0.4 &&
          s90.strikes[6].at === 43308 && last90.at === 85308 && last90.potency === 0.4 && last90.markAt === 83308,
        'v1.8: em 1:30 são 28 raios — 1ª marca 22,5 s, impactos 24,5/29,5/33,5/36,7/39,26/41,308 s e 7–28 de 43,308 a 85,308 s com potência 1→0,8→0,64→0,512→0,4096→0,4 (piso)'
      );
      assert(
        s60.strikes.length === 17 && last60.at === 55808 && s120.strikes.length === 40 && last120.at === 116808,
        'v1.8: 1:00 → 17 raios (último 55,808 s) e 2:00 → 40 raios (último 116,808 s)'
      );
      const schedOk = (sc, limit) =>
        sc.firstMarkAt === limit / 4 && sc.strikes[0].at === limit / 4 + 2000 &&
        sc.strikes.every((st) => st.markAt === st.at - 2000 && st.potency >= 0.4 && st.potency <= 1 && st.at <= limit - 3000) &&
        sc.strikes.every((st, i) => i === 0 || Math.abs((st.at - sc.strikes[i - 1].at) - Math.max(2000, 5000 * sc.strikes[i - 1].potency)) < 1e-6);
      assert(
        schedOk(s60, 60000) && schedOk(s90, 90000) && schedOk(s120, 120000),
        'v1.8: agenda respeita T/4, aviso de 2 s em todo impacto, g(n)=max(2000, 5000×0,8^(n−1)), p(n)=g(n)/5000 com piso 0,4 e último impacto ≤ T−3 s em 1:00/1:30/2:00'
      );

      // Rodada real de 1:30: evento criado pelo mapa (sem enfileirar à mão).
      const room = mkRoom('arena-voltaica', 90);
      const [h1, h2] = [human(room, 'h1', 'maga'), human(room, 'h2', 'neve')];
      S.startMatch(room, NOW0);
      room.map = openMap(); room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
      place(h1, 3, 3); place(h2, 11, 9);
      const ev0 = S.snapshot(room, NOW0).event;
      assert(
        ev0 && ev0.kind === 'voltaic-gem' && ev0.name === 'Raio da Arena Voltaica' && ev0.strikes &&
          Array.isArray(ev0.strikes.pending) && ev0.strikes.pending.length === 0 && ev0.strikes.placed === 0 &&
          ev0.strikes.total === 28 && ev0.strikes.nextIn === 24500 && ev0.strikes.marking === false && ev0.strikes.warnMs === 2000 &&
          !('cadenceMs' in ev0.strikes) && !('cells' in ev0.strikes) && !('pendingLabel' in ev0) && !('nextLabel' in ev0) && !('icon' in ev0) && !('tone' in ev0),
        'v1.8: snapshot inicial da Arena Voltaica — strikes {placed 0, total 28, pending [], nextIn 24500 (até o 1º impacto), marking false, warnMs 2000}, sem cadenceMs/cells e sem labels antigos do selo'
      );
      S.updateArenaEvents(room, NOW0 + 22499);
      const evPre = snaps(room, NOW0 + 22499).event.strikes;
      assert(
        evPre.pending.length === 0 && evPre.nextIn === 2001 && evPre.marking === false && room.events.pending.length === 0,
        'v1.8: 1 ms antes de T/4 (22,5 s) nada foi marcado ainda; nextIn conta até o próximo impacto (24500−22499 = 2001)'
      );
      withRandom(0.5, () => S.updateArenaEvents(room, NOW0 + 22500));
      const evMark = snaps(room, NOW0 + 22500).event.strikes;
      const pd = evMark.pending[0];
      assert(
        evMark.pending.length === 1 && pd.x === 7 && pd.y === 6 && pd.in === 2000 && pd.potency === 1 && pd.warnMs === 2000 &&
          evMark.marking === true && evMark.placed === 0 && evMark.nextIn === 2000,
        'v1.8: em T/4 (22,5 s) a 1ª marcação entra em strikes.pending com aviso de 2 s (in 2000, warnMs 2000, potency 1), marking true e nextIn 2000'
      );
      const evMid = snaps(room, NOW0 + 23500).event.strikes;
      assert(
        evMid.pending.length === 1 && evMid.pending[0].in === 1000 && evMid.nextIn === 1000 && evMid.marking === true,
        'v1.8: 1 s após a marcação o aviso está na metade (in 1000, nextIn 1000)'
      );
      S.updateArenaEvents(room, NOW0 + 24500);
      const fxA = boltFx(room);
      const evHit = snaps(room, NOW0 + 24500);
      assert(
        fxA.length === 1 && fxA[0].x === 7 && fxA[0].y === 6 && fxA[0].robotHit === false && fxA[0].weak === false && fxA[0].potency === 1 &&
          Array.isArray(fxA[0].cells) && fxA[0].cells.length === 5 && fxA[0].cells[0].x === 7 && fxA[0].cells[0].y === 6 &&
          evHit.event.strikes.placed === 1 && evHit.event.strikes.pending.length === 0 && evHit.event.strikes.marking === false &&
          evHit.event.strikes.nextIn === 5000 && evHit.fx && evHit.fx.some((f) => f.k === 'boltStrike' && f.x === 7 && f.y === 6),
        'v1.8: em T/4+2 s (24,5 s) o 1º raio impacta em (7,6): fx boltStrike no snapshot {x,y,cells(5),robotHit:false,weak:false,potency:1}, placed 1, pending limpo e nextIn 5000 até o 2º impacto (29,5 s)'
      );
      assert(
        h1.alive && h2.alive && !(h1.stunUntil) && !(h2.stunUntil) && !fxA.some((f) => f.robotHit),
        'v1.8: impacto do 1º raio fora da cruz não atinge os jogadores distantes (3,3) e (11,9) — seguem sem Shock e vivos'
      );
      withRandom(0.5, () => S.updateArenaEvents(room, NOW0 + 27500));
      const evMark2 = snaps(room, NOW0 + 27500).event.strikes;
      assert(
        evMark2.pending.length === 1 && evMark2.pending[0].potency === 0.8 && evMark2.pending[0].in === 2000 && evMark2.pending[0].warnMs === 2000,
        'v1.8: a 2ª marcação (27,5 s) chega com potência 0,8 e 2 s de aviso'
      );
      S.updateArenaEvents(room, NOW0 + 29500);
      assert(
        boltFx(room).length === 2 && boltFx(room)[1].potency === 0.8 && snaps(room, NOW0 + 29500).event.strikes.placed === 2,
        'v1.8: 2º impacto (29,5 s, g(1)=4 s depois do 1º) usa a potência 0,8'
      );

      // Fila com mais de uma marcação pendente (ticks atrasados / entradas manuais).
      room.events.plan = []; room.events.idx = 0; room.events.pending = []; room.events.placed = 0;
      room.fx = [];
      room.events.pending.push(
        { x: 5, y: 6, at: NOW0 + 40000, markAt: NOW0 + 38000, potency: 0.4 },
        { x: 8, y: 4, at: NOW0 + 42000, markAt: NOW0 + 40000, potency: 0.4 }
      );
      let snQ = snaps(room, NOW0 + 39000).event.strikes;
      assert(
        snQ.pending.length === 2 && snQ.pending[0].x === 5 && snQ.pending[0].in === 1000 && snQ.pending[0].potency === 0.4 && snQ.pending[0].warnMs === 2000 &&
          snQ.pending[1].x === 8 && snQ.pending[1].y === 4 && snQ.pending[1].in === 3000 && snQ.nextIn === 1000 && snQ.placed === 0 && snQ.marking === true,
        'v1.8: fila de marcações pendentes — snapshot lista as 2 em ordem com in/nextIn até o impacto mais antigo, warnMs 2000 e marking true'
      );
      S.updateArenaEvents(room, NOW0 + 40000);
      snQ = snaps(room, NOW0 + 40000).event.strikes;
      assert(
        boltFx(room).length === 1 && boltFx(room)[0].x === 5 && boltFx(room)[0].y === 6 &&
          snQ.pending.length === 1 && snQ.pending[0].x === 8 && snQ.pending[0].in === 2000 && snQ.placed === 1 && snQ.nextIn === 2000,
        'v1.8: fila processa o impacto mais antigo primeiro (5,6) e mantém o segundo pendente com in 2000'
      );
      S.updateArenaEvents(room, NOW0 + 42000);
      snQ = snaps(room, NOW0 + 42000).event.strikes;
      assert(
        boltFx(room).length === 2 && boltFx(room)[1].x === 8 && boltFx(room)[1].y === 4 && snQ.pending.length === 0 && snQ.placed === 2 && snQ.marking === false,
        'v1.8: no instante do 2º impacto (42 s) a fila esvazia e placed vai a 2'
      );

      // v1.9: Campos Gramados — Rajada de Vento (meadow-gust): plano aleatório
      // no início da rodada, rajada ativa no snapshot, empurrão para a esquerda
      // de humanos e bots respeitando bombas/paredes, fx gustStart/gustEnd.
      const camp = mkRoom('campos-gramados', 90);
      const [c1, c2] = [human(camp, 'c1', 'robo'), human(camp, 'c2', 'maga')];
      const bot = S.addBot(camp, { slot: 2, char: 'neve', level: 'easy' });
      S.startMatch(camp, NOW0);
      const defaultPlan = camp.events.plan.map((g) => ({ ...g }));
      camp.map = openMap(); place(c1, 3, 3); place(c2, 11, 9); place(bot, 9, 9); camp.bombs = []; camp.flames = []; camp.powerups = [];
      // Bomba em (2,3): a caixa de c1 (centro em 3,3 = x 168) para ao encostar
      // nela (x >= 157: 144 + HALF 13), sem atravessar nem empurrar a bomba.
      camp.bombs.push({ id: 9901, x: 2, y: 3, owner: null, kind: 'default', range: 1, placedAt: NOW0, explodeAt: NOW0 + 999999 });
      const evC = camp.events;
      evC.plan = [
        { startAt: 1000, endAt: 3000, durationMs: 2000, speed: 0.08, power: 0.5 },
        { startAt: 4400, endAt: 6400, durationMs: 2000, speed: 0.10, power: 1 },
      ];
      evC.idx = 0; evC.gust = null; evC.pending = []; camp.fx = [];
      const ce0 = snaps(camp, NOW0).event;
      assert(
        defaultPlan.length >= 6 && defaultPlan[0].startAt === 10800 &&
          defaultPlan.every((g, i) => g.speed >= 0.06 && g.speed <= 0.10 && g.durationMs >= 2600 && g.durationMs <= 4200 &&
            g.endAt <= 87000 && (i === 0 || g.startAt - defaultPlan[i - 1].endAt >= 5000)),
        'v1.9: rodada real de Campos Gramados (1:30) nasce com plano aleatório de Rajadas de Vento (1ª em 10,8 s, pico 0,06–0,10 px/ms, 2,6–4,2 s, 6–10 rajadas, fim ≤ 87 s, intervalo ≥ 5 s)'
      );
      assert(
        ce0 && ce0.kind === 'meadow-gust' && ce0.name === 'Rajada de Vento' && ce0.strikes &&
          Array.isArray(ce0.strikes.pending) && ce0.strikes.pending.length === 0 && ce0.strikes.total === 0 && ce0.strikes.placed === 0 &&
          ce0.strikes.marking === false && ce0.strikes.nextIn === null && ce0.strikes.warnMs === 0 &&
          ce0.gust && ce0.gust.active === false && ce0.gust.dir === -1 && ce0.gust.in === 1000 && ce0.gust.total === 2 &&
          ce0.gust.count === 0 && ce0.gust.speed === 0 && ce0.gust.power === 0 && ce0.gust.left === 0 && ce0.gust.durationMs === 0,
        'v1.9: snapshot inicial de Campos Gramados — kind meadow-gust "Rajada de Vento", strikes zerado e gust {active false, dir -1, in 1000 (até a 1ª rajada), total 2, count 0, speed/power/left/durationMs 0}'
      );
      S.updateArenaEvents(camp, NOW0 + 999);
      const ce999 = snaps(camp, NOW0 + 999).event;
      assert(
        ce999.gust.active === false && ce999.gust.in === 1 && c1.x === 168 && c2.x === 552 && bot.x === 456 && camp.fx.length === 0,
        'v1.9: 1 ms antes da 1ª rajada nada se move e o snapshot conta gust.in 1'
      );
      S.updateArenaEvents(camp, NOW0 + 1000);
      const ce1000 = snaps(camp, NOW0 + 1000).event;
      assert(
        ce1000.gust.active === true && ce1000.gust.speed === 0.08 && ce1000.gust.power === 0.5 && ce1000.gust.left === 2000 &&
          ce1000.gust.durationMs === 2000 && ce1000.gust.count === 1 && ce1000.gust.in === 3400 && ce1000.gust.total === 2 &&
          camp.fx.some((f) => f.k === 'gustStart' && f.dir === -1 && f.speed === 0.08 && f.power === 0.5 && f.durationMs === 2000) &&
          c1.x === 168 && c2.x === 552 && bot.x === 456,
        'v1.9: em 1 s a 1ª rajada começa (fx gustStart, gust {active true, dir -1, speed 0.08, power 0.5, left 2000, durationMs 2000, count 1, in 3400}) sem deslocar no tick de início'
      );
      // Envelope suave no servidor: passos de 50 ms; o deslocamento de cada
      // passo é speed × gustEnvelope(t, 2000) × 50 ms (rampa = min(900; 35% de
      // 2000) = 700 ms → área efetiva 1300 ms: 0,08 → 104 px; 0,10 → 130 px).
      const runGust = (startOff, endOff, speed) => {
        const deltas = [];
        let exp = 0;
        for (let t = startOff + 50; t <= endOff; t += 50) {
          const before = c2.x;
          S.updateArenaEvents(camp, NOW0 + t);
          deltas.push(before - c2.x);
          exp += speed * RULES.gustEnvelope(t - startOff, 2000) * 50;
        }
        return { deltas, exp };
      };
      camp.fx = [];
      const g1 = runGust(1000, 3000, 0.08);
      const g1Peak = Math.max(...g1.deltas);
      const g1Total = 552 - c2.x;
      assert(
        g1.deltas[0] < 0.1 && g1Peak > 3.9 && g1Peak <= 4 + 1e-9 && g1.deltas[g1.deltas.length - 1] === 0 &&
          g1.deltas[1] < g1.deltas[5] && g1.deltas[g1.deltas.length - 2] < 0.1 &&
          Math.abs(g1Total - g1.exp) < 1e-6 && Math.abs(g1Total - 104) < 1e-6 &&
          Math.abs(bot.x - (456 - 104)) < 1e-6 && c1.x >= 157 && c1.x <= 157.1 &&
          Math.abs(c2.y - 456) < 0.01 && Math.abs(bot.y - 456) < 0.01 && c1.dir === 0 && c2.dir === 0 && bot.dir === 0 &&
          camp.bombs.length === 1 && camp.bombs[0].x === 2 && camp.bombs[0].y === 3,
        'v1.9: rajada com envelope suave — primeiros 50 ms quase parados (< 0,1 px, sem solavanco), pico de 4 px/50 ms (0,08 px/ms) no platô, último passo 0 px no fim da rampa; total 104 px = 0,08 × (2000 − 700) em c2 e no bot; c1 para em x 157 ao encostar na bomba (2,3) sem atravessar/empurrar; ninguém muda de direção nem de y — ' +
          JSON.stringify({ first: g1.deltas[0], peak: g1Peak, last: g1.deltas[g1.deltas.length - 1], total: g1Total, exp: g1.exp, c1x: c1.x, botx: bot.x })
      );
      const ceEnd = snaps(camp, NOW0 + 3000).event;
      assert(
        ceEnd.gust.active === false && ceEnd.gust.left === 0 && ceEnd.gust.speed === 0 && ceEnd.gust.power === 0 && ceEnd.gust.count === 1 &&
          ceEnd.gust.in === 1400 && camp.fx.some((f) => f.k === 'gustEnd') && Math.abs(c2.x - 448) < 1e-6 &&
          Math.abs(bot.x - 352) < 1e-6 && c1.x >= 157 && c1.x <= 157.1,
        'v1.9: no fim da 1ª rajada (3 s) fx gustEnd, gust volta a inativo (left 0, speed 0, in 1400 até a 2ª), o último tick não desloca (envelope 0 no fim) e as posições ficam estáveis'
      );
      S.updateArenaEvents(camp, NOW0 + 4400);
      const ce2 = snaps(camp, NOW0 + 4400).event;
      assert(
        ce2.gust.active === true && ce2.gust.speed === 0.10 && ce2.gust.power === 1 && ce2.gust.count === 2 && ce2.gust.in === null &&
          ce2.gust.left === 2000 && ce2.gust.durationMs === 2000,
        'v1.9: em 4,4 s começa a 2ª rajada (count 2, speed 0.10, power 1, in null, left 2000)'
      );
      camp.fx = [];
      const g2 = runGust(4400, 6400, 0.10);
      assert(
        Math.abs((448 - c2.x) - 130) < 1e-6 && Math.abs((352 - bot.x) - 130) < 1e-6 &&
          g2.deltas[0] < 0.1 && Math.abs(Math.max(...g2.deltas) - 5) < 1e-9 && g2.deltas[g2.deltas.length - 1] === 0 &&
          c1.x >= 157 && c1.x <= 157.1,
        'v1.9: 2ª rajada com envelope suave (0,10 px/ms, 2000 ms) empurra c2 e o bot 130 px = 0,10 × (2000 − 700), com pico de 5 px/50 ms e sem salto no início/fim; c1 continua bloqueado na bomba — ' +
          JSON.stringify({ c2x: c2.x, botx: bot.x, first: g2.deltas[0], peak: Math.max(...g2.deltas), last: g2.deltas[g2.deltas.length - 1] })
      );
      const ceDone = snaps(camp, NOW0 + 6400).event;
      assert(
        ceDone.gust.active === false && ceDone.gust.in === null && ceDone.gust.count === 2 && ceDone.gust.total === 2 &&
          ceDone.strikes.total === 0 && !camp.fx.some((f) => f.k === 'boltStrike') && Math.abs(c2.x - 318) < 1e-6 && Math.abs(bot.x - 222) < 1e-6,
        'v1.9: após a última rajada (6,4 s) gust inativo com count = total = 2, in null, sem raios/boltStrike e posições estáveis (c2 318, bot 222)'
      );
    }

    // -----------------------------------------------------------------------
    // B) Alvo sempre no miolo atual (nunca borda externa), inclusive casas
    //    ocupadas; forte × fraco decidido pelos bounds no instante do impacto.
    // -----------------------------------------------------------------------
    {
      const room = mkRoom('arena-voltaica', 90);
      const [b1, b2] = [human(room, 'b1', 'maga'), human(room, 'b2', 'neve')];
      S.startMatch(room, NOW0);
      room.map = openMap(); place(b1, 3, 3); place(b2, 11, 9); room.fx = [];
      const ev = room.events;
      const pickWith = (rand, bounds) => {
        ev.pending = []; ev.plan = [{ at: 2000, markAt: 0, potency: 1 }]; ev.idx = 0; ev.startedAt = NOW0;
        if (bounds) { ev.bounds = bounds; ev.shrinkDone = true; }
        withRandom(rand, () => S.updateArenaEvents(room, NOW0));
        return ev.pending[0];
      };
      const c00 = pickWith(0);
      const c11 = pickWith(0.999999);
      assert(
        c00 && c00.x === 1 && c00.y === 1 && c11 && c11.x === 13 && c11.y === 11,
        'v1.8: com miolo 13×11 o sorteio extremo cai em (1,1) e (13,11) — dentro do miolo, nunca na borda externa (0/14 e 0/12)'
      );
      const nb = { l: 2, r: 12, t: 2, b: 10 };
      const s0 = pickWith(0, nb);
      const s1 = pickWith(0.999999, nb);
      assert(
        s0 && s0.x === 2 && s0.y === 2 && s1 && s1.x === 12 && s1.y === 10,
        'v1.8: após o fechamento o sorteio usa os bounds atuais (miolo 11×9: (2,2) a (12,10))'
      );
      let allInside = true;
      let hitsBlocked = false;
      room.map[7][8] = S.T_BRICK;
      room.map[7][9] = S.T_WALL;
      for (let i = 0; i < 36; i++) {
        const s = pickWith(i / 36, { l: 1, r: 13, t: 1, b: 11 });
        if (!s || s.x < 1 || s.x > 13 || s.y < 1 || s.y > 11) allInside = false;
        if (s && ((s.x === 8 && s.y === 7) || (s.x === 9 && s.y === 7))) hitsBlocked = true;
      }
      assert(
        allInside && !hitsBlocked,
        'v1.9.1: 36 sorteios do raio ficam em 1..13 × 1..11 e nunca caem em tijolo (8,7) nem parede (9,7) — alvo só em casas livres'
      );

      // v1.9.1: em QUALQUER modo (Normal ou Difícil) o alvo do raio só cai em
      // blocos livres (casas T_EMPTY) dentro dos limites atuais do miolo; sem
      // nenhuma casa livre, cai no sorteio uniforme do miolo (fallback).
      const hb = { l: 1, r: 13, t: 1, b: 11 };
      const freeMap = new Map();
      for (let y = hb.t; y <= hb.b; y++) {
        for (let x = hb.l; x <= hb.r; x++) {
          const m = (x + y) % 3;
          room.map[y][x] = m === 0 ? S.T_EMPTY : (m === 1 ? S.T_WALL : S.T_BRICK);
          if (m === 0) freeMap.set(x + ',' + y, [x, y]);
        }
      }
      const drawsFree = (hard) => {
        ev.hard = hard; ev.difficulty = hard ? 'hard' : 'normal';
        const seen = new Set();
        let allFree = true;
        for (let i = 0; i < 120; i++) {
          const s = pickWith(i / 120, hb);
          if (!s || s.x < hb.l || s.x > hb.r || s.y < hb.t || s.y > hb.b || !freeMap.has(s.x + ',' + s.y)) allFree = false;
          else seen.add(s.x + ',' + s.y);
        }
        const lo = pickWith(0, hb);
        const hi = pickWith(0.999999, hb);
        return { allFree, seen, lo, hi };
      };
      const normal = drawsFree(false);
      const hard = drawsFree(true);
      // Fallback: miolo 3×3 todo fechado com paredes → nenhuma casa T_EMPTY.
      for (let y = 5; y <= 7; y++) for (let x = 7; x <= 9; x++) room.map[y][x] = S.T_WALL;
      ev.hard = false; ev.difficulty = 'normal';
      const fbNorm = pickWith(0.5, { l: 7, r: 9, t: 5, b: 7 });
      ev.hard = true; ev.difficulty = 'hard';
      const fbHard = pickWith(0.5, { l: 7, r: 9, t: 5, b: 7 });
      const inFallback = (s) => !!s && s.x >= 7 && s.x <= 9 && s.y >= 5 && s.y <= 7;
      assert(
        normal.allFree && normal.seen.size === freeMap.size &&
          hard.allFree && hard.seen.size === freeMap.size &&
          normal.lo && normal.lo.x === 2 && normal.lo.y === 1 && normal.hi && normal.hi.x === 13 && normal.hi.y === 11 &&
          hard.lo && hard.lo.x === 2 && hard.lo.y === 1 && hard.hi && hard.hi.x === 13 && hard.hi.y === 11 &&
          inFallback(fbNorm) && inFallback(fbHard),
        'v1.9.1 (raio): miolo 13×11 misto (' + freeMap.size + ' casas T_EMPTY entre paredes/tijolos) — no Normal E no Difícil os 120 sorteios caem TODOS em T_EMPTY dentro dos bounds, percorrendo as ' + freeMap.size + ' livres (extremos: ' + (normal.lo ? normal.lo.x + ',' + normal.lo.y : '?') + ' e ' + (normal.hi ? normal.hi.x + ',' + normal.hi.y : '?') + '); sem nenhuma casa livre no miolo o evento não trava e usa o fallback uniforme dentro dos bounds (' + (fbNorm ? fbNorm.x + ',' + fbNorm.y : '?') + ')'
      );

      // Impacto sempre em cruz de 5 casas em qualquer tamanho de miolo
      // (13×11, 11×9, 9×7, 7×5 e 5×5), com o fechamento em anéis rodando
      // junto: não existe mais raio fraco (`weak` é sempre false).
      const r2 = mkRoom('arena-voltaica', 90);
      const [k1, k2] = startRoom(r2, NOW0, [['k1', 'maga'], ['k2', 'neve']]);
      place(k1, 2, 2); place(k2, 12, 10);
      r2.fx = [];
      // 1) 24,5 s: miolo 13×11 → cruz.
      queueBolt(r2, 8, 6, 24500, 1);
      S.updateArenaEvents(r2, NOW0 + 24500);
      let fx = boltFx(r2);
      assert(
        fx.length === 1 && fx[0].weak === false && fx[0].cells.length === 5 &&
          ['8,6', '9,6', '7,6', '8,7', '8,5'].every((k) => fx[0].cells.some((c) => c.x + ',' + c.y === k)),
        'v1.10: com miolo 13×11 o impacto é sempre em cruz de alcance 1 com 5 casas [alvo, +x, −x, +y, −y] (weak false)'
      );
      // 2) 32 s: 1 anel fechado (11×9) → cruz.
      queueBolt(r2, 8, 6, 32000, 0.4);
      S.updateArenaEvents(r2, NOW0 + 32000);
      fx = boltFx(r2);
      assert(
        fx.length === 2 && fx[1].weak === false && fx[1].cells.length === 5 && r2.events.bounds.l === 2 && r2.events.bounds.r === 12 &&
          r2.events.bounds.t === 2 && r2.events.bounds.b === 10,
        'v1.10: miolo 11×9 (1 anel fechado) continua em cruz de 5 casas (weak false)'
      );
      // 3) 49,999 s (miolo 9×7) → cruz; 4) 50,000 s (3º anel fecha antes do
      //    raio no mesmo tick → 7×5) → continua cruz de 5 casas.
      queueBolt(r2, 8, 5, 49999, 0.4);
      queueBolt(r2, 9, 5, 50000, 0.4);
      S.updateArenaEvents(r2, NOW0 + 49999);
      fx = boltFx(r2);
      assert(
        fx.length === 3 && fx[2].x === 8 && fx[2].weak === false && fx[2].cells.length === 5 && r2.events.bounds.l === 3 && r2.events.bounds.r === 11 &&
          r2.events.bounds.t === 3 && r2.events.bounds.b === 9,
        'v1.10: miolo 9×7 (2 anéis) em cruz de 5 casas (weak false)'
      );
      S.updateArenaEvents(r2, NOW0 + 50000);
      fx = boltFx(r2);
      assert(
        fx.length === 4 && fx[3].x === 9 && fx[3].y === 5 && fx[3].weak === false && fx[3].cells.length === 5 &&
          fx[3].cells.map((c) => c.x + ',' + c.y).join(' ') === '9,5 10,5 8,5 9,6 9,4' &&
          r2.events.bounds.l === 4 && r2.events.bounds.r === 10 && r2.events.bounds.t === 4 && r2.events.bounds.b === 8,
        'v1.10: 7×5 (3º anel fechado no mesmo tick) NÃO tem mais raio fraco — impacto em cruz de 5 casas (alvo/+x/−x/+y/−y, weak false)'
      );
      // 5) 65 s: 5×5 → cruz de 5 casas.
      queueBolt(r2, 6, 6, 65000, 0.4);
      S.updateArenaEvents(r2, NOW0 + 65000);
      fx = boltFx(r2);
      assert(
        fx.length === 5 && fx[4].weak === false && fx[4].cells.length === 5 &&
          fx[4].cells.map((c) => c.x + ',' + c.y).join(' ') === '6,6 7,6 5,6 6,7 6,5' &&
          r2.events.bounds.l === 5 && r2.events.bounds.r === 9 && r2.events.bounds.t === 4 && r2.events.bounds.b === 8,
        'v1.10: miolo 5×5 (4 anéis) também é cruz de 5 casas (weak false) — o raio não tem mais versão fraca'
      );

      // Bounds projetados e área auxiliar usada pela IA dos bots.
      const pr = mkRoom('arena-voltaica', 90);
      S.addHuman(pr, 'p1', 'p1', null, 'robo');
      S.startMatch(pr, NOW0);
      const fmtB = (b) => [b.l, b.r, b.t, b.b].join(',');
      const bp = (dt) => fmtB(S.projectedBoundsAt(pr, NOW0 + dt));
      assert(
        bp(29000) === '1,13,1,11' && bp(31000) === '2,12,2,10' && bp(41000) === '3,11,3,9' && bp(51000) === '4,10,4,8' && bp(61000) === '5,9,4,8',
        'v1.8: projectedBoundsAt projeta o miolo pelos anéis agendados (13×11 → 11×9 → 9×7 → 7×5 → 5×5)'
      );
      const areaA = S.boltAreaForStrike(pr, { x: 8, y: 6, at: NOW0 + 41000 });
      const areaB = S.boltAreaForStrike(pr, { x: 8, y: 6, at: NOW0 + 51000 });
      const areaE = S.boltAreaForStrike(pr, { x: 0, y: 0, at: NOW0 + 1000 });
      assert(
        areaA.length === 5 && areaA.some(([x, y]) => x === 8 && y === 6) && areaA.some(([x, y]) => x === 7 && y === 6) &&
          areaA.map(([x, y]) => x + ',' + y).join(' ') === '8,6 9,6 7,6 8,7 8,5' &&
          areaB.length === 5 && areaB.some(([x, y]) => x === 7 && y === 6) && areaB.some(([x, y]) => x === 9 && y === 6) &&
          areaB.some(([x, y]) => x === 8 && y === 7) && areaB.some(([x, y]) => x === 8 && y === 5) &&
          areaE.length === 3 && areaE.every(([x, y]) => x >= 0 && y >= 0 && x < S.COLS && y < S.ROWS),
        'v1.10: boltAreaForStrike devolve sempre a cruz de 5 casas (9×7 e 7×5) recortada nos limites do mapa (canto (0,0) → 3 casas)'
      );

      // Alvo marcado continua válido se o anel fechar a casa antes do impacto.
      const rc = mkRoom('arena-voltaica', 90);
      const [q1, q2] = startRoom(rc, NOW0, [['q1', 'maga'], ['q2', 'neve']]);
      place(q1, 8, 6); place(q2, 11, 9);
      rc.fx = [];
      rc.events.pending.push({ x: 1, y: 5, at: NOW0 + 30500, markAt: NOW0 + 28500, potency: 0.4 });
      S.updateArenaEvents(rc, NOW0 + 30000); // 1º anel fechado: coluna 1 vira parede
      const sealedNow = rc.map[5][1] === S.T_WALL && rc.events.pending.length === 1 && boltFx(rc).length === 0;
      S.updateArenaEvents(rc, NOW0 + 30500);
      const fxSealed = boltFx(rc);
      const cellsSealed = fxSealed[0] ? fxSealed[0].cells.map((c) => c.x + ',' + c.y).sort().join(' ') : '';
      assert(
        sealedNow && fxSealed.length === 1 && fxSealed[0].x === 1 && fxSealed[0].y === 5 && fxSealed[0].weak === false && fxSealed[0].cells.length === 5 &&
          cellsSealed === '0,5 1,4 1,5 1,6 2,5' && rc.map[5][1] === S.T_WALL && q1.alive && q2.alive,
        'v1.8/v1.10: alvo marcado em (1,5) continua válido mesmo depois de o anel fechar a casa (vira parede em 30 s); aos 30,5 s o raio cai ali com cruz de 5 casas recortada no mapa (5 casas, weak false) e nada muda no tabuleiro'
      );
    }

    // -----------------------------------------------------------------------
    // B2) v1.10: Modo difícil do Raio (`room.settings.difficulty === 'hard'`):
    //     cronograma com decaimento 0,6 (mais raios, piso 0,4 mais cedo),
    //     Shock 2 s × p de stun + 5 s × p de lentidão, sala gera o plano hard
    //     no startMatch, cruz de 5 casas também em 7×5/5×5 (alvo mata não-Robô
    //     e Robô em CD; Robô fora do CD absorve; adjacente leva Shock).
    // -----------------------------------------------------------------------
    {
      // (a) Cronograma hard: 1:30 → 34 raios (contra 28 no normal), 1ª
      //     marcação em T/6 (mais cedo que T/4 do normal), 1º impacto em
      //     T/6 + 2 s, intervalos max(2000, 5000×p) com p(n) =
      //     max(0,4, 0,6^n), último ≤ T − 3 s.
      const s90h = RULES.buildBoltSchedule(90000, 'hard');
      const s90n = RULES.buildBoltSchedule(90000);
      const hardSchedOk = (sc, limit) =>
        sc.firstMarkAt === limit / 6 && sc.strikes[0].at === limit / 6 + 2000 && sc.strikes[0].potency === 1 &&
        sc.strikes.every((st) => st.markAt === st.at - 2000 && st.potency >= 0.4 && st.potency <= 1 && st.at <= limit - 3000) &&
        sc.strikes.every((st, i) => Math.abs(st.potency - Math.round(Math.max(0.4, Math.pow(0.6, i)) * 1e6) / 1e6) < 1e-9) &&
        sc.strikes.every((st, i) => i === 0 || Math.abs((st.at - sc.strikes[i - 1].at) - Math.max(2000, 5000 * sc.strikes[i - 1].potency)) < 1e-6);
      const s120h = RULES.buildBoltSchedule(120000, 'hard');
      assert(
        RULES.BOLT_HARD_FIRST_DIV === 6 && RULES.BOLT_HARD_FIRST_FRAC === 1 / 6 &&
          s90h.firstMarkAt === 15000 && s90h.strikes.length === 34 && s90h.strikes.length > s90n.strikes.length &&
          s90h.strikes[0].at === 17000 && s90h.strikes[0].at < s90n.strikes[0].at &&
          s90h.strikes[0].markAt === 15000 && s90h.strikes[0].potency === 1 &&
          s90h.strikes[1].at === 22000 && s90h.strikes[1].potency === 0.6 &&
          s90h.strikes[2].at === 25000 && s90h.strikes[2].potency === 0.4 &&
          s90h.strikes[33].at === 87000 && s90h.strikes[33].potency === 0.4 &&
          hardSchedOk(s90h, 90000) && hardSchedOk(s120h, 120000) && s120h.firstMarkAt === 20000 &&
          s120h.strikes[0].at === 22000 && s120h.strikes[2].at === 30000 && s120h.strikes.length === 46 &&
          s120h.strikes[45].at === 116000 &&
          RULES.buildBoltSchedule(90000, 'normal').firstMarkAt === 22500 &&
          RULES.buildBoltSchedule(90000, 'normal').strikes.length === 28 && RULES.buildBoltSchedule(90000, 'medium').strikes.length === 28 &&
          RULES.buildBoltSchedule(90000, undefined).strikes.length === 28 &&
          RULES.buildBoltSchedule(90000, undefined).firstMarkAt === 22500,
        'v1.10/v1.11 (hard): buildBoltSchedule(90000, "hard") → 34 raios (normal 28), 1ª marca em T/6 = 15 s e 1º impacto em 17 s (normal 22,5 s/24,5 s), 2º em 22 s (p 0,6), 3º em 25 s (p 0,4 piso) e depois de 2 em 2 s até 87 s; intervalos max(2 s, 5 s×p) com decay 0,6, piso 0,4 e último ≤ T−3 s; 2:00 hard → marca 20 s, 1º impacto 22 s, 2º 27 s, 3º 30 s e depois de 2 em 2 s até 116 s, 46 raios'
      );

      // (b) Sala com room.settings.difficulty = 'hard': S.startMatch gera o
      //     cronograma hard em room.events e o snapshot traz event.difficulty.
      const rh = mkRoom('arena-voltaica', 90);
      rh.settings.difficulty = 'hard';
      const [hh1, hh2] = [human(rh, 'hh1', 'maga'), human(rh, 'hh2', 'neve')];
      S.startMatch(rh, NOW0);
      const evH = S.snapshot(rh, NOW0).event;
      assert(
        evH && evH.kind === 'voltaic-gem' && evH.difficulty === 'hard' && evH.strikes &&
          evH.strikes.total === 34 && evH.strikes.nextIn === 17000 && evH.strikes.warnMs === 2000 && evH.strikes.placed === 0 &&
          rh.events.difficulty === 'hard' && rh.events.hard === true && rh.events.plan.length === 34 &&
          rh.events.plan.every((st, i) => st.at === s90h.strikes[i].at && st.markAt === s90h.strikes[i].markAt && st.potency === s90h.strikes[i].potency),
        'v1.10/v1.11 (hard): sala com room.settings.difficulty = "hard" — S.startMatch gera room.events.plan com os 34 raios hard (at/markAt/potency iguais a buildBoltSchedule(90000, "hard")), ev.difficulty/ev.hard = "hard"/true e snapshot event.difficulty === "hard" com strikes.total 34 e nextIn 17000'
      );
      const rn = mkRoom('arena-voltaica', 90);
      human(rn, 'nn1', 'maga'); human(rn, 'nn2', 'neve');
      S.startMatch(rn, NOW0);
      const evN = S.snapshot(rn, NOW0).event;
      assert(
        evN && evN.difficulty === 'normal' && evN.strikes.total === 28 && rn.events.difficulty === 'normal' && rn.events.hard === false &&
          rn.events.plan.length === 28 && rn.events.plan.every((st, i) => st.at === s90n.strikes[i].at && st.potency === s90n.strikes[i].potency),
        'v1.10: sala sem dificuldade (ou normal) mantém os 28 raios do cronograma normal, ev.difficulty === "normal", ev.hard === false e snapshot event.difficulty === "normal"'
      );

      // (c) Shock no modo difícil: stun 2 s × p e lentidão 5 s × p; no normal
      //     continua 1 s × p e 3 s × p. Sempre com fator 1 − 0,5p.
      const shockProbe = (diff, potency, px, py) => {
        const r = mkRoom('arena-voltaica', 180);
        if (diff) r.settings.difficulty = diff;
        const [v] = startRoom(r, NOW0, [['v', 'maga']]);
        place(v, px, py);
        const T0 = NOW0 + 5000;
        queueBolt(r, 8, 6, 5000, potency);
        S.updateArenaEvents(r, T0);
        return { snap: snapP(r, 'v', T0), p: v, r, T0 };
      };
      const hp1 = shockProbe('hard', 1, 9, 6);
      const hp04 = shockProbe('hard', 0.4, 8, 7);
      const np1 = shockProbe(null, 1, 9, 6);
      const np04 = shockProbe('normal', 0.4, 8, 5);
      assert(
        hp1.snap.stunLeft === 2000 && hp1.snap.shockLeft === 5000 && Math.abs(hp1.snap.shockSlow - 0.5) < 1e-9 &&
          Math.abs(S.speedMultFor(hp1.p, hp1.T0 + 100) - 0.5) < 1e-9 && Math.abs(S.speedMultFor(hp1.p, hp1.T0 + 2000) - 0.5) < 1e-9 &&
          Math.abs(S.speedMultFor(hp1.p, hp1.T0 + 4999) - 0.5) < 1e-9 && S.speedMultFor(hp1.p, hp1.T0 + 5000) === 1 &&
          hp04.snap.stunLeft === 800 && hp04.snap.shockLeft === 2000 && Math.abs(hp04.snap.shockSlow - 0.2) < 1e-9,
        'v1.10 (hard): Shock no modo difícil p=1 → stunLeft 2000 e shockLeft 5000 (lentidão 0,5× até 5 s); p=0,4 → stunLeft 800 e shockLeft 2000 (fator 0,2)'
      );
      assert(
        np1.snap.stunLeft === 1000 && np1.snap.shockLeft === 3000 && Math.abs(np1.snap.shockSlow - 0.5) < 1e-9 &&
          np04.snap.stunLeft === 400 && np04.snap.shockLeft === 1200 && Math.abs(np04.snap.shockSlow - 0.2) < 1e-9,
        'v1.10: no modo normal o Shock continua 1000/3000 (p=1, fator 0,5) e 400/1200 (p=0,4, fator 0,2)'
      );

      // (d/e) Modo difícil em miolo 7×5 e 5×5: o impacto é cruz de 5 casas
      //       (não-Robô adjacente leva Shock hard), o não-Robô no alvo morre
      //       (cause bolt) e o Robô no alvo (fora do CD) absorve.
      const d75 = mkRoom('arena-voltaica', 90);
      d75.settings.difficulty = 'hard';
      const [dNeve, dMaga] = startRoom(d75, NOW0, [['dn', 'neve'], ['dm', 'maga']]);
      d75.events.plan = []; d75.events.pending = []; d75.events.idx = 0; d75.events.placed = 0;
      place(dMaga, 6, 5); place(dNeve, 7, 5);
      d75.fx = [];
      queueBolt(d75, 6, 5, 51000, 1);
      S.updateArenaEvents(d75, NOW0 + 51000);
      const fx75 = boltFx(d75);
      const snDN = snapP(d75, 'dn', NOW0 + 51000);
      const dieDM = d75.fx.find((f) => f.k === 'die' && f.id === 'dm');
      assert(
        d75.events.bounds.l === 4 && d75.events.bounds.r === 10 && d75.events.bounds.t === 4 && d75.events.bounds.b === 8 &&
          fx75.length === 1 && fx75[0].weak === false && fx75[0].cells.length === 5 &&
          fx75[0].cells.map((c) => c.x + ',' + c.y).join(' ') === '6,5 7,5 5,5 6,6 6,4' &&
          dMaga.alive === false && dieDM && dieDM.cause === 'bolt' && dieDM.x === 6 && dieDM.y === 5 &&
          dNeve.alive === true && snDN.stunLeft === 2000 && snDN.shockLeft === 5000 && Math.abs(snDN.shockSlow - 0.5) < 1e-9,
        'v1.10 (hard, 7×5): no miolo 7×5 o raio mantém a cruz de 5 casas (alvo/+x/−x/+y/−y), mata o não-Robô no alvo (die cause bolt) e aplica Shock hard p=1 (stun 2000, lentidão 5000) no não-Robô adjacente'
      );

      const d55 = mkRoom('arena-voltaica', 90);
      d55.settings.difficulty = 'hard';
      const [d55Neve, d55Maga] = startRoom(d55, NOW0, [['e55n', 'neve'], ['e55m', 'maga']]);
      place(d55Maga, 6, 6); place(d55Neve, 6, 7);
      d55.fx = [];
      queueBolt(d55, 6, 6, 61000, 0.4);
      S.updateArenaEvents(d55, NOW0 + 61000);
      const fx55 = boltFx(d55);
      const sn55 = snapP(d55, 'e55n', NOW0 + 61000);
      const die55 = d55.fx.find((f) => f.k === 'die' && f.id === 'e55m');
      assert(
        d55.events.bounds.l === 5 && d55.events.bounds.r === 9 && d55.events.bounds.t === 4 && d55.events.bounds.b === 8 &&
          fx55.length === 1 && fx55[0].weak === false && fx55[0].cells.length === 5 &&
          fx55[0].cells.map((c) => c.x + ',' + c.y).join(' ') === '6,6 7,6 5,6 6,7 6,5' &&
          d55Maga.alive === false && die55 && die55.cause === 'bolt' && die55.x === 6 && die55.y === 6 &&
          d55Neve.alive === true && sn55.stunLeft === 800 && sn55.shockLeft === 2000 && Math.abs(sn55.shockSlow - 0.2) < 1e-9,
        'v1.10 (hard, 5×5): no miolo 5×5 o raio mantém a cruz de 5 casas, mata o não-Robô no alvo (die cause bolt) e o não-Robô adjacente leva Shock hard p=0,4 (stun 800, lentidão 2000)'
      );

      const dRb = mkRoom('arena-voltaica', 90);
      dRb.settings.difficulty = 'hard';
      const [dRobo, dNear] = startRoom(dRb, NOW0, [['drb', 'robo'], ['dnr', 'maga']]);
      place(dRobo, 6, 6); place(dNear, 7, 6);
      dRb.fx = [];
      queueBolt(dRb, 6, 6, 51000, 1);
      S.updateArenaEvents(dRb, NOW0 + 51000);
      const fxRb = boltFx(dRb);
      const snRb = snapP(dRb, 'drb', NOW0 + 51000);
      const snNear = snapP(dRb, 'dnr', NOW0 + 51000);
      assert(
        dRb.events.bounds.l === 4 && dRb.events.bounds.r === 10 && dRb.events.bounds.t === 4 && dRb.events.bounds.b === 8 &&
          fxRb.length === 1 && fxRb[0].robotHit === true && fxRb[0].weak === false && fxRb[0].cells.length === 5 &&
          dRobo.alive === true && snRb.supercharged && snRb.supercharged.total === 6000 && snRb.supercharged.left === 6000 &&
          snRb.boltCdLeft === 12000 && !dRb.fx.some((f) => f.k === 'die') &&
          dNear.alive === true && snNear.stunLeft === 2000 && snNear.shockLeft === 5000,
        'v1.10 (hard, 7×5): no modo difícil o Robô fora do CD no alvo do raio em miolo 7×5 absorve (Supercharged 6000 ms, CD 12000 ms, robotHit true) e o não-Robô adjacente da cruz leva Shock hard (stun 2000, lentidão 5000)'
      );
    }

    // -----------------------------------------------------------------------
    // C) Impacto sem Robô no alvo: só Shock nos não-Robôs da cruz; nada é
    //    destruído/mexido; stun bloqueia ações; renovação não acumula.
    // -----------------------------------------------------------------------
    {
      const room = mkRoom('arena-voltaica', 180);
      const [neve, maga, robo, far] = startRoom(room, NOW0, [['n1', 'neve'], ['m1', 'maga'], ['r1', 'robo'], ['f1', 'maga']]);
      // Alvo (8,6) é tijolo; cruz: (9,6) parede fixa, (7,6) bomba, (8,7) power-up, (8,5) chão.
      room.map[6][8] = S.T_BRICK;
      room.map[6][9] = S.T_WALL;
      const beforeMap = room.map.map((r) => r.join('')).join('|');
      const bombObj = {
        id: 880001, x: 7, y: 6, kind: 'default', range: 1, explodeAt: NOW0 + 999999, exploding: false,
        ownerId: 'f1', owner: far, placedAt: NOW0, fuseMs: S.getFuseMs(),
      };
      room.bombs.push(bombObj);
      const pu = { x: 8, y: 7, k: 'f', created: NOW0 };
      room.powerups.push(pu);
      place(neve, 9, 6); place(maga, 8, 5); place(robo, 7, 6); place(far, 11, 9);
      room.fx = [];
      const T0 = NOW0 + 5000;
      queueBolt(room, 8, 6, 5000, 0.8);
      S.updateArenaEvents(room, T0);
      const fx = boltFx(room);
      const snNeve = snapP(room, 'n1', T0);
      const snMaga = snapP(room, 'm1', T0);
      const snRobo = snapP(room, 'r1', T0);
      const snFar = snapP(room, 'f1', T0);
      assert(
        fx.length === 1 && fx[0].x === 8 && fx[0].y === 6 && fx[0].robotHit === false && fx[0].weak === false && fx[0].potency === 0.8 &&
          fx[0].cells.map((c) => c.x + ',' + c.y).join(' ') === '8,6 9,6 7,6 8,7 8,5',
        'v1.8: impacto FORTE sem Robô no alvo em (8,6) (tijolo) — fx boltStrike robotHit false, weak false, potency 0.8 e cells na ordem alvo/+x/−x/+y/−y'
      );
      assert(
        neve.alive && maga.alive && robo.alive && far.alive && !room.fx.some((f) => f.k === 'die'),
        'v1.8/v1.9: raio sem ninguém na casa alvo não mata quem está na cruz sobre tijolo/parede/bomba/power-up (a casa alvo é que é letal)'
      );
      assert(
        room.map.map((r) => r.join('')).join('|') === beforeMap && room.map[6][8] === S.T_BRICK && room.map[6][9] === S.T_WALL &&
          room.bombs.length === 1 && room.bombs[0] === bombObj && room.bombs[0].explodeAt === NOW0 + 999999 &&
          room.powerups.length === 1 && room.powerups[0] === pu && room.flames.length === 0,
        'v1.8: raio não destrói tijolo nem parede, não cria paredes, não mexe em bombas/power-ups e não gera chamas próprias'
      );
      assert(
        snNeve.stunLeft === 800 && snNeve.shockLeft === 2400 && Math.abs(snNeve.shockSlow - 0.4) < 1e-9 && snNeve.supercharged === null &&
          snMaga.stunLeft === 800 && snMaga.shockLeft === 2400 && Math.abs(snMaga.shockSlow - 0.4) < 1e-9 && snMaga.supercharged === null,
        'v1.8: Shock nos não-Robôs da cruz com p=0,8 — stun 800 ms (1000×p), lentidão 2400 ms (3000×p) com fator 0,4 (0,5×p) no snapshot'
      );
      assert(
        snRobo.stunLeft === 0 && snRobo.shockLeft === 0 && snRobo.shockSlow === 0 && snRobo.supercharged === null &&
          snFar.stunLeft === 0 && snFar.shockLeft === 0 && snFar.supercharged === null,
        'v1.8: Robô na cruz SEM estar no alvo não leva Shock nem Supercharged; quem está fora da cruz (11,9) não é afetado'
      );
      assert(
        Math.abs(S.speedMultFor(neve, T0 + 100) - 0.6) < 1e-9 && S.speedMultFor(neve, T0 + 800) === 0.6 &&
          S.speedMultFor(neve, T0 + 2399) === 0.6 && S.speedMultFor(neve, T0 + 2400) === 1 &&
          S.stepMsForPlayer(neve, T0 + 100) === Math.round(S.STEP_BASE / 0.6),
        'v1.8: lentidão do Shock multiplica a velocidade por 1−0,5p = 0,6 durante 2400 ms e volta a 1 exatamente aos 2400 ms; passo = base/0,6'
      );
      // Stun bloqueia ações no servidor.
      maga.nuke = 1; maga.extraBombs = 1;
      const canBombStun = S.placeBomb(room, maga, T0 + 100, null);
      const canNukeStun = S.placeNuke(room, maga, T0 + 100, { x: 9, y: 5 }, null);
      const abStun = S.useAbility(room, maga, { dir: 4 }, T0 + 100);
      assert(
        canBombStun === false && canNukeStun === false && room.bombs.length === 1 && abStun && abStun.ok === false && abStun.code === 'STUNNED' &&
          maga.nuke === 1 && maga.extraBombs === 1,
        'v1.8: durante o stun do Shock o servidor recusa plantar bomba, lançar Nuke e usar habilidade (STUNNED), sem consumir estoque'
      );
      // Movimento do cliente: handleMessage('move') ignorado durante o stun e aceito depois.
      const wsMaga = { roomCode: room.code, pid: maga.id, readyState: 0 };
      maga.ws = wsMaga; // handleMessage só aceita mensagens do ws dono do jogador
      const mx0 = maga.x, my0 = maga.y;
      S.handleMessage(wsMaga, { t: 'move', seq: 1, x: mx0 + 6, y: my0 }, T0 + 200);
      const blockedMove = maga.x === mx0 && maga.y === my0 && maga.moveSeq === 1;
      S.handleMessage(wsMaga, { t: 'move', seq: 2, x: mx0 + 6, y: my0 }, T0 + 800);
      const movedAfterStun = maga.x > mx0 && Math.abs(maga.y - my0) < 1e-6;
      assert(
        blockedMove && movedAfterStun,
        'v1.8: move do cliente é ignorado durante o stun (1000×p ms) e volta a ser aceito assim que o stun termina (lentidão continua)'
      );

      // Renovação/substituição: novo raio p=0,4 com alvo em (8,4) (maga em (8,5)
      // é bloco adjacente) reinicia os timers do maga, sem acumular.
      const T1 = NOW0 + 6500;
      queueBolt(room, 8, 4, 6500, 0.4);
      S.updateArenaEvents(room, T1);
      const snMaga2 = snapP(room, 'm1', T1);
      const snNeve2 = snapP(room, 'n1', T1);
      assert(
        snMaga2.stunLeft === 400 && snMaga2.shockLeft === 1200 && Math.abs(snMaga2.shockSlow - 0.2) < 1e-9 &&
          snNeve2.stunLeft === 0 && snNeve2.shockLeft === 900 && Math.abs(snNeve2.shockSlow - 0.4) < 1e-9,
        'v1.8: novo raio (p=0,4) com alvo em (8,4) renova/substitui o Shock do maga (bloco adjacente em (8,5): stun 400, lentidão 1200, fator 0,2 — não acumula) e deixa o Shock antigo do neve (900 ms restantes, fator 0,4) seguir até expirar'
      );
      S.updateTemporaryBuffs(room, maga, T1 + 400);
      const midMaga = { stun: maga.stunUntil, shock: maga.shockUntil, slow: maga.shockSlow };
      S.updateTemporaryBuffs(room, maga, T1 + 1200);
      assert(
        midMaga.stun === 0 && midMaga.shock === T1 + 1200 && Math.abs(midMaga.slow - 0.2) < 1e-9 &&
          maga.shockUntil === 0 && maga.shockSlow === 0 && S.speedMultFor(maga, T1 + 1200) === 1,
        'v1.8: aos 400 ms o stun some mas a lentidão (fator 0,2) segue até 1200 ms; ao fim tudo é limpo e a velocidade volta a 1'
      );
    }

    // -----------------------------------------------------------------------
    // D) Impacto com Robô no alvo: Supercharged renova, não-Robôs da cruz
    //    levam Shock, outros Robôs nada; raio sem Robô no alvo corta 50%.
    // -----------------------------------------------------------------------
    {
      const room = mkRoom('arena-voltaica', 180);
      const [rT, n2, m2, rPlain] = startRoom(room, NOW0, [['rT', 'robo'], ['n2', 'neve'], ['m2', 'maga'], ['rO', 'robo']]);
      place(rT, 8, 6); place(n2, 9, 6); place(m2, 8, 7); place(rPlain, 7, 6);
      room.fx = [];
      const T0 = NOW0 + 5000;
      queueBolt(room, 8, 6, 5000, 1);
      S.updateArenaEvents(room, T0);
      const fx = boltFx(room);
      const sT = snapP(room, 'rT', T0);
      const sN = snapP(room, 'n2', T0);
      const sM = snapP(room, 'm2', T0);
      const sP = snapP(room, 'rO', T0);
      assert(
        fx.length === 1 && fx[0].robotHit === true && fx[0].weak === false && fx[0].x === 8 && fx[0].y === 6 &&
          fx[0].cells.map((c) => c.x + ',' + c.y).join(' ') === '8,6 9,6 7,6 8,7 8,5' && !room.fx.some((f) => f.k === 'die'),
        'v1.8: impacto com Robô no alvo (8,6) — fx boltStrike robotHit true, weak false, cruz de 5 casas, sem explosão/dano'
      );
      assert(
        sT.supercharged && sT.supercharged.left === 6000 && sT.supercharged.total === 6000 && sT.supercharged.potency === 1 &&
          sT.stunLeft === 0 && sT.shockLeft === 0 && sT.shockSlow === 0 && S.isSupercharged(rT, T0) && rT.alive && rT.abilityReadyAt === 0 &&
          sT.boltCdLeft === 12000 && rT.boltCdUntil === T0 + 12000 && sN.boltCdLeft === 0 && sM.boltCdLeft === 0,
        'v1.8/v1.9: Robô no alvo ganha Supercharged p=1 — duração 6000 ms (6000×p), potência 1, sem stun/lentidão, sem dano e sem CD em andamento para reduzir, e entra no CD fixo de 12000 ms para receber raio (snapshot boltCdLeft 12000; não-Robôs 0)'
      );
      assert(
        sN.stunLeft === 1000 && sN.shockLeft === 3000 && Math.abs(sN.shockSlow - 0.5) < 1e-9 && sN.supercharged === null &&
          sM.stunLeft === 1000 && sM.shockLeft === 3000 && Math.abs(sM.shockSlow - 0.5) < 1e-9 && sM.supercharged === null,
        'v1.8: não-Robôs na cruz (9,6) e (8,7) levam Shock com p=1 — stun 1000 ms, lentidão 3000 ms, fator 0,5'
      );
      assert(
        sP.supercharged === null && sP.stunLeft === 0 && sP.shockLeft === 0 && sP.shockSlow === 0 && rPlain.alive,
        'v1.8: outro Robô na cruz sem estar no alvo (7,6) não recebe nada — sem Shock e sem Supercharged (não há explosão para cortar)'
      );
      assert(
        Math.abs(S.speedMultFor(rT, T0) - 2.5) < 1e-9 && S.stepMsForPlayer(rT, T0) === Math.round(S.STEP_BASE / 2.5) &&
          Math.abs(S.playerSpeedPxPerMs(rT, T0) - T / Math.round(S.STEP_BASE / 2.5)) < 1e-9,
        'v1.8: Supercharged p=1 → velocidade 1+1,5p = 2,5× (passo = base/2,5; px/ms = TILE/passo)'
      );
      // v1.9: novo raio direto no alvo durante o CD de 12 s mata o Robô (ele é
      // tratado como qualquer outro personagem); os não-Robôs da cruz levam Shock novo.
      const T1 = NOW0 + 8000; // 3000 ms após T0: CD ainda ativo (faltam 9000 ms)
      queueBolt(room, 8, 6, 8000, 0.4);
      S.updateArenaEvents(room, T1);
      const sT2 = snapP(room, 'rT', T1);
      const sN2 = snapP(room, 'n2', T1);
      const sM2 = snapP(room, 'm2', T1);
      const sP2 = snapP(room, 'rO', T1);
      const fx2 = boltFx(room);
      const dieT = room.fx.find((f) => f.k === 'die' && f.id === 'rT');
      assert(
        fx2.length === 2 && fx2[1].robotHit === false && fx2[1].potency === 0.4 && rT.alive === false && rT.inputDir === 0 &&
          sT2.alive === false && sT2.boltCdLeft === 9000 && sT2.supercharged && sT2.supercharged.left === 3000 &&
          dieT && dieT.cause === 'bolt' && dieT.x === 8 && dieT.y === 6 && dieT.color === rT.color,
        'v1.9: raio direto no alvo durante o CD (3000 ms após o 1º impacto, restam 9000 ms de CD) mata o Robô — fx boltStrike robotHit false, die cause bolt em (8,6) com a cor do jogador; o Supercharged anterior segue no snapshot até expirar'
      );
      assert(
        sN2.stunLeft === 400 && sN2.shockLeft === 1200 && Math.abs(sN2.shockSlow - 0.2) < 1e-9 &&
          sM2.stunLeft === 400 && sM2.shockLeft === 1200 && Math.abs(sM2.shockSlow - 0.2) < 1e-9 &&
          sP2.alive && sP2.stunLeft === 0 && sP2.shockLeft === 0 && sP2.supercharged === null && sP2.boltCdLeft === 0,
        'v1.9: no impacto em (8,6) com p=0,4 os não-Robôs da cruz (9,6) e (8,7) têm o Shock substituído (stun 400, lentidão 1200, fator 0,2); o outro Robô sem CD na cruz (7,6) segue sem nada'
      );

      // Outro Robô já Supercharged na cruz (fora do alvo): com Robô no alvo,
      // não sofre corte nem renovação — os outros Robôs da área não levam nada.
      const rD = mkRoom('arena-voltaica', 180);
      const [rX, rC, nD] = startRoom(rD, NOW0, [['rX', 'robo'], ['rC', 'robo'], ['nD', 'neve']]);
      place(rX, 8, 6); place(rC, 8, 5); place(nD, 9, 6);
      S.applySupercharged(rD, rC, 0.4, NOW0 + 3000); // total 2400, até NOW0+5400
      rD.fx = [];
      queueBolt(rD, 8, 6, 5000, 1);
      S.updateArenaEvents(rD, NOW0 + 5000);
      const sC = snapP(rD, 'rC', NOW0 + 5000);
      const sX = snapP(rD, 'rX', NOW0 + 5000);
      const sD = snapP(rD, 'nD', NOW0 + 5000);
      assert(
        sX.supercharged && sX.supercharged.total === 6000 && sX.supercharged.potency === 1 &&
          sC.supercharged && sC.supercharged.left === 400 && sC.supercharged.total === 2400 && sC.supercharged.potency === 0.4 && rC.alive &&
          sD.stunLeft === 1000 && sD.shockLeft === 3000 && Math.abs(sD.shockSlow - 0.5) < 1e-9 &&
          boltFx(rD).length === 1 && boltFx(rD)[0].robotHit === true,
        'v1.8: com Robô no alvo, outro Robô já Supercharged na cruz (8,5) não é cortado nem renovado (total 2400, restam 400, potência 0,4) e o não-Robô (9,6) leva Shock p=1'
      );

      // Raio sem Robô no alvo: Robôs Supercharged na cruz são cortados 50%.
      const rc = mkRoom('arena-voltaica', 180);
      const [rb1, rb2, wk] = startRoom(rc, NOW0, [['rb1', 'robo'], ['rb2', 'robo'], ['wk', 'maga']]);
      place(rb1, 7, 6); place(rb2, 8, 5); place(wk, 11, 9);
      S.applySupercharged(rc, rb1, 1, NOW0 + 1000); // total 6000 até NOW0+7000
      S.applySupercharged(rc, rb2, 1, NOW0 + 1000);
      rc.fx = [];
      queueBolt(rc, 8, 6, 3500, 0.8); // alvo (8,6) vazio; rb1/rb2 na cruz
      S.updateArenaEvents(rc, NOW0 + 3500);
      const cutFx = boltFx(rc);
      const sB1 = snapP(rc, 'rb1', NOW0 + 3500);
      const sB2 = snapP(rc, 'rb2', NOW0 + 3500);
      assert(
        cutFx.length === 1 && cutFx[0].robotHit === false && rb1.alive && rb2.alive && wk.alive &&
          sB1.supercharged && sB1.supercharged.total === 3000 && sB1.supercharged.left === 500 && sB1.supercharged.potency === 1 &&
          sB2.supercharged && sB2.supercharged.total === 3000 && sB2.supercharged.left === 500,
        'v1.8: raio em alvo sem Robô corta 50% do Supercharged dos Robôs na cruz — 6000 ms vira total 3000; aos 2500 ms decorridos restam 500 ms (todos os Robôs da cruz)'
      );
      // Segunda configuração do exemplo: 6 s, 2 s decorridos → total 3 s, resta 1 s.
      S.applySupercharged(rc, rb1, 1, NOW0 + 10000); // total 6000, at 10000
      queueBolt(rc, 8, 6, 12000, 0.4); // decorrido 2000 → total 3000, resta 1000
      S.updateArenaEvents(rc, NOW0 + 12000);
      const sB1b = snapP(rc, 'rb1', NOW0 + 12000);
      assert(
        sB1b.supercharged && sB1b.supercharged.total === 3000 && sB1b.supercharged.left === 1000 &&
          S.isSupercharged(rb1, NOW0 + 12999) && !S.isSupercharged(rb1, NOW0 + 13000),
        'v1.8: corte de 50% no exemplo 6 s com 2 s decorridos → total 3 s, restam 1 s (novoTotal=total/2, restante=novoTotal−decorrido)'
      );
      // Corte quando restante ≤ 0 termina o efeito na hora.
      S.applySupercharged(rc, rb1, 1, NOW0 + 14000); // total 6000
      queueBolt(rc, 8, 6, 17500, 0.4); // decorrido 3500 → novoTotal 3000, restante −500 → acaba
      S.updateArenaEvents(rc, NOW0 + 17500);
      const sB1c = snapP(rc, 'rb1', NOW0 + 17500);
      assert(
        sB1c.supercharged === null && S.isSupercharged(rb1, NOW0 + 17500) === false && rb1.alive && S.speedMultFor(rb1, NOW0 + 17500) === 1,
        'v1.8: corte de 50% com restante ≤ 0 (6 s, 3,5 s decorridos) encerra o Supercharged na hora, sem matar o Robô'
      );
    }

    // -----------------------------------------------------------------------
    // E) Supercharged: CD −30%·p (inclusive em andamento), pavio 2200×(1−0,3p),
    //    Nuke fora, bombas já plantadas mantêm pavio, imunidade a explosões de
    //    bomba com corte 50% (1× por explosão), anel continua matando.
    // -----------------------------------------------------------------------
    {
      const room = mkRoom('arena-voltaica', 180);
      const [robot, plain, wit] = startRoom(room, NOW0, [['rob', 'robo'], ['pl', 'robo'], ['wit', 'maga']]);
      place(robot, 7, 6); place(plain, 10, 3); place(wit, 11, 9);
      // Bomba já plantada antes do Supercharged mantém o pavio cheio.
      const tb = NOW0 + 500;
      const plantedBefore = S.placeBomb(room, robot, tb, null);
      const bomb0 = room.bombs[0];
      robot.abilityReadyAt = NOW0 + 5500; // recarga em andamento (5 s)
      robot.nuke = 1;
      const T0 = NOW0 + 1000;
      queueBolt(room, 7, 6, 1000, 0.8); // Robô direto no alvo (p=0,8)
      S.updateArenaEvents(room, T0);
      const s0 = snapP(room, 'rob', T0);
      const fm = S.getFuseMs();
      assert(
        plantedBefore && bomb0 && bomb0.fuseMs === fm && bomb0.explodeAt === tb + fm &&
          s0.supercharged && s0.supercharged.left === 4800 && s0.supercharged.total === 4800 && s0.supercharged.potency === 0.8 &&
          robot.superchargedAt === T0 && robot.alive,
        'v1.8: Robô direto no alvo com p=0,8 ganha Supercharged de 4800 ms (6000×p) e a bomba já plantada antes mantém pavio cheio de 2200 ms'
      );
      assert(
        Math.abs(robot.abilityReadyAt - (T0 + 4500 * 0.76)) < 1e-6 && s0.abilityCd === 3420 &&
          Math.abs(S.speedMultFor(robot, T0) - 2.2) < 1e-9 && S.stepMsForPlayer(robot, T0) === Math.round(S.STEP_BASE / 2.2),
        'v1.8: Supercharged p=0,8 → recarga em andamento 4500 ms vira 3420 ms (restante×(1−0,3p)) e velocidade 1+1,5p = 2,2×'
      );
      // Bomba comum plantada DURANTE o efeito: pavio 2200×(1−0,3×0,8) = 1672 ms.
      room.bombs = []; robot.activeBombs = 0; robot.activeDefault = 0;
      const tn = NOW0 + 1200;
      const okNew = S.placeBomb(room, robot, tn, null);
      const snNew = snaps(room, tn);
      assert(
        okNew && room.bombs.length === 1 && room.bombs[0].fuseMs === 2200 * 0.76 && room.bombs[0].fuseMs === 1672 &&
          room.bombs[0].explodeAt === tn + 1672 && snNew.bombs[0].fuseMs === 1672 && snNew.bombs[0].left === 1672,
        'v1.8: bomba comum plantada pelo Robô Supercharged (p=0,8) tem pavio 2200×(1−0,3p) = 1672 ms, e o snapshot expõe fuseMs/left reduzidos'
      );
      // Nuke do Robô Supercharged fica FORA da redução de pavio.
      room.bombs = []; robot.activeBombs = 0; robot.activeDefault = 0;
      const tnuke = NOW0 + 1300;
      const okNuke = S.placeNuke(room, robot, tnuke, { x: 8, y: 6 }, null);
      const snNuke = snaps(room, tnuke);
      assert(
        okNuke && room.bombs.length === 1 && room.bombs[0].kind === 'nuke' && room.bombs[0].fuseMs === fm && room.bombs[0].fuseMs === 2200 &&
          room.bombs[0].explodeAt === tnuke + 2200 && snNuke.bombs[0].fuseMs === 2200 && robot.nuke === 0,
        'v1.8: Nuke lançada pelo Robô Supercharged mantém o pavio cheio de 2200 ms (Nuke fora da redução) e o snapshot traz fuseMs 2200'
      );
      // Expiração natural: efeito some, recarga NÃO é restaurada, bomba não muda.
      const sEnd = snapP(room, 'rob', T0 + 4800);
      assert(
        sEnd.supercharged === null && !S.isSupercharged(robot, T0 + 4800) && robot.superchargedUntil === 0 && robot.superchargedPotency === 0 &&
          robot.abilityReadyAt === T0 + 6460 && robot.stepMs === Math.round(S.STEP_BASE) &&
          room.bombs[0].fuseMs === 2200 && room.bombs[0].explodeAt === tnuke + 2200,
        'v1.8: ao fim dos 4800 ms o Supercharged expira (snapshot null), a recarga já reduzida segue até o fim sem restaurar, a velocidade volta ao passo base e a bomba mantém o pavio'
      );

      // Imunidade + corte 50% por explosão de bomba (alheia e própria).
      room.bombs = []; room.flames = []; room.fx = [];
      robot.activeBombs = 0; robot.activeDefault = 0;
      const T2 = NOW0 + 6000;
      S.applySupercharged(room, robot, 1, T2); // total 6000, at T2, até T2+6000
      room.flames = [flame(7, 6, 990001, 'default', T2 + 1000, 'wit')];
      S.killCheck(room, T2 + 1000);
      const afterBoom1 = snapP(room, 'rob', T2 + 1000);
      assert(
        robot.alive && afterBoom1.supercharged && afterBoom1.supercharged.total === 3000 && afterBoom1.supercharged.left === 2000 &&
          afterBoom1.supercharged.potency === 1 && !room.fx.some((f) => f.k === 'die' && f.id === robot.id),
        'v1.8: Robô Supercharged é imune a explosão de bomba — aos 1000 ms de 6000 ms o dano é negado e o total cai para 3000 ms (resta 2000 ms)'
      );
      // Vários focos da MESMA explosão contam 1×; uma segunda explosão corta de novo.
      room.flames = [];
      const T3 = NOW0 + 10000;
      S.applySupercharged(room, robot, 1, T3); // total 6000, at T3
      placeCorner(robot, 7, 6); // caixa cobre (6,5),(7,5),(6,6),(7,6)
      const tf = T3 + 500;
      for (const [fxX, fxY] of [[6, 5], [7, 5], [6, 6], [7, 6]]) {
        room.flames.push(flame(fxX, fxY, 990010, 'default', tf, 'wit'));
        room.flames.push(flame(fxX, fxY, 990011, 'default', tf, 'rob')); // bomba própria
      }
      room.fx = [];
      S.killCheck(room, tf);
      assert(
        robot.alive && robot.superchargedTotal === 1500 && robot.superchargedUntil === tf + 1000 &&
          !room.fx.some((f) => f.k === 'die' && f.id === robot.id) &&
          S.isSupercharged(robot, tf + 999) && !S.isSupercharged(robot, tf + 1000),
        'v1.8: 8 focos de chama em 4 casas da caixa = 2 explosões (alheia + própria): cada uma conta 1× e corta 50% (6000→3000→1500 ms; aos 500 ms restam 1000 ms, depois acaba), sem matar'
      );
      // Robô comum e não-Robô no fogo continuam morrendo normalmente.
      place(plain, 10, 3);
      room.flames = [flame(10, 3, 990020, 'default', T3 + 1000, 'wit'), flame(11, 9, 990021, 'default', T3 + 1000, 'wit')];
      S.killCheck(room, T3 + 1000);
      assert(
        plain.alive === false && wit.alive === false,
        'v1.8: imunidade é só do Robô Supercharged — Robô comum e não-Robô na chama da bomba morrem normalmente'
      );

      // Fechamento em anéis continua matando o Robô Supercharged.
      const ra = mkRoom('arena-voltaica', 180);
      const [ring, rw] = startRoom(ra, NOW0, [['ring', 'robo'], ['rw', 'maga']]);
      place(ring, 1, 6); place(rw, 8, 6);
      ra.events.plan = []; ra.fx = [];
      S.applySupercharged(ra, ring, 1, NOW0 + 59900);
      const ringWasSuper = S.isSupercharged(ring, NOW0 + 59950);
      S.updateArenaEvents(ra, NOW0 + 60000); // 1º anel: T/3 de 3:00 = 60 s
      const dieRing = ra.fx.find((f) => f.k === 'die' && f.id === 'ring');
      assert(
        ringWasSuper && ring.alive === false && ring.inRound === true && rw.alive === true &&
          ra.map[6][1] === S.T_WALL && dieRing && dieRing.cause === 'wall',
        'v1.8: anel do fechamento continua matando o Robô Supercharged (casa (1,6) vira parede aos 60 s; causa wall)'
      );

      // Regressão: corte de 50% que deixa o restante menor que as chamas (ou
      // zera o efeito) — as chamas da MESMA bomba absorvida não podem matar
      // o Robô depois; e renovar com raio direto não recorta o mesmo boomId.
      {
        const rz = mkRoom('arena-voltaica', 180);
        const [robZ, witZ] = startRoom(rz, NOW0, [['rz', 'robo'], ['wz', 'maga']]);
        place(robZ, 7, 6); place(witZ, 11, 9);
        const Z0 = NOW0 + 1000;
        S.applySupercharged(rz, robZ, 1, Z0); // total 6000 até Z0+6000
        const Z1 = Z0 + 2650; // corte: novoTotal 3000, restam 350 ms
        rz.flames = [flame(7, 6, 880001, 'default', Z1, 'wz')];
        S.killCheck(rz, Z1);
        const zSnap = snapP(rz, 'rz', Z1);
        S.killCheck(rz, Z1 + 400); // Supercharged já expirou (Z1+350); chamas seguem
        S.killCheck(rz, Z1 + 500);
        assert(
          zSnap.supercharged && zSnap.supercharged.total === 3000 && zSnap.supercharged.left === 350 && robZ.alive &&
            S.isSupercharged(robZ, Z1 + 349) && !S.isSupercharged(robZ, Z1 + 350) && robZ.alive && !rz.fx.some((f) => f.k === 'die' && f.id === robZ.id),
          'v1.8: corte com restante 350 ms que expira durante a queima da MESMA bomba não mata o Robô (chamas absorvidas ficam em graça por FLAME_MS+150)'
        );
        S.applySupercharged(rz, robZ, 1, Z1 + 100); // raio renova: total 6000
        S.killCheck(rz, Z1 + 200); // ainda dentro da graça do boom 880001
        const zrk = snapP(rz, 'rz', Z1 + 200);
        assert(
          robZ.alive && zrk.supercharged && zrk.supercharged.total === 6000 && zrk.supercharged.left === 5900,
          'v1.8: raio direto renova o Supercharged durante as chamas de uma bomba já absorvida — o mesmo boomId não corta de novo (total 6000, restam 5900)'
        );
      }
      {
        const rz = mkRoom('arena-voltaica', 180);
        const [robZ, witZ] = startRoom(rz, NOW0, [['rz2', 'robo'], ['wz2', 'maga']]);
        place(robZ, 7, 6); place(witZ, 11, 9);
        const Z0 = NOW0 + 1000;
        S.applySupercharged(rz, robZ, 1, Z0); // total 6000
        const Z1 = Z0 + 3600; // decorrido 3600 → novoTotal 3000, restante −600 ≤ 0 → acaba
        rz.flames = [flame(7, 6, 880002, 'default', Z1, 'wz2')];
        S.killCheck(rz, Z1);
        const zeroSnap = snapP(rz, 'rz2', Z1);
        S.killCheck(rz, Z1 + 50);
        S.killCheck(rz, Z1 + 300);
        assert(
          robZ.alive && zeroSnap.supercharged === null && S.isSupercharged(robZ, Z1) === false && !rz.fx.some((f) => f.k === 'die' && f.id === robZ.id),
          'v1.8: corte de 50% que zera o Supercharged (restante ≤ 0) encerra o efeito mas as chamas da mesma bomba não matam o Robô'
        );
        S.killCheck(rz, Z1 + 700); // além da graça (FLAME_MS+150 = 630 ms)
        assert(
          robZ.alive === false && rz.fx.some((f) => f.k === 'die' && f.id === robZ.id),
          'v1.8: a graça das chamas absorvidas é temporária — depois de FLAME_MS+150, sem Supercharged, a mesma chama volta a matar'
        );
      }
    }

    // -----------------------------------------------------------------------
    // F) Nuke no Robô Supercharged: dano negado, perde Supercharged, ganha
    //    Atordoamento de 3 s (1%–20% de lentidão conforme o restante do
    //    Supercharged); raio direto durante o Atordoamento ainda dá
    //    Supercharged e o Atordoamento segue; depois volta vulnerável.
    // -----------------------------------------------------------------------
    {
      const room = mkRoom('arena-voltaica', 180);
      const [rb, plain, wit] = startRoom(room, NOW0, [['rb', 'robo'], ['pl', 'robo'], ['wt', 'maga']]);
      place(rb, 7, 6); place(plain, 10, 3); place(wit, 11, 9);
      const T0 = NOW0 + 1000;
      S.applySupercharged(room, rb, 1, T0); // total 6000, at T0
      const T1 = T0 + 1500;
      room.flames = [flame(7, 6, 900001, 'nuke', T1, 'wt')];
      S.killCheck(room, T1);
      const s1 = snapP(room, 'rb', T1);
      const expSlow = 0.01 + 0.19 * (1 - 4500 / 6000); // 0,0575
      assert(
        rb.alive && rb.superchargedUntil === 0 && !S.isSupercharged(rb, T1) && rb.dazeUntil === T1 + 3000 &&
          Math.abs(rb.dazeSlow - expSlow) < 1e-9 && rb.stunUntil === 0 && rb.shockUntil === 0,
        'v1.8: Nuke no Robô Supercharged nega o dano, remove o Supercharged e aplica Atordoamento de 3000 ms com lentidão 1%+19%×(1−4500/6000) = 5,75% (restante 75% do Supercharged)'
      );
      assert(
        s1.alive && s1.supercharged === null && s1.dazeLeft === 3000 && Math.abs(s1.dazeSlow - expSlow) < 1e-9 &&
          s1.stunLeft === 0 && s1.shockLeft === 0 && s1.shockSlow === 0,
        'v1.8: snapshot do Robô atordoado — supercharged null, dazeLeft 3000, dazeSlow 0,0575 e sem stun/shock'
      );
      // Regressão: as chamas da MESMA Nuke continuam queimando depois do
      // impacto; o dano negado não pode virar morte no tick seguinte.
      S.killCheck(room, T1 + 50);
      S.killCheck(room, T1 + 300);
      const s1b = snapP(room, 'rb', T1 + 300);
      assert(
        rb.alive && s1b.alive && s1b.dazeLeft === 2700 && s1b.supercharged === null &&
          !room.fx.some((f) => f.k === 'die' && f.id === 'rb') && rb.superCutBooms instanceof Map,
        'v1.8: Nuke no Robô Supercharged nega o dano de verdade — as chamas da mesma Nuke não matam nos ticks seguintes e o Atordoamento segue (2700 ms restantes)'
      );
      assert(
        Math.abs(S.speedMultFor(rb, T1) - (1 - expSlow)) < 1e-9 && S.stepMsForPlayer(rb, T1) === Math.round(S.STEP_BASE / (1 - expSlow)) &&
          S.stepMsForPlayer(rb, T1) > S.STEP_BASE,
        'v1.8: Atordoamento reduz SÓ a velocidade — multiplicador 1−dazeSlow = 0,9425 e passo base/0,9425 (mais lento)'
      );
      // "Só velocidade": ainda pode plantar bomba durante o Atordoamento.
      const bombOk = S.placeBomb(room, rb, T1 + 100, null);
      assert(bombOk === true && room.bombs.length === 1 && room.bombs[0].fuseMs === 2200 && room.bombs[0].ownerId === 'rb', 'v1.8: durante o Atordoamento o Robô continua agindo (planta bomba normal, pavio 2200 ms) — só a velocidade cai');
      room.bombs = []; rb.activeBombs = 0; rb.activeDefault = 0;

      // Raio direto durante o Atordoamento: ganha Supercharged e o Atordoamento segue.
      const T2 = T0 + 2000; // T1+500, ainda atordoado (daze até T0+4500)
      queueBolt(room, 7, 6, T2 - NOW0, 0.8);
      S.updateArenaEvents(room, T2);
      const s2 = snapP(room, 'rb', T2);
      const superSpd2 = 1 + 1.5 * 0.8;
      assert(
        s2.supercharged && s2.supercharged.left === 4800 && s2.supercharged.total === 4800 && s2.supercharged.potency === 0.8 &&
          s2.dazeLeft === 2500 && Math.abs(s2.dazeSlow - expSlow) < 1e-9 && rb.alive,
        'v1.8: raio direto durante o Atordoamento ainda concede Supercharged (p=0,8 → 4800 ms) e o Atordoamento segue (restam 2500 ms, mesma lentidão)'
      );
      assert(
        Math.abs(S.speedMultFor(rb, T2) - superSpd2 * (1 - expSlow)) < 1e-9 &&
          S.stepMsForPlayer(rb, T2) === Math.round(S.STEP_BASE / (superSpd2 * (1 - expSlow))),
        'v1.8: multiplicador final composto — (1+1,5×0,8) × (1−0,0575) = 2,0735 aplicado no passo (base/2,0735)'
      );
      const T3 = T0 + 4500; // fim do Atordoamento (dazeUntil), Supercharged ainda ativo (até T0+6800)
      const s3 = snapP(room, 'rb', T3);
      assert(
        s3.dazeLeft === 0 && s3.dazeSlow === 0 && s3.supercharged && s3.supercharged.left === 2300 && s3.supercharged.total === 4800 &&
          s3.supercharged.potency === 0.8 && Math.abs(S.speedMultFor(rb, T3) - superSpd2) < 1e-9 && S.stepMsForPlayer(rb, T3) === Math.round(S.STEP_BASE / superSpd2),
        'v1.8: aos 3000 ms o Atordoamento expira (daze 0) e o Supercharged do raio continua (restam 2300 ms, velocidade 2,2×)'
      );
      // Depois de tudo expirar, volta vulnerável (morre para explosão comum).
      const T4 = T0 + 9000;
      const s4 = snapP(room, 'rb', T4);
      const speedBack = S.speedMultFor(rb, T4) === 1 && S.stepMsForPlayer(rb, T4) === S.STEP_BASE;
      room.flames = [flame(7, 6, 900010, 'default', T4, 'wt')];
      S.killCheck(room, T4);
      assert(
        s4.supercharged === null && s4.dazeLeft === 0 && speedBack && rb.alive === false,
        'v1.8: após o Atordoamento e o Supercharged terminarem o Robô volta vulnerável (velocidade 1× e morre para explosão comum de bomba)'
      );

      // Nuke em quem NÃO é Robô Supercharged continua matando.
      const rn = mkRoom('arena-voltaica', 180);
      const [rp, mn] = startRoom(rn, NOW0, [['rp', 'robo'], ['mn', 'maga']]);
      place(rp, 7, 6); place(mn, 9, 6);
      rn.flames = [flame(7, 6, 900021, 'nuke', NOW0 + 500, 'x'), flame(9, 6, 900021, 'nuke', NOW0 + 500, 'x')];
      S.killCheck(rn, NOW0 + 500);
      assert(rp.alive === false && mn.alive === false, 'v1.8: Nuke em Robô comum e em não-Robô continua matando normalmente (só o Robô Supercharged nega o dano)');

      // v1.9: Campo de Força sozinho NÃO absorve Nuke — o Robô só com escudo morre.
      const rsN = mkRoom('arena-voltaica', 180);
      const [rSh, mSh] = startRoom(rsN, NOW0, [['rsh', 'robo'], ['msh', 'maga']]);
      place(rSh, 7, 6); place(mSh, 9, 6);
      const TSh = NOW0 + 500;
      const shOk = S.useAbility(rsN, rSh, { dir: 4 }, TSh - 100);
      rsN.fx = [];
      rsN.flames = [flame(7, 6, 910001, 'nuke', TSh, 'x'), flame(9, 6, 910001, 'nuke', TSh, 'x')];
      S.killCheck(rsN, TSh);
      assert(
        shOk && shOk.ok && rSh.alive === false && mSh.alive === false && !S.isSupercharged(rSh, TSh) &&
          !rsN.fx.some((f) => f.k === 'shieldBreak') && rsN.fx.some((f) => f.k === 'die' && f.id === rSh.id),
        'v1.9: Nuke ignora o Campo de Força — Robô só com escudo (sem Supercharged) morre e o escudo não se estilhaça'
      );

      // v1.9: Supercharged + Campo de Força ativo contra Nuke — o escudo
      // absorve o Nuke e se estilhaça, mas mantém o Supercharged intacto e
      // não aplica Atordoamento (nega também os efeitos negativos do Nuke).
      const rcN = mkRoom('arena-voltaica', 180);
      const [rCb, mCb] = startRoom(rcN, NOW0, [['rcb', 'robo'], ['mcb', 'maga']]);
      place(rCb, 7, 6); place(mCb, 11, 9);
      const TCb = NOW0 + 1000;
      S.applySupercharged(rcN, rCb, 0.8, TCb); // total 4800
      const shCombo = S.useAbility(rcN, rCb, { dir: 4 }, TCb);
      rcN.fx = [];
      const TCb1 = TCb + 1000; // restam 3800 ms de Supercharged
      rcN.flames = [flame(7, 6, 910002, 'nuke', TCb1, 'x')];
      S.killCheck(rcN, TCb1);
      const sCc = snapP(rcN, 'rcb', TCb1);
      assert(
        shCombo && shCombo.ok && rCb.alive && rCb.shieldUsed === true && rCb.shieldUntil === 0 &&
          S.isSupercharged(rCb, TCb1) && rCb.superchargedUntil === TCb + 4800 && rCb.superchargedTotal === 4800 &&
          rCb.dazeUntil === 0 && sCc.dazeLeft === 0 && sCc.supercharged && sCc.supercharged.left === 3800 &&
          sCc.supercharged.potency === 0.8 &&
          rcN.fx.some((f) => f.k === 'shieldBreak' && f.id === rCb.id) &&
          !rcN.fx.some((f) => f.k === 'die' && f.id === rCb.id),
        'v1.9: Supercharged + Campo de Força ativo contra Nuke — escudo absorve e se estilhaça, Supercharged segue intacto (3800 ms) e sem Atordoamento'
      );
      S.killCheck(rcN, TCb1 + 50);
      S.killCheck(rcN, TCb1 + 300);
      assert(
        rCb.alive && S.isSupercharged(rCb, TCb1 + 300) && rCb.dazeUntil === 0 &&
          !rcN.fx.some((f) => f.k === 'die' && f.id === rCb.id),
        'v1.9: chamas da mesma Nuke não reaplicam Atordoamento depois de o escudo absorver (graça cobre o boom)'
      );
      // Com o escudo já quebrado, um segundo Nuke no Robô Supercharged volta
      // à regra normal: dano negado, perde Supercharged e leva Atordoamento.
      const TCb2 = TCb1 + 500;
      rcN.flames = [flame(7, 6, 910003, 'nuke', TCb2, 'x')];
      S.killCheck(rcN, TCb2);
      assert(
        rCb.alive && !S.isSupercharged(rCb, TCb2) && rCb.dazeUntil === TCb2 + 3000 &&
          rcN.fx.some((f) => f.k === 'shieldBreak' && f.id === rCb.id),
        'v1.9: com o escudo já quebrado, um segundo Nuke no Robô Supercharged nega o dano, tira o Supercharged e aplica Atordoamento de 3 s (regra normal)'
      );

      // Faixa 1%–20% do Atordoamento conforme o restante do Supercharged.
      const rr = mkRoom('arena-voltaica', 180);
      const [rx, ry] = startRoom(rr, NOW0, [['rx', 'robo'], ['ry', 'maga']]);
      place(rx, 7, 6); place(ry, 11, 9);
      S.applySupercharged(rr, rx, 0.4, NOW0 + 1000); // total 2400
      S.nukeHitSupercharged(rr, rx, NOW0 + 1000); // restante 100% → 1%
      const dMin = { slow: rx.dazeSlow, until: rx.dazeUntil, super: rx.superchargedUntil };
      S.applySupercharged(rr, rx, 0.4, NOW0 + 2000);
      S.nukeHitSupercharged(rr, rx, NOW0 + 4400); // restante 0% → 20%
      const dMax = { slow: rx.dazeSlow, until: rx.dazeUntil };
      S.applySupercharged(rr, rx, 0.4, NOW0 + 8000);
      S.nukeHitSupercharged(rr, rx, NOW0 + 9200); // restante 50% → 10,5%
      const dMid = { slow: rx.dazeSlow, until: rx.dazeUntil };
      assert(
        Math.abs(dMin.slow - 0.01) < 1e-9 && dMin.until === NOW0 + 4000 && dMin.super === 0 &&
          Math.abs(dMax.slow - 0.2) < 1e-9 && dMax.until === NOW0 + 7400 &&
          Math.abs(dMid.slow - 0.105) < 1e-9 && dMid.until === NOW0 + 12200 &&
          rx.alive && rx.dazeUntil === NOW0 + 12200 && rx.superchargedUntil === 0,
        'v1.8: Atordoamento do Nuke sempre dura 3000 ms e varia de 1% (Supercharged cheio) a 20% (restante 0), passando por 10,5% com metade restante — 1%+19%×(1−restante/total)'
      );
    }

    // -----------------------------------------------------------------------
    // G) Snapshot completo (jogadores/bombas/fx) e limpeza de room.fx após
    //    broadcastState; recarga de habilidade −30%·p ao ativar Supercharged.
    // -----------------------------------------------------------------------
    {
      const room = mkRoom('arena-voltaica', 180);
      const [sr, sm] = startRoom(room, NOW0, [['sr', 'robo'], ['sm', 'maga']]);
      place(sr, 7, 6); place(sm, 8, 6);
      room.fx = [];
      const T0 = NOW0 + 1000;
      queueBolt(room, 7, 6, 1000, 1);
      S.updateArenaEvents(room, T0);
      const bombOk = S.placeBomb(room, sr, T0, null);
      const ab = S.useAbility(room, sr, { dir: 4 }, T0);
      const sn = snaps(room, T0);
      const pSr = sn.players.find((q) => q.id === 'sr');
      const pSm = sn.players.find((q) => q.id === 'sm');
      assert(
        pSr.supercharged && pSr.supercharged.left === 6000 && pSr.supercharged.total === 6000 && pSr.supercharged.potency === 1 &&
          pSr.stunLeft === 0 && pSr.shockLeft === 0 && pSr.shockSlow === 0 && pSr.dazeLeft === 0 && pSr.dazeSlow === 0 &&
          pSm.supercharged === null && pSm.stunLeft === 1000 && pSm.shockLeft === 3000 && Math.abs(pSm.shockSlow - 0.5) < 1e-9 &&
          pSm.dazeLeft === 0 && pSm.dazeSlow === 0,
        'v1.8: snapshot de jogador traz supercharged {left,total,potency}|null, stunLeft, shockLeft, shockSlow, dazeLeft e dazeSlow para Supercharged e Shock'
      );
      assert(
        bombOk && ab && ab.ok && sn.bombs.length === 1 && sn.bombs[0].fuseMs === 2200 * 0.7 && sn.bombs[0].left === 1540 &&
          sr.abilityReadyAt === T0 + S.CHARS.robo.cooldownMs * 0.7 && pSr.abilityCd === S.CHARS.robo.cooldownMs * 0.7 &&
          sr.shieldUntil === T0 + S.CHARS.robo.shieldMs && pSr.shieldLeft === S.CHARS.robo.shieldMs,
        'v1.8: bomba do Robô Supercharged p=1 tem fuseMs 1540 (2200×0,7) no snapshot e usar o Campo de Força durante o efeito define a recarga em 70% do CD (5000→3500 ms)'
      );
      assert(
        Array.isArray(sn.fx) && sn.fx.some((f) => f.k === 'boltStrike' && f.x === 7 && f.y === 6 && f.robotHit === true && f.weak === false && f.potency === 1 && f.cells.length === 5),
        'v1.8: snapshot inclui o fx boltStrike com x, y, cells, robotHit, weak e potency antes do broadcast'
      );
      S.broadcastState(room, T0);
      const snAfter = snaps(room, T0 + 20);
      assert(
        room.fx.length === 0 && snAfter.fx === undefined && snAfter.event && Array.isArray(snAfter.event.strikes.pending),
        'v1.8: broadcastState limpa room.fx depois de enviar o snapshot — o snapshot seguinte não repete os fx e mantém event.strikes'
      );
    }

    // -----------------------------------------------------------------------
    // H) IA dos bots: Robô busca o alvo e vira Supercharged; não busca sem
    //    folga/célula limpa; não-Robô trata a cruz como perigo e sai; Robô
    //    ignora o raio e, Supercharged, é agressivo (caça, planta cedo, escudo).
    // -----------------------------------------------------------------------
    {
      // H1) Robô bot busca o alvo marcado e recebe Supercharged no impacto.
      const room = mkRoom('arena-voltaica', 180);
      const bot = S.addBot(room, { level: 'hard', char: 'robo' });
      const hum = human(room, 'bh', 'maga');
      S.startMatch(room, NOW0);
      room.map = openMap(); room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
      const ev = room.events; ev.plan = []; ev.idx = 0; ev.pending = []; ev.placed = 0;
      place(bot, 7, 6); place(hum, 11, 9);
      S.resetBotAi(bot, NOW0);
      ev.pending.push({ x: 9, y: 6, at: NOW0 + 2000, markAt: NOW0, potency: 1 });
      let sought = false;
      for (let t = NOW0 + 20; t <= NOW0 + 1980; t += 40) {
        S.tickRoom(room, t);
        if (bot.ai.mode === 'boltSeek' && bot.ai.boltSeek && bot.ai.boltSeek.x === 9 && bot.ai.boltSeek.y === 6) sought = true;
      }
      S.tickRoom(room, NOW0 + 2000);
      const snBot = snapP(room, bot.id, NOW0 + 2000);
      assert(
        sought && bot.ai.boltSeek && bot.ai.boltSeek.x === 9 && bot.ai.boltSeek.y === 6 && Math.abs(bot.x - 9.5 * T) <= 1 && Math.abs(bot.y - 6.5 * T) <= 1 &&
          snBot.supercharged && snBot.supercharged.left === 6000 && snBot.supercharged.total === 6000 && snBot.supercharged.potency === 1 &&
          bot.alive && ev.placed === 1 && ev.pending.length === 0,
        'v1.8 (IA): bot Robô vê a marcação pendente (9,6), entra em modo boltSeek, caminha até o alvo e no impacto recebe Supercharged p=1 (6000 ms, snapshot)'
      );

      // H2) botBoltSeekTarget: só busca chão vazio, alcançável com folga; se já
      //     Supercharged, só quando perto de acabar e com potência ≥ a atual.
      const r2 = mkRoom('arena-voltaica', 180);
      const rb = S.addBot(r2, { level: 'hard', char: 'robo' });
      const hw = human(r2, 'bh2', 'maga');
      S.startMatch(r2, NOW0);
      r2.map = openMap(); r2.bombs = []; r2.flames = []; r2.powerups = []; r2.fx = [];
      const ev2 = r2.events; ev2.plan = []; ev2.idx = 0; ev2.pending = []; ev2.placed = 0;
      place(rb, 5, 6); place(hw, 11, 9);
      const seekAt = (t) => {
        const d = S.dangerMap(r2, null, t, rb);
        return S.botBoltSeekTarget(r2, rb, t, d);
      };
      const pend = (x, y, at, potency) => { ev2.pending = [{ x, y, at: NOW0 + at, markAt: NOW0 + at - 2000, potency }]; };
      pend(9, 6, 3000, 1);
      const okSeek = seekAt(NOW0 + 1000);
      r2.map[6][9] = S.T_BRICK;
      const brickSeek = seekAt(NOW0 + 1000);
      r2.map[6][9] = S.T_EMPTY;
      r2.flames = [flame(9, 6, 51, 'default', NOW0 + 1000)];
      const flameSeek = seekAt(NOW0 + 1000);
      r2.flames = [];
      r2.bombs = [{ id: 52, x: 9, y: 8, kind: 'default', range: 2, explodeAt: NOW0 + 2000, exploding: false, ownerId: 'bh2', owner: hw }];
      const bombSeek = seekAt(NOW0 + 1000);
      r2.bombs = [];
      pend(12, 11, 3000, 1);
      const noSlack = seekAt(NOW0 + 1000);
      pend(12, 11, 10000, 1);
      const withSlack = seekAt(NOW0 + 1000);
      r2.bombs = []; ev2.pending = [];
      assert(
        okSeek && okSeek.x === 9 && okSeek.y === 6 && Array.isArray(okSeek.path) && okSeek.potency === 1 && okSeek.at === NOW0 + 3000 &&
          brickSeek === null && flameSeek === null && bombSeek === null && noSlack === null &&
          withSlack && withSlack.x === 12 && withSlack.y === 11 && Array.isArray(withSlack.path),
        'v1.8 (IA): Robô só busca alvo em chão vazio (rejeita tijolo, chama ativa e bomba que explode até o impacto+250 ms) e alcançável com folga (12,11 em 3 s não; em 10 s sim)'
      );
      S.applySupercharged(r2, rb, 0.8, NOW0 + 1000); // total 4800, at 1000, até 5800
      pend(9, 6, 7000, 0.4);
      const earlySeek = seekAt(NOW0 + 1500);
      pend(9, 6, 7000, 0.4);
      const lowerNearEnd = seekAt(NOW0 + 4500);
      pend(9, 6, 7000, 0.8);
      const equalNearEnd = seekAt(NOW0 + 4500);
      pend(9, 6, 7000, 1);
      const higherNearEnd = seekAt(NOW0 + 4500);
      assert(
        earlySeek === null && lowerNearEnd === null && equalNearEnd && equalNearEnd.x === 9 && equalNearEnd.y === 6 && equalNearEnd.potency === 0.8 &&
          higherNearEnd && higherNearEnd.x === 9 && higherNearEnd.potency === 1,
        'v1.8 (IA): Robô já Supercharged (p=0,8) não busca longe do fim (restam 4300 ms); perto de acabar (restam 1300 ms ≤ 1680) só busca se a potência nova compensar (p 0,4 não; 0,8 e 1 sim)'
      );
      // v1.9: durante o CD para receber raio o bot Robô não busca o alvo
      // (seria tratado como não-Robô e morreria na casa alvo).
      rb.boltCdUntil = NOW0 + 12000;
      pend(9, 6, 7000, 1);
      const lockedSeek = seekAt(NOW0 + 1500);
      const stillUnlocked = S.isRobotBoltLocked(rb, NOW0 + 11999) && !S.isRobotBoltLocked(rb, NOW0 + 12000);
      rb.boltCdUntil = 0;
      ev2.pending = [];
      assert(
        lockedSeek === null && stillUnlocked,
        'v1.9 (IA): bot Robô em CD para receber raio (boltCdUntil) não busca o alvo marcado, mesmo com folga e potência cheia; o CD é fixo e expira em 12000 ms'
      );

      // H3) Bots não-Robôs tratam a cruz como perigo nos 2 s e saem antes do
      //     impacto; Robô não foge da cruz.
      const r3 = mkRoom('arena-voltaica', 180);
      const mb = S.addBot(r3, { level: 'hard', char: 'maga' });
      const hr = human(r3, 'bh3', 'maga');
      S.startMatch(r3, NOW0);
      r3.map = openMap(); r3.bombs = []; r3.flames = []; r3.powerups = []; r3.fx = [];
      const ev3 = r3.events; ev3.plan = []; ev3.idx = 0; ev3.pending = []; ev3.placed = 0;
      place(mb, 9, 6); place(hr, 11, 11);
      S.resetBotAi(mb, NOW0);
      ev3.pending.push({ x: 8, y: 6, at: NOW0 + 1500, markAt: NOW0, potency: 1 });
      const T0h = NOW0 + 500;
      const dM = S.dangerMap(r3, null, T0h, mb);
      const dMAdd = Array.from({ length: S.ROWS }, () => new Float64Array(S.COLS).fill(Infinity));
      S.addBoltDanger(r3, dMAdd, mb);
      const crossSet = new Set(['8,6', '9,6', '7,6', '8,7', '8,5']);
      const crossMarked = [...crossSet].every((k) => {
        const [x, y] = k.split(',').map(Number);
        return dM[y][x] === NOW0 + 1500 && dMAdd[y][x] === NOW0 + 1500;
      });
      const outsideClean = dM[7][9] === Infinity && dM[7][7] === Infinity && dM[5][9] === Infinity && dMAdd[6][10] === Infinity;
      const r3b = mkRoom('arena-voltaica', 180);
      const rb3 = S.addBot(r3b, { level: 'hard', char: 'robo' });
      const hr3 = human(r3b, 'bh3b', 'maga');
      S.startMatch(r3b, NOW0);
      r3b.map = openMap(); r3b.bombs = []; r3b.flames = []; r3b.powerups = []; r3b.fx = [];
      const ev3b = r3b.events; ev3b.plan = []; ev3b.idx = 0; ev3b.pending = []; ev3b.placed = 0;
      place(rb3, 9, 6); place(hr3, 11, 11);
      ev3b.pending.push({ x: 8, y: 6, at: NOW0 + 3000, markAt: NOW0, potency: 1 });
      const dR = S.dangerMap(r3b, null, T0h, rb3);
      const dRAdd = Array.from({ length: S.ROWS }, () => new Float64Array(S.COLS).fill(Infinity));
      S.addBoltDanger(r3b, dRAdd, rb3);
      const robotIgnores = [...crossSet].every((k) => {
        const [x, y] = k.split(',').map(Number);
        return dR[y][x] === Infinity && dRAdd[y][x] === Infinity;
      });
      assert(
        crossMarked && outsideClean && robotIgnores,
        'v1.8 (IA): dangerMap/addBoltDanger marcam a cruz para bots não-Robôs no instante do impacto (e nada fora dela), e não marcam nada para o Robô'
      );
      // v1.9: Robô em CD para receber raio passa a ver a cruz como perigo
      // (como qualquer outro personagem); fora do CD continua ignorando.
      rb3.boltCdUntil = NOW0 + 6000;
      const dRLocked = S.dangerMap(r3b, null, T0h, rb3);
      const dRLockedAdd = Array.from({ length: S.ROWS }, () => new Float64Array(S.COLS).fill(Infinity));
      S.addBoltDanger(r3b, dRLockedAdd, rb3, T0h);
      const lockedRobotSees = [...crossSet].every((k) => {
        const [x, y] = k.split(',').map(Number);
        return dRLocked[y][x] === NOW0 + 3000 && dRLockedAdd[y][x] === NOW0 + 3000;
      }) && dRLocked[6][6] === Infinity && dRLockedAdd[4][8] === Infinity && dRLockedAdd[6][10] === Infinity;
      rb3.boltCdUntil = 0;
      assert(
        lockedRobotSees,
        'v1.9 (IA): Robô em CD para receber raio vê a cruz no dangerMap/addBoltDanger (instante do impacto) e nada fora dela, como um não-Robô'
      );
      let fled = false;
      for (let t = NOW0 + 20; t <= NOW0 + 1460; t += 40) {
        S.tickRoom(r3, t);
        if (mb.ai.mode === 'flee') fled = true;
      }
      const mbCellBefore = mb.cx + ',' + mb.cy;
      S.tickRoom(r3, NOW0 + 1500);
      const dMAfter = S.snapshot(r3, NOW0 + 1500);
      const mbSnap = dMAfter.players.find((q) => q.id === mb.id);
      assert(
        fled && !crossSet.has(mbCellBefore) && mb.alive && mbSnap.stunLeft === 0 && mbSnap.shockLeft === 0 && mbSnap.shockSlow === 0 && ev3.placed === 1 && ev3.pending.length === 0,
        'v1.8 (IA): bot não-Robô (maga) em (9,6) na cruz entra em fuga assim que vê a marcação, sai antes do impacto e não leva Shock'
      );

      // H4) Robô Supercharged: ignora chamas/bombas comuns, continua evitando
      //     Nuke e anéis, quer plantar cedo, usa o escudo sem economizar e caça.
      const r4 = mkRoom('arena-voltaica', 180);
      const sr = S.addBot(r4, { level: 'hard', char: 'robo' });
      const nem = human(r4, 'hh4', 'maga');
      S.startMatch(r4, NOW0);
      r4.map = openMap(); r4.bombs = []; r4.flames = []; r4.powerups = []; r4.fx = [];
      const ev4 = r4.events; ev4.plan = []; ev4.idx = 0; ev4.pending = []; ev4.placed = 0;
      place(sr, 7, 6); place(nem, 11, 6);
      S.resetBotAi(sr, NOW0);
      S.applySupercharged(r4, sr, 1, NOW0 + 500); // total 6000, até NOW0+6500
      const T4 = NOW0 + 1200;
      S.botThink(r4, sr, T4);
      const huntOk = sr.ai.mode === 'hunt' && sr.ai.path.length > 0 && sr.ai.goal && sr.ai.goal.x === 11 && sr.ai.goal.y === 6 && sr.ai.boltSeek == null;
      const shieldOk = sr.shieldUntil === T4 + S.CHARS.robo.shieldMs;
      assert(
        huntOk && shieldOk,
        'v1.8 (IA): Robô Supercharged usa o Campo de Força sem economizar assim que pode (escudo ativo por shieldMs) e entra em modo hunt perseguindo o adversário mais próximo (goal 11,6)'
      );

      const r4b = mkRoom('arena-voltaica', 180);
      const sr2 = S.addBot(r4b, { level: 'hard', char: 'robo' });
      const pl2 = human(r4b, 'hp4', 'robo');
      const nem2 = human(r4b, 'hh4b', 'maga');
      S.startMatch(r4b, NOW0);
      r4b.map = openMap(); r4b.bombs = []; r4b.flames = []; r4b.powerups = []; r4b.fx = [];
      const ev4b = r4b.events; ev4b.plan = []; ev4b.idx = 0; ev4b.pending = []; ev4b.placed = 0;
      place(sr2, 7, 6); place(pl2, 3, 3); place(nem2, 9, 6);
      S.applySupercharged(r4b, sr2, 1, NOW0 + 500);
      r4b.flames = [flame(8, 6, 501, 'default', NOW0 + 1000, 'hh4b')];
      r4b.bombs = [{ id: 502, x: 7, y: 7, kind: 'default', range: 1, explodeAt: NOW0 + 2000, exploding: false, ownerId: 'hh4b', owner: nem2 }];
      const T4b = NOW0 + 1000;
      const dPlain = S.dangerMap(r4b, null, T4b, pl2);
      const dSuper = S.dangerMap(r4b, null, T4b, sr2);
      r4b.flames.push(flame(10, 6, 503, 'nuke', T4b, 'hh4b'));
      const dSuperNuke = S.dangerMap(r4b, null, T4b, sr2);
      const plainSees = dPlain[6][8] <= T4b && dPlain[6][7] <= NOW0 + 2000;
      const superIgnores = dSuper[6][8] === Infinity && dSuper[6][7] === Infinity;
      const superSeesNuke = dSuperNuke[6][10] <= T4b && dSuperNuke[6][8] === Infinity;
      assert(
        plainSees && superIgnores && superSeesNuke,
        'v1.8 (IA): dangerMap do Robô Supercharged ignora chamas e bombas comuns (células Infinity) mas continua enxergando chama de Nuke; um Robô comum vê os dois'
      );
      const adSuper = S.dangerMap(r4b, null, T4b, sr2);
      const adMaga = S.dangerMap(r4b, null, T4b, nem2);
      assert(adSuper[6][1] === NOW0 + 60000 && adMaga[6][1] === NOW0 + 60000, 'v1.8 (IA): Robô Supercharged continua evitando o fechamento dos anéis (coluna 1 perigosa no 1º anel em T/3 = 60 s), como qualquer bot');
      const wantsSuper = S.botWantsBomb(r4b, sr2, T4b);
      const wantsPlain = S.botWantsBomb(r4b, pl2, T4b);
      assert(wantsSuper === true && wantsPlain === false, 'v1.8 (IA): Robô Supercharged quer plantar cedo com adversário a até alcance+1 (distância 2), mesmo sem linha de fogo; Robô comum distante não');

      const r4c = mkRoom('arena-voltaica', 180);
      const sr3 = S.addBot(r4c, { level: 'hard', char: 'robo' });
      const nem3 = human(r4c, 'hh4c', 'maga');
      S.startMatch(r4c, NOW0);
      r4c.map = openMap(); r4c.bombs = []; r4c.flames = []; r4c.powerups = []; r4c.fx = [];
      const ev4c = r4c.events; ev4c.plan = []; ev4c.idx = 0; ev4c.pending = []; ev4c.placed = 0;
      place(sr3, 7, 6); place(nem3, 9, 6);
      S.resetBotAi(sr3, NOW0);
      sr3.ai.bombCooldown = 0;
      S.applySupercharged(r4c, sr3, 1, NOW0 + 500);
      S.botThink(r4c, sr3, NOW0 + 1200);
      assert(
        r4c.bombs.length === 1 && r4c.bombs[0].ownerId === sr3.id && r4c.bombs[0].kind === 'default' &&
          r4c.bombs[0].fuseMs === 2200 * 0.7 && r4c.bombs[0].explodeAt === NOW0 + 1200 + 1540,
        'v1.8 (IA): Robô Supercharged planta cedo com o pavio reduzido (1540 ms, p=1) para encurralar o adversário próximo'
      );
    }

    // -----------------------------------------------------------------------
    // I) v1.9: Raio na casa alvo é letal para não-Robôs e para o Robô durante
    //    o CD fixo (12 s) para receber raio; durante o CD o Robô é tratado
    //    como qualquer outro personagem (alvo = morte; adjacente = Shock, sem
    //    o corte de 50% do Supercharged). Ao expirar o CD, o Robô volta a
    //    absorver e renovar o Supercharged.
    // -----------------------------------------------------------------------
    {
      // I1) Não-Robô na casa alvo morre (die cause bolt); não-Robô no bloco
      //     adjacente leva Shock; quem está fora da cruz não é afetado; nada
      //     do tabuleiro é destruído.
      const room = mkRoom('arena-voltaica', 180);
      const [neve, maga, far] = startRoom(room, NOW0, [['n1', 'neve'], ['m1', 'maga'], ['f1', 'robo']]);
      place(neve, 8, 6); place(maga, 9, 6); place(far, 11, 9);
      room.fx = [];
      const T0 = NOW0 + 5000;
      queueBolt(room, 8, 6, 5000, 1);
      S.updateArenaEvents(room, T0);
      const fxA = boltFx(room);
      const sNeve = snapP(room, 'n1', T0);
      const sMaga = snapP(room, 'm1', T0);
      const sFar = snapP(room, 'f1', T0);
      const dieA = room.fx.find((f) => f.k === 'die' && f.id === 'n1');
      assert(
        fxA.length === 1 && fxA[0].robotHit === false && fxA[0].weak === false && neve.alive === false && neve.inputDir === 0 &&
          sNeve.alive === false && sNeve.boltCdLeft === 0 &&
          dieA && dieA.cause === 'bolt' && dieA.x === 8 && dieA.y === 6 && dieA.color === neve.color &&
          maga.alive && sMaga.stunLeft === 1000 && sMaga.shockLeft === 3000 && Math.abs(sMaga.shockSlow - 0.5) < 1e-9 &&
          sMaga.boltCdLeft === 0 && sFar.alive && sFar.stunLeft === 0 && sFar.shockLeft === 0 && sFar.supercharged === null,
        'v1.9: raio com alvo (8,6) mata o não-Robô na casa alvo (fx die cause bolt, em (8,6) com a cor do jogador) e mantém o Shock p=1 no bloco adjacente (9,6); quem está fora da cruz não é afetado'
      );

      // I2) Robô absorve (CD = 12 s) → na cruz durante o CD leva Shock e o
      //     Supercharged NÃO é cortado; raio no alvo durante o CD mata.
      const r = mkRoom('arena-voltaica', 180);
      const [rb, watcher] = startRoom(r, NOW0, [['rb', 'robo'], ['wt', 'maga']]);
      place(rb, 8, 6); place(watcher, 2, 2);
      r.fx = [];
      const R0 = NOW0 + 5000;
      queueBolt(r, 8, 6, 5000, 1);
      S.updateArenaEvents(r, R0);
      const rSnap0 = snapP(r, 'rb', R0);
      // Robô vai para a casa adjacente (9,6) e um 2º raio cai em (9,5) com p=0,8
      // (cruz: (9,5),(10,5),(8,5),(9,6),(9,4)) 2 s depois do 1º impacto.
      place(rb, 9, 6);
      const R1 = R0 + 2000;
      queueBolt(r, 9, 5, 2000, 0.8);
      S.updateArenaEvents(r, R1);
      const rSnap1 = snapP(r, 'rb', R1);
      const fxs1 = boltFx(r);
      assert(
        rSnap0.supercharged && rSnap0.supercharged.total === 6000 && rSnap0.supercharged.potency === 1 &&
          rSnap0.boltCdLeft === 12000 && S.isRobotBoltLocked(rb, R0 + 11999) && !S.isRobotBoltLocked(rb, R0 + 12000),
        'v1.9: Robô no alvo (8,6) absorve o raio p=1 (Supercharged 6000 ms) e entra no CD fixo de 12000 ms para receber raio (snapshot boltCdLeft 12000; expira em R0+12000)'
      );
      assert(
        rb.alive && fxs1.length === 2 && fxs1[1].robotHit === false && fxs1[1].x === 9 && fxs1[1].y === 5 &&
          !r.fx.some((f) => f.k === 'die') && rSnap1.boltCdLeft === 10000 &&
          rSnap1.stunLeft === 800 && rSnap1.shockLeft === 2400 && Math.abs(rSnap1.shockSlow - 0.4) < 1e-9 &&
          rSnap1.supercharged && rSnap1.supercharged.total === 6000 && rSnap1.supercharged.left === 4000 &&
          rSnap1.supercharged.potency === 1,
        'v1.9: durante o CD o Robô na cruz (9,6) de um raio em (9,5) (p=0,8, sem Robô no alvo) é tratado como não-Robô — leva Shock (stun 800, lentidão 2400, fator 0,4) e NÃO tem o Supercharged cortado (total segue 6000, restam 4000) nem morre'
      );
      // De volta à casa alvo 1 ms antes de o CD expirar: o raio mata o Robô.
      place(rb, 8, 6);
      const R2 = R0 + 11999;
      queueBolt(r, 8, 6, 11999, 0.4);
      S.updateArenaEvents(r, R2);
      const rSnap2 = snapP(r, 'rb', R2);
      const fxs2 = boltFx(r);
      const dieRb = r.fx.find((f) => f.k === 'die' && f.id === 'rb');
      assert(
        rb.alive === false && rSnap2.alive === false && rSnap2.boltCdLeft === 1 && dieRb && dieRb.cause === 'bolt' &&
          dieRb.x === 8 && dieRb.y === 6 && dieRb.color === rb.color &&
          fxs2.length === 3 && fxs2[2].robotHit === false && rSnap2.supercharged === null,
        'v1.9: 1 ms antes de o CD expirar (boltCdLeft 1) o raio no alvo (8,6) mata o Robô em CD (die cause bolt, robotHit false) — o Robô não pode renovar o Supercharged durante o CD'
      );

      // I3) Ao expirar o CD (now === boltCdUntil) o Robô volta a absorver e
      //     renovar o Supercharged; o snapshot zera boltCdLeft.
      const r2 = mkRoom('arena-voltaica', 180);
      const [rb2, w2] = startRoom(r2, NOW0, [['rb2', 'robo'], ['w2', 'maga']]);
      place(rb2, 8, 6); place(w2, 2, 2);
      r2.fx = [];
      const C0 = NOW0 + 5000;
      queueBolt(r2, 8, 6, 5000, 1);
      S.updateArenaEvents(r2, C0);
      const cSnap0 = snapP(r2, 'rb2', C0);
      const C1 = C0 + 11999;
      const cSnap1 = snapP(r2, 'rb2', C1);
      assert(
        cSnap0.supercharged && cSnap0.supercharged.total === 6000 && cSnap0.boltCdLeft === 12000 &&
          cSnap1.boltCdLeft === 1 && cSnap1.supercharged === null && rb2.alive,
        'v1.9: CD do Robô é fixo em 12000 ms independente da potência (p=1 → Supercharged 6000 ms termina antes; 1 ms antes do fim do CD ainda restam 1 ms de boltCdLeft)'
      );
      // 1 ms depois do fim do CD: novo raio no alvo (p=0,4) é absorvido e renova.
      const C2 = C0 + 12000;
      queueBolt(r2, 8, 6, 12000, 0.4);
      S.updateArenaEvents(r2, C2);
      const cSnap2 = snapP(r2, 'rb2', C2);
      const cFx = boltFx(r2);
      assert(
        rb2.alive && cFx.length === 2 && cFx[1].robotHit === true && !r2.fx.some((f) => f.k === 'die') &&
          cSnap2.supercharged && cSnap2.supercharged.left === 2400 && cSnap2.supercharged.total === 2400 &&
          cSnap2.supercharged.potency === 0.4 && cSnap2.boltCdLeft === 12000 && rb2.boltCdUntil === C2 + 12000 &&
          Math.abs(S.speedMultFor(rb2, C2) - 1.6) < 1e-9,
        'v1.9: ao expirar o CD (impacto em C0+12000) o Robô volta a absorver o raio no alvo e renova o Supercharged com a potência nova (p=0,4 → total 2400 ms, velocidade 1,6×) e um novo CD de 12000 ms'
      );
      // Snapshot após o novo CD: expiração limpa boltCdUntil (updateTemporaryBuffs).
      const cSnap3 = snapP(r2, 'rb2', C2 + 12000);
      assert(
        cSnap3.boltCdLeft === 0 && rb2.boltCdUntil === 0 && cSnap3.supercharged === null && rb2.alive,
        'v1.9: depois de mais 12000 ms o CD zera no estado e no snapshot (boltCdLeft 0)'
      );
    }
  } finally {
    for (const code of work) S.rooms.delete(code);
  }
}

async function testV18ReleaseUnlock() {
  console.log('\n[22] v1.8.0: Campos Gramados liberado no Render (sem bloqueio de mapa; healthz/api maps + criar/alterar sala)');
  const PORT3 = 3997;
  const BASE3 = `http://127.0.0.1:${PORT3}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT3), RENDER: 'true', RENDER_GIT_COMMIT: 'smokev17' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  const url = `ws://127.0.0.1:${PORT3}`;
  try {
    const health = await waitHealth(BASE3, 8000);
    assert(
      health.version === '1.9.1' && Array.isArray(health.lockedMapIds) && health.lockedMapIds.length === 0 &&
        health.mapIds.includes('arena-voltaica') && health.mapIds.includes('campos-gramados') && health.mapIds.includes('laboratorio-abandonado'),
      'v1.8.0: /healthz no Render expõe lockedMapIds vazio (nenhum mapa bloqueado), versão 1.9.1 e os três mapas'
    );
    const mapsRes = await fetch(BASE3 + '/api/maps');
    const mapsJson = await mapsRes.json();
    assert(
      mapsRes.ok && mapsJson.defaultMapId === 'arena-voltaica' && Array.isArray(mapsJson.lockedMapIds) &&
        mapsJson.lockedMapIds.length === 0 && mapsJson.maps.length === 3,
      'v1.8.0: /api/maps no Render não bloqueia nenhum mapa (lockedMapIds vazio)'
    );
    const a = await TestClient.connect(url);
    a.send({
      t: 'create', name: 'Rita', pid: 'ritarender01',
      settings: { mapId: 'campos-gramados', timeLimitSec: 90, visibility: 'public' },
    });
    const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Rita');
    assert(
      ja.settings && ja.settings.mapId === 'campos-gramados',
      'v1.8.0: criar sala pedindo campos-gramados no Render mantém campos-gramados (makeSettings)'
    );
    a.send({ t: 'settings', settings: { mapId: 'campos-gramados', timeLimitSec: 120 } });
    const changed = await a.waitFor((m) => m.t === 'room' && m.settings && m.settings.timeLimitSec === 120, 2500, 'sala após settings');
    assert(
      changed.settings && changed.settings.mapId === 'campos-gramados' && changed.settings.timeLimitSec === 120,
      'v1.8.0: alterar mapa para campos-gramados no Render é aceito e mantém campos-gramados (settings)'
    );
    a.close();
  } catch (err) {
    throw new Error(err.message + (logs ? '\n--- log do Render simulado ---\n' + logs : ''));
  } finally {
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 500);
      child.once('exit', () => { clearTimeout(t); resolve(); });
      try { child.kill(); } catch (_) { clearTimeout(t); resolve(); }
    });
  }
}

// [25] Nevasca no Laboratório (evento `lab-blizzard`, Laboratório Abandonado):
// cronograma (normal: único e FIXO de 15 s em T/2, chegada 2 s antes; difícil:
// nevascas aleatórias de 10–20 s, frequentes após os 10 s), fases/chegada,
// fluxo in-process (idle → incoming → closing → blackout → restoring → done),
// fx labArrive/labStart/labPowerDown/labPowerRestore/labEnd, snapshot
// event.lab, bots com o mesmo campo de visão de 2 casas na escuridão,
// contrato do mapa, áudio novo e ganchos do cliente (chegada animada, dock
// fora da ala leste, geometria adaptativa, selo).
async function testLabBlizzard() {
  console.log('\n[25] Nevasca no Laboratório — cronograma (15 s em T/2; difícil 10–20 s), chegada 2 s antes, fases, fx/snapshot, bots cegos, áudio e layout');
  const S = require('../server.js');
  const RULES = require('../shared/rules.js');
  const MAPS = require('../shared/maps.js');
  const INFO = require('../src/server/arena-info.js');
  const DANGER = require('../src/server/bots/danger.js');
  const { botNukeEval } = require('../src/server/bots/nuke.js');
  const gameJsText = fs.readFileSync(path.join(__dirname, '..', 'public', 'game.js'), 'utf8');
  const serverJsText = readServerSource();
  const arenaEventsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'arena-events.js'), 'utf8');
  const rulesSrc = fs.readFileSync(path.join(__dirname, '..', 'shared', 'rules.js'), 'utf8');
  const dangerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'bots', 'danger.js'), 'utf8');
  const thinkSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'bots', 'think.js'), 'utf8');
  const nukeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'bots', 'nuke.js'), 'utf8');
  const neveSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'bots', 'neve.js'), 'utf8');
  const magaSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'characters', 'strategies', 'maga.js'), 'utf8');
  const styleCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  const lab = MAPS.getMap('laboratorio-abandonado');
  const labTheme = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'maps', 'laboratorio-abandonado', 'theme.json'), 'utf8'));
  const T = S.TILE;
  const NOW0 = 2000000;
  const openMap = () => Array.from({ length: S.ROWS }, (_, y) =>
    Array.from({ length: S.COLS }, (_, x) =>
      x === 0 || y === 0 || x === S.COLS - 1 || y === S.ROWS - 1 ? S.T_WALL : S.T_EMPTY));
  const place = (p, x, y) => {
    p.cx = x; p.cy = y; p.nx = x; p.ny = y; p.prog = 0;
    p.x = (x + 0.5) * T; p.y = (y + 0.5) * T;
    p.dir = 0; p.inputDir = 0;
  };
  const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-6);
  const work = [];

  try {
    // A) Constantes, cronograma normal (T/2 fixo, 15 s, chegada 2 s antes) e
    //    difícil (aleatório 10–20 s, frequente após os 10 s; rng injetável).
    assert(
      RULES.LAB_EVENT_MS === 15000 && RULES.LAB_ARRIVE_MS === 2000 && RULES.LAB_DOOR_MS === 1600 &&
        RULES.LAB_RESTORE_MS === 1600 && RULES.LAB_END_GUARD_MS === 4000 && RULES.LAB_VISIBILITY_TILES === 2 &&
        RULES.LAB_HARD_FIRST_MIN_MS === 10500 && RULES.LAB_HARD_FIRST_MAX_MS === 13000 &&
        RULES.LAB_HARD_MIN_MS === 10000 && RULES.LAB_HARD_MAX_MS === 20000 &&
        RULES.LAB_HARD_GAP_MIN_MS === 2500 && RULES.LAB_HARD_GAP_MAX_MS === 5000 && RULES.LAB_HARD_MAX_EVENTS === 40 &&
        typeof RULES.buildLabSchedule === 'function' && typeof RULES.labStateAt === 'function' &&
        !/LAB_FIRST_FRAC|LAB_BLACKOUT_FRAC|LAB_BLACKOUT_MIN_MS|LAB_BLACKOUT_MAX_MS/.test(rulesSrc) &&
        /const LAB_EVENT_MS = 15000;/.test(rulesSrc) && /const LAB_ARRIVE_MS = 2000;/.test(rulesSrc),
      'Nevasca no Laboratório: constantes LAB_* em shared/rules.js (evento fixo de 15 s, chegada 2 s antes, porta/volta 1,6 s, guarda 4 s, visão de 2 casas; difícil 10–20 s, intervalo 2,5–5 s, primeira após 10 s) + buildLabSchedule/labStateAt (sem as antigas 30%/28%)'
    );
    const evOk = (p, arrive, start) => !!p && p.hard === false && Array.isArray(p.events) && p.events.length === 1 &&
      p.arriveAt === arrive && p.startAt === start && p.darkAt === start + 1600 && p.restoreAt === start + 13400 &&
      p.endAt === start + 15000 && p.doorMs === 1600 && p.blackoutMs === 11800 && p.restoreMs === 1600 &&
      p.events[0].arriveAt === arrive && p.events[0].startAt === start && p.events[0].endAt === p.endAt &&
      p.endAt <= (start * 2) - 4000;
    const p90 = RULES.buildLabSchedule(90000);
    const p120 = RULES.buildLabSchedule(120000);
    const p150 = RULES.buildLabSchedule(150000);
    const p180 = RULES.buildLabSchedule(180000);
    assert(
      evOk(p90, 43000, 45000) && evOk(p120, 58000, 60000) && evOk(p150, 73000, 75000) && evOk(p180, 88000, 90000),
      'buildLabSchedule normal: evento ÚNICO e FIXO nos 50% do tempo — 1:30 → chegada 43 s / início 45 s / escuridão 46,6–58,4 s / fim 60 s; 2:00 → 58/60/60–75 s; 2:30 → 73/75/75–90 s; 3:00 → 88/90/90–105 s (sempre 15 s, chegada 2 s antes, fim ≤ T−4 s)'
    );
    const p30 = RULES.buildLabSchedule(30000);
    const p5 = RULES.buildLabSchedule(5000);
    assert(
      p30.hard === false && p30.events.length === 1 && p30.arriveAt === 9000 && p30.startAt === 11000 &&
        p30.darkAt === 12600 && p30.restoreAt === 24400 && p30.endAt === 26000 && p30.blackoutMs === 11800 &&
        p5.arriveAt === 0 && p5.startAt === 0 && p5.darkAt === 500 && p5.restoreAt === 500 && p5.endAt === 1000 &&
        p5.doorMs === 500 && p5.restoreMs === 500 && p5.blackoutMs === 0 && p5.events.length === 1,
      'buildLabSchedule em rodadas curtas: 30 s → início antecipado para 11 s (fim 26 s = T−4 s, ainda 15 s e chegada às 9 s); 5 s → início 0, rampas de 0,5 s, sem escuridão, fim 1 s'
    );
    const half = () => 0.5;
    const h90 = RULES.buildLabSchedule(90000, 'hard', half);
    const durs = h90.events.map((e) => e.endAt - e.startAt);
    const gaps = h90.events.slice(1).map((e, i) => e.arriveAt - h90.events[i].endAt);
    assert(
      h90.hard === true && h90.events.length === 4 && h90.arriveAt === 9750 && h90.startAt === 11750 &&
        h90.startAt === h90.events[0].startAt && h90.endAt === 26750 && h90.doorMs === 1600 && h90.restoreMs === 1600 &&
        JSON.stringify(h90.events.map((e) => e.startAt)) === JSON.stringify([11750, 32500, 53250, 74000]) &&
        JSON.stringify(durs) === JSON.stringify([15000, 15000, 15000, 11000]) &&
        JSON.stringify(gaps) === JSON.stringify([3750, 3750, 3750]) &&
        h90.events.every((e) => e.arriveAt === e.startAt - 2000 && e.darkAt === e.startAt + 1600 &&
          e.restoreAt === e.endAt - 1600 && e.blackoutMs === e.endAt - e.startAt - 3200) &&
        h90.events[3].endAt <= 90000 - 4000,
      'buildLabSchedule difícil (rng fixo 0,5): 90 s → 4 nevascas aleatórias em 11,75 / 32,5 / 53,25 / 74 s, durações 15/15/15/11 s (10–20 s), intervalos de 3,75 s entre o fim e a chegada seguinte, última termina em 85 s ≤ T−4 s; top-level espelha o primeiro evento'
    );
    let lcgSeed = 0x1234ABCD;
    const lcg = () => {
      lcgSeed = (Math.imul(lcgSeed, 1664525) + 1013904223) >>> 0;
      return lcgSeed / 4294967296;
    };
    const hr1 = RULES.buildLabSchedule(90000, 'hard', lcg);
    const hr2 = RULES.buildLabSchedule(90000, 'hard', lcg);
    const hardOk = (h) => h && h.hard === true && Array.isArray(h.events) && h.events.length >= 3 && h.events.length <= 5 &&
      h.events[0].startAt >= 10500 && h.events[0].startAt <= 13000 && h.events[0].arriveAt === h.events[0].startAt - 2000 &&
      h.events.every((e, i) => {
        const dur = e.endAt - e.startAt;
        if (!(dur >= 10000 && dur <= 20000)) return false;
        if (e.doorMs !== 1600 || e.restoreMs !== 1600 || e.arriveAt !== e.startAt - 2000) return false;
        if (i > 0) {
          const g = e.arriveAt - h.events[i - 1].endAt;
          if (!(g >= 2500 && g <= 5000)) return false;
          if (e.startAt - 2000 < h.events[i - 1].endAt) return false;
        }
        return true;
      }) && h.events[h.events.length - 1].endAt <= 90000 - 4000;
    assert(
      hardOk(hr1) && hardOk(hr2) &&
        JSON.stringify(hr1.events.map((e) => e.startAt + ':' + (e.endAt - e.startAt))) !==
          JSON.stringify(hr2.events.map((e) => e.startAt + ':' + (e.endAt - e.startAt))) &&
        JSON.stringify(hr1.events) !== JSON.stringify(h90.events),
      'buildLabSchedule difícil (rng LCG): nevascas frequentes já após os 10 s (3–5 por rodada de 90 s), todas com 10–20 s, intervalo 2,5–5 s entre fim e a próxima chegada, nunca passam de T−4 s; rodadas diferentes variam'
    );
    const h30 = RULES.buildLabSchedule(30000, 'hard', half);
    const h5 = RULES.buildLabSchedule(5000, 'hard', half);
    assert(
      h30.hard === true && h30.events.length === 1 && h30.events[0].startAt === 11750 &&
        h30.events[0].endAt - h30.events[0].startAt === 12100 && h30.events[0].endAt <= 26000 &&
        h5.hard === true && h5.events.length === 1 && h5.events[0].startAt === 1000 && h5.events[0].endAt === 1000,
      'buildLabSchedule difícil em rodadas curtas: 30 s → 1 nevasca de 12,1 s (fim 23,85 s); 5 s → 1 evento degenerado sem estourar o tempo'
    );
    assert(
      RULES.buildLabSchedule(90000, 'normal', half).hard === false &&
        RULES.buildLabSchedule(90000, undefined, half).hard === false &&
        RULES.buildLabSchedule(90000, 'hard').hard === true,
      'buildLabSchedule: dificuldade "hard" liga o plano aleatório; "normal"/ausente mantém o evento único de 15 s em T/2'
    );

    // Fases e rampas (labStateAt), incluindo a chegada (incoming/arriving).
    const sIdle = RULES.labStateAt(p90, 0);
    const sPreIn = RULES.labStateAt(p90, 42999);
    const sIn0 = RULES.labStateAt(p90, 43000);
    const sInMid = RULES.labStateAt(p90, 44000);
    const sInEnd = RULES.labStateAt(p90, 44999);
    const sClose0 = RULES.labStateAt(p90, 45000);
    const sCloseQ = RULES.labStateAt(p90, 45400);
    const sCloseHalf = RULES.labStateAt(p90, 45800);
    const sPreDark = RULES.labStateAt(p90, 46599);
    const sDark = RULES.labStateAt(p90, 46600);
    const sDarkMid = RULES.labStateAt(p90, 52500);
    const sRest0 = RULES.labStateAt(p90, 58400);
    const sRestMid = RULES.labStateAt(p90, 59200);
    const sDone = RULES.labStateAt(p90, 60000);
    assert(
      sIdle.phase === 'idle' && sIdle.darkness === 0 && sIdle.doorOpen === 1 && sIdle.blizzard === 0 && sIdle.arriving === 0 &&
        sIdle.eventIndex === 0 && sIdle.eventCount === 1 && sIdle.arriveAt === 43000 &&
        sPreIn.phase === 'idle' && sPreIn.arriving === 0 && sPreIn.arriveAt === 43000 &&
        sIn0.phase === 'incoming' && sIn0.arriving === 0 && sIn0.blizzard === 0 && sIn0.darkness === 0 && sIn0.doorOpen === 1 &&
        sInMid.phase === 'incoming' && near(sInMid.arriving, 0.5) && near(sInMid.blizzard, 0.275) &&
        sInMid.darkness === 0 && sInMid.doorOpen === 1 && sInEnd.phase === 'incoming' && sInEnd.arriving > 0.999 &&
        near(sInEnd.blizzard, 0.55, 1e-4) && sInEnd.eventIndex === 0 && sInEnd.eventCount === 1 &&
        sClose0.phase === 'closing' && sClose0.darkness === 0 && sClose0.doorOpen === 1 && near(sClose0.blizzard, 0.55) &&
        sClose0.arriving === 0 && sCloseQ.phase === 'closing' && near(sCloseQ.darkness, 0.15625) &&
        near(sCloseQ.doorOpen, 0.84375) && near(sCloseQ.blizzard, 0.822886, 1e-4) &&
        sCloseHalf.phase === 'closing' && near(sCloseHalf.darkness, 0.5) && near(sCloseHalf.doorOpen, 0.5) &&
        sCloseHalf.blizzard === 1 && sPreDark.phase === 'closing' && sPreDark.darkness > 0.999 && sPreDark.doorOpen < 0.001 &&
        sDark.phase === 'blackout' && sDark.darkness === 1 && sDark.doorOpen === 0 && sDark.blizzard === 1 && sDark.arriving === 0 &&
        sDarkMid.phase === 'blackout' && sDarkMid.darkness === 1 && sDarkMid.doorOpen === 0 &&
        sRest0.phase === 'restoring' && sRest0.darkness === 1 && sRest0.doorOpen === 0 && sRest0.blizzard === 1 &&
        sRestMid.phase === 'restoring' && near(sRestMid.darkness, 0.5) && near(sRestMid.doorOpen, 0.5) &&
        near(sRestMid.blizzard, 0.5) && sDone.phase === 'done' && sDone.darkness === 0 && sDone.doorOpen === 1 &&
        sDone.blizzard === 0 && sDone.eventIndex === 1 && sDone.eventCount === 1 &&
        RULES.labStateAt(null, 12345).phase === 'idle',
      'labStateAt normal: idle (0–42,999 s) → incoming nos 2 s antes (43–45 s: arriving 0→1 em smoothstep, 0,5 → arriving 0,5 / nevasca 0,275) → closing (45 s: nevasca 0,55; 400 ms → luz 0,156/porta 0,844/nevasca 0,823; 800 ms → 0,5/0,5/1) → blackout (1/0/1) → restoring (0,5/0,5/0,5) → done (0/1/0); sem cronograma → idle'
    );
    const hAt = (t) => RULES.labStateAt(h90, t);
    assert(
      hAt(5000).phase === 'idle' && hAt(5000).eventIndex === 0 && hAt(5000).startAt === 11750 &&
        hAt(10000).phase === 'incoming' && near(hAt(10000).arriving, 0.04296875) && hAt(11750).phase === 'closing' &&
        hAt(11750).eventIndex === 0 && near(hAt(11750).blizzard, 0.55) && hAt(26750).phase === 'idle' &&
        hAt(26750).eventIndex === 1 && hAt(28000).phase === 'idle' && hAt(28000).eventIndex === 1 &&
        hAt(28000).arriveAt === 30500 && hAt(28000).startAt === 32500 && hAt(31000).phase === 'incoming' &&
        hAt(31000).eventIndex === 1 && near(hAt(31000).arriving, 0.15625) && near(hAt(31000).blizzard, 0.0859375) &&
        hAt(32500).phase === 'closing' && hAt(32500).eventIndex === 1 && hAt(47500).phase === 'idle' &&
        hAt(47500).eventIndex === 2 && hAt(50000).phase === 'idle' && hAt(50000).eventIndex === 2 &&
        hAt(50000).startAt === 53250 && hAt(85000).phase === 'done' && hAt(85000).eventIndex === 4 &&
        hAt(85000).eventCount === 4 && hAt(100000).phase === 'done' && hAt(100000).eventIndex === 4,
      'labStateAt difícil: percorre events[] — no fim de uma nevasca volta a idle apontando o próximo evento (eventIndex 1 em 26,75 s e 28 s, arriveAt 30,5 s, startAt 32,5 s); incoming do 2º evento em 31 s (arriving 0,156); idle entre eventos (eventIndex 2 em 47,5 s e 50 s) e done/eventIndex 4 depois da última'
    );
    assert(
      /'lab-blizzard'/.test(arenaEventsSrc) && /Nevasca no Laboratório/.test(arenaEventsSrc) &&
        /function labCues\(plan\)/.test(arenaEventsSrc) && /function tickLab\(room, ev, now\)/.test(arenaEventsSrc) &&
        /k: 'labArrive'/.test(arenaEventsSrc) && /k: 'labStart'/.test(arenaEventsSrc) && /k: 'labPowerDown'/.test(arenaEventsSrc) &&
        /k: 'labPowerRestore'/.test(arenaEventsSrc) && /k: 'labEnd'/.test(arenaEventsSrc) &&
        /buildPlan: \(sched, rng, difficulty\) => RULES\.buildLabSchedule\(sched\.limitMs, difficulty, rng\)/.test(arenaEventsSrc) &&
        /endGuardMs: RULES\.LAB_END_GUARD_MS/.test(arenaEventsSrc) &&
        /function labSnapshot\(ev, now\)/.test(serverJsText) && /lab: labSnapshot\(ev, now\)/.test(serverJsText) &&
        /visibilityTiles: RULES\.LAB_VISIBILITY_TILES/.test(serverJsText) && /arriving: r3\(st\.arriving \|\| 0\)/.test(serverJsText) &&
        /eventIndex: st\.eventIndex \|\| 0/.test(serverJsText) && /arriveIn: rem\(Number\(st\.arriveAt\) \|\| 0\)/.test(serverJsText),
      'servidor: evento lab-blizzard no EVENT_KINDS; tickLab/labCues emitem 5 fx por nevasca em ordem (labArrive, labStart, labPowerDown, labPowerRestore, labEnd); buildPlan repassa (sched, rng, difficulty) a buildLabSchedule; guarda LAB_END_GUARD_MS; labSnapshot expõe arriving/eventIndex/eventCount/arriveIn/hard/plan'
    );

    // B) Rodada real de 1:30 no Laboratório Abandonado (normal): chegada,
    //    fases, fx em ordem e snapshot.
    const room = S.createRoom('B25A', { visibility: 'private', allowSpectators: false, mapId: 'laboratorio-abandonado', timeLimitSec: 90 });
    work.push(room.code);
    const h1 = S.addHuman(room, 'h1', 'h1', null, 'maga');
    const h2 = S.addHuman(room, 'h2', 'h2', null, 'neve');
    S.startMatch(room, NOW0);
    room.map = openMap(); room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
    place(h1, 6, 6); place(h2, 8, 6);
    const ev = room.events;
    const plan = ev.plan;
    assert(
      room.settings.mapId === 'laboratorio-abandonado' && ev.kind === 'lab-blizzard' &&
        Array.isArray(ev.kinds) && ev.kinds.join(',') === 'lab-blizzard' && ev.hard === false &&
        plan && JSON.stringify(plan) === JSON.stringify(p90) && ev.idx === 0 && ev.warnMs === 0 && ev.startedAt === NOW0,
      'sala do Laboratório Abandonado (normal 1:30) inicia com o evento único lab-blizzard e ev.plan = buildLabSchedule(90 s) (hard false, evento de 15 s em T/2)'
    );
    const snap0 = S.snapshot(room, NOW0);
    const lab0 = snap0.event.lab;
    assert(
      snap0.event.kind === 'lab-blizzard' && snap0.event.name === 'Nevasca no Laboratório' &&
        Array.isArray(snap0.event.events) && snap0.event.events.length === 1 && snap0.event.events[0].kind === 'lab-blizzard' &&
        snap0.event.done === false && snap0.event.gust === null && snap0.event.thief === null &&
        Array.isArray(snap0.event.thieves) && snap0.event.thieves.length === 0 && snap0.event.strikes.placed === 0 && snap0.event.strikes.total === 0 &&
        lab0 && lab0.phase === 'idle' && lab0.darkness === 0 && lab0.doorOpen === 1 && lab0.blizzard === 0 && lab0.arriving === 0 &&
        lab0.visibilityTiles === 2 && lab0.hard === false && lab0.eventIndex === 0 && lab0.eventCount === 1 &&
        lab0.arriveIn === 43000 && lab0.startsIn === 45000 && lab0.darkIn === 46600 && lab0.restoreIn === 58400 &&
        lab0.endIn === 60000 && lab0.plan.hard === false && lab0.plan.events.length === 1 &&
        lab0.plan.arriveAt === 43000 && lab0.plan.startAt === 45000 && lab0.plan.endAt === 60000,
      'snapshot inicial: event.lab { phase idle, darkness 0, doorOpen 1, blizzard 0, arriving 0, visibilityTiles 2, hard false, eventIndex 0, eventCount 1, arriveIn 43000, startsIn 45000, darkIn 46600, restoreIn 58400, endIn 60000, plan { hard false, events[1] } }'
    );
    const fxKinds = () => room.fx.filter((f) => /^lab/.test(f.k)).map((f) => f.k).join(',');
    const labAt = (t) => S.snapshot(room, NOW0 + t).event.lab;
    S.updateArenaEvents(room, NOW0 + 42999);
    assert(fxKinds() === '' && ev.idx === 0 && labAt(42999).phase === 'idle' && labAt(42999).arriveIn === 1 && labAt(42999).arriving === 0,
      '1 ms antes da chegada (42,999 s) nada aconteceu: sem fx, idx 0, fase idle, arriveIn 1, arriving 0');
    S.updateArenaEvents(room, NOW0 + 43000);
    assert(fxKinds() === 'labArrive' && ev.idx === 1 && labAt(43000).phase === 'incoming' && labAt(43000).arriving === 0 &&
      labAt(43000).startsIn === 2000 && labAt(43000).arriveIn === 0,
      'em 43 s (2 s antes do evento): fx labArrive emitido e fase incoming (aviso, animação e som de chegada; ainda sem porta fechando)');
    S.updateArenaEvents(room, NOW0 + 44000);
    const labInMid = labAt(44000);
    assert(
      fxKinds() === 'labArrive' && ev.idx === 1 && labInMid.phase === 'incoming' && labInMid.arriving === 0.5 &&
        labInMid.blizzard === 0.275 && labInMid.darkness === 0 && labInMid.doorOpen === 1 && labInMid.startsIn === 1000,
      'meio da chegada (44 s): incoming com arriving 0,5, nevasca 0,275 (sobe para 0,55 até o início), porta aberta e luz total'
    );
    S.updateArenaEvents(room, NOW0 + 45000);
    assert(fxKinds() === 'labArrive,labStart' && ev.idx === 2 && labAt(45000).phase === 'closing' &&
      labAt(45000).blizzard === 0.55 && labAt(45000).arriving === 0 && labAt(45000).startsIn === 0,
      'em 45 s (metade exata dos 90 s): fx labStart emitido, fase closing, nevasca já em 0,55 emendando a chegada no loop');
    S.updateArenaEvents(room, NOW0 + 45800);
    const labMid = labAt(45800);
    assert(
      fxKinds() === 'labArrive,labStart' && ev.idx === 2 &&
        labMid.phase === 'closing' && labMid.darkness === 0.5 && labMid.doorOpen === 0.5 && labMid.blizzard === 1 &&
        labMid.startsIn === 0 && labMid.darkIn === 800 && labMid.restoreIn === 12600 && labMid.endIn === 14200,
      'metade do fechamento (45,8 s): escuridão 0,5, porta 0,5, nevasca 1, darkIn 800, restoreIn 12600, endIn 14200'
    );
    S.updateArenaEvents(room, NOW0 + 46599);
    assert(fxKinds() === 'labArrive,labStart' && ev.idx === 2 && labAt(46599).phase === 'closing', '1 ms antes do apagão (46,599 s) a porta ainda está fechando');
    S.updateArenaEvents(room, NOW0 + 46600);
    const snapDark = S.snapshot(room, NOW0 + 46600);
    assert(
      fxKinds() === 'labArrive,labStart,labPowerDown' && ev.idx === 3 &&
        snapDark.event.lab.phase === 'blackout' && snapDark.event.lab.darkness === 1 && snapDark.event.lab.doorOpen === 0 &&
        snapDark.event.lab.blizzard === 1 && snapDark.event.lab.arriving === 0 && snapDark.event.lab.visibilityTiles === 2 &&
        snapDark.event.lab.restoreIn === 11800 && snapDark.event.lab.endIn === 13400 && snapDark.event.lab.darkIn === 0,
      'em 46,6 s: fx labPowerDown emitido; escuridão total (1), porta fechada (0), nevasca 1, visão 2 casas, restoreIn 11800, endIn 13400'
    );
    S.updateArenaEvents(room, NOW0 + 56600);
    const darkMid = labAt(56600);
    assert(
      fxKinds() === 'labArrive,labStart,labPowerDown' && darkMid.phase === 'blackout' && darkMid.darkness === 1 &&
        darkMid.restoreIn === 1800 && darkMid.endIn === 3400 && h1.alive && h2.alive,
      '10 s depois do apagão (56,6 s): continua blackout total, restoreIn 1800, endIn 3400, jogadores no miolo seguem vivos'
    );
    S.updateArenaEvents(room, NOW0 + 58400);
    assert(fxKinds() === 'labArrive,labStart,labPowerDown,labPowerRestore' && ev.idx === 4 &&
      labAt(58400).phase === 'restoring' && labAt(58400).restoreIn === 0 && labAt(58400).endIn === 1600,
      'em 58,4 s: fx labPowerRestore emitido e fase restoring (energia voltando, porta reabrindo)');
    S.updateArenaEvents(room, NOW0 + 59200);
    const restMid = labAt(59200);
    assert(
      restMid.phase === 'restoring' && restMid.darkness === 0.5 && restMid.doorOpen === 0.5 && restMid.blizzard === 0.5 &&
        restMid.restoreIn === 0 && restMid.endIn === 800,
      'metade da volta (59,2 s): escuridão 0,5, porta 0,5, nevasca 0,5, restoreIn 0, endIn 800'
    );
    S.updateArenaEvents(room, NOW0 + 59999);
    assert(fxKinds() === 'labArrive,labStart,labPowerDown,labPowerRestore' && ev.idx === 4, '1 ms antes do fim (59,999 s) o fx labEnd ainda não saiu');
    S.updateArenaEvents(room, NOW0 + 60000);
    const snapDone = S.snapshot(room, NOW0 + 60000);
    assert(
      fxKinds() === 'labArrive,labStart,labPowerDown,labPowerRestore,labEnd' && ev.idx === 5 &&
        snapDone.event.lab.phase === 'done' && snapDone.event.lab.darkness === 0 && snapDone.event.lab.doorOpen === 1 &&
        snapDone.event.lab.blizzard === 0 && snapDone.event.lab.arriveIn === 0 && snapDone.event.lab.startsIn === 0 &&
        snapDone.event.lab.restoreIn === 0 && snapDone.event.lab.endIn === 0 && snapDone.event.lab.eventIndex === 1 &&
        snapDone.event.done === true && h1.alive && h2.alive &&
        plan.startAt === 45000 && plan.endAt === 60000 && plan.endAt - plan.startAt === 15000,
      'em 60 s (exatos T/2 + 15 s): fx labEnd emitido; fase done (luz 1, porta 1, nevasca 0); o 4º anel também fechou (done true) e os jogadores no miolo seguem vivos');
    S.updateArenaEvents(room, NOW0 + 62000);
    assert(
      fxKinds() === 'labArrive,labStart,labPowerDown,labPowerRestore,labEnd' && ev.idx === 5 &&
        labAt(62000).phase === 'done' && labAt(62000).eventIndex === 1,
      'depois do fim (62 s) o evento não reemite fx e permanece done'
    );

    // C) Tick atrasado (rodada de 2:00): emite os 5 fx em ordem de uma vez.
    const roomB = S.createRoom('B25B', { visibility: 'private', allowSpectators: false, mapId: 'laboratorio-abandonado', timeLimitSec: 120 });
    work.push(roomB.code);
    const b1 = S.addHuman(roomB, 'b1', 'b1', null, 'robo');
    S.startMatch(roomB, NOW0);
    roomB.map = openMap(); roomB.bombs = []; roomB.flames = []; roomB.powerups = []; roomB.fx = [];
    place(b1, 7, 6);
    S.updateArenaEvents(roomB, NOW0 + p120.endAt + 500);
    assert(
      JSON.stringify(roomB.events.plan) === JSON.stringify(p120) &&
        roomB.fx.filter((f) => /^lab/.test(f.k)).map((f) => f.k).join(',') === 'labArrive,labStart,labPowerDown,labPowerRestore,labEnd' &&
        roomB.events.idx === 5 && S.snapshot(roomB, NOW0 + p120.endAt + 500).event.lab.phase === 'done',
      'tick atrasado depois de 2:00: um único update emite labArrive, labStart, labPowerDown, labPowerRestore e labEnd em ordem e encerra em done (evento fixo 60–75 s)'
    );

    // D) Modo difícil in-process: plano aleatório 10–20 s, frequente, com
    //    eventos múltiplos, fx por nevasca e snapshot hard/eventIndex.
    const roomH = S.createRoom('B25H', { visibility: 'private', allowSpectators: false, mapId: 'laboratorio-abandonado', timeLimitSec: 90, difficulty: 'hard' });
    work.push(roomH.code);
    const hh1 = S.addHuman(roomH, 'hh1', 'hh1', null, 'robo');
    const hh2 = S.addHuman(roomH, 'hh2', 'hh2', null, 'maga');
    S.startMatch(roomH, NOW0);
    roomH.map = openMap(); roomH.bombs = []; roomH.flames = []; roomH.powerups = []; roomH.fx = [];
    place(hh1, 6, 6); place(hh2, 8, 6);
    const evH = roomH.events;
    const hEvents = evH.plan && Array.isArray(evH.plan.events) ? evH.plan.events : [];
    const nH = hEvents.length;
    assert(
      roomH.settings.difficulty === 'hard' && evH.kind === 'lab-blizzard' && evH.hard === true &&
        evH.plan && evH.plan.hard === true && nH >= 3 && nH <= 5 &&
        hEvents[0].startAt >= 10500 && hEvents[0].startAt <= 13000 &&
        hEvents.every((e) => {
          const dur = e.endAt - e.startAt;
          return dur >= 10000 && dur <= 20000 && e.arriveAt === e.startAt - 2000 && e.doorMs === 1600 && e.restoreMs === 1600;
        }) &&
        hEvents.slice(1).every((e, i) => {
          const g = e.arriveAt - hEvents[i].endAt;
          return g >= 2500 && g <= 5000;
        }) && hEvents[nH - 1].endAt <= 90000 - 4000,
      'sala difícil (90 s): evento lab-blizzard com plano hard aleatório — 3–5 nevascas de 10–20 s, primeira entre 10,5 e 13 s, intervalos de 2,5–5 s, fim ≤ T−4 s'
    );
    const snapH0 = S.snapshot(roomH, NOW0).event.lab;
    assert(
      snapH0.phase === 'idle' && snapH0.hard === true && snapH0.eventIndex === 0 && snapH0.eventCount === nH &&
        snapH0.arriveIn === hEvents[0].arriveAt && snapH0.startsIn === hEvents[0].startAt &&
        snapH0.plan.hard === true && snapH0.plan.events.length === nH && snapH0.plan.events[0].startAt === hEvents[0].startAt,
      'snapshot difícil inicial: event.lab hard true, eventIndex 0, eventCount = nº de nevascas, arriveIn/startsIn da primeira, plan com events[] serializado'
    );
    const fxH = () => roomH.fx.filter((f) => /^lab/.test(f.k)).map((f) => f.k).join(',');
    const hLabAt = (t) => S.snapshot(roomH, NOW0 + t).event.lab;
    const e0 = hEvents[0];
    S.updateArenaEvents(roomH, NOW0 + e0.arriveAt);
    assert(fxH() === 'labArrive' && evH.idx === 1 && hLabAt(e0.arriveAt).phase === 'incoming' && hLabAt(e0.arriveAt).eventIndex === 0,
      'difícil: em arriveAt da 1ª nevasca sai labArrive e a fase vira incoming (eventIndex 0)');
    S.updateArenaEvents(roomH, NOW0 + e0.startAt);
    assert(fxH() === 'labArrive,labStart' && evH.idx === 2 && hLabAt(e0.startAt).phase === 'closing' && hLabAt(e0.startAt).eventIndex === 0,
      'difícil: em startAt da 1ª nevasca sai labStart (closing, eventIndex 0)');
    S.updateArenaEvents(roomH, NOW0 + e0.darkAt);
    const hDark = hLabAt(e0.darkAt);
    assert(
      fxH() === 'labArrive,labStart,labPowerDown' && evH.idx === 3 &&
        hDark.phase === 'blackout' && hDark.darkness === 1 && hDark.doorOpen === 0 && hDark.eventIndex === 0 && hDark.eventCount === nH &&
        hDark.restoreIn === e0.restoreAt - e0.darkAt && hDark.endIn === e0.endAt - e0.darkAt,
      'difícil: em darkAt da 1ª nevasca sai labPowerDown (blackout total, eventIndex 0, restoreIn/endIn da 1ª nevasca)'
    );
    const e1 = hEvents[1];
    const tIn1 = e1.startAt - 1000;
    S.updateArenaEvents(roomH, NOW0 + tIn1);
    const hIn1 = hLabAt(tIn1);
    assert(
      fxH() === 'labArrive,labStart,labPowerDown,labPowerRestore,labEnd,labArrive' && evH.idx === 6 &&
        hIn1.phase === 'incoming' && hIn1.eventIndex === 1 && hIn1.arriving === 0.5 && hIn1.blizzard === 0.275 &&
        hIn1.startsIn === 1000 && hIn1.darkIn === e1.darkAt - tIn1 && hIn1.restoreIn === e1.restoreAt - tIn1 &&
        hIn1.endIn === e1.endAt - tIn1 && hh1.alive && hh2.alive,
      'difícil: pulo até 1 s antes da 2ª nevasca emite os fx restantes da 1ª (labPowerRestore, labEnd) + labArrive da 2ª; snapshot incoming com eventIndex 1, arriving 0,5, startsIn 1000 e contagens da 2ª nevasca'
    );
    const lastH = hEvents[nH - 1];
    S.updateArenaEvents(roomH, NOW0 + lastH.endAt + 1000);
    const hAllFx = Array.from({ length: nH }, () => 'labArrive,labStart,labPowerDown,labPowerRestore,labEnd').join(',');
    const hDone = hLabAt(lastH.endAt + 1000);
    assert(
      fxH() === hAllFx && evH.idx === 5 * nH && hDone.phase === 'done' && hDone.eventIndex === nH && hDone.eventCount === nH &&
        hDone.darkness === 0 && hDone.doorOpen === 1 && hDone.blizzard === 0 && hDone.endIn === 0,
      'difícil: até 1 s depois da última nevasca saem todos os 5×N fx em ordem (labArrive…labEnd por nevasca) e o evento termina em done (eventIndex = eventCount = N)'
    );

    // E) Bots enxergam o MESMO campo de visão de 2 casas dos jogadores durante
    //    a escuridão da nevasca (desvio: chamas/bombas/inimigos/itens além de
    //    2 casas Euclidianas não entram nas decisões).
    const roomC = S.createRoom('B25C', { visibility: 'private', allowSpectators: false, mapId: 'laboratorio-abandonado', timeLimitSec: 90 });
    work.push(roomC.code);
    const c1 = S.addHuman(roomC, 'c1', 'c1', null, 'maga');
    const c2 = S.addHuman(roomC, 'c2', 'c2', null, 'neve');
    S.startMatch(roomC, NOW0);
    roomC.map = openMap(); roomC.bombs = []; roomC.flames = []; roomC.powerups = []; roomC.fx = [];
    place(c1, 7, 6); place(c2, 11, 6);
    const tDark = NOW0 + p90.darkAt + 1000;
    const tAfter = NOW0 + p90.endAt + 1000;
    assert(
      DANGER.botBlindRadius(roomC, c1, NOW0) === 0 && DANGER.botBlindRadius(roomC, c1, tDark) === 2 &&
        DANGER.botBlindRadius(roomC, c1, tAfter) === 0 && DANGER.botBlindRadius(roomC, null, tDark) === 0 &&
        DANGER.botBlindRadius({ events: null }, c1, tDark) === 0 &&
        DANGER.botSeesCell(c1, 9, 6, 2) === true && DANGER.botSeesCell(c1, 5, 6, 2) === true &&
        DANGER.botSeesCell(c1, 9, 7, 2) === false && DANGER.botSeesCell(c1, 9, 8, 2) === false &&
        DANGER.botSeesCell(c1, 5, 4, 2) === false && DANGER.botSeesCell(c1, 8, 7, 2) === true &&
        DANGER.botSeesCell(c1, 12, 8, 0) === true,
      'botBlindRadius: 0 fora do evento e depois, 2 (LAB_VISIBILITY_TILES) durante a escuridão; botSeesCell: raio circular Euclidiano de 2 casas (aceita (2,0) e (1,1), rejeita (2,1) e (2,2); blind 0 = vê tudo)'
    );
    assert(
      DANGER.botNearestEnemy(roomC, c1, NOW0) === c2 && DANGER.botNearestEnemy(roomC, c1, tDark) === null &&
        DANGER.botNearestEnemy(roomC, c1, tAfter) === c2,
      'botNearestEnemy: durante a escuridão ignora inimigo a 4 casas (retorna null); antes e depois o enxerga'
    );
    place(c2, 9, 6);
    const nearSeen = DANGER.botNearestEnemy(roomC, c1, tDark) === c2;
    place(c2, 9, 8);
    const diagSeen = DANGER.botNearestEnemy(roomC, c1, tDark) === null;
    place(c2, 11, 6);
    assert(nearSeen && diagSeen,
      'botNearestEnemy na escuridão: enxerga inimigo a 2 casas na linha (9,6), mas não o da diagonal 2×2 (9,8) — mesmo alcance do buraco de visão dos jogadores');
    const tBomb = NOW0 + 49555;
    roomC.bombs = [{ id: 501, x: 8, y: 6, explodeAt: NOW0 + 49555, range: 1, kind: 'normal', ownerId: 'c2' }];
    const dBomb = DANGER.dangerMap(roomC, null, tDark, c1, null);
    const dVis = DANGER.dangerMap(roomC, null, NOW0, c1, null);
    assert(
      dBomb[6][8] === tBomb && dBomb[6][7] === tBomb && dVis[6][8] === tBomb,
      'dangerMap: bomba visível a 1 casa (8,6) continua marcando perigo durante a escuridão (cela e explosão em 1 casa)'
    );
    roomC.bombs = [{ id: 502, x: 9, y: 7, explodeAt: tBomb, range: 2, kind: 'normal', ownerId: 'c2' }];
    const dBombFar = DANGER.dangerMap(roomC, null, tDark, c1, null);
    const dVisFar = DANGER.dangerMap(roomC, null, NOW0, c1, null);
    assert(
      dVisFar[7][9] === tBomb && dBombFar[7][9] === Infinity,
      'dangerMap: bomba escondida a √5 casas (9,7) marca perigo antes da escuridão, mas é ignorada totalmente durante ela'
    );
    roomC.bombs = [];
    const exB = { id: 503, x: 9, y: 7, explodeAt: NOW0 + 49888, range: 1, kind: 'normal' };
    assert(DANGER.dangerMap(roomC, exB, tDark, c1, null)[7][9] === NOW0 + 49888,
      'dangerMap: a bomba fantasma do próprio bot (extraBomb) é sempre considerada, mesmo além de 2 casas');
    roomC.flames = [{ x: 9, y: 7, until: tDark + 400, kind: 'normal' }, { x: 9, y: 6, until: tDark + 300, kind: 'normal' }];
    const dFlame = DANGER.dangerMap(roomC, null, tDark, c1, null);
    assert(dFlame[7][9] !== tDark && dFlame[6][9] === tDark,
      'dangerMap: chama ativa escondida (9,7) é ignorada na escuridão; chama visível (9,6) bloqueia a casa agora');
    roomC.flames = [];
    roomC.powerups = [{ x: 9, y: 7, type: 'bomb' }];
    const dangerPu = DANGER.dangerMap(roomC, null, tDark, c1, null);
    const puBefore = DANGER.botNearestPowerupCell(roomC, c1, dangerPu, NOW0);
    const puHide = DANGER.botNearestPowerupCell(roomC, c1, dangerPu, tDark);
    roomC.powerups = [{ x: 9, y: 6, type: 'bomb' }];
    const puShow = DANGER.botNearestPowerupCell(roomC, c1, dangerPu, tDark);
    assert(
      puBefore && puBefore.x === 9 && puBefore.y === 7 && puHide === null && puShow && puShow.x === 9 && puShow.y === 6,
      'botNearestPowerupCell: power-up escondido (9,7) é buscado fora da escuridão, ignorado durante ela; o visível (9,6) é enxergado'
    );
    place(c2, 11, 6);
    roomC.powerups = [{ x: 11, y: 6, type: 'bomb' }];
    const nukeVis = botNukeEval(roomC, c1, NOW0, 11.5 * T, 6.5 * T, 2);
    const nukeBlind = botNukeEval(roomC, c1, tDark, 11.5 * T, 6.5 * T, 2);
    place(c2, 9, 6);
    const nukeNear = botNukeEval(roomC, c1, tDark, 9.5 * T, 6.5 * T, 2);
    roomC.powerups = [];
    place(c2, 11, 6);
    assert(
      nukeVis.enemies >= 1 && nukeVis.lost >= 1 && nukeBlind.enemies === 0 && nukeBlind.lost === 0 && nukeNear.enemies >= 1,
      'botNukeEval: na escuridão não mira inimigo/power-up escondido distante (enemies 0 / lost 0), mas continua mirando o inimigo visível a 2 casas'
    );
    assert(
      /function botBlindRadius\(room, p, now\)/.test(dangerSrc) &&
        /return st && st\.darkness >= 0\.5 \? RULES\.LAB_VISIBILITY_TILES : 0;/.test(dangerSrc) &&
        /function botSeesCell\(p, x, y, blind\)/.test(dangerSrc) &&
        /const blind = p \? botBlindRadius\(room, p, now\) : 0;/.test(dangerSrc) &&
        /b !== extraBomb && !botSeesCell\(p, b\.x, b\.y, blind\)/.test(dangerSrc) &&
        /const blind = botBlindRadius\(room, p, now\);/.test(dangerSrc) &&
        /if \(blind > 0 && !botSeesCell\(p, q\.cx, q\.cy, blind\)\) continue;/.test(dangerSrc) &&
        /if \(blind > 0 && !botSeesCell\(p, u\.x, u\.y, blind\)\) continue;/.test(dangerSrc) &&
        /function botNearestEnemy\(room, p, now\)/.test(dangerSrc) &&
        /botNearestEnemy\(room, p, now\)/.test(thinkSrc) &&
        /botBlindRadius/.test(nukeSrc) && /botSeesCell/.test(nukeSrc) && /botFaceDir\(room, p, now\)/.test(nukeSrc) &&
        /botBlindRadius/.test(neveSrc) && /botSeesCell/.test(neveSrc) && /botBlindRadius/.test(magaSrc) && /botSeesCell/.test(magaSrc),
      'fontes dos bots: helper botBlindRadius/botSeesCell em danger.js e filtros aplicados em dangerMap (bombas/chamas, exceto extraBomb), botNavigatePath/botWantsBomb/botNearestPowerupCell/botNearestEnemy (+ think.js), nuke.js (botNukeEval/botChooseNuke/botFaceDir), neve.js e strategies/maga.js'
    );

    // Mapas sem o evento: event.lab fica null.
    const roomV = S.createRoom('B25V', { visibility: 'private', allowSpectators: false, mapId: 'arena-voltaica', timeLimitSec: 90 });
    work.push(roomV.code);
    S.addHuman(roomV, 'v1', 'v1', null, 'maga');
    S.startMatch(roomV, NOW0);
    const snapV = S.snapshot(roomV, NOW0);
    assert(
      snapV.event.lab === null && INFO.arenaEventInfo(roomV, NOW0).lab === null &&
        INFO.labSnapshot(roomV.events, NOW0) === null && INFO.labSnapshot(null, NOW0) === null &&
        INFO.labSnapshot({ kind: 'lab-blizzard' }, NOW0) === null,
      'mapas sem lab-blizzard (Arena Voltaica) expõem event.lab null; labSnapshot devolve null sem evento/plano'
    );

    // F) Contrato do mapa: fx.lab (porta, feixes, salas, poça), paleta, arte e trilha.
    const geoOk = (g, w, h) => g && Array.isArray(g.art) && g.art[0] === w && g.art[1] === h &&
      g.door && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(g.door[k])) && g.door.w > 0 && g.door.h > 0 &&
      Array.isArray(g.shafts) && g.shafts.length >= 2 && g.shafts.every((s) => Array.isArray(s.pts) && s.pts.length >= 4 &&
        s.pts.every((pt) => Array.isArray(pt) && pt.length === 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) && s.alpha > 0 && s.alpha <= 1) &&
      Array.isArray(g.rooms) && g.rooms.length === 3 && g.rooms.every((r) => Array.isArray(r.rect) && r.rect.length === 4 &&
        r.rect.every(Number.isFinite) && r.rect[2] > 0 && r.rect[3] > 0 &&
        Array.isArray(r.color) && r.color.length === 3 && r.color.every((c) => c >= 0 && c <= 255) && r.alpha > 0 && r.flicker >= 0) &&
      g.pool && ['x', 'y', 'rx', 'ry'].every((k) => Number.isFinite(g.pool[k])) && g.pool.rx > 0 && g.pool.ry > 0;
    const labDir = path.join(__dirname, '..', 'public', 'assets', 'maps', 'laboratorio-abandonado');
    const jpgOk = (rel) => {
      const b = fs.readFileSync(path.join(labDir, rel));
      return b.length > 10000 && b[0] === 0xff && b[1] === 0xd8;
    };
    const labMusic = fs.readFileSync(path.join(__dirname, '..', 'public', lab.music.file));
    assert(
      lab.fx && lab.fx.ambient === 'lab' && !lab.fx.gem && !lab.fx.meadow && !lab.fx.windmill && !lab.fx.sun && !lab.fx.sprites &&
        Array.isArray(lab.fx.lab.board) && lab.fx.lab.board[0] === 720 && lab.fx.lab.board[1] === 624 && lab.fx.lab.frame === 12 &&
        geoOk(lab.fx.lab.wide, 2048, 864) && geoOk(lab.fx.lab.portrait, 1080, 1920) &&
        ['cryo', 'corridor', 'robot'].every((id, i) => lab.fx.lab.wide.rooms[i].id === id && lab.fx.lab.portrait.rooms[i].id === id) &&
        lab.fx.lab.wide.door.x === 954 && lab.fx.lab.wide.door.y === 312 &&
        lab.fx.lab.wide.rooms.every((r) => r.rect[0] >= 720 + lab.fx.lab.frame) &&
        lab.fx.lab.wide.rooms[0].rect[1] + lab.fx.lab.wide.rooms[0].rect[3] <= lab.fx.lab.wide.rooms[1].rect[1] &&
        lab.fx.lab.wide.rooms[1].rect[1] + lab.fx.lab.wide.rooms[1].rect[3] <= lab.fx.lab.wide.rooms[2].rect[1] &&
        lab.fx.lab.portrait.door.x === 600 && lab.fx.lab.portrait.door.y === 688 &&
        lab.fx.lab.portrait.rooms[0].rect[1] + lab.fx.lab.portrait.rooms[0].rect[3] <= -12 &&
        lab.fx.lab.portrait.rooms[1].rect[1] >= 624 + lab.fx.lab.frame &&
        lab.fx.lab.portrait.rooms[2].rect[1] >= lab.fx.lab.portrait.rooms[1].rect[1] + lab.fx.lab.portrait.rooms[1].rect[3] &&
        JSON.stringify(lab.fx.lab) === JSON.stringify(labTheme.fx.lab) && labTheme.fx.ambient === 'lab' &&
        lab.arena && lab.arena.floor === '#0d2233' && lab.arena.wall && lab.arena.wall.mid === '#263a4e' && lab.arena.brick && lab.arena.brick.top === '#a9def2' &&
        lab.lobby && lab.lobby.accent === '#6fe0ff' && lab.lobby.bg === '#050d16' && lab.match && lab.match.accent === '#6fe0ff' &&
        lab.match.hudSurface === 'rgba(6, 16, 26, 0.82)' &&
        ['thumb.jpg', 'lobby-bg.jpg', 'match-ultrawide.jpg', 'match-portrait.jpg'].every(jpgOk) &&
        labMusic.length > 1000000 && labMusic.toString('latin1', 0, 4) === 'OggS',
      'contrato do Laboratório Abandonado: fx.ambient lab, fx.lab em unidades do tabuleiro 720×624 (moldura 12; salão = arena): na paisagem a ala leste (criogenia/corredor/robótica) fica à direita com porta leste em (954,312) e, no retrato, criogenia acima + corredor/robótica abaixo com porta em (600,688); ≥2 feixes, 3 salas com luz própria e poça externa; paleta azul-gelo/âmbar; 4 JPGs e a trilha OGG "Ecos da Geleira" em disco'
    );

    // G) Ganchos do cliente: MapFx adaptativo (ala cabe na tela), chegada da
    //    nevasca (animação + SFX), escuridão de 2 casas, selo, áudio e layout.
    assert(
      /function drawLabVision\(now\)/.test(gameJsText) && /const alpha = dark;/.test(gameJsText) && !/const alpha = 0\.97 \* dark;/.test(gameJsText) &&
        /drawLabVision\(now\);/.test(gameJsText) && /function labLocalState\(now\)/.test(gameJsText) &&
        /function blizzardAudioTarget\(now\)/.test(gameJsText) && /Sound\.setBlizzard\(blizzardAudioTarget\(now\)\);/.test(gameJsText) &&
        /function drawLab\(now, dt, frozen\)/.test(gameJsText) && /const hasLab = !!\(fx && fx\.lab\);/.test(gameJsText) &&
        /if \(hasLab\) drawLab\(now, dt, false\);/.test(gameJsText) && /if \(hasLab\) drawLab\(now, 0, true\);/.test(gameJsText) &&
        /const wantFront = !!\(fx && \(fx\.meadow \|\| fx\.lab\)\);/.test(gameJsText) &&
        /function labView\(lab\)/.test(gameJsText) && /const rect = arenaRectCache \|\|/.test(gameJsText) &&
        /let labGeoCache = null;/.test(gameJsText) &&
        /const ax = \(x\) => \(x <= bw \? x : bw \+ \(x - bw\) \* kx\);/.test(gameJsText) &&
        /const ay = \(y\) => \(y <= bh \? y : bh \+ \(y - bh\) \* ky\);/.test(gameJsText) &&
        /const clampPoolX = \(pool\) =>/.test(gameJsText) && /wingKx: kx, wingKy: ky,/.test(gameJsText) &&
        /c\.translate\(V\.ox, V\.oy\);/.test(gameJsText) && /c\.scale\(V\.ux, V\.uy\);/.test(gameJsText) &&
        /function drawLabFoundation\(V\)/.test(gameJsText) && /function drawLabHallFrame\(V\)/.test(gameJsText) &&
        /function drawLabCryo\(rect, t, frozen, light\)/.test(gameJsText) && /function drawLabCorridor\(rect, t, frozen, powerK\)/.test(gameJsText) &&
        /function drawLabRobot\(rect, t, frozen\)/.test(gameJsText) && /function drawLabDoor\(door, doorOpen, t, frozen\)/.test(gameJsText) &&
        /if \(V\.g\.door\) drawLabDoor\(V\.g\.door, doorOpen, t, frozen\);/.test(gameJsText) &&
        /withAirCtx\(true, rect, \(\) => drawLabShafts\(V, t, frozen, shaftK, true\)\)/.test(gameJsText) &&
        /function withLabOut\(V, fn\)/.test(gameJsText) && /withLabOut\(V, \(\) => \{/.test(gameJsText) && /c\.clip\('evenodd'\);/.test(gameJsText) &&
        /function drawLabSky\(V, t, frozen, storm\)/.test(gameJsText) && /function drawLabFog\(V, t, frozen, storm\)/.test(gameJsText) &&
        /function drawLabArrival\(V, t, frozen, arriving\)/.test(gameJsText) &&
        /function drawLabWeather\(V, t, frozen, blizzard, arriving\)/.test(gameJsText) &&
        /const arriving = Math\.max\(0, Math\.min\(1, Number\(st\.arriving\) \|\| 0\)\);/.test(gameJsText) &&
        /0\.18 \+ 0\.82 \* blizzard \+ 0\.16 \* arriving/.test(gameJsText) &&
        /rgba\(3, 7, 14, ' \+ \(0\.52 \* dark\)/.test(gameJsText) && /rgba\(2, 5, 11, ' \+ \(0\.62 \* dark\)/.test(gameJsText) &&
        /drawLabSky\(V, t, frozen, storm\);/.test(gameJsText) && /drawLabWeather\(V, t, frozen, blizzard, arriving\);/.test(gameJsText),
      'cliente (cenário/visão): MapFx do laboratório ancorado no retângulo real de #arena (labView/arenaRectCache, escala em unidades do tabuleiro 720×624), com geometria ADAPTATIVA (ala leste comprimida em kx na paisagem, ky/poça limitada no retrato via ax/ay/clampPoolX), exterior sempre animado com frente de chegada (drawLabArrival) e nevasca recortada FORA do laboratório (withLabOut/evenodd); overlay drawLabVision com alfa = escuridão cheia, alimentado por labLocalState'
    );
    assert(
      /musicLab:\s*'assets\/audio\/bombarena_laboratorio_abandonado\.ogg'/.test(gameJsText) && /musicLab:\s*0\.25/.test(gameJsText) &&
        /MUSIC_TRACK_KEYS = new Set\(\['music', 'musicMeadow', 'musicVoltaic', 'musicLab'\]\)/.test(gameJsText) &&
        /blizzard:\s*'assets\/audio\/nevasca_loop\.ogg'/.test(gameJsText) && /blizzard:\s*0\.56/.test(gameJsText) &&
        /labArrive:\s*'assets\/audio\/nevasca_chegando\.ogg'/.test(gameJsText) && /labArrive: 0\.85, labDoor: 0\.9, labPowerDown: 0\.8, labPowerRestore: 0\.7,/.test(gameJsText) &&
        /labDoor:\s*'assets\/audio\/porta_lab_fechar\.ogg'/.test(gameJsText) && /laboratorio_energia_cair\.ogg/.test(gameJsText) &&
        /laboratorio_energia_voltar\.ogg/.test(gameJsText) && /selMapLab:\s*'assets\/audio\/sel_mapa_laboratorio\.ogg'/.test(gameJsText) &&
        /blizzardGain\(level\)\s*\{/.test(gameJsText) && /setBlizzard\(level\)\s*\{/.test(gameJsText) && /stopBlizzard\(fade\)\s*\{/.test(gameJsText) &&
        /if \(name === 'blizzard' && this\.blizzardWanted && !this\.blizzardNode\) this\.setBlizzard\(this\.blizzardLevel\);/.test(gameJsText) &&
        /labArrive\(\) \{ this\.play\('labArrive'\); \}/.test(gameJsText) &&
        /labDoor\(\) \{ this\.play\('labDoor'\); \}/.test(gameJsText) && /labPowerDown\(\) \{ this\.play\('labPowerDown'\); \}/.test(gameJsText) &&
        /labPowerRestore\(\) \{ this\.play\('labPowerRestore'\); \}/.test(gameJsText) &&
        /f\.k === 'labArrive'[\s\S]{0,320}?Sound\.labArrive\(\)/.test(gameJsText) &&
        /f\.k === 'labStart'[\s\S]{0,260}?Sound\.labDoor\(\)/.test(gameJsText) &&
        /f\.k === 'labPowerDown'[\s\S]{0,160}?Sound\.labPowerDown\(\)/.test(gameJsText) &&
        /f\.k === 'labPowerRestore'[\s\S]{0,120}?Sound\.labPowerRestore\(\)/.test(gameJsText) &&
        /f\.k === 'labEnd'/.test(gameJsText) && /SOUND_ASSET_VERSION = '9'/.test(gameJsText) &&
        /labPhase !== 'done' && labPhase !== 'idle' && labPhase !== 'incoming'/.test(gameJsText) && !/Nevasca em/.test(gameJsText) && !/Nevasca chegando/.test(gameJsText) &&
        /Nevasca! Porta fechando/.test(gameJsText) &&
        /Escuridão · luz em \$\{sec\(rem\(st\.restoreAt\)\)\}s/.test(gameJsText) && /Luz voltando/.test(gameJsText),
      'cliente (som/HUD): trilha musicLab (0,25), loop de nevasca (blizzard 0,56; setBlizzard/stopBlizzard/blizzardGain), SFX novos labArrive (nevasca_chegando, ganho 0,85) e labDoor/labPowerDown/labPowerRestore nos fx labArrive/labStart/labPowerDown/labPowerRestore, assets ?v=9, e selo de nevasca sem contagem regressiva para a próxima nevasca nem aviso em texto na chegada (só animação + som; fases do selo começam em "Nevasca! Porta fechando…" e contagem só para a luz voltar)'
    );
    assert(
      /getAttribute\('data-ambient'\) === 'lab'/.test(gameJsText) && /--lab-arena-w/.test(gameJsText) &&
        /used \+= dock\.offsetHeight \+ 8;/.test(gameJsText) &&
        /html\[data-ambient="lab"\] body:not\(\.touch\) #screen-game \{ max-width: 1720px; \}/.test(styleCss) &&
        /html\[data-ambient="lab"\] body:not\(\.touch\) \.game-main \{/.test(styleCss) &&
        /flex-direction: column;[\s\S]{0,120}?align-items: flex-start;/.test(styleCss.slice(styleCss.indexOf('html[data-ambient="lab"] body:not(.touch) .game-main'))) &&
        /html\[data-ambient="lab"\] body:not\(\.touch\) \.bomb-dock \{[\s\S]{0,220}?flex-direction: row;/.test(styleCss) &&
        /width: var\(--lab-arena-w, auto\);/.test(styleCss),
      'layout desktop do Laboratório: #screen-game alarga (1720 px), .game-main vira coluna (arena à esquerda com a ala leste ao lado) e o dock de habilidade/bomba vira faixa horizontal abaixo da arena (largura --lab-arena-w,--lab-arena-w entra no --arena-chrome do fitArena) — botões fora da entrada/ala leste'
    );
    const audioDir = path.join(__dirname, '..', 'public', 'assets', 'audio');
    const oggInfo = (f) => {
      const b = fs.readFileSync(path.join(audioDir, f));
      return { size: b.length, ogg: b.toString('latin1', 0, 4) === 'OggS' };
    };
    const oggLoop = oggInfo('nevasca_loop.ogg');
    const oggDoor = oggInfo('porta_lab_fechar.ogg');
    const oggArr = oggInfo('nevasca_chegando.ogg');
    assert(
      oggLoop.ogg && oggLoop.size > 150000 && oggDoor.ogg && oggDoor.size > 25000 && oggArr.ogg && oggArr.size > 33000,
      'áudio refeito em disco: nevasca_loop.ogg (leito polar v2, ~174 KB), porta_lab_fechar.ogg (porta pneumática de duas folhas v2, ~31 KB) e nevasca_chegando.ogg (frente de vento, ~40 KB) — todos OGG Vorbis válidos'
    );
  } finally {
    for (const code of work) S.rooms.delete(code);
  }
}

async function main() {
  const serverPath = path.join(__dirname, '..', 'server.js');
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), ARENA_BOT_PRECISION: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  let exited = false;
  child.on('exit', () => (exited = true));

  try {
    await waitHealth();
    const html = await fetch(BASE + '/');
    assert(html.ok, 'GET / responde 200');
    const htmlText = await html.text();
    assert(/rel="manifest" href="manifest\.webmanifest"/.test(htmlText), 'HTML aponta para o manifest (tela cheia ao adicionar à tela de início)');
    assert(/property="og:image" content="https:\/\/bombarenna\.onrender\.com\/og\/bombarena-og\.jpg\?v=2"/.test(htmlText), 'HTML traz og:image com URL absoluta da capa (com cache-busting ?v=2)');
    assert(/name="twitter:card" content="summary_large_image"/.test(htmlText) && /name="twitter:image" content="https:\/\/bombarenna\.onrender\.com\/og\/bombarena-og\.jpg\?v=2"/.test(htmlText), 'HTML traz Twitter Card summary_large_image');
    assert(/interactive-widget=resizes-content/.test(htmlText), 'viewport pede para o teclado redimensionar o conteúdo no celular');
    assert(/style\.css\?v=91/.test(htmlText) && /game\.js\?v=79/.test(htmlText), 'assets do HTML usam cache-busting (style.css ?v=91, game.js ?v=79)');
    assert(/id="versionTag"[^>]*>v1\.9\.1<\/span>/.test(htmlText), 'fallback da versão no HTML é v1.9.1');
    assert(/id="botModal"/.test(htmlText) && /data-bot-level="easy"/.test(htmlText) && /data-bot-level="medium"/.test(htmlText) && /data-bot-level="hard"/.test(htmlText), 'HTML tem o seletor de bot com as 3 dificuldades');
    assert(!/id="btnAddBot"/.test(htmlText), 'botão “Adicionar bot” removido do HTML (vaga livre abre o seletor)');
    assert(
      /id="charPicker"/.test(htmlText) && /id="swapNotice"/.test(htmlText) && /id="btnSwapAccept"/.test(htmlText) && /id="btnSwapDecline"/.test(htmlText) &&
        /class="swap-notice hidden" id="swapNotice"[^>]*role="dialog"[^>]*aria-modal="false"/.test(htmlText) && !/id="swapModal"/.test(htmlText),
      'HTML tem seletor de personagem e notificação (sem modal) de troca de vaga'
    );
    assert(/id="abilityBtn"/.test(htmlText) && /id="touchAbility"/.test(htmlText) && /id="abilityIcon"/.test(htmlText), 'HTML tem botão de habilidade no desktop e no toque');
    assert(/id="leaveModal"/.test(htmlText) && /id="btnLeaveConfirm"/.test(htmlText), 'HTML tem o modal de confirmação de saída');
    assert(/bots\/icons\/robo-facil\.svg/.test(htmlText) && /bots\/icons\/robo-medio\.svg/.test(htmlText) && /bots\/icons\/robo-dificil\.svg/.test(htmlText), 'seletor de bot usa os ícones personalizados de cada nível');
    // Ajuda (wiki): guia rápido em estrutura de wiki com o tema visual do jogo
    // (variáveis --th-*, Baloo 2 + Nunito e abas com ícones), índice lateral,
    // 5 páginas com mídia em lazy-load, seletores de personagem/arena e
    // pesquisa. O histórico de novidades fica no modal próprio (#updatesModal).
    const helpHtml = htmlText.slice(htmlText.indexOf('id="helpModal"'), htmlText.indexOf('id="updatesModal"'));
    const helpCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    const helpJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'game.js'), 'utf8');
    assert(
      /id="helpModal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="helpTitle"/.test(helpHtml) &&
        /class="modal-card wiki" tabindex="-1"/.test(helpHtml) &&
        /id="helpTitle">Bombarena <span class="wiki-wordmark-em">Wiki<\/span><\/h2>/.test(helpHtml) && /id="btnHelpClose"/.test(helpHtml) &&
        /<nav class="wiki-nav" aria-label="Índice da wiki">/.test(helpHtml) &&
        (helpHtml.match(/class="wiki-nav-link[^"]*"[^>]*data-help-tab="/g) || []).length === 5 &&
        (helpHtml.match(/class="wiki-tab-ico"/g) || []).length === 5 && (helpHtml.match(/aria-current="page"/g) || []).length === 1 &&
        (helpHtml.match(/data-help-panel="/g) || []).length === 5 &&
        ['basico', 'poderes', 'personagens', 'arenas', 'salas'].every((t) => new RegExp(`class="wiki-nav-link[^"]*"[^>]*data-help-tab="${t}"`).test(helpHtml) && new RegExp(`data-help-panel="${t}"`).test(helpHtml)) &&
        ['robo', 'neve', 'maga', 'lancador', 'revenante'].every((c) => new RegExp(`data-help-tab="personagens" data-help-goto-char="${c}"`).test(helpHtml)) &&
        ['arena-voltaica', 'campos-gramados', 'laboratorio-abandonado'].every((m) => new RegExp(`data-help-tab="arenas" data-help-goto-map="${m}"`).test(helpHtml) && new RegExp(`/assets/maps/${m}/thumb\\.jpg`).test(helpHtml)) &&
        (helpHtml.match(/class="wiki-sub-ico/g) || []).length === 8 &&
        /data-help-link="personagens"/.test(helpHtml) &&
        /id="helpSearch"[^>]*type="search"/.test(helpHtml) && /id="helpSearchResults"[^>]*role="listbox"/.test(helpHtml) &&
        /\.wiki\s*\{[\s\S]{0,900}width:\s*min\(1680px, 94vw, 155vh\);/.test(helpCss) &&
        /\.wiki\s*\{[\s\S]{0,900}height:\s*min\(940px, 90vh\);/.test(helpCss) &&
        /--wk-accent:\s*var\(--th-accent\);/.test(helpCss) && /--wk-border:\s*var\(--th-border\);/.test(helpCss) &&
        /font-family:\s*var\(--font-title\);/.test(helpCss) && /font-family:\s*var\(--font-body\);/.test(helpCss) &&
        /\.wiki-nav\s*\{/.test(helpCss) && /\.wiki-content\s*\{/.test(helpCss) && /\.wikitable\s*\{/.test(helpCss) &&
        /\.wiki-thumb\s*\{/.test(helpCss) && /\.help-pin\s*\{/.test(helpCss) && /\.wiki-tab-ico\s*\{/.test(helpCss) && /\.wiki-chip-ico\s*\{/.test(helpCss) &&
        /helpModal: '#helpModal \.wiki'/.test(helpJs) &&
        !/\.news-notice\s*\{/.test(helpCss) && !/@keyframes newsNoticeIn/.test(helpCss),
      'ajuda: modal em estrutura de wiki com o tema visual do jogo (tokens --th-*, Baloo 2/Nunito, largura widescreen/ultrawide), índice lateral com 5 abas de ícone, sub-links de personagens/arenas com ícones, pesquisa e foco inicial no próprio diálogo'
    );
    {
      const helpDir = path.join(__dirname, '..', 'public', 'assets', 'help');
      const media = [
        'basico.gif', 'cadeia.gif', 'poderes.gif', 'nuke.gif',
        'char-robo.gif', 'char-neve.gif', 'char-maga.gif', 'char-lancador.gif', 'char-revenante.gif',
        'arena-voltaica.gif', 'arena-voltaica-ana.gif', 'campos-gramados-vento.gif', 'campos-gramados-borboleta.gif',
        'laboratorio-abandonado-nevasca.gif', 'lobby.png',
      ];
      const mediaOk = media.every((name) => {
        const p = path.join(helpDir, name);
        return fs.existsSync(p) && fs.statSync(p).size > 50000 && new RegExp(`data-src="/assets/help/${name.replace('.', '\\.')}(?:\\?[^"]*)?"`).test(helpHtml);
      });
      assert(
        mediaOk && !/<img[^>]+\ssrc="\/assets\/help\//.test(helpHtml),
        'ajuda: 14 GIFs de gameplay + screenshot do lobby em public/assets/help, todos carregados sob demanda (data-src)'
      );
      const gifSizes = media.filter((n) => n.endsWith('.gif')).map((n) => {
        const b = fs.readFileSync(path.join(helpDir, n));
        return { n, w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
      });
      assert(
        gifSizes.every((g) => g.w === 500 && g.h >= 250 && g.h <= 420),
        'ajuda: GIFs de gameplay têm 500 px de largura (proporção widescreen, sem molduras mobile)'
      );
    }
    assert(
      !/id="updateLog"/.test(helpHtml) && !/id="btnUpdateLogAll"/.test(helpHtml) && !/update-log/.test(helpHtml) &&
        !/id="newsNotice"/.test(htmlText) && !/Novidades a caminho!/.test(htmlText) &&
        /id="btnMenuNews"[^>]*title="Novidades e atualizações"/.test(htmlText) &&
        /id="updatesModal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="updatesTitle"/.test(htmlText),
      'ajuda sem update log; card de novidades abre o modal próprio #updatesModal (sem o aviso #newsNotice)'
    );
    assert(
      /Seja o <b>último de pé<\/b>/.test(helpHtml) && /<b>3 pontos<\/b>/.test(helpHtml) &&
        /Se o tempo acabar com 2 ou mais vivos, cada sobrevivente ganha 1 ponto/.test(helpHtml) &&
        /andar na <b>diagonal<\/b>/.test(helpHtml) && /explode após <b>~2 s<\/b>/.test(helpHtml) && /<kbd>E<\/kbd>/.test(helpHtml) &&
        /A explosão da primeira bomba detona a segunda na hora/.test(helpHtml),
      'ajuda · Primeiros passos: objetivo (último de pé, 3 pontos, empate no tempo), mover com diagonal, plantar (~2 s), habilidade e reação em cadeia'
    );
    assert(
      /<th>\+bomba<\/th><td>Uma bomba <b>extra guardada<\/b>[\s\S]{0,160}Não recarrega<\/td>/.test(helpHtml) &&
        /<th>\+alcance<\/th><td><b>\+1 casa<\/b> nas chamas\.<\/td><td><b>10 s<\/b><\/td><td>Até <b>3×<\/b>/.test(helpHtml) &&
        /<th>\+velocidade<\/th><td>Deixa você mais rápido\.<\/td><td><b>7 s<\/b><\/td><td>Até <b>3×<\/b>/.test(helpHtml),
      'ajuda · Bombas e power-ups: tabela com +bomba (extra guardada, não recarrega), +alcance (+1 casa/10 s, até 3×) e +velocidade (7 s, até 3×)'
    );
    assert(
      /Além da bomba comum, o botão de bomba pode armar uma <b>NUKE<\/b> — até <b>3 cargas<\/b>/.test(helpHtml) &&
        /<b>raio 2<\/b> \(\+0,25 por carga de \+alcance, até 2,75\)/.test(helpHtml) &&
        /segure<\/b> o botão por <b>0,45 s<\/b>/.test(helpHtml) && /toque rápido cancela e planta uma bomba comum/.test(helpHtml) &&
        /imune ao congelamento e não pode ser empurrada/.test(helpHtml) &&
        /<div class="wiki-infobox-title">NUKE<\/div>/.test(helpHtml) && /2 \(até 2,75 com \+alcance\)/.test(helpHtml),
      'ajuda · NUKE: até 3 cargas, segurar 0,45 s com prévia, raio 2 (+0,25 por +alcance até 2,75), toque rápido planta bomba comum, imune a congelamento e empurrão'
    );
    assert(
      ['Robô', 'Boneco de Neve', 'Maga', 'Lançador', 'Revenante'].every((n) => new RegExp(`>${n}<\\/button>`).test(helpHtml)) &&
        (helpHtml.match(/class="wiki-chip-ico/g) || []).length === 8 &&
        ['robo', 'neve', 'maga', 'lancador', 'revenante'].every((c) => new RegExp(`data-help-char-btn="${c}"[^>]*aria-pressed="(?:true|false)"`).test(helpHtml) && new RegExp(`data-help-char="${c}"`).test(helpHtml)) &&
        /<h2 class="wiki-h2">Resumo das habilidades<\/h2>/.test(helpHtml),
      'ajuda · Personagens: 5 abas com ícone (Robô, Boneco de Neve, Maga, Lançador e Revenante) trocam a ficha com GIF e a tabela comparativa'
    );
    assert(
      /Cria um escudo que <b>absorve 1 explosão<\/b> e se estilhaça[\s\S]{0,80}2,5 s/.test(helpHtml) &&
        /Campo de Força<\/td><td><kbd>E<\/kbd><\/td><td>5 s<\/td><td>[^<]*não segura a NUKE/.test(helpHtml) &&
        /Congela uma <b>bomba comum<\/b> por 3 s[\s\S]{0,140}<b>1 casa a cada 0,75 s<\/b>/.test(helpHtml) &&
        /5 s, contados quando a bomba explode<\/td>/.test(helpHtml) && /Não funciona na NUKE/.test(helpHtml) &&
        /Teleporta até <b>3 casas<\/b> na direção do olhar, <b>atravessando<\/b> paredes, tijolos e bombas/.test(helpHtml) &&
        /Salto Arcano<\/td><td><kbd>E<\/kbd><\/td><td>8 s<\/td>/.test(helpHtml) &&
        /Pega uma <b>bomba comum<\/b> da sua casa ou vizinha[\s\S]{0,260}até 3 casas de distância e <b>clique<\/b>[\s\S]{0,80}arremessar em arco[\s\S]{0,160}cancela e solta a bomba no chão/.test(helpHtml) &&
        /Arremesso<\/td><td><kbd>E<\/kbd><\/td><td>7 s, contados a partir do arremesso<\/td>/.test(helpHtml),
      'ajuda · habilidades: Robô (escudo de 1 explosão, 2,5 s, CD 5 s, não segura NUKE), Neve (congela 3 s, empurra 1 casa/0,75 s, CD 5 s após explodir), Maga (salto 3 casas, CD 8 s) e Lançador (pega bomba, mira, arco até 3 casas, E cancela, CD 7 s)'
    );
    assert(
      /data-help-map="arena-voltaica"[^>]*aria-pressed="true"/.test(helpHtml) && /data-help-map="campos-gramados"[^>]*aria-pressed="false"/.test(helpHtml) &&
        /data-help-map="laboratorio-abandonado"[^>]*aria-pressed="false"/.test(helpHtml) &&
        /data-help-map-view="arena-voltaica"/.test(helpHtml) && /data-help-map-view="campos-gramados"/.test(helpHtml) &&
        /data-help-map-view="laboratorio-abandonado"/.test(helpHtml) &&
        /<div class="wiki-infobox-title">Raio<\/div>/.test(helpHtml) &&
        /<div class="wiki-infobox-title">Nevasca no Laboratório<\/div>/.test(helpHtml) &&
        /<b>2 casas<\/b>/.test(helpHtml),
      'ajuda · Arenas: abas com a miniatura do mapa (Arena Voltaica, Campos Gramados e Laboratório Abandonado) trocando GIFs, texto e infobox'
    );
    assert(
      /<b>símbolo branco do raio<\/b> por <b>2 s<\/b>[\s\S]{0,80}<b>4 vizinhas<\/b>/.test(helpHtml) && /<th>Na casa marcada<\/th><td>Quem não é Robô <b>morre<\/b>[\s\S]{0,240}<b>choque<\/b>/.test(helpHtml) &&
        /vira <b>Supercharged<\/b> por <b>6 s<\/b>[\s\S]{0,220}<b>12 s<\/b> sem poder receber outro raio/.test(helpHtml) &&
        /<b>Normal<\/b>, a primeira marcação aparece a partir de <b>1\/4 do tempo<\/b>[\s\S]{0,140}<b>Difícil<\/b>, a partir de <b>1\/6<\/b>[\s\S]{0,120}encurtam até <b>2 s<\/b>/.test(helpHtml),
      'ajuda · Arena Voltaica: raio (marcação 2 s, vizinhos = choque), Robô Supercharged 6 s com espera de 12 s, Normal 1/4 e Difícil 1/6 até 2 s'
    );
    assert(
      /sopra para a <b>esquerda<\/b>[\s\S]{0,160}<b>Segure para a direita<\/b>/.test(helpHtml) &&
        /<b>rouba a bomba comum<\/b>[\s\S]{0,160}<b>pavio pausa<\/b>[\s\S]{0,200}<b>sem fuga<\/b>/.test(helpHtml) &&
        /<b>Difícil:<\/b> voa e age mais rápido/.test(helpHtml) && /O que ela não pega:<\/b> NUKE e bombas congeladas ficam onde estão/.test(helpHtml) &&
        /se o alvo morrer ou sair, ela desiste e volta ao poleiro/.test(helpHtml),
      'ajuda · Campos Gramados: rajada de vento para a esquerda (segurar direita ou obstáculos resistem) e borboleta ladra (rouba bomba, pausa o pavio, armadilha sem fuga, Difícil mais rápida, desiste se o alvo sai)'
    );
    assert(
      /<h2 class="wiki-h2">Fechamento em anéis \(em todas as arenas\)<\/h2>[\s\S]{0,420}<b>1\/3 do tempo<\/b>[\s\S]{0,200}1 bloco por lado por vez[\s\S]{0,100}<b>5×5<\/b>[\s\S]{0,120}pisca por <b>3 s<\/b>/.test(helpHtml),
      'ajuda · Arenas: nota compartilhada do fechamento em anéis (1/3 do tempo, 1 bloco por lado por vez, miolo 5×5, borda vermelha pisca 3 s antes)'
    );
    assert(
      /data-src="\/assets\/help\/lobby\.png"/.test(helpHtml) && /width="820" height="1378"/.test(helpHtml) && /aspect-ratio: 820 \/ 1378/.test(helpHtml) && (helpHtml.match(/class="help-pin"/g) || []).length === 6 &&
        ['Pública', 'Código', 'Privada'].every((t) => helpHtml.includes(t)) && /4 caracteres/.test(helpHtml) &&
        /Clique numa <b>vaga livre<\/b> para virar um bot: <b>Fácil<\/b>, <b>Médio<\/b> ou <b>Difícil<\/b>/.test(helpHtml) &&
        /Arraste os cards<\/b> para trocar de vaga: com bot é na hora; com outro jogador, ele aceita ou recusa/.test(helpHtml) &&
        /Só o <b>anfitrião<\/b> \(coroa\) muda mapa, dificuldade \(Normal ou Difícil\), tempo limite \(1:30 a 3:00\)/.test(helpHtml) &&
        /segure um mapa por um instante<\/b> para ativar o <b>Modo difícil<\/b>/.test(helpHtml) &&
        /~25 s/.test(helpHtml) && /As salas ficam na memória do servidor/.test(helpHtml),
      'ajuda · Salas e partida: screenshot do lobby com 6 pins numerados e tabela (Pública/Código/Privada, personagens, vagas/bots e arrastar cards, anfitrião, iniciar/espectadores/reconexão ~25 s)'
    );
    assert(
      /function initHelpGuide\(\)/.test(helpJs) && /function selectHelpTab\(id\)/.test(helpJs) &&
        /function selectHelpChar\(id\)/.test(helpJs) && /function selectHelpMap\(id\)/.test(helpJs) &&
        /function loadHelpMedia\(root\)/.test(helpJs) && /function renderHelpSearch\(\)/.test(helpJs) &&
        /function goHelpSearch\(idx\)/.test(helpJs) && /data-help-search-item/.test(helpJs) &&
        /function openUpdatesModal\(\)/.test(helpJs) && /function closeUpdatesModal\(\)/.test(helpJs) && /function initUpdatesUi\(\)/.test(helpJs) &&
        /\$\('btnMenuNews'\)\.addEventListener\('click', \(\) => \{\s*soundUnlock\(\);\s*openUpdatesModal\(\);\s*\}\);/.test(helpJs) &&
        /initUpdatesUi\(\);/.test(helpJs) && !/showNewsNotice/.test(helpJs) &&
        /function openHelp\(\) \{\s*const modal = \$\('helpModal'\);\s*if \(!modal\) return;\s*modal\.classList\.remove\('hidden'\);\s*resetHelpSearch\(\);\s*selectHelpTab\(helpActiveTab\);\s*\}/.test(helpJs) &&
        !/openHelp\(\);\s*toggleUpdateLogHistory\(true\)/.test(helpJs),
      'ajuda: navegação wiki delegada, lazy-load das mídias (data-src), busca com teclado (setas/Enter/Esc), seleção de personagem/arena e card de novidades abrindo o modal próprio (sem abrir a ajuda)'
    );
    // Perfil: modal de nome + foto (fotinha à esquerda do campo de nome) e
    // telinha de escolha da foto por cima — só os ícones, sem nomes.
    {
      const profileHtml = htmlText.slice(htmlText.indexOf('id="nameModal"'), htmlText.indexOf('id="roomCfgModal"'));
      const pickerSlice = helpJs.slice(helpJs.indexOf('function renderAvatarPicker()'), helpJs.indexOf('function openAvatarModal()'));
      const escSlice = helpJs.slice(helpJs.indexOf('const ESC_LAYERS = ['), helpJs.indexOf('function closeTopEscLayer()'));
      assert(
        /id="nameModal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="nameTitle"/.test(profileHtml) &&
          /id="nameTitle">Nome e foto de perfil<\/h2>/.test(profileHtml) &&
          /id="formName"/.test(profileHtml) && /id="inputName"[^>]*maxlength="14"/.test(profileHtml) &&
          /<button class="profile-pic-btn" id="btnProfilePic" type="button"[^>]*aria-haspopup="dialog"[^>]*aria-controls="avatarModal"/.test(profileHtml) &&
          /<img id="profileAvatarImg" src="\/chars\/robo\.svg"/.test(profileHtml) &&
          /id="btnNameSave"/.test(profileHtml) && /id="btnNameCancel"/.test(profileHtml) && /id="nameMsg"/.test(profileHtml) &&
          profileHtml.indexOf('id="btnProfilePic"') > profileHtml.indexOf('id="formName"') &&
          profileHtml.indexOf('id="btnProfilePic"') < profileHtml.indexOf('id="inputName"') &&
          !/profile-avatar-edit|profile-pic-hint|profile-col-label|profile-pic-txt/.test(profileHtml) &&
          /id="avatarModal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="avatarTitle"/.test(profileHtml) &&
          /id="avatarTitle">Escolha sua foto<\/h2>/.test(profileHtml) && /id="avatarPics"[^>]*role="group"/.test(profileHtml) && /id="btnAvatarClose"/.test(profileHtml) &&
          profileHtml.indexOf('id="avatarModal"') > profileHtml.indexOf('id="nameModal"'),
        'perfil: #nameModal virou "Nome e foto de perfil" com a fotinha (#btnProfilePic) à esquerda do campo de nome e #avatarModal por cima (só ícones)'
      );
      assert(
        /\.profile-row\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*flex-end;/.test(helpCss) &&
          /\.profile-pic-btn\s*\{[^}]*width:\s*56px;[^}]*height:\s*56px;/.test(helpCss) &&
          /\.profile-card\s*\{[\s\S]{0,300}var\(--th-accent-soft\)/.test(helpCss) &&
          /\.avatar-modal\s*\{[^}]*z-index:\s*calc\(var\(--z-modal\) \+ 1\);/.test(helpCss) &&
          /\.pic-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\);/.test(helpCss) &&
          /\.pic-opt\.is-active\s*\{/.test(helpCss) && /\.pic-check\s*\{/.test(helpCss),
        'perfil: fotinha redonda de 56 px alinhada ao campo de nome (.profile-row), seletor por cima com z-index acima dos modais e grade de 4 fotos com estado ativo'
      );
      assert(
        /function renderProfileAvatar\(\)/.test(helpJs) && /function renderAvatarPicker\(\)/.test(helpJs) &&
          /function openAvatarModal\(\)/.test(helpJs) && /function closeAvatarModal\(silent\)/.test(helpJs) && /function selectProfilePicture\(raw\)/.test(helpJs) &&
          /data-profile-pic="\$\{esc\(id\)\}"[^>]*aria-label="Foto de perfil \$\{i \+ 1\}"/.test(pickerSlice) &&
          /charArtUrl\(id\)/.test(pickerSlice) && !/\.name\b|\.icon\b|Rob[oô]|Boneco|Maga|Lan[çc]ador/.test(pickerSlice) &&
          /const chosenPic = profileDraftChar \? normalizeProfileChar\(profileDraftChar\) : null;/.test(helpJs) &&
          /if \(chosenPic && chosenPic !== normalizeProfileChar\(S\.profile\.char\)\) selectChar\(chosenPic\);/.test(helpJs) &&
          /\{ id: 'avatarModal', canClose: \(\) => true, close: \(\) => closeAvatarModal\(\) \},\s*\{ id: 'swapNotice'/.test(escSlice) &&
          /avatarModal: '\.pic-opt\.is-active'/.test(helpJs) &&
          /\$\('btnProfilePic'\)\.addEventListener\('click', openAvatarModal\)/.test(helpJs) &&
          /\$\('avatarPics'\)\.addEventListener\('click',[\s\S]{0,180}selectProfilePicture\(/.test(helpJs) &&
          /if \(uiCover\.modal\) return;\s*\n\s*if \(S\.screen !== 'game'\) return;/.test(helpJs),
        'perfil: seletor renderiza só os ícones (sem nomes), escolha vira rascunho e salvar aplica selectChar; avatarModal fecha primeiro no Esc, recebe foco inicial e clique na foto abre por cima'
      );
    }
    // Criar Sala: rework visual escopado no modo create (#roomCfgModal .room-cfg-card.is-create).
    {
      const cfgHtml = htmlText.slice(htmlText.indexOf('id="roomCfgModal"'), htmlText.indexOf('id="botModal"'));
      const renderSlice = helpJs.slice(helpJs.indexOf('function renderRoomCfgModal()'), helpJs.indexOf('function confirmRoomCfg()'));
      assert(
        (cfgHtml.match(/class="vis-check"/g) || []).length === 3 &&
          ['public', 'code', 'private'].every((v) => new RegExp(`data-cfg-vis="${v}"[\\s\\S]{0,560}?class="vis-check"[^>]*>[\\s\\S]{0,180}?#i-check`).test(cfgHtml)) &&
          /const roomCfgCard = \$\('roomCfgModal'\) && \$\('roomCfgModal'\)\.querySelector\('\.room-cfg-card'\);\s*\n\s*if \(roomCfgCard\) roomCfgCard\.classList\.toggle\('is-create', createMode\);/.test(renderSlice),
        'criar sala: selo de seleção (.vis-check com i-check) nas 3 opções de visibilidade e card marcado com .is-create só no modo criar'
      );
      assert(
        /\.create-only\s*\{\s*display:\s*none;\s*\}/.test(helpCss) &&
          /\.vis-check\s*\{\s*display:\s*none;\s*\}/.test(helpCss) &&
          /\.room-cfg-card\.is-create\s*\{[\s\S]{0,420}?"mark"\s*\n\s*"eyebrow"[\s\S]{0,420}?var\(--th-accent-soft\)[\s\S]{0,420}?var\(--th-border-strong\)/.test(helpCss) &&
          /\.room-cfg-card\.is-create > \.create-mark\s*\{[\s\S]{0,300}?border-radius: 21px;/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.cfg-label::after\s*\{[\s\S]{0,160}?linear-gradient\(90deg, var\(--th-border\), transparent\)/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-picker\s*\{[\s\S]{0,200}?grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-opt\[data-cfg-vis="public"\]\s*\{\s*--vis-c:\s*var\(--th-success\);\s*\}/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-opt\[data-cfg-vis="code"\]\s*\{\s*--vis-c:\s*var\(--th-accent\);\s*\}/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-opt\[data-cfg-vis="private"\]\s*\{\s*--vis-c:\s*var\(--th-danger\);\s*\}/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-opt\s*\{[\s\S]{0,500}?min-height: 236px;[\s\S]{0,300}?border-radius: 24px;/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-opt\.active::before\s*\{\s*width:\s*56%;/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-opt\.active\s*\{[\s\S]{0,300}?border-color:\s*var\(--vis-c\)/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-check\s*\{[\s\S]{0,200}?display:\s*grid;/.test(helpCss) &&
          /\.room-cfg-card\.is-create \.vis-opt\.active \.vis-check \.icon\s*\{\s*opacity:\s*1;/.test(helpCss) &&
          /\.room-cfg-card\.is-create > \.room-cfg-actions\s*\{[\s\S]{0,300}?border-radius: 22px;/.test(helpCss) &&
          /\.room-cfg-card\.is-create #btnRoomCfgConfirm\s*\{[\s\S]{0,400}?var\(--th-accent\)/.test(helpCss) &&
          /@media \(max-width: 760px\) and \(min-height: 481px\)\s*\{\s*\.room-cfg-card\.is-create\s*\{/.test(helpCss) &&
          /@media \(max-height: 480px\)\s*\{\s*\.room-cfg-card\.is-create\s*\{/.test(helpCss) &&
          !/create-preview|create-tip|roomCfgPreview|roomCfgPv/.test(htmlText + helpJs) &&
          /\.room-cfg-card \.vis-opt \{ padding: 14px 13px 12px; \}/.test(helpCss),
        'criar sala: rework visual escopado em .room-cfg-card.is-create (topo centralizado com selo, rótulo em divisor, 3 cartões-pôster com medalhão e check, bandeja com CTA âmbar; sem recursos novos) sem alterar o modo editar'
      );
    }
    const ogRes = await fetch(BASE + '/og/bombarena-og.jpg');
    const ogBody = await ogRes.arrayBuffer();
    assert(ogRes.ok && /image\/jpeg/.test(ogRes.headers.get('content-type') || '') && ogBody.byteLength > 20000, 'capa OG é servida como image/jpeg');
    const coverRes = await fetch(BASE + '/og/bombarena.png');
    const coverBody = await coverRes.arrayBuffer();
    assert(coverRes.ok && /image\/png/.test(coverRes.headers.get('content-type') || '') && coverBody.byteLength > 100000, 'capa original PNG fica organizada em /og/bombarena.png');
    const coverBytes = Buffer.from(coverBody);
    assert(
      coverBytes.slice(1, 4).toString() === 'PNG' && coverBytes.readUInt32BE(16) === 1672 && coverBytes.readUInt32BE(20) === 941,
      'capa em /og/bombarena.png é a nova arte 1672×941'
    );
    // v2 (norma estrita): as 4 personagens têm arena (128×128) e ícone (64×64)
    // próprios em todos os níveis; a antiga pasta raiz de bots/ foi eliminada.
    for (const ch of ['robo', 'neve', 'maga', 'lancador']) {
      for (const lv of ['facil', 'medio', 'dificil']) {
        const artRes = await fetch(BASE + `/bots/arena/${ch}-${lv}.svg`);
        const artBody = await artRes.text();
        const artOk = artRes.ok && /image\/svg\+xml/.test(artRes.headers.get('content-type') || '') &&
          /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(artBody) && /aria-label="Bot (Fácil|Médio|Difícil) · (Robô|Boneco de Neve|Maga|Lançador) \(arena\)"/.test(artBody) &&
          !/<script|<image|href="http|xlink:href/.test(artBody);
        assert(artOk, `v2: sprite de arena do bot ${ch} ${lv} é SVG 128×128 autocontido e com aria-label`);
        const icoRes = await fetch(BASE + `/bots/icons/${ch}-${lv}.svg`);
        const icoBody = await icoRes.text();
        const icoOk = icoRes.ok && /image\/svg\+xml/.test(icoRes.headers.get('content-type') || '') &&
          /<svg[^>]*width="64"[^>]*height="64"[^>]*viewBox="0 0 64 64"/.test(icoBody) && /aria-label="Ícone (do Robô|do Boneco de Neve|da Maga|do Lançador) — bot (Fácil|Médio|Difícil)"/.test(icoBody) &&
          !/<script|<image|href="http|xlink:href/.test(icoBody);
        assert(icoOk, `v2: ícone do bot ${ch} ${lv} é SVG 64×64 autocontido e com aria-label`);
      }
    }
    const nukeImgRes = await fetch(BASE + '/bombs/bomba-atomica.png');
    const nukeImgBody = Buffer.from(await nukeImgRes.arrayBuffer());
    assert(
      nukeImgRes.ok && /image\/png/.test(nukeImgRes.headers.get('content-type') || '') &&
        nukeImgBody.slice(1, 4).toString() === 'PNG' && nukeImgBody.readUInt32BE(16) === 1254 && nukeImgBody.readUInt32BE(20) === 1254,
      'v1.5.2: arte da bomba nuclear (Bomba Atômica.png, 1254×1254) é servida em /bombs/bomba-atomica.png'
    );
    // v2 (norma estrita): bomba, spritesheet de explosão e 4 sprites direcionais
    // próprios para TODAS as personagens, nos caminhos canônicos.
    for (const ch of ['robo', 'neve', 'maga', 'lancador']) {
      const bombRes = await fetch(BASE + `/bombs/${ch}-bomba.svg`);
      const bombBody = await bombRes.text();
      assert(
        bombRes.ok && /image\/svg\+xml/.test(bombRes.headers.get('content-type') || '') &&
          /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(bombBody) &&
          /<svg[\s\S]*<\/svg>/.test(bombBody) &&
          !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(bombBody),
        `v2: bomba própria de ${ch} é servida como SVG 128×128 autocontido em /bombs/${ch}-bomba.svg`
      );
      const blastRes = await fetch(BASE + `/assets/fx/${ch}-blast-sheet.svg`);
      const blastBody = await blastRes.text();
      assert(
        blastRes.ok && /image\/svg\+xml/.test(blastRes.headers.get('content-type') || '') &&
          /<svg[^>]*width="1024"[^>]*height="128"[^>]*viewBox="0 0 1024 128"/.test(blastBody) &&
          /<svg[\s\S]*<\/svg>/.test(blastBody) &&
          !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(blastBody),
        `v2: spritesheet da explosão de ${ch} é servido como SVG 1024×128 (8 quadros 128×128) autocontido em /assets/fx/${ch}-blast-sheet.svg`
      );
      for (const slug of ['cima', 'baixo', 'esquerda', 'direita']) {
        const dirRes = await fetch(BASE + `/chars/${ch}-${slug}.svg`);
        const dirBody = await dirRes.text();
        assert(
          dirRes.ok && /image\/svg\+xml/.test(dirRes.headers.get('content-type') || '') &&
            /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(dirBody) &&
            /aria-label="[^"]+"/.test(dirBody) &&
            !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(dirBody),
          `v2: sprite direcional de ${ch} (${slug}) é servido como SVG 128×128 autocontido em /chars/${ch}-${slug}.svg`
        );
      }
    }
    for (const ch of ['robo', 'neve', 'maga', 'lancador']) {
      const artRes = await fetch(BASE + `/chars/${ch}.svg`);
      const body = await artRes.text();
      assert(
        artRes.ok && /image\/svg\+xml/.test(artRes.headers.get('content-type') || '') &&
          /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(body) && /<svg[\s\S]*<\/svg>/.test(body),
        `arte do personagem ${ch} é servida como SVG 128×128 com width/height explícitos`
      );
    }
    const gameJsText = await (await fetch(BASE + '/game.js')).text();
    const serverSource = readServerSource();
    const arenaEventsSource = readArenaSource();
    const mapsSrc0 = fs.readFileSync(path.join(__dirname, '..', 'shared', 'maps.js'), 'utf8');
    assert(
      /const REAL_RENDER_SERVER =/.test(serverSource) && /const LOCKED_MAP_IDS = \[\];/.test(serverSource) &&
        /const LOCKED_CHAR_IDS = \[\];/.test(serverSource) && /lockedMapIds: LOCKED_MAP_IDS/.test(serverSource) &&
        /renderHost: REAL_RENDER_SERVER/.test(serverSource) && /lockedCharIds: LOCKED_CHAR_IDS/.test(serverSource) &&
        /function roomMapId\(id\)/.test(serverSource) && /mapId: roomMapId\(s\.mapId\)/.test(serverSource) &&
        /if \(raw\.mapId !== undefined\) next\.mapId = roomMapId\(raw\.mapId\)/.test(serverSource) &&
        /onrender\.com/i.test(gameJsText) && /lockedMaps: \{\}/.test(gameJsText) && /lockedChars: \{\}/.test(gameJsText) &&
        /for \(const id of h\.lockedMapIds\) next\[cleanMapId\(id\)\] = true;/.test(gameJsText) &&
        /for \(const id of h\.lockedCharIds\)/.test(gameJsText),
      'v1.10: nenhum mapa/personagem existente bloqueado no servidor (LOCKED_MAP_IDS/LOCKED_CHAR_IDS vazios), /healthz e /api/maps expõem renderHost + lockedCharIds para o cliente ofuscar os modais de seleção no Render; sala nasce sem mapa (roomMapId) e o cliente pré-detecta host onrender.com'
    );
    const cssLobby = await (await fetch(BASE + '/style.css')).text();
    assert(
      /if \(!MAP_REGISTRY\.isMapId\(room\.settings\.mapId\)\) \{\s*send\(ws, \{ t: 'error', code: 'NO_MAP'/.test(serverSource) &&
        /function renderMapPickModal\(\)/.test(gameJsText) && /function pickMap\(/.test(gameJsText) &&
        /function renderCharPickModal\(\)/.test(gameJsText) && /function pickChar\(/.test(gameJsText) &&
        /function renderCharTrigger\(/.test(gameJsText) &&
        /id="mapPickModal"/.test(htmlText) && /id="charPickModal"/.test(htmlText) &&
        !/id="roomCfgMap"/.test(htmlText) && /id="lobbySettings"/.test(htmlText) && /id="mapPickGrid"/.test(htmlText) && /id="charPickGrid"/.test(htmlText) &&
        /\.pick-card\s*\{/.test(cssLobby) && /\.pick-lock\s*\{/.test(cssLobby) && /\.char-pick-grid\s*\{/.test(cssLobby) &&
        /\.map-pick-grid\s*\{/.test(cssLobby) && /\.room-map-summary\s*\{/.test(cssLobby) && /\.char-pick-opt\.locked/.test(cssLobby) &&
        /z-index:\s*calc\(var\(--z-modal\) \+ 1\)/.test(cssLobby),
      'v1.10: modais de seleção de mapas (#mapPickModal) e personagens (#charPickModal) com cards C1 ofuscados/bloqueados (cadeado + "Em breve"), resumo do mapa nas configurações e cartão-resumo do personagem no lobby; servidor recusa iniciar partida sem mapa escolhido (NO_MAP)'
    );
    assert(
      ['active: new Set()', 'this.active.delete(handle);', 'stopAll(fade) {', "defeatNode = this.play('loseGame')", 'Sound.stopAll(0);', 'Sound.stopDefeat(0);', 'Sound.stopVictory(0);', 'isMapLocked(cfg.mapId)', 'isMapLocked(mapId)'].every((needle) => gameJsText.includes(needle)),
      'v1.7.0: áudio rastreia todos os nós ativos (stopAll/stopVictory/stopDefeat) e o cliente lê lockedMaps/isMapLocked'
    );
    assert(/music:\s*0\.25/.test(gameJsText), 'volume da música do cliente está em 0.25');
    assert(
      /reconcileLocalBombs/.test(gameJsText) && /bombDenied/.test(gameJsText) && /mergeBombsForLocal/.test(gameJsText),
      'cliente prevê bomba localmente (render/som/cooldown) e reconcilia por confirmação ou bombDenied'
    );
    assert(!/BOMB_KEYS = new Set\(\[[^\]]*KeyE/.test(gameJsText) && /ABILITY_KEYS = new Set\(\['KeyE'\]\)/.test(gameJsText), 'tecla E não planta bomba e aciona a habilidade do personagem');
    assert(
      /: !canPlay\s*\?\s*'E habilidade'/.test(gameJsText) && /: 'E habilidade';/.test(gameJsText),
      'v1.5.1.1: o cliente escreve "E habilidade" no rótulo da tecla quando a habilidade está disponível (sem "E" solto)'
    );
    assert(/const CHAR_DIR_ARTS = \{/.test(gameJsText) && /const CHAR_BOMB_FX = \{/.test(gameJsText) &&
      /function charCanvasArtImage\(ch, facing\)/.test(gameJsText) && /function drawCharBombArt\(/.test(gameJsText) &&
      /function drawFlames\(/.test(gameJsText) && /function drawFrozenOverlay\(/.test(gameJsText) &&
      !/drawSnowmanArt|drawMageArt|FLAME_PALETTES|CUSTOM_BOMB_FALLBACK|canvasArt/.test(gameJsText),
      'cliente desenha todos os personagens por sprites próprios, bomba/explosão próprias e bomba congelada (sem arte procedural legada)');
    assert(
      /swapRequest/.test(gameJsText) && /swapDecision/.test(gameJsText) && /swapDone/.test(gameJsText) &&
        !/data-swap-slot/.test(gameJsText) && !/swapSlot/.test(gameJsText) && !/slot-swap-ico/.test(gameJsText) &&
        !/requestSwapSlot/.test(gameJsText),
      'v1.4.2: cliente sem botão/clique de troca (swapSlot/data-swap-slot removidos); recebe pedidos e mostra o modal'
    );
    assert(
      /room\.hostId !== S\.you\.id && id !== S\.you\.id/.test(gameJsText) && /data-slot/.test(gameJsText) &&
        /closest\('#lobbySlots \[data-slot\]'\)/.test(gameJsText) && /swapDone/.test(gameJsText),
      'v1.4.2: arraste habilitado para o anfitrião (qualquer card) e para o jogador (próprio card), soltando em qualquer vaga'
    );
    assert(
      /removeBtn\}\$\{dragIco\}/.test(gameJsText) && /class="slot-drag-ico"/.test(gameJsText) &&
        /data-drag-id/.test(gameJsText) && /slot-drag-ghost/.test(gameJsText) && /slotMoved/.test(gameJsText),
      'v1.4.2: o ícone de arrastar (⠿) é renderizado por último à direita do card (depois do remover bot)'
    );
    assert(
      /const LOBBY_SLOT_ORDER = \[0, 2, 3, 1\]/.test(gameJsText) && /for \(const slot of LOBBY_SLOT_ORDER\)/.test(gameJsText) &&
        !/for \(let slot = 0; slot < 4; slot\+\+\)/.test(gameJsText),
      'v1.4.2.5: cards do lobby seguem os cantos do mapa (0=sup. esq., 2=sup. dir., 3=inf. esq., 1=inf. dir.) em vez da ordem 0,1,2,3'
    );
    assert(
      /slot-bot-icon[\s\S]*?data-bot-edit=/.test(gameJsText) && /function openBotEditModal\(/.test(gameJsText) &&
        /t: 'setBotLevel', id: botId, difficulty: lv/.test(gameJsText) && /data-bot-edit/.test(gameJsText) &&
        /'\[data-remove\], \[data-bot-edit\]'/.test(gameJsText),
      'v1.4.2.6: ícone do bot no card é clicável (abre modal para trocar a dificuldade via setBotLevel) e não inicia arraste'
    );
    assert(
      /pickBotLevel[\s\S]*?sendMsg\(\{ t: 'setBotLevel'/.test(gameJsText) && /setBotModalMode\(true, cur\)/.test(gameJsText),
      'v1.4.2.6: modal de bot em modo edição envia setBotLevel e marca a dificuldade atual'
    );
    assert(
      /const CROWN_SVG =/.test(gameJsText) && /crown-ico/.test(gameJsText) &&
        !/Anfitrião<\/span>/.test(gameJsText) && !/>Você<\/span>/.test(gameJsText) &&
        !/tag host crown/.test(gameJsText) && !/tag char c-\$\{esc\(ci\.id\)\}/.test(gameJsText),
      'v1.5.1: cards do lobby sem os textos "Anfitrião", "Você" nem o ícone de personagem; coroa do anfitrião não é mais etiqueta'
    );
    assert(
      /<div class="slot-name"><span class="slot-name-txt">\$\{esc\(p\.name\)\}<\/span>\$\{crownIco\}<\/div>/.test(gameJsText) &&
        /<span class="slot-crown" title="Anfitrião" aria-label="Anfitrião">\$\{CROWN_SVG\}<\/span>/.test(gameJsText),
      'v1.5.1: a coroa do anfitrião fica inline, concatenada ao nome como ícone (slot-name + slot-crown)'
    );
    assert(
      /const CORNER_SIDE_EPS = 1/.test(serverSource) && /function frozenPushTargetFree/.test(serverSource) &&
        /frozenPushTargetFree\(room, bx \+ pdx, by \+ pdy\)/.test(serverSource),
      'v1.4.2.6: servidor desvia o empurrão para o lado livre quando a bomba congelada está travada numa quina'
    );
    assert(
      /abilityDesc: '[^']*0,75 s[^']*quina/.test(gameJsText) && /pushMs: 750/.test(gameJsText),
      'v1.4.2.6: cliente descreve a cadência de 0,75 s e o desvio na quina (pushMs 750)'
    );
    assert(
      /const SPAWNS = \[[\s\S]*?\{ x: 1, y: 1,[\s\S]*?\{ x: 13, y: 11,[\s\S]*?\{ x: 13, y: 1,[\s\S]*?\{ x: 1, y: 11,/.test(serverSource),
      'v1.4.2.5: SPAWNS do servidor confirmam 0=sup. esq., 1=inf. dir., 2=sup. dir., 3=inf. esq. (base da ordem visual do lobby)'
    );
    // v1.5.0 / v2: regras do NUKE e tetos de acúmulo no servidor
    assert(
      /function nukeBlastCellsAt\(ex, ey, radius, map\)/.test(serverSource) && /kind === 'nuke'/.test(serverSource) &&
        /case 'nuke'/.test(serverSource) && /p\.nuke = Math\.min\(MAX_NUKE_STACKS/.test(serverSource) &&
        /MAX_SPEED = 3/.test(serverSource) && /MAX_RANGE_STACKS = 3/.test(serverSource) &&
        /MAX_RANGE = 1 \+ MAX_RANGE_STACKS/.test(serverSource) && /MAX_NUKE_STACKS = 3/.test(serverSource),
      'v1.5.0/v2: servidor valida o NUKE por centro exato (nukeBlastCellsAt, case nuke), limita +velocidade/+alcance a 3 acúmulos e NUKE a 3 cargas'
    );
    assert(
      /const NUKE_RADIUS_STEP = 0\.25/.test(serverSource) && /NUKE_RADIUS_MAX = NUKE_RADIUS \+ NUKE_RADIUS_STEP \* MAX_RANGE_STACKS/.test(serverSource) &&
        /function nukeRadiusFor\(p\)/.test(serverSource) && /const range = kind === 'nuke' \? nukeRadiusFor\(p\) : p\.range/.test(serverSource) &&
        /for \(const \[x, y\] of nukeBlastCellsAt\(cen\.ex, cen\.ey, bomb\.range \|\| NUKE_RADIUS, room\.map\)\)/.test(serverSource) &&
        /function bombCenter\(b\)/.test(serverSource) && /function placeNuke\(room, p, now, msg, req\)/.test(serverSource) &&
        /function nukeTargetCell\(room, p, msg\)/.test(serverSource) && /NUKE_TARGET_MAX_DIST/.test(serverSource),
      'v2: servidor usa raio do NUKE 2 + 0,25 por carga (até 2,75), cobertura por centro fracionário e alvo em px {ex, ey} com fallback legado {x, y}'
    );
    assert(
      /frozenBombBlocking/.test(gameJsText) && /BUMP_SEND_MS/.test(gameJsText) && /msg\.bump = 1/.test(gameJsText) &&
        /isFreezeChar\(L\.char\)/.test(gameJsText) && /function sendLocalMove\(force, bump\)/.test(gameJsText),
      'v1.4.2: cliente detecta andar contra bomba congelada e envia bump (só personagem com habilidade de congelamento, ability.kind freeze)'
    );
    assert(
      /JOY_DEAD/.test(gameJsText) && /--joy-mag/.test(gameJsText) && /mag = t \* \(0\.35 \+ 0\.65 \* t\)/.test(gameJsText) &&
        /S\.touchPointers\.set\('joy', \{ x: vx, y: vy, mag \}\)/.test(gameJsText) && /raw\.mag != null \? raw\.mag : rawLen/.test(gameJsText),
      'v1.4.2: joystick analógico de verdade (direção contínua e magnitude dinâmica pela distância do centro)'
    );
    // Joystick flutuante: tocar fora do meio da base desloca a base para
    // deixar o centro exatamente no ponto inicial do dedo (sem solavanco) e
    // o arraste seguinte é medido desse ponto; ao soltar, a base volta.
    {
      const joyResetSrc = (gameJsText.match(/function joyReset\(\) \{[\s\S]*?\n  \}/) || [''])[0];
      const setupJoySrc = (gameJsText.match(/function setupJoystick\(\) \{[\s\S]*?\n  \}/) || [''])[0];
      const listeners = {};
      const makeClassList = () => {
        const set = new Set();
        return {
          add: (...n) => n.forEach((x) => set.add(x)),
          remove: (...n) => n.forEach((x) => set.delete(x)),
          toggle: (n, f) => { const on = f === undefined ? !set.has(n) : !!f; if (on) set.add(n); else set.delete(n); return on; },
          contains: (n) => set.has(n),
        };
      };
      const fBase = {
        style: { transform: '' },
        classList: makeClassList(),
        addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
        setPointerCapture: () => {},
        getBoundingClientRect: () => {
          const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(fBase.style.transform || '');
          const tx = m ? parseFloat(m[1]) : 0;
          const ty = m ? parseFloat(m[2]) : 0;
          return { left: 20 + tx, top: 500 + ty, width: 160, height: 160 };
        },
      };
      const fKnobProps = {};
      const fKnob = { style: { setProperty: (k, v) => { fKnobProps[k] = v; }, getPropertyValue: (k) => fKnobProps[k] || '' } };
      const fS = { joy: { pointerId: null }, touchPointers: new Map(), local: { tapX: 0, tapY: 0, tapUntil: 0 } };
      let joyApi = null;
      try {
        joyApi = new Function('$', 'soundUnlock', 'S', 'JOY_DEAD', joyResetSrc + '\n' + setupJoySrc + '\nreturn { setupJoystick, joyReset };')(
          (id) => (id === 'joyBase' ? fBase : id === 'joyKnob' ? fKnob : null), () => {}, fS, 0.16
        );
      } catch (_) {
        joyApi = null;
      }
      const fire = (type, e) => (listeners[type] || []).forEach((fn) => fn({ preventDefault() {}, pointerId: 7, ...e }));
      let floatingOk = false;
      if (joyApi && joyResetSrc && setupJoySrc) {
        joyApi.setupJoystick();
        // Base original: 160×160 em (20,500) → centro (100,580). Toca em (140,610): +40,+30.
        fire('pointerdown', { clientX: 140, clientY: 610 });
        const placed = fBase.style.transform === 'translate(40.0px, 30.0px)' &&
          fKnobProps['--jx'] === '0.0px' && fKnobProps['--jy'] === '0.0px' &&
          fKnobProps['--joy-mag'] === '0.000' && !fS.touchPointers.has('joy') && fBase.classList.contains('active');
        // Arrasta +40 px a partir do novo centro (140,610) → direita, ~0,65 de força.
        fire('pointermove', { clientX: 180, clientY: 610 });
        const moved = fS.touchPointers.get('joy');
        const drag = moved && moved.x > 0.6 && Math.abs(moved.y) < 1e-9 && moved.mag > 0.6 &&
          fKnobProps['--jx'] === '40.0px' && fKnobProps['--jy'] === '0.0px' && fBase.classList.contains('dir-right');
        fire('pointerup', { clientX: 180, clientY: 610 });
        const released = fBase.style.transform === '' && !fBase.classList.contains('active') &&
          fS.joy.pointerId === null && !fS.touchPointers.has('joy');
        floatingOk = !!(placed && drag && released);
      }
      assert(floatingOk,
        'joystick flutuante: toque fora do meio reposiciona a base com o centro no dedo (sem solavanco), arrasta medindo dali e volta ao soltar');
    }
    assert(
      !/rememberTap\(\{ x: vx, y: vy \}\)/.test(gameJsText) && /function cornerSlideLocal/.test(gameJsText) && /kind = 3/.test(gameJsText) &&
        /const moved = stepLocal\(snap, L, ux, uy, dist\)/.test(gameJsText),
      'v1.4.2: joystick não deixa passo residual ao soltar e o movimento desliza/contorna quinas sem atravessar'
    );
    assert(
      /is-fullscreen/.test(gameJsText) && /fsUpdateBtn/.test(gameJsText) && /btn\.classList\.toggle\('is-fullscreen', active\)/.test(gameJsText) &&
        !/btn\.textContent = active \?/.test(gameJsText),
      'v1.4.2: botão de tela cheia alterna a classe is-fullscreen sem sobrescrever os SVGs'
    );
    assert(
      /function fitLayout\(\)/.test(gameJsText) && /touchmove/.test(gameJsText) && /\.modal, #screen-lobby, \.room-list, \.join-layout, #menuHome, \.join-panel, \.invite-mode-wrap/.test(gameJsText) &&
        /window\.addEventListener\('orientationchange'/.test(gameJsText),
      'v1.4.2: cliente trava a rolagem no toque e refaz o layout ao girar/mudar o tamanho'
    );
    assert(/bombarena_char/.test(gameJsText) && /t: 'char'/.test(gameJsText), 'cliente salva e envia o personagem escolhido');
    assert(
      /selecao_personagem\.ogg/.test(gameJsText) && /escudo_quebrar\.ogg/.test(gameJsText) && /escudo_expirar\.ogg/.test(gameJsText),
      'cliente mapeia os 3 sons novos (seleção de personagem, escudo quebrando e escudo expirando)'
    );
    assert(
      /drawBlinkGhosts/.test(gameJsText) && /blinkGhosts/.test(gameJsText) && /snapLocalTo/.test(gameJsText) && /'shard'/.test(gameJsText) && /shieldBreak/.test(gameJsText) && /shieldEnd/.test(gameJsText),
      'cliente tem VFX/teleporte da Maga, estilhaços do escudo e sincronização do Salto Arcano'
    );
    assert(/function drawBlinkGhosts\(now\) \{[\s\S]{0,1600}?charCanvasArtImage\('maga', g\.dir\)/.test(gameJsText) && !/drawMageArt/.test(gameJsText),
      'vulto do Salto Arcano usa o sprite direcional da Maga (sem desenho procedural)');
    assert(
      /t: 'moveSlot'/.test(gameJsText) && /data-drag-id/.test(gameJsText) && /slot-drag-ghost/.test(gameJsText) && /slotMoved/.test(gameJsText),
      'cliente arrasta cards do lobby (moveSlot) e trata slotMoved'
    );
    // v1.5.0: HUD sem indicadores/selo e sem apelido flutuante sobre o mapa
    assert(
      !/renderGameBadges/.test(gameJsText) && !/room-state/.test(gameJsText) && !/chip-tags/.test(gameJsText) &&
        !/chip-stats/.test(gameJsText) && !/gameRoomBadge/.test(gameJsText) && !/pillH/.test(gameJsText) &&
        !/const label = p\.name/.test(gameJsText),
      'v1.5.0: HUD sem indicadores de power-ups, selo da sala e apelido flutuante sobre o mapa'
    );
    // v1.5.0/v2: NUKE no cliente (carga de 0,45 s, raio 2 + 0,25 por +alcance,
    // centro no pixel exato, prévia ao vivo na carga e prévia do pavio no ponto)
    assert(
      /NUKE_HOLD_MS = 450/.test(gameJsText) && /NUKE_RADIUS = 2/.test(gameJsText) && /NUKE_RADIUS_STEP = 0\.25/.test(gameJsText) &&
        /NUKE_RADIUS_MAX = NUKE_RADIUS \+ NUKE_RADIUS_STEP \* 3/.test(gameJsText) && /NUKE_TARGET_MAX_DIST = 6/.test(gameJsText) &&
        /function nukeBlastCellsAt\(ex, ey, radius, map\)/.test(gameJsText) && /function bombCenterPx\(b\)/.test(gameJsText) &&
        /function nukeRadiusForPlayer\(me\)/.test(gameJsText) &&
        /const range = kind === 'nuke' \? nukeRadiusForPlayer\(me\) : \(me\.range \|\| 1\)/.test(gameJsText) &&
        /range: nukeRadiusForPlayer\(me\),\s*\n\s*kind: 'nuke'/.test(gameJsText) &&
        /drawNukePreview\(snap, cx, cy, left, now, frozen, b\.range\)/.test(gameJsText) &&
        /drawNukeFalling\(cx, cy, left, frozen, now\)/.test(gameJsText) &&
        /drawNukeChargePreview\(snap, now\)/.test(gameJsText) && /function drawNukeChargePreview\(snap, now\)/.test(gameJsText) &&
        /for \(const \[x, y\] of nukeBlastCellsAt\(cx, cy, nr, snap\.map\)\)/.test(gameJsText) &&
        /for \(const \[x, y\] of nukeBlastCellsAt\(ex, ey, nr, snap\.map\)\)/.test(gameJsText) &&
        !/nukeBlastCells\(/.test(gameJsText) &&
        /const nr = Number\(f\.range\) > 0 \? Number\(f\.range\) : NUKE_RADIUS/.test(gameJsText) &&
        /NUKE_BLAST_CELLS/.test(gameJsText) && /sendNukeAt/.test(gameJsText) && /sendNukeAt\(n\.ex, n\.ey\)/.test(gameJsText) &&
        /t: 'nuke',\s*\n?\s*ex,|sendMsg\(\{ t: 'nuke', ex, ey, req \}\)/.test(gameJsText) && /pendingNuke/.test(gameJsText) &&
        /updateNukeHold/.test(gameJsText) && /nuke-armed/.test(gameJsText) &&
        /segure 0,45 s para lançar/.test(gameJsText) && !/segure 0,7 s/.test(gameJsText) &&
        /abilityDesc: '[^']*Recarga: 8 s\.'/.test(gameJsText) && /cooldownMs: 8000, range: 3/.test(gameJsText) && !/0,5 por carga/.test(gameJsText),
      'v2: cliente usa carga de 0,45 s, raio do NUKE 2 + 0,25 por +alcance (prévia ao vivo na carga, prévia/explosão/queda/anel no centro exato em px) e Maga com recarga de 8 s'
    );
    // v2: servidor — raio dinâmico, centro fracionário, protocolo px e saúde
    assert(
      /NUKE_RADIUS_STEP = 0\.25/.test(serverSource) && /nukeRadiusStep: NUKE_RADIUS_STEP/.test(serverSource) &&
        /nukeRadiusMax: NUKE_RADIUS_MAX/.test(serverSource) &&
        /NUKE_RADIUS_MAX = NUKE_RADIUS \+ NUKE_RADIUS_STEP \* MAX_RANGE_STACKS/.test(serverSource) &&
        /nukeBlastCells: NUKE_BLAST_CENTERED\.length/.test(serverSource) && /NUKE_HOLD_MS = 450/.test(serverSource) &&
        /params: \{ cooldownMs: 8000, range: 3 \},\s*env: \{\s*cooldownMs: \{ name: 'ARENA_MAGA_CD_MS', min: 0 \}/.test(serverSource),
      'v2: servidor expõe em /healthz o passo 0,25, o raio máximo 2,75, o raio base 2 e as 13 casas centradas, com Maga 8 s e carga 0,45 s'
    );
    // v2: IA dos bots (núcleo contínuo compartilhado, habilidades e NUKE)
    assert(
      /function sweepContinuous\(/.test(serverSource) && /function applyClientMove\(/.test(serverSource) &&
        /function updateBotContinuous\(room, p, now, dt\)/.test(serverSource) && /function botThink\(room, p, now\)/.test(serverSource) &&
        /function botFollowPath\(room, p, now, dt\)/.test(serverSource) && /function botUseAbility\(/.test(serverSource) &&
        /function botRoboConsider\(/.test(serverSource) && /function botBlinkBest\(/.test(serverSource) &&
        /function botNeveFreeze\(/.test(serverSource) && /function botNevePushPlan\(/.test(serverSource) &&
        /tryPushFrozenBomb\(room, p, dir, now\)/.test(serverSource) && /function botChooseNuke\(/.test(serverSource) &&
        /function botStartNukeHold\(/.test(serverSource) && /placeNuke\(room, p, now, \{ ex:/.test(serverSource) &&
        /function dangerMap\(/.test(serverSource) && /function botEscapeInfo\(/.test(serverSource) && /BOT_LEVELS/.test(serverSource),
      'v2: servidor tem IA de bots com movimento contínuo por waypoints, colisão compartilhada com humanos, habilidades (Robô/Maga/Neve) e NUKE em pixel exato'
    );
    // Revisão precision/Neve (sem bump de versão): precisão como fonte única,
    // override só de teste em /healthz, NUKE imune ao Toque Congelante e a nova
    // IA do Boneco de Neve (critérios A/B/C/D).
    const serverNoComments = serverSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert(
      /const BOT_PRECISION_DEFAULTS = \{ easy: 0\.35, medium: 0\.60, hard: 0\.80 \}/.test(serverSource) &&
        /function botTraits\(precision\)/.test(serverSource) && /process\.env\.ARENA_BOT_PRECISION/.test(serverSource) &&
        /botPrecision: \{\s*easy: BOT_LEVELS\.easy\.precision/.test(serverSource) && /botPrecisionOverride: BOT_PRECISION_OVERRIDE/.test(serverSource) &&
        !/pushSkill/.test(serverNoComments) && !/\.skill\b/.test(serverNoComments) && !/stepFactor\s*[=:]/.test(serverNoComments) &&
        /function botNeveKillPlans\(/.test(serverSource) && /function botNeveFindSave\(/.test(serverSource) &&
        /function botNeveRunPlan\(/.test(serverSource) && /function botSimBombs\(/.test(serverSource) &&
        /function botNevePickError\(/.test(serverSource) && /function botEnemyReachable\(/.test(serverSource) &&
        /function botEnemyShieldReady\(/.test(serverSource) && /function botEnemyReachesNeighbor\(/.test(serverSource),
      'precision/Neve: BOT_PRECISION_DEFAULTS + botTraits(p) substituem skill/pushSkill, override ARENA_BOT_PRECISION vai para /healthz e o planejador A/B/C/D está no servidor'
    );
    assert(
      /if \(b\.kind === 'nuke'\) continue; \/\/ NUKE é imune ao congelamento/.test(serverSource) &&
        /code: 'NUKE_IMMUNE', msg: 'Não dá para congelar a bomba nuclear\.'/.test(serverSource) &&
        /function botBombEligibleToFreeze\(b, now\) \{\s*\n\s*return !!b && !b\.exploding && !b\.heldBy && !b\.flying && !\(b\.frozenUntil > now\) && b\.kind !== 'nuke'/.test(serverSource) &&
        /abilityDenied/.test(gameJsText) && /msg && msg\.msg\) toast\(msg\.msg, 2200\)/.test(gameJsText),
      'nerfe NUKE: useAbility recusa NUKE_IMMUNE sem congelar/recarregar, nearbyBomb pula NUKE, a IA nunca seleciona NUKE e o cliente mostra o aviso existente'
    );
    // v2: botlab é ferramenta de desenvolvimento fora do jogo oficial
    assert(
      fs.existsSync(path.join(__dirname, '..', 'scripts', 'botlab.js')) &&
        /"botlab":\s*"node scripts\/botlab\.js"/.test(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) &&
        !/botlab|BOTLAB|devTrace|traceBot/.test(gameJsText) && /room\.devTrace/.test(serverSource) &&
        !/devTrace|traceBot/.test(htmlText),
      'v2: botlab existe em scripts/botlab.js com script npm, é headless e não aparece no cliente/HTML do jogo oficial'
    );
    // v1.5.3: botão de remover jogador humano no lobby (anfitrião, exceto ele mesmo)
    assert(
      /isHost && !isSelf/.test(gameJsText) && /data-remove-bot="\$\{p\.isBot \? '1' : '0'\}"/.test(gameJsText) &&
        /title="\$\{p\.isBot \? 'Remover bot' : 'Remover jogador'\}"/.test(gameJsText) &&
        /const isBot = remove\.getAttribute\('data-remove-bot'\) === '1'/.test(gameJsText) &&
        /sendMsg\(\{ t: isBot \? 'removeBot' : 'removePlayer', id: rid \}\)/.test(gameJsText) &&
        /case 'removePlayer':/.test(serverSource) && /room\.hostId !== p\.id \|\| room\.phase !== 'lobby'/.test(serverSource) &&
        /target\.isBot \|\| target\.id === p\.id/.test(serverSource) && /send\(tws, \{ t: 'kicked', code: 'REMOVED'/.test(serverSource),
      'v1.5.3: anfitrião tem botão ✕ nos cards de humanos no lobby e envia removePlayer; servidor valida e notifica o removido com kicked'
    );
    // v1.5.3: engrenagem de áudio não dispara som_ligar.ogg
    assert(
      /\$\('btnSettings'\)\.addEventListener\('click', \(\) => \{\s*\n\s*soundUnlock\(\);\s*\n\s*openAudioModal\(\);\s*\n\s*\}\);/.test(gameJsText) &&
        !/openAudioModal\(\);[^}]{0,80}Sound\.ui\('soundOn'\)/.test(gameJsText),
      'v1.5.3: abrir as configurações de áudio (engrenagem) não toca som_ligar.ogg'
    );
    // v1.5.2: animações do NUKE — círculo vermelho expandindo até o círculo
    // da área, anel interno girando e bomba (PNG) caindo do céu na 2ª metade
    // do pavio, girando até apontar para baixo no impacto (substitui o antigo
    // corpo esférico piscando, drawNukeBody).
    assert(
      /NUKE_AREA_GROW_MS = 650/.test(gameJsText) && /NUKE_FALL_START_MS = FUSE_MS \/ 2/.test(gameJsText) &&
        /NUKE_FALL_MS = FUSE_MS - NUKE_FALL_START_MS/.test(gameJsText) && /NUKE_IMG_URL = 'bombs\/bomba-atomica\.png'/.test(gameJsText) &&
        /NUKE_IMG_NOSE_ANGLE/.test(gameJsText) && /NUKE_IMG_NOSE_LEN/.test(gameJsText) &&
        /function drawNukeFalling\(/.test(gameJsText) && /function drawNukeAreaSpin\(/.test(gameJsText) &&
        /function nukeArtImage\(/.test(gameJsText) && /preloadNukeArt\(\)/.test(gameJsText) &&
        !/drawNukeBody/.test(gameJsText) && !/NUKE_DROP_MS/.test(gameJsText),
      'v1.5.2: cliente substitui o corpo esférico piscando pela bomba PNG caindo e define constantes das novas animações'
    );
    assert(
      /const growT = frozen \? 1 : Math\.min\(1, age \/ NUKE_AREA_GROW_MS\)/.test(gameJsText) &&
        /const grow = 1 - Math\.pow\(1 - growT, 3\)/.test(gameJsText) && /const redR = radius \* grow/.test(gameJsText) &&
        /ctx\.arc\(cx, cy, redR, 0, Math\.PI \* 2\)/.test(gameJsText) && /rgba\(255, 72, 62/.test(gameJsText),
      'v1.5.2: círculo vermelho surge do centro e expande até o raio do círculo tracejado da área (grow 0→1)'
    );
    // v1.5.2 (correção pós-caça-bugs): giro e pulso integrados pela idade do
    // pavio (age), não pelo uptime da página (now) — a velocidade não cresce
    // conforme a aba fica aberta e congela quando a bomba está congelada.
    assert(
      /function drawNukeAreaSpin\(cx, cy, radius, age, urgency, alpha\)/.test(gameJsText) &&
        /const spin = age \* \(0\.0024 \+ \(0\.0007 \* age\) \/ FUSE_MS\)/.test(gameJsText) &&
        /drawNukeAreaSpin\(cx, cy, radius, age, urgency, alpha\)/.test(gameJsText) &&
        /const age = frozen \? FUSE_MS : Math\.max\(0, Math\.min\(FUSE_MS, ageRaw\)\)/.test(gameJsText) &&
        /const pulse = 0\.5 \+ 0\.5 \* Math\.sin\(age \* \(0\.008 \+ \(0\.01 \* age\) \/ FUSE_MS\)\)/.test(gameJsText) &&
        !/spin = now|Math\.sin\(now \* \(0\.008/.test(gameJsText),
      'v1.5.2: anel de arcos e pulso usam a idade do pavio (giro 2,4→3,8 rad/s e pulso 1,27→4,46 Hz), sem depender do uptime da página'
    );
    assert(
      /function drawNukeAreaSpin\([\s\S]*?ctx\.translate\(cx, cy\)[\s\S]*?ctx\.rotate\(spin % \(Math\.PI \* 2\)\)[\s\S]*?ctx\.arc\(0, 0, ringR, a0, a1\)/.test(gameJsText),
      'v1.5.2: anel de arcos do círculo da área gira em volta do centro (ctx.rotate)'
    );
    assert(
      /if \(!frozen && age < NUKE_FALL_START_MS\) return;[\s\S]{0,900}?ctx\.ellipse\(cx, cy \+ 15/.test(gameJsText) &&
        /nx = cx \+ side \* \(1 - t\) \* \(1 - t\)/.test(gameJsText) &&
        /const side = cx > W \/ 2 \? -NUKE_FALL_SIDE : NUKE_FALL_SIDE;/.test(gameJsText) &&
        /const vx = -2 \* side \* \(1 - t\)/.test(gameJsText) &&
        /ny = NUKE_FALL_TOP \+ \(cy - NUKE_FALL_TOP\) \* t \* t/.test(gameJsText) &&
        /dirA = t >= 1 \? Math\.PI \/ 2 : Math\.atan2\(vy, vx\)/.test(gameJsText) &&
        /const rot = dirA - NUKE_IMG_NOSE_ANGLE/.test(gameJsText) &&
        /ctx\.rotate\(rot\)/.test(gameJsText) && /ctx\.drawImage\(img, -S \/ 2, -S \/ 2, S, S\)/.test(gameJsText) &&
        /if \(frozen\) drawFrozenOverlay\(cx, cy - 34, 26, left, now\)/.test(gameJsText),
      'v1.5.2: bomba só aparece no céu (com sombra) na metade do pavio, entra pelo lado mais próximo do alvo, segue trajetória curva e gira até apontar para baixo (π/2) no impacto; congelada o gelo envolve o corpo'
    );
    // v1.5.2.1 (hotfix celular): toque longo não pode cancelar a carga do NUKE;
    // touchstart não-passivo com preventDefault nos botões de bomba +
    // -webkit-touch-callout/-webkit-user-select no CSS.
    // v1.5.3: a etiqueta de texto que ensinava a segurar/lançar o NUKE no
    // celular (::before em body.touch .bomb-btn.nuke-armed) foi removida.
    assert(
      /btn\.addEventListener\('touchstart', \(e\) => \{\s*if \(e\.cancelable\) e\.preventDefault\(\);\s*\}, \{ passive: false \}\);/.test(gameJsText) &&
        /btn\.addEventListener\('pointerdown'/.test(gameJsText) &&
        /btn\.addEventListener\('pointerup'/.test(gameJsText) &&
        /btn\.addEventListener\('pointercancel'/.test(gameJsText) &&
        /btn\.addEventListener\('lostpointercapture'/.test(gameJsText) &&
        /for \(const id of \['touchBomb', 'bombBtn'\]\)/.test(gameJsText),
      'v1.5.2.1: botões de bomba cancelam o touchstart (não-passivo) para o toque longo não abortar a carga do NUKE, mantendo pointerdown/up/cancel'
    );
    const cssNukeMobile = await (await fetch(BASE + '/style.css')).text();
    assert(
      /\.bomb-btn \{[\s\S]*?-webkit-touch-callout: none;[\s\S]*?-webkit-user-drag: none;/.test(cssNukeMobile) &&
        /\.touch-controls \{[\s\S]*?touch-action: none;[\s\S]*?-webkit-touch-callout: none;/.test(cssNukeMobile) &&
        !/body\.touch \.bomb-btn\.nuke-armed::before/.test(cssNukeMobile) &&
        !/segure 0,7 s p\/ lançar/.test(cssNukeMobile) && !/segure 0,45 s p\/ lançar/.test(cssNukeMobile),
      'v1.5.3: CSS do toque mantém o bloqueio de callout/seleção no botão de bomba, mas remove a etiqueta de texto que ensinava a segurar/lançar o NUKE no celular'
    );
    // v1.5.2: arte/ícones próprios dos bots por personagem × dificuldade
    // v1.5.2.4: canvas usa sprites de arena sem fundo de card; lobby/HUD mantêm os ícones
    assert(
      /const BOT_CHAR_IDS = \['robo', 'neve', 'maga', 'lancador'\]/.test(gameJsText) &&
        /arts: \{[\s\S]*?robo: 'bots\/arena\/robo-facil\.svg',[\s\S]*?neve: 'bots\/arena\/neve-facil\.svg',[\s\S]*?maga: 'bots\/arena\/maga-facil\.svg',[\s\S]*?lancador: 'bots\/arena\/lancador-facil\.svg',/.test(gameJsText) &&
        /arts: \{[\s\S]*?robo: 'bots\/arena\/robo-medio\.svg',[\s\S]*?neve: 'bots\/arena\/neve-medio\.svg',[\s\S]*?maga: 'bots\/arena\/maga-medio\.svg',[\s\S]*?lancador: 'bots\/arena\/lancador-medio\.svg',/.test(gameJsText) &&
        /arts: \{[\s\S]*?robo: 'bots\/arena\/robo-dificil\.svg',[\s\S]*?neve: 'bots\/arena\/neve-dificil\.svg',[\s\S]*?maga: 'bots\/arena\/maga-dificil\.svg',[\s\S]*?lancador: 'bots\/arena\/lancador-dificil\.svg',/.test(gameJsText) &&
        /icons: \{[\s\S]*?robo: 'bots\/icons\/robo-facil\.svg', neve: 'bots\/icons\/neve-facil\.svg',[\s\S]*?maga: 'bots\/icons\/maga-facil\.svg',[\s\S]*?lancador: 'bots\/icons\/lancador-facil\.svg',/.test(gameJsText) &&
        /icons: \{[\s\S]*?robo: 'bots\/icons\/robo-medio\.svg', neve: 'bots\/icons\/neve-medio\.svg',[\s\S]*?maga: 'bots\/icons\/maga-medio\.svg',[\s\S]*?lancador: 'bots\/icons\/lancador-medio\.svg',/.test(gameJsText) &&
        /icons: \{[\s\S]*?robo: 'bots\/icons\/robo-dificil\.svg', neve: 'bots\/icons\/neve-dificil\.svg',[\s\S]*?maga: 'bots\/icons\/maga-dificil\.svg',[\s\S]*?lancador: 'bots\/icons\/lancador-dificil\.svg',/.test(gameJsText) &&
        /const botArtUrl = \(lv, ch = 'robo'\) => botLevelInfo\(lv\)\.arts\[botCharKey\(ch\)\]/.test(gameJsText) &&
        /const botIconUrl = \(lv, ch = 'robo'\) => botLevelInfo\(lv\)\.icons\[botCharKey\(ch\)\]/.test(gameJsText),
      'v2: BOT_LEVELS usa sprites sem fundo (bots/arena/*.svg) no canvas e ícones próprios de todos os personagens no lobby/HUD (bots/icons/)'
    );
    for (const ch of ['robo', 'neve', 'maga', 'lancador']) {
      for (const lv of ['facil', 'medio', 'dificil']) {
        const arenaRes = await fetch(BASE + `/bots/arena/${ch}-${lv}.svg`);
        const arenaBody = await arenaRes.text();
        const arenaOk = arenaRes.ok && /image\/svg\+xml/.test(arenaRes.headers.get('content-type') || '') &&
          /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(arenaBody) && /aria-label="[^"]+"/.test(arenaBody) &&
          !/<script|<image|href="http|xlink:href/.test(arenaBody) &&
          !/<circle[^>]*\br="60"/.test(arenaBody) && !/<ellipse[^>]*\brx="60"/.test(arenaBody);
        assert(arenaOk, `v1.5.3: sprite de arena do bot ${ch} ${lv} é SVG 128×128 com width/height explícitos (sem distorção no canvas) e sem fundo circular de card`);
      }
    }
    assert(
      /const art = p\.isBot \? botIconUrl\(p\.botLevel, ci\.id\) : charArtUrl\(p\.char\)/.test(gameJsText) &&
        /p\.bot\s*\?\s*`<img src="\$\{esc\(botIconUrl\(p\.botLevel, ci\.id\)\)\}"/.test(gameJsText) &&
        /let art = p\.bot \? botArtImage\(p\.botLevel, pchar\) : null;/.test(gameJsText) &&
        /if \(!art \|\| !art\.complete \|\| !art\.naturalWidth\) art = charCanvasArtImage\(pchar, facing\);/.test(gameJsText) &&
        /for \(const lv of Object\.keys\(BOT_LEVELS\)\) \{\s*for \(const ch of BOT_CHAR_IDS\) botArtImage\(lv, ch\);/.test(gameJsText),
      'v2: cards/HUD de bots usam o ícone do personagem×dificuldade; no canvas o bot usa o sprite de arena e o humano o sprite direcional'
    );
    // v1.5.0: áudio com estado persistido, barramentos separados e modal de volumes
    assert(
      /AudioState/.test(gameJsText) && /bombarena_audio_v1/.test(gameJsText) && /applyAudio/.test(gameJsText) &&
        /sfxBus/.test(gameJsText) && /musicBus/.test(gameJsText) && /uiBus/.test(gameJsText) &&
        /renderAudioModal/.test(gameJsText) && /toggleAudioMute/.test(gameJsText) &&
        /AudioState\.load\(\);\s*\n\s*updateSoundBtn\(\);\s*\n\s*Sound\.init\(\)/.test(gameJsText),
      'v1.5.0: áudio carrega o estado salvo antes de iniciar o som, com barramentos de efeitos/música/UI e modal de volumes'
    );
    // v1.5.2.4: som_desligar.ogg removido e mudo das faixas sem som_ligar.ogg.
    assert(
      !/soundOff:/.test(gameJsText) && !/som_desligar\.ogg/.test(gameJsText) &&
        /soundOn: 'assets\/audio\/som_ligar\.ogg'/.test(gameJsText) && /soundOn: 0\.65/.test(gameJsText),
      'v1.5.2.4: cliente não mapeia mais som_desligar.ogg (desligar é silencioso) e mantém som_ligar.ogg só no ligar'
    );
    assert(
      /if \(playUi && S\.soundOn\) Sound\.ui\('soundOn'\);/.test(gameJsText) &&
        /function toggleAudioMute\(ch\) \{[\s\S]*?audioChanged\(false\);\s*\n\s*\}/.test(gameJsText),
      'v1.5.2.4: áudio só toca som_ligar.ogg quando o som volta a ligar; botões de mudo das faixas não tocam UI'
    );
    // v1.11: prévia das barras de volume com volume_preview.ogg (uma voz,
    // intervalo mínimo de 100 ms e prévia trailing), sem tick.ogg; faders
    // depois da dinâmica e compressor apenas no barramento de efeitos.
    assert(
      !/previewTick/.test(gameJsText) &&
        /volumePreview:\s*'assets\/audio\/volume_preview\.ogg'/.test(gameJsText) &&
        /const AUDIO_PREVIEW_MIN_GAP = 0\.10;/.test(gameJsText) &&
        /previewLevel\(ch\) \{[\s\S]*?const master = AudioState\.masterTarget\(\);[\s\S]*?const channel = ch === 'music' \? AudioState\.musicTarget\(\) : ch === 'sfx' \? AudioState\.sfxTarget\(\) : 1;[\s\S]*?return cue \* master \* channel;/.test(gameJsText) &&
        /playPreview\(ch\) \{[\s\S]*?src\.buffer = buf;[\s\S]*?src\.connect\(g\);[\s\S]*?g\.connect\(ctx\.destination\);/.test(gameJsText) &&
        /previewVolume\(ch\) \{[\s\S]*?now - this\.previewLastAt >= AUDIO_PREVIEW_MIN_GAP[\s\S]*?this\.previewTimer = setTimeout/.test(gameJsText),
      'v1.11: Sound.previewVolume usa volume_preview.ogg no volume da faixa (fora do compressor), no máximo uma voz a cada 100 ms com prévia trailing; tick.ogg não é mais prévia'
    );
    assert(
      /function setAudioChannel\(ch, value, commit\) \{[\s\S]*?updateAudioRow\(ch\);[\s\S]*?Sound\.applyAudio\(0\.05\);[\s\S]*?Sound\.previewVolume\(ch\);[\s\S]*?scheduleAudioSave\(\);[\s\S]*?if \(commit\) \{[\s\S]*?Sound\.applyAudio\(0\.05, true\);[\s\S]*?flushAudioSave\(\);/.test(gameJsText) &&
        /audioRows\.addEventListener\('input'[\s\S]*?setAudioChannel\(slider\.getAttribute\('data-audio-slider'\), slider\.value, false\)/.test(gameJsText) &&
        /audioRows\.addEventListener\('change'[\s\S]*?setAudioChannel\(slider\.getAttribute\('data-audio-slider'\), slider\.value, true\)/.test(gameJsText) &&
        /AudioState\.save\(\);\s*\n\s*\}, 200\);/.test(gameJsText) &&
        /Ao arrastar uma barra, uma prévia curta toca no volume escolhido/.test(htmlText) && !/Cada passo da barra toca um tique/.test(htmlText),
      'v1.11: barras de volume coalescem o áudio por frame, adiam a persistência no arrasto, tocam a prévia curta e aplicam/gravam de verdade no change; modal não fala mais em tique'
    );
    assert(
      /const MASTER_GAIN = 0\.85;/.test(gameJsText) &&
        /masterTarget\(\) \{\s*if \(!S\.soundOn\) return 0;\s*return this\.master \/ 100;/.test(gameJsText) &&
        /const sfxTrim = ctx\.createGain\(\);\s*sfxTrim\.gain\.value = MASTER_GAIN;[\s\S]*?const comp = ctx\.createDynamicsCompressor\(\);[\s\S]*?sfxTrim\.connect\(comp\);[\s\S]*?sfxFader\.connect\(master\);/.test(gameJsText) &&
        /const music = ctx\.createGain\(\);[\s\S]*?const musicTrim = ctx\.createGain\(\);\s*musicTrim\.gain\.value = MASTER_GAIN;\s*music\.connect\(musicTrim\);\s*musicTrim\.connect\(master\);/.test(gameJsText) &&
        /rampParam\(param, value, dur\) \{[\s\S]*?cancelAndHoldAtTime\(t\)[\s\S]*?linearRampToValueAtTime\(v, t \+ d\);/.test(gameJsText) &&
        /applyAudio\(tau, immediate\) \{[\s\S]*?if \(immediate\) \{[\s\S]*?this\.flushAudio\(d\);[\s\S]*?requestAnimationFrame\(run\)/.test(gameJsText),
      'v1.11: compressor só no sfxBus depois do trim fixo 0.85; faders do usuário (geral/música/efeitos) depois da dinâmica; masterTarget = master/100; rampas ancoradas com cancelAndHoldAtTime e applyAudio coalescido por rAF'
    );
    assert(
      /Sound\.mapFrame\(turningOff \? 'water' : 'fire'\)/.test(gameJsText) &&
        /if \(cancel && wasAnim\) Sound\.stopCue\('mapFrame', 0\.06\)/.test(gameJsText) &&
        /Sound\.selTime\(\)/.test(gameJsText) && /Sound\.selChar\(id\)/.test(gameJsText) &&
        /Sound\.selMap\(nextId\)/.test(gameJsText) && /Sound\.selRoom\(vis\)/.test(gameJsText) &&
        /Sound\.selBot\(lv\)/.test(gameJsText) && /Sound\.selTab\(\)/.test(gameJsText) &&
        /Sound\.selPill\(\)/.test(gameJsText) && /Sound\.selToggle\(e\.target\.checked\)/.test(gameJsText) &&
        /Sound\.uiConfirm\(\)/.test(gameJsText) && /Sound\.selUnavailable\(\)/.test(gameJsText) &&
        /mapFrame\(kind\) \{\s*return this\.cue\(kind === 'water' \? 'waterFrame' : 'fireFrame', 'mapFrame'\);/.test(gameJsText) &&
        /selChar\(id\) \{[\s\S]*?selCharNeve[\s\S]*?selCharMaga[\s\S]*?selCharLancador[\s\S]*?selCharRobo/.test(gameJsText) &&
        /selMap\(id\) \{\s*return this\.cue\(cleanMapId\(id\) === 'campos-gramados' \? 'selMapMeadow' : cleanMapId\(id\) === 'laboratorio-abandonado' \? 'selMapLab' : 'selMapVoltaic', 'selMap'\);/.test(gameJsText) &&
        /selRoom\(\) \{\s*return this\.cue\('selRoom', 'selRoom'\);/.test(gameJsText) &&
        /selBot\(level\) \{[\s\S]*?selBotEasy[\s\S]*?selBotHard[\s\S]*?selBotMedium/.test(gameJsText),
      'v1.11: fogo/água da moldura com cancelamento por fade; cues únicos por grupo para personagem, mapa, sala, bot, aba, pílula, toggle, tempo, confirmar e indisponível'
    );
    // v1.5.1: VFX de buffs e contorno automático de qualquer borda de bloco
    // (sem a restrição de "só perto da borda da arena"), pixel a pixel, com
    // exceção para a bomba congelada pelo Toque Congelante.
    assert(
      /drawPlayerBuffs/.test(gameJsText) && /function cornerSlideLocal/.test(gameJsText) &&
        !/nearArenaEdge/.test(gameJsText) && !/CORNER_EDGE_MARGIN/.test(gameJsText) && !/cornerBlockedByBomb/.test(gameJsText) &&
        /function cornerBlockedByFrozenBomb/.test(gameJsText) &&
        /if \(cornerBlockedByFrozenBomb\(snap, x, y, vx, vy\)\) return null/.test(gameJsText) &&
        /if \(!b\.frozen\) continue/.test(gameJsText) && /const probeStep = 1/.test(gameJsText),
      'v1.5.1: VFX de buffs no personagem e cliente contorna a borda de qualquer bloco (sonda 1 px) exceto bomba congelada'
    );
    // Contorno só na quina: no teclado, folga perpendicular <= 20 px desvia
    // e > 20 px para. No joystick do celular, o limite cai para 6 px.
    {
      const cornerFnSrc = (gameJsText.match(/function cornerSlideLocal\([^)]*\) \{[\s\S]*?\n  \}/) || [''])[0];
      const cT = 48, cHalf = 13, cCols = 6, cRows = 3, cW = cCols * cT, cH = cRows * cT;
      const cMap = ['000000', '001000', '000000']; // bloco isolado em (2,1)
      const cNoBomb = () => false;
      const cCan = (snap, x, y) => {
        if (x < cHalf || y < cHalf || x > cW - cHalf || y > cH - cHalf) return false;
        const l = Math.floor((x - cHalf) / cT), r = Math.floor((x + cHalf - 0.001) / cT);
        const t = Math.floor((y - cHalf) / cT), b = Math.floor((y + cHalf - 0.001) / cT);
        for (let cy = t; cy <= b; cy++) for (let cx = l; cx <= r; cx++) {
          if (cx < 0 || cy < 0 || cx >= cCols || cy >= cRows) return false;
          if (cMap[cy][cx] !== '0') return false;
        }
        return true;
      };
      const cS = { touchPointers: new Map() };
      const cornerSlide = cornerFnSrc ? new Function('TILE', 'HALF', 'canOccupyLocal', 'cornerBlockedByFrozenBomb', 'S', 'CORNER_SLIDE_MAX', 'CORNER_SLIDE_MAX_TOUCH', cornerFnSrc + '\nreturn cornerSlideLocal;')(cT, cHalf, cCan, cNoBomb, cS, 20, 6) : null;
      const snap = { map: cMap.join(''), bombs: [] };
      const grazing = cornerSlide ? cornerSlide(snap, 83, 40, 1, 0, 1.5, new Set()) : null;
      const edge = cornerSlide ? cornerSlide(snap, 83, 55, 1, 0, 1.5, new Set()) : null;
      const front = cornerSlide ? cornerSlide(snap, 83, 56, 1, 0, 1.5, new Set()) : null;
      cS.touchPointers.set('joy', { x: 1, y: 0, mag: 1 });
      const touchEdge = cornerSlide ? cornerSlide(snap, 83, 41, 1, 0, 1.5, new Set()) : null;
      const touchFront = cornerSlide ? cornerSlide(snap, 83, 42, 1, 0, 1.5, new Set()) : null;
      assert(cornerSlide && grazing && grazing.x === 83 && Math.abs(grazing.y - 38.5) < 1e-9 &&
        edge && edge.x === 83 && Math.abs(edge.y - 53.5) < 1e-9 && !front &&
        touchEdge && touchEdge.x === 83 && Math.abs(touchEdge.y - 39.5) < 1e-9 && !touchFront,
        'contorno automático só na quina: teclado desvia com folga 5 px e 20 px (21 px para); joystick do celular só com folga 6 px (7 px para)');
    }
    // v1.5.1: troca de lugar — alerta suave próprio no pedido, som de troca de
    // personagem ao concluir e notificação em vez de modal
    assert(
      /swapAlert: 'assets\/audio\/alerta_troca\.ogg'/.test(gameJsText) && /swapAlert: 0\.5/.test(gameJsText) &&
        /swapAlert\(\) \{ this\.play\('swapAlert'\); \}/.test(gameJsText) &&
        /else if \(msg\.t === 'swapRequest'\) \{\s*Sound\.swapAlert\(\);\s*openSwapNotice\(msg\);/.test(gameJsText) &&
        !/else if \(msg\.t === 'swapRequest'\) \{[\s\S]{0,120}?Sound\.tick\(\)/.test(gameJsText) &&
        /Sound\.tick\(\)/.test(gameJsText),
      'v1.5.1: swapRequest toca o alerta suave alerta_troca.ogg (sem o bipe duplo do tick) e abre a notificação; tick segue nos outros avisos'
    );
    assert(
      /else if \(msg\.t === 'swapDone'\) \{[\s\S]*?closeSwapNotice\(null\);\s*\/\/ v1\.5\.1:[\s\S]*?Sound\.charSelect\(\);/.test(gameJsText) &&
        /else if \(msg\.t === 'slotMoved'\) \{\s*Sound\.charSelect\(\);/.test(gameJsText),
      'v1.5.1: troca de lugar com vaga ocupada (bot/outro jogador) concluída toca o som de troca de personagem'
    );
    assert(
      /function openSwapNotice\(msg\)/.test(gameJsText) && /function closeSwapNotice\(accept\)/.test(gameJsText) &&
        /const notice = \$\('swapNotice'\);\s*\n\s*if \(notice\) notice\.classList\.remove\('hidden'\);/.test(gameJsText) &&
        !/swapModal/.test(gameJsText) && !/fitModalToViewport\(notice\)/.test(gameJsText) &&
        /\$\('btnSwapAccept'\)\.addEventListener\('click',[\s\S]{0,140}?closeSwapNotice\(true\)/.test(gameJsText) &&
        /\$\('btnSwapDecline'\)\.addEventListener\('click',[\s\S]{0,140}?closeSwapNotice\(false\)/.test(gameJsText) &&
        /\$\('btnSwapClose'\)\.addEventListener\('click',[\s\S]{0,100}?closeSwapNotice\(false\)/.test(gameJsText),
      'v1.5.1: pedido de troca usa a notificação flutuante (swapNotice) sem modal de bloqueio, com Aceitar/Recusar/Fechar'
    );
    const swapAlertRes = await fetch(BASE + '/assets/audio/alerta_troca.ogg');
    const swapAlertBody = await swapAlertRes.arrayBuffer();
    assert(
      swapAlertRes.ok && /audio\/ogg/.test(swapAlertRes.headers.get('content-type') || '') && swapAlertBody.byteLength > 3000 &&
        Buffer.from(swapAlertBody).slice(0, 4).toString() === 'OggS',
      'v1.6.0: servidor entrega o novo som de alerta em assets/audio/alerta_troca.ogg (OGG Vorbis)'
    );
    const swapAlertLegacy = await fetch(BASE + '/sons/alerta_troca.ogg');
    assert(swapAlertLegacy.ok && /audio\/ogg/.test(swapAlertLegacy.headers.get('content-type') || ''), 'alias legado /sons/*.ogg continua servindo o áudio movido');
    await swapAlertLegacy.arrayBuffer();
    // v1.5.0: coleta do NUKE reaproveita o som de pickup de +bomba
    assert(
      /pickup\(kind\)\s*\{[\s\S]*?kind === 'n' \? 'pickup_b'/.test(gameJsText),
      'v1.5.0: coleta do NUKE toca o som pickup_b'
    );
    const cssTextMain = await (await fetch(BASE + '/style.css')).text();
    assert(/\.bomb-hint\s*\{[^}]*user-select:\s*none/.test(cssTextMain) && /\.bot-picks\s*\{/.test(cssTextMain), 'CSS bloqueia seleção no texto de plantar bomba e estiliza o seletor de bot');
    assert(
      /\.char-options\s*\{/.test(cssTextMain) && /\.slot\.filled\.drop-hover\s*\{/.test(cssTextMain) && /\.ability-btn\s*\{/.test(cssTextMain) &&
        /\.swap-notice\s*\{[^}]*position:\s*fixed[^}]*top:\s*74px[^}]*right:\s*16px[^}]*z-index:\s*var\(--z-notice\)/.test(cssTextMain) &&
        /\.swap-notice\.hidden\s*\{[^}]*display:\s*none/.test(cssTextMain) && /\.swap-notice-actions/.test(cssTextMain) &&
        !/\.swap-card/.test(cssTextMain) && !/\.swap-ico/.test(cssTextMain),
      'v1.5.1: CSS estiliza seletor de personagem, card ocupado, habilidade e a notificação flutuante de troca no canto superior direito (sem modal)'
    );
    assert(
      /\.slot-name\s*\{[^}]*display:\s*flex/.test(cssTextMain) && /\.slot-name-txt\s*\{[^}]*text-overflow:\s*ellipsis/.test(cssTextMain) &&
        /\.slot-crown\s*\{[^}]*display:\s*inline-flex/.test(cssTextMain) && /\.slot-crown \.crown-ico\s*\{[^}]*width:\s*16px/.test(cssTextMain) &&
        !/\.tag\.host\.crown/.test(cssTextMain),
      'v1.5.1: CSS da coroa inline ao lado do nome (slot-name flex + slot-name-txt com ellipsis + slot-crown), sem etiqueta de coroa'
    );
    assert(
      /\.bot-pick\.active/.test(cssTextMain) && /button\.slot-bot-icon/.test(cssTextMain) && /button\.slot-bot-icon:hover/.test(cssTextMain),
      'v1.4.2.6: CSS estiliza o ícone do bot clicável e a dificuldade atual no seletor'
    );
    assert(
      /\.slot\.draggable\s*\{/.test(cssTextMain) && /\.slot-drag-ghost\s*\{/.test(cssTextMain) && /\.slot\.empty\.drop-hover\s*\{/.test(cssTextMain) &&
        /\.slot\.filled\.drop-ready\s*\{/.test(cssTextMain) && !/\.slot\.swap-target\s*\{/.test(cssTextMain) && !/\.slot-swap-ico\s*\{/.test(cssTextMain),
      'v1.4.2: CSS estiliza o arraste em vagas livres e ocupadas (sem botão ⇄ de troca)'
    );
    assert(
      /body\.touch\s*\{[^}]*position:\s*fixed[^}]*overflow:\s*hidden/.test(cssTextMain) &&
        /body\.touch #app\s*\{[^}]*height:\s*100dvh[^}]*overflow:\s*hidden/.test(cssTextMain) &&
        /body\.touch main\s*\{[^}]*min-height:\s*0/.test(cssTextMain),
      'v1.4.2: no celular a página fica travada na tela (position fixed, 100dvh, overflow hidden)'
    );
    assert(
      /body\.touch #screen-menu\s*\{[^}]*justify-content:\s*center/.test(cssTextMain) &&
        /@media \(orientation: portrait\)[\s\S]*?body\.touch \.menu-choice\s*\{[^}]*display:\s*grid/.test(cssTextMain) &&
        /@media \(orientation: landscape\)[\s\S]*?body\.touch \.menu-choices\s*\{[^}]*grid-template-columns:\s*repeat\(2/.test(cssTextMain),
      'v1.4.2: página inicial cabe inteira sem rolagem (cartões compactos em pé e lado a lado deitado)'
    );
    assert(
      /body\.touch #screen-lobby\s*\{[^}]*overflow-y:\s*auto/.test(cssTextMain) &&
        /body\.touch #screen-game\s*\{[^}]*padding/.test(cssTextMain) &&
        /body\.touch \.arena-shell\s*\{[^}]*--arena-chrome/.test(cssTextMain) &&
        /body\.touch \.topbar\s*\{[^}]*padding/.test(cssTextMain),
      'v1.4.2: partida no toque usa arena por --arena-chrome e topbar compacta; lobby rola só por dentro'
    );
    assert(
      /body\.touch\[data-screen="game"\] \.brand-text\s*\{\s*display:\s*none/.test(cssTextMain) &&
        /body\.touch\s*\.name-chip-ico,\s*body\.touch\s*\.name-chip-edit\s*\{\s*display:\s*none/.test(cssTextMain) &&
        /@media \(max-width: 420px\)[\s\S]*?body\.touch\s*\.brand-text\s*\{\s*display:\s*none/.test(cssTextMain),
      'v1.4.2: topbar do celular encolhe o suficiente para o botão de tela cheia nunca sair da tela'
    );
    assert(
      /\.icon-btn\.is-fullscreen \.fs-ico\.fs-enter\s*\{\s*display:\s*none/.test(cssTextMain) &&
        /\.icon-btn\.is-fullscreen \.fs-ico\.fs-exit\s*\{\s*display:\s*block/.test(cssTextMain),
      'v1.4.2: em tela cheia o CSS troca o SVG de entrar pelo de sair (ícone de saída visível no celular)'
    );
    // v1.5.0: ícones centralizados, layout de toque (retrato/paisagem), anel de carga do NUKE, áudio e cards
    assert(
      /\.icon-btn\s*\{[^}]*padding:\s*0;[^}]*display:\s*grid;[^}]*place-items:\s*center/.test(cssTextMain),
      'v1.5.0: ícones da topbar centralizam o SVG com padding 0 e grid/place-items center'
    );
    assert(
      /body\.touch #screen-game\.active \.touch-controls\s*\{[^}]*margin:\s*auto auto/.test(cssTextMain) &&
        /body\.touch #screen-game \.game-layout\s*\{[^}]*flex:\s*0 1 auto/.test(cssTextMain),
      'v1.5.0: no toque em retrato os controles ficam centralizados no espaço restante do layout'
    );
    assert(
      /body\.touch #screen-game\.active #joystick\s*\{\s*transform:\s*translateY\(20px\)/.test(cssTextMain) &&
        /touch-ability-wrap[^}]*translateY\(-9px\)/.test(cssTextMain),
      'v1.5.0: no toque em paisagem o joystick desce ~20px e o botão de habilidade sobe'
    );
    assert(
      /@media \(orientation: landscape\)[\s\S]*?body\.touch #screen-game\.active \.touch-actions\s*\{[^}]*flex-direction:\s*row[^}]*justify-content:\s*flex-end/.test(cssTextMain) &&
        /body\.touch #screen-game\.active \.touch-actions > \.touch-ability-wrap\s*\{[^}]*margin-left:\s*0[^}]*margin-right:\s*0/.test(cssTextMain),
      'v1.5.1.1: em paisagem a habilidade fica agrupada com a bomba à direita, sem flutuar sobre a arena'
    );
    assert(
      /let gutter = 0;/.test(gameJsText) && /rightClusterLeft/.test(gameJsText) &&
        /screenEl\.style\.setProperty\('--touch-gutter', gutterVal\)/.test(gameJsText) &&
        /body\.touch #screen-game\.active \.arena-shell\s*\{[^}]*calc\(100vw - var\(--touch-gutter, 0px\)\)/.test(cssTextMain),
      'v1.5.1.1: em paisagem a arena desconta a faixa ocupada pelos controles (--touch-gutter) e nunca fica embaixo dos botões'
    );
    assert(
      /\.touch-actions\s*\{[^}]*flex-direction:\s*column[^}]*width:\s*calc\(/.test(cssTextMain) &&
        /orientation: landscape\)[\s\S]*?\.touch-actions\s*\{[^}]*flex-direction:\s*row/.test(cssTextMain),
      'v1.5.0: ações de toque em coluna no retrato (barra diagonal) e em linha na paisagem'
    );
    assert(
      /\.bomb-btn::after/.test(cssTextMain) && /conic-gradient/.test(cssTextMain) && /var\(--charge/.test(cssTextMain) &&
        /\.bomb-btn\.charging::after\s*\{\s*opacity:\s*1/.test(cssTextMain) && /\.bomb-btn\.nuke-armed/.test(cssTextMain),
      'v1.5.0: anel de carga horário no botão de bomba (conic-gradient com --charge) e ícone armado do NUKE'
    );
    assert(
      /\.audio-row\s*\{/.test(cssTextMain) && /\.audio-mute\s*\{/.test(cssTextMain) && /\.audio-slider\s*\{/.test(cssTextMain) &&
        /\.chip-crown\s*\{/.test(cssTextMain) && /\.chip-status\.alive/.test(cssTextMain) && /\.chip-status\.dead/.test(cssTextMain) &&
        /\.chip-status\.wait/.test(cssTextMain) && !/\.chip-tags/.test(cssTextMain) && !/\.chip-stats/.test(cssTextMain) &&
        !/\.room-state/.test(cssTextMain),
      'v1.5.0: CSS do modal de áudio e dos cards (coroa e estado vivo/eliminado/aguardando) sem indicadores de power-ups'
    );
    const manRes = await fetch(BASE + '/manifest.webmanifest');
    assert(manRes.ok && /manifest\+json/.test(manRes.headers.get('content-type') || ''), 'manifest é servido como application/manifest+json');
    const man = await manRes.json();
    assert(man.display === 'fullscreen' && man.short_name === 'Bombarena', 'manifest abre em tela cheia');
    const iconsOk = [];
    for (const ic of man.icons) {
      const r = await fetch(BASE + '/' + ic.src);
      iconsOk.push(r.ok && (r.headers.get('content-type') || '') === 'image/png');
    }
    assert(iconsOk.length >= 2 && iconsOk.every(Boolean), 'ícones PNG do manifest são servidos');
    const touchIcon = await fetch(BASE + '/apple-touch-icon.png');
    assert(touchIcon.ok, 'apple-touch-icon é servido (Adicionar à Tela de Início no iPhone)');
    const oggRes = await fetch(BASE + '/assets/audio/bombarena_partida.ogg');
    const oggBody = await oggRes.arrayBuffer();
    assert(
      oggRes.ok && /audio\/ogg/.test(oggRes.headers.get('content-type') || '') && oggBody.byteLength > 100000,
      'música e efeitos OGG são servidos como audio/ogg em assets/audio'
    );
    const sonsDir = path.join(__dirname, '..', 'public', 'assets', 'audio');
    const sonFiles = fs.readdirSync(sonsDir).filter((f) => f.endsWith('.ogg'));
    const novosOggs = [
      'fogo_moldura.ogg', 'agua_moldura.ogg',
      'sel_personagem_robo.ogg', 'sel_personagem_neve.ogg', 'sel_personagem_maga.ogg', 'sel_personagem_lancador.ogg',
      'sel_mapa_arena_voltaica.ogg', 'sel_mapa_campos_gramados.ogg', 'sel_mapa_laboratorio.ogg',
      'bombarena_laboratorio_abandonado.ogg', 'nevasca_loop.ogg', 'nevasca_chegando.ogg', 'porta_lab_fechar.ogg',
      'laboratorio_energia_cair.ogg', 'laboratorio_energia_voltar.ogg',
      'sel_sala.ogg',
      'sel_bot_facil.ogg', 'sel_bot_medio.ogg', 'sel_bot_dificil.ogg',
      'sel_aba.ogg', 'sel_pilula.ogg', 'sel_toggle_on.ogg', 'sel_toggle_off.ogg', 'sel_tempo.ogg',
      'ui_confirmar.ogg', 'sel_indisponivel.ogg', 'volume_preview.ogg',
      'bombarena_arena_voltaica.ogg',
    ];
    let sonsOk = sonFiles.length === 53 && novosOggs.every((f) => sonFiles.includes(f)) &&
      sonFiles.includes('alerta_troca.ogg') && sonFiles.includes('tick.ogg') &&
      sonFiles.includes('som_ligar.ogg') && !sonFiles.includes('som_desligar.ogg') &&
      sonFiles.includes('raio_atingir.ogg') && sonFiles.includes('trovao.ogg') &&
      sonFiles.includes('rajada_vento.ogg') &&
      sonFiles.includes('bombarena_campos_gramados.ogg');
    for (const f of sonFiles) {
      const r = await fetch(BASE + '/assets/audio/' + encodeURIComponent(f));
      if (!r.ok || !/audio\/ogg/.test(r.headers.get('content-type') || '')) sonsOk = false;
      await r.arrayBuffer();
    }
    assert(sonsOk, 'os 53 OGG de public/assets/audio (com sel_sala.ogg único para Pública, Código e Privada, e trilha/nevasca/chegada/SFX do Laboratório Abandonado) ficam disponíveis em /assets/audio/*.ogg');
    // Trilha própria de Campos Gramados ("Brisa entre Flores"): OGG Vorbis
    // 44,1 kHz estéreo com 48 compassos a 108 BPM = 4 704 000 amostras exatas
    // (106,667 s em loop perfeito). O header de identificação Vorbis traz
    // canais/taxa e a última página Ogg traz a posição de granulo final.
    const meadowOggRes = await fetch(BASE + '/assets/audio/bombarena_campos_gramados.ogg');
    const meadowOggBody = Buffer.from(await meadowOggRes.arrayBuffer());
    const meadowHdr = meadowOggRes.ok && /audio\/ogg/.test(meadowOggRes.headers.get('content-type') || '') &&
      meadowOggBody.length > 1000000 && meadowOggBody.toString('latin1', 0, 4) === 'OggS';
    let meadowRate = 0, meadowCh = 0, meadowLastGranule = -1, meadowEnd = -1;
    if (meadowHdr) {
      const idOff = 27 + meadowOggBody[26];
      meadowCh = meadowOggBody[idOff + 11];
      meadowRate = meadowOggBody.readUInt32LE(idOff + 12);
      for (let off = 0; off + 27 <= meadowOggBody.length; ) {
        if (meadowOggBody.toString('latin1', off, off + 4) !== 'OggS') break;
        const nseg = meadowOggBody[off + 26];
        let lac = 0;
        for (let i = 0; i < nseg; i++) lac += meadowOggBody[off + 27 + i];
        meadowLastGranule = Number(meadowOggBody.readBigInt64LE(off + 6));
        off += 27 + nseg + lac;
        meadowEnd = off;
      }
    }
    assert(
      meadowHdr && meadowCh === 2 && meadowRate === 44100 && meadowEnd === meadowOggBody.length &&
        meadowLastGranule === (48 * 4 * 60 * 44100) / 108,
      'trilha própria de Campos Gramados (bombarena_campos_gramados.ogg): OGG Vorbis 44,1 kHz estéreo com 48 compassos a 108 BPM = 4 704 000 amostras (106,667 s), header OggS e páginas íntegras até o fim'
    );
    // Trilha própria da Arena Voltaica ("Tempestade Âmbar"): OGG Vorbis 44,1 kHz
    // estéreo com 60 compassos a 135 BPM = 4 704 000 amostras exatas (106,667 s
    // em loop perfeito), mesma duração da trilha de Campos Gramados.
    const voltaicOggRes = await fetch(BASE + '/assets/audio/bombarena_arena_voltaica.ogg');
    const voltaicOggBody = Buffer.from(await voltaicOggRes.arrayBuffer());
    const voltaicHdr = voltaicOggRes.ok && /audio\/ogg/.test(voltaicOggRes.headers.get('content-type') || '') &&
      voltaicOggBody.length > 1000000 && voltaicOggBody.toString('latin1', 0, 4) === 'OggS';
    let voltaicRate = 0, voltaicCh = 0, voltaicLastGranule = -1, voltaicEnd = -1;
    if (voltaicHdr) {
      const idOff = 27 + voltaicOggBody[26];
      voltaicCh = voltaicOggBody[idOff + 11];
      voltaicRate = voltaicOggBody.readUInt32LE(idOff + 12);
      for (let off = 0; off + 27 <= voltaicOggBody.length; ) {
        if (voltaicOggBody.toString('latin1', off, off + 4) !== 'OggS') break;
        const nseg = voltaicOggBody[off + 26];
        let lac = 0;
        for (let i = 0; i < nseg; i++) lac += voltaicOggBody[off + 27 + i];
        voltaicLastGranule = Number(voltaicOggBody.readBigInt64LE(off + 6));
        off += 27 + nseg + lac;
        voltaicEnd = off;
      }
    }
    const voltaicSong = path.join(__dirname, '..', 'sons', 'fontes', 'arena_voltaica.song');
    const voltaicGen = path.join(__dirname, '..', 'sons', 'fontes', 'gerar_musica_voltaica.py');
    const voltaicSongText = fs.existsSync(voltaicSong) ? fs.readFileSync(voltaicSong, 'utf8') : '';
    assert(
      voltaicHdr && voltaicCh === 2 && voltaicRate === 44100 && voltaicEnd === voltaicOggBody.length &&
        voltaicLastGranule === (60 * 4 * 60 * 44100) / 135 &&
        fs.existsSync(voltaicGen) && /title:\s*BombArena - Arena Voltaica/.test(voltaicSongText) &&
        /bpm:\s*135/.test(voltaicSongText),
      'trilha própria da Arena Voltaica (bombarena_arena_voltaica.ogg): OGG Vorbis 44,1 kHz estéreo com 60 compassos a 135 BPM = 4 704 000 amostras (106,667 s), páginas íntegras, score e gerador reproduzível em sons/fontes/'
    );
    // Prévia de volume: mono, 44,1 kHz, 60 ms (2 646 amostras), pico ~−12 dBFS.
    const previewOggRes = await fetch(BASE + '/assets/audio/volume_preview.ogg');
    const previewOggBody = Buffer.from(await previewOggRes.arrayBuffer());
    let previewCh = 0, previewRate = 0, previewGranule = -1;
    if (previewOggRes.ok && previewOggBody.toString('latin1', 0, 4) === 'OggS') {
      const idOff = 27 + previewOggBody[26];
      previewCh = previewOggBody[idOff + 11];
      previewRate = previewOggBody.readUInt32LE(idOff + 12);
      for (let off = 0; off + 27 <= previewOggBody.length; ) {
        if (previewOggBody.toString('latin1', off, off + 4) !== 'OggS') break;
        const nseg = previewOggBody[off + 26];
        let lac = 0;
        for (let i = 0; i < nseg; i++) lac += previewOggBody[off + 27 + i];
        previewGranule = Number(previewOggBody.readBigInt64LE(off + 6));
        off += 27 + nseg + lac;
      }
    }
    assert(
      previewOggRes.ok && previewCh === 1 && previewRate === 44100 && previewGranule === 2646,
      'prévia de volume (volume_preview.ogg): OGG Vorbis 44,1 kHz mono de 60 ms (2 646 amostras)'
    );
    // v1.9: ventania da Rajada de Vento (Campos Gramados) — OGG próprio em
    // loop exato de 5,0 s (220 500 amostras, 44,1 kHz mono, Vorbis), fonte
    // reprodutível em sons/fontes/gerar_rajada_vento.py e integração presa ao
    // estado da rajada (event.gust.active/left/durationMs/power).
    const gustOggRes = await fetch(BASE + '/assets/audio/rajada_vento.ogg');
    const gustOggBody = Buffer.from(await gustOggRes.arrayBuffer());
    const gustHdrOk = gustOggRes.ok && /audio\/ogg/.test(gustOggRes.headers.get('content-type') || '') &&
      gustOggBody.length > 20000 && gustOggBody.toString('latin1', 0, 4) === 'OggS';
    let gustCh = 0, gustRate = 0, gustLastGranule = -1, gustEnd = -1, gustVorbis = false;
    if (gustHdrOk) {
      const idOff = 27 + gustOggBody[26];
      gustCh = gustOggBody[idOff + 11];
      gustRate = gustOggBody.readUInt32LE(idOff + 12);
      gustVorbis = gustOggBody[idOff] === 1 && gustOggBody.toString('latin1', idOff + 1, idOff + 7) === 'vorbis';
      for (let off = 0; off + 27 <= gustOggBody.length; ) {
        if (gustOggBody.toString('latin1', off, off + 4) !== 'OggS') break;
        const nseg = gustOggBody[off + 26];
        let lac = 0;
        for (let i = 0; i < nseg; i++) lac += gustOggBody[off + 27 + i];
        gustLastGranule = Number(gustOggBody.readBigInt64LE(off + 6));
        off += 27 + nseg + lac;
        gustEnd = off;
      }
    }
    assert(
      gustHdrOk && gustVorbis && gustCh === 1 && gustRate === 44100 && gustEnd === gustOggBody.length &&
        gustLastGranule === 5 * 44100,
      'v1.9: rajada_vento.ogg é servido em /assets/audio como OGG Vorbis 44,1 kHz mono, loop exato de 5,0 s (220 500 amostras), header OggS/Vorbis e páginas íntegras até o fim'
    );
    const gerarVentoPath = path.join(__dirname, '..', 'sons', 'fontes', 'gerar_rajada_vento.py');
    const gerarVentoSrc = fs.existsSync(gerarVentoPath) ? fs.readFileSync(gerarVentoPath, 'utf8') : '';
    assert(
      /def sintetizar\(\)/.test(gerarVentoSrc) && /def gerar_rajada_vento\(wav=False\)/.test(gerarVentoSrc) &&
        /OUT_OGG = ROOT \/ "public" \/ "assets" \/ "audio" \/ "rajada_vento\.ogg"/.test(gerarVentoSrc) &&
        /--wav/.test(gerarVentoSrc) && /LOOP_SECONDS = 5\.0/.test(gerarVentoSrc),
      'v1.9: fonte reprodutível da ventania em sons/fontes/gerar_rajada_vento.py (sintetizar() + gerar_rajada_vento() → public/assets/audio/rajada_vento.ogg, loop de 5,0 s)'
    );
    assert(
      /gust:\s*'assets\/audio\/rajada_vento\.ogg'/.test(gameJsText) &&
        /gust:\s*0\.6,/.test(gameJsText) &&
        /function gustAudioTarget\(now\) \{\s*if \(typeof document !== 'undefined' && document\.hidden\) return 0;\s*const snap = S\.snap;\s*if \(S\.screen !== 'game' \|\| !snap \|\| snap\.phase !== 'playing'\) return 0;\s*const g = snap\.event && snap\.event\.gust;\s*if \(!g \|\| !g\.active\) return 0;\s*const elapsed = Math\.max\(0, now - S\.snapAt\);\s*const rem = \(g\.left \|\| 0\) - elapsed;\s*if \(rem <= 0\) return 0;[\s\S]*?return gustEnv\(age, dur\) \* \(0\.55 \+ 0\.45 \* power\);/.test(gameJsText) &&
        /Sound\.setGust\(gustAudioTarget\(now\)\);/.test(gameJsText) &&
        /setGust\(level\) \{[\s\S]*?AudioState\.sfxAudible\(\)[\s\S]*?src\.loop = true;[\s\S]*?g\.connect\(this\.sfxBus \|\| this\.master\);[\s\S]*?g\.setTargetAtTime\(this\.gustGain\(lvl\), t, 0\.07\);/.test(gameJsText) &&
        /stopAllLoops\(fade\) \{\s*this\.stopMusic\(fade\);\s*this\.stopVictory\(fade\);\s*this\.stopDefeat\(fade\);\s*this\.stopGust\(fade\);\s*this\.stopBlizzard\(fade\);\s*\}/.test(gameJsText) &&
        /if \(name === 'gust' && this\.gustWanted && !this\.gustNode\) this\.setGust\(this\.gustLevel\);/.test(gameJsText) &&
        /document\.addEventListener\('visibilitychange', \(\) => \{\s*if \(document\.hidden\) \{\s*releaseAllInputs\(\);(?:\s*\/\/[^\n]*)*\s*Sound\.setGust\(0\);/.test(gameJsText),
      'v1.9: ventania da Rajada de Vento no cliente — SOUND_FILES/SOUND_GAIN.gust (rajada_vento.ogg, ganho 0.6), gustAudioTarget lê event.gust.active/left/durationMs/power e zera fora de playing/aba oculta, o loop único fica no sfxBus (respeita volumes/mudo), setGust é chamado todo quadro, stopAllLoops para o som e visibilitychange silencia a aba oculta'
    );
    {
      // Unidade: gustAudioTarget (potência × envelope, estados que zeram) e
      // Sound.setGust/stopGust (no máximo um nó, reaproveitado no fade, sem
      // tocar com SFX mudo). Extrai os métodos reais do public/game.js.
      const gustSrc = (gameJsText.match(/function gustAudioTarget\(now\) \{[\s\S]*?\n  \}/) || [''])[0];
      const gustTarget = (Sobj, hidden, now) => {
        try {
          return new Function('S', 'gustEnv', 'document', gustSrc + '\nreturn gustAudioTarget;')(
            Sobj, (age, dur) => (dur > 0 ? 0.5 : 0), { hidden }
          )(now);
        } catch (_) {
          return null;
        }
      };
      const gSnap = (active, left, dur, power, phase) => ({
        phase: phase || 'playing', event: { gust: { active, left, durationMs: dur, power } },
      });
      const targetOk = !!gustSrc &&
        gustTarget({ screen: 'game', snap: gSnap(true, 2000, 3000, 1), snapAt: 1000 }, false, 1500) === 0.5 &&
        Math.abs(gustTarget({ screen: 'game', snap: gSnap(true, 2000, 3000, 0), snapAt: 1000 }, false, 1500) - 0.5 * 0.55) < 1e-9 &&
        gustTarget({ screen: 'game', snap: gSnap(false, 0, 0, 0), snapAt: 1000 }, false, 1500) === 0 &&
        gustTarget({ screen: 'game', snap: gSnap(true, 200, 3000, 1), snapAt: 1000 }, false, 1500) === 0 &&
        gustTarget({ screen: 'game', snap: gSnap(true, 2000, 3000, 1, 'roundEnd'), snapAt: 1000 }, false, 1500) === 0 &&
        gustTarget({ screen: 'game', snap: gSnap(true, 2000, 3000, 1, 'matchEnd'), snapAt: 1000 }, false, 1500) === 0 &&
        gustTarget({ screen: 'lobby', snap: gSnap(true, 2000, 3000, 1), snapAt: 1000 }, false, 1500) === 0 &&
        gustTarget({ screen: 'game', snap: gSnap(true, 2000, 3000, 1), snapAt: 1000 }, true, 1500) === 0 &&
        gustTarget({ screen: 'game', snap: gSnap(true, 2000, 3000, 1), snapAt: 1000 }, false, 3500) === 0;
      let soundOk = false;
      const ga = gameJsText.indexOf('    gustGain(level) {');
      const gb = gameJsText.indexOf('    // Jingle de campeão', ga);
      if (ga >= 0 && gb > ga) {
        try {
          const block = gameJsText.slice(ga, gb);
          const mkParam = () => ({
            value: 0.0001,
            setValueAtTime(v) { this.value = v; },
            cancelScheduledValues() {},
            cancelAndHoldAtTime() { return this.value; },
            setTargetAtTime(v) { this.value = v; },
          });
          let clock = 0;
          const srcs = [];
          const ctx = {
            get currentTime() { return clock; },
            createBufferSource() {
              const src = {
                loop: false, started: false, stops: [], ended: false, dest: null,
                connect() {}, start() { this.started = true; },
                stop(t) { if (this.ended) throw new Error('ended'); this.stops.push(t); },
              };
              srcs.push(src);
              return src;
            },
            createGain() {
              const g = { gain: mkParam(), dest: null, connect(d) { this.dest = d; } };
              return g;
            },
          };
          const sfxBus = {};
          const AudioMock = { aud: true, sfxAudible() { return this.aud; } };
          const Snd = {
            ctx, master: {}, sfxBus, buffers: new Map(), gustNode: null, gustLevel: 0, gustWanted: false,
            loads: [],
            load(n) { this.loads.push(n); },
          };
          new Function('SOUND_GAIN', 'AudioState', 'Sound', 'Object.assign(Sound, {' + block + '});')({ gust: 0.6 }, AudioMock, Snd);
          Snd.setGust(0.8);                                                      // buffer ainda não decodificado
          const a = Snd.gustWanted && Snd.loads.includes('gust') && srcs.length === 0;
          Snd.buffers.set('gust', {});
          Snd.setGust(0.8);                                                      // cria o loop no sfxBus
          const h = Snd.gustNode;
          const b = srcs.length === 1 && h && h.src.started && h.src.loop && h.gain.dest === sfxBus && Math.abs(h.gain.gain.value - 0.48) < 1e-9;
          clock = 1;
          Snd.setGust(0.4);                                                      // só ajusta o ganho, sem cópia
          const c = srcs.length === 1 && Snd.gustNode === h && Math.abs(h.gain.gain.value - 0.24) < 1e-9;
          Snd.setGust(0);                                                        // desvanece e agenda o stop
          const d = srcs.length === 1 && h.stopping === true && h.src.stops.length === 1 && h.src.stops[0] > clock + 0.4;
          clock += 0.1;
          Snd.setGust(0.9);                                                      // volta durante o fade: reusa o mesmo nó
          const e = srcs.length === 1 && Snd.gustNode === h && h.stopping === false && h.src.stops[h.src.stops.length - 1] > clock + 80000 && Math.abs(h.gain.gain.value - 0.54) < 1e-9;
          Snd.stopGust(0);                                                       // parada imediata (stopAll)
          const f = h.stopping === true && h.src.stops[h.src.stops.length - 1] === clock;
          h.src.ended = true;
          h.src.onended();                                                       // nó antigo terminou
          AudioMock.aud = false;
          Snd.setGust(0.9);                                                      // SFX mudo: não cria nem mantém audível
          const g = Snd.gustNode === null && srcs.length === 1 && Snd.gustWanted === false;
          AudioMock.aud = true;
          Snd.setGust(0.5);                                                      // volta a criar um único nó novo
          const i = srcs.length === 2 && Snd.gustNode && Snd.gustNode.src.started && Math.abs(Snd.gustNode.gain.gain.value - 0.3) < 1e-9;
          soundOk = !!(a && b && c && d && e && f && g && i);
        } catch (_) {
          soundOk = false;
        }
      }
      assert(targetOk, 'v1.9: gustAudioTarget = gustEnv(age, dur) × (0.55 + 0.45 × power) só com a rajada ativa em playing na tela de jogo e aba visível; zera com rajada inativa, após left, em roundEnd/matchEnd, no lobby ou com document.hidden');
      assert(soundOk, 'v1.9: Sound.setGust/stopGust mantêm no máximo um loop da ventania no sfxBus (carrega o OGG sob demanda, segura o ganho pelo nível, desvanece e para ao zerar, reusa o mesmo nó se a rajada voltar durante o fade, não toca com SFX mudo e cria nó novo depois do ended)');
    }
    const gerarSonsSrc = fs.readFileSync(path.join(__dirname, '..', 'sons', 'fontes', 'gerar_sons.py'), 'utf8');
    const campoSong = path.join(__dirname, '..', 'sons', 'fontes', 'campos_gramados.song');
    assert(
      fs.existsSync(campoSong) && /title:\s*BombArena - Campos Gramados \(Brisa entre Flores\)/.test(fs.readFileSync(campoSong, 'utf8')) &&
        /def gerar_musica_campos_gramados\(\)[\s\S]*?campos_gramados\.song[\s\S]*?layer_loop\(name, loop_seconds=loop_seconds, peak_db=-1\.0\)[\s\S]*?OUT_OGG \/ \(name \+ "\.ogg"\)[\s\S]*?"--quality", "0\.5"/.test(gerarSonsSrc),
      'fontes da trilha de Campos Gramados: score sons/fontes/campos_gramados.song e gerar_musica_campos_gramados() em sons/fontes/gerar_sons.py regeneram o OGG em loop (layer_loop)'
    );
    const tickRes = await fetch(BASE + '/assets/audio/tick.ogg');
    const tickBody = Buffer.from(await tickRes.arrayBuffer());
    assert(
      tickRes.ok && /audio\/ogg/.test(tickRes.headers.get('content-type') || '') && tickBody.length > 1000 &&
        tickBody.slice(0, 4).toString() === 'OggS',
      'v1.5.2.4: tick.ogg é servido como OGG Vorbis válido (novo tique de relógio)'
    );
    const traversal = await fetch(BASE + '/assets/audio/%2e%2e/%2e%2e/%2e%2e/server.js');
    assert(traversal.status === 403 || traversal.status === 404 || traversal.status === 400, 'rota /assets/audio não escapa da pasta de áudio');
    await traversal.arrayBuffer();
    const audioFiles = []; // (coleta acima já validou todos os 46 OGGs)
    const cssText = await (await fetch(BASE + '/style.css')).text();
    const visStates = ['public', 'code', 'private'].map((v) => ({
      html: new RegExp(`data-cfg-vis="${v}"`).test(htmlText),
      css: new RegExp(`\\.vis-opt\\.active\\[data-cfg-vis="${v}"\\]`).test(cssText),
    }));
    assert(visStates.every((s) => s.html && s.css), 'opções Pública/Código/Privada têm estado ativo estilizado (data-cfg-vis)');

    // v1.6: mapa Arena Voltaica, tempo limite, relógio da rodada e remoção
    // completa dos eventos de abertura de paredes fixas e de paredes azuis.
    assert(
      /<div class="map-bg" id="mapBg"/.test(htmlText) && /id="roundClock"/.test(htmlText) &&
        /id="roomCfgTime"/.test(htmlText) && /id="roomCfgPermSection"/.test(htmlText) && /data-open-map-pick/.test(gameJsText) &&
        /<script src="\/shared\/rules\.js\?v=65"><\/script>\s*<script src="\/shared\/maps\.js\?v=65"><\/script>\s*<script src="update-log\.js\?v=64"><\/script>\s*<script src="game\.js\?v=79">/.test(htmlText),
      'v1.9: HTML tem fundo do mapa (#mapBg), relógio da rodada (#roundClock), seletor de tempo/permissões no modal da sala (#roomCfgTime/#roomCfgPermSection) — mapa fica no card do lobby — e carrega /shared/rules.js + /shared/maps.js + update-log.js antes de game.js (?v=79)'
    );
    assert(
      !/openingWall|unwall|wallGhosts|emitWallWarnDust|openFixedWall/.test(gameJsText + '\n' + serverSource + '\n' + arenaEventsSource) &&
        !/openingWall|unwall|wallGhosts/.test(cssText) && !/Sound\.unwall|sound: 'sons\//.test(gameJsText) &&
        !/wallRise|S\.blueWalls|wallBlue|WALL_WARN_MS/.test(gameJsText) &&
        !/wallRise|WALL_WARN|WALL_CADENCE|WALL_END_GUARD|wallWarnMs|wallCadenceMs|'walls'/.test(serverSource + '\n' + arenaEventsSource + '\n' + mapsSrc0) &&
        !/gemStrike|crystalWalls|S\.crystalWalls|crystalSig|FxSprites\.get\('crystal'\)|FxSprites\.get\('rune'\)/.test(gameJsText + '\n' + serverSource + '\n' + arenaEventsSource) &&
        !/gemStrike|crystalWalls|pickFork|GEM_|buildEventTimes|cadenceMs|pendingLabel|nextLabel/.test(serverSource + '\n' + arenaEventsSource + '\n' + mapsSrc0) &&
        /function drawWallMarkers/.test(gameJsText) && /function drawShrinkPreview/.test(gameJsText) && /f\.k === 'boltStrike'/.test(gameJsText) && /function drawBoltFx/.test(gameJsText),
      'v1.8.0: removidos gemStrike/crystalWalls/crystal/rune e o fluxo antigo da Descarga (GEM_*, buildEventTimes, pickFork, cadenceMs, labels) do servidor/cliente; marcação/aviso no canvas fica para os anéis e para o Raio (boltStrike/drawBoltFx)'
    );
    assert(
      /SOUND_FILES[\s\S]*?assets\/audio\/bombarena_partida\.ogg/.test(gameJsText) &&
        !/SOUND_FILES[\s\S]*?'sons\/[a-z_]+\.ogg'[\s\S]*?\n\s*\};/.test(gameJsText) &&
        /function updateEventBadge/.test(gameJsText) && /function updateRoundClock/.test(gameJsText) &&
        /lastRoundReason === 'timeout'/.test(gameJsText) && /Tempo esgotado!/.test(gameJsText),
      'v1.6: sons em assets/audio, selo de eventos (anéis; oculto na Arena Voltaica), relógio e overlay de empate por tempo'
    );
    assert(
      /musicMeadow:\s*'assets\/audio\/bombarena_campos_gramados\.ogg'/.test(gameJsText) &&
        /musicMeadow:\s*0\.25/.test(gameJsText) &&
        /musicVoltaic:\s*'assets\/audio\/bombarena_arena_voltaica\.ogg'/.test(gameJsText) &&
        /musicVoltaic:\s*0\.25/.test(gameJsText) &&
        /musicTrack\(\)\s*\{\s*const map = MAPS \? MAPS\.getMap\(activeMapId\(\)\) : null;[\s\S]*?const key = map && map\.music && typeof map\.music\.key === 'string' \? map\.music\.key : '';[\s\S]*?return key \|\| 'music';/.test(gameJsText) &&
        /onBufferReady\(name\)\s*\{[\s\S]*?name === this\.musicTrack\(\) && this\.musicWanted && !this\.musicNode\) this\.startMusic\(\)/.test(gameJsText) &&
        /startMusic\(\)\s*\{\s*this\.musicWanted = true;\s*const key = this\.musicTrack\(\);[\s\S]*?if \(this\.musicNode && this\.musicKey === key\) return;[\s\S]*?this\.stopNode\(old, 0\);[\s\S]*?this\.musicKey = key;\s*this\.musicNode = this\.makeLoop\(key, 0\.25\);/.test(gameJsText) &&
        /stopMusic\(fade\)\s*\{\s*this\.musicWanted = false;\s*this\.musicKey = null;\s*this\.musicNode = this\.stopNode\(this\.musicNode/.test(gameJsText) &&
        /music:\s*0\.25/.test(gameJsText),
      'trilha por mapa: SOUND_FILES/SOUND_GAIN têm musicMeadow e musicVoltaic (ganho 0.25), musicTrack() lê music.key do mapa ativo no registro (Arena Voltaica → musicVoltaic; Campos Gramados → musicMeadow; fallback music), onBufferReady só inicia a faixa do mapa atual, startMusic mantém a faixa entre rodadas e troca sem sobreposição (corta a antiga com fade 0) e stopMusic limpa a chave'
    );
    assert(
      /buildRoundSchedule\(room\.settings\.timeLimitSec \* 1000\)/.test(serverSource) &&
        /MAP_REGISTRY\.cleanMapId/.test(serverSource) && /RULES\.cleanTimeLimitSec/.test(serverSource) &&
        /require\('(?:\.\.\/\.\.\/shared|\.\/shared)'\)/.test(serverSource) && /require\('(?:\.\/src\/server\/arena-events\.js|\.\/arena-events\.js)'\)/.test(serverSource) &&
        !/ARENA_WALL_START_MS|ARENA_SHRINK_START_MS|SHRINK_STEP_MS/.test(serverSource),
      'v1.6: servidor usa shared/rules.js + shared/maps.js + src/server/arena-events.js e deriva o cronograma do tempo limite (sem envs antigas de paredes/anel)'
    );
    assert(
      /function renderRoomCfgModal/.test(gameJsText) && /function confirmRoomCfg/.test(gameJsText) && /timeLimitSec/.test(gameJsText) &&
        /mapId/.test(gameJsText) && /function applyMapTheme/.test(gameJsText) &&
        /--th-accent/.test(cssText) && /\.map-bg\s*\{/.test(cssText) && /\.map-picker\s*\{/.test(cssText) &&
        /\.map-opt-thumb\s*\{/.test(cssText) && /\.time-slider\s*\{/.test(cssText) && /\.time-range\s*\{/.test(cssText) && /\.lobby-map-row\s*\{/.test(cssText) &&
        /\.round-clock\s*\{/.test(cssText) && !/\.event-badge\.violet|@keyframes violetPulse/.test(cssText) &&
        !/\.event-badge\.blue|@keyframes bluePulse/.test(cssText) && /\.hidden\s*\{\s*display:\s*none !important/.test(cssText) &&
        /\.map-opt\.active\s*\{[\s\S]*?var\(--th-accent\)/.test(cssText),
      'v1.8.0: modal da sala tem seletores de mapa (miniatura) e tempo, lobby mostra mapa/tempo, tema aplica variáveis CSS e o estilo de badge violeta foi removido (selo oculto na Arena Voltaica; azul das paredes removido na v1.7.1)'
    );
    assert(
      /\.map-opt-check\s*\{[\s\S]*?var\(--th-accent\)/.test(cssText) && /\.time-tick\.active\s*\{[^}]*color:\s*var\(--th-accent\)/.test(cssText) &&
        /\.time-range::-webkit-slider-thumb\s*\{/.test(cssText) &&
        /\.map-opt-thumb \{ width: 112px; height: 63px; \}/.test(cssText) &&
        /body\.touch \.bomb-btn \{ --bomb-size: 86px; \}/.test(cssText) &&
        /body\.touch \.joystick \{ --joy-size: 144px; \}/.test(cssText) &&
        /body\.touch \.ability-btn\.touch-ability \{ --ability-size: 72px; \}/.test(cssText),
      'v1.6: no celular os botões de toque em paisagem cresceram (joystick 144 px, bomba 86 px, habilidade 72 px) e os seletores têm estado ativo no tema'
    );

    // v1.6 snapshot_2 (mantido): barra arrastável, tema do mapa só dentro da
    // sala, arena centralizada no desktop e selo de eventos sem vazar da coluna.
    assert(
      /<input type="range" class="time-range" id="roomCfgTime" min="90" max="180" step="30" value="90"/.test(htmlText) &&
        /id="roomCfgTimeValue"[^>]*>1:30<\/output>/.test(htmlText) && /id="roomCfgTimeTicks"/.test(htmlText) &&
        /function setRoomCfgTime/.test(gameJsText) && /timeSel\.step = String\(step\)/.test(gameJsText) &&
        /timeSliderEl\.addEventListener\('input', onTimeSlide\)/.test(gameJsText) && !/time-opt/.test(cssText) && !/time-picker/.test(cssText) &&
        /\.time-range\s*\{[\s\S]*?linear-gradient\(90deg, var\(--th-accent\)/.test(cssText),
      'snapshot_2: tempo limite é uma barra (input range 90–180 s, passo 30 s, padrão 90 s = 1:30) arrastável, com valor e marcos 1:30–3:00 atualizados ao vivo'
    );
    assert(
      /function applyBaseTheme/.test(gameJsText) && /applyBaseTheme\(true\)/.test(gameJsText) &&
        /if \(name === 'menu'\) applyBaseTheme\(\);/.test(gameJsText) && /--lobby-bg-img': img\.lobby \?/.test(gameJsText) &&
        /body:not\(\.touch\) \.game-layout\s*\{[\s\S]*?align-items:\s*center;[\s\S]*?flex:\s*1 1 auto;/.test(cssText) &&
        /body:not\(\.touch\) \.game-side\s*\{[\s\S]*?flex:\s*0 0 240px;/.test(cssText) &&
        /body:not\(\.touch\) \.bomb-dock\s*\{[^}]*width:\s*240px;/.test(cssText) &&
        /body:not\(\.touch\) \.game-side \.event-badge\s*\{[^}]*white-space:\s*normal;/.test(cssText),
      'snapshot_2: menu usa tema base sem arte de mapa (mapa só dentro da sala), layout desktop centraliza o conjunto e a arena, e o selo de eventos quebra linha na coluna'
    );

    // v1.6.0 final: identidade do menu, modal de tipo de sala, último mapa
    // salvo, hover do botão primário, animações da barra de tempo, empate +1
    // por sobrevivente, saída com bots de volta ao lobby e IA foge da arena.
    const menuBgCss = (cssText.match(/body\[data-screen="menu"\] \.map-bg\s*\{[^}]*\}/) || [''])[0];
    assert(
      /background:\s*none;/.test(menuBgCss) &&
        /body\[data-screen="menu"\] \.map-bg::after\s*\{\s*display:\s*none;\s*\}/.test(cssText) &&
        /const MENU_LOBBY_PALETTE = Object\.freeze\(\{[\s\S]*?bg: '#0a0d1a'[\s\S]*?bg2: '#2a3670'[\s\S]*?glowA: '#5c2a1c'[\s\S]*?glowB: '#4b2254'/.test(gameJsText) &&
        /lobby: \{ \.\.\.t\.lobby, \.\.\.MENU_LOBBY_PALETTE \}/.test(gameJsText),
      'v1.6.0 final: menu principal sem a camada opaca do mapa (.map-bg) e com a identidade clássica (azul #2a3670, roxo #4b2254, laranja #5c2a1c sobre #0a0d1a + orbes animados)'
    );
    assert(
      /function openCreateRoomModal/.test(gameJsText) && /mode: 'create'/.test(gameJsText) && /mode: 'edit'/.test(gameJsText) &&
        /function showRoomCfgModal/.test(gameJsText) && /Que tipo de sala você quer\?/.test(gameJsText) &&
        /'Criar sala' : 'Salvar alterações'/.test(gameJsText) &&
        /\$\('roomCfgGrid'\)/.test(gameJsText) && /\$\('roomCfgTimeSection'\)/.test(gameJsText) && /\$\('roomCfgPermSection'\)/.test(gameJsText) &&
        !/roomCfgMapSection|roomCfgDiffSection|roomCfgDiff'\)/.test(gameJsText) &&
        /if \(createMode\) return;/.test(gameJsText) && /if \(cfg\.mode === 'create'\)/.test(gameJsText) &&
        /if \(gridSec\) gridSec\.classList\.toggle\('hidden', createMode\)/.test(gameJsText) &&
        /mode: 'create',\s*visibility: 'public',\s*allowSpectators: true,\s*allowJoin: true,\s*mapId: newRoomMapId\(\),/.test(gameJsText) &&
        !/Escolha um mapa para criar a sala\./.test(gameJsText) &&
        /btnMenuCreate'\)\.addEventListener\('click',\s*\(\)\s*=>\s*\{\s*soundUnlock\(\);\s*openCreateRoomModal\(\);/.test(gameJsText) &&
        /btnInviteCreate'\)\.addEventListener\('click',[\s\S]{0,200}?openCreateRoomModal\(\);/.test(gameJsText) &&
        /id="roomCfgGrid"/.test(htmlText) && /id="roomCfgTimeSection"/.test(htmlText) && /id="roomCfgPermSection"/.test(htmlText) &&
        !/id="roomCfgMapSection"/.test(htmlText) && !/id="roomCfgDiffSection"/.test(htmlText) &&
        /const picked = cfg\.mapId && MAPS && MAPS\.isMapId\(cfg\.mapId\) \? allowedMapId\(cfg\.mapId\) : '';/.test(gameJsText) &&
        /mapId: picked \|\| \(S\.renderHost \? lastUsedMap\(\) : ''\),/.test(gameJsText),
      'v1.10: "Criar Sala" e "Criar com convite" abrem o modal no modo criar só com a visibilidade (Pública/Código/Privada); tempo e permissões (#roomCfgGrid) ficam ocultos e a sala nasce SEM mapa (mapId vazio) fora do Render — no Render entra o último usado/padrão para o jogo seguir com os modais bloqueados; o anfitrião escolhe o mapa no card do lobby (#mapPickModal) e o modal de configurações não tem seções de mapa nem dificuldade'
    );
    assert(
      /const LAST_MAP_KEY = 'bombarena_last_map'/.test(gameJsText) && /function lastUsedMap\(\)/.test(gameJsText) &&
        /function rememberMap\(mapId\)/.test(gameJsText) && /storeSessionSet\(LAST_MAP_KEY, id\)/.test(gameJsText) &&
        /function newRoomMapId\(\) \{\s*return S\.renderHost \? lastUsedMap\(\) : '';\s*\}/.test(gameJsText) &&
        /if \(cfg\.mapId\) rememberMap\(cfg\.mapId\);/.test(gameJsText) &&
        /if \(settings\.mapId\) rememberMap\(settings\.mapId\);/.test(gameJsText) &&
        /if \(mapId === '' \|\| mapId === null\) return '';/.test(gameJsText) &&
        /mapId: cleanRoomMapId\(s\.mapId\)/.test(gameJsText) &&
        /S\.pendingCreate = cfg/.test(gameJsText) && /if \(S\.pendingCreate\)/.test(gameJsText) &&
        /const DEFAULT_TIME_LIMIT_SEC = RULES \? RULES\.DEFAULT_TIME_LIMIT_SEC : 90;/.test(gameJsText) &&
        /id="roundClock"[^>]*>⏱ 1:30</.test(htmlText),
      'v1.10: mapa vazio na criação (fora do Render), último mapa usado só é lembrado quando há mapa válido; sem nome salvo a criação é retomada depois; leitura de settings preserva mapId vazio'
    );
    const primaryHover = (cssText.match(/\.btn\.primary:hover:not\(:disabled\)\s*\{[^}]*\}/) || [''])[0];
    assert(
      /background:\s*linear-gradient\(180deg, var\(--th-accent\) 0%, var\(--th-accent-strong\) 100%\);/.test(primaryHover) &&
        /color:\s*var\(--th-accent-text\);/.test(primaryHover) && /filter:\s*brightness\(1\.12\)/.test(primaryHover) &&
        /box-shadow:\s*0 14px 32px -10px var\(--th-glow-a\)/.test(primaryHover) &&
        cssText.indexOf('.btn.primary:hover:not(:disabled)') > cssText.indexOf('.btn:hover:not(:disabled)'),
      'v1.6.0 final: hover do botão primário mantém o gradiente de destaque e o texto de alto contraste (sem fundo escuro/cinza herdado de .btn:hover)'
    );
    assert(
      /\.time-slider:hover,\s*\.time-slider:focus-within\s*\{/.test(cssText) && !/\.time-slider\.dragging\s*\{/.test(cssText) &&
        /\.time-slider:hover \.time-range[\s\S]{0,120}?height:\s*13px;/.test(cssText) &&
        /\.time-range:hover::-webkit-slider-thumb\s*\{[\s\S]{0,220}?transform:\s*scale\(1\.12\);/.test(cssText) &&
        /\.time-range:active::-webkit-slider-thumb,\s*\.time-slider\.dragging \.time-range::-webkit-slider-thumb\s*\{[\s\S]{0,160}?transform:\s*scale\(1\.24\);/.test(cssText) &&
        /cursor:\s*grabbing;/.test(cssText) && /--fill:\s*50%;/.test(cssText) &&
        /@keyframes timeValuePulse/.test(cssText) && /@keyframes timeTickPop/.test(cssText) &&
        /\.time-slider-value\.pulse\s*\{\s*animation:\s*timeValuePulse/.test(cssText) && /\.time-tick\.active\s*\{[\s\S]{0,160}?animation:\s*timeTickPop/.test(cssText) &&
        /\.time-tick:hover\s*\{[\s\S]{0,120}?transform:\s*translateY\(-1px\);/.test(cssText) &&
        /timeSliderEl\.addEventListener\('pointerdown',\s*\(\)\s*=>\s*\{[\s\S]{0,120}?classList\.add\('dragging'\)/.test(gameJsText) &&
        /window\.addEventListener\('pointerup',[\s\S]{0,80}?endSliderDrag\(\)/.test(gameJsText) &&
        /window\.addEventListener\('pointercancel',[\s\S]{0,80}?endSliderDrag\(\)/.test(gameJsText) &&
        /timeSliderEl\.addEventListener\('blur',[\s\S]{0,60}?endSliderDrag\(\)/.test(gameJsText) &&
        /out\.classList\.add\('pulse'\)/.test(gameJsText) &&
        /\$\('roomCfgTimeTicks'\)\.addEventListener\('click',[\s\S]{0,360}?setRoomCfgTime\(Number\(tick\.getAttribute\('data-cfg-time-tick'\)\)\)/.test(gameJsText) &&
        /Sound\.tick\(\)/.test(gameJsText),
      'v1.6.0 final: barra de duração com hover-effect (card/trilho/polegar/marcos) e animações de arrastar/soltar (classe dragging no pointerdown, pointerup/cancel/blur, pulso do valor e dos marcos, clique no marco toca tique)'
    );
    assert(
      !/Empate se zerar com 2\+ vivos/.test(htmlText + '\n' + gameJsText) && !/ninguém pontua/i.test(htmlText + '\n' + gameJsText) &&
        !/Se zerar, cada sobrevivente ganha \+1 ponto/.test(gameJsText) &&
        /Empate no tempo — cada sobrevivente ganhou \+1 ponto\./.test(gameJsText) &&
        /Empate no tempo \(\+1 por sobrevivente\) — próxima rodada em \$\{sec\}s/.test(gameJsText) &&
        /cada jogador vivo ganha 1 ponto e a rodada empata/.test(gameJsText) &&
        /Se o tempo acabar com 2 ou mais vivos, cada sobrevivente ganha 1 ponto/.test(htmlText),
      'v1.6.0 final: mensagem "Empate se zerar com 2+ vivos" removida; lobby, overlay, contagem, selo, relógio e ajuda explicam que cada sobrevivente ganha +1 ponto no empate por tempo'
    );
    assert(
      /function onlyBotsLeftInMatch\(\)/.test(gameJsText) && /onlyBotsLeftInMatch\(\) && Net\.ws && Net\.ws\.readyState === 1/.test(gameJsText) &&
        /Voltar ao lobby\?/.test(gameJsText) && /if \(inGame && onlyBotsLeftInMatch\(\)\)/.test(gameJsText) &&
        /case 'leave':[\s\S]{0,700}?onlyBotsLeft[\s\S]{0,160}?abortToLobby\(room\)/.test(serverSource) &&
        /lastRoundReason = timedOut \? 'timeout' :/.test(serverSource) && /if \(timedOut\) for \(const p of alive\) p\.score \+= 1;/.test(serverSource) &&
        /const champion = winner[\s\S]{0,260}?timedOut[\s\S]{0,220}?p\.score >= MATCH_TARGET\)\.sort\(\(a, b\) => b\.score - a\.score \|\| a\.slot - b\.slot\)/.test(serverSource),
      'v1.6.0 final: com só bots na partida, sair envia leave sem fechar o socket e o servidor devolve a sala ao lobby (jogador e bots mantidos); no empate por tempo cada sobrevivente ganha +1 e o campeão é o sobrevivente que atinge a meta (maior placar, depois menor vaga)'
    );
    assert(
      /const BOT_ARENA_AVOID_MS = 14000;/.test(serverSource) && /const BOT_EXIT_MARGIN_MS = 450;/.test(serverSource) &&
        /const BOT_ARENA_TRANSIT_EXTRA_MS = 1200;/.test(serverSource) && /const BOT_RING_PLANT_QUIET_MS = 4500;/.test(serverSource) &&
        /function arenaDangerMap/.test(serverSource) && /function arenaCoreReach/.test(serverSource) && /function botOpenNeighbors/.test(serverSource) &&
        /function botArenaQuiet/.test(serverSource) && /const arenaDanger = arenaDangerMap\(room, p, now\);/.test(serverSource) &&
        !/ARENA_BOT_TRACE_FLEE|process\.env\.BOT_ARENA_AVOID_MS|process\.env\.BOT_RING_PLANT_QUIET_MS/.test(serverSource),
      'v1.6.0 final: IA dos bots trata anel/parede azul como zona de perigo (janela de 14 s, folga de saída, travessia só com tempo, sem plantar bomba perto do anel que vai fechar, sem entrar em becos sem saída ou bolsões fora do miolo)'
    );

    // v1.8.0: Raio da Arena Voltaica (evento por mapa, fila de marcações e VFX).
    const mapsSrc = fs.readFileSync(path.join(__dirname, '..', 'shared', 'maps.js'), 'utf8');
    assert(
      /'campos-gramados'/.test(mapsSrc) && /normalizeEvent/.test(mapsSrc) && /eventFor/.test(mapsSrc) &&
        /normalizeEvents/.test(mapsSrc) && /eventsFor/.test(mapsSrc) && /'borboleta-ladra'/.test(mapsSrc) && /Borboleta Ladra/.test(mapsSrc) &&
        /'voltaic-gem'/.test(mapsSrc) && /Raio da Arena Voltaica/.test(mapsSrc) && /'meadow-gust'/.test(mapsSrc) && /Rajada de Vento/.test(mapsSrc) &&
        /ambient: 'meadow'/.test(mapsSrc) && /ambient: 'storm'/.test(mapsSrc) &&
        /portraitY: 12\.5/.test(mapsSrc) && /'campos-gramados'[\s\S]{0,700}assets: \{[\s\S]{0,200}thumb: 'thumb\.jpg'/.test(mapsSrc) &&
        /sprites: \{[\s\S]{0,380}gemIdle: 'fx\/gem-idle-sheet\.webp'/.test(mapsSrc) &&
        /gemCharge: 'fx\/gem-charge-sheet\.webp'/.test(mapsSrc) && /gemDischarge: 'fx\/gem-discharge-sheet\.webp'/.test(mapsSrc) &&
        /boltArrive: 'fx\/bolt-arrive-sheet\.webp'/.test(mapsSrc) && /boltBurst: 'fx\/bolt-burst-sheet\.webp'/.test(mapsSrc) &&
        /boltBurstSingle: 'fx\/bolt-burst-single-sheet\.webp'/.test(mapsSrc) && /boltMark: 'fx\/bolt-mark-sheet\.webp'/.test(mapsSrc) &&
        !/crystal-tile|rune-cell|crystal:|rune:/.test(mapsSrc) &&
        /sprites: \{[\s\S]{0,200}butterfly: 'fx\/butterfly-sheet\.webp'/.test(mapsSrc) && /function fxAssetUrl/.test(mapsSrc),
      'v1.9: shared/maps.js registra Campos Gramados com arte própria, fx.sprites e o evento meadow-gust "Rajada de Vento", a Arena Voltaica com os sprites da gema (idle/carga/descarga) + bolt-* (sem crystal/rune) e o evento voltaic-gem "Raio da Arena Voltaica" (gema x/y/portraitY 11,5%/12,5%, ambient storm)'
    );
    assert(
      /function validateMap/.test(mapsSrc) && /function validateMaps/.test(mapsSrc) && /MAP_CONTRACT/.test(mapsSrc) &&
        /music: \{ key: 'musicVoltaic', file: 'assets\/audio\/bombarena_arena_voltaica\.ogg' \}/.test(mapsSrc) &&
        /music: \{ key: 'musicMeadow', file: 'assets\/audio\/bombarena_campos_gramados\.ogg' \}/.test(mapsSrc) &&
        /checkMaps\(MAP_REGISTRY\)/.test(serverSource) && /require\('\.\/map-contract\.js'\)/.test(serverSource) &&
        /function checkMaps/.test(serverSource) && /function checkMapFiles/.test(serverSource) &&
        /function readClientSoundConfig/.test(serverSource),
      'contrato de mapas: shared/maps.js valida Mapa + Tema + Thumb/arte + Evento(s) únicos + Trilha sonora (validateMap/validateMaps, music por mapa) e o servidor confere arquivos/theme.json/SOUND_FILES no boot via src/server/map-contract.js'
    );
    assert(
      /EVENT_KINDS/.test(arenaEventsSource) && /'voltaic-gem'/.test(arenaEventsSource) && /'meadow-gust'/.test(arenaEventsSource) && /Rajada de Vento/.test(arenaEventsSource) &&
        /function createRoundEvents/.test(arenaEventsSource) &&
        /function pickBoltTarget/.test(arenaEventsSource) && /function fireBolt/.test(arenaEventsSource) && /k: 'boltStrike'/.test(arenaEventsSource) &&
        /function tickGust/.test(arenaEventsSource) && /function pushPlayerLeft/.test(arenaEventsSource) && /function gustSpeedAt/.test(arenaEventsSource) &&
        /RULES\.gustEnvelope\(now - cur\.startAt, cur\.endAt - cur\.startAt\)/.test(arenaEventsSource) &&
        /return g\.speed \* RULES\.gustEnvelope\(now - g\.startAt, g\.endAt - g\.startAt\);/.test(arenaEventsSource) &&
        /function gustSnapshot/.test(arenaEventsSource) && /k: 'gustStart'/.test(arenaEventsSource) && /k: 'gustEnd'/.test(arenaEventsSource) &&
        /buildGustSchedule\(sched\.limitMs(?:, rng)?\)/.test(arenaEventsSource) && /GUST_DIR/.test(arenaEventsSource) &&
        /function updateArenaEvents/.test(arenaEventsSource) && /strikes: \{/.test(arenaEventsSource) && /pending: pendingInfo/.test(arenaEventsSource) &&
        /gust: gustSnapshot\(ev, now\)/.test(arenaEventsSource) &&
        !/pickFork|gemStrike|GEM_|buildEventTimes|crystalWalls|ARENA_MIN_FREE_CELLS/.test(arenaEventsSource + '\n' + serverSource) &&
        !/\bwalls\b|wallRise|wallPending|wallsPlaced|wallIdx|pickWallCell|DEFAULT_EVENT|WALL_/.test(arenaEventsSource) &&
        !/\bwalls\b|wallRise|wallPending|wallsPlaced|wallIdx|WALL_|wallWarnMs|wallCadenceMs/.test(serverSource) &&
        /createRoundEvents\(sched, now, MAP_REGISTRY\.eventsFor\(room\.settings\.mapId\)\)/.test(serverSource) &&
        /Array\.isArray\(ev\.pending\)/.test(serverSource) && /boltWarnMs: RULES\.BOLT_WARN_MS/.test(serverSource) &&
        /gustSpeedAt\(room, now\)/.test(serverSource) && /gustSpeedAt: gustSpeedAt|const \{ peekNextShrink, updateArenaEvents, arenaEventInfo, gustSpeedAt \}/.test(serverSource) &&
        /sweepContinuous, commitContinuous,/.test(serverSource) && /gustDir: RULES\.GUST_DIR/.test(serverSource) && /gustSpeedMax: RULES\.GUST_SPEED_MAX/.test(serverSource) &&
        /gustEnvelopeMs: RULES\.GUST_ENVELOPE_MS/.test(serverSource) &&
        /GUST_ENVELOPE_MS/.test(fs.readFileSync(path.join(__dirname, '..', 'shared', 'rules.js'), 'utf8')) &&
        /function gustEnvelope/.test(fs.readFileSync(path.join(__dirname, '..', 'shared', 'rules.js'), 'utf8')),
      'v1.9: arena-events.js tem os kinds voltaic-gem (Raio: pickBoltTarget/fireBolt, fila ev.pending, fx boltStrike, strikes.pending array) e meadow-gust (Rajada de Vento: tickGust/pushPlayerLeft, buildGustSchedule, fx gustStart/gustEnd, gustSnapshot em event.gust, gustSpeedAt), sem garfo/gemStrike/pickFork/GEM_*/buildEventTimes; mapa sem evento gera kind null e plano vazio; server.js usa a lista de eventos do mapa (eventsFor), injeta sweepContinuous/commitContinuous, libera crédito com gustSpeedAt e expõe as constantes bolt*/nukeDaze*/gust* no healthz'
    );
    assert(
      /function gustEnv\(elapsedMs, durationMs\)/.test(gameJsText) && /RULES\.gustEnvelope\(elapsedMs, durationMs\)/.test(gameJsText) &&
        /function localGust\(snap, now\)/.test(gameJsText) && /function applyLocalGust\(snap, dtMs, now\)/.test(gameJsText) &&
        /const env = gustEnv\(lg\.age, lg\.dur\);/.test(gameJsText) && /const dist = lg\.g\.speed \* env \* Math\.min\(Math\.min\(dtMs, 60\), lg\.left\);/.test(gameJsText) &&
        /applyLocalGust\(snap, dtMs, now\);/.test(gameJsText) && /function meadowGustTarget\(now\)/.test(gameJsText) &&
        /return gustEnv\(age, dur\) \* \(0\.6 \+ 0\.4 \* \(Number\(g\.power\) \|\| 0\)\);/.test(gameJsText) &&
        /ev\.gust/.test(gameJsText) &&
        /let gustK = 0;/.test(gameJsText) && /gustK \+= \(gTarget - gustK\) \* \(1 - Math\.exp\(-dt \/ 120\)\)/.test(gameJsText) &&
        /function gustSceneEnv\(tMs, startAtMs, endAtMs\)/.test(gameJsText) && /RULES\.gustSceneEnvelope\(tMs, startAtMs, endAtMs\)/.test(gameJsText) &&
        /function meadowGustSceneTarget\(now\)/.test(gameJsText) && /gustFoot = \{ startAt, endAt \}/.test(gameJsText) &&
        /gustSceneEnv\(now, gustFoot\.startAt, gustFoot\.endAt\)/.test(gameJsText) &&
        /pre = gustSceneEnv\(Math\.min\(now, nextStartAt\), nextStartAt, nextStartAt\);/.test(gameJsText) &&
        /gustSceneBoost = meadowFx \? meadowGustSceneTarget\(now\) : 0;/.test(gameJsText) &&
        /sceneRate = 1 \+ \(gustScenePeak\(\) - 1\) \* gustSceneBoost;/.test(gameJsText) &&
        /gustRotorRate = 1 \+ \(GUST_ROTOR_PEAK - 1\) \* gustSceneBoost;/.test(gameJsText) &&
        /sceneT \+= dt \* 0\.001 \* sceneRate;/.test(gameJsText) &&
        /rotorPhase = \(rotorPhase \+ dt \* 0\.001 \* speed \* gustRotorRate\)/.test(gameJsText) &&
        !/Rajada! Vento para a esquerda/.test(gameJsText) && !/Rajada em \$\{sec\(gustIn\)\}s/.test(gameJsText) &&
        !/badge\.classList\.toggle\('gust'/.test(gameJsText) && !/\.event-badge\.gust\s*\{/.test(cssText) &&
        !/@keyframes gustPulse/.test(cssText) && /event-badge\.warn\s*\{/.test(cssText) && !/event-badge\.(violet|blue)/.test(cssText) &&
        !/Rajada em|Rajada!|💨/.test(htmlText) &&
        /0,06–0,10 px\/ms/.test(htmlText) && /passando por cima da arena/.test(htmlText) && /2 s antes/.test(htmlText) && /2 s depois/.test(htmlText) &&
        /Rajadas de Vento/.test(htmlText) && !/Campos Gramados<\/b> não tem evento especial/.test(htmlText),
      'v1.9: cliente prevê a Rajada de Vento com o mesmo envelope suave do servidor (gustEnv → RULES.gustEnvelope em applyLocalGust, tolerância ampliada no syncLocal), acelera o cenário com rampa de 2 s antes da rajada, pico 2× durante ela e retorno de 2 s depois (gustSceneEnvelope/meadowGustSceneTarget → sceneRate em sceneT e gustRotorRate no rotor do moinho, com pico próprio de 5×, mantendo a pose por gustK) e não mostra nenhum aviso em texto da rajada no selo (só o fechamento em anéis; classes warn/gust removidas) — ajuda atualizada (pico 0,06–0,10 px/ms, transição suave, aceleração do cenário, efeitos passando por cima da arena) sem "Campos Gramados não tem evento especial"'
    );
    assert(
      /ev\.strikes/.test(gameJsText) && /ev\.kind === 'voltaic-gem'/.test(gameJsText) && /f\.k === 'boltStrike'/.test(gameJsText) &&
        /function drawWallMarkers/.test(gameJsText) && /function drawBoltMark/.test(gameJsText) && /function drawBoltFx/.test(gameJsText) &&
        /FxSprites\.get\('boltMark'\)/.test(gameJsText) && /FxSprites\.get\('boltArrive'\)/.test(gameJsText) &&
        /const sprKey = 'boltBurst';/.test(gameJsText) && /FxSprites\.get\(sprKey\)/.test(gameJsText) &&
        !/sprKey = weak \?/.test(gameJsText) && !/f\.weak \?/.test(gameJsText) &&
        /S\.boltFx\.push/.test(gameJsText) && /function drawBoltAuras/.test(gameJsText) && /function localStunned/.test(gameJsText) &&
        /function localStepMs/.test(gameJsText) && /function localBombFuseMs/.test(gameJsText) &&
        /id="mapFx"/.test(htmlText) &&
        /function fxFrame\(now\)/.test(gameJsText) && /function drawAmbient/.test(gameJsText) && /prefers-reduced-motion/.test(gameJsText) &&
        /\.map-fx\s*\{/.test(cssText) && /drawAmbient\(now\)/.test(gameJsText) && /MapFx\.frame\(now\)/.test(gameJsText) &&
        /function drawGemBeams/.test(gameJsText) && /function strokeGemBolt/.test(gameJsText) && /drawGemBeams\(now, ev\)/.test(gameJsText) &&
        /function beamPath/.test(gameJsText) && /function boltBeams/.test(gameJsText) && /const MapFx = \{ configure, frame: fxFrame, strike, reduced, beamPath, boltBeams, invalidate, arenaRect \};/.test(gameJsText) &&
        !/gemStrike|crystalWalls|crystalSig|Descarga da Gema|Gema carregando|event-badge\.violet/.test(gameJsText),
      'v1.8.0/v1.10: cliente lê ev.strikes (pending array), pinta a marcação branca pulsante (boltMark), traça o raio da gema até o bloco alvo (beamPath/boltBeams no MapFx + strokeGemBolt/drawGemBeams no canvas da arena, arco de carga na marcação e raio cheio no impacto), trata boltStrike (S.boltFx + drawBoltFx com sprites boltArrive/boltBurst sempre em cruz e fallback procedural; sem ramo fraco/boltBurstSingle), desenha auras (Supercharged/Shock/Atordoamento), prevê stun/velocidade/pavio, mantém a camada MapFx da gema e o ambiente do mapa — sem gemStrike/crystalWalls/Descarga'
    );
    assert(
      /if \(shieldLeft > 0\) drawShieldBubble\(x, by, now, shieldLeft\)/.test(gameJsText) &&
        !/shieldLeft > 0 && !p\.bot/.test(gameJsText) &&
        /const BOT_ART_FIT = \{/.test(gameJsText) && !/ctx\.shadowBlur = 9/.test(gameJsText) &&
        !/p\.bot && p\.name/.test(gameJsText) && /if \(nameNy != null && nameX != null\)/.test(gameJsText) &&
        /strokeText\(label\.text, nameX, nameNy\)/.test(gameJsText) && /fillText\(label\.text, nameX, nameNy\)/.test(gameJsText),
      'v1.6.2/v1.8.1: escudo com bolha também para bots Robô; arte dos bots no porte do jogador (robo 48, neve 56, maga 66) sem shadowBlur/halo colorido; apelido de TODOS os jogadores (humanos e bots) desenhado sobre a peça (sem gate p.bot)'
    );
    // v1.8.1: apelido de todos os jogadores na arena (humanos e bots), com
    // fonte/estilo únicos, sanitização, truncamento com reticências cacheado,
    // prioridade do jogador local e desvio/omissão em sobreposição.
    {
      const mCleanNick = gameJsText.match(/function cleanNick\(raw\) \{[\s\S]*?\n  \}/);
      let cleanNickFn = null;
      try { cleanNickFn = mCleanNick ? new Function('return (' + mCleanNick[0] + ')')() : null; } catch (_) { cleanNickFn = null; }
      assert(
        !!cleanNickFn &&
          cleanNickFn('  A   B  ') === 'A B' &&
          cleanNickFn('<b>Ana</b>\u0000\n Silva') === 'bAna/b Silva' &&
          cleanNickFn(null) === '' &&
          /const NICK_FONT = '800 10px Nunito, system-ui, sans-serif'/.test(gameJsText) &&
          /const NICK_MAX_W = 82/.test(gameJsText) && /const NICK_LINE_H = 12/.test(gameJsText) &&
          /const BOT_NAME_OFFSET = \{ robo: 34, neve: 37, maga: 47, lancador: 39 \}/.test(gameJsText) &&
          /const nickCache = new Map\(\)/.test(gameJsText) &&
          /function nickLabel\(raw\) \{/.test(gameJsText) &&
          /const hit = nickCache\.get\(key\);/.test(gameJsText) && /if \(hit\) return hit;/.test(gameJsText) &&
          /if \(w > NICK_MAX_W\) \{/.test(gameJsText) && /const ell = '…';/.test(gameJsText) &&
          /text = clean\.slice\(0, lo\)\.trimEnd\(\) \+ ell;/.test(gameJsText) &&
          /if \(nickCache\.size >= 64\) nickCache\.clear\(\);/.test(gameJsText) &&
          /ctx\.font = NICK_FONT;/.test(gameJsText) &&
          /function layoutNickPlates\(entries\) \{/.test(gameJsText) &&
          /const order = entries\.slice\(\)\.sort\(\(a, b\) => \(Number\(b\.isMe\) - Number\(a\.isMe\)\) \|\| \(\(a\.p\.slot \|\| 0\) - \(b\.p\.slot \|\| 0\)\)\);/.test(gameJsText) &&
          /function nickOverlaps\(placed, x, ny, w\) \{/.test(gameJsText) &&
          /Math\.abs\(r\.ny - ny\) < NICK_LINE_H/.test(gameJsText) &&
          /for \(let tries = 0; tries < 2; tries\+\+\) \{\s*if \(!nickOverlaps\(placed, nx, ny, label\.w\)\) \{ ok = true; break; \}\s*ny = Math\.max\(11, ny - NICK_LINE_H\);/.test(gameJsText) &&
          /if \(!ok\) continue;/.test(gameJsText) &&
          /const nx = Math\.max\(label\.w \/ 2 \+ 3, Math\.min\(W - label\.w \/ 2 - 3, e\.x\)\);/.test(gameJsText) &&
          /if \(!p\.inRound \|\| !p\.alive\) \{/.test(gameJsText) &&
          /entries\.push\(\{ p, x: L\.x, y: L\.y, moving: L\.moving, frac: L\.walk \/ TILE, dir: L\.dir \|\| p\.dir, isMe: true \}\);/.test(gameJsText) &&
          /entries\.push\(\{ p, x: r\.x, y: r\.y, moving, frac: r\.walk \/ TILE, dir: undefined, isMe: false \}\);/.test(gameJsText) &&
          /layoutNickPlates\(entries\);/.test(gameJsText) &&
          /const nickBase = nameNy != null \? nameNy : Math\.max\(11, by - \(BOT_NAME_OFFSET\[pchar\] \|\| 34\)\);/.test(gameJsText) &&
          /const ay = Math\.max\(4, nickBase - 20\) \+ Math\.sin\(now \* 0\.006\) \* 2;/.test(gameJsText),
        'v1.8.1: apelido de todos os jogadores (humanos e bots) desenhado sobre a peça com fonte/contorno únicos (NICK_FONT), sanitização sem <>/controle, truncamento com reticências em NICK_MAX_W cacheado em nickCache (sem medir por quadro), prioridade do jogador local + desvio de 12 px/omissão em sobreposição (layoutNickPlates/nickOverlaps), clamp horizontal no canvas, somente vivos/em rodada (inRound/alive) e seta do local acima do apelido'
      );
      const serverSrc = readServerSource();
      assert(
        /name: p\.name,\s*color: p\.color,\s*char: p\.char \|\| 'robo',\s*bot: p\.isBot,/.test(serverSrc) &&
          /const p = makePlayer\(room, \{ id, name: 'Bot ' \+ base, slot, isBot: true/.test(serverSrc),
        'v1.8.1: snapshot do servidor já envia name para todos os jogadores (humanos e bots, incluindo "Bot " + base); a causa raiz era só o gate p.bot no cliente'
      );
    }
    // v1.8.0 (fix): a bolha do Campo de Força só aparece para o Robô com
    // escudo ativo e com elapsed >= 0; sem isso, now < S.snapAt (timestamp do
    // rAF anterior à chegada do snapshot) virava shieldLeft > 0 para todos e
    // cada personagem piscava uma bolha fantasma por 1 quadro.
    {
      const mShield = gameJsText.match(/const shieldLeft = (pchar === 'robo' && p\.shieldLeft > 0[\s\S]*?: 0);/);
      let calcShield = null;
      try { calcShield = mShield ? new Function('pchar', 'p', 'now', 'S', 'return ' + mShield[1] + ';') : null; } catch (_) { calcShield = null; }
      assert(
        !!calcShield &&
          calcShield('robo', { shieldLeft: 0 }, 100, { snapAt: 105 }) === 0 &&
          calcShield('maga', { shieldLeft: 0 }, 100, { snapAt: 105 }) === 0 &&
          calcShield('neve', { shieldLeft: 0 }, 100, { snapAt: 105 }) === 0 &&
          calcShield('robo', { shieldLeft: 1500 }, 100, { snapAt: 105 }) === 1500 &&
          calcShield('robo', { shieldLeft: 1500 }, 3000, { snapAt: 100 }) === 0 &&
          calcShield('maga', { shieldLeft: 1500 }, 100, { snapAt: 105 }) === 0 &&
          /if \(shieldLeft > 0\) drawShieldBubble\(x, by, now, shieldLeft\)/.test(gameJsText),
        'v1.8.0 (fix): bolha do Campo de Força só desenha para o Robô com escudo ativo no snapshot e com elapsed limitado a >= 0 — sem bolha fantasma em Maga/Neve/Robô quando o timestamp do rAF é anterior ao S.snapAt'
      );
    }
    assert(
      /dock\.classList\.toggle\('dock-off', !canPlay\)/.test(gameJsText) && !/dock\.classList\.toggle\('hidden', !canPlay\)/.test(gameJsText) &&
        /\.bomb-dock\.dock-off \{ display: none; \}/.test(cssText) &&
        /body:not\(\.touch\) \.bomb-dock\.dock-off,\s*body:not\(\.touch\) \.bomb-dock\.hidden,\s*body:not\(\.touch\)\.spectating \.bomb-dock \{\s*display: flex !important;\s*visibility: hidden;/.test(cssText),
      'v1.6.2: dock de bombas usa dock-off em vez de hidden; no desktop (min-width 981px) a coluna de 240 px continua reservada com visibility:hidden (morto, fim de rodada e espectador), mantendo a arena centralizada'
    );
    assert(
      /--z-notice:\s*68;/.test(cssText) && /--r-pill:\s*999px;/.test(cssText) && /--dur-150:\s*0\.15s;/.test(cssText) &&
        /z-index:\s*var\(--z-modal\)/.test(cssText) && /border-radius:\s*var\(--r-round\)/.test(cssText) &&
        /var\(--dur-150\) var\(--ease\)/.test(cssText) && !/z-index:\s*\d+;/.test(cssText) &&
        /style\.css\?v=91/.test(htmlText) && /game\.js\?v=79/.test(htmlText) && /shared\/rules\.js\?v=65/.test(htmlText) && /shared\/maps\.js\?v=65/.test(htmlText),
      'v1.9: escalas de z-index, raio e duração em tokens no :root (mesmos valores computados, assets com cache-busting)'
    );
    assert(
      /const ESC_LAYERS = \[/.test(gameJsText) && /function closeTopEscLayer\(\)/.test(gameJsText) && /closeTopEscLayer\(\);/.test(gameJsText) &&
        !/if \(!\$\('helpModal'\)\.classList\.contains\('hidden'\)\) closeHelp\(\);/.test(gameJsText),
      'v1.6.2 (organização): camadas fecháveis com Esc em uma única tabela (ESC_LAYERS + closeTopEscLayer), fechando só a camada do topo'
    );
    assert(
      /\.map-opt\.locked,\s*\.map-opt\.locked:hover\s*\{/.test(cssText) &&
        /\.map-opt-thumb\.locked img\s*\{[\s\S]*?filter:\s*blur\(4px\)/.test(cssText) &&
        /\.map-opt\.locked \.map-opt-check \{ display: none; \}/.test(cssText),
      'v1.8.0: o card de mapa mantém o estilo de bloqueio (cadeado/aviso Em breve, miniatura desfocada e clique desabilitado) para eventual mapa bloqueado — no lançamento nenhum mapa está bloqueado'
    );
    {
      const updateLogJsText = fs.readFileSync(path.join(__dirname, '..', 'public', 'update-log.js'), 'utf8');
      const updateLogMdText = fs.readFileSync(path.join(__dirname, '..', 'docs', 'update-log-jogador.md'), 'utf8');
      const pkgText = fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8');
      const updatesSource = gameJsText.slice(gameJsText.indexOf('const UPDATE_THEMES = {'), gameJsText.indexOf('function openBotModal'));
      const updModalHtml = htmlText.slice(htmlText.indexOf('<div class="modal updates-modal hidden"'), htmlText.indexOf('id="toast"'));
      const logWin = {};
      new Function('window', updateLogJsText)(logWin);
      const logData = logWin.BOMBARENA_UPDATE_LOG || {};
      const versions = Array.isArray(logData.versions) ? logData.versions : [];
      const themeRe = /'(V\d+(?:\.\d+)+)': \{ slug: '([a-z0-9-]+)', a: '(#[0-9a-f]{6})', a2: '(#[0-9a-f]{6})', bg1: '(#[0-9a-f]{6})', bg2: '(#[0-9a-f]{6})', ink: '(#[0-9a-f]{6})', pattern: '([a-z]+)' \}/g;
      const themes = Array.from(updatesSource.matchAll(themeRe)).map((m) => ({
        ver: m[1], slug: m[2], a: m[3], a2: m[4], bg1: m[5], bg2: m[6], ink: m[7], pattern: m[8],
      }));
      const themeByVer = new Map(themes.map((t) => [t.ver, t]));
      const patterns = ['rings', 'grid', 'rays', 'dots', 'circuit', 'stars', 'hazard', 'rain', 'waves', 'garden', 'target'];
      const bannerDir = path.join(__dirname, '..', 'public', 'assets', 'updates');
      const bannersOk = themes.length > 0 && themes.every((t) => {
        const file = path.join(bannerDir, `banner-${t.slug}.svg`);
        if (!fs.existsSync(file)) return false;
        const svg = fs.readFileSync(file, 'utf8');
        return svg.length > 3000 && /<svg[^>]*width="1500"[^>]*height="360"[^>]*viewBox="0 0 1500 360"/.test(svg) && /<\/svg>\s*$/.test(svg) && !/<script|<image|href="http|xlink:href/.test(svg);
      });
      const genericBanner = fs.existsSync(path.join(bannerDir, 'banner-generico.svg')) ? fs.readFileSync(path.join(bannerDir, 'banner-generico.svg'), 'utf8') : '';
      // Todo item do update log precisa cair no formato **<ícone> <título>:** <texto>.
      const iconRe = /^([^\sA-Za-zÀ-ÿ0-9*`]+)\s*/u;
      const parseOk = versions.length > 0 && versions.every((v) => Array.isArray(v.items) && v.items.length > 0 && v.items.every((it) => {
        const m = String((it && it.text) || '').trim().match(/^\*\*([^*]+)\*\*\s*:?\s*([\s\S]*)$/);
        if (!m) return false;
        const head = m[1].trim();
        const im = head.match(iconRe);
        return !!(im && im[1].trim() && head.slice(im[0].length).replace(/[\s:;.–—-]+$/, '').trim());
      }));
      assert(
        /<script src="update-log\.js\?v=64"><\/script>/.test(htmlText) &&
          !/id="updateLog"|id="updateLogHistory"|id="btnUpdateLogAll"|id="newsNotice"/.test(htmlText) &&
          /window\.BOMBARENA_UPDATE_LOG\s*=\s*\{/.test(updateLogJsText) &&
          /"version":\s*"V1\.8\.1"/.test(updateLogJsText) && /"version":\s*"V1\.1\.0"/.test(updateLogJsText) &&
          (updateLogJsText.match(/"version":\s*"V\d/g) || []).length === (updateLogMdText.match(/^## V\d/gm) || []).length &&
          /"update-log":\s*"node scripts\/build-update-log\.js"/.test(pkgText),
        'update log: public/update-log.js e docs continuam gerados por npm run update-log, carregados antes do game.js e sem bloco dormente no HTML'
      );
      assert(
        /^<div class="modal updates-modal hidden" id="updatesModal" role="dialog" aria-modal="true" aria-labelledby="updatesTitle">/.test(updModalHtml) &&
          /id="updatesTitle">Novidades <span class="upd-wordmark-em">Bombarena<\/span><\/h2>/.test(updModalHtml) &&
          /id="updCountPill"/.test(updModalHtml) && /id="updVerPill"/.test(updModalHtml) && /id="btnUpdatesClose"/.test(updModalHtml) &&
          /<aside class="upd-rail"[^>]*>/.test(updModalHtml) && /id="updRailCount"/.test(updModalHtml) && /id="updList"/.test(updModalHtml) &&
          /<section class="upd-stage" id="updStage"/.test(updModalHtml) && /class="upd-stage-bg"/.test(updModalHtml) &&
          /<div class="upd-scroll" id="updScroll" tabindex="0"/.test(updModalHtml) && /id="updFoot"/.test(updModalHtml) &&
          /id="btnUpdPrev"/.test(updModalHtml) && /id="btnUpdNext"/.test(updModalHtml) && /id="updPos"[^>]*aria-live="polite"/.test(updModalHtml) &&
          /id="updPrevVer"/.test(updModalHtml) && /id="updNextVer"/.test(updModalHtml) &&
          /id="updScroll"[\s\S]{0,700}id="btnUpdPrev"[\s\S]{0,400}id="updPos"[\s\S]{0,400}id="btnUpdNext"/.test(updModalHtml),
        'novidades: HTML do modal próprio #updatesModal (topo com marca/versão/fechar, rail da linha do tempo, palco com rolagem e rodapé fixo de navegação)'
      );
      assert(
        themes.length === versions.length && themes.length >= 31 &&
          versions.every((v) => themeByVer.has(v.version) && patterns.includes(themeByVer.get(v.version).pattern)) &&
          patterns.every((p) => new RegExp(`\\.upd-shell\\[data-upd-pattern="${p}"\\] \\.upd-stage-bg::before`).test(cssText)) &&
          /'V1\.9\.1': \{ slug: 'precisao', a: '#7fe6ff', a2: '#ffd166', bg1: '#11122e', bg2: '#1a1c4a', ink: '#04202c', pattern: 'target' \}/.test(updatesSource) &&
          /'V1\.1\.0': \{ slug: 'arena-ritmo', a: '#ffb347', a2: '#ff6b5e', bg1: '#1d0e12', bg2: '#30150f', ink: '#2a1204', pattern: 'rings' \}/.test(updatesSource) &&
          /const UPDATE_THEME_FALLBACK = \{ slug: 'generico',/.test(updatesSource),
        'novidades: tema próprio (cor de destaque, secundária, fundo, tinta e padrão) para todas as versões do update-log.js, com fallback genérico e os 11 padrões CSS data-upd-pattern'
      );
      assert(
        bannersOk && genericBanner.length > 3000 && /<svg[^>]*width="1500"[^>]*height="360"[^>]*viewBox="0 0 1500 360"/.test(genericBanner) &&
          !/<script|<image|href="http|xlink:href/.test(genericBanner) && fs.readdirSync(bannerDir).filter((f) => /^banner-.+\.svg$/.test(f)).length === themes.length + 1,
        'novidades: um banner SVG 1500×360 próprio por versão em public/assets/updates/ + banner-generico.svg de fallback (sem scripts ou imagens externas)'
      );
      assert(
        /function splitUpdateItem\(text\) \{[\s\S]{0,900}UPDATE_ICON_RE/.test(updatesSource) && parseOk &&
          /function appendUpdateInline\(parent, text\)/.test(updatesSource) &&
          /function buildUpdatesRail\(\) \{[\s\S]{0,400}if \(!list\) return false;/.test(updatesSource) &&
          /upd-item-art/.test(updatesSource) && /dataset\.updIdx/.test(updatesSource) && /aria-current/.test(updatesSource) &&
          /function renderUpdateScreen\(entry, index, total\) \{[\s\S]{0,400}if \(!scroll\) return;/.test(updatesSource) &&
          /upd-hero-art/.test(updatesSource) && /appendUpdateInline\(p, item\.body\)/.test(updatesSource) && /upd-sublist/.test(updatesSource) &&
          /function selectUpdate\(index, opts\) \{[\s\S]{0,400}updIndex = next;/.test(updatesSource) &&
          /--u-a/.test(updatesSource) && /--u-a2/.test(updatesSource) && /--u-bg1/.test(updatesSource) && /--u-bg2/.test(updatesSource) && /--u-ink/.test(updatesSource) &&
          /dataset\.updPattern = theme\.pattern/.test(updatesSource) && /dataset\.updTheme = entry\.version/.test(updatesSource) &&
          /function openUpdatesModal\(\)/.test(updatesSource) && /function closeUpdatesModal\(\)/.test(updatesSource) && /function initUpdatesUi\(\)/.test(updatesSource) &&
          /ArrowDown/.test(updatesSource) && /Home/.test(updatesSource) && /End/.test(updatesSource) &&
          /e\.target === modal/.test(updatesSource) && /btnUpdatesClose/.test(updatesSource) && /btnUpdPrev/.test(updatesSource) && /btnUpdNext/.test(updatesSource) &&
          /upd-toc-item/.test(updatesSource) && !/\.innerHTML\s*=|insertAdjacentHTML/.test(updatesSource) && !/eval\(|new Function/.test(updatesSource),
        'novidades: renderizador seguro em DOM (sem innerHTML) — separa ícone/título/corpo de todos os itens, monta rail com mini-banners, herói com banner, cartões, sublistas, índice, tema por CSS vars, navegação por teclado (setas/Home/End) e troca de versão'
      );
      assert(
        /\.upd-shell\s*\{[\s\S]{0,1400}width:\s*min\(1960px, 95vw, 172vh\);/.test(cssText) &&
          /\.upd-shell\s*\{[\s\S]{0,1400}height:\s*min\(1020px, 92vh\);/.test(cssText) &&
          /--u-a:\s*#ffb02e;/.test(cssText) && /--u-a2:\s*#a77bff;/.test(cssText) && /--u-bg1:\s*#0f1026;/.test(cssText) && /--u-bg2:\s*#1c1a44;/.test(cssText) && /--u-ink:\s*#291a02;/.test(cssText) &&
          /\.upd-top\s*\{/.test(cssText) && /\.upd-rail\s*\{/.test(cssText) && /\.upd-item\s*\{/.test(cssText) && /\.upd-item\.is-active\s*\{/.test(cssText) &&
          /\.upd-hero\s*\{/.test(cssText) && /\.upd-hero-art\s*\{/.test(cssText) && /\.upd-body\s*\{/.test(cssText) && /\.upd-card\s*\{/.test(cssText) && /\.upd-card\.is-current\s*\{/.test(cssText) &&
          /\.upd-toc-item\.is-active\s*\{/.test(cssText) && /\.upd-foot\s*\{/.test(cssText) && /\.upd-nav\s*\{/.test(cssText) &&
          /@keyframes updPop\b/.test(cssText) && /@keyframes updScreenIn\b/.test(cssText) && /@keyframes updCardFlash\b/.test(cssText) &&
          !/\.update-log\b|\.news-notice\b|@keyframes newsNotice/.test(cssText) &&
          /@media \(max-height: 760px\)[\s\S]{0,600}\.upd-hero/.test(cssText),
        'novidades: CSS próprio do modal (shell widescreen/ultrawide 1960×1020 limitado a 95vw/92vh, tema por variáveis, rail com mini-banners, herói/banner, cartões, índice, rodapé e animações), sem sobras do update-log/aviso antigos'
      );
      assert(
        /\{ id: 'updatesModal', canClose: \(\) => true, close: \(\) => closeUpdatesModal\(\) \}/.test(gameJsText) &&
          /updatesModal: '#updScroll'/.test(gameJsText) &&
          /closeTopEscLayer\(\);/.test(gameJsText) &&
          /renderUpdateScreen\(entry, next, total\);/.test(updatesSource),
        'novidades: Esc fecha pelo ESC_LAYERS, foco preso e inicial em #updScroll pelo ModalShell e devolução do foco ao abridor'
      );
      const forbidden = /Render|MapFx|RNG|px\/ms|sessionStorage|\btier\b|sprites?|canvas|\bOGG\b|WebKit|Open Graph|manifest|\bcommit\b|\bbranch\b|README|servidor oficial|\btestes?\b|\bHUD\b|\bmodais?\b|\bmodal\b|jingle|\bfade\b|\bbuffs?\b|\bsessão\b|\blayout\b|\bmobile\b|analógico|\bHz\b|dano negado|\bcarregamento\b|\bviewport\b|\bSVG\b|\bPNG\b|\bWebP\b|\bWebAudio\b|\bDOM\b/i;
      assert(
        /"source":\s*"docs\/update-log-jogador\.md"/.test(updateLogJsText) && !forbidden.test(updateLogJsText),
        'update log do jogador: histórico completo sem termos internos ou referências de desenvolvimento (com Campos Gramados liberado na V1.8.0, os nomes do mapa e dos eventos podem aparecer)'
      );
    }

    // v1.7.0: rework visual (ícones SVG, arte do menu, tokens novos, shell de
    // modal com focus trap) e sprites de FX integrados ao mapa.
    assert(
      /class="icon"[\s\S]{0,160}href="\/assets\/ui\/icons\.svg#i-/.test(htmlText) &&
        /id="btnSound"[^>]*><svg[^>]*><use href="\/assets\/ui\/icons\.svg#i-sound-on"/.test(htmlText) &&
        /id="btnHelp"[^>]*><svg[^>]*><use href="\/assets\/ui\/icons\.svg#i-help"/.test(htmlText) &&
        /id="btnSettings"[^>]*><svg[^>]*><use href="\/assets\/ui\/icons\.svg#i-settings"/.test(htmlText) &&
        /id="btnMenuCreate"[\s\S]{0,400}href="\/assets\/ui\/icons\.svg#i-plus"/.test(htmlText) &&
        /id="btnMenuJoin"[\s\S]{0,400}href="\/assets\/ui\/icons\.svg#i-search"/.test(htmlText) &&
        !/class="hero-mascot"|class="menu-art"|mascot-bomb|hero-banner/.test(htmlText) &&
        !/id="btnSound"[^>]*>[^<]*🔊/.test(htmlText) && !/id="btnHelp"[^>]*>[^<]*\?</.test(htmlText) &&
        !/class="modal-close"[^>]*>✕</.test(htmlText) && /assets\/ui\/icons\.svg#i-close/.test(htmlText),
      'v1.7.1: controles críticos usam o sprite SVG /assets/ui/icons.svg (currentColor); o banner/mascote do menu foi removido (menu clássico restaurado)'
    );
    assert(
      /--sp-4:\s*16px;/.test(cssText) && /--shadow-lg:/.test(cssText) && /--dur-med:\s*0\.25s;/.test(cssText) && /--icon-md:\s*20px;/.test(cssText) &&
        /\.icon\s*\{/.test(cssText) && !/\.menu-art|\.hero-mascot|mascotBob|mascot-bomb|hero-banner/.test(cssText),
      'v1.7.1: tokens novos (espaço, sombra, tipografia, movimento, ícone) e classe .icon no CSS; sem banner/mascote no menu (menu clássico)'
    );
    assert(
      /function uiIcon\(name, cls\)/.test(gameJsText) && /function updateSoundBtn\(\)[\s\S]{0,260}uiIcon\(S\.soundOn \? 'sound-on' : 'sound-off'\)/.test(gameJsText) &&
        /uiIcon\(muted \? 'sound-off' : ch === 'music' \? 'music' : 'sound-on'\)/.test(gameJsText) &&
        /const ModalShell = \(\(\) => \{/.test(gameJsText) && /function onTrapKey\(e\)/.test(gameJsText) && /ModalShell\.init\(\);/.test(gameJsText) &&
        /openers\.set\(el,/.test(gameJsText) && /op\.focus\(\{ preventScroll: true \}\)/.test(gameJsText) && /attributeFilter: \['class'\]/.test(gameJsText),
      'v1.7.0: ícones do som/mudo pelo sprite e shell de modal genérico (focus trap com Tab, foco inicial e devolução do foco ao abridor)'
    );
    assert(
      /const FxSprites = \(\(\) => \{/.test(gameJsText) && /FxSprites\.configure\(fxMapId \|\| '', arenaFx\.sprites\)/.test(gameJsText) &&
        /FxSprites\.get\('gemIdle'\)/.test(gameJsText) && /FxSprites\.get\('gemCharge'\)/.test(gameJsText) && /FxSprites\.get\('gemDischarge'\)/.test(gameJsText) &&
        /const GEM_DISCHARGE_MS = 900;/.test(gameJsText) && /const imgAspect = portrait \? 9 \/ 16 : 2048 \/ 864;/.test(gameJsText) &&
        /orbitPhase\[i\] \+= dt \* RINGS\[i\]\.speed \* spin;/.test(gameJsText) &&
        /if \(!uiCover\.overlayHidden\) \{ lastNow = 0; return; \}/.test(gameJsText) &&
        /FxSprites\.get\('boltMark'\)/.test(gameJsText) && /FxSprites\.get\('boltArrive'\)/.test(gameJsText) &&
        /const sprKey = 'boltBurst';/.test(gameJsText) && /FxSprites\.get\(sprKey\)/.test(gameJsText) &&
        !/boltBurstSingle' : 'boltBurst'/.test(gameJsText) &&
        /boltFx: \[\]/.test(gameJsText) && !/crystalWalls: new Set\(\)/.test(gameJsText) && !/FxSprites\.get\('crystal'\)|FxSprites\.get\('rune'\)/.test(gameJsText) &&
        /spr\('pollen'\)/.test(gameJsText) && /spr\('butterfly'\)/.test(gameJsText) &&
        /if \(uiCover\.modal \|\| !uiCover\.overlayHidden\) return;/.test(gameJsText) &&
        /const sig = \(S\.themeMapId \|\| ''\) \+ '\|' \+ dpr \+ '\|' \+ snap\.map \+ '\|' \+ sprSig;/.test(gameJsText),
      'v1.8.0/v1.10: sprites de FX por mapa entram no jogo com fallback procedural (gema idle/carga/descarga no MapFx com órbitas integradas por dt, anéis procedurais, descarga de 900 ms, âncora pela proporção real 2048×864/9:16 e pausa com overlay; boltArrive/boltBurst/boltMark no Raio — sempre em cruz, sem usar boltBurstSingle; pólen/borboleta no ambiente), o cache do tabuleiro não depende mais de cristais e o ambiente pausa com modal aberto'
    );
    assert(
      /function coverRect\(imgAspect\)/.test(gameJsText) && /function drawWindmill\(dt, frozen\)/.test(gameJsText) &&
        /FxSprites\.get\(wm\.spriteKey \|\| 'windmillRotor'\)/.test(gameJsText) &&
        /const hasWindmill = !!\(fx && fx\.windmill\);/.test(gameJsText) && /const hasGem = !!\(fx && fx\.gem\);/.test(gameJsText) &&
        /rotorPhase = \(rotorPhase \+ dt \* 0\.001 \* speed \* gustRotorRate\)/.test(gameJsText) && /if \(hasWindmill\) drawWindmill\(dt, false\);/.test(gameJsText) &&
        /return \{ x: \(cw - rw\) \/ 2, y: \(ch - rh\) \/ 2, w: rw, h: rh, cw, ch \};/.test(gameJsText) &&
        /coverRect\(portrait \? 9 \/ 16 : 2048 \/ 864\)/.test(gameJsText) && !/coverRect\(portrait \? 9 \/ 16 : 16 \/ 9\)/.test(gameJsText) &&
        /const hubY = rc\.y \+ \(art\.baseY - wm\.hub \* art\.h\) \* rc\.h;/.test(gameJsText) &&
        /if \(hasGem \|\| \(!hasWindmill && !hasMeadow && !hasLab\)\) return clear\(\);/.test(gameJsText) && /drawWindmill\(0, true\)/.test(gameJsText) &&
        /if \(!hasGem && hasWindmill\) \{ lastNow = 0; return; \}/.test(gameJsText),
      'v1.8.0: Campos Gramados anima o rotor do moinho no MapFx (sprite windmillRotor ancorado pela arte cover 2048×864 (21:9)/9:16, giro por dt limitado e multiplicado por gustRotorRate na Rajada (moinho a 5× no pico, contra 2× do resto do cenário), congelado em modal/overlay, parado em prefers-reduced-motion e limpo fora do jogo), mantendo a gema da Arena Voltaica intacta'
    );
    assert(
      /function drawWindmillFlag\(t, frozen\)/.test(gameJsText) && /function drawSunRays\(t, frozen\)/.test(gameJsText) &&
        /const sheet = spr\(fl\.spriteKey \|\| 'windmillFlag'\);/.test(gameJsText) &&
        /const fi = frozen \? 0 : \(\(Math\.floor\(t \* fps\) % frames\) \+ frames\) % frames;/.test(gameJsText) &&
        /const dx = rc\.x \+ art\.cx \* rc\.w - fl\.attachX \* dw;/.test(gameJsText) &&
        /drawSunRays\(sceneT, frozen\);/.test(gameJsText) && /drawWindmillFlag\(sceneT, frozen\);/.test(gameJsText) &&
        /const tt = frozen \? 0 : t;/.test(gameJsText) && /const SUN_STEPS = \[/.test(gameJsText) &&
        /b\.arc\(px, py, R, ang - half, ang \+ half\);/.test(gameJsText) &&
        /b\.globalCompositeOperation = 'destination-out';/.test(gameJsText) &&
        /c\.globalCompositeOperation = 'lighter';\s+c\.drawImage\(sunBuf, bx0, by0, bw, bh\);/.test(gameJsText) &&
        /const fan = 0\.032 \* Math\.sin\(tt \* 0\.21 \+ 0\.6\) \+ 0\.012 \* Math\.sin\(tt \* 0\.47 \+ 1\.7\);/.test(gameJsText) &&
        /const strength = \(Number\.isFinite\(sun\.strength\) \? sun\.strength : 0\.25\) \* \(1 \+ 0\.3 \* gustK\);/.test(gameJsText) &&
        /const fps = Number\.isFinite\(fl\.fps\) && fl\.fps > 0 \? fl\.fps : 12;/.test(gameJsText) &&
        /const speed = Number\.isFinite\(wm\.speed\) \? wm\.speed : 0\.8;/.test(gameJsText) &&
        /let sunNo = 0, sunDrawnNo = -1, sunKey = '', sunGradKey = '';/.test(gameJsText) &&
        /const SUN_DS = 4;/.test(gameJsText) && /const sw = Math\.max\(2, Math\.ceil\(bw \/ SUN_DS\)\);/.test(gameJsText) &&
        /if \(resize \|\| key !== sunKey \|\| \(!frozen && sunNo - sunDrawnNo >= 2\)\) \{/.test(gameJsText) &&
        /if \(gKey !== sunGradKey\) \{/.test(gameJsText) &&
        /b\.globalAlpha = Math\.max\(0, Math\.min\(1, ha\)\);/.test(gameJsText),
      'v1.9: MapFx desenha a bandeirola do moinho (sprite sheet windmillFlag, quadro por floor(t*fps), âncora no mastro, quadro 0 em prefers-reduced-motion) e os raios de sol aditivos (fx.sun em buffer próprio com fade antes do horizonte, feixes em cunhas com oscilação/pulso, fase zero em reduced-motion) dentro de drawMeadow, congelando com modal/overlay/aba oculta; na Rajada de Vento (gustK) o leque ganha +30% de brilho e bandeirola/sol seguem sceneT acelerado por sceneRate (2× no pico), enquanto o rotor do moinho multiplica a fase por gustRotorRate (pico próprio de 5×, maior que o do cenário); buffer do sol a 1/4 da resolução (SUN_DS = 4) reconstruído a cada 2 quadros pintados com gradientes em cache'
    );
    // v1.8.x: cenário de Campos Gramados no #mapFx (fx.meadow) e arena sem
    // ambiente de prado (drawAmbient só trata 'storm').
    {
      const ambMatch = gameJsText.match(/function drawAmbient\(now\) \{[\s\S]*?\n  \}/);
      const ambSrc = ambMatch ? ambMatch[0] : '';
      assert(
        /meadow: \{[\s\S]{0,200}windDir: -1/.test(mapsSrc) && /swayWideL: 'fx\/meadow-sway-wide-l\.webp'/.test(mapsSrc) &&
          /const hasMeadow = !!\(fx && fx\.meadow\);/.test(gameJsText) &&
          /if \(!hasGem && !hasWindmill && !hasMeadow && !hasLab\) return clear\(\);/.test(gameJsText) &&
          /if \(!hasGem && hasMeadow\) \{ lastNow = 0; return; \}/.test(gameJsText) &&
          /if \(hasMeadow\) drawMeadow\(0, true\);/.test(gameJsText) &&
          /if \(hasMeadow\) drawMeadow\(dt, false\);/.test(gameJsText) &&
          /function drawMeadow\(dt, frozen\)/.test(gameJsText) && /function drawSway\(t, frozen\)/.test(gameJsText) &&
          /function drawWindLines\(t\)/.test(gameJsText) && /function drawPetals\(t\)/.test(gameJsText) &&
          /function drawPollen\(t\)/.test(gameJsText) && /function drawButterflies\(t\)/.test(gameJsText) &&
          /function meadowDir\(\)/.test(gameJsText) && /fx\.meadow\.windDir === 1 \? 1 : -1/.test(gameJsText) &&
          /sceneT \+= dt \* 0\.001 \* sceneRate;/.test(gameJsText) &&
          /const sceneTarget = hasMeadow \|\| hasWindmill \? meadowGustSceneTarget\(now\) : 0;|gustSceneBoost = meadowFx \? meadowGustSceneTarget\(now\) : 0;/.test(gameJsText) &&
          /withAirCtx\(false, rect, \(\) => drawWindLines\(sceneT\)\);/.test(gameJsText) &&
          /withAirCtx\(true, rect, \(\) => drawWindLines\(sceneT\)\);/.test(gameJsText) &&
          /id="arenaFront"/.test(htmlText) && /\.arena-fx\s*\{/.test(cssText) && /\.arena-fx\s*\{[^}]*z-index:\s*var\(--z-2\);/s.test(cssText) &&
          /function frontRect\(\)/.test(gameJsText) && /function withAirCtx\(front, rect, fn\)/.test(gameJsText) &&
          /g\.setTransform\(frontScale, 0, 0, frontScale, -rect\.left \* frontScale, -rect\.top \* frontScale\);/.test(gameJsText) &&
          /g\.clip\('evenodd'\);/.test(gameJsText) && /withAirCtx\(false, rect, particles\);/.test(gameJsText) && /withAirCtx\(true, rect, particles\);/.test(gameJsText) &&
          /frontC\.clearRect\(0, 0, frontCv\.width, frontCv\.height\)/.test(gameJsText) && /clearFront\(\);/.test(gameJsText) &&
          /const bend = -\(0\.046 \+ 0\.036 \* wave \+ 0\.030 \* gust \+ 0\.008 \* flutter \+ storm\) \* dir;/.test(gameJsText) &&
          /const wave = Math\.sin\(t \* 1\.65 \+ ph\);/.test(gameJsText) && /const gust = 0\.5 \+ 0\.5 \* Math\.sin\(t \* 0\.55 \+ ph \* 0\.73 \+ 0\.4\);/.test(gameJsText) &&
          /const flutter = Math\.sin\(t \* 5\.3 \+ ph \* 2\.1 \+ \(r\[0\] \/ artW\) \* 7\.0\);/.test(gameJsText) &&
          /const storm = gustK \* \(0\.085 \+ 0\.026 \* Math\.sin\(t \* 6\.4 \+ ph \* 1\.7\)\);/.test(gameJsText) &&
          /const slots = 8;/.test(gameJsText) && !/8 \+ Math\.round\(6 \* gustK\)/.test(gameJsText) && /const period = 3\.6 \+ \(i % 3\) \* 0\.95;/.test(gameJsText) &&
          /const amp = \(5 \+ 9 \* \(h0 \/ 0\.86\)\) \* u \* \(h2 > 0\.5 \? 1 : -1\) \* \(1 \+ 0\.35 \* gustK\);/.test(gameJsText) &&
          /const a0 = Math\.min\(0\.92, \(0\.20 \+ 0\.10 \* h1\) \* fade \* \(1 \+ 0\.5 \* gustK\)\);/.test(gameJsText) &&
          /const speed = 34 \+ \(i % 3\) \* 12;/.test(gameJsText) && /const speed = 20 \+ \(i % 4\) \* 8;/.test(gameJsText) && /const speed = 26 \+ \(i % 4\) \* 9;/.test(gameJsText) &&
          /const period = Number\.isFinite\(b\.period\) \? b\.period : 22;/.test(gameJsText) &&
          /const fi = \(\(Math\.floor\(t \* \(13 \+ \(i % 3\) \* 2\) \+ i \* 2\) % frames\) \+ frames\) % frames;/.test(gameJsText) &&
          !/1 \+ 0\.8 \* gustK/.test(gameJsText) && !/1 \+ 0\.9 \* gustK/.test(gameJsText) && !/1 \+ 1\.1 \* gustK/.test(gameJsText) && !/1 \+ 0\.7 \* gustK/.test(gameJsText) && !/10 \* gustK/.test(gameJsText) &&
          /function meadowGustTarget\(now\)/.test(gameJsText) && /const gTarget = meadowFx \? meadowGustTarget\(now\) : 0;/.test(gameJsText) &&
          /function meadowGustSceneTarget\(now\)/.test(gameJsText) && /sceneRate = 1 \+ \(gustScenePeak\(\) - 1\) \* gustSceneBoost;/.test(gameJsText) &&
          /gustRotorRate = 1 \+ \(GUST_ROTOR_PEAK - 1\) \* gustSceneBoost;/.test(gameJsText) &&
          /rotorPhase = \(rotorPhase \+ dt \* 0\.001 \* speed \* gustRotorRate\)/.test(gameJsText) &&
          /const headX = dir < 0 \? rc\.x \+ rc\.w \+ pad - k \* span : rc\.x - pad - len \+ k \* span;/.test(gameJsText) &&
          /spr\('pollen'\)/.test(gameJsText) && /spr\('butterfly'\)/.test(gameJsText) &&
          /const pollen = spr\('pollen'\);/.test(gameJsText) && /const sheet = spr\('butterfly'\);/.test(gameJsText) &&
          /function tintedSheet\(sheet, filter\)/.test(gameJsText) && /const art = tintedSheet\(sheet, b\.filter\);/.test(gameJsText) && !/c\.filter = b\.filter/.test(gameJsText) &&
          /if \(frontRectVal\) return frontRectVal;/.test(gameJsText) && /frontRectVal = fr\.width > 0 && fr\.height > 0/.test(gameJsText) &&
          ambSrc.length > 200 && /if \(mode !== 'storm'\) return;/.test(ambSrc) && !/meadow/.test(ambSrc.replace(/Campos Gramados não tem ambiente dentro[\s\S]*?fx\.meadow\)\./, '')) &&
          !/'pollen'\)|'butterfly'\)|rgba\(226, 255, 198/.test(ambSrc),
        'v1.9: cenário de Campos Gramados (fx.meadow): fundo no #mapFx atrás da arena (flores com cisalhamento, moinho, bandeirola, raios de sol) e efeitos aéreos (riscos de vento, pétalas, pólen, borboletas, windDir -1) passando POR CIMA da arena pelo #arenaFront (canvas .arena-fx dentro do .arena-shell, z var(--z-2) acima do #arena e abaixo de faixas/overlay z 4/5/6), com o #mapFx recortado fora do retângulo da arena (clip evenodd) para a passagem contínua pelas bordas sem duplicar; pose neutra/limpeza da frente em prefers-reduced-motion e congelamento em modal/overlay; a Rajada de Vento acelera suavemente o cenário (sceneRate = 1 + (pico 2× − 1) × gustSceneEnvelope: rampa de 2 s antes da rajada, pico durante ela e retorno de 2 s depois) em sceneT e, no rotor do moinho, gustRotorRate com pico próprio de 5× (moinho a 5× no pico da rajada), e gustK (alvo pelo gustEnvelope do empurrão) muda a POSE — flores mais inclinadas para a esquerda (storm), riscos de vento com curva/brilho maiores (+35%/+50%, mesmos 8 slots, período, comprimento e grossura) e sol +30% mais brilhante; borboletas usam matiz pré-aplicada em cache (tintedSheet, sem ctx.filter por quadro) e frontRect reaproveita a medição do ensure(); drawAmbient do canvas da arena só mantém a tempestade da Arena Voltaica'
      );
    }
    // v1.9.x: moinho a 5× no pico da Rajada de Vento — pico próprio do rotor
    // (GUST_ROTOR_PEAK) maior que o do resto do cenário (RULES.GUST_SCENE_PEAK).
    {
      const rulesLocal = require('../shared/rules.js');
      const rotorPeakMatch = gameJsText.match(/const GUST_ROTOR_PEAK = ([0-9.]+);/);
      const rotorPeak = rotorPeakMatch ? Number(rotorPeakMatch[1]) : NaN;
      const rotorRateCalc = gameJsText.match(/sceneRate = 1 \+ \(gustScenePeak\(\) - 1\) \* gustSceneBoost;\s*gustRotorRate = 1 \+ \(GUST_ROTOR_PEAK - 1\) \* gustSceneBoost;/);
      const rotorCalcAt = gameJsText.indexOf('gustRotorRate = 1 + (GUST_ROTOR_PEAK - 1) * gustSceneBoost;');
      const meadowDrawAt = gameJsText.indexOf('if (hasMeadow) drawMeadow(dt, false);');
      const windmillDrawAt = gameJsText.indexOf('if (hasWindmill) drawWindmill(dt, false);');
      assert(
        rotorPeak === 5 && rotorPeak > rulesLocal.GUST_SCENE_PEAK && /Pico de giro do rotor do moinho/.test(gameJsText) &&
          /let gustRotorRate = 1;/.test(gameJsText) &&
          !!rotorRateCalc && rotorCalcAt > 0 && meadowDrawAt > rotorCalcAt && windmillDrawAt > rotorCalcAt &&
          /sceneT \+= dt \* 0\.001 \* sceneRate;/.test(gameJsText) &&
          /drawWindmillFlag\(sceneT, frozen\);/.test(gameJsText) &&
          /rotorPhase = \(rotorPhase \+ dt \* 0\.001 \* speed \* gustRotorRate\) % \(Math\.PI \* 2\);/.test(gameJsText) &&
          !/speed \* sceneRate/.test(gameJsText) &&
          (gameJsText.match(/gustRotorRate = 1;/g) || []).length >= 4 &&
          /const speed = Number\.isFinite\(wm\.speed\) \? wm\.speed : 0\.8;/.test(gameJsText),
        'v1.9.x: moinho a 5× no pico da Rajada de Vento (GUST_ROTOR_PEAK = 5 > RULES.GUST_SCENE_PEAK = 2; gustRotorRate = 1 + 4 × gustSceneBoost calculado junto de sceneRate e antes de drawWindmill, resetado em configure/clear/reduced-motion, com sceneT e a bandeirola mantendo o 2× do cenário)'
      );
    }
    assert(
      /const FX_PIXEL_BUDGET = 1\.7e6;/.test(gameJsText) && /const FX_LOW_BUDGET = 0\.9e6;/.test(gameJsText) &&
        /const FX_FRONT_BUDGET = 1\.0e6;/.test(gameJsText) && /const FX_FRONT_LOW_BUDGET = 0\.6e6;/.test(gameJsText) &&
        /const FX_MEADOW_PACE = 33;/.test(gameJsText) && /const FX_LOW_PACE = 50;/.test(gameJsText) &&
        /const FX_GEM_HOT_PACE = 20;/.test(gameJsText) && !/FX_DECO_BUDGET/.test(gameJsText) &&
        /const dpr = Math\.max\(0\.5, Math\.min\(rawDpr, Math\.sqrt\(budget \/ \(w \* h\)\)\)\);/.test(gameJsText) &&
        /const fdpr = Math\.max\(0\.5, Math\.min\(rawDpr, Math\.sqrt\(fbudget \/ \(fw \* fh\)\)\)\);/.test(gameJsText) &&
        /if \(\(hasMeadow \|\| hasLab\) && !hasGem\) \{/.test(gameJsText) && /now - lastPaint < pace\) return;/.test(gameJsText) &&
        /frameEma \+= \(g - frameEma\) \* 0\.06;/.test(gameJsText) && /if \(slowAcc > 1200 && fxLoadTier === 0\) \{/.test(gameJsText) &&
        /if \(fxLoadTier === 1 && calmAcc > 6000\) \{/.test(gameJsText) &&
        /const perfKey = \(fx && fx\.meadow \? 1 : 0\)/.test(gameJsText) && /if \(perfKey !== fxPerfKey\) \{/.test(gameJsText) &&
        /if \(layoutDirty \|\| docW <= 0 \|\| paintAge >= 12\) \{/.test(gameJsText) &&
        /frontRectVal = fr\.width > 0 && fr\.height > 0/.test(gameJsText) &&
        /function invalidate\(\)/.test(gameJsText) && /MapFx\.invalidate\(\);/.test(gameJsText) &&
        /const cw = docW \|\| \(de && de\.clientWidth\) \|\| vw \|\| 1;/.test(gameJsText) && /const ch = docH \|\| \(de && de\.clientHeight\) \|\| vh \|\| 1;/.test(gameJsText) &&
        /let lastFxCall = 0, lastPaint = 0;/.test(gameJsText) &&
        !/if \(cv && !isOnScreen\(cv\)\)/.test(gameJsText) && !/const dpr = Math\.min\(2, window\.devicePixelRatio \|\| 1\);/.test(gameJsText),
      'v1.9 (perf): Campos Gramados redesenha o cenário a ~30 fps (tier leve ~20 fps, 0,9 MPx no #mapFx e 0,6 MPx no #arenaFront se o EMA de quadros passar de 21 ms por ~1,2 s, recuperando após ~6 s; fora do tier com gema/Arena Voltaica; a medição só zera ao trocar prado ↔ gema, não a cada reaplicação do tema na rodada), limita #mapFx a 1,7 MPx e #arenaFront a 1,0 MPx efetivos (teto de dpr em telas 2x/4K), mede rect/viewport a cada 12 quadros pintados ou via MapFx.invalidate() (fitArena) em vez de getBoundingClientRect/clientWidth por quadro, e o buffer do sol roda a 1/4 da resolução a cada 2 quadros pintados'
    );
    assert(
      /function drawSecondaryGems/.test(gameJsText) && /function drawDebris/.test(gameJsText) && /function drawVisualBolt/.test(gameJsText) &&
        /fx\.gems/.test(gameJsText) && /fx\.debris/.test(gameJsText) && /function artToScreen/.test(gameJsText) && /r: Math\.max\(10, \(r \|\| 14\) \* sc\)/.test(gameJsText) &&
        /FxSprites\.get\('debris'\)/.test(gameJsText) && /roundProgress\(now, ev\)/.test(gameJsText) &&
        /gemInterval\(g, /.test(gameJsText) && /1 - 0\.73 \* prog/.test(gameJsText) &&
        /g\.mode = 'charge'/.test(gameJsText) && /g\.mode = 'discharge'/.test(gameJsText) &&
        /if \(!playing \|\| age >= GEM_DISCHARGE_MS\)/.test(gameJsText) && /if \(roundKey !== lastRoundKey\)/.test(gameJsText) && /roundKey = snap && snap\.phase === 'playing' \? String\(snap\.round\) : ''/.test(gameJsText) && !/snap\.round \+ '\|'/.test(gameJsText) && /ev\.limitIn != null \? ev\.limitIn : ev\.limitMs/.test(gameJsText) &&
        /drawDebris\(now\);/.test(gameJsText) && /drawSecondaryGems\(now, dt, ev, !!ev\);/.test(gameJsText) &&
        /resetSecondary\(\);/.test(gameJsText) && !/gemStrike|crystalWalls/.test(gameJsText),
      'v1.8.x: MapFx anima as gemas secundárias (idle/charge/discharge por gema; raio roxo visual drawVisualBolt para fora, sem mirar casas; intervalo encolhe com o avanço da rodada via ev.limitMs/S.snapAt) e os destroços flutuantes (atlas debris via FxSprites), mapeando px da arte para a tela com cover e pausando junto com o MapFx (modal/overlay/aba oculta/reduced-motion)'
    );
    // Otimização da Arena Voltaica (MapFx): drawOrbit em lotes, pacing por
    // estado da gema principal, camada de decoração a ~30 fps e tier leve.
    {
      const giMatch = gameJsText.match(/function gemPaceInfo\(now, ev, snapAt, strikeMs\) \{[\s\S]*?\n  \}/);
      let calcGemInfo = null;
      if (giMatch) {
        try {
          calcGemInfo = new Function('now', 'ev', 'snapAt', 'strikeMs', 'GEM_DISCHARGE_MS', 'FX_GEM_HOT_MS', giMatch[0] + '\nreturn gemPaceInfo(now, ev, snapAt, strikeMs);');
        } catch (_) { calcGemInfo = null; }
      }
      const gemDisMs = Number((gameJsText.match(/const GEM_DISCHARGE_MS = (\d+);/) || [])[1]);
      const gemHotMs = Number((gameJsText.match(/const FX_GEM_HOT_MS = (\d+);/) || [])[1]);
      const mkEv = (inMs) => ({ kind: 'voltaic-gem', strikes: { pending: inMs == null ? [] : [{ x: 3, y: 4, in: inMs }], warnMs: 2000 } });
      const giIdle = calcGemInfo ? calcGemInfo(5000, mkEv(null), 5000, -1e9, gemDisMs, gemHotMs) : null;
      const giMorna = calcGemInfo ? calcGemInfo(5000, mkEv(1500), 5000, -1e9, gemDisMs, gemHotMs) : null;
      const giHot = calcGemInfo ? calcGemInfo(5000, mkEv(800), 5000, -1e9, gemDisMs, gemHotMs) : null;
      const giLonge = calcGemInfo ? calcGemInfo(5000, mkEv(2000), 5000, -1e9, gemDisMs, gemHotMs) : null;
      const giStale = calcGemInfo ? calcGemInfo(6500, mkEv(100), 5000, -1e9, gemDisMs, gemHotMs) : null;
      const giDis = calcGemInfo ? calcGemInfo(5000, mkEv(null), 5000, 4200, gemDisMs, gemHotMs) : null;
      const giPos = calcGemInfo ? calcGemInfo(5200, mkEv(null), 5000, 4200, gemDisMs, gemHotMs) : null;
      const orbitSrc = gameJsText.slice(gameJsText.indexOf('function drawOrbit('), gameJsText.indexOf('function beamPath('));
      assert(
        /const FX_GEM_HOT_MS = 800;/.test(gameJsText) &&
          /const ORBIT_SEGS = 40;/.test(gameJsText) && /const ORBIT_SEGS_LOW = 28;/.test(gameJsText) &&
          /const ORBIT_BANDS = 4;/.test(gameJsText) && /function buildOrbitTable\(n\)/.test(gameJsText) &&
          /new Float32Array\(ORBIT_SEGS \+ 1\)/.test(gameJsText) &&
          /function drawOrbit\(g, a, front, phases, boost, coreRgb, glowRgb\) \{/.test(gameJsText) &&
          orbitSrc.length > 400 && !/const pts = \[\];/.test(orbitSrc) && !/pts\.push\(/.test(orbitSrc) && !/ringPoint\(/.test(orbitSrc) &&
          /for \(let band = 0; band < ORBIT_BANDS; band\+\+\) \{/.test(orbitSrc) &&
          /g\.stroke\(\);/.test(orbitSrc) && /drawStar4\(/.test(orbitSrc) && /drawBead\(/.test(orbitSrc) &&
          giIdle && !giIdle.pending && giIdle.hot === false &&
          giMorna && giMorna.pending && giMorna.rem === 1500 && giMorna.hot === false &&
          giHot && giHot.pending && giHot.hot === true &&
          giLonge && giLonge.pending && giLonge.rem === 2000 && giLonge.hot === false &&
          giStale && giStale.rem === 0 && giStale.hot === true &&
          giDis && giDis.discharging && giDis.hot === true && giPos && giPos.discharging === false && giPos.hot === false,
        'v1.9.x (perf Arena): drawOrbit sem pontos/objetos por segmento (tabela de seno/cosseno pré-computada, 40 segmentos por anel, 28 no tier leve, 4 faixas de brilho com um caminho/stroke por faixa e passe), mantendo cometa/estrela/runas; janela quente da gema = descarga (<900 ms) ou pending[0] com rem <= FX_GEM_HOT_MS = 800, nunca a mera existência de pending (no fim da rodada pending fica contínuo), com rem limitado a 0'
      );
      assert(
        /function gemPaceInfo\(now, ev, snapAt, strikeMs\)/.test(gameJsText) && /const gemPace = hasGem \? gemPaceInfo\(now, ev, S\.snapAt, strikeAt\) : null;/.test(gameJsText) &&
          /if \(hasMeadow \|\| hasGem \|\| hasLab\) \{/.test(gameJsText) && /if \(\(hasMeadow \|\| hasLab\) && !hasGem\) \{/.test(gameJsText) &&
          /else if \(hasGem && !gemPace\.hot\) \{/.test(gameJsText) &&
          /const pace = fxLoadTier \? FX_LOW_PACE : FX_MEADOW_PACE;/.test(gameJsText) &&
          /if \(lastPaint > 0 && now - lastPaint < pace\) return;/.test(gameJsText) &&
          /if \(slowAcc > 1200 && fxLoadTier === 0\) \{/.test(gameJsText) && /if \(fxLoadTier === 1 && calmAcc > 6000\) \{/.test(gameJsText) &&
          /const perfKey = \(fx && fx\.meadow \? 1 : 0\)/.test(gameJsText) && /if \(perfKey !== fxPerfKey\) \{/.test(gameJsText),
        'v1.9.x (perf Arena): gema principal sem trava na janela quente/descarga e ~30 fps (tier leve 42 ms) em ociosidade/morna; EMA/tier leve roda também com hasGem, com os mesmos limiares do prado (EMA > 21 ms por ~1,2 s → tier 1; volta após ~6 s com EMA < 18,5 ms; zera só quando prado ↔ gema muda)'
      );
      assert(
        /drawDebris\(now\);\s*\n\s*drawSecondaryGems\(now, dt, ev, !!ev\);/.test(gameJsText) &&
          /function drawSecondaryGems\(now, dt, ev, playing\)/.test(gameJsText) &&
          /function drawOrbit\(g, a, front, phases, boost, coreRgb, glowRgb\)/.test(gameJsText) &&
          !/decoCv|drawDecoLayer|clearDeco|FX_DECO_BUDGET/.test(gameJsText) &&
          /let dt = lastNow > 0 \? now - lastNow : 16\.7;/.test(gameJsText) &&
          /if \(dt > 50\) dt = 50;/.test(gameJsText) &&
          /const MapFx = \{ configure, frame: fxFrame, strike, reduced, beamPath, boltBeams, invalidate, arenaRect \};/.test(gameJsText),
        'v1.11 (perf Arena): destroços e gemas secundárias desenhados direto no #mapFx (mesma resolução e ritmo da gema principal, dt limitado a 50 ms), sem canvas offscreen/recomposição; API pública do MapFx intacta'
      );
    }
    // v1.12: cortes gerais (valem para qualquer mapa) — estado de modal/overlay
    // em cache (MutationObserver) em vez de querySelector por tick, rect do
    // #arena reaproveitado nos raios da gema (sem getBoundingClientRect por
    // quadro), e o diagnóstico ?diag=1 mostra o renderizador GPU.
    {
      assert(
        /const uiCover = \{ modal: false, overlayHidden: true, ready: false \};/.test(gameJsText) &&
          /function initUiCoverWatch\(\)/.test(gameJsText) && /new MutationObserver\(uiCoverRefresh\)/.test(gameJsText) &&
          /mo\.observe\(modals\[i\], \{ attributes: true, attributeFilter: \['class'\] \}\)/.test(gameJsText) &&
          /initUiCoverWatch\(\);/.test(gameJsText) &&
          /if \(uiCover\.modal\) \{\s*\n\s*\/\/ O moinho e o cenário/.test(gameJsText) &&
          /if \(!uiCover\.overlayHidden\) \{ lastNow = 0; return; \}/.test(gameJsText) &&
          /if \(uiCover\.modal \|\| !uiCover\.overlayHidden\) return;/.test(gameJsText) &&
          /if \(uiCover\.modal \|\| !uiCover\.overlayHidden\) return false;/.test(gameJsText) &&
          /if \(uiCover\.modal\) return;\s*\n\s*const beams = MapFx\.boltBeams/.test(gameJsText) &&
          /function arenaBlocked\(\) \{[\s\S]{0,320}?return !uiCover\.overlayHidden;\s*\n\s*\}/.test(gameJsText) &&
          !/function arenaBlocked\(\) \{[\s\S]{0,400}?uiCover\.modal/.test(gameJsText.match(/function arenaBlocked\(\) \{[\s\S]*?\n  \}/)[0]) &&
          /function arenaRect\(\) \{/.test(gameJsText) && /arenaRect \};/.test(gameJsText) &&
          /const rect = \(MapFx\.arenaRect && MapFx\.arenaRect\(\)\) \|\| canvas\.getBoundingClientRect\(\);/.test(gameJsText) &&
          /let rect = arenaRectCache;/.test(gameJsText) &&
          /if \(typeof MapFx !== 'undefined' && MapFx && MapFx\.invalidate\) MapFx\.invalidate\(\);/.test(gameJsText) &&
          /WEBGL_debug_renderer_info/.test(gameJsText) && /'gpu ' \+ gpuRenderer/.test(gameJsText) &&
          (gameJsText.match(/document\.querySelector\('\.modal:not\(\.hidden\)'\)/g) || []).length === 1 &&
          (gameJsText.match(/getBoundingClientRect\(\)/g) || []).length < 25,
        'v1.12 (perf geral): modal/overlay em cache (uiCover + MutationObserver) sem querySelector por tick; rect do #arena em cache (MapFx.arenaRect) para raios/beamPath sem getBoundingClientRect por quadro; fitArena invalida o cache; ?diag=1 mostra o renderizador GPU (identifica SwiftShader/software)'
      );
    }
    // v1.8.x (fix): no layout de computador a arena ocupa quase toda a altura e
    // fica por cima do #mapFx; em janelas baixas/largas (widescreen) a arte
    // cobria a gema superior. gemAnchor mantém a gema inteira no vão acima da
    // arena (reduzindo-a se preciso) sem mudar toque/retrato nem telas altas.
    {
      const gemMatch = gameJsText.match(/function gemAnchor\(gem, cachedRect\) \{[\s\S]*?\n  \}/);
      let calcGem = null;
      if (gemMatch) {
        try {
          calcGem = new Function('gem', 'vw', 'vh', 'isDesktopLayout', '$', gemMatch[0] + '\nreturn gemAnchor(gem);');
        } catch (_) { calcGem = null; }
      }
      const gemDef = { x: 50, y: 11.5, portraitY: 12.5 };
      const mkArena = (top) => (id) => (id === 'arena' ? { getBoundingClientRect: () => ({ top, height: 572 }) } : null);
      const low = calcGem ? calcGem(gemDef, 1357, 632, () => true, mkArena(47)) : null;
      const tall = calcGem ? calcGem(gemDef, 1920, 1080, () => true, mkArena(246.3)) : null;
      const touch = calcGem ? calcGem(gemDef, 1357, 632, () => false, mkArena(47)) : null;
      const port = calcGem ? calcGem(gemDef, 390, 844, () => true, mkArena(130)) : null;
      assert(
        !!calcGem && /if \(!portrait && isDesktopLayout\(\)\)/.test(gameJsText) && /const avail = rect\.top - gap;/.test(gameJsText) &&
          low && low.r > 8 && low.y - low.r * 1.18 >= 1.9 && low.y + low.r * 1.18 <= 44.05 &&
          tall && Math.abs(tall.y - 124.2) < 0.2 && Math.abs(tall.r - 54) < 0.2 &&
          touch && Math.abs(touch.y - 72.68) < 0.2 && Math.abs(touch.r - 31.6) < 0.2 &&
          port && Math.abs(port.y - 105.5) < 0.2 && Math.abs(port.r - 26) < 0.2,
        'v1.8.x (fix): gema superior (MapFx) fica inteira no vão acima da arena em viewports widescreen/baixos (ex.: 1357x632 com arena em y=47), reduzindo-se se o vão é curto; preserva a âncora original em telas altas (1920x1080), toque e retrato'
      );
    }
    const iconsRes = await fetch(BASE + '/assets/ui/icons.svg');
    const iconsTxt = await iconsRes.text();
    assert(
      iconsRes.ok && /image\/svg\+xml/.test(iconsRes.headers.get('content-type') || '') && /<symbol id="i-close" viewBox="0 0 24 24"/.test(iconsTxt) &&
        ['i-sound-on', 'i-sound-off', 'i-music', 'i-settings', 'i-help', 'i-fullscreen', 'i-exit-fullscreen', 'i-play', 'i-plus', 'i-search', 'i-link', 'i-door', 'i-user', 'i-edit', 'i-globe', 'i-lock', 'i-gamepad', 'i-close']
          .every((id) => new RegExp('<symbol id="' + id + '" viewBox="0 0 24 24"').test(iconsTxt)) &&
        !/<script|<image|href="http/.test(iconsTxt) && Buffer.byteLength(iconsTxt) <= 15 * 1024,
      'v1.7.0: /assets/ui/icons.svg é servido como SVG (símbolos 24×24 com currentColor, ≤ 15 KB)'
    );
    const goneMascot = await fetch(BASE + '/assets/ui/menu/mascot-bomb.webp');
    const goneBanner = await fetch(BASE + '/assets/ui/menu/hero-banner.webp');
    await goneMascot.arrayBuffer();
    await goneBanner.arrayBuffer();
    assert(
      goneMascot.status === 404 && goneBanner.status === 404 && /<div class="menu-home" id="menuHome">\s*<div class="hero" id="menuGate">/.test(htmlText),
      'v1.7.1: arte de banner/mascote do menu removida de vez (URLs antigas respondem 404) e o menu volta ao layout clássico (hero + 2 cards)'
    );

    // Pausa geral de animações fora da viewport: CSS pausa o elemento e os
    // pseudo-elementos; IntersectionObserver + MutationObserver marcam todos
    // os nós (inclusive criados depois); o canvas da arena e o MapFx param de
    // atualizar/desenhar quando seus canvas saem da tela; gemas secundárias
    // fora da viewport não avançam estado.
    {
      const offSrc = (gameJsText.match(/const OffscreenAnim = \(\(\) => \{[\s\S]*?\n  \}\)\(\);/) || [''])[0];
      const ioObserved = [];
      let ioCb = null;
      let moCb = null;
      let moOpts = null;
      function FakeIO(cb) { ioCb = cb; }
      FakeIO.prototype.observe = function (el) { ioObserved.push(el); };
      function FakeMO(cb) { moCb = cb; }
      FakeMO.prototype.observe = function (target, opts) { moOpts = { target, opts }; };
      const mkEl = (id) => ({
        id, nodeType: 1, kids: [], marks: [],
        classList: { toggle(cls, on) { this.el.marks.push([cls, !!on]); } },
        querySelectorAll() { return this.kids; },
      });
      const body = mkEl('body');
      const child = mkEl('child');
      body.kids = [child];
      body.classList.el = body;
      child.classList.el = child;
      let api = null;
      try {
        api = offSrc ? new Function('document', 'IntersectionObserver', 'MutationObserver', 'OFFSCREEN_ANIM_CLASS', offSrc + '\nreturn OffscreenAnim;')({ body }, FakeIO, FakeMO, 'anim-offscreen') : null;
      } catch (_) { api = null; }
      if (api) api.start();
      const added = mkEl('added');
      const nested = mkEl('nested');
      added.kids = [nested];
      added.classList.el = added;
      nested.classList.el = nested;
      if (moCb) moCb([{ addedNodes: [added, { nodeType: 3 }] }]);
      if (ioCb) {
        ioCb([
          { target: child, isIntersecting: false },
          { target: body, isIntersecting: true },
          { target: nested, isIntersecting: false },
        ]);
      }
      assert(
        /\.anim-offscreen,\s*\n\s*\.anim-offscreen::before,\s*\n\s*\.anim-offscreen::after \{ animation-play-state: paused !important; \}/.test(cssText) &&
          /const OFFSCREEN_ANIM_CLASS = 'anim-offscreen';/.test(gameJsText) && /function isOnScreen\(el\)/.test(gameJsText) &&
          /new IntersectionObserver\(\(entries\) => \{/.test(gameJsText) && /new MutationObserver\(\(muts\) => \{/.test(gameJsText) &&
          /OffscreenAnim\.start\(\);/.test(gameJsText) && !!api && ioObserved.length === 4 &&
          ioObserved[0].id === 'body' && ioObserved[1].id === 'child' && ioObserved[2].id === 'added' && ioObserved[3].id === 'nested' &&
          moOpts && moOpts.target.id === 'body' && moOpts.opts.subtree === true && moOpts.opts.childList === true &&
          child.marks.some((m) => m[0] === 'anim-offscreen' && m[1] === true) &&
          body.marks.some((m) => m[0] === 'anim-offscreen' && m[1] === false) &&
          nested.marks.some((m) => m[0] === 'anim-offscreen' && m[1] === true) &&
          /if \(arenaVisibleAt <= 0 \|\| now - arenaVisibleAt >= 400\) \{\s*arenaVisible = isOnScreen\(canvas\);[\s\S]*?if \(arenaVisible\) \{\s*updateFx\(dtMs \/ 1000\);\s*draw\(now, dtMs\);/.test(gameJsText) &&
          !/if \(cv && !isOnScreen\(cv\)\) \{ lastNow = 0; return; \}/.test(gameJsText) &&
          /\.map-fx\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*width:\s*100%;[^}]*height:\s*100%;/s.test(cssText) &&
          /if \(document\.hidden\) \{ lastNow = 0; return; \}/.test(gameJsText) && /const cull = base\.r \* 8;/.test(gameJsText),
        'pausa geral fora da viewport: CSS pausa animation-play-state via .anim-offscreen; IntersectionObserver/MutationObserver marcam e observam elementos novos; canvas da arena e gemas secundárias param quando fora da tela; o #mapFx (fixo cobrindo a viewport) pausa por tela oculta/modal/overlay sem medir getBoundingClientRect por quadro'
      );
    }

    // Seleção opcional para depuração: SMOKE_ONLY=11,10 roda só esses blocos
    // (os asserts estáticos acima continuam rodando).
    const only = (process.env.SMOKE_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
    const tests = [
      ['1', testRoomWithBots],
      ['1b', testBotLevels],
      ['1c', testBombPredictionAck],
      ['2', testTwoHumansFullMatch],
      ['3', testRoomFullAndLeave],
      ['4', testLobbyDisconnectFreesSlot],
      ['5', testArenaEvents],
      ['6', testSettingsAndPrivateRoom],
      ['7', testSpectators],
      ['8', testRoomsApi],
      ['9', testLobbySwapAndChars],
      ['10', testCharactersAndAbilities],
      ['10c', testNeveCornerPush],
      ['10b', testBotRandomCharAndSwap],
      ['11', testTemporaryPowerups],
      ['12', testV15PowerupCapsAndNukeFlow],
      ['13', testV15NukeThrowValidation],
      ['14', testV153LobbyRemoveMagaNukeRange],
      ['15', testV2NukeFractional],
      ['16', testV2BotlabHeadless],
      ['17', testPrecisionNeveNuke],
      ['18', testV16SharedRulesAndMaps],
      ['19', testV160TimeoutScoring],
      ['20', testV160LeaveBotsToLobby],
      ['21', testV18VoltaicBolt],
      ['22', testV18ReleaseUnlock],
      ['23', testV2ThiefButterfly],
      ['24', testV19Lancador],
      ['25', testLabBlizzard],
    ];
    for (const [name, fn] of tests) {
      if (!only.length || only.includes(name)) await fn();
    }

    assert(!exited, 'servidor não caiu durante os testes');
    console.log(`\nTodos os ${passed} testes passaram.`);
  } catch (err) {
    console.error('\n' + (err && err.stack ? err.stack : err));
    console.error('\n--- log do servidor ---\n' + logs);
    process.exitCode = 1;
  } finally {
    try {
      child.kill();
    } catch (_) {
      /* ignora */
    }
    setTimeout(() => process.exit(process.exitCode || 0), 150);
  }
}

// [23] Borboleta Ladra de Bombas (evento próprio `borboleta-ladra`, Campos
// Gramados): regras/cronograma, fluxo completo in-process (perseguição, bote,
// roubo com pavio pausado, largada em casa livre, morte com bomba, NUKE,
// congelada, alvo morto, fuga de bomba de outro, fim de rodada), snapshot/fx
// e ganchos de desenho no cliente (sem rede; timestamps sintéticos).
async function testV2ThiefButterfly() {
  console.log('\n[23] Borboleta Ladra de Bombas — cronograma, voo/roubo, segurança, visitas casuais, snapshot/fx e desenho');
  const S = require('../server.js');
  const RULES = require('../shared/rules.js');
  const MAPS = require('../shared/maps.js');
  const gameJsText = fs.readFileSync(path.join(__dirname, '..', 'public', 'game.js'), 'utf8');
  const serverJsText = readServerSource();
  const arenaEventsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'arena-events.js'), 'utf8');
  const rulesSrc = fs.readFileSync(path.join(__dirname, '..', 'shared', 'rules.js'), 'utf8');
  const T = S.TILE;
  const NOW0 = 1000000;

  // A) Estático: contrato do evento, constantes e ganchos do cliente/servidor.
  assert(
    MAPS.EVENT_KINDS.join(',') === 'voltaic-gem,meadow-gust,borboleta-ladra,lab-blizzard' &&
      MAPS.eventFor('campos-gramados').kind === 'meadow-gust' && MAPS.eventFor('campos-gramados').name === 'Rajada de Vento' &&
      Array.isArray(MAPS.eventsFor('campos-gramados')) && MAPS.eventsFor('campos-gramados').length === 2 &&
      MAPS.eventsFor('campos-gramados').map((e) => e.kind).join(',') === 'meadow-gust,borboleta-ladra' &&
      MAPS.eventsFor('campos-gramados')[1].name === 'Borboleta Ladra' &&
      MAPS.eventsFor('arena-voltaica').map((e) => e.kind).join(',') === 'voltaic-gem' &&
      MAPS.eventsFor('nao-existe').length === 0,
    'Campos Gramados declara os DOIS eventos (meadow-gust primário/legado + borboleta-ladra) e a Arena Voltaica mantém só voltaic-gem'
  );
  assert(
    Number.isFinite(RULES.THIEF_SPEED) && RULES.THIEF_SPEED === 0.085 &&
      RULES.THIEF_STRIKE_SPEED === 0.18 && RULES.THIEF_STRIKE_DETOUR === 1.1 && RULES.THIEF_FLEE_SPEED === 0.145 &&
      RULES.THIEF_SAFETY_MS === 850 && RULES.THIEF_RECONFIRM_MS === 150 && RULES.THIEF_DROP_SAFETY_MS === 300 &&
      RULES.THIEF_SPAWN_MARGIN === 140 && RULES.THIEF_ORBIT_R === 130 && RULES.THIEF_ORBIT_SQUASH === 0.78 &&
      RULES.THIEF_ORBIT_W === 0.00055 && RULES.THIEF_HOVER_MS === 950 && RULES.THIEF_HOVER_GAP_MS === 3100 &&
      RULES.THIEF_ROAM_MIN_DIST === 130 && RULES.THIEF_CARRY_PAD === 18 && RULES.THIEF_PATH_MAX === 12 &&
      RULES.THIEF_JOIN_MS === 2600 && RULES.THIEF_FLAME_GRACE_MS === 180 &&
      RULES.THIEF_DROP_R === 12 && RULES.THIEF_DROP_ETA_PAD_MS === 250 &&
      RULES.THIEF_DROP_RETRY_MS === 200 && RULES.THIEF_DROP_ROAM_R === 150 &&
      RULES.THIEF_TRAP_IDLE_MS === 600 && RULES.THIEF_TRAP_IDLE_BONUS === 80 &&
      RULES.THIEF_TRAP_KILL_BONUS === 120 && RULES.THIEF_TRAP_REACT_MS === 260 && RULES.THIEF_TRAP_WINDOW_MS === 1200 &&
      RULES.THIEF_HARD_MAX_ATTEMPTS === 16 &&
      RULES.THIEF_MAX_ATTEMPTS === 3 && RULES.THIEF_INV_MAX === 1 && RULES.THIEF_BUTTERFLIES === 5 &&
      RULES.MAX_PLAYERS === 4 && RULES.THIEF_EXTRA_PER_PLAYER === 0 &&
      RULES.THIEF_MAX_ATTEMPTS_TOTAL === 3 &&
      RULES.THIEF_LANE_STAGGER_MIN_MS === 900 && RULES.THIEF_LANE_STAGGER_MAX_MS === 2400 &&
      RULES.THIEF_CARRY_MIN_MS === 4000 && RULES.THIEF_CARRY_MAX_MS === 9000 &&
      RULES.THIEF_ROUND_END_MARGIN_MS === 1500 && RULES.THIEF_MIN_CARRY_MS === 250 &&
      RULES.THIEF_END_GUARD_MS === 8000 &&
      RULES.THIEF_VISIT_NONE_FRAC === 0.12 && RULES.THIEF_VISIT_ONE_FRAC === 0.50 && RULES.THIEF_VISIT_TWO_FRAC === 0.30 &&
      RULES.THIEF_VISIT_FIRST_MIN_MS === 5000 && RULES.THIEF_VISIT_GAP_MIN_MS === 12000 && RULES.THIEF_VISIT_GAP_MAX_MS === 20000 &&
      RULES.THIEF_VISIT_MIN_MS === 9000 && RULES.THIEF_VISIT_MAX_MS === 14000 && RULES.THIEF_VISIT_END_GUARD_MS === 7000 &&
      RULES.THIEF_VISIT_MISS_MS === 6000 && RULES.THIEF_VISIT_LEAD_MS === 3500 && RULES.THIEF_VISIT_MAX === 3 &&
      Array.isArray(RULES.THIEF_PERCH) && RULES.THIEF_PERCH.length === 5 &&
      typeof RULES.thiefRoost === 'function' && typeof RULES.buildThiefSchedule === 'function' &&
      typeof RULES.buildThiefVisitSchedule === 'function' && typeof RULES.thiefButterflyBag === 'function' &&
      typeof RULES.hashSeed === 'function' && typeof RULES.mulberry32 === 'function',
    'constantes calibráveis THIEF_* (voo lento/rápido, margens, ronda, visita, largada física drop R/ETA/retry/roam, escala por jogadores: THIEF_EXTRA_PER_PLAYER/THIEF_MAX_ATTEMPTS_TOTAL/THIEF_LANE_STAGGER_MIN_MS/MAX_MS) e funções thiefRoost/buildThiefSchedule/buildThiefVisitSchedule/thiefButterflyBag/hashSeed/mulberry32 exportadas em shared/rules.js'
  );
  {
    const r0 = RULES.thiefRoost(0), r2 = RULES.thiefRoost(2), r4 = RULES.thiefRoost(4);
    assert(
      r0.x < 0 && r0.y > 0 && r0.y < 624 && Math.abs(r0.x + RULES.THIEF_SPAWN_MARGIN) < 0.11 &&
        r2.x > 720 && r2.x <= 720 + RULES.THIEF_SPAWN_MARGIN + 0.11 && r2.y > 0 && r2.y < 624 &&
        r4.x > 720 && r4.y > 624 - 0.01 && r4.y <= 624 + RULES.THIEF_SPAWN_MARGIN + 0.11 &&
        RULES.thiefRoost(5).x === r0.x && RULES.thiefRoost(5).y === r0.y,
      'thiefRoost(idx): poleiro no cenário FORA do tabuleiro (a THIEF_SPAWN_MARGIN px da borda), na direção do poleiro de cada borboleta (0..4), índices circulares'
    );
  }
  {
    const sizeBlock = ((gameJsText.match(/const ambSz =[\s\S]*?st\.sz = ambSz \+ \(arenaSz - ambSz\) \* me;/) || [''])[0] || '').replace(/\/\/[^\n]*/g, '');
    const bfDrawBlock = (gameJsText.slice(gameJsText.indexOf('function drawButterflies(t)'), gameJsText.indexOf('// Borboleta Ladra de Bombas (evento próprio')) || '');
    assert(
      /function drawThiefButterfly\(t, rect\)/.test(gameJsText) &&
        /drawPetals\(sceneT\);\s*\n\s*drawPollen\(sceneT\);\s*\n\s*drawButterflies\(sceneT\);\s*\n\s*drawThiefButterfly\(sceneT, rect\);/.test(gameJsText) &&
        /const hidden = thiefFrame\(t, frontRect\(\)\)\.hidden;/.test(gameJsText) &&
        /if \(hidden\.indexOf\(i\) >= 0\) continue;/.test(gameJsText) &&
        /function ambientButterflyAt\(/.test(gameJsText) && /function thiefStates\(/.test(gameJsText) &&
        /function thiefFrame\(t, rect\)/.test(gameJsText) &&
        /Array\.isArray\(ev\.thieves\) && ev\.thieves\.length \? ev\.thieves : \(ev\.thief \? \[ev\.thief\] : \[\]\)/.test(gameJsText) &&
        /if \(!th \|\| th\.active !== true\) continue;/.test(gameJsText) &&
        /const a = ambientButterflyAt\(st\.idx, t, list, rc\);/.test(gameJsText) &&
        bfDrawBlock.length > 0 && !/fade/.test(bfDrawBlock) &&
        !/vw \+ sz/.test(bfDrawBlock) &&
        !/const fade = Math\.pow\(Math\.sin\(Math\.PI \* k\), 0\.55\)/.test(gameJsText) &&
        !/c\.globalAlpha = fade/.test(gameJsText) &&
        /const a = ambientButterflyAt\(i, t, list, rc\);/.test(gameJsText) &&
        /globalAlpha = 1;/.test(gameJsText) &&
        /const u = t \/ period \+ phase;/.test(gameJsText) &&
        /drift \* 0\.5 \* Math\.sin\(a \+ seed \* 0\.5\)/.test(gameJsText) &&
        /fade: 1,/.test(gameJsText) &&
        /slots: Object\.create\(null\)/.test(gameJsText) &&
        /sl\.exiting = idx >= 0;\s*\n\s*sl\.exitStart = ms;[\s\S]{0,220}?sl\.exitFrom = \{ x: prev\.x, y: prev\.y \};/.test(gameJsText) &&
        /mode: 'exit', idx,/.test(gameJsText) && /if \(ek >= 1\) \{/.test(gameJsText) &&
        /st\.mode === 'active' && th && th\.carrying && th\.bomb/.test(gameJsText) &&
        /const th = st\.thief;/.test(gameJsText) &&
        /thiefVis\.frame = \{ states, hidden \};/.test(gameJsText) &&
        /hidden\.push\(idx\);/.test(gameJsText) &&
        /const states = thiefFrame\(t, rect\)\.states \|\| \[\];/.test(gameJsText) &&
        /alpha: 1,/.test(gameJsText) &&
        /const THIEF_ARENA_SCALE = 0\.75;/.test(gameJsText) &&
        /const THIEF_SIZE_BLEND_PX = 40;/.test(gameJsText) &&
        /const arenaSz = Math\.min\(ambSz, \(rect\.width \/ THIEF_MAP_W\) \* THIEF_TILE \* THIEF_ARENA_SCALE\);/.test(gameJsText) &&
        /const inside = Math\.min\(mx, my, THIEF_MAP_W - mx, THIEF_MAP_H - my\);/.test(gameJsText) &&
        /mk = Math\.max\(0, Math\.min\(1, inside \/ THIEF_SIZE_BLEND_PX\)\);/.test(gameJsText) &&
        /st\.sz = ambSz \+ \(arenaSz - ambSz\) \* me;/.test(gameJsText) &&
        sizeBlock.length > 0 && !/\b(?:phase|carrying|bomb|targetId|strikeId|flee)\b|\bth\./.test(sizeBlock) &&
        /tintedSheet\(sheet, st\.def && st\.def\.filter\)/.test(gameJsText) &&
        /const fps = 13 \+ \(idx % 3\) \* 2;/.test(gameJsText) &&
        /const frameT = t;|thiefVis\.frameT === t/.test(gameJsText) &&
        /c\.rotate\(tilt\)/.test(gameJsText) && /c\.scale\(-1, 1\)/.test(gameJsText) &&
        /THIEF_JOIN_MS/.test(gameJsText) && /st\.mode === 'active' && th && th\.carrying && th\.bomb/.test(gameJsText) &&
        /th\.carrying && th\.bomb/.test(gameJsText) &&
        /thiefSteal' && f\.k !== 'thiefDrop' && f\.k !== 'thiefDie'/.test(gameJsText),
      'cliente (multi-borboleta): borboletas ambientes em voo contínuo (curva fechada, alpha 1, sem fade); CADA índice ativo (event.thieves com fallback para event.thief) sai do bando via hidden e é desenhada com o mesmo sprite/matiz/batida de asa (ambientButterflyAt, tintedSheet, fps 13+(idx%3)*2, rotate(tilt), scale(-1,1)); slots independentes por idx com entrada/saída suaves e saída ao trocar de rodada; tamanho puramente posicional (36 px do mapa dentro da arena, ambiente no prado, lerp de 40 px na borda, nunca pela fase/carga); ícone da bomba proporcional por slot (st.thief) só enquanto carrega; lê fx thiefSteal/thiefDrop/thiefDie'
    );
  }
  assert(
    /function thiefMove\(/.test(arenaEventsSrc) && /function thiefStepEscape\(/.test(arenaEventsSrc) &&
      /function thiefRouteDist\(/.test(arenaEventsSrc) && /function thiefFlightMs\(/.test(arenaEventsSrc) &&
      /function thiefCanSteal\(/.test(arenaEventsSrc) && /function thiefPickSteal\(/.test(arenaEventsSrc) &&
      /function thiefDropCells\(/.test(arenaEventsSrc) && /function dropThiefBomb\(/.test(arenaEventsSrc) &&
      /function thiefDropCellFree\(/.test(arenaEventsSrc) && /function thiefDropEscapeOk\(/.test(arenaEventsSrc) &&
      /function thiefDropTargetValid\(/.test(arenaEventsSrc) && /function thiefPickDropTarget\(/.test(arenaEventsSrc) &&
      /function thiefDropRoamPoint\(/.test(arenaEventsSrc) &&
      /if \(!cur \|\| cur\.x !== cell\.x \|\| cur\.y !== cell\.y\) return false;/.test(arenaEventsSrc) &&
      /Math\.hypot\(th\.x - cen\.x, th\.y - cen\.y\) > RULES\.THIEF_DROP_R/.test(arenaEventsSrc) &&
      !/b\.x = pick\.x/.test(arenaEventsSrc) &&
      /dropThiefBomb\(room, ev, th, now, cell\)/.test(arenaEventsSrc) &&
      /if \(item\.dropCell && !thiefDropTargetValid\(room, ev, th, now, item, item\.dropCell, threats, cb\)\)/.test(arenaEventsSrc) &&
      /th\.bomb = null;\s*\n\s*resetThiefIdle\(th\);/.test(arenaEventsSrc) &&
      /function startThiefVisit\(/.test(arenaEventsSrc) && /function tickThiefVisit\(/.test(arenaEventsSrc) &&
      /function startThiefVisitHome\(/.test(arenaEventsSrc) && /function thiefClaimVisit\(/.test(arenaEventsSrc) &&
      /function tickThiefVisitHome\(/.test(arenaEventsSrc) && /function buildThiefVisitSchedule/.test(rulesSrc) &&
      /k: 'thiefVisitStart'/.test(arenaEventsSrc) && /k: 'thiefVisitEnd'/.test(arenaEventsSrc) &&
      /nuke: b\.kind === 'nuke'/.test(arenaEventsSrc) && /visit: primary \? \{/.test(arenaEventsSrc) &&
      /thiefVisits/.test(arenaEventsSrc) && /thiefVisitIdx/.test(arenaEventsSrc) &&
      /if \(thiefInFlames\(room, th, now\)\) \{ killThief\(room, ev, th, now\); return; \}/.test(arenaEventsSrc) &&
      /thiefVisits = RULES\.buildThiefVisitSchedule\(sched\.limitMs, visitRng\)\.visits/.test(arenaEventsSrc),
    'servidor: voo seguro (thiefMove/thiefStepEscape/thiefRouteDist/thiefFlightMs), bote com rota real (thiefCanSteal/thiefPickSteal), largada FÍSICA (casa-alvo livre/segura/alcançável em thiefDropCells/thiefDropCellFree/thiefDropEscapeOk/thiefDropTargetValid/thiefPickDropTarget/thiefDropRoamPoint; dropThiefBomb só solta em cima da casa-alvo a ≤ THIEF_DROP_R px, sem teleporte; revalidação em voo; sai com a bomba se impossível antes do fim), visitas casuais (startThiefVisit/tickThiefVisit/thiefVisitHome/thiefClaimVisit, fx thiefVisitStart/thiefVisitEnd, snapshot.visit) e cronograma de visitas com RNG semeado próprio'
  );
  assert(
    /function thiefClearNav\(th\)/.test(arenaEventsSrc) &&
      /const THIEF_NAV_ARRIVE = 6;/.test(arenaEventsSrc) && /const THIEF_NAV_TTL_MS = 1800;/.test(arenaEventsSrc) &&
      /function thiefStepNav\(/.test(arenaEventsSrc) && /function thiefThreatSig\(/.test(arenaEventsSrc) &&
      /if \(th\.navAfter !== destKey\) thiefClearNav\(th\);/.test(arenaEventsSrc) &&
      /if \(th\.navX != null && th\.navAfter !== '#escape'\) thiefClearNav\(th\);/.test(arenaEventsSrc) &&
      /function thiefLocalDanger\(threats, th\)/.test(arenaEventsSrc) &&
      /function tickThiefFlee\(room, ev, th, now, dt\)/.test(arenaEventsSrc) &&
      /if \(thiefLocalDanger\(threats, th\)\) \{[\s\S]{0,260}?thiefClearNav\(th\);\s*\n\s*th\.vx = 0; th\.vy = 0;/.test(arenaEventsSrc) &&
      /thiefClearNav\(th\);\s*\n\s*th\.phase = 'hunt';\s*\n\s*th\.fleeReason = null;\s*\n\s*th\.strikeId = null;/.test(arenaEventsSrc),
    'fuga da borboleta: navegação com waypoint comprometido (thiefClearNav/thiefStepNav, TTL e assinatura de ameaças, limpo em reset/início/troca de destino) e fuga sem vaivém (thiefLocalDanger: ao chegar na casa segura com perigo na vizinhança pousa/paira com vx=vy=0 até o perigo local passar; só então volta a hunt mantendo o alvo)'
  );
  assert(
    /function drawRoomThiefButterfly\(room, now, exclude\)/.test(serverJsText) &&
      /room\.thiefBag/.test(serverJsText) && /room\.thiefLastIdx/.test(serverJsText) &&
      /RULES\.thiefButterflyBag/.test(serverJsText) &&
      /room\.events\.thief\.idx = THIEF_TEST_BUTTERFLY != null\s*\n\s*\? THIEF_TEST_BUTTERFLY\s*\n\s*: drawRoomThiefButterfly\(room, now\);/.test(serverJsText) &&
      /slot\.idx = drawRoomThiefButterfly\(room, now, usedThiefIdx\);/.test(serverJsText) &&
      /const playerCount = room\.players\.size;/.test(serverJsText) &&
      /createRoundEvents\(sched, now, MAP_REGISTRY\.eventsFor\(room\.settings\.mapId\), undefined, undefined, playerCount, room\.settings\.difficulty\)/.test(serverJsText) &&
      /function thiefButterflyBag\(rng, lastIdx\)/.test(rulesSrc),
    'variedade de borboletas: cada sala saca o índice de um saco embaralhado (thiefButterflyBag) que reveza as 5 sem repetir a anterior; slots extras da rodada recebem índices distintos via exclude; o override ARENA_THIEF_BUTTERFLY continua tendo prioridade'
  );
  assert(
    /T_BRICK, nukeBlastCellsAt, nukeRadius: NUKE_RADIUS, flameMs: FLAME_MS/.test(serverJsText) &&
      /!bomb\.thiefDetached/.test(serverJsText) && /ARENA_THIEF_AT_MS/.test(serverJsText) &&
      /ARENA_THIEF_BUTTERFLY/.test(serverJsText) && /ARENA_THIEF_VISIT_AT_MS/.test(serverJsText) &&
      /ARENA_THIEF_VISIT_MS/.test(serverJsText) && /room\.events\.thiefVisits = THIEF_TEST_VISIT_AT_MS/.test(serverJsText) &&
      /room\.events\.thiefPlan/.test(serverJsText) && /thiefTestVisitAtMs: THIEF_TEST_VISIT_AT_MS/.test(serverJsText) &&
      /thieves: thiefSnapshots\(ev, now\)/.test(arenaEventsSrc) && /thief: thiefSnapshot\(ev, now\)/.test(arenaEventsSrc) &&
      /function thiefSnapshots\(ev, now\)/.test(arenaEventsSrc) && /thiefLanes: hasThief \? thiefLanes : 0/.test(arenaEventsSrc) &&
      /buildThiefSchedule\(sched\.limitMs, rng, playerCount, diff\)/.test(arenaEventsSrc) &&
      /buildThiefSchedule\(sched\.limitMs, rng, undefined, difficulty\)\.attempts/.test(arenaEventsSrc) &&
      /thief: hasThief && thieves \? thieves\[0\] : null,\s*\n\s*thieves,/.test(arenaEventsSrc) &&
      /function tickThief\(room, ev, now\)/.test(arenaEventsSrc) &&
      /function tickThiefSlot\(room, ev, th, now\)/.test(arenaEventsSrc) &&
      /function thiefSlotPlanStats\(ev, th, now\)/.test(arenaEventsSrc) &&
      /function thiefItemLane\(item\)/.test(arenaEventsSrc) &&
      /const list = Array\.isArray\(ev\.thieves\) && ev\.thieves\.length/.test(arenaEventsSrc) &&
      /thiefItemLane\(it\) !== lane/.test(arenaEventsSrc) &&
      /if \(th === ev\.thief\) \{/.test(arenaEventsSrc) &&
      /if \(!primary\) return;/.test(arenaEventsSrc) &&
      /function thiefSlotSnapshot\(ev, th, now\)/.test(arenaEventsSrc) &&
      /visit: primary \? \{/.test(arenaEventsSrc) &&
      /lane,/.test(arenaEventsSrc) && /maxSteals: total,/.test(arenaEventsSrc) &&
      /gust: gustSnapshot\(ev, now\)/.test(arenaEventsSrc) &&
      /hasGust = kinds\.includes\('meadow-gust'\)/.test(arenaEventsSrc) && /hasThief = kinds\.includes\('borboleta-ladra'\)/.test(arenaEventsSrc) &&
      /for \(const spec of specs\)/.test(arenaEventsSrc) && /kinds: Array\.isArray\(ev\.kinds\)/.test(arenaEventsSrc) &&
      /ev\.thiefPlan/.test(arenaEventsSrc) && /ev\.thiefIdx/.test(arenaEventsSrc) &&
      /!ev\.hasGust/.test(arenaEventsSrc) && /if \(!ev \|\| !ev\.thief\) return null;/.test(arenaEventsSrc) &&
      /Sound\.synth\('gust'\)/.test(gameJsText) && /Sound\.synth\('thiefSteal'\)/.test(gameJsText) &&
      /ev && ev\.gust \? ev\.gust : null/.test(gameJsText),
    'servidor/cliente: eventos do mapa em lista (eventsFor → createRoundEvents com playerCount), Rajada e Borboleta com plano/estado próprios (plan/gust vs thiefPlan/thiefIdx/thiefs/thiefLanes/thiefVisits) e tickados na mesma rodada; snapshot traz gust, thief (slot primário) e thieves (todos os slots), deps do bote, thiefDetached, overrides de teste (roubo e visita), sons próprios de cada um e cliente sem depender de ev.kind único'
  );
  assert(
    RULES.THIEF_EXTRA_PER_PLAYER === 0 && RULES.THIEF_MAX_ATTEMPTS_TOTAL === 3 &&
      RULES.THIEF_LANE_STAGGER_MIN_MS === 900 && RULES.THIEF_LANE_STAGGER_MAX_MS === 2400 &&
      /THIEF_EXTRA_PER_PLAYER/.test(rulesSrc) && /THIEF_LANE_STAGGER_MIN_MS/.test(rulesSrc),
    'múltiplas borboletas: constantes THIEF_EXTRA_PER_PLAYER (0, sem bônus por jogador extra), THIEF_MAX_ATTEMPTS_TOTAL (3) e THIEF_LANE_STAGGER_MIN/MAX_MS (900–2400 ms) exportadas em shared/rules.js'
  );
  {
    const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
    assert(
      RULES.DIFFICULTY_OPTIONS && RULES.DIFFICULTY_OPTIONS.join(',') === 'normal,hard' &&
        typeof RULES.cleanDifficulty === 'function' && RULES.cleanDifficulty('hard') === 'hard' &&
        RULES.cleanDifficulty('normal') === 'normal' && RULES.cleanDifficulty('x') === 'normal' &&
        RULES.THIEF_HARD_COVER_SCORE === 100 && RULES.THIEF_HARD_TARGET_BONUS === 60 && RULES.THIEF_HARD_EXIT_SCORE === 25 &&
        RULES.THIEF_TRAP_IDLE_MS === 600 && RULES.THIEF_TRAP_IDLE_BONUS === 80 &&
        RULES.THIEF_TRAP_KILL_BONUS === 120 && RULES.THIEF_TRAP_REACT_MS === 260 && RULES.THIEF_TRAP_WINDOW_MS === 1200 &&
        RULES.THIEF_HARD_NONE_FRAC === 0 && RULES.THIEF_HARD_ONE_FRAC === 0 && RULES.THIEF_HARD_TWO_FRAC === 0 &&
        RULES.THIEF_HARD_MAX_ATTEMPTS === 16 &&
        RULES.THIEF_HARD_FIRST_MIN_MS === 3500 && RULES.THIEF_HARD_FIRST_MIN_FRAC === 0.04 && RULES.THIEF_HARD_FIRST_MAX_FRAC === 0.16 &&
        RULES.THIEF_HARD_GAP_MIN_MS === 7000 && RULES.THIEF_HARD_GAP_MAX_MS === 11500 &&
        RULES.THIEF_HARD_LANE_STAGGER_MIN_MS === 600 && RULES.THIEF_HARD_LANE_STAGGER_MAX_MS === 1300 &&
        RULES.THIEF_HARD_SPEED === 0.13 && RULES.THIEF_HARD_STRIKE_SPEED === 0.30 && RULES.THIEF_HARD_SAFETY_MS === 420 &&
        RULES.THIEF_HARD_ORBIT_R === 72 && RULES.THIEF_HARD_CARRY_MAX_MS === 5000 &&
        /function thiefTuning\(ev\)/.test(arenaEventsSrc) && /const cfg = thiefTuning\(ev\);/.test(arenaEventsSrc) &&
        RULES.THIEF_MAX_ATTEMPTS_TOTAL === 3 && RULES.THIEF_EXTRA_PER_PLAYER === 0 &&
        /THIEF_HARD_NONE_FRAC/.test(rulesSrc) && /THIEF_HARD_FIRST_MIN_MS/.test(rulesSrc) && /THIEF_HARD_GAP_MIN_MS/.test(rulesSrc) &&
        /THIEF_HARD_LANE_STAGGER_MIN_MS/.test(rulesSrc) &&
        /difficulty: RULES\.cleanDifficulty\(s\.difficulty\)/.test(serverJsText) &&
        /if \(raw\.difficulty !== undefined\) next\.difficulty = RULES\.cleanDifficulty\(raw\.difficulty\)/.test(serverJsText) &&
        /difficulty: room\.settings\.difficulty/.test(serverJsText) &&
        /defaultDifficulty: 'normal'/.test(serverJsText) && /difficulties: RULES\.DIFFICULTY_OPTIONS/.test(serverJsText) &&
        /createRoundEvents\(sched, now, MAP_REGISTRY\.eventsFor\(room\.settings\.mapId\), undefined, undefined, playerCount, room\.settings\.difficulty\)/.test(serverJsText) &&
        /function thiefTrapScore\(room, ev, th, item, cell, now\)/.test(arenaEventsSrc) &&
        /const hard = !!\(ev && ev\.hard\)/.test(arenaEventsSrc) &&
        /function thiefPickDropTarget\(room, ev, th, now, item, threats, cb, rng\)/.test(arenaEventsSrc) &&
        /item\.trap = !!pick\.trap/.test(arenaEventsSrc) &&
        /const trapRun = !force && !!item\.trap/.test(arenaEventsSrc) &&
        /const dropNow = trapRun \|\| trapDeadline/.test(arenaEventsSrc) &&
        /item\.trap && !force && thiefTrapScore\(room, ev, th, item, cell, now\) <= 0/.test(arenaEventsSrc) &&
        /function thiefPlayerIdle\(p, now\)/.test(arenaEventsSrc) &&
        /function thiefEscapeSteps\(room, ev, blastSet, sx, sy, blockKey\)/.test(arenaEventsSrc) &&
        /if \(blockKey && blockKey !== startK\) blocked\.add\(blockKey\);/.test(arenaEventsSrc) &&
        /function thiefPlayerImmuneToDrop\(p, item, boomAt\)/.test(arenaEventsSrc) &&
        /stealCell: \{ x: bomb\.x, y: bomb\.y \}/.test(arenaEventsSrc) &&
        /const noSteal = cands\.filter\(\(c\) => !c\.steal\);/.test(arenaEventsSrc) &&
        /const harmless = pool0\.filter\(\(c\) => c\.cover === 0\);/.test(arenaEventsSrc) &&
        /THIEF_TRAP_IDLE_BONUS/.test(arenaEventsSrc) && /THIEF_TRAP_KILL_BONUS/.test(arenaEventsSrc) &&
        /function pickBoltTarget\(room\)/.test(arenaEventsSrc) && /if \(ev && ev\.hard && room\.map\)/.test(arenaEventsSrc) &&
        /difficulty: ev\.difficulty \|\| 'normal'/.test(arenaEventsSrc) && /hard,/.test(arenaEventsSrc),
      'modo difícil (servidor/regras): cleanDifficulty/DIFFICULTY_OPTIONS e constantes THIEF_HARD_* em shared/rules.js; makeSettings/settings (só lobby)/roomsApiPayload/healthz/startRound em server.js; createRoundEvents marca ev.hard/ev.difficulty antes dos planos, arenaEventInfo expõe difficulty; v1.8.1: a IA de armadilha (thiefTrapScore/item.trap/trapRun + bônus de jogador moscando e sem fuga via thiefPlayerIdle/thiefEscapeSteps) vale nos DOIS modos (normal e difícil) e o alvo do raio no difícil só cai em T_EMPTY dentro do miolo (pickBoltTarget); ev.hard fica só com cronograma/tuning hard, saída pós-largada e recarga do bote'
    );
    assert(
      !/id="roomCfgDiffSection"/.test(htmlSrc) && !/id="roomCfgDiff"/.test(htmlSrc) &&
        !/data-cfg-diff=/.test(htmlSrc) && !/id="roomCfgDiffHint"/.test(htmlSrc) &&
        /difficulty: 'normal'/.test(gameJsText) && /difficulty: cleanDifficulty\(s\.difficulty\)/.test(gameJsText) &&
        !/roomCfgDiffSection/.test(gameJsText) && !/roomCfgDiff'\)\.addEventListener\('click'/.test(gameJsText) &&
        /state-badge \$\{s\.difficulty === 'hard' \? 'diff-hard' : 'diff-normal'\}/.test(gameJsText) &&
        /\.diff-picker\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/.test(cssSrc) &&
        /\.diff-opt\.active\[data-cfg-diff="normal"\]/.test(cssSrc) && /\.diff-opt\.active\[data-cfg-diff="hard"\]/.test(cssSrc) &&
        /\.diff-picker\s*\{\s*grid-template-columns:\s*1fr;\s*\}/.test(cssSrc) && /\.state-badge\.diff-hard/.test(cssSrc),
      'modo difícil (UI): modal de configurações sem seção de dificuldade (#roomCfgDiffSection/#roomCfgDiff/#roomCfgDiffHint removidos da interface), difficulty segue preservado em DEFAULT_SETTINGS/readSettings/confirmRoomCfg, estilos .diff-picker/.diff-opt seguem no CSS e o selo de dificuldade aparece no lobby'
    );
  }

  // B) Cronogramas determinísticos (rng injetável) e createRoundEvents.
  {
    const mk = (arr) => { let i = 0; return () => arr[i++ % arr.length]; };
    const s0 = RULES.buildThiefSchedule(90000, mk([0.4, 0.05, 0.5]));
    const s1 = RULES.buildThiefSchedule(90000, mk([0.0, 0.2, 0.5, 0.5]));
    const s2 = RULES.buildThiefSchedule(90000, mk([0.99, 0.7, 0.0, 0.0, 0.99]));
    const s3 = RULES.buildThiefSchedule(90000, mk([0.3, 0.99, 0.5, 0.5, 0.5, 0.5]));
    assert(
      s0.attempts.length === 0 && s0.butterfly === 2 && s0.firstAt === null &&
        s0.lanes === 1 && s0.attempts.every((a) => !('lane' in a)) &&
        s1.attempts.length === 1 && s1.butterfly === 0 && s1.lanes === 1 && !('lane' in s1.attempts[0]) &&
        s1.attempts[0].at >= 13500 && s1.attempts[0].at <= 40500 &&
        s2.attempts.length === 2 && s2.butterfly === 4 && s2.lanes === 1 &&
        s2.attempts[1].at - s2.attempts[0].at >= RULES.THIEF_GAP_MIN_MS && s2.attempts[1].at - s2.attempts[0].at <= RULES.THIEF_GAP_MAX_MS &&
        s3.attempts.length === 3 && s3.lanes === 1 && s3.attempts.every((a) => a.at <= 90000 - RULES.THIEF_END_GUARD_MS) &&
        JSON.stringify(s3) === JSON.stringify(RULES.buildThiefSchedule(90000, mk([0.3, 0.99, 0.5, 0.5, 0.5, 0.5]), 1)),
      'buildThiefSchedule legado (playerCount ausente/1): lanes 1, 0–3 tentativas (15%/50%/27%/8%), itens { at } sem lane, borboleta 0..4, 1ª em max(6 s,15%)..45% de T, intervalo 13–22 s, nada depois de T−8 s — playerCount 1 idêntico ao ausente'
    );
    let bad = 0;
    for (let i = 0; i < 300; i++) {
      const lim = [30000, 60000, 90000, 120000][i % 4];
      const s = RULES.buildThiefSchedule(lim, () => ((i * 0.137) % 1));
      if (s.attempts.length > RULES.THIEF_MAX_ATTEMPTS || s.lanes !== 1) bad++;
      for (const a of s.attempts) if (a.at > lim - RULES.THIEF_END_GUARD_MS || 'lane' in a) bad++;
    }
    assert(bad === 0, 'buildThiefSchedule legado: 300 sorteios respeitam teto (3), lanes 1, itens sem lane e guarda de fim de rodada');

    // B1b) Escala por jogadores (2..4): lanes = jogadores, sem bônus de
    // tentativa por jogador extra (total 0–3, teto 3), largadas escalonadas
    // 0,9–2,4 s, intervalo da mesma lane 13–22 s, máx. 3 por lane, nada
    // depois de T−8 s.
    {
      const seqRng = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
      const rollsBase3 = [0.4, 0.99, 0.0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
      const sc1 = RULES.buildThiefSchedule(90000, seqRng(rollsBase3), 1);
      const scL = RULES.buildThiefSchedule(90000, seqRng(rollsBase3));
      const sc2 = RULES.buildThiefSchedule(90000, seqRng(rollsBase3), 2);
      const sc3 = RULES.buildThiefSchedule(90000, seqRng(rollsBase3), 3);
      const sc4 = RULES.buildThiefSchedule(90000, seqRng(rollsBase3), 4);
      const firstByLane = (sc) => {
        const m = new Map();
        for (const a of sc.attempts) if (!m.has(a.lane)) m.set(a.lane, a.at);
        return m;
      };
      const laneFirstOk = (sc, lanes) => {
        const m = firstByLane(sc);
        for (let l = 0; l < lanes; l++) if (m.has(l)) {
          if (l > 0 && m.has(l - 1)) {
            const d = m.get(l) - m.get(l - 1);
            if (d < RULES.THIEF_LANE_STAGGER_MIN_MS - 1 || d > RULES.THIEF_LANE_STAGGER_MAX_MS + 1) return false;
          }
        } else if (l < lanes - 1) return false; // lanes faltantes só no fim (guarda)
        return true;
      };
      const laneGapOk = (sc, lanes) => {
        for (let l = 0; l < lanes; l++) {
          const arr = sc.attempts.filter((a) => a.lane === l);
          if (arr.length > RULES.THIEF_MAX_ATTEMPTS) return false;
          for (let k = 1; k < arr.length; k++) {
            const gap = arr[k].at - arr[k - 1].at;
            if (gap < RULES.THIEF_GAP_MIN_MS - 1 || gap > RULES.THIEF_GAP_MAX_MS + 1) return false;
          }
        }
        return true;
      };
      const rollsBase0 = [0.4, 0.05, 0.0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
      const z1 = RULES.buildThiefSchedule(90000, seqRng(rollsBase0), 1);
      const z2 = RULES.buildThiefSchedule(90000, seqRng(rollsBase0), 2);
      const z3 = RULES.buildThiefSchedule(90000, seqRng(rollsBase0), 3);
      const z4 = RULES.buildThiefSchedule(90000, seqRng(rollsBase0), 4);
      assert(
        JSON.stringify(sc1) === JSON.stringify(scL) && sc1.attempts.length === 3 && sc1.lanes === 1 &&
          sc2.lanes === 2 && sc3.lanes === 3 && sc4.lanes === 4 &&
          sc2.attempts.length === 3 && sc3.attempts.length === 3 && sc4.attempts.length === 3 &&
          sc2.attempts.length === sc1.attempts.length && sc3.attempts.length === sc1.attempts.length && sc4.attempts.length === sc1.attempts.length &&
          sc2.attempts.every((a) => a.lane < 2) && sc3.attempts.every((a) => a.lane < 3) && sc4.attempts.every((a) => a.lane < 4) &&
          sc4.attempts.map((a) => a.lane).join(',') === '0,1,2' &&
          sc4.attempts.length <= RULES.THIEF_MAX_ATTEMPTS_TOTAL &&
          [sc2, sc3, sc4].every((sc, i) => {
            const lanes = i + 2;
            return sc.attempts.every((a) => Number.isInteger(a.lane) && a.lane >= 0 && a.lane < lanes && a.at <= 90000 - RULES.THIEF_END_GUARD_MS) &&
              sc.firstAt === sc.attempts[0].at && laneFirstOk(sc, lanes) && laneGapOk(sc, lanes);
          }) &&
          z1.attempts.length === 0 && z2.attempts.length === 0 && z3.attempts.length === 0 && z4.attempts.length === 0 &&
          z2.lanes === 2 && z3.lanes === 3 && z4.lanes === 4 && z4.attempts.every((a) => a.lane >= 0 && a.lane < 4) &&
          z4.attempts.length <= RULES.THIEF_MAX_ATTEMPTS_TOTAL &&
          z4.attempts.length === Math.min(RULES.THIEF_MAX_ATTEMPTS_TOTAL, Math.round(0) + (4 - 1) * RULES.THIEF_EXTRA_PER_PLAYER),
        'buildThiefSchedule com 2, 3 e 4 jogadores: lanes = jogadores, sem bônus de tentativa por jogador extra (rolagem base 3 → 3 tentativas em 2/3/4 jogadores, teto ' + RULES.THIEF_MAX_ATTEMPTS_TOTAL + '; base 0 → 0), itens { at, lane }, lane 0 em t0, largadas das lanes escalonadas em 0,9–2,4 s, intervalos da mesma lane em 13–22 s, máx. 3 por lane e nada depois de T−8 s'
      );
      let badMulti = 0;
      let sawPlayers = new Set();
      let minAttemptsByPlayers = [Infinity, Infinity, Infinity, Infinity];
      for (let i = 0; i < 300; i++) {
        const players = (i % 4) + 1;
        const lim = [30000, 60000, 90000, 120000][i % 4];
        const s = RULES.buildThiefSchedule(lim, RULES.mulberry32(RULES.hashSeed('thief-multi-' + i)), players);
        sawPlayers.add(players);
        minAttemptsByPlayers[players - 1] = Math.min(minAttemptsByPlayers[players - 1], s.attempts.length);
        if (s.lanes !== players) badMulti++;
        if (players === 1) {
          if (s.attempts.length > RULES.THIEF_MAX_ATTEMPTS) badMulti++;
          for (const a of s.attempts) {
            if ('lane' in a || a.at > lim - RULES.THIEF_END_GUARD_MS) badMulti++;
          }
          continue;
        }
        if (s.attempts.length > RULES.THIEF_MAX_ATTEMPTS_TOTAL) badMulti++;
        if (s.attempts.length > s.count) badMulti++;
        const maxCount = Math.min(RULES.THIEF_MAX_ATTEMPTS_TOTAL, RULES.THIEF_MAX_ATTEMPTS + (players - 1) * RULES.THIEF_EXTRA_PER_PLAYER);
        if (s.count > maxCount) badMulti++;
        if (s.attempts.length && s.firstAt !== s.attempts[0].at) badMulti++;
        const perLane = Array.from({ length: players }, () => []);
        let lastAt = -1;
        for (const a of s.attempts) {
          if (!Number.isInteger(a.lane) || a.lane < 0 || a.lane >= players) { badMulti++; continue; }
          if (!Number.isInteger(a.at) || a.at < 0 || a.at > lim - RULES.THIEF_END_GUARD_MS) badMulti++;
          if (a.at < lastAt) badMulti++;
          lastAt = a.at;
          perLane[a.lane].push(a.at);
        }
        for (let l = 0; l < players; l++) {
          const arr = perLane[l];
          if (arr.length > RULES.THIEF_MAX_ATTEMPTS) badMulti++;
          for (let k = 1; k < arr.length; k++) {
            const gap = arr[k] - arr[k - 1];
            if (gap < RULES.THIEF_GAP_MIN_MS - 1 || gap > RULES.THIEF_GAP_MAX_MS + 1) badMulti++;
          }
        }
        const firsts = [];
        for (let l = 0; l < players; l++) if (perLane[l].length) firsts.push(perLane[l][0]);
        for (let k = 1; k < firsts.length; k++) {
          const d = firsts[k] - firsts[k - 1];
          if (d < RULES.THIEF_LANE_STAGGER_MIN_MS - 1 || d > RULES.THIEF_LANE_STAGGER_MAX_MS + 1) badMulti++;
        }
        if (perLane[players - 1].length && !perLane[players - 2].length) badMulti++;
        const firstLo = Math.max(RULES.THIEF_FIRST_MIN_MS, Math.round(lim * RULES.THIEF_FIRST_MIN_FRAC));
        const firstHi = Math.max(firstLo + 1000, Math.round(lim * RULES.THIEF_FIRST_MAX_FRAC));
        if (perLane[0].length && (perLane[0][0] < firstLo - 1 || perLane[0][0] > firstHi + 1)) badMulti++;
      }
      assert(
        badMulti === 0 && sawPlayers.size === 4,
        'buildThiefSchedule multi: 300 sorteios (1..4 jogadores, T de 30–120 s) respeitam lanes = jogadores, teto total (' + RULES.THIEF_MAX_ATTEMPTS_TOTAL + '), teto base+extra, item lane 0..lanes-1, máx. 3 por lane, intervalos 13–22 s da mesma lane, escalonamento 0,9–2,4 s entre primeiras largadas, lane 0 dentro da janela inicial e guarda T−8 s (erros: ' + badMulti + ')'
      );
    }

﻿    // B1c) Modo difícil: menos travessuras e mais espaçadas — teto de
    // THIEF_HARD_MAX_ATTEMPTS botes por lane, 1ª em [max(3,5 s, 4% de T),
    // 16% de T], intervalos de 7–11,5 s por lane, stagger de lanes 0,6–1,3 s.
    // O sorteio de quantidade continua ignorado no difícil; normal/ausente
    // continua idêntico ao legado acima.
    {
      const hSeq = (arr) => { let i = 0; return () => arr[i++ % arr.length]; };
      const mkHard = (T, roll, rest) => RULES.buildThiefSchedule(T, hSeq([0.4, roll].concat(rest || [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5])), 1, 'hard');
      const zeros = new Array(80).fill(0.0);
      const ones = new Array(80).fill(0.999999);
      const h1 = mkHard(180000, 0.05, zeros);
      const h2 = mkHard(180000, 0.25, zeros);
      const h3 = mkHard(180000, 0.65, zeros);
      const h1b = mkHard(180000, 0.0999, zeros);
      const h2a = mkHard(180000, 0.10, zeros);
      const h3a = mkHard(180000, 0.40, zeros);
      const hardFirstLo = (T) => Math.max(RULES.THIEF_HARD_FIRST_MIN_MS, Math.round(T * RULES.THIEF_HARD_FIRST_MIN_FRAC));
      const hardFirstHi = (T) => Math.max(hardFirstLo(T) + 1000, Math.round(T * RULES.THIEF_HARD_FIRST_MAX_FRAC));
      const lowT90 = mkHard(90000, 0.70, zeros);
      const highT90 = mkHard(90000, 0.70, ones);
      const lowT60 = mkHard(60000, 0.70, zeros);
      const highT60 = mkHard(60000, 0.70, ones);
      const lowT120 = mkHard(120000, 0.70, zeros);
      const highT120 = mkHard(120000, 0.70, ones);
      const huge = RULES.buildThiefSchedule(600000, hSeq([0.4, 0.5, 0.0, 0.5]), 1, 'hard');
      assert(
        RULES.THIEF_HARD_NONE_FRAC === 0 && RULES.THIEF_HARD_ONE_FRAC === 0 && RULES.THIEF_HARD_TWO_FRAC === 0 &&
          RULES.THIEF_HARD_MAX_ATTEMPTS === 16 && huge.count === 16 && huge.attempts.length === 16 &&
          h1.count === 16 && h1.attempts.length === 16 && h1.count > RULES.THIEF_MAX_ATTEMPTS &&
          h2.count === 16 && h3.count === 16 && h1b.count === 16 && h2a.count === 16 && h3a.count === 16 &&
          JSON.stringify(h1.attempts) === JSON.stringify(h2.attempts) &&
          JSON.stringify(h1.attempts) === JSON.stringify(h3.attempts) &&
          JSON.stringify(h1.attempts) === JSON.stringify(h1b.attempts) &&
          JSON.stringify(h1.attempts) === JSON.stringify(h2a.attempts) &&
          JSON.stringify(h1.attempts) === JSON.stringify(h3a.attempts) &&
          h1.attempts.every((a) => !('lane' in a)) && h1.lanes === 1 && h1.firstAt === 7200 &&
          h1.attempts.every((a, i) => i === 0 || a.at - h1.attempts[i - 1].at === 7000) &&
          hardFirstLo(90000) === 3600 && hardFirstHi(90000) === 14400 &&
          hardFirstLo(60000) === 3500 && hardFirstHi(60000) === 9600 &&
          hardFirstLo(180000) === 7200 && hardFirstHi(180000) === 28800 &&
          hardFirstLo(120000) === 4800 && hardFirstHi(120000) === 19200 &&
          hardFirstLo(30000) === 3500 && hardFirstHi(30000) === 4800 &&
          lowT90.count === 12 && lowT90.firstAt === 3600 && lowT90.attempts[11].at === 80600 &&
          highT90.count === 6 && highT90.firstAt === 14400 && highT90.attempts[5].at === 71900 &&
          lowT60.count === 7 && lowT60.firstAt === 3500 && lowT60.attempts[6].at === 45500 &&
          highT60.count === 4 && highT60.firstAt === 9600 && highT60.attempts[3].at === 44100 &&
          lowT120.count === 16 && highT120.count === 9 && highT120.firstAt === 19200 &&
          highT90.attempts[1].at - highT90.attempts[0].at === 11500 &&
          h3.attempts[1].at - h3.attempts[0].at === 7000 &&
          h3.attempts.every((a) => a.at <= 180000 - RULES.THIEF_END_GUARD_MS),
        'v1.8.1 (hard, borboleta): menos travessuras e mais espaçadas — teto de ' + RULES.THIEF_HARD_MAX_ATTEMPTS + ' botes por lane (T=180 s/600 s limitados a 16; T=90 s → 12 no gap mínimo e 6 no máximo; T=60 s → 7 e 4; T=120 s → 16 e 9), o sorteio de quantidade (0,05/0,25/0,65/0,9999/0,40) é ignorado, 1ª em [max(3,5 s, 4% de T), max(1º+1 s, 16% de T)] (T=1:30 → 3,6–14,4 s; T=1:00 → 3,5–9,6 s; T=2:00 → 4,8–19,2 s), intervalos de 7–11,5 s na mesma lane, itens { at } sem lane com 1 jogador e nada depois de T−8 s'
      );
      const hardMulti = (players, stagger, gap) =>
        RULES.buildThiefSchedule(180000, hSeq([0.4, 0.70, 0.0, stagger, stagger, stagger].concat(new Array(200).fill(gap))), players, 'hard');
      const hm2z = hardMulti(2, 0.0, 0.0);
      const hm3z = hardMulti(3, 0.0, 0.0);
      const hm4z = hardMulti(4, 0.0, 0.0);
      const hm2x = hardMulti(2, 0.999999, 0.5);
      const hm3x = hardMulti(3, 0.999999, 0.5);
      const hm4x = hardMulti(4, 0.999999, 0.5);
      const hm2h = hardMulti(2, 0.999999, 0.999999);
      const hm4h = hardMulti(4, 0.999999, 0.999999);
      const staggerOk = (sc, lanes, lo, hi) => {
        const m = new Map();
        for (const a of sc.attempts) if (!m.has(a.lane)) m.set(a.lane, a.at);
        for (let l = 1; l < lanes; l++) {
          if (!m.has(l)) continue;
          if (!m.has(l - 1)) return false;
          const d = m.get(l) - m.get(l - 1);
          if (d < lo - 1 || d > hi + 1) return false;
        }
        return true;
      };
      const laneGapsOk = (sc, lanes, lo, hi) => {
        const m = new Map();
        for (const a of sc.attempts) { if (!m.has(a.lane)) m.set(a.lane, []); m.get(a.lane).push(a.at); }
        for (let l = 0; l < lanes; l++) {
          const arr = m.get(l) || [];
          if (!arr.length) return false;
          for (let k = 1; k < arr.length; k++) {
            const d = arr[k] - arr[k - 1];
            if (d < lo - 1 || d > hi + 1) return false;
          }
        }
        return true;
      };
      const laneLen = (sc, lanes) => {
        const m = new Map();
        for (const a of sc.attempts) m.set(a.lane, (m.get(a.lane) || 0) + 1);
        return Array.from({ length: lanes }, (_, l) => m.get(l) || 0);
      };
      const hardGuard = 180000 - RULES.THIEF_END_GUARD_MS;
      assert(
        hm2z.lanes === 2 && hm3z.lanes === 3 && hm4z.lanes === 4 &&
          hm2z.attempts.length === 32 && hm3z.attempts.length === 48 && hm4z.attempts.length === 64 &&
          hm2x.attempts.length === 32 && hm3x.attempts.length === 48 && hm4x.attempts.length === 64 &&
          laneLen(hm2z, 2).every((n) => n === RULES.THIEF_HARD_MAX_ATTEMPTS) &&
          laneLen(hm4x, 4).every((n) => n === RULES.THIEF_HARD_MAX_ATTEMPTS) &&
          hm2h.attempts.length === 30 && hm4h.attempts.length === 59 &&
          laneLen(hm2h, 2).every((n) => n === 15) && laneLen(hm4h, 4).join(',') === '15,15,15,14' &&
          [hm2z, hm3z, hm4z, hm2x, hm3x, hm4x, hm2h, hm4h].every((sc) => sc.attempts.every((a) => a.at <= hardGuard)) &&
          hm2z.attempts.length > RULES.THIEF_MAX_ATTEMPTS_TOTAL && hm4z.attempts.length > RULES.THIEF_MAX_ATTEMPTS_TOTAL &&
          laneGapsOk(hm2z, 2, 7000, 7000) && laneGapsOk(hm3z, 3, 7000, 7000) && laneGapsOk(hm4z, 4, 7000, 7000) &&
          laneGapsOk(hm2x, 2, 7000, 11500) && laneGapsOk(hm3x, 3, 7000, 11500) && laneGapsOk(hm4x, 4, 7000, 11500) &&
          laneGapsOk(hm2h, 2, 7000, 11500) && laneGapsOk(hm4h, 4, 7000, 11500) &&
          staggerOk(hm2z, 2, 600, 1300) && staggerOk(hm3z, 3, 600, 1300) && staggerOk(hm4z, 4, 600, 1300) &&
          staggerOk(hm2x, 2, 600, 1300) && staggerOk(hm3x, 3, 600, 1300) && staggerOk(hm4x, 4, 600, 1300) &&
          staggerOk(hm2h, 2, 600, 1300) && staggerOk(hm4h, 4, 600, 1300) &&
          hm4x.attempts.find((a) => a.lane === 1).at - hm4x.attempts.find((a) => a.lane === 0).at === 1300 &&
          hm4z.attempts.find((a) => a.lane === 2).at - hm4z.attempts.find((a) => a.lane === 1).at === 600 &&
          (() => { const m = new Map(); for (const a of hm4h.attempts) if (!m.has(a.lane)) m.set(a.lane, a.at); return m.get(3) - m.get(2) === 1300 && m.get(1) - m.get(0) === 1300; })(),
        'v1.8.1 (hard, borboleta multi): teto de THIEF_HARD_MAX_ATTEMPTS por lane e gaps de 7–11,5 s — com 2/3/4 jogadores em T=180 s, gaps mínimos → 16 por lane (32/48/64); gaps máx. com stagger 1,3 s → 15/15/15/14 (59 no total, guarda T−8 s); itens { at, lane } ordenados, largadas das lanes escalonadas em 0,6–1,3 s e nada depois de T−8 s'
      );
      // 300 sorteios aleatórios no difícil: teto por lane, janela, gaps,
      // stagger e guarda.
      let badHard = 0;
      let lanesTested = 0, maxPerLane = 0, minPerLane60 = Infinity;
      const lowT30 = RULES.buildThiefSchedule(30000, RULES.mulberry32(RULES.hashSeed('thief-hard-t30')), 4, 'hard');
      if (lowT30.lanes !== 4 || lowT30.attempts.length < 4 || lowT30.attempts.length > 4 * RULES.THIEF_HARD_MAX_ATTEMPTS) badHard++;
      for (let i = 0; i < 300; i++) {
        const players = (i % 4) + 1;
        const lim = [30000, 60000, 90000, 120000][i % 4];
        const s = RULES.buildThiefSchedule(lim, RULES.mulberry32(RULES.hashSeed('thief-hard-' + i)), players, 'hard');
        if (s.lanes !== players) badHard++;
        if (s.count !== s.attempts.length) badHard++;
        const lo = Math.max(RULES.THIEF_HARD_FIRST_MIN_MS, Math.round(lim * RULES.THIEF_HARD_FIRST_MIN_FRAC));
        const hi = Math.max(lo + 1000, Math.round(lim * RULES.THIEF_HARD_FIRST_MAX_FRAC));
        const perLane = Array.from({ length: players }, () => []);
        let lastAt = -1;
        for (const a of s.attempts) {
          if (players <= 1) {
            if ('lane' in a) badHard++;
          } else if (!Number.isInteger(a.lane) || a.lane < 0 || a.lane >= players) { badHard++; continue; }
          if (!Number.isInteger(a.at) || a.at < 0 || a.at > lim - RULES.THIEF_END_GUARD_MS) badHard++;
          if (a.at < lastAt) badHard++;
          lastAt = a.at;
          perLane[players <= 1 ? 0 : a.lane].push(a.at);
        }
        if (perLane[0].length && (perLane[0][0] < lo - 1 || perLane[0][0] > hi + 1)) badHard++;
        for (let l = 0; l < players; l++) {
          const arr = perLane[l];
          lanesTested += 1;
          maxPerLane = Math.max(maxPerLane, arr.length);
          if (!arr.length || arr.length > RULES.THIEF_HARD_MAX_ATTEMPTS) badHard++;
          if (lim >= 60000 && arr.length <= RULES.THIEF_MAX_ATTEMPTS) badHard++;
          if (lim >= 60000) minPerLane60 = Math.min(minPerLane60, arr.length);
          if (arr.length < RULES.THIEF_HARD_MAX_ATTEMPTS && arr.length &&
              arr[arr.length - 1] < lim - RULES.THIEF_END_GUARD_MS - RULES.THIEF_HARD_GAP_MAX_MS - 1) badHard++;
          for (let k = 1; k < arr.length; k++) {
            const gap = arr[k] - arr[k - 1];
            if (gap < RULES.THIEF_HARD_GAP_MIN_MS - 1 || gap > RULES.THIEF_HARD_GAP_MAX_MS + 1) badHard++;
          }
        }
        if (players > 1) {
          const firsts = [];
          for (let l = 0; l < players; l++) if (perLane[l].length) firsts.push(perLane[l][0]);
          for (let k = 1; k < firsts.length; k++) {
            const d = firsts[k] - firsts[k - 1];
            if (d < RULES.THIEF_HARD_LANE_STAGGER_MIN_MS - 1 || d > RULES.THIEF_HARD_LANE_STAGGER_MAX_MS + 1) badHard++;
          }
        }
      }
      assert(
        badHard === 0 && lanesTested > 700 && maxPerLane <= RULES.THIEF_HARD_MAX_ATTEMPTS && minPerLane60 > RULES.THIEF_MAX_ATTEMPTS,
        'v1.8.1 (hard, borboleta): 300 sorteios (1..4 jogadores, T de 30–120 s, ' + lanesTested + ' lanes) respeitam o teto de ' + RULES.THIEF_HARD_MAX_ATTEMPTS + ' botes por lane (máx. observado ' + maxPerLane + '; em T≥60 s todos passam de 3 — mín. ' + minPerLane60 + '), itens { at }/{ at, lane }, 1ª em [max(3,5 s,4%)..16% de T], intervalos de 7–11,5 s na mesma lane, stagger de 0,6–1,3 s e guarda T−8 s (erros: ' + badHard + ')'
      );
      // Normal/ausente continua idêntico ao legado (com difficulty normal ou
      // qualquer outro valor).
      assert(
        JSON.stringify(RULES.buildThiefSchedule(90000, hSeq([0.4, 0.4, 0.5, 0.5, 0.5, 0.5]), 1, 'normal')) ===
          JSON.stringify(RULES.buildThiefSchedule(90000, hSeq([0.4, 0.4, 0.5, 0.5, 0.5, 0.5]), 1)) &&
          JSON.stringify(RULES.buildThiefSchedule(90000, hSeq([0.4, 0.4, 0.5, 0.5, 0.5, 0.5]), 1, 'x')) ===
          JSON.stringify(RULES.buildThiefSchedule(90000, hSeq([0.4, 0.4, 0.5, 0.5, 0.5, 0.5]), 1)) &&
          RULES.buildThiefSchedule(90000, hSeq([0.4, 0.4, 0.5, 0.5]), 1, 'normal').attempts[0].at ===
            RULES.buildThiefSchedule(90000, hSeq([0.4, 0.4, 0.5, 0.5]), 1).attempts[0].at,
        'v1.11: buildThiefSchedule com difficulty "normal"/desconhecida/ausente continua idêntico ao legado (mesmos números e mesmas chamadas de rng)'
      );
    }

    // Visitas casuais: cronograma determinístico, faixas e distribuição.
    const v0 = RULES.buildThiefVisitSchedule(90000, mk([0.05, 0.5]));
    const v1 = RULES.buildThiefVisitSchedule(90000, mk([0.3, 0.5, 0.5]));
    const v2 = RULES.buildThiefVisitSchedule(90000, mk([0.7, 0.0, 0.0, 0.0]));
    const v3 = RULES.buildThiefVisitSchedule(90000, mk([0.95, 0.2, 0.0, 0.0, 0.0, 0.0, 0.0]));
    assert(
      v0.count === 0 && v0.visits.length === 0 &&
        v1.count === 1 && v1.visits.length === 1 && v1.visits[0].at === 13500 && v1.visits[0].ms === 11500 &&
        v2.count === 2 && v2.visits.length === 2 && v2.visits[0].at === 5400 && v2.visits[1].at === 17400 &&
        v2.visits[1].at - v2.visits[0].at >= RULES.THIEF_VISIT_GAP_MIN_MS && v2.visits[1].at - v2.visits[0].at <= RULES.THIEF_VISIT_GAP_MAX_MS &&
        v2.visits[0].ms === 9000 && v2.visits[1].ms === 12500 &&
        v3.count === 3 && v3.visits.length === 3 && v3.visits.every((v) => v.at <= 90000 - RULES.THIEF_VISIT_END_GUARD_MS),
      'buildThiefVisitSchedule: 0–3 visitas (12%/50%/30%/8%), 1ª em [max(5 s,6%)..24% de T], intervalo 12–20 s, duração 9–14 s, nada começando depois de T−7 s'
    );
    let badVisit = 0;
    for (let i = 0; i < 300; i++) {
      const lim = [30000, 60000, 90000, 120000][i % 4];
      const s = RULES.buildThiefVisitSchedule(lim, () => ((i * 0.173 + 0.11) % 1));
      const lo = Math.max(RULES.THIEF_VISIT_FIRST_MIN_MS, Math.round(lim * RULES.THIEF_VISIT_FIRST_MIN_FRAC));
      const hi = Math.max(lo + 1000, Math.round(lim * RULES.THIEF_VISIT_FIRST_MAX_FRAC));
      if (s.visits.length > RULES.THIEF_VISIT_MAX) badVisit++;
      for (let k = 0; k < s.visits.length; k++) {
        const v = s.visits[k];
        if (v.at > lim - RULES.THIEF_VISIT_END_GUARD_MS) badVisit++;
        if (v.ms < RULES.THIEF_VISIT_MIN_MS || v.ms > RULES.THIEF_VISIT_MAX_MS) badVisit++;
        if (k === 0 && (v.at < lo || v.at > hi + 0.5)) badVisit++;
        if (k > 0) {
          const gap = v.at - s.visits[k - 1].at;
          if (gap < RULES.THIEF_VISIT_GAP_MIN_MS || gap > RULES.THIEF_VISIT_GAP_MAX_MS + 0.5) badVisit++;
        }
      }
    }
    const seenCounts = new Set();
    for (let i = 0; i < 200; i++) seenCounts.add(RULES.buildThiefVisitSchedule(90000, RULES.mulberry32(RULES.hashSeed('sala-' + i))).visits.length);
    assert(
      badVisit === 0 && typeof RULES.hashSeed('abc') === 'number' && RULES.hashSeed('abc') >= 0 && RULES.hashSeed('abc') <= 0xffffffff &&
        seenCounts.has(0) && seenCounts.has(1) && seenCounts.has(2) && seenCounts.has(3),
      'buildThiefVisitSchedule: 300 sorteios respeitam teto, 1ª janela, intervalo, duração e guarda; entre 200 sementes aparecem 0, 1, 2 e 3 visitas'
    );
    const seedA = RULES.hashSeed('sala-abc@123');
    const seedB = RULES.hashSeed('sala-abc@124');
    const va1 = RULES.buildThiefVisitSchedule(90000, RULES.mulberry32(seedA));
    const va2 = RULES.buildThiefVisitSchedule(90000, RULES.mulberry32(seedA));
    const vb = RULES.buildThiefVisitSchedule(90000, RULES.mulberry32(seedB));
    assert(
      JSON.stringify(va1) === JSON.stringify(va2) && JSON.stringify(va1.visits) !== JSON.stringify(vb.visits),
      'visitas com mulberry32(hashSeed(...)): mesma semente → mesmo cronograma; sementes diferentes → cronogramas diferentes'
    );

    const ev = S.createRoundEvents(RULES.buildRoundSchedule(90000), NOW0, { kind: 'borboleta-ladra', name: 'Borboleta Ladra' }, () => 0.3);
    const expVisits0 = RULES.buildThiefVisitSchedule(90000, RULES.mulberry32(RULES.hashSeed(NOW0 + ':90000'))).visits;
    const evSeedB = S.createRoundEvents(RULES.buildRoundSchedule(90000), NOW0, { kind: 'borboleta-ladra', name: 'Borboleta Ladra' }, () => 0.3);
    const evOther = S.createRoundEvents(RULES.buildRoundSchedule(90000), NOW0 + 7777, { kind: 'borboleta-ladra', name: 'Borboleta Ladra' }, () => 0.3);
    assert(
      ev.kind === 'borboleta-ladra' && ev.thief && ev.thief.idx === 1 && ev.gust === null && ev.hasGust === false &&
        Array.isArray(ev.thiefPlan) && ev.thiefPlan.length >= 1 && ev.specs.length === 1 && ev.kinds.join(',') === 'borboleta-ladra' &&
        Array.isArray(ev.thieves) && ev.thieves.length === 1 && ev.thief === ev.thieves[0] && ev.thiefLanes === 1 &&
        ev.thief.lane === 0 && ev.thiefPlan.every((p) => !('lane' in p)) &&
        Array.isArray(ev.thiefVisits) && ev.thiefVisitIdx === 0 &&
        JSON.stringify(ev.thiefVisits) === JSON.stringify(expVisits0) &&
        JSON.stringify(ev.thiefVisits) === JSON.stringify(evSeedB.thiefVisits) &&
        JSON.stringify(evOther.thiefVisits) !== JSON.stringify(ev.thiefVisits) &&
        evOther.thiefPlan.length === ev.thiefPlan.length,
      'createRoundEvents(borboleta-ladra sozinho, sem playerCount): 1 slot/1 lane legado (thieves.length=1, ev.thief === ev.thieves[0], plano sem lane) + visitas casuais semeadas por startedAt:limitMs (mesmo início → mesmo cronograma para todos; início diferente → visitas diferentes sem alterar o plano de roubo)'
    );
    const ev4RngSeq = [0.5, 0.99, 0.5, 0.5, 0.5, 0.5, 0.5];
    let ev4RngI = 0;
    const ev4 = S.createRoundEvents(RULES.buildRoundSchedule(90000), NOW0, { kind: 'borboleta-ladra', name: 'Borboleta Ladra' }, () => ev4RngSeq[ev4RngI++ % ev4RngSeq.length], null, 4);
    assert(
      ev4.thieves.length === 4 && ev4.thief === ev4.thieves[0] && ev4.thiefLanes === 4 &&
        ev4.thieves.map((t) => t.lane).join(',') === '0,1,2,3' &&
        new Set(ev4.thieves.map((t) => t.idx)).size === 4 &&
        ev4.thieves.every((t) => t.phase === 'idle' && t.idx >= 0 && t.idx < RULES.THIEF_BUTTERFLIES) &&
        ev4.thiefPlan.length === 3 && ev4.thiefPlan.length > ev.thiefPlan.length && ev4.thiefPlan.length <= RULES.THIEF_MAX_ATTEMPTS_TOTAL &&
        ev4.thiefPlan.map((p) => p.lane).sort((a, b) => a - b).join(',') === '0,1,2' &&
        ev4.thiefPlan.every((p) => Number.isInteger(p.at) && p.at <= 90000 - RULES.THIEF_END_GUARD_MS),
      'createRoundEvents(..., playerCount=4): 4 slots/lanes com índices temporários distintos, ev.thief === ev.thieves[0] e 3 tentativas (lanes 0,1,2; teto 3 sem bônus por jogador extra; mais que 1 jogador com base 1)'
    );
    const evBoth = (() => {
      let gustCalls = 0;
      let thiefCalls = 0;
      const thiefSeq = [0.4, 0.2, 0.5, 0.5];
      // As 3N + 1 primeiras chamadas (0,5) constroem as N rajadas da Rajada
      // em 1:30 (duração, velocidade e intervalo por rajada + a duração que
      // encerra); as seguintes são consumidas pela Borboleta (índice,
      // quantidade, horários) — ordem documentada em createRoundEvents. As
      // visitas usam RNG semeado próprio e NÃO consomem esse rng.
      const gustNeed = RULES.buildGustSchedule(90000, () => 0.5).gusts.length * 3 + 1;
      const rng = () => (gustCalls++ < gustNeed ? 0.5 : thiefSeq[thiefCalls++ % thiefSeq.length]);
      return S.createRoundEvents(RULES.buildRoundSchedule(90000), NOW0, MAPS.eventsFor('campos-gramados'), rng);
    })();
    assert(
      evBoth.kind === 'meadow-gust' && evBoth.kinds.join(',') === 'meadow-gust,borboleta-ladra' &&
        evBoth.hasGust === true && evBoth.gust === null && Array.isArray(evBoth.plan) && evBoth.plan.length >= 3 &&
        Array.isArray(evBoth.thiefPlan) && evBoth.thiefPlan.length === 1 && evBoth.thief &&
        evBoth.thief.idx === 2 && evBoth.thief.phase === 'idle' && evBoth.thief.lane === 0 &&
        Array.isArray(evBoth.thieves) && evBoth.thieves.length === 1 && evBoth.thieves[0] === evBoth.thief &&
        evBoth.thiefLanes === 1 && evBoth.thiefPlan.every((p) => !('lane' in p)) &&
        evBoth.specs.map((e) => e.kind).join(',') === 'meadow-gust,borboleta-ladra' &&
        Array.isArray(evBoth.thiefVisits) && evBoth.thiefVisits.length === expVisits0.length &&
        JSON.stringify(evBoth.thiefVisits) === JSON.stringify(expVisits0),
      'createRoundEvents(Rajada + Borboleta): cada evento mantém plano e estado próprios (plan da Rajada + thiefPlan/thief da Borboleta) e o rng injetado é consumido na ordem dos eventos (Rajada, depois Borboleta), sem as visitas consumirem esse rng'
    );
  }

  // B2) Variedade de borboletas: saco embaralhado (sem repetir a anterior;
  // as 5 em até 5 rodadas) e saque por sala no startRound.
  {
    const permOk = [];
    for (let k = 0; k < 40; k++) {
      const bag = RULES.thiefButterflyBag(RULES.mulberry32(RULES.hashSeed('perm-' + k)), k % 5);
      const sorted = bag.slice().sort((a, b) => a - b).join(',');
      if (sorted === '0,1,2,3,4' && bag[0] !== (k % 5)) permOk.push(k);
    }
    assert(permOk.length === 40, 'thiefButterflyBag: sempre uma permutação de 0..4 e o 1º saque nunca repete o último índice anterior');
    let last = -1;
    let bag = [];
    const draws = [];
    for (let r = 0; r < 50; r++) {
      if (!bag.length) bag = RULES.thiefButterflyBag(RULES.mulberry32(RULES.hashSeed('sala-x:' + r)), last);
      const idx = bag.shift();
      draws.push(idx);
      last = idx;
    }
    let repeatAdj = 0;
    for (let i = 1; i < draws.length; i++) if (draws[i] === draws[i - 1]) repeatAdj++;
    let blockOk = true;
    for (let b = 0; b < draws.length; b += 5) {
      const blk = draws.slice(b, b + 5).slice().sort((a, c) => a - c).join(',');
      if (blk !== '0,1,2,3,4') blockOk = false;
    }
    const sameBag = JSON.stringify(RULES.thiefButterflyBag(RULES.mulberry32(12345), 3)) === JSON.stringify(RULES.thiefButterflyBag(RULES.mulberry32(12345), 3));
    assert(repeatAdj === 0 && blockOk && sameBag, 'saco da ladra: nunca repete a borboleta anterior e cada bloco de 5 rodadas traz as 5 (âmbar, azul, lilás, pêssego); mesma semente → mesmo saco');

    const mkBagRoom = (code, humans) => {
      const room = S.createRoom(code, { visibility: 'private', allowSpectators: false, mapId: 'campos-gramados', timeLimitSec: 90 });
      for (let k = 1; k <= humans; k++) S.addHuman(room, 'h' + k, 'h' + k, null, 'robo');
      return room;
    };
    // Legado de 1 jogador: 1 slot por rodada, saco reveza as 5 sem repetir a
    // anterior (blocos de 5), determinístico por sala + horários.
    const rA = mkBagRoom('BTBAG1', 1);
    const seqA = [];
    let legacySnapOk = true;
    for (let r = 0; r < 10; r++) {
      S.startMatch(rA, NOW0 + r * 1000);
      const e = S.snapshot(rA, NOW0 + r * 1000).event;
      seqA.push(e.thief.idx);
      if (e.thieves.length !== 1 || e.thieves[0].idx !== e.thief.idx || e.thieves[0].lane !== 0 ||
          JSON.stringify(e.thief) !== JSON.stringify(e.thieves[0])) legacySnapOk = false;
    }
    S.rooms.delete('BTBAG1');
    const rB = mkBagRoom('BTBAG1', 1);
    const seqB = [];
    for (let r = 0; r < 10; r++) {
      S.startMatch(rB, NOW0 + r * 1000);
      seqB.push(S.snapshot(rB, NOW0 + r * 1000).event.thief.idx);
    }
    S.rooms.delete('BTBAG1');
    let adjA = 0;
    for (let i = 1; i < seqA.length; i++) if (seqA[i] === seqA[i - 1]) adjA++;
    const first5 = seqA.slice(0, 5).slice().sort((a, b) => a - b).join(',');
    const second5 = seqA.slice(5, 10).slice().sort((a, b) => a - b).join(',');
    assert(
      adjA === 0 && first5 === '0,1,2,3,4' && second5 === '0,1,2,3,4' && legacySnapOk &&
        JSON.stringify(seqA) === JSON.stringify(seqB) && seqA.every((v) => Number.isInteger(v) && v >= 0 && v < 5),
      'startRound em Campos Gramados (1 jogador, legado): o índice da ladra vem do saco da sala (10 rodadas: as 5 em cada bloco de 5, sem repetir a anterior, mesma sala/horários → mesma sequência; snapshot thieves.length=1) — ' + JSON.stringify(seqA)
    );
    // 2 jogadores: cada rodada saca 2 índices DISTINTOS do mesmo saco; ao
    // longo de 10 rodadas (20 saques = 4 sacos completos) cada borboleta sai
    // 4 vezes; mesma sala/horários → mesma sequência de pares.
    const roundsM = (code) => {
      const room = mkBagRoom(code, 2);
      const pairs = [];
      const counts = [0, 0, 0, 0, 0];
      let distinctOk = true, lanesOk = true, snapOk = true;
      for (let r = 0; r < 10; r++) {
        S.startMatch(room, NOW0 + r * 1000);
        const e = S.snapshot(room, NOW0 + r * 1000).event;
        const a = e.thief.idx, b = e.thieves[1].idx;
        pairs.push([a, b]);
        counts[a]++; counts[b]++;
        if (e.thieves.length !== 2 || e.thieves[0].idx !== a || e.thieves[0].idx === b ||
            e.thieves.map((t) => t.lane).join(',') !== '0,1' || e.thief.lane !== 0) lanesOk = false;
        if (!(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a < 5 && b >= 0 && b < 5 && a !== b)) distinctOk = false;
        if (!e.thief || e.thief.idx !== e.thieves[0].idx || JSON.stringify(e.thief) !== JSON.stringify(e.thieves[0])) snapOk = false;
      }
      S.rooms.delete(code);
      return { pairs, counts, distinctOk, lanesOk, snapOk };
    };
    const mA = roundsM('BTBAG2');
    const mB = roundsM('BTBAG2');
    assert(
      mA.distinctOk && mA.lanesOk && mA.snapOk &&
        mA.counts.every((c) => c === 4) && new Set(mA.pairs.flat()).size === 5 &&
        JSON.stringify(mA.pairs) === JSON.stringify(mB.pairs),
      'startRound em Campos Gramados (2 jogadores): cada rodada saca 2 índices distintos do mesmo saco (slots 0/1, lanes 0/1), em 10 rodadas (20 saques = 4 sacos) as 5 borboletas saem 4 vezes cada e a sequência de pares é determinística por sala/horários — ' + JSON.stringify(mA.pairs)
    );
    // 4 jogadores: cada rodada saca 4 índices distintos (de 5); em 5 rodadas
    // (20 saques) cada borboleta sai 4 vezes e as lanes são 0..3.
    const r4bag = mkBagRoom('BTBAG4', 4);
    let ok4 = true;
    const counts4 = [0, 0, 0, 0, 0];
    const rounds4 = [];
    for (let r = 0; r < 5; r++) {
      S.startMatch(r4bag, NOW0 + r * 1000);
      const e = S.snapshot(r4bag, NOW0 + r * 1000).event;
      const idxs = e.thieves.map((t) => t.idx);
      rounds4.push(idxs);
      if (e.thieves.length !== 4 || new Set(idxs).size !== 4 || e.thieves.map((t) => t.lane).join(',') !== '0,1,2,3') ok4 = false;
      for (const v of idxs) {
        if (!(Number.isInteger(v) && v >= 0 && v < 5)) ok4 = false;
        else counts4[v]++;
      }
      if (JSON.stringify(e.thief) !== JSON.stringify(e.thieves[0])) ok4 = false;
    }
    S.rooms.delete('BTBAG4');
    assert(
      ok4 && counts4.every((c) => c === 4),
      'startRound em Campos Gramados (4 jogadores): 4 ladras por rodada com índices distintos do saco (lanes 0..3, event.thief = slot 0) e em 5 rodadas as 5 borboletas se revezam 4 vezes cada — ' + JSON.stringify(counts4)
    );
  }

  // B3) startMatch/playerCount/snapshot: nº de slots e tentativas escala com
  // jogadores (4 jogadores → 4 ladras/lanes, total mínimo 3; 1 jogador →
  // legado de 1 slot). Mesmo Math.random determinístico para comparar.
  {
    const mkPlayersRoom = (code, n) => {
      const room = S.createRoom(code, { visibility: 'private', allowSpectators: false, mapId: 'campos-gramados', timeLimitSec: 90 });
      for (let k = 1; k <= n; k++) S.addHuman(room, 'p' + k, 'p' + k, null, 'robo');
      return room;
    };
    const origR = Math.random;
    let r4, r1;
    Math.random = () => 0.99;
    try {
      r4 = mkPlayersRoom('TBMULTI4', 4);
      S.startMatch(r4, NOW0);
      r1 = mkPlayersRoom('TBMULTI1', 1);
      S.startMatch(r1, NOW0);
    } finally {
      Math.random = origR;
    }
    const ev4 = r4.events, ev1 = r1.events;
    const sn4 = S.snapshot(r4, NOW0).event;
    const sn1 = S.snapshot(r1, NOW0).event;
    const idx4 = ev4.thieves.map((t) => t.idx);
    const total4 = sn4.thieves.reduce((s, t) => s + t.total, 0);
    const total1 = sn1.thieves.reduce((s, t) => s + t.total, 0);
    assert(
      ev4.thieves.length === 4 && ev4.thief === ev4.thieves[0] && ev4.thiefLanes === 4 &&
        ev4.thieves.map((t) => t.lane).join(',') === '0,1,2,3' &&
        new Set(idx4).size === 4 && idx4.every((i) => Number.isInteger(i) && i >= 0 && i < RULES.THIEF_BUTTERFLIES) &&
        sn4.thieves.length === 4 && sn4.thief && sn4.thief.idx === idx4[0] && sn4.thief.lane === 0 &&
        JSON.stringify(sn4.thief) === JSON.stringify(sn4.thieves[0]) &&
        sn4.thieves.every((t, i) => t.lane === i && t.idx === idx4[i] && t.phase === 'idle' && t.active === false &&
          t.visit && t.visit.active === false &&
          (i === 0 ? t.visit.total === ev4.thiefVisits.length : (t.visit.total === 0 && t.visit.nextIn === null))) &&
        ev4.thiefPlan.length === total4 && total4 === 3 && total4 <= RULES.THIEF_MAX_ATTEMPTS_TOTAL &&
        ev4.thiefPlan.map((p) => p.lane).sort((a, b) => a - b).join(',') === '0,1,2' &&
        ev4.thiefPlan.every((p) => Number.isInteger(p.lane) && p.lane >= 0 && p.lane < 4) &&
        sn4.thieves.reduce((s, t) => s + t.total, 0) === ev4.thiefPlan.length &&
        total4 > total1 &&
        ev1.thieves.length === 1 && ev1.thief === ev1.thieves[0] && ev1.thiefLanes === 1 &&
        sn1.thieves.length === 1 && sn1.thieves[0].lane === 0 && JSON.stringify(sn1.thief) === JSON.stringify(sn1.thieves[0]) &&
        sn1.thieves[0].total === ev1.thiefPlan.length && el1Ok(ev1, sn1, total1),
      'startMatch/snapshot multi: 4 jogadores em Campos Gramados geram 4 slots/lanes com índices distintos do saco, event.thieves com 4 snapshots (lane 0..3) e event.thief = slot 0; tentativas totais = soma de total por slot (' + total4 + ', teto 3, lanes 0..2, sem bônus por jogador extra) > 1 jogador (' + total1 + ', mesmo Math.random: a 3ª tentativa do legado cai depois da guarda); 1 jogador mantém 1 slot legado e plano sem lane'
    );
    S.rooms.delete('TBMULTI4');
    S.rooms.delete('TBMULTI1');
    function el1Ok(ev, sn, total) {
      return ev.thiefPlan.every((p) => !('lane' in p)) && total <= RULES.THIEF_MAX_ATTEMPTS &&
        total === ev.thiefPlan.length && sn.thief.idx === ev.thief.idx;
    }
  }

  // C) Simulação in-process com timestamps sintéticos.
  let seq = 0;
  const work = [];
  const openMap = () => Array.from({ length: S.ROWS }, (_, y) =>
    Array.from({ length: S.COLS }, (_, x) => (x === 0 || y === 0 || x === S.COLS - 1 || y === S.ROWS - 1 ? S.T_WALL : S.T_EMPTY)));
  const place = (p, x, y) => {
    p.cx = x; p.cy = y; p.nx = x; p.ny = y; p.prog = 0;
    p.x = (x + 0.5) * T; p.y = (y + 0.5) * T; p.dir = 0; p.inputDir = 0;
  };
  const mkRoom = (opts = {}) => {
    const room = S.createRoom('TB' + (++seq), {
      visibility: 'private', allowSpectators: false, mapId: 'campos-gramados', timeLimitSec: opts.timeLimitSec || 90,
      difficulty: opts.difficulty || 'normal',
    });
    work.push(room.code);
    S.addHuman(room, 'h1', 'h1', null, 'robo');
    S.addHuman(room, 'h2', 'h2', null, 'robo');
    S.startMatch(room, NOW0);
    room.map = openMap();
    room.bombs = []; room.flames = []; room.powerups = []; room.fx = [];
    const h1 = room.players.get('h1');
    const h2 = room.players.get('h2');
    place(h1, 7, 6); place(h2, 3, 6);
    // Anéis desligados: o miolo aberto 13×11 fica fixo nestes cenários.
    room.events.shrinkDone = true; room.events.nextShrinkAt = null;
    // Rajada fora destes cenários (só a Borboleta é exercitada; C8 liga a Rajada).
    room.events.plan = []; room.events.idx = 0; room.events.gust = null;
    room.events.thiefPlan = opts.plan !== undefined ? opts.plan : [{ at: 1000 }];
    room.events.thiefIdx = 0;
    room.events.thief.idx = opts.idx != null ? opts.idx : 2;
    // Visitas casuais: vazio por padrão; cenários de visita definem as suas.
    room.events.thiefVisits = opts.visits ? opts.visits.map((v) => ({ at: v.at, ms: v.ms })) : [];
    room.events.thiefVisitIdx = 0;
    return { room, h1, h2 };
  };
  const rngQ = [];
  const origRandom = Math.random;
  Math.random = () => (rngQ.length ? rngQ.shift() : 0.5);
  try {
    // C1) Fluxo completo: hunt (saída do poleiro) → strike → carry → voo até
    // a casa-alvo → drop físico; pavio pausado/retomado.
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const s0 = S.snapshot(room, NOW0);
      assert(
        s0.event && s0.event.thief && s0.event.thief.phase === 'idle' && s0.event.thief.active === false &&
          s0.event.thief.idx === 2 && s0.event.thief.inv.max === 1 && s0.event.strikes.total === 0 &&
          s0.event.thief.visit && s0.event.thief.visit.active === false && s0.event.thief.visit.total === 0 &&
          s0.event.kind === 'meadow-gust' && s0.event.kinds.join(',') === 'meadow-gust,borboleta-ladra' &&
          s0.event.gust && s0.event.gust.active === false && s0.event.gust.dir === -1 &&
          s0.event.gust.count === 0 && s0.event.gust.total === ev.plan.length,
        'snapshot inicial: event.thief idle no índice 2, inventário máx. 1, visit inativa, strikes zerado — Rajada (event.gust inativo) e Borboleta (event.thief) coexistem no mesmo snapshot'
      );
      const roost = RULES.thiefRoost(2);
      let bomb = null, plantedAt = 0, fxStart = null, fxDive = null, fxSteal = null, fxDrop = null;
      let diveAt = 0, stealAt = 0, dropAt = 0, fuseLeftAtSteal = 0, dropCell = null;
      let bombMissing = false, slotFreed = false, carrySnapOk = false, stealBeforeBang = false;
      let dropClean = false, blastOutAtEnd = false, diedAfterDrop = false, sawFleeAfterDrop = false;
      let dropHitsH1 = true, dropIsStealCell = true;
      let dropPhysical = false, dropJump = Infinity, dropPrevDist = Infinity, dropSnapCarry = false;
      const carryPath = [];
      const phases = new Set();
      for (let t = 0; t <= 60000; t += 50) {
        const now = NOW0 + t;
        const th = ev.thief;
        if (t === 1000) rngQ.push(0); // alvo = h1 (vaga 0)
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200; // pavio determinístico (independente de ARENA_FUSE_MS)
          plantedAt = t;
        }
        const preX = th.x, preY = th.y, preCarry = !!th.bomb;
        if (th.phase === 'carry' && th.bomb) carryPath.push([Math.round(th.x * 10) / 10, Math.round(th.y * 10) / 10]);
        const preDropFree = !fxDrop && !!bomb && th.bomb && (now >= th.bomb.dropAt || !!th.bomb.trap) &&
          room.powerups.every((u) => !(u.x === bomb.x && u.y === bomb.y)) && room.bombs.length === 0;
        S.updateArenaEvents(room, now);
        phases.add(th.phase);
        for (const f of room.fx) {
          if (f.k === 'thiefStart' && !fxStart) fxStart = f;
          if (f.k === 'thiefDive' && !fxDive) { fxDive = f; diveAt = t; }
          if (f.k === 'thiefSteal' && !fxSteal) {
            fxSteal = f; stealAt = t; fuseLeftAtSteal = f.fuseLeft;
            stealBeforeBang = now < bomb.explodeAt;
          }
          if (f.k === 'thiefDrop' && !fxDrop) {
            fxDrop = f; dropAt = t; dropCell = { x: f.x, y: f.y };
            const dc = { x: (f.x + 0.5) * T, y: (f.y + 0.5) * T };
            const dropDist = Math.hypot(th.x - dc.x, th.y - dc.y);
            const curCell = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
            dropJump = Math.hypot(th.x - preX, th.y - preY);
            dropPrevDist = Math.hypot(preX - dc.x, preY - dc.y);
            const postSnap = S.snapshot(room, now).event.thief;
            dropSnapCarry = preCarry && th.bomb === null && th.phase !== 'carry' && th.drops === 1 &&
              postSnap.carrying === false && postSnap.bomb === null && postSnap.phase !== 'carry';
            dropPhysical = curCell === f.x + ',' + f.y && dropDist <= RULES.THIEF_DROP_R + 1e-6 &&
              f.ex === dc.x && f.ey === dc.y &&
              dropJump <= RULES.THIEF_FLEE_SPEED * 50 + 0.6 &&
              dropPrevDist <= RULES.THIEF_DROP_R + RULES.THIEF_FLEE_SPEED * 50 + 0.6;
          }
          if (f.k === 'thiefDie' && fxDrop) diedAfterDrop = true;
        }
        if (fxDrop && !dropClean) {
          dropClean = preDropFree && room.map[dropCell.y][dropCell.x] === S.T_EMPTY &&
            dropCell.x >= 1 && dropCell.x <= 13 && dropCell.y >= 1 && dropCell.y <= 11;
          // Campo aberto: h1 fica parado em (7,6) a rodada toda; a explosão da
          // largada não pode acertar h1 nem ser na casa onde ele plantou (7,6).
          const b0 = new Set([dropCell.x + ',' + dropCell.y]);
          for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const x = dropCell.x + d[0], y = dropCell.y + d[1];
            if (x < 0 || y < 0 || x >= S.COLS || y >= S.ROWS) continue;
            const tile = room.map[y][x];
            if (tile === S.T_WALL) continue;
            b0.add(x + ',' + y);
            if (tile === S.T_BRICK) continue;
          }
          dropHitsH1 = b0.has(h1.cx + ',' + h1.cy);
          dropIsStealCell = dropCell.x === 7 && dropCell.y === 6;
        }
        if (th.phase === 'carry') {
          if (!room.bombs.includes(bomb) && room.bombs.length === 0) bombMissing = true;
          if (h1.activeBombs === 0 && h1.activeDefault === 0) slotFreed = true;
          const ts = S.snapshot(room, now).event.thief;
          if (ts.carrying && ts.bomb && ts.bomb.id === bomb.id && ts.bomb.kind === 'default' &&
              ts.bomb.char === 'robo' && ts.bomb.owner === 'h1' && ts.inv.used === 1 && ts.carryLeft > 0) carrySnapOk = true;
        }
        if (th.phase === 'flee' && fxDrop) sawFleeAfterDrop = true;
        if (fxDrop && t >= dropAt + 700) {
          const cx = Math.floor(th.x / T), cy = Math.floor(th.y / T);
          const blast = new Set([dropCell.x + ',' + dropCell.y]);
          for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            for (let i = 1; i <= 1; i++) {
              const x = dropCell.x + d[0] * i, y = dropCell.y + d[1] * i;
              if (x < 0 || y < 0 || x >= S.COLS || y >= S.ROWS) break;
              const tile = room.map[y][x];
              if (tile === S.T_WALL) break;
              blast.add(x + ',' + y);
              if (tile === S.T_BRICK) break;
            }
          }
          blastOutAtEnd = !blast.has(cx + ',' + cy) && now < bomb.explodeAt;
          break;
        }
        room.fx = [];
      }
      assert(
        fxStart && fxStart.idx === 2 && Math.abs(fxStart.x - roost.x) <= 0.11 && Math.abs(fxStart.y - roost.y) <= 0.11 &&
          fxDive && fxDive.x === 7 && fxDive.y === 6 && fxDive.ownerId === 'h1' && fxDive.idx === 2 &&
          phases.has('hunt') && phases.has('strike') && phases.has('carry') && plantedAt > 1000 && diveAt >= plantedAt,
        'persegue o alvo saindo do poleiro do cenário (thiefStart no roost do índice 2, fora do tabuleiro), dá o bote único (strike, fx thiefDive) e pega a bomba do alvo'
      );
      assert(
        fxSteal && fxSteal.bombId === bomb.id && fxSteal.carryMs >= RULES.THIEF_CARRY_MIN_MS && fxSteal.carryMs <= RULES.THIEF_CARRY_MAX_MS &&
          bombMissing && slotFreed && carrySnapOk && stealBeforeBang && stealAt - diveAt >= 100 && fuseLeftAtSteal >= RULES.THIEF_SAFETY_MS,
        'roubo: bote visível (voo de ' + (stealAt - diveAt) + ' ms) antes de explodir, bomba some do tabuleiro e vai ao inventário (snapshot carrying/bomb/inv.used=1), slot do dono liberado, fx thiefSteal com carryMs 4–9 s e folga ≥ margem de segurança'
      );
      assert(
        fxDrop && dropClean && room.map[dropCell.y][dropCell.x] === S.T_EMPTY &&
          room.bombs.length === 1 && room.bombs[0] === bomb && bomb.x === dropCell.x && bomb.y === dropCell.y &&
          bomb.ex === (dropCell.x + 0.5) * T && bomb.ey === (dropCell.y + 0.5) * T &&
          bomb.thiefDetached === true && ev.thief.steals === 1 && ev.thief.drops === 1 &&
          Math.abs((bomb.explodeAt - (NOW0 + dropAt)) - fuseLeftAtSteal) <= 60 &&
          dropAt - stealAt >= fxSteal.carryMs + RULES.THIEF_TRAP_WINDOW_MS - 60 &&
          dropAt - stealAt <= fxSteal.carryMs + RULES.THIEF_TRAP_WINDOW_MS + 6000 &&
          fxSteal.carryMs <= 6500 + 1e-6 && !dropHitsH1 && !dropIsStealCell,
        'largada: casa T_EMPTY livre dentro dos limites atuais, fora de bomba/power-up/jogador; bomba volta ao tabuleiro com o dono original (slot não desconta de novo) e pavio pausado/retomado; em campo aberto (jogador parado, mas com fuga possível) NÃO há armadilha letal: a borboleta espera o carregamento (4–9 s; rng 0,5 → 6500 ms) + janela de armadilha e leva a bomba para longe — nunca de volta na casa do plantio (7,6) e sem cobrir o jogador'
      );
      assert(
        dropPhysical && dropSnapCarry && carryPath.length >= 3,
        'largada física (sem teleporte): a borboleta voa carregando a bomba (' + carryPath.length + ' amostras de voo) até a casa-alvo e só solta quando está na casa (≤ ' + RULES.THIEF_DROP_R + ' px do centro); no quadro da soltura andou ' + dropJump.toFixed(1) + ' px (estava a ' + dropPrevDist.toFixed(1) + ' px do centro no tick anterior); fx thiefDrop em (ex,ey) do centro real, snapshot carrying=false/bomb=null no mesmo tick'
      );
      assert(
        blastOutAtEnd && !diedAfterDrop,
        'depois de largar, sai da área de explosão da própria bomba (em passo de fuga, se preciso: ' + sawFleeAfterDrop + ') antes de o pavio retomado acabar — sem morrer'
      );
      room.lastTick = NOW0 + dropAt - 50;
      S.tickRoom(room, bomb.explodeAt + 10);
      assert(
        room.bombs.length === 0 && room.flames.some((f) => f.x === dropCell.x && f.y === dropCell.y) &&
          h1.activeBombs === 0 && h1.activeDefault === 0,
        'bomba largada explode normalmente no pavio retomado sem descontar o dono duas vezes'
      );
    }

    // C2) Morte carregando (excepcional: chama surge na casa dela): a bomba volta e explode onde morreu.
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let bomb = null;
      let dead = false;
      for (let t = 0; t <= 60000 && !dead; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        if (th.phase === 'carry') {
          th.x = 7.5 * T; th.y = 4.5 * T;
          room.flames.push({ x: 7, y: 4, until: now + 480, created: now, char: 'robo', owner: 'h2', boom: 999, kind: 'default' });
          S.updateArenaEvents(room, now);
          const fx = room.fx.find((f) => f.k === 'thiefDie');
          const fxs = S.snapshot(room, now).event.thief;
          const okDie = !!fx && fx.hadBomb === true && fx.x === 7 && fx.y === 4 &&
            room.bombs.length === 1 && room.bombs[0].id === bomb.id && bomb.explodeAt === now && bomb.x === 7 && bomb.y === 4 &&
            th.phase === 'idle' && th.bomb === null && fxs.active === false;
          room.lastTick = now - 50;
          S.tickRoom(room, now + 10);
          const exploded = room.bombs.length === 0 && room.flames.some((f) => f.x === 7 && f.y === 4 && f.boom === bomb.id);
          assert(okDie && exploded, 'morte nas chamas carregando (excepcional, chama surgiu nela): fx thiefDie, bomba volta na casa da morte com explodeAt=now e explode no tick seguinte; borboleta volta a idle');
          dead = true;
        } else {
          S.updateArenaEvents(room, now);
        }
        room.fx = [];
      }
      assert(dead, 'cenário de morte carregando ocorreu');
    }

    // C3) NUKE do alvo: foge e desiste; nunca pega NUKE.
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let nuke = null;
      let sawNukeFlee = false, sawLeave = false, sawIdle = false, sawDive = false;
      for (let t = 0; t <= 8000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (t === 1600) {
          S.spawnBomb(room, h1, now, 'nuke', 7, 4, null, 7.5 * T, 4.5 * T);
          nuke = room.bombs[0];
          nuke.explodeAt = now + 100000;
        }
        S.updateArenaEvents(room, now);
        const snap = S.snapshot(room, now).event.thief;
        if (snap.flee === 'nuke') sawNukeFlee = true;
        if (snap.phase === 'leave') sawLeave = true;
        if (sawLeave && snap.phase === 'idle' && snap.active === false) sawIdle = true;
        if (nuke && snap.strikeId === nuke.id) sawDive = true;
        room.fx = [];
      }
      assert(
        sawNukeFlee && sawLeave && sawIdle && !sawDive && th.steals === 0 && th.bomb === null && room.bombs.includes(nuke),
        'NUKE do próprio alvo: foge (flee=nuke), sai (leave) e desiste (idle) sem bote nem roubo; NUKE permanece no tabuleiro'
      );
    }

    // C4) Bomba congelada não é alvo de bote; depois de descongelar, é roubada.
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let bomb = null;
      let stoleFrozen = false, doveFrozen = false, nearWhileFrozen = false, thawAt = null, stoleAfter = false;
      for (let t = 0; t <= 60000 && !(stoleAfter && th.phase === 'carry'); t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (t === 1600) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 20000 + 2200;
          bomb.frozenUntil = now + 20000;
          bomb.frozenBy = 'h2';
        }
        // Assim que ela já está rondando perto da bomba (ainda congelada), descongela.
        if (bomb && bomb.frozenUntil > 0 && nearWhileFrozen && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 140) {
          bomb.frozenUntil = 0; bomb.frozenBy = null; bomb.explodeAt = now + 2200;
          thawAt = t;
        }
        S.updateArenaEvents(room, now);
        if (bomb && bomb.frozenUntil > now) {
          if (th.bomb || th.steals > 0) stoleFrozen = true;
          if (th.phase === 'strike' && th.strikeId === bomb.id) doveFrozen = true;
          if (th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 140) nearWhileFrozen = true;
        }
        if (th.steals > 0 && thawAt != null && t > thawAt) stoleAfter = true;
        room.fx = [];
      }
      assert(
        !stoleFrozen && !doveFrozen && nearWhileFrozen && thawAt != null && stoleAfter && th.steals === 1 && th.phase === 'carry',
        'bomba congelada não é alvo de bote nem roubada (mesmo com a borboleta rondando perto); ao descongelar, é roubada com o bote seguro'
      );
    }

    // C5) Alvo morre durante a perseguição: desiste sem roubar.
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let sawLeave = false, sawIdle = false, fxEnd = null;
      for (let t = 0; t <= 5000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (t === 1500) h1.alive = false;
        S.updateArenaEvents(room, now);
        if (th.phase === 'leave') sawLeave = true;
        if (sawLeave && th.phase === 'idle') sawIdle = true;
        for (const f of room.fx) if (f.k === 'thiefEnd') fxEnd = f;
        room.fx = [];
      }
      assert(sawLeave && sawIdle && fxEnd && fxEnd.reason === 'targetDead' && th.steals === 0, 'alvo morto: desiste (fx thiefEnd targetDead → leave → idle) sem roubo');
    }

    // C6) Foge de bomba de outro jogador sem desistir, sem atravessar a área de perigo, e volta a perseguir.
    {
      const { room, h1, h2 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      place(h1, 7, 8);
      const blast = new Set(['7,4', '8,4', '6,4', '7,5', '7,3']);
      const dangerEndAt = NOW0 + 1500 + 1500 + 480 + RULES.THIEF_FLAME_GRACE_MS;
      let sawFlee = false, fleeReason = null, fledAt = 0, backHuntAt = null, targetKept = false, sawLeave = false;
      let leftBlast = false, reenteredBlast = false;
      for (let t = 0; t <= 7000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (t === 1500) {
          th.x = 7.5 * T; th.y = 5.5 * T; // célula (7,5), na área da bomba de h2 em (7,4)
          S.spawnBomb(room, h2, now, 'default', 7, 4, null);
          room.bombs[0].explodeAt = now + 1500;
        }
        S.updateArenaEvents(room, now);
        if (th.phase === 'leave') sawLeave = true;
        if (th.phase === 'flee' && !sawFlee) { sawFlee = true; fleeReason = th.fleeReason; fledAt = t; }
        if (sawFlee && th.phase === 'hunt' && backHuntAt == null && t > 1500) {
          backHuntAt = t; targetKept = th.targetId === 'h1';
        }
        if (t > 1500 && now < dangerEndAt) {
          const ck = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
          if (!blast.has(ck)) leftBlast = true;
          else if (leftBlast) reenteredBlast = true;
        }
        room.fx = [];
      }
      assert(
        sawFlee && (fleeReason === 'threat' || fleeReason === 'late') && backHuntAt != null && backHuntAt > fledAt &&
          targetKept && !sawLeave && th.steals === 0 && th.targetId === 'h1' && leftBlast && !reenteredBlast,
        'foge da bomba de outro jogador (flee=threat), sai da área de explosão sem nunca voltar enquanto há chamas (nem atravessa), espera o perigo passar e volta a perseguir o mesmo alvo sem desistir'
      );
    }

    // C6b) Fuga sem vaivém: ao fugir de uma explosão, voa em um sentido só até
    // a casa segura mais próxima e pousa/paira parada (vx=vy=0) enquanto o
    // perigo local (casa atual ou vizinhas) durar; só retoma hunt (mesmo alvo)
    // quando o perigo local passa de verdade.
    {
      const { room, h1, h2 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      const blast = new Set(['7,4', '8,4', '6,4', '7,5', '7,3']);
      const dangerEndAt = NOW0 + 1500 + 1500 + 480 + RULES.THIEF_FLAME_GRACE_MS;
      let sawFlee = false, fleeReason = null, fledAt = 0, backHuntAt = null, targetKept = false, sawLeave = false;
      let leftBlast = false, reenteredBlast = false, enteredBlastWhileFleeing = false;
      let reversals = 0, fleeSteps = 0, lastDx = 0, lastDy = 0, hasDir = false;
      let parkTicks = 0, parkStartAt = null, parkFixX = null, parkFixY = null, parkBroke = false, movedWhileParked = false;
      let maxFleeStep = 0;
      for (let t = 0; t <= 7000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (t === 1500) {
          th.x = 7.5 * T; th.y = 5.5 * T; // célula (7,5), na área da bomba de h2 em (7,4)
          S.spawnBomb(room, h2, now, 'default', 7, 4, null);
          room.bombs[0].explodeAt = now + 1500;
        }
        const preX = th.x, preY = th.y, prePhase = th.phase;
        S.updateArenaEvents(room, now);
        if (th.phase === 'leave') sawLeave = true;
        if (th.phase === 'flee' && !sawFlee) { sawFlee = true; fleeReason = th.fleeReason; fledAt = t; }
        if (prePhase === 'flee' && th.phase === 'flee') {
          const dx = th.x - preX, dy = th.y - preY;
          const moved = Math.hypot(dx, dy);
          if (moved > 0.01) {
            fleeSteps++;
            if (moved > maxFleeStep) maxFleeStep = moved;
            if (hasDir && dx * lastDx + dy * lastDy < -0.5) reversals++;
            lastDx = dx; lastDy = dy; hasDir = true;
          }
          if (now < dangerEndAt) {
            if (th.vx === 0 && th.vy === 0) {
              if (parkStartAt == null) { parkStartAt = t; parkFixX = th.x; parkFixY = th.y; }
              parkTicks++;
              if (th.x !== parkFixX || th.y !== parkFixY) movedWhileParked = true;
              if (moved > 1e-9) parkBroke = true;
            } else if (parkTicks > 0) {
              parkBroke = true;
            }
          }
        }
        if (t > 1500 && now < dangerEndAt) {
          const cx = Math.floor(th.x / T), cy = Math.floor(th.y / T);
          const ck = cx + ',' + cy;
          if (!blast.has(ck)) leftBlast = true;
          else if (leftBlast) reenteredBlast = true;
          if (th.phase === 'flee' && leftBlast && blast.has(ck)) enteredBlastWhileFleeing = true;
        }
        if (sawFlee && th.phase === 'hunt' && backHuntAt == null && t > 1500) {
          backHuntAt = t; targetKept = th.targetId === 'h1';
        }
        room.fx = [];
      }
      const dangerEndMs = dangerEndAt - NOW0;
      assert(
        sawFlee && (fleeReason === 'threat' || fleeReason === 'late') && fledAt >= 1500 &&
          reversals === 0 && fleeSteps >= 3 && maxFleeStep <= RULES.THIEF_FLEE_SPEED * 50 + 0.6,
        'fuga de explosão sem vaivém: voa em um sentido só até a casa segura (passos de fuga ' + fleeSteps + ' sem inversão de direção; máx. ' + maxFleeStep.toFixed(1) + ' px/tick)'
      );
      assert(
        parkTicks >= 20 && parkStartAt != null && parkStartAt < dangerEndMs - 500 && !parkBroke && !movedWhileParked &&
          parkFixX != null && parkFixY != null && !blast.has(Math.floor(parkFixX / T) + ',' + Math.floor(parkFixY / T)),
        'ao chegar na casa segura com perigo local, pousa/paira parada (vx=vy=0, posição constante em ' +
          (parkFixX != null ? parkFixX.toFixed(1) + ',' + parkFixY.toFixed(1) : '?') + ') por ' + parkTicks +
          ' ticks (a partir de ' + parkStartAt + ' ms) até o perigo passar'
      );
      assert(
        leftBlast && !reenteredBlast && !enteredBlastWhileFleeing && !sawLeave,
        'durante a fuga nunca entra (nem reentra) em casa da área de explosão enquanto o perigo está ativo'
      );
      assert(
        backHuntAt != null && backHuntAt >= dangerEndMs && targetKept && th.steals === 0 && th.targetId === 'h1',
        'só retoma hunt (mesmo alvo h1, sem desistir nem roubar) depois que o perigo local passa de verdade (hunt em ' +
          backHuntAt + ' ms ≥ ' + Math.round(dangerEndMs) + ' ms)'
      );
    }

    // C7) Perto do fim da rodada: antecipa a largada para T − margem (voo
    // físico até a casa-alvo, soltura só quando está nela); inventário vazio.
    // O alvo sai da rodada logo após o roubo (sem ninguém para a bomba cobrir,
    // a IA de armadilha não larga antes) para forçar a largada de fim de rodada.
    {
      const { room, h1, h2 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let bomb = null, fxDrop = null, fxSteal = null, dropT = null, stealT = null, fuseLeftAtSteal = 0, limitSet = false;
      let dropPhysical = false, dropJump = Infinity;
      for (let t = 0; t <= 60000 && !fxDrop; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        // Assim que o bote começa, marca o fim da rodada para ~4 s depois:
        // a largada prevista (T − 1,5 s) cai antes do fim do carregamento.
        if (!limitSet && th.phase === 'strike') {
          ev.limitAt = now + 4000;
          limitSet = true;
        }
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        const preX = th.x, preY = th.y, preCarry = !!th.bomb;
        S.updateArenaEvents(room, now);
        for (const f of room.fx) {
          if (f.k === 'thiefSteal' && !fxSteal) {
            fxSteal = f; stealT = t; fuseLeftAtSteal = f.fuseLeft;
            h1.alive = false; h1.inRound = false; h2.alive = false; h2.inRound = false;
          }
          if (f.k === 'thiefDrop' && !fxDrop) {
            fxDrop = f; dropT = t;
            const dc = { x: (f.x + 0.5) * T, y: (f.y + 0.5) * T };
            const curCell = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
            dropJump = Math.hypot(th.x - preX, th.y - preY);
            dropPhysical = preCarry && th.bomb === null && curCell === f.x + ',' + f.y &&
              Math.hypot(th.x - dc.x, th.y - dc.y) <= RULES.THIEF_DROP_R + 1e-6 &&
              f.ex === dc.x && f.ey === dc.y && dropJump <= RULES.THIEF_FLEE_SPEED * 50 + 0.6;
          }
        }
        room.fx = [];
      }
      const margin = ev.limitAt - (NOW0 + dropT);
      assert(
        limitSet && !!fxSteal && !!fxDrop &&
          Math.abs(margin - RULES.THIEF_ROUND_END_MARGIN_MS) <= 60 &&
          dropT - stealT >= RULES.THIEF_MIN_CARRY_MS - 1 && dropT - stealT < RULES.THIEF_CARRY_MAX_MS &&
          ev.thief.drops === 1 && ev.thief.bomb === null &&
          !(fxDrop.x === fxSteal.x && fxDrop.y === fxSteal.y) &&
          bomb.explodeAt > NOW0 + dropT + 100 && bomb.explodeAt - (NOW0 + dropT) <= fuseLeftAtSteal + 60,
        'fim de rodada: antecipa a largada para T − margem (1,5 s), respeitando o carregamento mínimo (250 ms), zera o inventário, retoma o pavio restante e não devolve a bomba na casa do plantio (escolhe outra casa livre)'
      );
      assert(
        dropPhysical,
        'fim de rodada: a largada antecipada também é física — a borboleta está na casa-alvo (≤ ' + RULES.THIEF_DROP_R + ' px do centro) e solta com passo de voo de ' + dropJump.toFixed(1) + ' px, sem teleporte'
      );
    }

    // C8) Coexistência: Rajada de Vento e Borboleta Ladra ativas ao mesmo tempo.
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      // Rajada forçada de 11 s a 26 s (empurrão suave para a esquerda); a
      // Borboleta tenta em 1 s e a bomba é plantada quando ela já orbita o alvo.
      ev.plan = [{ startAt: 11000, endAt: 26000, durationMs: 15000, speed: 0.02, power: 0.05 }];
      ev.idx = 0; ev.gust = null;
      const fxSeen = new Set();
      let bothActive = false, snapshotBoth = null, pushed = false, bombsWhenBoth = -1, plantAt = null;
      for (let t = 0; t <= 27000; t += 50) {
        const now = NOW0 + t;
        const th = ev.thief;
        if (t === 1000) rngQ.push(0); // alvo = h1
        if (ev.gust && now >= ev.gust.startAt && now < ev.gust.endAt && th.phase === 'hunt' &&
            Math.hypot(th.x - h1.x, th.y - h1.y) <= 140) {
          S.placeBomb(room, h1, now, 1);
          room.bombs[room.bombs.length - 1].explodeAt = now + 2200;
          plantAt = t;
        }
        S.updateArenaEvents(room, now);
        const sn = S.snapshot(room, now).event;
        for (const f of room.fx) fxSeen.add(f.k);
        if (sn.gust && sn.gust.active && h1.x < 360 - 0.5) pushed = true;
        if (sn.gust && sn.gust.active && sn.thief && sn.thief.carrying) {
          if (!bothActive) bombsWhenBoth = room.bombs.length;
          bothActive = true;
          if (!snapshotBoth) snapshotBoth = { gust: { active: sn.gust.active, speed: sn.gust.speed, left: sn.gust.left }, thief: { phase: sn.thief.phase, carrying: sn.thief.carrying, bomb: sn.thief.bomb && sn.thief.bomb.char } };
        }
        room.fx = [];
      }
      assert(
        bothActive && pushed && plantAt != null && bombsWhenBoth === 0 && snapshotBoth &&
          snapshotBoth.thief.carrying && snapshotBoth.thief.phase === 'carry' && snapshotBoth.thief.bomb === 'robo' &&
          fxSeen.has('gustStart') && fxSeen.has('gustEnd') &&
          fxSeen.has('thiefStart') && fxSeen.has('thiefDive') && fxSeen.has('thiefSteal') &&
          ev.gust === null && room.bombs.length === 1,
        'coexistência: com a Rajada ativa (event.gust.active empurrando h1) a borboleta persegue, dá o bote e carrega a bomba (event.thief.carrying, tabuleiro sem bombas) no mesmo snapshot; fx gustStart/gustEnd e thiefStart/thiefDive/thiefSteal convivem sem interferir nos planos um do outro — ' +
          JSON.stringify({ bothActive, pushed, plantAt, snapshotBoth, fx: [...fxSeen] })
      );
    }

    // C8b) Múltiplas borboletas: dois slots ativos AO MESMO TEMPO. Os itens
    // { at:1000, lane:0 } e { at:1000, lane:1 } desbloqueiam no mesmo tick;
    // cada slot escolhe seu alvo e sai do idle junto, aparecendo ativo no
    // snapshot event.thieves com índices/lanes distintos. Também cobre: slot
    // extra nunca inicia visita casual (visitas só no primário) e slot extra
    // com planTotal=0 permanece idle (compatibilidade C1..C8).
    {
      const { room } = mkRoom();
      const ev = room.events;
      const extraIdx = ev.thief.idx === 4 ? 3 : 4;
      ev.thieves[1].idx = extraIdx;
      ev.thiefPlan = [{ at: 1000, lane: 0 }, { at: 1000, lane: 1 }];
      ev.thiefIdx = 0;
      ev.thiefVisits = [];
      ev.thiefVisitIdx = 0;
      let bothActiveAt = null, bothHunt = false, snapBoth = null, maxActive = 0, visitStartFx = 0;
      let idleBefore = false;
      for (let t = 0; t <= 1300; t += 50) {
        const now = NOW0 + t;
        if (t === 0) {
          const sn0 = S.snapshot(room, now).event;
          idleBefore = ev.thieves.every((th) => th.phase === 'idle') &&
            sn0.thieves.length === 2 && sn0.thieves.every((s) => !s.active && s.phase === 'idle' && s.total === 1 && s.unlocked === 0);
        }
        if (t === 1000) rngQ.push(0, 0.5, 0.5, 0.5, 0.99, 0.5, 0.5, 0.5);
        S.updateArenaEvents(room, now);
        for (const f of room.fx) if (f.k === 'thiefVisitStart') visitStartFx++;
        const activeSlots = ev.thieves.filter((th) => th.phase !== 'idle');
        maxActive = Math.max(maxActive, activeSlots.length);
        const sn = S.snapshot(room, now).event;
        const actSnaps = sn.thieves.filter((s) => s.active);
        if (activeSlots.length >= 2 && actSnaps.length >= 2 && actSnaps[0].idx !== actSnaps[1].idx &&
            actSnaps[0].lane === 0 && actSnaps[1].lane === 1 &&
            actSnaps.every((s) => s.phase === 'hunt' && s.total === 1 && s.unlocked === 1 && s.visit && s.visit.active === false)) {
          if (!snapBoth) {
            bothActiveAt = t;
            bothHunt = true;
            snapBoth = actSnaps.map((s) => ({
              idx: s.idx, lane: s.lane, phase: s.phase, total: s.total, unlocked: s.unlocked,
              visitActive: !!(s.visit && s.visit.active),
            }));
          }
        }
        room.fx = [];
      }
      assert(
        ev.thieves.length === 2 && ev.thief === ev.thieves[0] && ev.thieves[1].lane === 1 && ev.thieves[1].idx === extraIdx &&
          ev.thieves[1].idx !== ev.thief.idx && idleBefore &&
          bothActiveAt === 1000 && bothHunt && maxActive >= 2 && snapBoth && snapBoth.length === 2 &&
          snapBoth[0].idx !== snapBoth[1].idx && snapBoth[0].idx === ev.thief.idx && snapBoth[1].idx === extraIdx &&
          snapBoth[0].lane === 0 && snapBoth[1].lane === 1 &&
          snapBoth.every((s) => s.phase === 'hunt' && s.total === 1 && s.unlocked === 1 && s.visitActive === false) &&
          ev.thieves[0].sessions === 1 && ev.thieves[1].sessions === 1 &&
          ev.thieves[0].targetId === 'h1' && ev.thieves[1].targetId === 'h2' &&
          ev.thieves[1].visits === 0 && visitStartFx === 0,
        'concorrência multi-borboleta: com itens de lane 0 e lane 1 no mesmo horário (1000 ms), os 2 slots saem do idle juntos (fase hunt, sessões 1, alvos h1/h2) e o snapshot event.thieves traz os 2 ativos com idx distintos (' +
          (snapBoth ? snapBoth.map((s) => s.idx).join(' e ') : '?') + '), lanes 0/1, total/unlocked 1 por lane; slot extra sem visita casual — ' +
          JSON.stringify({ bothActiveAt, maxActive, snapBoth })
      );
    }
    {
      // Slot extra nunca inicia visita casual: só o primário passeia.
      const { room } = mkRoom({ plan: [], visits: [{ at: 500, ms: 11000 }], idx: 2 });
      const ev = room.events;
      ev.thieves[1].idx = 4;
      let extraMoved = false, extraSnapBad = false, extraVisitFx = false, primaryVisited = false;
      for (let t = 0; t <= 12000; t += 50) {
        const now = NOW0 + t;
        S.updateArenaEvents(room, now);
        const ex = ev.thieves[1];
        if (ex.phase !== 'idle' || ex.visits > 0 || ex.sessions > 0 || ex.botes > 0) extraMoved = true;
        const sn = S.snapshot(room, now).event;
        if (sn.thief.visit && sn.thief.visit.active) primaryVisited = true;
        const sx = sn.thieves[1];
        if (!sx || sx.active || sx.phase !== 'idle' || sx.total !== 0 || sx.unlocked !== 0 ||
            !sx.visit || sx.visit.active !== false || sx.visit.phase !== null || sx.visit.total !== 0 ||
            sx.visit.nextIn !== null || sx.visit.count !== 0) extraSnapBad = true;
        for (const f of room.fx) {
          if ((f.k === 'thiefVisitStart' || f.k === 'thiefVisitEnd') && f.idx !== ev.thief.idx) extraVisitFx = true;
        }
        room.fx = [];
      }
      assert(
        !extraMoved && !extraSnapBad && !extraVisitFx && primaryVisited &&
          ev.thieves[1].visits === 0 && ev.thieves[1].phase === 'idle' && ev.thieves[1].idx === 4 &&
          ev.thief.visits === 1,
        'visita casual continua SÓ no slot primário: com a visita agendada, o primário (idx 2) passeia e o slot extra (idx 4) fica idle o tempo todo, com snapshot.visit inativo (active=false, phase=null, total=0, nextIn=null) e sem fx thiefVisitStart/thiefVisitEnd do índice extra'
      );
    }
    {
      // Slot extra com planTotal=0 fica idle (compatibilidade dos cenários
      // C1..C8: plano só com itens sem lane / lane 0).
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const extraIdx = ev.thief.idx === 4 ? 3 : 4;
      ev.thieves[1].idx = extraIdx;
      let extraAlwaysIdle = true, primaryActive = false;
      for (let t = 0; t <= 4000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        S.updateArenaEvents(room, now);
        const ex = ev.thieves[1];
        if (ex.phase !== 'idle' || ex.sessions > 0 || ex.botes > 0 || ex.targetId !== null || ex.bomb !== null) extraAlwaysIdle = false;
        const sx = S.snapshot(room, now).event.thieves[1];
        if (sx.active || sx.phase !== 'idle' || sx.total !== 0 || sx.unlocked !== 0 || sx.inv.sessions !== 0 || sx.inv.maxSteals !== 0) {
          extraAlwaysIdle = false;
        }
        if (ev.thief.phase !== 'idle') primaryActive = true;
        room.fx = [];
      }
      assert(
        extraAlwaysIdle && primaryActive && h1 && ev.thieves[1].idx === extraIdx && ev.thieves[1].idx !== ev.thief.idx &&
          ev.thiefPlan.every((p) => !('lane' in p)),
        'slot extra com planTotal=0 (plano legado sem lane, como em C1..C8) permanece idle durante toda a rodada — sem sessões/botes/roubo e com total/unlocked/maxSteals 0 no snapshot — enquanto o slot primário persegue normalmente'
      );
    }

    // C9) Largada física e segura: a borboleta escolhe uma casa T_EMPTY livre,
    // fora de perigo e com tempo de fuga suficiente, VOA até ela e só solta em
    // cima da casa (sem teleporte). Sem casa segura (ou pavio curto demais),
    // continua carregando com o pavio pausado e tenta de novo.
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let bomb = null, reachedCarry = false;
      for (let t = 0; t <= 60000 && !reachedCarry; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        S.updateArenaEvents(room, now);
        room.fx = [];
        if (th.phase === 'carry') reachedCarry = true;
      }
      assert(reachedCarry && th.bomb && th.phase === 'carry', 'cenário de largada segura: borboleta chegou a carregar a bomba');
      const item = th.bomb;
      item.dropAt = NOW0 + 0; // quer largar já em todos os ticks seguintes
      item.dropCell = null; item.dropPickAt = 0;
      th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
      let now = NOW0;
      // (1) Nenhuma casa T_EMPTY no miolo: recusa largar e continua carregando.
      for (let y = 1; y <= S.ROWS - 2; y++) for (let x = 1; x <= S.COLS - 2; x++) room.map[y][x] = S.T_WALL;
      for (let k = 0; k < 8; k++) { now += 50; S.updateArenaEvents(room, now); room.fx = []; }
      const refusedNoCell = th.phase === 'carry' && th.bomb === item && th.drops === 0 && room.bombs.length === 0;
      // (2) Só uma casa T_EMPTY (12,10), mas o pavio restante (500 ms) não dá
      // para sair da área da própria bomba com folga: ainda recusa.
      room.map[10][12] = S.T_EMPTY;
      item.fuseLeft = 500;
      for (let k = 0; k < 8; k++) { now += 50; S.updateArenaEvents(room, now); room.fx = []; }
      const refusedShortFuse = th.phase === 'carry' && th.bomb === item && th.drops === 0 && room.bombs.length === 0;
      // (3) Pavio suficiente: voa fisicamente de (2,2) até a única casa livre e
      // segura (12,10) e só solta quando está em cima dela (passo a passo).
      item.fuseLeft = 1600;
      th.x = 2.5 * T; th.y = 2.5 * T; th.vx = 0; th.vy = 0;
      item.dropCell = null; item.dropPickAt = 0;
      th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
      room.fx = [];
      const startT = now;
      const startX = th.x, startY = th.y;
      const targetC = { x: 12.5 * T, y: 10.5 * T };
      let fxDrop = null, dropNow = 0, dropStep = 0, maxStep = 0, steps = 0, carryUntilDrop = true, sawCarryInFlight = 0;
      let preDist = Infinity;
      for (let k = 0; k < 200 && !fxDrop; k++) {
        now += 50;
        const px = th.x, py = th.y;
        const wasCarrying = !!th.bomb && th.carrying !== false;
        S.updateArenaEvents(room, now);
        const step = Math.hypot(th.x - px, th.y - py);
        maxStep = Math.max(maxStep, step);
        if (step > 0.01) sawCarryInFlight++;
        for (const f of room.fx) {
          if (f.k === 'thiefDrop' && !fxDrop) {
            fxDrop = f; dropNow = now; dropStep = step;
            preDist = Math.hypot(px - targetC.x, py - targetC.y);
            const curCell = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
            const snapAfter = S.snapshot(room, now).event.thief;
            carryUntilDrop = wasCarrying && curCell === '12,10' &&
              Math.hypot(th.x - targetC.x, th.y - targetC.y) <= RULES.THIEF_DROP_R + 1e-6 &&
              Math.hypot(px - targetC.x, py - targetC.y) <= 140 &&
              f.x === 12 && f.y === 10 && f.ex === targetC.x && f.ey === targetC.y &&
              snapAfter.carrying === false && snapAfter.bomb === null;
          }
        }
        if (!fxDrop && room.bombs.length !== 0) carryUntilDrop = false;
        room.fx = [];
      }
      const dropped = room.bombs[0];
      const flightMs = dropNow - startT;
      // A soltura acontece a ≤ THIEF_DROP_R px do centro (não precisa encostar nele).
      const minFlight = Math.max(0, Math.hypot(targetC.x - startX, targetC.y - startY) - RULES.THIEF_DROP_R) / RULES.THIEF_FLEE_SPEED;
      assert(
        refusedNoCell && refusedShortFuse,
        'largada física segura: sem casa T_EMPTY livre/segura ou com pavio curto demais (500 ms < fuga + folga) recusa soltar e continua carregando com o pavio pausado'
      );
      assert(
        !!fxDrop && carryUntilDrop && room.bombs.length === 1 && dropped === bomb &&
          dropped.x === 12 && dropped.y === 10 && dropped.ex === targetC.x && dropped.ey === targetC.y &&
          th.bomb === null && th.drops === 1 && ev.thief.phase === 'leave' &&
          Math.abs((dropped.explodeAt - dropNow) - 1600) <= 1 &&
          flightMs >= minFlight - 1 && steps >= 0 && sawCarryInFlight >= 20 &&
          maxStep <= RULES.THIEF_FLEE_SPEED * 50 + 0.6 && dropStep <= RULES.THIEF_FLEE_SPEED * 50 + 0.6 && preDist > RULES.THIEF_DROP_R,
        'largada física (sem teleporte): de (2,2) a borboleta voa ' + flightMs + ' ms (mín. ' + Math.round(minFlight) + ' ms a ' + RULES.THIEF_FLEE_SPEED + ' px/ms; ' + sawCarryInFlight + ' ticks em voo, passo máx. ' + maxStep.toFixed(2) + ' px) carregando a bomba até a casa (12,10), fica a ' + preDist.toFixed(1) + ' px no tick anterior e solta a ' + dropStep.toFixed(2) + ' px do centro; bomba aparece em (12,10) com o pavio de 1600 ms retomado, fx thiefDrop no centro real e snapshot carrying=false'
      );
    }

    // C9b) Revalidação em voo: se o jogador pisa na casa-alvo (e depois surge
    // uma chama nela), a borboleta redireciona para outra casa livre/segura e
    // solta lá — nunca na casa invalidada.
    {
      const { room, h1, h2 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let bomb = null, reachedCarry = false;
      for (let t = 0; t <= 60000 && !reachedCarry; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        S.updateArenaEvents(room, now);
        room.fx = [];
        if (th.phase === 'carry') reachedCarry = true;
      }
      const item = th.bomb;
      // H2 longe do voo para não interferir; h1 fica livre para "pisar" no alvo.
      place(h2, 1, 1);
      place(h1, 13, 11);
      th.x = 2.5 * T; th.y = 2.5 * T; th.vx = 0; th.vy = 0;
      // dropAt alguns segundos à frente: a borboleta escolhe um alvo longe de
      // (2,2), dá tempo de o teste invalidá-lo em pleno voo e redirecionar.
      item.dropAt = NOW0 + 4000; item.fuseLeft = 2400; item.dropCell = null; item.dropPickAt = 0;
      th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
      room.fx = [];
      let now = NOW0;
      let target1 = null, target2 = null, target3 = null, fxDrop = null, redirectedPlayer = false, redirectedFlame = false;
      let droppedSafe = false, neverOnBlocked = true;
      const blockedPlayer = new Set(), blockedFlame = new Set();
      for (let k = 0; k < 260 && !fxDrop; k++) {
        now += 50;
        S.updateArenaEvents(room, now);
        const cell = th.bomb && th.bomb.dropCell;
        if (!target1 && cell) {
          target1 = { x: cell.x, y: cell.y };
          // Jogador pisa na casa-alvo enquanto ela ainda está longe (a ≤ 12 px
          // do centro só solta em cima; aqui ela acabou de sair de (2,2)).
          place(h1, target1.x, target1.y);
          blockedPlayer.add(target1.x + ',' + target1.y);
        } else if (target1 && !target2 && th.bomb && th.bomb.dropCell &&
                   (th.bomb.dropCell.x !== target1.x || th.bomb.dropCell.y !== target1.y)) {
          target2 = { x: th.bomb.dropCell.x, y: th.bomb.dropCell.y };
          redirectedPlayer = true;
          // Chama surge na casa-alvo nova antes de ela chegar.
          room.flames.push({ x: target2.x, y: target2.y, until: now + 3000, created: now, char: 'robo', owner: 'h2', boom: 998, kind: 'default' });
          blockedFlame.add(target2.x + ',' + target2.y);
        } else if (target2 && !target3 && th.bomb && th.bomb.dropCell &&
                   (th.bomb.dropCell.x !== target2.x || th.bomb.dropCell.y !== target2.y)) {
          target3 = { x: th.bomb.dropCell.x, y: th.bomb.dropCell.y };
          redirectedFlame = true;
        }
        for (const f of room.fx) {
          if (f.k === 'thiefDrop' && !fxDrop) {
            fxDrop = f;
            const cc = f.x + ',' + f.y;
            droppedSafe = !blockedPlayer.has(cc) && !blockedFlame.has(cc) && room.map[f.y][f.x] === S.T_EMPTY &&
              Math.hypot(th.x - (f.x + 0.5) * T, th.y - (f.y + 0.5) * T) <= RULES.THIEF_DROP_R + 1e-6 &&
              !(h1.cx === f.x && h1.cy === f.y) && th.bomb === null;
            if (blockedPlayer.has(cc) || blockedFlame.has(cc)) neverOnBlocked = false;
          }
        }
        room.fx = [];
      }
      assert(
        reachedCarry && !!target1 && !!target2 && !!target3 && redirectedPlayer && redirectedFlame &&
          !!fxDrop && droppedSafe && neverOnBlocked && ev.thief.drops === 1 && ev.thief.bomb === null &&
          (target2.x !== target1.x || target2.y !== target1.y) && (target3.x !== target2.x || target3.y !== target2.y),
        'revalidação em voo: alvo invalidado por jogador pisando na casa → escolhe outra casa e redireciona; alvo invalidado por chama nova → escolhe uma terceira; solta só na casa livre/segura final (nunca nas bloqueadas): ' +
          JSON.stringify({ target1, target2, target3, drop: fxDrop && { x: fxDrop.x, y: fxDrop.y } })
      );
    }

    // C9c) Impossível soltar fisicamente antes do fim da rodada (só há uma
    // casa livre, longe demais para chegar em 500 ms): não teleporta; a
    // borboleta sai com a bomba carregada (bomba não volta ao tabuleiro).
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let bomb = null, reachedCarry = false;
      for (let t = 0; t <= 60000 && !reachedCarry; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        S.updateArenaEvents(room, now);
        room.fx = [];
        if (th.phase === 'carry') reachedCarry = true;
      }
      const item = th.bomb;
      for (let y = 1; y <= S.ROWS - 2; y++) for (let x = 1; x <= S.COLS - 2; x++) room.map[y][x] = S.T_WALL;
      room.map[10][12] = S.T_EMPTY;
      th.x = 2.5 * T; th.y = 2.5 * T; th.vx = 0; th.vy = 0;
      item.fuseLeft = 1600; item.dropAt = NOW0; item.dropCell = null; item.dropPickAt = 0;
      th.wanderX = null; th.wanderY = null; th.wanderAt = 0;
      room.fx = [];
      let now = NOW0;
      ev.limitAt = now + 500; // rede de segurança: termina antes de conseguir chegar
      let sawDrop = false, maxStep = 0, idledAt = null;
      for (let k = 0; k < 60; k++) {
        now += 50;
        const px = th.x, py = th.y;
        S.updateArenaEvents(room, now);
        maxStep = Math.max(maxStep, Math.hypot(th.x - px, th.y - py));
        for (const f of room.fx) if (f.k === 'thiefDrop') sawDrop = true;
        room.fx = [];
        if (th.phase === 'idle' && idledAt == null) idledAt = now;
      }
      assert(
        reachedCarry && !sawDrop && room.bombs.length === 0 && th.bomb === null && th.drops === 0 &&
          th.phase === 'idle' && idledAt != null && idledAt >= NOW0 + 500 && idledAt <= NOW0 + 550 &&
          maxStep <= RULES.THIEF_FLEE_SPEED * 50 + 0.6,
        'fim de rodada impossível de soltar fisicamente: não teleporta a bomba (nenhum thiefDrop, tabuleiro sem bombas); sai com a bomba carregada quando a rodada termina (idle em +' + (idledAt - NOW0) + ' ms; passo máx. ' + maxStep.toFixed(2) + ' px)'
      );
    }

    // C10) Bote recusado quando o voo não cabe no pavio: longe demais ou pavio curto demais.
    {
      const { room, h1 } = mkRoom();
      const ev = room.events;
      const th = ev.thief;
      let bomb = null, doveFar = false, started = false;
      for (let t = 0; t <= 6000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (t === 1200) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        if (bomb && t === 3400) {
          room.bombs = room.bombs.filter((b) => b !== bomb); // "explodiu" longe dela
          bomb = null;
        }
        S.updateArenaEvents(room, now);
        for (const f of room.fx) {
          if (f.k === 'thiefStart') started = true;
          if (f.k === 'thiefDive') doveFar = true;
        }
        room.fx = [];
      }
      const farRefused = started && !doveFar && th.botes === 0 && th.steals === 0 && th.bomb === null;

      const r2 = mkRoom();
      const ev2 = r2.room.events;
      const th2 = ev2.thief;
      let bomb2 = null, plantedShort = false, doveShort = false, clearedShort = false;
      for (let t = 0; t <= 30000 && !clearedShort; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (!plantedShort && th2.phase === 'hunt' && Math.hypot(th2.x - r2.h1.x, th2.y - r2.h1.y) <= 150) {
          S.placeBomb(r2.room, r2.h1, now, 1);
          bomb2 = r2.room.bombs[0];
          bomb2.explodeAt = now + 700; // < THIEF_SAFETY_MS: não dá tempo
          plantedShort = true;
        }
        S.updateArenaEvents(r2.room, now);
        for (const f of r2.room.fx) if (f.k === 'thiefDive') doveShort = true;
        r2.room.fx = [];
        if (plantedShort && bomb2 && now >= bomb2.explodeAt) {
          r2.room.bombs = r2.room.bombs.filter((b) => b !== bomb2);
          clearedShort = true;
        }
      }
      assert(
        farRefused && plantedShort && !doveShort && th2.botes === 0 && th2.steals === 0 && th2.bomb === null && clearedShort,
        'bote recusado quando o voo até a bomba não cabe no pavio: bomba longe (logo após sair do poleiro) ou pavio restante de 700 ms (< margem de 850 ms) — continua rondando sem gastar o bote'
      );
    }

    // D1) Visita casual: sai do poleiro, desce, passeia devagar, volta ao
    // cenário e o índice volta ao bando; sem interagir com bomba/power-up.
    {
      const { room, h1, h2 } = mkRoom({ plan: [], visits: [{ at: 500, ms: 11000 }], idx: 2 });
      const ev = room.events;
      const th = ev.thief;
      const roost = RULES.thiefRoost(2);
      S.placeBomb(room, h2, NOW0, 1);
      const parked = room.bombs[0];
      parked.explodeAt = NOW0 + 100000; // longe de explodir: área dela é evitada, mas não é roubada
      room.powerups.push({ x: 10, y: 9, k: 'bomb', created: NOW0 });
      let fxStart = null, fxEnd = null, sawActive = false, snapOk = false, insideArena = false, noInteract = true;
      let leftPos = null, endT = null, minLeft = Infinity, maxLeft = -Infinity, pathOk = false;
      const vPhases = new Set();
      for (let t = 0; t <= 30000; t += 50) {
        const now = NOW0 + t;
        S.updateArenaEvents(room, now);
        const sn = S.snapshot(room, now).event.thief;
        for (const f of room.fx) {
          if (f.k === 'thiefVisitStart') fxStart = f;
          if (f.k === 'thiefVisitEnd') { fxEnd = f; endT = t; }
          if (f.k === 'thiefStart' || f.k === 'thiefDive' || f.k === 'thiefSteal' || f.k === 'thiefDrop' || f.k === 'thiefDie' || f.k === 'thiefEnd') noInteract = false;
        }
        if (sn.visit) {
          if (sn.visit.active) {
            sawActive = true;
            vPhases.add(sn.visit.phase);
            minLeft = Math.min(minLeft, sn.visit.left);
            maxLeft = Math.max(maxLeft, sn.visit.left);
            if (sn.visit.idx === 2 && sn.idx === 2 && sn.visit.x === sn.x && sn.visit.y === sn.y &&
                typeof sn.visit.rot === 'number' && Array.isArray(sn.visit.path) && sn.visit.path.length >= 1 &&
                sn.visit.path.length <= RULES.THIEF_PATH_MAX &&
                sn.visit.left > 0 && sn.visit.count === 1 && sn.visit.total === 1 && sn.visit.nextIn === null &&
                sn.targetId === null && sn.strikeId === null && sn.carrying === false && sn.bomb === null) {
              snapOk = true;
              pathOk = true;
            }
            if (typeof sn.visit.x === 'number' && sn.visit.x > 0 && sn.visit.x < 720 && sn.visit.y > 0 && sn.visit.y < 624) insideArena = true;
          } else if (sawActive && !leftPos) {
            leftPos = { phase: sn.phase, active: sn.active, x: sn.x, y: sn.y, left: sn.visit.left, count: sn.visit.count, nextIn: sn.visit.nextIn, total: sn.visit.total };
          }
        }
        if (fxEnd && sn.phase === 'idle' && sn.active === false) break;
        room.fx = [];
      }
      assert(
        fxStart && fxStart.idx === 2 && fxStart.ms === 11000 && Math.abs(fxStart.x - roost.x) <= 0.11 && Math.abs(fxStart.y - roost.y) <= 0.11 &&
          sawActive && snapOk && pathOk && insideArena && vPhases.has('in') && vPhases.has('wander') && vPhases.has('out') &&
          fxEnd && fxEnd.idx === 2 && fxEnd.reason === 'done' && fxEnd.visited === 1 &&
          Math.abs(fxEnd.x - roost.x) <= 0.11 && Math.abs(fxEnd.y - roost.y) <= 0.11 &&
          leftPos && leftPos.phase === 'idle' && leftPos.active === false && leftPos.left === 0 && leftPos.count === 1 && leftPos.total === 1 && leftPos.nextIn === null &&
          minLeft >= 0 && maxLeft <= 11050 && endT != null && endT >= 6000,
        'visita casual: sai do poleiro do índice 2 (fora do tabuleiro), desce para dentro da arena (in), passeia (wander) e volta (out) — snapshot.visit com active/phase/idx/x/y/rot/path/left/count/total/nextIn, fx thiefVisitStart/thiefVisitEnd e retorno a idle no poleiro'
      );
      assert(
        noInteract && th.steals === 0 && th.botes === 0 && th.drops === 0 && th.visits === 1 && th.phase === 'idle' &&
          th.bomb === null && room.bombs.length === 1 && room.bombs[0] === parked &&
          parked.x === 3 && parked.y === 6 && h2.activeBombs === 1 && room.powerups.length === 1 && room.powerups[0].x === 10 && room.powerups[0].y === 9,
        'visita casual não interage com bombas, jogadores nem power-ups: nenhum fx de roubo/bote/morte, bomba e power-up intactos, inventário vazio, sem alvo'
      );
    }

    // D2) Visita casual desvia de chamas no caminho (não atravessa, não morre) e conclui.
    {
      const { room } = mkRoom({ plan: [], visits: [{ at: 500, ms: 12000 }], idx: 2 });
      const ev = room.events;
      const th = ev.thief;
      let plantedAt = null, flameCell = null, flameUntil = 0, crossed = false, died = false;
      let visitStartFx = false, visitEndFx = false, movedAround = false, lastPos = null;
      for (let t = 0; t <= 30000; t += 50) {
        const now = NOW0 + t;
        if (!flameCell && th.phase === 'visit' && Math.hypot(th.vx, th.vy) > 0.5) {
          const cx = Math.floor(th.x / T), cy = Math.floor(th.y / T);
          const sx = Math.abs(th.vx) >= Math.abs(th.vy) ? Math.sign(th.vx) : 0;
          const sy = sx === 0 ? Math.sign(th.vy) : 0;
          const fx = cx + sx, fy = cy + sy;
          const b = ev.bounds;
          if (fx >= b.l && fx <= b.r && fy >= b.t && fy <= b.b) {
            flameCell = { x: fx, y: fy };
            flameUntil = now + 2500;
            plantedAt = t;
            lastPos = { x: th.x, y: th.y };
            room.flames.push({ x: fx, y: fy, until: flameUntil, created: now, char: 'robo', owner: 'h2', boom: 999, kind: 'default' });
          }
        }
        S.updateArenaEvents(room, now);
        for (const f of room.fx) {
          if (f.k === 'thiefVisitStart') visitStartFx = true;
          if (f.k === 'thiefVisitEnd') visitEndFx = true;
          if (f.k === 'thiefDie') died = true;
        }
        if (flameCell) {
          const c = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
          if (now <= flameUntil && c === flameCell.x + ',' + flameCell.y) crossed = true;
          if (now > flameUntil && lastPos && Math.hypot(th.x - lastPos.x, th.y - lastPos.y) > 20) movedAround = true;
        }
        room.fx = [];
      }
      assert(
        plantedAt != null && !crossed && !died && visitStartFx && visitEndFx && movedAround &&
          ev.thief.visits === 1 && ev.thief.phase === 'idle' && ev.thief.steals === 0,
        'visita casual desvia de chamas no caminho: não entra na casa em chamas enquanto ela dura, não morre e conclui a visita voltando a idle'
      );
    }

    // D3) Visita casual durante uma perseguição: volta ao poleiro, desce,
    // passeia, retorna e retoma a MESMA perseguição (alvo/elegibilidade).
    {
      const { room } = mkRoom({ plan: [{ at: 1000 }], visits: [{ at: 2600, ms: 9000 }], idx: 2 });
      const ev = room.events;
      const th = ev.thief;
      const seq = [];
      let sawHome = false, sawStart = null, sawEnd = null, resumed = false, dive = false, stealFx = false;
      for (let t = 0; t <= 40000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        S.updateArenaEvents(room, now);
        const sn = S.snapshot(room, now).event.thief;
        if (!seq.length || seq[seq.length - 1] !== th.phase) seq.push(th.phase);
        if (sn.visit && sn.visit.active && sn.visit.phase === 'home') {
          if (sn.visit.idx === 2) sawHome = true;
        }
        for (const f of room.fx) {
          if (f.k === 'thiefVisitStart') sawStart = f;
          if (f.k === 'thiefVisitEnd') sawEnd = f;
          if (f.k === 'thiefDive') dive = true;
          if (f.k === 'thiefSteal') stealFx = true;
        }
        room.fx = [];
        if (sawEnd && th.phase === 'hunt') { resumed = true; break; }
      }
      const iHunt = seq.indexOf('hunt'), iHome = seq.indexOf('visitHome'), iIn = seq.indexOf('visitIn');
      const iWander = seq.indexOf('visit'), iOut = seq.indexOf('visitOut'), iBack = seq.lastIndexOf('hunt');
      assert(
        sawHome && sawStart && sawEnd && sawEnd.reason === 'done' && sawEnd.idx === 2 && resumed &&
          iHunt >= 0 && iHome > iHunt && iIn > iHome && iWander > iIn && iOut > iWander && iBack > iOut &&
          th.phase === 'hunt' && th.targetId === 'h1' && th.sessions === 1 && th.botes === 0 &&
          th.visits === 1 && th.steals === 0 && !dive && !stealFx,
        'visita casual vence durante a perseguição (independente do roubo): sobe ao poleiro (visitHome, snapshot.visit.phase=home), desce (in), passeia (wander), volta (out) e retoma a mesma perseguição (hunt, alvo h1, bote ainda disponível) — sequência ' + JSON.stringify(seq)
      );
    }

    // D4) Abandono não gasta a tentativa: o alvo morre antes do bote, ela
    // volta ao poleiro (thiefEnd targetDead → leave → idle) e tenta de novo
    // com outro jogador elegível; o plano de 1 tentativa continua valendo e
    // o bote/roubo acontece (sessions 2 > botes 1 = steals 1).
    {
      const { room, h1, h2 } = mkRoom({ plan: [{ at: 1000 }] });
      const ev = room.events;
      const th = ev.thief;
      let bomb = null, dives = 0, stealsFx = 0, sawIdleAfterLeave = false;
      const starts = [], ends = [];
      for (let t = 0; t <= 30000 && !(stealsFx > 0 && th.phase === 'carry'); t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0); // alvo = h1
        if (t === 1500) h1.alive = false; // alvo morre antes de qualquer bote
        if (!bomb && th.phase === 'hunt' && th.targetId === 'h2' &&
            Math.hypot(th.x - 3.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h2, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        S.updateArenaEvents(room, now);
        for (const f of room.fx) {
          if (f.k === 'thiefStart') starts.push({ t, targetId: f.targetId });
          if (f.k === 'thiefEnd') ends.push({ t, reason: f.reason });
          if (f.k === 'thiefDive') dives++;
          if (f.k === 'thiefSteal') stealsFx++;
        }
        if (ends.length && ends[ends.length - 1].reason === 'targetDead' && th.phase === 'idle') sawIdleAfterLeave = true;
        room.fx = [];
      }
      assert(
        starts.length === 2 && starts[0].targetId === 'h1' && starts[0].t === 1000 && starts[1].targetId === 'h2' &&
          ends.length === 1 && ends[0].reason === 'targetDead' && sawIdleAfterLeave &&
          dives === 1 && stealsFx === 1 && th.botes === 1 && th.steals === 1 && th.sessions === 2 &&
          th.phase === 'carry' && th.targetId === 'h2',
        'abandono não gasta a tentativa: alvo morre antes do bote → thiefEnd targetDead → leave/idle → tenta de novo com outro jogador (h2) e ainda dá o bote/roubo do plano (sessions 2 > botes 1 = steals 1) — ' +
          JSON.stringify({ starts, ends, dives, stealsFx, botes: th.botes, sessions: th.sessions, phase: th.phase, targetId: th.targetId })
      );
    }

    // D5) Alvo com NUKE não gasta a tentativa nem é sorteado de novo: foge
    // (flee nuke), sai (thiefEnd nuke), volta a idle e tenta de novo com o
    // outro jogador vivo sem NUKE; o NUKE continua no tabuleiro.
    {
      const { room, h1 } = mkRoom({ plan: [{ at: 1000 }] });
      const ev = room.events;
      const th = ev.thief;
      let nuke = null, nukeFlee = false, dives = 0;
      const starts = [], ends = [];
      for (let t = 0; t <= 14000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0); // alvo = h1
        if (t === 1400) {
          S.spawnBomb(room, h1, now, 'nuke', 7, 4, null, 7.5 * T, 4.5 * T);
          nuke = room.bombs[0];
          nuke.explodeAt = now + 100000;
        }
        S.updateArenaEvents(room, now);
        if (th.phase === 'flee' && th.fleeReason === 'nuke') nukeFlee = true;
        for (const f of room.fx) {
          if (f.k === 'thiefStart') starts.push({ t, targetId: f.targetId });
          if (f.k === 'thiefEnd') ends.push({ t, reason: f.reason });
          if (f.k === 'thiefDive') dives++;
        }
        room.fx = [];
      }
      assert(
        nukeFlee && starts.length === 2 && starts[0].targetId === 'h1' && starts[1].targetId === 'h2' &&
          ends.length === 1 && ends[0].reason === 'nuke' && dives === 0 && th.steals === 0 && th.bomb === null &&
          nuke && room.bombs.includes(nuke) && th.sessions === 2 && th.botes === 0 &&
          th.phase === 'hunt' && th.targetId === 'h2',
        'NUKE do alvo não gasta a tentativa: foge/sai daquele alvo, volta a idle e tenta de novo com o outro jogador vivo sem NUKE (o do NUKE fica de fora do sorteio), sem bote/roubo — ' +
          JSON.stringify({ starts, ends, dives, steals: th.steals, botes: th.botes, sessions: th.sessions, phase: th.phase, targetId: th.targetId })
      );
    }

    // D6) Modo difícil: settings/host + createRoundEvents/snapshot + Borboleta
    // Ladra escolhe casa de armadilha que cobre o alvo e solta fisicamente
    // assim que chega (sem esperar o dropAt). No normal (v1.8.1) a mesma
    // inteligência de armadilha vale, mantendo o tuning de voo normal.
    {
      const mkDiffRoom = (code, difficulty) => {
        const room = S.createRoom(code, { visibility: 'private', allowSpectators: false, mapId: 'campos-gramados', timeLimitSec: 90, difficulty });
        work.push(code);
        return room;
      };
      const rHard = mkDiffRoom('TBDIFFH', 'hard');
      const rBad = mkDiffRoom('TBDIFFX', 'turbo');
      const rDef = mkDiffRoom('TBDIFFD', undefined);
      const wsMsgs = [];
      const wsHost = { roomCode: rHard.code, pid: 'diffhost1', role: 'player', readyState: 1, send(s) { wsMsgs.push(JSON.parse(s)); } };
      S.addHuman(rHard, 'diffhost1', 'Host', wsHost, 'robo');
      assert(
        rHard.settings.difficulty === 'hard' && rBad.settings.difficulty === 'normal' && rDef.settings.difficulty === 'normal',
        'settings: createRoom guarda difficulty hard e normaliza ausente/desconhecida (turbo) para normal'
      );
      S.handleMessage(wsHost, { t: 'settings', settings: { difficulty: 'turbo' } }, NOW0);
      const afterBad = rHard.settings.difficulty;
      S.handleMessage(wsHost, { t: 'settings', settings: { difficulty: 'hard' } }, NOW0 + 10);
      const afterHard = rHard.settings.difficulty;
      const roomMsgHard = wsMsgs.filter((m) => m.t === 'room').pop();
      S.startMatch(rHard, NOW0 + 20);
      const evHardRound = rHard.events;
      const snapHard = S.snapshot(rHard, NOW0 + 30);
      S.handleMessage(wsHost, { t: 'settings', settings: { difficulty: 'normal' } }, NOW0 + 40);
      const afterPlaying = rHard.settings.difficulty;
      assert(
        afterBad === 'normal' && afterHard === 'hard' && roomMsgHard && roomMsgHard.settings.difficulty === 'hard' &&
          afterPlaying === 'hard' && evHardRound.hard === true && evHardRound.difficulty === 'hard' &&
          snapHard.event && snapHard.event.difficulty === 'hard' && snapHard.event.thief != null,
        'settings (handler): difficulty inválida cai para normal, hard é aceita no lobby (sala transmitida com settings.difficulty hard) e trava durante a partida; startRound cria ev.hard/ev.difficulty hard e o snapshot expõe event.difficulty hard'
      );
      const evHard = S.createRoundEvents(RULES.buildRoundSchedule(90000), NOW0, MAPS.eventsFor('campos-gramados'), () => 0.4, 'diff-seed', 1, 'hard');
      const evNorm = S.createRoundEvents(RULES.buildRoundSchedule(90000), NOW0, MAPS.eventsFor('campos-gramados'), () => 0.4, 'diff-seed', 1, 'normal');
      const evUndef = S.createRoundEvents(RULES.buildRoundSchedule(90000), NOW0, MAPS.eventsFor('campos-gramados'), () => 0.4, 'diff-seed', 1);
      const expHardPlan = RULES.buildThiefSchedule(90000, () => 0.4, 1, 'hard').attempts;
      const expNormPlan = RULES.buildThiefSchedule(90000, () => 0.4, 1).attempts;
      assert(
        evHard.hard === true && evHard.difficulty === 'hard' && evHard.thief && evHard.thiefPlan.length > 0 &&
          evNorm.hard === false && evNorm.difficulty === 'normal' && evUndef.hard === false && evUndef.difficulty === 'normal' &&
          JSON.stringify(evNorm.thiefPlan) === JSON.stringify(evUndef.thiefPlan) &&
          JSON.stringify(evNorm.thiefPlan) === JSON.stringify(expNormPlan) &&
          JSON.stringify(evHard.thiefPlan) === JSON.stringify(expHardPlan) &&
          JSON.stringify(evHard.thiefPlan) !== JSON.stringify(evNorm.thiefPlan) &&
          evNorm.thiefPlan.length === 1 && evHard.thiefPlan.length > RULES.THIEF_MAX_ATTEMPTS &&
          evHard.thiefPlan.every((p) => p.at <= 90000 - RULES.THIEF_END_GUARD_MS),
        'createRoundEvents(..., difficulty): hard marca ev.hard/ev.difficulty="hard" antes dos planos e usa o plano de botes hard sem teto (mais de 3 tentativas, mais cedo, diferente do normal); normal/ausente fica false/"normal" com o mesmo plano legado (1 tentativa, cronograma normal intacto)'
      );

      const blastOf = (room, x, y, range) => {
        const set = new Set([x + ',' + y]);
        for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (let i = 1; i <= Math.max(1, range || 1); i++) {
            const bx = x + d[0] * i, by = y + d[1] * i;
            if (bx < 0 || by < 0 || bx >= S.COLS || by >= S.ROWS) break;
            const tile = room.map[by][bx];
            if (tile === S.T_WALL) break;
            set.add(bx + ',' + by);
            if (tile === S.T_BRICK) break;
          }
        }
        return set;
      };
      // Armadilha LETAL nos dois modos: h1 num beco sem saída (casa (7,6) com
      // paredes em (6,6), (8,6) e (7,5); única saída (7,7)). A única casa que
      // mata é a saída (7,7): a explosão cobre h1 e a própria bomba bloqueia
      // a fuga. A borboleta marca item.trap, voa em passo de fuga
      // (THIEF_FLEE_SPEED) e solta fisicamente antes do dropAt sorteado.
      const runFlow = (difficulty) => {
        rngQ.length = 0;
        const { room, h1, h2 } = mkRoom({ difficulty, plan: [{ at: 1000 }], idx: 2 });
        place(h2, 1, 1);
        room.map[6][6] = S.T_WALL; room.map[6][8] = S.T_WALL; room.map[5][7] = S.T_WALL;
        const ev = room.events;
        const th = ev.thief;
        const res = {
          hardFlag: ev.hard, diff: ev.difficulty, sawTrap: false, trapCell: null, dropCell: null, dropAtSteal: null,
          dropNow: null, dropPhys: false, dropCoverH1: false, dropStep: null, thiefSafeAfter: false, dropFx: null,
        };
        let bomb = null;
        for (let t = 0; t <= 60000; t += 50) {
          const now = NOW0 + t;
          if (t === 1000) rngQ.push(0); // alvo = h1 (vaga 0)
          if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
            S.placeBomb(room, h1, now, 1);
            bomb = room.bombs[0];
            bomb.explodeAt = now + 2200;
          }
          const preX = th.x, preY = th.y;
          if (th.phase === 'carry' && th.bomb) {
            if (res.dropAtSteal == null) res.dropAtSteal = th.bomb.dropAt;
            if (th.bomb.trap && th.bomb.dropCell) {
              res.sawTrap = true;
              if (!res.trapCell) res.trapCell = { x: th.bomb.dropCell.x, y: th.bomb.dropCell.y };
            }
          }
          S.updateArenaEvents(room, now);
          const curCell = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
          for (const f of room.fx) {
            if (f.k === 'thiefDrop' && !res.dropFx) {
              res.dropFx = f;
              res.dropCell = { x: f.x, y: f.y };
              res.dropNow = now;
              const dc = { x: (f.x + 0.5) * T, y: (f.y + 0.5) * T };
              const step = Math.hypot(th.x - preX, th.y - preY);
              res.dropStep = step;
              res.dropPhys = curCell === f.x + ',' + f.y && Math.hypot(th.x - dc.x, th.y - dc.y) <= RULES.THIEF_DROP_R + 1e-6 &&
                step <= RULES.THIEF_FLEE_SPEED * 50 + 0.6 && f.ex === dc.x && f.ey === dc.y;
              const blast = blastOf(room, f.x, f.y, bomb ? bomb.range : 1);
              res.dropCoverH1 = blast.has(h1.cx + ',' + h1.cy) && blast.has('7,6');
            }
          }
          if (res.dropFx && bomb && now >= res.dropNow + 700) {
            const blast = blastOf(room, res.dropCell.x, res.dropCell.y, bomb.range);
            res.thiefSafeAfter = !blast.has(Math.floor(th.x / T) + ',' + Math.floor(th.y / T)) && now < bomb.explodeAt;
            break;
          }
          room.fx = [];
        }
        return { res, room };
      };
      const hardRun = runFlow('hard');
      const normRun = runFlow('normal');
      const hardRes = hardRun.res, normRes = normRun.res;
      const hardEarly = hardRes.dropNow != null && hardRes.dropAtSteal != null && hardRes.dropNow < hardRes.dropAtSteal;
      const normEarly = normRes.dropNow != null && normRes.dropAtSteal != null && normRes.dropNow < normRes.dropAtSteal;
      assert(
        hardRes.hardFlag === true && hardRes.diff === 'hard' && hardRes.sawTrap && hardRes.trapCell && hardRes.dropFx &&
          hardRes.trapCell.x === 7 && hardRes.trapCell.y === 7 &&
          hardRes.dropCell.x === 7 && hardRes.dropCell.y === 7 &&
          hardRes.dropCoverH1 && hardEarly && hardRes.dropPhys && hardRes.dropStep <= RULES.THIEF_FLEE_SPEED * 50 + 0.6 &&
          hardRes.thiefSafeAfter,
        'borboleta modo difícil (armadilha letal): com h1 num beco sem saída, marca item.trap na saída (7,7) — a explosão cobre h1 e a bomba bloqueia a única fuga —, voa em passo de fuga (≤ THIEF_FLEE_SPEED) e solta fisicamente (≤ THIEF_DROP_R, sem teleporte) antes do dropAt sorteado; depois escapa da própria bomba — ' +
          JSON.stringify({ dropCell: hardRes.dropCell, trapCell: hardRes.trapCell, dropEm: hardRes.dropAtSteal - hardRes.dropNow, step: hardRes.dropStep, cover: hardRes.dropCoverH1, phys: hardRes.dropPhys, safe: hardRes.thiefSafeAfter })
      );
      assert(
        normRes.hardFlag === false && normRes.diff === 'normal' && normRes.sawTrap && normRes.trapCell && normRes.dropFx &&
          normRes.trapCell.x === 7 && normRes.trapCell.y === 7 &&
          normRes.dropCell.x === 7 && normRes.dropCell.y === 7 &&
          normRes.dropCoverH1 && normEarly && normRes.dropPhys && normRes.dropStep <= RULES.THIEF_FLEE_SPEED * 50 + 0.6 &&
          normRes.thiefSafeAfter,
        'borboleta modo normal (mesma IA de armadilha letal do difícil): marca item.trap na saída (7,7) do beco, cuja explosão cobre h1 e bloqueia a fuga, solta fisicamente (≤ THIEF_DROP_R, sem teleporte) antes do dropAt sorteado e escapa da própria bomba — ' +
          JSON.stringify({ dropCell: normRes.dropCell, trapCell: normRes.trapCell, dropEm: normRes.dropAtSteal - normRes.dropNow, step: normRes.dropStep, cover: normRes.dropCoverH1, phys: normRes.dropPhys, safe: normRes.thiefSafeAfter })
      );
    }

    // D6b) IA de armadilha LETAL (nos dois modos): só pontua/ataca cedo a casa
    // que realmente mata (o jogador não tem fuga antes do pavio):
    //  · alvo lento/atordoado em campo aberto: 1 passo + reação + atordoamento
    //    > fuseLeft → armadilha letal numa casa vizinha que cobre h1;
    //  · alvo imune (Robô Supercharged ou Campo de Força ativo): a explosão
    //    não mata → não há armadilha (não devolve a bomba nos pés dele: o
    //    descarte vai para longe, sem cobrir ninguém);
    //  · vítima que não é o alvo (h2 atordoado, longe): a borboleta voa até a
    //    casa que mata h2 e solta cedo mesmo assim.
    {
      const probeBlast = (room, x, y, range) => {
        const set = new Set([x + ',' + y]);
        for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (let i = 1; i <= Math.max(1, range || 1); i++) {
            const bx = x + d[0] * i, by = y + d[1] * i;
            if (bx < 0 || by < 0 || bx >= S.COLS || by >= S.ROWS) break;
            const tile = room.map[by][bx];
            if (tile === S.T_WALL) break;
            set.add(bx + ',' + by);
            if (tile === S.T_BRICK) break;
          }
        }
        return set;
      };
      // runLethal(difficulty, mode):
      //  'stun'   → h1 em (7,6) atordoado (depois de plantar; qualquer casa
      //             vizinha que cobre h1 vira armadilha letal);
      //  'immune' → h1 (Robô Supercharged) num beco sem saída: imune a bomba
      //             comum, então não há armadilha; descarte longe, sem cobrir;
      //  'shield' → h1 com Campo de Força ativo num beco: idem;
      //  'other'  → alvo h1 Robô Supercharged em (4,6) e h2 atordoado em
      //             (10,6): a armadilha letal é na casa que mata h2.
      const runLethal = (difficulty, mode) => {
        rngQ.length = 0;
        const { room, h1, h2 } = mkRoom({ difficulty, plan: [{ at: 1000 }], idx: 2 });
        place(h2, 1, 1);
        const ev = room.events;
        const th = ev.thief;
        if (mode === 'immune' || mode === 'shield') {
          // beco sem saída em volta de h1 (7,6): única saída (7,7)
          room.map[6][6] = S.T_WALL; room.map[6][8] = S.T_WALL; room.map[5][7] = S.T_WALL;
          if (mode === 'immune') { h1.char = 'robo'; h1.superchargedUntil = NOW0 + 200000; }
          else { h1.shieldUntil = NOW0 + 200000; h1.shieldUsed = false; }
        } else if (mode === 'other') {
          place(h1, 4, 6);
          h1.char = 'robo'; h1.superchargedUntil = NOW0 + 200000;
          place(h2, 10, 6);
        }
        const res = {
          hardFlag: ev.hard, trapSeen: false, trapCell: null, dropCell: null, dropAtSteal: null, dropEm: null,
          dropPhys: false, coverH1: false, coverH2: false, sawDrop: false,
        };
        let bomb = null, stolen = false;
        for (let t = 0; t <= 60000; t += 50) {
          const now = NOW0 + t;
          if (t === 1000) rngQ.push(0); // alvo = h1
          const tx = mode === 'other' ? 4.5 * T : 7.5 * T;
          const ty = 6.5 * T;
          if (!bomb && th.phase === 'hunt' && th.targetId === 'h1' && Math.hypot(th.x - tx, th.y - ty) <= 150) {
            S.placeBomb(room, h1, now, 1);
            bomb = room.bombs[0];
            bomb.explodeAt = now + 2200;
            if (mode === 'stun') h1.stunUntil = now + 200000;
            if (mode === 'other') h2.stunUntil = now + 200000;
          }
          if (th.phase === 'carry' && th.bomb) {
            if (res.dropAtSteal == null) res.dropAtSteal = th.bomb.dropAt;
            if (th.bomb.trap && th.bomb.dropCell) {
              res.trapSeen = true;
              if (!res.trapCell) res.trapCell = { x: th.bomb.dropCell.x, y: th.bomb.dropCell.y };
            }
          }
          const preX = th.x, preY = th.y;
          S.updateArenaEvents(room, now);
          const curCell = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
          for (const f of room.fx) {
            if (f.k === 'thiefSteal') stolen = true;
            if (f.k === 'thiefDrop' && !res.dropCell) {
              res.dropCell = { x: f.x, y: f.y };
              res.dropEm = res.dropAtSteal != null ? res.dropAtSteal - now : null;
              const dc = { x: (f.x + 0.5) * T, y: (f.y + 0.5) * T };
              res.dropPhys = curCell === f.x + ',' + f.y && Math.hypot(th.x - dc.x, th.y - dc.y) <= RULES.THIEF_DROP_R + 1e-6 &&
                Math.hypot(th.x - preX, th.y - preY) <= RULES.THIEF_FLEE_SPEED * 50 + 0.6;
              const blast = probeBlast(room, f.x, f.y, bomb ? bomb.range : 1);
              res.coverH1 = blast.has(h1.cx + ',' + h1.cy);
              res.coverH2 = blast.has(h2.cx + ',' + h2.cy);
              res.sawDrop = true;
            }
          }
          if (res.dropCell) break;
          room.fx = [];
        }
        return { res, stolen, h1, h2 };
      };
      const normStun = runLethal('normal', 'stun');
      const hardStun = runLethal('hard', 'stun');
      const adj = (c, p) => !!c && Math.abs(c.x - p.cx) + Math.abs(c.y - p.cy) === 1;
      const stunOk = (r) => r.res.trapSeen && r.res.trapCell && r.res.dropCell && r.res.dropPhys &&
        adj(r.res.trapCell, r.h1) && r.res.dropCell.x === r.res.trapCell.x && r.res.dropCell.y === r.res.trapCell.y &&
        r.res.coverH1 && r.res.dropEm > 0;
      const normImm = runLethal('normal', 'immune');
      const hardImm = runLethal('hard', 'immune');
      const normShd = runLethal('normal', 'shield');
      const immOk = (r) => r.stolen && r.res.sawDrop && r.res.dropCell && !r.res.trapSeen &&
        !(r.res.dropCell.x === 7 && r.res.dropCell.y === 7) && !r.res.coverH1 && r.res.dropPhys &&
        r.res.dropEm <= 0;
      const normOther = runLethal('normal', 'other');
      const hardOther = runLethal('hard', 'other');
      const otherOk = (r) => r.res.trapSeen && r.res.trapCell && r.res.dropCell && r.res.dropPhys &&
        adj(r.res.trapCell, r.h2) && !r.res.coverH1 && r.res.coverH2 && r.res.dropEm > 0;
      assert(
        normStun.res.hardFlag === false && stunOk(normStun) &&
          hardStun.res.hardFlag === true && stunOk(hardStun) &&
          normImm.res.hardFlag === false && immOk(normImm) &&
          hardImm.res.hardFlag === true && immOk(hardImm) &&
          normShd.res.hardFlag === false && immOk(normShd) &&
          normOther.res.hardFlag === false && otherOk(normOther) &&
          hardOther.res.hardFlag === true && otherOk(hardOther),
        'IA de armadilha letal (normal e difícil): alvo atordoado em campo aberto é armadilha letal (casa vizinha que cobre h1, solta cedo fisicamente); alvo imune (Robô Supercharged ou Campo de Força ativo) em beco sem saída NÃO é armadilha — a bomba é descartada longe sem cobrir h1, nunca no beco (7,7); vítima que não é o alvo (h2 atordoado e distante) vira armadilha letal mesmo assim (casa vizinha de h2, cobre h2 e não h1) — ' +
          JSON.stringify({ normStun: normStun.res, hardStun: hardStun.res, normImm: normImm.res, hardImm: hardImm.res, normShd: normShd.res, normOther: normOther.res, hardOther: hardOther.res })
      );
    }

    // D7) Revalidação em voo da armadilha letal: o alvo começa num beco sem
    // saída (armadilha letal na saída (7,7)), mas sai para o campo aberto
    // antes de a borboleta chegar — a casa perde a validade (pontuação 0,
    // item.trap desmarcado) e ela não solta ali; volta a rondar e, sem
    // armadilha, descarta longe, sem cobrir o alvo e nunca no beco.
    {
      rngQ.length = 0;
      const { room, h1, h2 } = mkRoom({ difficulty: 'hard', plan: [{ at: 1000 }], idx: 2 });
      place(h2, 1, 1);
      room.map[6][6] = S.T_WALL; room.map[6][8] = S.T_WALL; room.map[5][7] = S.T_WALL;
      const ev = room.events;
      const th = ev.thief;
      let bomb = null, firstTrap = null, dropFx = null, dropCell = null, dropNow = null, dropAtSteal = null;
      const seenCells = new Set();
      let moved = false, cleared = false, dropPhys = false;
      for (let t = 0; t <= 60000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        if (th.phase === 'carry' && th.bomb) {
          if (dropAtSteal == null) dropAtSteal = th.bomb.dropAt;
          if (th.bomb.dropCell) seenCells.add(th.bomb.dropCell.x + ',' + th.bomb.dropCell.y);
          if (!firstTrap && th.bomb.trap && th.bomb.dropCell) {
            firstTrap = { x: th.bomb.dropCell.x, y: th.bomb.dropCell.y };
            place(h1, 12, 10); // jogador escapa do beco para o campo aberto
            moved = true;
          } else if (moved && !cleared && !th.bomb.trap &&
                     (!th.bomb.dropCell || th.bomb.dropCell.x !== firstTrap.x || th.bomb.dropCell.y !== firstTrap.y)) {
            cleared = true;
          }
        }
        const preX = th.x, preY = th.y;
        S.updateArenaEvents(room, now);
        for (const f of room.fx) {
          if (f.k === 'thiefDrop' && !dropFx) {
            dropFx = f; dropCell = { x: f.x, y: f.y }; dropNow = now;
            const dc = { x: (f.x + 0.5) * T, y: (f.y + 0.5) * T };
            const curCell = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
            dropPhys = curCell === f.x + ',' + f.y && Math.hypot(th.x - dc.x, th.y - dc.y) <= RULES.THIEF_DROP_R + 1e-6 &&
              Math.hypot(th.x - preX, th.y - preY) <= RULES.THIEF_FLEE_SPEED * 50 + 0.6;
          }
        }
        if (dropFx) break;
        room.fx = [];
      }
      const blast = dropCell ? (() => {
        const set = new Set([dropCell.x + ',' + dropCell.y]);
        for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (let i = 1; i <= Math.max(1, bomb ? bomb.range : 1); i++) {
            const bx = dropCell.x + d[0] * i, by = dropCell.y + d[1] * i;
            if (bx < 0 || by < 0 || bx >= S.COLS || by >= S.ROWS) break;
            const tile = room.map[by][bx];
            if (tile === S.T_WALL) break;
            set.add(bx + ',' + by);
            if (tile === S.T_BRICK) break;
          }
        }
        return set;
      })() : new Set();
      const coversPlayer = blast.has('12,10');
      const coversTrap = blast.has('7,7');
      assert(
        moved && cleared && firstTrap && firstTrap.x === 7 && firstTrap.y === 7 &&
          dropFx && dropCell && dropNow != null && dropAtSteal != null &&
          dropPhys && !(dropCell.x === firstTrap.x && dropCell.y === firstTrap.y) &&
          !coversPlayer && !coversTrap && dropNow > dropAtSteal,
        'borboleta modo difícil (revalidação em voo): quando o jogador sai do beco para o campo aberto, a armadilha letal perde a validade (item.trap desmarcado, sem soltar em (7,7)) e ela volta a rondar; sem armadilha, descarta fisicamente depois do dropAt, longe do alvo — nunca no beco nem cobrindo o jogador — ' +
          JSON.stringify({ firstTrap, dropCell, seen: [...seenCells], coversPlayer, coversTrap })
      );
    }

    // D10) Tática do jogador contra a borboleta (regressão): planta a bomba
    // na própria casa e sai andando. Em campo aberto, quem anda sempre tem
    // fuga antes do pavio (1 passo para fora da cruz), então NÃO existe
    // armadilha letal: a borboleta não larga cedo, NUNCA devolve a bomba na
    // casa do plantio (7,6) nem na casa atrás do jogador; espera o
    // carregamento + janela de armadilha e descarta fisicamente longe, sem
    // cobrir ninguém (pavio pausado até a soltura).
    {
      const blastAt = (room, x, y, range) => {
        const set = new Set([x + ',' + y]);
        for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (let i = 1; i <= Math.max(1, range || 1); i++) {
            const bx = x + d[0] * i, by = y + d[1] * i;
            if (bx < 0 || by < 0 || bx >= S.COLS || by >= S.ROWS) break;
            const tile = room.map[by][bx];
            if (tile === S.T_WALL) break;
            set.add(bx + ',' + by);
            if (tile === S.T_BRICK) break;
          }
        }
        return set;
      };
      const runExploit = (difficulty, path) => {
        rngQ.length = 0;
        const { room, h1, h2 } = mkRoom({ difficulty, plan: [{ at: 1000 }], idx: 2 });
        place(h2, 1, 1);
        const ev = room.events;
        const th = ev.thief;
        const res = {
          hardFlag: ev.hard, stealAt: null, stealCell: null, carryMs: null, fuse: null,
          dropAt: null, dropCell: null, sawTrap: false, earlyPick: null, dropCoversH1: null,
          dropIsStealCell: null, dropPhys: false, dropEm: null,
        };
        // h1 só começa a andar depois de plantar em (7,6) (ao ser marcado).
        let bomb = null, walkIdx = 0, nextMoveAt = Infinity;
        for (let t = 0; t <= 60000; t += 50) {
          const now = NOW0 + t;
          if (t === 1000) rngQ.push(0); // alvo = h1
          if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
            S.placeBomb(room, h1, now, 1);
            bomb = room.bombs[0];
            bomb.explodeAt = now + 2200;
            // o jogador planta e sai andando na hora (primeiro passo neste tick)
            if (path.length) {
              place(h1, path[0][0], path[0][1]);
              walkIdx = 1; nextMoveAt = now + 300;
            }
          }
          if (walkIdx < path.length && now >= nextMoveAt) {
            place(h1, path[walkIdx][0], path[walkIdx][1]);
            walkIdx++; nextMoveAt = now + 300;
          }
          if (th.phase === 'carry' && th.bomb) {
            if (th.bomb.trap) res.sawTrap = true;
            if (th.bomb.dropCell && res.earlyPick == null &&
                now < th.bomb.dropAt + RULES.THIEF_TRAP_WINDOW_MS - 60) {
              res.earlyPick = { x: th.bomb.dropCell.x, y: th.bomb.dropCell.y };
            }
          }
          const preX = th.x, preY = th.y;
          S.updateArenaEvents(room, now);
          for (const f of room.fx) {
            if (f.k === 'thiefSteal' && res.stealAt == null) {
              res.stealAt = t; res.stealCell = { x: f.x, y: f.y };
              res.carryMs = f.carryMs; res.fuse = f.fuseLeft;
            }
            if (f.k === 'thiefDrop' && res.dropAt == null) {
              res.dropAt = t; res.dropCell = { x: f.x, y: f.y };
              res.dropEm = t - (res.stealAt + res.carryMs);
              const dc = { x: (f.x + 0.5) * T, y: (f.y + 0.5) * T };
              const curCell = Math.floor(th.x / T) + ',' + Math.floor(th.y / T);
              res.dropPhys = curCell === f.x + ',' + f.y && Math.hypot(th.x - dc.x, th.y - dc.y) <= RULES.THIEF_DROP_R + 1e-6 &&
                Math.hypot(th.x - preX, th.y - preY) <= RULES.THIEF_FLEE_SPEED * 50 + 0.6;
              const blast = blastAt(room, f.x, f.y, bomb ? bomb.range : 1);
              res.dropCoversH1 = blast.has(h1.cx + ',' + h1.cy);
              res.dropIsStealCell = !!res.stealCell && f.x === res.stealCell.x && f.y === res.stealCell.y;
            }
          }
          if (res.dropCell) break;
          room.fx = [];
        }
        return res;
      };
      const longPath = [[8, 6], [9, 6], [10, 6]];
      const sidePath = [[7, 7], [7, 8], [7, 9]];
      const otherPath = [[6, 6], [5, 6], [4, 6]];
      const runs = [];
      for (const diff of ['normal', 'hard']) {
        for (const p of [[[8, 6]], longPath, sidePath, otherPath]) runs.push({ diff, r: runExploit(diff, p) });
      }
      const okAll = runs.every(({ diff, r }) => r.hardFlag === (diff === 'hard') && r.stealCell && r.stealCell.x === 7 && r.stealCell.y === 6 &&
        r.fuse > 0 && r.carryMs > 0 && r.dropCell && !r.sawTrap && r.earlyPick == null &&
        !r.dropIsStealCell && !r.dropCoversH1 && r.dropPhys && r.dropEm >= RULES.THIEF_TRAP_WINDOW_MS - 60 && r.dropEm <= RULES.THIEF_TRAP_WINDOW_MS + 6000);
      assert(
        okAll,
        'anti-exploit (tática do jogador: planta em (7,6) e sai andando — 1 passo e para, corre em linha reta, perpendicular ou para o lado oposto, nos dois modos): em campo aberto não há armadilha letal — nunca larga cedo (trap falso, nenhuma casa escolhida antes do prazo), NUNCA devolve a bomba na casa do plantio (7,6) nem atrás do jogador, e descarta fisicamente depois de dropAt + janela, longe, sem cobrir o jogador — ' +
          JSON.stringify(runs)
      );
    }

    // D8) Modo difícil: depois de cada travessura (largada) a borboleta sai de
    // vez para o poleiro e só volta para uma nova sessão — com novo sorteio de
    // alvo — depois de uma pausa aleatória (THIEF_HARD_GAP_MIN_MS..MAX_MS),
    // mesmo que o plano já tenha outros itens liberados.
    {
      rngQ.length = 0;
      const { room, h1, h2 } = mkRoom({
        difficulty: 'hard', idx: 2,
        plan: [{ at: 1000 }, { at: 2000 }, { at: 3000 }, { at: 4000 }],
      });
      place(h2, 1, 1);
      const ev = room.events;
      const th = ev.thief;
      const roost = RULES.thiefRoost(2);
      let bomb = null, dropAt = null, dropPhase = null, dropTarget = null, dropBotes = 0;
      let idleAfterDrop = false, nextSessionAt = null, nextTarget = null;
      let endDone = false, backHuntEarly = false, sessionsAtDrop = 0, coolAtDrop = 0;
      for (let t = 0; t <= 60000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0); // 1º alvo = h1 (vaga 0)
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        const preSession = th.sessions;
        S.updateArenaEvents(room, now);
        for (const f of room.fx) {
          if (f.k === 'thiefDrop' && dropAt == null) {
            dropAt = t; dropPhase = th.phase; dropTarget = th.targetId;
            dropBotes = th.botes; sessionsAtDrop = th.sessions; coolAtDrop = th.coolUntil;
          }
          if (f.k === 'thiefEnd' && f.reason === 'done' && dropAt != null) endDone = true;
        }
        if (dropAt != null) {
          if (t > dropAt && th.phase === 'idle' && th.targetId === null &&
              Math.hypot(th.x - roost.x, th.y - roost.y) < 14) idleAfterDrop = true;
          if (t > dropAt && t < dropAt + RULES.THIEF_HARD_GAP_MIN_MS && th.phase === 'hunt') backHuntEarly = true;
          if (nextSessionAt == null && th.sessions > preSession) {
            nextSessionAt = t; nextTarget = th.targetId;
          }
        }
        if (nextSessionAt != null) break;
        room.fx = [];
      }
      const gapMs = nextSessionAt != null && dropAt != null ? nextSessionAt - dropAt : -1;
      assert(
        dropAt != null && dropPhase === 'leave' && dropTarget === 'h1' && dropBotes === 1 && sessionsAtDrop === 1 &&
          coolAtDrop >= NOW0 + dropAt + RULES.THIEF_HARD_GAP_MIN_MS &&
          coolAtDrop <= NOW0 + dropAt + RULES.THIEF_HARD_GAP_MAX_MS &&
          endDone && idleAfterDrop && !backHuntEarly &&
          nextSessionAt != null && gapMs >= RULES.THIEF_HARD_GAP_MIN_MS &&
          th.sessions === 2 && nextTarget === 'h2',
        'borboleta modo difícil (pós-largada): ao soltar a bomba vai para leave (não volta a rondar o mesmo alvo), chega ao poleiro em idle com targetId null, fica fora pelo menos THIEF_HARD_GAP_MIN_MS (pausa aleatória 7–11,5 s; ' + gapMs + ' ms) mesmo com 3 itens do plano já liberados, e só então inicia a 2ª sessão com novo sorteio de alvo (h2 com rng 0,5) — ' +
          JSON.stringify({ dropAt, dropPhase, dropTarget, gapMs, cool: coolAtDrop - (NOW0 + dropAt), sessions: th.sessions, nextTarget })
      );
    }

    // D9) Modo normal (inalterado): com outro bote ainda no plano, ao largar a
    // bomba ela volta a perseguir o MESMO alvo na hora, sem pausa nem sorteio
    // extra (não usa o coolUntil).
    {
      rngQ.length = 0;
      const { room, h1, h2 } = mkRoom({
        difficulty: 'normal', idx: 2,
        plan: [{ at: 1000 }, { at: 2000 }],
      });
      place(h2, 1, 1);
      const ev = room.events;
      const th = ev.thief;
      let bomb = null, dropAt = null, dropPhase = null, dropTarget = null, dropBotes = 0;
      let endFxAtDrop = false;
      for (let t = 0; t <= 60000; t += 50) {
        const now = NOW0 + t;
        if (t === 1000) rngQ.push(0);
        if (!bomb && th.phase === 'hunt' && Math.hypot(th.x - 7.5 * T, th.y - 6.5 * T) <= 150) {
          S.placeBomb(room, h1, now, 1);
          bomb = room.bombs[0];
          bomb.explodeAt = now + 2200;
        }
        S.updateArenaEvents(room, now);
        for (const f of room.fx) {
          if (f.k === 'thiefDrop' && dropAt == null) {
            dropAt = t; dropPhase = th.phase; dropTarget = th.targetId; dropBotes = th.botes;
          }
          if (f.k === 'thiefEnd' && f.reason === 'done' && dropAt != null) endFxAtDrop = true;
        }
        if (dropAt != null) break;
        room.fx = [];
      }
      assert(
        dropAt != null && dropPhase === 'hunt' && dropTarget === 'h1' &&
          dropBotes === 1 && th.drops === 1 && th.sessions === 1 && !endFxAtDrop && th.coolUntil === 0,
        'borboleta modo normal (inalterado): com 2 botes no plano, ao largar a bomba volta a perseguir o mesmo alvo na hora (hunt, sem pausa/coolUntil e sem thiefEnd done) — ' +
          JSON.stringify({ dropAt, dropPhase, dropTarget, dropBotes, drops: th.drops, sessions: th.sessions })
      );
    }
  } finally {
    Math.random = origRandom;
    for (const code of work) S.rooms.delete(code);
  }
}

// [24] v1.9.1: Lançador — elegibilidade (bomba comum de qualquer dono, não
// NUKE/congelada/na mão/em voo/roubada), mira imóvel, alvo livre no raio circular de 3 casas
// em qualquer direção (casa inválida → mais próxima), voo/pouso, pavio mínimo de 1 s, cancelar sem CD, recarga
// de 7 s, CD de plantar apagado em 100% durante o voo e CD normal no pouso (bomba própria mantém o slot até explodir), crédito e
// contadores do dono original, stun/raio/morte/fim de rodada, IA dos bots e
// fluxo WebSocket real.
async function testV19Lancador() {
  console.log('\n[24] v1.9.1: Lançador — elegibilidade, mira, arremesso, voo, cancelamento, CD, CD da bomba, dono original, bots e protocolo');
  const S = require('../server.js');
  const T = S.TILE;
  const NOW0 = 1200000;
  const root = path.join(__dirname, '..');
  const openMap = () => Array.from({ length: S.ROWS }, (_, y) =>
    Array.from({ length: S.COLS }, (_, x) =>
      x === 0 || y === 0 || x === S.COLS - 1 || y === S.ROWS - 1 ? S.T_WALL : S.T_EMPTY));
  let seq = 0;
  const work = [];
  const mkRoom = (mapId, timeLimitSec) => {
    const room = S.createRoom('B19' + (++seq), {
      visibility: 'private', allowSpectators: false,
      mapId: mapId || 'arena-voltaica', timeLimitSec: timeLimitSec || 180,
    });
    work.push(room.code);
    return room;
  };
  const human = (room, id, char) => {
    const ws = {
      roomCode: room.code, pid: id, role: 'player', readyState: 1, sent: [],
      send(d) { this.sent.push(JSON.parse(d)); },
      close() {},
    };
    return S.addHuman(room, id, id, ws, char);
  };
  const resetRoomScene = (room, now0) => {
    room.map = openMap();
    room.bombs = []; room.flames = []; room.powerups = []; room.fx = []; room.devTrace = [];
    const ev = room.events;
    if (ev) {
      ev.plan = []; ev.idx = 0; ev.pending = []; ev.placed = 0;
      ev.nextShrinkAt = now0 + 1e9;
      ev.limitAt = now0 + 1e9;
      if (ev.thief) ev.thief.active = false;
      if (Array.isArray(ev.thieves)) for (const th of ev.thieves) th.active = false;
    }
  };
  const startRoom = (room, now0, chars) => {
    const ps = {};
    for (const [id, ch] of chars) ps[id] = human(room, id, ch);
    S.startMatch(room, now0);
    resetRoomScene(room, now0);
    return ps;
  };
  const place = (p, x, y) => {
    p.cx = x; p.cy = y; p.nx = x; p.ny = y; p.prog = 0;
    p.x = (x + 0.5) * T; p.y = (y + 0.5) * T;
    p.dir = 0; p.inputDir = 0; p.tapDir = 0; p.tapUntil = 0;
    p.moveSeq = 0; p.moveTokens = 1000; p.moveTokenAt = NOW0 - 10000; p.lastMoveAt = NOW0 - 10000;
    p.stepMs = 300;
  };
  const fxOf = (room, k) => room.fx.filter((f) => f.k === k);
  const snapAt = (room, now) => S.snapshot(room, now);
  const snapP = (room, id, now) => snapAt(room, now).players.find((p) => p.id === id);
  const resetBombs = (room, ps) => {
    room.bombs = [];
    for (const p of Object.values(ps)) {
      p.activeBombs = 0; p.activeDefault = 0; p.aimBombId = 0; p.plantLockUntil = 0;
      p.abilityReadyAt = 0; p.stunUntil = 0; p.shockUntil = 0; p.shockSlow = 0;
      p.extraBombs = 0; p.nuke = 0; p.range = 1; p.alive = true; p.inRound = true;
      p.dir = 0; p.inputDir = 0;
    }
  };
  const spawn = (room, p, now, kind, x, y) => {
    const ok = S.spawnBomb(room, p, now, kind, x, y, null);
    return ok ? room.bombs[room.bombs.length - 1] : null;
  };
  const origRandom = Math.random;
  try {
    // -----------------------------------------------------------------------
    // A) Constantes, assets, estáticos do cliente/servidor e ajuda.
    // -----------------------------------------------------------------------
    assert(
      S.CHARS.lancador && S.CHARS.lancador.id === 'lancador' && S.CHARS.lancador.ability === 'throw' &&
        S.CHARS.lancador.range === 3 && S.CHARS.lancador.minFuseMs === 1000 &&
        S.CHARS.lancador.flightSpeed === 0.25 && S.CHARS.lancador.cooldownMs === 7000 &&
        S.cleanChar('lancador') === 'lancador',
      'v1.9.1: CHARS.lancador (throw, range 3 circular, minFuseMs 1000, flightSpeed 0.25 px/ms, cooldownMs 7000) e cleanChar aceita lancador'
    );
    {
      const charSvg = fs.readFileSync(path.join(root, 'public', 'chars', 'lancador.svg'), 'utf8');
      assert(
        /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(charSvg) &&
          /aria-label="Lançador"/.test(charSvg) && !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(charSvg),
        'v1.9.1: asset public/chars/lancador.svg (128×128, viewBox, sem script/imagem externa)'
      );
      for (const lv of ['facil', 'medio', 'dificil']) {
        const icoSvg = fs.readFileSync(path.join(root, 'public', 'bots', 'icons', `lancador-${lv}.svg`), 'utf8');
        const arenaSvg = fs.readFileSync(path.join(root, 'public', 'bots', 'arena', `lancador-${lv}.svg`), 'utf8');
        assert(
          /<svg[^>]*width="64"[^>]*height="64"[^>]*viewBox="0 0 64 64"/.test(icoSvg) &&
            /aria-label="Ícone do Lançador — bot (Fácil|Médio|Difícil)"/.test(icoSvg) &&
            !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(icoSvg) &&
            /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(arenaSvg) &&
            /aria-label="Bot (Fácil|Médio|Difícil) · Lançador \(arena\)"/.test(arenaSvg) &&
            !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(arenaSvg) &&
            !/<circle[^>]*\br="60"/.test(arenaSvg),
          `v2: assets do Lançador ${lv} (ícone 64×64, arena 128×128 sem fundo circular; sem arte raiz legada)`
        );
      }
      const gameJs = fs.readFileSync(path.join(root, 'public', 'game.js'), 'utf8');
      const htmlText = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
      const cssText = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
      const arenaSrc = readArenaSource();
      const serverSrc = readServerSource();
      const botlabSrc = fs.readFileSync(path.join(root, 'scripts', 'botlab.js'), 'utf8');
      const updLog = fs.readFileSync(path.join(root, 'public', 'update-log.js'), 'utf8');
      {
        const bombSvg = fs.readFileSync(path.join(root, 'public', 'bombs', 'lancador-bomba.svg'), 'utf8');
        const blastSvg = fs.readFileSync(path.join(root, 'public', 'assets', 'fx', 'lancador-blast-sheet.svg'), 'utf8');
        assert(
          /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(bombSvg) &&
            /<svg[\s\S]*<\/svg>/.test(bombSvg) &&
            !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(bombSvg),
          'v2: asset public/bombs/lancador-bomba.svg (bomba 128×128, viewBox, sem script/imagem externa)'
        );
        assert(
          /<svg[^>]*width="1024"[^>]*height="128"[^>]*viewBox="0 0 1024 128"/.test(blastSvg) &&
            /<svg[\s\S]*<\/svg>/.test(blastSvg) &&
            !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(blastSvg),
          'v1.9.1: asset public/assets/fx/lancador-blast-sheet.svg (spritesheet 1024×128, 8 quadros 128×128, sem script/imagem externa)'
        );
        assert(
          /lancador: \{ art: 'bombs\/lancador-bomba\.svg', blastSheet: 'assets\/fx\/lancador-blast-sheet\.svg', frames: 8, frameSize: 128,/.test(gameJs) &&
            /const CHAR_BOMB_FX = \{/.test(gameJs) &&
            /function preloadCharFx\(\)/.test(gameJs) && /preloadCharFx\(\);/.test(gameJs) &&
            /function charFxReady\(ch, slot\)/.test(gameJs),
          'v2 cliente: carrega bomba e spritesheet de explosão do Lançador (CHAR_BOMB_FX gerado do manifesto + preloadCharFx genérico)'
        );
        assert(
          /function drawCharBombArt\(cx, cy, r, ch, flashing\) \{[\s\S]{0,420}?charFxReady\(id, 'bomb'\)/.test(gameJs) &&
            /const bombFx = charBombFx\(ch\);[\s\S]{0,80}?if \(!bombFx \|\| !charFxReady\(ch, 'blast'\)\) continue;/.test(gameJs) &&
            /fi \* bombFx\.frameSize, 0, bombFx\.frameSize, bombFx\.frameSize/.test(gameJs) &&
            /const BOOM_FX_PROFILE = \{[\s\S]{0,200}?default: \{\s*ring: '255, 196, 92'/.test(gameJs) &&
            /lancador: \{\s*ring: '255, 214, 72'[\s\S]{0,260}?colors: \['#ffe27a', '#ffb23f', '#9ccc65', '#4f7a34'\]/.test(gameJs) &&
            !/FLAME_PALETTES|CUSTOM_BOMB_FALLBACK/.test(gameJs),
          'v2 cliente: drawCharBombArt desenha a bomba própria de todos os personagens, drawFlames usa o spritesheet próprio (sem paletas/fallbacks procedurais) e BOOM_FX_PROFILE mantém o perfil de explosão do Lançador'
        );
        assert(
          /function charFxRasterize\(img\)/.test(gameJs) &&
            /cv\.width = w;\s*cv\.height = h;[\s\S]{0,220}?c\.drawImage\(img, 0, 0, w, h\);/.test(gameJs) &&
            /img\.onload = \(\) => \{\s*const cv = charFxRasterize\(img\);\s*if \(cv\) charFxArt\.set\(key, cv\);/.test(gameJs) &&
            /if \(img && img\.tagName === 'CANVAS'\) return true;/.test(gameJs),
          'v2 cliente: bombas e explosões próprias são pré-rasterizadas uma vez em canvas offscreen (sem re-rasterizar o SVG a cada quadro)'
        );
      }
      assert(
        /const BOT_CHAR_IDS = \['robo', 'neve', 'maga', 'lancador'\]/.test(gameJs) &&
          /const CHAR_ORDER = \['robo', 'neve', 'maga', 'lancador'\]/.test(gameJs),
        'v1.9.1 cliente: BOT_CHAR_IDS e CHAR_ORDER incluem lancador (4 personagens no lobby)'
      );
      for (const lv of ['easy', 'medium', 'hard']) {
        const lvName = lv === 'easy' ? 'facil' : lv === 'medium' ? 'medio' : 'dificil';
        assert(
          new RegExp(`lancador: 'bots/arena/lancador-${lvName}\\.svg'`).test(gameJs) &&
            new RegExp(`lancador: 'bots/icons/lancador-${lvName}\\.svg'`).test(gameJs),
          `v1.9.1 cliente: BOT_LEVELS.${lv} tem arts/icons do lancador`
        );
      }
      {
        const faceRe = /<!-- sobrancelhas determinadas e sorriso confiante[\s\S]*?(?=  <!-- boné verde com aba laranja)/;
        const baseSvg = fs.readFileSync(path.join(root, 'public', 'bots', 'arena', 'lancador-medio.svg'), 'utf8').replace(/\r\n/g, '\n');
        const baseBody = baseSvg.replace(faceRe, '').replace(/aria-label="[^"]*"/, '');
        const dirs = [
          ['cima', 'translate(0 -3.6)'],
          ['esquerda', 'translate(-5 0)'],
          ['direita', 'translate(5 0)'],
        ];
        for (const [slug, tr] of dirs) {
          const file = path.join(root, 'public', 'chars', `lancador-${slug}.svg`);
          const svg = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
          const clean = svg.replace(faceRe, '').replace(/aria-label="[^"]*"/, '');
          assert(
            svg &&
              /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(svg) &&
              svg.includes(`aria-label="Lançador (${slug})"`) &&
              svg.includes(`<g transform="${tr}">`) &&
              clean === baseBody &&
              !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(svg),
            `v1.9.1: variante direcional ${slug} do Lançador é a mesma arte base (corpo/boné iguais) com o rosto deslocado em ${tr}`
          );
        }
        const baixoPath = path.join(root, 'public', 'chars', 'lancador-baixo.svg');
        const baixoSvg = fs.existsSync(baixoPath) ? fs.readFileSync(baixoPath, 'utf8').replace(/\r\n/g, '\n') : '';
        assert(
          baixoSvg &&
            /<svg[^>]*width="128"[^>]*height="128"[^>]*viewBox="0 0 128 128"/.test(baixoSvg) &&
            baixoSvg.includes('aria-label="Lançador (baixo)"') &&
            baixoSvg.replace(/aria-label="[^"]*"/, '') === baseSvg.replace(/aria-label="[^"]*"/, '') &&
            !/<script|<image|href="http:\/\/|href="https:\/\/|xlink:href/.test(baixoSvg),
          'v2: variante direcional baixo do Lançador é a arte de frente própria (mesma arte base da arena, preservando o visual) em chars/lancador-baixo.svg'
        );
        assert(
          /const CHAR_DIR_ARTS = \{[\s\S]*?robo: \{ 1: 'chars\/robo-cima\.svg', 2: 'chars\/robo-baixo\.svg', 3: 'chars\/robo-esquerda\.svg', 4: 'chars\/robo-direita\.svg' \},[\s\S]*?neve: \{ 1: 'chars\/neve-cima\.svg', 2: 'chars\/neve-baixo\.svg', 3: 'chars\/neve-esquerda\.svg', 4: 'chars\/neve-direita\.svg' \},[\s\S]*?maga: \{ 1: 'chars\/maga-cima\.svg', 2: 'chars\/maga-baixo\.svg', 3: 'chars\/maga-esquerda\.svg', 4: 'chars\/maga-direita\.svg' \},[\s\S]*?lancador: \{ 1: 'chars\/lancador-cima\.svg', 2: 'chars\/lancador-baixo\.svg', 3: 'chars\/lancador-esquerda\.svg', 4: 'chars\/lancador-direita\.svg' \},/.test(gameJs) &&
            /function charCanvasArtImage\(ch, facing\) \{[\s\S]{0,260}?const url = dirs && \(dirs\[facing\] \|\| dirs\[2\]\);/.test(gameJs) &&
            /function preloadCharArt\(\) \{[\s\S]{0,260}?for \(const dir of \[1, 2, 3, 4\]\) charCanvasArtImage\(ch, dir\);/.test(gameJs) &&
            /let art = p\.bot \? botArtImage\(p\.botLevel, pchar\) : null;\s*if \(!art \|\| !art\.complete \|\| !art\.naturalWidth\) art = charCanvasArtImage\(pchar, facing\);/.test(gameJs),
          'v2 cliente: CHAR_DIR_ARTS tem as 4 direções próprias de TODOS os personagens (inclusive Lançador com lancador-baixo.svg) e o cliente escolhe o sprite pela direção, pré-carregando as 4'
        );
      }
      assert(
        /const AIM_MOUSE_IDLE_MS = 300;/.test(gameJs) && /function computeAimTarget\(/.test(gameJs) &&
          /function drawAimPreview\(/.test(gameJs) && /function drawHeldBomb\(/.test(gameJs) &&
          /function setupAimStick\(/.test(gameJs) && /function handleThrowDenied\(/.test(gameJs) &&
          /if \(isLocalAiming\(\)\) \{\s*confirmThrowAim\(\);\s*return;\s*\}/.test(gameJs) &&
          /canvas\.addEventListener\('pointerdown', \(e\) => \{[\s\S]*?confirmThrowAim\(\)/.test(gameJs) &&
          /Aim\.mouseX = lx;[\s\S]*?Aim\.mouseY = ly;/.test(gameJs) &&
          /wantX = Math\.floor\(Aim\.mouseX \/ TILE\);/.test(gameJs) &&
          /if \(me && me\.aimBombId\) \{/.test(gameJs) &&
          /function localCellForAim\(me\) \{[\s\S]{0,260}me\.cx/.test(gameJs) &&
          /Aim\.keyAimArmed/.test(gameJs) &&
          /function preloadCharArt\(/.test(gameJs) && /function preloadBotArt\(/.test(gameJs) &&
          /function resolveClientThrowTarget\(snap, px, py, wantX, wantY, range\) \{[\s\S]*?if \(tile !== 0\) return false;/.test(gameJs) &&
          /const wantX = Math\.round\(px \+ t\.dirX \* \(t\.distCells \|\| 1\)\);/.test(gameJs) &&
          /function resolveThrowTarget\(room, p, wantX, wantY\) \{[\s\S]*?room\.map\[y\]\[x\] === T_EMPTY && !bombAt\(room, x, y\)/.test(serverSrc) &&
          /f\.k === 'throwLand'/.test(gameJs) && /f\.k === 'throw'\)/.test(gameJs) && /f\.k === 'throwCancel'/.test(gameJs),
        'v1.9.1 cliente: mira mouse/teclado (0,3 s), clique esquerdo e Espaço confirmam, cursor cru (fora da arena usa máxima distância), mira livre dentro do raio circular de 3 casas no cliente/servidor e joystick mobile, prévia, bomba na mão, movimento local bloqueado só na mira, sons/fx e preload'
      );
      assert(
        /const DEFAULT_THROW_RANGE = 3;/.test(gameJs) &&
          /const range = aimRangeOf\(me\);/.test(gameJs) &&
          /const inRange = \(tx - px\) \* \(tx - px\) \+ \(ty - py\) \* \(ty - py\) <= r \* r;/.test(gameJs) &&
          /if \(ddx \* ddx \+ ddy \* ddy > r \* r\) continue;/.test(gameJs) &&
          /const dirX = raw > 0\.001 \? dx \/ raw : 0;/.test(gameJs) &&
          /const inRange = \(tx - px\) \* \(tx - px\) \+ \(ty - py\) \* \(ty - py\) <= range \* range;/.test(serverSrc) &&
          /const range = throwConfigFor\(p\.char\)\.range;/.test(serverSrc) && /lancador: \{[\s\S]{0,120}?range: 3,/.test(serverSrc) &&
          /const CD_UI_MIN_MS = 1000 \/ 20;/.test(gameJs) &&
          /if \(cdUiAt <= 0 \|\| now \+ FRAME_TOL_MS >= cdUiAt\) \{[\s\S]{0,260}?updateBombUi\(now\);\s*updateAbilityUi\(now\);/.test(gameJs) &&
          /if \(room\.map\) \{[\s\S]{0,340}?if \(row\[x\] === T_EMPTY\) free\.push\(\[x, y\]\);/.test(arenaSrc) &&
          !/ev\.hard && room\.map/.test(arenaSrc),
        'v1.9.1: Lançador com raio circular de 3 casas (dx²+dy² <= 9) no cliente e no servidor, joystick com vetor unitário, Raio só em T_EMPTY nos dois modos e UI de CD (bomba + habilidade) chamada pelo loop a 20 fps fixos (CD_UI_MIN_MS = 1000 / 20)'
      );
      assert(
        /function localBombStatus\(snap, me, now\) \{[\s\S]*?const lockLeft = Math\.max\(0, \(Number\(me\.plantLockLeft\) \|\| 0\) - lockElapsed\);[\s\S]*?const locked = lockLeft > 0;[\s\S]*?const defaultReady = !locked && activeDefault < 1 \? 1 : 0;[\s\S]*?if \(locked\) \{\s*thrownLock = true;\s*remaining = lockLeft;\s*remainingFuseMs = FUSE_MS;\s*\}[\s\S]*?return \{ ready, cooling: ready === 0, remaining, remainingFuseMs, thrownLock/.test(gameJs) &&
          /p = st\.remaining == null \? 0 : Math\.max\(0, Math\.min\(1, st\.remaining \/ fuseMs\)\);/.test(gameJs) &&
          /CD de plantar travado pelo arremesso do Lançador/.test(gameJs) &&
          /começa a andar do 100% ao 0% no pavio normal/.test(gameJs) &&
          /plantLockUntil = now \+ dur \+ FUSE_MS;/.test(serverSrc) &&
          /plantLockLeft: p\.plantLockUntil \? Math\.max\(0, p\.plantLockUntil - now\) : 0/.test(serverSrc) &&
          /if \(now < \(p\.plantLockUntil \|\| 0\)\) return false;/.test(serverSrc) &&
          /b\.el\.style\.setProperty\('--p', pQ\.toFixed\(3\)\)/.test(gameJs),
        'v1.9.1 cliente/servidor: CD de plantar travado em 100% (--p = 1) durante o voo e começa a andar do 100% ao 0% quando a bomba cai (plantLockUntil = pouso + FUSE_MS), bloqueando plantar (comum, extra e NUKE) até zerar'
      );
      assert(
        /params: \{ cooldownMs: 7000, range: 3, minFuseMs: 1000, flightSpeed: 0\.25 \}/.test(serverSrc) &&
          /flightSpeed: \{ name: 'ARENA_LANCADOR_FLIGHT_SPEED', min: 0 \}/.test(serverSrc) &&
          /lancadorFlightSpeed: CHARS\.lancador\.flightSpeed/.test(serverSrc) &&
          /const flightDist = Math\.hypot\(toX - fromX, toY - fromY\);[\s\S]{0,180}?const dur = speed > 0 \? flightDist \/ speed : 0;/.test(serverSrc) &&
          /const dur = Math\.max\(1, Number\(fly\.dur\) \|\| 300\);/.test(gameJs) &&
          /const lift = 22 \+ Math\.min\(52, Math\.hypot\(tx - sx, ty - sy\) \* 0\.28\);/.test(gameJs),
        'v1.9.1 voo dinâmico: velocidade fixa (ARENA_LANCADOR_FLIGHT_SPEED = 0,25 px/ms) e duração = distância / velocidade no servidor; cliente interpola pelo dur recebido e o arco acompanha a distância'
      );
      assert(
        /\.aim-stick \{ display: none; \}/.test(cssText) &&
          /\.touch-ability-wrap\.aiming \.aim-stick \{/.test(cssText) &&
          /\.touch-ability-wrap\.aiming \.touch-ability,/.test(cssText) &&
          !/\.aim-locked/.test(cssText) && !/\.plant-locked/.test(cssText) && /\.ability-btn\.aiming-btn/.test(cssText),
        'v1.9.1 CSS: joystick de mira só aparece em .aiming (some ao sair da mira), estilos de mira (sem botão de bomba travado)'
      );
      assert(
        /id="aimStick"/.test(htmlText) && /id="bombHint"/.test(htmlText) && /id="touchAbilityWrap"/.test(htmlText) &&
          /id="versionTag"[^>]*>v1\.9\.1<\/span>/.test(htmlText) &&
          /style\.css\?v=91/.test(htmlText) && /Lançador/.test(htmlText) &&
          /const ownsCd = b\.mine && b\.kind !== 'extra';/.test(gameJs) && !/aimLocked/.test(gameJs),
        'v1.9.1 HTML: markup do joystick/mira, hint, fallback v1.9.1, assets com cache-busting e ajuda cita o Lançador'
      );
      assert(
        /BOMBARENA_UPDATE_LOG/.test(updLog) && /V1\.9\.1/.test(updLog) && /Lançador/.test(updLog) &&
          /V1\.9\.1/.test(fs.readFileSync(path.join(root, 'docs', 'update-log.md'), 'utf8')) &&
          /V1\.9\.1/.test(fs.readFileSync(path.join(root, 'docs', 'update-log-jogador.md'), 'utf8')),
        'v1.9.1 docs: update logs técnico, do jogador e public/update-log.js têm V1.9.1'
      );
      assert(
        /if \(bomb\.heldBy \|\| bomb\.flying\) return false;/.test(arenaSrc) &&
          /!b\.heldBy && !b\.flying/.test(arenaSrc) &&
          /function botBombEligibleToFreeze\(b, now\) \{[\s\S]*?!b\.heldBy && !b\.flying/.test(serverSrc) &&
          /function botSimBombs\(room, mods, now, p\) \{[\s\S]*?for \(const b of room\.bombs\) \{/.test(serverSrc),
        'v1.9.1: borboleta e Neve ignoram bomba na mão/em voo; botSimBombs considera todas as bombas não explodindo'
      );
      assert(
        /isCharacterId\(c\)/.test(botlabSrc) && /lancador/.test(botlabSrc) && /shared.*characters\.js/.test(botlabSrc),
        'v1.9.1 botlab: charList aceita qualquer personagem do manifesto (inclui lancador) e a ajuda cita shared/characters.js'
      );
    }

    // -----------------------------------------------------------------------
    // B) Elegibilidade e seleção da bomba.
    // -----------------------------------------------------------------------
    {
      const r1 = mkRoom();
      const p1 = startRoom(r1, NOW0, [['hL', 'lancador'], ['hO', 'robo'], ['hV', 'robo']]);
      const L = p1.hL, O = p1.hO;
      place(L, 5, 5); place(O, 10, 5); place(p1.hV, 12, 5);
      const b = spawn(r1, O, NOW0, 'default', 6, 5, null);
      assert(S.isThrowableBomb(r1, L, b, NOW0) && S.nearestThrowableBomb(r1, L, NOW0) === b, 'bomba comum na casa vizinha é elegível');
      const bd = spawn(r1, O, NOW0, 'default', 6, 6, null);
      assert(!S.isThrowableBomb(r1, L, bd, NOW0), 'bomba na diagonal (Manhattan 2) não é elegível');
      r1.bombs = r1.bombs.filter((x) => x !== bd);
      const bn = spawn(r1, O, NOW0, 'nuke', 4, 5, null);
      assert(!S.isThrowableBomb(r1, L, bn, NOW0) && S.nearestThrowableBomb(r1, L, NOW0) === b, 'NUKE é imune ao Lançador');
      r1.bombs = r1.bombs.filter((x) => x !== bn);
      b.frozenUntil = NOW0 + 500;
      assert(!S.isThrowableBomb(r1, L, b, NOW0) && S.isThrowableBomb(r1, L, b, NOW0 + 500), 'bomba congelada (frozenUntil > now) não é elegível até descongelar');
      b.frozenUntil = 0;
      b.heldBy = 'hO';
      assert(!S.isThrowableBomb(r1, L, b, NOW0), 'bomba na mão de outro não é elegível');
      b.heldBy = 0;
      b.flying = { fromX: 0, fromY: 0, toX: 1, toY: 1, startAt: NOW0, landAt: NOW0 + 300, dur: 300 };
      assert(!S.isThrowableBomb(r1, L, b, NOW0), 'bomba em voo não é elegível');
      b.flying = null;
      b.exploding = true;
      assert(!S.isThrowableBomb(r1, L, b, NOW0), 'bomba explodindo não é elegível');
      b.exploding = false;

      resetBombs(r1, p1);
      const bOther = spawn(r1, O, NOW0, 'default', 4, 5, null);
      const bOwn = spawn(r1, L, NOW0, 'default', 6, 5, null);
      assert(S.nearestThrowableBomb(r1, L, NOW0) === bOwn && bOwn.id > bOther.id, 'empate de distância: bomba própria vence a de outro dono');
      resetBombs(r1, p1);
      const bLow = spawn(r1, L, NOW0, 'default', 4, 5, null);
      const bHigh = spawn(r1, L, NOW0, 'default', 6, 5, null);
      assert(bLow.id < bHigh.id && S.nearestThrowableBomb(r1, L, NOW0) === bLow, 'empate entre bombas próprias: menor id vence');
      resetBombs(r1, p1);
      const bLeft = spawn(r1, O, NOW0, 'default', 4, 5, null);
      const bRight = spawn(r1, L, NOW0, 'default', 6, 5, null);
      L.x = 5 * T + 8; // ainda na casa (5,5), mais perto da bomba da esquerda em px
      assert(Math.floor(L.x / T) === 5 && S.nearestThrowableBomb(r1, L, NOW0) === bLeft, 'mais próxima do centro do jogador em px vence mesmo não sendo própria');
      L.x = (5 + 0.5) * T;

      resetBombs(r1, p1);
      const bNuke2 = spawn(r1, O, NOW0, 'nuke', 4, 5, null);
      const bCommon2 = spawn(r1, O, NOW0, 'default', 6, 5, null);
      const resNuke = S.useAbility(r1, L, { bombId: bNuke2.id }, NOW0);
      assert(!resNuke.ok && resNuke.code === 'NO_BOMB' && L.aimBombId === 0 && bCommon2.heldBy !== 'hL', 'bombId explícito é estrito: pedir NUKE devolve NO_BOMB e não troca pela comum');
      const resBad = S.useAbility(r1, L, { bombId: 999999 }, NOW0);
      assert(!resBad.ok && resBad.code === 'NO_BOMB', 'bombId inexistente devolve NO_BOMB');
      const resOk = S.useAbility(r1, L, { bombId: bCommon2.id }, NOW0);
      assert(resOk.ok && L.aimBombId === bCommon2.id && bCommon2.heldBy === 'hL' && bCommon2.ownerId === 'hO', 'bombId explícito pega exatamente a bomba pedida');
      S.useAbility(r1, L, {}, NOW0 + 10);
      resetBombs(r1, p1);
    }

    // -----------------------------------------------------------------------
    // C) Pegar (E), imobilidade, bloqueio de plantio na mira, cancelar (E) sem
    // CD com pavio preservado e movimento retomando na hora.
    // -----------------------------------------------------------------------
    {
      const r2 = mkRoom();
      const p2 = startRoom(r2, NOW0, [['hL', 'lancador'], ['hO', 'robo']]);
      const L = p2.hL, O = p2.hO;
      place(L, 5, 5); place(O, 10, 5);
      const noB = S.useAbility(r2, L, {}, NOW0);
      assert(!noB.ok && noB.code === 'NO_BOMB', 'sem bomba elegível: NO_BOMB');
      O.range = 2;
      const b = spawn(r2, O, NOW0, 'default', 6, 5, null);
      b.explodeAt = NOW0 + 1500;
      L.abilityReadyAt = NOW0 + 5000;
      const cdRes = S.useAbility(r2, L, {}, NOW0);
      assert(!cdRes.ok && cdRes.code === 'COOLDOWN', 'em recarga: COOLDOWN');
      L.abilityReadyAt = 0;
      L.stunUntil = NOW0 + 1000;
      const stRes = S.useAbility(r2, L, {}, NOW0);
      assert(!stRes.ok && stRes.code === 'STUNNED', 'atordoado: STUNNED');
      L.stunUntil = 0;

      L.ws.sent.length = 0;
      S.handleMessage(L.ws, { t: 'ability' }, NOW0);
      assert(
        L.aimBombId === b.id && b.heldBy === 'hL' && b.x === 5 && b.y === 5 &&
          b.ex === 5.5 * T && b.ey === 5.5 * T && b.explodeAt === NOW0 + 1500 && b.ownerId === 'hO',
        'E/botão com bomba elegível entra em mira: bomba sai do chão e vai para a mão, pavio não reinicia'
      );
      assert(!S.canPlantBomb(L) && S.placeBomb(r2, L, NOW0, 1) === false, 'durante a mira não pode plantar bomba comum');
      L.nuke = 1;
      assert(S.placeNuke(r2, L, NOW0, { x: 5, y: 4 }, 1) === false, 'durante a mira não pode plantar NUKE');
      L.nuke = 0;
      const stGrab = L.ws.sent.filter((m) => m.t === 'state').pop();
      const fg = ((stGrab && stGrab.fx) || []).filter((f) => f.k === 'throwGrab');
      assert(
        fg.length === 1 && fg[0].id === 'hL' && fg[0].bomb === b.id && fg[0].x === 5 && fg[0].y === 5 &&
          fg[0].owner === 'hO' && fg[0].char === 'lancador',
        'fx throwGrab (portador, bomba, casa, dono original)'
      );
      const snap0 = snapAt(r2, NOW0);
      const sp0 = snap0.players.find((q) => q.id === 'hL');
      const sb0 = snap0.bombs.find((q) => q.id === b.id);
      assert(sp0.aimBombId === b.id && sp0.activeDefault === 0 && sb0 && sb0.held === 'hL' && !sb0.flying && sb0.thrower === 0, 'snapshot expõe aimBombId (CD da bomba só no arremesso) e bomba held');
      const stMsg = L.ws.sent.filter((m) => m.t === 'state').pop();
      assert(stMsg && stMsg.players.find((q) => q.id === 'hL').aimBombId === b.id && stMsg.bombs.find((q) => q.id === b.id).held === 'hL', 'estado enviado ao cliente após pegar a bomba');
      const x0 = L.x, y0 = L.y;
      S.handleMessage(L.ws, { t: 'move', seq: 1, x: x0 + 20, y: y0, dir: 4 }, NOW0 + 50);
      assert(L.x === x0 && L.y === y0 && snapP(r2, 'hL', NOW0 + 50).x === sp0.x, 'durante a mira o servidor ignora movimento (imóvel)');
      const tCancel = NOW0 + 200;
      S.handleMessage(L.ws, { t: 'ability' }, tCancel);
      assert(
        L.aimBombId === 0 && b.heldBy === 0 && b.x === 5 && b.y === 5 && b.ex === 5.5 * T && b.ey === 5.5 * T &&
          b.explodeAt === NOW0 + 1500 && L.abilityReadyAt === 0,
        'E de novo cancela: solta a bomba na casa atual com o pavio restante (sem reset) e sem CD'
      );
      assert(L.activeDefault === 0 && S.canPlantBomb(L, tCancel), 'cancelar não gasta o CD da bomba');
      const stCancelMsg = L.ws.sent.filter((m) => m.t === 'state').pop();
      const fc = ((stCancelMsg && stCancelMsg.fx) || []).filter((f) => f.k === 'throwCancel');
      assert(fc.length === 1 && fc[0].x === 5 && fc[0].y === 5 && fc[0].bomb === b.id && fc[0].id === 'hL' && fc[0].owner === 'hO', 'fx throwCancel');
      assert(snapP(r2, 'hL', tCancel).aimBombId === 0 && snapAt(r2, tCancel).bombs.find((q) => q.id === b.id).held === 0, 'snapshot volta a aimBombId 0/held 0 após cancelar');
      S.handleMessage(L.ws, { t: 'move', seq: 2, x: x0 + 6, y: y0, dir: 4 }, tCancel + 10);
      assert(L.x === x0 + 6 && L.y === y0, 'movimento é aceito imediatamente após cancelar (sem precisar soltar/reapertar)');
      const reGrab = S.useAbility(r2, L, { bombId: b.id }, tCancel + 20);
      assert(reGrab.ok && L.aimBombId === b.id, 'cancelar não gera recarga: dá para pegar a bomba de novo na hora');
      S.useAbility(r2, L, {}, tCancel + 30);
      assert(L.aimBombId === 0 && b.heldBy === 0, 'segundo toque em E cancela de novo');
    }

    // -----------------------------------------------------------------------
    // D) Confirmar arremesso: alvo, voo, pouso, pavio mínimo de 1 s, CD de
    // 7 s, CD de plantar ocupado no voo (bomba de outro dono devolve ao pousar;
    // bomba própria mantém o slot e segue no CD normal até explodir), contadores do dono original.
    // -----------------------------------------------------------------------
    {
      const r3 = mkRoom();
      const p3 = startRoom(r3, NOW0, [['hL', 'lancador'], ['hO', 'robo'], ['hL2', 'lancador']]);
      const L = p3.hL, O = p3.hO, L2 = p3.hL2;
      place(L, 5, 5); place(O, 10, 5); place(L2, 8, 5);
      O.range = 2;
      const b = spawn(r3, O, NOW0, 'default', 6, 5, null);
      b.explodeAt = NOW0 + 600;
      assert(S.useAbility(r3, L, {}, NOW0).ok && L.aimBombId === b.id, 'pega bomba para arremessar');
      const tC = NOW0 + 100;
      L.ws.sent.length = 0;
      S.handleMessage(L.ws, { t: 'throw', x: 8, y: 5, req: 7 }, tC);
      assert(
        L.aimBombId === 0 && b.heldBy === 0 && b.x === 8 && b.y === 5 && b.ex === 8.5 * T && b.ey === 5.5 * T,
        'throw confirma e move a bomba para a casa alvo (8,5)'
      );
      assert(b.explodeAt === tC + 1000, 'pavio restante < 1 s é elevado para 1 s no arremesso');
      assert(L.abilityReadyAt === tC + 7000 && b.thrownBy === 'hL' && L.activeDefault === 0 && L.activeBombs === 0, 'arremesso inicia CD de 7 s e bomba de outro dono não ocupa o slot do dono');
      assert(L.plantLockUntil === tC + 576 + 2200, 'CD de plantar travado até o pouso + pavio normal (576 + 2200 ms)');
      assert(
        !!b.flying && b.flying.toX === 8 && b.flying.toY === 5 && b.flying.fromX === 5.5 * T && b.flying.fromY === 5.5 * T &&
          b.flying.startAt === tC && b.flying.landAt === tC + 576 && b.flying.dur === 576,
        'voo em arco: origem no centro da casa do jogador, alvo (8,5) a 3 casas, 576 ms (144 px / 0,25 px/ms)'
      );
      const stThrow = L.ws.sent.filter((m) => m.t === 'state').pop();
      const ft = ((stThrow && stThrow.fx) || []).filter((f) => f.k === 'throw');
      assert(
        ft.length === 1 && ft[0].id === 'hL' && ft[0].bomb === b.id && ft[0].owner === 'hO' && ft[0].char === 'lancador' &&
          ft[0].fx === 5.5 * T && ft[0].fy === 5.5 * T && ft[0].x === 8 && ft[0].y === 5 && ft[0].tx === 8 && ft[0].ty === 5 && ft[0].ms === 576,
        'fx throw (origem/destino/duração proporcional à distância/dono original)'
      );
      const sbThrow = stThrow && stThrow.bombs.find((q) => q.id === b.id);
      assert(
        sbThrow && sbThrow.flying && sbThrow.flying.fx === 5.5 * T && sbThrow.flying.fy === 5.5 * T &&
          sbThrow.flying.tx === 8 && sbThrow.flying.ty === 5 && sbThrow.flying.left === 576 && sbThrow.flying.dur === 576,
        'snapshot em voo expõe flying {fx, fy, tx, ty, left, dur}'
      );
      const spC = snapP(r3, 'hL', tC);
      assert(
        spC.abilityCd === 7000 && spC.activeDefault === 0 && spC.plantLockLeft === 2776 && spC.aimBombId === 0 &&
          sbThrow && sbThrow.thrower === 'hL',
        'snapshot do jogador em recarga com plantLockLeft (voo + pavio) e bomba com thrower'
      );
      assert(!S.canPlantBomb(L, tC) && L.activeDefault === 0 && L.plantLockUntil === tC + 2776, 'CD de plantar travado em 100% bloqueia plantar após o arremesso');
      place(L, 5, 6);
      L.extraBombs = 0; L.nuke = 1;
      assert(
        S.placeBomb(r3, L, tC + 50, 1) === false && S.placeNuke(r3, L, tC + 50, { x: 5, y: 5 }, 2) === false,
        'com o CD de plantar travado, bomba comum e NUKE ficam bloqueados'
      );
      L.extraBombs = 1;
      assert(
        !S.canPlantBomb(L, tC + 50) && S.placeBomb(r3, L, tC + 50, 1) === false &&
          S.placeNuke(r3, L, tC + 50, { x: 5, y: 5 }, 2) === false,
        'CD de plantar travado no voo bloqueia também bomba extra e NUKE'
      );
      L.extraBombs = 0; L.nuke = 0;
      assert(O.activeBombs === 1 && O.activeDefault === 1 && L.activeBombs === 0, 'activeBombs/activeDefault ficam com o dono original');
      assert(!S.isThrowableBomb(r3, L2, b, tC + 50) && S.nearestThrowableBomb(r3, L2, tC + 50) === null, 'bomba em voo não pode ser pega por outro Lançador');
      S.updateFlyingBombs(r3, tC + 575);
      assert(!!b.flying, 'antes de 576 ms continua em voo');
      S.updateFlyingBombs(r3, tC + 576);
      assert(b.flying === null && b.x === 8 && b.y === 5 && b.ex === 8.5 * T && b.ey === 5.5 * T, 'ao pousar vira bomba comum no chão na casa alvo');
      assert(
        L.activeDefault === 0 && L.plantLockUntil === tC + 2776 &&
          snapP(r3, 'hL', tC + 576).plantLockLeft === 2200 && snapP(r3, 'hL', tC + 576 + 1100).plantLockLeft === 1100,
        'CD de plantar NÃO destrava no pouso: começa a andar do 100% (2200 ms) ao 0%'
      );
      assert(
        !S.canPlantBomb(L, tC + 576) && S.placeBomb(r3, L, tC + 576, 1) === false &&
          !S.canPlantBomb(L, tC + 576 + 2199) && S.placeBomb(r3, L, tC + 576 + 2199, 1) === false,
        'CD normal no pouso bloqueia plantar durante todo o pavio (não destrava direto)'
      );
      assert(O.activeBombs === 1 && O.activeDefault === 1, 'slot do dono original segue ocupado até a bomba explodir');
      const fl = fxOf(r3, 'throwLand');
      assert(
        fl.length === 1 && fl[0].id === b.id && fl[0].owner === 'hO' && fl[0].x === 8 && fl[0].y === 5 &&
          fl[0].ex === 8.5 * T && fl[0].ey === 5.5 * T,
        'fx throwLand no pouso'
      );
      assert(S.isThrowableBomb(r3, L2, b, tC + 301), 'após pousar pode ser pega de novo (bomba comum no chão)');
      place(L, 5, 5);
      assert(S.placeBomb(r3, L, tC + 576, 99) === false && !S.canPlantBomb(L, tC + 576), 'CD normal bloqueia plantar depois do pouso');
      S.processExplosions(r3, tC + 1000);
      const resCd = S.useAbility(r3, L, {}, tC + 300);
      // v1.9: velocidade fixa — durações diferentes conforme a distância (e a
      // diagonal percorre mais px), mantendo distância/duração = flightSpeed.
      {
        const rFly = mkRoom();
        const pFly = startRoom(rFly, NOW0, [['hL', 'lancador'], ['hO', 'robo']]);
        const LF = pFly.hL, OF = pFly.hO;
        place(LF, 5, 5); place(OF, 12, 12);
        const mkThrow = (tx, ty, at) => {
          const fb = spawn(rFly, OF, at, 'default', 4, 5, null);
          fb.explodeAt = at + 3000;
          if (!S.useAbility(rFly, LF, { bombId: fb.id }, at).ok) return null;
          if (!S.confirmThrow(rFly, LF, { x: tx, y: ty }, at + 10).ok) return null;
          return { bomb: fb, dist: Math.hypot((tx - 5) * T, (ty - 5) * T) };
        };
        const f1 = mkThrow(6, 5, NOW0 + 10000);
        assert(!!f1 && Math.abs(f1.bomb.flying.dur - 48 / 0.25) < 1e-9, 'voo de 1 casa (48 px): 192 ms');
        LF.abilityReadyAt = 0;
        const f3 = mkThrow(8, 5, NOW0 + 12000);
        assert(!!f3 && Math.abs(f3.bomb.flying.dur - 144 / 0.25) < 1e-9 && f3.bomb.flying.dur > f1.bomb.flying.dur, 'voo de 3 casas (144 px): 576 ms, mais demorado que 1 casa');
        LF.abilityReadyAt = 0;
        const fOut = mkThrow(11, 5, NOW0 + 14000);
        assert(
          !!fOut && Math.abs(fOut.bomb.flying.dur - 144 / 0.25) < 1e-9 && fOut.bomb.x === 8 && fOut.bomb.y === 5,
          'v1.9.1: alvo a 6 casas (fora do raio circular de 3) é limitado a 3 casas na direção (8,5), 576 ms'
        );
        LF.abilityReadyAt = 0;
        const fDiag = mkThrow(7, 7, NOW0 + 16000);
        assert(
          !!fDiag && Math.abs(fDiag.bomb.flying.dur - Math.hypot(2 * T, 2 * T) / 0.25) < 1e-9 &&
            Math.abs(fDiag.dist / fDiag.bomb.flying.dur - 0.25) < 1e-9,
          'voo na diagonal (2,2) dentro do círculo de 3 casas usa a distância real em px e mantém a velocidade fixa de 0,25 px/ms'
        );
        for (const ff of [f1, f3, fOut, fDiag]) {
          if (ff) assert(Math.abs(ff.dist / ff.bomb.flying.dur - 0.25) < 1e-9, 'velocidade do voo constante (0,25 px/ms)');
        }
      }
      assert(!resCd.ok && resCd.code === 'COOLDOWN', 'em recarga logo após o arremesso: COOLDOWN');
      const resCdEnd = S.useAbility(r3, L, {}, tC + 6999);
      assert(!resCdEnd.ok && resCdEnd.code === 'COOLDOWN', 'ainda em recarga em 6,999 s');
      assert(
        !r3.bombs.some((q) => q.id === b.id),
        'bomba arremessada explodiu no alvo'
      );
      assert(
        L.activeDefault === 0 && !S.canPlantBomb(L, tC + 1500) && S.placeBomb(r3, L, tC + 1500, 97) === false,
        'nem depois de a bomba explodir dá para plantar antes do CD de plantar zerar'
      );
      assert(
        !S.canPlantBomb(L, tC + 2775) && S.placeBomb(r3, L, tC + 2775, 98) === false,
        'CD de plantar ainda bloqueia 1 ms antes de zerar'
      );
      assert(
        S.canPlantBomb(L, tC + 2776) && S.placeBomb(r3, L, tC + 2776, 99) === true && L.activeDefault === 1,
        'CD de plantar zera em pouso + pavio normal e libera plantar a próxima bomba'
      );
      assert(S.placeBomb(r3, L, tC + 2777, 100) === false, 'depois de plantar a próxima bomba o CD normal bloqueia outra');
      assert(O.activeBombs === 0 && O.activeDefault === 0 && L.activeBombs === 1 && L.activeDefault === 1, 'dono original zera ao explodir sem afetar a bomba nova do arremessador');
      // Limpa a bomba nova do arremessador antes do resto do bloco.
      S.processExplosions(r3, tC + 5000);
      L.activeDefault = 0; L.activeBombs = 0;
      const boomB = fxOf(r3, 'boom').find((f) => f.owner === 'hO');
      assert(
        boomB && boomB.char === 'robo' && boomB.range === 2 && boomB.x === 8 && boomB.y === 5 &&
          r3.flames.some((f) => f.x === 8 && f.y === 5 && f.owner === 'hO' && f.char === 'robo'),
        'estouro e chamas mantêm dono/visual/alcance originais'
      );
      place(L, 5, 5);
      assert(S.placeBomb(r3, L, tC + 5100, 3) === true && L.activeBombs === 1, 'após a explosão, volta a poder plantar');
      // Pavio acima de 1 s é mantido no arremesso e no voo.
      resetBombs(r3, p3);
      place(L, 5, 5); place(O, 10, 5); place(L2, 12, 5);
      O.range = 2;
      const b2 = spawn(r3, O, NOW0, 'default', 6, 5, null);
      b2.explodeAt = NOW0 + 1800;
      assert(S.useAbility(r3, L, {}, NOW0).ok, 'pega segunda bomba');
      const resT2 = S.confirmThrow(r3, L, { x: 7, y: 5 }, NOW0 + 100);
      assert(resT2.ok && b2.explodeAt === NOW0 + 1800, 'pavio restante > 1 s é mantido no arremesso');
      S.updateFlyingBombs(r3, NOW0 + 500);
      assert(b2.x === 7 && b2.y === 5 && b2.explodeAt === NOW0 + 1800 && !b2.flying, 'pavio continua correndo no voo e pousa com o restante');
      assert(
        L.activeDefault === 0 && L.plantLockUntil === NOW0 + 484 + 2200 &&
          !S.canPlantBomb(L, NOW0 + 500) && S.placeBomb(r3, L, NOW0 + 500, 6) === false,
        'segunda bomba (de outro dono): CD normal começa no pouso (96 px / 0,25 = 384 ms + 2200) e bloqueia plantar'
      );
      S.processExplosions(r3, NOW0 + 1800);
      assert(
        !r3.bombs.some((q) => q.id === b2.id) && L.activeDefault === 0 &&
          !S.canPlantBomb(L, NOW0 + 1800) && S.placeBomb(r3, L, NOW0 + 1800, 7) === false,
        'segunda bomba explodindo mantém o CD de plantar até zerar'
      );
      assert(
        S.canPlantBomb(L, NOW0 + 2684) && S.placeBomb(r3, L, NOW0 + 2684, 8) === true,
        'segunda bomba: CD de plantar zera em pouso + pavio normal e libera plantar'
      );
    }
    {
      // v1.9: bomba própria arremessada — o slot do dono NÃO sai no arremesso:
      // durante o voo o botão fica apagado em CD 100% (slot ocupado) e, quando
      // a bomba cai, entra no CD normal até explodir; só então libera para plantar.
      const rOwn = mkRoom();
      const pOwn = startRoom(rOwn, NOW0, [['hL', 'lancador'], ['hO', 'robo']]);
      const L = pOwn.hL, O = pOwn.hO;
      place(L, 5, 5); place(O, 10, 5);
      L.range = 2;
      const b = spawn(rOwn, L, NOW0, 'default', 5, 5, null);
      b.explodeAt = NOW0 + 1800;
      assert(L.activeDefault === 1 && L.activeBombs === 1, 'bomba própria plantada ocupa o slot');
      assert(S.useAbility(rOwn, L, {}, NOW0 + 10).ok, 'pega a própria bomba');
      const c = S.confirmThrow(rOwn, L, { x: 8, y: 5 }, NOW0 + 20);
      assert(c.ok && !!b.flying && L.activeDefault === 1 && L.activeBombs === 1 && !S.canPlantBomb(L, NOW0 + 20), 'bomba própria em voo mantém o CD de plantar travado em 100%');
      assert(L.plantLockUntil === NOW0 + 20 + 576 + 2200, 'bomba própria: CD de plantar travado até pouso + pavio normal');
      assert(!b.thiefDetached, 'bomba própria não sai do slot do dono no arremesso');
      S.updateFlyingBombs(rOwn, NOW0 + 608);
      assert(!b.flying && b.x === 8 && b.y === 5 && L.activeDefault === 1 && L.activeBombs === 1 && !S.canPlantBomb(L, NOW0 + 608), 'bomba própria pousou: CD normal começa a andar e continua ocupando o slot');
      assert(snapP(rOwn, 'hL', NOW0 + 608).plantLockLeft === 2188, 'bomba própria: CD de plantar começa a andar no pouso (2200 - 12 ms)');
      place(L, 5, 5);
      assert(S.placeBomb(rOwn, L, NOW0 + 618, 5) === false, 'não planta enquanto a própria bomba arremessada está no chão (CD normal)');
      S.processExplosions(rOwn, NOW0 + 1800);
      assert(
        !rOwn.bombs.some((q) => q.id === b.id) && L.activeDefault === 0 && L.activeBombs === 0 &&
          !S.canPlantBomb(L, NOW0 + 1800) && S.placeBomb(rOwn, L, NOW0 + 1800, 5) === false,
        'explosão da bomba arremessada libera o slot, mas o CD de plantar segue até zerar'
      );
      assert(!S.canPlantBomb(L, NOW0 + 2795) && S.placeBomb(rOwn, L, NOW0 + 2795, 5) === false, 'CD de plantar ainda bloqueia 1 ms antes de zerar');
      assert(S.canPlantBomb(L, NOW0 + 2796), 'CD de plantar zera em pouso + pavio normal');
      place(L, 5, 5);
      assert(S.placeBomb(rOwn, L, NOW0 + 2796, 5) === true && L.activeDefault === 1 && L.activeBombs === 1, 'planta a próxima bomba quando o CD normal zera');
    }

    // -----------------------------------------------------------------------
    // E) Resolução de alvo (v1.9.1): mira livre dentro de um raio circular de
    // até 3 casas (distância euclidiana); o arco passa por cima de
    // tijolo/bomba/jogador/power-up/parede, pouso só em T_EMPTY sem bomba
    // (alvo inválido → casa válida mais próxima dentro do círculo), cursor fora
    // do raio/mapa segue a direção, borda, NO_SPACE e throwDenied.
    // -----------------------------------------------------------------------
    {
      const r4 = mkRoom();
      const p4 = startRoom(r4, NOW0, [['hL', 'lancador'], ['hO', 'robo']]);
      const L = p4.hL, O = p4.hO;
      place(L, 7, 6); place(O, 10, 10);
      const tgt = (x, y) => S.resolveThrowTarget(r4, L, x, y);
      const inCircle = (q) => !!q && (q.x - 7) * (q.x - 7) + (q.y - 6) * (q.y - 6) <= 9;
      assert(tgt(7, 6) === null, 'alvo na própria casa é inválido');
      for (const [x, y] of [[7, 4], [7, 8], [5, 6], [9, 6], [5, 4], [9, 4], [5, 8], [9, 8]]) {
        const q = tgt(x, y);
        assert(q && q.x === x && q.y === y, `mira em 8 direções: (${x},${y}) resolve exato`);
      }
      for (const [x, y] of [[8, 6], [8, 7], [9, 7], [9, 8], [8, 8], [6, 7], [5, 7], [5, 5], [9, 5], [10, 7], [7, 9], [4, 6], [8, 5]]) {
        const q = tgt(x, y);
        assert(q && q.x === x && q.y === y, `mira livre dentro do raio circular de 3 casas: (${x},${y}) pousa exato, não só nas 8 direções`);
      }
      const qCorner = tgt(9, 8);
      assert(qCorner && qCorner.x === 9 && qCorner.y === 8, 'canto do círculo (2,2 casas na diagonal, distância 2,83) resolve exato');
      const qEdgeOut = tgt(10, 8);
      assert(qEdgeOut && qEdgeOut.x === 9 && qEdgeOut.y === 8, 'célula fora do círculo (3,2; distância 3,61) é limitada ao último passo válido na direção (9,8)');
      const qOffAxis = tgt(12, 9);
      assert(qOffAxis && qOffAxis.x === 9 && qOffAxis.y === 7 && inCircle(qOffAxis), 'fora dos eixos e além do raio (5,3) mantém a direção e para dentro do círculo em (9,7)');
      place(L, 2, 6);
      const q3 = tgt(13, 6);
      assert(q3 && q3.x === 5 && q3.y === 6, 'limite de 3 casas: alvo distante é limitado a 3 casas na direção');
      const qFarOut = tgt(99, 6);
      assert(qFarOut && qFarOut.x === 5 && qFarOut.y === 6, 'cursor muito além da arena/do mapa (casa crua fora): usa a maior distância válida (3 casas) na direção apontada');
      const qUpOut = tgt(2, -5);
      const qUpBest = tgt(2, 1);
      assert(qUpOut && qUpBest && qUpOut.x === qUpBest.x && qUpOut.y === qUpBest.y && qUpOut.y >= 3, 'cursor fora do mapa acima: usa a maior distância válida até a borda/raio naquela direção');
      const qDiagOut = tgt(20, 24);
      assert(qDiagOut && qDiagOut.x === 4 && qDiagOut.y === 8 && inCircle(qDiagOut), 'cursor fora na diagonal: mantém a direção e para em (4,8) (2,2 casas, dentro do círculo)');
      const qOffOut = tgt(8, 9);
      assert(qOffOut && qOffOut.x === 4 && qOffOut.y === 7 && inCircle(qOffOut) && qOffOut.x > 2 && qOffOut.y > 6, 'cursor além do raio fora dos eixos: mantém o quadrante e para em (4,7), dentro do círculo');
      r4.map[6][4] = S.T_WALL;
      const qw = tgt(5, 6);
      assert(qw && qw.x === 5 && qw.y === 6, 'parede no caminho é sobrevoada: pousa exatamente onde mirou');
      const qw2 = tgt(4, 6);
      assert(qw2 && qw2.x === 3 && qw2.y === 6, 'parede no alvo: escolhe a casa válida mais próxima (empate: mais perto de quem lança)');
      r4.map[6][4] = S.T_EMPTY;
      place(L, 2, 1);
      assert(tgt(2, -2) === null, 'borda/parede do mapa sem casa válida: null');
      place(L, 2, 6);
      r4.map[6][4] = S.T_BRICK;
      const qb = tgt(5, 6);
      assert(qb && qb.x === 5 && qb.y === 6, 'tijolo no caminho é sobrevoado: pousa exatamente onde mirou');
      const qb2 = tgt(4, 6);
      assert(qb2 && qb2.x === 3 && qb2.y === 6, 'tijolo no alvo: pousa na casa válida mais próxima');
      r4.map[6][4] = S.T_EMPTY;
      const bg = spawn(r4, O, NOW0, 'default', 4, 6, null);
      const qg = tgt(5, 6);
      assert(qg && qg.x === 5 && qg.y === 6, 'bomba no chão no caminho é sobrevoada: pousa exatamente onde mirou');
      const qg2 = tgt(4, 6);
      assert(qg2 && qg2.x === 3 && qg2.y === 6, 'bomba no chão no alvo: pousa na casa válida mais próxima');
      r4.bombs = []; O.activeBombs = 0; O.activeDefault = 0;
      r4.powerups.push({ x: 5, y: 6, k: 'f', created: NOW0 });
      const qu = tgt(5, 6);
      assert(qu && qu.x === 5 && qu.y === 6, 'power-up no alvo não bloqueia o pouso');
      r4.powerups = [];
      place(O, 5, 6);
      const qp = tgt(5, 6);
      assert(qp && qp.x === 5 && qp.y === 6, 'jogador no alvo não bloqueia o pouso');
      place(O, 4, 6);
      const qp2 = tgt(5, 6);
      assert(qp2 && qp2.x === 5 && qp2.y === 6, 'jogador no caminho é sobrevoado');
      place(O, 10, 10);
      place(L, 2, 6);
      const b4 = spawn(r4, O, NOW0, 'default', 2, 6, null);
      assert(S.useAbility(r4, L, {}, NOW0).ok && L.aimBombId === b4.id, 'pega bomba para testar NO_SPACE');
      place(L, 1, 1);
      for (let yy = 1; yy <= 6; yy++) {
        for (let xx = 1; xx <= 6; xx++) {
          if (xx !== 1 || yy !== 1) r4.map[yy][xx] = S.T_WALL;
        }
      }
      assert(tgt(6, 6) === null, 'sem nenhuma casa válida no raio/mapa: resolveThrowTarget devolve null');
      const noSp = S.confirmThrow(r4, L, { x: 6, y: 6 }, NOW0 + 10);
      assert(
        !noSp.ok && noSp.code === 'NO_SPACE' && L.aimBombId === b4.id && b4.heldBy === 'hL' &&
          L.abilityReadyAt === 0 && L.activeDefault === 0,
        'sem casa válida: NO_SPACE mantém a mira, segura a bomba, não gera CD nem ocupa o CD da bomba'
      );
      L.ws.sent.length = 0;
      S.handleMessage(L.ws, { t: 'throw', x: 6, y: 6, req: 42 }, NOW0 + 20);
      const td = L.ws.sent.find((m) => m.t === 'throwDenied');
      assert(td && td.code === 'NO_SPACE' && td.req === 42 && typeof td.msg === 'string', 'throwDenied {req, code NO_SPACE, msg} via handleMessage');
      const own = S.confirmThrow(r4, L, { x: 1, y: 1 }, NOW0 + 30);
      assert(!own.ok && own.code === 'NO_SPACE', 'confirmar na própria casa devolve NO_SPACE');
      S.handleMessage(L.ws, { t: 'ability' }, NOW0 + 40);
      L.ws.sent.length = 0;
      S.handleMessage(L.ws, { t: 'throw', x: 2, y: 2, req: 43 }, NOW0 + 50);
      const td2 = L.ws.sent.find((m) => m.t === 'throwDenied');
      assert(td2 && td2.code === 'NOT_AIMING' && td2.req === 43, 'throwDenied NOT_AIMING quando não está mirando');
    }

    // -----------------------------------------------------------------------
    // F) Explosão na mão e crédito do dono original.
    // -----------------------------------------------------------------------
    {
      const r5 = mkRoom();
      const p5 = startRoom(r5, NOW0, [['hL', 'lancador'], ['hO', 'robo'], ['hV', 'robo']]);
      const L = p5.hL, O = p5.hO, V = p5.hV;
      place(L, 5, 5); place(O, 10, 5); place(V, 7, 5);
      O.range = 2;
      const b = spawn(r5, O, NOW0, 'default', 6, 5, null);
      b.explodeAt = NOW0 + 500;
      const g = S.useAbility(r5, L, {}, NOW0);
      assert(g.ok && L.aimBombId === b.id, 'pega bomba para explodir na mão');
      const sA = snapAt(r5, NOW0).bombs.find((q) => q.id === b.id);
      const sB = snapAt(r5, NOW0 + 200).bombs.find((q) => q.id === b.id);
      assert(
        sA.held === 'hL' && sB.held === 'hL' && sB.left === sA.left - 200 && b.explodeAt === NOW0 + 500,
        'pavio continua correndo na mão sem reiniciar'
      );
      r5.fx = []; r5.devTrace = [];
      S.processExplosions(r5, NOW0 + 500);
      assert(!r5.bombs.includes(b) && L.aimBombId === 0 && L.abilityReadyAt === 0, 'bomba na mão explode na casa do portador e solta a mira sem CD');
      assert(r5.flames.some((f) => f.x === 5 && f.y === 5 && f.owner === 'hO' && f.char === 'robo'), 'explosão na mão nasce na casa do Lançador com dono/visual originais');
      const boom5 = fxOf(r5, 'boom').find((f) => f.owner === 'hO');
      assert(boom5 && boom5.x === 5 && boom5.y === 5 && boom5.range === 2 && boom5.char === 'robo', 'fx boom mantém dono/alcance/visual originais');
      S.killCheck(r5, NOW0 + 500);
      assert(L.alive === false && V.alive === false && O.alive === true, 'explosão na mão mata o Lançador e quem estiver no alcance; dono original sobrevive');
      const dieL = r5.devTrace.find((e) => e.t === 'die' && e.id === 'hL');
      const dieV = r5.devTrace.find((e) => e.t === 'die' && e.id === 'hV');
      assert(dieL && dieL.by === 'hO' && dieV && dieV.by === 'hO' && dieV.self === false, 'crédito das mortes é do dono original (hO), não do Lançador');
      assert(O.activeBombs === 0 && O.activeDefault === 0 && L.activeBombs === 0 && V.activeBombs === 0 && L.activeDefault === 0, 'contadores e CD da bomba pertencem/zeram corretamente');
    }

    // -----------------------------------------------------------------------
    // G) Stun/raio/morte/fim de rodada durante a mira + borboleta/Neve.
    // -----------------------------------------------------------------------
    {
      const r6 = mkRoom();
      const p6 = startRoom(r6, NOW0, [['hL', 'lancador'], ['hO', 'robo']]);
      const L = p6.hL, O = p6.hO;
      place(L, 5, 5); place(O, 10, 5);
      const b = spawn(r6, O, NOW0, 'default', 6, 5, null);
      b.explodeAt = NOW0 + 1400;
      assert(S.useAbility(r6, L, {}, NOW0).ok, 'pega bomba para testar Shock');
      const tShock = NOW0 + 200;
      S.applyShock(r6, L, 1, tShock);
      assert(
        L.aimBombId === 0 && b.heldBy === 0 && b.x === 5 && b.y === 5 && b.explodeAt === NOW0 + 1400 && L.abilityReadyAt === 0,
        'Shock durante a mira solta a bomba na casa atual com o pavio restante, sem CD'
      );
      assert(fxOf(r6, 'throwCancel').some((f) => f.bomb === b.id), 'Shock emite fx throwCancel');
      const stunRes = S.useAbility(r6, L, {}, tShock + 1);
      assert(!stunRes.ok && stunRes.code === 'STUNNED', 'STUNNED enquanto atordoado');
    }
    {
      const r6 = mkRoom();
      const p6 = startRoom(r6, NOW0, [['hL', 'lancador'], ['hO', 'robo']]);
      const L = p6.hL, O = p6.hO;
      place(L, 5, 5); place(O, 10, 5);
      const b = spawn(r6, O, NOW0, 'default', 6, 5, null);
      b.explodeAt = NOW0 + 1400;
      assert(S.useAbility(r6, L, {}, NOW0).ok, 'pega bomba para testar raio');
      S.killByBolt(r6, L, NOW0 + 150);
      assert(
        L.alive === false && L.aimBombId === 0 && b.heldBy === 0 && b.x === 5 && b.y === 5 &&
          b.explodeAt === NOW0 + 1400 && L.abilityReadyAt === 0 && L.activeDefault === 0,
        'raio mata durante a mira: solta a bomba na casa atual, pavio preservado, sem CD'
      );
      assert(fxOf(r6, 'throwCancel').length === 1, 'raio emite fx throwCancel');
    }
    {
      const r6 = mkRoom();
      const p6 = startRoom(r6, NOW0, [['hL', 'lancador'], ['hO', 'robo']]);
      const L = p6.hL, O = p6.hO;
      place(L, 5, 5); place(O, 10, 5);
      const b = spawn(r6, O, NOW0, 'default', 6, 5, null);
      b.explodeAt = NOW0 + 1400;
      assert(S.useAbility(r6, L, {}, NOW0).ok, 'pega bomba para testar sweep');
      L.alive = false;
      S.sweepLancadorState(r6, NOW0 + 50);
      assert(L.aimBombId === 0 && b.heldBy === 0 && b.x === 5 && b.y === 5 && L.abilityReadyAt === 0, 'sweep solta a bomba de portador morto/fora da rodada');
    }
    {
      const r6 = mkRoom();
      const p6 = startRoom(r6, NOW0, [['hL', 'lancador'], ['hO', 'robo']]);
      const L = p6.hL, O = p6.hO;
      place(L, 5, 5); place(O, 10, 5);
      const b = spawn(r6, O, NOW0, 'default', 6, 5, null);
      b.explodeAt = NOW0 + 1400;
      assert(S.useAbility(r6, L, {}, NOW0).ok, 'pega bomba para testar fim de rodada');
      O.alive = false;
      r6.lastTick = NOW0;
      S.tickRoom(r6, NOW0 + 50);
      assert(r6.phase === 'roundEnd' || r6.phase === 'matchEnd', 'rodada termina com L vivo');
      assert(
        L.aimBombId === 0 && b.heldBy === 0 && b.x === 5 && b.y === 5 && b.explodeAt === NOW0 + 1400 &&
          L.abilityReadyAt === 0 && L.activeDefault === 0,
        'fim de rodada durante a mira solta a bomba na casa atual com pavio preservado, sem CD'
      );
    }
    {
      const r7 = mkRoom();
      const p7 = startRoom(r7, NOW0, [['hL', 'lancador'], ['hO', 'robo'], ['hN', 'neve']]);
      const L = p7.hL, O = p7.hO, N = p7.hN;
      place(L, 5, 5); place(O, 10, 5); place(N, 6, 5);
      O.range = 2;
      const b = spawn(r7, O, NOW0, 'default', 6, 5, null);
      b.explodeAt = NOW0 + 2000;
      assert(S.useAbility(r7, L, {}, NOW0).ok, 'pega bomba para testar Neve/borboleta');
      const neveHeld = S.useAbility(r7, N, {}, NOW0 + 10);
      assert(!neveHeld.ok && neveHeld.code === 'NO_BOMB' && b.heldBy === 'hL' && !(b.frozenUntil > 0), 'Neve não congela bomba na mão do Lançador');
      const tThrow = NOW0 + 50;
      const cT = S.confirmThrow(r7, L, { x: 8, y: 5 }, tThrow);
      assert(cT.ok && !!b.flying, 'arremessa para testar bomba em voo');
      place(N, 8, 6);
      const neveFly = S.useAbility(r7, N, {}, tThrow + 100);
      assert(!neveFly.ok && neveFly.code === 'NO_BOMB' && !!b.flying, 'Neve não congela bomba em voo');
      place(N, 6, 5);
      S.updateFlyingBombs(r7, tThrow + 600);
      assert(
        b.flying === null && b.x === 8 && b.y === 5 && L.activeDefault === 0 &&
          L.plantLockUntil === tThrow + 576 + 2200 && !S.canPlantBomb(L, tThrow + 600) &&
          S.placeBomb(r7, L, tThrow + 600, 2) === false,
        'bomba pousa e o CD normal começa no pouso, ainda bloqueando plantar (não destrava direto)'
      );
      r7.events.thieves = [{ bomb: { ref: b } }];
      r7.bombs = r7.bombs.filter((q) => q !== b);
      S.sweepLancadorState(r7, tThrow + 700);
      assert(L.activeDefault === 0 && !S.canPlantBomb(L, tThrow + 700), 'borboleta carregando a bomba não destrava o CD de plantar antes de zerar');
      L.alive = false;
      S.sweepLancadorState(r7, tThrow + 750);
      assert(L.activeDefault === 0, 'morte do arremessador não mexe no CD da bomba');
      L.alive = true;
      r7.events.thieves = [];
      r7.bombs.push(b);
      b.explodeAt = tThrow + 900;
      S.processExplosions(r7, tThrow + 900);
      assert(
        !r7.bombs.includes(b) && L.activeDefault === 0 && !S.canPlantBomb(L, tThrow + 900) &&
          S.placeBomb(r7, L, tThrow + 900, 3) === false,
        'bomba explode e o CD de plantar ainda segue até zerar'
      );
      assert(
        S.canPlantBomb(L, tThrow + 2776) && S.placeBomb(r7, L, tThrow + 2776, 4) === true,
        'CD de plantar zera em pouso + pavio normal e libera plantar'
      );
    }

    // -----------------------------------------------------------------------
    // H) IA dos bots: planejar, pegar, mirar imóvel, confirmar; cancelar
    // diante de perigo externo; botlab headless com Lancador.
    // -----------------------------------------------------------------------
    Math.random = () => 0;
    {
      const rb = mkRoom();
      const botL = S.addBot(rb, { slot: 0, level: 'hard', char: 'lancador' });
      const botE = S.addBot(rb, { slot: 1, level: 'hard', char: 'robo' });
      S.startMatch(rb, NOW0);
      resetRoomScene(rb, NOW0);
      place(botL, 5, 5); place(botE, 9, 5);
      botL.range = 2;
      const bb = spawn(rb, botL, NOW0, 'default', 6, 5, null);
      bb.explodeAt = NOW0 + 9000;
      botL.ai.thinkAt = NOW0;
      S.botThink(rb, botL, NOW0);
      assert(
        botL.aimBombId === bb.id && botL.ai.throwAim && botL.ai.throwAim.bombId === bb.id &&
          botL.ai.mode === 'throwAim' && botL.x === 5.5 * T && botL.y === 5.5 * T,
        'bot Lançador planeja (bomba elegível + alvo que atinge adversário sem o cobrir), pega a bomba e entra em mira imóvel'
      );
      const aimAt = botL.ai.throwAim.at;
      const grabOk = rb.devTrace.some((e) => e.t === 'throwGrab' && e.id === botL.id && e.bomb === bb.id);
      S.updateBotContinuous(rb, botL, NOW0 + 10, 50);
      assert(botL.aimBombId === bb.id && botL.x === 5.5 * T && botL.y === 5.5 * T, 'bot permanece imóvel durante a mira');
      const simB = S.botSimBombs(rb, null, NOW0 + 20, botL);
      assert(simB.bombs.some((q) => q.id === bb.id && q.explodeAt === NOW0 + 9000), 'botSimBombs considera a bomba na mão com o pavio real');
      S.updateBotContinuous(rb, botL, aimAt + 5, 50);
      assert(
        grabOk && bb.flying && botL.aimBombId === 0 && botL.activeDefault === 1 &&
          botL.plantLockUntil > aimAt + 5 + 2200 && !S.canPlantBomb(botL, aimAt + 10) &&
          botL.abilityReadyAt === aimAt + 5 + 7000,
        'bot confirma o arremesso no alvo (voo + CD 7 s + CD de plantar travado em 100% no voo e andando após o pouso)'
      );
      assert(
        rb.devTrace.some((e) => e.t === 'throw' && e.id === botL.id && e.bomb === bb.id) &&
          rb.devTrace.some((e) => e.t === 'throwConfirm' && e.id === botL.id && e.bomb === bb.id),
        'traceBot registra throw/throwConfirm do bot'
      );
    }
    {
      const rc = mkRoom();
      const botC = S.addBot(rc, { slot: 0, level: 'hard', char: 'lancador' });
      const botF = S.addBot(rc, { slot: 1, level: 'hard', char: 'robo' });
      S.startMatch(rc, NOW0);
      resetRoomScene(rc, NOW0);
      place(botC, 5, 5); place(botF, 9, 5);
      botC.range = 2;
      const bc = spawn(rc, botC, NOW0, 'default', 6, 5, null);
      bc.explodeAt = NOW0 + 9000;
      botC.ai.thinkAt = NOW0;
      S.botThink(rc, botC, NOW0);
      assert(botC.aimBombId === bc.id && botC.ai.throwAim && botC.ai.throwAim.at > NOW0 + 50, 'bot entra em mira com plano');
      const ext = spawn(rc, botF, NOW0, 'default', 5, 6, null);
      ext.explodeAt = NOW0 + 100;
      rc.devTrace = [];
      S.updateBotContinuous(rc, botC, NOW0 + 10, 50);
      assert(
        botC.aimBombId === 0 && bc.heldBy === 0 && bc.x === 5 && bc.y === 5 && bc.explodeAt === NOW0 + 9000 &&
          botC.abilityReadyAt === 0,
        'bot cancela a mira e solta a bomba na casa atual diante de perigo externo, sem CD'
      );
      assert(rc.devTrace.some((e) => e.t === 'throwCancel' && e.id === botC.id && e.bomb === bc.id), 'traceBot registra throwCancel do bot');
    }
    {
      // v1.9: em perigo (bomba própria recém-plantada), o bot Lançador a pega e
      // arremessa para longe em vez de só fugir e deixá-la explodir nos pés.
      const rd = mkRoom();
      const botD = S.addBot(rd, { slot: 0, level: 'hard', char: 'lancador' });
      const botG = S.addBot(rd, { slot: 1, level: 'hard', char: 'robo' });
      S.startMatch(rd, NOW0);
      resetRoomScene(rd, NOW0);
      place(botD, 5, 5); place(botG, 9, 5);
      botD.range = 2;
      botD.ai.thinkAt = NOW0;
      botD.ai.bombCooldown = 0;
      S.botThink(rd, botD, NOW0);
      const plantedD = rd.bombs.find((q) => q.ownerId === botD.id || q.owner === botD);
      assert(!!plantedD && Math.floor(plantedD.ex / T) === 5 && Math.floor(plantedD.ey / T) === 5, 'bot Lançador planta a própria bomba quando há alvo de arremesso que atinge o inimigo sem o cobrir');
      S.botThink(rd, botD, NOW0 + 50);
      assert(botD.aimBombId === plantedD.id && botD.ai.mode === 'throwAim', 'próximo think em perigo: pega a própria bomba e entra em mira para arremessar');
      const tBotD = botD.ai.throwAim.at + 5;
      S.updateBotContinuous(rd, botD, tBotD, 50);
      assert(
        !!plantedD.flying && botD.activeDefault === 1 && botD.activeBombs === 1 &&
          plantedD.thrownBy === botD.id && botD.plantLockUntil > tBotD + 2200 &&
          !S.canPlantBomb(botD, tBotD + 10),
        'bot confirma o arremesso da própria bomba em perigo (voo + CD de plantar travado em 100% até o pouso + pavio)'
      );
    }
    Math.random = origRandom;
    {
      const { runBotlab } = require('../scripts/botlab.js');
      const lab = await runBotlab({
        bots: 3, difficulty: 'hard,hard,hard', chars: 'lancador,lancador,lancador',
        maxTime: 120000, seed: 11, quiet: true,
      });
      assert(
        lab.meta && lab.meta.tool === 'botlab (dev-only)' &&
          lab.meta.bots.length === 3 && lab.meta.bots.every((b) => b.char === 'lancador' && b.level === 'hard') &&
          lab.summary.virtualMs > 0 && lab.summary.players.length === 3 &&
          lab.summary.players.every((p) => p.char === 'lancador') && lab.summary.roundsPlayed >= 1,
        `v1.9.1 botlab: 3 bots Lançador rodam partidas reais headless (${lab.summary.roundsPlayed} rodada(s), ${lab.summary.stopReason})`
      );
    }

    // -----------------------------------------------------------------------
    // I) Fluxo WebSocket real (servidor de teste na porta 3999): criar sala
    // com Lançador, bot, plantar, pegar com E, movimento ignorado, cancelar
    // sem CD e soltar depois não planta.
    // -----------------------------------------------------------------------
    {
      const a = await TestClient.connect();
      try {
        a.send({ t: 'create', name: 'Lanc', pid: 'lancws123456', char: 'lancador', settings: { timeLimitSec: 180, visibility: 'public', mapId: 'arena-voltaica' } });
        const joined = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Lancador');
        assert(
          joined.you && joined.you.id === 'lancws123456' &&
            joined.players.find((p) => p.id === 'lancws123456').char === 'lancador',
          'WS: humano entra com personagem lancador'
        );
        const code = joined.code;
        a.send({ t: 'addBot', slot: 1, difficulty: 'hard' });
        await a.waitFor((m) => m.t === 'room' && m.players.some((p) => p.isBot && p.slot === 1), 3000, 'bot no lobby');
        a.send({ t: 'start' });
        const st0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'round 1 Lancador WS');
        const me = st0.players.find((p) => p.id === 'lancws123456');
        assert(me && me.char === 'lancador' && me.alive && me.inRound, 'WS: partida começa com o Lançador vivo');
        // Planta a bomba padrão (a menos que a casa tenha tijolo; spawn é livre).
        a.send({ t: 'bomb', req: 1 });
        const stBomb = await a.waitState((m) => m.phase === 'playing' && m.bombs.some((b) => b.owner === 'lancws123456' && b.held === 0 && !b.flying), 2500, 'bomba plantada');
        const planted = stBomb.bombs.find((b) => b.owner === 'lancws123456');
        const left0 = planted.left;
        assert(planted && planted.kind !== 'nuke' && !planted.frozen, 'WS: bomba comum plantada no chão');
        a.send({ t: 'ability' });
        const stAim = await a.waitState(
          (m) => m.phase === 'playing' && m.players.find((p) => p.id === 'lancws123456').aimBombId === planted.id,
          2500, 'mira via WS'
        );
        const heldB = stAim.bombs.find((b) => b.id === planted.id);
        assert(heldB && heldB.held === 'lancws123456' && heldB.left < left0 + 400 && heldB.x === me.cx && heldB.y === me.cy, 'WS: E pega a bomba na mão com pavio correndo');
        const bx = me.x, by = me.y;
        a.send({ t: 'move', seq: 1, x: bx + 20, y: by, dir: 4 });
        await sleep(180);
        const stMove = await a.waitState((m) => m.phase === 'playing' && m.players.some((p) => p.id === 'lancws123456'), 1500, 'estado após move');
        const meMove = stMove.players.find((p) => p.id === 'lancws123456');
        assert(Math.abs(meMove.x - bx) < 0.01 && Math.abs(meMove.y - by) < 0.01, 'WS: servidor ignora movimento durante a mira');
        a.send({ t: 'throw', x: me.cx, y: me.cy, req: 9 });
        const denied = await a.waitFor((m) => m.t === 'throwDenied' && m.req === 9, 2000, 'throwDenied WS');
        assert(denied.code === 'NO_SPACE', 'WS: throw na própria casa devolve throwDenied NO_SPACE');
        a.send({ t: 'ability' });
        const stCancel = await a.waitState(
          (m) => m.phase === 'playing' && m.players.find((p) => p.id === 'lancws123456').aimBombId === 0 &&
            m.bombs.some((b) => b.id === planted.id && b.held === 0),
          2500, 'cancelar via WS'
        );
        const meC = stCancel.players.find((p) => p.id === 'lancws123456');
        const cancB = stCancel.bombs.find((b) => b.id === planted.id);
        assert(
          meC.abilityCd === 0 && cancB && cancB.x === me.cx && cancB.y === me.cy && cancB.left < left0,
          'WS: E cancela sem CD e solta a bomba na casa atual com pavio restante'
        );
        a.send({ t: 'move', seq: 2, x: bx + 6, y: by, dir: 4 });
        const stAfter = await a.waitState(
          (m) => m.phase === 'playing' && Math.abs(m.players.find((p) => p.id === 'lancws123456').x - (bx + 6)) < 0.5,
          2000, 'movimento após cancelar'
        );
        assert(stAfter.players.find((p) => p.id === 'lancws123456').x > bx + 1, 'WS: movimento volta a ser aceito logo após cancelar');
      } finally {
        a.close();
      }
    }
  } finally {
    Math.random = origRandom;
    for (const code of work) S.rooms.delete(code);
  }
}

main();
