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
  const MapFx = (() => {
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
      gustK = 0;
      gustFoot = null;
      gustFootRound = '';
      gustSceneBoost = 0;
      sceneRate = 1;
      gustRotorRate = 1;
      sunKey = '';
      sunDrawnNo = -1;
      cleared = false;
      // O tier leve só zera quando o tipo de cenário muda (prado ↔ gema):
      // handleRoom() reaplica o tema a cada início/fim de rodada, e reiniciar
      // a medição ali impediria o tier de se firmar em aparelho lento.
      const perfKey = (fx && fx.meadow ? 1 : 0) + '|' + (fx && fx.gem ? 1 : 0) + '|' + (fx && fx.windmill ? 1 : 0);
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
      // v1.11: o #arenaFront (camada aérea) só é usado pelo cenário de Campos
      // Gramados; nas outras arenas fica oculto (sem textura composta por cima
      // do tabuleiro). Ao voltar ao prado, show + layoutDirty remede e
      // redimensiona o canvas de novo.
      const frontEl = typeof document !== 'undefined' ? $('arenaFront') : null;
      if (frontEl) {
        const wantFront = !!(fx && fx.meadow);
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
    function frame(now) {
      const hasGem = !!(fx && fx.gem);
      const hasWindmill = !!(fx && fx.windmill);
      const hasMeadow = !!(fx && fx.meadow);
      if (!hasGem && !hasWindmill && !hasMeadow) return clear();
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
          return clear();
        }
        if (!uiCover.overlayHidden) { lastNow = 0; return; }
      }
      if (reduceMotion) {
        // Movimento reduzido: sem giro e sem partículas; o rotor e as flores
        // ficam parados na pose neutra da arte (a rajada não anima nada).
        if (hasGem || (!hasWindmill && !hasMeadow)) return clear();
        if (!ensure()) return;
        cleared = false;
        gustK = 0;
        gustFoot = null;
        gustFootRound = '';
        gustSceneBoost = 0;
        sceneRate = 1;
        gustRotorRate = 1;
        c.clearRect(0, 0, vw, vh);
        if (hasWindmill) drawWindmill(0, true);
        if (hasMeadow) drawMeadow(0, true);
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
      if (hasMeadow || hasGem) {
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
      if (hasMeadow && !hasGem) {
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
      if (hasMeadow) clearFront();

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
    return { configure, frame, strike, reduced, beamPath, boltBeams, invalidate, arenaRect };
  })();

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

