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
// Precisão 1 = gênio perfeito: joga sempre o plano ótimo, sem sortear erro,
// sem latência de reação/cadência e sem desperdiçar recursos (não consome RNG).
function botPerfect(lv) {
  return botPrecisionOf(lv) >= 1;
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
// Folga ao ATRAVESSAR uma casa coberta por NUKE: o pavio é o mesmo em toda a
// área e o bot só precisa sair da casa antes de ela pegar fogo (com margem),
// não ter 1 s inteiro sobrando — sem isso a fuga de um canto coberto pelo
// NUKE (3–5 casas até sair do círculo) era descartada e o bot ficava parado.
const BOT_NUKE_TRAVERSE_MARGIN = 400;
// Janela de segurança da arena: o bot trata como "zona de fuga" qualquer casa
// dos anéis que ainda vão fechar (ou das casas marcadas pelo evento especial)
// que vão virar parede nos próximos 5 s. Tempo de sobra para atravessar o corredor do anel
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

// ---------------------------------------------------------------------------
// v2.2: melhorias estruturais de IA
// ---------------------------------------------------------------------------
// 1) Plantio com intenção: além do tijolo, só planta numa bomba comum por
// causa de um adversário se, no instante do estouro, ele tiver no máximo
// BOT_PLANT_ESCAPES_MAX casas de fuga fora da explosão (0 = corredor/beco
// fechado). 0 desliga e volta ao antigo "acertei a linha".
const BOT_PLANT_INTENT = 0;
const BOT_PLANT_ESCAPES_MAX = 1;
// Alvo mirando bomba ou segurando NUKE fica preso no lugar: conta como encurralado.
const BOT_PLANT_BUSY_TRAP = 0;
// 2) Previsão da posição futura do alvo (velocidade/direção) no instante do
// estouro/impacto. 0 desliga.
const BOT_PREDICT_MS = 0;
// 3) Navegação com custo de risco: becos, casas que o anel vai fechar e
// disputa de power-up com quem está mais perto. 0 desliga.
const BOT_NAV_RISK = 0;
const BOT_NAV_DEADEND_PEN = 2.5;   // penalidade por passo em casa com <=1 saída
const BOT_NAV_RING_PEN = 2;        // penalidade por casa que algum anel vai fechar
const BOT_NAV_CONTEST = 1;         // 1 = não disputa power-up com quem está mais perto
const BOT_NAV_SAFE_WAIT = 0;       // 1 = pontos de espera seguros no passeio
// 4) Fuga preventiva: mínimo de rotas independentes de fuga para plantar.
const BOT_PLANT_ROUTES = 1;
// 5) Economia de habilidades: guarda recarga quando o uso não agrega.
const BOT_ECON_MAGA = 0;
const BOT_ECON_ROBO = 0;
// 6) Valor de longo prazo: folga de fuga que o bot aceita abrir mão quando o
// plantio deixa o adversário sem saída; disputa do miolo com o anel fechando.
const BOT_TRADE_MARGIN_MS = 0;
const BOT_CLOSING_CONTEST = 1;

module.exports = {
  BOT_CHAR_SWAP_CHANCE,
  BOT_PRECISION_DEFAULTS,
  BOT_PRECISION_OVERRIDE,
  clamp01,
  botTraits,
  makeBotLevel,
  BOT_LEVELS,
  botPrecisionOf,
  botPerfect,
  cleanBotLevel,
  BOT_SAFE_EXTRA_MS,
  BOT_EXIT_MARGIN_MS,
  BOT_NUKE_TRAVERSE_MARGIN,
  BOT_ARENA_AVOID_MS,
  BOT_ARENA_TRANSIT_EXTRA_MS,
  BOT_RING_PLANT_QUIET_MS,
  BOT_RING_PLANT_BUFFER,
  BOT_NUKE_OFFSETS,
  BOT_PLANT_INTENT,
  BOT_PLANT_ESCAPES_MAX,
  BOT_PLANT_BUSY_TRAP,
  BOT_PREDICT_MS,
  BOT_NAV_RISK,
  BOT_NAV_DEADEND_PEN,
  BOT_NAV_RING_PEN,
  BOT_NAV_CONTEST,
  BOT_NAV_SAFE_WAIT,
  BOT_PLANT_ROUTES,
  BOT_ECON_MAGA,
  BOT_ECON_ROBO,
  BOT_TRADE_MARGIN_MS,
  BOT_CLOSING_CONTEST,
};
