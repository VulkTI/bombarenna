#!/usr/bin/env node
/* ============================================================================
 * Arte do fundo do menu inicial do Bombarena
 * Tema: novo mapa "Laboratório Congelado" (bioma gelado, sem layout de arena)
 *       + Revenante como personagem em destaque.
 *
 * Gera em public/assets/menu/:
 *   hero-scene.svg     (1600x900)
 *   hero-wide.svg      (4200x900, viewBox="-2600 0 4200 900", cena 0..1600 igual)
 *   band-revenante.svg (220x260, Revenante da faixa de notícias do menu)
 *   band-bg-v2.svg     (1400x250, fundo da faixa de notícias — laboratório na neve)
 *
 * Uso: node scripts/gen-menu-revenante.js [--check]
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'public', 'assets', 'menu');
const REV_SRC = path.join(ROOT, 'public', 'bots', 'arena', 'revenante-medio.svg');
const WIDE_X = -2600, WIDTH = 1600, HEIGHT = 900, HZ = 552;

const f = (n) => (Math.round(n * 10) / 10).toString();
const P = (x, y) => `${f(x)} ${f(y)}`;

function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* Caminho suave (Catmull-Rom -> cúbicas) por uma lista de pontos [x,y]. */
function smooth(pts) {
  if (pts.length < 2) return '';
  let d = `M ${P(pts[0][0], pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${P(c1[0], c1[1])} ${P(c2[0], c2[1])} ${P(p2[0], p2[1])}`;
  }
  return d;
}

function sparkle(x, y, r, fill, opacity = 1, rot = 0) {
  const k = 0.2;
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * rot) / 180 + (Math.PI * i) / 4;
    const rr = i % 2 ? r * k : r;
    pts.push(P(x + Math.cos(a) * rr, y + Math.sin(a) * rr));
  }
  return `<path d="M ${pts.join(' L ')} Z" fill="${fill}" opacity="${opacity}"/>`;
}

function snowflake(x, y, r, color, sw, opacity) {
  let s = `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(opacity ? 0 : 0)})" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" fill="none" opacity="${opacity}">`;
  for (let i = 0; i < 6; i++) {
    s += `<g transform="rotate(${i * 60})"><path d="M0 0 V${f(-r)}"/><path d="M0 ${f(-r * 0.56)} L${f(r * 0.28)} ${f(-r * 0.8)} M0 ${f(-r * 0.56)} L${f(-r * 0.28)} ${f(-r * 0.8)}"/><path d="M0 ${f(-r * 0.34)} L${f(r * 0.17)} ${f(-r * 0.5)} M0 ${f(-r * 0.34)} L${f(-r * 0.17)} ${f(-r * 0.5)}"/></g>`;
  }
  s += '</g>';
  return s;
}

/* Revenante oficial (arena 128x128): defs prefixados + corpo, sem <defs> aninhado. */
function loadRevenante(prefix) {
  const raw = fs.readFileSync(REV_SRC, 'utf8');
  const defs = raw.match(/<defs>([\s\S]*?)<\/defs>/)[1];
  const body = raw.replace(/^[\s\S]*?<defs>[\s\S]*?<\/defs>/, '').replace(/<\/svg>\s*$/, '').trim();
  const ids = [];
  const pre = (txt) => txt.replace(/id="([^"]+)"/g, (m, id) => { ids.push(id); return `id="${prefix}${id}"`; });
  let d = pre(defs);
  let b = body;
  for (const id of ids) {
    const re = new RegExp(`url\\(#${id.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}\\)`, 'g');
    b = b.replace(re, `url(#${prefix}${id})`);
    d = d.replace(re, `url(#${prefix}${id})`);
  }
  return { defs: d, body: b };
}

/* Posição/direção do cano do canhão do Revenante no quadro 128x128 oficial. */
const REV_MUZZLE = { x: 119.6, y: 110.5 };
const REV_GUN_DIR = { x: Math.cos((38 * Math.PI) / 180), y: Math.sin((38 * Math.PI) / 180) };
const REV_POSE = { cx: 1108, cy: 352, s: 3.72, rot: 8, flip: true };
function revMap(lx, ly) {
  const o = REV_POSE;
  const dx = (lx - 64) * (o.flip ? -1 : 1) * o.s;
  const dy = (ly - 64) * o.s;
  const a = (o.rot * Math.PI) / 180;
  return { x: o.cx + dx * Math.cos(a) - dy * Math.sin(a), y: o.cy + dx * Math.sin(a) + dy * Math.cos(a) };
}
function revDirMap(vx, vy) {
  const o = REV_POSE;
  const dx = vx * (o.flip ? -1 : 1);
  const dy = vy;
  const a = (o.rot * Math.PI) / 180;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

/* ---------------------------------------------------------------------------
 * DEFS (todos os ids com prefixo mr-; nenhum id do Revenante colide: cR_)
 * ------------------------------------------------------------------------- */
function buildDefs(revDefs) {
  const lg = (id, stops, attrs = 'x1="0" y1="0" x2="0" y2="1"') =>
    `<linearGradient id="mr-${id}" ${attrs}>` + stops.map(([o, c, op]) => `<stop offset="${o}" stop-color="${c}"${op != null ? ` stop-opacity="${op}"` : ''}/>`).join('') + '</linearGradient>';
  const rg = (id, stops, attrs = 'cx="50%" cy="50%" r="50%"') =>
    `<radialGradient id="mr-${id}" ${attrs}>` + stops.map(([o, c, op]) => `<stop offset="${o}" stop-color="${c}"${op != null ? ` stop-opacity="${op}"` : ''}/>`).join('') + '</radialGradient>';
  const parts = [];
  // céu/base (mesma em toda a largura: garante emenda invisível em x=0)
  parts.push(lg('base', [[0, '#02050e'], [0.26, '#04122c'], [0.48, '#08203e'], [0.6, '#0b2b4c'], [0.72, '#071d36'], [0.87, '#051322'], [1, '#030a14']]));
  parts.push(rg('nebula', [[0, '#1d7ea8', 0.42], [0.55, '#1a5f9a', 0.18], [1, '#1a5f9a', 0]], 'cx="50%" cy="50%" r="50%"'));
  parts.push(rg('nebulaViolet', [[0, '#7a52e6', 0.34], [0.6, '#5a3bc0', 0.12], [1, '#5a3bc0', 0]]));
  parts.push(rg('moon', [[0, '#ffffff'], [0.45, '#d9f3ff'], [0.82, '#8fc2ea'], [1, '#4f82b8']], 'cx="38%" cy="34%" r="72%"'));
  parts.push(rg('moonGlow', [[0, '#d6f4ff', 0.55], [0.5, '#7fc4f5', 0.22], [1, '#7fc4f5', 0]]));
  // aurora
  parts.push(lg('auA', [[0, '#3dffc8', 0], [0.12, '#3dffc8', 0.5], [0.36, '#4ae6d6', 0.58], [0.62, '#49b8ff', 0.5], [0.84, '#8a7dff', 0.36], [1, '#b06bff', 0]], 'x1="0" y1="0" x2="1" y2="0"'));
  parts.push(lg('auB', [[0, '#5a8cff', 0], [0.2, '#5ab8ff', 0.42], [0.5, '#62f0e0', 0.5], [0.8, '#52f0a8', 0.34], [1, '#52f0a8', 0]], 'x1="0" y1="0" x2="1" y2="0"'));
  parts.push(lg('auC', [[0, '#b06bff', 0], [0.25, '#a070ff', 0.42], [0.55, '#7a9aff', 0.4], [0.82, '#5ad8ff', 0.3], [1, '#5ad8ff', 0]], 'x1="0" y1="0" x2="1" y2="0"'));
  parts.push(lg('rayTeal', [[0, '#7dffe0', 0.6], [0.55, '#4ae6d6', 0.3], [1, '#3dd0e0', 0]]));
  parts.push(lg('rayCyan', [[0, '#8fe6ff', 0.58], [0.55, '#5ab8ff', 0.28], [1, '#5ab8ff', 0]]));
  parts.push(lg('rayViolet', [[0, '#c49aff', 0.55], [0.55, '#8a7dff', 0.26], [1, '#8a7dff', 0]]));
  // montanhas / geleiras
  parts.push(lg('mtnFar', [[0, '#2a6c9c'], [0.45, '#174a78'], [1, '#0b2648']]));
  parts.push(lg('mtnMid', [[0, '#1b5684'], [0.5, '#0f3860'], [1, '#081f3c']]));
  parts.push(lg('mtnNear', [[0, '#123f64'], [0.55, '#0a2a48'], [1, '#061a32']]));
  parts.push(lg('snowCap', [[0, '#f6feff'], [0.5, '#d2f0ff'], [1, '#8ec6e8']]));
  parts.push(lg('snowCap2', [[0, '#dff6ff'], [0.55, '#9fd2ee'], [1, '#5e9cc6']]));
  parts.push(lg('glacierA', [[0, '#4aa2cc'], [0.5, '#1f6694'], [1, '#0c3459']]));
  parts.push(lg('glacierB', [[0, '#8fdcf6'], [0.5, '#3687b4'], [1, '#11456a']]));
  parts.push(lg('glacierFace', [[0, '#d2f5ff'], [0.5, '#6fc0e2'], [1, '#2f7ba6']]));
  parts.push(lg('glacierDark', [[0, '#103c5e'], [1, '#08233c']]));
  // gelo/lago/neve
  parts.push(lg('lake', [[0, '#1c5c86'], [0.14, '#124670'], [0.36, '#0c3355'], [0.66, '#08233e'], [1, '#040f1e']]));
  parts.push(rg('lakeGlow', [[0, '#7fe8ff', 0.42], [0.5, '#3fb8f0', 0.18], [1, '#3fb8f0', 0]]));
  parts.push(rg('lakeGlowViolet', [[0, '#a88cff', 0.3], [0.6, '#7a5cf0', 0.1], [1, '#7a5cf0', 0]]));
  parts.push(lg('icePlate', [[0, '#215f8a'], [0.5, '#0f3a5e'], [1, '#082543']]));
  parts.push(lg('snowShore', [[0, '#f4fdff'], [0.5, '#c8e9fb'], [1, '#7cb2d6']]));
  parts.push(lg('driftA', [[0, '#e2f4fd'], [0.45, '#9cc4e0'], [1, '#4a769a']]));
  parts.push(lg('driftB', [[0, '#b7d6ec'], [0.5, '#6d98bc'], [1, '#2f557a']]));
  parts.push(lg('driftC', [[0, '#5c86aa'], [0.5, '#2f5478'], [1, '#152f4c']]));
  parts.push(lg('pine', [[0, '#156874'], [0.5, '#0c4353'], [1, '#07293a']]));
  parts.push(lg('pineSnow', [[0, '#ffffff'], [0.5, '#dcf4ff'], [1, '#a3d6f2']]));
  // cristais
  parts.push(lg('iceA', [[0, '#e8fdff'], [0.45, '#7ee0ff'], [1, '#2292cc']]));
  parts.push(lg('iceB', [[0, '#a6ecff'], [0.5, '#37a4e2'], [1, '#0f6096']]));
  parts.push(lg('iceC', [[0, '#ffffff'], [0.6, '#d2f5ff'], [1, '#8fd4f0']]));
  parts.push(rg('crystalGlow', [[0, '#c8f8ff', 0.62], [0.5, '#3fc8ff', 0.24], [1, '#3fc8ff', 0]]));
  // laboratório
  parts.push(lg('metal', [[0, '#4a7196'], [0.45, '#24415f'], [1, '#0c1c30']]));
  parts.push(lg('metalD', [[0, '#2a4763'], [1, '#0a182a']]));
  parts.push(lg('metalL', [[0, '#c4e2f6'], [0.5, '#648cae'], [1, '#2c4a69']]));
  parts.push(rg('glass', [[0, '#f2feff', 0.96], [0.3, '#8feaff', 0.86], [0.68, '#2484ba', 0.8], [1, '#0b3352', 0.92]], 'cx="42%" cy="36%" r="74%"'));
  parts.push(lg('glassSheen', [[0, '#ffffff', 0.72], [0.5, '#c8f4ff', 0.22], [1, '#c8f4ff', 0]]));
  parts.push(lg('hatchY', [[0, '#ffe89a'], [0.5, '#ffc23a'], [1, '#dd8510']]));
  parts.push(lg('signal', [[0, '#ff9a9a'], [0.45, '#ff3b4a'], [1, '#9e1020']]));
  parts.push(rg('redGlow', [[0, '#ff8a90', 0.85], [0.42, '#ff2e3c', 0.42], [1, '#ff2e3c', 0]]));
  parts.push(rg('cyanGlow', [[0, '#ecfeff', 0.95], [0.36, '#6feaff', 0.6], [0.72, '#22a8e8', 0.24], [1, '#22a8e8', 0]]));
  parts.push(rg('cyanGlowSoft', [[0, '#9feaff', 0.45], [0.55, '#3fc0f0', 0.18], [1, '#3fc0f0', 0]]));
  parts.push(lg('snowLab', [[0, '#f6feff'], [0.5, '#c4e8fb'], [1, '#84b8dd']]));
  parts.push(lg('pipe', [[0, '#7aa2c4'], [0.5, '#31506e'], [1, '#122a42']], 'x1="0" y1="0" x2="1" y2="0"'));
  parts.push(lg('tank', [[0, '#e6fdff'], [0.35, '#64d8f8'], [0.72, '#1e86be'], [1, '#0b3a60']], 'x1="0" y1="0" x2="1" y2="0"'));
  // FX do Revenante
  parts.push(rg('cgGlow', [[0, '#e8feff', 0.95], [0.32, '#6feaff', 0.62], [0.68, '#22a8e8', 0.24], [1, '#22a8e8', 0]]));
  parts.push(lg('cgBeam', [[0, '#ffffff', 0.95], [0.25, '#a8f8ff', 0.8], [0.6, '#49e6ff', 0.42], [1, '#22a8e8', 0]], 'x1="0" y1="0" x2="1" y2="0"'));
  parts.push(lg('cgJet', [[0, '#f2feff', 0.92], [0.4, '#8ff2ff', 0.6], [1, '#38d8ff', 0]], 'x1="0" y1="0" x2="1" y2="0"'));
  parts.push(rg('cgFlare', [[0, '#ffffff', 1], [0.3, '#d6fdff', 0.95], [0.62, '#49e6ff', 0.5], [1, '#22a8e8', 0]]));
  // máscaras / gradientes de emenda
  // emenda: a extensão some suavemente em x=-70..0; a cena principal já começa
  // com base+lago idênticos, então em x=0 os dois lados são iguais.
  parts.push(lg('extMaskGrad', [[0, '#ffffff'], [0.977, '#ffffff'], [1, '#000000']], 'gradientUnits="userSpaceOnUse" x1="-2600" y1="0" x2="0" y2="0"'));
  // escurecimento da zona segura UI à esquerda (mesmo valor em x=0 nas duas artes)
  parts.push(lg('fadeMain', [[0, '#02060f', 0.56], [0.55, '#02060f', 0.2], [1, '#02060f', 0]], 'gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="620" y2="0"'));
  parts.push(lg('fadeWide', [[0, '#02060f', 0.88], [0.28, '#02060f', 0.62], [0.62, '#02060f', 0.28], [0.84, '#02060f', 0.3], [1, '#02060f', 0.56]], 'gradientUnits="userSpaceOnUse" x1="-2600" y1="0" x2="0" y2="0"'));
  parts.push(lg('mistG', [[0, '#9fe6ff', 0], [0.5, '#bff2ff', 0.16], [1, '#bff2ff', 0]], 'x1="0" y1="0" x2="1" y2="0"'));
  parts.push('<mask id="mr-extMask" maskUnits="userSpaceOnUse" x="-2600" y="0" width="2600" height="900"><rect x="-2600" y="0" width="2600" height="900" fill="url(#mr-extMaskGrad)"/></mask>');
  parts.push('<clipPath id="mr-hatchClip"><rect x="1494" y="480" width="58" height="76" rx="6"/></clipPath>');
  parts.push('<clipPath id="mr-domeClip"><circle cx="1404" cy="462" r="44"/></clipPath>');
  parts.push('<clipPath id="mr-domeExtClip"><circle cx="-1512" cy="488" r="80"/></clipPath>');
  parts.push(revDefs);
  return parts.join('\n');
}

/* ---------------------------------------------------------------------------
 * PRIMITIVAS DE CENA
 * ------------------------------------------------------------------------- */
function smoothBody(pts) { return smooth(pts).replace(/^M [^C]+/, '').trim(); }

function stars(x0, x1, yMax, count, seed, yMin = 6) {
  const R = rng(seed);
  const cols = ['#ffffff', '#dff6ff', '#bfe6ff', '#e6e2ff', '#c8f4ff'];
  let s = '<g>';
  for (let i = 0; i < count; i++) {
    const x = x0 + R() * (x1 - x0);
    const y = yMin + Math.pow(R(), 1.35) * (yMax - yMin);
    const r = 0.7 + Math.pow(R(), 2.2) * 1.9;
    const op = (0.3 + R() * 0.65).toFixed(2);
    s += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${cols[Math.floor(R() * cols.length)]}" opacity="${op}"/>`;
    if (R() < 0.055) s += sparkle(x, y, 3 + R() * 4.5, '#ffffff', 0.85, 0);
  }
  return s + '</g>';
}

/* Faixa de aurora boreal com cortinas verticais. */
function auroraBand(o) {
  const R = rng(o.seed || 7);
  const n = 18;
  const x0 = o.x0, x1 = o.x1;
  const center = (t) => o.baseY + Math.sin(t * Math.PI * 2 * o.freq + o.phase) * o.amp + Math.sin(t * Math.PI * 2 * o.freq * 2.3 + o.phase * 1.7) * o.amp * 0.34;
  const up = [], lo = [], mid = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = x0 + (x1 - x0) * t, y = center(t);
    up.push([x, y - o.thick * (0.42 + 0.2 * Math.sin(t * 9 + o.phase))]);
    lo.push([x, y + o.thick * (0.52 + 0.3 * Math.sin(t * 7 + o.phase * 1.3))]);
    mid.push([x, y]);
  }
  const d = smooth(up) + ` L ${P(lo[n][0], lo[n][1])} ` + smoothBody(lo.slice().reverse()) + ' Z';
  let s = `<g opacity="${o.op}">`;
  s += `<path d="${d}" fill="url(#mr-${o.grad})"/>`;
  // cortinas verticais
  const rays = [];
  for (let k = 0; k < (o.rays || 12); k++) {
    const t = 0.04 + R() * 0.92;
    const x = x0 + (x1 - x0) * t, y = center(t) - 4;
    const len = o.rayLen * (0.45 + R() * 0.75);
    const w = 2.6 + R() * 6.4;
    const lean = (R() - 0.5) * 26;
    rays.push(`<path d="M ${P(x - w, y)} L ${P(x + w, y)} L ${P(x + lean + w * 0.4, y + len)} L ${P(x + lean - w * 0.4, y + len)} Z" fill="url(#mr-${o.rayGrad})" opacity="${(0.5 + R() * 0.5).toFixed(2)}"/>`);
  }
  s += rays.join('');
  s += `<path d="${smooth(mid)}" fill="none" stroke="${o.core || '#d8fff4'}" stroke-width="2.4" stroke-linecap="round" opacity="0.5"/>`;
  return s + '</g>';
}

/* Cordilheira / geleiras recortadas com neve nos picos. */
function mountainRange(peaks, base, o = {}) {
  const fill = o.fill || 'mtnFar';
  const cap = o.cap || 'snowCap';
  const pts = [];
  const first = peaks[0], last = peaks[peaks.length - 1];
  pts.push([first.x - first.w, base]);
  for (const p of peaks) {
    pts.push([p.x - p.w, base]);
    pts.push([p.x - p.w * 0.52, p.y + (base - p.y) * 0.42]);
    pts.push([p.x - p.w * 0.2, p.y + (base - p.y) * 0.2]);
    pts.push([p.x, p.y]);
    pts.push([p.x + p.w * 0.16, p.y + (base - p.y) * 0.17]);
    pts.push([p.x + p.w * 0.46, p.y + (base - p.y) * 0.4]);
    pts.push([p.x + p.w, base]);
  }
  pts.push([last.x + last.w, base]);
  let s = `<path d="M ${pts.map(([x, y]) => P(x, y)).join(' L ')} Z" fill="url(#mr-${fill})"/>`;
  // faces iluminadas / sombreadas e neve nos picos
  for (const p of peaks) {
    const hp = base - p.y;
    s += `<path d="M ${P(p.x, p.y)} L ${P(p.x + p.w * 0.16, p.y + hp * 0.17)} L ${P(p.x + p.w * 0.46, p.y + hp * 0.4)} L ${P(p.x + p.w, base)} L ${P(p.x + p.w * 0.2, base)} Z" fill="#02101f" opacity="${o.shade == null ? 0.3 : o.shade}"/>`;
    s += `<path d="M ${P(p.x, p.y)} L ${P(p.x - p.w * 0.2, p.y + hp * 0.2)} L ${P(p.x - p.w * 0.52, p.y + hp * 0.42)} L ${P(p.x - p.w * 0.62, base)} L ${P(p.x - p.w * 0.2, base)} Z" fill="#ffffff" opacity="0.06"/>`;
    if (o.caps !== false) {
      const cw = p.w * (o.capW || 0.5), ch = hp * (o.capH || 0.34);
      s += `<path d="M ${P(p.x, p.y - 2)} L ${P(p.x + cw * 0.42, p.y + ch * 0.62)} L ${P(p.x + cw * 0.2, p.y + ch * 0.44)} L ${P(p.x + cw * 0.06, p.y + ch)} L ${P(p.x - cw * 0.08, p.y + ch * 0.7)} L ${P(p.x - cw * 0.24, p.y + ch * 1.04)} L ${P(p.x - cw * 0.4, p.y + ch * 0.58)} L ${P(p.x - cw * 0.56, p.y + ch * 0.92)} Z" fill="url(#mr-${cap})" stroke="#3f7ca6" stroke-width="${o.capSw || 2}" stroke-linejoin="round" opacity="${o.capOp || 0.96}"/>`;
      s += `<path d="M ${P(p.x, p.y)} L ${P(p.x + cw * 0.26, p.y + ch * 0.52)} L ${P(p.x + cw * 0.05, p.y + ch * 0.34)} Z" fill="#6fa8cf" opacity="0.45"/>`;
    }
  }
  return s;
}

/* Paredão de geleira facetado: colunas de gelo com torres irregulares, neve
 * fofa no topo e pingentes logo abaixo da neve. */
function glacierCliff(x, baseY, w, h, seed, o = {}) {
  const R = rng(seed);
  const n = o.facets || 5;
  const cols = [];
  let prev = 0.5 + R() * 0.08;
  for (let k = 0; k < n; k++) {
    const xa = x + (w * k) / n, xb = x + (w * (k + 1)) / n, cw = xb - xa;
    const ya = baseY - h * prev;
    let endH, topPts;
    if (k === n - 1) {
      endH = 0.46 + R() * 0.08;
      topPts = [[xa, ya], [xb, baseY - h * endH]];
    } else {
      endH = 0.6 + R() * 0.3;
      const yb = baseY - h * endH;
      if (endH > 0.68) {
        const apex = Math.min(1.0, endH + 0.08 + R() * 0.08);
        const mx = xa + cw * (0.46 + R() * 0.1);
        topPts = [[xa, ya], [mx - cw * 0.2, baseY - h * (apex * 0.93)], [mx + cw * 0.06, baseY - h * apex], [xb, yb]];
      } else {
        topPts = [[xa, ya], [xa + cw * 0.5, Math.min(ya, yb) + 4 + R() * 8], [xb, yb]];
      }
    }
    cols.push({ xa, xb, cw, ya, yb: baseY - h * endH, topPts });
    prev = endH;
  }
  const topLine = [];
  for (const c of cols) {
    for (let i = 0; i < c.topPts.length; i++) {
      if (topLine.length && i === 0) continue;
      topLine.push(c.topPts[i]);
    }
  }
  const lastCol = cols[cols.length - 1];
  const sil = topLine.concat([[lastCol.xb - w * 0.02, baseY + 2], [x + w * 0.02, baseY + 2]]);
  let s = `<g${o.opacity ? ` opacity="${o.opacity}"` : ''}>`;
  s += `<path d="M ${sil.map(([px, py]) => P(px, py)).join(' L ')} Z" fill="url(#mr-${o.fill || 'glacierA'})" stroke="#071f36" stroke-width="${o.sw || 3.4}" stroke-linejoin="round"/>`;
  // facetas por coluna + fraturas + brilhos
  cols.forEach((c, k) => {
    const botL = c.xa + (k === 0 ? w * 0.02 : (R() - 0.5) * 10), botR = c.xb - (k === cols.length - 1 ? w * 0.02 : (R() - 0.5) * 10);
    const poly = c.topPts.concat([[botR, baseY + 1], [botL, baseY + 1]]);
    const light = k % 2 === 0;
    s += `<path d="M ${poly.map(([px, py]) => P(px, py)).join(' L ')} Z" fill="url(#mr-${light ? 'glacierFace' : 'glacierDark'})" opacity="${light ? (o.faceOp || 0.6) : 0.5}"/>`;
    const a = c.topPts[0], b = c.topPts[c.topPts.length - 1];
    if (light) {
      s += `<path d="M ${P(a[0] + c.cw * 0.16, a[1] + 16)} L ${P(a[0] + c.cw * 0.24, baseY - h * 0.16)}" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" opacity="0.5"/>`;
      s += `<path d="M ${P(a[0] + c.cw * 0.34, a[1] + h * 0.12)} L ${P(a[0] + c.cw * 0.44, baseY - h * 0.34)}" fill="none" stroke="#c8f4ff" stroke-width="2" stroke-linecap="round" opacity="0.38"/>`;
    } else {
      s += `<path d="M ${P(b[0] - c.cw * 0.2, b[1] + h * 0.1)} L ${P(b[0] - c.cw * 0.1, baseY - h * 0.12)}" fill="none" stroke="#06213a" stroke-width="2.4" stroke-linecap="round" opacity="0.5"/>`;
    }
    if (k < cols.length - 1) {
      s += `<path d="M ${P(b[0], b[1] + 6)} L ${P(b[0] + (R() - 0.5) * c.cw * 0.2, b[1] + (baseY - b[1]) * 0.45)} L ${P(botR, baseY - 2)}" fill="none" stroke="#07243d" stroke-width="2.2" stroke-linejoin="round" opacity="0.55"/>`;
    }
    // estilhaço diagonal claro dentro da coluna
    if (R() < 0.7) {
      const t = 0.3 + R() * 0.3;
      s += `<path d="M ${P(c.xa + c.cw * t, baseY - (baseY - c.ya) * 0.52)} L ${P(c.xa + c.cw * (t + 0.16), baseY - (baseY - c.ya) * 0.2)}" fill="none" stroke="#dff6ff" stroke-width="1.8" stroke-linecap="round" opacity="0.32"/>`;
    }
  });
  // camada de neve no topo (fofa, acompanhando as torres)
  const sTop = topLine.map(([px, py], i) => [px + (i === 0 ? w * 0.012 : 0), py - 9]);
  const sLo = topLine.map(([px, py], i) => [px + (i > 0 && i < topLine.length - 1 ? (R() - 0.5) * 8 : 0), py + 11 + R() * 8 + (i > 0 && i < topLine.length - 1 ? 5 : 0)]);
  const snowD = smooth(sTop) + ' L ' + P(sLo[sLo.length - 1][0], sLo[sLo.length - 1][1]) + ' ' + smoothBody(sLo.slice().reverse()) + ' Z';
  s += `<path d="${snowD}" fill="url(#mr-${o.cap || 'snowCap'})" stroke="#3f7ca6" stroke-width="2.6" stroke-linejoin="round"/>`;
  s += `<path d="${smooth(sTop.map(([px, py]) => [px, py + 8]))}" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" opacity="0.72"/>`;
  // pingentes de gelo logo abaixo da neve
  const ic = o.icicles == null ? 5 : o.icicles;
  for (let k = 0; k < ic; k++) {
    const idx = 1 + Math.floor(R() * (sLo.length - 2));
    const [ix, iy] = sLo[idx];
    const len = 9 + R() * 20, ww = 2.6 + R() * 2.2;
    s += `<path d="M ${P(ix - ww, iy - 2)} L ${P(ix + ww, iy - 2)} L ${P(ix + (R() - 0.5) * 3, iy + len)} Z" fill="url(#mr-iceC)" stroke="#2b6c94" stroke-width="1.3" stroke-linejoin="round" opacity="0.95"/>`;
  }
  return s + '</g>';
}

/* Pinheiro nevado (camadas com neve acumulada). */
function pine(x, baseY, h, o = {}) {
  const R = rng(o.seed || Math.round(x * 13 + h));
  const k = o.slim || 1;
  const w = h * 0.46 * k;
  let s = `<g${o.opacity ? ` opacity="${o.opacity}"` : ''}>`;
  if (o.shadow !== false) s += `<ellipse cx="${f(x)}" cy="${f(baseY + 3)}" rx="${f(w * 1.15)}" ry="${f(h * 0.07 + 3)}" fill="#03101f" opacity="0.45"/>`;
  s += `<rect x="${f(x - h * 0.045)}" y="${f(baseY - h * 0.16)}" width="${f(h * 0.09)}" height="${f(h * 0.19)}" rx="${f(h * 0.02)}" fill="#3a261c" stroke="#120c14" stroke-width="${f(Math.max(2, h * 0.02))}"/>`;
  const tiers = [[-1.0, -0.54, 0.62], [-0.8, -0.3, 0.82], [-0.58, -0.02, 1.0]];
  for (let i = 0; i < tiers.length; i++) {
    const [tA, tB, wf] = tiers[i];
    const yA = baseY + h * tA, yB = baseY + h * tB, ww = w * wf;
    const tw = ww * 0.62;
    s += `<path d="M ${P(x, yA)} L ${P(x + ww, yB)} Q ${P(x + ww * 0.56, yB + h * 0.05)} ${P(x + tw * 0.5, yB + h * 0.025)} L ${P(x, yB + h * 0.07)} L ${P(x - tw * 0.5, yB + h * 0.025)} Q ${P(x - ww * 0.56, yB + h * 0.05)} ${P(x - ww, yB)} Z" fill="url(#mr-pine)" stroke="#031522" stroke-width="${f(o.sw || 3.4)}" stroke-linejoin="round"/>`;
    s += `<path d="M ${P(x + ww * 0.16, yA + (yB - yA) * 0.42)} L ${P(x + ww * 0.74, yB - 5)}" fill="none" stroke="#9fe6d8" stroke-width="${f(h * 0.012 + 1.2)}" stroke-linecap="round" opacity="0.3"/>`;
    // neve sobre a camada
    const sy1 = yA + (yB - yA) * 0.52, sy2 = yA + (yB - yA) * 0.66, wwS = ww * 0.62;
    s += `<path d="M ${P(x, yA - 3)} L ${P(x + wwS, sy1)} Q ${P(x + wwS * 0.52, sy1 + (yB - yA) * 0.16)} ${P(x + wwS * 0.2, sy1 + (yB - yA) * 0.04)} Q ${P(x, sy2 + (yB - yA) * 0.12)} ${P(x - wwS * 0.22, sy1 + (yB - yA) * 0.05)} Q ${P(x - wwS * 0.54, sy1 + (yB - yA) * 0.17)} ${P(x - wwS, sy1)} Z" fill="url(#mr-pineSnow)" stroke="#4b86ae" stroke-width="${f(Math.max(2, h * 0.018))}" stroke-linejoin="round"/>`;
    s += `<path d="M ${P(x - wwS * 0.42, sy1 - (yB - yA) * 0.06)} Q ${P(x - wwS * 0.16, yA + (yB - yA) * 0.16)} ${P(x + wwS * 0.06, yA + (yB - yA) * 0.16)}" fill="none" stroke="#ffffff" stroke-width="${f(h * 0.012 + 1)}" stroke-linecap="round" opacity="0.75"/>`;
  }
  if (o.snowDust) {
    for (let i = 0; i < 3; i++) s += `<circle cx="${f(x - w + R() * w * 2)}" cy="${f(baseY - h * (0.1 + R() * 0.7))}" r="${f(1.2 + R() * 1.6)}" fill="#ffffff" opacity="${(0.35 + R() * 0.4).toFixed(2)}"/>`;
  }
  return s + '</g>';
}

/* Cristal de gelo facetado (prisma pontudo). */
function crystal(x, baseY, h, w, lean = 0, variant = 'A', sw = 3.2, o = {}) {
  const tx = x + lean * h;
  const shY = baseY - h * 0.76;
  const bx = x;
  const p = (a, b) => P(a, b);
  let s = '<g>';
  if (o.glow) s += `<ellipse cx="${f(x + lean * h * 0.5)}" cy="${f(baseY - h * 0.45)}" rx="${f(w * 2.6)}" ry="${f(h * 0.72)}" fill="url(#mr-crystalGlow)" opacity="${o.glowOp || 0.85}"/>`;
  // face esquerda (mais clara) e direita (mais escura/azul)
  s += `<path d="M ${p(tx, baseY - h)} L ${p(tx - w * 0.12, shY)} L ${p(bx - w * 0.55, baseY)} L ${p(bx, baseY + 4)} L ${p(tx - w * 0.04, baseY - h * 0.5)} Z" fill="url(#mr-ice${variant})" stroke="#0b3a5e" stroke-width="${sw}" stroke-linejoin="round"/>`;
  s += `<path d="M ${p(tx, baseY - h)} L ${p(tx + w * 0.34, shY + h * 0.02)} L ${p(bx + w * 0.55, baseY)} L ${p(bx, baseY + 4)} L ${p(tx - w * 0.04, baseY - h * 0.5)} Z" fill="url(#mr-ice${variant === 'A' ? 'B' : 'A'})" stroke="#0b3a5e" stroke-width="${sw}" stroke-linejoin="round"/>`;
  // aresta central + facetas internas
  s += `<path d="M ${p(tx, baseY - h + 3)} L ${p(tx - w * 0.04, baseY - h * 0.5)} L ${p(bx, baseY + 2)}" fill="none" stroke="#ffffff" stroke-width="${Math.max(1.6, sw * 0.55)}" stroke-linecap="round" opacity="0.72"/>`;
  s += `<path d="M ${p(tx - w * 0.42, shY + h * 0.16)} L ${p(bx - w * 0.32, baseY - h * 0.24)}" fill="none" stroke="#ffffff" stroke-width="${Math.max(1.6, sw * 0.55)}" stroke-linecap="round" opacity="0.65"/>`;
  s += `<path d="M ${p(tx + w * 0.12, shY + h * 0.2)} L ${p(bx + w * 0.24, baseY - h * 0.2)}" fill="none" stroke="#0b4c78" stroke-width="${Math.max(1.4, sw * 0.45)}" stroke-linecap="round" opacity="0.5"/>`;
  if (o.sparkle) s += sparkle(tx - w * 0.1, baseY - h * 0.82, Math.max(4, w * 0.42), '#ffffff', 0.95, 10);
  return s + '</g>';
}
function crystalCluster(x, baseY, items, o = {}) {
  let s = '<g>';
  if (o.glow) s += `<ellipse cx="${f(x)}" cy="${f(baseY - 28)}" rx="${f(o.glowRx || 95)}" ry="${f(o.glowRy || 78)}" fill="url(#mr-crystalGlow)" opacity="${o.glowOp || 0.8}"/>`;
  s += `<ellipse cx="${f(x)}" cy="${f(baseY + 4)}" rx="${f(items.reduce((m, it) => Math.max(m, Math.abs(it[0]) + (it[2] || it[1] * 0.3)), 0) + 10)}" ry="10" fill="#041426" opacity="0.42"/>`;
  for (const [dx, h, w, lean, variant, glow, sp] of items) {
    s += crystal(x + dx, baseY + (dx < 0 ? -1 : dx > 0 ? 2 : 0), h, w, lean || 0, variant || 'A', o.sw || 3.2, { glow: false, sparkle: sp });
  }
  // neve acumulada na base
  s += `<path d="M ${P(x - (o.baseW || 46), baseY + 2)} Q ${P(x - (o.baseW || 46) * 0.5, baseY - 8)} ${P(x, baseY - 2)} Q ${P(x + (o.baseW || 46) * 0.5, baseY - 9)} ${P(x + (o.baseW || 46), baseY + 2)} Q ${P(x, baseY + 12)} ${P(x - (o.baseW || 46), baseY + 2)} Z" fill="url(#mr-driftA)" stroke="#3f7ba4" stroke-width="2.4" stroke-linejoin="round"/>`;
  return s + '</g>';
}

/* Bloco de gelo (para a extensão ultrawide e cantos). */
function iceBlock(x, y, s, rot = 0, o = {}) {
  const g = [];
  g.push(`<g transform="rotate(${rot} ${f(x)} ${f(y)})"${o.opacity ? ` opacity="${o.opacity}"` : ''}>`);
  g.push(`<ellipse cx="${f(x)}" cy="${f(y + s * 0.92)}" rx="${f(s * 0.98)}" ry="${f(s * 0.22)}" fill="#03101f" opacity="0.42"/>`);
  // faces: topo (losango), frente esquerda, frente direita
  g.push(`<path d="M ${P(x, y - s * 0.92)} L ${P(x + s * 0.92, y - s * 0.46)} L ${P(x, y)} L ${P(x - s * 0.92, y - s * 0.46)} Z" fill="url(#mr-iceC)" stroke="#0b3a5e" stroke-width="${Math.max(2.4, s * 0.09)}" stroke-linejoin="round"/>`);
  g.push(`<path d="M ${P(x - s * 0.92, y - s * 0.46)} L ${P(x, y)} L ${P(x, y + s * 0.92)} L ${P(x - s * 0.92, y + s * 0.46)} Z" fill="url(#mr-iceA)" stroke="#0b3a5e" stroke-width="${Math.max(2.4, s * 0.09)}" stroke-linejoin="round"/>`);
  g.push(`<path d="M ${P(x + s * 0.92, y - s * 0.46)} L ${P(x, y)} L ${P(x, y + s * 0.92)} L ${P(x + s * 0.92, y + s * 0.46)} Z" fill="url(#mr-iceB)" stroke="#0b3a5e" stroke-width="${Math.max(2.4, s * 0.09)}" stroke-linejoin="round"/>`);
  // neve no topo + brilhos
  g.push(`<path d="M ${P(x, y - s * 0.92)} L ${P(x + s * 0.92, y - s * 0.46)} L ${P(x + s * 0.3, y - s * 0.18)} Q ${P(x + s * 0.05, y - s * 0.34)} ${P(x - s * 0.22, y - s * 0.2)} Q ${P(x - s * 0.56, y - s * 0.36)} ${P(x - s * 0.92, y - s * 0.46)} Z" fill="url(#mr-pineSnow)" stroke="#4b86ae" stroke-width="${Math.max(2, s * 0.07)}" stroke-linejoin="round"/>`);
  g.push(`<path d="M ${P(x - s * 0.74, y - s * 0.22)} L ${P(x - s * 0.74, y + s * 0.26)}" fill="none" stroke="#ffffff" stroke-width="${Math.max(1.8, s * 0.07)}" stroke-linecap="round" opacity="0.6"/>`);
  g.push(`<path d="M ${P(x + s * 0.5, y - s * 0.28)} L ${P(x + s * 0.5, y + s * 0.38)}" fill="none" stroke="#0b4c78" stroke-width="${Math.max(1.8, s * 0.07)}" stroke-linecap="round" opacity="0.45"/>`);
  g.push('</g>');
  return g.join('');
}

/* ---------------------------------------------------------------------------
 * LABORATÓRIO CONGELADO (conceito): bunker soterrado na geleira, cúpula de
 * vidro congelado com floco, comporta com listras de alerta, tubulações e
 * antena com luz vermelha. Sem layout de arena.
 * ------------------------------------------------------------------------- */
function icicle(x, y, len, ww = 4) {
  return `<path d="M ${P(x - ww, y)} L ${P(x + ww, y)} L ${P(x + (ww * 0.1), y + len)} Z" fill="url(#mr-iceC)" stroke="#2b6c94" stroke-width="1.5" stroke-linejoin="round"/>`;
}
function snowflakeEmblem(x, y, r, color, sw, op) {
  return snowflake(x, y, r, color, sw, op);
}
function tank(tx, ty, th) {
  const t = [];
  t.push(`<ellipse cx="${tx}" cy="${f(ty + th * 0.5)}" rx="30" ry="${f(th * 0.56)}" fill="url(#mr-cyanGlowSoft)" opacity="0.6"/>`);
  t.push(`<rect x="${tx - 11}" y="${ty}" width="22" height="${th}" rx="10" fill="url(#mr-tank)" stroke="#04101e" stroke-width="3.2"/>`);
  t.push(`<rect x="${tx - 12}" y="${ty - 4}" width="24" height="10" rx="4" fill="url(#mr-metalL)" stroke="#04101e" stroke-width="2.6"/>`);
  t.push(`<rect x="${tx - 12}" y="${ty + th - 6}" width="24" height="9" rx="4" fill="url(#mr-metalL)" stroke="#04101e" stroke-width="2.6"/>`);
  t.push(`<path d="M ${tx - 5} ${ty + 15} V ${ty + th - 12}" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity="0.7"/>`);
  t.push(`<path d="M ${tx + 4} ${f(ty + th * 0.42)} V ${ty + th - 14}" stroke="#0b3a60" stroke-width="2" stroke-linecap="round" opacity="0.35"/>`);
  t.push(`<circle cx="${tx + 2.5}" cy="${ty + th - 17}" r="2.3" fill="#e6fdff" opacity="0.92"/>`);
  t.push(`<circle cx="${tx - 2.5}" cy="${ty + th - 30}" r="1.7" fill="#e6fdff" opacity="0.7"/>`);
  t.push(`<path d="M ${tx - 13} ${ty - 3} Q ${tx - 8} ${ty - 13} ${tx} ${ty - 10} Q ${tx + 8} ${ty - 14} ${tx + 13} ${ty - 3} Q ${tx} ${ty + 2} ${tx - 13} ${ty - 3} Z" fill="url(#mr-snowLab)" stroke="#3d769e" stroke-width="2" stroke-linejoin="round"/>`);
  return t.join('');
}
function labMain() {
  const g = [];
  const ANT = 1546;
  // brilho ciano que escapa do laboratório
  g.push('<ellipse cx="1420" cy="500" rx="236" ry="150" fill="url(#mr-cyanGlowSoft)" opacity="0.75"/>');
  // antena (atrás do bunker) com luz vermelha
  g.push(`<path d="M ${ANT} 404 L ${ANT} 208" stroke="#04101e" stroke-width="8" stroke-linecap="round"/>`);
  g.push(`<path d="M ${ANT} 404 L ${ANT} 208" stroke="url(#mr-metalL)" stroke-width="4" stroke-linecap="round"/>`);
  g.push(`<path d="M ${ANT - 26} 240 L ${ANT + 26} 236 M ${ANT - 14} 266 L ${ANT + 16} 264 M ${ANT - 8} 290 L ${ANT + 12} 289" stroke="#04101e" stroke-width="6" stroke-linecap="round"/>`);
  g.push(`<path d="M ${ANT - 26} 240 L ${ANT + 26} 236 M ${ANT - 14} 266 L ${ANT + 16} 264" stroke="url(#mr-metalL)" stroke-width="2.8" stroke-linecap="round"/>`);
  g.push(`<circle cx="${ANT}" cy="200" r="46" fill="url(#mr-redGlow)"/>`);
  g.push(`<circle cx="${ANT}" cy="200" r="10.5" fill="url(#mr-signal)" stroke="#3a0810" stroke-width="2.6"/>`);
  g.push(`<circle cx="${ANT - 3.4}" cy="196.6" r="3" fill="#fff2f2" opacity="0.9"/>`);
  g.push(sparkle(ANT, 200, 18, '#ff9aa2', 0.45, 45));
  // tubulação saindo do gelo pela esquerda e entrando no bunker
  g.push(`<path d="M 1296 562 L 1296 486 Q 1296 468 1314 468 L 1352 468" fill="none" stroke="#04101e" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>`);
  g.push(`<path d="M 1296 562 L 1296 486 Q 1296 468 1314 468 L 1352 468" fill="none" stroke="url(#mr-pipe)" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`);
  g.push(`<rect x="1288" y="506" width="16" height="9" rx="3" fill="url(#mr-metalL)" stroke="#04101e" stroke-width="2.4"/>`);
  g.push(`<rect x="1330" y="460" width="9" height="16" rx="3" fill="url(#mr-metalL)" stroke="#04101e" stroke-width="2.4"/>`);
  g.push(icicle(1306, 474, 15, 3.4) + icicle(1322, 475, 10, 2.8));
  g.push(`<path d="M 1282 488 Q 1296 474 1312 478 Q 1322 470 1332 478 L 1332 492 Q 1310 486 1290 496 Z" fill="url(#mr-snowLab)" stroke="#3d769e" stroke-width="2.2" stroke-linejoin="round"/>`);
  // corpo do bunker
  g.push(`<rect x="1344" y="404" width="232" height="160" rx="14" fill="url(#mr-metal)" stroke="#04101e" stroke-width="4.5"/>`);
  g.push(`<path d="M 1350 424 H 1570" stroke="#04101e" stroke-width="2.4" opacity="0.55"/>`);
  g.push(`<path d="M 1350 552 H 1570" stroke="#04101e" stroke-width="2.4" opacity="0.5"/>`);
  for (const rx of [1357, 1468, 1565]) for (const ry of [414, 542]) g.push(`<circle cx="${rx}" cy="${ry}" r="2.6" fill="#9fc4e0" opacity="0.65"/>`);
  // faixa de identificação com floco
  g.push(`<rect x="1496" y="412" width="66" height="18" rx="5" fill="url(#mr-metalD)" stroke="#04101e" stroke-width="2.2"/>`);
  g.push(snowflake(1508, 421, 5.4, '#8fe6ff', 1.6, 0.95));
  g.push(`<path d="M 1520 421 H 1552" stroke="#8fe6ff" stroke-width="2" stroke-linecap="round" stroke-dasharray="4 5" opacity="0.7"/>`);
  // cúpula de vidro congelado (portal/bulbo)
  g.push(`<circle cx="1404" cy="462" r="54" fill="url(#mr-metalL)" stroke="#04101e" stroke-width="4.5"/>`);
  g.push(`<circle cx="1404" cy="462" r="47" fill="url(#mr-metalD)" stroke="#04101e" stroke-width="2.6"/>`);
  g.push(`<circle cx="1404" cy="462" r="44" fill="url(#mr-glass)" stroke="#04101e" stroke-width="3"/>`);
  g.push('<g clip-path="url(#mr-domeClip)">');
  g.push('<circle cx="1404" cy="462" r="40" fill="url(#mr-cyanGlow)" opacity="0.75"/>');
  g.push('<path d="M 1372 440 C 1384 420 1418 414 1436 428 C 1418 424 1392 432 1382 452 Z" fill="#ffffff" opacity="0.6"/>');
  g.push('<path d="M 1378 488 L 1394 470 L 1388 462 L 1412 444 L 1406 460 L 1436 480 M 1412 444 L 1424 416 M 1394 470 L 1430 476" fill="none" stroke="#e6fdff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>');
  g.push(snowflake(1404, 462, 26, '#f2feff', 5.2, 0.92));
  g.push('<circle cx="1404" cy="462" r="7" fill="#ffffff" opacity="0.9"/>');
  g.push('</g>');
  g.push(`<circle cx="1404" cy="462" r="44" fill="none" stroke="#d6f6ff" stroke-width="2" opacity="0.45"/>`);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.39;
    g.push(`<circle cx="${f(1404 + Math.cos(a) * 50.5)}" cy="${f(462 + Math.sin(a) * 50.5)}" r="3" fill="#d6eefc" stroke="#04101e" stroke-width="1.8"/>`);
  }
  g.push(icicle(1376, 512, 16, 3.6) + icicle(1398, 517, 22, 4) + icicle(1436, 512, 14, 3.2));
  // comporta com listras de alerta
  g.push(`<rect x="1488" y="474" width="70" height="84" rx="10" fill="url(#mr-metalL)" stroke="#04101e" stroke-width="4"/>`);
  g.push(`<rect x="1494" y="480" width="58" height="76" rx="6" fill="url(#mr-metalD)" stroke="#04101e" stroke-width="3"/>`);
  g.push('<g clip-path="url(#mr-hatchClip)">');
  for (let i = -2; i < 14; i++) {
    g.push(`<rect x="${f(1482 + i * 17)}" y="470" width="9" height="96" fill="url(#mr-hatchY)" transform="rotate(-32 1523 518)"/>`);
  }
  g.push(`<rect x="1494" y="480" width="58" height="76" fill="url(#mr-metalD)" opacity="0.12"/>`);
  g.push('</g>');
  g.push(`<rect x="1494" y="480" width="58" height="76" rx="6" fill="none" stroke="#04101e" stroke-width="3"/>`);
  g.push(`<path d="M 1512 518 H 1534" stroke="#04101e" stroke-width="5" stroke-linecap="round" opacity="0.8"/>`);
  g.push(`<circle cx="1523" cy="468" r="16" fill="url(#mr-redGlow)"/>`);
  g.push(`<circle cx="1523" cy="468" r="4.8" fill="url(#mr-signal)" stroke="#3a0810" stroke-width="2"/>`);
  // tanques criogênicos (2 à esquerda do bunker + 1 alto à direita)
  g.push(tank(1318, 488, 78));
  g.push(tank(1344, 506, 60));
  g.push(tank(1584, 470, 94));
  // neve acumulada no teto e na base do bunker
  g.push(`<path d="M 1334 410 C 1366 380 1420 368 1474 378 C 1518 366 1566 372 1590 394 L 1590 412 C 1562 398 1526 402 1492 410 C 1462 398 1424 400 1396 412 C 1372 406 1352 410 1334 410 Z" fill="url(#mr-snowLab)" stroke="#3d769e" stroke-width="3.2" stroke-linejoin="round"/>`);
  g.push(`<path d="M 1376 392 C 1410 382 1452 382 1486 390 M 1504 384 C 1532 382 1556 386 1574 394" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" opacity="0.8"/>`);
  g.push(icicle(1360, 412, 14, 3) + icicle(1470, 414, 12, 2.8) + icicle(1566, 416, 15, 3.2));
  g.push(`<path d="M 1272 566 Q 1292 538 1324 544 Q 1354 552 1382 560 Q 1444 546 1498 556 Q 1544 548 1590 558 L 1614 556 L 1614 590 L 1262 590 Z" fill="url(#mr-snowLab)" stroke="#3d769e" stroke-width="3.2" stroke-linejoin="round"/>`);
  g.push(`<path d="M 1296 558 Q 1326 548 1362 556 M 1474 562 Q 1526 552 1570 562" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round" opacity="0.8"/>`);
  return '<g id="mr-lab">' + g.join('\n') + '</g>';
}

/* Estruturas do laboratório na EXTENSÃO ultrawide (biodomo congelado + posto
 * avançado menor com antena vermelha, ligados por tubulação). */
function labExt() {
  const g = [];
  // ---- biodomo de vidro congelado (estufa/observatório soterrado) ----
  g.push('<ellipse cx="-1512" cy="506" rx="210" ry="140" fill="url(#mr-cyanGlowSoft)" opacity="0.7"/>');
  g.push(`<circle cx="-1512" cy="488" r="86" fill="url(#mr-metalD)" stroke="#04101e" stroke-width="4.5"/>`);
  g.push(`<circle cx="-1512" cy="488" r="80" fill="url(#mr-glass)" stroke="#04101e" stroke-width="3.2"/>`);
  g.push('<g clip-path="url(#mr-domeExtClip)">');
  g.push(`<circle cx="-1512" cy="488" r="70" fill="url(#mr-cyanGlow)" opacity="0.6"/>`);
  g.push(`<path d="M -1512 420 V 556 M -1570 456 Q -1512 486 -1454 456 M -1578 504 Q -1512 470 -1446 504 M -1556 436 Q -1512 472 -1468 436" fill="none" stroke="#bfe6fa" stroke-width="3.2" opacity="0.55"/>`);
  g.push(`<path d="M -1560 440 C -1540 420 -1508 414 -1484 424 C -1508 424 -1536 434 -1550 454 Z" fill="#ffffff" opacity="0.55"/>`);
  g.push(`<path d="M -1546 512 L -1528 494 L -1534 484 L -1512 470 L -1516 486 L -1482 506 M -1536 468 L -1502 444 L -1466 470" fill="none" stroke="#e8fdff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.75"/>`);
  g.push(snowflake(-1512, 490, 22, '#f2feff', 4.4, 0.85));
  g.push('</g>');
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.39;
    g.push(`<circle cx="${f(-1512 + Math.cos(a) * 83)}" cy="${f(488 + Math.sin(a) * 83)}" r="3.4" fill="#d6eefc" stroke="#04101e" stroke-width="1.8"/>`);
  }
  g.push(icicle(-1572, 520, 18, 4) + icicle(-1548, 540, 24, 4.4) + icicle(-1486, 546, 20, 4) + icicle(-1458, 530, 14, 3.4));
  g.push(`<path d="M -1600 500 C -1588 464 -1550 440 -1508 436 C -1466 440 -1436 464 -1424 500 C -1448 476 -1478 468 -1512 468 C -1546 468 -1576 476 -1600 500 Z" fill="url(#mr-snowLab)" stroke="#3d769e" stroke-width="3.2" stroke-linejoin="round"/>`);
  // tubulação entre o biodomo e o posto avançado
  const pipeY = 540;
  g.push(`<path d="M -1424 ${pipeY} H -1082" stroke="#04101e" stroke-width="18" stroke-linecap="round"/>`);
  g.push(`<path d="M -1424 ${pipeY} H -1082" stroke="url(#mr-pipe)" stroke-width="11" stroke-linecap="round"/>`);
  for (const jx of [-1360, -1280, -1200, -1120]) g.push(`<rect x="${jx - 6}" y="${pipeY - 11}" width="12" height="22" rx="4" fill="url(#mr-metalL)" stroke="#04101e" stroke-width="2.6"/>`);
  g.push(icicle(-1330, pipeY + 8, 16, 3.4) + icicle(-1244, pipeY + 8, 12, 3) + icicle(-1150, pipeY + 8, 18, 3.4));
  // ---- posto avançado (bunker menor) ----
  g.push('<ellipse cx="-960" cy="520" rx="150" ry="100" fill="url(#mr-cyanGlowSoft)" opacity="0.6"/>');
  g.push(`<path d="M -872 470 L -872 350" stroke="#04101e" stroke-width="7" stroke-linecap="round"/>`);
  g.push(`<path d="M -872 470 L -872 350" stroke="url(#mr-metalL)" stroke-width="3.4" stroke-linecap="round"/>`);
  g.push(`<path d="M -888 384 L -856 382 M -880 402 L -864 401" stroke="#04101e" stroke-width="5" stroke-linecap="round"/>`);
  g.push(`<circle cx="-872" cy="342" r="34" fill="url(#mr-redGlow)"/>`);
  g.push(`<circle cx="-872" cy="342" r="7.6" fill="url(#mr-signal)" stroke="#3a0810" stroke-width="2.2"/>`);
  g.push(`<circle cx="-869.6" cy="339.6" r="2.2" fill="#fff2f2" opacity="0.9"/>`);
  g.push(`<rect x="-1082" y="474" width="204" height="86" rx="12" fill="url(#mr-metal)" stroke="#04101e" stroke-width="4.2"/>`);
  g.push(`<path d="M -1076 490 H -884" stroke="#04101e" stroke-width="2.2" opacity="0.5"/>`);
  g.push(`<rect x="-1048" y="492" width="60" height="52" rx="7" fill="url(#mr-metalL)" stroke="#04101e" stroke-width="3.2"/>`);
  g.push(`<circle cx="-1018" cy="518" r="23" fill="url(#mr-glass)" stroke="#04101e" stroke-width="2.8"/>`);
  g.push(`<path d="M -1034 508 C -1026 498 -1008 496 -998 504 C -1010 503 -1026 508 -1030 520 Z" fill="#ffffff" opacity="0.55"/>`);
  g.push(snowflake(-1018, 518, 13, '#f2feff', 3, 0.85));
  g.push(`<rect x="-972" y="498" width="46" height="62" rx="6" fill="url(#mr-metalD)" stroke="#04101e" stroke-width="2.8"/>`);
  g.push(`<path d="M -966 508 H -932 M -966 524 H -932 M -966 540 H -932 M -966 556 H -932" stroke="#ffc23a" stroke-width="5" opacity="0.9"/>`);
  g.push(`<circle cx="-949" cy="492" r="11" fill="url(#mr-redGlow)"/><circle cx="-949" cy="492" r="3.6" fill="url(#mr-signal)" stroke="#3a0810" stroke-width="1.6"/>`);
  g.push(`<path d="M -1088 476 C -1062 454 -1026 446 -990 452 C -956 444 -910 448 -880 466 L -880 480 C -906 470 -940 472 -968 480 C -992 470 -1022 470 -1046 480 C -1066 474 -1078 478 -1088 476 Z" fill="url(#mr-snowLab)" stroke="#3d769e" stroke-width="3" stroke-linejoin="round"/>`);
  g.push(icicle(-1068, 480, 12, 2.8) + icicle(-934, 480, 12, 2.8));
  g.push(`<path d="M -1136 584 Q -1110 542 -1070 546 Q -1030 556 -990 560 Q -940 548 -896 558 Q -856 550 -824 560 Q -800 566 -786 582 Q -800 593 -830 594 L -1136 594 Z" fill="url(#mr-snowLab)" stroke="#3d769e" stroke-width="3.2" stroke-linejoin="round"/>`);
  g.push(`<path d="M -1090 558 Q -1050 546 -1010 556 M -920 562 Q -880 552 -844 562" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round" opacity="0.8"/>`);
  return '<g id="mr-lab-ext">' + g.join('\n') + '</g>';
}

/* Revenante em destaque + clarão ciano do canhão. */
function revenanteLayer(revBody) {
  const o = REV_POSE;
  const m = revMap(REV_MUZZLE.x, REV_MUZZLE.y);
  const d = revDirMap(REV_GUN_DIR.x, REV_GUN_DIR.y);
  const ang = (Math.atan2(d.y, d.x) * 180) / Math.PI;
  const g = [];
  // luz ciano do canhão na cena (atrás do personagem) e poça de luz no gelo
  g.push(`<ellipse cx="${f(m.x - 20)}" cy="${f(m.y)}" rx="230" ry="190" fill="url(#mr-cgGlow)" opacity="0.5"/>`);
  g.push(`<ellipse cx="${f(m.x - 110)}" cy="562" rx="210" ry="30" fill="url(#mr-lakeGlow)" opacity="0.85"/>`);
  // sombra no gelo
  g.push(`<ellipse cx="${f(o.cx - 6)}" cy="562" rx="168" ry="23" fill="#03101f" opacity="0.58"/>`);
  // personagem (arte oficial, espelhada, levemente inclinada e ampliada)
  g.push(`<g id="mr-revenante" transform="translate(${o.cx} ${o.cy}) rotate(${o.rot}) scale(${o.flip ? -o.s : o.s} ${o.s}) translate(-64 -64)">${revBody}</g>`);
  // nuvem de neve levantada nos pés
  g.push(`<ellipse cx="${f(o.cx - 122)}" cy="562" rx="34" ry="9" fill="#dff6ff" opacity="0.4"/>`);
  g.push(`<ellipse cx="${f(o.cx + 118)}" cy="563" rx="30" ry="8" fill="#dff6ff" opacity="0.35"/>`);
  // clarão / jato ciano saindo do cano
  g.push(`<g id="mr-cannon-fx" transform="translate(${f(m.x)} ${f(m.y)}) rotate(${f(ang)})">`);
  g.push(`<ellipse cx="10" cy="0" rx="70" ry="54" fill="url(#mr-cgFlare)" opacity="0.85"/>`);
  g.push(`<path d="M 0 -30 L 196 0 L 0 30 Z" fill="url(#mr-cgBeam)" opacity="0.55"/>`);
  g.push(`<path d="M 4 -17 L 142 0 L 4 17 Z" fill="url(#mr-cgJet)" opacity="0.9"/>`);
  g.push(`<path d="M 6 -6.5 L 92 0 L 6 6.5 Z" fill="#ffffff" opacity="0.92"/>`);
  g.push(`<ellipse cx="20" cy="0" rx="9" ry="27" fill="none" stroke="#c8f8ff" stroke-width="3.2" opacity="0.6"/>`);
  g.push(`<ellipse cx="38" cy="0" rx="7" ry="19" fill="none" stroke="#8ff2ff" stroke-width="2.4" opacity="0.45"/>`);
  g.push(`<ellipse cx="0" cy="0" rx="24" ry="22" fill="#ffffff" opacity="0.95"/>`);
  g.push(sparkle(0, 0, 44, '#e6feff', 0.85, 0));
  g.push(sparkle(0, 0, 28, '#ffffff', 0.95, 45));
  // faíscas / estilhaços de gelo iluminados ao longo do jato
  const R = rng(404);
  for (let i = 0; i < 20; i++) {
    const x = 16 + R() * 178, y = (R() - 0.5) * (18 + x * 0.38);
    const r = 1.6 + R() * 3.2;
    if (i % 3 === 0) g.push(sparkle(x, y, r * 2.4, i % 2 ? '#ffffff' : '#a8f6ff', 0.9, 20));
    else g.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${i % 2 ? '#e6feff' : '#8ff2ff'}" opacity="${(0.55 + R() * 0.4).toFixed(2)}"/>`);
  }
  g.push('</g>');
  // flocos de neve iluminados pelo clarão (mundo)
  for (const [dx, dy, r, op] of [[-36, 26, 9, 0.9], [-92, 62, 11, 0.8], [-140, 30, 7, 0.75], [-58, -34, 7, 0.7], [34, 54, 8, 0.75]]) {
    g.push(snowflake(m.x + dx, m.y + dy, r, '#e8fdff', 2.4, op));
  }
  return '<g id="mr-hero-fx">' + g.join('\n') + '</g>';
}

/* ---------------------------------------------------------------------------
 * CENA PRINCIPAL (0..1600 x 0..900) — usada igual em hero-scene e hero-wide.
 * ------------------------------------------------------------------------- */
function mainBody(revBody) {
  const g = [];
  // atmosfera / nebulosas frias
  g.push('<ellipse cx="1150" cy="440" rx="780" ry="330" fill="url(#mr-nebula)" opacity="0.75"/>');
  g.push('<ellipse cx="830" cy="290" rx="520" ry="240" fill="url(#mr-nebulaViolet)" opacity="0.65"/>');
  // lua de gelo
  g.push('<circle cx="1418" cy="96" r="132" fill="url(#mr-moonGlow)" opacity="0.7"/>');
  g.push('<circle cx="1418" cy="96" r="42" fill="url(#mr-moon)" stroke="#0b2a4c" stroke-width="2.6"/>');
  g.push('<ellipse cx="1432" cy="84" rx="9" ry="7" fill="#6fa2d0" opacity="0.35"/><ellipse cx="1404" cy="108" rx="11" ry="8" fill="#6fa2d0" opacity="0.3"/><ellipse cx="1426" cy="114" rx="5" ry="4" fill="#6fa2d0" opacity="0.3"/>');
  g.push('<path d="M 1390 84 C 1400 68 1424 62 1444 70 C 1426 70 1408 78 1398 94 Z" fill="#ffffff" opacity="0.65"/>');
  g.push(stars(240, 1600, 440, 120, 1234));
  // aurora boreal
  g.push(auroraBand({ x0: 240, x1: 1620, baseY: 168, amp: 46, thick: 128, freq: 0.9, phase: 0.4, grad: 'auA', rayGrad: 'rayTeal', seed: 11, rays: 16, rayLen: 150, op: 0.9 }));
  g.push(auroraBand({ x0: 430, x1: 1620, baseY: 92, amp: 34, thick: 84, freq: 1.15, phase: 2.1, grad: 'auB', rayGrad: 'rayCyan', seed: 23, rays: 12, rayLen: 118, op: 0.8, core: '#dff6ff' }));
  g.push(auroraBand({ x0: 180, x1: 1520, baseY: 258, amp: 38, thick: 90, freq: 0.8, phase: 4.0, grad: 'auC', rayGrad: 'rayViolet', seed: 37, rays: 12, rayLen: 128, op: 0.7, core: '#e6d6ff' }));
  // cordilheiras ao fundo
  const farPeaks = [[-70, 494, 86], [-10, 506, 88], [40, 502, 84], [62, 496, 82], [130, 486, 92], [225, 508, 84], [300, 505, 90], [410, 470, 100], [520, 435, 105], [610, 478, 80], [690, 420, 120], [785, 360, 140], [880, 430, 100], [975, 395, 115], [1060, 455, 90], [1150, 405, 120], [1240, 448, 95], [1335, 372, 135], [1435, 430, 105], [1530, 398, 110], [1610, 450, 95]].map(([x, y, w]) => ({ x, y, w }));
  g.push(mountainRange(farPeaks, HZ + 4, { fill: 'mtnFar', cap: 'snowCap', capW: 0.5, capH: 0.3 }));
  const midPeaks = [[60, 524, 96], [170, 514, 104], [290, 528, 96], [400, 516, 104], [520, 526, 100], [640, 505, 110], [760, 462, 135], [900, 500, 110], [1010, 468, 120], [1120, 505, 110], [1220, 478, 120], [1380, 485, 120], [1500, 470, 110]].map(([x, y, w]) => ({ x, y, w }));
  g.push(mountainRange(midPeaks, HZ + 6, { fill: 'mtnMid', cap: 'snowCap2', capW: 0.42, capH: 0.24, capOp: 0.86, capSw: 1.6 }));
  // paredões de geleira (esq. do Revenante e atrás do laboratório)
  g.push(glacierCliff(556, 566, 196, 252, 91, { facets: 5, fill: 'glacierA', sw: 4 }));
  g.push(glacierCliff(636, 568, 136, 152, 53, { facets: 4, fill: 'glacierB', sw: 3.4, opacity: 0.96, faceOp: 0.5, icicles: 4 }));
  g.push(glacierCliff(1306, 568, 304, 292, 67, { facets: 6, fill: 'glacierA', sw: 4 }));
  // lago congelado / plataforma de gelo
  g.push('<rect x="0" y="552" width="1600" height="348" fill="url(#mr-lake)"/>');
  // reflexos da aurora / laboratório no gelo
  g.push('<ellipse cx="1210" cy="602" rx="330" ry="46" fill="url(#mr-lakeGlow)" opacity="0.5"/>');
  g.push('<ellipse cx="860" cy="616" rx="250" ry="36" fill="url(#mr-lakeGlow)" opacity="0.34"/>');
  g.push('<ellipse cx="1390" cy="598" rx="260" ry="40" fill="url(#mr-lakeGlowViolet)" opacity="0.5"/>');
  g.push('<ellipse cx="770" cy="592" rx="230" ry="36" fill="url(#mr-lakeGlowViolet)" opacity="0.34"/>');
  // margem de neve no horizonte
  const shoreTop = [[-80, 562], [-40, 554], [0, 564], [8, 566], [30, 562], [90, 556], [170, 565], [250, 553], [330, 563], [400, 555], [470, 566], [560, 552], [640, 560], [720, 547], [800, 558], [900, 549], [1000, 558], [1110, 547], [1230, 558], [1340, 549], [1450, 560], [1540, 549], [1620, 558]];
  g.push(`<path d="${smooth(shoreTop)} L 1620 602 L 470 602 Z" fill="url(#mr-snowShore)" stroke="#3c769e" stroke-width="2.6" stroke-linejoin="round"/>`);
  g.push('<path d="M -40 566 Q 30 560 110 566 M 180 566 Q 250 560 300 566 M 560 566 Q 640 562 716 566 M 812 566 Q 900 560 996 566 M 1120 566 Q 1230 560 1336 566 M 1456 568 Q 1540 562 1600 568" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" opacity="0.7"/>');
  // rachaduras e placas de gelo no lago (perspectiva)
  g.push('<path d="M 980 704 L 902 672 L 858 694 L 792 660 M 980 704 L 1082 732 L 1152 708 L 1262 742 M 980 704 L 1012 782 L 958 842 M 980 704 L 884 762 L 822 824 M 1262 742 L 1330 786 L 1412 778 M 1250 650 L 1338 668 L 1470 644 M 1330 786 L 1308 860" fill="none" stroke="#bff3ff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.5"/>');
  g.push('<path d="M 902 672 L 930 656 M 1082 732 L 1110 754 M 884 762 L 860 768 M 1338 668 L 1360 690 M 1152 708 L 1176 690" fill="none" stroke="#e6fdff" stroke-width="1.8" stroke-linecap="round" opacity="0.42"/>');
  g.push('<path d="M 1100 612 Q 1280 600 1450 614 M 720 628 Q 860 616 1000 630 M 1230 676 Q 1360 688 1500 672" fill="none" stroke="#9fe6ff" stroke-width="2" stroke-linecap="round" opacity="0.22"/>');
  g.push('<path d="M 640 780 L 780 760 L 820 792 L 700 820 Z M 1200 800 L 1340 786 L 1392 820 L 1250 842 Z" fill="url(#mr-icePlate)" opacity="0.42" stroke="#3f86b2" stroke-width="2"/>');
  // laboratório congelado (lado direito)
  g.push(labMain());
  g.push('<ellipse cx="1420" cy="574" rx="176" ry="22" fill="url(#mr-lakeGlow)" opacity="0.8"/>');
  // plataforma de gelo do Revenante
  g.push('<ellipse cx="1110" cy="572" rx="246" ry="36" fill="url(#mr-icePlate)" stroke="#2a6c94" stroke-width="3.6"/>');
  g.push('<path d="M 904 566 Q 980 546 1110 542 Q 1240 546 1318 566 Q 1240 584 1110 586 Q 980 584 904 566 Z" fill="url(#mr-snowShore)" stroke="#3c769e" stroke-width="3"/>');
  g.push('<path d="M 940 566 Q 1010 556 1108 554 M 1180 558 Q 1250 562 1296 568" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round" opacity="0.75"/>');
  // pinheiros nevados
  g.push(pine(596, 570, 98, { seed: 1, sw: 3.4 }));
  g.push(pine(644, 574, 70, { seed: 2, sw: 3 }));
  g.push(pine(772, 570, 86, { seed: 3, sw: 3.2 }));
  g.push(pine(1288, 572, 84, { seed: 4, sw: 3.4 }));
  g.push(pine(1262, 576, 56, { seed: 5, sw: 3 }));
  g.push(pine(438, 570, 78, { seed: 6, sw: 3, opacity: 0.9 }));
  g.push(pine(484, 574, 56, { seed: 7, sw: 2.8, opacity: 0.9 }));
  g.push(pine(22, 572, 62, { seed: 12, sw: 2.9, opacity: 0.95 }));
  g.push(pine(-30, 576, 46, { seed: 13, sw: 2.7, opacity: 0.95 }));
  g.push(pine(72, 570, 74, { seed: 8, sw: 3, opacity: 0.95 }));
  g.push(pine(126, 574, 54, { seed: 9, sw: 2.8, opacity: 0.95 }));
  g.push(pine(304, 570, 66, { seed: 10, sw: 3, opacity: 0.95 }));
  g.push(pine(352, 574, 50, { seed: 11, sw: 2.8, opacity: 0.95 }));
  // cristais de gelo (esq. do Revenante e canto direito)
  g.push(crystalCluster(764, 714, [[-34, 112, 30, -0.12, 'B'], [30, 92, 26, 0.14, 'B'], [-8, 152, 38, 0.02, 'A', 0, true], [58, 64, 20, 0.2, 'A'], [-64, 70, 22, -0.2, 'A']], { glow: true, glowRx: 165, glowRy: 128, baseW: 70, sw: 3.6 }));
  g.push(crystalCluster(1528, 742, [[-28, 104, 28, -0.1, 'B'], [22, 128, 32, 0.08, 'A', 0, true], [50, 72, 20, 0.18, 'A'], [-54, 60, 18, -0.16, 'A']], { glow: true, glowRx: 140, glowRy: 118, baseW: 62, sw: 3.6 }));
  // manto de neve do primeiro plano (faixa inferior, baixo contraste)
  g.push(`<path d="${smooth([[-72, 870], [-30, 858], [40, 868], [90, 852], [190, 836], [290, 854], [370, 844], [430, 892], [520, 846], [640, 824], [760, 842], [880, 812], [1010, 834], [1140, 806], [1280, 830], [1400, 812], [1520, 838], [1620, 824]])} L 1620 910 L -72 910 Z" fill="url(#mr-driftC)" opacity="0.9"/>`);
  g.push(`<path d="${smooth([[-72, 886], [-20, 876], [50, 882], [110, 874], [230, 866], [340, 880], [430, 902], [560, 868], [700, 856], [840, 874], [980, 848], [1120, 866], [1280, 850], [1430, 872], [1560, 856], [1620, 864]])} L 1620 910 L -72 910 Z" fill="url(#mr-driftB)" opacity="0.86"/>`);
  g.push('<path d="M 610 852 Q 720 838 830 852 M 1030 842 Q 1140 828 1250 840 M 1390 852 Q 1470 840 1550 852" fill="none" stroke="#dff3fd" stroke-width="2.6" stroke-linecap="round" opacity="0.32"/>');
  // cristais pequenos e blocos de gelo discretos no rodapé
  g.push(`<g opacity="0.86">${crystalCluster(932, 852, [[-16, 34, 13, -0.1, 'B'], [10, 46, 15, 0.08, 'A'], [28, 28, 10, 0.16, 'A']], { baseW: 30, sw: 2.6 })}${crystalCluster(1396, 848, [[-14, 36, 13, -0.08, 'B'], [12, 48, 15, 0.1, 'A'], [-30, 24, 9, -0.14, 'A']], { baseW: 30, sw: 2.6 })}${crystalCluster(664, 836, [[-12, 30, 11, -0.1, 'B'], [12, 40, 13, 0.1, 'A']], { baseW: 26, sw: 2.4 })}</g>`);
  g.push(iceBlock(1236, 858, 26, -6, { opacity: 0.9 }) + iceBlock(586, 876, 22, 5, { opacity: 0.85 }));
  // névoa suave na transição esquerda -> cena
  g.push('<ellipse cx="620" cy="548" rx="260" ry="26" fill="#bff2ff" opacity="0.1"/>');
  // Revenante + canhão
  g.push(revenanteLayer(revBody));
  // nevasca: riscos de vento e flocos (na frente)
  const R = rng(909);
  const streaks = [];
  for (let i = 0; i < 17; i++) {
    const x = 600 + R() * 1010, y = 50 + R() * 690, len = 120 + R() * 210;
    const dx = -len * 0.97, dy = len * 0.26;
    const op = (0.07 + R() * 0.2).toFixed(2), sw = (1.5 + R() * 2.4).toFixed(1);
    streaks.push(`<path d="M ${P(x, y)} Q ${P(x + dx * 0.5, y + dy * 0.5 - 12)} ${P(x + dx, y + dy)}" fill="none" stroke="#dff6ff" stroke-width="${sw}" stroke-linecap="round" opacity="${op}"/>`);
  }
  g.push('<g id="mr-blizzard">' + streaks.join('') + '</g>');
  const flakes = ['#ffffff', '#dff6ff', '#bfeeff', '#e8fbff'];
  let dots = '<g>';
  for (let i = 0; i < 95; i++) {
    const x = 600 + R() * 1005, y = 24 + R() * 860, r = 0.9 + Math.pow(R(), 1.8) * 3.1;
    dots += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${flakes[Math.floor(R() * flakes.length)]}" opacity="${(0.22 + R() * 0.6).toFixed(2)}"/>`;
  }
  dots += '</g>';
  g.push(dots);
  const fl = [[612, 150, 10, 0.62], [756, 332, 7, 0.5], [838, 108, 12, 0.6], [902, 654, 9, 0.55], [688, 548, 8, 0.5], [1328, 124, 11, 0.6], [1216, 644, 8, 0.5], [1488, 306, 9, 0.5], [1466, 700, 10, 0.5], [690, 760, 7, 0.45], [560, 380, 9, 0.45]];
  for (const [x, y, r, op] of fl) g.push(snowflake(x, y, r, '#e8fbff', 2.4, op));
  return g.join('\n');
}

/* ---------------------------------------------------------------------------
 * EXTENSÃO ULTRAWIDE (-2600..0): continuação do bioma gelado. Tudo aqui é
 * desenhado sobre a base/lago globais e some suavemente em x=-70..0 (máscara).
 * ------------------------------------------------------------------------- */
function extBody() {
  const g = [];
  // nebulosas frias
  g.push('<ellipse cx="-2050" cy="420" rx="620" ry="280" fill="url(#mr-nebula)" opacity="0.7"/>');
  g.push('<ellipse cx="-1300" cy="290" rx="560" ry="250" fill="url(#mr-nebulaViolet)" opacity="0.62"/>');
  g.push('<ellipse cx="-560" cy="410" rx="520" ry="260" fill="url(#mr-nebula)" opacity="0.62"/>');
  g.push(stars(-2580, -30, 440, 150, 777));
  // aurora boreal (continuação)
  g.push(auroraBand({ x0: -2540, x1: -10, baseY: 172, amp: 46, thick: 132, freq: 1.15, phase: 1.3, grad: 'auA', rayGrad: 'rayTeal', seed: 111, rays: 28, rayLen: 152, op: 0.88 }));
  g.push(auroraBand({ x0: -2240, x1: -180, baseY: 94, amp: 34, thick: 86, freq: 1.35, phase: 3.4, grad: 'auB', rayGrad: 'rayCyan', seed: 123, rays: 20, rayLen: 120, op: 0.74, core: '#dff6ff' }));
  g.push(auroraBand({ x0: -2480, x1: -140, baseY: 264, amp: 36, thick: 92, freq: 0.95, phase: 0.7, grad: 'auC', rayGrad: 'rayViolet', seed: 137, rays: 20, rayLen: 126, op: 0.62, core: '#e6d6ff' }));
  // cordilheiras ao fundo
  const farPeaks = [[-2530, 502, 94], [-2430, 458, 108], [-2320, 482, 100], [-2210, 422, 124], [-2090, 462, 110], [-1980, 402, 130], [-1860, 446, 114], [-1750, 414, 120], [-1640, 458, 104], [-1530, 430, 120], [-1420, 470, 100], [-1320, 406, 130], [-1210, 448, 110], [-1100, 422, 120], [-990, 462, 104], [-890, 432, 118], [-790, 470, 100], [-690, 442, 114], [-590, 468, 100], [-490, 436, 118], [-390, 466, 100], [-290, 446, 112], [-190, 478, 96], [-90, 464, 104], [-20, 490, 88]].map(([x, y, w]) => ({ x, y, w }));
  g.push(mountainRange(farPeaks, HZ + 4, { fill: 'mtnFar', cap: 'snowCap', capW: 0.5, capH: 0.3 }));
  const midPeaks = [[-2280, 508, 120], [-2120, 490, 130], [-1930, 510, 120], [-1760, 482, 134], [-1580, 504, 124], [-1410, 486, 130], [-1230, 508, 120], [-1070, 494, 126], [-910, 510, 120], [-770, 492, 128], [-630, 512, 118], [-490, 498, 122], [-350, 514, 116], [-210, 502, 120], [-80, 516, 106]].map(([x, y, w]) => ({ x, y, w }));
  g.push(mountainRange(midPeaks, HZ + 6, { fill: 'mtnMid', cap: 'snowCap2', capW: 0.42, capH: 0.24, capOp: 0.86, capSw: 1.6 }));
  // paredões de geleira
  g.push(glacierCliff(-2500, 568, 250, 232, 201, { facets: 6, fill: 'glacierA', sw: 4 }));
  g.push(glacierCliff(-2080, 568, 276, 286, 203, { facets: 6, fill: 'glacierA', sw: 4 }));
  g.push(glacierCliff(-1800, 568, 150, 158, 205, { facets: 4, fill: 'glacierB', sw: 3.4, opacity: 0.96, faceOp: 0.5, icicles: 4 }));
  g.push(glacierCliff(-1500, 568, 190, 246, 207, { facets: 5, fill: 'glacierA', sw: 4 }));
  g.push(glacierCliff(-1180, 568, 160, 170, 209, { facets: 4, fill: 'glacierB', sw: 3.4, opacity: 0.96, faceOp: 0.5, icicles: 4 }));
  g.push(glacierCliff(-1030, 568, 220, 268, 211, { facets: 5, fill: 'glacierA', sw: 4 }));
  // reflexos no gelo
  g.push('<ellipse cx="-2020" cy="604" rx="340" ry="44" fill="url(#mr-lakeGlow)" opacity="0.42"/>');
  g.push('<ellipse cx="-1300" cy="598" rx="360" ry="44" fill="url(#mr-lakeGlowViolet)" opacity="0.46"/>');
  g.push('<ellipse cx="-680" cy="606" rx="340" ry="42" fill="url(#mr-lakeGlow)" opacity="0.46"/>');
  // margem de neve no horizonte
  const shore = [[-2620, 566], [-2500, 556], [-2380, 564], [-2260, 552], [-2140, 562], [-2020, 556], [-1900, 558], [-1780, 548], [-1660, 558], [-1540, 552], [-1420, 560], [-1300, 550], [-1180, 558], [-1060, 554], [-940, 560], [-820, 552], [-700, 562], [-600, 556], [-500, 560], [-380, 554], [-250, 562], [-120, 558], [-10, 562]];
  g.push(`<path d="${smooth(shore)} L -10 602 L -2620 602 Z" fill="url(#mr-snowShore)" stroke="#3c769e" stroke-width="2.6" stroke-linejoin="round"/>`);
  g.push('<path d="M -2480 566 Q -2380 560 -2290 566 M -2160 568 Q -2040 560 -1910 568 M -1810 562 Q -1700 554 -1590 562 M -1480 566 Q -1360 558 -1250 566 M -1140 566 Q -1010 558 -900 566 M -830 568 Q -720 560 -620 566 M -540 566 Q -430 558 -330 566 M -240 568 Q -140 562 -60 568" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" opacity="0.62"/>');
  // rachaduras e placas de gelo na extensão
  g.push('<path d="M -2280 694 L -2180 664 L -2100 690 L -2010 652 M -2280 694 L -2200 760 L -2110 800 M -1760 670 L -1660 650 L -1580 680 L -1470 660 M -1760 670 L -1700 730 L -1760 790 M -1320 700 L -1200 730 L -1120 708 L -1010 742 M -1320 700 L -1380 662 M -1120 708 L -1090 780 L -1150 840 M -760 690 L -650 664 L -560 692 L -440 672 M -760 690 L -680 746 L -600 736 L -520 780 M -340 660 L -250 684 L -170 668 M -250 684 L -210 742" fill="none" stroke="#bff3ff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.42"/>');
  g.push('<path d="M -1500 640 Q -1300 628 -1100 642 M -2360 650 Q -2180 638 -2000 652 M -900 632 Q -700 620 -500 636 M -560 720 Q -400 734 -240 718" fill="none" stroke="#9fe6ff" stroke-width="2" stroke-linecap="round" opacity="0.2"/>');
  g.push('<path d="M -2300 790 L -2140 770 L -2090 806 L -2250 830 Z M -1620 800 L -1470 786 L -1410 822 L -1560 842 Z M -1180 790 L -1040 776 L -990 812 L -1130 834 Z M -520 806 L -380 792 L -330 826 L -470 846 Z" fill="url(#mr-icePlate)" opacity="0.4" stroke="#3f86b2" stroke-width="2"/>');
  // laboratório congelado da extensão (biodomo + posto avançado), deslocado
  g.push('<g transform="translate(770 0)">' + labExt() + '</g>');
  // pinheiros nevados
  const pines = [[-2470, 572, 94], [-2410, 576, 66], [-2190, 574, 82], [-2136, 578, 58], [-1930, 572, 86], [-1880, 576, 60], [-1300, 572, 90], [-1252, 576, 62], [-1150, 570, 78], [-1112, 574, 56], [-450, 572, 76], [-414, 576, 54], [-80, 572, 72], [-38, 576, 52]];
  for (let i = 0; i < pines.length; i++) {
    const [px, py, ph] = pines[i];
    g.push(pine(px, py, ph, { seed: 300 + i, sw: i % 2 ? 2.8 : 3.2 }));
  }
  // cristais de gelo
  g.push(crystalCluster(-2420, 712, [[-30, 100, 28, -0.12, 'B'], [26, 120, 30, 0.1, 'A'], [-6, 142, 34, 0.02, 'A', 0, true], [52, 66, 20, 0.18, 'A']], { glow: true, glowRx: 140, glowRy: 112, baseW: 60, sw: 3.4 }));
  g.push(crystalCluster(-1980, 696, [[-34, 108, 30, -0.12, 'B'], [28, 88, 26, 0.14, 'B'], [-8, 146, 36, 0.02, 'A', 0, true], [56, 62, 20, 0.2, 'A'], [-62, 68, 22, -0.2, 'A']], { glow: true, glowRx: 160, glowRy: 124, baseW: 68, sw: 3.6 }));
  g.push(crystalCluster(-1460, 730, [[-28, 96, 26, -0.1, 'B'], [24, 122, 30, 0.1, 'A', 0, true], [50, 68, 20, 0.18, 'A']], { glow: true, glowRx: 136, glowRy: 112, baseW: 58, sw: 3.4 }));
  g.push(crystalCluster(-880, 688, [[-30, 104, 28, -0.12, 'B'], [26, 126, 30, 0.1, 'A', 0, true], [-6, 90, 24, 0.0, 'B'], [54, 70, 20, 0.18, 'A']], { glow: true, glowRx: 150, glowRy: 118, baseW: 62, sw: 3.4 }));
  // manto de neve do primeiro plano
  g.push(`<path d="${smooth([[-2620, 844], [-2480, 820], [-2340, 836], [-2200, 814], [-2060, 840], [-1900, 822], [-1740, 848], [-1580, 826], [-1420, 846], [-1260, 820], [-1100, 844], [-960, 826], [-800, 850], [-640, 832], [-480, 848], [-320, 830], [-160, 852], [-10, 838]])} L -10 910 L -2620 910 Z" fill="url(#mr-driftC)" opacity="0.9"/>`);
  g.push(`<path d="${smooth([[-2620, 884], [-2460, 862], [-2300, 872], [-2140, 856], [-1960, 876], [-1780, 860], [-1600, 878], [-1420, 862], [-1240, 880], [-1060, 862], [-880, 878], [-700, 864], [-520, 880], [-340, 866], [-160, 882], [-10, 872]])} L -10 910 L -2620 910 Z" fill="url(#mr-driftB)" opacity="0.82"/>`);
  g.push('<path d="M -2400 866 Q -2260 852 -2120 866 M -1900 868 Q -1780 854 -1660 866 M -1320 872 Q -1200 858 -1080 870 M -740 872 Q -640 858 -540 870 M -420 876 Q -330 864 -240 874" fill="none" stroke="#dff3fd" stroke-width="2.6" stroke-linecap="round" opacity="0.3"/>');
  // cristais pequenos e blocos de gelo no rodapé
  g.push(`<g opacity="0.84">${crystalCluster(-2200, 848, [[-14, 34, 13, -0.1, 'B'], [10, 46, 15, 0.08, 'A'], [28, 28, 10, 0.16, 'A']], { baseW: 30, sw: 2.6 })}${crystalCluster(-1620, 852, [[-12, 32, 12, -0.1, 'B'], [12, 44, 14, 0.1, 'A']], { baseW: 28, sw: 2.4 })}${crystalCluster(-1000, 846, [[-14, 36, 13, -0.08, 'B'], [12, 46, 15, 0.1, 'A'], [-30, 24, 9, -0.14, 'A']], { baseW: 30, sw: 2.6 })}${crystalCluster(-560, 850, [[-12, 32, 12, -0.1, 'B'], [12, 40, 13, 0.1, 'A']], { baseW: 26, sw: 2.4 })}</g>`);
  g.push(iceBlock(-2500, 860, 34, -6, { opacity: 0.92 }) + iceBlock(-2340, 832, 24, 5, { opacity: 0.9 }) + iceBlock(-2140, 866, 30, -4, { opacity: 0.9 }) + iceBlock(-1840, 826, 26, 6, { opacity: 0.9 }) + iceBlock(-1720, 862, 30, -5, { opacity: 0.92 }) + iceBlock(-1340, 838, 26, 5, { opacity: 0.9 }) + iceBlock(-1180, 866, 30, -4, { opacity: 0.9 }) + iceBlock(-860, 834, 26, 6, { opacity: 0.9 }) + iceBlock(-720, 862, 30, -5, { opacity: 0.92 }) + iceBlock(-180, 838, 24, 5, { opacity: 0.85 }));
  // pinheiros maiores no primeiro plano (profundidade)
  g.push(pine(-2300, 862, 150, { seed: 401, sw: 4.2, snowDust: true }));
  g.push(pine(-1420, 846, 122, { seed: 402, sw: 3.8, snowDust: true }));
  g.push(pine(-640, 858, 132, { seed: 403, sw: 4, snowDust: true }));
  // névoa de neve
  g.push('<ellipse cx="-2200" cy="560" rx="300" ry="26" fill="#bff2ff" opacity="0.09"/>');
  g.push('<ellipse cx="-1240" cy="566" rx="300" ry="26" fill="#bff2ff" opacity="0.1"/>');
  g.push('<ellipse cx="-520" cy="560" rx="260" ry="24" fill="#bff2ff" opacity="0.09"/>');
  // nevasca
  const R = rng(1909);
  const streaks = [];
  for (let i = 0; i < 38; i++) {
    const x = -2580 + R() * 2550, y = 40 + R() * 700, len = 110 + R() * 200;
    const dx = -len * 0.97, dy = len * 0.26;
    const op = (0.06 + R() * 0.18).toFixed(2), sw = (1.4 + R() * 2.2).toFixed(1);
    streaks.push(`<path d="M ${P(x, y)} Q ${P(x + dx * 0.5, y + dy * 0.5 - 12)} ${P(x + dx, y + dy)}" fill="none" stroke="#dff6ff" stroke-width="${sw}" stroke-linecap="round" opacity="${op}"/>`);
  }
  g.push('<g id="mr-blizzard-ext">' + streaks.join('') + '</g>');
  const flakes = ['#ffffff', '#dff6ff', '#bfeeff', '#e8fbff'];
  let dots = '<g>';
  for (let i = 0; i < 180; i++) {
    const x = -2580 + R() * 2560, y = 20 + R() * 870, r = 0.9 + Math.pow(R(), 1.8) * 2.9;
    dots += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${flakes[Math.floor(R() * flakes.length)]}" opacity="${(0.2 + R() * 0.55).toFixed(2)}"/>`;
  }
  dots += '</g>';
  g.push(dots);
  const fl = [[-2460, 160, 10, 0.55], [-2260, 360, 8, 0.5], [-2040, 120, 12, 0.58], [-1900, 640, 9, 0.5], [-1720, 300, 10, 0.52], [-1540, 560, 8, 0.48], [-1380, 180, 11, 0.55], [-1180, 420, 9, 0.5], [-1000, 240, 10, 0.5], [-860, 600, 8, 0.46], [-660, 380, 9, 0.46], [-420, 220, 10, 0.48], [-240, 500, 8, 0.42], [-140, 180, 9, 0.4]];
  for (const [x, y, r, op] of fl) g.push(snowflake(x, y, r, '#e8fbff', 2.4, op));
  return g.join('\n');
}

/* ---------------------------------------------------------------------------
 * MONTAGEM / VALIDAÇÃO / SAÍDA
 * ------------------------------------------------------------------------- */
function assemble(rev, wide) {
  const defs = buildDefs(rev.defs);
  const x0 = wide ? WIDE_X : 0, W = wide ? 4200 : 1600;
  const out = [];
  out.push(`<rect x="${x0}" y="0" width="${W}" height="900" fill="url(#mr-base)"/>`);
  out.push(`<rect x="${x0}" y="552" width="${W}" height="348" fill="url(#mr-lake)"/>`);
  if (wide) out.push(`<g id="mr-ext" mask="url(#mr-extMask)">\n${extBody()}\n</g>`);
  out.push(`<g id="mr-main">\n${mainBody(rev.body)}\n</g>`);
  if (wide) out.push('<rect x="-2600" y="0" width="2600" height="900" fill="url(#mr-fadeWide)"/>');
  out.push('<rect x="0" y="0" width="620" height="900" fill="url(#mr-fadeMain)"/>');
  const vb = wide ? `${WIDE_X} 0 4200 900` : '0 0 1600 900';
  const dims = wide ? 'width="4200" height="900"' : 'width="1600" height="900"';
  return `<svg xmlns="http://www.w3.org/2000/svg" ${dims} viewBox="${vb}">\n<defs>\n${defs}\n</defs>\n${out.join('\n')}\n</svg>\n`;
}

function validate(name, svg) {
  const errs = [];
  if (/<image\b|data:image|<script\b|<text\b|xlink:href|href="http/i.test(svg)) errs.push('contém tag/attr proibido');
  if (/undefined|NaN|Infinity/.test(svg)) errs.push('contém undefined/NaN/Infinity');
  const ids = [...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) errs.push('ids duplicados: ' + [...new Set(dup)].join(', '));
  const idSet = new Set(ids);
  const refs = [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
  const missing = [...new Set(refs.filter((r) => !idSet.has(r)))];
  if (missing.length) errs.push('url(#...) sem alvo: ' + missing.join(', '));
  const used = new Set(refs);
  const unused = ids.filter((id) => !used.has(id));
  console.log(`[${name}] ${(svg.length / 1024).toFixed(1)} KB | ids=${ids.length} | refs=${new Set(refs).size} | não usados=${unused.length ? unused.join(',') : 'nenhum'} | ${errs.length ? 'ERROS: ' + errs.join('; ') : 'OK'}`);
  return errs.length === 0;
}

/* ---------------------------------------------------------------------------
 * FAIXA DE NOTÍCIAS DO MENU (V2.0):
 *   band-revenante.svg — Revenante (220x260, fundo transparente)
 *   band-bg-v2.svg     — noite gelada do Laboratório Abandonado (1400x250)
 * ------------------------------------------------------------------------- */
function assembleBandRevenante(rev) {
  const halo = '<radialGradient id="br-halo" cx="50%" cy="50%" r="50%">' +
    '<stop offset="0" stop-color="#c8f6ff" stop-opacity="0.58"/>' +
    '<stop offset="0.48" stop-color="#5fd8ff" stop-opacity="0.24"/>' +
    '<stop offset="0.82" stop-color="#2f8fd0" stop-opacity="0.08"/>' +
    '<stop offset="1" stop-color="#2f8fd0" stop-opacity="0"/>' +
    '</radialGradient>';
  const p = [];
  p.push('<circle cx="110" cy="130" r="112" fill="url(#br-halo)"/>');
  p.push('<ellipse cx="110" cy="246" rx="80" ry="12" fill="#020a12" opacity="0.5"/>');
  p.push(`<g transform="translate(110 132) rotate(0) scale(2.25) translate(-64 -64)">\n${rev.body}\n</g>`);
  p.push(snowflake(26, 50, 12, '#e8fbff', 2.2, 0.8));
  p.push(snowflake(196, 70, 9, '#e8fbff', 2, 0.7));
  p.push(snowflake(184, 212, 7, '#bfeeff', 1.8, 0.6));
  p.push(sparkle(34, 204, 9, '#ffe9a8'));
  p.push(sparkle(190, 36, 7, '#bff4ff'));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="260" viewBox="0 0 220 260">\n<defs>\n${halo}${rev.defs}\n</defs>\n${p.join('\n')}\n</svg>\n`;
}

function assembleBandBg() {
  const R = rng(2027);
  const defs = `
  <linearGradient id="bb2-sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#02060f"/><stop offset="0.42" stop-color="#061a30"/><stop offset="0.76" stop-color="#0b2741"/><stop offset="1" stop-color="#071829"/>
  </linearGradient>
  <linearGradient id="bb2-aur1" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#39d6b4" stop-opacity="0"/><stop offset="0.45" stop-color="#4be6c4" stop-opacity="0.55"/><stop offset="1" stop-color="#63b8ff" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="bb2-aur2" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#6b8cff" stop-opacity="0"/><stop offset="0.5" stop-color="#7a6bff" stop-opacity="0.42"/><stop offset="1" stop-color="#4be6c4" stop-opacity="0"/>
  </linearGradient>
  <radialGradient id="bb2-glow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#6fe0ff" stop-opacity="0.42"/><stop offset="0.55" stop-color="#2f8fd0" stop-opacity="0.16"/><stop offset="1" stop-color="#2f8fd0" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="bb2-amber" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffcf70" stop-opacity="0.5"/><stop offset="0.55" stop-color="#ff9a2c" stop-opacity="0.18"/><stop offset="1" stop-color="#ff9a2c" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="bb2-portal" cx="50%" cy="45%" r="55%">
    <stop offset="0" stop-color="#ffffff"/><stop offset="0.42" stop-color="#8fe9ff"/><stop offset="0.82" stop-color="#2f86c8"/><stop offset="1" stop-color="#113a5c"/>
  </radialGradient>
  <linearGradient id="bb2-roof" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#eefbff"/><stop offset="1" stop-color="#9fd8f4"/>
  </linearGradient>
  <linearGradient id="bb2-lake" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0f3452"/><stop offset="1" stop-color="#05121f"/>
  </linearGradient>
  <linearGradient id="bb2-left" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#02060f" stop-opacity="0.88"/><stop offset="0.36" stop-color="#02060f" stop-opacity="0.42"/><stop offset="0.58" stop-color="#02060f" stop-opacity="0"/>
  </linearGradient>`;
  const p = [];
  p.push('<rect width="1400" height="250" fill="url(#bb2-sky)"/>');
  // estrelas
  for (let i = 0; i < 70; i++) {
    const x = R() * 1400, y = 4 + R() * 150, r = 0.7 + R() * 1.5;
    const col = R() < 0.5 ? '#dff6ff' : '#ffe9b8';
    p.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${col}" opacity="${(0.16 + R() * 0.42).toFixed(2)}"/>`);
  }
  // auroras
  p.push(`<path d="${smooth([[-40, 72], [220, 30], [500, 62], [800, 22], [1120, 56], [1440, 20]])}" fill="none" stroke="url(#bb2-aur1)" stroke-width="44" stroke-linecap="round" opacity="0.5"/>`);
  p.push(`<path d="${smooth([[140, 96], [420, 54], [720, 86], [1020, 48], [1300, 80], [1460, 56]])}" fill="none" stroke="url(#bb2-aur2)" stroke-width="26" stroke-linecap="round" opacity="0.42"/>`);
  p.push(`<path d="${smooth([[60, 58], [320, 24], [610, 48], [900, 18], [1200, 44], [1450, 16]])}" fill="none" stroke="#c8fff0" stroke-width="5" stroke-linecap="round" opacity="0.22"/>`);
  // brilhos atrás do laboratório / personagem
  p.push('<ellipse cx="1090" cy="150" rx="330" ry="150" fill="url(#bb2-glow)"/>');
  p.push('<ellipse cx="1270" cy="170" rx="190" ry="120" fill="url(#bb2-amber)" opacity="0.55"/>');
  // montanhas de gelo ao fundo
  p.push('<path d="M430 222 L520 150 L574 188 L646 112 L718 192 L790 138 L856 204 L916 168 L968 222 Z" fill="#0c2a44"/>');
  p.push('<path d="M646 112 L672 146 L656 142 L646 158 L632 142 L618 148 Z" fill="#c7ecff" opacity="0.82"/>');
  p.push('<path d="M790 138 L812 164 L798 162 L790 174 L778 160 L766 164 Z" fill="#bfe9ff" opacity="0.7"/>');
  p.push('<path d="M520 150 L538 170 L524 170 L520 178 L508 168 Z" fill="#bfe9ff" opacity="0.55"/>');
  p.push('<path d="M916 168 L932 184 L920 182 L916 190 L906 180 Z" fill="#bfe9ff" opacity="0.55"/>');
  p.push('<path d="M560 222 L640 190 L706 214 L770 196 L840 222 Z" fill="#0a2136" opacity="0.85"/>');
  // laboratório abandonado (silhueta aço + porta âmbar + portal de gelo)
  // bloco anexo
  p.push('<rect x="1018" y="162" width="86" height="76" rx="4" fill="#0c2135" stroke="#06111c" stroke-width="4"/>');
  p.push('<rect x="1032" y="176" width="16" height="22" rx="2" fill="#ffb23e" opacity="0.78"/>');
  p.push('<rect x="1062" y="176" width="16" height="22" rx="2" fill="#ffb23e" opacity="0.5"/>');
  // bloco principal
  p.push('<rect x="1088" y="124" width="222" height="114" rx="6" fill="#10283e" stroke="#06111c" stroke-width="4"/>');
  p.push('<rect x="1100" y="138" width="198" height="8" rx="4" fill="#1b405c"/>');
  // neve no telhado
  p.push('<path d="M1082 130 Q1100 114 1130 124 Q1152 112 1180 124 Q1206 112 1234 124 Q1262 114 1288 124 Q1312 116 1316 128 L1316 138 L1082 138 Z" fill="url(#bb2-roof)"/>');
  // portal redondo com floco de neve
  p.push('<circle cx="1150" cy="176" r="45" fill="#07131f"/>');
  p.push('<circle cx="1150" cy="176" r="41" fill="url(#bb2-portal)"/>');
  p.push(snowflake(1150, 176, 26, '#ffffff', 3.2, 0.92));
  p.push('<circle cx="1150" cy="176" r="47" fill="none" stroke="#2f7aa8" stroke-width="5" opacity="0.85"/>');
  // janelas e porta blindada
  p.push('<rect x="1218" y="150" width="18" height="26" rx="2" fill="#ffb23e" opacity="0.82"/>');
  p.push('<rect x="1244" y="150" width="18" height="26" rx="2" fill="#ffb23e" opacity="0.55"/>');
  p.push('<rect x="1278" y="182" width="58" height="56" rx="4" fill="#0a1a2a" stroke="#06111c" stroke-width="4"/>');
  for (let i = 0; i < 6; i++) p.push(`<path d="M${1282 + i * 10} 236 L${1296 + i * 10} 184 L${1304 + i * 10} 184 L${1290 + i * 10} 236 Z" fill="#ffb23e" opacity="0.72"/>`);
  p.push('<rect x="1278" y="182" width="58" height="56" rx="4" fill="none" stroke="#1d4a66" stroke-width="3"/>');
  // antena com luz vermelha
  p.push('<path d="M1342 124 V82" stroke="#163650" stroke-width="5" stroke-linecap="round"/>');
  p.push('<path d="M1322 102 H1362" stroke="#163650" stroke-width="4" stroke-linecap="round"/>');
  p.push('<circle cx="1342" cy="78" r="9" fill="#ff6a5a" opacity="0.28"/>');
  p.push('<circle cx="1342" cy="78" r="5" fill="#ff6a5a"/>');
  // chão congelado
  p.push('<rect x="0" y="216" width="1400" height="34" fill="url(#bb2-lake)"/>');
  p.push('<ellipse cx="1150" cy="228" rx="230" ry="10" fill="#6fe0ff" opacity="0.16"/>');
  p.push('<ellipse cx="760" cy="238" rx="160" ry="6" fill="#bfe9ff" opacity="0.08"/>');
  p.push('<path d="M960 236 H1010 M1330 232 H1372 M1100 242 H1140" stroke="#9fdcf4" stroke-width="3" stroke-linecap="round" opacity="0.24"/>');
  // neve caindo
  for (let i = 0; i < 60; i++) {
    const x = 560 + R() * 830, y = 10 + R() * 228, r = 1 + R() * 2.4;
    p.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${R() < 0.5 ? '#ffffff' : '#bfeeff'}" opacity="${(0.22 + R() * 0.5).toFixed(2)}"/>`);
  }
  p.push(snowflake(940, 120, 11, '#e8fbff', 2.2, 0.78));
  p.push(snowflake(1384, 150, 9, '#e8fbff', 2, 0.62));
  p.push(snowflake(1216, 44, 8, '#bfeeff', 1.8, 0.55));
  // escurecimento da esquerda para o texto ficar sempre legível
  p.push('<rect width="920" height="250" fill="url(#bb2-left)"/>');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="250" viewBox="0 0 1400 250">\n<defs>${defs}</defs>\n${p.join('\n')}\n</svg>\n`;
}

function main() {
  if (!fs.existsSync(REV_SRC)) throw new Error('Revenante não encontrado: ' + REV_SRC);
  const rev = loadRevenante('cR_');
  const scene = assemble(rev, false);
  const wide = assemble(rev, true);
  const bandRev = assembleBandRevenante(loadRevenante('brR_'));
  const bandBg = assembleBandBg();
  let ok = validate('hero-scene.svg', scene);
  ok = validate('hero-wide.svg', wide) && ok;
  ok = validate('band-revenante.svg', bandRev) && ok;
  ok = validate('band-bg-v2.svg', bandBg) && ok;
  if (!ok) process.exitCode = 1;
  if (process.argv.includes('--check')) return;
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'hero-scene.svg'), scene);
  fs.writeFileSync(path.join(DIR, 'hero-wide.svg'), wide);
  fs.writeFileSync(path.join(DIR, 'band-revenante.svg'), bandRev);
  fs.writeFileSync(path.join(DIR, 'band-bg-v2.svg'), bandBg);
  console.log('Gravados: hero-scene.svg, hero-wide.svg, band-revenante.svg, band-bg-v2.svg em ' + DIR);
}

if (require.main === module) main();
module.exports = { assemble, loadRevenante, validate };
