# Revenante — VFX (especificação de implementação em Canvas 2D)

Arte de efeitos visuais do personagem **Revenante** (Bombarena): projétil de plasma grosso, clarão de disparo (muzzle), explosão de impacto, desintegração ciano com contorno e fade do alvo, luz de projétil, brilho de arma e contorno de tijolo.

Todos os arquivos são **SVGs autocontidos** (sem script, sem imagem embutida, sem `href` externo), prontos para `new Image()` + `ctx.drawImage()` em Canvas 2D. Nada aqui altera código existente: esta pasta é entregável de arte + receita de composição.

- Assets: `public/assets/fx/revenante/` (8 arquivos, 170.687 bytes no total)
- Previews validados visualmente: `docs/revenante/vfx/` (8 PNGs, ver §12)
- Artes do personagem usadas nas âncoras: `public/chars/revenante-{direita,esquerda,cima,baixo}.svg` (128×128, entregues pelo Agente Arte)
- Este documento: `docs/revenante/vfx.md`

---

## 1. Resumo operacional (números que o código usa)

| Constante | Valor | Observação |
|---|---|---|
| `TILE` | 48 px | constante do jogo (`RULES`/canvas) |
| Projétil | desenhar **56×56** | `projetil.svg` 128×128, centro (64,64), aponta +X; corpo sólido 92×33,2 px de arte → ≈ 40×14,5 px em jogo |
| Rastro | desenhar **84×42** | `rastro.svg` 128×64; âncora da cabeça em (116, 32) = (90,625%, 50%) |
| Luz do projétil | desenhar **96×96** (raio 48) | `luz-projetil.svg` 256×256 (raio 128 = 50%); 96 px = **1 bloco** |
| Brilho da arma | **18 px** parado / **22 px** atirando (faixa 20–22) | `brilho-arma.svg` 64×64; raio 9–11 px na tela |
| Halo aditivo da arma | 30 px (parado) / 38 px (atirando) | `lighter`, α 0,26 / 0,34 |
| Furo de luz da arma na escuridão | 20 px parado / 22 px atirando | `destination-out` com `brilho-arma.svg` |
| Muzzle | desenhar **56×56**, âncora (32,32) | `muzzle-sheet.svg` 384×64 = 6 quadros de 64×64, +X; **160 ms** (26,67 ms/quadro) |
| Impacto | desenhar **112–128 px** (sugestão 120; previews em 128) | `impacto-sheet.svg` 1024×128 = 8 quadros de 128×128, centro (64,64); **400 ms** (50 ms/quadro) |
| Desintegração | desenhar **108–112 px** | `desintegrar-sheet.svg` 1024×128 = 8 quadros de 128×128, centro (64,64); **680 ms** (85 ms/quadro) |
| Contorno de tijolo | desenhar **64×64** | `contorno-tijolo.svg` 128×128, interior transparente, moldura em x=16..112 |
| Fade do alvo | `α(u) = (1 − u)^1,3` | `u = t / 680 ms` |
| Fade do contorno | `α_cont(u) = 1 − smoothstep(0,30; 0,90; u)` | 1 até 204 ms, 0 em 612 ms |

**Regras de ouro**

1. **Sempre** desenhe `rastro → projétil`; o rastro é opcional só em `reduced-motion`.
2. **Sempre** desenhe o brilho da arma de todos os Revenantes em cena (parado, andando, atirando) e **sempre** fure a escuridão com `luz-projetil.svg` (projéteis em voo) e `brilho-arma.svg` (armas).
3. O **alpha fino já está embutido** nos SVGs (inclusive por quadro nas sheets); `globalAlpha` só é usado para: fade do alvo/contorno, segunda passada aditiva e o `destination-out`.
4. Rotação só em torno do centro/âncora indicada; nunca espelhe (`scale(-1,1)`) as sheets.
5. Todas as operações de composição (`globalCompositeOperation`, `globalAlpha`, transformações) dentro de `save()/restore()`.

---

## 2. Catálogo de arquivos

### 2.1 `projetil.svg` — projétil de plasma

| Propriedade | Valor |
|---|---|
| Dimensão / viewBox | 128×128 |
| Eixo / centro | aponta para **+X**; centro (64,64) |
| Corpo sólido | x = 24..116, y = 47,4..80,6 → **92 × 33,2 px de arte** (≈ 72% × 26% do quadro) |
| Halo externo | elipses (65,64) rx 63 ry 38 e (69,64) rx 53 ry 28 → ≈ 126×76 px de arte |
| Cauda de plasma | x = 4..36 (atrás do corpo, some no fundo) |
| Tamanho de desenho | **56 px** (faixa aceitável 48–72 px) → corpo ≈ 40×14,5 px, halo ≈ 55×33 px |
| Duração | permanente enquanto o projétil existe |
| Blend | `source-over` (α 1). Opcional 2ª passada `lighter` a 58 px, α 0,28–0,32 |
| Alpha / escala | α = 1; escala fixa 56 px; opcional pulso de brilho: redesenhar o halo aditivo com `0,28 + 0,04·sin(now·0,014 + id)` |

Conteúdo: corpo cápsula com gradiente `#06344d → #c4fdff`, câmara de plasma frontal branca-quente, tampa traseira, anéis de contenção, aletas estabilizadoras, arcos de energia, ponta em halo radial e micro-faíscas. Contorno escuro `#042130` (3,4 px de arte) garante leitura em fundo claro.

```js
// posição (px,px) = centro do projétil; rot em radianos (ver tabela de direções)
function drawProjetil(ctx, x, y, rot, extraBloom = false) {
  const img = REV_FX.projetil; if (!img || !img.complete) return;
  ctx.save();
  ctx.translate(x, y); ctx.rotate(rot);
  ctx.drawImage(img, -28, -28, 56, 56);
  if (extraBloom) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.30;
    ctx.drawImage(img, -29, -29, 58, 58);
  }
  ctx.restore();
}
```

### 2.2 `rastro.svg` — cauda de plasma

| Propriedade | Valor |
|---|---|
| Dimensão / viewBox | 128×64 (+X) |
| Âncora | **cabeça em (116, 32)** → (0,90625 · W, 0,5 · H) |
| Tamanho de desenho | **84 × 42 px** (faixa 72–96 px de largura, proporção 2:1) |
| Posicionamento | a cabeça coincide com o **centro do projétil**; a cauda se estende para trás (−X local, até 0,90625·W ≈ 76 px) |
| Duração | enquanto o projétil voa (some junto com ele) |
| Blend | `source-over` α 0,85 (mapa claro) ou `lighter` α 0,55–0,70; no laboratório escuro, `lighter` α 0,85–0,90 na camada acima da escuridão |

```js
function drawRastro(ctx, x, y, rot, blend = 'source-over', alpha = 0.85) {
  if (!REV_FX.rastro || !REV_FX.rastro.complete) return;
  const W = 84, H = 42;
  ctx.save();
  ctx.translate(x, y); ctx.rotate(rot);
  ctx.globalCompositeOperation = blend;
  ctx.globalAlpha *= alpha;
  ctx.drawImage(REV_FX.rastro, -W * (116 / 128), -H / 2, W, H);
  ctx.restore();
}
```

> O rastro é **anexado ao projétil**: nas curvas ele acompanha a direção atual (rotação = direção do voo). Em `reduced-motion`, não desenhe o rastro.

### 2.3 `luz-projetil.svg` — luz radial do projétil (raio de 1 bloco)

| Propriedade | Valor |
|---|---|
| Dimensão | 256×256, círculo r = 128 (50% do quadro) |
| Tamanho de desenho | **96 × 96 px** → raio 48 px = `TILE` = 1 bloco |
| Gradiente (offset → alpha) | 0 → 1 · 0,12 → 1 · 0,28 → 0,98 · 0,45 → 0,90 · 0,60 → 0,76 · 0,74 → 0,55 · 0,86 → 0,28 · 0,95 → 0,08 · 1 → 0 |
| Cores | `#ffffff → #eaffff → #b8fbff → #5ff3ff → #22d8ff → #19c4f2 → #0ea6dc → #0a8fce → #0a6b8c` |
| Usos | (1) **furo** na camada de escuridão via `destination-out` α 1; (2) **brilho aditivo** acima da escuridão com `lighter`, α 0,32–0,50 (sugestão 0,42) |
| Pulsação | opcional: α aditivo = `0,42 + 0,04·sin(now·0,012 + id)` |

```js
// furo na escuridão (dctx já em destination-out), centro do projétil = (x, y)
dctx.drawImage(REV_FX.luz, x - 48, y - 48, 96, 96);

// bloom acima da escuridão (ctx principal)
ctx.save();
ctx.globalCompositeOperation = 'lighter';
ctx.globalAlpha = 0.42;
ctx.drawImage(REV_FX.luz, x - 48, y - 48, 96, 96);
ctx.restore();
```

### 2.4 `brilho-arma.svg` — brilho da arma (furo de ~10 px de raio)

| Propriedade | Valor |
|---|---|
| Dimensão | 64×64, círculo r = 32 (50% do quadro) |
| Gradiente (offset → alpha) | 0 → 1 · 0,18 → 1 · 0,34 → 0,95 · 0,50 → 0,80 · 0,66 → 0,55 · 0,82 → 0,24 · 0,94 → 0,07 · 1 → 0 |
| Cores | `#ffffff → #f2ffff → #c4fdff → #5ff3ff → #22d8ff → #12aee6 → #0a8fce → #0a6b8c` |
| Tamanho de desenho | **18–20 px** parado/andando (raio 9–10) e **22–24 px** nos primeiros 160 ms após o disparo (raio 11–12) |
| Furo na escuridão | `destination-out` a **20 px** (parado) ou **22 px** (atirando), α 0,95–1,0 |
| Brilho aditivo (halo) | `lighter` a **30 px** α 0,26 (parado) / **38 px** α 0,34 (atirando) |
| Núcleo (acima da escuridão) | `source-over` a 18 px α 0,95 / 22 px α 1,0 |
| Duração | permanente em todo Revenante vivo em cena (inclusive bots; para o espectador/depois de morto, os brilhos dos outros continuam) |

```js
// centro = cap do cano (âncora da arma; ver §3)
function drawBrilhoArma(ctx, x, y, atirando, reduced) {
  const core = atirando ? 22 : 18, halo = atirando ? 38 : 30;
  ctx.save();
  ctx.globalAlpha *= atirando ? 1 : 0.95;
  ctx.drawImage(REV_FX.brilho, x - core / 2, y - core / 2, core, core);
  if (!reduced) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = atirando ? 0.34 : 0.26;
    ctx.drawImage(REV_FX.brilho, x - halo / 2, y - halo / 2, halo, halo);
  }
  ctx.restore();
}
```

### 2.5 `contorno-tijolo.svg` — contorno ciano de tijolo

| Propriedade | Valor |
|---|---|
| Dimensão / viewBox | 128×128, **interior transparente** |
| Moldura | retângulo arredondado `x=16 y=16 w=96 h=96 rx=10` (centro 64,64) |
| Camadas de traço (arte) | 26 px α 0,11 · 18 px α 0,20 · 12 px α 0,36 · 8,4 px α 0,62 · **6 px α 0,98** · núcleo **2,1 px** `#eaffff` α 0,96 (halo glow em `#5ff3ff/#19d7ff/#0a9bd6`; linha em gradiente `#eaffff → #5ff3ff → #22d8ff → #8ff8ff`) |
| Extras | cantos brancos (arcos 3 px), detalhe interno tracejado (`x=28..100`, α 0,42, não preenche o interior), 2 blocos de acento laterais, 2 estrelas de 4 pontas, tiques escuros `#0a6b8c` |
| Tamanho de desenho | **64×64 px** (centrado no centro do tile) → larguras na tela: camadas de halo **13 / 9 / 6 / 4,2 px**, linha principal **3,0 px** e núcleo **≈ 1,05 px**; a linha de 3,0 px fica centrada na borda de 48 px do tile (1,5 px para dentro, 1,5 px para fora) e o halo mais externo avança ~6,5 px além da borda |
| Duração | 680 ms (acompanha a desintegração), some junto |
| Blend | `source-over` + opcional 2ª passada `lighter` α 0,32–0,35 |
| Alpha | `α_cont(u) = 1 − smoothstep(0,30; 0,90; u)` (ver §5) |

**Por que 64 px e não 48 px?** A moldura ocupa 96 das 128 unidades (75%). Desenhado a 64 px, o retângulo de 96 unidades mede exatamente 64 × 0,75 = **48 px = TILE**, então o contorno abraça o tijolo de 48 px e o halo mais externo (~6,5 px além da borda) cabe na margem de 8 px do quadro sem corte. Se fosse desenhado a 48 px, a linha mediria 36 px e ficaria 6 px dentro do tijolo em cada lado (o tijolo "vazaria" do contorno); a 52 px mediria 39 px, ainda menor que o tile.

```js
// centro do tile = (cx, cy)
ctx.save();
ctx.globalAlpha *= alphaContorno;                 // 0..1
ctx.drawImage(REV_FX.contorno, cx - 32, cy - 32, 64, 64);
ctx.restore();
// opcional (bloom): mesma imagem com 'lighter' α 0.33
```

### 2.6 `muzzle-sheet.svg` — clarão do disparo

| Propriedade | Valor |
|---|---|
| Dimensão / viewBox | 384×64 = **6 quadros de 64×64** em linha (x = 0, 64, 128, 192, 256, 320) |
| Âncora | **(32, 32)** = centro do quadro (o clarão cresce para +X a partir daí) |
| Direção | +X; rotacionar (tabela abaixo) |
| Tamanho de desenho | **56×56 px** (faixa 52–60) centrado na âncora do cano |
| Duração | **160 ms**; quadro = `min(5, floor(t / 26,667))` (26,67 ms por quadro) |
| Alpha / escala | Alpha por elemento já embutido no SVG; quadro e escala fixos. Opcional: α base [1, 1, 1, 1, 0,96, 0,90]; 2ª passada `lighter` a 62 px com α [0,30, 0,30, 0,26, 0,22, 0,16, 0,10] |

| Quadro | Tempo | Conteúdo |
|---|---|---|
| f0 | 0–26,7 ms | Flash branco-ciano intenso colado ao cano: núcleo branco, estrela curta de 12 pontas, halo radial |
| f1 | 26,7–53,3 ms | Abertura máxima: cone/estrela de plasma para +X (leque externo, raios frontais ±26°, central comprido, laterais ±56°, traseiros ±22°, núcleo branco-quente) |
| f2 | 53,3–80 ms | Pétalas se separando, primeiros arcos de anel, faíscas |
| f3 | 80–106,7 ms | Pétalas destacadas + arcos + faíscas (núcleo já fraco) |
| f4 | 106,7–133,3 ms | Anel residual, cometas e poeira, núcleo quase apagado |
| f5 | 133,3–160 ms | Brasas finais (quase vazio; fade final embutido) |

```js
const MZ_FRAME_MS = 160 / 6; // 26.666...
// (x, y) = âncora do cano (cap); rot = direção do disparo
function drawMuzzle(ctx, x, y, rot, tMs, alpha = 1) {
  const f = Math.max(0, Math.min(5, Math.floor(tMs / MZ_FRAME_MS)));
  ctx.save();
  ctx.translate(x, y); ctx.rotate(rot);
  ctx.globalAlpha *= alpha;
  ctx.drawImage(REV_FX.muzzle, f * 64, 0, 64, 64, -28, -28, 56, 56);
  ctx.restore();
}
```

### 2.7 `impacto-sheet.svg` — explosão de impacto

| Propriedade | Valor |
|---|---|
| Dimensão / viewBox | 1024×128 = **8 quadros de 128×128** em linha (x = 0, 128, …, 896) |
| Âncora | **(64, 64)** = centro do quadro = ponto de colisão |
| Tamanho de desenho | **112–128 px** (sugestão 120 px; previews usam 128 px) |
| Duração | **400 ms**; quadro = `min(7, floor(t / 50))` (50 ms por quadro) |
| Alpha / escala | Alpha embutido. Opcional: α base 1,0 em todos os quadros; 2ª passada `lighter` a ~1,06× com α [0,34, 0,30, 0,26, 0,22, 0,18, 0,14, 0,10, 0,06]; escala fixa (opcional crescer 1,00 → 1,04 ao longo da vida) |
| Rotação | não precisa (radial); opcional rotacionar por hash do ponto de impacto para variar |

Estrutura por quadro (tudo dentro de 128×128, raio máximo 64):

| Quadro | Tempo | Halo r / α | Anel de choque | Núcleo / estrela | Partículas |
|---|---|---|---|---|---|
| f0 | 0 ms | 58 / 1,00 | nascente: círculos r 26 e 30 + 2 arcos r 27,5 | clarão: estrela 12 pontas (r 54), estrela 8 pontas, 7 raios brancos, disco branco r 20,5 | 8 cacos + 9 faíscas nascem |
| f1 | 50 ms | 56 / 0,66 | **r 36,5** (camadas 12/7,4/4,8/2 px) + 4 arcos jagged r 37,4 | estrela 8 pontas r 33, núcleo r 6,4 | +5 cacos, +8 faíscas |
| f2 | 100 ms | 52 / 0,40 | **r 45,5** + 5 arcos jagged r 46,3 | estrela 4 pontas r 15,5, núcleo r 3,4 | +4 cacos, +5 faíscas |
| f3 | 150 ms | 46 / 0,26 | **r 52** em 5 arcos + 3 jagged | lasca central r 7,6 α 0,46, ponto r 4 | +4 faíscas |
| f4 | 200 ms | 40 / 0,17 | **r 55,5** em 4 arcos | ponto r 2,2 α 0,32 | decaindo |
| f5 | 250 ms | 33 / 0,10 | **r 57,4** em 3 arcos | ponto r 1,5 α 0,22 | decaindo |
| f6 | 300 ms | 27 / 0,06 | **r 58,1** em 2 arcos | — | últimos cacos/faíscas |
| f7 | 350 ms | 22 / 0,03 | **r 58,4** em 1 arco | — | fade final até 400 ms |

Partículas embutidas: **17 cacos** radiais (kites; partida nos quadros 0/1/2 em r 25–47, chegando a r 49–56; vida 4,8–5,9 quadros; α = pico·(1−t)^0,82; raio = r0 + (r1−r0)·(1−(1−t)^2,3)) e **26 faíscas** (9/8/5/4 partindo nos quadros 0/1/2/3; r 27→59; vida 3,1–5,7 quadros; α = pico·(1−t)^1,05; 1/3 são riscos com cauda).

```js
const IMP_FRAME_MS = 50;
function drawImpacto(ctx, x, y, tMs) {
  if (tMs < 0 || tMs >= 400) return;
  const f = Math.min(7, Math.floor(tMs / IMP_FRAME_MS));
  ctx.drawImage(REV_FX.impacto, f * 128, 0, 128, 128, x - 60, y - 60, 120, 120);
}
```

### 2.8 `desintegrar-sheet.svg` — energia de desintegração

| Propriedade | Valor |
|---|---|
| Dimensão / viewBox | 1024×128 = **8 quadros de 128×128** em linha (x = 0, 128, …, 896) |
| Âncora | **(64, 64)** = centro do quadro = centro do alvo |
| Tamanho de desenho | **108–112 px** (precisa cobrir alvos de até ~96 px, como um personagem 62 px + halo) |
| Duração | **680 ms**; quadro = `min(7, floor(t / 85))` (85 ms por quadro) |
| Alpha / escala | Alpha embutido. Opcional: α base 1,0; 2ª passada `lighter` α [0,32, 0,30, 0,28, 0,24, 0,20, 0,15, 0,10, 0,05]; escala fixa |

Conteúdo por quadro (construído para ler como "de-renderização" do alvo: scanlines/glitch, trilhos laterais, filamentos de plasma subindo pelas laterais, pulsos de choque em arcos e 49 partículas ascendentes):

| Quadro | Tempo | Glow central (r 50) α | Choque (r / α) | Filamentos por lado (α) | Trilhos laterais (α) | Barras de glitch | Partículas novas |
|---|---|---|---|---|---|---|---|
| f0 | 0 ms | 0,44 | 34 / 0,64 | 8 (0,90) | sim (0,80) | 6 (barra branca principal 110×5,4 px) | 13 |
| f1 | 85 ms | 0,38 | 45 / 0,46 | 7 (0,76) | sim, tracejados (0,70) | 8 | 13 |
| f2 | 170 ms | 0,30 | 53,5 / 0,28 | 6 (0,58) | sim (0,58) | 8 | 11 |
| f3 | 255 ms | 0,21 | 58 / 0,16 | 5 (0,40) | sim (0,42) | 8 | 9 |
| f4 | 340 ms | 0,14 | 58,5 / 0,08 | 3 (0,23) | — | 6 | 5 |
| f5 | 425 ms | 0,085 | — | — | — | 3 | 3 |
| f6 | 510 ms | 0,045 | — | — | — | 2 | 1 |
| f7 | 595 ms | 0 | — | — | — | 1 | 0 |

- **Partículas**: 49 no total, nascimentos por quadro **[13, 13, 11, 9, 5, 3, 1]**; tipos dot (2/7), square (2/7), streak (2/7) e shard (1/7); posição inicial x 17–111, y 58–115; vida 3,3–5,2 quadros; sobem com `y = y0 − rise·age^1,04` até y 8–35; deriva lateral `±1,7 px/quadro` + oscilação senoidal 2,1 px; α = pico·(1 − age/life)^1,1; tamanhos 1,35–5,1 px; paleta `#ffffff #eaffff #c4fdff #8ff8ff #5ff3ff #22d8ff #19c7f0`; contorno escuro `#0a6b8c`.
- **Barras**: alpha 0,22–0,96, com sombra escura `#04283a` α ~0,25–0,34 deslocada e realce branco; comprimentos 14–112 px.
- Partículas nascidas nos quadros 5–6 ainda aparecem no f7 (fim da sheet); o desaparecimento final é garantido pelo fade do alvo e pelo α do contorno.

```js
const DS_FRAME_MS = 85;
function drawDesintegrar(ctx, x, y, tMs) {
  if (tMs < 0 || tMs >= 680) return;
  const f = Math.min(7, Math.floor(tMs / DS_FRAME_MS));
  ctx.drawImage(REV_FX.desintegrar, f * 128, 0, 128, 128, x - 54, y - 54, 108, 108);
}
```

---

## 3. Âncoras do cano nas artes do Revenante (artes reais de `public/chars/`)

As artes direcionais do Revenante (128×128, entregues pelo Agente Arte) foram medidas por amostragem de pixels da arte renderizada (região da tampa = pixels ciano + brilho branco; `tip` = face externa da borda escura da tampa) em coordenadas de arte (0..128):

| Direção | Arquivo | `cap` (arte) | `tip` (arte) | Rotação do muzzle/projétil |
|---|---|---|---|---|
| Direita | `revenante-direita.svg` | (106; 87) | (110,5; 87) | **0** |
| Esquerda | `revenante-esquerda.svg` | (21; 87) | (17; 87) | **π** (180°) |
| Cima | `revenante-cima.svg` | (115,5; 36) | (115,5; 32,5) | **−π/2** (−90°) |
| Baixo | `revenante-baixo.svg` | (111; 117,5) | (111; 121,5) | **+π/2** (+90°) |

> Observação: as artes não são espelhadas uma da outra — o Revenante segura o blaster na mão direita, então em "cima" o cano fica no alto à direita (115,5; 36) e em "baixo" embaixo à direita (111; 117,5). Use sempre os valores da tabela; se a arte for redesenhada, **remeça `cap`/`tip`**.

**Convenção de porte** (mesma de `BOT_ART_FIT` em `22d-canvas-personagens.js` / `22e-canvas-efeitos.js`):

```js
ctx.drawImage(art, x + fit.dx * fit.size, by + fit.dy * fit.size, fit.size, fit.size);
// (x, by) = posição do personagem (by = y + bob); topo-esquerdo da caixa de arte:
//   boxX = x + fit.dx * size ; boxY = by + fit.dy * size
```

**Fit sugerido** (ainda não existe em `BOT_ART_FIT`; quem integrar decide):

```js
BOT_ART_FIT.revenante = { size: 62, dx: -0.5, dy: -0.66 }; // topo ≈ by−34, pés ≈ by+17,7
```

**Fórmula da âncora** (vale para qualquer fit):

```js
function revMuzzle(x, by, dir, fit = { size: 62, dx: -0.5, dy: -0.66 }) {
  const A = {
    right: { cap: [106, 87],      tip: [110.5, 87],   rot: 0,          vx: 1,  vy: 0 },
    left:  { cap: [21, 87],       tip: [17, 87],      rot: Math.PI,    vx: -1, vy: 0 },
    up:    { cap: [115.5, 36],    tip: [115.5, 32.5], rot: -Math.PI/2, vx: 0,  vy: -1 },
    down:  { cap: [111, 117.5],   tip: [111, 121.5],  rot: Math.PI/2,  vx: 0,  vy: 1 },
  }[dir];
  const s = fit.size / 128, bx = x + fit.dx * fit.size, byy = by + fit.dy * fit.size;
  const capX = bx + A.cap[0] * s, capY = byy + A.cap[1] * s;
  const tipX = bx + A.tip[0] * s, tipY = byy + A.tip[1] * s;
  return {
    capX, capY, tipX, tipY, rot: A.rot,
    spawnX: tipX + A.vx * 10, spawnY: tipY + A.vy * 10, // boca + 10 px na direção do tiro
  };
}
```

**Valores prontos para o fit sugerido** (size 62, dx −0,5, dy −0,66; caixa em `(x − 31, by − 40,92)`, centro do sprite `C = (x; by − 9,92)`):

| Direção | `cap` em px de tela | `tip` em px de tela | `spawn` (tip + 10 px) | `cap` relativo a C |
|---|---|---|---|---|
| Direita | (x + 20,34; by + 1,22) | (x + 22,52; by + 1,22) | (x + 32,52; by + 1,22) | C + (20,34; 11,14) |
| Esquerda | (x − 20,83; by + 1,22) | (x − 22,77; by + 1,22) | (x − 32,77; by + 1,22) | C + (−20,83; 11,14) |
| Cima | (x + 24,95; by − 23,48) | (x + 24,95; by − 25,18) | (x + 24,95; by − 35,18) | C + (24,95; −13,56) |
| Baixo | (x + 22,77; by + 15,99) | (x + 22,77; by + 17,93) | (x + 22,77; by + 27,93) | C + (22,77; 25,91) |

Usos de cada ponto:

- **`cap`** → centro do `brilho-arma` (núcleo 18/22 px, halo 30/38 px e furo de 20/22 px na escuridão) e **âncora do muzzle** (o clarão de 64×64 é desenhado com âncora (32,32) exatamente aqui, girado por `rot`).
- **`tip`** → ponto de saída visual do disparo.
- **`spawn`** → centro inicial do projétil (56 px) quando ele nasce (nos primeiros quadros o corpo do projétil ainda cobre a boca do cano; é só visual).
- **`rot`** → rotação de `muzzle-sheet.svg`, `projetil.svg` e `rastro.svg`.

Se o `size` mudar, todos os valores escalam proporcionalmente (a âncora é medida na arte, não no tile).

---

## 4. Linha do tempo completa do tiro

```
t = 0                t = 160 ms          t = tHit                 tHit + 400 ms     tHit + 680 ms
│◄── muzzle (6 q) ──►│                   │                        │                 │
│◄──────────── voo: rastro + projétil + luz (furo 96 px + bloom) ───────────────►│
│  arma: firing (22 px + halo 38) → idle (18 px + halo 30)                        │
                                        │◄──── impacto (8 q, 50 ms) ────►│        │
                                        │◄────────── desintegração (8 q, 85 ms) + contorno + fade do alvo ─►│
```

### 4.1 Disparo (t = 0)

1. No instante do disparo (input local previsto ou evento confirmado de outro jogador), registre um efeito de muzzle: `{ x: capX, y: capY, rot, t0: now }` (posição do atirador no momento do disparo; não acompanha o personagem depois).
2. Desenhe `muzzle-sheet.svg` a 56 px, centrado em `(capX, capY)` e girado por `rot`, quadro `f = min(5, floor((now − t0) / 26,667))` até 160 ms. Opcional: 2ª passada `lighter` a 62 px com α da tabela §2.6.
3. Durante 160 ms a arma fica em modo **firing** (brilho 22 px + halo 38 px α 0,34). Depois volta ao **idle** (18 px + halo 30 px α 0,26).
4. O projétil nasce em `spawn` (boca + 10 px). Se a posição do projétil vem do servidor, ele aparece assim que o estado chegar; o muzzle toca mesmo que o projétil ainda não esteja visível (não espere o snapshot para o clarão local).
5. O `brilho-arma` **não** depende do disparo: sempre desenhado (§2.4).

### 4.2 Voo (t = 0 … tHit)

Ordem por projétil, a cada quadro (posição `(px, py)` interpolada, direção `rot`):

1. **Rastro** (`rastro.svg` 84×42, cabeça no centro do projétil): `source-over` α 0,85 em mapas claros; no laboratório escuro, `lighter` α 0,85–0,90 na camada acima da escuridão.
2. **Projétil** (`projetil.svg` 56×56, girado por `rot`, `source-over` α 1); opcional 2ª passada `lighter` α 0,28–0,30 a 58 px.
3. **Escuridão** (só laboratório escuro): furo de **96×96 px** (`luz-projetil.svg`, raio 48 = 1 bloco) em `destination-out`; ver §6.
4. **Bloom** (acima da escuridão, ou sempre que quiser brilho): `luz-projetil.svg` 96×96 com `lighter`, α 0,42 (faixa 0,32–0,50), pulso opcional ±0,04.

O projétil não rotaciona sprite por quadro de animação (é estático); a "vida" vem do rastro, da luz e do pulso de opacidade aditivo. Em voo diagonal (se houver), use o ângulo real do vetor velocidade.

**Direções** (canvas, Y para baixo): direita `0`; baixo `+π/2`; esquerda `π`; cima `−π/2`.

### 4.3 Impacto (t = tHit … tHit + 400 ms)

1. Em `tHit` (colisão com parede, tijolo, bomba ou personagem), crie o efeito de impacto no **ponto de colisão** `(ix, iy)`.
2. `impacto-sheet.svg` a 120 px (112–128), centrado em `(ix, iy)`, quadro `f = min(7, floor((now − tHit) / 50))`.
3. `source-over` α 1 + 2ª passada `lighter` a ~1,06× com α decrescente (0,34 → 0,06).
4. Opcional: luz aditiva de impacto (`luz-projetil.svg` 120 px, `lighter`, α 0,28, só nos primeiros ~120 ms) — barata e dá volume em cenas escuras.
5. O impacto acontece em **todos** os alvos, inclusive paredes (onde não há desintegração).

### 4.4 Desintegração (t = tHit … tHit + 680 ms)

Para alvos desintegráveis (tijolo, bomba comum, bomba congelada, personagem atingido), em paralelo ao impacto. **Nota (v2 — balanceamento):** personagem atingido não é mais eliminado — fica atordoado por 1 s e o sprite continua no mundo, então a desintegração dele roda só contorno + sheet + partículas, **sem fade do alvo**:

| Alvo | Centro do impacto | Centro da desintegração | Contorno | Fade do sprite |
|---|---|---|---|---|
| Parede | ponto de contato (face do tile) | — | — | — |
| **Tijolo** | ponto de contato (face do tile) | centro do tile (48×48) | `contorno-tijolo.svg` a **64×64** | `(1−u)^1,3` (redesenhar o tijolo em fade na camada de FX, pois o board é cache estático) |
| **Bomba comum** | centro da bomba | centro da bomba (tile) | anel de silhueta (bomba + cápsula + pavio) | `(1−u)^1,3` |
| **Bomba congelada** | centro da bomba | centro da bomba (tile) | anel de silhueta (mesma silhueta) | `(1−u)^1,3` |
| **Personagem** | centro do corpo `(x; by − 12)` | centro do corpo `(x; by − 12)` (≈ 2 px acima de C = `(x; by − 9,92)`, no tronco) | anel de silhueta do sprite direcional (a direção visível no momento), ancorado na caixa de arte `(bx, byy)` como em §5.2 | **sem fade-out** (v2: o personagem só fica atordoado por 1 s e continua desenhado pelo mundo; o contorno e a sheet de desintegrar rodam por cima) |

Curvas (u = `clamp((now − tHit) / 680, 0, 1)`):

```js
function fadeAlvo(u)      { return Math.pow(1 - u, 1.3); }
function alphaContorno(u) { return 1 - smoothstep(0.30, 0.90, u); } // 1 → 0
function smoothstep(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
```

| u | ms | α do alvo `(1−u)^1,3` | α do contorno |
|---|---|---|---|
| 0 | 0 | 1,00 | 1,00 |
| 0,125 | 85 | 0,84 | 1,00 |
| 0,25 | 170 | 0,69 | 1,00 |
| 0,375 | 255 | 0,54 | 0,96 |
| 0,50 | 340 | 0,41 | 0,74 |
| 0,625 | 425 | 0,28 | 0,44 |
| 0,75 | 510 | 0,17 | 0,16 |
| 0,875 | 595 | 0,07 | 0,01 |
| 1,00 | 680 | 0,00 | 0,00 |

Ordem de desenho no alvo (por cima do mundo): **contorno → sprite do alvo em fade (se ainda não desenhado pelo mundo) → `desintegrar-sheet.svg` (108–112 px, `source-over`, opcional `lighter`) → impacto (se no mesmo ponto)**. No caso do anel de contorno oco (§5.2), ele pode ser desenhado depois do sprite (é só anel); no caso do tijolo, `contorno-tijolo.svg` tem interior transparente e também funciona por cima do tijolo em fade.

---

## 5. Contorno ciano (receita completa)

Paleta do contorno: linha externa `#22d8ff`, núcleo claro `#c4fdff` / `#eaffff`, brilho `rgba(34,216,255,0.95)`, sombra/leitura em fundo claro `#0a6b8c` (já presente nos SVGs de contorno). Espessura visual: **2,4–3 px** no tamanho de desenho (para sprites de 58–66 px), halo suave `shadowBlur` 8–10 px.

### 5.1 Tingir a silhueta de um sprite (canvas offscreen)

```js
const _tintCache = new Map(); // chave: `${imgKey}|${color}`
function tintedSilhouette(imgKey, img, color) {
  const k = imgKey + '|' + color;
  let c = _tintCache.get(k);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = 128; c.height = 128;                 // todas as artes são 128×128
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, 128, 128);
  g.globalCompositeOperation = 'source-in';      // pinta só onde há alfa
  g.fillStyle = color; g.fillRect(0, 0, 128, 128);
  if (_tintCache.size > 48) _tintCache.clear();
  _tintCache.set(k, c);
  return c;
}
```

### 5.2 Receita A (recomendada para FX desenhados acima do mundo): **anel de contorno pré-renderizado**

Pré-renderize **uma vez por (arte, direção)** um canvas com o anel + glow e desenhe com **um único `drawImage` por alvo por quadro**:

```js
const CONTOUR_PAD = 20; // px de arte (folga p/ deslocamentos + glow); 20 arte px ≈ 9,7 px em size 62
const _ringCache = new Map(); // chave: imgKey
function buildContourRing(imgKey, img) {
  if (_ringCache.has(imgKey)) return _ringCache.get(imgKey);
  const N = 128 + CONTOUR_PAD * 2;
  const c = document.createElement('canvas'); c.width = N; c.height = N;
  const g = c.getContext('2d');
  const cyan = tintedSilhouette(imgKey, img, '#22d8ff');
  const core = tintedSilhouette(imgKey, img, '#c4fdff');
  const OFF = [ // 8 direções normalizadas (círculo de raio R)
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
  ];
  // 1) corpo do anel: silhueta ciano expandida em R = 5,2 px de arte (≈ 2,5 px em size 62)
  const R = 5.2, R2 = 2.3;
  g.save();
  g.shadowColor = 'rgba(34,216,255,0.95)'; g.shadowBlur = 12;   // halo (em arte px)
  for (const [ox, oy] of OFF) g.drawImage(cyan, CONTOUR_PAD + ox * R, CONTOUR_PAD + oy * R);
  g.restore();
  // 2) lábio interno mais claro
  for (const [ox, oy] of OFF) g.drawImage(core, CONTOUR_PAD + ox * R2, CONTOUR_PAD + oy * R2);
  // 3) esvazia o interior → vira anel oco (pode ser desenhado por cima do sprite sem tingi-lo)
  g.globalCompositeOperation = 'destination-out';
  g.drawImage(cyan, CONTOUR_PAD, CONTOUR_PAD);
  g.globalCompositeOperation = 'source-over';
  _ringCache.set(imgKey, c);
  return c;
}
// desenho: (x, by) = personagem; box de arte em (bx, byy) com s = size/128
function drawContourRing(ctx, ring, bx, byy, size, alpha, bloom = true) {
  const s = size / 128, pad = CONTOUR_PAD * s, full = (128 + CONTOUR_PAD * 2) * s;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.drawImage(ring, bx - pad, byy - pad, full, full);
  if (bloom) {
    ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha *= 0.35;
    ctx.drawImage(ring, bx - pad, byy - pad, full, full);
  }
  ctx.restore();
}
```

- Personagem: `img` = arte direcional do Revenante (ou de outro personagem) na direção visível; `bx = x + fit.dx·size`, `byy = by + fit.dy·size`.
- Bombas: use uma silhueta 128×128 própria (círculo do corpo r 17 px de jogo + cápsula + pavio) tingida com o mesmo `tintedSilhouette`/`buildContourRing` (a prévia usa um canvas 80×80 com essa silhueta).
- Alternativa mais barata em código (sem `destination-out`): desenhar a silhueta ciano cheia em 8 offsets **antes** do sprite do alvo (só funciona se o alvo for desenhado pela mesma camada, como o tijolo em fade). As duas abordagens produzem o mesmo contorno visual; a Receita A não depende da ordem de desenho do mundo.

### 5.3 Tijolo: `contorno-tijolo.svg`

- Desenhe a **64×64 px** centrado no centro do tile (justificativa em §2.5).
- Alpha = `alphaContorno(u)` (§4.4); 2ª passada `lighter` α 0,33 opcional.
- Funciona por cima do tijolo (o interior é transparente e a linha de 48 px coincide com a borda do tile).

### 5.4 Fade-out

- Contorno: `1 − smoothstep(0,30; 0,90; u)` (tabela §4.4) — some antes do alvo terminar de sumir.
- Alvo: `(1 − u)^1,3` — desacelera no fim (sensação de "evaporar").
- Em `reduced-motion`: mantenha as duas curvas (são informação de estado), desligue apenas o brilho extra (`lighter`).

---

## 6. Escuridão do Laboratório Abandonado (regras e composição)

Contexto atual: em `src/client/22f-canvas-fogo.js`, `drawLabVision(now)` (linhas ~260–295) pinta a escuridão **direto no `ctx` principal** (`rgba(2,5,10,alpha)` + buraco radial de 2 casas), depois de `drawPlayers`/`drawFlames`/`drawParticles`/`drawBoltFx`. Fazer `destination-out` ali apagaria a arena inteira. A receita abaixo substitui esse desenho por uma **camada offscreen reutilizada**.

### 6.1 Regras

1. **Camada offscreen**: um único `HTMLCanvasElement` reutilizado (`darkCv`), na **mesma resolução física** do canvas principal (`W·dpr × H·dpr`), recriado só quando `W`, `H` ou `dpr` mudarem. Contexto com `setTransform(dpr,0,0,dpr,0,0)` para desenhar em px lógicos.
2. **Preenchimento**: `source-over`, limpar e preencher `rgba(2, 5, 10, α_escuro)` (mesmo `dark` de `labLocalState`, 0..1; no auge 1,0).
3. **Furos** (`destination-out` — só o alfa da fonte importa; a cor some):
   - **Visão local (2 casas)**: só se `S.local.active`. Mesmos números de hoje: `vis = tiles·TILE` (96), `R = vis + 10` (106), `rIn = max(8, vis − 14)` (82), `rFull = vis + 6` (102); gradiente radial com paradas `0 → 1`, `rIn/R → 1`, `rFull/R → 0`, `1 → 0`; preencher o círculo de raio `R`. **Não** existe buraco local para morto/espectador (`S.local.active === false`).
   - **Luz do projétil**: para **cada projétil em voo** (de qualquer jogador/bot, previsto ou remoto), `drawImage(luz-projetil.svg, px−48, py−48, 96, 96)` com `globalAlpha = 1` — o gradiente do SVG (1 no centro → 0 na borda) vira o perfil do furo (até 45% do raio com quase toda a luz, 55% de transparência a 74% do raio, zero em 1 bloco). Vários projéteis somam furos naturalmente.
   - **Brilho da arma**: para **cada jogador/bot** com arma em cena (todos, não só o local), `drawImage(brilho-arma.svg, capX−s/2, capY−s/2, s, s)` com `s = 22` e α 1 (atirando, primeiros 160 ms) ou `s = 20` e α 0,95 (parado/andando), na âncora `cap` (§3). Furo de ~10–11 px de raio.
   - Esses furos de projétil/arma valem **sempre**, inclusive quando o jogador local está morto ou é espectador (sem visão local, mas com os pontos de luz dos outros atravessando a escuridão).
   - Zere `globalAlpha = 1` e volte para `source-over` no fim.
4. **Composição**: `ctx.drawImage(darkCv, 0, 0, W, H)` com `source-over` no canvas principal (o `ctx` está em px lógicos com transform de `dpr`). Nada de `filter`, nada de ler pixels.
5. **Depois da escuridão** (por cima), para todos os projéteis/armas/impactos/desintegrações:
   - **luz do projétil** (`luz-projetil.svg` 96 px, `lighter`, α 0,42 ± pulso);
   - **brilho da arma** (núcleo `brilho-arma.svg` 18/22 px α 0,95/1,0 + halo 30/38 px `lighter` α 0,26/0,34);
   - **FX**: rastro (`lighter` α 0,85–0,90), projétil (base 56 px + `lighter` 58 px α 0,30), muzzle (56 px + `lighter` 62 px α 0,28; ou α por quadro da tabela §2.6), impacto (120 px + `lighter` 128 px α 0,30), contorno (base + `lighter` α 0,33–0,35), desintegrar (108 px + `lighter` α da tabela §2.8).
6. **Camada de baixo** (antes da escuridão): os mesmos FX em passada base (contorno, desintegrar, impacto, rastro, projétil, muzzle) para que os furos de luz os revelem (o projétil aparece dentro do próprio furo de 48 px; o alvo desintegrando aparece dentro da visão local). O `brilho-arma` não precisa de passada base: ele existe como furo (máscara) e como brilho acima da escuridão.
7. **Ordem de composição no laboratório**: mundo → FX base (Revenante) → escuridão offscreen com furos → FX acima + bloom → feixes da gema (`drawGemBeams`, inalterado).

### 6.2 Pseudocódigo (substitui `drawLabVision`)

```js
// ---------- estado do módulo ----------
let darkCv = null, darkCtx = null, darkW = 0, darkH = 0;
function ensureDark(wPhys, hPhys) {
  if (!darkCv) { darkCv = document.createElement('canvas'); darkCtx = darkCv.getContext('2d'); }
  if (darkW !== wPhys || darkH !== hPhys) { darkW = darkCv.width = wPhys; darkH = darkCv.height = hPhys; }
  return darkCtx;
}

function drawLabVision(now) {
  const ls = labLocalState(now);
  if (!ls) return;
  const dark = Math.max(0, Math.min(1, Number(ls.st.darkness) || 0));
  if (dark <= 0.002) return;
  const tiles = (ls.lab && ls.lab.visibilityTiles > 0)
    ? Number(ls.lab.visibilityTiles)
    : (RULES && RULES.LAB_VISIBILITY_TILES > 0 ? RULES.LAB_VISIBILITY_TILES : 2);

  const d = ensureDark(Math.round(W * dpr), Math.round(H * dpr));
  d.setTransform(1, 0, 0, 1, 0, 0);
  d.globalCompositeOperation = 'source-over';
  d.globalAlpha = 1;
  d.clearRect(0, 0, darkW, darkH);
  d.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 1) escuridão cheia
  d.fillStyle = 'rgba(2, 5, 10, ' + dark.toFixed(3) + ')';
  d.fillRect(0, 0, W, H);

  // 2) furos
  d.globalCompositeOperation = 'destination-out';

  // 2a) visão local (2 casas) — só para jogador vivo/ativo
  const L = S.local;
  if (L && L.active) {
    const vis = tiles * TILE;
    const R = vis + 10, rIn = Math.max(8, vis - 14), rFull = vis + 6;
    const cx = Math.max(0, Math.min(W, Number(L.x) || 0));
    const cy = Math.max(0, Math.min(H, Number(L.y) || 0));
    const g = d.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(rIn / R, 'rgba(0,0,0,1)');
    g.addColorStop(rFull / R, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.beginPath(); d.arc(cx, cy, R, 0, Math.PI * 2); d.fill();
  }

  // 2b) luz do projétil: 96×96 (raio 48 = 1 bloco) em CADA projétil em voo
  if (REV_FX.luz && REV_FX.luz.complete) {
    d.globalAlpha = 1;
    for (const p of revProjectilesVisiveis()) {        // { x, y } em px lógicos
      d.drawImage(REV_FX.luz, p.x - 48, p.y - 48, 96, 96);
    }
  }

  // 2c) brilho da arma: 20–22 px em CADA jogador/bot (todos, sempre)
  if (REV_FX.brilho && REV_FX.brilho.complete) {
    for (const w of revArmasVisiveis()) {              // { x: capX, y: capY, firing }
      const s = w.firing ? 22 : 20;
      d.globalAlpha = w.firing ? 1 : 0.95;
      d.drawImage(REV_FX.brilho, w.x - s / 2, w.y - s / 2, s, s);
    }
  }
  d.globalAlpha = 1;
  d.globalCompositeOperation = 'source-over';
  d.setTransform(1, 0, 0, 1, 0, 0);

  // 3) compõe a escuridão sobre a arena
  ctx.drawImage(darkCv, 0, 0, darkW, darkH, 0, 0, W, H);
}
```

`revArmasVisiveis()` devolve a âncora `cap` de cada jogador/bot vivo (para o local, use a posição/facing atuais; para remotos, a última posição/facing interpolados do snapshot; opcional: ignore o bob de ±1 px). `revProjectilesVisiveis()` devolve o centro de cada projétil Revenante em voo no quadro.

### 6.3 Encaixe em `drawArena` (sem tremor)

```js
// ... dentro de drawArena, depois de ctx.restore() (fora do translate do shake):

revFxBase(now);                 // 1) FX base: contorno, desintegrar, impacto, rastro, projétil, muzzle
if (labEscuroAtivo(now)) {      // 2) laboratório escuro (labLocalState + darkness > 0.002)
  drawLabVision(now);           //    escuridão offscreen + furos (visão local, luz 96 px, brilho 20–22 px)
}
revFxGlow(now, dtMs);           // 3) brilho da arma (todos), luz aditiva do projétil e 2ªs passadas 'lighter'
drawGemBeams(now, ev);          // inalterado
```

Em mapas sem escuridão, `revFxBase` + `revFxGlow` são chamados em sequência (sem a etapa 2): o resultado é o mesmo com uma única diferença — não há furos revelando os FX. Manter os FX fora do bloco de tremor evita desalinhar os furos (que são desenhados sem tremor) dos sprites revelados por eles.

### 6.4 Cena clara (mapas normais)

Nenhuma escuridão é criada; a ordem por quadro é:

1. mundo (fundo, paredes, tijolos, bombas, jogadores, chamas, partículas, FX de eventos);
2. `revFxBase` (contorno → desintegrar → impacto → rastro → projétil → muzzle, com `source-over`);
3. `revFxGlow` (brilho da arma de todos, luz aditiva do projétil, segundas passadas `lighter`).

O preview `preview-cena-clara.png` mostra os 4 momentos (disparo, voo, impacto, desintegração + contornos) com as artes reais do Revenante.

---

## 7. Paleta

| Token | Hex | Uso |
|---|---|---|
| Tinta | `#042130` | contorno escuro dos sprites, leitura em fundo claro |
| Tinta 2 | `#031b28`, `#03202f`, `#04283a` | contornos internos, sombras de barras de glitch |
| Azul profundo | `#06344d` | base do corpo do projétil, aletas, tampa traseira |
| Azul médio | `#0a5d80`, `#0a6b8c`, `#0a8fce`, `#0a9bd6`, `#0e8fbe` | gradientes, sombras/arcos, halo externo |
| Ciano | `#19d7ff`, `#22d8ff` | linha do contorno, filamentos, anéis, luz |
| Ciano claro | `#5ff3ff`, `#8ff8ff`, `#b8fbff` | plasma, faíscas, núcleos, letreiros |
| Gelo | `#c4fdff`, `#eaffff` | núcleo claro, highlight, tampa ciano da arma |
| Branco | `#ffffff`, `#f2ffff` | pontos quentes, estrelas, flashes |
| Acento da prévia | `#ff6e6e` / glows das artes | só nas artes do personagem; não faz parte dos VFX |

Regra de contraste: todo VFX tem contorno/estrutura escura (`#042130`/`#031b28`) **ou** halo forte o bastante para se destacar em fundo claro (ver `preview-projetil.png`, `preview-impacto.png`, `preview-desintegrar.png`, lado "fundo claro").

---

## 8. Ordem de desenho completa (por quadro)

1. Fundo + tabuleiro (`boardCanvas`) — existente.
2. Marcadores de parede, prévia de encolhimento, camada de ambiente (`storm`), power-ups, prévia de carga, bombas, prévia de mira, fantasmas de blink, **jogadores**, chamas, partículas, FX de raio (`drawBoltFx`) — existente, dentro de `ctx.save(); ctx.translate(shake)`.
3. `ctx.restore()` → sem tremor.
4. `revFxBase(now)`:
   1. contornos (tijolo 64 px; anéis ocos de bombas/personagens) — atrás/antes do efeito;
   2. tijolo/bomba/personagem em fade (quando o alvo não for desenhado em fade pelo próprio mundo);
   3. `desintegrar-sheet.svg` (108–112 px);
   4. `impacto-sheet.svg` (120 px);
   5. `rastro.svg` (84×42, atrás do projétil);
   6. `projetil.svg` (56 px);
   7. `muzzle-sheet.svg` (56 px, âncora (32,32));
   8. (a ser revisto no §6: no laboratório escuro tudo isso fica **abaixo** da escuridão e é revelado pelos furos).
5. `drawLabVision(now)` (laboratório escuro): escuridão offscreen com furos de visão local, luz do projétil (96 px) e brilho da arma (20–22 px); composição `source-over`.
6. `revFxGlow(now, dtMs)`:
   1. luz aditiva do projétil (`luz-projetil.svg` 96 px, `lighter`, α 0,42);
   2. brilho da arma de todos: núcleo 18/22 px (`source-over`) + halo 30/38 px (`lighter`);
   3. 2ªs passadas `lighter` de: rastro (α 0,85–0,90 no escuro), projétil (58 px, α 0,30), muzzle (62 px, α 0,28 ou tabela §2.6), impacto (128 px, α 0,30), contorno (α 0,33–0,35), desintegrar (α da tabela §2.8).
7. `drawGemBeams(now, ev)` — existente.
8. HUD/overlays — existente.

---

## 9. Desempenho e acessibilidade

- **Tamanho**: 8 SVGs, 170.687 bytes no total (o maior é `desintegrar-sheet.svg`, ~95 KB). Sem dependências externas.
- **Pré-carga**: crie os `Image` uma vez (ex.: `REV_FX = { projetil: load('assets/fx/revenante/projetil.svg'), ... }`), em paralelo com os sprites de FX existentes (`FxSprites` em `05a-fx-sprites.js`). Verifique `img.complete && img.naturalWidth > 0` antes de desenhar; se ainda não carregou, pule o efeito sem erro.
- **Rasterização**: mantenha os tamanhos fixos de desenho (56, 64, 84×42, 96, 18/22/30/38, 108–112, 120–128). Variar o tamanho a cada quadro força o navegador a re-rasterizar o SVG. Não use `ctx.filter`.
- **Sheets**: sempre `drawImage(img, f·cell, 0, cell, cell, dx, dy, dw, dh)` (9 argumentos) — sem canvas intermediário, sem clip. Os quadros são justapostos sem gap (64 px no muzzle; 128 px nas demais).
- **Escuridão**: 1 canvas offscreen reutilizado (nunca criar por quadro); por quadro = 1 `clearRect` + 1 `fillRect` + 1 gradiente + `(P + N)` `drawImage` em `destination-out` + 1 `drawImage` de composição. Com 4 projéteis e 8 jogadores são ~14 drawImages — barato. Não use `getImageData`/`putImageData`.
- **Contornos**: pré-renderize os anéis/silhuetas (Receita A) e guarde em cache (limite ~48 entradas; limpe tudo ao estourar). Nunca use `shadowBlur` por quadro em vários alvos — o brilho já vai assado no canvas de contorno.
- **Sem alocações por quadro**: mantenha listas de efeitos ativos com capacidade fixa (ex.: 32 muzzles, 32 impactos, 16 desintegrações, 64 projéteis, 64 brilhos) e remova os expirados por troca no próprio array (`swap-pop`). `now` vem do `rAF`; limite `dt` a ~100 ms para não disparar rajadas após troca de aba.
- **Blend**: `lighter` só nas segundas passadas e nas luzes (1–2 por projétil, 1 por arma, opcionalmente 1 por impacto/desintegração). Base sempre `source-over`.
- **Orçamento típico por quadro** (cena cheia): 4 projéteis × 4 draws + 8 armas × 3 draws + 3 impactos × 2 + 2 desintegrações × 2 + 2 contornos ≈ 50 `drawImage` — mesma ordem de grandeza dos FX atuais.
- **`prefers-reduced-motion` / `MapFx.reduced()`** (ver `05b-map-fx.js`, linha ~650): sem 2ªs passadas `lighter`, sem halo da arma, sem rastro, sem pulso de luz; manter núcleo do brilho da arma, furo de luz (legibilidade), muzzle (telegrafia de 160 ms), impacto e desintegração/contorno/fade (informação de estado), sem tremor de tela.
- **Acessibilidade visual**: o brilho da arma é o único indicador luminoso permanente do Revenante — não o condicione a movimento ou a estar atirando; todos os efeitos têm duração finita (máx. 680 ms) e o alvo em desintegração some por completo (α 0 em u = 1).

---

## 10. Integração sugerida no código atual (referência; nada alterado nesta entrega)

| Onde | O que fazer |
|---|---|
| Carregamento (junto de `FxSprites`) | carregar os 8 SVGs de `assets/fx/revenante/` em `REV_FX` |
| `BOT_ART_FIT` (`22d-canvas-personagens.js`, linhas 10–15) | adicionar `revenante: { size: 62, dx: -0.5, dy: -0.66 }` (sugestão) |
| `drawPlayer` (`22e-canvas-efeitos.js`, ~429–448) | aplicar o fade `(1−u)^1,3` ao sprite durante a desintegração; opcional guardar `lastBy`/facing para o contorno |
| `drawBombs` / tijolo | aplicar o mesmo fade quando houver desintegração ativa; para tijolo, redesenhar o tile em fade na camada de FX |
| `drawArena` (`22f-canvas-fogo.js`, ~300–367) | chamar `revFxBase(now)` antes de `drawLabVision(now)` e `revFxGlow(now, dtMs)` depois (fora do bloco de tremor), antes de `drawGemBeams` |
| `drawLabVision` (~260–295) | trocar o preenchimento direto por escuridão offscreen + furos (§6.2) |
| Eventos de disparo/colisão | criar `{ tipo: 'muzzle', x: capX, y: capY, rot, t0 }` e `{ tipo: 'impacto', x, y, t0 }` / `{ tipo: 'desintegrar', alvo, x, y, t0 }` (pilhas curtas e reutilizáveis) |

Não é necessário mudar servidor, protocolo ou snapshots: todos os efeitos derivam de eventos/estado já existentes no cliente (posição, direção, disparo, colisão).

---

## 11. Validação dos SVGs

Script de checagem próprio (fora do repositório) executado sobre os 8 arquivos:

- XML bem formado (`XmlDocument`), raiz `<svg>`, termina com `</svg>`;
- `width`/`height` iguais ao `viewBox` (`0 0 W H`), `role="img"`, `aria-label` em português não vazio;
- proibidos: `<script>`, `<image>`, `<foreignObject>`, `<iframe>`, `<audio>`, `<video>`, `<animate>`, `<set>`, `<use>`, `<a>`, atributos `href`/`xlink:href` e `on*`;
- sheets: quantidade e posição dos grupos de quadro (`translate(i·cell 0)`): `muzzle-sheet.svg` 6 grupos de 64 px; `impacto-sheet.svg` e `desintegrar-sheet.svg` 8 grupos de 128 px;
- ids únicos dentro de cada arquivo.

Resultado: **8/8 OK, 0 falhas, 170.687 bytes**.

| Arquivo | Bytes | Dimensão | Quadros |
|---|---:|---|---:|
| `projetil.svg` | 7.325 | 128×128 | — |
| `rastro.svg` | 2.744 | 128×64 | — |
| `luz-projetil.svg` | 877 | 256×256 | — |
| `brilho-arma.svg` | 787 | 64×64 | — |
| `contorno-tijolo.svg` | 2.748 | 128×128 | — |
| `muzzle-sheet.svg` | 13.241 | 384×64 | 6 × 64×64 |
| `impacto-sheet.svg` | 47.486 | 1024×128 | 8 × 128×128 |
| `desintegrar-sheet.svg` | 95.479 | 1024×128 | 8 × 128×128 |

Observação: `node scripts/check-characters.js` falha **antes** de chegar aos assets, por um contrato de mapas pré-existente e alheio a esta entrega (`src/server/config.js:12` — `laboratorio-abandonado: theme.json diverge do registro em "description"`). A subpasta `public/assets/fx/revenante/` não interfere nesse script.

---

## 12. Previews (validados visualmente)

Todos em `docs/revenante/vfx/`, gerados com Chrome headless a partir de HTML/Canvas próprios (fora do repositório):

| Arquivo | O que mostra |
|---|---|
| `preview-projetil.png` | `projetil.svg` + `rastro.svg` em fundo escuro e claro: 256/128/72/56 (jogo)/48/36 px, rotações por direção a 56 px, rastro + projétil com `lighter` |
| `preview-muzzle.png` | `muzzle-sheet.svg` 2× (384×64 → 768×128), os 6 quadros a 64 px (f0–f5 com tempos), rotações a 56 px em fundo escuro e claro |
| `preview-impacto.png` | `impacto-sheet.svg` 1,25×, 8 quadros a 96 px em fundo escuro e claro (f0–f7 com tempos) |
| `preview-desintegrar.png` | `desintegrar-sheet.svg` 1,25×, 8 quadros a 96 px em fundo escuro e claro (f0–f7 com tempos) |
| `preview-contorno.png` | `contorno-tijolo.svg` a 192/128/64 px; recorte a 64/56/52/48 px sobre tijolo de 48 px; sequência de fade-out |
| `preview-luz-armas.png` | `luz-projetil.svg` (200/96/48 px) e `brilho-arma.svg` (128/22/20/18/16 px) em fundo escuro e claro, com os tamanhos de jogo lado a lado |
| `preview-cena-escura.png` | Composição no laboratório escuro (672×576 lógicos, DPR 2), em 2 painéis: **A** só furos de luz (escuridão offscreen + visão local 2 casas + luz do projétil 96 px + brilho de arma 20–22 px); **B** composição final com FX acima da escuridão + bloom aditivo. Três Revenantes (artes reais): jogador local, atirador e um bot fora da visão que só se denuncia pelo brilho da arma |
| `preview-cena-clara.png` | Composição em cena clara (1248×576 lógicos): 1 disparo (muzzle no cano + brilho da arma), 2 voo (projétil + rastro + luz, duas direções), 3 impacto em parede, 4 desintegração + contorno em tijolo, bomba comum, bomba congelada e personagem |

Os previews usam as artes reais `public/chars/revenante-{direita,esquerda,cima,baixo}.svg` com o fit sugerido; o tijolo, as bombas e o cenário são ilustrativos da prévia (mesma geometria de 48 px por tile).

---

## 13. Referências

- `AGENTS.md` — regras do projeto.
- `src/client/22f-canvas-fogo.js` — `drawLabVision` (linhas ~260–295) e `drawArena` (~300–367).
- `src/client/22e-canvas-efeitos.js` — `drawPlayer` (~429–448), buffs e FX de personagem.
- `src/client/22d-canvas-personagens.js` — `BOT_ART_FIT` (linhas 10–15).
- `src/client/05a-fx-sprites.js` — padrão de carregamento/cache de sprites de FX (`FxSprites`).
- `src/client/05b-map-fx.js` — `MapFx.reduced()` (linha ~650) e usos de `lighter`/`source-over`.
- `shared/characters.js` e `scripts/check-characters.js` — manifesto/checagem de personagens.
- `docs/mapas/animacoes-e-fx.md`, `docs/efeitos-mapa/agente1-fogo.md`, `docs/efeitos-mapa/agente3-caveira.md` — padrões de FX e documentação de efeitos existentes.
- `public/chars/revenante-{direita,esquerda,cima,baixo}.svg` — artes direcionais 128×128 do Agente Arte (origem das âncoras do cano).
- `public/assets/fx/revenante-blast-sheet.svg` — explosão de bomba do Revenante (Agente Arte); não faz parte desta entrega e não foi tocado.
