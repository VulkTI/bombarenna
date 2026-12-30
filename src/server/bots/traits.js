'use strict';

const { envNumber } = require('../config.js');

// v1.4.1: bots entram com personagem aleatório e podem trocar ao fim da partida.
const BOT_CHAR_SWAP_CHANCE = Math.min(1, envNumber('ARENA_BOT_SWAP_CHANCE', 0.5));

// ---------------------------------------------------------------------------
// Precisão dos bots (0..1): fonte ÚNICA da dificuldade de inteligência.
// ---------------------------------------------------------------------------
// Quanto mais perto de 1, mais perto do jogo perfeito o bot joga; quanto mais
// perto de 0, mais erra, demora, hesita e desperdiça recursos. Todos os níveis
// andam na MESMA velocidade dos humanos (sem stepFactor): a precisão só muda
// decisão/reação. `botTraits(precision)` deriva TODOS os traços por fórmulas
// monótonas e suaves (seguras em [0,1]) — mudar a dificuldade no futuro é
// trocar um número só (ou usar ARENA_BOT_PRECISION=0..1 em testes/dev).
// Valores combinados para o jogo: Fácil 0.35 · Médio 0.60 · Difícil 0.80.
const BOT_PRECISION_DEFAULTS = { easy: 0.35, medium: 0.60, hard: 0.80 };
const BOT_PRECISION_OVERRIDE = (() => {
  const raw = process.env.ARENA_BOT_PRECISION;
  if (raw == null || String(raw).trim() === '') return null;
  const v = Number(raw);
  if (!Number.isFinite(v)) return null;
  return Math.max(0, Math.min(1, v));
})();
function clamp01(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(1, n)); // NaN → 0; ±Infinity → 0/1
}
// Fórmulas (q = 1 - p; p = precisão):
//   reactMin/Max  = 560 - 400·p^1.4  /  820 - 560·p^1.4   (ms)
//   hesitate      = 0.34·q^1.6 de chance, 80+80·q .. 160+300·q ms
//   escapeSlip    = 0.5·q^2.2
//   jitter        = 0.04 + 1.1·q^2
//   bombChance    = 1 - q^1.2            (0.05..1)
//   cdMin/cdMax   = 400 + 2600·q^1.4  /  800 + 4400·q^1.6  (ms)
//   chase         = clamp(1.2·p - 0.42, 0, 1)
//   nukeMinScore  = 8 + 11·q^1.4
//   nukePatience  = 2400 + 3600·q^1.3   (ms)
//   nukeDelay     = 300 + 800·q^1.5 .. 700 + 1700·q^1.5  (ms)
//   abilityDelay  = 70 + 260·q^1.4      (ms)
function botTraits(precision) {
  const p = clamp01(precision);
  const q = 1 - p;
  const reactMin = Math.round(560 - 400 * Math.pow(p, 1.4));
  const reactMax = Math.round(820 - 560 * Math.pow(p, 1.4));
  const hesitateMin = Math.round(80 + 80 * q);
  const hesitateMax = Math.round(160 + 300 * q);
  const cdMin = Math.round(400 + 2600 * Math.pow(q, 1.4));
  const cdMax = Math.max(cdMin + 100, Math.round(800 + 4400 * Math.pow(q, 1.6)));
  const nukeDelayMin = Math.round(300 + 800 * Math.pow(q, 1.5));
  const nukeDelayMax = Math.max(nukeDelayMin + 100, Math.round(700 + 1700 * Math.pow(q, 1.5)));
  return {
    precision: p,
    reactMin, reactMax,
    hesitateChance: 0.34 * Math.pow(q, 1.6),
    hesitateMin, hesitateMax,
    escapeSlip: 0.5 * Math.pow(q, 2.2),
    jitter: 0.04 + 1.1 * q * q,
    bombChance: Math.max(0.05, Math.min(1, 1 - Math.pow(q, 1.2))),
    cdMin, cdMax,
    chase: Math.max(0, Math.min(1, 1.2 * p - 0.42)),
    nukeMinScore: 8 + 11 * Math.pow(q, 1.4),
    nukePatienceMs: Math.round(2400 + 3600 * Math.pow(q, 1.3)),
    nukeDelayMin, nukeDelayMax,
    abilityDelay: Math.round(70 + 260 * Math.pow(q, 1.4)),
    fleeReplanMs: 110,
  };
}
function makeBotLevel(key, label, precision) {
  const value = BOT_PRECISION_OVERRIDE != null ? BOT_PRECISION_OVERRIDE : precision;
  return Object.assign({ key, label }, botTraits(value));
}
const BOT_LEVELS = {
  easy: makeBotLevel('easy', 'Fácil', BOT_PRECISION_DEFAULTS.easy),
  medium: makeBotLevel('medium', 'Médio', BOT_PRECISION_DEFAULTS.medium),
  hard: makeBotLevel('hard', 'Difícil', BOT_PRECISION_DEFAULTS.hard),
};
function botPrecisionOf(lv) {
  return lv && Number.isFinite(Number(lv.precision)) ? clamp01(lv.precision) : 0.6;
}
function cleanBotLevel(v) {
  return v === 'easy' || v === 'hard' ? v : 'medium';
}

// ---------------------------------------------------------------------------
// IA dos bots (v2: movimento contínuo + habilidades + NUKE)
// ---------------------------------------------------------------------------
// Os bots jogam com as mesmas regras dos humanos: andam por pixel com o núcleo
// contínuo (HALF=13, colisão em amostras <= 6 px, crédito de movimento), param
// no meio da casa, contornam quinas, coletam power-ups ao mudar de casa, usam
// habilidades (Robô/Maga/Neve) e o NUKE (carga de 0,45 s parado, centro exato
// em px). O nível controla só inteligência/decisão: latência de reação,
// cadência de decisão, hesitações, erros de fuga e a qualidade das escolhas.
// A velocidade é a mesma dos humanos para todos os níveis — inclusive na fuga
// (sem bônus de corrida): a única vantagem dos bots é a inteligência deles.
const BOT_SAFE_EXTRA_MS = 600;            // margem além do maior pavio possível
// Margem extra para o bot conseguir SAIR de uma casa antes do perigo chegar
// (além do tempo de um passo): o fechamento/evento especial mata pela caixa
// (HALF = 13 px), então entrar numa casa que fecha "em cima da hora" é morte.
const BOT_EXIT_MARGIN_MS = 450;
// Janela de segurança da arena: o bot trata como "zona de fuga" qualquer casa
// dos anéis que ainda vão fechar (ou das casas marcadas pelo evento especial)
// que vão virar parede nos próximos 14 s. Tempo de sobra para atravessar o corredor do anel
// (as vezes com tijolos bloqueando a saída) e sair para o miolo.
const BOT_ARENA_AVOID_MS = 14000;
// Ao atravessar uma casa que vai virar parede, folga extra além de um passo:
// evita rotas que rasparam o fechamento do anel (ex.: fugir de bomba correndo
// pelo próprio anel nos últimos instantes).
const BOT_ARENA_TRANSIT_EXTRA_MS = 1200;
// Enquanto o anel vai fechar em breve, o bot não planta bomba (comum ou NUKE)
// a até 2 casas dele: a explosão bloquearia a rota de fuga para dentro do
// anel e o deixaria prensado contra a parede que está subindo.
const BOT_RING_PLANT_QUIET_MS = 4500;
const BOT_RING_PLANT_BUFFER = 2;
const BOT_NUKE_OFFSETS = [0.5, 0.3, 0.7]; // centros fracionários (caixa cabe na casa)

module.exports = {
  BOT_CHAR_SWAP_CHANCE,
  BOT_PRECISION_DEFAULTS,
  BOT_PRECISION_OVERRIDE,
  clamp01,
  botTraits,
  makeBotLevel,
  BOT_LEVELS,
  botPrecisionOf,
  cleanBotLevel,
  BOT_SAFE_EXTRA_MS,
  BOT_EXIT_MARGIN_MS,
  BOT_ARENA_AVOID_MS,
  BOT_ARENA_TRANSIT_EXTRA_MS,
  BOT_RING_PLANT_QUIET_MS,
  BOT_RING_PLANT_BUFFER,
  BOT_NUKE_OFFSETS,
};
