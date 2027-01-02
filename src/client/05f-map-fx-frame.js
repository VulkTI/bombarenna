  // =========================================================================
  // FX do mapa — laço principal (frame), API pública MapFx e utilitários
  // MapFx.frame, strokeGemBolt e randomPid.
  // =========================================================================
  function fxFrame(now) {
    const hasGem = !!(fx && fx.gem);
    const hasWindmill = !!(fx && fx.windmill);
    const hasMeadow = !!(fx && fx.meadow);
    const hasLab = !!(fx && fx.lab);
    if (!hasGem && !hasWindmill && !hasMeadow && !hasLab) return clear();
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
        if (!hasGem && hasLab) { lastNow = 0; return; }
        return clear();
      }
      if (!uiCover.overlayHidden) { lastNow = 0; return; }
    }
    if (reduceMotion) {
      // Movimento reduzido: sem giro e sem partículas; o rotor, as flores e o
      // laboratório ficam parados na pose neutra da arte (a rajada e a nevasca
      // não animam nada; o véu de escuridão/luz do laboratório continua).
      if (hasGem || (!hasWindmill && !hasMeadow && !hasLab)) return clear();
      if (!ensure()) return;
      cleared = false;
      gustK = 0;
      gustFoot = null;
      gustFootRound = '';
      gustSceneBoost = 0;
      sceneRate = 1;
      gustRotorRate = 1;
      c.clearRect(0, 0, vw, vh);
      if (hasMeadow || hasLab) clearFront();
      if (hasWindmill) drawWindmill(0, true);
      if (hasMeadow) drawMeadow(0, true);
      if (hasLab) drawLab(now, 0, true);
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
    if (hasMeadow || hasGem || hasLab) {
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
    if ((hasMeadow || hasLab) && !hasGem) {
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
    if (hasMeadow || hasLab) clearFront();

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
    if (hasLab) drawLab(now, dt, false);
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
  const MapFx = { configure, frame: fxFrame, strike, reduced, beamPath, boltBeams, invalidate, arenaRect };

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
