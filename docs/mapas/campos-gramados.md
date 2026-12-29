# Campos Gramados — brief de arte do mapa `campos-gramados`

> **Status (v1.8.0 — liberado para todos os jogadores, sem bloqueio no servidor nem no cliente):** mapa registrado em `shared/maps.js` **com a arte própria entregue e integrada** — os quatro JPGs (`thumb`, `lobby-bg`, `match-ultrawide`, `match-portrait`) e os sprites de FX (`fx/butterfly-sheet.webp`, `fx/pollen-sprite.webp`, `fx/windmill-rotor.webp`, `fx/windmill-flag-sheet.webp`, `fx/meadow-sway-*.webp`) estão em `public/assets/maps/campos-gramados/`, gerados proceduralmente por `scripts/gen-campos-art.py` e `scripts/gen-fx-sprites.py` (PIL/numpy). **Na v1.7.1** a arte dos quatro JPGs foi **refeita** (mesma cena de campo em hora dourada, novas composições; mesmo contrato de dimensões, formato e peso) e o evento especial de **Paredes Azuis** foi **removido**. Na **v1.8.0** o **Raio da Arena Voltaica** foi reformulado e **Campos Gramados ficou só com os anéis**. **Na v1.9.0 Campos Gramados ganhou o evento especial `meadow-gust` — a Rajada de Vento** (`event: { kind: 'meadow-gust', name: 'Rajada de Vento' }`): de tempos em tempos rajadas aleatórias empurram todos os jogadores vivos (humanos e bots) para a esquerda com pico de 0,06–0,10 px/ms e envelope suave de 0,9 s (~102–330 px por rajada) e agitam o cenário `meadow`: ele **acelera suavemente** (rampa de 2 s antes de a rajada começar, pico de 2× enquanto ela sopra e retorno ao ritmo normal em 2 s depois; `?v=45`), com flores mais inclinadas para a esquerda, riscos de vento um pouco mais curvados/brilhantes e sol um pouco mais forte, **sem nenhum aviso em texto** da rajada; riscos de vento, pétalas, pólen e borboletas passam por cima da arena pelo `#arenaFront` (ver §6.1 e §7). O **moinho da arte de partida é animado** desde a v1.8.0: a torre ficou sólida, as velas saíram de `match-ultrawide.jpg`/`match-portrait.jpg` e giram no cliente pelo `MapFx` com `fx/windmill-rotor.webp` e `fx.windmill` (lobby e miniatura seguem com o moinho estático). **Na v1.8.x** `match-ultrawide.jpg` passou a **2048×864 (21:9)** (novas âncoras `fx.windmill.wide`) e **todo o FX de ambiente saiu do canvas da arena para o cenário (`#mapFx`, `fx.meadow`)**: vento oeste (tela: direita → esquerda), pétalas, pólen, **borboletas voando** e **flores que balançam** em 3 camadas RGBA (`fx/meadow-sway-*.webp`); a **bandeirola âmbar** ondula no sprite sheet `fx/windmill-flag-sheet.webp` (12 quadros a 13 fps, `fx.windmill.flag`) e os **raios de sol** são um leque aditivo no `#mapFx` (`fx.sun`: 13 feixes na arte larga, 11 no retrato). Além disso, Campos Gramados passou a declarar também a **Borboleta Ladra de Bombas** (`borboleta-ladra`), que roda **junto com a Rajada de Vento na mesma partida**, de forma independente (lista `events`/`eventsFor`; a Rajada segue como evento primário/legado em `event`/`eventFor`) — ver §6.1 e `docs/borboleta-ladra-de-bombas.md`. Na **v1.7.5** a Rajada de Vento ganhou som de ventania próprio em loop (`rajada_vento.ogg`, 5,0 s, via `Sound.setGust()` preso a `event.gust`), a Borboleta Ladra escala com os jogadores (até 4 borboletas/slots simultâneos em `event.thieves`, `event.thief` = slot 0; índices distintos do saco por rodada; na v1.7.6 o total de tentativas/botes não ganha mais bônus por jogador extra e fica em 0–3 por rodada, no máximo 3 ladras ativas) e os girassóis das extremidades esquerda/direita do canteiro wide (`u ≈ 0,01`/`0,99`) foram removidos para não aparecerem cortados pela borda da arte; o canteiro wide ficou com **2 girassóis inteiros por lado** (`u = 0,208/0,273` à esquerda e `0,760/0,833` à direita), dentro da faixa visível em 16:9 e no celular deitado (~2,16:1) e com margem para o cisalhamento do balanço/rajada (`match-ultrawide.jpg` e `fx/meadow-sway-wide-l/r.webp` regerados; `wide-l` 680×399, rect `[0, 465, 680, 399]`; `wide-r` 691×434, rect inalterado). Este brief continua sendo o contrato de arte. **Trilha sonora própria:** Campos Gramados tem música própria, *"Brisa entre Flores"* (pastoral-arcade, 108 BPM, Dó maior, 4/4, 48 compassos, loop perfeito de 106,67 s, `public/assets/audio/bombarena_campos_gramados.ogg`), escolhida pelo cliente quando o mapa ativo é `campos-gramados`; Arena Voltaica e os demais mapas seguem com `bombarena_partida.ogg` (Ré menor, 144 BPM). A integração não altera arte, `MapFx`, eventos nem SFX — ver §6.2.
> **Público:** artista de ilustração/UI, animador e quem for preencher os assets no código.
> **Relacionados:** `docs/mapas/animacoes-e-fx.md` (FX e animações), `shared/maps.js`, `public/assets/maps/campos-gramados/theme.json`, `public/assets/maps/arena-voltaica/` (referência de assets prontos).

---

## 1. Ficha do mapa

| Campo | Valor |
| --- | --- |
| `id` | `campos-gramados` |
| Nome | **Campos Gramados** |
| Tagline | *Onde a brisa sopra entre flores e pedras antigas.* |
| Descrição (no registro) | Uma clareira ensolarada entre colinas verdes, com flores, borboletas e uma arena rústica de pedra coberta de musgo e madeira antiga. |
| Conceito | Campo florido e exuberante, colinas verdes onduladas, luz de fim de tarde suave e dourada, muito vivo e acolhedor. |
| Evento da rodada | **Rajada de Vento** (`meadow-gust`, primário/legado em `event`) **+ Borboleta Ladra de Bombas** (`borboleta-ladra`), os dois eventos declarados em `events` e rodando juntos na mesma partida, de forma independente: a rajada empurra os jogadores vivos para a esquerda e acelera suavemente o cenário (2 s antes, no pico durante e 2 s depois), sem aviso em texto; a borboleta persegue um alvo sorteado, rouba uma bomba (pausando o pavio), carrega e larga em outra casa. Ambos convivem com o fechamento global em anéis (ver §6.1 e `docs/borboleta-ladra-de-bombas.md`). |
| FX ambiente | `meadow` **no cenário**: fundo no `#mapFx` atrás da arena (flores que balançam para a esquerda `meadow-sway-*.webp`, rotor e bandeirola do moinho `windmill-flag-sheet.webp`, raios de sol `fx.sun`) e efeitos aéreos **por cima da arena** pelo `#arenaFront` (riscos de vento oeste, pétalas, pólen procedural + sprite `pollen-sprite.webp`, 5 borboletas voando (larga) / 5 (retrato) com `butterfly-sheet.webp`, sempre visíveis em voo contínuo — alpha 1, sem fade; o `#mapFx` é recortado fora do retângulo da arena para a passagem contínua pelas bordas sem duplicar); a arena não tem ambiente de prado dentro do canvas do jogo — ver §7. |
| Assets | `assets: { thumb, lobbyBg, matchUltrawide, matchPortrait }` preenchido (arte própria desde a v1.7.0, **refeita na v1.7.1**, larga em **2048×864 = 21:9** na v1.8.x) + `fx.sprites = { butterfly, pollen, windmillRotor, windmillFlag, swayWideL, swayWideR, swayPortrait }` (WebPs em `fx/`). |
| Tabuleiro | Sempre **15×13** (o mapa é só tema visual; regras e colisão não mudam). |

**Direção de arte em uma frase:** uma clareira de campo em estilo cartoon-arcade (formas gordinhas, contornos suaves, luz quente), com a arena rústica de pedra musgosa e madeira antiga no centro; o entorno é que conta a história — flores, borboletas, colinas, moinho ao longe e vento na vegetação. O verde é o protagonista; o âmbar (`#ffd166`) é o acento de luz; o azul/índigo de Arena Voltaica não domina nenhuma área.

---

## 2. Onde o mapa vive (contrato técnico)

```
public/assets/maps/campos-gramados/
  theme.json           ← espelho de documentação do registro (NÃO é lido em runtime)
  thumb.jpg            ← 640×400  (miniatura dos cards de mapa)
  lobby-bg.jpg         ← 1920×1080 (fundo do lobby / páginas da sala)
  match-ultrawide.jpg  ← 2048×864 (21:9) (fundo da partida em paisagem/desktop; centro 16:9 = x 0,125–0,875)
  match-portrait.jpg   ← 1080×1920 (fundo da partida em retrato / celular em pé)
  fx/
    butterfly-sheet.webp ← 384×64, 6 quadros (borboleta; matizes âmbar/azul/lilás/pêssego em runtime)
    pollen-sprite.webp   ← 16×16 (pólen grande cintilante)
    windmill-rotor.webp  ← 1024×1024 RGBA (4 velas + cubo do moinho; eixo no centro, girado no MapFx)
    windmill-flag-sheet.webp   ← 1728×72 RGBA, 12 quadros de 144×72 (bandeirola âmbar do moinho: mastro à direita, ponta para a esquerda)
    meadow-sway-wide-l.webp    ← 680×399 RGBA, rect [0, 465, 680, 399] na arte larga (canteiro/flores/folhas/tufos que balançam)
    meadow-sway-wide-r.webp    ← 691×434 RGBA, rect [1357, 430, 691, 434] na arte larga
    meadow-sway-portrait.webp  ← 1080×759 RGBA, rect [0, 1161, 1080, 759] na arte retrato (canteiro inferior)
```

- As camadas `meadow-sway-*.webp` saem do mesmo `scripts/gen-campos-art.py` (recortadas da arte base: as flores/folhas/tufos do canteiro **não** ficam no JPG, só as sombras ancoradas no chão) com o mesmo grade de cor + véu do CSS (`.map-bg::after`, 0,22 no topo a 0,50 na base), para casarem com o JPG quando desenhadas acima do véu no `#mapFx`. As **borboletas não são mais pintadas** em `match-ultrawide.jpg` nem `match-portrait.jpg`; desde a v1.8.x o JPG também não tem a **bandeirola** do moinho (fica só o mastro com a bolinha dourada do topo; a bandeirola é o sprite `windmill-flag-sheet.webp`) nem os **raios de sol** (fica o disco/halo do sol; o leque de feixes é `fx.sun` no `MapFx`).

- O registro oficial fica em **`shared/maps.js`** (fonte única para servidor e cliente). A entrada de Campos Gramados tem `assets` com os quatro JPGs, `event: { kind: 'meadow-gust', name: 'Rajada de Vento' }` (primário/legado) + `events: [meadow-gust, { kind: 'borboleta-ladra', name: 'Borboleta Ladra' }]` e `fx: { ambient: 'meadow', sprites, windmill, meadow, sun }` — ver resumo abaixo; o `theme.json` da pasta espelha `assets`, `event`, `events` e todo o `fx` (documentação — não é lido em runtime).
- O cliente **nunca** lê `theme.json` nem URL fixa: `game.js` usa `Bombarena.maps.getMap/listMaps/assetUrl/mergeTheme/eventFor/eventsFor` e `applyMapTheme()` grava as variáveis CSS no `<html>`:
  - `thumb` → `<img src="${assetUrl(map,'thumb')}">` no card do modal de mapa e no resumo do lobby;
  - `lobbyBg` → `--lobby-bg-img` (fundo do lobby dentro da sala);
  - `matchUltrawide` → `--match-bg-wide` (partida em paisagem/desktop);
  - `matchPortrait` → `--match-bg-portrait` (partida em retrato, via `@media (orientation: portrait)`).
- `assetUrl(map, key)` devolve `/assets/maps/campos-gramados/<arquivo>` quando a chave está preenchida em `assets` — e `''` quando `assets` está vazio. `fxAssetUrl(map, rel)` resolve a URL de um sprite de `fx.sprites` (`/assets/maps/<id>/<rel>`). `GET /api/maps` expõe `listMaps()`.
- O menu principal **não** mostra arte de mapa: lá valem só os gradientes azul/roxo/laranja e os orbes animados (`body[data-screen="menu"] .map-bg` fica oculto). O tema Campos Gramados aparece ao selecioná-lo/criar a sala com ele e dentro da sala (lobby e partida).

### Estado atual no registro (já implementado)

```js
// shared/maps.js — MAPS['campos-gramados'] (resumo)
{
  id: 'campos-gramados',
  name: 'Campos Gramados',
  tagline: 'Onde a brisa sopra entre flores e pedras antigas.',
  description: 'Uma clareira ensolarada entre colinas verdes, com flores, borboletas e uma arena rústica de pedra coberta de musgo e madeira antiga.',
  assets: {                                // preenchido (v1.7.0; arte refeita na v1.7.1)
    thumb: 'thumb.jpg',
    lobbyBg: 'lobby-bg.jpg',
    matchUltrawide: 'match-ultrawide.jpg',
    matchPortrait: 'match-portrait.jpg',
  },
  arena: MEADOW_ARENA,                     // §3.1
  lobby: MEADOW_LOBBY,                     // §3.2
  match: MEADOW_MATCH,                     // §3.3
  event: { kind: 'meadow-gust', name: 'Rajada de Vento' }, // evento primário/legado (v1.9.0)
  events: [                                            // eventos do mapa (rodam juntos)
    { kind: 'meadow-gust', name: 'Rajada de Vento' },
    { kind: 'borboleta-ladra', name: 'Borboleta Ladra' },
  ],
  fx: {                                    // sem `gem` (não há gema neste mapa)
    ambient: 'meadow',
    sprites: {
      butterfly: 'fx/butterfly-sheet.webp',
      pollen: 'fx/pollen-sprite.webp',     // v1.7.0
      windmillRotor: 'fx/windmill-rotor.webp', // rotor do moinho animado na partida
      windmillFlag: 'fx/windmill-flag-sheet.webp', // bandeirola âmbar (12 quadros, para a esquerda)
      swayWideL: 'fx/meadow-sway-wide-l.webp',       // flores que balançam (v1.8.x)
      swayWideR: 'fx/meadow-sway-wide-r.webp',
      swayPortrait: 'fx/meadow-sway-portrait.webp',
    },
    // Moinho animado no MapFx: âncoras em fração da arte de partida (2048×864 =
    // 21:9 na larga, 9:16 no retrato); hub = altura do eixo acima da base (em h);
    // rotor = lado do sprite (em h); speed em rad/s; phase0 = pose inicial.
    windmill: {
      spriteKey: 'windmillRotor', hub: 0.855, rotor: 1.30, speed: 0.8, phase0: 0.34,
      wide: { cx: 0.805, baseY: 0.430, h: 0.245 },
      portrait: { cx: 0.775, baseY: 0.2435, h: 0.116 },
      // Bandeirola (v1.8.x): attachX/Y = amarra no mastro (fração do quadro);
      // top = altura da amarra acima da base do moinho (em h); w/h = quadro em múltiplos de h.
      flag: { spriteKey: 'windmillFlag', frames: 12, fps: 13, attachX: 0.90, attachY: 0.50, top: 1.344, w: 0.18, h: 0.09 },
    },
    // Cenário no #mapFx (v1.8.x): vento oeste (windDir -1 = direita → esquerda),
    // camadas RGBA das flores (rect [x,y,w,h] em px da arte) e borboletas voando.
    meadow: {
      windDir: -1,
      sway: {
        wide: [{ key: 'swayWideL', rect: [0, 465, 680, 399], phase: 0 },
               { key: 'swayWideR', rect: [1357, 430, 691, 434], phase: 1.37 }],
        portrait: [{ key: 'swayPortrait', rect: [0, 1161, 1080, 759], phase: 0 }],
      },
      butterflies: [ /* 5 na arte larga */ ],
      butterfliesPortrait: [ /* 5 na arte retrato */ ],
    },
    // Raios de sol animados no #mapFx (v1.8.x): leque aditivo ancorado no sol
    // (x/y em fração da arte; r/len em altura da arte; fade = [v0, v1] antes
    // das colinas). rays = [ângulo(rad), sigma(rad), amplitude] — 13 feixes
    // na larga e 11 no retrato (mesmo sorteio seed 21 do antigo god_rays).
    sun: {
      color: [255, 208, 138], strength: 0.25, glow: 0.11,
      wide: { x: 0.848, y: 0.070, r: 0.68, len: 0.62, fade: [0.25, 0.35], rays: [ /* 13 feixes */ ] },
      portrait: { x: 0.255, y: 0.078, r: 0.36, len: 0.26, fade: [0.145, 0.225], rays: [ /* 11 feixes */ ] },
    },
  },
}
```

O `theme.json` da pasta repete `id`, `name`, `tagline`, `description`, `arena`, `lobby`, `match`, `assets`, `event` (`{ kind: 'meadow-gust', name: 'Rajada de Vento' }`, desde a v1.9.0), `events` (os dois eventos: Rajada e Borboleta Ladra) e `fx` (incluindo `fx.sprites`, `fx.windmill` com `flag`, `fx.sun` e `fx.meadow`) — o smoke confere que `gramTheme.event` e `gramTheme.events` são iguais aos do registro. O smoke valida os quatro JPGs (dimensões: larga 2048×864, retrato 1080×1920), os sprites de Campos Gramados (existência, formato, peso, dimensões do rotor 1024×1024, do sprite sheet da bandeirola 1728×72 com alfa = 12 quadros de 144×72 e das 3 camadas de balanço com alfa = rects de `fx.meadow.sway`) e o `theme.json` de ambos os mapas.

### 2.1 Fallback quando um asset falta (continua valendo)

- **A paleta já funciona sozinha:** `applyMapTheme('campos-gramados')` grava `--th-*` e `--m-*`; o `body` usa `--th-bg`, `--th-bg2`, `--th-glow-a`, `--th-glow-b` nos gradientes; cards, botões e chips usam os tokens do tema; o canvas usa `MEADOW_ARENA` (piso, paredes e tijolos). O jogo é jogável normalmente.
- **Fundos:** com `assets` vazio, `assetUrl` retorna `''` e `writeThemeVars` grava `--lobby-bg-img`, `--match-bg-wide` e `--match-bg-portrait` como `none`. O `.map-bg` mostra então só o fundo de fallback: `background-color: var(--th-bg)` (`#07160c`) + gradientes do body, e o scrim do `.map-bg::after` continua por cima. Sem erro de console.
- **Miniatura:** o card do mapa em `#roomCfgMap` testa `mapAssetUrl(m,'thumb')`; vazio → mostra o placeholder `.map-opt-noimg` (🗺️). No resumo do lobby (`lobbySettingsHtml`) a `<img>` da miniatura simplesmente não é renderizada.
- **Cuidado ao preencher `assets` antes do arquivo existir:** com a chave preenchida, `assetUrl` passa a devolver a URL mesmo que o JPG não esteja na pasta — o card exibiria `<img>` quebrada e o fundo tentaria carregar um arquivo inexistente (caindo no fallback visual). Preencha `assets` só quando os quatro arquivos estiverem entregues (ou combine a ordem com o artista).

---

## 3. Paleta oficial (hex exatos do registro)

Use estes valores como verdade. Não introduza cores fora da paleta sem atualizar o registro; a UI (texto, botões, cards) é sempre HTML nas fontes **Baloo 2** (títulos) e **Nunito** (corpo) — nada de texto embutido na arte.

### 3.1 Arena (canvas 15×13)

| Token | Valor | Uso no jogo |
| --- | --- | --- |
| `floor` | `#2f6b2e` | Base do piso (gradiente do tabuleiro) |
| `floorAlt` | `#3a7d36` | Xadrez do piso / segunda parada do gradiente |
| `floorShine` | `#8fd16a` | Brilhos e pontinhos claros no piso (e base para pólen/FX) |
| `floorShade` | `#1c4420` | Sombras do piso e terceira parada do gradiente |
| `grid` | `rgba(220,255,190,0.10)` | Linhas finas da grade (15×13) |
| `border` | `#7a5a2e` | Moldura interna do tabuleiro (tom madeira/terra) |
| `borderBright` | `#d9b36a` | Filete claro interno da moldura (dourado suave) |
| `borderGlow` | `rgba(255,214,120,0.35)` | Reservado para brilho/realce quente da moldura e FX |
| `shadow` | `rgba(10,25,12,0.55)` | Vinheta escura nos cantos do tabuleiro |

**`wall` — blocos de pedra com musgo (paredes fixas):**

| Token | Valor | Papel |
| --- | --- | --- |
| `wall.top` | `#7b8f4a` | Topo iluminado do bloco (pedra esverdeada) |
| `wall.mid` | `#5c6f36` | Corpo/meio do bloco |
| `wall.bottom` | `#3a4a24` | Base/sombra do bloco |
| `wall.outline` | `#1a2412` | Contorno grosso (leitura cartoon) |
| `wall.highlight` | `#d7e89a` | Brilho superior / musgo claro |
| `wall.detail` | `#ffd166` | Detalhe quente de destaque (florzinha, veio, luz âmbar) |
| `wall.stud` | `#e9f2c0` | Pontos/rebites claros (pedrinhas, liquen) |

**`brick` — caixote de madeira / fardo de feno (tijolos destrutíveis):**

| Token | Valor | Papel |
| --- | --- | --- |
| `brick.top` | `#c98a4b` | Tábua/face iluminada (madeira clara) |
| `brick.topAlt` | `#a86c34` | Variação da face (tábua alternada / feno) |
| `brick.bottom` | `#6d4022` | Base/sombra |
| `brick.mortar` | `#3c2213` | Frestas entre tábuas / cintas do fardo |
| `brick.highlight` | `#f2c686` | Brilho da aresta |
| `brick.shade` | `#4f2c18` | Sombra profunda interna |
| `brick.outline` | `#20100a` | Contorno |

### 3.2 Lobby / páginas da sala (viram `--th-*`)

| Token | Valor | Variável CSS |
| --- | --- | --- |
| `bg` | `#07160c` | `--th-bg` (fundo do `.map-bg` e fallback) |
| `bg2` | `#123018` | `--th-bg2` |
| `surface` | `rgba(15,38,22,0.82)` | `--th-surface` |
| `surfaceStrong` | `#10291a` | `--th-surface-strong` |
| `surface2` | `#1a3d24` | `--th-surface2` |
| `border` | `rgba(214,255,190,0.16)` | `--th-border` |
| `borderStrong` | `rgba(255,209,102,0.45)` | `--th-border-strong` |
| `text` | `#f7f4e8` | `--th-text` |
| `textMuted` | `#b9d1ae` | `--th-text-muted` |
| `accent` | `#ffd166` | `--th-accent` (botões primários, foco, realce) |
| `accentStrong` | `#ffb84d` | `--th-accent-strong` (gradiente do botão) |
| `accentText` | `#231a05` | `--th-accent-text` (texto sobre o âmbar) |
| `accentSoft` | `rgba(255,209,102,0.18)` | `--th-accent-soft` |
| `secondary` | `#7bd88f` | `--th-secondary` |
| `secondarySoft` | `rgba(123,216,143,0.22)` | `--th-secondary-soft` |
| `success` | `#5fe38f` | `--th-success` |
| `danger` | `#ff7a6b` | `--th-danger` |
| `info` | `#7fd8ff` | `--th-info` (usar com parcimônia: água/borboleta) |
| `glowA` | `rgba(255,209,102,0.38)` | `--th-glow-a` (brilho quente/âmbar) |
| `glowB` | `rgba(94,200,120,0.42)` | `--th-glow-b` (brilho verde) |
| `scrim` | `rgba(4,14,8,0.74)` | `--th-scrim` |

### 3.3 HUD da partida (viram `--m-*`)

| Token | Valor | Variável CSS |
| --- | --- | --- |
| `hudSurface` | `rgba(8,24,14,0.78)` | `--m-hud-surface` |
| `hudBorder` | `rgba(214,255,190,0.22)` | `--m-hud-border` |
| `accent` | `#ffd166` | `--m-accent` |
| `accentText` | `#231a05` | `--m-accent-text` |
| `text` | `#f8f6ea` | `--m-text` |
| `muted` | `#c3d9b6` | `--m-muted` |

---

## 4. Regras de composição (as mesmas de Arena Voltaica)

O fundo do mapa é uma camada fixa atrás de tudo (`.map-bg`: `position: fixed; inset: 0; background-size: cover; background-position: center; background-repeat: no-repeat`). Ou seja: **a imagem cobre a tela inteira e é recortada nas bordas conforme a proporção do aparelho** — o que importa precisa caber com folga no miolo.

**Scrims que o CSS já aplica por cima da arte (não recrie isso na imagem):**

- **Lobby (`.map-bg::after`):** radial escuro nas bordas — transparente até 20% do raio, `rgba(4,6,18,0.42)` em 72% e `var(--th-scrim)` (verde-escuro `rgba(4,14,8,0.74)`) em 100% — mais um véu vertical `rgba(4,6,18,0.12)` → `rgba(4,6,18,0.46)`. O centro fica quase limpo; as bordas escurecem bastante.
- **Partida:** véu vertical `rgba(4,6,18,0.22)` (topo) → `rgba(4,6,18,0.5)` (base). A metade inferior recebe até 50% de escurecimento — pinte-a um pouco mais clara/alta para compensar.

**Onde fica o tabuleiro:** o canvas `#arena` é **opaco** (720×624 lógicos, 15×13), com cantos arredondados (18 px), e fica centralizado na área livre:

- **Desktop (≥ 981 px, sem toque):** coluna de HUD de 240 px à esquerda, dock de bomba/habilidade de 240 px à direita e o tabuleiro no centro exato da tela, ocupando quase toda a altura disponível. Na prática, a arte visível fica nas **laterais (~25–35% de cada lado, parte atrás dos painéis translúcidos)**, numa faixa fina no topo e em qualquer sobra quando a janela é mais larga/baixa.
- **Celular em retrato:** topbar + HUD compacto no topo (~10–14%), tabuleiro na faixa central (quase toda a largura) e **controles de toque no terço inferior** (joystick à esquerda; habilidade e bomba à direita, em diagonal). A arte visível é o topo e a parte de baixo.
- **Celular em paisagem:** tabuleiro reduzido para caber entre o HUD do topo e as laterais de controle (joystick à esquerda, habilidade + bomba à direita, que reservam `--touch-gutter`). O fundo aparece nas laterais e nas sobras superior/inferior.

**Consequências para a arte:**

1. **Zona central calma:** nada de flores grandes, pedras claras ou contraste forte atrás/ao redor do tabuleiro. O centro é coberto pelo tabuleiro na maioria dos casos; nas sobras, precisa ser um degradê suave de campo (verde médio, pouca variação) para a borda âmbar da arena se destacar.
2. **Detalhe importante nas margens externas:** moinho, árvore antiga, arco de pedra, canteiros de flores, borboletas — tudo nas laterais, cantos superiores e faixa inferior, dentro de uma margem de segurança (o `cover` corta as bordas).
3. **Base mais clara que o topo no jogo:** por causa do véu de 22%→50%, o terço inferior da arte deve ser mais luminoso que o normal para continuar legível depois do scrim (sem estourar para branco).
4. **Sem texto, logotipo, marca-d'água, assinatura, moldura de UI, botões ou personagens jogáveis reconhecíveis** (Robô, Boneco de Neve, Maga) em nenhum dos quatro arquivos.

---

## 5. Assets — especificações e composição

Todos: **JPG**, espaço de cor **sRGB**, progressivo, qualidade ~80–85, **sem canal alfa**, sem texto/logotipo/marca-d'água, sem borda ou moldura. Cada arquivo precisa ter **≥ 10 KB** (o `test/smoke.js` valida extensão `.jpg` e tamanho mínimo).

| Arquivo | Chave em `assets` | Onde aparece | Dimensão alvo | Peso alvo |
| --- | --- | --- | --- | --- |
| `thumb.jpg` | `thumb` | Card do mapa (`.map-opt-thumb`, recorte `cover` ~16:9) e resumo do lobby (`.lobby-map-thumb`, 144×81) | **640×400** (16:10) | ≤ 90 KB |
| `lobby-bg.jpg` | `lobbyBg` | Fundo do lobby e das telas da sala (`.map-bg`, `cover`) | **1920×1080** | ≤ 450 KB |
| `match-ultrawide.jpg` | `matchUltrawide` | Fundo da partida em paisagem/desktop | **2048×864 (21:9)** — mesmo padrão da Arena Voltaica (o `cover` em 16:9 mostra x 0,125–0,875; em 21:9 mostra a arte inteira; `MapFx` usa 2048/864 como proporção real) | ≤ 650 KB |
| `match-portrait.jpg` | `matchPortrait` | Fundo da partida em retrato (celular em pé) | **1080×1920** | ≤ 450 KB |

Referência real de peso (Arena Voltaica): `thumb.jpg` 46 KB (480×270), `lobby-bg.jpg` 226 KB (1920×1080), `match-ultrawide.jpg` 274 KB (2048×864), `match-portrait.jpg` 217 KB (1080×1920). Em Campos Gramados, a arte foi **refeita na v1.7.1** por `scripts/gen-campos-art.py` e os quatro JPGs entregues cabem nas dimensões e nos limites de peso da tabela acima (o smoke confere que os quatro são servidos como JPEG e têm ≥ 10 KB).

### 5.1 `thumb.jpg` (640×400) — o cartão do mapa

- **Função:** vender o mapa em ~160×90 px dentro do modal de configurações da sala (fundo escuro, canto arredondado). Precisa ser lido de relance.
- **Composição:** cena-herói do campo: a clareira com a arena rústica (arco/pedras com musgo e madeira) em primeiro plano, colinas verdes e o **moinho de vento** como silhueta reconhecível ao fundo (num dos terços, não no centro exato), flores amarelas/brancas/lilases emoldurando as bordas inferiores, céu azul-claro com nuvens suaves e luz dourada. Opcional: 1–2 borboletas como acento.
- **Leitura:** um único ponto focal forte (arena + moinho), formas grandes, saturação alta e alegre; o recorte `cover` corta ~10% em cima/baixo ou nas laterais conforme o card — mantenha o essencial no miolo de 80%.
- **Evite:** detalhes miúdos (somem em 160×90), céu ocupando metade do quadro, texto ou o logotipo do jogo na imagem.

### 5.2 `lobby-bg.jpg` (1920×1080) — o fundo do lobby

- **Função:** cenário por trás da coluna central de lobby (`.lobby-box`, até 900 px de largura, com painéis verde-escuros translúcidos) e dos modais.
- **Composição sugerida:** horizonte de colinas entre 38–45% da altura; **moinho de vento** no terço direito (por volta de 70–80% da largura), numa colina; **árvore antiga frondosa** e/ou arco de pedra com musgo no terço esquerdo; caminho de terra/pedras levando o olhar para o centro; primeiro plano (25–30% de baixo) de campo florido com flores silvestres, pontinhos de pólen e borboletas; céu de fim de tarde suave (azul-claro → creme dourado) com nuvens leves.
- **Área segura:** o centro (≈ 56% da largura × 70% da altura) fica atrás dos painéis — mantenha ali **baixo contraste e pouca informação** (só campo, luz e flores pequenas). Detalhes ricos nas laterais (20% de cada lado) e no topo.
- **Scrim:** o CSS já escurece bordas e base; pinte em tom médio-alto, sem brancos estourados (o scrim é verde-escuro e transforma branco em cinza-esverdeado). O resultado final precisa continuar **escuro o suficiente** para os painéis e o texto `#f7f4e8` respirarem.
- **Corte:** em telas 16:10 e 4:3 o `cover` corta as laterais; em telas 21:9 corta topo/base. Mantenha moinho, árvore e flores principais dentro de 80% centrais.
- **Sensação:** brisa leve, alegria, "lugar vivo" — mas sem elementos que pareçam clicáveis.

### 5.3 `match-ultrawide.jpg` (2048×864, 21:9) — fundo da partida em paisagem

- **Função:** fundo da partida no desktop, no celular deitado e em monitores 21:9; aparece nas laterais do tabuleiro (atrás do HUD à esquerda e do dock à direita), nas sobras do topo e nas bordas externas. Em 16:9 o `cover` corta as pontas (mostra x 0,125–0,875); em 21:9 a arte inteira aparece; em 4:3 mostra x ≈ 0,195–0,805.
- **Área segura:**
  - **Centro (≈ 50% da largura × 85% da altura):** coberto pelo tabuleiro. Apenas campo calmo em verde médio, sem elementos importantes.
  - **Laterais (≈ x 0,14–0,32 e 0,68–0,86, visíveis já em 16:9):** onde a arte realmente aparece. À direita, colinas com o moinho (x 0,805, base y 0,430, h 0,245) e flores altas; à esquerda, a árvore antiga/arco de pedra musgoso e o caminho; nos cantos inferiores (abaixo de y ≈ 0,84), os canteiros que viram camadas animadas.
  - **Topo (faixa de ~10%):** céu limpo com nuvens suaves e luz dourada (aparece acima do tabuleiro e atrás da topbar).
  - **Base:** campo/flores em tom mais claro que o topo (o véu inferior escurece até 50%). As flores/folhas/tufos do canteiro inferior não ficam no JPG: são recortados para `fx/meadow-sway-wide-l.webp` e `-r.webp` e desenhados pelo `MapFx` (balançam para a esquerda); o JPG guarda só as sombras no chão. **Sem borboletas pintadas** (elas voam no `MapFx`).
- **Contraste:** imediatamente ao redor do retângulo central, mantenha valores médios e transições suaves — sem flores claras, pedras brancas ou borboletas grandes encostando na silhueta do tabuleiro (competiriam com bombas, chamas e power-ups).
- **Arte de partida (moinho animado):** em `match-ultrawide.jpg` e `match-portrait.jpg` o moinho é desenhado com `blades=False`: a torre é uma **estrutura sólida** (base de argamassa opaca + tijolos recortados pela silhueta, sem frestas mostrando o fundo) e as velas dão lugar a um **eixo pequeno** no cubo. As velas e o cubo são o sprite `fx/windmill-rotor.webp`, girado pelo `MapFx` no mesmo eixo (`fx.windmill`); a **bandeirola** âmbar também saiu do JPG (fica só o mastro com a bolinha dourada) e ondula para a esquerda no sprite sheet `fx/windmill-flag-sheet.webp` (`fx.windmill.flag`, 12 quadros a 13 fps); os **raios de sol** não são pintados no JPG (fica o disco/halo) — o leque é desenhado aditivo no `#mapFx` por `fx.sun` (13 feixes na arte larga), desvanecendo antes do horizonte. `thumb.jpg` e `lobby-bg.jpg` mantêm o moinho completo, a bandeirola e os raios pintados e estáticos.
- **Continuidade:** mesma hora do dia, mesmo moinho e mesma paleta do `lobby-bg.jpg` e do `match-portrait.jpg` — é o mesmo lugar visto de outro ângulo.

### 5.4 `match-portrait.jpg` (1080×1920) — fundo da partida em retrato

- **Função:** fundo da partida no celular em pé. O tabuleiro ocupa quase toda a largura na faixa central; a arte aparece no topo e no terço inferior.
- **Área segura:**
  - **Topo (0–18%):** céu azul-claro/creme, sol suave e colinas distantes; o **moinho** pode ficar num dos lados (ex.: 70–80% da largura, 10–16% da altura), pequeno, sem medo de parte ficar sob a topbar/HUD. Nada de detalhe importante no centro do topo (fica atrás do HUD compacto).
  - **Faixa central (≈ 18–68%):** coberta pelo tabuleiro — só verde calmo e contínuo, zero contraste.
  - **Terço inferior (≈ 66–100%):** campo florido em primeiro plano, caminho de terra sumindo, flores amarelas/brancas, folhas grandes nas quinas; lembre que aqui ficam joystick e botões (toque) e que o véu escurece até 50% na base — pinte mais claro e com formas grandes, sem detalhe fino embaixo dos controles.
- **Corte:** em celulares mais largos/baixos o `cover` corta topo e base; mantenha o moinho acima de 20% da altura e as flores principais entre 72% e 92%.
- **Animação:** no retrato, a bandeirola do moinho (`fx.windmill.flag`, sprite sheet `fx/windmill-flag-sheet.webp`) ondula para a esquerda e os raios de sol (11 feixes de `fx.sun`) saem do sol no topo e desvanecem antes das colinas; o JPG guarda só o mastro/bolinha e o halo do sol.

---

## 6. Evento da rodada e FX

### 6.1 Agora: Rajada de Vento (v1.9.0) + Borboleta Ladra de Bombas (coexistem)

O antigo evento `walls` ("Paredes Azuis") foi removido na v1.7.1. Desde a v1.9.0 Campos Gramados tem o evento especial **Rajada de Vento** (`meadow-gust`); agora o mapa declara também a **Borboleta Ladra de Bombas** (`borboleta-ladra`), e os **dois rodam juntos na mesma partida**, de forma independente — cada um com seu cronograma, plano/estado e `fx` próprios, podendo estar ativos ao mesmo tempo no mesmo tick/snapshot (`event.gust` + `event.thief`). Ambos convivem com o **Raio da Arena Voltaica** (`voltaic-gem`, exclusivo da Arena Voltaica — ver `docs/mapas/raio-arena-voltaica.md`) e com o fechamento global em anéis:

- **Registro:** Campos Gramados declara `events: [{ kind: 'meadow-gust', name: 'Rajada de Vento' }, { kind: 'borboleta-ladra', name: 'Borboleta Ladra' }]` em `shared/maps.js` (`normalizeEvents`/`eventsFor`), com a Rajada também em `event`/`eventFor` como evento primário/legado; `EVENT_KINDS = ['voltaic-gem', 'meadow-gust', 'borboleta-ladra']`; `normalizeEvent({ kind: 'walls' })` continua devolvendo `null`. O `theme.json` de Campos Gramados espelha `event` e `events` (a Arena Voltaica mantém só `event: voltaic-gem`). No `server.js`, `startRound` passa `MAP_REGISTRY.eventsFor(room.settings.mapId)` e `room.settings.difficulty` (`'normal'` padrão | `'hard'`, escolhido pelo anfitrião no lobby) a `createRoundEvents`, e o `/healthz` expõe as constantes `gust*`, `thief*`, `thiefHard*` e `difficulties`/`defaultDifficulty`. **No modo difícil (`ev.hard`)** a Borboleta Ladra arma armadilhas com a bomba roubada: escolhe entre as casas seguras/viáveis a que cobre mais jogadores (bônus para o alvo do roubo, `THIEF_HARD_COVER_SCORE`/`THIEF_HARD_TARGET_BONUS`) e corta mais saídas (`THIEF_HARD_EXIT_SCORE`), voa direto e solta assim que chega (antecipando a largada), revalidando em voo se o jogador sair da área; a Rajada de Vento e o fechamento em anéis não mudam com a dificuldade, e no modo normal a borboleta mantém o sorteio de casa e o `dropAt` de sempre. Detalhes em `docs/borboleta-ladra-de-bombas.md`.
- **Cronograma (`shared/rules.js` → `buildGustSchedule(T, rng)`):** a 1ª rajada começa em `max(5 s, 12% de T)` (10,8 s no padrão 1:30; 21,6 s em 3:00); cada rajada dura **2,6–4,2 s**, com pico de velocidade **0,06–0,10 px/ms** (abaixo do passo base do jogador, 48 px / 300 ms = 0,16 px/ms) e `power` normalizado 0–1; entre uma rajada e a próxima passam **5–9 s** aleatórios; a última termina até `T − 3 s`. `buildGustSchedule` aceita `rng` injetável para os testes. `GUST_*` e `gustEnvelope(elapsedMs, durationMs)` ficam em `shared/rules.js` (`GUST_DIR = -1`, `GUST_ENVELOPE_MS = 900`).
- **Transição suave (`gustEnvelope`):** a velocidade nominal do plano é multiplicada por um envelope 0–1: **0 no instante inicial**, sobe em smoothstep ao longo de `min(900 ms, 35% da duração)` (0,9 s nas rajadas reais de 2,6–4,2 s), fica em **1 no platô** e desce de volta a **0 nos últimos 0,9 s**. O deslocamento total efetivo é `speed × (duração − 0,9 s)` — **~102–330 px por rajada** (contra 520–1260 px antes), com começo e fim sem solavanco. O servidor (`tickGust`/`gustSpeedAt`) e o cliente (`localGust`/`applyLocalGust` e `meadowGustTarget`) usam a mesma função.
- **Servidor (`src/server/arena-events.js`):** `EVENT_KINDS['meadow-gust']` gera o plano em `ev.plan` e usa `ev.gust` como rajada ativa. A cada tick (`tickGust`), enquanto a rajada está ativa, o passo é `speed × gustEnvelope(t, duração) × dt` e `pushPlayerLeft` empurra **todos os jogadores vivos** (humanos e bots) no eixo −x pelo mesmo núcleo contínuo (`sweepContinuous`/`commitContinuous`, direção preservada), com busca binária para encostar em paredes/tijolos/bombas sem atravessar nem mudar `y`; coletar power-up ao mudar de casa funciona normalmente. Emite `fx { k: 'gustStart', dir, speed, power, durationMs }` e `{ k: 'gustEnd' }`. O snapshot traz `event.gust = { active, dir, speed, power, left, durationMs, in, count, total }` (`speed` é o pico nominal do plano; `in` = tempo até a próxima rajada; `left` = restante da ativa). `strikes` continua presente e zerado (`total: 0`, `pending: []`, `nextIn: null`, `warnMs: 0`). O crédito de movimento do cliente (`server.js`, `applyClientMove`/`refillMoveTokens`) soma a velocidade instantânea já com o envelope via `gustSpeedAt(room, now)` para aceitar o deslocamento previsto. Com a lista de eventos, `createRoundEvents` normaliza `specs`/`kinds` (o 1º é o primário `kind`/`spec`), `plan`/`idx`/`gust` seguem sendo o estado da Rajada e a Borboleta ganha `thiefPlan`/`thiefIdx`/`thief`; `updateArenaEvents` percorre `ev.specs` e ticka `tickGust`, `tickThief` e `tickBolt` de forma independente. O `rng` injetável é consumido na ordem do mapa (Rajada primeiro, Borboleta depois). O snapshot mantém `kind`/`name` primários e acrescenta `kinds`/`events`, `gust` (null quando o mapa não declara `meadow-gust`) e `thief` (null quando não declara `borboleta-ladra`).
- **Cliente (`public/game.js`):** `updateLocalMovement` prevê o mesmo empurrão (`localGust`/`applyLocalGust`, com o mesmo `gustEnvelope`) antes do input — vale mesmo parado, paralisado ou segurando o NUKE — em passos de até 1,5 px com `canOccupyLocal` (paredes/bombas); `syncLocal` usa tolerância ampliada durante a rajada (`1,25 + speed × 70` px) e adota a posição autoritativa se ficar longe sem histórico (ex.: aba oculta). A Rajada **não tem aviso em texto** no HUD: `updateEventBadge` mostra apenas o fechamento em anéis (classe `.warn` só quando o anel está perto); as antigas mensagens `💨 Rajada em Xs` / `💨 Rajada! Vento para a esquerda`, a classe `.gust` e o `gustPulse` foram removidos. Na Arena Voltaica o selo continua totalmente oculto. O cliente não depende de um `ev.kind` único: `meadowGustSceneTarget` lê a presença de `event.gust` (e `localGust`/`meadowGustTarget` já usam `ev.gust`), enquanto a borboleta lê `event.thief` (`thiefState`/`drawThiefButterfly`); `processFx` toca os sons sintetizados `gust` (início de cada rajada) e `thiefSteal`/`thiefDrop`/`thiefDie` via `Sound.synth` (sem arquivos novos; os pulsos visuais da borboleta continuam no closure de `drawThiefButterfly`).
- **Borboleta Ladra de Bombas (`borboleta-ladra`, coexistente):** é a **mesma borboleta do cenário** (índice `0..4` de `fx.meadow.butterflies`/`butterfliesPortrait`, mesmo sprite/matiz/tamanho relativo/batida de asa); `drawButterflies` desenha as 5 ambientes para sempre em voo contínuo (alpha 1, sem fade) e pula todos os índices ativos/em saída (`hidden` de `thiefFrame`; até 4 slots/lanes, um por jogador; no Normal, no máximo 3 ladras ativas por rodada — uma por tentativa sorteada, 0–3; no Difícil, até `THIEF_HARD_MAX_ATTEMPTS = 16` botes por lane), que `drawThiefButterfly` desenha sobre o `#arenaFront` (saindo da posição ambiente atual e convergindo em `THIEF_JOIN_MS` para o trajeto do servidor, sem pop-in; na volta ou na troca de rodada, sai suavemente até a posição ambiente e devolve o índice ao bando). O índice da ladra (e o da visita) sai de um **saco embaralhado por sala** (`thiefButterflyBag`, não repete a anterior, todas as 5 em até 5 rodadas; `ARENA_THIEF_BUTTERFLY` tem prioridade nos testes), então qualquer cor pode ser a ladra. O **tamanho é puramente posicional**: no prado é o porte ambiente; dentro do tabuleiro cai para `min(ambiente, 0,75 casa ≈ 36 px do mapa)` — um pouco maior que o personagem — com lerp por distância à borda do tabuleiro (`THIEF_ARENA_SCALE = 0,75`, `THIEF_SIZE_BLEND_PX = 40`), igual para visita e roubo em qualquer fase (nunca depende de fase/alvo/carga); sem halo/brilho antes do roubo, só o ícone da bomba carregada depois de roubar. Cronograma de roubo em `buildThiefSchedule(T, rng, playerCount, difficulty)` (legado de 1 jogador: 0–3 tentativas; 15% nenhuma, 50% uma, 27% duas, 8% três; 1ª em `max(6 s, 15% de T)..45% de T`; intervalo de 13–22 s; nada começando depois de `T − 8 s`; borboleta `0..4`; com 2–4 jogadores: `lanes = jogadores`, sem bônus de tentativa por jogador extra — total 0–3 e teto `THIEF_MAX_ATTEMPTS_TOTAL = 3` (`THIEF_EXTRA_PER_PLAYER = 0`) —, itens `{at, lane}`, largadas das lanes escalonadas em 0,9–2,4 s, 13–22 s entre tentativas da mesma lane, no máximo 3 borboletas/botes por rodada; no modo difícil (`difficulty = 'hard'`, 4º parâmetro, v1.8.1) o plano é mais espaçado e tem teto de `THIEF_HARD_MAX_ATTEMPTS = 16` botes por lane: 1ª em `[max(3,5 s, 4% de T), max(1º+1 s, 16% de T)]` (3,6–14,4 s em 1:30), gaps de 7–11,5 s entre tentativas da mesma lane, stagger de lanes de 0,6–1,3 s, guarda `T − 8 s` (`count = attempts.length`; 1 jogador: `while` limitado a 16; multi: `count = THIEF_HARD_MAX_ATTEMPTS × lanes`); depois de cada largada ela sai de vez (`leave` → `idle` no poleiro) e só inicia nova sessão, com novo sorteio de alvo, após uma pausa aleatória de 7–11,5 s (`th.coolUntil`), mesmo que o plano já tenha outros itens liberados (no normal, com outro bote no plano, ela volta a `hunt` no mesmo alvo). A **IA de armadilha com a bomba roubada vale nos dois modos (v1.8.1)**: `thiefTrapScore(room, ev, th, item, cell, now)` pontua jogador coberto (`THIEF_HARD_COVER_SCORE = 100`), alvo do roubo (`+THIEF_HARD_TARGET_BONUS = 60`), saídas bloqueadas (`+THIEF_HARD_EXIT_SCORE = 25`), jogador parado no centro da casa há `THIEF_TRAP_IDLE_MS = 600 ms` (`+THIEF_TRAP_IDLE_BONUS = 80`) e jogador sem fuga antes do pavio (`thiefEscapeSteps`: BFS em `T_EMPTY` dentro dos bounds sem bombas; `passos × stepMs + THIEF_TRAP_REACT_MS (260) > fuseLeft` → `+THIEF_TRAP_KILL_BONUS = 120`); `thiefPickDropTarget` prefere a maior pontuação (desempate por menor ETA), marca `item.trap = true` e a largada é antecipada ao chegar fisicamente na casa (`trapRun`); sem casa-armadilha, espera até `dropAt + THIEF_TRAP_WINDOW_MS (1200 ms)` (ou `force` no fim da rodada) para soltar na casa segura mais próxima; além da largada-armadilha, da mesma sequência do normal (sortear o alvo, rondar e esperar a bomba dele), do bote a 0,30 px/ms (margem 420 ms, alcance ~508 px), da órbita a 72 px e do carregamento de 2,5–5 s) e **visitas casuais** em `buildThiefVisitSchedule(T, rng)` com RNG semeado próprio (`hashSeed` + `mulberry32` por `startedAt:limitMs`, igual para todos via snapshot/fx; 0–3 visitas, 12%/50%/30%/8%, 1ª em `[max(5 s, 6% de T), 24% de T]`, intervalo 12–20 s, duração 9–14 s, nada começando depois de `T − 7 s`): a cada visita a borboleta desce do poleiro (`THIEF_PERCH`/`thiefRoost`), passeia devagar dentro de `ev.bounds` sem interagir com bombas/jogadores/power-ups, desviando de chamas/explosões, e volta ao cenário; durante uma perseguição ela primeiro sobe ao poleiro (`visitHome`) e depois retoma a mesma perseguição. O estado fica em `ev.thiefPlan`/`ev.thiefIdx`/`ev.thieves`/`ev.thiefLanes`/`ev.thief`/`ev.thiefVisits`/`ev.thiefVisitIdx` (visitas casuais só no slot primário) (fases `idle → hunt → strike → carry → hunt/leave`; no difícil, sempre `leave` após largar, além de `flee`, `visitHome`, `visitIn`, `visit`, `visitOut`), e o snapshot expõe `event.thief` (slot primário) e `event.thieves` (array de slots, mesmo formato, `event.thief` = slot 0) = { active, phase, idx, lane, x, y, rot, vx, vy, path, targetId, strikeId, flee, carrying, bomb, inv: { used, max, steals, drops, botes, sessions, visits, maxSteals, maxAttempts }, carryLeft, carryMs, nextIn, total, unlocked, visit: { active, phase, idx, x, y, rot, path, left, count, total, nextIn } }`; `fx` do servidor: `thiefStart`, `thiefDive`, `thiefSteal`, `thiefDrop`, `thiefDie`, `thiefEnd`, `thiefVisitStart`, `thiefVisitEnd`. Voo lento e flutuante (`THIEF_SPEED`), órbita ampla com pausas (`THIEF_ORBIT_R`/`THIEF_HOVER_MS`), bote mais decidido mas visível (`THIEF_STRIKE_SPEED`), fuga a `THIEF_FLEE_SPEED` (ao escapar para uma casa segura, pousa/paira parada com `vx=vy=0` até o perigo local passar e retoma o mesmo alvo, sem vaivém; desvios usam waypoint comprometido); a borboleta nunca atravessa chamas/áreas de explosão em perseguição, bote, ronda, carregamento ou visita (movimento seguro por BFS/waypoints e rota real no cálculo do bote), e a **largada é física**: escolhe casa `T_EMPTY` livre, fora de perigo e com tempo de fuga da própria bomba (`THIEF_DROP_SAFETY_MS`), voa até ela por rota segura (revalidando o alvo a cada tick: jogador pisou, casa fechou/saiu dos limites, bomba/chama nova → escolhe outra e redireciona), paira se chegar cedo e só solta quando está de fato na casa (≤ `THIEF_DROP_R = 12` px do centro; `fx thiefDrop` no centro real, bomba em `x/y` da casa com `explodeAt = now + fuseLeft`); se não der tempo antes do fim da rodada, sai com a bomba carregada sem `thiefDrop`. E só morre em condição excepcional (chama ativa na casa dela); morta carregando, devolve a bomba ao tabuleiro com `explodeAt = now`. NUKE e bomba congelada não são roubadas. Cada item do plano é um bote devido: se ela abandonar o alvo antes do bote (alvo morreu/saiu da rodada ou plantou NUKE), volta ao poleiro (`leave` → `idle`) e tenta de novo com outro alvo elegível (vivo e sem NUKE), sem gastar a tentativa — só o bote consome a vaga (`botes < unlocked`, `botes < planTotal`, `botes < THIEF_MAX_ATTEMPTS`). Overrides de teste: `ARENA_THIEF_AT_MS`, `ARENA_THIEF_BUTTERFLY`, `ARENA_THIEF_VISIT_AT_MS`, `ARENA_THIEF_VISIT_MS`. Detalhes completos em `docs/borboleta-ladra-de-bombas.md`; sons/desenho no cliente não alteram o `MapFx` do cenário.
- **Fechamento em anéis (global, todos os mapas):** de `T/3` a `2T/3` a arena fecha em 4 anéis até o miolo 5×5, com marcação vermelha e pisca nos últimos 3 s (prévia `min(10 s, intervalo/2)` antes de cada anel — 5 s no padrão 1:30; 10 s em 3:00). A rajada não altera os anéis: o miolo 5×5 (6 paredes fixas + 19 casas livres) segue intacto até o fim; quem for pego por um anel é esmagado. Não há `wallRise`, `gemStrike`, `boltStrike` nem paredes de evento neste mapa.
- **Visual (`MapFx`) — aceleração suave do cenário (`?v=45`):** o ritmo do cenário `meadow` é multiplicado por `sceneRate = 1 + (GUST_SCENE_PEAK − 1) × gustSceneEnvelope(now, início, fim)` (`GUST_SCENE_LEAD_MS = 2000`, `GUST_SCENE_RELEASE_MS = 2000`, `GUST_SCENE_PEAK = 2`, em `shared/rules.js` e no `/healthz` como `gustSceneLeadMs`/`gustSceneReleaseMs`/`gustScenePeak`). `meadowGustSceneTarget(now)` lê a presença de `event.gust` (independente de `ev.kind`, já que o prado agora tem dois eventos): inativa com `in` → rampa smoothstep de 0 a 1 nos **2 s antes do início** (segurando em 1 se o snapshot ainda não virou ativo); ativa → 1 durante a rajada; ao terminar, `gustFoot` guarda o início/fim projetados e a rampa desce de 1 a 0 em smoothstep nos **2 s depois do fim** (mesmo que o snapshot seguinte já aponte `in` para a próxima rajada). `sceneRate` multiplica o avanço de `sceneT` (`sceneT += dt × 0,001 × sceneRate`) — vento, pétalas, pólen, borboletas, flores, bandeirola e raios de sol aceleram juntos até 2×; o rotor do moinho tem um pico próprio bem maior, `gustRotorRate = 1 + (GUST_ROTOR_PEAK − 1) × gustSceneBoost` (constante local `GUST_ROTOR_PEAK = 5` em `public/game.js`, rampa de 0→1 igual à do cenário), chegando a 5× no pico — por isso tudo acelera junto, sem saltos (a rampa tem derivada zero nas pontas) e sem voltar para trás (as fases continuam integradas em `sceneT`/`rotorPhase`). A pose continua vindo de `gustK` (0–1, alvo `gustEnvelope(t, duração) × (0,6 + 0,4 × power)` filtrado por `1 − exp(−dt/120)`): flores mais inclinadas para a esquerda (`storm = gustK × (0,085 + 0,026 × sin)`), riscos de vento com curva/brilho maiores (`amp × (1 + 0,35·gustK)`, alfa `× (1 + 0,5·gustK)`) e raios de sol um pouco mais brilhantes (`strength × (1 + 0,3·gustK)`). A simulação dos jogadores e da arena não é afetada. Os efeitos aéreos (riscos, pétalas, pólen, borboletas) passam **por cima da arena** pelo `#arenaFront` (ver §7). Em `prefers-reduced-motion` nada disso anima (`gustK = 0`, `sceneRate = 1`, `gustRotorRate = 1`, pose estática, frente limpa); modal/overlay/aba oculta continuam congelando o cenário. Nada de arte nova foi preciso para o evento.

> 💡 Ideias futuras de eventos (não implementadas) ficam no backlog geral em `docs/ideias-futuras.md`.

### 6.2 Trilha sonora própria — "Brisa entre Flores"

O mapa deixou de compartilhar a música da partida com a Arena Voltaica: em Campos Gramados o cliente toca a faixa própria `bombarena_campos_gramados.ogg` em loop durante `playing`/`roundEnd` e para em `matchEnd`, no lobby ou ao sair, exatamente como antes.

- **Arquivo:** `public/assets/audio/bombarena_campos_gramados.ogg` — OGG Vorbis 44,1 kHz estéreo, 2,01 MB, **4 704 000 amostras = 106,6667 s exatas** (48 compassos de 4/4 a 108 BPM; 24 500 amostras por beat), pico −1,39 dBFS, true peak −1,4 dBTP, RMS −17,0 dBFS, **LUFS-I −14,5** (a clássica `bombarena_partida.ogg` tem 120,0 s, pico −2,18 dBFS, RMS −16,62 dBFS, LUFS-I −14,1), sem fades de entrada/saída e sem silêncio (0 janelas de 50 ms abaixo de −50 dBFS).
- **Composição:** pastoral-arcade em **Dó maior**, 108 BPM, 4/4, com flauta (lead), ocarina (contracanto), harpa/pizzicato, marimba, pad, cordas, baixo acústico + sub (ducking no bumbo), percussão macia (bumbo, madeira, chocalho, palmas, pratos), sinos, gorjeios de passarinho e uma camada discreta de vento; contraste deliberado com o synthwave em Ré menor a 144 BPM da trilha clássica. Forma em 48 compassos: `intro` (4) · `temaA` (8) · `temaB` (8) · `refrao` (8) · `ponte` (4) · `refrao2` (8) · `volta` (8); dinâmica por seção em LUFS-I: −17,5 · −16,4 · −15,5 · −13,7 · −15,6 · −13,1 · −13,3.
- **Loop perfeito:** o score `sons/fontes/campos_gramados.song` renderiza a forma **duas vezes** (96 compassos = 213,33 s = 9 408 000 amostras); `gerar_musica_campos_gramados()` em `sons/fontes/gerar_sons.py` chama `layer_loop(name, loop_seconds=192*60/108, peak_db=-1.0)`, que corta em uma volta (4 704 000 amostras) e dobra a segunda volta sobre a primeira, amostra a amostra — a cauda de reverb/delay/sustain do fim emenda no começo sem fade, corte nem clique. Na costura do OGG o degrau última→primeira amostra é 0,03412 (canal R; L 0,00018), abaixo do degrau mediano do sinal (0,0198, percentil 71,9%) e muito abaixo do p99,9 (0,243); o RMS em janelas de 10 ms de −150 ms a +150 ms fica entre −24,5 e −15,4 dBFS (últimos 50 ms −16,4 dBFS, primeiros 50 ms −17,5 dBFS). A função roda no fim do `gerar_sons.py` sem alterar os outros 23 OGGs.
- **Cliente (`public/game.js`):** `SOUND_FILES.musicMeadow = 'assets/audio/bombarena_campos_gramados.ogg'` e `SOUND_GAIN.musicMeadow = 0.25` (mesmo ganho de `music`, mesmo volume percebido); `Sound.musicTrack()` devolve `'musicMeadow'` quando `activeMapId() === 'campos-gramados'` e `'music'` nos demais mapas (Arena Voltaica e padrão continuam com `bombarena_partida.ogg`). `Sound.init()` já pré-carrega as duas faixas com `fetch` + `decodeAudioData`; `onBufferReady(name)` só inicia a música se o buffer for o da faixa do mapa ativo; `startMusic()` guarda `musicKey` e, se a faixa já está tocando, não reinicia (continuidade entre rodadas e na revanche); se o mapa ativo mudou, corta a faixa antiga com fade 0 antes de criar a nova (nunca há dois `AudioBufferSourceNode` de música ao mesmo tempo); `stopMusic()`/`stopAll()`/`syncMatchAudio()` (fim de jogo, lobby, saída da sala) e os sliders/mudo de volume (`musicBus`) valem para as duas faixas igualmente. SFX, eventos, `MapFx`, desenho, versão e `?v=` não foram alterados.
- **Testes:** `test/smoke.js` confere a contagem de **25 OGGs** em `public/assets/audio/`, o header `OggS`, canais/taxa e a posição de granulo final (4 704 000 amostras) da trilha do prado, os ganhos/chaves no cliente, a lógica de seleção por mapa em `musicTrack()`/`onBufferReady()`/`startMusic()`/`stopMusic()` e a presença do score e de `gerar_musica_campos_gramados()`. Desde a v1.7.5 confere também `rajada_vento.ogg` (Vorbis 44,1 kHz mono, 5,0 s / 220 500 amostras, fonte `sons/fontes/gerar_rajada_vento.py`), `Sound.setGust()`/`gustAudioTarget` e o comportamento do loop (nó único, fade, mudo geral/SFX, aba oculta).

---

## 7. FX ambiente `meadow` (v1.8.x: no cenário; efeitos aéreos por cima da arena pelo `#arenaFront`; nada dentro do canvas da arena)

- **Registro:** `fx: { ambient: 'meadow', sprites: { butterfly, pollen, windmillRotor, windmillFlag, swayWideL, swayWideR, swayPortrait }, windmill: { ..., flag: { spriteKey: 'windmillFlag', frames: 12, fps: 13, attachX: 0.90, attachY: 0.50, top: 1.344, w: 0.18, h: 0.09 } }, sun: { color: [255, 208, 138], strength: 0.25, glow: 0.11, wide: { x: 0.848, y: 0.070, r: 0.68, len: 0.62, fade: [0.25, 0.35], rays: [13 feixes] }, portrait: { x: 0.255, y: 0.078, r: 0.36, len: 0.26, fade: [0.145, 0.225], rays: [11 feixes] } }, meadow: { windDir: -1, sway: { wide: [...], portrait: [...] }, butterflies: [...], butterfliesPortrait: [...] } }` em `shared/maps.js` (sem `gem`: a gema é só de Arena Voltaica).
- **Onde é desenhado:** o fundo (sol, moinho, bandeirola e flores que balançam) fica no canvas `#mapFx` (camada fixa de viewport, acima do `.map-bg` + véu e **atrás** do conteúdo do jogo), pelo `MapFx.frame()` quando `fx.meadow` existe. Os **efeitos aéreos** (riscos de vento, pétalas, pólen e borboletas) são desenhados em duas camadas com o mesmo `sceneT` e as mesmas coordenadas de tela: no `#mapFx` **recortado fora do retângulo da arena** (`withAirCtx(false, …)` + `clip('evenodd')`) e no canvas `#arenaFront` (`withAirCtx(true, …)`, `position: absolute; inset: 0` no `.arena-shell`, `z-index: var(--z-2)`, `pointer-events: none`), que fica **por cima do `#arena`** e **abaixo** das faixas/overlay (`.dead-banner`/`.wait-banner` z 4, `.overlay` z 5, `.spec-banner` z 6) e do HUD. As coordenadas do `#arenaFront` são as de tela deslocadas pela origem do canvas (`setTransform(..., -rect.left·dpr, -rect.top·dpr)`), então os efeitos atravessam as bordas da arena sem emenda nem duplicação. Em modal/overlay/aba oculta o `MapFx` congela e o `#arenaFront` mantém o último quadro; em `prefers-reduced-motion` a frente é limpa; fora da tela de jogo `clear()` limpa os dois canvases. O `drawAmbient()` do canvas da arena (`public/game.js`) **só trata `'storm'`** (Arena Voltaica): não há riscos de vento, pétalas, pólen ou borboletas dentro do canvas da arena de Campos Gramados.
- **Rotor do moinho (`fx.windmill` no `MapFx`):** o sprite `windmill-rotor.webp` (4 velas + cubo, 1024×1024, eixo no centro) é desenhado girado no cubo da torre usando as âncoras `wide`/`portrait` (arte **2048×864 = 21:9** ou 9:16 conforme `vh > vw`), com o mesmo enquadramento `cover` do `.map-bg`. A fase avança por `dt` limitado (`0,8 rad/s`) multiplicado por `gustRotorRate` (`1×` fora da rajada, até `5×` no pico — `GUST_ROTOR_PEAK = 5` —, com rampas de 2 s antes/depois; o resto do cenário continua em `sceneRate`, até `2×`), começa em `phase0 = 0,34` (a pose das velas na arte) e é recortada fora da tela. Em velocidade base o moinho dá uma volta em ~7,85 s; no pico a 5× (4,0 rad/s), em ~1,57 s.
- **Bandeirola do moinho (`fx.windmill.flag` no `MapFx`):** `drawWindmillFlag` desenha o sprite sheet `windmill-flag-sheet.webp` (1728×72, 12 quadros de 144×72, RGBA, âmbar de dois tons com vinco central) no quadro `floor(sceneT × fps) % 12` (`fps = 13`; como `sceneT` acelera com `sceneRate`, a bandeirola também acelera na Rajada de Vento), ancorado no mastro em `attachX 0,90` / `attachY 0,50` do quadro e em `top 1,344` acima da base do moinho (`w 0,18 × h 0,09` em múltiplos de `h`), acompanhando as âncoras `wide`/`portrait` do moinho; a ponta aponta para a **esquerda** (vento oeste) e a onda viaja do mastro à ponta. Em `prefers-reduced-motion` fica no quadro 0.
- **Raios de sol (`fx.sun` no `MapFx`):** o JPG guarda só o disco/halo do sol; `drawSunRays` desenha o leque **aditivo** (`globalCompositeOperation = 'lighter'`) num buffer próprio (`sunBuf`) recortado para a área dos raios e até o horizonte: 13 feixes na arte larga (`wide`: sol em x 0,848, y 0,070; `r 0,68`, `len 0,62` da altura da arte) e 11 no retrato (`portrait`: x 0,255, y 0,078; `r 0,36`, `len 0,26`) — o mesmo sorteio (seed 21) do antigo `god_rays` de `scripts/gen-campos-art.py` — em `color` âmbar-clara `[255,208,138]`, `strength 0,25`, `glow 0,11`. Cada feixe é um degradê radial em 12 cunhas gaussianas empilhadas com oscilação de ângulo/largura/amplitude, leque (`fan`) e respiração (`breathe`) globais (avaliados em `sceneT`, então aceleram junto com o cenário na Rajada de Vento), mais um halo pulsante no sol; o alfa desvanece no gradiente `fade` (`[0,25, 0,35]` na larga; `[0,145, 0,225]` no retrato) antes das colinas e o buffer é composto no `#mapFx` também em `lighter`. Na Rajada de Vento o leque acelera com `sceneT` e o brilho sobe: `strength × (1 + 0,3·gustK)`. **Custo:** o buffer offscreen é renderizado a **1/4 dos pixels** (`SUN_DS = 4`; os feixes são gradientes suaves e o upscaling bilinear é indistinguível) e reconstruído a cada **2 quadros pintados** do prado (~15 Hz com o prado a ~30 fps; o leque é lento, oscilações < 0,6 rad/s, então fica visualmente igual), sendo reutilizado nos outros quadros; no `#mapFx` ele é composto por `drawImage(sunBuf, bx0, by0, bw, bh)` em `lighter`. Os gradientes (feixe e halo, com o pulso do halo entrando por `globalAlpha`) só são recriados quando a geometria/cor muda (resize, viewport, retrato) e o buffer também é refeito na hora se a geometria mudar ou em `prefers-reduced-motion` (`tt = 0`, pose estática).
- **Cenário (`fx.meadow`, relógio próprio `sceneT` em segundos, integrado por `dt` ≤ 50 ms):**
  - **Rajada de Vento (v1.9.0; aceleração do cenário em `?v=45`):** `sceneT += dt × 0,001 × sceneRate` e o rotor do moinho por `gustRotorRate = 1 + (GUST_ROTOR_PEAK − 1) × gustSceneBoost` (`1×` a `5×`, `GUST_ROTOR_PEAK = 5`), ambos seguindo `gustSceneEnvelope(now, início, fim)` — sobe em smoothstep nos 2 s antes da rajada, fica no pico (`sceneRate` 2×, `gustRotorRate` 5×) durante ela e desce em smoothstep nos 2 s depois. `meadowGustSceneTarget(now)` projeta início/fim a partir de `event.gust` (`in`, `active`, `left`, `durationMs`) e guarda `gustFoot` para a cauda continuar após o snapshot marcar a rajada como inativa. A pose continua sendo `gustK` (0–1, alvo `meadowGustTarget(now) = gustEnvelope(t, duração) × (0,6 + 0,4·power)`, suavizado por `dt` com `1 − exp(−dt/120)`), restrita à rajada ativa. Fora dela `gustK = 0`, `sceneRate = 1`, `gustRotorRate = 1` e tudo corre no ritmo base.
  - **Vento oeste (`windDir: -1` → tela: direita → esquerda):** 8 slots determinísticos de riscos de vento procedurais (sempre 8, também na rajada; hash do ciclo sorteia altura no prado, comprimento, curva, espessura e velocidade; ~14% dos ciclos são vazios); cada risco entra pela direita, atravessa o cenário para a esquerda com fade e gancho/redemoinho na ponta (verde-claro `rgba(226,255,198,α)` + núcleo branco). Na Rajada de Vento o relógio `sceneT` acelera (até 2×) e a curva (`amp × (1 + 0,35·gustK)`) e o brilho (`alfa × (1 + 0,5·gustK)`, limitado a 0,92) aumentam um pouco; comprimento e grossura não mudam.
  - **Pétalas:** 7 pétalas/flores coloridas girando enquanto são levadas para a esquerda, com fade nas bordas (velocidade proporcional a `sceneRate`).
  - **Pólen:** 24 grãos procedurais (branco e âmbar-claro `rgba(255,224,130,α)`) + 9 grãos grandes com o sprite `pollen-sprite.webp`, todos viajando para a esquerda (velocidade proporcional a `sceneRate`).
  - **Borboletas voando:** 5 na arte larga (`fx.meadow.butterflies` nas laterais x ≈ 0,16–0,85, y ≈ 0,5–0,9) e 5 no retrato (`fx.meadow.butterfliesPortrait`), **sempre desenhadas** (`globalAlpha = 1`, sem fade, nunca somem nem renascem): cada uma voa para sempre em curva fechada e contínua (`ambientButterflyAt`: `u = t / period + phase`, harmônicos de `x/y` com `seed = i × 2,399` preservando `x/y/rx/ry/drift/period/phase/filter/size`; balanço amplo para a **esquerda** na direção do vento oeste) no período `period` (19–27 s, encurtado na prática pela aceleração de `sceneT` durante a rajada); asas nos 6 quadros de `butterfly-sheet.webp` (64×64 cada) com matiz por borboleta (âmbar, azul morpho `hue-rotate(168deg) saturate(1.3) brightness(1.04)`, lilás `hue-rotate(262deg)…`, pêssego `hue-rotate(320deg)…`) **pré-aplicada uma vez num canvas offscreen em cache por filtro** (`tintedSheet`, sem `ctx.filter` por borboleta a cada quadro — filtro por desenho é caro e derruba o FPS em celular; sem suporte a `filter`, usa a folha original); viram de lado conforme a direção do voo; fallback procedural de asas em cunha sem o sprite. As borboletas do evento (índices distintos sorteados pelo saco da sala, até 4 ativas ao mesmo tempo) são as mesmas do bando: cada uma sai dele na posição ambiente atual, voa sobre o `#arenaFront` e, dentro do tabuleiro, ajusta por posição para ~0,75 casa (≈36 px do mapa, um pouco maior que o personagem; lerp de 40 px na borda, nunca maior que o porte ambiente), voltando suave ao bando. As borboletas não são mais pintadas em `match-ultrawide.jpg`/`match-portrait.jpg`.
  - **Flores que balançam (`fx.meadow.sway`):** 3 camadas RGBA recortadas da arte (`meadow-sway-wide-l.webp`, `meadow-sway-wide-r.webp`, `meadow-sway-portrait.webp`, já com o grade de cor + véu do CSS) desenhadas no rect da arte e cisalhadas com pivô na base da arte, sempre inclinando o topo para a **esquerda** com rajadas lentas (`bend = -(0,046 + 0,036·sin + 0,030·rajada + 0,008·flutuação + storm)·dir`, frequências `1,65`, `0,55`, `5,3` e `6,4` rad/s avaliadas em `sceneT` — logo o balanço acelera junto com o cenário; `storm = gustK·(0,085 + 0,026·sin(t·6,4 + ph·1,7))` entra somado ao cisalhamento e deixa a inclinação bem maior na Rajada de Vento). No retrato, o canteiro inferior inteiro (v ≥ 0,845) sai da arte base para a camada.
- **Pausa/congelamento:** com modal aberto, `#overlay` visível, aba oculta ou canvas fora da tela o cenário **congela** sem avançar `sceneT`/`rotorPhase` (não some, pois faz parte do fundo; a bandeirola e os raios de sol congelam junto; o `#arenaFront` mantém o último quadro, coberto pelo overlay quando é o caso); fora da tela de jogo, `clear()` limpa `#mapFx` e `#arenaFront`; em `prefers-reduced-motion` desenha só o rotor parado em `phase0`, a bandeirola no quadro 0, os raios de sol na pose estática (`tt = 0`, sem oscilação/pulso) e as camadas de flores na **pose neutra** (sem cisalhamento, nem vento/pétalas/pólen/borboletas, com o `#arenaFront` limpo) — a Rajada de Vento não anima nada nesse modo (`gustK = 0`). Sem os sprites, rotor/bandeirola/camadas não aparecem (o resto do cenário procedural, incluindo os raios de sol, continua) e nada quebra.
- **Orçamento atual e cache (pós-v1.9.0, `?v=45`):** 8 slots de vento fixos (≈ 6–7 riscos ativos, também na rajada), 7 pétalas, 24 grãos de pólen procedural + 9 sprites, 5 borboletas, 3 sprites de flores (cisalhamento por `ctx.transform`, sem `shadowBlur`), 1 sprite sheet de bandeirola (1 quadro por frame) e o leque de raios de sol num buffer aditivo fora da tela (13/11 feixes × 12 cunhas + halo) a 1/4 da resolução, reconstruído a cada 2 quadros pintados com gradientes em cache; a matiz das borboletas fica em canvas offscreen em cache (sem `ctx.filter` por quadro). **Desempenho (`?v=44`, cache `?v=45`):** o cenário de Campos Gramados é redesenhado a ~30 fps (`FX_MEADOW_PACE = 28` ms; o tabuleiro, o HUD e a Arena Voltaica continuam a cada quadro), com queda automática para o **tier leve** (~20 fps, `#mapFx` em 0,9 MPx e `#arenaFront` em 0,6 MPx) se o intervalo entre rAFs (EMA) passar de ~21 ms por ~1,2 s, voltando após ~6 s estáveis (a Arena Voltaica e o moinho com gema ficam fora do tier; a medição só zera quando o tipo de cenário muda — prado ↔ gema —, não a cada reaplicação do tema no início/fim de rodada); os canvas de FX têm **teto de pixels** (`#mapFx` 1,7 MPx; `#arenaFront` 1,0 MPx — teto de dpr em telas 2×/4K), as medições de layout (`getBoundingClientRect`/`clientWidth`/`clientHeight`) são refeitas só a cada ~12 quadros pintados ou via `MapFx.invalidate()` (chamado pelo `fitArena`), e `frontRect()` reaproveita a medição do `ensure()` em vez de medir por quadro. Os efeitos aéreos são desenhados duas vezes por quadro pintado (recortados no `#mapFx` fora da arena e no `#arenaFront` sobre ela), com o mesmo teto de partículas. Regras completas de pausa/desempenho em `docs/mapas/animacoes-e-fx.md`.
- **Entregue na v1.7.0:** `fx/butterfly-sheet.webp` (384×64, 6 quadros, transparente, gerado por `scripts/gen-fx-sprites.py`) e `fx/pollen-sprite.webp` (16×16).
- **Entregue na v1.8.0:** `fx/windmill-rotor.webp` (1024×1024 RGBA, gerado por `scripts/gen-campos-art.py` junto com os JPGs; mesma paleta/correção de cor da arte de partida).
- **Entregue na v1.8.x:** `match-ultrawide.jpg` 2048×864 (21:9) + `fx/meadow-sway-wide-l.webp` (680×399), `fx/meadow-sway-wide-r.webp` (691×434), `fx/meadow-sway-portrait.webp` (1080×759) e `fx/windmill-flag-sheet.webp` (1728×72 RGBA, 12 quadros de 144×72), gerados por `scripts/gen-campos-art.py` (`finish_overlay_rgba`/`save_sway_layer`/`save_webp_alpha`); os raios de sol são procedurais no `MapFx` (`fx.sun`, sem asset).
- **O que um animador ainda pode entregar depois (opcional, sem mudar contrato):**
  - **Loop do fundo do lobby:** `lobby-bg-loop.webm` (ou WebP animado), 1920×1080, 6–8 s em loop perfeito, sem áudio, ≤ 2,5 MB — grama e flores balançando, borboletas, nuvens deslizando e pás do moinho girando devagar. O `lobby-bg.jpg` continua sendo o pôster/fallback (e o que aparece em `prefers-reduced-motion`).
  - **Parallax sutil (opcional):** 1–2 camadas PNG/WebP transparentes (ex.: primeiro plano de grama/folhas na base) que deslizam 4–6 px, se e quando houver suporte no código.

---

## 8. Do / Don't

**Do ✅**

- Use exatamente a paleta do §3 no tema e nos tokens de arte (verde dominante, âmbar como luz, lilás/azul só em acentos minúsculos).
- Pinte a cena como um lugar só: mesmo moinho, mesmas colinas, mesma luz nos três fundos.
- Deixe o centro calmo; concentre o encanto nas laterais, cantos e base.
- Compense o scrim: base do fundo de partida mais clara que o topo; lobby em tom médio-alto.
- Entregue os quatro JPGs como sRGB, progressivos, sem alfa, dentro do peso alvo.
- Nomeie os arquivos exatamente como na tabela (`thumb.jpg`, `lobby-bg.jpg`, `match-ultrawide.jpg`, `match-portrait.jpg`).
- Verifique a leitura em miniatura (160×90) e com o jogo por cima (tabuleiro, HUD, controles).

**Don't ❌**

- Não coloque texto, logo, marca-d'água, assinatura ou moldura de UI embutidos.
- Não use o céu claro/branco como fundo atrás de texto: o texto é HTML e precisa de contraste.
- Não repita o índigo/violeta de Arena Voltaica como cor dominante (só acento).
- Não desenhe botões, cards, joystick ou o tabuleiro na imagem.
- Não coloque flores gigantes, pedras claras ou borboletas grandes coladas na área central do tabuleiro.
- Não entregue PNG/WebP no lugar de JPG nem arquivos fora das dimensões/faixas de peso.
- Não altere `shared/maps.js`, `theme.json` ou `public/style.css` "por conta própria" para encaixar a arte — o registro é contrato entre arte e código.

---

## 9. Checklist de entrega

**Artista**

- [ ] `thumb.jpg` 640×400, ≤ 90 KB — cena-herói legível em 160×90.
- [ ] `lobby-bg.jpg` 1920×1080, ≤ 450 KB — centro calmo, laterais ricas, tom médio-alto compatível com o scrim.
- [x] `match-ultrawide.jpg` 2048×864 (21:9, mesmo padrão da Arena Voltaica; `MapFx` usa 2048/864), ≤ 650 KB — centro limpo, cenas nas laterais visíveis em 16:9 (x 0,125–0,875), base mais clara que o topo, sem borboletas pintadas.
- [ ] `match-portrait.jpg` 1080×1920, ≤ 450 KB — topo com céu/moinho, faixa central lisa, terço inferior florido e legível sob controles.
- [x] Os quatro em JPG sRGB, progressivo, sem alfa, sem texto/logo/marca-d'água, com os nomes exatos.
- [x] Mesma paleta/hora do dia/moinho nos três fundos; nada fora da paleta sem combinar.
- [x] Teste visual com o jogo por cima (desktop, celular em pé e deitado) e do card em miniatura.
- [x] Arte refeita na v1.7.1 (`scripts/gen-campos-art.py`): os quatro JPGs foram regenerados no mesmo contrato de dimensões, sRGB progressivo sem alfa e pesos da tabela §5 (mesma cena de campo em hora dourada).

**Handoff / sessão de código (fora do escopo do artista)**

- [x] Copiar os JPGs para `public/assets/maps/campos-gramados/`.
- [x] Preencher `assets` em `shared/maps.js` (`thumb`, `lobbyBg`, `matchUltrawide`, `matchPortrait` com os nomes de arquivo) e `fx.sprites`.
- [x] Atualizar `public/assets/maps/campos-gramados/theme.json` (mover `assets_previstos` → `assets`, mantendo `fx.sprites`; na v1.9.0 voltou a espelhar `event: { kind: 'meadow-gust', name: 'Rajada de Vento' }`).
- [x] Atualizar `test/smoke.js`: checagem dos quatro JPGs (formato, peso, rota), dos sprites WebP e do `theme.json`; na v1.9.0, o evento `meadow-gust` (registro, theme.json, `/api/maps`, cronograma `buildGustSchedule`, empurrão no servidor e resposta do cliente).
- [x] Subir a versão em cache (`?v=45` — Rajada de Vento acelera suavemente o cenário com rampa de 2 s antes, pico 2× durante ela e retorno em 2 s depois, e remove todos os avisos em texto da rajada no selo; `?v=44` — correção pós-v1.9.0: Rajada de Vento só na pose, sem acelerar nem recuar animações, cache do FX (matiz das borboletas pré-aplicada, buffer do sol a 1/4 da resolução a cada 2 quadros pintados) e desempenho do prado (redesenho a ~30 fps, tier leve adaptativo, teto de pixels `#mapFx` 1,7 MPx / `#arenaFront` 1,0 MPx, layout medido a cada 12 quadros ou via `MapFx.invalidate()`, `frontRect` reaproveitado); `?v=42` na v1.9.0 — Rajada de Vento com envelope suave, empurrão reduzido e efeitos aéreos no `#arenaFront`; `?v=41` antes dela — Rajada de Vento; `?v=40` antes dela — bandeirola do moinho e raios de sol animados; `?v=39` antes dela — arte larga 21:9 + camadas `meadow-sway-*.webp`; `?v=36` antes dela; `?v=35` na v1.8.0; `?v=33` na v1.7.1) e verificar em desktop, retrato e paisagem, com partida real.
- [x] Trilha sonora própria (§6.2): `public/assets/audio/bombarena_campos_gramados.ogg` (loop perfeito de 106,67 s), fontes `sons/fontes/campos_gramados.song` + `gerar_musica_campos_gramados()` no `gerar_sons.py`, integração por mapa em `public/game.js` (`musicMeadow`, ganho 0,25) e asserts no `test/smoke.js`.
- [ ] (Opcional, depois) Produzir o loop do lobby em WebM (`lobby-bg-loop.webm`) e avaliar sprites extras — ver `docs/mapas/animacoes-e-fx.md` §5.1.
