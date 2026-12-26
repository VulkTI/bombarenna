# Padronização visual e de UI — guia para o futuro rework

> **Status (v1.8.0):** rework visual executado na v1.7.0, com o **menu clássico restaurado na v1.7.1** (banner e mascote do menu removidos; ver checklist §7). **Na v1.8.0** o evento da **Arena Voltaica** vira o **Raio da Arena Voltaica**: o **selo de eventos (`#eventBadge`/`#eventText`) fica totalmente oculto** enquanto o mapa é Arena Voltaica (em Campos Gramados continua mostrando só o fechamento em anéis), saem `.event-badge.violet`/`violetPulse` do CSS e entram os elementos visuais brancos do raio (marcação `boltMark`, chegada `boltArrive`, explosão `boltBurst`/`boltBurstSingle`, auras procedurais de Supercharged/Shock/Atordoamento) — ver `docs/mapas/raio-arena-voltaica.md` e `docs/mapas/animacoes-e-fx.md`. O documento continua sendo o guia do que foi feito e do que ficou para depois.
> **Decisão:** manter a identidade arcade atual — **Baloo 2** (títulos) + **Nunito** (texto), paleta azul-marinho/roxo com destaque âmbar (`--accent: #ffb020`), botões gordinhos com contorno suave. Em v1.7.0 os emojis de **controles críticos** (topbar, modais, criar/entrar, voz/visibilidade, áudio) viraram `<svg class="icon"><use href="/assets/ui/icons.svg#i-...">` com `currentColor`; emojis ficaram só em conteúdo lúdico (ajuda, texto) — ver §4.5. O banner e o mascote-bomba do menu entraram na v1.7.0, mas foram **removidos na v1.7.1** (o menu voltou ao layout clássico: hero + 2 cards).
> **Público:** quem for redesenhar a UI, trocar assets, criar arte com IA ou refatorar CSS/HTML/JS.
> **Relacionados:** `public/style.css`, `public/index.html`, `public/game.js`, `test/smoke.js`, `docs/mapas/animacoes-e-fx.md`.

## 0. Princípios

- **Identidade primeiro:** o rework troca acabamento e consistência, não o gênero do jogo (arcade festivo, escuro, colorido, alegre).
- **Nada de tela nova sem componente:** todo visual novo nasce de token + componente reutilizável.
- **Não quebrar o smoke:** `test/smoke.js` faz muitos asserts estáticos (regex em `index.html`, CSS e `game.js`); migração e teste andam juntos.
- **Mapa é outro domínio:** arte de mapa continua em `public/assets/maps/<id>/` e no registro `shared/maps.js` (ver docs de mapas). Este guia trata da UI.

## 1. Inventário atual

### 1.1 Telas e casca fixa (`public/index.html`)

| Tela / peça | Marcador | Onde vive | Observação |
| --- | --- | --- | --- |
| Fundo decorativo | `.bg-orbs` (3 `<span>`) | HTML L38 | Orbes animados; pausam na partida |
| Fundo do mapa | `.map-bg#mapBg`, `::after` (scrim) | HTML L39 | Fixo, `cover`, centralizado; gradientes do `body` no menu |
| Canvas de FX do mapa | `canvas.map-fx#mapFx` | HTML L40 | Gema (pista visual do Raio na Arena Voltaica)/ambiente; `display:none` fora de `game` |
| Topbar | `.topbar` + `.top-actions` | HTML L43 | `#btnName`, `#btnLeaveGame`, `#btnFullscreen`, `#btnSound`, `#btnSettings`, `#btnHelp` |
| Menu | `section#screen-menu.screen.active` | HTML L80 | Só "Criar sala" / "Entrar em sala", logo, versão |
| Lobby | `section#screen-lobby.screen` | HTML L186 | Slots, código, configurações, seletor de personagem, bots |
| Jogo | `section#screen-game.screen` | HTML L215 | Arena, HUD lateral (desktop) / compacto (toque), dock de controles, banners |
| Troca de tela | `body[data-screen="menu\|lobby\|game"]`, `.screen.active` | `game.js` | Tema do body muda junto (`body[data-screen="menu"] .map-bg`) |

### 1.2 Modais, painéis e avisos

| Peça | Marcador | Tipo | Conteúdo / particularidade |
| --- | --- | --- | --- |
| Nome do jogador | `#nameModal` (`.modal`) + `.modal-card.name-card` | modal | `nameTitle`; usado no 1º acesso e ao clicar no nome |
| Config. da sala (criar/editar) | `#roomCfgModal` + `.modal-card.room-cfg-card` | modal | Modos `create`/editar; `#roomCfgVis` (`.vis-opt[data-cfg-vis]`), `#roomCfgMap` (template), `#roomCfgTime` + `#roomCfgTimeTicks` (template), `#roomCfgPermSection` (`.switch`), `#roomCfgMapSection`, `#roomCfgTimeSection`. No modo `create` (v1.7.1) só a visibilidade aparece: `#roomCfgMapSection`, `#roomCfgTimeSection` e `#roomCfgPermSection` ficam `.hidden` e o mapa entra com o último usado (`lastUsedMap()`, padrão Arena Voltaica); no modo editar (lobby) tudo aparece |
| Seletor de bot | `#botModal` + `.bot-card` | modal | `.bot-pick` (Fácil/Médio/Difícil); fecha com Esc |
| Áudio | `#audioModal` + `.audio-card` | modal | Sliders mestres/SFX/música; fecha com Esc |
| Ajuda | `#helpModal` | modal | `.help-item` (itens com emoji + texto); fecha com Esc |
| Sair da sala | `#leaveModal` + `.leave-card` (`role="alertdialog"`) | modal | Confirmação; fecha com Esc |
| Troca de vaga | `#swapNotice` (`.swap-notice`, "modal" sem `.modal`) | aviso | Não fecha por Esc; botões aceitar/recusar |
| Pedidos da sala | `#reqPanel` (`.req-panel`, `role="alertdialog"`) | painel | Anfitrião de sala privada; aparece no lobby e no jogo |
| Fim de rodada/partida | `#overlay` (`.overlay`) + `.overlay-card` | overlay | `#ovScores`; não é `.modal` |
| Reconexão | `#connBanner` (`.conn-banner`) | faixa | `role="status"` |
| Toast | `#toast` (`.toast`) | aviso | `toast(text, ms)` |
| Banners de jogo | `#specBanner`, `#deadBanner`, `#waitBanner` | faixas | Espectador / morto / aguardando próxima rodada |
| Selos de jogo | `#eventBadge` (`.event-badge`), `#roundClock` (`.round-clock`) | HUD | Selo de evento e relógio da rodada. **v1.8.0:** `#eventBadge` fica com `hidden` e `#eventText` vazio em toda a Arena Voltaica (e em `voltaic-gem`), sem ícone, tom ou contagem do raio; em Campos Gramados (mapa sem evento) mostra só o fechamento em anéis (`⛔ Arena em Ns`, `⛔ Arena WxH: fecha em Ns`, `Arena fechada 5×5`). |

**Teclado:** `onKeyDown` fecha em cascata `swapNotice` → `help` → `audio` → `bot` → `leave` → `roomCfg` → `name`; só `showRoomCfgModal()` foca o primeiro `.vis-opt`. **Focus trap (feito na v1.7.0):** `ModalShell` em `game.js` prende Tab/Shift+Tab dentro do modal aberto, define o foco inicial, devolve o foco ao abridor ao fechar e fecha por clique no backdrop `nameModal`, `roomCfgModal`, `botModal`, `audioModal` e `helpModal` (Esc continua pela pilha `ESC_LAYERS`).

### 1.3 Markup dinâmico (`innerHTML` em `public/game.js` — 16 usos)

| Função (linha aprox.) | Container | Gera |
| --- | --- | --- |
| `renderRoomList` / `roomCardHtml` (~L2081–2116) | `#roomList` | cards de sala, estado vazio/erro |
| `renderRoomCfgModal` (~L2313) | `#roomCfgMap`, `#roomCfgTimeTicks` | cards `.map-opt` (miniatura ou placeholder `.map-opt-noimg`) e ticks de tempo |
| `renderLobby` (~L3050) / `resetLobbyView` | `#lobbySlots`, `#lobbySettings`, `#charPicker` | vagas, resumo de config., seletor de personagem |
| `lobbySettingsHtml` (~L2987) | `#lobbySettings` | `.settings-summary`, `.badge-row`, `.lobby-map-row` |
| `charPickerHtml` (~L3025) | `#charPicker` | cards de personagem (Robô, Boneco de Neve, Maga) |
| `renderRequestPanel` (~L3184) | `#reqPanel` | lista de pedidos com aceitar/recusar |
| `renderRoomHud` / `renderHud` / `chipHtml` (~L3224–3294) | `#scoreStrip` | chips de jogador (`.chip`), placar compacto |
| `renderOverlay` (~L3326) | `#ovScores` | linhas do resultado (`.ov-row`) |

## 2. Tokens e dívida visual

### 2.1 Tokens existentes (52 nomes únicos)

| Grupo | Qtd. | Onde | Conteúdo |
| --- | --- | --- | --- |
| Identidade base | 12 | `:root` L5–16 | `--bg #0a0d1a`, `--panel`, `--panel-border`, `--text`, `--muted`, `--accent #ffb020`, `--accent-deep`, `--red`, `--blue`, `--green`, `--font-title`, `--font-body` |
| Tema do mapa | 21 | `:root` L20–40 | `--th-bg`, `--th-bg2`, `--th-surface(-strong)`, `--th-surface2`, `--th-border(-strong)`, `--th-text(-muted)`, `--th-accent(-strong/-text/-soft)`, `--th-secondary(-soft)`, `--th-success`, `--th-danger`, `--th-info`, `--th-glow-a/b`, `--th-scrim` |
| HUD/partida | 6 | `:root` L41–46 | `--m-hud-surface`, `--m-hud-border`, `--m-accent`, `--m-accent-text`, `--m-text`, `--m-muted` |
| Imagens de mapa | 3 | `:root` L47–49 | `--lobby-bg-img`, `--match-bg-wide`, `--match-bg-portrait` |
| Geometria/runtime | 10 | escopos | `--char`, `--fill`, `--arena-chrome`, `--p`, `--ability-size`, `--joy-size`, `--jx`, `--jy`, `--bomb-size`, `--bot-c` |

**Problemas (auditoria v1.6.2):** só `--th-*` é realmente temático; `--m-*` e muitos componentes usam cor fixa (`body:not(.touch) .game-side` tem gradiente índigo `rgba(32,40,82,.72)→rgba(14,19,44,.86)`; `.overlay-card` usa `rgba(36,45,90,.97)`; `.chip-status` tem cores próprias). Desde a v1.6.2 o `:root` tem tokens de z-index/raio/duração e, **desde a v1.7.0**, o bloco final da `style.css` (`v1.7.0 — rework visual`) acrescenta `--sp-1..8`, `--shadow-sm/md/lg/accent`, `--fs-xs..3xl`, `--dur-fast/med/slow` e `--icon-sm/md/lg` — ver §7.

### 2.2 Números da auditoria (contagem de referência, v1.6.2 — em movimento)

| Métrica | Valor | Onde / leitura |
| --- | --- | --- |
| Cores hex | ~245 em `style.css`, 184 em `game.js`, 8 em `index.html` | Baselines anteriores: 244 (`style.css`), 177 (`game.js`), 8 (`index.html`) |
| `rgba()/rgb()` | ~406 em `style.css` | Quase tudo cor hardcoded fora dos tokens |
| Emojis como ícone | 127 (58 em `index.html`, 69 em `game.js`) | Sem sprite; cada SO desenha diferente |
| Classes distintas | ~314 | Muitas one-off; 311 no baseline |
| `clamp()` | 47 | Tipografia/espaçamento ad-hoc |
| `@media` / `@keyframes` | 18 / 19 | Breakpoints espalhados; animações sem token de duração |
| z-index únicos | `0,1,2,3,4,5,8,50,60,65,68,70,9999` | Sem escala: `.modal` 50, `.conn-banner` 60, `.req-panel` 65, `.swap-notice` 68, `.toast` 70, `.slot-drag-ghost` 9999 |
| `innerHTML` em `game.js` | 16 | Templates espalhados (tabela 1.3) |
| `test/smoke.js` | ~625 `assert(`, ~5 mil linhas | `htmlText` 66, `gameJsText` 202, `cssText` 78, `cssTextMain` 43, `cssNukeMobile` 5, `gameSrc` 2 referências estáticas |

**Raios mais usados:** `50%` (31), `999px` (20), `16px` (12), `14px` (10), `20px` (10), `18px` (9). **Durações mais usadas:** `0.15s` (16), `0.16s` (7), `0.2s` (7), `0.18s` (5), `0.25s` (4). São a matéria-prima das escalas.

**Seções de `style.css` (linhas aproximadas):** tokens L1–120 → fundo/estrutura/topbar L188–340 → menu L340–880 → lobby L881–1715 → jogo L1716–2455 → toque L2456–2734 → modais/toast L2735–3147 → animações L3148+ → responsivo L3300+ (o arquivo cresce; localize por comentários `/* ... */`).

## 3. Componentes

### 3.1 O que já é componente

- **`.btn`** é o único componente real: variantes `.primary`, `.ghost`, `.danger`; tamanhos `.small`, `.big`; estado `:disabled` e hover. Exemplo: `.btn.primary:hover:not(:disabled)` usa `var(--th-accent)`, `var(--th-accent-strong)`, `var(--th-accent-text)`, `filter: brightness(1.12)` e `box-shadow: 0 14px 32px -10px var(--th-glow-a)` — **testado por regex no smoke**, não mude esses nomes/valores sem atualizar o teste.
- **`.modal` + `.modal-card`** funcionam como shell de fato (overlay, card, `.modal-close`, `.modal-actions`), mas cada modal tem card próprio (`.name-card`, `.room-cfg-card`, `.bot-card`, `.audio-card`, `.leave-card`). `.modal-actions` e `.modal-close` são os únicos pedaços compartilhados.

### 3.2 One-offs que deveriam virar componentes

| Hoje | Onde aparece | Vira no rework |
| --- | --- | --- |
| `.join-panel` | menu (entrar em sala) | `card` + `field` + `room-card` |
| `.room-cfg-card` | modal de sala | `modal` (tamanho `lg`) + `field`/`select` + `tabs` ou `segmented` |
| `.vis-opt` / `.map-opt` | modal de sala | `choice-card` (com thumb/ícone, `aria-pressed`) |
| `.bot-pick` | modal de bot | `choice-card` compacto |
| `.help-item` | modal de ajuda | `list-item` / `accordion` |
| `.ov-row` | overlay de resultado | `data-row` |
| `.chip` / `.state-badge` / `.chip-status` | HUD, lobby | `badge` (+ tons semânticos) |
| `.field`, `.switch`, `.time-range` | nome, config. da sala | `field`, `switch`, `range` |

## 4. Arquitetura alvo (para quando o rework for aprovado)

### 4.1 Camadas CSS (ordem obrigatória)

```css
@layer tokens, base, components, screens, responsive;
```

1. **`tokens`** — só custom properties (`:root`, `[data-theme]`, `@media (prefers-reduced-motion)`). Nada de seletor de componente.
2. **`base`** — reset, tipografia base, foco visível, fundo/orbes, scrollbar.
3. **`components`** — botões, cards, modais, chips, campos, toast, abas. Sem regra de tela.
4. **`screens`** — layout de menu, lobby, jogo/HUD, toque. Só consome tokens e componentes.
5. **`responsive`** — breakpoints (ex.: `640px`, `980px`, `(orientation: portrait)`, `(pointer: coarse)`) e ajustes finos.

### 4.2 Categorias de tokens

| Categoria | Exemplos propostos | Substitui |
| --- | --- | --- |
| Cor | `--c-bg`, `--c-surface`, `--c-text`, `--c-muted`, `--c-accent`, `--c-danger`, `--c-success`, `--c-info` + `--c-*-soft` | hex/rgba soltos; `--th-*` continua para tema de mapa; `--m-*` vira alias semântico |
| Espaço | `--sp-1..--sp-8` (4, 8, 12, 16, 20, 24, 32, 48 px) | paddings/gaps mágicos |
| Raio | `--r-sm 10px`, `--r-md 14px`, `--r-lg 20px`, `--r-pill 999px`, `--r-round 50%` | os 6 raios mais usados |
| Sombra | `--shadow-sm/md/lg`, `--shadow-accent` (usa `--th-glow-a`) | `box-shadow` repetidos |
| Tipografia | `--fs-xs..--fs-3xl` com `clamp()` centralizado; `--lh-*`; `--font-title/body` | 47 `clamp()` e tamanhos avulsos |
| z-index | `--z-bg 0`, `--z-fx 1`, `--z-hud 10`, `--z-modal 50`, `--z-banner 60`, `--z-panel 65`, `--z-notice 68`, `--z-toast 70`, `--z-drag 100` | valores soltos até 9999 |
| Movimento | `--dur-fast .15s`, `--dur-med .25s`, `--dur-slow .45s`, `--ease-out`, `--ease-pop` | durações ad-hoc; tudo zerado em `prefers-reduced-motion` |

### 4.3 Lista mínima de componentes

- **`button`** (`.btn`): variantes `primary`, `ghost`, `danger`, `icon` (quadrado só ícone), tamanhos `sm`/`md`/`lg`; estados hover/active/focus-visible/disabled/loading.
- **`icon-button`**: botão só ícone (fechar, som, tela cheia, ajuda) com `aria-label` obrigatório e alvo ≥ 44×44 px no toque.
- **`card`**: superfície + borda + raio + sombra; variantes clicável (`.room-card`, `.choice-card`).
- **`modal`**: shell com backdrop, `role="dialog"`/`alertdialog`, `aria-modal`, `aria-labelledby`; partes `modal-header`, `modal-close`, `modal-body`, `modal-actions`; **focus trap** genérico + devolução de foco ao abridor + fechar com Esc/clique no backdrop (exceto confirmações destrutivas).
- **`badge`/`chip`**: tons `neutral`, `accent`, `success`, `danger`, `info` (o tom `violet` saiu na v1.8.0, junto com `.event-badge.violet` e `@keyframes violetPulse`; o selo de eventos fica oculto na Arena Voltaica); estados com ícone + texto (nunca só cor).
- **`field`/`select`**: label visível, hint/erro, `input`, `textarea`, `select`, `switch`, `range`.
- **`toast`**: `role="status"`, empilhável no futuro, duração controlada.
- **`tabs`/`segmented`**: para alternar seções (ajuda, configurações) sem multiplicar modais.

### 4.4 Convenções de markup

- **Manter ids e classes estáticas** que o smoke testa por regex/nome: `#nameModal`, `#roomCfgModal`, `#roomCfgMap`, `#roomCfgVis`, `#roomCfgTime`, `#roomCfgTimeTicks`, `#roomCfgMapSection`, `#roomCfgTimeSection`, `#roomCfgPermSection`, `#audioModal`, `#helpModal`, `#botModal`, `#leaveModal`, `#swapNotice`, `#reqPanel`, `#overlay`, `#mapBg`, `#mapFx`, `#roundClock`, `#eventBadge`, `.btn.primary` etc. Renomear só junto com o teste.
- **Templates fora do fluxo:** cada bloco com `innerHTML` vira função pura `renderX(dados) → string` (ou `<template>` no HTML) com um único ponto de escrita; texto sempre por `esc()`; zero handler inline (`onclick=`), zero `style=` salvo variável CSS deliberada.
- **Acessibilidade:** um `<h1>` por tela, foco visível, `aria-pressed` em escolhas, `aria-live` nos avisos, contraste mínimo AA sobre os scrims do mapa, alvos de toque ≥ 44 px.
- **Ícones:** `<svg class="icon" aria-hidden="true"><use href="/assets/ui/icons.svg#i-close"></use></svg>` com `currentColor` (feito na v1.7.0; ver §4.5). Emojis podem ficar em conteúdo lúdico (ajuda, reações), não em controles críticos.

### 4.5 Sprite SVG de ícones (feito na v1.7.0)

- **Feito:** `public/assets/ui/icons.svg` (~7,5 KB) com 28 `<symbol id="i-...">` 24×24, traço arredondado, `fill="none" stroke="currentColor"`, `viewBox="0 0 24 24"`. Uso: `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/ui/icons.svg#i-close"></use></svg>`; `uiIcon(name)` em `game.js` monta o markup no JS. Tamanhos por contexto em `--icon-sm` (16px), `--icon-md` (20px) e `--icon-lg` (30px) no bloco de tokens; componentes específicos ajustam o `.icon` localmente (ex.: `.modal-close .icon` 18px, `.vis-ico .icon` 22px).
- Nomes entregues: `i-close`, `i-check`, `i-plus`, `i-search`, `i-play`, `i-sound-on`, `i-sound-off`, `i-music`, `i-settings`, `i-help`, `i-fullscreen`, `i-exit-fullscreen`, `i-user`, `i-edit`, `i-door`, `i-link`, `i-globe`, `i-lock`, `i-eye`, `i-bomb`, `i-gamepad`, `i-chevron`, `i-crown`, `i-clock`, `i-refresh`, `i-sparkle`, `i-shield`, `i-volume`.
- **Ícones são SVG feito à mão/vetorial, nunca imagem de IA em raster** (precisam de traço consistente, nitidez e `currentColor`).
- O servidor passou a servir `.webp` com `image/webp` (necessário para os sprites de FX WebP dos mapas).

### 4.6 Assets de arte/IA sob `public/assets/ui/` (novo, opcional)

Formatos: **WebP** (qualidade ~85) ou SVG quando vetorial; PNG só se precisar de alfa impecável; **sRGB**; sem texto/logo/marca-d'água embutidos (texto sempre em HTML); nomes kebab-case ASCII. Arte de mapa **não** entra aqui.

| Categoria | Caminho sugerido | Dimensão | Fundo | Peso alvo | Uso |
| --- | --- | --- | --- | --- | --- |
| Retratos de personagem | `ui/chars/char-{robo,neve,maga}-portrait.webp` | 512×512 | Transparente | ≤ 90 KB cada | Seletor de personagem, HUD, overlay |
| Fundos de modal | `ui/modals/modal-{help,room,bot,audio,leave,name}-bg.webp` | 1200×800 | Cena escura de baixo contraste (ou transparente com véu CSS) | ≤ 180 KB cada | Atrás do `.modal-card`; manter legibilidade ≥ AA |
| Emblemas | `ui/emblems/emblem-{champion,round-win,event-voltaic-gem}.webp` | 512×512 | Transparente | ≤ 60 KB cada | Overlay, selo de evento, conquistas |
| Ícones de UI | `ui/icons.svg` (manual/script) | 24×24 por símbolo | Transparente | ≤ 15 KB | Botões e topbar |

**Entregue na v1.7.0 e removido na v1.7.1 (menu clássico):** `ui/menu/hero-banner.webp` e `ui/menu/mascot-bomb.webp`, gerados por `scripts/gen-ui-art.py` (script também removido), chegaram a entrar em `.menu-home` via `.menu-art` (CSS, `background-image`) e `<img class="hero-mascot">`; na **v1.7.1** o banner, o mascote, `.menu-art`, `.hero-mascot` e `@keyframes mascotBob` saíram do HTML/CSS e os arquivos foram apagados — as URLs antigas respondem **404** e `public/assets/ui/` contém só `icons.svg`. O que ficou do rework: tokens, sprite SVG de ícones, `ModalShell` e `FxSprites`. **Não gerados:** retratos `ui/chars/*`, fundos `ui/modals/*` e emblemas `ui/emblems/*` (as artes atuais dos personagens/bots e os emojis de conteúdo lúdico continuam como estavam; ver checklist §7).

**Direção para geração por IA:** paleta atual (azul-marinho `#0a0d1a`/`#141a3c`, roxo `#a77bff`, âmbar `#ffb020`, texto claro `#eef1ff`), formas gordinhas com contorno suave, luz de cima, estilo cartoon-arcade coeso com os mapas; **reservar área segura** (20% de margem sem detalhe importante, rostos/objetos nunca cortados no topo); personagens com mesma proporção de cabeça/corpo; testar sempre com o texto e os scrims por cima. Emblemas e ícones de ação (fechar, som, engrenagem) **não** devem ser gerados por IA.

### 4.7 Elementos visuais do Raio da Arena Voltaica (feito na v1.8.0)

- **Selo de eventos (`#eventBadge`/`#eventText`):** fica **totalmente oculto** (`hidden`, texto vazio, sem ícone/tom/contagem) enquanto o mapa for Arena Voltaica (ou o evento for `voltaic-gem`). Em **Campos Gramados** (mapa sem evento) o selo continua visível mostrando só o fechamento em anéis (`⛔ Arena em Ns`, `⛔ Arena WxH: fecha em Ns`, `Arena fechada 5×5`), em tom neutro. Não há mais selo do Raio nem prévia da cruz na marcação.
- **Removidos do CSS/JS na v1.8.0:** `.event-badge.violet`, `@keyframes violetPulse`, `S.crystalWalls`, `S.blueWalls`, `fx gemStrike` e os sprites `crystal-tile.webp`/`rune-cell.webp`.
- **Novos elementos visuais do Raio (canvas):**
  - **Marcação branca pulsante (2 s):** `drawWallMarkers`/`drawBoltMark` usando `event.strikes.pending` (pode haver mais de uma), sprite `boltMark` (8 quadros, 70 ms/quadro, ~`TILE × (1,06 + 0,08·pulse)`, alpha crescendo com o tempo) + preenchimento branco leve, moldura e cantos prateados; fallback procedural branco (raio em zigue-zague).
  - **Impacto (`fx boltStrike`):** `drawBoltFx` desenha **acima do tabuleiro** a chegada do raio em **180 ms** (sprite `boltArrive`, 3 quadros de 128×128, `BOLT_ARRIVE_FRAMES=3`) e a explosão em **440 ms** (8 quadros, `BOLT_BURST_FRAMES=8`): `boltBurst` na cruz forte (desenhado em `TILE × 4`, 4×4 casas, centro no alvo) ou `boltBurstSingle` no alvo único do raio fraco (em `TILE × 1,4`), com clarão radial branco aditivo, anéis/faíscas brancas e prateadas (`#ffffff`, `#f2f4f8`, `#d6dbe4`, `#b9c1cd`), tremor `4.5`/`7.5` e sons synth `bolt` + `gem`. Fallback procedural branco se o sprite não carregar. Tudo 100% branco/prateado (sem laranja/azul/violeta).
  - **Auras procedurais (`drawBoltAuras`):** faíscas brancas orbitando + halo no **Supercharged**; estrelas/faíscas prateadas piscando no **Shock**; 4 estrelas girando sobre a cabeça no **Atordoamento**.
  - **Gema:** continua no cenário como pista visual (`gemIdle`/`gemCharge` no `#mapFx` + fallback procedural), sem texto; carrega enquanto há `strikes.pending`.
- **Referências:** `docs/mapas/raio-arena-voltaica.md` (regras e snapshot) e `docs/mapas/animacoes-e-fx.md` (sprites, dimensões, quadros, durações e fallbacks).

## 5. Ordem de migração (incremental, sem parar o jogo)

1. **Documentação/ajuda:** `#helpModal` → componentes `list-item` + tokens de tipografia/espaço; menor risco.
2. **Modais de áudio e nome:** `#audioModal`, `#nameModal` → shell de modal com header/close/actions/focus trap.
3. **Criar/entrar em sala:** `.join-panel`, `roomCardHtml`, `#roomCfgModal` → `card`, `field`, `choice-card`, `switch`, `range`.
4. **Seletor de personagem + seletor de mapa:** `charPickerHtml`, `.map-opt` com miniaturas → `choice-card` com retratos (o seletor de mapa ficou só no modo edição do lobby — ⚙ Configurações da sala — desde a v1.7.1).
5. **Lobby:** `renderLobby`, `lobbySettingsHtml`, `#botModal`, `#leaveModal` → badges, avatar, modal genérico.
6. **Menu:** `#screen-menu` → manter o layout clássico (hero + 2 cards); o banner/mascote testado na v1.7.0 foi removido na v1.7.1.
7. **HUD/partida por último:** `renderHud`, `chipHtml`, `#overlay`, dock de toque, `#eventBadge`, `#roundClock` — é o que mais mexe com o canvas, `fitArena()` e o toque; só depois de tudo estável.

## 6. Impacto nos testes (`test/smoke.js`)

- O smoke é **estático** (lê `index.html`, `style.css`, `game.js` com regex) além dos testes de servidor: ~625 `assert(`, com ~66 referências a `htmlText`, ~202 a `gameJsText`, ~78 a `cssText`/`cssTextMain`. Qualquer renomeação de id/classe/regra CSS pode falhar mesmo com o jogo funcionando.
- **Regra de ouro:** no mesmo commit que renomear markup/CSS, atualizar o assert correspondente e subir `?v=` em `index.html` (na v1.8.0: `style.css?v=34`, `game.js?v=34`, com assert de versão no smoke; na v1.7.1 era `?v=33`).
- Asserts sensíveis a estilo já existentes: `.btn.primary:hover:not(:disabled)` (gradiente, cor, `brightness(1.12)`, sombra), `body[data-screen="menu"] .map-bg` e `::after`, `@media (prefers-reduced-motion)`, regras de `.map-fx`, layout de HUD/toque. Ao extrair tokens, preserve o valor computado final que o teste espera (ou atualize o teste de forma explícita).
- **Ordem por migração:** rode `node test/smoke.js` a cada etapa (não só no fim); adicione asserts novos para o componente (ex.: presença de focus trap, `aria-*`, sprite) e remova os antigos só quando o markup antigo sumir.
- **Cache:** assets novos em `public/assets/ui/` exigem bump de versão/`?v=` quando referenciados por CSS/JS.

## 7. Checklist do rework (aprovado e executado na v1.7.0; menu revertido na v1.7.1)

- [x] Aprovação explícita da identidade mantida (Baloo 2 + Nunito, paleta) e do escopo "padronizar, não redesenhar". O mascote-bomba chegou a entrar no menu na v1.7.0, mas foi removido na v1.7.1.
- [ ] **Parcial:** tokens novos (`--sp-1..8`, `--shadow-*`, `--fs-*`, `--dur-fast/med/slow`, `--icon-*`) definidos num bloco final da `style.css` (`v1.7.0 — rework visual`), mas **sem `@layer tokens`/`@layer components`** — o CSS existente não foi envelopado em `@layer` e várias cores/raios/durações antigas continuam literais. Sem cor/duração/raio novo fora do bloco de tokens no que foi adicionado.
- [ ] **Parcial:** acabamento de `.modal-card` e `.menu-choice` e estados de foco aplicados; a lista completa de componentes do §4.3 (`badge`, `toast`, `switch`, `range`, `field` como classes únicas) **não** foi extraída — os ids/classes testados foram preservados.
- [x] Shell de modal único (`ModalShell` em `game.js`): focus trap (Tab/Shift+Tab em capture), Esc via `ESC_LAYERS`, retorno de foco ao abridor, clique no backdrop fecha `roomCfg`/`bot`/`audio`/`help`/`name` (`leaveModal` protegido), foco inicial preferido por modal. `#swapNotice`, `#overlay` e `#reqPanel` não são modais shell (ficam como estão).
- [x] Ícones críticos em `icons.svg` (24×24, `currentColor`); emojis só em conteúdo lúdico. Texto dos `.help-item` não foi alterado (asserts do smoke).
- [ ] **Parcial (revertido na v1.7.1):** `ui/menu/hero-banner.webp` e `ui/menu/mascot-bomb.webp` foram entregues na v1.7.0 (§4.6), mas **removidos na v1.7.1** com o retorno do menu clássico (`public/assets/ui/` tem só `icons.svg`; URLs antigas 404); **não** gerados retratos `ui/chars/*`, fundos `ui/modals/*` nem emblemas `ui/emblems/*`.
- [x] Migração incremental sem renomear ids/classes testados; `node test/smoke.js` verde; asserts estáticos e `?v=32` atualizados juntos na v1.7.0; versão 1.7.0 (na v1.7.1: `?v=33`, versão 1.7.1 e asserts do menu clássico, com as URLs antigas de banner/mascote conferidas como 404; na v1.8.0: `?v=34`, versão 1.8.0 e asserts do Raio da Arena Voltaica).
- [x] **Feito na v1.7.1:** menu clássico restaurado (hero + 2 cards, sem `.menu-art`/`.hero-mascot`/`mascotBob`/`@keyframes mascotBob` e sem `scripts/gen-ui-art.py`), mantendo tokens, `icons.svg`/`.icon`, `ModalShell` e `FxSprites`.
- [x] **Feito na v1.7.0:** revisão visual em desktop (800×535 e 1272×720; menu, Campos Gramados e Arena Voltaica em partida real) e em celular simulado (retrato 390×844 e paisagem 844×390; menu, modais, lobby e partida em Campos Gramados), com capturas de tela. `prefers-reduced-motion` coberto por CSS (regra global; na v1.7.0 também `animation: none` no mascote, removido na v1.7.1) e por `MapFx`/`drawAmbient` (pausa), com teste estático no smoke — não houve captura dedicada com a flag de mídia ativada. Na Arena Voltaica foram vistos in-game a gema (ociosa e em carga), a runa da marcação e as paredes de cristal após os pulsos (70,5–85,5 s), com 0 erros de console. (Esses elementos de gema/gema carregando/runas/cristais da Descarga da Gema foram substituídos na v1.8.0 pelo Raio da Arena Voltaica.)
- [x] **Feito na v1.8.0:** selo de eventos (`#eventBadge`/`#eventText`) **totalmente oculto na Arena Voltaica** (inclusive em `voltaic-gem`), sem “⛔ Arena em Ns”/“Arena fechada 5×5”/“💎”/contagem do raio; **Campos Gramados** mantém o selo com o fechamento em anéis; removidos do CSS `.event-badge.violet` e a animação `violetPulse` (o selo não tem mais tom `violet`); gema continua no cenário como pista visual (recarrega com `strikes.pending`, sem texto); novos elementos visuais do Raio, todos em canvas e brancos/prateados: marcação pulsante de 2 s (`boltMark` + fallback procedural), chegada do raio em 180 ms (`boltArrive`, 3 quadros) e explosão de raios em 440 ms (`boltBurst` na cruz em `TILE × 4` / `boltBurstSingle` no alvo único em `TILE × 1,4`, 8 quadros) desenhadas acima do tabuleiro, e auras procedurais (faíscas brancas orbitando no Supercharged; estrelas/faíscas prateadas no Shock; estrelas girando sobre a cabeça no Atordoamento). HUD/ajuda atualizados (`?v=34`, versão `v1.8.0`); asserts estáticos e in-game no smoke atualizados juntos.
