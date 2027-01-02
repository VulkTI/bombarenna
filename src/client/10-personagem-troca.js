  // =========================================================================
  // Personagem e troca de vagas no lobby (v1.4.0)
  // =========================================================================
  function selectChar(raw) {
    const id = CHARS[raw] ? raw : 'robo';
    S.profile.char = id;
    storeSet('bombarena_char', id);
    syncMenuAvatar();
    if (S.room && S.you && !S.spectator && S.room.phase === 'lobby') {
      const mine = S.room.players.find((p) => p.id === S.you.id);
      if (mine && mine.char !== id) {
        mine.char = id;
        renderLobby();
        sendMsg({ t: 'char', char: id });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Modal de seleção de personagem do lobby (#charPickModal), que substitui o
  // seletor inline. DOM segura; no Render (S.renderHost) ou para personagens
  // na lista de bloqueados, os cards ficam ofuscados com cadeado e "Em breve".
  // -------------------------------------------------------------------------
  let charPickDraft = null;

  function currentCharPickId() {
    const room = S.room;
    const you = S.you;
    const me = room && you ? (room.players || []).find((p) => p.id === you.id) : null;
    return charInfo(me ? me.char : S.profile.char).id;
  }

  function renderCharPickModal() {
    const grid = $('charPickGrid');
    const modalEl = $('charPickModal');
    if (!grid || !modalEl) return;
    const current = currentCharPickId();
    const lockedAll = !!S.renderHost;
    // A escolha só é aplicada ao confirmar; até lá o rascunho fica marcado.
    const selected = !lockedAll && charPickDraft && CHARS[charPickDraft] && !isCharLocked(charPickDraft)
      ? charPickDraft
      : current;
    const card = modalEl.querySelector('.pick-card');
    if (card) card.classList.toggle('is-locked', lockedAll);
    const banner = $('charPickLock');
    if (banner) banner.classList.toggle('hidden', !lockedAll);
    const title = $('charPickTitle');
    if (title) title.textContent = lockedAll ? 'Novos personagens em breve' : 'Escolha quem entra na arena';
    grid.replaceChildren();
    for (const id of CHAR_ORDER) {
      const c = CHARS[id];
      const itemLocked = lockedAll || isCharLocked(id);
      const on = !itemLocked && id === selected;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'char-opt char-pick-opt char-' + id + (on ? ' active' : '') + (itemLocked ? ' locked' : '');
      btn.style.setProperty('--i', String(grid.childElementCount));
      btn.style.setProperty('--char-bg', 'url("/' + charBgUrl(id, 'selecao') + '")');
      btn.setAttribute('data-char-pick', id);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (itemLocked) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.title = c.name + ': em breve';
      }

      const artWrap = document.createElement('span');
      artWrap.className = 'char-pick-art' + (itemLocked ? ' locked' : '');
      const img = document.createElement('img');
      img.className = 'char-pick-art-img';
      img.src = c.art;
      img.alt = '';
      img.width = 104;
      img.height = 104;
      img.draggable = false;
      img.loading = 'lazy';
      artWrap.appendChild(img);
      if (itemLocked) {
        const lock = document.createElement('span');
        lock.className = 'char-pick-art-lock';
        lock.setAttribute('aria-hidden', 'true');
        lock.innerHTML = uiIcon('lock');
        artWrap.appendChild(lock);
      }
      btn.appendChild(artWrap);

      const name = document.createElement('span');
      name.className = 'char-pick-name';
      name.textContent = c.name;
      btn.appendChild(name);

      const ability = document.createElement('span');
      ability.className = 'char-pick-ability';
      const ab = document.createElement('b');
      ab.textContent = c.abilityName;
      ability.appendChild(ab);
      btn.appendChild(ability);

      const short = document.createElement('small');
      short.className = 'char-pick-short';
      short.textContent = itemLocked ? 'Novo personagem a caminho — fique de olho!' : c.abilityShort;
      btn.appendChild(short);

      if (itemLocked) {
        const tag = document.createElement('span');
        tag.className = 'char-pick-lock-tag';
        tag.innerHTML = uiIcon('lock');
        tag.appendChild(document.createTextNode('Em breve'));
        btn.appendChild(tag);
      }

      const check = document.createElement('span');
      check.className = 'char-pick-check';
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML = uiIcon('check');
      btn.appendChild(check);
      grid.appendChild(btn);
    }
    // No Render todos os cards ficam ofuscados; um card "???" extra alimenta o
    // hype de novos personagens que ainda vão chegar.
    if (lockedAll) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'char-opt char-pick-opt locked is-soon';
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
      btn.title = 'Novo personagem: em breve';
      btn.style.setProperty('--i', String(grid.childElementCount));
      const art = document.createElement('span');
      art.className = 'char-pick-art locked';
      const mark = document.createElement('span');
      mark.className = 'char-pick-soon-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = '?';
      art.appendChild(mark);
      const lock = document.createElement('span');
      lock.className = 'char-pick-art-lock';
      lock.setAttribute('aria-hidden', 'true');
      lock.innerHTML = uiIcon('lock');
      art.appendChild(lock);
      btn.appendChild(art);
      const name = document.createElement('span');
      name.className = 'char-pick-name';
      name.textContent = '???';
      btn.appendChild(name);
      const ability = document.createElement('span');
      ability.className = 'char-pick-ability';
      const ab = document.createElement('b');
      ab.textContent = 'Habilidade secreta';
      ability.appendChild(ab);
      btn.appendChild(ability);
      const short = document.createElement('small');
      short.className = 'char-pick-short';
      short.textContent = 'Novo personagem a caminho — fique de olho!';
      btn.appendChild(short);
      const tag = document.createElement('span');
      tag.className = 'char-pick-lock-tag';
      tag.innerHTML = uiIcon('lock');
      tag.appendChild(document.createTextNode('Em breve'));
      btn.appendChild(tag);
      grid.appendChild(btn);
    }
    const hint = $('charPickHint');
    if (hint) {
      hint.textContent = lockedAll
        ? 'Estamos preparando novos personagens. Em breve a seleção será liberada por aqui!'
        : 'Escolha um personagem e confirme para aplicar. Dá para trocar a qualquer momento no lobby.';
    }
    const confirmBtn = $('btnCharPickConfirm');
    if (confirmBtn) confirmBtn.disabled = lockedAll;
  }

  function openCharPickModal() {
    charPickDraft = currentCharPickId();
    renderCharPickModal();
    const modal = $('charPickModal');
    if (modal) modal.classList.remove('hidden');
  }

  function closeCharPickModal() {
    charPickDraft = null;
    const modal = $('charPickModal');
    if (modal && !modal.classList.contains('hidden')) modal.classList.add('hidden');
  }

  // Clique num card de personagem: só marca o rascunho; a troca acontece no
  // botão "Confirmar personagem".
  function selectCharPickDraft(rawId) {
    if (S.renderHost) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Novos personagens chegam em breve. Fique de olho!', 2400);
      return;
    }
    const id = String(rawId || '');
    if (!CHARS[id] || isCharLocked(id)) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Este personagem estará disponível em breve.', 2400);
      return;
    }
    // Clicar de novo no item já marcado não repete som nem animação.
    if (charPickDraft === id) return;
    charPickDraft = id;
    soundUnlock();
    Sound.selChar(id);
    for (const opt of document.querySelectorAll('#charPickGrid [data-char-pick]')) {
      const on = opt.getAttribute('data-char-pick') === id;
      opt.classList.toggle('active', on);
      opt.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function confirmCharPick() {
    const id = charPickDraft || currentCharPickId();
    pickChar(id);
  }

  function pickChar(rawId) {
    if (S.renderHost) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Novos personagens chegam em breve. Fique de olho!', 2400);
      return;
    }
    const id = String(rawId || '');
    if (!CHARS[id] || isCharLocked(id)) {
      soundUnlock();
      Sound.selUnavailable();
      toast('Este personagem estará disponível em breve.', 2400);
      return;
    }
    // Confirmar o personagem que já está ativo só fecha o modal (sem repetir
    // o som de seleção nem recriar o lobby).
    if (id === currentCharPickId()) {
      closeCharPickModal();
      const triggerSame = $('charPicker');
      if (triggerSame) {
        try { triggerSame.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
      }
      return;
    }
    soundUnlock();
    Sound.charSelect();
    selectChar(id);
    closeCharPickModal();
    if (S.room && S.you && S.room.phase === 'lobby') renderLobby();
    // renderLobby recria o cartão-resumo: devolve o foco ao botão que abre o modal.
    const trigger = $('charPicker');
    if (trigger) {
      try { trigger.focus({ preventScroll: true }); } catch (_) { /* ignora */ }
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

