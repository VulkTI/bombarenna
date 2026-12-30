#!/usr/bin/env node
/*
 * Monta public/game.js a partir dos fragmentos de src/client/ listados em
 * src/client/manifest.json.
 *
 * O cliente continua sendo um único script clássico (IIFE) carregado por
 * <script src="/game.js">, então os fragmentos são a organização do
 * código-fonte: o build concatena os arquivos na ordem do manifesto e injeta,
 * no marcador /*__CHARACTER_TABLES__*\/ de 01-constantes.js, as tabelas de
 * personagens GERADAS de shared/characters.js (fonte única de dados — sem
 * tabelas duplicadas à mão no cliente).
 *
 * Uso:
 *   node scripts/build-client.js           # grava public/game.js
 *   node scripts/build-client.js --check   # só confere se está em dia (exit 1 se não)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const CLIENT_DIR = path.join(ROOT, 'src', 'client');
const MANIFEST = path.join(CLIENT_DIR, 'manifest.json');
const OUT = path.join(ROOT, 'public', 'game.js');
const TABLE_MARKER = '/*__CHARACTER_TABLES__*/';
const LEVEL_LABELS = { easy: 'Fácil', medium: 'Médio', hard: 'Difícil' };
// Códigos de direção usados pelo canvas/jogo -> chaves de dirArts no manifesto.
const DIR_CODES = [[1, 'up'], [2, 'down'], [3, 'left'], [4, 'right']];

function sq(v) {
  const s = JSON.stringify(String(v));
  return "'" + s.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'";
}
function arrStr(list) {
  return '[' + list.map(sq).join(', ') + ']';
}
function inlineObj(entries) {
  return '{ ' + entries.map(([k, v]) => k + ': ' + v).join(', ') + ' }';
}

/** Gera o bloco de tabelas do cliente a partir de shared/characters.js. */
function generateCharacterTablesSource() {
  const manifest = require(path.join(ROOT, 'shared', 'characters.js'));
  const ids = manifest.characterIds();
  const out = [];
  out.push('  // =========================================================================');
  out.push('  // Tabelas de personagens — GERADAS de shared/characters.js por');
  out.push('  // scripts/build-client.js (fonte única de dados para servidor, cliente e');
  out.push('  // testes). Não edite public/game.js à mão: altere o manifesto e rode');
  out.push('  // `node scripts/build-client.js`.');
  out.push('  // =========================================================================');
  out.push('  const CHAR_ORDER = ' + arrStr(ids) + ';');
  out.push('  const BOT_CHAR_IDS = ' + arrStr(ids) + ';');
  out.push('  // Personagens jogáveis: identidade, textos, arte, habilidade (id único e');
  out.push('  // `abilityKind` = mecânica compartilhável: shield/freeze/blink/throw) e os');
  out.push('  // params do manifesto (cooldownMs, range, activeMs, pushMs, ...).');
  out.push('  const CHARS = {');
  for (const id of ids) {
    const def = manifest.CHARACTERS[id];
    const row = [
      'id: ' + sq(def.id), 'name: ' + sq(def.name), 'icon: ' + sq(def.icon), 'art: ' + sq(def.art),
    ];
    if (def.canvasArt != null) row.push('canvasArt: ' + sq(def.canvasArt));
    row.push(
      'ability: ' + sq(def.ability.id),
      'abilityKind: ' + sq(manifest.abilityKindOf(def)),
      'abilityName: ' + sq(def.ability.name),
      'abilityIcon: ' + sq(def.ability.icon),
    );
    out.push('    ' + id + ': {');
    out.push('      ' + row.join(', ') + ',');
    out.push('      abilityShort: ' + sq(def.ability.short) + ',');
    out.push('      abilityDesc: ' + sq(def.ability.desc) + ',');
    const pKeys = Object.keys(def.params || {});
    const pEntries = pKeys.map((k) => k + ': ' + JSON.stringify(def.params[k]));
    out.push('      ' + pEntries.join(', ') + ',');
    out.push('    },');
  }
  out.push('  };');
  out.push('  // Sprites direcionais próprios (código do jogo: 1=cima, 2=baixo,');
  out.push('  // 3=esquerda, 4=direita). Personagens com reuse.dirs = single-sprite não');
  out.push('  // entram aqui: usam canvasArt || art nas 4 direções.');
  out.push('  const CHAR_DIR_ARTS = {');
  for (const id of ids) {
    const def = manifest.CHARACTERS[id];
    const dirs = def.dirArts || {};
    const vals = manifest.ART_DIRECTIONS.map((d) => dirs[d]);
    const distinct = new Set(vals).size > 1;
    if (!distinct) continue;
    const entries = DIR_CODES.map(([code, key]) => [String(code), sq(dirs[key])]);
    out.push('    ' + id + ': ' + inlineObj(entries) + ',');
  }
  out.push('  };');
  out.push('  // Bomba e explosão próprias (bomb.kind = custom): arte, spritesheet e');
  out.push('  // geometria declaradas no manifesto; personagens com bomba padrão ficam');
  out.push('  // de fora e usam o desenho padrão do canvas.');
  out.push('  const CHAR_BOMB_FX = {');
  for (const id of ids) {
    const def = manifest.CHARACTERS[id];
    const b = def.bomb;
    if (!b || b.kind !== 'custom') continue;
    const entries = [
      ['art', sq(b.art)], ['blastSheet', sq(b.blastSheet)],
      ['frames', String(b.frames)], ['frameSize', String(b.frameSize)],
      ['center', '[' + b.center.join(', ') + ']'],
      ['radius', String(b.radius)],
      ['fuseTip', '[' + b.fuseTip.join(', ') + ']'],
    ];
    out.push('    ' + id + ': ' + inlineObj(entries) + ',');
  }
  out.push('  };');
  out.push('  // Dificuldades dos bots: rótulo + artes de arena (canvas) e ícones');
  out.push('  // (lobby/HUD) por personagem × nível, tudo do manifesto.');
  out.push('  const BOT_LEVELS = {');
  for (const lv of manifest.BOT_LEVELS) {
    out.push('    ' + lv + ': {');
    out.push('      label: ' + sq(LEVEL_LABELS[lv] || lv) + ',');
    out.push('      arts: {');
    for (const id of ids) out.push('        ' + id + ': ' + sq(manifest.CHARACTERS[id].bot.arts[lv]) + ',');
    out.push('      },');
    out.push('      icons: {');
    for (let i = 0; i < ids.length; i += 2) {
      const chunk = ids.slice(i, i + 2).map((id) => id + ': ' + sq(manifest.CHARACTERS[id].bot.icons[lv]));
      out.push('        ' + chunk.join(', ') + ',');
    }
    out.push('      },');
    out.push('    },');
  }
  out.push('  };');
  out.push("  const botLevelInfo = (lv) => BOT_LEVELS[lv] || BOT_LEVELS.medium;");
  out.push("  const botCharKey = (ch) => (Object.prototype.hasOwnProperty.call(CHARS, ch) ? ch : CHAR_ORDER[0]);");
  out.push("  const botArtUrl = (lv, ch = 'robo') => botLevelInfo(lv).arts[botCharKey(ch)];");
  out.push("  const botIconUrl = (lv, ch = 'robo') => botLevelInfo(lv).icons[botCharKey(ch)];");
  out.push('  const charInfo = (id) => CHARS[id] || CHARS[CHAR_ORDER[0]];');
  out.push('  const charArtUrl = (id) => charInfo(id).art;');
  out.push('  const charBombFx = (ch) => CHAR_BOMB_FX[charInfo(ch).id] || null;');
  out.push("  const isThrowChar = (ch) => charInfo(ch).abilityKind === 'throw';");
  out.push("  const isFreezeChar = (ch) => charInfo(ch).abilityKind === 'freeze';");
  return out.join('\n') + '\n';
}

function buildClientSource() {
  let order;
  try {
    order = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  } catch (err) {
    throw new Error('não foi possível ler src/client/manifest.json: ' + err.message);
  }
  if (!Array.isArray(order) || !order.length) throw new Error('manifesto do cliente vazio ou inválido');
  const seen = new Set();
  let out = '';
  let injected = 0;
  for (const file of order) {
    if (typeof file !== 'string' || !/^[0-9a-z][0-9a-z-]*\.js$/.test(file)) {
      throw new Error('fragmento inválido no manifesto: ' + JSON.stringify(file));
    }
    if (seen.has(file)) throw new Error('fragmento repetido no manifesto: ' + file);
    seen.add(file);
    let text = fs.readFileSync(path.join(CLIENT_DIR, file), 'utf8');
    if (text.includes(TABLE_MARKER)) {
      const parts = text.split(TABLE_MARKER);
      if (parts.length !== 2) throw new Error(`marcador de tabelas repetido em ${file}`);
      injected += 1;
      text = parts[0] + generateCharacterTablesSource() + parts[1];
    }
    out += text;
  }
  if (injected !== 1) throw new Error(`esperado exatamente 1 marcador ${TABLE_MARKER} em src/client (achado ${injected})`);
  return out;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function main() {
  const check = process.argv.includes('--check');
  const source = buildClientSource();
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : null;
  if (check) {
    if (current !== source) {
      console.error('public/game.js está desatualizado em relação a src/client/ — rode: npm run build:client');
      process.exit(1);
    }
    console.log('public/game.js em dia (' + source.length + ' bytes, sha256 ' + sha256(source).slice(0, 12) + ')');
    return;
  }
  if (current !== source) fs.writeFileSync(OUT, source, 'utf8');
  const files = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).length;
  console.log('public/game.js gerado a partir de ' + files + ' fragmentos + tabelas do manifesto (' + source.length + ' bytes, sha256 ' + sha256(source).slice(0, 12) + ')');
}

if (require.main === module) main();

module.exports = { buildClientSource, generateCharacterTablesSource, TABLE_MARKER };
