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
  //    T − 3 s;
  //  - Rajada de Vento (evento especial do mapa `meadow-gust`, Campos
  //    Gramados): rajadas aleatórias via buildGustSchedule — a primeira
  //    começa em max(6 s, 18% de T), cada uma dura 2,6–4,2 s, empurra para a
  //    esquerda com pico de 0,06–0,10 px/ms (abaixo do passo base 0,16 px/ms)
  //    multiplicado pelo envelope suave gustEnvelope (rampa de até 0,9 s na
  //    entrada e na saída) e os intervalos entre rajadas são de 9–16 s; a
  //    última termina até T − 3 s. Mapas sem evento especial só têm anéis.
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
  // CD fixo do Robô para receber outro raio (não escala com a potência):
  // durante esse CD ele é tratado como qualquer outro personagem pelo raio
  // (casa alvo é letal; cruz aplica Shock).
  const BOLT_ROBOT_CD_MS = 12000;
  const BOLT_SPEED_BONUS = 1.5;
  const BOLT_CD_REDUCTION = 0.3;
  const BOLT_STUN_MS = 1000;
  const BOLT_SHOCK_MS = 3000;
  const BOLT_SHOCK_SLOW = 0.5;
  const BOLT_WEAK_BELOW = 7;
  const NUKE_DAZE_MS = 3000;
  const NUKE_DAZE_MIN = 0.01;
  const NUKE_DAZE_MAX = 0.20;

  // Rajada de Vento (evento especial `meadow-gust`): rajadas aleatórias que
  // empurram os jogadores para a esquerda (direção -1 em px).
  const GUST_DIR = -1;
  const GUST_FIRST_FRAC = 0.18;
  const GUST_FIRST_MIN_MS = 6000;
  const GUST_MIN_GAP_MS = 9000;
  const GUST_MAX_GAP_MS = 16000;
  const GUST_MIN_DURATION_MS = 2600;
  const GUST_MAX_DURATION_MS = 4200;
  const GUST_END_GUARD_MS = 3000;
  // Pico do empurrão em px/ms (passo base do jogador: 48/300 = 0,16 px/ms).
  // O deslocamento efetivo é bem menor que speed × duração: o envelope suave
  // (gustEnvelope) sobe e desce em até GUST_ENVELOPE_MS, então a média fica em
  // torno de 65–79% do pico (~102–330 px por rajada, contra 520–1260 antes).
  const GUST_SPEED_MIN = 0.06;
  const GUST_SPEED_MAX = 0.10;
  const GUST_ENVELOPE_MS = 900;
  // Aceleração do cenário de Campos Gramados (só visual, no cliente): o
  // relógio do cenário ganha velocidade a partir de GUST_SCENE_LEAD_MS antes
  // da rajada, atinge GUST_SCENE_PEAK enquanto ela sopra e retorna ao ritmo
  // normal (1×) ao longo de GUST_SCENE_RELEASE_MS depois que ela termina.
  const GUST_SCENE_LEAD_MS = 2000;
  const GUST_SCENE_RELEASE_MS = 2000;
  const GUST_SCENE_PEAK = 2;

  /**
   * Envelope suave da Rajada de Vento (0..1). Em `elapsedMs` após o início de
   * uma rajada de `durationMs`: 0 no instante inicial, sobe em smoothstep até 1
   * ao longo de GUST_ENVELOPE_MS (limitado a 35% da duração), fica em 1 no
   * platô e desce de volta a 0 nos últimos GUST_ENVELOPE_MS. Servidor
   * (tickGust/gustSpeedAt) e cliente (localGust/meadowGustTarget) usam esta
   * mesma função para o empurrão e o cenário entrarem/saírem sem solavanco.
   * @param {number} elapsedMs tempo decorrido desde o início da rajada
   * @param {number} durationMs duração total da rajada
   * @returns {number} fator 0..1
   */
  function gustEnvelope(elapsedMs, durationMs) {
    const dur = Number(durationMs);
    if (!(dur > 0)) return 0;
    const t = Math.max(0, Math.min(dur, Number(elapsedMs) || 0));
    const ramp = Math.min(GUST_ENVELOPE_MS, dur * 0.35);
    if (!(ramp > 0)) return 0;
    const smooth = (x) => {
      const u = Math.max(0, Math.min(1, x / ramp));
      return u * u * (3 - 2 * u);
    };
    return Math.min(smooth(t), smooth(dur - t));
  }

  /**
   * Envelope (0..1) da aceleração do cenário na Rajada de Vento. Em `tMs`,
   * com a rajada entre `startAtMs` e `endAtMs`: 0 até GUST_SCENE_LEAD_MS antes
   * do início, sobe em smoothstep até 1 no início, fica em 1 durante a rajada
   * e desce em smoothstep até 0 ao longo de GUST_SCENE_RELEASE_MS após o fim.
   * O cliente multiplica o ritmo do cenário por 1 + (GUST_SCENE_PEAK − 1) ×
   * este envelope.
   * @param {number} tMs instante local (ms)
   * @param {number} startAtMs início da rajada (ms)
   * @param {number} endAtMs fim da rajada (ms)
   * @returns {number} fator 0..1
   */
  function gustSceneEnvelope(tMs, startAtMs, endAtMs) {
    const t = Number(tMs), start = Number(startAtMs), end = Number(endAtMs);
    if (!Number.isFinite(t) || !Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
    const lead = GUST_SCENE_LEAD_MS, release = GUST_SCENE_RELEASE_MS;
    const smooth = (u) => {
      const x = Math.max(0, Math.min(1, u));
      return x * x * (3 - 2 * x);
    };
    if (t <= start - lead || t >= end + release) return 0;
    if (t < start) return smooth((t - (start - lead)) / lead);
    if (t <= end) return 1;
    return 1 - smooth((t - end) / release);
  }

  /**
   * Cronograma da Rajada de Vento (ms relativos ao início da rodada).
   * A primeira rajada começa em max(GUST_FIRST_MIN_MS, T × GUST_FIRST_FRAC);
   * cada rajada dura entre GUST_MIN_DURATION_MS e GUST_MAX_DURATION_MS, com
   * velocidade entre GUST_SPEED_MIN e GUST_SPEED_MAX (power = 0..1 normalizado);
   * entre o fim de uma e o início da próxima passam GUST_MIN_GAP_MS..GUST_MAX_GAP_MS;
   * a última precisa terminar até T − GUST_END_GUARD_MS. `rng` é injetável nos testes.
   * @param {number} limitMs tempo limite em milissegundos
   * @param {() => number} [rng] gerador [0, 1) (padrão Math.random)
   * @returns {{firstAt:number, gusts:Array<{startAt:number, endAt:number, durationMs:number, speed:number, power:number}>}}
   */
  function buildGustSchedule(limitMs, rng) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const T = Math.max(1000, Number(limitMs) || DEFAULT_TIME_LIMIT_SEC * 1000);
    const clamp01 = (v) => Math.max(0, Math.min(0.999999, Number(v) || 0));
    const firstAt = Math.max(GUST_FIRST_MIN_MS, Math.round(T * GUST_FIRST_FRAC));
    const lastEnd = T - GUST_END_GUARD_MS;
    const gusts = [];
    let at = firstAt;
    let guard = 0;
    while (guard++ < 500) {
      const durationMs = Math.round(GUST_MIN_DURATION_MS + clamp01(rand()) * (GUST_MAX_DURATION_MS - GUST_MIN_DURATION_MS));
      if (at + durationMs > lastEnd + 1e-9) break;
      const speedRaw = GUST_SPEED_MIN + clamp01(rand()) * (GUST_SPEED_MAX - GUST_SPEED_MIN);
      const speed = Math.round(speedRaw * 1000) / 1000;
      const power = Math.round(((speed - GUST_SPEED_MIN) / (GUST_SPEED_MAX - GUST_SPEED_MIN)) * 1000) / 1000;
      const startAt = Math.round(at);
      const endAt = Math.round(at + durationMs);
      gusts.push({ startAt, endAt, durationMs, speed, power });
      at += durationMs + GUST_MIN_GAP_MS + clamp01(rand()) * (GUST_MAX_GAP_MS - GUST_MIN_GAP_MS);
    }
    return { firstAt, gusts };
  }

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
    BOLT_BASE_SUPERCHARGED_MS, BOLT_ROBOT_CD_MS, BOLT_SPEED_BONUS, BOLT_CD_REDUCTION, BOLT_STUN_MS, BOLT_SHOCK_MS,
    BOLT_SHOCK_SLOW, BOLT_WEAK_BELOW, NUKE_DAZE_MS, NUKE_DAZE_MIN, NUKE_DAZE_MAX,
    GUST_DIR, GUST_FIRST_FRAC, GUST_FIRST_MIN_MS, GUST_MIN_GAP_MS, GUST_MAX_GAP_MS,
    GUST_MIN_DURATION_MS, GUST_MAX_DURATION_MS, GUST_END_GUARD_MS, GUST_SPEED_MIN, GUST_SPEED_MAX,
    GUST_ENVELOPE_MS, gustEnvelope, GUST_SCENE_LEAD_MS, GUST_SCENE_RELEASE_MS, GUST_SCENE_PEAK, gustSceneEnvelope,
    buildBoltSchedule, buildGustSchedule, buildRoundSchedule, formatClock,
  };
});
