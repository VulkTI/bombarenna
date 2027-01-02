'use strict';

// ---------------------------------------------------------------------------
// Contrato de mapas no disco (complementa validateMap/validateMaps de
// shared/maps.js): confere arte (thumb e fundos), o espelho theme.json, o
// arquivo da trilha sonora e a ligação dela com SOUND_FILES/SOUND_GAIN do
// cliente. O servidor falha no boot se algum mapa violar o contrato e
// scripts/check-maps.js acusa os mesmos erros na linha de comando.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..', '..');
const DEFAULT_PUBLIC_DIR = path.join(ROOT_DIR, 'public');
// Campos do theme.json que precisam espelhar exatamente o registro.
const THEME_MIRROR_FIELDS = Object.freeze([
  'id', 'name', 'tagline', 'description', 'assets', 'music',
  'arena', 'lobby', 'match', 'event', 'events', 'fx',
]);

// Normaliza só para comparação de espelho: cores vêm em maiúsculas no
// theme.json e em minúsculas no registro, então textos são comparados sem
// caixa e sem espaços nas pontas.
function normalizeMirror(value) {
  if (typeof value === 'string') return value.trim().toLowerCase();
  if (Array.isArray(value)) return value.map(normalizeMirror);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = normalizeMirror(value[key]);
    return out;
  }
  return value;
}

function sameMirror(a, b) {
  return JSON.stringify(normalizeMirror(a)) === JSON.stringify(normalizeMirror(b));
}

function statFile(abs) {
  try {
    const st = fs.statSync(abs);
    return st.isFile() ? st : null;
  } catch (_) {
    return null;
  }
}

function checkThemeJson(def, mapDir, errors) {
  const file = path.join(mapDir, 'theme.json');
  const st = statFile(file);
  if (!st || st.size === 0) { errors.push('theme.json ausente ou vazio'); return; }
  let json;
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    errors.push('theme.json inválido: ' + err.message);
    return;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) { errors.push('theme.json deve ser um objeto'); return; }
  for (const field of THEME_MIRROR_FIELDS) {
    if (!sameMirror(def[field], json[field])) errors.push(`theme.json diverge do registro em "${field}"`);
  }
}

/** Confere os arquivos de um mapa (arte, theme.json e trilha) em public/. */
function checkMapFiles(def, opts) {
  const options = opts || {};
  const publicDir = options.publicDir || DEFAULT_PUBLIC_DIR;
  const requiredAssets = options.requiredAssets || ['thumb', 'lobbyBg', 'matchUltrawide', 'matchPortrait'];
  const errors = [];
  if (!def || typeof def.id !== 'string' || !def.id) return ['mapa sem id'];
  const mapDir = path.join(publicDir, 'assets', 'maps', def.id);
  const dirStat = (() => { try { return fs.statSync(mapDir); } catch (_) { return null; } })();
  if (!dirStat || !dirStat.isDirectory()) {
    errors.push(`pasta public/assets/maps/${def.id}/ ausente`);
    return errors;
  }
  for (const key of requiredAssets) {
    const rel = def.assets && def.assets[key];
    if (typeof rel !== 'string' || !rel) continue; // validateMap já aponta o campo ausente
    const abs = path.resolve(mapDir, rel);
    if (!abs.startsWith(mapDir + path.sep)) { errors.push(`assets.${key} escapa da pasta do mapa`); continue; }
    const st = statFile(abs);
    if (!st || st.size === 0) errors.push(`asset ausente ou vazio: public/assets/maps/${def.id}/${rel} (${key})`);
  }
  checkThemeJson(def, mapDir, errors);
  const musicFile = def.music && typeof def.music.file === 'string' ? def.music.file : '';
  if (musicFile) {
    const abs = path.resolve(publicDir, musicFile);
    if (!abs.startsWith(publicDir + path.sep)) errors.push('music.file escapa de public/');
    else {
      const st = statFile(abs);
      if (!st || st.size === 0) errors.push(`trilha sonora ausente ou vazia: public/${musicFile}`);
    }
  }
  return errors;
}

/** Lê SOUND_FILES e SOUND_GAIN de src/client/06a-som-config.js (fonte do cliente). */
function readClientSoundConfig(rootDir) {
  const file = path.join(rootDir || ROOT_DIR, 'src', 'client', '06a-som-config.js');
  const src = fs.readFileSync(file, 'utf8');
  const filesBlock = (src.match(/const SOUND_FILES = \{([\s\S]*?)\n  \};/) || [])[1] || '';
  const gainBlock = (src.match(/const SOUND_GAIN = \{([\s\S]*?)\n  \};/) || [])[1] || '';
  const files = {};
  const gains = {};
  for (const rawLine of filesBlock.split('\n')) {
    const line = rawLine.replace(/\/\/.*$/, '');
    const m = line.match(/^\s*([A-Za-z_$][\w$]*)\s*:\s*'([^']*)'/);
    if (m) files[m[1]] = m[2];
  }
  for (const rawLine of gainBlock.split('\n')) {
    const line = rawLine.replace(/\/\/.*$/, '');
    const re = /([A-Za-z_$][\w$]*)\s*:\s*([0-9]*\.?[0-9]+)/g;
    let m;
    while ((m = re.exec(line))) gains[m[1]] = Number(m[2]);
  }
  return { files, gains };
}

/**
 * Valida todos os mapas do registro contra o contrato completo (estrutura +
 * arquivos + trilha no cliente). Devolve { ok, errors }.
 */
function checkMaps(registry, opts) {
  const options = opts || {};
  const reg = registry || require('../../shared/maps.js');
  const rootDir = options.rootDir || ROOT_DIR;
  const publicDir = options.publicDir || path.join(rootDir, 'public');
  const requiredAssets = (reg.MAP_CONTRACT && reg.MAP_CONTRACT.assets) || ['thumb', 'lobbyBg', 'matchUltrawide', 'matchPortrait'];
  const errors = [];
  const rejected = reg.MAP_ERRORS || {};
  for (const id of Object.keys(rejected)) {
    for (const e of rejected[id] || []) errors.push(`${id}: ${e}`);
  }
  let sound = null;
  try {
    sound = readClientSoundConfig(rootDir);
  } catch (err) {
    errors.push('não foi possível ler src/client/06a-som-config.js: ' + err.message);
  }
  for (const def of reg.listMaps()) {
    for (const e of checkMapFiles(def, { publicDir, requiredAssets })) errors.push(`${def.id}: ${e}`);
    if (sound && def.music && typeof def.music.key === 'string') {
      const key = def.music.key;
      if (!Object.prototype.hasOwnProperty.call(sound.files, key)) {
        errors.push(`${def.id}: trilha "${key}" não está em SOUND_FILES`);
      } else if (sound.files[key] !== def.music.file) {
        errors.push(`${def.id}: SOUND_FILES.${key} aponta "${sound.files[key]}" em vez de "${def.music.file}"`);
      }
      if (!(Number(sound.gains[key]) > 0)) errors.push(`${def.id}: trilha "${key}" sem ganho positivo em SOUND_GAIN`);
    }
  }
  return { ok: errors.length === 0, errors };
}

module.exports = {
  ROOT_DIR,
  THEME_MIRROR_FIELDS,
  normalizeMirror,
  sameMirror,
  checkMapFiles,
  readClientSoundConfig,
  checkMaps,
};
