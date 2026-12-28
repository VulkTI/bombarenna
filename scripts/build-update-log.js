'use strict';

/*
 * Gera public/update-log.js a partir de docs/update-log-jogador.md.
 * O histórico completo aparece dentro do bloco "Update log" da ajuda
 * (modal "Como jogar"). É a versão do jogador: só recursos acessíveis no
 * jogo e linguagem simples; docs/update-log.md segue como registro técnico.
 * Depois de editar docs/update-log-jogador.md, rode `npm run update-log`
 * para regenerar o arquivo estático.
 */

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const srcPath = path.join(root, 'docs', 'update-log-jogador.md');
const outPath = path.join(root, 'public', 'update-log.js');

function parseUpdateLog(md) {
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  const versions = [];
  let title = '';
  let current = null;
  let lastItem = null;

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^#\s+/.test(line) && !/^##\s+/.test(line)) {
      title = line.replace(/^#\s+/, '').trim();
      continue;
    }
    const heading = line.match(/^##\s+(V\d+(?:\.\d+)+)\s+[—–-]\s+(\d{1,2}\/\d{1,2}\/\d{4})(?:\s+(.*))?$/);
    if (heading) {
      current = {
        version: heading[1],
        date: heading[2],
        note: (heading[3] || '').trim(),
        items: [],
      };
      versions.push(current);
      lastItem = null;
      continue;
    }
    if (!current) continue;
    const top = line.match(/^-\s+(.*)$/);
    if (top) {
      lastItem = { text: top[1].trim(), sub: [] };
      current.items.push(lastItem);
      continue;
    }
    const sub = line.match(/^\s+-\s+(.*)$/);
    if (sub) {
      if (!lastItem) throw new Error(`Subitem sem item principal em docs/update-log-jogador.md: ${line}`);
      lastItem.sub.push(sub[1].trim());
      continue;
    }
    if (line.trim() === '') continue;
    throw new Error(`Linha não reconhecida em docs/update-log-jogador.md: ${line}`);
  }

  if (!versions.length) throw new Error('Nenhuma versão encontrada em docs/update-log-jogador.md');
  return { source: 'docs/update-log-jogador.md', title, versions };
}

const data = parseUpdateLog(fs.readFileSync(srcPath, 'utf8'));
const output =
  '/* Gerado a partir de docs/update-log-jogador.md por scripts/build-update-log.js.\n' +
  '   Edite docs/update-log-jogador.md e rode `npm run update-log` para regenerar. */\n' +
  'window.BOMBARENA_UPDATE_LOG = ' +
  JSON.stringify(data, null, 2) +
  ';\n';
fs.writeFileSync(outPath, output);

const first = data.versions[0].version;
const last = data.versions[data.versions.length - 1].version;
console.log(`public/update-log.js gerado: ${data.versions.length} versões (${first} → ${last}).`);
