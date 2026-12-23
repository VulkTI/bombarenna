'use strict';

/*
 * Incrementa a versão a cada commit: `npm run bump` (patch) ou
 * `npm run bump -- minor` / `major`. Atualiza package.json,
 * package-lock.json e o fallback do rodapé/marca no HTML.
 * (O servidor lê a versão de package.json e o cliente mostra vX.Y.Z + commit.)
 */

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const parts = String(pkg.version || '1.0.0').split('.').map((n) => Number(n) || 0);
while (parts.length < 3) parts.push(0);
const level = String(process.argv[2] || 'patch').toLowerCase();
if (level === 'major') {
  parts[0] += 1;
  parts[1] = 0;
  parts[2] = 0;
  if (parts.length > 3) parts[3] = 0;
} else if (level === 'minor') {
  parts[1] += 1;
  parts[2] = 0;
  if (parts.length > 3) parts[3] = 0;
} else if (parts.length > 3) {
  // Hotfix de 4 partes (ex.: 1.4.2.5 → 1.4.2.6)
  parts[parts.length - 1] += 1;
} else {
  parts[2] += 1;
}
pkg.version = parts.join('.');
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

const lockPath = path.join(root, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.version = pkg.version;
  if (lock.packages && lock.packages['']) lock.packages[''].version = pkg.version;
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
}

const htmlPath = path.join(root, 'public', 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
html = html.replace(
  /(<span class="version-tag" id="versionTag"[^>]*>)v[^<]*(<\/span>)/,
  `$1v${pkg.version}$2`
);
fs.writeFileSync(htmlPath, html);

console.log(`Versão atualizada para v${pkg.version}`);
