# Efeito 2 — Água apagando o fogo + brilho final (sprite sheet quadro a quadro)

Refeito como **animação quadro a quadro de verdade**: 12 quadros desenhados um a um em Canvas 2D, exportados numa única tira PNG horizontal com transparência e tocados por `steps()` no CSS. Não há SVG único nem tween de forma.

| Arquivo | Papel |
| --- | --- |
| `public/assets/ui/fx/water-extinguish-sheet.png` | Sprite sheet horizontal **4800×225 px**, PNG RGBA 8-bit, fundo transparente, 12 quadros de 400×225 px. |
| `docs/efeitos-mapa/agente2-agua.gen.html` | Gerador determinístico dos 12 quadros (Canvas 2D, sem bibliotecas). Abra/renderize para regenerar o PNG. |
| `docs/efeitos-mapa/agente2-agua.md` | Este contrato + CSS pronto para colar. |

Nenhum outro arquivo do projeto foi alterado.

---

## 1. Contrato de animação e integração

### Números exatos

| Item | Valor |
| --- | --- |
| Quadros | **12** (índices 0–11) |
| Dimensão de cada quadro | **400×225 px** (16:9) |
| Dimensão do sheet | **4800×225 px** (horizontal, RGBA, transparente) |
| Duração por quadro | **75 ms** |
| Taxa | **13,33 fps** (12 ÷ 0,9 s) |
| Duração total | **900 ms** |
| Timeout JS | **`MAP_HARD_OFF_MS = 900`** |
| CSS | `animation: mapPickWaterFrames 0.9s steps(12, end) both` + `translateX(0 → -100%)` na tira de largura `1200%` |

A tira tem `width: 1200%` (12× a largura do card) e `aspect-ratio: 4800 / 225`. O `translateX` percentual é relativo à própria tira: em `steps(12, end)`, cada passo de `1/12` desloca exatamente **uma largura do card** (um quadro). Em `t = 900 ms` o passo chega a `100%` e a tira sai inteira do recorte (`overflow: hidden`), ficando transparente; `animation-fill-mode: both` mantém esse estado vazio até o JS remover a classe.

### Storyboard (o que muda em cada quadro)

| Quadro | Janela | Conteúdo desenhado |
| --- | --- | --- |
| F0 | 0–75 ms | Jatos entram pela esquerda (subindo para o topo) e pela direita (descendo para a base): cristas em gancho, espuma, primeiras gotas com rastro. |
| F1 | 75–150 ms | Frentes avançam pelo topo e pela base; cristas mudam de posição, gotas e respingos saltam à frente. |
| F2 | 150–225 ms | Quase todo o perímetro cercado; gotas invadem o interior, arcos e espuma mudam de forma. |
| F3 | 225–300 ms | **Pico da água:** anel d'água completo ao redor do perímetro interno, com cristas nos cantos, espuma e gotas grandes voando para o centro. |
| F4 | 300–375 ms | Anel se rompe em quatro trechos com cristas; coroas de respingo nos vãos; gotas cruzando o centro; primeiros fiapos de vapor. |
| F5 | 375–450 ms | Água recua para os cantos e para uma marola na base; 3 nuvens de vapor sobem; gotas caem. |
| F6 | 450–525 ms | Vapor domina (5 nuvens); últimas marolas nos topos/base e 5 gotas. |
| F7 | 525–600 ms | Vapores afinam; surge a primeira fagulha dourada no centro com pontinhos. |
| F8 | 600–675 ms | Clarão cresce, raios cardeais e estrela central de 4 pontas; estrelinhas menores ao redor. |
| F9 | 675–750 ms | **Explosão de brilho:** halo dourado, estrela central de 8 pontas sobre estrela de 4 pontas, 12 estrelas ao redor e poeira de fagulhas. |
| F10 | 750–825 ms | Estrelas se espalham para as bordas, clarão cede, estrela central encolhe. |
| F11 | 825–900 ms | Últimas estrelinhas e fagulhas quase apagadas (frame quase todo transparente). Em 900 ms a tira sai do recorte. |

O fogo (`map-pick-fire`, agente 1) apaga em paralelo nos primeiros ~300 ms. Este bloco não define regras de fogo.

### Markup e camadas (fixos, já previstos)

```html
<span class="map-pick-fx" aria-hidden="true">
  <span class="map-pick-fire">
    <span class="map-pick-fire-spread"></span>
    <span class="map-pick-fire-static"></span>
  </span>
  <span class="map-pick-water"><span class="map-pick-water-frames"></span></span>
  <span class="map-pick-skull"></span>
</span>
```

- **Gatilho:** adicionar `.is-extinguishing` ao card que já está `.is-hard` (mantendo `.is-hard`). As animações nascem nesse momento; `.map-pick-water-frames` é invisível (`opacity: 0; visibility: hidden`) fora de `.is-extinguishing`.
- **Camadas:** `.map-pick-fx` continua neutro (`z-index: auto; overflow: visible`); fogo `z-index: 1`; água `z-index: 1`, depois do fogo no DOM (fica acima); info `z-index: 2` em repouso e **`3` durante `.is-extinguishing`**; selo `3` em repouso e **`4` durante `.is-extinguishing`**; caveira segue com o agente 1.
- **Recorte:** `.map-pick-water` ocupa `inset: 0` com `border-radius: inherit; overflow: hidden; pointer-events: none`. A tira interna tem `aspect-ratio: 4800 / 225` e fica ancorada no topo: no desktop (card 16:9) cobre o card inteiro; no mobile (card em coluna, com nome embaixo) cobre exatamente a miniatura 16:9, sem esticar a arte nem invadir o nome.
- **Cliques:** água e tira têm `pointer-events: none`; nada bloqueia o card nem os botões do modal. O selo e o texto continuam legíveis por cima da água (`z-index` 3/4 durante a extinção).
- **Fim:** com 900 ms o CSS já está na tira vazia. O JS remove `.is-extinguishing` e `.is-hard` (e `--hard-hold` inline). Se o timeout atrasar alguns ms, o card continua visualmente limpo porque `both` segura o `translateX(-100%)`.
- **Retrigger:** remova `.is-extinguishing`, force reflow (`void card.offsetWidth`) e adicione de novo; o fluxo normal de ligar/desligar não precisa disso.
- **`prefers-reduced-motion: reduce`:** a tira de sprite é escondida (`display: none; animation: none`) e `.map-pick-water` mostra um véu azul calmo que acende e apaga em 900 ms (`mapPickWaterCalm`), sem movimento. O timeout JS continua 900 ms.

---

## 2. CSS final (colar em `public/style.css`)

Substitui qualquer bloco provisório de `.map-pick-water` / `.map-pick-water::before` / `.map-pick-water::after`. Pode ficar depois das regras de `.map-pick-fx` / fogo do agente 1.

```css
/* ==========================================================================
   Efeito 2 — Desligar modo difícil: água quadro a quadro + brilho final
   Sprite sheet: /assets/ui/fx/water-extinguish-sheet.png
   12 quadros de 400x225 (4800x225), 75 ms cada = 900 ms (13,33 fps).
   Gatilho: .map-pick-opt.is-hard.is-extinguishing (mantém .is-hard até 900 ms).
   ========================================================================== */

/* Texto e selo acima da camada de efeitos durante a extinção. */
#mapPickGrid .map-pick-opt.is-extinguishing .map-opt-info { z-index: 3; }
#mapPickGrid .map-pick-opt.is-extinguishing .map-pick-verified { z-index: 4; }

/* Camada de água: recorta a tira de quadros no card (e na miniatura 16:9). */
#mapPickGrid .map-pick-opt .map-pick-water {
  position: absolute;
  inset: 0;
  z-index: 1; /* depois do fogo no DOM: água acima do fogo */
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
}

/* Tira horizontal com os 12 quadros. width 1200% = 12 larguras do card;
   aspect-ratio 4800/225 mantém cada quadro em 16:9 (altura = 56,25% da
   largura do card = altura da miniatura, inclusive no layout mobile). */
#mapPickGrid .map-pick-opt .map-pick-water-frames {
  position: absolute;
  top: 0;
  left: 0;
  width: 1200%;
  height: auto;
  aspect-ratio: 4800 / 225;
  background: url('/assets/ui/fx/water-extinguish-sheet.png') 0 0 / 100% 100% no-repeat;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transform: translate3d(0, 0, 0);
}

/* Visível só durante a extinção. steps(12, end): 12 quadros de 75 ms;
   no fim (900 ms) translateX(-100%) tira a tira do recorte = transparente;
   fill-mode both segura esse estado até o JS remover a classe. */
#mapPickGrid .map-pick-opt.is-extinguishing .map-pick-water-frames {
  opacity: 1;
  visibility: visible;
  animation: mapPickWaterFrames 0.9s steps(12, end) both;
  will-change: transform;
}

@keyframes mapPickWaterFrames {
  from { transform: translate3d(0, 0, 0); }
  to { transform: translate3d(-100%, 0, 0); }
}

/* Fallback acessível: sem sprite em movimento; véu azul calmo de 900 ms. */
@media (prefers-reduced-motion: reduce) {
  #mapPickGrid .map-pick-opt.is-extinguishing .map-pick-water {
    background: linear-gradient(180deg, rgba(124, 216, 255, 0.34), rgba(34, 134, 255, 0.22));
    box-shadow: inset 0 0 0 1.5px rgba(180, 235, 255, 0.4);
    animation: mapPickWaterCalm 0.9s ease-in-out both;
  }
  #mapPickGrid .map-pick-opt.is-extinguishing .map-pick-water-frames {
    display: none;
    animation: none;
  }
}

@keyframes mapPickWaterCalm {
  0%, 100% { opacity: 0; }
  22%, 64% { opacity: 1; }
}
```

### Checagem rápida do comportamento de `steps(12, end)`

Em um card de 360 px, a tira mede 4320 px (12 × 360). Com atraso negativo e animação pausada, o `translateX` computado foi:

- `t = 0…74 ms` → `0 px` (F0); `75…149 ms` → `-360 px` (F1); …; `825…899,9 ms` → `-3960 px` (F11);
- `t = 900 ms` → `-4320 px` (tira toda fora, vazio); `950 ms` → `-4320 px` (segura vazio com `both`).

---

## 3. JS

Nenhuma função nova é necessária; o fluxo de classes já existente cumpre o contrato. Ajuste apenas a constante, se preciso:

```js
const MAP_HARD_OFF_MS = 900; // 12 quadros × 75 ms (steps(12, end))
```

Ao completar o hold de desligar:

```js
opt.classList.add('is-extinguishing');           // mantém .is-hard
mapHardTimer = setTimeout(() => {
  opt.classList.remove('is-extinguishing', 'is-hard');
  opt.style.removeProperty('--hard-hold');
  // + atualização de mapPickHard / hint / estado do hold já existente
}, 900);                                          // MAP_HARD_OFF_MS
```

- O timeout pode ser 900 ms exatos; se o timer atrasar, o CSS já está vazio. **Não** use valor menor que 900 ms (cortaria F11 e o fim do brilho).
- `prefers-reduced-motion` não muda o timeout (o véu também dura 900 ms).
- Se um dia for necessário limpar no meio da animação (fechar modal, recriar a grade, cancelar), basta remover `is-extinguishing` do card; não há listeners, canvases nem recursos presos — a tira é só background CSS.

---

## 4. Regeneração do sprite sheet

O gerador é `docs/efeitos-mapa/agente2-agua.gen.html`: um `<canvas width="4800" height="225">` desenha cada um dos 12 quadros em sequência com `FRAMES[i](ctx)` (formas, contornos, gradientes, gotas, nuvens, estrelas e brilhos próprios por quadro — sem interpolação). O PRNG é determinístico, então a saída é sempre idêntica.

No PowerShell, a partir da raiz `bomberman/`:

```powershell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --headless=new --disable-gpu --hide-scrollbars `
  --force-device-scale-factor=1 --window-size=4800,225 `
  --default-background-color=00000000 `
  --user-data-dir="$env:TEMP\chrome-fx-profile" `
  --virtual-time-budget=2000 `
  --screenshot="$PWD\public\assets\ui\fx\water-extinguish-sheet.png" `
  "file:///D:/Downloads/Teclado%20Fortrek%20Magn%C3%A9tico/bomberman/docs/efeitos-mapa/agente2-agua.gen.html"
```

- Ajuste o `file:///` se o projeto estiver em outro caminho (barras `/` e `%20` nos espaços).
- `--window-size=4800,225` + `--force-device-scale-factor=1` = 1 px de canvas por px do PNG; `--default-background-color=00000000` preserva o alfa.
- Para conferir: o PNG deve ser **4800×225, RGBA 8-bit, não entrelaçado**; cada quadro tem 400 px de largura. Não edite o PNG à mão.
- Se mudar o número de quadros `N` no gerador, atualize também: `canvas.width = N*400`, `width: calc(N * 100%)` na tira, `steps(N, end)`, a duração total (`N × 75 ms`) e `MAP_HARD_OFF_MS` no JS.
- Se editar desenhos, mantenha quadro a quadro: altere posições/formas por `FRAMES[i]` em vez de aplicar zoom/rotação global num mesmo desenho.

### Validação já realizada nesta entrega

- PNG confirmado como **4800×225, RGBA 8-bit, não entrelaçado**, com transparência real (canal alfa variando; frame 11 com zero pixels opacos e apenas 6,8% de pixels com alfa > 0).
- Cobertura não transparente por quadro: F0 28,6% · F1 41,0% · F2 57,7% · F3 69,0% · F4 47,7% · F5 29,0% · F6 18,2% · F7 16,7% · F8 17,8% · F9 38,0% · F10 19,7% · F11 6,8%.
- Quadros consecutivos diferem bastante (20,8% a 57,8% dos pixels mudam entre F(k) e F(k+1)), confirmando animação quadro a quadro e não um desenho estático.
- CSS testado em Chrome headless com os 12 cards pausados em `k×75+37 ms` (cada card exibiu o quadro k correto) e com cartões mobile de 210 px (sprite alinhado só à miniatura 16:9, nome legível abaixo). Testado também o fim em 900 ms (tira fora do recorte).
- Nenhum teste automatizado do projeto (`npm test`/smoke) ou build foi rodado, conforme a instrução desta rodada.
- SHA-256 do sheet entregue: `7E07EB0BF73F7A6C4B5BFA168BF9C3FFB46446AD6124636FF7471F9F46B26FF4` (635,7 KB).
