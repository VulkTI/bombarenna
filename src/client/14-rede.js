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

  function startCreate(settings) {
    soundUnlock();
    const cfg = readSettings(settings || { ...DEFAULT_SETTINGS, mapId: lastUsedMap() });
    const name = ensureName(true);
    if (!name) {
      // Sem nome salvo: guarda a configuração e retoma a criação após salvar.
      S.pendingCreate = cfg;
      return;
    }
    S.pendingCreate = null;
    rememberMap(cfg.mapId);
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
  //    (Pública, Código ou Privada). O mapa (último usado; padrão Arena
  //    Voltaica) e o tempo (padrão 1:30) já entram aplicados e se ajustam no
  //    lobby, em Configurações da sala.
  //  - edit: aberto no lobby pelo anfitrião em "Configurações da sala" — todas
  //    as opções (visibilidade, mapa, tempo e permissões).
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
    // Criar sala: pergunta só a visibilidade. O mapa entra com o último usado
    // (padrão Arena Voltaica) e pode ser trocado no lobby, em Configurações.
    S.roomCfg = {
      open: true,
      mode: 'create',
      visibility: 'public',
      allowSpectators: true,
      allowJoin: true,
      mapId: lastUsedMap(),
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
    S.roomCfg.open = false;
    const modal = $('roomCfgModal');
    if (modal) modal.classList.add('hidden');
    const box = $('roomCfgTimeSlider');
    if (box) box.classList.remove('dragging');
  }

  // Barrinha do tempo limite: 1:30–3:00, de 30 em 30 s (passo = opções - 1).
  // setRoomCfgTime(sec) também dispara o pulso do valor, o pop do marco e o
  // tick.ogg ao mudar de verdade (arrastar a barra ou clicar num marco).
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
      Sound.tick();
    }
  }

  function renderRoomCfgModal() {
    const cfg = S.roomCfg;
    const createMode = cfg.mode === 'create';
    // Título, textos e botão mudam conforme o modo (criar sala x editar lobby).
    $('roomCfgEyebrow').textContent = createMode ? 'CRIAR SALA' : 'CONFIGURAÇÕES DA SALA';
    $('roomCfgTitle').textContent = createMode ? 'Que tipo de sala você quer?' : 'Configurações da sala';
    $('roomCfgSub').textContent = createMode
      ? 'Escolha quem pode entrar na sua sala. O mapa, a dificuldade Normal e o tempo padrão (1:30) já vão aplicados — no lobby dá para mudar tudo.'
      : 'Altere quem pode entrar e assistir, o mapa, a dificuldade e o tempo limite. As mudanças valem para todos.';
    $('btnRoomCfgConfirm').textContent = createMode ? 'Criar sala' : 'Salvar alterações';
    const mapSec = $('roomCfgMapSection');
    const timeSec = $('roomCfgTimeSection');
    const permSec = $('roomCfgPermSection');
    const diffSec = $('roomCfgDiffSection');
    // Mapa, dificuldade, tempo e permissões só aparecem no modo editar
    // (lobby); ao criar a sala, só a visibilidade importa.
    if (mapSec) mapSec.classList.toggle('hidden', createMode);
    if (diffSec) diffSec.classList.toggle('hidden', createMode);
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
    // Dificuldade: botão ativo + texto de ajuda conforme o mapa escolhido.
    const diff = cleanDifficulty(cfg.difficulty);
    for (const btn of document.querySelectorAll('#roomCfgDiff [data-cfg-diff]')) {
      const active = btn.getAttribute('data-cfg-diff') === diff;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    const diffHint = $('roomCfgDiffHint');
    if (diffHint) {
      const hintMap = cleanMapId(cfg.mapId);
      diffHint.textContent = hintMap === 'campos-gramados'
        ? 'No modo difícil, a borboleta ladra passa a armar armadilhas com as bombas roubadas: ela larga a bomba perto de você, em cantos e corredores, para bloquear suas saídas.'
        : hintMap === 'arena-voltaica'
          ? 'No modo difícil, o raio da Arena Voltaica cai com mais frequência e deixa os jogadores atordoados e mais lentos por mais tempo.'
          : 'No modo difícil, os eventos do mapa ficam mais perigosos.';
    }
    // Mapa (cards com miniatura): no modo editar o mapa atual da sala fica
    // ativo (no modo criar a seção fica oculta e o mapa entra com o último usado).
    const mapSel = $('roomCfgMap');
    if (mapSel) {
      if (isMapLocked(cfg.mapId)) cfg.mapId = DEFAULT_MAP_ID;
      const maps = MAPS ? MAPS.listMaps() : [mapInfo(DEFAULT_MAP_ID)];
      const curMap = !createMode && cfg.mapId && MAPS && MAPS.isMapId(cfg.mapId) ? cfg.mapId : null;
      mapSel.innerHTML = maps
        .map((m) => {
          const locked = isMapLocked(m.id);
          const on = !locked && m.id === curMap;
          const thumb = mapAssetUrl(m, 'thumb');
          const lockNote = locked ? 'Este mapa chegará numa próxima atualização.' : '';
          return `<button type="button" class="map-opt${on ? ' active' : ''}${locked ? ' locked' : ''}" data-cfg-map="${esc(m.id)}" aria-pressed="${on ? 'true' : 'false'}"${locked ? ' disabled aria-disabled="true"' : ''}${locked ? ` title="${esc(m.name)}: em breve"` : ''}>
            <span class="map-opt-thumb${locked ? ' locked' : ''}">${thumb ? `<img src="${esc(thumb)}" alt="" width="160" height="90" loading="lazy">` : '<span class="map-opt-noimg" aria-hidden="true">🗺️</span>'}${locked ? `<span class="map-opt-thumb-lock" aria-hidden="true">${uiIcon('lock')}</span>` : ''}</span>
            <span class="map-opt-txt"><b>${esc(m.name)}${locked ? ` <span class="map-opt-lock-tag">${uiIcon('lock')} Em breve</span>` : ''}</b><small>${locked ? esc(lockNote) : esc(m.tagline || m.description || '')}</small></span>
            <span class="map-opt-check" aria-hidden="true">✓</span>
          </button>`;
        })
        .join('');
    }
    if (createMode) return; // no modo criar só a visibilidade importa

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

  function confirmRoomCfg() {
    const cfg = S.roomCfg;
    if (!cfg.open) return;
    soundUnlock();
    if (cfg.mode === 'create') {
      const settings = readSettings({
        ...DEFAULT_SETTINGS,
        visibility: cfg.visibility,
        mapId: cfg.mapId && MAPS && MAPS.isMapId(cfg.mapId) ? cfg.mapId : lastUsedMap(),
        timeLimitSec: DEFAULT_TIME_LIMIT_SEC,
        difficulty: 'normal',
      });
      closeRoomCfgModal();
      startCreate(settings);
      return;
    }
    if (!S.room || !S.you || S.room.hostId !== S.you.id || S.room.phase !== 'lobby') {
      closeRoomCfgModal();
      return;
    }
    closeRoomCfgModal();
    const settings = {
      visibility: cfg.visibility,
      allowSpectators: !!cfg.allowSpectators,
      allowJoin: !!cfg.allowJoin,
      mapId: cleanMapId(cfg.mapId),
      timeLimitSec: cleanTimeLimitSec(cfg.timeLimitSec),
      difficulty: cleanDifficulty(cfg.difficulty),
    };
    rememberMap(settings.mapId);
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

  function openSocket() {
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    if (Net.ws && Net.ws.readyState <= 1) return;

    Net.attempts += 1;
    const isRetry = Net.attempts > 1;

    if (Net.pending) {
      if (S.screen !== 'menu') showScreen('menu');
      setMenuBusy(true, isRetry
        ? `Acordando o servidor… tentativa ${Net.attempts} (o 1º acesso ao plano grátis pode levar até 1 min)`
        : pendingLabel(Net.pending));
    } else if (S.session) {
      setConnBanner(
        true,
        Net.attempts > 2
          ? 'Reconectando… o servidor gratuito pode estar acordando (até 1 min).'
          : 'Conexão perdida. Reconectando…'
      );
    }

    let ws;
    try {
      ws = new WebSocket(wsUrl());
    } catch (_) {
      scheduleReconnect();
      return;
    }
    Net.ws = ws;
    Net.joined = false;
    Net.awaiting = false;

    Net.guard = setTimeout(() => {
      if (Net.ws === ws && !Net.joined && !Net.awaiting) {
        try {
          ws.close();
        } catch (_) {
          /* ignora */
        }
      }
    }, 9000);

    ws.onopen = () => {
      if (Net.ws !== ws) return;
      if (Net.pending) {
        try {
          ws.send(JSON.stringify(Net.pending));
        } catch (_) {
          /* ignora */
        }
      } else if (S.session) {
        try {
          if (S.session.spectator) {
            ws.send(JSON.stringify({ t: 'spectate', room: S.session.code, name: S.session.name }));
          } else {
            ws.send(JSON.stringify({ t: 'join', room: S.session.code, name: S.session.name, pid: S.session.pid, char: S.profile.char || 'robo' }));
          }
        } catch (_) {
          /* ignora */
        }
      }
    };

    ws.onmessage = (ev) => {
      if (Net.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (msg.t === 'joined') {
        clearTimeout(Net.guard);
        Net.joined = true;
        Net.attempts = 0;
        Net.awaiting = false;
        Net.pending = null;
        setConnBanner(false);
        setMenuBusy(false);
        setMenuMsg('');
        handleJoined(msg);
        return;
      }
      if (msg.t === 'spectating') {
        clearTimeout(Net.guard);
        Net.joined = true;
        Net.attempts = 0;
        Net.awaiting = false;
        Net.pending = null;
        setConnBanner(false);
        setMenuBusy(false);
        setMenuMsg('');
        handleSpectating(msg);
        return;
      }
      if (msg.t === 'requestSent') {
        // Sala privada: o pedido fica aguardando o anfitrião aceitar (sem timeout curto).
        clearTimeout(Net.guard);
        Net.awaiting = true;
        setMenuBusy(true, msg.as === 'spectator'
          ? 'Pedido para assistir enviado. Aguardando o anfitrião autorizar…'
          : 'Pedido de entrada enviado. Aguardando o anfitrião autorizar…');
        return;
      }
      if (msg.t === 'error') {
        handleServerError(msg);
        return;
      }
      onMessage(msg);
    };

    ws.onclose = () => {
      if (Net.ws !== ws) return;
      clearTimeout(Net.guard);
      Net.ws = null;
      Net.joined = false;
      Net.awaiting = false;
      if (Net.pending) {
        // Não conseguiu nem entrar: provavelmente servidor gratuito acordando.
        if (Net.attempts >= 20) {
          Net.pending = null;
          Net.wantOpen = false;
          setMenuBusy(false);
          setMenuMsg('Não foi possível conectar ao servidor. Tente novamente em alguns instantes.');
        } else {
          setMenuBusy(true);
          scheduleReconnect();
        }
      } else if (Net.awaiting) {
        // A conexão caiu antes de o anfitrião responder ao pedido.
        Net.awaiting = false;
        setMenuBusy(false);
        setMenuMsg('A conexão caiu antes de o anfitrião responder. Tente novamente.');
      } else if (S.session) {
        scheduleReconnect();
      }
    };

    ws.onerror = () => {};
  }

  function scheduleReconnect() {
    clearTimeout(Net.retryTimer);
    if (!Net.wantOpen) return;
    const delay = Net.pending ? 1200 : Math.min(3500, 700 + Net.attempts * 400);
    Net.retryTimer = setTimeout(() => {
      if (Net.wantOpen) openSocket();
    }, delay);
  }

  // Volta ao menu inicial encerrando qualquer sessão/pedido em andamento.
  function abandonToMenu(text, info) {
    Net.pending = null;
    Net.awaiting = false;
    Net.wantOpen = false;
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
    S.session = null;
    S.room = null;
    S.you = null;
    S.spectator = false;
    document.body.classList.remove('spectating');
    histAfterLeave();
    resetRoomView();
    resetLobbyView();
    renderRequestPanel();
    setConnBanner(false);
    setMenuBusy(false);
    setMenuMsg(text || '', !!info);
    if ($('joinPanel') && !$('joinPanel').classList.contains('hidden')) {
      // permanece na lista de salas para tentar outra
      showScreen('menu');
      S.inviteCode = '';
      $('screen-menu').classList.remove('invite-mode');
    } else {
      exitInviteMode({ keepUrl: true });
      clearRoomUrl();
      showScreen('menu');
    }
    fetchRooms();
  }

  function handleServerError(msg) {
    const text = msg.msg || 'Algo deu errado.';
    const joinErrors = ['NO_ROOM', 'FULL', 'JOIN_BLOCKED', 'DENIED', 'WATCH_OFF', 'NOT_LIVE', 'WATCH_FULL', 'REQUEST_TIMEOUT', 'ROOM_CLOSED'];
    const fatal = joinErrors.includes(msg.code) || !!Net.pending || !Net.joined;
    if (!fatal) {
      toast(text);
      return;
    }
    abandonToMenu(text, false);
  }

  function readSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      visibility: s.visibility === 'code' || s.visibility === 'private' ? s.visibility : 'public',
      allowSpectators: s.allowSpectators !== false,
      allowJoin: s.allowJoin !== false,
      mapId: allowedMapId(s.mapId),
      timeLimitSec: cleanTimeLimitSec(s.timeLimitSec),
      difficulty: cleanDifficulty(s.difficulty),
    };
  }

  function roomFromMsg(msg) {
    return {
      code: msg.code,
      phase: msg.phase,
      hostId: msg.hostId,
      target: msg.target || TARGET,
      players: msg.players || [],
      settings: readSettings(msg.settings),
      spectators: msg.spectators || 0,
      requests: msg.requests || [],
    };
  }

  function handleJoined(msg) {
    const prevCode = S.room && S.room.code;
    deactivateLocal();
    S.spectator = false;
    document.body.classList.remove('spectating');
    S.you = { id: msg.you.id, host: !!msg.you.host };
    S.room = roomFromMsg(msg);
    applyMapTheme(S.room.settings.mapId);
    const me = S.room.players.find((p) => p.id === msg.you.id);
    const name = me ? me.name : profileName();
    S.session = { code: msg.code, pid: msg.you.id, name };
    Net.wantOpen = true;
    storeSet('bombarena_pid_' + msg.code, msg.you.id);
    storeSet('bombarena_name', name);
    S.profile.name = name;
    updateNameChip();
    histPushGuard(msg.code);
    if (prevCode !== msg.code) {
      resetRoomView();
      S.hudSig = '';
      S.remote.clear();
    }
    renderRequestPanel();

    if (msg.phase === 'lobby') {
      S.snap = null;
      hideOverlay();
      showScreen('lobby');
      renderLobby();
    } else {
      // entrou com partida em andamento (ou reconectou): o estado chega em seguida
      showScreen('game');
      resetRoomViewKeepSnap();
      if (!S.snap) renderRoomHud();
    }
  }

  // Espectador: assiste à partida sem ocupar vaga, sem controles e sem agir.
  function handleSpectating(msg) {
    deactivateLocal();
    S.spectator = true;
    S.you = null;
    S.room = roomFromMsg(msg);
    S.room.requests = [];
    S.session = { code: msg.code, pid: null, name: profileName(), spectator: true };
    Net.wantOpen = true;
    S.hudSig = '';
    S.remote.clear();
    resetRoomView();
    resetLobbyView();
    S.room = roomFromMsg(msg);
    S.room.requests = [];
    document.body.classList.add('spectating');
    renderRequestPanel();
    histPushGuard(msg.code);
    showScreen('game');
    updateSpecBanner();
    renderRoomHud();
    scheduleFitArena();
    toast('👁 Você está assistindo. Boa diversão!', 2200);
  }

  // Ao reconectar no meio de uma partida mantemos o último snapshot na tela até o novo chegar.
  function resetRoomViewKeepSnap() {
    if (!S.snap) return;
    S.overlaySig = '';
  }

  function updateSpecBanner() {
    const el = $('specBanner');
    if (!el) return;
    if (!S.spectator || !S.room) {
      if (!el.classList.contains('hidden')) el.classList.add('hidden');
      return;
    }
    const n = S.room.spectators || 0;
    const text = `👁 ASSISTINDO · Sala ${S.room.code}${n ? ` · ${n} espectador${n > 1 ? 'es' : ''}` : ''}`;
    // v1.10: chamado a cada snapshot (20 Hz); só escreve quando o texto muda.
    if (el.textContent !== text) el.textContent = text;
    if (el.classList.contains('hidden')) el.classList.remove('hidden');
  }

  function handleRoom(msg) {
    if (!S.room || msg.code !== S.room.code) return;
    S.room = roomFromMsg(msg);
    applyMapTheme(S.room.settings.mapId);
    // Para não-anfitrião / espectador a lista de pedidos não vem no payload.
    if (!(S.you && S.room.hostId === S.you.id)) S.room.requests = [];
    if (S.you) S.you.host = msg.hostId === S.you.id;
    renderRequestPanel();
    if (S.spectator) {
      updateSpecBanner();
      return;
    }

    if (msg.phase === 'lobby') {
      if (S.screen !== 'lobby') {
        resetRoomView();
        showScreen('lobby');
      }
      S.snap = null;
      renderLobby();
      return;
    }
    if (S.swapReq) closeSwapNotice(null);
    if (S.screen === 'lobby') {
      showScreen('game');
      if (!S.snap) renderRoomHud();
    } else if (S.screen === 'game' && S.snap) {
      renderHud(S.snap);
    }
  }

  function handleState(snap) {
    const now = performance.now();
    S.snap = snap;
    S.snapAt = now;
    if (S.room) S.room.phase = snap.phase;
    if (S.screen !== 'game') showScreen('game');

    if (S.lastRound !== snap.round) {
      S.lastRound = snap.round;
      S.particles.length = 0;
      S.rings.length = 0;
      S.floaters.length = 0;
      S.boltFx.length = 0;
      S.blinkGhosts.length = 0;
      S.shake = 0;
      S.remote.clear();
    }

    syncLocal(snap);
    reconcileLocalBombs(snap, now);
    syncMatchAudio(snap);
    processFx(snap, now);
    syncAimState(now);
    // renderHud só refaz o layout (fitArena) quando o HUD muda de verdade;
    // não forçamos leitura de layout a cada snapshot (20 Hz).
    renderHud(snap);
    renderOverlay(snap);
    updateEventBadge(now);
    // v1.10: garante o loop ativo na tela de jogo (ex.: ao voltar do segundo
    // plano ou entrar na partida no meio dela).
    ensureLoop();
  }

  function handleKicked(msg) {
    abandonToMenu(msg.msg || 'Você saiu da sala.', true);
  }

  function onMessage(msg) {
    if (msg.t === 'room') handleRoom(msg);
    else if (msg.t === 'state') handleState(msg);
    else if (msg.t === 'joinRequest') {
      Sound.tick();
      setTimeout(() => Sound.tick(), 130);
      toast(`${msg.name} quer ${msg.as === 'spectator' ? 'assistir à partida' : 'entrar na sala'} — responda no aviso.`, 3400);
      renderRequestPanel();
    } else if (msg.t === 'kicked') handleKicked(msg);
    else if (msg.t === 'bombDenied') handleBombDenied(msg);
    else if (msg.t === 'abilityDenied') handleAbilityDenied(msg);
    else if (msg.t === 'throwDenied') handleThrowDenied(msg);
    else if (msg.t === 'swapRequest') {
      Sound.swapAlert();
      openSwapNotice(msg);
    } else if (msg.t === 'swapSent') {
      S.swapSentId = msg.id;
      toast(`Pedido de troca enviado para ${msg.toName}. Aguardando resposta…`, 2800);
    } else if (msg.t === 'swapDone') {
      S.swapSentId = null;
      if (S.swapReq && S.swapReq.id === msg.id) closeSwapNotice(null);
      // v1.5.1: troca com vaga ocupada (bot na hora ou outro jogador aceitando)
      // usa o som de troca de personagem.
      Sound.charSelect();
      const youId = S.you && S.you.id;
      const partner = youId && msg.fromId === youId ? msg.toName : youId && msg.toId === youId ? msg.fromName : null;
      if (partner) toast(`Você trocou de lugar com ${partner}!`, 2400);
      else if (msg.fromName && msg.toName) toast(`${msg.fromName} e ${msg.toName} trocaram de lugar!`, 2400);
      else toast('Troca de lugar feita!', 2200);
    } else if (msg.t === 'swapDeclined') {
      S.swapSentId = null;
      Sound.synth('deny');
      toast(`${msg.toName} recusou a troca de lugar.`, 2600);
    } else if (msg.t === 'swapCancelled') {
      if (S.swapSentId === msg.id) S.swapSentId = null;
      if (S.swapReq && S.swapReq.id === msg.id) closeSwapNotice(null);
      toast(msg.toName ? `${msg.toName} saiu — pedido de troca cancelado.` : 'Pedido de troca cancelado.', 2600);
    } else if (msg.t === 'slotMoved') {
      Sound.charSelect();
      if (S.you && msg.id === S.you.id) toast(`Você foi para a vaga ${(msg.slot || 0) + 1}.`, 2000);
      else toast(`${msg.name} foi para a vaga ${(msg.slot || 0) + 1}.`, 2000);
    } else if (msg.t === 'error') handleServerError(msg);
  }

  function handleAbilityDenied(msg) {
    Sound.synth('deny');
    if (msg && msg.msg) toast(msg.msg, 2200);
  }

  // v1.9: o servidor recusou o arremesso (alvo inválido, bomba sumiu etc.).
  // Mantém a mira se a bomba ainda estiver na mão; libera o botão para tentar
  // de novo e avisa com som/texto.
  function handleThrowDenied(msg) {
    Aim.pending = false;
    Aim.pendingAt = 0;
    Sound.synth('deny');
    if (msg && msg.msg) toast(msg.msg, 2200);
    if (msg && (msg.code === 'NO_BOMB' || msg.code === 'NOT_AIMING' || msg.code === 'NOT_PLAYING' || msg.code === 'DEAD')) {
      Aim.active = false;
      resetTouchAim();
    }
  }

  function handleBombDenied(msg) {
    if (!msg || msg.req == null) return;
    const now = performance.now();
    reconcileLocalBombs(S.snap, now, Number(msg.req));
    if (S.screen === 'game') updateBombUi(now);
  }

  function leaveRoom() {
    if (Leave.open) closeLeaveModal();
    // Só bots na partida: não fecha a conexão nem apaga a vaga. O servidor
    // devolve a sala para o lobby (com os bots) e o handleRoom troca a tela.
    if (onlyBotsLeftInMatch() && Net.ws && Net.ws.readyState === 1) {
      try {
        Net.ws.send(JSON.stringify({ t: 'leave' }));
      } catch (_) {
        /* ignora */
      }
      return;
    }
    if (S.session && !S.session.spectator) storeDel('bombarena_pid_' + S.session.code);
    if (Net.ws && Net.ws.readyState === 1) {
      try {
        Net.ws.send(JSON.stringify({ t: 'leave' }));
      } catch (_) {
        /* ignora */
      }
    }
    const ws = Net.ws;
    Net.wantOpen = false;
    Net.pending = null;
    Net.awaiting = false;
    Net.joined = false;
    Net.ws = null;
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    if (ws) {
      setTimeout(() => {
        try {
          ws.close();
        } catch (_) {
          /* ignora */
        }
      }, 80);
    }
    S.session = null;
    S.room = null;
    S.you = null;
    S.spectator = false;
    document.body.classList.remove('spectating');
    resetRoomView();
    resetLobbyView();
    renderRequestPanel();
    setConnBanner(false);
    setMenuBusy(false);
    closeJoinPanel();
    exitInviteMode({ keepUrl: true });
    setMenuMsg('');
    histAfterLeave();
    showScreen('menu');
  }

  function tryAutoJoin() {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get('sala') || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(raw)) return false;
    const pid = storeGet('bombarena_pid_' + raw);
    const name = storeGet('bombarena_name');
    if (pid && name) {
      S.profile.name = name;
      Net.pending = { t: 'join', room: raw, name, pid, char: S.profile.char || 'robo' };
      Net.attempts = 0;
      Net.wantOpen = true;
      openSocket();
      return true;
    }
    return false;
  }

