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
