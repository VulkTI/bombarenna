# Revenante — entrega de som

Pacote de áudio do personagem **Revenante** (soldado de armadura preta, viseira vermelha,
arma preta futurista que dispara projétil ciano; habilidade com recarga de 9 s que
desintegra o alvo com contorno ciano + fade-out), sintetizado do zero em Python + numpy
(sem samples), determinístico (sementes fixas) e calibrado no OGG decodificado.

> Escopo desta entrega: **somente** os 5 OGGs novos em `public/assets/audio/`, os 3 geradores
> em `sons/fontes/novos/`, os previews em `docs/revenante/som/` e este documento.
> Nenhum arquivo existente do jogo (`shared/`, `src/`, `public/game.js`, `public/index.html`,
> `public/style.css`, `server.js`, `scripts/`, `test/`, `package.json`, `README.md`,
> `sons/LEIA-ME.md`) foi editado, e nenhuma lógica de jogo foi implementada. As chaves,
> ganhos e linhas de tabela abaixo são **sugestões prontas para copiar** na etapa de
> integração.

## Arquivos criados

| Caminho | Conteúdo |
| --- | --- |
| `public/assets/audio/revenante_disparo.ogg` | tiro da arma de plasma (mono, 0,46 s) |
| `public/assets/audio/revenante_impacto.ogg` | impacto do projétil ciano (mono, 0,40 s) |
| `public/assets/audio/revenante_desintegrar.ogg` | desintegração do alvo (mono, 0,82 s) |
| `public/assets/audio/revenante_carregar.ogg` | recarga / início do cooldown (mono, 1,37 s) |
| `public/assets/audio/sel_personagem_revenante.ogg` | assinatura de seleção do personagem (estéreo, 0,66 s) |
| `sons/fontes/novos/revenante_audio_util.py` | DSP, LUFS-I (BS.1770 simplificado), true peak, bandas, calibração OGG e preview PNG |
| `sons/fontes/novos/gerar_revenante_sfx.py` | gera os 4 SFX do mundo (`--only`, `--previews DIR`, `--verbose`) |
| `sons/fontes/novos/gerar_sel_personagem_revenante.py` | gera a assinatura de seleção (`--previews DIR`) |
| `docs/revenante/som/` | 5 previews PNG (forma de onda + RMS + espectrograma + métricas) e `metricas.json` |

## Métricas finais (OGG decodificado com `soundfile`/libsndfile 1.2.2, 44 100 Hz, Vorbis)

Todas as medições abaixo foram feitas **relendo o OGG gravado** (o pico é calibrado no arquivo
decodificado, iterando o ganho até cair em ±0,025 dB do alvo; na seleção o valor mais próximo
alcançável ficou em −5,96 dBFS, porque o pico decodificado do Vorbis varia em degraus).
`LUFS-I` = BS.1770 simplificado do `revenante_audio_util.py`, conferido contra
`mcs_analysis.py` (mesmos valores até 0,01 dB).

| Arquivo | Chave sugerida no `Sound` | Ganho relativo sugerido | Duração real (amostras) | Canais | Pico (dBFS) | True peak (dBTP) | RMS (dBFS) | LUFS-I | Receita resumida |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `revenante_disparo.ogg` | `revShoot` | 0,80 | 0,460 s (20 286) | mono | −0,99 | −0,44 | −18,64 | −16,37 | estalo seco (ruído em 3 faixas de 0,24–11 kHz + micro-ressonâncias 2,74/4,18 kHz) + corpo de plasma 900→~115 Hz com harmônicos fechando, FM de plasma e tick iônico (1,95→0,9 kHz) + thump sub 146→46 Hz + sizzle picotado 2,8–11,5 kHz + faíscas de Poisson; saturação `tanh` drive 2,20 |
| `revenante_impacto.ogg` | `revHit` | 0,80 | 0,400 s (17 640) | mono | −1,01 | −0,53 | −17,42 | −16,73 | estouro em 4 faixas de ruído (1–9 kHz, 350–2 200 Hz, 180–700 Hz, 300–1 400 Hz) + micro-ressonância 2 050 Hz + bloom 595→165 Hz + anel cristalino inarmônico de 7 parciais D6–D8 com batimentos + crepitar/faíscas + tinks + re-ignição 620→2 100 Hz (~50 ms) + baque 147→52 Hz com toque em 232 Hz |
| `revenante_desintegrar.ogg` | `revDisintegrate` | 0,75 | 0,820 s (36 162) | mono | −0,99 | −0,99 | −16,63 | −17,26 | estalo de abertura + fwoom 194→86 Hz + corpo morno 340→250 Hz + sopro reverso (sobe até ~0,25 s e solta) + tons D4→D5 (FM) e A4→A5 subindo + grânulos filtrados 2,2–9 kHz (113 grãos) + 31 pings D6→A7 com chirp + varredura digital em degraus 1900→360 Hz + núcleo 148→62 Hz + poeira 4–11 kHz; fade-out de 0,66→0,82 s até silêncio |
| `revenante_carregar.ogg` | `revCharge` | 0,60 | 1,370 s (60 417) | mono | −0,99 | −0,97 | −18,87 | −17,94 | zumbido harmônico 55→110 Hz (lowpass 1,4 kHz, ataque 75 ms) + assobio de capacitor 520→1420 Hz (ataque 85 ms) + 8 pulsos de energia acelerando + shimmer 2,6–7,8 kHz e micro-faíscas crescendo + travas mecânicas em 1,060 s (lingueta) e 1,132 s (ferrolho) + respiro residual; **sem bipe de pronto** |
| `sel_personagem_revenante.ogg` | `selCharRevenant` | 0,55 | 0,660 s (29 106) | estéreo | −5,96 | −5,96 | −15,66 | −13,04 | zumbido de energia A1 55→110 Hz (lowpass 780 Hz, relaxa p/ ~104 Hz, L/R desafinados 0,9966/1,0034) + núcleo de plasma FM 110→220 Hz (2 vozes L/R) + brilho E4→E5 com Haas 6 ms + engate metálico macio em 2 toques (0,245 s e 0,330 s, parciais inarmônicos, ataques 24/20 ms) + viseira/sistema F5→D5 em FM (0,380 s e 0,448 s, ataques 32/30 ms) + halos puros D6/A6/D7 (ataques 50–60 ms); zero ruído de banda, ataques ≥ 20 ms |

### Bandas de energia (%, janela de Hanning no arquivo inteiro — mesma régua do `mcs_analysis` / `LEIA-ME`)

| Som | sub (0–60 Hz) | bass (60–250) | lowmid (250–500) | mid (500–2 k) | highmid (2–6 k) | air (6 k+) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `revenante_disparo` | 7,1 | 20,4 | 30,0 | 19,9 | 10,2 | 12,4 |
| `revenante_impacto` | 9,2 | 28,9 | 5,8 | 29,0 | 19,7 | 7,4 |
| `revenante_desintegrar` | 0,1 | 21,2 | 13,1 | 29,7 | 23,1 | 12,8 |
| `revenante_carregar` | 0,1 | 36,8 | 9,6 | 38,2 | 9,3 | 5,9 |
| `sel_personagem_revenante` | 1,3 | 68,5 | 6,9 | 23,1 | 0,2 | 0,0 |

### Decodificação e limites (conferência independente)

| Som | Formato/decodificação | 1ª amostra (abs) | última amostra (abs) | DC | Amostras em full scale | Arquivo |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `revenante_disparo` | OGG/VORBIS, 44 100 Hz, mono | 6,4e−3 | 8,6e−4 | +5,7e−6 | 0 | 14 677 B (255,3 kbps) |
| `revenante_impacto` | OGG/VORBIS, 44 100 Hz, mono | 4,3e−4 | 1,2e−3 | +4,5e−6 | 0 | 11 449 B (229,0 kbps) |
| `revenante_desintegrar` | OGG/VORBIS, 44 100 Hz, mono | 5,6e−4 | 4,8e−5 | −7,7e−5 | 0 | 20 200 B (197,1 kbps) |
| `revenante_carregar` | OGG/VORBIS, 44 100 Hz, mono | 1,2e−4 | 1,2e−4 | −1,4e−5 | 0 | 27 711 B (161,8 kbps) |
| `sel_personagem_revenante` | OGG/VORBIS, 44 100 Hz, estéreo | 8,7e−4 | 8,5e−4 | −2,6e−6 | 0 | 10 967 B (132,9 kbps) |

- Os 4 SFX do mundo são **mono**, 44,1 kHz, pico ≈ −1,0 dBFS; a seleção é **estéreo**, 44,1 kHz, pico ≈ −6,0 dBFS.
- Nenhum arquivo tem amostra em full scale nem ultrapassa 0 dBTP (true peak = −0,44 / −0,53 / −0,99 / −0,97 / −5,96 dBTP).
- Início e fim partem de zero por fades: `disparo` e `impacto` têm fade-in em rampa quadrática de 0,6 ms e 0,5 ms (a 1ª amostra do disparo é −44 dBFS; os transientes existentes do projeto têm 1,3e−2 a 4,1e−2, então é ainda mais suave) e fade-out em cosseno de 0,13 s e 0,14 s; `desintegrar` tem fade-out de 0,16 s (0,66→0,82 s): RMS −42,0 dBFS em 0,66–0,74 s, −59,1 dBFS em 0,74–0,78 s e −80,9 dBFS em 0,78–0,82 s; `carregar` tem fade final de 0,15 s (1,22→1,37 s): a cauda das travas/respiro acaba em ~1,27 s, a partir de 1,28 s o sinal já está abaixo de −77 dBFS e termina em silêncio; a seleção tem fade-in de 10 ms, fade-out de 90 ms e `tanh` suave (1,06).
- O fade-out do `desintegrar` começa em 0,66 s e zera em 0,82 s; o grosso das partículas/pings termina por volta de 0,72–0,76 s, casando com a animação de ~650–750 ms.
- `carregar` tem 1,370 s: rampa suave de energia até o pico (amostra de pico em 1,064 s; travas em 1,060 s e 1,132 s), cauda curta e silêncio a partir de 1,28 s. **Não há bipe de "pronto"** depois das travas.

## Observações de mixagem e identidade

- **Calibração de loudness**: os alvos foram tirados dos SFX existentes medidos com a mesma
  régua — `raio_atingir` LUFS-I −18,44 / RMS −19,72; `tijolo_quebrar` −15,95 / −15,58;
  `bomba_explodir` −16,58 / −11,69; `porta_lab_fechar` −16,02 / −14,53. O Revenante fica na
  faixa dos impactos/tiros do mundo (−16,4 a −17,9 LUFS-I), com ganhos relativos de 0,60–0,80
  para não dominar o mix.
- **Ganhos relativos sugeridos** (`SOUND_GAIN`):
  - `revShoot` 0,80 e `revHit` 0,80 — são os eventos mais frequentes; ficam abaixo de
    `boom` (1,0) e `labDoor` (0,9) e na mesma ordem de `labPowerDown` (0,8).
  - `revDisintegrate` 0,75 — assinatura da habilidade, um pouco mais discreta que o impacto
    porque tem muito conteúdo em highmid/air (percebido mais alto no mesmo RMS).
  - `revCharge` 0,60 — fundo ouvido por todos a cada 9 s; propositalmente mais baixo
    (`LUFS-I −17,94`), com ataque lento e sem "pronto" no fim, para não cansar.
  - `selCharRevenant` 0,55 — exatamente o padrão de `selCharRobo/Neve/Maga/Lancador`.
- **Assinatura de seleção** (`sel_personagem_revenante.ogg`): 0,66 s, estéreo, pico −5,96 dBFS,
  RMS −15,66 dBFS, LUFS-I −13,04 — praticamente o mesmo perfil de loudness do `sel_personagem_robo`
  (−12,91 LUFS-I, RMS −15,78, pico −6,01), mas com receita própria: zumbido de armadura
  acordando (A1→A2), plasma FM subindo, brilho E4→E5, dois engates metálicos macios e a
  terça menor fria da viseira (F5→D5) com halos D6/A6/D7. Sem ruído de banda/"vento" e com
  ataques ≥ 20 ms (engates 24/20 ms, viseira 32/30 ms, zumbido 60 ms, plasma 45 ms, brilho
  90 ms, halos 50–60 ms). Distinta das quatro assinaturas existentes (Robô: servo 150→238 Hz +
  quinta; Neve: pof grave 190→102 Hz; Maga: sinos de vidro D5–F6; Lançador: thwip elástico
  700→220 Hz).
- **Diferenciação dos 4 SFX do mundo**:
  - `disparo` é um tiro seco: ataque forte (amostra de pico em 1,4 ms), plasma descendo
    900→~115 Hz com zoeira harmônica, thump sub 146→46 Hz e cauda de faíscas; crista 17,7 dB.
  - `impacto` tem estouro mais cheio em 4 faixas, "bloom" 595→165 Hz, anel cristalino em
    D6–D8 e o chirp de re-ignição em ~50 ms (620→2100 Hz); spectro e envelope bem diferentes
    do disparo e de `raio_atingir` (0,62 s, trovão/estalo) e `tijolo_quebrar` (0,42 s,
    estilhaço + mini explosão).
  - `desintegrar` é granular e arejado (highmid 23%, air 13%): 113 grãos e 31 pings que
    rareiam, sopro reverso e fade-out suave; sem compressão (`glue` drive 0,15) para preservar
    a dinâmica.
  - `carregar` é tonal e crescente (hum + assobio + 8 pulsos + brilho), fechando em duas travas
    metálicas (parciais 392/776/1265/1990 Hz + knock 172→92 Hz; 318/628/1010/1610 Hz + knock
    138→70 Hz), sem qualquer nota/beep depois delas.
- **LUFS-I**: valor "aproximado" no sentido de BS.1770 simplificado (K-weighting por FFT,
  janelas de 400 ms com sobreposição de 75% e gating −70/−10 LU); não é um medidor certificado.
  A implementação foi validada contra `mcs_analysis.py` do skill `procedural-audio` (LUFS e
  bandas idênticos em todos os 5 arquivos).
- **Pico**: o pico em dBFS é o pico de amostra do OGG decodificado, calibrado por iteração de
  ganho (expoente 0,90) e, se necessário, varredura fina de ganho; o `true peak` (sobreamostragem
  4×) está na tabela e fica sempre abaixo de 0 dBTP.

## Linhas prontas para a tabela de `sons/LEIA-ME.md`

Formato das colunas: `| Arquivo | Chave/método no Sound (game.js) | Quando toca no jogo | Construção | Duração | Canais |`

```markdown
| `revenante_disparo` | `Sound.revShoot()` (chave `revShoot`) | disparo da arma de plasma do Revenante (`fx.k === 'revShoot'`, a integrar no cliente) | estalo seco + plasma 900→~115 Hz com harmônicos fechando, FM e tick iônico + thump sub 146→46 Hz + sizzle picotado e faíscas (`fontes/novos/gerar_revenante_sfx.py`); pico −1,0 dBFS, RMS −18,6 dBFS, LUFS-I −16,4 | 0,46 s | mono |
| `revenante_impacto` | `Sound.revHit()` (chave `revHit`) | projétil ciano do Revenante acerta alvo/obstáculo (`fx.k === 'revHit'`, a integrar) | estouro em 4 faixas de ruído (0,18–9 kHz) + bloom 595→165 Hz + anel cristalino D6–D8 + crepitar/faíscas + re-ignição 620→2100 Hz (~50 ms) + baque 147→52 Hz (`fontes/novos/gerar_revenante_sfx.py`); pico −1,0 dBFS, LUFS-I −16,7 | 0,40 s | mono |
| `revenante_desintegrar` | `Sound.revDisintegrate()` (chave `revDisintegrate`) | habilidade do Revenante desintegra o alvo, casando com a animação de ~650–750 ms (`fx.k === 'revDisintegrate'`, a integrar) | estalo de abertura + fwoom 194→86 Hz + corpo 340→250 Hz + sopro reverso (~0,25 s) + tons D4→D5/A4→A5 + grânulos 2,2–9 kHz + pings D6→A7 + varredura 1900→360 Hz + núcleo 148→62 Hz, com fade-out de 0,66→0,82 s (`fontes/novos/gerar_revenante_sfx.py`); pico −1,0 dBFS, LUFS-I −17,3 | 0,82 s | mono |
| `revenante_carregar` | `Sound.revCharge()` (chave `revCharge`) | início da recarga de 9 s da habilidade do Revenante (`fx.k === 'revCharge'`, a integrar) — ouvido por todos, sem bipe de pronto | zumbido 55→110 Hz + assobio de capacitor 520→1420 Hz + 8 pulsos acelerando + shimmer/micro-faíscas + travas em 1,060 s e 1,132 s, ataque suave (`fontes/novos/gerar_revenante_sfx.py`); pico −1,0 dBFS, LUFS-I −17,9 | 1,37 s | mono |
| `sel_personagem_revenante` | `Sound.selChar('revenante')` (grupo `selChar`, chave `selCharRevenant`) | escolher o Revenante no seletor de personagem (avatar e pílulas de personagem da Ajuda) | **sem ruído/vento e sem cliques:** zumbido A1 55→110 Hz, plasma FM 110→220 Hz, brilho E4→E5, engate metálico macio em 2 toques (0,245/0,330 s) e viseira F5→D5 em FM (0,380/0,448 s) com halos D6/A6/D7; ataques ≥ 20 ms (`fontes/novos/gerar_sel_personagem_revenante.py`); pico −6,0 dBFS, LUFS-I −13,0 | 0,66 s | estéreo |
```

## Trechos prontos para `src/client/06a-som-config.js` (sugestão — não editado)

```js
// SOUND_FILES
revShoot: 'assets/audio/revenante_disparo.ogg',
revHit: 'assets/audio/revenante_impacto.ogg',
revDisintegrate: 'assets/audio/revenante_desintegrar.ogg',
revCharge: 'assets/audio/revenante_carregar.ogg',
selCharRevenant: 'assets/audio/sel_personagem_revenante.ogg',

// SOUND_GAIN
revShoot: 0.8, revHit: 0.8, revDisintegrate: 0.75, revCharge: 0.6,
selCharRevenant: 0.55,  // mesmo ganho dos demais selChar*
```

Em `src/client/06b-som-motor.js` (linha 737, hoje
`const key = id === 'neve' ? 'selCharNeve' : id === 'maga' ? 'selCharMaga' : id === 'lancador' ? 'selCharLancador' : 'selCharRobo';`),
acrescentar o caso do Revenante antes do fallback: `id === 'revenante' ? 'selCharRevenant' :`.
Os disparos de `fx.k === 'revShoot' | 'revHit' | 'revDisintegrate' | 'revCharge'` ficam para
a etapa de lógica do personagem (fora do escopo desta entrega).

## Como regerar

Pré-requisitos: Python 3 com `numpy`, `soundfile` e `Pillow` (Pillow só para `--previews`).
Neste ambiente: `C:\Users\Usuario\AppData\Local\Python\bin\python.exe` (Python 3.14, numpy 2.5.3,
soundfile 0.14.0/libsndfile 1.2.2, Pillow 13.0.0). A partir de `bomberman/`:

```powershell
# os 4 SFX do mundo (OGG em public/assets/audio/)
& "C:\Users\Usuario\AppData\Local\Python\bin\python.exe" -X utf8 sons/fontes/novos/gerar_revenante_sfx.py
# um só: --only revenante_disparo | revenante_impacto | revenante_desintegrar | revenante_carregar
# com previews + metricas.json:
& "C:\Users\Usuario\AppData\Local\Python\bin\python.exe" -X utf8 sons/fontes/novos/gerar_revenante_sfx.py --previews docs/revenante/som

# assinatura de seleção (OGG em public/assets/audio/)
& "C:\Users\Usuario\AppData\Local\Python\bin\python.exe" -X utf8 sons/fontes/novos/gerar_sel_personagem_revenante.py --previews docs/revenante/som
```

Os dois scripts gravam `metricas.json` em `--previews DIR` mesclando as chaves (cada um
atualiza as suas). Os 4 SFX do mundo usam sementes fixas (`np.random.default_rng(0x5E7A01)`,
`0x1A9C02`, `0xD31503`, `0xC0A403`); a seleção não usa números aleatórios (nenhuma camada tem
ruído). A síntese é determinística: duas execuções produzem o mesmo PCM e o OGG decodificado é
idêntico amostra a amostra (mesmo pico, RMS, LUFS e tamanho em bytes). O arquivo OGG em si não
é idêntico byte a byte entre execuções porque o libsndfile grava um número de série Ogg
diferente a cada vez (4 bytes no offset 14) — o payload Vorbis é o mesmo.

## Previews

Em `docs/revenante/som/`:

- `revenante_disparo.png`, `revenante_impacto.png`, `revenante_desintegrar.png`,
  `revenante_carregar.png`, `sel_personagem_revenante.png` — cada PNG (1500×860) mostra título
  e receita, forma de onda (mono em ciano; estéreo com L em ciano e R em rosa) com curva de RMS
  em branco, marcas de tempo da receita, espectrograma em frequência log (30 Hz–18 kHz),
  métricas da tabela (duração, taxa, pico, true peak, RMS, crista, LUFS-I, DC, 1ª/última
  amostra, full scale, tamanho/kbps) e barra de bandas.
- `metricas.json` — todas as métricas numéricas dos 5 sons (fonte da tabela acima).

Observações visuais da revisão dos PNGs: `disparo` tem ataque forte e cauda limpa com varredura
de plasma contínua (sem buracos); `impacto` mostra o chirp de re-ignição em ~50 ms e o anel
cristalino decaindo; `desintegrar` mostra corpo grave + sopro/grãos + pings e fade-out suave
até o silêncio (RMS abaixo de −80 dBFS nos últimos 40 ms); `carregar` mostra a rampa crescente,
os pulsos e as duas travas isoladas no fim, com silêncio depois; a seleção mostra o crescimento
suave em L/R, os engates e a viseira, sem transientes secos e sem ruído de banda no
espectrograma.
