  // =========================================================================
  // Personagem e troca de vagas no lobby (v1.4.0)
  // =========================================================================
  function selectChar(raw) {
    const id = CHARS[raw] ? raw : 'robo';
    S.profile.char = id;
    storeSet('bombarena_char', id);
    if (S.room && S.you && !S.spectator && S.room.phase === 'lobby') {
      const mine = S.room.players.find((p) => p.id === S.you.id);
      if (mine && mine.char !== id) {
        mine.char = id;
        renderLobby();
        sendMsg({ t: 'char', char: id });
      }
    }
  }

  // v1.5.1: o pedido de troca entre jogadores deixa de abrir um modal e vira
  // uma notificação flutuante no canto superior direito (não bloqueia o lobby).
  function openSwapNotice(msg) {
    S.swapReq = {
      id: msg.id,
      fromId: msg.fromId,
      fromName: msg.fromName || 'Jogador',
      fromSlot: msg.fromSlot,
    };
    const text = $('swapText');
    if (text) {
      text.textContent = `${S.swapReq.fromName} quer trocar de lugar com você: vaga ${(msg.fromSlot || 0) + 1} ⇄ vaga ${(msg.toSlot || 0) + 1}.`;
    }
    const notice = $('swapNotice');
    if (notice) notice.classList.remove('hidden');
  }

  function closeSwapNotice(accept) {
    const req = S.swapReq;
    S.swapReq = null;
    const notice = $('swapNotice');
    if (notice) notice.classList.add('hidden');
    if (req && accept != null) sendMsg({ t: 'swapDecision', id: req.id, accept: !!accept });
  }

  function clearSwapState() {
    if (S.swapReq) {
      S.swapReq = null;
      const notice = $('swapNotice');
      if (notice) notice.classList.add('hidden');
    }
    S.swapSentId = null;
  }

