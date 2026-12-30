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

