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
      const art = charCanvasArtImage('maga', g.dir);
      if (art && art.complete && art.naturalWidth > 0) {
        const fit = BOT_ART_FIT.maga || BOT_ART_FIT.robo;
        ctx.drawImage(art, g.x + fit.dx * fit.size, g.y - rise + fit.dy * fit.size, fit.size, fit.size);
      }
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
    // v2: stun do Tiro Desintegrador (Revenante) usa só stunLeft — mostra as
    // mesmas estrelas prateadas do Shock para indicar os 1 s de atordoamento.
    const shockLeft = Math.max(
      0,
      (p.shockLeft || 0) - elapsed,
      (p.stunLeft || 0) - elapsed,
    );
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
    const facing = dirOverride != null ? dirOverride : p.dir;

    const bob = moving ? -Math.abs(Math.sin(frac * Math.PI)) * 2.4 : Math.sin(now * 0.004 + (p.slot || 0) * 1.7) * 1.1;
    const by = byOverride != null ? byOverride : y + bob;

    // v1.5: efeitos visuais de +velocidade / +alcance (atrás do personagem)
    drawPlayerBuffs(p, x, y, by, now);

    // Personagens são SEMPRE desenhados pela arte própria em sprite: bots usam
    // a arte de arena do personagem × dificuldade (botArtImage) e humanos usam
    // o sprite direcional do personagem (CHAR_DIR_ARTS, 1=cima..4=direita).
    const pchar = charInfo(p.char).id;
    const fit = BOT_ART_FIT[pchar] || BOT_ART_FIT.robo;
    let art = p.bot ? botArtImage(p.botLevel, pchar) : null;
    if (!art || !art.complete || !art.naturalWidth) art = charCanvasArtImage(pchar, facing);
    if (art && art.complete && art.naturalWidth > 0) {
      ctx.drawImage(art, x + fit.dx * fit.size, by + fit.dy * fit.size, fit.size, fit.size);
    }
    // v2: brilho da arma do Revenante logo após o próprio corpo — quem for
    // desenhado depois (personagem na frente) cobre o brilho junto.
    drawRevWeaponGlow(p, x, by, facing, now);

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

  // =========================================================================
  // Revenante — VFX do Tiro Desintegrador
  // Âncoras do cano, contornos ciano (anel oco pré-renderizado), projéteis,
  // rastro, luz, muzzle, impacto e desintegração com fade (ver docs/revenante/vfx.md).
  // =========================================================================
  const REV_DIR_ANCHOR = {
    4: { cap: [106, 87], tip: [110.5, 87], rot: 0, vx: 1, vy: 0 },
    3: { cap: [21, 87], tip: [17, 87], rot: Math.PI, vx: -1, vy: 0 },
    1: { cap: [115.5, 36], tip: [115.5, 32.5], rot: -Math.PI / 2, vx: 0, vy: -1 },
    2: { cap: [111, 117.5], tip: [111, 121.5], rot: Math.PI / 2, vx: 0, vy: 1 },
  };
  function revMuzzleAnchor(x, by, dir, fit) {
    const f = fit || BOT_ART_FIT.revenante;
    const A = REV_DIR_ANCHOR[dir] || REV_DIR_ANCHOR[4];
    const s = f.size / 128;
    const bx = x + f.dx * f.size;
    const byy = by + f.dy * f.size;
    const capX = bx + A.cap[0] * s, capY = byy + A.cap[1] * s;
    const tipX = bx + A.tip[0] * s, tipY = byy + A.tip[1] * s;
    return { capX, capY, tipX, tipY, rot: A.rot, spawnX: tipX + A.vx * 10, spawnY: tipY + A.vy * 10 };
  }
  function revRotOf(dir) { return (REV_DIR_ANCHOR[dir] || REV_DIR_ANCHOR[4]).rot; }
  // Bocal da arma nas artes de arena dos bots (pose frontal única por
  // dificuldade, espaço 128×128; docs/revenante/arte.md §4.2). O brilho do
  // bot fica parado nesse ponto, sem seguir os sprites direcionais do jogador.
  const REV_BOT_MUZZLE = {
    easy: [116.1, 103.5],
    medium: [119.5, 111.2],
    hard: [121.3, 108.3],
  };
  function revGlowAnchor(p, x, by, facing) {
    const fit = BOT_ART_FIT.revenante;
    if (p.bot) {
      const art = botArtImage(p.botLevel, 'revenante');
      if (art && art.complete && art.naturalWidth > 0) {
        const mz = REV_BOT_MUZZLE[p.botLevel] || REV_BOT_MUZZLE.medium;
        const s = fit.size / 128;
        return {
          capX: x + fit.dx * fit.size + mz[0] * s,
          capY: by + fit.dy * fit.size + mz[1] * s,
        };
      }
    }
    const m = revMuzzleAnchor(x, by, facing, fit);
    return { capX: m.capX, capY: m.capY };
  }
  function revDisintU(d, now) { return Math.max(0, Math.min(1, (now - d.at) / 680)); }
  function revFadeAlvo(u) { return Math.pow(1 - u, 1.3); }
  function revSmoothstep(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }
  function revAlphaContorno(u) { return 1 - revSmoothstep(0.30, 0.90, u); }
  function revLabEscuro(now) {
    const ls = labLocalState(now);
    if (!ls) return 0;
    return Math.max(0, Math.min(1, Number(ls.st.darkness) || 0));
  }
  function revProjectilesVisiveis(now) {
    const out = [];
    for (const e of S.revProjs || []) {
      const dist = Math.max(0, Math.min(e.maxDist, (now - e.startLocal) * e.speed));
      out.push({
        id: e.id, x: e.sx + e.dx * dist, y: e.sy + e.dy * dist,
        dir: e.dir, rot: revRotOf(e.dir), dx: e.dx, dy: e.dy,
      });
    }
    return out;
  }
  // v2: brilho da arma desenhado JUNTO com o personagem (em drawPlayer, logo
  // após o sprite) — assim ele respeita a ordem de desenho: se o corpo do
  // Revenante está atrás de outro personagem, quem está na frente cobre o
  // brilho também. No escuro do Laboratório, só o próprio Revenante vê o
  // brilho da sua arma (os dos outros não denunciam ninguém); para quem não
  // tem visão local (morto/espectador) a arena fica só parcialmente escura e
  // os brilhos aparecem normalmente.
  function drawRevWeaponGlow(p, x, by, facing, now) {
    if (charInfo(p.char).id !== 'revenante') return;
    const dark = revLabEscuro(now) > 0.002;
    if (dark) {
      const hasVision = !!(S.local && S.local.active);
      const own = !!(hasVision && S.you && p.id === S.you.id);
      if (hasVision && !own) return;
    }
    const brilho = REV_FX.brilho;
    if (!brilho || !brilho.complete || !brilho.naturalWidth) return;
    const m = revGlowAnchor(p, x, by, facing);
    const firing = now < ((S.revFire && S.revFire.get(p.id)) || 0);
    const reduced = MapFx.reduced && MapFx.reduced();
    const core = firing ? 22 : 18, halo = firing ? 38 : 30;
    ctx.save();
    ctx.globalAlpha *= firing ? 1 : 0.95;
    ctx.drawImage(brilho, m.capX - core / 2, m.capY - core / 2, core, core);
    if (!reduced) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = firing ? 0.34 : 0.26;
      ctx.drawImage(brilho, m.capX - halo / 2, m.capY - halo / 2, halo, halo);
    }
    ctx.restore();
  }

  // ---- Contornos ciano (Receita A do vfx.md §5): anel oco pré-renderizado ----
  const REV_CONTOUR_PAD = 20;
  const _revTintCache = new Map();
  const _revRingCache = new Map();
  let _revBombSil = null;
  function revTintedSilhouette(imgKey, img, color) {
    const k = imgKey + '|' + color;
    let c = _revTintCache.get(k);
    if (c) return c;
    try {
      c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      const g = c.getContext('2d');
      if (!g) return null;
      g.drawImage(img, 0, 0, 128, 128);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, 128, 128);
    } catch (_) { return null; }
    if (_revTintCache.size > 48) _revTintCache.clear();
    _revTintCache.set(k, c);
    return c;
  }
  function revBombSilhouette() {
    if (_revBombSil) return _revBombSil;
    try {
      const c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      const g = c.getContext('2d');
      if (!g) return null;
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(64, 68, 31, 0, Math.PI * 2); g.fill();
      g.save();
      g.translate(78, 38);
      g.rotate(-0.65);
      g.fillRect(-7, -14, 14, 16);
      g.restore();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 8;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(82, 32);
      g.quadraticCurveTo(92, 20, 98, 16);
      g.stroke();
      _revBombSil = c;
    } catch (_) { _revBombSil = null; }
    return _revBombSil;
  }
  function revBuildContourRing(imgKey, img) {
    if (!img) return null;
    if (_revRingCache.has(imgKey)) return _revRingCache.get(imgKey);
    try {
      const N = 128 + REV_CONTOUR_PAD * 2;
      const c = document.createElement('canvas');
      c.width = N; c.height = N;
      const g = c.getContext('2d');
      if (!g) return null;
      const cyan = revTintedSilhouette(imgKey, img, '#22d8ff');
      const core = revTintedSilhouette(imgKey, img, '#c4fdff');
      if (!cyan || !core) return null;
      const OFF = [
        [1, 0], [-1, 0], [0, 1], [0, -1],
        [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
      ];
      const R = 5.2, R2 = 2.3;
      g.save();
      g.shadowColor = 'rgba(34,216,255,0.95)';
      g.shadowBlur = 12;
      for (const [ox, oy] of OFF) g.drawImage(cyan, REV_CONTOUR_PAD + ox * R, REV_CONTOUR_PAD + oy * R);
      g.restore();
      for (const [ox, oy] of OFF) g.drawImage(core, REV_CONTOUR_PAD + ox * R2, REV_CONTOUR_PAD + oy * R2);
      g.globalCompositeOperation = 'destination-out';
      g.drawImage(cyan, REV_CONTOUR_PAD, REV_CONTOUR_PAD);
      g.globalCompositeOperation = 'source-over';
      if (_revRingCache.size > 48) { _revRingCache.clear(); _revTintCache.clear(); }
      _revRingCache.set(imgKey, c);
      return c;
    } catch (_) { return null; }
  }
  function revDrawContourRing(ctx2, ring, bx, byy, size, alpha, bloom) {
    if (!ring || alpha <= 0) return;
    const s = size / 128;
    const pad = REV_CONTOUR_PAD * s;
    const full = (128 + REV_CONTOUR_PAD * 2) * s;
    ctx2.save();
    ctx2.globalAlpha *= alpha;
    ctx2.drawImage(ring, bx - pad, byy - pad, full, full);
    if (bloom) {
      ctx2.globalCompositeOperation = 'lighter';
      ctx2.globalAlpha *= 0.35;
      ctx2.drawImage(ring, bx - pad, byy - pad, full, full);
    }
    ctx2.restore();
  }
  function revDisintArt(d) {
    const ch = charInfo(d.char).id;
    const fit = BOT_ART_FIT[ch] || BOT_ART_FIT.robo;
    const face = d.dir >= 1 && d.dir <= 4 ? d.dir : 2;
    let img = d.bot ? botArtImage(d.botLevel, ch) : null;
    if (!img || !img.complete || !img.naturalWidth) img = charCanvasArtImage(ch, face);
    return { ch, fit, img };
  }
  function revContourRingForChar(d) {
    const a = revDisintArt(d);
    if (!a.img || !a.img.complete || !a.img.naturalWidth) return null;
    const key = a.img.src || (a.ch + ':' + (d.dir || 2));
    return { a, ring: revBuildContourRing(key, a.img) };
  }

  // Camada base (abaixo da escuridão do laboratório): contornos → alvos em
  // fade → desintegrar → impacto → rastro → projétil → muzzle.
  function revFxBase(now, sx, sy) {
    const disints = S.revDisints;
    const shx = sx || 0, shy = sy || 0;
    // Tremor da câmera: a camada de FX acompanha o mesmo deslocamento do mundo.
    ctx.save();
    if (shx || shy) ctx.translate(shx, shy);
    // 1) contornos
    for (const d of disints) {
      const ac = revAlphaContorno(revDisintU(d, now));
      if (ac <= 0) continue;
      if (d.target === 'brick') {
        const img = REV_FX.contorno;
        if (img && img.complete && img.naturalWidth > 0) {
          const bx = (d.x + 0.5) * TILE, byy = (d.y + 0.5) * TILE;
          ctx.save();
          ctx.globalAlpha *= ac;
          ctx.drawImage(img, bx - 32, byy - 32, 64, 64);
          ctx.restore();
        }
      } else if (d.target === 'bomb') {
        const ring = revBuildContourRing('rev:bomb', revBombSilhouette());
        const size = 72;
        const bx = d.cx - 68 * size / 128;
        const byy = d.cy - 68 * size / 128;
        revDrawContourRing(ctx, ring, bx, byy, size, ac, false);
      } else if (d.target === 'char') {
        const rc = revContourRingForChar(d);
        if (rc) {
          const size = rc.a.fit.size;
          const bx = d.x + rc.a.fit.dx * size, byy = d.y + rc.a.fit.dy * size;
          revDrawContourRing(ctx, rc.ring, bx, byy, size, ac, false);
        }
      }
    }
    // 2) alvos em fade (redesenhados na camada de FX porque o mundo já os
    // removeu). Personagem atingido NÃO some: fica atordoado por 1 s e o
    // mundo continua desenhando ele normalmente — aqui roda só o contorno e
    // a sheet de desintegrar, sem fade-out do alvo.
    for (const d of disints) {
      if (d.target === 'char') continue;
      const fa = revFadeAlvo(revDisintU(d, now));
      if (fa <= 0.001) continue;
      if (d.target === 'brick') {
        ctx.save();
        ctx.globalAlpha *= fa;
        const prevBoardCtx = boardCtxProxy.current;
        boardCtxProxy.current = null;
        try { drawBrick(d.x, d.y); } finally { boardCtxProxy.current = prevBoardCtx; }
        ctx.restore();
      } else if (d.target === 'bomb') {
        ctx.save();
        ctx.globalAlpha *= fa;
        drawCharBombArt(d.cx, d.cy, 15.5, charInfo(d.char).id, false);
        if (d.frozen) drawFrozenOverlay(d.cx, d.cy, 15.5, 999, now);
        ctx.restore();
      }
    }
    // 3) desintegrar-sheet.svg (108 px, 8 quadros de 85 ms, 680 ms)
    const dsImg = REV_FX.desintegrar;
    if (dsImg && dsImg.complete && dsImg.naturalWidth > 0) {
      for (const d of disints) {
        const t = now - d.at;
        if (t < 0 || t >= 680) continue;
        const f = Math.min(7, Math.floor(t / 85));
        ctx.drawImage(dsImg, f * 128, 0, 128, 128, d.cx - 54, d.cy - 54, 108, 108);
      }
    }
    // 4) impacto-sheet.svg (120 px, 8 quadros de 50 ms, 400 ms)
    const impImg = REV_FX.impacto;
    if (impImg && impImg.complete && impImg.naturalWidth > 0) {
      for (const im of S.revImpacts) {
        const t = now - im.at;
        if (t < 0 || t >= 400) continue;
        const f = Math.min(7, Math.floor(t / 50));
        ctx.drawImage(impImg, f * 128, 0, 128, 128, im.x - 60, im.y - 60, 120, 120);
      }
    }
    const projs = revProjectilesVisiveis(now);
    const reduced = MapFx.reduced && MapFx.reduced();
    // 5) rastro.svg (84×42, cabeça no centro do projétil)
    const rastro = REV_FX.rastro;
    if (!reduced && rastro && rastro.complete && rastro.naturalWidth > 0) {
      for (const p of projs) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha *= 0.85;
        ctx.drawImage(rastro, -84 * (116 / 128), -21, 84, 42);
        ctx.restore();
      }
    }
    // 6) projetil.svg (56×56)
    const projImg = REV_FX.projetil;
    if (projImg && projImg.complete && projImg.naturalWidth > 0) {
      for (const p of projs) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(projImg, -28, -28, 56, 56);
        ctx.restore();
      }
    }
    // 7) muzzle-sheet.svg (56×56, 6 quadros de 26,67 ms, 160 ms)
    const mz = REV_FX.muzzle;
    if (mz && mz.complete && mz.naturalWidth > 0) {
      for (const m of S.revMuzzles) {
        const t = now - m.at;
        if (t < 0 || t >= 160) continue;
        const f = Math.max(0, Math.min(5, Math.floor(t / (160 / 6))));
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.rot);
        ctx.drawImage(mz, f * 64, 0, 64, 64, -28, -28, 56, 56);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // Camada acima da escuridão: luz aditiva dos projéteis, brilho da arma de
  // todos os Revenantes e segundas passadas 'lighter' (desligadas em reduced-motion).
  function revFxGlow(now, sx, sy) {
    const reduced = MapFx.reduced && MapFx.reduced();
    const dark = revLabEscuro(now) > 0.002;
    const shx = sx || 0, shy = sy || 0;
    ctx.save();
    if (shx || shy) ctx.translate(shx, shy);
    const projs = revProjectilesVisiveis(now);
    const luz = REV_FX.luz;
    const hasLuz = !!(luz && luz.complete && luz.naturalWidth > 0);
    // 1) luz aditiva do projétil (96 px, raio 48 = 1 bloco)
    if (!reduced && hasLuz) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of projs) {
        ctx.globalAlpha = 0.42 + 0.04 * Math.sin(now * 0.012 + (p.id || 0));
        ctx.drawImage(luz, p.x - 48, p.y - 48, 96, 96);
      }
      ctx.restore();
    }
    // 2) brilho da arma: agora desenhado junto com o personagem em drawPlayer
    // (respeita a ordem de sobreposição dos corpos — ver drawRevWeaponGlow).
    if (reduced) { ctx.restore(); return; }
    // 3) 2ª passada do projétil (58 px, α 0,30)
    const projImg = REV_FX.projetil;
    if (projImg && projImg.complete && projImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of projs) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = 0.30 + 0.02 * Math.sin(now * 0.014 + (p.id || 0));
        ctx.drawImage(projImg, -29, -29, 58, 58);
        ctx.restore();
      }
      ctx.restore();
    }
    // 4) rastro acima da escuridão (lighter α 0,88)
    if (dark) {
      const rastro = REV_FX.rastro;
      if (rastro && rastro.complete && rastro.naturalWidth > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.88;
        for (const p of projs) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.drawImage(rastro, -84 * (116 / 128), -21, 84, 42);
          ctx.restore();
        }
        ctx.restore();
      }
    }
    // 5) muzzle 2ª passada (62 px, α por quadro)
    const mz = REV_FX.muzzle;
    const MZ_ALPHA = [0.30, 0.30, 0.26, 0.22, 0.16, 0.10];
    if (mz && mz.complete && mz.naturalWidth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const m of S.revMuzzles) {
        const t = now - m.at;
        if (t < 0 || t >= 160) continue;
        const f = Math.max(0, Math.min(5, Math.floor(t / (160 / 6))));
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(m.rot);
        ctx.globalAlpha = MZ_ALPHA[f];
        ctx.drawImage(mz, f * 64, 0, 64, 64, -31, -31, 62, 62);
        ctx.restore();
      }
      ctx.restore();
    }
    // 6) impacto 2ª passada (128 px) + luz aditiva nos primeiros 120 ms
    const impImg = REV_FX.impacto;
    const IMP_ALPHA = [0.34, 0.30, 0.26, 0.22, 0.18, 0.14, 0.10, 0.06];
    if (impImg && impImg.complete && impImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const im of S.revImpacts) {
        const t = now - im.at;
        if (t < 0 || t >= 400) continue;
        const f = Math.min(7, Math.floor(t / 50));
        ctx.globalAlpha = IMP_ALPHA[f];
        ctx.drawImage(impImg, f * 128, 0, 128, 128, im.x - 64, im.y - 64, 128, 128);
      }
      ctx.restore();
      if (hasLuz) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const im of S.revImpacts) {
          const t = now - im.at;
          if (t < 0 || t >= 120) continue;
          ctx.globalAlpha = 0.28 * (1 - t / 120);
          ctx.drawImage(luz, im.x - 60, im.y - 60, 120, 120);
        }
        ctx.restore();
      }
    }
    // 7) desintegrar 2ª passada (108 px, α por quadro)
    const dsImg = REV_FX.desintegrar;
    const DS_ALPHA = [0.32, 0.30, 0.28, 0.24, 0.20, 0.15, 0.10, 0.05];
    if (dsImg && dsImg.complete && dsImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const d of S.revDisints) {
        const t = now - d.at;
        if (t < 0 || t >= 680) continue;
        const f = Math.min(7, Math.floor(t / 85));
        ctx.globalAlpha = DS_ALPHA[f];
        ctx.drawImage(dsImg, f * 128, 0, 128, 128, d.cx - 54, d.cy - 54, 108, 108);
      }
      ctx.restore();
    }
    // 8) contorno 2ª passada (lighter α 0,33 / bloom 0,35 no anel)
    for (const d of S.revDisints) {
      const ac = revAlphaContorno(revDisintU(d, now));
      if (ac <= 0) continue;
      if (d.target === 'brick') {
        const img = REV_FX.contorno;
        if (img && img.complete && img.naturalWidth > 0) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = ac * 0.33;
          ctx.drawImage(img, (d.x + 0.5) * TILE - 32, (d.y + 0.5) * TILE - 32, 64, 64);
          ctx.restore();
        }
      } else if (d.target === 'bomb') {
        const ring = revBuildContourRing('rev:bomb', revBombSilhouette());
        const size = 72;
        revDrawContourRing(ctx, ring, d.cx - 68 * size / 128, d.cy - 68 * size / 128, size, ac, true);
      } else if (d.target === 'char') {
        const rc = revContourRingForChar(d);
        if (rc) {
          const size = rc.a.fit.size;
          revDrawContourRing(ctx, rc.ring, d.x + rc.a.fit.dx * size, d.y + rc.a.fit.dy * size, size, ac, true);
        }
      }
    }
    ctx.restore();
  }
