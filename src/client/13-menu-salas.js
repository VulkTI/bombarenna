  // =========================================================================
  // Menu: "Entrar em sala" (código + lista de salas via /api/rooms)
  // =========================================================================
  function openJoinPanel() {
    if (S.inviteCode) return;
    closeNameModal();
    $('menuHome').classList.add('hidden');
    $('joinPanel').classList.remove('hidden');
    setMenuMsg('');
    fetchRooms();
    clearInterval(S.roomsTimer);
    clearInterval(S.roomsTick);
    S.roomsTimer = setInterval(() => {
      if (!$('joinPanel').classList.contains('hidden')) fetchRooms();
    }, ROOMS_REFRESH_MS);
    S.roomsTick = setInterval(updateRoomsAge, 1000);
  }

  function closeJoinPanel() {
    const panel = $('joinPanel');
    if (panel) panel.classList.add('hidden');
    const home = $('menuHome');
    if (home) home.classList.remove('hidden');
    clearInterval(S.roomsTimer);
    clearInterval(S.roomsTick);
    S.roomsTimer = null;
    S.roomsTick = null;
  }

  function updateRoomsAge() {
    const el = $('roomListUpdated');
    if (!el) return;
    if (!S.roomsAt) {
      el.textContent = 'A lista atualiza sozinha a cada 30 s';
      return;
    }
    const elapsed = Date.now() - S.roomsAt;
    const next = Math.max(0, Math.ceil((ROOMS_REFRESH_MS - elapsed) / 1000));
    const time = new Date(S.roomsAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    el.textContent = `Atualizada às ${time} · recarrega em ${next}s`;
  }

  async function fetchRooms(manual) {
    if (S.roomsLoading) return;
    const fetchId = (S.roomsFetchId = (S.roomsFetchId || 0) + 1);
    const startedAt = performance.now();
    S.roomsLoading = true;
    const btn = $('btnRefreshRooms');
    if (btn) {
      btn.classList.remove('just-refreshed');
      btn.classList.add('spinning');
      btn.setAttribute('aria-busy', 'true');
    }
    let ok = false;
    try {
      const res = await fetch('/api/rooms', { cache: 'no-store' });
      if (!res.ok) throw new Error('http ' + res.status);
      const data = await res.json();
      S.roomsData = data;
      S.roomsAt = Date.now();
      ok = true;
    } catch (_) {
      if (!S.roomsData && $('roomList')) {
        $('roomList').innerHTML = '<p class="room-empty">Não foi possível carregar as salas agora. Toque em “Recarregar”.</p>';
      }
      if (manual) setMenuMsg('Não foi possível atualizar a lista de salas.');
    } finally {
      S.roomsLoading = false;
      renderRoomList();
      updateRoomsAge();
      const list = $('roomList');
      if (ok && list) {
        list.classList.remove('list-fresh');
        void list.offsetWidth;
        list.classList.add('list-fresh');
      }
      const finish = () => {
        if (S.roomsFetchId !== fetchId || !btn) return;
        btn.classList.remove('spinning');
        btn.setAttribute('aria-busy', 'false');
        if (ok) {
          btn.classList.remove('just-refreshed');
          void btn.offsetWidth;
          btn.classList.add('just-refreshed');
          setTimeout(() => btn.classList.remove('just-refreshed'), 520);
        }
      };
      // No recarregar manual mantém o giro do ícone por um instante mínimo
      // para o feedback não "piscar" quando a resposta chega rápido.
      const wait = manual ? Math.max(0, 480 - (performance.now() - startedAt)) : 0;
      if (wait > 0) setTimeout(finish, wait);
      else finish();
    }
  }

  function stateBadgeHtml(r, forceLive) {
    const vis = r.visibility === 'code' ? 'code' : r.visibility === 'private' ? 'private' : 'public';
    let html = `<span class="state-badge vis-${vis}">${VIS_ICON[vis]} ${VIS_LABEL[vis]}</span>`;
    if (r.inGame || forceLive) html += '<span class="state-badge live">● EM JOGO</span>';
    return html;
  }

  function roomActionsHtml(r, live) {
    const btns = [];
    if (live) {
      btns.push(`<button class="btn primary small" type="button" data-watch="${esc(r.code)}">👁 Assistir</button>`);
      return btns.join('');
    }
    const priv = r.visibility === 'private';
    const canEnter = r.allowJoin && !r.full;
    const canWatch = r.allowSpectators && r.inGame;
    if (r.allowJoin) {
      if (r.full) btns.push('<button class="btn small" type="button" disabled>Sala cheia</button>');
      else btns.push(`<button class="btn primary small" type="button" data-enter="${esc(r.code)}">${priv ? '🔒 Pedir para entrar' : 'Entrar'}</button>`);
    } else {
      btns.push('<span class="room-locked">🚪 Entrada bloqueada</span>');
    }
    if (canWatch) {
      btns.push(`<button class="btn ${canEnter ? 'ghost' : 'primary'} small" type="button" data-watch="${esc(r.code)}">${priv ? '👁 Pedir para assistir' : '👁 Assistir'}</button>`);
    }
    return btns.join('');
  }

  function roomCardHtml(r, live) {
    const host = r.hostName ? esc(r.hostName) : 'Anônimo';
    const specHtml = r.spectators ? `<span class="room-meta-item" title="Espectadores assistindo">👁 ${r.spectators}</span>` : '';
    const badges = stateBadgeHtml(r, live);
    const map = mapInfo(cleanMapId(r.mapId));
    const time = r.timeLimitSec ? `<span class="room-meta-item" title="Tempo limite da rodada">⏱ ${formatClock(r.timeLimitSec * 1000)}</span>` : '';
    return `<div class="room-item ${r.inGame ? 'in-game' : ''} ${r.visibility === 'private' ? 'private' : ''}">
      <div class="room-item-main">
        <div class="room-badges">${badges}</div>
        <div class="room-host">${live ? `Sala <b>${esc(r.code)}</b> · ` : ''}Anfitrião <b>${host}</b></div>
        <div class="room-meta">
          <span class="room-meta-item" title="Jogadores">👥 ${r.players}/${r.max}</span>
          <span class="room-meta-item" title="Mapa">🗺️ ${esc(map.name)}</span>
          ${time}
          ${live && r.alive != null ? `<span class="room-meta-item" title="Jogadores vivos">❤ ${r.alive} vivos</span>` : ''}
          ${live && r.round ? `<span class="room-meta-item">Rodada ${r.round}</span>` : ''}
          ${specHtml}
        </div>
      </div>
      <div class="room-actions">${roomActionsHtml(r, live)}</div>
    </div>`;
  }

  function renderRoomList() {
    const data = S.roomsData;
    const list = $('roomList');
    if (!list || !data) return;
    const rooms = data.rooms || [];
    list.innerHTML = rooms.length
      ? rooms.map((r) => roomCardHtml(r, false)).join('')
      : '<p class="room-empty">Nenhuma sala aberta agora. Crie uma sala ou entre com um código.</p>';
    const live = data.live || [];
    const liveWrap = $('liveWrap');
    if (liveWrap) liveWrap.classList.toggle('hidden', !live.length);
    const liveList = $('liveList');
    if (liveList) liveList.innerHTML = live.map((r) => roomCardHtml(r, true)).join('');
  }

