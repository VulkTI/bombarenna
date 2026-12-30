  // =========================================================================
  // Canvas da arena — tijolos, power-ups, bombas (padrão/própria/congelada) e NUKE
  // drawBrick, drawPowerups, drawBombBody/drawCharBombArt, NUKE, drawBombs.
  // =========================================================================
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

  // Fallback procedural da granada do Lançador enquanto a arte própria não
  // carrega. Personagem com bomba custom sem fallback aqui cai na bomba
  // metálica padrão (Robô) logo abaixo em drawBombBody.
  function drawGrenadeBombFallback(cx, cy, r, flashing) {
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
  const CUSTOM_BOMB_FALLBACK = { lancador: drawGrenadeBombFallback };

  // Bomba própria (bomb.kind === 'custom' no manifesto, tabela CHAR_BOMB_FX):
  // desenha a arte do personagem com o pavio aceso em código. Enquanto a
  // imagem não carrega, usa o fallback específico do personagem (se houver).
  function drawCharBombArt(cx, cy, r, ch, flashing) {
    const fx = charBombFx(ch);
    if (!fx) return false;
    if (charFxReady(ch, 'bomb')) {
      // Bomba própria (ex.: granada militar verde do Lançador) com pavio
      // aceso; a piscada final vira um clarão claro por cima da arte.
      const img = charFxArt.get(ch + ':bomb');
      const scale = r / fx.radius;
      const dx = cx - fx.center[0] * scale;
      const dy = cy - fx.center[1] * scale;
      ctx.drawImage(img, dx, dy, 128 * scale, 128 * scale);
      const sx = dx + fx.fuseTip[0] * scale;
      const sy = dy + fx.fuseTip[1] * scale;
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
      return true;
    }
    const fallback = CUSTOM_BOMB_FALLBACK[charInfo(ch).id];
    if (fallback) {
      fallback(cx, cy, r, flashing);
      return true;
    }
    return false;
  }
  function drawBombBody(cx, cy, r, ch, flashing, now, shadowY) {
    if (shadowY !== null) {
      const airborne = shadowY != null;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx, airborne ? shadowY : cy + 15, airborne ? 11 : 14, airborne ? 4 : 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bomba própria (bomb.kind === 'custom' no manifesto): arte do personagem
    // + pavio aceso em código; sem arte carregada cai no fallback específico
    // (se houver) ou na bomba padrão lá embaixo.
    if (drawCharBombArt(cx, cy, r, ch, flashing)) return;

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
