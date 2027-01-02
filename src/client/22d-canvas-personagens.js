  // =========================================================================
  // Canvas da arena — personagens, artes, pré-cargas, buffs e mira
  // Apelidos, artes dos personagens, FX de bomba, escudo, Neve/Maga, efeitos, bomba na mão, prévia da mira e drawPlayer.
  // =========================================================================
  const NICK_FONT = '800 10px Nunito, system-ui, sans-serif';
  const NICK_MAX_W = 82;
  const NICK_LINE_H = 12;
  const BOT_NAME_OFFSET = { robo: 34, neve: 37, maga: 47, lancador: 39, revenante: 40 };
  // Porte de cada arte no canvas (mesma altura/topo e pés na mesma linha).
  const BOT_ART_FIT = {
    robo: { size: 48, dx: -0.5, dy: -0.62 },
    neve: { size: 56, dx: -0.5, dy: -0.61 },
    maga: { size: 66, dx: -0.525, dy: -0.665 },
    lancador: { size: 58, dx: -0.5, dy: -0.63 },
    revenante: { size: 62, dx: -0.5, dy: -0.66 },
  };
  // VFX do Revenante (8 SVGs autocontidos em assets/fx/revenante/).
  const REV_FX_URLS = {
    projetil: 'assets/fx/revenante/projetil.svg',
    rastro: 'assets/fx/revenante/rastro.svg',
    luz: 'assets/fx/revenante/luz-projetil.svg',
    brilho: 'assets/fx/revenante/brilho-arma.svg',
    contorno: 'assets/fx/revenante/contorno-tijolo.svg',
    muzzle: 'assets/fx/revenante/muzzle-sheet.svg',
    impacto: 'assets/fx/revenante/impacto-sheet.svg',
    desintegrar: 'assets/fx/revenante/desintegrar-sheet.svg',
  };
  const REV_FX = {};
  for (const k of Object.keys(REV_FX_URLS)) {
    const im = new Image();
    im.src = REV_FX_URLS[k];
    REV_FX[k] = im;
  }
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

  // Arte personalizada dos bots (carregada sob demanda e desenhada no canvas):
  // uma arte de arena por personagem (CHAR_ORDER) e dificuldade.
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
  // Arte de arena dos personagens no canvas: todos têm os 4 sprites
  // direcionais próprios (CHAR_DIR_ARTS, gerado do manifesto; códigos
  // 1=cima, 2=baixo/frente, 3=esquerda, 4=direita); os bots usam botArtImage.
  const charArtCache = new Map();
  function charCanvasArtImage(ch, facing) {
    const ci = charInfo(ch);
    const dirs = CHAR_DIR_ARTS[ci.id];
    const url = dirs && (dirs[facing] || dirs[2]);
    if (!url) return null;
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
      for (const dir of [1, 2, 3, 4]) charCanvasArtImage(ch, dir);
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

  // Arte da bomba e do spritesheet de explosão próprios de TODOS os
  // personagens (CHAR_BOMB_FX, gerado do manifesto): carregadas uma vez no
  // início; enquanto não chegam, um desenho neutro de fallback cobre o quadro.
  const charFxArt = new Map(); // `${char}:${bomb|blast}` -> HTMLImageElement | HTMLCanvasElement
  // O SVG é rasterizado uma única vez num canvas offscreen: desenhar o SVG
  // direto com drawImage a cada quadro re-rasteriza a arte inteira (até ~50×
  // mais caro que copiar um bitmap) e derrubava o FPS com a granada/explosão.
  function charFxRasterize(img) {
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
  function charFxImage(ch, slot, url) {
    const key = ch + ':' + slot;
    let img = charFxArt.get(key);
    if (!img) {
      img = new Image();
      img.__failed = false;
      img.onload = () => {
        const cv = charFxRasterize(img);
        if (cv) charFxArt.set(key, cv);
      };
      img.onerror = () => { img.__failed = true; };
      img.src = url;
      charFxArt.set(key, img);
    }
    return img;
  }
  function charFxReady(ch, slot) {
    const img = charFxArt.get(ch + ':' + slot);
    if (img && img.tagName === 'CANVAS') return true;
    return !!(img && !img.__failed && img.complete && img.naturalWidth > 0);
  }
  function preloadCharFx() {
    for (const ch of Object.keys(CHAR_BOMB_FX)) {
      charFxImage(ch, 'bomb', CHAR_BOMB_FX[ch].art);
      charFxImage(ch, 'blast', CHAR_BOMB_FX[ch].blastSheet);
    }
  }
  // v1.13 (consumo): as artes da partida (bots, personagens, NUKE e FX de
  // bomba/explosão) saem do carregamento inicial e são baixadas ao entrar no
  // lobby/partida — tempo de sobra antes de aparecerem no canvas.
  let matchArtPreloaded = false;
  function preloadMatchArt() {
    if (matchArtPreloaded) return;
    matchArtPreloaded = true;
    preloadBotArt();
    preloadCharArt();
    preloadNukeArt();
    preloadCharFx();
    // Os Image de REV_FX já disparam o carregamento ao serem criados.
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
