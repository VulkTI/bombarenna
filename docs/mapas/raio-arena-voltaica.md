# Raio da Arena Voltaica — evento especial da `arena-voltaica` (v1.8.0)

> **Status (v1.8.0):** implementado e integrado (regras em `shared/rules.js`, servidor em `src/server/arena-events.js` + `server.js`, cliente em `public/game.js`, sprites em `public/assets/maps/arena-voltaica/fx/bolt-*.webp` gerados por `scripts/gen-bolt-fx.py`). Os fundos de partida foram limpos da gema/anéis/raios pintados e dos raios estáticos/arcos decorativos (`scripts/clean-arena-voltaica-art.py`, que também gera o atlas de destroços `fx/debris-sheet.webp`; gemas secundárias e destroços são animados só no cliente) e a gema animada (`scripts/gen-fx-sprites.py`) tem estados ocioso/carga/descarga. Substitui a antiga **Descarga da Gema** (`voltaic-gem` continua sendo o `kind` interno). **Campos Gramados não tem evento especial** (`event: null`; só o fechamento em anéis).
> **Público:** quem for mexer no evento (servidor, cliente, VFX, IA dos bots, testes) ou documentar o jogo.
> **Relacionados:** `shared/rules.js`, `shared/maps.js`, `public/assets/maps/arena-voltaica/theme.json`, `src/server/arena-events.js`, `server.js`, `public/game.js`, `docs/mapas/animacoes-e-fx.md`, `docs/ui-padronizacao.md`, `test/smoke.js`.

---

## 1. Visão geral

- **Mapa:** só a **Arena Voltaica** (`event: { kind: 'voltaic-gem', name: 'Raio da Arena Voltaica' }` em `shared/maps.js` e no `theme.json` — só esses 2 campos). `EVENT_KINDS = ['voltaic-gem']`; `eventFor('campos-gramados')` devolve `null`.
- **Ideia:** durante a rodada caem raios em uma casa sorteada do miolo atual. Cada raio é avisado por **2 s** com uma marcação branca pulsante no alvo. O impacto **não destrói nada, não tira bombas/power-ups e não mata ninguém**: não-Robôs na área levam **Shock**; um **Robô** na casa alvo ganha **Supercharged**; um **Nuke** em Robô Supercharged nega o dano, remove o Supercharged e aplica **Atordoamento**.
- **Selo do HUD:** enquanto o mapa for Arena Voltaica (ou o evento for `voltaic-gem`), `#eventBadge`/`#eventText` ficam **totalmente ocultos** — sem texto, ícone ou contagem do raio. A gema no cenário continua como pista visual (ociosa/carga/descarga — ver §8). O jogador descobre o raio pela marcação branca e pela gema. Em Campos Gramados o selo continua mostrando só o fechamento em anéis.
- **Cronograma:** derivado de `T` (tempo limite da rodada; padrão 1:30) por `buildBoltSchedule(limitMs)` — **sem variáveis de ambiente**.
- **Cores/VFX:** 100% branco/prateado (sem fogo/explosão padrão de bomba, sem laranja/azul/violeta no VFX). Ver `docs/mapas/animacoes-e-fx.md`.

---

## 2. Constantes (`shared/rules.js`)

Removidos: `GEM_*` (`GEM_WARN_MS`, `GEM_CADENCE_MS`, `GEM_END_GUARD_MS`, `GEM_FORK_MAX_CELLS`) e `buildEventTimes`. `ARENA_MIN_FREE_CELLS` não é mais usado pelo evento (o alvo não altera o mapa).

| Constante | Valor | Uso |
| --- | --- | --- |
| `BOLT_WARN_MS` | `2000` | Aviso/marcação antes de cada impacto (2 s). |
| `BOLT_BASE_INTERVAL_MS` | `5000` | Intervalo base entre impactos (`g(1)`). |
| `BOLT_MIN_INTERVAL_MS` | `2000` | Piso do intervalo (1 raio a cada 2 s). |
| `BOLT_INTERVAL_DECAY` | `0.8` | Fator de decaimento do intervalo (`g(n) = max(2000, 5000 × 0,8^(n−1))`). |
| `BOLT_END_GUARD_MS` | `3000` | Último impacto permitido é `≤ T − 3 s`. |
| `BOLT_BASE_SUPERCHARGED_MS` | `6000` | Duração base do Supercharged (× p). |
| `BOLT_SPEED_BONUS` | `1.5` | Bônus de velocidade do Supercharged (`1 + 1,5·p`). |
| `BOLT_CD_REDUCTION` | `0.3` | Redução de CD e de pavio do Robô Supercharged (`−30%·p`). |
| `BOLT_STUN_MS` | `1000` | Stun do Shock (`× p`). |
| `BOLT_SHOCK_MS` | `3000` | Lentidão do Shock (`× p`). |
| `BOLT_SHOCK_SLOW` | `0.5` | Lentidão do Shock (`−50%·p` na velocidade). |
| `BOLT_WEAK_BELOW` | `7` | Miolo com largura < 7 **ou** altura < 7 → raio fraco (só o alvo). |
| `NUKE_DAZE_MS` | `3000` | Duração do Atordoamento (Nuke em Robô Supercharged). |
| `NUKE_DAZE_MIN` | `0.01` | Redução mínima de velocidade do Atordoamento (1%). |
| `NUKE_DAZE_MAX` | `0.20` | Redução máxima de velocidade do Atordoamento (20%). |

### 2.1 Cronograma e potência

- `T` = `limitMs` da rodada (90, 120, 150 ou 180 s).
- **1ª marcação** em `T/4`; **1º impacto** em `T/4 + 2 s`; cada marcação é **2 s** antes do impacto.
- Intervalo depois do impacto `n`: `g(n) = max(2000, 5000 × 0,8^(n−1))` ms.
- Potência do impacto `n`: `p(n) = g(n) / 5000`, com **piso 0,4** (a partir do 6º raio) → `1; 0,8; 0,64; 0,512; 0,4096; 0,4; 0,4; …`.
- Último impacto cabe em `T − 3000 ms`.
- `buildBoltSchedule(limitMs)` devolve `{ firstMarkAt, strikes: [{ at, markAt, potency }] }` (ms relativos ao início da rodada).
- **1:30 (90 s, padrão):** 28 raios.
- **1:00 (60 s):** 17 raios. **2:00 (120 s):** 40 raios. **2:30 (150 s):** 51 raios. **3:00 (180 s):** 62 raios.
- O servidor mantém uma **fila `ev.pending`** de marcações (2 s de aviso). No piso de 2 s as marcações ficam encostadas; com ticks atrasados pode haver mais de uma pendente — o loop processa tudo em ordem cronológica.

### 2.2 Tabela de 1:30 (28 raios)

| Raio | Marcação | Impacto | Potência `p` | Próximo intervalo |
| --- | --- | --- | --- | --- |
| 1 | 22,5 s | 24,5 s | 100% | 5,0 s |
| 2 | 27,5 s | 29,5 s | 80% | 4,0 s |
| 3 | 31,5 s | 33,5 s | 64% | 3,2 s |
| 4 | 34,7 s | 36,7 s | 51,2% | 2,56 s |
| 5 | 37,26 s | 39,26 s | 40,96% | 2,048 s |
| 6 | 39,31 s | 41,31 s | 40% (piso) | 2,0 s |
| 7–28 | 41,31 → 83,31 s (2 em 2 s) | 43,31 → 85,31 s (2 em 2 s) | 40% | 2,0 s |

- **Fortes (cruz, 5 casas):** raios 1–10 (impactos até 49,31 s; o miolo ainda tem ≥ 7×7).
- **Fracos (só o alvo):** raios 11–28 (51,31 → 85,31 s; miolo 7×5 e depois 5×5).
- Anéis em 1:30: 30 s → 11×9, 40 s → 9×7, 50 s → 7×5, 60 s → 5×5.

### 2.3 Efeitos por potência (tudo escala com `p`)

| `p` | Supercharged | Velocidade | CD / pavio | Stun (Shock) | Shock (lentidão) |
| --- | --- | --- | --- | --- | --- |
| 1,00 | 6,00 s | 2,50× | −30% | 1,00 s | 3,00 s / −50% |
| 0,80 | 4,80 s | 2,20× | −24% | 0,80 s | 2,40 s / −40% |
| 0,64 | 3,84 s | 1,96× | −19,2% | 0,64 s | 1,92 s / −32% |
| 0,512 | 3,07 s | 1,77× | −15,4% | 0,51 s | 1,54 s / −25,6% |
| 0,4096 | 2,46 s | 1,61× | −12,3% | 0,41 s | 1,23 s / −20,5% |
| 0,40 (piso) | 2,40 s | 1,60× | −12% | 0,40 s | 1,20 s / −20% |

---

## 3. Alvo, marcação e impacto (`src/server/arena-events.js`)

- **Alvo:** sorteio **uniforme** entre todas as casas dentro dos **limites atuais do miolo** (`bounds [l..r]×[t..b]`) — parede fixa, tijolo ou chão vazio, inclusive com bomba, power-up ou personagem. Nunca a borda externa do mapa nem casas já fechadas pelos anéis. Escolhido no momento da **marcação** (`pickBoltTarget`).
- **Se um anel fechar a casa alvo entre a marcação e o impacto**, o alvo continua valendo (o raio cai ali; sem efeito extra).
- **Marcação (2 s):** destaque branco pulsante na casa alvo (sprite `boltMark` + fallback procedural branco); **sem prévia da cruz** e sem selo.
- **Força decidida no impacto** pelos limites do miolo naquele instante:
  - **Forte:** largura ≥ 7 **e** altura ≥ 7 (13×11, 11×9, 9×7) → área = **cruz de alcance 1** (alvo + 4 vizinhos ortogonais; 5 casas), recortada nos limites do mapa.
  - **Fraco:** 7×5 ou 5×5 → área = **só a casa alvo**.
- **Impacto — alvo SEM Robô:**
  - Sem explosão de dano: **não destrói tijolo nem parede, não mexe em bombas nem power-ups, ninguém morre, nada vira parede**.
  - Todo personagem **não-Robô** (`char !== 'robo'`, humano ou bot) na área (inclusive na casa alvo) recebe **Shock**. Robôs na área não recebem Shock.
  - Robô Supercharged na cruz de um alvo sem Robô tem o Supercharged **cortado pela metade** (1× por impacto do raio).
- **Impacto — alvo COM Robô (qualquer personagem `char === 'robo'`, humano ou bot, vivo na rodada):**
  - **Nenhuma explosão/dano** e nenhum corte nos outros Robôs.
  - Robô(s) na casa alvo ganham **Supercharged** (renova se já estiver ativo, com a potência/duração do novo raio).
  - **Não-Robôs** na área levam **Shock**. Outros Robôs na área: nada.
- **fx emitido:** `{ k: 'boltStrike', x, y, cells: [{ x, y }], robotHit, weak, potency }` (`cells` = área afetada: cruz no forte, só o alvo no fraco). O `fx` viaja no snapshot e é limpo após o `broadcastState`.

---

## 4. Supercharged (Robô)

- **Duração total:** `6 s × p` (`BOLT_BASE_SUPERCHARGED_MS × p`; 1º raio = 6 s).
- **Velocidade:** multiplicador `1 + 1,5·p` (2,5× em `p = 1`).
- **CD da habilidade (Campo de Força, 9 s):** `−30%·p` — vale para recargas iniciadas durante o efeito e para a recarga em andamento ao ganhar o efeito (`restante × (1 − 0,3p)`). Recargas já definidas seguem até o fim mesmo depois que o efeito acaba (sem restaurar).
- **Pavio das bombas:** bombas **comuns** plantadas pelo Robô enquanto Supercharged têm pavio `2200 ms × (1 − 0,3·p)`; **o Nuke não é afetado**. Bombas já plantadas mantêm o pavio com que foram plantadas.
- **Imunidade a explosões:** bombas próprias e alheias, Nuke (ver §6) e a explosão em cruz do raio. **O anel do fechamento continua esmagando** (não é explosão).
- **Corte de 50% por explosão de bomba:** cada explosão (própria ou alheia; contada **1× por explosão**, mesmo com vários focos de chama no mesmo instante) tem o dano negado e corta o total pela metade: `novoTotal = total / 2`; `restante = novoTotal − decorrido`; se `≤ 0`, o efeito termina na hora. Ex.: 6 s, 2 s decorridos, toma bomba → total 3 s → resta 1 s.
- **Novo raio direto no Robô** (que já estava Supercharged): renova com duração cheia `6 s × p_novo` e potência `p_novo`.
- **Ao acabar:** volta a velocidade/CD/pavio normais.
- **Zera** em `startRound`/`abortToLobby` e na expiração (`updateTemporaryBuffs`).

---

## 5. Shock (personagens não-Robô)

- **Stun:** `1 s × p` (`BOLT_STUN_MS × p`) — não anda, não planta bomba, não usa habilidade nem Nuke (o servidor ignora as entradas; `abilityDenied {code:'STUNNED'}`; o bot não age). O cliente bloqueia a previsão de ações (`localStunned`).
- **Lentidão:** nos `3 s × p` seguintes, velocidade `−50%·p` (multiplicador `1 − 0,5p`).
- Piso `p = 0,4`: stun 0,4 s; lentidão 1,2 s a −20%.
- **Novo Shock** renova/substitui duração e intensidade pelos valores do novo raio (não acumula).
- Vale para humanos e bots; **Robôs são imunes ao Shock do raio** (não recebem stun nem lentidão do raio).

---

## 6. Atordoamento (Nuke × Robô Supercharged)

- Um **Nuke** (próprio ou alheio) que atinge o Robô Supercharged: **dano negado**, **perde o Supercharged imediatamente** e recebe **Atordoamento** por `3 s` (`NUKE_DAZE_MS`).
- O Atordoamento **só reduz a velocidade de movimento**, de **1% a 20%**, conforme o quanto restava do Supercharged no instante da Nuke:
  - `redução = 1% + 19% × (1 − restante/total)` (`NUKE_DAZE_MIN + (NUKE_DAZE_MAX − NUKE_DAZE_MIN) × (1 − restante/total)`).
  - Restava 100% → 1%; metade → 10,5%; 0% → 20%.
- Exclusivo desse caso (o Shock do raio não muda). Depois disso o Robô volta a ser vulnerável a bombas e ao anel.
- O Atordoamento não impede ações. Um raio direto posterior ainda dá Supercharged; o Atordoamento segue seu tempo (sem conflito).
- Nuke em quem **não** é Robô Supercharged continua matando normalmente.

### 6.1 Multiplicador de velocidade

`multiplicador = base × supercharged × (1 − lentidão Shock) × (1 − redução Atordoamento)` — mesma fórmula no servidor (`speedMultFor` / `stepMsForPlayer`, validação de movimento `speedPxPerMs`) e na previsão local do cliente.

---

## 7. Snapshot e `/healthz`

### 7.1 Snapshot (`state`)

- `event.strikes = { placed, total, pending: [{ x, y, in, potency, warnMs }], nextIn, marking, warnMs }` (sem `cells`/`cadenceMs`). Em mapa sem evento (Campos Gramados): `kind: null`, `total: 0`, `pending: []`, `nextIn: null`, `warnMs: 0`.
- Jogador: `supercharged: { left, total, potency } | null`, `stunLeft`, `shockLeft`, `shockSlow` (fração), `dazeLeft`, `dazeSlow` (fração).
- Bomba: `fuseMs` (pavio total com que foi plantada — 2200 ms, ou reduzido no Robô Supercharged; o Nuke não muda).
- `fx`: `boltStrike` (acima) no snapshot, limpo após o `broadcastState`.

### 7.2 `/healthz`

Removidos `gemWarnMs`/`gemCadenceMs`. Novos campos (todos de `shared/rules.js`):

`boltWarnMs`, `boltBaseIntervalMs`, `boltMinIntervalMs`, `boltIntervalDecay`, `boltEndGuardMs`, `boltBaseSuperchargedMs`, `boltSpeedBonus`, `boltCdReduction`, `boltStunMs`, `boltShockMs`, `boltShockSlow`, `boltWeakBelow`, `nukeDazeMs`, `nukeDazeMin`, `nukeDazeMax`.

---

## 8. Cliente (`public/game.js`)

- **Selo:** `updateEventBadge` mantém `#eventBadge`/`#eventText` com `hidden` e texto vazio enquanto o mapa for `arena-voltaica` (ou `ev.kind === 'voltaic-gem'`); em Campos Gramados continua mostrando o fechamento em anéis (`⛔ Arena em Ns`, `⛔ Arena WxH: fecha em Ns`, `Arena fechada 5×5`).
- **Gema:** `MapFx` desenha a gema (`gemIdle`/`gemCharge`/`gemDischarge`, ou losango procedural) cercada por 3 anéis orbitais procedurais (metade atrás, metade na frente). Fases integradas por `dt` (≤ 50 ms): ociosa flutua/pulsa com anéis devagar; com `strikes.pending` clareia/cresce e acelera os anéis; no impacto (`MapFx.strike(now)`) dispara sprite de descarga + clarão branco (~650 ms) e acelera os anéis ao pico, retornando suavemente ao ocioso em ~900 ms. Pausa com `prefers-reduced-motion`, modal aberto, fora da tela de jogo ou limpa; congela com aba oculta ou `#overlay` visível. Sem texto.
- **Raio da gema até o bloco alvo:** `MapFx.boltBeams` + `MapFx.beamPath` geram a polilinha branco/prateada em coordenadas de tela (gema → centro da casa alvo) **só no impacto** (`S.boltFx`, ~640 ms, com ramificações); durante a marcação de 2 s não há feixe saindo da gema (só o destaque branco na casa alvo). `strokeGemBolt` desenha a mesma polilinha no `#mapFx` (trecho fora da arena) e, via `drawGemBeams`, no canvas da arena por cima do tabuleiro (sem tremor), emendando na borda superior. Respeita `prefers-reduced-motion` e modal aberto.
- **Marcação:** `drawWallMarkers`/`drawBoltMark` iteram `event.strikes.pending` (pode ter mais de uma) por `warnMs`; destaque branco pulsante com o sprite `boltMark` (8 quadros, 70 ms/quadro) e fallback procedural branco (faísca/raio).
- **Impacto (`fx.k === 'boltStrike'`):** som `Sound.boltStrike()` (estalo `raio_atingir.ogg` na hora + trovão `trovao.ogg` 100 ms depois + `Sound.synth('gem')`; fallback sintetizado se o OGG ainda não decodificou), tremor (`4.5` fraco / `7.5` forte), `MapFx.strike(now)`, anéis/faíscas brancas e prateadas (`#ffffff`, `#f2f4f8`, `#d6dbe4`, `#b9c1cd`) e a animação em `drawBoltFx` **acima do tabuleiro** (inclusive sobre tijolos/paredes): chegada do raio em **180 ms (3 quadros, `boltArrive`)** e explosão de raios em **440 ms (8 quadros)** — `boltBurst` na cruz (desenhado em `TILE × 4`, 4×4 casas, centro no alvo) ou `boltBurstSingle` no alvo único (desenhado em `TILE × 1,4`). Fallback procedural branco (raios em zigue-zague e clarão) se o sprite não carregar.
- **Auras procedurais:** `drawBoltAuras` — faíscas brancas orbitando + halo no Supercharged; faíscas/estrelas prateadas no Shock; estrelas girando sobre a cabeça no Atordoamento.
- **Previsão local:** `localStepMs` usa a mesma fórmula de velocidade; `localBombFuseMs` prevê o pavio reduzido de bomba comum de Robô Supercharged (Nuke sempre `FUSE_MS`); `localStunned` bloqueia ações durante `stunLeft`.
- **Gemas secundárias e destroços (100% visuais):** além da gema central (que segue o evento), o `MapFx` anima 4 gemas decorativas de `fx.gems` (torre direita e moinho no wide; pedestais no retrato) com ociosidade (flutuação, halo, argolas) e eventos periódicos próprios (carga → descarga → raio roxo visual para fora, sem mirar casas), mais frequentes conforme a rodada avança, e 31 destroços flutuantes de `fx.debris` (`fx/debris-sheet.webp`). Nada disso altera `event.strikes`, o servidor ou o alvo do raio central; pausam/limpam junto com o `MapFx`.
- **`?v=36`** no `index.html`/CSS (v1.8.x; `?v=35` na v1.8.0); versão `v1.8.0`. Removidos `gemStrike`, `S.crystalWalls`, `S.blueWalls` e o CSS `.event-badge.violet`/`violetPulse`.

Sprites (`public/assets/maps/arena-voltaica/fx/`, WebP com alfa; raio gerado por `scripts/gen-bolt-fx.py`; gema e Campos Gramados por `scripts/gen-fx-sprites.py`):

| Sprite | Arquivo | Dimensão | Quadros | Uso |
| --- | --- | --- | --- | --- |
| `boltArrive` | `bolt-arrive-sheet.webp` | 384×128 | 3 (128×128) | Chegada do raio (180 ms). |
| `boltBurst` | `bolt-burst-sheet.webp` | 1536×192 | 8 (192×192) | Explosão de raios na cruz (440 ms). |
| `boltBurstSingle` | `bolt-burst-single-sheet.webp` | 512×64 | 8 (64×64) | Explosão de raios na casa única (440 ms). |
| `boltMark` | `bolt-mark-sheet.webp` | 512×64 | 8 (64×64) | Marcação branca pulsante (2 s). |
| `gemIdle` | `gem-idle-sheet.webp` | 3072×256 | 12 (256×256) | Gema ociosa em loop (~90 ms/quadro). |
| `gemCharge` | `gem-charge-sheet.webp` | 4096×256 | 16 (256×256) | Gema em carga (quadro pelo nível de `strikes.pending`). |
| `gemDischarge` | `gem-discharge-sheet.webp` | 3072×256 | 12 (256×256) | Descarga no impacto (900 ms, clarão branco e retorno suave ao ocioso) — também usada nas gemas secundárias visuais. |
| `debris` | `debris-sheet.webp` | 512×248 | 31 sprites (22 wide + 9 retrato) | Destroços flutuantes recortados da arte limpa (`fx.debris`). |

Detalhes de arte/VFX em `docs/mapas/animacoes-e-fx.md`.

---

## 9. IA dos bots (`server.js`)

- **Bot Robô — buscar o alvo (`botBoltSeekTarget`, modo `boltSeek`):** durante a marcação, se o alvo é chão vazio (sem bomba, sem chama iminente) e alcançável a pé antes do impacto com folga (`travel + 250 ms ≤ at`), vai para a casa alvo para tomar o raio → Supercharged (sem explosão). Se já está Supercharged, só busca se o efeito atual estiver perto de acabar e a potência nova for ao menos a atual.
- **Robô Supercharged:** modo agressivo — usa o Campo de Força sem economizar (`botRoboConsider`, `why:'supercharged'`), persegue o adversário vivo mais próximo (`botHuntPath`), planta bombas com pavio curto; continua evitando o Nuke (perde o efeito e recebe Atordoamento) e o fechamento dos anéis.
- **Shock (stun):** durante o stun o bot não age (`stunUntil`; `botThink` retorna com `inputDir = 0`); depois joga com a lentidão. O **Atordoamento** do Nuke só reduz a velocidade e não bloqueia ações (inclusive um raio direto posterior ainda dá Supercharged normalmente).
- **Bots não-Robôs:** tratam a área do raio pendente (cruz no forte, só o alvo no fraco — `boltAreaForStrike`/`addBoltDanger`) como zona de perigo nos 2 s até o impacto e saem dela para não levar Shock. Bots Robô não precisam fugir da cruz (não levam Shock; a explosão do raio não machuca).

---

## 10. Testes e verificação

- `node test/smoke.js` cobre: agenda/potência (`buildBoltSchedule`, 28 raios em 1:30, 17 em 1:00, 40 em 2:00), alvo no miolo, forte × fraco, impacto sem Robô (nada destruído, só Shock), impacto com Robô (Supercharged, renovação, Shock nos não-Robôs), corte de 50% por bomba, Nuke → Atordoamento (1%–20%/3 s), bot Robô buscando alvo, bot não-Robô fugindo da cruz, selo oculto na Arena Voltaica, Campos Gramados inalterada (`strikes.total === 0`) e asserts estáticos da remoção de `gemStrike`/`crystalWalls`/`gemWarnMs`.
- Ajuda (`#helpModal`) atualizada; `?v=36` (v1.8.x; `?v=35` na v1.8.0); versão `v1.8.0`.
