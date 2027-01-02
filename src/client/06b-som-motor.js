  // =========================================================================
  // Som (WebAudio) — motor Sound: efeitos sintetizados, música e loops
  // Objeto Sound (init, unlock, play, synth, música da partida, vitória/derrota).
  // =========================================================================
  // v1.11 (revisão v3): versão dos OGGs de áudio no cache-busting do fetch.
  // O servidor manda Cache-Control de 1 dia para .ogg; ao trocar o conteúdo de
  // um arquivo existente (ex.: assinaturas de personagem), suba esta versão
  // para o navegador baixar o arquivo novo na hora em vez de usar o cache.
  const SOUND_ASSET_VERSION = '9';
  // v1.13 (consumo): as 3 trilhas somam ~5,2 MB de rede e ~122 MB de PCM
  // decodificado. Só a trilha do mapa ativo é baixada/decodificada (e apenas
  // quando a música está audível); os SFX curtos continuam pré-carregados.
  const MUSIC_TRACK_KEYS = new Set(['music', 'musicMeadow', 'musicVoltaic', 'musicLab']);
  const Sound = {
    ctx: null,
    master: null,
    sfxBus: null,
    sfxTrim: null,
    sfxComp: null,
    sfxFader: null,
    musicBus: null,
    musicTrim: null,
    uiBus: null,
    out: null,
    buffers: new Map(),
    loading: new Map(),
    previewNodes: [],
    previewLastAt: -1e9,
    previewDirty: false,
    previewCh: null,
    previewTimer: 0,
    cues: new Map(),
    audioQueued: false,
    audioFrame: 0,
    audioUsesRaf: false,
    audioTau: 0.05,
    active: new Set(),
    musicNode: null,
    musicKey: null,
    victoryNode: null,
    defeatNode: null,
    musicWanted: false,
    victoryPlayed: false,
    // v1.9: leito de ventania da Rajada de Vento (loop único, no barramento de
    // SFX). `gustLevel` é o último nível 0..1 pedido pelo cliente e
    // `gustWanted` indica se a rajada quer o loop audível agora.
    gustNode: null,
    gustLevel: 0,
    gustWanted: false,
    // v1.10: último ganho de ventania programado (evita cancelar/reagendar o
    // AudioParam a cada quadro quando o nível não muda).
    gustApplied: null,
    // Nevasca no Laboratório (lab-blizzard): loop único de vento/granizo no
    // barramento de SFX, espelhando o ciclo do gust (setBlizzard/stopBlizzard).
    blizzardNode: null,
    blizzardLevel: 0,
    blizzardWanted: false,
    blizzardApplied: null,

    track(handle) {
      if (!handle || !handle.src || !handle.gain) return handle;
      this.active.add(handle);
      const done = () => this.active.delete(handle);
      try {
        handle.src.addEventListener('ended', done, { once: true });
      } catch (_) {
        const prev = handle.src.onended;
        handle.src.onended = function () {
          done();
          if (typeof prev === 'function') prev.apply(this, arguments);
        };
      }
      return handle;
    },

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        const ctx = new AC();
        this.ctx = ctx;
        // Grafo: os faders do usuário ficam DEPOIS da dinâmica. O compressor
        // atua só no barramento de efeitos, com um trim fixo (MASTER_GAIN) que
        // preserva o ganho que o antigo master entregava a ele; música e prévia
        // de volume não passam pelo compressor. Assim, arrastar qualquer barra
        // não muda o quanto o compressor atua (sem bombeamento/"respiro").
        const master = ctx.createGain();
        master.gain.value = AudioState.masterTarget();
        master.connect(ctx.destination);
        this.master = master;
        this.out = master;
        // Efeitos: mix (sfxBus, ganho 1) -> trim fixo -> compressor ->
        // fader de efeitos (sfxFader) -> fader geral (master) -> saída.
        const sfx = ctx.createGain();
        sfx.gain.value = 1;
        const sfxTrim = ctx.createGain();
        sfxTrim.gain.value = MASTER_GAIN;
        sfx.connect(sfxTrim);
        let sfxTail = sfxTrim;
        if (typeof ctx.createDynamicsCompressor === 'function') {
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = -14;
          comp.knee.value = 22;
          comp.ratio.value = 5;
          comp.attack.value = 0.003;
          comp.release.value = 0.18;
          sfxTrim.connect(comp);
          sfxTail = comp;
          this.sfxComp = comp;
        }
        const sfxFader = ctx.createGain();
        sfxFader.gain.value = AudioState.sfxTarget();
        sfxTail.connect(sfxFader);
        sfxFader.connect(master);
        this.sfxBus = sfx;
        this.sfxTrim = sfxTrim;
        this.sfxFader = sfxFader;
        // Música: mix (musicBus, fader do usuário) -> trim fixo -> master.
        const music = ctx.createGain();
        music.gain.value = AudioState.musicTarget();
        const musicTrim = ctx.createGain();
        musicTrim.gain.value = MASTER_GAIN;
        music.connect(musicTrim);
        musicTrim.connect(master);
        this.musicBus = music;
        this.musicTrim = musicTrim;
        // Avisos de interface (uiBus) tocam sempre direto na saída para o
        // jogador ouvir o retorno ao ligar o som, mesmo com o resto mudo.
        const ui = ctx.createGain();
        ui.gain.value = 1;
        ui.connect(ctx.destination);
        this.uiBus = ui;
      } catch (_) {
        this.ctx = null;
        this.master = null;
        this.sfxBus = null;
        this.sfxTrim = null;
        this.sfxComp = null;
        this.sfxFader = null;
        this.musicBus = null;
        this.musicTrim = null;
        this.uiBus = null;
        this.out = null;
        return;
      }
      // Pré-carrega os SFX curtos (o contexto pode começar suspenso; o decode
      // funciona e o resume acontece no primeiro gesto do usuário). As músicas
      // ficam sob demanda: preloadMusic() no lobby/partida e play no mapa ativo.
      for (const name of Object.keys(SOUND_FILES)) {
        if (!MUSIC_TRACK_KEYS.has(name)) this.load(name);
      }
    },

    unlock() {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    },

    load(name) {
      if (!this.ctx) return Promise.resolve(null);
      const have = this.buffers.get(name);
      if (have) return Promise.resolve(have);
      if (this.loading.has(name)) return this.loading.get(name);
      const ctx = this.ctx;
      const base = SOUND_FILES[name];
      if (!base) return Promise.resolve(null);
      const url = base + (base.indexOf('?') === -1 ? '?' : '&') + 'v=' + SOUND_ASSET_VERSION;
      const p = fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error('http ' + res.status);
          return res.arrayBuffer();
        })
        .then((data) => new Promise((resolve, reject) => {
          let settled = false;
          const ok = (buf) => { if (!settled) { settled = true; resolve(buf); } };
          const fail = (err) => { if (!settled) { settled = true; reject(err); } };
          try {
            const ret = ctx.decodeAudioData(data, ok, fail);
            if (ret && typeof ret.then === 'function') ret.then(ok, fail);
          } catch (err) {
            fail(err);
          }
        }))
        .then((buf) => {
          this.buffers.set(name, buf);
          this.loading.delete(name);
          this.onBufferReady(name);
          return buf;
        })
        .catch(() => {
          this.loading.delete(name);
          return null;
        });
      this.loading.set(name, p);
      return p;
    },

    // Chave da trilha declarada no próprio mapa (shared/maps.js → music.key,
    // validada contra SOUND_FILES no contrato); sem registro/música cai na
    // trilha clássica como fallback.
    musicTrack() {
      const map = MAPS ? MAPS.getMap(activeMapId()) : null;
      const key = map && map.music && typeof map.music.key === 'string' ? map.music.key : '';
      return key || 'music';
    },

    onBufferReady(name) {
      // O buffer que terminou de decodificar só inicia a trilha se for o da
      // faixa do mapa ativo; o outro fica pronto para uma eventual troca.
      if (name === this.musicTrack() && this.musicWanted && !this.musicNode) this.startMusic();
      // v1.9: ventania — se o OGG chegou com a rajada já em andamento (ou o
      // áudio só foi desbloqueado depois), o loop entra no nível pedido.
      if (name === 'gust' && this.gustWanted && !this.gustNode) this.setGust(this.gustLevel);
      if (name === 'blizzard' && this.blizzardWanted && !this.blizzardNode) this.setBlizzard(this.blizzardLevel);
    },

    // Baixa/decodifica só a trilha do mapa ativo, e apenas se a música estiver
    // audível. Chamado no lobby/troca de mapa e ao reativar o som; as outras
    // duas trilhas nunca são baixadas sem tocar.
    preloadMusic() {
      if (!this.ctx || !AudioState.musicAudible()) return;
      if (!this.musicWanted && !activeMapId()) return;
      this.load(this.musicTrack());
    },

    play(name, opts) {
      if (!this.ctx || !this.master) return null;
      const o = opts || {};
      const bus = o.bus || this.sfxBus || this.master;
      if (o.bus !== this.uiBus && !AudioState.sfxAudible()) return null;
      if (o.bus === this.uiBus && !this.ctx) return null;
      const buf = this.buffers.get(name);
      if (!buf) {
        this.load(name);
        return null;
      }
      try {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        g.gain.value = o.gain != null ? o.gain : (SOUND_GAIN[name] != null ? SOUND_GAIN[name] : 0.6);
        src.connect(g);
        g.connect(bus);
        // `delay` (s) atrasa o início sem segurar nó nenhum: é o que faz o
        // trovão entrar logo depois do estalo do raio.
        const handle = this.track({ src, gain: g, oneShot: true });
        src.start(o.delay > 0 ? ctx.currentTime + o.delay : 0);
        return handle;
      } catch (_) {
        return null;
      }
    },

    makeLoop(name, fadeIn) {
      if (!this.ctx || !this.master) return null;
      const buf = this.buffers.get(name);
      if (!buf) {
        this.load(name);
        return null;
      }
      try {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const g = ctx.createGain();
        const target = SOUND_GAIN[name] != null ? SOUND_GAIN[name] : 0.5;
        const t0 = ctx.currentTime;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0002, target), t0 + Math.max(0.02, fadeIn));
        src.connect(g);
        g.connect(this.musicBus || this.master);
        const handle = this.track({ src, gain: g, loop: true });
        src.onended = () => {
          if (this.musicNode === handle) this.musicNode = null;
        };
        src.start(0);
        return handle;
      } catch (_) {
        return null;
      }
    },

    stopNode(handle, fade) {
      if (!handle || !this.ctx) return null;
      if (handle.stopped) return null;
      handle.stopped = true;
      this.active.delete(handle);
      try {
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const f = fade == null ? 0.25 : Math.max(0, fade);
        const g = handle.gain.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(Math.max(0.0001, g.value), t);
        if (f <= 0) {
          g.setValueAtTime(0.0001, t);
          try {
            handle.src.stop(t);
          } catch (_) {
            handle.src.stop(t + 0.005);
          }
        } else {
          g.exponentialRampToValueAtTime(0.0001, t + f);
          handle.src.stop(t + f + 0.03);
        }
      } catch (_) {
        /* já parado */
      }
      return null;
    },

    // Música da partida: toca do início da partida até alguém vencer. A faixa
    // segue o mapa ativo da sala — entre rodadas da mesma partida ela continua
    // de onde está (não reinicia); se o mapa mudar (revanche com outro mapa ou
    // troca durante a partida), a faixa antiga é cortada na hora antes de a
    // nova começar, para nunca haver duas músicas tocando juntas.
    startMusic() {
      this.musicWanted = true;
      const key = this.musicTrack();
      if (!this.ctx || !this.master) return;
      if (this.musicNode && this.musicKey === key) return;
      if (this.musicNode) {
        const old = this.musicNode;
        this.musicNode = null;
        this.stopNode(old, 0);
      }
      this.musicKey = null;
      if (!AudioState.musicAudible()) return;
      this.musicKey = key;
      this.musicNode = this.makeLoop(key, 0.25);
    },
    stopMusic(fade) {
      this.musicWanted = false;
      this.musicKey = null;
      this.musicNode = this.stopNode(this.musicNode, fade == null ? 0.3 : fade);
    },

    // v1.9: Rajada de Vento (Campos Gramados). `setGust(level)` recebe todo
    // quadro o nível 0..1 calculado por gustAudioTarget(now) (potência da
    // rajada × envelope suave; 0 fora da partida, com a rajada inativa, depois
    // de `left`, com a aba oculta ou sem SFX audíveis). O nó em loop fica no
    // barramento de efeitos, então já respeita master/mudo geral/SFX; aqui só
    // se aplica o nível com rampa curta. Existe no máximo UM nó: ele é criado
    // sob demanda e, quando o nível zera, desvanece e para; se a rajada voltar
    // durante o fade, o mesmo nó é reaproveitado (nunca há duas cópias).
    gustGain(level) {
      const base = SOUND_GAIN.gust != null ? SOUND_GAIN.gust : 0.6;
      return Math.max(0.0001, base * Math.max(0, Math.min(1, level)));
    },
    setGust(level) {
      const lvl = Math.max(0, Math.min(1, Number(level) || 0));
      this.gustLevel = lvl;
      if (!(lvl > 0.0005) || !AudioState.sfxAudible()) {
        this.gustWanted = false;
        this.stopGust(0.4);
        return;
      }
      this.gustWanted = true;
      if (!this.ctx || !this.master) return;
      const buf = this.buffers.get('gust');
      if (!buf) {
        this.load('gust');
        return;
      }
      const ctx = this.ctx;
      const t = ctx.currentTime;
      let h = this.gustNode;
      if (h && h.stopping) {
        // Ainda desvanecendo: cancela o stop agendado e reusa o mesmo nó.
        try {
          h.src.stop(t + 86400);
          h.stopping = false;
        } catch (_) {
          this.gustNode = null;
          h = null;
        }
      }
      if (!h) {
        try {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          src.connect(g);
          g.connect(this.sfxBus || this.master);
          const handle = { src, gain: g, loop: true, stopping: false };
          src.onended = () => {
            if (this.gustNode === handle) this.gustNode = null;
          };
          this.gustNode = handle;
          src.start(0);
          h = handle;
        } catch (_) {
          this.gustNode = null;
          return;
        }
      }
      // v1.10: o loop chama setGust a cada quadro; durante o platô da rajada o
      // nível não muda e cada chamada cancelava/reagendava o AudioParam sem
      // necessidade. Só reprograma quando o ganho alvo muda de verdade.
      const want = this.gustGain(lvl);
      if (this.gustApplied != null && Math.abs(want - this.gustApplied) < 0.002) return;
      this.gustApplied = want;
      try {
        const g = h.gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
        else {
          const v = Math.max(0.0001, g.value);
          g.cancelScheduledValues(t);
          g.setValueAtTime(v, t);
        }
        g.setTargetAtTime(this.gustGain(lvl), t, 0.07);
      } catch (_) {
        this.gustApplied = null;
      }
    },
    // Desvanece e para o loop da ventania (fade 0 = imediato). O nó só é
    // esquecido no `ended`, então um novo setGust durante o fade o reaproveita.
    stopGust(fade) {
      this.gustWanted = false;
      this.gustApplied = null;
      const h = this.gustNode;
      if (!h || !this.ctx || h.stopping) return;
      h.stopping = true;
      const f = fade == null ? 0.4 : Math.max(0, fade);
      try {
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const g = h.gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
        else {
          const v = Math.max(0.0001, g.value);
          g.cancelScheduledValues(t);
          g.setValueAtTime(v, t);
        }
        if (f <= 0) {
          g.setValueAtTime(0.0001, t);
          try { h.src.stop(t); } catch (_) { h.src.stop(t + 0.005); }
        } else {
          g.setTargetAtTime(0.0001, t, f / 3);
          h.src.stop(t + f + 0.1);
        }
      } catch (_) {
        h.stopping = false;
      }
    },

    // Nevasca no Laboratório: mesmo ciclo do gust, com chave própria
    // (`blizzard` = nevasca_loop.ogg). O nível 0..1 vem de blizzardAudioTarget
    // (força da nevasca × estado do evento, 0 fora da janela/da partida).
    blizzardGain(level) {
      const base = SOUND_GAIN.blizzard != null ? SOUND_GAIN.blizzard : 0.16;
      return Math.max(0.0001, base * Math.max(0, Math.min(1, level)));
    },
    setBlizzard(level) {
      const lvl = Math.max(0, Math.min(1, Number(level) || 0));
      this.blizzardLevel = lvl;
      if (!(lvl > 0.0005) || !AudioState.sfxAudible()) {
        this.blizzardWanted = false;
        this.stopBlizzard(0.4);
        return;
      }
      this.blizzardWanted = true;
      if (!this.ctx || !this.master) return;
      const buf = this.buffers.get('blizzard');
      if (!buf) {
        this.load('blizzard');
        return;
      }
      const ctx = this.ctx;
      const t = ctx.currentTime;
      let h = this.blizzardNode;
      if (h && h.stopping) {
        try {
          h.src.stop(t + 86400);
          h.stopping = false;
        } catch (_) {
          this.blizzardNode = null;
          h = null;
        }
      }
      if (!h) {
        try {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          src.connect(g);
          g.connect(this.sfxBus || this.master);
          const handle = { src, gain: g, loop: true, stopping: false };
          src.onended = () => {
            if (this.blizzardNode === handle) this.blizzardNode = null;
          };
          this.blizzardNode = handle;
          src.start(0);
          h = handle;
        } catch (_) {
          this.blizzardNode = null;
          return;
        }
      }
      const want = this.blizzardGain(lvl);
      if (this.blizzardApplied != null && Math.abs(want - this.blizzardApplied) < 0.002) return;
      this.blizzardApplied = want;
      try {
        const g = h.gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
        else {
          const v = Math.max(0.0001, g.value);
          g.cancelScheduledValues(t);
          g.setValueAtTime(v, t);
        }
        g.setTargetAtTime(this.blizzardGain(lvl), t, 0.09);
      } catch (_) {
        this.blizzardApplied = null;
      }
    },
    stopBlizzard(fade) {
      this.blizzardWanted = false;
      this.blizzardApplied = null;
      const h = this.blizzardNode;
      if (!h || !this.ctx || h.stopping) return;
      h.stopping = true;
      const f = fade == null ? 0.4 : Math.max(0, fade);
      try {
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const g = h.gain.gain;
        if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
        else {
          const v = Math.max(0.0001, g.value);
          g.cancelScheduledValues(t);
          g.setValueAtTime(v, t);
        }
        if (f <= 0) {
          g.setValueAtTime(0.0001, t);
          try { h.src.stop(t); } catch (_) { h.src.stop(t + 0.005); }
        } else {
          g.setTargetAtTime(0.0001, t, f / 3);
          h.src.stop(t + f + 0.1);
        }
      } catch (_) {
        h.stopping = false;
      }
    },

    // Jingle de campeão (jogo_vitoria): toca UMA vez quando o jogo termina e
    // para sozinho — não fica em loop na tela de "Fim de jogo". O guard
    // `victoryPlayed` evita repetir o jingle a cada snapshot de `matchEnd`.
    playVictoryOnce() {
      const h = this.play('champion');
      if (!h) return null;
      try {
        // O arquivo foi feito para emendar em loop (a cauda do último acorde
        // já está dobrada no início); numa reprodução única, um fade curto no
        // fim evita cortar o acorde seco.
        const buf = this.buffers.get('champion');
        const dur = buf ? buf.duration : 6;
        const vol = SOUND_GAIN.champion != null ? SOUND_GAIN.champion : 0.8;
        const fade = Math.min(0.35, dur * 0.2);
        const g = h.gain.gain;
        const t = this.ctx.currentTime;
        g.cancelScheduledValues(t);
        g.setValueAtTime(vol, t);
        g.setValueAtTime(vol, t + Math.max(0, dur - fade));
        g.exponentialRampToValueAtTime(0.0001, t + dur);
      } catch (_) {
        /* mantém o volume padrão */
      }
      h.src.onended = () => {
        if (this.victoryNode === h) this.victoryNode = null;
      };
      return h;
    },
    startVictory() {
      if (this.victoryPlayed) return;
      this.victoryPlayed = true;
      if (!this.ctx || !this.master) return;
      if (this.buffers.get('champion')) {
        this.victoryNode = this.playVictoryOnce();
        return;
      }
      this.load('champion').then((buf) => {
        if (buf && this.victoryPlayed) this.victoryNode = this.playVictoryOnce();
      });
    },
    stopVictory(fade) {
      this.victoryPlayed = false;
      if (this.victoryNode) this.victoryNode = this.stopNode(this.victoryNode, fade == null ? 0.2 : fade);
    },
    stopDefeat(fade) {
      if (this.defeatNode) this.defeatNode = this.stopNode(this.defeatNode, fade == null ? 0.2 : fade);
    },

    stopAllLoops(fade) {
      this.stopMusic(fade);
      this.stopVictory(fade);
      this.stopDefeat(fade);
      this.stopGust(fade);
      this.stopBlizzard(fade);
    },

    // Para TODOS os sons em reprodução no instante (música, jingles, efeitos
    // já disparados, trovão atrasado e sínteses): usado ao sair da partida.
    stopAll(fade) {
      this.stopAllLoops(fade == null ? 0 : fade);
      for (const h of Array.from(this.active)) this.stopNode(h, fade == null ? 0 : fade);
      for (const src of this.previewNodes.splice(0)) {
        try { src.stop(); } catch (_) { /* já parado */ }
      }
      if (this.previewTimer) {
        clearTimeout(this.previewTimer);
        this.previewTimer = 0;
      }
      this.previewDirty = false;
      this.previewCh = null;
      this.previewLastAt = -1e9;
      this.cues.clear();
      if (fade == null) this.active.clear();
    },

    setEnabled(on) {
      if (!this.ctx || !this.master) return;
      this.rampParam(this.master.gain, on ? AudioState.masterTarget() : 0, 0.04);
    },

    // Rampa curta ancorada no valor atual: nunca recancela "no vazio" nem
    // reinicia setTargetAtTime a cada evento ( evita degraus/zipper noise).
    rampParam(param, value, dur) {
      if (!param || !this.ctx) return;
      const v = Math.max(0, Number(value) || 0);
      const t = this.ctx.currentTime;
      const d = Math.max(0.008, dur == null ? 0.04 : dur);
      try {
        if (typeof param.cancelAndHoldAtTime === 'function') {
          param.cancelAndHoldAtTime(t);
        } else {
          const cur = Number(param.value) || 0;
          param.cancelScheduledValues(t);
          param.setValueAtTime(cur, t);
        }
        param.linearRampToValueAtTime(v, t + d);
      } catch (_) {
        try {
          param.cancelScheduledValues(t);
          param.setValueAtTime(v, t);
        } catch (_) {
          /* ignora */
        }
      }
    },

    cancelAudioFrame() {
      if (!this.audioQueued) return;
      if (this.audioUsesRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.audioFrame);
      else clearTimeout(this.audioFrame);
      this.audioQueued = false;
      this.audioFrame = 0;
    },

    flushAudio(tau) {
      if (!this.ctx) return;
      const d = Math.max(0.01, tau == null ? this.audioTau : tau);
      const targets = [
        [this.master && this.master.gain, AudioState.masterTarget()],
        [this.sfxFader && this.sfxFader.gain, AudioState.sfxTarget()],
        [this.musicBus && this.musicBus.gain, AudioState.musicTarget()],
      ];
      for (const [param, value] of targets) {
        if (param) this.rampParam(param, value, d);
      }
    },

    // v1.5: aplica volumes/mudos das três faixas (geral, música e efeitos).
    // Por padrão coalesce por frame (no máximo uma rampa por frame durante o
    // arrasto); com `immediate` cancela o pendente e aplica na hora (mudo,
    // botão de som, fim do arrasto).
    applyAudio(tau, immediate) {
      if (!this.ctx) return;
      const d = Math.max(0.01, tau == null ? this.audioTau : tau);
      this.audioTau = d;
      if (immediate) {
        this.cancelAudioFrame();
        this.flushAudio(d);
        return;
      }
      if (this.audioQueued) return;
      this.audioQueued = true;
      const run = () => {
        this.audioQueued = false;
        this.audioFrame = 0;
        this.flushAudio(this.audioTau);
      };
      if (typeof requestAnimationFrame === 'function') {
        this.audioUsesRaf = true;
        this.audioFrame = requestAnimationFrame(run);
      } else {
        this.audioUsesRaf = false;
        this.audioFrame = setTimeout(run, 16);
      }
    },

    // -----------------------------------------------------------------------
    // Cues de seleção/UI: um som curto por grupo (personagem, mapa, aba...).
    // Trocar de opção no mesmo grupo desvanece a voz anterior em 35 ms; jamais
    // há duas assinaturas do mesmo grupo tocando junto.
    // -----------------------------------------------------------------------
    cue(name, group, opts) {
      if (!this.ctx || !this.master || !AudioState.sfxAudible()) return null;
      const key = group || name;
      const prev = this.cues.get(key);
      if (prev && !prev.stopped) this.stopNode(prev, 0.035);
      const handle = this.play(name, opts);
      if (handle) this.cues.set(key, handle);
      return handle;
    },

    stopCue(group, fade) {
      const h = this.cues.get(group);
      if (!h) return;
      this.cues.delete(group);
      if (!h.stopped) this.stopNode(h, fade == null ? 0.06 : fade);
    },

    // Animações do card de mapa: fogo ao ativar o difícil, água ao desligar.
    mapFrame(kind) {
      return this.cue(kind === 'water' ? 'waterFrame' : 'fireFrame', 'mapFrame');
    },

    selChar(id) {
      const key = id === 'neve' ? 'selCharNeve' : id === 'maga' ? 'selCharMaga' : id === 'lancador' ? 'selCharLancador' : id === 'revenante' ? 'selCharRevenant' : 'selCharRobo';
      return this.cue(key, 'selChar');
    },
    selMap(id) {
      return this.cue(cleanMapId(id) === 'campos-gramados' ? 'selMapMeadow' : cleanMapId(id) === 'laboratorio-abandonado' ? 'selMapLab' : 'selMapVoltaic', 'selMap');
    },
    selRoom() {
      return this.cue('selRoom', 'selRoom');
    },
    selBot(level) {
      const key = level === 'easy' ? 'selBotEasy' : level === 'hard' ? 'selBotHard' : 'selBotMedium';
      return this.cue(key, 'selBot');
    },
    selTab() { return this.cue('selTab', 'selTab'); },
    selPill() { return this.cue('selPill', 'selPill'); },
    selToggle(on) { return this.cue(on ? 'selToggleOn' : 'selToggleOff', 'selToggle'); },
    selTime() { return this.cue('selTime', 'selTime'); },
    uiConfirm() { return this.cue('uiConfirm', 'uiConfirm'); },
    selUnavailable() { return this.cue('selUnavailable', 'selUnavailable'); },

    ui(name) {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      this.unlock();
      this.play(name, { force: true, bus: this.uiBus });
    },

    drop() { this.play('drop'); },
    boom() { this.play('boom'); },
    // Efeitos sintetizados das habilidades (sem arquivos extras): ondas curtas
    // de osciladores para escudo, congelamento, empurrão, teleporte e recusa.
    synth(kind, delay) {
      if (!this.ctx || !this.master || !AudioState.sfxAudible()) return;
      try {
        const ctx = this.ctx;
        const t0 = ctx.currentTime + 0.005 + Math.max(0, delay || 0);
        const specs = {
          cast: [[520, 780, 0.12, 'triangle', 0.16]],
          shield: [[300, 720, 0.22, 'sine', 0.2], [900, 1250, 0.16, 'triangle', 0.1]],
          freeze: [[1320, 1760, 0.16, 'sine', 0.16], [990, 1320, 0.2, 'triangle', 0.1]],
          push: [[180, 420, 0.11, 'sawtooth', 0.12]],
          blink: [[980, 320, 0.18, 'sine', 0.18], [1540, 660, 0.16, 'triangle', 0.08]],
          deny: [[220, 150, 0.16, 'square', 0.1]],
          gem: [[1400, 220, 0.28, 'sawtooth', 0.13], [880, 160, 0.26, 'triangle', 0.12]],
          // v1.8: reserva sintetizada do impacto do raio, usada só enquanto
          // raio_atingir.ogg / trovao.ogg ainda não estão decodificados.
          bolt: [[72, 34, 0.55, 'sawtooth', 0.24], [1500, 160, 0.2, 'square', 0.11], [430, 68, 0.34, 'triangle', 0.16]],
          thunder: [[92, 40, 2.2, 'sawtooth', 0.16], [62, 36, 2.8, 'triangle', 0.24], [150, 50, 0.9, 'triangle', 0.12]],
          // Eventos de Campos Gramados (sem arquivos novos; síntese curta):
          // rajada de vento (ruído grave que sobe e some) e a borboleta ladra
          // (roubo/largada/morte), disparados pelo fx do snapshot.
          gust: [[170, 430, 0.55, 'sawtooth', 0.035], [260, 150, 0.5, 'triangle', 0.05]],
          thiefSteal: [[740, 1240, 0.1, 'triangle', 0.11], [1240, 620, 0.13, 'sine', 0.07]],
          thiefDrop: [[360, 200, 0.12, 'sine', 0.11], [180, 120, 0.1, 'triangle', 0.06]],
          thiefDie: [[660, 150, 0.22, 'triangle', 0.12], [220, 90, 0.2, 'sine', 0.08]],
          // v1.9: Lançador — pega a bomba, arremessa (whoosh), pousa e cancela.
          throwGrab: [[420, 760, 0.09, 'triangle', 0.12], [900, 1300, 0.07, 'sine', 0.08]],
          throwFly: [[240, 620, 0.26, 'sawtooth', 0.055], [520, 980, 0.22, 'triangle', 0.075]],
          throwLand: [[180, 90, 0.12, 'sine', 0.14], [120, 70, 0.1, 'triangle', 0.08]],
          throwCancel: [[520, 380, 0.09, 'sine', 0.1], [300, 220, 0.08, 'triangle', 0.06]],
        };
        const list = specs[kind] || specs.cast;
        for (let i = 0; i < list.length; i++) {
          const [f0, f1, dur, type, vol] = list[i];
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          const st = t0 + i * 0.045;
          osc.type = type;
          osc.frequency.setValueAtTime(f0, st);
          osc.frequency.exponentialRampToValueAtTime(Math.max(30, f1), st + dur);
          g.gain.setValueAtTime(0.0001, st);
          g.gain.exponentialRampToValueAtTime(vol, st + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0001, st + dur);
          osc.connect(g);
          g.connect(this.sfxBus || this.master);
          this.track({ src: osc, gain: g, oneShot: true });
          osc.start(st);
          osc.stop(st + dur + 0.02);
        }
      } catch (_) {
        /* ignora */
      }
    },
    // v1.8: impacto do Raio da Arena Voltaica. O estalo do raio toca na hora
    // (raio_atingir.ogg), o trovão entra ~100 ms depois (trovao.ogg) e a gema
    // continua por cima. Enquanto um arquivo não estiver decodificado, usa a
    // síntese de reserva e dispara o carregamento para os próximos raios.
    boltStrike() {
      if (!this.ctx || !this.master || !AudioState.sfxAudible()) return;
      if (this.buffers.has('boltStrike')) {
        this.play('boltStrike');
      } else {
        this.load('boltStrike');
        this.synth('bolt');
      }
      if (this.buffers.has('thunder')) {
        this.play('thunder', { delay: BOLT_THUNDER_DELAY });
      } else {
        this.load('thunder');
        this.synth('thunder', BOLT_THUNDER_DELAY);
      }
      this.synth('gem');
    },
    brick() { this.play('brick'); },
    pickup(kind) {
      this.play(
        kind === 'f' ? 'pickup_f' : kind === 'b' ? 'pickup_b' : kind === 'n' ? 'pickup_b' : 'pickup_s'
      );
    },
    burn() { this.play('burn'); },
    die() { this.play('die'); },
    seal() { this.play('seal'); },
    // SFX do evento do Laboratório Abandonado (fx do snapshot: labArrive,
    // labStart, labPowerDown, labPowerRestore).
    labArrive() { this.play('labArrive'); },
    labDoor() { this.play('labDoor'); },
    labPowerDown() { this.play('labPowerDown'); },
    labPowerRestore() { this.play('labPowerRestore'); },
    revShoot() { this.play('revShoot'); },
    revHit() { this.play('revHit'); },
    revDisintegrate() { this.play('revDisintegrate'); },
    revCharge() { this.play('revCharge'); },
    tick() { this.play('tick'); },
    // Prévia das barras de volume: usa volume_preview.ogg (um "toc" curto e
    // macio), no máximo UMA voz por vez, com intervalo mínimo de 100 ms e uma
    // prévia final garantida para o último valor (trailing). O ganho sai
    // direto no alvo da faixa × master, fora do compressor, então cada faixa
    // reflete seu próprio mudo e 0% fica em silêncio. O tick.ogg do relógio
    // não é mais usado aqui.
    previewLevel(ch) {
      const master = AudioState.masterTarget();
      const channel = ch === 'music' ? AudioState.musicTarget() : ch === 'sfx' ? AudioState.sfxTarget() : 1;
      const cue = SOUND_GAIN.volumePreview != null ? SOUND_GAIN.volumePreview : 1;
      return cue * master * channel;
    },

    playPreview(ch) {
      if (!this.ctx) return false;
      const vol = this.previewLevel(ch);
      if (!(vol > 0.0001)) return false;
      const buf = this.buffers.get('volumePreview');
      if (!buf) {
        this.load('volumePreview');
        return false;
      }
      try {
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        g.gain.value = vol;
        src.connect(g);
        g.connect(ctx.destination);
        const active = this.previewNodes;
        active.push(src);
        src.onended = () => {
          const i = active.indexOf(src);
          if (i !== -1) active.splice(i, 1);
        };
        src.start(0);
        return true;
      } catch (_) {
        return false;
      }
    },

    previewVolume(ch) {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      this.unlock();
      if (!(this.previewLevel(ch) > 0.0001)) {
        // 0% ou faixa muda: qualquer prévia pendente é descartada.
        this.previewDirty = false;
        if (this.previewTimer) {
          clearTimeout(this.previewTimer);
          this.previewTimer = 0;
        }
        return;
      }
      this.previewDirty = true;
      this.previewCh = ch;
      // Relógio monotônico de parede: o intervalo mínimo é entre disparos
      // reais de start(), mesmo com o AudioContext suspenso (currentTime parado).
      const now = performance.now() / 1000;
      if (now - this.previewLastAt >= AUDIO_PREVIEW_MIN_GAP) {
        if (this.playPreview(ch)) {
          this.previewDirty = false;
          this.previewLastAt = now;
          // Já tocou agora: um trailing ainda armado dispararia 1–20 ms depois
          // (timer atrasado no event loop) e colaria duas vozes; cancela.
          if (this.previewTimer) {
            clearTimeout(this.previewTimer);
            this.previewTimer = 0;
          }
        }
        return;
      }
      // Dentro do intervalo: agenda UMA prévia trailing com o último valor.
      if (this.previewTimer) return;
      const queueTrailing = () => {
        const wait = Math.max(0.01, AUDIO_PREVIEW_MIN_GAP - (performance.now() / 1000 - this.previewLastAt));
        this.previewTimer = setTimeout(() => {
          this.previewTimer = 0;
          if (!this.previewDirty || !this.ctx) return;
          const targetCh = this.previewCh;
          if (!(this.previewLevel(targetCh) > 0.0001)) {
            this.previewDirty = false;
            return;
          }
          const at = performance.now() / 1000;
          if (at - this.previewLastAt < AUDIO_PREVIEW_MIN_GAP) {
            // O timer acordou antes do intervalo real: reagenda em vez de tocar.
            queueTrailing();
            return;
          }
          if (this.playPreview(targetCh)) {
            this.previewDirty = false;
            this.previewLastAt = at;
          }
        }, Math.ceil(wait * 1000) + 2);
      };
      queueTrailing();
    },
    roundWin() { this.play('roundWin'); },
    roundLose() { this.play('roundLose'); },
    // Jingle de derrota: fica rastreado como o de vitória para parar na hora
    // em que o anfitrião começa outra partida ou o jogador sai da partida.
    loseGame() {
      this.stopDefeat(0);
      this.defeatNode = this.play('loseGame');
    },
    charSelect() { this.play('charSelect'); },
    shieldBreak() { this.play('shieldBreak'); },
    shieldEnd() { this.play('shieldEnd'); },
    swapAlert() { this.play('swapAlert'); },
  };
