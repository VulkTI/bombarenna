/*
 * BOMBARENA — registro de mapas (fonte única para servidor e cliente).
 *
 * Cada mapa é um TEMA VISUAL: o tabuleiro 15×13 e as regras de colisão não
 * mudam. O registro guarda id, textos, assets, as paletas de arena, lobby e
 * HUD da partida, o evento especial (`event`) e os efeitos de ambiente (`fx`).
 * Novos mapas entram aqui + em public/assets/maps/<id>/.
 *
 * `event.kind` é o contrato do evento especial do mapa (ver
 * src/server/arena-events.js). Mapas sem evento especial (ex.: Campos
 * Gramados, que só tem o fechamento em anéis) deixam `event` ausente/null:
 *  - 'voltaic-gem' → Raio da Arena Voltaica (Arena Voltaica).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.Bombarena = root.Bombarena || {};
    root.Bombarena.maps = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Paletas de segurança usadas para completar um theme.json incompleto.
  const DEFAULT_ARENA = {
    floor: '#111a33', floorAlt: '#1a2848', floorShine: '#3b5688', floorShade: '#080d1d',
    grid: 'rgba(140, 170, 255, 0.10)', border: '#5b70a8', borderBright: '#a7c4ff',
    borderGlow: 'rgba(126, 158, 255, 0.42)', shadow: 'rgba(3, 5, 14, 0.62)',
    wall: { top: '#3b4f82', mid: '#273761', bottom: '#151f3d', outline: '#070b1b', highlight: '#9bb8ff', detail: '#ffb23e', stud: '#c3d1fa' },
    brick: { top: '#f2a33b', topAlt: '#db8126', bottom: '#8e3d1f', mortar: '#4a1c15', highlight: '#ffd782', shade: '#612619', outline: '#210c0e' },
  };
  const DEFAULT_LOBBY = {
    bg: '#070a19', bg2: '#141a3c', surface: 'rgba(17, 23, 50, 0.80)', surfaceStrong: '#12183a', surface2: '#1c244d',
    border: 'rgba(190, 204, 255, 0.14)', borderStrong: 'rgba(255, 176, 46, 0.42)', text: '#f6f2ea', textMuted: '#aeb7da',
    accent: '#ffb02e', accentStrong: '#ff8a1f', accentText: '#1b1205', accentSoft: 'rgba(255, 176, 46, 0.16)',
    secondary: '#a77bff', secondarySoft: 'rgba(167, 123, 255, 0.20)', success: '#58e39a', danger: '#ff6f7d', info: '#6ac8ff',
    glowA: 'rgba(255, 138, 31, 0.42)', glowB: 'rgba(139, 92, 255, 0.48)', scrim: 'rgba(4, 6, 18, 0.72)',
  };
  const DEFAULT_MATCH = {
    hudSurface: 'rgba(8, 11, 28, 0.76)', hudBorder: 'rgba(190, 204, 255, 0.20)',
    accent: '#ffb43a', accentText: '#1c1204', text: '#f8f4ec', muted: '#b7c1e2',
  };

  // Paleta de Campos Gramados: campina ensolarada, pedra com musgo e madeira.
  const MEADOW_ARENA = {
    floor: '#2f6b2e', floorAlt: '#3a7d36', floorShine: '#8fd16a', floorShade: '#1c4420',
    grid: 'rgba(220, 255, 190, 0.10)', border: '#7a5a2e', borderBright: '#d9b36a',
    borderGlow: 'rgba(255, 214, 120, 0.35)', shadow: 'rgba(10, 25, 12, 0.55)',
    wall: { top: '#7b8f4a', mid: '#5c6f36', bottom: '#3a4a24', outline: '#1a2412', highlight: '#d7e89a', detail: '#ffd166', stud: '#e9f2c0' },
    brick: { top: '#c98a4b', topAlt: '#a86c34', bottom: '#6d4022', mortar: '#3c2213', highlight: '#f2c686', shade: '#4f2c18', outline: '#20100a' },
  };
  const MEADOW_LOBBY = {
    bg: '#07160c', bg2: '#123018', surface: 'rgba(15, 38, 22, 0.82)', surfaceStrong: '#10291a', surface2: '#1a3d24',
    border: 'rgba(214, 255, 190, 0.16)', borderStrong: 'rgba(255, 209, 102, 0.45)', text: '#f7f4e8', textMuted: '#b9d1ae',
    accent: '#ffd166', accentStrong: '#ffb84d', accentText: '#231a05', accentSoft: 'rgba(255, 209, 102, 0.18)',
    secondary: '#7bd88f', secondarySoft: 'rgba(123, 216, 143, 0.22)', success: '#5fe38f', danger: '#ff7a6b', info: '#7fd8ff',
    glowA: 'rgba(255, 209, 102, 0.38)', glowB: 'rgba(94, 200, 120, 0.42)', scrim: 'rgba(4, 14, 8, 0.74)',
  };
  const MEADOW_MATCH = {
    hudSurface: 'rgba(8, 24, 14, 0.78)', hudBorder: 'rgba(214, 255, 190, 0.22)',
    accent: '#ffd166', accentText: '#231a05', text: '#f8f6ea', muted: '#c3d9b6',
  };

  // -------------------------------------------------------------------------
  // Evento especial: contrato de dados (o comportamento fica no servidor)
  // -------------------------------------------------------------------------
  const EVENT_KINDS = Object.freeze(['voltaic-gem']);
  const EVENT_TEXT_FIELDS = ['name'];

  /** Normaliza o evento especial; devolve null quando o mapa não tem evento. */
  function normalizeEvent(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    if (!EVENT_KINDS.includes(r.kind)) return null;
    const base = { kind: r.kind, name: 'Raio da Arena Voltaica' };
    for (const f of EVENT_TEXT_FIELDS) if (typeof r[f] === 'string' && r[f].trim()) base[f] = r[f];
    return base;
  }

  const MAPS = {
    'arena-voltaica': {
      id: 'arena-voltaica',
      name: 'Arena Voltaica',
      tagline: 'Onde o âmbar encontra a tempestade violeta.',
      description: 'Uma ruína tecno-arcana suspensa num céu índigo, movida por um núcleo de energia âmbar e cortada por arcos elétricos violetas.',
      assets: {
        thumb: 'thumb.jpg',
        lobbyBg: 'lobby-bg.jpg',
        matchUltrawide: 'match-ultrawide.jpg',
        matchPortrait: 'match-portrait.jpg',
      },
      arena: DEFAULT_ARENA,
      lobby: DEFAULT_LOBBY,
      match: DEFAULT_MATCH,
      event: normalizeEvent({
        kind: 'voltaic-gem',
        name: 'Raio da Arena Voltaica',
      }),
      fx: {
        ambient: 'storm',
        // Gema acima da arena: centro do santuário de asas em % da arte de partida
        // (x/y no ultrawide 2048x864; portraitY no retrato 1080x1920).
        gem: { x: 50, y: 11.5, portraitY: 12.5, color: '#ffb23e', glow: '#a77bff' },
        // Gemas secundárias (100% visuais no cliente: não disparam o evento do
        // servidor nem miram casas). x/y/r em px da arte; aim = direção média
        // do raio roxo visual em graus (0 = direita, -90 = cima); spread = leque;
        // ev = [espera inicial (s), intervalo base no início da rodada (s), jitter (s)]
        // — o intervalo encolhe até ~27% do base conforme a rodada avança.
        // idle: flutua, pulsa e gira argolas; event: carrega, acelera e descarrega.
        gems: [
          { id: 'tower3', art: 'wide', x: 1668, y: 246, r: 14, aim: -90, spread: 85, ev: [3.5, 17, 5] },
          { id: 'wheel', art: 'wide', x: 1928, y: 416, r: 30, aim: 180, spread: 85, ev: [6.5, 19, 5] },
          { id: 'pedL', art: 'portrait', x: 149, y: 1508, r: 17, aim: -65, spread: 70, ev: [2.5, 16, 5] },
          { id: 'pedR', art: 'portrait', x: 931, y: 1508, r: 17, aim: -115, spread: 70, ev: [4.5, 17, 5] },
        ],
        // Destroços flutuantes (sprites do atlas fx/debris-sheet.webp): tuplas
        // [nome, centro x/y na arte (px), largura, altura, origem x/y no atlas].
        debris: {
          wide: [
            ['d1', 553.5, 95.0, 27, 30, 158, 193],
            ['d2', 570.5, 133.0, 85, 32, 343, 149],
            ['d3', 602.5, 229.5, 47, 43, 423, 0],
            ['d4', 474.5, 301.5, 43, 33, 298, 149],
            ['d5', 512.0, 381.0, 36, 30, 120, 193],
            ['d6', 314.0, 390.5, 64, 147, 0, 0],
            ['d7', 269.5, 419.5, 33, 29, 248, 193],
            ['d8', 227.5, 333.5, 31, 29, 283, 193],
            ['d9', 215.0, 584.5, 24, 25, 470, 193],
            ['d10', 457.5, 533.5, 33, 35, 92, 149],
            ['w1', 1516.5, 71.0, 27, 22, 0, 226],
            ['w2', 1611.5, 79.0, 25, 26, 412, 193],
            ['w3', 1649.5, 91.5, 29, 25, 439, 193],
            ['w4', 1585.5, 116.5, 77, 31, 0, 193],
            ['w5', 1569.5, 240.5, 31, 27, 348, 193],
            ['w6', 1815.5, 282.5, 53, 127, 146, 0],
            ['w7', 1583.5, 378.5, 49, 33, 200, 149],
            ['w8', 1590.5, 311.5, 59, 29, 187, 193],
            ['w9', 1552.0, 504.0, 30, 28, 316, 193],
            ['w10', 1539.0, 623.5, 78, 133, 66, 0],
            ['w11', 1754.0, 532.0, 60, 124, 201, 0],
            ['w12', 1815.5, 617.0, 29, 26, 381, 193],
          ],
          portrait: [
            ['p1', 242.5, 339.5, 57, 51, 263, 0],
            ['p2', 317.5, 315.0, 75, 32, 430, 149],
            ['p3', 718.5, 228.5, 39, 31, 79, 193],
            ['p4', 774.5, 305.0, 71, 34, 127, 149],
            ['p5', 837.5, 326.0, 47, 44, 374, 0],
            ['p6', 48.0, 516.0, 50, 50, 322, 0],
            ['p7', 1039.5, 562.0, 47, 42, 0, 149],
            ['p8', 38.5, 1265.0, 41, 36, 49, 149],
            ['p9', 1046.5, 1308.5, 45, 33, 251, 149],
          ],
        },
        // Sprites de FX (relativos à pasta do mapa; docs/mapas/animacoes-e-fx.md).
        sprites: {
          gemIdle: 'fx/gem-idle-sheet.webp',
          gemCharge: 'fx/gem-charge-sheet.webp',
          gemDischarge: 'fx/gem-discharge-sheet.webp',
          debris: 'fx/debris-sheet.webp',
          boltArrive: 'fx/bolt-arrive-sheet.webp',
          boltBurst: 'fx/bolt-burst-sheet.webp',
          boltBurstSingle: 'fx/bolt-burst-single-sheet.webp',
          boltMark: 'fx/bolt-mark-sheet.webp',
        },
      },
    },
    'campos-gramados': {
      id: 'campos-gramados',
      name: 'Campos Gramados',
      tagline: 'Onde a brisa sopra entre flores e pedras antigas.',
      description: 'Uma clareira ensolarada entre colinas verdes, com flores, borboletas e uma arena rústica de pedra coberta de musgo e madeira antiga.',
      assets: {
        thumb: 'thumb.jpg',
        lobbyBg: 'lobby-bg.jpg',
        matchUltrawide: 'match-ultrawide.jpg',
        matchPortrait: 'match-portrait.jpg',
      },
      arena: MEADOW_ARENA,
      lobby: MEADOW_LOBBY,
      match: MEADOW_MATCH,
      event: null,
      fx: {
        ambient: 'meadow',
        sprites: {
          butterfly: 'fx/butterfly-sheet.webp',
          pollen: 'fx/pollen-sprite.webp',
          windmillRotor: 'fx/windmill-rotor.webp',
        },
        // Moinho animado na partida: as velas saíram da arte de partida
        // (match-ultrawide/match-portrait) e giram no #mapFx. Ancoras em
        // fração da arte (arte 16:9 na largura, 9:16 no retrato): cx = centro
        // horizontal, baseY/h = base e altura do moinho; hub = altura do eixo
        // acima da base (em h); rotor = lado do sprite (em h); speed em rad/s.
        windmill: {
          spriteKey: 'windmillRotor',
          hub: 0.855,
          rotor: 1.30,
          speed: 0.8,
          phase0: 0.34,
          wide: { cx: 0.882, baseY: 0.398, h: 0.228 },
          portrait: { cx: 0.775, baseY: 0.2435, h: 0.116 },
        },
      },
    },
  };
  const DEFAULT_MAP_ID = 'arena-voltaica';
  const MAP_ASSET_BASE = '/assets/maps/';

  function cleanMapId(v) {
    const id = typeof v === 'string' ? v.trim() : '';
    return Object.prototype.hasOwnProperty.call(MAPS, id) ? id : DEFAULT_MAP_ID;
  }
  function isMapId(v) {
    return typeof v === 'string' && Object.prototype.hasOwnProperty.call(MAPS, v);
  }
  function getMap(id) {
    return MAPS[cleanMapId(id)];
  }
  function listMaps() {
    return Object.keys(MAPS).map((id) => MAPS[id]);
  }
  /** Evento especial normalizado de um mapa (id ou objeto); null quando o mapa não tem evento. */
  function eventFor(map) {
    const m = typeof map === 'string' ? (isMapId(map) ? MAPS[map] : null) : (map && typeof map === 'object' ? map : null);
    return normalizeEvent(m && m.event);
  }
  /** URL pública de um asset do mapa (relativa à raiz do site). */
  function assetUrl(map, key) {
    const m = typeof map === 'string' ? getMap(map) : (map || getMap(DEFAULT_MAP_ID));
    const rel = m.assets && m.assets[key];
    return rel ? MAP_ASSET_BASE + m.id + '/' + rel : '';
  }
  /** URL pública de um sprite de FX (caminho relativo à pasta do mapa). */
  function fxAssetUrl(map, rel) {
    const m = typeof map === 'string' ? getMap(map) : (map || getMap(DEFAULT_MAP_ID));
    return typeof rel === 'string' && rel ? MAP_ASSET_BASE + m.id + '/' + rel : '';
  }
  function mergeTheme(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
      arena: {
        ...DEFAULT_ARENA, ...(r.arena || {}),
        wall: { ...DEFAULT_ARENA.wall, ...((r.arena && r.arena.wall) || {}) },
        brick: { ...DEFAULT_ARENA.brick, ...((r.arena && r.arena.brick) || {}) },
      },
      lobby: { ...DEFAULT_LOBBY, ...(r.lobby || {}) },
      match: { ...DEFAULT_MATCH, ...(r.match || {}) },
      event: normalizeEvent(r.event),
      fx: r.fx && typeof r.fx === 'object' ? r.fx : { ambient: 'none' },
    };
  }

  return {
    MAPS, DEFAULT_MAP_ID, MAP_ASSET_BASE,
    EVENT_KINDS, normalizeEvent,
    cleanMapId, isMapId, getMap, listMaps, eventFor, assetUrl, fxAssetUrl, mergeTheme,
  };
});
