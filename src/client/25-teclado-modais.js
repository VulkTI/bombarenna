  // =========================================================================
  // Teclado
  // =========================================================================
  // Camadas fecháveis com Esc, da mais acima para a mais abaixo. Cada entrada
  // diz quando está aberta e como fechar; só a primeira aberta é fechada.
  const ESC_LAYERS = [
    { id: 'mapPickModal', canClose: () => true, close: () => closeMapPickModal() },
    { id: 'charPickModal', canClose: () => true, close: () => closeCharPickModal() },
    { id: 'avatarModal', canClose: () => true, close: () => closeAvatarModal() },
    { id: 'swapNotice', canClose: () => true, close: () => closeSwapNotice(false) },
    { id: 'updatesModal', canClose: () => true, close: () => closeUpdatesModal() },
    { id: 'helpModal', canClose: () => true, close: () => closeHelp() },
    { id: 'audioModal', canClose: () => true, close: () => closeAudioModal() },
    { id: 'botModal', canClose: () => true, close: () => closeBotModal() },
    { id: 'leaveModal', canClose: () => true, close: () => closeLeaveModal() },
    { id: 'roomCfgModal', canClose: () => true, close: () => closeRoomCfgModal() },
    { id: 'nameModal', canClose: () => !S.nameForced, close: () => closeNameModal() }
  ];
  function closeTopEscLayer() {
    for (const layer of ESC_LAYERS) {
      const el = $(layer.id);
      if (!el || el.classList.contains('hidden') || !layer.canClose()) continue;
      layer.close();
      return;
    }
  }

  // =========================================================================
  // Shell de modal (v1.7.0): foco preso no topo (Tab/Shift+Tab), foco inicial
  // no primeiro controle útil e devolução do foco ao abridor ao fechar.
  // Observa a classe dos modais (.modal), então vale para qualquer open/close
  // existente sem mudar cada chamada. O clique no fundo escuro fecha os
  // modais não destrutivos (o de saída fica só em Ficar/Esc/✕).
  // =========================================================================
  const ModalShell = (() => {
    const FOCUSABLE =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const INITIAL = {
      leaveModal: '#btnLeaveStay',
      botModal: '.bot-pick',
      audioModal: '#audioMaster',
      helpModal: '#helpModal .wiki',
      avatarModal: '.pic-opt.is-active',
      updatesModal: '#updScroll',
      mapPickModal: (el) =>
        el.querySelector('.map-pick-opt.active') || el.querySelector('.map-pick-opt:not([disabled])') || el.querySelector('#btnMapPickClose'),
      charPickModal: (el) =>
        el.querySelector('.char-pick-opt.active') || el.querySelector('.char-pick-opt:not([disabled])') || el.querySelector('#btnCharPickClose'),
    };
    const openers = new WeakMap();
    function topModal() {
      for (const l of ESC_LAYERS) {
        const el = $(l.id);
        if (el && el.classList.contains('modal') && !el.classList.contains('hidden')) return el;
      }
      return null;
    }
    function focusables(el) {
      return Array.from(el.querySelectorAll(FOCUSABLE)).filter(
        (n) => !n.classList.contains('hidden') && (n.offsetWidth > 0 || n.offsetHeight > 0 || n.getClientRects().length > 0)
      );
    }
    function onTrapKey(e) {
      if (e.key !== 'Tab') return;
      const el = topModal();
      if (!el) return;
      const items = focusables(el);
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const a = document.activeElement;
      if (!a || !el.contains(a)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && a === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && a === last) {
        e.preventDefault();
        first.focus();
      }
    }
    function watch(id) {
      const el = $(id);
      if (!el) return;
      let hidden = el.classList.contains('hidden');
      if (id === 'roomCfgModal' || id === 'botModal' || id === 'mapPickModal' || id === 'charPickModal') {
        el.addEventListener('click', (e) => {
          if (e.target === el) {
            const layer = ESC_LAYERS.find((l) => l.id === id);
            if (layer && layer.canClose()) layer.close();
          }
        });
      }
      new MutationObserver(() => {
        const nowHidden = el.classList.contains('hidden');
        if (hidden === nowHidden) return;
        hidden = nowHidden;
        if (!nowHidden) {
          const opener = document.activeElement;
          openers.set(el, opener && opener !== document.body ? opener : null);
          setTimeout(() => {
            if (el.classList.contains('hidden')) return;
            const a = document.activeElement;
            if (a && el.contains(a)) return;
            const init = INITIAL[id];
            const pref = typeof init === 'function' ? init(el) : init ? el.querySelector(init) : null;
            const target = pref || focusables(el)[0];
            if (target) {
              try {
                target.focus({ preventScroll: true });
              } catch (_) {
                /* ignora */
              }
            }
          }, 60);
        } else {
          const op = openers.get(el);
          openers.delete(el);
          setTimeout(() => {
            if (topModal()) return;
            if (op && op.isConnected && op.getClientRects().length) {
              try {
                op.focus({ preventScroll: true });
              } catch (_) {
                /* ignora */
              }
            }
          }, 0);
        }
      }).observe(el, { attributes: true, attributeFilter: ['class'] });
    }
    function init() {
      for (const l of ESC_LAYERS) watch(l.id);
      document.addEventListener('keydown', onTrapKey, true);
    }
    return { init, topModal, focusables };
  })();

  function onKeyDown(e) {
    if (e.key === 'Escape') {
      closeTopEscLayer();
      return;
    }
    soundUnlock();
    // Com a ajuda aberta (inclusive durante a partida), o teclado fica só no modal.
    if ($('helpModal') && !$('helpModal').classList.contains('hidden')) return;
    if ($('audioModal') && !$('audioModal').classList.contains('hidden')) return;
    // Outro modal aberto (perfil, foto, sair...): o teclado fica preso aos
    // controles dele — Espaço/Enter ativam botões sem plantar bomba no fundo.
    if (uiCover.modal) return;
    if (S.screen !== 'game') return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (S.spectator) return; // espectador não controla nada

    if (KEY_VEC[e.code]) {
      e.preventDefault();
      // v1.9: direção pressionada durante a mira arma a mira pelo teclado
      // (teclas seguradas desde antes de mirar continuam só como movimento).
      if (isLocalAiming() && !e.repeat) Aim.keyAimArmed = true;
      if (!S.keys.includes(e.code)) {
        S.keys.push(e.code);
        rememberTap(heldVector());
      }
      return;
    }
    if (ABILITY_KEYS.has(e.code)) {
      if (!$('overlay').classList.contains('hidden')) return;
      e.preventDefault();
      if (e.repeat) return;
      sendAbility();
      return;
    }
    if (BOMB_KEYS.has(e.code)) {
      // com o overlay aberto, deixa Enter/Espaço acionar os botões normalmente
      if (!$('overlay').classList.contains('hidden')) return;
      e.preventDefault();
      if (e.repeat) return;
      // v1.9: na mira do Lançador, Espaço/Enter confirma o arremesso e NÃO
      // afunda o botão de bomba — soltar depois não planta nada.
      if (isLocalAiming()) {
        confirmThrowAim();
        return;
      }
      // afunda o botão agora; a bomba só sai no keyup (onKeyUp).
      bombPress('k:' + e.code);
    }
  }

  function onKeyUp(e) {
    if (KEY_VEC[e.code]) {
      const i = S.keys.indexOf(e.code);
      if (i !== -1) S.keys.splice(i, 1);
      if (S.screen === 'game') e.preventDefault();
    }
    if (BOMB_KEYS.has(e.code)) {
      const src = 'k:' + e.code;
      if (BombInput.held.has(src)) {
        if (S.screen === 'game') e.preventDefault();
        bombRelease(src, S.screen === 'game' && $('overlay').classList.contains('hidden'));
      }
    }
  }

