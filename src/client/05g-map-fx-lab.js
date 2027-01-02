  // =========================================================================
  // FX do mapa — Laboratório Abandonado (fx.lab)
  // O fundo (match-ultrawide/portrait.jpg) é só o EXTERIOR da geleira (neve,
  // paredões de gelo, fendas, pinheiros, aurora, instalações externas). Todo
  // o laboratório é desenhado aqui no #mapFx, ANCORADO no retângulo real de
  // #arena: o salão principal tem exatamente o tamanho do tabuleiro 15×13
  // (sem sobra) e a ala leste (criogenia, corredor, robótica e porta) fica
  // ao lado (paisagem) ou acima/abaixo (retrato), com geometria em unidades
  // do tabuleiro (720×624; 1 casa = 48) vinda de shared/maps.js → fx.lab.
  //  - sempre animado: aurora/neblina/balizas no exterior, neve leve e
  //    riscos de vento fora do laboratório, bolhas nas cápsulas, criatura do
  //    Experimento A, setas/cano do corredor, braço robótico, monitor com
  //    osciloscópio, engrenagens, núcleo do Projeto Ícaro e faíscas;
  //  - luzes próprias das salas fechadas + feixes que entram pela porta
  //    leste (atravessam a arena via #arenaFront) + poça de luz na neve —
  //    tudo some quando a energia cai / a porta fecha;
  //  - folhas da porta blindada fechando de cima/baixo conforme doorOpen;
  //  - véus de escuridão: exterior ~0,52 e interior do laboratório ~0,82
  //    (a arena fica opaca = 1,0 no recorte de visão de 2 casas);
  //  - nevasca: véu direcional + riscos/granizo recortados FORA de todo o
  //    laboratório (salão/arena, corredor, criogenia e robótica ficam
  //    limpos, sem neve por cima do tabuleiro).
  // O estado contínuo vem de labLocalState(now): phase, darkness 0..1,
  // doorOpen 1..0 e blizzard 0..1 (cronograma do servidor interpolado pelo
  // relógio local entre snapshots de 20 Hz).
  // =========================================================================
  const LAB_IDLE_STATE = Object.freeze({ phase: 'idle', darkness: 0, doorOpen: 1, blizzard: 0, arriving: 0 });
  const LAB_FONT = '"Segoe UI", Arial, sans-serif';
  const LAB_CRYO_NUMS = ['01', '02', '03', '04', '05', '06'];
  // Balizas das torres externas pintadas na arte da geleira (px da arte):
  // [x, y, r, g, b] — usadas só para o pulso de luz animado sobre a arte.
  const LAB_BEACONS = {
    wide: { art: [2048, 864], pts: [[246, 132, 255, 110, 104], [1836, 152, 104, 226, 255]] },
    portrait: { art: [1080, 1920], pts: [[176, 160, 255, 110, 104], [906, 886, 104, 226, 255]] },
  };

  // Visão do laboratório no quadro: retângulo REAL de #arena (CSS px) +
  // escala para unidades do tabuleiro (720×624). Devolve null sem medição.
  // A geometria da ala leste é ADAPTATIVA: o salão (0..bw, 0..bh) continua
  // exatamente sobre a arena; só a ala (salas, porta, feixes e poça) é
  // comprimida para caber no espaço livre da tela:
  //  - paisagem: ala à direita comprimida em X (kx) até a borda da viewport;
  //  - retrato: corredor/robótica/porta/poça abaixo do salão comprimidos em
  //    Y (ky) para caberem antes dos controles de toque, e a poça deslocada
  //    para dentro da largura do tabuleiro (sem corte na borda direita).
  let labGeoCache = null;
  function labView(lab) {
    const portrait = vh > vw;
    const src = portrait ? lab.portrait : lab.wide;
    if (!src || typeof src !== 'object') return null;
    const rect = arenaRectCache || (typeof arenaRect === 'function' ? arenaRect() : null);
    if (!rect || !(rect.width > 2) || !(rect.height > 2)) return null;
    const bw = Array.isArray(lab.board) && lab.board[0] > 0 ? lab.board[0] : 720;
    const bh = Array.isArray(lab.board) && lab.board[1] > 0 ? lab.board[1] : 624;
    const key = [vw, vh, rect.left, rect.top, rect.width, rect.height, portrait ? 'p' : 'w'].join('|');
    if (labGeoCache && labGeoCache.key === key && labGeoCache.src === src && labGeoCache.lab === lab) {
      return labGeoCache.view;
    }
    const ux = rect.width / bw, uy = rect.height / bh;
    const rectRight = rect.left + rect.width;
    const rectBottom = rect.top + rect.height;
    const srcRooms = Array.isArray(src.rooms) ? src.rooms : [];
    const srcDoor = src.door && typeof src.door === 'object' ? src.door : null;
    const srcPool = src.pool && typeof src.pool === 'object' ? src.pool : null;
    const srcShafts = Array.isArray(src.shafts) ? src.shafts : [];
    // Limites da geometria original em unidades do tabuleiro.
    let maxX = bw + 40, minY = 0, maxY = bh + 20;
    const touchGeom = (x, y) => {
      if (Number.isFinite(x)) maxX = Math.max(maxX, x + 8);
      if (Number.isFinite(y)) { minY = Math.min(minY, y - 8); maxY = Math.max(maxY, y + 8); }
    };
    for (let i = 0; i < srcRooms.length; i++) {
      const r = srcRooms[i].rect;
      if (!Array.isArray(r)) continue;
      maxX = Math.max(maxX, r[0] + r[2] + 9);
      minY = Math.min(minY, r[1] - 9);
      maxY = Math.max(maxY, r[1] + r[3] + 9);
    }
    if (srcDoor) touchGeom(srcDoor.x + srcDoor.w * 0.5 + 48, srcDoor.y + srcDoor.h * 0.5);
    if (srcPool) { maxX = Math.max(maxX, srcPool.x + srcPool.rx * 1.05 + 4); maxY = Math.max(maxY, srcPool.y + srcPool.ry * 1.05 + 4); }
    for (let i = 0; i < srcShafts.length; i++) {
      const pts = srcShafts[i] && srcShafts[i].pts;
      if (!Array.isArray(pts)) continue;
      for (let j = 0; j < pts.length; j++) touchGeom(pts[j][0], pts[j][1]);
    }
    // Fatores adaptativos (1 = geometria original intocada).
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let kx = 1, ky = 1;
    if (!portrait) {
      const availPx = Math.max(0, vw - rectRight - 2);
      const needUnits = Math.max(1, maxX - bw);
      kx = clamp((availPx / ux) / needUnits, 0.4, 1);
    } else {
      let availBelowPx = Math.max(20, vh - rectBottom - 10);
      try {
        const tc = typeof $ === 'function' ? $('touchControls') : null;
        if (tc) {
          const ts = getComputedStyle(tc);
          if (ts.display !== 'none' && ts.position !== 'absolute') {
            const tr = tc.getBoundingClientRect();
            if (tr.height > 0 && tr.top > rectBottom) availBelowPx = Math.min(availBelowPx, tr.top - rectBottom - 6);
          }
        }
      } catch (_) { /* ambiente sem DOM */ }
      const belowUnits = Math.max(1, maxY - bh);
      ky = clamp((Math.max(0, availBelowPx) / uy) / belowUnits, 0.32, 1);
    }
    const ax = (x) => (x <= bw ? x : bw + (x - bw) * kx);
    const ay = (y) => (y <= bh ? y : bh + (y - bh) * ky);
    const clampPoolX = (pool) => {
      const rx = Number(pool.rx) || 0;
      const lim = bw - 4 - rx * 1.05;
      if (Number.isFinite(Number(pool.x)) && lim > 0 && Number(pool.x) > lim) pool.x = lim;
      return pool;
    };
    // No retrato a criogenia original fica ACIMA da arena — exatamente sob a
    // barra/HUD superior do celular. Quando não há esse espaço, ela é
    // desenhada ao lado da robótica, abaixo do corredor (mesma altura),
    // mantendo as três salas visíveis e longe do HUD e dos controles.
    const rawRoomRect = (id, fallback) => {
      for (let i = 0; i < srcRooms.length; i++) {
        if (srcRooms[i] && srcRooms[i].id === id && Array.isArray(srcRooms[i].rect)) return srcRooms[i].rect;
      }
      return fallback;
    };
    const rawCorr = rawRoomRect('corridor', [0, 644, 600, 88]);
    const rawRobot = rawRoomRect('robot', [0, 740, 300, 220]);
    let cryoSide = null;
    if (portrait && rawRobot[1] >= bh) {
      const sx = rawRobot[0] + rawRobot[2] + 12;
      const rightEdge = Math.max(rawCorr[0] + rawCorr[2], rawRobot[0] + rawRobot[2]);
      const sw = rightEdge - sx;
      if (sw >= 120) cryoSide = { x: sx, y: rawRobot[1], w: sw, h: rawRobot[3] };
    }
    const rooms = srcRooms.map((room) => {
      const r = Array.isArray(room.rect) ? room.rect : null;
      if (!r) return room;
      const out = Object.assign({}, room);
      if (portrait) {
        if (room.id === 'cryo' && r[1] < 0 && cryoSide) {
          const y = ay(cryoSide.y), y2 = ay(cryoSide.y + cryoSide.h);
          out.rect = [cryoSide.x, y, cryoSide.w, Math.max(0, y2 - y)];
        } else {
          const y = ay(r[1]), y2 = r[1] <= bh ? Math.min(r[1] + r[3], bh) : ay(r[1] + r[3]);
          out.rect = y >= bh || r[1] >= bh ? [r[0], y, r[2], Math.max(0, y2 - y)] : [r[0], r[1], r[2], r[3]];
        }
      } else {
        const x = ax(r[0]), x2 = ax(r[0] + r[2]);
        out.rect = [x, r[1], Math.max(0, x2 - x), r[3]];
      }
      return out;
    });
    let door = null;
    if (srcDoor) {
      door = Object.assign({}, srcDoor);
      if (portrait) {
        door.y = ay(srcDoor.y);
        door.h = Math.max(10, srcDoor.h * ky);
      } else {
        door.x = ax(srcDoor.x);
        door.w = Math.max(6, srcDoor.w * kx);
      }
    }
    const pool = srcPool ? clampPoolX(Object.assign({}, srcPool)) : null;
    if (pool) {
      if (portrait) {
        pool.y = ay(srcPool.y);
        pool.ry = Math.max(6, srcPool.ry * ky);
        // a poça cabe inteira na largura do tabuleiro (já ajustada em clampPoolX)
      } else {
        pool.x = ax(srcPool.x);
        pool.rx = Math.max(8, srcPool.rx * kx);
        pool.ry = srcPool.ry;
      }
    }
    const shafts = srcShafts.map((sh) => {
      if (!sh || !Array.isArray(sh.pts)) return sh;
      const out = Object.assign({}, sh);
      out.pts = sh.pts.map((pt) => (portrait ? [pt[0], ay(pt[1])] : [ax(pt[0]), pt[1]]));
      return out;
    });
    const g = Object.assign({}, src, { door, pool, shafts, rooms });
    const view = {
      lab, g, portrait, rect, bw, bh, ux, uy,
      ox: rect.left, oy: rect.top, w: rect.width, h: rect.height,
      art: Array.isArray(src.art) ? src.art : (portrait ? [1080, 1920] : [2048, 864]),
      rooms, wingKx: kx, wingKy: ky,
    };
    labGeoCache = { key, src, lab, view };
    return view;
  }
  function labSx(V, x) { return V.ox + x * V.ux; }
  function labSy(V, y) { return V.oy + y * V.uy; }

  // Caminho de retângulo arredondado (unidades do contexto atual).
  function labRR(g, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
    g.beginPath();
    g.moveTo(x + rr, y);
    g.lineTo(x + w - rr, y);
    g.arcTo(x + w, y, x + w, y + rr, rr);
    g.lineTo(x + w, y + h - rr);
    g.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    g.lineTo(x + rr, y + h);
    g.arcTo(x, y + h, x, y + h - rr, rr);
    g.lineTo(x, y + rr);
    g.arcTo(x, y, x + rr, y, rr);
    g.closePath();
  }

  function labRoomRect(V, id, fallback) {
    for (let i = 0; i < V.rooms.length; i++) {
      const r = V.rooms[i];
      if (r && r.id === id && Array.isArray(r.rect) && r.rect.length >= 4) return r.rect;
    }
    return fallback;
  }

  // Pegada do laboratório em unidades do tabuleiro (retângulos SEM
  // sobreposição: salão+moldura, criogenia, corredor+porta, robótica e vão).
  // Usada para recortar a nevasca FORA do laboratório e para o véu interno.
  function labFootprint(V) {
    const f = Math.max(4, Number(V.lab.frame) || 12);
    const bw = V.bw, bh = V.bh;
    const hall = [-f, -f, bw + f * 2, bh + f * 2];
    const cr = labRoomRect(V, 'corridor', V.portrait ? [0, bh + 20, 600, 88] : [bw + 20, 236, 214, 152]);
    const door = V.g.door || { x: V.portrait ? 600 : bw + 234, y: 312, w: 12, h: 84 };
    const dx1 = Math.max(cr[0] + cr[2], door.x + door.w * 0.5 + 4);
    if (V.portrait) {
      const cy = labRoomRect(V, 'cryo', [0, -188, 720, 168]);
      const rb = labRoomRect(V, 'robot', [0, 740, 300, 220]);
      const conn = [220, bh + f, 170, Math.max(0, cr[1] - (bh + f))];
      return [hall, cy, [cr[0], cr[1], dx1 - cr[0], cr[3]], rb, conn];
    }
    const cy = labRoomRect(V, 'cryo', [bw + 20, 0, 214, 228]);
    const rb = labRoomRect(V, 'robot', [bw + 20, 396, 214, 228]);
    const hallRight = hall[0] + hall[2];
    const cy0 = Math.min(cr[1], door.y - door.h * 0.5 - 8);
    const cy1 = Math.max(cr[1] + cr[3], door.y + door.h * 0.5 + 8);
    return [hall, cy, [hallRight, cy0, dx1 - hallRight, cy1 - cy0], rb];
  }

  // Executa `fn` com `c` recortado FORA de toda a pegada do laboratório
  // (evenodd): a nevasca só passa pelo exterior da geleira.
  function withLabOut(V, fn) {
    c.save();
    c.beginPath();
    c.rect(0, 0, vw, vh);
    const rects = labFootprint(V);
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const x = labSx(V, r[0]), y = labSy(V, r[1]);
      const w = r[2] * V.ux, h = r[3] * V.uy;
      if (w > 0 && h > 0) c.rect(x, y, w, h);
    }
    c.clip('evenodd');
    fn();
    c.restore();
  }
  // Posição em tela de uma baliza das torres externas (segue o cover da arte).
  function labBeaconPos(V, i) {
    const B = V.portrait ? LAB_BEACONS.portrait : LAB_BEACONS.wide;
    const pt = B.pts[i];
    if (!pt) return null;
    const rc = coverRect(V.portrait ? 9 / 16 : 2048 / 864);
    const sx = rc.w / B.art[0], sy = rc.h / B.art[1];
    return {
      x: rc.x + pt[0] * sx, y: rc.y + pt[1] * sy,
      rgb: [pt[2], pt[3], pt[4]], k: Math.max(0.6, rc.h / B.art[1]),
    };
  }

  // Exterior sempre vivo: aurora fria no terço superior + balizas piscando
  // nas torres de comunicação (aditivo). Em reduced-motion fica na pose fixa.
  function drawLabSky(V, t, frozen, storm) {
    const g = c;
    g.save();
    g.globalCompositeOperation = 'lighter';
    const bands = V.portrait
      ? [[0.30, 0.055, 0.46, 0.10, 46, 186, 190], [0.72, 0.035, 0.44, 0.085, 76, 132, 228], [0.50, 0.095, 0.40, 0.07, 62, 176, 198]]
      : [[0.16, 0.10, 0.24, 0.16, 46, 186, 190], [0.50, 0.055, 0.28, 0.14, 76, 132, 228], [0.84, 0.10, 0.22, 0.16, 62, 176, 198]];
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      const drift = frozen ? 0 : Math.sin(t * (0.11 + i * 0.035) + i * 1.7) * 0.045;
      const cx = (b[0] + drift) * vw;
      const cy = b[1] * vh + (frozen ? 0 : Math.sin(t * 0.17 + i * 2.1) * vh * 0.012);
      const rx = b[2] * vw, ry = Math.max(26, b[3] * vh);
      const a = (0.17 + 0.05 * storm) * (0.84 + 0.16 * (frozen ? 1 : Math.sin(t * 0.23 + i * 1.3)));
      g.save();
      g.translate(cx, cy);
      g.scale(rx / 100, ry / 100);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
      const col = b[4] + ', ' + b[5] + ', ' + b[6];
      grad.addColorStop(0, 'rgba(' + col + ', ' + a.toFixed(3) + ')');
      grad.addColorStop(0.55, 'rgba(' + col + ', ' + (a * 0.42).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(' + col + ', 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 100, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    for (let i = 0; i < 2; i++) {
      const p = labBeaconPos(V, i);
      if (!p || p.x < -80 || p.x > vw + 80 || p.y < -80 || p.y > vh + 80) continue;
      const ph = frozen ? 0.6 : 0.5 + 0.5 * Math.sin(t * (1.9 + i * 0.5) + i * 2.2);
      const a = 0.20 + 0.44 * ph * ph;
      const r = 44 * p.k * (0.85 + 0.3 * ph);
      const col = p.rgb[0] + ', ' + p.rgb[1] + ', ' + p.rgb[2];
      const grad = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      grad.addColorStop(0, 'rgba(' + col + ', ' + a.toFixed(3) + ')');
      grad.addColorStop(0.4, 'rgba(' + col + ', ' + (a * 0.4).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(' + col + ', 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  // Bancos de neblina deslizando devagar pelo exterior (source-over suave;
  // a nevasca aumenta um pouco a opacidade).
  function drawLabFog(V, t, frozen, storm) {
    const g = c;
    g.save();
    const banks = V.portrait
      ? [[0.50, 0.84, 0.70, 0.10, 0.022, 0], [0.28, 0.62, 0.52, 0.075, -0.015, 2.1], [0.76, 0.30, 0.50, 0.07, 0.012, 4.0]]
      : [[0.18, 0.82, 0.34, 0.13, 0.020, 0], [0.74, 0.86, 0.36, 0.12, -0.016, 2.1], [0.46, 0.14, 0.30, 0.10, 0.012, 4.0]];
    for (let i = 0; i < banks.length; i++) {
      const b = banks[i];
      const fx0 = b[0] + (frozen ? 0 : Math.sin(t * b[4] * 2.2 + b[5]) * 0.09);
      const a = (0.10 + 0.10 * storm) * (0.8 + 0.2 * Math.sin(t * 0.21 + b[5]));
      const cx = fx0 * vw, cy = b[1] * vh, rx = b[2] * vw, ry = Math.max(30, b[3] * vh);
      g.save();
      g.translate(cx, cy);
      g.scale(rx / 100, ry / 100);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
      grad.addColorStop(0, 'rgba(176, 210, 234, ' + a.toFixed(3) + ')');
      grad.addColorStop(0.6, 'rgba(164, 200, 228, ' + (a * 0.45).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(150, 190, 220, 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 100, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    g.restore();
  }

  // Fundação do laboratório na geleira (unidades do tabuleiro): manta escura
  // com sombra em volta do salão, aro de gelo, lajes da ala/salas e a
  // passarela metálica em frente à porta leste.
  function drawLabFoundation(V) {
    const f = Math.max(4, Number(V.lab.frame) || 12);
    const g = c;
    const bw = V.bw, bh = V.bh;
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.65)';
    g.shadowBlur = 26;
    g.shadowOffsetY = 8;
    g.fillStyle = 'rgba(10, 22, 36, 0.92)';
    labRR(g, -f - 12, -f - 12, bw + f * 2 + 24, bh + f * 2 + 24, 22);
    g.fill();
    g.shadowColor = 'transparent';
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
    g.strokeStyle = 'rgba(170, 214, 240, 0.30)';
    g.lineWidth = 3;
    labRR(g, -f - 13.5, -f - 13.5, bw + f * 2 + 27, bh + f * 2 + 27, 23);
    g.stroke();
    g.strokeStyle = 'rgba(196, 232, 250, 0.16)';
    g.lineWidth = 1.4;
    labRR(g, -f - 19, -f - 19, bw + f * 2 + 38, bh + f * 2 + 38, 28);
    g.stroke();
    // lajes sob as salas (ala única na paisagem; salas soltas no retrato)
    const slabs = [];
    if (V.portrait) {
      for (let i = 0; i < V.rooms.length; i++) {
        const r = V.rooms[i].rect;
        slabs.push([r[0] - 5, r[1] - 5, r[2] + 10, r[3] + 10]);
      }
    } else {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < V.rooms.length; i++) {
        const r = V.rooms[i].rect;
        x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]);
        x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]);
      }
      if (x1 > x0) slabs.push([x0 - 7, y0 - 7, x1 - x0 + 14, y1 - y0 + 14]);
    }
    for (let i = 0; i < slabs.length; i++) {
      const s = slabs[i];
      g.fillStyle = 'rgba(9, 20, 33, 0.92)';
      g.fillRect(s[0], s[1], s[2], s[3]);
      g.strokeStyle = 'rgba(150, 192, 220, 0.22)';
      g.lineWidth = 1.5;
      g.strokeRect(s[0] + 0.75, s[1] + 0.75, s[2] - 1.5, s[3] - 1.5);
    }
    // passarela em frente à porta + rastro na neve até a poça de luz
    const door = V.g.door;
    const pool = V.g.pool;
    if (door) {
      if (V.portrait) {
        const px = door.x + door.w * 0.5 + 1, py = door.y - 26;
        g.fillStyle = 'rgba(30, 50, 68, 0.88)';
        labRR(g, px, py, 34, 52, 4); g.fill();
        g.strokeStyle = 'rgba(160, 198, 224, 0.30)'; g.lineWidth = 1.4; g.stroke();
        g.fillStyle = 'rgba(8, 16, 26, 0.7)';
        for (let k = 0; k < 4; k++) g.fillRect(px + 5 + k * 7, py + 4, 2.2, 44);
      } else {
        const px = door.x + door.w * 0.5 + 1, py = door.y - 32;
        g.fillStyle = 'rgba(30, 50, 68, 0.88)';
        labRR(g, px, py, 46, 64, 5); g.fill();
        g.strokeStyle = 'rgba(160, 198, 224, 0.30)'; g.lineWidth = 1.4; g.stroke();
        g.fillStyle = 'rgba(8, 16, 26, 0.7)';
        for (let k = 0; k < 5; k++) g.fillRect(px + 6 + k * 8, py + 5, 2.4, 54);
      }
    }
    if (pool) {
      g.save();
      g.strokeStyle = 'rgba(150, 196, 224, 0.5)';
      g.lineWidth = 2.2;
      g.setLineDash([7, 6]);
      g.beginPath();
      if (V.portrait) {
        g.moveTo(pool.x - 34, pool.y - 44);
        g.quadraticCurveTo(pool.x + 4, pool.y - 30, pool.x + 10, pool.y);
      } else {
        g.moveTo(pool.x - 40, pool.y - 20);
        g.quadraticCurveTo(pool.x + 12, pool.y - 12, pool.x + 28, pool.y + 22);
      }
      g.stroke();
      g.restore();
    }
    g.restore();
  }
  // Moldura do salão principal: aro de aço ao redor do tabuleiro; o vão
  // interno é EXATAMENTE o retângulo da arena (0,0,bw,bh) — nada de salão
  // maior que a arena. Rebites, biséis, faixas âmbar e neve no topo do aro.
  function drawLabHallFrame(V) {
    const f = Math.max(4, Number(V.lab.frame) || 12);
    const bw = V.bw, bh = V.bh;
    const g = c;
    g.save();
    g.beginPath();
    g.rect(-f - 2, -f - 2, bw + f * 2 + 4, bh + f * 2 + 4);
    g.rect(0, 0, bw, bh);
    const grad = g.createLinearGradient(0, -f, 0, bh + f);
    grad.addColorStop(0, '#3a5670');
    grad.addColorStop(0.12, '#243c54');
    grad.addColorStop(0.5, '#1b2e44');
    grad.addColorStop(0.88, '#22384e');
    grad.addColorStop(1, '#132234');
    g.fillStyle = grad;
    g.fill('evenodd');
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(150, 190, 220, 0.55)';
    g.lineWidth = 1.8;
    g.strokeRect(-f - 1, -f - 1, bw + f * 2 + 2, bh + f * 2 + 2);
    g.strokeStyle = 'rgba(6, 12, 20, 0.85)';
    g.lineWidth = 2.2;
    g.strokeRect(-0.6, -0.6, bw + 1.2, bh + 1.2);
    g.strokeStyle = 'rgba(120, 168, 200, 0.35)';
    g.lineWidth = 1.1;
    g.strokeRect(1.6, 1.6, bw - 3.2, bh - 3.2);
    // luz fria refletida na borda interna (canto superior esquerdo)
    g.strokeStyle = 'rgba(176, 222, 248, 0.30)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(2, bh - 2); g.lineTo(2, 2); g.lineTo(bw - 2, 2);
    g.stroke();
    // rebites ao longo do aro
    g.fillStyle = 'rgba(140, 178, 208, 0.55)';
    const mid = f * 0.5;
    for (let x = 24; x < bw; x += 48) {
      g.beginPath(); g.arc(x, -mid, 1.7, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(x, bh + mid, 1.7, 0, Math.PI * 2); g.fill();
    }
    for (let y = 24; y < bh; y += 48) {
      g.beginPath(); g.arc(-mid, y, 1.7, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(bw + mid, y, 1.7, 0, Math.PI * 2); g.fill();
    }
    // neve acumulada no topo do aro (borda externa ondulada)
    g.strokeStyle = 'rgba(214, 238, 252, 0.55)';
    g.lineWidth = 3.2;
    g.lineCap = 'round';
    g.beginPath();
    for (let x = -f; x <= bw + f; x += 16) {
      const yy = -f - 2 + Math.sin(x * 0.05) * 1.2 + Math.sin(x * 0.017 + 1.3) * 1.6;
      if (x === -f) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
    // faixas âmbar apagadas nas laterais
    g.fillStyle = 'rgba(214, 166, 74, 0.55)';
    for (let y = 30; y < bh - 40; y += 96) {
      g.fillRect(-f + 2, y, 3, 18);
      g.fillRect(bw + f - 5, y, 3, 18);
    }
    g.restore();
  }

  // Vão de ligação salão e corredor (aberto sobre a moldura; some dentro do
  // corredor porque as salas são desenhadas depois).
  function drawLabConnector(V) {
    const f = Math.max(4, Number(V.lab.frame) || 12);
    const g = c;
    g.save();
    if (V.portrait) {
      const cr = labRoomRect(V, 'corridor', [0, 644, 600, 88]);
      const x0 = 220, x1 = 390, y0 = V.bh, y1 = cr[1];
      g.fillStyle = '#0d1a28';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      const gr = g.createLinearGradient(0, y0, 0, y1);
      gr.addColorStop(0, 'rgba(255, 214, 150, 0.30)');
      gr.addColorStop(1, 'rgba(255, 214, 150, 0.10)');
      g.fillStyle = gr;
      g.fillRect(x0 + 2, y0, x1 - x0 - 4, y1 - y0);
      g.fillStyle = 'rgba(190, 226, 246, 0.45)';
      g.fillRect(x0, y0, 3, y1 - y0);
      g.fillRect(x1 - 3, y0, 3, y1 - y0);
    } else {
      // Vão aberto de ponta a ponta na parede leste do salão, na altura do
      // corredor: a moldura do salão some nesse trecho e o corredor emenda
      // direto no tabuleiro, sem parede entre os dois.
      const cr = labRoomRect(V, 'corridor', [740, 236, 214, 152]);
      const x0 = V.bw - 1, x1 = cr[0];
      const y0 = cr[1], y1 = cr[1] + cr[3];
      const w = x1 - x0, h = y1 - y0;
      const bg = g.createLinearGradient(0, y0, 0, y1);
      bg.addColorStop(0, '#1c2836');
      bg.addColorStop(1, '#232d38');
      g.fillStyle = bg;
      g.fillRect(x0, y0, w, h);
      // piso metálico do corredor continua para dentro do vão
      const floorY = y0 + h * 0.66;
      g.fillStyle = 'rgba(44, 52, 60, 0.75)';
      g.fillRect(x0, floorY, w, y1 - floorY);
      g.fillStyle = 'rgba(255, 214, 150, 0.20)';
      g.fillRect(x0, floorY, w, 1.4);
      g.strokeStyle = 'rgba(10, 16, 24, 0.55)';
      g.lineWidth = 1.1;
      for (let x = x0 + 10; x < x1 + 8; x += 26) {
        g.beginPath(); g.moveTo(x, floorY + 2); g.lineTo(x - 7, y1 - 1); g.stroke();
      }
      // cano do teto do corredor atravessa o vão
      const py = y0 + 10;
      g.strokeStyle = 'rgba(104, 138, 164, 0.85)';
      g.lineWidth = 3.2;
      g.beginPath(); g.moveTo(x0, py); g.lineTo(x1, py); g.stroke();
      g.strokeStyle = 'rgba(180, 214, 236, 0.35)';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(x0, py - 1); g.lineTo(x1, py - 1); g.stroke();
      // contorno do vão (topo/base) emendando na moldura do corredor
      g.strokeStyle = 'rgba(4, 10, 18, 0.7)';
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(x0, y0); g.lineTo(x1, y0);
      g.moveTo(x0, y1); g.lineTo(x1, y1);
      g.stroke();
      g.strokeStyle = 'rgba(255, 214, 150, 0.45)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x0, y0 + 2); g.lineTo(x1, y0 + 2);
      g.moveTo(x0, y1 - 2); g.lineTo(x1, y1 - 2);
      g.stroke();
    }
    g.restore();
  }

  // Casca de sala (parede de fundo em gradiente + moldura interna).
  function labRoomShell(g, x, y, w, h, top, bottom, edge) {
    g.save();
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, top);
    gr.addColorStop(1, bottom);
    g.fillStyle = gr;
    labRR(g, x, y, w, h, 5);
    g.fill();
    g.strokeStyle = 'rgba(4, 10, 18, 0.7)';
    g.lineWidth = 1.6;
    g.stroke();
    g.strokeStyle = edge || 'rgba(150, 196, 224, 0.42)';
    g.lineWidth = 1.5;
    labRR(g, x + 2, y + 2, w - 4, h - 4, 4);
    g.stroke();
    g.restore();
  }

  // Cápsula criogênica vertical (x,y = canto sup. esq.; w×h = casulo).
  // `idx` 0..5; a cápsula 03 (idx 2) está ABERTA: casulo escuro, vidro
  // estilhaçado, névoa fria e luz âmbar, sem clone e sem bolhas.
  function drawLabCapsule(g, x, y, w, h, idx, t, frozen, light) {
    const open = idx === 2;
    const cx = x + w * 0.5;
    const capH = Math.max(3.4, h * 0.11);
    const gy0 = y + capH, gy1 = y + h - capH;
    const r = w * 0.5;
    const puls = frozen ? 0.85 : 0.78 + 0.22 * Math.sin(t * (1.3 + idx * 0.21) + idx * 1.37);
    g.save();
    if (!open) {
      // halo da cápsula (aditivo)
      g.save();
      g.globalCompositeOperation = 'lighter';
      const hcy = (gy0 + gy1) * 0.5;
      const hg = g.createRadialGradient(cx, hcy, 0, cx, hcy, Math.max(w, h) * 0.62);
      hg.addColorStop(0, 'rgba(84, 214, 246, ' + (0.30 * puls).toFixed(3) + ')');
      hg.addColorStop(1, 'rgba(84, 214, 246, 0)');
      g.fillStyle = hg;
      g.beginPath();
      g.arc(cx, hcy, Math.max(w, h) * 0.62, 0, Math.PI * 2);
      g.fill();
      g.restore();
      // vidro
      const vg = g.createLinearGradient(x, 0, x + w, 0);
      vg.addColorStop(0, 'rgba(22, 78, 106, 0.95)');
      vg.addColorStop(0.35, 'rgba(74, 176, 212, 0.92)');
      vg.addColorStop(0.62, 'rgba(120, 214, 240, 0.90)');
      vg.addColorStop(1, 'rgba(20, 68, 96, 0.95)');
      g.fillStyle = vg;
      labRR(g, x, gy0, w, gy1 - gy0, r * 0.72);
      g.fill();
      // clone adormecido (silhueta)
      const py = gy0 + (gy1 - gy0) * 0.52;
      g.fillStyle = 'rgba(8, 40, 62, 0.62)';
      g.beginPath();
      g.ellipse(cx, py + w * 0.28, w * 0.24, w * 0.30, 0, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.arc(cx, py - w * 0.10, w * 0.15, 0, Math.PI * 2);
      g.fill();
      // bolhas subindo
      if (!frozen) {
        const nb = light ? 2 : 3;
        g.fillStyle = 'rgba(214, 246, 255, 0.72)';
        for (let b = 0; b < nb; b++) {
          const sp = 0.34 + ((idx * 7 + b * 3) % 5) * 0.055;
          const ph = ((t * sp + idx * 0.37 + b * 0.41) % 1);
          const bx = cx + Math.sin(ph * 6.28 + idx + b) * w * 0.17;
          const by = gy1 - 3 - ph * (gy1 - gy0 - 6);
          g.beginPath();
          g.arc(bx, by, Math.max(0.8, w * (0.045 + b * 0.012)), 0, Math.PI * 2);
          g.fill();
        }
      }
      // reflexo vertical do vidro
      g.fillStyle = 'rgba(236, 252, 255, 0.34)';
      labRR(g, x + w * 0.16, gy0 + 4, Math.max(1.2, w * 0.10), (gy1 - gy0) * 0.52, w * 0.05);
      g.fill();
    } else {
      // cápsula 03 aberta: casulo vazio/escuro com cacos de vidro e névoa
      g.fillStyle = 'rgba(5, 14, 24, 0.96)';
      labRR(g, x, gy0, w, gy1 - gy0, r * 0.72);
      g.fill();
      g.strokeStyle = 'rgba(150, 200, 228, 0.45)';
      g.lineWidth = 1.3;
      g.stroke();
      g.fillStyle = 'rgba(130, 204, 236, 0.55)';
      const sh = Math.max(3.5, w * 0.2);
      g.beginPath();
      g.moveTo(x + 1, gy0 + r * 0.5); g.lineTo(x + 1 + sh, gy0 + sh * 0.8); g.lineTo(x + 1.5, gy0 + r + sh); g.closePath(); g.fill();
      g.beginPath();
      g.moveTo(x + w - 1, gy1 - r - sh); g.lineTo(x + w - 1 - sh, gy1 - sh * 0.8); g.lineTo(x + w - 1, gy1 - r * 0.5); g.closePath(); g.fill();
      g.beginPath();
      g.moveTo(x + w * 0.3, gy0 + 1); g.lineTo(x + w * 0.62, gy0 + 1); g.lineTo(x + w * 0.45, gy0 + sh); g.closePath(); g.fill();
      if (!frozen) {
        g.save();
        g.globalCompositeOperation = 'lighter';
        const nm = light ? 1 : 2;
        for (let m = 0; m < nm; m++) {
          const ph = ((t * 0.22 + m * 0.5) % 1);
          const my = gy1 - ph * (gy1 - gy0) * 0.9;
          g.fillStyle = 'rgba(190, 230, 250, ' + (0.16 * (1 - ph) * (0.6 + 0.4 * Math.sin(ph * 9))).toFixed(3) + ')';
          g.beginPath();
          g.ellipse(cx + Math.sin(ph * 5 + m) * w * 0.18, my, w * 0.42 * (0.6 + ph), Math.max(1.4, h * 0.05), 0, 0, Math.PI * 2);
          g.fill();
        }
        g.restore();
      }
    }
    // tampas metálicas (topo e base)
    const capGrad = g.createLinearGradient(x, 0, x + w, 0);
    capGrad.addColorStop(0, '#31465c'); capGrad.addColorStop(0.5, '#6c8ba4'); capGrad.addColorStop(1, '#24384c');
    g.fillStyle = capGrad;
    labRR(g, x - 1.5, y, w + 3, capH, Math.min(2.4, capH * 0.5)); g.fill();
    labRR(g, x - 1.5, y + h - capH, w + 3, capH, Math.min(2.4, capH * 0.5)); g.fill();
    // luz de status na tampa (pisca devagar; âmbar na 03)
    const on = open
      ? (frozen ? 0.85 : 0.45 + 0.55 * Math.abs(Math.sin(t * 2.2 + idx)))
      : (frozen ? 0.9 : 0.55 + 0.45 * Math.sin(t * 1.4 + idx * 1.1));
    g.fillStyle = open ? 'rgba(255, 176, 72, ' + on.toFixed(3) + ')' : 'rgba(120, 232, 255, ' + on.toFixed(3) + ')';
    g.beginPath();
    g.arc(cx, y + capH * 0.5, Math.max(1.1, capH * 0.26), 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  // Tanque do Experimento A (criatura pulsante no fluido esverdeado, com
  // tentáculos ondulando e bolhas). `tall` = tanque vertical (retrato).
  function drawLabExpA(g, x, y, w, h, t, frozen, light, tall) {
    const cx = x + w * 0.5, cy = y + h * 0.5;
    const rad = Math.min(6, h * 0.3);
    g.save();
    const bg = g.createLinearGradient(0, y, 0, y + h);
    bg.addColorStop(0, 'rgba(10, 38, 40, 0.96)');
    bg.addColorStop(1, 'rgba(14, 58, 52, 0.96)');
    g.fillStyle = bg;
    labRR(g, x, y, w, h, rad); g.fill();
    g.save();
    labRR(g, x + 1, y + 1, w - 2, h - 2, Math.max(1, rad - 1)); g.clip();
    const fluidY = y + h * 0.24;
    const fl = g.createLinearGradient(0, fluidY, 0, y + h);
    fl.addColorStop(0, 'rgba(52, 184, 152, 0.62)');
    fl.addColorStop(1, 'rgba(16, 92, 84, 0.78)');
    g.fillStyle = fl;
    g.fillRect(x, fluidY, w, h);
    if (!frozen) {
      g.fillStyle = 'rgba(150, 240, 214, 0.25)';
      g.fillRect(x, fluidY + Math.sin(t * 2.1) * 2.2, w, 2);
    }
    // criatura (Experimento A): massa pulsante com tentáculos
    const bx = cx, by = cy + h * 0.08;
    const pr = Math.min(w, h) * 0.22 * (frozen ? 1 : 1 + 0.07 * Math.sin(t * 1.6));
    g.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      const a = (frozen ? 0 : Math.sin(t * 1.1 + k * 2.1) * 0.35) + (k - 1) * 0.75 + Math.PI * 0.5;
      const tx = bx + Math.cos(a) * pr * 2.0, ty = by + Math.sin(a) * pr * 2.0 + h * 0.10;
      g.strokeStyle = 'rgba(32, 128, 104, 0.85)';
      g.lineWidth = Math.max(1.8, pr * 0.42);
      g.beginPath();
      g.moveTo(bx, by);
      g.quadraticCurveTo((bx + tx) * 0.5 + Math.sin(t * 1.7 + k) * 4, (by + ty) * 0.5, tx, ty);
      g.stroke();
    }
    g.fillStyle = 'rgba(70, 216, 168, 0.88)';
    g.beginPath(); g.ellipse(bx, by, pr * 1.25, pr * 0.95, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(18, 86, 72, 0.9)';
    g.beginPath(); g.ellipse(bx - pr * 0.25, by + pr * 0.1, pr * 0.5, pr * 0.42, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(190, 255, 230, 0.9)';
    g.beginPath(); g.arc(bx - pr * 0.42, by - pr * 0.05, Math.max(0.8, pr * 0.14), 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(bx + pr * 0.16, by - pr * 0.1, Math.max(0.8, pr * 0.14), 0, Math.PI * 2); g.fill();
    // bolhas subindo
    if (!frozen) {
      const nb = light ? 3 : 5;
      g.fillStyle = 'rgba(198, 250, 234, 0.75)';
      for (let b = 0; b < nb; b++) {
        const ph = (t * (0.42 + b * 0.07) + b * 0.29) % 1;
        const px = x + w * (0.14 + 0.72 * rand01(b * 3.7 + 1.1)) + Math.sin(ph * 6.3 + b) * 3;
        const pyy = y + h - 3 - ph * (h - 8);
        g.beginPath();
        g.arc(px, pyy, Math.max(0.8, h * 0.028 + (b % 2) * 0.7), 0, Math.PI * 2);
        g.fill();
      }
    }
    // reflexo do vidro
    g.fillStyle = 'rgba(220, 250, 244, 0.16)';
    labRR(g, x + w * 0.08, y + 4, Math.max(1.8, w * 0.08), h * 0.55, 2); g.fill();
    g.restore();
    // moldura do tanque
    g.strokeStyle = 'rgba(112, 230, 196, 0.66)';
    g.lineWidth = 1.6;
    labRR(g, x + 0.8, y + 0.8, w - 1.6, h - 1.6, Math.max(1, rad - 0.4)); g.stroke();
    // placa com o nome
    const lh = Math.max(8.5, h * 0.2);
    g.fillStyle = 'rgba(8, 20, 24, 0.86)';
    labRR(g, x + w * 0.16, y + h * 0.72, w * 0.68, lh, 2.5); g.fill();
    g.fillStyle = '#9ff0d2';
    g.font = 'bold ' + (tall ? 9.5 : 8) + 'px ' + LAB_FONT;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(tall ? 'EXPERIMENTO A' : 'EXP. A', cx, y + h * 0.72 + lh * 0.5 + 0.5);
    g.restore();
  }

  // Sala de criogenia (04): 6 cápsulas numeradas 01–06 (03 aberta) + o
  // tanque do Experimento A. Horizontal no retrato (6 em fileira + tanque à
  // esquerda); vertical na paisagem (2 colunas × 3 fileiras + tanque na base).
  function drawLabCryo(rect, t, frozen, light) {
    const g = c;
    const rx = rect[0], ry = rect[1], rw = rect[2], rh = rect[3];
    const horiz = rw / rh > 2.2;
    labRoomShell(g, rx, ry, rw, rh, '#0b2233', '#0f3347', 'rgba(104, 212, 244, 0.50)');
    g.save();
    g.beginPath(); g.rect(rx, ry, rw, rh); g.clip();
    const floorH = horiz ? rh * 0.20 : rh * 0.15;
    g.fillStyle = 'rgba(20, 74, 98, 0.55)';
    g.fillRect(rx, ry + rh - floorH, rw, floorH);
    g.fillStyle = 'rgba(120, 220, 248, 0.22)';
    g.fillRect(rx, ry + rh - floorH, rw, 1.2);
    g.strokeStyle = 'rgba(110, 196, 226, 0.10)';
    g.lineWidth = 1;
    for (let x = rx + 26; x < rx + rw - 6; x += 34) {
      g.beginPath(); g.moveTo(x, ry + 2); g.lineTo(x, ry + rh - floorH); g.stroke();
    }
    // cano de refrigeração no topo
    g.strokeStyle = 'rgba(116, 160, 190, 0.55)';
    g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(rx + 4, ry + 5.5); g.lineTo(rx + rw - 4, ry + 5.5); g.stroke();
    g.strokeStyle = 'rgba(188, 226, 246, 0.32)';
    g.lineWidth = 0.9;
    g.beginPath(); g.moveTo(rx + 4, ry + 4.4); g.lineTo(rx + rw - 4, ry + 4.4); g.stroke();
    if (horiz) {
      const tankW = Math.min(136, rw * 0.19);
      const areaX = rx + tankW + 10;
      const areaW = rw - tankW - 16;
      const slot = areaW / 6;
      const capW = Math.max(12, slot * 0.62);
      const capH = Math.max(26, rh * 0.62);
      const capY = ry + Math.max(24, rh * 0.17);
      for (let i = 0; i < 6; i++) {
        const cxSlot = areaX + slot * (i + 0.5);
        drawLabCapsule(g, cxSlot - capW * 0.5, capY, capW, capH, i, t, frozen, light);
        const open = i === 2;
        const pw = Math.max(20, slot * 0.36), phh = 13;
        g.fillStyle = open ? 'rgba(24, 18, 10, 0.88)' : 'rgba(8, 26, 40, 0.86)';
        labRR(g, cxSlot - pw * 0.5, capY + capH + 5, pw, phh, 2.2); g.fill();
        g.strokeStyle = open ? 'rgba(255, 186, 84, 0.8)' : 'rgba(120, 224, 250, 0.55)';
        g.lineWidth = 1;
        g.stroke();
        g.fillStyle = open ? '#ffc46a' : '#a8e6fa';
        g.font = 'bold 9px ' + LAB_FONT;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(LAB_CRYO_NUMS[i], cxSlot, capY + capH + 5 + phh * 0.5 + 0.5);
      }
      drawLabExpA(g, rx + 10, ry + 26, tankW - 16, rh - 52, t, frozen, light, true);
      g.fillStyle = 'rgba(164, 232, 252, 0.92)';
      g.font = 'bold 11px ' + LAB_FONT;
      g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillText('04 CRIOGENIA', rx + 10, ry + 6);
    } else {
      g.fillStyle = 'rgba(164, 232, 252, 0.92)';
      g.font = 'bold 10px ' + LAB_FONT;
      g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillText('04 CRIOGENIA', rx + 8, ry + 10);
      const baseH = rh * 0.19;
      const gridY = ry + 28;
      const gridH = rh - 28 - baseH - 4;
      const cellH = gridH / 3;
      const colW = (rw - 10) / 2;
      const capW = Math.min(20, colW * 0.34);
      const capH = Math.max(18, cellH * 0.74);
      for (let r = 0; r < 3; r++) {
        for (let col = 0; col < 2; col++) {
          const idx = r * 2 + col;
          const sx = rx + 5 + col * colW;
          const sy = gridY + r * cellH;
          const capX = sx + 5;
          drawLabCapsule(g, capX, sy + 1, capW, capH, idx, t, frozen, light);
          const open = idx === 2;
          g.textAlign = 'left'; g.textBaseline = 'middle';
          g.fillStyle = open ? '#ffc46a' : '#a8e6fa';
          g.font = 'bold 9px ' + LAB_FONT;
          g.fillText(LAB_CRYO_NUMS[idx], capX + capW + 6, sy + capH * 0.34);
          g.fillStyle = open ? 'rgba(255, 196, 106, 0.85)' : 'rgba(150, 204, 228, 0.62)';
          g.font = 'bold 6.5px ' + LAB_FONT;
          g.fillText(open ? 'ABERTA' : 'CRYO', capX + capW + 6, sy + capH * 0.62);
        }
      }
      drawLabExpA(g, rx + 8, ry + rh - baseH + 4, rw - 16, baseH - 9, t, frozen, light, false);
    }
    g.restore();
  }

  function drawLabCrate(g, x, y, w, h) {
    g.save();
    const gr = g.createLinearGradient(x, y, x, y + h);
    gr.addColorStop(0, '#3e5368'); gr.addColorStop(1, '#22344a');
    g.fillStyle = gr;
    labRR(g, x, y, w, h, 2); g.fill();
    g.strokeStyle = 'rgba(12, 22, 34, 0.9)'; g.lineWidth = 1.4; g.stroke();
    g.strokeStyle = 'rgba(126, 166, 196, 0.55)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(x + 2, y + h * 0.5); g.lineTo(x + w - 2, y + h * 0.5); g.stroke();
    g.beginPath(); g.moveTo(x + w * 0.28, y + 1); g.lineTo(x + w * 0.28, y + h - 1); g.stroke();
    g.beginPath(); g.moveTo(x + w * 0.72, y + 1); g.lineTo(x + w * 0.72, y + h - 1); g.stroke();
    g.fillStyle = 'rgba(226, 176, 62, 0.72)';
    g.fillRect(x + w * 0.38, y + h * 0.2, w * 0.24, h * 0.16);
    g.restore();
  }

  function drawLabBarrel(g, cx, baseY, r, h) {
    g.save();
    const gr = g.createLinearGradient(cx - r, 0, cx + r, 0);
    gr.addColorStop(0, '#263c52'); gr.addColorStop(0.45, '#587a98'); gr.addColorStop(1, '#1c2c40');
    g.fillStyle = gr;
    labRR(g, cx - r, baseY - h, r * 2, h, r * 0.42); g.fill();
    g.strokeStyle = 'rgba(10, 18, 28, 0.9)'; g.lineWidth = 1.3; g.stroke();
    g.fillStyle = 'rgba(10, 18, 28, 0.7)';
    g.fillRect(cx - r + 1, baseY - h * 0.68, r * 2 - 2, 1.6);
    g.fillRect(cx - r + 1, baseY - h * 0.28, r * 2 - 2, 1.6);
    g.fillStyle = 'rgba(230, 180, 70, 0.8)';
    g.fillRect(cx - r * 0.45, baseY - h * 0.5, r * 0.9, h * 0.2);
    g.restore();
  }

  // Corredor de acesso (02): piso metálico, cano com fluxo animado, setas
  // que correm para a direita (em direção à porta) e caixotes no início.
  function drawLabCorridor(rect, t, frozen, powerK) {
    const g = c;
    const rx = rect[0], ry = rect[1], rw = rect[2], rh = rect[3];
    labRoomShell(g, rx, ry, rw, rh, '#1c2836', '#232d38', 'rgba(255, 214, 150, 0.45)');
    g.save();
    g.beginPath(); g.rect(rx, ry, rw, rh); g.clip();
    const floorY = ry + rh * 0.66;
    g.fillStyle = 'rgba(44, 52, 60, 0.75)';
    g.fillRect(rx, floorY, rw, rh - (floorY - ry));
    g.fillStyle = 'rgba(255, 214, 150, 0.20)';
    g.fillRect(rx, floorY, rw, 1.4);
    g.strokeStyle = 'rgba(10, 16, 24, 0.55)';
    g.lineWidth = 1.1;
    for (let x = rx + 18; x < rx + rw - 6; x += 26) {
      g.beginPath(); g.moveTo(x, floorY + 2); g.lineTo(x - 7, ry + rh - 1); g.stroke();
    }
    // cano no teto + fluxo animado + juntas
    const py = ry + 10;
    g.strokeStyle = 'rgba(104, 138, 164, 0.85)';
    g.lineWidth = 3.2;
    g.beginPath(); g.moveTo(rx + 4, py); g.lineTo(rx + rw - 4, py); g.stroke();
    g.strokeStyle = 'rgba(180, 214, 236, 0.35)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(rx + 4, py - 1); g.lineTo(rx + rw - 4, py - 1); g.stroke();
    g.fillStyle = 'rgba(255, 226, 170, 0.75)';
    const flowSpan = 46;
    const flowOff = frozen ? 0 : (t * 26) % flowSpan;
    for (let x = rx + flowOff; x < rx + rw - 6; x += flowSpan) {
      const sx = Math.max(rx + 4, x);
      const sw = Math.min(12, rx + rw - 4 - sx);
      if (sw > 1) g.fillRect(sx, py - 1.7, sw, 3.4);
    }
    g.fillStyle = 'rgba(22, 34, 48, 0.9)';
    for (let x = rx + 22; x < rx + rw - 8; x += 48) g.fillRect(x, py - 3, 3, 6);
    // setas de fluxo no piso (correm para a direita, em direção à porta)
    const ay = ry + rh * 0.80;
    const span = 32;
    const off = frozen ? 0 : (t * 22) % span;
    for (let ax = rx + 8 + off; ax < rx + rw - 14; ax += span) {
      const near = Math.max(0, 1 - Math.max(0, (rx + rw) - ax) / 46);
      const pulse = frozen ? 0.8 : 0.55 + 0.45 * Math.sin(t * 3.1 - ax * 0.18);
      const a = Math.min(1, (0.28 + 0.55 * near + 0.3 * pulse * near) * (0.25 + 0.75 * powerK));
      g.strokeStyle = 'rgba(255, 208, 128, ' + a.toFixed(3) + ')';
      g.lineWidth = 2.4;
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath();
      g.moveTo(ax, ay - 5); g.lineTo(ax + 6, ay); g.lineTo(ax, ay + 5);
      g.stroke();
    }
    // caixotes e tambor no início do corredor
    const k = Math.min(1, rh / 120);
    const baseY = ry + rh - 8 * k;
    drawLabCrate(g, rx + 8, baseY - 22 * k, 24 * k, 22 * k);
    drawLabCrate(g, rx + 13, baseY - 36 * k, 17 * k, 14 * k);
    drawLabBarrel(g, rx + 43 * k + 4, baseY, 8.5 * k, 22 * k);
    // faixa de perigo junto à porta
    for (let i = 0; i < 5; i++) {
      g.fillStyle = i % 2 ? 'rgba(24, 30, 38, 0.9)' : 'rgba(226, 176, 62, 0.82)';
      const sx = rx + rw - 16 - (4 - i) * 3.2;
      g.beginPath();
      g.moveTo(sx, ry + rh - 9); g.lineTo(sx + 3.2, ry + rh - 9); g.lineTo(sx + 7.5, ry + rh - 1); g.lineTo(sx + 4.3, ry + rh - 1); g.closePath(); g.fill();
    }
    // rótulo
    g.fillStyle = 'rgba(255, 222, 168, 0.92)';
    g.font = 'bold ' + (rw >= 400 ? 13 : 10) + 'px ' + LAB_FONT;
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText('02 CORREDOR DE ACESSO', rx + 8, ry + 16);
    g.restore();
  }
  // Engrenagem simples (dentes em retângulos girados + aro + cubo).
  function drawLabGear(g, cx, cy, r, teeth, ang, col, hi) {
    g.save();
    g.translate(cx, cy);
    g.rotate(ang);
    g.fillStyle = col;
    g.strokeStyle = hi;
    g.lineWidth = 1;
    for (let i = 0; i < teeth; i++) {
      g.save();
      g.rotate((i / teeth) * Math.PI * 2);
      g.fillRect(r * 0.86, -r * 0.17, r * 0.28, r * 0.34);
      g.restore();
    }
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = 'rgba(8, 16, 26, 0.85)';
    g.beginPath(); g.arc(0, 0, r * 0.36, 0, Math.PI * 2); g.fill();
    g.fillStyle = hi;
    g.beginPath(); g.arc(0, 0, r * 0.15, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // Braço robótico articulado (ombro → cotovelo → punho → garras), com
  // juntas metálicas e LED âmbar no punho. `t` = 0 congela a pose.
  function drawLabArm(g, t, frozen) {
    const sw = frozen ? 0 : Math.sin(t * 0.8);
    const a1 = -1.22 + 0.26 * sw;
    const a2 = 0.95 + 0.34 * (frozen ? 0 : Math.sin(t * 0.8 + 1.05));
    const sx = 45, sy = 124;
    const ex = sx + Math.cos(a1) * 32, ey = sy + Math.sin(a1) * 32;
    const a3 = a1 + a2;
    const wx = ex + Math.cos(a3) * 28, wy = ey + Math.sin(a3) * 28;
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // pedestal
    g.fillStyle = '#263c52';
    labRR(g, 28, 138, 34, 12, 3); g.fill();
    g.fillStyle = '#3d5872';
    labRR(g, 35, 129, 20, 10, 2.5); g.fill();
    g.strokeStyle = 'rgba(10, 18, 28, 0.85)';
    g.lineWidth = 1.3;
    g.stroke();
    // braços (contorno escuro + corpo aço + brilho)
    const seg = (x0, y0, x1, y1, w) => {
      g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = w + 2.4;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      g.strokeStyle = '#7d98ae'; g.lineWidth = w;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      g.strokeStyle = 'rgba(206, 226, 240, 0.55)'; g.lineWidth = Math.max(1, w * 0.24);
      g.beginPath(); g.moveTo(x0 - 1, y0 - 1); g.lineTo(x1 - 1, y1 - 1); g.stroke();
    };
    seg(sx, sy, ex, ey, 6.6);
    seg(ex, ey, wx, wy, 5.4);
    // juntas
    const joint = (x, y, r) => {
      g.fillStyle = '#122234'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#a8c2d6'; g.beginPath(); g.arc(x, y, r * 0.62, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#1c3044'; g.beginPath(); g.arc(x, y, r * 0.24, 0, Math.PI * 2); g.fill();
    };
    joint(sx, sy, 6.4);
    joint(ex, ey, 5.2);
    joint(wx, wy, 4.2);
    // garras (duas pinças abertas/fechando devagar)
    const grip = 0.38 + (frozen ? 0 : 0.12 * Math.sin(t * 1.9));
    for (let side = -1; side <= 1; side += 2) {
      const ga = a3 + side * grip;
      g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = 4.2;
      g.beginPath(); g.moveTo(wx + Math.cos(a3) * 2, wy + Math.sin(a3) * 2); g.lineTo(wx + Math.cos(ga) * 12, wy + Math.sin(ga) * 12); g.stroke();
      g.strokeStyle = '#c4d8e8'; g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(wx + Math.cos(a3) * 2, wy + Math.sin(a3) * 2); g.lineTo(wx + Math.cos(ga) * 12, wy + Math.sin(ga) * 12); g.stroke();
    }
    // LED âmbar no punho
    const led = frozen ? 0.8 : 0.45 + 0.55 * Math.abs(Math.sin(t * 2.6));
    g.fillStyle = 'rgba(255, 190, 90, ' + led.toFixed(3) + ')';
    g.beginPath(); g.arc(wx, wy, 2.1, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // Projeto Ícaro (androide incompleto na bancada): torso com cavidade e
  // núcleo pulsante, encaixe vazio do braço direito com fios, metade da
  // cabeça e olho âmbar piscando.
  function drawLabIcaro(g, t, frozen) {
    const pulse = frozen ? 0.7 : 0.5 + 0.5 * Math.sin(t * 2.4);
    g.save();
    // suporte/bancada
    g.fillStyle = '#2a3a4a';
    labRR(g, 106, 148, 46, 10, 2.5); g.fill();
    g.strokeStyle = 'rgba(226, 176, 62, 0.75)'; g.lineWidth = 1.4; g.stroke();
    g.fillStyle = '#1a2836';
    g.fillRect(126, 124, 8, 24);
    // braço esquerdo (único montado)
    g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = 8;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(112, 116); g.lineTo(103, 132); g.lineTo(106, 146); g.stroke();
    g.strokeStyle = '#6e8aa2'; g.lineWidth = 5.4;
    g.beginPath(); g.moveTo(112, 116); g.lineTo(103, 132); g.lineTo(106, 146); g.stroke();
    g.fillStyle = '#8aa6bc'; g.beginPath(); g.arc(112, 115, 5.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#122234'; g.beginPath(); g.arc(112, 115, 2.2, 0, Math.PI * 2); g.fill();
    // torso (placa de peito)
    const tg = g.createLinearGradient(108, 110, 148, 148);
    tg.addColorStop(0, '#86a2b8'); tg.addColorStop(0.5, '#55728a'); tg.addColorStop(1, '#2c455c');
    g.fillStyle = tg;
    g.beginPath();
    g.moveTo(112, 110); g.lineTo(144, 110); g.lineTo(148, 126); g.lineTo(140, 146); g.lineTo(116, 146); g.lineTo(108, 126);
    g.closePath(); g.fill();
    g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = 1.6; g.stroke();
    // frisos do peito
    g.strokeStyle = 'rgba(20, 36, 52, 0.65)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(114, 118); g.lineTo(126, 118); g.stroke();
    g.beginPath(); g.moveTo(132, 118); g.lineTo(143, 118); g.stroke();
    // encaixe vazio do braço direito + fios pendurados
    g.fillStyle = '#0b1622';
    g.beginPath(); g.arc(146, 116, 6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(226, 176, 62, 0.85)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(148, 118); g.quadraticCurveTo(158, 126, 154, 138); g.stroke();
    g.strokeStyle = 'rgba(110, 206, 236, 0.8)';
    g.beginPath(); g.moveTo(150, 114); g.quadraticCurveTo(160, 118, 158, 130); g.stroke();
    // cavidade do peito + núcleo pulsante do Projeto Ícaro
    g.fillStyle = '#07111c';
    g.beginPath(); g.ellipse(128, 128, 9, 11, 0, 0, Math.PI * 2); g.fill();
    g.save();
    g.globalCompositeOperation = 'lighter';
    const cr = 16 + pulse * 5;
    const cg = g.createRadialGradient(128, 128, 0, 128, 128, cr);
    cg.addColorStop(0, 'rgba(120, 232, 255, ' + (0.55 + 0.35 * pulse).toFixed(3) + ')');
    cg.addColorStop(1, 'rgba(120, 232, 255, 0)');
    g.fillStyle = cg;
    g.beginPath(); g.arc(128, 128, cr, 0, Math.PI * 2); g.fill();
    g.restore();
    g.fillStyle = mixRgb([120, 232, 255], [255, 214, 120], pulse * 0.65);
    g.beginPath(); g.arc(128, 128, 4.4, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255, 255, 255, 0.8)';
    g.beginPath(); g.arc(127, 127, 1.4, 0, Math.PI * 2); g.fill();
    // anéis do núcleo girando/contraindo
    g.strokeStyle = 'rgba(150, 236, 255, 0.8)';
    g.lineWidth = 1.1;
    for (let k = 0; k < 3; k++) {
      const rr = 7 + k * 1.8 + (frozen ? 0 : Math.sin(t * 2.2 + k * 1.7) * 1.3);
      const a0 = (frozen ? 0 : t * (1.1 + k * 0.35)) + k * 2.1;
      g.beginPath(); g.arc(128, 128, rr, a0, a0 + 1.15); g.stroke();
    }
    // pescoço + metade da cabeça (tampa) e olho âmbar
    g.fillStyle = '#1a2c3e';
    g.fillRect(122, 103, 12, 8);
    g.save();
    g.translate(128, 103);
    g.rotate(-0.14);
    g.fillStyle = '#63819a';
    g.beginPath(); g.arc(0, 0, 11, Math.PI, 0); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(9, 16, 24, 0.95)'; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = 'rgba(206, 228, 242, 0.35)';
    g.beginPath(); g.arc(-3, -4, 5, Math.PI * 1.05, Math.PI * 1.6); g.stroke();
    g.restore();
    const eye = frozen ? 0.8 : 0.4 + 0.6 * Math.abs(Math.sin(t * 1.8 + 0.6));
    g.fillStyle = 'rgba(255, 184, 84, ' + eye.toFixed(3) + ')';
    g.beginPath(); g.arc(128, 100.5, 2.1, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // Faíscas elétricas ocasionais (explosões curtas e determinísticas) em
  // três emissores: garras do braço, núcleo do Ícaro e base do braço.
  function drawLabSparks(g, t, frozen) {
    if (frozen) return;
    const em = [[86, 86], [128, 128], [48, 132]];
    const tick = Math.floor(t * 20);
    for (let i = 0; i < em.length; i++) {
      const per = 2.1 + i * 0.5;
      const ph = (t + i * 0.77) % per;
      if (ph > 0.24) continue;
      const k = ph / 0.24;
      const a = Math.max(0, 1 - k) * (0.55 + 0.45 * Math.sin(k * 37));
      const ex = em[i][0], ey = em[i][1];
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = 'rgba(255, 228, 150, ' + Math.min(1, a).toFixed(3) + ')';
      g.lineWidth = 1.3;
      g.lineCap = 'round';
      for (let r = 0; r < 4; r++) {
        const ang = r * 1.7 + i * 0.9 + tick * 0.35;
        const len = (5 + 8 * k) * (0.7 + 0.5 * rand01(r * 3.1 + i + tick * 0.37));
        g.beginPath();
        g.moveTo(ex + Math.cos(ang) * 2, ey + Math.sin(ang) * 2);
        g.lineTo(ex + Math.cos(ang) * len, ey + Math.sin(ang) * len);
        g.stroke();
      }
      g.restore();
    }
  }

  // Desenho nativo da sala de robótica (05) em coordenadas locais 214×228:
  // braço articulado (esq.), monitor com osciloscópio (topo), Projeto Ícaro
  // (centro/base), engrenagens (dir.), caixa de ferramentas e faíscas.
  function drawLabRobotDesign(g, t, frozen) {
    // parede de fundo: painéis e canos
    g.strokeStyle = 'rgba(140, 170, 196, 0.12)';
    g.lineWidth = 1;
    for (let x = 30; x < 214; x += 36) {
      g.beginPath(); g.moveTo(x, 2); g.lineTo(x, 150); g.stroke();
    }
    g.strokeStyle = 'rgba(104, 138, 164, 0.65)';
    g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(4, 7); g.lineTo(210, 7); g.stroke();
    g.strokeStyle = 'rgba(190, 224, 246, 0.28)';
    g.lineWidth = 0.9;
    g.beginPath(); g.moveTo(4, 5.9); g.lineTo(210, 5.9); g.stroke();
    // piso
    const fg = g.createLinearGradient(0, 150, 0, 228);
    fg.addColorStop(0, '#2a2f33'); fg.addColorStop(1, '#1b232c');
    g.fillStyle = fg;
    g.fillRect(0, 150, 214, 78);
    for (let i = 0; i < 12; i++) {
      g.fillStyle = i % 2 ? 'rgba(20, 26, 32, 0.9)' : 'rgba(226, 176, 62, 0.8)';
      g.fillRect(4 + i * 17.2, 150, 17.2, 2.6);
    }
    g.strokeStyle = 'rgba(10, 16, 24, 0.55)';
    g.lineWidth = 1;
    for (let x = 20; x < 214; x += 34) {
      g.beginPath(); g.moveTo(x, 153); g.lineTo(x - 8, 228); g.stroke();
    }
    // rótulo
    g.fillStyle = 'rgba(255, 210, 140, 0.94)';
    g.font = 'bold 10px ' + LAB_FONT;
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText('05 ROBOTICA', 8, 15);
    // engrenagens (direita) sobre uma placa
    g.fillStyle = 'rgba(12, 22, 32, 0.72)';
    labRR(g, 174, 46, 20, 58, 3); g.fill();
    const sp = frozen ? 0 : t;
    drawLabGear(g, 185, 62, 12.5, 8, sp * 0.9, '#4b657e', 'rgba(168, 200, 224, 0.75)');
    drawLabGear(g, 191, 91, 8.6, 7, -sp * 0.9 * (12.5 / 8.6) + 0.3, '#3d556c', 'rgba(168, 200, 224, 0.65)');
    // monitor com osciloscópio (topo, centro-direita)
    g.fillStyle = '#0b131a';
    labRR(g, 116, 24, 62, 42, 4); g.fill();
    g.strokeStyle = 'rgba(126, 158, 184, 0.7)'; g.lineWidth = 1.4; g.stroke();
    g.fillStyle = '#04140e';
    g.fillRect(121, 29, 52, 28);
    g.strokeStyle = 'rgba(90, 210, 160, 0.18)'; g.lineWidth = 0.8;
    for (let gy = 34; gy < 57; gy += 6) { g.beginPath(); g.moveTo(121, gy); g.lineTo(173, gy); g.stroke(); }
    g.strokeStyle = 'rgba(104, 244, 186, 0.92)';
    g.lineWidth = 1.5;
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i <= 30; i++) {
      const wx = 122 + (i / 30) * 50;
      const amp = 5.5 * (0.55 + 0.45 * Math.sin(i * 0.22 + (frozen ? 0 : t * 1.3)));
      const wy = 43 + Math.sin(i * 0.62 + (frozen ? 0 : t * 4.4)) * amp;
      if (i === 0) g.moveTo(wx, wy); else g.lineTo(wx, wy);
    }
    g.stroke();
    // LEDs do monitor
    for (let i = 0; i < 3; i++) {
      const on = frozen ? 0.7 : 0.3 + 0.7 * Math.abs(Math.sin(t * (1.7 + i * 0.6) + i * 1.4));
      g.fillStyle = i === 1 ? 'rgba(255, 190, 90, ' + on.toFixed(3) + ')' : 'rgba(110, 232, 255, ' + on.toFixed(3) + ')';
      g.beginPath(); g.arc(156 + i * 8, 61.5, 1.7, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = '#263a4e';
    g.fillRect(144, 66, 6, 10);
    labRR(g, 134, 75, 26, 5, 2); g.fill();
    g.fillStyle = 'rgba(255, 210, 140, 0.78)';
    g.font = 'bold 7px ' + LAB_FONT;
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText('MONITOR', 147, 83);
    // braço robótico (esquerda)
    drawLabArm(g, t, frozen);
    // Projeto Ícaro (centro)
    drawLabIcaro(g, t, frozen);
    g.fillStyle = 'rgba(255, 210, 140, 0.86)';
    g.font = 'bold 7.5px ' + LAB_FONT;
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText('PROJETO ICARO', 128, 161);
    // caixa de ferramentas + bobina de cabo (canto inferior esquerdo)
    g.fillStyle = '#2c4258';
    labRR(g, 10, 196, 28, 20, 2.5); g.fill();
    g.strokeStyle = 'rgba(12, 22, 34, 0.9)'; g.lineWidth = 1.3; g.stroke();
    g.fillStyle = '#7c9ab4';
    g.fillRect(10, 201, 28, 2.4);
    g.fillStyle = '#e2b03e';
    g.fillRect(20, 207, 8, 3.6);
    g.strokeStyle = 'rgba(120, 158, 186, 0.8)'; g.lineWidth = 1.8;
    g.beginPath(); g.arc(56, 208, 8, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(56, 208, 4.2, 0, Math.PI * 2); g.stroke();
    // cabos no piso
    g.strokeStyle = 'rgba(8, 14, 22, 0.85)'; g.lineWidth = 2.2;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(62, 210); g.quadraticCurveTo(94, 222, 116, 178); g.stroke();
    g.beginPath(); g.moveTo(152, 172); g.quadraticCurveTo(176, 182, 198, 196); g.stroke();
    // faíscas
    drawLabSparks(g, t, frozen);
  }

  // Sala de robótica (05): o desenho nativo 214×228 é escalado/centralizado
  // no retângulo da sala (paisagem 214×228; retrato 300×220), com o piso
  // estendido por toda a largura da sala.
  function drawLabRobot(rect, t, frozen) {
    const g = c;
    const rx = rect[0], ry = rect[1], rw = rect[2], rh = rect[3];
    labRoomShell(g, rx, ry, rw, rh, '#231d17', '#1a2a36', 'rgba(255, 190, 96, 0.5)');
    g.save();
    g.beginPath(); g.rect(rx, ry, rw, rh); g.clip();
    const s = Math.min(rw / 214, rh / 228);
    const ox = rx + (rw - 214 * s) * 0.5, oy = ry + (rh - 228 * s) * 0.5;
    const floorY = oy + 152.6 * s;
    const fg = g.createLinearGradient(0, floorY, 0, ry + rh);
    fg.addColorStop(0, '#2a2f33'); fg.addColorStop(1, '#1b232c');
    g.fillStyle = fg;
    g.fillRect(rx, floorY, rw, ry + rh - floorY);
    g.save();
    g.translate(ox, oy);
    g.scale(s, s);
    drawLabRobotDesign(g, t, frozen);
    g.restore();
    g.restore();
  }
  // Porta blindada leste (batente + vão + folhas que fecham de cima/baixo
  // conforme doorOpen + trava central + luz de status + rótulo "ENTRADA").
  function drawLabDoor(door, doorOpen, t, frozen) {
    if (!door) return;
    const g = c;
    const dx = Number(door.x), dy = Number(door.y);
    const hw = Math.max(6, Number(door.w) || 12);
    const hh = Math.max(30, Number(door.h) || 84);
    const x0 = dx - hw * 0.5, y0 = dy - hh * 0.5;
    const closed = Math.max(0, Math.min(1, 1 - doorOpen));
    g.save();
    // batente externo
    g.fillStyle = '#2a4158';
    labRR(g, x0 - 4, y0 - 5, hw + 8, hh + 10, 3); g.fill();
    g.strokeStyle = 'rgba(150, 190, 220, 0.6)'; g.lineWidth = 1.4; g.stroke();
    // vão escuro
    g.fillStyle = '#040d16';
    g.fillRect(x0, y0, hw, hh);
    // folhas blindadas
    if (closed > 0.001) {
      const leafH = hh * 0.5 * closed;
      for (let side = 0; side < 2; side++) {
        const ly = side === 0 ? y0 : dy + hh * 0.5 - leafH;
        const lg = g.createLinearGradient(x0, 0, x0 + hw, 0);
        lg.addColorStop(0, '#1d3044'); lg.addColorStop(0.5, '#3d5a74'); lg.addColorStop(1, '#182a3c');
        g.fillStyle = lg;
        g.fillRect(x0, ly, hw, leafH);
        g.fillStyle = 'rgba(8, 16, 26, 0.75)';
        for (let k = 1; k <= 2; k++) {
          g.fillRect(x0 + 1, ly + (leafH * k) / 3 - 0.7, hw - 2, 1.4);
        }
        const ey = side === 0 ? ly + leafH - 4 : ly;
        for (let k = 0; k < 4; k++) {
          g.fillStyle = k % 2 ? 'rgba(22, 30, 40, 0.95)' : 'rgba(232, 180, 64, 0.92)';
          g.fillRect(x0 + (k * hw) / 4, ey, hw / 4 + 0.3, 4);
        }
        g.fillStyle = 'rgba(190, 224, 246, 0.55)';
        g.fillRect(x0, side === 0 ? ly + leafH - 5 : ly + 4, hw, 1);
      }
      if (closed > 0.9) {
        const ph = frozen ? 0.8 : 0.55 + 0.45 * Math.sin(t * 3.4);
        g.fillStyle = 'rgba(255, 120, 96, ' + ph.toFixed(3) + ')';
        g.beginPath(); g.arc(dx, dy, 2.2, 0, Math.PI * 2); g.fill();
      }
    }
    // luz de status acima do batente (ciano = aberta; vermelha = fechando/fechada)
    const lampY = y0 - 9;
    const lp = frozen ? 0.85 : 0.55 + 0.45 * Math.sin(t * (closed > 0.01 ? 5.2 : 2.2) + 0.5);
    const lampCol = closed > 0.01 ? [255, 128, 96] : [112, 232, 255];
    g.fillStyle = 'rgba(6, 12, 20, 0.9)';
    labRR(g, dx - hw * 0.7, lampY - 2.6, hw * 1.4, 5.2, 2.2); g.fill();
    g.fillStyle = rgba(lampCol, 0.35 + 0.65 * lp);
    g.beginPath(); g.arc(dx, lampY, 1.8, 0, Math.PI * 2); g.fill();
    // rótulo
    g.fillStyle = 'rgba(180, 224, 246, 0.86)';
    g.font = 'bold 8px ' + LAB_FONT;
    g.textAlign = 'center'; g.textBaseline = 'bottom';
    g.fillText('ENTRADA', dx, lampY - 5);
    g.restore();
  }

  // Brilho radial (aditivo) de cada sala fechada, em px de tela; segue o
  // estado da energia (powerK) e um leve tremor de lâmpada (flicker).
  function drawLabRoomGlows(V, t, frozen, powerK) {
    if (!(powerK > 0.004)) return;
    const g = c;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < V.rooms.length; i++) {
      const room = V.rooms[i];
      if (!room || !Array.isArray(room.rect) || room.rect.length < 4) continue;
      const r = room.rect;
      const rw = r[2] * V.ux, rh = r[3] * V.uy;
      const rx = Math.max(6, rw * 0.62), ry = Math.max(6, rh * 0.62);
      const fl = Math.max(0, Number(room.flicker) || 0);
      const pulse = frozen ? 1 : 1 + fl * (Math.sin(t * 2.3 + i * 1.9) * 0.7 + Math.sin(t * 6.1 + i * 0.7) * 0.3);
      const a = Math.max(0, (Number(room.alpha) || 0.16) * powerK * pulse);
      if (a < 0.004) continue;
      const col = Array.isArray(room.color) && room.color.length >= 3 ? room.color : [110, 224, 255];
      g.save();
      g.translate(labSx(V, r[0]) + rw * 0.5, labSy(V, r[1]) + rh * 0.5);
      g.scale(rx / 100, ry / 100);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
      grad.addColorStop(0, rgba(col, Math.min(1, a * 1.25)));
      grad.addColorStop(0.52, rgba(col, Math.min(1, a * 0.62)));
      grad.addColorStop(1, rgba(col, 0));
      g.fillStyle = grad;
      g.beginPath(); g.arc(0, 0, 100, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    g.restore();
  }

  // Feixes de luz que entram pela porta leste (polígonos `shafts[].pts` em
  // unidades do tabuleiro, mapeados para px de tela). `overArena` desenha a
  // versão suave no #arenaFront (luz atravessando o tabuleiro); no fundo
  // inclui poeira suspensa.
  function drawLabShafts(V, t, frozen, k, overArena) {
    const shafts = V.g.shafts;
    if (!Array.isArray(shafts) || !(k > 0.004)) return;
    const g = c;
    const gain = overArena ? 0.34 : 0.52;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < shafts.length; i++) {
      const sh = shafts[i];
      if (!sh || !Array.isArray(sh.pts) || sh.pts.length < 3) continue;
      const pulse = frozen ? 1 : 0.84 + 0.16 * Math.sin(t * (0.95 + i * 0.27) + i * 1.6);
      const a = Math.max(0, (Number(sh.alpha) || 0.3) * k * pulse * gain);
      if (a < 0.003) continue;
      let minX = Infinity, maxX = -Infinity;
      const pts = [];
      for (let p = 0; p < sh.pts.length; p++) {
        const pt = sh.pts[p];
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = labSx(V, pt[0]), y = labSy(V, pt[1]);
        pts.push([x, y]);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      if (pts.length < 3 || !(maxX > minX)) continue;
      const grad = g.createLinearGradient(maxX, 0, minX, 0);
      grad.addColorStop(0, 'rgba(206, 242, 255, ' + Math.min(1, a).toFixed(3) + ')');
      grad.addColorStop(0.45, 'rgba(158, 224, 250, ' + Math.min(1, a * 0.62).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(120, 194, 236, ' + Math.min(1, a * 0.08).toFixed(3) + ')');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let p = 1; p < pts.length; p++) g.lineTo(pts[p][0], pts[p][1]);
      g.closePath();
      g.fill();
    }
    // Poeira suspensa nos feixes (só no fundo, nunca sobre o tabuleiro).
    if (!overArena && !frozen && k > 0.05) {
      const door = V.g.door;
      if (door) {
        const light = !!fxLoadTier;
        const nd = light ? 8 : 14;
        const dirX = V.portrait ? -0.10 : -0.30;
        const dirY = V.portrait ? -0.26 : 0.03;
        for (let i = 0; i < nd; i++) {
          const seed = i * 6.317 + 1.3;
          const cyc = (t * (0.04 + (i % 4) * 0.01) + rand01(seed)) % 1;
          const ax = door.x + dirX * 720 * cyc;
          const ay = door.y + dirY * 624 * cyc + (rand01(seed * 3.1) * 2 - 1) * (20 + 70 * cyc) + Math.sin(t * 0.9 + seed) * 8;
          const tw = 0.5 + 0.5 * Math.sin(t * (2.1 + (i % 3) * 0.6) + seed * 2.3);
          const al = Math.max(0, Math.min(0.6, k * (0.10 + 0.28 * tw)));
          g.fillStyle = 'rgba(214, 244, 255, ' + al.toFixed(3) + ')';
          g.beginPath();
          g.arc(labSx(V, ax), labSy(V, ay), Math.max(0.9, 2.4 * V.ux), 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    g.restore();
  }

  // Poça de luz fria que a porta aberta derrama na neve externa.
  function drawLabPool(V, t, frozen, k) {
    const pool = V.g.pool;
    if (!pool || !(k > 0.004)) return;
    const x = labSx(V, pool.x), y = labSy(V, pool.y);
    const rx = Math.max(6, (Number(pool.rx) || 96) * V.ux * 1.05);
    const ry = Math.max(6, (Number(pool.ry) || 82) * V.uy * 1.05);
    const pulse = frozen ? 1 : 0.88 + 0.12 * Math.sin(t * 1.3 + 0.4);
    const a = 0.34 * k * pulse;
    if (a < 0.004) return;
    const g = c;
    g.save();
    g.translate(x, y);
    g.scale(rx / 100, ry / 100);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
    grad.addColorStop(0, 'rgba(204, 240, 255, ' + a.toFixed(3) + ')');
    grad.addColorStop(0.5, 'rgba(140, 210, 242, ' + (a * 0.5).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(90, 160, 210, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, 100, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  // Fresta acesa da porta leste: halo radial + linha vertical clara (escala
  // com doorK = (1 − darkness) × doorOpen; some quando a porta fecha).
  function drawLabDoorGlow(V, t, frozen, k) {
    const door = V.g.door;
    if (!door || !(k > 0.004)) return;
    const g = c;
    const dx = labSx(V, door.x), dy = labSy(V, door.y);
    const hh = Math.max(8, (Number(door.h) || 84) * 0.5 * V.uy);
    const pulse = frozen ? 1 : 0.86 + 0.14 * Math.sin(t * 2.1 + 0.7);
    const a = Math.max(0, k * pulse);
    const rx = Math.max(20, hh * 1.05), ry = Math.max(24, hh * 1.35);
    g.save();
    g.translate(dx, dy);
    g.scale(rx / 100, ry / 100);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 100);
    grad.addColorStop(0, 'rgba(214, 246, 255, ' + (0.70 * a).toFixed(3) + ')');
    grad.addColorStop(0.4, 'rgba(150, 222, 248, ' + (0.34 * a).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(90, 170, 220, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, 100, 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.save();
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(214, 246, 255, ' + (0.85 * a).toFixed(3) + ')';
    g.lineWidth = Math.max(1.6, (Number(door.w) || 12) * 0.28 * V.ux);
    g.beginPath();
    g.moveTo(dx, dy - hh * 0.78);
    g.lineTo(dx, dy + hh * 0.78);
    g.stroke();
    g.restore();
  }
  // Riscos de vento + granizo/neve em coordenadas de tela. `k` = opacidade
  // (0..1), `rate` = velocidade relativa; `bold` reforça comprimento e
  // espessura. Sempre chamado dentro de withLabOut (nada sobre o laboratório).
  function labSnowPass(t, k, rate, nStreaks, nFlakes, bold, seedBase) {
    const g = c;
    const u = Math.max(0.65, Math.min(1.65, vh / 864));
    const diag = 0.34;
    g.save();
    g.lineCap = 'round';
    for (let i = 0; i < nStreaks; i++) {
      const si = i + seedBase;
      const seed = si * 3.173 + 1.7;
      const speed = (560 + (i % 5) * 130) * (0.8 + 0.4 * rand01(seed * 1.7)) * rate;
      const len = (64 + (i % 4) * 30 + 36 * rand01(seed * 2.9)) * u * bold;
      const pad = 90 * u;
      const span = vw + len + pad * 2;
      const raw = (t * speed * u + si * 211.7) % span;
      const x = vw + pad - raw;
      const ySpan = vh + 160 * u;
      const y = ((rand01(seed * 5.7 + 0.3) * ySpan + raw * diag + si * 37.1) % ySpan) - 80 * u;
      const edge = Math.min(1, raw / (120 * u), (span - raw) / (110 * u));
      if (edge <= 0.03) continue;
      const gust = 0.72 + 0.28 * Math.sin(t * (1.5 + (i % 4) * 0.5) + seed * 2.6);
      const al = Math.min(0.6, k * edge * gust * (0.12 + 0.16 * rand01(seed * 7.9)) * bold);
      g.strokeStyle = 'rgba(226, 244, 255, ' + al.toFixed(3) + ')';
      g.lineWidth = (0.9 + 1.7 * rand01(seed * 9.1)) * u * Math.sqrt(bold);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - len, y + len * diag);
      g.stroke();
    }
    for (let i = 0; i < nFlakes; i++) {
      const si = i + seedBase + 500;
      const seed = si * 5.731 + 3.1;
      const speed = (190 + (i % 6) * 46) * (0.75 + 0.5 * rand01(seed * 2.3)) * rate;
      const pad = 40 * u;
      const span = vw + pad * 2;
      const raw = (t * speed * u + si * 137.3) % span;
      const x = vw + pad - raw;
      const ySpan = vh + 60 * u;
      const y = ((rand01(seed * 4.1) * ySpan + raw * diag + Math.sin(t * 0.9 + seed * 5.1) * 12 * u) % ySpan) - 30 * u;
      const edge = Math.min(1, raw / (40 * u), (span - raw) / (40 * u));
      if (edge <= 0.03) continue;
      const tw = 0.55 + 0.45 * Math.sin(t * (2.4 + (i % 4) * 0.6) + seed * 1.9);
      const al = Math.min(0.75, k * edge * (0.20 + 0.42 * tw) * (0.85 + 0.3 * bold));
      const r = (0.9 + (i % 4) * 0.55) * u * (0.85 + 0.22 * bold);
      g.fillStyle = 'rgba(232, 247, 255, ' + al.toFixed(3) + ')';
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  // Véu direcional da nevasca (azul-acinzentado claro): levanta a leitura de
  // "muito vento/neve" do lado externo sem clarear o laboratório/arena.
  function drawLabHaze(V, blizzard) {
    if (!(blizzard > 0.004)) return;
    const g = c;
    const a = 0.13 * blizzard;
    g.save();
    const grad = V.portrait
      ? g.createLinearGradient(0, vh, vw, 0)
      : g.createLinearGradient(vw, 0, 0, vh * 0.4);
    grad.addColorStop(0, 'rgba(196, 230, 248, ' + a.toFixed(3) + ')');
    grad.addColorStop(0.45, 'rgba(164, 208, 234, ' + (a * 0.5).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(150, 196, 224, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, vw, vh);
    g.restore();
  }

  // Chegada da nevasca (2 s antes do evento): frente de vento entrando pela
  // direita (paisagem) ou de cima (retrato), com rajadas compridas e véu
  // azul-acinzentado que cresce conforme `arriving` 0..1; emenda na nevasca.
  function drawLabArrival(V, t, frozen, arriving) {
    const k = Math.max(0, Math.min(1, Number(arriving) || 0));
    if (!(k > 0.004)) return;
    const g = c;
    const u = Math.max(0.65, Math.min(1.65, vh / 864));
    g.save();
    const front = V.portrait
      ? g.createLinearGradient(0, 0, vw * 0.55, vh * 0.5)
      : g.createLinearGradient(vw, 0, vw * 0.25, 0);
    front.addColorStop(0, 'rgba(18, 34, 54, ' + (0.42 * k).toFixed(3) + ')');
    front.addColorStop(0.35, 'rgba(150, 194, 224, ' + (0.24 * k).toFixed(3) + ')');
    front.addColorStop(1, 'rgba(190, 224, 246, 0)');
    g.fillStyle = front;
    g.fillRect(0, 0, vw, vh);
    const n = 16;
    g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const seed = i * 4.173 + 2.9;
      const speed = (1.25 + 0.5 * rand01(seed * 1.3)) * (0.7 + 0.6 * k);
      const ph = frozen ? rand01(seed * 9.7) : ((t * speed + rand01(seed * 3.1)) % 1);
      const len = (90 + 90 * rand01(seed * 5.3)) * u * (0.45 + 0.75 * k);
      const pad = 110 * u;
      const x = vw + pad - ph * (vw + pad * 2);
      const y = V.portrait
        ? (0.06 + 0.46 * rand01(seed * 7.1)) * vh + ph * vh * 0.34 + Math.sin(t * 1.1 + seed) * 12
        : (0.05 + 0.85 * rand01(seed * 7.1)) * vh - ph * vh * 0.12 + Math.sin(t * 0.9 + seed) * 14;
      const edge = Math.min(1, ph / 0.12, (1 - ph) / 0.12);
      if (edge <= 0.02) continue;
      const al = Math.min(0.62, k * edge * (0.26 + 0.3 * rand01(seed * 2.7)));
      g.strokeStyle = 'rgba(232, 247, 255, ' + al.toFixed(3) + ')';
      g.lineWidth = (1.1 + 1.9 * rand01(seed * 6.1)) * u;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x - len, y + len * (V.portrait ? 0.55 : 0.3));
      g.stroke();
    }
    g.restore();
  }

  // Clima do exterior (sempre ativo; intensifica na chegada e na nevasca):
  // flocos leves constantes + frente de chegada (2 s antes) + nevasca cheia
  // (véu + riscos + granizo) quando blizzard > 0. Tudo recortado FORA da
  // pegada do laboratório — a arena nunca recebe neve.
  function drawLabWeather(V, t, frozen, blizzard, arriving) {
    if (frozen) return;
    const light = !!fxLoadTier;
    const b = Math.max(0, Math.min(1, blizzard));
    const a = Math.max(0, Math.min(1, Number(arriving) || 0));
    withLabOut(V, () => {
      if (a > 0.004) drawLabArrival(V, t, frozen, a);
      if (b > 0.004 || a > 0.004) drawLabHaze(V, Math.min(1, b + 0.15 * a));
      labSnowPass(t, 0.5, 0.55, light ? 8 : 14, light ? 14 : 26, 0.8, 0);
      if (b > 0.004 || a > 0.004) {
        labSnowPass(t, Math.max(b, 0.45 * a), 0.55 + 0.8 * b + 0.35 * a, light ? 24 : 42, light ? 42 : 84, 1.15, 100);
      }
    });
  }

  function drawLab(now, dt, frozen) {
    const lab = fx && fx.lab;
    if (!lab) return;
    const V = labView(lab);
    if (!V) return;
    if (!frozen) labT += dt * 0.001;
    const t = frozen ? 0 : labT;
    const ls = typeof labLocalState === 'function' ? labLocalState(now) : null;
    const st = ls && ls.st ? ls.st : LAB_IDLE_STATE;
    const dark = Math.max(0, Math.min(1, Number(st.darkness) || 0));
    const doorOpen = st.doorOpen == null ? 1 : Math.max(0, Math.min(1, Number(st.doorOpen) || 0));
    const blizzard = Math.max(0, Math.min(1, Number(st.blizzard) || 0));
    const powerK = 1 - dark;
    const shaftK = powerK * (0.25 + 0.75 * doorOpen);
    const doorK = powerK * doorOpen;
    const arriving = Math.max(0, Math.min(1, Number(st.arriving) || 0));
    const light = !!fxLoadTier;
    const storm = Math.max(0, Math.min(1, 0.18 + 0.82 * blizzard + 0.16 * arriving));
    const rect = frontCv && frontC ? frontRect() : null;

    // 1) Exterior ambiente sobre a arte da geleira: aurora, neblina e
    //    balizas das torres (sempre animadas; congelam em reduced-motion).
    drawLabSky(V, t, frozen, storm);
    drawLabFog(V, t, frozen, storm);

    // 2) Fundação + laboratório em unidades do tabuleiro, ancorados no
    //    retângulo real de #arena (o vão do salão é exatamente a arena).
    c.save();
    c.translate(V.ox, V.oy);
    c.scale(V.ux, V.uy);
    drawLabFoundation(V);
    drawLabHallFrame(V);
    drawLabConnector(V);
    for (let i = 0; i < V.rooms.length; i++) {
      const room = V.rooms[i];
      if (!room || !Array.isArray(room.rect) || room.rect.length < 4) continue;
      if (room.id === 'cryo') drawLabCryo(room.rect, t, frozen, light);
      else if (room.id === 'corridor') drawLabCorridor(room.rect, t, frozen, powerK);
      else if (room.id === 'robot') drawLabRobot(room.rect, t, frozen);
    }
    if (V.g.door) drawLabDoor(V.g.door, doorOpen, t, frozen);
    c.restore();

    // 3) Luzes do laboratório (aditivas): salas fechadas, feixes da porta
    //    leste, poça externa e fresta acesa da porta; todas seguem o estado
    //    da energia/porta (somem na queda de energia e no fechamento).
    c.save();
    c.globalCompositeOperation = 'lighter';
    drawLabRoomGlows(V, t, frozen, powerK);
    drawLabShafts(V, t, frozen, shaftK, false);
    drawLabPool(V, t, frozen, shaftK);
    drawLabDoorGlow(V, t, frozen, doorK);
    c.restore();

    // 4) Véus da escuridão: o exterior escurece menos (0,52) que o interior
    //    do laboratório (0,52 + 0,62 ≈ 0,82); a arena fica opaca (alfa 1,0)
    //    em drawLabVision, então fora do buraco de 2 casas nada aparece.
    if (dark > 0.001) {
      c.save();
      c.fillStyle = 'rgba(3, 7, 14, ' + (0.52 * dark).toFixed(3) + ')';
      c.fillRect(0, 0, vw, vh);
      c.fillStyle = 'rgba(2, 5, 11, ' + (0.62 * dark).toFixed(3) + ')';
      const rects = labFootprint(V);
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        const x = labSx(V, r[0]), y = labSy(V, r[1]);
        const w = r[2] * V.ux, h = r[3] * V.uy;
        if (w > 0 && h > 0) c.fillRect(x, y, w, h);
      }
      c.restore();
    }

    // 5) Feixes que atravessam a arena (#arenaFront, aditivo suave): é a luz
    //    que entra pela porta leste; some conforme a porta fecha/apaga.
    if (rect && shaftK > 0.004) {
      withAirCtx(true, rect, () => drawLabShafts(V, t, frozen, shaftK, true));
    }

    // 6) Neve/nevasca exterior (com a frente de chegada 2 s antes do evento)
    //    recortada FORA de todo o laboratório.
    drawLabWeather(V, t, frozen, blizzard, arriving);
  }
