  // =========================================================================
  // Menu: "Entrar em sala" (código + lista de salas via /api/rooms)
  // =========================================================================
  function openJoinPanel() {
    if (S.inviteCode) return;
    closeNameModal();
    $('menuHome').classList.add('hidden');
    $('joinPanel').classList.remove('hidden');
    setMenuMsg('');
    const data = S.roomsData || {};
    syncRoomsTabs((data.rooms || []).length, (data.live || []).length);
    fetchRooms();
    clearInterval(S.roomsTimer);
    clearInterval(S.roomsTick);
    S.roomsTimer = setInterval(() => {
      if (!$('joinPanel').classList.contains('hidden')) fetchRooms();
    }, ROOMS_REFRESH_MS);
    S.roomsTick = setInterval(updateRoomsAge, 1000);
    syncMenuNav();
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
    syncMenuNav();
  }

  function updateRoomsAge() {
    const el = $('roomListUpdated');
    if (!el) return;
    if (!S.roomsAt) {
      el.textContent = 'A lista atualiza sozinha a cada 30 s';
      el.removeAttribute('title');
      return;
    }
    const elapsed = Date.now() - S.roomsAt;
    const next = Math.max(0, Math.ceil((ROOMS_REFRESH_MS - elapsed) / 1000));
    const time = new Date(S.roomsAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    el.textContent = `Atualizada às ${time} · ${next}s`;
    el.title = `A lista recarrega sozinha em ${next} s`;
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
      if (!S.roomsData) renderRoomListError();
      if (manual) setMenuMsg('Não foi possível atualizar a lista de salas.');
    } finally {
      S.roomsLoading = false;
      renderRoomList();
      updateRoomsAge();
      if (ok) {
        for (const listEl of [$('roomList'), $('liveList')]) {
          if (!listEl) continue;
          listEl.classList.remove('list-fresh');
          void listEl.offsetWidth;
          listEl.classList.add('list-fresh');
        }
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

  const ROOM_SVG_NS = 'http://www.w3.org/2000/svg';

  // DOM segura: dados da API (nome do anfitrião, mapa etc.) entram sempre por
  // textContent; só a estrutura e os ícones do sprite são criados como nós.
  function roomEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function roomIcon(name, className) {
    const svg = document.createElementNS(ROOM_SVG_NS, 'svg');
    svg.setAttribute('class', 'icon' + (className ? ' ' + className : ''));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(ROOM_SVG_NS, 'use');
    use.setAttribute('href', '/assets/ui/icons.svg?v=2#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  function roomBadge(kind, label, iconName, withDot) {
    const badge = roomEl('span', 'state-badge ' + kind);
    if (iconName) badge.appendChild(roomIcon(iconName, 'badge-ico'));
    if (withDot) badge.appendChild(roomEl('span', 'live-dot'));
    badge.appendChild(roomEl('span', 'badge-txt', label));
    return badge;
  }

  function roomMetaItem(iconName, text, title) {
    const item = roomEl('span', 'room-meta-item');
    if (title) item.title = title;
    if (iconName) item.appendChild(roomIcon(iconName));
    item.appendChild(roomEl('span', 'room-meta-txt', text));
    return item;
  }

  function roomActionBtn(kind, iconName, label, dataAttr, code, disabled) {
    const cls = ['btn', kind, 'small'].filter(Boolean).join(' ');
    const btn = roomEl('button', cls);
    btn.type = 'button';
    if (iconName) btn.appendChild(roomIcon(iconName));
    btn.appendChild(roomEl('span', 'btn-txt', label));
    if (dataAttr) btn.setAttribute(dataAttr, code);
    if (disabled) btn.disabled = true;
    return btn;
  }

  function roomEmptyEl(iconName, title, text) {
    const box = roomEl('div', 'room-empty');
    const ico = roomEl('span', 'room-empty-ico');
    ico.setAttribute('aria-hidden', 'true');
    ico.appendChild(roomIcon(iconName));
    box.appendChild(ico);
    box.appendChild(roomEl('b', 'room-empty-title', title));
    box.appendChild(roomEl('span', 'room-empty-text', text));
    return box;
  }

  function roomCardEl(r, live, index) {
    const vis = r.visibility === 'private' ? 'private' : r.visibility === 'code' ? 'code' : 'public';
    const cls = ['room-item', 'room-card'];
    if (r.inGame) cls.push('in-game');
    if (vis === 'private') cls.push('private');
    if (live) cls.push('live-card');
    const card = roomEl('article', cls.join(' '));
    card.style.setProperty('--i', String(Math.min(index || 0, 8)));

    const badges = roomEl('div', 'room-badges');
    badges.appendChild(roomBadge('vis-' + vis, VIS_LABEL[vis], vis === 'public' ? 'globe' : vis === 'private' ? 'lock' : 'link'));
    if (live) badges.appendChild(roomBadge('live', 'AO VIVO', null, true));
    else if (r.inGame) badges.appendChild(roomBadge('live', 'EM JOGO', null, true));
    card.appendChild(badges);

    const actions = roomEl('div', 'room-actions');
    if (live) {
      actions.appendChild(roomActionBtn('primary', 'eye', 'Assistir', 'data-watch', r.code));
    } else {
      const priv = vis === 'private';
      const canEnter = r.allowJoin && !r.full;
      const canWatch = r.allowSpectators && r.inGame;
      if (r.allowJoin) {
        if (r.full) actions.appendChild(roomActionBtn('', 'lock', 'Sala cheia', null, null, true));
        else actions.appendChild(roomActionBtn('primary', priv ? 'lock' : 'door', priv ? 'Pedir para entrar' : 'Entrar', 'data-enter', r.code));
      } else {
        const locked = roomEl('span', 'room-locked');
        locked.appendChild(roomIcon('lock'));
        locked.appendChild(roomEl('span', 'room-locked-txt', 'Entrada bloqueada'));
        actions.appendChild(locked);
      }
      if (canWatch) {
        actions.appendChild(roomActionBtn(canEnter ? 'ghost' : 'primary', 'eye', priv ? 'Pedir para assistir' : 'Assistir', 'data-watch', r.code));
      }
    }
    card.appendChild(actions);

    const main = roomEl('div', 'room-item-main');
    // Sala recém-criada nasce sem mapa (mapId ''): mostra "Sem mapa" até o
    // anfitrião escolher; ausente/legado continua caindo no mapa padrão.
    const roomNoMap = r.mapId === '' || r.mapId === null;
    const map = roomNoMap ? null : mapInfo(cleanMapId(r.mapId));
    const thumbUrl = map ? mapAssetUrl(map, 'thumb') : '';
    const thumb = roomEl('span', 'room-thumb');
    if (thumbUrl) {
      const img = document.createElement('img');
      img.src = thumbUrl;
      img.alt = '';
      img.width = 144;
      img.height = 81;
      img.loading = 'lazy';
      img.decoding = 'async';
      thumb.appendChild(img);
    } else {
      thumb.classList.add('is-empty');
      thumb.appendChild(roomIcon('globe'));
    }
    main.appendChild(thumb);

    const info = roomEl('div', 'room-info');
    const hostName = r.hostName || 'Anônimo';
    const host = roomEl('div', 'room-host');
    host.title = 'Anfitrião: ' + hostName;
    host.appendChild(roomEl('span', 'join-sr', 'Anfitrião: '));
    if (live) {
      const codeChip = roomEl('span', 'room-card-code');
      codeChip.appendChild(document.createTextNode('Sala '));
      codeChip.appendChild(roomEl('b', '', r.code || '----'));
      host.appendChild(codeChip);
    }
    const hostIco = roomEl('span', 'room-host-ico');
    hostIco.setAttribute('aria-hidden', 'true');
    hostIco.appendChild(roomIcon('crown'));
    host.appendChild(hostIco);
    host.appendChild(roomEl('b', 'room-host-name', hostName));
    info.appendChild(host);

    const meta = roomEl('div', 'room-meta');
    const players = roomMetaItem('user', `${r.players}/${r.max}`, 'Jogadores');
    players.classList.add('is-players');
    meta.appendChild(players);
    meta.appendChild(roomMetaItem('globe', map ? map.name : 'Sem mapa', 'Mapa'));
    if (r.timeLimitSec) meta.appendChild(roomMetaItem('clock', formatClock(r.timeLimitSec * 1000), 'Tempo limite da rodada'));
    if (live && r.alive != null) meta.appendChild(roomMetaItem('shield', `${r.alive} vivos`, 'Jogadores vivos'));
    if (live && r.round) meta.appendChild(roomMetaItem('trophy', `Rodada ${r.round}`, 'Rodada atual'));
    if (r.spectators) meta.appendChild(roomMetaItem('eye', String(r.spectators), 'Espectadores assistindo'));
    info.appendChild(meta);
    main.appendChild(info);
    card.appendChild(main);
    return card;
  }

  // Abas-pílula (Família B): "Salas abertas" e "Partidas ao vivo" trocam o
  // painel visível; a contagem fica na própria pílula e a aba ao vivo só
  // aparece quando existe alguma partida pública em andamento.
  function syncRoomsTabs(roomCount, liveCount) {
    const hasLive = liveCount > 0;
    if (S.roomsTab === 'live' && !hasLive) S.roomsTab = 'rooms';
    const active = S.roomsTab === 'live' && hasLive ? 'live' : 'rooms';
    const tabRooms = $('tabRooms');
    const tabLive = $('tabLive');
    if (tabRooms) {
      const on = active === 'rooms';
      tabRooms.classList.toggle('is-active', on);
      tabRooms.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (tabLive) {
      const on = active === 'live';
      const wasFocused = document.activeElement === tabLive;
      tabLive.hidden = !hasLive;
      tabLive.classList.toggle('is-active', on);
      tabLive.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (!hasLive && wasFocused && tabRooms) tabRooms.focus();
    }
    const roomCountEl = $('tabRoomsCount');
    if (roomCountEl) roomCountEl.textContent = String(roomCount || 0);
    const liveCountEl = $('tabLiveCount');
    if (liveCountEl) liveCountEl.textContent = String(liveCount || 0);
    const roomsPanel = $('roomsPanel');
    if (roomsPanel) roomsPanel.hidden = active !== 'rooms';
    const livePanel = $('livePanel');
    if (livePanel) livePanel.hidden = !hasLive || active !== 'live';
  }

  function selectRoomsTab(tab) {
    const next = tab === 'live' ? 'live' : 'rooms';
    const changed = next !== S.roomsTab;
    S.roomsTab = next;
    S.roomsTabPicked = true;
    const data = S.roomsData || {};
    syncRoomsTabs((data.rooms || []).length, (data.live || []).length);
    if (changed) {
      soundUnlock();
      Sound.selTab();
    }
  }

  function renderRoomListError() {
    const list = $('roomList');
    if (list) {
      list.replaceChildren(roomEmptyEl('refresh', 'Não foi possível carregar as salas agora', 'Toque em “Recarregar” para tentar de novo.'));
    }
    S.roomsTab = 'rooms';
    syncRoomsTabs(0, 0);
  }

  function renderRoomList() {
    const data = S.roomsData;
    const list = $('roomList');
    if (!list || !data) return;
    const rooms = data.rooms || [];
    const live = data.live || [];
    const frag = document.createDocumentFragment();
    if (rooms.length) rooms.forEach((r, i) => frag.appendChild(roomCardEl(r, false, i)));
    else frag.appendChild(roomEmptyEl('door', 'Nenhuma sala aberta agora', 'Crie uma sala ou entre com um código de convite.'));
    list.replaceChildren(frag);
    const liveList = $('liveList');
    if (liveList) {
      const liveFrag = document.createDocumentFragment();
      live.forEach((r, i) => liveFrag.appendChild(roomCardEl(r, true, i)));
      liveList.replaceChildren(liveFrag);
    }
    if (S.roomsTab === 'live' && !live.length) S.roomsTab = 'rooms';
    else if (S.roomsTab !== 'live' && !S.roomsTabPicked && !rooms.length && live.length) S.roomsTab = 'live';
    syncRoomsTabs(rooms.length, live.length);
  }

  // =========================================================================
  // Menu principal (v2.0): rail lateral (Início/Salas ativo), notas de versão
  // e dica do dia. Tudo só no menu — lobby, partida e modais não mudam.
  // =========================================================================
  // 20 dicas (5 por personagem), todas com mecânicas reais do jogo.
  // O texto usa **negrito** (convertido em <b> por menuTipHtml).
  const MENU_TIPS = [
    { ch: 'robo', label: 'Robô', text: 'O **Campo de Força** do Robô absorve **1 explosão** e se estilhaça — ou expira em **2,5 s** sem uso. A recarga é de **5 s**.' },
    { ch: 'robo', label: 'Robô', text: 'Na **Arena Voltaica**, um raio na casa do Robô deixa ele **Supercharged**: mais velocidade, recargas e pavios menores — e imune a explosões. O anel, porém, continua matando.' },
    { ch: 'robo', label: 'Robô', text: 'O **+bomba** é uma bomba extra **guardada**: ela não recarrega sozinha e só entra em ação quando a bomba padrão está em campo ou recarregando.' },
    { ch: 'robo', label: 'Robô', text: 'Bots têm precisão própria: **Fácil 0,35 · Médio 0,60 · Difícil 0,80** — quanto maior, mais perto do ótimo eles jogam. Todos andam na mesma velocidade que você.' },
    { ch: 'robo', label: 'Robô', text: 'Seja o **último de pé** em cada rodada. Cada vitória vale **1 ponto** e quem chega a **3 pontos** primeiro vence a partida.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'O **Toque Congelante** do Boneco de Neve congela uma **bomba comum** por **3 s** — ela explode ao fim do prazo. A **NUKE é imune**: não dá para congelar nem empurrar.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'Bomba congelada só sai do lugar quando você **anda contra ela**: 1 casa a cada **0,75 s**. A recarga de **5 s** só começa quando ela explode.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'A bomba padrão explode em **~2 s** em **cruz**. **Tijolos e paredes bloqueiam o fogo** — use-os de abrigo. Dá para sair da sua bomba, não entrar numa com outra.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'Em **Campos Gramados**, a **Rajada de Vento** empurra todos para a **esquerda**. Segure para a direita para resistir; o vento não atravessa paredes, tijolos nem bombas.' },
    { ch: 'neve', label: 'Boneco de Neve', text: 'Cuidado com as **Borboletas Ladras de Bombas** em Campos Gramados: elas roubam bombas comuns, pausam o pavio e só soltam a bomba quando a explosão pega alguém sem fuga.' },
    { ch: 'maga', label: 'Maga', text: 'O **Salto Arcano** teleporta a Maga até **3 casas** na direção do olhar, **atravessando paredes, tijolos e bombas**. A recarga é de **8 s**.' },
    { ch: 'maga', label: 'Maga', text: 'O **+alcance** soma **+1 casa** de chamas por **10 s**, até **3 acúmulos** (máximo de 4 casas). Pegar outro **reinicia** o tempo.' },
    { ch: 'maga', label: 'Maga', text: 'A **NUKE** pede **0,45 s** segurando o botão, com **prévia ao vivo** da área. Soltar antes cancela e planta uma **bomba comum** sem gastar carga. Guarde até **3 cargas**.' },
    { ch: 'maga', label: 'Maga', text: 'A partir de **1/3 do tempo**, a arena fecha em **anéis** até sobrar o **5×5** central. O próximo anel fica vermelho e pisca nos últimos **3 s** — quem ficar nele é esmagado.' },
    { ch: 'maga', label: 'Maga', text: 'Se o **tempo zerar** com 2 ou mais vivos, a rodada termina em **empate**: cada sobrevivente ganha **1 ponto**. Com 1 vivo, ele vence a rodada normalmente.' },
    { ch: 'lancador', label: 'Lançador', text: 'O **Lançador** pega uma **bomba comum** sua ou ao lado e arremessa para qualquer casa num **raio de 3 casas** — o arco **sobrevoa** paredes, tijolos e personagens.' },
    { ch: 'lancador', label: 'Lançador', text: 'Na mira do Lançador você fica **parado** e o **pavio continua correndo** (mínimo de 1 s). Cancelar com **E** solta a bomba na sua casa **sem recarga**; confirmar gasta **7 s**.' },
    { ch: 'lancador', label: 'Lançador', text: 'O **+velocidade** dá **+1 nível** de velocidade por **7 s**, até **3 acúmulos**. Pegar outro reinicia o tempo — e o efeito fica mais forte no personagem a cada nível.' },
    { ch: 'lancador', label: 'Lançador', text: 'O **Raio da Arena Voltaica** marca uma casa livre por **2 s**. O alvo mata quase todos — só o Robô no tempo certo sai **Supercharged**; as 4 vizinhas levam **Shock**.' },
    { ch: 'lancador', label: 'Lançador', text: 'Salas **Código** e **Privada** não aparecem na lista pública: só entra quem tem o código, o link do convite ou a aprovação do anfitrião.' },
  ];

  function menuTipHtml(text) {
    return String(text || '').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  }

  // Avatar do chip de perfil: acompanha o personagem escolhido no navegador.
  function syncMenuAvatar() {
    const av = $('nameAvatar');
    if (!av) return;
    const id = typeof CHARS !== 'undefined' && CHARS && CHARS[S.profile.char] ? S.profile.char : 'robo';
    const src = '/chars/' + id + '.svg';
    if (av.getAttribute('src') !== src) av.setAttribute('src', src);
  }

  // Dica do dia: sorteia uma das 20 a cada entrada/recarregamento, sem repetir
  // a anterior (o índice anterior fica salvo em localStorage).
  function pickMenuTip() {
    const img = $('menuTipImg');
    const txt = $('menuTipText');
    const who = $('menuTipChar');
    const of = $('menuTipOf');
    if (!img || !txt) return;
    const total = MENU_TIPS.length;
    const lastRaw = parseInt(storeGet('bombarena_tip_last'), 10);
    const last = lastRaw >= 0 && lastRaw < total ? lastRaw : -1;
    let idx;
    if (total <= 1) idx = 0;
    else if (last < 0) idx = Math.floor(Math.random() * total);
    else idx = (last + 1 + Math.floor(Math.random() * (total - 1))) % total;
    storeSet('bombarena_tip_last', String(idx));
    const tip = MENU_TIPS[idx];
    const num = String(idx + 1).padStart(2, '0');
    const src = '/assets/menu/tip-' + num + '.svg';
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    txt.innerHTML = menuTipHtml(tip.text);
    if (who) who.textContent = tip.label;
    if (of) of.textContent = (idx + 1) + '/' + total;
    const card = $('menuTip');
    if (card) card.dataset.char = tip.ch;
  }

  // Notas de versão: lê o update-log.js e mostra a versão mais recente no
  // bloco inferior do menu (o histórico completo fica no modal Novidades,
  // aberto pelo próprio card).
  function menuVersionScore(v) {
    const m = String(v || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
    if (!m) return 0;
    return (((+m[1] * 1000 + (+m[2] || 0)) * 1000 + (+m[3] || 0)) * 1000 + (+m[4] || 0));
  }

  function menuNewsTag(text) {
    const raw = String(text || '');
    const m = raw.match(/\*\*([^*]+)\*\*/);
    let tag = (m ? m[1] : raw).replace(/\*\*/g, '').trim();
    while (tag && !/[A-Za-zÀ-ÿ0-9]/.test(tag.charAt(0))) tag = tag.slice(1);
    tag = tag.replace(/[\s:;.,–—-]+$/, '').trim();
    return tag;
  }

  // Texto do primeiro item da versão (sem o título em negrito), com o
  // **negrito** do update-log convertido em <b> depois de escapar o HTML.
  function menuNewsLead(text) {
    const raw = String(text || '');
    const m = raw.match(/^\s*\*\*[^*]+\*\*\s*:?\s*([\s\S]+)$/);
    return m ? m[1].trim() : raw.replace(/\*\*/g, '').trim();
  }

  function menuNewsHtml(text) {
    return String(text || '').split(/\*\*([^*]+)\*\*/g).map((part, i) => (i % 2 ? '<b>' + esc(part) + '</b>' : esc(part))).join('');
  }

  // Chamada curta da faixa de notícias para versões conhecidas (o histórico
  // completo continua no modal de notas de versão, aberto ao clicar na faixa).
  const MENU_NEWS_COPY = {
    'V1.9.1': {
      title: 'Lançador em campo!',
      lead: 'Arremesse bombas em círculo de <b>3 casas</b>, veja o <b>Raio</b> cair só em áreas livres e jogue com <b>recargas mais leves</b>.',
    },
    'V2.1.1': {
      title: 'Tiro Desintegrador ajustado',
      lead: 'O <b>Revenante</b> agora atira a <b>5 casas</b> (cada <b>+alcance</b> soma +1 e <b>+velocidade</b> acelera o projétil), e quem é atingido fica <b>neutralizado</b>: perde Supercharged, Campo de Força, habilidade e bomba.',
    },
  };

  function fillMenuNews() {
    const data = window.BOMBARENA_UPDATE_LOG;
    const list = data && Array.isArray(data.versions) ? data.versions : [];
    if (!list.length) return;
    // A versão mais recente é a de maior número (o array não termina
    // necessariamente na última versão).
    let latest = list[0];
    for (const v of list) {
      if (menuVersionScore(v.version) >= menuVersionScore(latest.version)) latest = v;
    }
    const ver = $('menuNewsVer');
    const date = $('menuNewsDate');
    const chips = $('menuNewsList');
    const title = $('menuNewsTitle');
    const lead = $('menuNewsLead');
    if (ver && latest.version) ver.textContent = latest.version;
    if (date && latest.date) date.textContent = latest.date;
    const first = Array.isArray(latest.items) && latest.items.length ? latest.items[0] : null;
    const copy = latest.version ? MENU_NEWS_COPY[latest.version] : null;
    if (copy) {
      if (title && copy.title) title.textContent = copy.title;
      if (lead && copy.lead) lead.innerHTML = copy.lead;
    } else if (first && first.text) {
      const tag = menuNewsTag(first.text);
      const rawBody = menuNewsLead(first.text);
      const body = rawBody ? rawBody.charAt(0).toUpperCase() + rawBody.slice(1) : '';
      if (title && tag) title.textContent = tag;
      if (lead && body) lead.innerHTML = menuNewsHtml(body);
    }
    if (chips && Array.isArray(latest.items) && latest.items.length) {
      const tags = [];
      for (const item of latest.items) {
        const tag = menuNewsTag(item && item.text);
        if (tag && !tags.includes(tag)) tags.push(tag);
        if (tags.length >= 3) break;
      }
      if (tags.length) chips.innerHTML = tags.map((t) => '<span class="news-chip">' + esc(t) + '</span>').join('');
    }
  }

  // Rail lateral: destaca "Início" ou "Salas" conforme o painel visível.
  function syncMenuNav() {
    const join = $('joinPanel');
    const rooms = !!(join && !join.classList.contains('hidden'));
    const home = $('navHome');
    const navRooms = $('navRooms');
    if (home) {
      home.classList.toggle('is-active', !rooms);
      if (rooms) home.removeAttribute('aria-current');
      else home.setAttribute('aria-current', 'page');
    }
    if (navRooms) {
      navRooms.classList.toggle('is-active', rooms);
      if (rooms) navRooms.setAttribute('aria-current', 'page');
      else navRooms.removeAttribute('aria-current');
    }
  }

  function initMenuUi() {
    syncMenuAvatar();
    fillMenuNews();
    pickMenuTip();
    syncMenuNav();
    const data = S.roomsData || {};
    syncRoomsTabs((data.rooms || []).length, (data.live || []).length);
  }

