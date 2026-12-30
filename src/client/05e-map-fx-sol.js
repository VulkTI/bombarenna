  // =========================================================================
  // FX do mapa — raios de sol, rajada de vento e camada aérea
  // drawSunRays, alvos da rajada, frontRect, withAirCtx e drawMeadow.
  // =========================================================================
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
