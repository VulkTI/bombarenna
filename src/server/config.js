'use strict';

const { rules: RULES, maps: MAP_REGISTRY } = require('../../shared');
const { checkMaps } = require('./map-contract.js');
const APP_VERSION = require('../../package.json').version;

// Contrato de mapas: o servidor não sobe com mapa fora do padrão (Mapa, Tema,
// Thumb/arte, Evento(s) únicos e Trilha sonora). `npm run check:maps` mostra
// os mesmos erros na linha de comando.
const MAP_CONTRACT_CHECK = checkMaps(MAP_REGISTRY);
if (!MAP_CONTRACT_CHECK.ok) {
  throw new Error('Contrato de mapas violado:\n - ' + MAP_CONTRACT_CHECK.errors.join('\n - '));
}


// A partir da V1.8.0 nenhum mapa fica bloqueado no servidor: Campos Gramados
// foi liberado para todos os jogadores. `lockedMapIds`/`lockedCharIds` seguem
// no /healthz e no /api/maps (vazios) para compatibilidade e para o bloqueio
// de conteúdo futuro (mapas/personagens "Em breve").
// O servidor do Render é detectado pelas envs automáticas da plataforma
// (mesmo critério da V1.7) e exposto como `renderHost` no /healthz: o cliente
// usa esse aviso para bloquear/ofuscar os modais de seleção de mapas e
// personagens (prévia "Em breve" para gerar hype), sem travar o jogo.
// HOTFIX: mapas e personagens ficam liberados também no servidor (Render).
// `renderHost` segue existindo no /healthz por compatibilidade, sempre false.
const REAL_RENDER_SERVER = false;
const LOCKED_MAP_IDS = [];
const LOCKED_CHAR_IDS = [];
function isMapLocked(id) {
  return LOCKED_MAP_IDS.includes(id);
}
function isCharLocked(id) {
  return LOCKED_CHAR_IDS.includes(id);
}
function allowedMapId(id) {
  const clean = MAP_REGISTRY.cleanMapId(id);
  return isMapLocked(clean) ? MAP_REGISTRY.DEFAULT_MAP_ID : clean;
}
// Mapa guardado em room.settings: '' (ou null) significa "nenhum mapa
// escolhido" — a sala nasce assim e o anfitrião escolhe antes de jogar.
// Ausente/undefined/inválido continua caindo no mapa padrão (compatibilidade).
function roomMapId(id) {
  if (id === '' || id === null) return '';
  return allowedMapId(id);
}

// ---------------------------------------------------------------------------
// Constantes do jogo (tabuleiro e regras compartilhadas em shared/rules.js)
// ---------------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
const COLS = RULES.COLS;
const ROWS = RULES.ROWS;
const MATCH_TARGET = RULES.MATCH_TARGET;
const MAX_PLAYERS = RULES.MAX_PLAYERS;
const T_EMPTY = 0;
const T_WALL = 1;
const T_BRICK = 2;

// Os tempos abaixo valem como padrão do jogo; ARENA_* permite encurtá-los
// apenas nos testes (o /healthz continua informando os valores efetivos).
let FUSE_MS = 2200;               // tempo até a bomba explodir (ARENA_FUSE_MS nos testes)
const FLAME_MS = Math.max(20, envNumber('ARENA_FLAME_MS', 480));           // duração das chamas
const ROUND_DELAY_MS = envNumber('ARENA_ROUND_DELAY_MS', 5200);           // intervalo entre rodadas
const TICK_MS = Math.max(10, envNumber('ARENA_TICK_MS', 50));              // 20 ticks por segundo
const GRACE_MS = envNumber('ARENA_GRACE_MS', 25000);          // tempo para reconectar após cair

const STEP_BASE = Math.max(10, envNumber('ARENA_STEP_BASE', 300));           // ms por casa no nível de velocidade 0
const STEP_FACTOR = 0.86;        // redução por nível de velocidade
// v1.5: acúmulos de power-ups limitados a 3x (exceto +bomba, que continua
// guardando até MAX_EXTRAS). +alcance base é 1, então o efetivo máximo é 4.
const MAX_SPEED = 3;
const MAX_RANGE_STACKS = 3;
const MAX_RANGE = 1 + MAX_RANGE_STACKS;
const MAX_BOMBS = 6;
const MAX_EXTRAS = MAX_BOMBS - 1; // bombas extras que podem ficar guardadas
// v1.5: NUKE substitui a bomba padrão. O jogador segura o botão por 0,45 s para
// lançá-la no ponto exato (em px) onde começou a segurar; a explosão cobre um
// círculo de raio 2 casas, que cresce +0,25 casa por carga de +alcance ativa no
// lançamento (máx. 2,75 com 3 cargas). A cobertura é medida do centro exato do
// NUKE (px) até o centro de cada casa: a casa entra se a distância for <= raio*TILE.
const MAX_NUKE_STACKS = 3;
let POWERUP_CHANCE = 0.36;

// Movimento contínuo (por pixel): cada jogador tem uma caixa de colisão
// quadrada centrada em (x, y). A velocidade percebida é a mesma de antes:
// uma casa (TILE px) a cada stepMsFor(speed) ms.
const TILE = RULES.TILE;
const HALF = 13;                 // meia largura da caixa de colisão (px)
const MAP_W = COLS * TILE;
const MAP_H = ROWS * TILE;
const MOVE_ALLOW_MS = 260;       // folga na validação de velocidade (jitter/rajadas)
const MAX_SPECTATORS = 20;
const REQUEST_TTL_MS = 45000;    // tempo para o anfitrião responder um pedido de entrada

function envNumber(name, def) {
  const raw = process.env[name];
  if (raw == null || raw === '') return def;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : def;
}

let BRICK_CHANCE = Math.min(1, envNumber('ARENA_BRICK_CHANCE', 0.72));
FUSE_MS = Math.max(60, envNumber('ARENA_FUSE_MS', FUSE_MS));
POWERUP_CHANCE = Math.min(1, envNumber('ARENA_POWERUP_CHANCE', POWERUP_CHANCE));

// Power-ups temporários (v1.4.0): +alcance dura 10 s e +velocidade dura 7 s.
// Os tempos podem ser encurtados por variáveis ARENA_* apenas nos testes.
const RANGE_BUFF_MS = Math.max(50, envNumber('ARENA_RANGE_MS', 10000));
const SPEED_BUFF_MS = Math.max(50, envNumber('ARENA_SPEED_MS', 7000));

// Fila de tipos de power-up só para testes determinísticos:
// ARENA_POWERUP_KINDS=f,s,b,n faz os próximos tijolos derrubados revelarem esses tipos.
const POWERUP_KINDS = String(process.env.ARENA_POWERUP_KINDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((k) => k === 'b' || k === 'f' || k === 's' || k === 'n');

// Borboleta Ladra de Bombas: ARENA_THIEF_AT_MS=3000,9000 força o cronograma
// (ms desde o início da rodada) e ARENA_THIEF_BUTTERFLY=0..4 escolhe a
// borboleta do cenário — só para testes determinísticos; sem as envs cada
// sala usa um saco embaralhado (RULES.thiefButterflyBag) que reveza as 5
// borboletas sem repetir a anterior (todas em até 5 rodadas).
const THIEF_TEST_AT_MS = String(process.env.ARENA_THIEF_AT_MS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '')
  .map((s) => Number(s))
  .filter((v) => Number.isFinite(v) && v >= 0)
  .sort((a, b) => a - b);
const THIEF_TEST_BUTTERFLY = (() => {
  const n = Number(process.env.ARENA_THIEF_BUTTERFLY);
  return Number.isInteger(n) && n >= 0 && n < RULES.THIEF_BUTTERFLIES ? n : null;
})();
// ARENA_THIEF_VISIT_AT_MS=4000,16000 força as visitas casuais (ms desde o
// início da rodada) e ARENA_THIEF_VISIT_MS=11000 define a duração delas —
// também só para testes determinísticos; sem as envs vale o cronograma
// semeado de buildThiefVisitSchedule.
const THIEF_TEST_VISIT_AT_MS = String(process.env.ARENA_THIEF_VISIT_AT_MS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '')
  .map((s) => Number(s))
  .filter((v) => Number.isFinite(v) && v >= 0)
  .sort((a, b) => a - b);
const THIEF_TEST_VISIT_MS = Math.max(2000, Math.min(60000, envNumber('ARENA_THIEF_VISIT_MS', 11000)));

// Eventos da arena (cronograma derivado do tempo limite em shared/rules.js):
// fechamento em anéis de T/3 a 2T/3 e o evento especial do mapa (Raio da
// Arena Voltaica) com a 1ª marcação em T/4 e último impacto em T − 3 s.
const SHRINK_BOUNDS = { ...RULES.SHRINK_BOUNDS };

// Ordem dos slots: 0=sup. esquerdo, 1=inf. direito (diagonal com 2 jogadores),
// 2=sup. direito, 3=inf. esquerdo.
const SPAWNS = [
  { x: 1, y: 1, color: '#ff5d6c' },
  { x: 13, y: 11, color: '#4aa8ff' },
  { x: 13, y: 1, color: '#ffd23f' },
  { x: 1, y: 11, color: '#4ee07a' },
];

const BOT_NAMES = ['Bit', 'Byte', 'Bug', 'Buzz'];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NAME_MAX = 14;

// O pavio é o único ajuste mutável em tempo de execução (getFuseMs/setFuseMs).
// Os demais módulos leem getFuseMs() em vez de capturar o valor no require.
function getFuseMs() {
  return FUSE_MS;
}
function setFuseMs(v) {
  FUSE_MS = v;
}

module.exports = {
  REAL_RENDER_SERVER,
  LOCKED_MAP_IDS,
  LOCKED_CHAR_IDS,
  isMapLocked,
  isCharLocked,
  allowedMapId,
  roomMapId,
  PORT,
  COLS,
  ROWS,
  MATCH_TARGET,
  MAX_PLAYERS,
  T_EMPTY,
  T_WALL,
  T_BRICK,
  FUSE_MS,
  FLAME_MS,
  ROUND_DELAY_MS,
  TICK_MS,
  GRACE_MS,
  STEP_BASE,
  STEP_FACTOR,
  MAX_SPEED,
  MAX_RANGE_STACKS,
  MAX_RANGE,
  MAX_BOMBS,
  MAX_EXTRAS,
  MAX_NUKE_STACKS,
  POWERUP_CHANCE,
  TILE,
  HALF,
  MAP_W,
  MAP_H,
  MOVE_ALLOW_MS,
  MAX_SPECTATORS,
  REQUEST_TTL_MS,
  envNumber,
  BRICK_CHANCE,
  RANGE_BUFF_MS,
  SPEED_BUFF_MS,
  POWERUP_KINDS,
  THIEF_TEST_AT_MS,
  THIEF_TEST_BUTTERFLY,
  THIEF_TEST_VISIT_AT_MS,
  THIEF_TEST_VISIT_MS,
  SHRINK_BOUNDS,
  SPAWNS,
  BOT_NAMES,
  CODE_ALPHABET,
  NAME_MAX,
  APP_VERSION,
  getFuseMs,
  setFuseMs,
};
