# Arquitetura do Bombarena

Mapa rápido de onde cada coisa mora depois da refatoração estrutural. O jogo
continua com **o mesmo comportamento** de antes: a divisão em arquivos é só de
organização.

## Visão geral

```
shared/                  # dados/regras compartilhados (UMD: navegador + Node)
  characters.js          # MANIFESTO DE PERSONAGENS (fonte única de peças/params)
  maps.js                # registro de mapas (textos, assets, tema, evento, fx)
  rules.js               # tabuleiro, tempos, eventos (Raio), regras do NUKE etc.
  index.js               # agrega rules + maps para o servidor

src/server/              # lógica autoritativa em módulos CommonJS
  config.js              # constantes e env (FUSE_MS mutável via getFuseMs/setFuseMs)
  state.js               # rooms + seq (contadores de ids)
  util.js                # utilidades puras (dirDelta, isSupercharged, traceBot...)
  nuke.js                # geometria/regras do NUKE (nukeBlastCellsAt, raio dinâmico)
  characters.js          # CHARS/CHAR_IDS/cleanChar construídos do manifesto
  characters/            # REGISTRO de personagens do servidor
    registry.js          #   defineCharacter/getCharacter (valida contra o manifesto)
    index.js             #   liga cada personagem do manifesto ao handler + estratégia
    abilities/<id>.js    #   handler da habilidade (useAbility) + pushFrozenBomb (neve)
    strategies/<id>.js   #   hooks de bot do personagem
    strategies/index.js  #   registro de estratégias (ids precisam bater com o manifesto)
  bots/                  # IA: traits, ai (reação/velocidade), danger (perigo/fuga/nav),
                         # nuke (avaliação/carga do NUKE), neve (planejador), lancador
                         # (arremesso), think (decisão por tick usando as estratégias)
  arena-events.js        # eventos da arena em registro por kind (voltaic-gem = Raio)
  arena-bridge.js        # pontes tardias para arena-events (evita ciclos)
  rooms.js / lobby.js / lifecycle.js   # sala, lobby/trocas, rodada e partida
  movement.js / bombs.js / effects.js  # movimento contínuo, bombas, explosões/fx
  abilities.js / snapshot.js / tick.js # habilidade (despacho), snapshot, loop 20 Hz
  protocol.js / http.js  # mensagens WebSocket, HTTP estático + /healthz + /api/*
  bots/*, characters/*   # (ver acima)

server.js                # PONTO DE COMPOSIÇÃO: HTTP/WS + timers + reexporta a API
                         # interna (109 exports na mesma ordem; testes importam daqui)

src/client/              # fonte do cliente, fatiado por assunto (ver manifest.json)
  00-cabecalho.js ... 27-inicializacao.js
  manifest.json          # ordem de concatenação dos fragmentos
scripts/build-client.js  # concatena src/client/* na ordem do manifesto → public/game.js
                         # (--check confere hash/tamanho sem gravar)
public/game.js           # GERADO — não editar à mão (byte-idêntico ao monólito original)
public/index.html        # carrega as 4 tags <script> na ordem (shared/rules, shared/maps, ...)

scripts/check-characters.js  # valida manifesto, assets, servidor, cliente e canário
test/smoke.js            # teste de fumaça ponta a ponta (WebSocket + HTTP + estáticos)
test/refactor/oracle.js  # oráculo determinístico (contratos, botlab, mapas)
```

## Servidor

- **`server.js` é fachada e composition root.** Quando executado direto
  (`require.main === module`) sobe o servidor HTTP/WS na porta configurada;
  quando importado, só monta os módulos e devolve `module.exports` com os
  mesmos 109 nomes (na mesma ordem) de antes da divisão. Testes e ferramentas
  continuam fazendo `require('./server.js')`.
- **Módulos não se conhecem em ciclo:** dependências compartilhadas ficam em
  `config.js`/`state.js`/`util.js`; quando um módulo precisa de outro que o
  requer (ex.: `abilities.js` → `characters/index.js` → estratégias → bots →
  `abilities.js`), o `require` é **tardio** (dentro da função).
- **Estado mutável global** vive em `state.js` (`rooms`, `seq`) e
  `config.js` (`FUSE_MS` via `getFuseMs()`/`setFuseMs()`, usado pelos testes).
- **`arena-events.js`** registra eventos por `kind` (`voltaic-gem` = Raio da
  Arena Voltaica); `arena-bridge.js` injeta as dependências do resto do servidor
  sem criar ciclos. `shared/maps.js` diz qual evento cada mapa usa.
- **Personagens:** `shared/characters.js` é o manifesto (peças visuais, reuso
  declarado, parâmetros, env, campos do servidor, ícones/artes de bot e id da
  estratégia). `src/server/characters.js` **constrói** `CHARS` a partir dele
  (mesmos campos, valores, ordem e overrides `ARENA_*`). `characters/index.js`
  registra cada personagem em `registry.js` com:
  - `abilityHandler` — `useAbility` em `abilities.js` só faz as checagens
    comuns (vivo/em rodada, atordoado, buffs, direção) e despacha para o
    handler do personagem, recebendo `api` com os helpers de `abilities.js`;
  - `pushFrozenBomb` — opcional; `movement.js` (`tryPushFrozenBomb`) despacha
    para o hook do personagem (só o Boneco de Neve tem);
  - `strategy` — objeto de hooks consumido por `bots/think.js`
    (`hasPendingPlan`, `onInDanger`, `onCalm`, `onTrapped`, `onRoam`,
    `considerReactive`, `riskyPlant`, `throwWorthPlanting`, `updateAim`,
    `onFollowBlocked` etc.).
  Se faltar handler, estratégia ou o id divergir do manifesto, o
  carregamento falha na hora (`defineCharacter` lança erro).

## Cliente

- O código-fonte vive em `src/client/*.js` (30 fragmentos). O corte foi feito
  por bytes preservando o monólito original; `public/game.js` é **gerado** por
  `node scripts/build-client.js` e hoje é byte-idêntico ao arquivo original
  (SHA-256 `55af87372cca…`, 560.693 bytes).
- **Nunca edite `public/game.js` direto:** edite o fragmento em `src/client/` e
  rode `npm run build:client`. `npm run check:client` (ou
  `node scripts/build-client.js --check`) diz se `public/game.js` está em dia.
- `public/index.html` continua com as mesmas 4 tags `<script>` na mesma ordem
  (`shared/rules.js`, `shared/maps.js`, …) — o smoke valida essa sequência.
- O cliente **não carrega `shared/characters.js` em runtime**: as tabelas de
  exibição (`CHARS`, `CHAR_ORDER`, `BOT_CHAR_IDS`, `BOT_LEVELS`,
  `LANC_CHAR_DIR_ARTS`) continuam literais em `src/client/01-constantes.js` e
  `src/client/22-canvas.js`. O `scripts/check-characters.js` garante que elas
  batem com o manifesto (nomes, ícones, textos, parâmetros, artes e ícones de
  bot nas 3 dificuldades).

## Shared

- `shared/rules.js` e `shared/maps.js` são UMD e servidos também em
  `/shared/*.js`; são a fonte de regras e do registro de mapas para servidor e
  navegador.
- `shared/characters.js` é UMD e **só o servidor/scripts carregam** (Node).
  Serve de contrato para personagens: peças obrigatórias, reuso explícito dos
  legados, assets, parâmetros e env.

## Scripts e verificação

| Comando | O que faz |
|---|---|
| `npm start` | sobe o jogo oficial (`node server.js`, porta `3000`/`PORT`) |
| `npm run build:client` | regenera `public/game.js` a partir de `src/client/` |
| `npm run check:client` | confere se `public/game.js` está em dia (não grava) |
| `npm run check:characters` | valida manifesto, assets em `public/`, `CHARS` do servidor, registro (handler + estratégia), tabelas do cliente e o canário de personagem novo |
| `npm test` | smoke ponta a ponta (`node test/smoke.js`, porta `3999`) |
| `node test/refactor/oracle.js --out/--compare` | oráculo determinístico (contratos, botlab, mapas) para comparar antes/depois |

Detalhes práticos de smoke/oráculo:

- `SMOKE_ONLY=__none__` roda só as verificações estáticas do smoke (rápido);
  `SMOKE_ONLY=22` roda só o bloco `[22]`; `SMOKE_PORT=41xx` escolhe a porta.
- Falhas **pré-existentes** do smoke completo (não introduzidas pela
  refatoração, mantidas como estavam): bloco `[21]` `testV18VoltaicBolt`
  (expiração do Supercharged aos 4800 ms), bloco `[23]` `testV2ThiefButterfly`
  e bloco `[24]` `testV19Lancador` (velocidade de voo). O smoke completo para
  nesses blocos com a mesma mensagem da linha de base (833 oks antes do bloco
  `[21]`).
- O oráculo (`test/refactor/oracle.js`) compara exports/constantes, partidas
  só com bots (botlab) e mapas com relógio virtual e semente fixa; a saída
  `ORÁCULO IDÊNTICO À LINHA DE BASE` é o teste de não-regressão de
  comportamento.

## Regras de ouro (invariantes)

1. **Zero mudança de comportamento:** refatorar sem alterar gameplay, textos,
   mensagens de erro, ordem de chamadas/`Math.random` dos bots nem layout.
2. `public/game.js` é artefato gerado; a fonte é `src/client/`.
3. `server.js` mantém os 109 exports (mesma ordem) — o oráculo verifica.
4. `shared/characters.js` é a fonte do contrato de personagens; o cliente
   continua com as tabelas literais validadas por `check:characters`.
5. Assets referenciados no manifesto precisam existir em `public/`.
