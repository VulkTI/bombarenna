/* global WebSocket, AudioContext */
(() => {
  'use strict';

  // =========================================================================
  // Constantes
  // =========================================================================
  const TILE = 48;
  const COLS = 15;
  const ROWS = 13;
  const W = COLS * TILE;
  const H = ROWS * TILE;
  const FUSE_MS = 2200;
  const FLAME_MS = 480;
  const TARGET = 3;
  const T_WALL = 1;
  const T_BRICK = 2;
  const STEP_BASE = 145; // ms por casa no nível de velocidade 0 (o servidor manda o valor real)
  const TAP_GRACE_MS = 160; // janela para um toque rápido virar um passo
  const MOVE_SEND_MS = 50; // intervalo mínimo entre relatos de progresso do passo
  const DIR_DELTA = { 1: [0, -1], 2: [0, 1], 3: [-1, 0], 4: [1, 0] };

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // =========================================================================
  // Estado global do cliente
  // =========================================================================
  const S = {
    screen: 'menu',
    room: null, // { code, phase, hostId, target, players }
    you: null, // { id, host }
    session: null, // { code, pid, name }
    snap: null,
    snapAt: 0,
    lastRound: -1,
    inviteCode: '', // código do convite (?sala=XXXX) quando o menu está no modo convite
    eventSig: '',
    // Simulação local do jogador controlado neste cliente (movimento client-side).
    // seq é monotônico por sessão da página; o servidor devolve o último seq
    // processado em cada jogador do snapshot para reconciliação.
    local: {
      active: false,
      id: null,
      round: -1,
      cx: 0, cy: 0, nx: 0, ny: 0,
      prog: 0,
      stepMs: STEP_BASE,
      dir: 0,
      seq: 0,
      lastSendAt: 0,
      sentValid: false,
      sentCx: 0, sentCy: 0, sentNx: 0, sentNy: 0,
      tapDir: 0,
      tapUntil: 0,
    },
    keys: [],
    touchPointers: new Map(),
    soundOn: true,
    overlaySig: '',
    overlayKind: '',
    overlayDeadline: 0,
    lastCountSec: -1,
    lobbySig: '',
    hudSig: '',
    particles: [],
    rings: [],
    floaters: [],
    shake: 0,
  };

  // =========================================================================
  // Armazenamento local (tolerante a bloqueios do navegador)
  // =========================================================================
  function storeGet(k) {
    try {
      return window.localStorage.getItem(k);
    } catch (_) {
      return null;
    }
  }
  function storeSet(k, v) {
    try {
      window.localStorage.setItem(k, v);
    } catch (_) {
      /* ignora */
    }
  }
  function storeDel(k) {
    try {
      window.localStorage.removeItem(k);
    } catch (_) {
      /* ignora */
    }
  }

  function randomPid() {
    const bytes = new Uint8Array(10);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    let s = 'p';
    for (const b of bytes) s += (b % 36).toString(36);
    return s;
  }

  // =========================================================================
  // Som sintetizado (WebAudio, sem arquivos)
  // =========================================================================
  const Sound = {
    ctx: null,
    master: null,
    noiseBuf: null,

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.5;
        this.master.connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 0.8);
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        this.noiseBuf = buf;
      } catch (_) {
        this.ctx = null;
      }
    },

    resume() {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    },

    ac() {
      if (!S.soundOn) return null;
      this.init();
      if (!this.ctx) return null;
      this.resume();
      return this.ctx;
    },

    tone(freq, dur, type = 'sine', vol = 0.15, slideTo = null, delay = 0) {
      const ctx = this.ac();
      if (!ctx) return;
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.04);
    },

    noise(dur, vol = 0.3, fromFreq = 2000, toFreq = 200, q = 0.8, delay = 0) {
      const ctx = this.ac();
      if (!ctx || !this.noiseBuf) return;
      const t0 = ctx.currentTime + delay;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.Q.value = q;
      flt.frequency.setValueAtTime(fromFreq, t0);
      flt.frequency.exponentialRampToValueAtTime(Math.max(30, toFreq), t0 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(flt).connect(g).connect(this.master);
      src.start(t0);
      src.stop(t0 + dur + 0.04);
    },

    drop() {
      this.tone(250, 0.09, 'triangle', 0.24, 115);
      this.tone(540, 0.045, 'square', 0.05, 300);
    },
    boom() {
      this.noise(0.42, 0.5, 1800, 90, 0.7);
      this.tone(145, 0.4, 'sine', 0.42, 38);
      this.tone(72, 0.22, 'square', 0.1, 40, 0.02);
    },
    brick() {
      this.noise(0.09, 0.13, 2500, 600, 0.5);
    },
    pickup() {
      this.tone(660, 0.08, 'triangle', 0.16);
      this.tone(880, 0.08, 'triangle', 0.16, null, 0.07);
      this.tone(1320, 0.15, 'triangle', 0.16, null, 0.14);
    },
    die() {
      this.tone(370, 0.42, 'sawtooth', 0.14, 65);
      this.noise(0.25, 0.2, 900, 120, 0.6);
    },
    burn() {
      this.noise(0.12, 0.07, 1200, 300, 0.5);
    },
    roundWin() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, 0.16, 'triangle', 0.16, null, i * 0.1));
      this.tone(1318.5, 0.3, 'triangle', 0.13, null, 0.4);
    },
    roundLose() {
      [392, 329.63, 261.63].forEach((f, i) => this.tone(f, 0.22, 'sawtooth', 0.07, null, i * 0.13));
    },
    champion() {
      [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568, 2093].forEach((f, i) =>
        this.tone(f, 0.2, 'triangle', 0.17, null, i * 0.09)
      );
      this.noise(0.5, 0.08, 6000, 1500, 0.4, 0.1);
    },
    tick() {
      this.tone(740, 0.055, 'square', 0.055);
    },
    crack() {
      this.noise(0.16, 0.16, 1500, 240, 0.7);
      this.tone(210, 0.16, 'triangle', 0.12, 92);
    },
    seal() {
      this.noise(0.34, 0.3, 760, 70, 0.9);
      this.tone(108, 0.32, 'sine', 0.26, 42);
    },
  };

  let soundUnlocked = false;
  function soundUnlock() {
    Sound.init();
    Sound.resume();
    soundUnlocked = true;
  }

  // =========================================================================
  // Helpers de interface
  // =========================================================================
  let toastTimer = null;
  function toast(text, ms = 2800) {
    const el = $('toast');
    el.textContent = text;
    el.classList.remove('hidden');
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  // Ajusta a arena ao espaço que sobra de verdade na tela: mede a topbar e o
  // HUD (que podem quebrar em duas linhas conforme o nº de jogadores/tela) e
  // injeta o "--arena-chrome" usado no cálculo da largura/altura da arena.
  let arenaChrome = '';
  function fitArena() {
    if (S.screen !== 'game') return;
    const shell = document.querySelector('.arena-shell');
    const topbar = document.querySelector('.topbar');
    const gameTop = document.querySelector('.game-top');
    const screenEl = $('screen-game');
    if (!shell || !topbar || !gameTop || !screenEl) return;
    const gs = getComputedStyle(gameTop);
    const ss = getComputedStyle(screenEl);
    const used =
      topbar.offsetHeight +
      gameTop.offsetHeight +
      (parseFloat(gs.marginBottom) || 0) +
      (parseFloat(ss.paddingBottom) || 0) +
      4;
    const val = Math.max(60, Math.ceil(used)) + 'px';
    if (val === arenaChrome) return;
    arenaChrome = val;
    shell.style.setProperty('--arena-chrome', val);
  }

  function showScreen(name) {
    if (S.screen === name) return;
    S.screen = name;
    document.body.dataset.screen = name;
    for (const s of ['menu', 'lobby', 'game']) {
      $('screen-' + s).classList.toggle('active', s === name);
    }
    if (name === 'game') {
      const ae = document.activeElement;
      if (ae && typeof ae.blur === 'function') ae.blur();
      fitArena();
    }
    window.scrollTo(0, 0);
  }

  function setMenuMsg(text, info = false) {
    const el = $('menuMsg');
    el.textContent = text || '';
    el.classList.toggle('info', !!info);
  }

  function setMenuBusy(busy, text) {
    $('btnCreate').disabled = busy;
    $('btnJoin').disabled = busy;
    if (busy) setMenuMsg(text || 'Conectando…', true);
  }

  function setLobbyMsg(text, info = false) {
    const el = $('lobbyMsg');
    el.textContent = text || '';
    el.classList.toggle('info', !!info);
  }

  function setConnBanner(show, text) {
    const el = $('connBanner');
    el.classList.toggle('hidden', !show);
    if (show && text) el.textContent = text;
  }

  function clearRoomUrl() {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch (_) {
      /* ignora */
    }
  }

  // Modo convite do menu: aberto por ?sala=XXXX. Esconde o card de criar sala
  // e o campo de código (o código já veio no link), deixando só apelido + entrar.
  function enterInviteMode(code) {
    S.inviteCode = code;
    const menu = $('screen-menu');
    if (menu) menu.classList.add('invite-mode');
    if ($('inviteCodeBig')) $('inviteCodeBig').textContent = code;
    if ($('inputCode')) $('inputCode').value = code;
    if ($('joinBadge')) $('joinBadge').textContent = 'CONVITE RECEBIDO';
    if ($('joinTitle')) $('joinTitle').textContent = 'Entrar pelo convite';
    if ($('joinSub')) $('joinSub').textContent = 'Confirme seu apelido para entrar na sala do seu amigo.';
  }

  function exitInviteMode(opts) {
    const keepUrl = !!(opts && opts.keepUrl);
    S.inviteCode = '';
    const menu = $('screen-menu');
    if (menu) menu.classList.remove('invite-mode');
    if ($('inputCode')) $('inputCode').value = '';
    if ($('joinBadge')) $('joinBadge').textContent = 'ENTRAR';
    if ($('joinTitle')) $('joinTitle').textContent = 'Entrar em uma sala';
    if ($('joinSub')) $('joinSub').textContent = 'Recebeu um link ou código? Digite seu apelido e entre.';
    if (!keepUrl) clearRoomUrl();
  }

  function updateSoundBtn() {
    const btn = $('btnSound');
    btn.textContent = S.soundOn ? '🔊' : '🔇';
    btn.classList.toggle('muted', !S.soundOn);
    btn.title = S.soundOn ? 'Desligar sons' : 'Ligar sons';
  }

  function openHelp() {
    $('helpModal').classList.remove('hidden');
  }
  function closeHelp() {
    $('helpModal').classList.add('hidden');
  }

  async function copyInvite() {
    if (!S.room) return;
    const url = window.location.origin + window.location.pathname + '?sala=' + S.room.code;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch (_) {
      ok = false;
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch (_) {
        ok = false;
      }
      ta.remove();
    }
    if (ok) toast('Link copiado! Mande para os amigos 🎉', 2400);
    else toast('Copie o link: ' + url, 7000);
  }

  // =========================================================================
  // Rede: conexão, reconexão e mensagens
  // =========================================================================
  const Net = {
    ws: null,
    joined: false,
    pending: null, // payload de create/join vindo do menu
    attempts: 0,
    retryTimer: null,
    guard: null,
    wantOpen: false,
  };

  function wsUrl() {
    return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host;
  }

  function sendMsg(obj) {
    if (Net.ws && Net.ws.readyState === 1) {
      try {
        Net.ws.send(JSON.stringify(obj));
      } catch (_) {
        /* ignora */
      }
    }
  }

  function hardCloseSocket() {
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    const ws = Net.ws;
    Net.ws = null;
    Net.joined = false;
    if (ws) {
      try {
        ws.close();
      } catch (_) {
        /* ignora */
      }
    }
  }

  function resetRoomView() {
    S.snap = null;
    S.lastRound = -1;
    deactivateLocal();
    S.overlaySig = '';
    S.overlayKind = '';
    S.overlayDeadline = 0;
    S.lastCountSec = -1;
    S.lobbySig = '';
    S.hudSig = '';
    S.eventSig = '';
    S.particles.length = 0;
    S.rings.length = 0;
    S.floaters.length = 0;
    S.shake = 0;
    S.touchPointers.clear();
    S.keys.length = 0;
    hideOverlay();
    $('deadBanner').classList.add('hidden');
    $('waitBanner').classList.add('hidden');
  }

  function validName(raw) {
    return String(raw || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Jogador';
  }

  function submitCreate() {
    soundUnlock();
    const name = validName($('inputNameCreate').value);
    storeSet('bombarena_name', name);
    hardCloseSocket();
    S.session = null;
    Net.pending = { t: 'create', name, pid: randomPid() };
    Net.attempts = 0;
    Net.wantOpen = true;
    setMenuMsg('');
    openSocket();
  }

  function submitJoin() {
    soundUnlock();
    const name = validName($('inputNameJoin').value);
    const code = S.inviteCode || $('inputCode').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) {
      setMenuMsg('Digite o código de 4 caracteres da sala.');
      $('inputCode').focus();
      return;
    }
    storeSet('bombarena_name', name);
    hardCloseSocket();
    S.session = null;
    const pid = storeGet('bombarena_pid_' + code) || randomPid();
    Net.pending = { t: 'join', room: code, name, pid };
    Net.attempts = 0;
    Net.wantOpen = true;
    setMenuMsg('');
    openSocket();
  }

  function openSocket() {
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    if (Net.ws && Net.ws.readyState <= 1) return;

    Net.attempts += 1;
    const isRetry = Net.attempts > 1;

    if (Net.pending) {
      if (S.screen !== 'menu') showScreen('menu');
      setMenuBusy(true);
      if (Net.pending.t === 'create') {
        setMenuMsg(isRetry ? `Acordando o servidor… tentativa ${Net.attempts} (o 1º acesso ao plano grátis pode levar até 1 min)` : 'Criando sala…', true);
      } else {
        setMenuMsg(isRetry ? `Acordando o servidor… tentativa ${Net.attempts} (o 1º acesso ao plano grátis pode levar até 1 min)` : 'Entrando na sala…', true);
      }
    } else if (S.session) {
      setConnBanner(
        true,
        Net.attempts > 2
          ? 'Reconectando… o servidor gratuito pode estar acordando (até 1 min).'
          : 'Conexão perdida. Reconectando…'
      );
    }

    let ws;
    try {
      ws = new WebSocket(wsUrl());
    } catch (_) {
      scheduleReconnect();
      return;
    }
    Net.ws = ws;
    Net.joined = false;

    Net.guard = setTimeout(() => {
      if (Net.ws === ws && !Net.joined) {
        try {
          ws.close();
        } catch (_) {
          /* ignora */
        }
      }
    }, 9000);

    ws.onopen = () => {
      if (Net.ws !== ws) return;
      if (Net.pending) {
        try {
          ws.send(JSON.stringify(Net.pending));
        } catch (_) {
          /* ignora */
        }
      } else if (S.session) {
        try {
          ws.send(JSON.stringify({ t: 'join', room: S.session.code, name: S.session.name, pid: S.session.pid }));
        } catch (_) {
          /* ignora */
        }
      }
    };

    ws.onmessage = (ev) => {
      if (Net.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (msg.t === 'joined') {
        clearTimeout(Net.guard);
        Net.joined = true;
        Net.attempts = 0;
        Net.pending = null;
        setConnBanner(false);
        setMenuBusy(false);
        setMenuMsg('');
        handleJoined(msg);
        return;
      }
      if (msg.t === 'error') {
        handleServerError(msg);
        return;
      }
      onMessage(msg);
    };

    ws.onclose = () => {
      if (Net.ws !== ws) return;
      clearTimeout(Net.guard);
      Net.ws = null;
      Net.joined = false;
      if (Net.pending) {
        // Não conseguiu nem entrar: provavelmente servidor gratuito acordando.
        if (Net.attempts >= 20) {
          Net.pending = null;
          Net.wantOpen = false;
          setMenuBusy(false);
          setMenuMsg('Não foi possível conectar ao servidor. Tente novamente em alguns instantes.');
        } else {
          scheduleReconnect();
        }
      } else if (S.session) {
        scheduleReconnect();
      }
    };

    ws.onerror = () => {};
  }

  function scheduleReconnect() {
    clearTimeout(Net.retryTimer);
    if (!Net.wantOpen) return;
    const delay = Net.pending ? 1200 : Math.min(3500, 700 + Net.attempts * 400);
    Net.retryTimer = setTimeout(() => {
      if (Net.wantOpen) openSocket();
    }, delay);
  }

  function handleServerError(msg) {
    const text = msg.msg || 'Algo deu errado.';
    const fatal = msg.code === 'NO_ROOM' || msg.code === 'FULL' || !!Net.pending || !Net.joined;
    if (!fatal) {
      toast(text);
      return;
    }
    Net.pending = null;
    Net.wantOpen = false;
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    const ws = Net.ws;
    Net.ws = null;
    Net.joined = false;
    if (ws) {
      try {
        ws.close();
      } catch (_) {
        /* ignora */
      }
    }
    S.session = null;
    S.room = null;
    S.you = null;
    resetRoomView();
    setConnBanner(false);
    setMenuBusy(false);
    exitInviteMode({ keepUrl: true });
    clearRoomUrl();
    showScreen('menu');
    setMenuMsg(text);
  }

  function handleJoined(msg) {
    const prevCode = S.room && S.room.code;
    deactivateLocal();
    S.you = { id: msg.you.id, host: !!msg.you.host };
    S.room = {
      code: msg.code,
      phase: msg.phase,
      hostId: msg.hostId,
      target: msg.target || TARGET,
      players: msg.players || [],
    };
    const me = S.room.players.find((p) => p.id === msg.you.id);
    const name = me ? me.name : storeGet('bombarena_name') || 'Jogador';
    S.session = { code: msg.code, pid: msg.you.id, name };
    Net.wantOpen = true;
    storeSet('bombarena_pid_' + msg.code, msg.you.id);
    storeSet('bombarena_name', name);
    try {
      window.history.replaceState(null, '', window.location.pathname + '?sala=' + msg.code);
    } catch (_) {
      /* ignora */
    }
    if (prevCode !== msg.code) resetRoomView();

    if (msg.phase === 'lobby') {
      S.snap = null;
      hideOverlay();
      showScreen('lobby');
      renderLobby();
    } else {
      // entrou com partida em andamento (ou reconectou): o estado chega em seguida
      showScreen('game');
      resetRoomViewKeepSnap();
      if (!S.snap) renderRoomHud();
    }
  }

  // Ao reconectar no meio de uma partida mantemos o último snapshot na tela até o novo chegar.
  function resetRoomViewKeepSnap() {
    if (!S.snap) return;
    S.overlaySig = '';
  }

  function handleRoom(msg) {
    if (!S.room || msg.code !== S.room.code) return;
    S.room = {
      code: msg.code,
      phase: msg.phase,
      hostId: msg.hostId,
      target: msg.target || TARGET,
      players: msg.players || [],
    };
    if (S.you) S.you.host = msg.hostId === S.you.id;

    if (msg.phase === 'lobby') {
      if (S.screen !== 'lobby') {
        resetRoomView();
        showScreen('lobby');
      }
      S.snap = null;
      renderLobby();
      return;
    }
    if (S.screen === 'lobby') {
      showScreen('game');
      if (!S.snap) renderRoomHud();
    } else if (S.screen === 'game' && S.snap) {
      renderHud(S.snap);
    }
  }

  function handleState(snap) {
    const now = performance.now();
    S.snap = snap;
    S.snapAt = now;
    if (S.room) S.room.phase = snap.phase;
    if (S.screen !== 'game') showScreen('game');

    if (S.lastRound !== snap.round) {
      S.lastRound = snap.round;
      S.particles.length = 0;
      S.rings.length = 0;
      S.floaters.length = 0;
      S.shake = 0;
    }

    syncLocal(snap);
    processFx(snap, now);
    renderHud(snap);
    fitArena();
    renderOverlay(snap);
    updateEventBadge(now);
  }

  function onMessage(msg) {
    if (msg.t === 'room') handleRoom(msg);
    else if (msg.t === 'state') handleState(msg);
    else if (msg.t === 'error') handleServerError(msg);
  }

  function leaveRoom() {
    if (S.session) storeDel('bombarena_pid_' + S.session.code);
    if (Net.ws && Net.ws.readyState === 1) {
      try {
        Net.ws.send(JSON.stringify({ t: 'leave' }));
      } catch (_) {
        /* ignora */
      }
    }
    const ws = Net.ws;
    Net.wantOpen = false;
    Net.pending = null;
    Net.joined = false;
    Net.ws = null;
    clearTimeout(Net.retryTimer);
    clearTimeout(Net.guard);
    if (ws) {
      setTimeout(() => {
        try {
          ws.close();
        } catch (_) {
          /* ignora */
        }
      }, 80);
    }
    S.session = null;
    S.room = null;
    S.you = null;
    resetRoomView();
    resetLobbyView();
    setConnBanner(false);
    setMenuBusy(false);
    exitInviteMode({ keepUrl: true });
    setMenuMsg('');
    clearRoomUrl();
    showScreen('menu');
  }

  function tryAutoJoin() {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get('sala') || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(raw)) return false;
    const pid = storeGet('bombarena_pid_' + raw);
    const name = storeGet('bombarena_name');
    if (pid && name) {
      Net.pending = { t: 'join', room: raw, name, pid };
      Net.attempts = 0;
      Net.wantOpen = true;
      openSocket();
      return true;
    }
    return false;
  }

  // =========================================================================
  // Lobby
  // =========================================================================
  function resetLobbyView() {
    S.lobbySig = '';
    $('lobbySlots').innerHTML = '';
    $('lobbyCode').textContent = '----';
    setLobbyMsg('');
  }

  function renderLobby() {
    const room = S.room;
    const you = S.you;
    if (!room || !you) return;
    const players = [...room.players].sort((a, b) => a.slot - b.slot);
    const sig = JSON.stringify([
      room.code,
      room.phase,
      room.hostId,
      you.id,
      players.map((p) => [p.id, p.name, p.slot, p.isBot, p.connected]),
    ]);
    if (sig === S.lobbySig) return;
    S.lobbySig = sig;

    $('lobbyCode').textContent = room.code;
    const isHost = room.hostId === you.id;
    const bySlot = new Map(players.map((p) => [p.slot, p]));
    let html = '';
    for (let slot = 0; slot < 4; slot++) {
      const p = bySlot.get(slot);
      if (!p) {
        html += '<div class="slot empty"><span class="plus">+</span> Vaga livre</div>';
        continue;
      }
      const tags = [];
      if (p.id === room.hostId) tags.push('<span class="tag host">👑 Anfitrião</span>');
      if (p.id === you.id) tags.push('<span class="tag you">Você</span>');
      if (p.isBot) tags.push('<span class="tag bot">🤖 Bot</span>');
      if (!p.connected) tags.push('<span class="tag off">Desconectado</span>');
      const initial = p.isBot ? '🤖' : esc((p.name || '?').trim().charAt(0).toUpperCase() || '?');
      const removeBtn =
        isHost && p.isBot
          ? `<button class="slot-remove" type="button" data-remove="${esc(p.id)}" title="Remover bot" aria-label="Remover ${esc(p.name)}">✕</button>`
          : '';
      html += `<div class="slot filled ${p.connected ? '' : 'offline'}" style="--c:${esc(p.color)}">
        <div class="avatar" aria-hidden="true">${initial}</div>
        <div class="slot-info"><div class="slot-name">${esc(p.name)}</div><div class="slot-tags">${tags.join('')}</div></div>
        ${removeBtn}
      </div>`;
    }
    $('lobbySlots').innerHTML = html;

    const n = players.length;
    const addBotBtn = $('btnAddBot');
    const startBtn = $('btnStart');
    if (isHost) {
      addBotBtn.classList.remove('hidden');
      addBotBtn.disabled = n >= 4;
      addBotBtn.textContent = n >= 4 ? '🤖 Sala cheia (4/4)' : `🤖 Adicionar bot (${n}/4)`;
      startBtn.classList.remove('hidden');
      startBtn.disabled = n < 2;
      startBtn.textContent = n < 2 ? '⏳ Aguardando mais um jogador…' : '▶ Iniciar partida';
      if (n < 2) setLobbyMsg('Compartilhe o link ou adicione um bot para jogar sozinho.', true);
      else if (n >= 4) setLobbyMsg('Sala cheia! Tudo pronto para começar.', true);
      else setLobbyMsg('');
    } else {
      addBotBtn.classList.add('hidden');
      startBtn.classList.add('hidden');
      const host = players.find((p) => p.id === room.hostId);
      setLobbyMsg(
        host ? `Aguardando ${host.name} (anfitrião) iniciar a partida…` : 'Aguardando o anfitrião iniciar a partida…',
        true
      );
    }
  }

  // =========================================================================
  // HUD da partida
  // =========================================================================
  function chipHtml(p, opts) {
    const you = S.you;
    const me = you && p.id === you.id;
    const hostId = opts.hostId;
    const cls = ['chip'];
    if (me) cls.push('me');
    if (opts.out) cls.push('out');
    if (!p.conn && p.conn !== undefined) cls.push('off');
    const name = (p.id === hostId ? '👑 ' : '') + esc(p.name);
    const tag = p.bot ? '<em>bot</em>' : '';
    const target = opts.target || TARGET;
    const pips = Array.from({ length: target }, (_, i) => `<i class="${i < p.score ? 'on' : ''}"></i>`).join('');
    const title = `${p.name}${me ? ' (você)' : ''} — ${p.score} de ${target} vitórias`;
    return `<div class="${cls.join(' ')}" style="--c:${esc(p.color)}" title="${esc(title)}">
      <span class="dot"></span><span class="chip-name">${name}</span>${tag}<span class="pips" aria-label="${p.score} de ${target} vitórias">${pips}</span>
    </div>`;
  }

  function renderRoomHud() {
    if (!S.room) return;
    const players = [...S.room.players].sort((a, b) => a.slot - b.slot);
    $('scoreStrip').innerHTML = players
      .map((p) => chipHtml({ ...p, conn: p.connected }, { hostId: S.room.hostId, target: S.room.target }))
      .join('');
    $('roundLabel').textContent = 'Preparando…';
  }

  function renderHud(snap) {
    const hostId = S.room && S.room.hostId;
    const sig =
      snap.players.map((p) => [p.id, p.name, p.score, p.alive, p.inRound, p.conn, p.bot, p.color].join(':')).join('|') +
      '|' +
      [snap.phase, snap.round, snap.target, hostId, S.you && S.you.id].join(':');
    if (sig !== S.hudSig) {
      S.hudSig = sig;
      const target = snap.target || TARGET;
      $('scoreStrip').innerHTML = snap.players
        .map((p) => chipHtml(p, { hostId, target, out: snap.phase === 'playing' && p.inRound && !p.alive }))
        .join('');
      $('roundLabel').textContent =
        snap.phase === 'matchEnd' ? 'Fim de jogo' : snap.phase === 'roundEnd' ? 'Fim da rodada' : `Rodada ${snap.round}`;
    }
    const me = S.you && snap.players.find((p) => p.id === S.you.id);
    const dead = snap.phase === 'playing' && me && me.inRound && !me.alive;
    const waiting = snap.phase === 'playing' && me && !me.inRound;
    $('deadBanner').classList.toggle('hidden', !dead);
    $('waitBanner').classList.toggle('hidden', !waiting);
  }

  // =========================================================================
  // Overlay de fim de rodada / partida
  // =========================================================================
  function hideOverlay() {
    const ov = $('overlay');
    if (ov.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    ov.classList.add('hidden');
    S.overlayKind = '';
  }

  function renderOverlay(snap) {
    const ov = $('overlay');
    if (snap.phase === 'playing') {
      if (!ov.classList.contains('hidden')) hideOverlay();
      S.overlaySig = '';
      return;
    }
    const you = S.you;
    const target = snap.target || TARGET;
    const host = !!(you && S.room && S.room.hostId === you.id);
    const winner = snap.winnerId ? snap.players.find((p) => p.id === snap.winnerId) : null;
    const champion = snap.championId ? snap.players.find((p) => p.id === snap.championId) : null;
    const me = you && snap.players.find((p) => p.id === you.id);
    const scoresSig = snap.players.map((p) => p.id + ':' + p.score + ':' + p.conn).join(',');
    const sig = [snap.phase, snap.round, snap.winnerId, snap.championId, host, target, S.room && S.room.hostId, scoresSig].join('|');
    if (sig === S.overlaySig && !ov.classList.contains('hidden')) return;
    S.overlaySig = sig;
    S.overlayKind = snap.phase;

    let emoji = '🏆';
    let title = '';
    let sub = '';
    if (snap.phase === 'roundEnd') {
      if (!winner) {
        emoji = '🤝';
        title = 'Empate!';
        sub = 'Ninguém sobreviveu a essa rodada.';
      } else if (you && winner.id === you.id) {
        emoji = '🏆';
        title = 'Você venceu a rodada!';
      } else {
        emoji = '💥';
        title = `${winner.name} venceu a rodada`;
      }
      S.overlayDeadline = performance.now() + (snap.nextIn != null ? snap.nextIn : 0);
      S.lastCountSec = -1;
    } else {
      if (champion && you && champion.id === you.id) {
        emoji = '👑';
        title = 'Você é o campeão!';
      } else {
        emoji = '🏆';
        title = `${champion ? champion.name : 'Alguém'} é o${champion && champion.name.endsWith('a') ? ' campeã' : ' campeão'}!`;
      }
      if (host) sub = 'Escolha “Jogar de novo” para a revanche ou volte ao lobby.';
      else if (me && me.inRound === false) sub = 'Você entra na próxima partida. Aguardando o anfitrião…';
      else sub = 'Aguardando o anfitrião iniciar a revanche…';
      S.overlayDeadline = 0;
    }

    $('ovEmoji').textContent = emoji;
    $('ovTitle').textContent = title;
    $('ovSub').textContent = sub;

    const sorted = [...snap.players].sort((a, b) => b.score - a.score || a.slot - b.slot);
    $('ovScores').innerHTML = sorted
      .map((p) => {
        const isWin =
          (snap.phase === 'roundEnd' && p.id === snap.winnerId) ||
          (snap.phase === 'matchEnd' && p.id === snap.championId);
        const isMe = you && p.id === you.id;
        return `<div class="ov-row ${isWin ? 'win' : ''}" style="--c:${esc(p.color)}">
          <span class="dot"></span>
          <span class="ov-name">${esc(p.name)}${isMe ? ' (você)' : ''}${p.bot ? ' 🤖' : ''}</span>
          <span class="ov-pts">${isWin ? '👑 ' : ''}${p.score} ${p.score === 1 ? 'vitória' : 'vitórias'}</span>
        </div>`;
      })
      .join('');

    const btnRematch = $('btnRematch');
    const btnBack = $('btnBackLobby');
    if (snap.phase === 'matchEnd') {
      btnRematch.classList.toggle('hidden', !host);
      btnRematch.disabled = false;
      btnRematch.textContent = '🔁 Jogar de novo';
      btnBack.classList.remove('hidden');
      btnBack.textContent = host ? 'Voltar ao lobby' : 'Sair da sala';
    } else {
      btnRematch.classList.add('hidden');
      btnBack.classList.add('hidden');
    }
    ov.classList.remove('hidden');
    updateOverlayCountdown();
  }

  // Aviso dos eventos da arena: contagem para as paredes sumirem e para a
  // arena começar a fechar até 5x5 (usa o relógio local para descer suave).
  function updateEventBadge(now) {
    const badge = $('eventBadge');
    if (!badge) return;
    const snap = S.snap;
    const ev = snap && snap.phase === 'playing' && S.screen === 'game' ? snap.event : null;
    if (!ev) {
      if (S.eventSig !== '') {
        S.eventSig = '';
        badge.classList.add('hidden');
      }
      return;
    }
    const elapsed = Math.max(0, now - S.snapAt);
    const wallMs = ev.wallIn != null ? Math.max(0, ev.wallIn - elapsed) : null;
    const shrinkMs = ev.shrinkIn != null ? Math.max(0, ev.shrinkIn - elapsed) : null;
    const sec = (ms) => Math.ceil(ms / 1000);
    let text;
    let warn = false;
    if (ev.done) {
      text = `Arena fechada ${ev.w}×${ev.h}`;
    } else if (ev.shrinking) {
      text = `Arena ${ev.w}×${ev.h} · fecha em ${sec(shrinkMs || 0)}s`;
      warn = (shrinkMs || 0) <= 3000;
    } else {
      const wallTxt = wallMs == null ? 'Paredes abertas' : `Parede em ${sec(wallMs)}s`;
      const shrinkTxt = shrinkMs == null ? '' : ` · Arena em ${sec(shrinkMs)}s`;
      text = `🧱 ${wallTxt}${shrinkTxt}`;
      warn = (shrinkMs || 0) <= 5000;
    }
    const sig = text + (warn ? '|w' : '');
    if (sig === S.eventSig) return;
    S.eventSig = sig;
    badge.classList.remove('hidden');
    badge.classList.toggle('warn', warn);
    $('eventText').textContent = text;
    badge.title =
      'Eventos da arena: após um tempo as paredes fixas somem e depois a arena fecha até 5×5. ' +
      'Quem for pego pela parede é esmagado.';
  }

  function updateOverlayCountdown() {
    if (S.overlayKind !== 'roundEnd' || S.screen !== 'game') return;
    const ms = Math.max(0, S.overlayDeadline - performance.now());
    const sec = Math.max(0, Math.ceil(ms / 1000));
    if (S.lastCountSec === sec) return;
    S.lastCountSec = sec;
    const sub = $('ovSub');
    const text = sec <= 0 ? 'Começando a próxima rodada…' : `Próxima rodada em ${sec}s`;
    if (sub.textContent !== text) sub.textContent = text;
    if (sec > 0 && sec <= 3) Sound.tick();
  }

  // =========================================================================
  // Entrada: teclado + toque
  // =========================================================================
  const KEY_DIR = {
    ArrowUp: 1, KeyW: 1,
    ArrowDown: 2, KeyS: 2,
    ArrowLeft: 3, KeyA: 3,
    ArrowRight: 4, KeyD: 4,
  };
  const BOMB_KEYS = new Set(['Space', 'Enter', 'NumpadEnter', 'KeyE']);

  function heldDir() {
    let td = 0;
    for (const d of S.touchPointers.values()) td = d;
    if (td) return td;
    for (let i = S.keys.length - 1; i >= 0; i--) {
      const d = KEY_DIR[S.keys[i]];
      if (d) return d;
    }
    return 0;
  }

  // Toque curto (tecla/botão pressionado e solto entre dois quadros): garante um passo.
  function rememberTap(d) {
    if (!d) return;
    S.local.tapDir = d;
    S.local.tapUntil = performance.now() + TAP_GRACE_MS;
  }

  function sendBomb() {
    if (S.screen !== 'game' || !S.snap || S.snap.phase !== 'playing') return;
    sendLocalMove(true); // o servidor decide a casa da bomba com o progresso mais recente
    sendMsg({ t: 'bomb' });
  }

  function releaseAllInputs() {
    S.keys.length = 0;
    S.touchPointers.clear();
    S.local.tapDir = 0;
    S.local.tapUntil = 0;
    document.querySelectorAll('.dpad-btn.pressed, .bomb-btn.pressed').forEach((b) => b.classList.remove('pressed'));
  }

  // =========================================================================
  // Movimento client-side do jogador local
  // O cliente simula os passos a 60 fps (timing, colisão com mapa/bombas) e
  // envia o estado ao servidor, que valida e distribui aos demais jogadores.
  // =========================================================================
  function deactivateLocal() {
    const L = S.local;
    L.active = false;
    L.id = null;
    L.round = -1;
    L.prog = 0;
    L.sentValid = false;
    L.tapDir = 0;
    L.tapUntil = 0;
  }

  function adoptLocal(me, round) {
    const L = S.local;
    L.active = true;
    L.id = me.id;
    L.round = round;
    L.cx = me.cx;
    L.cy = me.cy;
    L.nx = me.nx;
    L.ny = me.ny;
    L.prog = me.prog || 0;
    L.stepMs = me.step || STEP_BASE;
    L.dir = me.dir || 0;
    L.sentValid = true;
    L.sentCx = L.cx;
    L.sentCy = L.cy;
    L.sentNx = L.nx;
    L.sentNy = L.ny;
    L.tapDir = 0;
    L.tapUntil = 0;
  }

  // Reconcilia a simulação local com o snapshot do servidor.
  function syncLocal(snap) {
    const L = S.local;
    const me = S.you ? snap.players.find((p) => p.id === S.you.id) : null;
    if (!me || snap.phase !== 'playing' || !me.inRound || !me.alive) {
      if (L.active) deactivateLocal();
      return;
    }
    if (!L.active || L.id !== me.id || L.round !== snap.round) {
      adoptLocal(me, snap.round);
      return;
    }
    // Ganho de velocidade vindo do servidor: mantém a fração do passo atual.
    if (me.step && me.step !== L.stepMs) {
      const ratio = me.step / (L.stepMs || me.step);
      L.prog = Math.max(0, Math.min(me.step - 1, L.prog * ratio));
      L.stepMs = me.step;
    }
    // Só reconcilia posição quando o servidor já processou tudo que enviamos.
    if ((me.seq || 0) >= L.seq) {
      const same =
        L.sentValid && L.sentCx === me.cx && L.sentCy === me.cy && L.sentNx === me.nx && L.sentNy === me.ny;
      if (!same) {
        // O servidor recusou/corrigiu (parede, tijolo, bomba...): volta à posição dele.
        L.cx = me.cx;
        L.cy = me.cy;
        L.nx = me.nx;
        L.ny = me.ny;
        L.prog = me.prog || 0;
        if (me.dir) L.dir = me.dir;
        L.sentValid = true;
        L.sentCx = L.cx;
        L.sentCy = L.cy;
        L.sentNx = L.nx;
        L.sentNy = L.ny;
      }
    }
  }

  // Tenta iniciar um passo para a direção d a partir da casa atual local.
  function localStep(snap, L, d) {
    const delta = DIR_DELTA[d];
    if (!delta) return false;
    const tx = L.cx + delta[0];
    const ty = L.cy + delta[1];
    if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return false;
    if (snap.map.charCodeAt(ty * COLS + tx) !== 48) return false; // '0' = casa livre
    for (let i = 0; i < snap.bombs.length; i++) {
      const b = snap.bombs[i];
      if (b.x === tx && b.y === ty) return false;
    }
    L.nx = tx;
    L.ny = ty;
    L.prog = 0;
    L.dir = d;
    return true;
  }

  // Avança a simulação local um quadro (dtMs em milissegundos).
  function updateLocalMovement(dtMs, snap, now) {
    const L = S.local;
    if (!L.active || S.screen !== 'game' || !snap || snap.phase !== 'playing') return;
    const moving = L.nx !== L.cx || L.ny !== L.cy;
    let held = heldDir();
    if (held) {
      // Segurando: movimento contínuo; o buffer de toque não é necessário.
      L.tapDir = 0;
      L.tapUntil = 0;
    }
    if (moving) {
      L.prog += dtMs;
      if (L.prog < L.stepMs) return;
      const overflow = L.prog - L.stepMs;
      L.cx = L.nx;
      L.cy = L.ny; // chegou ao alvo
      L.prog = 0;
      held = heldDir();
      if (held) {
        L.tapDir = 0;
        L.tapUntil = 0;
      }
      const d = held || (L.tapDir && now <= L.tapUntil ? L.tapDir : 0);
      if (!d) {
        L.tapDir = 0;
        L.tapUntil = 0;
        return;
      }
      if (localStep(snap, L, d)) {
        L.prog = Math.max(0, Math.min(overflow, L.stepMs - 1));
        if (!held) {
          L.tapDir = 0;
          L.tapUntil = 0;
        }
      } else if (!held) {
        L.tapDir = 0;
        L.tapUntil = 0;
      }
      return;
    }
    if (!held && !(L.tapDir && now <= L.tapUntil)) {
      L.tapDir = 0;
      L.tapUntil = 0;
      return;
    }
    const d = held || L.tapDir;
    if (localStep(snap, L, d)) {
      if (!held) {
        L.tapDir = 0;
        L.tapUntil = 0;
      }
    } else if (!held) {
      // Toque rápido bloqueado (parede/bomba): consome para não repetir.
      L.tapDir = 0;
      L.tapUntil = 0;
    }
  }

  // Envia o estado local ao servidor: imediato quando muda de casa/alvo e a
  // cada ~50 ms durante o passo (para os outros clientes interpolarem).
  function sendLocalMove(force) {
    const L = S.local;
    if (!L.active) return;
    if (!Net.ws || Net.ws.readyState !== 1) return;
    const now = performance.now();
    const moving = L.nx !== L.cx || L.ny !== L.cy;
    const cellsChanged =
      !L.sentValid || L.cx !== L.sentCx || L.cy !== L.sentCy || L.nx !== L.sentNx || L.ny !== L.sentNy;
    if (!force && !cellsChanged && (!moving || now - L.lastSendAt < MOVE_SEND_MS)) return;
    L.seq += 1;
    L.sentValid = true;
    L.sentCx = L.cx;
    L.sentCy = L.cy;
    L.sentNx = L.nx;
    L.sentNy = L.ny;
    L.lastSendAt = now;
    sendMsg({
      t: 'move',
      seq: L.seq,
      cx: L.cx,
      cy: L.cy,
      nx: L.nx,
      ny: L.ny,
      prog: Math.round(L.prog),
      dir: L.dir,
    });
  }

  // =========================================================================
  // Efeitos visuais (partículas, anéis, textos flutuantes)
  // =========================================================================
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return [255, 255, 255];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function addParticles(n, x, y, colors, o) {
    const spread = o.spread != null ? o.spread : Math.PI * 2;
    const speedMin = o.speedMin != null ? o.speedMin : 40;
    const speedMax = o.speedMax != null ? o.speedMax : 160;
    const lifeMin = o.lifeMin != null ? o.lifeMin : 0.35;
    const lifeMax = o.lifeMax != null ? o.lifeMax : 0.7;
    const sizeMin = o.sizeMin != null ? o.sizeMin : 3;
    const sizeMax = o.sizeMax != null ? o.sizeMax : 6;
    const jitter = o.jitter != null ? o.jitter : 8;
    for (let i = 0; i < n; i++) {
      const a = o.angle != null ? o.angle + (Math.random() - 0.5) * spread : Math.random() * Math.PI * 2;
      const sp = speedMin + Math.random() * (speedMax - speedMin);
      S.particles.push({
        x: x + (Math.random() - 0.5) * jitter,
        y: y + (Math.random() - 0.5) * jitter,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - (o.up || 0),
        g: o.gravity != null ? o.gravity : 520,
        life: 0,
        maxLife: lifeMin + Math.random() * (lifeMax - lifeMin),
        size: sizeMin + Math.random() * (sizeMax - sizeMin),
        color: colors[Math.floor(Math.random() * colors.length)],
        shape: o.shape || 'rect',
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 14,
      });
    }
  }

  function processFx(snap, now) {
    const fx = snap.fx;
    if (!fx || !fx.length) return;
    let booms = 0;
    let bricks = 0;
    for (const f of fx) {
      const cx = (f.x + 0.5) * TILE;
      const cy = (f.y + 0.5) * TILE;
      if (f.k === 'boom') {
        if (booms++ < 3) Sound.boom();
        S.shake = Math.max(S.shake, 7);
        S.rings.push({
          x: cx, y: cy, r: 10, maxR: TILE * (1.35 + (f.range || 1) * 0.5),
          life: 0, maxLife: 0.34, color: '255, 196, 92', width: 7,
        });
        addParticles(12, cx, cy, ['rgb(255, 226, 150)', 'rgb(255, 165, 60)', 'rgb(255, 110, 40)'], {
          shape: 'spark', speedMin: 140, speedMax: 340, gravity: 180, lifeMin: 0.2, lifeMax: 0.45, sizeMin: 3, sizeMax: 5,
        });
      } else if (f.k === 'brick') {
        if (bricks++ < 5) Sound.brick();
        addParticles(10, cx, cy, ['#d67a48', '#b65a2f', '#8f3f1d', '#f0a36b'], {
          speedMin: 60, speedMax: 210, up: 120, gravity: 900, lifeMin: 0.4, lifeMax: 0.8, sizeMin: 4, sizeMax: 8, jitter: 22,
        });
      } else if (f.k === 'pickup') {
        Sound.pickup();
        const rgb = f.kind === 'f' ? '255, 150, 80' : f.kind === 'b' ? '255, 209, 102' : '96, 190, 255';
        S.rings.push({ x: cx, y: cy, r: 10, maxR: TILE * 0.95, life: 0, maxLife: 0.42, color: rgb, width: 4 });
        const label = f.kind === 'f' ? '+ ALCANCE' : f.kind === 'b' ? '+ BOMBA' : '+ VELOCIDADE';
        S.floaters.push({ x: cx, y: cy - 12, text: label, color: `rgb(${rgb})`, life: 0, maxLife: 0.95 });
        addParticles(8, cx, cy, [`rgb(${rgb})`, '#ffffff'], {
          shape: 'circle', speedMin: 30, speedMax: 110, gravity: -60, lifeMin: 0.3, lifeMax: 0.6, sizeMin: 2.5, sizeMax: 5,
        });
      } else if (f.k === 'die') {
        Sound.die();
        const rgb = hexToRgb(f.color || '#ffffff').join(', ');
        const dieCols =
          f.cause === 'wall'
            ? ['#9bb4d8', '#6f86aa', '#d6e2f5', `rgb(${rgb})`]
            : [`rgb(${rgb})`, `rgba(${rgb}, 0.8)`, '#ffffff'];
        addParticles(24, cx, cy, dieCols, {
          speedMin: 50, speedMax: 240, up: 90, gravity: 520, lifeMin: 0.45, lifeMax: 0.9, sizeMin: 3, sizeMax: 6, jitter: 12,
        });
        S.rings.push({ x: cx, y: cy, r: 10, maxR: TILE * 1.15, life: 0, maxLife: 0.45, color: rgb, width: 5 });
        S.shake = Math.max(S.shake, 4.5);
      } else if (f.k === 'unwall') {
        Sound.crack();
        S.rings.push({ x: cx, y: cy, r: 8, maxR: TILE * 1.05, life: 0, maxLife: 0.42, color: '170, 200, 255', width: 3 });
        addParticles(12, cx, cy, ['#9bb4d8', '#6f86aa', '#d6e2f5'], {
          speedMin: 40, speedMax: 160, up: 90, gravity: 620, lifeMin: 0.4, lifeMax: 0.75, sizeMin: 3, sizeMax: 6, jitter: 26,
        });
      } else if (f.k === 'shrink') {
        Sound.seal();
        S.shake = Math.max(S.shake, 3);
        const cells = f.cells || [];
        for (let i = 0; i < cells.length; i++) {
          const sx = (cells[i][0] + 0.5) * TILE;
          const sy = (cells[i][1] + 0.5) * TILE;
          addParticles(4, sx, sy, ['#8ea6cc', '#5f7396', '#d7e2f5'], {
            speedMin: 25, speedMax: 120, up: 60, gravity: 700, lifeMin: 0.35, lifeMax: 0.65, sizeMin: 3, sizeMax: 6, jitter: 30,
          });
        }
      } else if (f.k === 'burn') {
        Sound.burn();
        addParticles(6, cx, cy, ['rgba(130, 140, 160, 0.8)', 'rgba(85, 95, 115, 0.7)'], {
          shape: 'circle', speedMin: 15, speedMax: 50, up: 40, gravity: -70, lifeMin: 0.35, lifeMax: 0.6, sizeMin: 4, sizeMax: 8,
        });
      } else if (f.k === 'drop') {
        Sound.drop();
        S.rings.push({ x: cx, y: cy + 10, r: 6, maxR: 20, life: 0, maxLife: 0.22, color: '200, 210, 235', width: 2.5 });
      } else if (f.k === 'roundEnd') {
        if (snap.phase === 'matchEnd') Sound.champion();
        else if (f.winnerId && S.you && f.winnerId === S.you.id) Sound.roundWin();
        else Sound.roundLose();
      }
    }
  }

  function updateFx(dt) {
    for (let i = S.particles.length - 1; i >= 0; i--) {
      const p = S.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        S.particles.splice(i, 1);
        continue;
      }
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    for (let i = S.rings.length - 1; i >= 0; i--) {
      S.rings[i].life += dt;
      if (S.rings[i].life >= S.rings[i].maxLife) S.rings.splice(i, 1);
    }
    for (let i = S.floaters.length - 1; i >= 0; i--) {
      S.floaters[i].life += dt;
      if (S.floaters[i].life >= S.floaters[i].maxLife) S.floaters.splice(i, 1);
    }
    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 28);
  }

  // =========================================================================
  // Canvas e desenho
  // =========================================================================
  const canvas = $('arena');
  const ctx = canvas.getContext('2d');
  let dpr = 1;
  let bgCanvas = null;

  function rr(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function hash2(x, y) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function buildBackground() {
    bgCanvas = document.createElement('canvas');
    bgCanvas.width = Math.round(W * dpr);
    bgCanvas.height = Math.round(H * dpr);
    const b = bgCanvas.getContext('2d');
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = b.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#16273f');
    g.addColorStop(0.5, '#101d32');
    g.addColorStop(1, '#0c1526');
    b.fillStyle = g;
    b.fillRect(0, 0, W, H);

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const px = x * TILE;
        const py = y * TILE;
        b.fillStyle = (x + y) % 2 === 0 ? 'rgba(255, 255, 255, 0.024)' : 'rgba(0, 0, 0, 0.075)';
        b.fillRect(px, py, TILE, TILE);
        const h = hash2(x, y);
        b.fillStyle = 'rgba(160, 205, 255, 0.06)';
        b.fillRect(px + 6 + h * 28, py + 8 + hash2(x + 3, y + 5) * 28, 3, 3);
        b.fillStyle = 'rgba(0, 0, 0, 0.17)';
        b.fillRect(px + 26 - h * 18, py + 28 + hash2(x + 7, y + 2) * 10, 2.5, 2.5);
        b.fillStyle = 'rgba(255, 220, 170, 0.04)';
        b.fillRect(px + 32 + h * 8, py + 10 + hash2(x + 1, y + 9) * 24, 2, 2);
      }
    }

    b.strokeStyle = 'rgba(255, 255, 255, 0.028)';
    b.lineWidth = 1;
    b.beginPath();
    for (let x = 1; x < COLS; x++) {
      b.moveTo(x * TILE + 0.5, 0);
      b.lineTo(x * TILE + 0.5, H);
    }
    for (let y = 1; y < ROWS; y++) {
      b.moveTo(0, y * TILE + 0.5);
      b.lineTo(W, y * TILE + 0.5);
    }
    b.stroke();

    const v = b.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.9);
    v.addColorStop(0, 'rgba(0, 0, 0, 0)');
    v.addColorStop(1, 'rgba(0, 0, 0, 0.34)');
    b.fillStyle = v;
    b.fillRect(0, 0, W, H);
  }

  function setupCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    buildBackground();
  }
  setupCanvas();

  // -------------------------------------------------------------------------
  // Peças do cenário
  // -------------------------------------------------------------------------
  function drawWall(x, y) {
    const px = x * TILE;
    const py = y * TILE;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    rr(px + 5, py + 7, TILE - 8, TILE - 8, 10);
    ctx.fill();
    const g = ctx.createLinearGradient(px, py, px, py + TILE);
    g.addColorStop(0, '#627ca7');
    g.addColorStop(0.45, '#3f5479');
    g.addColorStop(1, '#243553');
    ctx.fillStyle = g;
    rr(px + 2, py + 2, TILE - 4, TILE - 4, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8, 13, 28, 0.9)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(200, 224, 255, 0.3)';
    rr(px + 7, py + 5, TILE - 14, 5, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(8, 14, 30, 0.3)';
    rr(px + 11, py + 14, TILE - 22, TILE - 25, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(205, 225, 255, 0.42)';
    for (const [ox, oy] of [[12, 37], [36, 37]]) {
      ctx.beginPath();
      ctx.arc(px + ox, py + oy, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px + 20, py + 24.5);
    ctx.lineTo(px + 28, py + 24.5);
    ctx.moveTo(px + 24, py + 20.5);
    ctx.lineTo(px + 24, py + 28.5);
    ctx.stroke();
  }

  function drawBrick(x, y) {
    const px = x * TILE;
    const py = y * TILE;
    const h = hash2(x * 3 + 1, y * 5 + 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    rr(px + 4, py + 6, TILE - 8, TILE - 8, 8);
    ctx.fill();
    const g = ctx.createLinearGradient(px, py, px, py + TILE);
    g.addColorStop(0, h > 0.5 ? '#d97d4a' : '#cd7040');
    g.addColorStop(1, '#96421f');
    ctx.fillStyle = g;
    rr(px + 3, py + 3, TILE - 6, TILE - 6, 8);
    ctx.fill();
    ctx.save();
    rr(px + 3, py + 3, TILE - 6, TILE - 6, 8);
    ctx.clip();
    ctx.strokeStyle = 'rgba(72, 26, 10, 0.6)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(px + 3, py + 24);
    ctx.lineTo(px + 45, py + 24);
    ctx.moveTo(px + 24, py + 3);
    ctx.lineTo(px + 24, py + 24);
    ctx.moveTo(px + 12, py + 24);
    ctx.lineTo(px + 12, py + 46);
    ctx.moveTo(px + 36, py + 24);
    ctx.lineTo(px + 36, py + 46);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 222, 184, 0.24)';
    rr(px + 6, py + 5, TILE - 14, 4, 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(40, 14, 4, 0.16)';
    ctx.fillRect(px + 3, py + 40, TILE - 6, 6);
    ctx.restore();
    ctx.strokeStyle = 'rgba(58, 22, 8, 0.92)';
    ctx.lineWidth = 2;
    rr(px + 3, py + 3, TILE - 6, TILE - 6, 8);
    ctx.stroke();
  }

  function drawPowerups(snap, now) {
    for (const u of snap.powerups) {
      const cx = (u.x + 0.5) * TILE;
      const bob = Math.sin(now * 0.004 + u.x * 1.3 + u.y * 0.7) * 2.2;
      const cy = (u.y + 0.5) * TILE + bob;
      const col =
        u.k === 'f'
          ? ['#ffad6b', '#ff5e3a', '255, 120, 70']
          : u.k === 'b'
            ? ['#ffe08a', '#ffb020', '255, 190, 70']
            : ['#9ce2ff', '#3aa8ff', '90, 180, 255'];

      const gl = ctx.createRadialGradient(cx, cy, 2, cx, cy, 27);
      gl.addColorStop(0, `rgba(${col[2]}, 0.42)`);
      gl.addColorStop(1, `rgba(${col[2]}, 0)`);
      ctx.fillStyle = gl;
      ctx.fillRect(cx - 28, cy - 28, 56, 56);

      const g = ctx.createLinearGradient(cx, cy - 16, cx, cy + 16);
      g.addColorStop(0, col[0]);
      g.addColorStop(1, col[1]);
      ctx.fillStyle = g;
      rr(cx - 16, cy - 16, 32, 32, 9);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      rr(cx - 12, cy - 13, 24, 5, 2.5);
      ctx.fill();

      ctx.save();
      ctx.translate(cx, cy);
      if (u.k === 'b') {
        ctx.fillStyle = '#1b2030';
        ctx.beginPath();
        ctx.arc(-1, 2.5, 7.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#1b2030';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(2.5, -3.8);
        ctx.quadraticCurveTo(6.5, -8, 9, -5.2);
        ctx.stroke();
        ctx.fillStyle = '#ff5e3a';
        ctx.beginPath();
        ctx.arc(9.5, -5.6, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.beginPath();
        ctx.arc(-3.6, -0.4, 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (u.k === 'f') {
        ctx.fillStyle = '#fff8e3';
        ctx.beginPath();
        ctx.moveTo(0.5, -12);
        ctx.bezierCurveTo(8, -4.5, 9, 4, 4, 8.2);
        ctx.bezierCurveTo(1, 10.8, -4, 10.5, -6, 6.5);
        ctx.bezierCurveTo(-9.5, 0.8, -5, -4, -2.2, -6.2);
        ctx.bezierCurveTo(-1.2, -3, 0, -4, 0.5, -12);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ffb020';
        ctx.beginPath();
        ctx.moveTo(0.6, -1.5);
        ctx.bezierCurveTo(3.6, 1.5, 3.8, 4.6, 1.8, 6.4);
        ctx.bezierCurveTo(0.2, 7.8, -2.2, 7.4, -3, 5.4);
        ctx.bezierCurveTo(-4.2, 2.6, -2.4, 0.6, -1.3, -0.4);
        ctx.bezierCurveTo(-0.9, 0.6, 0.2, 0.4, 0.6, -1.5);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = '#0b2f55';
        ctx.beginPath();
        ctx.moveTo(2.2, -12);
        ctx.lineTo(-7, 1.8);
        ctx.lineTo(-1, 1.8);
        ctx.lineTo(-3, 12);
        ctx.lineTo(7, -2);
        ctx.lineTo(1, -2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.beginPath();
        ctx.arc(-4.2, 4.2, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawBombs(snap, now) {
    for (const b of snap.bombs) {
      const cx = (b.x + 0.5) * TILE;
      const cy = (b.y + 0.5) * TILE;
      const left = Math.max(0, b.left);
      const urgency = 1 - Math.min(1, left / FUSE_MS);
      const phase = now * (0.008 + urgency * 0.022);
      const scale = 1 + 0.08 * Math.sin(phase);
      const r = 15.5 * scale;
      const flashing = left < 520 && Math.sin(now * 0.04) > 0;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 15, 14, 5, 0, 0, Math.PI * 2);
      ctx.fill();

      const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.12, cx, cy, r * 1.05);
      if (flashing) {
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, '#ffd9a0');
        g.addColorStop(0.8, '#ff8a3a');
        g.addColorStop(1, '#a12c12');
      } else {
        g.addColorStop(0, '#808eae');
        g.addColorStop(0.3, '#3b4359');
        g.addColorStop(0.75, '#151926');
        g.addColorStop(1, '#05060b');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.38, cy - r * 0.42, r * 0.3, r * 0.17, -0.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#c9a36b';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.25, cy - r * 0.9);
      ctx.quadraticCurveTo(cx + r * 0.75, cy - r * 1.35, cx + r * 1.05, cy - r * 1.05);
      ctx.stroke();
      ctx.lineCap = 'butt';

      const sx = cx + r * 1.08;
      const sy = cy - r * 1.05;
      const flick = 0.8 + Math.random() * 0.55;
      ctx.fillStyle = 'rgba(255, 180, 60, 0.45)';
      ctx.beginPath();
      ctx.arc(sx, sy, 7 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffe28a';
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2 * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(sx, sy, 1.4 * flick, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // -------------------------------------------------------------------------
  // Personagens, chamas e partículas
  // -------------------------------------------------------------------------
  function drawPlayers(snap, now) {
    const elapsed = now - S.snapAt;
    const L = S.local;
    for (const p of snap.players) {
      if (!p.inRound || !p.alive) continue;
      // Jogador controlado aqui: desenha direto da simulação local (sem esperar o servidor).
      if (L.active && S.you && p.id === S.you.id) {
        const movingLocal = L.nx !== L.cx || L.ny !== L.cy;
        const t = movingLocal ? Math.min(1, Math.max(0, L.prog / L.stepMs)) : 0;
        const lx = (L.cx + (L.nx - L.cx) * t + 0.5) * TILE;
        const ly = (L.cy + (L.ny - L.cy) * t + 0.5) * TILE;
        drawPlayer(p, lx, ly, movingLocal, movingLocal ? t : 0, now, L.dir || p.dir);
        continue;
      }
      // Demais jogadores (outros humanos e bots): interpolação a partir do snapshot.
      const moving = p.nx !== p.cx || p.ny !== p.cy;
      let t = 0;
      if (moving) t = Math.min(1, Math.max(0, (p.prog + elapsed) / p.step));
      const x = (p.cx + (p.nx - p.cx) * t + 0.5) * TILE;
      const y = (p.cy + (p.ny - p.cy) * t + 0.5) * TILE;
      drawPlayer(p, x, y, moving, moving ? t : 0, now);
    }
  }

  function drawPlayer(p, x, y, moving, frac, now, dirOverride) {
    const isMe = S.you && p.id === S.you.id;
    const rgb = hexToRgb(p.color);
    const facing = dirOverride != null ? dirOverride : p.dir;

    // anel do jogador local
    if (isMe) {
      ctx.strokeStyle = 'rgba(255, 208, 100, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(x, y + 15.5, 17, 6.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // sombra
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.ellipse(x, y + 15.5, 13, 4.8, 0, 0, Math.PI * 2);
    ctx.fill();

    const bob = moving ? -Math.abs(Math.sin(frac * Math.PI)) * 2.4 : Math.sin(now * 0.004 + (p.slot || 0) * 1.7) * 1.1;
    const by = y + bob;
    const swing = moving ? Math.sin(frac * Math.PI * 2) * 2.4 : 0;

    // pés
    ctx.fillStyle = '#121828';
    ctx.beginPath();
    ctx.ellipse(x - 6, y + 13.5 + swing * 0.5, 5.4, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 6, y + 13.5 - swing * 0.5, 5.4, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // corpo
    const g = ctx.createRadialGradient(x - 6, by - 8, 2, x, by, 21);
    g.addColorStop(0, `rgb(${Math.min(255, rgb[0] + 105)}, ${Math.min(255, rgb[1] + 105)}, ${Math.min(255, rgb[2] + 105)})`);
    g.addColorStop(0.45, p.color);
    g.addColorStop(1, `rgb(${Math.round(rgb[0] * 0.52)}, ${Math.round(rgb[1] * 0.52)}, ${Math.round(rgb[2] * 0.52)})`);
    ctx.fillStyle = g;
    rr(x - 14, by - 17, 28, 32, 13);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8, 11, 24, 0.88)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // cinto
    ctx.fillStyle = 'rgba(10, 14, 30, 0.32)';
    rr(x - 10, by + 8, 20, 3.6, 1.8);
    ctx.fill();

    // viseira (olha na direção do movimento)
    let dx = 0;
    let dy = 1;
    if (facing === 1) {
      dx = 0; dy = -1;
    } else if (facing === 3) {
      dx = -1; dy = 0;
    } else if (facing === 4) {
      dx = 1; dy = 0;
    }
    const vx = x + dx * 4.5;
    const vy = by - 4 + dy * 3.2;
    ctx.fillStyle = '#f6f9ff';
    ctx.beginPath();
    ctx.ellipse(vx, vy, 11, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(10, 14, 30, 0.65)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    const ox = dx * 2.6;
    const oy = dy * 1.8 + 0.6;
    ctx.fillStyle = '#101528';
    ctx.beginPath();
    ctx.arc(vx - 4.1 + ox, vy + oy, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(vx + 4.1 + ox, vy + oy, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(vx - 4.8 + ox, vy - 0.8 + oy, 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(vx + 3.4 + ox, vy - 0.8 + oy, 0.9, 0, Math.PI * 2);
    ctx.fill();

    // brilho do capacete
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, by - 3, 11.5, Math.PI * 1.12, Math.PI * 1.5);
    ctx.stroke();
    ctx.lineCap = 'butt';

    // seta indicando o jogador local
    // O nome é desenhado no canvas (720 px de largura interna), que em telas
    // pequenas aparece reduzido: aumenta a fonte interna para o texto continuar
    // legível (≈11 px na tela) mesmo com a arena em ~350 px.
    const dispW = canvas.clientWidth || W;
    const fit = Math.round(Math.max(14, Math.min(27, 11 / Math.max(0.3, dispW / W))));
    const pillH = Math.max(20, Math.round(fit * 1.42));
    const extra = pillH - 20;

    if (isMe) {
      const ay = by - 43 - extra + Math.sin(now * 0.006) * 2;
      ctx.fillStyle = '#ffcf5c';
      ctx.strokeStyle = 'rgba(40, 22, 0, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, ay + 8);
      ctx.lineTo(x - 6, ay - 1);
      ctx.lineTo(x + 6, ay - 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // nome
    const label = p.name + (p.conn === false ? ' ⚠' : '');
    ctx.font = `800 ${fit}px Nunito, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(label).width;
    const ly = by - 14 - pillH / 2;
    ctx.fillStyle = isMe ? 'rgba(52, 33, 4, 0.88)' : 'rgba(7, 10, 22, 0.76)';
    rr(x - tw / 2 - 8, ly - pillH / 2, tw + 16, pillH, pillH / 2);
    ctx.fill();
    if (isMe) {
      ctx.strokeStyle = 'rgba(255, 190, 70, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = isMe ? '#ffe0a3' : '#e8ecff';
    ctx.fillText(label, x, ly + 0.5);
  }

  function drawFlames(snap, now) {
    if (!snap.flames.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const f of snap.flames) {
      const left = Math.max(0, f.left);
      if (left <= 0) continue;
      const grow = Math.min(1, (FLAME_MS - left) / 70);
      const fade = Math.min(1, left / 150);
      const cx = (f.x + 0.5) * TILE;
      const cy = (f.y + 0.5) * TILE;
      const flick = Math.sin(now * 0.025 + f.x * 2.3 + f.y * 1.7);
      const rad = TILE * 0.56 * grow * (0.9 + 0.1 * flick) * (0.75 + 0.25 * fade);

      const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, rad * 1.35);
      g.addColorStop(0, `rgba(255, 246, 205, ${0.95 * fade})`);
      g.addColorStop(0.35, `rgba(255, 190, 70, ${0.88 * fade})`);
      g.addColorStop(0.7, `rgba(255, 100, 30, ${0.55 * fade})`);
      g.addColorStop(1, 'rgba(255, 60, 20, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 1.35, 0, Math.PI * 2);
      ctx.fill();

      for (let i = 0; i < 3; i++) {
        const a = now * 0.012 + i * 2.1 + f.x * 1.3 + f.y * 0.7;
        const tx = Math.cos(a) * 7 * grow;
        const ty = Math.sin(a * 1.3) * 6 * grow - 5;
        const rr2 = rad * (0.42 + 0.1 * Math.sin(a * 2));
        const g2 = ctx.createRadialGradient(cx + tx, cy + ty, 0, cx + tx, cy + ty, rr2);
        g2.addColorStop(0, `rgba(255, 236, 165, ${0.8 * fade})`);
        g2.addColorStop(0.6, `rgba(255, 140, 40, ${0.55 * fade})`);
        g2.addColorStop(1, 'rgba(255, 80, 20, 0)');
        ctx.fillStyle = g2;
        ctx.beginPath();
        ctx.arc(cx + tx, cy + ty, rr2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawParticles() {
    for (const r of S.rings) {
      const t = Math.min(1, r.life / r.maxLife);
      const ease = 1 - Math.pow(1 - t, 3);
      const rad = r.r + (r.maxR - r.r) * ease;
      ctx.strokeStyle = `rgba(${r.color}, ${(1 - t) * 0.9})`;
      ctx.lineWidth = Math.max(0.5, r.width * (1 - t * 0.75));
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (const p of S.particles) {
      const a = Math.max(0, 1 - p.life / p.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        ctx.restore();
      } else if (p.shape === 'spark') {
        const sp = Math.hypot(p.vx, p.vy) || 1;
        const len = Math.min(14, 4 + sp * 0.025);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, p.size * 0.6);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - (p.vx / sp) * len, p.y - (p.vy / sp) * len);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    ctx.font = '900 13px "Baloo 2", Nunito, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of S.floaters) {
      const t = Math.min(1, f.life / f.maxLife);
      const alpha = t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.3);
      const yy = f.y - t * 30;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(6, 9, 22, 0.88)';
      ctx.strokeText(f.text, f.x, yy);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, yy);
    }
    ctx.globalAlpha = 1;
  }

  // -------------------------------------------------------------------------
  // Frame completo
  // -------------------------------------------------------------------------
  function draw(now) {
    const snap = S.snap;
    if (!snap || !snap.map) return;
    const mapStr = snap.map;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (bgCanvas) ctx.drawImage(bgCanvas, 0, 0, W, H);
    else {
      ctx.fillStyle = '#101d32';
      ctx.fillRect(0, 0, W, H);
    }

    let sx = 0;
    let sy = 0;
    if (S.shake > 0.2) {
      sx = (Math.random() * 2 - 1) * S.shake;
      sy = (Math.random() * 2 - 1) * S.shake;
    }
    ctx.save();
    ctx.translate(sx, sy);

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const t = mapStr.charCodeAt(y * COLS + x) - 48;
        if (t === T_WALL) drawWall(x, y);
        else if (t === T_BRICK) drawBrick(x, y);
      }
    }

    drawPowerups(snap, now);
    drawBombs(snap, now);
    drawPlayers(snap, now);
    drawFlames(snap, now);
    drawParticles();
    ctx.restore();
  }

  // =========================================================================
  // Loop de animação
  // =========================================================================
  let lastFrame = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    updateFx(dt);
    updateOverlayCountdown();
    if (S.screen === 'game' && S.snap && S.snap.map) {
      if (S.snap.phase === 'playing') {
        updateLocalMovement(dt * 1000, S.snap, now);
        sendLocalMove(false);
      }
      updateEventBadge(now);
      draw(now);
    }
    window.requestAnimationFrame(frame);
  }

  // =========================================================================
  // Teclado
  // =========================================================================
  function onKeyDown(e) {
    if (e.key === 'Escape') {
      if (!$('helpModal').classList.contains('hidden')) closeHelp();
      return;
    }
    soundUnlock();
    if (S.screen !== 'game') return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (KEY_DIR[e.code]) {
      e.preventDefault();
      if (!S.keys.includes(e.code)) {
        S.keys.push(e.code);
        rememberTap(KEY_DIR[e.code]);
      }
      return;
    }
    if (BOMB_KEYS.has(e.code)) {
      // com o overlay aberto, deixa Enter/Espaço acionar os botões normalmente
      if (!$('overlay').classList.contains('hidden')) return;
      e.preventDefault();
      if (!e.repeat) sendBomb();
    }
  }

  function onKeyUp(e) {
    if (KEY_DIR[e.code]) {
      const i = S.keys.indexOf(e.code);
      if (i !== -1) S.keys.splice(i, 1);
      if (S.screen === 'game') e.preventDefault();
    }
  }

  // =========================================================================
  // Inicialização
  // =========================================================================
  function init() {
    const savedName = storeGet('bombarena_name') || '';
    $('inputNameCreate').value = savedName;
    $('inputNameJoin').value = savedName;
    S.soundOn = storeGet('bombarena_sound') !== '0';
    updateSoundBtn();

    // dispositivos de toque
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
    window.addEventListener('touchstart', () => document.body.classList.add('touch'), { once: true, passive: true });

    // ?sala=ABCD
    const params = new URLSearchParams(window.location.search);
    const code = (params.get('sala') || '').trim().toUpperCase();
    if (/^[A-Z0-9]{4}$/.test(code)) {
      enterInviteMode(code);
      if (!savedName) setTimeout(() => $('inputNameJoin').focus(), 80);
    }

    // desbloqueia áudio no primeiro gesto
    window.addEventListener('pointerdown', soundUnlock, { passive: true });

    // topo
    $('btnSound').addEventListener('click', () => {
      S.soundOn = !S.soundOn;
      storeSet('bombarena_sound', S.soundOn ? '1' : '0');
      updateSoundBtn();
      if (S.soundOn) {
        soundUnlock();
        Sound.tick();
      }
    });
    $('btnHelp').addEventListener('click', openHelp);
    $('btnHelpClose').addEventListener('click', closeHelp);
    $('helpModal').addEventListener('click', (e) => {
      if (e.target === $('helpModal')) closeHelp();
    });

    // menu
    $('formCreate').addEventListener('submit', (e) => {
      e.preventDefault();
      submitCreate();
    });
    $('formJoin').addEventListener('submit', (e) => {
      e.preventDefault();
      submitJoin();
    });
    $('inputCode').addEventListener('input', () => {
      const el = $('inputCode');
      el.value = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    });
    // navegação do modo convite: voltar ao menu inicial (com criar sala/código)
    $('btnInviteHome').addEventListener('click', () => {
      exitInviteMode();
      setMenuMsg('');
      window.scrollTo(0, 0);
    });
    $('btnInviteCreate').addEventListener('click', () => {
      const name = $('inputNameJoin').value;
      exitInviteMode();
      setMenuMsg('');
      if (name && !$('inputNameCreate').value) $('inputNameCreate').value = name;
      window.scrollTo(0, 0);
      $('inputNameCreate').focus();
    });

    // sair durante a partida
    $('btnLeaveGame').addEventListener('click', leaveRoom);

    // lobby
    $('btnCopyLink').addEventListener('click', copyInvite);
    $('btnAddBot').addEventListener('click', () => sendMsg({ t: 'addBot' }));
    $('btnStart').addEventListener('click', () => {
      soundUnlock();
      sendMsg({ t: 'start' });
    });
    $('btnLeave').addEventListener('click', leaveRoom);
    $('lobbySlots').addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-remove]');
      if (btn) sendMsg({ t: 'removeBot', id: btn.getAttribute('data-remove') });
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
      else leaveRoom();
    });

    // teclado e foco
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllInputs);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) releaseAllInputs();
    });
    window.addEventListener('online', () => {
      if (S.session && !Net.joined && Net.wantOpen) {
        clearTimeout(Net.retryTimer);
        Net.retryTimer = setTimeout(openSocket, 300);
      }
    });

    // direcional e botão de bomba (toque)
    document.querySelectorAll('.dpad-btn').forEach((btn) => {
      const dir = Number(btn.getAttribute('data-dir'));
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        soundUnlock();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch (_) {
          /* ignora */
        }
        S.touchPointers.delete(e.pointerId);
        S.touchPointers.set(e.pointerId, dir);
        btn.classList.add('pressed');
        rememberTap(dir);
      });
      const release = (e) => {
        if (S.touchPointers.has(e.pointerId)) S.touchPointers.delete(e.pointerId);
        let stillHeld = false;
        for (const d of S.touchPointers.values()) if (d === dir) stillHeld = true;
        if (!stillHeld) btn.classList.remove('pressed');
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });

    const bombBtn = $('touchBomb');
    bombBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      soundUnlock();
      bombBtn.classList.add('pressed');
      sendBomb();
    });
    const bombUp = () => bombBtn.classList.remove('pressed');
    bombBtn.addEventListener('pointerup', bombUp);
    bombBtn.addEventListener('pointercancel', bombUp);
    bombBtn.addEventListener('pointerleave', bombUp);
    bombBtn.addEventListener('contextmenu', (e) => e.preventDefault());

    // nitidez ao mudar de tela/monitor
    window.addEventListener('resize', () => {
      const nd = Math.min(window.devicePixelRatio || 1, 2.5);
      if (nd !== dpr) setupCanvas();
      if (S.screen === 'game') {
        arenaChrome = '';
        fitArena();
      }
    });

    window.requestAnimationFrame(frame);

    // versão no canto da marca: vX.Y.Z + commit publicado (quando o Render informa)
    fetch('/healthz', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((h) => {
        if (!h || !h.version) return;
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

  init();
})();
