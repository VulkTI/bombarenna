  // =========================================================================
  // Movimento local — estado do jogador e bombas previstas
  // deactivate/snap/adopt/syncLocal, reconciliação de bombas e localBombStatus.
  // =========================================================================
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

  // `ignoreNuke`: a NUKE não tem caixa de colisão (o servidor usa solidBombAt)
  // — para o andar/colisão local ela é ignorada; para plantio/mira continua
  // contando como bomba na casa.
  function bombAtLocal(snap, cx, cy, ignoreNuke) {
    const list = (snap && snap.bombs) || [];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      // v1.9: bomba na mão do Lançador ou em voo não ocupa o chão.
      if (b.held || b.flying) continue;
      if (ignoreNuke && b.kind === 'nuke') continue;
      if (b.x === cx && b.y === cy) return true;
    }
    const L = S.local;
    if (L.active) {
      for (let i = 0; i < L.bombs.length; i++) {
        const b = L.bombs[i];
        if (ignoreNuke && b.kind === 'nuke') continue;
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
