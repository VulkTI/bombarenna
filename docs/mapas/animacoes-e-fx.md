# Animações e FX dos mapas — direção de arte e regras técnicas

> **Status (v1.8.0):** a base está no código (registro `event`/`fx`, constantes e cronograma em `shared/rules.js`, servidor em `src/server/arena-events.js`, gema/ambiente procedurais e VFX do raio em `public/game.js`). A gema da Arena Voltaica tem 3 sprites (ociosa/carga/descarga, 256 px por quadro) e os fundos de partida foram limpos (gema/anéis/raios pintados e estáticos removidos, céu/aro/santuário/pedestais reconstruídos, destroços recortados em `fx/debris-sheet.webp`) por `scripts/clean-arena-voltaica-art.py`; as gemas secundárias (torre direita, moinho, pedestais do retrato) e os destroços flutuantes são animados pelo `MapFx` (100% visuais). O único evento especial é o **Raio da Arena Voltaica** (`voltaic-gem`, Arena Voltaica); a antiga **Descarga da Gema** foi substituída na v1.8.0 (sem `gemStrike`, `crystalWalls`, `crystal-tile`/`rune-cell`, `GEM_*`/`buildEventTimes`). O antigo evento de **Paredes Azuis** (`walls`) foi removido por completo na v1.7.1; `normalizeEvent`/`eventFor` devolvem `null` para mapas sem evento (Campos Gramados tem `event: null` e só o fechamento em anéis); em Campos Gramados o **moinho da arte de partida é animado pelo `MapFx`** (`fx.windmill` + `fx/windmill-rotor.webp`): as velas saíram dos JPGs de partida (torre sólida, com eixo no lugar) e giram no cubo da torre (lobby e miniatura seguem com o moinho estático). O que este documento guia é a **direção de arte** e os **extras opcionais** de artista/animador (sprites, loops de lobby), além de registrar as regras técnicas que qualquer evolução deve respeitar.
> **Público:** artista/animador e sessões futuras de código (cliente e servidor).
> **Relacionados:** `docs/mapas/raio-arena-voltaica.md`, `docs/mapas/campos-gramados.md`, `shared/rules.js`, `shared/maps.js`, `src/server/arena-events.js`, `public/game.js`, `public/style.css`.

## 0. O que já existe hoje (para não confundir com o alvo)

| Item | Estado real no repositório |
| --- | --- |
| `BOLT_WARN_MS = 2000`, `BOLT_BASE_INTERVAL_MS = 5000`, `BOLT_MIN_INTERVAL_MS = 2000`, `BOLT_INTERVAL_DECAY = 0.8`, `BOLT_END_GUARD_MS = 3000`, `BOLT_BASE_SUPERCHARGED_MS = 6000`, `BOLT_SPEED_BONUS = 1.5`, `BOLT_CD_REDUCTION = 0.3`, `BOLT_STUN_MS = 1000`, `BOLT_SHOCK_MS = 3000`, `BOLT_SHOCK_SLOW = 0.5`, `BOLT_WEAK_BELOW = 7`, `NUKE_DAZE_MS = 3000`, `NUKE_DAZE_MIN = 0.01`, `NUKE_DAZE_MAX = 0.20`, `buildBoltSchedule(limitMs)` | **Existem** em `shared/rules.js` e são usados pelo servidor, pelo cliente e pelos testes. Removidos na v1.8.0: `GEM_WARN_MS`, `GEM_CADENCE_MS`, `GEM_END_GUARD_MS`, `GEM_FORK_MAX_CELLS`, `buildEventTimes`. Não há constantes de paredes azuis (`WALL_*` removidas na v1.7.1). |
| `event` e `fx` em `shared/maps.js` | **Existem**: `EVENT_KINDS = ['voltaic-gem']`, `normalizeEvent` (devolve `null` para kind ausente/inválido, inclusive `'walls'`), `eventFor`, `mergeTheme` (devolve `event` e `fx`). Arena Voltaica: `event = { kind: 'voltaic-gem', name: 'Raio da Arena Voltaica' }` (só 2 campos) + `fx = { ambient: 'storm', gem: {x:50,y:11.5,portraitY:12.5,color:'#ffb23e',glow:'#a77bff'}, sprites: { gemIdle: 'fx/gem-idle-sheet.webp', gemCharge: 'fx/gem-charge-sheet.webp', gemDischarge: 'fx/gem-discharge-sheet.webp', boltArrive: 'fx/bolt-arrive-sheet.webp', boltBurst: 'fx/bolt-burst-sheet.webp', boltBurstSingle: 'fx/bolt-burst-single-sheet.webp', boltMark: 'fx/bolt-mark-sheet.webp' } }`. Campos Gramados: `event: null` (sem evento especial) + `fx = { ambient: 'meadow', sprites: { butterfly: 'fx/butterfly-sheet.webp', pollen: 'fx/pollen-sprite.webp', windmillRotor: 'fx/windmill-rotor.webp' }, windmill: { spriteKey: 'windmillRotor', hub: 0.855, rotor: 1.30, speed: 0.8, phase0: 0.34, wide: { cx: 0.882, baseY: 0.398, h: 0.228 }, portrait: { cx: 0.775, baseY: 0.2435, h: 0.116 } } }`. `fxAssetUrl(map, rel)` resolve a URL relativa à pasta do mapa (`/assets/maps/<id>/<rel>`). |
| Eventos no servidor | `src/server/arena-events.js` tem só `EVENT_KINDS['voltaic-gem']` (o `walls` foi removido na v1.7.1): `pickBoltTarget` (sorteio uniforme no miolo), `fireBolt` (cruz forte × alvo único fraco, `applyShock`/`applySupercharged`/`cutSupercharged` injetados), fila `ev.pending`, `createRoundEvents`/`updateArenaEvents` e `arenaEventInfo` (`strikes`). Mapa sem evento gera `kind: null`, `plan: []`, `pending: []`, `warnMs: 0` (e `total: 0`, `nextIn: null`). O fechamento em anéis continua global. |
| Gema, raio e ambiente no cliente | **Existem**: `MapFx` desenha no canvas `#mapFx` a gema (`gemIdle`/`gemCharge`/`gemDischarge` via `FxSprites`, 12/16/12 quadros de 256 px, fallback num losango âmbar procedural) cercada por 3 anéis orbitais procedurais (dourado, lilás/azul com runas e fio dourado externo com cometa; metade de trás atrás da gema, metade da frente por cima). As fases das órbitas são integradas por `dt` (≤ 50 ms): na ociosa giram devagar; com `strikes.pending` a gema clareia/cresce, o halo reforça e os anéis aceleram (~2,4×); no impacto (`MapFx.strike(now)`) há clarão branco (~650 ms), sprite de descarga e anéis no pico (~4,2×), com retorno suave ao ocioso em ~900 ms. Pausa/limpa fora da tela de jogo, com `.modal:not(.hidden)` ou `prefers-reduced-motion`; congela sem avançar as órbitas com aba oculta ou `#overlay` de fim de rodada visível. `drawAmbient` desenha `storm` (chuva diagonal, brasas, arcos elétricos, relâmpago curto) e `meadow` (riscos de vento, pétalas, pólen procedural + sprite `pollen`, duas borboletas com `butterfly-sheet`, fallback procedural) no canvas da arena, em pausa com `prefers-reduced-motion`, modal aberto ou `#overlay` visível. O impacto do raio (`fx boltStrike`) é desenhado por `drawBoltFx` **por cima do tabuleiro**: chegada `boltArrive` (3 quadros, 180 ms) + explosão `boltBurst`/`boltBurstSingle` (8 quadros, 440 ms), com fallback procedural branco; a marcação de 2 s usa `boltMark` + fallback procedural branco (`drawBoltMark`). O **raio que sai da gema até o bloco alvo** é uma polilinha branco/prateada (`MapFx.beamPath`/`MapFx.boltBeams` + `strokeGemBolt`) que aparece **somente no impacto** (`S.boltFx`, ~640 ms, com ramificações; nada saindo da gema durante a marcação). A polilinha é calculada em coordenadas de tela e desenhada em duas camadas com a mesma geometria: `#mapFx` (trecho fora da arena, atrás do conteúdo) e o canvas da arena via `drawGemBeams` (trecho sobre o tabuleiro, por cima de tudo e sem tremor), emendando na borda superior da arena. `drawBoltAuras` desenha as auras procedurais (faíscas brancas do Supercharged, estrelas/faíscas prateadas do Shock e do Atordoamento). **Moinho (Campos Gramados):** `MapFx` desenha o sprite `windmillRotor` (1024×1024 RGBA, eixo no centro) girado sobre o cubo da torre (`drawWindmill`), com a mesma âncora `cover` da arte (16:9 na largura, 9:16 no retrato): `hubX = x + art.cx·w`, `hubY = y + (art.baseY − wm.hub·art.h)·h`, lado `wm.rotor·art.h·h`; a fase avança por `dt` limitado (`rotorPhase += dt·0,001·speed`, `speed = 0,8 rad/s`), começa em `phase0` e é recortada fora da tela. É 1 sprite por frame; sem o WebP nada é desenhado e o eixo pintado na torre aparece. |
| `theme.json` em runtime | **Nunca é lido** pelo cliente nem pelo servidor. A fonte única é `shared/maps.js`; o `theme.json` de cada mapa é espelho/documentação conferido pelos testes. |
| Arte dedicada (sprites) | **Arena Voltaica:** `scripts/gen-bolt-fx.py` gera `bolt-arrive-sheet.webp` (384×128, 3 quadros de 128×128), `bolt-burst-sheet.webp` (1536×192, 8 quadros de 192×192), `bolt-burst-single-sheet.webp` (512×64, 8 quadros de 64×64), `bolt-mark-sheet.webp` (512×64, 8 quadros de 64×64) — todos 100% branco/prateado, WebP com alfa, determinísticos; `scripts/gen-fx-sprites.py` gera os sprites da gema (WebP com alfa, lossy q92, 256×256 por quadro): `gem-idle-sheet.webp` (12 quadros, 3072×256, ~113 KB), `gem-charge-sheet.webp` (16 quadros, 4096×256, ~190 KB) e `gem-discharge-sheet.webp` (12 quadros, 3072×256, ~133 KB), além de `butterfly-sheet.webp` (6 quadros de 64×64) e `pollen-sprite.webp` (16×16) de Campos Gramados; `scripts/gen-campos-art.py` gera `fx/windmill-rotor.webp` (1024×1024 RGBA, 4 velas + cubo com a mesma paleta/correção de cor da arte de partida e o véu escuro do `.map-bg::after` embutido, q≈92). `scripts/clean-arena-voltaica-art.py` gera os fundos de partida limpos da Arena Voltaica (`match-ultrawide.jpg` 2048×864 e `match-portrait.jpg` 1080×1920, santuário de asas vazio). **Removidos na v1.8.0:** `crystal-tile.webp` e `rune-cell.webp`. Todos ligados por `fx.sprites` e carregados por `FxSprites` (`public/game.js`), com fallback procedural quadro a quadro se o arquivo não carregar. **Ainda não entregues (opcionais):** loops de lobby `.webm` (por isso os fundos de lobby seguem estáticos). |

---

## 1. Contrato do registro (como está em `shared/maps.js`)

```js
// Arena Voltaica
event: normalizeEvent({ kind: 'voltaic-gem', name: 'Raio da Arena Voltaica' }),
fx: {
  ambient: 'storm',
  gem: { x: 50, y: 11.5, portraitY: 12.5, color: '#ffb23e', glow: '#a77bff' }, // x/y/portraitY em % da arte de fundo
  // Gemas secundárias (100% visuais; x/y/r em px da arte 2048x864 wide ou 1080x1920 retrato):
  // aim = direção média do raio roxo visual em graus (0=direita, -90=cima); spread = leque;
  // ev = [espera inicial (s), intervalo base no início da rodada (s), jitter (s)].
  gems: [
    { id: 'tower3', art: 'wide', x: 1668, y: 246, r: 14, aim: -90, spread: 85, ev: [3.5, 17, 5] },
    { id: 'wheel', art: 'wide', x: 1928, y: 416, r: 30, aim: 180, spread: 85, ev: [6.5, 19, 5] },
    { id: 'pedL', art: 'portrait', x: 149, y: 1508, r: 17, aim: -65, spread: 70, ev: [2.5, 16, 5] },
    { id: 'pedR', art: 'portrait', x: 931, y: 1508, r: 17, aim: -115, spread: 70, ev: [4.5, 17, 5] },
  ],
  // Destroços flutuantes: [nome, centro x, centro y, largura, altura, origem x, origem y no atlas fx/debris-sheet.webp].
  debris: { wide: [/* 22 tuplas */], portrait: [/* 9 tuplas */] },
  sprites: {
    gemIdle: 'fx/gem-idle-sheet.webp', gemCharge: 'fx/gem-charge-sheet.webp', gemDischarge: 'fx/gem-discharge-sheet.webp',
    debris: 'fx/debris-sheet.webp',
    boltArrive: 'fx/bolt-arrive-sheet.webp', boltBurst: 'fx/bolt-burst-sheet.webp',
    boltBurstSingle: 'fx/bolt-burst-single-sheet.webp', boltMark: 'fx/bolt-mark-sheet.webp',
  },
},

// Campos Gramados
event: null,   // sem evento especial (v1.7.1): o mapa só tem o fechamento em anéis
fx: {
  ambient: 'meadow',
  sprites: { butterfly: 'fx/butterfly-sheet.webp', pollen: 'fx/pollen-sprite.webp', windmillRotor: 'fx/windmill-rotor.webp' },
  // Moinho animado na partida: âncoras em fração da arte (16:9 larga, 9:16 retrato);
  // hub = altura do eixo acima da base (em h); rotor = lado do sprite (em h); speed em rad/s.
  windmill: {
    spriteKey: 'windmillRotor', hub: 0.855, rotor: 1.30, speed: 0.8, phase0: 0.34,
    wide: { cx: 0.882, baseY: 0.398, h: 0.228 },
    portrait: { cx: 0.775, baseY: 0.2435, h: 0.116 },
  },
},
```

**Coordenadas do moinho (`fx.windmill`):** `cx`, `baseY` e `h` são frações da arte de fundo da partida (largura para `cx`, altura para `baseY`/`h`), calculadas com o mesmo `cover` do `.map-bg` (`coverRect`): o eixo fica em `baseY − 0.855·h` da arte. O sprite é quadrado de lado `1.30·h` da arte, centrado no eixo, e roda em `speed rad/s`. `theme.json` espelha os mesmos valores.

**Coordenadas da gema (`fx.gem`):** `x`, `y` e `portraitY` são **percentuais da imagem de fundo da partida** (origem no canto superior esquerdo):

- `x: 50` → centro horizontal; `y: 11.5` → 11,5% do topo no **`match-ultrawide.jpg`** (2048×864, 2,37:1); `portraitY: 12.5` → 12,5% do topo no **`match-portrait.jpg`** (1080×1920, 9:16).
- A âncora é o **centro visual da gema** (o ponto de onde partem halo, anéis e raios). `MapFx.gemAnchor()` reproduz o enquadramento `background-size: cover; background-position: center` usando a **proporção real** de cada arte (2048/864 na paisagem, 9/16 no retrato) — por isso a arte de Arena Voltaica deve manter essas proporções; em viewports muito baixos (celular deitado) a gema fica no mínimo a ~1,45·r da borda superior para não ser cortada. Em retrato, a âncora usa `portraitY`. **No layout de computador (paisagem, sem toque)**, se a arena cobre a âncora (janelas widescreen/baixas, ex.: 1357×632 com arena em y=47), `gemAnchor()` mantém a gema inteira no vão acima da arena (3 px de folga; meia-altura visual de 1,18·r, reduzindo `r` se o vão for curto, com piso de 8 px) — os raios continuam partindo da âncora efetiva; toque e retrato mantêm a fórmula original.
- **Implicação para a arte:** os fundos `match-ultrawide.jpg`/`match-portrait.jpg` da Arena Voltaica têm o santuário de asas **vazio** (a gema, os anéis, os raios e o brilho pintados foram removidos por `scripts/clean-arena-voltaica-art.py`, com céu/aro/santuário reconstruídos). Mantenha uma "zona de pouso" de céu limpo e calmo em volta de (50%, 11,5%) na arte larga e de (50%, 12,5%) no retrato, sem estrelas brilhantes ou relâmpagos pintados que briguem com a gema e os anéis procedurais.

**Tipos de evento:** `event` é opcional por mapa. O único `event.kind` existente é `voltaic-gem` (o **Raio da Arena Voltaica**, exclusivo da Arena Voltaica); o antigo `walls` (Paredes Azuis) foi removido na v1.7.1 e `normalizeEvent` devolve `null` para ele e para qualquer kind ausente/inválido. `eventFor('campos-gramados')` devolve `null`: **mapas sem evento não têm janela de evento especial** — a única mecânica de arena neles é o fechamento em anéis (`T/3` → `2T/3`), que é global e continua valendo para todos os mapas. Onde há `voltaic-gem`, o evento ocupa a janela `T/4` → `T − 3 s` (primeira marcação em `T/4`, primeiro impacto em `T/4 + 2 s`).

---

## 2. (a) Evento especial "Raio da Arena Voltaica" (Arena Voltaica)

| Campo | Valor |
| --- | --- |
| `kind` | `voltaic-gem` |
| Nome | `Raio da Arena Voltaica` (`event` só tem `kind` e `name`; o antigo selo com `icon`/`tone`/`pendingLabel`/`nextLabel` não existe mais) |
| Mapa | Arena Voltaica (único mapa com evento especial; Campos Gramados não tem evento — só o fechamento em anéis) |
| Constantes | `BOLT_WARN_MS 2000`, `BOLT_BASE_INTERVAL_MS 5000`, `BOLT_MIN_INTERVAL_MS 2000`, `BOLT_INTERVAL_DECAY 0.8`, `BOLT_END_GUARD_MS 3000`, `BOLT_BASE_SUPERCHARGED_MS 6000`, `BOLT_SPEED_BONUS 1.5`, `BOLT_CD_REDUCTION 0.3`, `BOLT_STUN_MS 1000`, `BOLT_SHOCK_MS 3000`, `BOLT_SHOCK_SLOW 0.5`, `BOLT_WEAK_BELOW 7`, `NUKE_DAZE_MS 3000`, `NUKE_DAZE_MIN 0.01`, `NUKE_DAZE_MAX 0.20` (`shared/rules.js`) |
| Cronograma | `buildBoltSchedule(limitMs)` → `{ firstMarkAt, strikes: [{ at, markAt, potency }] }`; `g(n) = max(2000, 5000 × 0,8^(n−1))`, `p(n) = g(n)/5000` (piso 0,4), 1ª marcação em T/4, 1º impacto em T/4 + 2 s, último impacto ≤ T − 3 s. 1:30 → 28 raios; 1:00 → 17; 2:00 → 40; 2:30 → 51; 3:00 → 62. |

### 2.1 Linha do tempo

1. **Rodada começa → `T/4` (ocioso):** a gema flutua na âncora com halo pulsando suavemente; nenhum efeito de jogo.
2. **`T/4` em diante:** `buildBoltSchedule(T)` agenda os raios. A cada raio, **2 s antes do impacto** o servidor sorteia uma casa uniforme dentro dos limites atuais do miolo (`pickBoltTarget`) e a coloca na fila `ev.pending`.
3. **Marcação (2 s):** destaque **branco pulsante** na casa alvo (`boltMark` ou fallback procedural branco); **sem feixe saindo da gema**, **sem prévia da cruz**, **sem selo no HUD**. A gema carrega enquanto há `strikes.pending`. Se houver mais de uma marcação encostada, todas são desenhadas. O raio da gema só aparece no impacto.
4. **Impacto (`fx boltStrike`):** chegada do raio (3 quadros, 180 ms) + explosão de raios brancos (8 quadros, 440 ms), anéis/faíscas brancas, tremor e som. Área = **cruz de 5 casas** se o miolo no impacto tem largura ≥ 7 e altura ≥ 7 (forte), ou **só a casa alvo** em 7×5/5×5 (fraco). **Nada é destruído ou transformado em parede**; Robô no alvo ganha Supercharged, não-Robôs na área levam Shock. Regras completas em `docs/mapas/raio-arena-voltaica.md`.

### 2.2 Quantos raios? (depende de `T`)

| Tempo limite `T` | 1ª marcação (`T/4`) | 1º impacto (`T/4 + 2 s`) | Último impacto | Raios |
| --- | --- | --- | --- | --- |
| 1:00 (60 s) | 15 s | 17 s | 55,81 s | 17 |
| 1:30 (90 s, padrão) | 22,5 s | 24,5 s | 85,31 s | **28** |
| 2:00 (120 s) | 30 s | 32 s | 116,81 s | 40 |
| 2:30 (150 s) | 37,5 s | 39,5 s | 146,31 s | 51 |
| 3:00 (180 s) | 45 s | 47 s | 175,81 s | 62 |

Em 1:30: impactos 24,5 s; 29,5 s; 33,5 s; 36,7 s; 39,26 s; 41,31 s; e 7–28 de 43,31 s a 85,31 s (2 em 2 s), com `p` = 100%, 80%, 64%, 51,2%, 40,96%, 40% (piso) e 40% daí em diante. Fortes = raios 1–10 (até o miolo 9×7); fracos = 11–28 (miolo 7×5/5×5). Tabela completa e efeitos por potência em `docs/mapas/raio-arena-voltaica.md` §2.

### 2.3 O que o código já faz (procedural + sprites)

- **Servidor → snapshot:** `event.strikes = { placed, total, pending: [{ x, y, in, potency, warnMs }], nextIn, marking, warnMs }`; `fx { k: 'boltStrike', x, y, cells:[{x,y}], robotHit, weak, potency }`; jogador com `supercharged`/`stunLeft`/`shockLeft`/`shockSlow`/`dazeLeft`/`dazeSlow`; bomba com `fuseMs`.
- **Gema (`MapFx`, canvas `#mapFx`):** 3 estados — **ociosa** (sprite `gemIdle` de 12 quadros em loop ~90 ms/quadro, flutuação/brilho suave; 3 anéis orbitais procedurais girando devagar com cometas, runas/diamantes e estrelas), **carga** enquanto há `strikes.pending` (sprite `gemCharge` de 16 quadros escolhido pelo nível de carga, gema mais clara/maior, halo mais forte, anéis ~2,4× mais rápidos e 3–6 arcos elétricos) e **descarga** no impacto (`MapFx.strike(now)`: sprite `gemDischarge` de 12 quadros em 900 ms, clarão branco de ~650 ms, anéis ~4,2× mais rápidos, retorno suave ao ocioso). As fases das órbitas são integradas por `dt` limitado a 50 ms (sem saltos ao mudar a velocidade ou retomar de pausa); a seleção de sprite prioriza descarga > carga > ociosa e cai num losango âmbar procedural se o WebP não carregar. Tamanho-base: `r = max(26, min(largura, altura da imagem coberta) × 0,05)`.
- **Gemas secundárias e destroços (`MapFx`, canvas `#mapFx`, 100% visuais):** as 4 gemas de `fx.gems` (2 no wide: topo da torre direita e cubo da roda; 2 no retrato: pedestais inferiores) são posicionadas convertendo px da arte para px de tela com o mesmo enquadramento `cover` do fundo (`artToScreen`; só a arte do viewport atual é desenhada). Em **ocioso** a gema flutua (seno suave), pulsa o halo e gira as 3 argolas orbitais + arcos durante a carga; em **evento** a máquina `idle → charge` (~1,2–1,9 s, sprite `gemCharge`) → `discharge` (900 ms, sprite `gemDischarge`, clarão) dispara um **raio roxo visual** (`drawVisualBolt`, ~700 ms, halo+violeta+núcleo claro, ziguezague re-sorteado a cada ~60 ms, 2 ramificações) que sai da gema para fora (`aim ± spread`, comprimento ~4,4–7×r) — **não mira casas nem altera o evento do servidor**. O intervalo entre eventos encolhe conforme a rodada avança (`roundProgress` por `ev.limitMs` e `S.snapAt`: até ~27% do base no fim, com jitter por gema/evento); cada rodada nova (mudança de `snap.round` ou entrada em `playing`) reinicia o agendamento — snapshots da mesma rodada (20 Hz renovando `S.snapAt`, ou `snap.map` mudando a cada tijolo) não resetam. Os **31 destroços** de `fx.debris` (22 wide + 9 retrato) usam os recortes do atlas `fx/debris-sheet.webp` (`FxSprites.get('debris')`) e flutuam para cima/baixo (seno, ~3,3–5,1 s, amplitude 1,4–6,5 px de tela) com culling fora da tela. Tudo pausa/limpa junto com o `MapFx` (modal, overlay, aba oculta, `prefers-reduced-motion`).
- **Marcação (`drawWallMarkers`/`drawBoltMark`, só `voltaic-gem`):** preenchimento branco leve que cresce com a aproximação, moldura branca pulsante, cantos prateados e o sprite `boltMark` (8 quadros, 70 ms/quadro, tamanho ≈ `TILE × (1,06 + 0,08 · pulse)`, alpha crescendo com o tempo) com fallback procedural (raio branco em zigue-zague).
- **Impacto (`fx.k === 'boltStrike'`):** `Sound.boltStrike()` (estalo `raio_atingir.ogg` na hora + trovão `trovao.ogg` 100 ms depois + `Sound.synth('gem')`; fallback sintetizado se o OGG ainda não decodificou), tremor `S.shake = 4.5` (fraco) ou `7.5` (forte), `MapFx.strike(now)`, raio cheio da gema até o bloco alvo (`drawGemBeams` + `#mapFx`, ~640 ms), dois anéis brancos/prateados no alvo, 12 (fraco) ou 22 (forte) faíscas `#ffffff`/`#f2f4f8`/`#d6dbe4`/`#b9c1cd`, e para cada casa vizinha da cruz um anel prateado + 6 faíscas; a animação em si roda em `drawBoltFx` **acima do tabuleiro** (inclusive sobre tijolos/paredes): `boltArrive` nos primeiros **180 ms** (3 quadros) e `boltBurst` (cruz, desenhado em `TILE × 4`, 4×4 casas, centro no alvo) ou `boltBurstSingle` (casa única, `TILE × 1,4`) pelos **440 ms** seguintes (8 quadros), com clarão radial branco aditivo; fallback procedural branco (zig-zague do alvo para cada casa + clarão) se o sprite não carregar.
- **Auras (`drawBoltAuras`, procedural):** Supercharged → halo branco-prateado + 7–12 faíscas brancas orbitando (com rabinho) ao redor do personagem; Shock → 5 estrelas/faíscas prateadas piscando ao redor; Atordoamento → 4 estrelas girando sobre a cabeça.
- **Sons:** o impacto toca o synth `'bolt'` e o synth `'gem'` (sem OGG novo).
- **HUD:** `#eventBadge` fica **totalmente oculto** enquanto o mapa é Arena Voltaica (ou em `voltaic-gem`); em mapas sem evento (`kind === null`, Campos Gramados) o selo continua mostrando só o fechamento em anéis.

### 2.4 Direção de arte do raio

- **Paleta:** **100% branco/prateado** — núcleo branco puro `#ffffff`, halo prateado `#e2e8f2`/`#c4ccda`, sem matiz laranja/azul/violeta (evita confusão com fogo/explosão de bomba e com as paletas dos personagens).
- **Chegada (`boltArrive`, 3 quadros):** raio vertical desce do topo até o centro da casa, afinando/abrindo em ramos; leitura instantânea mesmo em 128 px.
- **Explosão (`boltBurst`, 8 quadros 192×192):** descargas em cruz ligando o alvo aos 4 vizinhos ortogonais (4×4 casas no total, centro em 96,96); `boltBurstSingle` (8 quadros 64×64) para a casa única.
- **Marcação (`boltMark`, 8 quadros 64×64):** brilho/moldura branca pulsante, sem prévia da área do impacto.
- **Gema:** cristal facetado âmbar (`#ffb23e`) com núcleo luminoso quase branco, halo lilás (`#a77bff`), cercado por 3 anéis elípticos inclinados (dourado, azul/lilás com runas e fio dourado externo com cometa), leitura em ~28–40 px (celular) e ~48–64 px (desktop); ociosa flutua/pulsa, em carga clareia/cresce e acelera os anéis, na descarga pisca em branco e desacelera suavemente até a ociosa. Serve só como pista visual (sem texto no selo).
- **Segurança:** o clarão é local (sem flash de tela inteira); tremor ≤ 7,5 px; pisca da marcação abaixo de 3 Hz; o arco da gema ao alvo é um traço fino (sem flash de tela inteira) e some junto com o impacto (~640 ms).

---

## 3. (b) Camada ambiente na arena (canvas)

A camada ambiente é desenhada **só no canvas da arena** (`drawAmbient(now)`, chamada dentro de `draw()` depois do tabuleiro em cache e das marcações de evento, **antes** de power-ups, bombas, jogadores, chamas e partículas — nunca esconde nada que importe).

| `fx.ambient` | Mapa | Elementos | Cores | Orçamento sugerido |
| --- | --- | --- | --- | --- |
| `storm` | Arena Voltaica | **Hoje:** 14 traços de chuva diagonal lilás/azul (risquinhos com o desenho espelhado horizontalmente: descem para a direita e derivam para a esquerda) + 18 brasas/faíscas subindo com oscilação lateral e cintilação + 3 arcos elétricos curtos piscando junto às bordas (espelhados) + relâmpago curto e local no topo (espelhado) | chuva `rgba(196,156,255,α)` / `rgba(150,190,255,α)`; brasas âmbar `rgba(255,190,90,α)` e lilás `rgba(190,150,255,α)`; arco `rgba(196,156,255,α)`; relâmpago `rgba(222,198,255,α)` | ≤ 32 faíscas, ≤ 4 arcos |
| `meadow` | Campos Gramados | **Hoje:** 2 riscos de vento finos atravessando o tabuleiro (com brilho branco) + 5 pétalas/flores levadas pela brisa + 18 grãos de pólen procedurais (branco e âmbar-claro) + 9 pólen grande com o sprite `pollen` cintilando + 2 borboletas com o sprite sheet de 6 quadros `butterfly` (uma âmbar, uma com matiz azul; desenho procedural como fallback) | risco `rgba(226,255,198,α)` + branco; pólen `rgba(255,224,130,α)` / branco; borboletas `rgba(255,209,102,α)` e `rgba(140,214,255,α)` | ≤ 24 grãos (+ 9 sprites), ≤ 2 borboletas, ≤ 2 riscos |

- **Determinismo:** as posições são funções determinísticas do tempo (`t = now / 1000`) e do índice — não há estado acumulado, então pausar/voltar não "teleporta" partículas.
- **Cores:** apenas as da paleta do mapa / `fx.gem` / tokens do tema. Cores novas entram primeiro no registro (e no espelho `theme.json` + doc + teste).

---

## 4. (c) Desempenho e visibilidade — regras e situação no código

| Regra | Situação no código atual |
| --- | --- |
| 1. **Só desenhar o que está na tela (culling)** | Partículas são calculadas por módulo dentro de `W × H` (sempre visíveis, contagem fixa); a gema só é desenhada se `fx.gem` existir; `S.boltFx` só guarda os impactos em animação (~620 ms cada) e os remove ao terminar. |
| 2. **Pausar com a aba oculta (`document.hidden`)** | `MapFx.frame()` congela (zera `lastNow`, não avança as órbitas, as gemas secundárias nem os destroços e não redesenha) quando `document.hidden`; o rAF do jogo também é suspenso pelo navegador em abas ocultas. |
| 3. **Pausar fora da tela de jogo (`body[data-screen] !== 'game'`)** | `MapFx.frame()` limpa o canvas e sai se `S.screen !== 'game'` (inclusive o rotor do moinho); `drawAmbient()` só roda dentro de `draw()`, que só é chamado na tela de jogo. O CSS ainda mantém `.map-fx` com `display: none` fora de `game`. |
| 4. **Pausar com modal sobreposto** | Com `.modal:not(.hidden)`, `MapFx.frame()` limpa e sai quando há gema (Arena Voltaica); em Campos Gramados (só `fx.windmill`) **congela** (`lastNow = 0`, mantendo as velas paradas na última pose, sem sumir com o cenário). Com o `#overlay` de fim de rodada visível, congela (`lastNow = 0`, sem avançar as órbitas nem o rotor, mantendo o último quadro) e retoma de onde parou quando o overlay some. `drawAmbient()` sai se houver modal aberto, o `#overlay` visível, `prefers-reduced-motion` ou `document.hidden`. |
| 5. **`prefers-reduced-motion: reduce`** | `MapFx` observa o `matchMedia` (inclusive mudanças em tempo real): com movimento reduzido, limpa a gema, **desenha o rotor do moinho parado na pose `phase0`** (sem giro), `drawGemBeams()` não desenha o raio da gema e `drawAmbient()` não desenha nada. O CSS também zera animações/transições globalmente. |
| 6. **Tetos de partículas e custo** | Contagens fixas e baixas (`storm`: 14 traços + 18 brasas + 3 arcos; `meadow`: 2 riscos + 5 pétalas + 18 grãos + 9 sprites + 2 borboletas), sem `shadowBlur` por partícula; gema usa um gradiente radial por frame, 3 anéis orbitais em segmentos (com brilho aditivo e traço) e um sprite; impacto do raio usa no máximo 1 sprite + clarão radial + partículas/faíscas curtas por impacto. Manter os tetos da tabela do §3 como pior caso. |
| 7. **Reaproveitar as camadas existentes** | `bgCanvas` (piso), `boardCanvas` (cache do tabuleiro por `boardSig`), canvas principal da arena (onde `drawBoltFx` desenha o raio por cima de tudo) e `#mapFx` (canvas fixo de viewport, `dpr ≤ 2`) para a gema. `drawAmbient()` não invalida o cache do tabuleiro nem cria rAF/DOM próprio. |
| 8. **Nunca ler `theme.json` em runtime** | `game.js` usa só `shared/maps.js` (`mergeTheme`, `eventFor`, `fx`). `MapFx.configure(arenaFx)` recebe o `fx` do registro via `writeThemeVars`. |
| 9. **Sem interferência na jogabilidade** | Ambiente desenhado atrás de power-ups, bombas, jogadores e chamas; gema e marcações não bloqueiam toque/clique (`pointer-events: none`). O VFX do raio é puramente visual (desenhado por cima, sem colisão). |

---

## 5. (d) O que artista/animador pode entregar depois (opcional)

> **Status v1.8.0:** os sprites do Raio (`boltArrive`, `boltBurst`, `boltBurstSingle`, `boltMark`) e da gema (`gemIdle`, `gemCharge`, `gemDischarge`, 256 px) **já foram entregues e integrados**; em Campos Gramados, borboleta e pólen também. A arte de partida da Arena Voltaica foi limpa da gema pintada. Continuam opcionais e não entregues: os loops de lobby `lobby-bg-loop.webm` e o `lobby-fg-grass.webp` de parallax.

Tudo abaixo é **opcional e aditivo**: sem o arquivo, o jogo continua com a versão procedural (gema, marcação, raio, ambiente) ou com o JPG estático (fundos). Nenhum contrato atual muda: as chaves `thumb`, `lobbyBg`, `matchUltrawide` e `matchPortrait` e os campos `fx.gem` / `event` continuam iguais.

### 5.1 Formatos e cuidados

- **Sprite sheets:** WebP com transparência (lossless ou qualidade ≥ 90) ou PNG-32; grade uniforme, sem margem e sem espaçamento entre quadros (o código recorta por quadro), fundo transparente, pivô no centro do quadro. Uma linha (`N × 1`) é o mais simples.
- **Loops de fundo do lobby:** WebM (VP9, sem faixa de áudio) ou WebP animado; **sempre** acompanhados do JPG estático, que é o pôster, o fallback e a versão de `prefers-reduced-motion`. Sem áudio em nenhum caso.
- **Tudo em sRGB.** Sem texto, logo ou marca-d'água.

### 5.2 Tabela de entregáveis (entregues e opcionais)

| Entregável | Caminho (dentro de `public/assets/maps/<id>/fx/`) | Formato | Dimensão | Peso alvo | Observações |
| --- | --- | --- | --- | --- | --- |
| Gema — ociosa | `arena-voltaica/fx/gem-idle-sheet.webp` | WebP, alfa | 12 quadros de 256×256 (3072×256) | ≤ 140 KB | Entregue na v1.8.0 (~113 KB); flutuação + brilho; loop perfeito; centro do quadro = âncora `fx.gem` |
| Gema — carga | `arena-voltaica/fx/gem-charge-sheet.webp` | WebP, alfa | 16 quadros de 256×256 (4096×256) | ≤ 220 KB | Entregue na v1.8.0 (~190 KB); carrega enquanto há `strikes.pending` |
| Gema — descarga | `arena-voltaica/fx/gem-discharge-sheet.webp` | WebP, alfa | 12 quadros de 256×256 (3072×256) | ≤ 160 KB | Entregue na v1.8.0 (~133 KB); clarão branco no impacto (`MapFx.strike`), termina visualmente igual ao quadro 0 da ociosa (retorno suave em 900 ms) |
| Raio — chegada | `arena-voltaica/fx/bolt-arrive-sheet.webp` | WebP, alfa | 3 quadros de 128×128 (384×128) | ≤ 40 KB | Entregue na v1.8.0; 180 ms |
| Raio — explosão em cruz | `arena-voltaica/fx/bolt-burst-sheet.webp` | WebP, alfa | 8 quadros de 192×192 (1536×192) | ≤ 150 KB | Entregue na v1.8.0; cruz de 5 casas (4×4 casas, centro 96,96); 440 ms |
| Raio — explosão única | `arena-voltaica/fx/bolt-burst-single-sheet.webp` | WebP, alfa | 8 quadros de 64×64 (512×64) | ≤ 50 KB | Entregue na v1.8.0; casa alvo no raio fraco; 440 ms |
| Marcação do raio | `arena-voltaica/fx/bolt-mark-sheet.webp` | WebP, alfa | 8 quadros de 64×64 (512×64) | ≤ 60 KB | Entregue na v1.8.0; pulso branco de 2 s |
| Destroços flutuantes | `arena-voltaica/fx/debris-sheet.webp` | WebP, alfa | 512×248 (22 sprites wide + 9 retrato) | ≤ 80 KB | Gerado por `scripts/clean-arena-voltaica-art.py` junto com a arte limpa; tuplas em `fx.debris` |
| Borboleta | `campos-gramados/fx/butterfly-sheet.webp` | WebP, alfa | 6 quadros de 64×64 (384×64) | ≤ 60 KB | Asas abrindo/fechando; substitui as borboletas procedurais |
| Pólen / pétala | `campos-gramados/fx/pollen-sprite.webp` | WebP, alfa | 16×16 | ≤ 4 KB | Brilho suave; o resto é procedural |
| Loop do lobby (Campos Gramados) | `campos-gramados/lobby-bg-loop.webm` (+ `lobby-bg.jpg` estático) | WebM VP9 sem áudio (ou WebP animado) | 1920×1080, 6–8 s, 24–30 fps | ≤ 2,0–2,5 MB | Loop perfeito: grama/flores balançando, borboletas, nuvens, pás do moinho; composição idêntica ao `lobby-bg.jpg` |
| Loop do lobby (Arena Voltaica) | `arena-voltaica/lobby-bg-loop.webm` | idem | 1920×1080, 6–8 s | ≤ 2,0–2,5 MB | Brilho da gema, arcos distantes, nuvens da tempestade |
| Parallax (opcional) | `campos-gramados/fx/lobby-fg-grass.webp` | WebP, alfa | 1920×400 | ≤ 150 KB | Camada de primeiro plano (base) que balança 4–6 px; só se o código implementar parallax |

**Nomes:** kebab-case, ASCII, sem acentos nem espaços; `fx/<assunto>-<variante>.<ext>`; variantes padrão `idle`, `charge`, `bolt`, `sheet`, `loop`. Nada de sobrescrever os quatro JPGs principais.

### 5.3 Como isso entraria sem quebrar contrato

- **Chaves reais implementadas na v1.8.0:** `fx.sprites = { gemIdle, gemCharge, gemDischarge, debris, boltArrive, boltBurst, boltBurstSingle, boltMark }` na Arena Voltaica e `fx.sprites = { butterfly, pollen }` em Campos Gramados (valores relativos à pasta do mapa, resolvidos por `fxAssetUrl`). Sprites opcionais futuros (`lobbyLoop`, `lobbyFgGrass`) seguem o mesmo padrão aditivo.
- **Removidos na v1.8.0:** `crystal` (`crystal-tile.webp`) e `rune` (`rune-cell.webp`) saíram de `fx.sprites`, do `theme.json`, de `shared/maps.js` e dos assets; `scripts/gen-fx-sprites.py` não os gera mais. O gerador do raio é `scripts/gen-bolt-fx.py`.
- **Fallback em cascata:** sprite ausente → desenho procedural (gema, marcação, chegada/explosão do raio, auras); loop ausente, `prefers-reduced-motion`, `saveData`/conexão lenta ou imagem ainda carregando → `lobby-bg.jpg` estático; `fx.gem` ausente → sem gema.
- **Âncoras:** `fx.gem.x/y/portraitY` continuam em % da imagem de fundo (arte larga 2048×864 / retrato 9:16, proporção real usada por `gemAnchor`); sprites da gema usam o centro do quadro como pivô.
- **Nada muda no protocolo além do contrato v1.8.0:** o servidor manda só estado lógico (`event`, `strikes.pending`, `fx boltStrike`, `map`); o cliente escolhe sprite ou procedural. Testes de rede existentes não são afetados.
- **Cache:** subir a versão (`?v=36` na v1.8.x; `?v=35` na v1.8.0) ao trocar assets; manter os JPGs antigos intactos. Atualizar `test/smoke.js` para conferir os novos arquivos (tamanho mínimo, formato) sem afrouxar os asserts de regra.

---

## 6. Glossário

| Termo | Significado |
| --- | --- |
| `kind` | Identificador do evento do mapa. Hoje só existe `voltaic-gem` (Raio da Arena Voltaica); mapas sem evento usam `null` (o antigo `walls` foi removido na v1.7.1). |
| Raio / `strike` | Um impacto agendado: marcação branca de 2 s + impacto (`fx boltStrike`) com potência `p`; raio forte = cruz de 5 casas, fraco = só a casa alvo. |
| `p` (potência) | `g(n)/5000` com piso 0,4; escala Supercharged, velocidade, CD/pavio, Shock e Stun. |
| Supercharged | Efeito do Robô atingido diretamente pelo raio (6 s × p, velocidade, CD/pavio, imunidade a explosões, corte de 50% por bomba). |
| Shock | Efeito dos não-Robôs na área do raio: stun de 1 s × p + lentidão de 3 s × p (−50%·p). |
| Atordoamento (`daze`) | Efeito do Nuke em Robô Supercharged: 3 s reduzindo só a velocidade em 1%–20% conforme o restante do Supercharged. |
| `T` | Tempo limite da rodada (90, 120, 150 ou 180 s). |
| Âncora | Ponto (em % da imagem de fundo) onde a gema flutua e de onde parte o clarão. |
| Camada ambiente | FX decorativo desenhado no canvas da arena (`storm`, `meadow`). |
| `#mapFx` | Canvas fixo de viewport onde a gema é desenhada (só na tela de jogo). |
| Culling | Desenhar/atualizar só o que está dentro da tela. |
| Scrim | Véu escuro em gradiente que o CSS aplica sobre o fundo do mapa para dar contraste à UI. |
| Sprite sheet | Folha com vários quadros de animação em grade uniforme, fundo transparente. |
| `prefers-reduced-motion` | Preferência do usuário por menos movimento; o jogo deve respeitar. |
| Fallback | Versão anterior/estática usada quando o recurso novo não está disponível. |

---

## 7. Checklist

**Se for mexer no código**

- [ ] Manter `event`/`fx` como fonte única em `shared/maps.js` (espelho no `theme.json`), sem números mágicos: cronograma sempre por `buildBoltSchedule` + constantes `BOLT_*`/`NUKE_DAZE_*`.
- [ ] Manter a paridade servidor × cliente: `strikes.pending` no snapshot, `fx boltStrike`, `S.boltFx` só para o VFX; mapas sem evento (`kind: null`) seguem só com o fechamento em anéis.
- [ ] Respeitar as regras do §4 — `MapFx` e `drawAmbient` já pausam com `prefers-reduced-motion`, modal aberto, `#overlay` visível e `document.hidden`.
- [ ] Nenhuma leitura de `theme.json` em runtime; nada de canvas/rAF/DOM novo sem atualizar esta doc e os testes.
- [ ] `node test/smoke.js` + verificação in-game (desktop, retrato e paisagem) a cada mudança; subir `?v=` ao alterar assets.

**Artista / animador (entrega opcional)**

- [ ] Sprites em WebP/PNG com alfa, grade uniforme sem espaçamento, pivô central, dentro dos pesos da tabela §5.2.
- [ ] Zona de pouso da gema respeitada em `match-ultrawide.jpg` (50%, 11,5%, arte 2048×864) e `match-portrait.jpg` (50%, 12,5%, arte 9:16), com o santuário vazio (sem gema/raios pintados), os raios estáticos removidos e os pedestais do retrato sem gemas nem arcos condutores pintados.
- [ ] Loop de lobby em WebM/WebP animado, sem áudio, 6–8 s, loop perfeito, ≤ 2,5 MB, composição igual à do JPG estático (que continua sendo o fallback).
- [ ] Nada de texto/logo/marca-d'água; cores dentro da paleta do mapa (VFX do raio sempre branco/prateado).
- [ ] Teste visual com o jogo por cima e com `prefers-reduced-motion` ligado.
