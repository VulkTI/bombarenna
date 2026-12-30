  // =========================================================================
  // Canvas da arena — efeitos dos personagens, bomba na mão, mira e drawPlayer
  // Vulto da Maga, buffs/auras, bomba segurada, prévia da mira e desenho do jogador.
  // =========================================================================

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

  // v1.9: bomba segurada na mira de arremesso — desenhada na mão, com o pavio real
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

  // v1.9: prévia da mira de arremesso (qualquer personagem com ability.kind
  // 'throw') — trajetória em arco tracejada vermelha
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
    // v1.9: personagens com arte de canvas própria (canvasArt no manifesto,
    // ex.: Lançador) usam o sprite transparente de arena (mesmo porte dos
    // bots) e as variantes direcionais (CHAR_DIR_ARTS), para o olhar
    // acompanhar a direção (1=cima, 2=baixo, 3=esquerda, 4=direita).
    if (!artDrawn && charInfo(pchar).canvasArt) {
      const art = charCanvasArtImage(pchar, facing);
      if (art && art.complete && art.naturalWidth > 0) {
        const fit = BOT_ART_FIT[pchar] || BOT_ART_FIT.robo;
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
