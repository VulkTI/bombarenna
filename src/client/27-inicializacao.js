  // =========================================================================
  // Inicialização
  // =========================================================================
  function init() {
    applyBaseTheme(true);
    const savedName = storeGet('bombarena_name') || '';
    S.profile.name = savedName;
    S.profile.char = CHARS[storeGet('bombarena_char')] ? storeGet('bombarena_char') : 'robo';
    S.soundOn = storeGet('bombarena_sound') !== '0';
    AudioState.load();
    updateSoundBtn();
    Sound.init();
    updateNameChip();
    initMenuUi();
    initBombUi();
    initAbilityUi();
    fsSetup();
    initUiCoverWatch();
    ModalShell.init();
    OffscreenAnim.start();

    // dispositivos de toque
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
    window.addEventListener('touchstart', () => document.body.classList.add('touch'), { once: true, passive: true });

    // ?sala=ABCD
    const params = new URLSearchParams(window.location.search);
    const code = (params.get('sala') || '').trim().toUpperCase();
    if (/^[A-Z0-9]{4}$/.test(code)) enterInviteMode(code);

    // Primeira visita: pede o nome antes de usar o menu.
    if (!savedName) openNameModal(true);

    // desbloqueia áudio no primeiro gesto
    window.addEventListener('pointerdown', soundUnlock, { passive: true });
    // Ação indisponível: tocar num botão/card desabilitado (mapa/personagem
    // bloqueado, iniciar sem mapa, etc.) devolve o som genérico de indisponível.
    document.addEventListener('pointerdown', (e) => {
      const sel = 'button:disabled, [aria-disabled="true"]';
      const t = e.target;
      let dis = t && t.closest ? t.closest(sel) : null;
      if (!dis && typeof document.elementFromPoint === 'function') {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        dis = el && el.closest ? el.closest(sel) : null;
      }
      if (!dis) return;
      soundUnlock();
      Sound.selUnavailable();
    }, true);

    // topo: nome, som, ajuda
    $('btnName').addEventListener('click', () => openNameModal(false));
    $('formName').addEventListener('submit', (e) => {
      e.preventDefault();
      saveName($('inputName').value);
    });
    $('inputName').addEventListener('input', () => {
      $('nameMsg').textContent = '';
    });
    $('btnNameCancel').addEventListener('click', closeNameModal);
    $('nameModal').addEventListener('click', (e) => {
      if (e.target === $('nameModal')) closeNameModal();
    });
    $('btnProfilePic').addEventListener('click', openAvatarModal);
    $('btnAvatarClose').addEventListener('click', () => closeAvatarModal());
    $('avatarModal').addEventListener('click', (e) => {
      if (e.target === $('avatarModal')) closeAvatarModal();
    });
    $('avatarPics').addEventListener('click', (e) => {
      const opt = e.target.closest && e.target.closest('[data-profile-pic]');
      if (opt) selectProfilePicture(opt.getAttribute('data-profile-pic'));
    });
    $('btnSound').addEventListener('click', () => {
      S.soundOn = !S.soundOn;
      Sound.unlock();
      audioChanged(true);
    });
    // v1.5: engrenagem no topo direito abre o modal de áudio (volume geral,
    // música e efeitos; clicar no ícone de cada faixa alterna o mudo).
    // v1.5.3: abrir as configurações de áudio não toca som_ligar.ogg.
    $('btnSettings').addEventListener('click', () => {
      soundUnlock();
      openAudioModal();
    });
    $('btnAudioClose').addEventListener('click', closeAudioModal);
    $('audioModal').addEventListener('click', (e) => {
      if (e.target === $('audioModal')) closeAudioModal();
    });
    const audioRows = $('audioRows');
    if (audioRows) {
      audioRows.addEventListener('input', (e) => {
        const slider = e.target.closest && e.target.closest('[data-audio-slider]');
        if (slider) setAudioChannel(slider.getAttribute('data-audio-slider'), slider.value, false);
      });
      audioRows.addEventListener('change', (e) => {
        const slider = e.target.closest && e.target.closest('[data-audio-slider]');
        if (slider) setAudioChannel(slider.getAttribute('data-audio-slider'), slider.value, true);
      });
      audioRows.addEventListener('click', (e) => {
        const mute = e.target.closest && e.target.closest('[data-audio-mute]');
        if (mute) toggleAudioMute(mute.getAttribute('data-audio-mute'));
      });
    }
    $('btnHelp').addEventListener('click', openHelp);
    $('btnHelpClose').addEventListener('click', closeHelp);
    $('helpModal').addEventListener('click', (e) => {
      if (e.target === $('helpModal')) closeHelp();
    });
    initHelpGuide();
    initUpdatesUi();

    // v2: menu compacto "⋯" da topbar no celular deitado (tela cheia + ajuda).
    // A engrenagem continua sendo o único ponto de áudio e o "Sair" fica sempre
    // visível; tela cheia e ajuda entram neste popover para o cluster caber no
    // canto superior esquerdo sem roubar altura da arena.
    const closeGameMenu = () => {
      const pop = $('gameMenuPop');
      const btn = $('btnGameMenu');
      if (pop) pop.classList.add('hidden');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    };
    if ($('btnGameMenu')) {
      $('btnGameMenu').addEventListener('click', (e) => {
        e.stopPropagation();
        soundUnlock();
        const pop = $('gameMenuPop');
        if (!pop) return;
        const open = pop.classList.contains('hidden');
        pop.classList.toggle('hidden', !open);
        $('btnGameMenu').setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }
    if ($('btnGameFs')) {
      $('btnGameFs').addEventListener('click', () => {
        closeGameMenu();
        if ($('btnFullscreen')) $('btnFullscreen').click();
      });
    }
    if ($('btnGameHelp')) {
      $('btnGameHelp').addEventListener('click', () => {
        closeGameMenu();
        if ($('btnHelp')) $('btnHelp').click();
      });
    }
    document.addEventListener('pointerdown', (e) => {
      const pop = $('gameMenuPop');
      if (!pop || pop.classList.contains('hidden')) return;
      const t = e.target;
      if (t && t.closest && (t.closest('#gameMenuPop') || t.closest('#btnGameMenu'))) return;
      closeGameMenu();
    });
    window.addEventListener('resize', closeGameMenu);
    window.addEventListener('orientationchange', closeGameMenu);

    // modal da sala: criar (só visibilidade) no menu e configurações no lobby
    $('roomCfgVis').addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-cfg-vis]');
      if (!btn) return;
      soundUnlock();
      const prev = S.roomCfg.visibility;
      const vis = readSettings({ visibility: btn.getAttribute('data-cfg-vis') }).visibility;
      S.roomCfg.visibility = vis;
      if (prev !== vis) Sound.selRoom();
      renderRoomCfgModal();
    });
    $('cfgAllowSpectators').addEventListener('change', (e) => {
      S.roomCfg.allowSpectators = !!e.target.checked;
      soundUnlock();
      Sound.selToggle(e.target.checked);
    });
    $('cfgAllowJoin').addEventListener('change', (e) => {
      S.roomCfg.allowJoin = !!e.target.checked;
      soundUnlock();
      Sound.selToggle(e.target.checked);
    });
    $('btnMapPickClose').addEventListener('click', () => closeMapPickModal());
    if ($('btnMapPickConfirm')) $('btnMapPickConfirm').addEventListener('click', confirmMapPick);
    $('mapPickModal').addEventListener('click', (e) => {
      if (e.target === $('mapPickModal')) closeMapPickModal();
    });
    // Segurar o card do mapa (~600ms) ativa/desativa o modo difícil: o fogo
    // se espalha durante o hold; soltar antes cancela.
    const mapPickGridEl = $('mapPickGrid');
    mapPickGridEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const opt = e.target.closest && e.target.closest('[data-map-pick]');
      if (!opt || opt.disabled) {
        suppressMapClick = false;
        return;
      }
      suppressMapClick = false;
      beginMapHardHold(opt);
    });
    const cancelMapHoldIfReleased = () => {
      if (mapHardHold) stopMapHardHold(true);
    };
    mapPickGridEl.addEventListener('pointerup', cancelMapHoldIfReleased);
    mapPickGridEl.addEventListener('pointercancel', cancelMapHoldIfReleased);
    mapPickGridEl.addEventListener('pointerleave', cancelMapHoldIfReleased);
    mapPickGridEl.addEventListener('pointermove', (e) => {
      if (!mapHardHold) return;
      const opt = e.target.closest && e.target.closest('[data-map-pick]');
      if (opt !== mapHardHold.card) stopMapHardHold(true);
    });
    mapPickGridEl.addEventListener('contextmenu', (e) => {
      if (mapPickStandalone) e.preventDefault();
    });
    mapPickGridEl.addEventListener('click', (e) => {
      if (suppressMapClick) {
        suppressMapClick = false;
        return;
      }
      const opt = e.target.closest && e.target.closest('[data-map-pick]');
      if (!opt || opt.disabled) return;
      pickMap(opt.getAttribute('data-map-pick'));
    });
    const timeSliderEl = $('roomCfgTime');
    const timeSliderBox = $('roomCfgTimeSlider');
    let sliderHeld = false;
    let sliderTimer = 0;
    const endSliderDrag = () => {
      sliderHeld = false;
      clearTimeout(sliderTimer);
      sliderTimer = setTimeout(() => timeSliderBox.classList.remove('dragging'), 110);
    };
    timeSliderEl.addEventListener('pointerdown', () => {
      sliderHeld = true;
      clearTimeout(sliderTimer);
      timeSliderBox.classList.add('dragging');
    });
    window.addEventListener('pointerup', () => { if (sliderHeld) endSliderDrag(); });
    window.addEventListener('pointercancel', () => { if (sliderHeld) endSliderDrag(); });
    timeSliderEl.addEventListener('blur', () => { if (sliderHeld) endSliderDrag(); });
    const onTimeSlide = (e) => {
      const slider = e.target.closest && e.target.closest('#roomCfgTime');
      if (!slider) return;
      setRoomCfgTime(slider.value);
      clearTimeout(sliderTimer);
      timeSliderBox.classList.add('dragging');
      if (!sliderHeld) sliderTimer = setTimeout(() => timeSliderBox.classList.remove('dragging'), 220);
    };
    timeSliderEl.addEventListener('input', onTimeSlide);
    timeSliderEl.addEventListener('change', onTimeSlide);
    // clicar num marco (1:30 … 3:00) pula direto para aquele tempo; o
    // sel_tempo.ogg toca dentro de setRoomCfgTime quando o tempo muda de verdade.
    $('roomCfgTimeTicks').addEventListener('click', (e) => {
      const tick = e.target.closest && e.target.closest('[data-cfg-time-tick]');
      if (!tick || !S.roomCfg.open) return;
      soundUnlock();
      setRoomCfgTime(Number(tick.getAttribute('data-cfg-time-tick')));
      clearTimeout(sliderTimer);
      timeSliderBox.classList.add('dragging');
      sliderTimer = setTimeout(() => timeSliderBox.classList.remove('dragging'), 220);
    });
    $('btnRoomCfgConfirm').addEventListener('click', confirmRoomCfg);
    $('btnRoomCfgCancel').addEventListener('click', closeRoomCfgModal);
    $('btnRoomCfgClose').addEventListener('click', closeRoomCfgModal);
    $('roomCfgModal').addEventListener('click', (e) => {
      if (e.target === $('roomCfgModal')) closeRoomCfgModal();
    });

    // menu principal: só os dois botões grandes. "Criar Sala" abre o modal
    // perguntando o tipo de sala (Pública, Código ou Privada); o resto entra
    // com os padrões (último mapa usado neste computador, 1:30, espectadores
    // e entrada liberados) e pode ser ajustado no lobby.
    $('btnMenuCreate').addEventListener('click', () => {
      soundUnlock();
      openCreateRoomModal();
    });
    $('btnMenuJoin').addEventListener('click', openJoinPanel);
    $('btnJoinBack').addEventListener('click', () => {
      closeJoinPanel();
      setMenuMsg('');
      window.scrollTo(0, 0);
    });
    // v2.0: rail lateral do menu — Início, Salas, Configurações e Ajuda
    // (o indicador "Em breve" é estático; Configurações/Ajuda abrem os modais
    // já existentes, os mesmos dos botões da topbar).
    $('navHome').addEventListener('click', () => {
      soundUnlock();
      closeJoinPanel();
      setMenuMsg('');
      syncMenuNav();
      window.scrollTo(0, 0);
      const home = $('menuHome');
      if (home) home.scrollTop = 0;
    });
    $('navRooms').addEventListener('click', () => {
      soundUnlock();
      openJoinPanel();
      syncMenuNav();
      window.scrollTo(0, 0);
    });
    $('navSettings').addEventListener('click', () => {
      soundUnlock();
      openAudioModal();
    });
    $('navHelp').addEventListener('click', () => {
      openHelp();
    });
    // Card de novidades: abre o modal com o histórico completo de atualizações.
    $('btnMenuNews').addEventListener('click', () => {
      soundUnlock();
      openUpdatesModal();
    });
    $('formJoin').addEventListener('submit', (e) => {
      e.preventDefault();
      submitJoin();
    });
    $('inputCode').addEventListener('input', () => {
      const el = $('inputCode');
      el.value = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    });
    $('btnRefreshRooms').addEventListener('click', () => {
      soundUnlock();
      fetchRooms(true);
    });
    const joinTabs = $('joinTabs');
    if (joinTabs) {
      joinTabs.addEventListener('click', (e) => {
        const btn = e.target.closest && e.target.closest('[data-rooms-tab]');
        if (!btn || btn.hidden) return;
        soundUnlock();
        selectRoomsTab(btn.getAttribute('data-rooms-tab'));
      });
      joinTabs.addEventListener('keydown', (e) => {
        const btns = Array.from(joinTabs.querySelectorAll('[data-rooms-tab]:not([hidden])'));
        const idx = btns.indexOf(document.activeElement);
        if (idx < 0) return;
        let next = -1;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % btns.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + btns.length) % btns.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = btns.length - 1;
        if (next < 0) return;
        e.preventDefault();
        const target = btns[next];
        target.focus();
        selectRoomsTab(target.getAttribute('data-rooms-tab'));
      });
    }
    $('joinPanel').addEventListener('click', (e) => {
      const enter = e.target.closest && e.target.closest('[data-enter]');
      if (enter) {
        startJoin(enter.getAttribute('data-enter'));
        return;
      }
      const watch = e.target.closest && e.target.closest('[data-watch]');
      if (watch) startSpectate(watch.getAttribute('data-watch'));
    });

    // modo convite (?sala=XXXX)
    $('btnInviteHome').addEventListener('click', () => {
      exitInviteMode();
      closeJoinPanel();
      setMenuMsg('');
      window.scrollTo(0, 0);
    });
    $('btnInviteCreate').addEventListener('click', () => {
      exitInviteMode();
      setMenuMsg('');
      soundUnlock();
      openCreateRoomModal();
    });
    $('formInvite').addEventListener('submit', (e) => {
      e.preventDefault();
      submitJoin();
    });

    // sair durante a partida / transmissão: sempre com o aviso de confirmação
    $('btnLeaveGame').addEventListener('click', () => askLeave(false));

    // aviso de saída
    $('btnLeaveStay').addEventListener('click', closeLeaveModal);
    $('btnLeaveConfirm').addEventListener('click', confirmLeaveModal);
    $('leaveModal').addEventListener('click', (e) => {
      if (e.target === $('leaveModal')) closeLeaveModal();
    });

    // seletor de bot por vaga/dificuldade
    $('btnBotClose').addEventListener('click', closeBotModal);
    $('botModal').addEventListener('click', (e) => {
      if (e.target === $('botModal')) closeBotModal();
    });
    $('botPicks').addEventListener('click', (e) => {
      const pick = e.target.closest && e.target.closest('[data-bot-level]');
      if (pick) pickBotLevel(pick.getAttribute('data-bot-level'));
    });

    // lobby
    $('btnCopyLink').addEventListener('click', copyInvite);
    // personagem: o cartão-resumo no lobby abre o modal de seleção
    // (#charPickModal); escolher um personagem aplica e fecha o modal.
    $('charPicker').addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-open-char-pick]');
      if (!btn) return;
      soundUnlock();
      openCharPickModal();
    });
    $('btnCharPickClose').addEventListener('click', closeCharPickModal);
    $('charPickModal').addEventListener('click', (e) => {
      if (e.target === $('charPickModal')) closeCharPickModal();
    });
    $('charPickGrid').addEventListener('click', (e) => {
      const opt = e.target.closest && e.target.closest('[data-char-pick]');
      if (!opt || opt.disabled) return;
      selectCharPickDraft(opt.getAttribute('data-char-pick'));
    });
    $('btnCharPickConfirm').addEventListener('click', confirmCharPick);
    // troca de vaga: aceitar/recusar o pedido recebido de outro jogador
    // (v1.5.1: notificação flutuante no canto superior direito, sem modal)
    $('btnSwapAccept').addEventListener('click', () => {
      soundUnlock();
      closeSwapNotice(true);
    });
    $('btnSwapDecline').addEventListener('click', () => {
      soundUnlock();
      Sound.synth('deny');
      closeSwapNotice(false);
    });
    $('btnSwapClose').addEventListener('click', () => {
      soundUnlock();
      closeSwapNotice(false);
    });
    $('btnStart').addEventListener('click', () => {
      soundUnlock();
      sendMsg({ t: 'start' });
    });
    $('btnLeave').addEventListener('click', () => askLeave(false));
    $('lobbySlots').addEventListener('click', (e) => {
      if (performance.now() - SlotDrag.justDraggedAt < 350) {
        e.preventDefault();
        return;
      }
      const remove = e.target.closest && e.target.closest('[data-remove]');
      if (remove) {
        const rid = remove.getAttribute('data-remove');
        const isBot = remove.getAttribute('data-remove-bot') === '1';
        sendMsg({ t: isBot ? 'removeBot' : 'removePlayer', id: rid });
        return;
      }
      const botEdit = e.target.closest && e.target.closest('[data-bot-edit]');
      if (botEdit) {
        soundUnlock();
        openBotEditModal(botEdit.getAttribute('data-bot-edit'));
        return;
      }
      const slotBtn = e.target.closest && e.target.closest('[data-bot-slot]');
      if (slotBtn) {
        soundUnlock();
        openBotModal(Number(slotBtn.getAttribute('data-bot-slot')));
      }
    });
    // v1.4.2: arrastar cards (mouse/toque) — o anfitrião arrasta qualquer
    // card; os demais jogadores arrastam o próprio card. Soltar numa vaga
    // livre move; soltar sobre outro card troca de lugar.
    $('lobbySlots').addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const room = S.room;
      if (!room || room.phase !== 'lobby' || !S.you || S.spectator) return;
      if (e.target.closest && e.target.closest('[data-remove], [data-bot-edit]')) return;
      const card = e.target.closest && e.target.closest('[data-drag-id]');
      if (!card) return;
      const id = card.getAttribute('data-drag-id');
      if (room.hostId !== S.you.id && id !== S.you.id) return;
      SlotDrag.pending = {
        id,
        slot: Number(card.getAttribute('data-drag-slot')),
        card,
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
      };
    });
    window.addEventListener('pointermove', onSlotDragMove, { passive: false });
    window.addEventListener('pointerup', onSlotDragEnd);
    window.addEventListener('pointercancel', onSlotDragEnd);
    $('lobbySettings').addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-open-settings]');
      if (!btn) return;
      soundUnlock();
      // Mapa no lobby (card do mapa ou "Escolher mapa") abre o seletor
      // autônomo direto, sem passar pelas configurações da sala.
      if (btn.hasAttribute('data-open-map-pick')) {
        openMapPickModal();
        return;
      }
      openEditRoomModal();
    });

    // pedidos de entrada/transmissão (anfitrião de sala privada)
    $('reqPanel').addEventListener('click', (e) => {
      const accept = e.target.closest && e.target.closest('[data-req-accept]');
      const deny = e.target.closest && e.target.closest('[data-req-deny]');
      const btn = accept || deny;
      if (!btn) return;
      const row = btn.closest('.req-item');
      if (row) row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const id = accept ? accept.getAttribute('data-req-accept') : deny.getAttribute('data-req-deny');
      sendMsg({ t: 'joinDecision', id, accept: !!accept });
    });

    // overlay de fim de rodada / partida
    $('btnRematch').addEventListener('click', () => {
      soundUnlock();
      sendMsg({ t: 'rematch' });
      $('btnRematch').disabled = true;
      $('btnRematch').textContent = 'Iniciando…';
    });
    $('btnBackLobby').addEventListener('click', () => {
      if (S.room && S.room.phase === 'matchEnd' && S.you && S.you.host) sendMsg({ t: 'toLobby' });
      else askLeave(false);
    });

    // voltar do celular / botão voltar do navegador: estando numa sala, não
    // derruba a sessão — abre o aviso de saída (modal).
    window.addEventListener('popstate', (e) => {
      if (Hist.restoring) {
        // Chegamos de volta à entrada de proteção depois de cancelar o aviso.
        Hist.restoring = false;
        clearTimeout(Hist.restoreTimer);
        Hist.guard = true;
        return;
      }
      if (S.room) {
        Hist.guard = false;
        if (!Leave.open) askLeave(true);
        return;
      }
      // Fora de sala: se o histórico caiu numa entrada antiga da sala, limpa o
      // endereço para não reabrir convite/sala por engano.
      if (e.state && e.state.bombarena) clearRoomUrl();
    });

    // teclado virtual do celular: mantém o campo do nome visível acima dele
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onViewportChange);
      window.visualViewport.addEventListener('scroll', onViewportChange);
    }
    $('inputName').addEventListener('focus', () => {
      onViewportChange();
      setTimeout(onViewportChange, 260);
    });
    $('inputName').addEventListener('blur', () => setTimeout(onViewportChange, 60));

    // v1.9: mouse na arena define a mira do Lançador (prioridade sobre o
    // teclado; parado por 0,3 s, setas/WASD assumem — ver computeAimTarget).
    // Guarda as coordenadas cruas, inclusive fora da arena/do mapa: apontar
    // além do alcance usa a maior distância válida naquela direção.
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      if (S.screen !== 'game' || S.spectator || !canvas) return;
      const r = canvas.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) return;
      const lx = ((e.clientX - r.left) * W) / r.width;
      const ly = ((e.clientY - r.top) * H) / r.height;
      if (!Number.isFinite(lx) || !Number.isFinite(ly)) return;
      Aim.mouseX = lx;
      Aim.mouseY = ly;
      Aim.hasMouse = true;
      Aim.lastMouseMoveAt = performance.now();
    }, { passive: true });
    // v1.9: clique esquerdo do mouse na arena confirma o arremesso durante a
    // mira do Lançador (mesmo alvo do cursor; sem plantar bomba).
    if (canvas) {
      canvas.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || e.button !== 0) return;
        if (!isLocalAiming()) return;
        const pt = arenaPointFromClient(e.clientX, e.clientY);
        if (pt) {
          Aim.mouseX = pt.x;
          Aim.mouseY = pt.y;
          Aim.hasMouse = true;
          Aim.lastMouseMoveAt = performance.now();
        }
        if (confirmThrowAim()) e.preventDefault();
      });
      canvas.addEventListener('contextmenu', (e) => {
        if (isLocalAiming()) e.preventDefault();
      });
    }

    // teclado e foco
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllInputs);
    // Aba oculta: só solta os inputs e silencia a ventania; o jogo (rAF,
    // música e efeitos) NÃO é suspenso — alt+tab para outra janela continua
    // rodando normalmente. Quando o navegador pausa o rAF por aba oculta, ele
    // mesmo retoma o callback pendente ao voltar.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        releaseAllInputs();
        // Aba oculta também silencia a ventania (o rAF pausa; ao voltar, o
        // loop principal reaplica o nível se a rajada ainda estiver ativa).
        Sound.setGust(0);
      }
    });
    window.addEventListener('online', () => {
      if (S.session && !Net.joined && Net.wantOpen) {
        clearTimeout(Net.retryTimer);
        Net.retryTimer = setTimeout(openSocket, 300);
      }
    });

    // joystick (toque)
    setupJoystick();

    // botão de bomba: afunda ao pressionar e só planta ao soltar (mouse/toque),
    // igual ao Espaço/Enter no teclado.
    for (const id of ['touchBomb', 'bombBtn']) {
      const btn = $(id);
      if (!btn) continue;
      // v1.5.2.1 (celular): no iOS/WebKit o toque longo no botão podia
      // abrir a lupa/seleção e disparar pointercancel, cancelando a carga do
      // NUKE antes do lançamento. Cancelar o touchstart (não-passivo) junto com
      // -webkit-touch-callout/-webkit-user-select no CSS mantém o dedo preso ao
      // botão durante toda a carga; os pointer events continuam valendo.
      btn.addEventListener('touchstart', (e) => {
        if (e.cancelable) e.preventDefault();
      }, { passive: false });
      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        soundUnlock();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch (_) {
          /* ignora */
        }
        bombPress('p:' + id + ':' + e.pointerId);
      });
      const srcOf = (e) => 'p:' + id + ':' + e.pointerId;
      btn.addEventListener('pointerup', (e) => {
        bombRelease(srcOf(e), true);
      });
      btn.addEventListener('pointercancel', (e) => {
        bombRelease(srcOf(e), false);
      });
      btn.addEventListener('lostpointercapture', (e) => {
        bombRelease(srcOf(e), false);
      });
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // nitidez ao mudar de tela/monitor: o canvas da arena segue o tamanho CSS
    // exibido × DPR (syncArenaCanvas recria só quando o alvo muda).
    window.addEventListener('resize', () => {
      fitLayout();
      syncArenaCanvas();
      if (S.screen === 'game') window.requestAnimationFrame(fitLayout);
    });
    window.addEventListener('orientationchange', () => {
      fitLayout();
      setTimeout(fitLayout, 220);
      setTimeout(fitLayout, 600);
    });

    // v1.4.2: no celular a página não rola (nem na partida, nem na página
    // inicial). O gesto de arrastar só rola dentro de modais, da lista de
    // salas e do lobby; no resto o navegador não desce a página nem puxa o
    // "atualizar" (pull-to-refresh).
    document.addEventListener('touchmove', (e) => {
      if (!document.body.classList.contains('touch')) return;
      if (e.touches && e.touches.length > 1) return;
      const t = e.target;
      const scrollable = t && t.closest && t.closest('.modal, #screen-lobby, .room-list, .join-layout, #menuHome, .join-panel, .invite-mode-wrap');
      if (scrollable) return;
      if (S.screen === 'game' || S.screen === 'menu') e.preventDefault();
    }, { passive: false });

    // v1.10: o loop só liga quando a tela de jogo é aberta (showScreen/ensureLoop);
    // no menu/lobby não há rAF contínuo — as animações de UI são CSS.
    ensureLoop();
    setupPerfDiag();

    // versão no canto da marca: vX.Y.Z + commit publicado (quando o Render informa)
    fetch('/healthz', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((h) => {
        if (!h) return;
        let flagsChanged = false;
        // HOTFIX: mapas e personagens liberados no servidor — ignora o
        // `renderHost` do /healthz para nunca bloquear os modais.
        if (S.renderHost) {
          S.renderHost = false;
          flagsChanged = true;
        }
        if (Array.isArray(h.lockedCharIds)) {
          const nextChars = {};
          for (const id of h.lockedCharIds) if (CHARS[id]) nextChars[id] = true;
          S.lockedChars = nextChars;
          flagsChanged = true;
        }
        if (Array.isArray(h.lockedMapIds)) {
          const next = {};
          for (const id of h.lockedMapIds) next[cleanMapId(id)] = true;
          S.lockedMaps = next;
          flagsChanged = true;
        }
        if (flagsChanged) {
          if (S.roomCfg && S.roomCfg.open) {
            if (S.roomCfg.mapId && isMapLocked(S.roomCfg.mapId)) S.roomCfg.mapId = DEFAULT_MAP_ID;
            renderRoomCfgModal();
          }
          if ($('mapPickModal') && !$('mapPickModal').classList.contains('hidden')) renderMapPickModal();
          if (S.room && S.room.settings && S.room.settings.mapId && isMapLocked(S.room.settings.mapId)) {
            S.room.settings.mapId = DEFAULT_MAP_ID;
          }
          if (S.room && S.room.settings) S.room.settings = readSettings(S.room.settings);
          if ($('charPickModal') && !$('charPickModal').classList.contains('hidden')) renderCharPickModal();
          S.lobbySig = '';
          if (S.screen === 'lobby' && S.room && S.you) renderLobby();
        }
        if (!h.version) return;
        const tag = $('versionTag');
        if (!tag) return;
        const commit = h.commit ? ' · ' + String(h.commit).slice(0, 7) : '';
        tag.textContent = 'v' + h.version + commit;
        tag.title = 'Versão do jogo' + (h.commit ? ' (commit ' + String(h.commit).slice(0, 7) + ')' : '');
      })
      .catch(() => {});

    // se a URL tem sala e já temos um id salvo, tenta voltar direto para a partida
    tryAutoJoin();
  }

  // Painel de diagnóstico opcional (abrir com ?diag=1): mostra na tela o build
  // ativo, Hz do rAF (taxa da tela), ticks processados do loop e desenhos
  // reais da arena por segundo, canvas/DPR, tier do MapFx, tamanho do snapshot
  // e heap. Sem custo quando o parâmetro não está na URL.
  function setupPerfDiag() {
    if (typeof location === 'undefined' || !/[?&]diag=1(?:&|$)/.test(location.search)) return;
    if (document.getElementById('perfDiag')) return;
    const box = document.createElement('div');
    box.id = 'perfDiag';
    box.style.cssText = 'position:fixed;left:4px;top:4px;z-index:99999;pointer-events:none;' +
      'background:rgba(0,0,0,.78);color:#8f8;font:11px/1.35 ui-monospace,Consolas,monospace;' +
      'padding:5px 7px;border-radius:6px;white-space:pre;max-width:calc(100vw - 16px);';
    document.body.appendChild(box);
    // v1.12: identifica o renderizador GPU do navegador (WebGL) — se aparecer
    // SwiftShader/llvmpipe/software, o Chrome está sem aceleração de hardware e
    // os canvas caem na CPU, o que explica consumo alto. Só roda com ?diag=1.
    const gpuRenderer = (() => {
      try {
        const t = document.createElement('canvas');
        const gl = t.getContext('webgl') || t.getContext('experimental-webgl');
        if (!gl) return 'sem WebGL';
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const name = String((ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '?');
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
        const soft = /swiftshader|llvmpipe|software|basic render/i.test(name);
        return (soft ? 'SOFTWARE! ' : '') + name.slice(0, 60);
      } catch (_) {
        return '?';
      }
    })();
    let last = performance.now(), lastDraws = perfStats.draws, lastRaf = perfStats.raf, lastTicks = perfStats.ticks;
    let hz = 0, tps = 0, dps = 0;
    setInterval(() => {
      const now = performance.now();
      const dt = Math.max(1, now - last);
      dps = (perfStats.draws - lastDraws) * 1000 / dt;
      tps = (perfStats.ticks - lastTicks) * 1000 / dt;
      hz = (perfStats.raf - lastRaf) * 1000 / dt;
      last = now; lastDraws = perfStats.draws; lastRaf = perfStats.raf; lastTicks = perfStats.ticks;
      const st = typeof window.__mapFxStats === 'function' ? window.__mapFxStats() : null;
      const mem = performance.memory && performance.memory.usedJSHeapSize
        ? (performance.memory.usedJSHeapSize / 1048576).toFixed(1) + 'MB' : '-';
      const snapKb = S.snap ? (JSON.stringify(S.snap).length / 1024).toFixed(1) + 'KB' : '-';
      box.textContent = [
        'build ' + perfStats.build + ' · tela ' + S.screen + (document.hidden ? ' (oculta)' : ''),
        'rAF ' + hz.toFixed(0) + '/s · loop ' + tps.toFixed(0) + '/s · arena ' + dps.toFixed(0) + '/s',
        'canvas ' + canvas.width + '×' + canvas.height + ' · dpr ' + dpr + ' · device ' + (window.devicePixelRatio || 1),
        'janela ' + window.innerWidth + '×' + window.innerHeight + ' · touch ' + (document.body.classList.contains('touch') ? 'sim' : 'não'),
        'MapFx tier ' + (st ? st.tier : '-') + ' · ema ' + (st ? st.ema.toFixed(1) : '-') + 'ms' +
          (st && st.mapW ? ' · canvas ' + st.mapW + '×' + st.mapH : ''),
        'gpu ' + gpuRenderer,
        'snap ' + snapKb + ' · heap ' + mem,
      ].join('\n');
    }, 500);
  }

  init();
})();
