# Raio da Arena Voltaica — evento especial da `arena-voltaica` (v1.8.0)

> **Status (v1.8.0):** implementado e integrado (regras em `shared/rules.js`, servidor em `src/server/arena-events.js` + `server.js`, cliente em `public/game.js`, sprites em `public/assets/maps/arena-voltaica/fx/bolt-*.webp` gerados por `scripts/gen-bolt-fx.py`). Os fundos de partida foram limpos da gema/anéis/raios pintados e dos raios estáticos/arcos decorativos (`scripts/clean-arena-voltaica-art.py`, que também gera o atlas de destroços `fx/debris-sheet.webp`; gemas secundárias e destroços são animados só no cliente) e a gema animada (`scripts/gen-fx-sprites.py`) tem estados ocioso/carga/descarga. Substitui a antiga **Descarga da Gema** (`voltaic-gem` continua sendo o `kind` interno). **Campos Gramados não tem evento especial** (`event: null`; só o fechamento em anéis).
> **Público:** quem for mexer no evento (servidor, cliente, VFX, IA dos bots, testes) ou documentar o jogo.
> **Relacionados:** `shared/rules.js`, `shared/maps.js`, `public/assets/maps/arena-voltaica/theme.json`, `src/server/arena-events.js`, `server.js`, `public/game.js`, `docs/mapas/animacoes-e-fx.md`, `docs/ui-padronizacao.md`, `test/smoke.js`.

---

## 1. Visão geral

- **Mapa:** só a **Arena Voltaica** (`event: { kind: 'voltaic-gem', name: 'Raio da Arena Voltaica' }` em `shared/maps.js` e no `theme.json` — só esses 2 campos). `EVENT_KINDS = ['voltaic-gem']`; `eventFor('campos-gramados')` devolve `null`.
- **Ideia:** durante a rodada caem raios em uma casa sorteada do miolo atual. Cada raio é avisado por **2 s** com uma marcação branca pulsante no alvo. O impacto **não destrói tijolo/parede nem mexe em bombas/power-ups**. O raio é **sempre em cruz de 5 casas** (alvo + 4 vizinhos ortogonais, recortada só nos limites do mapa), inclusive em arena pequena (7×5/5×5) — **não existe mais raio fraco** (`BOLT_WEAK_BELOW` foi removido e `fx.weak` é sempre `false`). A **casa alvo é letal** para não-Robôs e para o Robô durante o **CD fixo de 12 s para receber raio** (nesse CD ele é tratado como qualquer outro personagem); um Robô fora do CD na casa alvo ganha **Supercharged** e entra nesse CD. Nos blocos adjacentes (cruz), não-Robôs (e Robô em CD) levam **Shock**; Robô Supercharged na cruz de um alvo sem Robô tem o efeito cortado pela metade. Um **Nuke** em Robô Supercharged nega o dano, remove o Supercharged e aplica **Atordoamento**.
- **Modo difícil (`room.settings.difficulty === 'hard'`):** o Shock fica mais longo (stun `2 s × p` e lentidão `5 s × p`, contra `1 s × p` e `3 s × p` no normal), o raio **começa mais cedo** (1ª marcação em `T/6` e 1º impacto em `T/6 + 2 s`, contra `T/4`/`T/4 + 2 s` no normal) e o intervalo entre raios decai mais rápido (`0,6` em vez de `0,8`), chegando ao piso de 2 s mais cedo — em 1:30 são **34 raios** em vez de 28 (§2.1/§2.2.1). **Desde a v1.8.1, no Difícil o alvo é sorteado só entre casas livres** (`T_EMPTY`) dentro dos limites atuais do miolo — paredes e tijolos ficam de fora (bombas, power-ups ou personagens em cima de uma casa livre continuam elegíveis); se não houver nenhuma casa livre no miolo, cai no sorteio uniforme do miolo (fallback). No Normal continua uniforme por todas as casas do miolo. O resto (Supercharged, CD do Robô, Atordoamento, dano/cruz) não muda com a dificuldade.
- **Selo do HUD:** enquanto o mapa for Arena Voltaica (ou o evento for `voltaic-gem`), `#eventBadge`/`#eventText` ficam **totalmente ocultos** — sem texto, ícone ou contagem do raio. A gema no cenário continua como pista visual (ociosa/carga/descarga — ver §8). O jogador descobre o raio pela marcação branca e pela gema. Em Campos Gramados o selo continua mostrando só o fechamento em anéis.
- **Cronograma:** derivado de `T` (tempo limite da rodada; padrão 1:30) e da dificuldade da sala por `buildBoltSchedule(limitMs, difficulty)` — **sem variáveis de ambiente**.
- **Cores/VFX:** 100% branco/prateado (sem fogo/explosão padrão de bomba, sem laranja/azul/violeta no VFX). Ver `docs/mapas/animacoes-e-fx.md`.

---

## 2. Constantes (`shared/rules.js`)

Removidos: `GEM_*` (`GEM_WARN_MS`, `GEM_CADENCE_MS`, `GEM_END_GUARD_MS`, `GEM_FORK_MAX_CELLS`), `buildEventTimes` e `BOLT_WEAK_BELOW` (não existe mais raio fraco). `ARENA_MIN_FREE_CELLS` não é mais usado pelo evento (o alvo não altera o mapa).

| Constante | Valor | Uso |
| --- | --- | --- |
| `BOLT_WARN_MS` | `2000` | Aviso/marcação antes de cada impacto (2 s). |
| `BOLT_BASE_INTERVAL_MS` | `5000` | Intervalo base entre impactos (`g(1)`). |
| `BOLT_MIN_INTERVAL_MS` | `2000` | Piso do intervalo (1 raio a cada 2 s). |
| `BOLT_INTERVAL_DECAY` | `0.8` | Fator de decaimento do intervalo (`g(n) = max(2000, 5000 × 0,8^(n−1))`). |
| `BOLT_END_GUARD_MS` | `3000` | Último impacto permitido é `≤ T − 3 s`. |
| `BOLT_BASE_SUPERCHARGED_MS` | `6000` | Duração base do Supercharged (× p). |
| `BOLT_ROBOT_CD_MS` | `12000` | CD **fixo** do Robô para receber outro raio (não escala com `p`): durante ele o Robô é como qualquer outro personagem (casa alvo mata; adjacente dá Shock, sem corte de 50%). |
| `BOLT_SPEED_BONUS` | `1.5` | Bônus de velocidade do Supercharged (`1 + 1,5·p`). |
| `BOLT_CD_REDUCTION` | `0.3` | Redução de CD e de pavio do Robô Supercharged (`−30%·p`). |
| `BOLT_STUN_MS` | `1000` | Stun do Shock no normal (`× p`). |
| `BOLT_SHOCK_MS` | `3000` | Lentidão do Shock no normal (`× p`). |
| `BOLT_SHOCK_SLOW` | `0.5` | Lentidão do Shock (`−50%·p` na velocidade; vale nos dois modos). |
| `BOLT_HARD_STUN_MS` | `2000` | Stun do Shock no modo difícil (`× p`). |
| `BOLT_HARD_SHOCK_MS` | `5000` | Lentidão do Shock no modo difícil (`× p`). |
| `BOLT_HARD_INTERVAL_DECAY` | `0.6` | Decaimento do intervalo no modo difícil (`g(n) = max(2000, 5000 × 0,6^(n−1))`). |
| `BOLT_HARD_FIRST_DIV` / `BOLT_HARD_FIRST_FRAC` | `6` / `1/6` | 1ª marcação no modo difícil em `T/6` (1º impacto em `T/6 + 2 s`); no normal continua `T/4`. |
| `NUKE_DAZE_MS` | `3000` | Duração do Atordoamento (Nuke em Robô Supercharged). |
| `NUKE_DAZE_MIN` | `0.01` | Redução mínima de velocidade do Atordoamento (1%). |
| `NUKE_DAZE_MAX` | `0.20` | Redução máxima de velocidade do Atordoamento (20%). |

### 2.1 Cronograma e potência

- `T` = `limitMs` da rodada (90, 120, 150 ou 180 s).
- **1ª marcação** em `T/4` no normal (**1º impacto** em `T/4 + 2 s`) e em `T/6` no modo difícil (`BOLT_HARD_FIRST_DIV = 6`, **1º impacto** em `T/6 + 2 s`); cada marcação é **2 s** antes do impacto.
- Intervalo depois do impacto `n`: `g(n) = max(2000, 5000 × decay^(n−1))` ms, com `decay = 0,8` (`BOLT_INTERVAL_DECAY`) no normal e `decay = 0,6` (`BOLT_HARD_INTERVAL_DECAY`) no modo difícil.
- Potência do impacto `n`: `p(n) = g(n) / 5000`, com **piso 0,4** (`BOLT_MIN_INTERVAL_MS / BOLT_BASE_INTERVAL_MS`).
  - Normal: `1; 0,8; 0,64; 0,512; 0,4096; 0,4; 0,4; …` (piso a partir do 6º raio).
  - Difícil: `1; 0,6; 0,4; 0,4; …` (piso já a partir do 3º raio).
- Último impacto cabe em `T − 3000 ms`.
- `buildBoltSchedule(limitMs, difficulty)` devolve `{ firstMarkAt, strikes: [{ at, markAt, potency }] }` (ms relativos ao início da rodada); `difficulty === 'hard'` usa `firstMarkAt = T/6` (`BOLT_HARD_FIRST_DIV`) e `decay = 0,6`; ausente/qualquer outro valor = normal (`T/4`, decay 0,8).
- **1:30 (90 s, padrão):** 28 raios no normal; **34 raios no difícil** (marcação em 15 s; impactos 17 / 22 / 25 s e depois de 2 em 2 s até 87 s).
- Normal: **1:00** 17, **2:00** 40, **2:30** 51, **3:00** 62. Difícil: **1:00** 21, **2:00** 46, **2:30** 59, **3:00** 71 (1ª marcação em `T/6` e 1º impacto em `T/6 + 2 s`).
- O servidor mantém uma **fila `ev.pending`** de marcações (2 s de aviso). No piso de 2 s as marcações ficam encostadas; com ticks atrasados pode haver mais de uma pendente — o loop processa tudo em ordem cronológica.
- `createRoundEvents(sched, startedAt, spec, rng, seed, playerCount, difficulty)` normaliza `difficulty` (`'hard'` ou `'normal'`), guarda `ev.difficulty` e `ev.hard` e passa a dificuldade ao `handler.buildPlan(sched, rng, difficulty)` — o Raio usa `buildBoltSchedule(sched.limitMs, difficulty)`; `arenaEventInfo` expõe `difficulty` no snapshot.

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

- **Todos os raios são em cruz de 5 casas** (alvo + 4 vizinhos ortogonais, recortada no mapa), do 1º ao 28º — não há mais raio fraco; a partir do 11º o miolo já está em 7×5/5×5 e a cruz continua valendo.
- Anéis em 1:30: 30 s → 11×9, 40 s → 9×7, 50 s → 7×5, 60 s → 5×5.

### 2.2.1 Tabela de 1:30 no modo difícil (34 raios)

| Raio | Marcação | Impacto | Potência `p` | Próximo intervalo |
| --- | --- | --- | --- | --- |
| 1 | 15,0 s | 17,0 s | 100% | 5,0 s |
| 2 | 20,0 s | 22,0 s | 60% | 3,0 s |
| 3 | 23,0 s | 25,0 s | 40% (piso) | 2,0 s |
| 4–34 | 25,0 → 85,0 s (2 em 2 s) | 27,0 → 87,0 s (2 em 2 s) | 40% | 2,0 s |

- O 1º raio já cai **7,5 s mais cedo** que no normal (`T/6` em vez de `T/4`); o 2º raio já cai com `p = 0,6` e o 3º no piso `0,4`; do 4º em diante, 1 raio a cada 2 s até 87,0 s (≤ `T − 3 s`).
- Todos em cruz de 5 casas, como no normal.

### 2.3 Efeitos por potência (tudo escala com `p`)

Supercharged, velocidade, CD/pavio e corte de 50% são iguais nos dois modos; só o Shock muda no difícil (`BOLT_HARD_STUN_MS` / `BOLT_HARD_SHOCK_MS`).

| `p` | Supercharged | Velocidade | CD / pavio | Stun normal | Lentidão normal | Stun difícil | Lentidão difícil |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1,00 | 6,00 s | 2,50× | −30% | 1,00 s | 3,00 s / −50% | 2,00 s | 5,00 s / −50% |
| 0,80 | 4,80 s | 2,20× | −24% | 0,80 s | 2,40 s / −40% | 1,60 s | 4,00 s / −40% |
| 0,64 | 3,84 s | 1,96× | −19,2% | 0,64 s | 1,92 s / −32% | 1,28 s | 3,20 s / −32% |
| 0,512 | 3,07 s | 1,77× | −15,4% | 0,51 s | 1,54 s / −25,6% | 1,02 s | 2,56 s / −25,6% |
| 0,4096 | 2,46 s | 1,61× | −12,3% | 0,41 s | 1,23 s / −20,5% | 0,82 s | 2,05 s / −20,5% |
| 0,60 (difícil) | 3,60 s | 1,90× | −18% | 0,60 s | 1,80 s / −30% | 1,20 s | 3,00 s / −30% |
| 0,40 (piso) | 2,40 s | 1,60× | −12% | 0,40 s | 1,20 s / −20% | 0,80 s | 2,00 s / −20% |

---

## 3. Alvo, marcação e impacto (`src/server/arena-events.js`)

- **Alvo:** no modo **Normal**, sorteio **uniforme** entre todas as casas dentro dos **limites atuais do miolo** (`bounds [l..r]×[t..b]`) — parede fixa, tijolo ou chão vazio, inclusive com bomba, power-up ou personagem. No modo **Difícil** (v1.8.1), `pickBoltTarget(room)` sorteia uniformemente **só entre casas livres** (`room.map` com `row[x] === T_EMPTY`) dentro dos mesmos limites do miolo, sem parede nem tijolo (bomba, power-up ou personagem sobre casa livre continuam elegíveis); sem nenhuma casa livre, mantém o sorteio uniforme do miolo como fallback. Nunca a borda externa do mapa nem casas já fechadas pelos anéis. Escolhido no momento da **marcação** (`pickBoltTarget`).
- **Se um anel fechar a casa alvo entre a marcação e o impacto**, o alvo continua valendo (o raio cai ali; sem efeito extra).
- **Marcação (2 s):** destaque branco pulsante na casa alvo (sprite `boltMark` + fallback procedural branco); **sem prévia da cruz** e sem selo.
- **Área do impacto — sempre cruz de alcance 1:** alvo + 4 vizinhos ortogonais (ordem alvo, +x, −x, +y, −y; 5 casas), recortada **só nos limites do mapa** (0..14 × 0..12). Vale em qualquer tamanho de miolo — 13×11, 11×9, 9×7, **7×5 e 5×5** — decidida no instante do impacto (`fireBolt`/`boltAreaForStrike`); **não existe mais raio fraco** de casa única.
- **Sem explosão de dano:** o raio **não destrói tijolo nem parede, não mexe em bombas nem power-ups, não cria paredes/chamas**.
- **Impacto — casa alvo (letal):**
  - Todo personagem **não-Robô** (`char !== 'robo'`, humano ou bot) na casa alvo **morre**: `alive = false`, `stopPlayer`, `fx { k: 'die', x, y, color, id, cause: 'bolt' }` e `traceBot { t: 'die', kind: 'bolt', … }` (no cliente o `die` de causa `bolt` usa paleta branca/prateada).
  - **Robô em CD** para receber raio (`now < boltCdUntil`) na casa alvo também **morre** (é tratado como qualquer outro personagem).
  - **Robô fora do CD** na casa alvo ganha **Supercharged** com a potência/duração do raio e inicia o **CD fixo de 12000 ms** (`BOLT_ROBOT_CD_MS`, não escala com `p`). Só depois de o CD expirar um novo raio direto pode absorver/renovar.
- **Impacto — blocos adjacentes (cruz de 5 casas, em qualquer miolo):**
  - **Não-Robôs** e **Robôs em CD** levam **Shock** (stun/lentidão conforme a dificuldade da sala — §5). O Robô em CD não recebe o corte de 50% (é tratado como não-Robô).
  - **Robô fora do CD** não leva Shock. Sem Robô fora do CD absorvendo o alvo naquele impacto, Robô(s) Supercharged na cruz têm o Supercharged **cortado pela metade** (1× por impacto do raio).
  - Com um Robô fora do CD absorvendo a casa alvo, os demais Robôs da área não levam nada (além do Shock dos não-Robôs e Robôs em CD).
- **fx emitido:** `{ k: 'boltStrike', x, y, cells: [{ x, y }], robotHit, weak: false, potency }` (`cells` = cruz de 5 casas recortada no mapa, na ordem alvo/+x/−x/+y/−y; `robotHit` = algum Robô fora do CD absorveu a casa alvo; `weak` fica sempre `false`, mantido só por compatibilidade). O `fx` viaja no snapshot e é limpo após o `broadcastState`.

---

## 4. Supercharged (Robô)

- **Duração total:** `6 s × p` (`BOLT_BASE_SUPERCHARGED_MS × p`; 1º raio = 6 s).
- **Velocidade:** multiplicador `1 + 1,5·p` (2,5× em `p = 1`).
- **CD da habilidade (Campo de Força, 5 s):** `−30%·p` — vale para recargas iniciadas durante o efeito e para a recarga em andamento ao ganhar o efeito (`restante × (1 − 0,3p)`). Recargas já definidas seguem até o fim mesmo depois que o efeito acaba (sem restaurar).
- **Pavio das bombas:** bombas **comuns** plantadas pelo Robô enquanto Supercharged têm pavio `2200 ms × (1 − 0,3·p)`; **o Nuke não é afetado**. Bombas já plantadas mantêm o pavio com que foram plantadas.
- **Imunidade a explosões:** bombas próprias e alheias e a explosão em cruz do raio; contra **Nuke** vale o §6 (só Supercharged: dano negado, perde o efeito e leva Atordoamento; Supercharged + Campo de Força ativo: o escudo absorve a Nuke e se estilhaça, mantendo o Supercharged sem Atordoamento). **O anel do fechamento continua esmagando** (não é explosão).
- **Corte de 50% por explosão de bomba:** cada explosão (própria ou alheia; contada **1× por explosão**, mesmo com vários focos de chama no mesmo instante) tem o dano negado e corta o total pela metade: `novoTotal = total / 2`; `restante = novoTotal − decorrido`; se `≤ 0`, o efeito termina na hora. Ex.: 6 s, 2 s decorridos, toma bomba → total 3 s → resta 1 s.
- **CD fixo para receber raio (`boltCdLeft`):** ao absorver um raio na casa alvo, o Robô fica **12000 ms** (`BOLT_ROBOT_CD_MS`) sem poder receber outro. Durante o CD ele é tratado como qualquer outro personagem pelo raio: **casa alvo mata** (mesmo que ainda esteja Supercharged) e **bloco adjacente dá Shock** (sem corte de 50%). Como o Supercharged dura no máximo 6 s e o CD 12 s, na prática o efeito termina antes do CD.
- **Novo raio direto no Robô fora do CD** (CD expirado): absorve e renova com duração cheia `6 s × p_novo` e potência `p_novo`, reiniciando o CD de 12 s.
- **Ao acabar:** volta a velocidade/CD/pavio normais.
- **Zera** em `startRound`/`abortToLobby`; o Supercharged também zera na expiração (`updateTemporaryBuffs`) e `boltCdUntil` zera ao expirar o CD em `updateTemporaryBuffs`.

---

## 5. Shock (personagens não-Robô)

- **Stun:** `BOLT_STUN_MS × p` no normal (`1 s × p`) ou `BOLT_HARD_STUN_MS × p` no modo difícil (`2 s × p`, quando `room.settings.difficulty === 'hard'`) — não anda, não planta bomba, não usa habilidade nem Nuke (o servidor ignora as entradas; `abilityDenied {code:'STUNNED'}`; o bot não age). O cliente bloqueia a previsão de ações (`localStunned`) a partir de `stunLeft`.
- **Lentidão:** nos `BOLT_SHOCK_MS × p` seguintes no normal (`3 s × p`) ou `BOLT_HARD_SHOCK_MS × p` no difícil (`5 s × p`), velocidade `−50%·p` (multiplicador `1 − 0,5p`, igual nos dois modos).
- Piso `p = 0,4`: normal stun 0,4 s e lentidão 1,2 s a −20%; difícil stun 0,8 s e lentidão 2,0 s a −20%. Com `p = 1`: normal 1 s / 3 s a −50%; difícil 2 s / 5 s a −50%.
- **Novo Shock** renova/substitui duração e intensidade pelos valores do novo raio (não acumula), usando as constantes da dificuldade da sala.
- Vale para humanos e bots; **Robôs são imunes ao Shock do raio**, exceto durante o CD para receber raio: nesse CD o Robô leva Shock como qualquer não-Robô.

---

## 6. Atordoamento (Nuke × Robô Supercharged)

- Um **Nuke** (próprio ou alheio) que atinge o Robô Supercharged **sem o Campo de Força ativo**: **dano negado**, **perde o Supercharged imediatamente** e recebe **Atordoamento** por `3 s` (`NUKE_DAZE_MS`).
- **Supercharged + Campo de Força ativo:** o escudo absorve a Nuke e se estilhaça (`fx shieldBreak`), o **Supercharged é preservado** (mesmo total/restante/potência) e **não há Atordoamento** — o escudo nega também os efeitos negativos que o Robô teria se dependesse só do Supercharged. As chamas da mesma Nuke ficam em graça (mesmo `boomId`). Depois de o escudo quebrar, um novo Nuke no Robô Supercharged volta à regra normal (remove o Supercharged e atordoa).
- **Campo de Força sozinho (sem Supercharged) não absorve Nuke:** o Robô morre normalmente, sem `shieldBreak`; o escudo continua absorvendo 1 explosão de bomba comum.
- O Atordoamento **só reduz a velocidade de movimento**, de **1% a 20%**, conforme o quanto restava do Supercharged no instante da Nuke:
  - `redução = 1% + 19% × (1 − restante/total)` (`NUKE_DAZE_MIN + (NUKE_DAZE_MAX − NUKE_DAZE_MIN) × (1 − restante/total)`).
  - Restava 100% → 1%; metade → 10,5%; 0% → 20%.
- Exclusivo desse caso (o Shock do raio não muda). Depois disso o Robô volta a ser vulnerável a bombas e ao anel.
- O Atordoamento não impede ações. Como o Nuke só atinge o Robô Supercharged (que acabou de receber um raio e está no CD de 12 s), durante todo o Atordoamento o Robô está em CD: um raio direto posterior na casa alvo **mata** o Robô em vez de dar Supercharged.
- Nuke em quem **não** é Robô Supercharged (inclusive Robô só com o Campo de Força) continua matando normalmente.

### 6.1 Multiplicador de velocidade

`multiplicador = base × supercharged × (1 − lentidão Shock) × (1 − redução Atordoamento)` — mesma fórmula no servidor (`speedMultFor` / `stepMsForPlayer`, validação de movimento `speedPxPerMs`) e na previsão local do cliente.

---

## 7. Snapshot e `/healthz`

### 7.1 Snapshot (`state`)

- `event.strikes = { placed, total, pending: [{ x, y, in, potency, warnMs }], nextIn, marking, warnMs }` (sem `cells`/`cadenceMs`). `event.difficulty` é `'normal'` ou `'hard'` (reflete `room.settings.difficulty`; no difícil `strikes.total` em 1:30 é 30). Em mapa sem evento (Campos Gramados): `kind: null`, `total: 0`, `pending: []`, `nextIn: null`, `warnMs: 0`.
- Jogador: `supercharged: { left, total, potency } | null`, `boltCdLeft` (ms restantes do CD fixo do Robô para receber raio; 0 fora do CD e para não-Robôs), `stunLeft`, `shockLeft`, `shockSlow` (fração), `dazeLeft`, `dazeSlow` (fração).
- Bomba: `fuseMs` (pavio total com que foi plantada — 2200 ms, ou reduzido no Robô Supercharged; o Nuke não muda).
- `fx`: `boltStrike` (acima) no snapshot, limpo após o `broadcastState`.

### 7.2 `/healthz`

Removidos `gemWarnMs`/`gemCadenceMs`/`boltWeakBelow`. Campos atuais (todos de `shared/rules.js`):

`boltWarnMs`, `boltBaseIntervalMs`, `boltMinIntervalMs`, `boltIntervalDecay`, `boltEndGuardMs`, `boltBaseSuperchargedMs`, `boltRobotCdMs`, `boltSpeedBonus`, `boltCdReduction`, `boltStunMs`, `boltShockMs`, `boltShockSlow`, `boltHardStunMs`, `boltHardShockMs`, `boltHardIntervalDecay`, `nukeDazeMs`, `nukeDazeMin`, `nukeDazeMax`.

---

## 8. Cliente (`public/game.js`)

- **Selo:** `updateEventBadge` mantém `#eventBadge`/`#eventText` com `hidden` e texto vazio enquanto o mapa for `arena-voltaica` (ou `ev.kind === 'voltaic-gem'`); em Campos Gramados continua mostrando o fechamento em anéis (`⛔ Arena em Ns`, `⛔ Arena WxH: fecha em Ns`, `Arena fechada 5×5`).
- **Gema:** `MapFx` desenha a gema (`gemIdle`/`gemCharge`/`gemDischarge`, ou losango procedural) cercada por 3 anéis orbitais procedurais (metade atrás, metade na frente). Fases integradas por `dt` (≤ 50 ms): ociosa flutua/pulsa com anéis devagar; com `strikes.pending` clareia/cresce e acelera os anéis; no impacto (`MapFx.strike(now)`) dispara sprite de descarga + clarão branco (~650 ms) e acelera os anéis ao pico, retornando suavemente ao ocioso em ~900 ms. **Ritmo por estado:** a cada frame, antes de qualquer trava, o `MapFx` mede `rem = pending[0].in − (now − S.snapAt)` e `sinceStrike = now − strikeAt`: **quente** = descarga (`sinceStrike < GEM_DISCHARGE_MS = 900`) ou marcação pendente com `rem ≤ FX_GEM_HOT_MS = 800` (a mera existência de `strikes.pending` não basta — no fim da rodada os impactos são de 2 em 2 s e `pending` fica contínuo); **morna** = pendência com `rem > 800`; **ociosa** = sem pendência e fora da descarga. Na janela quente/descarga desenha todo quadro, sem trava (inclusive no tier leve); na ociosidade e na carga morna redesenha a ~30 fps (`FX_MEADOW_PACE = 28` ms) ou ~20–24 fps no tier leve (`FX_LOW_PACE = 42` ms), com as fases/`charge` ainda integrados por `dt` (≤ 50 ms). O `drawOrbit` usa 40 segmentos por anel (28 no tier leve), tabela de seno/cosseno pré-computada e 4 faixas de brilho com um caminho/`stroke` por faixa e passe (halo aditivo + corpo), sem alocações por segmento. A **Arena Voltaica entra no tier leve adaptativo** com os mesmos limiares do prado (EMA do intervalo entre rAFs > 21 ms por ~1,2 s → tier 1; volta após ~6 s com EMA < 18,5 ms; zera ao trocar prado ↔ gema) e o orçamento de 0,9 MPx no `#mapFx`. Pausa com `prefers-reduced-motion`, modal aberto, fora da tela de jogo ou limpa; congela com aba oculta ou `#overlay` visível. Sem texto.
- **Raio da gema até o bloco alvo:** `MapFx.boltBeams` + `MapFx.beamPath` geram a polilinha branco/prateada em coordenadas de tela (gema → centro da casa alvo) **só no impacto** (`S.boltFx`, ~640 ms, com ramificações); durante a marcação de 2 s não há feixe saindo da gema (só o destaque branco na casa alvo). `strokeGemBolt` desenha a mesma polilinha no `#mapFx` (trecho fora da arena) e, via `drawGemBeams`, no canvas da arena por cima do tabuleiro (sem tremor), emendando na borda superior. Respeita `prefers-reduced-motion` e modal aberto.
- **Marcação:** `drawWallMarkers`/`drawBoltMark` iteram `event.strikes.pending` (pode ter mais de uma) por `warnMs`; destaque branco pulsante com o sprite `boltMark` (8 quadros, 70 ms/quadro) e fallback procedural branco (faísca/raio).
- **Impacto (`fx.k === 'boltStrike'`):** som `Sound.boltStrike()` (estalo `raio_atingir.ogg` na hora + trovão `trovao.ogg` 100 ms depois + `Sound.synth('gem')`; fallback sintetizado se o OGG ainda não decodificou), tremor (`7.5`), `MapFx.strike(now)`, anéis/faíscas brancas e prateadas (`#ffffff`, `#f2f4f8`, `#d6dbe4`, `#b9c1cd`) e a animação em `drawBoltFx` **acima do tabuleiro** (inclusive sobre tijolos/paredes): chegada do raio em **180 ms (3 quadros, `boltArrive`)** e explosão de raios em **440 ms (8 quadros)** — sempre `boltBurst` na cruz (desenhado em `TILE × 4`, 4×4 casas, centro no alvo). O ramo fraco foi removido: `f.weak` é ignorado, o feixe da gema (`boltBeams`) usa sempre a largura cheia e o sprite `boltBurstSingle` ficou **sem uso** (continua declarado em `fx.sprites`/`shared/maps.js` por compatibilidade). Fallback procedural branco (raios em zigue-zague para as casas de `cells` e clarão) se o sprite não carregar.
- **Auras procedurais:** `drawBoltAuras` — faíscas brancas orbitando + halo no Supercharged; faíscas/estrelas prateadas no Shock; estrelas girando sobre a cabeça no Atordoamento.
- **Previsão local:** `localStepMs` usa a mesma fórmula de velocidade; `localBombFuseMs` prevê o pavio reduzido de bomba comum de Robô Supercharged (Nuke sempre `FUSE_MS`); `localStunned` bloqueia ações durante `stunLeft`.
- **Gemas secundárias e destroços (100% visuais):** além da gema central (que segue o evento), o `MapFx` anima 4 gemas decorativas de `fx.gems` (torre direita e moinho no wide; pedestais no retrato) com ociosidade (flutuação, halo, argolas) e eventos periódicos próprios (carga → descarga → raio roxo visual para fora, sem mirar casas), mais frequentes conforme a rodada avança, e 31 destroços flutuantes de `fx.debris` (`fx/debris-sheet.webp`). Essa decoração fica numa camada própria (canvas offscreen `decoCv` do mesmo tamanho/orçamento do `#mapFx`, composto com um `drawImage` por quadro pintado) com `dt`/relógio próprios (≤ 50 ms) e redesenho a ~30 fps (tier leve ~20–24 fps) mesmo durante a janela quente da gema principal; o agendamento e o raio roxo não mudaram. Nada disso altera `event.strikes`, o servidor ou o alvo do raio central; pausam/limpam junto com o `MapFx` (as duas camadas e os dois relógios).
- **`?v=36`** no `index.html`/CSS (v1.8.x; `?v=35` na v1.8.0); versão `v1.8.0`. Removidos `gemStrike`, `S.crystalWalls`, `S.blueWalls` e o CSS `.event-badge.violet`/`violetPulse`.

Sprites (`public/assets/maps/arena-voltaica/fx/`, WebP com alfa; raio gerado por `scripts/gen-bolt-fx.py`; gema e Campos Gramados por `scripts/gen-fx-sprites.py`):

| Sprite | Arquivo | Dimensão | Quadros | Uso |
| --- | --- | --- | --- | --- |
| `boltArrive` | `bolt-arrive-sheet.webp` | 384×128 | 3 (128×128) | Chegada do raio (180 ms). |
| `boltBurst` | `bolt-burst-sheet.webp` | 1536×192 | 8 (192×192) | Explosão de raios na cruz (440 ms). |
| `boltBurstSingle` | `bolt-burst-single-sheet.webp` | 512×64 | 8 (64×64) | **Sem uso** desde a remoção do raio fraco (declarado em `fx.sprites` por compatibilidade). |
| `boltMark` | `bolt-mark-sheet.webp` | 512×64 | 8 (64×64) | Marcação branca pulsante (2 s). |
| `gemIdle` | `gem-idle-sheet.webp` | 3072×256 | 12 (256×256) | Gema ociosa em loop (~90 ms/quadro). |
| `gemCharge` | `gem-charge-sheet.webp` | 4096×256 | 16 (256×256) | Gema em carga (quadro pelo nível de `strikes.pending`). |
| `gemDischarge` | `gem-discharge-sheet.webp` | 3072×256 | 12 (256×256) | Descarga no impacto (900 ms, clarão branco e retorno suave ao ocioso) — também usada nas gemas secundárias visuais. |
| `debris` | `debris-sheet.webp` | 512×248 | 31 sprites (22 wide + 9 retrato) | Destroços flutuantes recortados da arte limpa (`fx.debris`). |

Detalhes de arte/VFX em `docs/mapas/animacoes-e-fx.md`.

---

## 9. IA dos bots (`server.js`)

- **Bot Robô — buscar o alvo (`botBoltSeekTarget`, modo `boltSeek`):** durante a marcação, se o alvo é chão vazio (sem bomba, sem chama iminente) e alcançável a pé antes do impacto com folga (`travel + 250 ms ≤ at`), vai para a casa alvo para tomar o raio → Supercharged (sem explosão). **Não busca durante o CD para receber raio** (`isRobotBoltLocked`/`boltCdUntil`), pois seria tratado como não-Robô e morreria na casa alvo. Fora do CD e já Supercharged, só busca se o efeito atual estiver perto de acabar e a potência nova for ao menos a atual.
- **Robô Supercharged:** modo agressivo — usa o Campo de Força sem economizar (`botRoboConsider`, `why:'supercharged'`), persegue o adversário vivo mais próximo (`botHuntPath`), planta bombas com pavio curto; continua evitando o Nuke (perde o efeito e recebe Atordoamento) e o fechamento dos anéis. Durante o CD para receber raio (que cobre todo o Supercharged obtido por raio) o bot Robô não busca o alvo e, se houver marcação pendente, vê a área como perigo como qualquer personagem.
- **Shock (stun):** durante o stun o bot não age (`stunUntil`; `botThink` retorna com `inputDir = 0`); depois joga com a lentidão. O **Atordoamento** do Nuke só reduz a velocidade e não bloqueia ações; como ele só ocorre com o Robô Supercharged, o Robô está em CD e um raio direto posterior o mata.
- **Bots não-Robôs e Robô em CD:** tratam a área do raio pendente (**sempre a cruz de 5 casas**, inclusive em arena pequena 7×5/5×5 — `boltAreaForStrike`/`addBoltDanger`) como zona de perigo nos 2 s até o impacto e saem dela para não morrer (alvo) nem levar Shock (adjacente). Bots Robô fora do CD não precisam fugir da cruz (não levam Shock nem morrem ali). No modo difícil o Shock dura mais (stun 2 s × p, lentidão 5 s × p), então a fuga da cruz continua sendo a única forma de evitar um atordoamento longo.

---

## 10. Testes e verificação

- `node test/smoke.js` cobre: agenda/potência (`buildBoltSchedule`, 28 raios em 1:30, 17 em 1:00, 40 em 2:00 no normal), **modo difícil** (1:30 → 34 raios, 1ª marcação em T/6 = 15 s e 1º impacto em 17 s, com decay 0,6 e piso 0,4 já no 3º; 2:00 → 46; sala com `room.settings.difficulty = 'hard'` gera `room.events.plan` hard no `startMatch` e snapshot `event.difficulty === 'hard'`; Shock difícil stun 2 s × p / lentidão 5 s × p: p=1 → 2000/5000, p=0,4 → 800/2000, contra 1000/3000 e 400/1200 no normal; em 7×5 e 5×5 o raio atinge a cruz, não-Robô adjacente leva Shock hard, não-Robô no alvo morre e Robô no alvo absorve), alvo no miolo (Normal: qualquer casa; Difícil v1.8.1: só `T_EMPTY` — miolo 13×11 misto com 48 livres, 120 sorteios hard todos em casa livre percorrendo as 48, extremos 2,1 e 13,11; Normal no mesmo mapa ainda cai em parede/tijolo; fallback em miolo 3×3 fechado cai uniforme dentro dos bounds), **impacto sempre em cruz de 5 casas** (`weak:false`) em 13×11/11×9/9×7/7×5/5×5 e `boltAreaForStrike` sempre cruz recortada no mapa (canto → 3 casas), casa alvo letal para não-Robô e para Robô em CD (`die cause bolt`), blocos adjacentes com Shock (não-Robô e Robô em CD, sem corte de 50% para o Robô em CD), Robô fora do CD no alvo (Supercharged + CD fixo de 12000 ms; renovação só após o CD expirar), corte de 50% por bomba e na cruz, Nuke → Atordoamento (1%–20%/3 s; Nuke + Campo de Força ativo no Supercharged: escudo absorve e mantém o Supercharged sem Atordoamento; escudo sozinho não absorve Nuke e o Robô morre), bot Robô buscando alvo (e recusando durante o CD), bot não-Robô fugindo da cruz, selo oculto na Arena Voltaica, Campos Gramados inalterada (`strikes.total === 0`) e asserts estáticos da remoção de `gemStrike`/`crystalWalls`/`gemWarnMs`/`boltWeakBelow` e do ramo fraco no cliente (`sprKey = 'boltBurst'` sempre, sem `boltBurstSingle` em uso).
- Ajuda (`#helpModal`) atualizada; `?v=55` (v1.8.1; `?v=36` na v1.8.0); versão `v1.8.1`.
