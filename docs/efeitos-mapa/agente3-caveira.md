# Agente 3 — Caveira do modo difícil (card de mapa)

Selo de **caveira em chamas** que indica que o mapa está em **modo difícil** no seletor de mapas (`#mapPickModal` → `#mapPickGrid .map-pick-opt.is-hard`). Fica no **canto superior esquerdo, dentro da moldura do card**, na mesma faixa do título — sem cobrir o nome centralizado nem o selo de verificado (canto superior direito).

## Arquivos desta entrega

| Arquivo | Papel |
|---|---|
| `public/assets/ui/skull-hard.svg` | Arte final da caveira (substitui a versão provisória; mesmo caminho). |
| `docs/efeitos-mapa/agente3-caveira.md` | Este documento: arte, markup, CSS pronto e instruções de integração. |

Nenhuma mudança em `public/index.html`, `src/client/*`, `public/game.js` ou `public/assets/ui/icons.svg` é necessária. O CSS final (seção 3) já está integrado em `public/style.css` pelo agente principal; este agente não editou `public/style.css`.

---

## 1. A arte — `public/assets/ui/skull-hard.svg`

- **Formato:** SVG inline autocontido, `viewBox="0 0 64 64"`, `width/height="64"`, sem dependências externas, sem fontes, sem `<style>` e sem filtros internos.
- **Desenho:** caveira chibi de frente, levemente inclinada no CSS (`rotate(-6deg)`), com:
  - cúpula larga em osso creme com brilho no alto à esquerda;
  - órbitas grandes e brilhantes em ameixa-escuro, com **brasinhas âmbar** e dois pontos de luz;
  - bochechas cor de pêssego, nariz em coraçãozinho invertido e sorriso com três dentinhos arredondados;
  - **topete de fogo âmbar** com miolo amarelo-claro, surgindo do topo do crânio;
  - duas **faíscas de quatro pontas** ladeando a chama.
- **Paleta:**
  - contorno: `#2a1714` (marrom quase preto, quente);
  - osso: `#fffdf6 → #ffefd3 → #f1c995`;
  - chama: `#ffe98a → #ffb52f → #ff7a1f`, miolo `#fff0a6`, faíscas `#ffcf52`;
  - órbitas: `#40243a → #190e20`, brasas `#ffb02e`, blush `#ff9b78`.
- **Leitura em tamanho pequeno:** traço de 3–3,2 px no viewBox (≈ 1,6–1,7 px a 34 px), órbitas com ~7 px de diâmetro e chama com ~9 px de largura a 34 px. O contorno escuro + osso claro garantem contraste tanto em miniaturas escuras (Arena Voltaica) quanto claras (Campos Gramados). O halo âmbar do CSS entra por baixo e ajuda o ícone a saltar de miniaturas coloridas.
- **Por que a span fica vazia:** o desenho é referenciado no CSS (`::before`), então o JS não precisa criar `<img>` nem SVG inline.

---

## 2. Markup — o que o JS deve criar

O JS atual **já está correto** (`appendMapPickFx()` em `src/client/14a-rede-salas.js`): a caveira é uma **span vazia** dentro de `.map-pick-fx`:

```html
<span class="map-pick-fx" aria-hidden="true">
  <span class="map-pick-fire"></span>
  <span class="map-pick-water"></span>
  <span class="map-pick-skull"></span>
</span>
```

Regras do markup:

- `.map-pick-skull` deve ficar **vazia**: nada de `<img>`, `<svg>`, `<use>`, texto ou `title`. O ícone vem de `::before`; o halo, de `::after`.
- O wrapper `.map-pick-fx` e as camadas `.map-pick-fire` / `.map-pick-water` são das entregas de fogo e água (sprites em `background-image`, quadro a quadro). A caveira não depende do formato delas, só de o wrapper continuar **neutro em empilhamento** (seção 4).
- Não é preciso `aria-label`/`role`: o wrapper `.map-pick-fx` já tem `aria-hidden="true"`. O significado “modo difícil” continua no texto de `#mapPickHint`.
- A caveira aparece **somente** quando o card (`button.map-opt.map-pick-opt`) tem a classe `.is-hard`:
  - durante o hold (`is-hard-hold`, ~600 ms) só o fogo cresce; ao completar, o JS adiciona `.is-hard` e a caveira dá o pop;
  - ao segurar de novo com `.is-hard`, o JS adiciona `.is-extinguishing` (água + brilho por ~900 ms) e só depois remove `.is-hard` e `.is-extinguishing`; o CSS abaixo acompanha esse fluxo e some com a caveira em 0,24 s;
  - adicionar `.is-hard` de novo (inclusive em card já renderizado) reinicia a animação de entrada automaticamente.
- Referência do asset no CSS:

```css
background: url('/assets/ui/skull-hard.svg') center / contain no-repeat;
```

(url absoluta a partir da raiz de `public/`, igual aos demais assets de UI — `assets/ui/icons.svg`, `assets/ui/fx/*` etc.)

---

## 3. CSS final — pronto para colar em `public/style.css`

O bloco abaixo **já está integrado ao `public/style.css` atual** (seção “MODO DIFÍCIL — caveira em chamas no canto superior esquerdo do card de mapa”, logo depois do bloco da água, por volta das linhas 9119–9230). Se for aplicar em outra cópia sem ele, cole **no lugar do bloco provisório da caveira** ou **depois dele** (instruções na seção 4). O bloco é autossuficiente: inclui estado oculto/visível, posicionamento, halo, animações de entrada/flutuação/pulso, saída junto com `.is-extinguishing`, ajustes mobile e `prefers-reduced-motion`.

```css
/* ==========================================================================
   MODO DIFÍCIL — caveira em chamas no canto superior esquerdo do card de mapa
   --------------------------------------------------------------------------
   Markup (já injetado pelo JS; a span deve ficar VAZIA, sem <img> nem SVG):
     <span class="map-pick-fx" aria-hidden="true">
       <span class="map-pick-fire"></span>
       <span class="map-pick-water"></span>
       <span class="map-pick-skull"></span>
     </span>
   O asset entra por ::before; ::after é só o halo âmbar. O conjunto aparece
   apenas quando o card tem .is-hard (e some junto com .is-extinguishing).
   ========================================================================== */
#mapPickGrid .map-pick-opt .map-pick-skull {
  position: absolute;
  top: 11px;
  left: 11px;
  z-index: 4;
  width: 34px;
  height: 34px;
  pointer-events: none;
  opacity: 0;
  transform: scale(0.55) rotate(-16deg);
  transform-origin: 50% 62%;
  transition: opacity 0.16s ease, transform 0.2s cubic-bezier(0.2, 0.9, 0.3, 1);
  /* Reset defensivo: permite colar depois do bloco provisório sem duplicar o ícone. */
  background: none;
  filter: none;
}
/* Ícone: asset SVG autocontido (caveira fofa em chamas âmbar). */
#mapPickGrid .map-pick-opt .map-pick-skull::before {
  content: "";
  position: absolute;
  inset: 0;
  background: url('/assets/ui/skull-hard.svg') center / contain no-repeat;
  filter: drop-shadow(0 3px 4px color-mix(in srgb, var(--th-surface-strong, #12183a) 86%, transparent));
  transform-origin: 50% 72%;
}
/* Halo âmbar atrás do ícone: dá contraste em miniaturas claras ou escuras. */
#mapPickGrid .map-pick-opt .map-pick-skull::after {
  content: "";
  position: absolute;
  inset: -6px -5px -4px;
  z-index: -1;
  border-radius: 50%;
  background: radial-gradient(
    closest-side,
    color-mix(in srgb, var(--th-accent, #ffb02e) 66%, transparent) 0%,
    color-mix(in srgb, var(--th-accent, #ffb02e) 24%, transparent) 56%,
    transparent 100%
  );
  opacity: 0.55;
  transition: opacity 0.16s ease;
}
/* Card em modo difícil: pop de entrada + flutuação/pulso contínuos e sutis. */
#mapPickGrid .map-pick-opt.is-hard .map-pick-skull {
  opacity: 1;
  transform: scale(1) rotate(-6deg);
  animation: mapPickSkullPop 0.44s cubic-bezier(0.2, 1.45, 0.4, 1) both;
}
#mapPickGrid .map-pick-opt.is-hard .map-pick-skull::before {
  animation: mapPickSkullSway 3.2s ease-in-out 0.44s infinite;
}
#mapPickGrid .map-pick-opt.is-hard .map-pick-skull::after {
  opacity: 0.7;
  animation: mapPickSkullGlow 2.8s ease-in-out 0.44s infinite;
}
@keyframes mapPickSkullPop {
  0% { opacity: 0; transform: scale(0.4) rotate(-22deg); }
  58% { opacity: 1; transform: scale(1.14) rotate(-1deg); }
  100% { opacity: 1; transform: scale(1) rotate(-6deg); }
}
@keyframes mapPickSkullSway {
  0%, 100% { transform: translateY(0) rotate(0deg); }
  50% { transform: translateY(-1.5px) rotate(2.2deg); }
}
@keyframes mapPickSkullGlow {
  0%, 100% { opacity: 0.5; transform: scale(0.92); }
  50% { opacity: 0.82; transform: scale(1.08); }
}
/* Saída junto com a água do .is-extinguishing (mantém o fluxo do JS atual). */
#mapPickGrid .map-pick-opt.is-extinguishing .map-pick-skull {
  animation: mapPickSkullOut 0.24s ease forwards;
}
#mapPickGrid .map-pick-opt.is-extinguishing .map-pick-skull::before,
#mapPickGrid .map-pick-opt.is-extinguishing .map-pick-skull::after {
  animation: none;
}
@keyframes mapPickSkullOut {
  from { opacity: 1; transform: scale(1) rotate(-6deg); }
  to { opacity: 0; transform: scale(0.45) rotate(-16deg); }
}
/* Mobile: card vira miniatura 16:9 no topo + nome embaixo; a caveira fica no
   canto superior esquerdo da miniatura, um pouco menor para arejar. */
@media (max-width: 900px), (orientation: landscape) and (max-height: 560px) and (max-width: 1024px) {
  #mapPickGrid .map-pick-opt .map-pick-skull {
    top: 8px;
    left: 8px;
    width: 30px;
    height: 30px;
  }
  #mapPickGrid .map-pick-opt .map-pick-skull::after {
    inset: -5px -4px -3px;
  }
}
/* Paisagem baixa (4 colunas, cards ~180 px): um tico menor. */
@media (orientation: landscape) and (max-height: 560px) and (max-width: 1024px) {
  #mapPickGrid .map-pick-opt .map-pick-skull {
    top: 7px;
    left: 7px;
    width: 28px;
    height: 28px;
  }
}
@media (prefers-reduced-motion: reduce) {
  #mapPickGrid .map-pick-opt .map-pick-skull,
  #mapPickGrid .map-pick-opt .map-pick-skull::before,
  #mapPickGrid .map-pick-opt .map-pick-skull::after {
    animation: none !important;
    transition: none !important;
  }
  #mapPickGrid .map-pick-opt.is-hard .map-pick-skull {
    opacity: 1;
    transform: scale(1) rotate(-6deg);
  }
  #mapPickGrid .map-pick-opt.is-hard .map-pick-skull::before { transform: none; }
  #mapPickGrid .map-pick-opt.is-hard .map-pick-skull::after { opacity: 0.6; transform: none; }
  #mapPickGrid .map-pick-opt.is-extinguishing .map-pick-skull { opacity: 0; }
}
```

### O que cada parte faz

- **Oculto por padrão:** `.map-pick-skull` nasce com `opacity: 0`, `scale(0.55)` e `rotate(-16deg)`. Sem `.is-hard`, fica invisível e sem capturar toque/clique (`pointer-events: none`).
- **Visível só com `.is-hard`:** opacity 1, `scale(1)`, `rotate(-6deg)`. A inclinação leve dá personalidade e combina com a chama.
- **Posição:** `position: absolute; top: 11px; left: 11px; z-index: 4` — dentro da moldura (a borda de 1,5 px do card soma ~12,5 px a partir da borda externa), no canto superior esquerdo.
- **`::before`:** recebe o SVG (`background: url('/assets/ui/skull-hard.svg') center / contain no-repeat`) e a sombra `drop-shadow` com tinta escura do tema (`--th-surface-strong`, fallback `#12183a`).
- **`::after`:** halo radial âmbar (`--th-accent`, fallback `#ffb02e`) atrás do ícone (`z-index: -1` dentro do contexto de empilhamento criado pelo `z-index: 4` da span). Não usa `background` na própria span para o halo não lavar a arte.
- **Entrada:** `mapPickSkullPop` (0,44 s) — cresce de 0,4 até 1,14 (overshoot), assenta em 1 e gira de -22° para -6°.
- **Movimento contínuo (opcional, bem sutil):** `mapPickSkullSway` no `::before` (flutua 1,5 px e gira ±2,2° em 3,2 s) e `mapPickSkullGlow` no `::after` (halo pulsa entre 0,5–0,82 de opacidade e 0,92–1,08 de escala em 2,8 s). Ambos começam 0,44 s depois, quando o pop termina.
- **Saída:** com `.is-extinguishing`, `mapPickSkullOut` (0,24 s) encolhe e some junto com a água; `::before`/`::after` param de animar.
- **`prefers-reduced-motion: reduce`:** tudo estático — sem pop, sem flutuação, sem pulso. Com `.is-hard` aparece parada em `scale(1) rotate(-6deg)`, halo em 0,6; sem `.is-hard`, oculta; em `.is-extinguishing`, some imediatamente (`opacity: 0`).

---

## 4. Como aplicar em `public/style.css`

No `public/style.css` atual o bloco da seção 3 **já está integrado** (seção “MODO DIFÍCIL — caveira em chamas no canto superior esquerdo do card de mapa”, logo depois do bloco da água, por volta das linhas 9119–9230) e o wrapper `.map-pick-fx` já é neutro. Em outra cópia/checkout sem esse bloco, há duas opções, ambas seguras:

1. **Substituir (recomendado, fica limpo):** troque o bloco provisório da caveira (`/* Caveira: símbolo do modo difícil no canto superior esquerdo... */` + regras `.map-pick-skull` + `@keyframes mapSkullPop`, `mapSkullBob`, `mapSkullOut`) pelo bloco da seção 3. **Mantenha** o restante da seção de modo difícil: `--hard-hold`, `.map-pick-fx` neutro, `.map-pick-fire`, `.map-pick-water`, brilho de `.is-hard` e o `@media (prefers-reduced-motion: reduce)` existente (ele cita `.map-pick-skull`, mas só desliga animação; continua compatível).
2. **Colar depois (sem mexer no provisório):** cole o bloco da seção 3 ao final da seção de modais ou no fim do arquivo. O seletor `#mapPickGrid .map-pick-opt .map-pick-skull` é mais específico que o provisório `#mapPickGrid .map-pick-skull`, o `background: none; filter: none;` limpa o ícone duplicado que ficaria na span, e os nomes de keyframes (`mapPickSkull*`) não colidem com os provisórios (`mapSkull*`).

### Requisito de empilhamento (importante)

O bloco do fogo/água deixa o wrapper **neutro em empilhamento**:

```css
#mapPickGrid .map-pick-fx {
  position: absolute;
  inset: 0;
  z-index: auto;          /* NÃO usar 1/2: criaria um contexto de empilhamento */
  border-radius: inherit;
  overflow: visible;      /* cada camada recorta a si mesma, se precisar */
  pointer-events: none;
}
```

No DOM o `.map-pick-fx` é inserido **depois** de `.map-opt-info` e **antes** do selo `.map-pick-verified` — mas, com `z-index: auto`, o wrapper **não** cria contexto de empilhamento: cada camada usa o próprio `z-index` no contexto do card.

| Camada | `z-index` | Posição / papel |
|---|---|---|
| `.map-opt-thumb` (miniatura) | automático | fundo do card |
| `.map-pick-fire` / `.map-pick-water` | `1` | recortam a si mesmas; ficam abaixo do texto |
| `.map-opt-info` (gradiente + nome/descrição) | `2` | texto sempre legível |
| `.map-pick-verified` (selo de verificado) | `3` | canto superior direito, sobre a borda externa |
| `.map-pick-skull` (caveira) | `4` | canto superior esquerdo, dentro da moldura |

Consequências práticas:

- A caveira (`z-index: 4`) fica **acima** do gradiente do `.map-opt-info` (`z-index: 2`) e do selo (`z-index: 3`) — e cada um fica no seu canto, sem sobreposição.
- **Não coloque `z-index` no `.map-pick-fx`** (nem `1`, nem `2`): qualquer valor diferente de `auto` cria um contexto de empilhamento e prende a caveira dentro dele. Com `2` (como no wrapper provisório antigo) o wrapper subiria acima do `.map-opt-info`; com `1` a caveira ficaria abaixo do info.
- Com `overflow: visible`, o halo âmbar (`::after`, `inset: -6px -5px -4px` no desktop; `-5px -4px -3px` no mobile) e o overshoot do pop (`scale(1.14)`) não são cortados. Mesmo que algum wrapper voltasse a ter `overflow: hidden`, tudo cabe dentro do raio do card: o ícone começa a 11 px (desktop), 8 px (mobile) ou 7 px (paisagem baixa) da borda interna e o halo vai, no mínimo, a ~2–3 px dela.
- O `border-radius: inherit` e o `inset: 0` do wrapper continuam úteis para as camadas de fogo/água que se recortam (`overflow: hidden; border-radius: inherit`).
- Durante `.is-extinguishing`, o CSS da água sobe `.map-opt-info` para `z-index: 3` e `.map-pick-verified` para `z-index: 4` (para o brilho não cobrir o texto). Não há conflito com a caveira: o selo fica no canto oposto ao dela e a caveira some em 0,24 s.

---

## 5. Posicionamento, medidas e mobile

| Contexto | `top` / `left` | Tamanho | `z-index` | Halo (`::after`) |
|---|---|---|---|---|
| Desktop (base, `> 900px`) | `11px` / `11px` | `34 × 34 px` | `4` | `inset: -6px -5px -4px` |
| Mobile / paisagem baixa (`≤ 900px` ou paisagem `≤ 1024×560`) | `8px` / `8px` | `30 × 30 px` | `4` | `inset: -5px -4px -3px` |
| Paisagem baixa (`orientation: landscape` e `max-height: 560px`, `≤ 1024px`) | `7px` / `7px` | `28 × 28 px` | `4` | herdado (`30px` → `::after` continua `-5/-4/-3`) |

- **Desktop:** o modal tem até 780 px; a grade de 2 colunas gera cards de ~358 × 201 px. O nome do mapa fica centralizado no topo e começa bem à direita do ícone (folga de ~60–70 px nos nomes atuais). O selo de verificado fica no canto oposto (`top: -9px; right: -9px; width/height: 28px; z-index: 3`, sobre a borda externa). O ícone fica **dentro** da moldura, alinhado à faixa do título.
- **Mobile (retrato, ≤ 600 px):** o card vira miniatura 16:9 no topo + nome alinhado à esquerda embaixo (`.map-opt-thumb` + `.map-opt-info` estático). A caveira continua absoluta em relação ao card e cai no canto superior esquerdo **da miniatura**; o nome agora está abaixo, então não há risco de sobreposição. Em card de ~150–170 px de largura, 30 px de ícone ocupam ~20% da largura e deixam o selo de verificado livre à direita.
- **Paisagem baixa:** a grade passa a 4 colunas (~180 px por card, miniatura ~100 px de altura). O ícone cai para 28 px a 7 px do canto para não competir com o selo nem com a chama da borda.
- **Rotação:** o `rotate(-6deg)` usa `transform-origin: 50% 62%`; o centro visual continua no mesmo ponto e a caixa girada (≈ 37 px) não encosta no nome nem no selo.
- **Tema:** o halo acompanha `--th-accent` e a sombra usa `--th-surface-strong`; a arte em si é âmbar fixa (como os demais ícones de UI), funcionando nos dois temas atuais (Arena Voltaica `#ffb02e` e Campos Gramados `#ffd166`).

---

## 6. Checklist de integração

- [ ] `public/assets/ui/skull-hard.svg` presente e servido em `/assets/ui/skull-hard.svg`.
- [ ] Bloco CSS da seção 3 aplicado (substituindo o provisório ou depois dele).
- [ ] `.map-pick-skull` continua **vazio** no DOM (sem `<img>`, `<svg>` ou texto).
- [ ] `.map-pick-fx` permanece **neutro em empilhamento** (`z-index: auto; overflow: visible`; nenhuma regra restante do wrapper com `z-index` numérico ou `overflow: hidden`) e a caveira usa `z-index: 4`.
- [ ] Abrir o seletor de mapas: cards sem `.is-hard` não mostram caveira; segurar um card por ~600 ms ativa `.is-hard` e a caveira surge no canto superior esquerdo com pop.
- [ ] Card ativo + `.is-hard`: nome centralizado no topo legível, selo de verificado no canto superior direito, caveira à esquerda — sem sobreposição.
- [ ] Segurar de novo: `.is-extinguishing` dispara água/brilho e a caveira some junto; após ~900 ms as classes são removidas.
- [ ] Trocar de mapa difícil para outro card: a caveira do anterior some (JS remove `.is-hard`) e a do novo aparece.
- [ ] Conferir em desktop (ex.: 1366×768 / 1920×1080), celular em retrato (ex.: 390×844) e paisagem baixa (ex.: 844×390).
- [ ] Emular `prefers-reduced-motion: reduce`: a caveira aparece estática (sem pop/flutuação/pulso) e some imediatamente ao desligar o modo difícil.
- [ ] Conferir que o servidor está servindo o SVG novo (sem cache antigo do navegador; se preciso, `Ctrl+F5`).

---

## 7. Validação feita neste agente

- Sem rodar `npm test`/build nem editar `public/style.css`, `public/index.html`, `src/client/*`, `public/game.js` ou `public/assets/ui/icons.svg` (conforme o escopo).
- A arte foi renderizada e conferida em navegador headless (Chrome) em tamanhos de 24 a 340 px, sobre fundos escuro, claro, laranja e verde, e em mockup do card com o CSS real do modal + o bloco da seção 3:
  - desktop 1280×860 (cards ~358×201 px, com e sem `.active`/`.is-hard`/selo);
  - retrato 390×844 em iframe (miniatura no topo + info embaixo);
  - paisagem baixa 844×390 em iframe (4 colunas).
- Também foi conferido via CDP (Chrome headless) o comportamento das classes: pop com overshoot e assentamento em `rotate(-6deg)`, flutuação/pulso após 0,44 s, saída em `.is-extinguishing`, e estado estático com `prefers-reduced-motion: reduce` (animações `none`, opacidade 1 com `.is-hard`, opacidade 0 em `.is-extinguishing`).
- Revisão final (wrapper neutro): o conjunto foi conferido de novo com o `public/style.css` real do working tree (wrapper neutro + bloco de fogo/água + bloco da seção 3 já integrado), servido por HTTP local com o SVG real em `/assets/ui/skull-hard.svg` (HTTP 200, `image/svg+xml`) e o markup de fogo/água gerado pelas funções atuais do JS:
  - desktop 1280×860 (cards 358×201 px): caveira 34×34 em `11px/11px`, `z-index: 4`; wrapper `z-index: auto; overflow: visible`; info `2`, selo `3`, fogo/água `1`; `::before` com `mapPickSkullSway` e `::after` com `mapPickSkullGlow` (0,44 s de atraso);
  - retrato 390×844: caveira 30×30 em `8px/8px` com halo `-5px -4px -3px`; paisagem 844×390: 28×28 em `7px/7px`;
  - `.is-extinguishing`: `mapPickSkullOut` 0,24 s, `::before`/`::after` com `animation: none`, opacidade final 0, água visível e info/selo em `3`/`4` sem conflito;
  - `prefers-reduced-motion: reduce`: animações `none`, transições `0s`, caveira estática em `rotate(-6deg)` com `.is-hard`, oculta sem `.is-hard` e `opacity: 0` em `.is-extinguishing`.
- O teste in-game real (partida, segurar card, confirmar mapa difícil, etc.) fica para a integração/validação final pelo agente principal.
