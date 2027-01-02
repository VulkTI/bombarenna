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
  // Dificuldade da sala: 'normal' (padrão) | 'hard' (modo difícil)
  // -------------------------------------------------------------------------
  const DIFFICULTY_OPTIONS = Object.freeze(['normal', 'hard']);
  const DEFAULT_DIFFICULTY = 'normal';

  function cleanDifficulty(v) {
    return v === 'hard' ? 'hard' : DEFAULT_DIFFICULTY;
  }

  // -------------------------------------------------------------------------
  // Eventos da arena, todos derivados do tempo limite T:
  //  - fechamento em anéis: começa em T/3 e termina em 2T/3 (4 anéis no mapa
  //    15×13; cada passo fecha 1 casa de cada lado: 13×11 → 11×9 → 9×7 → 7×5
  //    → 5×5);
  //  - Raio da Arena Voltaica (evento especial do mapa `voltaic-gem`):
  //    cronograma próprio via buildBoltSchedule — primeira marcação em T/4
  //    no normal e T/6 no modo difícil, marcação 2 s antes de cada impacto,
  //    intervalo g(n) = max(2 s, 5 s × 0,8^(n−1)) no normal (decaimento 0,6
  //    no modo difícil) e potência p(n) = g(n)/5 s (piso 0,4); último
  //    impacto em T − 3 s;
  //  - Rajada de Vento (evento especial do mapa `meadow-gust`, Campos
  //    Gramados): rajadas aleatórias via buildGustSchedule — a primeira
  //    começa em max(5 s, 12% de T), cada uma dura 2,6–4,2 s, empurra para a
  //    esquerda com pico de 0,06–0,10 px/ms (abaixo do passo base 0,16 px/ms)
  //    multiplicado pelo envelope suave gustEnvelope (rampa de até 0,9 s na
  //    entrada e na saída) e os intervalos entre rajadas são de 5–9 s; a
  //    última termina até T − 3 s.
  //  - Borboleta Ladra de Bombas (evento especial `borboleta-ladra`, Campos
  //    Gramados, independente da Rajada de Vento — os dois eventos coexistem
  //    na mesma partida): cronograma aleatório via buildThiefSchedule — com
  //    1 jogador, 0 a 3 tentativas por rodada (15% nenhuma, 50% uma, 27%
  //    duas, 8% três); a 1ª em max(6 s, 15% de T)..45% de T, as próximas a
  //    cada 13–22 s, nenhuma começando depois de T − 8 s. No modo difícil
  //    (`difficulty === 'hard'`) os botes são mais espaçados e têm teto de
  //    16 por lane (THIEF_HARD_MAX_ATTEMPTS; além da guarda de T − 8 s):
  //    1ª em max(3,5 s, 4% de T)..16% de T, intervalos de 7–11,5 s por lane
  //    e escalonamento de lanes de 0,6–1,3 s. Com mais
  //    jogadores (2..4) cada jogador extra abre uma lane própria de
  //    borboleta (até 4 slots/lanes), mas não soma tentativa
  //    (THIEF_EXTRA_PER_PLAYER = 0, teto total 3): a rodada fica no sorteio
  //    base 0–3, espalhado entre lanes, com as largadas escalonadas em
  //    0,9–2,4 s entre si (no máximo 3 borboletas/botes por rodada). Cada tentativa
  //    do plano é um bote devido: se ela abandonar o alvo antes (alvo morreu
  //    ou plantou NUKE), volta ao poleiro e tenta de novo com outro alvo
  //    elegível, sem gastar a tentativa. Rajada e
  //    Borboleta usam RNGs injetáveis e independentes (buildGustSchedule e
  //    buildThiefSchedule). Mapas sem evento especial só têm anéis.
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
  // Modo difícil (`room.settings.difficulty === 'hard'`): Shock mais longo
  // (stun 2 s × p, lentidão 5 s × p), intervalo decaindo mais rápido
  // (0,6 em vez de 0,8), chegando ao piso de 2 s mais cedo, e primeira
  // marcação mais cedo: T/6 em vez de T/4 (1º impacto em T/6 + 2 s).
  const BOLT_HARD_STUN_MS = 2000;
  const BOLT_HARD_SHOCK_MS = 5000;
  const BOLT_HARD_INTERVAL_DECAY = 0.6;
  const BOLT_HARD_FIRST_DIV = 6;
  const BOLT_HARD_FIRST_FRAC = 1 / BOLT_HARD_FIRST_DIV;
  const NUKE_DAZE_MS = 3000;
  const NUKE_DAZE_MIN = 0.01;
  const NUKE_DAZE_MAX = 0.20;

  // Rajada de Vento (evento especial `meadow-gust`): rajadas aleatórias que
  // empurram os jogadores para a esquerda (direção -1 em px).
  const GUST_DIR = -1;
  const GUST_FIRST_FRAC = 0.12;
  const GUST_FIRST_MIN_MS = 5000;
  const GUST_MIN_GAP_MS = 5000;
  const GUST_MAX_GAP_MS = 9000;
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

  // Borboleta Ladra de Bombas (evento especial `borboleta-ladra`, Campos
  // Gramados): evento próprio, independente da Rajada de Vento (os dois
  // rodam juntos na mesma partida). Constantes calibráveis do cronograma, do
  // voo e da largada (px/ms no tabuleiro 720×624 = 15×13 casas; 1 casa = 48 px).
  const THIEF_MAX_ATTEMPTS = 3;       // teto de botes por borboleta/rodada (abandonar o alvo não gasta)
  // Escala por jogadores (1..MAX_PLAYERS): jogadores extras abrem lanes
  // próprias de borboleta (até MAX_PLAYERS ladras ao mesmo tempo), mas não
  // somam tentativas — THIEF_EXTRA_PER_PLAYER = 0 (teto
  // THIEF_MAX_ATTEMPTS_TOTAL = THIEF_MAX_ATTEMPTS = 3): o total sorteado
  // continua 0–3 (15% nenhuma, 50% uma, 27% duas, 8% três), só espalhado
  // entre as lanes (no máximo 3 borboletas/botes por rodada, uma lane por
  // tentativa). A lane 0 larga em t0 e cada lane seguinte em t0 + acúmulo de
  // THIEF_LANE_STAGGER_MIN_MS..MAX_MS.
  const THIEF_EXTRA_PER_PLAYER = 0;
  const THIEF_MAX_ATTEMPTS_TOTAL = THIEF_MAX_ATTEMPTS + (MAX_PLAYERS - 1) * THIEF_EXTRA_PER_PLAYER;
  const THIEF_LANE_STAGGER_MIN_MS = 900;
  const THIEF_LANE_STAGGER_MAX_MS = 2400;
  const THIEF_INV_MAX = 1;            // inventário: no máximo uma bomba carregada
  const THIEF_BUTTERFLIES = 5;        // borboletas do cenário (índice 0..4)
  // Quantidade de tentativas por partida (faixas cumulativas do sorteio):
  // 15% nenhuma; +50% = 65% uma; +27% = 92% duas; +8% = 100% três (média ~1,3).
  const THIEF_NONE_FRAC = 0.15;
  const THIEF_ONE_FRAC = 0.50;
  const THIEF_TWO_FRAC = 0.27;
  // Janela da 1ª tentativa: max(6 s, 15% de T) .. max(1º+1 s, 45% de T).
  const THIEF_FIRST_MIN_MS = 6000;
  const THIEF_FIRST_MIN_FRAC = 0.15;
  const THIEF_FIRST_MAX_FRAC = 0.45;
  // Intervalo entre tentativas (início a início): 13–22 s.
  const THIEF_GAP_MIN_MS = 13000;
  const THIEF_GAP_MAX_MS = 22000;
  // Nenhuma tentativa começa nos últimos THIEF_END_GUARD_MS da rodada.
  const THIEF_END_GUARD_MS = 8000;
  // Tempo de carregamento da bomba roubada (pavio pausado): 4–9 s.
  const THIEF_CARRY_MIN_MS = 4000;
  const THIEF_CARRY_MAX_MS = 9000;
  // Antecipação da largada perto do fim: larga até THIEF_ROUND_END_MARGIN_MS
  // antes de T (mas carrega ao menos THIEF_MIN_CARRY_MS depois de roubar).
  const THIEF_ROUND_END_MARGIN_MS = 1500;
  const THIEF_MIN_CARRY_MS = 250;
  // Voo e cálculo do bote: o tempo de voo real (distância × fator de curva /
  // THIEF_STRIKE_SPEED) + THIEF_SAFETY_MS precisa caber no pavio restante da
  // bomba (senão ela foge e volta a perseguir). O voo de ronda/carregamento
  // é lento e flutuante; o bote é mais decidido, mas ainda visível.
  const THIEF_SPEED = 0.085;          // px/ms (≈1 casa a cada 0,56 s; 720 px em ~8,5 s)
  const THIEF_STRIKE_SPEED = 0.18;    // px/ms: velocidade do bote (≈1 casa a cada 0,27 s)
  const THIEF_STRIKE_DETOUR = 1.1;    // fator do voo real no cálculo (curva/hesitação)
  const THIEF_SAFETY_MS = 850;        // margem de segurança do cálculo do bote
  const THIEF_TURN_RATE = 0.009;      // giro máx. do corpo (rad/ms; ~180° em ~350 ms)
  const THIEF_CATCH_R = 14;           // px: distância para considerar a bomba pega
  const THIEF_SPAWN_MARGIN = 140;     // px fora do tabuleiro por onde ela entra
  const THIEF_ORBIT_R = 130;          // px: raio amplo da órbita de perseguição ao alvo
  const THIEF_ORBIT_SQUASH = 0.78;    // achatamento vertical da órbita
  const THIEF_ORBIT_W = 0.00055;      // rad/ms (~1 volta a cada 11,4 s; ronda lenta)
  const THIEF_HOVER_MS = 950;         // pausa/hesitação pairando na ronda
  const THIEF_HOVER_GAP_MS = 3100;    // intervalo entre pausas na órbita
  const THIEF_FLEE_SPEED = 0.145;     // px/ms: passo de fuga (mais rápido que a ronda, sem ser teleporte)
  const THIEF_DROP_SAFETY_MS = 300;   // folga mínima para sair da área da própria bomba depois de largar
  const THIEF_RECONFIRM_MS = 150;     // margem mínima para reconferir o bote em andamento
  const THIEF_CARRY_PAD = 18;         // px de folga nas bordas enquanto carrega
  // Largada física da bomba roubada: a borboleta escolhe uma casa-alvo,
  // voa até ela por rota segura e só solta quando está de fato em cima da
  // casa (nunca teleporta a bomba).
  const THIEF_DROP_R = 12;            // px: distância máx. do centro da casa-alvo para soltar
  const THIEF_DROP_ETA_PAD_MS = 250;  // ms: folga para chegar ao alvo antes de dropAt (inicia o voo quando o tempo restante <= ETA + folga)
  const THIEF_DROP_RETRY_MS = 200;    // ms: intervalo entre novas procuras de casa-alvo quando nenhuma é válida
  const THIEF_DROP_ROAM_R = 150;      // px do mapa: raio do passeio lento ao redor da casa-alvo enquanto espera dropAt
  const THIEF_WANDER_RETARGET_MS = 4500; // tempo máx. voando a um ponto de ronda
  const THIEF_ROAM_MIN_DIST = 130;    // px: distância mínima do próximo ponto de passeio/ronda (voos amplos)
  const THIEF_FLAME_GRACE_MS = 180;   // folga após a chama apagar para voltar a circular
  const THIEF_PATH_MAX = 12;          // amostras do trajeto enviadas no snapshot
  const THIEF_JOIN_MS = 2600;         // cliente: tempo para sair da posição ambiente e convergir ao trajeto do servidor
  // Inteligência de armadilha da borboleta (nos DOIS modos, normal e
  // difícil): em vez de largar a bomba roubada numa casa aleatória, ela
  // pontua cada casa-alvo pela armadilha que a explosão faria ali — cobre
  // jogador(es) vivo(s), com bônus se for o alvo do roubo, bônus por poucas
  // saídas livres ortogonais da casa do jogador que fiquem fora da explosão
  // (cantos/corredores), bônus para jogador "moscando" (parado na casa) e
  // bônus quando ele não consegue sair da explosão antes do pavio acabar.
  const THIEF_HARD_COVER_SCORE = 100;   // por jogador vivo coberto pela explosão
  const THIEF_HARD_TARGET_BONUS = 60;   // extra se o jogador coberto é o alvo do roubo
  const THIEF_HARD_EXIT_SCORE = 25;     // por saída ortogonal bloqueada/presa na explosão (4 - saídas livres)
  const THIEF_TRAP_IDLE_MS = 600;       // ms parado (centro da casa, sem andar) para contar como "moscando"
  const THIEF_TRAP_IDLE_BONUS = 80;     // extra por jogador parado coberto pela explosão
  const THIEF_TRAP_KILL_BONUS = 120;    // extra quando o jogador coberto não tem fuga antes do pavio
  const THIEF_TRAP_REACT_MS = 260;      // ms de reação somados ao tempo de fuga do jogador
  // Janela extra (após o dropAt) em que a borboleta ainda procura uma casa
  // que cubra alguém antes de largar em qualquer casa segura (ambos os modos).
  const THIEF_TRAP_WINDOW_MS = 1200;
  // Modo difícil (`difficulty === 'hard'`): a borboleta ataca com mais
  // frequência que no normal, mas com teto por lane e ritmo mais espaçado
  // (menos travessuras, mais certeiras): 1ª tentativa em
  // [max(3,5 s, 4% de T), 16% de T], intervalos de 7–11,5 s entre tentativas
  // da mesma lane, escalonamento das lanes de 0,6–1,3 s e no máximo
  // THIEF_HARD_MAX_ATTEMPTS botes por lane. As frações de quantidade
  // (THIEF_HARD_NONE/ONE/TWO_FRAC) ficam em 0 e não são mais usadas para
  // limitar o plano (mantidas por compatibilidade).
  const THIEF_HARD_NONE_FRAC = 0;
  const THIEF_HARD_ONE_FRAC = 0;
  const THIEF_HARD_TWO_FRAC = 0;
  const THIEF_HARD_MAX_ATTEMPTS = 16;
  const THIEF_HARD_FIRST_MIN_MS = 3500;
  const THIEF_HARD_FIRST_MIN_FRAC = 0.04;
  const THIEF_HARD_FIRST_MAX_FRAC = 0.16;
  const THIEF_HARD_GAP_MIN_MS = 7000;
  const THIEF_HARD_GAP_MAX_MS = 11500;
  const THIEF_HARD_LANE_STAGGER_MIN_MS = 600;
  const THIEF_HARD_LANE_STAGGER_MAX_MS = 1300;
  // Modo difícil: a borboleta fica bem mais agressiva na perseguição e no
  // bote — orbita mais colada no alvo, quase sem hesitação, voa mais rápido,
  // dá o bote mais rápido e com menos margem de segurança (alcança a bomba
  // de muito mais longe), e carrega/larga mais depressa para voltar a atacar.
  const THIEF_HARD_SPEED = 0.13;
  const THIEF_HARD_STRIKE_SPEED = 0.30;
  const THIEF_HARD_STRIKE_DETOUR = 1.05;
  const THIEF_HARD_SAFETY_MS = 420;
  const THIEF_HARD_RECONFIRM_MS = 80;
  const THIEF_HARD_ORBIT_R = 72;
  const THIEF_HARD_ORBIT_W = 0.0009;
  const THIEF_HARD_HOVER_MS = 180;
  const THIEF_HARD_HOVER_GAP_MS = 4200;
  const THIEF_HARD_CARRY_MIN_MS = 2500;
  const THIEF_HARD_CARRY_MAX_MS = 5000;

  // Visitas casuais da borboleta (mesma borboleta do cenário descendo para
  // dentro da arena só para passear, sem interagir com bombas/jogadores):
  // independentes das tentativas de roubo. Por partida: 12% nenhuma, 50% uma,
  // 30% duas, 8% três. A 1ª cai em [max(5 s, 6% de T), 24% de T], as próximas
  // a cada 12–20 s; cada visita dura 9–14 s (descida + passeio + volta) e
  // nenhuma começa nos últimos 7 s da rodada. `rng` é injetável nos testes.
  const THIEF_VISIT_NONE_FRAC = 0.12;
  const THIEF_VISIT_ONE_FRAC = 0.50;
  const THIEF_VISIT_TWO_FRAC = 0.30;
  const THIEF_VISIT_FIRST_MIN_MS = 5000;
  const THIEF_VISIT_FIRST_MIN_FRAC = 0.06;
  const THIEF_VISIT_FIRST_MAX_FRAC = 0.24;
  const THIEF_VISIT_GAP_MIN_MS = 12000;
  const THIEF_VISIT_GAP_MAX_MS = 20000;
  const THIEF_VISIT_MIN_MS = 9000;
  const THIEF_VISIT_MAX_MS = 14000;
  const THIEF_VISIT_END_GUARD_MS = 7000;
  const THIEF_VISIT_MISS_MS = 6000;   // visita atrasada além disso é pulada
  const THIEF_VISIT_LEAD_MS = 3500;   // tempo mínimo restante na rodada para iniciar uma visita
  const THIEF_VISIT_MAX = 3;          // teto de visitas por partida

  // Poleiro de cada borboleta no cenário, em fração da arte (x/y da lista
  // `fx.meadow.butterflies` larga): o servidor projeta esse ponto para fora
  // do tabuleiro (mesma direção a partir do centro) para a borboleta sair e
  // voltar do lugar de onde ela está no cenário.
  const THIEF_PERCH = [
    { x: 0.175, y: 0.600 },
    { x: 0.265, y: 0.760 },
    { x: 0.745, y: 0.740 },
    { x: 0.825, y: 0.580 },
    { x: 0.800, y: 0.820 },
  ];

  /**
   * Ponto do cenário (fora do tabuleiro, a THIEF_SPAWN_MARGIN px da borda)
   * de onde a borboleta `idx` sai e para onde volta, na direção do poleiro
   * dela em THIEF_PERCH. Coordenadas em px do tabuleiro (720×624).
   * @param {number} idx índice da borboleta (0..4)
   * @returns {{x:number, y:number}}
   */
  function thiefRoost(idx) {
    const n = THIEF_PERCH.length;
    const p = THIEF_PERCH[((Math.floor(Number(idx) || 0) % n) + n) % n];
    const m = THIEF_SPAWN_MARGIN;
    const cx = MAP_W / 2, cy = MAP_H / 2;
    const dx = (p.x - 0.5) * MAP_W * 2.2;
    const dy = (p.y - 0.5) * MAP_H * 1.6;
    let t = Infinity;
    if (dx > 1e-6) t = Math.min(t, (MAP_W + m - cx) / dx);
    else if (dx < -1e-6) t = Math.min(t, (-m - cx) / dx);
    if (dy > 1e-6) t = Math.min(t, (MAP_H + m - cy) / dy);
    else if (dy < -1e-6) t = Math.min(t, (-m - cy) / dy);
    if (!Number.isFinite(t)) t = 0;
    return {
      x: Math.round((cx + dx * t) * 10) / 10,
      y: Math.round((cy + dy * t) * 10) / 10,
    };
  }

  /**
   * Cronograma das visitas casuais da borboleta (ms relativos ao início da
   * rodada): 0–3 visitas (12%/50%/30%/8%), 1ª em [max(5 s, 6% de T), 24% de
   * T], intervalo 12–20 s, duração 9–14 s, nada começando depois de
   * T − 7 s. `rng` injetável nos testes (rolagem da quantidade, 1º horário e,
   * por visita: intervalo e duração).
   * @param {number} limitMs tempo limite em milissegundos
   * @param {() => number} [rng] gerador [0, 1) (padrão Math.random)
   * @returns {{count:number, visits:Array<{at:number, ms:number}>}}
   */
  function buildThiefVisitSchedule(limitMs, rng) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const T = Math.max(1000, Number(limitMs) || DEFAULT_TIME_LIMIT_SEC * 1000);
    const clamp01 = (v) => Math.max(0, Math.min(0.999999, Number(v) || 0));
    const roll = clamp01(rand());
    let count = 0;
    if (roll >= THIEF_VISIT_NONE_FRAC) {
      if (roll < THIEF_VISIT_NONE_FRAC + THIEF_VISIT_ONE_FRAC) count = 1;
      else if (roll < THIEF_VISIT_NONE_FRAC + THIEF_VISIT_ONE_FRAC + THIEF_VISIT_TWO_FRAC) count = 2;
      else count = THIEF_VISIT_MAX;
    }
    const firstLo = Math.max(THIEF_VISIT_FIRST_MIN_MS, Math.round(T * THIEF_VISIT_FIRST_MIN_FRAC));
    const firstHi = Math.max(firstLo + 1000, Math.round(T * THIEF_VISIT_FIRST_MAX_FRAC));
    const lastStart = T - THIEF_VISIT_END_GUARD_MS;
    const visits = [];
    let at = firstLo + clamp01(rand()) * (firstHi - firstLo);
    for (let i = 0; i < count && i < THIEF_VISIT_MAX; i++) {
      if (i > 0) at += THIEF_VISIT_GAP_MIN_MS + clamp01(rand()) * (THIEF_VISIT_GAP_MAX_MS - THIEF_VISIT_GAP_MIN_MS);
      if (at > lastStart + 1e-9) break;
      const ms = Math.round(THIEF_VISIT_MIN_MS + clamp01(rand()) * (THIEF_VISIT_MAX_MS - THIEF_VISIT_MIN_MS));
      visits.push({ at: Math.round(at), ms });
    }
    return { count, visits };
  }

  // Hash FNV-1a de string → uint32 e PRNG mulberry32: usados para semear as
  // visitas por rodada (mesmo resultado para todos; não consomem o rng das
  // tentativas de roubo).
  function hashSeed(str) {
    const s = String(str);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }
  function mulberry32(seed) {
    let a = (Number(seed) || 0) >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Cronograma da Borboleta Ladra de Bombas (evento `borboleta-ladra`):
   * sorteia o índice da borboleta do cenário e as tentativas (horários em ms
   * relativos ao início da rodada). Com `playerCount` ausente/1 o
   * comportamento (e o consumo de RNG) é exatamente o legado de 1 lane: 0–3
   * tentativas — 15% nenhuma, 50% uma, 27% duas, 8% três; a 1ª cai em
   * [max(6 s, 15% de T), max(1º+1 s, 45% de T)], as seguintes a cada 13–22 s,
   * e nenhuma começa depois de T − 8 s. Com 2+ jogadores: mesmos 2 primeiros
   * sorteios (borboleta e rolagem base) e mesma janela do 1º horário (t0);
   * `lanes = players` (1..MAX_PLAYERS) e `count = min(THIEF_MAX_ATTEMPTS_TOTAL,
   * base + extra)` — sem bônus por jogador extra (`THIEF_EXTRA_PER_PLAYER = 0`),
   * então o total segue 0–3 (teto 3), só distribuído entre lanes. A tentativa i
   * vai para a lane `i % lanes`; a lane 0 começa em t0 e cada lane j>0 em
   * t0 + acúmulo de THIEF_LANE_STAGGER_MIN_MS..MAX_MS; as tentativas
   * seguintes da mesma lane somam THIEF_GAP_MIN_MS..MAX_MS. Nenhuma começa
   * depois de T − THIEF_END_GUARD_MS (a lane para). No modo difícil
   * (`difficulty === 'hard'`) só mudam as faixas/frações (mesma estrutura e
   * mesma ordem de chamadas ao `rng`): teto de THIEF_HARD_MAX_ATTEMPTS botes
   * por lane e ritmo mais espaçado (menos travessuras) — 1ª em
   * [max(3,5 s, 4% de T), max(1º+1 s, 16% de T)]; intervalos de 7–11,5 s entre
   * tentativas da mesma lane; escalonamento das lanes de 0,6–1,3 s. `rng` é
   * injetável nos testes (1ª chamada: índice da borboleta; 2ª: quantidade;
   * depois: t0, escalonamentos das lanes e intervalos). Cada item do plano é um bote
   * devido: se ela desistir do alvo antes do bote (alvo morreu/saiu ou
   * plantou NUKE), volta ao poleiro e tenta de novo com outro alvo elegível
   * sem consumir a tentativa; o roubo em si depende de o alvo plantar uma
   * bomba que dê tempo de bote.
   * @param {number} limitMs tempo limite em milissegundos
   * @param {() => number} [rng] gerador [0, 1) (padrão Math.random)
   * @param {number} [playerCount] jogadores da rodada (1..MAX_PLAYERS; ausente = 1)
   * @param {string} [difficulty] 'hard' usa as constantes THIEF_HARD_*; ausente/outro = normal
   * @returns {{butterfly:number, attempts:Array<{at:number, lane?:number}>, count:number, firstAt:number|null, lanes:number}}
   */
  function buildThiefSchedule(limitMs, rng, playerCount, difficulty) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const T = Math.max(1000, Number(limitMs) || DEFAULT_TIME_LIMIT_SEC * 1000);
    const clamp01 = (v) => Math.max(0, Math.min(0.999999, Number(v) || 0));
    const hard = difficulty === 'hard';
    const noneFrac = hard ? THIEF_HARD_NONE_FRAC : THIEF_NONE_FRAC;
    const oneFrac = hard ? THIEF_HARD_ONE_FRAC : THIEF_ONE_FRAC;
    const twoFrac = hard ? THIEF_HARD_TWO_FRAC : THIEF_TWO_FRAC;
    const gapMin = hard ? THIEF_HARD_GAP_MIN_MS : THIEF_GAP_MIN_MS;
    const gapMax = hard ? THIEF_HARD_GAP_MAX_MS : THIEF_GAP_MAX_MS;
    const staggerMin = hard ? THIEF_HARD_LANE_STAGGER_MIN_MS : THIEF_LANE_STAGGER_MIN_MS;
    const staggerMax = hard ? THIEF_HARD_LANE_STAGGER_MAX_MS : THIEF_LANE_STAGGER_MAX_MS;
    const firstMinMs = hard ? THIEF_HARD_FIRST_MIN_MS : THIEF_FIRST_MIN_MS;
    const firstMinFrac = hard ? THIEF_HARD_FIRST_MIN_FRAC : THIEF_FIRST_MIN_FRAC;
    const firstMaxFrac = hard ? THIEF_HARD_FIRST_MAX_FRAC : THIEF_FIRST_MAX_FRAC;
    const butterfly = Math.floor(clamp01(rand()) * THIEF_BUTTERFLIES);
    const roll = clamp01(rand());
    let base = 0;
    if (roll >= noneFrac) {
      if (roll < noneFrac + oneFrac) base = 1;
      else if (roll < noneFrac + oneFrac + twoFrac) base = 2;
      else base = THIEF_MAX_ATTEMPTS;
    }
    const firstLo = Math.max(firstMinMs, Math.round(T * firstMinFrac));
    const firstHi = Math.max(firstLo + 1000, Math.round(T * firstMaxFrac));
    const lastStart = T - THIEF_END_GUARD_MS;
    const players = Math.max(1, Math.min(MAX_PLAYERS, Math.floor(Number(playerCount)) || 1));
    // Modo legado (1 jogador / ausente): mesmos sorteios e mesmo formato de
    // saída de sempre ({ at } sem lane), só acrescentando lanes: 1. No modo
    // difícil o teto é THIEF_HARD_MAX_ATTEMPTS por lane (além da guarda
    // T − 8 s), com gaps mais espaçados.
    if (players <= 1) {
      const attempts = [];
      let at = firstLo + clamp01(rand()) * (firstHi - firstLo);
      if (hard) {
        while (at <= lastStart + 1e-9 && attempts.length < THIEF_HARD_MAX_ATTEMPTS) {
          attempts.push({ at: Math.round(at) });
          at += gapMin + clamp01(rand()) * (gapMax - gapMin);
        }
        return { butterfly, attempts, count: attempts.length, firstAt: attempts.length ? attempts[0].at : null, lanes: 1 };
      }
      const count = base;
      for (let i = 0; i < count && i < THIEF_MAX_ATTEMPTS; i++) {
        if (i > 0) at += gapMin + clamp01(rand()) * (gapMax - gapMin);
        if (at > lastStart + 1e-9) break;
        attempts.push({ at: Math.round(at) });
      }
      return { butterfly, attempts, count, firstAt: attempts.length ? attempts[0].at : null, lanes: 1 };
    }
    // 2+ jogadores: uma lane por jogador. Normal: o total não ganha bônus por
    // jogador extra (THIEF_EXTRA_PER_PLAYER = 0; teto THIEF_MAX_ATTEMPTS_TOTAL
    // = 3), só é espalhado entre lanes, que largam escalonadas a partir de t0.
    // Difícil: cada lane repete a cada gapMin..gapMax até o teto
    // THIEF_HARD_MAX_ATTEMPTS ou a guarda T − 8 s.
    const lanes = players;
    const extra = players - 1;
    const count = hard
      ? THIEF_HARD_MAX_ATTEMPTS * lanes
      : Math.min(THIEF_MAX_ATTEMPTS_TOTAL, base + extra * THIEF_EXTRA_PER_PLAYER);
    const t0 = firstLo + clamp01(rand()) * (firstHi - firstLo);
    const laneStart = [t0];
    for (let j = 1; j < lanes; j++) {
      const stagger = staggerMin + clamp01(rand()) * (staggerMax - staggerMin);
      laneStart.push(laneStart[j - 1] + stagger);
    }
    const attempts = [];
    const laneNext = new Array(lanes).fill(0);
    const laneDone = new Array(lanes).fill(false);
    for (let i = 0; i < count; i++) {
      const lane = i % lanes;
      if (laneDone[lane]) continue;
      let at;
      if (laneNext[lane] <= 0) at = laneStart[lane];
      else at = laneNext[lane] + gapMin + clamp01(rand()) * (gapMax - gapMin);
      if (at > lastStart + 1e-9) { laneDone[lane] = true; if (hard && laneDone.every(Boolean)) break; continue; }
      laneNext[lane] = at;
      attempts.push({ at: Math.round(at), lane });
    }
    attempts.sort((a, b) => (a.at - b.at) || (a.lane - b.lane));
    return { butterfly, attempts, count: hard ? attempts.length : count, firstAt: attempts.length ? attempts[0].at : null, lanes };
  }

  /**
   * Saco embaralhado (Fisher-Yates) das borboletas 0..THIEF_BUTTERFLIES-1 para
   * revezar quem é a Borboleta Ladra: cada saque usa um índice distinto até
   * esgotar o saco (as 5 aparecem em até 5 rodadas) e o primeiro índice de um
   * saco novo nunca repete o último sorteado (lastIdx). `rng` é injetável
   * nos testes.
   * @param {() => number} [rng] gerador [0, 1) (padrão Math.random)
   * @param {number} [lastIdx] último índice sorteado na rodada anterior (-1/ausente = nenhum)
   * @returns {number[]} saco embaralhado (use shift() para sacar)
   */
  function thiefButterflyBag(rng, lastIdx) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const clamp01 = (v) => Math.max(0, Math.min(0.999999, Number(v) || 0));
    const bag = [];
    for (let i = 0; i < THIEF_BUTTERFLIES; i++) bag.push(i);
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(clamp01(rand()) * (i + 1));
      const tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp;
    }
    const last = Number.isInteger(lastIdx) && lastIdx >= 0 && lastIdx < THIEF_BUTTERFLIES ? lastIdx : -1;
    if (last >= 0 && bag[0] === last && bag.length > 1) {
      const j = 1 + Math.floor(clamp01(rand()) * (bag.length - 1));
      const tmp = bag[0]; bag[0] = bag[j]; bag[j] = tmp;
    }
    return bag;
  }

  /**
   * Cronograma do Raio da Arena Voltaica (ms relativos ao início da rodada):
   * primeira marcação em T/4 no normal e em T/6 no modo difícil ('hard',
   * BOLT_HARD_FIRST_DIV); impacto em marcação + 2 s; cada impacto seguinte é
   * g(n) depois, com g(n) = max(2 s, 5 s × decay^(n−1)), decay = 0,8 no
   * normal e 0,6 no modo difícil; potência p(n) = g(n) / 5 s (piso 0,4).
   * O último impacto cabe em T − 3 s.
   * @param {number} limitMs tempo limite em milissegundos
   * @param {string} [difficulty] 'hard' usa BOLT_HARD_FIRST_DIV e BOLT_HARD_INTERVAL_DECAY; ausente/outro = normal
   * @returns {{firstMarkAt:number, strikes:Array<{at:number, markAt:number, potency:number}>}}
   */
  function buildBoltSchedule(limitMs, difficulty) {
    const T = Math.max(1000, Number(limitMs) || DEFAULT_TIME_LIMIT_SEC * 1000);
    const hard = difficulty === 'hard';
    const firstMarkAt = hard ? T / BOLT_HARD_FIRST_DIV : T / 4;
    const warnMs = BOLT_WARN_MS;
    const last = T - BOLT_END_GUARD_MS;
    const strikes = [];
    let n = 0;
    let at = firstMarkAt + warnMs;
    const decay = hard ? BOLT_HARD_INTERVAL_DECAY : BOLT_INTERVAL_DECAY;
    const floorPotency = BOLT_MIN_INTERVAL_MS / BOLT_BASE_INTERVAL_MS;
    while (at <= last + 1e-9 && strikes.length < 1000) {
      const potency = Math.max(floorPotency, Math.pow(decay, n));
      const atR = Math.round(at * 1000) / 1000;
      const markR = Math.round((at - warnMs) * 1000) / 1000;
      strikes.push({ at: atR, markAt: markR, potency: Math.round(potency * 1e6) / 1e6 });
      n += 1;
      at += Math.max(BOLT_MIN_INTERVAL_MS, BOLT_BASE_INTERVAL_MS * potency);
    }
    return { firstMarkAt: Math.round(firstMarkAt * 1000) / 1000, strikes };
  }

  // Nevasca no Laboratório (evento `lab-blizzard`, Laboratório Abandonado):
  //  - Normal: evento ÚNICO e FIXO de 15 s começando exatamente nos 50% do
  //    tempo limite (startAt = round(T/2), endAt = startAt + 15 s). Dois
  //    segundos antes (arriveAt = startAt - 2 s) a nevasca "chega": o aviso,
  //    a animação e o SFX de aproximação antecedem o evento e emendam nele.
  //  - Difícil: nevascas ALEATÓRIAS e frequentes logo depois dos 10 s
  //    iniciais, cada uma com duração entre 10 e 20 s e intervalos curtos
  //    (rng injetável; plano com `events[]`).
  // Em cada nevasca a porta fecha em LAB_DOOR_MS e a luz/porta voltam em
  // LAB_RESTORE_MS; durante a escuridão cada jogador (e cada bot) só enxerga
  // LAB_VISIBILITY_TILES casas ao redor de si. Tudo cabe em T − LAB_END_GUARD_MS.
  const LAB_EVENT_MS = 15000;
  const LAB_ARRIVE_MS = 2000;
  const LAB_DOOR_MS = 1600;
  const LAB_RESTORE_MS = 1600;
  const LAB_END_GUARD_MS = 4000;
  const LAB_VISIBILITY_TILES = 2;
  const LAB_HARD_FIRST_MIN_MS = 10500;
  const LAB_HARD_FIRST_MAX_MS = 13000;
  const LAB_HARD_MIN_MS = 10000;
  const LAB_HARD_MAX_MS = 20000;
  const LAB_HARD_GAP_MIN_MS = 2500;
  const LAB_HARD_GAP_MAX_MS = 5000;
  const LAB_HARD_MAX_EVENTS = 40;

  // Monta uma nevasca { arriveAt, startAt, darkAt, restoreAt, endAt, doorMs,
  // blackoutMs, restoreMs } a partir do início, da duração total e das rampas.
  // Em durações muito curtas as rampas encolhem para o ciclo caber inteiro.
  function labMakeEvent(arriveAt, startAt, durationMs, doorMsIn, restoreMsIn) {
    let doorMs = doorMsIn == null ? LAB_DOOR_MS : doorMsIn;
    let restoreMs = restoreMsIn == null ? LAB_RESTORE_MS : restoreMsIn;
    const dur = Math.max(0, Math.round(durationMs));
    if (doorMs + restoreMs > dur) {
      const half = Math.max(0, Math.floor(dur / 2));
      doorMs = Math.min(doorMs, half);
      restoreMs = Math.min(restoreMs, Math.max(0, dur - doorMs));
    }
    doorMs = Math.round(doorMs);
    restoreMs = Math.round(restoreMs);
    const blackoutMs = Math.max(0, dur - doorMs - restoreMs);
    const st = Math.max(0, Math.round(startAt));
    const ar = Math.max(0, Math.min(st, Math.round(arriveAt)));
    return {
      arriveAt: ar, startAt: st, darkAt: st + doorMs,
      restoreAt: st + doorMs + blackoutMs, endAt: st + doorMs + blackoutMs + restoreMs,
      doorMs, blackoutMs, restoreMs,
    };
  }

  function labEventList(schedule) {
    return schedule && Array.isArray(schedule.events) && schedule.events.length ? schedule.events : (schedule ? [schedule] : []);
  }

  function buildLabNormalSchedule(T) {
    const lastEnd = Math.max(0, T - LAB_END_GUARD_MS);
    // Início exato nos 50% do tempo limite; em rodadas curtas demais para os
    // 15 s caberem antes da guarda, desloca para trás (nunca passa de T).
    let startAt = Math.round(T * 0.5);
    if (startAt + LAB_EVENT_MS > lastEnd) startAt = Math.max(0, lastEnd - LAB_EVENT_MS);
    const avail = Math.max(0, lastEnd - startAt);
    const dur = Math.min(LAB_EVENT_MS, avail);
    const ev = labMakeEvent(startAt - LAB_ARRIVE_MS, startAt, dur, LAB_DOOR_MS, LAB_RESTORE_MS);
    return Object.assign({ hard: false, events: [ev] }, ev);
  }

  function buildLabHardSchedule(T, rng) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const lastEnd = Math.max(0, T - LAB_END_GUARD_MS);
    const events = [];
    let startAt = Math.round(LAB_HARD_FIRST_MIN_MS + rand() * (LAB_HARD_FIRST_MAX_MS - LAB_HARD_FIRST_MIN_MS));
    // Rodada curta: garante ao menos uma nevasca que caiba antes da guarda.
    if (startAt + LAB_HARD_MIN_MS > lastEnd) startAt = Math.max(0, Math.min(startAt, lastEnd - LAB_HARD_MIN_MS));
    for (let guard = 0; guard < LAB_HARD_MAX_EVENTS; guard++) {
      const minDur = LAB_HARD_MIN_MS;
      if (startAt + minDur > lastEnd) break;
      const maxDur = Math.min(LAB_HARD_MAX_MS, lastEnd - startAt);
      if (maxDur < minDur) break;
      const dur = Math.max(minDur, Math.min(maxDur, Math.round((minDur + rand() * (maxDur - minDur)) / 100) * 100));
      const ev = labMakeEvent(startAt - LAB_ARRIVE_MS, startAt, dur, LAB_DOOR_MS, LAB_RESTORE_MS);
      events.push(ev);
      // Próxima nevasca é frequente: intervalo curto (2,5–5 s) + 2 s de chegada.
      const gap = Math.round(LAB_HARD_GAP_MIN_MS + rand() * (LAB_HARD_GAP_MAX_MS - LAB_HARD_GAP_MIN_MS));
      const nextStart = ev.endAt + gap + LAB_ARRIVE_MS;
      if (nextStart + LAB_HARD_MIN_MS > lastEnd) break;
      startAt = nextStart;
    }
    if (!events.length) {
      const st = Math.max(0, Math.min(Math.round(T * 0.5), lastEnd));
      const dur = Math.max(0, Math.min(LAB_HARD_MIN_MS, lastEnd - st));
      events.push(labMakeEvent(st - LAB_ARRIVE_MS, st, dur, LAB_DOOR_MS, LAB_RESTORE_MS));
    }
    const first = events[0];
    return Object.assign({ hard: true, events }, first);
  }

  /**
   * Cronograma da Nevasca no Laboratório (ms relativos ao início da rodada).
   * Normal: evento único fixo de 15 s em T/2 (chegada 2 s antes). Difícil:
   * nevascas aleatórias de 10–20 s, frequentes, após os 10 s iniciais.
   * @param {number} limitMs tempo limite em milissegundos
   * @param {string} [difficulty] 'hard' liga o modo difícil (padrão normal)
   * @param {function} [rng] gerador 0..1 injetável no modo difícil
   */
  function buildLabSchedule(limitMs, difficulty, rng) {
    const T = Math.max(1000, Number(limitMs) || DEFAULT_TIME_LIMIT_SEC * 1000);
    const hard = (typeof cleanDifficulty === 'function' ? cleanDifficulty(difficulty) === 'hard' : difficulty === 'hard');
    return hard ? buildLabHardSchedule(T, rng) : buildLabNormalSchedule(T);
  }

  /**
   * Estado da Nevasca no instante tMs (ms relativos ao início da rodada):
   * phase 'idle' | 'incoming' | 'closing' | 'blackout' | 'restoring' | 'done';
   * darkness (0..1), doorOpen (1..0), blizzard (0..1), arriving (0..1, subida
   * da tempestade nos 2 s antes do início) e os limites do evento atual/próximo
   * (arriveAt/startAt/darkAt/restoreAt/endAt, eventIndex, eventCount).
   */
  function labStateAt(schedule, tMs) {
    const t = Number(tMs) || 0;
    const smooth = (u) => {
      const x = Math.max(0, Math.min(1, u));
      return x * x * (3 - 2 * x);
    };
    const list = labEventList(schedule);
    if (!list.length) {
      return { phase: 'idle', darkness: 0, doorOpen: 1, blizzard: 0, arriving: 0, eventIndex: 0, eventCount: 0 };
    }
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || !Number.isFinite(Number(e.startAt))) continue;
      const st = Number(e.startAt) || 0;
      const ar = Number(e.arriveAt != null ? e.arriveAt : st) || 0;
      const dk = Number(e.darkAt != null ? e.darkAt : st + (Number(e.doorMs) || 0)) || st;
      const rs = Number(e.restoreAt != null ? e.restoreAt : dk + (Number(e.blackoutMs) || 0)) || dk;
      const en = Number(e.endAt != null ? e.endAt : rs + (Number(e.restoreMs) || 0)) || rs;
      const base = {
        arriveAt: ar, startAt: st, darkAt: dk, restoreAt: rs, endAt: en,
        eventIndex: i, eventCount: list.length,
      };
      if (t < ar) {
        return Object.assign(base, { phase: 'idle', darkness: 0, doorOpen: 1, blizzard: 0, arriving: 0 });
      }
      if (t < st) {
        // Chegada da nevasca: 2 s de subida (aviso + animação + SFX).
        const k = st > ar ? smooth((t - ar) / (st - ar)) : 1;
        return Object.assign(base, { phase: 'incoming', darkness: 0, doorOpen: 1, blizzard: 0.55 * k, arriving: k });
      }
      if (t < dk) {
        const doorMs = Math.max(1, dk - st);
        const eK = smooth((t - st) / doorMs);
        const b = 0.55 + 0.45 * smooth((t - st) / Math.min(700, doorMs));
        return Object.assign(base, { phase: 'closing', darkness: eK, doorOpen: 1 - eK, blizzard: b, arriving: 0 });
      }
      if (t < rs) {
        return Object.assign(base, { phase: 'blackout', darkness: 1, doorOpen: 0, blizzard: 1, arriving: 0 });
      }
      if (t < en) {
        const restoreMs = Math.max(1, en - rs);
        const eK = smooth((t - rs) / restoreMs);
        return Object.assign(base, { phase: 'restoring', darkness: 1 - eK, doorOpen: eK, blizzard: 1 - eK, arriving: 0 });
      }
    }
    const last = list[list.length - 1] || {};
    return {
      phase: 'done', darkness: 0, doorOpen: 1, blizzard: 0, arriving: 0,
      eventIndex: list.length, eventCount: list.length,
      arriveAt: Number(last.arriveAt) || 0, startAt: Number(last.startAt) || 0,
      darkAt: Number(last.darkAt) || 0, restoreAt: Number(last.restoreAt) || 0, endAt: Number(last.endAt) || 0,
    };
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
    DIFFICULTY_OPTIONS, DEFAULT_DIFFICULTY, cleanDifficulty,
    SHRINK_W, SHRINK_H, SHRINK_BOUNDS, SHRINK_RINGS, SHRINK_BLINK_MS, SHRINK_MAX_PREVIEW_MS,
    BOLT_WARN_MS, BOLT_BASE_INTERVAL_MS, BOLT_MIN_INTERVAL_MS, BOLT_INTERVAL_DECAY, BOLT_END_GUARD_MS,
    BOLT_BASE_SUPERCHARGED_MS, BOLT_ROBOT_CD_MS, BOLT_SPEED_BONUS, BOLT_CD_REDUCTION, BOLT_STUN_MS, BOLT_SHOCK_MS,
    BOLT_SHOCK_SLOW, BOLT_HARD_STUN_MS, BOLT_HARD_SHOCK_MS, BOLT_HARD_INTERVAL_DECAY,
    BOLT_HARD_FIRST_DIV, BOLT_HARD_FIRST_FRAC,
    NUKE_DAZE_MS, NUKE_DAZE_MIN, NUKE_DAZE_MAX,
    GUST_DIR, GUST_FIRST_FRAC, GUST_FIRST_MIN_MS, GUST_MIN_GAP_MS, GUST_MAX_GAP_MS,
    GUST_MIN_DURATION_MS, GUST_MAX_DURATION_MS, GUST_END_GUARD_MS, GUST_SPEED_MIN, GUST_SPEED_MAX,
    GUST_ENVELOPE_MS, gustEnvelope, GUST_SCENE_LEAD_MS, GUST_SCENE_RELEASE_MS, GUST_SCENE_PEAK, gustSceneEnvelope,
    THIEF_MAX_ATTEMPTS, THIEF_EXTRA_PER_PLAYER, THIEF_MAX_ATTEMPTS_TOTAL,
    THIEF_LANE_STAGGER_MIN_MS, THIEF_LANE_STAGGER_MAX_MS,
    THIEF_INV_MAX, THIEF_BUTTERFLIES, THIEF_NONE_FRAC, THIEF_ONE_FRAC, THIEF_TWO_FRAC,
    THIEF_FIRST_MIN_MS, THIEF_FIRST_MIN_FRAC, THIEF_FIRST_MAX_FRAC, THIEF_GAP_MIN_MS, THIEF_GAP_MAX_MS, THIEF_END_GUARD_MS,
    THIEF_CARRY_MIN_MS, THIEF_CARRY_MAX_MS, THIEF_ROUND_END_MARGIN_MS, THIEF_MIN_CARRY_MS,
    THIEF_SPEED, THIEF_STRIKE_SPEED, THIEF_STRIKE_DETOUR, THIEF_FLEE_SPEED, THIEF_DROP_SAFETY_MS, THIEF_RECONFIRM_MS,
    THIEF_SAFETY_MS, THIEF_TURN_RATE, THIEF_CATCH_R, THIEF_SPAWN_MARGIN,
    THIEF_ORBIT_R, THIEF_ORBIT_SQUASH, THIEF_ORBIT_W, THIEF_HOVER_MS, THIEF_HOVER_GAP_MS, THIEF_CARRY_PAD, THIEF_WANDER_RETARGET_MS,
    THIEF_ROAM_MIN_DIST, THIEF_FLAME_GRACE_MS, THIEF_PATH_MAX, THIEF_JOIN_MS,
    THIEF_VISIT_NONE_FRAC, THIEF_VISIT_ONE_FRAC, THIEF_VISIT_TWO_FRAC, THIEF_VISIT_FIRST_MIN_MS, THIEF_VISIT_FIRST_MIN_FRAC,
    THIEF_VISIT_FIRST_MAX_FRAC, THIEF_VISIT_GAP_MIN_MS, THIEF_VISIT_GAP_MAX_MS, THIEF_VISIT_MIN_MS, THIEF_VISIT_MAX_MS,
    THIEF_VISIT_END_GUARD_MS, THIEF_VISIT_MISS_MS, THIEF_VISIT_LEAD_MS, THIEF_VISIT_MAX,
    THIEF_DROP_R, THIEF_DROP_ETA_PAD_MS, THIEF_DROP_RETRY_MS, THIEF_DROP_ROAM_R,
    THIEF_HARD_COVER_SCORE, THIEF_HARD_TARGET_BONUS, THIEF_HARD_EXIT_SCORE,
    THIEF_TRAP_IDLE_MS, THIEF_TRAP_IDLE_BONUS, THIEF_TRAP_KILL_BONUS, THIEF_TRAP_REACT_MS, THIEF_TRAP_WINDOW_MS,
    THIEF_HARD_NONE_FRAC, THIEF_HARD_ONE_FRAC, THIEF_HARD_TWO_FRAC, THIEF_HARD_MAX_ATTEMPTS,
    THIEF_HARD_FIRST_MIN_MS, THIEF_HARD_FIRST_MIN_FRAC, THIEF_HARD_FIRST_MAX_FRAC,
    THIEF_HARD_GAP_MIN_MS, THIEF_HARD_GAP_MAX_MS,
    THIEF_HARD_LANE_STAGGER_MIN_MS, THIEF_HARD_LANE_STAGGER_MAX_MS,
    THIEF_HARD_SPEED, THIEF_HARD_STRIKE_SPEED, THIEF_HARD_STRIKE_DETOUR, THIEF_HARD_SAFETY_MS, THIEF_HARD_RECONFIRM_MS,
    THIEF_HARD_ORBIT_R, THIEF_HARD_ORBIT_W, THIEF_HARD_HOVER_MS, THIEF_HARD_HOVER_GAP_MS,
    THIEF_HARD_CARRY_MIN_MS, THIEF_HARD_CARRY_MAX_MS,
    THIEF_PERCH, thiefRoost, buildThiefSchedule, buildThiefVisitSchedule, thiefButterflyBag, hashSeed, mulberry32,
    LAB_EVENT_MS, LAB_ARRIVE_MS, LAB_DOOR_MS, LAB_RESTORE_MS, LAB_END_GUARD_MS, LAB_VISIBILITY_TILES,
    LAB_HARD_FIRST_MIN_MS, LAB_HARD_FIRST_MAX_MS, LAB_HARD_MIN_MS, LAB_HARD_MAX_MS,
    LAB_HARD_GAP_MIN_MS, LAB_HARD_GAP_MAX_MS, LAB_HARD_MAX_EVENTS,
    buildLabSchedule, labStateAt,
    buildBoltSchedule, buildGustSchedule, buildRoundSchedule, formatClock,
  };
});
