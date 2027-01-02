  // =========================================================================
  // Helpers de interface
  // =========================================================================
  let toastTimer = null;
  function toast(text, ms = 2800) {
    const el = $('toast');
    el.textContent = text;
    el.classList.remove('hidden');
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  // =========================================================================
  // Pausa do que está fora da tela (viewport)
  // - isOnScreen(el): teste síncrono usado pelos canvas/loops para não
  //   atualizar nem desenhar quando o próprio elemento saiu da viewport.
  // - OffscreenAnim: IntersectionObserver marca .anim-offscreen em qualquer
  //   elemento sem interseção com a tela; o CSS pausa a animação do elemento
  //   e dos pseudo-elementos. Um MutationObserver observa também os nós
  //   criados depois (cards, salas, modais, HUD), então vale de forma geral.
  // =========================================================================
  const OFFSCREEN_ANIM_CLASS = 'anim-offscreen';
  function isOnScreen(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 &&
      r.right > 0 && r.left < window.innerWidth &&
      r.bottom > 0 && r.top < window.innerHeight;
  }
  const OffscreenAnim = (() => {
    let io = null;
    let mo = null;
    const watched = new WeakSet();
    function watch(el) {
      if (!io || !el || el.nodeType !== 1 || watched.has(el)) return;
      watched.add(el);
      io.observe(el);
    }
    function watchTree(root) {
      if (!root || root.nodeType !== 1) return;
      watch(root);
      if (!root.querySelectorAll) return;
      const list = root.querySelectorAll('*');
      for (let i = 0; i < list.length; i++) watch(list[i]);
    }
    function start() {
      if (io || typeof IntersectionObserver !== 'function') return;
      io = new IntersectionObserver((entries) => {
        for (let i = 0; i < entries.length; i++) {
          const en = entries[i];
          en.target.classList.toggle(OFFSCREEN_ANIM_CLASS, !en.isIntersecting);
        }
      });
      watchTree(document.body);
      if (typeof MutationObserver !== 'function') return;
      mo = new MutationObserver((muts) => {
        for (let i = 0; i < muts.length; i++) {
          const added = muts[i].addedNodes;
          for (let j = 0; j < added.length; j++) watchTree(added[j]);
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
    return { start };
  })();

  // Ajusta a arena ao espaço que sobra de verdade na tela: mede a topbar e o
  // HUD (que podem quebrar em duas linhas conforme o nº de jogadores/tela) e
  // injeta o "--arena-chrome" usado no cálculo da largura/altura da arena.
  let arenaChrome = '';
  function isDesktopLayout() {
    return window.matchMedia('(min-width: 981px)').matches && !document.body.classList.contains('touch');
  }
  function fitArena() {
    if (S.screen !== 'game') return;
    const shell = document.querySelector('.arena-shell');
    const topbar = document.querySelector('.topbar');
    const side = $('gameSide');
    const main = $('gameMain');
    const dock = $('bombDock');
    const hint = document.querySelector('.keys-hint');
    const screenEl = $('screen-game');
    if (!shell || !topbar || !side || !main || !screenEl) return;
    const ss = getComputedStyle(screenEl);
    const ms = getComputedStyle(main);
    const isTouch = document.body.classList.contains('touch');
    const isLandscape = window.matchMedia('(orientation: landscape)').matches;
    // v2 (paisagem no toque): a topbar vira um cluster flutuante e o placar /
    // rodada / selos vão para os cantos livres dos gutters (fora do fluxo),
    // então a arena usa a altura inteira — só as margens de segurança e as
    // safe areas de tela cheia/app instalado entram na conta.
    const landTouch = isTouch && isLandscape;
    let used = 0;
    const appEl = $('app');
    const appPad = appEl ? getComputedStyle(appEl) : null;
    const safePad = appPad ? (parseFloat(appPad.paddingTop) || 0) + (parseFloat(appPad.paddingBottom) || 0) : 0;
    if (landTouch) {
      used = safePad;
    } else {
      used =
        topbar.offsetHeight +
        (parseFloat(ms.paddingTop) || 0) +
        (parseFloat(ms.paddingBottom) || 0) +
        (parseFloat(ss.paddingBottom) || 0) +
        8 +
        safePad;
      if (!isDesktopLayout()) {
        const sideStyle = getComputedStyle(side);
        used += side.offsetHeight + (parseFloat(sideStyle.marginBottom) || 0) + 8;
        if (!isTouch) {
          if (dock && getComputedStyle(dock).display !== 'none') used += dock.offsetHeight + 8;
          if (hint && getComputedStyle(hint).display !== 'none') used += hint.offsetHeight + 2;
        } else {
          // v1.4.2: no celular em pé o joystick/botões ficam empilhados embaixo
          // da arena e entram na conta; em paisagem eles são absolutos nas
          // laterais (position:absolute) e não gastam altura.
          const tc = $('touchControls');
          if (tc) {
            const ts = getComputedStyle(tc);
            if (ts.display !== 'none' && ts.position !== 'absolute') {
              // v1.5: margens automáticas centralizam os controles no espaço
              // vazio; só a altura deles entra na conta (sem ler margem usada).
              used += tc.offsetHeight + 6;
            }
          }
        }
      } else if (document.documentElement.getAttribute('data-ambient') === 'lab') {
        // Laboratório Abandonado no computador: o dock de habilidade/bomba
        // fica abaixo da arena (a ala leste ocupa o espaço à direita), então
        // a altura dele entra no --arena-chrome para tudo caber na tela.
        if (dock && getComputedStyle(dock).display !== 'none') used += dock.offsetHeight + 8;
      }
      // Espectador: faixa "ASSISTINDO" acima da arena (padding-top de .arena-shell)
      if (document.body.classList.contains('spectating')) used += 46;
    }
    // v1.5.1.1/v2: em paisagem os controles de toque ficam nas laterais; mede
    // cada lado separadamente (joystick à esquerda; habilidade + rótulo +
    // bomba à direita) e injeta --touch-left/--touch-right: a arena é
    // centralizada no vão livre entre os dois clusters, com folga dos dois
    // lados, em vez de reservar duas faixas iguais (que desperdiçavam largura
    // em telas como 667×375).
    let gutter = 0;
    if (document.body.classList.contains('touch') && window.matchMedia('(orientation: landscape)').matches) {
      const tc = $('touchControls');
      const joy = $('joystick');
      const wrap = $('touchAbilityWrap');
      const bomb = $('touchBomb');
      const label = wrap ? wrap.querySelector('.touch-ability-label') : null;
      const gap = 8; // folga mínima entre a arena e os controles
      let leftSpace = 0;
      let rightSpace = 0;
      if (tc && joy && wrap && bomb && getComputedStyle(tc).display !== 'none' && getComputedStyle(tc).position === 'absolute') {
        const jr = joy.getBoundingClientRect();
        const wr = wrap.getBoundingClientRect();
        const br = bomb.getBoundingClientRect();
        const lr = label ? label.getBoundingClientRect() : null;
        const rightClusterLeft = Math.min(wr.left, br.left, lr && lr.width > 0 ? lr.left : Infinity);
        leftSpace = Math.ceil(Math.max(0, jr.right) + gap);
        rightSpace = Math.ceil(Math.max(0, window.innerWidth - rightClusterLeft) + gap);
      } else if (landTouch) {
        // Espectador (controles ocultos): mantém faixas laterais para as
        // colunas de HUD (rodada/selos à esquerda, cards à direita).
        const w = window.innerWidth;
        leftSpace = Math.round(Math.min(168, Math.max(128, w * 0.19)));
        rightSpace = Math.round(Math.min(188, Math.max(156, w * 0.223)));
      }
      if (leftSpace || rightSpace) {
        gutter = leftSpace + rightSpace;
        const lVal = leftSpace + 'px';
        const rVal = rightSpace + 'px';
        if (screenEl.style.getPropertyValue('--touch-left') !== lVal) screenEl.style.setProperty('--touch-left', lVal);
        if (screenEl.style.getPropertyValue('--touch-right') !== rVal) screenEl.style.setProperty('--touch-right', rVal);
      }
    }
    const gutterVal = gutter ? `${gutter}px` : '0px';
    if (screenEl.style.getPropertyValue('--touch-gutter') !== gutterVal) {
      screenEl.style.setProperty('--touch-gutter', gutterVal);
      if (typeof MapFx !== 'undefined' && MapFx) MapFx.invalidate();
    }
    // Em paisagem no toque a arena pode usar a altura toda (sem o piso de 60px).
    const val = Math.max(landTouch ? 4 : 60, Math.ceil(used) + 4) + 'px';
    if (val !== arenaChrome) {
      arenaChrome = val;
      shell.style.setProperty('--arena-chrome', val);
      if (typeof MapFx !== 'undefined' && MapFx) MapFx.invalidate();
    }
    // Laboratório no computador: o dock horizontal abaixo da arena usa a
    // mesma largura da arena (fica centralizado embaixo dela).
    if (isDesktopLayout() && document.documentElement.getAttribute('data-ambient') === 'lab') {
      const aw = Math.round(shell.getBoundingClientRect().width) + 'px';
      if (main.style.getPropertyValue('--lab-arena-w') !== aw) main.style.setProperty('--lab-arena-w', aw);
    }
    // v1.10: com o --arena-chrome aplicado, o canvas da arena se redimensiona
    // para o tamanho CSS realmente exibido × DPR (só quando o DPR alvo muda).
    syncArenaCanvas();
    // v1.12: o fit mudou o layout do HUD/arena; os rects em cache do MapFx
    // (arena/frente) são remedidos na próxima pintura.
    if (typeof MapFx !== 'undefined' && MapFx && MapFx.invalidate) MapFx.invalidate();
  }

  // v1.10: mudanças de HUD/selo (snapshot 20 Hz, relógio, contagem regressiva)
  // apenas agendam UM fitArena no próximo rAF em vez de forçar layout síncrono
  // dentro do handler do WebSocket ou do quadro.
  let fitArenaQueued = 0;
  function scheduleFitArena() {
    if (fitArenaQueued) return;
    fitArenaQueued = window.requestAnimationFrame(() => {
      fitArenaQueued = 0;
      if (S.screen !== 'game') return;
      arenaVisibleAt = 0;
      fitArena();
    });
  }

  // Recalcula o espaço útil da tela (arena x topbar/HUD/controles) e volta a
  // página para o topo — no celular a página fica travada, sem rolagem.
  function fitLayout() {
    if (document.body.classList.contains('touch')) {
      try { window.scrollTo(0, 0); } catch (_) { /* ignora */ }
    }
    arenaChrome = '';
    fitArena();
  }

  function showScreen(name) {
    if (S.screen === name) return;
    if (name === 'lobby' || name === 'game') preloadMatchArt();
    // Ao deixar a tela de partida (lobby/menu) nenhum som dela continua.
    if (S.screen === 'game' && name !== 'game') Sound.stopAll(0);
    S.screen = name;
    document.body.dataset.screen = name;
    updateNameChip();
    if (name === 'menu') applyBaseTheme();
    else applyMapTheme(activeMapId());
    for (const s of ['menu', 'lobby', 'game']) {
      $('screen-' + s).classList.toggle('active', s === name);
    }
    if (name === 'game') {
      const ae = document.activeElement;
      if (ae && typeof ae.blur === 'function') ae.blur();
      fitArena();
      // v1.10: liga o loop (que fica parado em menu/lobby) já com desenho
      // imediato e sem herdar o congelamento do overlay de fim de rodada.
      nextTickAt = 0;
      arenaVisibleAt = 0;
      arenaFrozen = false;
      ensureLoop();
    } else {
      // v1.10: fora da partida o rAF para (menu/lobby não precisam dele: as
      // animações de UI são CSS) e o MapFx/ambiente limpam as camadas uma vez.
      stopLoop();
      if (ambientCv) {
        ambientCv = null;
        ambientC = null;
        lastAmbientAt = 0;
      }
      if (typeof MapFx !== 'undefined' && MapFx) MapFx.frame(performance.now());
    }
    window.scrollTo(0, 0);
  }

  function setMenuMsg(text, info = false) {
    const el = $('menuMsg');
    el.textContent = text || '';
    el.classList.toggle('info', !!info);
  }

  function setMenuBusy(busy, text) {
    for (const id of ['btnMenuCreate', 'btnMenuJoin', 'btnJoin', 'btnInviteEnter', 'btnRefreshRooms']) {
      const el = $(id);
      if (el) el.disabled = busy;
    }
    if (busy && text) setMenuMsg(text, true);
  }

  function setLobbyMsg(text, info = false) {
    const el = $('lobbyMsg');
    el.textContent = text || '';
    el.classList.toggle('info', !!info);
  }

  function setConnBanner(show, text) {
    const el = $('connBanner');
    el.classList.toggle('hidden', !show);
    if (show && text) el.textContent = text;
  }

  function clearRoomUrl() {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch (_) {
      /* ignora */
    }
  }

  // Modo convite do menu: aberto por ?sala=XXXX. Mostra só o convite (o código
  // já veio no link) e os botões de voltar ao início ou criar a própria sala.
  function enterInviteMode(code) {
    S.inviteCode = code;
    closeJoinPanel();
    const menu = $('screen-menu');
    if (menu) menu.classList.add('invite-mode');
    if ($('inviteCodeBig')) $('inviteCodeBig').textContent = code;
    if ($('inputCode')) $('inputCode').value = code;
    if ($('inviteName')) $('inviteName').textContent = profileName();
    if ($('joinBadge')) $('joinBadge').textContent = 'CONVITE RECEBIDO';
    if ($('joinTitle')) $('joinTitle').textContent = 'Entrar pelo convite';
    if ($('joinSub')) $('joinSub').textContent = 'Entre na sala do seu amigo com o nome do seu perfil.';
  }

  function exitInviteMode(opts) {
    const keepUrl = !!(opts && opts.keepUrl);
    S.inviteCode = '';
    const menu = $('screen-menu');
    if (menu) menu.classList.remove('invite-mode');
    if ($('inputCode')) $('inputCode').value = '';
    if (!keepUrl) clearRoomUrl();
  }

  // -------------------------------------------------------------------------
  // Perfil (nome e foto salvos no navegador) e seletor de foto por cima
  // -------------------------------------------------------------------------
  let profileDraftChar = null;

  function normalizeProfileChar(raw) {
    return typeof CHARS !== 'undefined' && CHARS && CHARS[raw] ? raw : 'robo';
  }

  function profileName() {
    return validName(S.profile.name);
  }

  // v1.9.3: nome e foto de perfil ficam travados durante a partida.
  function profileLocked() {
    return S.screen === 'game';
  }

  function updateNameChip() {
    const btn = $('btnName');
    const txt = $('nameChipText');
    if (!btn || !txt) return;
    const saved = storeGet('bombarena_name');
    const name = validName(S.profile.name || '');
    const has = !!(saved || (S.profile.name && S.profile.name.trim()));
    const locked = profileLocked();
    txt.textContent = has ? name : 'Definir nome';
    btn.classList.toggle('empty', !has);
    btn.classList.toggle('locked', locked);
    btn.disabled = locked;
    btn.title = locked
      ? `Você é ${name}`
      : has
        ? `Você é ${name} — clique para trocar nome e foto de perfil`
        : 'Definir seu nome e foto de perfil';
    btn.setAttribute('aria-label', btn.title);
    syncMenuAvatar();
    if ($('inviteName')) $('inviteName').textContent = has ? name : 'Jogador';
  }

  // A foto escolhida fica num rascunho até salvar o perfil; a telinha de
  // escolha mostra só os ícones, sem nomes.
  function renderProfileAvatar() {
    const img = $('profileAvatarImg');
    if (!img) return;
    const id = normalizeProfileChar(profileDraftChar || S.profile.char);
    const src = charArtUrl(id);
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
  }

  function renderAvatarPicker() {
    const box = $('avatarPics');
    if (!box) return;
    const current = normalizeProfileChar(profileDraftChar || S.profile.char);
    const ids =
      typeof CHAR_ORDER !== 'undefined' && CHAR_ORDER.length
        ? CHAR_ORDER
        : Object.keys(typeof CHARS !== 'undefined' && CHARS ? CHARS : {});
    box.innerHTML = ids
      .map((id, i) => {
        const on = id === current;
        return `<button class="pic-opt${on ? ' is-active' : ''}" type="button" data-profile-pic="${esc(id)}" aria-pressed="${on ? 'true' : 'false'}" aria-label="Foto de perfil ${i + 1}"><span class="pic-disc" aria-hidden="true"><img src="${esc(charArtUrl(id))}" alt="" width="72" height="72" draggable="false"></span><span class="pic-check" aria-hidden="true">${uiIcon('check')}</span></button>`;
      })
      .join('');
  }

  function openAvatarModal() {
    const modal = $('avatarModal');
    if (!modal || profileLocked()) return;
    renderAvatarPicker();
    modal.classList.remove('hidden');
  }

  function closeAvatarModal(silent) {
    const modal = $('avatarModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    const nm = $('nameModal');
    if (silent || !nm || nm.classList.contains('hidden')) return;
    const back = $('btnProfilePic');
    if (!back) return;
    setTimeout(() => {
      if ($('nameModal') && !$('nameModal').classList.contains('hidden') && modal.classList.contains('hidden')) {
        try {
          back.focus({ preventScroll: true });
        } catch (_) {
          /* ignora */
        }
      }
    }, 0);
  }

  function selectProfilePicture(raw) {
    if (profileLocked()) return;
    const id = normalizeProfileChar(raw);
    const changed = id !== normalizeProfileChar(profileDraftChar || S.profile.char);
    profileDraftChar = id;
    renderProfileAvatar();
    if (changed) {
      soundUnlock();
      Sound.selChar(id);
    }
    closeAvatarModal();
  }

  function openNameModal(force) {
    if (profileLocked()) {
      if (!force) toast('Não dá para trocar nome ou foto durante a partida.', 2200);
      return;
    }
    S.nameForced = !!force;
    const modal = $('nameModal');
    const input = $('inputName');
    profileDraftChar = normalizeProfileChar(S.profile.char);
    closeAvatarModal(true);
    input.value = S.profile.name || '';
    $('nameMsg').textContent = '';
    $('btnNameCancel').classList.toggle('hidden', !!force);
    $('btnNameSave').textContent = force ? 'Salvar e continuar' : 'Salvar perfil';
    renderProfileAvatar();
    modal.classList.remove('hidden');
    fitModalToViewport(modal);
    setTimeout(() => {
      try {
        input.focus();
        input.select();
      } catch (_) {
        /* ignora */
      }
      fitModalToViewport(modal);
    }, 40);
  }

  function closeNameModal() {
    if (S.nameForced) return;
    closeAvatarModal(true);
    profileDraftChar = null;
    resetModalViewport($('nameModal'));
    $('nameModal').classList.add('hidden');
  }

  function saveName(raw) {
    if (profileLocked()) return;
    const clean = String(raw || '').replace(/[<>]/g, '').trim().slice(0, 14);
    if (!clean) {
      $('nameMsg').textContent = 'Digite um nome para continuar.';
      $('inputName').focus();
      return;
    }
    const name = clean;
    const chosenPic = profileDraftChar ? normalizeProfileChar(profileDraftChar) : null;
    S.profile.name = name;
    S.nameForced = false;
    profileDraftChar = null;
    closeAvatarModal(true);
    if (chosenPic && chosenPic !== normalizeProfileChar(S.profile.char)) selectChar(chosenPic);
    storeSet('bombarena_name', name);
    resetModalViewport($('nameModal'));
    $('nameModal').classList.add('hidden');
    updateNameChip();
    if (S.session) {
      S.session.name = name;
      if (!S.session.spectator) sendMsg({ t: 'rename', name });
    }
    if (S.inviteCode && $('inviteName')) $('inviteName').textContent = name;
    toast(`Perfil salvo: ${name}`, 1800);
    if (S.pendingCreate) {
      const pending = S.pendingCreate;
      S.pendingCreate = null;
      startCreate(pending);
    }
  }

  // v1.7.0: ícone de UI do sprite /assets/ui/icons.svg (currentColor).
  function uiIcon(name, cls) {
    return '<svg class="icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/ui/icons.svg?v=2#i-' + name + '"></use></svg>';
  }

  function updateSoundBtn() {
    const btn = $('btnSound');
    if (!btn) return;
    btn.innerHTML = uiIcon(S.soundOn ? 'sound-on' : 'sound-off');
    btn.classList.toggle('muted', !S.soundOn);
    btn.title = S.soundOn ? 'Desligar sons' : 'Ligar sons';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', S.soundOn ? 'false' : 'true');
  }

  // v1.5: modal de áudio (engrenagem no canto superior direito). Cada faixa
  // tem uma barra (0–100) e um botão de mudo; o mudo geral é o mesmo do botão
  // de som da topbar. Tudo fica salvo em localStorage.
  function renderAudioModal() {
    const rows = document.querySelectorAll('#audioRows [data-audio]');
    if (!rows.length) return;
    rows.forEach((row) => {
      const ch = row.getAttribute('data-audio');
      const slider = row.querySelector('[data-audio-slider]');
      const valEl = row.querySelector('.audio-val');
      const btn = row.querySelector('[data-audio-mute]');
      const val = ch === 'master' ? AudioState.master : ch === 'music' ? AudioState.music : AudioState.sfx;
      const muted = ch === 'master' ? !S.soundOn : ch === 'music' ? AudioState.muteMusic : AudioState.muteSfx;
      if (slider) {
        if (document.activeElement !== slider) slider.value = String(val);
        slider.style.setProperty('--fill', val + '%');
        slider.setAttribute('aria-valuetext', `${val}%${muted ? ' (mudo)' : ''}`);
      }
      if (valEl) valEl.textContent = muted ? `${val}% · mudo` : `${val}%`;
      row.classList.toggle('muted', muted);
      if (btn) {
        btn.innerHTML = uiIcon(muted ? 'sound-off' : ch === 'music' ? 'music' : 'sound-on');
        btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
        const base =
          ch === 'master' ? 'Silenciar tudo' : ch === 'music' ? 'Silenciar música' : 'Silenciar efeitos sonoros';
        btn.title = muted ? base.replace('Silenciar', 'Ativar') : base;
        btn.setAttribute('aria-label', btn.title);
      }
    });
  }

  function openAudioModal() {
    const m = $('audioModal');
    if (!m) return;
    releaseAllInputs();
    renderAudioModal();
    m.classList.remove('hidden');
    fitModalToViewport(m);
  }

  function closeAudioModal() {
    const m = $('audioModal');
    if (!m || m.classList.contains('hidden')) return;
    resetModalViewport(m);
    m.classList.add('hidden');
  }

  let audioSaveTimer = 0;

  function clearAudioSaveTimer() {
    if (audioSaveTimer) {
      clearTimeout(audioSaveTimer);
      audioSaveTimer = 0;
    }
  }

  function scheduleAudioSave() {
    if (audioSaveTimer) return;
    audioSaveTimer = setTimeout(() => {
      audioSaveTimer = 0;
      AudioState.save();
    }, 200);
  }

  function flushAudioSave() {
    clearAudioSaveTimer();
    AudioState.save();
  }

  // Atualiza só a linha da faixa durante o arrasto (sem redesenhar o modal
  // inteiro nem trocar ícones/HTML a cada passo).
  function updateAudioRow(ch) {
    if (ch !== 'master' && ch !== 'music' && ch !== 'sfx') return;
    const row = document.querySelector('#audioRows [data-audio="' + ch + '"]');
    if (!row) return;
    const val = ch === 'master' ? AudioState.master : ch === 'music' ? AudioState.music : AudioState.sfx;
    const muted = ch === 'master' ? !S.soundOn : ch === 'music' ? AudioState.muteMusic : AudioState.muteSfx;
    const slider = row.querySelector('[data-audio-slider]');
    const valEl = row.querySelector('.audio-val');
    if (slider) {
      if (document.activeElement !== slider) slider.value = String(val);
      slider.style.setProperty('--fill', val + '%');
      slider.setAttribute('aria-valuetext', `${val}%${muted ? ' (mudo)' : ''}`);
    }
    if (valEl) valEl.textContent = muted ? `${val}% · mudo` : `${val}%`;
    row.classList.toggle('muted', muted);
  }

  function audioChanged(playUi) {
    clearAudioSaveTimer();
    AudioState.save();
    // Ações discretas (botão de som/mudo): aplica a rampa na hora.
    Sound.applyAudio(0.03, true);
    // Se a música voltou a ficar audível, pré-carrega a trilha do mapa atual.
    Sound.preloadMusic();
    updateSoundBtn();
    renderAudioModal();
    // v1.5.2.4: o som de ligar só toca quando o áudio volta a ficar ligado;
    // desligar é silencioso (sem arquivo de desligar).
    if (playUi && S.soundOn) Sound.ui('soundOn');
  }

  // `commit` = evento change/fim do arrasto. Durante o arrasto (input) o ganho
  // é coalescido por frame em Sound.applyAudio, a persistência é adiada e a
  // prévia macia (volume_preview.ogg) é limitada a uma voz a cada 100 ms.
  function setAudioChannel(ch, value, commit) {
    if (ch !== 'master' && ch !== 'music' && ch !== 'sfx') return false;
    const v = clampVol(value, 100);
    const prev = AudioState[ch];
    const changed = prev !== v;
    if (changed) {
      AudioState[ch] = v;
      updateAudioRow(ch);
      Sound.applyAudio(0.05);
      Sound.previewVolume(ch);
      scheduleAudioSave();
    }
    if (commit) {
      Sound.applyAudio(0.05, true);
      flushAudioSave();
    }
    return changed;
  }

  function toggleAudioMute(ch) {
    soundUnlock();
    if (ch === 'master') S.soundOn = !S.soundOn;
    else if (ch === 'music') AudioState.muteMusic = !AudioState.muteMusic;
    else if (ch === 'sfx') AudioState.muteSfx = !AudioState.muteSfx;
    else return;
    // v1.5.2.4: mudo/ativar faixa no modal não toca som de UI.
    audioChanged(false);
  }

  // =========================================================================
  // Ajuda (wiki): guia rápido em estilo wiki — índice lateral, artigos com
  // mídia carregada sob demanda, seletores de personagem/arena, pesquisa e
  // links internos. O histórico de novidades fica no modal próprio (Novidades).
  // =========================================================================
  const HELP_TABS = ['basico', 'poderes', 'personagens', 'arenas', 'salas'];
  let helpActiveTab = 'basico';
  let helpChar = 'robo';
  let helpMap = 'arena-voltaica';
  let helpRaid = 'robo';

  function openHelp() {
    const modal = $('helpModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    resetHelpSearch();
    selectHelpTab(helpActiveTab);
  }
  function closeHelp() {
    const modal = $('helpModal');
    if (!modal) return;
    modal.classList.add('hidden');
    // v1.13 (consumo): descarrega os GIFs ao fechar para não continuarem
    // animando escondidos; ao reabrir a aba ativa recarrega do cache.
    unloadHelpMedia(modal);
    hideHelpSearch();
  }

  function loadHelpMedia(root) {
    if (!root) return;
    const imgs = root.querySelectorAll('img[data-src]');
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      // Variantes dentro de subpainéis ocultos (personagem/arena/raio) só
      // carregam quando ficarem visíveis.
      if (img.closest && img.closest('[hidden]')) continue;
      const src = img.getAttribute('data-src');
      if (!src) continue;
      img.removeAttribute('data-src');
      img.setAttribute('src', src);
    }
  }

  // Devolve os GIFs de uma área aos dados (sem src) para o navegador parar de
  // decodificar/animar mídia que não está visível.
  function unloadHelpMedia(root) {
    if (!root) return;
    const imgs = root.querySelectorAll('img.help-gif[src]');
    for (let i = 0; i < imgs.length; i++) {
      const src = imgs[i].getAttribute('src');
      if (!src) continue;
      imgs[i].removeAttribute('src');
      imgs[i].setAttribute('data-src', src);
    }
  }

  function syncHelpNavSubs() {
    const modal = $('helpModal');
    if (!modal) return;
    const subs = modal.querySelectorAll('.wiki-nav-sub');
    for (let i = 0; i < subs.length; i++) {
      const sub = subs[i];
      const ch = sub.getAttribute('data-help-goto-char');
      const mp = sub.getAttribute('data-help-goto-map');
      let on = false;
      if (ch) on = helpActiveTab === 'personagens' && ch === helpChar;
      else if (mp) on = helpActiveTab === 'arenas' && mp === helpMap;
      sub.classList.toggle('is-current', on);
      if (on) sub.setAttribute('aria-current', 'true');
      else sub.removeAttribute('aria-current');
    }
  }

  function selectHelpTab(id) {
    const modal = $('helpModal');
    if (!modal) return;
    if (HELP_TABS.indexOf(id) === -1) id = HELP_TABS[0];
    helpActiveTab = id;
    const links = modal.querySelectorAll('.wiki-nav-link[data-help-tab]');
    for (let i = 0; i < links.length; i++) {
      const on = links[i].getAttribute('data-help-tab') === id;
      links[i].classList.toggle('is-active', on);
      if (on) links[i].setAttribute('aria-current', 'page');
      else links[i].removeAttribute('aria-current');
    }
    const pages = modal.querySelectorAll('[data-help-panel]');
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const on = page.getAttribute('data-help-panel') === id;
      if (!on) {
        page.setAttribute('hidden', '');
        unloadHelpMedia(page);
        continue;
      }
      page.removeAttribute('hidden');
      if (id === 'personagens') selectHelpChar(helpChar);
      else if (id === 'arenas') { selectHelpMap(helpMap); selectHelpRaid(helpRaid); }
      else loadHelpMedia(page);
    }
    const content = $('helpContent');
    if (content) content.scrollTop = 0;
    syncHelpNavSubs();
  }

  function selectHelpChar(id) {
    const modal = $('helpModal');
    if (!modal) return;
    const btns = modal.querySelectorAll('[data-help-char-btn]');
    let valid = false;
    for (let i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-help-char-btn') === id) valid = true;
    }
    if (!valid) id = 'robo';
    helpChar = id;
    for (let i = 0; i < btns.length; i++) {
      const on = btns[i].getAttribute('data-help-char-btn') === id;
      btns[i].classList.toggle('is-active', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const boxes = modal.querySelectorAll('[data-help-char]');
    for (let i = 0; i < boxes.length; i++) {
      const on = boxes[i].getAttribute('data-help-char') === id;
      if (on) {
        boxes[i].removeAttribute('hidden');
        loadHelpMedia(boxes[i]);
      } else {
        boxes[i].setAttribute('hidden', '');
        unloadHelpMedia(boxes[i]);
      }
    }
    syncHelpNavSubs();
  }

  function selectHelpMap(id) {
    const modal = $('helpModal');
    if (!modal) return;
    const btns = modal.querySelectorAll('[data-help-map]');
    let valid = false;
    for (let i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-help-map') === id) valid = true;
    }
    if (!valid) id = 'arena-voltaica';
    helpMap = id;
    for (let i = 0; i < btns.length; i++) {
      const on = btns[i].getAttribute('data-help-map') === id;
      btns[i].classList.toggle('is-active', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const boxes = modal.querySelectorAll('[data-help-map-view]');
    for (let i = 0; i < boxes.length; i++) {
      const on = boxes[i].getAttribute('data-help-map-view') === id;
      if (on) {
        boxes[i].removeAttribute('hidden');
        loadHelpMedia(boxes[i]);
      } else {
        boxes[i].setAttribute('hidden', '');
        unloadHelpMedia(boxes[i]);
      }
    }
    syncHelpNavSubs();
  }

  // Alterna o exemplo do Raio entre o Robô (sobrevive e vira Supercharged) e
  // outro personagem (a Maga da Ana, que morre na casa marcada).
  function selectHelpRaid(id) {
    const modal = $('helpModal');
    if (!modal) return;
    const btns = modal.querySelectorAll('[data-help-raid-btn]');
    let valid = false;
    for (let i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-help-raid-btn') === id) valid = true;
    }
    if (!valid) id = 'robo';
    helpRaid = id;
    for (let i = 0; i < btns.length; i++) {
      const on = btns[i].getAttribute('data-help-raid-btn') === id;
      btns[i].classList.toggle('is-active', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const views = modal.querySelectorAll('[data-help-raid]');
    for (let i = 0; i < views.length; i++) {
      const on = views[i].getAttribute('data-help-raid') === id;
      if (on) {
        views[i].removeAttribute('hidden');
        loadHelpMedia(views[i]);
      } else {
        views[i].setAttribute('hidden', '');
        unloadHelpMedia(views[i]);
      }
    }
  }

  // Pesquisa da wiki: filtra um índice curto de páginas e seções e leva direto
  // ao artigo (e ao personagem/arena, quando for o caso).
  const HELP_SEARCH = [
    { title: 'Primeiros passos', where: 'Página', tab: 'basico', keys: 'objetivo pontos rodada mover controles entrar partida criar sala' },
    { title: 'Entrar na partida', where: 'Primeiros passos', tab: 'basico', keys: 'antes de jogar primeira partida apelido foto criar sala entrar sala convite mapa iniciar anfitrião bot' },
    { title: 'Controles no celular', where: 'Primeiros passos', tab: 'basico', keys: 'celular joystick toque mobile botão polegar flutuante mira lançador' },
    { title: 'Regras da bomba', where: 'Bombas e power-ups', tab: 'poderes', keys: 'regras soltar plantar pavio 2,2 fogo pedra tijolo queimar power-up reação em cadeia' },
    { title: 'Bombas e power-ups', where: 'Página', tab: 'poderes', keys: '+bomba +alcance +velocidade nuke tijolo power-up' },
    { title: 'Personagens', where: 'Página', tab: 'personagens', keys: 'habilidades recarga tecla e' },
    { title: 'Robô', where: 'Personagens', tab: 'personagens', char: 'robo', keys: 'campo de força escudo supercharged atordoamento' },
    { title: 'Boneco de Neve', where: 'Personagens', tab: 'personagens', char: 'neve', keys: 'toque congelante congelar empurrar gelo' },
    { title: 'Maga', where: 'Personagens', tab: 'personagens', char: 'maga', keys: 'salto arcano teleporte teleportar' },
    { title: 'Lançador', where: 'Personagens', tab: 'personagens', char: 'lancador', keys: 'arremesso arremessar mira arco joystick de mira' },
    { title: 'Revenante', where: 'Personagens', tab: 'personagens', char: 'revenante', keys: 'tiro desintegrador projetil plasma ciano desintegrar atordoa atordoar stun 1 segundo arma brilho luz recarga 9 s' },
    { title: 'Arenas', where: 'Página', tab: 'arenas', keys: 'mapas anéis fechamento' },
    { title: 'Arena Voltaica', where: 'Arenas', tab: 'arenas', map: 'arena-voltaica', keys: 'raio supercharged robô choque atordoamento' },
    { title: 'Campos Gramados', where: 'Arenas', tab: 'arenas', map: 'campos-gramados', keys: 'vento rajada borboleta ladra armadilha' },
    { title: 'Laboratório Abandonado', where: 'Arenas', tab: 'arenas', map: 'laboratorio-abandonado', keys: 'nevasca escuridão escuridao luz porta leste criogenia robótica robotica visão visao 2 casas apagão apagao energia' },
    { title: 'Fechamento em anéis', where: 'Arenas', tab: 'arenas', keys: 'anéis fechamento borda 5x5 esmagado' },
    { title: 'Salas e partida', where: 'Página', tab: 'salas', keys: 'lobby código pública privada bots anfitrião espectadores reconexão' },
    { title: 'Criar e entrar em salas', where: 'Salas e partida', tab: 'salas', keys: 'criar sala entrar código convite lista salas abertas ao vivo assistir espectador mapa sem mapa' },
    { title: 'Bots e dificuldades', where: 'Salas e partida', tab: 'salas', keys: 'bots fácil médio difícil anfitrião remover' },
    { title: 'Perfil, áudio e tela cheia', where: 'Salas e partida', tab: 'salas', keys: 'perfil nome foto apelido avatar áudio som volume música efeitos mudo tela cheia fullscreen instalar' },
    { title: 'Placar, HUD e desempate', where: 'Salas e partida', tab: 'salas', keys: 'placar hud pontos relógio eventos rodada coroa seta apelido nome empate desempate vaga sobrevivente' },
    { title: 'Sair e fim de partida', where: 'Salas e partida', tab: 'salas', keys: 'sair voltar lobby jogar de novo fim partida' }
  ];
  let helpSearchIndex = [];
  let helpSearchActive = -1;

  function helpNorm(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function hideHelpSearch() {
    const box = $('helpSearchResults');
    if (box) box.classList.add('hidden');
    helpSearchActive = -1;
  }

  function resetHelpSearch() {
    const input = $('helpSearch');
    if (input) input.value = '';
    helpSearchIndex = [];
    hideHelpSearch();
  }

  function setHelpSearchActive(idx) {
    const box = $('helpSearchResults');
    if (!box) return;
    const items = box.querySelectorAll('.wiki-search-item');
    if (!items.length) {
      helpSearchActive = -1;
      return;
    }
    helpSearchActive = ((idx % items.length) + items.length) % items.length;
    for (let i = 0; i < items.length; i++) {
      const on = i === helpSearchActive;
      items[i].classList.toggle('is-active', on);
      items[i].setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && typeof items[i].scrollIntoView === 'function') items[i].scrollIntoView({ block: 'nearest' });
    }
  }

  function renderHelpSearch() {
    const input = $('helpSearch');
    const box = $('helpSearchResults');
    if (!input || !box) return;
    const q = helpNorm(input.value).trim();
    if (!q) {
      helpSearchIndex = [];
      hideHelpSearch();
      return;
    }
    const words = q.split(/\s+/);
    const found = [];
    for (let i = 0; i < HELP_SEARCH.length; i++) {
      const item = HELP_SEARCH[i];
      const hay = helpNorm(item.title + ' ' + item.where + ' ' + item.keys);
      let ok = true;
      for (let w = 0; w < words.length; w++) {
        if (hay.indexOf(words[w]) === -1) {
          ok = false;
          break;
        }
      }
      if (ok) found.push(item);
    }
    helpSearchIndex = found.slice(0, 8);
    helpSearchActive = helpSearchIndex.length ? 0 : -1;
    box.textContent = '';
    if (!helpSearchIndex.length) {
      const p = document.createElement('p');
      p.className = 'wiki-search-empty';
      p.textContent = 'Nenhuma página encontrada.';
      box.appendChild(p);
    } else {
      helpSearchIndex.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wiki-search-item' + (idx === 0 ? ' is-active' : '');
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');
        btn.setAttribute('data-help-search-item', String(idx));
        const title = document.createElement('span');
        title.textContent = item.title;
        const where = document.createElement('small');
        where.textContent = item.where;
        btn.appendChild(title);
        btn.appendChild(where);
        box.appendChild(btn);
      });
    }
    box.classList.remove('hidden');
  }

  function goHelpSearch(idx) {
    const item = helpSearchIndex[idx];
    if (!item) return;
    soundUnlock();
    if (item.char) Sound.selChar(item.char);
    else if (item.map) Sound.selMap(item.map);
    else Sound.selTab();
    selectHelpTab(item.tab);
    if (item.char) selectHelpChar(item.char);
    if (item.map) selectHelpMap(item.map);
    const input = $('helpSearch');
    if (input) {
      input.value = '';
      input.blur();
    }
    helpSearchIndex = [];
    hideHelpSearch();
  }

  function initHelpGuide() {
    const modal = $('helpModal');
    if (!modal) return;
    modal.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || !target.closest) return;
      const searchItem = target.closest('[data-help-search-item]');
      if (searchItem) {
        goHelpSearch(Number(searchItem.getAttribute('data-help-search-item')));
        return;
      }
      const sub = target.closest('.wiki-nav-sub[data-help-tab]');
      if (sub) {
        const tab = sub.getAttribute('data-help-tab');
        const ch = sub.getAttribute('data-help-goto-char');
        const mp = sub.getAttribute('data-help-goto-map');
        const tabChanged = tab !== helpActiveTab;
        const prevChar = helpChar;
        const prevMap = helpMap;
        soundUnlock();
        selectHelpTab(tab);
        if (ch) {
          selectHelpChar(ch);
          if (tabChanged || helpChar !== prevChar) Sound.selChar(helpChar);
        } else if (mp) {
          selectHelpMap(mp);
          if (tabChanged || helpMap !== prevMap) Sound.selMap(helpMap);
        } else if (tabChanged) {
          Sound.selTab();
        }
        return;
      }
      const tabBtn = target.closest('.wiki-nav-link[data-help-tab], [data-help-link]');
      if (tabBtn) {
        const tab = tabBtn.getAttribute('data-help-tab') || tabBtn.getAttribute('data-help-link');
        if (tab !== helpActiveTab) {
          soundUnlock();
          Sound.selTab();
        }
        selectHelpTab(tab);
        return;
      }
      const charBtn = target.closest('[data-help-char-btn]');
      if (charBtn) {
        const id = charBtn.getAttribute('data-help-char-btn');
        if (id !== helpChar) {
          soundUnlock();
          Sound.selChar(id);
        }
        selectHelpChar(id);
        return;
      }
      const raidBtn = target.closest('[data-help-raid-btn]');
      if (raidBtn) {
        const id = raidBtn.getAttribute('data-help-raid-btn');
        if (id !== helpRaid) {
          soundUnlock();
          Sound.selPill();
        }
        selectHelpRaid(id);
        return;
      }
      const mapBtn = target.closest('[data-help-map]');
      if (mapBtn) {
        const prevMap = helpMap;
        selectHelpMap(mapBtn.getAttribute('data-help-map'));
        if (helpMap !== prevMap) {
          soundUnlock();
          Sound.selMap(helpMap);
        }
      }
    });
    const input = $('helpSearch');
    if (input) {
      input.addEventListener('input', renderHelpSearch);
      input.addEventListener('focus', () => {
        if (input.value.trim()) renderHelpSearch();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (input.value) {
            resetHelpSearch();
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        if (e.key === 'ArrowDown' && helpSearchIndex.length) {
          e.preventDefault();
          setHelpSearchActive(helpSearchActive + 1);
        } else if (e.key === 'ArrowUp' && helpSearchIndex.length) {
          e.preventDefault();
          setHelpSearchActive(helpSearchActive - 1);
        } else if (e.key === 'Enter' && helpSearchIndex.length) {
          e.preventDefault();
          e.stopPropagation();
          goHelpSearch(helpSearchActive >= 0 ? helpSearchActive : 0);
        }
      });
    }
    document.addEventListener('click', (e) => {
      const box = $('helpSearchResults');
      const search = modal.querySelector('.wiki-search');
      if (!box || !search || box.classList.contains('hidden')) return;
      if (!search.contains(e.target)) hideHelpSearch();
    });
  }

  // =========================================================================
  // Novidades (update log): modal próprio aberto pelo card do menu.
  // Os dados vêm de public/update-log.js, gerado de docs/update-log-jogador.md
  // por scripts/build-update-log.js (`npm run update-log`). Cada versão tem
  // tema, padrão de fundo e banner próprios (public/assets/updates/); o
  // mapeamento fica aqui no cliente para manter o update-log.js só com texto.
  // =========================================================================
  const UPDATE_THEMES = {
    'V1.1.0': { slug: 'arena-ritmo', a: '#ffb347', a2: '#ff6b5e', bg1: '#1d0e12', bg2: '#30150f', ink: '#2a1204', pattern: 'rings' },
    'V1.2.0': { slug: 'fundacao', a: '#6ec8ff', a2: '#8b8cff', bg1: '#0a1430', bg2: '#15214c', ink: '#04162e', pattern: 'grid' },
    'V1.2.1': { slug: 'tela-cheia', a: '#8fb4ff', a2: '#5ee6d0', bg1: '#0a1238', bg2: '#141d56', ink: '#051033', pattern: 'rays' },
    'V1.2.2': { slug: 'toque', a: '#5eead4', a2: '#38bdf8', bg1: '#071c26', bg2: '#0d2e3d', ink: '#032027', pattern: 'dots' },
    'V1.2.3': { slug: 'oito-direcoes', a: '#d8a5ff', a2: '#ff8fd0', bg1: '#190f36', bg2: '#291552', ink: '#170733', pattern: 'rays' },
    'V1.2.4': { slug: 'destaque', a: '#ff9ec4', a2: '#ffd36b', bg1: '#28102a', bg2: '#3a1638', ink: '#2c0718', pattern: 'dots' },
    'V1.2.5': { slug: 'aneis', a: '#ff905e', a2: '#ffd257', bg1: '#260d0e', bg2: '#371410', ink: '#2b0b04', pattern: 'rings' },
    'V1.3.0': { slug: 'bots', a: '#7fd6ff', a2: '#a7b6ff', bg1: '#0b1630', bg2: '#152447', ink: '#04142c', pattern: 'circuit' },
    'V1.3.1': { slug: 'relampago', a: '#ffe066', a2: '#6ec8ff', bg1: '#141228', bg2: '#1f1b40', ink: '#2a1e00', pattern: 'rays' },
    'V1.4.0': { slug: 'herois', a: '#ffd166', a2: '#b388ff', bg1: '#1a1030', bg2: '#261748', ink: '#2a1802', pattern: 'stars' },
    'V1.4.1': { slug: 'refino', a: '#9fe6ff', a2: '#c4a7ff', bg1: '#0b1830', bg2: '#16214c', ink: '#05182e', pattern: 'stars' },
    'V1.4.2': { slug: 'arraste', a: '#7ef0b2', a2: '#5ed0ff', bg1: '#08201e', bg2: '#0e322f', ink: '#03231a', pattern: 'grid' },
    'V1.4.2.5': { slug: 'cantos', a: '#ffc857', a2: '#58d6c8', bg1: '#131428', bg2: '#1c203c', ink: '#291a02', pattern: 'grid' },
    'V1.4.2.6': { slug: 'coroa', a: '#ffd257', a2: '#c18cff', bg1: '#1d1230', bg2: '#2b1946', ink: '#2a1a02', pattern: 'stars' },
    'V1.5.0': { slug: 'nuke', a: '#ffd23f', a2: '#ff6252', bg1: '#1b1410', bg2: '#291b12', ink: '#251a00', pattern: 'hazard' },
    'V1.5.1': { slug: 'quinas', a: '#7ef0c0', a2: '#6ec8ff', bg1: '#081f1e', bg2: '#0e3034', ink: '#03211c', pattern: 'grid' },
    'V1.5.1.1': { slug: 'rotulos', a: '#9ad7ff', a2: '#ffd36b', bg1: '#0c1830', bg2: '#162448', ink: '#04172c', pattern: 'dots' },
    'V1.5.2': { slug: 'queda-nuclear', a: '#ff9a3d', a2: '#ff5d4c', bg1: '#1d0f18', bg2: '#2e1519', ink: '#2a0e02', pattern: 'hazard' },
    'V1.5.2.2': { slug: 'mira-firme', a: '#ff7a8a', a2: '#ffd257', bg1: '#1f0c18', bg2: '#301125', ink: '#2b0612', pattern: 'rings' },
    'V1.5.2.3': { slug: 'fim-de-jogo', a: '#b9a5ff', a2: '#ff9ad5', bg1: '#130f30', bg2: '#1f1849', ink: '#10062e', pattern: 'stars' },
    'V1.5.2.4': { slug: 'tique', a: '#ffd166', a2: '#8fd0ff', bg1: '#10172a', bg2: '#1a233c', ink: '#281a02', pattern: 'dots' },
    'V1.5.3': { slug: 'calibragem', a: '#ffa94d', a2: '#66e0ff', bg1: '#1b1220', bg2: '#281a2e', ink: '#291203', pattern: 'rings' },
    'V1.6.0': { slug: 'arena-voltaica', a: '#ffc857', a2: '#a77bff', bg1: '#0f0c2c', bg2: '#1b1346', ink: '#261503', pattern: 'rays' },
    'V1.6.1': { slug: 'tempo-limite', a: '#ffcf5c', a2: '#7f9cff', bg1: '#13122c', bg2: '#1f1c44', ink: '#291b03', pattern: 'grid' },
    'V1.7.0': { slug: 'tempestade', a: '#ffe066', a2: '#8f8cff', bg1: '#0c1230', bg2: '#181642', ink: '#241c00', pattern: 'rain' },
    'V1.7.1': { slug: 'flutuante', a: '#6ee7d8', a2: '#7fb2ff', bg1: '#081c28', bg2: '#0e2e42', ink: '#03202a', pattern: 'waves' },
    'V1.7.2': { slug: 'descarga', a: '#ffd257', a2: '#ff6b7a', bg1: '#190f24', bg2: '#281330', ink: '#2a1a02', pattern: 'rays' },
    'V1.8.0': { slug: 'campos-gramados', a: '#9ef0a8', a2: '#ff9ed6', bg1: '#0b2018', bg2: '#133222', ink: '#05220f', pattern: 'garden' },
    'V1.8.1': { slug: 'leveza', a: '#a8f0d8', a2: '#9fd0ff', bg1: '#0a1c24', bg2: '#112e36', ink: '#052020', pattern: 'waves' },
    'V1.9.0': { slug: 'lancador', a: '#ffd257', a2: '#ff8a5c', bg1: '#141428', bg2: '#211b3f', ink: '#291a02', pattern: 'target' },
    'V1.9.1': { slug: 'precisao', a: '#7fe6ff', a2: '#ffd166', bg1: '#11122e', bg2: '#1a1c4a', ink: '#04202c', pattern: 'target' },
    'V2.0': { slug: 'revenante', a: '#7fe9ff', a2: '#ffb23e', bg1: '#081522', bg2: '#102c44', ink: '#04151f', pattern: 'stars' },
    'V2.1': { slug: 'tiro-tatico', a: '#7fe6ff', a2: '#ffd166', bg1: '#071824', bg2: '#0f2b3a', ink: '#04151f', pattern: 'target' },
    'V2.1.1': { slug: 'tiro-cinco', a: '#7fe6ff', a2: '#ffb454', bg1: '#071722', bg2: '#0e2a32', ink: '#04151f', pattern: 'target' }
  };
  const UPDATE_THEME_FALLBACK = { slug: 'generico', a: '#ffb02e', a2: '#a77bff', bg1: '#0f1026', bg2: '#1c1a44', ink: '#291a02', pattern: 'stars' };
  const UPDATE_BANNER_DIR = '/assets/updates/';
  const UPDATE_ICON_RE = /^([^\sA-Za-zÀ-ÿ0-9*`]+)\s*/u;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  let updEntries = [];
  let updIndex = 0;
  let updRailBuilt = false;
  let updScrollRaf = 0;
  let updTocLock = 0;
  let updTocTimer = 0;

  function updateThemeFor(version) {
    return UPDATE_THEMES[version] || UPDATE_THEME_FALLBACK;
  }
  function updateBannerUrl(theme) {
    return UPDATE_BANNER_DIR + 'banner-' + theme.slug + '.svg';
  }
  function updateVersionScore(v) {
    const m = String(v || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
    if (!m) return 0;
    return (((+m[1] * 1000 + (+m[2] || 0)) * 1000 + (+m[3] || 0)) * 1000 + (+m[4] || 0));
  }
  function updEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function updSvgIcon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '/assets/ui/icons.svg?v=2#i-' + name);
    svg.appendChild(use);
    return svg;
  }
  function updBannerImg(src, cls) {
    const img = updEl('img', cls);
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.addEventListener('error', () => {
      if (img.dataset.fallback) return;
      img.dataset.fallback = '1';
      img.src = UPDATE_BANNER_DIR + 'banner-generico.svg';
    });
    img.src = src;
    return img;
  }

  // Separa o item do update log em ícone, título e corpo. O formato gerado é
  // `**<ícone> <título>:** <texto>`, com `**negrito**` e `` `código` `` no corpo.
  function splitUpdateItem(text) {
    const raw = String(text || '').trim();
    const m = raw.match(/^\*\*([^*]+)\*\*\s*:?\s*([\s\S]*)$/);
    if (!m) return { icon: '•', title: '', body: raw, sub: [] };
    let head = m[1].trim();
    let icon = '';
    const im = head.match(UPDATE_ICON_RE);
    if (im && im[1].trim()) {
      icon = im[1].trim();
      head = head.slice(im[0].length).trim();
    }
    head = head.replace(/[\s:;.–—-]+$/, '').trim();
    let body = (m[2] || '').trim();
    if (/^[a-zà-ÿ]/.test(body)) body = body.charAt(0).toUpperCase() + body.slice(1);
    return { icon: icon || '•', title: head, body, sub: [] };
  }

  function updateCap(text) {
    const raw = String(text || '');
    return /^[a-zà-ÿ]/.test(raw) ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
  }

  function appendUpdateInline(parent, text) {
    const raw = String(text || '');
    const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
    let last = 0;
    let m;
    while ((m = re.exec(raw))) {
      if (m.index > last) parent.appendChild(document.createTextNode(raw.slice(last, m.index)));
      if (m[1] != null) {
        parent.appendChild(updEl('b', '', m[1]));
      } else {
        parent.appendChild(updEl('code', '', m[2]));
      }
      last = re.lastIndex;
    }
    if (last < raw.length) parent.appendChild(document.createTextNode(raw.slice(last)));
  }

  function readUpdateEntries() {
    const data = window.BOMBARENA_UPDATE_LOG;
    const list = data && Array.isArray(data.versions) ? data.versions.slice() : [];
    return list
      .filter((v) => v && v.version)
      .sort((a, b) => updateVersionScore(b.version) - updateVersionScore(a.version));
  }

  // Rail esquerdo: uma entrada por versão, da mais nova para a mais antiga.
  function buildUpdatesRail() {
    const list = $('updList');
    if (!list) return false;
    updEntries = readUpdateEntries();
    updRailBuilt = true;
    list.textContent = '';
    const total = updEntries.length;
    const countPill = $('updCountPill');
    const railCount = $('updRailCount');
    if (countPill) countPill.textContent = total ? `${total} atualizações` : 'Atualizações';
    if (railCount) railCount.textContent = total ? `${total} versões` : '';
    if (!total) {
      list.appendChild(updEl('p', 'upd-empty', 'Não foi possível carregar as novidades.'));
      return false;
    }
    updEntries.forEach((entry, idx) => {
      const theme = updateThemeFor(entry.version);
      const first = Array.isArray(entry.items) && entry.items.length ? splitUpdateItem(entry.items[0].text) : null;
      const title = (first && first.title) || entry.note || 'Atualização';
      const btn = updEl('button', 'upd-item');
      btn.type = 'button';
      btn.dataset.updIdx = String(idx);
      btn.tabIndex = -1;
      btn.style.setProperty('--item-a', theme.a);
      btn.style.setProperty('--item-ink', theme.ink);
      btn.title = `${entry.version} — ${title}`;
      const art = updEl('span', 'upd-item-art');
      art.setAttribute('aria-hidden', 'true');
      art.style.backgroundImage =
        'linear-gradient(90deg, rgba(6,8,20,.97) 0%, rgba(6,8,20,.87) 46%, rgba(6,8,20,.28) 100%), url("' + updateBannerUrl(theme) + '")';
      btn.appendChild(art);
      const body = updEl('span', 'upd-item-body');
      const top = updEl('span', 'upd-item-top');
      top.appendChild(updEl('span', 'upd-item-ver', entry.version));
      if (idx === 0) top.appendChild(updEl('span', 'upd-item-flag', 'Nova'));
      top.appendChild(updEl('span', 'upd-item-date', entry.date || ''));
      body.appendChild(top);
      body.appendChild(updEl('span', 'upd-item-title', title));
      btn.appendChild(body);
      list.appendChild(btn);
    });
    return true;
  }

  function updateUpdFooter(index, total) {
    const newer = updEntries[index - 1];
    const older = updEntries[index + 1];
    const btnPrev = $('btnUpdPrev');
    const btnNext = $('btnUpdNext');
    const prevVer = $('updPrevVer');
    const nextVer = $('updNextVer');
    if (btnPrev) btnPrev.disabled = !newer;
    if (btnNext) btnNext.disabled = !older;
    if (prevVer) prevVer.textContent = newer ? newer.version : '—';
    if (nextVer) nextVer.textContent = older ? older.version : '—';
    const pos = $('updPos');
    if (pos) pos.textContent = total ? `Atualização ${index + 1} de ${total}` : '';
  }

  function setUpdateTocActive(index, flash) {
    const scroll = $('updScroll');
    if (!scroll) return;
    const cards = Array.from(scroll.querySelectorAll('.upd-card'));
    const tocItems = Array.from(scroll.querySelectorAll('.upd-toc-item'));
    tocItems.forEach((btn, i) => {
      const on = i === index;
      btn.classList.toggle('is-active', on);
      if (on) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });
    cards.forEach((card, i) => card.classList.toggle('is-current', i === index));
    if (!flash) return;
    const card = cards[index];
    if (!card) return;
    if (card.scrollIntoView) {
      try {
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (_) {
        card.scrollIntoView();
      }
    }
    card.classList.remove('is-flash');
    void card.offsetWidth;
    card.classList.add('is-flash');
    setTimeout(() => card.classList.remove('is-flash'), 900);
  }

  // Mantém o índice "Nesta versão" sincronizado com a rolagem do conteúdo.
  function syncUpdateToc() {
    const scroll = $('updScroll');
    if (!scroll) return;
    const cards = Array.from(scroll.querySelectorAll('.upd-card'));
    if (!cards.length) return;
    const top = scroll.getBoundingClientRect().top;
    const line = top + Math.min(96, scroll.clientHeight * 0.24);
    let current = 0;
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].getBoundingClientRect().top <= line) current = i;
    }
    if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 6) current = cards.length - 1;
    setUpdateTocActive(current, false);
  }

  function onUpdScroll() {
    if (updScrollRaf) return;
    updScrollRaf = requestAnimationFrame(() => {
      updScrollRaf = 0;
      if (Date.now() < updTocLock) return;
      syncUpdateToc();
    });
  }

  // Renderiza a versão escolhida: herói com banner + cartões de itens + resumo.
  // Todo o conteúdo textual entra por textContent/createTextNode (sem innerHTML).
  function renderUpdateScreen(entry, index, total) {
    const scroll = $('updScroll');
    if (!scroll) return;
    scroll.textContent = '';
    const theme = updateThemeFor(entry.version);
    const rawItems = Array.isArray(entry.items) ? entry.items : [];
    const items = rawItems.map((it) => {
      const parsed = splitUpdateItem(it && it.text);
      parsed.sub = Array.isArray(it && it.sub) ? it.sub : [];
      return parsed;
    });
    const version = entry.version || '';
    const countLabel = items.length === 1 ? '1 novidade' : `${items.length} novidades`;
    scroll.setAttribute('aria-label', 'Conteúdo da atualização ' + version);

    const article = updEl('article', 'upd-screen');
    article.dataset.updVersion = version;

    // Herói / banner da versão
    const hero = updEl('header', 'upd-hero');
    hero.appendChild(updBannerImg(updateBannerUrl(theme), 'upd-hero-art'));
    const heroCopy = updEl('div', 'upd-hero-copy');
    const eyebrow = updEl('div', 'upd-hero-eyebrow');
    if (index === 0) {
      const badge = updEl('span', 'upd-badge');
      badge.appendChild(updSvgIcon('sparkle'));
      badge.appendChild(document.createTextNode('Mais recente'));
      eyebrow.appendChild(badge);
    } else {
      eyebrow.appendChild(updEl('span', 'upd-badge is-plain', 'Atualização'));
    }
    if (entry.note) eyebrow.appendChild(updEl('span', 'upd-note', entry.note));
    heroCopy.appendChild(eyebrow);
    heroCopy.appendChild(updEl('h1', 'upd-hero-ver', version));
    const meta = updEl('div', 'upd-hero-meta');
    if (entry.date) meta.appendChild(updEl('span', 'upd-hero-date', entry.date));
    meta.appendChild(updEl('span', 'upd-hero-count', countLabel));
    heroCopy.appendChild(meta);
    const headline = (items[0] && items[0].title) || entry.note || 'Novidades da versão';
    heroCopy.appendChild(updEl('p', 'upd-hero-head', headline));
    hero.appendChild(heroCopy);
    article.appendChild(hero);

    // Corpo em duas colunas: cartões dos itens + resumo/índice
    const bodyEl = updEl('div', 'upd-body');
    const copy = updEl('div', 'upd-copy');
    copy.appendChild(updEl('h2', 'upd-section-title', 'O que mudou'));
    const cards = updEl('div', 'upd-cards');
    items.forEach((item, i) => {
      const card = updEl('section', 'upd-card' + (i === 0 ? ' is-current' : ''));
      card.id = 'updCard-' + i;
      card.dataset.updCard = String(i);
      const head = updEl('div', 'upd-card-head');
      const ico = updEl('span', 'upd-card-ico', item.icon || '•');
      ico.setAttribute('aria-hidden', 'true');
      head.appendChild(ico);
      head.appendChild(updEl('h3', 'upd-card-title', item.title || 'Novidade'));
      card.appendChild(head);
      if (item.body) {
        const p = updEl('p', 'upd-card-text');
        appendUpdateInline(p, item.body);
        card.appendChild(p);
      }
      if (item.sub.length) {
        const sub = updEl('ul', 'upd-sublist');
        item.sub.forEach((subText) => {
          const li = updEl('li');
          appendUpdateInline(li, updateCap(subText));
          sub.appendChild(li);
        });
        card.appendChild(sub);
      }
      cards.appendChild(card);
    });
    if (!items.length) cards.appendChild(updEl('p', 'upd-empty', 'Esta versão não tem itens listados.'));
    copy.appendChild(cards);
    bodyEl.appendChild(copy);

    const aside = updEl('aside', 'upd-aside');
    aside.setAttribute('aria-label', 'Resumo da versão');
    if (items.length) {
      const tocCard = updEl('div', 'upd-side-card upd-toc-card');
      tocCard.appendChild(updEl('span', 'upd-side-eyebrow', 'Nesta versão'));
      const toc = updEl('nav', 'upd-toc');
      toc.setAttribute('aria-label', 'Itens desta versão');
      items.forEach((item, i) => {
        const btn = updEl('button', 'upd-toc-item' + (i === 0 ? ' is-active' : ''));
        btn.type = 'button';
        btn.dataset.updToc = String(i);
        if (i === 0) btn.setAttribute('aria-current', 'true');
        const ti = updEl('span', 'upd-toc-ico', item.icon || '•');
        ti.setAttribute('aria-hidden', 'true');
        btn.appendChild(ti);
        btn.appendChild(updEl('span', 'upd-toc-label', item.title || `Item ${i + 1}`));
        toc.appendChild(btn);
      });
      tocCard.appendChild(toc);
      aside.appendChild(tocCard);
    }
    const infoCard = updEl('div', 'upd-side-card upd-info-card');
    infoCard.appendChild(updEl('span', 'upd-side-eyebrow', 'Sobre esta versão'));
    const infoP = updEl('p');
    if (entry.date) {
      infoP.appendChild(document.createTextNode('Publicada em '));
      infoP.appendChild(updEl('b', '', entry.date));
      infoP.appendChild(document.createTextNode('. '));
    }
    infoP.appendChild(document.createTextNode(`Você está vendo a atualização ${index + 1} de ${total} do histórico.`));
    infoCard.appendChild(infoP);
    const tip = updEl('p', 'upd-info-tip');
    tip.appendChild(document.createTextNode('Use '));
    tip.appendChild(updEl('kbd', 'upd-kbd', '↑'));
    tip.appendChild(document.createTextNode(' '));
    tip.appendChild(updEl('kbd', 'upd-kbd', '↓'));
    tip.appendChild(document.createTextNode(' na linha do tempo para trocar de versão.'));
    infoCard.appendChild(tip);
    aside.appendChild(infoCard);
    bodyEl.appendChild(aside);
    article.appendChild(bodyEl);

    scroll.appendChild(article);
    scroll.scrollTop = 0;
    updTocLock = 0;
    setUpdateTocActive(0, false);
  }

  function selectUpdate(index, opts) {
    const o = opts || {};
    const total = updEntries.length;
    if (!total) return;
    const next = Math.max(0, Math.min(total - 1, index));
    updIndex = next;
    const entry = updEntries[next];
    const theme = updateThemeFor(entry.version);
    const shell = document.querySelector('#updatesModal .upd-shell');
    if (shell) {
      shell.style.setProperty('--u-a', theme.a);
      shell.style.setProperty('--u-a2', theme.a2);
      shell.style.setProperty('--u-bg1', theme.bg1);
      shell.style.setProperty('--u-bg2', theme.bg2);
      shell.style.setProperty('--u-ink', theme.ink);
      shell.dataset.updPattern = theme.pattern;
      shell.dataset.updTheme = entry.version;
      shell.dataset.updSlug = theme.slug;
    }
    const verPill = $('updVerPill');
    if (verPill) verPill.textContent = String(entry.version || '').toLowerCase();
    const list = $('updList');
    const railItems = list ? Array.from(list.querySelectorAll('.upd-item')) : [];
    railItems.forEach((item, i) => {
      const on = i === next;
      item.classList.toggle('is-active', on);
      item.tabIndex = on ? 0 : -1;
      if (on) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    });
    const activeItem = railItems[next];
    if (activeItem && o.revealRail !== false && activeItem.scrollIntoView) {
      try {
        activeItem.scrollIntoView({ block: 'nearest' });
      } catch (_) {
        activeItem.scrollIntoView(false);
      }
    }
    renderUpdateScreen(entry, next, total);
    updateUpdFooter(next, total);
  }

  function openUpdatesModal() {
    const modal = $('updatesModal');
    if (!modal) return;
    if (!updRailBuilt || !updEntries.length) buildUpdatesRail();
    if (updEntries.length) {
      selectUpdate(0, { revealRail: false });
    } else {
      const scroll = $('updScroll');
      if (scroll) {
        scroll.textContent = '';
        scroll.appendChild(updEl('p', 'upd-empty', 'Não foi possível carregar as novidades.'));
      }
      const verPill = $('updVerPill');
      if (verPill) verPill.textContent = '—';
      updateUpdFooter(0, 0);
    }
    modal.classList.remove('hidden');
    const scroll = $('updScroll');
    if (scroll) scroll.scrollTop = 0;
  }

  function closeUpdatesModal() {
    const modal = $('updatesModal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
  }

  function initUpdatesUi() {
    const modal = $('updatesModal');
    if (!modal) return;
    const closeBtn = $('btnUpdatesClose');
    if (closeBtn) closeBtn.addEventListener('click', closeUpdatesModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeUpdatesModal();
    });

    const list = $('updList');
    if (list) {
      list.addEventListener('click', (e) => {
        const btn = e.target.closest && e.target.closest('.upd-item');
        if (!btn || !list.contains(btn)) return;
        const idx = Number(btn.dataset.updIdx);
        if (Number.isFinite(idx) && idx !== updIndex) {
          soundUnlock();
          Sound.selTab();
          selectUpdate(idx, { revealRail: false });
        }
      });
      list.addEventListener('keydown', (e) => {
        const btn = e.target.closest && e.target.closest('.upd-item');
        if (!btn) return;
        const total = updEntries.length;
        if (!total) return;
        let next = -1;
        if (e.key === 'ArrowDown') next = Math.min(total - 1, updIndex + 1);
        else if (e.key === 'ArrowUp') next = Math.max(0, updIndex - 1);
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = total - 1;
        else return;
        e.preventDefault();
        if (next === updIndex) {
          btn.focus();
          return;
        }
        soundUnlock();
        Sound.selTab();
        selectUpdate(next, { revealRail: true });
        const items = list.querySelectorAll('.upd-item');
        if (items[next]) {
          try {
            items[next].focus({ preventScroll: true });
          } catch (_) {
            items[next].focus();
          }
        }
      });
    }

    const prevBtn = $('btnUpdPrev');
    const nextBtn = $('btnUpdNext');
    if (prevBtn) prevBtn.addEventListener('click', () => {
      if (updIndex > 0) {
        soundUnlock();
        Sound.selTab();
        selectUpdate(updIndex - 1);
      }
    });
    if (nextBtn) nextBtn.addEventListener('click', () => {
      if (updIndex < updEntries.length - 1) {
        soundUnlock();
        Sound.selTab();
        selectUpdate(updIndex + 1);
      }
    });

    const scroll = $('updScroll');
    if (scroll) {
      scroll.addEventListener('scroll', onUpdScroll, { passive: true });
      scroll.addEventListener('click', (e) => {
        const toc = e.target.closest && e.target.closest('.upd-toc-item');
        if (!toc || !scroll.contains(toc)) return;
        const idx = Number(toc.dataset.updToc);
        if (!Number.isFinite(idx)) return;
        soundUnlock();
        Sound.selPill();
        // Mantém o item clicado ativo durante a rolagem suave; só um scroll
        // manual depois disso volta a sincronizar o índice pelo conteúdo.
        updTocLock = Date.now() + 900;
        setUpdateTocActive(idx, true);
        clearTimeout(updTocTimer);
        updTocTimer = setTimeout(() => {
          updTocLock = 0;
        }, 940);
      });
    }
  }
