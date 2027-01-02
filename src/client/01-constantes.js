  // =========================================================================
  // Constantes
  // =========================================================================
  // Regras e mapas vêm de /shared/rules.js e /shared/maps.js (mesma fonte do
  // servidor). Os fallbacks mantêm o cliente funcionando se o script faltar.
  const RULES = (window.Bombarena && window.Bombarena.rules) || null;
  const MAPS = (window.Bombarena && window.Bombarena.maps) || null;
  const TILE = RULES ? RULES.TILE : 48;
  const COLS = RULES ? RULES.COLS : 15;
  const ROWS = RULES ? RULES.ROWS : 13;
  const W = COLS * TILE;
  const H = ROWS * TILE;
  const TIME_LIMIT_OPTIONS_SEC = RULES ? RULES.TIME_LIMIT_OPTIONS_SEC : [90, 120, 150, 180];
  const DEFAULT_TIME_LIMIT_SEC = RULES ? RULES.DEFAULT_TIME_LIMIT_SEC : 90;
  const DEFAULT_MAP_ID = MAPS ? MAPS.DEFAULT_MAP_ID : 'arena-voltaica';
  function cleanTimeLimitSec(v) {
    const n = Number(v);
    return TIME_LIMIT_OPTIONS_SEC.indexOf(n) !== -1 ? n : DEFAULT_TIME_LIMIT_SEC;
  }
  function cleanDifficulty(v) {
    if (RULES && typeof RULES.cleanDifficulty === 'function') return RULES.cleanDifficulty(v);
    return v === 'hard' ? 'hard' : 'normal';
  }
  function cleanMapId(v) {
    if (MAPS) return MAPS.cleanMapId(v);
    return typeof v === 'string' && v ? v : DEFAULT_MAP_ID;
  }
  function mapInfo(id) {
    if (MAPS) return MAPS.getMap(id);
    return { id: DEFAULT_MAP_ID, name: 'Arena Voltaica', tagline: '', description: '', assets: {}, arena: {}, lobby: {}, match: {} };
  }
  function mapAssetUrl(mapOrId, key) {
    if (MAPS) return MAPS.assetUrl(mapOrId, key);
    return '';
  }
  function formatClock(ms) {
    if (RULES) return RULES.formatClock(ms);
    const total = Math.max(0, Math.ceil(Number(ms) / 1000));
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }
  const FUSE_MS = 2200;
  const NUKE_HOLD_MS = 450; // v1.5: segurar o botão de bomba p/ lançar o NUKE (0,45 s desde a v1.5.3)
  const NUKE_RADIUS = 2; // raio base (em casas) da explosão do NUKE
  const NUKE_RADIUS_STEP = 0.25; // v2: +0,25 casa de raio por carga de +alcance no lançamento
  const NUKE_RADIUS_MAX = NUKE_RADIUS + NUKE_RADIUS_STEP * 3; // 2,75 com 3 cargas
  // v1.5.2: animações do NUKE (substituem o corpo esférico piscando no chão)
  const NUKE_AREA_GROW_MS = 650; // círculo vermelho surge e expande até o anel da área
  const NUKE_FALL_START_MS = FUSE_MS / 2; // bomba nuclear aparece no céu na metade do pavio
  const NUKE_FALL_MS = FUSE_MS - NUKE_FALL_START_MS; // tempo de queda até o impacto (explosão)
  const NUKE_FALL_SIDE = 230; // deslocamento horizontal inicial (px): perde velocidade horizontal
  const NUKE_FALL_TOP = -56; // y inicial logo acima da arena (px) — entra logo no topo do canvas
  const NUKE_IMG_URL = 'bombs/bomba-atomica.png'; // arte da bomba (Bomba Atômica.png)
  const NUKE_IMG_SIZE = 92; // lado (px) do desenho da bomba nuclear
  // Geometria medida no PNG (1254×1254): o bico aponta para baixo-esquerda a
  // ~150,8° e fica a 0,5491 da largura desenhada a partir do centro da imagem.
  const NUKE_IMG_NOSE_ANGLE = (150.79 * Math.PI) / 180;
  const NUKE_IMG_NOSE_LEN = 0.5491;
  const NUKE_TARGET_MAX_DIST = 6; // distância máx. (Manhattan) jogador→alvo, igual ao servidor
  const NUKE_BLAST_CACHE = new Map();
  // v2: cobertura do NUKE medida do centro exato (ex, ey em px — o ponto
  // capturado no início da carga de 0,45 s) até o centro de cada casa: a casa
  // entra se a distância for <= raio*TILE (+epsilon); paredes fixas ficam de
  // fora quando o mapa é informado. Espelha nukeBlastCellsAt do servidor.
  function nukeBlastCellsAt(ex, ey, radius, map) {
    const r = Number(radius) > 0 ? Number(radius) : NUKE_RADIUS;
    const px = Number.isFinite(Number(ex)) ? Number(ex) : 0;
    const py = Number.isFinite(Number(ey)) ? Number(ey) : 0;
    const lim = r * TILE + 1e-6;
    const cacheKey = map ? '' : r.toFixed(3) + '|' + px.toFixed(2) + '|' + py.toFixed(2);
    let cells = map ? null : NUKE_BLAST_CACHE.get(cacheKey);
    if (cells) return cells;
    cells = [];
    const c0x = Math.floor(px / TILE);
    const c0y = Math.floor(py / TILE);
    const span = Math.ceil(r) + 1;
    const y0 = Math.max(0, c0y - span);
    const y1 = Math.min(ROWS - 1, c0y + span);
    const x0 = Math.max(0, c0x - span);
    const x1 = Math.min(COLS - 1, c0x + span);
    for (let y = y0; y <= y1; y++) {
      const dy = (y + 0.5) * TILE - py;
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5) * TILE - px;
        if (dx * dx + dy * dy > lim * lim) continue;
        if (map && map.charCodeAt(y * COLS + x) === 49) continue; // '1' = parede fixa
        cells.push([x, y]);
      }
    }
    if (!map) {
      if (NUKE_BLAST_CACHE.size >= 600) NUKE_BLAST_CACHE.clear();
      NUKE_BLAST_CACHE.set(cacheKey, cells);
    }
    return cells;
  }
  // v2: raio do NUKE = 2 + 0,25 por carga de +alcance ativa (range 1..4 → 2..2,75).
  function nukeRadiusForPlayer(me) {
    const range = me && Number.isFinite(Number(me.range)) ? Number(me.range) : 1;
    const stacks = Math.max(0, Math.min(3, Math.round(range) - 1));
    return NUKE_RADIUS + NUKE_RADIUS_STEP * stacks;
  }
  // Centro exato em px de uma bomba: o NUKE usa o ponto capturado no lançamento
  // (ex, ey); bombas comuns ficam sempre no meio da casa atual ((x+0,5)*TILE,
  // (y+0,5)*TILE), inclusive depois de empurradas congeladas pelo Boneco de Neve.
  function bombCenterPx(b) {
    const nuke = !!b && b.kind === 'nuke';
    const ex = nuke && Number.isFinite(Number(b.ex)) ? Number(b.ex) : (b.x + 0.5) * TILE;
    const ey = nuke && Number.isFinite(Number(b.ey)) ? Number(b.ey) : (b.y + 0.5) * TILE;
    return { ex, ey };
  }
  const NUKE_BLAST_CELLS = nukeBlastCellsAt((Math.floor(COLS / 2) + 0.5) * TILE, (Math.floor(ROWS / 2) + 0.5) * TILE, NUKE_RADIUS);
  const FLAME_MS = 480;
  const TARGET = RULES ? RULES.MATCH_TARGET : 3;
  const T_WALL = 1;
  const T_BRICK = 2;
  const STEP_BASE = 300; // ms por casa no nível de velocidade 0 (o servidor manda o valor real)
  const HALF = 13; // meia largura da caixa de colisão do jogador (px) — igual ao servidor
  const TAP_GRACE_MS = 160; // janela para um toque rápido virar um pequeno deslocamento
  const MOVE_SEND_MS = 50; // intervalo mínimo entre relatos de posição
  const BUMP_SEND_MS = 110; // intervalo entre pedidos de empurrão da bomba congelada (o servidor cobra 0,75 s)
  const JOY_DEAD = 0.16; // zona morta do joystick (fração do raio útil) — pequena para responder logo
  const CORNER_SLIDE_MAX = 20; // folga perpendicular máx. do contorno de quina no teclado (px)
  const CORNER_SLIDE_MAX_TOUCH = 6; // no joystick do celular o contorno é bem mais curto (px)
  const DIR_VEC = { 1: [0, -1], 2: [0, 1], 3: [-1, 0], 4: [1, 0] };
  const ROOMS_REFRESH_MS = 30000; // recarga automática da lista de salas
  const VIS_LABEL = { public: 'PÚBLICA', code: 'CÓDIGO', private: 'PRIVADA' };
  const VIS_ICON = { public: 'globe', code: 'link', private: 'lock' };
  // v1.4.2.5: ordem visual dos cards do lobby no grid 2×2, espelhando os cantos
  // do mapa (SPAWNS no servidor): 0 = sup. esquerdo (1,1), 1 = inf. direito
  // (13,11), 2 = sup. direito (13,1), 3 = inf. esquerdo (1,11). Sem isso a
  // vaga 2 aparecia em cima e a vaga 3 embaixo trocadas em relação ao spawn.
  const LOBBY_SLOT_ORDER = [0, 2, 3, 1];
  // v1.4.2.6: ícone de coroa do anfitrião (SVG inline; substitui o texto
  // "Anfitrião" e o símbolo de coroa nos cards do lobby e no HUD da partida).
  const CROWN_SVG =
    '<svg class="crown-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<path d="M3 8.5l4.6 3.4L12 5l4.4 6.9L21 8.5l-1.9 10.2H4.9L3 8.5z" fill="currentColor"/>' +
    '<circle cx="3" cy="7" r="1.7" fill="currentColor"/><circle cx="12" cy="3.6" r="1.9" fill="currentColor"/>' +
    '<circle cx="21" cy="7" r="1.7" fill="currentColor"/>' +
    '<rect x="5" y="19.4" width="14" height="2.2" rx="1.1" fill="currentColor"/></svg>';
  // Tabelas de personagens e bots (CHARS, CHAR_ORDER, BOT_CHAR_IDS,
  // BOT_LEVELS, CHAR_DIR_ARTS, CHAR_BOMB_FX e helpers charInfo/botArtUrl/...)
  // são derivadas de shared/characters.js pelo build (scripts/build-client.js)
  // e injetadas aqui — não há tabela duplicada à mão no cliente.
  /*__CHARACTER_TABLES__*/

  const DEFAULT_SETTINGS = {
    visibility: 'public', allowSpectators: true, allowJoin: true,
    mapId: DEFAULT_MAP_ID, timeLimitSec: DEFAULT_TIME_LIMIT_SEC,
    difficulty: 'normal',
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // v1.12: estado de "arena coberta" (modal aberto / overlay de fim de rodada)
  // em cache, atualizado por MutationObserver na classList dos modais e do
  // #overlay. Antes cada tick do loop e cada pintura do MapFx chamavam
  // querySelector('.modal:not(.hidden)') / getElementById('overlay').
  const uiCover = { modal: false, overlayHidden: true, ready: false };
  function uiCoverRefresh() {
    if (typeof document === 'undefined') return;
    uiCover.modal = !!(document.querySelector && document.querySelector('.modal:not(.hidden)'));
    const ov = document.getElementById('overlay');
    uiCover.overlayHidden = !ov || ov.classList.contains('hidden');
  }
  function initUiCoverWatch() {
    uiCoverRefresh();
    uiCover.ready = true;
    if (typeof MutationObserver === 'undefined' || !document.body) return;
    const mo = new MutationObserver(uiCoverRefresh);
    const modals = document.querySelectorAll('.modal');
    for (let i = 0; i < modals.length; i++) mo.observe(modals[i], { attributes: true, attributeFilter: ['class'] });
    const ov = document.getElementById('overlay');
    if (ov) mo.observe(ov, { attributes: true, attributeFilter: ['class'] });
  }

