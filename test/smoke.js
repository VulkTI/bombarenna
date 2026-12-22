'use strict';

/*
 * Teste de fumaça do servidor Bombarena.
 * Sobe o servidor em uma porta de teste e simula clientes WebSocket reais.
 * Uso: node test/smoke.js
 */

const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}`;

let passed = 0;

function assert(cond, label) {
  if (!cond) throw new Error('FALHOU: ' + label);
  passed++;
  console.log('  ok  ' + label);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

class TestClient {
  constructor(ws) {
    this.ws = ws;
    this.queue = [];
    this.waiters = [];
    this.lastState = null;
    this.closed = false;
    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch (_) {
        return;
      }
      if (msg.t === 'state') this.lastState = msg;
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

  static async connect() {
    const ws = new WebSocket(WS_URL);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return new TestClient(ws);
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  // Relato de movimento client-side (como o game.js envia): seq incremental.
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

async function waitHealth(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(BASE + '/healthz');
      if (res.ok) return await res.json();
    } catch (_) {
      /* ainda subindo */
    }
    await sleep(100);
  }
  throw new Error('servidor não respondeu ao healthz');
}

async function testRoomWithBots() {
  console.log('\n[1] Sala com 2 humanos + 2 bots');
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
  assert(bia.cx === 13 && bia.cy === 11, 'Bia nasce em (13,11)');
  assert(s0.map[1 * 15 + 2] === '0' && s0.map[2 * 15 + 1] === '0', 'saídas do spawn estão livres');

  // Movimento client-side: Bia sobe um passo (início -> progresso -> chegada/parada)
  b.drain();
  b.move({ cx: 13, cy: 11, nx: 13, ny: 10, prog: 0, dir: 1 });
  const sMove = await b.waitState((m) => {
    const p = m.players.find((q) => q.id === 'bia123456');
    return p && p.cx === 13 && p.cy === 11 && p.nx === 13 && p.ny === 10;
  }, 2000, 'Bia iniciou o passo para (13,10)');
  assert(
    sMove.players.find((p) => p.id === 'bia123456').ny === 10,
    'servidor aceita o passo enviado pelo cliente'
  );
  b.move({ cx: 13, cy: 11, nx: 13, ny: 10, prog: 60, dir: 1 });
  const sProg = await b.waitState((m) => {
    const p = m.players.find((q) => q.id === 'bia123456');
    return p && p.nx === 13 && p.ny === 10 && p.prog === 60;
  }, 2000, 'progresso do passo de Bia');
  assert(sProg.players.find((q) => q.id === 'bia123456').prog === 60, 'servidor aceita o progresso do passo');
  b.move({ cx: 13, cy: 10, nx: 13, ny: 10, prog: 0, dir: 1 });
  const sStop = await b.waitState((m) => {
    const p = m.players.find((q) => q.id === 'bia123456');
    return p && p.cx === 13 && p.cy === 10 && p.nx === 13 && p.ny === 10;
  }, 1500, 'Bia parada em (13,10)');
  const stopPos = sStop.players.find((p) => p.id === 'bia123456');
  assert(stopPos.cx === 13 && stopPos.cy === 10, 'Bia chegou e parou na coluna 13 acima do spawn');
  await sleep(350);
  const laterPos = b.lastState.players.find((p) => p.id === 'bia123456');
  assert(
    laterPos.cx === 13 && laterPos.cy === 10 && laterPos.nx === 13 && laterPos.ny === 10,
    'Bia permanece parada sem novos relatos de movimento'
  );

  // Validação no servidor: parede e teleporte são recusados sem mudar a posição
  const seqWall = b.move({ cx: 13, cy: 10, nx: 14, ny: 10, prog: 0, dir: 4 });
  const sWall = await b.waitState((m) => {
    const p = m.players.find((q) => q.id === 'bia123456');
    return p && p.seq === seqWall;
  }, 1500, 'processamento do passo contra a parede');
  const wallPos = sWall.players.find((q) => q.id === 'bia123456');
  assert(wallPos.cx === 13 && wallPos.cy === 10 && wallPos.nx === 13 && wallPos.ny === 10, 'servidor recusa passo contra a parede');
  const seqTp = b.move({ cx: 7, cy: 7, nx: 7, ny: 7, prog: 0, dir: 1 });
  const sTp = await b.waitState((m) => {
    const p = m.players.find((q) => q.id === 'bia123456');
    return p && p.seq === seqTp;
  }, 1500, 'processamento do teleporte');
  const tpPos = sTp.players.find((q) => q.id === 'bia123456');
  assert(tpPos.cx === 13 && tpPos.cy === 10 && tpPos.nx === 13 && tpPos.ny === 10, 'servidor recusa teleporte');
  b.move({ cx: 13, cy: 10, nx: 13, ny: 11, prog: 0, dir: 2 });
  b.move({ cx: 13, cy: 11, nx: 13, ny: 11, prog: 0, dir: 2 });
  await b.waitState((m) => {
    const p = m.players.find((q) => q.id === 'bia123456');
    return p && p.cx === 13 && p.cy === 11 && p.nx === 13 && p.ny === 11;
  }, 1500, 'Bia voltou ao spawn');
  assert(true, 'Bia volta a andar normalmente após relatos recusados');

  // Passo único: Ana desce exatamente uma casa (cliente simula o toque rápido) e volta
  a.drain();
  a.move({ cx: 1, cy: 1, nx: 1, ny: 2, prog: 0, dir: 2 });
  await a.waitState((m) => {
    const p = m.players.find((q) => q.id === 'ana123456');
    return p && p.cx === 1 && p.cy === 1 && p.nx === 1 && p.ny === 2;
  }, 1500, 'Ana iniciou o passo para (1,2)');
  await sleep(160);
  a.move({ cx: 1, cy: 2, nx: 1, ny: 2, prog: 0, dir: 2 });
  await a.waitState((m) => {
    const p = m.players.find((q) => q.id === 'ana123456');
    return p && p.cx === 1 && p.cy === 2 && p.cx === p.nx && p.cy === p.ny;
  }, 1500, 'Ana desceu uma casa');
  assert(true, 'passo único desce exatamente uma casa');
  await sleep(300);
  const tapLater = a.lastState.players.find((q) => q.id === 'ana123456');
  assert(tapLater.cx === 1 && tapLater.cy === 2 && tapLater.nx === 1 && tapLater.ny === 2, 'Ana para após o passo único');
  a.move({ cx: 1, cy: 2, nx: 1, ny: 1, prog: 0, dir: 1 });
  await sleep(60);
  a.move({ cx: 1, cy: 1, nx: 1, ny: 1, prog: 0, dir: 1 });
  await a.waitState((m) => {
    const p = m.players.find((q) => q.id === 'ana123456');
    return p && p.cx === 1 && p.cy === 1 && p.cx === p.nx && p.cy === p.ny;
  }, 1500, 'Ana voltou ao spawn');
  assert(true, 'segundo passo único volta ao spawn');

  // Bomba da Ana no próprio spawn -> Ana morre
  a.send({ t: 'bomb' });
  const sBomb = await a.waitFor(
    (m) => m.t === 'state' && m.bombs.some((bm) => bm.x === 1 && bm.y === 1 && bm.owner === 'ana123456'),
    1500,
    'bomba em (1,1)'
  );
  assert(sBomb.bombs.some((bm) => bm.x === 1 && bm.y === 1 && bm.owner === 'ana123456'), 'bomba colocada no próprio spawn');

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
    const p = m.players.find((q) => q.id === 'ana123456');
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
  a.close();
  b.close();
  await sleep(200);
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

  c5.close();
  c1.close();
  c3.close();
  await sleep(200);
}

async function main() {
  const serverPath = path.join(__dirname, '..', 'server.js');
  const child = spawn(process.execPath, [serverPath], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT) },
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

    await testRoomWithBots();
    await testTwoHumansFullMatch();
    await testRoomFullAndLeave();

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

main();
