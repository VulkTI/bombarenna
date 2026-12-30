  // =========================================================================
  // Som (WebAudio) — configuração, volumes persistidos e estado
  // Arquivos, ganhos, AudioState e clampVol.
  // =========================================================================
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
