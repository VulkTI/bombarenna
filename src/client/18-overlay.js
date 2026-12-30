  // =========================================================================
  // Overlay de fim de rodada / partida
  // =========================================================================
  function hideOverlay() {
    const ov = $('overlay');
    if (ov.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    ov.classList.add('hidden');
    S.overlayKind = '';
  }

  function renderOverlay(snap) {
    const ov = $('overlay');
    if (snap.phase === 'playing') {
      if (!ov.classList.contains('hidden')) hideOverlay();
      S.overlaySig = '';
      return;
    }
    const you = S.you;
    const target = snap.target || TARGET;
    const host = !!(you && S.room && S.room.hostId === you.id);
    const winner = snap.winnerId ? snap.players.find((p) => p.id === snap.winnerId) : null;
    const champion = snap.championId ? snap.players.find((p) => p.id === snap.championId) : null;
    const me = you && snap.players.find((p) => p.id === you.id);
    const scoresSig = snap.players.map((p) => p.id + ':' + p.score + ':' + p.conn).join(',');
    const sig = [snap.phase, snap.round, snap.winnerId, snap.championId, snap.lastRoundReason || '', host, target, S.room && S.room.hostId, scoresSig, S.spectator ? 1 : 0].join('|');
    if (sig === S.overlaySig && !ov.classList.contains('hidden')) return;
    S.overlaySig = sig;
    S.overlayKind = snap.phase;

    let emoji = '🏆';
    let title = '';
    let sub = '';
    if (snap.phase === 'roundEnd') {
      if (!winner && snap.lastRoundReason === 'timeout') {
        emoji = '⏱️';
        title = 'Tempo esgotado!';
        sub = 'Empate no tempo — cada sobrevivente ganhou +1 ponto.';
      } else if (!winner) {
        emoji = '🤝';
        title = 'Empate!';
        sub = 'Ninguém sobreviveu a essa rodada.';
      } else if (you && winner.id === you.id) {
        emoji = '🏆';
        title = 'Você venceu a rodada!';
      } else {
        emoji = '💥';
        title = `${winner.name} venceu a rodada`;
      }
      S.overlayDeadline = performance.now() + (snap.nextIn != null ? snap.nextIn : 0);
      S.lastCountSec = -1;
    } else {
      if (champion && you && champion.id === you.id) {
        emoji = '👑';
        title = 'Você é o campeão!';
      } else {
        emoji = '🏆';
        title = `${champion ? champion.name : 'Alguém'} é o${champion && champion.name.endsWith('a') ? ' campeã' : ' campeão'}!`;
      }
      if (host) sub = 'Escolha “Jogar de novo” para a revanche ou volte ao lobby.';
      else if (S.spectator) sub = 'Você está assistindo. O anfitrião decide se haverá revanche.';
      else if (me && me.inRound === false) sub = 'Você entra na próxima partida. Aguardando o anfitrião…';
      else sub = 'Aguardando o anfitrião iniciar a revanche…';
      S.overlayDeadline = 0;
    }

    $('ovEmoji').textContent = emoji;
    $('ovTitle').textContent = title;
    $('ovSub').textContent = sub;

    const sorted = [...snap.players].sort((a, b) => b.score - a.score || a.slot - b.slot);
    $('ovScores').innerHTML = sorted
      .map((p) => {
        const isWin =
          (snap.phase === 'roundEnd' && p.id === snap.winnerId) ||
          (snap.phase === 'matchEnd' && p.id === snap.championId);
        const isMe = you && p.id === you.id;
        return `<div class="ov-row ${isWin ? 'win' : ''}" style="--c:${esc(p.color)}">
          <span class="dot"></span>
          <span class="ov-name">${esc(p.name)}${isMe ? ' (você)' : ''}${p.bot ? ' 🤖' : ''}</span>
          <span class="ov-pts">${isWin ? '👑 ' : ''}${p.score} ${p.score === 1 ? 'vitória' : 'vitórias'}</span>
        </div>`;
      })
      .join('');

    const btnRematch = $('btnRematch');
    const btnBack = $('btnBackLobby');
    if (snap.phase === 'matchEnd') {
      btnRematch.classList.toggle('hidden', !host);
      btnRematch.disabled = false;
      btnRematch.textContent = '🔁 Jogar de novo';
      btnBack.classList.remove('hidden');
      btnBack.textContent = host ? 'Voltar ao lobby' : S.spectator ? 'Sair da transmissão' : 'Sair da sala';
    } else {
      btnRematch.classList.add('hidden');
      btnBack.classList.add('hidden');
    }
    ov.classList.remove('hidden');
    updateOverlayCountdown();
  }

  // Selo dos eventos da arena. v1.8: na Arena Voltaica o selo fica TOTALMENTE
  // oculto (o Raio é descoberto pela marcação branca no tabuleiro e pela gema,
  // sem texto/contagem). Em Campos Gramados a Rajada de Vento não tem aviso em
  // texto (o cenário acelerando é a única pista); o selo mostra só o
  // fechamento em anéis (T/3 a 2T/3). Usa o relógio local para descer suave
  // entre snapshots.
  function updateEventBadge(now) {
    const badge = $('eventBadge');
    if (!badge) return;
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' && S.screen === 'game' ? snap.event : null;
    const arenaMap = activeMapId() === 'arena-voltaica' || (ev && ev.kind === 'voltaic-gem');
    if (!ev || arenaMap) {
      if (S.eventSig !== 'hidden') {
        S.eventSig = 'hidden';
        badge.classList.add('hidden');
        badge.classList.remove('warn');
        $('eventText').textContent = '';
        scheduleFitArena();
      }
      return;
    }
    const elapsed = Math.max(0, now - S.snapAt);
    const sec = (ms) => Math.ceil(ms / 1000);
    const shrinkMs = ev.shrinkIn != null ? Math.max(0, ev.shrinkIn - elapsed) : null;
    let text = '';
    let warn = false;
    if (shrinkMs != null) {
      if (ev.shrinking) text = `⛔ Arena ${ev.w}×${ev.h}: fecha em ${sec(shrinkMs)}s`;
      else text = `⛔ Arena em ${sec(shrinkMs)}s`;
      if (shrinkMs <= 5000) warn = true;
    } else if (ev.done) {
      text = `Arena fechada ${ev.w}×${ev.h}`;
    } else {
      text = `Arena ${ev.w}×${ev.h}`;
    }
    const sig = text + (warn ? '|w' : '');
    if (sig === S.eventSig) return;
    S.eventSig = sig;
    badge.classList.remove('hidden');
    badge.classList.toggle('warn', warn);
    $('eventText').textContent = text;
    badge.title = 'Eventos da arena: de 1/3 a 2/3 do tempo limite a arena fecha em anéis até 5×5 (aviso vermelho). ' +
      'Quem for pego por um anel é esmagado. ' +
      'Em Campos Gramados a Rajada de Vento e a Borboleta Ladra acontecem juntas e não mudam os anéis. ' +
      'Se o tempo zerar, cada jogador vivo ganha 1 ponto e a rodada empata.';
    // O texto do badge muda de largura ao longo da rodada; se ele quebrar em
    // duas linhas no celular, o HUD cresce e a arena precisa se reajustar
    // (agendado para o próximo rAF, fora do caminho do loop/do snapshot).
    scheduleFitArena();
  }

  // Relógio da rodada (tempo restante até o limite escolhido pelo anfitrião).
  function updateRoundClock(now) {
    const el = $('roundClock');
    if (!el) return;
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' && S.screen === 'game' ? snap.event : null;
    if (!ev || ev.limitIn == null) {
      if (S.clockSig !== '') {
        S.clockSig = '';
        el.classList.add('hidden');
        el.classList.remove('warn');
      }
      return;
    }
    const elapsed = Math.max(0, now - S.snapAt);
    const left = Math.max(0, ev.limitIn - elapsed);
    const text = '⏱ ' + formatClock(left);
    const warn = left <= 10000;
    const sig = text + (warn ? '|w' : '');
    if (sig === S.clockSig) return;
    S.clockSig = sig;
    el.classList.remove('hidden');
    el.classList.toggle('warn', warn);
    el.textContent = text;
    el.title = `Tempo restante da rodada (limite ${formatClock(ev.limitMs || 0)}). Se zerar, cada jogador vivo ganha 1 ponto e a rodada empata.`;
  }

  function updateOverlayCountdown() {
    if (S.overlayKind !== 'roundEnd' || S.screen !== 'game') return;
    const ms = Math.max(0, S.overlayDeadline - performance.now());
    const sec = Math.max(0, Math.ceil(ms / 1000));
    if (S.lastCountSec === sec) return;
    S.lastCountSec = sec;
    const sub = $('ovSub');
    const snap = S.snap;
    const drawTimeout = !!(snap && snap.phase === 'roundEnd' && snap.lastRoundReason === 'timeout' && !snap.winnerId);
    const text = sec <= 0
      ? 'Começando a próxima rodada…'
      : drawTimeout
        ? `Empate no tempo (+1 por sobrevivente) — próxima rodada em ${sec}s`
        : `Próxima rodada em ${sec}s`;
    if (sub.textContent !== text) sub.textContent = text;
    if (sec > 0 && sec <= 3) Sound.tick();
  }

