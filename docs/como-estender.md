# Como estender o Bombarena

Receitas curtas para as mudanças mais comuns, apontando os arquivos certos.
Antes de qualquer PR: rode `npm run check:client`, `npm run check:characters`,
`npm run check:maps`, `SMOKE_ONLY=__none__` no smoke e o oráculo (`test/refactor/oracle.js`).

---

## 1. Adicionar um personagem novo

A norma é **única e estrita para todo personagem** (sem legado, sem reuso de
arte e sem bomba padrão): cada um precisa das **16 peças próprias** — card,
3 fundos de personagem (card de seleção, card "Seu personagem" do lobby e
card do jogador), 4 sprites direcionais distintos (cima/baixo/esquerda/direita),
bomba + folha de explosão com 8 quadros, 3 ícones de bot e 3 sprites de arena
de bot —, além de habilidade especial (handler no servidor) e estratégia de
bot. Os 4 personagens atuais (`robo`, `neve`, `maga`, `lancador`) seguem
exatamente a mesma norma; campos legados (`legacy`, `reuse`, `canvasArt`,
`bomb.kind`) são proibidos no manifesto e nenhum caminho de asset pode ser
compartilhado entre personagens.

### 1.1 Assets em `public/` (16 arquivos, caminhos canônicos)

Crie os arquivos abaixo — os caminhos são fixos (derivados do `id`):

- `public/chars/<id>.svg` — card/frente 128×128 com fundo;
- `public/chars/bg/<id>-selecao.svg` (320×400), `public/chars/bg/<id>-lobby.svg` (480×208) e `public/chars/bg/<id>-jogador.svg` (640×100) — fundos de personagem obrigatórios (ver `docs/fundos-personagem.md`); o CSS padrão `public/chars/bg/fundos-personagem.css` aplica os 3 automaticamente via `--char-bg` gerado do manifesto;
- `public/chars/<id>-cima.svg`, `<id>-baixo.svg`, `<id>-esquerda.svg`, `<id>-direita.svg` — sprites direcionais 128×128 transparentes e distintos; o `baixo` é a arte própria de frente do personagem (não é o card com fundo);
- `public/bombs/<id>-bomba.svg` — bomba 128×128 transparente (centro em `[64, 68]`, raio 42, pavio em `[96, 16]`);
- `public/assets/fx/<id>-blast-sheet.svg` — spritesheet 1024×128 com 8 quadros de 128×128 (explosão própria);
- `public/bots/icons/<id>-facil.svg`, `<id>-medio.svg`, `<id>-dificil.svg` — ícones de lobby/HUD 64×64;
- `public/bots/arena/<id>-facil.svg`, `<id>-medio.svg`, `<id>-dificil.svg` — sprites de arena 128×128 transparentes.

Os SVGs são autocontidos (`width`/`height` iguais ao `viewBox`, `role="img"`,
`aria-label`; sem `<script>`, `<image>`, `<foreignObject>` ou `href` externo).
Qualquer SVG fora desses caminhos nas pastas `chars/`, `chars/bg/` (exceto
`chars/bg/fundos-personagem.css`), `bombs/` (exceto
`bombs/bomba-atomica.png`), `assets/fx/`, `bots/icons/`, `bots/arena/` ou na
raiz de `public/bots/` é acusado como órfão pelo validador.

### 1.2 Manifesto — `shared/characters.js`

Adicione a entrada em `CHARACTERS`; a ordem das chaves é a ordem exibida em
`CHAR_ORDER`/`BOT_CHAR_IDS` (o manifesto não mantém listas paralelas):

```js
novo: {
  id: 'novo', name: 'Novo', icon: '✨',
  art: 'chars/novo.svg',
  backgrounds: { selecao: 'chars/bg/novo-selecao.svg', lobby: 'chars/bg/novo-lobby.svg', jogador: 'chars/bg/novo-jogador.svg' },
  dirArts: { up: 'chars/novo-cima.svg', down: 'chars/novo-baixo.svg', left: 'chars/novo-esquerda.svg', right: 'chars/novo-direita.svg' },
  bomb: { art: 'bombs/novo-bomba.svg', blastSheet: 'assets/fx/novo-blast-sheet.svg', frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16] },
  ability: { id: 'nova-habilidade', name: 'Nome', icon: '✨', short: 'Resumo curto.', desc: 'Descrição com números. Recarga: 6 s.' },
  params: { cooldownMs: 6000, range: 2 },      // params do jogo (cliente + servidor)
  serverFields: ['range', 'cooldownMs'],       // subconjunto que vai para CHARS no servidor (ordem importa)
  env: { cooldownMs: { name: 'ARENA_NOVO_CD_MS', min: 0 } }, // override opcional de teste
  bot: {
    strategy: 'novo',                          // id da estratégia em src/server/characters/strategies/ (ou 'lancador' p/ reutilizar a mecânica de arremesso)
    icons: { easy: 'bots/icons/novo-facil.svg', medium: 'bots/icons/novo-medio.svg', hard: 'bots/icons/novo-dificil.svg' },
    arts: { easy: 'bots/arena/novo-facil.svg', medium: 'bots/arena/novo-medio.svg', hard: 'bots/arena/novo-dificil.svg' },
  },
},
```

`ability.id` é único por personagem. `ability.kind` é opcional e declara a
**mecânica compartilhada** (`shield`, `freeze`, `blink`, `throw`; ausente =
próprio `ability.id`). Para um personagem de **arremesso** que reutiliza a mira
genérica do Lançador no servidor e no cliente, use:

```js
ability: { id: 'lancar', kind: 'throw', name: 'Arremesso', icon: '🐤', short: '...', desc: '...' },
params: { cooldownMs: 4500, range: 2, minFuseMs: 1000, flightSpeed: 0.25 },
serverFields: ['range', 'minFuseMs', 'flightSpeed', 'cooldownMs'],
bot: { strategy: 'lancador', /* icons/arts próprios nas 3 dificuldades */ },
```

O cliente lê `abilityKind`/`params` das tabelas geradas: `isThrowChar` liga a
mira/arremesso e `aimRangeOf` usa `params.range` como raio circular (o
Lançador tem `range: 3`; o novo pode ter outro valor sem tocar no cliente).
A bomba/explosão próprias (`bomb`) e os 4 sprites direcionais (`dirArts`
distintos) entram sozinhos em `CHAR_BOMB_FX`/`CHAR_DIR_ARTS` — todos os
personagens têm as duas tabelas preenchidas.

`validateManifest()`/`validateCharacter(def)` rejeitam peça faltando, caminho
fora do canônico, campos legados (`legacy`, `reuse`, `canvasArt`,
`bomb.kind`), asset compartilhado entre personagens, direções/bombas/artes de
bot repetidas, habilidade duplicada etc. `canonicalAssetsOf(id)` devolve os 16
caminhos canônicos e `assetPathsOf(def)` lista tudo que `check-characters.js`
confere em `public/` (incluindo órfãos e o canário de personagem novo).

### 1.3 Habilidade — `src/server/characters/abilities/<id>.js`

```js
'use strict';
module.exports = {
  id: 'nova-habilidade',          // precisa bater com ability.id do manifesto
  use(api, { room, p, msg, now, dir, cfg }) {
    // checagens de recarga/estado específicas (veja robo/neve/maga/lancador)
    // api traz os helpers de src/server/abilities.js (nearestCell, bombAt,
    // collectPowerup, speedPxPerMs, dropHeldBomb, ...) e constantes.
    return { ok: true, changed: true }; // ou { ok:false, code:'...', msg:'...' }
  },
  // opcional: mecânica passiva de empurrar bomba congelada (como neve.js)
  // pushFrozenBomb(api, room, p, dir, now, cfg) { ... },
};
```

- O arquivo se chama `<charId>.js` (mesmo id do manifesto) e é descoberto
  automaticamente por `characters/abilities/index.js` — não edite o índice.
  O `id` exportado precisa bater com `ability.id`.
- **Reutilizar mecânica compartilhada:** se `ability.kind === 'throw'`, o
  handler do personagem pode ser só uma fachada para o arremesso genérico de
  `src/server/abilities/throw.js` (mira, voo, pouso, recarga, CD de plantar,
  dono original e `throwConfigFor`/`range` do manifesto):

  ```js
  'use strict';
  const { throwAbilityUse } = require('../../abilities/throw.js');
  module.exports = { id: 'lancar', use: throwAbilityUse };
  ```

  (é o que `characters/abilities/lancador.js` faz; congelamento tem
  `src/server/abilities/freeze.js`).
- As checagens comuns (vivo/em rodada, atordoado, buffs, direção) já ficam em
  `src/server/abilities.js` antes do despacho.
- Se a habilidade precisar de algo novo de `abilities.js`, exponha no objeto
  `abilityApi` de `src/server/abilities.js`.
- Se a habilidade tiver efeitos/regras em outros pontos (ex.: `killCheck`,
  `processExplosions`, `tickRoom`), toque nesses módulos (`effects.js`,
  `tick.js`, `movement.js`) — hoje o Robô é tratado no escudo em `effects.js`.

### 1.4 Estratégia de bot — `src/server/characters/strategies/<id>.js`

Crie o módulo `src/server/characters/strategies/<id>.js` exportando
`{ id: '<id>', ...hooks }` com o mesmo `<id>` de `bot.strategy` no manifesto.
Os arquivos são descobertos automaticamente por `strategies/index.js` (não
edite o índice). Para **reutilizar** uma estratégia existente, só aponte
`bot.strategy` para ela no manifesto (ex.: `'lancador'` para um novo
personagem de arremesso; a estratégia usa `isThrowCharacter`/`throwConfigFor`,
não o id do personagem).
Hooks disponíveis (todos opcionais; veja `STRATEGY_HOOKS` em `strategies/index.js`
e o uso em `src/server/bots/think.js`):

| Hook | Quando é chamado |
|---|---|
| `hasPendingPlan(p)` / `runPendingPlan(room,p,now,danger,lv)` | início do think, antes de perigo |
| `hasPendingEscape(p)` / `runPendingEscape(room,p,now,lv)` | idem, logo depois |
| `onDangerStart(...)` | entrou em perigo (antes da fuga) |
| `onInDanger(...)` | em perigo, antes de planejar fuga |
| `onEscapePush(...)` | armadilha / rota bloqueada |
| `onTrapped(room,p,now,danger,lv,flee)` | encurralada sem fuga a pé |
| `considerReactive(room,p,now,lv,trapped)` | enquanto em perigo |
| `seekBolt(room,p,now,danger)` | fora de perigo, antes do modo Supercharged |
| `isSupercharged(p,now)` / `considerProactive(room,p,now,lv)` | modo Supercharged / fora de perigo |
| `onCalm(...)` / `onCalmStart(...)` | fora de perigo (comportamento pró-ativo) |
| `riskyPlant(room,p,now,lv,info)` | antes de plantar (info de fuga) |
| `throwWorthPlanting(room,p,now,lv)` / `afterThrowPlantPlaced(room,p,now,ai)` | decisão de plantar pensando no arremesso |
| `onRoam(room,p,now,nav,danger,lv)` | navegação livre |
| `onFollowBlocked(room,p,dir,now,ai)` | bloqueado no follow-path |
| `updateAim(room,p,now)` | enquanto `p.aimBombId` (mira) |
| `blinkBest(...)` | exposto para `server.js` (Maga) |

Regras de ouro: **não altere a ordem de chamadas nem os sorteios dos bots
existentes** (o oráculo compara partidas com semente fixa). Se precisar de um
hook novo, adicione em `STRATEGY_HOOKS` e em `think.js`, mantendo o
comportamento dos 4 personagens atuais. Estratégias podem usar os módulos de
`src/server/bots/` (ex.: `robo.js` usa `botUseAbility`, `botBoltSeekTarget`).

### 1.5 Cliente — `src/client/` e build

O cliente **não carrega** `shared/characters.js` em runtime e **não tem
tabelas literais** para editar. O build injeta em `src/client/01-constantes.js`
(no marcador `/*__CHARACTER_TABLES__*/`) as tabelas geradas do manifesto:
`CHAR_ORDER`, `BOT_CHAR_IDS`, `CHARS` (com `abilityKind` e `params`),
`CHAR_DIR_ARTS`, `CHAR_BOMB_FX`, `BOT_LEVELS` e os helpers `charInfo`,
`charArtUrl`, `charBombFx`, `isThrowChar`, `isFreezeChar`, `botLevelInfo`,
`botCharKey`, `botArtUrl`, `botIconUrl`. Para um personagem novo basta
declarar tudo no manifesto e rodar `npm run build:client`: ícones/artes de bot,
sprites direcionais, bomba/explosão e textos entram sozinhos.

- **Mira/arremesso:** já é genérica para `ability.kind: 'throw'`
  (`19a-mira-arremesso.js`/`19b-bomba-habilidade.js` usam `isThrowChar`,
  `aimRangeOf(me)` = `params.range` e `resolveClientThrowTarget`); nenhuma
  linha nova no cliente é necessária.
- **Bomba/explosão próprias:** `CHAR_BOMB_FX` + `charBombFx`/`charFxReady`
  (`22c-canvas-arena.js`/`22d-canvas-personagens.js`/`22f-canvas-fogo.js`) e o
  perfil de efeitos `BOOM_FX_PROFILE` em `21-efeitos-visuais.js`. O canvas
  desenha sempre o sprite próprio (bomba e spritesheet de 8 quadros), sem
  fallback procedural nem paletas de chama por personagem; `preloadCharFx()`
  pré-rasteriza os SVGs uma vez em canvas offscreen.
- **Personagens no canvas:** `drawPlayer` usa sempre sprite — bots com
  `botArtImage(p.botLevel, pchar)` (arena do personagem sorteado) e humanos com
  `charCanvasArtImage(pchar, facing)` (`CHAR_DIR_ARTS`, 1=cima, 2=baixo,
  3=esquerda, 4=direita); `preloadCharArt()` carrega as 4 direções de todos.
- **Habilidade com mecânica nova** (fora de `throw`/`freeze`): adicione o
  helper no bloco gerado por `scripts/build-client.js` e use-o no fragmento
  adequado; `public/index.html` só muda se houver UI nova.

Depois rode `npm run build:client` (gera `public/game.js`) e
`npm run check:characters` (paridade manifesto × assets × servidor × tabelas
geradas; também proíbe tabelas literais duplicadas nos fragmentos).

### 1.6 Checklist final do personagem novo

1. `node scripts/check-characters.js` → OK (16 assets canônicos, manifesto,
   paridade servidor/cliente, órfãos e canário de peça obrigatória).
2. `npm run test:character` → E2E numa cópia temporária com um personagem novo
   completo (build, cliente, servidor, bot/botlab, HTTP real e rejeições).
3. `SMOKE_ONLY=__none__` no smoke → estáticos ok.
4. Oráculo idêntico à linha de base (mudança visual não altera a simulação).
5. In-game: criar sala, escolher o personagem, usar a habilidade, ver um bot
   com ele nas 3 dificuldades, conferir console limpo.

---

## 2. Adicionar um mapa (contrato firmado)

Um mapa só é aceito como válido se entregar o **pacote completo**: Mapa +
Tema + Thumb/arte + Evento(s) únicos + Trilha sonora. A validação estrutural
fica em `shared/maps.js` (`validateMap`/`validateMaps`; mapas fora do contrato
saem de `MAPS` e aparecem em `MAP_ERRORS`) e a checagem em disco (arquivos,
`theme.json` espelhado, `SOUND_FILES`/`SOUND_GAIN`) em
`src/server/map-contract.js` — o servidor não sobe com erro e
`npm run check:maps` (`scripts/check-maps.js`) lista os problemas.

- **Mapa:** entrada em `RAW_MAPS` de `shared/maps.js` com `id` (minúsculas,
  números e hífen, igual à chave), `name`, `tagline` e `description`.
- **Tema:** paletas completas `arena` (com `wall` e `brick`), `lobby` e
  `match` (todas as chaves de `DEFAULT_ARENA`/`DEFAULT_LOBBY`/`DEFAULT_MATCH`)
  e `public/assets/maps/<id>/theme.json` espelhando o registro (mesmos
  textos, assets, paletas, `event`/`events`, `music` e `fx`).
- **Thumb/arte:** `assets.thumb`, `assets.lobbyBg`, `assets.matchUltrawide`
  e `assets.matchPortrait` em `public/assets/maps/<id>/` (arquivos JPG reais;
  o thumb aparece no seletor de mapa).
- **Evento(s) únicos:** `events` com pelo menos um `{ kind, name }` de
  `EVENT_KINDS`, sem repetir `kind` no mesmo mapa nem em outro mapa; `event`
  repete `events[0]`. Evento novo também precisa de handler em
  `src/server/arena-events.js`, snapshot/cliente e bots.
- **Trilha sonora:** `music: { key, file }` no registro (ex.:
  `{ key: 'musicVoltaic', file: 'assets/audio/bombarena_arena_voltaica.ogg' }`),
  arquivo OGG em `public/assets/audio/` e a mesma chave/arquivo em
  `SOUND_FILES` e com ganho positivo em `SOUND_GAIN` de
  `src/client/06a-som-config.js`; `Sound.musicTrack()` lê `music.key` do mapa.
- **Assets/FX:** arte em `public/assets/maps/<id>/` (`fx/` para sprites) e
  `fx` opcional no registro para os efeitos de ambiente.
- Rode `npm run check:maps`, `npm run build:client` se tocar o cliente e o
  smoke; o teste `[18]` cobre o contrato com um mapa válido e variações
  incompletas (sem thumb, sem tema, sem evento, evento repetido/desconhecido,
  sem trilha).

## 3. Adicionar um evento da arena

1. `src/server/arena-events.js`: registre o `kind` em `EVENT_KINDS` com
   `warnMs`, `endGuardMs`, `pick`, `fire` (e regras próprias), usando as
   dependências injetadas por `arena-bridge.js`.
2. `shared/maps.js`: acrescente o `kind` em `EVENT_KINDS`/`EVENT_DEFAULT_NAMES`
   e declare `{ kind, name }` em `events` do mapa dono (cada `kind` pertence a
   um só mapa; `event` repete `events[0]`; o `theme.json` do mapa espelha).
3. Snapshot/HUD/cliente: `snapshot.js` já expõe `event`; o cliente desenha no
   canvas (`src/client/22c-canvas-arena.js`, `05b-map-fx.js`–`05f-map-fx-frame.js`
   para efeitos por mapa, `21-efeitos-visuais.js`) e o HUD em `17-hud.js`.
4. `node scripts/build-client.js` e testes.

## 4. Adicionar/modificar UI do cliente

1. Edite o fragmento em `src/client/` (numeração indica a ordem de carga —
   `00`…`27`; `manifest.json` define a concatenação).
2. `npm run build:client`.
3. `SMOKE_ONLY=__none__` (regexes do cliente) e teste in-game em desktop,
   celular retrato e celular paisagem.

## 5. Onde mexer em regras do jogo

| Assunto | Arquivo |
|---|---|
| Constantes/tempos/tabuleiro/eventos (Raio/NUKE/Borboleta) | `shared/rules.js` (+ `shared/maps.js` p/ mapas) |
| Constantes e env do servidor | `src/server/config.js` |
| Personagem (params/env/peças) | `shared/characters.js` |
| Habilidade (servidor) | `src/server/characters/abilities/<id>.js` + `abilities.js`/`effects.js` |
| Estratégia de bot | `src/server/characters/strategies/<id>.js` + `bots/think.js` |
| Bombas/explosões | `src/server/bombs.js`, `src/server/effects.js` |
| Movimento/colisão (servidor) | `src/server/movement.js` |
| Movimento/predição (cliente) | `src/client/20a-movimento-estado.js`, `20b-movimento-colisao.js`, `20c-movimento-update.js` |
| Mira/arremesso genéricos (cliente) | `src/client/19a-mira-arremesso.js`, `19b-bomba-habilidade.js` |
| Salas/lobby/protocolo | `src/server/rooms.js`, `lobby.js`, `protocol.js`, `lifecycle.js` |
| HTTP/`/healthz` | `src/server/http.js` |

## 6. Testes e ferramentas

- **Smoke:** `node test/smoke.js` (porta `3999` por padrão; `SMOKE_PORT=41xx`;
  `SMOKE_ONLY=22` roda só o bloco `[22]`; `SMOKE_ONLY=__none__` só estáticos).
  O smoke lê o código do servidor via `readServerSource()` (em `test/smoke.js`),
  que percorre `src/server/` automaticamente e inclui `shared/characters.js` e
  `server.js`: novos arquivos/módulos já entram nas verificações estáticas.
- **Oráculo:** `node test/refactor/oracle.js --out x.json` e depois
  `--compare x.json` (contratos/exports, botlab e mapas). Use uma linha de base
  gerada antes da sua mudança; para mudanças que não alteram comportamento, o
  resultado tem que ser `ORÁCULO IDÊNTICO À LINHA DE BASE`.
- **Botlab:** `npm run botlab` (partidas só com bots, headless).
- **Personagens:** `npm run check:characters` (contrato) e
  `npm run test:character` (E2E de personagem novo numa cópia temporária).
- **Cliente:** `npm run check:client` / `npm run build:client`.
