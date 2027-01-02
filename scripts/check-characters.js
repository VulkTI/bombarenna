#!/usr/bin/env node
/*
 * Valida o contrato estrito de personagens do Bombarena:
 *  1. shared/characters.js (manifesto) — norma única para todos: 16 peças
 *     próprias nos caminhos canônicos (inclui os 3 fundos de personagem:
 *     seleção, lobby e jogador), 4 direções distintas, bomba/explosão
 *     próprias e 6 artes de bot próprias (sem legado/reuso/bomba padrão);
 *  2. todos os assets existem em public/, são SVGs autocontidos com as
 *     dimensões canônicas e não há assets órfãos nas pastas de personagens;
 *  3. servidor — CHARS construído do manifesto (mesmos campos/valores/ordem)
 *     e registro com handler de habilidade + estratégia de bot para cada um;
 *  4. cliente — tabelas de exibição (CHARS, BOT_LEVELS, CHAR_ORDER,
 *     CHAR_DIR_ARTS, CHAR_BOMB_FX) batem com o manifesto (cliente é a
 *     apresentação; o manifesto é a fonte dos dados);
 *  5. canário — um personagem completo passa na validação estrita, qualquer
 *     peça faltando/campo legado/caminho fora do padrão é rejeitado e
 *     defineCharacter rejeita personagem fora do manifesto.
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

// Dimensões canônicas de cada tipo de asset (todas em SVG, relativas a public/).
const ASSET_SIZE = {
  art: [128, 128],
  dir: [128, 128],
  bgSelecao: [320, 400],
  bgLobby: [480, 208],
  bgJogador: [640, 100],
  bomb: [128, 128],
  blast: [1024, 128],
  icon: [64, 64],
  arena: [128, 128],
};
function assetKindOf(what) {
  if (what === 'art') return 'art';
  if (what.startsWith('dirArts.')) return 'dir';
  if (what === 'backgrounds.selecao') return 'bgSelecao';
  if (what === 'backgrounds.lobby') return 'bgLobby';
  if (what === 'backgrounds.jogador') return 'bgJogador';
  if (what === 'bomb.art') return 'bomb';
  if (what === 'bomb.blastSheet') return 'blast';
  if (what.startsWith('bot.icons.')) return 'icon';
  if (what.startsWith('bot.arts.')) return 'arena';
  return null;
}

// ---------------------------------------------------------------------------
// 1) Manifesto: validação completa (norma única para todos os personagens)
// ---------------------------------------------------------------------------
for (const e of manifestMod.validateManifest()) fail('manifesto: ' + e);

// ---------------------------------------------------------------------------
// 2) Assets: existem, são SVGs autocontidos nas dimensões canônicas e não há
//    assets órfãos nas pastas de personagens.
// ---------------------------------------------------------------------------
const PUBLIC = path.join(ROOT, 'public');
const declaredAssets = new Set();
for (const def of manifestMod.listCharacters()) {
  for (const { what, path: rel } of manifestMod.assetPathsOf(def)) {
    declaredAssets.add(rel);
    const abs = path.resolve(PUBLIC, rel);
    if (!abs.startsWith(PUBLIC + path.sep)) { fail(`${def.id}: asset ${rel} (${what}) escapa de public/`); continue; }
    if (!fs.existsSync(abs)) { fail(`${def.id}: asset ausente public/${rel} (${what})`); continue; }
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size === 0) { fail(`${def.id}: asset vazio public/${rel} (${what})`); continue; }
    if (!/\.svg$/i.test(rel)) { fail(`${def.id}: asset ${rel} (${what}) precisa ser .svg`); continue; }
    const src = fs.readFileSync(abs, 'utf8');
    const open = src.match(/<svg\b[^>]*>/i);
    if (!open) { fail(`${def.id}: public/${rel} não parece um SVG`); continue; }
    if (!/<\/svg>\s*$/i.test(src)) fail(`${def.id}: public/${rel} (${what}) sem fechamento </svg>`);
    const tag = open[0];
    const kind = assetKindOf(what);
    const [w, h] = ASSET_SIZE[kind] || [128, 128];
    const width = (tag.match(/\bwidth="([^"]+)"/) || [])[1];
    const height = (tag.match(/\bheight="([^"]+)"/) || [])[1];
    const viewBox = (tag.match(/\bviewBox="([^"]+)"/) || [])[1];
    if (width !== String(w) || height !== String(h)) {
      fail(`${def.id}: public/${rel} (${what}) deve ter width="${w}" height="${h}" (achado ${width || '-'}x${height || '-'})`);
    }
    if (viewBox !== `0 0 ${w} ${h}`) {
      fail(`${def.id}: public/${rel} (${what}) deve ter viewBox="0 0 ${w} ${h}" (achado ${viewBox || '-'})`);
    }
    if (!/\brole="img"/.test(tag)) fail(`${def.id}: public/${rel} (${what}) sem role="img"`);
    const aria = (tag.match(/\baria-label="([^"]*)"/) || [])[1];
    if (!aria || !aria.trim()) fail(`${def.id}: public/${rel} (${what}) sem aria-label`);
    if (/<script\b/i.test(src) || /<image\b/i.test(src) || /<foreignObject\b/i.test(src) ||
      /xlink:href\s*=/i.test(src) || /\bhref\s*=\s*["']\s*(?:https?:)?\/\//i.test(src) || /url\(\s*["']?https?:/i.test(src)) {
      fail(`${def.id}: public/${rel} (${what}) contém script/imagem/recurso externo`);
    }
  }
}

// Assets órfãos: tudo que está nas pastas de personagens precisa estar
// declarado no manifesto (exceto a arte do NUKE em bombs/).
const ORPHAN_SCANS = [
  { dir: 'chars', allow: [] },
  { dir: 'chars/bg', allow: ['chars/bg/fundos-personagem.css'] },
  { dir: 'bombs', allow: ['bombs/bomba-atomica.png'] },
  { dir: 'assets/fx', allow: [] },
  { dir: 'bots/icons', allow: [] },
  { dir: 'bots/arena', allow: [] },
];
for (const { dir, allow } of ORPHAN_SCANS) {
  const absDir = path.join(PUBLIC, ...dir.split('/'));
  if (!fs.existsSync(absDir)) continue;
  for (const name of fs.readdirSync(absDir).sort()) {
    if (!fs.statSync(path.join(absDir, name)).isFile()) continue;
    const rel = `${dir}/${name}`;
    if (!declaredAssets.has(rel) && !allow.includes(rel)) fail(`asset órfão: public/${rel} não é referenciado pelo manifesto`);
  }
}
// public/bots/ na raiz não guarda mais SVGs (ícones em bots/icons, arena em bots/arena).
const botsRoot = path.join(PUBLIC, 'bots');
if (fs.existsSync(botsRoot)) {
  for (const name of fs.readdirSync(botsRoot).sort()) {
    const abs = path.join(botsRoot, name);
    if (fs.statSync(abs).isFile()) fail(`asset órfão: public/bots/${name} deveria estar em bots/icons/ ou bots/arena/`);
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
      gen + '\n; return { CHARS, CHAR_ORDER, BOT_CHAR_IDS, BOT_LEVELS, CHAR_DIR_ARTS, CHAR_BOMB_FX, charInfo, charBgUrl, botArtUrl, botIconUrl };'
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
      for (const forbidden of [/^  const CHARS = \{/m, /^  const BOT_LEVELS = \{/m, /^  const CHAR_ORDER = /m, /^  const BOT_CHAR_IDS = /m, /^  const CHAR_DIR_ARTS = \{/m, /^  const CHAR_BOMB_FX = \{/m, /LANCADOR_RANGE\b/, /\bLANC_CHAR_DIR_ARTS\b/, /\bdrawSnowmanArt\b/, /\bdrawMageArt\b/, /\bFLAME_PALETTES\b/, /\bCUSTOM_BOMB_FALLBACK\b/, /\bcanvasArt\b/]) {
        if (forbidden.test(text)) fail(`cliente: ${file} contém tabela/constante/ramo legado proibido (${forbidden})`);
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
    const metaKeys = new Set(['id', 'name', 'icon', 'art', 'backgrounds', 'ability', 'abilityKind', 'abilityName', 'abilityIcon', 'abilityShort', 'abilityDesc']);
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
      for (const k of Object.keys(expect)) {
        if (c[k] !== expect[k]) fail(`cliente: CHARS.${id}.${k} = ${JSON.stringify(c[k])} difere do manifesto (${JSON.stringify(expect[k])})`);
      }
      if (JSON.stringify(c.backgrounds) !== JSON.stringify(def.backgrounds)) {
        fail(`cliente: CHARS.${id}.backgrounds difere do manifesto (esperado ${JSON.stringify(def.backgrounds)}, obtido ${JSON.stringify(c.backgrounds)})`);
      }
      for (const slot of manifestMod.BACKGROUND_SLOTS) {
        if (tables.charBgUrl(id, slot) !== def.backgrounds[slot]) {
          fail(`cliente: charBgUrl(${id}, ${slot}) difere do manifesto`);
        }
      }
      if (tables.charBgUrl('__nao_existe__', 'selecao') !== clientChars[ids[0]].backgrounds.selecao) {
        fail('cliente: charBgUrl sem fallback para o primeiro personagem');
      }
      for (const [k, v] of Object.entries(def.params || {})) {
        if (c[k] !== v) fail(`cliente: CHARS.${id}.${k} = ${JSON.stringify(c[k])} difere do manifesto (${JSON.stringify(v)})`);
      }
      for (const k of Object.keys(c)) {
        if (!metaKeys.has(k) && !(k in (def.params || {}))) fail(`cliente: CHARS.${id}.${k} existe no cliente mas não no manifesto`);
      }
      check(clientChars[id] === tables.charInfo(id), `cliente: charInfo(${id}) não devolve CHARS.${id}`);
      // Artes direcionais: todos os personagens têm as 4 direções próprias em
      // CHAR_DIR_ARTS (códigos 1=cima, 2=baixo, 3=esquerda, 4=direita).
      const dirMap = clientDirArts[id];
      if (!dirMap) { fail(`cliente: CHAR_DIR_ARTS.${id} ausente`); }
      else {
        check(dirMap[1] === def.dirArts.up, `cliente: CHAR_DIR_ARTS.${id}[1] (cima) difere do manifesto`);
        check(dirMap[2] === def.dirArts.down, `cliente: CHAR_DIR_ARTS.${id}[2] (baixo) difere do manifesto`);
        check(dirMap[3] === def.dirArts.left, `cliente: CHAR_DIR_ARTS.${id}[3] (esquerda) difere do manifesto`);
        check(dirMap[4] === def.dirArts.right, `cliente: CHAR_DIR_ARTS.${id}[4] (direita) difere do manifesto`);
        check(new Set(Object.values(dirMap)).size === 4, `cliente: CHAR_DIR_ARTS.${id} precisa das 4 direções distintas`);
      }
      // Bomba/explosão: todos os personagens entram em CHAR_BOMB_FX.
      const bfx = clientBombFx[id];
      if (!bfx) { fail(`cliente: CHAR_BOMB_FX.${id} ausente`); }
      else {
        for (const k of ['art', 'blastSheet', 'frames', 'frameSize', 'radius']) {
          if (bfx[k] !== def.bomb[k]) fail(`cliente: CHAR_BOMB_FX.${id}.${k} difere do manifesto`);
        }
        if (JSON.stringify(bfx.center) !== JSON.stringify(def.bomb.center)) fail(`cliente: CHAR_BOMB_FX.${id}.center difere do manifesto`);
        if (JSON.stringify(bfx.fuseTip) !== JSON.stringify(def.bomb.fuseTip)) fail(`cliente: CHAR_BOMB_FX.${id}.fuseTip difere do manifesto`);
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
// 5) Canário: contrato estrito (peças próprias obrigatórias, sem legado)
// ---------------------------------------------------------------------------
{
  // Personagem sintético completo (não entra no jogo; só valida o contrato).
  const novo = {
    id: 'canario', name: 'Canário', icon: 'canario',
    art: 'chars/canario.svg',
    backgrounds: {
      selecao: 'chars/bg/canario-selecao.svg',
      lobby: 'chars/bg/canario-lobby.svg',
      jogador: 'chars/bg/canario-jogador.svg',
    },
    dirArts: {
      up: 'chars/canario-cima.svg', down: 'chars/canario-baixo.svg',
      left: 'chars/canario-esquerda.svg', right: 'chars/canario-direita.svg',
    },
    bomb: {
      art: 'bombs/canario-bomba.svg', blastSheet: 'assets/fx/canario-blast-sheet.svg',
      frames: 8, frameSize: 128, center: [64, 68], radius: 42, fuseTip: [96, 16],
    },
    ability: { id: 'canto', name: 'Canto', icon: 'music', short: 'Canta.', desc: 'Canta alto. Recarga: 3 s.' },
    params: { cooldownMs: 3000, range: 2 },
    serverFields: ['range', 'cooldownMs'],
    env: {},
    bot: {
      strategy: 'canario',
      icons: { easy: 'bots/icons/canario-facil.svg', medium: 'bots/icons/canario-medio.svg', hard: 'bots/icons/canario-dificil.svg' },
      arts: { easy: 'bots/arena/canario-facil.svg', medium: 'bots/arena/canario-medio.svg', hard: 'bots/arena/canario-dificil.svg' },
    },
  };
  const novoErrors = manifestMod.validateCharacter(novo);
  check(novoErrors.length === 0, 'canário: personagem completo foi rejeitado: ' + novoErrors.join('; '));
  const clone = () => JSON.parse(JSON.stringify(novo));
  const semDirecao = clone();
  semDirecao.dirArts.right = semDirecao.dirArts.left;
  check(manifestMod.validateCharacter(semDirecao).length > 0, 'canário: sprite direcional reutilizado passou');
  const semBaixo = clone();
  delete semBaixo.dirArts.down;
  check(manifestMod.validateCharacter(semBaixo).length > 0, 'canário: personagem sem sprite direcional baixo passou');
  const direcaoCard = clone();
  direcaoCard.dirArts.down = direcaoCard.art;
  check(manifestMod.validateCharacter(direcaoCard).length > 0, 'canário: direcional apontando para o card passou');
  const semFundos = clone();
  delete semFundos.backgrounds;
  check(manifestMod.validateCharacter(semFundos).length > 0, 'canário: personagem sem fundos de personagem passou');
  const fundoFaltando = clone();
  delete fundoFaltando.backgrounds.jogador;
  check(manifestMod.validateCharacter(fundoFaltando).length > 0, 'canário: personagem sem o fundo do card do jogador passou');
  const fundoCaminho = clone();
  fundoCaminho.backgrounds.selecao = 'chars/bg/outro-selecao.svg';
  check(manifestMod.validateCharacter(fundoCaminho).length > 0, 'canário: fundo de seleção fora do caminho canônico passou');
  const fundoReutilizado = clone();
  fundoReutilizado.backgrounds.lobby = fundoReutilizado.backgrounds.selecao;
  check(manifestMod.validateCharacter(fundoReutilizado).length > 0, 'canário: mesmo fundo reutilizado em duas superfícies passou');
  const semBomba = clone();
  delete semBomba.bomb;
  check(manifestMod.validateCharacter(semBomba).length > 0, 'canário: personagem sem bomba própria passou');
  const bombaLegado = clone();
  bombaLegado.bomb.kind = 'default';
  check(manifestMod.validateCharacter(bombaLegado).length > 0, 'canário: bomba.kind legado passou');
  const bombaSemArte = clone();
  bombaSemArte.bomb.art = '';
  check(manifestMod.validateCharacter(bombaSemArte).length > 0, 'canário: bomba sem arte própria passou');
  const bombaCaminho = clone();
  bombaCaminho.bomb.art = 'bombs/outra-bomba.svg';
  check(manifestMod.validateCharacter(bombaCaminho).length > 0, 'canário: bomba fora do caminho canônico passou');
  const framesErrado = clone();
  framesErrado.bomb.frames = 6;
  check(manifestMod.validateCharacter(framesErrado).length > 0, 'canário: spritesheet com frames diferente de 8 passou');
  const comLegacy = clone();
  comLegacy.legacy = true;
  check(manifestMod.validateCharacter(comLegacy).length > 0, 'canário: campo legacy passou');
  const comReuse = clone();
  comReuse.reuse = { dirs: null, bomb: null };
  check(manifestMod.validateCharacter(comReuse).length > 0, 'canário: campo reuse passou');
  const comCanvasArt = clone();
  comCanvasArt.canvasArt = 'chars/canario.svg';
  check(manifestMod.validateCharacter(comCanvasArt).length > 0, 'canário: campo canvasArt passou');
  const semIconeBot = clone();
  delete semIconeBot.bot.icons.hard;
  check(manifestMod.validateCharacter(semIconeBot).length > 0, 'canário: personagem sem ícone de bot difícil passou');
  const iconeCaminho = clone();
  iconeCaminho.bot.icons.easy = 'bots/bot-facil.svg';
  check(manifestMod.validateCharacter(iconeCaminho).length > 0, 'canário: ícone de bot fora do caminho canônico passou');
  const semEstrategia = clone();
  semEstrategia.bot.strategy = '';
  check(manifestMod.validateCharacter(semEstrategia).length > 0, 'canário: personagem sem estratégia passou');
  const manifestCanario = Object.assign({}, CHARACTERS, { canario: novo });
  check(manifestMod.validateManifest(manifestCanario).length === 0, 'canário: manifesto com personagem completo foi rejeitado');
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

// ---------------------------------------------------------------------------
// 6) Roteamento de UI: index.html carrega o CSS padrão dos fundos de personagem
//    (camada única para todos os personagens; o cliente injeta --char-bg do
//    manifesto gerado).
// ---------------------------------------------------------------------------
{
  const indexHtml = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const bgCssRel = 'chars/bg/fundos-personagem.css';
  check(fs.existsSync(path.join(PUBLIC, bgCssRel)), `public/${bgCssRel} ausente (CSS padrão dos fundos de personagem)`);
  check(new RegExp('<link[^>]+href="' + bgCssRel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\?[^"]*)?"').test(indexHtml),
    `index.html não carrega ${bgCssRel} (fundos de personagem não seriam aplicados)`);
}

if (problems.length) {
  console.error('FALHOU — contrato de personagens com ' + problems.length + ' problema(s):');
  for (const p of problems) console.error(' - ' + p);
  process.exit(1);
}
console.log('OK — ' + manifestMod.characterIds().length + ' personagens validados (manifesto, assets, servidor, cliente e canário).');
for (const def of manifestMod.listCharacters()) {
  const pieces = manifestMod.assetPathsOf(def).length;
  console.log(`  ${def.id.padEnd(9)} habilidade=${def.ability.id.padEnd(6)} estratégia=${def.bot.strategy.padEnd(9)} assets=${pieces}`);
}
