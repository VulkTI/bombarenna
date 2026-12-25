/*
 * BOMBARENA — registro de mapas (fonte única para servidor e cliente).
 *
 * Cada mapa é um TEMA VISUAL: o tabuleiro 15×13 e as regras de colisão não
 * mudam. O registro guarda id, textos, assets e as paletas de arena, lobby e
 * HUD da partida. Novos mapas entram aqui + em public/assets/maps/<id>/.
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
  /** URL pública de um asset do mapa (relativa à raiz do site). */
  function assetUrl(map, key) {
    const m = typeof map === 'string' ? getMap(map) : (map || getMap(DEFAULT_MAP_ID));
    const rel = m.assets && m.assets[key];
    return rel ? MAP_ASSET_BASE + m.id + '/' + rel : '';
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
    };
  }

  return {
    MAPS, DEFAULT_MAP_ID, MAP_ASSET_BASE,
    cleanMapId, isMapId, getMap, listMaps, assetUrl, mergeTheme,
  };
});
