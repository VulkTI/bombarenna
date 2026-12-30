#!/usr/bin/env node
/*
 * Monta public/game.js a partir dos fragmentos de src/client/ listados em
 * src/client/manifest.json.
 *
 * O cliente continua sendo um único script clássico (IIFE) carregado por
 * <script src="/game.js">, então os fragmentos são apenas a organização do
 * código-fonte: o build só concatena os arquivos, na ordem do manifesto, sem
 * transformar nada. Assim o game.js publicado fica byte a byte igual à soma
 * dos fragmentos.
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
  for (const file of order) {
    if (typeof file !== 'string' || !/^[0-9a-z][0-9a-z-]*\.js$/.test(file)) {
      throw new Error('fragmento inválido no manifesto: ' + JSON.stringify(file));
    }
    if (seen.has(file)) throw new Error('fragmento repetido no manifesto: ' + file);
    seen.add(file);
    out += fs.readFileSync(path.join(CLIENT_DIR, file), 'utf8');
  }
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
  console.log('public/game.js gerado a partir de ' + files + ' fragmentos (' + source.length + ' bytes, sha256 ' + sha256(source).slice(0, 12) + ')');
}

if (require.main === module) main();

module.exports = { buildClientSource };
