  // =========================================================================
  // FX do mapa — cenário de Campos Gramados
  // Moinho, bandeirola, flores, vento, pétalas, pólen e borboletas ambiente.
  // =========================================================================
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
