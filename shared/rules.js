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
  //  - paredes azuis: marcação em 3T/4 (3 s antes), blocos a cada 4 s, com a
  //    última colocação até T − 3 s (sempre resta tempo de jogo com ela de pé).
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

  const WALL_WARN_MS = 3000;       // marcação azul antes de cada parede subir
  const WALL_CADENCE_MS = 4000;    // intervalo entre colocações
  const WALL_END_GUARD_MS = 3000;  // última parede sobe até T − 3 s
  const WALL_MIN_FREE_CELLS = 7;   // nunca deixa a arena com menos casas livres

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

    // Paredes: primeira colocação 3 s depois de 3T/4; depois a cada 4 s, até
    // que a próxima passe de T − 3 s.
    const wallStart = (3 * T) / 4;
    const wallLast = T - WALL_END_GUARD_MS;
    const wallPlacements = [];
    for (let at = wallStart + WALL_WARN_MS; at <= wallLast + 1e-9; at += WALL_CADENCE_MS) {
      wallPlacements.push(Math.round(at));
    }
    return {
      limitMs: T,
      shrinkStartAt: Math.round(shrinkStart),
      shrinkEndAt: Math.round(shrinkEnd),
      shrinkTimes,
      shrinkIntervalMs,
      shrinkPreviewMs,
      shrinkBlinkMs: SHRINK_BLINK_MS,
      wallStartAt: Math.round(wallStart),
      wallWarnMs: WALL_WARN_MS,
      wallCadenceMs: WALL_CADENCE_MS,
      wallEndGuardMs: WALL_END_GUARD_MS,
      wallPlacements,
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
    WALL_WARN_MS, WALL_CADENCE_MS, WALL_END_GUARD_MS, WALL_MIN_FREE_CELLS,
    buildRoundSchedule, formatClock,
  };
});
