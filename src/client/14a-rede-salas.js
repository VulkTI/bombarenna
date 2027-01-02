  // =========================================================================
  // Rede — estado Net, envio, modais de sala e entrada em salas
  // Net, sendMsg, resetRoomView, criar/editar/entrar/assistir sala.
  // =========================================================================
  // =========================================================================
  // Rede: conexão, reconexão e mensagens
  // =========================================================================
  const Net = {
    ws: null,
    joined: false,
    pending: null, // payload de create/join/spectate vindo do menu
    awaiting: false, // pedido de entrada/transmissão aguardando o anfitrião de sala privada
    attempts: 0,
    retryTimer: null,
    guard: null,
    wantOpen: false,
  };

  function wsUrl() {
    return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host;
  }

  function sendMsg(obj) {
    if (Net.ws && Net.ws.readyState === 1) {
      try {
        Net.ws.send(JSON.stringify(obj));
      } catch (_) {
        /* ignora */
      }
    }
  }

  function hardCloseSocket() {
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    const ws = Net.ws;
    Net.ws = null;
    Net.joined = false;
    if (ws) {
      try {
        ws.close();
      } catch (_) {
        /* ignora */
      }
    }
  }

  function resetRoomView() {
    S.snap = null;
    S.lastRound = -1;
    deactivateLocal();
    S.remote.clear();
    S.overlaySig = '';
    S.overlayKind = '';
    S.overlayDeadline = 0;
    S.lastCountSec = -1;
    S.lobbySig = '';
    S.hudSig = '';
    S.reqSig = null;
    S.eventSig = '';
    S.particles.length = 0;
    S.rings.length = 0;
    S.floaters.length = 0;
    S.boltFx.length = 0;
    S.blinkGhosts.length = 0;
    S.shake = 0;
    cancelSlotDrag();
    S.touchPointers.clear();
    joyReset();
    bombCancelAll();
    resetAimState();
    S.keys.length = 0;
    clearSwapState();
    hideOverlay();
    Sound.stopAll(0);
    $('deadBanner').classList.add('hidden');
    $('waitBanner').classList.add('hidden');
  }

  function validName(raw) {
    return String(raw || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Jogador';
  }

  // Garante que há um nome salvo antes de qualquer ação de rede.
  function ensureName(force) {
    if (storeGet('bombarena_name') || (S.profile.name && S.profile.name.trim())) return profileName();
    openNameModal(force !== false);
    return '';
  }

  // Mapa inicial da sala: fora do Render a sala nasce SEM mapa (''), e o
  // anfitrião escolhe no modal de seleção antes de jogar. No Render os modais
  // ficam bloqueados ("Em breve"), então entra o último mapa usado/padrão para
  // o jogo continuar funcionando.
  function newRoomMapId() {
    return S.renderHost ? lastUsedMap() : '';
  }

  function startCreate(settings) {
    soundUnlock();
    const cfg = readSettings(settings || { ...DEFAULT_SETTINGS, mapId: newRoomMapId() });
    const name = ensureName(true);
    if (!name) {
      // Sem nome salvo: guarda a configuração e retoma a criação após salvar.
      S.pendingCreate = cfg;
      return;
    }
    S.pendingCreate = null;
    if (cfg.mapId) rememberMap(cfg.mapId);
    fsAutoEnter();
    hardCloseSocket();
    S.session = null;
    S.spectator = false;
    Net.pending = { t: 'create', name, pid: randomPid(), settings: cfg, char: S.profile.char || 'robo' };
    Net.attempts = 0;
    Net.wantOpen = true;
    setMenuMsg('');
    openSocket();
  }

  // -------------------------------------------------------------------------
  // Modal da sala em dois modos:
  //  - create: aberto no menu por "Criar Sala" — pergunta só a visibilidade
  //    (Pública, Código ou Privada). O mapa entra vazio (''): o anfitrião o
  //    escolhe no lobby antes de iniciar. No Render (modais bloqueados) entra
  //    o último mapa usado/padrão.
  //  - edit: aberto no lobby pelo anfitrião em "Configurações da sala" —
  //    visibilidade, tempo limite e permissões. O mapa fica no card do lobby
  //    (#mapPickModal) e a dificuldade não é editável por este modal.
  // -------------------------------------------------------------------------
  function showRoomCfgModal() {
    renderRoomCfgModal();
    $('roomCfgModal').classList.remove('hidden');
    setTimeout(() => {
      const first = document.querySelector('#roomCfgVis .vis-opt.active') || document.querySelector('#roomCfgVis .vis-opt');
      if (first) {
        try { first.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
      }
      const card = $('roomCfgModal').querySelector('.room-cfg-card');
      if (card) card.scrollTop = 0;
    }, 40);
  }

  function openCreateRoomModal() {
    S.pendingCreate = null;
    // Criar sala: pergunta só a visibilidade. O mapa entra vazio (fora do
    // Render) e é escolhido no lobby, em Configurações da sala.
    S.roomCfg = {
      open: true,
      mode: 'create',
      visibility: 'public',
      allowSpectators: true,
      allowJoin: true,
      mapId: newRoomMapId(),
      timeLimitSec: DEFAULT_TIME_LIMIT_SEC,
      difficulty: 'normal',
    };
    showRoomCfgModal();
  }

  function openEditRoomModal() {
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') return;
    const s = readSettings(S.room.settings);
    S.roomCfg = { open: true, mode: 'edit', ...s };
    showRoomCfgModal();
  }

  function closeRoomCfgModal() {
    closeMapPickModal(false);
    S.roomCfg.open = false;
    const modal = $('roomCfgModal');
    if (modal) modal.classList.add('hidden');
    const box = $('roomCfgTimeSlider');
    if (box) box.classList.remove('dragging');
  }

  // Barrinha do tempo limite: 1:30–3:00, de 30 em 30 s (passo = opções - 1).
  // setRoomCfgTime(sec) também dispara o pulso do valor, o pop do marco e o
  // sel_tempo.ogg ao mudar de verdade (arrastar a barra ou clicar num marco).
  function setRoomCfgTime(sec) {
    const cur = cleanTimeLimitSec(sec);
    const prev = S.roomCfg.timeLimitSec;
    const changed = prev !== cur;
    S.roomCfg.timeLimitSec = cur;
    const slider = $('roomCfgTime');
    if (!slider) return;
    const min = Number(slider.min);
    const max = Number(slider.max);
    const pct = max > min ? ((cur - min) / (max - min)) * 100 : 0;
    slider.value = String(cur);
    slider.style.setProperty('--fill', pct.toFixed(2) + '%');
    slider.setAttribute('aria-valuetext', formatClock(cur * 1000));
    const out = $('roomCfgTimeValue');
    if (out) {
      out.textContent = formatClock(cur * 1000);
      if (changed) {
        out.classList.remove('pulse');
        void out.offsetWidth;
        out.classList.add('pulse');
      }
    }
    for (const tick of document.querySelectorAll('#roomCfgTimeTicks [data-cfg-time-tick]')) {
      tick.classList.toggle('active', Number(tick.getAttribute('data-cfg-time-tick')) === cur);
    }
    if (changed && S.roomCfg && S.roomCfg.open) {
      soundUnlock();
      Sound.selTime();
    }
  }

  function renderRoomCfgModal() {
    const cfg = S.roomCfg;
    const createMode = cfg.mode === 'create';
    // O rework visual do modo criar vale só para "Criar Sala" (.is-create); o
    // modo editar (Configurações da sala, no lobby) tem estilo próprio em
    // :not(.is-create). A classe é alternada em todo render.
    const roomCfgCard = $('roomCfgModal') && $('roomCfgModal').querySelector('.room-cfg-card');
    if (roomCfgCard) roomCfgCard.classList.toggle('is-create', createMode);
    // Título, textos e botão mudam conforme o modo (criar sala x editar lobby).
    $('roomCfgEyebrow').textContent = createMode ? 'CRIAR SALA' : 'CONFIGURAÇÕES DA SALA';
    $('roomCfgTitle').textContent = createMode ? 'Que tipo de sala você quer?' : 'Configurações da sala';
    $('roomCfgSub').textContent = createMode
      ? S.renderHost
        ? 'Escolha quem pode entrar na sua sala. O mapa, a dificuldade Normal e o tempo padrão (1:30) já vão aplicados — no lobby dá para mudar tudo.'
        : 'Escolha quem pode entrar na sua sala. A dificuldade Normal e o tempo padrão (1:30) já vão aplicados; o mapa você escolhe no lobby, antes de jogar.'
      : 'Ajuste quem entra e assiste, o tempo da rodada e as permissões. Vale para todos.';
    $('btnRoomCfgConfirm').innerHTML = createMode ? uiIcon('plus') + 'Criar sala' : 'Salvar alterações';
    const gridSec = $('roomCfgGrid');
    const timeSec = $('roomCfgTimeSection');
    const permSec = $('roomCfgPermSection');
    // Tempo e permissões só aparecem no modo editar (lobby); ao criar a sala,
    // só a visibilidade importa.
    if (gridSec) gridSec.classList.toggle('hidden', createMode);
    if (timeSec) timeSec.classList.toggle('hidden', createMode);
    if (permSec) permSec.classList.toggle('hidden', createMode);
    const box = $('roomCfgTimeSlider');
    if (box) box.classList.remove('dragging');

    const opts = document.querySelectorAll('#roomCfgVis [data-cfg-vis]');
    for (const btn of opts) {
      const active = btn.getAttribute('data-cfg-vis') === cfg.visibility;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (createMode) return; // no modo criar só a visibilidade importa

    // Mapa bloqueado nesta versão cai para o padrão mesmo sem ser editável aqui.
    if (cfg.mapId && isMapLocked(cfg.mapId)) cfg.mapId = DEFAULT_MAP_ID;
    $('cfgAllowSpectators').checked = !!cfg.allowSpectators;
    $('cfgAllowJoin').checked = !!cfg.allowJoin;
    const timeSel = $('roomCfgTime');
    if (timeSel) {
      timeSel.min = String(TIME_LIMIT_OPTIONS_SEC[0]);
      timeSel.max = String(TIME_LIMIT_OPTIONS_SEC[TIME_LIMIT_OPTIONS_SEC.length - 1]);
      const step = TIME_LIMIT_OPTIONS_SEC.length > 1 ? Math.min(...TIME_LIMIT_OPTIONS_SEC.slice(1).map((v, i) => Math.abs(v - TIME_LIMIT_OPTIONS_SEC[i]))) : 30;
      timeSel.step = String(step);
      const ticks = $('roomCfgTimeTicks');
      if (ticks && ticks.dataset.opts !== TIME_LIMIT_OPTIONS_SEC.join(',')) {
        // v1.6.1: só recria os marcos quando as opções mudam. Trocar a
        // visibilidade (ou o mapa) redesenha o modal, mas não recria os
        // marcos — assim o marco ativo não repete a animação timeTickPop.
        ticks.innerHTML = TIME_LIMIT_OPTIONS_SEC.map((v) => `<span class="time-tick" data-cfg-time-tick="${v}">${formatClock(v * 1000)}</span>`).join('');
        ticks.dataset.opts = TIME_LIMIT_OPTIONS_SEC.join(',');
      }
    }
    setRoomCfgTime(cfg.timeLimitSec);
  }

  // Modal de seleção de mapas (#mapPickModal), aberto pelo card do mapa no
  // lobby: a escolha fica num rascunho e só vale ao clicar em "Confirmar
  // mapa"; fechar sem confirmar descarta.
  // No Render (S.renderHost) ou para mapas na lista de bloqueados, os cards
  // ficam ofuscados com cadeado e "Em breve" (sem clique).
  let mapPickStandalone = false;
  let mapPickDraft = '';
  // Modo difícil do mapa: segurar o card por MAP_HARD_HOLD_MS apenas arma o
  // gesto; em seguida a animação toca (fogo se espalhando ao ligar; água +
  // brilho ao desligar) e é preciso continuar segurando até ela terminar
  // para o modo difícil ser de fato ativado/desativado. Soltar antes cancela.
  let mapPickHard = false;
  const MAP_HARD_HOLD_MS = 600;
  const MAP_FIRE_ANIM_MS = 800;
  const MAP_HARD_OFF_MS = 900;
  let mapHardHold = null;
  let suppressMapClick = false;

  // Cria a camada de efeitos do card: fogo e água são sprites PNG quadro a
  // quadro (tocados por CSS) e a caveira é desenhada pelo ::before.
  function appendMapPickFx(btn) {
    const fx = document.createElement('span');
    fx.className = 'map-pick-fx';
    fx.setAttribute('aria-hidden', 'true');
    const fire = document.createElement('span');
    fire.className = 'map-pick-fire';
    for (const cls of ['map-pick-fire-spread', 'map-pick-fire-static']) {
      const layer = document.createElement('span');
      layer.className = cls;
      fire.appendChild(layer);
    }
    const water = document.createElement('span');
    water.className = 'map-pick-water';
    const waterFrames = document.createElement('span');
    waterFrames.className = 'map-pick-water-frames';
    water.appendChild(waterFrames);
    const skull = document.createElement('span');
    skull.className = 'map-pick-skull';
    for (const el of [fire, water, skull]) fx.appendChild(el);
    btn.appendChild(fx);
  }

  function stopMapHardHold(cancel) {
    if (!mapHardHold) return;
    cancelAnimationFrame(mapHardHold.raf);
    clearTimeout(mapHardHold.timer);
    const card = mapHardHold.card;
    const wasAnim = mapHardHold.phase === 'anim';
    mapHardHold = null;
    // Soltar durante a animação cancela o som da moldura com fade curto.
    if (cancel && wasAnim) Sound.stopCue('mapFrame', 0.06);
    if (!card) return;
    // Cancelar durante a varredura fecha a máscara na hora (CSS .is-hard-hold)
    // e desfaz uma extinção em andamento (volta a moldura estática de .is-hard).
    card.classList.remove('is-hard-hold', 'is-extinguishing');
  }

  function finishMapHardOff(opt) {
    const grid = $('mapPickGrid');
    if (grid) grid.querySelectorAll('.map-pick-opt.is-extinguishing').forEach((el) => setMapHardOnCard(el, false));
    if (opt) setMapHardOnCard(opt, false);
    mapPickHard = false;
    updateMapPickHint();
  }

  function setMapHardOnCard(opt, on) {
    if (!opt) return;
    opt.classList.remove('is-extinguishing', 'is-hard-hold');
    opt.classList.toggle('is-hard', !!on);
    opt.style.removeProperty('--hard-hold');
  }

  function updateMapPickHint() {
    const hint = $('mapPickHint');
    const confirmBtn = $('btnMapPickConfirm');
    if (confirmBtn) confirmBtn.disabled = !mapPickDraft;
    if (!hint || S.renderHost) return;
    if (mapPickHard && mapPickDraft) {
      // v2: sem texto de dica ao escolher o mapa / ativar o modo difícil.
      hint.textContent = '';
    } else if (mapPickDraft) {
      hint.textContent = '';
    } else {
      hint.textContent = 'Escolha um mapa para a sala — sem mapa escolhido a partida não pode ser iniciada.';
    }
  }

  function refreshMapPickSelection() {
    for (const opt of document.querySelectorAll('#mapPickGrid [data-map-pick]')) {
      applyMapPickCardState(opt, opt.getAttribute('data-map-pick') === mapPickDraft);
    }
    updateMapPickHint();
  }

  function beginMapHardHold(opt) {
    if (!mapPickStandalone || !opt || opt.disabled) return;
    if (opt.classList.contains('is-extinguishing') || opt.classList.contains('is-hard-hold')) return;
    if (mapHardHold) return;
    // 0–600 ms: só arma o gesto (nenhum efeito visual ainda).
    const state = { card: opt, raf: 0, timer: 0, phase: 'arm' };
    mapHardHold = state;
    state.timer = setTimeout(() => startMapHardAnim(state), MAP_HARD_HOLD_MS);
  }

  // Aos 600 ms a animação COMEÇA; o hold precisa continuar até ela acabar.
  // Ativar: .is-hard-hold dispara a varredura do fogo (800 ms) → .is-hard.
  // Desligar: .is-extinguishing dispara água + brilho (900 ms) → remove .is-hard.
  function startMapHardAnim(state) {
    if (mapHardHold !== state) return;
    const opt = state.card;
    const turningOff = opt.classList.contains('is-hard');
    state.phase = 'anim';
    suppressMapClick = true;
    soundUnlock();
    // O fogo/água da moldura toca alinhado à animação CSS (800/900 ms); se o
    // jogador soltar antes, stopMapHardHold cancela o cue com fade curto.
    Sound.mapFrame(turningOff ? 'water' : 'fire');
    if (turningOff) {
      opt.classList.add('is-extinguishing');
      state.timer = setTimeout(() => finishMapHardOffAnimated(state), MAP_HARD_OFF_MS);
    } else {
      opt.classList.add('is-hard-hold');
      state.timer = setTimeout(() => finishMapHardOnAnimated(state), MAP_FIRE_ANIM_MS);
    }
  }

  function finishMapHardOnAnimated(state) {
    if (mapHardHold !== state) return;
    const opt = state.card;
    mapHardHold = null;
    opt.classList.remove('is-hard-hold');
    const mapId = opt.getAttribute('data-map-pick');
    if (mapId && mapId !== mapPickDraft) mapPickDraft = mapId;
    const grid = $('mapPickGrid');
    if (grid) grid.querySelectorAll('.map-pick-opt').forEach((el) => {
      if (el !== opt) setMapHardOnCard(el, false);
    });
    refreshMapPickSelection();
    setMapHardOnCard(opt, true);
    mapPickHard = true;
    updateMapPickHint();
  }

  function finishMapHardOffAnimated(state) {
    if (mapHardHold !== state) return;
    const opt = state.card;
    mapHardHold = null;
    opt.classList.remove('is-extinguishing');
    finishMapHardOff(opt);
  }

  // Marca/desmarca um card de mapa no seletor e mantém o selo de verificado
  // apenas no card selecionado (sem recriar a grade).
  function applyMapPickCardState(opt, on) {
    opt.classList.toggle('active', on);
    opt.setAttribute('aria-pressed', on ? 'true' : 'false');
    let seal = opt.querySelector('.map-pick-verified');
    if (on) {
      if (!seal) {
        seal = document.createElement('span');
        seal.className = 'map-pick-verified';
        seal.setAttribute('aria-hidden', 'true');
        seal.title = 'Mapa selecionado';
        seal.innerHTML = uiIcon('check');
        opt.appendChild(seal);
      }
    } else if (seal) {
      seal.remove();
    }
  }

  function renderMapPickModal() {
    const grid = $('mapPickGrid');
    const modalEl = $('mapPickModal');
    if (!grid || !modalEl) return;
    if (!mapPickStandalone) return;
    const lockedAll = !!S.renderHost;
    if (mapPickDraft && isMapLocked(mapPickDraft)) mapPickDraft = '';
    const card = modalEl.querySelector('.pick-card');
    if (card) {
      card.classList.toggle('is-locked', lockedAll);
      card.classList.toggle('is-standalone', mapPickStandalone);
    }
    const banner = $('mapPickLock');
    if (banner) banner.classList.toggle('hidden', !lockedAll);
    const title = $('mapPickTitle');
    if (title) title.textContent = lockedAll ? 'Novos mapas em breve' : 'Escolha o cenário da arena';
    grid.replaceChildren();
    const maps = MAPS ? MAPS.listMaps() : [mapInfo(DEFAULT_MAP_ID)];
    const cur = mapPickDraft && MAPS && MAPS.isMapId(mapPickDraft) && !isMapLocked(mapPickDraft) ? mapPickDraft : '';
    for (const m of maps) {
      const itemLocked = lockedAll || isMapLocked(m.id);
      const on = !itemLocked && m.id === cur;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-opt map-pick-opt' + (on ? ' active' : '') + (itemLocked ? ' locked' : '');
      btn.style.setProperty('--i', String(grid.childElementCount));
      btn.setAttribute('data-map-pick', m.id);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (itemLocked) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.title = m.name + ': em breve';
      }

      const thumbWrap = document.createElement('span');
      thumbWrap.className = 'map-opt-thumb' + (itemLocked ? ' locked' : '');
      const thumb = mapAssetUrl(m, 'thumb');
      if (thumb) {
        const img = document.createElement('img');
        img.src = thumb;
        img.alt = '';
        img.width = 160;
        img.height = 90;
        img.loading = 'lazy';
        img.draggable = false;
        thumbWrap.appendChild(img);
      } else {
        const noimg = document.createElement('span');
        noimg.className = 'map-opt-noimg';
        noimg.setAttribute('aria-hidden', 'true');
        noimg.innerHTML = uiIcon('globe');
        thumbWrap.appendChild(noimg);
      }
      if (itemLocked) {
        const lock = document.createElement('span');
        lock.className = 'map-opt-thumb-lock';
        lock.setAttribute('aria-hidden', 'true');
        lock.innerHTML = uiIcon('lock');
        thumbWrap.appendChild(lock);
      }
      btn.appendChild(thumbWrap);

      // Em repouso o card mostra só a imagem; no hover/foco um fundo sólido
      // sobe por cima e revela o nome (em negrito) e a descrição do mapa.
      const info = document.createElement('span');
      info.className = 'map-opt-info';
      const b = document.createElement('b');
      b.appendChild(document.createTextNode(m.name));
      if (itemLocked) {
        const tag = document.createElement('span');
        tag.className = 'map-opt-lock-tag';
        tag.innerHTML = uiIcon('lock');
        tag.appendChild(document.createTextNode('Em breve'));
        b.appendChild(document.createTextNode(' '));
        b.appendChild(tag);
      }
      info.appendChild(b);
      const small = document.createElement('small');
      small.textContent = itemLocked
        ? lockedAll
          ? 'Novo cenário a caminho — fique de olho!'
          : 'Este mapa chegará numa próxima atualização.'
        : m.description || m.tagline || '';
      info.appendChild(small);
      btn.appendChild(info);
      appendMapPickFx(btn);
      grid.appendChild(btn);
      if (on) applyMapPickCardState(btn, true);
      if (on && mapPickHard) setMapHardOnCard(btn, true);
    }
    // No Render todos os cards ficam ofuscados; um card "???" extra alimenta o
    // hype de novos cenários que ainda vão chegar.
    if (lockedAll) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-opt map-pick-opt locked is-soon';
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
      btn.title = 'Novo cenário: em breve';
      btn.style.setProperty('--i', String(grid.childElementCount));
      const tw = document.createElement('span');
      tw.className = 'map-opt-thumb locked';
      const mark = document.createElement('span');
      mark.className = 'map-opt-soon-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '?';
      tw.appendChild(mark);
      const lock = document.createElement('span');
      lock.className = 'map-opt-thumb-lock';
      lock.setAttribute('aria-hidden', 'true');
      lock.innerHTML = uiIcon('lock');
      tw.appendChild(lock);
      btn.appendChild(tw);
      const info = document.createElement('span');
      info.className = 'map-opt-info';
      const b = document.createElement('b');
      b.appendChild(document.createTextNode('??? '));
      const tag = document.createElement('span');
      tag.className = 'map-opt-lock-tag';
      tag.innerHTML = uiIcon('lock');
      tag.appendChild(document.createTextNode('Em breve'));
      b.appendChild(tag);
      info.appendChild(b);
      const sm = document.createElement('small');
      sm.textContent = 'Novo cenário a caminho — fique de olho!';
      info.appendChild(sm);
      btn.appendChild(info);
      grid.appendChild(btn);
    }
    const hint = $('mapPickHint');
    if (hint && lockedAll) {
      hint.textContent = 'Estamos preparando novos cenários. Em breve a seleção será liberada por aqui!';
    } else {
      updateMapPickHint();
    }
    const actions = $('mapPickActions');
    if (actions) actions.classList.toggle('hidden', lockedAll);
    const confirmBtn = $('btnMapPickConfirm');
    if (confirmBtn) confirmBtn.disabled = !cur;
  }

  // Abre o seletor de mapas a partir do card do mapa no lobby (anfitrião).
  function openMapPickModal() {
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') return;
    stopMapHardHold(true);
    mapPickStandalone = true;
    const s = readSettings(S.room.settings);
    mapPickDraft = s.mapId && MAPS && MAPS.isMapId(s.mapId) && !isMapLocked(s.mapId) ? s.mapId : '';
    mapPickHard = s.difficulty === 'hard' && !!mapPickDraft;
    renderMapPickModal();
    const modal = $('mapPickModal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeMapPickModal(focusBack) {
    const modal = $('mapPickModal');
    if (!modal || modal.classList.contains('hidden')) return;
    const wasStandalone = mapPickStandalone;
    stopMapHardHold(true);
    modal.classList.add('hidden');
    mapPickStandalone = false;
    mapPickDraft = '';
    mapPickHard = false;
    if (focusBack === false) return;
    if (wasStandalone) {
      setTimeout(() => {
        const btn = document.querySelector('#lobbySettings [data-open-map-pick]');
        const pick = $('mapPickModal');
        if (btn && pick && pick.classList.contains('hidden')) {
          try { btn.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
        }
      }, 0);
    }
  }

  function confirmMapPick() {
    if (!mapPickStandalone || !mapPickDraft) return;
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') {
      closeMapPickModal(false);
      return;
    }
    const s = readSettings(S.room.settings);
    const prevMap = s.mapId && MAPS && MAPS.isMapId(s.mapId) ? cleanRoomMapId(s.mapId) : '';
    const mapId = cleanRoomMapId(mapPickDraft);
    const nextDiff = mapPickHard ? 'hard' : 'normal';
    if (mapId === prevMap && nextDiff === cleanDifficulty(s.difficulty)) {
      soundUnlock();
      closeMapPickModal();
      return;
    }
    soundUnlock();
    Sound.uiConfirm();
    const settings = {
      visibility: s.visibility,
      allowSpectators: !!s.allowSpectators,
      allowJoin: !!s.allowJoin,
      mapId,
      timeLimitSec: cleanTimeLimitSec(s.timeLimitSec),
      difficulty: nextDiff,
    };
    closeMapPickModal(false);
    if (settings.mapId) rememberMap(settings.mapId);
    sendMsg({ t: 'settings', settings });
    toast('Mapa da sala atualizado.', 1800);
    setTimeout(() => {
      const btn = document.querySelector('#lobbySettings [data-open-map-pick]');
      if (btn) {
        try { btn.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
      }
    }, 0);
  }

  function pickMap(rawId) {
    if (!mapPickStandalone) return;
    if (S.renderHost) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Novos mapas chegam em breve. Fique de olho!', 2400);
      return;
    }
    const mapId = cleanMapId(rawId);
    if (isMapLocked(mapId)) {
      soundUnlock();
      Sound.selUnavailable();
      toast(`${mapInfo(mapId).name} chegará em breve.`, 2400);
      return;
    }
    if (!MAPS || !MAPS.isMapId(mapId)) return;
    const nextId = allowedMapId(mapId);
    // Clicar de novo no mapa já marcado não repete som nem a animação dos cards.
    if (nextId === mapPickDraft) return;
    stopMapHardHold(true);
    // Trocar de mapa zera o modo difícil (ele pertence ao mapa selecionado).
    if (mapPickHard) {
      mapPickHard = false;
      const grid = $('mapPickGrid');
      if (grid) grid.querySelectorAll('.map-pick-opt').forEach((el) => setMapHardOnCard(el, false));
    }
    mapPickDraft = nextId;
    soundUnlock();
    Sound.selMap(nextId);
    // Atualiza só o estado dos cards já montados (não recria a grade), para
    // não piscar nem reiniciar a animação de entrada a cada seleção.
    refreshMapPickSelection();
  }

  function confirmRoomCfg() {
    const cfg = S.roomCfg;
    if (!cfg.open) return;
    soundUnlock();
    if (cfg.mode === 'create') {
      const picked = cfg.mapId && MAPS && MAPS.isMapId(cfg.mapId) ? allowedMapId(cfg.mapId) : '';
      const settings = readSettings({
        ...DEFAULT_SETTINGS,
        visibility: cfg.visibility,
        mapId: picked || (S.renderHost ? lastUsedMap() : ''),
        timeLimitSec: DEFAULT_TIME_LIMIT_SEC,
        difficulty: 'normal',
      });
      Sound.uiConfirm();
      closeRoomCfgModal();
      startCreate(settings);
      return;
    }
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') {
      closeRoomCfgModal();
      return;
    }
    Sound.uiConfirm();
    closeRoomCfgModal();
    const mapId = cleanRoomMapId(cfg.mapId);
    const settings = {
      visibility: cfg.visibility,
      allowSpectators: !!cfg.allowSpectators,
      allowJoin: !!cfg.allowJoin,
      mapId,
      timeLimitSec: cleanTimeLimitSec(cfg.timeLimitSec),
      difficulty: cleanDifficulty(cfg.difficulty),
    };
    if (settings.mapId) rememberMap(settings.mapId);
    sendMsg({ t: 'settings', settings });
    toast('Configurações da sala salvas.', 1900);
  }

  function startJoin(code) {
    soundUnlock();
    const name = ensureName(true);
    if (!name) return;
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) {
      setMenuMsg('Digite o código de 4 caracteres da sala.');
      $('inputCode').focus();
      return;
    }
    fsAutoEnter();
    hardCloseSocket();
    S.session = null;
    S.spectator = false;
    const pid = storeGet('bombarena_pid_' + code) || randomPid();
    Net.pending = { t: 'join', room: code, name, pid, char: S.profile.char || 'robo' };
    Net.attempts = 0;
    Net.wantOpen = true;
    setMenuMsg('');
    openSocket();
  }

  function startSpectate(code) {
    soundUnlock();
    const name = ensureName(true);
    if (!name) return;
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) return;
    fsAutoEnter();
    hardCloseSocket();
    S.session = null;
    S.spectator = false;
    Net.pending = { t: 'spectate', room: code, name };
    Net.attempts = 0;
    Net.wantOpen = true;
    setMenuMsg('');
    openSocket();
  }

  function submitJoin() {
    startJoin(S.inviteCode || $('inputCode').value);
  }

  function submitCreate() {
    startCreate();
  }

  function pendingLabel(p) {
    if (!p) return 'Conectando…';
    if (p.t === 'create') return 'Criando sala…';
    if (p.t === 'spectate') return 'Entrando para assistir…';
    return 'Entrando na sala…';
  }
