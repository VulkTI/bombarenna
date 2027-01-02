#!/usr/bin/env node
/*
 * Valida o contrato de mapas do Bombarena (pacote mínimo para um mapa ser
 * aceito como válido):
 *  - Mapa: id/name/tagline/description em shared/maps.js;
 *  - Tema: paletas completas de arena/lobby/partida e theme.json espelhado;
 *  - Thumb/arte: thumb, lobbyBg, matchUltrawide e matchPortrait em public/;
 *  - Evento(s) únicos: ao menos um evento, sem repetir kind no mapa nem entre
 *    mapas;
 *  - Trilha sonora: music { key, file } com OGG em public/ e chave em
 *    SOUND_FILES/SOUND_GAIN do cliente.
 * Também confirma que os mapas atuais do registro passam e que um mapa
 * incompleto é rejeitado por validateMap/validateMaps.
 *
 * Uso: node scripts/check-maps.js
 */
'use strict';

const path = require('path');
const ROOT = path.join(__dirname, '..');
const mapsMod = require(path.join(ROOT, 'shared', 'maps.js'));
const { checkMaps } = require(path.join(ROOT, 'src', 'server', 'map-contract.js'));

const problems = [];
const errors = checkMaps(mapsMod);
for (const e of errors.errors) problems.push(e);

// Canário: um mapa completo (cópia de um mapa válido) passa; faltando qualquer
// peça do pacote é rejeitado.
const sampleId = mapsMod.DEFAULT_MAP_ID;
const sample = mapsMod.getMap(sampleId);
if (sample) {
  const clone = JSON.parse(JSON.stringify(sample));
  const okRes = mapsMod.validateMap(clone, sampleId);
  if (!okRes.ok) problems.push('canário: mapa existente deveria passar: ' + okRes.errors.join('; '));
  const cases = [
    ['sem thumb', (m) => { delete m.assets.thumb; }],
    ['sem tema', (m) => { delete m.lobby; }],
    ['sem evento', (m) => { m.events = []; }],
    ['evento repetido', (m) => { m.events = [m.events[0], m.events[0]]; }],
    ['evento desconhecido', (m) => { m.events = [{ kind: 'inexistente', name: 'X' }]; m.event = m.events[0]; }],
    ['sem trilha sonora', (m) => { delete m.music; }],
  ];
  for (const [label, mutate] of cases) {
    const bad = JSON.parse(JSON.stringify(sample));
    mutate(bad);
    if (mapsMod.validateMap(bad, sampleId).ok) problems.push(`canário: mapa ${label} deveria ser rejeitado`);
  }
  const dup = mapsMod.validateMaps({ [sampleId]: sample, outro: Object.assign(JSON.parse(JSON.stringify(sample)), { id: 'outro' }) });
  if (dup.ok) problems.push('canário: evento repetido entre dois mapas deveria ser rejeitado');
}

if (problems.length) {
  console.error('Contrato de mapas VIOLADO:');
  for (const p of problems) console.error(' - ' + p);
  process.exit(1);
}

const ids = mapsMod.listMaps().map((m) => m.id);
console.log(`Contrato de mapas OK: ${ids.length} mapa(s) — ${ids.join(', ')}`);
for (const def of mapsMod.listMaps()) console.log(`  ${def.id}: tema + thumb/arte + eventos [${mapsMod.eventsFor(def).map((e) => e.kind).join(', ')}] + trilha ${def.music.key} (${def.music.file})`);
