# Sons do BombArena

Efeitos sonoros sintetizados do zero (sem samples) com a skill `procedural-audio`, no mesmo
espírito da trilha `bombarena_partida.ogg` (144 BPM, Ré menor): power-ups e jingles puxam
para Ré maior/Re menor para combinar com a música. Em **Campos Gramados**, a trilha própria
`bombarena_campos_gramados.ogg` ("Brisa entre Flores", pastoral-arcade, 108 BPM, Dó maior) toca
num clima de prado ensolarado, em contraste com o synthwave da trilha clássica usada em Arena
Voltaica e nos demais mapas.

## Estrutura

```
bomberman/sons/
  ../public/assets/audio/<nome>.ogg   OGG Vorbis 44,1 kHz — usados pelo jogo, servidos em /assets/audio/*.ogg (/sons/*.ogg é alias legado)
  fontes/             scores .song dos jingles e das duas músicas + gerar_sons.py (regera tudo)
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
| `tick` | `Sound.tick()` / `Sound.previewTick(ch)` | contagem 3‑2‑1 da rodada, pedido de entrada na sala e cada passo/tic das barras de volume do modal de áudio (geral/música/efeitos) | tique de relógio mecânico (`fontes/tick.song`, pico −7 dBFS): estalo de ruído (1,7–6,5 kHz) + ressonâncias metálicas FM (1.980 Hz e 3.400 Hz) + baque grave ~270 Hz; nos sliders toca no ganho-alvo da própria faixa | 0,08 s | estéreo |
| `rodada_vitoria` | `Sound.roundWin()` | **Vitória da rodada**: `fx.k === 'roundEnd'`, `phase !== 'matchEnd'`, você venceu | receita `level_up` (base D5, fanfarra + sinos) | 1,26 s | estéreo |
| `rodada_derrota` | `Sound.roundLose()` | **Derrota da rodada**: `fx.k === 'roundEnd'`, `phase !== 'matchEnd'`, você perdeu | frase A‑F‑E‑D (triangle + saw grave) | 1,55 s | estéreo |
| `jogo_vitoria` | `Sound.startVictory()` (uma vez) | **Vitória do jogo (melhor de 3)**: `phase === 'matchEnd'` e você é o campeão | fanfarra em Ré maior em 3 frases (chamada, tema, subida) + acorde de Ré com sinos, prato e 808; chip lead, metais, cordas, baixo e bateria. Toca **uma única vez** com fade curto no fim (sem loop): ver seção abaixo | 6,00 s | estéreo |
| `jogo_derrota` | `Sound.loseGame()` | **Derrota do jogo (melhor de 3)**: `phase === 'matchEnd'` e outro jogador é o campeão | tema melancólico em Ré menor (D‑C‑Bb‑A‑G‑F‑E‑D) com pad, sino grave e baixo descendentes | 5,00 s | estéreo |
| `som_ligar` | `Sound.ui('soundOn')` | botão 🔊 da topbar ao **ligar** o som e ao abrir a engrenagem ⚙ (os botões de mudo das faixas não tocam) | arpejo D5‑F#5‑A5‑D6 + sino | 0,60 s | estéreo |
| `selecao_personagem` | `Sound.charSelect()` | clique em um personagem no seletor do lobby (também ao ver outro jogador mudar de vaga e, na v1.5.1, ao concluir uma troca de lugar com vaga ocupada — bot ou outro jogador) | duas notas suaves E5→B5 com halo E6 (triangle + sine, reverb curto); pico −9 dBFS | 0,52 s | estéreo |
| `alerta_troca` | `Sound.swapAlert()` | `msg.t === 'swapRequest'` (outro jogador pede para trocar de lugar com você no lobby — substitui o bipe duplo antigo de `tick`) | duas notinhas suaves e ascendentes D5→A5 com halo D6 quase imperceptível (triangle abafado + sine, reverb curto); pico −7 dBFS | 0,50 s | estéreo |
| `bombarena_partida` | `Sound.startMusic()` (loop) — chave `music` | música da partida nos demais mapas (Arena Voltaica e mapa padrão): toca em loop em `playing`/`roundEnd` e para em `matchEnd`, no lobby ou ao sair | tema synthwave em Ré menor, 144 BPM | 120,00 s (loop) | estéreo |
| `bombarena_campos_gramados` | `Sound.startMusic()` (loop) — chave `musicMeadow` | música da partida quando o mapa ativo é **Campos Gramados**: toca em loop em `playing`/`roundEnd` e para em `matchEnd`, no lobby ou ao sair | pastoral-arcade em Dó maior, 108 BPM, 4/4, 48 compassos: flauta, ocarina, harpa, marimba, pad, cordas, baixo acústico, sub, bumbo/madeira/chocalho/palmas/pratos, sinos, gorjeios e vento (score `fontes/campos_gramados.song` + `layer_loop`) | 106,67 s (loop) | estéreo |
| `rajada_vento` | `Sound.setGust(level)` (loop, chave `gust`) | **Rajada de Vento** de Campos Gramados: leito de ventania em loop enquanto `event.gust.active` em `playing` na tela de jogo (volume = ganho 0,6 × envelope × 0,55–1,0 conforme a potência; para ao terminar a rajada, sair da partida/rodada, ocultar a aba ou silenciar os efeitos; fonte `fontes/gerar_rajada_vento.py`) | dois sopros desiguais em loop circular de 5,0 s: corpo grave 55–230 Hz, médios 150–700 Hz, brilho 450–1500 Hz, sopro 900–4200 Hz, assobio grave C5 (~523 Hz) e agudo C6 (~1046 Hz) nos picos, véu de ar 3,2–7,0 kHz; pico −1,4 dBFS, ~−16 LUFS-I | 5,00 s (loop) | mono |

Cobertura: todos os métodos do objeto `Sound` (`drop`, `boom`, `brick`, `pickup`, `burn`,
`die`, `roundWin`, `roundLose`, `startVictory`/`stopVictory`, `loseGame`, `tick`,
`seal` (também usado para as paredes azuis que sobem, `fx.k === 'wallRise'`, v1.6; `unwall` não existe mais), `ui`, `charSelect`, `shieldBreak`, `shieldEnd`, `swapAlert`, `setGust`/`stopGust`) + a música da partida
(`startMusic`/`stopMusic`, com `musicTrack()` escolhendo `musicMeadow` ou `music` pelo mapa ativo). `pickup` tem três sons distintos (um por power-up).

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

As duas músicas da partida usam ganho **0,25** em `SOUND_GAIN` (`music` e `musicMeadow`), bem
abaixo dos efeitos, porque são contínuas e com pico cheio: assim explosões, bombas, power-ups e
avisos ficam audíveis por cima delas. A trilha de Campos Gramados foi masterizada com ≈ −14,5
LUFS-I contra −14,1 LUFS-I da clássica, então o mesmo ganho 0,25 mantém o mesmo volume percebido. Os demais ganhos da tabela são relativos entre si. Na prática, `selecao_personagem`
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

## Integração (feita)

Os arquivos usados pelo jogo ficam em `bomberman/public/assets/audio/` (os 23 efeitos/jingles/UI +
`bombarena_partida.ogg` + `bombarena_campos_gramados.ogg` = 25 OGGs; o `som_desligar.ogg` foi
removido na v1.5.2.4; os scores das músicas ficam em `sons/fontes/bombarena_partida.song` e
`sons/fontes/campos_gramados.song`, e há também os scores `selecao_personagem.song`,
`alerta_troca.song`, `escudo_expirar.song`, `jogo_vitoria.song`, `jogo_derrota.song` e `tick.song`;
a ventania usa `sons/fontes/gerar_rajada_vento.py`).
O `server.js` serve essa pasta em `/assets/audio/*.ogg` (e mantém `/sons/*.ogg` como alias legado), com
`Content-Type: audio/ogg` e cache de 1 dia. No cliente (`public/game.js`), o objeto `Sound`:

- cria o `AudioContext` no carregamento (suspenso) e baixa/decodifica todos os arquivos uma vez
  com `fetch` + `decodeAudioData`, retomando o contexto no primeiro gesto (`pointerdown`, teclas
  e botões);
- toca efeitos e jingles com `AudioBufferSourceNode` e os ganhos relativos da tabela de níveis
  (`SOUND_GAIN`; a música da partida fica em `music: 0.25` para não abafar os efeitos), com um
  compressor no caminho principal; o botão 🔊/🔇 controla o ganho master
  (`MASTER_GAIN`), ao ligar toca `som_ligar` e ao desligar fica em silêncio (não existe mais
  `som_desligar.ogg`); o `som_ligar` toca no barramento `uiBus` mesmo com o mudo geral ligado,
  mas os botões de mudo das faixas do modal não o disparam. As barras de volume chamam
  `Sound.previewTick(ch)`, que toca `tick` uma vez por mudança real de valor no volume-alvo da
  faixa (geral/música/efeitos);
- usa `loop = true` para as duas músicas da partida (`music` = `bombarena_partida.ogg` e
  `musicMeadow` = `bombarena_campos_gramados.ogg`, ambas com ganho 0,25), com fade curto ao
  parar; `Sound.musicTrack()` escolhe a faixa pelo mapa ativo da sala (`campos-gramados` →
  `musicMeadow`; Arena Voltaica e demais → `music`); `startMusic()` mantém a mesma faixa tocando
  entre rodadas (não reinicia) e, se o mapa mudar, corta a faixa antiga com fade 0 antes de
  iniciar a nova (nunca há duas músicas ao mesmo tempo); `onBufferReady()` só inicia a faixa se
  o buffer decodificado for o do mapa ativo; a música é sincronizada com a fase da sala em
  `syncMatchAudio()` e para em `matchEnd`, no lobby ou ao sair (`stopMusic()`/`stopAll()`).
  O `jogo_vitoria` é tocado uma única vez como jingle (sem `loop`), com fade curto no fim.
- toca a ventania da Rajada de Vento (`gust` = `rajada_vento.ogg`, ganho 0,6) em loop no barramento
  de efeitos (`sfxBus`), mediado por `Sound.setGust(level)`/`stopGust(fade)`: existe no máximo um
  nó em loop (reaproveitado se a rajada voltar durante o fade), o nível vem de `gustAudioTarget()`
  lido de `event.gust.active/left/durationMs/power`, e o som para quando a rajada termina, a rodada
  ou a partida acaba, a tela sai do jogo, a aba fica oculta, os efeitos são silenciados ou
  `stopAllLoops` é chamado.
