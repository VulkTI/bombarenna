# Arquitetura do Bombarena

Mapa rápido de onde cada coisa mora depois da refatoração estrutural. O jogo
continua com **o mesmo comportamento** de antes: a divisão em arquivos é só de
organização.

## Visão geral

```
shared/                  # dados/regras compartilhados (UMD: navegador + Node)
  characters.js          # MANIFESTO DE PERSONAGENS (fonte única de peças/params)
  maps.js                # registro de mapas + contrato (validateMap/validateMaps; Mapa, Tema, Thumb, Eventos únicos, Trilha)
  rules.js               # tabuleiro, tempos, eventos (Raio), regras do NUKE etc.
  index.js               # agrega rules + maps para o servidor

src/server/              # lógica autoritativa em módulos CommonJS
  config.js              # constantes e env (FUSE_MS mutável via getFuseMs/setFuseMs)
  map-contract.js        # contrato de mapas em disco (arte, theme.json, trilha/OGG, SOUND_FILES)
  state.js               # rooms + seq (contadores de ids)
  util.js                # utilidades puras (dirDelta, isSupercharged, traceBot...)
  nuke.js                # geometria/regras do NUKE (nukeBlastCellsAt, raio dinâmico)
  characters.js          # CHARS/CHAR_IDS/cleanChar construídos do manifesto
  characters/            # REGISTRO de personagens do servidor
    registry.js          #   defineCharacter/getCharacter (valida contra o manifesto)
    index.js             #   liga cada personagem do manifesto ao handler + estratégia
    abilities/<charId>.js#   handler da habilidade (useAbility) + hooks (ex.: neve)
                         #   descoberto automaticamente pelo nome do arquivo
    abilities/index.js   #   registro de handlers (id precisa bater com ability.id)
    strategies/<id>.js   #   hooks de bot do personagem/estratégia (auto-descobertos)
    strategies/index.js  #   registro de estratégias (id precisa bater com bot.strategy)
  abilities/             # MECÂNICAS COMPARTILHADAS de habilidade (reuso entre
                         #   personagens): throw.js (mira/arremesso/voo/pouso,
                         #   throwAbilityUse) e freeze.js; abilities.js é a fachada
  bots/                  # IA: traits, ai (reação/velocidade), danger (perigo/fuga/nav),
                         # nuke (avaliação/carga do NUKE), neve (planejador), lancador
                         # (arremesso), think (decisão por tick usando as estratégias)
  arena-events.js        # eventos da arena em registro por kind (voltaic-gem = Raio)
  arena-bridge.js        # ponte de injeção de dependências para arena-events
  rooms.js / lobby.js / lifecycle.js   # sala, lobby/trocas, rodada e partida
  movement.js / bombs.js / effects.js  # movimento contínuo, bombas, explosões/fx
  abilities.js / snapshot.js / tick.js # habilidade (fachada/despacho), snapshot, loop 20 Hz
  protocol.js / http.js  # mensagens WebSocket, HTTP estático + /healthz + /api/*
  bots/*, characters/*   # (ver acima)

server.js                # PONTO DE COMPOSIÇÃO: HTTP/WS + timers + reexporta a API
                         # interna (109 exports na mesma ordem; testes importam daqui)

src/client/              # fonte do cliente, fatiado por assunto (47 fragmentos)
  00-cabecalho.js ... 27-inicializacao.js
  manifest.json          # ordem de concatenação dos fragmentos
scripts/build-client.js  # concatena src/client/* na ordem do manifesto e injeta as
                         # tabelas geradas de shared/characters.js → public/game.js
                         # (--check confere o conteúdo sem gravar)
public/game.js           # GERADO — não editar à mão
public/index.html        # carrega as 4 tags <script> na ordem (shared/rules, shared/maps, ...)

scripts/check-characters.js  # valida manifesto, assets, servidor, tabelas geradas e canário
scripts/check-maps.js    # valida o contrato de mapas (estrutura + arquivos + theme.json + trilha)
test/smoke.js            # teste de fumaça ponta a ponta (WebSocket + HTTP + estáticos)
test/e2e-new-character.js# E2E: injeta um personagem novo completo numa cópia temporária
test/refactor/oracle.js  # oráculo determinístico (contratos, botlab, mapas)
```

## Servidor

- **`server.js` é fachada e composition root.** Quando executado direto
  (`require.main === module`) sobe o servidor HTTP/WS na porta configurada;
  quando importado, só monta os módulos e devolve `module.exports` com os
  mesmos 109 nomes (na mesma ordem) de antes da divisão. Testes e ferramentas
  continuam fazendo `require('./server.js')`.
- **Módulos sem ciclos e sem `require` tardio:** dependências compartilhadas
  ficam em `config.js`/`state.js`/`util.js`; o fluxo é acíclico
  (`abilities.js` → `abilities/throw.js` → `characters.js`/manifesto;
  `characters/index.js` → `characters/abilities/*` + `strategies/*` →
  `bots/*`; `bots/think.js` → `characters/strategies/index.js`). Quem precisa
  de um personagem usa o registro (`registry.getCharacter`), não o módulo do
  outro.
- **Estado mutável global** vive em `state.js` (`rooms`, `seq`) e
  `config.js` (`FUSE_MS` via `getFuseMs()`/`setFuseMs()`, usado pelos testes).
- **`arena-events.js`** registra eventos por `kind` (`voltaic-gem` = Raio da
  Arena Voltaica); `arena-bridge.js` injeta as dependências do resto do servidor
  sem criar ciclos. `shared/maps.js` diz qual evento cada mapa usa.
- **Personagens:** `shared/characters.js` é o manifesto (peças visuais, reuso
  declarado, parâmetros, env, campos do servidor, ícones/artes de bot, id da
  estratégia e `ability.kind`, que é a mecânica compartilhável:
  `shield`/`freeze`/`blink`/`throw`). `src/server/characters.js` **constrói**
  `CHARS` a partir dele (mesmos campos, valores, ordem e overrides `ARENA_*`).
  `characters/index.js` registra cada personagem em `registry.js` com:
  - `abilityHandler` — `useAbility` em `abilities.js` só faz as checagens
    comuns (vivo/em rodada, atordoado, buffs, direção) e despacha para o
    handler do personagem, recebendo `api` com os helpers de `abilities.js`;
    handlers são descobertos por arquivo em `characters/abilities/<charId>.js`;
    um personagem de arremesso pode reutilizar `throwAbilityUse` de
    `src/server/abilities/throw.js` (como o Lançador);
  - hooks opcionais (ex.: `pushFrozenBomb`, do Boneco de Neve);
  - `strategy` — objeto de hooks consumido por `bots/think.js`
    (`hasPendingPlan`, `onDangerStart`, `onInDanger`, `onCalm`, `onTrapped`,
    `onRoam`, `considerReactive`, `riskyPlant`, `throwWorthPlanting`,
    `updateAim`, `onFollowBlocked` etc.), descoberto por arquivo em
    `characters/strategies/<id>.js`; o id vem de `bot.strategy` no manifesto.
  Se faltar handler, estratégia ou o id divergir do manifesto, o
  carregamento falha na hora (`defineCharacter` lança erro).

## Cliente

- O código-fonte vive em `src/client/*.js` (**47 fragmentos** listados em
  `src/client/manifest.json`), organizados por assunto: constantes/estado,
  efeitos do mapa (`05a`–`05f`), som (`06a`–`06c`), interface/HUD, rede
  (`14a`–`14c`), mira/arremesso e entrada (`19a`–`19c`), movimento local
  (`20a`–`20c`), efeitos visuais, canvas (`22a`–`22f`), loop, botões, modais,
  tela cheia e inicialização. `public/game.js` é **gerado** por
  `node scripts/build-client.js` (concatenação na ordem do manifesto).
- **Nunca edite `public/game.js` direto:** edite o fragmento em `src/client/` e
  rode `npm run build:client`. `npm run check:client` (ou
  `node scripts/build-client.js --check`) diz se `public/game.js` está em dia.
- `public/index.html` continua com as mesmas 4 tags `<script>` na mesma ordem
  (`shared/rules.js`, `shared/maps.js`, …) — o smoke valida essa sequência.
- O cliente **não carrega `shared/characters.js` em runtime**, mas também não
  mantém tabelas duplicadas: o build injeta, no marcador
  `/*__CHARACTER_TABLES__*/` de `src/client/01-constantes.js`, as tabelas
  **geradas** do manifesto:
  - `CHAR_ORDER` / `BOT_CHAR_IDS` (ordem dos personagens);
  - `CHARS` (identidade, textos, `ability`, `abilityKind` e todos os `params`
    do manifesto);
  - `CHAR_DIR_ARTS` (4 sprites direcionais próprios e distintos de **todos**
    os personagens, códigos 1=cima, 2=baixo, 3=esquerda, 4=direita);
  - `CHAR_BOMB_FX` (bomba, spritesheet de 8 quadros e geometria próprios de
    **todos** os personagens — não existe bomba padrão no canvas);
  - `BOT_LEVELS` (rótulos + artes de arena e ícones por dificuldade).
  O mesmo bloco define os helpers `charInfo`, `charArtUrl`, `charBombFx`,
  `isThrowChar`, `isFreezeChar`, `botLevelInfo`, `botCharKey`, `botArtUrl`,
  `botIconUrl`. O `scripts/check-characters.js` valida as tabelas geradas
  contra o manifesto e proíbe literais duplicados nos fragmentos.
- **Mecânicas genéricas no cliente:** a mira/arremesso (`19a-mira-arremesso.js`
  e `19b-bomba-habilidade.js`) usa `isThrowChar`, `aimRangeOf` (lê
  `charInfo(char).range`, fallback `DEFAULT_THROW_RANGE = 3`) e
  `resolveClientThrowTarget(snap, px, py, wantX, wantY, range)` — qualquer
  personagem com `ability.kind: 'throw'` ganha mira/arremesso prontos;
  congelamento usa `isFreezeChar`; o canvas usa sempre os sprites próprios —
  `CHAR_DIR_ARTS` (`charCanvasArtImage`/`preloadCharArt`) e
  `CHAR_BOMB_FX` (`charBombFx`/`charFxReady`/`preloadCharFx`) —, sem desenho
  procedural nem fallback de bomba; `BOOM_FX_PROFILE` (`21-efeitos-visuais.js`)
  só ajusta anel/partículas extras por personagem.

## Shared

- `shared/rules.js` e `shared/maps.js` são UMD e servidos também em
  `/shared/*.js`; são a fonte de regras e do registro de mapas para servidor e
  navegador.
- `shared/characters.js` é UMD e é carregado pelo servidor, pelos scripts
  (`build-client.js`, `check-characters.js`, `botlab.js`, testes) e pelos
  scripts de build; o navegador recebe as tabelas já geradas em
  `public/game.js`. Serve de contrato para personagens: norma única e estrita
  (16 assets próprios nos caminhos canônicos, sem legado/reuso/bomba padrão),
  parâmetros, env, `ability.kind` e `bot.strategy`.

## Scripts e verificação

| Comando | O que faz |
|---|---|
| `npm start` | sobe o jogo oficial (`node server.js`, porta `3000`/`PORT`) |
| `npm run build:client` | regenera `public/game.js` a partir de `src/client/` |
| `npm run check:client` | confere se `public/game.js` está em dia (não grava) |
| `npm run check:characters` | valida manifesto estrito, os 16 assets canônicos de cada personagem em `public/` (dimensões, `role`/`aria-label`, SVG autocontido — inclui os 3 fundos de personagem), órfãos, `CHARS` do servidor, registro (handler + estratégia), tabelas geradas do cliente e o canário de personagem novo |
| `npm run test:character` | E2E de personagem novo (`node test/e2e-new-character.js`): injeta um personagem completo numa cópia temporária e valida build, contrato, cliente (mira/arremesso com `range` próprio), servidor (habilidade, voo, bot, botlab), HTTP real e rejeições |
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
4. `shared/characters.js` é a fonte única do contrato de personagens; o cliente
   recebe as tabelas geradas no build (sem cópias literais) e
   `check:characters` valida manifesto × assets × servidor × cliente.
5. Assets referenciados no manifesto precisam existir em `public/`.
