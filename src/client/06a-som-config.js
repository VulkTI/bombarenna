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
    // maior, 48 compassos em loop perfeito).
    musicMeadow: 'assets/audio/bombarena_campos_gramados.ogg',
    // Trilha própria da Arena Voltaica ("Tempestade Âmbar", 135 BPM, Ré menor,
    // 60 compassos em loop perfeito). A escolha é por mapa em Sound.musicTrack().
    musicVoltaic: 'assets/audio/bombarena_arena_voltaica.ogg',
    // Trilha própria do Laboratório Abandonado ("Ecos da Geleira", 126 BPM,
    // Sol bemol menor, 60 compassos em loop perfeito). Escolhida por mapa em
    // Sound.musicTrack().
    musicLab: 'assets/audio/bombarena_laboratorio_abandonado.ogg',
    // v1.8: impacto do Raio da Arena Voltaica — estalo do raio + trovão
    // (gerados por scripts/gen-sons-raio.py).
    boltStrike: 'assets/audio/raio_atingir.ogg',
    thunder: 'assets/audio/trovao.ogg',
    // v1.9: leito de ventania da Rajada de Vento (Campos Gramados) — loop
    // perfeito de 5,0 s gerado por sons/fontes/gerar_rajada_vento.py e tocado
    // em loop por Sound.setGust() enquanto `event.gust.active` (ver gustAudioTarget).
    gust: 'assets/audio/rajada_vento.ogg',
    // Evento do Laboratório Abandonado (`lab-blizzard`): leito contínuo de
    // nevasca (loop exato de 16 s), SFX de chegada (2 s antes do evento),
    // porta blindada fechando, queda de energia e religamento — gerados por
    // sons/fontes/gerar_nevasca_loop.py e
    // sons/fontes/novos/gerar_evento_laboratorio.py.
    blizzard: 'assets/audio/nevasca_loop.ogg',
    labArrive: 'assets/audio/nevasca_chegando.ogg',
    labDoor: 'assets/audio/porta_lab_fechar.ogg',
    labPowerDown: 'assets/audio/laboratorio_energia_cair.ogg',
    labPowerRestore: 'assets/audio/laboratorio_energia_voltar.ogg',
    // Animações do card de mapa (modo difícil): fogo ao ativar, água ao apagar.
    fireFrame: 'assets/audio/fogo_moldura.ogg',
    waterFrame: 'assets/audio/agua_moldura.ogg',
    // Assinaturas de seleção de personagem (uma por personagem).
    selCharRobo: 'assets/audio/sel_personagem_robo.ogg',
    selCharNeve: 'assets/audio/sel_personagem_neve.ogg',
    selCharMaga: 'assets/audio/sel_personagem_maga.ogg',
    selCharLancador: 'assets/audio/sel_personagem_lancador.ogg',
    selCharRevenant: 'assets/audio/sel_personagem_revenante.ogg',
    // Revenante — Tiro Desintegrador (disparo, impacto, desintegração e carga)
    revShoot: 'assets/audio/revenante_disparo.ogg',
    revHit: 'assets/audio/revenante_impacto.ogg',
    revDisintegrate: 'assets/audio/revenante_desintegrar.ogg',
    revCharge: 'assets/audio/revenante_carregar.ogg',
    // Assinaturas de seleção de mapa (uma por mapa).
    selMapVoltaic: 'assets/audio/sel_mapa_arena_voltaica.ogg',
    selMapMeadow: 'assets/audio/sel_mapa_campos_gramados.ogg',
    selMapLab: 'assets/audio/sel_mapa_laboratorio.ogg',
    // Seletores de sala (visibilidade), bots e UI genérica.
    // Pública, Código e Privada compartilham a mesma assinatura sonora.
    selRoom: 'assets/audio/sel_sala.ogg',
    selBotEasy: 'assets/audio/sel_bot_facil.ogg',
    selBotMedium: 'assets/audio/sel_bot_medio.ogg',
    selBotHard: 'assets/audio/sel_bot_dificil.ogg',
    selTab: 'assets/audio/sel_aba.ogg',
    selPill: 'assets/audio/sel_pilula.ogg',
    selToggleOn: 'assets/audio/sel_toggle_on.ogg',
    selToggleOff: 'assets/audio/sel_toggle_off.ogg',
    selTime: 'assets/audio/sel_tempo.ogg',
    uiConfirm: 'assets/audio/ui_confirmar.ogg',
    selUnavailable: 'assets/audio/sel_indisponivel.ogg',
    // Prévias das barras de volume: "toc" curto e macio, uma voz por vez,
    // sem o tick metálico do relógio (tick.ogg segue só na contagem/pedidos).
    volumePreview: 'assets/audio/volume_preview.ogg',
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
    musicVoltaic: 0.25,
    // "Ecos da Geleira" foi masterizada no mesmo nível percebido das demais
    // trilhas (~-14,5 LUFS-I, pico <= -1 dBFS): mesmo ganho 0,25.
    musicLab: 0.25,
    // v1.8: estalo seco do raio (pico −1,1 dBFS) e trovão encorpado de 3,4 s;
    // o trovão fica um pouco abaixo para não abafar a gema nem os outros SFX.
    boltStrike: 0.95, thunder: 0.8,
    // v1.9: ventania da Rajada de Vento (pico −1,4 dBFS, ~−16 LUFS-I). Ganho
    // base do loop; o volume efetivo é SOUND_GAIN.gust × nível 0..1 da rajada
    // (potência × envelope suave) em Sound.setGust(), pelo barramento de SFX.
    // Fica ~9 dB acima da música (0,25) e abaixo dos impactos (0,8–1,0).
    gust: 0.6,
    // Nevasca do Laboratório: leito contínuo (loop de 16 s, pico -1 dBFS) no
    // barramento de SFX, com o nível 0..1 vindo de blizzardAudioTarget().
    // v2: era 0,56 e ficava alto demais por padrão (vento contínuo mascarava
    // os SFX); agora 0,16 (~-11 dB), bem abaixo de impactos e da ventania.
    blizzard: 0.16,
    // Chegada da nevasca (vento subindo + rajada), porta blindada fechando
    // (impacto pesado), queda de energia e religamento (pico -1 dBFS):
    // ganhos na mesma faixa de seal/boom. A chegada foi reduzida junto com o
    // leito para emendar sem salto de volume.
    labArrive: 0.55, labDoor: 0.9, labPowerDown: 0.8, labPowerRestore: 0.7,
    // Animações do card de mapa e assinaturas de seleção (UI pelo sfxBus:
    // respeitam volume/mudo de efeitos e o master).
    fireFrame: 0.62, waterFrame: 0.62,
    selCharRobo: 0.55, selCharNeve: 0.55, selCharMaga: 0.55, selCharLancador: 0.55, selCharRevenant: 0.55,
    revShoot: 0.8, revHit: 0.8, revDisintegrate: 0.75, revCharge: 0.6,
    selMapVoltaic: 0.55, selMapMeadow: 0.55, selMapLab: 0.55,
    selRoom: 0.50,
    selBotEasy: 0.50, selBotMedium: 0.50, selBotHard: 0.50,
    selTab: 0.45, selPill: 0.42, selToggleOn: 0.45, selToggleOff: 0.45,
    selTime: 0.50, uiConfirm: 0.55, selUnavailable: 0.45,
    // A prévia de volume é multiplicada pelo alvo do master e da faixa em
    // Sound.previewLevel (não passa pelo compressor).
    volumePreview: 1.0,
  };
  // Trim fixo antes da dinâmica: preserva o ganho que o antigo master
  // (MASTER_GAIN × volume geral) entregava ao compressor. Os faders do usuário
  // (geral, música, efeitos) ficam DEPOIS da dinâmica, então arrastá-los não
  // altera o quanto o compressor atua.
  const MASTER_GAIN = 0.85;
  // Intervalo mínimo entre prévias de volume (s): a prévia dura ~60 ms, então
  // nunca há duas vozes sobrepostas.
  const AUDIO_PREVIEW_MIN_GAP = 0.10;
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
    // Fader geral (0..1): já sem o trim fixo, que agora vive antes do
    // compressor. Zero quando o som geral está desligado.
    masterTarget() {
      if (!S.soundOn) return 0;
      return this.master / 100;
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
    musicAudible() {
      return !!S.soundOn && !this.muteMusic && this.master > 0 && this.music > 0;
    },
  };
