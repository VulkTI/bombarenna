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

