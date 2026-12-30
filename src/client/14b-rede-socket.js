  // =========================================================================
  // Rede — socket, reconexão e erros do servidor
  // openSocket, scheduleReconnect, abandonToMenu, handleServerError.
  // =========================================================================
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
