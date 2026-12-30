# Como estender o Bombarena

Receitas curtas para as mudanças mais comuns, apontando os arquivos certos.
Antes de qualquer PR: rode `npm run check:client`, `npm run check:characters`,
`SMOKE_ONLY=__none__` no smoke e o oráculo (`test/refactor/oracle.js`).

---

## 1. Adicionar um personagem novo

O personagem novo precisa de **todas as peças próprias** (sem reuso de outro
personagem): 4 sprites direcionais (cima/baixo/esquerda/direita), bomba +
folha de explosão próprias, habilidade especial (handler no servidor), ícone,
ícones de bot nas 3 dificuldades, sprites de arena do bot nas 3 dificuldades e
estratégia de bot. Os 4 personagens atuais (`robo`, `neve`, `maga`, `lancador`)
são legados e declaram o reuso explicitamente no manifesto (`reuse`, `legacy`).

### 1.1 Assets em `public/`

Crie os arquivos (SVG/PNG/WebP) nas pastas existentes:

- `public/chars/<id>.svg` (arte base/frente) + `<id>-cima.svg`, `<id>-esquerda.svg`, `<id>-direita.svg` — ou outros nomes, desde que declarados no manifesto;
- `public/bombs/<id>-bomba.svg` (bomba) e `public/assets/fx/<id>-blast-sheet.svg` (folha de explosão; declare `frames`, `frameSize`, `center`, `radius`, `fuseTip` em `bomb`);
- `public/bots/icons/<id>-facil.svg`, `<id>-medio.svg`, `<id>-dificil.svg` (ícones de lobby/HUD);
- `public/bots/arena/<id>-facil.svg`, `<id>-medio.svg`, `<id>-dificil.svg` (sprites de arena).

### 1.2 Manifesto — `shared/characters.js`

Adicione a entrada em `CHARACTERS`; a ordem das chaves é a ordem exibida em
`CHAR_ORDER`/`BOT_CHAR_IDS` (o manifesto não mantém listas paralelas):

```js
novo: {
  id: 'novo', name: 'Novo', icon: '✨',
  art: 'chars/novo.svg', canvasArt: 'chars/novo.svg',
  dirArts: { up: 'chars/novo-cima.svg', down: 'chars/novo.svg', left: 'chars/novo-esquerda.svg', right: 'chars/novo-direita.svg' },
  reuse: { dirs: null, bomb: null },          // null = peça própria (obrigatório para personagem novo)
  bomb: { kind: 'custom', art: 'bombs/novo-bomba.svg', blastSheet: 'assets/fx/novo-blast-sheet.svg', frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16] },
  ability: { id: 'nova-habilidade', name: 'Nome', icon: '✨', short: 'Resumo curto.', desc: 'Descrição com números. Recarga: 6 s.' },
  params: { cooldownMs: 6000, range: 2 },      // params do jogo (cliente + servidor)
  serverFields: ['range', 'cooldownMs'],       // subconjunto que vai para CHARS no servidor (ordem importa)
  env: { cooldownMs: { name: 'ARENA_NOVO_CD_MS', min: 0 } }, // override opcional de teste
  bot: {
    strategy: 'novo',                          // id da estratégia em src/server/characters/strategies/ (ou 'lancador' p/ reutilizar)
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
A bomba/explosão próprias (`bomb.kind: 'custom'`) e os 4 sprites direcionais
(`dirArts` distintos) entram sozinhos em `CHAR_BOMB_FX`/`CHAR_DIR_ARTS`.

`validateManifest()`/`validateCharacter(def, { strictNew: true })` rejeitam
peça faltando, asset repetido entre personagens, habilidade/estratégia
duplicada, env fora do padrão etc. `assetPathsOf(def)` lista tudo que
`check-characters.js` confere em `public/`.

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
- **Bomba/explosão custom:** `CHAR_BOMB_FX` + `charBombFx`/`charFxReady`
  (`22e-canvas-efeitos.js`/`22f-canvas-fogo.js`) e o perfil de efeitos
  `BOOM_FX_PROFILE` em `21-efeitos-visuais.js`; a arte alternativa desenhada
  no canvas vem de `CUSTOM_BOMB_FALLBACK` (`22d-canvas-personagens.js`).
- **Habilidade com mecânica nova** (fora de `throw`/`freeze`): adicione o
  helper no bloco gerado por `scripts/build-client.js` e use-o no fragmento
  adequado; `public/index.html` só muda se houver UI nova.

Depois rode `npm run build:client` (gera `public/game.js`) e
`npm run check:characters` (paridade manifesto × assets × servidor × tabelas
geradas; também proíbe tabelas literais duplicadas nos fragmentos).

### 1.6 Checklist final do personagem novo

1. `node scripts/check-characters.js` → OK (inclui canário de peça obrigatória).
2. `npm run test:character` → E2E numa cópia temporária com um personagem novo
   completo (build, cliente, servidor, bot/botlab, HTTP real e rejeições).
3. `SMOKE_ONLY=__none__` no smoke → 229 ok.
4. Oráculo idêntico à linha de base (se não mexeu nos legados).
5. In-game: criar sala, escolher o personagem, usar a habilidade, ver um bot
   com ele nas 3 dificuldades, conferir console limpo.

---

## 2. Adicionar um mapa

- Dados/registro: `shared/maps.js` (`MAPS`, `DEFAULT_MAP_ID`, `cleanMapId`,
  `assetUrl`, `mergeTheme`, `normalizeEvent`, `eventFor`) — textos, assets,
  tema, `event` (`voltaic-gem` ou `null`), fx.
- Arte em `public/assets/maps/<id>/` (`thumb.jpg`, `lobby-bg.jpg`,
  `match-ultrawide.jpg`, `match-portrait.jpg`, `theme.json`, `fx/`).
- Eventos da arena: `src/server/arena-events.js` registra por `kind`
  (ex.: `EVENT_KINDS['voltaic-gem']`); se o mapa usar um evento novo, registre
  o `kind` lá e aponte `eventFor(mapId)` para ele.
- O smoke tem verificações estáticas do registro de mapas; rode
  `SMOKE_ONLY=__none__`.

## 3. Adicionar um evento da arena

1. `src/server/arena-events.js`: registre o `kind` em `EVENT_KINDS` com
   `warnMs`, `endGuardMs`, `pick`, `fire` (e regras próprias), usando as
   dependências injetadas por `arena-bridge.js`.
2. `shared/maps.js`: associe o `kind` ao mapa em `eventFor(mapId)`.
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
