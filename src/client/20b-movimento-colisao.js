  // =========================================================================
  // Movimento local — colisão, passo, quinas e vento
  // bombEscapeAllowed, canOccupyLocal, flushMoveBend, corner rules, stepLocal, frozenBombBlocking, localGust.
  // =========================================================================
  function bombEscapeAllowed(fromX, fromY, x, y, bx, by) {
    const x0 = bx * TILE, x1 = x0 + TILE, y0 = by * TILE, y1 = y0 + TILE;
    const dist = (px, py) => Math.max(0, x0 - px, px - x1) + Math.max(0, y0 - py, py - y1);
    return dist(x, y) >= dist(fromX, fromY) - 1e-9;
  }
  // A caixa do jogador só pode ocupar casas livres (paredes/tijolos bloqueiam) e
  // sem bombas, exceto as já ignoradas (a bomba de onde ele está saindo).
  function canOccupyLocal(snap, x, y, ignore, fromX, fromY) {
    if (x < HALF || y < HALF || x > W - HALF || y > H - HALF) return false;
    const c = boxCells(x, y);
    for (let cy = c.t; cy <= c.b; cy++) {
      for (let cx = c.l; cx <= c.r; cx++) {
        if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return false;
        if (snap.map.charCodeAt(cy * COLS + cx) !== 48) return false; // '0' = casa livre
        if (bombAtLocal(snap, cx, cy, true) &&
          !(ignore.has(cx + ',' + cy) && bombEscapeAllowed(fromX, fromY, x, y, cx, cy))) return false;
      }
    }
    return true;
  }

  // O servidor confere o trajeto em linha reta entre dois relatos. Quando o
  // caminho faz uma curva (deslizar na parede e depois voltar à diagonal, ou
  // trocar de direção), avisamos a posição da curva antes de seguir para que a
  // reta conferida pelo servidor não corte o canto.
  function flushMoveBend(L) {
    if (!L.sentValid) return;
    if (Math.abs(L.x - L.sentX) <= 0.01 && Math.abs(L.y - L.sentY) <= 0.01) return;
    sendLocalMove(true);
  }

  // v1.4.2: contorno de quina. Quando o vetor pedido está bloqueado de frente
  // e nenhum eixo livre permite deslizar, procura um pequeno deslocamento
  // perpendicular que abra caminho para o eixo bloqueado; se existir, anda
  // nessa direção perpendicular até contornar o obstáculo. É isso que deixa o
  // jogador "mudar de direção e continuar andando" ao bater de quina numa
  // parede/tijolo/bomba, sem atravessar nada.
  // v1.5.1: o contorno vale para qualquer borda de bloco do mapa (não só perto
  // da borda da arena) e sonda pixel a pixel, então nem um desalinhamento de
  // 1 px deixa o jogador preso. A única exceção é a bomba congelada pelo Toque
  // Congelante, que continua sendo um obstáculo "de frente" (o Boneco de Neve
  // empurra, os demais param) — ninguém contorna a bomba congelada automaticamente.
  // Ajuste: só ativa quando o jogador está na quininha do bloco, faltando
  // pouco para desviar: a folga perpendicular necessária precisa ser de até
  // 20 px no teclado (cerca de 0,4 casa) e de apenas 6 px no joystick do
  // celular, então o desvio só completa a quina quando o canto do bloco já
  // está logo ali. De frente no bloco (folga maior), o jogador para em vez de
  // deslizar sozinho até a quina.
  function cornerBlockedByFrozenBomb(snap, x, y, vx, vy) {
    const ax = Math.abs(vx);
    const ay = Math.abs(vy);
    const horizontal = ax >= ay;
    const lead = TILE * 0.5 + 2;
    const px = x + (horizontal ? (vx >= 0 ? lead : -lead) : 0);
    const py = y + (!horizontal ? (vy >= 0 ? lead : -lead) : 0);
    const c = boxCells(px, py);
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.frozen) continue;
      if (b.x >= c.l && b.x <= c.r && b.y >= c.t && b.y <= c.b) return true;
    }
    return false;
  }
  function cornerSlideLocal(snap, x, y, vx, vy, s, ignore) {
    if (cornerBlockedByFrozenBomb(snap, x, y, vx, vy)) return null;
    const ax = Math.abs(vx);
    const ay = Math.abs(vy);
    const horizontal = ax >= ay;
    const maxProbe = S.touchPointers && S.touchPointers.has('joy') ? CORNER_SLIDE_MAX_TOUCH : CORNER_SLIDE_MAX;
    const probeStep = 1;
    let best = null;
    if (horizontal) {
      const signD = vx >= 0 ? 1 : -1;
      const dx = signD * s;
      if (canOccupyLocal(snap, x + dx, y, ignore, x, y)) return null; // não está bloqueado nesse eixo
      const pref = Math.abs(vy) > 0.05 ? (vy > 0 ? 1 : -1) : 0;
      for (const sign of [1, -1]) {
        let need = -1;
        let free = true;
        for (let d = probeStep; d <= maxProbe; d += probeStep) {
          if (!canOccupyLocal(snap, x, y + sign * d, ignore, x, y)) { free = false; break; }
          if (canOccupyLocal(snap, x + dx, y + sign * d, ignore, x, y)) { need = d; break; }
        }
        if (!free || need < 0) continue;
        const score = need - (sign === pref ? 0.5 : 0);
        if (!best || score < best.score) best = { sign, need, score };
      }
      if (!best) return null;
      const ny = y + best.sign * Math.min(s, best.need);
      return canOccupyLocal(snap, x, ny, ignore, x, y) ? { x, y: ny } : null;
    }
    const signD = vy >= 0 ? 1 : -1;
    const dy = signD * s;
    if (canOccupyLocal(snap, x, y + dy, ignore, x, y)) return null;
    const pref = Math.abs(vx) > 0.05 ? (vx > 0 ? 1 : -1) : 0;
    for (const sign of [1, -1]) {
      let need = -1;
      let free = true;
      for (let d = probeStep; d <= maxProbe; d += probeStep) {
        if (!canOccupyLocal(snap, x + sign * d, y, ignore, x, y)) { free = false; break; }
        if (canOccupyLocal(snap, x + sign * d, y + dy, ignore, x, y)) { need = d; break; }
      }
      if (!free || need < 0) continue;
      const score = need - (sign === pref ? 0.5 : 0);
      if (!best || score < best.score) best = { sign, need, score };
    }
    if (!best) return null;
    const nx = x + best.sign * Math.min(s, best.need);
    return canOccupyLocal(snap, nx, y, ignore, x, y) ? { x: nx, y } : null;
  }

  // Move a simulação local no vetor unitário (vx, vy) por até `dist` px, em
  // micro-passos. Aceita qualquer ângulo (teclado em 8 direções ou joystick
  // analógico contínuo); a diagonal do teclado é normalizada (mesma velocidade).
  // Se um obstáculo bloquear o caminho, desliza no(s) eixo(s) livre(s) na
  // direção do vetor pedido e, se estiver de frente para uma quina, contorna
  // pelo lado livre mais próximo — sempre validando colisão a cada micro-passo,
  // então nunca atravessa paredes, tijolos ou bombas.
  // Retorna quantos px foram realmente andados.
  function stepLocal(snap, L, vx, vy, dist) {
    if (!vx && !vy) return 0;
    let remaining = dist;
    let movedTotal = 0;
    let guard = 0;
    while (remaining > 0.0001 && guard++ < 96) {
      const s = Math.min(remaining, 1.5);
      remaining -= s;
      const ignore = bombsOverlappingLocal(snap, L.x, L.y);
      const dx = vx * s;
      const dy = vy * s;
      let kind = 0;
      let nx = L.x;
      let ny = L.y;
      let moved = 0;
      // 1) anda no vetor pedido (reto, diagonal ou ângulo do joystick)
      if (canOccupyLocal(snap, L.x + dx, L.y + dy, ignore, L.x, L.y)) {
        kind = 1;
        nx = L.x + dx;
        ny = L.y + dy;
        moved = s;
      } else if (isFreezeChar(L.char) && frozenBombBlocking(snap, L, vx, vy)) {
        // Personagem de congelamento (ability.kind === 'freeze') encostado numa
        // bomba congelada e empurrando contra ela: para de frente e empurra
        // (não desliza nem contorna a bomba).
        break;
      } else {
        // 2) desliza nos eixos livres (projeta o vetor na superfície)
        let movedX = false;
        let movedY = false;
        if (Math.abs(dx) > 0.0001 && canOccupyLocal(snap, L.x + dx, L.y, ignore, L.x, L.y)) {
          nx = L.x + dx;
          movedX = true;
        }
        if (Math.abs(dy) > 0.0001 && canOccupyLocal(snap, nx, L.y + dy, ignore, L.x, L.y)) {
          ny = L.y + dy;
          movedY = true;
        }
        if (movedX || movedY) {
          kind = 2;
          moved = (movedX ? s * Math.abs(vx) : 0) + (movedY ? s * Math.abs(vy) : 0);
        } else {
          // 3) bloqueado de frente numa quina: contorna pelo lado que abre
          // caminho mais perto (continua andando, sem atravessar o obstáculo).
          const corner = cornerSlideLocal(snap, L.x, L.y, vx, vy, s, ignore);
          if (corner) {
            kind = 3;
            nx = corner.x;
            ny = corner.y;
            moved = s;
          }
        }
      }
      if (!kind) break;
      if (L.lastMoveKind && kind !== L.lastMoveKind) flushMoveBend(L);
      L.lastMoveKind = kind;
      L.x = nx;
      L.y = ny;
      movedTotal += moved;
    }
    return movedTotal;
  }

  // v1.4.2: a bomba congelada só é empurrada quando o Boneco de Neve está
  // literalmente andando contra ela: caixa encostada na casa da bomba e
  // vetor de movimento apontando para essa casa. Parado ao lado/olhando para
  // ela não empurra. Retorna a direção (1-4) do empurrão ou 0.
  // v1.6: mesma geometria do servidor (frozenBombAhead): acha a bomba
  // congelada que a caixa está empurrando pela borda na direção do movimento,
  // mesmo quando o centro do Boneco de Neve está na casa vizinha em diagonal
  // (encostado numa quina da bomba). Antes só olhava a casa do centro + 1.
  function frozenBombBlocking(snap, L, ux, uy) {
    if (!snap || !Array.isArray(snap.bombs)) return 0;
    const dir = facingFromVec({ x: ux, y: uy });
    const dv = DIR_VEC[dir];
    if (!dv) return 0;
    if (dv[0] ? ux * dv[0] < 0.25 : uy * dv[1] < 0.25) return 0;
    const [dx, dy] = dv;
    let reachLo = L.x - HALF;
    let reachHi = L.x + HALF;
    let perpLo = L.y - HALF;
    let perpHi = L.y + HALF;
    if (dx > 0) reachHi += 3.1;
    else if (dx < 0) reachLo -= 3.1;
    else if (dy > 0) perpHi += 3.1;
    else perpLo -= 3.1;
    let best = 0;
    let bestOverlap = 0;
    for (let i = 0; i < snap.bombs.length; i++) {
      const b = snap.bombs[i];
      if (!b.frozen || b.held || b.flying) continue;
      const x0 = b.x * TILE;
      const x1 = x0 + TILE;
      const y0 = b.y * TILE;
      const y1 = y0 + TILE;
      const bx = x0 + TILE / 2;
      const by = y0 + TILE / 2;
      if (dx !== 0 ? dx * (bx - L.x) <= 0.5 : dy * (by - L.y) <= 0.5) continue;
      let along;
      let overlap;
      if (dx !== 0) {
        along = Math.min(reachHi, x1) - Math.max(reachLo, x0);
        overlap = Math.min(L.y + HALF, y1) - Math.max(L.y - HALF, y0);
      } else {
        along = Math.min(perpHi, y1) - Math.max(perpLo, y0);
        overlap = Math.min(L.x + HALF, x1) - Math.max(L.x - HALF, x0);
      }
      if (along > 0.05 && overlap > 0.05 && overlap > bestOverlap) {
        bestOverlap = overlap;
        best = dir;
      }
    }
    return best;
  }

  // v1.9: Rajada de Vento (Campos Gramados). O snapshot traz `event.gust`
  // ({ active, dir, speed, power, left, durationMs, in, ... }); o cliente prevê
  // o mesmo empurrão para a esquerda do servidor (só no eixo x, parando em
  // paredes/tijolos/bombas) para o jogador local não ser "puxado de volta"
  // pela reconciliação.
  function localGust(snap, now) {
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    const g = ev && ev.gust;
    if (!g || !g.active || !(g.speed > 0) || (g.dir != null && g.dir !== -1)) return null;
    const elapsed = Math.max(0, now - S.snapAt);
    const left = (g.left || 0) - elapsed;
    if (left <= 0) return null;
    const dur = g.durationMs || 3000;
    return { g, left, dur, age: Math.max(0, dur - left) };
  }
  // v1.9: nível (0..1) da ventania (rajada_vento.ogg) no instante `now`, lido
  // do snapshot atual (`event.gust.active/left/durationMs/power`): mesma rampa
  // suave do empurrão (gustEnv) e escala pela potência da rajada. É 0 fora de
  // 'playing' (fim de rodada/partida, lobby, menu), com a rajada inativa,
  // depois de `left` ou com a aba oculta. Não depende de prefers-reduced-
  // motion: o modo reduzido só congela o cenário, e o som (aviso de perigo da
  // rajada, como o trovão do Raio) continua tocando igual. Chamado todo quadro
  // pelo loop principal → Sound.setGust().
  function gustAudioTarget(now) {
    if (typeof document !== 'undefined' && document.hidden) return 0;
    const snap = S.snap;
    if (S.screen !== 'game' || !snap || snap.phase !== 'playing') return 0;
    const g = snap.event && snap.event.gust;
    if (!g || !g.active) return 0;
    const elapsed = Math.max(0, now - S.snapAt);
    const rem = (g.left || 0) - elapsed;
    if (rem <= 0) return 0;
    const dur = g.durationMs || 3000;
    const age = Math.max(0, dur - rem);
    const power = Math.max(0, Math.min(1, Number(g.power) || 0));
    return gustEnv(age, dur) * (0.55 + 0.45 * power);
  }
  // Nevasca no Laboratório (lab-blizzard): estado contínuo local no instante
  // `now` (entre snapshots de 20 Hz), combinando o cronograma `event.lab.plan`
  // com `event.elapsedMs` + tempo decorrido desde o último snapshot. Devolve
  // null fora da partida ou em mapas sem o evento. Usado pelo MapFx, pelo
  // overlay de escuridão e pelo áudio da nevasca.
  function labLocalState(now) {
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' ? snap.event : null;
    const lab = ev && ev.lab;
    if (!lab || !lab.plan) return null;
    const elapsed = Math.max(0, (Number(ev.elapsedMs) || 0) + Math.max(0, now - S.snapAt));
    const st = RULES && typeof RULES.labStateAt === 'function'
      ? RULES.labStateAt(lab.plan, elapsed)
      : { phase: lab.phase || 'idle', darkness: lab.darkness || 0, doorOpen: lab.doorOpen == null ? 1 : lab.doorOpen, blizzard: lab.blizzard || 0 };
    return { lab, plan: lab.plan, st, elapsed };
  }
  // Nível (0..1) do leito de nevasca (nevasca_loop.ogg) no instante `now`:
  // 0 fora da partida/aba oculta, sobe em ~0,7 s no início, fica em 1 durante
  // a escuridão total e desce junto com a volta da luz. Chamado todo quadro
  // pelo loop principal → Sound.setBlizzard().
  function blizzardAudioTarget(now) {
    if (typeof document !== 'undefined' && document.hidden) return 0;
    if (S.screen !== 'game') return 0;
    const ls = labLocalState(now);
    if (!ls) return 0;
    return Math.max(0, Math.min(1, Number(ls.st.blizzard) || 0));
  }
  function applyLocalGust(snap, dtMs, now) {
    const L = S.local;
    const lg = localGust(snap, now);
    if (!lg) return 0;
    // Mesmo envelope suave do servidor (gustEnvelope): o empurrão começa e
    // termina em rampa, sem solavanco.
    const env = gustEnv(lg.age, lg.dur);
    const dist = lg.g.speed * env * Math.min(Math.min(dtMs, 60), lg.left);
    let remaining = dist;
    let moved = 0;
    let guard = 0;
    while (remaining > 0.0001 && guard++ < 96) {
      const s = Math.min(remaining, 1.5);
      remaining -= s;
      const ignore = bombsOverlappingLocal(snap, L.x, L.y);
      const nx = L.x - s;
      if (!canOccupyLocal(snap, nx, L.y, ignore, L.x, L.y)) break;
      L.x = nx;
      moved += s;
    }
    if (moved > 0.01) {
      L.walk += moved;
      // O empurrão é um deslocamento reto: se o jogador estava virando uma
      // quina, avisa a posição da curva antes de voltar a andar com o input.
      if (L.lastMoveKind && L.lastMoveKind !== 2) flushMoveBend(L);
      L.lastMoveKind = 2;
    }
    return moved;
  }
