#!/usr/bin/env node
'use strict';

/*
 * botlab.js — FERRAMENTA DE DESENVOLVIMENTO (não faz parte do jogo oficial).
 *
 * Roda partidas só com bots, headless, direto no servidor autoritativo
 * (server.js importado como módulo — nada é escutado em porta nenhuma), com
 * clock virtual e Math.random semeado para reproduzir a mesma partida.
 * Nenhum arquivo de public/ é tocado e o servidor oficial (`node server.js`)
 * continua exatamente igual.
 *
 * Uso:
 *   node scripts/botlab.js [opções]
 *   npm run botlab -- --bots 3 --difficulty medium --seed 7 --out trace.json
 *
 * Opções:
 *   --bots N               quantidade de bots (2..4; padrão 3)
 *   --difficulty LISTA     easy|medium|hard (vírgula por bot) ou mixed; padrão medium
 *   --chars LISTA          ids de shared/characters.js (ex.: robo,neve,maga,lancador; vírgula por bot) ou random (padrão random)
 *   --rounds N             para após N rodadas concluídas (0 = joga a partida até alguém vencer)
 *   --max-time MS          limite de tempo virtual em ms (padrão 600000 = 10 min)
 *   --seed S               semente do PRNG (número ou texto; padrão 1)
 *   --speed X              0 = o mais rápido possível (padrão); 1 = tempo real; 10 = 10×
 *   --sample-ms MS         intervalo das amostras de posição no trace (padrão 100 ms virtuais)
 *   --time-limit SEG       tempo limite da rodada em segundos (60|90|120|150|180; padrão 90 do servidor)
 *   --out ARQ              grava o trace JSON (meta + summary + events + samples)
 *   --quiet                só imprime o resumo final
 *   --json                 imprime o JSON do resumo em vez do relatório legível
 *   --help                 esta ajuda
 */

const fs = require('fs');
const path = require('path');
// Personagens válidos vêm do manifesto (fonte única): qualquer personagem
// registrado em shared/characters.js é aceito por --chars, sem lista fixa aqui.
const manifest = require(path.join(__dirname, '..', 'shared', 'characters.js'));

// ---------------------------------------------------------------------------
// PRNG semeado (mulberry32) — substitui Math.random durante a execução
// ---------------------------------------------------------------------------
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(a) {
  let x = (typeof a === 'number' && Number.isFinite(a) ? a : hashSeed(String(a))) >>> 0;
  return function rng() {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;

function parseList(str, n) {
  if (str == null || str === '' || str === 'mixed') return [];
  const parts = String(str)
    .split(/[,;]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const out = [];
  for (let i = 0; i < n; i++) out.push(parts[i % parts.length]);
  return out;
}

// ---------------------------------------------------------------------------
// Helpers de leitura do estado (casas cobertas por uma bomba plantada etc.)
// ---------------------------------------------------------------------------
function coveredCells(S, room, ev) {
  const out = [];
  if (ev.kind === 'nuke') {
    for (const [x, y] of S.nukeBlastCellsAt(ev.ex, ev.ey, ev.range, room.map)) out.push([x, y]);
    return out;
  }
  out.push([ev.x, ev.y]);
  const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  for (const [dx, dy] of dirs) {
    for (let i = 1; i <= ev.range; i++) {
      const x = ev.x + dx * i;
      const y = ev.y + dy * i;
      if (x < 0 || y < 0 || x >= S.COLS || y >= S.ROWS) break;
      const t = room.map[y][x];
      if (t === S.T_WALL) break;
      out.push([x, y]);
      if (t === S.T_BRICK) break;
    }
  }
  return out;
}
function boxTouchesAny(x, y, cells, TILE, HALF) {
  const l = Math.floor((x - HALF) / TILE), r = Math.floor((x + HALF - 0.001) / TILE);
  const t = Math.floor((y - HALF) / TILE), b = Math.floor((y + HALF - 0.001) / TILE);
  for (const [cx, cy] of cells) if (cx >= l && cx <= r && cy >= t && cy <= b) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Execução headless
// ---------------------------------------------------------------------------
async function runBotlab(rawOpts) {
  const opts = Object.assign(
    {
      bots: 3,
      difficulty: 'medium',
      chars: 'random',
      rounds: 0,
      maxTime: 600000,
      seed: 1,
      speed: 0,
      sampleMs: 100,
      timeLimitSec: 0,
      quiet: false,
    },
    rawOpts || {}
  );
  const nBots = Math.max(2, Math.min(4, Math.floor(Number(opts.bots) || 3)));
  const levels = parseList(opts.difficulty, nBots).map((v) => {
    if (v === 'easy' || v === 'facil' || v === 'fácil') return 'easy';
    if (v === 'hard' || v === 'dificil' || v === 'difícil') return 'hard';
    return 'medium';
  });
  for (let i = 0; i < nBots; i++) if (!levels[i]) levels[i] = 'medium';
  let charList = parseList(opts.chars === 'random' ? '' : opts.chars, nBots);
  charList = charList.map((c) => (manifest.isCharacterId(c) ? c : undefined));

  const realRandom = Math.random;
  // O PRNG é instalado antes do require: o sorteio de personagem do addBot e
  // todo o servidor (bricks, power-ups, IA) consomem esta mesma sequência.
  Math.random = mulberry32(opts.seed);
  const S = require(path.join(__dirname, '..', 'server.js'));
  const TILE = S.TILE;
  const HALF = 13;
  const TICK_MS = S.TICK_MS;
  const T_FUSE = S.getFuseMs();

  let output;
  try {
    const roomSettings = { visibility: 'private', allowSpectators: false };
    if (opts.timeLimitSec) roomSettings.timeLimitSec = Number(opts.timeLimitSec);
    const room = S.createRoom('LAB', roomSettings);
    room.devTrace = [];
    const bots = [];
    for (let i = 0; i < nBots; i++) bots.push(S.addBot(room, { level: levels[i], char: charList[i] }));
    const meta = {
      seed: opts.seed,
      tool: 'botlab (dev-only)',
      bots: bots.map((p) => ({
        id: p.id, name: p.name, level: p.botLevel, char: p.char, slot: p.slot,
        precision: S.BOT_LEVELS[p.botLevel] ? S.BOT_LEVELS[p.botLevel].precision : null,
      })),
      options: {
        bots: nBots, difficulty: opts.difficulty, chars: opts.chars, rounds: opts.rounds,
        maxTime: opts.maxTime, sampleMs: opts.sampleMs, speed: opts.speed, fuseMs: T_FUSE,
        timeLimitSec: room.settings ? room.settings.timeLimitSec : null,
      },
      tickMs: TICK_MS,
    };

    const stats = new Map();
    for (const p of bots) {
      stats.set(p.id, {
        id: p.id, name: p.name, level: p.botLevel, char: p.char,
        movedPx: 0, moveMs: 0, maxSpeedPxMs: 0,
        turns: 0, movingTurns: 0,
        stops: 0, centerStops: 0, midCellStops: 0, centerStopMs: 0, midStopMs: 0,
        stopSamples: { center: 0, mid: 0 },
        busyStucks: 0, idleWaits: 0, stuckMs: 0,
        reactionLatencies: [],
        roundDistance: new Map(),
      });
    }

    const T0 = 1_000_000;
    let now = T0;
    S.startMatch(room, now);
    const events = room.devTrace;
    const samples = [];
    const roundsInfo = [];
    let scanIdx = 0;
    let curRound = room.round;
    let roundStartAt = now;
    let prevPhase = room.phase;
    let lastSampleAt = now;
    const roundKills = new Map();
    const track = new Map();
    for (const p of bots) {
      track.set(p.id, {
        alive: true, x: p.x, y: p.y, dir: p.dir, tp: p.teleportSeq || 0,
        lastMovedAt: now, idleFlagged: false, busyFlagged: false,
        stillSince: 0, stillMid: false, stillWaiting: false, stillCounted: false,
        stillMode: 'idle',
      });
    }
    const pendingReaction = new Map();

    function clearRoundTracking(round) {
      for (const p of bots) {
        const t = track.get(p.id);
        t.alive = true;
        t.x = p.x; t.y = p.y; t.dir = p.dir; t.tp = p.teleportSeq || 0;
        t.lastMovedAt = now; t.idleFlagged = false; t.busyFlagged = false;
        t.stillSince = 0; t.stillCounted = false;
      }
      pendingReaction.clear();
      roundKills.set(round, new Set());
      roundStartAt = now;
    }
    clearRoundTracking(room.round);
    events.push({ t: 'roundStart', round: room.round, at: now });

    const maxRounds = Math.max(0, Math.floor(Number(opts.rounds) || 0));
    const maxTime = Math.max(TICK_MS, Number(opts.maxTime) || 600000);
    const speed = Number(opts.speed) || 0;
    const sampleMs = Math.max(TICK_MS, Number(opts.sampleMs) || 100);
    const endAt = T0 + maxTime;
    let stopReason = 'tempo';
    let guard = 0;

    while (guard++ < 4_000_000) {
      if (room.phase === 'matchEnd' || room.phase === 'lobby') { stopReason = 'fim-de-partida'; break; }
      if (now >= endAt) { stopReason = 'tempo'; break; }
      now += TICK_MS;

      // referência pré-tick (quem estava vivo e onde) para medir reação
      const before = new Map();
      for (const p of bots) before.set(p.id, { x: p.x, y: p.y, alive: p.alive, inRound: p.inRound });

      S.tickRoom(room, now);

      // ---- eventos novos do trace (bombas plantadas por outros bots) ----
      for (; scanIdx < events.length; scanIdx++) {
        const ev = events[scanIdx];
        if (ev.t !== 'plant') continue;
        const cells = coveredCells(S, room, ev);
        for (const p of bots) {
          if (p.id === ev.id || !p.inRound || !p.alive || pendingReaction.has(p.id)) continue;
          const b = before.get(p.id);
          if (!b || !b.alive || b.inRound === false) continue;
          if (boxTouchesAny(b.x, b.y, cells, TILE, HALF)) {
            pendingReaction.set(p.id, { since: now, x: b.x, y: b.y, round: room.round });
          }
        }
      }

      // ---- posições / métricas por bot ----
      const roundNo = room.round;
      const playing = room.phase === 'playing';
      for (const p of bots) {
        const t = track.get(p.id);
        const st = stats.get(p.id);
        const aliveNow = !!(p.inRound && p.alive);
        if (playing) {
          const dx = p.x - t.x, dy = p.y - t.y;
          const dist = Math.hypot(dx, dy);
          const tpNow = p.teleportSeq || 0;
          const tpChanged = tpNow !== t.tp;
          const blinkJump = dist > 1.5 * TILE; // teleporte da Maga (o andar normal fica < 0,4 casa/tick)
          const hold = !!(p.ai && p.ai.nukeHold);
          const movingNow = aliveNow && dist > 0.25 && !tpChanged && !blinkJump && !hold;
          const ai = p.ai || {};
          const waitUntil = ai.waitUntil || 0;
          const mode = ai.mode || 'idle';
          const hasPlan = !!ai.path && ai.path.length > 0;

          if (movingNow) {
            const sp = dist / TICK_MS; // px/ms
            st.movedPx += dist;
            st.moveMs += TICK_MS;
            if (sp > st.maxSpeedPxMs) st.maxSpeedPxMs = sp;
            st.roundDistance.set(roundNo, (st.roundDistance.get(roundNo) || 0) + dist);
            t.lastMovedAt = now;
            t.idleFlagged = false;
            t.busyFlagged = false;
          }
          // trocas de direção (enquanto vivo)
          if (aliveNow && p.dir >= 1 && p.dir <= 4 && t.dir >= 1 && t.dir <= 4 && p.dir !== t.dir) {
            st.turns++;
            if (movingNow) st.movingTurns++;
          }

          // paradas (imóvel por >= 1 tick depois de ter andado)
          if (aliveNow && !movingNow && !hold) {
            const cellCx = (Math.floor(p.x / TILE) + 0.5) * TILE;
            const cellCy = (Math.floor(p.y / TILE) + 0.5) * TILE;
            const offCenter = Math.hypot(p.x - cellCx, p.y - cellCy) > 5;
            if (!t.stillSince) {
              t.stillSince = now;
              t.stillCounted = false;
            }
            const stillMs = now - t.stillSince;
            const waiting = now < waitUntil;
            // parada no meio da casa (hesitação/corrida interrompida): >= 60 ms
            // entre casas; parada no centro (chegou/decidiu): >= 200 ms
            if (!t.stillCounted && !waiting) {
              if (offCenter && stillMs >= TICK_MS) {
                t.stillCounted = true;
                st.midCellStops++;
                st.stops++;
                events.push({
                  t: 'stop', id: p.id, at: now, x: round1(p.x), y: round1(p.y),
                  mid: true, mode, round: roundNo,
                });
              } else if (!offCenter && stillMs >= 200) {
                t.stillCounted = true;
                st.centerStops++;
                st.stops++;
              }
            }
            // travamento com plano ativo (andando/fugindo/perseguindo): deveria
            // estar saindo do lugar e não sai em >= 900 ms.
            if (aliveNow && mode !== 'idle' && hasPlan && now >= waitUntil && now - t.lastMovedAt >= 900 && !t.busyFlagged) {
              t.busyFlagged = true;
              st.busyStucks++;
              events.push({
                t: 'stuckDetected', kind: 'plano', id: p.id, at: now, x: round1(p.x), y: round1(p.y),
                ms: now - t.lastMovedAt, mode, round: roundNo,
              });
            }
            // parado sem plano (esperando fogo/bomba/hesitação): >= 1500 ms
            if (aliveNow && mode === 'idle' && !hasPlan && now >= waitUntil && now - t.lastMovedAt >= 1500 && !t.idleFlagged) {
              t.idleFlagged = true;
              st.idleWaits++;
              events.push({
                t: 'stuckDetected', kind: 'parado', id: p.id, at: now, x: round1(p.x), y: round1(p.y),
                ms: now - t.lastMovedAt, mode, round: roundNo,
              });
            }
          } else if (!aliveNow || hold || movingNow) {
            t.stillSince = 0;
            t.stillCounted = false;
          }

          // reação a bomba de outro bot que ameaça a caixa do bot
          const pr = pendingReaction.get(p.id);
          if (pr) {
            if (!aliveNow || roundNo !== pr.round) {
              pendingReaction.delete(p.id);
            } else if (Math.hypot(p.x - pr.x, p.y - pr.y) > 1.5) {
              const lat = now - pr.since;
              st.reactionLatencies.push(lat);
              events.push({ t: 'reaction', id: p.id, at: now, ms: lat, round: roundNo });
              pendingReaction.delete(p.id);
            } else if (now - pr.since > 1800) {
              pendingReaction.delete(p.id);
            }
          }
        }
        // mortes (inclusive fechamento da arena, que não gera trace 'die')
        if (t.alive && !aliveNow && p.inRound !== false && roundKills.has(roundNo)) {
          roundKills.get(roundNo).add(p.id);
        }
        t.alive = aliveNow;
        t.x = p.x; t.y = p.y;
        if (p.dir >= 1 && p.dir <= 4) t.dir = p.dir;
        t.tp = p.teleportSeq || 0;
      }

      // amostras de posição
      if (now - lastSampleAt >= sampleMs || now - T0 === TICK_MS) {
        lastSampleAt = now;
        samples.push({
          at: now - T0,
          r: room.round,
          p: bots.map((p) => {
            const ai = p.ai || {};
            return [
              p.id, round1(p.x), round1(p.y), p.dir || 0,
              p.inRound && p.alive ? 1 : 0, (ai.mode || '?')[0],
            ];
          }),
        });
      }

      // ---- transições de rodada / partida ----
      if (prevPhase === 'playing' && room.phase !== 'playing') {
        const w = room.winnerId ? room.players.get(room.winnerId) : null;
        const info = {
          round: room.round,
          winnerId: room.winnerId || null,
          winnerName: w ? w.name : null,
          winnerChar: w ? w.char : null,
          winnerLevel: w ? w.botLevel : null,
          durationMs: now - roundStartAt,
          at: now,
        };
        roundsInfo.push(info);
        events.push({
          t: 'roundEnd', round: room.round, winnerId: room.winnerId || null, winnerName: info.winnerName,
          scores: bots.map((p) => [p.id, p.score]), at: now,
        });
      }
      if (room.phase === 'playing' && room.round !== curRound) {
        // Se a meta de rodadas já foi atingida, para aqui sem contar a próxima.
        if (maxRounds > 0 && roundsInfo.length >= maxRounds) { stopReason = 'rodadas'; break; }
        curRound = room.round;
        clearRoundTracking(room.round);
        events.push({ t: 'roundStart', round: room.round, at: now });
      }
      prevPhase = room.phase;
      if (maxRounds > 0 && roundsInfo.length >= maxRounds) { stopReason = 'rodadas'; break; }
      if (speed > 0) {
        const waitMs = TICK_MS / speed;
        await sleep(waitMs > 1 ? waitMs : 1);
      }
    }

    // rodada em andamento quando o limite (tempo) estourou: registra como incompleta
    const currentIncomplete = stopReason === 'tempo' && room.phase === 'playing' &&
      !(maxRounds > 0 && roundsInfo.length >= maxRounds) &&
      !roundsInfo.some((r) => r.round === room.round);

    // ---- agrega eventos do trace em resumo ----
    const perId = {};
    for (const p of bots) {
      const st = stats.get(p.id);
      const rl = st.reactionLatencies;
      perId[p.id] = {
        id: p.id, name: p.name, level: p.botLevel, char: p.char, score: p.score,
        precision: S.BOT_LEVELS[p.botLevel] ? S.BOT_LEVELS[p.botLevel].precision : null,
        movedPx: round1(st.movedPx),
        speedAvgCellsPerSec: st.moveMs ? round2(st.movedPx / st.moveMs * 1000 / TILE) : 0,
        speedCruiseCellsPerSec: round2(48 / S.stepMsForPlayer(p) * 1000 / TILE),
        maxSpeedCellsPerSec: round2(st.maxSpeedPxMs * 1000 / TILE),
        fastSamples: 0,
        turns: st.turns,
        movingTurns: st.movingTurns,
        stops: st.stops,
        centerStops: st.centerStops,
        midCellStops: st.midCellStops,
        stuckPlan: st.busyStucks,
        idleWait: st.idleWaits,
        reactionLatencies: rl.slice(),
        reactionAvgMs: rl.length ? Math.round(rl.reduce((a, b) => a + b, 0) / rl.length) : null,
        roundDistance: Object.fromEntries([...st.roundDistance.entries()].map(([k, v]) => [k, round1(v)])),
        plants: { default: 0, extra: 0, nuke: 0 },
        nukeCharges: 0, nukeLaunches: 0, nukeAborts: 0, nukeFails: 0, nukeMoves: 0,
        abilities: [], abilityOk: 0, abilityFail: 0, pushes: 0, shieldBreaks: 0, slips: 0, hesitates: 0,
        pickups: { b: 0, f: 0, s: 0, n: 0 },
        deaths: [], selfDeaths: 0,
      };
    }
    const nukeList = [];
    const nukeByBombId = new Map(); // bombId -> { explode, victims[] }
    const plants = [];
    const abilities = [];
    const deaths = [];
    const reactions = [];
    const abilityWhy = {};
    let bricksBroken = 0;
    for (const ev of events) {
      const pid = ev.id;
      const me = perId[pid];
      if (ev.t === 'plant') {
        if (me) me.plants[ev.kind || 'default'] = (me.plants[ev.kind || 'default'] || 0) + 1;
        plants.push({ at: ev.at - T0, id: pid, kind: ev.kind, x: ev.x, y: ev.y, ex: round1(ev.ex), ey: round1(ev.ey), range: ev.range });
      } else if (ev.t === 'nukeMove') {
        if (me) me.nukeMoves++;
      } else if (ev.t === 'nukeCharge') {
        if (me) me.nukeCharges++;
        nukeList.push({ id: pid, chargeAt: ev.at - T0, ex: ev.ex, ey: ev.ey, radius: ev.radius, status: 'charging' });
      } else if (ev.t === 'nukeAbort') {
        if (me) me.nukeAborts++;
        for (let i = nukeList.length - 1; i >= 0; i--) {
          const n = nukeList[i];
          if (n.id === pid && n.status === 'charging') {
            n.status = 'aborted'; n.abortWhy = ev.why; n.heldMs = Math.round(ev.held); n.abortAt = ev.at - T0;
            break;
          }
        }
      } else if (ev.t === 'nukeLaunch') {
        if (me) me.nukeLaunches++;
        for (let i = nukeList.length - 1; i >= 0; i--) {
          const n = nukeList[i];
          if (n.id === pid && n.status === 'charging') {
            n.status = 'launched';
            n.bomb = ev.bomb; n.launchAt = ev.at - T0; n.heldMs = ev.held;
            n.radius = ev.radius; n.cells = ev.cells;
            break;
          }
        }
      } else if (ev.t === 'nukeFail') {
        if (me) me.nukeFails++;
      } else if (ev.t === 'explode') {
        if (ev.kind === 'nuke') {
          const rec = nukeByBombId.get(ev.bomb) || { victims: [] };
          rec.explode = { at: ev.at - T0, cells: ev.cells, ex: ev.ex, ey: ev.ey, radius: ev.range };
          nukeByBombId.set(ev.bomb, rec);
        }
      } else if (ev.t === 'ability') {
        const a = { at: ev.at - T0, id: pid, char: ev.char, ok: ev.ok, why: ev.why || null, code: ev.code || null };
        if (ev.latency != null) a.latency = ev.latency;
        abilities.push(a);
        if (me) {
          me.abilities.push(a);
          if (ev.ok) me.abilityOk++; else me.abilityFail++;
          const k = `${ev.char}:${ev.why || '?'}:${ev.ok ? 'ok' : 'falha'}${!ev.ok && ev.code ? ':' + ev.code : ''}`;
          abilityWhy[k] = (abilityWhy[k] || 0) + 1;
        }
      } else if (ev.t === 'push') {
        if (me) me.pushes++;
      } else if (ev.t === 'shieldBreak') {
        if (me) me.shieldBreaks++;
      } else if (ev.t === 'slip') {
        if (me) me.slips++;
      } else if (ev.t === 'hesitate') {
        if (me) me.hesitates++;
      } else if (ev.t === 'pickup') {
        if (me) me.pickups[ev.kind] = (me.pickups[ev.kind] || 0) + 1;
      } else if (ev.t === 'brick') {
        bricksBroken++;
      } else if (ev.t === 'die') {
        const d = {
          at: ev.at != null ? ev.at - T0 : null, id: pid, by: ev.by || null, kind: ev.kind || null,
          self: !!ev.self, boom: ev.boom != null ? ev.boom : null, x: round1(ev.x), y: round1(ev.y),
        };
        deaths.push(d);
        if (me) {
          me.deaths.push(d);
          if (d.self) me.selfDeaths++;
        }
        if (ev.boom != null) {
          const rec = nukeByBombId.get(ev.boom) || { victims: [] };
          rec.victims.push(pid);
          nukeByBombId.set(ev.boom, rec);
        }
      } else if (ev.t === 'reaction') {
        reactions.push({ at: ev.at - T0, id: pid, ms: ev.ms });
      }
    }
    // completa a lista de NUKEs com a explosão/vítimas pelo id da bomba
    for (const n of nukeList) {
      if (n.bomb != null && nukeByBombId.has(n.bomb)) {
        const rec = nukeByBombId.get(n.bomb);
        if (rec.explode) {
          n.exploded = true;
          n.explodeAt = rec.explode.at;
          n.blastCells = rec.explode.cells;
        }
        n.victimIds = rec.victims.slice();
        n.victims = rec.victims.length;
        n.selfHarm = rec.victims.includes(n.id);
      } else {
        n.victims = 0;
        n.victimIds = [];
        n.selfHarm = false;
      }
    }
    const nukeSummary = {
      charges: nukeList.length,
      aborted: nukeList.filter((n) => n.status === 'aborted').length,
      launches: nukeList.filter((n) => n.status === 'launched').length,
      explosions: nukeList.filter((n) => n.exploded).length,
      selfHarm: nukeList.filter((n) => n.selfHarm).length,
      totalVictims: nukeList.reduce((a, n) => a + (n.victims || 0), 0),
      minHeldMs: nukeList.filter((n) => n.heldMs != null).reduce((m, n) => Math.min(m, n.heldMs), Infinity),
      list: nukeList.map((n) => ({
        id: n.id, status: n.status, chargeAt: n.chargeAt, ex: round1(n.ex), ey: round1(n.ey),
        radius: n.radius, cells: n.cells != null ? n.cells : null,
        heldMs: n.heldMs != null ? n.heldMs : null, launchAt: n.launchAt != null ? n.launchAt : null,
        abortAt: n.abortAt != null ? n.abortAt : null, abortWhy: n.abortWhy || null,
        explodeAt: n.explodeAt != null ? n.explodeAt : null,
        victims: n.victims || 0, victimIds: n.victimIds || [], selfHarm: !!n.selfHarm,
      })),
    };
    if (nukeSummary.minHeldMs === Infinity) nukeSummary.minHeldMs = null;

    if (currentIncomplete) {
      const w = room.winnerId ? room.players.get(room.winnerId) : null;
      roundsInfo.push({
        round: room.round, winnerId: room.winnerId || null, winnerName: w ? w.name : null,
        winnerChar: null, winnerLevel: null, durationMs: now - roundStartAt, at: now, incomplete: true,
      });
    }
    const champion = room.championId ? room.players.get(room.championId) : null;
    const players = bots.map((p) => perId[p.id]);
    const summary = {
      seed: opts.seed,
      virtualMs: now - T0,
      stopReason,
      roundsPlayed: roundsInfo.filter((r) => !r.incomplete).length,
      round: room.round,
      phase: room.phase,
      champion: champion ? { id: champion.id, name: champion.name, char: champion.char, level: champion.botLevel } : null,
      scores: bots.map((p) => ({ id: p.id, name: p.name, char: p.char, level: p.botLevel, score: p.score })),
      rounds: roundsInfo.map((r) => ({
        round: r.round, winnerId: r.winnerId, winnerName: r.winnerName, winnerChar: r.winnerChar || null,
        winnerLevel: r.winnerLevel || null, durationMs: r.durationMs, incomplete: !!r.incomplete,
      })),
      nukes: nukeSummary,
      abilities: {
        total: abilities.length,
        ok: abilities.filter((a) => a.ok).length,
        failed: abilities.filter((a) => !a.ok).length,
        byCharWhy: abilityWhy,
      },
      plants: { default: 0, extra: 0, nuke: 0 },
      bricksBroken,
      deaths: deaths.length,
      selfDeaths: players.reduce((a, p) => a + p.selfDeaths, 0),
      stuckPlan: players.reduce((a, p) => a + p.stuckPlan, 0),
      idleWait: players.reduce((a, p) => a + p.idleWait, 0),
      midCellStops: players.reduce((a, p) => a + p.midCellStops, 0),
      reactionSamples: reactions.length,
      reactionAvgMs: reactions.length ? Math.round(reactions.reduce((a, r) => a + r.ms, 0) / reactions.length) : null,
      players,
    };
    for (const k of Object.keys(summary.plants)) summary.plants[k] = players.reduce((a, p) => a + (p.plants[k] || 0), 0);

    const trace = { meta, summary, events, samples };
    output = { summary, events, samples, trace, meta };
  } finally {
    Math.random = realRandom;
  }
  return output;
}

// ---------------------------------------------------------------------------
// Relatório legível
// ---------------------------------------------------------------------------
function formatReport(res) {
  const s = res.summary;
  const meta = res.meta;
  const L = [];
  L.push(
    `Botlab (dev) — seed=${s.seed} bots=${meta.bots.length} duração virtual=${(s.virtualMs / 1000).toFixed(1)}s ` +
      `rodadas=${s.roundsPlayed} fase=${s.phase} (${s.stopReason})`
  );
  L.push(`Bots: ${meta.bots.map((b) => `${b.name} [${b.level}/${b.char}]`).join(', ')}`);
  L.push(`Campeão: ${s.champion ? `${s.champion.name} (${s.champion.level}/${s.champion.char})` : '—'}  Placar: ${s.scores.map((p) => `${p.name}=${p.score}`).join(' ')}`);
  L.push('');
  L.push('Rodadas:');
  if (!s.rounds.length) L.push('  (nenhuma rodada concluída)');
  for (const r of s.rounds) {
    L.push(
      `  #${r.round} vencedor=${r.winnerName || '—'}${r.winnerLevel ? ` [${r.winnerLevel}/${r.winnerChar || '?'}]` : ''}` +
        ` duração=${(r.durationMs / 1000).toFixed(1)}s${r.incomplete ? ' [incompleta]' : ''}`
    );
  }
  L.push('');
  L.push('Por bot:');
  for (const p of s.players) {
    L.push(
      `  ${p.name} [${p.level}${p.precision != null ? `/precisão ${Number(p.precision).toFixed(2)}` : ''}/${p.char}] pts=${p.score} dist=${(p.movedPx / 48).toFixed(1)} casas` +
        ` vel: média=${p.speedAvgCellsPerSec.toFixed(2)} cruzeiro=${p.speedCruiseCellsPerSec.toFixed(2)} máx=${p.maxSpeedCellsPerSec.toFixed(2)} casas/s`
    );
    L.push(
      `    curvas=${p.turns} (andando=${p.movingTurns}) paradas=${p.stops} (centro=${p.centerStops}, entre-casas=${p.midCellStops})` +
        ` travado-com-plano=${p.stuckPlan} parado-sem-plano=${p.idleWait} hesitações=${p.hesitates} deslizes=${p.slips}` +
        (p.reactionAvgMs != null ? ` reação~${p.reactionAvgMs}ms (${p.reactionLatencies.length})` : '')
    );
    L.push(
      `    bombas=${p.plants.default} extras=${p.plants.extra} NUKE=${p.plants.nuke}` +
        ` (reposicionou=${p.nukeMoves} cargas=${p.nukeCharges} lançadas=${p.nukeLaunches} abortadas=${p.nukeAborts} falhas=${p.nukeFails})` +
        ` habilidades ok=${p.abilityOk} falhas=${p.abilityFail} empurrões=${p.pushes} escudo-quebrado=${p.shieldBreaks}` +
        ` powerups=${JSON.stringify(p.pickups)} mortes=${p.deaths.length} autodano=${p.selfDeaths}`
    );
    if (p.abilities.length) {
      const grouped = {};
      for (const a of p.abilities) {
        const k = `${a.why || '?'}:${a.ok ? 'ok' : 'falha' + (a.code ? ':' + a.code : '')}`;
        grouped[k] = (grouped[k] || 0) + 1;
      }
      L.push(`    habilidades: ${Object.entries(grouped).map(([k, v]) => `${k}×${v}`).join(', ')}`);
    }
    if (p.deaths.length) {
      L.push(
        `    mortes: ${p.deaths
          .map((d) => `t=${(d.at / 1000).toFixed(1)}s ${d.kind || '?'}${d.self ? ' (autodano)' : d.by ? ` por ${d.by}` : ''}`)
          .join('; ')}`
      );
    }
  }
  L.push('');
  L.push(
    `NUKE: cargas=${s.nukes.charges} abortadas=${s.nukes.aborted} lançamentos=${s.nukes.launches} ` +
      `explosões=${s.nukes.explosions} vítimas=${s.nukes.totalVictims} autodano=${s.nukes.selfHarm}` +
      (s.nukes.minHeldMs != null ? ` cargaMín=${s.nukes.minHeldMs}ms` : '')
  );
  for (const n of s.nukes.list) {
    L.push(
      `  ${n.id} ${n.status}${n.heldMs != null ? ` (${n.heldMs}ms)` : ''} centro=(${n.ex.toFixed(1)},${n.ey.toFixed(1)})px raio=${n.radius}` +
        `${n.cells != null ? ` casas=${n.cells}` : ''}${n.explodeAt != null ? ` explode=${(n.explodeAt / 1000).toFixed(1)}s` : ''}` +
        `${n.victims ? ` vítimas=${n.victims}${n.victimIds ? ' [' + n.victimIds.join(',') + ']' : ''}` : ''}` +
        `${n.selfHarm ? ' AUTODANO' : ''}${n.abortWhy ? ` motivo=${n.abortWhy}` : ''}`
    );
  }
  L.push('');
  L.push(`Habilidades: total=${s.abilities.total} ok=${s.abilities.ok} falhas=${s.abilities.failed}`);
  if (Object.keys(s.abilities.byCharWhy).length) {
    L.push(`  ${Object.entries(s.abilities.byCharWhy).map(([k, v]) => `${k}×${v}`).join(', ')}`);
  }
  L.push(
    `Tijolos quebrados=${s.bricksBroken} bombas=${s.plants.default}+${s.plants.extra} extras mortes=${s.deaths}` +
      ` autodano=${s.selfDeaths} travado-com-plano=${s.stuckPlan} parado-sem-plano=${s.idleWait}` +
      ` paradas-entre-casas=${s.midCellStops} reações=${s.reactionSamples}` +
      `${s.reactionAvgMs != null ? ` (~${s.reactionAvgMs}ms)` : ''}`
  );
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (!a.startsWith('--')) continue;
    let val = null;
    const eq = a.indexOf('=');
    if (eq !== -1) {
      val = a.slice(eq + 1);
      a = a.slice(0, eq);
    }
    const key = a.slice(2);
    const next = () => {
      if (val != null) return val;
      const v = argv[i + 1];
      if (v !== undefined && !v.startsWith('--')) {
        i++;
        return v;
      }
      return true;
    };
    switch (key) {
      case 'bots': o.bots = Number(next()); break;
      case 'difficulty': case 'level': o.difficulty = String(next()); break;
      case 'chars': case 'char': o.chars = String(next()); break;
      case 'rounds': o.rounds = Number(next()); break;
      case 'max-time': o.maxTime = Number(next()); break;
      case 'seed': { const v = next(); o.seed = /^-?\d+$/.test(String(v)) ? Number(v) : String(v); break; }
      case 'speed': o.speed = Number(next()); break;
      case 'sample-ms': o.sampleMs = Number(next()); break;
      case 'time-limit': case 'time': o.timeLimitSec = Number(next()); break;
      case 'out': o.out = String(next()); break;
      case 'quiet': o.quiet = true; break;
      case 'json': o.json = true; break;
      case 'help': case 'h': o.help = true; break;
      default: break;
    }
  }
  return o;
}

const HELP = fs.readFileSync(__filename, 'utf8').split('*/')[0].split('/*')[1].replace(/^ \* ?/gm, '').trim();

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return;
  }
  const res = await runBotlab(args);
  if (args.out) {
    const outPath = path.resolve(process.cwd(), args.out);
    fs.writeFileSync(outPath, JSON.stringify(res.trace));
    if (!args.json) console.log(`Trace gravado em ${outPath} (${res.events.length} eventos, ${res.samples.length} amostras)`);
  }
  if (args.json) console.log(JSON.stringify(res.summary, null, 2));
  else console.log(formatReport(res));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { runBotlab, formatReport, mulberry32 };
