  // =========================================================================
  // Movimento client-side do jogador local (contínuo, por pixel)
  // O cliente simula a posição a 60 fps com caixa de colisão (paredes, tijolos,
  // bombas) e envia (x, y) ao servidor, que valida e distribui aos demais.
  // =========================================================================
  function deactivateLocal() {
    const L = S.local;
    L.active = false;
    L.id = null;
    L.round = -1;
    L.moving = false;
    L.sentValid = false;
    L.history.length = 0;
    L.tapX = 0;
    L.tapY = 0;
    L.tapUntil = 0;
    L.lastMoveKind = 0;
    L.lastVecX = 0;
    L.lastVecY = 0;
    L.char = '';
    L.lastBumpAt = 0;
    L.tp = 0;
    L.bombs.length = 0;
  }

  // Adota na hora uma posição autoritativa do servidor (teleporte da Maga):
  // descarta o histórico antigo para o próximo 'move' partir da casa nova.
  function snapLocalTo(x, y, dir) {
    const L = S.local;
    if (!L.active) return;
    if (Number.isFinite(x)) L.x = x;
    if (Number.isFinite(y)) L.y = y;
    L.sentValid = false;
    L.sentX = L.x;
    L.sentY = L.y;
    L.history.length = 0;
    L.tapX = 0;
    L.tapY = 0;
    L.tapUntil = 0;
    L.lastMoveKind = 0;
    L.lastVecX = 0;
    L.lastVecY = 0;
    L.lastBumpAt = 0;
    L.moving = false;
    if (dir >= 1 && dir <= 4) L.dir = dir;
  }

  function adoptLocal(me, round) {
    const L = S.local;
    L.active = true;
    L.id = me.id;
    L.round = round;
    L.x = Number.isFinite(me.x) ? me.x : (me.cx + 0.5) * TILE;
    L.y = Number.isFinite(me.y) ? me.y : (me.cy + 0.5) * TILE;
    L.stepMs = me.step || STEP_BASE;
    L.dir = me.dir || 0;
    L.sentValid = true;
    L.sentX = L.x;
    L.sentY = L.y;
    L.history.length = 0;
    L.tapX = 0;
    L.tapY = 0;
    L.tapUntil = 0;
    L.moving = false;
    L.walk = 0;
    L.lastMoveKind = 0;
    L.lastVecX = 0;
    L.lastVecY = 0;
    L.char = me.char || '';
    L.lastBumpAt = 0;
    L.tp = me.tp || 0;
    L.bombs.length = 0;
  }

  // Reconcilia a simulação local com o snapshot do servidor: quando o servidor
  // já processou o nosso último seq, confere se a posição aceita bate com a que
  // simulamos; se não (movimento recusado/corrigido), volta para a dele.
  function syncLocal(snap) {
    const L = S.local;
    const me = S.you ? snap.players.find((p) => p.id === S.you.id) : null;
    if (!me || snap.phase !== 'playing' || !me.inRound || !me.alive) {
      if (L.active) deactivateLocal();
      return;
    }
    if (!L.active || L.id !== me.id || L.round !== snap.round) {
      adoptLocal(me, snap.round);
      return;
    }
    if (me.step && me.step !== L.stepMs) L.stepMs = me.step;
    if (me.char) L.char = me.char;
    // v1.4.1: Salto Arcano — quando o epoch de teleporte muda, a simulação local
    // larga a posição antiga e passa a desenhar/andar da casa nova na hora.
    if (me.tp !== undefined && me.tp !== (L.tp || 0)) {
      L.tp = me.tp;
      snapLocalTo(me.x, me.y, me.dir);
    }
    // v1.9: durante a Rajada de Vento o servidor empurra e o cliente prevê o
    // mesmo empurrão; a diferença de fase entre os ticks (até ~1 tick de
    // rajada) é tolerada para não haver puxão a cada snapshot. Diferenças
    // maiores (bloqueio por bomba, aba oculta, correção) continuam recolocando
    // o jogador na posição autoritativa.
    const gustNow = localGust(snap, performance.now());
    const gustTol = gustNow ? gustNow.g.speed * 70 : 0;
    const tol = 1.25 + gustTol;
    const ack = me.seq || 0;
    if (ack > 0 && ack <= L.seq) {
      const h = L.history.find((e) => e.seq === ack);
      if (h && Math.hypot(h.x - me.x, h.y - me.y) > tol) {
        // O servidor recusou/corrigiu (parede, tijolo, bomba, velocidade...).
        L.x = me.x;
        L.y = me.y;
        L.sentValid = false;
        L.tapX = 0;
        L.tapY = 0;
        L.tapUntil = 0;
      }
      if (ack >= L.seq) L.history.length = 0;
      else L.history = L.history.filter((e) => e.seq > ack);
    } else if (gustNow && Math.hypot(L.x - me.x, L.y - me.y) > tol) {
      // Sem histórico (parado): se a rajada/autoridade deixou o local longe do
      // servidor (ex.: aba oculta), adota a posição autoritativa.
      L.x = me.x;
      L.y = me.y;
      L.sentValid = false;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
    }
  }

  // Confere se a bomba prevista localmente é a mesma que o servidor confirmou:
  // pelo req (ecoado no snapshot) ou, sem req, pela casa e pelo dono.
  function isSamePredictedBomb(lb, sb, ownerId) {
    if (!sb || sb.owner !== ownerId) return false;
    if (lb.req != null && sb.req != null) return lb.req === sb.req;
    return sb.x === lb.x && sb.y === lb.y;
  }

  // As bombas previstas só existem para antecipar a experiência local (render,
  // som e cooldown). O snapshot do servidor é quem confirma e quem remove
  // (explosão, fechamento da arena etc.); uma recusa chega em bombDenied.
  function reconcileLocalBombs(snap, now, deniedReq) {
    const L = S.local;
    let changed = false;
    if (deniedReq != null) {
      const before = L.bombs.length;
      L.bombs = L.bombs.filter((b) => b.req !== deniedReq);
      if (L.bombs.length !== before) changed = true;
    }
    if (!L.bombs.length) {
      if (changed) bombUi.lastSig = '';
      return;
    }
    if (!L.active || !snap || !Array.isArray(snap.bombs)) {
      L.bombs.length = 0;
      bombUi.lastSig = '';
      return;
    }
    const serverBombs = snap.bombs;
    for (let i = L.bombs.length - 1; i >= 0; i--) {
      const lb = L.bombs[i];
      let sb = null;
      for (let j = 0; j < serverBombs.length; j++) {
        if (isSamePredictedBomb(lb, serverBombs[j], L.id)) {
          sb = serverBombs[j];
          break;
        }
      }
      // v1.9: bomba segurada na mira ou em voo é transitória e o instante do
      // arremesso (pavio mínimo de 1 s) é do servidor — tira a previsão local
      // e usa o snapshot como fonte única de tempo/posição.
      if (sb && (sb.held || sb.flying)) {
        L.bombs.splice(i, 1);
        changed = true;
        continue;
      }
      if (lb.state === 'confirmed') {
        if (!sb) {
          // Explodiu (ou foi fechada pela arena): o snapshot manda.
          L.bombs.splice(i, 1);
          changed = true;
        } else if (
          lb.x !== sb.x || lb.y !== sb.y || lb.range !== sb.range || lb.kind !== (sb.kind || 'default') ||
          (Number.isFinite(sb.ex) && lb.ex !== sb.ex) || (Number.isFinite(sb.ey) && lb.ey !== sb.ey)
        ) {
          lb.x = sb.x;
          lb.y = sb.y;
          if (Number.isFinite(sb.ex)) lb.ex = sb.ex;
          if (Number.isFinite(sb.ey)) lb.ey = sb.ey;
          lb.range = sb.range;
          lb.kind = sb.kind || lb.kind || 'default';
          lb.char = sb.char || lb.char || 'robo';
          changed = true;
        }
      } else if (sb) {
        lb.state = 'confirmed';
        lb.x = sb.x;
        lb.y = sb.y;
        if (Number.isFinite(sb.ex)) lb.ex = sb.ex;
        if (Number.isFinite(sb.ey)) lb.ey = sb.ey;
        lb.range = sb.range;
        lb.kind = sb.kind || lb.kind || 'default';
        lb.char = sb.char || lb.char || 'robo';
        changed = true;
      } else if (now - lb.placedAt > 8000) {
        // Sem confirmação nem recusa (rede muito ruim): desiste da previsão.
        L.bombs.splice(i, 1);
        changed = true;
      }
    }
    if (changed) bombUi.lastSig = '';
  }

  // Lista única de bombas para desenhar e calcular o cooldown: as do snapshot
  // (com o tempo andando entre snapshots) mais as previstas ainda não confirmadas.
  // Nas bombas que este cliente plantou, usa o relógio local para o cooldown e o
  // desenho não "pularem para trás" quando o snapshot de confirmação chega.
  function mergeBombsForLocal(snap, now) {
    const L = S.local;
    const local = L.active && L.bombs.length ? L.bombs : [];
    const used = new Set();
    const out = [];
    const elapsed = Math.max(0, now - S.snapAt);
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const sb = list[i];
      const frozenLeft = Math.max(0, (sb.frozenLeft != null ? sb.frozenLeft : sb.left || 0) - elapsed);
      let lb = null;
      if (sb.owner === L.id && local.length) {
        for (let j = 0; j < local.length; j++) {
          const cand = local[j];
          if (used.has(cand)) continue;
          if (isSamePredictedBomb(cand, sb, L.id)) {
            lb = cand;
            break;
          }
        }
      }
      if (lb) {
        used.add(lb);
        const snapTimed = !!sb.frozen || !!sb.held || !!sb.flying;
        out.push({
          ...sb,
          owner: sb.owner, range: sb.range, mine: true,
          // Bomba congelada/segurada/em voo segue o relógio do servidor.
          left: snapTimed ? Math.max(0, sb.left - elapsed) : Math.max(0, (lb.explodeAt || 0) - now),
          frozen: !!sb.frozen && frozenLeft > 0, frozenLeft,
          predicted: !snapTimed, pending: false,
        });
      } else {
        out.push({
          ...sb,
          owner: sb.owner, range: sb.range, mine: sb.owner === L.id,
          left: Math.max(0, sb.left - elapsed),
          frozen: !!sb.frozen && frozenLeft > 0, frozenLeft,
          predicted: false, pending: false,
        });
      }
    }
    for (let j = 0; j < local.length; j++) {
      const lb = local[j];
      if (used.has(lb) || lb.state !== 'pending') continue;
      out.push({
        x: lb.x, y: lb.y,
        ex: Number.isFinite(lb.ex) ? lb.ex : (lb.x + 0.5) * TILE,
        ey: Number.isFinite(lb.ey) ? lb.ey : (lb.y + 0.5) * TILE,
        owner: L.id, range: lb.range, mine: true,
        left: Math.max(0, lb.explodeAt - now), fuseMs: lb.fuseMs || FUSE_MS,
        kind: lb.kind || 'default', char: lb.char || 'robo',
        frozen: false, frozenLeft: 0, predicted: true, pending: true,
      });
    }
    return out;
  }

  // Bombas prontas e recarga no modelo v1.4.0:
  // - 1 bomba padrão que recarrega quando explode;
  // - estoque de bombas extras (+bomba), que não recarrega e só é usado
  //   enquanto a padrão está em campo (recarregando).
  // As previstas ainda pendentes descontam do total para não plantar além do
  // limite antes do snapshot chegar.
  function localBombStatus(snap, me, now) {
    const bombs = mergeBombsForLocal(snap, now);
    const baseExtra = me.extra != null ? Math.max(0, me.extra | 0) : Math.max(0, (me.bombs || 1) - 1);
    const baseDefault = me.activeDefault != null ? Math.max(0, me.activeDefault | 0) : Math.min(1, me.active || 0);
    let pendingDefault = 0;
    let pendingNuke = 0;
    let pendingExtra = 0;
    if (S.local.active) {
      for (let i = 0; i < S.local.bombs.length; i++) {
        const lb = S.local.bombs[i];
        if (lb.state !== 'pending') continue;
        if (lb.kind === 'extra') {
          pendingExtra++;
        } else {
          pendingDefault++;
          if (lb.kind === 'nuke') pendingNuke++;
        }
      }
    }
    const activeDefault = baseDefault + pendingDefault;
    // v1.9: CD de plantar travado pelo arremesso do Lançador (servidor manda
    // `plantLockLeft`): fica em 100% durante o voo e, quando a bomba cai no
    // chão, começa a andar do 100% ao 0% no pavio normal — não dá para plantar
    // nada (nem extra/NUKE) até zerar.
    const lockElapsed = Math.max(0, now - (Number.isFinite(S.snapAt) ? S.snapAt : now));
    const lockLeft = Math.max(0, (Number(me.plantLockLeft) || 0) - lockElapsed);
    const locked = lockLeft > 0;
    const extraLeft = locked ? 0 : Math.max(0, baseExtra - pendingExtra);
    const defaultReady = !locked && activeDefault < 1 ? 1 : 0;
    const ready = defaultReady + extraLeft;
    let remaining = null;
    let remainingFuseMs = FUSE_MS;
    let thrownLock = false;
    if (locked) {
      thrownLock = true;
      remaining = lockLeft;
      remainingFuseMs = FUSE_MS;
    } else if (ready === 0) {
      // Sem nada pronto: a padrão está em campo e o estoque extra acabou.
      // A recarga termina quando a bomba PADRÃO explode (extras não contam).
      for (let i = 0; i < bombs.length; i++) {
        const b = bombs[i];
        const ownsCd = b.mine && b.kind !== 'extra';
        if (!ownsCd) continue;
        const fuseMs = Number.isFinite(b.fuseMs) && b.fuseMs > 0 ? b.fuseMs : FUSE_MS;
        const leftMs = b.left;
        if (remaining == null || leftMs < remaining) {
          remaining = leftMs;
          remainingFuseMs = fuseMs;
        }
      }
      if (remaining == null) remaining = 0;
    }
    return { ready, cooling: ready === 0, remaining, remainingFuseMs, thrownLock, bombs, extraLeft, defaultReady, pendingNuke };
  }

  // v1.9: a bomba prevista localmente cujo snapshot já está na mão de um
  // Lançador ou em voo não ocupa mais o chão (o servidor também a ignora).
  function localBombIsHeldOrFlying(snap, lb) {
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const sb = list[i];
      if (!sb.held && !sb.flying) continue;
      if (lb.req != null && sb.req != null) {
        if (lb.req === sb.req && sb.owner === S.local.id) return true;
      } else if (sb.owner === S.local.id && sb.x === lb.x && sb.y === lb.y) {
        return true;
      }
    }
    return false;
  }

  function bombAtLocal(snap, cx, cy) {
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      // v1.9: bomba na mão do Lançador ou em voo não ocupa o chão.
      if (b.held || b.flying) continue;
      if (b.x === cx && b.y === cy) return true;
    }
    const L = S.local;
    if (L.active) {
      for (let i = 0; i < L.bombs.length; i++) {
        const b = L.bombs[i];
        if (b.x === cx && b.y === cy && !localBombIsHeldOrFlying(snap, b)) return true;
      }
    }
    return false;
  }

  function boxCells(x, y) {
    return {
      l: Math.floor((x - HALF) / TILE),
      r: Math.floor((x + HALF - 0.001) / TILE),
      t: Math.floor((y - HALF) / TILE),
      b: Math.floor((y + HALF - 0.001) / TILE),
    };
  }

  // Bombas que a caixa do jogador já ocupa na posição atual: podem ser deixadas
  // (a bomba plantada sob ele), mas não bloqueiam a saída.
  function bombsOverlappingLocal(snap, x, y) {
    const out = new Set();
    const c = boxCells(x, y);
    const add = (b) => {
      // v1.9: bomba na mão / em voo não bloqueia o chão.
      if (b.held || b.flying) return;
      if (b.x >= c.l && b.x <= c.r && b.y >= c.t && b.y <= c.b) out.add(b.x + ',' + b.y);
    };
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) add(list[i]);
    const L = S.local;
    if (L.active) {
      for (let i = 0; i < L.bombs.length; i++) {
        if (!localBombIsHeldOrFlying(snap, L.bombs[i])) add(L.bombs[i]);
      }
    }
    return out;
  }

  // A bomba numa casa que a caixa já ocupava só é ignorada enquanto o passo não
  // aproxima o centro do jogador dessa casa: dá para sair da bomba plantada sob
  // os pés, mas não voltar para dentro dela encostando a caixa na fronteira.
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
        if (bombAtLocal(snap, cx, cy) &&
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
      } else if (L.char === 'neve' && frozenBombBlocking(snap, L, vx, vy)) {
        // Boneco de Neve encostado numa bomba congelada e empurrando contra
        // ela: para de frente e empurra (não desliza nem contorna a bomba).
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

  // Avança a simulação local um quadro (dtMs em milissegundos).
  function updateLocalMovement(dtMs, snap, now) {
    const L = S.local;
    if (!L.active || S.screen !== 'game' || !snap || snap.phase !== 'playing') return;
    // Rajada de Vento: empurra o jogador local para a esquerda mesmo parado,
    // paralisado ou segurando o NUKE (o servidor também empurra todos os vivos).
    applyLocalGust(snap, dtMs, now);
    // v1.8: durante o stun do Shock o movimento local para (o servidor ignora
    // as entradas até o stun acabar); depois volta com a lentidão prevista.
    const me = localMe();
    if (localStunned(now)) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    if (me) {
      // Previsão local de velocidade: base × Supercharged × (1 − Shock) × (1 − Atordoamento).
      L.stepMs = localStepMs(me, now);
    }
    // v1.9: Lançador mirando fica imóvel (servidor também ignora o movimento).
    // As teclas/joystick segurados continuam em S.keys/S.touchPointers para o
    // movimento retomar no instante em que a mira terminar (sem soltar/reapertar).
    if (me && me.aimBombId) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    // v1.5.2.2: ao segurar o botão para plantar o NUKE, o personagem fica parado.
    if (BombInput.nuke) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
      return;
    }
    const held = heldVector();
    if (held) {
      // Segurando: movimento contínuo; o buffer de toque não é necessário.
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
    }
    const tap = L.tapUntil && now <= L.tapUntil && (L.tapX || L.tapY) ? { x: L.tapX, y: L.tapY } : null;
    const raw = held || tap;
    if (!raw) {
      L.moving = false;
      L.lastVecX = 0;
      L.lastVecY = 0;
      if (L.tapUntil && now > L.tapUntil) {
        L.tapX = 0;
        L.tapY = 0;
        L.tapUntil = 0;
      }
      return;
    }
    const rawLen = Math.hypot(raw.x, raw.y);
    if (rawLen < 0.0001) {
      L.moving = false;
      return;
    }
    // Intensidade dinâmica: teclado = 1 (velocidade máxima); joystick varia de
    // quase 0 (perto do centro) até 1 (fim do curso) conforme o deslocamento.
    const mag = Math.min(1, raw.mag != null ? raw.mag : rawLen);
    const ux = raw.x / rawLen;
    const uy = raw.y / rawLen;
    const v = TILE / (L.stepMs || STEP_BASE); // px por ms na velocidade máxima
    const dist = v * mag * Math.min(dtMs, 60);
    // Mudou de direção (tecla/joystick): avisa onde a curva começa antes de
    // seguir, para o servidor validar retas. O limiar evita rajadas com o
    // tremor natural do dedo no joystick analógico.
    if (L.lastVecX || L.lastVecY) {
      if (Math.hypot(ux - L.lastVecX, uy - L.lastVecY) > 0.12) flushMoveBend(L);
    }
    L.lastVecX = ux;
    L.lastVecY = uy;
    const moved = stepLocal(snap, L, ux, uy, dist);
    if (moved > 0.02) {
      L.dir = facingFromVec({ x: ux, y: uy });
      L.moving = true;
      L.walk += moved;
      return;
    }
    L.moving = false;
    // Boneco de Neve: bloqueado por uma bomba congelada e empurrando contra
    // ela → pede o empurrão ao servidor (ele cobra a cadência de 0,75 s e
    // desvia para o lado livre quando a bomba está travada numa quina).
    if (L.char === 'neve') {
      const bdir = frozenBombBlocking(snap, L, ux, uy);
      if (bdir) {
        L.dir = bdir;
        if (now - (L.lastBumpAt || 0) >= BUMP_SEND_MS) {
          L.lastBumpAt = now;
          sendLocalMove(true, true);
        }
        return;
      }
    }
    if (!held) {
      // Toque rápido bloqueado (parede/bomba): consome para não repetir.
      L.tapX = 0;
      L.tapY = 0;
      L.tapUntil = 0;
    }
  }

  // Envia a posição local ao servidor (no máximo a cada ~50 ms; imediato quando
  // forçado, ex.: ao plantar bomba ou pedir o empurrão de uma bomba congelada).
  // Guarda o histórico por seq para reconciliar.
  function sendLocalMove(force, bump) {
    const L = S.local;
    if (!L.active || S.spectator) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const now = performance.now();
    const changed = !L.sentValid || Math.abs(L.x - L.sentX) > 0.01 || Math.abs(L.y - L.sentY) > 0.01;
    if (!force && !bump && !changed) return;
    if (!force && !bump && now - L.lastSendAt < MOVE_SEND_MS) return;
    L.seq += 1;
    L.lastSendAt = now;
    L.sentValid = true;
    L.sentX = L.x;
    L.sentY = L.y;
    L.history.push({ seq: L.seq, x: L.x, y: L.y });
    if (L.history.length > 80) L.history.shift();
    const msg = {
      t: 'move',
      seq: L.seq,
      x: Math.round(L.x * 100) / 100,
      y: Math.round(L.y * 100) / 100,
      dir: L.dir,
    };
    if (bump) msg.bump = 1;
    sendMsg(msg);
  }

