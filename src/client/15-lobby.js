  // =========================================================================
  // Lobby
  // =========================================================================
  function resetLobbyView() {
    S.lobbySig = '';
    const slots = $('lobbySlots');
    if (slots) slots.innerHTML = '';
    if ($('lobbyCode')) $('lobbyCode').textContent = '----';
    if ($('lobbySettings')) $('lobbySettings').innerHTML = '';
    if ($('charPicker')) $('charPicker').innerHTML = '';
    S.charSig = '';
    clearSwapState();
    closeRoomCfgModal();
    setLobbyMsg('');
  }

  function lobbySettingsHtml(room, isHost) {
    const s = readSettings(room.settings);
    const map = mapInfo(s.mapId);
    const title = s.visibility === 'public' ? 'Sala pública' : s.visibility === 'code' ? 'Sala por código' : 'Sala privada';
    const sub = isHost
      ? 'Tudo da sala fica reunido em um único lugar: visibilidade, espectadores, entrada de novos jogadores, mapa, dificuldade e tempo limite.'
      : 'Estas são as configurações escolhidas pelo anfitrião.';
    const thumb = mapAssetUrl(map, 'thumb');
    return `<div class="settings-summary">
        <div class="settings-summary-head">
          <div class="settings-head">
            <span class="eyebrow">CONFIGURAÇÕES DA SALA</span>
            <h3>${VIS_ICON[s.visibility]} ${title}</h3>
            <p class="muted">${sub}</p>
          </div>
          ${isHost ? '<button class="btn primary settings-open-btn" type="button" data-open-settings>⚙ Configurações da sala</button>' : ''}
        </div>
        <div class="lobby-map-row">
          ${thumb ? `<img class="lobby-map-thumb" src="${esc(thumb)}" alt="" width="144" height="81" loading="lazy">` : ''}
          <div class="lobby-map-txt">
            <span class="eyebrow">MAPA</span>
            <b>${esc(map.name)}</b>
            <small>${esc(map.tagline || map.description || '')}</small>
          </div>
          <div class="lobby-time-box" title="Tempo limite da rodada">
            <span class="eyebrow">TEMPO LIMITE</span>
            <b>⏱ ${formatClock(s.timeLimitSec * 1000)}</b>
          </div>
        </div>
        <div class="badge-row">
          <span class="state-badge vis-${s.visibility}">${VIS_ICON[s.visibility]} ${VIS_LABEL[s.visibility]}</span>
          <span class="state-badge ${s.difficulty === 'hard' ? 'diff-hard' : 'diff-normal'}">${s.difficulty === 'hard' ? '🔥 Modo difícil' : '🌿 Modo normal'}</span>
          <span class="state-badge ${s.allowSpectators ? 'on' : 'off'}">${s.allowSpectators ? '👁 Espectadores permitidos' : '🚫 Sem espectadores'}</span>
          <span class="state-badge ${s.allowJoin ? 'on' : 'off'}">${s.allowJoin ? '🚪 Entrada aberta' : '🔒 Entrada bloqueada'}</span>
        </div>
        ${isHost ? '' : '<p class="muted settings-note">Só o anfitrião pode mudar estas configurações.</p>'}
      </div>`;
  }

  function charPickerHtml(room, you) {
    const me = (room.players || []).find((p) => p.id === you.id);
    const current = charInfo(me ? me.char : S.profile.char).id;
    const cards = CHAR_ORDER.map((id) => {
      const c = CHARS[id];
      const on = id === current;
      return `<button class="char-opt char-${id}${on ? ' active' : ''}" type="button" data-char="${id}" aria-pressed="${on ? 'true' : 'false'}">
        <img class="char-opt-art" src="${esc(c.art)}" alt="" width="64" height="64">
        <span class="char-opt-txt">
          <span class="char-opt-name">${c.icon} ${esc(c.name)}</span>
          <span class="char-opt-ability">${c.abilityIcon} <b>${esc(c.abilityName)}</b></span>
          <small>${esc(c.abilityShort)}</small>
        </span>
      </button>`;
    }).join('');
    return `<div class="char-picker-head">
        <div>
          <span class="eyebrow">SEU PERSONAGEM</span>
          <h3>Escolha quem entra na arena</h3>
        </div>
        <p class="muted">Cada personagem tem habilidade ativa e bombas/explosões próprias. Use <kbd>E</kbd> ou o botão de habilidade.</p>
      </div>
      <div class="char-options" role="group" aria-label="Escolher personagem">${cards}</div>`;
  }

  function renderLobby() {
    const room = S.room;
    const you = S.you;
    if (!room || !you) return;
    const players = [...room.players].sort((a, b) => a.slot - b.slot);
    const s = readSettings(room.settings);
    const sig = JSON.stringify([
      room.code,
      room.phase,
      room.hostId,
      you.id,
      players.map((p) => [p.id, p.name, p.slot, p.isBot, p.botLevel || '', p.connected, p.char]),
      s,
      room.spectators || 0,
    ]);
    if (sig === S.lobbySig) return;
    S.lobbySig = sig;

    $('lobbyCode').textContent = room.code;
    const badge = $('lobbyStateBadge');
    if (badge) {
      badge.className = 'state-badge vis-' + s.visibility;
      badge.textContent = `${VIS_ICON[s.visibility]} ${VIS_LABEL[s.visibility]}`;
    }
    const isHost = room.hostId === you.id;
    let hint =
      s.visibility === 'public'
        ? 'Sala pública: aparece na lista “Entrar em sala” para qualquer pessoa entrar.'
        : s.visibility === 'code'
          ? 'Sala por código: não aparece na lista — só entra quem receber o link ou o código.'
          : isHost
            ? 'Sala privada: quem quiser entrar ou assistir cai aqui como pedido para você aceitar ou recusar.'
            : 'Sala privada: quem quiser entrar ou assistir precisa da autorização do anfitrião.';
    if (!s.allowJoin) hint += ' Entrada de novos jogadores bloqueada.';
    else if (s.visibility !== 'private') hint += ' Quem chegar com a partida em andamento entra na próxima rodada.';
    hint += ' Arraste um card sobre outro para trocar de lugar (com bots a troca é instantânea; com outro jogador, ele precisa aceitar).';
    if (isHost) hint += ' Você também pode arrastar qualquer card para uma vaga livre.';
    else hint += ' Você pode arrastar o seu card para uma vaga livre.';
    if ($('lobbyHint')) $('lobbyHint').textContent = hint;
    if ($('btnCopyLink')) $('btnCopyLink').textContent = s.visibility === 'code' ? '🔗 Copiar link do convite' : '🔗 Copiar link da sala';

    const bySlot = new Map(players.map((p) => [p.slot, p]));
    let html = '';
    for (const slot of LOBBY_SLOT_ORDER) {
      const p = bySlot.get(slot);
      if (!p) {
        // No lobby, o anfitrião clica na vaga livre para escolher e colocar um bot.
        const clickable = isHost && room.phase === 'lobby';
        const inner =
          `<span class="plus" aria-hidden="true">+</span>` +
          `<span class="slot-empty-txt">Vaga livre${clickable ? '<small>toque para colocar um bot</small>' : ''}</span>`;
        html += clickable
          ? `<button class="slot empty slot-add-bot" type="button" data-slot="${slot}" data-bot-slot="${slot}" data-empty-slot="${slot}" aria-label="Vaga ${slot + 1} livre — adicionar bot ou soltar um card aqui">${inner}</button>`
          : `<div class="slot empty" data-slot="${slot}">${inner}</div>`;
        continue;
      }
      const isSelf = p.id === you.id;
      // v1.4.2: sem botão/clique de troca — arrastar o card faz a troca.
      // O anfitrião arrasta qualquer card; os demais arrastam o próprio.
      const canDrag = room.phase === 'lobby' && (isHost || isSelf);
      const dragAttr = canDrag
        ? ` data-drag-id="${esc(p.id)}" data-drag-slot="${p.slot}" title="${isHost ? 'Arraste para uma vaga livre ou sobre outro card para trocar de lugar' : 'Arraste sobre outro card para trocar de lugar'}"`
        : '';
      // v1.4.2.6: os cards não mostram mais os textos "Anfitrião", "Você" nem o
      // nome do personagem. v1.5.1: a coroa do anfitrião fica inline, colada
      // ao lado do nome (ícone, não etiqueta/botão), e o ícone de personagem
      // que ficava ao lado dela sai do card (o avatar já mostra o personagem).
      const tags = [];
      if (p.isBot) {
        const bl = botLevelInfo(p.botLevel);
        tags.push(`<span class="tag bot lv-${esc(p.botLevel || 'medium')}">🤖 ${esc(bl.label)}</span>`);
      }
      const ci = charInfo(p.char);
      if (!p.connected) tags.push('<span class="tag off">Desconectado</span>');
      const crownIco =
        p.id === room.hostId
          ? `<span class="slot-crown" title="Anfitrião" aria-label="Anfitrião">${CROWN_SVG}</span>`
          : '';
      // v1.5.2: bots usam o ícone compacto do seu personagem e dificuldade nos
      // cards/HUD; humanos usam a arte do personagem.
      const art = p.isBot ? botIconUrl(p.botLevel, ci.id) : charArtUrl(p.char);
      const avatarImg = `<img src="${esc(art)}" alt="" width="46" height="46" draggable="false">`;
      // v1.4.2.6: clicar no ícone do bot abre o seletor para trocar a dificuldade.
      const avatar = p.isBot
        ? `<button class="avatar has-art slot-bot-icon" type="button" data-bot-edit="${esc(p.id)}" title="Trocar dificuldade do bot" aria-label="Trocar dificuldade de ${esc(p.name)}">${avatarImg}</button>`
        : `<div class="avatar has-art" aria-hidden="true">${avatarImg}</div>`;
      // v1.5.3: o anfitrião também pode remover jogadores humanos no lobby
      // (exceto ele mesmo); o botão ✕ fica igual ao dos bots.
      const removeBtn =
        isHost && !isSelf
          ? `<button class="slot-remove" type="button" data-remove="${esc(p.id)}" data-remove-bot="${p.isBot ? '1' : '0'}" title="${p.isBot ? 'Remover bot' : 'Remover jogador'}" aria-label="Remover ${esc(p.name)}">✕</button>`
          : '';
      // v1.4.2: o ícone de arrastar é sempre o ÚLTIMO à direita do card
      // (depois do botão de remover bot, quando existe).
      const dragIco = canDrag ? '<span class="slot-drag-ico" aria-hidden="true" title="Arraste para mover ou trocar de lugar">⠿</span>' : '';
      html += `<div class="slot filled ${p.isBot ? 'bot' : ''} ${p.connected ? '' : 'offline'} ${canDrag ? 'draggable' : ''}" data-slot="${p.slot}" style="--c:${esc(p.color)}"${dragAttr}>
        ${avatar}
        <div class="slot-info"><div class="slot-name"><span class="slot-name-txt">${esc(p.name)}</span>${crownIco}</div>${tags.length ? `<div class="slot-tags">${tags.join('')}</div>` : ''}</div>
        ${removeBtn}${dragIco}
      </div>`;
    }
    $('lobbySlots').innerHTML = html;
    if ($('lobbySettings')) $('lobbySettings').innerHTML = lobbySettingsHtml(room, isHost);
    if ($('charPicker')) $('charPicker').innerHTML = charPickerHtml(room, you);

    const n = players.length;
    const startBtn = $('btnStart');
    if (isHost) {
      startBtn.classList.remove('hidden');
      startBtn.disabled = n < 2;
      startBtn.textContent = n < 2 ? '⏳ Aguardando mais um jogador…' : '▶ Iniciar partida';
      if (n < 2) {
        setLobbyMsg(
          s.allowJoin
            ? 'Compartilhe o link ou toque numa vaga livre para colocar um bot e jogar sozinho.'
            : 'Entrada bloqueada: reabra a entrada nas configurações, compartilhe o link ou toque numa vaga livre para colocar um bot.',
          true
        );
      } else if (n >= 4) setLobbyMsg('Sala cheia! Tudo pronto para começar.', true);
      else setLobbyMsg('');
    } else {
      startBtn.classList.add('hidden');
      const host = players.find((p) => p.id === room.hostId);
      setLobbyMsg(
        host ? `Aguardando ${host.name} (anfitrião) iniciar a partida…` : 'Aguardando o anfitrião iniciar a partida…',
        true
      );
    }
    renderRequestPanel();
  }

