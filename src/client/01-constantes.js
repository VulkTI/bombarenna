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
  const LANCADOR_RANGE = 3; // v1.9.1: alcance máximo (raio circular, distância euclidiana) do arremesso do Lançador (igual ao servidor)
  const LANCADOR_COOLDOWN_MS = 7000; // recarga exibida no botão (o servidor é a autoridade)
  const LANCADOR_MOUSE_IDLE_MS = 300; // mouse parado por 0,3 s libera a mira por setas/WASD
  // v1.9: bomba personalizada do Lançador (granada verde com faixa amarela) e
  // VFX próprio da explosão (spritesheet de 8 quadros 128×128, ~480 ms).
  const LANC_BOMB_ART_URL = 'bombs/lancador-granada.svg';
  const LANC_BOMB_ART_CENTER = [64, 68]; // centro do corpo na arte (viewBox 128×128)
  const LANC_BOMB_ART_RADIUS = 42; // raio do corpo na arte (o resto é pavio/margem)
  const LANC_BOMB_FUSE_TIP = [96, 16]; // ponta do pavio na arte (faísca acesa em código)
  const LANC_BLAST_SHEET_URL = 'assets/fx/lancador-blast-sheet.svg';
  const LANC_BLAST_FRAMES = 8; // 8 quadros de 128×128 na horizontal (1024×128)
  const LANC_BLAST_FRAME_SIZE = 128;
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
  const VIS_ICON = { public: '🌐', code: '🔗', private: '🔒' };
  // v1.4.2.5: ordem visual dos cards do lobby no grid 2×2, espelhando os cantos
  // do mapa (SPAWNS no servidor): 0 = sup. esquerdo (1,1), 1 = inf. direito
  // (13,11), 2 = sup. direito (13,1), 3 = inf. esquerdo (1,11). Sem isso a
  // vaga 2 aparecia em cima e a vaga 3 embaixo trocadas em relação ao spawn.
  const LOBBY_SLOT_ORDER = [0, 2, 3, 1];
  // v1.4.2.6: ícone de coroa do anfitrião (SVG inline; substitui o texto
  // "Anfitrião" e o emoji 👑 nos cards do lobby e no HUD da partida).
  const CROWN_SVG =
    '<svg class="crown-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<path d="M3 8.5l4.6 3.4L12 5l4.4 6.9L21 8.5l-1.9 10.2H4.9L3 8.5z" fill="currentColor"/>' +
    '<circle cx="3" cy="7" r="1.7" fill="currentColor"/><circle cx="12" cy="3.6" r="1.9" fill="currentColor"/>' +
    '<circle cx="21" cy="7" r="1.7" fill="currentColor"/>' +
    '<rect x="5" y="19.4" width="14" height="2.2" rx="1.1" fill="currentColor"/></svg>';
  // Dificuldades dos bots: rótulo e artes personalizadas de cada nível
  // (public/bots). v1.5.2: além do robô (bot-*.svg), cada dificuldade tem arte
  // própria de Boneco de Neve e Maga e um ícone compacto para cards/HUD
  // (public/bots/icons/*.svg). v1.5.2.4: a arte do canvas (arts) usa sprites
  // de arena SEM o fundo circular do card (public/bots/arena/*.svg); os cards
  // do lobby e o HUD continuam com os ícones (icons).
  const BOT_CHAR_IDS = ['robo', 'neve', 'maga', 'lancador'];
  const BOT_LEVELS = {
    easy: {
      label: 'Fácil',
      arts: {
        robo: 'bots/arena/robo-facil.svg',
        neve: 'bots/arena/neve-facil.svg',
        maga: 'bots/arena/maga-facil.svg',
        lancador: 'bots/arena/lancador-facil.svg',
      },
      icons: {
        robo: 'bots/bot-facil.svg', neve: 'bots/icons/neve-facil.svg',
        maga: 'bots/icons/maga-facil.svg', lancador: 'bots/icons/lancador-facil.svg',
      },
    },
    medium: {
      label: 'Médio',
      arts: {
        robo: 'bots/arena/robo-medio.svg',
        neve: 'bots/arena/neve-medio.svg',
        maga: 'bots/arena/maga-medio.svg',
        lancador: 'bots/arena/lancador-medio.svg',
      },
      icons: {
        robo: 'bots/bot-medio.svg', neve: 'bots/icons/neve-medio.svg',
        maga: 'bots/icons/maga-medio.svg', lancador: 'bots/icons/lancador-medio.svg',
      },
    },
    hard: {
      label: 'Difícil',
      arts: {
        robo: 'bots/arena/robo-dificil.svg',
        neve: 'bots/arena/neve-dificil.svg',
        maga: 'bots/arena/maga-dificil.svg',
        lancador: 'bots/arena/lancador-dificil.svg',
      },
      icons: {
        robo: 'bots/bot-dificil.svg', neve: 'bots/icons/neve-dificil.svg',
        maga: 'bots/icons/maga-dificil.svg', lancador: 'bots/icons/lancador-dificil.svg',
      },
    },
  };
  const botLevelInfo = (lv) => BOT_LEVELS[lv] || BOT_LEVELS.medium;
  const botCharKey = (ch) => (ch === 'neve' || ch === 'maga' || ch === 'lancador' ? ch : 'robo');
  const botArtUrl = (lv, ch = 'robo') => botLevelInfo(lv).arts[botCharKey(ch)];
  const botIconUrl = (lv, ch = 'robo') => botLevelInfo(lv).icons[botCharKey(ch)];

  // Personagens jogáveis (v1.4.0): cada um tem habilidade ativa própria e
  // visual próprio de bomba/explosão. O bot continua usando a arte de bot.
  const CHARS = {
    robo: {
      id: 'robo', name: 'Robô', icon: '🤖', art: 'chars/robo.svg',
      ability: 'shield', abilityName: 'Campo de Força', abilityIcon: '🛡',
      abilityShort: 'Absorve 1 explosão (ou dura 2,5 s).',
      abilityDesc: 'Ativa um campo de força que absorve 1 explosão e se estilhaça (ou expira em 2,5 s); não absorve NUKE (exceto com Supercharged, mantendo o efeito). Recarga: 5 s.',
      cooldownMs: 5000, activeMs: 2500,
    },
    neve: {
      id: 'neve', name: 'Boneco de Neve', icon: '⛄', art: 'chars/neve.svg',
      ability: 'freeze', abilityName: 'Toque Congelante', abilityIcon: '❄',
      abilityShort: 'Congela uma bomba por 3 s; andando contra ela, empurra.',
      abilityDesc: 'Congela uma bomba próxima por 3 s (ela explode ao fim do prazo). Andando contra a bomba congelada, ela é empurrada 1 casa a cada 0,75 s (ficar parado ou só olhar não empurra); se a bomba estiver travada numa quina, o empurrão desliza para o lado livre conforme você encosta. A recarga de 5 s só começa quando ela explode.',
      cooldownMs: 5000, activeMs: 3000, pushMs: 750,
    },
    maga: {
      id: 'maga', name: 'Maga', icon: '🧙', art: 'chars/maga.svg',
      ability: 'blink', abilityName: 'Salto Arcano', abilityIcon: '✨',
      abilityShort: 'Teleporta até 3 casas pelo cenário.',
      abilityDesc: 'Teleporta até 3 casas na direção do olhar, atravessando paredes, tijolos e bombas. Recarga: 8 s.',
      cooldownMs: 8000, range: 3,
    },
    lancador: {
      id: 'lancador', name: 'Lançador', icon: '🎯', art: 'chars/lancador.svg',
      canvasArt: 'bots/arena/lancador-medio.svg',
      ability: 'throw', abilityName: 'Arremesso', abilityIcon: '🎯',
      abilityShort: 'Pega uma bomba próxima e arremessa até 3 casas em raio circular.',
      abilityDesc: 'Pega uma bomba comum (sua ou de qualquer dono) na sua casa ou numa vizinha e entra em mira: você fica parado e o pavio continua correndo. Mire com o mouse (ou setas/WASD após 0,3 s sem mexer o mouse; raio circular de até 3 casas) e confirme com Espaço; E cancela e solta a bomba na sua casa sem reiniciar o pavio e sem recarga. No celular, o botão vira joystick de mira (arraste direção/distância 1–3 casas; solte para lançar, toque sem arrastar cancela). A bomba voa em arco com velocidade fixa até a casa alvo (quanto mais longe, maior o tempo de voo) e mantém o dono original (crédito, alcance e visual). O pavio mínimo ao lançar é 1 s. Recarga: 7 s; depois de lançar, o CD de plantar fica apagado em 100% durante todo o voo da bomba e, quando ela cai no chão, começa a andar do 100% ao 0% no tempo normal (~2,2 s) — não dá para plantar nenhuma bomba até o CD zerar.',
      cooldownMs: LANCADOR_COOLDOWN_MS, range: LANCADOR_RANGE,
    },
  };
  const CHAR_ORDER = ['robo', 'neve', 'maga', 'lancador'];
  const charInfo = (id) => CHARS[id] || CHARS.robo;
  const charArtUrl = (id) => charInfo(id).art;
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

