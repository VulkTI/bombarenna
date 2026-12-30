
  // =========================================================================
  // Entrada de bomba/NUKE e habilidades ativas (cliente)
  // =========================================================================
  // Vetor de movimento normalizado: combina teclas (diagonal = soma dos eixos,
  // com o mesmo comprimento) ou o joystick analógico (até 8 direções).
  function heldVector() {
    const joy = S.touchPointers.get('joy');
    if (joy) return joy;
    let x = 0;
    let y = 0;
    for (let i = 0; i < S.keys.length; i++) {
      const v = KEY_VEC[S.keys[i]];
      if (!v) continue;
      x += v[0];
      y += v[1];
    }
    if (!x && !y) return null;
    const len = Math.hypot(x, y);
    return { x: x / len, y: y / len };
  }

  function facingFromVec(v) {
    if (Math.abs(v.x) >= Math.abs(v.y)) return v.x >= 0 ? 4 : 3;
    return v.y >= 0 ? 2 : 1;
  }

  // Toque curto (tecla/botão pressionado e solto entre dois quadros): garante um passo.
  function rememberTap(v) {
    if (!v || (!v.x && !v.y)) return;
    S.local.tapX = v.x;
    S.local.tapY = v.y;
    S.local.tapUntil = performance.now() + TAP_GRACE_MS;
  }

  // Botão de bomba (teclado, mouse e toque): afunda ao pressionar e SÓ planta
  // a bomba ao soltar. Segurar não planta, e um pointercancel/blur cancela sem
  // plantar. O mapa guarda cada fonte pressionada (tecla ou ponteiro).
  // v1.5 (NUKE): com carga armada, segurar por 0,45 s lança o NUKE na casa onde
  // o jogador estava ao COMEÇAR a segurar; o anel de carga enche no sentido
  // horário e some ao lançar/cancelar. Soltar antes cancela a carga e planta a
  // bomba normalmente.
  const BombInput = { held: new Set(), nuke: null };
  function bombBtnEls() {
    const out = [];
    for (const id of ['bombBtn', 'touchBomb']) {
      const el = $(id);
      if (el) out.push(el);
    }
    return out;
  }
  function syncBombPressedVisual() {
    const on = BombInput.held.size > 0;
    for (const el of bombBtnEls()) el.classList.toggle('pressed', on);
  }
  function clearNukeCharge() {
    BombInput.nuke = null;
    for (const el of bombBtnEls()) {
      el.classList.remove('charging');
      el.style.setProperty('--charge', '0');
    }
  }
  function localMe() {
    if (!S.you || S.spectator || !S.snap) return null;
    return S.snap.players.find((p) => p.id === S.you.id) || null;
  }

  // v1.8: efeitos do Raio (Supercharged/Shock/Atordoamento) — previsão local
  // a partir do snapshot + relógio local, com a MESMA fórmula do servidor:
  // base × (1 + 1,5·p) × (1 − shockSlow) × (1 − dazeSlow).
  function boltRule(name, fallback) {
    return RULES && Number.isFinite(RULES[name]) ? RULES[name] : fallback;
  }
  function superchargedActive(me, now) {
    if (!me || !me.supercharged) return null;
    const left = Math.max(0, (me.supercharged.left || 0) - Math.max(0, now - S.snapAt));
    if (left <= 0) return null;
    return { left, total: me.supercharged.total || 0, potency: me.supercharged.potency || 0 };
  }
  function localStunned(now) {
    const me = localMe();
    return !!me && me.stunLeft > 0 && now - S.snapAt < me.stunLeft;
  }
  // O snapshot traz `step` já com os multiplicadores do instante; desfazemos
  // os que estavam ativos no snapshot para reaplicar os do instante local
  // (assim o passo muda suave quando um efeito começa ou expira entre snaps).
  function localStepMs(me, now) {
    const elapsed = Math.max(0, now - S.snapAt);
    let mSnap = 1;
    if (me.supercharged) mSnap *= 1 + boltRule('BOLT_SPEED_BONUS', 1.5) * (me.supercharged.potency || 0);
    if (me.shockLeft > 0) mSnap *= 1 - (me.shockSlow || 0);
    if (me.dazeLeft > 0) mSnap *= 1 - (me.dazeSlow || 0);
    const base = Math.max(1, Math.round((me.step || STEP_BASE) * mSnap));
    let m = 1;
    const sc = superchargedActive(me, now);
    if (sc) m *= 1 + boltRule('BOLT_SPEED_BONUS', 1.5) * sc.potency;
    if (me.shockLeft > 0 && elapsed < me.shockLeft) m *= 1 - (me.shockSlow || 0);
    if (me.dazeLeft > 0 && elapsed < me.dazeLeft) m *= 1 - (me.dazeSlow || 0);
    return m === 1 ? base : Math.max(1, Math.round(base / m));
  }
  // Pavio previsto da bomba comum: Robô Supercharged planta com
  // 2200 ms × (1 − 0,3·p); o Nuke nunca é afetado.
  function localBombFuseMs(me, kind, now) {
    if (kind === 'nuke' || !me) return FUSE_MS;
    const sc = superchargedActive(me, now);
    if (!sc || (me.char || 'robo') !== 'robo') return FUSE_MS;
    return FUSE_MS * (1 - boltRule('BOLT_CD_REDUCTION', 0.3) * sc.potency);
  }
  function startNukeCharge(source) {
    if (BombInput.nuke) return;
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (!$('overlay').classList.contains('hidden')) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = localMe();
    if (!me || !me.alive || !me.inRound || !S.local.active) return;
    if ((me.nuke || 0) <= 0) return;
    // v1.9: com uma bomba na mão/mira (habilidade de arremesso) não planta nem
    // carrega NUKE.
    if (me.aimBombId) return;
    const now = performance.now();
    if (localStunned(now)) return; // v1.8: stun do Shock bloqueia ações
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.defaultReady <= 0 || (st.pendingNuke || 0) >= (me.nuke || 0)) return;
    // Centro exato (px) do jogador no instante em que o botão começou a ser
    // segurado: vira o centro da explosão. A carga congela o jogador
    // (updateLocalMovement), então o ponto capturado aqui é o mesmo do hold.
    const ex = S.local.x;
    const ey = S.local.y;
    const tx = Math.floor(ex / TILE);
    const ty = Math.floor(ey / TILE);
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return;
    if (S.snap.map && S.snap.map.charCodeAt(ty * COLS + tx) !== 48) return; // '0' = casa livre
    if (bombAtLocal(S.snap, tx, ty)) return;
    BombInput.nuke = { source, startedAt: now, ex, ey, x: tx, y: ty };
    for (const el of bombBtnEls()) {
      el.classList.add('charging');
      el.style.setProperty('--charge', '0');
    }
  }
  function updateNukeHold(now) {
    const n = BombInput.nuke;
    if (!n) return;
    let ok = false;
    if (
      S.screen === 'game' && S.snap && S.snap.phase === 'playing' && !S.spectator &&
      S.you && Net.ws && Net.ws.readyState === 1 && $('overlay').classList.contains('hidden')
    ) {
      const me = localMe();
      ok = !!me && me.alive && me.inRound && (me.nuke || 0) > 0 && BombInput.held.has(n.source) && !localStunned(now);
    }
    if (!ok) {
      clearNukeCharge();
      return;
    }
    const t = Math.min(1, Math.max(0, (now - n.startedAt) / NUKE_HOLD_MS));
    for (const el of bombBtnEls()) {
      if (!el.classList.contains('charging')) el.classList.add('charging');
      el.style.setProperty('--charge', t.toFixed(3));
    }
    if (t >= 1) {
      BombInput.held.delete(n.source);
      syncBombPressedVisual();
      clearNukeCharge();
      sendNukeAt(n.ex, n.ey);
    }
  }
  function bombPress(source) {
    if (S.screen !== 'game') return false;
    // v1.9: durante a mira de arremesso o botão de bomba não afunda nem planta.
    if (isLocalAiming()) return false;
    if (BombInput.held.has(source)) return false;
    BombInput.held.add(source);
    syncBombPressedVisual();
    startNukeCharge(source);
    return true;
  }
  function bombRelease(source, plant) {
    if (!BombInput.held.has(source)) return;
    BombInput.held.delete(source);
    const mineCharge = !!BombInput.nuke && BombInput.nuke.source === source;
    if (mineCharge) clearNukeCharge();
    syncBombPressedVisual();
    // Enquanto outra fonte ainda segura a carga do NUKE, não planta bomba.
    if (BombInput.nuke) return;
    if (plant) sendBomb();
  }
  function bombCancelAll() {
    clearNukeCharge();
    BombInput.held.clear();
    syncBombPressedVisual();
  }

  // Habilidade ativa do personagem (tecla E, botão ao lado da bomba ou toque).
  // A direção enviada é a do movimento/olhar atual (usada pelo Salto Arcano,
  // pelo empurrão do Boneco de Neve e pelo arremesso); o servidor valida tudo.
  // Qualquer personagem com `ability.kind === 'throw'` usa a mesma mira/sons.
  function sendAbility() {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = S.snap.players.find((p) => p.id === S.you.id);
    if (!me || !me.alive || !me.inRound) return;
    if (!$('overlay').classList.contains('hidden')) return;
    if (localStunned(performance.now())) return; // v1.8: stun do Shock bloqueia ações
    const v = heldVector();
    const dir = v ? facingFromVec(v) : (S.local.active && S.local.dir ? S.local.dir : (me.dir || 2));
    const isThrow = isThrowChar(me.char);
    if (isThrow && S.local.active) sendLocalMove(true); // alinha a casa do servidor antes de pegar/soltar
    // v1.9: habilidades de arremesso têm sons próprios nos fx de pegar/soltar/cancelar (throwGrab/throwCancel).
    if (!isThrow) Sound.synth('cast');
    sendMsg({ t: 'ability', dir });
  }

  function sendBomb() {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you || !S.local.active) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const me = S.snap.players.find((p) => p.id === S.you.id);
    if (!me || !me.alive || !me.inRound) return;
    const now = performance.now();
    if (localStunned(now)) return; // v1.8: stun do Shock bloqueia ações
    // v1.9: com bomba na mão/mira (arremesso) não planta: Espaço/clique confirmam o arremesso.
    if (me.aimBombId) {
      Sound.synth('deny');
      return;
    }
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.ready <= 0) return; // nenhuma bomba pronta (contando as previstas)
    // A bomba padrão tem prioridade; com ela em campo, a próxima usa o estoque
    // extra (+bomba), que não recarrega. O NUKE só é lançado ao segurar o
    // botão por 0,45 s (sendNukeAt); o toque rápido planta sempre bomba comum
    // (o servidor faz a mesma escolha em placeBomb).
    const kind = st.defaultReady > 0 ? 'default' : 'extra';
    const L = S.local;
    // Mesma casa que o servidor usa: o chão sob o centro do jogador.
    const cx = Math.floor(L.x / TILE);
    const cy = Math.floor(L.y / TILE);
    if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) return;
    if (S.snap.map.charCodeAt(cy * COLS + cx) !== 48) return; // '0' = casa livre
    if (bombAtLocal(S.snap, cx, cy)) return;
    L.bombReq += 1;
    const req = L.bombReq;
    const range = kind === 'nuke' ? nukeRadiusForPlayer(me) : (me.range || 1);
    // v1.8: Robô Supercharged planta com pavio reduzido (−30%·p); Nuke fora.
    const fuseMs = localBombFuseMs(me, kind, now);
    L.bombs.push({
      req,
      x: cx,
      y: cy,
      range,
      kind,
      char: me.char || 'robo',
      placedAt: now,
      fuseMs,
      explodeAt: now + fuseMs,
      state: 'pending',
    });
    // Previsão local imediata (bomba desenhada, som e cooldown contando já).
    // O servidor valida e manda explodir; se recusar, bombDenied desfaz.
    if (kind === 'nuke') Sound.synth('blink');
    Sound.drop();
    S.rings.push({
      x: (cx + 0.5) * TILE, y: (cy + 0.5) * TILE + 10,
      r: kind === 'nuke' ? 9 : 6, maxR: kind === 'nuke' ? 30 : 20,
      life: 0, maxLife: kind === 'nuke' ? 0.3 : 0.22,
      color: kind === 'nuke' ? '255, 170, 70' : '200, 210, 235',
      width: kind === 'nuke' ? 3 : 2.5,
    });
    bombUi.lastSig = '';
    updateBombUi(now);
    sendLocalMove(true); // o servidor decide a casa da bomba com a posição mais recente
    sendMsg({ t: 'bomb', req });
  }

  // v2: lança o NUKE no ponto exato (ex, ey em px) capturado quando o botão
  // começou a ser segurado (0,45 s). O cliente prevê localmente (mesmo pavio
  // da bomba padrão, raio 2 + 0,25 por carga de +alcance, cai no pixel exato);
  // o servidor valida e confirma no snapshot. A casa ocupada é
  // (floor(ex/TILE), floor(ey/TILE)) e a distância máx. é a mesma do servidor.
  function sendNukeAt(ex, ey) {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    if (S.spectator || !S.you || !S.local.active) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    if (!$('overlay').classList.contains('hidden')) return;
    const me = localMe();
    if (!me || !me.alive || !me.inRound || (me.nuke || 0) <= 0) return;
    // v1.9: durante a mira de arremesso não dá para carregar/lançar NUKE.
    if (me.aimBombId) { Sound.synth('deny'); return; }
    if (!Number.isFinite(ex) || !Number.isFinite(ey) || ex < 0 || ey < 0 || ex > W || ey > H) return;
    const tx = Math.floor(ex / TILE);
    const ty = Math.floor(ey / TILE);
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return;
    const now = performance.now();
    reconcileLocalBombs(S.snap, now);
    const st = localBombStatus(S.snap, me, now);
    if (st.defaultReady <= 0 || (st.pendingNuke || 0) >= (me.nuke || 0)) return;
    if (S.snap.map && S.snap.map.charCodeAt(ty * COLS + tx) !== 48) {
      Sound.synth('deny');
      return;
    }
    if (bombAtLocal(S.snap, tx, ty)) {
      Sound.synth('deny');
      return;
    }
    const pcx = Math.floor(S.local.x / TILE);
    const pcy = Math.floor(S.local.y / TILE);
    if (Math.abs(tx - pcx) + Math.abs(ty - pcy) > NUKE_TARGET_MAX_DIST) {
      Sound.synth('deny');
      return;
    }
    const L = S.local;
    L.bombReq += 1;
    const req = L.bombReq;
    L.bombs.push({
      req,
      x: tx,
      y: ty,
      ex,
      ey,
      range: nukeRadiusForPlayer(me),
      kind: 'nuke',
      char: me.char || 'robo',
      placedAt: now,
      fuseMs: FUSE_MS,
      explodeAt: now + FUSE_MS,
      state: 'pending',
    });
    Sound.synth('blink');
    S.rings.push({
      x: ex, y: ey + 10, r: 9, maxR: 30,
      life: 0, maxLife: 0.32, color: '255, 170, 70', width: 3,
    });
    bombUi.lastSig = '';
    updateBombUi(now);
    sendMsg({ t: 'nuke', ex, ey, req });
  }