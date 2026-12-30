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
    let used =
      topbar.offsetHeight +
      (parseFloat(ms.paddingTop) || 0) +
      (parseFloat(ms.paddingBottom) || 0) +
      (parseFloat(ss.paddingBottom) || 0) +
      8;
    // margens de segurança de tela cheia/app instalado (notch e indicador de gestos)
    const appEl = $('app');
    if (appEl) {
      const as = getComputedStyle(appEl);
      used += (parseFloat(as.paddingTop) || 0) + (parseFloat(as.paddingBottom) || 0);
    }
    if (!isDesktopLayout()) {
      const sideStyle = getComputedStyle(side);
      used += side.offsetHeight + (parseFloat(sideStyle.marginBottom) || 0) + 8;
      if (!document.body.classList.contains('touch')) {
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
    }
    // Espectador: faixa "ASSISTINDO" acima da arena (padding-top de .arena-shell)
    if (document.body.classList.contains('spectating')) used += 46;
    // v1.5.1.1: em paisagem os controles de toque ficam nas laterais; mede a
    // faixa ocupada pelo joystick (esquerda) e por habilidade+bomba (direita)
    // e reserva os dois lados para a arena nunca ficar embaixo dos botões.
    let gutter = 0;
    if (document.body.classList.contains('touch') && window.matchMedia('(orientation: landscape)').matches) {
      const tc = $('touchControls');
      const joy = $('joystick');
      const wrap = $('touchAbilityWrap');
      const bomb = $('touchBomb');
      if (tc && joy && wrap && bomb && getComputedStyle(tc).display !== 'none' && getComputedStyle(tc).position === 'absolute') {
        const jr = joy.getBoundingClientRect();
        const wr = wrap.getBoundingClientRect();
        const br = bomb.getBoundingClientRect();
        const rightClusterLeft = Math.min(wr.left, br.left);
        const rightExtent = window.innerWidth - rightClusterLeft;
        const leftExtent = jr.right;
        gutter = Math.ceil(2 * (Math.max(leftExtent, rightExtent) + 10));
      }
    }
    const gutterVal = gutter ? `${gutter}px` : '0px';
    if (screenEl.style.getPropertyValue('--touch-gutter') !== gutterVal) {
      screenEl.style.setProperty('--touch-gutter', gutterVal);
      if (typeof MapFx !== 'undefined' && MapFx) MapFx.invalidate();
    }
    const val = Math.max(60, Math.ceil(used) + 4) + 'px';
    if (val !== arenaChrome) {
      arenaChrome = val;
      shell.style.setProperty('--arena-chrome', val);
      if (typeof MapFx !== 'undefined' && MapFx) MapFx.invalidate();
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
    // Ao deixar a tela de partida (lobby/menu) nenhum som dela continua.
    if (S.screen === 'game' && name !== 'game') Sound.stopAll(0);
    S.screen = name;
    document.body.dataset.screen = name;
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
  // Perfil (nome salvo no navegador)
  // -------------------------------------------------------------------------
  function profileName() {
    return validName(S.profile.name);
  }

  function updateNameChip() {
    const btn = $('btnName');
    const txt = $('nameChipText');
    if (!btn || !txt) return;
    const saved = storeGet('bombarena_name');
    const name = validName(S.profile.name || '');
    const has = !!(saved || (S.profile.name && S.profile.name.trim()));
    txt.textContent = has ? name : 'Definir nome';
    btn.classList.toggle('empty', !has);
    btn.title = has ? `Você é ${name} — clique para trocar de nome` : 'Definir seu nome';
    if ($('inviteName')) $('inviteName').textContent = has ? name : 'Jogador';
  }

  function openNameModal(force) {
    S.nameForced = !!force;
    const modal = $('nameModal');
    const input = $('inputName');
    input.value = S.profile.name || '';
    $('nameMsg').textContent = '';
    $('btnNameCancel').classList.toggle('hidden', !!force);
    $('btnNameSave').textContent = force ? 'Salvar e continuar' : 'Salvar nome';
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
    resetModalViewport($('nameModal'));
    $('nameModal').classList.add('hidden');
  }

  function saveName(raw) {
    const clean = String(raw || '').replace(/[<>]/g, '').trim().slice(0, 14);
    if (!clean) {
      $('nameMsg').textContent = 'Digite um nome para continuar.';
      $('inputName').focus();
      return;
    }
    const name = clean;
    S.profile.name = name;
    S.nameForced = false;
    storeSet('bombarena_name', name);
    resetModalViewport($('nameModal'));
    $('nameModal').classList.add('hidden');
    updateNameChip();
    if (S.session) {
      S.session.name = name;
      if (!S.session.spectator) sendMsg({ t: 'rename', name });
    }
    if (S.inviteCode && $('inviteName')) $('inviteName').textContent = name;
    toast(`Nome salvo: ${name}`, 1800);
    if (S.pendingCreate) {
      const pending = S.pendingCreate;
      S.pendingCreate = null;
      startCreate(pending);
    }
  }

  // v1.7.0: ícone de UI do sprite /assets/ui/icons.svg (currentColor).
  function uiIcon(name, cls) {
    return '<svg class="icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/ui/icons.svg#i-' + name + '"></use></svg>';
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

  function audioChanged(playUi) {
    AudioState.save();
    Sound.applyAudio(0.03);
    updateSoundBtn();
    renderAudioModal();
    // v1.5.2.4: o som de ligar só toca quando o áudio volta a ficar ligado;
    // desligar é silencioso (sem arquivo de desligar).
    if (playUi && S.soundOn) Sound.ui('soundOn');
  }

  function setAudioChannel(ch, value) {
    const v = clampVol(value, 100);
    let prev;
    if (ch === 'master') {
      prev = AudioState.master;
      AudioState.master = v;
    } else if (ch === 'music') {
      prev = AudioState.music;
      AudioState.music = v;
    } else if (ch === 'sfx') {
      prev = AudioState.sfx;
      AudioState.sfx = v;
    } else {
      return;
    }
    // Só reage quando o valor realmente mudou: o par input+change do mesmo
    // passo não repete o tique, e cada passo (1 tick da barra) toca uma vez.
    if (prev === v) return;
    audioChanged(false);
    Sound.previewTick(ch);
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

  function openHelp() {
    $('helpModal').classList.remove('hidden');
    renderUpdateLogHistory();
  }
  function closeHelp() {
    $('helpModal').classList.add('hidden');
  }

  // =========================================================================
  // Update log (ajuda): histórico completo, com todas as versões.
  // Os dados vêm de public/update-log.js, gerado de docs/update-log.md por
  // scripts/build-update-log.js (`npm run update-log`).
  // =========================================================================
  function appendUpdateInline(parent, text) {
    const raw = String(text || '');
    const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
    let last = 0;
    let m;
    while ((m = re.exec(raw))) {
      if (m.index > last) parent.appendChild(document.createTextNode(raw.slice(last, m.index)));
      if (m[1] != null) {
        const b = document.createElement('b');
        b.textContent = m[1];
        parent.appendChild(b);
      } else {
        const code = document.createElement('code');
        code.textContent = m[2];
        parent.appendChild(code);
      }
      last = re.lastIndex;
    }
    if (last < raw.length) parent.appendChild(document.createTextNode(raw.slice(last)));
  }

  function fillUpdateItems(ul, items) {
    (items || []).forEach((item) => {
      const li = document.createElement('li');
      appendUpdateInline(li, item.text);
      if (Array.isArray(item.sub) && item.sub.length) {
        const sub = document.createElement('ul');
        sub.className = 'update-log-sublist';
        item.sub.forEach((subText) => {
          const subLi = document.createElement('li');
          appendUpdateInline(subLi, subText);
          sub.appendChild(subLi);
        });
        li.appendChild(sub);
      }
      ul.appendChild(li);
    });
  }

  let updateLogBuilt = false;
  let updateLogTotal = 0;

  function updateLogAllLabel(open) {
    const txt = $('updateLogAllText');
    if (!txt) return;
    txt.textContent = open
      ? 'Recolher histórico'
      : updateLogTotal
        ? `Ver todas as atualizações (${updateLogTotal})`
        : 'Ver todas as atualizações';
  }

  function syncUpdateLogExpandAll() {
    const box = $('updateLogVersions');
    const btn = $('btnUpdateLogToggleAll');
    if (!box || !btn) return;
    const items = Array.from(box.querySelectorAll('details.update-log-version'));
    const allOpen = items.length > 0 && items.every((d) => d.open);
    btn.textContent = allOpen ? 'Recolher todas' : 'Expandir todas';
    btn.setAttribute('aria-pressed', allOpen ? 'true' : 'false');
    btn.disabled = items.length === 0;
  }

  function renderUpdateLogHistory() {
    if (updateLogBuilt) return;
    const box = $('updateLogVersions');
    if (!box) return;
    updateLogBuilt = true;
    const data = window.BOMBARENA_UPDATE_LOG;
    const versions = data && Array.isArray(data.versions) ? data.versions.slice().reverse() : [];
    updateLogTotal = versions.length;
    box.textContent = '';
    const count = $('updateLogHistoryCount');
    if (!versions.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Não foi possível carregar o histórico de atualizações.';
      box.appendChild(p);
      updateLogAllLabel(false);
      syncUpdateLogExpandAll();
      return;
    }
    versions.forEach((entry, idx) => {
      const details = document.createElement('details');
      details.className = 'update-log-version';
      details.setAttribute('role', 'listitem');
      if (idx === 0) details.open = true;

      const summary = document.createElement('summary');
      summary.className = 'update-log-version-head';
      const main = document.createElement('span');
      main.className = 'update-log-version-main';
      const tag = document.createElement('span');
      tag.className = 'update-log-version-tag';
      tag.textContent = entry.version || '';
      main.appendChild(tag);
      if (entry.date) {
        const date = document.createElement('span');
        date.className = 'update-log-version-date';
        date.textContent = entry.date;
        main.appendChild(date);
      }
      if (entry.note) {
        const note = document.createElement('span');
        note.className = 'update-log-version-note';
        note.textContent = entry.note;
        main.appendChild(note);
      }
      if (idx === 0) {
        const cur = document.createElement('span');
        cur.className = 'update-log-version-current';
        cur.textContent = 'Atual';
        main.appendChild(cur);
      }
      summary.appendChild(main);
      summary.insertAdjacentHTML('beforeend', uiIcon('chevron', 'update-log-chevron'));
      details.appendChild(summary);

      const body = document.createElement('div');
      body.className = 'update-log-version-body';
      const ul = document.createElement('ul');
      ul.className = 'update-log-list';
      fillUpdateItems(ul, entry.items);
      body.appendChild(ul);
      details.appendChild(body);
      box.appendChild(details);
    });
    if (count) {
      count.textContent = `${versions.length} versões · da ${versions[0].version} à ${versions[versions.length - 1].version}`;
    }
    updateLogAllLabel(false);
    syncUpdateLogExpandAll();
  }

  function toggleUpdateLogHistory(force) {
    const hist = $('updateLogHistory');
    const btn = $('btnUpdateLogAll');
    if (!hist || !btn) return;
    const willOpen = typeof force === 'boolean' ? force : hist.classList.contains('hidden');
    if (willOpen) renderUpdateLogHistory();
    hist.classList.toggle('hidden', !willOpen);
    btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    updateLogAllLabel(willOpen);
  }

