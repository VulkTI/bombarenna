  // =========================================================================
  // Estado global do cliente
  // =========================================================================
  const S = {
    screen: 'menu',
    room: null, // { code, phase, hostId, target, players, settings, spectators, requests }
    you: null, // { id, host }
    session: null, // { code, pid, name, spectator? }
    spectator: false,
    snap: null,
    snapAt: 0,
    lastRound: -1,
    inviteCode: '', // código do convite (?sala=XXXX) quando o menu está no modo convite
    eventSig: '',
    clockSig: '',
    profile: { name: '', char: 'robo' },
    nameForced: false,
    swapReq: null, // pedido de troca de vaga recebido no lobby { id, fromId, fromName, fromSlot }
    swapSentId: null,
    // Simulação local do jogador controlado neste cliente (movimento contínuo em px).
    // seq é monotônico por sessão da página; o servidor devolve o último seq
    // processado em cada jogador do snapshot para reconciliação.
    local: {
      active: false,
      id: null,
      round: -1,
      x: 0, y: 0, // centro do jogador em px
      stepMs: STEP_BASE,
      dir: 0,
      seq: 0,
      lastSendAt: 0,
      sentValid: false,
      sentX: 0, sentY: 0,
      history: [], // [{ seq, x, y }] para conferir a posição aceita pelo servidor
      moving: false,
      walk: 0,
      tapX: 0,
      tapY: 0,
      tapUntil: 0,
      lastMoveKind: 0, // 1 reto, 2 deslizando/contornando colisão
      lastVecX: 0, // direção unitária do último quadro (para detectar curvas do joystick)
      lastVecY: 0,
      char: '', // personagem local (só o Boneco de Neve empurra bomba congelada)
      lastBumpAt: 0, // último pedido de empurrão enviado ao servidor
      tp: 0, // epoch de teleporte (Salto Arcano): quando muda, adota a posição do servidor
      // Bombas previstas localmente (render, som e cooldown imediatos; o servidor
      // confirma ou recusa): [{ req, x, y, range, placedAt, explodeAt, state }]
      bombs: [],
      bombReq: 0,
    },
    remote: new Map(), // id → { x, y, walk, moving } suavização dos demais jogadores
    keys: [],
    touchPointers: new Map(),
    joy: { pointerId: null },
    soundOn: true,
    overlaySig: '',
    overlayKind: '',
    overlayDeadline: 0,
    lastCountSec: -1,
    lobbySig: '',
    hudSig: '',
    reqSig: '',
    roomsData: null,
    roomsTab: 'rooms',
    roomsTabPicked: false,
    roomsAt: 0,
    roomsLoading: false,
    roomsFetchId: 0,
    roomsTimer: null,
    roomsTick: null,
    roomCfg: { open: false, mode: 'edit', ...DEFAULT_SETTINGS },
    pendingCreate: null,
    particles: [],
    rings: [],
    floaters: [],
    boltFx: [], // v1.8: impactos do Raio da Arena Voltaica em animação (chegada 3 quadros + explosão)
    blinkGhosts: [], // vultos da Maga que ficam para trás no Salto Arcano
    // Revenante — Tiro Desintegrador: projéteis visíveis (âncora fixa por id),
    // clarões de disparo, impactos, alvos em desintegração e instante local
    // até quando a arma de cada jogador está em modo "atirando".
    revProjs: [],
    revMuzzles: [],
    revImpacts: [],
    revDisints: [],
    revFire: new Map(),
    shake: 0,
    themeMapId: '',
    // Mapas bloqueados: na v1.8.0 nenhum mapa fica bloqueado (Campos Gramados
    // foi liberado para todos). O /healthz ainda informa `lockedMapIds`; o
    // cliente continua respeitando a lista caso algum mapa volte a ser bloqueado.
    lockedMaps: {},
    // Personagens bloqueados ("Em breve") informados pelo /healthz.
    lockedChars: {},
    // Servidor rodando no Render (envs da plataforma -> `renderHost` no /healthz).
    // HOTFIX: mapas e personagens não ficam mais bloqueados no servidor
    // (Render) — `renderHost` permanece false e os modais abrem liberados.
    renderHost: false,
  };
  function isMapLocked(id) {
    return !!(S.lockedMaps && S.lockedMaps[id]);
  }
  function allowedMapId(id) {
    const clean = cleanMapId(id);
    return isMapLocked(clean) ? DEFAULT_MAP_ID : clean;
  }
  function isCharLocked(id) {
    return !!(S.lockedChars && S.lockedChars[id]);
  }
  // Mapa da sala: '' = nenhum mapa escolhido (sala recém-criada); ausente ou
  // inválido continua caindo no mapa padrão (allowedMapId).
  function cleanRoomMapId(raw) {
    if (raw === '' || raw === null) return '';
    return allowedMapId(raw);
  }

