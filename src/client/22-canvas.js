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

  function drawBombBody(cx, cy, r, ch, flashing, now, shadowY) {
    if (shadowY !== null) {
      const airborne = shadowY != null;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx, airborne ? shadowY : cy + 15, airborne ? 11 : 14, airborne ? 4 : 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (ch === 'lancador') {
      // Bomba = granada militar verde com faixa amarela (arte própria) e pavio
      // aceso; a piscada final vira um clarão amarelo por cima da arte.
      if (lancadorFxReady('bomb')) {
        const img = lancadorFxArt.bomb;
        const scale = r / LANC_BOMB_ART_RADIUS;
        const dx = cx - LANC_BOMB_ART_CENTER[0] * scale;
        const dy = cy - LANC_BOMB_ART_CENTER[1] * scale;
        ctx.drawImage(img, dx, dy, 128 * scale, 128 * scale);
        const sx = dx + LANC_BOMB_FUSE_TIP[0] * scale;
        const sy = dy + LANC_BOMB_FUSE_TIP[1] * scale;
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
        return;
      }
      // Fallback procedural até a arte carregar: esfera verde, faixa amarela,
      // contorno escuro e pavio com faísca.
      const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.12, cx, cy, r * 1.05);
      if (flashing) {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.4, '#fff0a0');
        g.addColorStop(0.8, '#ffc83d');
        g.addColorStop(1, '#8a5a10');
      } else {
        g.addColorStop(0, '#c9ef9a');
        g.addColorStop(0.35, '#5da24a');
        g.addColorStop(0.8, '#214c22');
        g.addColorStop(1, '#0b210f');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = flashing ? '#fff6c8' : '#ffd23f';
      ctx.fillRect(cx - r, cy - r * 0.22, r * 2, r * 0.44);
      ctx.fillStyle = 'rgba(20, 40, 18, 0.35)';
      ctx.fillRect(cx - r, cy + r * 0.22, r * 2, r * 0.08);
      ctx.restore();
      ctx.strokeStyle = 'rgba(8, 24, 12, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.36, cy - r * 0.42, r * 0.28, r * 0.15, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#b7b09a';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.24, cy - r * 0.9);
      ctx.quadraticCurveTo(cx + r * 0.75, cy - r * 1.35, cx + r * 1.05, cy - r * 1.05);
      ctx.stroke();
      ctx.lineCap = 'butt';
      const fxp = cx + r * 1.08;
      const fyp = cy - r * 1.05;
      const flick = 0.8 + Math.random() * 0.5;
      ctx.fillStyle = 'rgba(255, 200, 70, 0.48)';
      ctx.beginPath();
      ctx.arc(fxp, fyp, 7 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffe98f';
      ctx.beginPath();
      ctx.arc(fxp, fyp, 3 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(fxp, fyp, 1.4 * flick, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (ch === 'neve') {
      // Bomba = bola de neve com cordinha
      const g = ctx.createRadialGradient(cx - r * 0.38, cy - r * 0.42, r * 0.1, cx, cy, r * 1.04);
      if (flashing) {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.5, '#e6f8ff');
        g.addColorStop(1, '#8fcdf8');
      } else {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.55, '#e3f3ff');
        g.addColorStop(0.85, '#b9dcf7');
        g.addColorStop(1, '#7fb2de');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(46, 86, 126, 0.78)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.35, cy - r * 0.4, r * 0.3, r * 0.18, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(110, 160, 205, 0.45)';
      for (const [ux, uy] of [[-0.35, 0.15], [0.28, 0.35], [0.15, -0.25], [-0.15, 0.5]]) {
        ctx.beginPath();
        ctx.arc(cx + r * ux, cy + r * uy, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
      // cordinha enrolada (pavio) saindo do topo da bola de neve
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#9a5a2e';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.22, cy - r * 0.94);
      ctx.quadraticCurveTo(cx + r * 0.65, cy - r * 1.4, cx + r * 0.95, cy - r * 1.02);
      ctx.quadraticCurveTo(cx + r * 1.18, cy - r * 0.76, cx + r * 1.02, cy - r * 0.56);
      ctx.stroke();
      ctx.strokeStyle = '#e05a4f';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.22, cy - r * 0.94);
      ctx.quadraticCurveTo(cx + r * 0.46, cy - r * 1.22, cx + r * 0.68, cy - r * 1.15);
      ctx.stroke();
      const sx = cx + r * 1.02;
      const sy = cy - r * 0.56;
      const flick = 0.8 + Math.random() * 0.5;
      ctx.fillStyle = 'rgba(160, 230, 255, 0.45)';
      ctx.beginPath();
      ctx.arc(sx, sy, 6.5 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f2fbff';
      ctx.beginPath();
      ctx.arc(sx, sy, 2.6 * flick, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (ch === 'maga') {
      // Bomba = orbe arcano roxo com runa pulsante
      const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.38, r * 0.1, cx, cy, r * 1.05);
      if (flashing) {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.4, '#f3d9ff');
        g.addColorStop(0.8, '#b06bff');
        g.addColorStop(1, '#5a1fa8');
      } else {
        g.addColorStop(0, '#c9a2ff');
        g.addColorStop(0.35, '#5a2f9e');
        g.addColorStop(0.8, '#2a1557');
        g.addColorStop(1, '#120726');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(235, 180, 255, 0.68)';
      ctx.lineWidth = 2;
      ctx.stroke();
      // runa em estrela de 4 pontas girando devagar
      const pulse = 0.75 + 0.25 * Math.sin(now * 0.012);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(now * 0.0012);
      ctx.fillStyle = `rgba(255, 215, 255, ${0.82 * pulse})`;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.55);
      ctx.quadraticCurveTo(r * 0.1, -r * 0.1, r * 0.55, 0);
      ctx.quadraticCurveTo(r * 0.1, r * 0.1, 0, r * 0.55);
      ctx.quadraticCurveTo(-r * 0.1, r * 0.1, -r * 0.55, 0);
      ctx.quadraticCurveTo(-r * 0.1, -r * 0.1, 0, -r * 0.55);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.36, cy - r * 0.42, r * 0.28, r * 0.16, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#d08cff';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.22, cy - r * 0.94);
      ctx.quadraticCurveTo(cx + r * 0.72, cy - r * 1.36, cx + r * 1.04, cy - r * 1.04);
      ctx.stroke();
      const sx = cx + r * 1.08;
      const sy = cy - r * 1.04;
      const flick = 0.8 + Math.random() * 0.5;
      ctx.fillStyle = 'rgba(225, 150, 255, 0.5)';
      ctx.beginPath();
      ctx.arc(sx, sy, 7 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fbe6ff';
      ctx.beginPath();
      ctx.arc(sx, sy, 2.8 * flick, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // Robô: bomba metálica clássica
    const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.12, cx, cy, r * 1.05);
    if (flashing) {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.35, '#ffd9a0');
      g.addColorStop(0.8, '#ff8a3a');
      g.addColorStop(1, '#a12c12');
    } else {
      g.addColorStop(0, '#808eae');
      g.addColorStop(0.3, '#3b4359');
      g.addColorStop(0.75, '#151926');
      g.addColorStop(1, '#05060b');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.38, cy - r * 0.42, r * 0.3, r * 0.17, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#c9a36b';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + r * 0.25, cy - r * 0.9);
    ctx.quadraticCurveTo(cx + r * 0.75, cy - r * 1.35, cx + r * 1.05, cy - r * 1.05);
    ctx.stroke();
    ctx.lineCap = 'butt';
    const sx = cx + r * 1.08;
    const sy = cy - r * 1.05;
    const flick = 0.8 + Math.random() * 0.55;
    ctx.fillStyle = 'rgba(255, 180, 60, 0.45)';
    ctx.beginPath();
    ctx.arc(sx, sy, 7 * flick, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe28a';
    ctx.beginPath();
    ctx.arc(sx, sy, 3.2 * flick, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(sx, sy, 1.4 * flick, 0, Math.PI * 2);
    ctx.fill();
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
  const NICK_FONT = '800 10px Nunito, system-ui, sans-serif';
  const NICK_MAX_W = 82;
  const NICK_LINE_H = 12;
  const BOT_NAME_OFFSET = { robo: 34, neve: 37, maga: 47, lancador: 39 };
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

  // Arte personalizada dos bots (carregada sob demanda e desenhada no canvas).
  // v1.5.2: uma arte por personagem (robo/neve/maga) e dificuldade.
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
  // v1.9: arte de arena dos personagens que usam SVG transparente no canvas
  // (Lançador). Carregada uma vez; os bots continuam com botArtImage.
  // O humano usa a mesma arte base de frente e variantes com o rosto deslocado
  // para o olhar acompanhar a direção (1=cima, 3=esquerda, 4=direita), do
  // mesmo jeito que Robô, Neve e Maga viram.
  const LANC_CHAR_DIR_ARTS = {
    1: 'chars/lancador-cima.svg',
    3: 'chars/lancador-esquerda.svg',
    4: 'chars/lancador-direita.svg',
  };
  const charArtCache = new Map();
  function charCanvasArtImage(ch, facing) {
    const ci = charInfo(ch);
    let url = ci.canvasArt || ci.art;
    if (ch === 'lancador' && LANC_CHAR_DIR_ARTS[facing]) url = LANC_CHAR_DIR_ARTS[facing];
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
      if (charInfo(ch).canvasArt) {
        charCanvasArtImage(ch);
        if (ch === 'lancador') {
          for (const dir of Object.keys(LANC_CHAR_DIR_ARTS)) charCanvasArtImage(ch, Number(dir));
        }
      }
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

  // v1.9: arte da granada do Lançador e spritesheet da explosão própria. São
  // carregadas uma vez no início; enquanto não chegam (ou se faltarem), o
  // desenho procedural de drawBombBody/drawFlames continua cobrindo.
  const lancadorFxArt = { bomb: null, blast: null };
  // O SVG é rasterizado uma única vez num canvas offscreen: desenhar o SVG
  // direto com drawImage a cada quadro re-rasteriza a arte inteira (até ~50×
  // mais caro que copiar um bitmap) e derrubava o FPS com a granada/explosão.
  function lancadorFxRasterize(img) {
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
  function lancadorFxImage(key, url) {
    let img = lancadorFxArt[key];
    if (!img) {
      img = new Image();
      img.__failed = false;
      img.onload = () => {
        const cv = lancadorFxRasterize(img);
        if (cv) lancadorFxArt[key] = cv;
      };
      img.onerror = () => { img.__failed = true; };
      img.src = url;
      lancadorFxArt[key] = img;
    }
    return img;
  }
  function lancadorFxReady(key) {
    const img = lancadorFxArt[key];
    if (img && img.tagName === 'CANVAS') return true;
    return !!(img && !img.__failed && img.complete && img.naturalWidth > 0);
  }
  function preloadLancadorFx() {
    lancadorFxImage('bomb', LANC_BOMB_ART_URL);
    lancadorFxImage('blast', LANC_BLAST_SHEET_URL);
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

  // Boneco de Neve: bolas de neve empilhadas, cachecol vermelho, pontinhos
  // pretos (olhos/boca/botões), nariz de cenoura e braços de graveto.
  function drawSnowmanArt(p, x, by, facing, swing, now) {
    ctx.save();
    ctx.strokeStyle = '#6e4525';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const armY = by - 2;
    ctx.beginPath();
    ctx.moveTo(x - 8, armY);
    ctx.lineTo(x - 18, armY - 4 + swing * 0.9);
    ctx.moveTo(x - 14, armY - 2 + swing * 0.45);
    ctx.lineTo(x - 17, armY - 8 + swing * 0.45);
    ctx.moveTo(x - 16, armY - 3 + swing * 0.7);
    ctx.lineTo(x - 21, armY + 1 + swing * 0.7);
    ctx.moveTo(x + 8, armY);
    ctx.lineTo(x + 18, armY - 4 - swing * 0.9);
    ctx.moveTo(x + 14, armY - 2 - swing * 0.45);
    ctx.lineTo(x + 17, armY - 8 - swing * 0.45);
    ctx.moveTo(x + 16, armY - 3 - swing * 0.7);
    ctx.lineTo(x + 21, armY + 1 - swing * 0.7);
    ctx.stroke();

    const snowBall = (cx, cy, r) => {
      const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.12, cx, cy, r * 1.05);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#eef9ff');
      g.addColorStop(0.86, '#c5e3fb');
      g.addColorStop(1, '#8fbce6');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 92, 138, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    };
    snowBall(x, by + 6.5, 11.5);
    snowBall(x, by - 2.5, 9);
    snowBall(x, by - 13.5, 7.4);
    ctx.fillStyle = 'rgba(80, 124, 176, 0.18)';
    ctx.beginPath();
    ctx.ellipse(x, by + 12, 8.5, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // cartola (v1.4.1): copa preta com fita vermelha e fivela dourada
    const hatY = by - 19.6;
    ctx.fillStyle = '#0d111c';
    ctx.beginPath();
    ctx.ellipse(x, hatY, 11.6, 3.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    const hatG = ctx.createLinearGradient(x - 6, hatY - 10, x + 6, hatY);
    hatG.addColorStop(0, '#3a4358');
    hatG.addColorStop(0.45, '#1b2231');
    hatG.addColorStop(1, '#090c15');
    ctx.fillStyle = hatG;
    ctx.beginPath();
    ctx.moveTo(x - 5.6, hatY);
    ctx.lineTo(x - 6.6, hatY - 9.6);
    ctx.quadraticCurveTo(x, hatY - 11.1, x + 6.6, hatY - 9.6);
    ctx.lineTo(x + 5.6, hatY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(4, 6, 12, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // brilho lateral da copa
    ctx.strokeStyle = 'rgba(190, 214, 245, 0.38)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - 4.2, hatY - 8.4);
    ctx.lineTo(x - 3.6, hatY - 2.2);
    ctx.stroke();
    // fita vermelha + fivela
    ctx.fillStyle = '#d83a3a';
    ctx.beginPath();
    ctx.moveTo(x - 5.84, hatY - 4.6);
    ctx.lineTo(x - 5.68, hatY - 1.5);
    ctx.lineTo(x + 5.68, hatY - 1.5);
    ctx.lineTo(x + 5.84, hatY - 4.6);
    ctx.quadraticCurveTo(x, hatY - 3.6, x - 5.84, hatY - 4.6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd257';
    rr(x - 2.1, hatY - 4.9, 4.2, 3.3, 0.8);
    ctx.fill();
    ctx.fillStyle = '#7a4a00';
    rr(x - 0.9, hatY - 3.9, 1.8, 1.3, 0.3);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.ellipse(x, hatY - 10.2, 5.8, 1.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // cachecol
    ctx.fillStyle = '#e24848';
    rr(x - 9.2, by - 8.3, 18.4, 4.8, 2.4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(74, 12, 12, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#c83737';
    rr(x + 4.2, by - 5.2, 4.6, 10.5, 2.2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    rr(x - 7, by - 7.4, 14, 1.5, 0.75);
    ctx.fill();
    ctx.fillStyle = '#ffd9d9';
    for (let i = 0; i < 3; i++) ctx.fillRect(x + 4.5 + i * 1.5, by + 4.5, 0.9, 2.6);

    // botões de carvão
    ctx.fillStyle = '#1a2233';
    for (const [bx, byy, br] of [[0, -3.5, 1.75], [0, 0.8, 1.75], [0, 5.2, 1.9]]) {
      ctx.beginPath();
      ctx.arc(x + bx, by + byy, br, 0, Math.PI * 2);
      ctx.fill();
    }
    // olhos e boca
    let fx = 0;
    let fy = 0;
    if (facing === 1) fy = -1.2;
    else if (facing === 3) fx = -1.8;
    else if (facing === 4) fx = 1.8;
    else fy = 0.7;
    ctx.fillStyle = '#161d2c';
    ctx.beginPath();
    ctx.arc(x - 2.7 + fx, by - 15.1 + fy, 1.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + 2.7 + fx, by - 15.1 + fy, 1.35, 0, Math.PI * 2);
    ctx.fill();
    for (let i = -2; i <= 2; i++) {
      const mx = x + fx + i * 1.8;
      const my = by - 11.3 + fy + (2 - Math.abs(i)) * 0.6;
      ctx.beginPath();
      ctx.arc(mx, my, 0.62, 0, Math.PI * 2);
      ctx.fill();
    }
    // nariz de cenoura (aponta no sentido do olhar)
    ctx.save();
    ctx.translate(x + fx * 0.6, by - 13.1 + fy);
    if (facing === 3) ctx.rotate(-Math.PI / 2.4);
    else if (facing === 4) ctx.rotate(Math.PI / 2.4);
    else if (facing === 1) ctx.rotate(Math.PI * 0.9);
    ctx.fillStyle = '#ff9326';
    ctx.beginPath();
    ctx.moveTo(-1.9, -1.5);
    ctx.lineTo(6.2, 0.7);
    ctx.lineTo(-1.7, 1.8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(120, 52, 0, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.beginPath();
    ctx.arc(0.4, -0.4, 0.65, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const gl = 0.5 + 0.35 * Math.sin(now * 0.005 + x);
    ctx.strokeStyle = `rgba(230, 249, 255, ${0.5 * gl})`;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(x, by - 4, 19.5, Math.PI * 1.1, Math.PI * 1.45);
    ctx.stroke();
    ctx.restore();
  }

  // Maga: manto roxo com barra dourada, barba branca, chapéu pontudo com
  // estrela e cajado com orbe arcano.
  function drawMageArt(p, x, by, facing, swing, rgb, now) {
    const staffX = x + 14;
    ctx.save();
    ctx.strokeStyle = '#8a5a33';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(staffX, by + 13);
    ctx.lineTo(staffX, by - 17);
    ctx.stroke();
    const orbPulse = 0.75 + 0.25 * Math.sin(now * 0.009);
    const og = ctx.createRadialGradient(staffX - 1, by - 20, 0.5, staffX, by - 19, 8 * orbPulse);
    og.addColorStop(0, '#ffffff');
    og.addColorStop(0.35, '#f0c8ff');
    og.addColorStop(0.7, '#b46bff');
    og.addColorStop(1, 'rgba(120, 60, 220, 0)');
    ctx.fillStyle = og;
    ctx.beginPath();
    ctx.arc(staffX, by - 19, 8 * orbPulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f8ebff';
    ctx.beginPath();
    ctx.arc(staffX, by - 19, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const bodyY = by - 8;
    const g = ctx.createLinearGradient(x, bodyY, x, by + 15);
    g.addColorStop(0, '#7b4bd8');
    g.addColorStop(0.55, '#4a259c');
    g.addColorStop(1, '#25104f');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x - 9, bodyY);
    ctx.quadraticCurveTo(x - 15, by + 6, x - 14.5, by + 13.5);
    ctx.quadraticCurveTo(x, by + 17.5, x + 14.5, by + 13.5);
    ctx.quadraticCurveTo(x + 15, by + 6, x + 9, bodyY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(10, 6, 26, 0.8)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.fillStyle = '#ffd257';
    ctx.beginPath();
    ctx.moveTo(x - 13.8, by + 10.4);
    ctx.quadraticCurveTo(x, by + 14.1, x + 13.8, by + 10.4);
    ctx.lineTo(x + 13.3, by + 12.4);
    ctx.quadraticCurveTo(x, by + 16.3, x - 13.3, by + 12.4);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(120, 75, 0, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#2a1554';
    rr(x - 9.5, by + 1.5, 19, 3.8, 1.9);
    ctx.fill();
    ctx.fillStyle = '#ffe38a';
    ctx.beginPath();
    ctx.arc(x, by + 3.4, 2.1, 0, Math.PI * 2);
    ctx.fill();

    // mangas e mãos com orbe
    ctx.fillStyle = '#5b31b3';
    ctx.beginPath();
    ctx.ellipse(x - 11.5 + swing * 0.5, by - 3, 5, 7.5, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 11.5 - swing * 0.5, by - 3, 5, 7.5, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe1c4';
    ctx.beginPath();
    ctx.arc(x - 13.2 + swing * 0.6, by + 2.2, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + 13.2 - swing * 0.6, by + 2.2, 2.6, 0, Math.PI * 2);
    ctx.fill();
    const hg = 0.7 + 0.3 * Math.sin(now * 0.007 + 1.4);
    ctx.fillStyle = `rgba(220, 170, 255, ${0.5 * hg})`;
    ctx.beginPath();
    ctx.arc(x - 13.2 + swing * 0.6, by + 2.2, 5.4 * hg, 0, Math.PI * 2);
    ctx.fill();

    // cabeça
    const headY = by - 12.5;
    ctx.fillStyle = '#ffe2c7';
    ctx.beginPath();
    ctx.arc(x, headY, 7.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(50, 30, 60, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    let ex = 0;
    let ey = 0;
    if (facing === 1) ey = -1;
    else if (facing === 3) ex = -1.7;
    else if (facing === 4) ex = 1.7;
    else ey = 0.6;
    ctx.fillStyle = '#1c1230';
    ctx.beginPath();
    ctx.arc(x - 2.4 + ex, headY - 0.8 + ey, 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + 2.4 + ex, headY - 0.8 + ey, 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x - 2.8 + ex, headY - 1.2 + ey, 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + 2 + ex, headY - 1.2 + ey, 0.42, 0, Math.PI * 2);
    ctx.fill();
    // barba
    ctx.fillStyle = '#f3f6ff';
    ctx.beginPath();
    ctx.moveTo(x - 5.4, headY + 3.2);
    ctx.quadraticCurveTo(x - 4.2, headY + 11.5, x, headY + 13.5);
    ctx.quadraticCurveTo(x + 4.2, headY + 11.5, x + 5.4, headY + 3.2);
    ctx.quadraticCurveTo(x, headY + 5.4, x - 5.4, headY + 3.2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(140, 158, 200, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // chapéu pontudo
    ctx.fillStyle = '#3a1b7c';
    ctx.beginPath();
    ctx.ellipse(x, headY - 6.4, 12.6, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(12, 6, 32, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke();
    const hg2 = ctx.createLinearGradient(x - 10, headY - 8, x + 6, headY - 30);
    hg2.addColorStop(0, '#6a3ac7');
    hg2.addColorStop(1, '#2c115f');
    ctx.fillStyle = hg2;
    ctx.beginPath();
    ctx.moveTo(x - 9.2, headY - 7.2);
    ctx.quadraticCurveTo(x - 4.5, headY - 18, x + 3.4, headY - 27.5);
    ctx.quadraticCurveTo(x + 4.8, headY - 16, x + 9.2, headY - 7.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#ffd257';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x - 8.2, headY - 8.7);
    ctx.quadraticCurveTo(x, headY - 6, x + 8.2, headY - 8.7);
    ctx.stroke();
    ctx.fillStyle = '#ffe58f';
    starPath(x + 0.6, headY - 15.5, 5, 2.2, 1, 0);
    const tw = 0.6 + 0.4 * Math.sin(now * 0.01);
    ctx.fillStyle = `rgba(255, 226, 150, ${tw})`;
    ctx.beginPath();
    ctx.arc(x + 3.6, headY - 28.2, 1.7, 0, Math.PI * 2);
    ctx.fill();

    // aura na cor do jogador
    ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.55)`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(x, by + 15.2, 16, 4.4, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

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
      drawMageArt({}, g.x, g.y - rise, g.dir, 0, [206, 140, 255], now);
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
    const shockLeft = Math.max(0, (p.shockLeft || 0) - elapsed);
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

  // v1.9: bomba segurada pelo Lançador — desenhada na mão, com o pavio real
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

  // v1.9: prévia da mira do Lançador — trajetória em arco tracejada vermelha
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
    const rgb = hexToRgb(p.color);
    const facing = dirOverride != null ? dirOverride : p.dir;

    // anel do jogador local
    if (isMe) {
      ctx.strokeStyle = 'rgba(255, 208, 100, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(x, y + 15.5, 17, 6.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // sombra
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.ellipse(x, y + 15.5, 13, 4.8, 0, 0, Math.PI * 2);
    ctx.fill();

    const bob = moving ? -Math.abs(Math.sin(frac * Math.PI)) * 2.4 : Math.sin(now * 0.004 + (p.slot || 0) * 1.7) * 1.1;
    const by = byOverride != null ? byOverride : y + bob;
    const swing = moving ? Math.sin(frac * Math.PI * 2) * 2.4 : 0;

    // v1.5: efeitos visuais de +velocidade / +alcance (atrás do personagem)
    drawPlayerBuffs(p, x, y, by, now);

    // Bots: arte própria de cada personagem × dificuldade, no mesmo porte do
    // jogador e SEM brilho/halo (só a sombra padrão acima). Se a imagem ainda
    // não carregou, cai no desenho normal do canvas.
    // v1.4.1: bots com personagem aleatório (Robô/Neve/Maga) usam a arte do
    // personagem sorteado; v1.5.2: cada combinação tem arte própria em
    // public/bots/<personagem>-<dificuldade>.svg.
    let artDrawn = false;
    const pchar = charInfo(p.char).id;
    // Porte de cada arte de bot para bater com o personagem desenhado no
    // canvas (mesma altura/topo e pés na mesma linha, sem brilho).
    const BOT_ART_FIT = {
      robo: { size: 48, dx: -0.5, dy: -0.62 },
      neve: { size: 56, dx: -0.5, dy: -0.61 },
      maga: { size: 66, dx: -0.525, dy: -0.665 },
      lancador: { size: 58, dx: -0.5, dy: -0.63 },
    };
    if (p.bot) {
      const art = botArtImage(p.botLevel, pchar);
      if (art && art.complete && art.naturalWidth > 0) {
        const fit = BOT_ART_FIT[pchar] || BOT_ART_FIT.robo;
        ctx.drawImage(art, x + fit.dx * fit.size, by + fit.dy * fit.size, fit.size, fit.size);
        artDrawn = true;
      }
    }
    // v1.9: Lançador humano usa a arte transparente de arena (mesmo porte dos
    // bots) e as variantes direcionais da arte, para o olhar acompanhar a
    // direção (1=cima, 3=esquerda, 4=direita; baixo/frente = arte base).
    if (!artDrawn && pchar === 'lancador') {
      const art = charCanvasArtImage('lancador', facing);
      if (art && art.complete && art.naturalWidth > 0) {
        const fit = BOT_ART_FIT.lancador;
        ctx.drawImage(art, x + fit.dx * fit.size, by + fit.dy * fit.size, fit.size, fit.size);
        artDrawn = true;
      }
    }

    if (!artDrawn && pchar === 'neve') {
      drawSnowmanArt(p, x, by, facing, swing, now);
      artDrawn = true;
    } else if (!artDrawn && pchar === 'maga') {
      drawMageArt(p, x, by, facing, swing, rgb, now);
      artDrawn = true;
    }

    if (!artDrawn) {
    // pés
    ctx.fillStyle = '#121828';
    ctx.beginPath();
    ctx.ellipse(x - 6, y + 13.5 + swing * 0.5, 5.4, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 6, y + 13.5 - swing * 0.5, 5.4, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // corpo
    const g = ctx.createRadialGradient(x - 6, by - 8, 2, x, by, 21);
    g.addColorStop(0, `rgb(${Math.min(255, rgb[0] + 105)}, ${Math.min(255, rgb[1] + 105)}, ${Math.min(255, rgb[2] + 105)})`);
    g.addColorStop(0.45, p.color);
    g.addColorStop(1, `rgb(${Math.round(rgb[0] * 0.52)}, ${Math.round(rgb[1] * 0.52)}, ${Math.round(rgb[2] * 0.52)})`);
    ctx.fillStyle = g;
    rr(x - 14, by - 17, 28, 32, 13);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8, 11, 24, 0.88)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // cinto
    ctx.fillStyle = 'rgba(10, 14, 30, 0.32)';
    rr(x - 10, by + 8, 20, 3.6, 1.8);
    ctx.fill();

    // viseira (olha na direção do movimento)
    let dx = 0;
    let dy = 1;
    if (facing === 1) {
      dx = 0; dy = -1;
    } else if (facing === 3) {
      dx = -1; dy = 0;
    } else if (facing === 4) {
      dx = 1; dy = 0;
    }
    const vx = x + dx * 4.5;
    const vy = by - 4 + dy * 3.2;
    ctx.fillStyle = '#f6f9ff';
    ctx.beginPath();
    ctx.ellipse(vx, vy, 11, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(10, 14, 30, 0.65)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    const ox = dx * 2.6;
    const oy = dy * 1.8 + 0.6;
    ctx.fillStyle = '#101528';
    ctx.beginPath();
    ctx.arc(vx - 4.1 + ox, vy + oy, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(vx + 4.1 + ox, vy + oy, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(vx - 4.8 + ox, vy - 0.8 + oy, 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(vx + 3.4 + ox, vy - 0.8 + oy, 0.9, 0, Math.PI * 2);
    ctx.fill();

    // brilho do capacete
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, by - 3, 11.5, Math.PI * 1.12, Math.PI * 1.5);
    ctx.stroke();
    ctx.lineCap = 'butt';

    // Robô: antena metálica com luz na cor do jogador
    ctx.strokeStyle = '#b9c4df';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 1.5, by - 17);
    ctx.lineTo(x + 3, by - 23.5);
    ctx.stroke();
    ctx.fillStyle = p.color || '#ffcf5c';
    ctx.beginPath();
    ctx.arc(x + 3.2, by - 24.6, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8, 11, 24, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.beginPath();
    ctx.arc(x + 2.4, by - 25.4, 0.9, 0, Math.PI * 2);
    ctx.fill();
    }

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

  // Paletas de explosão por personagem: laranja (Robô), gelo (Boneco de Neve)
  // e magia violeta (Maga). Cada entrada é [centro, meio, borda, transparente].
  const FLAME_PALETTES = {
    robo: {
      core: ['rgba(255, 246, 205, ', 'rgba(255, 190, 70, ', 'rgba(255, 100, 30, ', 'rgba(255, 60, 20, 0)'],
      blob: ['rgba(255, 236, 165, ', 'rgba(255, 140, 40, ', 'rgba(255, 80, 20, 0)'],
    },
    neve: {
      core: ['rgba(250, 254, 255, ', 'rgba(170, 230, 255, ', 'rgba(86, 166, 255, ', 'rgba(60, 130, 255, 0)'],
      blob: ['rgba(255, 255, 255, ', 'rgba(130, 210, 255, ', 'rgba(70, 145, 255, 0)'],
    },
    maga: {
      core: ['rgba(255, 240, 255, ', 'rgba(228, 145, 255, ', 'rgba(156, 74, 255, ', 'rgba(100, 40, 220, 0)'],
      blob: ['rgba(255, 222, 255, ', 'rgba(194, 104, 255, ', 'rgba(112, 52, 232, 0)'],
    },
    lancador: {
      core: ['rgba(255, 252, 220, ', 'rgba(255, 214, 70, ', 'rgba(130, 196, 64, ', 'rgba(86, 140, 40, 0)'],
      blob: ['rgba(255, 244, 170, ', 'rgba(255, 170, 50, ', 'rgba(96, 150, 54, 0)'],
    },
  };

  function drawFlames(snap, now) {
    if (!snap.flames.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const f of snap.flames) {
      const left = Math.max(0, f.left);
      if (left <= 0) continue;
      const ch = charInfo(f.char).id;
      const pal = FLAME_PALETTES[ch] || FLAME_PALETTES.robo;
      const grow = Math.min(1, (FLAME_MS - left) / 70);
      const fade = Math.min(1, left / 150);
      const cx = (f.x + 0.5) * TILE;
      const cy = (f.y + 0.5) * TILE;
      const flick = Math.sin(now * 0.025 + f.x * 2.3 + f.y * 1.7);
      const rad = TILE * 0.56 * grow * (0.9 + 0.1 * flick) * (0.75 + 0.25 * fade);

      if (ch === 'lancador' && lancadorFxReady('blast')) {
        // v1.9: explosão própria do Lançador — spritesheet de 8 quadros
        // (128×128, ~480 ms) em source-over (fogo + estilhaços + fumaça),
        // girado em múltiplos de 90° conforme a casa para variar o estouro.
        const img = lancadorFxArt.blast;
        const t = Math.max(0, Math.min(1, 1 - left / FLAME_MS));
        const fi = Math.min(LANC_BLAST_FRAMES - 1, Math.floor(t * LANC_BLAST_FRAMES));
        const size = TILE * 1.18 * (0.86 + 0.14 * grow);
        const rot = (Math.abs(f.x * 7 + f.y * 13) % 4) * (Math.PI / 2);
        const alpha = Math.min(1, (FLAME_MS - left) / 30) * fade;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.globalAlpha = alpha;
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(
          img,
          fi * LANC_BLAST_FRAME_SIZE, 0, LANC_BLAST_FRAME_SIZE, LANC_BLAST_FRAME_SIZE,
          -size / 2, -size / 2, size, size
        );
        ctx.restore();
        continue;
      }

      const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, rad * 1.35);
      g.addColorStop(0, `${pal.core[0]}${0.95 * fade})`);
      g.addColorStop(0.35, `${pal.core[1]}${0.88 * fade})`);
      g.addColorStop(0.7, `${pal.core[2]}${0.55 * fade})`);
      g.addColorStop(1, pal.core[3]);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 1.35, 0, Math.PI * 2);
      ctx.fill();

      for (let i = 0; i < 3; i++) {
        const a = now * 0.012 + i * 2.1 + f.x * 1.3 + f.y * 0.7;
        const tx = Math.cos(a) * 7 * grow;
        const ty = Math.sin(a * 1.3) * 6 * grow - 5;
        const rr2 = rad * (0.42 + 0.1 * Math.sin(a * 2));
        const g2 = ctx.createRadialGradient(cx + tx, cy + ty, 0, cx + tx, cy + ty, rr2);
        g2.addColorStop(0, `${pal.blob[0]}${0.8 * fade})`);
        g2.addColorStop(0.6, `${pal.blob[1]}${0.55 * fade})`);
        g2.addColorStop(1, pal.blob[2]);
        ctx.fillStyle = g2;
        ctx.beginPath();
        ctx.arc(cx + tx, cy + ty, rr2, 0, Math.PI * 2);
        ctx.fill();
      }

      if (ch === 'neve') {
        // Cristais de gelo: flocos girando e pequenas lascas quadradas
        ctx.save();
        ctx.strokeStyle = `rgba(240, 253, 255, ${0.8 * fade})`;
        ctx.lineWidth = 1.3;
        ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
          const a = now * 0.004 + i * 2.1 + f.x * 0.9 + f.y * 1.4;
          const sx = cx + Math.cos(a * 1.7) * rad * 0.55;
          const sy = cy + Math.sin(a * 1.3) * rad * 0.5;
          const s = 3.4 * grow;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(a * 1.4);
          ctx.beginPath();
          for (let k = 0; k < 3; k++) {
            const ang = (k * Math.PI) / 3;
            ctx.moveTo(Math.cos(ang) * s, Math.sin(ang) * s);
            ctx.lineTo(-Math.cos(ang) * s, -Math.sin(ang) * s);
          }
          ctx.stroke();
          ctx.restore();
        }
        ctx.fillStyle = `rgba(235, 251, 255, ${0.7 * fade})`;
        for (let i = 0; i < 3; i++) {
          const a = -now * 0.005 + i * 2.4 + f.x;
          const sx = cx + Math.cos(a) * rad * 0.75;
          const sy = cy + Math.sin(a) * rad * 0.75;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(a);
          ctx.fillRect(-2.2, -2.2, 4.4, 4.4);
          ctx.restore();
        }
        ctx.restore();
      } else if (ch === 'maga') {
        // Runa arcana girando ao redor da explosão
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(now * 0.004 + f.x * 0.7);
        ctx.strokeStyle = `rgba(255, 225, 255, ${0.72 * fade})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, rad * 0.86, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = `rgba(255, 235, 255, ${0.85 * fade})`;
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2 + 0.4;
          const sx = Math.cos(a) * rad * 0.86;
          const sy = Math.sin(a) * rad * 0.86;
          starPath(sx, sy, 4, 3.4 * grow, 1.1 * grow, a);
        }
        ctx.restore();
      } else if (ch === 'lancador') {
        // Fallback sem o sheet: brasas amarelas e estilhaços verdes da granada.
        ctx.fillStyle = `rgba(255, 236, 150, ${0.85 * fade})`;
        for (let i = 0; i < 4; i++) {
          const a = now * 0.012 + i * 1.7 + f.x * 1.1 + f.y * 0.6;
          const sx = cx + Math.cos(a) * rad * 0.66;
          const sy = cy + Math.sin(a * 1.3) * rad * 0.58;
          ctx.fillRect(sx - 1.4, sy - 1.4, 2.8, 2.8);
        }
        ctx.fillStyle = `rgba(150, 200, 96, ${0.55 * fade})`;
        for (let i = 0; i < 2; i++) {
          const a = -now * 0.006 + i * 2.5 + f.x * 0.8 + f.y;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(a) * rad * 0.5, cy + Math.sin(a) * rad * 0.45, 2.4 * grow, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Faíscas metálicas do Robô
        ctx.fillStyle = `rgba(255, 240, 190, ${0.85 * fade})`;
        for (let i = 0; i < 3; i++) {
          const a = now * 0.01 + i * 2.3 + f.x * 1.1;
          const sx = cx + Math.cos(a) * rad * 0.6;
          const sy = cy + Math.sin(a * 1.4) * rad * 0.55;
          ctx.fillRect(sx - 1.2, sy - 1.2, 2.4, 2.4);
        }
      }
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
    // v1.8: raio da gema até o bloco alvo por cima do tabuleiro (sem tremor para
    // emendar exatamente no trecho desenhado no #mapFx fora da arena).
    drawGemBeams(now, ev);
  }

