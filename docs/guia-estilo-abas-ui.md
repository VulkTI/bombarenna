# Guia de estilo — abas, chips e seletores da UI do Bombarena

**Para quem é este arquivo:** para a IA (ou pessoa) que está refazendo a UI do jogo e precisa aplicar, nas áreas que faltam, o **mesmo estilo de abas/seletores** já usado no menu, na Ajuda (wiki), no Perfil, no Criar Sala (v4) e em Novidades.

**Regra de ouro:** não invente uma linguagem nova. Reaproveite os padrões deste guia e as classes existentes em `public/style.css` como referência viva. O objetivo é que qualquer área nova pareça ter sido desenhada pela mesma mão.

**Escopo desta fase:** apenas **widescreen e ultrawide** (ex.: 1920×1080, 1366×768, 2560×1080, 3440×1440). Mobile (retrato e paisagem) está fora por enquanto — não ajuste nem quebre o que já existe para mobile; apenas não desenhe a nova área pensando nele.

**Versão de referência:** V1.9.1 (última sincronização deste guia com `public/style.css`).

---

## 1. Tokens e identidade (sempre usar, nunca hardcodar cor solta)

Definidos em `:root` no topo de `public/style.css`:

| Papel | Token / valor |
|---|---|
| Fundo base | `--bg: #0a0d1a` |
| Painel | `--panel: rgba(20, 26, 54, 0.82)` |
| Borda de painel | `--panel-border: rgba(255, 255, 255, 0.09)` |
| Texto | `--text: #eef1ff` |
| Texto secundário | `--muted: #9aa4c9` |
| Destaque (seleção/principal) | `--accent: #ffb020`, `--accent-deep: #ff8a1f` |
| Semânticas | `--green: #4ee07a`, `--red: #ff5d6c`, `--blue: #4aa8ff` |
| Título / números | `--font-title` (Baloo 2, 700–800) |
| Texto / rótulos | `--font-body` (Nunito, 600–900) |
| Raios | `--r-sm: 10px`, `--r-md: 14px`, `--r-lg: 16px`, `--r-xl: 20px`, `--r-pill: 999px`, `--r-round: 50%` |
| Durações | `--dur-80` a `--dur-250` (0,08–0,25 s), `--ease: ease` |
| z-index | `--z-*` (nunca usar número cru) |

**Acento por contexto** (as abas herdam a cor do lugar onde vivem):
- **Menu / base:** âmbar `--accent` (`#ffb020`).
- **Lobby, Perfil, Ajuda, Criar Sala, configs:** tema do mapa ativo `--th-*` (`--th-accent`, `--th-accent-strong`, `--th-accent-text`, `--th-accent-soft`, `--th-border`, `--th-border-strong`, `--th-surface`, `--th-surface2`, `--th-text`, `--th-text-muted`, `--th-success`, `--th-danger`). A wiki espelha esses tokens como `--wk-*`.
- **Novidades:** tema da versão selecionada `--u-a`, `--u-a2`, `--u-bg1`, `--u-bg2`, `--u-ink`; cada aba de versão tem o próprio acento (`--item-a`) e tinta (`--item-ink`).

**Assinatura visual comum**
- Superfície escura azul-marinho translúcida, borda fina (1–1,5 px, branca a ~8–12% de opacidade) e cantos generosos (14–24 px, ou pílula).
- Camada de "vidro": gradiente claro no topo (`inset 0 1px 0 rgba(255,255,255,…)`) + sombra escura suave.
- Estado ativo **sempre** combina: fundo tingido com a cor de destaque + borda na cor + brilho/halo (`box-shadow` com a cor) + texto branco.
- Ícone sempre dentro de um **chip** arredondado (quadrado 30–36 px, raio 10–12 px, ou círculo). Quando ativo, o chip é preenchido com gradiente âmbar/acento e o ícone vira tinta escura (`--th-accent-text` / `--ink` / `#101425` / `#2c1602`).
- Rótulos de grupo em caixa-alta, fonte de título, `letter-spacing` 0,12–0,18em, cor apagada.
- Verde = público/normal, âmbar = código/seleção padrão, vermelho = privado/difícil. Use cor semântica só onde a opção realmente significa algo; o resto é âmbar.

---

## 2. As quatro famílias de abas

Escolha a família pela função. Não misture duas famílias no mesmo grupo.

### Família A — Aba vertical de navegação (rail)

**Para quê:** trocar de tela/seção/versão num painel lateral (navegação principal, índice da Ajuda, linha do tempo de Novidades).

**Anatomia:** botão de largura total, ícone em chip + rótulo em negrito; empilhados com 3–7 px de intervalo.

**Especificação (receita):**
- Altura mínima 40–48 px, raio 14 px, borda 1,5 px **transparente** em repouso, fundo transparente, texto `#c6cee9`, `font-weight: 800`, alinhado à esquerda.
- Chip do ícone: 30–36 px, raio 10 px, fundo branco 7%, borda branca 9%, ícone 16–18 px em cinza-azulado.
- Hover: fundo `rgba(255,255,255,.06)`, texto `#fff`, chip sobe para 12%.
- Ativo:
  - fundo em degradê quente (ex.: `linear-gradient(180deg, rgba(68,42,16,.84), rgba(28,18,14,.8))`) ou `gradiente accent-soft + surface2`;
  - borda na cor de destaque (âmbar ou `--th-border-strong`/acento);
  - texto `#fff`;
  - halo: `0 12px 28px -14px <acento>`, `inset 0 1px 0 rgba(255,220,160,.22)`;
  - **barrinha lateral de 4 px** à esquerda (degradê `#ffe08a → #ff9a1f` ou `--wk-accent-strong`), com `box-shadow` de brilho; no rail do menu ela fica em `left: -10px`, centralizada verticalmente com 48% de altura;
  - chip do ícone preenchido com gradiente (`#ffcf5a → #ff9a1f` ou `#ffe08a → accent → accent-strong`), borda clara, ícone em tinta escura, brilho.
- Pressionado: `translateY(1px)`.
- Foco: `outline: 2px solid <acento>` com `outline-offset: 2px` (fora) ou `-2px` (dentro, no índice da wiki).

**Sub-links** (dentro de uma aba-mãe, como personagens/arenas na Ajuda):
- Botão menor, raio 10 px, 0,85 rem, peso 700, texto apagado, sem borda; miniatura de 24 px (mapa: 26×18 px, `object-fit: cover`) num chip de 7 px de raio.
- Hover: branco 5,5%.
- Item atual: fundo `accent-soft`, texto na cor de destaque, peso 800.

**Onde já existe (copiar como base):**
- Menu principal: `.rail-btn`, `.rail-ico`, `.rail-txt` (`public/style.css` ~5172; HTML em `#menuRail`).
- Ajuda: `.wiki-nav-link`, `.wiki-tab-ico`, `.wiki-nav-sub` (~3779–3870; HTML `#helpModal` → `.wiki-nav`).
- Novidades: `.upd-item` (~7119–7207) — mesma anatomia, porém com fundo escuro, mini-banner da versão como arte de fundo (degradê preto→transparente + `url(banner)`), barra de 3 px, e acento próprio de cada versão (`--item-a`).

### Família B — Aba-pílula / chip seletor

**Para quê:** escolher um item entre poucos (2–5), em linha, dentro de uma seção (ex.: escolher personagem/arena na Ajuda).

**Especificação:**
- Pílula (`border-radius: 999px`), altura mínima 42 px, `padding: 5px 15px 5px 6px`, borda 1,5 px `--wk-border`, fundo branco 4%, texto apagado, 0,9 rem / 800.
- Ícone à esquerda num chip **circular** de 30 px (fundo branco 8%, borda branca 10%) com imagem de 24 px (personagem `contain`; mapa `cover`).
- Hover: fundo branco 8%, borda branca 22%, texto claro.
- Ativo: mesmo gradiente do estado ativo da Família A (`accent-soft` + `surface2`), borda forte, texto claro, halo `0 10px 22px -14px <acento>`, chip com fundo `accent-soft` e borda forte.
- Pressionado: `translateY(1px)`. Foco: `outline: 2px solid <acento>; outline-offset: 2px`.
- `role="group"` + `aria-label` no contêiner; `aria-pressed="true/false"` em cada botão.

**Onde já existe:** `.wiki-chartabs` / `.wiki-chartab` / `.wiki-chip-ico` (~4047–4087; HTML nas seções Personagens e Arenas da Ajuda).

### Família C — Cartão-opção (seleção única em grade)

**Para quê:** escolher uma configuração com título + descrição curta e peso visual maior (visibilidade da sala, dificuldade, mapa, bots, avatar). É a família mais "rica"; existem duas variações:

#### C1. Cartão compacto (padrão em grades de configuração)

- Grade: 2–4 colunas conforme a largura do modal (`gap: 9px`).
- Cartão: raio 15 px, borda 1,5 px branca 9%, fundo branco 3,5%, `padding: 12px 12px 11px`, alinhado à esquerda; título 0,94 rem / 800; descrição 0,74 rem / 600 cinza-azulada (`#8e98c0`); ícone/emoji opcional no topo.
- Hover: fundo branco 7%, `translateY(-1px)`.
- Ativo: borda e fundo tingidos pela **cor semântica da opção** (verde/âmbar/vermelho com 10–14% de fundo) + `box-shadow: 0 0 0 3px <cor 10–14%>` + brilho interno.
- **Cartão com miniatura** (mapa): layout em linha, raio 16 px, `padding: 9px`, miniatura 144×81 px com raio 11 px, título em Baloo 2 1,12 rem, descrição 0,78 rem; à direita um **check circular de 28 px** na cor de destaque que aparece com `opacity 0 → 1` e `scale(.7 → 1)` em 0,15 s. Ativo usa `--th-accent` + `--th-accent-soft` + anel de 3 px. Variante bloqueada: miniatura ofuscada, cadeado, tag "Em breve" e cursor `not-allowed`.
- **Cartão com arte** (bots): `--bot-c` por nível (`medium: #ffb020`, `hard: #ff5d6c`, fácil com a cor padrão), arte de 84 px que cresce/rotaciona no hover, nome, descrição e uma pílula de CTA que se enche com `--bot-c` e texto escuro quando ativo.
- **Avatar**: grade de 4 colunas, cartão quadrado (`aspect-ratio: 1`, raio 20 px, borda 2 px, `padding: 7px`) com disco circular da foto; ativo = borda `--th-accent`, fundo em gradiente + `0 0 0 4px accent-soft`, e um **selo de check de 26 px** no canto superior direito (fora do cartão) com gradiente âmbar, borda escura de 2 px e entrada em escala.

#### C2. Cartão-pôster (Criar Sala v4 — visibilidade)

- Grade de 3 colunas iguais (`gap: 14px`), cada cartão com `min-height: 236px`, raio 24 px, borda 2 px, `padding: 22px 16px 18px`, conteúdo centralizado em coluna, fundo em `radial-gradient` tingido pela cor da opção + `linear-gradient` escuro.
- Cor por opção via `--vis-c`: público = `--th-success`, código = `--th-accent`, privado = `--th-danger`.
- Topo: barra de acento de 3 px centralizada que cresce de 0 para 56% da largura quando ativo (`transition: width .22s`).
- Medalhão do ícone: círculo de 68 px, fundo radial com `--vis-c` (32% → 8%), borda 50% `--vis-c`, ícone de 32 px na cor, anel externo de 5 px a 8%.
- Nome em Baloo 2 1,36 rem; descrição 0,82 rem, `max-width: 24ch`.
- Marcador de seleção: **dial circular de 32 px** centralizado na base (borda 46% `--vis-c` + fundo escuro 40%); quando ativo, preenche com `--vis-c` e o check interno aparece com `scale(.4 → 1)` e mola (`cubic-bezier(.2,1.5,.4,1)`).
- Hover (não ativo): `translateY(-6px)`, borda 52% `--vis-c`, brilho radial no topo, dial cresce 1,08 e medalhão cresce 1,07 com rotação de -3°.
- Ativo: `translateY(-6px)`, borda `--vis-c`, fundo radial 26% + linear 14%, sombra `0 26px 44px -24px var(--vis-c)`, anel de 3 px a 15%; medalhão preenchido com `--vis-c` e ícone escuro; dial preenchido e check visível.
- Pressionado: `translateY(-2px) scale(.985)`. Foco: `outline: 2px solid var(--vis-c); outline-offset: 3px`.
- Entrada em cascata: `createFadeUp` 0,34 s com atraso de 0,05 s por cartão.

**Onde já existe:** `.vis-opt`/`.diff-opt` (~1697–1764), `.map-opt` (~1431–1535), `.bot-pick` (~3247–3324), `.pic-opt`/`.pic-check` (~3501–3554) e o bloco v4 `.room-cfg-card.is-create` (~6470–6913). HTML: `#roomCfgVis`, `#roomCfgDiff`, `#roomCfgMap`, `#botPicks`, `#avatarPics`.

### Família D — Aba de versão temática (Novidades)

É uma variação da Família A só para o histórico de atualizações: rail escuro com mini-banner de cada versão ao fundo, versão + selo "NOVA" (só na mais recente) + data + título do primeiro item, e cor de destaque vinda do tema da própria versão. O restante do modal (fundo, padrão, pílulas, rodapé, cartões) muda junto para a paleta da versão selecionada. Detalhes em `public/style.css` (~6915–7788) e `src/client/07-interface.js` (`UPDATE_THEMES`, `buildUpdatesRail`, `renderUpdateScreen`, `selectUpdate`).

---

## 3. Como escolher a família

| Situação | Família | Exemplo |
|---|---|---|
| Navegação lateral entre telas, seções ou versões | A | rail do menu, índice da Ajuda, linha do tempo |
| Sub-navegação dentro de uma aba-mãe | A (sub-link) | personagens/arenas dentro de "Personagens"/"Arenas" |
| Escolher 1 entre 2–5 itens pequenos, em linha | B | pílulas de personagem/arena na Ajuda |
| Escolher 1 entre 2–4 opções com descrição, em grade | C1 | visibilidade, dificuldade, mapa, bots, avatar |
| Escolha principal de um modal, com forte apelo visual | C2 (pôster) | visibilidade no Criar Sala v4 |
| Trocar de atualização no histórico | D | Novidades |

Se a área nova tiver **abas de verdade** (trocar o conteúdo de um painel), use A (vertical) ou B (pílulas). Se for um **formulário de escolha única**, use C1. Evite inventar abas horizontais com sublinhado à moda antiga: o padrão do jogo é chip/pílula/cartão.

---

## 4. Estados e microinterações (obrigatório em toda aba/seletor)

- **Repouso:** discreto, escuro, texto apagado.
- **Hover:** clareia o fundo (branco 6–8%), borda ganha vida; em cartões, `translateY(-1px)` a `-6px`; miniaturas/artes podem crescer 5–7%.
- **Pressionado:** afunda 1 px (`translateY(1px)`) ou `scale(.97–.99)`.
- **Ativo/selecionado:** conforme a família; sempre com cor + borda + brilho + texto claro + check/selo quando fizer sentido.
- **Foco de teclado:** `:focus-visible` com contorno de 2 px na cor de destaque (offset 2–3 px para fora ou -1/-2 px para dentro). Nunca remover sem substituto.
- **Desabilitado/bloqueado:** opacidade reduzida (0,34–0,5), cursor `default`/`not-allowed`, sem hover; se for bloqueio real (mapa fechado), mostrar cadeado + rótulo.
- **Transições:** 0,12–0,2 s `ease` para cor/fundo/borda; transform com `cubic-bezier(.2,.9,.3,1)`; selo de check com mola curta (`cubic-bezier(.2,1.5,.4,1)`). Respeitar `prefers-reduced-motion: reduce` desligando animações.
- **Entrada:** cartões podem entrar com fade + subida de ~12 px em cascata curta; nunca animações longas (>0,4 s).

---

## 5. Acessibilidade e teclado

- Use `<button type="button">` de verdade; nunca `<div onclick>`. O rótulo visível já serve de nome acessível; quando o botão for só ícone, adicione `aria-label`.
- Contêiner do grupo: `role="group"` + `aria-label="..."` (como em `#roomCfgVis`, `#roomCfgDiff`, `#roomCfgMap`, `#botPicks`, `.wiki-chartabs`, `.pic-grid`).
- Estado selecionado no DOM, não só no CSS:
  - abas de navegação: classe `is-active` + `aria-current="page"` (ou `"true"` quando não for página);
  - seletores/opções: classe `is-active`/`active` + `aria-pressed="true"`/`"false"` (ou `aria-checked` se usar `role="radio"`).
- **Roving tabindex** em listas de abas verticais: só a aba ativa tem `tabindex="0"`, as demais `-1`; setas ↑/↓ (e Home/End) mudam a seleção e movem o foco (modelo do rail de Novidades, `initUpdatesUi`).
- Em modais: foco preso via `ModalShell`, foco inicial declarado em `INITIAL` (`src/client/25-teclado-modais.js`), fechamento por Esc via `ESC_LAYERS`, clique no backdrop e botão X; o foco volta ao elemento que abriu.
- Conteúdo dinâmico (nomes, descrições, itens) entra por `textContent`/`createTextNode`/`createElement` — nunca `innerHTML` com dados.
- Não dependa só de cor: o estado ativo também tem borda/barrinha/check/posição.

---

## 6. Passo a passo para aplicar nas áreas restantes

1. **Identifique a função** da área (navegação lateral, escolha rápida em linha ou escolha única em grade) e escolha a família na tabela da seção 3.
2. **Localize o exemplo mais próximo** no `public/style.css` e copie a receita, trocando apenas o token de acento pelo contexto (`--th-*`, `--wk-*`, `--u-*` ou `--accent`).
3. **Estruture o HTML** com botões reais, `type="button"`, `role="group"`/`aria-label` e o estado inicial marcado (classe + atributo aria). Se o grupo troca conteúdo, lembre-se do painel correspondente e do vínculo `aria-controls`/`id`.
4. **CSS:** use os tokens (`--r-*`, `--dur-*`, `--th-*`), raio e borda da família, chip de ícone, hover, ativo, pressionado, foco visível, desabilitado e `prefers-reduced-motion`. Não use `z-index` numérico nem cores fora da paleta.
5. **JS:** alterne classe + atributo aria juntos; se for rail vertical, implemente roving tabindex + setas/Home/End; se abrir modal, registre o foco inicial e a camada de Esc; se trocar conteúdo, renderize via DOM segura.
6. **Cache-busting:** ao mudar CSS/JS, suba o `?v=` correspondente em `public/index.html` (`style.css`, `game.js`) e ajuste os asserts de versão em `test/smoke.js`. `public/game.js` é gerado: rode `node scripts/build-client.js` (nunca edite à mão).
7. **Verifique in-game** no servidor real (`node server.js`, porta 3000) em **1920×1080** e pelo menos um **ultrawide** (2560×1080 ou 3440×1440), além de 1366×768 se possível: abra todas as opções/abas, passe o mouse, use teclado (Tab/setas/Enter/Espaço/Esc), confira foco, contraste, corte de texto, sobreposição e 0 erros no console. Rode `node test/smoke.js` e registre só falhas de baseline.

---

## 7. Checklist antes de entregar

- [ ] A área usa uma das famílias (A, B, C1, C2 ou D) e parece irmã das existentes.
- [ ] Cores, raios, fontes e durações vêm dos tokens do contexto.
- [ ] Ícone em chip arredondado; estado ativo com cor + borda + brilho + barrinha/check.
- [ ] Hover, pressionado, foco visível e desabilitado implementados.
- [ ] `type="button"`, `role="group"`/`aria-label`, `aria-current`/`aria-pressed` coerentes com a classe.
- [ ] Teclado funcionando (Tab; setas/Home/End onde for lista de abas).
- [ ] Sem `innerHTML` com dados dinâmicos; sem números crus de `z-index`.
- [ ] Widescreen e ultrawide verificados in-game; mobile não foi quebrado (e não é foco).
- [ ] Build do cliente em dia e smoke executado.

---

## 8. Mapa rápido das referências no código

| Padrão | Seletores principais | Onde ver |
|---|---|---|
| Rail do menu | `.menu-rail`, `.rail-btn`, `.rail-ico` | `public/style.css` ~5172; `public/index.html` `#menuRail` |
| Abas da Ajuda | `.wiki-nav`, `.wiki-nav-link`, `.wiki-tab-ico`, `.wiki-nav-sub` | `public/style.css` ~3756–3879; `#helpModal` |
| Pílulas da Ajuda | `.wiki-chartabs`, `.wiki-chartab`, `.wiki-chip-ico` | `public/style.css` ~4046–4087 |
| Cartões de configuração | `.vis-opt`, `.diff-opt`, `.map-opt`, `.bot-pick`, `.pic-opt` | `public/style.css` ~1431–1764, ~3247–3324, ~3501–3554 |
| Criar Sala v4 (pôsteres) | `.room-cfg-card.is-create .vis-opt`, `.vis-ico`, `.vis-check` | `public/style.css` ~6470–6913 |
| Novidades (abas temáticas) | `.upd-rail`, `.upd-item`, `.upd-item-art`, `.upd-toc-item` | `public/style.css` ~6915–7788; `src/client/07-interface.js` |
| Tokens globais | `:root` (`--r-*`, `--dur-*`, `--accent`, `--font-*`) | `public/style.css` linhas 9–52 |
| Tema por mapa | `--th-*` (aplicado em runtime) | `public/style.css` (linhas 65–72) e `applyMapTheme` em `src/client/04-tema.js` |
