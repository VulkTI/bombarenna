# Campos Gramados — brief de arte do mapa `campos-gramados`

> **Status (v1.8.0):** mapa registrado em `shared/maps.js` **com a arte própria entregue e integrada** — os quatro JPGs (`thumb`, `lobby-bg`, `match-ultrawide`, `match-portrait`) e os dois sprites de FX (`fx/butterfly-sheet.webp`, `fx/pollen-sprite.webp`) estão em `public/assets/maps/campos-gramados/`, gerados proceduralmente por `scripts/gen-campos-art.py` e `scripts/gen-fx-sprites.py` (PIL/numpy). **Na v1.7.1** a arte dos quatro JPGs foi **refeita** (mesma cena de campo em hora dourada, novas composições; mesmo contrato de dimensões, formato e peso) e o evento especial de **Paredes Azuis** foi **removido**: Campos Gramados tem `event: null` e só o fechamento em anéis (ver §6). Na **v1.8.0** o único evento especial do jogo (o **Raio da Arena Voltaica**, exclusivo da Arena Voltaica) foi reformulado e **Campos Gramados não mudou** nas regras: segue sem evento especial e com o selo do HUD mostrando apenas os anéis. Os sprites de FX seguem os da v1.7.0, e o **moinho da arte de partida virou animado**: a torre ficou sólida (alvenaria opaca, sem tijolos flutuando sobre transparência), as velas saíram de `match-ultrawide.jpg`/`match-portrait.jpg` (no lugar ficou um eixo pequeno) e giram no cliente pelo `MapFx` com o sprite `fx/windmill-rotor.webp` e a configuração `fx.windmill` (lobby e miniatura continuam com o moinho estático). Este brief continua sendo o contrato de arte.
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
| Evento da rodada | **Nenhum evento especial** (`event: null`) — só o fechamento em anéis, que é global (ver §6; as Paredes Azuis foram removidas na v1.7.1). |
| FX ambiente | `meadow` (riscos de vento, pétalas, pólen procedural + sprite `pollen-sprite.webp` e borboletas `butterfly-sheet.webp`; fallback procedural) — ver §7. |
| Assets | `assets: { thumb, lobbyBg, matchUltrawide, matchPortrait }` preenchido (arte própria desde a v1.7.0, **refeita na v1.7.1**) + `fx.sprites = { butterfly, pollen }` (WebPs em `fx/`, entregues na v1.7.0). |
| Tabuleiro | Sempre **15×13** (o mapa é só tema visual; regras e colisão não mudam). |

**Direção de arte em uma frase:** uma clareira de campo em estilo cartoon-arcade (formas gordinhas, contornos suaves, luz quente), com a arena rústica de pedra musgosa e madeira antiga no centro; o entorno é que conta a história — flores, borboletas, colinas, moinho ao longe e vento na vegetação. O verde é o protagonista; o âmbar (`#ffd166`) é o acento de luz; o azul/índigo de Arena Voltaica não domina nenhuma área.

---

## 2. Onde o mapa vive (contrato técnico)

```
public/assets/maps/campos-gramados/
  theme.json           ← espelho de documentação do registro (NÃO é lido em runtime)
  thumb.jpg            ← 640×400  (miniatura dos cards de mapa)
  lobby-bg.jpg         ← 1920×1080 (fundo do lobby / páginas da sala)
  match-ultrawide.jpg  ← 2560×1440 (fundo da partida em paisagem/desktop)
  match-portrait.jpg   ← 1080×1920 (fundo da partida em retrato / celular em pé)
  fx/
    butterfly-sheet.webp ← 384×64, 6 quadros (borboleta; o 2º exemplar é tingido de azul em runtime)
    pollen-sprite.webp   ← 16×16 (pólen grande cintilante)
    windmill-rotor.webp  ← 1024×1024 RGBA (4 velas + cubo do moinho; eixo no centro, girado no MapFx)
```

- O registro oficial fica em **`shared/maps.js`** (fonte única para servidor e cliente). A entrada de Campos Gramados tem `assets` com os quatro JPGs, `event: null` (sem evento especial desde a v1.7.1), `fx: { ambient: 'meadow', sprites: { butterfly: 'fx/butterfly-sheet.webp', pollen: 'fx/pollen-sprite.webp', windmillRotor: 'fx/windmill-rotor.webp' }, windmill: { spriteKey: 'windmillRotor', hub: 0.855, rotor: 1.30, speed: 0.8, phase0: 0.34, wide: { cx: 0.882, baseY: 0.398, h: 0.228 }, portrait: { cx: 0.775, baseY: 0.2435, h: 0.116 } } }`; o `theme.json` da pasta espelha `assets`, `fx.sprites` e `fx.windmill` (documentação — não é lido em runtime; não tem chave `event`).
- O cliente **nunca** lê `theme.json` nem URL fixa: `game.js` usa `Bombarena.maps.getMap/listMaps/assetUrl/mergeTheme/eventFor` e `applyMapTheme()` grava as variáveis CSS no `<html>`:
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
  event: null,                             // sem evento especial (v1.7.1: Paredes Azuis removidas)
  fx: {                                    // sem `gem` (não há gema neste mapa)
    ambient: 'meadow',
    sprites: {
      butterfly: 'fx/butterfly-sheet.webp',
      pollen: 'fx/pollen-sprite.webp',     // v1.7.0
      windmillRotor: 'fx/windmill-rotor.webp', // rotor do moinho animado na partida
    },
    // Moinho animado no MapFx: âncoras em fração da arte de partida (16:9 larga,
    // 9:16 retrato); hub = altura do eixo acima da base (em h); rotor = lado do
    // sprite (em h); speed em rad/s; phase0 = pose inicial (igual à arte estática).
    windmill: {
      spriteKey: 'windmillRotor', hub: 0.855, rotor: 1.30, speed: 0.8, phase0: 0.34,
      wide: { cx: 0.882, baseY: 0.398, h: 0.228 },
      portrait: { cx: 0.775, baseY: 0.2435, h: 0.116 },
    },
  },
}
```

O `theme.json` da pasta repete `id`, `name`, `tagline`, `description`, `arena`, `lobby`, `match`, `assets` e `fx` (incluindo `fx.sprites` e `fx.windmill`) — **sem `event`** (o smoke confere `!gramTheme.event`). O smoke valida os quatro JPGs e os sprites de Campos Gramados (existência, formato, peso, dimensões do rotor 1024×1024 com alfa) e o `theme.json` de ambos os mapas.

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
| `match-ultrawide.jpg` | `matchUltrawide` | Fundo da partida em paisagem/desktop | **2560×1440 (16:9)** — preferido; se for usar 21:9, combo com o código (a âncora da gema de Arena Voltaica usa a proporção real da arte: 2048×864 na paisagem e 9:16 no retrato) | ≤ 650 KB |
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

### 5.3 `match-ultrawide.jpg` (2560×1440 ou 21:9) — fundo da partida em paisagem

- **Função:** fundo da partida no desktop e no celular deitado; aparece nas laterais do tabuleiro (atrás do HUD à esquerda e do dock à direita), nas sobras do topo e nas bordas externas.
- **Área segura:**
  - **Centro (≈ 55–65% da largura × 85% da altura):** coberto pelo tabuleiro. Apenas campo calmo em verde médio, sem elementos importantes.
  - **Lateral esquerda e lateral direita (≈ 20–30% cada):** onde a arte realmente aparece. Coloque a cena aqui: à direita, colinas com o moinho e flores altas; à esquerda, a árvore antiga/arco de pedra musgoso e o caminho; nos cantos inferiores, canteiros de flores e pedras antigas.
  - **Topo (faixa de ~10%):** céu limpo com nuvens suaves e luz dourada (aparece acima do tabuleiro e atrás da topbar).
  - **Base:** campo/flores em tom mais claro que o topo (o véu inferior escurece até 50%).
- **Contraste:** imediatamente ao redor do retângulo central, mantenha valores médios e transições suaves — sem flores claras, pedras brancas ou borboletas grandes encostando na silhueta do tabuleiro (competiriam com bombas, chamas e power-ups).
- **Arte de partida (moinho animado):** em `match-ultrawide.jpg` e `match-portrait.jpg` o moinho é desenhado com `blades=False`: a torre é uma **estrutura sólida** (base de argamassa opaca + tijolos recortados pela silhueta, sem frestas mostrando o fundo) e as velas dão lugar a um **eixo pequeno** no cubo. As velas e o cubo são o sprite `fx/windmill-rotor.webp`, girado pelo `MapFx` no mesmo eixo (`fx.windmill`); `thumb.jpg` e `lobby-bg.jpg` mantêm o moinho completo e estático.
- **Continuidade:** mesma hora do dia, mesmo moinho e mesma paleta do `lobby-bg.jpg` e do `match-portrait.jpg` — é o mesmo lugar visto de outro ângulo.

### 5.4 `match-portrait.jpg` (1080×1920) — fundo da partida em retrato

- **Função:** fundo da partida no celular em pé. O tabuleiro ocupa quase toda a largura na faixa central; a arte aparece no topo e no terço inferior.
- **Área segura:**
  - **Topo (0–18%):** céu azul-claro/creme, sol suave e colinas distantes; o **moinho** pode ficar num dos lados (ex.: 70–80% da largura, 10–16% da altura), pequeno, sem medo de parte ficar sob a topbar/HUD. Nada de detalhe importante no centro do topo (fica atrás do HUD compacto).
  - **Faixa central (≈ 18–68%):** coberta pelo tabuleiro — só verde calmo e contínuo, zero contraste.
  - **Terço inferior (≈ 66–100%):** campo florido em primeiro plano, caminho de terra sumindo, flores amarelas/brancas, folhas grandes nas quinas; lembre que aqui ficam joystick e botões (toque) e que o véu escurece até 50% na base — pinte mais claro e com formas grandes, sem detalhe fino embaixo dos controles.
- **Corte:** em celulares mais largos/baixos o `cover` corta topo e base; mantenha o moinho acima de 20% da altura e as flores principais entre 72% e 92%.

---

## 6. Evento da rodada e FX

### 6.1 Agora: sem evento especial (v1.7.1)

Campos Gramados **não tem evento especial**: o antigo evento clássico `walls` ("Paredes Azuis") foi removido do jogo na v1.7.1, e o único evento especial existente é o **Raio da Arena Voltaica** (`voltaic-gem`, exclusivo da Arena Voltaica — nome interno mantido; ver `docs/mapas/raio-arena-voltaica.md`):

- **Registro:** `event: null` em `shared/maps.js`; `eventFor('campos-gramados')` devolve `null`, `normalizeEvent({ kind: 'walls' })` devolve `null` e `EVENT_KINDS = ['voltaic-gem']`. O `theme.json` de Campos Gramados não tem chave `event`.
- **Fechamento em anéis (global, todos os mapas):** de `T/3` a `2T/3` a arena fecha em 4 anéis até o miolo 5×5, com marcação vermelha e pisca nos últimos 3 s (prévia `min(10 s, intervalo/2)` antes de cada anel — 5 s no padrão 1:30; 10 s em 3:00).
- **Sem paredes de evento:** o servidor cria a rodada com `kind: null`, `plan: []`, `pending: []`, `warnMs: 0` (`strikes.total === 0`, `nextIn: null`); não há marcação azul, subida de paredes (`wallRise`), pulsos nem raio depois dos anéis. Com 1:30, aos ~60 s o miolo 5×5 (6 paredes fixas + 19 casas livres) fica intacto até o tempo acabar; quem ficar dentro de um anel é esmagado.
- **Visual:** só o fechamento em anéis (vermelho no chão), os FX de ambiente `meadow` (§7) e o rotor do moinho girando no cenário. O selo de eventos (`#eventBadge`) fica visível só com a contagem dos anéis (sem ícone ou rótulo de evento) — diferente da Arena Voltaica, onde o selo fica totalmente oculto por causa do Raio. Nada de arte nova é preciso para eventos neste mapa.

### 6.2 Ideia futura (NÃO IMPLEMENTADA): "Chuva de Pólen" / trevo da sorte

> ⚠️ **Ideia futura, sem código, sem constantes e sem testes.** Não implementar junto com a arte; fica só como direção caso o mapa ganhe evento próprio depois.

- Conceito: durante uma janela da rodada, casas marcadas florescem com **trevos da sorte** (marcador verde/âmbar no chão); quem pisa antes de as pétalas fecharem ganha um bônus curto (ex.: +velocidade por alguns segundos). Quem for pego quando as pétalas fecham leva um susto (empurrão/bloqueio temporário) — ou vira parede de trepadeira, a decidir.
- Pré-requisitos se um dia for aprovado: `event.kind` próprio (ex.: `pollen-rain`) em `shared/maps.js`, cronograma derivado de `T` em `shared/rules.js`, lógica no servidor (`arena-events.js` + fuga dos bots), leitura no cliente, tokens de FX próprios, atualização de testes e docs. **Nada disso existe hoje.**

---

## 7. FX ambiente `meadow` (implementado; sprites desde a v1.7.0; arte refeita na v1.7.1)

- **Registro:** `fx: { ambient: 'meadow', sprites: { butterfly: 'fx/butterfly-sheet.webp', pollen: 'fx/pollen-sprite.webp', windmillRotor: 'fx/windmill-rotor.webp' }, windmill: { ... } }` em `shared/maps.js` (sem `gem`: a gema é só de Arena Voltaica).
- **Rotor do moinho (`fx.windmill` no `MapFx`, canvas `#mapFx`):** o sprite `windmill-rotor.webp` (4 velas + cubo, 1024×1024, eixo no centro) é desenhado girado no cubo da torre usando as âncoras `wide`/`portrait` (arte 16:9 ou 9:16 conforme `vh > vw`), com o mesmo enquadramento `cover` do `.map-bg`. A fase avança por `dt` limitado (`0,8 rad/s`), começa em `phase0 = 0,34` (a pose das velas na arte) e é recortada fora da tela. Congela com modal aberto (sem sumir) e com `#overlay`; em `prefers-reduced-motion` fica parado na pose inicial; fora da tela de jogo é limpo. Sem o sprite, o eixo pintado na torre aparece e nada quebra.
- **Como está no código hoje (`drawAmbient()` em `public/game.js`, canvas da arena, com `FxSprites`):**
  - **Vento:** 2 riscos finos translúcidos atravessando o fundo da arena na horizontal (desde a v1.7.0).
  - **Pétalas:** 5 pétalas/flores coloridas girando enquanto são levadas pela brisa.
  - **Pólen:** 18 grãos procedurais (branco e âmbar-claro `rgba(255,224,130,α)`), com oscilação vertical suave e cintilação, mais 9 grãos grandes desenhados com o sprite `pollen-sprite.webp` (16×16, tamanho 10–20 px, cintilando).
  - **Borboletas:** 2 em voo suave (uma âmbar, outra azul — a segunda usa `ctx.filter: hue-rotate` sobre o mesmo sheet), com as asas batendo nos 6 quadros de `butterfly-sheet.webp` (64×64 cada). Se o sprite não carregar, o desenho procedural de asas em cunha assume automaticamente.
  - **Pausa:** desliga com `prefers-reduced-motion`, com qualquer `.modal:not(.hidden)` aberto ou com `#overlay` visível; só roda dentro de `draw()` (tela de jogo visível).
- **Orçamento atual:** 18 grãos de pólen procedural + 9 sprites, 5 pétalas, 2 borboletas e 2 riscos de vento. Regras completas de pausa/desempenho em `docs/mapas/animacoes-e-fx.md`.
- **Entregue na v1.7.0:** `fx/butterfly-sheet.webp` (384×64, 6 quadros, transparente, gerado por `scripts/gen-fx-sprites.py`) e `fx/pollen-sprite.webp` (16×16).
- **Entregue na v1.8.0:** `fx/windmill-rotor.webp` (1024×1024 RGBA, gerado por `scripts/gen-campos-art.py` junto com os JPGs; mesma paleta/correção de cor da arte de partida).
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
- [ ] `match-ultrawide.jpg` 2560×1440 (16:9; 21:9 só se o código adaptar a âncora da gema), ≤ 650 KB — centro limpo, cenas nas laterais, base mais clara que o topo.
- [ ] `match-portrait.jpg` 1080×1920, ≤ 450 KB — topo com céu/moinho, faixa central lisa, terço inferior florido e legível sob controles.
- [x] Os quatro em JPG sRGB, progressivo, sem alfa, sem texto/logo/marca-d'água, com os nomes exatos.
- [x] Mesma paleta/hora do dia/moinho nos três fundos; nada fora da paleta sem combinar.
- [x] Teste visual com o jogo por cima (desktop, celular em pé e deitado) e do card em miniatura.
- [x] Arte refeita na v1.7.1 (`scripts/gen-campos-art.py`): os quatro JPGs foram regenerados no mesmo contrato de dimensões, sRGB progressivo sem alfa e pesos da tabela §5 (mesma cena de campo em hora dourada).

**Handoff / sessão de código (fora do escopo do artista)**

- [x] Copiar os JPGs para `public/assets/maps/campos-gramados/`.
- [x] Preencher `assets` em `shared/maps.js` (`thumb`, `lobbyBg`, `matchUltrawide`, `matchPortrait` com os nomes de arquivo) e `fx.sprites`.
- [x] Atualizar `public/assets/maps/campos-gramados/theme.json` (mover `assets_previstos` → `assets`, mantendo `fx.sprites`; sem `event` desde a v1.7.1).
- [x] Atualizar `test/smoke.js`: trocar `assets: {}`/`assetUrl === ''` pela checagem dos quatro JPGs (formato, peso, rota), dos sprites WebP e do `theme.json` (na v1.7.1: Campos Gramados sem evento especial — `event: null`, só anéis).
- [x] Subir a versão em cache (`?v=33` no `index.html`, v1.7.1; `?v=32` na v1.7.0; atual `?v=36` na v1.8.x; `?v=35` na v1.8.0) e verificar em desktop, retrato e paisagem, com partida real.
- [ ] (Opcional, depois) Produzir o loop do lobby em WebM (`lobby-bg-loop.webm`) e avaliar sprites extras — ver `docs/mapas/animacoes-e-fx.md` §5.1.
