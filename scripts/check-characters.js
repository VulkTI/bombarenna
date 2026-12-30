#!/usr/bin/env node
/*
 * Valida o contrato de personagens do Bombarena:
 *  1. shared/characters.js (manifesto) — peças obrigatórias e reuso declarado;
 *  2. todos os assets existem em public/ e não fogem da pasta;
 *  3. servidor — CHARS construído do manifesto (mesmos campos/valores/ordem)
 *     e registro com handler de habilidade + estratégia de bot para cada um;
 *  4. cliente — tabelas de exibição (CHARS, BOT_LEVELS, CHAR_ORDER, artes
 *     direcionais) batem com o manifesto (cliente é a apresentação; o
 *     manifesto é a fonte dos dados);
 *  5. canário — um personagem NOVO sem todas as peças próprias é rejeitado, e
 *     um personagem novo completo passa; defineCharacter rejeita peça faltando.
 *
 * Uso: node scripts/check-characters.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const manifestMod = require(path.join(ROOT, 'shared', 'characters.js'));
const { CHARACTERS, ART_DIRECTIONS, BOT_LEVELS } = manifestMod;

const problems = [];
function fail(msg) { problems.push(msg); }
function check(cond, msg) { if (!cond) fail(msg); }

// ---------------------------------------------------------------------------
// 1) Manifesto: validação completa + peças próprias para não-legado
// ---------------------------------------------------------------------------
for (const e of manifestMod.validateManifest()) fail('manifesto: ' + e);

// ---------------------------------------------------------------------------
// 2) Assets existem em public/
// ---------------------------------------------------------------------------
const PUBLIC = path.join(ROOT, 'public');
for (const def of manifestMod.listCharacters()) {
  for (const { what, path: rel } of manifestMod.assetPathsOf(def)) {
    const abs = path.resolve(PUBLIC, rel);
    if (!abs.startsWith(PUBLIC + path.sep)) { fail(`${def.id}: asset ${rel} (${what}) escapa de public/`); continue; }
    if (!fs.existsSync(abs)) { fail(`${def.id}: asset ausente public/${rel} (${what})`); continue; }
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size === 0) fail(`${def.id}: asset vazio public/${rel} (${what})`);
    if (/\.svg$/i.test(rel)) {
      const head = fs.readFileSync(abs, 'utf8').slice(0, 300);
      if (!/<svg[\s>]/i.test(head)) fail(`${def.id}: public/${rel} não parece um SVG`);
    }
  }
}

// ---------------------------------------------------------------------------
// 3) Servidor: CHARS do manifesto + registro (handler + estratégia)
// ---------------------------------------------------------------------------
{
  // Limpa as sobrescritas ARENA_* deste processo para conferir os padrões do
  // manifesto exatamente como o servidor os monta sem ambiente customizado.
  const envNames = new Set();
  for (const def of manifestMod.listCharacters()) {
    for (const env of Object.values(def.env || {})) envNames.add(env.name);
  }
  for (const n of envNames) delete process.env[n];

  const serverCharsMod = require(path.join(ROOT, 'src', 'server', 'characters.js'));
  const expected = {};
  for (const id of manifestMod.characterIds()) {
    const def = CHARACTERS[id];
    const row = { id: def.id, ability: def.ability.id };
    for (const f of def.serverFields) row[f] = def.params[f];
    expected[id] = row;
  }
  check(
    JSON.stringify(serverCharsMod.CHARS) === JSON.stringify(expected),
    `servidor: CHARS diverge do manifesto (esperado ${JSON.stringify(expected)}, obtido ${JSON.stringify(serverCharsMod.CHARS)})`
  );
  check(serverCharsMod.CHAR_IDS.join(',') === manifestMod.characterIds().join(','), 'servidor: CHAR_IDS diverge do manifesto');
  check(serverCharsMod.cleanChar('__nao_existe__') === manifestMod.DEFAULT_CHARACTER_ID, 'servidor: cleanChar sem fallback para DEFAULT_CHARACTER_ID');

  const reg = require(path.join(ROOT, 'src', 'server', 'characters', 'index.js'));
  for (const id of manifestMod.characterIds()) {
    const def = CHARACTERS[id];
    const rec = reg.getCharacter(id);
    if (!rec) { fail(`servidor: personagem "${id}" não registrado`); continue; }
    check(typeof rec.abilityHandler === 'function', `servidor: "${id}" sem abilityHandler`);
    check(rec.abilityId === def.ability.id, `servidor: "${id}" abilityId ${rec.abilityId} != ${def.ability.id}`);
    check(rec.strategy && rec.strategy.id === def.bot.strategy, `servidor: "${id}" estratégia diverge do manifesto`);
    check(reg.strategies.getStrategy(def.bot.strategy) === rec.strategy, `servidor: estratégia "${def.bot.strategy}" não registrada`);
  }
  // Toda estratégia registrada precisa estar referenciada por algum personagem.
  const usedStrategies = new Set(manifestMod.listCharacters().map((d) => d.bot.strategy));
  for (const s of reg.strategies.listStrategies()) {
    if (!usedStrategies.has(s.id)) fail(`servidor: estratégia "${s.id}" registrada mas não usada por nenhum personagem`);
  }
}

// ---------------------------------------------------------------------------
// 4) Cliente: tabelas GERADAS de shared/characters.js pelo build
//    (scripts/build-client.js injeta no marcador /*__CHARACTER_TABLES__*/ de
//    01-constantes.js; public/game.js precisa estar em dia)
// ---------------------------------------------------------------------------
{
  const clientDir = path.join(ROOT, 'src', 'client');
  let tables = null;
  try {
    const build = require(path.join(ROOT, 'scripts', 'build-client.js'));
    const gen = build.generateCharacterTablesSource();
    tables = new Function(
      gen + '\n; return { CHARS, CHAR_ORDER, BOT_CHAR_IDS, BOT_LEVELS, CHAR_DIR_ARTS, CHAR_BOMB_FX, charInfo, botArtUrl, botIconUrl };'
    )();
    const built = build.buildClientSource();
    const outPath = path.join(ROOT, 'public', 'game.js');
    const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null;
    check(current === built, 'cliente: public/game.js está desatualizado em relação a src/client/ (rode node scripts/build-client.js)');
    // O marcador precisa existir exatamente em 01-constantes.js, e nenhum
    // fragmento pode reintroduzir tabelas literais duplicadas à mão.
    const marker = build.TABLE_MARKER;
    let markerHits = 0;
    for (const file of fs.readdirSync(clientDir).filter((f) => f.endsWith('.js'))) {
      const text = fs.readFileSync(path.join(clientDir, file), 'utf8');
      if (text.includes(marker)) markerHits += 1;
      for (const forbidden of [/^  const CHARS = \{/m, /^  const BOT_LEVELS = \{/m, /^  const CHAR_ORDER = /m, /^  const BOT_CHAR_IDS = /m, /^  const CHAR_DIR_ARTS = \{/m, /^  const CHAR_BOMB_FX = \{/m, /LANCADOR_RANGE\b/, /\bLANC_CHAR_DIR_ARTS\b/]) {
        if (forbidden.test(text)) fail(`cliente: ${file} contém tabela/constante literal duplicada (${forbidden})`);
      }
    }
    check(markerHits === 1, `cliente: esperado 1 marcador ${marker} em src/client (achado ${markerHits})`);
  } catch (err) {
    fail('cliente: não foi possível gerar/ler as tabelas (' + err.message + ')');
  }
  if (tables) {
    const { CHARS: clientChars, BOT_LEVELS: clientBotLevels, CHAR_ORDER: clientCharOrder, BOT_CHAR_IDS: clientBotCharIds, CHAR_DIR_ARTS: clientDirArts, CHAR_BOMB_FX: clientBombFx } = tables;
    const ids = manifestMod.characterIds();
    check(clientCharOrder.join(',') === ids.join(','), `cliente: CHAR_ORDER (${clientCharOrder}) diverge do manifesto (${ids})`);
    check(clientBotCharIds.join(',') === ids.join(','), `cliente: BOT_CHAR_IDS (${clientBotCharIds}) diverge do manifesto (${ids})`);
    check(Object.keys(clientChars).join(',') === ids.join(','), 'cliente: ordem das chaves de CHARS diverge do manifesto');
    const metaKeys = new Set(['id', 'name', 'icon', 'art', 'canvasArt', 'ability', 'abilityKind', 'abilityName', 'abilityIcon', 'abilityShort', 'abilityDesc']);
    for (const id of ids) {
      const def = CHARACTERS[id];
      const c = clientChars[id];
      if (!c) { fail(`cliente: CHARS.${id} ausente`); continue; }
      const expect = {
        id, name: def.name, icon: def.icon, art: def.art,
        ability: def.ability.id, abilityKind: manifestMod.abilityKindOf(def),
        abilityName: def.ability.name, abilityIcon: def.ability.icon,
        abilityShort: def.ability.short, abilityDesc: def.ability.desc,
      };
      if (def.canvasArt != null) expect.canvasArt = def.canvasArt;
      for (const k of Object.keys(expect)) {
        if (c[k] !== expect[k]) fail(`cliente: CHARS.${id}.${k} = ${JSON.stringify(c[k])} difere do manifesto (${JSON.stringify(expect[k])})`);
      }
      if (expect.canvasArt === undefined && c.canvasArt !== undefined) fail(`cliente: CHARS.${id}.canvasArt existe no cliente mas não no manifesto`);
      for (const [k, v] of Object.entries(def.params || {})) {
        if (c[k] !== v) fail(`cliente: CHARS.${id}.${k} = ${JSON.stringify(c[k])} difere do manifesto (${JSON.stringify(v)})`);
      }
      for (const k of Object.keys(c)) {
        if (!metaKeys.has(k) && !(k in (def.params || {}))) fail(`cliente: CHARS.${id}.${k} existe no cliente mas não no manifesto`);
      }
      check(clientChars[id] === tables.charInfo(id), `cliente: charInfo(${id}) não devolve CHARS.${id}`);
      // Artes direcionais: direções próprias (não-reuso) ganham entrada em
      // CHAR_DIR_ARTS (códigos 1=cima, 2=baixo, 3=esquerda, 4=direita); reuso
      // single-sprite fica fora e usa a arte base nas 4 direções.
      if (!def.reuse || def.reuse.dirs !== 'single-sprite') {
        const base = c.canvasArt || c.art;
        check(def.dirArts.down === base, `cliente: ${id}: dirArts.down (${def.dirArts.down}) deveria ser a arte base do canvas (${base})`);
        const dirMap = clientDirArts[id];
        if (!dirMap) { fail(`cliente: ${id}: CHAR_DIR_ARTS.${id} ausente`); }
        else {
          check(dirMap[1] === def.dirArts.up, `cliente: CHAR_DIR_ARTS.${id}[1] (cima) difere do manifesto`);
          check(dirMap[2] === def.dirArts.down, `cliente: CHAR_DIR_ARTS.${id}[2] (baixo) difere do manifesto`);
          check(dirMap[3] === def.dirArts.left, `cliente: CHAR_DIR_ARTS.${id}[3] (esquerda) difere do manifesto`);
          check(dirMap[4] === def.dirArts.right, `cliente: CHAR_DIR_ARTS.${id}[4] (direita) difere do manifesto`);
        }
      } else {
        for (const dir of ART_DIRECTIONS) {
          check(def.dirArts[dir] === def.art, `cliente: ${id}: reuso single-sprite deveria apontar ${dir} para ${def.art}`);
        }
        check(clientDirArts[id] === undefined, `cliente: ${id}: reuso single-sprite não deveria ter CHAR_DIR_ARTS.${id}`);
      }
      // Bomba própria (bomb.kind === 'custom') -> CHAR_BOMB_FX; bomba padrão
      // fica fora e usa o desenho procedural padrão do canvas.
      const bfx = clientBombFx[id];
      if (def.bomb && def.bomb.kind === 'custom') {
        if (!bfx) { fail(`cliente: CHAR_BOMB_FX.${id} ausente (bomb.kind custom)`); }
        else {
          for (const k of ['art', 'blastSheet', 'frames', 'frameSize', 'radius']) {
            if (bfx[k] !== def.bomb[k]) fail(`cliente: CHAR_BOMB_FX.${id}.${k} difere do manifesto`);
          }
          if (JSON.stringify(bfx.center) !== JSON.stringify(def.bomb.center)) fail(`cliente: CHAR_BOMB_FX.${id}.center difere do manifesto`);
          if (JSON.stringify(bfx.fuseTip) !== JSON.stringify(def.bomb.fuseTip)) fail(`cliente: CHAR_BOMB_FX.${id}.fuseTip difere do manifesto`);
        }
      } else {
        check(bfx === undefined, `cliente: CHAR_BOMB_FX.${id} existe mas a bomba não é custom`);
      }
      for (const lv of BOT_LEVELS) {
        const lvInfo = clientBotLevels[lv];
        if (!lvInfo) { fail(`cliente: BOT_LEVELS.${lv} ausente`); continue; }
        check(lvInfo.arts && lvInfo.arts[id] === def.bot.arts[lv], `cliente: BOT_LEVELS.${lv}.arts.${id} difere do manifesto`);
        check(lvInfo.icons && lvInfo.icons[id] === def.bot.icons[lv], `cliente: BOT_LEVELS.${lv}.icons.${id} difere do manifesto`);
        check(tables.botArtUrl(lv, id) === def.bot.arts[lv], `cliente: botArtUrl(${lv}, ${id}) difere do manifesto`);
        check(tables.botIconUrl(lv, id) === def.bot.icons[lv], `cliente: botIconUrl(${lv}, ${id}) difere do manifesto`);
      }
    }
    check(Object.keys(clientBotLevels).join(',') === BOT_LEVELS.join(','), 'cliente: níveis de BOT_LEVELS diferem de easy,medium,hard');
    check(tables.charInfo('__nao_existe__') === clientChars[ids[0]], 'cliente: charInfo sem fallback para o primeiro personagem');
    check(tables.botArtUrl('hard', '__nao_existe__') === clientBotLevels.hard.arts[ids[0]], 'cliente: botArtUrl sem fallback para o primeiro personagem');
  }
}

// ---------------------------------------------------------------------------
// 5) Canário: contrato de personagem novo (peças próprias obrigatórias)
// ---------------------------------------------------------------------------
{
  const legacy = CHARACTERS[manifestMod.characterIds()[0]];
  const strictErrors = manifestMod.validateCharacter(legacy, { strictNew: true });
  check(strictErrors.length > 0, 'canário: personagem legado passou na validação estrita de personagem novo');

  // Personagem novo sintético completo (não entra no jogo; só valida o contrato).
  const novo = {
    id: 'canario', name: 'Canário', icon: '🐤',
    art: 'chars/canario.svg', canvasArt: 'chars/canario.svg',
    dirArts: {
      up: 'chars/canario-cima.svg', down: 'chars/canario.svg',
      left: 'chars/canario-esquerda.svg', right: 'chars/canario-direita.svg',
    },
    reuse: { dirs: null, bomb: null },
    bomb: {
      kind: 'custom', art: 'bombs/canario-bomba.svg', blastSheet: 'assets/fx/canario-blast-sheet.svg',
      frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16],
    },
    ability: { id: 'canto', name: 'Canto', icon: '🎵', short: 'Canta.', desc: 'Canta alto. Recarga: 3 s.' },
    params: { cooldownMs: 3000, range: 2 },
    serverFields: ['range', 'cooldownMs'],
    env: {},
    bot: {
      strategy: 'canario',
      icons: { easy: 'bots/icons/canario-facil.svg', medium: 'bots/icons/canario-medio.svg', hard: 'bots/icons/canario-dificil.svg' },
      arts: { easy: 'bots/arena/canario-facil.svg', medium: 'bots/arena/canario-medio.svg', hard: 'bots/arena/canario-dificil.svg' },
    },
  };
  const novoErrors = manifestMod.validateCharacter(novo, { strictNew: true });
  check(novoErrors.length === 0, 'canário: personagem novo completo foi rejeitado: ' + novoErrors.join('; '));
  const semDirecao = JSON.parse(JSON.stringify(novo));
  semDirecao.dirArts.right = semDirecao.dirArts.left;
  check(manifestMod.validateCharacter(semDirecao, { strictNew: true }).length > 0, 'canário: personagem novo com sprite direcional reutilizado passou');
  const semBomba = JSON.parse(JSON.stringify(novo));
  semBomba.bomb = { kind: 'default', art: null, blastSheet: null, frames: 0, frameSize: 0, center: null, radius: 0, fuseTip: null };
  check(manifestMod.validateCharacter(semBomba, { strictNew: true }).length > 0, 'canário: personagem novo sem bomba própria passou');
  const semIconeBot = JSON.parse(JSON.stringify(novo));
  delete semIconeBot.bot.icons.hard;
  check(manifestMod.validateCharacter(semIconeBot, { strictNew: true }).length > 0, 'canário: personagem novo sem ícone de bot difícil passou');
  const semEstrategia = JSON.parse(JSON.stringify(novo));
  semEstrategia.bot.strategy = '';
  check(manifestMod.validateCharacter(semEstrategia, { strictNew: true }).length > 0, 'canário: personagem novo sem estratégia passou');
  const manifestCanario = Object.assign({}, CHARACTERS, { canario: novo });
  check(manifestMod.validateManifest(manifestCanario).length === 0, 'canário: manifesto com personagem novo completo foi rejeitado');
  const manifestDuplicado = JSON.parse(JSON.stringify(manifestCanario));
  manifestDuplicado.canario.ability.id = 'shield';
  check(manifestMod.validateManifest(manifestDuplicado).length > 0, 'canário: manifesto aceitou habilidade repetida');
  const manifestAssetReuso = JSON.parse(JSON.stringify(manifestCanario));
  manifestAssetReuso.canario.dirArts.left = 'chars/robo.svg';
  manifestAssetReuso.canario.dirArts.up = 'chars/robo.svg';
  manifestAssetReuso.canario.dirArts.right = 'chars/robo.svg';
  manifestAssetReuso.canario.dirArts.down = 'chars/robo.svg';
  check(manifestMod.validateManifest(manifestAssetReuso).length > 0, 'canário: manifesto aceitou asset de outro personagem');

  const reg = require(path.join(ROOT, 'src', 'server', 'characters', 'index.js'));
  let rejeitou = false;
  try { reg.defineCharacter({ id: 'inexistente' }); } catch (_) { rejeitou = true; }
  check(rejeitou, 'canário: defineCharacter aceitou personagem fora do manifesto');
  rejeitou = false;
  try { reg.defineCharacter({ id: 'robo' }); } catch (_) { rejeitou = true; }
  check(rejeitou, 'canário: defineCharacter aceitou personagem já registrado');
}

if (problems.length) {
  console.error('FALHOU — contrato de personagens com ' + problems.length + ' problema(s):');
  for (const p of problems) console.error(' - ' + p);
  process.exit(1);
}
console.log('OK — ' + manifestMod.characterIds().length + ' personagens validados (manifesto, assets, servidor, cliente e canário).');
for (const def of manifestMod.listCharacters()) {
  const pieces = manifestMod.assetPathsOf(def).length;
  console.log(`  ${def.id.padEnd(9)} habilidade=${def.ability.id.padEnd(6)} estratégia=${def.bot.strategy.padEnd(9)} assets=${pieces}${def.legacy ? ' (legado: reuso declarado)' : ''}`);
}
