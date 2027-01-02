  // =========================================================================
  // Lobby
  // =========================================================================
  function resetLobbyView() {
    S.lobbySig = '';
    const slots = $('lobbySlots');
    if (slots) slots.innerHTML = '';
    if ($('lobbyCode')) $('lobbyCode').textContent = '----';
    if ($('lobbyCount')) $('lobbyCount').textContent = '0/4';
    if ($('lobbySettings')) $('lobbySettings').innerHTML = '';
    if ($('charPicker')) $('charPicker').replaceChildren();
    S.charSig = '';
    clearSwapState();
    closeCharPickModal();
    closeRoomCfgModal();
    setLobbyMsg('');
  }

  function lobbySettingsHtml(room, isHost) {
    const s = readSettings(room.settings);
    const hasMap = !!(s.mapId && MAPS && MAPS.isMapId(s.mapId));
    const map = hasMap ? mapInfo(s.mapId) : null;
    const title = s.visibility === 'public' ? 'Sala pública' : s.visibility === 'code' ? 'Sala por código' : 'Sala privada';
    const visIcon = s.visibility === 'public' ? 'globe' : s.visibility === 'code' ? 'link' : 'lock';
    const sub = isHost
      ? hasMap
        ? 'Visibilidade, entrada de jogadores, espectadores, mapa, dificuldade e tempo limite — tudo num lugar só.'
        : 'A sala ainda está sem mapa. Escolha um mapa para liberar o início da partida; as demais configurações ficam no mesmo lugar.'
      : 'Estas são as configurações escolhidas pelo anfitrião.';
    const thumb = hasMap ? mapAssetUrl(map, 'thumb') : '';
    const timeBox = `<div class="lobby-time-box" title="Tempo limite da rodada">
            <span class="eyebrow"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/ui/icons.svg?v=2#i-clock"></use></svg>TEMPO LIMITE</span>
            <b>${formatClock(s.timeLimitSec * 1000)}</b>
          </div>`;
    const mapInfoHtml = `${thumb ? `<img class="lobby-map-thumb" src="${esc(thumb)}" alt="" width="144" height="81" loading="lazy">` : `<span class="lobby-map-empty-ico" aria-hidden="true">${uiIcon('globe')}</span>`}
          <div class="lobby-map-txt">
            <span class="eyebrow">MAPA</span>
            <b>${esc(map && map.name || '')}</b>
            <small>${esc(map && (map.tagline || map.description) || '')}</small>
          </div>`;
    // Anfitrião: miniatura + nome do mapa viram um botão que abre direto o
    // seletor de mapas (por cima das configurações da sala).
    const mapMain = hasMap
      ? (isHost
          ? `<button class="lobby-map-main" type="button" data-open-settings data-open-map-pick title="Trocar mapa" aria-label="Trocar mapa (atual: ${esc(map.name)})">${mapInfoHtml}</button>`
          : `<div class="lobby-map-main">${mapInfoHtml}</div>`)
      : '';
    const mapRow = hasMap
      ? `<div class="lobby-map-row">
          ${mapMain}
          ${timeBox}
        </div>`
      : `<div class="lobby-map-row is-empty">
          <span class="lobby-map-empty-ico" aria-hidden="true">${uiIcon('globe')}</span>
          <div class="lobby-map-txt">
            <span class="eyebrow">MAPA</span>
            <b>Nenhum mapa escolhido</b>
            <small>${isHost ? 'Escolha um mapa para liberar o início da partida.' : 'O anfitrião ainda precisa escolher o mapa da partida.'}</small>
          </div>
          ${isHost ? `<button class="btn primary lobby-map-cta" type="button" data-open-settings data-open-map-pick>${uiIcon('globe')}Escolher mapa</button>` : ''}
          ${timeBox}
        </div>`;
    return `<div class="settings-summary${hasMap ? '' : ' no-map'}">
        <div class="settings-summary-head">
          <div class="settings-head">
            <span class="eyebrow">CONFIGURAÇÕES DA SALA</span>
            <h3>${uiIcon(visIcon)} ${title}</h3>
            <p class="muted">${sub}</p>
          </div>
          ${isHost ? `<button class="btn ${hasMap ? 'primary' : 'ghost'} settings-open-btn${hasMap ? '' : ' is-attention'}" type="button" data-open-settings>${uiIcon('settings')}Configurações da sala</button>` : ''}
        </div>
        ${mapRow}
        <div class="badge-row">
          <span class="state-badge vis-${s.visibility}">${uiIcon(visIcon, 'badge-ico')}${VIS_LABEL[s.visibility]}</span>
          <span class="state-badge ${s.difficulty === 'hard' ? 'diff-hard' : 'diff-normal'}">${uiIcon(s.difficulty === 'hard' ? 'bomb' : 'shield', 'badge-ico')}${s.difficulty === 'hard' ? 'Modo difícil' : 'Modo normal'}</span>
          <span class="state-badge ${s.allowSpectators ? 'on' : 'off'}">${uiIcon(s.allowSpectators ? 'eye' : 'lock', 'badge-ico')}${s.allowSpectators ? 'Espectadores permitidos' : 'Sem espectadores'}</span>
          <span class="state-badge ${s.allowJoin ? 'on' : 'off'}">${uiIcon(s.allowJoin ? 'door' : 'lock', 'badge-ico')}${s.allowJoin ? 'Entrada aberta' : 'Entrada bloqueada'}</span>
        </div>
        ${isHost ? '' : '<p class="muted settings-note">Só o anfitrião pode mudar estas configurações.</p>'}
      </div>`;
  }

  // Card compacto do personagem no lobby (#charPicker): mostra o personagem
  // atual e abre o modal de seleção (#charPickModal). DOM segura.
  function renderCharTrigger(room, you) {
    const box = $('charPicker');
    if (!box) return;
    const me = (room.players || []).find((p) => p.id === you.id);
    const c = charInfo(me ? me.char : S.profile.char);
    const locked = !!S.renderHost;
    box.classList.toggle('is-locked', locked);
    box.classList.remove('char-robo', 'char-neve', 'char-maga', 'char-lancador', 'char-revenante');
    box.classList.add('char-' + c.id);
    box.style.setProperty('--char-bg', 'url("/' + charBgUrl(c.id, 'lobby') + '")');
    box.replaceChildren();

    const main = document.createElement('div');
    main.className = 'char-current-main';
    const art = document.createElement('span');
    art.className = 'char-current-art';
    const img = document.createElement('img');
    img.src = c.art;
    img.alt = '';
    img.width = 84;
    img.height = 84;
    img.draggable = false;
    art.appendChild(img);
    main.appendChild(art);

    const copy = document.createElement('div');
    copy.className = 'char-current-copy';
    const eyebrow = document.createElement('span');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = 'SEU PERSONAGEM';
    copy.appendChild(eyebrow);
    const name = document.createElement('b');
    name.className = 'char-current-name';
    name.textContent = c.name;
    copy.appendChild(name);
    const ability = document.createElement('span');
    ability.className = 'char-current-ability';
    const ab = document.createElement('b');
    ab.textContent = c.abilityName;
    ability.appendChild(ab);
    copy.appendChild(ability);
    const short = document.createElement('small');
    short.textContent = c.abilityShort;
    copy.appendChild(short);
    main.appendChild(copy);
    box.appendChild(main);

    const act = document.createElement('div');
    act.className = 'char-current-act';
    if (locked) {
      const tag = document.createElement('span');
      tag.className = 'soon-tag';
      tag.innerHTML = uiIcon('lock');
      tag.appendChild(document.createTextNode('Em breve'));
      act.appendChild(tag);
    }
    // O cartão inteiro é o botão (#charPicker); a ação aqui é só visual.
    const cta = document.createElement('span');
    cta.className = 'btn ' + (locked ? 'ghost' : 'primary') + ' char-current-btn';
    cta.setAttribute('aria-hidden', 'true');
    cta.innerHTML = uiIcon(locked ? 'lock' : 'gamepad');
    cta.appendChild(document.createTextNode(locked ? 'Ver personagens' : 'Trocar personagem'));
    act.appendChild(cta);
    box.appendChild(act);

    box.setAttribute('data-open-char-pick', '1');
    box.setAttribute('aria-haspopup', 'dialog');
    box.setAttribute('aria-controls', 'charPickModal');
    box.setAttribute('aria-label', (locked ? 'Ver personagens' : 'Trocar personagem') + ' — atual: ' + c.name);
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
    if ($('lobbyCount')) $('lobbyCount').textContent = players.length + '/4';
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
    if ($('lobbyHint')) $('lobbyHint').textContent = hint;
    const copyBtn = $('btnCopyLink');
    if (copyBtn) {
      copyBtn.innerHTML = uiIcon('link');
      copyBtn.appendChild(document.createTextNode(s.visibility === 'code' ? 'Copiar link do convite' : 'Copiar link da sala'));
    }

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
        tags.push(`<span class="tag bot lv-${esc(p.botLevel || 'medium')}">${esc(bl.label)}</span>`);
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
      html += `<div class="slot filled char-${ci.id} ${p.isBot ? 'bot' : ''} ${p.connected ? '' : 'offline'} ${canDrag ? 'draggable' : ''}" data-slot="${p.slot}" style="--c:${esc(p.color)};--char-bg:url('/${charBgUrl(ci.id, 'jogador')}')"${dragAttr}>
        ${avatar}
        <div class="slot-info"><div class="slot-name"><span class="slot-name-txt">${esc(p.name)}</span>${crownIco}</div>${tags.length ? `<div class="slot-tags">${tags.join('')}</div>` : ''}</div>
        ${removeBtn}${dragIco}
      </div>`;
    }
    $('lobbySlots').innerHTML = html;
    if ($('lobbySettings')) $('lobbySettings').innerHTML = lobbySettingsHtml(room, isHost);
    renderCharTrigger(room, you);

    const n = players.length;
    const hasMap = !!(s.mapId && MAPS && MAPS.isMapId(s.mapId));
    const startBtn = $('btnStart');
    if (isHost) {
      startBtn.classList.remove('hidden');
      startBtn.disabled = !hasMap || n < 2;
      if (!hasMap) {
        startBtn.innerHTML = uiIcon('globe');
        startBtn.appendChild(document.createTextNode('Escolha um mapa para iniciar'));
      } else if (n < 2) {
        startBtn.innerHTML = uiIcon('clock');
        startBtn.appendChild(document.createTextNode('Aguardando mais um jogador…'));
      } else {
        startBtn.innerHTML = uiIcon('play');
        startBtn.appendChild(document.createTextNode('Iniciar partida'));
      }
      if (!hasMap) {
        setLobbyMsg('Escolha um mapa nas configurações da sala para liberar o início da partida.', true);
      } else if (n < 2) {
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
      if (!hasMap) {
        setLobbyMsg(
          host
            ? `Aguardando ${host.name} (anfitrião) escolher o mapa e iniciar a partida…`
            : 'Aguardando o anfitrião escolher o mapa e iniciar a partida…',
          true
        );
      } else {
        setLobbyMsg(
          host ? `Aguardando ${host.name} (anfitrião) iniciar a partida…` : 'Aguardando o anfitrião iniciar a partida…',
          true
        );
      }
    }
    renderRequestPanel();
  }

