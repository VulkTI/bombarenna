  // =========================================================================
  // Aviso de pedidos de entrada/transmissão para o anfitrião (sala privada)
  // =========================================================================
  function renderRequestPanel() {
    const panel = $('reqPanel');
    if (!panel) return;
    const room = S.room;
    const isHost = !!(room && S.you && !S.spectator && room.hostId === S.you.id);
    const reqs = isHost && Array.isArray(room.requests) ? room.requests : [];
    const sig = isHost ? room.code + '|' + reqs.map((r) => [r.id, r.name, r.as].join(':')).join(',') : '';
    if (sig === S.reqSig) return;
    S.reqSig = sig;
    if (!reqs.length) {
      panel.classList.add('hidden');
      panel.innerHTML = '';
      return;
    }
    panel.innerHTML =
      `<div class="req-head">Pedidos para <b>${esc(room.code)}</b></div>` +
      reqs
        .map(
          (r) => `<div class="req-item" data-req="${esc(r.id)}">
        <span class="req-ico" aria-hidden="true">${r.as === 'spectator' ? uiIcon('eye') : uiIcon('user')}</span>
        <div class="req-info">
          <b>${esc(r.name)}</b>
          <small>${r.as === 'spectator' ? 'quer assistir à partida' : 'quer entrar na sala'}</small>
        </div>
        <div class="req-btns">
          <button class="btn primary small" type="button" data-req-accept="${esc(r.id)}">Aceitar</button>
          <button class="btn ghost small" type="button" data-req-deny="${esc(r.id)}">Recusar</button>
        </div>
      </div>`
        )
        .join('');
    panel.classList.remove('hidden');
  }

