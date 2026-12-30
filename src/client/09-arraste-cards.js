  // =========================================================================
  // Arrastar cards no lobby (v1.4.1 → v1.4.2)
  // O anfitrião arrasta qualquer card (o próprio, o de outro jogador ou o de
  // um bot); os demais jogadores arrastam o próprio card. Soltar numa vaga
  // livre move o card para lá; soltar sobre outro card troca de lugar — com
  // bot a troca é instantânea (arrastando o card do jogador OU o do bot);
  // com outro jogador humano, o dono da vaga recebe um pedido para aceitar ou
  // recusar. Funciona com mouse e toque via Pointer Events. Não existe mais
  // botão/clique de troca: arrastar o card faz tudo.
  // =========================================================================
  const SlotDrag = { pending: null, active: null, ghost: null, hover: null, justDraggedAt: -9999 };

  function slotDragCleanup() {
    if (SlotDrag.ghost) {
      try { SlotDrag.ghost.remove(); } catch (_) { /* ignora */ }
      SlotDrag.ghost = null;
    }
    if (SlotDrag.active && SlotDrag.active.card) SlotDrag.active.card.classList.remove('drag-source');
    document.body.classList.remove('slot-dragging');
    document.querySelectorAll('#lobbySlots .drop-ready, #lobbySlots .drop-hover').forEach((el) => {
      el.classList.remove('drop-ready', 'drop-hover');
    });
    SlotDrag.hover = null;
    SlotDrag.pending = null;
    SlotDrag.active = null;
  }

  function cancelSlotDrag() {
    if (SlotDrag.pending || SlotDrag.active || SlotDrag.ghost) slotDragCleanup();
  }

  function slotDropAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const slotEl = el && el.closest ? el.closest('#lobbySlots [data-slot]') : null;
    if (!slotEl || !$('lobbySlots') || !$('lobbySlots').contains(slotEl)) return null;
    const n = Number(slotEl.getAttribute('data-slot'));
    return Number.isInteger(n) ? n : null;
  }

  function startSlotDrag(e) {
    const p = SlotDrag.pending;
    if (!p || !p.card) return;
    const rect = p.card.getBoundingClientRect();
    const ghost = p.card.cloneNode(true);
    ghost.classList.add('slot-drag-ghost');
    ghost.classList.remove('drag-source', 'draggable', 'drop-ready', 'drop-hover');
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    document.body.appendChild(ghost);
    p.card.classList.add('drag-source');
    document.body.classList.add('slot-dragging');
    // Todas as outras vagas (livres ou ocupadas) viram alvo de soltar.
    document.querySelectorAll('#lobbySlots [data-slot]').forEach((el) => {
      const n = Number(el.getAttribute('data-slot'));
      if (n !== p.slot) el.classList.add('drop-ready');
    });
    SlotDrag.active = { ...p, offsetX: p.x - rect.left, offsetY: p.y - rect.top, ghost };
    SlotDrag.ghost = ghost;
    SlotDrag.pending = null;
  }

  function onSlotDragMove(e) {
    const a = SlotDrag.active;
    if (!a) {
      const p = SlotDrag.pending;
      if (!p || e.pointerId !== p.pointerId) return;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 7) return;
      startSlotDrag(e);
      if (!SlotDrag.active) return;
      e.preventDefault();
    }
    const active = SlotDrag.active;
    if (!active || e.pointerId !== active.pointerId) return;
    e.preventDefault();
    SlotDrag.ghost.style.left = (e.clientX - active.offsetX) + 'px';
    SlotDrag.ghost.style.top = (e.clientY - active.offsetY) + 'px';
    const rawTarget = slotDropAt(e.clientX, e.clientY);
    const target = rawTarget != null && rawTarget !== active.slot ? rawTarget : null;
    const targetEl = target != null ? document.querySelector(`#lobbySlots [data-slot="${target}"]`) : null;
    if (SlotDrag.hover !== targetEl) {
      if (SlotDrag.hover) SlotDrag.hover.classList.remove('drop-hover');
      SlotDrag.hover = targetEl;
      if (targetEl) targetEl.classList.add('drop-hover');
    }
  }

  function onSlotDragEnd(e) {
    const a = SlotDrag.active;
    if (a) {
      if (e.pointerId != null && e.pointerId !== a.pointerId) return;
      const target = e.type === 'pointercancel' ? null : slotDropAt(e.clientX, e.clientY);
      const data = { id: a.id, slot: a.slot };
      slotDragCleanup();
      SlotDrag.justDraggedAt = performance.now();
      if (target != null && target !== data.slot) {
        // Vaga livre → move; vaga ocupada → troca (o servidor decide: bot na
        // hora, outro humano por pedido de troca).
        sendMsg({ t: 'moveSlot', id: data.id, slot: target });
      }
      return;
    }
    const p = SlotDrag.pending;
    if (p && (e.pointerId == null || e.pointerId === p.pointerId)) SlotDrag.pending = null;
  }

