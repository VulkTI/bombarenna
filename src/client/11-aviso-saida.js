  // =========================================================================
  // Aviso de saída (botão Sair, voltar do celular, voltar do navegador)
  // =========================================================================
  const Leave = { open: false, fromPop: false };
  const Hist = { guard: false, restoring: false, restoreTimer: 0 };

  // Cada sala aberta ganha uma entrada extra no histórico: o "voltar" do
  // celular/navegador cai nela e abre o aviso em vez de derrubar a conexão.
  function histPushGuard(code) {
    if (Hist.guard) return;
    try {
      window.history.replaceState({ bombarena: 'room', code }, '', window.location.pathname + '?sala=' + code);
      window.history.pushState({ bombarena: 'guard', code }, '', window.location.pathname + '?sala=' + code);
      Hist.guard = true;
    } catch (_) {
      /* ignora */
    }
  }

  // Depois de cancelar o aviso aberto pelo "voltar", volta para a entrada de
  // proteção que ficou à frente no histórico (ou recoloca uma, se não houver).
  function histRestoreGuard(code) {
    clearTimeout(Hist.restoreTimer);
    Hist.restoring = true;
    try {
      window.history.forward();
    } catch (_) {
      Hist.restoring = false;
    }
    Hist.restoreTimer = setTimeout(() => {
      if (!Hist.restoring) return;
      Hist.restoring = false;
      histPushGuard(code);
    }, 90);
  }

  // Ao sair de fato: o endereço volta a ser o do menu; as entradas antigas da
  // sala que sobrarem no histórico são limpas pelo popstate (sem sair do site).
  function histAfterLeave() {
    Hist.guard = false;
    clearTimeout(Hist.restoreTimer);
    Hist.restoring = false;
    clearRoomUrl();
  }

  // A partida atual só tem o jogador local e bots? (ex.: sala criada para
  // jogar sozinho com bots). Nesse caso sair da partida volta ao lobby da
  // sala com os bots, em vez de fechar a sala e cair no menu.
  function onlyBotsLeftInMatch() {
    return !!(S.room && S.you && !S.spectator && S.room.phase !== 'lobby' &&
      (S.room.players || []).every((p) => p.id === S.you.id || p.isBot));
  }

  function askLeave(fromPop) {
    if (!S.room) return;
    Leave.open = true;
    Leave.fromPop = !!fromPop;
    const code = S.room.code;
    const spect = !!S.spectator;
    const inGame = S.screen === 'game' && !spect;
    const isHost = !!(S.you && S.room.hostId === S.you.id);
    const ico = $('leaveIco');
    const title = $('leaveTitle');
    const msg = $('leaveMsg');
    const ok = $('btnLeaveConfirm');
    if (spect) {
      if (ico) ico.innerHTML = uiIcon('eye');
      if (title) title.textContent = 'Sair da transmissão?';
      if (msg) msg.textContent = `Você está assistindo à sala ${code}. Se sair agora, a transmissão é encerrada.`;
      if (ok) ok.textContent = 'Sair da transmissão';
    } else if (inGame && onlyBotsLeftInMatch()) {
      if (ico) ico.innerHTML = uiIcon('refresh');
      if (title) title.textContent = 'Voltar ao lobby?';
      if (msg) msg.textContent = `A partida da sala ${code} só tem você e bots. Ao sair da partida, você volta ao lobby da sala com os bots — a sala continua aberta.`;
      if (ok) ok.textContent = 'Voltar ao lobby';
    } else if (inGame) {
      if (ico) ico.innerHTML = uiIcon('bomb');
      if (title) title.textContent = 'Sair da partida?';
      if (msg) msg.textContent = `Você está no meio da partida da sala ${code}. Se sair agora, perde seus pontos e sua vaga — não dá para voltar para esta partida.`;
      if (ok) ok.textContent = 'Sair da partida';
    } else {
      if (ico) ico.innerHTML = uiIcon('door');
      if (title) title.textContent = 'Sair da sala?';
      if (msg) {
        msg.textContent =
          `Você está no lobby da sala ${code}. Se sair agora, sua vaga é liberada na hora.` +
          (isHost ? ' Como anfitrião, a sala passa para outro jogador (ou você pode criar outra depois).' : '');
      }
      if (ok) ok.textContent = 'Sair da sala';
    }
    $('leaveModal').classList.remove('hidden');
  }

  function closeLeaveModal() {
    if (!Leave.open) return;
    Leave.open = false;
    $('leaveModal').classList.add('hidden');
    // Cancelou depois de um "voltar": recoloca a proteção de histórico.
    const fromPop = Leave.fromPop;
    Leave.fromPop = false;
    if (fromPop && S.room) {
      Hist.guard = false;
      histRestoreGuard(S.room.code);
    }
  }

  function confirmLeaveModal() {
    if (!Leave.open) return;
    Leave.open = false;
    Leave.fromPop = false;
    $('leaveModal').classList.add('hidden');
    leaveRoom();
  }

