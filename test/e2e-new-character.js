#!/usr/bin/env node
'use strict';

/*
 * E2E de personagem NOVO — ponta a ponta numa CÓPIA TEMPORÁRIA do projeto.
 *
 * Adiciona um personagem sintético ("Canário") com TODAS as peças próprias
 * (4 sprites direcionais, arte de card/canvas, bomba + spritesheet de explosão,
 * ícone/textos da habilidade, 3 ícones + 3 artes de arena de bot), mas
 * reutilizando as mecânicas compartilhadas:
 *   - `ability.kind: 'throw'` com `ability.id: 'lancar'` próprio, params
 *     próprios (range 2, cooldownMs 4500, minFuseMs 1000, flightSpeed 0.25) e
 *     handler `src/server/characters/abilities/canario.js` que só reexporta
 *     `throwAbilityUse` (mira/arremesso genéricos no servidor e no cliente);
 *   - `bot.strategy: 'lancador'` (estratégia de bot compartilhada).
 *
 * O teste NÃO altera o projeto original: copia server.js, shared, src, public,
 * scripts e node_modules para uma pasta temporária, injeta o personagem no
 * manifesto compartilhado e valida:
 *   1. build do cliente + check-characters (5 personagens) no projeto copiado;
 *   2. tabelas geradas no cliente (CHARS com abilityKind/params, CHAR_DIR_ARTS,
 *      CHAR_BOMB_FX, BOT_LEVELS) e mira genérica do cliente (resolveClientThrowTarget
 *      com range 2 vs 3 e aimRangeOf lendo params.range);
 *   3. servidor in-process: CHARS/registro, pegar bomba, entrar em mira, confirmar
 *      usando o range 2 do personagem (alvo (8,5) limitado a (7,5)), voo com o
 *      flightSpeed do personagem, recarga 4500 ms, pouso, dono original,
 *      cancelamento sem recarga;
 *   4. bot com estratégia 'lancador': cenário controlado pega/mira/confirma e
 *      botlab headless roda partida com o personagem novo;
 *   5. HTTP real: `node server.js` na cópia sobe e serve /game.js com o novo
 *      personagem e os assets próprios;
 *   6. rejeição: sem o handler de habilidade o servidor falha ao carregar;
 *      sem uma peça (sprite direcional) o check-characters falha.
 *
 * Uso: node test/e2e-new-character.js [--keep]
 *   --keep mantém a pasta temporária (imprime o caminho) para inspeção.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const KEEP = process.argv.includes('--keep');
let passed = 0;

function assert(cond, label) {
  if (!cond) throw new Error('FALHOU: ' + label);
  passed++;
  console.log('  ok  ' + label);
}
function runNode(cwd, args, opts) {
  return execFileSync(process.execPath, args, Object.assign({ cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }, opts || {}));
}
function runNodeMaybeFail(cwd, args) {
  try {
    const out = runNode(cwd, args);
    return { code: 0, out };
  } catch (err) {
    return { code: err.status || 1, out: String((err.stdout || '') + (err.stderr || '')) };
  }
}
function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: urlPath }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('timeout GET ' + urlPath)));
  });
}
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Personagem sintético — bloco JS injetado no objeto CHARACTERS do manifesto
// ---------------------------------------------------------------------------
const CANARIO_SOURCE = `    // Personagem NOVO de teste E2E (test/e2e-new-character.js): todas as peças
    // próprias + reuso das mecânicas compartilhadas (ability.kind 'throw' e
    // bot.strategy 'lancador').
    canario: {
      id: 'canario', name: 'Canário', icon: '🐤',
      params: { cooldownMs: 4500, range: 2, minFuseMs: 1000, flightSpeed: 0.25 },
      art: 'chars/canario.svg',
      backgrounds: {
        selecao: 'chars/bg/canario-selecao.svg',
        lobby: 'chars/bg/canario-lobby.svg',
        jogador: 'chars/bg/canario-jogador.svg',
      },
      dirArts: {
        up: 'chars/canario-cima.svg',
        down: 'chars/canario-baixo.svg',
        left: 'chars/canario-esquerda.svg',
        right: 'chars/canario-direita.svg',
      },
      bomb: {
        art: 'bombs/canario-bomba.svg',
        blastSheet: 'assets/fx/canario-blast-sheet.svg',
        frames: 8, frameSize: 128,
        center: [64, 68], radius: 42, fuseTip: [96, 16],
      },
      ability: {
        id: 'lancar', kind: 'throw', name: 'Arremesso do Canário', icon: '🐤',
        short: 'Pega e arremessa uma bomba a até 2 casas.',
        desc: 'Pega uma bomba comum próxima e arremessa até 2 casas em raio circular (reusa a mira/arremesso genéricos). Recarga: 4,5 s.',
      },
      env: {},
      serverFields: ['range', 'minFuseMs', 'flightSpeed', 'cooldownMs'],
      bot: {
        strategy: 'lancador',
        icons: {
          easy: 'bots/icons/canario-facil.svg', medium: 'bots/icons/canario-medio.svg', hard: 'bots/icons/canario-dificil.svg',
        },
        arts: {
          easy: 'bots/arena/canario-facil.svg', medium: 'bots/arena/canario-medio.svg', hard: 'bots/arena/canario-dificil.svg',
        },
      },
    },
`;

const CANARIO_HANDLER = `'use strict';

// Canário (personagem de teste E2E) — reutiliza o handler genérico de arremesso
// (src/server/abilities/throw.js). O arquivo precisa se chamar <charId>.js e o
// id precisa bater com ability.id do manifesto ('lancar').
const { throwAbilityUse } = require('../../abilities/throw.js');

module.exports = {
  id: 'lancar',
  use: throwAbilityUse,
};
`;

const ASSETS = [
  ['chars/canario.svg', 128, 128, '#f6c343', 'Canário'],
  ['chars/canario-cima.svg', 128, 128, '#ffd966', 'Canário (cima)'],
  ['chars/canario-baixo.svg', 128, 128, '#f7c948', 'Canário (baixo)'],
  ['chars/canario-esquerda.svg', 128, 128, '#f2b134', 'Canário (esquerda)'],
  ['chars/canario-direita.svg', 128, 128, '#e9a61f', 'Canário (direita)'],
  ['chars/bg/canario-selecao.svg', 320, 400, '#3a2f1a', 'Fundo do card de seleção do Canário'],
  ['chars/bg/canario-lobby.svg', 480, 208, '#3a2f1a', 'Fundo do card do lobby do Canário'],
  ['chars/bg/canario-jogador.svg', 640, 100, '#3a2f1a', 'Fundo do card do jogador do Canário'],
  ['bombs/canario-bomba.svg', 128, 128, '#7cb342', 'Bomba do Canário'],
  ['assets/fx/canario-blast-sheet.svg', 1024, 128, '#ffb300', 'Explosão do Canário (8 quadros)'],
  ['bots/icons/canario-facil.svg', 64, 64, '#ffe082', 'Canário bot fácil'],
  ['bots/icons/canario-medio.svg', 64, 64, '#ffca28', 'Canário bot médio'],
  ['bots/icons/canario-dificil.svg', 64, 64, '#ffa000', 'Canário bot difícil'],
  ['bots/arena/canario-facil.svg', 128, 128, '#ffe082', 'Canário arena fácil'],
  ['bots/arena/canario-medio.svg', 128, 128, '#ffca28', 'Canário arena médio'],
  ['bots/arena/canario-dificil.svg', 128, 128, '#ffa000', 'Canário arena difícil'],
];
function svgDoc(w, h, fill, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">\n`
    + `  <title>${label}</title>\n`
    + `  <rect x="4" y="4" width="${w - 8}" height="${h - 8}" rx="14" fill="${fill}"/>\n`
    + '</svg>\n';
}

// Script executado na cópia: valida as tabelas geradas e a mira genérica do
// cliente extraindo as funções reais do public/game.js.
const CLIENT_CHECK = `'use strict';
const fs = require('fs');
let n = 0;
const assert = (c, m) => { if (!c) { console.error('FALHOU: ' + m); process.exit(1); } n++; console.log('  ok  ' + m); };
const build = require('./scripts/build-client.js');
const gen = build.generateCharacterTablesSource();
const t = new Function(gen + '\\n; return { CHARS, CHAR_ORDER, BOT_CHAR_IDS, BOT_LEVELS, CHAR_DIR_ARTS, CHAR_BOMB_FX, charInfo, charBgUrl, isThrowChar, charBombFx, botArtUrl, botIconUrl };')();
const c = t.CHARS.canario;
assert(c && c.id === 'canario' && c.name === 'Canário' && c.ability === 'lancar' && c.abilityKind === 'throw' &&
  c.range === 2 && c.cooldownMs === 4500 && c.minFuseMs === 1000 && c.flightSpeed === 0.25,
  'tabela gerada CHARS.canario (ability lancar, abilityKind throw, range 2, cooldown 4500, minFuse 1000, flightSpeed 0.25)');
assert(c.backgrounds && c.backgrounds.selecao === 'chars/bg/canario-selecao.svg' &&
  c.backgrounds.lobby === 'chars/bg/canario-lobby.svg' && c.backgrounds.jogador === 'chars/bg/canario-jogador.svg' &&
  t.charBgUrl('canario', 'jogador') === 'chars/bg/canario-jogador.svg',
  'CHARS.canario.backgrounds + charBgUrl gerados do manifesto (3 fundos próprios)');
assert(t.CHAR_ORDER.every((id) => {
  const b = t.CHARS[id].backgrounds;
  return b && b.selecao === 'chars/bg/' + id + '-selecao.svg' && b.lobby === 'chars/bg/' + id + '-lobby.svg' &&
    b.jogador === 'chars/bg/' + id + '-jogador.svg' && t.charBgUrl(id, 'lobby') === b.lobby;
}), 'TODOS os personagens têm os 3 fundos próprios gerados (selecao/lobby/jogador)');
assert(t.CHAR_ORDER.join(',') === 'robo,neve,maga,lancador,canario' && t.BOT_CHAR_IDS.join(',') === t.CHAR_ORDER.join(','),
  'CHAR_ORDER e BOT_CHAR_IDS gerados do manifesto com os 5 personagens');
assert(t.isThrowChar('canario') && t.isThrowChar('lancador') && !t.isThrowChar('robo') && !t.isThrowChar('neve') && !t.isThrowChar('maga'),
  'isThrowChar reconhece o novo personagem pela mecânica (abilityKind), não por id fixo');
const dirs = t.CHAR_DIR_ARTS.canario;
assert(dirs && dirs[1] === 'chars/canario-cima.svg' && dirs[2] === 'chars/canario-baixo.svg' &&
  dirs[3] === 'chars/canario-esquerda.svg' && dirs[4] === 'chars/canario-direita.svg',
  'CHAR_DIR_ARTS.canario gerado com as 4 direções próprias (1=cima,2=baixo,3=esquerda,4=direita)');
assert(t.CHAR_ORDER.every((id) => {
  const d = t.CHAR_DIR_ARTS[id];
  return d && d[1] === 'chars/' + id + '-cima.svg' && d[2] === 'chars/' + id + '-baixo.svg' &&
    d[3] === 'chars/' + id + '-esquerda.svg' && d[4] === 'chars/' + id + '-direita.svg';
}), 'TODOS os personagens (inclusive Robô, Neve, Maga e Lançador) têm as 4 direções próprias em CHAR_DIR_ARTS');
const fx = t.CHAR_BOMB_FX.canario;
assert(fx && fx.art === 'bombs/canario-bomba.svg' && fx.blastSheet === 'assets/fx/canario-blast-sheet.svg' &&
  fx.frames === 8 && fx.frameSize === 128 && fx.radius === 42 && fx.center.join(',') === '64,68' && fx.fuseTip.join(',') === '96,16',
  'CHAR_BOMB_FX.canario gerado do manifesto (bomba + spritesheet + geometria)');
assert(t.CHAR_ORDER.every((id) => {
  const b = t.CHAR_BOMB_FX[id];
  return b && b.art === 'bombs/' + id + '-bomba.svg' && b.blastSheet === 'assets/fx/' + id + '-blast-sheet.svg';
}), 'TODOS os personagens têm bomba e spritesheet de explosão próprios em CHAR_BOMB_FX (sem bomba padrão)');
for (const lv of ['easy', 'medium', 'hard']) {
  const lvName = lv === 'easy' ? 'facil' : lv === 'medium' ? 'medio' : 'dificil';
  assert(t.BOT_LEVELS[lv].arts.canario === 'bots/arena/canario-' + lvName + '.svg' &&
    t.BOT_LEVELS[lv].icons.canario === 'bots/icons/canario-' + lvName + '.svg' &&
    t.botArtUrl(lv, 'canario') === 'bots/arena/canario-' + lvName + '.svg' &&
    t.botIconUrl(lv, 'canario') === 'bots/icons/canario-' + lvName + '.svg',
    'BOT_LEVELS.' + lv + ' tem artes de arena e ícone próprios do canário');
}
const game = fs.readFileSync('public/game.js', 'utf8');
assert(game.includes('canario: {') && game.includes("abilityKind: 'throw'") &&
  /if \\(!me \\|\\| !isThrowChar\\(me\\.char\\) \\|\\| !me\\.aimBombId\\) return null;/.test(game) &&
  /const range = aimRangeOf\\(me\\);/.test(game),
  'public/game.js gerado contém o canário e a mira genérica (isThrowChar + aimRangeOf)');
const aimSection = game.slice(game.indexOf('function isLocalAiming('), game.indexOf('function resetAimState('));
assert(aimSection.length > 200 && !/===\\s*'lancador'|===\\s*'neve'/.test(aimSection),
  'mira/arremesso do cliente não comparam id fixo de personagem (só abilityKind)');
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) throw new Error('função ausente no bundle: ' + name);
  let depth = 0;
  for (let j = src.indexOf('{', start); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1); }
  }
  throw new Error('fim não encontrado: ' + name);
}
const COLS = 13, ROWS = 11, TILE = 48, DEFAULT_THROW_RANGE = 3;
const throwLineCells = new Function('COLS', 'ROWS', extractFn(game, 'throwLineCells') + '; return throwLineCells;')(COLS, ROWS);
const bombAtLocal = () => false;
const resolveClientThrowTarget = new Function('COLS', 'ROWS', 'TILE', 'DEFAULT_THROW_RANGE', 'bombAtLocal', 'throwLineCells',
  extractFn(game, 'resolveClientThrowTarget') + '; return resolveClientThrowTarget;')(COLS, ROWS, TILE, DEFAULT_THROW_RANGE, bombAtLocal, throwLineCells);
const snap = { map: '0'.repeat(COLS * ROWS) };
const eq = (p, x, y) => !!(p && p.x === x && p.y === y);
assert(eq(resolveClientThrowTarget(snap, 5, 5, 8, 5, 2), 7, 5),
  'resolveClientThrowTarget com range 2 (canário) limita o alvo (8,5) a (7,5)');
assert(eq(resolveClientThrowTarget(snap, 5, 5, 8, 5, 3), 8, 5),
  'resolveClientThrowTarget com range 3 (lançador) alcança (8,5)');
assert(eq(resolveClientThrowTarget(snap, 5, 5, 8, 5), 8, 5),
  'resolveClientThrowTarget sem range usa DEFAULT_THROW_RANGE = 3');
assert(resolveClientThrowTarget(snap, 5, 5, 5, 5, 2) === null,
  'resolveClientThrowTarget rejeita a própria casa');
assert(eq(resolveClientThrowTarget(snap, 5, 5, 12, 5, 2), 7, 5),
  'resolveClientThrowTarget fora do mapa segue a direção até a casa válida mais distante no raio do personagem');
const aimRangeOf = new Function('charInfo', 'DEFAULT_THROW_RANGE', extractFn(game, 'aimRangeOf') + '; return aimRangeOf;')(t.charInfo, DEFAULT_THROW_RANGE);
assert(aimRangeOf({ char: 'canario' }) === 2 && aimRangeOf({ char: 'lancador' }) === 3 && aimRangeOf({ char: 'robo' }) === 3 && aimRangeOf(null) === 3,
  'aimRangeOf lê params.range do personagem (canário 2, lançador 3, sem range/fallback 3)');
console.log('CLIENTE_OK ' + n);
`;

// Script executado na cópia: servidor in-process + bot + botlab.
const SERVER_CHECK = `'use strict';
const assert = (c, m) => { if (!c) { console.error('FALHOU: ' + m); process.exit(1); } console.log('  ok  ' + m); };
const S = require('./server.js');
const reg = require('./src/server/characters/index.js');
const throwMod = require('./src/server/abilities/throw.js');

// 1) Contrato e registro
const row = S.CHARS.canario;
assert(row && row.id === 'canario' && row.ability === 'lancar' && row.range === 2 && row.cooldownMs === 4500 &&
  row.minFuseMs === 1000 && row.flightSpeed === 0.25,
  'CHARS.canario montado do manifesto (ability lancar, range 2, cooldownMs 4500, minFuseMs 1000, flightSpeed 0.25)');
assert(Object.keys(row).join(',') === 'id,ability,range,minFuseMs,flightSpeed,cooldownMs',
  'CHARS.canario segue serverFields na ordem do manifesto');
assert(Object.keys(S.CHARS).includes('canario') && S.cleanChar('canario') === 'canario' && S.cleanChar('__nope__') === 'robo',
  'canario aceito por cleanChar/CHARS e fallback para robo preservado');
const rec = reg.getCharacter('canario');
assert(rec && rec.abilityId === 'lancar' && rec.abilityKind === 'throw' && rec.abilityHandler === throwMod.throwAbilityUse,
  'registro: handler genérico throwAbilityUse reutilizado (abilityKind throw, id próprio lancar)');
assert(rec.strategy && rec.strategy.id === 'lancador' && reg.strategies.strategyForCharacter('canario') === rec.strategy,
  'registro: estratégia de bot "lancador" compartilhada pelo canário');

// 2) Partida in-process: pegar, mirar, confirmar com range 2 próprio, voo, pouso, CD, cancelar
const T = S.TILE;
const NOW0 = 1200000;
const openMap = () => Array.from({ length: S.ROWS }, (_, y) =>
  Array.from({ length: S.COLS }, (_, x) => (x === 0 || y === 0 || x === S.COLS - 1 || y === S.ROWS - 1 ? S.T_WALL : S.T_EMPTY)));
const room = S.createRoom('E2EC1', { visibility: 'private', allowSpectators: false, mapId: 'arena-voltaica', timeLimitSec: 180 });
const human = (id, char) => {
  const ws = { roomCode: room.code, pid: id, role: 'player', readyState: 1, sent: [], send(d) { this.sent.push(JSON.parse(d)); }, close() {} };
  return S.addHuman(room, id, id, ws, char);
};
const hC = human('hC', 'canario');
const hO = human('hO', 'robo');
S.startMatch(room, NOW0);
room.map = openMap(); room.bombs = []; room.flames = []; room.powerups = []; room.fx = []; room.devTrace = [];
const ev = room.events;
if (ev) {
  ev.plan = []; ev.idx = 0; ev.pending = []; ev.placed = 0;
  ev.nextShrinkAt = NOW0 + 1e9; ev.limitAt = NOW0 + 1e9;
  if (ev.thief) ev.thief.active = false;
  if (Array.isArray(ev.thieves)) for (const th of ev.thieves) th.active = false;
}
const place = (p, x, y) => {
  p.cx = x; p.cy = y; p.nx = x; p.ny = y; p.prog = 0;
  p.x = (x + 0.5) * T; p.y = (y + 0.5) * T;
  p.dir = 0; p.inputDir = 0; p.tapDir = 0; p.tapUntil = 0;
  p.moveSeq = 0; p.moveTokens = 1000; p.moveTokenAt = NOW0 - 10000; p.lastMoveAt = NOW0 - 10000;
  p.stepMs = 300;
};
place(hC, 5, 5); place(hO, 6, 5);
hO.activeBombs = 0; hO.activeDefault = 0; hO.range = 1; hO.alive = true; hO.inRound = true; hO.nuke = 0; hO.extraBombs = 0;
S.spawnBomb(room, hO, NOW0, 'default', 6, 5, null);
const bomb = room.bombs[room.bombs.length - 1];
assert(bomb && bomb.x === 6 && bomb.y === 5 && bomb.ownerId === 'hO', 'bomba comum do oponente em (6,5)');
const grab = S.useAbility(room, hC, {}, NOW0);
assert(grab && grab.ok && hC.aimBombId === bomb.id && bomb.heldBy === 'hC', 'canário pega a bomba e entra em mira (useAbility genérico)');
const grabFx = room.fx.find((f) => f.k === 'throwGrab');
assert(grabFx && grabFx.char === 'canario' && grabFx.id === 'hC' && grabFx.bomb === bomb.id && grabFx.owner === 'hO', 'fx throwGrab traz char canario');
assert(S.snapshot(room, NOW0).players.find((p) => p.id === 'hC').aimBombId === bomb.id, 'snapshot expõe aimBombId do canário');
const T1 = NOW0 + 50;
const conf = S.confirmThrow(room, hC, { x: 8, y: 5 }, T1);
assert(conf && conf.ok && bomb.flying, 'confirmThrow genérico aceita o arremesso do canário');
assert(bomb.x === 7 && bomb.y === 5 && bomb.flying.toX === 7 && bomb.flying.toY === 5, 'range 2 do canário limita o alvo (8,5) a (7,5)');
const expectedDur = (2 * T) / 0.25;
assert(Math.abs(bomb.flying.dur - expectedDur) < 0.001 && Math.abs(bomb.flying.landAt - T1 - expectedDur) < 0.001,
  'voo usa flightSpeed do canário (2 casas / 0,25 px/ms = ' + expectedDur + ' ms)');
assert(hC.abilityReadyAt === T1 + 4500, 'recarga usa cooldownMs do canário (4500 ms)');
assert(hC.plantLockUntil === T1 + expectedDur + S.getFuseMs(), 'CD de plantar travado no voo + fuse normal');
assert(bomb.ownerId === 'hO' && bomb.thrownBy === 'hC' && bomb.thrownByChar === 'canario', 'bomba mantém o dono original e registra thrownByChar canario');
const throwFx = room.fx.find((f) => f.k === 'throw');
assert(throwFx && throwFx.char === 'canario' && throwFx.tx === 7 && throwFx.ty === 5 && throwFx.owner === 'hO', 'fx throw com char canario e alvo (7,5)');
let now = T1;
let landFx = null;
for (let i = 0; i < 40 && !landFx; i++) {
  now += S.TICK_MS;
  hC.ws.sent.length = 0;
  S.tickRoom(room, now);
  for (const m of hC.ws.sent) {
    if (m.t === 'state' && Array.isArray(m.fx)) {
      const f = m.fx.find((x) => x.k === 'throwLand');
      if (f) { landFx = f; break; }
    }
  }
}
assert(!!landFx && !bomb.flying && bomb.x === 7 && bomb.y === 5 && bomb.ex === 7.5 * T && bomb.ey === 5.5 * T,
  'tickRoom faz a bomba pousar em (7,5) e o snapshot (state.fx) traz throwLand (landFx=' + JSON.stringify(landFx) + ')');
assert(landFx && landFx.char === 'canario' && landFx.owner === 'hO' && landFx.x === 7 && landFx.y === 5,
  'fx throwLand traz char canario, dono original e casa alvo');
hC.activeBombs = 0; hC.activeDefault = 0; hC.range = 1; hC.alive = true; hC.inRound = true; hC.plantLockUntil = 0; hC.abilityReadyAt = 0;
room.bombs = []; room.fx = [];
S.spawnBomb(room, hC, now, 'default', 5, 5, null);
const b2 = room.bombs[room.bombs.length - 1];
const g2 = S.useAbility(room, hC, {}, now + 10);
assert(g2 && g2.ok && hC.aimBombId === b2.id, 'canário pega a própria bomba para cancelar');
const cancel = S.useAbility(room, hC, {}, now + 20);
assert(cancel && cancel.ok && hC.aimBombId === 0 && b2.heldBy === 0 && b2.x === 5 && b2.y === 5 && hC.abilityReadyAt === 0,
  'cancelar solta a bomba na casa sem iniciar recarga');
S.rooms.delete(room.code);

// 3) Bot com estratégia 'lancador' compartilhada — cenário controlado (como o smoke do Lançador)
const realRandom = Math.random;
let botOk = false;
let botLabRes = null;
(async () => {
  try {
    Math.random = () => 0;
    const rb = S.createRoom('E2EB1', { visibility: 'private', allowSpectators: false, mapId: 'arena-voltaica', timeLimitSec: 90, difficulty: 'normal' });
    const bC = S.addBot(rb, { slot: 0, level: 'hard', char: 'canario' });
    const bE = S.addBot(rb, { slot: 1, level: 'hard', char: 'robo' });
    S.startMatch(rb, NOW0);
    rb.map = openMap(); rb.bombs = []; rb.flames = []; rb.powerups = []; rb.fx = []; rb.devTrace = [];
    const evb = rb.events;
    if (evb) {
      evb.plan = []; evb.idx = 0; evb.pending = []; evb.placed = 0;
      evb.nextShrinkAt = NOW0 + 1e9; evb.limitAt = NOW0 + 1e9;
      if (evb.thief) evb.thief.active = false;
      if (Array.isArray(evb.thieves)) for (const th of evb.thieves) th.active = false;
    }
    place(bC, 5, 5); place(bE, 8, 5);
    bC.range = 1;
    S.spawnBomb(rb, bC, NOW0, 'default', 6, 5, null);
    const bb = rb.bombs[rb.bombs.length - 1];
    bb.explodeAt = NOW0 + 9000;
    bC.ai.thinkAt = NOW0;
    S.botThink(rb, bC, NOW0);
    assert(bC.char === 'canario' && S.snapshot(rb, NOW0).players.find((p) => p.id === bC.id).char === 'canario',
      'bot canário aparece no snapshot com o personagem novo');
    assert(bC.aimBombId === bb.id && bC.ai.throwAim && bC.ai.throwAim.bombId === bb.id && bC.ai.mode === 'throwAim',
      'bot canário planeja pela estratégia "lancador": pega a bomba e entra em mira imóvel');
    assert(rb.devTrace.some((e) => e.t === 'throwGrab' && e.id === bC.id && e.bomb === bb.id), 'trace do bot registra throwGrab do canário');
    const aimAt = bC.ai.throwAim.at;
    S.updateBotContinuous(rb, bC, aimAt + 5, 50);
    assert(bb.flying && bC.aimBombId === 0 && bC.abilityReadyAt === aimAt + 5 + 4500,
      'bot canário confirma o arremesso (voo + recarga própria de 4500 ms)');
    assert(rb.devTrace.some((e) => e.t === 'throwConfirm' && e.id === bC.id && e.bomb === bb.id) &&
      rb.devTrace.some((e) => e.t === 'throw' && e.id === bC.id && e.bomb === bb.id),
      'trace do bot registra throw/throwConfirm do canário');
    botOk = true;
    S.rooms.delete(rb.code);
  } finally {
    Math.random = realRandom;
  }
  const { runBotlab } = require('./scripts/botlab.js');
  const lab = await runBotlab({ bots: 3, difficulty: 'hard,hard,hard', chars: 'canario,canario,lancador', maxTime: 120000, seed: 11, quiet: true });
  assert(lab.meta.bots.filter((b) => b.char === 'canario').length === 2 && lab.summary.roundsPlayed >= 1,
    'botlab headless aceita o personagem novo pelo manifesto e joga partida real (' + lab.summary.roundsPlayed + ' rodada(s))');
  botLabRes = true;
  console.log('SERVIDOR_OK');
})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
`;

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bombarena-e2e-'));
  const proj = path.join(tmp, 'proj');
  fs.mkdirSync(proj, { recursive: true });
  console.log('Cópia temporária:', proj);
  for (const name of ['server.js', 'package.json', 'shared', 'src', 'public', 'scripts', 'node_modules']) {
    fs.cpSync(path.join(ROOT, name), path.join(proj, name), { recursive: true });
  }
  let serverChild = null;
  try {
    console.log('\n[1] Injetando o personagem novo no manifesto, handler e assets');
    const manifestPath = path.join(proj, 'shared', 'characters.js');
    let manifestSrc = fs.readFileSync(manifestPath, 'utf8').replace(/\r\n/g, '\n');
    const manifestAnchor = '  };\n\n  function characterIds() {';
    if (manifestSrc.split(manifestAnchor).length !== 2) throw new Error('âncora do manifesto não encontrada exatamente 1 vez');
    manifestSrc = manifestSrc.replace(manifestAnchor, CANARIO_SOURCE + manifestAnchor);
    fs.writeFileSync(manifestPath, manifestSrc, 'utf8');
    fs.writeFileSync(path.join(proj, 'src', 'server', 'characters', 'abilities', 'canario.js'), CANARIO_HANDLER, 'utf8');
    for (const [rel, w, h, fill, label] of ASSETS) {
      const abs = path.join(proj, 'public', rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, svgDoc(w, h, fill, label), 'utf8');
    }
    assert(true, 'manifesto, handler de habilidade e 16 assets próprios criados na cópia');

    console.log('\n[2] Build do cliente e validação do contrato de personagens');
    const built = runNode(proj, ['scripts/build-client.js']);
    assert(/tabelas do manifesto/.test(built) && /public\/game\.js gerado/.test(built), 'build-client gera public/game.js com as tabelas do manifesto incluindo o canário');
    const inSync = runNode(proj, ['scripts/build-client.js', '--check']);
    assert(/em dia/.test(inSync), 'build-client --check confirma public/game.js em dia');
    const contract = runNode(proj, ['scripts/check-characters.js']);
    assert(/OK — 5 personagens validados/.test(contract) && /canario\s+habilidade=lancar\s+estratégia=lancador/.test(contract),
      'check-characters valida os 5 personagens (manifesto, assets, servidor, cliente e canário)');
    assert(!/legado/.test(contract.split('\n').find((l) => l.includes('canario')) || 'legado'),
      'canário é tratado como personagem NOVO (sem reuso/legado) e passa na validação estrita');

    console.log('\n[3] Tabelas geradas e mira genérica no cliente');
    fs.writeFileSync(path.join(proj, '_e2e_client.js'), CLIENT_CHECK, 'utf8');
    const clientOut = runNode(proj, ['_e2e_client.js']);
    process.stdout.write(clientOut.replace(/^/gm, '  '));
    assert(/CLIENTE_OK/.test(clientOut), 'verificação do cliente concluída');

    console.log('\n[4] Servidor: registro, habilidade de arremesso com range 2, bot e botlab');
    fs.writeFileSync(path.join(proj, '_e2e_server.js'), SERVER_CHECK, 'utf8');
    const serverOut = runNode(proj, ['_e2e_server.js']);
    process.stdout.write(serverOut.replace(/^/gm, '  '));
    assert(/SERVIDOR_OK/.test(serverOut), 'verificação do servidor concluída');

    console.log('\n[5] HTTP real: node server.js na cópia');
    const port = await freePort();
    serverChild = spawn(process.execPath, ['server.js'], {
      cwd: proj, env: Object.assign({}, process.env, { PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'],
    });
    let serverLog = '';
    serverChild.stdout.on('data', (d) => { serverLog += String(d); });
    serverChild.stderr.on('data', (d) => { serverLog += String(d); });
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try {
        const h = await httpGet(port, '/healthz');
        up = h.status === 200;
      } catch (_) { await sleep(100); }
    }
    assert(up && /Bombarena rodando/.test(serverLog), 'servidor real sobe na cópia temporária com o canário registrado (porta ' + port + ')');
    const gameRes = await httpGet(port, '/game.js');
    assert(gameRes.status === 200 && gameRes.body.includes('canario: {') && gameRes.body.includes("abilityKind: 'throw'"),
      'GET /game.js serve o bundle gerado com as tabelas do canário');
    for (const rel of ['chars/canario.svg', 'chars/canario-cima.svg', 'chars/bg/canario-selecao.svg', 'chars/bg/canario-lobby.svg', 'chars/bg/canario-jogador.svg', 'bombs/canario-bomba.svg', 'assets/fx/canario-blast-sheet.svg', 'bots/icons/canario-medio.svg', 'bots/arena/canario-dificil.svg']) {
      const res = await httpGet(port, '/' + rel);
      assert(res.status === 200 && /image\/svg\+xml/.test(res.headers['content-type'] || '') && /<svg[\s>]/i.test(res.body), 'GET /' + rel + ' servido como SVG');
    }
    serverChild.kill();
    serverChild = null;
    await sleep(150);

    console.log('\n[6] Rejeições: peça obrigatória ausente');
    const handlerPath = path.join(proj, 'src', 'server', 'characters', 'abilities', 'canario.js');
    const handlerSrc = fs.readFileSync(handlerPath, 'utf8');
    fs.unlinkSync(handlerPath);
    const noHandler = runNodeMaybeFail(proj, ['-e', "require('./server.js')"]);
    assert(noHandler.code !== 0 && /sem handler de habilidade/.test(noHandler.out) && /canario/.test(noHandler.out),
      'sem src/server/characters/abilities/canario.js o servidor falha ao carregar (personagem sem handler)');
    fs.writeFileSync(handlerPath, handlerSrc, 'utf8');
    const spritePath = path.join(proj, 'public', 'chars', 'canario-cima.svg');
    const spriteSrc = fs.readFileSync(spritePath, 'utf8');
    fs.unlinkSync(spritePath);
    const noSprite = runNodeMaybeFail(proj, ['scripts/check-characters.js']);
    assert(noSprite.code !== 0 && /canario-cima\.svg/.test(noSprite.out) && /asset ausente/.test(noSprite.out),
      'sem o sprite direcional canario-cima.svg o check-characters falha (peça própria obrigatória)');
    fs.writeFileSync(spritePath, spriteSrc, 'utf8');
    const bgPath = path.join(proj, 'public', 'chars', 'bg', 'canario-lobby.svg');
    const bgSrc = fs.readFileSync(bgPath, 'utf8');
    fs.unlinkSync(bgPath);
    const noBg = runNodeMaybeFail(proj, ['scripts/check-characters.js']);
    assert(noBg.code !== 0 && /canario-lobby\.svg/.test(noBg.out) && /asset ausente/.test(noBg.out),
      'sem o fundo canario-lobby.svg o check-characters falha (fundo de personagem obrigatório)');
    fs.writeFileSync(bgPath, bgSrc, 'utf8');
    const restored = runNode(proj, ['scripts/check-characters.js']);
    assert(/OK — 5 personagens validados/.test(restored), 'restauradas as peças, check-characters volta a passar');

    console.log('\nE2E de personagem novo: ' + passed + ' verificações OK.');
  } finally {
    if (serverChild) { try { serverChild.kill(); } catch (_) { /* ignora */ } }
    if (KEEP) console.log('Pasta temporária mantida:', tmp);
    else {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* ignora */ }
    }
  }
}

main().catch((err) => {
  console.error('\n' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
