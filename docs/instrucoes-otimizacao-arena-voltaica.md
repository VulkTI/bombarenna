# Instruções — Otimização do cenário da Arena Voltaica (`MapFx`)

> **Status:** instrução de implementação — **nada descrito aqui foi aplicado ainda**. O objetivo é reduzir o custo de CPU do cenário da Arena Voltaica no cliente (`public/game.js`, canvas `#mapFx`) sem mudar nenhuma regra do jogo nem a fluidez/impacto visual da gema e do Raio. Onde houver valor numérico a calibrar, está marcado como sugestão.

---

## 1. O que está caro hoje (diagnóstico)

- **Gargalo principal:** os **3 anéis orbitais procedurais** da gema principal e das gemas secundárias, desenhados em `MapFx.frame` (`public/game.js`, ~1891) por **`drawOrbit`** (~1170), quadro a quadro (60–75 Hz).
- **Contagem de chamadas por quadro:** 6 chamadas de `drawOrbit` na Arena Voltaica — 2 para a gema principal (metade traseira ~2050 e dianteira ~2116) + 2 para cada uma das 2 gemas secundárias visíveis (`drawSecondaryGems`, ~838; chamadas em ~894 e ~940; no wide são 2, no retrato também 2).
- **Contagem de strokes:** `drawOrbit` usa `segs = 64` por anel. Para cada um dos 3 anéis (`RINGS`, ~638), cada segmento que cai na metade pedida (trás ou frente; ~32) faz **2 `stroke()` separados** (halo aditivo `lighter` e corpo `source-over`), cada um com seu `beginPath`/`moveTo`/`lineTo`. Dá ~192 `stroke()` por chamada → **~1.152 `stroke()`/quadro** só de `drawOrbit`; a medição no `#mapFx` bateu em **~1.170 `stroke()`/quadro, ~93% dos strokes do canvas**. As **gemas secundárias somam 4 das 6 chamadas: ~768 strokes/quadro (≈ 2/3 do custo)**.
- **Custo extra por frame:** `drawOrbit` aloca um array novo `pts` com ~64 objetos `{x,y,z,b}` por anel (≈ 1.150 objetos/quadro no total), chama `mixRgb`/`rgba` por segmento, e cada gema cria um `createRadialGradient` novo por quadro para o halo (3 gemas = 3 gradientes/quadro). Estrela e runas (`drawStar4`/`drawBead`, em ~1113–1166) são `fill`, não são o gargalo principal.
- **O que NÃO é gargalo:** `drawAmbient` (~9245, só a tempestade `storm`: chuva diagonal, brasas, arcos, relâmpago curto) custou ~6,3 ms acumulados em 9 s de observação — custo desprezível. Não é prioridade.
- **Por que está caro:** o pacing/tier/caches do `MapFx` só valem para Campos Gramados (`hasMeadow && !hasGem`, ~1932 e ~1969): `FX_MEADOW_PACE = 28`, `FX_LOW_PACE = 42`, `FX_PIXEL_BUDGET`, `FX_LOW_BUDGET`, `FX_FRONT_*`, EMA de carga e tier leve. A **Arena Voltaica (`hasGem`) fica explicitamente fora** de tudo isso: redesenha gema + órbitas + halo + secundárias + destroços a cada quadro, sem trava e sem tier leve.

**Meta geral:** cortar o custo de `drawOrbit` (batching, menos segmentos, sem alocações) **e** aplicar ritmo reduzido só na ociosidade e na carga morna, deixando a janela quente/descarga no ritmo cheio. Só a trava não resolve: no fim da rodada a janela quente é quase contínua (ver §2), então o barateamento do desenho é obrigatório.

---

## 2. Regras que a otimização deve respeitar

### 2.1 Janela quente é intocável

- **Janela quente da gema principal:** últimos **~700–800 ms antes de um impacto do Raio** (quando `charge` passa de ~0,6, os anéis já aceleram e os arcos elétricos ficam evidentes) **+ descarga** (`now - strikeAt < GEM_DISCHARGE_MS` = 900 ms, incluindo o clarão de `GEM_FLASH_MS` = 650 ms). Aqui: **sem trava**, no ritmo cheio do loop (60–75 Hz).
- No **tier leve** (aparelho lento), a janela quente também não pode cair para 30/20 fps: manter sem trava ou, se o aparelho não sustentar, usar trava alta (45–60 fps) validada in-game. Nunca a trava de ociosidade na descarga.
- **Critério proibido:** usar "existe `strikes.pending`" como sinal de janela quente. Em 1:30, do 7º impacto em diante (43,31 s até 85,31 s) os impactos são de 2 em 2 s, igual ao aviso de 2 s, então **`strikes.pending` fica ocupado continuamente** e a regra anularia o ganho na segunda metade da rodada (e quase toda a janela quente no fim). A janela quente deve ser medida pelo **tempo restante até o impacto** (`rem` = `pending[0].in` menos `now - S.snapAt`, como já é feito em ~2025–2031 para o `target`) ou por `charge` alto, não pela mera existência de pendência.
- **Decisão de acordar:** o teste "está quente?" deve rodar a cada frame, com `now` e o snapshot atual (`S.snap`/`S.snapAt`), **antes** do `return` da trava — o `charge` suavizado só é atualizado depois da trava (~2032), então não pode ser o único gatilho.

### 2.2 Ociosidade e carga morna podem ser travadas

- **Ociosa** (sem pendência, fora da descarga e com `charge` já decaído) e **carga morna** (pendência ativa, mas longe do impacto): gema principal a **~30 fps** no tier normal (`FX_MEADOW_PACE = 28` ou constante equivalente) e **~20–24 fps** no tier leve (`FX_LOW_PACE = 42`). Os anéis ociosos são lentos (ex.: `speed = 0,00115 rad/ms` ≈ 5,5 s por volta no primeiro anel) — 30 fps é visualmente idêntico.
- **Integração por `dt` preservada:** órbitas e `charge`/descarga são integrados por `dt` limitado a 50 ms; pular frames reduz a **taxa de atualização**, não a velocidade angular/da carga no tempo real (o `dt` do próximo desenho cobre o intervalo). A seleção de sprite (descarga > carga > ociosa, por `sinceStrike`/`charge`) e de estado das secundárias não depende de contagem de frames — manter assim.

### 2.3 Gemas secundárias e destroços: 30 fps próprios

- São **100% visuais** (não disparam evento do servidor, não miram casas). Devem rodar a **~30 fps** no tier normal (e ~20–24 fps no tier leve), **inclusive durante a janela quente da gema principal**.
- Opcional, só se a validação in-game mostrar necessidade: soltar a trava das secundárias nos ~900 ms de descarga de cada uma (quando dispara o raio roxo visual `drawVisualBolt`, ~700 ms), se o raio/ziguezague parecer travado. Fora isso, continuam a 30 fps.
- O agendamento (`idle → charge → discharge`, `nextAt`, `gemInterval`, `roundProgress`, reset por rodada) e o desenho do raio roxo não mudam.

### 2.4 Não mudar arte nem regras

- Mesmos sprites (`gemIdle`/`gemCharge`/`gemDischarge`), mesmas cores/paleta, mesmo tamanho/âncora (`gemAnchor`), mesmos tempos (`GEM_DISCHARGE_MS = 900`, `GEM_FLASH_MS = 650`), mesmos 3 anéis (`RINGS`), mesmo rastro visual (cometa, estrela, runas, halo aditivo + corpo, clarão, arcos, feixes).
- Tudo é **cliente/visual**: não alterar `server.js`, `shared/*.js`, cronograma/efeitos do Raio, snapshots, física ou bots.
- Manter as pausas já existentes: `document.hidden` congela (`lastNow = 0`); modal sobreposto limpa quando há gema; `#overlay` de fim de rodada congela; `prefers-reduced-motion` limpa a gema; `S.screen !== 'game'` limpa; `MapFx.strike`, `boltBeams`, `beamPath`, `invalidate` e a API pública (`configure, frame, strike, reduced, beamPath, boltBeams, invalidate`) seguem iguais.

---

## 3. O que fazer

### 3.1 Baratear o `drawOrbit` (fazer primeiro; rende em todos os estados, inclusive na janela quente)

1. **Batching de traços:** trocar `beginPath/moveTo/lineTo/stroke` por segmento por **poucos caminhos agrupados**:
   - ideal: por anel e por passe (halo `lighter` e corpo `source-over`), montar **um único caminho** com os segmentos visíveis da metade pedida (`moveTo` no primeiro ponto, `lineTo` nos seguintes, **um `stroke()`** no fim). O brilho variável ao longo do anel (cometa) pode ser aproximado com 2–4 **faixas de alpha/espessura** (cada faixa um caminho) ou por um traço base + realce no trecho do cometa. O resultado visual deve ficar equivalente ao atual.
   - se preferir manter segmento a segmento, pelo menos agrupar por faixas de brilho — evitar 1 `stroke()` por segmento.
2. **Menos segmentos:** reduzir `segs` de 64 para algo como 32–40 por anel (e menos ainda no tier leve, se preciso), validando em wide e retrato que a elipse continua suave com `lineJoin='round'`; adaptar ao raio/tier.
3. **Sem alocações por frame:** reutilizar arrays/buffers de pontos (ou calcular os pontos direto no loop de desenho, sem criar `{x,y,z,b}` para todos os segmentos); pré-computar `base`/`hot`/`white` e as cores por faixa fora do loop de segmentos; evitar `mixRgb`/`rgba` repetidos por segmento.
4. **Opcional (só se os fills pesarem depois):** cachear estrela/runas (`drawStar4`/`drawBead`) em sprites offscreen por cor/estado. Hoje são poucos `fill` e não são o gargalo.
5. **Preservar:** 3 anéis, `RINGS` (rx, flat, tilt, speed, width, cores, beads), cometa/estrela/runas, metades traseira/dianteira, halo aditivo + corpo, brilho/aceleração na carga e na descarga (`boost`, `spin`).

**Meta de referência:** com um caminho por anel/passe, `drawOrbit` cai de ~192 para ~6 `stroke()` por chamada → **36 `stroke()`/quadro** nas 6 chamadas (mais estrelas/runas/arcos, poucos); com faixas de brilho, o número sobe proporcionalmente (ex.: 4 faixas → ~24/chamada). Meta mínima: **reduzir os `stroke()`/quadro do `MapFx` em ≥ 80%** (idealmente ~90–95%) e **o tempo de desenho em ociosidade em ≥ 50–60%** (alvo ≥ 70%), sem mudança visual perceptível.

### 3.2 Pacing por estado da gema principal

1. Calcular a cada frame, com `now` e o snapshot: `rem` até o próximo impacto (`pending[0].in` − `(now - S.snapAt)`), `sinceStrike = now - strikeAt` e o estado:
   - **quente:** `sinceStrike < GEM_DISCHARGE_MS` **ou** há `strikes.pending[0]` com `rem <= FX_GEM_HOT_MS` (sugestão: 700–800 ms, equivalente a `charge` alvo ≥ ~0,6 — em 800 ms, `1 - rem/warnMs` = 0,6). Criar uma constante clara e documentar o valor escolhido.
   - **morna:** pendência ativa, mas `rem` acima da janela quente.
   - **ociosa:** sem pendência, fora da descarga e `charge` já decaído.
2. Ritmo da gema principal:
   - **quente:** sem trava (desenha todo frame; tier leve ver 3.3).
   - **morna/ociosa:** `FX_MEADOW_PACE = 28` ms no tier normal (~30 fps); `FX_LOW_PACE = 42` ms no tier leve (~20–24 fps). Pular o desenho com `if (lastPaint > 0 && now - lastPaint < pace) return;`, sem avançar `lastNow` (o próximo `dt` cobre o intervalo, limitado a 50 ms) — mesmo esquema do prado (~1969–1972).
   - Atenção à ordem: as pausas (`document.hidden`, modal, overlay, reduced motion, fora da tela de jogo) continuam tendo prioridade; o teste de "quente" vem antes da trava e depois das pausas.
3. Não mudar `charge`, `orbitPhase`, `boost`, `spin`, `disLeft`, `disK`, `whiteK` nem o `strike()` — só quando/com que frequência o desenho acontece.

### 3.3 Gemas secundárias e destroços em taxa própria

- O `frame` limpa o `#mapFx` inteiro (`c.clearRect`) e redesenha tudo quando a gema principal está em ritmo cheio. Para as secundárias e destroços ficarem em ~30 fps mesmo na janela quente da principal, **separar a decoração** numa camada própria:
  - um segundo canvas (ou um offscreen do mesmo tamanho, composto com `drawImage` no `#mapFx`), com o mesmo enquadramento/`ensure`/orçamento de pixels, pausa e limpeza;
  - a camada de decoração integra `dt` próprio (limitado a 50 ms) e só redesenha a cada ~28 ms (tier leve ~42 ms); durante a descarga de uma secundária, opcionalmente solta a trava por ~900 ms (validar in-game);
  - `drawSecondaryGems` (~838), `drawDebris` (~742, chamado em ~2020), `drawVisualBolt` (~773–836) e o culling/estado ficam iguais — muda só quem desenha e quando.
- **Alternativa aceitável:** se a medição após 3.1 mostrar que as secundárias já ficaram baratas (ex.: 4 chamadas × ~6 strokes), mantê-las no mesmo ritmo da gema principal (30 fps em ociosa/morna; juntas na janela quente) — nesse caso registrar a decisão e o custo medido. A opção padrão é a camada própria a 30 fps, porque é o que entrega a economia também no fim da rodada.
- A pausa/limpeza (modal, overlay, aba oculta, reduced motion, troca de tela, `clear()`) deve limpar/congelar as duas camadas juntas; a troca de rodada (`roundKey !== lastRoundKey`) continua resetando o agendamento das secundárias como hoje (~2008–2017).

### 3.4 Incluir a Arena Voltaica no tier leve adaptativo

- Hoje a medição de carga (EMA do intervalo entre rAFs, ~1928–1965) e a trava do prado (~1969–1972) só rodam com `hasMeadow && !hasGem`; a Arena Voltaica fica fora do tier (comentários em ~1931 e ~1967). **Estender a medição para também rodar quando `hasGem`**, com os mesmos limiares do prado:
  - EMA > 21 ms por ~1,2 s → `fxLoadTier = 1`; volta para 0 após ~6 s estáveis (EMA < 18,5); zera quando `perfKey` muda (`fxPerfKey` já inclui `fx.gem`, então trocar prado ↔ gema já zera a medição; não reiniciar a cada snapshot/reaplicação do tema).
- No tier leve, para a Arena Voltaica:
  - **morna/ociosa:** gema principal a `FX_LOW_PACE = 42` ms (~20–24 fps) e decoração no mesmo ritmo (~20–24 fps);
  - **orçamento de pixels:** o `ensure()` (~969–1000) já usa `FX_LOW_BUDGET = 0,9 MPx` no `#mapFx` quando `fxLoadTier` está ligado — verificar se a gema principal continua nítida; se ficar serrilhada, ajustar um piso/orçamento específico da Arena em vez de desligar o tier;
  - **opcional:** reduzir `segs` do `drawOrbit` no tier leve (ex.: 24–32) se ainda precisar;
  - **quente/descarga:** manter fluidez — sem trava ou trava alta (45–60 fps) apenas se validada in-game; nunca a trava de 30/20 fps aqui.
- Não usar o tier para mexer no `drawAmbient` (tempestade) nem em regras/servidor.

### 3.5 Cache e documentação

- Ao alterar o cliente, seguir o padrão do projeto: subir o `?v=` em `public/index.html` (hoje `?v=45` em `style.css`, `shared/rules.js`, `shared/maps.js`, `game.js`) e atualizar asserts do `test/smoke.js` que citam o valor, se houver.
- Atualizar a documentação técnica:
  - `docs/mapas/animacoes-e-fx.md` (~136–137 e tabela de pausa/desempenho ~206): hoje diz que a Arena Voltaica e o moinho com gema ficam fora do tier e que a gema redesenha órbitas em segmentos a cada quadro — descrever o novo ritmo/tier/batching.
  - `docs/mapas/raio-arena-voltaica.md` (§8, ~162–169): descrever o ritmo por estado (ociosa/morna/quente/descarga) e o tier leve.
  - `docs/update-log.md` e `README.md` (seção de eventos/FX) se a mudança for lançada como atualização.
- Se criar constantes novas de FX, manter o padrão do cliente (as constantes de FX do prado não vão para o `/healthz`; só expor lá se fizer parte do contrato do servidor).

---

## 4. Pontos de código (estado atual)

| Onde (em `public/game.js`, salvo indicação em contrário) | O que é | Ação |
| --- | --- | --- |
| ~586–598 | `FX_PIXEL_BUDGET`, `FX_LOW_BUDGET`, `FX_FRONT_*`, `FX_MEADOW_PACE = 28`, `FX_LOW_PACE = 42`, `fxLoadTier`, `frameEma`, `lastFxCall`, `lastPaint` | Reaproveitar valores/medição; criar a constante da janela quente da gema (ex.: `FX_GEM_HOT_MS`) |
| ~634–642 | `GEM_DISCHARGE_MS = 900`, `GEM_FLASH_MS = 650`, `RINGS` (3 anéis) | Manter |
| ~838–968 | `drawSecondaryGems` (estado idle→charge→discharge; 2 chamadas a `drawOrbit` por gema; arcos; raio roxo) | Separar em camada de decoração a ~30 fps (ou aplicar a alternativa medida); manter regras/estado |
| ~969–1000 | `ensure()` (orçamento de pixels do `#mapFx`; layout a cada ~12 quadros) | Sem mudança estrutural; passa a valer o budget baixo no tier leve |
| ~1092–1093 | `strike(now)` → `strikeAt = now` | Manter |
| ~1113–1166 | `ringPoint`, `ringBright`, `drawStar4`, `drawBead` | Manter (opcional: cachear estrela/runas em sprites) |
| ~1168–1228 | `drawOrbit` — foco: 64 segs, 2 passes, `beginPath/stroke` por segmento, `pts` com objetos | Batching por anel/passe/faixa, menos segmentos, sem alocações |
| ~1891–1972 | `frame`: pausas, EMA/tier (`hasMeadow && !hasGem`), trava do prado (`hasMeadow && !hasGem`) | Estender EMA/tier para `hasGem`; aplicar régua por estado (ociosa/morna/quente/descarga) |
| ~2000–2186 | `frame`: `drawDebris`, `drawSecondaryGems`, `target`/`charge`/`sinceStrike`, `drawOrbit` principal (trás ~2050 e frente ~2116), halo, sprite, arcos, feixes, clarão | Pacing da principal; separar decoração; manter sprite/estado/raios |
| ~9245–9371 | `drawAmbient` (tempestade `storm`) | Não mexer (custo desprezível) |
| `test/smoke.js` ~6910–6927 | Asserts estáticos de pacing/tier do prado | Estender para a Arena (batching, pacing, tier) sem afrouxar os asserts do prado |
| `docs/mapas/animacoes-e-fx.md` (~136–137, ~206), `docs/mapas/raio-arena-voltaica.md` (~162–169) | Documentam FX/desempenho | Atualizar com o novo ritmo/tier |

---

## 5. Medição e critérios de aceite

**Medir antes/depois** (instrumentação temporária com contador de `stroke()`/chamadas dentro do `drawOrbit`/tempo de `MapFx.frame`, ou DevTools Performance), nos 4 estados — **ocioso**, **carga morna** (pendência longe do impacto), **janela quente** (últimos ~800 ms antes de um impacto) e **descarga** (~900 ms após o impacto) — em desktop e celular retrato/paisagem. Remover a instrumentação de debug ao final.

- [ ] `drawOrbit` sem `stroke()` por segmento: **redução ≥ 80% dos `stroke()`/quadro** (meta ideal ≥ 90%; com 1 caminho por anel/passe nas 6 chamadas → 36 strokes/quadro de anéis) e sem alocação de objetos por segmento.
- [ ] Tempo de desenho do `MapFx` em ociosidade reduzido em **≥ 50–60%** (alvo ≥ 70%) em desktop; **sem regressão perceptível** na janela quente/descarga.
- [ ] **Ociosa e carga morna:** gema principal redesenhada a ~30 fps (tier normal) / ~20–24 fps (tier leve); anéis giram na mesma velocidade do tempo real (fases por `dt`); seleção de sprite por estado intacta.
- [ ] **Janela quente + descarga:** ritmo cheio (sem trava) no tier normal; tier leve preserva fluidez (sem trava ou trava alta validada). A regra funciona tanto no começo (marcações esparsas) quanto no fim da rodada, quando os impactos são de 2 em 2 s e `strikes.pending` fica contínuo a partir do 7º impacto em 1:30.
- [ ] **Secundárias e destroços:** ~30 fps (tier normal) / ~20 fps (leve), independentes da janela quente da principal; raio roxo visual e agendamento inalterados; pausa/limpeza junto com o `MapFx`.
- [ ] **Tier leve adaptativo** também na Arena Voltaica (mesmos limiares do prado: EMA > 21 ms por ~1,2 s → tier; volta após ~6 s estáveis), sem afetar o tier do prado; trocar prado ↔ gema zera a medição.
- [ ] **Visual preservado:** 3 anéis, cometa/estrela/runas, halo, sprite por estado (ociosa/carga/descarga), clarão, arcos, feixes, âncoras wide/retrato; gema nítida no tier leve; nada de serrilhado perceptível.
- [ ] **Pausas e API:** modal, overlay, aba oculta, `prefers-reduced-motion` e sair da tela de jogo continuam corretos; `MapFx.strike`, `boltBeams`, `beamPath`, `invalidate` e `configure` intactos.
- [ ] `node test/smoke.js` (porta 3999) passando, com os asserts novos da Arena e os do prado inalterados.
- [ ] **In-game** no servidor real (`node server.js`, porta 3000): partida real na Arena Voltaica com bots, em desktop, celular retrato e paisagem; acompanhar gema ociosa, cargas, impacto/descarga e o trecho final da rodada (impactos de 2 em 2 s); console limpo; sem engasgo na janela quente.
- [ ] Documentação atualizada (`animacoes-e-fx.md`, `raio-arena-voltaica.md` e `update-log`/`README` se for lançado) e `?v=` atualizado se o padrão exigir.

---

## 6. Fora de escopo

- Qualquer regra/cronograma/efeito do Raio no servidor, snapshots, física ou bots.
- Trocar/remover sprites, arte, paleta, tamanho/âncora da gema; mexer na tempestade (`drawAmbient`) como prioridade.
- Travar a gema principal na janela quente ou durante a descarga (30/20 fps ali é proibido).
- Alterar o pacing/tier/comportamento do prado (Campos Gramados), exceto compartilhar com segurança as mesmas constantes/medição.

---

## 7. Ordem sugerida

1. Baratear `drawOrbit` (batching + segmentos + sem alocações) e medir.
2. Pacing por estado da gema principal + camada/trava das secundárias e destroços a ~30 fps.
3. Tier leve adaptativo para a Arena Voltaica.
4. Testes (`test/smoke.js`), validação in-game, docs e `?v=`.
