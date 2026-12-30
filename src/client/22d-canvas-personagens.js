  // =========================================================================
  // Canvas da arena — personagens, artes, pré-cargas, buffs e mira
  // Apelidos, artes dos personagens, FX de bomba, escudo, Neve/Maga, efeitos, bomba na mão, prévia da mira e drawPlayer.
  // =========================================================================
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
  // Arte de arena dos personagens que usam SVG transparente no canvas
  // (canvasArt no manifesto, ex.: Lançador). O humano usa o sprite base de
  // frente e, quando o personagem tem sprites direcionais próprios
  // (CHAR_DIR_ARTS, gerado do manifesto), a variante da direção (1=cima,
  // 2=baixo/frente, 3=esquerda, 4=direita); os bots continuam com botArtImage.
  const charArtCache = new Map();
  function charCanvasArtImage(ch, facing) {
    const ci = charInfo(ch);
    const dirs = CHAR_DIR_ARTS[ci.id];
    let url = (dirs && dirs[facing]) || ci.canvasArt || ci.art;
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
      const ci = charInfo(ch);
      if (!ci.canvasArt) continue;
      const dirs = CHAR_DIR_ARTS[ci.id];
      if (dirs) {
        for (const dir of Object.keys(dirs)) charCanvasArtImage(ch, Number(dir));
      } else {
        charCanvasArtImage(ch);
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

  // Arte da bomba e do spritesheet de explosão próprios (CHAR_BOMB_FX, gerado
  // do manifesto): carregadas uma vez no início; enquanto não chegam (ou se
  // faltarem), o desenho procedural de drawBombBody/drawFlames continua cobrindo.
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
