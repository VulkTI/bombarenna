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
