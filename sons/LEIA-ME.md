# Sons do BombArena

Efeitos sonoros sintetizados do zero (sem samples) com a skill `procedural-audio`, no mesmo
espírito da trilha `bombarena_partida.ogg` (144 BPM, Ré menor): power-ups e jingles puxam
para Ré maior/Re menor para combinar com a música. Em **Campos Gramados**, a trilha própria
`bombarena_campos_gramados.ogg` ("Brisa entre Flores", pastoral-arcade, 108 BPM, Dó maior) toca
num clima de prado ensolarado, em contraste com o synthwave da trilha clássica usada nos demais
mapas. Em **Arena Voltaica**, a trilha própria `bombarena_arena_voltaica.ogg` ("Tempestade
Âmbar", electro-industrial, 135 BPM, Ré menor) substitui a clássica e fecha o contraste com o
prado: tempestade elétrica e industrial, também em loop perfeito de 60 compassos. No
**Laboratório Abandonado**, a trilha própria `bombarena_laboratorio_abandonado.ogg` ("Ecos da
Geleira", coldwave/sci-fi arcade, 126 BPM, Fá sustenido menor) acompanha o laboratório na
geleira; o evento `lab-blizzard` traz a nevasca em loop (`nevasca_loop.ogg`), a chegada da
tempestade 2 s antes (`nevasca_chegando.ogg`) e mais três SFX próprios, e a seleção do mapa tem
assinatura gelada (`sel_mapa_laboratorio.ogg`).

## Estrutura

```
bomberman/sons/
  ../public/assets/audio/<nome>.ogg   OGG Vorbis 44,1 kHz — usados pelo jogo, servidos em /assets/audio/*.ogg (/sons/*.ogg é alias legado)
  fontes/             scores .song dos jingles e das quatro músicas + gerar_sons.py, gerar_musica_voltaica.py, gerar_musica_laboratorio.py, gerar_rajada_vento.py e gerar_nevasca_loop.py
  fontes/novos/       geradores independentes dos efeitos/assinaturas de UI v1.11 (+ scores .song de ui_confirmar e sel_mapa_campos), do evento do Laboratório (gerar_evento_laboratorio.py) e da assinatura sel_mapa_laboratorio
  LEIA-ME.md
```

O jogo usa **somente OGG** (`bomberman/public/assets/audio/*.ogg`, 44,1 kHz, mono para sons do mundo e
estéreo para jingles/UI/música). Os antigos `.mp3` foram removidos do projeto. A pasta `sons/`
fica na raiz do jogo (`bomberman/`), junto de `public/`, `server.js` e `README.md`.

## Lista de sons

| Arquivo | Chave/método no `Sound` (`game.js`) | Quando toca no jogo | Construção | Duração | Canais |
| --- | --- | --- | --- | --- | --- |
| `powerup_alcance` | `Sound.pickup('f')` | `fx.k === 'pickup'` com `kind === 'f'` (🔥 +alcance) | receita `powerup` (base D5) + crepitar de fogo | 0,81 s | mono |
| `powerup_bomba` | `Sound.pickup('b')` | `fx.k === 'pickup'` com `kind === 'b'` (💣 +bomba) | receita `pickup` (base A4) + baque grave | 0,55 s | mono |
| `powerup_velocidade` | `Sound.pickup('s')` | `fx.k === 'pickup'` com `kind === 's'` (⚡ +velocidade) | receita `powerup` curta e aguda (`--pitch 4`) | 0,42 s | mono |
| `powerup_queimar` | `Sound.burn()` | `fx.k === 'burn'` (power-up queimado por uma chama) | estouro curto + crepitar de fogo | 0,42 s | mono |
| `bomba_plantar` | `Sound.drop()` | `fx.k === 'drop'` (bomba plantada) | baque surdo + clique de gatilho | 0,20 s | mono |
| `bomba_explodir` | `Sound.boom()` | `fx.k === 'boom'` (explosão; até 3 por quadro) | receita `explosion` (low 60, 1,05 s) | 1,05 s | mono |
| `tijolo_quebrar` | `Sound.brick()` | `fx.k === 'brick'` (tijolo destruído; até 5 por quadro) | estilhaço + mini explosão + impacto | 0,42 s | mono |
| `parede_sumir` | (sem uso na v1.6) | não toca: o evento de abertura de paredes fixas (`unwall`) foi removido na v1.6; o arquivo continua na pasta por compatibilidade | estilhaço cristalino + mini explosão + impacto | 0,41 s | mono |
| `arena_fechar` | `Sound.seal()` | `fx.k === 'shrink'` (arena fecha pelas bordas após 60 s) | impacto grave + portão pesado fechando | 1,00 s | mono |
| `escudo_quebrar` | `Sound.shieldBreak()` | `fx.k === 'shieldBreak'` (Campo de Força do Robô absorve 1 explosão e se estilhaça) | estilhaço de vidro em duas camadas (`glass_break` base 3100 e 1900) + baque grave (`impact` low 135) | 0,51 s | mono |
| `escudo_expirar` | `Sound.shieldEnd()` | `fx.k === 'shieldEnd'` (Campo de Força do Robô expira naturalmente, sem ser atingido) | sino descendente F#5→D5→A4 (triangle + sine grave A3) + chirp `teleport` discreto (`--pitch -10`); pico −4 dBFS | 0,84 s | mono |
| `jogador_morrer` | `Sound.die()` | `fx.k === 'die'` (jogador explodiu ou foi esmagado) | receita `death` (frase 8-bit descendente) | 0,99 s | mono |
| `tick` | `Sound.tick()` | contagem 3‑2‑1 da rodada e pedido de entrada na sala (não é mais a prévia das barras de volume) | tique de relógio mecânico (`fontes/tick.song`, pico −7 dBFS): estalo de ruído (1,7–6,5 kHz) + ressonâncias metálicas FM (1.980 Hz e 3.400 Hz) + baque grave ~270 Hz | 0,08 s | estéreo |
| `rodada_vitoria` | `Sound.roundWin()` | **Vitória da rodada**: `fx.k === 'roundEnd'`, `phase !== 'matchEnd'`, você venceu | receita `level_up` (base D5, fanfarra + sinos) | 1,26 s | estéreo |
| `rodada_derrota` | `Sound.roundLose()` | **Derrota da rodada**: `fx.k === 'roundEnd'`, `phase !== 'matchEnd'`, você perdeu | frase A‑F‑E‑D (triangle + saw grave) | 1,55 s | estéreo |
| `jogo_vitoria` | `Sound.startVictory()` (uma vez) | **Vitória do jogo (melhor de 3)**: `phase === 'matchEnd'` e você é o campeão | fanfarra em Ré maior em 3 frases (chamada, tema, subida) + acorde de Ré com sinos, prato e 808; chip lead, metais, cordas, baixo e bateria. Toca **uma única vez** com fade curto no fim (sem loop): ver seção abaixo | 6,00 s | estéreo |
| `jogo_derrota` | `Sound.loseGame()` | **Derrota do jogo (melhor de 3)**: `phase === 'matchEnd'` e outro jogador é o campeão | tema melancólico em Ré menor (D‑C‑Bb‑A‑G‑F‑E‑D) com pad, sino grave e baixo descendentes | 5,00 s | estéreo |
| `som_ligar` | `Sound.ui('soundOn')` | botão 🔊 da topbar ao **ligar** o som e ao abrir a engrenagem ⚙ (os botões de mudo das faixas não tocam) | arpejo D5‑F#5‑A5‑D6 + sino | 0,60 s | estéreo |
| `selecao_personagem` | `Sound.charSelect()` | clique em um personagem no seletor do lobby (também ao ver outro jogador mudar de vaga e, na v1.5.1, ao concluir uma troca de lugar com vaga ocupada — bot ou outro jogador) | duas notas suaves E5→B5 com halo E6 (triangle + sine, reverb curto); pico −9 dBFS | 0,52 s | estéreo |
| `alerta_troca` | `Sound.swapAlert()` | `msg.t === 'swapRequest'` (outro jogador pede para trocar de lugar com você no lobby — substitui o bipe duplo antigo de `tick`) | duas notinhas suaves e ascendentes D5→A5 com halo D6 quase imperceptível (triangle abafado + sine, reverb curto); pico −7 dBFS | 0,50 s | estéreo |
| `bombarena_partida` | `Sound.startMusic()` (loop) — chave `music` | música da partida nos mapas sem trilha própria (mapa padrão): toca em loop em `playing`/`roundEnd` e para em `matchEnd`, no lobby ou ao sair | tema synthwave em Ré menor, 144 BPM | 120,00 s (loop) | estéreo |
| `bombarena_campos_gramados` | `Sound.startMusic()` (loop) — chave `musicMeadow` | música da partida quando o mapa ativo é **Campos Gramados**: toca em loop em `playing`/`roundEnd` e para em `matchEnd`, no lobby ou ao sair | pastoral-arcade em Dó maior, 108 BPM, 4/4, 48 compassos: flauta, ocarina, harpa, marimba, pad, cordas, baixo acústico, sub, bumbo/madeira/chocalho/palmas/pratos, sinos, gorjeios e vento (score `fontes/campos_gramados.song` + `layer_loop`) | 106,67 s (loop) | estéreo |
| `bombarena_arena_voltaica` | `Sound.startMusic()` (loop) — chave `musicVoltaic` | música da partida quando o mapa ativo é **Arena Voltaica**: toca em loop em `playing`/`roundEnd` e para em `matchEnd`, no lobby ou ao sair | electro-industrial "Tempestade Âmbar" em Ré menor, 135 BPM, 4/4, 60 compassos: bumbo/caixa+palmas/chimbau/percussão metálica/trovão, sub e baixo serra distorcido com sidechain, acid em pulso, arp pluck, pad supersaw, stabs de metais, cordas, lead, contracanto, sino FM, ruído de tempestade e riser (score `fontes/arena_voltaica.song` + `gerar_musica_voltaica.py`) | 106,67 s (loop) | estéreo |
| `bombarena_laboratorio_abandonado` | `Sound.startMusic()` (loop) — chave `musicLab` | música da partida quando o mapa ativo é **Laboratório Abandonado**: toca em loop em `playing`/`roundEnd` e para em `matchEnd`, no lobby ou ao sair | coldwave/sci-fi arcade "Ecos da Geleira" em Fá sustenido menor (Gb menor), 126 BPM, 4/4, 60 compassos: bateria, baixo saw/FM + sub com sidechain, arp FM, pads, cordas, stabs supersaw, leads FM/arcade, vidro, sinos, sonar, zaps, risers e camadas de nevasca; a seção `apagao` derruba a energia (score `fontes/laboratorio_abandonado.song` + `gerar_musica_laboratorio.py`) | 114,29 s (loop) | estéreo |
| `rajada_vento` | `Sound.setGust(level)` (loop, chave `gust`) | **Rajada de Vento** de Campos Gramados: leito de ventania em loop enquanto `event.gust.active` em `playing` na tela de jogo (volume = ganho 0,6 × envelope × 0,55–1,0 conforme a potência; para ao terminar a rajada, sair da partida/rodada, ocultar a aba ou silenciar os efeitos; fonte `fontes/gerar_rajada_vento.py`) | dois sopros desiguais em loop circular de 5,0 s: corpo grave 55–230 Hz, médios 150–700 Hz, brilho 450–1500 Hz, sopro 900–4200 Hz, assobio grave C5 (~523 Hz) e agudo C6 (~1046 Hz) nos picos, véu de ar 3,2–7,0 kHz; pico −1,4 dBFS, ~−16 LUFS-I | 5,00 s (loop) | mono |
| `nevasca_loop` | `Sound.setBlizzard(level)` (loop, chave `blizzard`) | **Nevasca no Laboratório** (`lab-blizzard`): leito contínuo de vendaval polar em loop enquanto o evento está ativo (entra desde a chegada), com volume = ganho 0,56 × nível 0..1 vindo de `blizzardAudioTarget()`; para ao terminar o evento, sair da partida, ocultar a aba ou silenciar os efeitos (fonte `fontes/gerar_nevasca_loop.py`) | **v2:** vendaval polar coeso em 16,0 s, sem bandas ressonantes/assobio: pressão grave 22–110 Hz, massa de vento 110–480 Hz, corrente média 300–1400 Hz (realce largo ~600 Hz), sopro frio 900–4200 Hz, poeira de neve 2,4–6,8 kHz com AM granular macia, brilho de cristal 4,8–9,5 kHz e ~165 grãos de gelo; dois swells (4,2 s e 11,6 s) + um terceiro discreto (15,2 s), piso 0,34; pico −1,0 dBFS, RMS −14,9 dBFS, ~−15,3 LUFS-I | 16,00 s (loop) | mono |
| `nevasca_chegando` | `Sound.labArrive()` | `fx.k === 'labArrive'`: chegada da nevasca 2 s antes do início do evento `lab-blizzard` (aviso, animação e som emendam no loop) | frente de tempestade em 2,90 s: ronco distante com filtro abrindo, massa de ar acelerando, frente de rajada (pico ~2,05 s), neve/brilho cristalino, peso grave (1,84 s), 74 cristais (1,5–2,84 s) e cauda que desce até ~2,85 s com fade final (`fontes/novos/gerar_evento_laboratorio.py`); pico −0,98 dBFS, ~−13,8 LUFS-I | 2,90 s | mono |
| `porta_lab_fechar` | `Sound.labDoor()` | `fx.k === 'labStart'`: porta blindada leste começa a fechar no início do evento `lab-blizzard` | **v2:** porta pneumática de duas folhas em 1,90 s: solenoide, sopro pneumático, servo grave curto, rolo/ar das folhas, freio hidráulico, batida dupla de chapa (1,000 s e 1,085 s), catraca de 4 travas (1,245/1,325/1,395/1,455 s), ferrolhão (1,600 s) e cauda de casco/ar (`fontes/novos/gerar_evento_laboratorio.py`); pico −0,97 dBFS, ~−16,0 LUFS-I | 1,90 s | mono |
| `laboratorio_energia_cair` | `Sound.labPowerDown()` | `fx.k === 'labPowerDown'`: apagão total do laboratório | queda de energia em 1,45 s: faíscas e zumbido de transformador descendente (118→31 Hz), assobio de capacitor (2,5 kHz→230 Hz), lâmpadas piscando, quatro relés caindo em cascata (0,17–0,79 s) e baque grave do subsolo (0,84 s) (`fontes/novos/gerar_evento_laboratorio.py`); pico −1,0 dBFS, ~−16,1 LUFS-I | 1,45 s | mono |
| `laboratorio_energia_voltar` | `Sound.labPowerRestore()` | `fx.k === 'labPowerRestore'`: energia e luzes voltam ao fim do evento | religamento em 1,15 s: estalo do disjuntor, hum de transformador subindo (34→110 Hz), arcos elétricos, "tsss" de lâmpadas/tubos acendendo, segundo relé e zumbido de rede estabilizada (`fontes/novos/gerar_evento_laboratorio.py`); pico −1,0 dBFS, ~−15,7 LUFS-I | 1,15 s | mono |
| `fogo_moldura` | `Sound.mapFrame('fire')` (canal próprio, cancelável) | acender a moldura de fogo do card de mapa (modo difícil), alinhado a `MAP_FIRE_ANIM_MS` (800 ms); se o gesto for cancelado durante a animação o cue sai com fade de 60 ms | crepitar de fogo + sopro quente + estalo de ignição (`fontes/novos/gerar_fogo_moldura.py`, semente fixa); pico −4,0 dBFS, RMS −18,8 dBFS | 0,82 s | estéreo |
| `agua_moldura` | `Sound.mapFrame('water')` (canal próprio, cancelável) | apagar a moldura (água) do card de mapa, alinhado a `MAP_HARD_OFF_MS` (900 ms); cancelamento com fade de 60 ms | chiado de vapor + jorro/borbulhas + queda de água (`fontes/novos/gerar_agua_moldura.py`); pico −5,0 dBFS, RMS −17,1 dBFS | 0,90 s | estéreo |
| `sel_personagem_robo` | `Sound.selChar('robo')` (grupo `selChar`) | escolher o Robô no seletor de personagem (também avatar e pílulas de personagem da Ajuda) | **v3 (sem cliques):** servo mecânico que sobe, assenta e alivia (zumbido harmônico 150→238 Hz com tremor de motor 26 Hz), ar do motor em ruído de banda e toque de "sistema pronto" (quinta abafada) — **sem as notas metálicas D4→A4**; ataques ≥ 16 ms (`fontes/novos/gerar_sel_robo.py`); pico −6,0 dBFS | 0,56 s | estéreo |
| `sel_personagem_neve` | `Sound.selChar('neve')` (grupo `selChar`) | escolher a Neve | **v3 (neve fofa, sem vento e sem susto):** "pof" grave e abafado de neve assentando (190→102 Hz, ataque 60 ms), fofo de neve em ruído só de graves/médios‑graves (90–520 e 380–1100 Hz, nada acima de ~1,1 kHz, envelopes lentos ≥ 100 ms) e dois brilhos de floco em senoides puras (ataque 52 ms); sem saturação; ataques ≥ 60 ms (`fontes/novos/gerar_sel_neve.py`); pico −7,8 dBFS, LUFS-I −19,5 (mais baixa de propósito para não assustar) | 0,68 s | estéreo |
| `sel_personagem_maga` | `Sound.selChar('maga')` (grupo `selChar`) | escolher a Maga | **v3 (feitiço tonal, sem vento):** colchão arcano quente D4+A4 que abre devagar (ataque 110 ms), arpejo de sinos de vidro em FM suave D5‑F5‑A5‑D6‑F6 (ataques ≥ 34 ms) e halo de faíscas agudas em senoides puras (ataque 45 ms); zero ruído de banda (`fontes/novos/gerar_sel_personagem_maga.py`); pico −7,5 dBFS, LUFS-I −14,3 | 0,74 s | estéreo |
| `sel_personagem_lancador` | `Sound.selChar('lancador')` (grupo `selChar`) | escolher o Lançador | **v3 (arremesso de estilingue, sem vento):** "thwip" elástico da borracha soltando (tom 700→220 Hz com ressalto de boing, ataque 24 ms), empurrão grave macio 165→88 Hz (ataque 28 ms) e assobio tonal do giro do projétil atravessando L→R (620→1480→1060 Hz, vibrato 15 Hz); zero ruído de banda (`fontes/novos/gerar_sel_lancador.py`); pico −6,0 dBFS, LUFS-I −16,3 | 0,50 s | estéreo |
| `sel_mapa_arena_voltaica` | `Sound.selMap('arena-voltaica')` (grupo `selMap`) | escolher a Arena Voltaica no card de mapa/pílulas de mapa da Ajuda | assinatura elétrica/trovão curto (`fontes/novos/gerar_sel_mapa_arena_voltaica.py`); pico −6,0 dBFS | 0,55 s | estéreo |
| `sel_mapa_campos_gramados` | `Sound.selMap('campos-gramados')` (grupo `selMap`) | escolher Campos Gramados | assinatura pastoral/arpejo (`fontes/novos/gerar_sel_mapa_campos.py` + `sel_mapa_campos.song`); pico −6,0 dBFS | 0,60 s | estéreo |
| `sel_mapa_laboratorio` | `Sound.selMap('laboratorio-abandonado')` (grupo `selMap`) | escolher o Laboratório Abandonado no card de mapa/pílulas de mapa da Ajuda | **v2 "sinal de vida no gelo"** (`fontes/novos/gerar_sel_mapa_laboratorio.py`, sem trava de painel, sem estalos e sem zumbido subindo): sopro gelado suave (corpo 350–2600 Hz + brilho de ar 2,6–5,2 kHz discreto, dois swells, varredura L→R), hum estável de laboratório em F# (46/92/139/185 Hz, tremolo elétrico de 6,5 Hz), motif de farol em sinos de vidro aditivos F#5 (0,095 s) → A5 (0,195 s) + corpo F#4 + halo C#6 (0,245 s) e reverb de placa; pico −6,0 dBFS, ~−16,7 LUFS-I | 0,66 s | estéreo |
| `sel_sala` | `Sound.selRoom()` (grupo `selRoom`) | escolher a visibilidade da sala — **Pública, Código ou Privada usam o mesmo som** | duas notas D5→A5 com halo curto, **sem camada de vento/ar** (`fontes/novos/gerar_sel_sala.py`); pico −6,0 dBFS | 0,38 s | estéreo |
| `sel_bot_facil` | `Sound.selBot('easy')` (grupo `selBot`) | escolher bot Fácil | duas notas de marimba G4→D5 (`fontes/novos/gerar_sel_bot_facil.py`); pico −6,0 dBFS | 0,32 s | estéreo |
| `sel_bot_medio` | `Sound.selBot('medium')` (grupo `selBot`) | escolher bot Médio | marimba G4→D5 com corpo de madeira mais grave (`fontes/novos/gerar_sel_bot_medio.py`); pico −6,0 dBFS | 0,38 s | estéreo |
| `sel_bot_dificil` | `Sound.selBot('hard')` (grupo `selBot`) | escolher bot Difícil | pulso grave Lá2 + D4→A4 encorpado (`fontes/novos/gerar_sel_bot_dificil.py`); pico −6,0 dBFS | 0,46 s | estéreo |
| `sel_aba` | `Sound.selTab()` (grupo `selTab`) | trocar de aba (Ajuda, Salas abertas/ao vivo, versões das Novidades, Ajuda com busca) | clique de aba curto (`fontes/novos/gerar_sel_aba.py`); pico −8,0 dBFS | 0,16 s | estéreo |
| `sel_pilula` | `Sound.selPill()` (grupo `selPill`) | trocar pílula/chip de filtro | toque de pílula (`fontes/novos/gerar_sel_pilula.py`); pico −8,0 dBFS | 0,18 s | estéreo |
| `sel_toggle_on` | `Sound.selToggle(true)` (grupo `selToggle`) | ligar um toggle/checkbox de permissões | clique ascendente (`fontes/novos/gerar_toggle_on.py`); pico −7,0 dBFS | 0,24 s | estéreo |
| `sel_toggle_off` | `Sound.selToggle(false)` (grupo `selToggle`) | desligar um toggle/checkbox de permissões | clique descendente (`fontes/novos/gerar_sel_toggle_off.py`); pico −7,0 dBFS | 0,24 s | estéreo |
| `sel_tempo` | `Sound.selTime()` (grupo `selTime`) | trocar o tempo da rodada no modal da sala | **revisado:** só o primeiro "tic" de relógio de madeira (B5 = 987,77 Hz, pan leve à esquerda), sem o "tac" nem a nota A5 — o som acaba junto com o primeiro toque (`fontes/novos/gerar_sel_tempo.py`); pico −7,0 dBFS | 0,09 s | estéreo |
| `ui_confirmar` | `Sound.uiConfirm()` (grupo `uiConfirm`) | confirmar mapa/sala/criar sala (confirmação de personagem continua `Sound.charSelect()`) | acorde ascendente curto (`fontes/novos/gerar_ui_confirmar.py` + `ui_confirmar.song`); pico −6,0 dBFS, RMS −16,8 dBFS | 0,40 s | estéreo |
| `sel_indisponivel` | `Sound.selUnavailable()` (grupo `selUnavailable`) | clicar em opção bloqueada (`disabled`/`aria-disabled`), sem tocar o som de confirmação | dois toques graves abafados (`fontes/novos/gerar_sel_indisponivel.py`); pico −7,0 dBFS | 0,29 s | estéreo |
| `volume_preview` | `Sound.previewVolume(ch)` (voz única, sem compressor) | arrastar as barras de volume (geral/música/efeitos) do modal de áudio: toca no volume escolhido da faixa, no máximo 1 voz a cada 100 ms, com prévia trailing; `change` força aplicação e grava o estado | "toc" curto e macio de 60 ms (`fontes/novos/gerar_volume_preview.py`); mono, pico −12,0 dBFS, RMS −25,1 dBFS | 0,06 s | mono |

Cobertura: todos os métodos do objeto `Sound` (`drop`, `boom`, `brick`, `pickup`, `burn`,
`die`, `roundWin`, `roundLose`, `startVictory`/`stopVictory`, `loseGame`, `tick`,
`seal` (também usado para as paredes azuis que sobem, `fx.k === 'wallRise'`, v1.6; `unwall` não existe mais), `ui`, `charSelect`, `shieldBreak`, `shieldEnd`, `swapAlert`, `setGust`/`stopGust`, `setBlizzard`/`stopBlizzard`, `labArrive`, `labDoor`, `labPowerDown`, `labPowerRestore`, `mapFrame`, `cue`/`stopCue`, `selChar`, `selMap`, `selRoom`, `selBot`, `selTab`, `selPill`, `selToggle`, `selTime`, `uiConfirm`, `selUnavailable`, `previewVolume`) + a música da partida
(`startMusic`/`stopMusic`, com `musicTrack()` escolhendo `musicMeadow`, `musicVoltaic`, `musicLab` ou `music` pelo mapa ativo). `pickup` tem três sons distintos (um por power-up).

### Fim de rodada x fim de jogo

| Momento | Vitória | Derrota | Duração |
| --- | --- | --- | --- |
| Fim de **rodada** (a "partida" de cada mapa; o jogo chama de rodada) | `rodada_vitoria` | `rodada_derrota` | 1,26 s / 1,55 s |
| Fim de **jogo** (melhor de 3; `phase === 'matchEnd'`, "Fim de jogo") | `jogo_vitoria` | `jogo_derrota` | 6,00 s / 5,00 s |

Os sons de fim de jogo são bem mais longos e elaborados que os de fim de rodada. No
`processFx` (`fx.k === 'roundEnd'`), a regra fica: se `snap.phase === 'matchEnd'`, tocar
`jogo_vitoria` uma vez (`Sound.startVictory()`) quando o campeão for você e `jogo_derrota`
(`Sound.loseGame()`, uma vez) quando for outro jogador; senão tocar `rodada_vitoria` /
`rodada_derrota` conforme o vencedor da rodada. O `syncMatchAudio` (chamado a cada snapshot)
mantém a música da partida em loop durante `playing`/`roundEnd` e para a música em
`matchEnd` (a tela de “Fim de jogo” não tem música em loop; o `jogo_vitoria` do campeão é
disparado uma única vez, com um guard para não repetir a cada snapshot). Ao sair, voltar ao
lobby ou iniciar uma revanche, qualquer som de fim de jogo ainda tocando é parado com fade
curto.

## Loop perfeito do `jogo_vitoria` (arquivo)

O arquivo `jogo_vitoria.ogg` foi renderizado para permitir loop perfeito (`loop = true`) sem
costura audível — o jogo atual **não** o usa em loop (toca uma vez, com fade no fim), mas o
arquivo continua adequado a quem quiser repeti-lo:

- O ciclo tem **14 beats a 140 BPM = 6,000 s = 264 600 amostras** exatas (o score
  `jogo_vitoria.song` renderiza 35 beats: 14 do loop + 21 de cauda). Não há fade de entrada
  nem de saída no arquivo.
- A cauda do final (release dos acordes, reverb, delay, sinos e prato do acorde de Ré) é
  **dobrada de volta para o início**, sample a sample, como se o loop já estivesse tocando há
  várias repetições (`layer_loop` no `gerar_sons.py`). Por isso o fim de uma volta emenda no
  começo da próxima com o acorde ainda soando e o novo downbeat entrando por cima — sem
  silêncio, sem corte e sem clique.
- Medições na costura (OGG): degrau entre a última e a primeira amostra = **0,0092**, menor que
  o degrau mediano do próprio sinal (0,025) — ou seja, fica no percentil 21% dos degraus
  normais do áudio (não é um clique); RMS em janelas de 10 ms de −150 ms a +150 ms em volta da
  costura fica entre −19,7 e −12,7 dBFS (sem buraco). WAV e MP3 têm o mesmo comportamento e
  exatamente 264 600 amostras.
- **Como tocar em loop:** no WebAudio use `AudioBufferSourceNode` com `source.loop = true`
  (emenda exata por amostra, funciona com OGG e MP3) ou, com `<audio>`, `audio.loop = true`
  usando o **OGG** (o Vorbis mantém o comprimento exato; em alguns navegadores o `<audio loop>`
  com MP3 pode inserir um pequeno silêncio por causa do padding do encoder).
- **Para encerrar:** pare em um múltiplo de 6,0 s aplicando um fade curto (0,2–0,5 s) ou
  simplesmente toque `jogo_derrota`/`rodada_*` por cima; não há fade de saída embutido, então
  não interrompa o loop no meio de uma volta com corte seco.
- Numa única reprodução (sem loop), o som continua sendo a mesma fanfarra de 6,0 s; só não
  termina em silêncio, pois o último acorde já está emendado no começo do ciclo.

## Loop perfeito da trilha de Campos Gramados (`bombarena_campos_gramados.ogg`)

"Brisa entre Flores" é uma composição original, pastoral-arcade, em **Dó maior, 108 BPM, 4/4,
48 compassos** (192 beats). A 44,1 kHz cada beat tem exatamente 24 500 amostras, então uma volta
do loop tem **4 704 000 amostras = 106,6667 s exatas** — o loop é um múltiplo exato de compassos,
sem corte no meio de frase.

- **Forma (48 compassos):** `intro` (4: C | C | F | G), `temaA` (8: C | Am | F | G | C | Em | F | G),
  `temaB` (8: Am | F | C | G | Am | F | Dm | G), `refrao` (8: F | G | C | Am | F | G | C | G),
  `ponte` (4: Dm | Am | F | G), `refrao2` (8, refrão com ocarina e sinos), `volta` (8: temaA com
  ocarina uma oitava abaixo, sinos e gorjeios). O score `fontes/campos_gramados.song` repete a
  forma **duas vezes** (96 compassos = 213,33 s = 9 408 000 amostras) porque `layer_loop` exige
  loop + uma volta inteira de sobra; a dobra de `x[L:]` sobre `x[:L]` soma a cauda de reverb,
  delay e sustain da primeira volta no começo da segunda e no início do loop final.
- **Instrumentação (16 trilhas):** flauta (lead), ocarina (contracanto), harpa/pizzicato, marimba,
  pad e cordas (colchão harmônico), baixo acústico + sub (com ducking no bumbo), percussão macia
  (bumbo, madeira, chocalho, palmas, pratos), sinos FM, gorjeios de passarinho e uma camada
  discreta de vento. Nenhum instrumento usa notas fora de Dó maior (teclas brancas).
- **Medições no OGG final** (`bombarena_campos_gramados.ogg`, 2,01 MB): OGG Vorbis 44,1 kHz
  estéreo, 4 704 000 amostras, pico **−1,39 dBFS** (true peak −1,4 dBTP), RMS **−17,0 dBFS**,
  crista 15,7 dB, **LUFS-I −14,5**, sem amostra em full scale e sem fade embutido. Por seção
  (LUFS-I / RMS): intro −17,5 / −20,1 · temaA −16,4 / −18,6 · temaB −15,5 / −17,8 · refrão
  −13,7 / −16,4 · ponte −15,6 / −18,1 · refrão2 −13,1 / −15,8 · volta −13,3 / −15,7 dBFS (a
  dinâmica sobe da introdução ao refrão e recua na ponte, como pede o arranjo).
- **Emenda do loop (OGG):** degrau entre a última e a primeira amostra = **0,03412** (canal R;
  L 0,00018), abaixo do degrau mediano do próprio sinal (0,0198 → percentil 71,9%) e muito abaixo
  do p99,9 (0,243) — não é clique. Em janelas de 10 ms de −150 ms a +150 ms em volta da costura o
  RMS fica entre −24,5 e −15,4 dBFS (últimos 50 ms −16,4 dBFS, primeiros 50 ms −17,5 dBFS), sem
  buraco nem silêncio; a maior sequência de janelas de 50 ms abaixo de −50 dBFS é **0** (0,00 s).
- **Comparação com a trilha clássica** (`bombarena_partida.ogg`: 120,0 s, pico −2,18 dBFS, RMS
  −16,62 dBFS, LUFS-I −14,1, bandas sub 11,8% / bass 36,1% / lowmid 9,8% / mid 34,2% / highmid
  6,0% / air 2,0%): a nova faixa fica no mesmo nível percebido (≈ 0,4 LU mais baixa), com menos
  grave (sub 10,1% / bass 24,8%) e mais médio (47,5% mid, 12,7% lowmid) — o som é mais acústico e
  arejado, sem competir com o kick/baixo do synthwave. L/R correlação 0,78 (mais larga que 0,86
  da clássica).
- **Como tocar:** `AudioBufferSourceNode` com `source.loop = true` (emenda exata por amostra).
  No cliente o loop é feito em `Sound.makeLoop()` com ganho 0,25 (`SOUND_GAIN.musicMeadow`) e
  fade de entrada de 0,25 s; para parar, `stopMusic()`/`stopAll()` aplicam fade curto.

## Loop perfeito da trilha da Arena Voltaica (`bombarena_arena_voltaica.ogg`)

"Tempestade Âmbar" é uma composição original, electro-industrial, em **Ré menor, 135 BPM, 4/4,
60 compassos** (240 beats). A 44,1 kHz cada beat tem exatamente 19 600 amostras, então uma volta
do loop tem **4 704 000 amostras = 106,6667 s exatas** — a mesma duração do loop de Campos
Gramados, também múltipla exata de compassos.

- **Forma (60 compassos):** `intro` (4), `build` (4), `dropA` (8), `dropB` (8), `break` (4),
  `rebuild` (4), `dropA2` (8), `dropB2` (8), `ponte` (4), `final` (8) — o groove muda a cada
  seção (drop A quebrado, drop B em 3+3+2, drop A2 em 4/4, ponte sem 4/4, final 7+1 com
  ring-out), com respiros em intro/build/break. O score `fontes/arena_voltaica.song` repete a
  forma **duas vezes** (120 compassos = 213,33 s); `fontes/gerar_musica_voltaica.py` renderiza
  as duas voltas, dobra a segunda sobre a primeira (`layer_loop`) em 4 704 000 amostras, aplica
  limitador true-peak com look-ahead e masteriza em laço fechado (encode → decode → medição)
  até LUFS-I ≈ −14,5 sem estourar −1,0 dBFS/dBTP.
- **Instrumentação (23 trilhas):** bumbo (lowpass, fonte do sidechain), caixa, chimbau, shaker,
  percussão metálica (aro/tons, sem cowbell), efeitos de bateria, baixo saw + baixo FM + sub com
  ducking, stabs supersaw, arp FM e arp agudo, pad e cordas, lead FM (e-piano), dois leads
  "arcade", glass, chime, zap, riser de ruído + riser tonal e storm (ruído de tempestade). O
  lint acusa 755 avisos `fora_da_escala` (tensões intencionais em Ré menor), sem seção excedida
  nem sobreposição.
- **Medições no OGG final** (`bombarena_arena_voltaica.ogg`, 2 016 125 bytes): OGG Vorbis
  44,1 kHz estéreo, 4 704 000 amostras, pico **−1,48 dBFS** (true peak −1,16 dBTP), RMS
  **−17,1 dBFS**, crista 15,6 dB, **LUFS-I −14,50**, sem amostra em full scale e sem fade
  embutido. Por seção (LUFS-I / RMS): intro −18,4 / −21,6 · build −16,6 / −18,8 · dropA −14,7 /
  −17,2 · dropB −14,4 / −16,5 · break −16,3 / −19,0 · rebuild −14,8 / −17,5 · dropA2 −14,3 /
  −16,7 · dropB2 −14,1 / −16,4 · ponte −13,8 / −16,7 · final −13,2 / −16,2 dBFS. Bandas: sub
  12,0% · bass 32,1% · lowmid 12,2% · mid 34,7% · highmid 6,5% · air 2,5% — grave e médio bem
  mais presentes que em Campos Gramados, como pede o electro-industrial. L/R correlação 0,84
  (perda mono 0,36 dB).
- **Emenda do loop (OGG):** degrau entre a última e a primeira amostra = **0,0273** (−31,3
  dBFS), **1,43× o degrau mediano** do próprio sinal (0,0191) e 0,13× o p99,9 (0,206) — não é
  clique; em janelas de 10 ms de −150 ms a +150 ms em volta da costura o RMS fica entre −30,1 e
  −20,1 dBFS, sem buraco nem silêncio.
- **Como tocar:** `AudioBufferSourceNode` com `source.loop = true` (emenda exata por amostra).
  No cliente o loop é feito em `Sound.makeLoop()` com ganho 0,25 (`SOUND_GAIN.musicVoltaic`) e
  fade de entrada de 0,25 s; para parar, `stopMusic()`/`stopAll()` aplicam fade curto.
  `Sound.musicTrack()` escolhe `musicVoltaic` para `arena-voltaica`, `musicMeadow` para
  `campos-gramados` e `music` para os demais.

## Trilha, nevasca e evento do Laboratório Abandonado

"Ecos da Geleira" é a composição original do mapa **Laboratório Abandonado**: coldwave/sci-fi
arcade em **Fá sustenido menor (Gb menor), 126 BPM, 4/4, 60 compassos** (240 beats), com o
Neapolitano Sol maior (bII) como tensão gelada deliberada e o apagão como centro dramático.
A 44,1 kHz cada beat tem exatamente 21 000 amostras, então uma volta do loop tem
**5 040 000 amostras = 114,2857 s exatas**. O score `fontes/laboratorio_abandonado.song` repete
a forma duas vezes (120 compassos = 228,571 s); `fontes/gerar_musica_laboratorio.py` renderiza,
dobra a segunda volta sobre a primeira (`layer_loop`), aplica limitador true-peak com
look-ahead e masteriza em laço fechado (encode → decode → medição) até LUFS-I ≈ −14,5, pico
≤ −1,0 dBFS e true peak ≤ −1,0 dBTP.

- **Forma (60 compassos):** `intro` (4: F#m | F#m | D | G), `temaA` (8), `temaB` (8), `build`
  (4), `clmax` (8: primeira nevasca), `apagao` (4: quase silêncio, só nevasca, batimento
  cardíaco, sonar e vidro), `rebuild` (4: energia voltando), `clmax2` (8: auge com trio de
  leads), `ponte` (4) e `final` (8, com ring-out no último compasso).
- **Instrumentação (26 trilhas):** bumbo, caixa/palmas, chimbais, shaker, percussão metálica e
  efeitos de bateria; baixo saw + baixo FM + sub com ducking; stabs supersaw; arp FM e arp
  agudo; pad e cordas; lead FM (e-piano), dois leads arcade e contrabaixo; vidro, sinos, sonar,
  zaps, riser de ruído + riser tonal, storm e nevasca. O lint acusa 486 avisos
  `fora_da_escala` (B natural e notas de G maior do bII, intencionais), sem seção excedida nem
  sobreposição.
- **Medições no OGG final** (`bombarena_laboratorio_abandonado.ogg`, 2 174 774 bytes): OGG
  Vorbis 44,1 kHz estéreo, 5 040 000 amostras, pico **−1,54 dBFS** (true peak −1,44 dBTP), RMS
  **−17,21 dBFS**, crista 15,67 dB, **LUFS-I −14,47**, sem amostra em full scale e sem fade
  embutido. Por seção (LUFS-I / RMS): intro −20,7 / −23,8 · temaA −16,7 / −18,7 · temaB −15,8 /
  −17,6 · build −15,1 / −17,4 · clmax −14,0 / −16,4 · apagao −23,7 / −26,1 · rebuild −16,2 /
  −19,0 · clmax2 −12,9 / −15,6 · ponte −12,8 / −16,1 · final −12,2 / −15,2 dBFS — o apagão
  cai ~9,6 LU e o final é o ponto mais forte. Bandas: sub 15,8% · bass 33,5% · lowmid 11,0% ·
  mid 30,2% · highmid 6,4% · air 3,0%, muito próximas da Arena Voltaica (12,0 / 32,1 / 12,2 /
  34,7 / 6,5 / 2,5%). L/R correlação 0,847 (perda mono 0,35 dB, largura −10,81 dB).
- **Emenda do loop (OGG):** degrau entre a última e a primeira amostra = **0,0260** (−31,7
  dBFS), 1,58× o degrau mediano do próprio sinal (0,0165) e 0,12× o p99,9 (0,224) — não é
  clique; em janelas de 10 ms de −150 ms a +150 ms em volta da costura o RMS fica entre −33,8 e
  −23,4 dBFS, sem buraco nem silêncio. A costura é limpa porque o último compasso faz ring-out
  e a introdução seguinte começa sem prato/impacto no tempo zero.
- **Como tocar:** `AudioBufferSourceNode` com `source.loop = true` (emenda exata por amostra).
  No cliente o loop usa ganho 0,25 (`SOUND_GAIN.musicLab`); `Sound.musicTrack()` escolhe
  `musicLab` para `laboratorio-abandonado`, e a música para em `matchEnd`, no lobby ou ao sair.

### `nevasca_loop.ogg` (leito do evento `lab-blizzard`)

Loop perfeito de **16,000 s = 705 600 amostras**, OGG Vorbis 44,1 kHz **mono** (174 016 bytes),
sintetizado circularmente por `fontes/gerar_nevasca_loop.py` (v2, `SEED=0xB1261A2`): ruído
moldado no domínio da FFT, LFOs com ciclos inteiros por volta, swells e grãos de gelo somados
com índice módulo N. **v2 (vendaval polar coeso, sem bandas ressonantes nem assobio):** camadas
`pressao_grave` 30–110 Hz, `massa_vento` 110–480 Hz, `corrente_media` 300–1400 Hz (realce largo
em ~600 Hz), `sopro_frio` 900–4200 Hz, `poeira_neve` 2,4–6,8 kHz com AM granular macia,
`brilho_cristal` 4,8–9,5 kHz, 165 cristais finos de gelo e `sub_pressao` 22–48 Hz; dois swells
(4,2 s e 11,6 s) mais um terceiro discreto (15,2 s) e piso 0,34; saturação suave
(`SOFT_DRIVE=0,36`). Sem melodia e sem fades: o arquivo começa e termina em plena nevasca (o
cliente faz o fade pelo ganho do nó; a chegada emenda no loop). Medições: pico **−1,00 dBFS**,
RMS **−14,93 dBFS**, crista 13,9 dB, **LUFS-I −15,34**, bandas sub 9,9% · bass 26,4% · lowmid
25,1% · mid 30,7% · highmid 7,3% · air 1,5%. Emenda: degrau 0,0229 = 1,15× o mediano (0,0200)
e 0,19× o p99 (0,1192); RMS em janelas de 100 ms entre −18,3 e −12,5 dBFS.

### SFX do evento e assinatura do mapa

Os quatro SFX do evento (chegada, porta, energia caindo e voltando) e a assinatura
`sel_mapa_laboratorio.ogg` são gerados por scripts independentes em `fontes/novos/` (numpy +
soundfile, seed fixa, pico calibrado no OGG decodificado):

| Arquivo | Duração | Canais | Pico | LUFS-I | Construção |
| --- | --- | --- | --- | --- | --- |
| `nevasca_chegando.ogg` | 2,90 s | mono | −0,98 dBFS | −13,8 | frente de tempestade: ronco distante com filtro abrindo, massa de ar acelerando, frente de rajada (pico ~2,05 s), neve/brilho cristalino, peso grave (1,84 s), 74 cristais e cauda/fade final |
| `porta_lab_fechar.ogg` | 1,90 s | mono | −0,97 dBFS | −16,0 | **v2** porta pneumática de duas folhas: solenoide, sopro pneumático, servo grave curto, rolo/ar das folhas, freio hidráulico, batida dupla de chapa (1,000 s e 1,085 s), catraca de 4 travas (1,245/1,325/1,395/1,455 s), ferrolhão (1,600 s) e cauda de casco/ar |
| `laboratorio_energia_cair.ogg` | 1,45 s | mono | −1,0 dBFS | −16,1 | apagão: faíscas, zumbido descendente 118→31 Hz, assobio de capacitor 2,5 kHz→230 Hz, lâmpadas piscando, quatro relés em cascata e baque grave |
| `laboratorio_energia_voltar.ogg` | 1,15 s | mono | −1,0 dBFS | −15,7 | religamento: estalo do disjuntor, hum subindo 34→110 Hz, arcos, lâmpadas acendendo, segundo relé e zumbido de rede estabilizada |
| `sel_mapa_laboratorio.ogg` | 0,66 s | estéreo | −6,0 dBFS | −16,7 | **v2** "sinal de vida no gelo": sopro gelado suave (corpo 350–2600 Hz + brilho de ar 2,6–5,2 kHz), hum estável de laboratório em F# (46/92/139/185 Hz, tremolo 6,5 Hz), motif de farol em sinos de vidro aditivos F#5 → A5 + corpo F#4 + halo C#6 e reverb de placa; 0,660 s, ~16,9 kB, RMS −20,8 dBFS, corr L/R 0,89 |

## Níveis

Todos estão normalizados com pico em −1 dBFS, exceto quatro casos propositais: `tick` fica em
−7 dBFS por ser um tique curto e repetitivo; `selecao_personagem` em −9 dBFS por ser um clique
de UI bem suave; `alerta_troca` em −7 dBFS por ser um aviso de lobby que não deve assustar
quem está jogando; e `escudo_expirar` em −4 dBFS para soar mais discreto que o estilhaço do
escudo. Se for tocar tudo com o mesmo volume, estes ganhos relativos reproduzem mais ou menos
o balanço do WebAudio antigo:

| Som | Ganho sugerido | Som | Ganho sugerido |
| --- | --- | --- | --- |
| `bomba_explodir` | 1,0 | `rodada_vitoria` | 0,65 |
| `arena_fechar` | 0,75 | `rodada_derrota` | 0,5 |
| `jogador_morrer` | 0,65 | `jogo_vitoria` | 0,8 |
| `bomba_plantar` | 0,6 | `jogo_derrota` | 0,7 |
| `parede_sumir` | 0,6 | `tick` | 1,0 (já está mais baixo) |
| `tijolo_quebrar` | 0,5 | `som_ligar` | 0,65 |
| `powerup_*` | 0,55 | `powerup_queimar` | 0,5 |
| `selecao_personagem` | 0,38 | `escudo_quebrar` | 0,8 |
| `escudo_expirar` | 0,62 | `bombarena_partida` (música) | **0,25** |
| `alerta_troca` | 0,5 (pico −7 dBFS) | `bombarena_campos_gramados` (música) | **0,25** |
| `bombarena_arena_voltaica` (música) | **0,25** | `volume_preview` | 1,0 (× master × faixa) |
| `bombarena_laboratorio_abandonado` (música) | **0,25** | `nevasca_loop` (loop do evento) | 0,56 |
| `nevasca_chegando` | 0,85 | `porta_lab_fechar` | 0,9 |
| `laboratorio_energia_cair` | 0,8 | `laboratorio_energia_voltar` | 0,7 |
| `sel_mapa_laboratorio` | 0,55 | | |
| `fogo_moldura` / `agua_moldura` | 0,62 | `sel_personagem_*` / `sel_mapa_*` | 0,55 |
| `sel_sala` / `sel_bot_*` | 0,50 | `sel_tempo` | 0,50 |
| `sel_aba` | 0,45 | `sel_pill` | 0,42 |
| `sel_toggle_on` / `sel_toggle_off` | 0,45 | `ui_confirmar` | 0,55 |
| `sel_indisponivel` | 0,45 | | |

As quatro músicas da partida usam ganho **0,25** em `SOUND_GAIN` (`music`, `musicMeadow`,
`musicVoltaic` e `musicLab`), bem abaixo dos efeitos, porque são contínuas e com pico cheio:
assim explosões, bombas, power-ups e avisos ficam audíveis por cima delas. As trilhas de Campos
Gramados, Arena Voltaica e Laboratório Abandonado foram masterizadas em ≈ −14,5 LUFS-I (contra
−14,1 LUFS-I da clássica), então o mesmo ganho 0,25 mantém o mesmo volume percebido. A nevasca
(`blizzard`, v2 em −15,3 LUFS-I) usa 0,56 — logo abaixo da ventania (0,6) para não mascarar os
SFX do evento — e os sons do evento ficam na faixa de `seal`/`boom` (chegada 0,85, porta 0,9,
energia 0,8/0,7). Os demais ganhos da tabela são
relativos entre si. Na prática, `selecao_personagem`
(pico −9 dBFS + ganho 0,38) é de longe o som mais discreto do jogo, e `escudo_expirar`
(pico −4 dBFS + ganho 0,62) soa mais suave e abafado que `escudo_quebrar` (pico ~−1 dBFS +
ganho 0,8), como esperado para um escudo que se apaga em vez de estilhaçar.

## Como foi gerado / como regerar

- Receitas procedurais + camadas (mixagem em numpy): definidas em `fontes/gerar_sons.py`.
- Jingles/UI (`som_ligar`, `rodada_derrota`, `jogo_derrota`, `selecao_personagem`,
  `alerta_troca`) e o tique de relógio `tick`: scores `.song` em `fontes/` (o antigo
  `campeao` de 3,00 s foi substituído pelo `jogo_vitoria`). `selecao_personagem.song` é só o
  par de notas suaves E5→B5 (estéreo, pico −9 dBFS) e vai direto para o OGG via `keep`.
- `tick`: score `fontes/tick.song` (600 BPM, 0,08 s; estalo de ruído 1,7–6,5 kHz + duas
  ressonâncias metálicas FM + corpo grave ~270 Hz, estéreo, pico −7 dBFS), renderizado e
  copiado direto para o OGG via `keep`. Substitui o antigo bipe B5 e também é usado como
  prévia de volume nas barras do modal de áudio (`Sound.previewTick`).
- `alerta_troca`: score `fontes/alerta_troca.song` (150 BPM, 1,25 beat = 0,50 s; duas notas
  suaves D5→A5 em triangle abafado + halo sine D6 bem abaixo, reverb curto; estéreo, pico
  −7 dBFS), renderizado e copiado direto para o OGG via `keep` — o mesmo esquema do
  `selecao_personagem`. Não usa nenhuma receita procedural nem camada de mixagem.
- `escudo_expirar`: score `fontes/escudo_expirar.song` (sino descendente F#5→D5→A4 + sine
  grave A3, renderizado em estéreo) somado em mono ao chirp procedural `teleport`
  (`base=640, dur=0.46, --pitch -10`) bem abaixo na mixagem (`layer`, pico −4 dBFS).
- `escudo_quebrar`: três receitas procedurais em camadas mono (`layer`): dois `glass_break`
  em oitavas diferentes (`base=3100` e `base=1900`, seeds 12 e 5) + `impact`
  (`low=135, bright=0.38`) como baque do golpe que estilhaçou o escudo.
- `jogo_vitoria`: score `fontes/jogo_vitoria.song` (loop + cauda, sem fades) + `layer_loop`
  no `gerar_sons.py` (dobra a cauda e corta em 264 600 amostras).
- `bombarena_campos_gramados`: score `fontes/campos_gramados.song` (108 BPM, Dó maior, 48
  compassos repetidos 2× para dar a volta de sobra) renderizado por `gerar_musica_campos_gramados()`
  no fim do `gerar_sons.py`; `layer_loop(name, loop_seconds=192*60/108, peak_db=-1.0)` dobra a
  segunda volta sobre a primeira e corta em 4 704 000 amostras; o WAV final é convertido para
  OGG Vorbis (`--quality 0.5`) em `public/assets/audio/bombarena_campos_gramados.ogg` (e MP3 em
  `sons/mp3/`, não versionado). A função roda depois dos 20 sons procedurais e não altera os
  demais OGGs.
- Para regerar o áudio (`gerar_sons.py` ainda exporta outros formatos, mas só os OGG ficam no
  projeto):

  ```
  py sons/fontes/gerar_sons.py    # execute a partir da pasta bomberman/
  ```

  Requer Python 3 com `numpy` e `soundfile`, e o script `mc_sound.py` da skill `procedural-audio`
  (procura em `~/.config/opencode/skills/procedural-audio/scripts/mc_sound.py`; dá para apontar
  outro caminho com a variável de ambiente `MC_SOUND`). O script grava direto em
  `public/assets/audio/` (e em `sons/mp3/` e `tmp_sfx/`, que não são versionados — só os `.ogg` de
  `public/assets/audio/` ficam no projeto).
- A ventania da Rajada de Vento (v1.7.5) tem gerador próprio e independente:
  `py sons/fontes/gerar_rajada_vento.py` (requer `numpy` e `soundfile`; `--wav` grava também um
  WAV de conferência em `tmp_sfx/`). A síntese é determinística (seed fixa) e circular no período
  de 5,0 s (220 500 amostras a 44,1 kHz), gravando `public/assets/audio/rajada_vento.ogg` em
  OGG Vorbis mono com emenda de loop sem clique.
- `bombarena_arena_voltaica`: gerador próprio e independente `py sons/fontes/gerar_musica_voltaica.py`
  renderiza `fontes/arena_voltaica.song` (135 BPM, Ré menor, 60 compassos repetidos 2×) com
  `mc_sound.py render --bit-depth 32f`, dobra a segunda volta sobre a primeira (`layer_loop`) em
  4 704 000 amostras, aplica limitador true-peak com look-ahead e masteriza em laço fechado
  (encode → decode → medição do OGG) até pico ≤ −1,0 dBFS, true peak ≤ −1,0 dBTP e LUFS-I ≈
  −14,5; grava `public/assets/audio/bombarena_arena_voltaica.ogg`, MP3 em `sons/mp3/`, WAV 24
  bits em `tmp_sfx/final/` e os relatórios em `tmp_sfx/audio-musica-voltaica/`. Requer `numpy`,
  `soundfile` e `mc_sound.py` (variável `MC_SOUND` opcional; `--reuse-raw` reaproveita o render
  cru).
- `bombarena_laboratorio_abandonado`: `py sons/fontes/gerar_musica_laboratorio.py` (requer
  `numpy`, `soundfile` e `mc_sound.py`; `--reuse-raw` reaproveita o render cru de 228,571 s)
  renderiza `fontes/laboratorio_abandonado.song` (126 BPM, Fá sustenido menor, 60 compassos
  repetidos 2×), dobra a segunda volta sobre a primeira em 5 040 000 amostras, masteriza em
  laço fechado até pico ≤ −1,0 dBFS, true peak ≤ −1,0 dBTP e LUFS-I ≈ −14,5 e grava
  `public/assets/audio/bombarena_laboratorio_abandonado.ogg`, MP3 em `sons/mp3/`, WAV 24 bits em
  `tmp_sfx/final/` e os relatórios em `tmp_sfx/audio-musica-laboratorio/` (`lint.txt`,
  `analyze.txt`, `info.txt`, `preview.png`, `emenda_loop.txt`, `emenda_loop.json`,
  `relatorio.txt`).
- `nevasca_loop`: `py sons/fontes/gerar_nevasca_loop.py` (numpy + soundfile; `--wav` grava
  também um WAV de conferência em `tmp_sfx/`). Síntese circular determinística (seed fixa) de
  16,0 s = 705 600 amostras, sem `mc_sound.py`; a gravação OGG usa `SoundFile.write` em blocos
  de 4096 amostras (o libsndfile 1.2.2 no Windows estoura a pilha em `sf.write` único de 16 s) e
  a calibração de pico itera decodificando o OGG com `lufs_de` opcional via `mcs_analysis`.
- Evento do Laboratório e assinatura do mapa: `py sons/fontes/novos/gerar_evento_laboratorio.py`
  (gera `nevasca_chegando.ogg`, `porta_lab_fechar.ogg`, `laboratorio_energia_cair.ogg` e
  `laboratorio_energia_voltar.ogg`; `--only <nome>` gera um só, `--wav` guarda WAVs em
  `tmp_sfx/evento-laboratorio/`) e `py sons/fontes/novos/gerar_sel_mapa_laboratorio.py` (gera
  `sel_mapa_laboratorio.ogg`). Ambos usam numpy + soundfile, seed fixa e pico calibrado depois
  de decodificar o OGG.
- Efeitos/assinaturas de UI v1.11 (molduras de fogo/água, assinaturas de personagem, mapa, sala,
  bot, aba, pílula, toggle, tempo, confirmar, indisponível e prévia de volume): cada um tem
  gerador procedural determinístico próprio em `sons/fontes/novos/gerar_*.py` (síntese em numpy +
  `soundfile`, sem dependências externas além de `numpy`/`soundfile`/`Pillow`; `ui_confirmar` e
  `sel_mapa_campos` usam também os scores `ui_confirmar.song` e `sel_mapa_campos.song`). Saída
  direta em `public/assets/audio/<nome>.ogg` (OGG Vorbis 44,1 kHz; estéreo para os efeitos/UI e
  mono para `volume_preview`), com pico decodificado conferido entre −12 e −4 dBFS conforme a
  família. O seletor de visibilidade tem um único asset compartilhado: `sel_sala.ogg`
  (`gerar_sel_sala.py`) toca igual para Pública, Código e Privada.

## Integração (feita)

Os arquivos usados pelo jogo ficam em `bomberman/public/assets/audio/` (**53 OGGs** no total: os
efeitos, jingles e assinaturas de UI clássicos e da v1.11, os 2 sons do Raio, a ventania, a
nevasca, a chegada da nevasca e os 3 demais SFX do evento do Laboratório, e as quatro músicas
`bombarena_partida.ogg`,
`bombarena_campos_gramados.ogg`, `bombarena_arena_voltaica.ogg` e
`bombarena_laboratorio_abandonado.ogg`; o `som_desligar.ogg` foi removido na v1.5.2.4; os scores
das músicas ficam em `sons/fontes/bombarena_partida.song`, `sons/fontes/campos_gramados.song`,
`sons/fontes/arena_voltaica.song` e `sons/fontes/laboratorio_abandonado.song`, e há também os
scores `selecao_personagem.song`, `alerta_troca.song`, `escudo_expirar.song`, `jogo_vitoria.song`,
`jogo_derrota.song` e `tick.song`; a ventania usa `sons/fontes/gerar_rajada_vento.py`, a nevasca
usa `sons/fontes/gerar_nevasca_loop.py`, a trilha da Arena Voltaica usa
`sons/fontes/gerar_musica_voltaica.py`, a do Laboratório usa `sons/fontes/gerar_musica_laboratorio.py`
e os sons novos da v1.11, o evento do Laboratório e `sel_mapa_laboratorio` usam `sons/fontes/novos/`).
O `server.js` serve essa pasta em `/assets/audio/*.ogg` (e mantém `/sons/*.ogg` como alias legado), com
`Content-Type: audio/ogg` e cache de 1 dia. No cliente (`public/game.js`), o objeto `Sound`:

- cria o `AudioContext` no carregamento (suspenso) e baixa/decodifica todos os arquivos uma vez
  com `fetch` + `decodeAudioData`, retomando o contexto no primeiro gesto (`pointerdown`, teclas
  e botões). Como o `.ogg` tem cache de 1 dia, o `fetch` acrescenta `?v=<SOUND_ASSET_VERSION>`
  (`const SOUND_ASSET_VERSION = '9'` em `06b-som-motor.js`): ao trocar o conteúdo de um OGG já
  existente, suba a versão para o navegador baixar o arquivo novo na hora em vez de usar o cache;
- toca efeitos e jingles com `AudioBufferSourceNode` e os ganhos relativos da tabela de níveis
  (`SOUND_GAIN`; as músicas da partida ficam em `0.25` para não abafar os efeitos). Grafo de áudio
  da v1.11: o compressor fica **só no barramento de efeitos (`sfxBus`)**, depois de um trim fixo
  de 0,85; os faders do usuário (geral, música, efeitos) ficam **depois** da dinâmica, então
  arrastá-los não muda o quanto o compressor atua; música e prévia de volume não passam pelo
  compressor. `AudioState.masterTarget()` devolve `master / 100` (o trim vive antes do
  compressor). O botão 🔊/🔇 controla o mudo geral, ao ligar toca `som_ligar` e ao desligar fica
  em silêncio (não existe mais `som_desligar.ogg`); o `som_ligar` toca no barramento `uiBus`
  mesmo com o mudo geral ligado, mas os botões de mudo das faixas do modal não o disparam;
- as barras de volume (geral/música/efeitos) chamam `Sound.previewVolume(ch)`, que usa
  `volume_preview.ogg` (não `tick`) numa voz única, no volume-alvo da própria faixa, fora do
  compressor, com intervalo mínimo `AUDIO_PREVIEW_MIN_GAP = 0,10 s` e prévia trailing (a última
  prévia do arrasto toca ao parar). No `input` do slider o áudio é coalescido por frame (rAF) e a
  persistência adiada em 200 ms; `change` força a aplicação e grava o estado — evita a "ranhura"
  de dezenas de tiques sobrepostos ao arrastar rápido. `tick.ogg` volta a tocar só na contagem
  3‑2‑1 e no pedido de entrada na sala;
- usa `loop = true` para as quatro músicas da partida (`music` = `bombarena_partida.ogg`,
  `musicMeadow` = `bombarena_campos_gramados.ogg`, `musicVoltaic` =
  `bombarena_arena_voltaica.ogg` e `musicLab` = `bombarena_laboratorio_abandonado.ogg`, todas com
  ganho 0,25), com fade curto ao parar;
  `Sound.musicTrack()` escolhe a faixa pelo mapa ativo da sala (`campos-gramados` →
  `musicMeadow`; `arena-voltaica` → `musicVoltaic`; `laboratorio-abandonado` → `musicLab`;
  demais → `music`); `startMusic()` mantém a
  mesma faixa tocando entre rodadas (não reinicia) e, se o mapa mudar, corta a faixa antiga com
  fade 0 antes de iniciar a nova (nunca há duas músicas ao mesmo tempo); `onBufferReady()` só
  inicia a faixa se o buffer decodificado for o do mapa ativo; a música é sincronizada com a fase
  da sala em `syncMatchAudio()` e para em `matchEnd`, no lobby ou ao sair
  (`stopMusic()`/`stopAll()`). O `jogo_vitoria` é tocado uma única vez como jingle (sem `loop`),
  com fade curto no fim.
- os cues de seleção/UI usam `Sound.cue(name, group)`: uma voz por grupo (trocar de opção com o
  cue anterior ainda tocando aplica fade de 35 ms e toca o novo), então cliques repetidos nunca
  empilham. Grupos: `selChar` (personagem: `sel_personagem_*`, também avatar e pílulas de
  personagem da Ajuda), `selMap` (mapa: `sel_mapa_*`, também pílulas de mapa da Ajuda),
  `selRoom` (visibilidade da sala), `selBot` (seletor de bot), `selTab` (abas), `selPill`
  (pílulas), `selToggle` (checkboxes de permissões, on/off), `selTime` (tempo da rodada),
  `uiConfirm` (confirmar mapa/sala/criar sala) e `selUnavailable` (opções `disabled`/
  `aria-disabled`). As animações das molduras do card de mapa usam `Sound.mapFrame('fire'|'water')`
  em canal próprio, alinhado a `MAP_FIRE_ANIM_MS` (800 ms) / `MAP_HARD_OFF_MS` (900 ms), e o
  cancelamento do gesto durante a animação corta o cue com fade de 60 ms. `Sound.stopAll()` limpa
  também cues e prévias.
- toca a ventania da Rajada de Vento (`gust` = `rajada_vento.ogg`, ganho 0,6) em loop no barramento
  de efeitos (`sfxBus`), mediado por `Sound.setGust(level)`/`stopGust(fade)`: existe no máximo um
  nó em loop (reaproveitado se a rajada voltar durante o fade), o nível vem de `gustAudioTarget()`
  lido de `event.gust.active/left/durationMs/power`, e o som para quando a rajada termina, a rodada
  ou a partida acaba, a tela sai do jogo, a aba fica oculta, os efeitos são silenciados ou
  `stopAllLoops` é chamado.
- toca a nevasca do Laboratório (`blizzard` = `nevasca_loop.ogg`, ganho 0,56) em loop no barramento
  de efeitos (`sfxBus`), mediada por `Sound.setBlizzard(level)`/`stopBlizzard(fade)` a cada quadro
  com o nível 0..1 vindo de `blizzardAudioTarget()` (sobe de 0 a 0,55 durante os 2 s de chegada,
  fecha para 1 nos 0,7 s iniciais do fechamento, fica em 1 durante a escuridão total e desce com
  a volta da luz): existe no máximo um nó em loop, parado ao terminar o evento, sair da partida,
  ocultar a aba, silenciar os efeitos ou chamar `stopAllLoops`. Os SFX do evento são disparados
  por `fx.k === 'labArrive'` (`Sound.labArrive()` → `nevasca_chegando.ogg`, 2 s antes do início,
  emendando no loop), `'labStart'` (`Sound.labDoor()`), `'labPowerDown'`
  (`Sound.labPowerDown()`) e `'labPowerRestore'` (`Sound.labPowerRestore()`). Em `Sound.selMap()`,
  `laboratorio-abandonado` toca `selMapLab` (`sel_mapa_laboratorio.ogg`, ganho 0,55).

### Revenante — Tiro Desintegrador (5 sons)

| Arquivo | Chave/método no Sound (game.js) | Quando toca no jogo | Construção | Duração | Canais |
| --- | --- | --- | --- | --- | --- |
| `revenante_disparo` | `Sound.revShoot()` (chave `revShoot`) | disparo da arma de plasma do Revenante (`fx.k === 'revShoot'`) | estalo seco + plasma 900→~115 Hz com harmônicos fechando, FM e tick iônico + thump sub 146→46 Hz + sizzle picotado e faíscas (`fontes/novos/gerar_revenante_sfx.py`); pico −1,0 dBFS, RMS −18,6 dBFS, LUFS-I −16,4 | 0,46 s | mono |
| `revenante_impacto` | `Sound.revHit()` (chave `revHit`) | projétil ciano do Revenante acerta alvo/obstáculo (`fx.k === 'revHit'`) | estouro em 4 faixas de ruído (0,18–9 kHz) + bloom 595→165 Hz + anel cristalino D6–D8 + crepitar/faíscas + re-ignição 620→2100 Hz (~50 ms) + baque 147→52 Hz (`fontes/novos/gerar_revenante_sfx.py`); pico −1,0 dBFS, LUFS-I −16,7 | 0,40 s | mono |
| `revenante_desintegrar` | `Sound.revDisintegrate()` (chave `revDisintegrate`) | habilidade do Revenante desintegra o alvo, casando com a animação de ~680 ms (`fx.k === 'revDisintegrate'`) | estalo de abertura + fwoom 194→86 Hz + corpo 340→250 Hz + sopro reverso (~0,25 s) + tons D4→D5/A4→A5 + grânulos 2,2–9 kHz + pings D6→A7 + varredura 1900→360 Hz + núcleo 148→62 Hz, com fade-out de 0,66→0,82 s (`fontes/novos/gerar_revenante_sfx.py`); pico −1,0 dBFS, LUFS-I −17,3 | 0,82 s | mono |
| `revenante_carregar` | `Sound.revCharge()` (chave `revCharge`) | início da recarga de 9 s da habilidade do Revenante (`fx.k === 'revCharge'`) — ouvido por todos, sem bipe de pronto | zumbido 55→110 Hz + assobio de capacitor 520→1420 Hz + 8 pulsos acelerando + shimmer/micro-faíscas + travas em 1,060 s e 1,132 s, ataque suave (`fontes/novos/gerar_revenante_sfx.py`); pico −1,0 dBFS, LUFS-I −17,9 | 1,37 s | mono |
| `sel_personagem_revenante` | `Sound.selChar('revenante')` (grupo `selChar`, chave `selCharRevenant`) | escolher o Revenante no seletor de personagem (avatar e pílulas de personagem da Ajuda) | zumbido A1 55→110 Hz, plasma FM 110→220 Hz, brilho E4→E5, engate metálico macio em 2 toques (0,245/0,330 s) e viseira F5→D5 em FM (0,380/0,448 s) com halos D6/A6/D7; ataques ≥ 20 ms (`fontes/novos/gerar_sel_personagem_revenante.py`); pico −6,0 dBFS, LUFS-I −13,0 | 0,66 s | estéreo |
