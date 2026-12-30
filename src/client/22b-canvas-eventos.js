  // =========================================================================
  // Canvas da arena — eventos do Raio, feixes da gema e prévia do fechamento (shrink)
  // drawBoltArrive/Burst/Fx, drawGemBeams, drawShrinkPreview.
  // =========================================================================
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
