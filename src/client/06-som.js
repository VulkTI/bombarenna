  // =========================================================================
  // Som (WebAudio): efeitos, música da partida e loop de vitória em OGG
  // Os arquivos ficam em public/assets/audio/*.ogg (servidos em /assets/audio/*.ogg;
  // /sons/*.ogg continua como alias legado) e são decodificados uma única vez.
  // =========================================================================
  const SOUND_FILES = {
    drop: 'assets/audio/bomba_plantar.ogg',
    boom: 'assets/audio/bomba_explodir.ogg',
    brick: 'assets/audio/tijolo_quebrar.ogg',
    pickup_f: 'assets/audio/powerup_alcance.ogg',
    pickup_b: 'assets/audio/powerup_bomba.ogg',
    pickup_s: 'assets/audio/powerup_velocidade.ogg',
    burn: 'assets/audio/powerup_queimar.ogg',
    die: 'assets/audio/jogador_morrer.ogg',
    seal: 'assets/audio/arena_fechar.ogg',
    tick: 'assets/audio/tick.ogg',
    roundWin: 'assets/audio/rodada_vitoria.ogg',
    roundLose: 'assets/audio/rodada_derrota.ogg',
    champion: 'assets/audio/jogo_vitoria.ogg',
    loseGame: 'assets/audio/jogo_derrota.ogg',
    soundOn: 'assets/audio/som_ligar.ogg',
    charSelect: 'assets/audio/selecao_personagem.ogg',
    shieldBreak: 'assets/audio/escudo_quebrar.ogg',
    shieldEnd: 'assets/audio/escudo_expirar.ogg',
    swapAlert: 'assets/audio/alerta_troca.ogg',
    music: 'assets/audio/bombarena_partida.ogg',
    // Trilha própria de Campos Gramados ("Brisa entre Flores", 108 BPM, Dó
    // maior, 48 compassos em loop perfeito); os demais mapas seguem com a
    // música clássica da partida (Ré menor, 144 BPM). A escolha é por mapa
    // em Sound.musicTrack().
    musicMeadow: 'assets/audio/bombarena_campos_gramados.ogg',
    // v1.8: impacto do Raio da Arena Voltaica — estalo do raio + trovão
    // (gerados por scripts/gen-sons-raio.py).
    boltStrike: 'assets/audio/raio_atingir.ogg',
    thunder: 'assets/audio/trovao.ogg',
    // v1.9: leito de ventania da Rajada de Vento (Campos Gramados) — loop
    // perfeito de 5,0 s gerado por sons/fontes/gerar_rajada_vento.py e tocado
    // em loop por Sound.setGust() enquanto `event.gust.active` (ver gustAudioTarget).
    gust: 'assets/audio/rajada_vento.ogg',
  };
  // Ganhos relativos sugeridos em sons/LEIA-ME.md
  const SOUND_GAIN = {
    drop: 0.6, boom: 1.0, brick: 0.5,
    pickup_f: 0.55, pickup_b: 0.55, pickup_s: 0.55, burn: 0.5,
    die: 0.65, seal: 0.75, tick: 1.0,
    roundWin: 0.65, roundLose: 0.5, champion: 0.8, loseGame: 0.7,
    // A música da partida é contínua e com pico cheio; fica bem abaixo dos
    // efeitos para não abafar explosões, bombas e avisos.
    // v1.5.2.4: som_ligar.ogg fica só para o botão de som da topbar; ao
    // desligar não toca nada (o som de desligar foi removido) e os botões de
    // mudo das faixas do modal de áudio não disparam aviso sonoro.
    soundOn: 0.65,
    // v1.4.1: seleção de personagem bem suave; escudo estilhaçando / expirando
    charSelect: 0.38, shieldBreak: 0.8, shieldEnd: 0.62,
    // v1.5.1: alerta suave de pedido de troca de lugar (pico -7 dBFS já é discreto)
    swapAlert: 0.5,
    music: 0.25,
    // A trilha de Campos Gramados foi masterizada no mesmo nível percebido
    // da música clássica (≈ −14,5 LUFS-I contra −14,1 LUFS-I), então usa o
    // mesmo ganho para não abafar nem sumir atrás dos efeitos.
    musicMeadow: 0.25,
    // v1.8: estalo seco do raio (pico −1,1 dBFS) e trovão encorpado de 3,4 s;
    // o trovão fica um pouco abaixo para não abafar a gema nem os outros SFX.
    boltStrike: 0.95, thunder: 0.8,
    // v1.9: ventania da Rajada de Vento (pico −1,4 dBFS, ~−16 LUFS-I). Ganho
    // base do loop; o volume efetivo é SOUND_GAIN.gust × nível 0..1 da rajada
    // (potência × envelope suave) em Sound.setGust(), pelo barramento de SFX.
    // Fica ~9 dB acima da música (0,25) e abaixo dos impactos (0,8–1,0).
    gust: 0.6,
  };
  const MASTER_GAIN = 0.85;
  // v1.8: atraso do trovão em relação ao estalo do raio (s).
  const BOLT_THUNDER_DELAY = 0.1;

  // v1.5: preferências de áudio (volume geral, música e efeitos + mudo por
  // faixa). O mudo geral continua sendo S.soundOn (sincronizado com a chave
  // antiga bombarena_sound). Persistido em localStorage.
  const AUDIO_KEY = 'bombarena_audio_v1';
  const clampVol = (v, fallback = 100) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  };
  const AudioState = {
    master: 100,
    music: 100,
    sfx: 100,
    muteMusic: false,
    muteSfx: false,
    load() {
      let o = null;
      try {
        o = JSON.parse(storeGet(AUDIO_KEY) || 'null');
      } catch (_) {
        o = null;
      }
      if (o && typeof o === 'object') {
        this.master = clampVol(o.master, 100);
        this.music = clampVol(o.music, 100);
        this.sfx = clampVol(o.sfx, 100);
        this.muteMusic = !!o.muteMusic;
        this.muteSfx = !!o.muteSfx;
        if (typeof o.soundOn === 'boolean') S.soundOn = o.soundOn;
      }
    },
    save() {
      storeSet(
        AUDIO_KEY,
        JSON.stringify({
          master: this.master,
          music: this.music,
          sfx: this.sfx,
          muteMusic: this.muteMusic,
          muteSfx: this.muteSfx,
          soundOn: !!S.soundOn,
        })
      );
      storeSet('bombarena_sound', S.soundOn ? '1' : '0');
    },
    masterTarget() {
      if (!S.soundOn) return 0;
      return MASTER_GAIN * (this.master / 100);
    },
    sfxTarget() {
      return this.muteSfx ? 0 : this.sfx / 100;
    },
    musicTarget() {
      return this.muteMusic ? 0 : this.music / 100;
    },
    sfxAudible() {
      return !!S.soundOn && !this.muteSfx && this.master > 0 && this.sfx > 0;
    },
  };

  const Sound = {
    ctx: null,
    master: null,
    sfxBus: null,
    musicBus: null,
    uiBus: null,
    out: null,
    buffers: new Map(),
    loading: new Map(),
    previewTickNodes: [],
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
        const master = ctx.createGain();
        master.gain.value = AudioState.masterTarget();
        this.master = master;
        let out = master;
        if (typeof ctx.createDynamicsCompressor === 'function') {
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = -14;
          comp.knee.value = 22;
          comp.ratio.value = 5;
          comp.attack.value = 0.003;
          comp.release.value = 0.18;
          master.connect(comp);
          out = comp;
        }
        out.connect(ctx.destination);
        this.out = out;
        // Barramentos separados: efeitos (sfxBus) e música (musicBus) passam
        // pelo master; os avisos de interface (uiBus) tocam sempre para o
        // jogador ouvir o retorno ao ligar/desligar o som.
        const sfx = ctx.createGain();
        sfx.gain.value = AudioState.sfxTarget();
        sfx.connect(master);
        this.sfxBus = sfx;
        const music = ctx.createGain();
        music.gain.value = AudioState.musicTarget();
        music.connect(master);
        this.musicBus = music;
        const ui = ctx.createGain();
        ui.gain.value = 1;
        ui.connect(ctx.destination);
        this.uiBus = ui;
      } catch (_) {
        this.ctx = null;
        this.master = null;
        this.sfxBus = null;
        this.musicBus = null;
        this.uiBus = null;
        this.out = null;
        return;
      }
      // Pré-carrega todos os arquivos (o contexto pode começar suspenso; o
      // decode funciona e o resume acontece no primeiro gesto do usuário).
      for (const name of Object.keys(SOUND_FILES)) this.load(name);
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
      const url = SOUND_FILES[name];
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

    // Chave da trilha conforme o mapa ativo da sala: Campos Gramados tem
    // música própria; Arena Voltaica e qualquer outro mapa usam a clássica.
    musicTrack() {
      return cleanMapId(activeMapId()) === 'campos-gramados' ? 'musicMeadow' : 'music';
    },

    onBufferReady(name) {
      // O buffer que terminou de decodificar só inicia a trilha se for o da
      // faixa do mapa ativo; o outro fica pronto para uma eventual troca.
      if (name === this.musicTrack() && this.musicWanted && !this.musicNode) this.startMusic();
      // v1.9: ventania — se o OGG chegou com a rajada já em andamento (ou o
      // áudio só foi desbloqueado depois), o loop entra no nível pedido.
      if (name === 'gust' && this.gustWanted && !this.gustNode) this.setGust(this.gustLevel);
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
    },

    // Para TODOS os sons em reprodução no instante (música, jingles, efeitos
    // já disparados, trovão atrasado e sínteses): usado ao sair da partida.
    stopAll(fade) {
      this.stopAllLoops(fade == null ? 0 : fade);
      for (const h of Array.from(this.active)) this.stopNode(h, fade == null ? 0 : fade);
      for (const src of this.previewTickNodes.splice(0)) {
        try { src.stop(); } catch (_) { /* já parado */ }
      }
      if (fade == null) this.active.clear();
    },

    setEnabled(on) {
      if (!this.ctx || !this.master) return;
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(on ? AudioState.masterTarget() : 0, t, 0.025);
    },

    // v1.5: aplica volumes/mudos das três faixas (geral, música e efeitos) com
    // rampa curta para não estalar.
    applyAudio(tau) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const tc = Math.max(0.01, tau == null ? 0.03 : tau);
      const ramp = (param, value) => {
        if (!param) return;
        try {
          param.cancelScheduledValues(t);
          param.setTargetAtTime(value, t, tc);
        } catch (_) {
          /* ignora */
        }
      };
      if (this.master) ramp(this.master.gain, AudioState.masterTarget());
      if (this.sfxBus) ramp(this.sfxBus.gain, AudioState.sfxTarget());
      if (this.musicBus) ramp(this.musicBus.gain, AudioState.musicTarget());
    },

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
    tick() { this.play('tick'); },
    // v1.5.2.4: prévia do tique nas barras de volume. O ganho usa direto o
    // alvo da faixa (geral, música ou efeitos) e o master, então o tique já
    // sai no volume novo mesmo antes da rampa curta de applyAudio terminar:
    // arrastar até 0 fica em silêncio, e cada faixa reflete seu próprio mudo.
    previewTick(ch) {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      this.unlock();
      const dest = this.out || this.master;
      if (!dest) return;
      const master = AudioState.masterTarget();
      const channel = ch === 'music' ? AudioState.musicTarget() : ch === 'sfx' ? AudioState.sfxTarget() : 1;
      const vol = (SOUND_GAIN.tick != null ? SOUND_GAIN.tick : 1) * master * channel;
      if (!(vol > 0.0001)) return;
      const buf = this.buffers.get('tick');
      if (!buf) {
        this.load('tick');
        return;
      }
      try {
        const ctx = this.ctx;
        // v1.6.1: no máximo 6 tick.ogg simultâneos ao arrastar as barras de
        // volume; o mais antigo cede lugar para o mais novo.
        const active = this.previewTickNodes;
        while (active.length >= 6) {
          const old = active.shift();
          try { old.stop(); } catch (_) { /* já parado */ }
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        g.gain.value = vol;
        src.connect(g);
        g.connect(dest);
        active.push(src);
        src.onended = () => {
          const i = active.indexOf(src);
          if (i !== -1) active.splice(i, 1);
        };
        src.start(0);
      } catch (_) {
        /* ignora */
      }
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

  function soundUnlock() {
    Sound.unlock();
  }

  // Mantém a trilha de acordo com a fase da partida: música só durante a
  // partida (jogando ou entre rodadas) e para quando alguém vence; no fim do
  // jogo o campeão ouve jogo_vitoria uma única vez (sem loop).
  function syncMatchAudio(snap) {
    if (!snap) {
      Sound.stopAll(0);
      return;
    }
    const inGame = S.screen === 'game';
    if (inGame && (snap.phase === 'playing' || snap.phase === 'roundEnd')) {
      // Nova partida (inclusive quando o anfitrião reinicia logo após o
      // fim de jogo): corta vitória/derrota e começa a trilha do zero.
      Sound.stopVictory(0);
      Sound.stopDefeat(0);
      Sound.startMusic();
    } else {
      Sound.stopMusic();
      if (!(inGame && snap.phase === 'matchEnd')) Sound.stopDefeat();
    }
    if (inGame && snap.phase === 'matchEnd') {
      const won = !!(S.you && snap.championId && snap.championId === S.you.id);
      if (won) Sound.startVictory();
      else Sound.stopVictory();
    } else {
      Sound.stopVictory();
    }
  }

