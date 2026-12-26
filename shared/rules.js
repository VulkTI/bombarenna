/*
 * BOMBARENA — regras compartilhadas entre servidor (Node) e cliente (navegador).
 *
 * Módulo UMD, sem dependências: o mesmo arquivo é carregado por `require()` no
 * servidor e por <script> no navegador (globalThis.Bombarena.rules). É a fonte
 * única de constantes do tabuleiro, opções de tempo limite e cronograma dos
 * eventos da arena — nada disso deve ser duplicado em server.js ou no cliente.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.Bombarena = root.Bombarena || {};
    root.Bombarena.rules = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // -------------------------------------------------------------------------
  // Tabuleiro e partida
  // -------------------------------------------------------------------------
  const COLS = 15;
  const ROWS = 13;
  const TILE = 48;
  const MAP_W = COLS * TILE;
  const MAP_H = ROWS * TILE;
  const MATCH_TARGET = 3;
  const MAX_PLAYERS = 4;

  // -------------------------------------------------------------------------
  // Tempo limite da rodada (1:30 a 3:00, de 30 em 30 s; padrão 1:30; v1.6.1: sem 1:00)
  // -------------------------------------------------------------------------
  const TIME_LIMIT_OPTIONS_SEC = Object.freeze([90, 120, 150, 180]);
  const DEFAULT_TIME_LIMIT_SEC = 90;

  function cleanTimeLimitSec(v) {
    const n = Number(v);
    return TIME_LIMIT_OPTIONS_SEC.includes(n) ? n : DEFAULT_TIME_LIMIT_SEC;
  }

  // -------------------------------------------------------------------------
  // Eventos da arena, todos derivados do tempo limite T:
  //  - fechamento em anéis: começa em T/3 e termina em 2T/3 (4 anéis no mapa
  //    15×13; cada passo fecha 1 casa de cada lado: 13×11 → 11×9 → 9×7 → 7×5
  //    → 5×5);
  //  - Raio da Arena Voltaica (evento especial do mapa `voltaic-gem`):
  //    cronograma próprio via buildBoltSchedule — primeira marcação em T/4,
  //    marcação 2 s antes de cada impacto, intervalo g(n) = max(2 s, 5 s ×
  //    0,8^(n−1)) e potência p(n) = g(n)/5 s (piso 0,4); último impacto em
  //    T − 3 s. Mapas sem evento especial (Campos Gramados) só têm anéis.
  // -------------------------------------------------------------------------
  const SHRINK_W = 5;
  const SHRINK_H = 5;
  const SHRINK_BOUNDS = Object.freeze({
    l: Math.floor((COLS - SHRINK_W) / 2),
    r: Math.floor((COLS - SHRINK_W) / 2) + SHRINK_W - 1,
    t: Math.floor((ROWS - SHRINK_H) / 2),
    b: Math.floor((ROWS - SHRINK_H) / 2) + SHRINK_H - 1,
  });
  // 1 passo fecha 1 casa de cada lado que ainda pode diminuir. Partindo do
  // miolo 13×11 (1..13 × 1..11) até o quadrado central 5×5 são 4 passos.
  const SHRINK_RINGS = Math.max(
    Math.ceil((COLS - 2 - SHRINK_W) / 2),
    Math.ceil((ROWS - 2 - SHRINK_H) / 2)
  );
  const SHRINK_BLINK_MS = 3000;
  const SHRINK_MAX_PREVIEW_MS = 10000;

  // Raio da Arena Voltaica (evento especial `voltaic-gem`): constantes do
  // agendador e dos efeitos (Supercharged no Robô, Shock nos demais e o
  // Atordoamento causado por Nuke no Robô Supercharged).
  const BOLT_WARN_MS = 2000;
  const BOLT_BASE_INTERVAL_MS = 5000;
  const BOLT_MIN_INTERVAL_MS = 2000;
  const BOLT_INTERVAL_DECAY = 0.8;
  const BOLT_END_GUARD_MS = 3000;
  const BOLT_BASE_SUPERCHARGED_MS = 6000;
  const BOLT_SPEED_BONUS = 1.5;
  const BOLT_CD_REDUCTION = 0.3;
  const BOLT_STUN_MS = 1000;
  const BOLT_SHOCK_MS = 3000;
  const BOLT_SHOCK_SLOW = 0.5;
  const BOLT_WEAK_BELOW = 7;
  const NUKE_DAZE_MS = 3000;
  const NUKE_DAZE_MIN = 0.01;
  const NUKE_DAZE_MAX = 0.20;

  /**
   * Cronograma do Raio da Arena Voltaica (ms relativos ao início da rodada):
   * primeira marcação em T/4; impacto em T/4 + 2 s; cada impacto seguinte é
   * g(n) depois, com g(n) = max(2 s, 5 s × 0,8^(n−1)); potência
   * p(n) = g(n) / 5 s (piso 0,4). O último impacto cabe em T − 3 s.
   * @param {number} limitMs tempo limite em milissegundos
   * @returns {{firstMarkAt:number, strikes:Array<{at:number, markAt:number, potency:number}>}}
   */
  function buildBoltSchedule(limitMs) {
    const T = Math.max(1000, Number(limitMs) || DEFAULT_TIME_LIMIT_SEC * 1000);
    const firstMarkAt = T / 4;
    const warnMs = BOLT_WARN_MS;
    const last = T - BOLT_END_GUARD_MS;
    const strikes = [];
    let n = 0;
    let at = firstMarkAt + warnMs;
    const floorPotency = BOLT_MIN_INTERVAL_MS / BOLT_BASE_INTERVAL_MS;
    while (at <= last + 1e-9 && strikes.length < 1000) {
      const potency = Math.max(floorPotency, Math.pow(BOLT_INTERVAL_DECAY, n));
      const atR = Math.round(at * 1000) / 1000;
      const markR = Math.round((at - warnMs) * 1000) / 1000;
      strikes.push({ at: atR, markAt: markR, potency: Math.round(potency * 1e6) / 1e6 });
      n += 1;
      at += Math.max(BOLT_MIN_INTERVAL_MS, BOLT_BASE_INTERVAL_MS * potency);
    }
    return { firstMarkAt: Math.round(firstMarkAt * 1000) / 1000, strikes };
  }

  /**
   * Cronograma da rodada em tempos relativos ao início (ms).
   * @param {number} limitMs tempo limite em milissegundos
   */
  function buildRoundSchedule(limitMs) {
    const T = Math.max(1000, Number(limitMs) || DEFAULT_TIME_LIMIT_SEC * 1000);
    const shrinkStart = T / 3;
    const shrinkEnd = (2 * T) / 3;
    const shrinkTimes = [];
    if (SHRINK_RINGS <= 1) shrinkTimes.push(Math.round(shrinkStart));
    else {
      for (let i = 0; i < SHRINK_RINGS; i++) {
        shrinkTimes.push(Math.round(shrinkStart + (i * (shrinkEnd - shrinkStart)) / (SHRINK_RINGS - 1)));
      }
    }
    const shrinkIntervalMs = shrinkTimes.length > 1 ? shrinkTimes[1] - shrinkTimes[0] : shrinkEnd - shrinkStart;
    const shrinkPreviewMs = Math.max(1000, Math.min(SHRINK_MAX_PREVIEW_MS, Math.floor(shrinkIntervalMs / 2)));

    return {
      limitMs: T,
      shrinkStartAt: Math.round(shrinkStart),
      shrinkEndAt: Math.round(shrinkEnd),
      shrinkTimes,
      shrinkIntervalMs,
      shrinkPreviewMs,
      shrinkBlinkMs: SHRINK_BLINK_MS,
    };
  }

  function formatClock(ms) {
    const total = Math.max(0, Math.ceil(Number(ms) / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  return {
    COLS, ROWS, TILE, MAP_W, MAP_H, MATCH_TARGET, MAX_PLAYERS,
    TIME_LIMIT_OPTIONS_SEC, DEFAULT_TIME_LIMIT_SEC, cleanTimeLimitSec,
    SHRINK_W, SHRINK_H, SHRINK_BOUNDS, SHRINK_RINGS, SHRINK_BLINK_MS, SHRINK_MAX_PREVIEW_MS,
    BOLT_WARN_MS, BOLT_BASE_INTERVAL_MS, BOLT_MIN_INTERVAL_MS, BOLT_INTERVAL_DECAY, BOLT_END_GUARD_MS,
    BOLT_BASE_SUPERCHARGED_MS, BOLT_SPEED_BONUS, BOLT_CD_REDUCTION, BOLT_STUN_MS, BOLT_SHOCK_MS,
    BOLT_SHOCK_SLOW, BOLT_WEAK_BELOW, NUKE_DAZE_MS, NUKE_DAZE_MIN, NUKE_DAZE_MAX,
    buildBoltSchedule, buildRoundSchedule, formatClock,
  };
});
