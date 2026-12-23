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

const PORT = 3999;
const BASE = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}`;
const TILE = 48;
const SPEED0 = TILE / 145; // px/ms no nível de velocidade 0 (mesma conta do servidor)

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
    if (travelled < total - 0.01) await sleep(stepMs);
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
  assert(s0.map[1 * 15 + 2] === '0' && s0.map[2 * 15 + 1] === '0', 'saídas do spawn estão livres');
  assert(s0.event && s0.event.w === 13 && s0.event.h === 11, 'evento da arena começa com área 13x11');
  assert(typeof s0.event.wallIn === 'number' && typeof s0.event.shrinkIn === 'number', 'snapshot traz contagem dos eventos');
  assert(
    Array.isArray(s0.event.nextSides) && s0.event.nextSides.join(',') === 'l,r,t,b' && s0.event.bounds &&
      s0.event.bounds.l === 1 && s0.event.bounds.r === 13 && s0.event.bounds.t === 1 && s0.event.bounds.b === 11 &&
      s0.event.wallWarnMs === 1000,
    'snapshot traz o aviso antecipado da área que vai fechar (1 bloco de cada lado)'
  );
  assert(
    s0.event.shrinkPreviewMs === 10000 && s0.event.shrinkStepMs === 10000 && s0.event.shrinkIn > 10000,
    'aviso da área só aparece nos 10 s antes do fechamento (e cada anel fecha 10 s depois do anterior)'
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

  // Volta ao spawn e testa movimento horizontal por pixel até a casa (12,11)
  await sleep(150);
  b.move({ x: 648, y: 552, dir: 2 });
  await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.y === 552 && p.cx === 13 && p.cy === 11;
  }, 2000, 'Bia de volta ao spawn');
  assert(true, 'Bia volta a andar normalmente após relatos recusados');
  await sleep(150);
  b.move({ x: 600, y: 552, dir: 3 });
  const sLeft = await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.x === 600 && p.cx === 12 && p.cy === 11;
  }, 2000, 'Bia na casa (12,11)');
  assert(biaOf(sLeft).cx === 12 && biaOf(sLeft).x === 600, 'movimento horizontal por pixel entra na casa (12,11)');
  await sleep(150);
  b.move({ x: 648, y: 552, dir: 4 });
  await b.waitState((m) => {
    const p = biaOf(m);
    return p && p.x === 648 && p.cx === 13 && p.cy === 11;
  }, 2000, 'Bia de volta ao spawn (2)');
  assert(true, 'Bia retorna ao spawn andando para a direita');

  // Toque rápido: Ana desce ~53 px (um toque curto), para e depois volta ao spawn
  a.drain();
  a.move({ x: 72, y: 125, dir: 2 });
  const sTap = await a.waitState((m) => {
    const p = anaOf(m);
    return p && p.y === 125 && p.cy === 2;
  }, 1500, 'toque curto de Ana');
  assert(anaOf(sTap).cy === 2 && anaOf(sTap).y === 125, 'toque curto desce cerca de uma casa e para');
  await sleep(300);
  const tapLater = anaOf(a.lastState);
  assert(tapLater.y === 125 && tapLater.cy === 2, 'Ana permanece parada após o toque curto');
  await sleep(200);
  a.move({ x: 72, y: 72, dir: 1 });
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
  assert(typeof health.version === 'string' && /^\d+\.\d+\.\d+$/.test(health.version), 'healthz informa a versão do jogo');
  assert(health.clientMove === true && health.pixelMove === true, 'healthz indica movimento por pixel validado no servidor');
  assert(typeof health.spectators === 'number', 'healthz informa o total de espectadores');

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

  // Partida: snapshot traz botLevel e cada nível tem seu ritmo (Fácil 154 ms, Médio 145, Difícil 131)
  a.drain();
  b.drain();
  a.send({ t: 'start' });
  const s0 = await a.waitState((m) => m.phase === 'playing' && m.round === 1, 3000, 'partida com bots');
  const sh0 = s0.players.find((p) => p.id === hard.id);
  const se0 = s0.players.find((p) => p.id === easy.id);
  assert(sh0 && sh0.bot === true && sh0.botLevel === 'hard', 'snapshot do bot Difícil traz botLevel hard');
  assert(se0 && se0.bot === true && se0.botLevel === 'easy', 'snapshot do bot Fácil traz botLevel easy');

  let easyStep = 0;
  let hardStep = 0;
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && (!easyStep || !hardStep)) {
    const st = a.lastState;
    if (st && st.players) {
      const h = st.players.find((p) => p.id === hard.id);
      const e = st.players.find((p) => p.id === easy.id);
      if (h && h.alive && h.prog > 0 && h.step !== 145) hardStep = h.step;
      if (e && e.alive && e.prog > 0 && e.step !== 145) easyStep = e.step;
    }
    if (!easyStep || !hardStep) await sleep(40);
  }
  assert(hardStep === 131, `bot Difícil anda mais rápido que o humano (passo ${hardStep} ms, esperado 131)`);
  assert(easyStep === 154, `bot Fácil anda mais devagar que o humano (passo ${easyStep} ms, esperado 154)`);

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
  // Limpeza: sair encerra a sala (só restariam bots)
  d.send({ t: 'leave' });
  await sleep(150);
  d.close();
  await sleep(250);
}

async function testArenaEvents() {
  console.log('\n[5] Eventos da arena: paredes somem, área fecha até 5x5 e esmaga quem fica');
  const PORT2 = 3998;
  const BASE2 = `http://127.0.0.1:${PORT2}`;
  // Tempos acelerados, mas com folga para os humanos andarem por pixel até o centro.
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT2),
      ARENA_BRICK_CHANCE: '0',
      ARENA_WALL_START_MS: '500',
      ARENA_WALL_EVERY_MS: '100',
      ARENA_SHRINK_START_MS: '4000',
      ARENA_SHRINK_STEP_MS: '40',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  const url = `ws://127.0.0.1:${PORT2}`;
  try {
    await waitHealth(BASE2, 8000);
    const a = await TestClient.connect(url);
    a.send({ t: 'create', name: 'Ana', pid: 'evtana12345' });
    const ja = await a.waitFor((m) => m.t === 'joined', 3000, 'joined Ana');
    const code = ja.code;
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

    // Sem tijolos no mapa de teste: Ana e Bia correm por pixel até o miolo
    // (colunas 1 e 13 e linha 7 são corredores sem paredes fixas). Caio fica
    // parado no canto (13,1), onde será esmagado pelo fechamento.
    const walkA = walkPx(a, [72, 72], [72, 360]).then(() => walkPx(a, [72, 360], [360, 360]));
    const walkB = walkPx(b, [648, 552], [648, 360]).then(() => walkPx(b, [648, 360], [312, 360]));

    let firstUnwall = null;
    let firstShrink = null;
    let crushed = null;
    let placed = null;
    let done = null;
    let pendingWarn = null;
    let firstWarn = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 11000) {
      const s = await a.waitState(() => true, 3000, 'estado dos eventos');
      const fx = s.fx || [];
      if (s.event && s.event.openingWall && !firstUnwall) {
        pendingWarn = {
          x: s.event.openingWall.x,
          y: s.event.openingWall.y,
          in: s.event.openingWall.in,
          nextSides: s.event.nextSides,
          bounds: s.event.bounds,
        };
        if (!firstWarn) firstWarn = pendingWarn;
      }
      const unwall = fx.find((f) => f.k === 'unwall');
      if (unwall && !firstUnwall) {
        firstUnwall = {
          x: unwall.x,
          y: unwall.y,
          tile: s.map[unwall.y * 15 + unwall.x],
          opened: s.event ? s.event.opened : 0,
          fixed: s.map.split('').filter((ch) => ch === '1').length,
          warn: pendingWarn,
        };
        pendingWarn = null;
      }
      const shrink = fx.find((f) => f.k === 'shrink');
      if (shrink && !firstShrink) {
        firstShrink = {
          allWalls: shrink.cells.every(([x, y]) => s.map[y * 15 + x] === '1'),
          count: shrink.cells.length,
          sides: Array.isArray(shrink.sides) ? shrink.sides.join(',') : '',
          shrinking: !!(s.event && s.event.shrinking),
        };
      }
      const caio = s.players.find((p) => p.id === 'evtcaio1234');
      if (!crushed && caio && caio.alive === false) {
        crushed = {
          phase: s.phase,
          tile: s.map[1 * 15 + 13],
          dieWall: fx.some((f) => f.k === 'die' && f.id === 'evtcaio1234' && f.cause === 'wall'),
        };
      }
      if (!placed) {
        const pa = s.players.find((p) => p.id === 'evtana12345');
        const pb = s.players.find((p) => p.id === 'evtbia12345');
        if (pa && pb && pa.cx === 7 && pa.cy === 7 && pb.cx === 6 && pb.cy === 7) {
          placed = { phase: s.phase, ax: pa.x, ay: pa.y, bx: pb.x, by: pb.y };
        }
      }
      if (s.event && s.event.done) {
        done = s;
        break;
      }
    }
    await Promise.all([walkA, walkB]);
    assert(placed && placed.phase === 'playing', 'jogadores chegam ao centro antes do fechamento');
    const doneAna = done && done.players.find((p) => p.id === 'evtana12345');
    const doneBia = done && done.players.find((p) => p.id === 'evtbia12345');
    assert(
      doneAna && doneAna.x === 360 && doneAna.y === 360 && doneBia && doneBia.x === 312 && doneBia.y === 360,
      'chegaram andando por pixel até o centro exato'
    );
    assert(firstUnwall && firstUnwall.tile === '0', 'evento removeu uma parede fixa (casa virou livre)');
    assert(firstUnwall && firstUnwall.fixed < fixed0 && firstUnwall.opened >= 1, 'contagem de paredes fixas diminuiu');
    assert(
      firstUnwall && firstUnwall.warn && firstUnwall.warn.x === firstUnwall.x && firstUnwall.warn.y === firstUnwall.y,
      'a parede avisada (chacoalha 1 s antes) é exatamente a que some'
    );
    assert(
      firstWarn && Array.isArray(firstWarn.nextSides) && firstWarn.nextSides.join(',') === 'l,r,t,b' &&
        firstWarn.in > 0 && firstWarn.in <= 1000 && firstWarn.bounds && firstWarn.bounds.l === 1 && firstWarn.bounds.r === 13,
      'aviso antecipado traz parede, tempo restante e a área que vai fechar'
    );
    assert(firstShrink && firstShrink.shrinking && firstShrink.allWalls && firstShrink.count > 0, 'faixa do fechamento virou parede no mapa');
    assert(
      firstShrink && firstShrink.sides === 'l,r,t,b' && firstShrink.count === 2 * (13 + 11) - 4,
      'cada fechamento vira um anel de 1 bloco em cada lado (sem repetir as quinas)'
    );
    assert(crushed && crushed.phase === 'playing' && crushed.tile === '1' && crushed.dieWall, 'quem ficou na casa fechada foi esmagado pela parede');
    assert(done, 'fechamento termina durante a rodada');
    assert(done.phase === 'playing', 'rodada continua com os sobreviventes no centro');
    assert(done.event.w === 5 && done.event.h === 5, 'área final do jogo tem 5x5');
    assert(done.event.shrinkIn === null && done.event.wallIn === null && done.event.nextSides === null, 'eventos encerrados após chegar a 5x5');
    let outsideAllWalls = true;
    for (let y = 0; y < 13; y++) {
      for (let x = 0; x < 15; x++) {
        const inside = x >= 5 && x <= 9 && y >= 4 && y <= 8;
        if (!inside && done.map[y * 15 + x] !== '1') outsideAllWalls = false;
      }
    }
    assert(outsideAllWalls, 'tudo fora do quadrado central 5x5 virou parede');
    const survivors = done.players.filter((p) => p.alive).map((p) => p.id).sort();
    assert(survivors.length === 2 && survivors.includes('evtana12345') && survivors.includes('evtbia12345'), 'sobrevivem apenas quem estava no centro');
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
  // Ana sai da sala (só resta o bot) -> sala é encerrada e o espectador é avisado
  a.send({ t: 'leave' });
  const kickedRoom = await w5.waitFor((m) => m.t === 'kicked', 2000, 'kicked ROOM_CLOSED');
  assert(kickedRoom.code === 'ROOM_CLOSED', 'quando a sala acaba o espectador é avisado e removido');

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

  // Limpeza: sair encerra as salas (mesmo em jogo, quando só restam bots)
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
    const htmlText = await html.text();
    assert(/rel="manifest" href="manifest\.webmanifest"/.test(htmlText), 'HTML aponta para o manifest (tela cheia ao adicionar à tela de início)');
    assert(/property="og:image" content="https:\/\/bombarenna\.onrender\.com\/og\/bombarena-og\.jpg\?v=2"/.test(htmlText), 'HTML traz og:image com URL absoluta da capa (com cache-busting ?v=2)');
    assert(/name="twitter:card" content="summary_large_image"/.test(htmlText) && /name="twitter:image" content="https:\/\/bombarenna\.onrender\.com\/og\/bombarena-og\.jpg\?v=2"/.test(htmlText), 'HTML traz Twitter Card summary_large_image');
    assert(/interactive-widget=resizes-content/.test(htmlText), 'viewport pede para o teclado redimensionar o conteúdo no celular');
    assert(/style\.css\?v=12/.test(htmlText) && /game\.js\?v=12/.test(htmlText), 'assets do HTML usam cache-busting ?v=12');
    assert(/id="botModal"/.test(htmlText) && /data-bot-level="easy"/.test(htmlText) && /data-bot-level="medium"/.test(htmlText) && /data-bot-level="hard"/.test(htmlText), 'HTML tem o seletor de bot com as 3 dificuldades');
    assert(/id="leaveModal"/.test(htmlText) && /id="btnLeaveConfirm"/.test(htmlText), 'HTML tem o modal de confirmação de saída');
    assert(/bots\/bot-facil\.svg/.test(htmlText) && /bots\/bot-medio\.svg/.test(htmlText) && /bots\/bot-dificil\.svg/.test(htmlText), 'seletor de bot usa as artes personalizadas de cada nível');
    assert(/id="btnFullscreen"/.test(htmlText), 'topbar tem o botão de tela cheia');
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
    for (const lv of ['facil', 'medio', 'dificil']) {
      const artRes = await fetch(BASE + `/bots/bot-${lv}.svg`);
      assert(artRes.ok && /image\/svg\+xml/.test(artRes.headers.get('content-type') || ''), `arte do bot ${lv} é servida como SVG`);
    }
    const gameJsText = await (await fetch(BASE + '/game.js')).text();
    assert(/music:\s*0\.25/.test(gameJsText), 'volume da música do cliente está em 0.25');
    assert(
      /reconcileLocalBombs/.test(gameJsText) && /bombDenied/.test(gameJsText) && /mergeBombsForLocal/.test(gameJsText),
      'cliente prevê bomba localmente (render/som/cooldown) e reconcilia por confirmação ou bombDenied'
    );
    assert(!/BOMB_KEYS = new Set\(\[[^\]]*KeyE/.test(gameJsText), 'tecla E removida dos atalhos de plantar bomba');
    const cssTextMain = await (await fetch(BASE + '/style.css')).text();
    assert(/\.bomb-hint\s*\{[^}]*user-select:\s*none/.test(cssTextMain) && /\.bot-picks\s*\{/.test(cssTextMain), 'CSS bloqueia seleção no texto de plantar bomba e estiliza o seletor de bot');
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
    const oggRes = await fetch(BASE + '/sons/bombarena_partida.ogg');
    const oggBody = await oggRes.arrayBuffer();
    assert(
      oggRes.ok && /audio\/ogg/.test(oggRes.headers.get('content-type') || '') && oggBody.byteLength > 100000,
      'música e efeitos OGG são servidos como audio/ogg'
    );
    const sonsDir = path.join(__dirname, '..', 'sons', 'ogg');
    const sonFiles = fs.readdirSync(sonsDir).filter((f) => f.endsWith('.ogg'));
    let sonsOk = sonFiles.length === 18;
    for (const f of sonFiles) {
      const r = await fetch(BASE + '/sons/' + encodeURIComponent(f));
      if (!r.ok || !/audio\/ogg/.test(r.headers.get('content-type') || '')) sonsOk = false;
      await r.arrayBuffer();
    }
    assert(sonsOk, 'os 18 OGG de sons/ogg ficam disponíveis em /sons/*.ogg');
    const traversal = await fetch(BASE + '/sons/%2e%2e/%2e%2e/server.js');
    assert(traversal.status === 403 || traversal.status === 404, 'rota /sons não escapa de sons/ogg');
    const cssText = await (await fetch(BASE + '/style.css')).text();
    const visStates = ['public', 'code', 'private'].map((v) => ({
      html: new RegExp(`data-cfg-vis="${v}"`).test(htmlText),
      css: new RegExp(`\\.vis-opt\\.active\\[data-cfg-vis="${v}"\\]`).test(cssText),
    }));
    assert(visStates.every((s) => s.html && s.css), 'opções Pública/Código/Privada têm estado ativo estilizado (data-cfg-vis)');

    await testRoomWithBots();
    await testBotLevels();
    await testBombPredictionAck();
    await testTwoHumansFullMatch();
    await testRoomFullAndLeave();
    await testLobbyDisconnectFreesSlot();
    await testArenaEvents();
    await testSettingsAndPrivateRoom();
    await testSpectators();
    await testRoomsApi();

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
