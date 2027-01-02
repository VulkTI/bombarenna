# Revenante — pacote de arte (16 SVGs)

Personagem novo **Revenante** (`id: revenante`): soldado de armadura tática preta/grafite,
elmo fechado com viseira vermelha brilhante, detalhes ciano discretos e um blaster compacto
futuro com célula/emissor ciano. Estilo chibi/arcade alinhado ao restante do Bombarena
(cabeça grande ~55–60% da altura, contorno escuro `#05070d` de 3–3.8 px, gradientes ricos e brilhos).

> **Escopo:** somente arquivos novos. Nenhum arquivo existente do jogo, manifesto, script,
> teste ou asset foi alterado. Os 16 SVGs ainda **não estão registrados** em
> `shared/characters.js` / `src/server/characters/` / `BOT_ART_FIT` / `BOT_NAME_OFFSET`,
> então `npm run check:characters` acusa órfãos até a integração (ver "Observações").

---

## 1. Lista dos 16 arquivos

| # | Arquivo | Dimensões | Papel |
|---|---|---|---|
| 1 | `public/chars/revenante.svg` | 128×128 | Card / frente do jogador, com fundo radial próprio |
| 2 | `public/chars/revenante-baixo.svg` | 128×128 (transparente) | Sprite direcional — frente (andando para baixo) |
| 3 | `public/chars/revenante-cima.svg` | 128×128 (transparente) | Sprite direcional — costas (andando para cima) |
| 4 | `public/chars/revenante-esquerda.svg` | 128×128 (transparente) | Sprite direcional — perfil esquerdo |
| 5 | `public/chars/revenante-direita.svg` | 128×128 (transparente) | Sprite direcional — perfil direito |
| 6 | `public/chars/bg/revenante-selecao.svg` | 320×400 | Fundo do card de seleção de personagem |
| 7 | `public/chars/bg/revenante-lobby.svg` | 480×208 | Fundo do card "Seu personagem / Trocar personagem" |
| 8 | `public/chars/bg/revenante-jogador.svg` | 640×100 | Fundo do card do jogador no lobby (`.slot.filled`) |
| 9 | `public/bombs/revenante-bomba.svg` | 128×128 (transparente) | Bomba do personagem (esfera blindada + pavio) |
| 10 | `public/assets/fx/revenante-blast-sheet.svg` | 1024×128 (8 quadros de 128×128) | Folha de explosão (plasma ciano + estilhaços + clarões vermelhos) |
| 11 | `public/bots/icons/revenante-facil.svg` | 64×64 | Ícone do bot Fácil |
| 12 | `public/bots/icons/revenante-medio.svg` | 64×64 | Ícone do bot Médio |
| 13 | `public/bots/icons/revenante-dificil.svg` | 64×64 | Ícone do bot Difícil |
| 14 | `public/bots/arena/revenante-facil.svg` | 128×128 (transparente) | Arte de arena do bot Fácil |
| 15 | `public/bots/arena/revenante-medio.svg` | 128×128 (transparente) | Arte de arena do bot Médio |
| 16 | `public/bots/arena/revenante-dificil.svg` | 128×128 (transparente) | Arte de arena do bot Difícil |

**Prefixos de `id` por arquivo** (únicos; todos os gradientes/clips são `url(#...)` internos):
`rvc-` (card), `rvb-` (baixo), `rvc2-` (cima), `rvde-` (esquerda), `rvdd-` (direita),
`rvs-` / `rvl-` / `rvj-` (fundos), `rvbm-` (bomba), `rvfx-` (blast sheet),
`rvif-` / `rvim-` / `rvid-` (ícones), `rvaf-` / `rvam-` / `rvad-` (arena).

Todos os arquivos têm raiz
`<svg width="W" height="H" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 W H" role="img" aria-label="…">`
(em português), fecham com `</svg>` e são autocontidos: sem `<script>`, `<image>`,
`<foreignObject>`, `xlink:href`, `href`, URLs externas, `<style>`, fontes ou `<text>`.

---

## 2. Paleta

| Uso | Cores |
|---|---|
| Contorno universal | `#05070d` |
| Armadura padrão (jogador / bot Médio) | primária `#43516e → #253046 → #111724`; secundária `#323d55 → #1c2436 → #0c111b` |
| Aço claro / aço escuro | `#dbe4f3 → #8a9bb7 → #44546f` / `#7688a5 → #404e69 → #1b2434` |
| Armadura Fácil (mais clara) | `#6f80a3 → #4a5b79 → #28344c`; secundária `#5b6c8d → #3d4c68 → #222d42`; aço `#f2f6fc → #b0bfd8 → #647696` |
| Armadura Difícil (mais escura) | `#36435c → #1c2536 → #0a0e17`; secundária `#293349 → #151b28 → #07090f`; aço `#b3c0d6 → #5f6f8c → #283247` |
| Viseira vermelha | `#ff7d64 → #ff2436 → #9e0d20` (Fácil `#ff9582 → #ff3d4c → #b91d32`; Difícil `#ff6a5a → #ff1f30 → #86081a`); olhos/núcleo quente `#fff6f0 → #ffd2c4 → #ff9a80`; brilho `#ff3040/#ff2436` em gradiente radial |
| Energia ciano | `#e8feff → #6ff0ff → #22b8e8 → #0b6690`; núcleo `#ffffff → #9ff7ff → #22b8e8 → #0a4c6c` |
| Arma / ferro | `#51607e → #273245 → #0d121b`; `#283349 → #0b0f17` |
| Fundos (base / placa / véu) | base `#111a2c → #0a0f1b → #060810 → #030409`; placa `#26324c → #141c2e → #0a0f1a`; véu `#05070c`; acentos `#38dcff/#22b8e8` e `#ff3a44/#ff2436` |
| Bomba | corpo `#55678c → #2b3752 → #161d2e → #0a0e17 → #04060a`; aço `#f2f6fc → #a7b7d3 → #5a6a88 → #2c3850`; anel/núcleo ciano; slot vermelho |
| Explosão (plasma) | `#e8feff → #9ff7ff → #38dcff → #1584bc → #0c5a86`; pétala `#c8fbff → #4fe4ff → #1592c8 → #0a4f74` |
| Explosão (fumaça de grafite) | clara `#a3b2cc → #687794 → #39445c`; média `#6b7a96 → #404d68 → #1c2536`; escura `#3f4b64 → #232c40 → #0b0f18` |
| Explosão (estilhaços / redemoinho vermelho) | `#8a9cb8 → #3a4760 → #0d121c`, `#e3ecf8 → #8a9cb8 → #35425a`, `#f2f6fc → #9fb0cc → #4a5a76`; vermelho `#ffe2d8 → #ff3a44 → #7c1020` |

Contraste de identidade: Robô = azul/branco, Neve = gelo/azul-claro + cachecol vermelho,
Maga = roxo/dourado, Lançador = verde/laranja. Revenante é o único **preto/grafite com
viseira vermelha e ciano**.

---

## 3. Descrição das artes

### 3.1 Card do jogador — `revenante.svg` (128×128)
Fundo circular próprio (r 60): gradiente radial obsidiana (`#55648a → #28324b → #121724 → #07090f`),
veio escuro na borda, halo vermelho à direita e ciano à esquerda, malha hexagonal discreta,
arco vermelho no quadrante superior esquerdo com faísca, arco ciano no inferior direito,
estrelas de 4 pontas. Anéis externos r 58 (branco translúcido) e r 54.6 (vermelho tracejado).
Personagem desenhado em `translate(64 65.2) scale(0.865) translate(-64 -64)`: elmo com crista
de aço rebitada, pods laterais com luz ciano, viseira vermelha com brilho e "olhos" quentes,
gargantilha de aço, peitoral com núcleo hexagonal ciano, ombreiras com entalhe ciano, tassets,
joelheiras e botas com biqueira de aço, mangas/antebraços de aço; blaster padrão na mão direita
a 16° (boca em ~ (112, 108) no espaço do card, fora do eixo de jogo).

### 3.2 Sprites direcionais do jogador (128×128, transparentes)
Todos com o personagem em pé, centralizado em x≈64, pés em y≈118–121, mesmo porte visual.

- **`revenante-baixo.svg` (frente):** elmo grande com crista de aço em trapézio, pods laterais
  com fendas ciano, viseira vermelha luminosa (formato largo com "olhos" quentes e losango
  central escuro), respiro/grade no queixo, gargantilha de aço, peitoral com hexágono ciano,
  cinto com fivela + luz ciano, tassets, joelheiras de aço, botas com biqueiras de aço.
  Braço esquerdo relaxado com manopla; mão direita (`92, 96.5`) segura o blaster padrão
  inclinado 62° para baixo-direita, com a boca além da silhueta das botas. É a base também
  usada no card (sem o fundo).
- **`revenante-cima.svg` (costas):** elmo visto de trás com a crista, placa dorsal central,
  grade de ventilação traseira com brilho ciano, pods laterais (luz ciano), mochila blindada
  com duas células de energia ciano e barra vermelha inferior, cinto com fivela de aço, tassets,
  botas com frisos. Braço esquerdo relaxado; braço direito erguido segurando o blaster
  (mão `115.5, 64`) quase vertical (−86°), com a boca acima/à direita do elmo.
- **`revenante-esquerda.svg` (perfil esquerdo):** elmo de perfil com crista
  (topete varrido para trás), viseira vermelha com olho quente e "cauda" vermelha,
  sobrancelha de aço, respirador/queixada, pod lateral circular com anel ciano, grade de
  ventilação na nuca. Tronco de perfil com placa peitoral de aço (ventilação e LED vermelho)
  e painel lateral ciano; mochila atrás com célula ciano, luz vermelha e aleta de antena.
  Braço em primeiro plano com ombreira grande e entalhe ciano. Blaster padrão espelhado
  horizontalmente (inclinação −6°, cano para a esquerda), empunhado em `52, 98`, cruzando
  à frente do peito; boca ~15 px além da borda frontal do elmo. Botas: bota da frente com
  biqueira de aço, bota de trás mais escura. Conjunto deslocado 3 px para a esquerda para
  centralizar a silhueta (mochila à direita).
- **`revenante-direita.svg` (perfil direito):** espelho fiel de `esquerda` (mesma arte com
  `transform="translate(128 0) scale(-1 1)"` e ids próprios `rvdd-`); viseira e arma apontam
  para a direita.

### 3.3 Fundos de personagem (`public/chars/bg/`)
Seguem `docs/fundos-personagem.md`: base escura + gradientes + arte decorativa, **sem**
avatar, texto, botões, bordas/molduras ou estados. Identidade preta/grafite com emblemas
hexagonais de aço, trilhos de energia ciano, arcos/brasas vermelhos e placas de armadura
diagonais. Zonas de conteúdo protegidas por véu escuro (`#05070c`) e arte só nas bordas/cantos.

- **`revenante-selecao.svg` (320×400):**
  - *Topo/esquerda:* placas diagonais + emblema hexagonal de aço (centro `42, 48`, r 40) com
    hexágono interno ciano e núcleo luminoso; hexágono grande discreto atrás do avatar
    (centro `160, 76`).
  - *Topo/direita:* arcos vermelhos concêntricos com centro em `298, 82` (raios 42/33/25 e
    tracejado 48) — todos abaixo de y≈31, deixando a **zona do selo (x 275–315, y 0–30)**
    livre/escura; halo vermelho e faíscas.
  - *Faixa central (y 120–270):* véu escuro vertical; dentro dela, só hexágonos fantasma
    (opacidade 0.05–0.07). **Zona de texto x 45–275, y 128–255** fica escura e calma.
  - *Laterais da faixa:* trilho ciano à esquerda (x 6–22) e trilho vermelho à direita
    (x 298–314), fora da área de texto.
  - *Base (y > 260):* faixas de armadura, emblema hexagonal ciano à esquerda (centro `50, 330`,
    r 38, hexágono interno ciano + núcleo), emblema hexagonal vermelho à direita (centro
    `272, 336`, r 36, losango vermelho central), arcos de energia ciano/vermelho, trilha de
    circuito com nós e faíscas.
- **`revenante-lobby.svg` (480×208):**
  - *Atrás do avatar (x 18–102, y 62–146):* emblema hexagonal de aço (centro `60, 104`, r 48)
    com hexágono interno ciano, glow ciano e halo vermelho à direita; trilho ciano na borda
    esquerda; placas diagonais no canto superior esquerdo.
  - *Topo:* trilha técnica em y ≤ 24 com nós ciano.
  - *Canto superior direito / borda direita:* arcos vermelhos concêntricos (centro `476, 26`;
    raios 32/25/18, y máximo ~56), halo vermelho, faíscas; trilho vertical vermelho em
    x 467–475, y 60–150 (à direita da zona do botão x 355–466).
  - *Centro (x 96–376) e faixa inferior (y 146–200):* véu escuro horizontal; apenas
    hexágonos fantasma (≤ 0.07), uma trilha fina a 0.2 e a linha tracejada de base a 0.12 —
    legibilidade para texto, botão à direita e botão em faixa inferior em telas estreitas.
  - *Cantos inferiores:* cunha de placa + hexágono ciano à esquerda (x ≤ 35) e hexágono
    vermelho à direita (x ≥ 439, y ≥ 172), pequenos e fora da faixa central.
- **`revenante-jogador.svg` (640×100):**
  - *Atrás do avatar (x 18–64, y 27–73):* emblema hexagonal de aço (centro `40, 50`, r 30)
    com hexágono interno ciano e ponto luminoso; glow ciano/vermelho.
  - *Zona do apelido (x 64–328):* véu escuro horizontal; só hexágonos fantasma (0.07) e uma
    trilha a 0.2 — **região do apelido x 70–310** escura.
  - *Transição central (x 320–490):* faixa de armadura diagonal, hexágono técnico, glow ciano
    e dois arcos de energia (vermelho sólido com halo + ciano tracejado) subindo para a
    direita.
  - *Metade direita:* emblema hexagonal grande com núcleo vermelho (centro `506, 52`, r 38;
    halo vermelho), emblema menor com núcleo ciano (centro `572, 56`, r 26; termina em
    x ≈ 595, antes da alça), ligação ciano entre os núcleos, placas diagonais no topo.
  - *Alça e borda direita:* guia tracejada discreta em x = 611 (dentro da área da alça
    x 595–628, sem elementos brilhantes) e trilho vermelho em x 630–636; linhas de borda
    superior/inferior e brasas.

### 3.4 Bomba — `revenante-bomba.svg` (128×128, transparente)
Centro da esfera **`(64, 68)`**, raio externo **42** (círculo de preenchimento r 39.5 com
contorno `#05070d` de 5 px). Corpo em gradiente radial obsidiana com sombra na base; cinto de
energia ciano inclinado (−16°) com halo e linha interna tracejada; duas placas hexagonais de
aço (centros `40, 82` e `88, 82.8`) com rebites; **viseira/luz vermelha** frontal
(retângulo arredondado escuro em −7° com interior vermelho, dois "olhos" quentes e losango
central — eco da viseira do personagem); núcleo ciano hexagonal na base (centro `64, 89.5`);
LED vermelho auxiliar; bocais ciano nas laterais do cinto; brilho especular no topo esquerdo;
soquete de aço do pavio no topo. Pavio: cabo grosso com centro do traço terminando em
**`(96, 16)`**, núcleo ciano tracejado e faísca de 4 pontas centrada em `(96, 16)`.
Leitura confere em 58/64 px (viseira vermelha + cinto ciano + faísca).

### 3.5 Folha de explosão — `revenante-blast-sheet.svg` (1024×128 = 8 × 128×128)
Identidade própria: plasma ciano com núcleo branco, estilhaços de armadura preta/aço (alguns
com gume ciano ou vermelho), clarões e faíscas vermelhas, anéis de choque ciano/vermelho e
fumaça de grafite. Cada quadro é um grupo `<g transform="translate(k*128 0)"><g clip-path="url(#rvfx-ck)">…`
(k = 0…7; clip circular r 63 no centro 64,64 do quadro). Gradientes/defs prefixo `rvfx-`.

| Quadro | Offset | Fase | Conteúdo |
|---|---|---|---|
| 1 | `translate(0 0)` | Ignição | Halo ciano, clarão vermelho em estrela de 4 pontas + estrela ciano, plasma r 15 com núcleo branco, 3 raios curtos, primeiros estilhaços e brasas |
| 2 | `translate(128 0)` | Erupção | Bola de plasma lobular (~r 27) com núcleo branco e anel quente, estrela vermelha de 8 pontas atrás, anel de choque ciano + tracejado, 4 raios vermelhos + 1 ciano, ~7 estilhaços |
| 3 | `translate(256 0)` | Auge | 7 pétalas de plasma ao redor da massa central (r 29), redemoinhos brancos, anéis ciano/vermelho, 5 raios, 9 estilhaços (inclui placa hexagonal de aço), primeiros tufos de fumaça escura |
| 4 | `translate(384 0)` | Expansão | 8 pétalas mais externas (alcançam ~r 56), massa central com núcleo branco, anéis quebrados, 3 raios, 9 estilhaços (placa de aço, gumes ciano/vermelho), fumaça nos cantos |
| 5 | `translate(512 0)` | Ruptura | Plasma fragmentado em 6 lóbulos sobre nuvem de fumaça de grafite (clara no topo esquerdo), anéis quebrados, 7 estilhaços, brasas |
| 6 | `translate(640 0)` | Dissipação | Nuvem de fumaça dominante, últimos tufos de plasma com ponto branco, 5 estilhaços, fragmentos de anel, contorno hexagonal tênue |
| 7 | `translate(768 0)` | Desvanecimento | Fumaça rala (7 puffs), 2 tufos de plasma, 4 fragmentos pequenos, brasas e anéis esparsos |
| 8 | `translate(896 0)` | Resíduo | 6 puffs tênues (opacidade 0.62), ponto ciano, 2 cacos, 8 brasas, arcos/contornos hexagonais quase apagados |

### 3.6 Bots — arena (128×128, transparentes) e ícones (64×64)
Progressão de dificuldade legível tanto na arena (58 px) quanto nos ícones (48/64 px):

- **Fácil** (`bots/arena/revenante-facil.svg`, `bots/icons/revenante-facil.svg`):
  paleta clara (`PAL.easy`), armadura mais limpa. Elmo **liso, sem crista**, com faixa central
  de aço e pods redondos; viseira arredondada com olhos quentes mais suaves e sem "sobrancelha";
  peitoral único de aço com hexágono e barra ciano (sem glow); sem tassets; ombreiras redondas
  com ponto ciano; botas simples. Arma: pistola-carabina **compacta** (cano curto, L=23.4) a
  30° — boca em `(116.1, 103.5)`. Ícone: fundo radial claro azul-aço
  (`#c3d1e9 → #7388ad → #33415e → #141b2b`), malha hexagonal branca, halo claro, arco ciano,
  anel branco + tracejado ciano; personagem em `translate(32 33.8) scale(0.65) translate(-64 -58)`.
- **Médio** (`bots/arena/revenante-medio.svg`, `bots/icons/revenante-medio.svg`):
  paleta padrão (`PAL.std`). Elmo com crista e listra vermelha na base, **cicatriz diagonal na
  viseira**, placas de bochecha extras, rebites e aleta curta na têmpora esquerda; peitoral com
  **núcleo hexagonal vermelho** + entradas de ar ciano na cintura; placa extra no ombro
  esquerdo; ombreiras com entalhe vermelho e aleta de comunicação com ponta ciano no ombro
  direito; tassets e joelheiras; placas extras no peito dos pés. Arma: blaster padrão a 38°
  (empunhadura diferente do jogador) — boca em `(119.5, 111.2)`. Ícone: fundo radial grafite
  (`#55668c → #2a3550 → #121826 → #06080e`), halo vermelho, arco vermelho no topo direito,
  arco ciano à esquerda, anel branco + tracejado vermelho; mesmo enquadramento do Fácil.
- **Difícil** (`bots/arena/revenante-dificil.svg`, `bots/icons/revenante-dificil.svg`):
  paleta escura (`PAL.hard`, quase preta). Elmo **angular** com **lâmina central alta**
  (ponta em y≈2.6), **chifres laterais** varridos, pods retangulares com luz vermelha + aletas,
  sobrancelhas de aço em chevron, viseira angular com olhos inclinados, losango central e
  **brilho vermelho triplo** mais intenso, placas de bochecha, queixada com respiradouro e
  barra vermelha. Tronco em camadas (placa abdominal segmentada), placa peitoral angular com
  **núcleo hexagonal vermelho** e halo, vents ciano, gola alta com pontas, tassets grandes,
  botas/canelas com frisos e luzes vermelhas, joelheiras com espinhos. Ombreiras grandes com
  **espinho lateral** e entalhe vermelho; manopla com ponta. Arma: **canhão pesado**
  (L=35.2, coronha com listra vermelha, gema vermelha no receptor, corpo reforçado, muzzle
  ciano grande com halo) a 27° — boca em `(121.3, 108.3)`. Ícone: fundo radial vermelho-escuro
  (`#a01a2c → #4c0d18 → #1c060c → #050407`), malha hexagonal vermelha, raios vermelhos, halo
  vermelho, anel tracejado vermelho; personagem em `translate(32 34.8) scale(0.565) translate(-64 -59.5)`
  (escala menor para a lâmina da crista caber na máscara circular; a ponta do canhão é
  cortada de propósito pela máscara).

As 6 artes são distintas entre si e das artes do jogador (paleta, elmo, arma, núcleos, postura
da arma e enquadramento diferentes).

---

## 4. Âncoras do muzzle e posição da arma

Convenção de ângulo: 0° = +x (direita), 90° = +y (baixo), como em SVG/canvas.
Coordenadas no espaço **128×128** do respectivo SVG. A âncora é o **centro da ponta do
emissor ciano** (o halo/brilho se estende alguns px além).

### 4.1 Jogador — sprites direcionais

| Direção | Arquivo | Muzzle (x, y) | Mão / empunhadura | Arma e posição | Vetor direção (dx, dy) |
|---|---|---|---|---|---|
| **Baixo** (frente) | `public/chars/revenante-baixo.svg` | **(112.7, 121.0)** | (92.0, 96.5) | Blaster padrão na mão direita, inclinado **62°** (aponta para baixo-direita); cano e boca ficam além da silhueta das botas | (0.469, 0.883) |
| **Cima** (costas) | `public/chars/revenante-cima.svg` | **(117.1, 33.2)** | (115.5, 64.0) | Blaster padrão erguido pelo braço direito, quase vertical (**−86°**), ao lado direito do elmo; boca acima/à direita do ombro, fora da silhueta | (0.070, −0.998) |
| **Esquerda** | `public/chars/revenante-esquerda.svg` | **(18.5, 88.0)** | (52.0, 98.0) | Blaster padrão espelhado na horizontal, **−6°** (cano para a esquerda), cruzado à frente do peito; boca ~15 px além da borda frontal do elmo | (−0.995, −0.105) |
| **Direita** | `public/chars/revenante-direita.svg` | **(109.5, 88.0)** | espelho de esquerda (72.0, 98.0) | Espelho exato de `esquerda`; cano para a direita; boca = 128 − 18.5 = 109.5 | (0.995, −0.105) |

> Para o card (`revenante.svg`) a arma é só pose: blaster padrão a 16°, sem uso como âncora de
> jogo.

### 4.2 Bots — artes de arena (frente; arma na mão direita do personagem)

| Bot | Arquivo | Muzzle (x, y) | Mão | Arma / ângulo |
|---|---|---|---|---|
| Fácil | `public/bots/arena/revenante-facil.svg` | (116.1, 103.5) | (91.4, 96.6) | Pistola-carabina compacta, 30° |
| Médio | `public/bots/arena/revenante-medio.svg` | (119.5, 111.2) | (90.6, 97.2) | Blaster padrão, 38° |
| Difícil | `public/bots/arena/revenante-dificil.svg` | (121.3, 108.3) | (84.5, 98.5) | Canhão pesado, 27° |

As artes de arena são uma única pose frontal por dificuldade; as âncoras acima servem para
alinhar flash de disparo/faísca quando o cano estiver voltado para baixo/direita. Se o motor
disparar sempre do centro do personagem, basta usar o centro do quadro como fallback.

### 4.3 Bomba
- Corpo: centro **(64, 68)**, raio externo **42** (preenchimento r 39.5 + contorno 5).
- Pavio / faísca: ponta em **(96, 16)** (centro do traço e da faísca).
- Cinto de energia ciano: elipse centrada em (64, 68), raios 38.6 × 14.4, rotacionada −16°.

---

## 5. Porte no canvas (`BOT_ART_FIT`) e offset do apelido

O desenho no cliente é `ctx.drawImage(art, x + fit.dx * fit.size, by + fit.dy * fit.size, fit.size, fit.size)`.

```js
// src/client/22d-canvas-personagens.js (sugestão — não editado nesta entrega)
const BOT_NAME_OFFSET = { robo: 34, neve: 37, maga: 47, lancador: 39, revenante: 40 };

const BOT_ART_FIT = {
  robo: { size: 48, dx: -0.5, dy: -0.62 },
  neve: { size: 56, dx: -0.5, dy: -0.61 },
  maga: { size: 66, dx: -0.525, dy: -0.665 },
  lancador: { size: 58, dx: -0.5, dy: -0.63 },
  revenante: { size: 58, dx: -0.5, dy: -0.63 }, // sugestão
};
```

Justificativa (com `size = 58`, `dx = -0.5`, `dy = -0.63`):
- O sprite `baixo` ocupa y ≈ 15.8 (topo da crista) a 121.1 (base das botas) e x ≈ 30–98 no
  espaço 128×128 — praticamente o mesmo envelope vertical de `lancador` (que já usa
  `58 / -0.63`). Com esse porte, a base das botas cai em `by + 18.3` (mesma linha visual do
  Lançador) e o topo do elmo em `by − 29.4` (jogador/Médio), `by − 27.2` (Fácil) e
  `by − 35.4` (Difícil, por causa da lâmina da crista).
- Os perfis (`esquerda`/`direita`) têm a mesma altura de elmo e pés em y ≈ 118–121; a boca
  avança até x = 18.5/109.5, mas continua dentro do quadro de 58 px.
- **Apelido:** o cliente desenha a linha de base em `by − BOT_NAME_OFFSET[pchar]` (com piso
  `Math.max(11, …)`). Com **`40`**, a linha de base fica 40 px acima de `by` e o topo dos
  glifos (~8 px) em `by − 48` — folga de ~12 px sobre a ponta da crista do bot Difícil
  (arte mais alta, topo em y≈2.6 → `by − 35.4`) e ~19 px sobre o Fácil. Valores entre 38 e 41
  funcionam; abaixo de 36 o apelido encosta na lâmina do Difícil.

---

## 6. Validação e previews

- **Validador próprio** (`rev-validate.js`, executado fora do repositório): 16/16 aprovados —
  existência, `width`/`height`/`viewBox` exatos, `role="img"`, `aria-label` em português não
  vazio, início `<svg ` e fechamento `</svg>`, ausência de `<script>`, `<image>`,
  `<foreignObject>`, `xlink:href`, `href=`, `<style>`, `@font-face`, `<text>`, `url(http…)`,
  URLs externas (só a do `xmlns`), `id`s únicos com prefixo do arquivo e todas as referências
  `url(#…)` resolvidas, nenhum SVG extra do Revenante nas pastas varridas.
- **XML bem formado:** 16/16 carregados sem erro pelo `System.Xml.XmlDocument` (.NET).
- **Blast sheet:** exatamente 8 grupos `translate(0/128/…/896 0)`, clips `rvfx-c0…c7`, todos os
  quadros com conteúdo (2.8–11 KB cada), dentro de 1024×128.
- **Previews (Chrome headless, PNGs em `docs/revenante/arte/`):**
  - `preview-sprites.png` — card + 4 direções ampliados, 128/64/58 px, comparação com Robô/Neve/Maga/Lançador.
  - `preview-bots.png` — arena Fácil/Médio/Difícil (ampliado, 128, 58, 64), ícones (3×, 64, 48) e comparação.
  - `preview-fundos.png` — os 3 fundos crus, simulação de UI (card de seleção com avatar/nome/descrição/selo, card de lobby com texto/botão, slot de jogador com avatar/apelido/coroa/alça) e recortes `background-size: cover` (300×300, 360×300, 320×208, 620×208, 400×100, 540×100, 640×160).
  - `preview-bomba-blast.png` — bomba ampliada + 128/64/58/48/40 + referências; folha de explosão em fundo escuro e médio; recorte 2× dos quadros 5–8 em fundo claro e escuro.
  - Fontes HTML dos previews mantidas ao lado (`preview-*.html`).

---

## 7. Observações e limitações

- **Integração pendente (fora do escopo):** registrar o personagem em `shared/characters.js`
  (incluindo `backgrounds: { selecao, lobby, jogador }` e os caminhos dos 16 assets),
  `src/server/characters/…`, `BOT_ART_FIT`/`BOT_NAME_OFFSET` e rodar `npm run build:client`.
  Sem isso, `npm run check:characters` falha por assets órfãos — comportamento esperado.
- **Não testado in-game:** o pacote é só de arte; nada foi validado em partida real, apenas
  renderizado em Chrome headless (PNGs acima) e checado estaticamente. O alinhamento fino do
  porte (`size/dx/dy`) e do apelido deve ser confirmado no canvas após a integração.
- **Perfis espelhados:** `direita` é espelho de `esquerda` (gradientes e luzes acompanham o
  espelho; ids próprios). Se o cliente preferir espelhar em runtime, `esquerda` já basta.
- **Enquadramentos:** em `cima`, a arma fica à direita do elmo (muzzle em x 117.1, perto da
  borda); em `baixo`, a boca chega a y 121. O halo ciano do emissor encosta na borda do
  quadro em ambos, sem corte do contorno. Nos ícones, a ponta do canhão do Difícil é cortada
  pela máscara circular (intencional).
- **Fundo `lobby` em proporção muito diferente de 480×208:** como o CSS usa `cover`, em
  containers muito mais estreitos (ex.: 320×208) os emblemas das laterais são recortados;
  o centro permanece escuro e legível. Nos recortes testados (300×300, 360×300, 620×208,
  400×100, 540×100, 640×160) os motivos principais sobreviveram.
- **Sem filtros/blur:** todos os brilhos usam gradientes radiais com paradas transparentes
  (leves e previsíveis em `<img>`/canvas), sem `<filter>`, fontes ou dependências externas.
- **Acessibilidade:** todos os 16 arquivos têm `role="img"` e `aria-label` descritivo em
  português; os fundos não contêm texto.
