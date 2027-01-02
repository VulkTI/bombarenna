  // =========================================================================
  // Rede — tratamento das mensagens do servidor
  // room/state/joined/onMessage, negações (habilidade/arremesso/bomba), sair e auto-entrar.
  // =========================================================================
  function readSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      visibility: s.visibility === 'code' || s.visibility === 'private' ? s.visibility : 'public',
      allowSpectators: s.allowSpectators !== false,
      allowJoin: s.allowJoin !== false,
      mapId: cleanRoomMapId(s.mapId),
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
    Sound.preloadMusic();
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
    Sound.preloadMusic();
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
    // v2: o banner fica só com o essencial (ASSISTINDO + código da sala); a
    // contagem de espectadores saiu e o toast de entrada foi removido.
    const text = `ASSISTINDO · Sala ${S.room.code}`;
    // v1.10: chamado a cada snapshot (20 Hz); só escreve quando o texto muda.
    if (el.textContent !== text) el.textContent = text;
    if (el.classList.contains('hidden')) el.classList.remove('hidden');
  }

  function handleRoom(msg) {
    if (!S.room || msg.code !== S.room.code) return;
    S.room = roomFromMsg(msg);
    applyMapTheme(S.room.settings.mapId);
    Sound.preloadMusic();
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

  // Revenante — projéteis do snapshot: na primeira vez que um id aparece,
  // fixa a âncora (posição inicial e instante local de spawn) recalculando
  // para trás a partir de p.x/p.y e do tempo de voo (snap.now − p.at),
  // evitando jitter entre snapshots; o avanço usa o relógio local do rAF.
  function syncRevProjectiles(snap, now) {
    const list = Array.isArray(snap.projectiles) ? snap.projectiles : [];
    const prev = S.revProjs || [];
    const out = [];
    // Fallback para snapshots antigos sem speed/maxDist: valores base do
    // manifesto. O servidor manda os valores efetivos do disparo (o tiro
    // escala com +velocidade e +alcance do Revenante no momento do tiro).
    const baseV = CHARS.revenante.speed;
    const baseMaxDist = CHARS.revenante.range * TILE;
    for (const pr of list) {
      if (!pr || !Number.isFinite(pr.x) || !Number.isFinite(pr.y)) continue;
      let e = null;
      for (const old of prev) { if (old.id === pr.id) { e = old; break; } }
      if (!e) {
        const dv = DIR_VEC[pr.dir] || DIR_VEC[4];
        const age = Math.max(0, (Number(snap.now) || 0) - (Number(pr.at) || Number(snap.now) || 0));
        const v = Number.isFinite(pr.speed) && pr.speed > 0 ? pr.speed : baseV;
        const maxDist = Number.isFinite(pr.maxDist) && pr.maxDist > 0 ? pr.maxDist : baseMaxDist;
        e = {
          id: pr.id, dir: pr.dir, dx: dv[0], dy: dv[1],
          sx: pr.x - dv[0] * v * age, sy: pr.y - dv[1] * v * age,
          startLocal: now - age, speed: v, maxDist, owner: pr.owner,
        };
      }
      out.push(e);
    }
    S.revProjs = out;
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
      S.revProjs = [];
      S.revMuzzles.length = 0;
      S.revImpacts.length = 0;
      S.revDisints.length = 0;
      S.revFire.clear();
      S.shake = 0;
      S.remote.clear();
    }

    syncLocal(snap);
    reconcileLocalBombs(snap, now);
    syncMatchAudio(snap);
    syncRevProjectiles(snap, now);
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
    // v1.9.2: recusou o toque que segurou o botão de habilidade no celular —
    // desfaz o joystick pendente (sem bomba alcançável, recarregando etc.).
    if (Aim.touch && Aim.touch.grab && !isLocalAiming()) resetTouchAim();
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
