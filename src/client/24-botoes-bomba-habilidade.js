  // =========================================================================
  // Botão de bomba (desktop + toque)
  // Com bomba pronta o botão fica aceso; sem bombas prontas ele escurece e o
  // escurecimento some em sentido anti-horário (--p vai de 1 a 0) até a próxima
  // bomba ficar disponível. O número no canto inferior direito indica quantas
  // bombas estão prontas (0 se nenhuma).
  // =========================================================================
  const bombUi = { btns: [], lastSig: '' };

  function initBombUi() {
    bombUi.btns = [
      { el: $('bombBtn'), count: $('bombBtnCount') },
      { el: $('touchBomb'), count: $('touchBombCount') },
    ]
      .filter((b) => b.el && b.count)
      .map((b) => ({ ...b, ico: b.el.querySelector('.bomb-ico') }));
  }

  function updateBombUi(now) {
    const snap = S.snap;
    const me = S.you && !S.spectator && snap ? snap.players.find((p) => p.id === S.you.id) : null;
    const canPlay = S.screen === 'game' && !!snap && snap.phase === 'playing' && !!me && me.inRound && !!me.alive;
    let ready = 0;
    let p = 1;
    let cooling = false;
    let nukeLeft = 0;
    if (canPlay) {
      // v1.9: durante a mira o botão de bomba não planta (Espaço/clique
      // confirmam o arremesso), mas continua com a aparência normal — sem
      // cadeado/trava. Durante o voo da bomba arremessada o botão fica apagado
      // em CD 100% (todo escurecido); quando a bomba pousa, o CD começa a
      // andar do 100% ao 0% (plantLockLeft) e não planta nada até zerar.
      const st = localBombStatus(snap, me, now);
      ready = st.ready;
      nukeLeft = Math.max(0, (me.nuke || 0) - (st.pendingNuke || 0));
      if (ready === 0) {
        // Cooldown local: começa cheio no instante em que a bomba é solta e
        // esvazia com o relógio local (não espera o snapshot de confirmação).
        // v1.8: usa o pavio total daquela bomba (reduzido no Robô Supercharged).
        const fuseMs = st.remainingFuseMs || FUSE_MS;
        p = st.remaining == null ? 0 : Math.max(0, Math.min(1, st.remaining / fuseMs));
        cooling = true;
      }
    }
    // v1.9.1: o loop chama esta UI em 20 fps fixos; --p segue quantizado em
    // passos de 1/60 (e a assinatura evita escritas quando nada mudou).
    const pQ = Math.round(p * 60) / 60;
    const sig = [canPlay ? 1 : 0, ready, cooling ? 1 : 0, pQ.toFixed(3), nukeLeft].join('|');
    if (sig === bombUi.lastSig) return;
    bombUi.lastSig = sig;
    const dock = $('bombDock');
    // dock-off (e não hidden): no desktop a coluna de 240 px continua
    // reservada, então a arena não sai do centro quando o jogador morre.
    if (dock) dock.classList.toggle('dock-off', !canPlay);
    const touchControls = $('touchControls');
    if (touchControls) touchControls.classList.toggle('no-bomb', !canPlay);
    for (const b of bombUi.btns) {
      // v1.5: com NUKE armado o ícone do botão vira o símbolo radioativo.
      const armed = canPlay && nukeLeft > 0;
      b.el.classList.toggle('cooling', cooling);
      b.el.classList.toggle('has-ready', canPlay && ready > 0);
      b.el.classList.toggle('nuke-armed', armed);
      b.el.style.setProperty('--p', pQ.toFixed(3));
      b.el.setAttribute('aria-disabled', !canPlay || ready === 0 ? 'true' : 'false');
      if (b.ico) {
        // v2: por enquanto o botão de plantar bomba volta ao emoji original.
        const glyph = armed ? '☢️' : '💣';
        if (b.ico.textContent !== glyph) b.ico.textContent = glyph;
      }
      const plural = ready > 1 ? 's' : '';
      b.el.title = canPlay
        ? ready > 0
          ? armed
            ? `NUKE ×${nukeLeft}: segure 0,45 s para lançar · solte para plantar (${ready} pronta${plural})`
            : `Plantar bomba (${ready} pronta${plural})`
          : armed
            ? `Recarregando… NUKE ×${nukeLeft} armado`
            : 'Recarregando bomba…'
        : 'Plantar bomba';
      // v2: com NUKE armado o contador do próprio botão passa a mostrar a
      // quantidade de NUKEs (ícone radioativo ×N), não só o title.
      const txt = armed ? `×${nukeLeft}` : String(ready);
      if (b.count.textContent !== txt) b.count.textContent = txt;
    }
  }

  // =========================================================================
  // Botão de habilidade ativa (desktop + toque)
  // Mostra o ícone/nome do personagem, o anel de recarga (--p de 1 a 0) e o
  // tempo restante. Para o Boneco de Neve, com uma bomba congelada ao alcance
  // o botão avisa para andar contra ela (v1.4.2: o empurrão é manual).
  // =========================================================================
  const abilityUi = { btns: [], lastSig: '' };

  function initAbilityUi() {
    abilityUi.btns = [
      { el: $('abilityBtn'), ico: $('abilityIcon'), name: $('abilityName'), cd: $('abilityCd'), touch: false },
      { el: $('touchAbility'), ico: $('touchAbilityIcon'), name: $('touchAbilityName'), cd: $('touchAbilityCd'), touch: true },
    ].filter((b) => b.el && b.ico);
    for (const b of abilityUi.btns) {
      b.el.addEventListener('click', () => {
        soundUnlock();
        // v1.9: no celular, durante a mira o toque é tratado pelo joystick de
        // mira (arrastar lança, tocar sem arrastar cancela) — sem clique duplo.
        // v1.9.2: segurar o botão já inicia a mira/joystick no pointerdown.
        if (b.touch && (isLocalAiming() || touchGrabPending() || performance.now() < Aim.ignoreClickUntil)) return;
        sendAbility();
      });
    }
    setupAimStick();
  }

  // v1.9.2: no celular, segurar o botão da habilidade do Lançador já pega a
  // bomba e transforma o botão no joystick de mira (sem um toque separado).
  function canStartTouchGrab() {
    if (typeof document === 'undefined' || !document.body || !document.body.classList.contains('touch')) return false;
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return false;
    if (S.spectator || !S.you) return false;
    if (!Net.ws || Net.ws.readyState !== 1) return false;
    if (!$('overlay').classList.contains('hidden')) return false;
    if (Aim.touch || isLocalAiming() || Aim.pending) return false;
    const me = localMe();
    if (!me || !me.alive || !me.inRound || !isThrowChar(me.char) || me.aimBombId) return false;
    const now = performance.now();
    if (localStunned(now)) return false;
    const elapsed = Math.max(0, now - S.snapAt);
    return (me.abilityCd || 0) - elapsed <= 0;
  }

  // v1.9: joystick de mira do Lançador no celular. Só existe visualmente
  // enquanto o jogador local está mirando (o botão de habilidade vira o
  // joystick via CSS); arrastar aponta qualquer casa dentro do raio circular
  // de 3 casas (1–3 casas em qualquer direção), soltar fora da zona morta
  // lança e tocar sem arrastar cancela. v1.9.2: o gesto começa já no
  // pointerdown do botão (segurar → vira joystick → arrastar → soltar).
  function setupAimStick() {
    const wrap = $('touchAbilityWrap');
    const base = $('aimStickBase');
    if (!wrap || !base) return;
    const updateStick = (e) => {
      const t = Aim.touch;
      if (!t || t.pointerId !== e.pointerId) return;
      const dx = e.clientX - t.startX;
      const dy = e.clientY - t.startY;
      const raw = Math.hypot(dx, dy);
      const maxR = t.maxR;
      let kx = dx;
      let ky = dy;
      if (raw > maxR && raw > 0.001) {
        kx = (dx / raw) * maxR;
        ky = (dy / raw) * maxR;
      }
      const knob = $('aimStickKnob');
      if (knob) {
        knob.style.setProperty('--ax', kx.toFixed(1) + 'px');
        knob.style.setProperty('--ay', ky.toFixed(1) + 'px');
        knob.style.setProperty('--aim-mag', Math.min(1, raw / maxR).toFixed(3));
      }
      if (raw > t.dead) {
        // v1.9.1: direção livre em vetor unitário (raio circular) e a fração do
        // curso do joystick (fora da zona morta) como distância inteira (1 a
        // `range` casas); o resolvedor limita ao círculo do personagem, então
        // qualquer casa livre dentro do raio é alcançável, não só as 8 retas.
        const dirX = raw > 0.001 ? dx / raw : 0;
        const dirY = raw > 0.001 ? dy / raw : 0;
        const tt = Math.max(0, Math.min(1, (raw - t.dead) / Math.max(1, maxR - t.dead)));
        const range = Math.max(1, Math.floor(aimRangeOf(localMe())));
        t.dragging = true;
        t.dirX = dirX;
        t.dirY = dirY;
        t.distCells = Math.max(1, Math.min(range, 1 + Math.floor(Math.min(0.9999, tt) * range)));
        const hint = $('aimStickHint');
        if (hint) hint.textContent = `${t.distCells} casa${t.distCells > 1 ? 's' : ''} · solte`;
        base.classList.toggle('dir-up', t.dirY < 0);
        base.classList.toggle('dir-down', t.dirY > 0);
        base.classList.toggle('dir-left', t.dirX < 0);
        base.classList.toggle('dir-right', t.dirX > 0);
      } else {
        t.dragging = false;
        t.dirX = 0;
        t.dirY = 0;
        t.distCells = 0;
        const hint = $('aimStickHint');
        if (hint) hint.textContent = 'Arraste · toque cancela';
        base.classList.remove('dir-up', 'dir-down', 'dir-left', 'dir-right');
      }
    };
    const endStick = (e, release) => {
      const t = Aim.touch;
      if (!t || (e && e.pointerId != null && e.pointerId !== t.pointerId)) return;
      if (e) e.preventDefault();
      if (!release) {
        // pointercancel/lostpointercapture: só solta o dedo, continua mirando.
        resetTouchAim();
        return;
      }
      const now = performance.now();
      if (!isLocalAiming() && t.grab) {
        // v1.9.2: soltou antes de o snapshot confirmar a mira — guarda a
        // intenção; finishTouchGrabIfReleased decide ao ativar a mira.
        t.down = false;
        t.dragging = t.dragging && t.distCells > 0;
        try {
          if (wrap.hasPointerCapture && wrap.hasPointerCapture(t.pointerId)) wrap.releasePointerCapture(t.pointerId);
        } catch (_) { /* ignora */ }
        return;
      }
      if (t.dragging && t.distCells > 0) {
        const target = computeAimTarget(now);
        resetTouchAim();
        Aim.ignoreClickUntil = now + 450;
        confirmThrowAim(target);
      } else {
        resetTouchAim();
        Aim.ignoreClickUntil = now + 450;
        sendAbility(); // soltou sem apontar = larga a bomba na mesma casa
      }
    };
    wrap.addEventListener('pointerdown', (e) => {
      if (Aim.touch && Aim.touch.pointerId !== e.pointerId) return;
      if (!isLocalAiming()) {
        // v1.9.2: segurar o botão de habilidade no celular já pega a bomba e
        // vira o joystick de mira; o mesmo dedo arrasta e solta para lançar
        // (ou solta parado para largar a bomba na casa atual).
        if (!canStartTouchGrab()) return;
        if (!e.target || !e.target.closest || !e.target.closest('#touchAbility')) return;
        e.preventDefault();
        soundUnlock();
        // Mostra a base já centrada no ponto do toque (joystick flutuante).
        wrap.classList.add('arming', 'dragging');
        base.classList.add('active');
        centerAimBaseAt(e.clientX, e.clientY);
        const br = base.getBoundingClientRect();
        const maxR = Math.max(24, (br.width || 96) * 0.34);
        const now = performance.now();
        Aim.touch = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          maxR,
          dead: Math.max(8, maxR * 0.24),
          dragging: false,
          dirX: 0,
          dirY: 0,
          distCells: 0,
          grab: true,
          down: true,
          startedAt: now,
        };
        Aim.ignoreClickUntil = now + 600;
        try {
          wrap.setPointerCapture(e.pointerId);
        } catch (_) { /* ignora */ }
        updateStick(e);
        sendAbility(); // pega a bomba e entra em mira (servidor autoritativo)
        return;
      }
      e.preventDefault();
      soundUnlock();
      wrap.classList.add('dragging');
      base.classList.add('active');
      // Base flutuante: o centro vai para onde o dedo tocou (como no movimento).
      centerAimBaseAt(e.clientX, e.clientY);
      const r = base.getBoundingClientRect();
      const maxR = Math.max(24, r.width * 0.34);
      Aim.touch = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        maxR,
        dead: Math.max(8, maxR * 0.24),
        dragging: false,
        dirX: 0,
        dirY: 0,
        distCells: 0,
      };
      try {
        wrap.setPointerCapture(e.pointerId);
      } catch (_) { /* ignora */ }
      updateStick(e);
    });
    wrap.addEventListener('pointermove', (e) => {
      if (!Aim.touch || Aim.touch.pointerId !== e.pointerId) return;
      e.preventDefault();
      updateStick(e);
    });
    wrap.addEventListener('pointerup', (e) => endStick(e, true));
    wrap.addEventListener('pointercancel', (e) => endStick(e, false));
    wrap.addEventListener('lostpointercapture', (e) => {
      // lostpointercapture depois de um pointerup normal não deve cancelar o
      // lançamento já tratado; só limpa se o toque ainda estiver ativo (ou
      // seja, se o dedo não soltou de propósito aguardando a confirmação).
      if (Aim.touch && Aim.touch.pointerId === e.pointerId && Aim.touch.down !== false) resetTouchAim();
    });
    wrap.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function updateAbilityUi(now) {
    const snap = S.snap;
    const me = S.you && !S.spectator && snap ? snap.players.find((p) => p.id === S.you.id) : null;
    const canPlay = S.screen === 'game' && !!snap && snap.phase === 'playing' && !!me && me.inRound && me.alive;
    const ci = charInfo(me ? me.char : 'robo');
    const elapsed = Math.max(0, now - S.snapAt);
    const cdLeft = canPlay ? Math.max(0, (me.abilityCd || 0) - elapsed) : 0;
    const shieldLeft = canPlay ? Math.max(0, (me.shieldLeft || 0) - elapsed) : 0;
    let pushable = false;
    if (canPlay && ci.abilityKind === 'freeze') {
      const px = S.local.active ? S.local.x : (me.x != null ? me.x : (me.cx + 0.5) * TILE);
      const py = S.local.active ? S.local.y : (me.y != null ? me.y : (me.cy + 0.5) * TILE);
      for (const b of snap.bombs || []) {
        const fl = Math.max(0, (b.frozenLeft != null ? b.frozenLeft : b.left || 0) - elapsed);
        if (!b.frozen || fl <= 0) continue;
        const bx = (b.x + 0.5) * TILE;
        const by = (b.y + 0.5) * TILE;
        if (Math.hypot(bx - px, by - py) <= TILE * 1.55) {
          pushable = true;
          break;
        }
      }
    }
    const cooling = canPlay && cdLeft > 0 && !pushable;
    // v1.4.1: bomba congelada ainda no mapa (a recarga só começa quando ela explode).
    const freezing = canPlay && ci.abilityKind === 'freeze' && !!me.freezing && !pushable && !cooling;
    // v1.9: habilidade de arremesso — mira ativa (Espaço/clique lança, E
    // cancela); depois do arremesso vale a recarga normal da habilidade.
    const aiming = canPlay && ci.abilityKind === 'throw' && !!me.aimBombId;
    const cdTotal = Math.max(1, ci.cooldownMs || 1);
    const p = cooling ? Math.min(1, Math.max(0, cdLeft / cdTotal)) : 0;
    // v1.9.1: mesma cadência de 20 fps fixos e quantizador do botão de bomba
    // (passos de 1/60 no anel).
    const pQ = Math.round(p * 60) / 60;
    const cdSec = cdLeft > 0 ? Math.ceil(cdLeft / 1000) : 0;
    const sig = [
      canPlay ? 1 : 0, ci.id, cooling ? 1 : 0, freezing ? 1 : 0, pQ.toFixed(3),
      shieldLeft > 0 ? 1 : 0, cdSec, aiming ? 1 : 0, pushable ? 1 : 0,
    ].join('|');
    if (sig === abilityUi.lastSig) return;
    abilityUi.lastSig = sig;
    for (const b of abilityUi.btns) {
      b.el.classList.toggle('cooling', cooling);
      b.el.classList.toggle('has-ready', canPlay && !cooling && !aiming);
      b.el.classList.toggle('shield-up', shieldLeft > 0);
      b.el.classList.toggle('aiming-btn', aiming);
      b.el.style.setProperty('--p', pQ.toFixed(3));
      b.el.setAttribute('aria-disabled', canPlay ? 'false' : 'true');
      if (b.ico.dataset.icon !== ci.abilityIcon) {
        b.ico.dataset.icon = ci.abilityIcon;
        b.ico.innerHTML = uiIcon(ci.abilityIcon);
      }
      let status = '';
      if (!canPlay) status = 'Habilidade';
      else if (aiming) status = 'Mirando';
      else if (shieldLeft > 0) status = `Escudo ${Math.ceil(shieldLeft / 1000)}s`;
      else if (cooling) status = `${cdSec}s`;
      else if (freezing) status = 'Bomba congelada';
      else status = pushable ? 'Ande contra a bomba' : 'Pronta';
      if (b.name) b.name.textContent = aiming ? 'Cancelar mira' : ci.abilityName;
      if (b.cd) {
        // Desktop: tecla "E habilidade" ou tempo restante. Toque: estado legível
        // (nome já fica no rótulo abaixo do botão; aqui vai o status/tempo).
        b.cd.textContent = b.touch
          ? status || 'Pronta'
          : !canPlay
            ? 'E habilidade'
            : aiming
              ? 'E cancelar'
              : cooling
                ? `${cdSec}s`
                : shieldLeft > 0
                  ? `Escudo ${Math.ceil(shieldLeft / 1000)}s`
                  : freezing
                    ? 'Congelada'
                    : 'E habilidade';
      }
      const title = aiming
        ? `${ci.abilityName} — mirando: Espaço ou clique lança, E cancela`
        : cooling
          ? `${ci.abilityName} recarregando (${cdSec} s)`
          : freezing
            ? `${ci.abilityName} — aguarde a bomba congelada explodir`
            : `${ci.abilityName} — ${ci.abilityDesc} (E)`;
      b.el.title = title;
      b.el.setAttribute(
        'aria-label',
        canPlay ? (aiming ? `${ci.abilityName}: mirando — Espaço lança, E cancela` : `${ci.abilityName}: ${status}`) : `Habilidade de ${ci.name}`
      );
    }
  }

