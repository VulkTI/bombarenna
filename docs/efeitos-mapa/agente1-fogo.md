# Efeito 1 — Fogo do modo difícil (sprite sheet quadro a quadro + moldura estática)

Arte nova (v4) do agente 1, **integrada** ao jogo: o fogo é uma animação **quadro a quadro de verdade** (12 quadros desenhados um a um em Canvas 2D, exportados em sprite sheet PNG com transparência) e uma moldura estática permanente. Não há SVG único, tween de forma, máscara cônica nem varredura circular.

O fogo **se espalha de forma orgânica** por dentro do card: vários focos acendem em pontos diferentes da moldura interna (canto inferior esquerdo, topo à esquerda do centro, lateral direita, base e uma faísca tardia no topo-direito), cada um contagiando os trechos vizinhos nos dois sentidos até fecharem a moldura.

| Arquivo | Papel |
| --- | --- |
| `public/assets/ui/fx/fire-spread-sheet.png` | Sprite sheet horizontal **4800×225 px**, PNG RGBA 8-bit, fundo transparente, 12 quadros de 400×225 px (quadro 12 = moldura completa). |
| `public/assets/ui/fx/fire-frame-static.png` | Moldura de fogo completa e estática, **400×225 px**, RGBA, pixel-idêntica ao quadro 12 do sheet. |
| `docs/efeitos-mapa/agente1-fogo.gen.html` | Gerador determinístico dos 12 quadros (Canvas 2D puro, sem bibliotecas) + prévia em card. |
| `docs/efeitos-mapa/agente1-fogo.md` | Este documento. |

Os SVGs antigos `public/assets/ui/fx/fire-{top,bottom,left,right}.svg` **não são mais referenciados** pelo CSS (ficaram como arquivos órfãos das rodadas anteriores).

---

## 1. Contrato de animação e integração

| Item | Valor |
| --- | --- |
| Quadros | **12** (frames 1–12; o último é a moldura completa) |
| Dimensão de cada quadro | **400×225 px** (16:9) |
| Dimensão do sheet | **4800×225 px** (horizontal, RGBA, transparente) |
| Duração por quadro | **≈ 66,7 ms** (800 ms ÷ 12) |
| Taxa | **15 fps** |
| Duração da animação de espalhamento | **800 ms** (`MAP_FIRE_ANIM_MS`, `--hard-anim-ms`) |
| Espera antes de a animação começar | **600 ms** (`MAP_HARD_HOLD_MS`) |
| Total até ativar o modo difícil | **1400 ms** (600 + 800) |
| Moldura permanente | `fire-frame-static.png` em `.is-hard` (estática) |
| Fade do fogo ao desligar | **300 ms** (primeiros 300 ms da água de 900 ms) |
| CSS do spread | `animation: mapFireSpreadFrames 800ms steps(12, jump-none) both` + `background-position: 0% → 100%` numa tira `background-size: 1200% 100%` |

### Markup do card (gerado por `appendMapPickFx`)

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

- `.map-pick-fx` é neutro em empilhamento (`z-index: auto; overflow: visible`): fogo e água usam `z-index: 1` (água depois no DOM, acima do fogo), info `2` (`3` na extinção), selo `3` (`4` na extinção) e caveira `4`.
- Os sprites são **um quadro 16:9 (400×225)** ancorado no topo (`width: 100%; height: auto; aspect-ratio: 16 / 9`): no desktop cobrem o card inteiro; no mobile (card em coluna) cobrem só a miniatura, sem invadir o nome. O `aspect-ratio: 4800 / 225` (21,33:1) vale só para a tira de água, que tem `width: 1200%` (o sheet inteiro); se for usado no fogo, cada sprite vira uma caixa de 21,33:1 (~19 px de altura no card de 400 px) e a arte aparece espremida numa tira fina no topo.

### Ciclo de vida (JS + CSS)

| Momento | Classe no card | O que acontece |
| --- | --- | --- |
| 0 → 600 ms segurando | nenhuma | Só arma o gesto; nenhum efeito visual. |
| 600 ms (ainda segurando, card sem `.is-hard`) | `.is-hard-hold` | `.map-pick-fire-spread` fica visível e toca os 12 quadros em 800 ms; borda/halo quente acendem. |
| Solta entre 600 e 1400 ms | remove `.is-hard-hold` | **Cancela**: o spread some e o fogo não é ativado. |
| 800 ms de animação (1400 ms totais, ainda segurando) | remove `.is-hard-hold`, adiciona `.is-hard` | `.map-pick-fire-static` aparece (idêntico ao quadro 12) e permanece estático. |
| Card `.is-hard`, segurar para desligar | `.is-extinguishing` (mantendo `.is-hard`) | Fogo apaga em 300 ms; água + brilho tocam por 900 ms (agente 2). |
| 900 ms depois | remove `.is-extinguishing` e `.is-hard` | Card volta ao repouso. |
| `prefers-reduced-motion: reduce` | — | Sem sprite animado: durante `.is-hard-hold` mostra a moldura estática completa; `.is-hard` idem; extinção usa o véu azul calmo de 900 ms. |

O `steps(12, jump-none)` percorre 12 posições (0%, 1/11, …, 100%) e **segura o quadro 12** no fim; se o timeout do JS atrasar alguns milissegundos, o último quadro continua na tela e a troca para o PNG estático é imperceptível.

---

## 2. O que muda quadro a quadro

Gerador: `docs/efeitos-mapa/agente1-fogo.gen.html` (PRNG determinístico, Canvas 2D). A propagação usa 5 focos na moldura interna (perímetro 1250 px):

| Foco | Onde acende | Quadro |
| --- | --- | --- |
| 1 | Canto inferior esquerdo | 1 |
| 2 | Topo, à esquerda do centro | 1 |
| 3 | Lateral direita, embaixo | 2 |
| 4 | Base, centro-direita | 3 |
| 5 | Faísca tardia que salta e acende o topo-direito | 6 |

Cada foco cresce nos dois sentidos da borda (`SPREAD_R0 = 27.9 px`, `SPREAD_V = 17.65 px/quadro`) até as frentes se encontrarem. Cada chama tem sequência própria (broto → antecipação → disparada → follow-through), depois ciclo de poses; brasas e faíscas acompanham o espalhamento.

| Quadro | Janela (800 ms) | Conteúdo |
| --- | --- | --- |
| 1 | 0–66,7 ms | Dois focos iniciais pequenos: topo (à esquerda do centro) e canto inferior esquerdo. |
| 2 | 66,7–133,3 ms | Topo e canto inferior esquerdo crescem; surge foco na lateral direita/baixo. |
| 3 | 133,3–200 ms | Frentes avançam; base centro-direita acende. |
| 4–6 | 200–400 ms | Fogo contorna boa parte do perímetro, com vãos entre as frentes; chamas e brasas mudam de forma. |
| 7–9 | 400–600 ms | Faísca tardia acende o topo-direito; vãos restantes fecham; molduras quase completas. |
| 10–12 | 600–800 ms | F10 e F11 deixam só um fio apagado perto do canto superior direito (96,0% → 98,8% do perímetro) enquanto as frentes convergem; F12 fecha 100% com poses finais curadas, idêntico à moldura estática. |

Sem varredura circular/relógio: os quadros não são a mesma arte girando ou revelada por máscara.

---

## 3. CSS do fogo (já integrado em `public/style.css`)

O bloco completo (fogo + água + regras mobile/reduced-motion) está em `public/style.css`, na seção “Modo difícil no seletor de mapas — efeitos quadro a quadro”. Trecho do fogo:

```css
#mapPickGrid .map-pick-opt .map-pick-fire {
  position: absolute;
  inset: 0;
  z-index: 1;
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
}
#mapPickGrid .map-pick-fire-spread,
#mapPickGrid .map-pick-fire-static {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: auto;
  /* Um quadro 400×225 = 16:9. NÃO usar 4800/225 aqui: isso é a tira inteira
     (21,33:1) e espremeria o fogo; a tira de água usa 4800/225 porque tem width:1200%. */
  aspect-ratio: 16 / 9;
  background-repeat: no-repeat;
  background-position: 0 0;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
}
#mapPickGrid .map-pick-fire-spread {
  background-image: url('/assets/ui/fx/fire-spread-sheet.png');
  background-size: 1200% 100%;
}
#mapPickGrid .map-pick-fire-static {
  background-image: url('/assets/ui/fx/fire-frame-static.png');
  background-size: 100% 100%;
}
#mapPickGrid .map-pick-opt.is-hard-hold:not(.is-hard) .map-pick-fire-spread {
  opacity: 1;
  visibility: visible;
  animation: mapFireSpreadFrames var(--hard-anim-ms, 800ms) steps(12, jump-none) both;
  will-change: background-position;
}
#mapPickGrid .map-pick-opt.is-hard .map-pick-fire-static {
  opacity: 1;
  visibility: visible;
}
@keyframes mapFireSpreadFrames {
  from { background-position: 0% 0%; }
  to { background-position: 100% 0%; }
}
#mapPickGrid .map-pick-opt.is-extinguishing .map-pick-fire {
  opacity: 0;
  transition: opacity 0.3s ease-out;
}
@media (prefers-reduced-motion: reduce) {
  #mapPickGrid .map-pick-opt.is-hard-hold:not(.is-hard) .map-pick-fire-spread {
    animation: none !important;
    opacity: 0;
    visibility: hidden;
  }
  #mapPickGrid .map-pick-opt.is-hard-hold:not(.is-hard) .map-pick-fire-static {
    opacity: 1;
    visibility: visible;
  }
  #mapPickGrid .map-pick-opt.is-extinguishing .map-pick-fire {
    transition: opacity 0.2s linear;
  }
}
```

O CSS de água/brilho e o véu de `prefers-reduced-motion` ficam em `docs/efeitos-mapa/agente2-agua.md` (também integrado).

---

## 4. JS (já integrado em `src/client/14a-rede-salas.js`)

- `appendMapPickFx()` cria os spans vazios `.map-pick-fire-spread`, `.map-pick-fire-static`, `.map-pick-water-frames` e `.map-pick-skull`.
- Constantes: `MAP_HARD_HOLD_MS = 600`, `MAP_FIRE_ANIM_MS = 800`, `MAP_HARD_OFF_MS = 900`.
- Aos 600 ms: `.is-hard-hold` (ligar) ou `.is-extinguishing` (desligar, mantendo `.is-hard`).
- Aos 800 ms de spread: remove `.is-hard-hold` e aplica `.is-hard`. Aos 900 ms de água: remove `.is-extinguishing` e `.is-hard`.
- Soltar/rolar/sair antes do fim remove `.is-hard-hold`/`.is-extinguishing` e cancela os timers.

---

## 5. Regeneração dos assets

O gerador é `docs/efeitos-mapa/agente1-fogo.gen.html`. A arte é desenhada em Canvas 2D por frame (`FireArt.drawFrame(ctx, frame)`); o quadro 12 é desenhado uma vez no canvas estático e copiado pixel a pixel para a última célula do sheet.

No PowerShell, a partir da raiz `bomberman/`:

```powershell
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$base = "file:///D:/Downloads/Teclado%20Fortrek%20Magn%C3%A9tico/bomberman/docs/efeitos-mapa/agente1-fogo.gen.html"

# Sheet 4800×225 com transparência
& $chrome --headless=new --disable-gpu --hide-scrollbars `
  --force-device-scale-factor=1 --window-size=4800,225 `
  --default-background-color=00000000 `
  --user-data-dir="$env:TEMP\chrome-fx-profile" `
  --virtual-time-budget=2000 `
  --screenshot="$PWD\public\assets\ui\fx\fire-spread-sheet.png" `
  "$base?export=sheet"

# Moldura estática 400×225
& $chrome --headless=new --disable-gpu --hide-scrollbars `
  --force-device-scale-factor=1 --window-size=400,225 `
  --default-background-color=00000000 `
  --user-data-dir="$env:TEMP\chrome-fx-profile" `
  --virtual-time-budget=2000 `
  --screenshot="$PWD\public\assets\ui\fx\fire-frame-static.png" `
  "$base?export=static"
```

- Ajuste o caminho `file:///` se o projeto estiver em outro lugar.
- Se mudar o número de quadros, atualize `FRAMES`, `canvas.width = FRAMES * 400`, o `steps(N, jump-none)`, a duração total e `MAP_FIRE_ANIM_MS` no JS (alvo atual: 12 quadros = 800 ms).
- Para manter a animação quadro a quadro, altere desenhos por frame/poses (não aplique zoom/rotação global no mesmo desenho).

---

## 6. Auditoria e validação

- **Assets:** `fire-spread-sheet.png` 4800×225 RGBA, 12 células de 400×225 com transparência; `fire-frame-static.png` 400×225 RGBA; quadro 12 do sheet pixel-idêntico ao estático (confirmado pelo gerador e pela prévia).
- **Auditoria visual (Chrome headless):** os 12 quadros foram abertos individualmente em 400×225 e no card com miniatura/texto. Confirmado: arte nova (chamas cartoon com contorno escuro, camadas vermelho/laranja/amarelo/creme, brasas e faíscas), espalhamento por múltiplos focos sem varredura circular, quadros com silhuetas e vãos diferentes, centro livre e moldura estática final completa. O PNG estático foi conferido sobre fundo escuro e claro.
- **Contrato:** 12 quadros em 800 ms (15 fps) com `steps(12, jump-none)`; `MAP_FIRE_ANIM_MS = 800`; `.is-hard-hold` → `.is-hard`; extinção em 300 ms; `prefers-reduced-motion` estático.
- **Não verificado in-game** (por acordo desta rodada): fluxo real de segurar/soltar com mouse/toque dentro do modal `#mapPickModal`.
