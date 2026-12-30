  // =========================================================================
  // HUD da partida
  // =========================================================================
  // v1.5: card do jogador no HUD — ícone do personagem, nome com a coroa do
  // anfitrião ao lado, vitórias (pontinhos e placar) e estado vivo/eliminado.
  // Sem indicadores de power-up e sem configurações da sala durante a partida.
  function chipHtml(p, opts) {
    const you = S.you;
    const me = you && p.id === you.id;
    const hostId = opts.hostId;
    const cls = ['chip'];
    if (me) cls.push('me');
    if (opts.out) cls.push('out');
    if (!p.conn && p.conn !== undefined) cls.push('off');
    if (p.bot) cls.push('bot');
    if (p.bot && p.botLevel) cls.push('bot-' + p.botLevel);
    const target = opts.target || TARGET;
    const ci = charInfo(p.char);
    const pips = Array.from({ length: target }, (_, i) => `<i class="${i < p.score ? 'on' : ''}"></i>`).join('');
    let status = '';
    let bolt = '';
    if (opts.playing) {
      if (!p.inRound) {
        status = '<span class="chip-status wait"><i class="chip-dot" aria-hidden="true"></i>Aguardando</span>';
      } else if (p.alive) {
        status = '<span class="chip-status alive"><i class="chip-dot" aria-hidden="true"></i>Vivo</span>';
      } else {
        status = '<span class="chip-status dead"><i class="chip-dot" aria-hidden="true"></i>Eliminado</span>';
      }
      // v1.9: Robô vivo mostra o CD do raio (12 s): contagem regressiva
      // enquanto está bloqueado e ⚡ quando já pode absorver outro raio.
      if (p.inRound && p.alive && ci.id === 'robo') {
        const boltCd = Math.max(0, Number(p.boltCdLeft) || 0);
        if (boltCd > 0) {
          const sec = Math.ceil(boltCd / 1000);
          bolt = `<span class="chip-bolt cooling" title="CD do raio: ${sec} s (na casa alvo você morre)">⚡ ${sec}s</span>`;
        } else {
          bolt = '<span class="chip-bolt ready" title="Raio liberado: fora do CD (pode absorver o próximo raio na casa alvo)">⚡ pronto</span>';
        }
      }
    }
    const letter = p.bot
      ? `<img src="${esc(botIconUrl(p.botLevel, ci.id))}" alt="" width="40" height="40">`
      : `<img src="${esc(charArtUrl(p.char))}" alt="" width="40" height="40">`;
    const who = p.bot ? ` (bot ${botLevelInfo(p.botLevel).label} · ${ci.name})` : ` (${ci.name})`;
    const title = `${p.name}${who} — ${p.score} de ${target} vitórias`;
    return `<div class="${cls.join(' ')}" style="--c:${esc(p.color)}" title="${esc(title)}">
      <span class="chip-avatar has-art" aria-hidden="true">${letter}</span>
      <span class="chip-main">
        <span class="chip-line">
          <span class="chip-name">${esc(p.name)}</span>
          ${p.id === hostId ? `<span class="chip-crown" title="Anfitrião" aria-label="Anfitrião">${CROWN_SVG}</span>` : ''}
          ${p.conn === false ? '<span class="chip-off" title="Desconectado">off</span>' : ''}
          <span class="pips" aria-label="${p.score} de ${target} vitórias">${pips}</span>
        </span>
        <span class="chip-sub">
          <span class="chip-score" title="${p.score} de ${target} vitórias">${p.score}/${target}</span>
          ${status}
          ${bolt}
        </span>
      </span>
    </div>`;
  }

  let hudLayoutSig = '';
  function renderRoomHud() {
    hudLayoutSig = '';
    if (!S.room) return;
    const players = [...S.room.players].sort((a, b) => a.slot - b.slot);
    $('scoreStrip').innerHTML = players
      .map((p) => chipHtml({ ...p, bot: p.isBot, botLevel: p.botLevel, conn: p.connected }, { hostId: S.room.hostId, target: S.room.target }))
      .join('');
    $('roundLabel').textContent = 'Preparando…';
    updateSpecBanner();
    S.hudSig = '';
  }

  function renderHud(snap) {
    const hostId = S.room && S.room.hostId;
    const sig =
      snap.players
        .map((p) => [
          p.id, p.name, p.score, p.alive, p.inRound, p.conn, p.bot, p.botLevel, p.color, p.char,
          p.boltCdLeft > 0 ? Math.ceil(p.boltCdLeft / 1000) : 0,
        ].join(':'))
        .join('|') +
      '|' +
      [snap.phase, snap.round, snap.target || TARGET, hostId, S.you && S.you.id, S.spectator ? 1 : 0].join(':');
    if (sig !== S.hudSig) {
      S.hudSig = sig;
      const target = snap.target || TARGET;
      const playing = snap.phase === 'playing';
      $('scoreStrip').innerHTML = snap.players
        .map((p) => chipHtml(p, { hostId, target, playing, out: playing && p.inRound && !p.alive }))
        .join('');
      $('roundLabel').textContent =
        snap.phase === 'matchEnd' ? 'Fim de jogo' : snap.phase === 'roundEnd' ? 'Fim da rodada' : `Rodada ${snap.round}`;
      // O HUD pode mudar de altura (nº de jogadores, quebra de linha, selos):
      // recalcula a arena para caber na tela sem rolar. O relógio do CD do
      // raio (que muda o texto a cada segundo) não entra na assinatura de
      // layout: só o agendamento no próximo rAF evita layout síncrono aqui.
      const layoutSig = [
        snap.phase, snap.round, S.spectator ? 1 : 0,
        snap.players.map((p) => [p.id, p.name, p.score, p.alive, p.inRound, p.conn, p.bot, p.botLevel, p.char].join(':')).join('|'),
      ].join('#');
      if (layoutSig !== hudLayoutSig) {
        hudLayoutSig = layoutSig;
        if (S.screen === 'game') scheduleFitArena();
      }
    }
    const me = S.you && snap.players.find((p) => p.id === S.you.id);
    const dead = snap.phase === 'playing' && me && me.inRound && !me.alive;
    const waiting = snap.phase === 'playing' && me && !me.inRound;
    $('deadBanner').classList.toggle('hidden', !dead);
    $('waitBanner').classList.toggle('hidden', !waiting);
    updateSpecBanner();
  }

