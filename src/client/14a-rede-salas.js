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
