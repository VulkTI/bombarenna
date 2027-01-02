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
