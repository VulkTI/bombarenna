/*
 * BOMBARENA — registro de mapas (fonte única para servidor e cliente).
 *
 * Cada mapa é um TEMA VISUAL: o tabuleiro 15×13 e as regras de colisão não
 * mudam. Um mapa só é aceito no registro se cumprir o CONTRATO DE MAPA
 * (validado por validateMap/validateMaps e, em disco, por
 * src/server/map-contract.js + scripts/check-maps.js):
 *  - Mapa: id (minúsculas/hífen, igual à chave), name, tagline e description;
 *  - Tema: paletas completas arena (com wall e brick), lobby e match, e o
 *    espelho public/assets/maps/<id>/theme.json com os mesmos dados;
 *  - Thumb/arte: assets thumb, lobbyBg, matchUltrawide e matchPortrait em
 *    public/assets/maps/<id>/ (o thumb é obrigatório e aparece no seletor);
 *  - Evento(s) únicos: `events` com pelo menos um evento de EVENT_KINDS, sem
 *    repetição no mapa nem em outro mapa (`event` repete o primeiro/primário);
 *  - Trilha sonora: `music: { key, file }` com arquivo OGG em public/ e a
 *    chave correspondente em SOUND_FILES/SOUND_GAIN do cliente.
 * Mapas fora do contrato ficam de fora de MAPS e seus erros aparecem em
 * MAP_ERRORS; novos mapas entram em RAW_MAPS + em public/assets/maps/<id>/.
 *
 * Cada evento tem `kind` (contrato consumido por src/server/arena-events.js).
 * Um mapa pode declarar mais de um evento e todos rodam juntos na mesma
 * partida, de forma independente:
 *  - 'voltaic-gem' → Raio da Arena Voltaica (Arena Voltaica);
 *  - 'meadow-gust' → Rajada de Vento (Campos Gramados, primário/legado);
 *  - 'borboleta-ladra' → Borboleta Ladra de Bombas (Campos Gramados),
 *    evento próprio que coexiste com a Rajada de Vento.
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

  // Paleta de Laboratório Abandonado: laboratório futurista dentro de uma
  // geleira — piso de aço gélido, paredes de aço escuro com ciano e âmbar,
  // tijolos de gelo fosco.
  const LAB_ARENA = {
    floor: '#0d2233', floorAlt: '#12324a', floorShine: '#7fe6ff', floorShade: '#06131f',
    grid: 'rgba(140, 230, 255, 0.10)', border: '#4b6b82', borderBright: '#bfe6ff',
    borderGlow: 'rgba(100, 210, 255, 0.38)', shadow: 'rgba(2, 8, 14, 0.62)',
    wall: { top: '#3d556b', mid: '#263a4e', bottom: '#122030', outline: '#050b12', highlight: '#a8d8ee', detail: '#ffb23e', stud: '#d7e8f5' },
    brick: { top: '#a9def2', topAlt: '#7ec8e4', bottom: '#3a7fa3', mortar: '#1a4a66', highlight: '#e6fbff', shade: '#245c7c', outline: '#0a2233' },
  };
  const LAB_LOBBY = {
    bg: '#050d16', bg2: '#0c2233', surface: 'rgba(10, 26, 40, 0.84)', surfaceStrong: '#0b1c2c', surface2: '#122c40',
    border: 'rgba(170, 226, 250, 0.16)', borderStrong: 'rgba(120, 224, 255, 0.48)', text: '#f1f8fc', textMuted: '#9fb9c9',
    accent: '#6fe0ff', accentStrong: '#37c4f0', accentText: '#04202c', accentSoft: 'rgba(111, 224, 255, 0.16)',
    secondary: '#ffb23e', secondarySoft: 'rgba(255, 178, 62, 0.20)', success: '#5fe3a6', danger: '#ff6f7d', info: '#7fd8ff',
    glowA: 'rgba(64, 190, 230, 0.36)', glowB: 'rgba(255, 170, 70, 0.26)', scrim: 'rgba(3, 10, 18, 0.78)',
  };
  const LAB_MATCH = {
    hudSurface: 'rgba(6, 16, 26, 0.82)', hudBorder: 'rgba(170, 226, 250, 0.22)',
    accent: '#6fe0ff', accentText: '#04202c', text: '#f2f8fc', muted: '#a9c1d1',
  };

  // -------------------------------------------------------------------------
  // Evento especial: contrato de dados (o comportamento fica no servidor)
  // -------------------------------------------------------------------------
  const EVENT_KINDS = Object.freeze(['voltaic-gem', 'meadow-gust', 'borboleta-ladra', 'lab-blizzard']);
  const EVENT_DEFAULT_NAMES = Object.freeze({
    'voltaic-gem': 'Raio da Arena Voltaica',
    'meadow-gust': 'Rajada de Vento',
    'borboleta-ladra': 'Borboleta Ladra',
    'lab-blizzard': 'Nevasca no Laboratório',
  });
  const EVENT_TEXT_FIELDS = ['name'];

  /** Normaliza o evento especial; devolve null quando o mapa não tem evento. */
  function normalizeEvent(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    if (!EVENT_KINDS.includes(r.kind)) return null;
    const base = { kind: r.kind, name: EVENT_DEFAULT_NAMES[r.kind] || r.kind };
    for (const f of EVENT_TEXT_FIELDS) if (typeof r[f] === 'string' && r[f].trim()) base[f] = r[f];
    return base;
  }

  /**
   * Normaliza uma lista de eventos especiais (aceita também um evento solto
   * ou nada), preservando a ordem e descartando kinds inválidos/repetidos.
   * @returns {Array<{kind:string, name:string}>}
   */
  function normalizeEvents(raw) {
    const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
    const out = [];
    const seen = new Set();
    for (const item of list) {
      const ev = normalizeEvent(item);
      if (!ev || seen.has(ev.kind)) continue;
      seen.add(ev.kind);
      out.push(ev);
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Contrato de mapa: pacote obrigatório para um mapa ser aceito como válido
  // -------------------------------------------------------------------------
  const MAP_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const MUSIC_FILE_RE = /^assets\/audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.ogg$/;
  const REQUIRED_ASSETS = Object.freeze(['thumb', 'lobbyBg', 'matchUltrawide', 'matchPortrait']);
  const MAP_CONTRACT = Object.freeze({
    assets: REQUIRED_ASSETS,
    musicFile: MUSIC_FILE_RE,
    theme: Object.freeze({
      arena: Object.freeze({
        keys: Object.freeze(Object.keys(DEFAULT_ARENA).filter((k) => k !== 'wall' && k !== 'brick')),
        wall: Object.freeze(Object.keys(DEFAULT_ARENA.wall)),
        brick: Object.freeze(Object.keys(DEFAULT_ARENA.brick)),
      }),
      lobby: Object.freeze(Object.keys(DEFAULT_LOBBY)),
      match: Object.freeze(Object.keys(DEFAULT_MATCH)),
    }),
  });

  function isFilledText(v) {
    return typeof v === 'string' && v.trim().length > 0;
  }

  /**
   * Valida um mapa contra o contrato (Mapa, Tema, Thumb/arte, Evento(s)
   * únicos e Trilha sonora). Não checa arquivos em disco — isso fica para
   * src/server/map-contract.js / scripts/check-maps.js.
   * @returns {{ok:boolean, errors:string[]}}
   */
  function validateMap(def, expectedId) {
    const errors = [];
    if (!def || typeof def !== 'object' || Array.isArray(def)) return { ok: false, errors: ['mapa deve ser um objeto'] };
    if (!isFilledText(def.id)) errors.push('id obrigatório ausente');
    else {
      if (!MAP_ID_RE.test(def.id)) errors.push(`id inválido "${def.id}" (use minúsculas, números e hífen)`);
      if (expectedId !== undefined && def.id !== expectedId) errors.push(`id "${def.id}" difere da chave "${expectedId}"`);
    }
    for (const field of ['name', 'tagline', 'description']) {
      if (!isFilledText(def[field])) errors.push(`${field} obrigatório ausente`);
    }
    const assets = def.assets;
    if (!assets || typeof assets !== 'object' || Array.isArray(assets)) errors.push('tema/arte: assets obrigatório ausente');
    else {
      for (const key of REQUIRED_ASSETS) {
        const rel = assets[key];
        if (!isFilledText(rel)) errors.push(`thumb/arte obrigatória ausente: assets.${key}`);
        else if (rel.startsWith('/') || rel.startsWith('\\') || rel.includes('..') || rel.includes('\\')) errors.push(`assets.${key} com caminho inválido`);
      }
    }
    if (!def.arena || typeof def.arena !== 'object' || Array.isArray(def.arena)) errors.push('tema obrigatório ausente: arena');
    else {
      for (const key of MAP_CONTRACT.theme.arena.keys) {
        if (!isFilledText(def.arena[key])) errors.push(`tema da arena incompleto: arena.${key}`);
      }
      for (const group of ['wall', 'brick']) {
        const sub = def.arena[group];
        if (!sub || typeof sub !== 'object' || Array.isArray(sub)) { errors.push(`tema da arena incompleto: arena.${group}`); continue; }
        for (const key of MAP_CONTRACT.theme.arena[group]) {
          if (!isFilledText(sub[key])) errors.push(`tema da arena incompleto: arena.${group}.${key}`);
        }
      }
    }
    if (!def.lobby || typeof def.lobby !== 'object' || Array.isArray(def.lobby)) errors.push('tema obrigatório ausente: lobby');
    else {
      for (const key of MAP_CONTRACT.theme.lobby) if (!isFilledText(def.lobby[key])) errors.push(`tema do lobby incompleto: lobby.${key}`);
    }
    if (!def.match || typeof def.match !== 'object' || Array.isArray(def.match)) errors.push('tema obrigatório ausente: match');
    else {
      for (const key of MAP_CONTRACT.theme.match) if (!isFilledText(def.match[key])) errors.push(`tema da partida incompleto: match.${key}`);
    }
    if (!Array.isArray(def.events) || def.events.length === 0) {
      errors.push('evento obrigatório: events deve declarar ao menos um evento');
    } else {
      const seen = new Set();
      for (const ev of def.events) {
        if (!ev || typeof ev !== 'object' || Array.isArray(ev)) { errors.push('evento inválido em events'); continue; }
        if (!EVENT_KINDS.includes(ev.kind)) { errors.push(`evento desconhecido: ${String(ev.kind)}`); continue; }
        if (seen.has(ev.kind)) { errors.push(`evento repetido no mapa: ${ev.kind}`); continue; }
        seen.add(ev.kind);
        if (!isFilledText(ev.name)) errors.push(`evento ${ev.kind} sem name`);
      }
      const first = normalizeEvent(def.events[0]);
      if (!def.event || typeof def.event !== 'object' || Array.isArray(def.event)) {
        errors.push('evento primário ausente: event deve repetir events[0]');
      } else {
        const primary = normalizeEvent(def.event);
        if (!primary) errors.push(`evento primário inválido: ${String(def.event.kind)}`);
        else if (first && (primary.kind !== first.kind || primary.name !== first.name)) errors.push('event deve ser igual a events[0]');
      }
    }
    if (!def.music || typeof def.music !== 'object' || Array.isArray(def.music)) {
      errors.push('trilha sonora obrigatória: music ausente');
    } else {
      if (!isFilledText(def.music.key)) errors.push('trilha sonora sem music.key');
      if (!isFilledText(def.music.file)) errors.push('trilha sonora sem music.file');
      else if (!MUSIC_FILE_RE.test(def.music.file)) errors.push('trilha sonora: music.file deve ser assets/audio/<nome>.ogg');
    }
    return { ok: errors.length === 0, errors };
  }

  /**
   * Valida o registro inteiro: cada mapa contra validateMap e os eventos como
   * únicos entre mapas (um kind pertence a um só mapa).
   * @returns {{ok:boolean, errors:string[], maps:Object<string,{ok:boolean, errors:string[]}>}}
   */
  function validateMaps(rawMaps) {
    if (!rawMaps || typeof rawMaps !== 'object' || Array.isArray(rawMaps)) return { ok: false, errors: ['registro de mapas inválido'], maps: {} };
    const ids = Object.keys(rawMaps);
    if (!ids.length) return { ok: false, errors: ['nenhum mapa registrado'], maps: {} };
    const errors = [];
    const maps = {};
    const owners = {};
    for (const id of ids) {
      const def = rawMaps[id];
      const mapErrors = validateMap(def, id).errors.slice();
      if (def && Array.isArray(def.events)) {
        for (const ev of def.events) {
          if (!ev || typeof ev !== 'object' || !EVENT_KINDS.includes(ev.kind)) continue;
          if (owners[ev.kind] && owners[ev.kind] !== id) {
            mapErrors.push(`evento ${ev.kind} repetido: já pertence ao mapa ${owners[ev.kind]} (cada evento é único de um mapa)`);
          } else if (!owners[ev.kind]) {
            owners[ev.kind] = id;
          }
        }
      }
      maps[id] = { ok: mapErrors.length === 0, errors: mapErrors };
      for (const e of mapErrors) errors.push(`${id}: ${e}`);
    }
    return { ok: errors.length === 0, errors, maps };
  }

  // Eventos especiais por mapa (lista ordenada; o 1º também fica em `event` /
  // `eventFor` por compatibilidade). Campos Gramados declara os DOIS eventos:
  // Rajada de Vento (`meadow-gust`) e Borboleta Ladra (`borboleta-ladra`),
  // que rodam juntos e de forma independente na mesma partida.
  const VOLTAIC_EVENTS = normalizeEvents([{ kind: 'voltaic-gem', name: 'Raio da Arena Voltaica' }]);
  const MEADOW_EVENTS = normalizeEvents([
    { kind: 'meadow-gust', name: 'Rajada de Vento' },
    { kind: 'borboleta-ladra', name: 'Borboleta Ladra' },
  ]);
  const LAB_EVENTS = normalizeEvents([
    { kind: 'lab-blizzard', name: 'Nevasca no Laboratório' },
  ]);

  const RAW_MAPS = {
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
      // Trilha própria da Arena Voltaica ("Tempestade Âmbar"); a chave
      // corresponde a SOUND_FILES/SOUND_GAIN em src/client/06a-som-config.js.
      music: { key: 'musicVoltaic', file: 'assets/audio/bombarena_arena_voltaica.ogg' },
      arena: DEFAULT_ARENA,
      lobby: DEFAULT_LOBBY,
      match: DEFAULT_MATCH,
      event: VOLTAIC_EVENTS[0],
      events: VOLTAIC_EVENTS,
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
            ['d6', 420.0, 166.0, 75, 136, 1, 1],
            ['d2', 288.0, 104.0, 53, 67, 115, 139],
            ['d1', 336.0, 62.0, 46, 41, 170, 201],
            ['d4', 244.0, 214.0, 28, 31, 388, 40],
            ['d3', 520.0, 100.0, 40, 53, 302, 1],
            ['d5', 524.0, 238.0, 41, 37, 357, 149],
            ['d7', 258.0, 566.0, 44, 37, 386, 1],
            ['d8', 258.0, 446.0, 26, 28, 386, 188],
            ['d9', 406.0, 594.0, 36, 38, 350, 54],
            ['d10', 510.0, 328.0, 32, 28, 418, 40],
            ['w11', 1548.0, 142.0, 79, 119, 221, 1],
            ['w6', 1640.0, 104.0, 72, 136, 78, 1],
            ['w10', 1742.0, 128.0, 67, 133, 152, 1],
            ['w2', 1858.0, 96.0, 42, 55, 269, 183],
            ['w1', 1906.0, 186.0, 46, 39, 115, 208],
            ['w4', 1576.0, 306.0, 47, 61, 220, 136],
            ['w7', 1580.0, 428.0, 42, 55, 313, 183],
            ['w8', 1582.0, 548.0, 46, 51, 302, 56],
            ['w9', 1568.0, 636.0, 34, 32, 318, 149],
            ['w5', 1768.0, 306.0, 43, 38, 318, 109],
            ['w12', 1808.0, 92.0, 26, 35, 478, 1],
            ['w3', 1832.0, 164.0, 27, 30, 357, 188],
          ],
          portrait: [
            ['p4', 196.0, 112.0, 56, 101, 1, 139],
            ['p1', 332.0, 208.0, 47, 59, 269, 122],
            ['p2', 128.0, 176.0, 40, 51, 344, 1],
            ['p6', 724.0, 148.0, 42, 48, 220, 199],
            ['p3', 896.0, 206.0, 44, 37, 432, 1],
            ['p5', 850.0, 292.0, 30, 32, 478, 38],
            ['p7', 250.0, 372.0, 40, 35, 363, 94],
            ['p8', 128.0, 1345.0, 54, 95, 59, 139],
            ['p9', 946.0, 1330.0, 48, 63, 170, 136],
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
      // Trilha própria de Campos Gramados ("Brisa entre Flores"); a chave
      // corresponde a SOUND_FILES/SOUND_GAIN em src/client/06a-som-config.js.
      music: { key: 'musicMeadow', file: 'assets/audio/bombarena_campos_gramados.ogg' },
      arena: MEADOW_ARENA,
      lobby: MEADOW_LOBBY,
      match: MEADOW_MATCH,
      // Eventos especiais de Campos Gramados (os dois rodam juntos na mesma
      // partida, de forma independente; comportamento no servidor,
      // src/server/arena-events.js):
      //  - Rajada de Vento (`meadow-gust`, primário/legado): rajadas
      //    aleatórias de vento oeste (direção -1) que empurram os jogadores
      //    para a esquerda e agitam o moinho, as plantas e o cenário;
      //  - Borboleta Ladra de Bombas (`borboleta-ladra`): persegue um alvo
      //    sorteado, rouba uma bomba dele e a larga em outra casa.
      event: MEADOW_EVENTS[0],
      events: MEADOW_EVENTS,
      fx: {
        ambient: 'meadow',
        sprites: {
          butterfly: 'fx/butterfly-sheet.webp',
          pollen: 'fx/pollen-sprite.webp',
          windmillRotor: 'fx/windmill-rotor.webp',
          windmillFlag: 'fx/windmill-flag-sheet.webp',
          swayWideL: 'fx/meadow-sway-wide-l.webp',
          swayWideR: 'fx/meadow-sway-wide-r.webp',
          swayPortrait: 'fx/meadow-sway-portrait.webp',
        },
        // Moinho animado na partida: as velas saíram da arte de partida
        // (match-ultrawide 2048×864 = 21:9 na largura, match-portrait 1080×1920
        // = 9:16 no retrato) e giram no #mapFx. Ancoras em fração da arte:
        // cx = centro horizontal, baseY/h = base e altura do moinho; hub =
        // altura do eixo acima da base (em h); rotor = lado do sprite (em h);
        // speed em rad/s.
        windmill: {
          spriteKey: 'windmillRotor',
          hub: 0.855,
          rotor: 1.30,
          speed: 0.8,
          phase0: 0.34,
          wide: { cx: 0.805, baseY: 0.430, h: 0.245 },
          portrait: { cx: 0.775, baseY: 0.2435, h: 0.116 },
          // Bandeirola do moinho (saiu do JPG): sprite sheet de 12 quadros em
          // âmbar apontando para a esquerda (vento oeste). attachX/Y = amarra
          // no mastro em fração do quadro; top = altura da amarra acima da
          // base do moinho (em h); w/h = quadro em múltiplos de h; fps = loop.
          flag: {
            spriteKey: 'windmillFlag',
            frames: 12,
            fps: 13,
            attachX: 0.90,
            attachY: 0.50,
            top: 1.344,
            w: 0.18,
            h: 0.09,
          },
        },
        // Raios de sol animados no #mapFx (o JPG guarda só o disco/halo do
        // sol): leque aditivo ancorado no sol em fração da arte (x/y; r = raio
        // do sol como em paint_sky, em altura da arte; len = comprimento dos
        // feixes em altura da arte; fade = [v0, v1] onde o alfa do leque
        // desvanece antes das colinas). rays = [ângulo(rad), sigma(rad),
        // amplitude] por feixe — mesmo sorteio (seed 21) do antigo god_rays
        // de scripts/gen-campos-art.py; strength = ganho aditivo do leque;
        // glow = alfa do halo pulsante do sol.
        sun: {
          color: [255, 208, 138],
          strength: 0.25,
          glow: 0.11,
          wide: {
            x: 0.848, y: 0.070, r: 0.68, len: 0.62, fade: [0.25, 0.35],
            rays: [
              [2.5451, 0.0399, 0.811], [1.2648, 0.041, 0.988], [1.8833, 0.0177, 0.973],
              [2.3506, 0.0215, 0.787], [2.9366, 0.022, 0.905], [2.393, 0.0226, 0.47],
              [2.8652, 0.0279, 0.637], [2.3138, 0.0324, 0.35], [1.5815, 0.0339, 0.845],
              [2.2218, 0.032, 0.474], [2.5516, 0.021, 0.82], [2.0202, 0.0374, 0.6],
              [1.4755, 0.0202, 0.767],
            ],
          },
          portrait: {
            x: 0.255, y: 0.078, r: 0.36, len: 0.26, fade: [0.145, 0.225],
            rays: [
              [2.3371, 0.0443, 0.811], [0.3995, 0.0455, 0.988], [1.3355, 0.0196, 0.973],
              [2.0428, 0.0239, 0.787], [2.9297, 0.0245, 0.905], [2.107, 0.0251, 0.47],
              [2.8216, 0.031, 0.637], [1.987, 0.036, 0.35], [0.8787, 0.0376, 0.845],
              [1.8479, 0.0355, 0.474], [2.347, 0.0234, 0.82],
            ],
          },
        },
        // Cenário de Campos Gramados (100% no #mapFx, atrás do tabuleiro):
        // nada de ambiente dentro do canvas da arena. windDir = -1 é vento
        // oeste (tela: direita → esquerda): riscos de vento, pétalas, pólen e
        // borboletas viajam para a esquerda e as flores inclinam para a esquerda.
        // sway = camadas RGBA recortadas da arte (rect [x,y,w,h] em px da arte;
        // o JPG já recebeu o mesmo grade + véu do CSS) que balançam no MapFx.
        // butterflies = borboletas voando (x/y/raio/drift em fração da arte;
        // size em fração da altura da arte; filter = matiz CSS opcional).
        meadow: {
          windDir: -1,
          sway: {
            wide: [
              { key: 'swayWideL', rect: [0, 465, 680, 399], phase: 0.0 },
              { key: 'swayWideR', rect: [1357, 430, 691, 434], phase: 1.37 },
            ],
            portrait: [
              { key: 'swayPortrait', rect: [0, 1161, 1080, 759], phase: 0.0 },
            ],
          },
          butterflies: [
            { x: 0.175, y: 0.60, rx: 0.030, ry: 0.045, drift: 0.070, size: 0.056, period: 19, phase: 0.00, filter: '' },
            { x: 0.265, y: 0.76, rx: 0.026, ry: 0.035, drift: 0.060, size: 0.048, period: 23, phase: 0.41, filter: 'hue-rotate(168deg) saturate(1.3) brightness(1.04)' },
            { x: 0.745, y: 0.74, rx: 0.028, ry: 0.040, drift: 0.065, size: 0.050, period: 21, phase: 0.17, filter: 'hue-rotate(262deg) saturate(1.15) brightness(1.05)' },
            { x: 0.825, y: 0.58, rx: 0.026, ry: 0.045, drift: 0.060, size: 0.054, period: 25, phase: 0.63, filter: '' },
            { x: 0.800, y: 0.82, rx: 0.022, ry: 0.030, drift: 0.050, size: 0.042, period: 27, phase: 0.85, filter: 'hue-rotate(320deg) saturate(1.1) brightness(1.06)' },
          ],
          butterfliesPortrait: [
            { x: 0.160, y: 0.640, rx: 0.060, ry: 0.050, drift: 0.100, size: 0.034, period: 19, phase: 0.00, filter: '' },
            { x: 0.840, y: 0.600, rx: 0.060, ry: 0.050, drift: 0.095, size: 0.033, period: 23, phase: 0.37, filter: 'hue-rotate(168deg) saturate(1.3) brightness(1.04)' },
            { x: 0.300, y: 0.760, rx: 0.055, ry: 0.045, drift: 0.090, size: 0.030, period: 21, phase: 0.61, filter: 'hue-rotate(262deg) saturate(1.15) brightness(1.05)' },
            { x: 0.700, y: 0.720, rx: 0.055, ry: 0.045, drift: 0.090, size: 0.032, period: 25, phase: 0.14, filter: '' },
            { x: 0.500, y: 0.560, rx: 0.080, ry: 0.040, drift: 0.080, size: 0.029, period: 27, phase: 0.83, filter: 'hue-rotate(320deg) saturate(1.1) brightness(1.06)' },
          ],
        },
      },
    },
    'laboratorio-abandonado': {
      id: 'laboratorio-abandonado',
      name: 'Laboratório Abandonado',
      tagline: 'Onde o frio guarda segredos que a luz não alcança.',
      description: 'Um laboratório abandonado em um vale congelado sob forte nevasca. A luz vermelha da antena e o brilho que escapa da entrada indicam que nem tudo foi desligado.',
      assets: {
        thumb: 'thumb.jpg',
        lobbyBg: 'lobby-bg.jpg',
        matchUltrawide: 'match-ultrawide.jpg',
        matchPortrait: 'match-portrait.jpg',
      },
      // Trilha própria ("Ecos da Geleira"); a chave corresponde a
      // SOUND_FILES/SOUND_GAIN em src/client/06a-som-config.js.
      music: { key: 'musicLab', file: 'assets/audio/bombarena_laboratorio_abandonado.ogg' },
      arena: LAB_ARENA,
      lobby: LAB_LOBBY,
      match: LAB_MATCH,
      // Evento único: Nevasca no Laboratório (`lab-blizzard`) — a porta leste
      // fecha, a energia cai e a visibilidade de cada jogador cai para 2 casas
      // ao redor de si; depois a luz e a porta voltam. Comportamento no
      // servidor (src/server/arena-events.js) e no cliente (MapFx + overlay).
      event: LAB_EVENTS[0],
      events: LAB_EVENTS,
      fx: {
        ambient: 'lab',
        // Geometria do laboratório desenhado pelo MapFx (canvas #mapFx,
        // ancorado no retângulo REAL de #arena — o salão tem exatamente o
        // tamanho do tabuleiro 15×13, sem sobra). Unidades = px lógicos do
        // tabuleiro (720×624; 1 casa = 48). A arte de fundo (match-*.jpg) é
        // só o exterior da geleira ao redor; salas, corredor, porta leste e
        // feixes são vetoriais para acompanhar qualquer viewport.
        //  - wide: ala leste à direita do salão (criogenia em cima, corredor
        //    no meio, robótica embaixo) e porta na parede leste do corredor.
        //  - portrait: criogenia acima do salão, corredor e robótica abaixo;
        //    porta na parede leste do corredor, com poça de luz à direita.
        // `rect` das salas = [x, y, w, h] em unidades relativas ao canto
        // superior esquerdo do tabuleiro; `door.x/y` = centro; `pts` dos
        // feixes e `pool` (centro/raios) nas mesmas unidades.
        lab: {
          board: [720, 624],
          frame: 12,
          wide: {
            art: [2048, 864],
            door: { x: 954, y: 312, w: 12, h: 84 },
            shafts: [
              { pts: [[950, 270], [950, 354], [742, 380], [742, 244]], alpha: 0.50 },
              { pts: [[716, 262], [716, 362], [110, 520], [110, 104]], alpha: 0.34 },
              { pts: [[716, 284], [716, 340], [330, 436], [330, 188]], alpha: 0.22 },
            ],
            rooms: [
              { id: 'cryo', rect: [740, 0, 214, 228], color: [100, 228, 255], alpha: 0.20, flicker: 0.05 },
              { id: 'corridor', rect: [740, 236, 214, 152], color: [255, 214, 150], alpha: 0.16, flicker: 0.04 },
              { id: 'robot', rect: [740, 396, 214, 228], color: [255, 176, 72], alpha: 0.18, flicker: 0.08 },
            ],
            pool: { x: 1048, y: 312, rx: 96, ry: 82 },
          },
          portrait: {
            art: [1080, 1920],
            door: { x: 600, y: 688, w: 11, h: 68 },
            shafts: [
              { pts: [[596, 660], [596, 716], [20, 724], [20, 652]], alpha: 0.46 },
              { pts: [[340, 632], [250, 632], [48, 300], [390, 96]], alpha: 0.30 },
            ],
            rooms: [
              { id: 'cryo', rect: [0, -188, 720, 168], color: [100, 228, 255], alpha: 0.20, flicker: 0.05 },
              { id: 'corridor', rect: [0, 644, 600, 88], color: [255, 214, 150], alpha: 0.16, flicker: 0.04 },
              { id: 'robot', rect: [0, 740, 300, 220], color: [255, 176, 72], alpha: 0.18, flicker: 0.08 },
            ],
            pool: { x: 684, y: 688, rx: 92, ry: 72 },
          },
        },
      },
    },
  };
  // Registro efetivo: só mapas que cumprem o contrato entram em MAPS; os
  // rejeitados ficam listados em MAP_ERRORS (o servidor não sobe com erros).
  const REGISTRY_CONTRACT = validateMaps(RAW_MAPS);
  const MAPS = {};
  const MAP_ERRORS = {};
  for (const id of Object.keys(RAW_MAPS)) {
    const res = REGISTRY_CONTRACT.maps[id];
    if (res && res.ok) MAPS[id] = RAW_MAPS[id];
    else MAP_ERRORS[id] = (res && res.errors) || ['mapa inválido'];
  }
  const DEFAULT_MAP_ID = Object.prototype.hasOwnProperty.call(MAPS, 'arena-voltaica')
    ? 'arena-voltaica'
    : (Object.keys(MAPS)[0] || 'arena-voltaica');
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
  /**
   * Lista normalizada de eventos especiais de um mapa (id ou objeto); vazia
   * quando o mapa não tem evento. Aceita objetos só com `event` (legado).
   */
  function eventsFor(map) {
    const m = typeof map === 'string' ? (isMapId(map) ? MAPS[map] : null) : (map && typeof map === 'object' ? map : null);
    if (!m) return [];
    return normalizeEvents(m.events !== undefined ? m.events : m.event);
  }
  /**
   * Evento especial primário de um mapa (id ou objeto): o 1º de `eventsFor`
   * (compatibilidade com o contrato de evento único); null quando não tem.
   */
  function eventFor(map) {
    const list = eventsFor(map);
    return list.length ? list[0] : null;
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
    const events = normalizeEvents(r.events !== undefined ? r.events : r.event);
    return {
      arena: {
        ...DEFAULT_ARENA, ...(r.arena || {}),
        wall: { ...DEFAULT_ARENA.wall, ...((r.arena && r.arena.wall) || {}) },
        brick: { ...DEFAULT_ARENA.brick, ...((r.arena && r.arena.brick) || {}) },
      },
      lobby: { ...DEFAULT_LOBBY, ...(r.lobby || {}) },
      match: { ...DEFAULT_MATCH, ...(r.match || {}) },
      event: events.length ? events[0] : null,
      events,
      fx: r.fx && typeof r.fx === 'object' ? r.fx : { ambient: 'none' },
    };
  }

  return {
    MAPS, DEFAULT_MAP_ID, MAP_ASSET_BASE, MAP_ERRORS, MAP_CONTRACT,
    EVENT_KINDS, normalizeEvent, normalizeEvents,
    validateMap, validateMaps,
    cleanMapId, isMapId, getMap, listMaps, eventFor, eventsFor, assetUrl, fxAssetUrl, mergeTheme,
  };
});
