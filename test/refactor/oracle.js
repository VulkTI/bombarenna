#!/usr/bin/env node
'use strict';

/*
 * Oráculo determinístico da refatoração.
 *
 * Gera um retrato canônico do comportamento do servidor (bots + partidas
 * in-process com relógio virtual e semente fixa) para comparar antes/depois
 * de cada etapa da refatoração. Nada aqui abre porta nem usa tempo real.
 *
 * Uso:
 *   node test/refactor/oracle.js --out caminho.json
 *   node test/refactor/oracle.js --compare baseline.json
 *
 * Saída: JSON com três blocos:
 *   - contratos: nomes/tipos dos exports do server.js e constantes públicas;
 *   - botlab: resumos de partidas só com bots em várias sementes/cartas;
 *   - mapas: hashes por tick + resultado/estado final de partidas só com bots
 *     nos dois mapas (inclui eventos de arena e habilidades).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const { runBotlab, mulberry32 } = require(path.join(ROOT, 'scripts', 'botlab.js'));

function sha(obj) {
  return crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex');
}

function contratos() {
  // require tardio: os cenários de mapa trocam Math.random e criam salas.
  const S = require(path.join(ROOT, 'server.js'));
  const tipos = {};
  for (const k of Object.keys(S).sort()) {
    const v = S[k];
    tipos[k] = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
  }
  const constantes = [
    'COLS', 'ROWS', 'TILE', 'T_EMPTY', 'T_WALL', 'T_BRICK', 'NUKE_RADIUS', 'NUKE_RADIUS_STEP',
    'NUKE_RADIUS_MAX', 'NUKE_HOLD_MS', 'NUKE_TARGET_MAX_DIST', 'FUSE_MS', 'FLAME_MS', 'TICK_MS',
    'STEP_BASE', 'ROUND_DELAY_MS', 'MATCH_TARGET',
  ];
  const valores = {};
  for (const k of constantes) valores[k] = S[k];
  return { exportOrder: Object.keys(S), exports: tipos, constantes: valores, chars: S.CHARS, botLevels: Object.keys(S.BOT_LEVELS).sort() };
}

async function botlab() {
  const casos = [
    { bots: 4, difficulty: 'medium', chars: 'random', seed: 1, rounds: 3 },
    { bots: 3, difficulty: 'easy,medium,hard', chars: 'robo,neve,maga', seed: 7, rounds: 3 },
    { bots: 4, difficulty: 'mixed', chars: 'robo,neve,maga,lancador', seed: 3, rounds: 2 },
    { bots: 4, difficulty: 'mixed', chars: 'robo,neve,maga,lancador', seed: 11, rounds: 2 },
    { bots: 2, difficulty: 'hard,hard', chars: 'lancador,neve', seed: 5, rounds: 3 },
    { bots: 3, difficulty: 'hard', chars: 'maga,maga,robo', seed: 9, rounds: 2 },
    { bots: 4, difficulty: 'easy', chars: 'random', seed: 21, rounds: 2 },
    { bots: 3, difficulty: 'medium', chars: 'random', seed: 42, timeLimitSec: 60, rounds: 2 },
  ];
  const out = [];
  for (const c of casos) {
    const res = await runBotlab(Object.assign({ quiet: true }, c));
    out.push({ caso: c, resumo: res.summary });
  }
  return out;
}

function cenarioMapa({ mapId, seed, levels, chars, maxTicks, rounds }) {
  const S = require(path.join(ROOT, 'server.js'));
  const realRandom = Math.random;
  Math.random = mulberry32(seed);
  const TICK = S.TICK_MS;
  try {
    const code = ('OR' + mapId.replace(/[^a-z]/gi, '').slice(0, 4) + seed).toUpperCase().slice(0, 8);
    const room = S.createRoom(code, {
      visibility: 'private', allowSpectators: false, mapId, timeLimitSec: 90, difficulty: 'normal',
    });
    const bots = [];
    for (let i = 0; i < chars.length; i++) {
      bots.push(S.addBot(room, { level: levels[i], char: chars[i] }));
      bots[i].ai.thinkAt = 0;
    }
    const t0 = 100000;
    S.startMatch(room, t0);
    let now = t0;
    const hashes = [];
    const roundsSeen = [];
    let prevRound = room.round;
    let prevPhase = room.phase;
    for (let i = 0; i < maxTicks; i++) {
      now += TICK;
      S.tickRoom(room, now);
      if (i % 5 === 0) hashes.push(sha(S.snapshot(room, now)));
      if (room.round !== prevRound && prevPhase === 'playing') {
        roundsSeen.push({ round: prevRound, winnerId: room.winnerId || null, reason: room.lastRoundReason || null });
        prevRound = room.round;
      }
      prevPhase = room.phase;
      if (room.phase !== 'playing' && roundsSeen.length >= rounds) break;
    }
    const finalSnap = S.snapshot(room, now);
    const out = {
      mapId, seed, levels, chars,
      ticks: hashes.length,
      hashes,
      rounds: roundsSeen,
      scores: bots.map((p) => ({ id: p.id, char: p.char, level: p.botLevel, score: p.score })),
      finalHash: sha(finalSnap),
      finalPhase: room.phase,
      finalRound: room.round,
    };
    S.rooms.delete(room.code);
    return out;
  } finally {
    Math.random = realRandom;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const iOut = args.indexOf('--out');
  const iCmp = args.indexOf('--compare');

  const data = {
    contratos: contratos(),
    botlab: await botlab(),
    mapas: [
      cenarioMapa({ mapId: 'arena-voltaica', seed: 1, levels: ['hard', 'medium', 'hard', 'easy'], chars: ['robo', 'neve', 'maga', 'lancador'], maxTicks: 4000, rounds: 3 }),
      cenarioMapa({ mapId: 'arena-voltaica', seed: 4, levels: ['medium', 'hard', 'hard'], chars: ['maga', 'lancador', 'robo'], maxTicks: 4000, rounds: 2 }),
      cenarioMapa({ mapId: 'campos-gramados', seed: 1, levels: ['hard', 'medium', 'hard', 'easy'], chars: ['robo', 'neve', 'maga', 'lancador'], maxTicks: 4000, rounds: 3 }),
      cenarioMapa({ mapId: 'campos-gramados', seed: 6, levels: ['medium', 'hard', 'hard'], chars: ['lancador', 'neve', 'maga'], maxTicks: 4000, rounds: 2 }),
    ],
  };

  const text = JSON.stringify(data, null, 1);
  if (iOut >= 0) {
    fs.writeFileSync(path.resolve(process.cwd(), args[iOut + 1]), text);
    console.log('oráculo gravado em', args[iOut + 1]);
  }
  if (iCmp >= 0) {
    const base = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), args[iCmp + 1]), 'utf8'));
    const diffs = [];
    if (JSON.stringify(base.contratos) !== JSON.stringify(data.contratos)) diffs.push('contratos');
    if (base.botlab.length !== data.botlab.length) diffs.push('botlab (tamanho)');
    else base.botlab.forEach((b, i) => { if (JSON.stringify(b) !== JSON.stringify(data.botlab[i])) diffs.push('botlab[' + i + '] seed ' + b.caso.seed); });
    if (base.mapas.length !== data.mapas.length) diffs.push('mapas (tamanho)');
    else base.mapas.forEach((m, i) => {
      const n = data.mapas[i];
      if (JSON.stringify(m) !== JSON.stringify(n)) {
        const which = ['hashes', 'rounds', 'scores', 'finalHash', 'finalPhase', 'finalRound', 'ticks'].filter((k) => JSON.stringify(m[k]) !== JSON.stringify(n[k]));
        let first = -1;
        if (which.includes('hashes')) { for (let k = 0; k < m.hashes.length; k++) if (m.hashes[k] !== n.hashes[k]) { first = k; break; } }
        diffs.push(`mapas[${i}] ${m.mapId} seed ${m.seed}: ${which.join(',')}${first >= 0 ? ' (1º hash diferente no índice ' + first + ')' : ''}`);
      }
    });
    if (diffs.length) {
      console.error('DIVERGÊNCIA:\n - ' + diffs.join('\n - '));
      process.exit(1);
    }
    console.log('ORÁCULO IDÊNTICO À LINHA DE BASE');
  }
  if (iOut < 0 && iCmp < 0) console.log(text);
}

main().catch((e) => { console.error(e); process.exit(1); });
