/* global WebSocket, AudioContext */
(() => {
  'use strict';

  // =========================================================================
  // Índice do cliente (ordem do arquivo; prepara a divisão em módulos do rework)
  // 01 Constantes · 02 Estado global · 03 Armazenamento local · 04 Tema do mapa
  // 05 MapFx (FX do mapa) · 06 Som · 07 Helpers de interface · 08 Bots (seletor)
  // 09 Arraste de cards · 10 Personagem/troca de vaga · 11 Aviso de saída
  // 12 Teclado virtual x modal de nome · 13 Menu/lista de salas · 14 Rede
  // 15 Lobby · 16 Pedidos do anfitrião · 17 HUD · 18 Overlay · 19 Entrada
  // 20 Movimento local · 21 Efeitos visuais · 22 Canvas e desenho
  // 23 Loop de animação · 24 Botões de bomba/habilidade · 25 Teclado
  // 26 Tela cheia · 27 Inicialização
  // =========================================================================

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
    // =========================================================================
  // Tabelas de personagens — GERADAS de shared/characters.js por
  // scripts/build-client.js (fonte única de dados para servidor, cliente e
  // testes). Não edite public/game.js à mão: altere o manifesto e rode
  // `node scripts/build-client.js`.
  // =========================================================================
  const CHAR_ORDER = ['robo', 'neve', 'maga', 'lancador', 'revenante'];
  const BOT_CHAR_IDS = ['robo', 'neve', 'maga', 'lancador', 'revenante'];
  // Personagens jogáveis: identidade, textos, arte, habilidade (id único e
  // `abilityKind` = mecânica compartilhável: shield/freeze/blink/throw) e os
  // params do manifesto (cooldownMs, range, activeMs, pushMs, ...).
  const CHARS = {
    robo: {
      id: 'robo', name: 'Robô', icon: 'robo', art: 'chars/robo.svg', backgrounds: { selecao: 'chars/bg/robo-selecao.svg', lobby: 'chars/bg/robo-lobby.svg', jogador: 'chars/bg/robo-jogador.svg' }, ability: 'shield', abilityKind: 'shield', abilityName: 'Campo de Força', abilityIcon: 'shield',
      abilityShort: 'Absorve 1 explosão (ou dura 2,5 s).',
      abilityDesc: 'Ativa um campo de força que absorve 1 explosão e se estilhaça (ou expira em 2,5 s); não absorve NUKE (exceto com Supercharged, mantendo o efeito). Recarga: 5 s.',
      cooldownMs: 5000, activeMs: 2500, shieldMs: 2500,
    },
    neve: {
      id: 'neve', name: 'Boneco de Neve', icon: 'neve', art: 'chars/neve.svg', backgrounds: { selecao: 'chars/bg/neve-selecao.svg', lobby: 'chars/bg/neve-lobby.svg', jogador: 'chars/bg/neve-jogador.svg' }, ability: 'freeze', abilityKind: 'freeze', abilityName: 'Toque Congelante', abilityIcon: 'snow',
      abilityShort: 'Congela uma bomba por 3 s; andando contra ela, empurra.',
      abilityDesc: 'Congela uma bomba próxima por 3 s (ela explode ao fim do prazo). Andando contra a bomba congelada, ela é empurrada 1 casa a cada 0,75 s (ficar parado ou só olhar não empurra); se a bomba estiver travada numa quina, o empurrão desliza para o lado livre conforme você encosta. A recarga de 5 s só começa quando ela explode.',
      cooldownMs: 5000, activeMs: 3000, freezeMs: 3000, pushMs: 750,
    },
    maga: {
      id: 'maga', name: 'Maga', icon: 'maga', art: 'chars/maga.svg', backgrounds: { selecao: 'chars/bg/maga-selecao.svg', lobby: 'chars/bg/maga-lobby.svg', jogador: 'chars/bg/maga-jogador.svg' }, ability: 'blink', abilityKind: 'blink', abilityName: 'Salto Arcano', abilityIcon: 'sparkle',
      abilityShort: 'Teleporta até 3 casas pelo cenário.',
      abilityDesc: 'Teleporta até 3 casas na direção do olhar, atravessando paredes, tijolos e bombas. Recarga: 8 s.',
      cooldownMs: 8000, range: 3,
    },
    lancador: {
      id: 'lancador', name: 'Lançador', icon: 'lancador', art: 'chars/lancador.svg', backgrounds: { selecao: 'chars/bg/lancador-selecao.svg', lobby: 'chars/bg/lancador-lobby.svg', jogador: 'chars/bg/lancador-jogador.svg' }, ability: 'throw', abilityKind: 'throw', abilityName: 'Arremesso', abilityIcon: 'target',
      abilityShort: 'Pega uma bomba próxima e arremessa até 3 casas em raio circular.',
      abilityDesc: 'Pega uma bomba comum (sua ou de qualquer dono) na sua casa ou numa vizinha e entra em mira: você fica parado e o pavio continua correndo. Mire com o mouse (ou setas/WASD após 0,3 s sem mexer o mouse; raio circular de até 3 casas) e confirme com Espaço; E cancela e solta a bomba na sua casa sem reiniciar o pavio e sem recarga. No celular, o botão vira joystick de mira (arraste direção/distância 1–3 casas; solte para lançar, toque sem arrastar cancela). A bomba voa em arco com velocidade fixa até a casa alvo (quanto mais longe, maior o tempo de voo) e mantém o dono original (crédito, alcance e visual). O pavio mínimo ao lançar é 1 s. Recarga: 7 s; depois de lançar, o CD de plantar fica apagado em 100% durante todo o voo da bomba e, quando ela cai no chão, começa a andar do 100% ao 0% no tempo normal (~2,2 s) — não dá para plantar nenhuma bomba até o CD zerar.',
      cooldownMs: 7000, range: 3, minFuseMs: 1000, flightSpeed: 0.25,
    },
    revenante: {
      id: 'revenante', name: 'Revenante', icon: 'revenante', art: 'chars/revenante.svg', backgrounds: { selecao: 'chars/bg/revenante-selecao.svg', lobby: 'chars/bg/revenante-lobby.svg', jogador: 'chars/bg/revenante-jogador.svg' }, ability: 'railshot', abilityKind: 'railshot', abilityName: 'Tiro Desintegrador', abilityIcon: 'burst',
      abilityShort: 'Dispara um projétil ciano que desintegra tijolos e bombas, atordoa e neutraliza personagens por 1 s.',
      abilityDesc: 'Dispara um projétil de plasma ciano na direção apontada: desintegra o primeiro alvo que atingir (tijolo, bomba comum ou bomba congelada); personagem atingido fica atordoado por 1 s, com a animação de desintegração, perde o Supercharged e o Campo de Força ativo, tem a habilidade especial e a bomba (em recarga) bloqueadas e solta a bomba se estiver mirando com o Lançador; a NUKE não tem caixa de colisão (personagens passam por cima e o projétil a atravessa sem impacto); bombas extras são imunes (só recebem impacto), assim como paredes e bordas. Alcance: 5 casas; cada +alcance soma +1 casa. Cada +velocidade deixa o projétil 20% mais rápido. Recarga: 9 s.',
      cooldownMs: 9000, range: 5, speed: 0.25844,
    },
  };
  // Sprites direcionais próprios de TODOS os personagens (código do jogo:
  // 1=cima, 2=baixo, 3=esquerda, 4=direita), gerados do manifesto.
  const CHAR_DIR_ARTS = {
    robo: { 1: 'chars/robo-cima.svg', 2: 'chars/robo-baixo.svg', 3: 'chars/robo-esquerda.svg', 4: 'chars/robo-direita.svg' },
    neve: { 1: 'chars/neve-cima.svg', 2: 'chars/neve-baixo.svg', 3: 'chars/neve-esquerda.svg', 4: 'chars/neve-direita.svg' },
    maga: { 1: 'chars/maga-cima.svg', 2: 'chars/maga-baixo.svg', 3: 'chars/maga-esquerda.svg', 4: 'chars/maga-direita.svg' },
    lancador: { 1: 'chars/lancador-cima.svg', 2: 'chars/lancador-baixo.svg', 3: 'chars/lancador-esquerda.svg', 4: 'chars/lancador-direita.svg' },
    revenante: { 1: 'chars/revenante-cima.svg', 2: 'chars/revenante-baixo.svg', 3: 'chars/revenante-esquerda.svg', 4: 'chars/revenante-direita.svg' },
  };
  // Bomba e explosão próprias de TODOS os personagens: arte, spritesheet
  // e geometria declaradas no manifesto.
  const CHAR_BOMB_FX = {
    robo: { art: 'bombs/robo-bomba.svg', blastSheet: 'assets/fx/robo-blast-sheet.svg', frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16] },
    neve: { art: 'bombs/neve-bomba.svg', blastSheet: 'assets/fx/neve-blast-sheet.svg', frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16] },
    maga: { art: 'bombs/maga-bomba.svg', blastSheet: 'assets/fx/maga-blast-sheet.svg', frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16] },
    lancador: { art: 'bombs/lancador-bomba.svg', blastSheet: 'assets/fx/lancador-blast-sheet.svg', frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16] },
    revenante: { art: 'bombs/revenante-bomba.svg', blastSheet: 'assets/fx/revenante-blast-sheet.svg', frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16] },
  };
  // Dificuldades dos bots: rótulo + artes de arena (canvas) e ícones
  // (lobby/HUD) por personagem × nível, tudo do manifesto.
  const BOT_LEVELS = {
    easy: {
      label: 'Fácil',
      arts: {
        robo: 'bots/arena/robo-facil.svg',
        neve: 'bots/arena/neve-facil.svg',
        maga: 'bots/arena/maga-facil.svg',
        lancador: 'bots/arena/lancador-facil.svg',
        revenante: 'bots/arena/revenante-facil.svg',
      },
      icons: {
        robo: 'bots/icons/robo-facil.svg', neve: 'bots/icons/neve-facil.svg',
        maga: 'bots/icons/maga-facil.svg', lancador: 'bots/icons/lancador-facil.svg',
        revenante: 'bots/icons/revenante-facil.svg',
      },
    },
    medium: {
      label: 'Médio',
      arts: {
        robo: 'bots/arena/robo-medio.svg',
        neve: 'bots/arena/neve-medio.svg',
        maga: 'bots/arena/maga-medio.svg',
        lancador: 'bots/arena/lancador-medio.svg',
        revenante: 'bots/arena/revenante-medio.svg',
      },
      icons: {
        robo: 'bots/icons/robo-medio.svg', neve: 'bots/icons/neve-medio.svg',
        maga: 'bots/icons/maga-medio.svg', lancador: 'bots/icons/lancador-medio.svg',
        revenante: 'bots/icons/revenante-medio.svg',
      },
    },
    hard: {
      label: 'Difícil',
      arts: {
        robo: 'bots/arena/robo-dificil.svg',
        neve: 'bots/arena/neve-dificil.svg',
        maga: 'bots/arena/maga-dificil.svg',
        lancador: 'bots/arena/lancador-dificil.svg',
        revenante: 'bots/arena/revenante-dificil.svg',
      },
      icons: {
        robo: 'bots/icons/robo-dificil.svg', neve: 'bots/icons/neve-dificil.svg',
        maga: 'bots/icons/maga-dificil.svg', lancador: 'bots/icons/lancador-dificil.svg',
        revenante: 'bots/icons/revenante-dificil.svg',
      },
    },
  };
  const botLevelInfo = (lv) => BOT_LEVELS[lv] || BOT_LEVELS.medium;
  const botCharKey = (ch) => (Object.prototype.hasOwnProperty.call(CHARS, ch) ? ch : CHAR_ORDER[0]);
  const botArtUrl = (lv, ch = 'robo') => botLevelInfo(lv).arts[botCharKey(ch)];
  const botIconUrl = (lv, ch = 'robo') => botLevelInfo(lv).icons[botCharKey(ch)];
  const charInfo = (id) => CHARS[id] || CHARS[CHAR_ORDER[0]];
  const charArtUrl = (id) => charInfo(id).art;
  const charBgUrl = (id, slot) => { const b = charInfo(id).backgrounds; return (b && b[slot]) || ''; };
  const charBombFx = (ch) => CHAR_BOMB_FX[charInfo(ch).id] || null;
  const isThrowChar = (ch) => charInfo(ch).abilityKind === 'throw';
  const isFreezeChar = (ch) => charInfo(ch).abilityKind === 'freeze';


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

  // =========================================================================
  // Estado global do cliente
  // =========================================================================
  const S = {
    screen: 'menu',
    room: null, // { code, phase, hostId, target, players, settings, spectators, requests }
    you: null, // { id, host }
    session: null, // { code, pid, name, spectator? }
    spectator: false,
    snap: null,
    snapAt: 0,
    lastRound: -1,
    inviteCode: '', // código do convite (?sala=XXXX) quando o menu está no modo convite
    eventSig: '',
    clockSig: '',
    profile: { name: '', char: 'robo' },
    nameForced: false,
    swapReq: null, // pedido de troca de vaga recebido no lobby { id, fromId, fromName, fromSlot }
    swapSentId: null,
    // Simulação local do jogador controlado neste cliente (movimento contínuo em px).
    // seq é monotônico por sessão da página; o servidor devolve o último seq
    // processado em cada jogador do snapshot para reconciliação.
    local: {
      active: false,
      id: null,
      round: -1,
      x: 0, y: 0, // centro do jogador em px
      stepMs: STEP_BASE,
      dir: 0,
      seq: 0,
      lastSendAt: 0,
      sentValid: false,
      sentX: 0, sentY: 0,
      history: [], // [{ seq, x, y }] para conferir a posição aceita pelo servidor
      moving: false,
      walk: 0,
      tapX: 0,
      tapY: 0,
      tapUntil: 0,
      lastMoveKind: 0, // 1 reto, 2 deslizando/contornando colisão
      lastVecX: 0, // direção unitária do último quadro (para detectar curvas do joystick)
      lastVecY: 0,
      char: '', // personagem local (só o Boneco de Neve empurra bomba congelada)
      lastBumpAt: 0, // último pedido de empurrão enviado ao servidor
      tp: 0, // epoch de teleporte (Salto Arcano): quando muda, adota a posição do servidor
      // Bombas previstas localmente (render, som e cooldown imediatos; o servidor
      // confirma ou recusa): [{ req, x, y, range, placedAt, explodeAt, state }]
      bombs: [],
      bombReq: 0,
    },
    remote: new Map(), // id → { x, y, walk, moving } suavização dos demais jogadores
    keys: [],
    touchPointers: new Map(),
    joy: { pointerId: null },
    soundOn: true,
    overlaySig: '',
    overlayKind: '',
    overlayDeadline: 0,
    lastCountSec: -1,
    lobbySig: '',
    hudSig: '',
    reqSig: '',
    roomsData: null,
    roomsTab: 'rooms',
    roomsTabPicked: false,
    roomsAt: 0,
    roomsLoading: false,
    roomsFetchId: 0,
    roomsTimer: null,
    roomsTick: null,
    roomCfg: { open: false, mode: 'edit', ...DEFAULT_SETTINGS },
    pendingCreate: null,
    particles: [],
    rings: [],
    floaters: [],
    boltFx: [], // v1.8: impactos do Raio da Arena Voltaica em animação (chegada 3 quadros + explosão)
    blinkGhosts: [], // vultos da Maga que ficam para trás no Salto Arcano
    // Revenante — Tiro Desintegrador: projéteis visíveis (âncora fixa por id),
    // clarões de disparo, impactos, alvos em desintegração e instante local
    // até quando a arma de cada jogador está em modo "atirando".
    revProjs: [],
    revMuzzles: [],
    revImpacts: [],
    revDisints: [],
    revFire: new Map(),
    shake: 0,
    themeMapId: '',
    // Mapas bloqueados: na v1.8.0 nenhum mapa fica bloqueado (Campos Gramados
    // foi liberado para todos). O /healthz ainda informa `lockedMapIds`; o
    // cliente continua respeitando a lista caso algum mapa volte a ser bloqueado.
    lockedMaps: {},
    // Personagens bloqueados ("Em breve") informados pelo /healthz.
    lockedChars: {},
    // Servidor rodando no Render (envs da plataforma -> `renderHost` no /healthz).
    // HOTFIX: mapas e personagens não ficam mais bloqueados no servidor
    // (Render) — `renderHost` permanece false e os modais abrem liberados.
    renderHost: false,
  };
  function isMapLocked(id) {
    return !!(S.lockedMaps && S.lockedMaps[id]);
  }
  function allowedMapId(id) {
    const clean = cleanMapId(id);
    return isMapLocked(clean) ? DEFAULT_MAP_ID : clean;
  }
  function isCharLocked(id) {
    return !!(S.lockedChars && S.lockedChars[id]);
  }
  // Mapa da sala: '' = nenhum mapa escolhido (sala recém-criada); ausente ou
  // inválido continua caindo no mapa padrão (allowedMapId).
  function cleanRoomMapId(raw) {
    if (raw === '' || raw === null) return '';
    return allowedMapId(raw);
  }

  // =========================================================================
  // Armazenamento local (tolerante a bloqueios do navegador)
  // =========================================================================
  function storeGet(k) {
    try {
      return window.localStorage.getItem(k);
    } catch (_) {
      return null;
    }
  }
  function storeSet(k, v) {
    try {
      window.localStorage.setItem(k, v);
    } catch (_) {
      /* ignora */
    }
  }
  function storeDel(k) {
    try {
      window.localStorage.removeItem(k);
    } catch (_) {
      /* ignora */
    }
  }
  function storeSessionGet(k) {
    try {
      return window.sessionStorage.getItem(k);
    } catch (_) {
      return null;
    }
  }
  function storeSessionSet(k, v) {
    try {
      window.sessionStorage.setItem(k, v);
    } catch (_) {
      /* ignora */
    }
  }
  function storeSessionDel(k) {
    try {
      window.sessionStorage.removeItem(k);
    } catch (_) {
      /* ignora */
    }
  }
  // v1.6.1: último mapa usado pelo jogador fica salvo apenas na sessão atual
  // do navegador (sessionStorage). Ctrl+F5 / fechar a aba zera a escolha e o
  // mapa volta ao padrão (nenhum mapa preferido lembrado).
  const LAST_MAP_KEY = 'bombarena_last_map';
  function lastUsedMap() {
    const stored = storeSessionGet(LAST_MAP_KEY);
    return stored ? allowedMapId(stored) : DEFAULT_MAP_ID;
  }
  function rememberMap(mapId) {
    if (mapId === '' || mapId === null) return '';
    const id = allowedMapId(mapId);
    storeSessionSet(LAST_MAP_KEY, id);
    // Remove a chave legada que versões anteriores gravavam em localStorage.
    storeDel(LAST_MAP_KEY);
    return id;
  }
  // Ctrl+F5 (recarregar) mantém o sessionStorage no navegador; por isso a
  // escolha é descartada explicitamente em toda recarga de página. A chave
  // legada de localStorage também é limpa para não sobrar mapa persistido.
  (function resetLastMapOnReload() {
    try {
      const nav = window.performance && window.performance.getEntriesByType
        ? window.performance.getEntriesByType('navigation')[0]
        : null;
      const type = nav ? nav.type : window.performance && window.performance.navigation ? window.performance.navigation.type : 0;
      if (type === 'reload' || type === 1) storeSessionDel(LAST_MAP_KEY);
    } catch (_) {
      /* ignora */
    }
    storeDel(LAST_MAP_KEY);
  })();

  // =========================================================================
  // Tema visual do mapa (paleta + artes de fundo). O tema do mapa SÓ vale
  // dentro da sala (lobby/partida), a partir de room.settings.mapId; no menu
  // fica a paleta base sem as artes do mapa — nada de fundo de mapa antes de
  // criar/entrar numa sala. As cores viram variáveis CSS no <html> e a paleta
  // da arena alimenta o canvas.
  // =========================================================================
  function themeFor(map) {
    return MAPS
      ? MAPS.mergeTheme(map)
      : { arena: map.arena || {}, lobby: map.lobby || {}, match: map.match || {}, event: map.event || null, events: map.events || [], fx: map.fx || { ambient: 'none' } };
  }
  // Paleta do menu principal = identidade clássica (v1.5.3): azul, roxo e
  // laranja no body + orbes animados. O tema/arte do mapa só é aplicado
  // dentro da sala (applyMapTheme). O menu nunca mostra a camada do mapa.
  const MENU_LOBBY_PALETTE = Object.freeze({
    bg: '#0a0d1a',
    bg2: '#2a3670',
    glowA: '#5c2a1c',
    glowB: '#4b2254',
  });
  const BASE_THEME = (() => {
    const t = themeFor(mapInfo(DEFAULT_MAP_ID));
    return { arena: t.arena, match: t.match, lobby: { ...t.lobby, ...MENU_LOBBY_PALETTE }, fx: t.fx };
  })();
  let arenaPalette = BASE_THEME.arena;
  let arenaFx = BASE_THEME.fx || { ambient: 'none' };

  function activeMapId() {
    const raw = S.room && S.room.settings && S.room.settings.mapId;
    // Sala sem mapa definido: '' (não cai no mapa padrão, para não mostrar
    // tema/arte de mapa antes de o anfitrião escolher um).
    return raw ? cleanMapId(raw) : '';
  }
  function writeThemeVars(theme, images, fxMapId) {
    const L = theme.lobby || {};
    const M = theme.match || {};
    const img = images || {};
    const vars = {
      '--th-bg': L.bg, '--th-bg2': L.bg2, '--th-surface': L.surface, '--th-surface-strong': L.surfaceStrong,
      '--th-surface2': L.surface2, '--th-border': L.border, '--th-border-strong': L.borderStrong,
      '--th-text': L.text, '--th-text-muted': L.textMuted, '--th-accent': L.accent, '--th-accent-strong': L.accentStrong,
      '--th-accent-text': L.accentText, '--th-accent-soft': L.accentSoft, '--th-secondary': L.secondary,
      '--th-secondary-soft': L.secondarySoft, '--th-success': L.success, '--th-danger': L.danger, '--th-info': L.info,
      '--th-glow-a': L.glowA, '--th-glow-b': L.glowB, '--th-scrim': L.scrim,
      '--m-hud-surface': M.hudSurface, '--m-hud-border': M.hudBorder, '--m-accent': M.accent,
      '--m-accent-text': M.accentText, '--m-text': M.text, '--m-muted': M.muted,
      '--lobby-bg-img': img.lobby ? `url("${img.lobby}")` : 'none',
      '--match-bg-wide': img.wide ? `url("${img.wide}")` : 'none',
      '--match-bg-portrait': img.portrait ? `url("${img.portrait}")` : 'none',
    };
    const root = document.documentElement;
    for (const k of Object.keys(vars)) {
      if (vars[k] != null && vars[k] !== '') root.style.setProperty(k, vars[k]);
    }
    // Sem arte de mapa (menu ou sala ainda sem mapa): o lobby mantém o
    // plano de fundo do menu inicial (classe lida pelo CSS).
    document.body.classList.toggle('no-map-theme', !(img && img.lobby));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && L.bg) meta.setAttribute('content', L.bg);
    arenaPalette = theme.arena || arenaPalette;
    arenaFx = theme.fx && typeof theme.fx === 'object' ? theme.fx : { ambient: 'none' };
    root.setAttribute('data-ambient', (arenaFx.ambient || 'none'));
    if (typeof FxSprites !== 'undefined' && FxSprites) FxSprites.configure(fxMapId || '', arenaFx.sprites);
    if (typeof MapFx !== 'undefined' && MapFx) MapFx.configure(arenaFx);
  }
  function applyBaseTheme(force) {
    writeThemeVars(BASE_THEME, null, '');
    const changed = S.themeMapId !== '' || !!force;
    S.themeMapId = '';
    if (changed) {
      arenaChrome = '';
      if (typeof setupCanvas === 'function') setupCanvas();
    }
  }
  function applyMapTheme(mapId, force) {
    const raw = mapId === undefined || mapId === null || mapId === '' ? activeMapId() : mapId;
    const id = raw ? cleanMapId(raw) : '';
    if (!id) {
      // Sem mapa definido na sala: paleta base, sem arte de fundo de mapa.
      applyBaseTheme(force);
      return;
    }
    const map = mapInfo(id);
    const theme = themeFor(map);
    writeThemeVars(theme, {
      lobby: mapAssetUrl(map, 'lobbyBg'),
      wide: mapAssetUrl(map, 'matchUltrawide'),
      portrait: mapAssetUrl(map, 'matchPortrait'),
    }, id);
    const changed = id !== S.themeMapId || !!force;
    S.themeMapId = id;
    if (changed) {
      arenaChrome = '';
      if (typeof setupCanvas === 'function') setupCanvas();
    }
  }

  // =========================================================================
  // Sprites de FX do mapa (fx.sprites no registro): carregados ao trocar o
  // tema; quem desenha cai no procedural se o sprite ainda não chegou.
  // `stamp()` muda a cada imagem carregada (invalida caches de desenho).
  // =========================================================================
  const FxSprites = (() => {
    const imgs = {};
    let token = 0;
    let version = 0;
    let loaded = 0;
    let currentKey = '';
    function configure(mapId, sprites) {
      const id = String(mapId || '');
      const rels = {};
      if (id && sprites && typeof sprites === 'object') {
        for (const k of Object.keys(sprites)) {
          if (typeof sprites[k] === 'string' && sprites[k]) rels[k] = sprites[k];
        }
      }
      const key = id + '|' + Object.keys(rels).sort().map((k) => k + '=' + rels[k]).join(',');
      if (key === currentKey) return;
      currentKey = key;
      const my = ++token;
      version++;
      loaded = 0;
      for (const k of Object.keys(imgs)) delete imgs[k];
      for (const k of Object.keys(rels)) {
        const url = MAPS && MAPS.fxAssetUrl ? MAPS.fxAssetUrl(id, rels[k]) : ('/assets/maps/' + id + '/' + rels[k]);
        const img = new Image();
        img.onload = () => {
          if (my !== token) return;
          imgs[k] = img;
          loaded++;
          version++;
        };
        img.onerror = () => {};
        img.src = url;
      }
    }
    function get(key) {
      return imgs[key] || null;
    }
    function stamp() {
      return token + ':' + version + ':' + loaded;
    }
    return { configure, get, stamp };
  })();

  // Envelope suave da Rajada de Vento (fonte: shared/rules.js): 0 no início e
  // no fim, rampa smoothstep de até 0,9 s, 1 no platô. Fallback sem RULES: 1.
  function gustEnv(elapsedMs, durationMs) {
    if (RULES && typeof RULES.gustEnvelope === 'function') return RULES.gustEnvelope(elapsedMs, durationMs);
    return durationMs > 0 ? 1 : 0;
  }
  // Envelope da aceleração do cenário (fonte: shared/rules.js): rampa de 2 s
  // antes da rajada, platô durante ela e retorno em 2 s depois do fim.
  function gustSceneEnv(tMs, startAtMs, endAtMs) {
    if (RULES && typeof RULES.gustSceneEnvelope === 'function') return RULES.gustSceneEnvelope(tMs, startAtMs, endAtMs);
    return 0;
  }
  function gustScenePeak() {
    return RULES && Number.isFinite(RULES.GUST_SCENE_PEAK) && RULES.GUST_SCENE_PEAK > 1 ? RULES.GUST_SCENE_PEAK : 2;
  }
  // Pico de giro do rotor do moinho na Rajada de Vento: o cenário acelera até
  // GUST_SCENE_PEAK (2×), mas o moinho precisa de um pico bem maior para o
  // giro ser percebido (5×: 0,8 → 4,0 rad/s ≈ 0,64 volta/s ≈ 1,57 s por volta).
  const GUST_ROTOR_PEAK = 5;

  // =========================================================================
  // Camada de FX do mapa (canvas #mapFx, atrás do conteúdo e acima do
  // .map-bg): anima só o que aparece no jogo e só o que é do mapa atual.
  //  - gema da Arena Voltaica (fx.gem): sempre ativa durante a partida;
  //    - ociosa: gema flutua/pulsa e 3 anéis (dourado, lilás/azul e um fio
  //      dourado externo) orbitam ao redor com runas e cometas;
  //    - carga (`strikes.pending` do evento `voltaic-gem`): gema mais
  //      brilhante e anéis girando mais rápido;
  //    - descarga (`fx.k === 'boltStrike'` → MapFx.strike): clarão branco,
  //      anéis no pico de velocidade e retorno suave ao estado ocioso.
  //  - cenário de Campos Gramados (fx.meadow): fundo no #mapFx, atrás do
  //    tabuleiro — sol, moinho, bandeirola e flores que balançam (sprites
  //    RGBA); os efeitos aéreos (riscos de vento, pétalas, pólen e borboletas
  //    voando para a esquerda, vento oeste) passam POR CIMA da arena: são
  //    desenhados no #arenaFront (canvas sobre o #arena, abaixo das faixas/
  //    overlay) e, no #mapFx, só fora do retângulo da arena — mesma passagem
  //    contínua do cenário pelas bordas do tabuleiro.
  // Pausa fora da tela de jogo e com modal aberto (limpa a gema; congela o
  // cenário), em prefers-reduced-motion (gema limpa; cenário parado) e congela
  // com aba oculta ou overlay de fim de rodada. O ambiente da Arena Voltaica
  // (faíscas/chuva) é desenhado no canvas da arena por drawAmbient().
  // =========================================================================
  // =========================================================================
  // FX do mapa — estado, orçamento de pixels, gemas secundárias, anéis orbitais e feixes (MapFx)
  // Fatiado por assunto: 05c cenário (moinho/prado), 05d borboleta, 05e sol/ar, 05f laço principal, 05g laboratório.
  // =========================================================================
  let cv = null;
  let c = null;
  let vw = 0, vh = 0, scale = 0;
  // v1.9: canvas da frente (#arenaFront, sobre o tabuleiro) para os efeitos
  // aéreos do cenário de Campos Gramados passarem por cima da arena.
  let frontCv = null;
  let frontC = null;
  let frontW = 0, frontH = 0, frontScale = 0;
  // Último rect do #arenaFront medido no ensure() (o mesmo quadro dos efeitos
  // aéreos), para frontRect() não pedir outro getBoundingClientRect.
  let frontRectVal = null;
  // Rect do #arena medido junto (v1.11): gemAnchor() rodava getBoundingClientRect
  // a cada pintura do MapFx; agora usa este cache remedido com o layout.
  let arenaRectCache = null;
  // Layout do cenário em cache: getBoundingClientRect/clientWidth forçam
  // layout síncrono depois das escritas de DOM do frame; só são remedidos
  // quando a tela muda (invalidate), no resize ou a cada ~12 quadros pintados.
  let frontDirty = true, layoutDirty = true, paintAge = 0;
  let docW = 0, docH = 0;
  // Orçamento de pixels dos canvas de FX (mapFx/arenaFront) e ritmo do
  // cenário: ~30 fps no tier cheio (EMA do intervalo entre ticks > 21 ms por
  // ~1,2 s cai para o tier leve, ~20 fps e menos pixels; volta após ~6 s
  // estáveis). v1.11 mantém a resolução/nitidez original (1,7 MPx): o ganho
  // vem de desenhar a decoração direto no #mapFx, sem canvas offscreen, e do
  // ritmo único de pintura (~30 fps, inclusive na janela quente da gema).
  const FX_PIXEL_BUDGET = 1.7e6;
  const FX_LOW_BUDGET = 0.9e6;
  const FX_FRONT_BUDGET = 1.0e6;
  const FX_FRONT_LOW_BUDGET = 0.6e6;
  const FX_MEADOW_PACE = 33;
  const FX_LOW_PACE = 50;
  // v1.10: no toque (body.touch) o MapFx já nasce no tier leve, com um
  // orçamento ainda menor para o #mapFx (0,6 MPx) e sem voltar ao tier cheio
  // depois de 6 s estáveis — economia de GPU/bateria no celular.
  const FX_TOUCH_BUDGET = 0.6e6;
  // Piso de ritmo da janela quente/descarga da gema principal no tier cheio:
  // no relógio de ticks de 60 Hz, 20 ms = uma pintura a cada 2 ticks (~30 fps,
  // igual à ociosidade — a gema é fundo animado); no tier leve vale
  // FX_LOW_PACE.
  const FX_GEM_HOT_PACE = 20;
  // Janela quente da gema principal (Arena Voltaica): últimos 800 ms antes
  // do impacto (`rem <= FX_GEM_HOT_MS`) mais a descarga; aí desenha todo quadro.
  const FX_GEM_HOT_MS = 800;
  let fxLoadTier = 0, frameEma = 16.7, slowAcc = 0, calmAcc = 0, fxPerfKey = '';
  function mobileFx() {
    return !!(typeof document !== 'undefined' && document.body && document.body.classList.contains('touch'));
  }
  let lastFxCall = 0, lastPaint = 0;
  // v1.11: destroços + gemas secundárias são desenhados direto no #mapFx
  // (mesma resolução e o mesmo ritmo da gema principal), sem canvas offscreen
  // nem recomposição — visual nítido e menos preenchimento por quadro.
  let fx = null;
  let charge = 0;
  let strikeAt = -1e9;
  let cleared = true;
  let reduceMotion = false;
  // Relógio visual próprio: as fases das órbitas são integradas por dt
  // (limitado), então a velocidade muda na carga/descarga sem saltos e uma
  // pausa (modal/aba oculta/overlay) não avança os anéis.
  let lastNow = 0;
  let orbitPhase = [0.7, 2.4, 4.1];
  // Rotor do moinho (fx.windmill, Campos Gramados): fase própria integrada
  // por dt, para girar sempre no mesmo ritmo e congelar em pausas sem saltos.
  let rotorPhase = 0.34;
  // Relógio do cenário de Campos Gramados (fx.meadow, em segundos): integrado
  // por dt como o rotor, para vento/pétalas/pólen/borboletas e o balanço das
  // flores congelarem juntos em pausas sem saltos.
  let sceneT = 0;
  // Relógio do cenário do Laboratório Abandonado (fx.lab, em segundos):
  // integrado por dt como o sceneT, para feixes/poeira/nevasca congelarem
  // juntos em pausas sem salto.
  let labT = 0;
  // Intensidade suavizada da Rajada de Vento (0..1, Campos Gramados): sobe
  // enquanto `event.gust.active` e muda a POSE do cenário (flores mais
  // inclinadas para a esquerda, riscos de vento mais curvados/brilhantes e
  // sol um pouco mais forte).
  let gustK = 0;
  // Aceleração do cenário na rajada (Campos Gramados): `gustFoot` guarda a
  // última rajada ativa (início/fim projetados no relógio local) para a
  // rampa de retorno continuar por 2 s depois que o snapshot a desativa;
  // `sceneRate` (1..GUST_SCENE_PEAK) multiplica o relógio do cenário;
  // `gustRotorRate` (1..GUST_ROTOR_PEAK) multiplica o rotor do moinho, que
  // tem pico próprio bem maior na rajada, sem tocar na simulação dos jogadores.
  let gustFoot = null;
  let gustFootRound = '';
  let gustSceneBoost = 0;
  let sceneRate = 1;
  let gustRotorRate = 1;
  // Gemas secundárias (fx.gems) e destroços flutuantes (fx.debris): 100%
  // visuais no cliente, sem relação com o evento do servidor nem com casas.
  let gems = [];
  let lastRoundKey = '';
  const GEM_DISCHARGE_MS = 900; // duração do estado de descarga (clarão + retorno)
  const GEM_FLASH_MS = 650;     // ondas/raios brancos do impacto
  // Anéis orbitais: rx em múltiplos de a.r, achatamento (ry/rx), inclinação,
  // velocidade angular (rad/ms), espessura, cores e runas (diamantes) orbitando.
  const RINGS = [
    { rx: 2.25, flat: 0.34, tilt: -0.30, speed: 0.00115, width: 0.070, base: [176, 114, 44], hot: [255, 201, 92], white: [255, 247, 218], violet: false, beads: 2, beadStart: 0.85, beadR: 0.185 },
    { rx: 1.86, flat: 0.42, tilt: 0.46, speed: -0.00142, width: 0.080, base: [52, 62, 150], hot: [128, 118, 250], white: [234, 230, 255], violet: true, beads: 1, beadStart: 2.2, beadR: 0.185 },
    { rx: 2.52, flat: 0.25, tilt: 0.11, speed: 0.00082, width: 0.046, base: [118, 92, 136], hot: [255, 220, 150], white: [255, 247, 220], violet: false, beads: 1, beadStart: 4.3, beadR: 0.125 },
  ];
  // Órbitas em lotes (v1.9.x): tabela de seno/cosseno pré-computada (sem
  // trig/alocação por segmento), 4 faixas de brilho por passe e buffers
  // reutilizados; 40 segmentos por anel no tier normal e 28 no tier leve.
  const ORBIT_SEGS = 40;
  const ORBIT_SEGS_LOW = 28;
  const ORBIT_BANDS = 4;
  function buildOrbitTable(n) {
    const cos = new Float32Array(n + 1);
    const sin = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const ang = (i / n) * Math.PI * 2;
      cos[i] = Math.cos(ang);
      sin[i] = Math.sin(ang);
    }
    return { cos, sin, segs: n };
  }
  const ORBIT_TABLE = buildOrbitTable(ORBIT_SEGS);
  const ORBIT_TABLE_LOW = buildOrbitTable(ORBIT_SEGS_LOW);
  const ORBIT_X = new Float32Array(ORBIT_SEGS + 1);
  const ORBIT_Y = new Float32Array(ORBIT_SEGS + 1);
  const ORBIT_B = new Float32Array(ORBIT_SEGS + 1);
  const RING_COS = RINGS.map((r) => Math.cos(r.tilt));
  const RING_SIN = RINGS.map((r) => Math.sin(r.tilt));
  const mq = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  if (mq) {
    reduceMotion = !!mq.matches;
    const onChange = (e) => { reduceMotion = !!e.matches; };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
  function configure(next) {
    fx = next && typeof next === 'object' ? next : null;
    charge = 0;
    strikeAt = -1e9;
    lastNow = 0;
    orbitPhase = [0.7, 2.4, 4.1];
    rotorPhase = fx && fx.windmill && Number.isFinite(fx.windmill.phase0) ? fx.windmill.phase0 : 0.34;
    sceneT = 0;
    labT = 0;
    gustK = 0;
    gustFoot = null;
    gustFootRound = '';
    gustSceneBoost = 0;
    sceneRate = 1;
    gustRotorRate = 1;
    sunKey = '';
    sunDrawnNo = -1;
    cleared = false;
    // O tier leve só zera quando o tipo de cenário muda (prado ou gema):
    // handleRoom() reaplica o tema a cada início/fim de rodada, e reiniciar
    // a medição ali impediria o tier de se firmar em aparelho lento.
    const perfKey = (fx && fx.meadow ? 1 : 0) + '|' + (fx && fx.gem ? 1 : 0) + '|' + (fx && fx.windmill ? 1 : 0) + '|' + (fx && fx.lab ? 1 : 0);
    if (perfKey !== fxPerfKey) {
      fxPerfKey = perfKey;
      // v1.10: no toque começa direto no tier leve (orçamento de 0,6 MPx e
      // ritmo de 42 ms); no desktop continua começando no tier cheio.
      fxLoadTier = mobileFx() ? 1 : 0;
      frameEma = 16.7;
      slowAcc = 0;
      calmAcc = 0;
    }
    lastFxCall = 0;
    lastPaint = 0;
    paintAge = 0;
    frontDirty = true;
    layoutDirty = true;
    // v1.11: o #arenaFront (camada aérea) é usado pelo cenário de Campos
    // Gramados e pelos feixes de luz do Laboratório Abandonado; nas outras
    // arenas fica oculto (sem textura composta por cima do tabuleiro). Ao
    // voltar ao prado/laboratório, show + layoutDirty remede e redimensiona
    // o canvas de novo.
    const frontEl = typeof document !== 'undefined' ? $('arenaFront') : null;
    if (frontEl) {
      const wantFront = !!(fx && (fx.meadow || fx.lab));
      const disp = wantFront ? '' : 'none';
      if (frontEl.style.display !== disp) frontEl.style.display = disp;
    }
    buildSecondary();
  }
  // --- Gemas secundárias + destroços flutuantes ---------------------------
  function rand01(seed) {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }
  function buildSecondary() {
    gems = [];
    lastRoundKey = '';
    const list = fx && Array.isArray(fx.gems) ? fx.gems : [];
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      if (!g || typeof g !== 'object') continue;
      gems.push({
        def: g, seed: i * 17 + 5, events: 0, mode: 'idle', charge: 0,
        t0: 0, chargeDur: 1400, disAt: -1e9, nextAt: 0,
        phases: [0.6 + i * 1.3, 2.1 + i * 0.7, 4.0 + i * 1.1],
        bob: (i * 2.399) % 6.283,
      });
    }
  }
  function resetSecondary() {
    for (let i = 0; i < gems.length; i++) {
      const g = gems[i];
      g.mode = 'idle'; g.charge = 0; g.disAt = -1e9; g.nextAt = 0;
    }
    lastRoundKey = '';
  }
  // Estado da gema principal por quadro (roda antes de qualquer trava): a
  // janela quente é a descarga (`sinceStrike < GEM_DISCHARGE_MS`) ou uma
  // marcação pendente com `rem <= FX_GEM_HOT_MS` — nunca a mera existência de
  // `strikes.pending` (no fim da rodada, impactos de 2 em 2 s, `pending` fica
  // contínuo). `rem` é limitado a 0 quando o snapshot já venceu.
  function gemPaceInfo(now, ev, snapAt, strikeMs) {
    const sinceStrike = now - strikeMs;
    const discharging = sinceStrike >= 0 && sinceStrike < GEM_DISCHARGE_MS;
    if (ev && ev.kind === 'voltaic-gem' && ev.strikes && Array.isArray(ev.strikes.pending) && ev.strikes.pending.length) {
      const p = ev.strikes.pending[0];
      const elapsed = Math.max(0, now - snapAt);
      const rem = Math.max(0, (p.in != null ? p.in : 0) - elapsed);
      return { pending: p, rem, sinceStrike, discharging, hot: discharging || rem <= FX_GEM_HOT_MS };
    }
    return { pending: null, rem: Infinity, sinceStrike, discharging, hot: discharging };
  }
  // Avanço da rodada (0..1): cada snapshot renova S.snapAt e traz quanto falta
  // no relógio do evento (ev.limitIn), então o tempo decorrido é limitMs − left.
  function roundProgress(now, ev) {
    if (!ev || !(ev.limitMs > 0)) return 0;
    const base = ev.limitIn != null ? ev.limitIn : ev.limitMs;
    const left = Math.max(0, base - Math.max(0, now - S.snapAt));
    return Math.max(0, Math.min(1, 1 - left / ev.limitMs));
  }
  // Intervalo entre eventos de uma gema: encolhe com o avanço da rodada
  // (até ~27% do base no fim), com jitter próprio de cada gema/evento.
  function gemInterval(g, prog, r) {
    const ev = Array.isArray(g.def.ev) ? g.def.ev : [4, 16, 5];
    const base = Math.max(2, Number(ev[1]) || 16) * 1000;
    const jit = Math.max(0, Number(ev[2]) || 0) * 1000;
    const cur = base * (1 - 0.73 * prog);
    return Math.max(1800, cur + (r * 2 - 1) * jit);
  }
  // Converte px da arte de partida (2048x864 na paisagem/desktop, 1080x1920
  // no retrato) para px de tela acompanhando o background-size: cover.
  function artToScreen(ax, ay, art, r) {
    const portrait = vh > vw;
    const AW = portrait ? 1080 : 2048;
    const AH = portrait ? 1920 : 864;
    const sc = Math.max(vw / AW, vh / AH);
    const ox = (vw - AW * sc) / 2;
    const oy = (vh - AH * sc) / 2;
    return { x: ox + ax * sc, y: oy + ay * sc, s: sc, r: Math.max(10, (r || 14) * sc) };
  }
  // Destroços flutuam de leve (sobe/desce) usando os sprites do atlas.
  function drawDebris(now) {
    if (!fx || !fx.debris) return;
    const atlas = FxSprites.get('debris');
    if (!atlas) return;
    const portrait = vh > vw;
    const list = portrait ? fx.debris.portrait : fx.debris.wide;
    if (!Array.isArray(list) || !list.length) return;
    const AW = portrait ? 1080 : 2048;
    const AH = portrait ? 1920 : 864;
    const sc = Math.max(vw / AW, vh / AH);
    const ox = (vw - AW * sc) / 2;
    const oy = (vh - AH * sc) / 2;
    c.save();
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      if (!d || d.length < 7) continue;
      const x = ox + d[1] * sc, y = oy + d[2] * sc;
      const w = d[3] * sc, h = d[4] * sc;
      if (x + w < -24 || x - w > vw + 24 || y + h < -24 || y - h > vh + 24) continue;
      const name = String(d[0]);
      const ph = i * 1.618 + ((name.charCodeAt(0) || 65) % 9) * 0.77 + ((name.charCodeAt(1) || 65) % 5) * 0.31;
      const per = 3.3 + (i % 5) * 0.46; // s
      const amp = Math.max(1.4, Math.min(6.5, h * 0.05 + 1.4)); // px de tela
      const bob = Math.sin(now * (Math.PI * 2 / (per * 1000)) + ph) * amp;
      c.drawImage(atlas, d[5], d[6], d[3], d[4], x - w / 2, y - h / 2 + bob, w, h);
    }
    c.restore();
  }
  // Raio roxo visual (como os arcos estáticos da arte): halo + violeta +
  // núcleo claro, com ziguezague re-sorteado a cada ~60 ms; sai da gema
  // para fora (direção `aim` ± `spread`) e some — não mira casas do mapa.
  function drawVisualBolt(g, a, now) {
    const age = now - g.disAt;
    if (age < 0 || age > 700) return;
    const fadeIn = Math.min(1, age / 70);
    const fadeOut = Math.max(0, 1 - Math.max(0, age - 380) / 320);
    const alpha = fadeIn * fadeOut;
    if (alpha <= 0.01) return;
    const def = g.def;
    const tick = Math.floor(now / 60);
    const rnd = (k) => {
      const x = Math.sin(g.seed * 7.13 + g.events * 3.17 + tick * 2.71 + k * 12.9898) * 43758.5453;
      return x - Math.floor(x);
    };
    const aim = (Number.isFinite(def.aim) ? def.aim : -90) * Math.PI / 180;
    const spread = (Number.isFinite(def.spread) ? def.spread : 80) * Math.PI / 180;
    const ang = aim + (rnd(0) * 2 - 1) * spread * 0.5;
    const len = a.r * (4.4 + 2.6 * rnd(1));
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const nx = -dy, ny = dx;
    const segs = 9;
    const pts = [[a.x + dx * a.r * 0.35, a.y + dy * a.r * 0.35]];
    for (let s = 1; s <= segs; s++) {
      const f = s / segs;
      const amp = a.r * (0.20 + 0.80 * f) * 0.85;
      const j = (rnd(2 + s) * 2 - 1) * amp;
      pts.push([a.x + dx * len * f + nx * j, a.y + dy * len * f + ny * j]);
    }
    const glowRgb = hexToRgb(def.glow || '#a77bff');
    const k = Math.max(0.7, a.r / 15);
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const passes = [
      { w: 8.0 * k, col: glowRgb, a: 0.26 * alpha },
      { w: 3.4 * k, col: mixRgb(glowRgb, [216, 166, 255], 0.45), a: 0.62 * alpha },
      { w: 1.35 * k, col: [247, 236, 255], a: 0.92 * alpha },
    ];
    for (let p = 0; p < passes.length; p++) {
      const ps = passes[p];
      c.strokeStyle = rgba(ps.col, ps.a);
      c.lineWidth = ps.w;
      c.beginPath();
      c.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
      c.stroke();
    }
    // 2 ramificações curtas
    for (let b = 0; b < 2; b++) {
      const si = 3 + b * 2;
      const st = pts[Math.min(pts.length - 1, si)];
      const bang = ang + (b === 0 ? 1 : -1) * (0.45 + 0.5 * rnd(20 + b));
      const blen = len * (0.22 + 0.14 * rnd(30 + b));
      c.strokeStyle = rgba(mixRgb(glowRgb, [230, 190, 255], 0.45), 0.55 * alpha);
      c.lineWidth = 1.6 * k;
      c.beginPath();
      c.moveTo(st[0], st[1]);
      c.lineTo(st[0] + Math.cos(bang) * blen * 0.55 + (rnd(40 + b) - 0.5) * a.r * 0.5,
               st[1] + Math.sin(bang) * blen * 0.55 + (rnd(50 + b) - 0.5) * a.r * 0.5);
      c.lineTo(st[0] + Math.cos(bang) * blen, st[1] + Math.sin(bang) * blen);
      c.stroke();
    }
    c.restore();
  }
  // Atualiza (por dt integrado) e desenha as gemas secundárias visíveis.
  function drawSecondaryGems(now, dt, ev, playing) {
    if (!gems.length) return;
    const prog = playing ? roundProgress(now, ev) : 0;
    for (let gi = 0; gi < gems.length; gi++) {
      const g = gems[gi];
      const def = g.def;
      if (def.art === 'portrait' && vh <= vw) continue;
      if (def.art === 'wide' && vh > vw) continue;
      const base = artToScreen(def.x, def.y, def.art, def.r);
      // Gema totalmente fora da viewport: não avança o estado nem desenha
      // (a margem cobre anéis, halo, clarão e o raio visual).
      const cull = base.r * 8;
      if (base.x + cull < 0 || base.x - cull > vw || base.y + cull < 0 || base.y - cull > vh) continue;
      const a = { x: base.x, y: base.y, r: base.r, s: base.s };
      // Máquina de estados: idle → charge (~1,2–1,9 s) → discharge (900 ms) → idle
      let st = g.mode;
      if (st === 'idle') {
        g.charge += (0 - g.charge) * (1 - Math.exp(-dt / 160));
        if (playing && now >= g.nextAt) {
          g.mode = 'charge'; g.t0 = now; g.charge = 0;
          g.chargeDur = 1150 + 750 * rand01(g.seed * 3.1 + g.events * 1.7);
        }
      } else if (st === 'charge') {
        if (!playing) {
          g.mode = 'idle'; g.charge = 0; g.nextAt = now + 2500;
        } else {
          const u = Math.min(1, (now - g.t0) / g.chargeDur);
          const uu = u * u * (3 - 2 * u);
          g.charge = 0.35 * u + 0.65 * uu;
          if (u >= 1) { g.mode = 'discharge'; g.disAt = now; g.events++; g.charge = 1; }
        }
      } else {
        const age = now - g.disAt;
        const left = Math.max(0, 1 - age / GEM_DISCHARGE_MS);
        g.charge = left;
        if (!playing || age >= GEM_DISCHARGE_MS) {
          g.mode = 'idle'; g.charge = 0;
          const r = rand01(g.seed * 7.3 + g.events * 2.1 + 0.37);
          g.nextAt = now + 500 + gemInterval(g, roundProgress(now, ev), r);
        }
      }
      st = g.mode;
      const chargeV = g.charge;
      const disLeft = st === 'discharge' ? Math.max(0, 1 - (now - g.disAt) / GEM_DISCHARGE_MS) : 0;
      const disK = Math.pow(disLeft, 1.5);
      const whiteK = Math.pow(disLeft, 3.2);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0023 + g.bob * 1.9);
      const boost = 0.55 * chargeV + 0.9 * disK;
      const spin = 1 + 1.45 * chargeV + 3.0 * disK;
      for (let i = 0; i < RINGS.length; i++) g.phases[i] += dt * RINGS[i].speed * spin;
      // flutuação suave (sobe/desce) + leve respiro ao carregar
      const bobAmp = Math.max(1.5, a.r * 0.17);
      a.y += Math.sin(now * (0.00125 + (gi % 3) * 0.00017) + g.bob) * bobAmp;
      const coreRgb = hexToRgb(def.color || '#ffb23e');
      const glowRgb = hexToRgb(def.glow || '#a77bff');
      // anéis atrás
      drawOrbit(c, a, false, g.phases, boost, coreRgb, glowRgb);
      // halo pulsante (+ clarão na descarga)
      const gr = a.r * (1.55 + 0.22 * pulse + 0.85 * chargeV * chargeV + 1.0 * disK + 0.8 * whiteK);
      c.save();
      c.globalCompositeOperation = 'lighter';
      const grad = c.createRadialGradient(a.x, a.y, 0, a.x, a.y, gr);
      grad.addColorStop(0, rgba(coreRgb, 0.26 + 0.16 * pulse + 0.32 * chargeV + 0.32 * whiteK));
      grad.addColorStop(0.45, rgba(glowRgb, 0.13 + 0.08 * pulse + 0.28 * chargeV + 0.28 * whiteK));
      grad.addColorStop(1, rgba(glowRgb, 0));
      c.fillStyle = grad;
      c.beginPath();
      c.arc(a.x, a.y, gr, 0, Math.PI * 2);
      c.fill();
      c.restore();
      // sprite da gema por estado (idle / carga / descarga) + fallback losango
      const idleSpr = FxSprites.get('gemIdle');
      const chargeSpr = FxSprites.get('gemCharge');
      const disSpr = FxSprites.get('gemDischarge');
      let spr = null, cols = 1, fi = 0;
      if (st === 'discharge' && disSpr) {
        spr = disSpr; cols = 12;
        fi = Math.min(11, Math.max(0, Math.round((1 - disLeft) * 11)));
      } else if (st === 'charge' && chargeSpr) {
        spr = chargeSpr; cols = 16;
        fi = Math.max(0, Math.min(15, Math.round(chargeV * 15)));
      } else if (idleSpr) {
        spr = idleSpr; cols = 12;
        fi = Math.floor(now / 90 + g.seed) % 12;
      }
      const sz = a.r * 3.05 * (1 + 0.07 * chargeV + 0.10 * disK);
      if (spr) {
        const fw = spr.width / cols;
        c.save();
        c.globalCompositeOperation = 'source-over';
        c.drawImage(spr, fi * fw, 0, fw, spr.height, a.x - sz / 2, a.y - sz / 2, sz, sz);
        c.restore();
      } else {
        const cr = a.r * (0.34 + 0.05 * pulse + 0.10 * chargeV);
        c.save();
        c.translate(a.x, a.y);
        c.rotate(Math.PI / 4 + Math.sin(now * 0.0013 + g.bob) * 0.12);
        c.fillStyle = rgba(mixRgb(coreRgb, [255, 250, 236], Math.min(1, 0.5 * chargeV)), 0.42 + 0.16 * pulse + 0.3 * chargeV);
        c.fillRect(-cr, -cr, cr * 2, cr * 2);
        c.restore();
      }
      // anéis na frente
      drawOrbit(c, a, true, g.phases, boost, coreRgb, glowRgb);
      // raio roxo visual da descarga
      if (st === 'discharge') drawVisualBolt(g, a, now);
      // pequenos arcos elétricos orbitando durante a carga (como na gema principal)
      if (chargeV > 0.05) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.lineCap = 'round';
        const arcs = 2 + Math.round(chargeV * 2);
        for (let i = 0; i < arcs; i++) {
          const ang = (-g.phases[1] * 1.7) * (0.82 + i * 0.24) + i * 2.1;
          const r0 = a.r * (0.70 + 0.20 * (i % 2));
          const r1 = r0 + a.r * (0.38 + 0.45 * chargeV) * (0.6 + 0.4 * Math.sin(now * 0.011 + i * 1.7 + g.bob));
          c.strokeStyle = i % 2 ? rgba(coreRgb, 0.14 + 0.40 * chargeV) : rgba(glowRgb, 0.16 + 0.44 * chargeV);
          c.lineWidth = 1.0 + chargeV * 1.1;
          c.beginPath();
          c.moveTo(a.x + Math.cos(ang) * r0, a.y + Math.sin(ang) * r0);
          for (let s = 1; s <= 3; s++) {
            const f = s / 3;
            const rr = r0 + (r1 - r0) * f;
            const aa = ang + Math.sin(now * 0.02 + i + s * 2.3 + g.bob) * 0.22 * f;
            c.lineTo(a.x + Math.cos(aa) * rr, a.y + Math.sin(aa) * rr);
          }
          c.stroke();
        }
        c.restore();
      }
    }
  }
  function ensure() {
    if (!cv) cv = $('mapFx');
    if (!cv) return false;
    if (!c) c = cv.getContext('2d');
    if (!c) return false;
    // dpr efetivo com teto de pixels: em telas 2x/4K um #mapFx de 8 MPx
    // (1920×1080 CSS × 2) custa caro demais para um cenário de fundo; o
    // teto de 1,7 MPx (0,9 MPx no tier leve) mantém o visual e corta o
    // preenchimento em 2–4×.
    const rawDpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const budget = mobileFx()
      ? fxLoadTier ? FX_TOUCH_BUDGET : FX_LOW_BUDGET
      : fxLoadTier ? FX_LOW_BUDGET : FX_PIXEL_BUDGET;
    const dpr = Math.max(0.5, Math.min(rawDpr, Math.sqrt(budget / (w * h))));
    if (vw !== w || vh !== h || scale !== dpr) {
      vw = w; vh = h; scale = dpr;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      frontDirty = true;
      layoutDirty = true;
    }
    c.setTransform(scale, 0, 0, scale, 0, 0);
    // Canvas da frente (#arenaFront): mesmo tamanho do .arena-shell em CSS px
    // × dpr; o desenho usa coordenadas de tela deslocadas pela origem dele.
    if (!frontCv) frontCv = $('arenaFront');
    if (frontCv && !frontC) frontC = frontCv.getContext('2d');
    // Medições de layout só a cada ~12 quadros pintados (ou quando o layout
    // muda): evita getBoundingClientRect/clientWidth forçando layout síncrono
    // depois das escritas de DOM do MESMO quadro.
    if (layoutDirty || docW <= 0 || paintAge >= 12) {
      const de = typeof document !== 'undefined' ? document.documentElement : null;
      docW = (de && de.clientWidth) || w;
      docH = (de && de.clientHeight) || h;
      if (frontCv && frontC) {
        const fr = frontCv.getBoundingClientRect();
        frontRectVal = fr.width > 0 && fr.height > 0
          ? { left: fr.left, top: fr.top, width: fr.width, height: fr.height }
          : null;
        if (fr.width > 0 && fr.height > 0) {
          const fw = Math.max(1, Math.round(fr.width)), fh = Math.max(1, Math.round(fr.height));
          // O #arenaFront (efeitos aéreos) tem orçamento próprio: cobre só a
          // arena, mas em dpr 2 ainda passava de 1,8 MPx em tela grande.
          const fbudget = fxLoadTier ? FX_FRONT_LOW_BUDGET : FX_FRONT_BUDGET;
          const fdpr = Math.max(0.5, Math.min(rawDpr, Math.sqrt(fbudget / (fw * fh))));
          if (frontW !== fw || frontH !== fh || frontScale !== fdpr) {
            frontW = fw; frontH = fh; frontScale = fdpr;
            frontCv.width = Math.round(fw * fdpr);
            frontCv.height = Math.round(fh * fdpr);
          }
          frontC.setTransform(fdpr, 0, 0, fdpr, 0, 0);
        }
      }
      // Rect do #arena para o gemAnchor() (Arena Voltaica) sem forçar
      // layout no meio de cada pintura do MapFx.
      const arenaEl = $('arena');
      const ar = arenaEl && arenaEl.getBoundingClientRect ? arenaEl.getBoundingClientRect() : null;
      arenaRectCache = ar && ar.width > 0 && ar.height > 0
        ? { left: ar.left, top: ar.top, width: ar.width, height: ar.height }
        : null;
      frontDirty = false;
      layoutDirty = false;
      paintAge = 0;
    }
    paintAge++;
    return true;
  }
  // Limpa o canvas da frente em pixels do dispositivo (independe do dpr).
  function clearFront() {
    if (!frontC || !frontCv) return;
    frontC.save();
    frontC.setTransform(1, 0, 0, 1, 0, 0);
    frontC.clearRect(0, 0, frontCv.width, frontCv.height);
    frontC.restore();
  }
  function clear() {
    if (!cleared && c) {
      c.clearRect(0, 0, vw, vh);
      clearFront();
      cleared = true;
    }
    charge = 0;
    lastNow = 0;
    sceneT = 0;
    labT = 0;
    gustK = 0;
    gustFoot = null;
    gustFootRound = '';
    gustSceneBoost = 0;
    sceneRate = 1;
    gustRotorRate = 1;
    sunKey = '';
    lastFxCall = 0;
    lastPaint = 0;
    frontDirty = true;
    layoutDirty = true;
    resetSecondary();
  }
  // Posição da gema na tela acompanhando o background-size: cover do .map-bg
  // (arte ultrawide 2048x864 na paisagem/desktop; retrato 1080x1920 = 9:16
  // no celular em pé). x/y/portraitY são % da imagem de fundo da partida.
  function gemAnchor(gem, cachedRect) {
    const portrait = vh > vw;
    const imgAspect = portrait ? 9 / 16 : 2048 / 864;
    const viewAspect = vw / vh;
    let rw, rh;
    if (viewAspect > imgAspect) { rw = vw; rh = vw / imgAspect; }
    else { rh = vh; rw = vh * imgAspect; }
    const ox = (vw - rw) / 2, oy = (vh - rh) / 2;
    const gx = Number.isFinite(gem.x) ? gem.x : 50;
    const gyRaw = portrait ? gem.portraitY : gem.y;
    const gy = Number.isFinite(gyRaw) ? gyRaw : (portrait ? 12.5 : 11.5);
    let r = Math.max(26, Math.min(rw, rh) * 0.05);
    const x = ox + (gx / 100) * rw;
    // Em viewports muito baixos (celular deitado) a arte é cortada em cima:
    // mantém ao menos a gema inteira visível abaixo da borda superior.
    let y = Math.max(oy + (gy / 100) * rh, r * 1.45);
    // v1.8.x (fix): no layout de computador a arena ocupa quase toda a altura
    // e fica por cima do #mapFx; em janelas baixas/largas (widescreen) a arte
    // cobria a gema superior. Mantém a gema inteira no vão acima da arena,
    // reduzindo-a se o vão for curto, para não sumir atrás do tabuleiro.
    if (!portrait && isDesktopLayout()) {
      let rect = cachedRect || null;
      if (!rect) {
        const arena = $('arena');
        rect = arena ? arena.getBoundingClientRect() : null;
      }
      if (rect && rect.height > 0 && rect.top > 0) {
        const gap = 3, topPad = 2, half = 1.18;
        const avail = rect.top - gap;
        if (y + r * half > avail) {
          const usable = Math.max(0, avail - topPad);
          r = Math.max(8, Math.min(r, usable / (2 * half)));
          y = avail - r * half;
        }
      }
    }
    return { x, y, r, portrait };
  }
  function strike(now) {
    strikeAt = now;
  }
  function reduced() {
    return reduceMotion;
  }
  // O layout do cenário mudou (ex.: fitArena ajustou --arena-chrome ou o
  // gutter dos controles de toque): remede o rect do #arenaFront no próximo
  // quadro em vez de esperar a atualização periódica.
  function invalidate() {
    frontDirty = true;
    layoutDirty = true;
  }
  // v1.12: rect do #arena em cache (CSS px), remedido no ensure() com o layout.
  function arenaRect() {
    return arenaRectCache;
  }
  // Diagnóstico opcional (?diag=1): tier atual do MapFx e EMA do intervalo
  // entre quadros, sem custo no caminho normal.
  function stats() {
    return {
      tier: fxLoadTier, ema: frameEma,
      vw, vh, scale,
      mapW: Math.round(vw * scale), mapH: Math.round(vh * scale),
    };
  }
  if (typeof window !== 'undefined') window.__mapFxStats = stats;
  function rgba(rgb, a) {
    return 'rgba(' + Math.round(rgb[0]) + ', ' + Math.round(rgb[1]) + ', ' + Math.round(rgb[2]) + ', ' + Math.max(0, Math.min(1, a)).toFixed(3) + ')';
  }
  function mixRgb(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  // Ponto do anel elíptico no parâmetro `ang`; devolve também z = sen(ang)
  // (z < 0 = metade de trás, atrás da gema; z >= 0 = metade da frente).
  function ringPoint(a, ring, ang) {
    const rx = a.r * ring.rx, ry = rx * ring.flat;
    const ex = Math.cos(ang) * rx, ey = Math.sin(ang) * ry;
    const ct = Math.cos(ring.tilt), st = Math.sin(ring.tilt);
    return [a.x + ex * ct - ey * st, a.y + ex * st + ey * ct, Math.sin(ang)];
  }
  // Brilho ao longo do anel: base discreta + cauda + cabeça do cometa que
  // percorre a elipse conforme a fase avança.
  function ringBright(ang, phase, boost) {
    const d = Math.atan2(Math.sin(ang - phase), Math.cos(ang - phase));
    const head = Math.exp(-(d * d) / 0.12);
    const tail = d < 0 && d > -2.3 ? Math.pow(1 + d / 2.3, 2.6) : 0;
    return 0.30 + 0.16 * boost + 1.05 * head + 0.80 * tail;
  }
  function drawStar4(g, x, y, r, rgb, alpha) {
    if (alpha <= 0.01 || r <= 0.2) return;
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = rgba(mixRgb(rgb, [255, 255, 255], 0.55), alpha * 0.55);
    g.beginPath();
    g.moveTo(x, y - r); g.lineTo(x + r * 0.28, y); g.lineTo(x, y + r); g.lineTo(x - r * 0.28, y); g.closePath();
    g.moveTo(x - r, y); g.lineTo(x, y - r * 0.28); g.lineTo(x + r, y); g.lineTo(x, y + r * 0.28); g.closePath();
    g.fill();
    g.restore();
  }
  // Runa/diamante que viaja junto com o anel (contorno escuro + face clara).
  function drawBead(g, x, y, s, rgb, alpha, glowRgb) {
    g.save();
    g.globalCompositeOperation = 'lighter';
    const gg = g.createRadialGradient(x, y, 0, x, y, s * 2.5);
    gg.addColorStop(0, rgba(mixRgb(rgb, glowRgb, 0.35), 0.5 * alpha));
    gg.addColorStop(1, rgba(rgb, 0));
    g.fillStyle = gg;
    g.beginPath();
    g.arc(x, y, s * 2.5, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    g.beginPath();
    g.moveTo(x, y - s); g.lineTo(x + s * 0.78, y); g.lineTo(x, y + s); g.lineTo(x - s * 0.78, y); g.closePath();
    g.fillStyle = rgba([36, 22, 46], 0.92 * alpha);
    g.strokeStyle = rgba([36, 22, 46], 0.92 * alpha);
    g.lineWidth = Math.max(1, s * 0.4);
    g.fill();
    g.stroke();
    const s2 = s * 0.68;
    g.beginPath();
    g.moveTo(x, y - s2); g.lineTo(x + s2 * 0.78, y); g.lineTo(x, y + s2); g.lineTo(x - s2 * 0.78, y); g.closePath();
    g.fillStyle = rgba(mixRgb(rgb, [255, 250, 235], 0.35), alpha);
    g.fill();
    g.beginPath();
    g.arc(x, y, s * 0.22, 0, Math.PI * 2);
    g.fillStyle = rgba([255, 252, 240], alpha);
    g.fill();
    g.restore();
  }
  // Desenha metade (traseira ou dianteira) dos 3 anéis orbitais: halo
  // aditivo + corpo nítido com cometa + runas/diamantes + estrela na cabeça.
  // Em lotes: tabela de seno/cosseno pré-computada, 4 faixas de brilho e um
  // único caminho/stroke por faixa e passe (sem objetos/alocações por segmento).
  function drawOrbit(g, a, front, phases, boost, coreRgb, glowRgb) {
    const tbl = fxLoadTier ? ORBIT_TABLE_LOW : ORBIT_TABLE;
    const segs = tbl.segs, tc = tbl.cos, ts = tbl.sin;
    const stepAng = (Math.PI * 2) / segs;
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let ri = 0; ri < RINGS.length; ri++) {
      const ring = RINGS[ri];
      const phase = phases[ri];
      const base = ring.violet ? mixRgb(ring.base, glowRgb, 0.30) : ring.base;
      const hot = ring.violet ? mixRgb(ring.hot, glowRgb, 0.35) : mixRgb(ring.hot, coreRgb, 0.30);
      const w = Math.max(1.15, a.r * ring.width);
      const rx = a.r * ring.rx, ry = rx * ring.flat;
      const ct = RING_COS[ri], st = RING_SIN[ri];
      // Pontos do anel inteiro na tabela (barato: só multiplicações).
      for (let i = 0; i <= segs; i++) {
        const ex = tc[i] * rx, ey = ts[i] * ry;
        ORBIT_X[i] = a.x + ex * ct - ey * st;
        ORBIT_Y[i] = a.y + ex * st + ey * ct;
        ORBIT_B[i] = ringBright(i * stepAng, phase, boost);
      }
      // Passe 0: halo aditivo (largo e suave); passe 1: corpo nítido do anel
      // (mais claro/espesso perto da cabeça do cometa). Cada faixa de brilho
      // vira um único caminho com todos os segmentos visíveis da metade pedida.
      for (let pass = 0; pass < 2; pass++) {
        const halo = pass === 0;
        g.globalCompositeOperation = halo ? 'lighter' : 'source-over';
        for (let band = 0; band < ORBIT_BANDS; band++) {
          let count = 0, sumB = 0;
          g.beginPath();
          for (let i = 0; i < segs; i++) {
            if (((ts[i] + ts[i + 1]) * 0.5 >= 0) !== front) continue;
            const b = (ORBIT_B[i] + ORBIT_B[i + 1]) * 0.5;
            let k = (b - 0.30) * ORBIT_BANDS;
            if (k < 0) k = 0;
            else if (k >= ORBIT_BANDS) k = ORBIT_BANDS - 0.001;
            if ((k | 0) !== band) continue;
            g.moveTo(ORBIT_X[i], ORBIT_Y[i]);
            g.lineTo(ORBIT_X[i + 1], ORBIT_Y[i + 1]);
            sumB += b;
            count++;
          }
          if (!count) continue;
          const bb = sumB / count;
          if (halo) {
            const hb = Math.min(1.2, bb);
            g.strokeStyle = rgba(hot, (front ? 0.16 : 0.08) * hb);
            g.lineWidth = w * (4.2 + 1.8 * hb);
          } else {
            const cb = Math.min(1.25, bb);
            const col = cb > 0.8
              ? mixRgb(hot, ring.white, Math.min(1, (cb - 0.8) * 1.25))
              : mixRgb(base, hot, Math.max(0, (cb - 0.3) * 1.6));
            g.strokeStyle = rgba(col, (0.42 + 0.52 * Math.min(1, cb)) * (front ? 1 : 0.78));
            g.lineWidth = w * (0.72 + 0.62 * Math.min(1, cb));
          }
          g.stroke();
        }
      }
      // estrela de 4 pontas na cabeça do cometa
      const hc = Math.cos(phase), hs = Math.sin(phase);
      const hex = hc * rx, hey = hs * ry;
      const hx = a.x + hex * ct - hey * st, hy = a.y + hex * st + hey * ct;
      if ((hs >= 0) === front) drawStar4(g, hx, hy, Math.max(2.2, a.r * (0.16 + 0.07 * boost)), hot, front ? 0.95 : 0.55);
      // runas/diamantes orbitando
      for (let k = 0; k < ring.beads; k++) {
        const ang = phase + ring.beadStart + k * (Math.PI * 2 / ring.beads) + ri * 0.8;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        if ((sa >= 0) !== front) continue;
        const bex = ca * rx, bey = sa * ry;
        drawBead(g, a.x + bex * ct - bey * st, a.y + bex * st + bey * ct, a.r * ring.beadR * (front ? 1 : 0.78), hot, front ? 0.96 : 0.55, glowRgb);
      }
    }
    g.restore();
  }
  // v1.8: trajeto do raio que sai da gema e atinge a casa alvo. Devolve
  // pontos em coordenadas de tela (CSS px); a mesma polilinha é desenhada
  // no #mapFx (fora da arena) e no canvas da arena (sobre o tabuleiro).
  function beamPath(cellX, cellY, now, salt) {
    if (!fx || !fx.gem) return null;
    // v1.12: usa o rect do #arena medido no ensure() (arenaRectCache) em vez
    // de getBoundingClientRect por raio/quadro; só mede se o cache não existe.
    let rect = arenaRectCache;
    if (!rect) {
      const el = $('arena');
      if (!el) return null;
      rect = el.getBoundingClientRect();
    }
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    const a = gemAnchor(fx.gem, arenaRectCache);
    const bx = rect.left + (((cellX + 0.5) * TILE) / W) * rect.width;
    const by = rect.top + (((cellY + 0.5) * TILE) / H) * rect.height;
    const dx = bx - a.x, dy = by - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    // Re-sorteia o ziguezague a cada ~60 ms para o arco "crepitar".
    const seed = Math.floor(now / 60) * 0.731 + cellX * 13.7 + cellY * 7.3 + (salt || 0) * 4.19;
    const segs = 12;
    const amp = Math.min(34, Math.max(10, len * 0.045));
    const pts = [[a.x, a.y]];
    for (let s = 1; s < segs; s++) {
      const f = s / segs;
      const env = Math.sin(f * Math.PI);
      const j1 = Math.sin(seed * 1.7 + s * 2.31) * 0.62 + Math.sin(seed * 0.93 + s * 4.7) * 0.38;
      pts.push([a.x + dx * f + nx * j1 * amp * env, a.y + dy * f + ny * j1 * amp * env]);
    }
    pts.push([bx, by]);
    return { ax: a.x, ay: a.y, bx, by, pts, nx, ny, dx, dy, len, seed };
  }
  // v1.8: raio branco/prateado saindo da gema até a casa alvo, só no
  // impacto (S.boltFx, ~640 ms). A marcação de 2 s antes do impacto não
  // dispara feixe nenhum — só o destaque branco na casa alvo.
  function boltBeams(now, ev) {
    if (!fx || !fx.gem) return [];
    const out = [];
    const active = S.boltFx && Array.isArray(S.boltFx) ? S.boltFx : [];
    for (let i = 0; i < active.length; i++) {
      const f = active[i];
      const age = now - f.at;
      if (age < 0 || age > 640) continue;
      const fade = age < 180 ? 0.55 + 0.45 * (age / 180) : Math.max(0, 1 - (age - 180) / 440);
      out.push({
        x: f.x, y: f.y, salt: 11 + i,
        width: 3.8 + (age < 180 ? 1.8 * (age / 180) : 0.6 * fade),
        alpha: Math.max(0, fade) * 0.98, branches: 3,
      });
    }
    return out;
  }
  // =========================================================================
  // FX do mapa — cenário de Campos Gramados
  // Moinho, bandeirola, flores, vento, pétalas, pólen e borboletas ambiente.
  // =========================================================================
  // Retângulo da arte de fundo desenhada com background-size: cover (mesma
  // matemática do CSS do .map-bg), para ancorar o rotor do moinho na arte.
  function coverRect(imgAspect) {
    const de = docW > 0 ? null : (typeof document !== 'undefined' ? document.documentElement : null);
    const cw = docW || (de && de.clientWidth) || vw || 1;
    const ch = docH || (de && de.clientHeight) || vh || 1;
    const viewAspect = cw / ch;
    let rw, rh;
    if (viewAspect > imgAspect) { rw = cw; rh = cw / imgAspect; }
    else { rh = ch; rw = ch * imgAspect; }
    return { x: (cw - rw) / 2, y: (ch - rh) / 2, w: rw, h: rh, cw, ch };
  }
  // Moinho animado (Campos Gramados): as velas saíram da arte de partida
  // para não sobrepor; o rotor (fx/windmill-rotor.webp, eixo no centro do
  // quadro) gira no eixo pintado na torre. Ancoras em fração da arte:
  // cx = centro horizontal, baseY/h = base e altura do moinho na arte
  // (2048×864 = 21:9 na largura, 9:16 no retrato — mesma troca do @media
  // orientation).
  function drawWindmill(dt, frozen) {
    const wm = fx && fx.windmill;
    if (!wm) return;
    const spr = FxSprites.get(wm.spriteKey || 'windmillRotor');
    if (!spr) return;
    const portrait = vh > vw;
    const art = portrait ? wm.portrait : wm.wide;
    if (!art) return;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const hPx = art.h * rc.h;
    const side = wm.rotor * hPx;
    const hubX = rc.x + art.cx * rc.w;
    const hubY = rc.y + (art.baseY - wm.hub * art.h) * rc.h;
    if (hubX + side * 0.5 < 0 || hubX - side * 0.5 > rc.cw || hubY + side * 0.5 < 0 || hubY - side * 0.5 > rc.ch) return;
    const p0 = Number.isFinite(wm.phase0) ? wm.phase0 : 0.34;
    if (frozen) {
      rotorPhase = p0;
    } else {
      // O rotor acelera suave na Rajada de Vento com pico próprio, maior que
      // o do cenário (gustRotorRate: 1× fora dela, até GUST_ROTOR_PEAK
      // durante a rajada, contra GUST_SCENE_PEAK do resto do cenário).
      const speed = Number.isFinite(wm.speed) ? wm.speed : 0.8;
      rotorPhase = (rotorPhase + dt * 0.001 * speed * gustRotorRate) % (Math.PI * 2);
    }
    c.save();
    c.translate(hubX, hubY);
    c.rotate(rotorPhase);
    c.drawImage(spr, -side / 2, -side / 2, side, side);
    c.restore();
  }
  // Bandeirola do moinho (fx.windmill.flag): sprite sheet de 12 quadros em
  // âmbar (asa de andorinha) apontando para a esquerda (vento oeste). A
  // âncora (attachX/Y em fração do quadro) é a amarra no mastro, presa ao
  // topo do moinho em (cx, baseY − top·h); o quadro mede w×h em múltiplos
  // de h (altura do moinho). `frozen` (prefers-reduced-motion) usa o quadro 0.
  function drawWindmillFlag(t, frozen) {
    const wm = fx && fx.windmill;
    const fl = wm && wm.flag;
    if (!fl) return;
    const sheet = spr(fl.spriteKey || 'windmillFlag');
    if (!sheet) return;
    const portrait = vh > vw;
    const art = portrait ? wm.portrait : wm.wide;
    if (!art) return;
    const frames = Number.isFinite(fl.frames) && fl.frames > 0 ? Math.floor(fl.frames) : 12;
    const fw = sheet.width / frames, fh = sheet.height;
    if (!(fw >= 1) || !(fh >= 1)) return;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const hPx = art.h * rc.h;
    const dw = fl.w * hPx, dh = fl.h * hPx;
    const dx = rc.x + art.cx * rc.w - fl.attachX * dw;
    const dy = rc.y + (art.baseY - fl.top * art.h) * rc.h - fl.attachY * dh;
    if (dx > rc.cw || dx + dw < 0 || dy > rc.ch || dy + dh < 0) return;
    // O quadro segue `t` (sceneT), que acelera junto com o cenário na rajada.
    const fps = Number.isFinite(fl.fps) && fl.fps > 0 ? fl.fps : 12;
    const fi = frozen ? 0 : ((Math.floor(t * fps) % frames) + frames) % frames;
    c.drawImage(sheet, fi * fw, 0, fw, fh, dx, dy, dw, dh);
  }

  // ---- Cenário de Campos Gramados (fx.meadow) -----------------------------
  // Tudo desenhado no #mapFx (atrás do conteúdo do jogo, acima do fundo):
  // nenhum FX de ambiente fica dentro do canvas da arena. Vento oeste
  // (windDir = -1 → tela: direita para a esquerda).
  function meadowDir() {
    return fx && fx.meadow && fx.meadow.windDir === 1 ? 1 : -1;
  }
  function spr(key) {
    return typeof FxSprites !== 'undefined' && FxSprites ? FxSprites.get(key) : null;
  }
  // Matiz das borboletas (`b.filter` do theme.json) aplicada UMA vez num canvas
  // offscreen em cache por filtro, em vez de `ctx.filter` a cada borboleta em
  // cada quadro (filtro por desenho é caro e derruba o FPS em celular).
  const tintCache = new WeakMap();
  let tintUnsupported = false;
  function tintedSheet(sheet, filter) {
    if (!filter || !sheet || tintUnsupported) return sheet;
    let byFilter = tintCache.get(sheet);
    if (!byFilter) { byFilter = new Map(); tintCache.set(sheet, byFilter); }
    const hit = byFilter.get(filter);
    if (hit) return hit;
    try {
      const off = document.createElement('canvas');
      off.width = sheet.width;
      off.height = sheet.height;
      const g = off.getContext('2d');
      if (!g || !('filter' in g)) { tintUnsupported = true; return sheet; }
      g.filter = filter;
      if (!g.filter || g.filter === 'none') { tintUnsupported = true; return sheet; }
      g.drawImage(sheet, 0, 0);
      byFilter.set(filter, off);
      return off;
    } catch (e) {
      tintUnsupported = true;
      return sheet;
    }
  }
  // Flores que balançam: sprites RGBA recortados da arte (rect [x,y,w,h] em
  // px da arte 2048×864 / 1080×1920). Cisalhamento com pivô na base da arte
  // joga o topo para a esquerda (vento oeste) com rajadas lentas; `frozen`
  // (prefers-reduced-motion) desenha a pose neutra, igual à arte original.
  function drawSway(t, frozen) {
    const md = fx && fx.meadow;
    if (!md || !md.sway) return;
    const portrait = vh > vw;
    const list = portrait ? md.sway.portrait : md.sway.wide;
    if (!Array.isArray(list) || !list.length) return;
    const artW = portrait ? 1080 : 2048, artH = portrait ? 1920 : 864;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const yBase = rc.y + rc.h;
    const dir = meadowDir();
    for (let i = 0; i < list.length; i++) {
      const L = list[i];
      if (!L || !Array.isArray(L.rect) || L.rect.length !== 4) continue;
      const img = spr(L.key);
      if (!img) continue;
      const r = L.rect;
      const dx = rc.x + (r[0] / artW) * rc.w;
      const dy = rc.y + (r[1] / artH) * rc.h;
      const dw = (r[2] / artW) * rc.w;
      const dh = (r[3] / artH) * rc.h;
      c.save();
      if (!frozen) {
        const ph = Number.isFinite(L.phase) ? L.phase : i * 1.37;
        // Rajada de Vento: o relógio `t` (sceneT) já acelera junto com o
        // cenário; aqui a pose só aumenta a inclinação para a esquerda.
        const wave = Math.sin(t * 1.65 + ph);
        const gust = 0.5 + 0.5 * Math.sin(t * 0.55 + ph * 0.73 + 0.4);
        const flutter = Math.sin(t * 5.3 + ph * 2.1 + (r[0] / artW) * 7.0);
        const storm = gustK * (0.085 + 0.026 * Math.sin(t * 6.4 + ph * 1.7));
        // cisalhamento > 0 empurra o topo para a esquerda (dir = -1)
        const bend = -(0.046 + 0.036 * wave + 0.030 * gust + 0.008 * flutter + storm) * dir;
        c.translate(0, yBase);
        c.transform(1, 0, bend, 1, 0, 0);
        c.translate(0, -yBase);
      }
      c.drawImage(img, dx, dy, dw, dh);
      c.restore();
    }
  }
  // Riscos de vento procedurais: cada slot sorteia (por hash do ciclo) altura
  // no prado, comprimento, curva, espessura e velocidade; entram pela direita
  // e saem pela esquerda com cauda e gancho na ponta (redemoinho).
  function drawWindLines(t) {
    const md = fx && fx.meadow;
    if (!md) return;
    const portrait = vh > vw;
    const artW = portrait ? 1080 : 2048, artH = portrait ? 1920 : 864;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const u = Math.max(0.55, Math.min(1.7, rc.h / 864));
    const dir = meadowDir();
    // Rajada de Vento: o relógio `t` (sceneT) acelera o percurso; a rajada
    // ainda deixa a curva e o brilho um pouco maiores.
    const slots = 8;
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (let i = 0; i < slots; i++) {
      const period = 3.6 + (i % 3) * 0.95;
      const ph = t / period + i * 0.37;
      const cyc = Math.floor(ph);
      const k = ph - cyc;
      const h0 = rand01(cyc * 7.13 + i * 19.7 + 3.1);
      const h1 = rand01(cyc * 3.71 + i * 11.3 + 5.9);
      const h2 = rand01(cyc * 5.27 + i * 23.1 + 1.7);
      if (h0 > 0.86) continue;
      const fade = Math.pow(Math.sin(Math.PI * k), 0.85);
      if (fade < 0.03) continue;
      const bandTop = portrait ? 0.42 : 0.36;
      const y = rc.y + (bandTop + (0.94 - bandTop) * h1) * rc.h;
      const len = (portrait ? 0.26 + 0.16 * h2 : 0.12 + 0.11 * h2) * rc.w;
      const amp = (5 + 9 * (h0 / 0.86)) * u * (h2 > 0.5 ? 1 : -1) * (1 + 0.35 * gustK);
      const pad = 45 * u;
      const span = rc.w + len + pad * 2;
      const headX = dir < 0 ? rc.x + rc.w + pad - k * span : rc.x - pad - len + k * span;
      const tailX = headX - dir * len;
      const a0 = Math.min(0.92, (0.20 + 0.10 * h1) * fade * (1 + 0.5 * gustK));
      c.beginPath();
      c.moveTo(tailX, y - amp * 0.35);
      c.bezierCurveTo(tailX + dir * len * 0.34, y - amp, tailX + dir * len * 0.58, y + amp, tailX + dir * len * 0.78, y - amp * 0.15);
      c.quadraticCurveTo(tailX + dir * len * 0.90, y - amp * 0.85, headX, y + amp * 0.12);
      c.quadraticCurveTo(headX + dir * amp * 1.25, y + amp * 0.75, headX + dir * amp * 0.35, y + amp * 1.35);
      c.strokeStyle = 'rgba(226, 255, 198, ' + a0.toFixed(3) + ')';
      c.lineWidth = (1.5 + 1.6 * h2) * u;
      c.stroke();
      c.strokeStyle = 'rgba(255, 255, 255, ' + (a0 * 0.55).toFixed(3) + ')';
      c.lineWidth = Math.max(0.8, (0.7 + 0.5 * h2) * u);
      c.stroke();
    }
    c.restore();
  }
  // Pétalas levadas pela brisa (direita → esquerda), com fade nas bordas.
  function drawPetals(t) {
    const portrait = vh > vw;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const u = Math.max(0.6, Math.min(1.7, rc.h / 864));
    const dir = meadowDir();
    const cols = ['rgba(255, 209, 102,', 'rgba(255, 250, 238,', 'rgba(255, 168, 198,', 'rgba(214, 178, 255,', 'rgba(255, 226, 138,', 'rgba(255, 190, 160,'];
    const pad = 45 * u;
    const span = rc.w + pad * 2;
    for (let i = 0; i < 7; i++) {
      const seed = i * 5.173;
      const speed = 34 + (i % 3) * 12;
      const raw = (t * speed * u + i * 191.3) % span;
      const xx = dir < 0 ? rc.x + rc.w + pad - raw : rc.x - pad + raw;
      const edge = Math.min(1, raw / (50 * u), (span - raw) / (50 * u));
      if (edge <= 0.02) continue;
      const bandTop = portrait ? 0.46 : 0.42;
      const py = rc.y + (bandTop + ((i * 0.193 + 0.11) % 0.5)) * rc.h + Math.sin(t * (0.9 + i * 0.17) + seed) * 20 * u;
      const rot = Math.sin(t * (1.3 + (i % 2) * 0.5) + seed) * 1.1 + t * 0.4 * (dir < 0 ? 1 : -1) * (i % 2 ? 1 : -1);
      const r = (3.4 + (i % 3) * 0.9) * u;
      c.save();
      c.translate(xx, py);
      c.rotate(rot);
      c.globalAlpha = Math.min(1, edge) * 0.8;
      c.fillStyle = cols[i % cols.length] + '0.72)';
      c.beginPath();
      c.ellipse(0, 0, r * 1.7, r * 0.85, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = 'rgba(255, 255, 255, 0.35)';
      c.beginPath();
      c.ellipse(-r * 0.4, -r * 0.22, r * 0.6, r * 0.28, 0, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  }
  // Pólen: grãos procedurais (branco e âmbar-claro) + sprite dedicado
  // (pollen-sprite) cintilando, todos levados para a esquerda.
  function drawPollen(t) {
    const portrait = vh > vw;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const u = Math.max(0.6, Math.min(1.7, rc.h / 864));
    const dir = meadowDir();
    const pad = 35 * u;
    const span = rc.w + pad * 2;
    for (let i = 0; i < 24; i++) {
      const seed = i * 7.233;
      const speed = 20 + (i % 4) * 8;
      const raw = (t * speed * u + i * 97.1) % span;
      const xx = dir < 0 ? rc.x + rc.w + pad - raw : rc.x - pad + raw;
      const edge = Math.min(1, raw / (40 * u), (span - raw) / (40 * u));
      if (edge <= 0.02) continue;
      const baseY = rc.y + ((Math.sin(seed) * 0.5 + 0.5) * 0.50 + 0.40) * rc.h;
      const yy = baseY + Math.sin(t * (0.8 + (i % 3) * 0.3) + seed) * 16 * u;
      const tw = 0.5 + 0.5 * Math.sin(t * 2.2 + i * 1.3);
      c.fillStyle = i % 5 === 0
        ? 'rgba(255, 255, 255, ' + (edge * (0.16 + 0.3 * tw)).toFixed(3) + ')'
        : 'rgba(255, 224, 130, ' + (edge * (0.14 + 0.32 * tw)).toFixed(3) + ')';
      c.beginPath();
      c.arc(xx, yy, (1.4 + (i % 3) * 0.5) * u, 0, Math.PI * 2);
      c.fill();
    }
    const pollen = spr('pollen');
    if (pollen) {
      for (let i = 0; i < 9; i++) {
        const seed = i * 4.317;
        const speed = 26 + (i % 4) * 9;
        const raw = (t * speed * u + i * 113.7) % span;
        const xx = dir < 0 ? rc.x + rc.w + pad - raw : rc.x - pad + raw;
        const edge = Math.min(1, raw / (45 * u), (span - raw) / (45 * u));
        if (edge <= 0.02) continue;
        const yy = rc.y + ((Math.sin(seed * 1.7) * 0.5 + 0.5) * 0.46 + 0.42) * rc.h + Math.sin(t * (0.7 + (i % 3) * 0.25) + seed) * 20 * u;
        const tw = 0.5 + 0.5 * Math.sin(t * (1.8 + (i % 3) * 0.4) + i * 1.9);
        const sz = (12 + (i % 3) * 6 + 4 * tw) * u;
        c.globalAlpha = edge * (0.35 + 0.55 * tw);
        c.drawImage(pollen, xx - sz / 2, yy - sz / 2, sz, sz);
      }
      c.globalAlpha = 1;
    }
  }
  // Borboletas voando no cenário (substituem as que eram pintadas na arte):
  // cada uma voa PARA SEMPRE em uma curva fechada e contínua (período
  // próprio, alpha 1 — nunca somem nem renascem), com balanço amplo na
  // direção do vento oeste; sprite sheet de 6 quadros + matiz CSS por
  // borboleta (âmbar, azul morpho, lilás, pêssego). Sem sprite, asa
  // procedural. A posição sai de ambientButterflyAt (mesma matemática da
  // borboleta ativa da Borboleta Ladra).
  function drawButterflies(t) {
    const md = fx && fx.meadow;
    if (!md) return;
    const portrait = vh > vw;
    const list = portrait ? (md.butterfliesPortrait || md.butterflies) : md.butterflies;
    if (!Array.isArray(list) || !list.length) return;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const sheet = spr('butterfly');
    const frames = 6;
    // Borboleta Ladra de Bombas (multi-borboleta): quando o evento está
    // ativo (roubo ou visita casual), CADA borboleta do índice sorteado
    // pelo servidor sai do bando ambiente e é desenhada por
    // drawThiefButterfly — mesma borboleta, mesmo tamanho/matiz/batida de
    // asa, continuando o voo dela. Cada índice continua fora do bando
    // enquanto ativo e durante a saída suave de volta ao cenário (o mesmo
    // frame `thiefFrame` é compartilhado pelos dois desenhos).
    const hidden = thiefFrame(t, frontRect()).hidden;
    for (let i = 0; i < list.length; i++) {
      if (hidden.indexOf(i) >= 0) continue;
      const b = list[i];
      if (!b) continue;
      const a = ambientButterflyAt(i, t, list, rc);
      if (!a) continue;
      const px = a.px, py = a.py, sz = a.sz;
      // Sempre desenhada (5 por quadro, alpha 1); o canvas recorta o que
      // estiver fora da tela, mas ela nunca é pulada nem some do cenário.
      c.save();
      c.globalAlpha = 1;
      c.translate(px, py);
      c.rotate(a.tilt + Math.sin(t * 0.9 + a.seed) * 0.12);
      if (a.flip) c.scale(-1, 1); // arte da borboleta olha para a direita
      if (sheet) {
        const fw = sheet.width / frames;
        const fi = ((Math.floor(t * (13 + (i % 3) * 2) + i * 2) % frames) + frames) % frames;
        // Matiz pré-aplicada no canvas offscreen em cache (sem ctx.filter por quadro).
        const art = tintedSheet(sheet, b.filter);
        c.drawImage(art, fi * fw, 0, fw, sheet.height, -sz / 2, -sz / 2, sz, sz);
      } else {
        const flap = Math.abs(Math.sin(t * (9 + (i % 3) * 1.5) + i));
        const s = sz * 0.18;
        c.fillStyle = i % 3 === 0 ? 'rgba(255, 209, 102, 0.9)' : i % 3 === 1 ? 'rgba(140, 214, 255, 0.9)' : 'rgba(214, 178, 255, 0.9)';
        c.beginPath();
        c.ellipse(-s * 0.55, 0, s * (0.35 + 0.5 * flap), s * 0.62, -0.5, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.ellipse(s * 0.55, 0, s * (0.35 + 0.5 * flap), s * 0.62, 0.5, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = 'rgba(40, 34, 28, 0.75)';
        c.fillRect(-0.8, -s * 0.5, 1.6, s);
      }
      c.restore();
    }
  }
  // =========================================================================
  // FX do mapa — Borboleta Ladra de Bombas
  // Estado, trajetória, cache de quadro e desenho das borboletas do evento.
  // =========================================================================
  // -----------------------------------------------------------------------
  // Borboleta Ladra de Bombas (evento próprio `borboleta-ladra`, Campos
  // Gramados) — versão multi-borboleta: com mais jogadores o servidor pode
  // manter 1..4 borboletas ladras ativas ao mesmo tempo, cada uma em um
  // índice 0..4 distinto do cenário. O servidor manda tudo em
  // `S.snap.event.thief` (slot primário, mesmo formato de sempre) e em
  // `S.snap.event.thieves` (um snapshot por borboleta/slot, cada item no
  // formato do `thief`: índice da borboleta do cenário, fase — roubo ou
  // visita casual —, posição/rotação/trajeto em px do tabuleiro
  // (0..720 × 0..624), bomba carregada, inventário e estado da visita).
  // O cliente só desenha:
  //  - cada borboleta ativa é a MESMA borboleta ambiente do seu índice:
  //    mesmo sprite, mesmo matiz (`b.filter`), mesmo tamanho
  //    (`b.size × altura do cenário`) e mesma batida de asa
  //    (13 + idx%3×2 fps) da lista do viewport atual (larga ou retrato),
  //    então a proporção em relação à arena/personagem é idêntica nos 3
  //    viewports;
  //  - CADA índice ativo sai do bando ambiente (drawButterflies) enquanto
  //    estiver ativo e, ao terminar, o desenho volta ao bando só depois de
  //    pousar de volta na posição ambiente atual (saída suave, sem pop-in);
  //    cada slot/índice tem a própria transição de entrada/saída (mapa
  //    `thiefVis.slots[idx]`), então várias borboletas podem entrar, sair
  //    e voltar ao bando ao mesmo tempo sem interferir umas nas outras;
  //  - ao ficar ativo, cada slot parte da posição ambiente atual (ou da
  //    última posição desenhada, se estava em saída pelo mesmo índice) e
  //    converge em THIEF_JOIN_MS para o trajeto do servidor (extrapolado
  //    até 90 ms);
  //  - `S.snap.fx` (thiefSteal/thiefDrop/thiefDie) vira um pulso curto de
  //    brilho no ponto do roubo/largada/morte (os pulsos vivem só neste
  //    closure);
  //  - o tamanho puramente posicional (36 px do mapa dentro da arena,
  //    ambiente no prado, lerp de 40 px na borda) e o ícone da bomba
  //    (THIEF_CHAR_RGB, um por borboleta que estiver carregando) continuam
  //    iguais e são calculados por borboleta.
  // Desenhada no caminho aéreo do prado (withAirCtx: #mapFx fora da arena +
  // #arenaFront sobre o tabuleiro), então atravessa a borda sem duplicar.
  // -----------------------------------------------------------------------
  const THIEF_MAP_W = 720;
  const THIEF_MAP_H = 624;
  const THIEF_TILE = 48;
  // Tamanho da borboleta DENTRO da arena (em fração de 1 casa = 48 px do
  // mapa): ~36 px do tabuleiro (48 × 0,75), um pouco maior que o personagem
  // (Robô: corpo 28×32 px, ~34 px com os pés, ~41 px com a antena) — o
  // porte ambiente continua valendo no prado e nunca é ultrapassado.
  const THIEF_ARENA_SCALE = 0.75;
  // Largura (px do mapa) da transição suave de tamanho ao cruzar a borda da
  // arena: 0 no prado/borda, 1 quando está ≥ 40 px dentro do tabuleiro.
  const THIEF_SIZE_BLEND_PX = 40;
  const THIEF_JOIN_MS = RULES && Number.isFinite(RULES.THIEF_JOIN_MS) ? RULES.THIEF_JOIN_MS : 2600;
  const THIEF_EXIT_MS = Math.round(THIEF_JOIN_MS * 0.8);
  const THIEF_SPEED_CRUISE = RULES && Number.isFinite(RULES.THIEF_SPEED) ? RULES.THIEF_SPEED : 0.085;
  const THIEF_SPEED_STRIKE = RULES && Number.isFinite(RULES.THIEF_STRIKE_SPEED) ? RULES.THIEF_STRIKE_SPEED : 0.18;
  const THIEF_SPEED_FLEE = RULES && Number.isFinite(RULES.THIEF_FLEE_SPEED) ? RULES.THIEF_FLEE_SPEED : 0.145;
  const THIEF_CHAR_RGB = { robo: '124, 200, 255', neve: '223, 244, 255', maga: '201, 160, 255' };
  let thiefFxSnap = null;
  const thiefPulses = [];
  // Estado do desenho das borboletas ativas/saindo (transições suaves).
  // `frame` é o cache do quadro compartilhado por drawButterflies e
  // drawThiefButterfly; `slots` guarda uma entrada por índice do cenário
  // (0..4) com a transição própria de cada borboleta (entrada, saída e
  // última posição desenhada para direção/inclinação).
  const thiefVis = {
    frameT: -1,
    frameReady: false,
    frame: null,
    roundKey: '',
    clockT: -1,
    clockMs: 0,
    slots: Object.create(null),
  };
  // Snapshot de cada borboleta ativa no instante atual: usa `event.thieves`
  // (multi-borboleta) com fallback para o formato antigo (`event.thief`
  // único). Só vale com a partida em andamento (snap.phase === 'playing').
  // Cada slot ativo precisa de `active === true` e de um `idx` distinto.
  function thiefStates() {
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    if (!ev) return [];
    const raw = Array.isArray(ev.thieves) && ev.thieves.length ? ev.thieves : (ev.thief ? [ev.thief] : []);
    const out = [];
    const seen = {};
    for (let i = 0; i < raw.length; i++) {
      const th = raw[i];
      if (!th || th.active !== true) continue;
      const idx = th.idx | 0;
      if (idx < 0 || seen[idx]) continue;
      seen[idx] = true;
      out.push(th);
    }
    return out;
  }
  // Posição/tamanho/matiz da borboleta ambiente `i` no instante `t` do
  // cenário: mesma matemática de drawButterflies (fração da arte coberta
  // pelo fundo; `size` em fração da altura da arte). Voo contínuo em curva
  // fechada (todos os termos são harmônicos do período): alpha sempre 1,
  // sem nascer/sumir. `drift` é o balanço amplo na direção do vento (seno
  // do mesmo período), preservando a personalidade de cada borboleta.
  function ambientButterflyAt(i, t, list, rc) {
    const b = list && list[i];
    if (!b) return null;
    const dir = meadowDir();
    const period = Number.isFinite(b.period) ? b.period : 22;
    const phase = Number.isFinite(b.phase) ? b.phase : i * 0.23;
    const seed = i * 2.399;
    const bx = Number.isFinite(b.x) ? b.x : 0.5;
    const by = Number.isFinite(b.y) ? b.y : 0.7;
    const rx = Number.isFinite(b.rx) ? b.rx : 0.03;
    const ry = Number.isFinite(b.ry) ? b.ry : 0.04;
    const drift = Number.isFinite(b.drift) ? b.drift : 0.06;
    const u = t / period + phase;
    const pos = (uu) => {
      const a = uu * Math.PI * 2;
      return {
        x: bx + dir * drift * 0.5 * Math.sin(a + seed * 0.5) + rx * Math.cos(a * 2 + seed) + rx * 0.45 * Math.cos(a + seed * 1.7),
        y: by + ry * Math.sin(a * 3 + seed) + ry * 0.5 * Math.sin(a * 2 + seed * 0.7),
      };
    };
    const p = pos(u), q = pos(u - 0.012);
    const tilt = Math.max(-0.5, Math.min(0.5, Math.atan2((q.y - p.y) * (rc.h / rc.w), Math.abs(q.x - p.x) + 1e-5)));
    return {
      def: b,
      px: rc.x + p.x * rc.w,
      py: rc.y + p.y * rc.h,
      sz: (Number.isFinite(b.size) ? b.size : 0.05) * rc.h,
      fade: 1,
      tilt,
      flip: q.x < p.x,
      seed,
    };
  }
  // Presença das borboletas do evento no cenário/arena (multi-borboleta):
  // decide, uma vez por quadro (cache por `t`, compartilhado por
  // drawButterflies e drawThiefButterfly), quais índices saem do bando
  // ambiente e onde/qual tamanho, inclinação e alpha de cada borboleta
  // desenhada por drawThiefButterfly. Devolve `{ states, hidden }`:
  //  - `states`: um estado de desenho por idx ativo ou em saída suave
  //    (`mode: 'active' | 'exit'`, `thief` = snapshot do slot para o ícone
  //    da bomba);
  //  - `hidden`: índices do bando ambiente que devem ser pulados enquanto a
  //    borboleta está ativa OU em saída (o bando só volta a desenhá-la
  //    quando a saída termina).
  // Alpha é sempre 1: a borboleta ambiente nunca some (voo contínuo) e cada
  // ativa sai/volta do bando deslizando da/para a posição ambiente atual.
  // Cada slot/índice do cenário tem a própria transição em `thiefVis.slots`,
  // então 1..4 borboletas podem estar ativas/saindo ao mesmo tempo.
  function thiefFrame(t, rect) {
    if (thiefVis.frameT === t && thiefVis.frameReady && thiefVis.frame) {
      return thiefVis.frame;
    }
    thiefVis.frameT = t;
    thiefVis.frameReady = true;
    const md = fx && fx.meadow;
    const portrait = vh > vw;
    const list = md ? (portrait ? (md.butterfliesPortrait || md.butterflies) : md.butterflies) : null;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const snap = S.snap;
    // Relógio das transições: anda com sceneT (pausa junto com o cenário;
    // as duas passadas do quadro compartilham o mesmo t e não avançam duas vezes).
    const dtS = thiefVis.clockT >= 0 && t >= thiefVis.clockT ? Math.min(0.12, t - thiefVis.clockT) : 0;
    thiefVis.clockT = t;
    thiefVis.clockMs += dtS * 1000;
    const ms = thiefVis.clockMs;
    const slots = thiefVis.slots;
    // Nova rodada (ou saiu da partida): cada slot ativo/saindo volta
    // suavemente à posição ambiente atual (nunca some de repente).
    const rk = snap && snap.phase === 'playing' ? String(snap.round) : '';
    if (thiefVis.roundKey !== rk) {
      thiefVis.roundKey = rk;
      for (const key in slots) {
        const sl = slots[key];
        const prevR = sl.state;
        if (sl.active) sl.active = false;
        if (sl.idx >= 0 && prevR && prevR.idx === sl.idx && Number.isFinite(prevR.x) && Number.isFinite(prevR.y)) {
          sl.exiting = true;
          sl.exitStart = ms;
          sl.exitFrom = { x: prevR.x, y: prevR.y };
          sl.thief = null;
        } else if (!sl.exiting) {
          delete slots[key];
          continue;
        }
        sl.lastT = -1;
      }
    }
    const nowMs = lastNow > 0 ? lastNow : (typeof performance !== 'undefined' ? performance.now() : 0);
    const validRect = !!(rect && rect.width > 0 && rect.height > 0);
    const active = validRect && list ? thiefStates() : [];
    const act = {};
    for (let i = 0; i < active.length; i++) act[active[i].idx | 0] = active[i];
    // Slots que saíram do snapshot: começa a saída suave do último ponto
    // desenhado até a posição ambiente atual do mesmo índice.
    for (const key in slots) {
      const sl = slots[key];
      const idx = sl.idx;
      if (act[idx]) continue;
      if (sl.active) {
        const prev = sl.state;
        sl.active = false;
        sl.exiting = idx >= 0;
        sl.exitStart = ms;
        sl.thief = null;
        if (prev && prev.idx === idx && Number.isFinite(prev.x) && Number.isFinite(prev.y)) {
          sl.exitFrom = { x: prev.x, y: prev.y };
        } else {
          const a0 = ambientButterflyAt(idx, t, list, rc);
          sl.exitFrom = a0 ? { x: a0.px, y: a0.py } : null;
        }
      }
      if (!sl.exiting) delete slots[key];
    }
    // Slots ativos no snapshot atual: cria o slot na primeira vez e, ao
    // (re)ativar, parte da última posição desenhada se estava em saída pelo
    // mesmo idx; senão, da posição ambiente atual do índice.
    for (const key in act) {
      const idx = key | 0;
      const th = act[key];
      let sl = slots[idx];
      if (!sl) {
        sl = slots[idx] = {
          idx,
          active: false,
          exiting: false,
          thief: null,
          joinStart: 0,
          joinFrom: null,
          joinFade: 1,
          exitStart: 0,
          exitFrom: null,
          exitFade: 1,
          state: null,
          lastX: 0,
          lastY: 0,
          lastT: -1,
        };
      }
      if (!sl.active) {
        let from = null;
        const prevR = sl.state;
        if (sl.exiting && prevR && prevR.idx === idx && Number.isFinite(prevR.x) && Number.isFinite(prevR.y)) {
          from = { x: prevR.x, y: prevR.y };
        } else {
          const a0 = ambientButterflyAt(idx, t, list, rc);
          if (a0) from = { x: a0.px, y: a0.py };
        }
        sl.active = true;
        sl.exiting = false;
        sl.joinStart = ms;
        sl.joinFrom = from;
      }
      sl.thief = th;
    }
    const states = [];
    const hidden = [];
    for (const key in slots) {
      const sl = slots[key];
      const idx = sl.idx;
      if (idx < 0) { delete slots[key]; continue; }
      let st = null;
      if (sl.active) {
        const th = sl.thief;
        if (th) {
          const lag = Math.max(0, Math.min(90, nowMs - (Number(S.snapAt) || nowMs)));
          const spd = th.phase === 'strike' ? THIEF_SPEED_STRIKE : th.phase === 'flee' ? THIEF_SPEED_FLEE : THIEF_SPEED_CRUISE;
          const gx = (Number(th.x) || 0) + (Number(th.vx) || 0) * spd * lag;
          const gy = (Number(th.y) || 0) + (Number(th.vy) || 0) * spd * lag;
          const tx = rect.left + (gx / THIEF_MAP_W) * rect.width;
          const ty = rect.top + (gy / THIEF_MAP_H) * rect.height;
          const jk = Math.max(0, Math.min(1, (ms - sl.joinStart) / Math.max(1, THIEF_JOIN_MS)));
          const je = jk * jk * (3 - 2 * jk);
          const from = sl.joinFrom || { x: tx, y: ty };
          st = {
            mode: 'active', idx,
            x: from.x + (tx - from.x) * je,
            y: from.y + (ty - from.y) * je,
            alpha: 1,
            joining: jk < 1,
            hover: Math.abs(Number(th.vx) || 0) + Math.abs(Number(th.vy) || 0) < 0.05,
            thief: th,
          };
        }
      } else if (sl.exiting) {
        const a = ambientButterflyAt(idx, t, list, rc);
        const ek = Math.max(0, Math.min(1, (ms - sl.exitStart) / Math.max(1, THIEF_EXIT_MS)));
        const ee = ek * ek * (3 - 2 * ek);
        const from = sl.exitFrom || (a ? { x: a.px, y: a.py } : { x: 0, y: 0 });
        if (ek >= 1) {
          // Saída concluída: o índice volta para o bando ambiente.
          sl.exiting = false;
          sl.state = null;
          delete slots[key];
          continue;
        }
        st = {
          mode: 'exit', idx,
          x: from.x + ((a ? a.px : from.x) - from.x) * ee,
          y: from.y + ((a ? a.py : from.y) - from.y) * ee,
          alpha: 1,
          joining: false,
          hover: false,
          thief: null,
        };
      }
      if (!st) {
        sl.state = null;
        if (!sl.active && !sl.exiting) delete slots[key];
        continue;
      }
      const a = ambientButterflyAt(st.idx, t, list, rc);
      st.def = a ? a.def : null;
      const ambSz = a ? a.sz : 0.05 * rc.h;
      // Tamanho: no prado é o porte ambiente; dentro do tabuleiro cai para
      // ~0,75 casa (≈36 px do mapa — um pouco maior que o personagem) e
      // nunca ultrapassa o porte ambiente. A mistura usa a distância até a
      // borda do tabuleiro em px do mapa (lerp suave em THIEF_SIZE_BLEND_PX).
      const arenaSz = Math.min(ambSz, (rect.width / THIEF_MAP_W) * THIEF_TILE * THIEF_ARENA_SCALE);
      let mk = 0;
      if (rect && rect.width > 0 && rect.height > 0) {
        const mx = ((st.x - rect.left) / rect.width) * THIEF_MAP_W;
        const my = ((st.y - rect.top) / rect.height) * THIEF_MAP_H;
        const inside = Math.min(mx, my, THIEF_MAP_W - mx, THIEF_MAP_H - my);
        mk = Math.max(0, Math.min(1, inside / THIEF_SIZE_BLEND_PX));
      }
      const me = mk * mk * (3 - 2 * mk);
      st.sz = ambSz + (arenaSz - ambSz) * me;
      // Direção/inclinação suave a partir do deslocamento real no quadro
      // (mesma pose das ambientes: espelha quando vai para a esquerda e
      // inclina proporcionalmente ao movimento vertical; pairando, só um
      // leve balanço). Cada slot guarda a própria última posição desenhada.
      let dx = 0, dy = 0;
      const hadPrev = sl.lastT >= 0 && sl.lastT !== t;
      if (hadPrev) { dx = st.x - sl.lastX; dy = st.y - sl.lastY; }
      const moving = hadPrev && (Math.abs(dx) + Math.abs(dy) > 0.05);
      if (moving) {
        st.tilt = Math.max(-0.5, Math.min(0.5, Math.atan2(dy, Math.abs(dx) + 0.6)));
        st.flip = dx < 0;
      } else {
        st.tilt = a ? a.tilt : 0;
        st.flip = a ? a.flip : false;
      }
      st.seed = a ? a.seed : st.idx * 2.399;
      // balanço/bob suave (pairando ou voando), em px de tela
      st.bob = Math.sin(t * 2.6 + st.idx * 1.7) * st.sz * (st.hover ? 0.07 : 0.035);
      st.sway = Math.sin(t * 1.9 + st.idx * 0.9) * st.sz * 0.025;
      if (sl.lastT !== t) {
        sl.lastX = st.x;
        sl.lastY = st.y;
        sl.lastT = t;
      }
      sl.state = st;
      states.push(st);
      hidden.push(idx);
    }
    thiefVis.frame = { states, hidden };
    return thiefVis.frame;
  }
  function drawThiefButterfly(t, rect) {
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
    const nowMs = lastNow > 0 ? lastNow : (typeof performance !== 'undefined' ? performance.now() : 0);
    const snap = S.snap;
    const toScr = (px, py) => [rect.left + (px / THIEF_MAP_W) * rect.width, rect.top + (py / THIEF_MAP_H) * rect.height];
    // Novos fx da borboleta (o array `fx` do snapshot é trocado a cada estado).
    if (thiefFxSnap !== snap) {
      thiefFxSnap = snap;
      const list = snap && Array.isArray(snap.fx) ? snap.fx : [];
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (!f || (f.k !== 'thiefSteal' && f.k !== 'thiefDrop' && f.k !== 'thiefDie')) continue;
        let px = Number(f.bx);
        let py = Number(f.by);
        if (f.k !== 'thiefDie') {
          px = Number.isFinite(f.ex) ? f.ex : (Number(f.x) + 0.5) * THIEF_TILE;
          py = Number.isFinite(f.ey) ? f.ey : (Number(f.y) + 0.5) * THIEF_TILE;
        }
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        thiefPulses.push({
          k: f.k, px, py, at: nowMs,
          dur: f.k === 'thiefDie' ? 680 : f.k === 'thiefDrop' ? 560 : 440,
          salt: (thiefPulses.length * 1.37) % 6.28,
        });
        if (thiefPulses.length > 24) thiefPulses.shift();
      }
    }
    const u = Math.max(0.55, Math.min(1.5, rect.width / 680));
    // Pulsos de roubo/largada/morte (independem do estado ativo: a morte
    // acontece quando a borboleta já voltou a idle).
    for (let i = thiefPulses.length - 1; i >= 0; i--) {
      const p = thiefPulses[i];
      const age = nowMs - p.at;
      if (age < 0 || age >= p.dur) {
        if (age >= p.dur) thiefPulses.splice(i, 1);
        continue;
      }
      const k = age / p.dur;
      const e = 1 - (1 - k) * (1 - k);
      const [x, y] = toScr(p.px, p.py);
      c.save();
      if (p.k === 'thiefDie') {
        c.globalAlpha = 0.7 * (1 - k);
        c.fillStyle = 'rgba(236, 236, 228, 0.9)';
        for (let j = 0; j < 5; j++) {
          const a = p.salt + j * 1.257;
          const d = (10 + 26 * e) * u;
          c.beginPath();
          c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d - 6 * k * u, (5 + 4 * (j % 2)) * u * (1 - 0.4 * k), 0, Math.PI * 2);
          c.fill();
        }
      } else {
        const gold = p.k === 'thiefDrop' ? '255, 244, 200' : '255, 214, 102';
        c.globalAlpha = 0.85 * (1 - k);
        c.strokeStyle = 'rgba(' + gold + ', 1)';
        c.lineWidth = (2.4 - 1.2 * k) * u;
        c.beginPath();
        c.arc(x, y, (8 + 30 * e) * u, 0, Math.PI * 2);
        c.stroke();
        for (let j = 0; j < 4; j++) {
          const a = p.salt + j * 1.571 + k * 1.8;
          const d = (6 + 22 * e) * u;
          c.fillStyle = 'rgba(' + gold + ', 0.9)';
          c.beginPath();
          c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, (2.6 - 1.4 * k) * u, 0, Math.PI * 2);
          c.fill();
        }
      }
      c.restore();
    }
    // Todas as borboletas do evento neste quadro (1..4 ativas + as que
    // ainda estão em saída suave): cada uma desenha a si mesma e o próprio
    // ícone da bomba, se estiver carregando.
    const states = thiefFrame(t, rect).states || [];
    if (!states.length) return;
    const sheet = spr('butterfly');
    const frames = 6;
    for (let n = 0; n < states.length; n++) {
      const st = states[n];
      if (!st || !(st.idx >= 0) || !Number.isFinite(st.x) || !Number.isFinite(st.y)) continue;
      const sz = st.sz;
      const idx = st.idx;
      const alpha = Math.max(0, Math.min(1, st.alpha));
      if (alpha > 0.01) {
        const px = st.x + st.sway;
        const py = st.y + st.bob;
        if (px > -sz && px < vw + sz && py > -sz && py < vh + sz) {
          // Mesma pose das borboletas ambientes: inclina pelo voo, espelha
          // quando vai para a esquerda e bate as asas no mesmo ritmo.
          const tilt = st.tilt + Math.sin(t * 0.9 + st.seed) * 0.1;
          c.save();
          c.globalAlpha = alpha;
          c.translate(px, py);
          c.rotate(tilt);
          if (st.flip) c.scale(-1, 1);
          if (sheet) {
            const art = tintedSheet(sheet, st.def && st.def.filter);
            const fw = sheet.width / frames;
            const fps = 13 + (idx % 3) * 2;
            const fi = ((Math.floor(t * fps + idx * 2) % frames) + frames) % frames;
            c.drawImage(art, fi * fw, 0, fw, sheet.height, -sz / 2, -sz / 2, sz, sz);
          } else {
            const flap = Math.abs(Math.sin(t * (9 + (idx % 3) * 1.5) + idx));
            const s = sz * 0.18;
            c.fillStyle = idx % 3 === 0 ? 'rgba(255, 209, 102, 0.9)' : idx % 3 === 1 ? 'rgba(140, 214, 255, 0.9)' : 'rgba(214, 178, 255, 0.9)';
            c.beginPath();
            c.ellipse(-s * 0.55, 0, s * (0.35 + 0.5 * flap), s * 0.62, -0.5, 0, Math.PI * 2);
            c.fill();
            c.beginPath();
            c.ellipse(s * 0.55, 0, s * (0.35 + 0.5 * flap), s * 0.62, 0.5, 0, Math.PI * 2);
            c.fill();
            c.fillStyle = 'rgba(40, 34, 28, 0.75)';
            c.fillRect(-0.8, -s * 0.5, 1.6, s);
          }
          c.restore();
        }
      }
      // Ícone da bomba roubada (só enquanto ativa e carregando): pendurado
      // abaixo do corpo, proporcional ao tamanho da borboleta em qualquer
      // viewport, com a cor do personagem dono e o pavio pausado aceso.
      // É o snapshot do próprio slot (`st.thief`), então cada borboleta
      // carregando tem o seu ícone (duas carregando = dois ícones).
      const th = st.thief;
      if (st.mode === 'active' && th && th.carrying && th.bomb) {
        const ch = typeof th.bomb.char === 'string' ? th.bomb.char : 'robo';
        const rgb = THIEF_CHAR_RGB[ch] || THIEF_CHAR_RGB.robo;
        const r = Math.max(3.2, sz * 0.36);
        const bx = st.x + st.sway + Math.sin(t * 7 + idx) * sz * 0.06;
        const by = st.y + st.bob + sz * 0.52 + Math.cos(t * 9 + idx) * sz * 0.05;
        c.save();
        c.globalAlpha = 0.95;
        c.fillStyle = 'rgba(22, 26, 40, 0.96)';
        c.beginPath();
        c.arc(bx, by, r, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = 'rgba(' + rgb + ', 0.95)';
        c.lineWidth = Math.max(1.2, r * 0.22);
        c.stroke();
        c.fillStyle = 'rgba(255, 255, 255, 0.55)';
        c.beginPath();
        c.ellipse(bx - r * 0.32, by - r * 0.36, r * 0.28, r * 0.17, -0.6, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = 'rgba(' + rgb + ', 0.95)';
        c.lineWidth = Math.max(1.2, r * 0.24);
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(bx + r * 0.22, by - r * 0.9);
        c.quadraticCurveTo(bx + r * 0.6, by - r * 1.45, bx + r * 0.95, by - r * 1.05);
        c.stroke();
        const spark = 0.6 + 0.4 * Math.sin(t * 14 + idx);
        c.fillStyle = 'rgba(255, 224, 130, ' + (0.65 + 0.35 * spark).toFixed(3) + ')';
        c.beginPath();
        c.arc(bx + r * 0.95, by - r * 1.05, r * (0.2 + 0.12 * spark), 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
    }
  }
  // =========================================================================
  // FX do mapa — raios de sol, rajada de vento e camada aérea
  // drawSunRays, alvos da rajada, frontRect, withAirCtx e drawMeadow.
  // =========================================================================
  // Raios de sol animados (fx.sun): o JPG guarda só o disco/halo do sol
  // (paint_sky); o leque de feixes é desenhado aditivamente num buffer
  // próprio, recortado pelo céu (alfa desvanecido antes da linha das
  // colinas, fade em v da arte) e composto com 'lighter'. Cada feixe
  // [ângulo, sigma, amplitude] (ray em fx.sun.wide/portrait, mesmo sorteio
  // do antigo god_rays) oscila de ângulo, largura e brilho; o leque inteiro
  // balança devagar e o halo do sol pulsa. `frozen` (prefers-reduced-motion)
  // desenha o leque parado na fase zero, como os raios que eram pintados.
  // Perfil gaussiano exp(-(d/σ)²) aproximado por camadas de cunhas
  // concêntricas com pesos decrescentes (sem blur/custo de filtro).
  const SUN_STEPS = [0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.45, 1.75, 2.1, 2.5, 3.0, 3.6];
  const SUN_W = SUN_STEPS.map((s, i) => Math.exp(-(i ? SUN_STEPS[i - 1] * SUN_STEPS[i - 1] : 0)) - Math.exp(-s * s));
  let sunBuf = null, sunCtx = null;
  // Cache do leque de sol: o buffer offscreen é renderizado a 1/4 dos pixels
  // (feixes são gradientes suaves; o upscaling bilinear é indistinguível e
  // corta ~16× o preenchimento) e só é reconstruído a cada 2 quadros pintados
  // (~15 Hz com o prado a ~30 fps) ou quando a geometria/cor muda; os
  // gradientes só são recriados junto com a geometria. O leque é lento
  // (oscilações < 0,6 rad/s), então o ritmo menor fica visualmente igual.
  const SUN_DS = 4;
  let sunNo = 0, sunDrawnNo = -1, sunKey = '', sunGradKey = '';
  let sunRayGrad = null, sunHaloGrad = null;
  function drawSunRays(t, frozen) {
    const sun = fx && fx.sun;
    if (!sun) return;
    const portrait = vh > vw;
    const a = portrait ? sun.portrait : sun.wide;
    if (!a || !Array.isArray(a.rays) || !a.rays.length) return;
    const rc = coverRect(portrait ? 9 / 16 : 2048 / 864);
    const sx = rc.x + a.x * rc.w, sy = rc.y + a.y * rc.h;
    const L = a.len * rc.h;
    if (!(L > 8)) return;
    const tt = frozen ? 0 : t;
    const col = Array.isArray(sun.color) ? sun.color : [255, 208, 138];
    const cr = Math.max(0, Math.min(255, Math.round(col[0])));
    const cg = Math.max(0, Math.min(255, Math.round(col[1])));
    const cb = Math.max(0, Math.min(255, Math.round(col[2])));
    const rgba = (al) => 'rgba(' + cr + ',' + cg + ',' + cb + ',' + al.toFixed(4) + ')';
    // Rajada de Vento: o leque segue `t` (sceneT), que acelera junto com o
    // cenário, e ainda fica um pouco mais brilhante.
    const strength = (Number.isFinite(sun.strength) ? sun.strength : 0.25) * (1 + 0.3 * gustK);
    // O leque só existe no céu: o buffer é recortado na altura do sol e
    // desvanecido em alfa antes da linha das colinas (fade em v da arte).
    const fade = Array.isArray(a.fade) ? a.fade : [0.25, 0.36];
    const hy0 = rc.y + fade[0] * rc.h, hy1 = rc.y + fade[1] * rc.h;
    const bx0 = Math.max(0, Math.floor(sx - L * 1.06));
    const by0 = Math.max(0, Math.floor(sy - L * 0.16));
    const bx1 = Math.min(vw, Math.ceil(sx + L * 1.06));
    const by1 = Math.min(vh, Math.ceil(Math.min(hy1, sy + L * 1.07)));
    const bw = bx1 - bx0, bh = by1 - by0;
    if (bw <= 2 || bh <= 2) return;
    if (!sunBuf) {
      sunBuf = document.createElement('canvas');
      sunCtx = sunBuf.getContext('2d');
      sunGradKey = '';
      sunKey = '';
    }
    const sw = Math.max(2, Math.ceil(bw / SUN_DS));
    const sh = Math.max(2, Math.ceil(bh / SUN_DS));
    const resize = sunBuf.width !== sw || sunBuf.height !== sh;
    if (resize) { sunBuf.width = sw; sunBuf.height = sh; }
    const px = (sx - bx0) / SUN_DS, py = (sy - by0) / SUN_DS;
    const R = (L * 1.05) / SUN_DS;
    // halo quente do sol: pulsa devagar (o disco em si continua no JPG)
    const hr = ((Number.isFinite(a.r) ? a.r : 1) * 0.26 * rc.h) / SUN_DS;
    const key = [sw, sh, frozen ? 1 : 0, bx0, by0, sx, sy, L, cr, cg, cb, hy0, hy1].join('|');
    sunNo++;
    if (resize || key !== sunKey || (!frozen && sunNo - sunDrawnNo >= 2)) {
      sunDrawnNo = sunNo;
      sunKey = key;
      const b = sunCtx;
      b.setTransform(1, 0, 0, 1, 0, 0);
      b.globalAlpha = 1;
      b.globalCompositeOperation = 'source-over';
      b.clearRect(0, 0, sw, sh);
      b.globalCompositeOperation = 'lighter';
      // perfil radial de um feixe (near * fall * fade do antigo god_rays)
      const gKey = [px, py, R, hr, cr, cg, cb].join('|');
      if (gKey !== sunGradKey) {
        sunGradKey = gKey;
        const grad = b.createRadialGradient(px, py, 0, px, py, R);
        const prof = [[0, 0], [0.0381, 0.0827], [0.1238, 0.812], [0.2381, 0.6567], [0.4, 0.5],
          [0.6286, 0.3628], [0.8095, 0.1522], [0.9524, 0.0114], [1, 0]];
        for (let i = 0; i < prof.length; i++) grad.addColorStop(prof[i][0], rgba(prof[i][1]));
        sunRayGrad = grad;
        if (hr > 1) {
          // gradiente fixo do halo; a pulsação entra por globalAlpha
          const hg = b.createRadialGradient(px, py, 0, px, py, hr);
          hg.addColorStop(0, 'rgba(255, 240, 204, 1)');
          hg.addColorStop(0.42, rgba(0.42));
          hg.addColorStop(1, rgba(0));
          sunHaloGrad = hg;
        } else {
          sunHaloGrad = null;
        }
      }
      if (sunHaloGrad && hr > 1) {
        const ha = (Number.isFinite(sun.glow) ? sun.glow : 0.11) * (0.72 + 0.28 * Math.sin(tt * 0.9 + 1.1));
        b.globalAlpha = Math.max(0, Math.min(1, ha));
        b.fillStyle = sunHaloGrad;
        b.beginPath();
        b.arc(px, py, hr, 0, Math.PI * 2);
        b.fill();
      }
      // feixes: cada raio (ângulo, sigma, amplitude) oscila e cintila; o leque
      // inteiro balança devagar em torno do sol.
      const fan = 0.032 * Math.sin(tt * 0.21 + 0.6) + 0.012 * Math.sin(tt * 0.47 + 1.7);
      const breathe = 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(tt * 0.33 + 0.4));
      const rays = a.rays;
      b.fillStyle = sunRayGrad;
      for (let i = 0; i < rays.length; i++) {
        const ray = rays[i];
        if (!Array.isArray(ray) || ray.length < 3) continue;
        const ang = ray[0] + fan + 0.014 * Math.sin(tt * (0.31 + 0.05 * (i % 4)) + i * 1.9);
        const wd = ray[1] * (0.82 + 0.30 * (0.5 + 0.5 * Math.sin(tt * (0.43 + 0.07 * (i % 5)) + i * 2.3)));
        const amp = ray[2] * (0.70 + 0.30 * (0.5 + 0.5 * Math.sin(tt * (0.52 + 0.09 * (i % 4)) + i * 1.3))) * breathe;
        if (!(amp > 0.001) || !(wd > 0.0005)) continue;
        for (let s = 0; s < SUN_STEPS.length; s++) {
          const half = wd * SUN_STEPS[s];
          b.globalAlpha = Math.min(1, amp * strength * SUN_W[s]);
          b.beginPath();
          b.moveTo(px, py);
          b.arc(px, py, R, ang - half, ang + half);
          b.closePath();
          b.fill();
        }
      }
      // desvanece o buffer antes da linha das colinas (destination-out)
      b.globalAlpha = 1;
      b.globalCompositeOperation = 'destination-out';
      const fg = b.createLinearGradient(0, (hy0 - by0) / SUN_DS, 0, (hy1 - by0) / SUN_DS);
      fg.addColorStop(0, 'rgba(0,0,0,0)');
      fg.addColorStop(1, 'rgba(0,0,0,1)');
      b.fillStyle = fg;
      b.fillRect(0, 0, sw, sh);
      b.globalCompositeOperation = 'source-over';
    }
    // compõe aditivo no #mapFx (acende o céu sem cobrir a arena)
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.drawImage(sunBuf, bx0, by0, bw, bh);
    c.restore();
  }
  // Alvo (0..1) da intensidade da POSE da Rajada de Vento no instante `now`,
  // lido do snapshot atual (`event.gust.active/left/durationMs/power`): usa o
  // mesmo envelope suave do empurrão (gustEnvelope: rampa de até 0,9 s na
  // entrada e na saída) para inclinar flores/riscos e reforçar o sol.
  function meadowGustTarget(now) {
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    const g = ev && ev.gust;
    if (!g || !g.active || !(g.speed > 0)) return 0;
    const elapsed = Math.max(0, now - S.snapAt);
    const rem = (g.left || 0) - elapsed;
    if (rem <= 0) return 0;
    const dur = g.durationMs || 3000;
    const age = Math.max(0, dur - rem);
    return gustEnv(age, dur) * (0.6 + 0.4 * (Number(g.power) || 0));
  }
  // Alvo (0..1) da ACELERAÇÃO do cenário na Rajada de Vento. A rampa começa
  // GUST_SCENE_LEAD_MS antes do início da próxima rajada (lida de `gust.in`
  // enquanto ela não está ativa), fica em 1 durante a rajada e cai ao longo
  // de GUST_SCENE_RELEASE_MS depois do fim. `gustFoot` guarda o início/fim da
  // última rajada ativa para a rampa de retorno continuar mesmo depois que o
  // snapshot a marca como inativa (e `in` já aponta para a próxima).
  function meadowGustSceneTarget(now) {
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    // Independe de `ev.kind`: em Campos Gramados o evento é uma lista e
    // `ev.gust` coexiste com `ev.thief` (presente = Rajada declarada).
    const g = ev && ev.gust ? ev.gust : null;
    const roundKey = g ? String(snap.round) : '';
    if (roundKey !== gustFootRound) {
      gustFootRound = roundKey;
      gustFoot = null;
    }
    if (!g) return 0;
    const release = RULES && Number.isFinite(RULES.GUST_SCENE_RELEASE_MS) ? RULES.GUST_SCENE_RELEASE_MS : 2000;
    const elapsed = Math.max(0, now - S.snapAt);
    let pre = 0;
    let active = 0;
    let tail = 0;
    if (g.active) {
      const dur = Math.max(1, g.durationMs || 3000);
      const endAt = S.snapAt + Math.max(0, g.left || 0);
      const startAt = endAt - dur;
      if (!gustFoot || Math.abs(gustFoot.endAt - endAt) > 500) gustFoot = { startAt, endAt };
      active = gustSceneEnv(now, gustFoot.startAt, gustFoot.endAt);
    } else {
      if (!gustFoot || now > gustFoot.endAt + release) gustFoot = null;
      if (g.in != null) {
        const nextStartAt = S.snapAt + Math.max(0, Number(g.in) || 0);
        // Se o snapshot ainda não virou "active" e o início já chegou,
        // segura no pico (t = nextStartAt) em vez de cair para 1×.
        pre = gustSceneEnv(Math.min(now, nextStartAt), nextStartAt, nextStartAt);
      }
      if (gustFoot) tail = gustSceneEnv(now, gustFoot.startAt, gustFoot.endAt);
    }
    return Math.max(pre, active, tail);
  }
  // Retângulo CSS do #arenaFront na viewport (origem das coordenadas de tela
  // no canvas da frente) ou null se o canvas não estiver visível/medido.
  function frontRect() {
    if (!frontCv || !frontC) return null;
    if (frontRectVal) return frontRectVal;
    const r = frontCv.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) return null;
    return r;
  }
  // Executa `fn` com `c` apontando para o canvas da frente (sobre a arena,
  // coordenadas de tela deslocadas pela origem do #arenaFront e recortadas
  // nele) ou para o #mapFx recortado FORA do retângulo da arena — assim os
  // efeitos aéreos atravessam a arena sem duplicar fora dela.
  function withAirCtx(front, rect, fn) {
    if (!rect) return;
    const g = front ? frontC : c;
    if (!g) return;
    g.save();
    if (front) {
      g.setTransform(frontScale, 0, 0, frontScale, -rect.left * frontScale, -rect.top * frontScale);
    } else {
      g.beginPath();
      g.rect(0, 0, vw, vh);
      g.rect(rect.left, rect.top, rect.width, rect.height);
      g.clip('evenodd');
    }
    const prev = c;
    c = g;
    try { fn(); } finally { c = prev; }
    g.restore();
  }
  function drawMeadow(dt, frozen) {
    if (!(fx && fx.meadow)) return;
    const rect = !frozen ? frontRect() : null;
    if (!frozen) {
      // O relógio do cenário é multiplicado por `sceneRate` (1×..pico):
      // a Rajada de Vento acelera suavemente todas as animações do cenário
      // (vento, pétalas, pólen, borboletas, flores, bandeirola e sol).
      sceneT += dt * 0.001 * sceneRate;
      withAirCtx(false, rect, () => drawWindLines(sceneT));
      withAirCtx(true, rect, () => drawWindLines(sceneT));
    }
    drawSunRays(sceneT, frozen);
    drawWindmillFlag(sceneT, frozen);
    drawSway(sceneT, frozen);
    if (frozen) {
      // Movimento reduzido: sem partículas/vento; limpa a camada da frente.
      clearFront();
      return;
    }
    const particles = () => {
      drawPetals(sceneT);
      drawPollen(sceneT);
      drawButterflies(sceneT);
      drawThiefButterfly(sceneT, rect);
    };
    withAirCtx(false, rect, particles);
    withAirCtx(true, rect, particles);
  }
  // =========================================================================
  // FX do mapa — laço principal (frame), API pública MapFx e utilitários
  // MapFx.frame, strokeGemBolt e randomPid.
  // =========================================================================
  function fxFrame(now) {
    const hasGem = !!(fx && fx.gem);
    const hasWindmill = !!(fx && fx.windmill);
    const hasMeadow = !!(fx && fx.meadow);
    const hasLab = !!(fx && fx.lab);
    if (!hasGem && !hasWindmill && !hasMeadow && !hasLab) return clear();
    if (S.screen !== 'game') return clear();
    if (typeof document !== 'undefined') {
      // Aba oculta ou overlay de fim de rodada: congela sem avançar o relógio
      // das órbitas (retoma de onde parou). O .map-fx é fixo cobrindo a
      // viewport, então não precisa de getBoundingClientRect por quadro.
      if (document.hidden) { lastNow = 0; return; }
      if (!cv) cv = $('mapFx');
      // v1.12: estado de modal/overlay em cache (uiCover, MutationObserver)
      // em vez de querySelector/getElementById a cada tick.
      if (uiCover.modal) {
        // O moinho e o cenário fazem parte do fundo: congelam em vez de sumir.
        if (!hasGem && hasWindmill) { lastNow = 0; return; }
        if (!hasGem && hasMeadow) { lastNow = 0; return; }
        if (!hasGem && hasLab) { lastNow = 0; return; }
        return clear();
      }
      if (!uiCover.overlayHidden) { lastNow = 0; return; }
    }
    if (reduceMotion) {
      // Movimento reduzido: sem giro e sem partículas; o rotor, as flores e o
      // laboratório ficam parados na pose neutra da arte (a rajada e a nevasca
      // não animam nada; o véu de escuridão/luz do laboratório continua).
      if (hasGem || (!hasWindmill && !hasMeadow && !hasLab)) return clear();
      if (!ensure()) return;
      cleared = false;
      gustK = 0;
      gustFoot = null;
      gustFootRound = '';
      gustSceneBoost = 0;
      sceneRate = 1;
      gustRotorRate = 1;
      c.clearRect(0, 0, vw, vh);
      if (hasMeadow || hasLab) clearFront();
      if (hasWindmill) drawWindmill(0, true);
      if (hasMeadow) drawMeadow(0, true);
      if (hasLab) drawLab(now, 0, true);
      return;
    }
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    // Ritmo da gema principal (Arena Voltaica): estado medido a cada frame,
    // antes de qualquer trava (descarga e janela quente por `rem`).
    const gemPace = hasGem ? gemPaceInfo(now, ev, S.snapAt, strikeAt) : null;
    // Medição leve de carga (prado de Campos Gramados e Arena Voltaica): EMA
    // do intervalo entre rAFs. Se não sustentar ~48 fps por ~1,2 s, cai para o
    // tier leve (menos pixels e ritmo ~20–24 fps na ociosidade/morna da gema);
    // volta após ~6 s estáveis. A janela quente/descarga da gema nunca é
    // travada e o moinho sem gema fica fora do tier.
    if (hasMeadow || hasGem || hasLab) {
      if (lastFxCall > 0) {
        const gap = now - lastFxCall;
        if (gap > 4 && gap < 350) {
          const g = Math.min(gap, 100);
          frameEma += (g - frameEma) * 0.06;
          if (frameEma > 21) {
            slowAcc += g;
            calmAcc = 0;
          } else if (frameEma < 18.5) {
            calmAcc += g;
            slowAcc = Math.max(0, slowAcc - g * 0.5);
          }
          if (slowAcc > 1200 && fxLoadTier === 0) {
            fxLoadTier = 1;
            slowAcc = 0;
            calmAcc = 0;
            layoutDirty = true;
            lastPaint = 0;
          } else if (fxLoadTier === 1 && calmAcc > 6000) {
            // v1.10: no toque o tier leve é permanente (economia de bateria);
            // no desktop volta ao tier cheio após ~6 s estáveis.
            if (mobileFx()) {
              calmAcc = 0;
            } else {
              fxLoadTier = 0;
              slowAcc = 0;
              calmAcc = 0;
              layoutDirty = true;
              lastPaint = 0;
            }
          }
        }
      }
      lastFxCall = now;
    } else {
      lastFxCall = 0;
      slowAcc = 0;
      calmAcc = 0;
    }
    // Ritmo: Campos Gramados (prado) a ~30 fps (tier leve 42 ms); Arena
    // Voltaica a ~30 fps na ociosidade/carga morna (tier leve 42 ms) e sem
    // trava na janela quente/descarga (gemPace.hot). O tabuleiro e o HUD
    // continuam a cada quadro.
    if ((hasMeadow || hasLab) && !hasGem) {
      const pace = fxLoadTier ? FX_LOW_PACE : FX_MEADOW_PACE;
      if (lastPaint > 0 && now - lastPaint < pace) return;
    } else if (hasGem && !gemPace.hot) {
      const pace = fxLoadTier ? FX_LOW_PACE : FX_MEADOW_PACE;
      if (lastPaint > 0 && now - lastPaint < pace) return;
    } else if (hasGem) {
      // v1.10: a janela quente/descarga da gema também tem piso de ritmo:
      // no tier cheio acompanha o cap de 60 fps do loop (15 ms); no tier
      // leve desenha a cada FX_LOW_PACE (≈24 fps) em vez de todo quadro.
      const hotPace = fxLoadTier ? FX_LOW_PACE : FX_GEM_HOT_PACE;
      if (lastPaint > 0 && now - lastPaint < hotPace) return;
    }
    if (!ensure()) return;
    lastPaint = now;
    cleared = false;
    c.clearRect(0, 0, vw, vh);
    if (hasMeadow || hasLab) clearFront();

    // dt limitado: retomar depois de pausa/aba oculta não dá salto nos anéis.
    let dt = lastNow > 0 ? now - lastNow : 16.7;
    if (!(dt > 0)) dt = 16.7;
    if (dt > 50) dt = 50;
    lastNow = now;

    // Rajada de Vento (Campos Gramados): `gustK` é a pose/brilho suavizado
    // por dt; `sceneRate` é a aceleração do cenário (rampa de 2 s antes,
    // pico durante a rajada e retorno em 2 s depois), aplicada ao relógio do
    // cenário; `gustRotorRate` segue a mesma rampa com pico próprio bem maior
    // no rotor do moinho (GUST_ROTOR_PEAK) — a arena e os jogadores não mudam.
    const meadowFx = hasMeadow || hasWindmill;
    const gTarget = meadowFx ? meadowGustTarget(now) : 0;
    gustK += (gTarget - gustK) * (1 - Math.exp(-dt / 120));
    if (gustK < 0.002) gustK = 0;
    gustSceneBoost = meadowFx ? meadowGustSceneTarget(now) : 0;
    sceneRate = 1 + (gustScenePeak() - 1) * gustSceneBoost;
    gustRotorRate = 1 + (GUST_ROTOR_PEAK - 1) * gustSceneBoost;

    if (hasMeadow) drawMeadow(dt, false);
    if (hasWindmill) drawWindmill(dt, false);
    if (hasLab) drawLab(now, dt, false);
    if (!hasGem) return;

    const gem = fx.gem;
    const a = gemAnchor(gem, arenaRectCache);
    // Rodada nova (muda o número da rodada ou entra/sai de 'playing'): reinicia
    // o agendamento das gemas secundárias; snapshots da mesma rodada (20 Hz,
    // S.snapAt renova a cada um, e o mapa muda a cada tijolo explodido) não
    // reiniciam nada.
    const roundKey = snap && snap.phase === 'playing' ? String(snap.round) : '';
    if (roundKey !== lastRoundKey) {
      lastRoundKey = roundKey;
      for (let i = 0; i < gems.length; i++) {
        const g = gems[i];
        const evd = Array.isArray(g.def.ev) ? g.def.ev : [4, 16, 5];
        g.mode = 'idle'; g.charge = 0; g.disAt = -1e9;
        g.nextAt = now + ((Number(evd[0]) || 4) + i * 1.1) * 1000;
      }
    }
    // 0) Destroços flutuantes + gemas secundárias (só visuais: não disparam
    // evento do servidor nem miram casas; pausam junto com o resto do
    // MapFx). v1.11: desenhados direto no #mapFx, no mesmo ritmo e na mesma
    // resolução da gema principal — sem canvas offscreen nem recomposição.
    drawDebris(now);
    drawSecondaryGems(now, dt, ev, !!ev);
    // v1.8: a gema carrega enquanto há marcação pendente do raio (fila
    // `strikes.pending`); a mais antiga manda no carregamento.
    let target = 0;
    if (gemPace.pending) {
      const warnMs = ev.strikes.warnMs || (RULES ? RULES.BOLT_WARN_MS : 2000);
      target = Math.max(0, Math.min(1, 1 - gemPace.rem / Math.max(1, warnMs)));
    }
    charge += (target - charge) * (1 - Math.exp(-dt / 120));
    if (charge < 0.002) charge = 0;

    const pulse = 0.5 + 0.5 * Math.sin(now * 0.0022);
    const sinceStrike = gemPace.sinceStrike;
    const flash = sinceStrike >= 0 && sinceStrike < GEM_FLASH_MS ? 1 - sinceStrike / GEM_FLASH_MS : 0;
    // Descarga: energia que acelera os anéis (pico no impacto, decai até 900 ms)
    // e clarão branco (bem mais curto) que clareia gema/halo.
    const disLeft = sinceStrike >= 0 && sinceStrike < GEM_DISCHARGE_MS ? 1 - sinceStrike / GEM_DISCHARGE_MS : 0;
    const disK = Math.pow(disLeft, 1.5);
    const whiteK = Math.pow(disLeft, 3.2);
    const boost = 0.6 * charge + 0.9 * disK;
    const spin = 1 + 1.4 * charge + 3.0 * disK;
    for (let i = 0; i < RINGS.length; i++) orbitPhase[i] += dt * RINGS[i].speed * spin;
    const glowRgb = hexToRgb(gem.glow || '#a77bff');
    const coreRgb = hexToRgb(gem.color || '#ffb23e');

    // 1) Metade de trás dos anéis orbitais (atrás da gema).
    drawOrbit(c, a, false, orbitPhase, boost, coreRgb, glowRgb);

    // 2) Halo aditivo da gema + clarão branco da descarga.
    const gr = a.r * (1.55 + 0.2 * pulse + 0.9 * charge * charge + 0.9 * flash + 1.0 * disK);
    c.save();
    c.globalCompositeOperation = 'lighter';
    const grad = c.createRadialGradient(a.x, a.y, 0, a.x, a.y, gr);
    grad.addColorStop(0, rgba(coreRgb, 0.30 + 0.18 * pulse + 0.34 * charge + 0.36 * flash + 0.30 * whiteK));
    grad.addColorStop(0.45, rgba(glowRgb, 0.14 + 0.09 * pulse + 0.30 * charge + 0.28 * flash + 0.30 * whiteK));
    grad.addColorStop(1, rgba(glowRgb, 0));
    c.fillStyle = grad;
    c.beginPath();
    c.arc(a.x, a.y, gr, 0, Math.PI * 2);
    c.fill();
    if (whiteK > 0.012) {
      const wr = a.r * (2.2 + 2.8 * (1 - whiteK));
      const wg = c.createRadialGradient(a.x, a.y, 0, a.x, a.y, wr);
      wg.addColorStop(0, `rgba(255, 255, 255, ${(0.85 * whiteK).toFixed(3)})`);
      wg.addColorStop(0.38, `rgba(255, 250, 240, ${(0.48 * whiteK).toFixed(3)})`);
      wg.addColorStop(1, 'rgba(255, 245, 230, 0)');
      c.fillStyle = wg;
      c.beginPath();
      c.arc(a.x, a.y, wr, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();

    // 3) Gema: sprites dedicados por estado (descarga > carga > ociosa),
    // com fallback no losango âmbar procedural se a imagem não carregou.
    const idleSpr = FxSprites.get('gemIdle');
    const chargeSpr = FxSprites.get('gemCharge');
    const disSpr = FxSprites.get('gemDischarge');
    const charging = target > 0.001 || charge > 0.05;
    let spr = null, cols = 1, fi = 0;
    if (sinceStrike >= 0 && sinceStrike < GEM_DISCHARGE_MS && disSpr) {
      spr = disSpr; cols = 12;
      fi = Math.min(11, Math.max(0, Math.round((sinceStrike / GEM_DISCHARGE_MS) * 11)));
    } else if (charging && chargeSpr) {
      spr = chargeSpr; cols = 16;
      fi = Math.max(0, Math.min(15, Math.round(charge * 15)));
    } else if (idleSpr) {
      spr = idleSpr; cols = 12;
      fi = Math.floor(now / 90) % 12;
    }
    if (spr) {
      const fw = spr.width / cols;
      const sz = a.r * 3.15 * (1 + 0.07 * charge + 0.09 * disK);
      c.save();
      c.globalCompositeOperation = 'source-over';
      c.drawImage(spr, fi * fw, 0, fw, spr.height, a.x - sz / 2, a.y - sz / 2, sz, sz);
      c.restore();
    } else {
      // Núcleo âmbar pulsante (diamante) — dá vida à gema da arte.
      const coreR = a.r * (0.34 + 0.05 * pulse + 0.09 * charge + 0.06 * disK);
      const body = mixRgb(coreRgb, [255, 250, 236], Math.min(1, 0.55 * charge + 0.9 * whiteK));
      c.save();
      c.translate(a.x, a.y);
      c.rotate(Math.PI / 4 + Math.sin(now * 0.0013) * 0.12);
      c.fillStyle = rgba(body, 0.38 + 0.16 * pulse + 0.30 * charge + 0.35 * whiteK);
      c.fillRect(-coreR, -coreR, coreR * 2, coreR * 2);
      c.fillStyle = rgba(mixRgb(body, [255, 255, 255], 0.55), 0.24 + 0.18 * pulse + 0.35 * charge + 0.40 * whiteK);
      c.fillRect(-coreR * 0.42, -coreR * 0.42, coreR * 0.84, coreR * 0.84);
      c.restore();
    }

    // 4) Metade da frente dos anéis (por cima da gema) — o "abraço" orbital.
    drawOrbit(c, a, true, orbitPhase, boost, coreRgb, glowRgb);

    c.save();
    c.globalCompositeOperation = 'lighter';

    // 5) Arcos elétricos orbitando a gema: mais numerosos/fortes na carga e
    // acompanham a velocidade das órbitas (fase integrada, sem saltos).
    const arcCount = 3 + Math.round(charge * 3);
    c.lineCap = 'round';
    for (let i = 0; i < arcCount; i++) {
      const ang = ((i % 2 ? -orbitPhase[1] : orbitPhase[0]) * 1.7) * (0.82 + i * 0.2) + i * 2.1;
      const r0 = a.r * (0.74 + 0.25 * (i % 2));
      const r1 = r0 + a.r * (0.42 + 0.5 * charge + 0.25 * disK) * (0.6 + 0.4 * Math.sin(now * 0.011 + i * 1.7));
      c.strokeStyle = i % 2
        ? rgba(coreRgb, 0.16 + 0.42 * charge + 0.25 * disK)
        : rgba(glowRgb, 0.18 + 0.46 * charge + 0.25 * disK);
      c.lineWidth = 1.3 + charge * 1.2 + 0.5 * disK;
      c.beginPath();
      c.moveTo(a.x + Math.cos(ang) * r0, a.y + Math.sin(ang) * r0);
      for (let s = 1; s <= 3; s++) {
        const f = s / 3;
        const rr = r0 + (r1 - r0) * f;
        const aa = ang + Math.sin(now * 0.02 + i + s * 2.3) * 0.22 * f;
        c.lineTo(a.x + Math.cos(aa) * rr, a.y + Math.sin(aa) * rr);
      }
      c.stroke();
    }

    // 6) v1.8: raio saindo da gema até o bloco marcado/alvo (branco/prateado).
    // Aqui no #mapFx aparece o trecho fora da arena; o trecho sobre o
    // tabuleiro é desenhado no canvas da arena com a MESMA polilinha.
    const beams = boltBeams(now, ev);
    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      const beam = beamPath(b.x, b.y, now, b.salt);
      if (beam) strokeGemBolt(c, beam, (sx, sy) => [sx, sy], b.width, b.alpha, b.branches);
    }

    // 7) Disparo: clarão, anéis e raios brancos/prateados descendo em direção à
    // arena (v1.8: o VFX do raio é 100% branco/prateado, sem matiz da gema).
    if (flash > 0) {
      const fr = a.r * (1.2 + (1 - flash) * 5.5);
      c.strokeStyle = `rgba(255, 255, 255, ${(0.6 * flash).toFixed(3)})`;
      c.lineWidth = 2 + 5 * flash;
      c.beginPath();
      c.arc(a.x, a.y, fr, 0, Math.PI * 2);
      c.stroke();
      c.strokeStyle = `rgba(214, 222, 235, ${(0.55 * flash).toFixed(3)})`;
      c.lineWidth = 2 + 3 * flash;
      c.beginPath();
      c.arc(a.x, a.y, fr * 0.62, 0, Math.PI * 2);
      c.stroke();
      for (let i = 0; i < 4; i++) {
        const bx = a.x + (i - 1.5) * a.r * 0.55;
        const len = vh * (0.18 + 0.16 * ((i * 7 + 3) % 4) / 3) * (0.6 + 0.4 * flash);
        c.strokeStyle = i % 2
          ? `rgba(255, 255, 255, ${(0.7 * flash).toFixed(3)})`
          : `rgba(222, 228, 238, ${(0.65 * flash).toFixed(3)})`;
        c.lineWidth = 2.4 + 2 * flash;
        c.beginPath();
        c.moveTo(bx, a.y);
        for (let s = 1; s <= 5; s++) {
          const f = s / 5;
          const jx = Math.sin(now * 0.05 + i * 3.1 + s * 5.7) * a.r * 0.35 * (1 - f * 0.5);
          c.lineTo(bx + jx + (i - 1.5) * a.r * 0.16 * f, a.y + len * f);
        }
        c.stroke();
      }
    }
    c.restore();
  }
  const MapFx = { configure, frame: fxFrame, strike, reduced, beamPath, boltBeams, invalidate, arenaRect };

  // v1.8: desenha uma polilinha de raio da gema até o alvo (branco/prateado):
  // halo prateado externo, brilho intermediário e núcleo branco, mais
  // ramificações curtas. `toLocal(x, y)` converte px de tela no canvas destino.
  function strokeGemBolt(g, beam, toLocal, width, alpha, branches) {
    if (!beam || !(alpha > 0.01)) return;
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let pass = 0; pass < 3; pass++) {
      g.strokeStyle = pass === 0
        ? `rgba(170, 181, 200, ${(alpha * 0.3).toFixed(3)})`
        : pass === 1
          ? `rgba(224, 230, 240, ${(alpha * 0.58).toFixed(3)})`
          : `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      g.lineWidth = pass === 0 ? width * 4.2 : pass === 1 ? width * 2.1 : width;
      g.beginPath();
      for (let i = 0; i < beam.pts.length; i++) {
        const p = toLocal(beam.pts[i][0], beam.pts[i][1]);
        if (i === 0) g.moveTo(p[0], p[1]);
        else g.lineTo(p[0], p[1]);
      }
      g.stroke();
    }
    const count = branches == null ? 2 : branches;
    for (let b = 0; b < count; b++) {
      const sign = b % 2 === 0 ? 1 : -1;
      const start = beam.pts[Math.min(beam.pts.length - 1, Math.floor(beam.pts.length * (0.36 + 0.18 * b)))];
      const blen = Math.min(58, Math.max(16, beam.len * 0.085)) * (1 + 0.3 * (b % 2));
      const along = beam.dx / beam.len, across = beam.dy / beam.len;
      const bend = Math.sin(beam.seed + b * 2.7) * blen * 0.32;
      const p1s = [start[0] + beam.nx * sign * blen * 0.55 + along * blen * 0.45, start[1] + beam.ny * sign * blen * 0.55 + across * blen * 0.45];
      const p2s = [p1s[0] + beam.nx * sign * blen * 0.32 + along * blen * 0.4 - across * bend, p1s[1] + beam.ny * sign * blen * 0.32 + across * blen * 0.4 + along * bend];
      const p0 = toLocal(start[0], start[1]);
      const p1 = toLocal(p1s[0], p1s[1]);
      const p2 = toLocal(p2s[0], p2s[1]);
      g.strokeStyle = `rgba(236, 240, 248, ${(alpha * 0.6).toFixed(3)})`;
      g.lineWidth = Math.max(0.8, width * 0.55);
      g.beginPath();
      g.moveTo(p0[0], p0[1]);
      g.lineTo(p1[0], p1[1]);
      g.lineTo(p2[0], p2[1]);
      g.stroke();
    }
    g.restore();
  }

  function randomPid() {
    const bytes = new Uint8Array(10);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    let s = 'p';
    for (const b of bytes) s += (b % 36).toString(36);
    return s;
  }
  // =========================================================================
  // FX do mapa — Laboratório Abandonado (fx.lab)
  // O fundo (match-ultrawide/portrait.jpg) é só o EXTERIOR da geleira (neve,
  // paredões de gelo, fendas, pinheiros, aurora, instalações externas). Todo
  // o laboratório é desenhado aqui no #mapFx, ANCORADO no retângulo real de
  // #arena: o salão principal tem exatamente o tamanho do tabuleiro 15×13
  // (sem sobra) e a ala leste (criogenia, corredor, robótica e porta) fica
  // ao lado (paisagem) ou acima/abaixo (retrato), com geometria em unidades
  // do tabuleiro (720×624; 1 casa = 48) vinda de shared/maps.js → fx.lab.
  //  - sempre animado: aurora/neblina/balizas no exterior, neve leve e
  //    riscos de vento fora do laboratório, bolhas nas cápsulas, criatura do
  //    Experimento A, setas/cano do corredor, braço robótico, monitor com
  //    osciloscópio, engrenagens, núcleo do Projeto Ícaro e faíscas;
  //  - luzes próprias das salas fechadas + feixes que entram pela porta
  //    leste (atravessam a arena via #arenaFront) + poça de luz na neve —
  //    tudo some quando a energia cai / a porta fecha;
  //  - folhas da porta blindada fechando de cima/baixo conforme doorOpen;
  //  - véus de escuridão: exterior ~0,52 e interior do laboratório ~0,82
  //    (a arena fica opaca = 1,0 no recorte de visão de 2 casas);
  //  - nevasca: véu direcional + riscos/granizo recortados FORA de todo o
  //    laboratório (salão/arena, corredor, criogenia e robótica ficam
  //    limpos, sem neve por cima do tabuleiro).
  // O estado contínuo vem de labLocalState(now): phase, darkness 0..1,
  // doorOpen 1..0 e blizzard 0..1 (cronograma do servidor interpolado pelo
  // relógio local entre snapshots de 20 Hz).
  // =========================================================================
  const LAB_IDLE_STATE = Object.freeze({ phase: 'idle', darkness: 0, doorOpen: 1, blizzard: 0, arriving: 0 });
  const LAB_FONT = '"Segoe UI", Arial, sans-serif';
  const LAB_CRYO_NUMS = ['01', '02', '03', '04', '05', '06'];
  // Balizas das torres externas pintadas na arte da geleira (px da arte):
  // [x, y, r, g, b] — usadas só para o pulso de luz animado sobre a arte.
  const LAB_BEACONS = {
    wide: { art: [2048, 864], pts: [[246, 132, 255, 110, 104], [1836, 152, 104, 226, 255]] },
    portrait: { art: [1080, 1920], pts: [[176, 160, 255, 110, 104], [906, 886, 104, 226, 255]] },
  };

  // Visão do laboratório no quadro: retângulo REAL de #arena (CSS px) +
  // escala para unidades do tabuleiro (720×624). Devolve null sem medição.
  // A geometria da ala leste é ADAPTATIVA: o salão (0..bw, 0..bh) continua
  // exatamente sobre a arena; só a ala (salas, porta, feixes e poça) é
  // comprimida para caber no espaço livre da tela:
  //  - paisagem: ala à direita comprimida em X (kx) até a borda da viewport;
  //  - retrato: corredor/robótica/porta/poça abaixo do salão comprimidos em
  //    Y (ky) para caberem antes dos controles de toque, e a poça deslocada
  //    para dentro da largura do tabuleiro (sem corte na borda direita).
  let labGeoCache = null;
  function labView(lab) {
    const portrait = vh > vw;
    const src = portrait ? lab.portrait : lab.wide;
    if (!src || typeof src !== 'object') return null;
    const rect = arenaRectCache || (typeof arenaRect === 'function' ? arenaRect() : null);
    if (!rect || !(rect.width > 2) || !(rect.height > 2)) return null;
    const bw = Array.isArray(lab.board) && lab.board[0] > 0 ? lab.board[0] : 720;
    const bh = Array.isArray(lab.board) && lab.board[1] > 0 ? lab.board[1] : 624;
    const key = [vw, vh, rect.left, rect.top, rect.width, rect.height, portrait ? 'p' : 'w'].join('|');
    if (labGeoCache && labGeoCache.key === key && labGeoCache.src === src && labGeoCache.lab === lab) {
      return labGeoCache.view;
    }
    const ux = rect.width / bw, uy = rect.height / bh;
    const rectRight = rect.left + rect.width;
    const rectBottom = rect.top + rect.height;
    const srcRooms = Array.isArray(src.rooms) ? src.rooms : [];
    const srcDoor = src.door && typeof src.door === 'object' ? src.door : null;
    const srcPool = src.pool && typeof src.pool === 'object' ? src.pool : null;
    const srcShafts = Array.isArray(src.shafts) ? src.shafts : [];
    // Limites da geometria original em unidades do tabuleiro.
    let maxX = bw + 40, minY = 0, maxY = bh + 20;
    const touchGeom = (x, y) => {
      if (Number.isFinite(x)) maxX = Math.max(maxX, x + 8);
      if (Number.isFinite(y)) { minY = Math.min(minY, y - 8); maxY = Math.max(maxY, y + 8); }
    };
    for (let i = 0; i < srcRooms.length; i++) {
      const r = srcRooms[i].rect;
      if (!Array.isArray(r)) continue;
      maxX = Math.max(maxX, r[0] + r[2] + 9);
      minY = Math.min(minY, r[1] - 9);
      maxY = Math.max(maxY, r[1] + r[3] + 9);
    }
    if (srcDoor) touchGeom(srcDoor.x + srcDoor.w * 0.5 + 48, srcDoor.y + srcDoor.h * 0.5);
    if (srcPool) { maxX = Math.max(maxX, srcPool.x + srcPool.rx * 1.05 + 4); maxY = Math.max(maxY, srcPool.y + srcPool.ry * 1.05 + 4); }
    for (let i = 0; i < srcShafts.length; i++) {
      const pts = srcShafts[i] && srcShafts[i].pts;
      if (!Array.isArray(pts)) continue;
      for (let j = 0; j < pts.length; j++) touchGeom(pts[j][0], pts[j][1]);
    }
    // Fatores adaptativos (1 = geometria original intocada).
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let kx = 1, ky = 1;
    if (!portrait) {
      const availPx = Math.max(0, vw - rectRight - 2);
      const needUnits = Math.max(1, maxX - bw);
      kx = clamp((availPx / ux) / needUnits, 0.4, 1);
    } else {
      let availBelowPx = Math.max(20, vh - rectBottom - 10);
      try {
        const tc = typeof $ === 'function' ? $('touchControls') : null;
        if (tc) {
          const ts = getComputedStyle(tc);
          if (ts.display !== 'none' && ts.position !== 'absolute') {
            const tr = tc.getBoundingClientRect();
            if (tr.height > 0 && tr.top > rectBottom) availBelowPx = Math.min(availBelowPx, tr.top - rectBottom - 6);
          }
        }
      } catch (_) { /* ambiente sem DOM */ }
      const belowUnits = Math.max(1, maxY - bh);
      ky = clamp((Math.max(0, availBelowPx) / uy) / belowUnits, 0.32, 1);
    }
    const ax = (x) => (x <= bw ? x : bw + (x - bw) * kx);
    const ay = (y) => (y <= bh ? y : bh + (y - bh) * ky);
    const clampPoolX = (pool) => {
      const rx = Number(pool.rx) || 0;
      const lim = bw - 4 - rx * 1.05;
      if (Number.isFinite(Number(pool.x)) && lim > 0 && Number(pool.x) > lim) pool.x = lim;
      return pool;
    };
    // No retrato a criogenia original fica ACIMA da arena — exatamente sob a
    // barra/HUD superior do celular. Quando não há esse espaço, ela é
    // desenhada ao lado da robótica, abaixo do corredor (mesma altura),
    // mantendo as três salas visíveis e longe do HUD e dos controles.
    const rawRoomRect = (id, fallback) => {
      for (let i = 0; i < srcRooms.length; i++) {
        if (srcRooms[i] && srcRooms[i].id === id && Array.isArray(srcRooms[i].rect)) return srcRooms[i].rect;
      }
      return fallback;
    };
    const rawCorr = rawRoomRect('corridor', [0, 644, 600, 88]);
    const rawRobot = rawRoomRect('robot', [0, 740, 300, 220]);
    let cryoSide = null;
    if (portrait && rawRobot[1] >= bh) {
      const sx = rawRobot[0] + rawRobot[2] + 12;
      const rightEdge = Math.max(rawCorr[0] + rawCorr[2], rawRobot[0] + rawRobot[2]);
      const sw = rightEdge - sx;
      if (sw >= 120) cryoSide = { x: sx, y: rawRobot[1], w: sw, h: rawRobot[3] };
    }
    const rooms = srcRooms.map((room) => {
      const r = Array.isArray(room.rect) ? room.rect : null;
      if (!r) return room;
      const out = Object.assign({}, room);
      if (portrait) {
        if (room.id === 'cryo' && r[1] < 0 && cryoSide) {
          const y = ay(cryoSide.y), y2 = ay(cryoSide.y + cryoSide.h);
          out.rect = [cryoSide.x, y, cryoSide.w, Math.max(0, y2 - y)];
        } else {
          const y = ay(r[1]), y2 = r[1] <= bh ? Math.min(r[1] + r[3], bh) : ay(r[1] + r[3]);
          out.rect = y >= bh || r[1] >= bh ? [r[0], y, r[2], Math.max(0, y2 - y)] : [r[0], r[1], r[2], r[3]];
        }
      } else {
        const x = ax(r[0]), x2 = ax(r[0] + r[2]);
        out.rect = [x, r[1], Math.max(0, x2 - x), r[3]];
      }
      return out;
    });
    let door = null;
    if (srcDoor) {
      door = Object.assign({}, srcDoor);
      if (portrait) {
        door.y = ay(srcDoor.y);
        door.h = Math.max(10, srcDoor.h * ky);
      } else {
        door.x = ax(srcDoor.x);
        door.w = Math.max(6, srcDoor.w * kx);
      }
    }
    const pool = srcPool ? clampPoolX(Object.assign({}, srcPool)) : null;
    if (pool) {
      if (portrait) {
        pool.y = ay(srcPool.y);
        pool.ry = Math.max(6, srcPool.ry * ky);
        // a poça cabe inteira na largura do tabuleiro (já ajustada em clampPoolX)
      } else {
        pool.x = ax(srcPool.x);
        pool.rx = Math.max(8, srcPool.rx * kx);
        pool.ry = srcPool.ry;
      }
    }
    const shafts = srcShafts.map((sh) => {
      if (!sh || !Array.isArray(sh.pts)) return sh;
      const out = Object.assign({}, sh);
      out.pts = sh.pts.map((pt) => (portrait ? [pt[0], ay(pt[1])] : [ax(pt[0]), pt[1]]));
      return out;
    });
    const g = Object.assign({}, src, { door, pool, shafts, rooms });
    const view = {
      lab, g, portrait, rect, bw, bh, ux, uy,
      ox: rect.left, oy: rect.top, w: rect.width, h: rect.height,
      art: Array.isArray(src.art) ? src.art : (portrait ? [1080, 1920] : [2048, 864]),
      rooms, wingKx: kx, wingKy: ky,
    };
    labGeoCache = { key, src, lab, view };
    return view;
  }
  function labSx(V, x) { return V.ox + x * V.ux; }
  function labSy(V, y) { return V.oy + y * V.uy; }

  // Caminho de retângulo arredondado (unidades do contexto atual).
  function labRR(g, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
    g.beginPath();
    g.moveTo(x + rr, y);
    g.lineTo(x + w - rr, y);
    g.arcTo(x + w, y, x + w, y + rr, rr);
    g.lineTo(x + w, y + h - rr);
    g.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    g.lineTo(x + rr, y + h);
    g.arcTo(x, y + h, x, y + h - rr, rr);
    g.lineTo(x, y + rr);
    g.arcTo(x, y, x + rr, y, rr);
    g.closePath();
  }

  function labRoomRect(V, id, fallback) {
    for (let i = 0; i < V.rooms.length; i++) {
      const r = V.rooms[i];
      if (r && r.id === id && Array.isArray(r.rect) && r.rect.length >= 4) return r.rect;
    }
    return fallback;
  }

  // Pegada do laboratório em unidades do tabuleiro (retângulos SEM
  // sobreposição: salão+moldura, criogenia, corredor+porta, robótica e vão).
  // Usada para recortar a nevasca FORA do laboratório e para o véu interno.
  function labFootprint(V) {
    const f = Math.max(4, Number(V.lab.frame) || 12);
    const bw = V.bw, bh = V.bh;
    const hall = [-f, -f, bw + f * 2, bh + f * 2];
    const cr = labRoomRect(V, 'corridor', V.portrait ? [0, bh + 20, 600, 88] : [bw + 20, 236, 214, 152]);
    const door = V.g.door || { x: V.portrait ? 600 : bw + 234, y: 312, w: 12, h: 84 };
    const dx1 = Math.max(cr[0] + cr[2], door.x + door.w * 0.5 + 4);
    if (V.portrait) {
      const cy = labRoomRect(V, 'cryo', [0, -188, 720, 168]);
      const rb = labRoomRect(V, 'robot', [0, 740, 300, 220]);
      const conn = [220, bh + f, 170, Math.max(0, cr[1] - (bh + f))];
      return [hall, cy, [cr[0], cr[1], dx1 - cr[0], cr[3]], rb, conn];
    }
    const cy = labRoomRect(V, 'cryo', [bw + 20, 0, 214, 228]);
    const rb = labRoomRect(V, 'robot', [bw + 20, 396, 214, 228]);
    const hallRight = hall[0] + hall[2];
    const cy0 = Math.min(cr[1], door.y - door.h * 0.5 - 8);
    const cy1 = Math.max(cr[1] + cr[3], door.y + door.h * 0.5 + 8);
    return [hall, cy, [hallRight, cy0, dx1 - hallRight, cy1 - cy0], rb];
  }

  // Executa `fn` com `c` recortado FORA de toda a pegada do laboratório
  // (evenodd): a nevasca só passa pelo exterior da geleira.
  function withLabOut(V, fn) {
    c.save();
    c.beginPath();
    c.rect(0, 0, vw, vh);
    const rects = labFootprint(V);
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const x = labSx(V, r[0]), y = labSy(V, r[1]);
      const w = r[2] * V.ux, h = r[3] * V.uy;
      if (w > 0 && h > 0) c.rect(x, y, w, h);
    }
    c.clip('evenodd');
    fn();
    c.restore();
  }
  // Posição em tela de uma baliza das torres externas (segue o cover da arte).
  function labBeaconPos(V, i) {
    const B = V.portrait ? LAB_BEACONS.portrait : LAB_BEACONS.wide;
    const pt = B.pts[i];
    if (!pt) return null;
    const rc = coverRect(V.portrait ? 9 / 16 : 2048 / 864);
    const sx = rc.w / B.art[0], sy = rc.h / B.art[1];
    return {
      x: rc.x + pt[0] * sx, y: rc.y + pt[1] * sy,
      rgb: [pt[2], pt[3], pt[4]], k: Math.max(0.6, rc.h / B.art[1]),
    };
  }

  // Exterior sempre vivo: aurora fria no terço superior + balizas piscando
  // nas torres de comunicação (aditivo). Em reduced-motion fica na pose fixa.
  function drawLabSky(V, t, frozen, storm) {
    const g = c;
    g.save();
    g.globalCompositeOperation = 'lighter';
    const bands = V.portrait
      ? [[0.30, 0.055, 0.46, 0.10, 46, 186, 190], [0.72, 0.035, 0.44, 0.085, 76, 132, 228], [0.50, 0.095, 0.40, 0.07, 62, 176, 198]]
      : [[0.16, 0.10, 0.24, 0.16, 46, 186, 190], [0.50, 0.055, 0.28, 0.14, 76, 132, 228], [0.84, 0.10, 0.22, 0.16, 62, 176, 198]];
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      const drift = frozen ? 0 : Math.sin(t * (0.11 + i * 0.035) + i * 1.7) * 0.045;
      const cx = (b[0] + drift) * vw;
      const cy = b[1] * vh + (frozen ? 0 : Math.sin(t * 0.17 + i * 2.1) * vh * 0.012);
      const rx = b[2] * vw, ry = Math.max(26, b[3] * vh);
      const a = (0.17 + 0.05 * storm) * (0.84 + 0.16 * (frozen ? 1 : Math.sin(t * 0.23 + i * 1.3)));
      g.save();
      g.translate(cx, cy);
      g.scale(rx / 100, ry / 100);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
      const col = b[4] + ', ' + b[5] + ', ' + b[6];
      grad.addColorStop(0, 'rgba(' + col + ', ' + a.toFixed(3) + ')');
      grad.addColorStop(0.55, 'rgba(' + col + ', ' + (a * 0.42).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(' + col + ', 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 100, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    for (let i = 0; i < 2; i++) {
      const p = labBeaconPos(V, i);
      if (!p || p.x < -80 || p.x > vw + 80 || p.y < -80 || p.y > vh + 80) continue;
      const ph = frozen ? 0.6 : 0.5 + 0.5 * Math.sin(t * (1.9 + i * 0.5) + i * 2.2);
      const a = 0.20 + 0.44 * ph * ph;
      const r = 44 * p.k * (0.85 + 0.3 * ph);
      const col = p.rgb[0] + ', ' + p.rgb[1] + ', ' + p.rgb[2];
      const grad = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      grad.addColorStop(0, 'rgba(' + col + ', ' + a.toFixed(3) + ')');
      grad.addColorStop(0.4, 'rgba(' + col + ', ' + (a * 0.4).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(' + col + ', 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  // Bancos de neblina deslizando devagar pelo exterior (source-over suave;
  // a nevasca aumenta um pouco a opacidade).
  function drawLabFog(V, t, frozen, storm) {
    const g = c;
    g.save();
    const banks = V.portrait
      ? [[0.50, 0.84, 0.70, 0.10, 0.022, 0], [0.28, 0.62, 0.52, 0.075, -0.015, 2.1], [0.76, 0.30, 0.50, 0.07, 0.012, 4.0]]
      : [[0.18, 0.82, 0.34, 0.13, 0.020, 0], [0.74, 0.86, 0.36, 0.12, -0.016, 2.1], [0.46, 0.14, 0.30, 0.10, 0.012, 4.0]];
    for (let i = 0; i < banks.length; i++) {
      const b = banks[i];
      const fx0 = b[0] + (frozen ? 0 : Math.sin(t * b[4] * 2.2 + b[5]) * 0.09);
      const a = (0.10 + 0.10 * storm) * (0.8 + 0.2 * Math.sin(t * 0.21 + b[5]));
      const cx = fx0 * vw, cy = b[1] * vh, rx = b[2] * vw, ry = Math.max(30, b[3] * vh);
      g.save();
      g.translate(cx, cy);
      g.scale(rx / 100, ry / 100);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
      grad.addColorStop(0, 'rgba(176, 210, 234, ' + a.toFixed(3) + ')');
      grad.addColorStop(0.6, 'rgba(164, 200, 228, ' + (a * 0.45).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(150, 190, 220, 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 100, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    g.restore();
  }

  // Fundação do laboratório na geleira (unidades do tabuleiro): manta escura
  // com sombra em volta do salão, aro de gelo, lajes da ala/salas e a
  // passarela metálica em frente à porta leste.
  function drawLabFoundation(V) {
    const f = Math.max(4, Number(V.lab.frame) || 12);
    const g = c;
    const bw = V.bw, bh = V.bh;
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.65)';
    g.shadowBlur = 26;
    g.shadowOffsetY = 8;
    g.fillStyle = 'rgba(10, 22, 36, 0.92)';
    labRR(g, -f - 12, -f - 12, bw + f * 2 + 24, bh + f * 2 + 24, 22);
    g.fill();
    g.shadowColor = 'transparent';
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
    g.strokeStyle = 'rgba(170, 214, 240, 0.30)';
    g.lineWidth = 3;
    labRR(g, -f - 13.5, -f - 13.5, bw + f * 2 + 27, bh + f * 2 + 27, 23);
    g.stroke();
    g.strokeStyle = 'rgba(196, 232, 250, 0.16)';
    g.lineWidth = 1.4;
    labRR(g, -f - 19, -f - 19, bw + f * 2 + 38, bh + f * 2 + 38, 28);
    g.stroke();
    // lajes sob as salas (ala única na paisagem; salas soltas no retrato)
    const slabs = [];
    if (V.portrait) {
      for (let i = 0; i < V.rooms.length; i++) {
        const r = V.rooms[i].rect;
        slabs.push([r[0] - 5, r[1] - 5, r[2] + 10, r[3] + 10]);
      }
    } else {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < V.rooms.length; i++) {
        const r = V.rooms[i].rect;
        x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]);
        x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]);
      }
      if (x1 > x0) slabs.push([x0 - 7, y0 - 7, x1 - x0 + 14, y1 - y0 + 14]);
    }
    for (let i = 0; i < slabs.length; i++) {
      const s = slabs[i];
      g.fillStyle = 'rgba(9, 20, 33, 0.92)';
      g.fillRect(s[0], s[1], s[2], s[3]);
      g.strokeStyle = 'rgba(150, 192, 220, 0.22)';
      g.lineWidth = 1.5;
      g.strokeRect(s[0] + 0.75, s[1] + 0.75, s[2] - 1.5, s[3] - 1.5);
    }
    // passarela em frente à porta + rastro na neve até a poça de luz
    const door = V.g.door;
    const pool = V.g.pool;
    if (door) {
      if (V.portrait) {
        const px = door.x + door.w * 0.5 + 1, py = door.y - 26;
        g.fillStyle = 'rgba(30, 50, 68, 0.88)';
        labRR(g, px, py, 34, 52, 4); g.fill();
        g.strokeStyle = 'rgba(160, 198, 224, 0.30)'; g.lineWidth = 1.4; g.stroke();
        g.fillStyle = 'rgba(8, 16, 26, 0.7)';
        for (let k = 0; k < 4; k++) g.fillRect(px + 5 + k * 7, py + 4, 2.2, 44);
      } else {
        const px = door.x + door.w * 0.5 + 1, py = door.y - 32;
        g.fillStyle = 'rgba(30, 50, 68, 0.88)';
        labRR(g, px, py, 46, 64, 5); g.fill();
        g.strokeStyle = 'rgba(160, 198, 224, 0.30)'; g.lineWidth = 1.4; g.stroke();
        g.fillStyle = 'rgba(8, 16, 26, 0.7)';
        for (let k = 0; k < 5; k++) g.fillRect(px + 6 + k * 8, py + 5, 2.4, 54);
      }
    }
    if (pool) {
      g.save();
      g.strokeStyle = 'rgba(150, 196, 224, 0.5)';
      g.lineWidth = 2.2;
      g.setLineDash([7, 6]);
      g.beginPath();
      if (V.portrait) {
        g.moveTo(pool.x - 34, pool.y - 44);
        g.quadraticCurveTo(pool.x + 4, pool.y - 30, pool.x + 10, pool.y);
      } else {
        g.moveTo(pool.x - 40, pool.y - 20);
        g.quadraticCurveTo(pool.x + 12, pool.y - 12, pool.x + 28, pool.y + 22);
      }
      g.stroke();
      g.restore();
    }
    g.restore();
  }
  // Moldura do salão principal: aro de aço ao redor do tabuleiro; o vão
  // interno é EXATAMENTE o retângulo da arena (0,0,bw,bh) — nada de salão
  // maior que a arena. Rebites, biséis, faixas âmbar e neve no topo do aro.
  function drawLabHallFrame(V) {
    const f = Math.max(4, Number(V.lab.frame) || 12);
    const bw = V.bw, bh = V.bh;
    const g = c;
    g.save();
    g.beginPath();
    g.rect(-f - 2, -f - 2, bw + f * 2 + 4, bh + f * 2 + 4);
    g.rect(0, 0, bw, bh);
    const grad = g.createLinearGradient(0, -f, 0, bh + f);
    grad.addColorStop(0, '#3a5670');
    grad.addColorStop(0.12, '#243c54');
    grad.addColorStop(0.5, '#1b2e44');
    grad.addColorStop(0.88, '#22384e');
    grad.addColorStop(1, '#132234');
    g.fillStyle = grad;
    g.fill('evenodd');
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(150, 190, 220, 0.55)';
    g.lineWidth = 1.8;
    g.strokeRect(-f - 1, -f - 1, bw + f * 2 + 2, bh + f * 2 + 2);
    g.strokeStyle = 'rgba(6, 12, 20, 0.85)';
    g.lineWidth = 2.2;
    g.strokeRect(-0.6, -0.6, bw + 1.2, bh + 1.2);
    g.strokeStyle = 'rgba(120, 168, 200, 0.35)';
    g.lineWidth = 1.1;
    g.strokeRect(1.6, 1.6, bw - 3.2, bh - 3.2);
    // luz fria refletida na borda interna (canto superior esquerdo)
    g.strokeStyle = 'rgba(176, 222, 248, 0.30)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(2, bh - 2); g.lineTo(2, 2); g.lineTo(bw - 2, 2);
    g.stroke();
    // rebites ao longo do aro
    g.fillStyle = 'rgba(140, 178, 208, 0.55)';
    const mid = f * 0.5;
    for (let x = 24; x < bw; x += 48) {
      g.beginPath(); g.arc(x, -mid, 1.7, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(x, bh + mid, 1.7, 0, Math.PI * 2); g.fill();
    }
    for (let y = 24; y < bh; y += 48) {
      g.beginPath(); g.arc(-mid, y, 1.7, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(bw + mid, y, 1.7, 0, Math.PI * 2); g.fill();
    }
    // neve acumulada no topo do aro (borda externa ondulada)
    g.strokeStyle = 'rgba(214, 238, 252, 0.55)';
    g.lineWidth = 3.2;
    g.lineCap = 'round';
    g.beginPath();
    for (let x = -f; x <= bw + f; x += 16) {
      const yy = -f - 2 + Math.sin(x * 0.05) * 1.2 + Math.sin(x * 0.017 + 1.3) * 1.6;
      if (x === -f) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    // faixas âmbar apagadas nas laterais
    g.fillStyle = 'rgba(214, 166, 74, 0.55)';
    for (let y = 30; y < bh - 40; y += 96) {
      g.fillRect(-f + 2, y, 3, 18);
      g.fillRect(bw + f - 5, y, 3, 18);
    }
    g.restore();
  }

  // Vão de ligação salão e corredor (aberto sobre a moldura; some dentro do
  // corredor porque as salas são desenhadas depois).
  function drawLabConnector(V) {
    const f = Math.max(4, Number(V.lab.frame) || 12);
    const g = c;
    g.save();
    if (V.portrait) {
      const cr = labRoomRect(V, 'corridor', [0, 644, 600, 88]);
      const x0 = 220, x1 = 390, y0 = V.bh, y1 = cr[1];
      g.fillStyle = '#0d1a28';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      const gr = g.createLinearGradient(0, y0, 0, y1);
      gr.addColorStop(0, 'rgba(255, 214, 150, 0.30)');
      gr.addColorStop(1, 'rgba(255, 214, 150, 0.10)');
      g.fillStyle = gr;
      g.fillRect(x0 + 2, y0, x1 - x0 - 4, y1 - y0);
      g.fillStyle = 'rgba(190, 226, 246, 0.45)';
      g.fillRect(x0, y0, 3, y1 - y0);
      g.fillRect(x1 - 3, y0, 3, y1 - y0);
    } else {
      // Vão aberto de ponta a ponta na parede leste do salão, na altura do
      // corredor: a moldura do salão some nesse trecho e o corredor emenda
      // direto no tabuleiro, sem parede entre os dois.
      const cr = labRoomRect(V, 'corridor', [740, 236, 214, 152]);
      const x0 = V.bw - 1, x1 = cr[0];
      const y0 = cr[1], y1 = cr[1] + cr[3];
      const w = x1 - x0, h = y1 - y0;
      const bg = g.createLinearGradient(0, y0, 0, y1);
      bg.addColorStop(0, '#1c2836');
      bg.addColorStop(1, '#232d38');
      g.fillStyle = bg;
      g.fillRect(x0, y0, w, h);
      // piso metálico do corredor continua para dentro do vão
      const floorY = y0 + h * 0.66;
      g.fillStyle = 'rgba(44, 52, 60, 0.75)';
      g.fillRect(x0, floorY, w, y1 - floorY);
      g.fillStyle = 'rgba(255, 214, 150, 0.20)';
      g.fillRect(x0, floorY, w, 1.4);
      g.strokeStyle = 'rgba(10, 16, 24, 0.55)';
      g.lineWidth = 1.1;
      for (let x = x0 + 10; x < x1 + 8; x += 26) {
        g.beginPath(); g.moveTo(x, floorY + 2); g.lineTo(x - 7, y1 - 1); g.stroke();
      }
      // cano do teto do corredor atravessa o vão
      const py = y0 + 10;
      g.strokeStyle = 'rgba(104, 138, 164, 0.85)';
      g.lineWidth = 3.2;
      g.beginPath(); g.moveTo(x0, py); g.lineTo(x1, py); g.stroke();
      g.strokeStyle = 'rgba(180, 214, 236, 0.35)';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(x0, py - 1); g.lineTo(x1, py - 1); g.stroke();
      // contorno do vão (topo/base) emendando na moldura do corredor
      g.strokeStyle = 'rgba(4, 10, 18, 0.7)';
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(x0, y0); g.lineTo(x1, y0);
      g.moveTo(x0, y1); g.lineTo(x1, y1);
      g.stroke();
      g.strokeStyle = 'rgba(255, 214, 150, 0.45)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x0, y0 + 2); g.lineTo(x1, y0 + 2);
      g.moveTo(x0, y1 - 2); g.lineTo(x1, y1 - 2);
      g.stroke();
    }
    g.restore();
  }

  // Casca de sala (parede de fundo em gradiente + moldura interna).
  function labRoomShell(g, x, y, w, h, top, bottom, edge) {
    g.save();
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, top);
    gr.addColorStop(1, bottom);
    g.fillStyle = gr;
    labRR(g, x, y, w, h, 5);
    g.fill();
    g.strokeStyle = 'rgba(4, 10, 18, 0.7)';
    g.lineWidth = 1.6;
    g.stroke();
    g.strokeStyle = edge || 'rgba(150, 196, 224, 0.42)';
    g.lineWidth = 1.5;
    labRR(g, x + 2, y + 2, w - 4, h - 4, 4);
    g.stroke();
    g.restore();
  }

  // Cápsula criogênica vertical (x,y = canto sup. esq.; w×h = casulo).
  // `idx` 0..5; a cápsula 03 (idx 2) está ABERTA: casulo escuro, vidro
  // estilhaçado, névoa fria e luz âmbar, sem clone e sem bolhas.
  function drawLabCapsule(g, x, y, w, h, idx, t, frozen, light) {
    const open = idx === 2;
    const cx = x + w * 0.5;
    const capH = Math.max(3.4, h * 0.11);
    const gy0 = y + capH, gy1 = y + h - capH;
    const r = w * 0.5;
    const puls = frozen ? 0.85 : 0.78 + 0.22 * Math.sin(t * (1.3 + idx * 0.21) + idx * 1.37);
    g.save();
    if (!open) {
      // halo da cápsula (aditivo)
      g.save();
      g.globalCompositeOperation = 'lighter';
      const hcy = (gy0 + gy1) * 0.5;
      const hg = g.createRadialGradient(cx, hcy, 0, cx, hcy, Math.max(w, h) * 0.62);
      hg.addColorStop(0, 'rgba(84, 214, 246, ' + (0.30 * puls).toFixed(3) + ')');
      hg.addColorStop(1, 'rgba(84, 214, 246, 0)');
      g.fillStyle = hg;
      g.beginPath();
      g.arc(cx, hcy, Math.max(w, h) * 0.62, 0, Math.PI * 2);
      g.fill();
      g.restore();
      // vidro
      const vg = g.createLinearGradient(x, 0, x + w, 0);
      vg.addColorStop(0, 'rgba(22, 78, 106, 0.95)');
      vg.addColorStop(0.35, 'rgba(74, 176, 212, 0.92)');
      vg.addColorStop(0.62, 'rgba(120, 214, 240, 0.90)');
      vg.addColorStop(1, 'rgba(20, 68, 96, 0.95)');
      g.fillStyle = vg;
      labRR(g, x, gy0, w, gy1 - gy0, r * 0.72);
      g.fill();
      // clone adormecido (silhueta)
      const py = gy0 + (gy1 - gy0) * 0.52;
      g.fillStyle = 'rgba(8, 40, 62, 0.62)';
      g.beginPath();
      g.ellipse(cx, py + w * 0.28, w * 0.24, w * 0.30, 0, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.arc(cx, py - w * 0.10, w * 0.15, 0, Math.PI * 2);
      g.fill();
      // bolhas subindo
      if (!frozen) {
        const nb = light ? 2 : 3;
        g.fillStyle = 'rgba(214, 246, 255, 0.72)';
        for (let b = 0; b < nb; b++) {
          const sp = 0.34 + ((idx * 7 + b * 3) % 5) * 0.055;
          const ph = ((t * sp + idx * 0.37 + b * 0.41) % 1);
          const bx = cx + Math.sin(ph * 6.28 + idx + b) * w * 0.17;
          const by = gy1 - 3 - ph * (gy1 - gy0 - 6);
          g.beginPath();
          g.arc(bx, by, Math.max(0.8, w * (0.045 + b * 0.012)), 0, Math.PI * 2);
          g.fill();
        }
      }
      // reflexo vertical do vidro
      g.fillStyle = 'rgba(236, 252, 255, 0.34)';
      labRR(g, x + w * 0.16, gy0 + 4, Math.max(1.2, w * 0.10), (gy1 - gy0) * 0.52, w * 0.05);
      g.fill();
    } else {
      // cápsula 03 aberta: casulo vazio/escuro com cacos de vidro e névoa
      g.fillStyle = 'rgba(5, 14, 24, 0.96)';
      labRR(g, x, gy0, w, gy1 - gy0, r * 0.72);
      g.fill();
      g.strokeStyle = 'rgba(150, 200, 228, 0.45)';
      g.lineWidth = 1.3;
      g.stroke();
      g.fillStyle = 'rgba(130, 204, 236, 0.55)';
      const sh = Math.max(3.5, w * 0.2);
      g.beginPath();
      g.moveTo(x + 1, gy0 + r * 0.5); g.lineTo(x + 1 + sh, gy0 + sh * 0.8); g.lineTo(x + 1.5, gy0 + r + sh); g.closePath(); g.fill();
      g.beginPath();
      g.moveTo(x + w - 1, gy1 - r - sh); g.lineTo(x + w - 1 - sh, gy1 - sh * 0.8); g.lineTo(x + w - 1, gy1 - r * 0.5); g.closePath(); g.fill();
      g.beginPath();
      g.moveTo(x + w * 0.3, gy0 + 1); g.lineTo(x + w * 0.62, gy0 + 1); g.lineTo(x + w * 0.45, gy0 + sh); g.closePath(); g.fill();
      if (!frozen) {
        g.save();
        g.globalCompositeOperation = 'lighter';
        const nm = light ? 1 : 2;
        for (let m = 0; m < nm; m++) {
          const ph = ((t * 0.22 + m * 0.5) % 1);
          const my = gy1 - ph * (gy1 - gy0) * 0.9;
          g.fillStyle = 'rgba(190, 230, 250, ' + (0.16 * (1 - ph) * (0.6 + 0.4 * Math.sin(ph * 9))).toFixed(3) + ')';
          g.beginPath();
          g.ellipse(cx + Math.sin(ph * 5 + m) * w * 0.18, my, w * 0.42 * (0.6 + ph), Math.max(1.4, h * 0.05), 0, 0, Math.PI * 2);
          g.fill();
        }
        g.restore();
      }
    }
    // tampas metálicas (topo e base)
    const capGrad = g.createLinearGradient(x, 0, x + w, 0);
    capGrad.addColorStop(0, '#31465c'); capGrad.addColorStop(0.5, '#6c8ba4'); capGrad.addColorStop(1, '#24384c');
    g.fillStyle = capGrad;
    labRR(g, x - 1.5, y, w + 3, capH, Math.min(2.4, capH * 0.5)); g.fill();
    labRR(g, x - 1.5, y + h - capH, w + 3, capH, Math.min(2.4, capH * 0.5)); g.fill();
    // luz de status na tampa (pisca devagar; âmbar na 03)
    const on = open
      ? (frozen ? 0.85 : 0.45 + 0.55 * Math.abs(Math.sin(t * 2.2 + idx)))
      : (frozen ? 0.9 : 0.55 + 0.45 * Math.sin(t * 1.4 + idx * 1.1));
    g.fillStyle = open ? 'rgba(255, 176, 72, ' + on.toFixed(3) + ')' : 'rgba(120, 232, 255, ' + on.toFixed(3) + ')';
    g.beginPath();
    g.arc(cx, y + capH * 0.5, Math.max(1.1, capH * 0.26), 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  // Tanque do Experimento A (criatura pulsante no fluido esverdeado, com
  // tentáculos ondulando e bolhas). `tall` = tanque vertical (retrato).
  function drawLabExpA(g, x, y, w, h, t, frozen, light, tall) {
    const cx = x + w * 0.5, cy = y + h * 0.5;
    const rad = Math.min(6, h * 0.3);
    g.save();
    const bg = g.createLinearGradient(0, y, 0, y + h);
    bg.addColorStop(0, 'rgba(10, 38, 40, 0.96)');
    bg.addColorStop(1, 'rgba(14, 58, 52, 0.96)');
    g.fillStyle = bg;
    labRR(g, x, y, w, h, rad); g.fill();
    g.save();
    labRR(g, x + 1, y + 1, w - 2, h - 2, Math.max(1, rad - 1)); g.clip();
    const fluidY = y + h * 0.24;
    const fl = g.createLinearGradient(0, fluidY, 0, y + h);
    fl.addColorStop(0, 'rgba(52, 184, 152, 0.62)');
    fl.addColorStop(1, 'rgba(16, 92, 84, 0.78)');
    g.fillStyle = fl;
    g.fillRect(x, fluidY, w, h);
    if (!frozen) {
      g.fillStyle = 'rgba(150, 240, 214, 0.25)';
      g.fillRect(x, fluidY + Math.sin(t * 2.1) * 2.2, w, 2);
    }
    // criatura (Experimento A): massa pulsante com tentáculos
    const bx = cx, by = cy + h * 0.08;
    const pr = Math.min(w, h) * 0.22 * (frozen ? 1 : 1 + 0.07 * Math.sin(t * 1.6));
    g.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      const a = (frozen ? 0 : Math.sin(t * 1.1 + k * 2.1) * 0.35) + (k - 1) * 0.75 + Math.PI * 0.5;
      const tx = bx + Math.cos(a) * pr * 2.0, ty = by + Math.sin(a) * pr * 2.0 + h * 0.10;
      g.strokeStyle = 'rgba(32, 128, 104, 0.85)';
      g.lineWidth = Math.max(1.8, pr * 0.42);
      g.beginPath();
      g.moveTo(bx, by);
      g.quadraticCurveTo((bx + tx) * 0.5 + Math.sin(t * 1.7 + k) * 4, (by + ty) * 0.5, tx, ty);
      g.stroke();
    }
    g.fillStyle = 'rgba(70, 216, 168, 0.88)';
    g.beginPath(); g.ellipse(bx, by, pr * 1.25, pr * 0.95, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(18, 86, 72, 0.9)';
    g.beginPath(); g.ellipse(bx - pr * 0.25, by + pr * 0.1, pr * 0.5, pr * 0.42, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(190, 255, 230, 0.9)';
    g.beginPath(); g.arc(bx - pr * 0.42, by - pr * 0.05, Math.max(0.8, pr * 0.14), 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(bx + pr * 0.16, by - pr * 0.1, Math.max(0.8, pr * 0.14), 0, Math.PI * 2); g.fill();
    // bolhas subindo
    if (!frozen) {
      const nb = light ? 3 : 5;
      g.fillStyle = 'rgba(198, 250, 234, 0.75)';
      for (let b = 0; b < nb; b++) {
        const ph = (t * (0.42 + b * 0.07) + b * 0.29) % 1;
        const px = x + w * (0.14 + 0.72 * rand01(b * 3.7 + 1.1)) + Math.sin(ph * 6.3 + b) * 3;
        const pyy = y + h - 3 - ph * (h - 8);
        g.beginPath();
        g.arc(px, pyy, Math.max(0.8, h * 0.028 + (b % 2) * 0.7), 0, Math.PI * 2);
        g.fill();
      }
    }
    // reflexo do vidro
    g.fillStyle = 'rgba(220, 250, 244, 0.16)';
    labRR(g, x + w * 0.08, y + 4, Math.max(1.8, w * 0.08), h * 0.55, 2); g.fill();
    g.restore();
    // moldura do tanque
    g.strokeStyle = 'rgba(112, 230, 196, 0.66)';
    g.lineWidth = 1.6;
    labRR(g, x + 0.8, y + 0.8, w - 1.6, h - 1.6, Math.max(1, rad - 0.4)); g.stroke();
    // placa com o nome
    const lh = Math.max(8.5, h * 0.2);
    g.fillStyle = 'rgba(8, 20, 24, 0.86)';
    labRR(g, x + w * 0.16, y + h * 0.72, w * 0.68, lh, 2.5); g.fill();
    g.fillStyle = '#9ff0d2';
    g.font = 'bold ' + (tall ? 9.5 : 8) + 'px ' + LAB_FONT;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(tall ? 'EXPERIMENTO A' : 'EXP. A', cx, y + h * 0.72 + lh * 0.5 + 0.5);
    g.restore();
  }

  // Sala de criogenia (04): 6 cápsulas numeradas 01–06 (03 aberta) + o
  // tanque do Experimento A. Horizontal no retrato (6 em fileira + tanque à
  // esquerda); vertical na paisagem (2 colunas × 3 fileiras + tanque na base).
  function drawLabCryo(rect, t, frozen, light) {
    const g = c;
    const rx = rect[0], ry = rect[1], rw = rect[2], rh = rect[3];
    const horiz = rw / rh > 2.2;
    labRoomShell(g, rx, ry, rw, rh, '#0b2233', '#0f3347', 'rgba(104, 212, 244, 0.50)');
    g.save();
    g.beginPath(); g.rect(rx, ry, rw, rh); g.clip();
    const floorH = horiz ? rh * 0.20 : rh * 0.15;
    g.fillStyle = 'rgba(20, 74, 98, 0.55)';
    g.fillRect(rx, ry + rh - floorH, rw, floorH);
    g.fillStyle = 'rgba(120, 220, 248, 0.22)';
    g.fillRect(rx, ry + rh - floorH, rw, 1.2);
    g.strokeStyle = 'rgba(110, 196, 226, 0.10)';
    g.lineWidth = 1;
    for (let x = rx + 26; x < rx + rw - 6; x += 34) {
      g.beginPath(); g.moveTo(x, ry + 2); g.lineTo(x, ry + rh - floorH); g.stroke();
    }
    // cano de refrigeração no topo
    g.strokeStyle = 'rgba(116, 160, 190, 0.55)';
    g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(rx + 4, ry + 5.5); g.lineTo(rx + rw - 4, ry + 5.5); g.stroke();
    g.strokeStyle = 'rgba(188, 226, 246, 0.32)';
    g.lineWidth = 0.9;
    g.beginPath(); g.moveTo(rx + 4, ry + 4.4); g.lineTo(rx + rw - 4, ry + 4.4); g.stroke();
    if (horiz) {
      const tankW = Math.min(136, rw * 0.19);
      const areaX = rx + tankW + 10;
      const areaW = rw - tankW - 16;
      const slot = areaW / 6;
      const capW = Math.max(12, slot * 0.62);
      const capH = Math.max(26, rh * 0.62);
      const capY = ry + Math.max(24, rh * 0.17);
      for (let i = 0; i < 6; i++) {
        const cxSlot = areaX + slot * (i + 0.5);
        drawLabCapsule(g, cxSlot - capW * 0.5, capY, capW, capH, i, t, frozen, light);
        const open = i === 2;
        const pw = Math.max(20, slot * 0.36), phh = 13;
        g.fillStyle = open ? 'rgba(24, 18, 10, 0.88)' : 'rgba(8, 26, 40, 0.86)';
        labRR(g, cxSlot - pw * 0.5, capY + capH + 5, pw, phh, 2.2); g.fill();
        g.strokeStyle = open ? 'rgba(255, 186, 84, 0.8)' : 'rgba(120, 224, 250, 0.55)';
        g.lineWidth = 1;
        g.stroke();
        g.fillStyle = open ? '#ffc46a' : '#a8e6fa';
        g.font = 'bold 9px ' + LAB_FONT;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(LAB_CRYO_NUMS[i], cxSlot, capY + capH + 5 + phh * 0.5 + 0.5);
      }
      drawLabExpA(g, rx + 10, ry + 26, tankW - 16, rh - 52, t, frozen, light, true);
      g.fillStyle = 'rgba(164, 232, 252, 0.92)';
      g.font = 'bold 11px ' + LAB_FONT;
      g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillText('04 CRIOGENIA', rx + 10, ry + 6);
    } else {
      g.fillStyle = 'rgba(164, 232, 252, 0.92)';
      g.font = 'bold 10px ' + LAB_FONT;
      g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillText('04 CRIOGENIA', rx + 8, ry + 10);
      const baseH = rh * 0.19;
      const gridY = ry + 28;
      const gridH = rh - 28 - baseH - 4;
      const cellH = gridH / 3;
      const colW = (rw - 10) / 2;
      const capW = Math.min(20, colW * 0.34);
      const capH = Math.max(18, cellH * 0.74);
      for (let r = 0; r < 3; r++) {
        for (let col = 0; col < 2; col++) {
          const idx = r * 2 + col;
          const sx = rx + 5 + col * colW;
          const sy = gridY + r * cellH;
          const capX = sx + 5;
          drawLabCapsule(g, capX, sy + 1, capW, capH, idx, t, frozen, light);
          const open = idx === 2;
          g.textAlign = 'left'; g.textBaseline = 'middle';
          g.fillStyle = open ? '#ffc46a' : '#a8e6fa';
          g.font = 'bold 9px ' + LAB_FONT;
          g.fillText(LAB_CRYO_NUMS[idx], capX + capW + 6, sy + capH * 0.34);
          g.fillStyle = open ? 'rgba(255, 196, 106, 0.85)' : 'rgba(150, 204, 228, 0.62)';
          g.font = 'bold 6.5px ' + LAB_FONT;
          g.fillText(open ? 'ABERTA' : 'CRYO', capX + capW + 6, sy + capH * 0.62);
        }
      }
      drawLabExpA(g, rx + 8, ry + rh - baseH + 4, rw - 16, baseH - 9, t, frozen, light, false);
    }
    g.restore();
  }

  function drawLabCrate(g, x, y, w, h) {
    g.save();
    const gr = g.createLinearGradient(x, y, x, y + h);
    gr.addColorStop(0, '#3e5368'); gr.addColorStop(1, '#22344a');
    g.fillStyle = gr;
    labRR(g, x, y, w, h, 2); g.fill();
    g.strokeStyle = 'rgba(12, 22, 34, 0.9)'; g.lineWidth = 1.4; g.stroke();
    g.strokeStyle = 'rgba(126, 166, 196, 0.55)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(x + 2, y + h * 0.5); g.lineTo(x + w - 2, y + h * 0.5); g.stroke();
    g.beginPath(); g.moveTo(x + w * 0.28, y + 1); g.lineTo(x + w * 0.28, y + h - 1); g.stroke();
    g.beginPath(); g.moveTo(x + w * 0.72, y + 1); g.lineTo(x + w * 0.72, y + h - 1); g.stroke();
    g.fillStyle = 'rgba(226, 176, 62, 0.72)';
    g.fillRect(x + w * 0.38, y + h * 0.2, w * 0.24, h * 0.16);
    g.restore();
  }

  function drawLabBarrel(g, cx, baseY, r, h) {
    g.save();
    const gr = g.createLinearGradient(cx - r, 0, cx + r, 0);
    gr.addColorStop(0, '#263c52'); gr.addColorStop(0.45, '#587a98'); gr.addColorStop(1, '#1c2c40');
    g.fillStyle = gr;
    labRR(g, cx - r, baseY - h, r * 2, h, r * 0.42); g.fill();
    g.strokeStyle = 'rgba(10, 18, 28, 0.9)'; g.lineWidth = 1.3; g.stroke();
    g.fillStyle = 'rgba(10, 18, 28, 0.7)';
    g.fillRect(cx - r + 1, baseY - h * 0.68, r * 2 - 2, 1.6);
    g.fillRect(cx - r + 1, baseY - h * 0.28, r * 2 - 2, 1.6);
    g.fillStyle = 'rgba(230, 180, 70, 0.8)';
    g.fillRect(cx - r * 0.45, baseY - h * 0.5, r * 0.9, h * 0.2);
    g.restore();
  }

  // Corredor de acesso (02): piso metálico, cano com fluxo animado, setas
  // que correm para a direita (em direção à porta) e caixotes no início.
  function drawLabCorridor(rect, t, frozen, powerK) {
    const g = c;
    const rx = rect[0], ry = rect[1], rw = rect[2], rh = rect[3];
    labRoomShell(g, rx, ry, rw, rh, '#1c2836', '#232d38', 'rgba(255, 214, 150, 0.45)');
    g.save();
    g.beginPath(); g.rect(rx, ry, rw, rh); g.clip();
    const floorY = ry + rh * 0.66;
    g.fillStyle = 'rgba(44, 52, 60, 0.75)';
    g.fillRect(rx, floorY, rw, rh - (floorY - ry));
    g.fillStyle = 'rgba(255, 214, 150, 0.20)';
    g.fillRect(rx, floorY, rw, 1.4);
    g.strokeStyle = 'rgba(10, 16, 24, 0.55)';
    g.lineWidth = 1.1;
    for (let x = rx + 18; x < rx + rw - 6; x += 26) {
      g.beginPath(); g.moveTo(x, floorY + 2); g.lineTo(x - 7, ry + rh - 1); g.stroke();
    }
    // cano no teto + fluxo animado + juntas
    const py = ry + 10;
    g.strokeStyle = 'rgba(104, 138, 164, 0.85)';
    g.lineWidth = 3.2;
    g.beginPath(); g.moveTo(rx + 4, py); g.lineTo(rx + rw - 4, py); g.stroke();
    g.strokeStyle = 'rgba(180, 214, 236, 0.35)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(rx + 4, py - 1); g.lineTo(rx + rw - 4, py - 1); g.stroke();
    g.fillStyle = 'rgba(255, 226, 170, 0.75)';
    const flowSpan = 46;
    const flowOff = frozen ? 0 : (t * 26) % flowSpan;
    for (let x = rx + flowOff; x < rx + rw - 6; x += flowSpan) {
      const sx = Math.max(rx + 4, x);
      const sw = Math.min(12, rx + rw - 4 - sx);
      if (sw > 1) g.fillRect(sx, py - 1.7, sw, 3.4);
    }
    g.fillStyle = 'rgba(22, 34, 48, 0.9)';
    for (let x = rx + 22; x < rx + rw - 8; x += 48) g.fillRect(x, py - 3, 3, 6);
    // setas de fluxo no piso (correm para a direita, em direção à porta)
    const ay = ry + rh * 0.80;
    const span = 32;
    const off = frozen ? 0 : (t * 22) % span;
    for (let ax = rx + 8 + off; ax < rx + rw - 14; ax += span) {
      const near = Math.max(0, 1 - Math.max(0, (rx + rw) - ax) / 46);
      const pulse = frozen ? 0.8 : 0.55 + 0.45 * Math.sin(t * 3.1 - ax * 0.18);
      const a = Math.min(1, (0.28 + 0.55 * near + 0.3 * pulse * near) * (0.25 + 0.75 * powerK));
      g.strokeStyle = 'rgba(255, 208, 128, ' + a.toFixed(3) + ')';
      g.lineWidth = 2.4;
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath();
      g.moveTo(ax, ay - 5); g.lineTo(ax + 6, ay); g.lineTo(ax, ay + 5);
      g.stroke();
    }
    // caixotes e tambor no início do corredor
    const k = Math.min(1, rh / 120);
    const baseY = ry + rh - 8 * k;
    drawLabCrate(g, rx + 8, baseY - 22 * k, 24 * k, 22 * k);
    drawLabCrate(g, rx + 13, baseY - 36 * k, 17 * k, 14 * k);
    drawLabBarrel(g, rx + 43 * k + 4, baseY, 8.5 * k, 22 * k);
    // faixa de perigo junto à porta
    for (let i = 0; i < 5; i++) {
      g.fillStyle = i % 2 ? 'rgba(24, 30, 38, 0.9)' : 'rgba(226, 176, 62, 0.82)';
      const sx = rx + rw - 16 - (4 - i) * 3.2;
      g.beginPath();
      g.moveTo(sx, ry + rh - 9); g.lineTo(sx + 3.2, ry + rh - 9); g.lineTo(sx + 7.5, ry + rh - 1); g.lineTo(sx + 4.3, ry + rh - 1); g.closePath(); g.fill();
    }
    // rótulo
    g.fillStyle = 'rgba(255, 222, 168, 0.92)';
    g.font = 'bold ' + (rw >= 400 ? 13 : 10) + 'px ' + LAB_FONT;
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText('02 CORREDOR DE ACESSO', rx + 8, ry + 16);
    g.restore();
  }
  // Engrenagem simples (dentes em retângulos girados + aro + cubo).
  function drawLabGear(g, cx, cy, r, teeth, ang, col, hi) {
    g.save();
    g.translate(cx, cy);
    g.rotate(ang);
    g.fillStyle = col;
    g.strokeStyle = hi;
    g.lineWidth = 1;
    for (let i = 0; i < teeth; i++) {
      g.save();
      g.rotate((i / teeth) * Math.PI * 2);
      g.fillRect(r * 0.86, -r * 0.17, r * 0.28, r * 0.34);
      g.restore();
    }
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = 'rgba(8, 16, 26, 0.85)';
    g.beginPath(); g.arc(0, 0, r * 0.36, 0, Math.PI * 2); g.fill();
    g.fillStyle = hi;
    g.beginPath(); g.arc(0, 0, r * 0.15, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // Braço robótico articulado (ombro → cotovelo → punho → garras), com
  // juntas metálicas e LED âmbar no punho. `t` = 0 congela a pose.
  function drawLabArm(g, t, frozen) {
    const sw = frozen ? 0 : Math.sin(t * 0.8);
    const a1 = -1.22 + 0.26 * sw;
    const a2 = 0.95 + 0.34 * (frozen ? 0 : Math.sin(t * 0.8 + 1.05));
    const sx = 45, sy = 124;
    const ex = sx + Math.cos(a1) * 32, ey = sy + Math.sin(a1) * 32;
    const a3 = a1 + a2;
    const wx = ex + Math.cos(a3) * 28, wy = ey + Math.sin(a3) * 28;
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // pedestal
    g.fillStyle = '#263c52';
    labRR(g, 28, 138, 34, 12, 3); g.fill();
    g.fillStyle = '#3d5872';
    labRR(g, 35, 129, 20, 10, 2.5); g.fill();
    g.strokeStyle = 'rgba(10, 18, 28, 0.85)';
    g.lineWidth = 1.3;
    g.stroke();
    // braços (contorno escuro + corpo aço + brilho)
    const seg = (x0, y0, x1, y1, w) => {
      g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = w + 2.4;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      g.strokeStyle = '#7d98ae'; g.lineWidth = w;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      g.strokeStyle = 'rgba(206, 226, 240, 0.55)'; g.lineWidth = Math.max(1, w * 0.24);
      g.beginPath(); g.moveTo(x0 - 1, y0 - 1); g.lineTo(x1 - 1, y1 - 1); g.stroke();
    };
    seg(sx, sy, ex, ey, 6.6);
    seg(ex, ey, wx, wy, 5.4);
    // juntas
    const joint = (x, y, r) => {
      g.fillStyle = '#122234'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#a8c2d6'; g.beginPath(); g.arc(x, y, r * 0.62, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#1c3044'; g.beginPath(); g.arc(x, y, r * 0.24, 0, Math.PI * 2); g.fill();
    };
    joint(sx, sy, 6.4);
    joint(ex, ey, 5.2);
    joint(wx, wy, 4.2);
    // garras (duas pinças abertas/fechando devagar)
    const grip = 0.38 + (frozen ? 0 : 0.12 * Math.sin(t * 1.9));
    for (let side = -1; side <= 1; side += 2) {
      const ga = a3 + side * grip;
      g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = 4.2;
      g.beginPath(); g.moveTo(wx + Math.cos(a3) * 2, wy + Math.sin(a3) * 2); g.lineTo(wx + Math.cos(ga) * 12, wy + Math.sin(ga) * 12); g.stroke();
      g.strokeStyle = '#c4d8e8'; g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(wx + Math.cos(a3) * 2, wy + Math.sin(a3) * 2); g.lineTo(wx + Math.cos(ga) * 12, wy + Math.sin(ga) * 12); g.stroke();
    }
    // LED âmbar no punho
    const led = frozen ? 0.8 : 0.45 + 0.55 * Math.abs(Math.sin(t * 2.6));
    g.fillStyle = 'rgba(255, 190, 90, ' + led.toFixed(3) + ')';
    g.beginPath(); g.arc(wx, wy, 2.1, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // Projeto Ícaro (androide incompleto na bancada): torso com cavidade e
  // núcleo pulsante, encaixe vazio do braço direito com fios, metade da
  // cabeça e olho âmbar piscando.
  function drawLabIcaro(g, t, frozen) {
    const pulse = frozen ? 0.7 : 0.5 + 0.5 * Math.sin(t * 2.4);
    g.save();
    // suporte/bancada
    g.fillStyle = '#2a3a4a';
    labRR(g, 106, 148, 46, 10, 2.5); g.fill();
    g.strokeStyle = 'rgba(226, 176, 62, 0.75)'; g.lineWidth = 1.4; g.stroke();
    g.fillStyle = '#1a2836';
    g.fillRect(126, 124, 8, 24);
    // braço esquerdo (único montado)
    g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = 8;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(112, 116); g.lineTo(103, 132); g.lineTo(106, 146); g.stroke();
    g.strokeStyle = '#6e8aa2'; g.lineWidth = 5.4;
    g.beginPath(); g.moveTo(112, 116); g.lineTo(103, 132); g.lineTo(106, 146); g.stroke();
    g.fillStyle = '#8aa6bc'; g.beginPath(); g.arc(112, 115, 5.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#122234'; g.beginPath(); g.arc(112, 115, 2.2, 0, Math.PI * 2); g.fill();
    // torso (placa de peito)
    const tg = g.createLinearGradient(108, 110, 148, 148);
    tg.addColorStop(0, '#86a2b8'); tg.addColorStop(0.5, '#55728a'); tg.addColorStop(1, '#2c455c');
    g.fillStyle = tg;
    g.beginPath();
    g.moveTo(112, 110); g.lineTo(144, 110); g.lineTo(148, 126); g.lineTo(140, 146); g.lineTo(116, 146); g.lineTo(108, 126);
    g.closePath(); g.fill();
    g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = 1.6; g.stroke();
    // frisos do peito
    g.strokeStyle = 'rgba(20, 36, 52, 0.65)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(114, 118); g.lineTo(126, 118); g.stroke();
    g.beginPath(); g.moveTo(132, 118); g.lineTo(143, 118); g.stroke();
    // encaixe vazio do braço direito + fios pendurados
    g.fillStyle = '#0b1622';
    g.beginPath(); g.arc(146, 116, 6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(226, 176, 62, 0.85)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(148, 118); g.quadraticCurveTo(158, 126, 154, 138); g.stroke();
    g.strokeStyle = 'rgba(110, 206, 236, 0.8)';
    g.beginPath(); g.moveTo(150, 114); g.quadraticCurveTo(160, 118, 158, 130); g.stroke();
    // cavidade do peito + núcleo pulsante do Projeto Ícaro
    g.fillStyle = '#07111c';
    g.beginPath(); g.ellipse(128, 128, 9, 11, 0, 0, Math.PI * 2); g.fill();
    g.save();
    g.globalCompositeOperation = 'lighter';
    const cr = 16 + pulse * 5;
    const cg = g.createRadialGradient(128, 128, 0, 128, 128, cr);
    cg.addColorStop(0, 'rgba(120, 232, 255, ' + (0.55 + 0.35 * pulse).toFixed(3) + ')');
    cg.addColorStop(1, 'rgba(120, 232, 255, 0)');
    g.fillStyle = cg;
    g.beginPath(); g.arc(128, 128, cr, 0, Math.PI * 2); g.fill();
    g.restore();
    g.fillStyle = mixRgb([120, 232, 255], [255, 214, 120], pulse * 0.65);
    g.beginPath(); g.arc(128, 128, 4.4, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.8)';
    g.beginPath(); g.arc(127, 127, 1.4, 0, Math.PI * 2); g.fill();
    // anéis do núcleo girando/contraindo
    g.strokeStyle = 'rgba(150, 236, 255, 0.8)';
    g.lineWidth = 1.1;
    for (let k = 0; k < 3; k++) {
      const rr = 7 + k * 1.8 + (frozen ? 0 : Math.sin(t * 2.2 + k * 1.7) * 1.3);
      const a0 = (frozen ? 0 : t * (1.1 + k * 0.35)) + k * 2.1;
      g.beginPath(); g.arc(128, 128, rr, a0, a0 + 1.15); g.stroke();
    }
    // pescoço + metade da cabeça (tampa) e olho âmbar
    g.fillStyle = '#1a2c3e';
    g.fillRect(122, 103, 12, 8);
    g.save();
    g.translate(128, 103);
    g.rotate(-0.14);
    g.fillStyle = '#63819a';
    g.beginPath(); g.arc(0, 0, 11, Math.PI, 0); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = 'rgba(206, 228, 242, 0.35)';
    g.beginPath(); g.arc(-3, -4, 5, Math.PI * 1.05, Math.PI * 1.6); g.stroke();
    g.restore();
    const eye = frozen ? 0.8 : 0.4 + 0.6 * Math.abs(Math.sin(t * 1.8 + 0.6));
    g.fillStyle = 'rgba(255, 184, 84, ' + eye.toFixed(3) + ')';
    g.beginPath(); g.arc(128, 100.5, 2.1, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // Faíscas elétricas ocasionais (explosões curtas e determinísticas) em
  // três emissores: garras do braço, núcleo do Ícaro e base do braço.
  function drawLabSparks(g, t, frozen) {
    if (frozen) return;
    const em = [[86, 86], [128, 128], [48, 132]];
    const tick = Math.floor(t * 20);
    for (let i = 0; i < em.length; i++) {
      const per = 2.1 + i * 0.5;
      const ph = (t + i * 0.77) % per;
      if (ph > 0.24) continue;
      const k = ph / 0.24;
      const a = Math.max(0, 1 - k) * (0.55 + 0.45 * Math.sin(k * 37));
      const ex = em[i][0], ey = em[i][1];
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = 'rgba(255, 228, 150, ' + Math.min(1, a).toFixed(3) + ')';
      g.lineWidth = 1.3;
      g.lineCap = 'round';
      for (let r = 0; r < 4; r++) {
        const ang = r * 1.7 + i * 0.9 + tick * 0.35;
        const len = (5 + 8 * k) * (0.7 + 0.5 * rand01(r * 3.1 + i + tick * 0.37));
        g.beginPath();
        g.moveTo(ex + Math.cos(ang) * 2, ey + Math.sin(ang) * 2);
        g.lineTo(ex + Math.cos(ang) * len, ey + Math.sin(ang) * len);
        g.stroke();
      }
      g.restore();
    }
  }

  // Desenho nativo da sala de robótica (05) em coordenadas locais 214×228:
  // braço articulado (esq.), monitor com osciloscópio (topo), Projeto Ícaro
  // (centro/base), engrenagens (dir.), caixa de ferramentas e faíscas.
  function drawLabRobotDesign(g, t, frozen) {
    // parede de fundo: painéis e canos
    g.strokeStyle = 'rgba(140, 170, 196, 0.12)';
    g.lineWidth = 1;
    for (let x = 30; x < 214; x += 36) {
      g.beginPath(); g.moveTo(x, 2); g.lineTo(x, 150); g.stroke();
    }
    g.strokeStyle = 'rgba(104, 138, 164, 0.65)';
    g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(4, 7); g.lineTo(210, 7); g.stroke();
    g.strokeStyle = 'rgba(190, 224, 246, 0.28)';
    g.lineWidth = 0.9;
    g.beginPath(); g.moveTo(4, 5.9); g.lineTo(210, 5.9); g.stroke();
    // piso
    const fg = g.createLinearGradient(0, 150, 0, 228);
    fg.addColorStop(0, '#2a2f33'); fg.addColorStop(1, '#1b232c');
    g.fillStyle = fg;
    g.fillRect(0, 150, 214, 78);
    for (let i = 0; i < 12; i++) {
      g.fillStyle = i % 2 ? 'rgba(20, 26, 32, 0.9)' : 'rgba(226, 176, 62, 0.8)';
      g.fillRect(4 + i * 17.2, 150, 17.2, 2.6);
    }
    g.strokeStyle = 'rgba(10, 16, 24, 0.55)';
    g.lineWidth = 1;
    for (let x = 20; x < 214; x += 34) {
      g.beginPath(); g.moveTo(x, 153); g.lineTo(x - 8, 228); g.stroke();
    }
    // rótulo
    g.fillStyle = 'rgba(255, 210, 140, 0.94)';
    g.font = 'bold 10px ' + LAB_FONT;
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText('05 ROBOTICA', 8, 15);
    // engrenagens (direita) sobre uma placa
    g.fillStyle = 'rgba(12, 22, 32, 0.72)';
    labRR(g, 174, 46, 20, 58, 3); g.fill();
    const sp = frozen ? 0 : t;
    drawLabGear(g, 185, 62, 12.5, 8, sp * 0.9, '#4b657e', 'rgba(168, 200, 224, 0.75)');
    drawLabGear(g, 191, 91, 8.6, 7, -sp * 0.9 * (12.5 / 8.6) + 0.3, '#3d556c', 'rgba(168, 200, 224, 0.65)');
    // monitor com osciloscópio (topo, centro-direita)
    g.fillStyle = '#0b131a';
    labRR(g, 116, 24, 62, 42, 4); g.fill();
    g.strokeStyle = 'rgba(126, 158, 184, 0.7)'; g.lineWidth = 1.4; g.stroke();
    g.fillStyle = '#04140e';
    g.fillRect(121, 29, 52, 28);
    g.strokeStyle = 'rgba(90, 210, 160, 0.18)'; g.lineWidth = 0.8;
    for (let gy = 34; gy < 57; gy += 6) { g.beginPath(); g.moveTo(121, gy); g.lineTo(173, gy); g.stroke(); }
    g.strokeStyle = 'rgba(104, 244, 186, 0.92)';
    g.lineWidth = 1.5;
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i <= 30; i++) {
      const wx = 122 + (i / 30) * 50;
      const amp = 5.5 * (0.55 + 0.45 * Math.sin(i * 0.22 + (frozen ? 0 : t * 1.3)));
      const wy = 43 + Math.sin(i * 0.62 + (frozen ? 0 : t * 4.4)) * amp;
      if (i === 0) g.moveTo(wx, wy); else g.lineTo(wx, wy);
    }
    g.stroke();
    // LEDs do monitor
    for (let i = 0; i < 3; i++) {
      const on = frozen ? 0.7 : 0.3 + 0.7 * Math.abs(Math.sin(t * (1.7 + i * 0.6) + i * 1.4));
      g.fillStyle = i === 1 ? 'rgba(255, 190, 90, ' + on.toFixed(3) + ')' : 'rgba(110, 232, 255, ' + on.toFixed(3) + ')';
      g.beginPath(); g.arc(156 + i * 8, 61.5, 1.7, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = '#263a4e';
    g.fillRect(144, 66, 6, 10);
    labRR(g, 134, 75, 26, 5, 2); g.fill();
    g.fillStyle = 'rgba(255, 210, 140, 0.78)';
    g.font = 'bold 7px ' + LAB_FONT;
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText('MONITOR', 147, 83);
    // braço robótico (esquerda)
    drawLabArm(g, t, frozen);
    // Projeto Ícaro (centro)
    drawLabIcaro(g, t, frozen);
    g.fillStyle = 'rgba(255, 210, 140, 0.86)';
    g.font = 'bold 7.5px ' + LAB_FONT;
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText('PROJETO ICARO', 128, 161);
    // caixa de ferramentas + bobina de cabo (canto inferior esquerdo)
    g.fillStyle = '#2c4258';
    labRR(g, 10, 196, 28, 20, 2.5); g.fill();
    g.strokeStyle = 'rgba(12, 22, 34, 0.9)'; g.lineWidth = 1.3; g.stroke();
    g.fillStyle = '#7c9ab4';
    g.fillRect(10, 201, 28, 2.4);
    g.fillStyle = '#e2b03e';
    g.fillRect(20, 207, 8, 3.6);
    g.strokeStyle = 'rgba(120, 158, 186, 0.8)'; g.lineWidth = 1.8;
    g.beginPath(); g.arc(56, 208, 8, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(56, 208, 4.2, 0, Math.PI * 2); g.stroke();
    // cabos no piso
    g.strokeStyle = 'rgba(8, 14, 22, 0.85)'; g.lineWidth = 2.2;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(62, 210); g.quadraticCurveTo(94, 222, 116, 178); g.stroke();
    g.beginPath(); g.moveTo(152, 172); g.quadraticCurveTo(176, 182, 198, 196); g.stroke();
    // faíscas
    drawLabSparks(g, t, frozen);
  }

  // Sala de robótica (05): o desenho nativo 214×228 é escalado/centralizado
  // no retângulo da sala (paisagem 214×228; retrato 300×220), com o piso
  // estendido por toda a largura da sala.
  function drawLabRobot(rect, t, frozen) {
    const g = c;
    const rx = rect[0], ry = rect[1], rw = rect[2], rh = rect[3];
    labRoomShell(g, rx, ry, rw, rh, '#231d17', '#1a2a36', 'rgba(255, 190, 96, 0.5)');
    g.save();
    g.beginPath(); g.rect(rx, ry, rw, rh); g.clip();
    const s = Math.min(rw / 214, rh / 228);
    const ox = rx + (rw - 214 * s) * 0.5, oy = ry + (rh - 228 * s) * 0.5;
    const floorY = oy + 152.6 * s;
    const fg = g.createLinearGradient(0, floorY, 0, ry + rh);
    fg.addColorStop(0, '#2a2f33'); fg.addColorStop(1, '#1b232c');
    g.fillStyle = fg;
    g.fillRect(rx, floorY, rw, ry + rh - floorY);
    g.save();
    g.translate(ox, oy);
    g.scale(s, s);
    drawLabRobotDesign(g, t, frozen);
    g.restore();
    g.restore();
  }
  // Porta blindada leste (batente + vão + folhas que fecham de cima/baixo
  // conforme doorOpen + trava central + luz de status + rótulo "ENTRADA").
  function drawLabDoor(door, doorOpen, t, frozen) {
    if (!door) return;
    const g = c;
    const dx = Number(door.x), dy = Number(door.y);
    const hw = Math.max(6, Number(door.w) || 12);
    const hh = Math.max(30, Number(door.h) || 84);
    const x0 = dx - hw * 0.5, y0 = dy - hh * 0.5;
    const closed = Math.max(0, Math.min(1, 1 - doorOpen));
    g.save();
    // batente externo
    g.fillStyle = '#2a4158';
    labRR(g, x0 - 4, y0 - 5, hw + 8, hh + 10, 3); g.fill();
    g.strokeStyle = 'rgba(150, 190, 220, 0.6)'; g.lineWidth = 1.4; g.stroke();
    // vão escuro
    g.fillStyle = '#040d16';
    g.fillRect(x0, y0, hw, hh);
    // folhas blindadas
    if (closed > 0.001) {
      const leafH = hh * 0.5 * closed;
      for (let side = 0; side < 2; side++) {
        const ly = side === 0 ? y0 : dy + hh * 0.5 - leafH;
        const lg = g.createLinearGradient(x0, 0, x0 + hw, 0);
        lg.addColorStop(0, '#1d3044'); lg.addColorStop(0.5, '#3d5a74'); lg.addColorStop(1, '#182a3c');
        g.fillStyle = lg;
        g.fillRect(x0, ly, hw, leafH);
        g.fillStyle = 'rgba(8, 16, 26, 0.75)';
        for (let k = 1; k <= 2; k++) {
          g.fillRect(x0 + 1, ly + (leafH * k) / 3 - 0.7, hw - 2, 1.4);
        }
        const ey = side === 0 ? ly + leafH - 4 : ly;
        for (let k = 0; k < 4; k++) {
          g.fillStyle = k % 2 ? 'rgba(22, 30, 40, 0.95)' : 'rgba(232, 180, 64, 0.92)';
          g.fillRect(x0 + (k * hw) / 4, ey, hw / 4 + 0.3, 4);
        }
        g.fillStyle = 'rgba(190, 224, 246, 0.55)';
        g.fillRect(x0, side === 0 ? ly + leafH - 5 : ly + 4, hw, 1);
      }
      if (closed > 0.9) {
        const ph = frozen ? 0.8 : 0.55 + 0.45 * Math.sin(t * 3.4);
        g.fillStyle = 'rgba(255, 120, 96, ' + ph.toFixed(3) + ')';
        g.beginPath(); g.arc(dx, dy, 2.2, 0, Math.PI * 2); g.fill();
      }
    }
    // luz de status acima do batente (ciano = aberta; vermelha = fechando/fechada)
    const lampY = y0 - 9;
    const lp = frozen ? 0.85 : 0.55 + 0.45 * Math.sin(t * (closed > 0.01 ? 5.2 : 2.2) + 0.5);
    const lampCol = closed > 0.01 ? [255, 128, 96] : [112, 232, 255];
    g.fillStyle = 'rgba(6, 12, 20, 0.9)';
    labRR(g, dx - hw * 0.7, lampY - 2.6, hw * 1.4, 5.2, 2.2); g.fill();
    g.fillStyle = rgba(lampCol, 0.35 + 0.65 * lp);
    g.beginPath(); g.arc(dx, lampY, 1.8, 0, Math.PI * 2); g.fill();
    // rótulo
    g.fillStyle = 'rgba(180, 224, 246, 0.86)';
    g.font = 'bold 8px ' + LAB_FONT;
    g.textAlign = 'center'; g.textBaseline = 'bottom';
    g.fillText('ENTRADA', dx, lampY - 5);
    g.restore();
  }

  // Brilho radial (aditivo) de cada sala fechada, em px de tela; segue o
  // estado da energia (powerK) e um leve tremor de lâmpada (flicker).
  function drawLabRoomGlows(V, t, frozen, powerK) {
    if (!(powerK > 0.004)) return;
    const g = c;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < V.rooms.length; i++) {
      const room = V.rooms[i];
      if (!room || !Array.isArray(room.rect) || room.rect.length < 4) continue;
      const r = room.rect;
      const rw = r[2] * V.ux, rh = r[3] * V.uy;
      const rx = Math.max(6, rw * 0.62), ry = Math.max(6, rh * 0.62);
      const fl = Math.max(0, Number(room.flicker) || 0);
      const pulse = frozen ? 1 : 1 + fl * (Math.sin(t * 2.3 + i * 1.9) * 0.7 + Math.sin(t * 6.1 + i * 0.7) * 0.3);
      const a = Math.max(0, (Number(room.alpha) || 0.16) * powerK * pulse);
      if (a < 0.004) continue;
      const col = Array.isArray(room.color) && room.color.length >= 3 ? room.color : [110, 224, 255];
      g.save();
      g.translate(labSx(V, r[0]) + rw * 0.5, labSy(V, r[1]) + rh * 0.5);
      g.scale(rx / 100, ry / 100);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
      grad.addColorStop(0, rgba(col, Math.min(1, a * 1.25)));
      grad.addColorStop(0.52, rgba(col, Math.min(1, a * 0.62)));
      grad.addColorStop(1, rgba(col, 0));
      g.fillStyle = grad;
      g.beginPath(); g.arc(0, 0, 100, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    g.restore();
  }

  // Feixes de luz que entram pela porta leste (polígonos `shafts[].pts` em
  // unidades do tabuleiro, mapeados para px de tela). `overArena` desenha a
  // versão suave no #arenaFront (luz atravessando o tabuleiro); no fundo
  // inclui poeira suspensa.
  function drawLabShafts(V, t, frozen, k, overArena) {
    const shafts = V.g.shafts;
    if (!Array.isArray(shafts) || !(k > 0.004)) return;
    const g = c;
    const gain = overArena ? 0.34 : 0.52;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < shafts.length; i++) {
      const sh = shafts[i];
      if (!sh || !Array.isArray(sh.pts) || sh.pts.length < 3) continue;
      const pulse = frozen ? 1 : 0.84 + 0.16 * Math.sin(t * (0.95 + i * 0.27) + i * 1.6);
      const a = Math.max(0, (Number(sh.alpha) || 0.3) * k * pulse * gain);
      if (a < 0.003) continue;
      let minX = Infinity, maxX = -Infinity;
      const pts = [];
      for (let p = 0; p < sh.pts.length; p++) {
        const pt = sh.pts[p];
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = labSx(V, pt[0]), y = labSy(V, pt[1]);
        pts.push([x, y]);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      if (pts.length < 3 || !(maxX > minX)) continue;
      const grad = g.createLinearGradient(maxX, 0, minX, 0);
      grad.addColorStop(0, 'rgba(206, 242, 255, ' + Math.min(1, a).toFixed(3) + ')');
      grad.addColorStop(0.45, 'rgba(158, 224, 250, ' + Math.min(1, a * 0.62).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(120, 194, 236, ' + Math.min(1, a * 0.08).toFixed(3) + ')');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let p = 1; p < pts.length; p++) g.lineTo(pts[p][0], pts[p][1]);
      g.closePath();
      g.fill();
    }
    // Poeira suspensa nos feixes (só no fundo, nunca sobre o tabuleiro).
    if (!overArena && !frozen && k > 0.05) {
      const door = V.g.door;
      if (door) {
        const light = !!fxLoadTier;
        const nd = light ? 8 : 14;
        const dirX = V.portrait ? -0.10 : -0.30;
        const dirY = V.portrait ? -0.26 : 0.03;
        for (let i = 0; i < nd; i++) {
          const seed = i * 6.317 + 1.3;
          const cyc = (t * (0.04 + (i % 4) * 0.01) + rand01(seed)) % 1;
          const ax = door.x + dirX * 720 * cyc;
          const ay = door.y + dirY * 624 * cyc + (rand01(seed * 3.1) * 2 - 1) * (20 + 70 * cyc) + Math.sin(t * 0.9 + seed) * 8;
          const tw = 0.5 + 0.5 * Math.sin(t * (2.1 + (i % 3) * 0.6) + seed * 2.3);
          const al = Math.max(0, Math.min(0.6, k * (0.10 + 0.28 * tw)));
          g.fillStyle = 'rgba(214, 244, 255, ' + al.toFixed(3) + ')';
          g.beginPath();
          g.arc(labSx(V, ax), labSy(V, ay), Math.max(0.9, 2.4 * V.ux), 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    g.restore();
  }

  // Poça de luz fria que a porta aberta derrama na neve externa.
  function drawLabPool(V, t, frozen, k) {
    const pool = V.g.pool;
    if (!pool || !(k > 0.004)) return;
    const x = labSx(V, pool.x), y = labSy(V, pool.y);
    const rx = Math.max(6, (Number(pool.rx) || 96) * V.ux * 1.05);
    const ry = Math.max(6, (Number(pool.ry) || 82) * V.uy * 1.05);
    const pulse = frozen ? 1 : 0.88 + 0.12 * Math.sin(t * 1.3 + 0.4);
    const a = 0.34 * k * pulse;
    if (a < 0.004) return;
    const g = c;
    g.save();
    g.translate(x, y);
    g.scale(rx / 100, ry / 100);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
    grad.addColorStop(0, 'rgba(204, 240, 255, ' + a.toFixed(3) + ')');
    grad.addColorStop(0.5, 'rgba(140, 210, 242, ' + (a * 0.5).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(90, 160, 210, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, 100, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  // Fresta acesa da porta leste: halo radial + linha vertical clara (escala
  // com doorK = (1 − darkness) × doorOpen; some quando a porta fecha).
  function drawLabDoorGlow(V, t, frozen, k) {
    const door = V.g.door;
    if (!door || !(k > 0.004)) return;
    const g = c;
    const dx = labSx(V, door.x), dy = labSy(V, door.y);
    const hh = Math.max(8, (Number(door.h) || 84) * 0.5 * V.uy);
    const pulse = frozen ? 1 : 0.86 + 0.14 * Math.sin(t * 2.1 + 0.7);
    const a = Math.max(0, k * pulse);
    const rx = Math.max(20, hh * 1.05), ry = Math.max(24, hh * 1.35);
    g.save();
    g.translate(dx, dy);
    g.scale(rx / 100, ry / 100);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
    grad.addColorStop(0, 'rgba(214, 246, 255, ' + (0.70 * a).toFixed(3) + ')');
    grad.addColorStop(0.4, 'rgba(150, 222, 248, ' + (0.34 * a).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(90, 170, 220, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, 100, 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.save();
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(214, 246, 255, ' + (0.85 * a).toFixed(3) + ')';
    g.lineWidth = Math.max(1.6, (Number(door.w) || 12) * 0.28 * V.ux);
    g.beginPath();
    g.moveTo(dx, dy - hh * 0.78);
    g.lineTo(dx, dy + hh * 0.78);
    g.stroke();
    g.restore();
  }
  // Riscos de vento + granizo/neve em coordenadas de tela. `k` = opacidade
  // (0..1), `rate` = velocidade relativa; `bold` reforça comprimento e
  // espessura. Sempre chamado dentro de withLabOut (nada sobre o laboratório).
  function labSnowPass(t, k, rate, nStreaks, nFlakes, bold, seedBase) {
    const g = c;
    const u = Math.max(0.65, Math.min(1.65, vh / 864));
    const diag = 0.34;
    g.save();
    g.lineCap = 'round';
    for (let i = 0; i < nStreaks; i++) {
      const si = i + seedBase;
      const seed = si * 3.173 + 1.7;
      const speed = (560 + (i % 5) * 130) * (0.8 + 0.4 * rand01(seed * 1.7)) * rate;
      const len = (64 + (i % 4) * 30 + 36 * rand01(seed * 2.9)) * u * bold;
      const pad = 90 * u;
      const span = vw + len + pad * 2;
      const raw = (t * speed * u + si * 211.7) % span;
      const x = vw + pad - raw;
      const ySpan = vh + 160 * u;
      const y = ((rand01(seed * 5.7 + 0.3) * ySpan + raw * diag + si * 37.1) % ySpan) - 80 * u;
      const edge = Math.min(1, raw / (120 * u), (span - raw) / (110 * u));
      if (edge <= 0.03) continue;
      const gust = 0.72 + 0.28 * Math.sin(t * (1.5 + (i % 4) * 0.5) + seed * 2.6);
      const al = Math.min(0.6, k * edge * gust * (0.12 + 0.16 * rand01(seed * 7.9)) * bold);
      g.strokeStyle = 'rgba(226, 244, 255, ' + al.toFixed(3) + ')';
      g.lineWidth = (0.9 + 1.7 * rand01(seed * 9.1)) * u * Math.sqrt(bold);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - len, y + len * diag);
      g.stroke();
    }
    for (let i = 0; i < nFlakes; i++) {
      const si = i + seedBase + 500;
      const seed = si * 5.731 + 3.1;
      const speed = (190 + (i % 6) * 46) * (0.75 + 0.5 * rand01(seed * 2.3)) * rate;
      const pad = 40 * u;
      const span = vw + pad * 2;
      const raw = (t * speed * u + si * 137.3) % span;
      const x = vw + pad - raw;
      const ySpan = vh + 60 * u;
      const y = ((rand01(seed * 4.1) * ySpan + raw * diag + Math.sin(t * 0.9 + seed * 5.1) * 12 * u) % ySpan) - 30 * u;
      const edge = Math.min(1, raw / (40 * u), (span - raw) / (40 * u));
      if (edge <= 0.03) continue;
      const tw = 0.55 + 0.45 * Math.sin(t * (2.4 + (i % 4) * 0.6) + seed * 1.9);
      const al = Math.min(0.75, k * edge * (0.20 + 0.42 * tw) * (0.85 + 0.3 * bold));
      const r = (0.9 + (i % 4) * 0.55) * u * (0.85 + 0.22 * bold);
      g.fillStyle = 'rgba(232, 247, 255, ' + al.toFixed(3) + ')';
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  // Véu direcional da nevasca (azul-acinzentado claro): levanta a leitura de
  // "muito vento/neve" do lado externo sem clarear o laboratório/arena.
  function drawLabHaze(V, blizzard) {
    if (!(blizzard > 0.004)) return;
    const g = c;
    const a = 0.13 * blizzard;
    g.save();
    const grad = V.portrait
      ? g.createLinearGradient(0, vh, vw, 0)
      : g.createLinearGradient(vw, 0, 0, vh * 0.4);
    grad.addColorStop(0, 'rgba(196, 230, 248, ' + a.toFixed(3) + ')');
    grad.addColorStop(0.45, 'rgba(164, 208, 234, ' + (a * 0.5).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(150, 196, 224, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, vw, vh);
    g.restore();
  }

  // Chegada da nevasca (2 s antes do evento): frente de vento entrando pela
  // direita (paisagem) ou de cima (retrato), com rajadas compridas e véu
  // azul-acinzentado que cresce conforme `arriving` 0..1; emenda na nevasca.
  function drawLabArrival(V, t, frozen, arriving) {
    const k = Math.max(0, Math.min(1, Number(arriving) || 0));
    if (!(k > 0.004)) return;
    const g = c;
    const u = Math.max(0.65, Math.min(1.65, vh / 864));
    g.save();
    const front = V.portrait
      ? g.createLinearGradient(0, 0, vw * 0.55, vh * 0.5)
      : g.createLinearGradient(vw, 0, vw * 0.25, 0);
    front.addColorStop(0, 'rgba(18, 34, 54, ' + (0.42 * k).toFixed(3) + ')');
    front.addColorStop(0.35, 'rgba(150, 194, 224, ' + (0.24 * k).toFixed(3) + ')');
    front.addColorStop(1, 'rgba(190, 224, 246, 0)');
    g.fillStyle = front;
    g.fillRect(0, 0, vw, vh);
    const n = 16;
    g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const seed = i * 4.173 + 2.9;
      const speed = (1.25 + 0.5 * rand01(seed * 1.3)) * (0.7 + 0.6 * k);
      const ph = frozen ? rand01(seed * 9.7) : ((t * speed + rand01(seed * 3.1)) % 1);
      const len = (90 + 90 * rand01(seed * 5.3)) * u * (0.45 + 0.75 * k);
      const pad = 110 * u;
      const x = vw + pad - ph * (vw + pad * 2);
      const y = V.portrait
        ? (0.06 + 0.46 * rand01(seed * 7.1)) * vh + ph * vh * 0.34 + Math.sin(t * 1.1 + seed) * 12
        : (0.05 + 0.85 * rand01(seed * 7.1)) * vh - ph * vh * 0.12 + Math.sin(t * 0.9 + seed) * 14;
      const edge = Math.min(1, ph / 0.12, (1 - ph) / 0.12);
      if (edge <= 0.02) continue;
      const al = Math.min(0.62, k * edge * (0.26 + 0.3 * rand01(seed * 2.7)));
      g.strokeStyle = 'rgba(232, 247, 255, ' + al.toFixed(3) + ')';
      g.lineWidth = (1.1 + 1.9 * rand01(seed * 6.1)) * u;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - len, y + len * (V.portrait ? 0.55 : 0.3));
      g.stroke();
    }
    g.restore();
  }

  // Clima do exterior (sempre ativo; intensifica na chegada e na nevasca):
  // flocos leves constantes + frente de chegada (2 s antes) + nevasca cheia
  // (véu + riscos + granizo) quando blizzard > 0. Tudo recortado FORA da
  // pegada do laboratório — a arena nunca recebe neve.
  function drawLabWeather(V, t, frozen, blizzard, arriving) {
    if (frozen) return;
    const light = !!fxLoadTier;
    const b = Math.max(0, Math.min(1, blizzard));
    const a = Math.max(0, Math.min(1, Number(arriving) || 0));
    withLabOut(V, () => {
      if (a > 0.004) drawLabArrival(V, t, frozen, a);
      if (b > 0.004 || a > 0.004) drawLabHaze(V, Math.min(1, b + 0.15 * a));
      labSnowPass(t, 0.5, 0.55, light ? 8 : 14, light ? 14 : 26, 0.8, 0);
      if (b > 0.004 || a > 0.004) {
        labSnowPass(t, Math.max(b, 0.45 * a), 0.55 + 0.8 * b + 0.35 * a, light ? 24 : 42, light ? 42 : 84, 1.15, 100);
      }
    });
  }

  function drawLab(now, dt, frozen) {
    const lab = fx && fx.lab;
    if (!lab) return;
    const V = labView(lab);
    if (!V) return;
    if (!frozen) labT += dt * 0.001;
    const t = frozen ? 0 : labT;
    const ls = typeof labLocalState === 'function' ? labLocalState(now) : null;
    const st = ls && ls.st ? ls.st : LAB_IDLE_STATE;
    const dark = Math.max(0, Math.min(1, Number(st.darkness) || 0));
    const doorOpen = st.doorOpen == null ? 1 : Math.max(0, Math.min(1, Number(st.doorOpen) || 0));
    const blizzard = Math.max(0, Math.min(1, Number(st.blizzard) || 0));
    const powerK = 1 - dark;
    const shaftK = powerK * (0.25 + 0.75 * doorOpen);
    const doorK = powerK * doorOpen;
    const arriving = Math.max(0, Math.min(1, Number(st.arriving) || 0));
    const light = !!fxLoadTier;
    const storm = Math.max(0, Math.min(1, 0.18 + 0.82 * blizzard + 0.16 * arriving));
    const rect = frontCv && frontC ? frontRect() : null;

    // 1) Exterior ambiente sobre a arte da geleira: aurora, neblina e
    //    balizas das torres (sempre animadas; congelam em reduced-motion).
    drawLabSky(V, t, frozen, storm);
    drawLabFog(V, t, frozen, storm);

    // 2) Fundação + laboratório em unidades do tabuleiro, ancorados no
    //    retângulo real de #arena (o vão do salão é exatamente a arena).
    c.save();
    c.translate(V.ox, V.oy);
    c.scale(V.ux, V.uy);
    drawLabFoundation(V);
    drawLabHallFrame(V);
    drawLabConnector(V);
    for (let i = 0; i < V.rooms.length; i++) {
      const room = V.rooms[i];
      if (!room || !Array.isArray(room.rect) || room.rect.length < 4) continue;
      if (room.id === 'cryo') drawLabCryo(room.rect, t, frozen, light);
      else if (room.id === 'corridor') drawLabCorridor(room.rect, t, frozen, powerK);
      else if (room.id === 'robot') drawLabRobot(room.rect, t, frozen);
    }
    if (V.g.door) drawLabDoor(V.g.door, doorOpen, t, frozen);
    c.restore();

    // 3) Luzes do laboratório (aditivas): salas fechadas, feixes da porta
    //    leste, poça externa e fresta acesa da porta; todas seguem o estado
    //    da energia/porta (somem na queda de energia e no fechamento).
    c.save();
    c.globalCompositeOperation = 'lighter';
    drawLabRoomGlows(V, t, frozen, powerK);
    drawLabShafts(V, t, frozen, shaftK, false);
    drawLabPool(V, t, frozen, shaftK);
    drawLabDoorGlow(V, t, frozen, doorK);
    c.restore();

    // 4) Véus da escuridão: o exterior escurece menos (0,52) que o interior
    //    do laboratório (0,52 + 0,62 ≈ 0,82); a arena fica opaca (alfa 1,0)
    //    em drawLabVision, então fora do buraco de 2 casas nada aparece.
    if (dark > 0.001) {
      c.save();
      c.fillStyle = 'rgba(3, 7, 14, ' + (0.52 * dark).toFixed(3) + ')';
      c.fillRect(0, 0, vw, vh);
      c.fillStyle = 'rgba(2, 5, 11, ' + (0.62 * dark).toFixed(3) + ')';
      const rects = labFootprint(V);
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        const x = labSx(V, r[0]), y = labSy(V, r[1]);
        const w = r[2] * V.ux, h = r[3] * V.uy;
        if (w > 0 && h > 0) c.fillRect(x, y, w, h);
      }
      c.restore();
    }

    // 5) Feixes que atravessam a arena (#arenaFront, aditivo suave): é a luz
    //    que entra pela porta leste; some conforme a porta fecha/apaga.
    if (rect && shaftK > 0.004) {
      withAirCtx(true, rect, () => drawLabShafts(V, t, frozen, shaftK, true));
    }

    // 6) Neve/nevasca exterior (com a frente de chegada 2 s antes do evento)
    //    recortada FORA de todo o laboratório.
    drawLabWeather(V, t, frozen, blizzard, arriving);
  }
  // =========================================================================
  // Som (WebAudio) — configuração, volumes persistidos e estado
  // Arquivos, ganhos, AudioState e clampVol.
  // =========================================================================
  // =========================================================================
  // Som (WebAudio): efeitos, música da partida e loop de vitória em OGG
  // Os arquivos ficam em public/assets/audio/*.ogg (servidos em /assets/audio/*.ogg;
  // /sons/*.ogg continua como alias legado) e são decodificados uma única vez.
  // =========================================================================
  const SOUND_FILES = {
    drop: 'assets/audio/bomba_plantar.ogg',
    boom: 'assets/audio/bomba_explodir.ogg',
    brick: 'assets/audio/tijolo_quebrar.ogg',
    pickup_f: 'assets/audio/powerup_alcance.ogg',
    pickup_b: 'assets/audio/powerup_bomba.ogg',
    pickup_s: 'assets/audio/powerup_velocidade.ogg',
    burn: 'assets/audio/powerup_queimar.ogg',
    die: 'assets/audio/jogador_morrer.ogg',
    seal: 'assets/audio/arena_fechar.ogg',
    tick: 'assets/audio/tick.ogg',
    roundWin: 'assets/audio/rodada_vitoria.ogg',
    roundLose: 'assets/audio/rodada_derrota.ogg',
    champion: 'assets/audio/jogo_vitoria.ogg',
    loseGame: 'assets/audio/jogo_derrota.ogg',
    soundOn: 'assets/audio/som_ligar.ogg',
    charSelect: 'assets/audio/selecao_personagem.ogg',
    shieldBreak: 'assets/audio/escudo_quebrar.ogg',
    shieldEnd: 'assets/audio/escudo_expirar.ogg',
    swapAlert: 'assets/audio/alerta_troca.ogg',
    music: 'assets/audio/bombarena_partida.ogg',
    // Trilha própria de Campos Gramados ("Brisa entre Flores", 108 BPM, Dó
    // maior, 48 compassos em loop perfeito).
    musicMeadow: 'assets/audio/bombarena_campos_gramados.ogg',
    // Trilha própria da Arena Voltaica ("Tempestade Âmbar", 135 BPM, Ré menor,
    // 60 compassos em loop perfeito). A escolha é por mapa em Sound.musicTrack().
    musicVoltaic: 'assets/audio/bombarena_arena_voltaica.ogg',
    // Trilha própria do Laboratório Abandonado ("Ecos da Geleira", 126 BPM,
    // Sol bemol menor, 60 compassos em loop perfeito). Escolhida por mapa em
    // Sound.musicTrack().
    musicLab: 'assets/audio/bombarena_laboratorio_abandonado.ogg',
    // v1.8: impacto do Raio da Arena Voltaica — estalo do raio + trovão
    // (gerados por scripts/gen-sons-raio.py).
    boltStrike: 'assets/audio/raio_atingir.ogg',
    thunder: 'assets/audio/trovao.ogg',
    // v1.9: leito de ventania da Rajada de Vento (Campos Gramados) — loop
    // perfeito de 5,0 s gerado por sons/fontes/gerar_rajada_vento.py e tocado
    // em loop por Sound.setGust() enquanto `event.gust.active` (ver gustAudioTarget).
    gust: 'assets/audio/rajada_vento.ogg',
    // Evento do Laboratório Abandonado (`lab-blizzard`): leito contínuo de
    // nevasca (loop exato de 16 s), SFX de chegada (2 s antes do evento),
    // porta blindada fechando, queda de energia e religamento — gerados por
    // sons/fontes/gerar_nevasca_loop.py e
    // sons/fontes/novos/gerar_evento_laboratorio.py.
    blizzard: 'assets/audio/nevasca_loop.ogg',
    labArrive: 'assets/audio/nevasca_chegando.ogg',
    labDoor: 'assets/audio/porta_lab_fechar.ogg',
    labPowerDown: 'assets/audio/laboratorio_energia_cair.ogg',
    labPowerRestore: 'assets/audio/laboratorio_energia_voltar.ogg',
    // Animações do card de mapa (modo difícil): fogo ao ativar, água ao apagar.
    fireFrame: 'assets/audio/fogo_moldura.ogg',
    waterFrame: 'assets/audio/agua_moldura.ogg',
    // Assinaturas de seleção de personagem (uma por personagem).
    selCharRobo: 'assets/audio/sel_personagem_robo.ogg',
    selCharNeve: 'assets/audio/sel_personagem_neve.ogg',
    selCharMaga: 'assets/audio/sel_personagem_maga.ogg',
    selCharLancador: 'assets/audio/sel_personagem_lancador.ogg',
    selCharRevenant: 'assets/audio/sel_personagem_revenante.ogg',
    // Revenante — Tiro Desintegrador (disparo, impacto, desintegração e carga)
    revShoot: 'assets/audio/revenante_disparo.ogg',
    revHit: 'assets/audio/revenante_impacto.ogg',
    revDisintegrate: 'assets/audio/revenante_desintegrar.ogg',
    revCharge: 'assets/audio/revenante_carregar.ogg',
    // Assinaturas de seleção de mapa (uma por mapa).
    selMapVoltaic: 'assets/audio/sel_mapa_arena_voltaica.ogg',
    selMapMeadow: 'assets/audio/sel_mapa_campos_gramados.ogg',
    selMapLab: 'assets/audio/sel_mapa_laboratorio.ogg',
    // Seletores de sala (visibilidade), bots e UI genérica.
    // Pública, Código e Privada compartilham a mesma assinatura sonora.
    selRoom: 'assets/audio/sel_sala.ogg',
    selBotEasy: 'assets/audio/sel_bot_facil.ogg',
    selBotMedium: 'assets/audio/sel_bot_medio.ogg',
    selBotHard: 'assets/audio/sel_bot_dificil.ogg',
    selTab: 'assets/audio/sel_aba.ogg',
    selPill: 'assets/audio/sel_pilula.ogg',
    selToggleOn: 'assets/audio/sel_toggle_on.ogg',
    selToggleOff: 'assets/audio/sel_toggle_off.ogg',
    selTime: 'assets/audio/sel_tempo.ogg',
    uiConfirm: 'assets/audio/ui_confirmar.ogg',
    selUnavailable: 'assets/audio/sel_indisponivel.ogg',
    // Prévias das barras de volume: "toc" curto e macio, uma voz por vez,
    // sem o tick metálico do relógio (tick.ogg segue só na contagem/pedidos).
    volumePreview: 'assets/audio/volume_preview.ogg',
  };
  // Ganhos relativos sugeridos em sons/LEIA-ME.md
  const SOUND_GAIN = {
    drop: 0.6, boom: 1.0, brick: 0.5,
    pickup_f: 0.55, pickup_b: 0.55, pickup_s: 0.55, burn: 0.5,
    die: 0.65, seal: 0.75, tick: 1.0,
    roundWin: 0.65, roundLose: 0.5, champion: 0.8, loseGame: 0.7,
    // A música da partida é contínua e com pico cheio; fica bem abaixo dos
    // efeitos para não abafar explosões, bombas e avisos.
    // v1.5.2.4: som_ligar.ogg fica só para o botão de som da topbar; ao
    // desligar não toca nada (o som de desligar foi removido) e os botões de
    // mudo das faixas do modal de áudio não disparam aviso sonoro.
    soundOn: 0.65,
    // v1.4.1: seleção de personagem bem suave; escudo estilhaçando / expirando
    charSelect: 0.38, shieldBreak: 0.8, shieldEnd: 0.62,
    // v1.5.1: alerta suave de pedido de troca de lugar (pico -7 dBFS já é discreto)
    swapAlert: 0.5,
    music: 0.25,
    // A trilha de Campos Gramados foi masterizada no mesmo nível percebido
    // da música clássica (≈ −14,5 LUFS-I contra −14,1 LUFS-I), então usa o
    // mesmo ganho para não abafar nem sumir atrás dos efeitos.
    musicMeadow: 0.25,
    musicVoltaic: 0.25,
    // "Ecos da Geleira" foi masterizada no mesmo nível percebido das demais
    // trilhas (~-14,5 LUFS-I, pico <= -1 dBFS): mesmo ganho 0,25.
    musicLab: 0.25,
    // v1.8: estalo seco do raio (pico −1,1 dBFS) e trovão encorpado de 3,4 s;
    // o trovão fica um pouco abaixo para não abafar a gema nem os outros SFX.
    boltStrike: 0.95, thunder: 0.8,
    // v1.9: ventania da Rajada de Vento (pico −1,4 dBFS, ~−16 LUFS-I). Ganho
    // base do loop; o volume efetivo é SOUND_GAIN.gust × nível 0..1 da rajada
    // (potência × envelope suave) em Sound.setGust(), pelo barramento de SFX.
    // Fica ~9 dB acima da música (0,25) e abaixo dos impactos (0,8–1,0).
    gust: 0.6,
    // Nevasca do Laboratório: leito contínuo (loop de 16 s, pico -1 dBFS) no
    // barramento de SFX, com o nível 0..1 vindo de blizzardAudioTarget().
    // v2: era 0,56 e ficava alto demais por padrão (vento contínuo mascarava
    // os SFX); agora 0,16 (~-11 dB), bem abaixo de impactos e da ventania.
    blizzard: 0.16,
    // Chegada da nevasca (vento subindo + rajada), porta blindada fechando
    // (impacto pesado), queda de energia e religamento (pico -1 dBFS):
    // ganhos na mesma faixa de seal/boom. A chegada foi reduzida junto com o
    // leito para emendar sem salto de volume.
    labArrive: 0.55, labDoor: 0.9, labPowerDown: 0.8, labPowerRestore: 0.7,
    // Animações do card de mapa e assinaturas de seleção (UI pelo sfxBus:
    // respeitam volume/mudo de efeitos e o master).
    fireFrame: 0.62, waterFrame: 0.62,
    selCharRobo: 0.55, selCharNeve: 0.55, selCharMaga: 0.55, selCharLancador: 0.55, selCharRevenant: 0.55,
    revShoot: 0.8, revHit: 0.8, revDisintegrate: 0.75, revCharge: 0.6,
    selMapVoltaic: 0.55, selMapMeadow: 0.55, selMapLab: 0.55,
    selRoom: 0.50,
    selBotEasy: 0.50, selBotMedium: 0.50, selBotHard: 0.50,
    selTab: 0.45, selPill: 0.42, selToggleOn: 0.45, selToggleOff: 0.45,
    selTime: 0.50, uiConfirm: 0.55, selUnavailable: 0.45,
    // A prévia de volume é multiplicada pelo alvo do master e da faixa em
    // Sound.previewLevel (não passa pelo compressor).
    volumePreview: 1.0,
  };
  // Trim fixo antes da dinâmica: preserva o ganho que o antigo master
  // (MASTER_GAIN × volume geral) entregava ao compressor. Os faders do usuário
  // (geral, música, efeitos) ficam DEPOIS da dinâmica, então arrastá-los não
  // altera o quanto o compressor atua.
  const MASTER_GAIN = 0.85;
  // Intervalo mínimo entre prévias de volume (s): a prévia dura ~60 ms, então
  // nunca há duas vozes sobrepostas.
  const AUDIO_PREVIEW_MIN_GAP = 0.10;
  // v1.8: atraso do trovão em relação ao estalo do raio (s).
  const BOLT_THUNDER_DELAY = 0.1;

  // v1.5: preferências de áudio (volume geral, música e efeitos + mudo por
  // faixa). O mudo geral continua sendo S.soundOn (sincronizado com a chave
  // antiga bombarena_sound). Persistido em localStorage.
  const AUDIO_KEY = 'bombarena_audio_v1';
  const clampVol = (v, fallback = 100) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  };
  const AudioState = {
    master: 100,
    music: 100,
    sfx: 100,
    muteMusic: false,
    muteSfx: false,
    load() {
      let o = null;
      try {
        o = JSON.parse(storeGet(AUDIO_KEY) || 'null');
      } catch (_) {
        o = null;
      }
      if (o && typeof o === 'object') {
        this.master = clampVol(o.master, 100);
        this.music = clampVol(o.music, 100);
        this.sfx = clampVol(o.sfx, 100);
        this.muteMusic = !!o.muteMusic;
        this.muteSfx = !!o.muteSfx;
        if (typeof o.soundOn === 'boolean') S.soundOn = o.soundOn;
      }
    },
    save() {
      storeSet(
        AUDIO_KEY,
        JSON.stringify({
          master: this.master,
          music: this.music,
          sfx: this.sfx,
          muteMusic: this.muteMusic,
          muteSfx: this.muteSfx,
          soundOn: !!S.soundOn,
        })
      );
      storeSet('bombarena_sound', S.soundOn ? '1' : '0');
    },
    // Fader geral (0..1): já sem o trim fixo, que agora vive antes do
    // compressor. Zero quando o som geral está desligado.
    masterTarget() {
      if (!S.soundOn) return 0;
      return this.master / 100;
    },
    sfxTarget() {
      return this.muteSfx ? 0 : this.sfx / 100;
    },
    musicTarget() {
      return this.muteMusic ? 0 : this.music / 100;
    },
    sfxAudible() {
      return !!S.soundOn && !this.muteSfx && this.master > 0 && this.sfx > 0;
    },
    musicAudible() {
      return !!S.soundOn && !this.muteMusic && this.master > 0 && this.music > 0;
    },
  };
  // =========================================================================
  // Som (WebAudio) — motor Sound: efeitos sintetizados, música e loops
  // Objeto Sound (init, unlock, play, synth, música da partida, vitória/derrota).
  // =========================================================================
  // v1.11 (revisão v3): versão dos OGGs de áudio no cache-busting do fetch.
  // O servidor manda Cache-Control de 1 dia para .ogg; ao trocar o conteúdo de
  // um arquivo existente (ex.: assinaturas de personagem), suba esta versão
  // para o navegador baixar o arquivo novo na hora em vez de usar o cache.
  const SOUND_ASSET_VERSION = '9';
  // v1.13 (consumo): as 3 trilhas somam ~5,2 MB de rede e ~122 MB de PCM
  // decodificado. Só a trilha do mapa ativo é baixada/decodificada (e apenas
  // quando a música está audível); os SFX curtos continuam pré-carregados.
  const MUSIC_TRACK_KEYS = new Set(['music', 'musicMeadow', 'musicVoltaic', 'musicLab']);
  const Sound = {
    ctx: null,
    master: null,
    sfxBus: null,
    sfxTrim: null,
    sfxComp: null,
    sfxFader: null,
    musicBus: null,
    musicTrim: null,
    uiBus: null,
    out: null,
    buffers: new Map(),
    loading: new Map(),
    previewNodes: [],
    previewLastAt: -1e9,
    previewDirty: false,
    previewCh: null,
    previewTimer: 0,
    cues: new Map(),
    audioQueued: false,
    audioFrame: 0,
    audioUsesRaf: false,
    audioTau: 0.05,
    active: new Set(),
    musicNode: null,
    musicKey: null,
    victoryNode: null,
    defeatNode: null,
    musicWanted: false,
    victoryPlayed: false,
    // v1.9: leito de ventania da Rajada de Vento (loop único, no barramento de
    // SFX). `gustLevel` é o último nível 0..1 pedido pelo cliente e
    // `gustWanted` indica se a rajada quer o loop audível agora.
    gustNode: null,
    gustLevel: 0,
    gustWanted: false,
    // v1.10: último ganho de ventania programado (evita cancelar/reagendar o
    // AudioParam a cada quadro quando o nível não muda).
    gustApplied: null,
    // Nevasca no Laboratório (lab-blizzard): loop único de vento/granizo no
    // barramento de SFX, espelhando o ciclo do gust (setBlizzard/stopBlizzard).
    blizzardNode: null,
    blizzardLevel: 0,
    blizzardWanted: false,
    blizzardApplied: null,

    track(handle) {
      if (!handle || !handle.src || !handle.gain) return handle;
      this.active.add(handle);
      const done = () => this.active.delete(handle);
      try {
        handle.src.addEventListener('ended', done, { once: true });
      } catch (_) {
        const prev = handle.src.onended;
        handle.src.onended = function () {
          done();
          if (typeof prev === 'function') prev.apply(this, arguments);
        };
      }
      return handle;
    },

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        const ctx = new AC();
        this.ctx = ctx;
        // Grafo: os faders do usuário ficam DEPOIS da dinâmica. O compressor
        // atua só no barramento de efeitos, com um trim fixo (MASTER_GAIN) que
        // preserva o ganho que o antigo master entregava a ele; música e prévia
        // de volume não passam pelo compressor. Assim, arrastar qualquer barra
        // não muda o quanto o compressor atua (sem bombeamento/"respiro").
        const master = ctx.createGain();
        master.gain.value = AudioState.masterTarget();
        master.connect(ctx.destination);
        this.master = master;
        this.out = master;
        // Efeitos: mix (sfxBus, ganho 1) -> trim fixo -> compressor ->
        // fader de efeitos (sfxFader) -> fader geral (master) -> saída.
        const sfx = ctx.createGain();
        sfx.gain.value = 1;
        const sfxTrim = ctx.createGain();
        sfxTrim.gain.value = MASTER_GAIN;
        sfx.connect(sfxTrim);
        let sfxTail = sfxTrim;
        if (typeof ctx.createDynamicsCompressor === 'function') {
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = -14;
          comp.knee.value = 22;
          comp.ratio.value = 5;
          comp.attack.value = 0.003;
          comp.release.value = 0.18;
          sfxTrim.connect(comp);
          sfxTail = comp;
          this.sfxComp = comp;
        }
        const sfxFader = ctx.createGain();
        sfxFader.gain.value = AudioState.sfxTarget();
        sfxTail.connect(sfxFader);
        sfxFader.connect(master);
        this.sfxBus = sfx;
        this.sfxTrim = sfxTrim;
        this.sfxFader = sfxFader;
        // Música: mix (musicBus, fader do usuário) -> trim fixo -> master.
        const music = ctx.createGain();
        music.gain.value = AudioState.musicTarget();
        const musicTrim = ctx.createGain();
        musicTrim.gain.value = MASTER_GAIN;
        music.connect(musicTrim);
        musicTrim.connect(master);
        this.musicBus = music;
        this.musicTrim = musicTrim;
        // Avisos de interface (uiBus) tocam sempre direto na saída para o
        // jogador ouvir o retorno ao ligar o som, mesmo com o resto mudo.
        const ui = ctx.createGain();
        ui.gain.value = 1;
        ui.connect(ctx.destination);
        this.uiBus = ui;
      } catch (_) {
        this.ctx = null;
        this.master = null;
        this.sfxBus = null;
        this.sfxTrim = null;
        this.sfxComp = null;
        this.sfxFader = null;
        this.musicBus = null;
        this.musicTrim = null;
        this.uiBus = null;
        this.out = null;
        return;
      }
      // Pré-carrega os SFX curtos (o contexto pode começar suspenso; o decode
      // funciona e o resume acontece no primeiro gesto do usuário). As músicas
      // ficam sob demanda: preloadMusic() no lobby/partida e play no mapa ativo.
      for (const name of Object.keys(SOUND_FILES)) {
        if (!MUSIC_TRACK_KEYS.has(name)) this.load(name);
      }
    },

    unlock() {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    },

    load(name) {
      if (!this.ctx) return Promise.resolve(null);
      const have = this.buffers.get(name);
      if (have) return Promise.resolve(have);
      if (this.loading.has(name)) return this.loading.get(name);
      const ctx = this.ctx;
      const base = SOUND_FILES[name];
      if (!base) return Promise.resolve(null);
      const url = base + (base.indexOf('?') === -1 ? '?' : '&') + 'v=' + SOUND_ASSET_VERSION;
      const p = fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error('http ' + res.status);
          return res.arrayBuffer();
        })
        .then((data) => new Promise((resolve, reject) => {
          let settled = false;
          const ok = (buf) => { if (!settled) { settled = true; resolve(buf); } };
          const fail = (err) => { if (!settled) { settled = true; reject(err); } };
          try {
            const ret = ctx.decodeAudioData(data, ok, fail);
            if (ret && typeof ret.then === 'function') ret.then(ok, fail);
          } catch (err) {
            fail(err);
          }
        }))
        .then((buf) => {
          this.buffers.set(name, buf);
          this.loading.delete(name);
          this.onBufferReady(name);
          return buf;
        })
        .catch(() => {
          this.loading.delete(name);
          return null;
        });
      this.loading.set(name, p);
      return p;
    },

    // Chave da trilha declarada no próprio mapa (shared/maps.js → music.key,
    // validada contra SOUND_FILES no contrato); sem registro/música cai na
    // trilha clássica como fallback.
    musicTrack() {
      const map = MAPS ? MAPS.getMap(activeMapId()) : null;
      const key = map && map.music && typeof map.music.key === 'string' ? map.music.key : '';
      return key || 'music';
    },

    onBufferReady(name) {
      // O buffer que terminou de decodificar só inicia a trilha se for o da
      // faixa do mapa ativo; o outro fica pronto para uma eventual troca.
      if (name === this.musicTrack() && this.musicWanted && !this.musicNode) this.startMusic();
      // v1.9: ventania — se o OGG chegou com a rajada já em andamento (ou o
      // áudio só foi desbloqueado depois), o loop entra no nível pedido.
      if (name === 'gust' && this.gustWanted && !this.gustNode) this.setGust(this.gustLevel);
      if (name === 'blizzard' && this.blizzardWanted && !this.blizzardNode) this.setBlizzard(this.blizzardLevel);
    },

    // Baixa/decodifica só a trilha do mapa ativo, e apenas se a música estiver
    // audível. Chamado no lobby/troca de mapa e ao reativar o som; as outras
    // duas trilhas nunca são baixadas sem tocar.
    preloadMusic() {
      if (!this.ctx || !AudioState.musicAudible()) return;
      if (!this.musicWanted && !activeMapId()) return;
      this.load(this.musicTrack());
    },

    play(name, opts) {
      if (!this.ctx || !this.master) return null;
      const o = opts || {};
      const bus = o.bus || this.sfxBus || this.master;
      if (o.bus !== this.uiBus && !AudioState.sfxAudible()) return null;
      if (o.bus === this.uiBus && !this.ctx) return null;
      const buf = this.buffers.get(name);
      if (!buf) {
        this.load(name);
        return null;
      }
      try {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        g.gain.value = o.gain != null ? o.gain : (SOUND_GAIN[name] != null ? SOUND_GAIN[name] : 0.6);
        src.connect(g);
        g.connect(bus);
        // `delay` (s) atrasa o início sem segurar nó nenhum: é o que faz o
        // trovão entrar logo depois do estalo do raio.
        const handle = this.track({ src, gain: g, oneShot: true });
        src.start(o.delay > 0 ? ctx.currentTime + o.delay : 0);
        return handle;
      } catch (_) {
        return null;
      }
    },

    makeLoop(name, fadeIn) {
      if (!this.ctx || !this.master) return null;
      const buf = this.buffers.get(name);
      if (!buf) {
        this.load(name);
        return null;
      }
      try {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const g = ctx.createGain();
        const target = SOUND_GAIN[name] != null ? SOUND_GAIN[name] : 0.5;
        const t0 = ctx.currentTime;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0002, target), t0 + Math.max(0.02, fadeIn));
        src.connect(g);
        g.connect(this.musicBus || this.master);
        const handle = this.track({ src, gain: g, loop: true });
        src.onended = () => {
          if (this.musicNode === handle) this.musicNode = null;
        };
        src.start(0);
        return handle;
      } catch (_) {
        return null;
      }
    },

    stopNode(handle, fade) {
      if (!handle || !this.ctx) return null;
      if (handle.stopped) return null;
      handle.stopped = true;
      this.active.delete(handle);
      try {
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const f = fade == null ? 0.25 : Math.max(0, fade);
        const g = handle.gain.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(Math.max(0.0001, g.value), t);
        if (f <= 0) {
          g.setValueAtTime(0.0001, t);
          try {
            handle.src.stop(t);
          } catch (_) {
            handle.src.stop(t + 0.005);
          }
        } else {
          g.exponentialRampToValueAtTime(0.0001, t + f);
          handle.src.stop(t + f + 0.03);
        }
      } catch (_) {
        /* já parado */
      }
      return null;
    },

    // Música da partida: toca do início da partida até alguém vencer. A faixa
    // segue o mapa ativo da sala — entre rodadas da mesma partida ela continua
    // de onde está (não reinicia); se o mapa mudar (revanche com outro mapa ou
    // troca durante a partida), a faixa antiga é cortada na hora antes de a
    // nova começar, para nunca haver duas músicas tocando juntas.
    startMusic() {
      this.musicWanted = true;
      const key = this.musicTrack();
      if (!this.ctx || !this.master) return;
      if (this.musicNode && this.musicKey === key) return;
      if (this.musicNode) {
        const old = this.musicNode;
        this.musicNode = null;
        this.stopNode(old, 0);
      }
      this.musicKey = null;
      if (!AudioState.musicAudible()) return;
      this.musicKey = key;
      this.musicNode = this.makeLoop(key, 0.25);
    },
    stopMusic(fade) {
      this.musicWanted = false;
      this.musicKey = null;
      this.musicNode = this.stopNode(this.musicNode, fade == null ? 0.3 : fade);
    },

    // v1.9: Rajada de Vento (Campos Gramados). `setGust(level)` recebe todo
    // quadro o nível 0..1 calculado por gustAudioTarget(now) (potência da
    // rajada × envelope suave; 0 fora da partida, com a rajada inativa, depois
    // de `left`, com a aba oculta ou sem SFX audíveis). O nó em loop fica no
    // barramento de efeitos, então já respeita master/mudo geral/SFX; aqui só
    // se aplica o nível com rampa curta. Existe no máximo UM nó: ele é criado
    // sob demanda e, quando o nível zera, desvanece e para; se a rajada voltar
    // durante o fade, o mesmo nó é reaproveitado (nunca há duas cópias).
    gustGain(level) {
      const base = SOUND_GAIN.gust != null ? SOUND_GAIN.gust : 0.6;
      return Math.max(0.0001, base * Math.max(0, Math.min(1, level)));
    },
    setGust(level) {
      const lvl = Math.max(0, Math.min(1, Number(level) || 0));
      this.gustLevel = lvl;
      if (!(lvl > 0.0005) || !AudioState.sfxAudible()) {
        this.gustWanted = false;
        this.stopGust(0.4);
        return;
      }
      this.gustWanted = true;
      if (!this.ctx || !this.master) return;
      const buf = this.buffers.get('gust');
      if (!buf) {
        this.load('gust');
        return;
      }
      const ctx = this.ctx;
      const t = ctx.currentTime;
      let h = this.gustNode;
      if (h && h.stopping) {
        // Ainda desvanecendo: cancela o stop agendado e reusa o mesmo nó.
        try {
          h.src.stop(t + 86400);
          h.stopping = false;
        } catch (_) {
          this.gustNode = null;
          h = null;
        }
      }
      if (!h) {
        try {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          src.connect(g);
          g.connect(this.sfxBus || this.master);
          const handle = { src, gain: g, loop: true, stopping: false };
          src.onended = () => {
            if (this.gustNode === handle) this.gustNode = null;
          };
          this.gustNode = handle;
          src.start(0);
          h = handle;
        } catch (_) {
          this.gustNode = null;
          return;
        }
      }
      // v1.10: o loop chama setGust a cada quadro; durante o platô da rajada o
      // nível não muda e cada chamada cancelava/reagendava o AudioParam sem
      // necessidade. Só reprograma quando o ganho alvo muda de verdade.
      const want = this.gustGain(lvl);
      if (this.gustApplied != null && Math.abs(want - this.gustApplied) < 0.002) return;
      this.gustApplied = want;
      try {
        const g = h.gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
        else {
          const v = Math.max(0.0001, g.value);
          g.cancelScheduledValues(t);
          g.setValueAtTime(v, t);
        }
        g.setTargetAtTime(this.gustGain(lvl), t, 0.07);
      } catch (_) {
        this.gustApplied = null;
      }
    },
    // Desvanece e para o loop da ventania (fade 0 = imediato). O nó só é
    // esquecido no `ended`, então um novo setGust durante o fade o reaproveita.
    stopGust(fade) {
      this.gustWanted = false;
      this.gustApplied = null;
      const h = this.gustNode;
      if (!h || !this.ctx || h.stopping) return;
      h.stopping = true;
      const f = fade == null ? 0.4 : Math.max(0, fade);
      try {
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const g = h.gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
        else {
          const v = Math.max(0.0001, g.value);
          g.cancelScheduledValues(t);
          g.setValueAtTime(v, t);
        }
        if (f <= 0) {
          g.setValueAtTime(0.0001, t);
          try { h.src.stop(t); } catch (_) { h.src.stop(t + 0.005); }
        } else {
          g.setTargetAtTime(0.0001, t, f / 3);
          h.src.stop(t + f + 0.1);
        }
      } catch (_) {
        h.stopping = false;
      }
    },

    // Nevasca no Laboratório: mesmo ciclo do gust, com chave própria
    // (`blizzard` = nevasca_loop.ogg). O nível 0..1 vem de blizzardAudioTarget
    // (força da nevasca × estado do evento, 0 fora da janela/da partida).
    blizzardGain(level) {
      const base = SOUND_GAIN.blizzard != null ? SOUND_GAIN.blizzard : 0.16;
      return Math.max(0.0001, base * Math.max(0, Math.min(1, level)));
    },
    setBlizzard(level) {
      const lvl = Math.max(0, Math.min(1, Number(level) || 0));
      this.blizzardLevel = lvl;
      if (!(lvl > 0.0005) || !AudioState.sfxAudible()) {
        this.blizzardWanted = false;
        this.stopBlizzard(0.4);
        return;
      }
      this.blizzardWanted = true;
      if (!this.ctx || !this.master) return;
      const buf = this.buffers.get('blizzard');
      if (!buf) {
        this.load('blizzard');
        return;
      }
      const ctx = this.ctx;
      const t = ctx.currentTime;
      let h = this.blizzardNode;
      if (h && h.stopping) {
        try {
          h.src.stop(t + 86400);
          h.stopping = false;
        } catch (_) {
          this.blizzardNode = null;
          h = null;
        }
      }
      if (!h) {
        try {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          src.connect(g);
          g.connect(this.sfxBus || this.master);
          const handle = { src, gain: g, loop: true, stopping: false };
          src.onended = () => {
            if (this.blizzardNode === handle) this.blizzardNode = null;
          };
          this.blizzardNode = handle;
          src.start(0);
          h = handle;
        } catch (_) {
          this.blizzardNode = null;
          return;
        }
      }
      const want = this.blizzardGain(lvl);
      if (this.blizzardApplied != null && Math.abs(want - this.blizzardApplied) < 0.002) return;
      this.blizzardApplied = want;
      try {
        const g = h.gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
        else {
          const v = Math.max(0.0001, g.value);
          g.cancelScheduledValues(t);
          g.setValueAtTime(v, t);
        }
        g.setTargetAtTime(this.blizzardGain(lvl), t, 0.09);
      } catch (_) {
        this.blizzardApplied = null;
      }
    },
    stopBlizzard(fade) {
      this.blizzardWanted = false;
      this.blizzardApplied = null;
      const h = this.blizzardNode;
      if (!h || !this.ctx || h.stopping) return;
      h.stopping = true;
      const f = fade == null ? 0.4 : Math.max(0, fade);
      try {
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const g = h.gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
        else {
          const v = Math.max(0.0001, g.value);
          g.cancelScheduledValues(t);
          g.setValueAtTime(v, t);
        }
        if (f <= 0) {
          g.setValueAtTime(0.0001, t);
          try { h.src.stop(t); } catch (_) { h.src.stop(t + 0.005); }
        } else {
          g.setTargetAtTime(0.0001, t, f / 3);
          h.src.stop(t + f + 0.1);
        }
      } catch (_) {
        h.stopping = false;
      }
    },

    // Jingle de campeão (jogo_vitoria): toca UMA vez quando o jogo termina e
    // para sozinho — não fica em loop na tela de "Fim de jogo". O guard
    // `victoryPlayed` evita repetir o jingle a cada snapshot de `matchEnd`.
    playVictoryOnce() {
      const h = this.play('champion');
      if (!h) return null;
      try {
        // O arquivo foi feito para emendar em loop (a cauda do último acorde
        // já está dobrada no início); numa reprodução única, um fade curto no
        // fim evita cortar o acorde seco.
        const buf = this.buffers.get('champion');
        const dur = buf ? buf.duration : 6;
        const vol = SOUND_GAIN.champion != null ? SOUND_GAIN.champion : 0.8;
        const fade = Math.min(0.35, dur * 0.2);
        const g = h.gain.gain;
        const t = this.ctx.currentTime;
        g.cancelScheduledValues(t);
        g.setValueAtTime(vol, t);
        g.setValueAtTime(vol, t + Math.max(0, dur - fade));
        g.exponentialRampToValueAtTime(0.0001, t + dur);
      } catch (_) {
        /* mantém o volume padrão */
      }
      h.src.onended = () => {
        if (this.victoryNode === h) this.victoryNode = null;
      };
      return h;
    },
    startVictory() {
      if (this.victoryPlayed) return;
      this.victoryPlayed = true;
      if (!this.ctx || !this.master) return;
      if (this.buffers.get('champion')) {
        this.victoryNode = this.playVictoryOnce();
        return;
      }
      this.load('champion').then((buf) => {
        if (buf && this.victoryPlayed) this.victoryNode = this.playVictoryOnce();
      });
    },
    stopVictory(fade) {
      this.victoryPlayed = false;
      if (this.victoryNode) this.victoryNode = this.stopNode(this.victoryNode, fade == null ? 0.2 : fade);
    },
    stopDefeat(fade) {
      if (this.defeatNode) this.defeatNode = this.stopNode(this.defeatNode, fade == null ? 0.2 : fade);
    },

    stopAllLoops(fade) {
      this.stopMusic(fade);
      this.stopVictory(fade);
      this.stopDefeat(fade);
      this.stopGust(fade);
      this.stopBlizzard(fade);
    },

    // Para TODOS os sons em reprodução no instante (música, jingles, efeitos
    // já disparados, trovão atrasado e sínteses): usado ao sair da partida.
    stopAll(fade) {
      this.stopAllLoops(fade == null ? 0 : fade);
      for (const h of Array.from(this.active)) this.stopNode(h, fade == null ? 0 : fade);
      for (const src of this.previewNodes.splice(0)) {
        try { src.stop(); } catch (_) { /* já parado */ }
      }
      if (this.previewTimer) {
        clearTimeout(this.previewTimer);
        this.previewTimer = 0;
      }
      this.previewDirty = false;
      this.previewCh = null;
      this.previewLastAt = -1e9;
      this.cues.clear();
      if (fade == null) this.active.clear();
    },

    setEnabled(on) {
      if (!this.ctx || !this.master) return;
      this.rampParam(this.master.gain, on ? AudioState.masterTarget() : 0, 0.04);
    },

    // Rampa curta ancorada no valor atual: nunca recancela "no vazio" nem
    // reinicia setTargetAtTime a cada evento ( evita degraus/zipper noise).
    rampParam(param, value, dur) {
      if (!param || !this.ctx) return;
      const v = Math.max(0, Number(value) || 0);
      const t = this.ctx.currentTime;
      const d = Math.max(0.008, dur == null ? 0.04 : dur);
      try {
        if (typeof param.cancelAndHoldAtTime === 'function') {
          param.cancelAndHoldAtTime(t);
        } else {
          const cur = Number(param.value) || 0;
          param.cancelScheduledValues(t);
          param.setValueAtTime(cur, t);
        }
        param.linearRampToValueAtTime(v, t + d);
      } catch (_) {
        try {
          param.cancelScheduledValues(t);
          param.setValueAtTime(v, t);
        } catch (_) {
          /* ignora */
        }
      }
    },

    cancelAudioFrame() {
      if (!this.audioQueued) return;
      if (this.audioUsesRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.audioFrame);
      else clearTimeout(this.audioFrame);
      this.audioQueued = false;
      this.audioFrame = 0;
    },

    flushAudio(tau) {
      if (!this.ctx) return;
      const d = Math.max(0.01, tau == null ? this.audioTau : tau);
      const targets = [
        [this.master && this.master.gain, AudioState.masterTarget()],
        [this.sfxFader && this.sfxFader.gain, AudioState.sfxTarget()],
        [this.musicBus && this.musicBus.gain, AudioState.musicTarget()],
      ];
      for (const [param, value] of targets) {
        if (param) this.rampParam(param, value, d);
      }
    },

    // v1.5: aplica volumes/mudos das três faixas (geral, música e efeitos).
    // Por padrão coalesce por frame (no máximo uma rampa por frame durante o
    // arrasto); com `immediate` cancela o pendente e aplica na hora (mudo,
    // botão de som, fim do arrasto).
    applyAudio(tau, immediate) {
      if (!this.ctx) return;
      const d = Math.max(0.01, tau == null ? this.audioTau : tau);
      this.audioTau = d;
      if (immediate) {
        this.cancelAudioFrame();
        this.flushAudio(d);
        return;
      }
      if (this.audioQueued) return;
      this.audioQueued = true;
      const run = () => {
        this.audioQueued = false;
        this.audioFrame = 0;
        this.flushAudio(this.audioTau);
      };
      if (typeof requestAnimationFrame === 'function') {
        this.audioUsesRaf = true;
        this.audioFrame = requestAnimationFrame(run);
      } else {
        this.audioUsesRaf = false;
        this.audioFrame = setTimeout(run, 16);
      }
    },

    // -----------------------------------------------------------------------
    // Cues de seleção/UI: um som curto por grupo (personagem, mapa, aba...).
    // Trocar de opção no mesmo grupo desvanece a voz anterior em 35 ms; jamais
    // há duas assinaturas do mesmo grupo tocando junto.
    // -----------------------------------------------------------------------
    cue(name, group, opts) {
      if (!this.ctx || !this.master || !AudioState.sfxAudible()) return null;
      const key = group || name;
      const prev = this.cues.get(key);
      if (prev && !prev.stopped) this.stopNode(prev, 0.035);
      const handle = this.play(name, opts);
      if (handle) this.cues.set(key, handle);
      return handle;
    },

    stopCue(group, fade) {
      const h = this.cues.get(group);
      if (!h) return;
      this.cues.delete(group);
      if (!h.stopped) this.stopNode(h, fade == null ? 0.06 : fade);
    },

    // Animações do card de mapa: fogo ao ativar o difícil, água ao desligar.
    mapFrame(kind) {
      return this.cue(kind === 'water' ? 'waterFrame' : 'fireFrame', 'mapFrame');
    },

    selChar(id) {
      const key = id === 'neve' ? 'selCharNeve' : id === 'maga' ? 'selCharMaga' : id === 'lancador' ? 'selCharLancador' : id === 'revenante' ? 'selCharRevenant' : 'selCharRobo';
      return this.cue(key, 'selChar');
    },
    selMap(id) {
      return this.cue(cleanMapId(id) === 'campos-gramados' ? 'selMapMeadow' : cleanMapId(id) === 'laboratorio-abandonado' ? 'selMapLab' : 'selMapVoltaic', 'selMap');
    },
    selRoom() {
      return this.cue('selRoom', 'selRoom');
    },
    selBot(level) {
      const key = level === 'easy' ? 'selBotEasy' : level === 'hard' ? 'selBotHard' : 'selBotMedium';
      return this.cue(key, 'selBot');
    },
    selTab() { return this.cue('selTab', 'selTab'); },
    selPill() { return this.cue('selPill', 'selPill'); },
    selToggle(on) { return this.cue(on ? 'selToggleOn' : 'selToggleOff', 'selToggle'); },
    selTime() { return this.cue('selTime', 'selTime'); },
    uiConfirm() { return this.cue('uiConfirm', 'uiConfirm'); },
    selUnavailable() { return this.cue('selUnavailable', 'selUnavailable'); },

    ui(name) {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      this.unlock();
      this.play(name, { force: true, bus: this.uiBus });
    },

    drop() { this.play('drop'); },
    boom() { this.play('boom'); },
    // Efeitos sintetizados das habilidades (sem arquivos extras): ondas curtas
    // de osciladores para escudo, congelamento, empurrão, teleporte e recusa.
    synth(kind, delay) {
      if (!this.ctx || !this.master || !AudioState.sfxAudible()) return;
      try {
        const ctx = this.ctx;
        const t0 = ctx.currentTime + 0.005 + Math.max(0, delay || 0);
        const specs = {
          cast: [[520, 780, 0.12, 'triangle', 0.16]],
          shield: [[300, 720, 0.22, 'sine', 0.2], [900, 1250, 0.16, 'triangle', 0.1]],
          freeze: [[1320, 1760, 0.16, 'sine', 0.16], [990, 1320, 0.2, 'triangle', 0.1]],
          push: [[180, 420, 0.11, 'sawtooth', 0.12]],
          blink: [[980, 320, 0.18, 'sine', 0.18], [1540, 660, 0.16, 'triangle', 0.08]],
          deny: [[220, 150, 0.16, 'square', 0.1]],
          gem: [[1400, 220, 0.28, 'sawtooth', 0.13], [880, 160, 0.26, 'triangle', 0.12]],
          // v1.8: reserva sintetizada do impacto do raio, usada só enquanto
          // raio_atingir.ogg / trovao.ogg ainda não estão decodificados.
          bolt: [[72, 34, 0.55, 'sawtooth', 0.24], [1500, 160, 0.2, 'square', 0.11], [430, 68, 0.34, 'triangle', 0.16]],
          thunder: [[92, 40, 2.2, 'sawtooth', 0.16], [62, 36, 2.8, 'triangle', 0.24], [150, 50, 0.9, 'triangle', 0.12]],
          // Eventos de Campos Gramados (sem arquivos novos; síntese curta):
          // rajada de vento (ruído grave que sobe e some) e a borboleta ladra
          // (roubo/largada/morte), disparados pelo fx do snapshot.
          gust: [[170, 430, 0.55, 'sawtooth', 0.035], [260, 150, 0.5, 'triangle', 0.05]],
          thiefSteal: [[740, 1240, 0.1, 'triangle', 0.11], [1240, 620, 0.13, 'sine', 0.07]],
          thiefDrop: [[360, 200, 0.12, 'sine', 0.11], [180, 120, 0.1, 'triangle', 0.06]],
          thiefDie: [[660, 150, 0.22, 'triangle', 0.12], [220, 90, 0.2, 'sine', 0.08]],
          // v1.9: Lançador — pega a bomba, arremessa (whoosh), pousa e cancela.
          throwGrab: [[420, 760, 0.09, 'triangle', 0.12], [900, 1300, 0.07, 'sine', 0.08]],
          throwFly: [[240, 620, 0.26, 'sawtooth', 0.055], [520, 980, 0.22, 'triangle', 0.075]],
          throwLand: [[180, 90, 0.12, 'sine', 0.14], [120, 70, 0.1, 'triangle', 0.08]],
          throwCancel: [[520, 380, 0.09, 'sine', 0.1], [300, 220, 0.08, 'triangle', 0.06]],
        };
        const list = specs[kind] || specs.cast;
        for (let i = 0; i < list.length; i++) {
          const [f0, f1, dur, type, vol] = list[i];
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          const st = t0 + i * 0.045;
          osc.type = type;
          osc.frequency.setValueAtTime(f0, st);
          osc.frequency.exponentialRampToValueAtTime(Math.max(30, f1), st + dur);
          g.gain.setValueAtTime(0.0001, st);
          g.gain.exponentialRampToValueAtTime(vol, st + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0001, st + dur);
          osc.connect(g);
          g.connect(this.sfxBus || this.master);
          this.track({ src: osc, gain: g, oneShot: true });
          osc.start(st);
          osc.stop(st + dur + 0.02);
        }
      } catch (_) {
        /* ignora */
      }
    },
    // v1.8: impacto do Raio da Arena Voltaica. O estalo do raio toca na hora
    // (raio_atingir.ogg), o trovão entra ~100 ms depois (trovao.ogg) e a gema
    // continua por cima. Enquanto um arquivo não estiver decodificado, usa a
    // síntese de reserva e dispara o carregamento para os próximos raios.
    boltStrike() {
      if (!this.ctx || !this.master || !AudioState.sfxAudible()) return;
      if (this.buffers.has('boltStrike')) {
        this.play('boltStrike');
      } else {
        this.load('boltStrike');
        this.synth('bolt');
      }
      if (this.buffers.has('thunder')) {
        this.play('thunder', { delay: BOLT_THUNDER_DELAY });
      } else {
        this.load('thunder');
        this.synth('thunder', BOLT_THUNDER_DELAY);
      }
      this.synth('gem');
    },
    brick() { this.play('brick'); },
    pickup(kind) {
      this.play(
        kind === 'f' ? 'pickup_f' : kind === 'b' ? 'pickup_b' : kind === 'n' ? 'pickup_b' : 'pickup_s'
      );
    },
    burn() { this.play('burn'); },
    die() { this.play('die'); },
    seal() { this.play('seal'); },
    // SFX do evento do Laboratório Abandonado (fx do snapshot: labArrive,
    // labStart, labPowerDown, labPowerRestore).
    labArrive() { this.play('labArrive'); },
    labDoor() { this.play('labDoor'); },
    labPowerDown() { this.play('labPowerDown'); },
    labPowerRestore() { this.play('labPowerRestore'); },
    revShoot() { this.play('revShoot'); },
    revHit() { this.play('revHit'); },
    revDisintegrate() { this.play('revDisintegrate'); },
    revCharge() { this.play('revCharge'); },
    tick() { this.play('tick'); },
    // Prévia das barras de volume: usa volume_preview.ogg (um "toc" curto e
    // macio), no máximo UMA voz por vez, com intervalo mínimo de 100 ms e uma
    // prévia final garantida para o último valor (trailing). O ganho sai
    // direto no alvo da faixa × master, fora do compressor, então cada faixa
    // reflete seu próprio mudo e 0% fica em silêncio. O tick.ogg do relógio
    // não é mais usado aqui.
    previewLevel(ch) {
      const master = AudioState.masterTarget();
      const channel = ch === 'music' ? AudioState.musicTarget() : ch === 'sfx' ? AudioState.sfxTarget() : 1;
      const cue = SOUND_GAIN.volumePreview != null ? SOUND_GAIN.volumePreview : 1;
      return cue * master * channel;
    },

    playPreview(ch) {
      if (!this.ctx) return false;
      const vol = this.previewLevel(ch);
      if (!(vol > 0.0001)) return false;
      const buf = this.buffers.get('volumePreview');
      if (!buf) {
        this.load('volumePreview');
        return false;
      }
      try {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        g.gain.value = vol;
        src.connect(g);
        g.connect(ctx.destination);
        const active = this.previewNodes;
        active.push(src);
        src.onended = () => {
          const i = active.indexOf(src);
          if (i !== -1) active.splice(i, 1);
        };
        src.start(0);
        return true;
      } catch (_) {
        return false;
      }
    },

    previewVolume(ch) {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      this.unlock();
      if (!(this.previewLevel(ch) > 0.0001)) {
        // 0% ou faixa muda: qualquer prévia pendente é descartada.
        this.previewDirty = false;
        if (this.previewTimer) {
          clearTimeout(this.previewTimer);
          this.previewTimer = 0;
        }
        return;
      }
      this.previewDirty = true;
      this.previewCh = ch;
      // Relógio monotônico de parede: o intervalo mínimo é entre disparos
      // reais de start(), mesmo com o AudioContext suspenso (currentTime parado).
      const now = performance.now() / 1000;
      if (now - this.previewLastAt >= AUDIO_PREVIEW_MIN_GAP) {
        if (this.playPreview(ch)) {
          this.previewDirty = false;
          this.previewLastAt = now;
          // Já tocou agora: um trailing ainda armado dispararia 1–20 ms depois
          // (timer atrasado no event loop) e colaria duas vozes; cancela.
          if (this.previewTimer) {
            clearTimeout(this.previewTimer);
            this.previewTimer = 0;
          }
        }
        return;
      }
      // Dentro do intervalo: agenda UMA prévia trailing com o último valor.
      if (this.previewTimer) return;
      const queueTrailing = () => {
        const wait = Math.max(0.01, AUDIO_PREVIEW_MIN_GAP - (performance.now() / 1000 - this.previewLastAt));
        this.previewTimer = setTimeout(() => {
          this.previewTimer = 0;
          if (!this.previewDirty || !this.ctx) return;
          const targetCh = this.previewCh;
          if (!(this.previewLevel(targetCh) > 0.0001)) {
            this.previewDirty = false;
            return;
          }
          const at = performance.now() / 1000;
          if (at - this.previewLastAt < AUDIO_PREVIEW_MIN_GAP) {
            // O timer acordou antes do intervalo real: reagenda em vez de tocar.
            queueTrailing();
            return;
          }
          if (this.playPreview(targetCh)) {
            this.previewDirty = false;
            this.previewLastAt = at;
          }
        }, Math.ceil(wait * 1000) + 2);
      };
      queueTrailing();
    },
    roundWin() { this.play('roundWin'); },
    roundLose() { this.play('roundLose'); },
    // Jingle de derrota: fica rastreado como o de vitória para parar na hora
    // em que o anfitrião começa outra partida ou o jogador sai da partida.
    loseGame() {
      this.stopDefeat(0);
      this.defeatNode = this.play('loseGame');
    },
    charSelect() { this.play('charSelect'); },
    shieldBreak() { this.play('shieldBreak'); },
    shieldEnd() { this.play('shieldEnd'); },
    swapAlert() { this.play('swapAlert'); },
  };
  // =========================================================================
  // Som (WebAudio) — integração com a partida e desbloqueio
  // soundUnlock, syncMatchAudio e helpers de áudio da partida.
  // =========================================================================
  function soundUnlock() {
    Sound.unlock();
  }

  // Mantém a trilha de acordo com a fase da partida: música só durante a
  // partida (jogando ou entre rodadas) e para quando alguém vence; no fim do
  // jogo o campeão ouve jogo_vitoria uma única vez (sem loop).
  function syncMatchAudio(snap) {
    if (!snap) {
      Sound.stopAll(0);
      return;
    }
    const inGame = S.screen === 'game';
    if (inGame && (snap.phase === 'playing' || snap.phase === 'roundEnd')) {
      // Nova partida (inclusive quando o anfitrião reinicia logo após o
      // fim de jogo): corta vitória/derrota e começa a trilha do zero.
      Sound.stopVictory(0);
      Sound.stopDefeat(0);
      Sound.startMusic();
    } else {
      Sound.stopMusic();
      if (!(inGame && snap.phase === 'matchEnd')) Sound.stopDefeat();
    }
    if (inGame && snap.phase === 'matchEnd') {
      const won = !!(S.you && snap.championId && snap.championId === S.you.id);
      if (won) Sound.startVictory();
      else Sound.stopVictory();
    } else {
      Sound.stopVictory();
    }
  }
  // =========================================================================
  // Helpers de interface
  // =========================================================================
  let toastTimer = null;
  function toast(text, ms = 2800) {
    const el = $('toast');
    el.textContent = text;
    el.classList.remove('hidden');
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  // =========================================================================
  // Pausa do que está fora da tela (viewport)
  // - isOnScreen(el): teste síncrono usado pelos canvas/loops para não
  //   atualizar nem desenhar quando o próprio elemento saiu da viewport.
  // - OffscreenAnim: IntersectionObserver marca .anim-offscreen em qualquer
  //   elemento sem interseção com a tela; o CSS pausa a animação do elemento
  //   e dos pseudo-elementos. Um MutationObserver observa também os nós
  //   criados depois (cards, salas, modais, HUD), então vale de forma geral.
  // =========================================================================
  const OFFSCREEN_ANIM_CLASS = 'anim-offscreen';
  function isOnScreen(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 &&
      r.right > 0 && r.left < window.innerWidth &&
      r.bottom > 0 && r.top < window.innerHeight;
  }
  const OffscreenAnim = (() => {
    let io = null;
    let mo = null;
    const watched = new WeakSet();
    function watch(el) {
      if (!io || !el || el.nodeType !== 1 || watched.has(el)) return;
      watched.add(el);
      io.observe(el);
    }
    function watchTree(root) {
      if (!root || root.nodeType !== 1) return;
      watch(root);
      if (!root.querySelectorAll) return;
      const list = root.querySelectorAll('*');
      for (let i = 0; i < list.length; i++) watch(list[i]);
    }
    function start() {
      if (io || typeof IntersectionObserver !== 'function') return;
      io = new IntersectionObserver((entries) => {
        for (let i = 0; i < entries.length; i++) {
          const en = entries[i];
          en.target.classList.toggle(OFFSCREEN_ANIM_CLASS, !en.isIntersecting);
        }
      });
      watchTree(document.body);
      if (typeof MutationObserver !== 'function') return;
      mo = new MutationObserver((muts) => {
        for (let i = 0; i < muts.length; i++) {
          const added = muts[i].addedNodes;
          for (let j = 0; j < added.length; j++) watchTree(added[j]);
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
    return { start };
  })();

  // Ajusta a arena ao espaço que sobra de verdade na tela: mede a topbar e o
  // HUD (que podem quebrar em duas linhas conforme o nº de jogadores/tela) e
  // injeta o "--arena-chrome" usado no cálculo da largura/altura da arena.
  let arenaChrome = '';
  function isDesktopLayout() {
    return window.matchMedia('(min-width: 981px)').matches && !document.body.classList.contains('touch');
  }
  function fitArena() {
    if (S.screen !== 'game') return;
    const shell = document.querySelector('.arena-shell');
    const topbar = document.querySelector('.topbar');
    const side = $('gameSide');
    const main = $('gameMain');
    const dock = $('bombDock');
    const hint = document.querySelector('.keys-hint');
    const screenEl = $('screen-game');
    if (!shell || !topbar || !side || !main || !screenEl) return;
    const ss = getComputedStyle(screenEl);
    const ms = getComputedStyle(main);
    const isTouch = document.body.classList.contains('touch');
    const isLandscape = window.matchMedia('(orientation: landscape)').matches;
    // v2 (paisagem no toque): a topbar vira um cluster flutuante e o placar /
    // rodada / selos vão para os cantos livres dos gutters (fora do fluxo),
    // então a arena usa a altura inteira — só as margens de segurança e as
    // safe areas de tela cheia/app instalado entram na conta.
    const landTouch = isTouch && isLandscape;
    let used = 0;
    const appEl = $('app');
    const appPad = appEl ? getComputedStyle(appEl) : null;
    const safePad = appPad ? (parseFloat(appPad.paddingTop) || 0) + (parseFloat(appPad.paddingBottom) || 0) : 0;
    if (landTouch) {
      used = safePad;
    } else {
      used =
        topbar.offsetHeight +
        (parseFloat(ms.paddingTop) || 0) +
        (parseFloat(ms.paddingBottom) || 0) +
        (parseFloat(ss.paddingBottom) || 0) +
        8 +
        safePad;
      if (!isDesktopLayout()) {
        const sideStyle = getComputedStyle(side);
        used += side.offsetHeight + (parseFloat(sideStyle.marginBottom) || 0) + 8;
        if (!isTouch) {
          if (dock && getComputedStyle(dock).display !== 'none') used += dock.offsetHeight + 8;
          if (hint && getComputedStyle(hint).display !== 'none') used += hint.offsetHeight + 2;
        } else {
          // v1.4.2: no celular em pé o joystick/botões ficam empilhados embaixo
          // da arena e entram na conta; em paisagem eles são absolutos nas
          // laterais (position:absolute) e não gastam altura.
          const tc = $('touchControls');
          if (tc) {
            const ts = getComputedStyle(tc);
            if (ts.display !== 'none' && ts.position !== 'absolute') {
              // v1.5: margens automáticas centralizam os controles no espaço
              // vazio; só a altura deles entra na conta (sem ler margem usada).
              used += tc.offsetHeight + 6;
            }
          }
        }
      } else if (document.documentElement.getAttribute('data-ambient') === 'lab') {
        // Laboratório Abandonado no computador: o dock de habilidade/bomba
        // fica abaixo da arena (a ala leste ocupa o espaço à direita), então
        // a altura dele entra no --arena-chrome para tudo caber na tela.
        if (dock && getComputedStyle(dock).display !== 'none') used += dock.offsetHeight + 8;
      }
      // Espectador: faixa "ASSISTINDO" acima da arena (padding-top de .arena-shell)
      if (document.body.classList.contains('spectating')) used += 46;
    }
    // v1.5.1.1/v2: em paisagem os controles de toque ficam nas laterais; mede
    // cada lado separadamente (joystick à esquerda; habilidade + rótulo +
    // bomba à direita) e injeta --touch-left/--touch-right: a arena é
    // centralizada no vão livre entre os dois clusters, com folga dos dois
    // lados, em vez de reservar duas faixas iguais (que desperdiçavam largura
    // em telas como 667×375).
    let gutter = 0;
    if (document.body.classList.contains('touch') && window.matchMedia('(orientation: landscape)').matches) {
      const tc = $('touchControls');
      const joy = $('joystick');
      const wrap = $('touchAbilityWrap');
      const bomb = $('touchBomb');
      const label = wrap ? wrap.querySelector('.touch-ability-label') : null;
      const gap = 8; // folga mínima entre a arena e os controles
      let leftSpace = 0;
      let rightSpace = 0;
      if (tc && joy && wrap && bomb && getComputedStyle(tc).display !== 'none' && getComputedStyle(tc).position === 'absolute') {
        const jr = joy.getBoundingClientRect();
        const wr = wrap.getBoundingClientRect();
        const br = bomb.getBoundingClientRect();
        const lr = label ? label.getBoundingClientRect() : null;
        const rightClusterLeft = Math.min(wr.left, br.left, lr && lr.width > 0 ? lr.left : Infinity);
        leftSpace = Math.ceil(Math.max(0, jr.right) + gap);
        rightSpace = Math.ceil(Math.max(0, window.innerWidth - rightClusterLeft) + gap);
      } else if (landTouch) {
        // Espectador (controles ocultos): mantém faixas laterais para as
        // colunas de HUD (rodada/selos à esquerda, cards à direita).
        const w = window.innerWidth;
        leftSpace = Math.round(Math.min(168, Math.max(128, w * 0.19)));
        rightSpace = Math.round(Math.min(188, Math.max(156, w * 0.223)));
      }
      if (leftSpace || rightSpace) {
        gutter = leftSpace + rightSpace;
        const lVal = leftSpace + 'px';
        const rVal = rightSpace + 'px';
        if (screenEl.style.getPropertyValue('--touch-left') !== lVal) screenEl.style.setProperty('--touch-left', lVal);
        if (screenEl.style.getPropertyValue('--touch-right') !== rVal) screenEl.style.setProperty('--touch-right', rVal);
      }
    }
    const gutterVal = gutter ? `${gutter}px` : '0px';
    if (screenEl.style.getPropertyValue('--touch-gutter') !== gutterVal) {
      screenEl.style.setProperty('--touch-gutter', gutterVal);
      if (typeof MapFx !== 'undefined' && MapFx) MapFx.invalidate();
    }
    // Em paisagem no toque a arena pode usar a altura toda (sem o piso de 60px).
    const val = Math.max(landTouch ? 4 : 60, Math.ceil(used) + 4) + 'px';
    if (val !== arenaChrome) {
      arenaChrome = val;
      shell.style.setProperty('--arena-chrome', val);
      if (typeof MapFx !== 'undefined' && MapFx) MapFx.invalidate();
    }
    // Laboratório no computador: o dock horizontal abaixo da arena usa a
    // mesma largura da arena (fica centralizado embaixo dela).
    if (isDesktopLayout() && document.documentElement.getAttribute('data-ambient') === 'lab') {
      const aw = Math.round(shell.getBoundingClientRect().width) + 'px';
      if (main.style.getPropertyValue('--lab-arena-w') !== aw) main.style.setProperty('--lab-arena-w', aw);
    }
    // v1.10: com o --arena-chrome aplicado, o canvas da arena se redimensiona
    // para o tamanho CSS realmente exibido × DPR (só quando o DPR alvo muda).
    syncArenaCanvas();
    // v1.12: o fit mudou o layout do HUD/arena; os rects em cache do MapFx
    // (arena/frente) são remedidos na próxima pintura.
    if (typeof MapFx !== 'undefined' && MapFx && MapFx.invalidate) MapFx.invalidate();
  }

  // v1.10: mudanças de HUD/selo (snapshot 20 Hz, relógio, contagem regressiva)
  // apenas agendam UM fitArena no próximo rAF em vez de forçar layout síncrono
  // dentro do handler do WebSocket ou do quadro.
  let fitArenaQueued = 0;
  function scheduleFitArena() {
    if (fitArenaQueued) return;
    fitArenaQueued = window.requestAnimationFrame(() => {
      fitArenaQueued = 0;
      if (S.screen !== 'game') return;
      arenaVisibleAt = 0;
      fitArena();
    });
  }

  // Recalcula o espaço útil da tela (arena x topbar/HUD/controles) e volta a
  // página para o topo — no celular a página fica travada, sem rolagem.
  function fitLayout() {
    if (document.body.classList.contains('touch')) {
      try { window.scrollTo(0, 0); } catch (_) { /* ignora */ }
    }
    arenaChrome = '';
    fitArena();
  }

  function showScreen(name) {
    if (S.screen === name) return;
    if (name === 'lobby' || name === 'game') preloadMatchArt();
    // Ao deixar a tela de partida (lobby/menu) nenhum som dela continua.
    if (S.screen === 'game' && name !== 'game') Sound.stopAll(0);
    S.screen = name;
    document.body.dataset.screen = name;
    updateNameChip();
    if (name === 'menu') applyBaseTheme();
    else applyMapTheme(activeMapId());
    for (const s of ['menu', 'lobby', 'game']) {
      $('screen-' + s).classList.toggle('active', s === name);
    }
    if (name === 'game') {
      const ae = document.activeElement;
      if (ae && typeof ae.blur === 'function') ae.blur();
      fitArena();
      // v1.10: liga o loop (que fica parado em menu/lobby) já com desenho
      // imediato e sem herdar o congelamento do overlay de fim de rodada.
      nextTickAt = 0;
      arenaVisibleAt = 0;
      arenaFrozen = false;
      ensureLoop();
    } else {
      // v1.10: fora da partida o rAF para (menu/lobby não precisam dele: as
      // animações de UI são CSS) e o MapFx/ambiente limpam as camadas uma vez.
      stopLoop();
      if (ambientCv) {
        ambientCv = null;
        ambientC = null;
        lastAmbientAt = 0;
      }
      if (typeof MapFx !== 'undefined' && MapFx) MapFx.frame(performance.now());
    }
    window.scrollTo(0, 0);
  }

  function setMenuMsg(text, info = false) {
    const el = $('menuMsg');
    el.textContent = text || '';
    el.classList.toggle('info', !!info);
  }

  function setMenuBusy(busy, text) {
    for (const id of ['btnMenuCreate', 'btnMenuJoin', 'btnJoin', 'btnInviteEnter', 'btnRefreshRooms']) {
      const el = $(id);
      if (el) el.disabled = busy;
    }
    if (busy && text) setMenuMsg(text, true);
  }

  function setLobbyMsg(text, info = false) {
    const el = $('lobbyMsg');
    el.textContent = text || '';
    el.classList.toggle('info', !!info);
  }

  function setConnBanner(show, text) {
    const el = $('connBanner');
    el.classList.toggle('hidden', !show);
    if (show && text) el.textContent = text;
  }

  function clearRoomUrl() {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch (_) {
      /* ignora */
    }
  }

  // Modo convite do menu: aberto por ?sala=XXXX. Mostra só o convite (o código
  // já veio no link) e os botões de voltar ao início ou criar a própria sala.
  function enterInviteMode(code) {
    S.inviteCode = code;
    closeJoinPanel();
    const menu = $('screen-menu');
    if (menu) menu.classList.add('invite-mode');
    if ($('inviteCodeBig')) $('inviteCodeBig').textContent = code;
    if ($('inputCode')) $('inputCode').value = code;
    if ($('inviteName')) $('inviteName').textContent = profileName();
    if ($('joinBadge')) $('joinBadge').textContent = 'CONVITE RECEBIDO';
    if ($('joinTitle')) $('joinTitle').textContent = 'Entrar pelo convite';
    if ($('joinSub')) $('joinSub').textContent = 'Entre na sala do seu amigo com o nome do seu perfil.';
  }

  function exitInviteMode(opts) {
    const keepUrl = !!(opts && opts.keepUrl);
    S.inviteCode = '';
    const menu = $('screen-menu');
    if (menu) menu.classList.remove('invite-mode');
    if ($('inputCode')) $('inputCode').value = '';
    if (!keepUrl) clearRoomUrl();
  }

  // -------------------------------------------------------------------------
  // Perfil (nome e foto salvos no navegador) e seletor de foto por cima
  // -------------------------------------------------------------------------
  let profileDraftChar = null;

  function normalizeProfileChar(raw) {
    return typeof CHARS !== 'undefined' && CHARS && CHARS[raw] ? raw : 'robo';
  }

  function profileName() {
    return validName(S.profile.name);
  }

  // v1.9.3: nome e foto de perfil ficam travados durante a partida.
  function profileLocked() {
    return S.screen === 'game';
  }

  function updateNameChip() {
    const btn = $('btnName');
    const txt = $('nameChipText');
    if (!btn || !txt) return;
    const saved = storeGet('bombarena_name');
    const name = validName(S.profile.name || '');
    const has = !!(saved || (S.profile.name && S.profile.name.trim()));
    const locked = profileLocked();
    txt.textContent = has ? name : 'Definir nome';
    btn.classList.toggle('empty', !has);
    btn.classList.toggle('locked', locked);
    btn.disabled = locked;
    btn.title = locked
      ? `Você é ${name}`
      : has
        ? `Você é ${name} — clique para trocar nome e foto de perfil`
        : 'Definir seu nome e foto de perfil';
    btn.setAttribute('aria-label', btn.title);
    syncMenuAvatar();
    if ($('inviteName')) $('inviteName').textContent = has ? name : 'Jogador';
  }

  // A foto escolhida fica num rascunho até salvar o perfil; a telinha de
  // escolha mostra só os ícones, sem nomes.
  function renderProfileAvatar() {
    const img = $('profileAvatarImg');
    if (!img) return;
    const id = normalizeProfileChar(profileDraftChar || S.profile.char);
    const src = charArtUrl(id);
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
  }

  function renderAvatarPicker() {
    const box = $('avatarPics');
    if (!box) return;
    const current = normalizeProfileChar(profileDraftChar || S.profile.char);
    const ids =
      typeof CHAR_ORDER !== 'undefined' && CHAR_ORDER.length
        ? CHAR_ORDER
        : Object.keys(typeof CHARS !== 'undefined' && CHARS ? CHARS : {});
    box.innerHTML = ids
      .map((id, i) => {
        const on = id === current;
        return `<button class="pic-opt${on ? ' is-active' : ''}" type="button" data-profile-pic="${esc(id)}" aria-pressed="${on ? 'true' : 'false'}" aria-label="Foto de perfil ${i + 1}"><span class="pic-disc" aria-hidden="true"><img src="${esc(charArtUrl(id))}" alt="" width="72" height="72" draggable="false"></span><span class="pic-check" aria-hidden="true">${uiIcon('check')}</span></button>`;
      })
      .join('');
  }

  function openAvatarModal() {
    const modal = $('avatarModal');
    if (!modal || profileLocked()) return;
    renderAvatarPicker();
    modal.classList.remove('hidden');
  }

  function closeAvatarModal(silent) {
    const modal = $('avatarModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    const nm = $('nameModal');
    if (silent || !nm || nm.classList.contains('hidden')) return;
    const back = $('btnProfilePic');
    if (!back) return;
    setTimeout(() => {
      if ($('nameModal') && !$('nameModal').classList.contains('hidden') && modal.classList.contains('hidden')) {
        try {
          back.focus({ preventScroll: true });
        } catch (_) {
          /* ignora */
        }
      }
    }, 0);
  }

  function selectProfilePicture(raw) {
    if (profileLocked()) return;
    const id = normalizeProfileChar(raw);
    const changed = id !== normalizeProfileChar(profileDraftChar || S.profile.char);
    profileDraftChar = id;
    renderProfileAvatar();
    if (changed) {
      soundUnlock();
      Sound.selChar(id);
    }
    closeAvatarModal();
  }

  function openNameModal(force) {
    if (profileLocked()) {
      if (!force) toast('Não dá para trocar nome ou foto durante a partida.', 2200);
      return;
    }
    S.nameForced = !!force;
    const modal = $('nameModal');
    const input = $('inputName');
    profileDraftChar = normalizeProfileChar(S.profile.char);
    closeAvatarModal(true);
    input.value = S.profile.name || '';
    $('nameMsg').textContent = '';
    $('btnNameCancel').classList.toggle('hidden', !!force);
    $('btnNameSave').textContent = force ? 'Salvar e continuar' : 'Salvar perfil';
    renderProfileAvatar();
    modal.classList.remove('hidden');
    fitModalToViewport(modal);
    setTimeout(() => {
      try {
        input.focus();
        input.select();
      } catch (_) {
        /* ignora */
      }
      fitModalToViewport(modal);
    }, 40);
  }

  function closeNameModal() {
    if (S.nameForced) return;
    closeAvatarModal(true);
    profileDraftChar = null;
    resetModalViewport($('nameModal'));
    $('nameModal').classList.add('hidden');
  }

  function saveName(raw) {
    if (profileLocked()) return;
    const clean = String(raw || '').replace(/[<>]/g, '').trim().slice(0, 14);
    if (!clean) {
      $('nameMsg').textContent = 'Digite um nome para continuar.';
      $('inputName').focus();
      return;
    }
    const name = clean;
    const chosenPic = profileDraftChar ? normalizeProfileChar(profileDraftChar) : null;
    S.profile.name = name;
    S.nameForced = false;
    profileDraftChar = null;
    closeAvatarModal(true);
    if (chosenPic && chosenPic !== normalizeProfileChar(S.profile.char)) selectChar(chosenPic);
    storeSet('bombarena_name', name);
    resetModalViewport($('nameModal'));
    $('nameModal').classList.add('hidden');
    updateNameChip();
    if (S.session) {
      S.session.name = name;
      if (!S.session.spectator) sendMsg({ t: 'rename', name });
    }
    if (S.inviteCode && $('inviteName')) $('inviteName').textContent = name;
    toast(`Perfil salvo: ${name}`, 1800);
    if (S.pendingCreate) {
      const pending = S.pendingCreate;
      S.pendingCreate = null;
      startCreate(pending);
    }
  }

  // v1.7.0: ícone de UI do sprite /assets/ui/icons.svg (currentColor).
  function uiIcon(name, cls) {
    return '<svg class="icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/ui/icons.svg?v=2#i-' + name + '"></use></svg>';
  }

  function updateSoundBtn() {
    const btn = $('btnSound');
    if (!btn) return;
    btn.innerHTML = uiIcon(S.soundOn ? 'sound-on' : 'sound-off');
    btn.classList.toggle('muted', !S.soundOn);
    btn.title = S.soundOn ? 'Desligar sons' : 'Ligar sons';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', S.soundOn ? 'false' : 'true');
  }

  // v1.5: modal de áudio (engrenagem no canto superior direito). Cada faixa
  // tem uma barra (0–100) e um botão de mudo; o mudo geral é o mesmo do botão
  // de som da topbar. Tudo fica salvo em localStorage.
  function renderAudioModal() {
    const rows = document.querySelectorAll('#audioRows [data-audio]');
    if (!rows.length) return;
    rows.forEach((row) => {
      const ch = row.getAttribute('data-audio');
      const slider = row.querySelector('[data-audio-slider]');
      const valEl = row.querySelector('.audio-val');
      const btn = row.querySelector('[data-audio-mute]');
      const val = ch === 'master' ? AudioState.master : ch === 'music' ? AudioState.music : AudioState.sfx;
      const muted = ch === 'master' ? !S.soundOn : ch === 'music' ? AudioState.muteMusic : AudioState.muteSfx;
      if (slider) {
        if (document.activeElement !== slider) slider.value = String(val);
        slider.style.setProperty('--fill', val + '%');
        slider.setAttribute('aria-valuetext', `${val}%${muted ? ' (mudo)' : ''}`);
      }
      if (valEl) valEl.textContent = muted ? `${val}% · mudo` : `${val}%`;
      row.classList.toggle('muted', muted);
      if (btn) {
        btn.innerHTML = uiIcon(muted ? 'sound-off' : ch === 'music' ? 'music' : 'sound-on');
        btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
        const base =
          ch === 'master' ? 'Silenciar tudo' : ch === 'music' ? 'Silenciar música' : 'Silenciar efeitos sonoros';
        btn.title = muted ? base.replace('Silenciar', 'Ativar') : base;
        btn.setAttribute('aria-label', btn.title);
      }
    });
  }

  function openAudioModal() {
    const m = $('audioModal');
    if (!m) return;
    releaseAllInputs();
    renderAudioModal();
    m.classList.remove('hidden');
    fitModalToViewport(m);
  }

  function closeAudioModal() {
    const m = $('audioModal');
    if (!m || m.classList.contains('hidden')) return;
    resetModalViewport(m);
    m.classList.add('hidden');
  }

  let audioSaveTimer = 0;

  function clearAudioSaveTimer() {
    if (audioSaveTimer) {
      clearTimeout(audioSaveTimer);
      audioSaveTimer = 0;
    }
  }

  function scheduleAudioSave() {
    if (audioSaveTimer) return;
    audioSaveTimer = setTimeout(() => {
      audioSaveTimer = 0;
      AudioState.save();
    }, 200);
  }

  function flushAudioSave() {
    clearAudioSaveTimer();
    AudioState.save();
  }

  // Atualiza só a linha da faixa durante o arrasto (sem redesenhar o modal
  // inteiro nem trocar ícones/HTML a cada passo).
  function updateAudioRow(ch) {
    if (ch !== 'master' && ch !== 'music' && ch !== 'sfx') return;
    const row = document.querySelector('#audioRows [data-audio="' + ch + '"]');
    if (!row) return;
    const val = ch === 'master' ? AudioState.master : ch === 'music' ? AudioState.music : AudioState.sfx;
    const muted = ch === 'master' ? !S.soundOn : ch === 'music' ? AudioState.muteMusic : AudioState.muteSfx;
    const slider = row.querySelector('[data-audio-slider]');
    const valEl = row.querySelector('.audio-val');
    if (slider) {
      if (document.activeElement !== slider) slider.value = String(val);
      slider.style.setProperty('--fill', val + '%');
      slider.setAttribute('aria-valuetext', `${val}%${muted ? ' (mudo)' : ''}`);
    }
    if (valEl) valEl.textContent = muted ? `${val}% · mudo` : `${val}%`;
    row.classList.toggle('muted', muted);
  }

  function audioChanged(playUi) {
    clearAudioSaveTimer();
    AudioState.save();
    // Ações discretas (botão de som/mudo): aplica a rampa na hora.
    Sound.applyAudio(0.03, true);
    // Se a música voltou a ficar audível, pré-carrega a trilha do mapa atual.
    Sound.preloadMusic();
    updateSoundBtn();
    renderAudioModal();
    // v1.5.2.4: o som de ligar só toca quando o áudio volta a ficar ligado;
    // desligar é silencioso (sem arquivo de desligar).
    if (playUi && S.soundOn) Sound.ui('soundOn');
  }

  // `commit` = evento change/fim do arrasto. Durante o arrasto (input) o ganho
  // é coalescido por frame em Sound.applyAudio, a persistência é adiada e a
  // prévia macia (volume_preview.ogg) é limitada a uma voz a cada 100 ms.
  function setAudioChannel(ch, value, commit) {
    if (ch !== 'master' && ch !== 'music' && ch !== 'sfx') return false;
    const v = clampVol(value, 100);
    const prev = AudioState[ch];
    const changed = prev !== v;
    if (changed) {
      AudioState[ch] = v;
      updateAudioRow(ch);
      Sound.applyAudio(0.05);
      Sound.previewVolume(ch);
      scheduleAudioSave();
    }
    if (commit) {
      Sound.applyAudio(0.05, true);
      flushAudioSave();
    }
    return changed;
  }

  function toggleAudioMute(ch) {
    soundUnlock();
    if (ch === 'master') S.soundOn = !S.soundOn;
    else if (ch === 'music') AudioState.muteMusic = !AudioState.muteMusic;
    else if (ch === 'sfx') AudioState.muteSfx = !AudioState.muteSfx;
    else return;
    // v1.5.2.4: mudo/ativar faixa no modal não toca som de UI.
    audioChanged(false);
  }

  // =========================================================================
  // Ajuda (wiki): guia rápido em estilo wiki — índice lateral, artigos com
  // mídia carregada sob demanda, seletores de personagem/arena, pesquisa e
  // links internos. O histórico de novidades fica no modal próprio (Novidades).
  // =========================================================================
  const HELP_TABS = ['basico', 'poderes', 'personagens', 'arenas', 'salas'];
  let helpActiveTab = 'basico';
  let helpChar = 'robo';
  let helpMap = 'arena-voltaica';
  let helpRaid = 'robo';

  function openHelp() {
    const modal = $('helpModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    resetHelpSearch();
    selectHelpTab(helpActiveTab);
  }
  function closeHelp() {
    const modal = $('helpModal');
    if (!modal) return;
    modal.classList.add('hidden');
    // v1.13 (consumo): descarrega os GIFs ao fechar para não continuarem
    // animando escondidos; ao reabrir a aba ativa recarrega do cache.
    unloadHelpMedia(modal);
    hideHelpSearch();
  }

  function loadHelpMedia(root) {
    if (!root) return;
    const imgs = root.querySelectorAll('img[data-src]');
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      // Variantes dentro de subpainéis ocultos (personagem/arena/raio) só
      // carregam quando ficarem visíveis.
      if (img.closest && img.closest('[hidden]')) continue;
      const src = img.getAttribute('data-src');
      if (!src) continue;
      img.removeAttribute('data-src');
      img.setAttribute('src', src);
    }
  }

  // Devolve os GIFs de uma área aos dados (sem src) para o navegador parar de
  // decodificar/animar mídia que não está visível.
  function unloadHelpMedia(root) {
    if (!root) return;
    const imgs = root.querySelectorAll('img.help-gif[src]');
    for (let i = 0; i < imgs.length; i++) {
      const src = imgs[i].getAttribute('src');
      if (!src) continue;
      imgs[i].removeAttribute('src');
      imgs[i].setAttribute('data-src', src);
    }
  }

  function syncHelpNavSubs() {
    const modal = $('helpModal');
    if (!modal) return;
    const subs = modal.querySelectorAll('.wiki-nav-sub');
    for (let i = 0; i < subs.length; i++) {
      const sub = subs[i];
      const ch = sub.getAttribute('data-help-goto-char');
      const mp = sub.getAttribute('data-help-goto-map');
      let on = false;
      if (ch) on = helpActiveTab === 'personagens' && ch === helpChar;
      else if (mp) on = helpActiveTab === 'arenas' && mp === helpMap;
      sub.classList.toggle('is-current', on);
      if (on) sub.setAttribute('aria-current', 'true');
      else sub.removeAttribute('aria-current');
    }
  }

  function selectHelpTab(id) {
    const modal = $('helpModal');
    if (!modal) return;
    if (HELP_TABS.indexOf(id) === -1) id = HELP_TABS[0];
    helpActiveTab = id;
    const links = modal.querySelectorAll('.wiki-nav-link[data-help-tab]');
    for (let i = 0; i < links.length; i++) {
      const on = links[i].getAttribute('data-help-tab') === id;
      links[i].classList.toggle('is-active', on);
      if (on) links[i].setAttribute('aria-current', 'page');
      else links[i].removeAttribute('aria-current');
    }
    const pages = modal.querySelectorAll('[data-help-panel]');
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const on = page.getAttribute('data-help-panel') === id;
      if (!on) {
        page.setAttribute('hidden', '');
        unloadHelpMedia(page);
        continue;
      }
      page.removeAttribute('hidden');
      if (id === 'personagens') selectHelpChar(helpChar);
      else if (id === 'arenas') { selectHelpMap(helpMap); selectHelpRaid(helpRaid); }
      else loadHelpMedia(page);
    }
    const content = $('helpContent');
    if (content) content.scrollTop = 0;
    syncHelpNavSubs();
  }

  function selectHelpChar(id) {
    const modal = $('helpModal');
    if (!modal) return;
    const btns = modal.querySelectorAll('[data-help-char-btn]');
    let valid = false;
    for (let i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-help-char-btn') === id) valid = true;
    }
    if (!valid) id = 'robo';
    helpChar = id;
    for (let i = 0; i < btns.length; i++) {
      const on = btns[i].getAttribute('data-help-char-btn') === id;
      btns[i].classList.toggle('is-active', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const boxes = modal.querySelectorAll('[data-help-char]');
    for (let i = 0; i < boxes.length; i++) {
      const on = boxes[i].getAttribute('data-help-char') === id;
      if (on) {
        boxes[i].removeAttribute('hidden');
        loadHelpMedia(boxes[i]);
      } else {
        boxes[i].setAttribute('hidden', '');
        unloadHelpMedia(boxes[i]);
      }
    }
    syncHelpNavSubs();
  }

  function selectHelpMap(id) {
    const modal = $('helpModal');
    if (!modal) return;
    const btns = modal.querySelectorAll('[data-help-map]');
    let valid = false;
    for (let i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-help-map') === id) valid = true;
    }
    if (!valid) id = 'arena-voltaica';
    helpMap = id;
    for (let i = 0; i < btns.length; i++) {
      const on = btns[i].getAttribute('data-help-map') === id;
      btns[i].classList.toggle('is-active', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const boxes = modal.querySelectorAll('[data-help-map-view]');
    for (let i = 0; i < boxes.length; i++) {
      const on = boxes[i].getAttribute('data-help-map-view') === id;
      if (on) {
        boxes[i].removeAttribute('hidden');
        loadHelpMedia(boxes[i]);
      } else {
        boxes[i].setAttribute('hidden', '');
        unloadHelpMedia(boxes[i]);
      }
    }
    syncHelpNavSubs();
  }

  // Alterna o exemplo do Raio entre o Robô (sobrevive e vira Supercharged) e
  // outro personagem (a Maga da Ana, que morre na casa marcada).
  function selectHelpRaid(id) {
    const modal = $('helpModal');
    if (!modal) return;
    const btns = modal.querySelectorAll('[data-help-raid-btn]');
    let valid = false;
    for (let i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-help-raid-btn') === id) valid = true;
    }
    if (!valid) id = 'robo';
    helpRaid = id;
    for (let i = 0; i < btns.length; i++) {
      const on = btns[i].getAttribute('data-help-raid-btn') === id;
      btns[i].classList.toggle('is-active', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const views = modal.querySelectorAll('[data-help-raid]');
    for (let i = 0; i < views.length; i++) {
      const on = views[i].getAttribute('data-help-raid') === id;
      if (on) {
        views[i].removeAttribute('hidden');
        loadHelpMedia(views[i]);
      } else {
        views[i].setAttribute('hidden', '');
        unloadHelpMedia(views[i]);
      }
    }
  }

  // Pesquisa da wiki: filtra um índice curto de páginas e seções e leva direto
  // ao artigo (e ao personagem/arena, quando for o caso).
  const HELP_SEARCH = [
    { title: 'Primeiros passos', where: 'Página', tab: 'basico', keys: 'objetivo pontos rodada mover controles entrar partida criar sala' },
    { title: 'Entrar na partida', where: 'Primeiros passos', tab: 'basico', keys: 'antes de jogar primeira partida apelido foto criar sala entrar sala convite mapa iniciar anfitrião bot' },
    { title: 'Controles no celular', where: 'Primeiros passos', tab: 'basico', keys: 'celular joystick toque mobile botão polegar flutuante mira lançador' },
    { title: 'Regras da bomba', where: 'Bombas e power-ups', tab: 'poderes', keys: 'regras soltar plantar pavio 2,2 fogo pedra tijolo queimar power-up reação em cadeia' },
    { title: 'Bombas e power-ups', where: 'Página', tab: 'poderes', keys: '+bomba +alcance +velocidade nuke tijolo power-up' },
    { title: 'Personagens', where: 'Página', tab: 'personagens', keys: 'habilidades recarga tecla e' },
    { title: 'Robô', where: 'Personagens', tab: 'personagens', char: 'robo', keys: 'campo de força escudo supercharged atordoamento' },
    { title: 'Boneco de Neve', where: 'Personagens', tab: 'personagens', char: 'neve', keys: 'toque congelante congelar empurrar gelo' },
    { title: 'Maga', where: 'Personagens', tab: 'personagens', char: 'maga', keys: 'salto arcano teleporte teleportar' },
    { title: 'Lançador', where: 'Personagens', tab: 'personagens', char: 'lancador', keys: 'arremesso arremessar mira arco joystick de mira' },
    { title: 'Revenante', where: 'Personagens', tab: 'personagens', char: 'revenante', keys: 'tiro desintegrador projetil plasma ciano desintegrar atordoa atordoar stun 1 segundo arma brilho luz recarga 9 s' },
    { title: 'Arenas', where: 'Página', tab: 'arenas', keys: 'mapas anéis fechamento' },
    { title: 'Arena Voltaica', where: 'Arenas', tab: 'arenas', map: 'arena-voltaica', keys: 'raio supercharged robô choque atordoamento' },
    { title: 'Campos Gramados', where: 'Arenas', tab: 'arenas', map: 'campos-gramados', keys: 'vento rajada borboleta ladra armadilha' },
    { title: 'Laboratório Abandonado', where: 'Arenas', tab: 'arenas', map: 'laboratorio-abandonado', keys: 'nevasca escuridão escuridao luz porta leste criogenia robótica robotica visão visao 2 casas apagão apagao energia' },
    { title: 'Fechamento em anéis', where: 'Arenas', tab: 'arenas', keys: 'anéis fechamento borda 5x5 esmagado' },
    { title: 'Salas e partida', where: 'Página', tab: 'salas', keys: 'lobby código pública privada bots anfitrião espectadores reconexão' },
    { title: 'Criar e entrar em salas', where: 'Salas e partida', tab: 'salas', keys: 'criar sala entrar código convite lista salas abertas ao vivo assistir espectador mapa sem mapa' },
    { title: 'Bots e dificuldades', where: 'Salas e partida', tab: 'salas', keys: 'bots fácil médio difícil anfitrião remover' },
    { title: 'Perfil, áudio e tela cheia', where: 'Salas e partida', tab: 'salas', keys: 'perfil nome foto apelido avatar áudio som volume música efeitos mudo tela cheia fullscreen instalar' },
    { title: 'Placar, HUD e desempate', where: 'Salas e partida', tab: 'salas', keys: 'placar hud pontos relógio eventos rodada coroa seta apelido nome empate desempate vaga sobrevivente' },
    { title: 'Sair e fim de partida', where: 'Salas e partida', tab: 'salas', keys: 'sair voltar lobby jogar de novo fim partida' }
  ];
  let helpSearchIndex = [];
  let helpSearchActive = -1;

  function helpNorm(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function hideHelpSearch() {
    const box = $('helpSearchResults');
    if (box) box.classList.add('hidden');
    helpSearchActive = -1;
  }

  function resetHelpSearch() {
    const input = $('helpSearch');
    if (input) input.value = '';
    helpSearchIndex = [];
    hideHelpSearch();
  }

  function setHelpSearchActive(idx) {
    const box = $('helpSearchResults');
    if (!box) return;
    const items = box.querySelectorAll('.wiki-search-item');
    if (!items.length) {
      helpSearchActive = -1;
      return;
    }
    helpSearchActive = ((idx % items.length) + items.length) % items.length;
    for (let i = 0; i < items.length; i++) {
      const on = i === helpSearchActive;
      items[i].classList.toggle('is-active', on);
      items[i].setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && typeof items[i].scrollIntoView === 'function') items[i].scrollIntoView({ block: 'nearest' });
    }
  }

  function renderHelpSearch() {
    const input = $('helpSearch');
    const box = $('helpSearchResults');
    if (!input || !box) return;
    const q = helpNorm(input.value).trim();
    if (!q) {
      helpSearchIndex = [];
      hideHelpSearch();
      return;
    }
    const words = q.split(/\s+/);
    const found = [];
    for (let i = 0; i < HELP_SEARCH.length; i++) {
      const item = HELP_SEARCH[i];
      const hay = helpNorm(item.title + ' ' + item.where + ' ' + item.keys);
      let ok = true;
      for (let w = 0; w < words.length; w++) {
        if (hay.indexOf(words[w]) === -1) {
          ok = false;
          break;
        }
      }
      if (ok) found.push(item);
    }
    helpSearchIndex = found.slice(0, 8);
    helpSearchActive = helpSearchIndex.length ? 0 : -1;
    box.textContent = '';
    if (!helpSearchIndex.length) {
      const p = document.createElement('p');
      p.className = 'wiki-search-empty';
      p.textContent = 'Nenhuma página encontrada.';
      box.appendChild(p);
    } else {
      helpSearchIndex.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wiki-search-item' + (idx === 0 ? ' is-active' : '');
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');
        btn.setAttribute('data-help-search-item', String(idx));
        const title = document.createElement('span');
        title.textContent = item.title;
        const where = document.createElement('small');
        where.textContent = item.where;
        btn.appendChild(title);
        btn.appendChild(where);
        box.appendChild(btn);
      });
    }
    box.classList.remove('hidden');
  }

  function goHelpSearch(idx) {
    const item = helpSearchIndex[idx];
    if (!item) return;
    soundUnlock();
    if (item.char) Sound.selChar(item.char);
    else if (item.map) Sound.selMap(item.map);
    else Sound.selTab();
    selectHelpTab(item.tab);
    if (item.char) selectHelpChar(item.char);
    if (item.map) selectHelpMap(item.map);
    const input = $('helpSearch');
    if (input) {
      input.value = '';
      input.blur();
    }
    helpSearchIndex = [];
    hideHelpSearch();
  }

  function initHelpGuide() {
    const modal = $('helpModal');
    if (!modal) return;
    modal.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || !target.closest) return;
      const searchItem = target.closest('[data-help-search-item]');
      if (searchItem) {
        goHelpSearch(Number(searchItem.getAttribute('data-help-search-item')));
        return;
      }
      const sub = target.closest('.wiki-nav-sub[data-help-tab]');
      if (sub) {
        const tab = sub.getAttribute('data-help-tab');
        const ch = sub.getAttribute('data-help-goto-char');
        const mp = sub.getAttribute('data-help-goto-map');
        const tabChanged = tab !== helpActiveTab;
        const prevChar = helpChar;
        const prevMap = helpMap;
        soundUnlock();
        selectHelpTab(tab);
        if (ch) {
          selectHelpChar(ch);
          if (tabChanged || helpChar !== prevChar) Sound.selChar(helpChar);
        } else if (mp) {
          selectHelpMap(mp);
          if (tabChanged || helpMap !== prevMap) Sound.selMap(helpMap);
        } else if (tabChanged) {
          Sound.selTab();
        }
        return;
      }
      const tabBtn = target.closest('.wiki-nav-link[data-help-tab], [data-help-link]');
      if (tabBtn) {
        const tab = tabBtn.getAttribute('data-help-tab') || tabBtn.getAttribute('data-help-link');
        if (tab !== helpActiveTab) {
          soundUnlock();
          Sound.selTab();
        }
        selectHelpTab(tab);
        return;
      }
      const charBtn = target.closest('[data-help-char-btn]');
      if (charBtn) {
        const id = charBtn.getAttribute('data-help-char-btn');
        if (id !== helpChar) {
          soundUnlock();
          Sound.selChar(id);
        }
        selectHelpChar(id);
        return;
      }
      const raidBtn = target.closest('[data-help-raid-btn]');
      if (raidBtn) {
        const id = raidBtn.getAttribute('data-help-raid-btn');
        if (id !== helpRaid) {
          soundUnlock();
          Sound.selPill();
        }
        selectHelpRaid(id);
        return;
      }
      const mapBtn = target.closest('[data-help-map]');
      if (mapBtn) {
        const prevMap = helpMap;
        selectHelpMap(mapBtn.getAttribute('data-help-map'));
        if (helpMap !== prevMap) {
          soundUnlock();
          Sound.selMap(helpMap);
        }
      }
    });
    const input = $('helpSearch');
    if (input) {
      input.addEventListener('input', renderHelpSearch);
      input.addEventListener('focus', () => {
        if (input.value.trim()) renderHelpSearch();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (input.value) {
            resetHelpSearch();
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        if (e.key === 'ArrowDown' && helpSearchIndex.length) {
          e.preventDefault();
          setHelpSearchActive(helpSearchActive + 1);
        } else if (e.key === 'ArrowUp' && helpSearchIndex.length) {
          e.preventDefault();
          setHelpSearchActive(helpSearchActive - 1);
        } else if (e.key === 'Enter' && helpSearchIndex.length) {
          e.preventDefault();
          e.stopPropagation();
          goHelpSearch(helpSearchActive >= 0 ? helpSearchActive : 0);
        }
      });
    }
    document.addEventListener('click', (e) => {
      const box = $('helpSearchResults');
      const search = modal.querySelector('.wiki-search');
      if (!box || !search || box.classList.contains('hidden')) return;
      if (!search.contains(e.target)) hideHelpSearch();
    });
  }

  // =========================================================================
  // Novidades (update log): modal próprio aberto pelo card do menu.
  // Os dados vêm de public/update-log.js, gerado de docs/update-log-jogador.md
  // por scripts/build-update-log.js (`npm run update-log`). Cada versão tem
  // tema, padrão de fundo e banner próprios (public/assets/updates/); o
  // mapeamento fica aqui no cliente para manter o update-log.js só com texto.
  // =========================================================================
  const UPDATE_THEMES = {
    'V1.1.0': { slug: 'arena-ritmo', a: '#ffb347', a2: '#ff6b5e', bg1: '#1d0e12', bg2: '#30150f', ink: '#2a1204', pattern: 'rings' },
    'V1.2.0': { slug: 'fundacao', a: '#6ec8ff', a2: '#8b8cff', bg1: '#0a1430', bg2: '#15214c', ink: '#04162e', pattern: 'grid' },
    'V1.2.1': { slug: 'tela-cheia', a: '#8fb4ff', a2: '#5ee6d0', bg1: '#0a1238', bg2: '#141d56', ink: '#051033', pattern: 'rays' },
    'V1.2.2': { slug: 'toque', a: '#5eead4', a2: '#38bdf8', bg1: '#071c26', bg2: '#0d2e3d', ink: '#032027', pattern: 'dots' },
    'V1.2.3': { slug: 'oito-direcoes', a: '#d8a5ff', a2: '#ff8fd0', bg1: '#190f36', bg2: '#291552', ink: '#170733', pattern: 'rays' },
    'V1.2.4': { slug: 'destaque', a: '#ff9ec4', a2: '#ffd36b', bg1: '#28102a', bg2: '#3a1638', ink: '#2c0718', pattern: 'dots' },
    'V1.2.5': { slug: 'aneis', a: '#ff905e', a2: '#ffd257', bg1: '#260d0e', bg2: '#371410', ink: '#2b0b04', pattern: 'rings' },
    'V1.3.0': { slug: 'bots', a: '#7fd6ff', a2: '#a7b6ff', bg1: '#0b1630', bg2: '#152447', ink: '#04142c', pattern: 'circuit' },
    'V1.3.1': { slug: 'relampago', a: '#ffe066', a2: '#6ec8ff', bg1: '#141228', bg2: '#1f1b40', ink: '#2a1e00', pattern: 'rays' },
    'V1.4.0': { slug: 'herois', a: '#ffd166', a2: '#b388ff', bg1: '#1a1030', bg2: '#261748', ink: '#2a1802', pattern: 'stars' },
    'V1.4.1': { slug: 'refino', a: '#9fe6ff', a2: '#c4a7ff', bg1: '#0b1830', bg2: '#16214c', ink: '#05182e', pattern: 'stars' },
    'V1.4.2': { slug: 'arraste', a: '#7ef0b2', a2: '#5ed0ff', bg1: '#08201e', bg2: '#0e322f', ink: '#03231a', pattern: 'grid' },
    'V1.4.2.5': { slug: 'cantos', a: '#ffc857', a2: '#58d6c8', bg1: '#131428', bg2: '#1c203c', ink: '#291a02', pattern: 'grid' },
    'V1.4.2.6': { slug: 'coroa', a: '#ffd257', a2: '#c18cff', bg1: '#1d1230', bg2: '#2b1946', ink: '#2a1a02', pattern: 'stars' },
    'V1.5.0': { slug: 'nuke', a: '#ffd23f', a2: '#ff6252', bg1: '#1b1410', bg2: '#291b12', ink: '#251a00', pattern: 'hazard' },
    'V1.5.1': { slug: 'quinas', a: '#7ef0c0', a2: '#6ec8ff', bg1: '#081f1e', bg2: '#0e3034', ink: '#03211c', pattern: 'grid' },
    'V1.5.1.1': { slug: 'rotulos', a: '#9ad7ff', a2: '#ffd36b', bg1: '#0c1830', bg2: '#162448', ink: '#04172c', pattern: 'dots' },
    'V1.5.2': { slug: 'queda-nuclear', a: '#ff9a3d', a2: '#ff5d4c', bg1: '#1d0f18', bg2: '#2e1519', ink: '#2a0e02', pattern: 'hazard' },
    'V1.5.2.2': { slug: 'mira-firme', a: '#ff7a8a', a2: '#ffd257', bg1: '#1f0c18', bg2: '#301125', ink: '#2b0612', pattern: 'rings' },
    'V1.5.2.3': { slug: 'fim-de-jogo', a: '#b9a5ff', a2: '#ff9ad5', bg1: '#130f30', bg2: '#1f1849', ink: '#10062e', pattern: 'stars' },
    'V1.5.2.4': { slug: 'tique', a: '#ffd166', a2: '#8fd0ff', bg1: '#10172a', bg2: '#1a233c', ink: '#281a02', pattern: 'dots' },
    'V1.5.3': { slug: 'calibragem', a: '#ffa94d', a2: '#66e0ff', bg1: '#1b1220', bg2: '#281a2e', ink: '#291203', pattern: 'rings' },
    'V1.6.0': { slug: 'arena-voltaica', a: '#ffc857', a2: '#a77bff', bg1: '#0f0c2c', bg2: '#1b1346', ink: '#261503', pattern: 'rays' },
    'V1.6.1': { slug: 'tempo-limite', a: '#ffcf5c', a2: '#7f9cff', bg1: '#13122c', bg2: '#1f1c44', ink: '#291b03', pattern: 'grid' },
    'V1.7.0': { slug: 'tempestade', a: '#ffe066', a2: '#8f8cff', bg1: '#0c1230', bg2: '#181642', ink: '#241c00', pattern: 'rain' },
    'V1.7.1': { slug: 'flutuante', a: '#6ee7d8', a2: '#7fb2ff', bg1: '#081c28', bg2: '#0e2e42', ink: '#03202a', pattern: 'waves' },
    'V1.7.2': { slug: 'descarga', a: '#ffd257', a2: '#ff6b7a', bg1: '#190f24', bg2: '#281330', ink: '#2a1a02', pattern: 'rays' },
    'V1.8.0': { slug: 'campos-gramados', a: '#9ef0a8', a2: '#ff9ed6', bg1: '#0b2018', bg2: '#133222', ink: '#05220f', pattern: 'garden' },
    'V1.8.1': { slug: 'leveza', a: '#a8f0d8', a2: '#9fd0ff', bg1: '#0a1c24', bg2: '#112e36', ink: '#052020', pattern: 'waves' },
    'V1.9.0': { slug: 'lancador', a: '#ffd257', a2: '#ff8a5c', bg1: '#141428', bg2: '#211b3f', ink: '#291a02', pattern: 'target' },
    'V1.9.1': { slug: 'precisao', a: '#7fe6ff', a2: '#ffd166', bg1: '#11122e', bg2: '#1a1c4a', ink: '#04202c', pattern: 'target' },
    'V2.0': { slug: 'revenante', a: '#7fe9ff', a2: '#ffb23e', bg1: '#081522', bg2: '#102c44', ink: '#04151f', pattern: 'stars' },
    'V2.1': { slug: 'tiro-tatico', a: '#7fe6ff', a2: '#ffd166', bg1: '#071824', bg2: '#0f2b3a', ink: '#04151f', pattern: 'target' },
    'V2.1.1': { slug: 'tiro-cinco', a: '#7fe6ff', a2: '#ffb454', bg1: '#071722', bg2: '#0e2a32', ink: '#04151f', pattern: 'target' }
  };
  const UPDATE_THEME_FALLBACK = { slug: 'generico', a: '#ffb02e', a2: '#a77bff', bg1: '#0f1026', bg2: '#1c1a44', ink: '#291a02', pattern: 'stars' };
  const UPDATE_BANNER_DIR = '/assets/updates/';
  const UPDATE_ICON_RE = /^([^\sA-Za-zÀ-ÿ0-9*`]+)\s*/u;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  let updEntries = [];
  let updIndex = 0;
  let updRailBuilt = false;
  let updScrollRaf = 0;
  let updTocLock = 0;
  let updTocTimer = 0;

  function updateThemeFor(version) {
    return UPDATE_THEMES[version] || UPDATE_THEME_FALLBACK;
  }
  function updateBannerUrl(theme) {
    return UPDATE_BANNER_DIR + 'banner-' + theme.slug + '.svg';
  }
  function updateVersionScore(v) {
    const m = String(v || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
    if (!m) return 0;
    return (((+m[1] * 1000 + (+m[2] || 0)) * 1000 + (+m[3] || 0)) * 1000 + (+m[4] || 0));
  }
  function updEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function updSvgIcon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '/assets/ui/icons.svg?v=2#i-' + name);
    svg.appendChild(use);
    return svg;
  }
  function updBannerImg(src, cls) {
    const img = updEl('img', cls);
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.addEventListener('error', () => {
      if (img.dataset.fallback) return;
      img.dataset.fallback = '1';
      img.src = UPDATE_BANNER_DIR + 'banner-generico.svg';
    });
    img.src = src;
    return img;
  }

  // Separa o item do update log em ícone, título e corpo. O formato gerado é
  // `**<ícone> <título>:** <texto>`, com `**negrito**` e `` `código` `` no corpo.
  function splitUpdateItem(text) {
    const raw = String(text || '').trim();
    const m = raw.match(/^\*\*([^*]+)\*\*\s*:?\s*([\s\S]*)$/);
    if (!m) return { icon: '•', title: '', body: raw, sub: [] };
    let head = m[1].trim();
    let icon = '';
    const im = head.match(UPDATE_ICON_RE);
    if (im && im[1].trim()) {
      icon = im[1].trim();
      head = head.slice(im[0].length).trim();
    }
    head = head.replace(/[\s:;.–—-]+$/, '').trim();
    let body = (m[2] || '').trim();
    if (/^[a-zà-ÿ]/.test(body)) body = body.charAt(0).toUpperCase() + body.slice(1);
    return { icon: icon || '•', title: head, body, sub: [] };
  }

  function updateCap(text) {
    const raw = String(text || '');
    return /^[a-zà-ÿ]/.test(raw) ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
  }

  function appendUpdateInline(parent, text) {
    const raw = String(text || '');
    const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
    let last = 0;
    let m;
    while ((m = re.exec(raw))) {
      if (m.index > last) parent.appendChild(document.createTextNode(raw.slice(last, m.index)));
      if (m[1] != null) {
        parent.appendChild(updEl('b', '', m[1]));
      } else {
        parent.appendChild(updEl('code', '', m[2]));
      }
      last = re.lastIndex;
    }
    if (last < raw.length) parent.appendChild(document.createTextNode(raw.slice(last)));
  }

  function readUpdateEntries() {
    const data = window.BOMBARENA_UPDATE_LOG;
    const list = data && Array.isArray(data.versions) ? data.versions.slice() : [];
    return list
      .filter((v) => v && v.version)
      .sort((a, b) => updateVersionScore(b.version) - updateVersionScore(a.version));
  }

  // Rail esquerdo: uma entrada por versão, da mais nova para a mais antiga.
  function buildUpdatesRail() {
    const list = $('updList');
    if (!list) return false;
    updEntries = readUpdateEntries();
    updRailBuilt = true;
    list.textContent = '';
    const total = updEntries.length;
    const countPill = $('updCountPill');
    const railCount = $('updRailCount');
    if (countPill) countPill.textContent = total ? `${total} atualizações` : 'Atualizações';
    if (railCount) railCount.textContent = total ? `${total} versões` : '';
    if (!total) {
      list.appendChild(updEl('p', 'upd-empty', 'Não foi possível carregar as novidades.'));
      return false;
    }
    updEntries.forEach((entry, idx) => {
      const theme = updateThemeFor(entry.version);
      const first = Array.isArray(entry.items) && entry.items.length ? splitUpdateItem(entry.items[0].text) : null;
      const title = (first && first.title) || entry.note || 'Atualização';
      const btn = updEl('button', 'upd-item');
      btn.type = 'button';
      btn.dataset.updIdx = String(idx);
      btn.tabIndex = -1;
      btn.style.setProperty('--item-a', theme.a);
      btn.style.setProperty('--item-ink', theme.ink);
      btn.title = `${entry.version} — ${title}`;
      const art = updEl('span', 'upd-item-art');
      art.setAttribute('aria-hidden', 'true');
      art.style.backgroundImage =
        'linear-gradient(90deg, rgba(6,8,20,.97) 0%, rgba(6,8,20,.87) 46%, rgba(6,8,20,.28) 100%), url("' + updateBannerUrl(theme) + '")';
      btn.appendChild(art);
      const body = updEl('span', 'upd-item-body');
      const top = updEl('span', 'upd-item-top');
      top.appendChild(updEl('span', 'upd-item-ver', entry.version));
      if (idx === 0) top.appendChild(updEl('span', 'upd-item-flag', 'Nova'));
      top.appendChild(updEl('span', 'upd-item-date', entry.date || ''));
      body.appendChild(top);
      body.appendChild(updEl('span', 'upd-item-title', title));
      btn.appendChild(body);
      list.appendChild(btn);
    });
    return true;
  }

  function updateUpdFooter(index, total) {
    const newer = updEntries[index - 1];
    const older = updEntries[index + 1];
    const btnPrev = $('btnUpdPrev');
    const btnNext = $('btnUpdNext');
    const prevVer = $('updPrevVer');
    const nextVer = $('updNextVer');
    if (btnPrev) btnPrev.disabled = !newer;
    if (btnNext) btnNext.disabled = !older;
    if (prevVer) prevVer.textContent = newer ? newer.version : '—';
    if (nextVer) nextVer.textContent = older ? older.version : '—';
    const pos = $('updPos');
    if (pos) pos.textContent = total ? `Atualização ${index + 1} de ${total}` : '';
  }

  function setUpdateTocActive(index, flash) {
    const scroll = $('updScroll');
    if (!scroll) return;
    const cards = Array.from(scroll.querySelectorAll('.upd-card'));
    const tocItems = Array.from(scroll.querySelectorAll('.upd-toc-item'));
    tocItems.forEach((btn, i) => {
      const on = i === index;
      btn.classList.toggle('is-active', on);
      if (on) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });
    cards.forEach((card, i) => card.classList.toggle('is-current', i === index));
    if (!flash) return;
    const card = cards[index];
    if (!card) return;
    if (card.scrollIntoView) {
      try {
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (_) {
        card.scrollIntoView();
      }
    }
    card.classList.remove('is-flash');
    void card.offsetWidth;
    card.classList.add('is-flash');
    setTimeout(() => card.classList.remove('is-flash'), 900);
  }

  // Mantém o índice "Nesta versão" sincronizado com a rolagem do conteúdo.
  function syncUpdateToc() {
    const scroll = $('updScroll');
    if (!scroll) return;
    const cards = Array.from(scroll.querySelectorAll('.upd-card'));
    if (!cards.length) return;
    const top = scroll.getBoundingClientRect().top;
    const line = top + Math.min(96, scroll.clientHeight * 0.24);
    let current = 0;
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].getBoundingClientRect().top <= line) current = i;
    }
    if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 6) current = cards.length - 1;
    setUpdateTocActive(current, false);
  }

  function onUpdScroll() {
    if (updScrollRaf) return;
    updScrollRaf = requestAnimationFrame(() => {
      updScrollRaf = 0;
      if (Date.now() < updTocLock) return;
      syncUpdateToc();
    });
  }

  // Renderiza a versão escolhida: herói com banner + cartões de itens + resumo.
  // Todo o conteúdo textual entra por textContent/createTextNode (sem innerHTML).
  function renderUpdateScreen(entry, index, total) {
    const scroll = $('updScroll');
    if (!scroll) return;
    scroll.textContent = '';
    const theme = updateThemeFor(entry.version);
    const rawItems = Array.isArray(entry.items) ? entry.items : [];
    const items = rawItems.map((it) => {
      const parsed = splitUpdateItem(it && it.text);
      parsed.sub = Array.isArray(it && it.sub) ? it.sub : [];
      return parsed;
    });
    const version = entry.version || '';
    const countLabel = items.length === 1 ? '1 novidade' : `${items.length} novidades`;
    scroll.setAttribute('aria-label', 'Conteúdo da atualização ' + version);

    const article = updEl('article', 'upd-screen');
    article.dataset.updVersion = version;

    // Herói / banner da versão
    const hero = updEl('header', 'upd-hero');
    hero.appendChild(updBannerImg(updateBannerUrl(theme), 'upd-hero-art'));
    const heroCopy = updEl('div', 'upd-hero-copy');
    const eyebrow = updEl('div', 'upd-hero-eyebrow');
    if (index === 0) {
      const badge = updEl('span', 'upd-badge');
      badge.appendChild(updSvgIcon('sparkle'));
      badge.appendChild(document.createTextNode('Mais recente'));
      eyebrow.appendChild(badge);
    } else {
      eyebrow.appendChild(updEl('span', 'upd-badge is-plain', 'Atualização'));
    }
    if (entry.note) eyebrow.appendChild(updEl('span', 'upd-note', entry.note));
    heroCopy.appendChild(eyebrow);
    heroCopy.appendChild(updEl('h1', 'upd-hero-ver', version));
    const meta = updEl('div', 'upd-hero-meta');
    if (entry.date) meta.appendChild(updEl('span', 'upd-hero-date', entry.date));
    meta.appendChild(updEl('span', 'upd-hero-count', countLabel));
    heroCopy.appendChild(meta);
    const headline = (items[0] && items[0].title) || entry.note || 'Novidades da versão';
    heroCopy.appendChild(updEl('p', 'upd-hero-head', headline));
    hero.appendChild(heroCopy);
    article.appendChild(hero);

    // Corpo em duas colunas: cartões dos itens + resumo/índice
    const bodyEl = updEl('div', 'upd-body');
    const copy = updEl('div', 'upd-copy');
    copy.appendChild(updEl('h2', 'upd-section-title', 'O que mudou'));
    const cards = updEl('div', 'upd-cards');
    items.forEach((item, i) => {
      const card = updEl('section', 'upd-card' + (i === 0 ? ' is-current' : ''));
      card.id = 'updCard-' + i;
      card.dataset.updCard = String(i);
      const head = updEl('div', 'upd-card-head');
      const ico = updEl('span', 'upd-card-ico', item.icon || '•');
      ico.setAttribute('aria-hidden', 'true');
      head.appendChild(ico);
      head.appendChild(updEl('h3', 'upd-card-title', item.title || 'Novidade'));
      card.appendChild(head);
      if (item.body) {
        const p = updEl('p', 'upd-card-text');
        appendUpdateInline(p, item.body);
        card.appendChild(p);
      }
      if (item.sub.length) {
        const sub = updEl('ul', 'upd-sublist');
        item.sub.forEach((subText) => {
          const li = updEl('li');
          appendUpdateInline(li, updateCap(subText));
          sub.appendChild(li);
        });
        card.appendChild(sub);
      }
      cards.appendChild(card);
    });
    if (!items.length) cards.appendChild(updEl('p', 'upd-empty', 'Esta versão não tem itens listados.'));
    copy.appendChild(cards);
    bodyEl.appendChild(copy);

    const aside = updEl('aside', 'upd-aside');
    aside.setAttribute('aria-label', 'Resumo da versão');
    if (items.length) {
      const tocCard = updEl('div', 'upd-side-card upd-toc-card');
      tocCard.appendChild(updEl('span', 'upd-side-eyebrow', 'Nesta versão'));
      const toc = updEl('nav', 'upd-toc');
      toc.setAttribute('aria-label', 'Itens desta versão');
      items.forEach((item, i) => {
        const btn = updEl('button', 'upd-toc-item' + (i === 0 ? ' is-active' : ''));
        btn.type = 'button';
        btn.dataset.updToc = String(i);
        if (i === 0) btn.setAttribute('aria-current', 'true');
        const ti = updEl('span', 'upd-toc-ico', item.icon || '•');
        ti.setAttribute('aria-hidden', 'true');
        btn.appendChild(ti);
        btn.appendChild(updEl('span', 'upd-toc-label', item.title || `Item ${i + 1}`));
        toc.appendChild(btn);
      });
      tocCard.appendChild(toc);
      aside.appendChild(tocCard);
    }
    const infoCard = updEl('div', 'upd-side-card upd-info-card');
    infoCard.appendChild(updEl('span', 'upd-side-eyebrow', 'Sobre esta versão'));
    const infoP = updEl('p');
    if (entry.date) {
      infoP.appendChild(document.createTextNode('Publicada em '));
      infoP.appendChild(updEl('b', '', entry.date));
      infoP.appendChild(document.createTextNode('. '));
    }
    infoP.appendChild(document.createTextNode(`Você está vendo a atualização ${index + 1} de ${total} do histórico.`));
    infoCard.appendChild(infoP);
    const tip = updEl('p', 'upd-info-tip');
    tip.appendChild(document.createTextNode('Use '));
    tip.appendChild(updEl('kbd', 'upd-kbd', '↑'));
    tip.appendChild(document.createTextNode(' '));
    tip.appendChild(updEl('kbd', 'upd-kbd', '↓'));
    tip.appendChild(document.createTextNode(' na linha do tempo para trocar de versão.'));
    infoCard.appendChild(tip);
    aside.appendChild(infoCard);
    bodyEl.appendChild(aside);
    article.appendChild(bodyEl);

    scroll.appendChild(article);
    scroll.scrollTop = 0;
    updTocLock = 0;
    setUpdateTocActive(0, false);
  }

  function selectUpdate(index, opts) {
    const o = opts || {};
    const total = updEntries.length;
    if (!total) return;
    const next = Math.max(0, Math.min(total - 1, index));
    updIndex = next;
    const entry = updEntries[next];
    const theme = updateThemeFor(entry.version);
    const shell = document.querySelector('#updatesModal .upd-shell');
    if (shell) {
      shell.style.setProperty('--u-a', theme.a);
      shell.style.setProperty('--u-a2', theme.a2);
      shell.style.setProperty('--u-bg1', theme.bg1);
      shell.style.setProperty('--u-bg2', theme.bg2);
      shell.style.setProperty('--u-ink', theme.ink);
      shell.dataset.updPattern = theme.pattern;
      shell.dataset.updTheme = entry.version;
      shell.dataset.updSlug = theme.slug;
    }
    const verPill = $('updVerPill');
    if (verPill) verPill.textContent = String(entry.version || '').toLowerCase();
    const list = $('updList');
    const railItems = list ? Array.from(list.querySelectorAll('.upd-item')) : [];
    railItems.forEach((item, i) => {
      const on = i === next;
      item.classList.toggle('is-active', on);
      item.tabIndex = on ? 0 : -1;
      if (on) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    });
    const activeItem = railItems[next];
    if (activeItem && o.revealRail !== false && activeItem.scrollIntoView) {
      try {
        activeItem.scrollIntoView({ block: 'nearest' });
      } catch (_) {
        activeItem.scrollIntoView(false);
      }
    }
    renderUpdateScreen(entry, next, total);
    updateUpdFooter(next, total);
  }

  function openUpdatesModal() {
    const modal = $('updatesModal');
    if (!modal) return;
    if (!updRailBuilt || !updEntries.length) buildUpdatesRail();
    if (updEntries.length) {
      selectUpdate(0, { revealRail: false });
    } else {
      const scroll = $('updScroll');
      if (scroll) {
        scroll.textContent = '';
        scroll.appendChild(updEl('p', 'upd-empty', 'Não foi possível carregar as novidades.'));
      }
      const verPill = $('updVerPill');
      if (verPill) verPill.textContent = '—';
      updateUpdFooter(0, 0);
    }
    modal.classList.remove('hidden');
    const scroll = $('updScroll');
    if (scroll) scroll.scrollTop = 0;
  }

  function closeUpdatesModal() {
    const modal = $('updatesModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
  }

  function initUpdatesUi() {
    const modal = $('updatesModal');
    if (!modal) return;
    const closeBtn = $('btnUpdatesClose');
    if (closeBtn) closeBtn.addEventListener('click', closeUpdatesModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeUpdatesModal();
    });

    const list = $('updList');
    if (list) {
      list.addEventListener('click', (e) => {
        const btn = e.target.closest && e.target.closest('.upd-item');
        if (!btn || !list.contains(btn)) return;
        const idx = Number(btn.dataset.updIdx);
        if (Number.isFinite(idx) && idx !== updIndex) {
          soundUnlock();
          Sound.selTab();
          selectUpdate(idx, { revealRail: false });
        }
      });
      list.addEventListener('keydown', (e) => {
        const btn = e.target.closest && e.target.closest('.upd-item');
        if (!btn) return;
        const total = updEntries.length;
        if (!total) return;
        let next = -1;
        if (e.key === 'ArrowDown') next = Math.min(total - 1, updIndex + 1);
        else if (e.key === 'ArrowUp') next = Math.max(0, updIndex - 1);
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = total - 1;
        else return;
        e.preventDefault();
        if (next === updIndex) {
          btn.focus();
          return;
        }
        soundUnlock();
        Sound.selTab();
        selectUpdate(next, { revealRail: true });
        const items = list.querySelectorAll('.upd-item');
        if (items[next]) {
          try {
            items[next].focus({ preventScroll: true });
          } catch (_) {
            items[next].focus();
          }
        }
      });
    }

    const prevBtn = $('btnUpdPrev');
    const nextBtn = $('btnUpdNext');
    if (prevBtn) prevBtn.addEventListener('click', () => {
      if (updIndex > 0) {
        soundUnlock();
        Sound.selTab();
        selectUpdate(updIndex - 1);
      }
    });
    if (nextBtn) nextBtn.addEventListener('click', () => {
      if (updIndex < updEntries.length - 1) {
        soundUnlock();
        Sound.selTab();
        selectUpdate(updIndex + 1);
      }
    });

    const scroll = $('updScroll');
    if (scroll) {
      scroll.addEventListener('scroll', onUpdScroll, { passive: true });
      scroll.addEventListener('click', (e) => {
        const toc = e.target.closest && e.target.closest('.upd-toc-item');
        if (!toc || !scroll.contains(toc)) return;
        const idx = Number(toc.dataset.updToc);
        if (!Number.isFinite(idx)) return;
        soundUnlock();
        Sound.selPill();
        // Mantém o item clicado ativo durante a rolagem suave; só um scroll
        // manual depois disso volta a sincronizar o índice pelo conteúdo.
        updTocLock = Date.now() + 900;
        setUpdateTocActive(idx, true);
        clearTimeout(updTocTimer);
        updTocTimer = setTimeout(() => {
          updTocLock = 0;
        }, 940);
      });
    }
  }
  // =========================================================================
  // Bots: escolher a vaga livre e a dificuldade (Fácil / Médio / Difícil)
  // =========================================================================
  const BotPick = { slot: null, botId: null };

  function firstFreeSlot(room) {
    if (!room) return -1;
    const used = new Set((room.players || []).map((p) => p.slot));
    for (let s = 0; s < 4; s++) if (!used.has(s)) return s;
    return -1;
  }

  // v1.4.2.6: o modal serve para colocar um bot numa vaga livre e também para
  // trocar a dificuldade de um bot existente clicando no ícone dele no card.
  function setBotModalMode(editing, currentLevel) {
    document.querySelectorAll('#botPicks .bot-pick').forEach((btn) => {
      const lv = btn.getAttribute('data-bot-level');
      const isCurrent = editing && lv === currentLevel;
      btn.classList.toggle('active', isCurrent);
      btn.setAttribute('aria-pressed', editing ? (isCurrent ? 'true' : 'false') : 'false');
      const cta = btn.querySelector('.bot-pick-cta');
      if (cta) cta.textContent = editing ? (isCurrent ? 'Dificuldade atual' : 'Trocar para esta') : 'Colocar na vaga';
    });
  }

  function openBotModal(slot) {
    const room = S.room;
    if (!room || room.phase !== 'lobby' || !S.you || room.hostId !== S.you.id) return;
    const wanted = Number.isInteger(slot) ? slot : firstFreeSlot(room);
    if (wanted < 0 || wanted > 3) return;
    if ((room.players || []).some((p) => p.slot === wanted)) return;
    BotPick.slot = wanted;
    BotPick.botId = null;
    if ($('botEyebrow')) $('botEyebrow').textContent = `VAGA ${wanted + 1} DE 4 · VAGA LIVRE`;
    if ($('botTitle')) $('botTitle').textContent = 'Escolha o bot';
    setBotModalMode(false, null);
    const modal = $('botModal');
    if (modal) modal.classList.remove('hidden');
  }

  function openBotEditModal(id) {
    const room = S.room;
    if (!room || room.phase !== 'lobby' || !S.you || S.spectator) return;
    const bot = (room.players || []).find((p) => p.id === String(id) && p.isBot);
    if (!bot) return;
    const cur = BOT_LEVELS[bot.botLevel] ? bot.botLevel : 'medium';
    BotPick.slot = null;
    BotPick.botId = bot.id;
    if ($('botEyebrow')) $('botEyebrow').textContent = `VAGA ${bot.slot + 1} DE 4 · BOT ${botLevelInfo(cur).label.toUpperCase()}`;
    if ($('botTitle')) $('botTitle').textContent = `Dificuldade de ${bot.name}`;
    setBotModalMode(true, cur);
    const modal = $('botModal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeBotModal() {
    BotPick.slot = null;
    BotPick.botId = null;
    if ($('botModal')) $('botModal').classList.add('hidden');
  }

  function pickBotLevel(level) {
    const lv = BOT_LEVELS[level] ? level : 'medium';
    const slot = BotPick.slot;
    const botId = BotPick.botId;
    soundUnlock();
    Sound.selBot(lv);
    closeBotModal();
    if (botId) {
      sendMsg({ t: 'setBotLevel', id: botId, difficulty: lv });
      return;
    }
    if (slot == null) return;
    sendMsg({ t: 'addBot', slot, difficulty: lv });
  }

  // =========================================================================
  // Arrastar cards no lobby (v1.4.1 → v1.4.2)
  // O anfitrião arrasta qualquer card (o próprio, o de outro jogador ou o de
  // um bot); os demais jogadores arrastam o próprio card. Soltar numa vaga
  // livre move o card para lá; soltar sobre outro card troca de lugar — com
  // bot a troca é instantânea (arrastando o card do jogador OU o do bot);
  // com outro jogador humano, o dono da vaga recebe um pedido para aceitar ou
  // recusar. Funciona com mouse e toque via Pointer Events. Não existe mais
  // botão/clique de troca: arrastar o card faz tudo.
  // =========================================================================
  const SlotDrag = { pending: null, active: null, ghost: null, hover: null, justDraggedAt: -9999 };

  function slotDragCleanup() {
    if (SlotDrag.ghost) {
      try { SlotDrag.ghost.remove(); } catch (_) { /* ignora */ }
      SlotDrag.ghost = null;
    }
    if (SlotDrag.active && SlotDrag.active.card) SlotDrag.active.card.classList.remove('drag-source');
    document.body.classList.remove('slot-dragging');
    document.querySelectorAll('#lobbySlots .drop-ready, #lobbySlots .drop-hover').forEach((el) => {
      el.classList.remove('drop-ready', 'drop-hover');
    });
    SlotDrag.hover = null;
    SlotDrag.pending = null;
    SlotDrag.active = null;
  }

  function cancelSlotDrag() {
    if (SlotDrag.pending || SlotDrag.active || SlotDrag.ghost) slotDragCleanup();
  }

  function slotDropAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const slotEl = el && el.closest ? el.closest('#lobbySlots [data-slot]') : null;
    if (!slotEl || !$('lobbySlots') || !$('lobbySlots').contains(slotEl)) return null;
    const n = Number(slotEl.getAttribute('data-slot'));
    return Number.isInteger(n) ? n : null;
  }

  function startSlotDrag(e) {
    const p = SlotDrag.pending;
    if (!p || !p.card) return;
    const rect = p.card.getBoundingClientRect();
    const ghost = p.card.cloneNode(true);
    ghost.classList.add('slot-drag-ghost');
    ghost.classList.remove('drag-source', 'draggable', 'drop-ready', 'drop-hover');
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    document.body.appendChild(ghost);
    p.card.classList.add('drag-source');
    document.body.classList.add('slot-dragging');
    // Todas as outras vagas (livres ou ocupadas) viram alvo de soltar.
    document.querySelectorAll('#lobbySlots [data-slot]').forEach((el) => {
      const n = Number(el.getAttribute('data-slot'));
      if (n !== p.slot) el.classList.add('drop-ready');
    });
    SlotDrag.active = { ...p, offsetX: p.x - rect.left, offsetY: p.y - rect.top, ghost };
    SlotDrag.ghost = ghost;
    SlotDrag.pending = null;
  }

  function onSlotDragMove(e) {
    const a = SlotDrag.active;
    if (!a) {
      const p = SlotDrag.pending;
      if (!p || e.pointerId !== p.pointerId) return;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 7) return;
      startSlotDrag(e);
      if (!SlotDrag.active) return;
      e.preventDefault();
    }
    const active = SlotDrag.active;
    if (!active || e.pointerId !== active.pointerId) return;
    e.preventDefault();
    SlotDrag.ghost.style.left = (e.clientX - active.offsetX) + 'px';
    SlotDrag.ghost.style.top = (e.clientY - active.offsetY) + 'px';
    const rawTarget = slotDropAt(e.clientX, e.clientY);
    const target = rawTarget != null && rawTarget !== active.slot ? rawTarget : null;
    const targetEl = target != null ? document.querySelector(`#lobbySlots [data-slot="${target}"]`) : null;
    if (SlotDrag.hover !== targetEl) {
      if (SlotDrag.hover) SlotDrag.hover.classList.remove('drop-hover');
      SlotDrag.hover = targetEl;
      if (targetEl) targetEl.classList.add('drop-hover');
    }
  }

  function onSlotDragEnd(e) {
    const a = SlotDrag.active;
    if (a) {
      if (e.pointerId != null && e.pointerId !== a.pointerId) return;
      const target = e.type === 'pointercancel' ? null : slotDropAt(e.clientX, e.clientY);
      const data = { id: a.id, slot: a.slot };
      slotDragCleanup();
      SlotDrag.justDraggedAt = performance.now();
      if (target != null && target !== data.slot) {
        // Vaga livre → move; vaga ocupada → troca (o servidor decide: bot na
        // hora, outro humano por pedido de troca).
        sendMsg({ t: 'moveSlot', id: data.id, slot: target });
      }
      return;
    }
    const p = SlotDrag.pending;
    if (p && (e.pointerId == null || e.pointerId === p.pointerId)) SlotDrag.pending = null;
  }

  // =========================================================================
  // Personagem e troca de vagas no lobby (v1.4.0)
  // =========================================================================
  function selectChar(raw) {
    const id = CHARS[raw] ? raw : 'robo';
    S.profile.char = id;
    storeSet('bombarena_char', id);
    syncMenuAvatar();
    if (S.room && S.you && !S.spectator && S.room.phase === 'lobby') {
      const mine = S.room.players.find((p) => p.id === S.you.id);
      if (mine && mine.char !== id) {
        mine.char = id;
        renderLobby();
        sendMsg({ t: 'char', char: id });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Modal de seleção de personagem do lobby (#charPickModal), que substitui o
  // seletor inline. DOM segura; no Render (S.renderHost) ou para personagens
  // na lista de bloqueados, os cards ficam ofuscados com cadeado e "Em breve".
  // -------------------------------------------------------------------------
  let charPickDraft = null;

  function currentCharPickId() {
    const room = S.room;
    const you = S.you;
    const me = room && you ? (room.players || []).find((p) => p.id === you.id) : null;
    return charInfo(me ? me.char : S.profile.char).id;
  }

  function renderCharPickModal() {
    const grid = $('charPickGrid');
    const modalEl = $('charPickModal');
    if (!grid || !modalEl) return;
    const current = currentCharPickId();
    const lockedAll = !!S.renderHost;
    // A escolha só é aplicada ao confirmar; até lá o rascunho fica marcado.
    const selected = !lockedAll && charPickDraft && CHARS[charPickDraft] && !isCharLocked(charPickDraft)
      ? charPickDraft
      : current;
    const card = modalEl.querySelector('.pick-card');
    if (card) card.classList.toggle('is-locked', lockedAll);
    const banner = $('charPickLock');
    if (banner) banner.classList.toggle('hidden', !lockedAll);
    const title = $('charPickTitle');
    if (title) title.textContent = lockedAll ? 'Novos personagens em breve' : 'Escolha quem entra na arena';
    grid.replaceChildren();
    for (const id of CHAR_ORDER) {
      const c = CHARS[id];
      const itemLocked = lockedAll || isCharLocked(id);
      const on = !itemLocked && id === selected;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'char-opt char-pick-opt char-' + id + (on ? ' active' : '') + (itemLocked ? ' locked' : '');
      btn.style.setProperty('--i', String(grid.childElementCount));
      btn.style.setProperty('--char-bg', 'url("/' + charBgUrl(id, 'selecao') + '")');
      btn.setAttribute('data-char-pick', id);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (itemLocked) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.title = c.name + ': em breve';
      }

      const artWrap = document.createElement('span');
      artWrap.className = 'char-pick-art' + (itemLocked ? ' locked' : '');
      const img = document.createElement('img');
      img.className = 'char-pick-art-img';
      img.src = c.art;
      img.alt = '';
      img.width = 104;
      img.height = 104;
      img.draggable = false;
      img.loading = 'lazy';
      artWrap.appendChild(img);
      if (itemLocked) {
        const lock = document.createElement('span');
        lock.className = 'char-pick-art-lock';
        lock.setAttribute('aria-hidden', 'true');
        lock.innerHTML = uiIcon('lock');
        artWrap.appendChild(lock);
      }
      btn.appendChild(artWrap);

      const name = document.createElement('span');
      name.className = 'char-pick-name';
      name.textContent = c.name;
      btn.appendChild(name);

      const ability = document.createElement('span');
      ability.className = 'char-pick-ability';
      const ab = document.createElement('b');
      ab.textContent = c.abilityName;
      ability.appendChild(ab);
      btn.appendChild(ability);

      const short = document.createElement('small');
      short.className = 'char-pick-short';
      short.textContent = itemLocked ? 'Novo personagem a caminho — fique de olho!' : c.abilityShort;
      btn.appendChild(short);

      if (itemLocked) {
        const tag = document.createElement('span');
        tag.className = 'char-pick-lock-tag';
        tag.innerHTML = uiIcon('lock');
        tag.appendChild(document.createTextNode('Em breve'));
        btn.appendChild(tag);
      }

      const check = document.createElement('span');
      check.className = 'char-pick-check';
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML = uiIcon('check');
      btn.appendChild(check);
      grid.appendChild(btn);
    }
    // No Render todos os cards ficam ofuscados; um card "???" extra alimenta o
    // hype de novos personagens que ainda vão chegar.
    if (lockedAll) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'char-opt char-pick-opt locked is-soon';
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
      btn.title = 'Novo personagem: em breve';
      btn.style.setProperty('--i', String(grid.childElementCount));
      const art = document.createElement('span');
      art.className = 'char-pick-art locked';
      const mark = document.createElement('span');
      mark.className = 'char-pick-soon-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '?';
      art.appendChild(mark);
      const lock = document.createElement('span');
      lock.className = 'char-pick-art-lock';
      lock.setAttribute('aria-hidden', 'true');
      lock.innerHTML = uiIcon('lock');
      art.appendChild(lock);
      btn.appendChild(art);
      const name = document.createElement('span');
      name.className = 'char-pick-name';
      name.textContent = '???';
      btn.appendChild(name);
      const ability = document.createElement('span');
      ability.className = 'char-pick-ability';
      const ab = document.createElement('b');
      ab.textContent = 'Habilidade secreta';
      ability.appendChild(ab);
      btn.appendChild(ability);
      const short = document.createElement('small');
      short.className = 'char-pick-short';
      short.textContent = 'Novo personagem a caminho — fique de olho!';
      btn.appendChild(short);
      const tag = document.createElement('span');
      tag.className = 'char-pick-lock-tag';
      tag.innerHTML = uiIcon('lock');
      tag.appendChild(document.createTextNode('Em breve'));
      btn.appendChild(tag);
      grid.appendChild(btn);
    }
    const hint = $('charPickHint');
    if (hint) {
      hint.textContent = lockedAll
        ? 'Estamos preparando novos personagens. Em breve a seleção será liberada por aqui!'
        : 'Escolha um personagem e confirme para aplicar. Dá para trocar a qualquer momento no lobby.';
    }
    const confirmBtn = $('btnCharPickConfirm');
    if (confirmBtn) confirmBtn.disabled = lockedAll;
  }

  function openCharPickModal() {
    charPickDraft = currentCharPickId();
    renderCharPickModal();
    const modal = $('charPickModal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeCharPickModal() {
    charPickDraft = null;
    const modal = $('charPickModal');
    if (modal && !modal.classList.contains('hidden')) modal.classList.add('hidden');
  }

  // Clique num card de personagem: só marca o rascunho; a troca acontece no
  // botão "Confirmar personagem".
  function selectCharPickDraft(rawId) {
    if (S.renderHost) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Novos personagens chegam em breve. Fique de olho!', 2400);
      return;
    }
    const id = String(rawId || '');
    if (!CHARS[id] || isCharLocked(id)) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Este personagem estará disponível em breve.', 2400);
      return;
    }
    // Clicar de novo no item já marcado não repete som nem animação.
    if (charPickDraft === id) return;
    charPickDraft = id;
    soundUnlock();
    Sound.selChar(id);
    for (const opt of document.querySelectorAll('#charPickGrid [data-char-pick]')) {
      const on = opt.getAttribute('data-char-pick') === id;
      opt.classList.toggle('active', on);
      opt.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function confirmCharPick() {
    const id = charPickDraft || currentCharPickId();
    pickChar(id);
  }

  function pickChar(rawId) {
    if (S.renderHost) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Novos personagens chegam em breve. Fique de olho!', 2400);
      return;
    }
    const id = String(rawId || '');
    if (!CHARS[id] || isCharLocked(id)) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Este personagem estará disponível em breve.', 2400);
      return;
    }
    // Confirmar o personagem que já está ativo só fecha o modal (sem repetir
    // o som de seleção nem recriar o lobby).
    if (id === currentCharPickId()) {
      closeCharPickModal();
      const triggerSame = $('charPicker');
      if (triggerSame) {
        try { triggerSame.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
      }
      return;
    }
    soundUnlock();
    Sound.charSelect();
    selectChar(id);
    closeCharPickModal();
    if (S.room && S.you && S.room.phase === 'lobby') renderLobby();
    // renderLobby recria o cartão-resumo: devolve o foco ao botão que abre o modal.
    const trigger = $('charPicker');
    if (trigger) {
      try { trigger.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
    }
  }

  // v1.5.1: o pedido de troca entre jogadores deixa de abrir um modal e vira
  // uma notificação flutuante no canto superior direito (não bloqueia o lobby).
  function openSwapNotice(msg) {
    S.swapReq = {
      id: msg.id,
      fromId: msg.fromId,
      fromName: msg.fromName || 'Jogador',
      fromSlot: msg.fromSlot,
    };
    const text = $('swapText');
    if (text) {
      text.textContent = `${S.swapReq.fromName} quer trocar de lugar com você: vaga ${(msg.fromSlot || 0) + 1} ⇄ vaga ${(msg.toSlot || 0) + 1}.`;
    }
    const notice = $('swapNotice');
    if (notice) notice.classList.remove('hidden');
  }

  function closeSwapNotice(accept) {
    const req = S.swapReq;
    S.swapReq = null;
    const notice = $('swapNotice');
    if (notice) notice.classList.add('hidden');
    if (req && accept != null) sendMsg({ t: 'swapDecision', id: req.id, accept: !!accept });
  }

  function clearSwapState() {
    if (S.swapReq) {
      S.swapReq = null;
      const notice = $('swapNotice');
      if (notice) notice.classList.add('hidden');
    }
    S.swapSentId = null;
  }

  // =========================================================================
  // Aviso de saída (botão Sair, voltar do celular, voltar do navegador)
  // =========================================================================
  const Leave = { open: false, fromPop: false };
  const Hist = { guard: false, restoring: false, restoreTimer: 0 };

  // Cada sala aberta ganha uma entrada extra no histórico: o "voltar" do
  // celular/navegador cai nela e abre o aviso em vez de derrubar a conexão.
  function histPushGuard(code) {
    if (Hist.guard) return;
    try {
      window.history.replaceState({ bombarena: 'room', code }, '', window.location.pathname + '?sala=' + code);
      window.history.pushState({ bombarena: 'guard', code }, '', window.location.pathname + '?sala=' + code);
      Hist.guard = true;
    } catch (_) {
      /* ignora */
    }
  }

  // Depois de cancelar o aviso aberto pelo "voltar", volta para a entrada de
  // proteção que ficou à frente no histórico (ou recoloca uma, se não houver).
  function histRestoreGuard(code) {
    clearTimeout(Hist.restoreTimer);
    Hist.restoring = true;
    try {
      window.history.forward();
    } catch (_) {
      Hist.restoring = false;
    }
    Hist.restoreTimer = setTimeout(() => {
      if (!Hist.restoring) return;
      Hist.restoring = false;
      histPushGuard(code);
    }, 90);
  }

  // Ao sair de fato: o endereço volta a ser o do menu; as entradas antigas da
  // sala que sobrarem no histórico são limpas pelo popstate (sem sair do site).
  function histAfterLeave() {
    Hist.guard = false;
    clearTimeout(Hist.restoreTimer);
    Hist.restoring = false;
    clearRoomUrl();
  }

  // A partida atual só tem o jogador local e bots? (ex.: sala criada para
  // jogar sozinho com bots). Nesse caso sair da partida volta ao lobby da
  // sala com os bots, em vez de fechar a sala e cair no menu.
  function onlyBotsLeftInMatch() {
    return !!(S.room && S.you && !S.spectator && S.room.phase !== 'lobby' &&
      (S.room.players || []).every((p) => p.id === S.you.id || p.isBot));
  }

  function askLeave(fromPop) {
    if (!S.room) return;
    Leave.open = true;
    Leave.fromPop = !!fromPop;
    const code = S.room.code;
    const spect = !!S.spectator;
    const inGame = S.screen === 'game' && !spect;
    const isHost = !!(S.you && S.room.hostId === S.you.id);
    const ico = $('leaveIco');
    const title = $('leaveTitle');
    const msg = $('leaveMsg');
    const ok = $('btnLeaveConfirm');
    if (spect) {
      if (ico) ico.innerHTML = uiIcon('eye');
      if (title) title.textContent = 'Sair da transmissão?';
      if (msg) msg.textContent = `Você está assistindo à sala ${code}. Se sair agora, a transmissão é encerrada.`;
      if (ok) ok.textContent = 'Sair da transmissão';
    } else if (inGame && onlyBotsLeftInMatch()) {
      if (ico) ico.innerHTML = uiIcon('refresh');
      if (title) title.textContent = 'Voltar ao lobby?';
      if (msg) msg.textContent = `A partida da sala ${code} só tem você e bots. Ao sair da partida, você volta ao lobby da sala com os bots — a sala continua aberta.`;
      if (ok) ok.textContent = 'Voltar ao lobby';
    } else if (inGame) {
      if (ico) ico.innerHTML = uiIcon('bomb');
      if (title) title.textContent = 'Sair da partida?';
      if (msg) msg.textContent = `Você está no meio da partida da sala ${code}. Se sair agora, perde seus pontos e sua vaga — não dá para voltar para esta partida.`;
      if (ok) ok.textContent = 'Sair da partida';
    } else {
      if (ico) ico.innerHTML = uiIcon('door');
      if (title) title.textContent = 'Sair da sala?';
      if (msg) {
        msg.textContent =
          `Você está no lobby da sala ${code}. Se sair agora, sua vaga é liberada na hora.` +
          (isHost ? ' Como anfitrião, a sala passa para outro jogador (ou você pode criar outra depois).' : '');
      }
      if (ok) ok.textContent = 'Sair da sala';
    }
    $('leaveModal').classList.remove('hidden');
  }

  function closeLeaveModal() {
    if (!Leave.open) return;
    Leave.open = false;
    $('leaveModal').classList.add('hidden');
    // Cancelou depois de um "voltar": recoloca a proteção de histórico.
    const fromPop = Leave.fromPop;
    Leave.fromPop = false;
    if (fromPop && S.room) {
      Hist.guard = false;
      histRestoreGuard(S.room.code);
    }
  }

  function confirmLeaveModal() {
    if (!Leave.open) return;
    Leave.open = false;
    Leave.fromPop = false;
    $('leaveModal').classList.add('hidden');
    leaveRoom();
  }

  // =========================================================================
  // Teclado virtual do celular x modal de nome
  // No Android/iOS o teclado aberto encolhe só a área visível (visualViewport),
  // então o modal é preso a ela e o campo é trazido para dentro da tela.
  // =========================================================================
  function fitModalToViewport(modal) {
    if (!modal) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const kb = window.innerHeight - vv.height;
    const open = kb > 90;
    modal.classList.toggle('kb-open', open);
    if (!open) {
      modal.style.top = '';
      modal.style.height = '';
      modal.style.bottom = '';
      return;
    }
    modal.style.top = Math.max(0, vv.offsetTop || 0) + 'px';
    modal.style.height = Math.max(200, vv.height) + 'px';
    modal.style.bottom = 'auto';
    const input = modal.querySelector('input');
    if (input && document.activeElement === input) {
      try {
        input.scrollIntoView({ block: 'center', inline: 'nearest' });
      } catch (_) {
        /* ignora */
      }
    }
  }

  let modalVvRaf = 0;
  function onViewportChange() {
    if (modalVvRaf) return;
    const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
    modalVvRaf = raf(() => {
      modalVvRaf = 0;
      const nm = $('nameModal');
      if (nm && !nm.classList.contains('hidden')) fitModalToViewport(nm);
    });
  }

  function resetModalViewport(modal) {
    if (!modal) return;
    modal.classList.remove('kb-open');
    modal.style.top = '';
    modal.style.height = '';
    modal.style.bottom = '';
  }

  async function copyInvite() {
    if (!S.room) return;
    const url = window.location.origin + window.location.pathname + '?sala=' + S.room.code;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch (_) {
      ok = false;
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch (_) {
        ok = false;
      }
      ta.remove();
    }
    if (ok) toast('Link copiado! Mande para os amigos.', 2400);
    else toast('Copie o link: ' + url, 7000);
  }

  // =========================================================================
  // Menu: "Entrar em sala" (código + lista de salas via /api/rooms)
  // =========================================================================
  function openJoinPanel() {
    if (S.inviteCode) return;
    closeNameModal();
    $('menuHome').classList.add('hidden');
    $('joinPanel').classList.remove('hidden');
    setMenuMsg('');
    const data = S.roomsData || {};
    syncRoomsTabs((data.rooms || []).length, (data.live || []).length);
    fetchRooms();
    clearInterval(S.roomsTimer);
    clearInterval(S.roomsTick);
    S.roomsTimer = setInterval(() => {
      if (!$('joinPanel').classList.contains('hidden')) fetchRooms();
    }, ROOMS_REFRESH_MS);
    S.roomsTick = setInterval(updateRoomsAge, 1000);
    syncMenuNav();
  }

  function closeJoinPanel() {
    const panel = $('joinPanel');
    if (panel) panel.classList.add('hidden');
    const home = $('menuHome');
    if (home) home.classList.remove('hidden');
    clearInterval(S.roomsTimer);
    clearInterval(S.roomsTick);
    S.roomsTimer = null;
    S.roomsTick = null;
    syncMenuNav();
  }

  function updateRoomsAge() {
    const el = $('roomListUpdated');
    if (!el) return;
    if (!S.roomsAt) {
      el.textContent = 'A lista atualiza sozinha a cada 30 s';
      el.removeAttribute('title');
      return;
    }
    const elapsed = Date.now() - S.roomsAt;
    const next = Math.max(0, Math.ceil((ROOMS_REFRESH_MS - elapsed) / 1000));
    const time = new Date(S.roomsAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    el.textContent = `Atualizada às ${time} · ${next}s`;
    el.title = `A lista recarrega sozinha em ${next} s`;
  }

  async function fetchRooms(manual) {
    if (S.roomsLoading) return;
    const fetchId = (S.roomsFetchId = (S.roomsFetchId || 0) + 1);
    const startedAt = performance.now();
    S.roomsLoading = true;
    const btn = $('btnRefreshRooms');
    if (btn) {
      btn.classList.remove('just-refreshed');
      btn.classList.add('spinning');
      btn.setAttribute('aria-busy', 'true');
    }
    let ok = false;
    try {
      const res = await fetch('/api/rooms', { cache: 'no-store' });
      if (!res.ok) throw new Error('http ' + res.status);
      const data = await res.json();
      S.roomsData = data;
      S.roomsAt = Date.now();
      ok = true;
    } catch (_) {
      if (!S.roomsData) renderRoomListError();
      if (manual) setMenuMsg('Não foi possível atualizar a lista de salas.');
    } finally {
      S.roomsLoading = false;
      renderRoomList();
      updateRoomsAge();
      if (ok) {
        for (const listEl of [$('roomList'), $('liveList')]) {
          if (!listEl) continue;
          listEl.classList.remove('list-fresh');
          void listEl.offsetWidth;
          listEl.classList.add('list-fresh');
        }
      }
      const finish = () => {
        if (S.roomsFetchId !== fetchId || !btn) return;
        btn.classList.remove('spinning');
        btn.setAttribute('aria-busy', 'false');
        if (ok) {
          btn.classList.remove('just-refreshed');
          void btn.offsetWidth;
          btn.classList.add('just-refreshed');
          setTimeout(() => btn.classList.remove('just-refreshed'), 520);
        }
      };
      // No recarregar manual mantém o giro do ícone por um instante mínimo
      // para o feedback não "piscar" quando a resposta chega rápido.
      const wait = manual ? Math.max(0, 480 - (performance.now() - startedAt)) : 0;
      if (wait > 0) setTimeout(finish, wait);
      else finish();
    }
  }

  const ROOM_SVG_NS = 'http://www.w3.org/2000/svg';

  // DOM segura: dados da API (nome do anfitrião, mapa etc.) entram sempre por
  // textContent; só a estrutura e os ícones do sprite são criados como nós.
  function roomEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function roomIcon(name, className) {
    const svg = document.createElementNS(ROOM_SVG_NS, 'svg');
    svg.setAttribute('class', 'icon' + (className ? ' ' + className : ''));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(ROOM_SVG_NS, 'use');
    use.setAttribute('href', '/assets/ui/icons.svg?v=2#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  function roomBadge(kind, label, iconName, withDot) {
    const badge = roomEl('span', 'state-badge ' + kind);
    if (iconName) badge.appendChild(roomIcon(iconName, 'badge-ico'));
    if (withDot) badge.appendChild(roomEl('span', 'live-dot'));
    badge.appendChild(roomEl('span', 'badge-txt', label));
    return badge;
  }

  function roomMetaItem(iconName, text, title) {
    const item = roomEl('span', 'room-meta-item');
    if (title) item.title = title;
    if (iconName) item.appendChild(roomIcon(iconName));
    item.appendChild(roomEl('span', 'room-meta-txt', text));
    return item;
  }

  function roomActionBtn(kind, iconName, label, dataAttr, code, disabled) {
    const cls = ['btn', kind, 'small'].filter(Boolean).join(' ');
    const btn = roomEl('button', cls);
    btn.type = 'button';
    if (iconName) btn.appendChild(roomIcon(iconName));
    btn.appendChild(roomEl('span', 'btn-txt', label));
    if (dataAttr) btn.setAttribute(dataAttr, code);
    if (disabled) btn.disabled = true;
    return btn;
  }

  function roomEmptyEl(iconName, title, text) {
    const box = roomEl('div', 'room-empty');
    const ico = roomEl('span', 'room-empty-ico');
    ico.setAttribute('aria-hidden', 'true');
    ico.appendChild(roomIcon(iconName));
    box.appendChild(ico);
    box.appendChild(roomEl('b', 'room-empty-title', title));
    box.appendChild(roomEl('span', 'room-empty-text', text));
    return box;
  }

  function roomCardEl(r, live, index) {
    const vis = r.visibility === 'private' ? 'private' : r.visibility === 'code' ? 'code' : 'public';
    const cls = ['room-item', 'room-card'];
    if (r.inGame) cls.push('in-game');
    if (vis === 'private') cls.push('private');
    if (live) cls.push('live-card');
    const card = roomEl('article', cls.join(' '));
    card.style.setProperty('--i', String(Math.min(index || 0, 8)));

    const badges = roomEl('div', 'room-badges');
    badges.appendChild(roomBadge('vis-' + vis, VIS_LABEL[vis], vis === 'public' ? 'globe' : vis === 'private' ? 'lock' : 'link'));
    if (live) badges.appendChild(roomBadge('live', 'AO VIVO', null, true));
    else if (r.inGame) badges.appendChild(roomBadge('live', 'EM JOGO', null, true));
    card.appendChild(badges);

    const actions = roomEl('div', 'room-actions');
    if (live) {
      actions.appendChild(roomActionBtn('primary', 'eye', 'Assistir', 'data-watch', r.code));
    } else {
      const priv = vis === 'private';
      const canEnter = r.allowJoin && !r.full;
      const canWatch = r.allowSpectators && r.inGame;
      if (r.allowJoin) {
        if (r.full) actions.appendChild(roomActionBtn('', 'lock', 'Sala cheia', null, null, true));
        else actions.appendChild(roomActionBtn('primary', priv ? 'lock' : 'door', priv ? 'Pedir para entrar' : 'Entrar', 'data-enter', r.code));
      } else {
        const locked = roomEl('span', 'room-locked');
        locked.appendChild(roomIcon('lock'));
        locked.appendChild(roomEl('span', 'room-locked-txt', 'Entrada bloqueada'));
        actions.appendChild(locked);
      }
      if (canWatch) {
        actions.appendChild(roomActionBtn(canEnter ? 'ghost' : 'primary', 'eye', priv ? 'Pedir para assistir' : 'Assistir', 'data-watch', r.code));
      }
    }
    card.appendChild(actions);

    const main = roomEl('div', 'room-item-main');
    // Sala recém-criada nasce sem mapa (mapId ''): mostra "Sem mapa" até o
    // anfitrião escolher; ausente/legado continua caindo no mapa padrão.
    const roomNoMap = r.mapId === '' || r.mapId === null;
    const map = roomNoMap ? null : mapInfo(cleanMapId(r.mapId));
    const thumbUrl = map ? mapAssetUrl(map, 'thumb') : '';
    const thumb = roomEl('span', 'room-thumb');
    if (thumbUrl) {
      const img = document.createElement('img');
      img.src = thumbUrl;
      img.alt = '';
      img.width = 144;
      img.height = 81;
      img.loading = 'lazy';
      img.decoding = 'async';
      thumb.appendChild(img);
    } else {
      thumb.classList.add('is-empty');
      thumb.appendChild(roomIcon('globe'));
    }
    main.appendChild(thumb);

    const info = roomEl('div', 'room-info');
    const hostName = r.hostName || 'Anônimo';
    const host = roomEl('div', 'room-host');
    host.title = 'Anfitrião: ' + hostName;
    host.appendChild(roomEl('span', 'join-sr', 'Anfitrião: '));
    if (live) {
      const codeChip = roomEl('span', 'room-card-code');
      codeChip.appendChild(document.createTextNode('Sala '));
      codeChip.appendChild(roomEl('b', '', r.code || '----'));
      host.appendChild(codeChip);
    }
    const hostIco = roomEl('span', 'room-host-ico');
    hostIco.setAttribute('aria-hidden', 'true');
    hostIco.appendChild(roomIcon('crown'));
    host.appendChild(hostIco);
    host.appendChild(roomEl('b', 'room-host-name', hostName));
    info.appendChild(host);

    const meta = roomEl('div', 'room-meta');
    const players = roomMetaItem('user', `${r.players}/${r.max}`, 'Jogadores');
    players.classList.add('is-players');
    meta.appendChild(players);
    meta.appendChild(roomMetaItem('globe', map ? map.name : 'Sem mapa', 'Mapa'));
    if (r.timeLimitSec) meta.appendChild(roomMetaItem('clock', formatClock(r.timeLimitSec * 1000), 'Tempo limite da rodada'));
    if (live && r.alive != null) meta.appendChild(roomMetaItem('shield', `${r.alive} vivos`, 'Jogadores vivos'));
    if (live && r.round) meta.appendChild(roomMetaItem('trophy', `Rodada ${r.round}`, 'Rodada atual'));
    if (r.spectators) meta.appendChild(roomMetaItem('eye', String(r.spectators), 'Espectadores assistindo'));
    info.appendChild(meta);
    main.appendChild(info);
    card.appendChild(main);
    return card;
  }

  // Abas-pílula (Família B): "Salas abertas" e "Partidas ao vivo" trocam o
  // painel visível; a contagem fica na própria pílula e a aba ao vivo só
  // aparece quando existe alguma partida pública em andamento.
  function syncRoomsTabs(roomCount, liveCount) {
    const hasLive = liveCount > 0;
    if (S.roomsTab === 'live' && !hasLive) S.roomsTab = 'rooms';
    const active = S.roomsTab === 'live' && hasLive ? 'live' : 'rooms';
    const tabRooms = $('tabRooms');
    const tabLive = $('tabLive');
    if (tabRooms) {
      const on = active === 'rooms';
      tabRooms.classList.toggle('is-active', on);
      tabRooms.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (tabLive) {
      const on = active === 'live';
      const wasFocused = document.activeElement === tabLive;
      tabLive.hidden = !hasLive;
      tabLive.classList.toggle('is-active', on);
      tabLive.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (!hasLive && wasFocused && tabRooms) tabRooms.focus();
    }
    const roomCountEl = $('tabRoomsCount');
    if (roomCountEl) roomCountEl.textContent = String(roomCount || 0);
    const liveCountEl = $('tabLiveCount');
    if (liveCountEl) liveCountEl.textContent = String(liveCount || 0);
    const roomsPanel = $('roomsPanel');
    if (roomsPanel) roomsPanel.hidden = active !== 'rooms';
    const livePanel = $('livePanel');
    if (livePanel) livePanel.hidden = !hasLive || active !== 'live';
  }

  function selectRoomsTab(tab) {
    const next = tab === 'live' ? 'live' : 'rooms';
    const changed = next !== S.roomsTab;
    S.roomsTab = next;
    S.roomsTabPicked = true;
    const data = S.roomsData || {};
    syncRoomsTabs((data.rooms || []).length, (data.live || []).length);
    if (changed) {
      soundUnlock();
      Sound.selTab();
    }
  }

  function renderRoomListError() {
    const list = $('roomList');
    if (list) {
      list.replaceChildren(roomEmptyEl('refresh', 'Não foi possível carregar as salas agora', 'Toque em “Recarregar” para tentar de novo.'));
    }
    S.roomsTab = 'rooms';
    syncRoomsTabs(0, 0);
  }

  function renderRoomList() {
    const data = S.roomsData;
    const list = $('roomList');
    if (!list || !data) return;
    const rooms = data.rooms || [];
    const live = data.live || [];
    const frag = document.createDocumentFragment();
    if (rooms.length) rooms.forEach((r, i) => frag.appendChild(roomCardEl(r, false, i)));
    else frag.appendChild(roomEmptyEl('door', 'Nenhuma sala aberta agora', 'Crie uma sala ou entre com um código de convite.'));
    list.replaceChildren(frag);
    const liveList = $('liveList');
    if (liveList) {
      const liveFrag = document.createDocumentFragment();
      live.forEach((r, i) => liveFrag.appendChild(roomCardEl(r, true, i)));
      liveList.replaceChildren(liveFrag);
    }
    if (S.roomsTab === 'live' && !live.length) S.roomsTab = 'rooms';
    else if (S.roomsTab !== 'live' && !S.roomsTabPicked && !rooms.length && live.length) S.roomsTab = 'live';
    syncRoomsTabs(rooms.length, live.length);
  }

  // =========================================================================
  // Menu principal (v2.0): rail lateral (Início/Salas ativo), notas de versão
  // e dica do dia. Tudo só no menu — lobby, partida e modais não mudam.
  // =========================================================================
  // 20 dicas (5 por personagem), todas com mecânicas reais do jogo.
  // O texto usa **negrito** (convertido em <b> por menuTipHtml).
  const MENU_TIPS = [
    { ch: 'robo', label: 'Robô', text: 'O **Campo de Força** do Robô absorve **1 explosão** e se estilhaça — ou expira em **2,5 s** sem uso. A recarga é de **5 s**.' },
    { ch: 'robo', label: 'Robô', text: 'Na **Arena Voltaica**, um raio na casa do Robô deixa ele **Supercharged**: mais velocidade, recargas e pavios menores — e imune a explosões. O anel, porém, continua matando.' },
    { ch: 'robo', label: 'Robô', text: 'O **+bomba** é uma bomba extra **guardada**: ela não recarrega sozinha e só entra em ação quando a bomba padrão está em campo ou recarregando.' },
    { ch: 'robo', label: 'Robô', text: 'Bots têm precisão própria: **Fácil 0,35 · Médio 0,60 · Difícil 0,80** — quanto maior, mais perto do ótimo eles jogam. Todos andam na mesma velocidade que você.' },
    { ch: 'robo', label: 'Robô', text: 'Seja o **último de pé** em cada rodada. Cada vitória vale **1 ponto** e quem chega a **3 pontos** primeiro vence a partida.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'O **Toque Congelante** do Boneco de Neve congela uma **bomba comum** por **3 s** — ela explode ao fim do prazo. A **NUKE é imune**: não dá para congelar nem empurrar.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'Bomba congelada só sai do lugar quando você **anda contra ela**: 1 casa a cada **0,75 s**. A recarga de **5 s** só começa quando ela explode.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'A bomba padrão explode em **~2 s** em **cruz**. **Tijolos e paredes bloqueiam o fogo** — use-os de abrigo. Dá para sair da sua bomba, não entrar numa com outra.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'Em **Campos Gramados**, a **Rajada de Vento** empurra todos para a **esquerda**. Segure para a direita para resistir; o vento não atravessa paredes, tijolos nem bombas.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'Cuidado com as **Borboletas Ladras de Bombas** em Campos Gramados: elas roubam bombas comuns, pausam o pavio e só soltam a bomba quando a explosão pega alguém sem fuga.' },
    { ch: 'maga', label: 'Maga', text: 'O **Salto Arcano** teleporta a Maga até **3 casas** na direção do olhar, **atravessando paredes, tijolos e bombas**. A recarga é de **8 s**.' },
    { ch: 'maga', label: 'Maga', text: 'O **+alcance** soma **+1 casa** de chamas por **10 s**, até **3 acúmulos** (máximo de 4 casas). Pegar outro **reinicia** o tempo.' },
    { ch: 'maga', label: 'Maga', text: 'A **NUKE** pede **0,45 s** segurando o botão, com **prévia ao vivo** da área. Soltar antes cancela e planta uma **bomba comum** sem gastar carga. Guarde até **3 cargas**.' },
    { ch: 'maga', label: 'Maga', text: 'A partir de **1/3 do tempo**, a arena fecha em **anéis** até sobrar o **5×5** central. O próximo anel fica vermelho e pisca nos últimos **3 s** — quem ficar nele é esmagado.' },
    { ch: 'maga', label: 'Maga', text: 'Se o **tempo zerar** com 2 ou mais vivos, a rodada termina em **empate**: cada sobrevivente ganha **1 ponto**. Com 1 vivo, ele vence a rodada normalmente.' },
    { ch: 'lancador', label: 'Lançador', text: 'O **Lançador** pega uma **bomba comum** sua ou ao lado e arremessa para qualquer casa num **raio de 3 casas** — o arco **sobrevoa** paredes, tijolos e personagens.' },
    { ch: 'lancador', label: 'Lançador', text: 'Na mira do Lançador você fica **parado** e o **pavio continua correndo** (mínimo de 1 s). Cancelar com **E** solta a bomba na sua casa **sem recarga**; confirmar gasta **7 s**.' },
    { ch: 'lancador', label: 'Lançador', text: 'O **+velocidade** dá **+1 nível** de velocidade por **7 s**, até **3 acúmulos**. Pegar outro reinicia o tempo — e o efeito fica mais forte no personagem a cada nível.' },
    { ch: 'lancador', label: 'Lançador', text: 'O **Raio da Arena Voltaica** marca uma casa livre por **2 s**. O alvo mata quase todos — só o Robô no tempo certo sai **Supercharged**; as 4 vizinhas levam **Shock**.' },
    { ch: 'lancador', label: 'Lançador', text: 'Salas **Código** e **Privada** não aparecem na lista pública: só entra quem tem o código, o link do convite ou a aprovação do anfitrião.' },
  ];

  function menuTipHtml(text) {
    return String(text || '').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  }

  // Avatar do chip de perfil: acompanha o personagem escolhido no navegador.
  function syncMenuAvatar() {
    const av = $('nameAvatar');
    if (!av) return;
    const id = typeof CHARS !== 'undefined' && CHARS && CHARS[S.profile.char] ? S.profile.char : 'robo';
    const src = '/chars/' + id + '.svg';
    if (av.getAttribute('src') !== src) av.setAttribute('src', src);
  }

  // Dica do dia: sorteia uma das 20 a cada entrada/recarregamento, sem repetir
  // a anterior (o índice anterior fica salvo em localStorage).
  function pickMenuTip() {
    const img = $('menuTipImg');
    const txt = $('menuTipText');
    const who = $('menuTipChar');
    const of = $('menuTipOf');
    if (!img || !txt) return;
    const total = MENU_TIPS.length;
    const lastRaw = parseInt(storeGet('bombarena_tip_last'), 10);
    const last = lastRaw >= 0 && lastRaw < total ? lastRaw : -1;
    let idx;
    if (total <= 1) idx = 0;
    else if (last < 0) idx = Math.floor(Math.random() * total);
    else idx = (last + 1 + Math.floor(Math.random() * (total - 1))) % total;
    storeSet('bombarena_tip_last', String(idx));
    const tip = MENU_TIPS[idx];
    const num = String(idx + 1).padStart(2, '0');
    const src = '/assets/menu/tip-' + num + '.svg';
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    txt.innerHTML = menuTipHtml(tip.text);
    if (who) who.textContent = tip.label;
    if (of) of.textContent = (idx + 1) + '/' + total;
    const card = $('menuTip');
    if (card) card.dataset.char = tip.ch;
  }

  // Notas de versão: lê o update-log.js e mostra a versão mais recente no
  // bloco inferior do menu (o histórico completo fica no modal Novidades,
  // aberto pelo próprio card).
  function menuVersionScore(v) {
    const m = String(v || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
    if (!m) return 0;
    return (((+m[1] * 1000 + (+m[2] || 0)) * 1000 + (+m[3] || 0)) * 1000 + (+m[4] || 0));
  }

  function menuNewsTag(text) {
    const raw = String(text || '');
    const m = raw.match(/\*\*([^*]+)\*\*/);
    let tag = (m ? m[1] : raw).replace(/\*\*/g, '').trim();
    while (tag && !/[A-Za-zÀ-ÿ0-9]/.test(tag.charAt(0))) tag = tag.slice(1);
    tag = tag.replace(/[\s:;.,–—-]+$/, '').trim();
    return tag;
  }

  // Texto do primeiro item da versão (sem o título em negrito), com o
  // **negrito** do update-log convertido em <b> depois de escapar o HTML.
  function menuNewsLead(text) {
    const raw = String(text || '');
    const m = raw.match(/^\s*\*\*[^*]+\*\*\s*:?\s*([\s\S]+)$/);
    return m ? m[1].trim() : raw.replace(/\*\*/g, '').trim();
  }

  function menuNewsHtml(text) {
    return String(text || '').split(/\*\*([^*]+)\*\*/g).map((part, i) => (i % 2 ? '<b>' + esc(part) + '</b>' : esc(part))).join('');
  }

  // Chamada curta da faixa de notícias para versões conhecidas (o histórico
  // completo continua no modal de notas de versão, aberto ao clicar na faixa).
  const MENU_NEWS_COPY = {
    'V1.9.1': {
      title: 'Lançador em campo!',
      lead: 'Arremesse bombas em círculo de <b>3 casas</b>, veja o <b>Raio</b> cair só em áreas livres e jogue com <b>recargas mais leves</b>.',
    },
    'V2.1.1': {
      title: 'Tiro Desintegrador ajustado',
      lead: 'O <b>Revenante</b> agora atira a <b>5 casas</b> (cada <b>+alcance</b> soma +1 e <b>+velocidade</b> acelera o projétil), e quem é atingido fica <b>neutralizado</b>: perde Supercharged, Campo de Força, habilidade e bomba.',
    },
  };

  function fillMenuNews() {
    const data = window.BOMBARENA_UPDATE_LOG;
    const list = data && Array.isArray(data.versions) ? data.versions : [];
    if (!list.length) return;
    // A versão mais recente é a de maior número (o array não termina
    // necessariamente na última versão).
    let latest = list[0];
    for (const v of list) {
      if (menuVersionScore(v.version) >= menuVersionScore(latest.version)) latest = v;
    }
    const ver = $('menuNewsVer');
    const date = $('menuNewsDate');
    const chips = $('menuNewsList');
    const title = $('menuNewsTitle');
    const lead = $('menuNewsLead');
    if (ver && latest.version) ver.textContent = latest.version;
    if (date && latest.date) date.textContent = latest.date;
    const first = Array.isArray(latest.items) && latest.items.length ? latest.items[0] : null;
    const copy = latest.version ? MENU_NEWS_COPY[latest.version] : null;
    if (copy) {
      if (title && copy.title) title.textContent = copy.title;
      if (lead && copy.lead) lead.innerHTML = copy.lead;
    } else if (first && first.text) {
      const tag = menuNewsTag(first.text);
      const rawBody = menuNewsLead(first.text);
      const body = rawBody ? rawBody.charAt(0).toUpperCase() + rawBody.slice(1) : '';
      if (title && tag) title.textContent = tag;
      if (lead && body) lead.innerHTML = menuNewsHtml(body);
    }
    if (chips && Array.isArray(latest.items) && latest.items.length) {
      const tags = [];
      for (const item of latest.items) {
        const tag = menuNewsTag(item && item.text);
        if (tag && !tags.includes(tag)) tags.push(tag);
        if (tags.length >= 3) break;
      }
      if (tags.length) chips.innerHTML = tags.map((t) => '<span class="news-chip">' + esc(t) + '</span>').join('');
    }
  }

  // Rail lateral: destaca "Início" ou "Salas" conforme o painel visível.
  function syncMenuNav() {
    const join = $('joinPanel');
    const rooms = !!(join && !join.classList.contains('hidden'));
    const home = $('navHome');
    const navRooms = $('navRooms');
    if (home) {
      home.classList.toggle('is-active', !rooms);
      if (rooms) home.removeAttribute('aria-current');
      else home.setAttribute('aria-current', 'page');
    }
    if (navRooms) {
      navRooms.classList.toggle('is-active', rooms);
      if (rooms) navRooms.setAttribute('aria-current', 'page');
      else navRooms.removeAttribute('aria-current');
    }
  }

  function initMenuUi() {
    syncMenuAvatar();
    fillMenuNews();
    pickMenuTip();
    syncMenuNav();
    const data = S.roomsData || {};
    syncRoomsTabs((data.rooms || []).length, (data.live || []).length);
  }

  // =========================================================================
  // Rede — estado Net, envio, modais de sala e entrada em salas
  // Net, sendMsg, resetRoomView, criar/editar/entrar/assistir sala.
  // =========================================================================
  // =========================================================================
  // Rede: conexão, reconexão e mensagens
  // =========================================================================
  const Net = {
    ws: null,
    joined: false,
    pending: null, // payload de create/join/spectate vindo do menu
    awaiting: false, // pedido de entrada/transmissão aguardando o anfitrião de sala privada
    attempts: 0,
    retryTimer: null,
    guard: null,
    wantOpen: false,
  };

  function wsUrl() {
    return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host;
  }

  function sendMsg(obj) {
    if (Net.ws && Net.ws.readyState === 1) {
      try {
        Net.ws.send(JSON.stringify(obj));
      } catch (_) {
        /* ignora */
      }
    }
  }

  function hardCloseSocket() {
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    const ws = Net.ws;
    Net.ws = null;
    Net.joined = false;
    if (ws) {
      try {
        ws.close();
      } catch (_) {
        /* ignora */
      }
    }
  }

  function resetRoomView() {
    S.snap = null;
    S.lastRound = -1;
    deactivateLocal();
    S.remote.clear();
    S.overlaySig = '';
    S.overlayKind = '';
    S.overlayDeadline = 0;
    S.lastCountSec = -1;
    S.lobbySig = '';
    S.hudSig = '';
    S.reqSig = null;
    S.eventSig = '';
    S.particles.length = 0;
    S.rings.length = 0;
    S.floaters.length = 0;
    S.boltFx.length = 0;
    S.blinkGhosts.length = 0;
    S.shake = 0;
    cancelSlotDrag();
    S.touchPointers.clear();
    joyReset();
    bombCancelAll();
    resetAimState();
    S.keys.length = 0;
    clearSwapState();
    hideOverlay();
    Sound.stopAll(0);
    $('deadBanner').classList.add('hidden');
    $('waitBanner').classList.add('hidden');
  }

  function validName(raw) {
    return String(raw || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Jogador';
  }

  // Garante que há um nome salvo antes de qualquer ação de rede.
  function ensureName(force) {
    if (storeGet('bombarena_name') || (S.profile.name && S.profile.name.trim())) return profileName();
    openNameModal(force !== false);
    return '';
  }

  // Mapa inicial da sala: fora do Render a sala nasce SEM mapa (''), e o
  // anfitrião escolhe no modal de seleção antes de jogar. No Render os modais
  // ficam bloqueados ("Em breve"), então entra o último mapa usado/padrão para
  // o jogo continuar funcionando.
  function newRoomMapId() {
    return S.renderHost ? lastUsedMap() : '';
  }

  function startCreate(settings) {
    soundUnlock();
    const cfg = readSettings(settings || { ...DEFAULT_SETTINGS, mapId: newRoomMapId() });
    const name = ensureName(true);
    if (!name) {
      // Sem nome salvo: guarda a configuração e retoma a criação após salvar.
      S.pendingCreate = cfg;
      return;
    }
    S.pendingCreate = null;
    if (cfg.mapId) rememberMap(cfg.mapId);
    fsAutoEnter();
    hardCloseSocket();
    S.session = null;
    S.spectator = false;
    Net.pending = { t: 'create', name, pid: randomPid(), settings: cfg, char: S.profile.char || 'robo' };
    Net.attempts = 0;
    Net.wantOpen = true;
    setMenuMsg('');
    openSocket();
  }

  // -------------------------------------------------------------------------
  // Modal da sala em dois modos:
  //  - create: aberto no menu por "Criar Sala" — pergunta só a visibilidade
  //    (Pública, Código ou Privada). O mapa entra vazio (''): o anfitrião o
  //    escolhe no lobby antes de iniciar. No Render (modais bloqueados) entra
  //    o último mapa usado/padrão.
  //  - edit: aberto no lobby pelo anfitrião em "Configurações da sala" —
  //    visibilidade, tempo limite e permissões. O mapa fica no card do lobby
  //    (#mapPickModal) e a dificuldade não é editável por este modal.
  // -------------------------------------------------------------------------
  function showRoomCfgModal() {
    renderRoomCfgModal();
    $('roomCfgModal').classList.remove('hidden');
    setTimeout(() => {
      const first = document.querySelector('#roomCfgVis .vis-opt.active') || document.querySelector('#roomCfgVis .vis-opt');
      if (first) {
        try { first.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
      }
      const card = $('roomCfgModal').querySelector('.room-cfg-card');
      if (card) card.scrollTop = 0;
    }, 40);
  }

  function openCreateRoomModal() {
    S.pendingCreate = null;
    // Criar sala: pergunta só a visibilidade. O mapa entra vazio (fora do
    // Render) e é escolhido no lobby, em Configurações da sala.
    S.roomCfg = {
      open: true,
      mode: 'create',
      visibility: 'public',
      allowSpectators: true,
      allowJoin: true,
      mapId: newRoomMapId(),
      timeLimitSec: DEFAULT_TIME_LIMIT_SEC,
      difficulty: 'normal',
    };
    showRoomCfgModal();
  }

  function openEditRoomModal() {
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') return;
    const s = readSettings(S.room.settings);
    S.roomCfg = { open: true, mode: 'edit', ...s };
    showRoomCfgModal();
  }

  function closeRoomCfgModal() {
    closeMapPickModal(false);
    S.roomCfg.open = false;
    const modal = $('roomCfgModal');
    if (modal) modal.classList.add('hidden');
    const box = $('roomCfgTimeSlider');
    if (box) box.classList.remove('dragging');
  }

  // Barrinha do tempo limite: 1:30–3:00, de 30 em 30 s (passo = opções - 1).
  // setRoomCfgTime(sec) também dispara o pulso do valor, o pop do marco e o
  // sel_tempo.ogg ao mudar de verdade (arrastar a barra ou clicar num marco).
  function setRoomCfgTime(sec) {
    const cur = cleanTimeLimitSec(sec);
    const prev = S.roomCfg.timeLimitSec;
    const changed = prev !== cur;
    S.roomCfg.timeLimitSec = cur;
    const slider = $('roomCfgTime');
    if (!slider) return;
    const min = Number(slider.min);
    const max = Number(slider.max);
    const pct = max > min ? ((cur - min) / (max - min)) * 100 : 0;
    slider.value = String(cur);
    slider.style.setProperty('--fill', pct.toFixed(2) + '%');
    slider.setAttribute('aria-valuetext', formatClock(cur * 1000));
    const out = $('roomCfgTimeValue');
    if (out) {
      out.textContent = formatClock(cur * 1000);
      if (changed) {
        out.classList.remove('pulse');
        void out.offsetWidth;
        out.classList.add('pulse');
      }
    }
    for (const tick of document.querySelectorAll('#roomCfgTimeTicks [data-cfg-time-tick]')) {
      tick.classList.toggle('active', Number(tick.getAttribute('data-cfg-time-tick')) === cur);
    }
    if (changed && S.roomCfg && S.roomCfg.open) {
      soundUnlock();
      Sound.selTime();
    }
  }

  function renderRoomCfgModal() {
    const cfg = S.roomCfg;
    const createMode = cfg.mode === 'create';
    // O rework visual do modo criar vale só para "Criar Sala" (.is-create); o
    // modo editar (Configurações da sala, no lobby) tem estilo próprio em
    // :not(.is-create). A classe é alternada em todo render.
    const roomCfgCard = $('roomCfgModal') && $('roomCfgModal').querySelector('.room-cfg-card');
    if (roomCfgCard) roomCfgCard.classList.toggle('is-create', createMode);
    // Título, textos e botão mudam conforme o modo (criar sala x editar lobby).
    $('roomCfgEyebrow').textContent = createMode ? 'CRIAR SALA' : 'CONFIGURAÇÕES DA SALA';
    $('roomCfgTitle').textContent = createMode ? 'Que tipo de sala você quer?' : 'Configurações da sala';
    $('roomCfgSub').textContent = createMode
      ? S.renderHost
        ? 'Escolha quem pode entrar na sua sala. O mapa, a dificuldade Normal e o tempo padrão (1:30) já vão aplicados — no lobby dá para mudar tudo.'
        : 'Escolha quem pode entrar na sua sala. A dificuldade Normal e o tempo padrão (1:30) já vão aplicados; o mapa você escolhe no lobby, antes de jogar.'
      : 'Ajuste quem entra e assiste, o tempo da rodada e as permissões. Vale para todos.';
    $('btnRoomCfgConfirm').innerHTML = createMode ? uiIcon('plus') + 'Criar sala' : 'Salvar alterações';
    const gridSec = $('roomCfgGrid');
    const timeSec = $('roomCfgTimeSection');
    const permSec = $('roomCfgPermSection');
    // Tempo e permissões só aparecem no modo editar (lobby); ao criar a sala,
    // só a visibilidade importa.
    if (gridSec) gridSec.classList.toggle('hidden', createMode);
    if (timeSec) timeSec.classList.toggle('hidden', createMode);
    if (permSec) permSec.classList.toggle('hidden', createMode);
    const box = $('roomCfgTimeSlider');
    if (box) box.classList.remove('dragging');

    const opts = document.querySelectorAll('#roomCfgVis [data-cfg-vis]');
    for (const btn of opts) {
      const active = btn.getAttribute('data-cfg-vis') === cfg.visibility;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (createMode) return; // no modo criar só a visibilidade importa

    // Mapa bloqueado nesta versão cai para o padrão mesmo sem ser editável aqui.
    if (cfg.mapId && isMapLocked(cfg.mapId)) cfg.mapId = DEFAULT_MAP_ID;
    $('cfgAllowSpectators').checked = !!cfg.allowSpectators;
    $('cfgAllowJoin').checked = !!cfg.allowJoin;
    const timeSel = $('roomCfgTime');
    if (timeSel) {
      timeSel.min = String(TIME_LIMIT_OPTIONS_SEC[0]);
      timeSel.max = String(TIME_LIMIT_OPTIONS_SEC[TIME_LIMIT_OPTIONS_SEC.length - 1]);
      const step = TIME_LIMIT_OPTIONS_SEC.length > 1 ? Math.min(...TIME_LIMIT_OPTIONS_SEC.slice(1).map((v, i) => Math.abs(v - TIME_LIMIT_OPTIONS_SEC[i]))) : 30;
      timeSel.step = String(step);
      const ticks = $('roomCfgTimeTicks');
      if (ticks && ticks.dataset.opts !== TIME_LIMIT_OPTIONS_SEC.join(',')) {
        // v1.6.1: só recria os marcos quando as opções mudam. Trocar a
        // visibilidade (ou o mapa) redesenha o modal, mas não recria os
        // marcos — assim o marco ativo não repete a animação timeTickPop.
        ticks.innerHTML = TIME_LIMIT_OPTIONS_SEC.map((v) => `<span class="time-tick" data-cfg-time-tick="${v}">${formatClock(v * 1000)}</span>`).join('');
        ticks.dataset.opts = TIME_LIMIT_OPTIONS_SEC.join(',');
      }
    }
    setRoomCfgTime(cfg.timeLimitSec);
  }

  // Modal de seleção de mapas (#mapPickModal), aberto pelo card do mapa no
  // lobby: a escolha fica num rascunho e só vale ao clicar em "Confirmar
  // mapa"; fechar sem confirmar descarta.
  // No Render (S.renderHost) ou para mapas na lista de bloqueados, os cards
  // ficam ofuscados com cadeado e "Em breve" (sem clique).
  let mapPickStandalone = false;
  let mapPickDraft = '';
  // Modo difícil do mapa: segurar o card por MAP_HARD_HOLD_MS apenas arma o
  // gesto; em seguida a animação toca (fogo se espalhando ao ligar; água +
  // brilho ao desligar) e é preciso continuar segurando até ela terminar
  // para o modo difícil ser de fato ativado/desativado. Soltar antes cancela.
  let mapPickHard = false;
  const MAP_HARD_HOLD_MS = 600;
  const MAP_FIRE_ANIM_MS = 800;
  const MAP_HARD_OFF_MS = 900;
  let mapHardHold = null;
  let suppressMapClick = false;

  // Cria a camada de efeitos do card: fogo e água são sprites PNG quadro a
  // quadro (tocados por CSS) e a caveira é desenhada pelo ::before.
  function appendMapPickFx(btn) {
    const fx = document.createElement('span');
    fx.className = 'map-pick-fx';
    fx.setAttribute('aria-hidden', 'true');
    const fire = document.createElement('span');
    fire.className = 'map-pick-fire';
    for (const cls of ['map-pick-fire-spread', 'map-pick-fire-static']) {
      const layer = document.createElement('span');
      layer.className = cls;
      fire.appendChild(layer);
    }
    const water = document.createElement('span');
    water.className = 'map-pick-water';
    const waterFrames = document.createElement('span');
    waterFrames.className = 'map-pick-water-frames';
    water.appendChild(waterFrames);
    const skull = document.createElement('span');
    skull.className = 'map-pick-skull';
    for (const el of [fire, water, skull]) fx.appendChild(el);
    btn.appendChild(fx);
  }

  function stopMapHardHold(cancel) {
    if (!mapHardHold) return;
    cancelAnimationFrame(mapHardHold.raf);
    clearTimeout(mapHardHold.timer);
    const card = mapHardHold.card;
    const wasAnim = mapHardHold.phase === 'anim';
    mapHardHold = null;
    // Soltar durante a animação cancela o som da moldura com fade curto.
    if (cancel && wasAnim) Sound.stopCue('mapFrame', 0.06);
    if (!card) return;
    // Cancelar durante a varredura fecha a máscara na hora (CSS .is-hard-hold)
    // e desfaz uma extinção em andamento (volta a moldura estática de .is-hard).
    card.classList.remove('is-hard-hold', 'is-extinguishing');
  }

  function finishMapHardOff(opt) {
    const grid = $('mapPickGrid');
    if (grid) grid.querySelectorAll('.map-pick-opt.is-extinguishing').forEach((el) => setMapHardOnCard(el, false));
    if (opt) setMapHardOnCard(opt, false);
    mapPickHard = false;
    updateMapPickHint();
  }

  function setMapHardOnCard(opt, on) {
    if (!opt) return;
    opt.classList.remove('is-extinguishing', 'is-hard-hold');
    opt.classList.toggle('is-hard', !!on);
    opt.style.removeProperty('--hard-hold');
  }

  function updateMapPickHint() {
    const hint = $('mapPickHint');
    const confirmBtn = $('btnMapPickConfirm');
    if (confirmBtn) confirmBtn.disabled = !mapPickDraft;
    if (!hint || S.renderHost) return;
    if (mapPickHard && mapPickDraft) {
      // v2: sem texto de dica ao escolher o mapa / ativar o modo difícil.
      hint.textContent = '';
    } else if (mapPickDraft) {
      hint.textContent = '';
    } else {
      hint.textContent = 'Escolha um mapa para a sala — sem mapa escolhido a partida não pode ser iniciada.';
    }
  }

  function refreshMapPickSelection() {
    for (const opt of document.querySelectorAll('#mapPickGrid [data-map-pick]')) {
      applyMapPickCardState(opt, opt.getAttribute('data-map-pick') === mapPickDraft);
    }
    updateMapPickHint();
  }

  function beginMapHardHold(opt) {
    if (!mapPickStandalone || !opt || opt.disabled) return;
    if (opt.classList.contains('is-extinguishing') || opt.classList.contains('is-hard-hold')) return;
    if (mapHardHold) return;
    // 0–600 ms: só arma o gesto (nenhum efeito visual ainda).
    const state = { card: opt, raf: 0, timer: 0, phase: 'arm' };
    mapHardHold = state;
    state.timer = setTimeout(() => startMapHardAnim(state), MAP_HARD_HOLD_MS);
  }

  // Aos 600 ms a animação COMEÇA; o hold precisa continuar até ela acabar.
  // Ativar: .is-hard-hold dispara a varredura do fogo (800 ms) → .is-hard.
  // Desligar: .is-extinguishing dispara água + brilho (900 ms) → remove .is-hard.
  function startMapHardAnim(state) {
    if (mapHardHold !== state) return;
    const opt = state.card;
    const turningOff = opt.classList.contains('is-hard');
    state.phase = 'anim';
    suppressMapClick = true;
    soundUnlock();
    // O fogo/água da moldura toca alinhado à animação CSS (800/900 ms); se o
    // jogador soltar antes, stopMapHardHold cancela o cue com fade curto.
    Sound.mapFrame(turningOff ? 'water' : 'fire');
    if (turningOff) {
      opt.classList.add('is-extinguishing');
      state.timer = setTimeout(() => finishMapHardOffAnimated(state), MAP_HARD_OFF_MS);
    } else {
      opt.classList.add('is-hard-hold');
      state.timer = setTimeout(() => finishMapHardOnAnimated(state), MAP_FIRE_ANIM_MS);
    }
  }

  function finishMapHardOnAnimated(state) {
    if (mapHardHold !== state) return;
    const opt = state.card;
    mapHardHold = null;
    opt.classList.remove('is-hard-hold');
    const mapId = opt.getAttribute('data-map-pick');
    if (mapId && mapId !== mapPickDraft) mapPickDraft = mapId;
    const grid = $('mapPickGrid');
    if (grid) grid.querySelectorAll('.map-pick-opt').forEach((el) => {
      if (el !== opt) setMapHardOnCard(el, false);
    });
    refreshMapPickSelection();
    setMapHardOnCard(opt, true);
    mapPickHard = true;
    updateMapPickHint();
  }

  function finishMapHardOffAnimated(state) {
    if (mapHardHold !== state) return;
    const opt = state.card;
    mapHardHold = null;
    opt.classList.remove('is-extinguishing');
    finishMapHardOff(opt);
  }

  // Marca/desmarca um card de mapa no seletor e mantém o selo de verificado
  // apenas no card selecionado (sem recriar a grade).
  function applyMapPickCardState(opt, on) {
    opt.classList.toggle('active', on);
    opt.setAttribute('aria-pressed', on ? 'true' : 'false');
    let seal = opt.querySelector('.map-pick-verified');
    if (on) {
      if (!seal) {
        seal = document.createElement('span');
        seal.className = 'map-pick-verified';
        seal.setAttribute('aria-hidden', 'true');
        seal.title = 'Mapa selecionado';
        seal.innerHTML = uiIcon('check');
        opt.appendChild(seal);
      }
    } else if (seal) {
      seal.remove();
    }
  }

  function renderMapPickModal() {
    const grid = $('mapPickGrid');
    const modalEl = $('mapPickModal');
    if (!grid || !modalEl) return;
    if (!mapPickStandalone) return;
    const lockedAll = !!S.renderHost;
    if (mapPickDraft && isMapLocked(mapPickDraft)) mapPickDraft = '';
    const card = modalEl.querySelector('.pick-card');
    if (card) {
      card.classList.toggle('is-locked', lockedAll);
      card.classList.toggle('is-standalone', mapPickStandalone);
    }
    const banner = $('mapPickLock');
    if (banner) banner.classList.toggle('hidden', !lockedAll);
    const title = $('mapPickTitle');
    if (title) title.textContent = lockedAll ? 'Novos mapas em breve' : 'Escolha o cenário da arena';
    grid.replaceChildren();
    const maps = MAPS ? MAPS.listMaps() : [mapInfo(DEFAULT_MAP_ID)];
    const cur = mapPickDraft && MAPS && MAPS.isMapId(mapPickDraft) && !isMapLocked(mapPickDraft) ? mapPickDraft : '';
    for (const m of maps) {
      const itemLocked = lockedAll || isMapLocked(m.id);
      const on = !itemLocked && m.id === cur;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-opt map-pick-opt' + (on ? ' active' : '') + (itemLocked ? ' locked' : '');
      btn.style.setProperty('--i', String(grid.childElementCount));
      btn.setAttribute('data-map-pick', m.id);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (itemLocked) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.title = m.name + ': em breve';
      }

      const thumbWrap = document.createElement('span');
      thumbWrap.className = 'map-opt-thumb' + (itemLocked ? ' locked' : '');
      const thumb = mapAssetUrl(m, 'thumb');
      if (thumb) {
        const img = document.createElement('img');
        img.src = thumb;
        img.alt = '';
        img.width = 160;
        img.height = 90;
        img.loading = 'lazy';
        img.draggable = false;
        thumbWrap.appendChild(img);
      } else {
        const noimg = document.createElement('span');
        noimg.className = 'map-opt-noimg';
        noimg.setAttribute('aria-hidden', 'true');
        noimg.innerHTML = uiIcon('globe');
        thumbWrap.appendChild(noimg);
      }
      if (itemLocked) {
        const lock = document.createElement('span');
        lock.className = 'map-opt-thumb-lock';
        lock.setAttribute('aria-hidden', 'true');
        lock.innerHTML = uiIcon('lock');
        thumbWrap.appendChild(lock);
      }
      btn.appendChild(thumbWrap);

      // Em repouso o card mostra só a imagem; no hover/foco um fundo sólido
      // sobe por cima e revela o nome (em negrito) e a descrição do mapa.
      const info = document.createElement('span');
      info.className = 'map-opt-info';
      const b = document.createElement('b');
      b.appendChild(document.createTextNode(m.name));
      if (itemLocked) {
        const tag = document.createElement('span');
        tag.className = 'map-opt-lock-tag';
        tag.innerHTML = uiIcon('lock');
        tag.appendChild(document.createTextNode('Em breve'));
        b.appendChild(document.createTextNode(' '));
        b.appendChild(tag);
      }
      info.appendChild(b);
      const small = document.createElement('small');
      small.textContent = itemLocked
        ? lockedAll
          ? 'Novo cenário a caminho — fique de olho!'
          : 'Este mapa chegará numa próxima atualização.'
        : m.description || m.tagline || '';
      info.appendChild(small);
      btn.appendChild(info);
      appendMapPickFx(btn);
      grid.appendChild(btn);
      if (on) applyMapPickCardState(btn, true);
      if (on && mapPickHard) setMapHardOnCard(btn, true);
    }
    // No Render todos os cards ficam ofuscados; um card "???" extra alimenta o
    // hype de novos cenários que ainda vão chegar.
    if (lockedAll) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-opt map-pick-opt locked is-soon';
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
      btn.title = 'Novo cenário: em breve';
      btn.style.setProperty('--i', String(grid.childElementCount));
      const tw = document.createElement('span');
      tw.className = 'map-opt-thumb locked';
      const mark = document.createElement('span');
      mark.className = 'map-opt-soon-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '?';
      tw.appendChild(mark);
      const lock = document.createElement('span');
      lock.className = 'map-opt-thumb-lock';
      lock.setAttribute('aria-hidden', 'true');
      lock.innerHTML = uiIcon('lock');
      tw.appendChild(lock);
      btn.appendChild(tw);
      const info = document.createElement('span');
      info.className = 'map-opt-info';
      const b = document.createElement('b');
      b.appendChild(document.createTextNode('??? '));
      const tag = document.createElement('span');
      tag.className = 'map-opt-lock-tag';
      tag.innerHTML = uiIcon('lock');
      tag.appendChild(document.createTextNode('Em breve'));
      b.appendChild(tag);
      info.appendChild(b);
      const sm = document.createElement('small');
      sm.textContent = 'Novo cenário a caminho — fique de olho!';
      info.appendChild(sm);
      btn.appendChild(info);
      grid.appendChild(btn);
    }
    const hint = $('mapPickHint');
    if (hint && lockedAll) {
      hint.textContent = 'Estamos preparando novos cenários. Em breve a seleção será liberada por aqui!';
    } else {
      updateMapPickHint();
    }
    const actions = $('mapPickActions');
    if (actions) actions.classList.toggle('hidden', lockedAll);
    const confirmBtn = $('btnMapPickConfirm');
    if (confirmBtn) confirmBtn.disabled = !cur;
  }

  // Abre o seletor de mapas a partir do card do mapa no lobby (anfitrião).
  function openMapPickModal() {
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') return;
    stopMapHardHold(true);
    mapPickStandalone = true;
    const s = readSettings(S.room.settings);
    mapPickDraft = s.mapId && MAPS && MAPS.isMapId(s.mapId) && !isMapLocked(s.mapId) ? s.mapId : '';
    mapPickHard = s.difficulty === 'hard' && !!mapPickDraft;
    renderMapPickModal();
    const modal = $('mapPickModal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeMapPickModal(focusBack) {
    const modal = $('mapPickModal');
    if (!modal || modal.classList.contains('hidden')) return;
    const wasStandalone = mapPickStandalone;
    stopMapHardHold(true);
    modal.classList.add('hidden');
    mapPickStandalone = false;
    mapPickDraft = '';
    mapPickHard = false;
    if (focusBack === false) return;
    if (wasStandalone) {
      setTimeout(() => {
        const btn = document.querySelector('#lobbySettings [data-open-map-pick]');
        const pick = $('mapPickModal');
        if (btn && pick && pick.classList.contains('hidden')) {
          try { btn.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
        }
      }, 0);
    }
  }

  function confirmMapPick() {
    if (!mapPickStandalone || !mapPickDraft) return;
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') {
      closeMapPickModal(false);
      return;
    }
    const s = readSettings(S.room.settings);
    const prevMap = s.mapId && MAPS && MAPS.isMapId(s.mapId) ? cleanRoomMapId(s.mapId) : '';
    const mapId = cleanRoomMapId(mapPickDraft);
    const nextDiff = mapPickHard ? 'hard' : 'normal';
    if (mapId === prevMap && nextDiff === cleanDifficulty(s.difficulty)) {
      soundUnlock();
      closeMapPickModal();
      return;
    }
    soundUnlock();
    Sound.uiConfirm();
    const settings = {
      visibility: s.visibility,
      allowSpectators: !!s.allowSpectators,
      allowJoin: !!s.allowJoin,
      mapId,
      timeLimitSec: cleanTimeLimitSec(s.timeLimitSec),
      difficulty: nextDiff,
    };
    closeMapPickModal(false);
    if (settings.mapId) rememberMap(settings.mapId);
    sendMsg({ t: 'settings', settings });
    toast('Mapa da sala atualizado.', 1800);
    setTimeout(() => {
      const btn = document.querySelector('#lobbySettings [data-open-map-pick]');
      if (btn) {
        try { btn.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
      }
    }, 0);
  }

  function pickMap(rawId) {
    if (!mapPickStandalone) return;
    if (S.renderHost) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Novos mapas chegam em breve. Fique de olho!', 2400);
      return;
    }
    const mapId = cleanMapId(rawId);
    if (isMapLocked(mapId)) {
      soundUnlock();
      Sound.selUnavailable();
      toast(`${mapInfo(mapId).name} chegará em breve.`, 2400);
      return;
    }
    if (!MAPS || !MAPS.isMapId(mapId)) return;
    const nextId = allowedMapId(mapId);
    // Clicar de novo no mapa já marcado não repete som nem a animação dos cards.
    if (nextId === mapPickDraft) return;
    stopMapHardHold(true);
    // Trocar de mapa zera o modo difícil (ele pertence ao mapa selecionado).
    if (mapPickHard) {
      mapPickHard = false;
      const grid = $('mapPickGrid');
      if (grid) grid.querySelectorAll('.map-pick-opt').forEach((el) => setMapHardOnCard(el, false));
    }
    mapPickDraft = nextId;
    soundUnlock();
    Sound.selMap(nextId);
    // Atualiza só o estado dos cards já montados (não recria a grade), para
    // não piscar nem reiniciar a animação de entrada a cada seleção.
    refreshMapPickSelection();
  }

  function confirmRoomCfg() {
    const cfg = S.roomCfg;
    if (!cfg.open) return;
    soundUnlock();
    if (cfg.mode === 'create') {
      const picked = cfg.mapId && MAPS && MAPS.isMapId(cfg.mapId) ? allowedMapId(cfg.mapId) : '';
      const settings = readSettings({
        ...DEFAULT_SETTINGS,
        visibility: cfg.visibility,
        mapId: picked || (S.renderHost ? lastUsedMap() : ''),
        timeLimitSec: DEFAULT_TIME_LIMIT_SEC,
        difficulty: 'normal',
      });
      Sound.uiConfirm();
      closeRoomCfgModal();
      startCreate(settings);
      return;
    }
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') {
      closeRoomCfgModal();
      return;
    }
    Sound.uiConfirm();
    closeRoomCfgModal();
    const mapId = cleanRoomMapId(cfg.mapId);
    const settings = {
      visibility: cfg.visibility,
      allowSpectators: !!cfg.allowSpectators,
      allowJoin: !!cfg.allowJoin,
      mapId,
      timeLimitSec: cleanTimeLimitSec(cfg.timeLimitSec),
      difficulty: cleanDifficulty(cfg.difficulty),
    };
    if (settings.mapId) rememberMap(settings.mapId);
    sendMsg({ t: 'settings', settings });
    toast('Configurações da sala salvas.', 1900);
  }

  function startJoin(code) {
    soundUnlock();
    const name = ensureName(true);
    if (!name) return;
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) {
      setMenuMsg('Digite o código de 4 caracteres da sala.');
      $('inputCode').focus();
      return;
    }
    fsAutoEnter();
    hardCloseSocket();
    S.session = null;
    S.spectator = false;
    const pid = storeGet('bombarena_pid_' + code) || randomPid();
    Net.pending = { t: 'join', room: code, name, pid, char: S.profile.char || 'robo' };
    Net.attempts = 0;
    Net.wantOpen = true;
    setMenuMsg('');
    openSocket();
  }

  function startSpectate(code) {
    soundUnlock();
    const name = ensureName(true);
    if (!name) return;
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) return;
    fsAutoEnter();
    hardCloseSocket();
    S.session = null;
    S.spectator = false;
    Net.pending = { t: 'spectate', room: code, name };
    Net.attempts = 0;
    Net.wantOpen = true;
    setMenuMsg('');
    openSocket();
  }

  function submitJoin() {
    startJoin(S.inviteCode || $('inputCode').value);
  }

  function submitCreate() {
    startCreate();
  }

  function pendingLabel(p) {
    if (!p) return 'Conectando…';
    if (p.t === 'create') return 'Criando sala…';
    if (p.t === 'spectate') return 'Entrando para assistir…';
    return 'Entrando na sala…';
  }
  // =========================================================================
  // Rede — socket, reconexão e erros do servidor
  // openSocket, scheduleReconnect, abandonToMenu, handleServerError.
  // =========================================================================
  function openSocket() {
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    if (Net.ws && Net.ws.readyState <= 1) return;

    Net.attempts += 1;
    const isRetry = Net.attempts > 1;

    if (Net.pending) {
      if (S.screen !== 'menu') showScreen('menu');
      setMenuBusy(true, isRetry
        ? `Acordando o servidor… tentativa ${Net.attempts} (o 1º acesso ao plano grátis pode levar até 1 min)`
        : pendingLabel(Net.pending));
    } else if (S.session) {
      setConnBanner(
        true,
        Net.attempts > 2
          ? 'Reconectando… o servidor gratuito pode estar acordando (até 1 min).'
          : 'Conexão perdida. Reconectando…'
      );
    }

    let ws;
    try {
      ws = new WebSocket(wsUrl());
    } catch (_) {
      scheduleReconnect();
      return;
    }
    Net.ws = ws;
    Net.joined = false;
    Net.awaiting = false;

    Net.guard = setTimeout(() => {
      if (Net.ws === ws && !Net.joined && !Net.awaiting) {
        try {
          ws.close();
        } catch (_) {
          /* ignora */
        }
      }
    }, 9000);

    ws.onopen = () => {
      if (Net.ws !== ws) return;
      if (Net.pending) {
        try {
          ws.send(JSON.stringify(Net.pending));
        } catch (_) {
          /* ignora */
        }
      } else if (S.session) {
        try {
          if (S.session.spectator) {
            ws.send(JSON.stringify({ t: 'spectate', room: S.session.code, name: S.session.name }));
          } else {
            ws.send(JSON.stringify({ t: 'join', room: S.session.code, name: S.session.name, pid: S.session.pid, char: S.profile.char || 'robo' }));
          }
        } catch (_) {
          /* ignora */
        }
      }
    };

    ws.onmessage = (ev) => {
      if (Net.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (msg.t === 'joined') {
        clearTimeout(Net.guard);
        Net.joined = true;
        Net.attempts = 0;
        Net.awaiting = false;
        Net.pending = null;
        setConnBanner(false);
        setMenuBusy(false);
        setMenuMsg('');
        handleJoined(msg);
        return;
      }
      if (msg.t === 'spectating') {
        clearTimeout(Net.guard);
        Net.joined = true;
        Net.attempts = 0;
        Net.awaiting = false;
        Net.pending = null;
        setConnBanner(false);
        setMenuBusy(false);
        setMenuMsg('');
        handleSpectating(msg);
        return;
      }
      if (msg.t === 'requestSent') {
        // Sala privada: o pedido fica aguardando o anfitrião aceitar (sem timeout curto).
        clearTimeout(Net.guard);
        Net.awaiting = true;
        setMenuBusy(true, msg.as === 'spectator'
          ? 'Pedido para assistir enviado. Aguardando o anfitrião autorizar…'
          : 'Pedido de entrada enviado. Aguardando o anfitrião autorizar…');
        return;
      }
      if (msg.t === 'error') {
        handleServerError(msg);
        return;
      }
      onMessage(msg);
    };

    ws.onclose = () => {
      if (Net.ws !== ws) return;
      clearTimeout(Net.guard);
      Net.ws = null;
      Net.joined = false;
      Net.awaiting = false;
      if (Net.pending) {
        // Não conseguiu nem entrar: provavelmente servidor gratuito acordando.
        if (Net.attempts >= 20) {
          Net.pending = null;
          Net.wantOpen = false;
          setMenuBusy(false);
          setMenuMsg('Não foi possível conectar ao servidor. Tente novamente em alguns instantes.');
        } else {
          setMenuBusy(true);
          scheduleReconnect();
        }
      } else if (Net.awaiting) {
        // A conexão caiu antes de o anfitrião responder ao pedido.
        Net.awaiting = false;
        setMenuBusy(false);
        setMenuMsg('A conexão caiu antes de o anfitrião responder. Tente novamente.');
      } else if (S.session) {
        scheduleReconnect();
      }
    };

    ws.onerror = () => {};
  }

  function scheduleReconnect() {
    clearTimeout(Net.retryTimer);
    if (!Net.wantOpen) return;
    const delay = Net.pending ? 1200 : Math.min(3500, 700 + Net.attempts * 400);
    Net.retryTimer = setTimeout(() => {
      if (Net.wantOpen) openSocket();
    }, delay);
  }

  // Volta ao menu inicial encerrando qualquer sessão/pedido em andamento.
  function abandonToMenu(text, info) {
    Net.pending = null;
    Net.awaiting = false;
    Net.wantOpen = false;
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    const ws = Net.ws;
    Net.ws = null;
    Net.joined = false;
    if (ws) {
      try {
        ws.close();
      } catch (_) {
        /* ignora */
      }
    }
    S.session = null;
    S.room = null;
    S.you = null;
    S.spectator = false;
    document.body.classList.remove('spectating');
    histAfterLeave();
    resetRoomView();
    resetLobbyView();
    renderRequestPanel();
    setConnBanner(false);
    setMenuBusy(false);
    setMenuMsg(text || '', !!info);
    if ($('joinPanel') && !$('joinPanel').classList.contains('hidden')) {
      // permanece na lista de salas para tentar outra
      showScreen('menu');
      S.inviteCode = '';
      $('screen-menu').classList.remove('invite-mode');
    } else {
      exitInviteMode({ keepUrl: true });
      clearRoomUrl();
      showScreen('menu');
    }
    fetchRooms();
  }

  function handleServerError(msg) {
    const text = msg.msg || 'Algo deu errado.';
    const joinErrors = ['NO_ROOM', 'FULL', 'JOIN_BLOCKED', 'DENIED', 'WATCH_OFF', 'NOT_LIVE', 'WATCH_FULL', 'REQUEST_TIMEOUT', 'ROOM_CLOSED'];
    const fatal = joinErrors.includes(msg.code) || !!Net.pending || !Net.joined;
    if (!fatal) {
      toast(text);
      return;
    }
    abandonToMenu(text, false);
  }
  // =========================================================================
  // Rede — tratamento das mensagens do servidor
  // room/state/joined/onMessage, negações (habilidade/arremesso/bomba), sair e auto-entrar.
  // =========================================================================
  function readSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      visibility: s.visibility === 'code' || s.visibility === 'private' ? s.visibility : 'public',
      allowSpectators: s.allowSpectators !== false,
      allowJoin: s.allowJoin !== false,
      mapId: cleanRoomMapId(s.mapId),
      timeLimitSec: cleanTimeLimitSec(s.timeLimitSec),
      difficulty: cleanDifficulty(s.difficulty),
    };
  }

  function roomFromMsg(msg) {
    return {
      code: msg.code,
      phase: msg.phase,
      hostId: msg.hostId,
      target: msg.target || TARGET,
      players: msg.players || [],
      settings: readSettings(msg.settings),
      spectators: msg.spectators || 0,
      requests: msg.requests || [],
    };
  }

  function handleJoined(msg) {
    const prevCode = S.room && S.room.code;
    deactivateLocal();
    S.spectator = false;
    document.body.classList.remove('spectating');
    S.you = { id: msg.you.id, host: !!msg.you.host };
    S.room = roomFromMsg(msg);
    applyMapTheme(S.room.settings.mapId);
    Sound.preloadMusic();
    const me = S.room.players.find((p) => p.id === msg.you.id);
    const name = me ? me.name : profileName();
    S.session = { code: msg.code, pid: msg.you.id, name };
    Net.wantOpen = true;
    storeSet('bombarena_pid_' + msg.code, msg.you.id);
    storeSet('bombarena_name', name);
    S.profile.name = name;
    updateNameChip();
    histPushGuard(msg.code);
    if (prevCode !== msg.code) {
      resetRoomView();
      S.hudSig = '';
      S.remote.clear();
    }
    renderRequestPanel();

    if (msg.phase === 'lobby') {
      S.snap = null;
      hideOverlay();
      showScreen('lobby');
      renderLobby();
    } else {
      // entrou com partida em andamento (ou reconectou): o estado chega em seguida
      showScreen('game');
      resetRoomViewKeepSnap();
      if (!S.snap) renderRoomHud();
    }
  }

  // Espectador: assiste à partida sem ocupar vaga, sem controles e sem agir.
  function handleSpectating(msg) {
    deactivateLocal();
    S.spectator = true;
    S.you = null;
    S.room = roomFromMsg(msg);
    S.room.requests = [];
    Sound.preloadMusic();
    S.session = { code: msg.code, pid: null, name: profileName(), spectator: true };
    Net.wantOpen = true;
    S.hudSig = '';
    S.remote.clear();
    resetRoomView();
    resetLobbyView();
    S.room = roomFromMsg(msg);
    S.room.requests = [];
    document.body.classList.add('spectating');
    renderRequestPanel();
    histPushGuard(msg.code);
    showScreen('game');
    updateSpecBanner();
    renderRoomHud();
    scheduleFitArena();
  }

  // Ao reconectar no meio de uma partida mantemos o último snapshot na tela até o novo chegar.
  function resetRoomViewKeepSnap() {
    if (!S.snap) return;
    S.overlaySig = '';
  }

  function updateSpecBanner() {
    const el = $('specBanner');
    if (!el) return;
    if (!S.spectator || !S.room) {
      if (!el.classList.contains('hidden')) el.classList.add('hidden');
      return;
    }
    // v2: o banner fica só com o essencial (ASSISTINDO + código da sala); a
    // contagem de espectadores saiu e o toast de entrada foi removido.
    const text = `ASSISTINDO · Sala ${S.room.code}`;
    // v1.10: chamado a cada snapshot (20 Hz); só escreve quando o texto muda.
    if (el.textContent !== text) el.textContent = text;
    if (el.classList.contains('hidden')) el.classList.remove('hidden');
  }

  function handleRoom(msg) {
    if (!S.room || msg.code !== S.room.code) return;
    S.room = roomFromMsg(msg);
    applyMapTheme(S.room.settings.mapId);
    Sound.preloadMusic();
    // Para não-anfitrião / espectador a lista de pedidos não vem no payload.
    if (!(S.you && S.room.hostId === S.you.id)) S.room.requests = [];
    if (S.you) S.you.host = msg.hostId === S.you.id;
    renderRequestPanel();
    if (S.spectator) {
      updateSpecBanner();
      return;
    }

    if (msg.phase === 'lobby') {
      if (S.screen !== 'lobby') {
        resetRoomView();
        showScreen('lobby');
      }
      S.snap = null;
      renderLobby();
      return;
    }
    if (S.swapReq) closeSwapNotice(null);
    if (S.screen === 'lobby') {
      showScreen('game');
      if (!S.snap) renderRoomHud();
    } else if (S.screen === 'game' && S.snap) {
      renderHud(S.snap);
    }
  }

  // Revenante — projéteis do snapshot: na primeira vez que um id aparece,
  // fixa a âncora (posição inicial e instante local de spawn) recalculando
  // para trás a partir de p.x/p.y e do tempo de voo (snap.now − p.at),
  // evitando jitter entre snapshots; o avanço usa o relógio local do rAF.
  function syncRevProjectiles(snap, now) {
    const list = Array.isArray(snap.projectiles) ? snap.projectiles : [];
    const prev = S.revProjs || [];
    const out = [];
    // Fallback para snapshots antigos sem speed/maxDist: valores base do
    // manifesto. O servidor manda os valores efetivos do disparo (o tiro
    // escala com +velocidade e +alcance do Revenante no momento do tiro).
    const baseV = CHARS.revenante.speed;
    const baseMaxDist = CHARS.revenante.range * TILE;
    for (const pr of list) {
      if (!pr || !Number.isFinite(pr.x) || !Number.isFinite(pr.y)) continue;
      let e = null;
      for (const old of prev) { if (old.id === pr.id) { e = old; break; } }
      if (!e) {
        const dv = DIR_VEC[pr.dir] || DIR_VEC[4];
        const age = Math.max(0, (Number(snap.now) || 0) - (Number(pr.at) || Number(snap.now) || 0));
        const v = Number.isFinite(pr.speed) && pr.speed > 0 ? pr.speed : baseV;
        const maxDist = Number.isFinite(pr.maxDist) && pr.maxDist > 0 ? pr.maxDist : baseMaxDist;
        e = {
          id: pr.id, dir: pr.dir, dx: dv[0], dy: dv[1],
          sx: pr.x - dv[0] * v * age, sy: pr.y - dv[1] * v * age,
          startLocal: now - age, speed: v, maxDist, owner: pr.owner,
        };
      }
      out.push(e);
    }
    S.revProjs = out;
  }

  function handleState(snap) {
    const now = performance.now();
    S.snap = snap;
    S.snapAt = now;
    if (S.room) S.room.phase = snap.phase;
    if (S.screen !== 'game') showScreen('game');

    if (S.lastRound !== snap.round) {
      S.lastRound = snap.round;
      S.particles.length = 0;
      S.rings.length = 0;
      S.floaters.length = 0;
      S.boltFx.length = 0;
      S.blinkGhosts.length = 0;
      S.revProjs = [];
      S.revMuzzles.length = 0;
      S.revImpacts.length = 0;
      S.revDisints.length = 0;
      S.revFire.clear();
      S.shake = 0;
      S.remote.clear();
    }

    syncLocal(snap);
    reconcileLocalBombs(snap, now);
    syncMatchAudio(snap);
    syncRevProjectiles(snap, now);
    processFx(snap, now);
    syncAimState(now);
    // renderHud só refaz o layout (fitArena) quando o HUD muda de verdade;
    // não forçamos leitura de layout a cada snapshot (20 Hz).
    renderHud(snap);
    renderOverlay(snap);
    updateEventBadge(now);
    // v1.10: garante o loop ativo na tela de jogo (ex.: ao voltar do segundo
    // plano ou entrar na partida no meio dela).
    ensureLoop();
  }

  function handleKicked(msg) {
    abandonToMenu(msg.msg || 'Você saiu da sala.', true);
  }

  function onMessage(msg) {
    if (msg.t === 'room') handleRoom(msg);
    else if (msg.t === 'state') handleState(msg);
    else if (msg.t === 'joinRequest') {
      Sound.tick();
      setTimeout(() => Sound.tick(), 130);
      toast(`${msg.name} quer ${msg.as === 'spectator' ? 'assistir à partida' : 'entrar na sala'} — responda no aviso.`, 3400);
      renderRequestPanel();
    } else if (msg.t === 'kicked') handleKicked(msg);
    else if (msg.t === 'bombDenied') handleBombDenied(msg);
    else if (msg.t === 'abilityDenied') handleAbilityDenied(msg);
    else if (msg.t === 'throwDenied') handleThrowDenied(msg);
    else if (msg.t === 'swapRequest') {
      Sound.swapAlert();
      openSwapNotice(msg);
    } else if (msg.t === 'swapSent') {
      S.swapSentId = msg.id;
      toast(`Pedido de troca enviado para ${msg.toName}. Aguardando resposta…`, 2800);
    } else if (msg.t === 'swapDone') {
      S.swapSentId = null;
      if (S.swapReq && S.swapReq.id === msg.id) closeSwapNotice(null);
      // v1.5.1: troca com vaga ocupada (bot na hora ou outro jogador aceitando)
      // usa o som de troca de personagem.
      Sound.charSelect();
      const youId = S.you && S.you.id;
      const partner = youId && msg.fromId === youId ? msg.toName : youId && msg.toId === youId ? msg.fromName : null;
      if (partner) toast(`Você trocou de lugar com ${partner}!`, 2400);
      else if (msg.fromName && msg.toName) toast(`${msg.fromName} e ${msg.toName} trocaram de lugar!`, 2400);
      else toast('Troca de lugar feita!', 2200);
    } else if (msg.t === 'swapDeclined') {
      S.swapSentId = null;
      Sound.synth('deny');
      toast(`${msg.toName} recusou a troca de lugar.`, 2600);
    } else if (msg.t === 'swapCancelled') {
      if (S.swapSentId === msg.id) S.swapSentId = null;
      if (S.swapReq && S.swapReq.id === msg.id) closeSwapNotice(null);
      toast(msg.toName ? `${msg.toName} saiu — pedido de troca cancelado.` : 'Pedido de troca cancelado.', 2600);
    } else if (msg.t === 'slotMoved') {
      Sound.charSelect();
      if (S.you && msg.id === S.you.id) toast(`Você foi para a vaga ${(msg.slot || 0) + 1}.`, 2000);
      else toast(`${msg.name} foi para a vaga ${(msg.slot || 0) + 1}.`, 2000);
    } else if (msg.t === 'error') handleServerError(msg);
  }

  function handleAbilityDenied(msg) {
    Sound.synth('deny');
    // v1.9.2: recusou o toque que segurou o botão de habilidade no celular —
    // desfaz o joystick pendente (sem bomba alcançável, recarregando etc.).
    if (Aim.touch && Aim.touch.grab && !isLocalAiming()) resetTouchAim();
    if (msg && msg.msg) toast(msg.msg, 2200);
  }

  // v1.9: o servidor recusou o arremesso (alvo inválido, bomba sumiu etc.).
  // Mantém a mira se a bomba ainda estiver na mão; libera o botão para tentar
  // de novo e avisa com som/texto.
  function handleThrowDenied(msg) {
    Aim.pending = false;
    Aim.pendingAt = 0;
    Sound.synth('deny');
    if (msg && msg.msg) toast(msg.msg, 2200);
    if (msg && (msg.code === 'NO_BOMB' || msg.code === 'NOT_AIMING' || msg.code === 'NOT_PLAYING' || msg.code === 'DEAD')) {
      Aim.active = false;
      resetTouchAim();
    }
  }

  function handleBombDenied(msg) {
    if (!msg || msg.req == null) return;
    const now = performance.now();
    reconcileLocalBombs(S.snap, now, Number(msg.req));
    if (S.screen === 'game') updateBombUi(now);
  }

  function leaveRoom() {
    if (Leave.open) closeLeaveModal();
    // Só bots na partida: não fecha a conexão nem apaga a vaga. O servidor
    // devolve a sala para o lobby (com os bots) e o handleRoom troca a tela.
    if (onlyBotsLeftInMatch() && Net.ws && Net.ws.readyState === 1) {
      try {
        Net.ws.send(JSON.stringify({ t: 'leave' }));
      } catch (_) {
        /* ignora */
      }
      return;
    }
    if (S.session && !S.session.spectator) storeDel('bombarena_pid_' + S.session.code);
    if (Net.ws && Net.ws.readyState === 1) {
      try {
        Net.ws.send(JSON.stringify({ t: 'leave' }));
      } catch (_) {
        /* ignora */
      }
    }
    const ws = Net.ws;
    Net.wantOpen = false;
    Net.pending = null;
    Net.awaiting = false;
    Net.joined = false;
    Net.ws = null;
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    if (ws) {
      setTimeout(() => {
        try {
          ws.close();
        } catch (_) {
          /* ignora */
        }
      }, 80);
    }
    S.session = null;
    S.room = null;
    S.you = null;
    S.spectator = false;
    document.body.classList.remove('spectating');
    resetRoomView();
    resetLobbyView();
    renderRequestPanel();
    setConnBanner(false);
    setMenuBusy(false);
    closeJoinPanel();
    exitInviteMode({ keepUrl: true });
    setMenuMsg('');
    histAfterLeave();
    showScreen('menu');
  }

  function tryAutoJoin() {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get('sala') || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(raw)) return false;
    const pid = storeGet('bombarena_pid_' + raw);
    const name = storeGet('bombarena_name');
    if (pid && name) {
      S.profile.name = name;
      Net.pending = { t: 'join', room: raw, name, pid, char: S.profile.char || 'robo' };
      Net.attempts = 0;
      Net.wantOpen = true;
      openSocket();
      return true;
    }
    return false;
  }
  // =========================================================================
  // Lobby
  // =========================================================================
  function resetLobbyView() {
    S.lobbySig = '';
    const slots = $('lobbySlots');
    if (slots) slots.innerHTML = '';
    if ($('lobbyCode')) $('lobbyCode').textContent = '----';
    if ($('lobbyCount')) $('lobbyCount').textContent = '0/4';
    if ($('lobbySettings')) $('lobbySettings').innerHTML = '';
    if ($('charPicker')) $('charPicker').replaceChildren();
    S.charSig = '';
    clearSwapState();
    closeCharPickModal();
    closeRoomCfgModal();
    setLobbyMsg('');
  }

  function lobbySettingsHtml(room, isHost) {
    const s = readSettings(room.settings);
    const hasMap = !!(s.mapId && MAPS && MAPS.isMapId(s.mapId));
    const map = hasMap ? mapInfo(s.mapId) : null;
    const title = s.visibility === 'public' ? 'Sala pública' : s.visibility === 'code' ? 'Sala por código' : 'Sala privada';
    const visIcon = s.visibility === 'public' ? 'globe' : s.visibility === 'code' ? 'link' : 'lock';
    const sub = isHost
      ? hasMap
        ? 'Visibilidade, entrada de jogadores, espectadores, mapa, dificuldade e tempo limite — tudo num lugar só.'
        : 'A sala ainda está sem mapa. Escolha um mapa para liberar o início da partida; as demais configurações ficam no mesmo lugar.'
      : 'Estas são as configurações escolhidas pelo anfitrião.';
    const thumb = hasMap ? mapAssetUrl(map, 'thumb') : '';
    const timeBox = `<div class="lobby-time-box" title="Tempo limite da rodada">
            <span class="eyebrow"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/ui/icons.svg?v=2#i-clock"></use></svg>TEMPO LIMITE</span>
            <b>${formatClock(s.timeLimitSec * 1000)}</b>
          </div>`;
    const mapInfoHtml = `${thumb ? `<img class="lobby-map-thumb" src="${esc(thumb)}" alt="" width="144" height="81" loading="lazy">` : `<span class="lobby-map-empty-ico" aria-hidden="true">${uiIcon('globe')}</span>`}
          <div class="lobby-map-txt">
            <span class="eyebrow">MAPA</span>
            <b>${esc(map && map.name || '')}</b>
            <small>${esc(map && (map.tagline || map.description) || '')}</small>
          </div>`;
    // Anfitrião: miniatura + nome do mapa viram um botão que abre direto o
    // seletor de mapas (por cima das configurações da sala).
    const mapMain = hasMap
      ? (isHost
          ? `<button class="lobby-map-main" type="button" data-open-settings data-open-map-pick title="Trocar mapa" aria-label="Trocar mapa (atual: ${esc(map.name)})">${mapInfoHtml}</button>`
          : `<div class="lobby-map-main">${mapInfoHtml}</div>`)
      : '';
    const mapRow = hasMap
      ? `<div class="lobby-map-row">
          ${mapMain}
          ${timeBox}
        </div>`
      : `<div class="lobby-map-row is-empty">
          <span class="lobby-map-empty-ico" aria-hidden="true">${uiIcon('globe')}</span>
          <div class="lobby-map-txt">
            <span class="eyebrow">MAPA</span>
            <b>Nenhum mapa escolhido</b>
            <small>${isHost ? 'Escolha um mapa para liberar o início da partida.' : 'O anfitrião ainda precisa escolher o mapa da partida.'}</small>
          </div>
          ${isHost ? `<button class="btn primary lobby-map-cta" type="button" data-open-settings data-open-map-pick>${uiIcon('globe')}Escolher mapa</button>` : ''}
          ${timeBox}
        </div>`;
    return `<div class="settings-summary${hasMap ? '' : ' no-map'}">
        <div class="settings-summary-head">
          <div class="settings-head">
            <span class="eyebrow">CONFIGURAÇÕES DA SALA</span>
            <h3>${uiIcon(visIcon)} ${title}</h3>
            <p class="muted">${sub}</p>
          </div>
          ${isHost ? `<button class="btn ${hasMap ? 'primary' : 'ghost'} settings-open-btn${hasMap ? '' : ' is-attention'}" type="button" data-open-settings>${uiIcon('settings')}Configurações da sala</button>` : ''}
        </div>
        ${mapRow}
        <div class="badge-row">
          <span class="state-badge vis-${s.visibility}">${uiIcon(visIcon, 'badge-ico')}${VIS_LABEL[s.visibility]}</span>
          <span class="state-badge ${s.difficulty === 'hard' ? 'diff-hard' : 'diff-normal'}">${uiIcon(s.difficulty === 'hard' ? 'bomb' : 'shield', 'badge-ico')}${s.difficulty === 'hard' ? 'Modo difícil' : 'Modo normal'}</span>
          <span class="state-badge ${s.allowSpectators ? 'on' : 'off'}">${uiIcon(s.allowSpectators ? 'eye' : 'lock', 'badge-ico')}${s.allowSpectators ? 'Espectadores permitidos' : 'Sem espectadores'}</span>
          <span class="state-badge ${s.allowJoin ? 'on' : 'off'}">${uiIcon(s.allowJoin ? 'door' : 'lock', 'badge-ico')}${s.allowJoin ? 'Entrada aberta' : 'Entrada bloqueada'}</span>
        </div>
        ${isHost ? '' : '<p class="muted settings-note">Só o anfitrião pode mudar estas configurações.</p>'}
      </div>`;
  }

  // Card compacto do personagem no lobby (#charPicker): mostra o personagem
  // atual e abre o modal de seleção (#charPickModal). DOM segura.
  function renderCharTrigger(room, you) {
    const box = $('charPicker');
    if (!box) return;
    const me = (room.players || []).find((p) => p.id === you.id);
    const c = charInfo(me ? me.char : S.profile.char);
    const locked = !!S.renderHost;
    box.classList.toggle('is-locked', locked);
    box.classList.remove('char-robo', 'char-neve', 'char-maga', 'char-lancador', 'char-revenante');
    box.classList.add('char-' + c.id);
    box.style.setProperty('--char-bg', 'url("/' + charBgUrl(c.id, 'lobby') + '")');
    box.replaceChildren();

    const main = document.createElement('div');
    main.className = 'char-current-main';
    const art = document.createElement('span');
    art.className = 'char-current-art';
    const img = document.createElement('img');
    img.src = c.art;
    img.alt = '';
    img.width = 84;
    img.height = 84;
    img.draggable = false;
    art.appendChild(img);
    main.appendChild(art);

    const copy = document.createElement('div');
    copy.className = 'char-current-copy';
    const eyebrow = document.createElement('span');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = 'SEU PERSONAGEM';
    copy.appendChild(eyebrow);
    const name = document.createElement('b');
    name.className = 'char-current-name';
    name.textContent = c.name;
    copy.appendChild(name);
    const ability = document.createElement('span');
    ability.className = 'char-current-ability';
    const ab = document.createElement('b');
    ab.textContent = c.abilityName;
    ability.appendChild(ab);
    copy.appendChild(ability);
    const short = document.createElement('small');
    short.textContent = c.abilityShort;
    copy.appendChild(short);
    main.appendChild(copy);
    box.appendChild(main);

    const act = document.createElement('div');
    act.className = 'char-current-act';
    if (locked) {
      const tag = document.createElement('span');
      tag.className = 'soon-tag';
      tag.innerHTML = uiIcon('lock');
      tag.appendChild(document.createTextNode('Em breve'));
      act.appendChild(tag);
    }
    // O cartão inteiro é o botão (#charPicker); a ação aqui é só visual.
    const cta = document.createElement('span');
    cta.className = 'btn ' + (locked ? 'ghost' : 'primary') + ' char-current-btn';
    cta.setAttribute('aria-hidden', 'true');
    cta.innerHTML = uiIcon(locked ? 'lock' : 'gamepad');
    cta.appendChild(document.createTextNode(locked ? 'Ver personagens' : 'Trocar personagem'));
    act.appendChild(cta);
    box.appendChild(act);

    box.setAttribute('data-open-char-pick', '1');
    box.setAttribute('aria-haspopup', 'dialog');
    box.setAttribute('aria-controls', 'charPickModal');
    box.setAttribute('aria-label', (locked ? 'Ver personagens' : 'Trocar personagem') + ' — atual: ' + c.name);
  }

  function renderLobby() {
    const room = S.room;
    const you = S.you;
    if (!room || !you) return;
    const players = [...room.players].sort((a, b) => a.slot - b.slot);
    const s = readSettings(room.settings);
    const sig = JSON.stringify([
      room.code,
      room.phase,
      room.hostId,
      you.id,
      players.map((p) => [p.id, p.name, p.slot, p.isBot, p.botLevel || '', p.connected, p.char]),
      s,
      room.spectators || 0,
    ]);
    if (sig === S.lobbySig) return;
    S.lobbySig = sig;

    $('lobbyCode').textContent = room.code;
    if ($('lobbyCount')) $('lobbyCount').textContent = players.length + '/4';
    const isHost = room.hostId === you.id;
    let hint =
      s.visibility === 'public'
        ? 'Sala pública: aparece na lista “Entrar em sala” para qualquer pessoa entrar.'
        : s.visibility === 'code'
          ? 'Sala por código: não aparece na lista — só entra quem receber o link ou o código.'
          : isHost
            ? 'Sala privada: quem quiser entrar ou assistir cai aqui como pedido para você aceitar ou recusar.'
            : 'Sala privada: quem quiser entrar ou assistir precisa da autorização do anfitrião.';
    if (!s.allowJoin) hint += ' Entrada de novos jogadores bloqueada.';
    else if (s.visibility !== 'private') hint += ' Quem chegar com a partida em andamento entra na próxima rodada.';
    if ($('lobbyHint')) $('lobbyHint').textContent = hint;
    const copyBtn = $('btnCopyLink');
    if (copyBtn) {
      copyBtn.innerHTML = uiIcon('link');
      copyBtn.appendChild(document.createTextNode(s.visibility === 'code' ? 'Copiar link do convite' : 'Copiar link da sala'));
    }

    const bySlot = new Map(players.map((p) => [p.slot, p]));
    let html = '';
    for (const slot of LOBBY_SLOT_ORDER) {
      const p = bySlot.get(slot);
      if (!p) {
        // No lobby, o anfitrião clica na vaga livre para escolher e colocar um bot.
        const clickable = isHost && room.phase === 'lobby';
        const inner =
          `<span class="plus" aria-hidden="true">+</span>` +
          `<span class="slot-empty-txt">Vaga livre${clickable ? '<small>toque para colocar um bot</small>' : ''}</span>`;
        html += clickable
          ? `<button class="slot empty slot-add-bot" type="button" data-slot="${slot}" data-bot-slot="${slot}" data-empty-slot="${slot}" aria-label="Vaga ${slot + 1} livre — adicionar bot ou soltar um card aqui">${inner}</button>`
          : `<div class="slot empty" data-slot="${slot}">${inner}</div>`;
        continue;
      }
      const isSelf = p.id === you.id;
      // v1.4.2: sem botão/clique de troca — arrastar o card faz a troca.
      // O anfitrião arrasta qualquer card; os demais arrastam o próprio.
      const canDrag = room.phase === 'lobby' && (isHost || isSelf);
      const dragAttr = canDrag
        ? ` data-drag-id="${esc(p.id)}" data-drag-slot="${p.slot}" title="${isHost ? 'Arraste para uma vaga livre ou sobre outro card para trocar de lugar' : 'Arraste sobre outro card para trocar de lugar'}"`
        : '';
      // v1.4.2.6: os cards não mostram mais os textos "Anfitrião", "Você" nem o
      // nome do personagem. v1.5.1: a coroa do anfitrião fica inline, colada
      // ao lado do nome (ícone, não etiqueta/botão), e o ícone de personagem
      // que ficava ao lado dela sai do card (o avatar já mostra o personagem).
      const tags = [];
      if (p.isBot) {
        const bl = botLevelInfo(p.botLevel);
        tags.push(`<span class="tag bot lv-${esc(p.botLevel || 'medium')}">${esc(bl.label)}</span>`);
      }
      const ci = charInfo(p.char);
      if (!p.connected) tags.push('<span class="tag off">Desconectado</span>');
      const crownIco =
        p.id === room.hostId
          ? `<span class="slot-crown" title="Anfitrião" aria-label="Anfitrião">${CROWN_SVG}</span>`
          : '';
      // v1.5.2: bots usam o ícone compacto do seu personagem e dificuldade nos
      // cards/HUD; humanos usam a arte do personagem.
      const art = p.isBot ? botIconUrl(p.botLevel, ci.id) : charArtUrl(p.char);
      const avatarImg = `<img src="${esc(art)}" alt="" width="46" height="46" draggable="false">`;
      // v1.4.2.6: clicar no ícone do bot abre o seletor para trocar a dificuldade.
      const avatar = p.isBot
        ? `<button class="avatar has-art slot-bot-icon" type="button" data-bot-edit="${esc(p.id)}" title="Trocar dificuldade do bot" aria-label="Trocar dificuldade de ${esc(p.name)}">${avatarImg}</button>`
        : `<div class="avatar has-art" aria-hidden="true">${avatarImg}</div>`;
      // v1.5.3: o anfitrião também pode remover jogadores humanos no lobby
      // (exceto ele mesmo); o botão ✕ fica igual ao dos bots.
      const removeBtn =
        isHost && !isSelf
          ? `<button class="slot-remove" type="button" data-remove="${esc(p.id)}" data-remove-bot="${p.isBot ? '1' : '0'}" title="${p.isBot ? 'Remover bot' : 'Remover jogador'}" aria-label="Remover ${esc(p.name)}">✕</button>`
          : '';
      // v1.4.2: o ícone de arrastar é sempre o ÚLTIMO à direita do card
      // (depois do botão de remover bot, quando existe).
      const dragIco = canDrag ? '<span class="slot-drag-ico" aria-hidden="true" title="Arraste para mover ou trocar de lugar">⠿</span>' : '';
      html += `<div class="slot filled char-${ci.id} ${p.isBot ? 'bot' : ''} ${p.connected ? '' : 'offline'} ${canDrag ? 'draggable' : ''}" data-slot="${p.slot}" style="--c:${esc(p.color)};--char-bg:url('/${charBgUrl(ci.id, 'jogador')}')"${dragAttr}>
        ${avatar}
        <div class="slot-info"><div class="slot-name"><span class="slot-name-txt">${esc(p.name)}</span>${crownIco}</div>${tags.length ? `<div class="slot-tags">${tags.join('')}</div>` : ''}</div>
        ${removeBtn}${dragIco}
      </div>`;
    }
    $('lobbySlots').innerHTML = html;
    if ($('lobbySettings')) $('lobbySettings').innerHTML = lobbySettingsHtml(room, isHost);
    renderCharTrigger(room, you);

    const n = players.length;
    const hasMap = !!(s.mapId && MAPS && MAPS.isMapId(s.mapId));
    const startBtn = $('btnStart');
    if (isHost) {
      startBtn.classList.remove('hidden');
      startBtn.disabled = !hasMap || n < 2;
      if (!hasMap) {
        startBtn.innerHTML = uiIcon('globe');
        startBtn.appendChild(document.createTextNode('Escolha um mapa para iniciar'));
      } else if (n < 2) {
        startBtn.innerHTML = uiIcon('clock');
        startBtn.appendChild(document.createTextNode('Aguardando mais um jogador…'));
      } else {
        startBtn.innerHTML = uiIcon('play');
        startBtn.appendChild(document.createTextNode('Iniciar partida'));
      }
      if (!hasMap) {
        setLobbyMsg('Escolha um mapa nas configurações da sala para liberar o início da partida.', true);
      } else if (n < 2) {
        setLobbyMsg(
          s.allowJoin
            ? 'Compartilhe o link ou toque numa vaga livre para colocar um bot e jogar sozinho.'
            : 'Entrada bloqueada: reabra a entrada nas configurações, compartilhe o link ou toque numa vaga livre para colocar um bot.',
          true
        );
      } else if (n >= 4) setLobbyMsg('Sala cheia! Tudo pronto para começar.', true);
      else setLobbyMsg('');
    } else {
      startBtn.classList.add('hidden');
      const host = players.find((p) => p.id === room.hostId);
      if (!hasMap) {
        setLobbyMsg(
          host
            ? `Aguardando ${host.name} (anfitrião) escolher o mapa e iniciar a partida…`
            : 'Aguardando o anfitrião escolher o mapa e iniciar a partida…',
          true
        );
      } else {
        setLobbyMsg(
          host ? `Aguardando ${host.name} (anfitrião) iniciar a partida…` : 'Aguardando o anfitrião iniciar a partida…',
          true
        );
      }
    }
    renderRequestPanel();
  }

  // =========================================================================
  // Aviso de pedidos de entrada/transmissão para o anfitrião (sala privada)
  // =========================================================================
  function renderRequestPanel() {
    const panel = $('reqPanel');
    if (!panel) return;
    const room = S.room;
    const isHost = !!(room && S.you && !S.spectator && room.hostId === S.you.id);
    const reqs = isHost && Array.isArray(room.requests) ? room.requests : [];
    const sig = isHost ? room.code + '|' + reqs.map((r) => [r.id, r.name, r.as].join(':')).join(',') : '';
    if (sig === S.reqSig) return;
    S.reqSig = sig;
    if (!reqs.length) {
      panel.classList.add('hidden');
      panel.innerHTML = '';
      return;
    }
    panel.innerHTML =
      `<div class="req-head">Pedidos para <b>${esc(room.code)}</b></div>` +
      reqs
        .map(
          (r) => `<div class="req-item" data-req="${esc(r.id)}">
        <span class="req-ico" aria-hidden="true">${r.as === 'spectator' ? uiIcon('eye') : uiIcon('user')}</span>
        <div class="req-info">
          <b>${esc(r.name)}</b>
          <small>${r.as === 'spectator' ? 'quer assistir à partida' : 'quer entrar na sala'}</small>
        </div>
        <div class="req-btns">
          <button class="btn primary small" type="button" data-req-accept="${esc(r.id)}">Aceitar</button>
          <button class="btn ghost small" type="button" data-req-deny="${esc(r.id)}">Recusar</button>
        </div>
      </div>`
        )
        .join('');
    panel.classList.remove('hidden');
  }

  // =========================================================================
  // HUD da partida
  // =========================================================================
  // v1.5: card do jogador no HUD — ícone do personagem, nome com a coroa do
  // anfitrião ao lado, placar (N/target) e o estado excepcional (eliminado ou
  // aguardando). Sem indicadores de power-up e sem configurações da sala.
  function chipHtml(p, opts) {
    const you = S.you;
    const me = you && p.id === you.id;
    const hostId = opts.hostId;
    const cls = ['chip'];
    if (me) cls.push('me');
    if (opts.out) cls.push('out');
    if (!p.conn && p.conn !== undefined) cls.push('off');
    if (p.bot) cls.push('bot');
    if (p.bot && p.botLevel) cls.push('bot-' + p.botLevel);
    const target = opts.target || TARGET;
    const ci = charInfo(p.char);
    // v2 (HUD sem redundância): "Vivo" é o estado padrão e não aparece mais —
    // o card só mostra a exceção (Eliminado/Aguardando). O placar fica só no
    // texto "N/target" (os pontinhos repetiam a mesma informação).
    let status = '';
    let bolt = '';
    if (opts.playing) {
      if (!p.inRound) {
        status = '<span class="chip-status wait"><i class="chip-dot" aria-hidden="true"></i>Aguardando</span>';
      } else if (!p.alive) {
        status = '<span class="chip-status dead"><i class="chip-dot" aria-hidden="true"></i>Eliminado</span>';
      }
      // v1.9/v2: Robô mostra o CD do raio só durante a recarga (Raio Ns); o
      // "pronto" permanente em todo card era ruído.
      if (p.inRound && p.alive && ci.id === 'robo') {
        const boltCd = Math.max(0, Number(p.boltCdLeft) || 0);
        if (boltCd > 0) {
          const sec = Math.ceil(boltCd / 1000);
          bolt = `<span class="chip-bolt cooling" title="CD do raio: ${sec} s (na casa alvo você morre)">Raio ${sec}s</span>`;
        }
      }
    }
    const letter = p.bot
      ? `<img src="${esc(botIconUrl(p.botLevel, ci.id))}" alt="" width="40" height="40">`
      : `<img src="${esc(charArtUrl(p.char))}" alt="" width="40" height="40">`;
    const who = p.bot ? ` (bot ${botLevelInfo(p.botLevel).label} · ${ci.name})` : ` (${ci.name})`;
    const title = `${p.name}${who} — ${p.score} de ${target} vitórias`;
    return `<div class="${cls.join(' ')}" style="--c:${esc(p.color)}" title="${esc(title)}">
      <span class="chip-avatar has-art" aria-hidden="true">${letter}</span>
      <span class="chip-main">
        <span class="chip-line">
          <span class="chip-name">${esc(p.name)}</span>
          ${p.id === hostId ? `<span class="chip-crown" title="Anfitrião" aria-label="Anfitrião">${CROWN_SVG}</span>` : ''}
          ${p.conn === false ? '<span class="chip-off" title="Desconectado">off</span>' : ''}
        </span>
        <span class="chip-sub">
          <span class="chip-score" title="${p.score} de ${target} vitórias">${p.score}/${target}</span>
          ${status}
          ${bolt}
        </span>
      </span>
    </div>`;
  }

  let hudLayoutSig = '';
  function renderRoomHud() {
    hudLayoutSig = '';
    if (!S.room) return;
    const players = [...S.room.players].sort((a, b) => a.slot - b.slot);
    $('scoreStrip').innerHTML = players
      .map((p) => chipHtml({ ...p, bot: p.isBot, botLevel: p.botLevel, conn: p.connected }, { hostId: S.room.hostId, target: S.room.target }))
      .join('');
    $('roundLabel').textContent = 'Preparando…';
    updateSpecBanner();
    S.hudSig = '';
  }

  function renderHud(snap) {
    const hostId = S.room && S.room.hostId;
    const sig =
      snap.players
        .map((p) => [
          p.id, p.name, p.score, p.alive, p.inRound, p.conn, p.bot, p.botLevel, p.color, p.char,
          p.boltCdLeft > 0 ? Math.ceil(p.boltCdLeft / 1000) : 0,
        ].join(':'))
        .join('|') +
      '|' +
      [snap.phase, snap.round, snap.target || TARGET, hostId, S.you && S.you.id, S.spectator ? 1 : 0].join(':');
    if (sig !== S.hudSig) {
      S.hudSig = sig;
      const target = snap.target || TARGET;
      const playing = snap.phase === 'playing';
      $('scoreStrip').innerHTML = snap.players
        .map((p) => chipHtml(p, { hostId, target, playing, out: playing && p.inRound && !p.alive }))
        .join('');
      $('roundLabel').textContent =
        snap.phase === 'matchEnd' ? 'Fim de jogo' : snap.phase === 'roundEnd' ? 'Fim da rodada' : `Rodada ${snap.round}`;
      // O HUD pode mudar de altura (nº de jogadores, quebra de linha, selos):
      // recalcula a arena para caber na tela sem rolar. O relógio do CD do
      // raio (que muda o texto a cada segundo) não entra na assinatura de
      // layout: só o agendamento no próximo rAF evita layout síncrono aqui.
      const layoutSig = [
        snap.phase, snap.round, S.spectator ? 1 : 0,
        snap.players.map((p) => [p.id, p.name, p.score, p.alive, p.inRound, p.conn, p.bot, p.botLevel, p.char].join(':')).join('|'),
      ].join('#');
      if (layoutSig !== hudLayoutSig) {
        hudLayoutSig = layoutSig;
        if (S.screen === 'game') scheduleFitArena();
      }
    }
    const me = S.you && snap.players.find((p) => p.id === S.you.id);
    const dead = snap.phase === 'playing' && me && me.inRound && !me.alive;
    const waiting = snap.phase === 'playing' && me && !me.inRound;
    $('deadBanner').classList.toggle('hidden', !dead);
    $('waitBanner').classList.toggle('hidden', !waiting);
    updateSpecBanner();
  }

  // =========================================================================
  // Overlay de fim de rodada / partida
  // =========================================================================
  function hideOverlay() {
    const ov = $('overlay');
    if (ov.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    ov.classList.add('hidden');
    // v2: com o overlay fechado o placar/rodada da HUD voltam a aparecer.
    document.body.classList.remove('ov-open', 'ov-end');
    S.overlayKind = '';
  }

  function renderOverlay(snap) {
    const ov = $('overlay');
    if (snap.phase === 'playing') {
      if (!ov.classList.contains('hidden')) hideOverlay();
      S.overlaySig = '';
      return;
    }
    const you = S.you;
    const target = snap.target || TARGET;
    const host = !!(you && S.room && S.room.hostId === you.id);
    const winner = snap.winnerId ? snap.players.find((p) => p.id === snap.winnerId) : null;
    const champion = snap.championId ? snap.players.find((p) => p.id === snap.championId) : null;
    const me = you && snap.players.find((p) => p.id === you.id);
    const scoresSig = snap.players.map((p) => p.id + ':' + p.score + ':' + p.conn).join(',');
    const sig = [snap.phase, snap.round, snap.winnerId, snap.championId, snap.lastRoundReason || '', host, target, S.room && S.room.hostId, scoresSig, S.spectator ? 1 : 0].join('|');
    if (sig === S.overlaySig && !ov.classList.contains('hidden')) return;
    S.overlaySig = sig;
    S.overlayKind = snap.phase;

    let iconName = 'trophy';
    let title = '';
    let sub = '';
    if (snap.phase === 'roundEnd') {
      if (!winner && snap.lastRoundReason === 'timeout') {
        iconName = 'clock';
        title = 'Tempo esgotado!';
        sub = 'Empate no tempo — cada sobrevivente ganhou +1 ponto.';
      } else if (!winner) {
        iconName = 'sparkle';
        title = 'Empate!';
        sub = 'Ninguém sobreviveu a essa rodada.';
      } else if (you && winner.id === you.id) {
        iconName = 'trophy';
        title = 'Você venceu a rodada!';
      } else {
        iconName = 'trophy';
        title = `${winner.name} venceu a rodada`;
      }
      S.overlayDeadline = performance.now() + (snap.nextIn != null ? snap.nextIn : 0);
      S.lastCountSec = -1;
    } else {
      if (champion && you && champion.id === you.id) {
        iconName = 'crown';
        title = 'Você é o campeão!';
      } else {
        iconName = 'trophy';
        title = `${champion ? champion.name : 'Alguém'} é o${champion && champion.name.endsWith('a') ? ' campeã' : ' campeão'}!`;
      }
      if (host) sub = 'Escolha “Jogar de novo” para a revanche ou volte ao lobby.';
      else if (S.spectator) sub = 'Você está assistindo. O anfitrião decide se haverá revanche.';
      else if (me && me.inRound === false) sub = 'Você entra na próxima partida. Aguardando o anfitrião…';
      else sub = 'Aguardando o anfitrião iniciar a revanche…';
      S.overlayDeadline = 0;
    }

    $('ovEmoji').innerHTML = uiIcon(iconName);
    $('ovTitle').textContent = title;
    $('ovSub').textContent = sub;

    const sorted = [...snap.players].sort((a, b) => b.score - a.score || a.slot - b.slot);
    $('ovScores').innerHTML = sorted
      .map((p) => {
        const isWin =
          (snap.phase === 'roundEnd' && p.id === snap.winnerId) ||
          (snap.phase === 'matchEnd' && p.id === snap.championId);
        const isMe = you && p.id === you.id;
        return `<div class="ov-row ${isWin ? 'win' : ''}" style="--c:${esc(p.color)}">
          <span class="dot"></span>
          <span class="ov-name">${esc(p.name)}${isMe ? ' (você)' : ''}</span>
          <span class="ov-pts">${isWin ? uiIcon('crown') + ' ' : ''}${p.score} ${p.score === 1 ? 'vitória' : 'vitórias'}</span>
        </div>`;
      })
      .join('');

    const btnRematch = $('btnRematch');
    const btnBack = $('btnBackLobby');
    if (snap.phase === 'matchEnd') {
      btnRematch.classList.toggle('hidden', !host);
      btnRematch.disabled = false;
      btnRematch.textContent = 'Jogar de novo';
      btnBack.classList.remove('hidden');
      btnBack.textContent = host ? 'Voltar ao lobby' : S.spectator ? 'Sair da transmissão' : 'Sair da sala';
    } else {
      btnRematch.classList.add('hidden');
      btnBack.classList.add('hidden');
    }
    ov.classList.remove('hidden');
    // v2: enquanto o overlay está aberto ele é a fonte do placar/resultado;
    // a faixa de cards e o rótulo de rodada somem (CSS). No fim de partida o
    // botão de saída do overlay é o único ("Sair" da topbar some junto).
    document.body.classList.add('ov-open');
    document.body.classList.toggle('ov-end', snap.phase === 'matchEnd');
    updateOverlayCountdown();
  }

  // Selo dos eventos da arena. v1.8: na Arena Voltaica o selo fica TOTALMENTE
  // oculto (o Raio é descoberto pela marcação branca no tabuleiro e pela gema,
  // sem texto/contagem). Em Campos Gramados a Rajada de Vento não tem aviso em
  // texto (o cenário acelerando é a única pista); o selo mostra só o
  // fechamento em anéis (T/3 a 2T/3). Usa o relógio local para descer suave
  // entre snapshots.
  function updateEventBadge(now) {
    const badge = $('eventBadge');
    if (!badge) return;
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' && S.screen === 'game' ? snap.event : null;
    const arenaMap = activeMapId() === 'arena-voltaica' || (ev && ev.kind === 'voltaic-gem');
    if (!ev || arenaMap) {
      if (S.eventSig !== 'hidden') {
        S.eventSig = 'hidden';
        badge.classList.add('hidden');
        badge.classList.remove('warn');
        $('eventText').textContent = '';
        scheduleFitArena();
      }
      return;
    }
    const elapsed = Math.max(0, now - S.snapAt);
    const sec = (ms) => Math.ceil(ms / 1000);
    // Laboratório Abandonado (lab-blizzard): sem aviso em texto na chegada — os
    // 2 s antes são só animação (frente de tempestade) + som, como a Rajada de
    // Vento em Campos Gramados. O selo só fala da Nevasca a partir do fechamento
    // da porta (porta fechando, escuridão com contagem para a luz voltar e
    // "luz voltando"). Na espera (idle), na chegada (incoming) e depois que o
    // evento termina (done), fica o aviso normal dos anéis da arena, sem
    // contagem regressiva (nem rótulo de nevasca) para a próxima nevasca.
    const labLs = ev.kind === 'lab-blizzard' && typeof labLocalState === 'function' ? labLocalState(now) : null;
    const labPhase = labLs && labLs.plan && labLs.st ? labLs.st.phase : '';
    const labActive = !!labPhase && labPhase !== 'done' && labPhase !== 'idle' && labPhase !== 'incoming';
    let text = '';
    let warn = false;
    let title = '';
    if (labActive) {
      const st = labLs.st;
      const phase = st.phase;
      const rem = (at) => Math.max(0, (Number(at) || 0) - labLs.elapsed);
      if (phase === 'closing') {
        text = 'Nevasca! Porta fechando…';
        warn = true;
      } else if (phase === 'blackout') {
        text = `Escuridão · luz em ${sec(rem(st.restoreAt))}s`;
        warn = true;
      } else {
        text = 'Luz voltando…';
        warn = true;
      }
      title = 'Nevasca no Laboratório: no modo normal ela acontece uma vez, exatamente na metade do tempo, e dura 15 s ' +
        '(a chegada é 2 s antes, só com animação e som — sem aviso em texto no selo). No modo difícil são nevascas aleatórias e frequentes logo depois dos 10 s iniciais, ' +
        'durando de 10 a 20 s cada. A porta leste fecha, a energia cai e cada jogador E cada bot só enxergam 2 casas ao redor de si. ' +
        'Depois a luz volta e a porta reabre. Em seguida, de 1/3 a 2/3 do tempo limite, a arena fecha em anéis até 5×5.';
    } else {
      const shrinkMs = ev.shrinkIn != null ? Math.max(0, ev.shrinkIn - elapsed) : null;
      if (shrinkMs != null) {
        if (ev.shrinking) text = `Arena ${ev.w}×${ev.h}: fecha em ${sec(shrinkMs)}s`;
        else text = `Arena fecha em ${sec(shrinkMs)}s`;
        if (shrinkMs <= 5000) warn = true;
      } else if (ev.done) {
        text = `Arena fechada ${ev.w}×${ev.h}`;
      } else {
        text = `Arena ${ev.w}×${ev.h}`;
      }
      title = 'Eventos da arena: de 1/3 a 2/3 do tempo limite a arena fecha em anéis até 5×5 (aviso vermelho). ' +
        'Quem for pego por um anel é esmagado. ' +
        'Em Campos Gramados a Rajada de Vento e a Borboleta Ladra acontecem juntas e não mudam os anéis. ' +
        'Se o tempo zerar, cada jogador vivo ganha 1 ponto e a rodada empata.';
    }
    const sig = text + (warn ? '|w' : '') + (labActive ? '|lab' : '|ring');
    if (sig === S.eventSig) return;
    S.eventSig = sig;
    badge.classList.remove('hidden');
    badge.classList.toggle('warn', warn);
    $('eventText').textContent = text;
    badge.title = title;
    // O texto do badge muda de largura ao longo da rodada; se ele quebrar em
    // duas linhas no celular, o HUD cresce e a arena precisa se reajustar
    // (agendado para o próximo rAF, fora do caminho do loop/do snapshot).
    scheduleFitArena();
  }

  // Relógio da rodada (tempo restante até o limite escolhido pelo anfitrião).
  function updateRoundClock(now) {
    const el = $('roundClock');
    if (!el) return;
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' && S.screen === 'game' ? snap.event : null;
    if (!ev || ev.limitIn == null) {
      if (S.clockSig !== '') {
        S.clockSig = '';
        el.classList.add('hidden');
        el.classList.remove('warn');
      }
      return;
    }
    const elapsed = Math.max(0, now - S.snapAt);
    const left = Math.max(0, ev.limitIn - elapsed);
    const text = formatClock(left);
    const warn = left <= 10000;
    const sig = text + (warn ? '|w' : '');
    if (sig === S.clockSig) return;
    S.clockSig = sig;
    el.classList.remove('hidden');
    el.classList.toggle('warn', warn);
    el.textContent = text;
    el.title = `Tempo restante da rodada (limite ${formatClock(ev.limitMs || 0)}). Se zerar, cada jogador vivo ganha 1 ponto e a rodada empata.`;
  }

  function updateOverlayCountdown() {
    if (S.overlayKind !== 'roundEnd' || S.screen !== 'game') return;
    const ms = Math.max(0, S.overlayDeadline - performance.now());
    const sec = Math.max(0, Math.ceil(ms / 1000));
    if (S.lastCountSec === sec) return;
    S.lastCountSec = sec;
    const sub = $('ovSub');
    const snap = S.snap;
    const drawTimeout = !!(snap && snap.phase === 'roundEnd' && snap.lastRoundReason === 'timeout' && !snap.winnerId);
    const text = sec <= 0
      ? 'Começando a próxima rodada…'
      : drawTimeout
        ? `Empate no tempo (+1 por sobrevivente) — próxima rodada em ${sec}s`
        : `Próxima rodada em ${sec}s`;
    if (sub.textContent !== text) sub.textContent = text;
    if (sec > 0 && sec <= 3) Sound.tick();
  }

  // =========================================================================
  // Entrada: teclado + toque
  // =========================================================================
  const KEY_VEC = {
    ArrowUp: [0, -1], KeyW: [0, -1],
    ArrowDown: [0, 1], KeyS: [0, 1],
    ArrowLeft: [-1, 0], KeyA: [-1, 0],
    ArrowRight: [1, 0], KeyD: [1, 0],
  };
  const BOMB_KEYS = new Set(['Space', 'Enter', 'NumpadEnter']); // a tecla E não planta bomba
  const ABILITY_KEYS = new Set(['KeyE']); // E usa a habilidade ativa do personagem

  // =========================================================================
  // Mira e arremesso (cliente) — reutilizável por qualquer personagem cujo
  // manifesto declare `ability.kind === 'throw'` (o alcance vem de params.range
  // do personagem; o servidor é a autoridade e só manda `aimBombId` para quem
  // tem a mecânica). O alvo é sempre resolvido com as MESMAS regras do
  // servidor (mira livre dentro de um raio circular em qualquer direção,
  // distância euclidiana, sem bloqueio no caminho; pouso em casa T_EMPTY sem
  // bomba no chão, ou na casa válida mais próxima do cursor dentro do círculo;
  // fora do raio/arena segue a direção até a casa válida mais distante).
  // =========================================================================
  const AIM_MOUSE_IDLE_MS = 300; // mouse parado por 0,3 s libera a mira por setas/WASD
  const DEFAULT_THROW_RANGE = 3; // fallback quando o personagem não declara params.range
  function aimRangeOf(me) {
    const r = Number(charInfo(me && me.char).range);
    return Number.isFinite(r) && r > 0 ? r : DEFAULT_THROW_RANGE;
  }
  const Aim = {
    active: false,
    req: 0,
    pending: false,
    pendingAt: 0,
    lastActionAt: 0,
    lastAbilityAt: 0,
    mouseX: W / 2,
    mouseY: H / 2,
    hasMouse: false,
    lastMouseMoveAt: 0,
    touch: null, // joystick de mira do celular: { pointerId, dragging, dirX, dirY, distCells, ... }
    uiAiming: null,
    ignoreClickUntil: 0,
    target: null,
    keyAimArmed: false, // tecla de direção pressionada DEPOIS de começar a mirar
  };
  function isLocalAiming() {
    const me = localMe();
    return !!(me && S.screen === 'game' && !S.spectator && isThrowChar(me.char) &&
      me.alive && me.inRound && me.aimBombId);
  }

  // v1.9: a mira parte da casa autoritativa do snapshot (me.cx/me.cy) — a
  // mesma que o servidor usa (nearestCell) ao resolver o arremesso. Usar a
  // posição prevista local (S.local) fazia a prévia e o alvo enviado saírem
  // de uma casa diferente da do servidor quando o jogador ainda estava
  // terminando de andar ao apertar E, e a bomba pousava em outro lugar.
  function localCellForAim(me) {
    if (me && Number.isFinite(me.cx) && Number.isFinite(me.cy)) return [me.cx | 0, me.cy | 0];
    const L = S.local;
    if (L.active) return [Math.floor(L.x / TILE), Math.floor(L.y / TILE)];
    const x = me && Number.isFinite(me.x) ? me.x : ((me && me.cx ? me.cx : 0) + 0.5) * TILE;
    const y = me && Number.isFinite(me.y) ? me.y : ((me && me.cy ? me.cy : 0) + 0.5) * TILE;
    return [Math.floor(x / TILE), Math.floor(y / TILE)];
  }

  function throwLineCells(px, py, tx, ty) {
    const cells = [];
    if (tx === px && ty === py) return cells;
    let x = px;
    let y = py;
    const dx = Math.abs(tx - px);
    const dy = Math.abs(ty - py);
    const sx = px < tx ? 1 : -1;
    const sy = py < ty ? 1 : -1;
    let err = dx - dy;
    for (let guard = 0; guard < 64; guard++) {
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
      cells.push([x, y]);
      if (x === tx && y === ty) break;
    }
    return cells;
  }

  // v1.9.1: mira livre dentro do raio circular do personagem (`range`,
  // distância euclidiana), com a MESMA regra do servidor (resolveThrowTarget):
  // qualquer casa T_EMPTY sem bomba no chão pode receber a bomba — o arco passa
  // por cima de tijolo, bomba, jogador, power-up e parede. Cursor dentro do
  // mapa/raio numa casa válida pousa exatamente nela; em casa inválida
  // (parede/tijolo/bomba) usa a casa válida mais próxima dentro do raio; fora
  // do raio/mapa usa a casa válida mais distante na direção apontada.
  function resolveClientThrowTarget(snap, px, py, wantX, wantY, range) {
    if (!snap || !snap.map) return null;
    const tx = Number(wantX);
    const ty = Number(wantY);
    if (!Number.isInteger(tx) || !Number.isInteger(ty)) return null;
    if (tx === px && ty === py) return null;
    const r = Number.isFinite(Number(range)) && Number(range) > 0 ? Number(range) : DEFAULT_THROW_RANGE;
    const valid = (x, y) => {
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
      if (x === px && y === py) return false;
      const tile = snap.map.charCodeAt(y * COLS + x) - 48;
      if (tile !== 0) return false;
      return !bombAtLocal(snap, x, y);
    };
    const inMap = tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS;
    const inRange = (tx - px) * (tx - px) + (ty - py) * (ty - py) <= r * r;
    if (!inMap || !inRange) {
      const line = throwLineCells(px, py, tx, ty);
      let farthest = null;
      for (let i = 0; i < line.length; i++) {
        const x = line[i][0];
        const y = line[i][1];
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
        const ddx = x - px;
        const ddy = y - py;
        if (ddx * ddx + ddy * ddy > r * r) break;
        if (valid(x, y)) farthest = { x, y };
      }
      return farthest;
    }
    if (valid(tx, ty)) return { x: tx, y: ty };
    let best = null;
    let bestDg = Infinity;
    let bestDo = Infinity;
    const y0 = Math.max(0, py - r);
    const y1 = Math.min(ROWS - 1, py + r);
    const x0 = Math.max(0, px - r);
    const x1 = Math.min(COLS - 1, px + r);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!valid(x, y)) continue;
        const ddx = x - px;
        const ddy = y - py;
        if (ddx * ddx + ddy * ddy > r * r) continue; // fora do raio circular
        const dg = (x - tx) * (x - tx) + (y - ty) * (y - ty);
        const dorig = (x - px) * (x - px) + (y - py) * (y - py);
        if (dg < bestDg || (dg === bestDg && dorig < bestDo) ||
            (dg === bestDg && dorig === bestDo && (!best || y < best.y || (y === best.y && x < best.x)))) {
          best = { x, y };
          bestDg = dg;
          bestDo = dorig;
        }
      }
    }
    return best;
  }

  function keyboardAimDir() {
    let x = 0;
    let y = 0;
    for (let i = 0; i < S.keys.length; i++) {
      const v = KEY_VEC[S.keys[i]];
      if (!v) continue;
      x += v[0];
      y += v[1];
    }
    if (!x && !y) return null;
    return { x: Math.sign(x), y: Math.sign(y) };
  }

  function computeAimTarget(now) {
    const snap = S.snap;
    if (!snap || !snap.map) return null;
    const me = localMe();
    if (!me || !isThrowChar(me.char) || !me.aimBombId) return null;
    const [px, py] = localCellForAim(me);
    const range = aimRangeOf(me);
    // Joystick de mira do celular (arraste ativo): direção/distância definidas pelo dedo.
    const t = Aim.touch;
    if (t && t.dragging && t.distCells > 0) {
      // v1.9.1: joystick aponta qualquer casa dentro do raio circular do
      // personagem: dirX/dirY é o vetor unitário (direção livre) e distCells
      // (1..range) a distância em casas, arredondando para a casa sob o dedo.
      const wantX = Math.round(px + t.dirX * (t.distCells || 1));
      const wantY = Math.round(py + t.dirY * (t.distCells || 1));
      return resolveClientThrowTarget(snap, px, py, wantX, wantY, range);
    }
    const nowMs = now != null ? now : performance.now();
    const keys = keyboardAimDir();
    const mouseFresh = Aim.hasMouse && nowMs - Aim.lastMouseMoveAt < AIM_MOUSE_IDLE_MS;
    let wantX;
    let wantY;
    if (mouseFresh) {
      // A casa sob o cursor pode estar fora do raio ou até fora da arena
      // (coordenadas cruas do ponteiro): o resolvedor usa a maior distância
      // válida possível (dentro do raio circular) naquela direção.
      wantX = Math.floor(Aim.mouseX / TILE);
      wantY = Math.floor(Aim.mouseY / TILE);
    } else if (keys && (Aim.keyAimArmed || !Aim.hasMouse)) {
      // Teclado: só a direção (8 direções); a distância vai até o máximo válido
      // dentro do raio circular do personagem. Teclas de movimento seguradas
      // desde antes da mira não sequestram a mira do mouse: é preciso pressionar
      // uma direção já mirando.
      wantX = px + keys.x * range;
      wantY = py + keys.y * range;
    } else if (Aim.hasMouse) {
      wantX = Math.floor(Aim.mouseX / TILE);
      wantY = Math.floor(Aim.mouseY / TILE);
    } else {
      const dir = me.dir >= 1 && me.dir <= 4 ? me.dir : 2;
      const dx = dir === 3 ? -1 : dir === 4 ? 1 : 0;
      const dy = dir === 1 ? -1 : dir === 2 ? 1 : 0;
      wantX = px + dx * range;
      wantY = py + dy * range;
      if (wantX === px && wantY === py) {
        wantX = px;
        wantY = py + range;
      }
    }
    return resolveClientThrowTarget(snap, px, py, wantX, wantY, range);
  }

  function throwBlastCells(snap, tx, ty, range) {
    const out = [[tx, ty]];
    if (!snap || !snap.map) return out;
    const r = Math.max(1, Math.min(9, Number(range) || 1));
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let d = 0; d < dirs.length; d++) {
      const dx = dirs[d][0];
      const dy = dirs[d][1];
      for (let i = 1; i <= r; i++) {
        const x = tx + dx * i;
        const y = ty + dy * i;
        if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
        const tile = snap.map.charCodeAt(y * COLS + x) - 48;
        if (tile === T_WALL) break;
        out.push([x, y]);
        if (tile === T_BRICK) break; // o tijolo entra na área e para as chamas
      }
    }
    return out;
  }

  function arenaPointFromClient(clientX, clientY) {
    if (!canvas || !canvas.getBoundingClientRect) return null;
    const r = canvas.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return null;
    return {
      x: ((clientX - r.left) * W) / r.width,
      y: ((clientY - r.top) * H) / r.height,
    };
  }

  function confirmThrowAim(targetOverride) {
    if (!isLocalAiming()) return false;
    const now = performance.now();
    if (Aim.pending && now - Aim.pendingAt < 600) return false;
    if (localStunned(now)) {
      Sound.synth('deny');
      return false;
    }
    if (!S.snap || S.snap.phase !== 'playing' || !Net.ws || Net.ws.readyState !== 1) return false;
    if (!$('overlay').classList.contains('hidden')) return false;
    const target = targetOverride !== undefined ? targetOverride : computeAimTarget(now);
    if (!target) {
      Sound.synth('deny');
      toast('Não há casa livre para a bomba cair.', 1900);
      return false;
    }
    Aim.req += 1;
    Aim.pending = true;
    Aim.pendingAt = now;
    Aim.lastActionAt = now;
    S.local.moving = false;
    sendMsg({ t: 'throw', x: target.x, y: target.y, req: Aim.req });
    return true;
  }

  function resetAimState() {
    Aim.active = false;
    Aim.pending = false;
    Aim.pendingAt = 0;
    Aim.touch = null;
    Aim.target = null;
    syncAimUi(false);
    resetAimStickVisual();
  }

  function syncAimUi(aiming) {
    const on = !!aiming;
    if (Aim.uiAiming === on) return;
    Aim.uiAiming = on;
    const wrap = $('touchAbilityWrap');
    if (wrap) {
      wrap.classList.toggle('aiming', on);
      if (on) wrap.classList.remove('arming');
    }
    const hint = $('bombHint');
    if (hint) {
      // v2: durante a mira o cancelar já aparece no botão da habilidade
      // ("Cancelar mira" + "E cancelar"); aqui fica só a ação de lançar.
      hint.innerHTML = on
        ? '<kbd>Espaço</kbd>/<kbd>clique</kbd> lançar'
        : '<kbd>Espaço</kbd> plantar bomba';
    }
  }

  function resetAimStickVisual() {
    const wrap = $('touchAbilityWrap');
    if (wrap) wrap.classList.remove('dragging');
    const base = $('aimStickBase');
    if (base) {
      base.style.transform = '';
      base.classList.remove('active', 'dir-up', 'dir-down', 'dir-left', 'dir-right');
    }
    const knob = $('aimStickKnob');
    if (knob) {
      knob.style.setProperty('--ax', '0px');
      knob.style.setProperty('--ay', '0px');
      knob.style.setProperty('--aim-mag', '0');
    }
    const hint = $('aimStickHint');
    if (hint) hint.textContent = 'Arraste · toque cancela';
  }

  // v1.9.3: joystick de mira flutuante, como o de movimento — a base desliza
  // para ficar com o centro exatamente no ponto em que o dedo começou a
  // segurar (o botão de habilidade ou a própria base); solta e volta ao lugar.
  function centerAimBaseAt(clientX, clientY) {
    const base = $('aimStickBase');
    if (!base) return;
    base.style.transform = '';
    const r = base.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      base.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    }
  }

  function resetTouchAim() {
    const t = Aim.touch;
    // Zera antes de soltar a captura: o lostpointercapture disparado pelo
    // release não pode reentrar no reset (e não deve cancelar um lançamento).
    Aim.touch = null;
    const wrap = $('touchAbilityWrap');
    if (wrap) wrap.classList.remove('arming');
    if (t && t.pointerId != null) {
      try {
        if (wrap && wrap.hasPointerCapture && wrap.hasPointerCapture(t.pointerId)) wrap.releasePointerCapture(t.pointerId);
      } catch (_) { /* ignora */ }
    }
    resetAimStickVisual();
  }

  // v1.9.2: no celular o toque que segura o botão de habilidade do Lançador
  // já vira o joystick de mira (grab=true) antes de o snapshot confirmar.
  function touchGrabPending() {
    const t = Aim.touch;
    return !!(t && t.grab && !isLocalAiming());
  }

  // Soltou o dedo antes de o snapshot confirmar a mira: quando a mira ativar,
  // lança se apontou para alguma casa ou larga a bomba na mesma casa.
  function finishTouchGrabIfReleased(now) {
    const t = Aim.touch;
    if (!t || !t.grab || t.down !== false || !isLocalAiming()) return;
    const drag = t.dragging && t.distCells > 0;
    const target = drag ? computeAimTarget(now) : null;
    resetTouchAim();
    Aim.ignoreClickUntil = now + 450;
    if (drag) confirmThrowAim(target);
    else sendAbility(); // soltou sem apontar: larga a bomba na mesma casa
  }

  function syncAimState(now) {
    const aiming = isLocalAiming();
    const was = Aim.active;
    const me = localMe();
    if (aiming && !was) {
      // Entrou na mira: solta qualquer botão de bomba/NUKE que estivesse sendo
      // segurado (sem plantar) e impede movimento local imediato. As teclas de
      // direção continuam em S.keys para retomar o movimento ao sair da mira.
      Aim.keyAimArmed = false;
      bombCancelAll();
      // No celular, o toque que segurou o botão de habilidade já é o joystick
      // (mantém dedo/captura); nos demais casos a mira começa zerada.
      if (!(Aim.touch && Aim.touch.grab)) resetTouchAim();
      S.local.moving = false;
      S.local.lastVecX = 0;
      S.local.lastVecY = 0;
      S.local.tapX = 0;
      S.local.tapY = 0;
      S.local.tapUntil = 0;
      Aim.pending = false;
    } else if (!aiming && was) {
      resetTouchAim();
      Aim.pending = false;
      bombCancelAll();
    }
    if (!aiming) Aim.pending = false;
    if (aiming) {
      if (Aim.pending && now - Aim.pendingAt > 600) Aim.pending = false;
    }
    Aim.active = aiming;
    syncAimUi(aiming);
    if (aiming) finishTouchGrabIfReleased(now);
    else if (Aim.touch && Aim.touch.grab && now - (Aim.touch.startedAt || 0) > 1200) resetTouchAim();
  }
  // =========================================================================
  // Entrada de bomba/NUKE e habilidades ativas (cliente)
  // =========================================================================
  // Vetor de movimento normalizado: combina teclas (diagonal = soma dos eixos,
  // com o mesmo comprimento) ou o joystick analógico (até 8 direções).
  function heldVector() {
    const joy = S.touchPointers.get('joy');
    if (joy) return joy;
    let x = 0;
    let y = 0;
    for (let i = 0; i < S.keys.length; i++) {
      const v = KEY_VEC[S.keys[i]];
      if (!v) continue;
      x += v[0];
      y += v[1];
    }
    if (!x && !y) return null;
    const len = Math.hypot(x, y);
    return { x: x / len, y: y / len };
  }

  function facingFromVec(v) {
    if (Math.abs(v.x) >= Math.abs(v.y)) return v.x >= 0 ? 4 : 3;
    return v.y >= 0 ? 2 : 1;
  }

  // Toque curto (tecla/botão pressionado e solto entre dois quadros): garante um passo.
  function rememberTap(v) {
    if (!v || (!v.x && !v.y)) return;
    S.local.tapX = v.x;
    S.local.tapY = v.y;
    S.local.tapUntil = performance.now() + TAP_GRACE_MS;
  }

  // Botão de bomba (teclado, mouse e toque): afunda ao pressionar e SÓ planta
  // a bomba ao soltar. Segurar não planta, e um pointercancel/blur cancela sem
  // plantar. O mapa guarda cada fonte pressionada (tecla ou ponteiro).
  // v1.5 (NUKE): com carga armada, segurar por 0,45 s lança o NUKE na casa onde
  // o jogador estava ao COMEÇAR a segurar; o anel de carga enche no sentido
  // horário e some ao lançar/cancelar. Soltar antes cancela a carga e planta a
  // bomba normalmente.
  const BombInput = { held: new Set(), nuke: null };
  function bombBtnEls() {
    const out = [];
    for (const id of ['bombBtn', 'touchBomb']) {
      const el = $(id);
      if (el) out.push(el);
    }
    return out;
  }
  function syncBombPressedVisual() {
    const on = BombInput.held.size > 0;
    for (const el of bombBtnEls()) el.classList.toggle('pressed', on);
  }
  function clearNukeCharge() {
    BombInput.nuke = null;
    for (const el of bombBtnEls()) {
      el.classList.remove('charging');
      el.style.setProperty('--charge', '0');
    }
  }
  function localMe() {
    if (!S.you || S.spectator || !S.snap) return null;
    return S.snap.players.find((p) => p.id === S.you.id) || null;
  }

  // v1.8: efeitos do Raio (Supercharged/Shock/Atordoamento) — previsão local
  // a partir do snapshot + relógio local, com a MESMA fórmula do servidor:
  // base × (1 + 1,5·p) × (1 − shockSlow) × (1 − dazeSlow).
  function boltRule(name, fallback) {
    return RULES && Number.isFinite(RULES[name]) ? RULES[name] : fallback;
  }
  function superchargedActive(me, now) {
    if (!me || !me.supercharged) return null;
    const left = Math.max(0, (me.supercharged.left || 0) - Math.max(0, now - S.snapAt));
    if (left <= 0) return null;
    return { left, total: me.supercharged.total || 0, potency: me.supercharged.potency || 0 };
  }
  function localStunned(now) {
    const me = localMe();
    return !!me && me.stunLeft > 0 && now - S.snapAt < me.stunLeft;
  }
  // O snapshot traz `step` já com os multiplicadores do instante; desfazemos
  // os que estavam ativos no snapshot para reaplicar os do instante local
  // (assim o passo muda suave quando um efeito começa ou expira entre snaps).
  function localStepMs(me, now) {
    const elapsed = Math.max(0, now - S.snapAt);
    let mSnap = 1;
    if (me.supercharged) mSnap *= 1 + boltRule('BOLT_SPEED_BONUS', 1.5) * (me.supercharged.potency || 0);
    if (me.shockLeft > 0) mSnap *= 1 - (me.shockSlow || 0);
    if (me.dazeLeft > 0) mSnap *= 1 - (me.dazeSlow || 0);
    const base = Math.max(1, Math.round((me.step || STEP_BASE) * mSnap));
    let m = 1;
    const sc = superchargedActive(me, now);
    if (sc) m *= 1 + boltRule('BOLT_SPEED_BONUS', 1.5) * sc.potency;
    if (me.shockLeft > 0 && elapsed < me.shockLeft) m *= 1 - (me.shockSlow || 0);
    if (me.dazeLeft > 0 && elapsed < me.dazeLeft) m *= 1 - (me.dazeSlow || 0);
    return m === 1 ? base : Math.max(1, Math.round(base / m));
  }
  // Pavio previsto da bomba comum: Robô Supercharged planta com
  // 2200 ms × (1 − 0,3·p); o Nuke nunca é afetado.
  function localBombFuseMs(me, kind, now) {
    if (kind === 'nuke' || !me) return FUSE_MS;
    const sc = superchargedActive(me, now);
    if (!sc || (me.char || 'robo') !== 'robo') return FUSE_MS;
    return FUSE_MS * (1 - boltRule('BOLT_CD_REDUCTION', 0.3) * sc.potency);
  }
  function startNukeCharge(source) {
    if (BombInput.nuke) return;
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (!$('overlay').classList.contains('hidden')) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = localMe();
    if (!me || !me.alive || !me.inRound || !S.local.active) return;
    if ((me.nuke || 0) <= 0) return;
    // v1.9: com uma bomba na mão/mira (habilidade de arremesso) não planta nem
    // carrega NUKE.
    if (me.aimBombId) return;
    const now = performance.now();
    if (localStunned(now)) return; // v1.8: stun do Shock bloqueia ações
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.defaultReady <= 0 || (st.pendingNuke || 0) >= (me.nuke || 0)) return;
    // Centro exato (px) do jogador no instante em que o botão começou a ser
    // segurado: vira o centro da explosão. A carga congela o jogador
    // (updateLocalMovement), então o ponto capturado aqui é o mesmo do hold.
    const ex = S.local.x;
    const ey = S.local.y;
    const tx = Math.floor(ex / TILE);
    const ty = Math.floor(ey / TILE);
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return;
    if (S.snap.map && S.snap.map.charCodeAt(ty * COLS + tx) !== 48) return; // '0' = casa livre
    if (bombAtLocal(S.snap, tx, ty)) return;
    BombInput.nuke = { source, startedAt: now, ex, ey, x: tx, y: ty };
    for (const el of bombBtnEls()) {
      el.classList.add('charging');
      el.style.setProperty('--charge', '0');
    }
  }
  function updateNukeHold(now) {
    const n = BombInput.nuke;
    if (!n) return;
    let ok = false;
    if (
      S.screen === 'game' && S.snap && S.snap.phase === 'playing' && !S.spectator &&
      S.you && Net.ws && Net.ws.readyState === 1 && $('overlay').classList.contains('hidden')
    ) {
      const me = localMe();
      ok = !!me && me.alive && me.inRound && (me.nuke || 0) > 0 && BombInput.held.has(n.source) && !localStunned(now);
    }
    if (!ok) {
      clearNukeCharge();
      return;
    }
    const t = Math.min(1, Math.max(0, (now - n.startedAt) / NUKE_HOLD_MS));
    for (const el of bombBtnEls()) {
      if (!el.classList.contains('charging')) el.classList.add('charging');
      el.style.setProperty('--charge', t.toFixed(3));
    }
    if (t >= 1) {
      BombInput.held.delete(n.source);
      syncBombPressedVisual();
      clearNukeCharge();
      sendNukeAt(n.ex, n.ey);
    }
  }
  function bombPress(source) {
    if (S.screen !== 'game') return false;
    // v1.9: durante a mira de arremesso o botão de bomba não afunda nem planta.
    if (isLocalAiming()) return false;
    if (BombInput.held.has(source)) return false;
    BombInput.held.add(source);
    syncBombPressedVisual();
    startNukeCharge(source);
    return true;
  }
  function bombRelease(source, plant) {
    if (!BombInput.held.has(source)) return;
    BombInput.held.delete(source);
    const mineCharge = !!BombInput.nuke && BombInput.nuke.source === source;
    if (mineCharge) clearNukeCharge();
    syncBombPressedVisual();
    // Enquanto outra fonte ainda segura a carga do NUKE, não planta bomba.
    if (BombInput.nuke) return;
    if (plant) sendBomb();
  }
  function bombCancelAll() {
    clearNukeCharge();
    BombInput.held.clear();
    syncBombPressedVisual();
  }

  // Habilidade ativa do personagem (tecla E, botão ao lado da bomba ou toque).
  // A direção enviada é a do movimento/olhar atual (usada pelo Salto Arcano,
  // pelo empurrão do Boneco de Neve e pelo arremesso); o servidor valida tudo.
  // Qualquer personagem com `ability.kind === 'throw'` usa a mesma mira/sons.
  function sendAbility() {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = S.snap.players.find((p) => p.id === S.you.id);
    if (!me || !me.alive || !me.inRound) return;
    if (!$('overlay').classList.contains('hidden')) return;
    if (localStunned(performance.now())) return; // v1.8: stun do Shock bloqueia ações
    const v = heldVector();
    const dir = v ? facingFromVec(v) : (S.local.active && S.local.dir ? S.local.dir : (me.dir || 2));
    const isThrow = isThrowChar(me.char);
    if (isThrow && S.local.active) sendLocalMove(true); // alinha a casa do servidor antes de pegar/soltar
    // v1.9: habilidades de arremesso têm sons próprios nos fx de pegar/soltar/cancelar (throwGrab/throwCancel).
    if (!isThrow) Sound.synth('cast');
    sendMsg({ t: 'ability', dir });
  }

  function sendBomb() {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you || !S.local.active) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = S.snap.players.find((p) => p.id === S.you.id);
    if (!me || !me.alive || !me.inRound) return;
    const now = performance.now();
    if (localStunned(now)) return; // v1.8: stun do Shock bloqueia ações
    // v1.9: com bomba na mão/mira (arremesso) não planta: Espaço/clique confirmam o arremesso.
    if (me.aimBombId) {
      Sound.synth('deny');
      return;
    }
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.ready <= 0) return; // nenhuma bomba pronta (contando as previstas)
    // A bomba padrão tem prioridade; com ela em campo, a próxima usa o estoque
    // extra (+bomba), que não recarrega. O NUKE só é lançado ao segurar o
    // botão por 0,45 s (sendNukeAt); o toque rápido planta sempre bomba comum
    // (o servidor faz a mesma escolha em placeBomb).
    const kind = st.defaultReady > 0 ? 'default' : 'extra';
    const L = S.local;
    // Mesma casa que o servidor usa: o chão sob o centro do jogador.
    const cx = Math.floor(L.x / TILE);
    const cy = Math.floor(L.y / TILE);
    if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return;
    if (S.snap.map.charCodeAt(cy * COLS + cx) !== 48) return; // '0' = casa livre
    if (bombAtLocal(S.snap, cx, cy)) return;
    L.bombReq += 1;
    const req = L.bombReq;
    const range = kind === 'nuke' ? nukeRadiusForPlayer(me) : (me.range || 1);
    // v1.8: Robô Supercharged planta com pavio reduzido (−30%·p); Nuke fora.
    const fuseMs = localBombFuseMs(me, kind, now);
    L.bombs.push({
      req,
      x: cx,
      y: cy,
      range,
      kind,
      char: me.char || 'robo',
      placedAt: now,
      fuseMs,
      explodeAt: now + fuseMs,
      state: 'pending',
    });
    // Previsão local imediata (bomba desenhada, som e cooldown contando já).
    // O servidor valida e manda explodir; se recusar, bombDenied desfaz.
    if (kind === 'nuke') Sound.synth('blink');
    Sound.drop();
    S.rings.push({
      x: (cx + 0.5) * TILE, y: (cy + 0.5) * TILE + 10,
      r: kind === 'nuke' ? 9 : 6, maxR: kind === 'nuke' ? 30 : 20,
      life: 0, maxLife: kind === 'nuke' ? 0.3 : 0.22,
      color: kind === 'nuke' ? '255, 170, 70' : '200, 210, 235',
      width: kind === 'nuke' ? 3 : 2.5,
    });
    bombUi.lastSig = '';
    updateBombUi(now);
    sendLocalMove(true); // o servidor decide a casa da bomba com a posição mais recente
    sendMsg({ t: 'bomb', req });
  }

  // v2: lança o NUKE no ponto exato (ex, ey em px) capturado quando o botão
  // começou a ser segurado (0,45 s). O cliente prevê localmente (mesmo pavio
  // da bomba padrão, raio 2 + 0,25 por carga de +alcance, cai no pixel exato);
  // o servidor valida e confirma no snapshot. A casa ocupada é
  // (floor(ex/TILE), floor(ey/TILE)) e a distância máx. é a mesma do servidor.
  function sendNukeAt(ex, ey) {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you || !S.local.active) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    if (!$('overlay').classList.contains('hidden')) return;
    const me = localMe();
    if (!me || !me.alive || !me.inRound || (me.nuke || 0) <= 0) return;
    // v1.9: durante a mira de arremesso não dá para carregar/lançar NUKE.
    if (me.aimBombId) { Sound.synth('deny'); return; }
    if (!Number.isFinite(ex) || !Number.isFinite(ey) || ex < 0 || ey < 0 || ex > W || ey > H) return;
    const tx = Math.floor(ex / TILE);
    const ty = Math.floor(ey / TILE);
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return;
    const now = performance.now();
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.defaultReady <= 0 || (st.pendingNuke || 0) >= (me.nuke || 0)) return;
    if (S.snap.map && S.snap.map.charCodeAt(ty * COLS + tx) !== 48) {
      Sound.synth('deny');
      return;
    }
    if (bombAtLocal(S.snap, tx, ty)) {
      Sound.synth('deny');
      return;
    }
    const pcx = Math.floor(S.local.x / TILE);
    const pcy = Math.floor(S.local.y / TILE);
    if (Math.abs(tx - pcx) + Math.abs(ty - pcy) > NUKE_TARGET_MAX_DIST) {
      Sound.synth('deny');
      return;
    }
    const L = S.local;
    L.bombReq += 1;
    const req = L.bombReq;
    L.bombs.push({
      req,
      x: tx,
      y: ty,
      ex,
      ey,
      range: nukeRadiusForPlayer(me),
      kind: 'nuke',
      char: me.char || 'robo',
      placedAt: now,
      fuseMs: FUSE_MS,
      explodeAt: now + FUSE_MS,
      state: 'pending',
    });
    Sound.synth('blink');
    S.rings.push({
      x: ex, y: ey + 10, r: 9, maxR: 30,
      life: 0, maxLife: 0.32, color: '255, 170, 70', width: 3,
    });
    bombUi.lastSig = '';
    updateBombUi(now);
    sendMsg({ t: 'nuke', ex, ey, req });
  }
  // =========================================================================
  // Joystick analógico de toque e liberação de entradas (cliente)
  // =========================================================================
  function joyReset() {
    const base = $('joyBase');
    const knob = $('joyKnob');
    const wasActive = S.joy.pointerId != null;
    S.joy.pointerId = null;
    S.touchPointers.delete('joy');
    if (base) {
      base.style.transform = '';
      base.classList.remove('active', 'dir-up', 'dir-down', 'dir-left', 'dir-right');
    }
    if (knob) {
      knob.style.setProperty('--jx', '0px');
      knob.style.setProperty('--jy', '0px');
      knob.style.setProperty('--joy-mag', '0');
    }
    // Soltar o joystick para na hora (não herda o passo do toque do teclado).
    if (wasActive) {
      S.local.tapX = 0;
      S.local.tapY = 0;
      S.local.tapUntil = 0;
    }
  }

  function releaseAllInputs() {
    S.keys.length = 0;
    S.touchPointers.clear();
    resetTouchAim();
    joyReset();
    S.local.tapX = 0;
    S.local.tapY = 0;
    S.local.tapUntil = 0;
    bombCancelAll();
  }

  // Joystick analógico de verdade (v1.4.2): a bolinha segue o dedo (limitada
  // ao raio útil) e o movimento usa a DIREÇÃO CONTÍNUA (qualquer ângulo, sem
  // setores de 8 direções) com INTENSIDADE DINÂMICA: perto do centro anda
  // devagar, no fim do curso anda na velocidade máxima. Uma pequena zona morta
  // evita tremor do dedo e uma curva suave deixa o começo do toque mais dócil.
  function setupJoystick() {
    const base = $('joyBase');
    const knob = $('joyKnob');
    if (!base || !knob) return;
    // Joystick flutuante: se o dedo começa fora do meio da base, a base
    // desliza para ficar com o centro exatamente no ponto do toque inicial.
    // O toque nasce no centro (raio zero, sem solavanco) e o arraste passa a
    // ser medido desse ponto; ao soltar, a base volta ao lugar de origem.
    const centerBaseAt = (e) => {
      base.style.transform = '';
      const r = base.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        base.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      }
    };
    const update = (e) => {
      const r = base.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const maxR = r.width * 0.31;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const rawDist = Math.hypot(dx, dy);
      if (rawDist > maxR) {
        dx = (dx / rawDist) * maxR;
        dy = (dy / rawDist) * maxR;
      }
      knob.style.setProperty('--jx', dx.toFixed(1) + 'px');
      knob.style.setProperty('--jy', dy.toFixed(1) + 'px');
      const dead = maxR * JOY_DEAD;
      let vx = 0;
      let vy = 0;
      let mag = 0;
      let ux = 0;
      let uy = 0;
      const knobDist = Math.hypot(dx, dy);
      if (knobDist > 0.0001) {
        ux = dx / knobDist;
        uy = dy / knobDist;
      }
      if (rawDist > dead) {
        const t = Math.min(1, (rawDist - dead) / (maxR - dead));
        // Curva suave: começa bem devagar e chega à velocidade máxima no limite.
        mag = t * (0.35 + 0.65 * t);
        vx = ux * mag;
        vy = uy * mag;
      }
      knob.style.setProperty('--joy-mag', mag.toFixed(3));
      if (mag > 0) S.touchPointers.set('joy', { x: vx, y: vy, mag });
      else S.touchPointers.delete('joy');
      // Setas da base acendem conforme os componentes da direção (diagonal
      // acende as duas) — só um indicador visual da direção atual.
      base.classList.toggle('dir-up', uy < -0.25 && mag > 0);
      base.classList.toggle('dir-down', uy > 0.25 && mag > 0);
      base.classList.toggle('dir-left', ux < -0.25 && mag > 0);
      base.classList.toggle('dir-right', ux > 0.25 && mag > 0);
    };
    const release = (e) => {
      if (S.joy.pointerId == null) return;
      if (e && e.pointerId != null && e.pointerId !== S.joy.pointerId) return;
      joyReset();
    };
    base.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      soundUnlock();
      if (S.joy.pointerId != null && S.joy.pointerId !== e.pointerId) return;
      S.joy.pointerId = e.pointerId;
      centerBaseAt(e);
      try {
        base.setPointerCapture(e.pointerId);
      } catch (_) {
        /* ignora */
      }
      base.classList.add('active');
      update(e);
    });
    base.addEventListener('pointermove', (e) => {
      if (S.joy.pointerId !== e.pointerId) return;
      e.preventDefault();
      update(e);
    });
    base.addEventListener('pointerup', release);
    base.addEventListener('pointercancel', release);
    base.addEventListener('lostpointercapture', release);
    base.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  // =========================================================================
  // Movimento local — estado do jogador e bombas previstas
  // deactivate/snap/adopt/syncLocal, reconciliação de bombas e localBombStatus.
  // =========================================================================
  // =========================================================================
  // Movimento client-side do jogador local (contínuo, por pixel)
  // O cliente simula a posição a 60 fps com caixa de colisão (paredes, tijolos,
  // bombas) e envia (x, y) ao servidor, que valida e distribui aos demais.
  // =========================================================================
  function deactivateLocal() {
    const L = S.local;
    L.active = false;
    L.id = null;
    L.round = -1;
    L.moving = false;
    L.sentValid = false;
    L.history.length = 0;
    L.tapX = 0;
    L.tapY = 0;
    L.tapUntil = 0;
    L.lastMoveKind = 0;
    L.lastVecX = 0;
    L.lastVecY = 0;
    L.char = '';
    L.lastBumpAt = 0;
    L.tp = 0;
    L.bombs.length = 0;
  }

  // Adota na hora uma posição autoritativa do servidor (teleporte da Maga):
  // descarta o histórico antigo para o próximo 'move' partir da casa nova.
  function snapLocalTo(x, y, dir) {
    const L = S.local;
    if (!L.active) return;
    if (Number.isFinite(x)) L.x = x;
    if (Number.isFinite(y)) L.y = y;
    L.sentValid = false;
    L.sentX = L.x;
    L.sentY = L.y;
    L.history.length = 0;
    L.tapX = 0;
    L.tapY = 0;
    L.tapUntil = 0;
    L.lastMoveKind = 0;
    L.lastVecX = 0;
    L.lastVecY = 0;
    L.lastBumpAt = 0;
    L.moving = false;
    if (dir >= 1 && dir <= 4) L.dir = dir;
  }

  function adoptLocal(me, round) {
    const L = S.local;
    L.active = true;
    L.id = me.id;
    L.round = round;
    L.x = Number.isFinite(me.x) ? me.x : (me.cx + 0.5) * TILE;
    L.y = Number.isFinite(me.y) ? me.y : (me.cy + 0.5) * TILE;
    L.stepMs = me.step || STEP_BASE;
    L.dir = me.dir || 0;
    L.sentValid = true;
    L.sentX = L.x;
    L.sentY = L.y;
    L.history.length = 0;
    L.tapX = 0;
    L.tapY = 0;
    L.tapUntil = 0;
    L.moving = false;
    L.walk = 0;
    L.lastMoveKind = 0;
    L.lastVecX = 0;
    L.lastVecY = 0;
    L.char = me.char || '';
    L.lastBumpAt = 0;
    L.tp = me.tp || 0;
    L.bombs.length = 0;
  }

  // Reconcilia a simulação local com o snapshot do servidor: quando o servidor
  // já processou o nosso último seq, confere se a posição aceita bate com a que
  // simulamos; se não (movimento recusado/corrigido), volta para a dele.
  function syncLocal(snap) {
    const L = S.local;
    const me = S.you ? snap.players.find((p) => p.id === S.you.id) : null;
    if (!me || snap.phase !== 'playing' || !me.inRound || !me.alive) {
      if (L.active) deactivateLocal();
      return;
    }
    if (!L.active || L.id !== me.id || L.round !== snap.round) {
      adoptLocal(me, snap.round);
      return;
    }
    if (me.step && me.step !== L.stepMs) L.stepMs = me.step;
    if (me.char) L.char = me.char;
    // v1.4.1: Salto Arcano — quando o epoch de teleporte muda, a simulação local
    // larga a posição antiga e passa a desenhar/andar da casa nova na hora.
    if (me.tp !== undefined && me.tp !== (L.tp || 0)) {
      L.tp = me.tp;
      snapLocalTo(me.x, me.y, me.dir);
    }
    // v1.9: durante a Rajada de Vento o servidor empurra e o cliente prevê o
    // mesmo empurrão; a diferença de fase entre os ticks (até ~1 tick de
    // rajada) é tolerada para não haver puxão a cada snapshot. Diferenças
    // maiores (bloqueio por bomba, aba oculta, correção) continuam recolocando
    // o jogador na posição autoritativa.
    const gustNow = localGust(snap, performance.now());
    const gustTol = gustNow ? gustNow.g.speed * 70 : 0;
    const tol = 1.25 + gustTol;
    const ack = me.seq || 0;
    if (ack > 0 && ack <= L.seq) {
      const h = L.history.find((e) => e.seq === ack);
      if (h && Math.hypot(h.x - me.x, h.y - me.y) > tol) {
        // O servidor recusou/corrigiu (parede, tijolo, bomba, velocidade...).
        L.x = me.x;
        L.y = me.y;
        L.sentValid = false;
        L.tapX = 0;
        L.tapY = 0;
        L.tapUntil = 0;
      }
      if (ack >= L.seq) L.history.length = 0;
      else L.history = L.history.filter((e) => e.seq > ack);
    } else if (gustNow && Math.hypot(L.x - me.x, L.y - me.y) > tol) {
      // Sem histórico (parado): se a rajada/autoridade deixou o local longe do
      // servidor (ex.: aba oculta), adota a posição autoritativa.
      L.x = me.x;
      L.y = me.y;
      L.sentValid = false;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
    }
  }

  // Confere se a bomba prevista localmente é a mesma que o servidor confirmou:
  // pelo req (ecoado no snapshot) ou, sem req, pela casa e pelo dono.
  function isSamePredictedBomb(lb, sb, ownerId) {
    if (!sb || sb.owner !== ownerId) return false;
    if (lb.req != null && sb.req != null) return lb.req === sb.req;
    return sb.x === lb.x && sb.y === lb.y;
  }

  // As bombas previstas só existem para antecipar a experiência local (render,
  // som e cooldown). O snapshot do servidor é quem confirma e quem remove
  // (explosão, fechamento da arena etc.); uma recusa chega em bombDenied.
  function reconcileLocalBombs(snap, now, deniedReq) {
    const L = S.local;
    let changed = false;
    if (deniedReq != null) {
      const before = L.bombs.length;
      L.bombs = L.bombs.filter((b) => b.req !== deniedReq);
      if (L.bombs.length !== before) changed = true;
    }
    if (!L.bombs.length) {
      if (changed) bombUi.lastSig = '';
      return;
    }
    if (!L.active || !snap || !Array.isArray(snap.bombs)) {
      L.bombs.length = 0;
      bombUi.lastSig = '';
      return;
    }
    const serverBombs = snap.bombs;
    for (let i = L.bombs.length - 1; i >= 0; i--) {
      const lb = L.bombs[i];
      let sb = null;
      for (let j = 0; j < serverBombs.length; j++) {
        if (isSamePredictedBomb(lb, serverBombs[j], L.id)) {
          sb = serverBombs[j];
          break;
        }
      }
      // v1.9: bomba segurada na mira ou em voo é transitória e o instante do
      // arremesso (pavio mínimo de 1 s) é do servidor — tira a previsão local
      // e usa o snapshot como fonte única de tempo/posição.
      if (sb && (sb.held || sb.flying)) {
        L.bombs.splice(i, 1);
        changed = true;
        continue;
      }
      if (lb.state === 'confirmed') {
        if (!sb) {
          // Explodiu (ou foi fechada pela arena): o snapshot manda.
          L.bombs.splice(i, 1);
          changed = true;
        } else if (
          lb.x !== sb.x || lb.y !== sb.y || lb.range !== sb.range || lb.kind !== (sb.kind || 'default') ||
          (Number.isFinite(sb.ex) && lb.ex !== sb.ex) || (Number.isFinite(sb.ey) && lb.ey !== sb.ey)
        ) {
          lb.x = sb.x;
          lb.y = sb.y;
          if (Number.isFinite(sb.ex)) lb.ex = sb.ex;
          if (Number.isFinite(sb.ey)) lb.ey = sb.ey;
          lb.range = sb.range;
          lb.kind = sb.kind || lb.kind || 'default';
          lb.char = sb.char || lb.char || 'robo';
          changed = true;
        }
      } else if (sb) {
        lb.state = 'confirmed';
        lb.x = sb.x;
        lb.y = sb.y;
        if (Number.isFinite(sb.ex)) lb.ex = sb.ex;
        if (Number.isFinite(sb.ey)) lb.ey = sb.ey;
        lb.range = sb.range;
        lb.kind = sb.kind || lb.kind || 'default';
        lb.char = sb.char || lb.char || 'robo';
        changed = true;
      } else if (now - lb.placedAt > 8000) {
        // Sem confirmação nem recusa (rede muito ruim): desiste da previsão.
        L.bombs.splice(i, 1);
        changed = true;
      }
    }
    if (changed) bombUi.lastSig = '';
  }

  // Lista única de bombas para desenhar e calcular o cooldown: as do snapshot
  // (com o tempo andando entre snapshots) mais as previstas ainda não confirmadas.
  // Nas bombas que este cliente plantou, usa o relógio local para o cooldown e o
  // desenho não "pularem para trás" quando o snapshot de confirmação chega.
  function mergeBombsForLocal(snap, now) {
    const L = S.local;
    const local = L.active && L.bombs.length ? L.bombs : [];
    const used = new Set();
    const out = [];
    const elapsed = Math.max(0, now - S.snapAt);
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const sb = list[i];
      const frozenLeft = Math.max(0, (sb.frozenLeft != null ? sb.frozenLeft : sb.left || 0) - elapsed);
      let lb = null;
      if (sb.owner === L.id && local.length) {
        for (let j = 0; j < local.length; j++) {
          const cand = local[j];
          if (used.has(cand)) continue;
          if (isSamePredictedBomb(cand, sb, L.id)) {
            lb = cand;
            break;
          }
        }
      }
      if (lb) {
        used.add(lb);
        const snapTimed = !!sb.frozen || !!sb.held || !!sb.flying;
        out.push({
          ...sb,
          owner: sb.owner, range: sb.range, mine: true,
          // Bomba congelada/segurada/em voo segue o relógio do servidor.
          left: snapTimed ? Math.max(0, sb.left - elapsed) : Math.max(0, (lb.explodeAt || 0) - now),
          frozen: !!sb.frozen && frozenLeft > 0, frozenLeft,
          predicted: !snapTimed, pending: false,
        });
      } else {
        out.push({
          ...sb,
          owner: sb.owner, range: sb.range, mine: sb.owner === L.id,
          left: Math.max(0, sb.left - elapsed),
          frozen: !!sb.frozen && frozenLeft > 0, frozenLeft,
          predicted: false, pending: false,
        });
      }
    }
    for (let j = 0; j < local.length; j++) {
      const lb = local[j];
      if (used.has(lb) || lb.state !== 'pending') continue;
      out.push({
        x: lb.x, y: lb.y,
        ex: Number.isFinite(lb.ex) ? lb.ex : (lb.x + 0.5) * TILE,
        ey: Number.isFinite(lb.ey) ? lb.ey : (lb.y + 0.5) * TILE,
        owner: L.id, range: lb.range, mine: true,
        left: Math.max(0, lb.explodeAt - now), fuseMs: lb.fuseMs || FUSE_MS,
        kind: lb.kind || 'default', char: lb.char || 'robo',
        frozen: false, frozenLeft: 0, predicted: true, pending: true,
      });
    }
    return out;
  }

  // Bombas prontas e recarga no modelo v1.4.0:
  // - 1 bomba padrão que recarrega quando explode;
  // - estoque de bombas extras (+bomba), que não recarrega e só é usado
  //   enquanto a padrão está em campo (recarregando).
  // As previstas ainda pendentes descontam do total para não plantar além do
  // limite antes do snapshot chegar.
  function localBombStatus(snap, me, now) {
    const bombs = mergeBombsForLocal(snap, now);
    const baseExtra = me.extra != null ? Math.max(0, me.extra | 0) : Math.max(0, (me.bombs || 1) - 1);
    const baseDefault = me.activeDefault != null ? Math.max(0, me.activeDefault | 0) : Math.min(1, me.active || 0);
    let pendingDefault = 0;
    let pendingNuke = 0;
    let pendingExtra = 0;
    if (S.local.active) {
      for (let i = 0; i < S.local.bombs.length; i++) {
        const lb = S.local.bombs[i];
        if (lb.state !== 'pending') continue;
        if (lb.kind === 'extra') {
          pendingExtra++;
        } else {
          pendingDefault++;
          if (lb.kind === 'nuke') pendingNuke++;
        }
      }
    }
    const activeDefault = baseDefault + pendingDefault;
    // v1.9: CD de plantar travado pelo arremesso do Lançador (servidor manda
    // `plantLockLeft`): fica em 100% durante o voo e, quando a bomba cai no
    // chão, começa a andar do 100% ao 0% no pavio normal — não dá para plantar
    // nada (nem extra/NUKE) até zerar.
    const lockElapsed = Math.max(0, now - (Number.isFinite(S.snapAt) ? S.snapAt : now));
    const lockLeft = Math.max(0, (Number(me.plantLockLeft) || 0) - lockElapsed);
    const locked = lockLeft > 0;
    const extraLeft = locked ? 0 : Math.max(0, baseExtra - pendingExtra);
    const defaultReady = !locked && activeDefault < 1 ? 1 : 0;
    const ready = defaultReady + extraLeft;
    let remaining = null;
    let remainingFuseMs = FUSE_MS;
    let thrownLock = false;
    if (locked) {
      thrownLock = true;
      remaining = lockLeft;
      remainingFuseMs = FUSE_MS;
    } else if (ready === 0) {
      // Sem nada pronto: a padrão está em campo e o estoque extra acabou.
      // A recarga termina quando a bomba PADRÃO explode (extras não contam).
      for (let i = 0; i < bombs.length; i++) {
        const b = bombs[i];
        const ownsCd = b.mine && b.kind !== 'extra';
        if (!ownsCd) continue;
        const fuseMs = Number.isFinite(b.fuseMs) && b.fuseMs > 0 ? b.fuseMs : FUSE_MS;
        const leftMs = b.left;
        if (remaining == null || leftMs < remaining) {
          remaining = leftMs;
          remainingFuseMs = fuseMs;
        }
      }
      if (remaining == null) remaining = 0;
    }
    return { ready, cooling: ready === 0, remaining, remainingFuseMs, thrownLock, bombs, extraLeft, defaultReady, pendingNuke };
  }

  // v1.9: a bomba prevista localmente cujo snapshot já está na mão de um
  // Lançador ou em voo não ocupa mais o chão (o servidor também a ignora).
  function localBombIsHeldOrFlying(snap, lb) {
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const sb = list[i];
      if (!sb.held && !sb.flying) continue;
      if (lb.req != null && sb.req != null) {
        if (lb.req === sb.req && sb.owner === S.local.id) return true;
      } else if (sb.owner === S.local.id && sb.x === lb.x && sb.y === lb.y) {
        return true;
      }
    }
    return false;
  }

  // `ignoreNuke`: a NUKE não tem caixa de colisão (o servidor usa solidBombAt)
  // — para o andar/colisão local ela é ignorada; para plantio/mira continua
  // contando como bomba na casa.
  function bombAtLocal(snap, cx, cy, ignoreNuke) {
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      // v1.9: bomba na mão do Lançador ou em voo não ocupa o chão.
      if (b.held || b.flying) continue;
      if (ignoreNuke && b.kind === 'nuke') continue;
      if (b.x === cx && b.y === cy) return true;
    }
    const L = S.local;
    if (L.active) {
      for (let i = 0; i < L.bombs.length; i++) {
        const b = L.bombs[i];
        if (ignoreNuke && b.kind === 'nuke') continue;
        if (b.x === cx && b.y === cy && !localBombIsHeldOrFlying(snap, b)) return true;
      }
    }
    return false;
  }

  function boxCells(x, y) {
    return {
      l: Math.floor((x - HALF) / TILE),
      r: Math.floor((x + HALF - 0.001) / TILE),
      t: Math.floor((y - HALF) / TILE),
      b: Math.floor((y + HALF - 0.001) / TILE),
    };
  }

  // Bombas que a caixa do jogador já ocupa na posição atual: podem ser deixadas
  // (a bomba plantada sob ele), mas não bloqueiam a saída.
  function bombsOverlappingLocal(snap, x, y) {
    const out = new Set();
    const c = boxCells(x, y);
    const add = (b) => {
      // v1.9: bomba na mão / em voo não bloqueia o chão.
      if (b.held || b.flying) return;
      if (b.x >= c.l && b.x <= c.r && b.y >= c.t && b.y <= c.b) out.add(b.x + ',' + b.y);
    };
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) add(list[i]);
    const L = S.local;
    if (L.active) {
      for (let i = 0; i < L.bombs.length; i++) {
        if (!localBombIsHeldOrFlying(snap, L.bombs[i])) add(L.bombs[i]);
      }
    }
    return out;
  }

  // A bomba numa casa que a caixa já ocupava só é ignorada enquanto o passo não
  // aproxima o centro do jogador dessa casa: dá para sair da bomba plantada sob
  // os pés, mas não voltar para dentro dela encostando a caixa na fronteira.
  // =========================================================================
  // Movimento local — colisão, passo, quinas e vento
  // bombEscapeAllowed, canOccupyLocal, flushMoveBend, corner rules, stepLocal, frozenBombBlocking, localGust.
  // =========================================================================
  function bombEscapeAllowed(fromX, fromY, x, y, bx, by) {
    const x0 = bx * TILE, x1 = x0 + TILE, y0 = by * TILE, y1 = y0 + TILE;
    const dist = (px, py) => Math.max(0, x0 - px, px - x1) + Math.max(0, y0 - py, py - y1);
    return dist(x, y) >= dist(fromX, fromY) - 1e-9;
  }
  // A caixa do jogador só pode ocupar casas livres (paredes/tijolos bloqueiam) e
  // sem bombas, exceto as já ignoradas (a bomba de onde ele está saindo).
  function canOccupyLocal(snap, x, y, ignore, fromX, fromY) {
    if (x < HALF || y < HALF || x > W - HALF || y > H - HALF) return false;
    const c = boxCells(x, y);
    for (let cy = c.t; cy <= c.b; cy++) {
      for (let cx = c.l; cx <= c.r; cx++) {
        if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return false;
        if (snap.map.charCodeAt(cy * COLS + cx) !== 48) return false; // '0' = casa livre
        if (bombAtLocal(snap, cx, cy, true) &&
          !(ignore.has(cx + ',' + cy) && bombEscapeAllowed(fromX, fromY, x, y, cx, cy))) return false;
      }
    }
    return true;
  }

  // O servidor confere o trajeto em linha reta entre dois relatos. Quando o
  // caminho faz uma curva (deslizar na parede e depois voltar à diagonal, ou
  // trocar de direção), avisamos a posição da curva antes de seguir para que a
  // reta conferida pelo servidor não corte o canto.
  function flushMoveBend(L) {
    if (!L.sentValid) return;
    if (Math.abs(L.x - L.sentX) <= 0.01 && Math.abs(L.y - L.sentY) <= 0.01) return;
    sendLocalMove(true);
  }

  // v1.4.2: contorno de quina. Quando o vetor pedido está bloqueado de frente
  // e nenhum eixo livre permite deslizar, procura um pequeno deslocamento
  // perpendicular que abra caminho para o eixo bloqueado; se existir, anda
  // nessa direção perpendicular até contornar o obstáculo. É isso que deixa o
  // jogador "mudar de direção e continuar andando" ao bater de quina numa
  // parede/tijolo/bomba, sem atravessar nada.
  // v1.5.1: o contorno vale para qualquer borda de bloco do mapa (não só perto
  // da borda da arena) e sonda pixel a pixel, então nem um desalinhamento de
  // 1 px deixa o jogador preso. A única exceção é a bomba congelada pelo Toque
  // Congelante, que continua sendo um obstáculo "de frente" (o Boneco de Neve
  // empurra, os demais param) — ninguém contorna a bomba congelada automaticamente.
  // Ajuste: só ativa quando o jogador está na quininha do bloco, faltando
  // pouco para desviar: a folga perpendicular necessária precisa ser de até
  // 20 px no teclado (cerca de 0,4 casa) e de apenas 6 px no joystick do
  // celular, então o desvio só completa a quina quando o canto do bloco já
  // está logo ali. De frente no bloco (folga maior), o jogador para em vez de
  // deslizar sozinho até a quina.
  function cornerBlockedByFrozenBomb(snap, x, y, vx, vy) {
    const ax = Math.abs(vx);
    const ay = Math.abs(vy);
    const horizontal = ax >= ay;
    const lead = TILE * 0.5 + 2;
    const px = x + (horizontal ? (vx >= 0 ? lead : -lead) : 0);
    const py = y + (!horizontal ? (vy >= 0 ? lead : -lead) : 0);
    const c = boxCells(px, py);
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.frozen) continue;
      if (b.x >= c.l && b.x <= c.r && b.y >= c.t && b.y <= c.b) return true;
    }
    return false;
  }
  function cornerSlideLocal(snap, x, y, vx, vy, s, ignore) {
    if (cornerBlockedByFrozenBomb(snap, x, y, vx, vy)) return null;
    const ax = Math.abs(vx);
    const ay = Math.abs(vy);
    const horizontal = ax >= ay;
    const maxProbe = S.touchPointers && S.touchPointers.has('joy') ? CORNER_SLIDE_MAX_TOUCH : CORNER_SLIDE_MAX;
    const probeStep = 1;
    let best = null;
    if (horizontal) {
      const signD = vx >= 0 ? 1 : -1;
      const dx = signD * s;
      if (canOccupyLocal(snap, x + dx, y, ignore, x, y)) return null; // não está bloqueado nesse eixo
      const pref = Math.abs(vy) > 0.05 ? (vy > 0 ? 1 : -1) : 0;
      for (const sign of [1, -1]) {
        let need = -1;
        let free = true;
        for (let d = probeStep; d <= maxProbe; d += probeStep) {
          if (!canOccupyLocal(snap, x, y + sign * d, ignore, x, y)) { free = false; break; }
          if (canOccupyLocal(snap, x + dx, y + sign * d, ignore, x, y)) { need = d; break; }
        }
        if (!free || need < 0) continue;
        const score = need - (sign === pref ? 0.5 : 0);
        if (!best || score < best.score) best = { sign, need, score };
      }
      if (!best) return null;
      const ny = y + best.sign * Math.min(s, best.need);
      return canOccupyLocal(snap, x, ny, ignore, x, y) ? { x, y: ny } : null;
    }
    const signD = vy >= 0 ? 1 : -1;
    const dy = signD * s;
    if (canOccupyLocal(snap, x, y + dy, ignore, x, y)) return null;
    const pref = Math.abs(vx) > 0.05 ? (vx > 0 ? 1 : -1) : 0;
    for (const sign of [1, -1]) {
      let need = -1;
      let free = true;
      for (let d = probeStep; d <= maxProbe; d += probeStep) {
        if (!canOccupyLocal(snap, x + sign * d, y, ignore, x, y)) { free = false; break; }
        if (canOccupyLocal(snap, x + sign * d, y + dy, ignore, x, y)) { need = d; break; }
      }
      if (!free || need < 0) continue;
      const score = need - (sign === pref ? 0.5 : 0);
      if (!best || score < best.score) best = { sign, need, score };
    }
    if (!best) return null;
    const nx = x + best.sign * Math.min(s, best.need);
    return canOccupyLocal(snap, nx, y, ignore, x, y) ? { x: nx, y } : null;
  }

  // Move a simulação local no vetor unitário (vx, vy) por até `dist` px, em
  // micro-passos. Aceita qualquer ângulo (teclado em 8 direções ou joystick
  // analógico contínuo); a diagonal do teclado é normalizada (mesma velocidade).
  // Se um obstáculo bloquear o caminho, desliza no(s) eixo(s) livre(s) na
  // direção do vetor pedido e, se estiver de frente para uma quina, contorna
  // pelo lado livre mais próximo — sempre validando colisão a cada micro-passo,
  // então nunca atravessa paredes, tijolos ou bombas.
  // Retorna quantos px foram realmente andados.
  function stepLocal(snap, L, vx, vy, dist) {
    if (!vx && !vy) return 0;
    let remaining = dist;
    let movedTotal = 0;
    let guard = 0;
    while (remaining > 0.0001 && guard++ < 96) {
      const s = Math.min(remaining, 1.5);
      remaining -= s;
      const ignore = bombsOverlappingLocal(snap, L.x, L.y);
      const dx = vx * s;
      const dy = vy * s;
      let kind = 0;
      let nx = L.x;
      let ny = L.y;
      let moved = 0;
      // 1) anda no vetor pedido (reto, diagonal ou ângulo do joystick)
      if (canOccupyLocal(snap, L.x + dx, L.y + dy, ignore, L.x, L.y)) {
        kind = 1;
        nx = L.x + dx;
        ny = L.y + dy;
        moved = s;
      } else if (isFreezeChar(L.char) && frozenBombBlocking(snap, L, vx, vy)) {
        // Personagem de congelamento (ability.kind === 'freeze') encostado numa
        // bomba congelada e empurrando contra ela: para de frente e empurra
        // (não desliza nem contorna a bomba).
        break;
      } else {
        // 2) desliza nos eixos livres (projeta o vetor na superfície)
        let movedX = false;
        let movedY = false;
        if (Math.abs(dx) > 0.0001 && canOccupyLocal(snap, L.x + dx, L.y, ignore, L.x, L.y)) {
          nx = L.x + dx;
          movedX = true;
        }
        if (Math.abs(dy) > 0.0001 && canOccupyLocal(snap, nx, L.y + dy, ignore, L.x, L.y)) {
          ny = L.y + dy;
          movedY = true;
        }
        if (movedX || movedY) {
          kind = 2;
          moved = (movedX ? s * Math.abs(vx) : 0) + (movedY ? s * Math.abs(vy) : 0);
        } else {
          // 3) bloqueado de frente numa quina: contorna pelo lado que abre
          // caminho mais perto (continua andando, sem atravessar o obstáculo).
          const corner = cornerSlideLocal(snap, L.x, L.y, vx, vy, s, ignore);
          if (corner) {
            kind = 3;
            nx = corner.x;
            ny = corner.y;
            moved = s;
          }
        }
      }
      if (!kind) break;
      if (L.lastMoveKind && kind !== L.lastMoveKind) flushMoveBend(L);
      L.lastMoveKind = kind;
      L.x = nx;
      L.y = ny;
      movedTotal += moved;
    }
    return movedTotal;
  }

  // v1.4.2: a bomba congelada só é empurrada quando o Boneco de Neve está
  // literalmente andando contra ela: caixa encostada na casa da bomba e
  // vetor de movimento apontando para essa casa. Parado ao lado/olhando para
  // ela não empurra. Retorna a direção (1-4) do empurrão ou 0.
  // v1.6: mesma geometria do servidor (frozenBombAhead): acha a bomba
  // congelada que a caixa está empurrando pela borda na direção do movimento,
  // mesmo quando o centro do Boneco de Neve está na casa vizinha em diagonal
  // (encostado numa quina da bomba). Antes só olhava a casa do centro + 1.
  function frozenBombBlocking(snap, L, ux, uy) {
    if (!snap || !Array.isArray(snap.bombs)) return 0;
    const dir = facingFromVec({ x: ux, y: uy });
    const dv = DIR_VEC[dir];
    if (!dv) return 0;
    if (dv[0] ? ux * dv[0] < 0.25 : uy * dv[1] < 0.25) return 0;
    const [dx, dy] = dv;
    let reachLo = L.x - HALF;
    let reachHi = L.x + HALF;
    let perpLo = L.y - HALF;
    let perpHi = L.y + HALF;
    if (dx > 0) reachHi += 3.1;
    else if (dx < 0) reachLo -= 3.1;
    else if (dy > 0) perpHi += 3.1;
    else perpLo -= 3.1;
    let best = 0;
    let bestOverlap = 0;
    for (let i = 0; i < snap.bombs.length; i++) {
      const b = snap.bombs[i];
      if (!b.frozen || b.held || b.flying) continue;
      const x0 = b.x * TILE;
      const x1 = x0 + TILE;
      const y0 = b.y * TILE;
      const y1 = y0 + TILE;
      const bx = x0 + TILE / 2;
      const by = y0 + TILE / 2;
      if (dx !== 0 ? dx * (bx - L.x) <= 0.5 : dy * (by - L.y) <= 0.5) continue;
      let along;
      let overlap;
      if (dx !== 0) {
        along = Math.min(reachHi, x1) - Math.max(reachLo, x0);
        overlap = Math.min(L.y + HALF, y1) - Math.max(L.y - HALF, y0);
      } else {
        along = Math.min(perpHi, y1) - Math.max(perpLo, y0);
        overlap = Math.min(L.x + HALF, x1) - Math.max(L.x - HALF, x0);
      }
      if (along > 0.05 && overlap > 0.05 && overlap > bestOverlap) {
        bestOverlap = overlap;
        best = dir;
      }
    }
    return best;
  }

  // v1.9: Rajada de Vento (Campos Gramados). O snapshot traz `event.gust`
  // ({ active, dir, speed, power, left, durationMs, in, ... }); o cliente prevê
  // o mesmo empurrão para a esquerda do servidor (só no eixo x, parando em
  // paredes/tijolos/bombas) para o jogador local não ser "puxado de volta"
  // pela reconciliação.
  function localGust(snap, now) {
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    const g = ev && ev.gust;
    if (!g || !g.active || !(g.speed > 0) || (g.dir != null && g.dir !== -1)) return null;
    const elapsed = Math.max(0, now - S.snapAt);
    const left = (g.left || 0) - elapsed;
    if (left <= 0) return null;
    const dur = g.durationMs || 3000;
    return { g, left, dur, age: Math.max(0, dur - left) };
  }
  // v1.9: nível (0..1) da ventania (rajada_vento.ogg) no instante `now`, lido
  // do snapshot atual (`event.gust.active/left/durationMs/power`): mesma rampa
  // suave do empurrão (gustEnv) e escala pela potência da rajada. É 0 fora de
  // 'playing' (fim de rodada/partida, lobby, menu), com a rajada inativa,
  // depois de `left` ou com a aba oculta. Não depende de prefers-reduced-
  // motion: o modo reduzido só congela o cenário, e o som (aviso de perigo da
  // rajada, como o trovão do Raio) continua tocando igual. Chamado todo quadro
  // pelo loop principal → Sound.setGust().
  function gustAudioTarget(now) {
    if (typeof document !== 'undefined' && document.hidden) return 0;
    const snap = S.snap;
    if (S.screen !== 'game' || !snap || snap.phase !== 'playing') return 0;
    const g = snap.event && snap.event.gust;
    if (!g || !g.active) return 0;
    const elapsed = Math.max(0, now - S.snapAt);
    const rem = (g.left || 0) - elapsed;
    if (rem <= 0) return 0;
    const dur = g.durationMs || 3000;
    const age = Math.max(0, dur - rem);
    const power = Math.max(0, Math.min(1, Number(g.power) || 0));
    return gustEnv(age, dur) * (0.55 + 0.45 * power);
  }
  // Nevasca no Laboratório (lab-blizzard): estado contínuo local no instante
  // `now` (entre snapshots de 20 Hz), combinando o cronograma `event.lab.plan`
  // com `event.elapsedMs` + tempo decorrido desde o último snapshot. Devolve
  // null fora da partida ou em mapas sem o evento. Usado pelo MapFx, pelo
  // overlay de escuridão e pelo áudio da nevasca.
  function labLocalState(now) {
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    const lab = ev && ev.lab;
    if (!lab || !lab.plan) return null;
    const elapsed = Math.max(0, (Number(ev.elapsedMs) || 0) + Math.max(0, now - S.snapAt));
    const st = RULES && typeof RULES.labStateAt === 'function'
      ? RULES.labStateAt(lab.plan, elapsed)
      : { phase: lab.phase || 'idle', darkness: lab.darkness || 0, doorOpen: lab.doorOpen == null ? 1 : lab.doorOpen, blizzard: lab.blizzard || 0 };
    return { lab, plan: lab.plan, st, elapsed };
  }
  // Nível (0..1) do leito de nevasca (nevasca_loop.ogg) no instante `now`:
  // 0 fora da partida/aba oculta, sobe em ~0,7 s no início, fica em 1 durante
  // a escuridão total e desce junto com a volta da luz. Chamado todo quadro
  // pelo loop principal → Sound.setBlizzard().
  function blizzardAudioTarget(now) {
    if (typeof document !== 'undefined' && document.hidden) return 0;
    if (S.screen !== 'game') return 0;
    const ls = labLocalState(now);
    if (!ls) return 0;
    return Math.max(0, Math.min(1, Number(ls.st.blizzard) || 0));
  }
  function applyLocalGust(snap, dtMs, now) {
    const L = S.local;
    const lg = localGust(snap, now);
    if (!lg) return 0;
    // Mesmo envelope suave do servidor (gustEnvelope): o empurrão começa e
    // termina em rampa, sem solavanco.
    const env = gustEnv(lg.age, lg.dur);
    const dist = lg.g.speed * env * Math.min(Math.min(dtMs, 60), lg.left);
    let remaining = dist;
    let moved = 0;
    let guard = 0;
    while (remaining > 0.0001 && guard++ < 96) {
      const s = Math.min(remaining, 1.5);
      remaining -= s;
      const ignore = bombsOverlappingLocal(snap, L.x, L.y);
      const nx = L.x - s;
      if (!canOccupyLocal(snap, nx, L.y, ignore, L.x, L.y)) break;
      L.x = nx;
      moved += s;
    }
    if (moved > 0.01) {
      L.walk += moved;
      // O empurrão é um deslocamento reto: se o jogador estava virando uma
      // quina, avisa a posição da curva antes de voltar a andar com o input.
      if (L.lastMoveKind && L.lastMoveKind !== 2) flushMoveBend(L);
      L.lastMoveKind = 2;
    }
    return moved;
  }
  // =========================================================================
  // Movimento local — atualização por quadro e envio ao servidor
  // updateLocalMovement e sendLocalMove.
  // =========================================================================
  // Avança a simulação local um quadro (dtMs em milissegundos).
  function updateLocalMovement(dtMs, snap, now) {
    const L = S.local;
    if (!L.active || S.screen !== 'game' || !snap || snap.phase !== 'playing') return;
    // Rajada de Vento: empurra o jogador local para a esquerda mesmo parado,
    // paralisado ou segurando o NUKE (o servidor também empurra todos os vivos).
    applyLocalGust(snap, dtMs, now);
    // v1.8: durante o stun do Shock o movimento local para (o servidor ignora
    // as entradas até o stun acabar); depois volta com a lentidão prevista.
    const me = localMe();
    if (localStunned(now)) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    if (me) {
      // Previsão local de velocidade: base × Supercharged × (1 − Shock) × (1 − Atordoamento).
      L.stepMs = localStepMs(me, now);
    }
    // v1.9: jogador mirando um arremesso (aimBombId) fica imóvel (servidor também ignora o movimento).
    // As teclas/joystick segurados continuam em S.keys/S.touchPointers para o
    // movimento retomar no instante em que a mira terminar (sem soltar/reapertar).
    if (me && me.aimBombId) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    // v1.5.2.2: ao segurar o botão para plantar o NUKE, o personagem fica parado.
    if (BombInput.nuke) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    const held = heldVector();
    if (held) {
      // Segurando: movimento contínuo; o buffer de toque não é necessário.
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
    }
    const tap = L.tapUntil && now <= L.tapUntil && (L.tapX || L.tapY) ? { x: L.tapX, y: L.tapY } : null;
    const raw = held || tap;
    if (!raw) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      if (L.tapUntil && now > L.tapUntil) {
        L.tapX = 0;
        L.tapY = 0;
        L.tapUntil = 0;
      }
      return;
    }
    const rawLen = Math.hypot(raw.x, raw.y);
    if (rawLen < 0.0001) {
      L.moving = false;
      return;
    }
    // Intensidade dinâmica: teclado = 1 (velocidade máxima); joystick varia de
    // quase 0 (perto do centro) até 1 (fim do curso) conforme o deslocamento.
    const mag = Math.min(1, raw.mag != null ? raw.mag : rawLen);
    const ux = raw.x / rawLen;
    const uy = raw.y / rawLen;
    const v = TILE / (L.stepMs || STEP_BASE); // px por ms na velocidade máxima
    const dist = v * mag * Math.min(dtMs, 60);
    // Mudou de direção (tecla/joystick): avisa onde a curva começa antes de
    // seguir, para o servidor validar retas. O limiar evita rajadas com o
    // tremor natural do dedo no joystick analógico.
    if (L.lastVecX || L.lastVecY) {
      if (Math.hypot(ux - L.lastVecX, uy - L.lastVecY) > 0.12) flushMoveBend(L);
    }
    L.lastVecX = ux;
    L.lastVecY = uy;
    const moved = stepLocal(snap, L, ux, uy, dist);
    if (moved > 0.02) {
      L.dir = facingFromVec({ x: ux, y: uy });
      L.moving = true;
      L.walk += moved;
      return;
    }
    L.moving = false;
    // Personagem de congelamento: bloqueado por uma bomba congelada e
    // empurrando contra ela → pede o empurrão ao servidor (ele cobra a
    // cadência e desvia para o lado livre quando a bomba está travada numa quina).
    if (isFreezeChar(L.char)) {
      const bdir = frozenBombBlocking(snap, L, ux, uy);
      if (bdir) {
        L.dir = bdir;
        if (now - (L.lastBumpAt || 0) >= BUMP_SEND_MS) {
          L.lastBumpAt = now;
          sendLocalMove(true, true);
        }
        return;
      }
    }
    if (!held) {
      // Toque rápido bloqueado (parede/bomba): consome para não repetir.
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
    }
  }

  // Envia a posição local ao servidor (no máximo a cada ~50 ms; imediato quando
  // forçado, ex.: ao plantar bomba ou pedir o empurrão de uma bomba congelada).
  // Guarda o histórico por seq para reconciliar.
  function sendLocalMove(force, bump) {
    const L = S.local;
    if (!L.active || S.spectator) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const now = performance.now();
    const changed = !L.sentValid || Math.abs(L.x - L.sentX) > 0.01 || Math.abs(L.y - L.sentY) > 0.01;
    if (!force && !bump && !changed) return;
    if (!force && !bump && now - L.lastSendAt < MOVE_SEND_MS) return;
    L.seq += 1;
    L.lastSendAt = now;
    L.sentValid = true;
    L.sentX = L.x;
    L.sentY = L.y;
    L.history.push({ seq: L.seq, x: L.x, y: L.y });
    if (L.history.length > 80) L.history.shift();
    const msg = {
      t: 'move',
      seq: L.seq,
      x: Math.round(L.x * 100) / 100,
      y: Math.round(L.y * 100) / 100,
      dir: L.dir,
    };
    if (bump) msg.bump = 1;
    sendMsg(msg);
  }
  // =========================================================================
  // Efeitos visuais (partículas, anéis, textos flutuantes)
  // =========================================================================
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return [255, 255, 255];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function addParticles(n, x, y, colors, o) {
    const spread = o.spread != null ? o.spread : Math.PI * 2;
    const speedMin = o.speedMin != null ? o.speedMin : 40;
    const speedMax = o.speedMax != null ? o.speedMax : 160;
    const lifeMin = o.lifeMin != null ? o.lifeMin : 0.35;
    const lifeMax = o.lifeMax != null ? o.lifeMax : 0.7;
    const sizeMin = o.sizeMin != null ? o.sizeMin : 3;
    const sizeMax = o.sizeMax != null ? o.sizeMax : 6;
    const jitter = o.jitter != null ? o.jitter : 8;
    for (let i = 0; i < n; i++) {
      const a = o.angle != null ? o.angle + (Math.random() - 0.5) * spread : Math.random() * Math.PI * 2;
      const sp = speedMin + Math.random() * (speedMax - speedMin);
      S.particles.push({
        x: x + (Math.random() - 0.5) * jitter,
        y: y + (Math.random() - 0.5) * jitter,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - (o.up || 0),
        g: o.gravity != null ? o.gravity : 520,
        life: 0,
        maxLife: lifeMin + Math.random() * (lifeMax - lifeMin),
        size: sizeMin + Math.random() * (sizeMax - sizeMin),
        color: colors[Math.floor(Math.random() * colors.length)],
        shape: o.shape || 'rect',
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 14,
      });
    }
  }

  // Perfis de explosão por personagem (anel, faíscas e partículas extras).
  // `default` cobre o Robô e qualquer personagem novo sem perfil próprio.
  const BOOM_FX_PROFILE = {
    default: {
      ring: '255, 196, 92',
      sparks: ['rgb(255, 226, 150)', 'rgb(255, 165, 60)', 'rgb(255, 110, 40)'],
      extra: [],
    },
    neve: {
      ring: '150, 224, 255',
      sparks: ['rgb(235, 252, 255)', 'rgb(160, 226, 255)', 'rgb(92, 170, 255)'],
      extra: [{
        n: 8, colors: ['#ffffff', '#c9efff', '#7cc8ff'],
        opts: { shape: 'rect', speedMin: 80, speedMax: 230, gravity: 420, lifeMin: 0.3, lifeMax: 0.65, sizeMin: 3, sizeMax: 7, jitter: 14 },
      }],
    },
    maga: {
      ring: '208, 128, 255',
      sparks: ['rgb(255, 220, 255)', 'rgb(218, 130, 255)', 'rgb(142, 74, 255)'],
      extra: [{
        n: 7, colors: ['#f5d0ff', '#c77dff', '#8e4aff'],
        opts: { shape: 'circle', speedMin: 25, speedMax: 150, up: 60, gravity: -70, lifeMin: 0.35, lifeMax: 0.75, sizeMin: 2.5, sizeMax: 5, jitter: 8 },
      }],
    },
    lancador: {
      ring: '255, 214, 72',
      sparks: ['rgb(255, 242, 165)', 'rgb(255, 184, 52)', 'rgb(156, 208, 92)'],
      extra: [
        // Estilhaços/brasas verdes e amarelas + fumaça da granada.
        {
          n: 8, colors: ['#ffe27a', '#ffb23f', '#9ccc65', '#4f7a34'],
          opts: { shape: 'spark', speedMin: 150, speedMax: 380, gravity: 240, lifeMin: 0.22, lifeMax: 0.55, sizeMin: 3, sizeMax: 5.5 },
        },
        {
          n: 5, colors: ['rgba(92, 116, 68, 0.8)', 'rgba(60, 76, 48, 0.7)', 'rgba(214, 200, 146, 0.6)'],
          opts: { shape: 'circle', speedMin: 20, speedMax: 110, up: 55, gravity: -60, lifeMin: 0.4, lifeMax: 0.85, sizeMin: 4, sizeMax: 9, jitter: 12 },
        },
      ],
    },
    revenante: {
      ring: '34, 216, 255',
      sparks: ['rgb(255, 255, 255)', 'rgb(196, 253, 255)', 'rgb(95, 243, 255)', 'rgb(25, 199, 240)'],
      extra: [{
        n: 8, colors: ['#eaffff', '#8ff8ff', '#22d8ff', '#0a6b8c'],
        opts: { shape: 'spark', speedMin: 90, speedMax: 260, gravity: 180, lifeMin: 0.24, lifeMax: 0.55, sizeMin: 2.5, sizeMax: 5.5 },
      }],
    },
  };

  function processFx(snap, now) {
    const fx = snap.fx;
    if (!fx || !fx.length) return;
    let booms = 0;
    let bricks = 0;
    for (const f of fx) {
      const cellCx = (f.x + 0.5) * TILE;
      const cellCy = (f.y + 0.5) * TILE;
      // v2: estouro e queda do NUKE usam o centro exato em px (ex, ey) enviado
      // pelo servidor; os demais efeitos ficam no centro da casa.
      const pxCenter = (f.k === 'boom' || f.k === 'drop') && Number.isFinite(f.ex) && Number.isFinite(f.ey);
      const cx = pxCenter ? f.ex : cellCx;
      const cy = pxCenter ? f.ey : cellCy;
      if (f.k === 'boom') {
        if (booms++ < 3) Sound.boom();
        if (f.kind === 'nuke') {
          // v2: explosão do NUKE — círculo do raio da bomba (2 + 0,25 por
          // carga de +alcance; o servidor manda as casas em chamas) centrado
          // no pixel exato (ex, ey), tremor maior, ondas de choque e destroços.
          const nr = Number(f.range) > 0 ? Number(f.range) : NUKE_RADIUS;
          S.shake = Math.max(S.shake, 17);
          S.rings.push({ x: cx, y: cy, r: 12, maxR: TILE * (nr + 0.55), life: 0, maxLife: 0.62, color: '255, 160, 70', width: 11 });
          S.rings.push({ x: cx, y: cy, r: 6, maxR: TILE * (nr + 0.05), life: 0, maxLife: 0.4, color: '255, 246, 214', width: 7 });
          S.rings.push({ x: cx, y: cy, r: 4, maxR: TILE * (nr + 1.1), life: 0, maxLife: 0.85, color: '255, 96, 52', width: 4.5 });
          addParticles(44, cx, cy, ['#fff8dc', '#ffd23f', '#ff9a2e', '#ff5a2e', '#6f3a24'], {
            shape: 'spark', speedMin: 180, speedMax: 540, gravity: 200, lifeMin: 0.28, lifeMax: 0.8, sizeMin: 3, sizeMax: 6.5,
          });
          addParticles(18, cx, cy, ['rgba(255, 232, 160, 0.85)', 'rgba(255, 160, 70, 0.75)', 'rgba(120, 108, 100, 0.6)'], {
            shape: 'circle', speedMin: 30, speedMax: 170, up: 70, gravity: -80, lifeMin: 0.55, lifeMax: 1.15, sizeMin: 7, sizeMax: 16, jitter: 30,
          });
          S.floaters.push({ x: cx, y: cy - 34, text: 'NUKED!', color: 'rgb(255, 210, 96)', life: 0, maxLife: 1.2 });
        } else {
          S.shake = Math.max(S.shake, 7);
          // Cada personagem tem seu perfil de explosão (anel, faíscas e
          // partículas extras); sem perfil próprio cai no laranja padrão.
          const prof = BOOM_FX_PROFILE[charInfo(f.char).id] || BOOM_FX_PROFILE.default;
          S.rings.push({
            x: cx, y: cy, r: 10, maxR: TILE * (1.35 + (f.range || 1) * 0.5),
            life: 0, maxLife: 0.34, color: prof.ring, width: 7,
          });
          addParticles(14, cx, cy, prof.sparks, {
            shape: 'spark', speedMin: 140, speedMax: 340, gravity: 180, lifeMin: 0.2, lifeMax: 0.45, sizeMin: 3, sizeMax: 5,
          });
          for (const ex of prof.extra || []) addParticles(ex.n, cx, cy, ex.colors, ex.opts);
        }
      } else if (f.k === 'freeze') {
        Sound.synth('freeze');
        S.rings.push({ x: cx, y: cy, r: 8, maxR: TILE * 1.05, life: 0, maxLife: 0.36, color: '150, 224, 255', width: 4 });
        S.floaters.push({ x: cx, y: cy - 16, text: 'CONGELADA!', color: 'rgb(160, 228, 255)', life: 0, maxLife: 0.9 });
        addParticles(14, cx, cy, ['#ffffff', '#c9efff', '#7cc8ff', '#4aa8ff'], {
          shape: 'rect', speedMin: 35, speedMax: 150, up: 50, gravity: -60, lifeMin: 0.3, lifeMax: 0.65, sizeMin: 2.5, sizeMax: 5, jitter: 10,
        });
      } else if (f.k === 'push') {
        Sound.synth('push');
        const tx = ((f.tx != null ? f.tx : f.x) + 0.5) * TILE;
        const ty = ((f.ty != null ? f.ty : f.y) + 0.5) * TILE;
        S.rings.push({ x: cx, y: cy, r: 8, maxR: 24, life: 0, maxLife: 0.26, color: '170, 232, 255', width: 3.5 });
        S.rings.push({ x: tx, y: ty, r: 6, maxR: 20, life: 0, maxLife: 0.28, color: '220, 246, 255', width: 3 });
        addParticles(8, tx, ty, ['#ffffff', '#b9e7ff', '#6fc0ff'], {
          shape: 'spark', speedMin: 30, speedMax: 120, up: 30, gravity: 220, lifeMin: 0.22, lifeMax: 0.42, sizeMin: 2, sizeMax: 4,
        });
      } else if (f.k === 'ability') {
        Sound.synth(f.ability || 'shield');
        const ax = Number.isFinite(f.px) ? f.px : cx;
        const ay = Number.isFinite(f.py) ? f.py : cy;
        S.rings.push({ x: ax, y: ay, r: 10, maxR: TILE * 1.15, life: 0, maxLife: 0.42, color: '120, 226, 255', width: 4 });
        S.rings.push({ x: ax, y: ay, r: 6, maxR: TILE * 0.8, life: 0, maxLife: 0.32, color: '255, 255, 255', width: 2 });
        S.floaters.push({ x: ax, y: ay - 22, text: 'ESCUDO!', color: 'rgb(140, 235, 255)', life: 0, maxLife: 0.8 });
        addParticles(12, ax, ay, ['#d9fbff', '#7fe0ff', '#3fa9ff'], {
          shape: 'circle', speedMin: 30, speedMax: 120, up: 50, gravity: -90, lifeMin: 0.3, lifeMax: 0.65, sizeMin: 2.5, sizeMax: 5,
        });
      } else if (f.k === 'shieldBreak') {
        // v1.4.1: VFX de escudo estilhaçando + som de janela quebrando.
        Sound.shieldBreak();
        const bx = Number.isFinite(f.px) ? f.px : cx;
        const by = Number.isFinite(f.py) ? f.py : cy;
        S.shake = Math.max(S.shake, 4.2);
        S.rings.push({ x: bx, y: by, r: 8, maxR: TILE * 1.3, life: 0, maxLife: 0.34, color: '190, 246, 255', width: 5 });
        S.rings.push({ x: bx, y: by, r: 4, maxR: TILE * 0.9, life: 0, maxLife: 0.26, color: '255, 255, 255', width: 2.5 });
        S.floaters.push({ x: bx, y: by - 26, text: 'ESCUDO ESTILHAÇOU!', color: 'rgb(178, 240, 255)', life: 0, maxLife: 0.95 });
        // Estilhaços de vidro/energia voando para todos os lados (com gravidade).
        addParticles(26, bx, by, ['#f4fdff', '#bdefff', '#7fd8ff', '#4aa8ff', '#d7c4ff'], {
          shape: 'shard', speedMin: 130, speedMax: 380, up: 70, gravity: 560, lifeMin: 0.5, lifeMax: 0.95, sizeMin: 5, sizeMax: 11, jitter: 16, spread: Math.PI * 2,
        });
        addParticles(14, bx, by, ['#ffffff', '#d9fbff', '#8ee4ff'], {
          shape: 'spark', speedMin: 90, speedMax: 300, gravity: 160, lifeMin: 0.22, lifeMax: 0.5, sizeMin: 2.5, sizeMax: 4.5,
        });
      } else if (f.k === 'shieldEnd') {
        // v1.4.1: o Campo de Força esgotou o tempo limite (sumiu sem estilhaçar).
        Sound.shieldEnd();
        const ex = Number.isFinite(f.px) ? f.px : cx;
        const ey = Number.isFinite(f.py) ? f.py : cy;
        S.rings.push({ x: ex, y: ey, r: 26, maxR: 8, life: 0, maxLife: 0.42, color: '140, 226, 255', width: 3.2 });
        S.floaters.push({ x: ex, y: ey - 26, text: 'ESCUDO ACABOU', color: 'rgb(150, 214, 240)', life: 0, maxLife: 0.85 });
        addParticles(10, ex, ey, ['#d9fbff', '#7fe0ff', '#5fb8ee'], {
          shape: 'circle', speedMin: 12, speedMax: 60, up: 34, gravity: -30, lifeMin: 0.35, lifeMax: 0.7, sizeMin: 2, sizeMax: 4, jitter: 22,
        });
      } else if (f.k === 'blink') {
        Sound.synth('blink');
        const fx0 = f.fx != null ? f.fx : cx;
        const fy0 = f.fy != null ? f.fy : cy;
        const bx = Number.isFinite(f.x) ? f.x : cx;
        const by = Number.isFinite(f.y) ? f.y : cy;
        const bdir = f.dir >= 1 && f.dir <= 4 ? f.dir : 2;
        // v1.4.1: VFX do vulto da Maga — silhuetas espectrais ficam para trás
        // no ponto de partida (e pelo caminho) enquanto ela some na chegada.
        for (let gi = 0; gi < 3; gi++) {
          const gt = gi / 3;
          S.blinkGhosts.push({
            x: fx0 + (bx - fx0) * gt, y: fy0 + (by - fy0) * gt, dir: bdir,
            life: 0, maxLife: 0.52 - gi * 0.06, delay: gi * 0.045,
          });
        }
        S.rings.push({ x: fx0, y: fy0, r: 10, maxR: 32, life: 0, maxLife: 0.34, color: '205, 130, 255', width: 4 });
        S.rings.push({ x: bx, y: by, r: 8, maxR: 34, life: 0, maxLife: 0.38, color: '235, 180, 255', width: 4 });
        addParticles(14, fx0, fy0, ['#e9c8ff', '#bd7dff', '#7a45e0'], {
          shape: 'circle', speedMin: 20, speedMax: 130, up: 40, gravity: -60, lifeMin: 0.3, lifeMax: 0.6, sizeMin: 2.5, sizeMax: 5,
        });
        addParticles(14, bx, by, ['#ffffff', '#e9c8ff', '#a76bff'], {
          shape: 'spark', speedMin: 50, speedMax: 190, up: 20, gravity: 60, lifeMin: 0.25, lifeMax: 0.5, sizeMin: 2.5, sizeMax: 4.5,
        });
        // Salto Arcano: posição autoritativa do servidor vale na hora.
        if (f.id && S.you && f.id === S.you.id) {
          if (S.local.active) {
            S.local.tp = f.tp != null ? f.tp : S.local.tp;
            snapLocalTo(bx, by, bdir);
          }
        } else if (f.id && S.remote.has(f.id)) {
          const rr = S.remote.get(f.id);
          rr.x = bx;
          rr.y = by;
        }
      } else if (f.k === 'brick') {
        if (bricks++ < 5) Sound.brick();
        addParticles(10, cx, cy, ['#d67a48', '#b65a2f', '#8f3f1d', '#f0a36b'], {
          speedMin: 60, speedMax: 210, up: 120, gravity: 900, lifeMin: 0.4, lifeMax: 0.8, sizeMin: 4, sizeMax: 8, jitter: 22,
        });
      } else if (f.k === 'pickup') {
        Sound.pickup(f.kind);
        const big = f.kind === 'n';
        const rgb = f.kind === 'f' ? '255, 150, 80' : f.kind === 'b' ? '255, 209, 102' : f.kind === 'n' ? '255, 160, 70' : '96, 190, 255';
        S.rings.push({ x: cx, y: cy, r: 10, maxR: TILE * (big ? 1.25 : 0.95), life: 0, maxLife: big ? 0.52 : 0.42, color: rgb, width: big ? 5 : 4 });
        const label = f.kind === 'f' ? '+ ALCANCE' : f.kind === 'b' ? '+ BOMBA' : f.kind === 'n' ? '+ NUKE' : '+ VELOCIDADE';
        S.floaters.push({ x: cx, y: cy - 12, text: label, color: `rgb(${rgb})`, life: 0, maxLife: 0.95 });
        addParticles(big ? 14 : 8, cx, cy, [`rgb(${rgb})`, '#ffffff'], {
          shape: 'circle', speedMin: 30, speedMax: big ? 170 : 110, gravity: -60, lifeMin: 0.3, lifeMax: 0.6, sizeMin: 2.5, sizeMax: big ? 6 : 5,
        });
      } else if (f.k === 'die') {
        Sound.die();
        const rgb = hexToRgb(f.color || '#ffffff').join(', ');
        const dieCols =
          f.cause === 'wall'
            ? ['#9bb4d8', '#6f86aa', '#d6e2f5', `rgb(${rgb})`]
            : f.cause === 'bolt'
              ? ['#ffffff', '#eef1f6', '#c9d0dc', `rgb(${rgb})`]
              : [`rgb(${rgb})`, `rgba(${rgb}, 0.8)`, '#ffffff'];
        addParticles(24, cx, cy, dieCols, {
          speedMin: 50, speedMax: 240, up: 90, gravity: 520, lifeMin: 0.45, lifeMax: 0.9, sizeMin: 3, sizeMax: 6, jitter: 12,
        });
        S.rings.push({ x: cx, y: cy, r: 10, maxR: TILE * 1.15, life: 0, maxLife: 0.45, color: rgb, width: 5 });
        S.shake = Math.max(S.shake, 4.5);
      } else if (f.k === 'boltStrike') {
        // v1.8: Raio da Arena Voltaica — impacto 100% branco/prateado: o
        // desenho (chegada em 3 quadros + explosão de raios na cruz) roda em
        // drawBoltFx, acima do tabuleiro; aqui ficam som, tremor e faíscas.
        // Nada é destruído; a casa alvo é letal para não-Robôs e para o Robô
        // durante o CD para receber raio. O raio é sempre em cruz (não há mais
        // raio fraco; `f.weak` é ignorado).
        // Som: estalo seco do raio na hora, trovão ~100 ms depois e a gema
        // (arquivos em public/assets/audio; ver Sound.boltStrike).
        Sound.boltStrike();
        S.shake = Math.max(S.shake, 7.5);
        if (typeof MapFx !== 'undefined' && MapFx.strike) MapFx.strike(now);
        const cells = Array.isArray(f.cells) && f.cells.length ? f.cells : [{ x: f.x, y: f.y }];
        S.boltFx.push({
          x: f.x, y: f.y, cells,
          robotHit: !!f.robotHit, weak: false,
          potency: Number.isFinite(f.potency) ? f.potency : 0,
          at: now,
        });
        const tx = cx;
        const ty = cy;
        // Clarão/anel branco no alvo (a cruz inteira ganha faíscas no impacto).
        S.rings.push({ x: tx, y: ty, r: 6, maxR: TILE * 1.55, life: 0, maxLife: 0.42, color: '255, 255, 255', width: 5 });
        S.rings.push({ x: tx, y: ty, r: 4, maxR: TILE * 1.05, life: 0, maxLife: 0.3, color: '214, 220, 230', width: 2.2 });
        addParticles(22, tx, ty, ['#ffffff', '#f2f4f8', '#d6dbe4', '#b9c1cd'], {
          shape: 'spark', speedMin: 60, speedMax: 320, up: 40, gravity: 190, lifeMin: 0.24, lifeMax: 0.6, sizeMin: 2, sizeMax: 4.6, jitter: 10,
        });
        for (let i = 0; i < cells.length; i++) {
          const c = cells[i];
          if (c.x === f.x && c.y === f.y) continue;
          const sx = (c.x + 0.5) * TILE;
          const sy = (c.y + 0.5) * TILE;
          S.rings.push({ x: sx, y: sy, r: 5, maxR: TILE * 0.7, life: 0, maxLife: 0.34, color: '235, 238, 244', width: 2.4 });
          addParticles(6, sx, sy, ['#ffffff', '#e4e8ef', '#c6ccd6'], {
            shape: 'spark', speedMin: 40, speedMax: 170, up: 30, gravity: 180, lifeMin: 0.2, lifeMax: 0.46, sizeMin: 1.8, sizeMax: 4, jitter: 12,
          });
        }
      } else if (f.k === 'gustStart') {
        // Rajada de Vento (Campos Gramados): assoprão sintetizado no início de
        // cada rajada; o empurrão/visual do cenário já roda no MapFx e no
        // localGust — aqui a rajada e a borboleta ladra convivem sem depender
        // de `event.kind` (cada fx é tratado pelo seu `k`).
        Sound.synth('gust');
      } else if (f.k === 'labArrive') {
        // Nevasca chegando (2 s antes do evento): rajada de vento subindo,
        // emenda no leito contínuo (o nível sobe por blizzardAudioTarget) e
        // leve tremor de aproximação.
        Sound.labArrive();
        S.shake = Math.max(S.shake, 1.1);
      } else if (f.k === 'labStart') {
        // Nevasca no Laboratório: porta blindada leste fechando (o leito da
        // nevasca sobe pelo blizzardAudioTarget) + leve tremor.
        Sound.labDoor();
        S.shake = Math.max(S.shake, 2.4);
      } else if (f.k === 'labPowerDown') {
        // Apagão total do laboratório (zumbido descendente + relés).
        Sound.labPowerDown();
        S.shake = Math.max(S.shake, 1.4);
      } else if (f.k === 'labPowerRestore') {
        // Energia voltando e porta reabrindo.
        Sound.labPowerRestore();
      } else if (f.k === 'labEnd') {
        // Fim do evento: o estado contínuo já voltou ao normal (sem som extra).
      } else if (f.k === 'thiefSteal') {
        Sound.synth('thiefSteal');
      } else if (f.k === 'thiefDrop') {
        Sound.synth('thiefDrop');
      } else if (f.k === 'thiefDie') {
        Sound.synth('thiefDie');
      } else if (f.k === 'shrink') {
        Sound.seal();
        S.shake = Math.max(S.shake, 3);
        const cells = f.cells || [];
        for (let i = 0; i < cells.length; i++) {
          const sx = (cells[i][0] + 0.5) * TILE;
          const sy = (cells[i][1] + 0.5) * TILE;
          addParticles(4, sx, sy, ['#8ea6cc', '#5f7396', '#d7e2f5'], {
            speedMin: 25, speedMax: 120, up: 60, gravity: 700, lifeMin: 0.35, lifeMax: 0.65, sizeMin: 3, sizeMax: 6, jitter: 30,
          });
        }
      } else if (f.k === 'burn') {
        Sound.burn();
        addParticles(6, cx, cy, ['rgba(130, 140, 160, 0.8)', 'rgba(85, 95, 115, 0.7)'], {
          shape: 'circle', speedMin: 15, speedMax: 50, up: 40, gravity: -70, lifeMin: 0.35, lifeMax: 0.6, sizeMin: 4, sizeMax: 8,
        });
      } else if (f.k === 'drop') {
        // A própria bomba prevista já tocou o som/anel no instante do toque.
        const minePredicted = f.req != null && S.local.active && S.local.bombs.some((b) => b.req === f.req);
        if (!minePredicted) {
          if (f.kind === 'nuke') Sound.synth('blink');
          Sound.drop();
          S.rings.push({
            x: cx, y: cy + 10, r: 6, maxR: f.kind === 'nuke' ? 28 : 20, life: 0, maxLife: 0.22,
            color: f.kind === 'nuke' ? '255, 170, 70' : '200, 210, 235', width: f.kind === 'nuke' ? 3 : 2.5,
          });
        }
      } else if (f.k === 'throwGrab') {
        // v1.9: Lançador pega a bomba do chão.
        Sound.synth('throwGrab');
        S.rings.push({ x: cx, y: cy, r: 10, maxR: 30, life: 0, maxLife: 0.3, color: '255, 206, 92', width: 3.5 });
        addParticles(8, cx, cy, ['#ffd166', '#ff9a2e', '#ffe9b0'], {
          shape: 'spark', speedMin: 40, speedMax: 150, up: 40, gravity: 220, lifeMin: 0.2, lifeMax: 0.4, sizeMin: 2, sizeMax: 4,
        });
      } else if (f.k === 'throw') {
        // v1.9: arremesso confirmado — whoosh e riscos na origem; o corpo em voo
        // é desenhado pelo próprio snapshot (bomb.flying).
        Sound.synth('throwFly');
        const ox = Number.isFinite(f.fx) ? f.fx : cx;
        const oy = Number.isFinite(f.fy) ? f.fy : cy;
        S.rings.push({ x: ox, y: oy, r: 8, maxR: 34, life: 0, maxLife: 0.26, color: '255, 190, 80', width: 3.2 });
        S.rings.push({ x: cx, y: cy, r: 6, maxR: 26, life: 0, maxLife: 0.3, color: '255, 96, 70', width: 2.6 });
        addParticles(10, ox, oy, ['#ffe29a', '#ffb347', '#ff7a45'], {
          shape: 'spark', speedMin: 50, speedMax: 180, up: 30, gravity: 120, lifeMin: 0.18, lifeMax: 0.38, sizeMin: 2, sizeMax: 4,
        });
      } else if (f.k === 'throwLand') {
        // v1.9: bomba arremessada pousa e vira bomba comum no chão.
        Sound.synth('throwLand');
        const lx = Number.isFinite(f.ex) ? f.ex : cx;
        const ly = Number.isFinite(f.ey) ? f.ey : cy;
        S.rings.push({ x: lx, y: ly + 8, r: 8, maxR: 28, life: 0, maxLife: 0.26, color: '210, 214, 226', width: 3 });
        addParticles(8, lx, ly + 10, ['#e6e9f2', '#b9bfce', '#8f96aa'], {
          shape: 'circle', speedMin: 20, speedMax: 90, up: 30, gravity: 380, lifeMin: 0.25, lifeMax: 0.5, sizeMin: 2.5, sizeMax: 5,
        });
      } else if (f.k === 'throwCancel') {
        // v1.9: Lançador cancela a mira e solta a bomba na casa atual.
        Sound.synth('throwCancel');
        S.rings.push({ x: cx, y: cy, r: 8, maxR: 24, life: 0, maxLife: 0.24, color: '255, 214, 140', width: 2.6 });
      } else if (f.k === 'revShoot') {
        // Revenante — clarão do disparo na âncora do cano + arma "atirando".
        Sound.revShoot();
        const sdir = f.dir >= 1 && f.dir <= 4 ? f.dir : 4;
        const sx0 = Number.isFinite(f.x) ? f.x : cx;
        const sy0 = Number.isFinite(f.y) ? f.y : cy;
        const m = revMuzzleAnchor(sx0, sy0, sdir, BOT_ART_FIT.revenante);
        S.revMuzzles.push({ x: m.capX, y: m.capY, rot: m.rot, at: now });
        if (f.id != null) S.revFire.set(f.id, now + 160);
      } else if (f.k === 'revHit') {
        // Revenante — impacto (em todos os alvos, inclusive parede/borda/alcance).
        Sound.revHit();
        const hx = Number.isFinite(f.x) ? f.x : cx;
        const hy = Number.isFinite(f.y) ? f.y : cy;
        S.revImpacts.push({ x: hx, y: hy, at: now, target: f.target || 'wall' });
        if (Array.isArray(S.revProjs)) S.revProjs = S.revProjs.filter((pr) => pr.id !== f.pid);
        addParticles(6, hx, hy, ['#eaffff', '#8ff8ff', '#22d8ff', '#19c7f0'], {
          shape: 'spark', speedMin: 60, speedMax: 210, gravity: 120, lifeMin: 0.16, lifeMax: 0.32, sizeMin: 2, sizeMax: 4, jitter: 6,
        });
      } else if (f.k === 'revDisintegrate') {
        // Revenante — alvo atingido entra em desintegração (contorno + fade).
        Sound.revDisintegrate();
        const target = f.target || 'brick';
        let gx = Number.isFinite(f.x) ? f.x : cx;
        let gy = Number.isFinite(f.y) ? f.y : cy;
        let gcx = Number.isFinite(f.cx) ? f.cx : cx;
        let gcy = Number.isFinite(f.cy) ? f.cy : cy;
        if (target === 'char') {
          gx = Number.isFinite(f.x) ? f.x : cx;
          gy = Number.isFinite(f.y) ? f.y : cy;
          gcx = gx; gcy = gy;
        }
        S.revDisints.push({
          target, x: f.x, y: f.y, cx: gcx, cy: gcy, gx, gy,
          id: f.id, pid: f.pid, dir: f.dir, char: f.char || 'robo',
          bot: !!f.bot, botLevel: f.botLevel, frozen: !!f.frozen, at: now,
        });
        addParticles(10, gcx, gcy, ['#ffffff', '#c4fdff', '#5ff3ff', '#22d8ff'], {
          shape: 'spark', speedMin: 20, speedMax: 140, up: 70, gravity: -90, lifeMin: 0.3, lifeMax: 0.62, sizeMin: 2, sizeMax: 4, jitter: 10,
        });
      } else if (f.k === 'revCharge') {
        // Revenante — recarga de 9 s iniciada (som de carregamento para todos).
        Sound.revCharge();
      } else if (f.k === 'roundEnd') {
        if (snap.phase === 'matchEnd') {
          // jogo_vitoria uma vez para o campeão; os demais ouvem jogo_derrota.
          if (f.winnerId && S.you && f.winnerId === S.you.id) Sound.startVictory();
          else if (S.you) Sound.loseGame();
        } else if (f.winnerId && S.you && f.winnerId === S.you.id) Sound.roundWin();
        else Sound.roundLose();
      }
    }
  }

  function updateFx(dt) {
    // v1.10: overlay de fim de rodada/partida congela partículas, anéis,
    // textos e tremor (o drawArena faz o último quadro). Modal aberto durante
    // a partida NÃO pausa o jogo: a arena e os efeitos continuam rodando.
    if (frameBlocked) return;
    for (let i = S.particles.length - 1; i >= 0; i--) {
      const p = S.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        S.particles.splice(i, 1);
        continue;
      }
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    for (let i = S.rings.length - 1; i >= 0; i--) {
      S.rings[i].life += dt;
      if (S.rings[i].life >= S.rings[i].maxLife) S.rings.splice(i, 1);
    }
    for (let i = S.floaters.length - 1; i >= 0; i--) {
      S.floaters[i].life += dt;
      if (S.floaters[i].life >= S.floaters[i].maxLife) S.floaters.splice(i, 1);
    }
    for (let i = S.blinkGhosts.length - 1; i >= 0; i--) {
      const g = S.blinkGhosts[i];
      if (g.delay > 0) { g.delay -= dt; continue; }
      g.life += dt;
      if (g.life >= g.maxLife) S.blinkGhosts.splice(i, 1);
    }
    // Revenante: expira os efeitos curtos pelo relógio local (rAF).
    const nowFx = performance.now();
    for (let i = S.revMuzzles.length - 1; i >= 0; i--) {
      if (nowFx - S.revMuzzles[i].at >= 160) S.revMuzzles.splice(i, 1);
    }
    for (let i = S.revImpacts.length - 1; i >= 0; i--) {
      if (nowFx - S.revImpacts[i].at >= 400) S.revImpacts.splice(i, 1);
    }
    for (let i = S.revDisints.length - 1; i >= 0; i--) {
      if (nowFx - S.revDisints[i].at >= 680) S.revDisints.splice(i, 1);
    }
    if (S.revFire && S.revFire.size) {
      for (const [id, until] of S.revFire) {
        if (nowFx >= until + 400) S.revFire.delete(id);
      }
    }
    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 28);
  }

  // =========================================================================
  // Canvas da arena — base, fundo, tabuleiro, sprites de cenário e marcação do Raio
  // setup/sync, ensureBoardCanvas, paredes/tijolos, drawWallMarkers.
  // =========================================================================
  // =========================================================================
  // Canvas e desenho
  // =========================================================================
  const canvas = $('arena');
  // `let`: a camada do ambiente 'storm' (Arena Voltaica) troca o alvo de
  // desenho temporariamente para um canvas offscreen (drawAmbientLayer).
  // v1.11: a arena é sempre opaca (o boardCanvas cobre o quadro inteiro), então
  // o contexto dispensa o canal alfa — o compositor não precisa misturar o
  // canvas com o fundo a cada quadro.
  let ctx = canvas.getContext('2d', { alpha: false });
  let dpr = 1;
  let bgCanvas = null;
  // Contadores do diagnóstico opcional de desempenho (?diag=1) e para DevTools
  // remoto (window.__bombarenaPerf). Custo: três incrementos por quadro.
  const perfStats = { build: 'perf-v113', draws: 0, raf: 0, ticks: 0 };
  if (typeof window !== 'undefined') window.__bombarenaPerf = perfStats;
  // Cache do tabuleiro estático (paredes + tijolos) em um canvas offscreen.
  // O draw() por frame faz só 2 drawImage (fundo + tabuleiro) em vez de ~157
  // desenhos por frame; o cache é refeito quando o mapa muda (tijolo destruído,
  // anel fechado) ou o tema/sprites trocam.
  let boardCanvas = null;
  let boardSig = '';
  const boardCtxProxy = { current: null };

  function rr(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function hash2(x, y) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  // Paleta ativa da arena (tema do mapa) com fallback seguro.
  let tileSprites = null;
  function arenaColors() {
    const A = arenaPalette || {};
    return {
      floor: A.floor || '#111a33', floorAlt: A.floorAlt || '#1a2848',
      floorShine: A.floorShine || '#3b5688', floorShade: A.floorShade || '#080d1d',
      grid: A.grid || 'rgba(140, 170, 255, 0.10)', border: A.border || '#5b70a8',
      borderBright: A.borderBright || '#a7c4ff', borderGlow: A.borderGlow || 'rgba(126, 158, 255, 0.42)',
      shadow: A.shadow || 'rgba(3, 5, 14, 0.62)',
      wall: A.wall || { top: '#3b4f82', mid: '#273761', bottom: '#151f3d', outline: '#070b1b', highlight: '#9bb8ff', detail: '#ffb23e', stud: '#c3d1fa' },
      brick: A.brick || { top: '#f2a33b', topAlt: '#db8126', bottom: '#8e3d1f', mortar: '#4a1c15', highlight: '#ffd782', shade: '#612619', outline: '#210c0e' },
    };
  }

  // Fundo da arena pré-renderizado (uma vez por tema): piso, grade, ruído e
  // vinheta. O fundo do mapa (arte do cenário) fica na página, atrás do canvas.
  function buildBackground() {
    if (!document.createElement) return;
    bgCanvas = document.createElement('canvas');
    bgCanvas.width = Math.round(W * dpr);
    bgCanvas.height = Math.round(H * dpr);
    const b = bgCanvas.getContext('2d', { alpha: false });
    const C = arenaColors();
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = b.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, C.floor);
    g.addColorStop(0.5, C.floorAlt);
    g.addColorStop(1, C.floorShade);
    b.fillStyle = g;
    b.fillRect(0, 0, W, H);

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const px = x * TILE;
        const py = y * TILE;
        const h = hash2(x, y);
        b.globalAlpha = (x + y) % 2 === 0 ? 0.35 : 0.22;
        b.fillStyle = (x + y) % 2 === 0 ? C.floorAlt : C.floorShade;
        b.fillRect(px, py, TILE, TILE);
        b.globalAlpha = 0.12;
        b.fillStyle = C.floorShine;
        b.fillRect(px + 6 + h * 28, py + 8 + hash2(x + 3, y + 5) * 28, 3, 3);
        b.fillStyle = C.floorShade;
        b.globalAlpha = 0.28;
        b.fillRect(px + 26 - h * 18, py + 28 + hash2(x + 7, y + 2) * 10, 2.5, 2.5);
        b.globalAlpha = 0.1;
        b.fillStyle = C.floorShine;
        b.fillRect(px + 32 + h * 8, py + 10 + hash2(x + 1, y + 9) * 24, 2, 2);
      }
    }
    b.globalAlpha = 1;

    b.strokeStyle = C.grid;
    b.lineWidth = 1;
    b.beginPath();
    for (let x = 1; x < COLS; x++) {
      b.moveTo(x * TILE + 0.5, 0);
      b.lineTo(x * TILE + 0.5, H);
    }
    for (let y = 1; y < ROWS; y++) {
      b.moveTo(0, y * TILE + 0.5);
      b.lineTo(W, y * TILE + 0.5);
    }
    b.stroke();

    // Moldura interna na cor do tema (dá contraste ao piso sem arte pesada).
    b.strokeStyle = C.border;
    b.lineWidth = 4;
    b.strokeRect(2, 2, W - 4, H - 4);
    b.strokeStyle = C.borderBright;
    b.globalAlpha = 0.35;
    b.lineWidth = 1.5;
    b.strokeRect(6.5, 6.5, W - 13, H - 13);
    b.globalAlpha = 1;

    const v = b.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.9);
    v.addColorStop(0, 'rgba(0, 0, 0, 0)');
    v.addColorStop(1, C.shadow);
    b.fillStyle = v;
    b.fillRect(0, 0, W, H);
  }

  // v1.10: a arena é dimensionada pelo tamanho CSS realmente exibido × DPR
  // (limitado), não por 720×624×DPR fixo: no celular em retrato o canvas
  // lógico de 720 px aparece com ~360 CSS px, e o backing store de 2,5× tinha
  // 1800×1560 (2,8 MPx) para mostrar ~1,0 MPx. O teto de DPR no toque é 2.
  function mobileCanvasUi() {
    return !!(typeof document !== 'undefined' && document.body && document.body.classList.contains('touch'));
  }
  function targetArenaDpr() {
    const dev = Math.max(1, Number(window.devicePixelRatio) || 1);
    const maxDpr = mobileCanvasUi() ? 2 : 2.5;
    let cssW = 0;
    if (canvas && canvas.getBoundingClientRect) {
      const r = canvas.getBoundingClientRect();
      if (r && r.width > 0) cssW = r.width;
    }
    if (cssW > 0) {
      // passos de 0,05 evitam recriar os caches a cada pixel de resize
      const want = (cssW / W) * dev;
      return Math.max(1, Math.min(maxDpr, Math.round(want * 20) / 20));
    }
    // Tela de jogo ainda oculta (menu/lobby): alvo conservador; ao entrar na
    // partida fitArena() → syncArenaCanvas() mede a largura real.
    return Math.max(1, Math.min(maxDpr, dev));
  }
  function setupCanvas() {
    dpr = targetArenaDpr();
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    boardSig = '';
    buildBackground();
    buildTileSprites();
  }
  // Recria os canvases da arena só quando o DPR alvo muda (entrar na partida,
  // girar a tela, redimensionar, trocar de monitor, mudar de tema).
  function syncArenaCanvas() {
    if (typeof document === 'undefined' || !canvas) return;
    const nd = targetArenaDpr();
    if (nd !== dpr || !bgCanvas) setupCanvas();
  }

  // Cache do tabuleiro: assinatura = tema + dpr + mapa + sprites de FX.
  function ensureBoardCanvas(snap) {
    const sprSig = typeof FxSprites !== 'undefined' && FxSprites ? FxSprites.stamp() : '';
    const sig = (S.themeMapId || '') + '|' + dpr + '|' + snap.map + '|' + sprSig;
    if (boardCanvas && boardSig === sig) return boardCanvas;
    if (typeof document === 'undefined' || !document.createElement) return null;
    if (!boardCanvas || boardCanvas.width !== Math.round(W * dpr) || boardCanvas.height !== Math.round(H * dpr)) {
      boardCanvas = document.createElement('canvas');
      boardCanvas.width = Math.round(W * dpr);
      boardCanvas.height = Math.round(H * dpr);
    }
    const b = boardCanvas.getContext('2d', { alpha: false });
    if (!b) return null;
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.clearRect(0, 0, boardCanvas.width, boardCanvas.height);
    // v1.10: fundo + tabuleiro compostos no mesmo cache (o fundo é opaco e
    // cobre o quadro inteiro). O draw() por quadro passa a fazer UM drawImage
    // em vez de clearRect + fundo + tabuleiro (3 passagens cheias → 1).
    if (bgCanvas) b.drawImage(bgCanvas, 0, 0, boardCanvas.width, boardCanvas.height);
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    boardCtxProxy.current = b;
    try {
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          const t = snap.map.charCodeAt(y * COLS + x) - 48;
          if (t === T_WALL) drawWall(x, y);
          else if (t === T_BRICK) drawBrick(x, y);
        }
      }
    } finally {
      boardCtxProxy.current = null;
    }
    boardSig = sig;
    return boardCanvas;
  }

  // -------------------------------------------------------------------------
  // Peças do cenário (pré-renderizadas por tema em sprites 2x)
  // -------------------------------------------------------------------------
  function pathRound(g, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rad, y);
    g.arcTo(x + w, y, x + w, y + h, rad);
    g.arcTo(x + w, y + h, x, y + h, rad);
    g.arcTo(x, y + h, x, y, rad);
    g.arcTo(x, y, x + w, y, rad);
    g.closePath();
  }

  function paintWallSprite(g) {
    const C = arenaColors();
    const Wp = C.wall;
    const px = 0, py = 0;
    g.fillStyle = 'rgba(0, 0, 0, 0.34)';
    pathRound(g, px + 5, py + 7, TILE - 8, TILE - 8, 10);
    g.fill();
    const grad = g.createLinearGradient(px, py, px, py + TILE);
    grad.addColorStop(0, Wp.top);
    grad.addColorStop(0.45, Wp.mid);
    grad.addColorStop(1, Wp.bottom);
    g.fillStyle = grad;
    pathRound(g, px + 2, py + 2, TILE - 4, TILE - 4, 10);
    g.fill();
    g.strokeStyle = Wp.outline;
    g.lineWidth = 2;
    g.stroke();
    g.save();
    g.globalAlpha = 0.38;
    g.fillStyle = Wp.highlight;
    pathRound(g, px + 7, py + 5, TILE - 14, 5, 3);
    g.fill();
    g.restore();
    g.save();
    g.globalAlpha = 0.34;
    g.fillStyle = Wp.outline;
    pathRound(g, px + 11, py + 14, TILE - 22, TILE - 25, 6);
    g.fill();
    g.globalAlpha = 0.2;
    g.strokeStyle = Wp.highlight;
    g.lineWidth = 1.5;
    g.stroke();
    g.restore();
    // Rebites
    g.save();
    g.globalAlpha = 0.62;
    g.fillStyle = Wp.stud;
    for (const [ox, oy] of [[12, 37], [36, 37]]) {
      g.beginPath();
      g.arc(px + ox, py + oy, 2, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    // Detalhe (núcleo âmbar do tema) no centro
    g.save();
    g.globalAlpha = 0.85;
    g.fillStyle = Wp.detail;
    g.beginPath();
    g.arc(px + 24, py + 24.5, 2.2, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 0.45;
    g.strokeStyle = Wp.detail;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(px + 16, py + 24.5);
    g.lineTo(px + 20.5, py + 24.5);
    g.moveTo(px + 27.5, py + 24.5);
    g.lineTo(px + 32, py + 24.5);
    g.stroke();
    g.restore();
  }

  function paintBrickSprite(g, alt) {
    const C = arenaColors();
    const Bp = C.brick;
    const px = 0, py = 0;
    g.fillStyle = 'rgba(0, 0, 0, 0.3)';
    pathRound(g, px + 4, py + 6, TILE - 8, TILE - 8, 8);
    g.fill();
    const grad = g.createLinearGradient(px, py, px, py + TILE);
    grad.addColorStop(0, alt ? Bp.topAlt : Bp.top);
    grad.addColorStop(1, Bp.bottom);
    g.fillStyle = grad;
    pathRound(g, px + 3, py + 3, TILE - 6, TILE - 6, 8);
    g.fill();
    g.save();
    pathRound(g, px + 3, py + 3, TILE - 6, TILE - 6, 8);
    g.clip();
    g.strokeStyle = Bp.mortar;
    g.globalAlpha = 0.72;
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(px + 3, py + 24);
    g.lineTo(px + 45, py + 24);
    g.moveTo(px + 24, py + 3);
    g.lineTo(px + 24, py + 24);
    g.moveTo(px + 12, py + 24);
    g.lineTo(px + 12, py + 46);
    g.moveTo(px + 36, py + 24);
    g.lineTo(px + 36, py + 46);
    g.stroke();
    g.globalAlpha = 0.3;
    g.fillStyle = Bp.highlight;
    pathRound(g, px + 6, py + 5, TILE - 14, 4, 2);
    g.fill();
    g.globalAlpha = 0.22;
    g.fillStyle = Bp.shade;
    g.fillRect(px + 3, py + 40, TILE - 6, 6);
    g.restore();
    g.strokeStyle = Bp.outline;
    g.lineWidth = 2;
    pathRound(g, px + 3, py + 3, TILE - 6, TILE - 6, 8);
    g.stroke();
  }

  function buildTileSprites() {
    if (typeof document === 'undefined' || !document.createElement) return;
    const SCALE = 2;
    const mk = (fn) => {
      const c = document.createElement('canvas');
      c.width = TILE * SCALE;
      c.height = TILE * SCALE;
      const g = c.getContext('2d');
      g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
      fn(g);
      return c;
    };
    tileSprites = {
      wall: mk((g) => paintWallSprite(g)),
      brick0: mk((g) => paintBrickSprite(g, false)),
      brick1: mk((g) => paintBrickSprite(g, true)),
    };
  }

  function drawWall(x, y) {
    const c = boardCtxProxy.current || ctx;
    const px = x * TILE;
    const py = y * TILE;
    const spr = tileSprites && tileSprites.wall;
    if (spr) {
      c.drawImage(spr, px, py, TILE, TILE);
      return;
    }
    // Fallback mínimo (sem sprites): bloco sólido nas cores do tema.
    const Wp = arenaColors().wall;
    c.fillStyle = Wp.mid;
    c.beginPath();
    c.rect(px + 2, py + 2, TILE - 4, TILE - 4);
    c.fill();
  }

  // -------------------------------------------------------------------------
  // Peças do cenário
  // -------------------------------------------------------------------------
  // v1.8: marcação do Raio da Arena Voltaica — destaque BRANCO pulsante na
  // casa alvo por 2 s (sem prévia da cruz e sem selo). `ev.strikes.pending` é
  // um array (pode haver mais de uma marcação encostada); cada uma usa o
  // sprite `boltMark` quando carregado, com fallback procedural branco.
  function drawBoltMark(cx, cy, t, pulse, now, idx) {
    const px = cx * TILE;
    const py = cy * TILE;
    ctx.save();
    // preenchimento branco leve que cresce com a aproximação do impacto
    ctx.fillStyle = 'rgba(255, 255, 255, ' + (0.06 + 0.16 * t + 0.05 * pulse * t).toFixed(3) + ')';
    ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
    // moldura branca pulsante
    const inset = 3 + (1 - t) * 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, ' + (0.5 + 0.45 * pulse * (0.4 + 0.6 * t)).toFixed(3) + ')';
    ctx.lineWidth = 1.8 + 1.6 * t;
    ctx.strokeRect(px + inset, py + inset, TILE - inset * 2, TILE - inset * 2);
    // cantos prateados
    ctx.strokeStyle = 'rgba(214, 220, 230, ' + (0.45 + 0.4 * pulse).toFixed(3) + ')';
    ctx.lineWidth = 1.4;
    const cl = 7 + 3 * t;
    const x0 = px + inset, y0 = py + inset, x1 = px + TILE - inset, y1 = py + TILE - inset;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + cl); ctx.lineTo(x0, y0); ctx.lineTo(x0 + cl, y0);
    ctx.moveTo(x1 - cl, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + cl);
    ctx.moveTo(x1, y1 - cl); ctx.lineTo(x1, y1); ctx.lineTo(x1 - cl, y1);
    ctx.moveTo(x0 + cl, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - cl);
    ctx.stroke();

    const markSpr = typeof FxSprites !== 'undefined' && FxSprites ? FxSprites.get('boltMark') : null;
    if (markSpr) {
      const MARK_FRAMES = 8;
      const fi = Math.floor((now / 70 + idx * 3) % MARK_FRAMES);
      const fw = markSpr.width / MARK_FRAMES;
      const sz = TILE * (1.06 + 0.08 * pulse);
      ctx.globalAlpha = 0.62 + 0.38 * Math.max(t, pulse * 0.7);
      ctx.drawImage(markSpr, fi * fw, 0, fw, markSpr.height, px + (TILE - sz) / 2, py + (TILE - sz) / 2, sz, sz);
    } else {
      // Fallback procedural: faísca/raio branco no centro da casa.
      const cx0 = px + TILE / 2, cy0 = py + TILE / 2;
      const s = 0.75 + 0.25 * pulse + 0.15 * t;
      ctx.globalAlpha = 0.55 + 0.45 * pulse;
      ctx.strokeStyle = 'rgba(214, 220, 230, 0.9)';
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const boltPts = [[-5, -15], [2, -5], [-3, 1], [5, 14]];
      ctx.beginPath();
      for (let i = 0; i < boltPts.length; i++) {
        const bx = cx0 + boltPts[i][0] * s * (i % 2 ? -1 : 1) * 0.8;
        const by = cy0 + boltPts[i][1] * s;
        if (i === 0) ctx.moveTo(bx, by); else ctx.lineTo(bx, by);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 1)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawWallMarkers(ev, now) {
    const strikes = ev && ev.strikes;
    const pending = strikes && Array.isArray(strikes.pending) ? strikes.pending : [];
    if (!pending.length) return;
    if (ev.kind !== 'voltaic-gem') return;
    const warnMs = (strikes && strikes.warnMs) || (RULES ? RULES.BOLT_WARN_MS : 2000);
    const elapsed = Math.max(0, now - S.snapAt);
    for (let i = 0; i < pending.length; i++) {
      const p = pending[i];
      const rem = Math.max(0, (p.in != null ? p.in : 0) - elapsed);
      const t = Math.max(0, Math.min(1, 1 - rem / Math.max(1, warnMs)));
      const pulse = 0.5 + 0.5 * Math.sin(now * (0.006 + 0.014 * t) + i * 1.3);
      drawBoltMark(p.x, p.y, t, pulse, now, i);
    }
  }

  // -------------------------------------------------------------------------
  // v1.8: VFX do impacto do Raio (fx `boltStrike`) — 100% branco/prateado.
  // Chegada do raio em 3 quadros (`boltArrive`) e explosão de raios animada
  // (`boltBurst`, sempre na cruz de 5 casas: o raio não tem mais versão
  // fraca; `boltBurstSingle` ficou sem uso). Desenhado por cima de
  // tijolos/paredes/personagens, com fallback procedural branco se o sprite
  // ainda não carregou.
  // -------------------------------------------------------------------------
  // =========================================================================
  // Canvas da arena — eventos do Raio, feixes da gema e prévia do fechamento (shrink)
  // drawBoltArrive/Burst/Fx, drawGemBeams, drawShrinkPreview.
  // =========================================================================
  const BOLT_ARRIVE_MS = 180;
  const BOLT_ARRIVE_FRAMES = 3;
  const BOLT_BURST_MS = 440;
  const BOLT_BURST_FRAMES = 8;

  function drawBoltStrikeSpr(spr, frames, frame, x, y, w, h) {
    if (!spr) return false;
    const fw = spr.width / frames;
    const fh = spr.height;
    ctx.drawImage(spr, frame * fw, 0, fw, fh, x, y, w, h);
    return true;
  }

  function drawBoltZig(ax, ay, bx, by, seed, width, alpha) {
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const segs = 5;
    const pts = [[ax, ay]];
    for (let s = 1; s < segs; s++) {
      const f = s / segs;
      const j = Math.sin(seed * 12.9898 + s * 78.233 + f * 9.1) * 0.5 + Math.sin(seed * 4.1 + s * 2.3) * 0.5;
      const amp = Math.sin(f * Math.PI) * Math.min(9, len * 0.16);
      pts.push([ax + dx * f + nx * j * amp, ay + dy * f + ny * j * amp]);
    }
    pts.push([bx, by]);
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass === 0
        ? `rgba(214, 220, 230, ${(alpha * 0.75).toFixed(3)})`
        : `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      ctx.lineWidth = pass === 0 ? width * 2.6 : width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
  }

  function drawBoltArrive(cxCell, cyCell, frame, now) {
    const spr = typeof FxSprites !== 'undefined' && FxSprites ? FxSprites.get('boltArrive') : null;
    const cx = (cxCell + 0.5) * TILE;
    const cy = (cyCell + 0.5) * TILE;
    const sz = TILE * 2.4;
    if (drawBoltStrikeSpr(spr, BOLT_ARRIVE_FRAMES, frame, cx - sz / 2, cy - sz / 2 - TILE * 0.15, sz, sz)) return;
    // Fallback procedural: raio branco descendo do topo até a casa alvo.
    const steps = frame + 1;
    const top = cy - TILE * (1.55 - 0.28 * steps);
    const seed = now * 0.021 + frame * 7.7;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, TILE * (0.45 + 0.22 * steps));
    g.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
    g.addColorStop(0.5, 'rgba(226, 232, 242, 0.28)');
    g.addColorStop(1, 'rgba(226, 232, 242, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, TILE * (0.45 + 0.22 * steps), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawBoltZig(cx + Math.sin(seed) * 6, top, cx, cy, seed, 3.2 + frame * 0.8, 0.85);
    if (steps >= 2) {
      drawBoltZig(cx, top + TILE * 0.5, cx + TILE * 0.32, top + TILE * 0.9, seed + 2.2, 1.8, 0.7);
      drawBoltZig(cx, top + TILE * 0.5, cx - TILE * 0.3, top + TILE * 0.82, seed + 4.4, 1.8, 0.7);
    }
  }

  function drawBoltBurst(f, frame, t) {
    const cx = (f.x + 0.5) * TILE;
    const cy = (f.y + 0.5) * TILE;
    const sprKey = 'boltBurst';
    const spr = typeof FxSprites !== 'undefined' && FxSprites ? FxSprites.get(sprKey) : null;
    const fade = Math.max(0, 1 - t);
    // clarão branco central que some rápido
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const gr = TILE * 1.55 * (0.75 + 0.35 * Math.min(1, t * 3));
    const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, gr);
    g.addColorStop(0, `rgba(255, 255, 255, ${(0.62 * fade + 0.12).toFixed(3)})`);
    g.addColorStop(0.45, `rgba(230, 235, 244, ${(0.34 * fade).toFixed(3)})`);
    g.addColorStop(1, 'rgba(230, 235, 244, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, gr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // O sprite da cruz tem 192 px (4×4 casas): o centro do alvo fica em
    // (96, 96) e os vizinhos a ±48 px; desenhado em TILE*4 ocupa exatamente a
    // cruz de 5 casas. (O sprite de casa única, boltBurstSingle, ficou sem uso
    // quando o raio deixou de ter versão fraca.)
    const drawn = drawBoltStrikeSpr(spr, BOLT_BURST_FRAMES, frame, cx - TILE * 2, cy - TILE * 2, TILE * 4, TILE * 4);
    if (drawn) return;
    // Fallback procedural: arcos de raio brancos do alvo para cada casa da área.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const seed = 3.1 + frame * 1.77;
    const cells = Array.isArray(f.cells) && f.cells.length ? f.cells : [{ x: f.x, y: f.y }];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.x === f.x && c.y === f.y) continue;
      const sx = (c.x + 0.5) * TILE, sy = (c.y + 0.5) * TILE;
      drawBoltZig(cx, cy, sx, sy, seed + i * 2.3, 3.4 * (0.5 + 0.5 * fade), 0.95);
      drawBoltZig(cx, cy, sx, sy, seed + i * 3.7 + 5.1, 1.8, 0.8);
    }
    for (let i = 0; i < 6; i++) {
      const a = seed * 1.3 + (i * Math.PI * 2) / 6;
      const len = TILE * 0.95 * (0.55 + 0.45 * fade);
      drawBoltZig(cx, cy, cx + Math.cos(a) * len, cy + Math.sin(a) * len, seed + i * 1.9, 2.2, 0.7 * fade + 0.2);
    }
    ctx.restore();
  }

  function drawBoltFx(now) {
    if (!S.boltFx.length) return;
    for (let i = S.boltFx.length - 1; i >= 0; i--) {
      const f = S.boltFx[i];
      const age = now - f.at;
      if (age < 0) continue;
      if (age < BOLT_ARRIVE_MS) {
        const frame = Math.min(BOLT_ARRIVE_FRAMES - 1, Math.floor((age / BOLT_ARRIVE_MS) * BOLT_ARRIVE_FRAMES));
        drawBoltArrive(f.x, f.y, frame, now);
        continue;
      }
      const burstMs = age - BOLT_ARRIVE_MS;
      if (burstMs >= BOLT_BURST_MS) {
        S.boltFx.splice(i, 1);
        continue;
      }
      const t = burstMs / BOLT_BURST_MS;
      const frame = Math.min(BOLT_BURST_FRAMES - 1, Math.floor(t * BOLT_BURST_FRAMES));
      drawBoltBurst(f, frame, t);
    }
  }

  // v1.8: parte sobre o tabuleiro do raio que sai da gema até o bloco alvo
  // (arcos de carga das marcações pendentes e raio cheio dos impactos). Usa a
  // mesma polilinha de tela do #mapFx (MapFx.boltBeams/beamPath), convertida
  // para as coordenadas da arena e recortada pelo próprio canvas.
  function drawGemBeams(now, ev) {
    if (typeof MapFx === 'undefined' || !MapFx.boltBeams || !MapFx.beamPath) return;
    if (MapFx.reduced && MapFx.reduced()) return;
    if (uiCover.modal) return;
    const beams = MapFx.boltBeams(now, ev);
    if (!beams.length) return;
    // v1.12: rect do #arena em cache (MapFx.arenaRect) — sem getBoundingClientRect
    // a cada quadro com raio ativo; se o cache ainda não existe, mede uma vez.
    const rect = (MapFx.arenaRect && MapFx.arenaRect()) || canvas.getBoundingClientRect();
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
    const sx = W / rect.width; // px de tela → unidades lógicas da arena
    const toLocal = (px, py) => [((px - rect.left) / rect.width) * W, ((py - rect.top) / rect.height) * H];
    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      const beam = MapFx.beamPath(b.x, b.y, now, b.salt);
      if (beam) strokeGemBolt(ctx, beam, toLocal, b.width * sx, b.alpha, b.branches);
    }
  }

  // Marcador antecipado da área que a arena vai fechar (o próximo anel: 1 bloco
  // de cada lado): preenchimento vermelho com faixas de perigo e contorno
  // pulsante. Só aparece nos 10 s antes do fechamento e fica mais vermelho e
  // mais forte conforme ele se aproxima (usando o relógio local entre snapshots).
  function shrinkPreviewCells(ev) {
    if (!ev || ev.done || !ev.bounds || ev.shrinkIn == null) return null;
    const b = ev.bounds;
    const sides = Array.isArray(ev.nextSides) ? ev.nextSides : (ev.nextSide ? [ev.nextSide] : []);
    if (!sides.length) return null;
    const seen = new Set();
    const cells = [];
    const add = (x, y) => {
      const k = x + ',' + y;
      if (seen.has(k)) return;
      seen.add(k);
      cells.push([x, y]);
    };
    if (sides.includes('l')) for (let y = b.t; y <= b.b; y++) add(b.l, y);
    if (sides.includes('r')) for (let y = b.t; y <= b.b; y++) add(b.r, y);
    if (sides.includes('t')) for (let x = b.l; x <= b.r; x++) add(x, b.t);
    if (sides.includes('b')) for (let x = b.l; x <= b.r; x++) add(x, b.b);
    return cells.length ? cells : null;
  }

  function drawShrinkPreview(now) {
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    const cells = shrinkPreviewCells(ev);
    if (!cells) return;
    const elapsed = Math.max(0, now - S.snapAt);
    const remaining = Math.max(0, (ev.shrinkIn != null ? ev.shrinkIn : 0) - elapsed);
    const previewMs = ev.shrinkPreviewMs || 10000;
    // O aviso só aparece nos 10 s que antecedem o fechamento daquela área.
    if (remaining > previewMs + 60) return;
    const windowMs = previewMs;
    const progress = Math.max(0, Math.min(1, 1 - remaining / Math.max(1, windowMs)));
    const pulse = 0.5 + 0.5 * Math.sin(now * (0.004 + 0.014 * progress));
    // Últimos 3 s: a área pisca suave e o pisca acelera até o fechamento.
    // A frequência sobe de ~1,4 Hz a ~7 Hz e o brilho acompanha a urgência.
    const BLINK_MS = 3000;
    let blink = 0;
    let urgency = 0;
    if (remaining <= BLINK_MS + 40) {
      urgency = Math.max(0, Math.min(1, 1 - remaining / BLINK_MS));
      const secs = (BLINK_MS / 1000) * urgency;
      const cycles = 1.4 * secs + ((7.0 - 1.4) * secs * secs) / (2 * (BLINK_MS / 1000));
      const raw = 0.5 - 0.5 * Math.cos(2 * Math.PI * cycles);
      blink = raw * raw * (3 - 2 * raw); // suaviza as subidas e descidas
      if (remaining < 180) blink = Math.max(blink, 0.55 + 0.45 * (1 - remaining / 180));
    }
    const fillA = Math.min(0.72, 0.10 + 0.32 * progress + 0.05 * pulse * progress + blink * (0.10 + 0.12 * urgency));
    const stripeA = Math.min(0.82, 0.16 + 0.46 * progress + blink * 0.1);
    const edgeA = Math.min(1, 0.46 + 0.5 * progress + blink * (0.16 + 0.14 * urgency));
    const g = Math.round(86 - 56 * progress);
    const bcol = Math.round(92 - 64 * progress);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    ctx.save();
    for (const [x, y] of cells) {
      const px = x * TILE;
      const py = y * TILE;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      ctx.fillStyle = `rgba(255, ${g}, ${bcol}, ${fillA.toFixed(3)})`;
      ctx.fillRect(px, py, TILE, TILE);
      if (blink > 0.01) {
        // Clarão quente da piscada, mais forte conforme o fechamento chega.
        ctx.fillStyle = `rgba(255, 214, 186, ${(blink * (0.08 + 0.13 * urgency)).toFixed(3)})`;
        ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
      }
      // Faixas diagonais de "zona de perigo" correndo devagar.
      ctx.save();
      ctx.beginPath();
      ctx.rect(px + 1, py + 1, TILE - 2, TILE - 2);
      ctx.clip();
      ctx.strokeStyle = `rgba(255, ${Math.round(70 - 30 * progress)}, ${Math.round(70 - 30 * progress)}, ${stripeA.toFixed(3)})`;
      ctx.lineWidth = 5;
      const off = (now * 0.014) % 24;
      ctx.beginPath();
      for (let d = -TILE - 24; d < TILE + 24; d += 24) {
        ctx.moveTo(px + d + off, py + TILE);
        ctx.lineTo(px + d + off + TILE, py);
      }
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = `rgba(255, 58, 66, ${(edgeA * 0.75).toFixed(3)})`;
      ctx.lineWidth = 1.5 + 1.2 * progress;
      ctx.strokeRect(px + 1.25, py + 1.25, TILE - 2.5, TILE - 2.5);
    }
    // Contorno externo da faixa inteira, com brilho vermelho crescente.
    const bw = maxX + TILE - minX;
    const bh = maxY + TILE - minY;
    ctx.shadowColor = `rgba(255, 40, 50, ${Math.min(1, 0.45 + 0.55 * progress + blink * 0.25 * urgency).toFixed(3)})`;
    ctx.shadowBlur = 8 + 14 * progress + 4 * pulse * progress + blink * (10 + 14 * urgency);
    ctx.strokeStyle = `rgba(255, 54, 62, ${edgeA.toFixed(3)})`;
    ctx.lineWidth = 2.5 + 2.2 * progress + blink * 1.6 * urgency;
    ctx.strokeRect(minX + 2, minY + 2, bw - 4, bh - 4);
    ctx.restore();
  }
  // =========================================================================
  // Canvas da arena — tijolos, power-ups, bombas próprias (e congelada) e NUKE
  // drawBrick, drawPowerups, drawCharBombArt/drawBombBody, NUKE, drawBombs.
  // =========================================================================
  function drawBrick(x, y) {
    const c = boardCtxProxy.current || ctx;
    const px = x * TILE;
    const py = y * TILE;
    const alt = hash2(x * 3 + 1, y * 5 + 2) > 0.5;
    const spr = tileSprites && (alt ? tileSprites.brick1 : tileSprites.brick0);
    if (spr) {
      c.drawImage(spr, px, py, TILE, TILE);
      return;
    }
    const Bp = arenaColors().brick;
    c.fillStyle = alt ? Bp.topAlt : Bp.top;
    c.fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
    c.strokeStyle = Bp.outline;
    c.lineWidth = 2;
    c.strokeRect(px + 3, py + 3, TILE - 6, TILE - 6);
  }

  function drawPowerups(snap, now) {
    for (const u of snap.powerups) {
      const cx = (u.x + 0.5) * TILE;
      const bob = Math.sin(now * 0.004 + u.x * 1.3 + u.y * 0.7) * 2.2;
      const cy = (u.y + 0.5) * TILE + bob;
      const col =
        u.k === 'f'
          ? ['#ffad6b', '#ff5e3a', '255, 120, 70']
          : u.k === 'b'
            ? ['#ffe08a', '#ffb020', '255, 190, 70']
            : u.k === 'n'
              ? ['#fff08a', '#ff8a1f', '255, 170, 60']
              : ['#9ce2ff', '#3aa8ff', '90, 180, 255'];

      const gl = ctx.createRadialGradient(cx, cy, 2, cx, cy, 27);
      gl.addColorStop(0, `rgba(${col[2]}, 0.42)`);
      gl.addColorStop(1, `rgba(${col[2]}, 0)`);
      ctx.fillStyle = gl;
      ctx.fillRect(cx - 28, cy - 28, 56, 56);

      const g = ctx.createLinearGradient(cx, cy - 16, cx, cy + 16);
      g.addColorStop(0, col[0]);
      g.addColorStop(1, col[1]);
      ctx.fillStyle = g;
      rr(cx - 16, cy - 16, 32, 32, 9);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      rr(cx - 12, cy - 13, 24, 5, 2.5);
      ctx.fill();

      ctx.save();
      ctx.translate(cx, cy);
      if (u.k === 'b') {
        ctx.fillStyle = '#1b2030';
        ctx.beginPath();
        ctx.arc(-1, 2.5, 7.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#1b2030';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(2.5, -3.8);
        ctx.quadraticCurveTo(6.5, -8, 9, -5.2);
        ctx.stroke();
        ctx.fillStyle = '#ff5e3a';
        ctx.beginPath();
        ctx.arc(9.5, -5.6, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.beginPath();
        ctx.arc(-3.6, -0.4, 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (u.k === 'f') {
        ctx.fillStyle = '#fff8e3';
        ctx.beginPath();
        ctx.moveTo(0.5, -12);
        ctx.bezierCurveTo(8, -4.5, 9, 4, 4, 8.2);
        ctx.bezierCurveTo(1, 10.8, -4, 10.5, -6, 6.5);
        ctx.bezierCurveTo(-9.5, 0.8, -5, -4, -2.2, -6.2);
        ctx.bezierCurveTo(-1.2, -3, 0, -4, 0.5, -12);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ffb020';
        ctx.beginPath();
        ctx.moveTo(0.6, -1.5);
        ctx.bezierCurveTo(3.6, 1.5, 3.8, 4.6, 1.8, 6.4);
        ctx.bezierCurveTo(0.2, 7.8, -2.2, 7.4, -3, 5.4);
        ctx.bezierCurveTo(-4.2, 2.6, -2.4, 0.6, -1.3, -0.4);
        ctx.bezierCurveTo(-0.9, 0.6, 0.2, 0.4, 0.6, -1.5);
        ctx.closePath();
        ctx.fill();
      } else if (u.k === 'n') {
        // NUKE: trevo radioativo escuro sobre o selo amarelo/laranja
        ctx.fillStyle = '#2a1604';
        for (let i = 0; i < 3; i++) {
          const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a - 0.52) * 3.2, Math.sin(a - 0.52) * 3.2);
          ctx.arc(0, 0, 10, a - 0.52, a + 0.52);
          ctx.lineTo(Math.cos(a + 0.52) * 3.2, Math.sin(a + 0.52) * 3.2);
          ctx.arc(0, 0, 3.2, a + 0.52, a - 0.52, true);
          ctx.closePath();
          ctx.fill();
        }
        ctx.fillStyle = '#2a1604';
        ctx.beginPath();
        ctx.arc(0, 0, 2.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 246, 200, 0.8)';
        ctx.beginPath();
        ctx.arc(-1, -1, 0.9, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#0b2f55';
        ctx.beginPath();
        ctx.moveTo(2.2, -12);
        ctx.lineTo(-7, 1.8);
        ctx.lineTo(-1, 1.8);
        ctx.lineTo(-3, 12);
        ctx.lineTo(7, -2);
        ctx.lineTo(1, -2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.beginPath();
        ctx.arc(-4.2, 4.2, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawFrozenOverlay(cx, cy, r, left, now) {
    const pulse = left < 900 ? 0.6 + 0.4 * Math.sin(now * 0.03) : 1;
    ctx.save();
    // Halo gelado
    const halo = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 1.65);
    halo.addColorStop(0, 'rgba(160, 230, 255, 0.38)');
    halo.addColorStop(1, 'rgba(120, 200, 255, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.65, 0, Math.PI * 2);
    ctx.fill();
    // Bloco de gelo translúcido
    const s = r * 1.34;
    const g = ctx.createLinearGradient(cx - s, cy - s, cx + s, cy + s);
    g.addColorStop(0, `rgba(230, 251, 255, ${0.74 * pulse})`);
    g.addColorStop(0.5, `rgba(140, 214, 255, ${0.46 * pulse})`);
    g.addColorStop(1, `rgba(66, 146, 232, ${0.64 * pulse})`);
    ctx.fillStyle = g;
    rr(cx - s, cy - s, s * 2, s * 2, 7);
    ctx.fill();
    ctx.strokeStyle = `rgba(238, 253, 255, ${0.95 * pulse})`;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    // Rachaduras / facetas do gelo
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - s + 4, cy - 2);
    ctx.lineTo(cx - 4, cy - 6);
    ctx.lineTo(cx - s + 6, cy - s + 9);
    ctx.moveTo(cx + s - 5, cy + 4);
    ctx.lineTo(cx + 5, cy - 1);
    ctx.lineTo(cx + s - 7, cy + s - 8);
    ctx.stroke();
    // Floco de neve girando no canto
    ctx.save();
    ctx.translate(cx - s + 9, cy - s + 9);
    ctx.rotate(now * 0.001);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 5, Math.sin(a) * 5);
      ctx.lineTo(-Math.cos(a) * 5, -Math.sin(a) * 5);
      ctx.stroke();
    }
    ctx.restore();
    // Contador de segundos até explodir
    ctx.fillStyle = 'rgba(6, 18, 38, 0.84)';
    ctx.beginPath();
    ctx.arc(cx + s - 6, cy + s - 6, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(160, 228, 255, 0.95)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#e8fbff';
    ctx.font = '800 10px Nunito, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.max(0, Math.ceil(left / 1000))), cx + s - 6, cy + s - 5.5);
    ctx.restore();
  }

  // Bomba própria de TODOS os personagens (CHAR_BOMB_FX, gerado do manifesto):
  // desenha a arte do personagem com o pavio aceso em código. Se a imagem
  // ainda não carregou, não há bomba procedural de fallback — a arte própria
  // é obrigatória no contrato estrito.
  function drawCharBombArt(cx, cy, r, ch, flashing) {
    const id = charInfo(ch).id;
    const fx = charBombFx(id);
    if (!fx || !charFxReady(id, 'bomb')) return false;
    const img = charFxArt.get(id + ':bomb');
    const scale = r / fx.radius;
    const dx = cx - fx.center[0] * scale;
    const dy = cy - fx.center[1] * scale;
    ctx.drawImage(img, dx, dy, 128 * scale, 128 * scale);
    const sx = dx + fx.fuseTip[0] * scale;
    const sy = dy + fx.fuseTip[1] * scale;
    const flick = 0.8 + Math.random() * 0.5;
    if (flashing) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const fl = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r * 1.05);
      fl.addColorStop(0, 'rgba(255, 252, 200, 0.85)');
      fl.addColorStop(0.55, 'rgba(255, 214, 70, 0.45)');
      fl.addColorStop(1, 'rgba(255, 160, 30, 0)');
      ctx.fillStyle = fl;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(255, 190, 60, 0.45)';
    ctx.beginPath();
    ctx.arc(sx, sy, 6.5 * flick, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe28a';
    ctx.beginPath();
    ctx.arc(sx, sy, 2.8 * flick, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(sx, sy, 1.3 * flick, 0, Math.PI * 2);
    ctx.fill();
    return true;
  }
  function drawBombBody(cx, cy, r, ch, flashing, now, shadowY) {
    if (shadowY !== null) {
      const airborne = shadowY != null;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx, airborne ? shadowY : cy + 15, airborne ? 11 : 14, airborne ? 4 : 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    drawCharBombArt(cx, cy, r, ch, flashing);
  }

  // v2: área de explosão do NUKE (círculo de raio 2 + 0,25 por +alcance, medido
  // do centro exato em px) marcada no mapa
  // enquanto o pavio corre — casas afetadas + círculo tracejado.
  // v1.5.2: um círculo vermelho surge e se expande até ficar do tamanho do
  // círculo tracejado da área; o anel interno de arcos fica girando (horário)
  // e acelera conforme o pavio aperta.
  // `age` é a idade do pavio (0..FUSE_MS, em ms), não o uptime da página: a
  // taxa angular integrada vai de 2,4 rad/s (início) a 3,8 rad/s (fim), sem
  // acelerar conforme a aba fica aberta. Derivada de spin(age) = 0.0024 + 0.0014·(age/FUSE).
  function drawNukeAreaSpin(cx, cy, radius, age, urgency, alpha) {
    const spin = age * (0.0024 + (0.0007 * age) / FUSE_MS);
    const ringR = radius - 9;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(spin % (Math.PI * 2));
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(255, 140, 50, 0.9)';
    ctx.shadowBlur = 8;
    // três arcos assimétricos girando (o padrão irregular deixa o giro visível)
    const arcs = [
      [0.0, 0.76],
      [2.32, 0.46],
      [4.02, 0.66],
    ];
    for (let i = 0; i < arcs.length; i++) {
      const a0 = arcs[i][0];
      const a1 = a0 + arcs[i][1];
      const grad = ctx.createLinearGradient(
        Math.cos(a0) * ringR, Math.sin(a0) * ringR,
        Math.cos(a1) * ringR, Math.sin(a1) * ringR
      );
      grad.addColorStop(0, `rgba(255, 206, 110, ${0.24 + alpha * 0.25})`);
      grad.addColorStop(0.62, `rgba(255, 150, 60, ${0.72 + urgency * 0.2})`);
      grad.addColorStop(1, 'rgba(255, 82, 44, 0.96)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 3.8 + urgency * 1.3;
      ctx.beginPath();
      ctx.arc(0, 0, ringR, a0, a1);
      ctx.stroke();
      // ponta luminosa na frente de cada arco (indica o sentido do giro)
      ctx.shadowBlur = 0;
      ctx.fillStyle = `rgba(255, 240, 184, ${0.82 + urgency * 0.15})`;
      ctx.beginPath();
      ctx.arc(Math.cos(a1) * ringR, Math.sin(a1) * ringR, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 8;
    }
    ctx.restore();
  }

  // v2: prévia do NUKE durante o pavio, centrada no pixel exato (cx, cy) do
  // lançamento. O círculo vermelho expande, o tracejado/arcos giram e as casas
  // cobertas vêm de nukeBlastCellsAt(cx, cy, raio, map) — a mesma regra por
  // centro de casa do servidor (inclusive o formato deslocado em pixel).
  function drawNukePreview(snap, cx, cy, left, now, frozen, radiusCells) {
    // v1.5.2: progresso do círculo vermelho (surge em 0 e expande até `radius`)
    const ageRaw = FUSE_MS - left;
    const age = frozen ? FUSE_MS : Math.max(0, Math.min(FUSE_MS, ageRaw));
    const urgency = Math.max(0, Math.min(1, age / FUSE_MS));
    // pulso integrado pela idade do pavio (1,27 Hz → 4,46 Hz), não pelo uptime
    const pulse = 0.5 + 0.5 * Math.sin(age * (0.008 + (0.01 * age) / FUSE_MS));
    const alpha = 0.2 + 0.28 * pulse + urgency * 0.22;
    // raio do círculo tracejado (o "outro círculo" da área de explosão),
    // crescendo +0,25 casa por carga de +alcance (v2)
    const nr = Number(radiusCells) > 0 ? Number(radiusCells) : NUKE_RADIUS;
    const radius = nr * TILE + Math.sin(now * 0.006) * 1.6;
    const growT = frozen ? 1 : Math.min(1, age / NUKE_AREA_GROW_MS);
    const grow = 1 - Math.pow(1 - growT, 3);
    const redR = radius * grow;
    ctx.save();
    // casas cobertas: centro da casa a <= raio*TILE do centro exato do NUKE
    // (paredes fixas e limites ficam de fora, como no servidor)
    for (const [x, y] of nukeBlastCellsAt(cx, cy, nr, snap.map)) {
      ctx.fillStyle = `rgba(255, 112, 48, ${alpha * 0.26})`;
      rr(x * TILE + 2.5, y * TILE + 2.5, TILE - 5, TILE - 5, 6);
      ctx.fill();
    }
    // v1.5.2: círculo vermelho surgindo do centro e expandindo até o tamanho
    // do círculo tracejado da área (termina exatamente sobre ele)
    if (redR > 0.5) {
      ctx.save();
      const rg = ctx.createRadialGradient(cx, cy, redR * 0.12, cx, cy, redR);
      const fillA = (0.16 + 0.24 * (1 - growT) + urgency * 0.12).toFixed(3);
      rg.addColorStop(0, `rgba(255, 54, 46, ${(fillA * 0.5).toFixed(3)})`);
      rg.addColorStop(0.72, `rgba(255, 40, 38, ${(fillA * 0.78).toFixed(3)})`);
      rg.addColorStop(1, `rgba(255, 64, 52, ${fillA})`);
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(cx, cy, redR, 0, Math.PI * 2);
      ctx.fill();
      // borda vermelha viva: forte durante o surgimento, suave depois de cheia
      ctx.strokeStyle = `rgba(255, 72, 62, ${(0.94 - 0.42 * growT).toFixed(3)})`;
      ctx.lineWidth = 4.6 - 2.1 * growT;
      ctx.beginPath();
      ctx.arc(cx, cy, redR, 0, Math.PI * 2);
      ctx.stroke();
      if (growT < 1) {
        ctx.strokeStyle = `rgba(255, 150, 120, ${(0.55 * (1 - growT)).toFixed(3)})`;
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.arc(cx, cy, redR, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    // círculo tracejado do raio da área (2,0 a 2,75 casas; +0,25 por carga)
    ctx.strokeStyle = `rgba(255, 150, 66, ${0.45 + alpha * 0.45})`;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([10, 7]);
    ctx.lineDashOffset = -now * 0.03;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // v1.5.2: arcos girando dentro do círculo da área de explosão
    drawNukeAreaSpin(cx, cy, radius, age, urgency, alpha);
    // brilho interno bem leve
    const g = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius);
    g.addColorStop(0, `rgba(255, 130, 50, ${0.07 + urgency * 0.05})`);
    g.addColorStop(1, 'rgba(255, 110, 40, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // v1.5.2: bomba nuclear (PNG Bomba Atômica.png) caindo do céu a partir da
  // metade do pavio (~1,1 s restantes). A trajetória é curva: a velocidade
  // horizontal cai até zero (x = cx + lado·(1−t)²) e a vertical acelera
  // (y = topo + (cy−topo)·t²). O bico segue o vetor velocidade, então a bomba
  // gira sozinha e chega apontando exatamente para baixo no impacto (t = 1).
  function drawNukeFalling(cx, cy, left, frozen, now) {
    const age = FUSE_MS - left;
    // antes da metade do pavio a bomba ainda não apareceu no céu (nem sombra)
    if (!frozen && age < NUKE_FALL_START_MS) return;
    const img = nukeArtImage();
    if (!img || !img.complete || !img.naturalWidth) return;
    // t = progresso da queda (0 no surgimento, 1 no impacto); congelada = pose final
    const t = frozen ? 1 : Math.min(1, Math.max(0, (age - NUKE_FALL_START_MS) / NUKE_FALL_MS));
    // v1.5.2: a bomba entra pelo lado mais próximo do alvo (nunca fora do canvas
    // pela direita) e desce em curva até o centro da casa.
    const side = cx > W / 2 ? -NUKE_FALL_SIDE : NUKE_FALL_SIDE;
    // sombra no chão crescendo conforme a bomba chega
    ctx.fillStyle = `rgba(0, 0, 0, ${(0.18 + 0.22 * t).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 15, 15 * (0.45 + 0.55 * t), 5.4 * (0.45 + 0.55 * t), 0, 0, Math.PI * 2);
    ctx.fill();

    let nx;
    let ny;
    let dirA;
    if (frozen) {
      // congelada pelo Boneco de Neve: fica cravada no alvo, apontando para baixo
      nx = cx;
      ny = cy + 12;
      dirA = Math.PI / 2;
    } else {
      nx = cx + side * (1 - t) * (1 - t);
      ny = NUKE_FALL_TOP + (cy - NUKE_FALL_TOP) * t * t;
      const vx = -2 * side * (1 - t);
      const vy = 2 * (cy - NUKE_FALL_TOP) * t;
      dirA = t >= 1 ? Math.PI / 2 : Math.atan2(vy, vx);
    }
    const S = NUKE_IMG_SIZE * (frozen ? 0.9 : 0.86 + 0.14 * t);
    const noseLen = NUKE_IMG_NOSE_LEN * S;
    const rot = dirA - NUKE_IMG_NOSE_ANGLE;
    // centro da imagem posicionado para a PONTA do bico cair em (nx, ny)
    const imgCx = nx - Math.cos(dirA) * noseLen;
    const imgCy = ny - Math.sin(dirA) * noseLen;

    // rastro luminoso ao longo da trajetória recente
    if (!frozen && t > 0.02) {
      const tt = Math.max(0, t - 0.11);
      const px = cx + side * (1 - tt) * (1 - tt);
      const py = NUKE_FALL_TOP + (cy - NUKE_FALL_TOP) * tt * tt;
      const trail = ctx.createLinearGradient(px, py, nx, ny);
      trail.addColorStop(0, 'rgba(255, 150, 60, 0)');
      trail.addColorStop(1, 'rgba(255, 196, 92, 0.46)');
      ctx.strokeStyle = trail;
      ctx.lineWidth = S * 0.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(nx, ny);
      ctx.stroke();
      ctx.lineCap = 'butt';
    }
    // halo quente em volta da ogiva
    const halo = ctx.createRadialGradient(nx, ny, 2, nx, ny, S * 0.66);
    halo.addColorStop(0, 'rgba(255, 196, 96, 0.34)');
    halo.addColorStop(0.55, 'rgba(255, 130, 50, 0.14)');
    halo.addColorStop(1, 'rgba(255, 100, 40, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(nx, ny, S * 0.66, 0, Math.PI * 2);
    ctx.fill();
    // imagem da bomba girada conforme a direção do movimento
    ctx.save();
    ctx.translate(imgCx, imgCy);
    ctx.rotate(rot);
    ctx.shadowColor = 'rgba(10, 6, 0, 0.55)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.drawImage(img, -S / 2, -S / 2, S, S);
    ctx.restore();
  }

  // v2: prévia ao vivo durante a carga do NUKE (0,45 s): mira no pixel exato
  // capturado no início do hold, círculo tracejado do raio efetivo e casas
  // cobertas no ponto — o jogador vê exatamente onde a explosão vai cair.
  function drawNukeChargePreview(snap, now) {
    const n = BombInput.nuke;
    if (!n) return;
    if (S.screen !== 'game' || !snap || snap.phase !== 'playing') return;
    const me = localMe();
    if (!me || !me.alive || !me.inRound) return;
    const nr = nukeRadiusForPlayer(me);
    const ex = n.ex;
    const ey = n.ey;
    const t = Math.min(1, Math.max(0, (now - n.startedAt) / NUKE_HOLD_MS));
    const radius = nr * TILE;
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.012);
    ctx.save();
    // casas cobertas no ponto capturado (mesma regra por centro do servidor)
    for (const [x, y] of nukeBlastCellsAt(ex, ey, nr, snap.map)) {
      ctx.fillStyle = `rgba(255, 128, 54, ${(0.15 + 0.1 * pulse).toFixed(3)})`;
      rr(x * TILE + 2.5, y * TILE + 2.5, TILE - 5, TILE - 5, 6);
      ctx.fill();
    }
    // círculo tracejado da área
    ctx.strokeStyle = `rgba(255, 172, 84, ${(0.68 + 0.27 * t).toFixed(3)})`;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([9, 7]);
    ctx.lineDashOffset = -now * 0.04;
    ctx.beginPath();
    ctx.arc(ex, ey, Math.max(4, radius - 9), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // mira no centro exato: anel + 4 traços + ponto central
    ctx.strokeStyle = 'rgba(255, 238, 196, 0.96)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(ex, ey, 10.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    for (let a = 0; a < 4; a++) {
      const dx = Math.cos((a * Math.PI) / 2);
      const dy = Math.sin((a * Math.PI) / 2);
      ctx.moveTo(ex + dx * 6, ey + dy * 6);
      ctx.lineTo(ex + dx * 17, ey + dy * 17);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 92, 60, 0.98)';
    ctx.beginPath();
    ctx.arc(ex, ey, 2.6, 0, Math.PI * 2);
    ctx.fill();
    // anel de progresso da carga (0 → 1 em 0,45 s)
    ctx.strokeStyle = 'rgba(255, 184, 84, 0.92)';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(ex, ey, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t);
    ctx.stroke();
    ctx.restore();
    // rótulo curto acima do ponto
    ctx.save();
    ctx.font = '800 11px Nunito, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(20, 12, 6, 0.75)';
    ctx.strokeText('NUKE', ex, ey - 26);
    ctx.fillStyle = 'rgba(255, 234, 194, 0.96)';
    ctx.fillText('NUKE', ex, ey - 26);
    ctx.restore();
  }

  function drawBombs(snap, now) {
    const elapsed = Math.max(0, now - S.snapAt);
    // Inclui as bombas previstas localmente que o snapshot ainda não confirmou.
    for (const b of mergeBombsForLocal(snap, now)) {
      // v1.9: bomba segurada pelo Lançador é desenhada junto ao personagem.
      if (b.held) continue;
      // v2: centro exato em px — o NUKE guarda o ponto capturado no lançamento;
      // a bomba comum fica no meio da casa (ex/ey = (x+0,5)*TILE).
      const cen = bombCenterPx(b);
      let cx = cen.ex;
      let cy = cen.ey;
      let shadowY;
      if (b.flying) {
        // v1.9: bomba arremessada em voo — arco até a casa de pouso; a sombra
        // fica no chão ao longo da reta e o corpo sobe até o ápice.
        const fly = b.flying;
        const dur = Math.max(1, Number(fly.dur) || 300);
        const remain = Math.max(0, Math.min(dur, (Number(fly.left) || 0) - elapsed));
        const t = 1 - remain / dur;
        const tx = (fly.tx + 0.5) * TILE;
        const ty = (fly.ty + 0.5) * TILE;
        const sx = Number.isFinite(Number(fly.fx)) ? Number(fly.fx) : tx;
        const sy = Number.isFinite(Number(fly.fy)) ? Number(fly.fy) : ty;
        const gx = sx + (tx - sx) * t;
        const gy = sy + (ty - sy) * t;
        // v1.9: altura do arco acompanha a distância (mesma curva da prévia).
        const lift = 22 + Math.min(52, Math.hypot(tx - sx, ty - sy) * 0.28);
        cx = gx;
        cy = gy - Math.sin(Math.PI * t) * (lift / 2);
        shadowY = gy + 12;
      }
      const left = Math.max(0, b.left);
      const frozen = !!b.frozen && left > 0;
      const ch = charInfo(b.char).id;
      // v1.8: pavio total vem do snapshot (fuseMs), reduzido no Robô Supercharged.
      const fuseTotal = Number.isFinite(b.fuseMs) && b.fuseMs > 0 ? b.fuseMs : FUSE_MS;
      const urgency = frozen
        ? 0.35 + 0.45 * Math.sin(now * (left < 1000 ? 0.028 : 0.012))
        : 1 - Math.min(1, left / fuseTotal);
      const phase = now * (0.008 + Math.max(0, urgency) * 0.022);
      const scale = 1 + 0.08 * Math.sin(phase);
      const flashing = !frozen && left < 520 && Math.sin(now * 0.04) > 0;

      if (b.kind === 'nuke') {
        // v1.5: NUKE — círculo do raio da bomba no chão durante todo o pavio.
        // v1.5.2: círculo vermelho expandindo + anel girando; a bomba (PNG)
        // só aparece no céu na metade do pavio e cai girando até o impacto,
        // substituindo o antigo corpo esférico piscando no chão.
        drawNukePreview(snap, cx, cy, left, now, frozen, b.range);
        drawNukeFalling(cx, cy, left, frozen, now);
        // v1.5.2: congelada, o bloco de gelo envolve o corpo da bomba (não só o bico)
        if (frozen) drawFrozenOverlay(cx, cy - 34, 26, left, now);
        continue;
      }

      const r = 15.5 * scale;
      drawBombBody(cx, cy, r, ch, flashing, now, shadowY);

      // Bomba extra (+bomba): aro dourado e marca “+”
      if (b.kind === 'extra') {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 215, 110, 0.95)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 2.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffd766';
        ctx.beginPath();
        ctx.arc(cx + r * 0.86, cy + r * 0.86, 4.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#3a2400';
        ctx.font = '900 7px Nunito, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('+', cx + r * 0.86, cy + r * 0.86 + 0.3);
        ctx.restore();
      }

      if (frozen) drawFrozenOverlay(cx, cy, r, left, now);
    }
  }

  // -------------------------------------------------------------------------
  // Personagens, chamas e partículas
  // -------------------------------------------------------------------------
  // Apelido sobre o personagem — vale para TODOS os jogadores (humanos e
  // bots), com a mesma fonte, contorno e posição relativa à arte. O texto é
  // sanitizado (sem caracteres de controle nem < >) e truncado com reticências
  // uma única vez por nome (cache), sem medir texto a cada quadro.
  // =========================================================================
  // Canvas da arena — personagens, artes, pré-cargas, buffs e mira
  // Apelidos, artes dos personagens, FX de bomba, escudo, Neve/Maga, efeitos, bomba na mão, prévia da mira e drawPlayer.
  // =========================================================================
  const NICK_FONT = '800 10px Nunito, system-ui, sans-serif';
  const NICK_MAX_W = 82;
  const NICK_LINE_H = 12;
  const BOT_NAME_OFFSET = { robo: 34, neve: 37, maga: 47, lancador: 39, revenante: 40 };
  // Porte de cada arte no canvas (mesma altura/topo e pés na mesma linha).
  const BOT_ART_FIT = {
    robo: { size: 48, dx: -0.5, dy: -0.62 },
    neve: { size: 56, dx: -0.5, dy: -0.61 },
    maga: { size: 66, dx: -0.525, dy: -0.665 },
    lancador: { size: 58, dx: -0.5, dy: -0.63 },
    revenante: { size: 62, dx: -0.5, dy: -0.66 },
  };
  // VFX do Revenante (8 SVGs autocontidos em assets/fx/revenante/).
  const REV_FX_URLS = {
    projetil: 'assets/fx/revenante/projetil.svg',
    rastro: 'assets/fx/revenante/rastro.svg',
    luz: 'assets/fx/revenante/luz-projetil.svg',
    brilho: 'assets/fx/revenante/brilho-arma.svg',
    contorno: 'assets/fx/revenante/contorno-tijolo.svg',
    muzzle: 'assets/fx/revenante/muzzle-sheet.svg',
    impacto: 'assets/fx/revenante/impacto-sheet.svg',
    desintegrar: 'assets/fx/revenante/desintegrar-sheet.svg',
  };
  const REV_FX = {};
  for (const k of Object.keys(REV_FX_URLS)) {
    const im = new Image();
    im.src = REV_FX_URLS[k];
    REV_FX[k] = im;
  }
  const nickCache = new Map();
  function cleanNick(raw) {
    return String(raw == null ? '' : raw)
      .replace(/[\u0000-\u001f\u007f<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function nickLabel(raw) {
    const key = String(raw == null ? '' : raw);
    const hit = nickCache.get(key);
    if (hit) return hit;
    const clean = cleanNick(key);
    let label = { text: '', w: 0 };
    if (clean) {
      ctx.save();
      ctx.font = NICK_FONT;
      let text = clean;
      let w = ctx.measureText(text).width;
      if (w > NICK_MAX_W) {
        const ell = '…';
        let lo = 1;
        let hi = clean.length;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (ctx.measureText(clean.slice(0, mid).trimEnd() + ell).width <= NICK_MAX_W) lo = mid;
          else hi = mid - 1;
        }
        text = clean.slice(0, lo).trimEnd() + ell;
        w = ctx.measureText(text).width;
      }
      ctx.restore();
      label = { text, w };
    }
    if (nickCache.size >= 64) nickCache.clear();
    nickCache.set(key, label);
    return label;
  }
  function nickOverlaps(placed, x, ny, w) {
    for (const r of placed) {
      if (Math.abs(r.x - x) < (r.w + w) / 2 + 3 && Math.abs(r.ny - ny) < NICK_LINE_H) return true;
    }
    return false;
  }
  // Distribuição dos apelidos antes do desenho: prioridade para o jogador
  // local e depois para o menor slot; em colisão o nome sobe uma linha (12 px)
  // e, se ainda colidir, é omitido — tudo determinístico.
  function layoutNickPlates(entries) {
    const order = entries.slice().sort((a, b) => (Number(b.isMe) - Number(a.isMe)) || ((a.p.slot || 0) - (b.p.slot || 0)));
    const placed = [];
    for (const e of order) {
      const label = nickLabel(e.p.name);
      if (!label.text) continue;
      const pchar = charInfo(e.p.char).id;
      const baseNy = Math.max(11, e.by - (BOT_NAME_OFFSET[pchar] || 34));
      const nx = Math.max(label.w / 2 + 3, Math.min(W - label.w / 2 - 3, e.x));
      let ny = baseNy;
      let ok = false;
      for (let tries = 0; tries < 2; tries++) {
        if (!nickOverlaps(placed, nx, ny, label.w)) { ok = true; break; }
        ny = Math.max(11, ny - NICK_LINE_H);
      }
      if (!ok) continue;
      e.nameX = nx;
      e.nameNy = ny;
      placed.push({ x: nx, ny, w: label.w });
    }
  }

  function drawPlayers(snap, now, dtMs) {
    const elapsed = now - S.snapAt;
    const L = S.local;
    const k = 1 - Math.exp(-Math.max(1, dtMs) / 38);
    const alive = new Set();
    const entries = [];
    for (const p of snap.players) {
      if (!p.inRound || !p.alive) {
        S.remote.delete(p.id);
        continue;
      }
      alive.add(p.id);
      // Jogador controlado aqui: desenha direto da simulação local (sem esperar o servidor).
      if (L.active && S.you && p.id === S.you.id) {
        entries.push({ p, x: L.x, y: L.y, moving: L.moving, frac: L.walk / TILE, dir: L.dir || p.dir, isMe: true });
        continue;
      }
      // Demais jogadores (outros humanos e bots): posição contínua x/y do
      // snapshot (em px) + a mesma suavização; a animação de andar vem do
      // deslocamento suavizado (bots e humanos usam o mesmo ramo).
      const tx = Number.isFinite(p.x) ? p.x : (p.cx + 0.5) * TILE;
      const ty = Number.isFinite(p.y) ? p.y : (p.cy + 0.5) * TILE;
      const gridMoving = p.nx !== p.cx || p.ny !== p.cy;
      let r = S.remote.get(p.id);
      if (!r) {
        r = { x: tx, y: ty, walk: 0, moving: false };
        S.remote.set(p.id, r);
      }
      const px = r.x;
      const py = r.y;
      const distT = Math.hypot(tx - r.x, ty - r.y);
      if (distT > 130) {
        r.x = tx;
        r.y = ty;
      } else {
        r.x += (tx - r.x) * k;
        r.y += (ty - r.y) * k;
      }
      const moved = Math.hypot(r.x - px, r.y - py);
      if (moved > 0.05) r.walk += moved;
      const moving = moved > 0.05 || gridMoving;
      r.moving = moving;
      entries.push({ p, x: r.x, y: r.y, moving, frac: r.walk / TILE, dir: undefined, isMe: false });
    }
    for (const id of [...S.remote.keys()]) {
      if (!alive.has(id)) S.remote.delete(id);
    }
    // Altura do balanço (mesma fórmula do desenho) para posicionar o apelido
    // e resolver sobreposições antes de desenhar os personagens.
    for (const e of entries) {
      const bob = e.moving ? -Math.abs(Math.sin(e.frac * Math.PI)) * 2.4 : Math.sin(now * 0.004 + (e.p.slot || 0) * 1.7) * 1.1;
      e.by = e.y + bob;
      e.nameX = null;
      e.nameNy = null;
    }
    layoutNickPlates(entries);
    for (const e of entries) {
      drawPlayer(e.p, e.x, e.y, e.moving, e.frac, now, e.dir, e.by, e.nameX, e.nameNy);
    }
  }

  // Arte personalizada dos bots (carregada sob demanda e desenhada no canvas):
  // uma arte de arena por personagem (CHAR_ORDER) e dificuldade.
  const botArtCache = new Map();
  function botArtImage(level, char = 'robo') {
    const url = botArtUrl(level, char);
    let img = botArtCache.get(url);
    if (!img) {
      img = new Image();
      img.src = url;
      botArtCache.set(url, img);
    }
    return img;
  }
  function preloadBotArt() {
    for (const lv of Object.keys(BOT_LEVELS)) {
      for (const ch of BOT_CHAR_IDS) botArtImage(lv, ch);
    }
  }
  // Arte de arena dos personagens no canvas: todos têm os 4 sprites
  // direcionais próprios (CHAR_DIR_ARTS, gerado do manifesto; códigos
  // 1=cima, 2=baixo/frente, 3=esquerda, 4=direita); os bots usam botArtImage.
  const charArtCache = new Map();
  function charCanvasArtImage(ch, facing) {
    const ci = charInfo(ch);
    const dirs = CHAR_DIR_ARTS[ci.id];
    const url = dirs && (dirs[facing] || dirs[2]);
    if (!url) return null;
    let img = charArtCache.get(url);
    if (!img) {
      img = new Image();
      img.src = url;
      charArtCache.set(url, img);
    }
    return img;
  }
  function preloadCharArt() {
    for (const ch of CHAR_ORDER) {
      for (const dir of [1, 2, 3, 4]) charCanvasArtImage(ch, dir);
    }
  }

  // v1.5.2: arte PNG da bomba nuclear (Bomba Atômica.png) usada na queda do NUKE.
  const nukeArt = { img: null };
  function nukeArtImage() {
    if (!nukeArt.img) {
      const img = new Image();
      img.src = NUKE_IMG_URL;
      nukeArt.img = img;
    }
    return nukeArt.img;
  }
  function preloadNukeArt() {
    nukeArtImage();
  }

  // Arte da bomba e do spritesheet de explosão próprios de TODOS os
  // personagens (CHAR_BOMB_FX, gerado do manifesto): carregadas uma vez no
  // início; enquanto não chegam, um desenho neutro de fallback cobre o quadro.
  const charFxArt = new Map(); // `${char}:${bomb|blast}` -> HTMLImageElement | HTMLCanvasElement
  // O SVG é rasterizado uma única vez num canvas offscreen: desenhar o SVG
  // direto com drawImage a cada quadro re-rasteriza a arte inteira (até ~50×
  // mais caro que copiar um bitmap) e derrubava o FPS com a granada/explosão.
  function charFxRasterize(img) {
    try {
      const w = img.naturalWidth, h = img.naturalHeight;
      if (!(w > 0 && h > 0) || typeof document === 'undefined' || !document.createElement) return null;
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const c = cv.getContext('2d');
      if (!c) return null;
      c.drawImage(img, 0, 0, w, h);
      return cv;
    } catch (_) {
      return null;
    }
  }
  function charFxImage(ch, slot, url) {
    const key = ch + ':' + slot;
    let img = charFxArt.get(key);
    if (!img) {
      img = new Image();
      img.__failed = false;
      img.onload = () => {
        const cv = charFxRasterize(img);
        if (cv) charFxArt.set(key, cv);
      };
      img.onerror = () => { img.__failed = true; };
      img.src = url;
      charFxArt.set(key, img);
    }
    return img;
  }
  function charFxReady(ch, slot) {
    const img = charFxArt.get(ch + ':' + slot);
    if (img && img.tagName === 'CANVAS') return true;
    return !!(img && !img.__failed && img.complete && img.naturalWidth > 0);
  }
  function preloadCharFx() {
    for (const ch of Object.keys(CHAR_BOMB_FX)) {
      charFxImage(ch, 'bomb', CHAR_BOMB_FX[ch].art);
      charFxImage(ch, 'blast', CHAR_BOMB_FX[ch].blastSheet);
    }
  }
  // v1.13 (consumo): as artes da partida (bots, personagens, NUKE e FX de
  // bomba/explosão) saem do carregamento inicial e são baixadas ao entrar no
  // lobby/partida — tempo de sobra antes de aparecerem no canvas.
  let matchArtPreloaded = false;
  function preloadMatchArt() {
    if (matchArtPreloaded) return;
    matchArtPreloaded = true;
    preloadBotArt();
    preloadCharArt();
    preloadNukeArt();
    preloadCharFx();
    // Os Image de REV_FX já disparam o carregamento ao serem criados.
  }

  // -------------------------------------------------------------------------
  // Artes dos personagens (Robô, Boneco de Neve e Maga) desenhadas no canvas
  // -------------------------------------------------------------------------
  function starPath(cx, cy, spikes, outer, inner, rot) {
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = rot + (i * Math.PI) / spikes - Math.PI / 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  function drawShieldBubble(x, by, now, left) {
    const pulse = 0.82 + 0.18 * Math.sin(now * 0.012);
    const edge = left < 650 ? 0.55 + 0.45 * Math.abs(Math.sin(now * 0.025)) : 1;
    const r = 24.5 + Math.sin(now * 0.006) * 1.2;
    ctx.save();
    const g = ctx.createRadialGradient(x, by - 2, r * 0.3, x, by - 2, r);
    g.addColorStop(0, 'rgba(120, 225, 255, 0.03)');
    g.addColorStop(0.68, 'rgba(90, 205, 255, 0.16)');
    g.addColorStop(0.93, `rgba(150, 236, 255, ${0.42 * pulse * edge})`);
    g.addColorStop(1, 'rgba(220, 250, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, by - 2, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(176, 242, 255, ${0.85 * edge})`;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(x, by - 2, r - 1.4, now * 0.002, now * 0.002 + Math.PI * 1.55);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.6 * edge})`;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(x, by - 2, r - 5, -now * 0.002, -now * 0.002 + Math.PI * 1.8);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 3; i++) {
      const a = now * 0.004 + (i * Math.PI * 2) / 3;
      const sx = x + Math.cos(a) * (r - 2);
      const sy = by - 2 + Math.sin(a) * (r - 2);
      ctx.fillStyle = `rgba(225, 252, 255, ${0.85 * edge})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  // =========================================================================
  // Canvas da arena — efeitos dos personagens, bomba na mão, mira e drawPlayer
  // Vulto da Maga, buffs/auras, bomba segurada, prévia da mira e desenho do jogador.
  // =========================================================================

  // Vulto da Maga (v1.4.1): silhueta espectral roxa que permanece no ponto de
  // partida (e no caminho) por alguns instantes, subindo e se dissolvendo.
  function drawBlinkGhosts(now) {
    for (const g of S.blinkGhosts) {
      if (g.delay > 0) continue;
      const t = Math.min(1, g.life / g.maxLife);
      const fade = Math.pow(1 - t, 1.5);
      const rise = t * 11;
      ctx.save();
      ctx.globalAlpha = 0.62 * fade;
      ctx.shadowColor = 'rgba(196, 120, 255, 0.95)';
      ctx.shadowBlur = 16;
      // anel arcano no chão
      ctx.strokeStyle = `rgba(222, 158, 255, ${0.8 * fade})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(g.x, g.y + 15.5, 16 + t * 6, 5.6 + t * 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      const art = charCanvasArtImage('maga', g.dir);
      if (art && art.complete && art.naturalWidth > 0) {
        const fit = BOT_ART_FIT.maga || BOT_ART_FIT.robo;
        ctx.drawImage(art, g.x + fit.dx * fit.size, g.y - rise + fit.dy * fit.size, fit.size, fit.size);
      }
      ctx.restore();
    }
  }

  // v1.5: efeitos visuais dos power-ups temporários empilháveis (até 3×):
  // +velocidade (azul, linhas/faíscas de vento e anéis) e +alcance (laranja,
  // halo quente, anéis de calor e brasas orbitando). Cada acúmulo aumenta a
  // intensidade (mais elementos, maiores e mais brilhantes).
  function drawPlayerBuffs(p, x, y, by, now) {
    const speed = Math.max(0, Math.min(3, p.speed || 0));
    const range = Math.max(0, Math.min(3, (p.range || 1) - 1));
    if (!speed && !range) return;
    const seed = (p.slot || 0) * 1.7;
    ctx.save();
    ctx.lineCap = 'round';
    if (range > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.006 + seed);
      const haloR = 20 + range * 4 + pulse * 2;
      const halo = ctx.createRadialGradient(x, by, 4, x, by, haloR);
      halo.addColorStop(0, `rgba(255, 150, 50, ${0.16 + range * 0.055})`);
      halo.addColorStop(0.6, `rgba(255, 90, 30, ${0.06 + range * 0.03})`);
      halo.addColorStop(1, 'rgba(255, 90, 30, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(x, by, haloR, 0, Math.PI * 2);
      ctx.fill();
      // anéis de calor no chão (um por acúmulo)
      for (let i = 0; i < range; i++) {
        const rw = 18 + i * 4.5 + Math.sin(now * 0.005 + i * 1.3 + seed) * 1.2;
        ctx.strokeStyle = `rgba(255, ${150 - i * 20}, ${60 + i * 15}, ${0.5 - i * 0.09})`;
        ctx.lineWidth = 1.8 + (range - i) * 0.35;
        ctx.beginPath();
        ctx.ellipse(x, y + 15.5, rw, rw * 0.38, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      // brasas orbitando (2 por nível + 2)
      const embers = 2 + range * 2;
      for (let i = 0; i < embers; i++) {
        const a = now * (0.0025 + range * 0.0005) + (i * Math.PI * 2) / embers + seed;
        const radX = 19 + (i % 2) * 4 + range * 1.5;
        const radY = 15 + (i % 3) * 2;
        const ex = x + Math.cos(a) * radX;
        const ey = by + Math.sin(a) * radY + Math.sin(now * 0.008 + i * 2.1) * 2;
        const sz = 1.6 + range * 0.55 + (i % 3) * 0.5;
        ctx.fillStyle = i % 2 ? 'rgba(255, 206, 96, 0.9)' : 'rgba(255, 110, 45, 0.85)';
        ctx.beginPath();
        ctx.arc(ex, ey, sz, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 150, 60, 0.5)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - Math.cos(a) * (3 + range), ey - Math.sin(a) * (2 + range * 0.6) - 2);
        ctx.stroke();
      }
    }
    if (speed > 0) {
      // anéis/linhas de velocidade correndo ao redor (um por nível)
      for (let i = 0; i < speed; i++) {
        const rot = now * (0.004 + speed * 0.0008) + i * ((Math.PI * 2) / speed) + seed;
        ctx.strokeStyle = `rgba(120, 235, 255, ${0.38 + speed * 0.1 - i * 0.05})`;
        ctx.lineWidth = 1.6 + speed * 0.35;
        ctx.beginPath();
        ctx.ellipse(
          x, y + 15.5, 21 + i * 2.5 + speed, 7.5 + i * 1.2 + speed * 0.6,
          0, rot, rot + Math.PI * (0.55 + speed * 0.12)
        );
        ctx.stroke();
      }
      // faíscas de vento (nível + 2)
      const streaks = speed + 2;
      for (let i = 0; i < streaks; i++) {
        const a = -now * (0.006 + speed * 0.0012) + (i * Math.PI * 2) / streaks + seed;
        const radX = 22 + speed * 2 + (i % 2) * 3;
        const radY = 15 + speed * 1.5;
        const sx = x + Math.cos(a) * radX;
        const sy = by + Math.sin(a) * radY;
        const len = 4 + speed * 1.8;
        ctx.strokeStyle = `rgba(170, 245, 255, ${0.55 + speed * 0.12})`;
        ctx.lineWidth = 1.6 + speed * 0.3;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(a) * len, sy + Math.sin(a) * len * 0.5 - 1);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // v1.8: auras dos efeitos do Raio — faíscas brancas orbitando no
  // Supercharged; estrelas/faíscas prateadas no Shock e no Atordoamento.
  function drawBoltAuras(p, x, by, now) {
    const elapsed = Math.max(0, now - S.snapAt);
    const scLeft = p.supercharged ? Math.max(0, (p.supercharged.left || 0) - elapsed) : 0;
    // v2: stun do Tiro Desintegrador (Revenante) usa só stunLeft — mostra as
    // mesmas estrelas prateadas do Shock para indicar os 1 s de atordoamento.
    const shockLeft = Math.max(
      0,
      (p.shockLeft || 0) - elapsed,
      (p.stunLeft || 0) - elapsed,
    );
    const dazeLeft = Math.max(0, (p.dazeLeft || 0) - elapsed);
    const cdLeft = Math.max(0, (p.boltCdLeft || 0) - elapsed);
    if (scLeft <= 0 && shockLeft <= 0 && dazeLeft <= 0 && cdLeft <= 0) return;
    const seed = (p.slot || 0) * 1.7;
    ctx.save();
    ctx.lineCap = 'round';
    if (scLeft > 0) {
      const pot = (p.supercharged && p.supercharged.potency) || 0.4;
      const n = 7 + Math.round(pot * 5);
      const pulse = 0.6 + 0.4 * Math.sin(now * 0.012 + seed);
      // halo branco-prateado curto
      const halo = ctx.createRadialGradient(x, by - 2, 4, x, by - 2, 24 + pot * 6);
      halo.addColorStop(0, `rgba(255, 255, 255, ${(0.2 + 0.12 * pulse).toFixed(3)})`);
      halo.addColorStop(0.55, `rgba(224, 230, 240, ${(0.12 + 0.06 * pulse).toFixed(3)})`);
      halo.addColorStop(1, 'rgba(224, 230, 240, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(x, by - 2, 26 + pot * 6, 0, Math.PI * 2);
      ctx.fill();
      // faíscas brancas orbitando (com rabinho curto)
      for (let i = 0; i < n; i++) {
        const a = now * (0.006 + 0.002 * pot) + (i * Math.PI * 2) / n + seed;
        const rx = 21 + (i % 2) * 4;
        const ry = 17 + (i % 3) * 2.5;
        const sx = x + Math.cos(a) * rx;
        const sy = by - 1 + Math.sin(a) * ry;
        const tw = 0.55 + 0.45 * Math.sin(now * 0.02 + i * 2.3);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.55 + 0.4 * tw).toFixed(3)})`;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(a) * (3.5 + 2 * tw), sy + Math.sin(a) * (2.4 + 1.4 * tw));
        ctx.stroke();
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.7 + 0.3 * tw).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, 1.7 + 0.7 * tw, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (cdLeft > 0) {
      // v1.9: CD do Robô para receber outro raio — anel prateado que esvazia
      // no chão + segundos restantes acima do personagem (vale para o jogador
      // e para os bots; some quando o raio fica liberado de novo).
      const frac = Math.min(1, cdLeft / 12000);
      const a0 = -Math.PI / 2;
      ctx.strokeStyle = 'rgba(190, 204, 228, 0.34)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(x, by + 15.5, 20, 7.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(x, by + 15.5, 20, 7.5, 0, a0, a0 + Math.PI * 2 * frac);
      ctx.stroke();
      const label = `CD ${Math.ceil(cdLeft / 1000)}s`;
      const ty = p.bot ? by - 46 : by - 30;
      ctx.font = '900 11px Nunito, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(8, 11, 24, 0.9)';
      ctx.strokeText(label, x, ty);
      ctx.fillStyle = '#e8eefc';
      ctx.fillText(label, x, ty);
    }
    if (shockLeft > 0) {
      // faíscas/estrelas prateadas piscando ao redor (Shock)
      const n = 5;
      for (let i = 0; i < n; i++) {
        const a = -now * 0.009 + (i * Math.PI * 2) / n + seed;
        const sx = x + Math.cos(a) * 23;
        const sy = by - 4 + Math.sin(a) * 15;
        const tw = 0.5 + 0.5 * Math.sin(now * 0.024 + i * 1.9);
        ctx.fillStyle = `rgba(240, 243, 248, ${(0.5 + 0.45 * tw).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, 1.5 + 1.1 * tw, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(214, 220, 230, ${(0.45 * tw).toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(sx - 4, sy); ctx.lineTo(sx + 4, sy);
        ctx.moveTo(sx, sy - 4); ctx.lineTo(sx, sy + 4);
        ctx.stroke();
      }
    }
    if (dazeLeft > 0) {
      // estrelas girando sobre a cabeça (Atordoamento do Nuke)
      const n = 4;
      for (let i = 0; i < n; i++) {
        const a = now * 0.007 + (i * Math.PI * 2) / n + seed;
        const sx = x + Math.cos(a) * 15;
        const sy = by - 30 + Math.sin(a) * 5;
        const tw = 0.6 + 0.4 * Math.sin(now * 0.018 + i * 2.1);
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.6 + 0.35 * tw).toFixed(3)})`;
        starPath(sx, sy, 5, 4.2 + 1.2 * tw, 1.8, a);
        ctx.strokeStyle = 'rgba(205, 212, 224, 0.7)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // v1.9: bomba segurada na mira de arremesso — desenhada na mão, com o pavio real
  // (sem reiniciar) e uma aura âmbar enquanto está na mira.
  function drawHeldBomb(p, x, by, facing, now) {
    const snap = S.snap;
    if (!snap || !Array.isArray(snap.bombs)) return;
    let b = null;
    for (let i = 0; i < snap.bombs.length; i++) {
      if (snap.bombs[i].held === p.id) { b = snap.bombs[i]; break; }
    }
    if (!b) return;
    const fv = DIR_VEC[facing] || DIR_VEC[2];
    const hx = x + fv[0] * 14;
    const hy = by - 4 + fv[1] * 9;
    const elapsed = Math.max(0, now - S.snapAt);
    const left = Math.max(0, (b.left || 0) - elapsed);
    const fuseTotal = Number.isFinite(b.fuseMs) && b.fuseMs > 0 ? b.fuseMs : FUSE_MS;
    const urgency = 1 - Math.min(1, left / fuseTotal);
    const flashing = left < 520 && Math.sin(now * 0.04) > 0;
    const r = 13.5 + 0.9 * Math.sin(now * (0.012 + Math.max(0, urgency) * 0.02));
    ctx.save();
    ctx.globalAlpha = 0.55 + 0.25 * Math.sin(now * 0.012);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -(now * 0.02) % 16;
    ctx.beginPath();
    ctx.arc(hx, hy, r + 5.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    drawBombBody(hx, hy, r, charInfo(b.char).id, flashing, now, null);
    if (b.kind === 'extra') {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 215, 110, 0.95)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hy, r + 2.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // chama do pavio
    const fx = hx + r * 0.72;
    const fy = hy - r * 0.82;
    const flick = 0.8 + Math.random() * 0.5;
    ctx.fillStyle = 'rgba(255, 180, 60, 0.5)';
    ctx.beginPath();
    ctx.arc(fx, fy, 5.5 * flick, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe28a';
    ctx.beginPath();
    ctx.arc(fx, fy, 2.4 * flick, 0, Math.PI * 2);
    ctx.fill();
  }

  // v1.9: prévia da mira de arremesso (qualquer personagem com ability.kind
  // 'throw') — trajetória em arco tracejada vermelha
  // até a casa de pouso + cruz da área de explosão (alcance da bomba, para em
  // parede/borda, tijolo incluído e para as chamas), recortada ao mapa.
  function drawAimPreview(snap, now) {
    if (!isLocalAiming()) { Aim.target = null; return; }
    const me = localMe();
    if (!me) return;
    const target = computeAimTarget(now);
    Aim.target = target;
    // Origem da prévia = casa autoritativa (mesma do alvo e do servidor).
    const [ocx0, ocy0] = localCellForAim(me);
    const ox = (ocx0 + 0.5) * TILE;
    const oy = (ocy0 + 0.5) * TILE;
    ctx.save();
    if (!target) {
      // Sem casa válida: não dá para confirmar (o servidor recusaria NO_SPACE).
      ctx.strokeStyle = 'rgba(255, 82, 62, 0.92)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(ox, oy, TILE * 0.55, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '900 11px Nunito, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(10, 12, 24, 0.85)';
      ctx.strokeText('SEM ALVO', ox, Math.max(12, oy - TILE * 0.82));
      ctx.fillStyle = 'rgba(255, 210, 140, 0.96)';
      ctx.fillText('SEM ALVO', ox, Math.max(12, oy - TILE * 0.82));
      ctx.restore();
      return;
    }
    const tx = (target.x + 0.5) * TILE;
    const ty = (target.y + 0.5) * TILE;
    let range = Math.max(1, me.range || 1);
    if (Array.isArray(snap.bombs)) {
      for (let i = 0; i < snap.bombs.length; i++) {
        const b = snap.bombs[i];
        if (b.id === me.aimBombId || b.held === me.id) { range = Math.max(1, b.range || 1); break; }
      }
    }
    const cells = throwBlastCells(snap, target.x, target.y, range);
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.012);
    // Área de explosão em cruz: preenchimento vermelho + contorno tracejado.
    for (let i = 0; i < cells.length; i++) {
      const czx = cells[i][0] * TILE;
      const czy = cells[i][1] * TILE;
      const isLand = cells[i][0] === target.x && cells[i][1] === target.y;
      ctx.fillStyle = isLand
        ? `rgba(255, 102, 62, ${(0.30 + 0.08 * pulse).toFixed(3)})`
        : `rgba(255, 60, 48, ${(0.16 + 0.05 * pulse).toFixed(3)})`;
      ctx.fillRect(czx + 2.5, czy + 2.5, TILE - 5, TILE - 5);
      ctx.strokeStyle = isLand ? 'rgba(255, 226, 154, 0.96)' : 'rgba(255, 96, 78, 0.86)';
      ctx.lineWidth = isLand ? 2.6 : 1.8;
      ctx.setLineDash(isLand ? [6, 4] : [4, 5]);
      ctx.lineDashOffset = -(now * 0.02) % 20;
      ctx.strokeRect(czx + 3.5, czy + 3.5, TILE - 7, TILE - 7);
    }
    ctx.setLineDash([]);
    // Trajetória em arco até a casa de pouso.
    const sx0 = ox;
    const sy0 = oy - 4;
    const dx = tx - sx0;
    const dy = ty - sy0;
    const dist = Math.hypot(dx, dy);
    const lift = 22 + Math.min(52, dist * 0.28);
    const cpx = (sx0 + tx) / 2;
    const cpy = Math.max(8, (sy0 + ty) / 2 - lift);
    ctx.lineCap = 'round';
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -(now * 0.018) % 18;
    ctx.strokeStyle = 'rgba(16, 6, 8, 0.62)';
    ctx.lineWidth = 7.5;
    ctx.beginPath();
    ctx.moveTo(sx0, sy0);
    ctx.quadraticCurveTo(cpx, cpy, tx, ty);
    ctx.stroke();
    ctx.strokeStyle = '#ff5a3c';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(sx0, sy0);
    ctx.quadraticCurveTo(cpx, cpy, tx, ty);
    ctx.stroke();
    ctx.setLineDash([3, 11]);
    ctx.lineDashOffset = -(now * 0.03) % 14;
    ctx.strokeStyle = '#ffe29a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(sx0, sy0);
    ctx.quadraticCurveTo(cpx, cpy, tx, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    // Ponta da seta junto ao alvo.
    const ang = Math.atan2(ty - cpy, tx - cpx);
    const ax = tx - Math.cos(ang) * 12;
    const ay = ty - Math.sin(ang) * 12;
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(ang);
    ctx.fillStyle = '#ff5a3c';
    ctx.strokeStyle = 'rgba(16, 6, 8, 0.72)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(-5, -7);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-5, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // Retículo na casa de pouso.
    ctx.strokeStyle = 'rgba(255, 228, 160, 0.98)';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -(now * 0.02) % 18;
    ctx.beginPath();
    ctx.arc(tx, ty, TILE * 0.3 + 1.5 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(tx - 9, ty);
    ctx.lineTo(tx + 9, ty);
    ctx.moveTo(tx, ty - 9);
    ctx.lineTo(tx, ty + 9);
    ctx.stroke();
    // Distância em casas acima do alvo.
    const ocx = Math.floor(ox / TILE);
    const ocy = Math.floor(oy / TILE);
    const distCells = Math.max(Math.abs(target.x - ocx), Math.abs(target.y - ocy));
    const label = `${distCells} ${distCells > 1 ? 'casas' : 'casa'}`;
    const ly = Math.max(11, ty - TILE * 0.62);
    ctx.font = '900 10px Nunito, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8, 10, 20, 0.88)';
    ctx.strokeText(label, tx, ly);
    ctx.fillStyle = '#ffe29a';
    ctx.fillText(label, tx, ly);
    ctx.restore();
  }

  function drawPlayer(p, x, y, moving, frac, now, dirOverride, byOverride, nameX, nameNy) {
    const isMe = S.you && p.id === S.you.id;
    const facing = dirOverride != null ? dirOverride : p.dir;

    const bob = moving ? -Math.abs(Math.sin(frac * Math.PI)) * 2.4 : Math.sin(now * 0.004 + (p.slot || 0) * 1.7) * 1.1;
    const by = byOverride != null ? byOverride : y + bob;

    // v1.5: efeitos visuais de +velocidade / +alcance (atrás do personagem)
    drawPlayerBuffs(p, x, y, by, now);

    // Personagens são SEMPRE desenhados pela arte própria em sprite: bots usam
    // a arte de arena do personagem × dificuldade (botArtImage) e humanos usam
    // o sprite direcional do personagem (CHAR_DIR_ARTS, 1=cima..4=direita).
    const pchar = charInfo(p.char).id;
    const fit = BOT_ART_FIT[pchar] || BOT_ART_FIT.robo;
    let art = p.bot ? botArtImage(p.botLevel, pchar) : null;
    if (!art || !art.complete || !art.naturalWidth) art = charCanvasArtImage(pchar, facing);
    if (art && art.complete && art.naturalWidth > 0) {
      ctx.drawImage(art, x + fit.dx * fit.size, by + fit.dy * fit.size, fit.size, fit.size);
    }
    // v2: brilho da arma do Revenante logo após o próprio corpo — quem for
    // desenhado depois (personagem na frente) cobre o brilho junto.
    drawRevWeaponGlow(p, x, by, facing, now);

    // Escudo do Robô: bolha de força translúcida enquanto estiver ativo —
    // vale para o jogador e para os bots (todos usam a mesma habilidade).
    // Só o Robô tem escudo e o tempo decorrido nunca é negativo: o timestamp
    // do rAF pode ser anterior ao S.snapAt (mensagem processada depois do
    // início do quadro); sem o clamp, o delta negativo virava shieldLeft > 0
    // para todo personagem e a bolha piscava por 1 quadro em Maga/Neve/Robô.
    const shieldLeft = pchar === 'robo' && p.shieldLeft > 0
      ? Math.max(0, p.shieldLeft - Math.max(0, now - S.snapAt))
      : 0;
    if (shieldLeft > 0) drawShieldBubble(x, by, now, shieldLeft);

    // v1.8: auras do Raio (Supercharged branco; Shock/Atordoamento prateados).
    drawBoltAuras(p, x, by, now);

    // v1.9: bomba na mão do Lançador (visível para todos, com pavio correndo).
    drawHeldBomb(p, x, by, facing, now);

    // Apelido de todos os jogadores (humanos e bots), logo acima da arte de
    // cada personagem (a Maga tem o chapéu alto), sempre dentro da área segura
    // do canvas; posição final e prioridade vêm de layoutNickPlates.
    if (nameNy != null && nameX != null) {
      const label = nickLabel(p.name);
      if (label.text) {
        ctx.save();
        ctx.font = NICK_FONT;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(8, 11, 24, 0.88)';
        ctx.strokeText(label.text, nameX, nameNy);
        ctx.fillStyle = '#f4f7ff';
        ctx.fillText(label.text, nameX, nameNy);
        ctx.restore();
      }
    }

    // A seta do jogador local fica acima do apelido para não cobrir o texto.
    if (isMe) {
      const nickBase = nameNy != null ? nameNy : Math.max(11, by - (BOT_NAME_OFFSET[pchar] || 34));
      const ay = Math.max(4, nickBase - 20) + Math.sin(now * 0.006) * 2;
      ctx.fillStyle = '#ffcf5c';
      ctx.strokeStyle = 'rgba(40, 22, 0, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, ay + 8);
      ctx.lineTo(x - 6, ay - 1);
      ctx.lineTo(x + 6, ay - 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  // =========================================================================
  // Revenante — VFX do Tiro Desintegrador
  // Âncoras do cano, contornos ciano (anel oco pré-renderizado), projéteis,
  // rastro, luz, muzzle, impacto e desintegração com fade (ver docs/revenante/vfx.md).
  // =========================================================================
  const REV_DIR_ANCHOR = {
    4: { cap: [106, 87], tip: [110.5, 87], rot: 0, vx: 1, vy: 0 },
    3: { cap: [21, 87], tip: [17, 87], rot: Math.PI, vx: -1, vy: 0 },
    1: { cap: [115.5, 36], tip: [115.5, 32.5], rot: -Math.PI / 2, vx: 0, vy: -1 },
    2: { cap: [111, 117.5], tip: [111, 121.5], rot: Math.PI / 2, vx: 0, vy: 1 },
  };
  function revMuzzleAnchor(x, by, dir, fit) {
    const f = fit || BOT_ART_FIT.revenante;
    const A = REV_DIR_ANCHOR[dir] || REV_DIR_ANCHOR[4];
    const s = f.size / 128;
    const bx = x + f.dx * f.size;
    const byy = by + f.dy * f.size;
    const capX = bx + A.cap[0] * s, capY = byy + A.cap[1] * s;
    const tipX = bx + A.tip[0] * s, tipY = byy + A.tip[1] * s;
    return { capX, capY, tipX, tipY, rot: A.rot, spawnX: tipX + A.vx * 10, spawnY: tipY + A.vy * 10 };
  }
  function revRotOf(dir) { return (REV_DIR_ANCHOR[dir] || REV_DIR_ANCHOR[4]).rot; }
  // Bocal da arma nas artes de arena dos bots (pose frontal única por
  // dificuldade, espaço 128×128; docs/revenante/arte.md §4.2). O brilho do
  // bot fica parado nesse ponto, sem seguir os sprites direcionais do jogador.
  const REV_BOT_MUZZLE = {
    easy: [116.1, 103.5],
    medium: [119.5, 111.2],
    hard: [121.3, 108.3],
  };
  function revGlowAnchor(p, x, by, facing) {
    const fit = BOT_ART_FIT.revenante;
    if (p.bot) {
      const art = botArtImage(p.botLevel, 'revenante');
      if (art && art.complete && art.naturalWidth > 0) {
        const mz = REV_BOT_MUZZLE[p.botLevel] || REV_BOT_MUZZLE.medium;
        const s = fit.size / 128;
        return {
          capX: x + fit.dx * fit.size + mz[0] * s,
          capY: by + fit.dy * fit.size + mz[1] * s,
        };
      }
    }
    const m = revMuzzleAnchor(x, by, facing, fit);
    return { capX: m.capX, capY: m.capY };
  }
  function revDisintU(d, now) { return Math.max(0, Math.min(1, (now - d.at) / 680)); }
  function revFadeAlvo(u) { return Math.pow(1 - u, 1.3); }
  function revSmoothstep(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }
  function revAlphaContorno(u) { return 1 - revSmoothstep(0.30, 0.90, u); }
  function revLabEscuro(now) {
    const ls = labLocalState(now);
    if (!ls) return 0;
    return Math.max(0, Math.min(1, Number(ls.st.darkness) || 0));
  }
  function revProjectilesVisiveis(now) {
    const out = [];
    for (const e of S.revProjs || []) {
      const dist = Math.max(0, Math.min(e.maxDist, (now - e.startLocal) * e.speed));
      out.push({
        id: e.id, x: e.sx + e.dx * dist, y: e.sy + e.dy * dist,
        dir: e.dir, rot: revRotOf(e.dir), dx: e.dx, dy: e.dy,
      });
    }
    return out;
  }
  // v2: brilho da arma desenhado JUNTO com o personagem (em drawPlayer, logo
  // após o sprite) — assim ele respeita a ordem de desenho: se o corpo do
  // Revenante está atrás de outro personagem, quem está na frente cobre o
  // brilho também. No escuro do Laboratório, só o próprio Revenante vê o
  // brilho da sua arma (os dos outros não denunciam ninguém); para quem não
  // tem visão local (morto/espectador) a arena fica só parcialmente escura e
  // os brilhos aparecem normalmente.
  function drawRevWeaponGlow(p, x, by, facing, now) {
    if (charInfo(p.char).id !== 'revenante') return;
    const dark = revLabEscuro(now) > 0.002;
    if (dark) {
      const hasVision = !!(S.local && S.local.active);
      const own = !!(hasVision && S.you && p.id === S.you.id);
      if (hasVision && !own) return;
    }
    const brilho = REV_FX.brilho;
    if (!brilho || !brilho.complete || !brilho.naturalWidth) return;
    const m = revGlowAnchor(p, x, by, facing);
    const firing = now < ((S.revFire && S.revFire.get(p.id)) || 0);
    const reduced = MapFx.reduced && MapFx.reduced();
    const core = firing ? 22 : 18, halo = firing ? 38 : 30;
    ctx.save();
    ctx.globalAlpha *= firing ? 1 : 0.95;
    ctx.drawImage(brilho, m.capX - core / 2, m.capY - core / 2, core, core);
    if (!reduced) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = firing ? 0.34 : 0.26;
      ctx.drawImage(brilho, m.capX - halo / 2, m.capY - halo / 2, halo, halo);
    }
    ctx.restore();
  }

  // ---- Contornos ciano (Receita A do vfx.md §5): anel oco pré-renderizado ----
  const REV_CONTOUR_PAD = 20;
  const _revTintCache = new Map();
  const _revRingCache = new Map();
  let _revBombSil = null;
  function revTintedSilhouette(imgKey, img, color) {
    const k = imgKey + '|' + color;
    let c = _revTintCache.get(k);
    if (c) return c;
    try {
      c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      const g = c.getContext('2d');
      if (!g) return null;
      g.drawImage(img, 0, 0, 128, 128);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, 128, 128);
    } catch (_) { return null; }
    if (_revTintCache.size > 48) _revTintCache.clear();
    _revTintCache.set(k, c);
    return c;
  }
  function revBombSilhouette() {
    if (_revBombSil) return _revBombSil;
    try {
      const c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      const g = c.getContext('2d');
      if (!g) return null;
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(64, 68, 31, 0, Math.PI * 2); g.fill();
      g.save();
      g.translate(78, 38);
      g.rotate(-0.65);
      g.fillRect(-7, -14, 14, 16);
      g.restore();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 8;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(82, 32);
      g.quadraticCurveTo(92, 20, 98, 16);
      g.stroke();
      _revBombSil = c;
    } catch (_) { _revBombSil = null; }
    return _revBombSil;
  }
  function revBuildContourRing(imgKey, img) {
    if (!img) return null;
    if (_revRingCache.has(imgKey)) return _revRingCache.get(imgKey);
    try {
      const N = 128 + REV_CONTOUR_PAD * 2;
      const c = document.createElement('canvas');
      c.width = N; c.height = N;
      const g = c.getContext('2d');
      if (!g) return null;
      const cyan = revTintedSilhouette(imgKey, img, '#22d8ff');
      const core = revTintedSilhouette(imgKey, img, '#c4fdff');
      if (!cyan || !core) return null;
      const OFF = [
        [1, 0], [-1, 0], [0, 1], [0, -1],
        [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
      ];
      const R = 5.2, R2 = 2.3;
      g.save();
      g.shadowColor = 'rgba(34,216,255,0.95)';
      g.shadowBlur = 12;
      for (const [ox, oy] of OFF) g.drawImage(cyan, REV_CONTOUR_PAD + ox * R, REV_CONTOUR_PAD + oy * R);
      g.restore();
      for (const [ox, oy] of OFF) g.drawImage(core, REV_CONTOUR_PAD + ox * R2, REV_CONTOUR_PAD + oy * R2);
      g.globalCompositeOperation = 'destination-out';
      g.drawImage(cyan, REV_CONTOUR_PAD, REV_CONTOUR_PAD);
      g.globalCompositeOperation = 'source-over';
      if (_revRingCache.size > 48) { _revRingCache.clear(); _revTintCache.clear(); }
      _revRingCache.set(imgKey, c);
      return c;
    } catch (_) { return null; }
  }
  function revDrawContourRing(ctx2, ring, bx, byy, size, alpha, bloom) {
    if (!ring || alpha <= 0) return;
    const s = size / 128;
    const pad = REV_CONTOUR_PAD * s;
    const full = (128 + REV_CONTOUR_PAD * 2) * s;
    ctx2.save();
    ctx2.globalAlpha *= alpha;
    ctx2.drawImage(ring, bx - pad, byy - pad, full, full);
    if (bloom) {
      ctx2.globalCompositeOperation = 'lighter';
      ctx2.globalAlpha *= 0.35;
      ctx2.drawImage(ring, bx - pad, byy - pad, full, full);
    }
    ctx2.restore();
  }
  function revDisintArt(d) {
    const ch = charInfo(d.char).id;
    const fit = BOT_ART_FIT[ch] || BOT_ART_FIT.robo;
    const face = d.dir >= 1 && d.dir <= 4 ? d.dir : 2;
    let img = d.bot ? botArtImage(d.botLevel, ch) : null;
    if (!img || !img.complete || !img.naturalWidth) img = charCanvasArtImage(ch, face);
    return { ch, fit, img };
  }
  function revContourRingForChar(d) {
    const a = revDisintArt(d);
    if (!a.img || !a.img.complete || !a.img.naturalWidth) return null;
    const key = a.img.src || (a.ch + ':' + (d.dir || 2));
    return { a, ring: revBuildContourRing(key, a.img) };
  }

  // Camada base (abaixo da escuridão do laboratório): contornos → alvos em
  // fade → desintegrar → impacto → rastro → projétil → muzzle.
  function revFxBase(now, sx, sy) {
    const disints = S.revDisints;
    const shx = sx || 0, shy = sy || 0;
    // Tremor da câmera: a camada de FX acompanha o mesmo deslocamento do mundo.
    ctx.save();
    if (shx || shy) ctx.translate(shx, shy);
    // 1) contornos
    for (const d of disints) {
      const ac = revAlphaContorno(revDisintU(d, now));
      if (ac <= 0) continue;
      if (d.target === 'brick') {
        const img = REV_FX.contorno;
        if (img && img.complete && img.naturalWidth > 0) {
          const bx = (d.x + 0.5) * TILE, byy = (d.y + 0.5) * TILE;
          ctx.save();
          ctx.globalAlpha *= ac;
          ctx.drawImage(img, bx - 32, byy - 32, 64, 64);
          ctx.restore();
        }
      } else if (d.target === 'bomb') {
        const ring = revBuildContourRing('rev:bomb', revBombSilhouette());
        const size = 72;
        const bx = d.cx - 68 * size / 128;
        const byy = d.cy - 68 * size / 128;
        revDrawContourRing(ctx, ring, bx, byy, size, ac, false);
      } else if (d.target === 'char') {
        const rc = revContourRingForChar(d);
        if (rc) {
          const size = rc.a.fit.size;
          const bx = d.x + rc.a.fit.dx * size, byy = d.y + rc.a.fit.dy * size;
          revDrawContourRing(ctx, rc.ring, bx, byy, size, ac, false);
        }
      }
    }
    // 2) alvos em fade (redesenhados na camada de FX porque o mundo já os
    // removeu). Personagem atingido NÃO some: fica atordoado por 1 s e o
    // mundo continua desenhando ele normalmente — aqui roda só o contorno e
    // a sheet de desintegrar, sem fade-out do alvo.
    for (const d of disints) {
      if (d.target === 'char') continue;
      const fa = revFadeAlvo(revDisintU(d, now));
      if (fa <= 0.001) continue;
      if (d.target === 'brick') {
        ctx.save();
        ctx.globalAlpha *= fa;
        const prevBoardCtx = boardCtxProxy.current;
        boardCtxProxy.current = null;
        try { drawBrick(d.x, d.y); } finally { boardCtxProxy.current = prevBoardCtx; }
        ctx.restore();
      } else if (d.target === 'bomb') {
        ctx.save();
        ctx.globalAlpha *= fa;
        drawCharBombArt(d.cx, d.cy, 15.5, charInfo(d.char).id, false);
        if (d.frozen) drawFrozenOverlay(d.cx, d.cy, 15.5, 999, now);
        ctx.restore();
      }
    }
    // 3) desintegrar-sheet.svg (108 px, 8 quadros de 85 ms, 680 ms)
    const dsImg = REV_FX.desintegrar;
    if (dsImg && dsImg.complete && dsImg.naturalWidth > 0) {
      for (const d of disints) {
        const t = now - d.at;
        if (t < 0 || t >= 680) continue;
        const f = Math.min(7, Math.floor(t / 85));
        ctx.drawImage(dsImg, f * 128, 0, 128, 128, d.cx - 54, d.cy - 54, 108, 108);
      }
    }
    // 4) impacto-sheet.svg (120 px, 8 quadros de 50 ms, 400 ms)
    const impImg = REV_FX.impacto;
    if (impImg && impImg.complete && impImg.naturalWidth > 0) {
      for (const im of S.revImpacts) {
        const t = now - im.at;
        if (t < 0 || t >= 400) continue;
        const f = Math.min(7, Math.floor(t / 50));
        ctx.drawImage(impImg, f * 128, 0, 128, 128, im.x - 60, im.y - 60, 120, 120);
      }
    }
    const projs = revProjectilesVisiveis(now);
    const reduced = MapFx.reduced && MapFx.reduced();
    // 5) rastro.svg (84×42, cabeça no centro do projétil)
    const rastro = REV_FX.rastro;
    if (!reduced && rastro && rastro.complete && rastro.naturalWidth > 0) {
      for (const p of projs) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha *= 0.85;
        ctx.drawImage(rastro, -84 * (116 / 128), -21, 84, 42);
        ctx.restore();
      }
    }
    // 6) projetil.svg (56×56)
    const projImg = REV_FX.projetil;
    if (projImg && projImg.complete && projImg.naturalWidth > 0) {
      for (const p of projs) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(projImg, -28, -28, 56, 56);
        ctx.restore();
      }
    }
    // 7) muzzle-sheet.svg (56×56, 6 quadros de 26,67 ms, 160 ms)
    const mz = REV_FX.muzzle;
    if (mz && mz.complete && mz.naturalWidth > 0) {
      for (const m of S.revMuzzles) {
        const t = now - m.at;
        if (t < 0 || t >= 160) continue;
        const f = Math.max(0, Math.min(5, Math.floor(t / (160 / 6))));
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.rot);
        ctx.drawImage(mz, f * 64, 0, 64, 64, -28, -28, 56, 56);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // Camada acima da escuridão: luz aditiva dos projéteis, brilho da arma de
  // todos os Revenantes e segundas passadas 'lighter' (desligadas em reduced-motion).
  function revFxGlow(now, sx, sy) {
    const reduced = MapFx.reduced && MapFx.reduced();
    const dark = revLabEscuro(now) > 0.002;
    const shx = sx || 0, shy = sy || 0;
    ctx.save();
    if (shx || shy) ctx.translate(shx, shy);
    const projs = revProjectilesVisiveis(now);
    const luz = REV_FX.luz;
    const hasLuz = !!(luz && luz.complete && luz.naturalWidth > 0);
    // 1) luz aditiva do projétil (96 px, raio 48 = 1 bloco)
    if (!reduced && hasLuz) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of projs) {
        ctx.globalAlpha = 0.42 + 0.04 * Math.sin(now * 0.012 + (p.id || 0));
        ctx.drawImage(luz, p.x - 48, p.y - 48, 96, 96);
      }
      ctx.restore();
    }
    // 2) brilho da arma: agora desenhado junto com o personagem em drawPlayer
    // (respeita a ordem de sobreposição dos corpos — ver drawRevWeaponGlow).
    if (reduced) { ctx.restore(); return; }
    // 3) 2ª passada do projétil (58 px, α 0,30)
    const projImg = REV_FX.projetil;
    if (projImg && projImg.complete && projImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of projs) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = 0.30 + 0.02 * Math.sin(now * 0.014 + (p.id || 0));
        ctx.drawImage(projImg, -29, -29, 58, 58);
        ctx.restore();
      }
      ctx.restore();
    }
    // 4) rastro acima da escuridão (lighter α 0,88)
    if (dark) {
      const rastro = REV_FX.rastro;
      if (rastro && rastro.complete && rastro.naturalWidth > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.88;
        for (const p of projs) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.drawImage(rastro, -84 * (116 / 128), -21, 84, 42);
          ctx.restore();
        }
        ctx.restore();
      }
    }
    // 5) muzzle 2ª passada (62 px, α por quadro)
    const mz = REV_FX.muzzle;
    const MZ_ALPHA = [0.30, 0.30, 0.26, 0.22, 0.16, 0.10];
    if (mz && mz.complete && mz.naturalWidth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const m of S.revMuzzles) {
        const t = now - m.at;
        if (t < 0 || t >= 160) continue;
        const f = Math.max(0, Math.min(5, Math.floor(t / (160 / 6))));
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.rot);
        ctx.globalAlpha = MZ_ALPHA[f];
        ctx.drawImage(mz, f * 64, 0, 64, 64, -31, -31, 62, 62);
        ctx.restore();
      }
      ctx.restore();
    }
    // 6) impacto 2ª passada (128 px) + luz aditiva nos primeiros 120 ms
    const impImg = REV_FX.impacto;
    const IMP_ALPHA = [0.34, 0.30, 0.26, 0.22, 0.18, 0.14, 0.10, 0.06];
    if (impImg && impImg.complete && impImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const im of S.revImpacts) {
        const t = now - im.at;
        if (t < 0 || t >= 400) continue;
        const f = Math.min(7, Math.floor(t / 50));
        ctx.globalAlpha = IMP_ALPHA[f];
        ctx.drawImage(impImg, f * 128, 0, 128, 128, im.x - 64, im.y - 64, 128, 128);
      }
      ctx.restore();
      if (hasLuz) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const im of S.revImpacts) {
          const t = now - im.at;
          if (t < 0 || t >= 120) continue;
          ctx.globalAlpha = 0.28 * (1 - t / 120);
          ctx.drawImage(luz, im.x - 60, im.y - 60, 120, 120);
        }
        ctx.restore();
      }
    }
    // 7) desintegrar 2ª passada (108 px, α por quadro)
    const dsImg = REV_FX.desintegrar;
    const DS_ALPHA = [0.32, 0.30, 0.28, 0.24, 0.20, 0.15, 0.10, 0.05];
    if (dsImg && dsImg.complete && dsImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const d of S.revDisints) {
        const t = now - d.at;
        if (t < 0 || t >= 680) continue;
        const f = Math.min(7, Math.floor(t / 85));
        ctx.globalAlpha = DS_ALPHA[f];
        ctx.drawImage(dsImg, f * 128, 0, 128, 128, d.cx - 54, d.cy - 54, 108, 108);
      }
      ctx.restore();
    }
    // 8) contorno 2ª passada (lighter α 0,33 / bloom 0,35 no anel)
    for (const d of S.revDisints) {
      const ac = revAlphaContorno(revDisintU(d, now));
      if (ac <= 0) continue;
      if (d.target === 'brick') {
        const img = REV_FX.contorno;
        if (img && img.complete && img.naturalWidth > 0) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = ac * 0.33;
          ctx.drawImage(img, (d.x + 0.5) * TILE - 32, (d.y + 0.5) * TILE - 32, 64, 64);
          ctx.restore();
        }
      } else if (d.target === 'bomb') {
        const ring = revBuildContourRing('rev:bomb', revBombSilhouette());
        const size = 72;
        revDrawContourRing(ctx, ring, d.cx - 68 * size / 128, d.cy - 68 * size / 128, size, ac, true);
      } else if (d.target === 'char') {
        const rc = revContourRingForChar(d);
        if (rc) {
          const size = rc.a.fit.size;
          revDrawContourRing(ctx, rc.ring, d.x + rc.a.fit.dx * size, d.y + rc.a.fit.dy * size, size, ac, true);
        }
      }
    }
    ctx.restore();
  }
  // =========================================================================
  // Canvas da arena — chamas, partículas, ambiente e desenho final da arena
  // drawFlames, drawParticles, drawAmbient(Layer) e drawArena.
  // =========================================================================
  function drawFlames(snap, now) {
    if (!snap.flames.length) return;
    ctx.save();
    for (const f of snap.flames) {
      const left = Math.max(0, f.left);
      if (left <= 0) continue;
      const ch = charInfo(f.char).id;
      const bombFx = charBombFx(ch);
      if (!bombFx || !charFxReady(ch, 'blast')) continue;
      // Explosão própria do personagem (CHAR_BOMB_FX.blastSheet): spritesheet
      // de `frames` quadros (`frameSize`×`frameSize`, ~480 ms), girado em
      // múltiplos de 90° conforme a casa para variar o estouro.
      const img = charFxArt.get(ch + ':blast');
      const grow = Math.min(1, (FLAME_MS - left) / 70);
      const fade = Math.min(1, left / 150);
      const cx = (f.x + 0.5) * TILE;
      const cy = (f.y + 0.5) * TILE;
      const t = Math.max(0, Math.min(1, 1 - left / FLAME_MS));
      const fi = Math.min(bombFx.frames - 1, Math.floor(t * bombFx.frames));
      const size = TILE * 1.18 * (0.86 + 0.14 * grow);
      const rot = (Math.abs(f.x * 7 + f.y * 13) % 4) * (Math.PI / 2);
      const alpha = Math.min(1, (FLAME_MS - left) / 30) * fade;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.globalAlpha = alpha;
      ctx.drawImage(
        img,
        fi * bombFx.frameSize, 0, bombFx.frameSize, bombFx.frameSize,
        -size / 2, -size / 2, size, size
      );
      ctx.restore();
    }
    ctx.restore();
  }

  function drawParticles() {
    if (!S.rings.length && !S.particles.length && !S.floaters.length) return;
    for (const r of S.rings) {
      const t = Math.min(1, r.life / r.maxLife);
      const ease = 1 - Math.pow(1 - t, 3);
      const rad = r.r + (r.maxR - r.r) * ease;
      ctx.strokeStyle = `rgba(${r.color}, ${(1 - t) * 0.9})`;
      ctx.lineWidth = Math.max(0.5, r.width * (1 - t * 0.75));
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (const p of S.particles) {
      const a = Math.max(0, 1 - p.life / p.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        ctx.restore();
      } else if (p.shape === 'spark') {
        const sp = Math.hypot(p.vx, p.vy) || 1;
        const len = Math.min(14, 4 + sp * 0.025);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, p.size * 0.6);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - (p.vx / sp) * len, p.y - (p.vy / sp) * len);
        ctx.stroke();
      } else if (p.shape === 'shard') {
        // Estilhaço de vidro/energia (usado no escudo estilhaçando).
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.beginPath();
        ctx.moveTo(0, -p.size * 0.72);
        ctx.lineTo(p.size * 0.56, p.size * 0.5);
        ctx.lineTo(-p.size * 0.5, p.size * 0.42);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    if (!S.floaters.length) return;
    ctx.font = '900 13px "Baloo 2", Nunito, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of S.floaters) {
      const t = Math.min(1, f.life / f.maxLife);
      const alpha = t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.3);
      const yy = f.y - t * 30;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(6, 9, 22, 0.88)';
      ctx.strokeText(f.text, f.x, yy);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, yy);
    }
    ctx.globalAlpha = 1;
  }

  // Ambiente do mapa no canvas da arena (só o que está na tela: draw() só roda
  // com a partida visível). 'storm' = chuva fina, brasas/faíscas, arcos e
  // relâmpago curto da Arena Voltaica. Campos Gramados não tem ambiente dentro
  // da arena: vento, pétalas, pólen, borboletas e flores balançando ficam no
  // cenário (#mapFx, ver MapFx/fx.meadow). Pausa com prefers-reduced-motion,
  // com modal aberto e com o overlay de fim de rodada.
  function drawAmbient(now) {
    const mode = arenaFx && arenaFx.ambient;
    if (mode !== 'storm') return;
    if (MapFx.reduced()) return;
    if (uiCover.modal || !uiCover.overlayHidden) return;
    const t = now / 1000;
    ctx.save();
      // v1.8: chuva fina lilás/azul caindo na diagonal — risquinhos
      // espelhados horizontalmente (descem para a direita e derivam para a
      // esquerda, inverso do desenho original).
      ctx.lineCap = 'round';
      for (let i = 0; i < 14; i++) {
        const seed = i * 9.173;
        const rxRaw = ((t * (70 + (i % 4) * 18) + i * 131.7) % (W + 90)) - 40;
        const rx = W - rxRaw;
        const ry = ((t * (360 + (i % 5) * 46) + i * 83.3) % (H + 90)) - 45;
        const al = 0.1 + 0.08 * Math.sin(t * 1.9 + seed);
        ctx.strokeStyle = i % 3 === 0
          ? 'rgba(196, 156, 255, ' + (al + 0.03).toFixed(3) + ')'
          : 'rgba(150, 190, 255, ' + al.toFixed(3) + ')';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx + 7, ry + 20);
        ctx.stroke();
      }
      // Brasas/faíscas subindo.
      const count = 18;
      for (let i = 0; i < count; i++) {
        const seed = i * 12.9898;
        const baseX = (Math.sin(seed) * 0.5 + 0.5) * W;
        const speed = 16 + (i % 5) * 7;
        const yy = H - ((t * speed + i * 67.3) % (H + 48)) + 24;
        const xx = baseX + Math.sin(t * (0.5 + (i % 3) * 0.22) + seed) * 22;
        const tw = 0.5 + 0.5 * Math.sin(t * (2.6 + (i % 4) * 0.5) + i * 1.7);
        const amber = i % 3 !== 0;
        ctx.fillStyle = amber
          ? 'rgba(255, 190, 90, ' + (0.12 + 0.34 * tw).toFixed(3) + ')'
          : 'rgba(190, 150, 255, ' + (0.14 + 0.36 * tw).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(xx, yy, amber ? 2.1 : 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
      // Arcos elétricos curtos piscando junto às bordas do tabuleiro
      // (espelhados horizontalmente, como os demais risquinhos).
      for (let a = 0; a < 3; a++) {
        const cyc = (t * 0.45 + a * 0.33) % 1;
        if (cyc > 0.22) continue;
        const fade = Math.sin((cyc / 0.22) * Math.PI);
        const y0 = H * (a === 0 ? 0.34 : a === 1 ? 0.56 : 0.76);
        const x0 = a === 1 ? 10 : W - 10;
        const dir = a === 1 ? 1 : -1;
        ctx.strokeStyle = 'rgba(196, 156, 255, ' + (0.5 * fade).toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + dir * 14, y0 + 6);
        ctx.lineTo(x0 + dir * 8, y0 + 14);
        ctx.lineTo(x0 + dir * 18, y0 + 20);
        ctx.stroke();
      }
      // Relâmpago curto e local no topo da arena (sem clarão de tela inteira),
      // espelhado horizontalmente.
      const lc = t * 0.24 + 0.3;
      const cyc = lc - Math.floor(lc);
      if (cyc < 0.07) {
        const fade = Math.sin((cyc / 0.07) * Math.PI);
        const slot = Math.floor(lc) % 5;
        const bx = W - (W * (0.12 + slot * 0.18) + Math.sin(t * 0.7) * 10);
        ctx.strokeStyle = 'rgba(222, 198, 255, ' + (0.55 * fade).toFixed(3) + ')';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(bx, 2);
        ctx.lineTo(bx - 9, 16);
        ctx.lineTo(bx + 3, 24);
        ctx.lineTo(bx - 11, 40);
        ctx.lineTo(bx - 2, 48);
        ctx.stroke();
      }
    ctx.restore();
  }

  // v1.10: o ambiente 'storm' da Arena Voltaica (chuva, brasas, arcos e
  // relâmpago) é pintado numa camada offscreen própria na MESMA resolução do
  // canvas da arena, no ritmo do MapFx (~30 fps; ~21 fps no toque) em vez de a
  // cada quadro do monitor. O drawArena só compõe a camada com um drawImage;
  // entre pinturas ela fica parada.
  const AMBIENT_PACE = 33;
  const AMBIENT_PACE_TOUCH = 48;
  let ambientCv = null;
  let ambientC = null;
  let lastAmbientAt = 0;
  function drawAmbientLayer(now) {
    const mode = arenaFx && arenaFx.ambient;
    if (mode !== 'storm') {
      if (ambientCv) {
        ambientCv = null;
        ambientC = null;
        lastAmbientAt = 0;
      }
      return false;
    }
    if (MapFx.reduced && MapFx.reduced()) return false;
    if (uiCover.modal || !uiCover.overlayHidden) return false;
    const aw = canvas.width;
    const ah = canvas.height;
    if (!ambientCv) {
      ambientCv = document.createElement('canvas');
      ambientC = ambientCv.getContext('2d');
    }
    if (!ambientC) return false;
    if (ambientCv.width !== aw || ambientCv.height !== ah) {
      ambientCv.width = aw;
      ambientCv.height = ah;
      lastAmbientAt = 0;
    }
    const pace = mobileCanvasUi() ? AMBIENT_PACE_TOUCH : AMBIENT_PACE;
    if (lastAmbientAt > 0 && now - lastAmbientAt < pace) return true;
    lastAmbientAt = now;
    ambientC.setTransform(1, 0, 0, 1, 0, 0);
    ambientC.clearRect(0, 0, aw, ah);
    ambientC.setTransform(dpr, 0, 0, dpr, 0, 0);
    const prevCtx = ctx;
    ctx = ambientC;
    try {
      drawAmbient(now);
    } finally {
      ctx = prevCtx;
    }
    return true;
  }

  // Laboratório Abandonado (lab-blizzard): durante o evento a arena fica
  // totalmente escura — cada jogador só enxerga um raio de 2 casas ao redor
  // do próprio personagem. A escuridão é desenhada numa camada offscreen
  // reutilizada e furada com destination-out: visão local (só com
  // S.local.active), luz do projétil do Revenante (96 px = 1 bloco) e, só
  // para o próprio jogador, o brilho da sua arma (20/22 px) — o brilho de
  // outros Revenantes não aparece no escuro. Depois compõe source-over
  // sobre a arena. Morto/espectador não tem visão local, mas vê as luzes.
  let darkCv = null;
  let darkCtx = null;
  let darkW = 0;
  let darkH = 0;
  function ensureDark(wPhys, hPhys) {
    if (!darkCv) {
      darkCv = document.createElement('canvas');
      darkCtx = darkCv.getContext('2d');
    }
    if (darkW !== wPhys || darkH !== hPhys) {
      darkW = darkCv.width = wPhys;
      darkH = darkCv.height = hPhys;
    }
    return darkCtx;
  }
  function drawLabVision(now, sx, sy) {
    const ls = labLocalState(now);
    if (!ls) return;
    const dark = Math.max(0, Math.min(1, Number(ls.st.darkness) || 0));
    if (dark <= 0.002) return;
    // Os furos de visão e luz acompanham o tremor da câmera (mesmo sx/sy do mundo).
    const shx = sx || 0, shy = sy || 0;
    const tiles = ls.lab && ls.lab.visibilityTiles > 0
      ? Number(ls.lab.visibilityTiles)
      : (RULES && RULES.LAB_VISIBILITY_TILES > 0 ? RULES.LAB_VISIBILITY_TILES : 2);
    const wPhys = Math.max(1, Math.round(W * dpr));
    const hPhys = Math.max(1, Math.round(H * dpr));
    const d = ensureDark(wPhys, hPhys);
    if (!d) return;
    d.setTransform(1, 0, 0, 1, 0, 0);
    d.globalCompositeOperation = 'source-over';
    d.globalAlpha = 1;
    d.clearRect(0, 0, darkW, darkH);
    d.setTransform(dpr, 0, 0, dpr, 0, 0);

    // v2: quem não tem visão local (morto ou assistindo) vê a arena apenas
    // parcialmente escurecida — dá para perceber a nevasca e ver o mapa,
    // sem a escuridão total que os jogadores vivos enfrentam.
    const L = S.local;
    const hasVision = !!(L && L.active);
    const fillAlpha = hasVision ? dark : dark * 0.55;

    // 1) escuridão (cheia para quem joga; parcial para quem assiste/morreu)
    d.fillStyle = 'rgba(2, 5, 10, ' + fillAlpha.toFixed(3) + ')';
    d.fillRect(0, 0, W, H);

    // 2) furos (destination-out: só o alfa da fonte importa)
    d.globalCompositeOperation = 'destination-out';

    // 2a) visão local (2 casas) — só para jogador vivo/ativo
    if (hasVision) {
      const vis = tiles * TILE;
      const R = vis + 10;
      const rIn = Math.max(8, vis - 14);
      const rFull = vis + 6;
      const cx = Math.max(0, Math.min(W, (Number(L.x) || 0) + shx));
      const cy = Math.max(0, Math.min(H, (Number(L.y) || 0) + shy));
      const g = d.createRadialGradient(cx, cy, 0, cx, cy, R);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(Math.max(0, Math.min(0.999, rIn / R)), 'rgba(0,0,0,1)');
      g.addColorStop(Math.max(0, Math.min(0.999, rFull / R)), 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g;
      d.beginPath();
      d.arc(cx, cy, R, 0, Math.PI * 2);
      d.fill();
    }

    // 2b) luz do projétil (96×96 = raio 1 bloco) em cada projétil em voo
    const luz = REV_FX.luz;
    if (luz && luz.complete && luz.naturalWidth > 0) {
      d.globalAlpha = 1;
      for (const p of revProjectilesVisiveis(now)) {
        d.drawImage(luz, p.x + shx - 48, p.y + shy - 48, 96, 96);
      }
    }

    // 2c) o brilho da arma do Revenante é desenhado junto com o personagem
    // (drawPlayer/drawRevWeaponGlow): no escuro só o próprio jogador o vê, e a
    // escuridão não é mais furada pelo brilho de outros Revenantes.
    d.globalAlpha = 1;
    d.globalCompositeOperation = 'source-over';
    d.setTransform(1, 0, 0, 1, 0, 0);

    // 3) compõe a escuridão sobre a arena
    ctx.drawImage(darkCv, 0, 0, darkW, darkH, 0, 0, W, H);
  }

  // -------------------------------------------------------------------------
  // Frame completo
  // -------------------------------------------------------------------------
  function drawArena(now, dtMs) {
    const snap = S.snap;
    if (!snap || !snap.map) return;
    perfStats.draws += 1;
    const mapStr = snap.map;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ev = snap.phase === 'playing' ? snap.event : null;
    const board = ensureBoardCanvas(snap);
    const shaking = S.shake > 0.2;
    if (!board || shaking) {
      // Sem cache (fallback) ou com tremor: o fundo estático é desenhado à
      // parte porque o boardCanvas composto inclui uma cópia dele que treme
      // junto (o fundo por baixo continua parado, como antes).
      if (bgCanvas) ctx.drawImage(bgCanvas, 0, 0, W, H);
      else {
        ctx.fillStyle = '#101d32';
        ctx.fillRect(0, 0, W, H);
      }
    }
    // v1.10: boardCanvas já contém fundo + paredes/tijolos (opaco, cobre o
    // quadro inteiro) → um único drawImage, sem clearRect nem 2º fundo.

    let sx = 0;
    let sy = 0;
    if (shaking) {
      sx = (Math.random() * 2 - 1) * S.shake;
      sy = (Math.random() * 2 - 1) * S.shake;
    }
    ctx.save();
    ctx.translate(sx, sy);

    if (board) {
      ctx.drawImage(board, 0, 0, W, H);
    } else {
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          const t = mapStr.charCodeAt(y * COLS + x) - 48;
          if (t === T_WALL) drawWall(x, y);
          else if (t === T_BRICK) drawBrick(x, y);
        }
      }
    }
    if (ev) {
      drawWallMarkers(ev, now);
      drawShrinkPreview(now);
    }
    // v1.10: ambiente 'storm' numa camada própria a ~30 fps (ver drawAmbientLayer).
    if (drawAmbientLayer(now)) ctx.drawImage(ambientCv, 0, 0, W, H);

    drawPowerups(snap, now);
    drawNukeChargePreview(snap, now);
    drawBombs(snap, now);
    drawAimPreview(snap, now);
    drawBlinkGhosts(now);
    drawPlayers(snap, now, dtMs);
    drawFlames(snap, now);
    drawParticles();
    // v1.8: raio do evento por cima de tudo no tabuleiro (tijolos, paredes e personagens).
    drawBoltFx(now);
    ctx.restore();
    // Revenante: FX base (contornos, fade, desintegrar, impacto, rastro,
    // projétil, muzzle) abaixo da escuridão; depois a escuridão offscreen do
    // laboratório com furos de visão/luz; por fim os brilhos aditivos acima.
    // sx/sy = mesmo tremor da câmera aplicado ao mundo (brilho da arma, luz e
    // projétil acompanham o personagem/cenário).
    revFxBase(now, sx, sy);
    drawLabVision(now, sx, sy);
    revFxGlow(now, sx, sy);
    // v1.8: raio da gema até o bloco alvo por cima do tabuleiro (sem tremor para
    // emendar exatamente no trecho desenhado no #mapFx fora da arena).
    drawGemBeams(now, ev);
  }
  // =========================================================================
  // Loop de animação
  // =========================================================================
  let lastFrame = performance.now();
  // v1.10/v1.11 (consumo): o loop principal só roda na tela de jogo (menu e
  // lobby ficam sem rAF) e o loop INTEIRO tem cap de 60 Hz — não só o desenho
  // da arena. Em telas de 75/90/120/144/165 Hz os rAFs extras voltam na hora,
  // sem rodar lógica local, UI, áudio, MapFx nem medições de layout; a
  // simulação e as partículas continuam em dt real. O primeiro tick após
  // entrar/retomar é imediato.
  const FRAME_MIN_MS = 1000 / 60;
  const FRAME_TOL_MS = 1.5;
  const CD_UI_MIN_MS = 1000 / 20; // v1.9.1: UI de recarga (bomba/habilidade) em 20 fps fixos
  let rafId = 0;
  let loopOn = false;
  let nextTickAt = 0; // instante ideal do próximo tick (lógica + desenho)
  let cdUiAt = 0; // instante ideal da próxima atualização da UI de CD
  let arenaFrozen = false; // desenho congelado (overlay de fim de rodada/partida ou modal na frente)
  let frameBlocked = false;
  let arenaVisible = true, arenaVisibleAt = 0; // isOnScreen(canvas) com throttle

  function loopWanted() {
    // Só a tela de jogo liga o loop (menu/lobby ficam sem rAF). Não olha
    // document.hidden: o próprio navegador pausa/retoma o rAF quando a aba
    // fica oculta, e alt+tab (perder o foco da janela) não pode congelar o jogo.
    return S.screen === 'game';
  }
  function ensureLoop() {
    if (loopOn || !loopWanted()) return;
    loopOn = true;
    lastFrame = performance.now();
    nextTickAt = 0; // garante um tick/desenho imediato ao entrar/retomar
    cdUiAt = 0; // garante UI de CD imediata ao entrar/retomar
    arenaVisibleAt = 0;
    rafId = window.requestAnimationFrame(frame);
  }
  function stopLoop() {
    loopOn = false;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }
  // Overlay de fim de rodada/partida na frente da arena: congela o desenho e a
  // simulação visual até sair (o MapFx e o ambiente já fazem o mesmo).
  // v1.12: modal aberto durante a partida (ajuda, áudio etc.) NÃO entra aqui —
  // o jogo continua rodando; só o overlay bloqueia.
  function arenaBlocked() {
    // flags em cache (uiCover); fallback síncrono se o observer ainda não foi
    // inicializado (ex.: chamadas fora do init).
    if (!uiCover.ready) uiCoverRefresh();
    return !uiCover.overlayHidden;
  }

  // Desenho da arena: com o overlay/modal na frente desenha um último quadro
  // (quando aplicável) e congela; retoma no primeiro tick após sair. Modal
  // (v1.13) suspende SÓ o desenho da arena — rede, simulação, input, timers,
  // updateFx, MapFx e áudio seguem normais. O cap de 60 Hz é do loop (frame).
  function draw(now, dtMs) {
    if (frameBlocked || uiCover.modal) {
      if (!arenaFrozen) {
        arenaFrozen = true;
        drawArena(now, dtMs);
      }
      return;
    }
    arenaFrozen = false;
    drawArena(now, dtMs);
  }

  function frame(now) {
    rafId = 0;
    perfStats.raf += 1;
    if (!loopWanted()) {
      loopOn = false;
      return;
    }
    // Cap de 60 Hz no loop inteiro: deadline acumulado (em 75 Hz pula 1 a cada
    // 5 quadros; em 90/120/144 Hz pula os excedentes) com tolerância de 1,5 ms.
    // O rAF continua agendado para retomar no vsync seguinte.
    if (nextTickAt > 0 && now + FRAME_TOL_MS < nextTickAt) {
      rafId = window.requestAnimationFrame(frame);
      return;
    }
    if (nextTickAt <= 0 || now - nextTickAt > 250) nextTickAt = now + FRAME_MIN_MS;
    else nextTickAt += FRAME_MIN_MS;
    if (nextTickAt <= now) nextTickAt = now + FRAME_MIN_MS;
    perfStats.ticks += 1;
    const dtMs = Math.min(60, Math.max(1, now - lastFrame));
    lastFrame = now;
    frameBlocked = arenaBlocked();
    updateOverlayCountdown();
    if (S.screen === 'game' && S.snap && S.snap.map) {
      // Arena fora da viewport: a simulação/entrada continua, mas partículas,
      // efeitos e o desenho do canvas ficam parados até ela voltar à tela.
      // A checagem força layout, então é refeita só a cada 400 ms (a arena
      // não se move durante a partida; showScreen/resize zeram o cache).
      if (arenaVisibleAt <= 0 || now - arenaVisibleAt >= 400) {
        arenaVisible = isOnScreen(canvas);
        arenaVisibleAt = now;
      }
      syncAimState(now);
      if (S.snap.phase === 'playing') {
        updateLocalMovement(dtMs, S.snap, now);
        sendLocalMove(false);
      }
      updateEventBadge(now);
      updateRoundClock(now);
      // v1.9: ventania da Rajada de Vento — o ganho do loop segue o nível lido
      // do snapshot (0 quando inativa/fora da partida/aba oculta) e para no fade.
      Sound.setGust(gustAudioTarget(now));
      // Nevasca no Laboratório: leito contínuo de vento/granizo (nevasca_loop.ogg)
      // seguindo o estado do evento (0 fora da janela/da partida/aba oculta).
      Sound.setBlizzard(blizzardAudioTarget(now));
      if (arenaVisible) {
        updateFx(dtMs / 1000);
        draw(now, dtMs);
      }
    }
    MapFx.frame(now);
    updateNukeHold(now);
    // v1.9.1: a UI de recarga (botão de bomba e de habilidade: anel --p,
    // segundos e estados de CD) atualiza em 20 fps fixos (a cada 50 ms), com
    // deadline acumulado e tolerância; o resto do loop segue limitado a 60 Hz.
    if (cdUiAt <= 0 || now + FRAME_TOL_MS >= cdUiAt) {
      if (cdUiAt <= 0 || now - cdUiAt > 250) cdUiAt = now + CD_UI_MIN_MS;
      else cdUiAt += CD_UI_MIN_MS;
      if (cdUiAt <= now) cdUiAt = now + CD_UI_MIN_MS;
      updateBombUi(now);
      updateAbilityUi(now);
    }
    rafId = window.requestAnimationFrame(frame);
  }

  // =========================================================================
  // Botão de bomba (desktop + toque)
  // Com bomba pronta o botão fica aceso; sem bombas prontas ele escurece e o
  // escurecimento some em sentido anti-horário (--p vai de 1 a 0) até a próxima
  // bomba ficar disponível. O número no canto inferior direito indica quantas
  // bombas estão prontas (0 se nenhuma).
  // =========================================================================
  const bombUi = { btns: [], lastSig: '' };

  function initBombUi() {
    bombUi.btns = [
      { el: $('bombBtn'), count: $('bombBtnCount') },
      { el: $('touchBomb'), count: $('touchBombCount') },
    ]
      .filter((b) => b.el && b.count)
      .map((b) => ({ ...b, ico: b.el.querySelector('.bomb-ico') }));
  }

  function updateBombUi(now) {
    const snap = S.snap;
    const me = S.you && !S.spectator && snap ? snap.players.find((p) => p.id === S.you.id) : null;
    const canPlay = S.screen === 'game' && !!snap && snap.phase === 'playing' && !!me && me.inRound && !!me.alive;
    let ready = 0;
    let p = 1;
    let cooling = false;
    let nukeLeft = 0;
    if (canPlay) {
      // v1.9: durante a mira o botão de bomba não planta (Espaço/clique
      // confirmam o arremesso), mas continua com a aparência normal — sem
      // cadeado/trava. Durante o voo da bomba arremessada o botão fica apagado
      // em CD 100% (todo escurecido); quando a bomba pousa, o CD começa a
      // andar do 100% ao 0% (plantLockLeft) e não planta nada até zerar.
      const st = localBombStatus(snap, me, now);
      ready = st.ready;
      nukeLeft = Math.max(0, (me.nuke || 0) - (st.pendingNuke || 0));
      if (ready === 0) {
        // Cooldown local: começa cheio no instante em que a bomba é solta e
        // esvazia com o relógio local (não espera o snapshot de confirmação).
        // v1.8: usa o pavio total daquela bomba (reduzido no Robô Supercharged).
        const fuseMs = st.remainingFuseMs || FUSE_MS;
        p = st.remaining == null ? 0 : Math.max(0, Math.min(1, st.remaining / fuseMs));
        cooling = true;
      }
    }
    // v1.9.1: o loop chama esta UI em 20 fps fixos; --p segue quantizado em
    // passos de 1/60 (e a assinatura evita escritas quando nada mudou).
    const pQ = Math.round(p * 60) / 60;
    const sig = [canPlay ? 1 : 0, ready, cooling ? 1 : 0, pQ.toFixed(3), nukeLeft].join('|');
    if (sig === bombUi.lastSig) return;
    bombUi.lastSig = sig;
    const dock = $('bombDock');
    // dock-off (e não hidden): no desktop a coluna de 240 px continua
    // reservada, então a arena não sai do centro quando o jogador morre.
    if (dock) dock.classList.toggle('dock-off', !canPlay);
    const touchControls = $('touchControls');
    if (touchControls) touchControls.classList.toggle('no-bomb', !canPlay);
    for (const b of bombUi.btns) {
      // v1.5: com NUKE armado o ícone do botão vira o símbolo radioativo.
      const armed = canPlay && nukeLeft > 0;
      b.el.classList.toggle('cooling', cooling);
      b.el.classList.toggle('has-ready', canPlay && ready > 0);
      b.el.classList.toggle('nuke-armed', armed);
      b.el.style.setProperty('--p', pQ.toFixed(3));
      b.el.setAttribute('aria-disabled', !canPlay || ready === 0 ? 'true' : 'false');
      if (b.ico) {
        // v2: por enquanto o botão de plantar bomba volta ao emoji original.
        const glyph = armed ? '☢️' : '💣';
        if (b.ico.textContent !== glyph) b.ico.textContent = glyph;
      }
      const plural = ready > 1 ? 's' : '';
      b.el.title = canPlay
        ? ready > 0
          ? armed
            ? `NUKE ×${nukeLeft}: segure 0,45 s para lançar · solte para plantar (${ready} pronta${plural})`
            : `Plantar bomba (${ready} pronta${plural})`
          : armed
            ? `Recarregando… NUKE ×${nukeLeft} armado`
            : 'Recarregando bomba…'
        : 'Plantar bomba';
      // v2: com NUKE armado o contador do próprio botão passa a mostrar a
      // quantidade de NUKEs (ícone radioativo ×N), não só o title.
      const txt = armed ? `×${nukeLeft}` : String(ready);
      if (b.count.textContent !== txt) b.count.textContent = txt;
    }
  }

  // =========================================================================
  // Botão de habilidade ativa (desktop + toque)
  // Mostra o ícone/nome do personagem, o anel de recarga (--p de 1 a 0) e o
  // tempo restante. Para o Boneco de Neve, com uma bomba congelada ao alcance
  // o botão avisa para andar contra ela (v1.4.2: o empurrão é manual).
  // =========================================================================
  const abilityUi = { btns: [], lastSig: '' };

  function initAbilityUi() {
    abilityUi.btns = [
      { el: $('abilityBtn'), ico: $('abilityIcon'), name: $('abilityName'), cd: $('abilityCd'), touch: false },
      { el: $('touchAbility'), ico: $('touchAbilityIcon'), name: $('touchAbilityName'), cd: $('touchAbilityCd'), touch: true },
    ].filter((b) => b.el && b.ico);
    for (const b of abilityUi.btns) {
      b.el.addEventListener('click', () => {
        soundUnlock();
        // v1.9: no celular, durante a mira o toque é tratado pelo joystick de
        // mira (arrastar lança, tocar sem arrastar cancela) — sem clique duplo.
        // v1.9.2: segurar o botão já inicia a mira/joystick no pointerdown.
        if (b.touch && (isLocalAiming() || touchGrabPending() || performance.now() < Aim.ignoreClickUntil)) return;
        sendAbility();
      });
    }
    setupAimStick();
  }

  // v1.9.2: no celular, segurar o botão da habilidade do Lançador já pega a
  // bomba e transforma o botão no joystick de mira (sem um toque separado).
  function canStartTouchGrab() {
    if (typeof document === 'undefined' || !document.body || !document.body.classList.contains('touch')) return false;
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return false;
    if (S.spectator || !S.you) return false;
    if (!Net.ws || Net.ws.readyState !== 1) return false;
    if (!$('overlay').classList.contains('hidden')) return false;
    if (Aim.touch || isLocalAiming() || Aim.pending) return false;
    const me = localMe();
    if (!me || !me.alive || !me.inRound || !isThrowChar(me.char) || me.aimBombId) return false;
    const now = performance.now();
    if (localStunned(now)) return false;
    const elapsed = Math.max(0, now - S.snapAt);
    return (me.abilityCd || 0) - elapsed <= 0;
  }

  // v1.9: joystick de mira do Lançador no celular. Só existe visualmente
  // enquanto o jogador local está mirando (o botão de habilidade vira o
  // joystick via CSS); arrastar aponta qualquer casa dentro do raio circular
  // de 3 casas (1–3 casas em qualquer direção), soltar fora da zona morta
  // lança e tocar sem arrastar cancela. v1.9.2: o gesto começa já no
  // pointerdown do botão (segurar → vira joystick → arrastar → soltar).
  function setupAimStick() {
    const wrap = $('touchAbilityWrap');
    const base = $('aimStickBase');
    if (!wrap || !base) return;
    const updateStick = (e) => {
      const t = Aim.touch;
      if (!t || t.pointerId !== e.pointerId) return;
      const dx = e.clientX - t.startX;
      const dy = e.clientY - t.startY;
      const raw = Math.hypot(dx, dy);
      const maxR = t.maxR;
      let kx = dx;
      let ky = dy;
      if (raw > maxR && raw > 0.001) {
        kx = (dx / raw) * maxR;
        ky = (dy / raw) * maxR;
      }
      const knob = $('aimStickKnob');
      if (knob) {
        knob.style.setProperty('--ax', kx.toFixed(1) + 'px');
        knob.style.setProperty('--ay', ky.toFixed(1) + 'px');
        knob.style.setProperty('--aim-mag', Math.min(1, raw / maxR).toFixed(3));
      }
      if (raw > t.dead) {
        // v1.9.1: direção livre em vetor unitário (raio circular) e a fração do
        // curso do joystick (fora da zona morta) como distância inteira (1 a
        // `range` casas); o resolvedor limita ao círculo do personagem, então
        // qualquer casa livre dentro do raio é alcançável, não só as 8 retas.
        const dirX = raw > 0.001 ? dx / raw : 0;
        const dirY = raw > 0.001 ? dy / raw : 0;
        const tt = Math.max(0, Math.min(1, (raw - t.dead) / Math.max(1, maxR - t.dead)));
        const range = Math.max(1, Math.floor(aimRangeOf(localMe())));
        t.dragging = true;
        t.dirX = dirX;
        t.dirY = dirY;
        t.distCells = Math.max(1, Math.min(range, 1 + Math.floor(Math.min(0.9999, tt) * range)));
        const hint = $('aimStickHint');
        if (hint) hint.textContent = `${t.distCells} casa${t.distCells > 1 ? 's' : ''} · solte`;
        base.classList.toggle('dir-up', t.dirY < 0);
        base.classList.toggle('dir-down', t.dirY > 0);
        base.classList.toggle('dir-left', t.dirX < 0);
        base.classList.toggle('dir-right', t.dirX > 0);
      } else {
        t.dragging = false;
        t.dirX = 0;
        t.dirY = 0;
        t.distCells = 0;
        const hint = $('aimStickHint');
        if (hint) hint.textContent = 'Arraste · toque cancela';
        base.classList.remove('dir-up', 'dir-down', 'dir-left', 'dir-right');
      }
    };
    const endStick = (e, release) => {
      const t = Aim.touch;
      if (!t || (e && e.pointerId != null && e.pointerId !== t.pointerId)) return;
      if (e) e.preventDefault();
      if (!release) {
        // pointercancel/lostpointercapture: só solta o dedo, continua mirando.
        resetTouchAim();
        return;
      }
      const now = performance.now();
      if (!isLocalAiming() && t.grab) {
        // v1.9.2: soltou antes de o snapshot confirmar a mira — guarda a
        // intenção; finishTouchGrabIfReleased decide ao ativar a mira.
        t.down = false;
        t.dragging = t.dragging && t.distCells > 0;
        try {
          if (wrap.hasPointerCapture && wrap.hasPointerCapture(t.pointerId)) wrap.releasePointerCapture(t.pointerId);
        } catch (_) { /* ignora */ }
        return;
      }
      if (t.dragging && t.distCells > 0) {
        const target = computeAimTarget(now);
        resetTouchAim();
        Aim.ignoreClickUntil = now + 450;
        confirmThrowAim(target);
      } else {
        resetTouchAim();
        Aim.ignoreClickUntil = now + 450;
        sendAbility(); // soltou sem apontar = larga a bomba na mesma casa
      }
    };
    wrap.addEventListener('pointerdown', (e) => {
      if (Aim.touch && Aim.touch.pointerId !== e.pointerId) return;
      if (!isLocalAiming()) {
        // v1.9.2: segurar o botão de habilidade no celular já pega a bomba e
        // vira o joystick de mira; o mesmo dedo arrasta e solta para lançar
        // (ou solta parado para largar a bomba na casa atual).
        if (!canStartTouchGrab()) return;
        if (!e.target || !e.target.closest || !e.target.closest('#touchAbility')) return;
        e.preventDefault();
        soundUnlock();
        // Mostra a base já centrada no ponto do toque (joystick flutuante).
        wrap.classList.add('arming', 'dragging');
        base.classList.add('active');
        centerAimBaseAt(e.clientX, e.clientY);
        const br = base.getBoundingClientRect();
        const maxR = Math.max(24, (br.width || 96) * 0.34);
        const now = performance.now();
        Aim.touch = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          maxR,
          dead: Math.max(8, maxR * 0.24),
          dragging: false,
          dirX: 0,
          dirY: 0,
          distCells: 0,
          grab: true,
          down: true,
          startedAt: now,
        };
        Aim.ignoreClickUntil = now + 600;
        try {
          wrap.setPointerCapture(e.pointerId);
        } catch (_) { /* ignora */ }
        updateStick(e);
        sendAbility(); // pega a bomba e entra em mira (servidor autoritativo)
        return;
      }
      e.preventDefault();
      soundUnlock();
      wrap.classList.add('dragging');
      base.classList.add('active');
      // Base flutuante: o centro vai para onde o dedo tocou (como no movimento).
      centerAimBaseAt(e.clientX, e.clientY);
      const r = base.getBoundingClientRect();
      const maxR = Math.max(24, r.width * 0.34);
      Aim.touch = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        maxR,
        dead: Math.max(8, maxR * 0.24),
        dragging: false,
        dirX: 0,
        dirY: 0,
        distCells: 0,
      };
      try {
        wrap.setPointerCapture(e.pointerId);
      } catch (_) { /* ignora */ }
      updateStick(e);
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!Aim.touch || Aim.touch.pointerId !== e.pointerId) return;
      e.preventDefault();
      updateStick(e);
    });
    wrap.addEventListener('pointerup', (e) => endStick(e, true));
    wrap.addEventListener('pointercancel', (e) => endStick(e, false));
    wrap.addEventListener('lostpointercapture', (e) => {
      // lostpointercapture depois de um pointerup normal não deve cancelar o
      // lançamento já tratado; só limpa se o toque ainda estiver ativo (ou
      // seja, se o dedo não soltou de propósito aguardando a confirmação).
      if (Aim.touch && Aim.touch.pointerId === e.pointerId && Aim.touch.down !== false) resetTouchAim();
    });
    wrap.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function updateAbilityUi(now) {
    const snap = S.snap;
    const me = S.you && !S.spectator && snap ? snap.players.find((p) => p.id === S.you.id) : null;
    const canPlay = S.screen === 'game' && !!snap && snap.phase === 'playing' && !!me && me.inRound && me.alive;
    const ci = charInfo(me ? me.char : 'robo');
    const elapsed = Math.max(0, now - S.snapAt);
    const cdLeft = canPlay ? Math.max(0, (me.abilityCd || 0) - elapsed) : 0;
    const shieldLeft = canPlay ? Math.max(0, (me.shieldLeft || 0) - elapsed) : 0;
    let pushable = false;
    if (canPlay && ci.abilityKind === 'freeze') {
      const px = S.local.active ? S.local.x : (me.x != null ? me.x : (me.cx + 0.5) * TILE);
      const py = S.local.active ? S.local.y : (me.y != null ? me.y : (me.cy + 0.5) * TILE);
      for (const b of snap.bombs || []) {
        const fl = Math.max(0, (b.frozenLeft != null ? b.frozenLeft : b.left || 0) - elapsed);
        if (!b.frozen || fl <= 0) continue;
        const bx = (b.x + 0.5) * TILE;
        const by = (b.y + 0.5) * TILE;
        if (Math.hypot(bx - px, by - py) <= TILE * 1.55) {
          pushable = true;
          break;
        }
      }
    }
    const cooling = canPlay && cdLeft > 0 && !pushable;
    // v1.4.1: bomba congelada ainda no mapa (a recarga só começa quando ela explode).
    const freezing = canPlay && ci.abilityKind === 'freeze' && !!me.freezing && !pushable && !cooling;
    // v1.9: habilidade de arremesso — mira ativa (Espaço/clique lança, E
    // cancela); depois do arremesso vale a recarga normal da habilidade.
    const aiming = canPlay && ci.abilityKind === 'throw' && !!me.aimBombId;
    const cdTotal = Math.max(1, ci.cooldownMs || 1);
    const p = cooling ? Math.min(1, Math.max(0, cdLeft / cdTotal)) : 0;
    // v1.9.1: mesma cadência de 20 fps fixos e quantizador do botão de bomba
    // (passos de 1/60 no anel).
    const pQ = Math.round(p * 60) / 60;
    const cdSec = cdLeft > 0 ? Math.ceil(cdLeft / 1000) : 0;
    const sig = [
      canPlay ? 1 : 0, ci.id, cooling ? 1 : 0, freezing ? 1 : 0, pQ.toFixed(3),
      shieldLeft > 0 ? 1 : 0, cdSec, aiming ? 1 : 0, pushable ? 1 : 0,
    ].join('|');
    if (sig === abilityUi.lastSig) return;
    abilityUi.lastSig = sig;
    for (const b of abilityUi.btns) {
      b.el.classList.toggle('cooling', cooling);
      b.el.classList.toggle('has-ready', canPlay && !cooling && !aiming);
      b.el.classList.toggle('shield-up', shieldLeft > 0);
      b.el.classList.toggle('aiming-btn', aiming);
      b.el.style.setProperty('--p', pQ.toFixed(3));
      b.el.setAttribute('aria-disabled', canPlay ? 'false' : 'true');
      if (b.ico.dataset.icon !== ci.abilityIcon) {
        b.ico.dataset.icon = ci.abilityIcon;
        b.ico.innerHTML = uiIcon(ci.abilityIcon);
      }
      let status = '';
      if (!canPlay) status = 'Habilidade';
      else if (aiming) status = 'Mirando';
      else if (shieldLeft > 0) status = `Escudo ${Math.ceil(shieldLeft / 1000)}s`;
      else if (cooling) status = `${cdSec}s`;
      else if (freezing) status = 'Bomba congelada';
      else status = pushable ? 'Ande contra a bomba' : 'Pronta';
      if (b.name) b.name.textContent = aiming ? 'Cancelar mira' : ci.abilityName;
      if (b.cd) {
        // Desktop: tecla "E habilidade" ou tempo restante. Toque: estado legível
        // (nome já fica no rótulo abaixo do botão; aqui vai o status/tempo).
        b.cd.textContent = b.touch
          ? status || 'Pronta'
          : !canPlay
            ? 'E habilidade'
            : aiming
              ? 'E cancelar'
              : cooling
                ? `${cdSec}s`
                : shieldLeft > 0
                  ? `Escudo ${Math.ceil(shieldLeft / 1000)}s`
                  : freezing
                    ? 'Congelada'
                    : 'E habilidade';
      }
      const title = aiming
        ? `${ci.abilityName} — mirando: Espaço ou clique lança, E cancela`
        : cooling
          ? `${ci.abilityName} recarregando (${cdSec} s)`
          : freezing
            ? `${ci.abilityName} — aguarde a bomba congelada explodir`
            : `${ci.abilityName} — ${ci.abilityDesc} (E)`;
      b.el.title = title;
      b.el.setAttribute(
        'aria-label',
        canPlay ? (aiming ? `${ci.abilityName}: mirando — Espaço lança, E cancela` : `${ci.abilityName}: ${status}`) : `Habilidade de ${ci.name}`
      );
    }
  }

  // =========================================================================
  // Teclado
  // =========================================================================
  // Camadas fecháveis com Esc, da mais acima para a mais abaixo. Cada entrada
  // diz quando está aberta e como fechar; só a primeira aberta é fechada.
  const ESC_LAYERS = [
    { id: 'mapPickModal', canClose: () => true, close: () => closeMapPickModal() },
    { id: 'charPickModal', canClose: () => true, close: () => closeCharPickModal() },
    { id: 'avatarModal', canClose: () => true, close: () => closeAvatarModal() },
    { id: 'swapNotice', canClose: () => true, close: () => closeSwapNotice(false) },
    { id: 'updatesModal', canClose: () => true, close: () => closeUpdatesModal() },
    { id: 'helpModal', canClose: () => true, close: () => closeHelp() },
    { id: 'audioModal', canClose: () => true, close: () => closeAudioModal() },
    { id: 'botModal', canClose: () => true, close: () => closeBotModal() },
    { id: 'leaveModal', canClose: () => true, close: () => closeLeaveModal() },
    { id: 'roomCfgModal', canClose: () => true, close: () => closeRoomCfgModal() },
    { id: 'nameModal', canClose: () => !S.nameForced, close: () => closeNameModal() }
  ];
  function closeTopEscLayer() {
    for (const layer of ESC_LAYERS) {
      const el = $(layer.id);
      if (!el || el.classList.contains('hidden') || !layer.canClose()) continue;
      layer.close();
      return;
    }
  }

  // =========================================================================
  // Shell de modal (v1.7.0): foco preso no topo (Tab/Shift+Tab), foco inicial
  // no primeiro controle útil e devolução do foco ao abridor ao fechar.
  // Observa a classe dos modais (.modal), então vale para qualquer open/close
  // existente sem mudar cada chamada. O clique no fundo escuro fecha os
  // modais não destrutivos (o de saída fica só em Ficar/Esc/✕).
  // =========================================================================
  const ModalShell = (() => {
    const FOCUSABLE =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const INITIAL = {
      leaveModal: '#btnLeaveStay',
      botModal: '.bot-pick',
      audioModal: '#audioMaster',
      helpModal: '#helpModal .wiki',
      avatarModal: '.pic-opt.is-active',
      updatesModal: '#updScroll',
      mapPickModal: (el) =>
        el.querySelector('.map-pick-opt.active') || el.querySelector('.map-pick-opt:not([disabled])') || el.querySelector('#btnMapPickClose'),
      charPickModal: (el) =>
        el.querySelector('.char-pick-opt.active') || el.querySelector('.char-pick-opt:not([disabled])') || el.querySelector('#btnCharPickClose'),
    };
    const openers = new WeakMap();
    function topModal() {
      for (const l of ESC_LAYERS) {
        const el = $(l.id);
        if (el && el.classList.contains('modal') && !el.classList.contains('hidden')) return el;
      }
      return null;
    }
    function focusables(el) {
      return Array.from(el.querySelectorAll(FOCUSABLE)).filter(
        (n) => !n.classList.contains('hidden') && (n.offsetWidth > 0 || n.offsetHeight > 0 || n.getClientRects().length > 0)
      );
    }
    function onTrapKey(e) {
      if (e.key !== 'Tab') return;
      const el = topModal();
      if (!el) return;
      const items = focusables(el);
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const a = document.activeElement;
      if (!a || !el.contains(a)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && a === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && a === last) {
        e.preventDefault();
        first.focus();
      }
    }
    function watch(id) {
      const el = $(id);
      if (!el) return;
      let hidden = el.classList.contains('hidden');
      if (id === 'roomCfgModal' || id === 'botModal' || id === 'mapPickModal' || id === 'charPickModal') {
        el.addEventListener('click', (e) => {
          if (e.target === el) {
            const layer = ESC_LAYERS.find((l) => l.id === id);
            if (layer && layer.canClose()) layer.close();
          }
        });
      }
      new MutationObserver(() => {
        const nowHidden = el.classList.contains('hidden');
        if (hidden === nowHidden) return;
        hidden = nowHidden;
        if (!nowHidden) {
          const opener = document.activeElement;
          openers.set(el, opener && opener !== document.body ? opener : null);
          setTimeout(() => {
            if (el.classList.contains('hidden')) return;
            const a = document.activeElement;
            if (a && el.contains(a)) return;
            const init = INITIAL[id];
            const pref = typeof init === 'function' ? init(el) : init ? el.querySelector(init) : null;
            const target = pref || focusables(el)[0];
            if (target) {
              try {
                target.focus({ preventScroll: true });
              } catch (_) {
                /* ignora */
              }
            }
          }, 60);
        } else {
          const op = openers.get(el);
          openers.delete(el);
          setTimeout(() => {
            if (topModal()) return;
            if (op && op.isConnected && op.getClientRects().length) {
              try {
                op.focus({ preventScroll: true });
              } catch (_) {
                /* ignora */
              }
            }
          }, 0);
        }
      }).observe(el, { attributes: true, attributeFilter: ['class'] });
    }
    function init() {
      for (const l of ESC_LAYERS) watch(l.id);
      document.addEventListener('keydown', onTrapKey, true);
    }
    return { init, topModal, focusables };
  })();

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      closeTopEscLayer();
      return;
    }
    soundUnlock();
    // Com a ajuda aberta (inclusive durante a partida), o teclado fica só no modal.
    if ($('helpModal') && !$('helpModal').classList.contains('hidden')) return;
    if ($('audioModal') && !$('audioModal').classList.contains('hidden')) return;
    // Outro modal aberto (perfil, foto, sair...): o teclado fica preso aos
    // controles dele — Espaço/Enter ativam botões sem plantar bomba no fundo.
    if (uiCover.modal) return;
    if (S.screen !== 'game') return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (S.spectator) return; // espectador não controla nada

    if (KEY_VEC[e.code]) {
      e.preventDefault();
      // v1.9: direção pressionada durante a mira arma a mira pelo teclado
      // (teclas seguradas desde antes de mirar continuam só como movimento).
      if (isLocalAiming() && !e.repeat) Aim.keyAimArmed = true;
      if (!S.keys.includes(e.code)) {
        S.keys.push(e.code);
        rememberTap(heldVector());
      }
      return;
    }
    if (ABILITY_KEYS.has(e.code)) {
      if (!$('overlay').classList.contains('hidden')) return;
      e.preventDefault();
      if (e.repeat) return;
      sendAbility();
      return;
    }
    if (BOMB_KEYS.has(e.code)) {
      // com o overlay aberto, deixa Enter/Espaço acionar os botões normalmente
      if (!$('overlay').classList.contains('hidden')) return;
      e.preventDefault();
      if (e.repeat) return;
      // v1.9: na mira do Lançador, Espaço/Enter confirma o arremesso e NÃO
      // afunda o botão de bomba — soltar depois não planta nada.
      if (isLocalAiming()) {
        confirmThrowAim();
        return;
      }
      // afunda o botão agora; a bomba só sai no keyup (onKeyUp).
      bombPress('k:' + e.code);
    }
  }

  function onKeyUp(e) {
    if (KEY_VEC[e.code]) {
      const i = S.keys.indexOf(e.code);
      if (i !== -1) S.keys.splice(i, 1);
      if (S.screen === 'game') e.preventDefault();
    }
    if (BOMB_KEYS.has(e.code)) {
      const src = 'k:' + e.code;
      if (BombInput.held.has(src)) {
        if (S.screen === 'game') e.preventDefault();
        bombRelease(src, S.screen === 'game' && $('overlay').classList.contains('hidden'));
      }
    }
  }

  // =========================================================================
  // Tela cheia (celular e computador)
  // - Botão ⛶ na topbar (aparece quando o navegador suporta Fullscreen API).
  // - No celular, ao criar/entrar numa sala (gesto do usuário) o jogo tenta
  //   abrir em tela cheia uma vez por carregamento; se a pessoa sair, respeita.
  // - iPhone/iPad Safari não tem Fullscreen API para sites: lá o caminho é
  //   "Adicionar à Tela de Início" (o manifest abre em display: fullscreen).
  // =========================================================================
  const FS = { autoTried: false };

  function fsElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null;
  }
  function fsApi() {
    const el = document.documentElement;
    return el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen || null;
  }
  function fsSupported() {
    return !!fsApi();
  }
  function fsUpdateBtn() {
    const btn = $('btnFullscreen');
    if (!btn) return;
    const active = !!fsElement();
    // v1.4.2: os ícones ⛶ / 🗗 são SVGs inline (o glifo 🗗 não existe em
    // muitas fontes de celular e o botão ficava vazio ao entrar em tela cheia).
    // O CSS mostra o SVG de "sair" quando .is-fullscreen está ativo.
    btn.classList.toggle('is-fullscreen', active);
    btn.title = active ? 'Sair da tela cheia' : 'Tela cheia';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  function fsEnter() {
    if (fsElement()) return Promise.resolve(true);
    const fn = fsApi();
    if (!fn) return Promise.resolve(false);
    const el = document.documentElement;
    const done = () => { fsUpdateBtn(); return true; };
    // Se o navegador recusar as opções, tenta de novo sem elas.
    const fallback = () => {
      try {
        const r = fn.call(el);
        if (r && typeof r.then === 'function') return r.then(done, () => false);
        return Promise.resolve(done());
      } catch (_) {
        return Promise.resolve(false);
      }
    };
    // No Android o navigationUI:'hide' esconde a barra de navegação. A chamada
    // é síncrona para aproveitar o gesto do usuário (ativação transitória).
    try {
      const r = fn.call(el, { navigationUI: 'hide' });
      if (r && typeof r.then === 'function') return r.then(done, fallback);
      return Promise.resolve(done());
    } catch (_) {
      return fallback();
    }
  }
  function fsExit() {
    const fn = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
    if (!fn) return;
    try {
      const r = fn.call(document);
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch (_) { /* ignora */ }
  }
  function fsToggle() {
    if (fsElement()) fsExit();
    else fsEnter();
  }
  // Chamado dentro do clique/toque que entra numa sala: aproveita o gesto do
  // usuário (a Fullscreen API exige ativação do usuário) e só age no toque.
  function fsAutoEnter() {
    if (FS.autoTried) return;
    if (!document.body.classList.contains('touch')) return;
    FS.autoTried = true;
    if (!fsSupported() || fsElement()) return;
    fsEnter();
  }
  function fsSetup() {
    const btn = $('btnFullscreen');
    if (!btn) return;
    if (!fsSupported() && !fsElement()) {
      btn.classList.add('hidden');
      return;
    }
    btn.classList.remove('hidden');
    btn.addEventListener('click', () => {
      soundUnlock();
      fsToggle();
    });
    const onChange = () => {
      fsUpdateBtn();
      if (S.screen === 'game') {
        arenaChrome = '';
        fitArena();
      }
      // Em tela cheia no celular a barra do navegador some/muda: mantém a
      // página travada no topo e o layout ajustado à nova área útil.
      window.scrollTo(0, 0);
      requestAnimationFrame(fitLayout);
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    document.addEventListener('MSFullscreenChange', onChange);
    fsUpdateBtn();
  }

  // =========================================================================
  // Inicialização
  // =========================================================================
  function init() {
    applyBaseTheme(true);
    const savedName = storeGet('bombarena_name') || '';
    S.profile.name = savedName;
    S.profile.char = CHARS[storeGet('bombarena_char')] ? storeGet('bombarena_char') : 'robo';
    S.soundOn = storeGet('bombarena_sound') !== '0';
    AudioState.load();
    updateSoundBtn();
    Sound.init();
    updateNameChip();
    initMenuUi();
    initBombUi();
    initAbilityUi();
    fsSetup();
    initUiCoverWatch();
    ModalShell.init();
    OffscreenAnim.start();

    // dispositivos de toque
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
    window.addEventListener('touchstart', () => document.body.classList.add('touch'), { once: true, passive: true });

    // ?sala=ABCD
    const params = new URLSearchParams(window.location.search);
    const code = (params.get('sala') || '').trim().toUpperCase();
    if (/^[A-Z0-9]{4}$/.test(code)) enterInviteMode(code);

    // Primeira visita: pede o nome antes de usar o menu.
    if (!savedName) openNameModal(true);

    // desbloqueia áudio no primeiro gesto
    window.addEventListener('pointerdown', soundUnlock, { passive: true });
    // Ação indisponível: tocar num botão/card desabilitado (mapa/personagem
    // bloqueado, iniciar sem mapa, etc.) devolve o som genérico de indisponível.
    document.addEventListener('pointerdown', (e) => {
      const sel = 'button:disabled, [aria-disabled="true"]';
      const t = e.target;
      let dis = t && t.closest ? t.closest(sel) : null;
      if (!dis && typeof document.elementFromPoint === 'function') {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        dis = el && el.closest ? el.closest(sel) : null;
      }
      if (!dis) return;
      soundUnlock();
      Sound.selUnavailable();
    }, true);

    // topo: nome, som, ajuda
    $('btnName').addEventListener('click', () => openNameModal(false));
    $('formName').addEventListener('submit', (e) => {
      e.preventDefault();
      saveName($('inputName').value);
    });
    $('inputName').addEventListener('input', () => {
      $('nameMsg').textContent = '';
    });
    $('btnNameCancel').addEventListener('click', closeNameModal);
    $('nameModal').addEventListener('click', (e) => {
      if (e.target === $('nameModal')) closeNameModal();
    });
    $('btnProfilePic').addEventListener('click', openAvatarModal);
    $('btnAvatarClose').addEventListener('click', () => closeAvatarModal());
    $('avatarModal').addEventListener('click', (e) => {
      if (e.target === $('avatarModal')) closeAvatarModal();
    });
    $('avatarPics').addEventListener('click', (e) => {
      const opt = e.target.closest && e.target.closest('[data-profile-pic]');
      if (opt) selectProfilePicture(opt.getAttribute('data-profile-pic'));
    });
    $('btnSound').addEventListener('click', () => {
      S.soundOn = !S.soundOn;
      Sound.unlock();
      audioChanged(true);
    });
    // v1.5: engrenagem no topo direito abre o modal de áudio (volume geral,
    // música e efeitos; clicar no ícone de cada faixa alterna o mudo).
    // v1.5.3: abrir as configurações de áudio não toca som_ligar.ogg.
    $('btnSettings').addEventListener('click', () => {
      soundUnlock();
      openAudioModal();
    });
    $('btnAudioClose').addEventListener('click', closeAudioModal);
    $('audioModal').addEventListener('click', (e) => {
      if (e.target === $('audioModal')) closeAudioModal();
    });
    const audioRows = $('audioRows');
    if (audioRows) {
      audioRows.addEventListener('input', (e) => {
        const slider = e.target.closest && e.target.closest('[data-audio-slider]');
        if (slider) setAudioChannel(slider.getAttribute('data-audio-slider'), slider.value, false);
      });
      audioRows.addEventListener('change', (e) => {
        const slider = e.target.closest && e.target.closest('[data-audio-slider]');
        if (slider) setAudioChannel(slider.getAttribute('data-audio-slider'), slider.value, true);
      });
      audioRows.addEventListener('click', (e) => {
        const mute = e.target.closest && e.target.closest('[data-audio-mute]');
        if (mute) toggleAudioMute(mute.getAttribute('data-audio-mute'));
      });
    }
    $('btnHelp').addEventListener('click', openHelp);
    $('btnHelpClose').addEventListener('click', closeHelp);
    $('helpModal').addEventListener('click', (e) => {
      if (e.target === $('helpModal')) closeHelp();
    });
    initHelpGuide();
    initUpdatesUi();

    // v2: menu compacto "⋯" da topbar no celular deitado (tela cheia + ajuda).
    // A engrenagem continua sendo o único ponto de áudio e o "Sair" fica sempre
    // visível; tela cheia e ajuda entram neste popover para o cluster caber no
    // canto superior esquerdo sem roubar altura da arena.
    const closeGameMenu = () => {
      const pop = $('gameMenuPop');
      const btn = $('btnGameMenu');
      if (pop) pop.classList.add('hidden');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    };
    if ($('btnGameMenu')) {
      $('btnGameMenu').addEventListener('click', (e) => {
        e.stopPropagation();
        soundUnlock();
        const pop = $('gameMenuPop');
        if (!pop) return;
        const open = pop.classList.contains('hidden');
        pop.classList.toggle('hidden', !open);
        $('btnGameMenu').setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }
    if ($('btnGameFs')) {
      $('btnGameFs').addEventListener('click', () => {
        closeGameMenu();
        if ($('btnFullscreen')) $('btnFullscreen').click();
      });
    }
    if ($('btnGameHelp')) {
      $('btnGameHelp').addEventListener('click', () => {
        closeGameMenu();
        if ($('btnHelp')) $('btnHelp').click();
      });
    }
    document.addEventListener('pointerdown', (e) => {
      const pop = $('gameMenuPop');
      if (!pop || pop.classList.contains('hidden')) return;
      const t = e.target;
      if (t && t.closest && (t.closest('#gameMenuPop') || t.closest('#btnGameMenu'))) return;
      closeGameMenu();
    });
    window.addEventListener('resize', closeGameMenu);
    window.addEventListener('orientationchange', closeGameMenu);

    // modal da sala: criar (só visibilidade) no menu e configurações no lobby
    $('roomCfgVis').addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-cfg-vis]');
      if (!btn) return;
      soundUnlock();
      const prev = S.roomCfg.visibility;
      const vis = readSettings({ visibility: btn.getAttribute('data-cfg-vis') }).visibility;
      S.roomCfg.visibility = vis;
      if (prev !== vis) Sound.selRoom();
      renderRoomCfgModal();
    });
    $('cfgAllowSpectators').addEventListener('change', (e) => {
      S.roomCfg.allowSpectators = !!e.target.checked;
      soundUnlock();
      Sound.selToggle(e.target.checked);
    });
    $('cfgAllowJoin').addEventListener('change', (e) => {
      S.roomCfg.allowJoin = !!e.target.checked;
      soundUnlock();
      Sound.selToggle(e.target.checked);
    });
    $('btnMapPickClose').addEventListener('click', () => closeMapPickModal());
    if ($('btnMapPickConfirm')) $('btnMapPickConfirm').addEventListener('click', confirmMapPick);
    $('mapPickModal').addEventListener('click', (e) => {
      if (e.target === $('mapPickModal')) closeMapPickModal();
    });
    // Segurar o card do mapa (~600ms) ativa/desativa o modo difícil: o fogo
    // se espalha durante o hold; soltar antes cancela.
    const mapPickGridEl = $('mapPickGrid');
    mapPickGridEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const opt = e.target.closest && e.target.closest('[data-map-pick]');
      if (!opt || opt.disabled) {
        suppressMapClick = false;
        return;
      }
      suppressMapClick = false;
      beginMapHardHold(opt);
    });
    const cancelMapHoldIfReleased = () => {
      if (mapHardHold) stopMapHardHold(true);
    };
    mapPickGridEl.addEventListener('pointerup', cancelMapHoldIfReleased);
    mapPickGridEl.addEventListener('pointercancel', cancelMapHoldIfReleased);
    mapPickGridEl.addEventListener('pointerleave', cancelMapHoldIfReleased);
    mapPickGridEl.addEventListener('pointermove', (e) => {
      if (!mapHardHold) return;
      const opt = e.target.closest && e.target.closest('[data-map-pick]');
      if (opt !== mapHardHold.card) stopMapHardHold(true);
    });
    mapPickGridEl.addEventListener('contextmenu', (e) => {
      if (mapPickStandalone) e.preventDefault();
    });
    mapPickGridEl.addEventListener('click', (e) => {
      if (suppressMapClick) {
        suppressMapClick = false;
        return;
      }
      const opt = e.target.closest && e.target.closest('[data-map-pick]');
      if (!opt || opt.disabled) return;
      pickMap(opt.getAttribute('data-map-pick'));
    });
    const timeSliderEl = $('roomCfgTime');
    const timeSliderBox = $('roomCfgTimeSlider');
    let sliderHeld = false;
    let sliderTimer = 0;
    const endSliderDrag = () => {
      sliderHeld = false;
      clearTimeout(sliderTimer);
      sliderTimer = setTimeout(() => timeSliderBox.classList.remove('dragging'), 110);
    };
    timeSliderEl.addEventListener('pointerdown', () => {
      sliderHeld = true;
      clearTimeout(sliderTimer);
      timeSliderBox.classList.add('dragging');
    });
    window.addEventListener('pointerup', () => { if (sliderHeld) endSliderDrag(); });
    window.addEventListener('pointercancel', () => { if (sliderHeld) endSliderDrag(); });
    timeSliderEl.addEventListener('blur', () => { if (sliderHeld) endSliderDrag(); });
    const onTimeSlide = (e) => {
      const slider = e.target.closest && e.target.closest('#roomCfgTime');
      if (!slider) return;
      setRoomCfgTime(slider.value);
      clearTimeout(sliderTimer);
      timeSliderBox.classList.add('dragging');
      if (!sliderHeld) sliderTimer = setTimeout(() => timeSliderBox.classList.remove('dragging'), 220);
    };
    timeSliderEl.addEventListener('input', onTimeSlide);
    timeSliderEl.addEventListener('change', onTimeSlide);
    // clicar num marco (1:30 … 3:00) pula direto para aquele tempo; o
    // sel_tempo.ogg toca dentro de setRoomCfgTime quando o tempo muda de verdade.
    $('roomCfgTimeTicks').addEventListener('click', (e) => {
      const tick = e.target.closest && e.target.closest('[data-cfg-time-tick]');
      if (!tick || !S.roomCfg.open) return;
      soundUnlock();
      setRoomCfgTime(Number(tick.getAttribute('data-cfg-time-tick')));
      clearTimeout(sliderTimer);
      timeSliderBox.classList.add('dragging');
      sliderTimer = setTimeout(() => timeSliderBox.classList.remove('dragging'), 220);
    });
    $('btnRoomCfgConfirm').addEventListener('click', confirmRoomCfg);
    $('btnRoomCfgCancel').addEventListener('click', closeRoomCfgModal);
    $('btnRoomCfgClose').addEventListener('click', closeRoomCfgModal);
    $('roomCfgModal').addEventListener('click', (e) => {
      if (e.target === $('roomCfgModal')) closeRoomCfgModal();
    });

    // menu principal: só os dois botões grandes. "Criar Sala" abre o modal
    // perguntando o tipo de sala (Pública, Código ou Privada); o resto entra
    // com os padrões (último mapa usado neste computador, 1:30, espectadores
    // e entrada liberados) e pode ser ajustado no lobby.
    $('btnMenuCreate').addEventListener('click', () => {
      soundUnlock();
      openCreateRoomModal();
    });
    $('btnMenuJoin').addEventListener('click', openJoinPanel);
    $('btnJoinBack').addEventListener('click', () => {
      closeJoinPanel();
      setMenuMsg('');
      window.scrollTo(0, 0);
    });
    // v2.0: rail lateral do menu — Início, Salas, Configurações e Ajuda
    // (o indicador "Em breve" é estático; Configurações/Ajuda abrem os modais
    // já existentes, os mesmos dos botões da topbar).
    $('navHome').addEventListener('click', () => {
      soundUnlock();
      closeJoinPanel();
      setMenuMsg('');
      syncMenuNav();
      window.scrollTo(0, 0);
      const home = $('menuHome');
      if (home) home.scrollTop = 0;
    });
    $('navRooms').addEventListener('click', () => {
      soundUnlock();
      openJoinPanel();
      syncMenuNav();
      window.scrollTo(0, 0);
    });
    $('navSettings').addEventListener('click', () => {
      soundUnlock();
      openAudioModal();
    });
    $('navHelp').addEventListener('click', () => {
      openHelp();
    });
    // Card de novidades: abre o modal com o histórico completo de atualizações.
    $('btnMenuNews').addEventListener('click', () => {
      soundUnlock();
      openUpdatesModal();
    });
    $('formJoin').addEventListener('submit', (e) => {
      e.preventDefault();
      submitJoin();
    });
    $('inputCode').addEventListener('input', () => {
      const el = $('inputCode');
      el.value = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    });
    $('btnRefreshRooms').addEventListener('click', () => {
      soundUnlock();
      fetchRooms(true);
    });
    const joinTabs = $('joinTabs');
    if (joinTabs) {
      joinTabs.addEventListener('click', (e) => {
        const btn = e.target.closest && e.target.closest('[data-rooms-tab]');
        if (!btn || btn.hidden) return;
        soundUnlock();
        selectRoomsTab(btn.getAttribute('data-rooms-tab'));
      });
      joinTabs.addEventListener('keydown', (e) => {
        const btns = Array.from(joinTabs.querySelectorAll('[data-rooms-tab]:not([hidden])'));
        const idx = btns.indexOf(document.activeElement);
        if (idx < 0) return;
        let next = -1;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % btns.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + btns.length) % btns.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = btns.length - 1;
        if (next < 0) return;
        e.preventDefault();
        const target = btns[next];
        target.focus();
        selectRoomsTab(target.getAttribute('data-rooms-tab'));
      });
    }
    $('joinPanel').addEventListener('click', (e) => {
      const enter = e.target.closest && e.target.closest('[data-enter]');
      if (enter) {
        startJoin(enter.getAttribute('data-enter'));
        return;
      }
      const watch = e.target.closest && e.target.closest('[data-watch]');
      if (watch) startSpectate(watch.getAttribute('data-watch'));
    });

    // modo convite (?sala=XXXX)
    $('btnInviteHome').addEventListener('click', () => {
      exitInviteMode();
      closeJoinPanel();
      setMenuMsg('');
      window.scrollTo(0, 0);
    });
    $('btnInviteCreate').addEventListener('click', () => {
      exitInviteMode();
      setMenuMsg('');
      soundUnlock();
      openCreateRoomModal();
    });
    $('formInvite').addEventListener('submit', (e) => {
      e.preventDefault();
      submitJoin();
    });

    // sair durante a partida / transmissão: sempre com o aviso de confirmação
    $('btnLeaveGame').addEventListener('click', () => askLeave(false));

    // aviso de saída
    $('btnLeaveStay').addEventListener('click', closeLeaveModal);
    $('btnLeaveConfirm').addEventListener('click', confirmLeaveModal);
    $('leaveModal').addEventListener('click', (e) => {
      if (e.target === $('leaveModal')) closeLeaveModal();
    });

    // seletor de bot por vaga/dificuldade
    $('btnBotClose').addEventListener('click', closeBotModal);
    $('botModal').addEventListener('click', (e) => {
      if (e.target === $('botModal')) closeBotModal();
    });
    $('botPicks').addEventListener('click', (e) => {
      const pick = e.target.closest && e.target.closest('[data-bot-level]');
      if (pick) pickBotLevel(pick.getAttribute('data-bot-level'));
    });

    // lobby
    $('btnCopyLink').addEventListener('click', copyInvite);
    // personagem: o cartão-resumo no lobby abre o modal de seleção
    // (#charPickModal); escolher um personagem aplica e fecha o modal.
    $('charPicker').addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-open-char-pick]');
      if (!btn) return;
      soundUnlock();
      openCharPickModal();
    });
    $('btnCharPickClose').addEventListener('click', closeCharPickModal);
    $('charPickModal').addEventListener('click', (e) => {
      if (e.target === $('charPickModal')) closeCharPickModal();
    });
    $('charPickGrid').addEventListener('click', (e) => {
      const opt = e.target.closest && e.target.closest('[data-char-pick]');
      if (!opt || opt.disabled) return;
      selectCharPickDraft(opt.getAttribute('data-char-pick'));
    });
    $('btnCharPickConfirm').addEventListener('click', confirmCharPick);
    // troca de vaga: aceitar/recusar o pedido recebido de outro jogador
    // (v1.5.1: notificação flutuante no canto superior direito, sem modal)
    $('btnSwapAccept').addEventListener('click', () => {
      soundUnlock();
      closeSwapNotice(true);
    });
    $('btnSwapDecline').addEventListener('click', () => {
      soundUnlock();
      Sound.synth('deny');
      closeSwapNotice(false);
    });
    $('btnSwapClose').addEventListener('click', () => {
      soundUnlock();
      closeSwapNotice(false);
    });
    $('btnStart').addEventListener('click', () => {
      soundUnlock();
      sendMsg({ t: 'start' });
    });
    $('btnLeave').addEventListener('click', () => askLeave(false));
    $('lobbySlots').addEventListener('click', (e) => {
      if (performance.now() - SlotDrag.justDraggedAt < 350) {
        e.preventDefault();
        return;
      }
      const remove = e.target.closest && e.target.closest('[data-remove]');
      if (remove) {
        const rid = remove.getAttribute('data-remove');
        const isBot = remove.getAttribute('data-remove-bot') === '1';
        sendMsg({ t: isBot ? 'removeBot' : 'removePlayer', id: rid });
        return;
      }
      const botEdit = e.target.closest && e.target.closest('[data-bot-edit]');
      if (botEdit) {
        soundUnlock();
        openBotEditModal(botEdit.getAttribute('data-bot-edit'));
        return;
      }
      const slotBtn = e.target.closest && e.target.closest('[data-bot-slot]');
      if (slotBtn) {
        soundUnlock();
        openBotModal(Number(slotBtn.getAttribute('data-bot-slot')));
      }
    });
    // v1.4.2: arrastar cards (mouse/toque) — o anfitrião arrasta qualquer
    // card; os demais jogadores arrastam o próprio card. Soltar numa vaga
    // livre move; soltar sobre outro card troca de lugar.
    $('lobbySlots').addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const room = S.room;
      if (!room || room.phase !== 'lobby' || !S.you || S.spectator) return;
      if (e.target.closest && e.target.closest('[data-remove], [data-bot-edit]')) return;
      const card = e.target.closest && e.target.closest('[data-drag-id]');
      if (!card) return;
      const id = card.getAttribute('data-drag-id');
      if (room.hostId !== S.you.id && id !== S.you.id) return;
      SlotDrag.pending = {
        id,
        slot: Number(card.getAttribute('data-drag-slot')),
        card,
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
      };
    });
    window.addEventListener('pointermove', onSlotDragMove, { passive: false });
    window.addEventListener('pointerup', onSlotDragEnd);
    window.addEventListener('pointercancel', onSlotDragEnd);
    $('lobbySettings').addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-open-settings]');
      if (!btn) return;
      soundUnlock();
      // Mapa no lobby (card do mapa ou "Escolher mapa") abre o seletor
      // autônomo direto, sem passar pelas configurações da sala.
      if (btn.hasAttribute('data-open-map-pick')) {
        openMapPickModal();
        return;
      }
      openEditRoomModal();
    });

    // pedidos de entrada/transmissão (anfitrião de sala privada)
    $('reqPanel').addEventListener('click', (e) => {
      const accept = e.target.closest && e.target.closest('[data-req-accept]');
      const deny = e.target.closest && e.target.closest('[data-req-deny]');
      const btn = accept || deny;
      if (!btn) return;
      const row = btn.closest('.req-item');
      if (row) row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const id = accept ? accept.getAttribute('data-req-accept') : deny.getAttribute('data-req-deny');
      sendMsg({ t: 'joinDecision', id, accept: !!accept });
    });

    // overlay de fim de rodada / partida
    $('btnRematch').addEventListener('click', () => {
      soundUnlock();
      sendMsg({ t: 'rematch' });
      $('btnRematch').disabled = true;
      $('btnRematch').textContent = 'Iniciando…';
    });
    $('btnBackLobby').addEventListener('click', () => {
      if (S.room && S.room.phase === 'matchEnd' && S.you && S.you.host) sendMsg({ t: 'toLobby' });
      else askLeave(false);
    });

    // voltar do celular / botão voltar do navegador: estando numa sala, não
    // derruba a sessão — abre o aviso de saída (modal).
    window.addEventListener('popstate', (e) => {
      if (Hist.restoring) {
        // Chegamos de volta à entrada de proteção depois de cancelar o aviso.
        Hist.restoring = false;
        clearTimeout(Hist.restoreTimer);
        Hist.guard = true;
        return;
      }
      if (S.room) {
        Hist.guard = false;
        if (!Leave.open) askLeave(true);
        return;
      }
      // Fora de sala: se o histórico caiu numa entrada antiga da sala, limpa o
      // endereço para não reabrir convite/sala por engano.
      if (e.state && e.state.bombarena) clearRoomUrl();
    });

    // teclado virtual do celular: mantém o campo do nome visível acima dele
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onViewportChange);
      window.visualViewport.addEventListener('scroll', onViewportChange);
    }
    $('inputName').addEventListener('focus', () => {
      onViewportChange();
      setTimeout(onViewportChange, 260);
    });
    $('inputName').addEventListener('blur', () => setTimeout(onViewportChange, 60));

    // v1.9: mouse na arena define a mira do Lançador (prioridade sobre o
    // teclado; parado por 0,3 s, setas/WASD assumem — ver computeAimTarget).
    // Guarda as coordenadas cruas, inclusive fora da arena/do mapa: apontar
    // além do alcance usa a maior distância válida naquela direção.
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      if (S.screen !== 'game' || S.spectator || !canvas) return;
      const r = canvas.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) return;
      const lx = ((e.clientX - r.left) * W) / r.width;
      const ly = ((e.clientY - r.top) * H) / r.height;
      if (!Number.isFinite(lx) || !Number.isFinite(ly)) return;
      Aim.mouseX = lx;
      Aim.mouseY = ly;
      Aim.hasMouse = true;
      Aim.lastMouseMoveAt = performance.now();
    }, { passive: true });
    // v1.9: clique esquerdo do mouse na arena confirma o arremesso durante a
    // mira do Lançador (mesmo alvo do cursor; sem plantar bomba).
    if (canvas) {
      canvas.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || e.button !== 0) return;
        if (!isLocalAiming()) return;
        const pt = arenaPointFromClient(e.clientX, e.clientY);
        if (pt) {
          Aim.mouseX = pt.x;
          Aim.mouseY = pt.y;
          Aim.hasMouse = true;
          Aim.lastMouseMoveAt = performance.now();
        }
        if (confirmThrowAim()) e.preventDefault();
      });
      canvas.addEventListener('contextmenu', (e) => {
        if (isLocalAiming()) e.preventDefault();
      });
    }

    // teclado e foco
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllInputs);
    // Aba oculta: só solta os inputs e silencia a ventania; o jogo (rAF,
    // música e efeitos) NÃO é suspenso — alt+tab para outra janela continua
    // rodando normalmente. Quando o navegador pausa o rAF por aba oculta, ele
    // mesmo retoma o callback pendente ao voltar.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        releaseAllInputs();
        // Aba oculta também silencia a ventania (o rAF pausa; ao voltar, o
        // loop principal reaplica o nível se a rajada ainda estiver ativa).
        Sound.setGust(0);
      }
    });
    window.addEventListener('online', () => {
      if (S.session && !Net.joined && Net.wantOpen) {
        clearTimeout(Net.retryTimer);
        Net.retryTimer = setTimeout(openSocket, 300);
      }
    });

    // joystick (toque)
    setupJoystick();

    // botão de bomba: afunda ao pressionar e só planta ao soltar (mouse/toque),
    // igual ao Espaço/Enter no teclado.
    for (const id of ['touchBomb', 'bombBtn']) {
      const btn = $(id);
      if (!btn) continue;
      // v1.5.2.1 (celular): no iOS/WebKit o toque longo no botão podia
      // abrir a lupa/seleção e disparar pointercancel, cancelando a carga do
      // NUKE antes do lançamento. Cancelar o touchstart (não-passivo) junto com
      // -webkit-touch-callout/-webkit-user-select no CSS mantém o dedo preso ao
      // botão durante toda a carga; os pointer events continuam valendo.
      btn.addEventListener('touchstart', (e) => {
        if (e.cancelable) e.preventDefault();
      }, { passive: false });
      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        soundUnlock();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch (_) {
          /* ignora */
        }
        bombPress('p:' + id + ':' + e.pointerId);
      });
      const srcOf = (e) => 'p:' + id + ':' + e.pointerId;
      btn.addEventListener('pointerup', (e) => {
        bombRelease(srcOf(e), true);
      });
      btn.addEventListener('pointercancel', (e) => {
        bombRelease(srcOf(e), false);
      });
      btn.addEventListener('lostpointercapture', (e) => {
        bombRelease(srcOf(e), false);
      });
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // nitidez ao mudar de tela/monitor: o canvas da arena segue o tamanho CSS
    // exibido × DPR (syncArenaCanvas recria só quando o alvo muda).
    window.addEventListener('resize', () => {
      fitLayout();
      syncArenaCanvas();
      if (S.screen === 'game') window.requestAnimationFrame(fitLayout);
    });
    window.addEventListener('orientationchange', () => {
      fitLayout();
      setTimeout(fitLayout, 220);
      setTimeout(fitLayout, 600);
    });

    // v1.4.2: no celular a página não rola (nem na partida, nem na página
    // inicial). O gesto de arrastar só rola dentro de modais, da lista de
    // salas e do lobby; no resto o navegador não desce a página nem puxa o
    // "atualizar" (pull-to-refresh).
    document.addEventListener('touchmove', (e) => {
      if (!document.body.classList.contains('touch')) return;
      if (e.touches && e.touches.length > 1) return;
      const t = e.target;
      const scrollable = t && t.closest && t.closest('.modal, #screen-lobby, .room-list, .join-layout, #menuHome, .join-panel, .invite-mode-wrap');
      if (scrollable) return;
      if (S.screen === 'game' || S.screen === 'menu') e.preventDefault();
    }, { passive: false });

    // v1.10: o loop só liga quando a tela de jogo é aberta (showScreen/ensureLoop);
    // no menu/lobby não há rAF contínuo — as animações de UI são CSS.
    ensureLoop();
    setupPerfDiag();

    // versão no canto da marca: vX.Y.Z + commit publicado (quando o Render informa)
    fetch('/healthz', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((h) => {
        if (!h) return;
        let flagsChanged = false;
        // HOTFIX: mapas e personagens liberados no servidor — ignora o
        // `renderHost` do /healthz para nunca bloquear os modais.
        if (S.renderHost) {
          S.renderHost = false;
          flagsChanged = true;
        }
        if (Array.isArray(h.lockedCharIds)) {
          const nextChars = {};
          for (const id of h.lockedCharIds) if (CHARS[id]) nextChars[id] = true;
          S.lockedChars = nextChars;
          flagsChanged = true;
        }
        if (Array.isArray(h.lockedMapIds)) {
          const next = {};
          for (const id of h.lockedMapIds) next[cleanMapId(id)] = true;
          S.lockedMaps = next;
          flagsChanged = true;
        }
        if (flagsChanged) {
          if (S.roomCfg && S.roomCfg.open) {
            if (S.roomCfg.mapId && isMapLocked(S.roomCfg.mapId)) S.roomCfg.mapId = DEFAULT_MAP_ID;
            renderRoomCfgModal();
          }
          if ($('mapPickModal') && !$('mapPickModal').classList.contains('hidden')) renderMapPickModal();
          if (S.room && S.room.settings && S.room.settings.mapId && isMapLocked(S.room.settings.mapId)) {
            S.room.settings.mapId = DEFAULT_MAP_ID;
          }
          if (S.room && S.room.settings) S.room.settings = readSettings(S.room.settings);
          if ($('charPickModal') && !$('charPickModal').classList.contains('hidden')) renderCharPickModal();
          S.lobbySig = '';
          if (S.screen === 'lobby' && S.room && S.you) renderLobby();
        }
        if (!h.version) return;
        const tag = $('versionTag');
        if (!tag) return;
        const commit = h.commit ? ' · ' + String(h.commit).slice(0, 7) : '';
        tag.textContent = 'v' + h.version + commit;
        tag.title = 'Versão do jogo' + (h.commit ? ' (commit ' + String(h.commit).slice(0, 7) + ')' : '');
      })
      .catch(() => {});

    // se a URL tem sala e já temos um id salvo, tenta voltar direto para a partida
    tryAutoJoin();
  }

  // Painel de diagnóstico opcional (abrir com ?diag=1): mostra na tela o build
  // ativo, Hz do rAF (taxa da tela), ticks processados do loop e desenhos
  // reais da arena por segundo, canvas/DPR, tier do MapFx, tamanho do snapshot
  // e heap. Sem custo quando o parâmetro não está na URL.
  function setupPerfDiag() {
    if (typeof location === 'undefined' || !/[?&]diag=1(?:&|$)/.test(location.search)) return;
    if (document.getElementById('perfDiag')) return;
    const box = document.createElement('div');
    box.id = 'perfDiag';
    box.style.cssText = 'position:fixed;left:4px;top:4px;z-index:99999;pointer-events:none;' +
      'background:rgba(0,0,0,.78);color:#8f8;font:11px/1.35 ui-monospace,Consolas,monospace;' +
      'padding:5px 7px;border-radius:6px;white-space:pre;max-width:calc(100vw - 16px);';
    document.body.appendChild(box);
    // v1.12: identifica o renderizador GPU do navegador (WebGL) — se aparecer
    // SwiftShader/llvmpipe/software, o Chrome está sem aceleração de hardware e
    // os canvas caem na CPU, o que explica consumo alto. Só roda com ?diag=1.
    const gpuRenderer = (() => {
      try {
        const t = document.createElement('canvas');
        const gl = t.getContext('webgl') || t.getContext('experimental-webgl');
        if (!gl) return 'sem WebGL';
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const name = String((ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '?');
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
        const soft = /swiftshader|llvmpipe|software|basic render/i.test(name);
        return (soft ? 'SOFTWARE! ' : '') + name.slice(0, 60);
      } catch (_) {
        return '?';
      }
    })();
    let last = performance.now(), lastDraws = perfStats.draws, lastRaf = perfStats.raf, lastTicks = perfStats.ticks;
    let hz = 0, tps = 0, dps = 0;
    setInterval(() => {
      const now = performance.now();
      const dt = Math.max(1, now - last);
      dps = (perfStats.draws - lastDraws) * 1000 / dt;
      tps = (perfStats.ticks - lastTicks) * 1000 / dt;
      hz = (perfStats.raf - lastRaf) * 1000 / dt;
      last = now; lastDraws = perfStats.draws; lastRaf = perfStats.raf; lastTicks = perfStats.ticks;
      const st = typeof window.__mapFxStats === 'function' ? window.__mapFxStats() : null;
      const mem = performance.memory && performance.memory.usedJSHeapSize
        ? (performance.memory.usedJSHeapSize / 1048576).toFixed(1) + 'MB' : '-';
      const snapKb = S.snap ? (JSON.stringify(S.snap).length / 1024).toFixed(1) + 'KB' : '-';
      box.textContent = [
        'build ' + perfStats.build + ' · tela ' + S.screen + (document.hidden ? ' (oculta)' : ''),
        'rAF ' + hz.toFixed(0) + '/s · loop ' + tps.toFixed(0) + '/s · arena ' + dps.toFixed(0) + '/s',
        'canvas ' + canvas.width + '×' + canvas.height + ' · dpr ' + dpr + ' · device ' + (window.devicePixelRatio || 1),
        'janela ' + window.innerWidth + '×' + window.innerHeight + ' · touch ' + (document.body.classList.contains('touch') ? 'sim' : 'não'),
        'MapFx tier ' + (st ? st.tier : '-') + ' · ema ' + (st ? st.ema.toFixed(1) : '-') + 'ms' +
          (st && st.mapW ? ' · canvas ' + st.mapW + '×' + st.mapH : ''),
        'gpu ' + gpuRenderer,
        'snap ' + snapKb + ' · heap ' + mem,
      ].join('\n');
    }, 500);
  }

  init();
})();
