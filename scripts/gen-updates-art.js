#!/usr/bin/env node
/*
 * Gera os banners da tela "Novidades" (update log) em public/assets/updates/:
 *   - banner-<slug>.svg   um banner 1500x360 por versão do update-log do jogador
 *   - banner-generico.svg fallback para versões futuras ainda sem tema próprio
 *
 * Cada banner tem paleta, padrão de fundo e ilustração próprios, casados com
 * o tema da tela de log correspondente no cliente (UPDATE_THEMES em
 * src/client/07-interface.js). Os personagens são extraídos de
 * public/bots/arena/*.svg (mesmos contornos e cores do jogo).
 *
 * Uso: node scripts/gen-updates-art.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'updates');
const ARENA_DIR = path.join(ROOT, 'public', 'bots', 'arena');
const INK = '#080814';

// ---------------------------------------------------------------------------
// Temas (espelham UPDATE_THEMES do cliente)
// ---------------------------------------------------------------------------
const THEMES = [
  { ver: 'V1.1.0', slug: 'arena-ritmo', a: '#ffb347', a2: '#ff6b5e', bg1: '#1d0e12', bg2: '#30150f', pattern: 'rings' },
  { ver: 'V1.2.0', slug: 'fundacao', a: '#6ec8ff', a2: '#8b8cff', bg1: '#0a1430', bg2: '#15214c', pattern: 'grid' },
  { ver: 'V1.2.1', slug: 'tela-cheia', a: '#8fb4ff', a2: '#5ee6d0', bg1: '#0a1238', bg2: '#141d56', pattern: 'rays' },
  { ver: 'V1.2.2', slug: 'toque', a: '#5eead4', a2: '#38bdf8', bg1: '#071c26', bg2: '#0d2e3d', pattern: 'dots' },
  { ver: 'V1.2.3', slug: 'oito-direcoes', a: '#d8a5ff', a2: '#ff8fd0', bg1: '#190f36', bg2: '#291552', pattern: 'rays' },
  { ver: 'V1.2.4', slug: 'destaque', a: '#ff9ec4', a2: '#ffd36b', bg1: '#28102a', bg2: '#3a1638', pattern: 'dots' },
  { ver: 'V1.2.5', slug: 'aneis', a: '#ff905e', a2: '#ffd257', bg1: '#260d0e', bg2: '#371410', pattern: 'rings' },
  { ver: 'V1.3.0', slug: 'bots', a: '#7fd6ff', a2: '#a7b6ff', bg1: '#0b1630', bg2: '#152447', pattern: 'circuit' },
  { ver: 'V1.3.1', slug: 'relampago', a: '#ffe066', a2: '#6ec8ff', bg1: '#141228', bg2: '#1f1b40', pattern: 'rays' },
  { ver: 'V1.4.0', slug: 'herois', a: '#ffd166', a2: '#b388ff', bg1: '#1a1030', bg2: '#261748', pattern: 'stars' },
  { ver: 'V1.4.1', slug: 'refino', a: '#9fe6ff', a2: '#c4a7ff', bg1: '#0b1830', bg2: '#16214c', pattern: 'stars' },
  { ver: 'V1.4.2', slug: 'arraste', a: '#7ef0b2', a2: '#5ed0ff', bg1: '#08201e', bg2: '#0e322f', pattern: 'grid' },
  { ver: 'V1.4.2.5', slug: 'cantos', a: '#ffc857', a2: '#58d6c8', bg1: '#131428', bg2: '#1c203c', pattern: 'grid' },
  { ver: 'V1.4.2.6', slug: 'coroa', a: '#ffd257', a2: '#c18cff', bg1: '#1d1230', bg2: '#2b1946', pattern: 'stars' },
  { ver: 'V1.5.0', slug: 'nuke', a: '#ffd23f', a2: '#ff6252', bg1: '#1b1410', bg2: '#291b12', pattern: 'hazard' },
  { ver: 'V1.5.1', slug: 'quinas', a: '#7ef0c0', a2: '#6ec8ff', bg1: '#081f1e', bg2: '#0e3034', pattern: 'grid' },
  { ver: 'V1.5.1.1', slug: 'rotulos', a: '#9ad7ff', a2: '#ffd36b', bg1: '#0c1830', bg2: '#162448', pattern: 'dots' },
  { ver: 'V1.5.2', slug: 'queda-nuclear', a: '#ff9a3d', a2: '#ff5d4c', bg1: '#1d0f18', bg2: '#2e1519', pattern: 'hazard' },
  { ver: 'V1.5.2.2', slug: 'mira-firme', a: '#ff7a8a', a2: '#ffd257', bg1: '#1f0c18', bg2: '#301125', pattern: 'rings' },
  { ver: 'V1.5.2.3', slug: 'fim-de-jogo', a: '#b9a5ff', a2: '#ff9ad5', bg1: '#130f30', bg2: '#1f1849', pattern: 'stars' },
  { ver: 'V1.5.2.4', slug: 'tique', a: '#ffd166', a2: '#8fd0ff', bg1: '#10172a', bg2: '#1a233c', pattern: 'dots' },
  { ver: 'V1.5.3', slug: 'calibragem', a: '#ffa94d', a2: '#66e0ff', bg1: '#1b1220', bg2: '#281a2e', pattern: 'rings' },
  { ver: 'V1.6.0', slug: 'arena-voltaica', a: '#ffc857', a2: '#a77bff', bg1: '#0f0c2c', bg2: '#1b1346', pattern: 'rays' },
  { ver: 'V1.6.1', slug: 'tempo-limite', a: '#ffcf5c', a2: '#7f9cff', bg1: '#13122c', bg2: '#1f1c44', pattern: 'grid' },
  { ver: 'V1.7.0', slug: 'tempestade', a: '#ffe066', a2: '#8f8cff', bg1: '#0c1230', bg2: '#181642', pattern: 'rain' },
  { ver: 'V1.7.1', slug: 'flutuante', a: '#6ee7d8', a2: '#7fb2ff', bg1: '#081c28', bg2: '#0e2e42', pattern: 'waves' },
  { ver: 'V1.7.2', slug: 'descarga', a: '#ffd257', a2: '#ff6b7a', bg1: '#190f24', bg2: '#281330', pattern: 'rays' },
  { ver: 'V1.8.0', slug: 'campos-gramados', a: '#9ef0a8', a2: '#ff9ed6', bg1: '#0b2018', bg2: '#133222', pattern: 'garden' },
  { ver: 'V1.8.1', slug: 'leveza', a: '#a8f0d8', a2: '#9fd0ff', bg1: '#0a1c24', bg2: '#112e36', pattern: 'waves' },
  { ver: 'V1.9.0', slug: 'lancador', a: '#ffd257', a2: '#ff8a5c', bg1: '#141428', bg2: '#211b3f', pattern: 'target' },
  { ver: 'V1.9.1', slug: 'precisao', a: '#7fe6ff', a2: '#ffd166', bg1: '#11122e', bg2: '#1a1c4a', pattern: 'target' },
  { ver: 'V2.0', slug: 'revenante', a: '#7fe9ff', a2: '#ffb23e', bg1: '#081522', bg2: '#102c44', pattern: 'stars' },
  { ver: 'V2.1', slug: 'tiro-tatico', a: '#7fe6ff', a2: '#ffd166', bg1: '#071824', bg2: '#0f2b3a', pattern: 'target' },
  { ver: 'V2.1.1', slug: 'tiro-cinco', a: '#7fe6ff', a2: '#ffb454', bg1: '#071722', bg2: '#0e2a32', pattern: 'target' },
];
const FALLBACK = { ver: 'genérico', slug: 'generico', a: '#ffb02e', a2: '#a77bff', bg1: '#0f1026', bg2: '#1c1a44', pattern: 'stars' };

// ---------------------------------------------------------------------------
// Utilidades e personagens (mesma extração de scripts/gen-menu-art.js)
// ---------------------------------------------------------------------------
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function n(v) {
  return (Math.round(v * 10) / 10).toString();
}

const charSrcCache = new Map();
function loadChar(ch, lv) {
  const key = ch + '-' + lv;
  if (charSrcCache.has(key)) return charSrcCache.get(key);
  const raw = fs.readFileSync(path.join(ARENA_DIR, `${ch}-${lv}.svg`), 'utf8');
  const defsMatch = raw.match(/<defs>([\s\S]*?)<\/defs>/);
  const out = {
    defs: defsMatch ? defsMatch[1] : '',
    body: raw.replace(/^[\s\S]*?<defs>[\s\S]*?<\/defs>/, '').replace(/<\/svg>\s*$/, ''),
  };
  charSrcCache.set(key, out);
  return out;
}
function charGroup(ch, opts) {
  const o = opts || {};
  const lv = o.lv || 'medio';
  const src = loadChar(ch, lv);
  const prefix = o.prefix || ch + '_';
  const ids = [];
  const defs = src.defs.replace(/id="([^"]+)"/g, (m, id) => {
    ids.push(id);
    return `id="${prefix}${id}"`;
  });
  let body = src.body;
  for (const id of ids) body = body.split(`url(#${id})`).join(`url(#${prefix}${id})`);
  const s = o.s == null ? 1 : o.s;
  const cx = o.cx == null ? 64 : o.cx;
  const cy = o.cy == null ? 64 : o.cy;
  const rot = o.rot || 0;
  const flip = o.flip ? -1 : 1;
  return (
    `<g transform="translate(${cx} ${cy}) rotate(${rot}) scale(${flip * s} ${s}) translate(-64 -64)"${o.alpha != null ? ` opacity="${o.alpha}"` : ''}>` +
    `<defs>${defs}</defs>${body.trim()}</g>`
  );
}

function commonDefs() {
  return `
  <radialGradient id="g-bomb" cx="36%" cy="30%" r="76%">
    <stop offset="0" stop-color="#5b6788"/><stop offset="0.45" stop-color="#232b46"/><stop offset="1" stop-color="#070a18"/>
  </radialGradient>
  <radialGradient id="g-snowbomb" cx="36%" cy="30%" r="76%">
    <stop offset="0" stop-color="#ffffff"/><stop offset="0.55" stop-color="#d9f2ff"/><stop offset="0.86" stop-color="#9bd6fb"/><stop offset="1" stop-color="#5ea4df"/>
  </radialGradient>
  <linearGradient id="g-gold" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff3b0"/><stop offset="0.45" stop-color="#ffc23d"/><stop offset="1" stop-color="#f08a1a"/>
  </linearGradient>
  <linearGradient id="g-amber" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#ffe08a"/><stop offset="0.5" stop-color="#ffb02e"/><stop offset="1" stop-color="#f07a12"/>
  </linearGradient>
  <linearGradient id="g-ice" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#f2fdff"/><stop offset="0.5" stop-color="#9fe6ff"/><stop offset="1" stop-color="#3e9fe6"/>
  </linearGradient>
  <linearGradient id="g-violet" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#e6c8ff"/><stop offset="0.5" stop-color="#a77bff"/><stop offset="1" stop-color="#5b2bd0"/>
  </linearGradient>`;
}

// ---------------------------------------------------------------------------
// Primitivos de ilustração (estilo cartoon do jogo: contorno escuro + cor)
// ---------------------------------------------------------------------------
function sparkle(x, y, r, fill, opts) {
  const o = opts || {};
  const k = 0.2;
  const fillOp = o.opacity != null ? ` opacity="${o.opacity}"` : '';
  const stroke = o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.sw || 2}"` : '';
  return (
    `<path d="M${n(x)} ${n(y - r)} Q${n(x + r * k)} ${n(y - r * k)} ${n(x + r)} ${n(y)} Q${n(x + r * k)} ${n(y + r * k)} ${n(x)} ${n(y + r)} ` +
    `Q${n(x - r * k)} ${n(y + r * k)} ${n(x - r)} ${n(y)} Q${n(x - r * k)} ${n(y - r * k)} ${n(x)} ${n(y - r)} Z" fill="${fill}"${stroke}${fillOp}/>`
  );
}
function star5(x, y, r, o) {
  const p = Object.assign({ fill: 'url(#g-gold)', stroke: '#6b3a05', sw: Math.max(2.5, r * 0.16), inner: 0.46 }, o || {});
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * p.inner;
    pts.push(`${n(x + Math.cos(a) * rr)} ${n(y + Math.sin(a) * rr)}`);
  }
  return `<path d="M${pts.join(' L')} Z" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${p.sw}" stroke-linejoin="round"/>`;
}
function snowflake(x, y, r, color, sw, opacity) {
  let s = `<g transform="translate(${x} ${y})" stroke="${color}" stroke-width="${sw || 3}" stroke-linecap="round" fill="none"${opacity != null ? ` opacity="${opacity}"` : ''}>`;
  for (let i = 0; i < 6; i++) {
    s += `<g transform="rotate(${i * 60})"><path d="M0 0 V${n(-r)}"/><path d="M0 ${n(-r * 0.56)} L${n(r * 0.26)} ${n(-r * 0.78)} M0 ${n(-r * 0.56)} L${n(-r * 0.26)} ${n(-r * 0.78)}"/></g>`;
  }
  return s + '</g>';
}
function boltShape(x, y, w, h, fill, stroke, sw, rot) {
  const pts = [[0.56, 0], [0.12, 0.54], [0.42, 0.54], [0.28, 1], [0.88, 0.4], [0.56, 0.4], [0.8, 0]].map(([px, py]) => `${n(x + px * w)} ${n(y + py * h)}`).join(' L');
  const s = `<path d="M${pts} Z" fill="${fill}" stroke="${stroke || 'none'}" stroke-width="${sw || 0}" stroke-linejoin="round"/>`;
  return rot ? `<g transform="rotate(${rot} ${n(x + w / 2)} ${n(y + h / 2)})">${s}</g>` : s;
}
function bomb(x, y, r, o) {
  const p = Object.assign({ rot: 0, fuse: true, spark: true, shadow: true }, o || {});
  const g = [];
  if (p.shadow) g.push(`<ellipse cx="${x}" cy="${n(y + r * 0.96)}" rx="${n(r * 0.86)}" ry="${n(r * 0.24)}" fill="#050818" opacity="0.45"/>`);
  g.push(`<g transform="rotate(${p.rot} ${x} ${y})">`);
  if (p.fuse) {
    g.push(`<path d="M${n(x + r * 0.22)} ${n(y - r * 0.9)} C${n(x + r * 0.3)} ${n(y - r * 1.42)} ${n(x + r * 0.72)} ${n(y - r * 1.34)} ${n(x + r * 0.7)} ${n(y - r * 1.66)}" fill="none" stroke="#3a2008" stroke-width="${n(r * 0.2 + 2)}" stroke-linecap="round"/>`);
    g.push(`<path d="M${n(x + r * 0.22)} ${n(y - r * 0.9)} C${n(x + r * 0.3)} ${n(y - r * 1.42)} ${n(x + r * 0.72)} ${n(y - r * 1.34)} ${n(x + r * 0.7)} ${n(y - r * 1.66)}" fill="none" stroke="#ffcf5c" stroke-width="${n(Math.max(2.6, r * 0.13))}" stroke-linecap="round"/>`);
    if (p.spark) {
      const sx = x + r * 0.7;
      const sy = y - r * 1.72;
      g.push(`<circle cx="${n(sx)}" cy="${n(sy)}" r="${n(r * 0.36)}" fill="#ff8a1f" opacity="0.45"/>`);
      g.push(sparkle(sx, sy, r * 0.42, '#ffe27a', { stroke: '#ff8a1f', sw: Math.max(2, r * 0.09) }));
      g.push(sparkle(sx, sy, r * 0.2, '#ffffff'));
    }
  }
  g.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="url(#g-bomb)" stroke="#050812" stroke-width="${n(Math.max(3, r * 0.13))}"/>`);
  g.push(`<ellipse cx="${n(x - r * 0.36)}" cy="${n(y - r * 0.4)}" rx="${n(r * 0.26)}" ry="${n(r * 0.15)}" fill="#ffffff" opacity="0.28" transform="rotate(-32 ${n(x - r * 0.36)} ${n(y - r * 0.4)})"/>`);
  g.push(`<g transform="rotate(32 ${n(x + r * 0.28)} ${n(y - r * 0.84)})"><rect x="${n(x + r * 0.1)}" y="${n(y - r * 1.02)}" width="${n(r * 0.42)}" height="${n(r * 0.34)}" rx="${n(r * 0.1)}" fill="#3c465f" stroke="#050812" stroke-width="${n(Math.max(2.2, r * 0.1))}"/></g>`);
  g.push('</g>');
  return g.join('');
}
function snowBomb(x, y, r, o) {
  const p = Object.assign({ rot: 0 }, o || {});
  const g = [];
  g.push(`<ellipse cx="${x}" cy="${n(y + r * 0.98)}" rx="${n(r * 0.86)}" ry="${n(r * 0.24)}" fill="#050818" opacity="0.4"/>`);
  g.push(`<g transform="rotate(${p.rot} ${x} ${y})">`);
  g.push(`<path d="M${n(x + r * 0.2)} ${n(y - r * 0.9)} C${n(x + r * 0.3)} ${n(y - r * 1.36)} ${n(x + r * 0.7)} ${n(y - r * 1.3)} ${n(x + r * 0.68)} ${n(y - r * 1.58)}" fill="none" stroke="#3a2008" stroke-width="${n(r * 0.2 + 2)}" stroke-linecap="round"/>`);
  g.push(`<path d="M${n(x + r * 0.2)} ${n(y - r * 0.9)} C${n(x + r * 0.3)} ${n(y - r * 1.36)} ${n(x + r * 0.7)} ${n(y - r * 1.3)} ${n(x + r * 0.68)} ${n(y - r * 1.58)}" fill="none" stroke="#ffe0d0" stroke-width="${n(Math.max(2.4, r * 0.12))}" stroke-linecap="round"/>`);
  g.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="url(#g-snowbomb)" stroke="#1d4f86" stroke-width="${n(Math.max(3, r * 0.13))}"/>`);
  g.push(`<path d="M${n(x - r * 0.62)} ${n(y - r * 0.18)} Q${n(x - r * 0.46)} ${n(y - r * 0.66)} ${n(x - r * 0.02)} ${n(y - r * 0.72)}" fill="none" stroke="#ffffff" stroke-width="${n(Math.max(2.4, r * 0.14))}" stroke-linecap="round" opacity="0.85"/>`);
  g.push('</g>');
  return g.join('');
}

function gWrap(x, y, s, rot, body, opacity) {
  return `<g transform="translate(${n(x)} ${n(y)})${rot ? ` rotate(${rot})` : ''} scale(${s})"${opacity != null ? ` opacity="${opacity}"` : ''}>${body}</g>`;
}

function shapeNuke(x, y, r, t, rot, o) {
  const p = o || {};
  let tre = '';
  for (let i = 0; i < 3; i++) {
    const a0 = ((i * 120 - 90 - 28) * Math.PI) / 180;
    const a1 = ((i * 120 - 90 + 28) * Math.PI) / 180;
    const R = r * 0.4, ri = r * 0.14;
    const P = (a, rad) => `${n(Math.cos(a) * rad)} ${n(Math.sin(a) * rad)}`;
    tre += `<path d="M${P(a0, R)} A${n(R)} ${n(R)} 0 0 1 ${P(a1, R)} L${P(a1, ri)} A${n(ri)} ${n(ri)} 0 0 0 ${P(a0, ri)} Z" fill="${INK}"/>`;
  }
  const body = `
    <ellipse cx="0" cy="${n(r)}" rx="${n(r * 0.9)}" ry="${n(r * 0.24)}" fill="#000" opacity="${p.shadow === false ? 0 : 0.4}"/>
    <circle r="${r}" fill="url(#g-bomb)" stroke="${INK}" stroke-width="${n(Math.max(5, r * 0.1))}"/>
    <path d="M${n(-r * 0.6)} ${n(-r * 0.18)} Q${n(-r * 0.46)} ${n(-r * 0.64)} ${n(-r * 0.05)} ${n(-r * 0.7)}" fill="none" stroke="#fff" stroke-width="${n(Math.max(4, r * 0.09))}" stroke-linecap="round" opacity="0.3"/>
    <rect x="${n(-r * 0.2)}" y="${n(-r * 1.06)}" width="${n(r * 0.46)}" height="${n(r * 0.34)}" rx="${n(r * 0.1)}" fill="#4a5674" stroke="${INK}" stroke-width="${n(Math.max(4, r * 0.09))}" transform="rotate(26 ${n(r * 0.2)} ${n(-r * 0.9)})"/>
    <circle r="${n(r * 0.56)}" fill="${t.a}" stroke="${INK}" stroke-width="${n(Math.max(4, r * 0.085))}"/>
    <g transform="rotate(${p.symRot || 0})">${tre}<circle r="${n(r * 0.08)}" fill="${INK}"/></g>`;
  return gWrap(x, y, 1, rot || 0, body);
}

function shapeShield(x, y, s, c, rot) {
  const body = `
    <path d="M0 -46 L40 -30 V2 Q40 32 0 48 Q-40 32 -40 2 V-30 Z" fill="${c}" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>
    <path d="M0 -36 L31 -24 V1 Q31 25 0 38 Q-31 25 -31 1 V-24 Z" fill="#fff" opacity="0.16"/>
    <path d="M0 -46 L-40 -30 V2 Q-40 32 0 48" fill="none" stroke="#fff" stroke-width="3" opacity="0.3"/>
    <path d="M-13 1 L-3 12 L15 -9" fill="none" stroke="#081420" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeCrown(x, y, s, c, c2, rot) {
  const body = `
    <path d="M-44 22 L-52 -24 L-22 -4 L0 -38 L22 -4 L52 -24 L44 22 Z" fill="${c}" stroke="#2a1602" stroke-width="7" stroke-linejoin="round"/>
    <path d="M-44 22 H44 V34 Q44 40 38 40 H-38 Q-44 40 -44 34 Z" fill="${c2 || c}" stroke="#2a1602" stroke-width="7" stroke-linejoin="round"/>
    <path d="M-36 14 L-40 -10 L-20 5 L0 -22 L20 5 L40 -10 L36 14 Z" fill="#fff" opacity="0.24"/>
    <circle cx="-44" cy="-26" r="6" fill="${c}" stroke="#2a1602" stroke-width="4"/>
    <circle cx="0" cy="-42" r="7" fill="#fff3b0" stroke="#2a1602" stroke-width="4"/>
    <circle cx="44" cy="-26" r="6" fill="${c}" stroke="#2a1602" stroke-width="4"/>
    <circle cx="-20" cy="31" r="4.5" fill="#ff5d6c" stroke="#2a1602" stroke-width="2.5"/>
    <circle cx="0" cy="31" r="5" fill="#6ac8ff" stroke="#2a1602" stroke-width="2.5"/>
    <circle cx="20" cy="31" r="4.5" fill="#58e39a" stroke="#2a1602" stroke-width="2.5"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeJoystick(x, y, s, a, rot) {
  const body = `
    <ellipse cx="0" cy="46" rx="64" ry="20" fill="#060814" opacity="0.45"/>
    <ellipse cx="0" cy="34" rx="54" ry="24" fill="#161c3c" stroke="${INK}" stroke-width="7"/>
    <ellipse cx="0" cy="27" rx="54" ry="24" fill="#2a3466" stroke="${INK}" stroke-width="7"/>
    <ellipse cx="0" cy="25" rx="34" ry="14" fill="#3b4a8c" opacity="0.55"/>
    <rect x="-9" y="-38" width="18" height="60" rx="9" fill="#c9d4ff" stroke="${INK}" stroke-width="7"/>
    <circle cx="0" cy="-48" r="30" fill="${a}" stroke="${INK}" stroke-width="7"/>
    <ellipse cx="-10" cy="-59" rx="10" ry="6" fill="#fff" opacity="0.55" transform="rotate(-28 -10 -59)"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeCard(x, y, w, h, c, o) {
  const p = o || {};
  const body = `
    <rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="14" fill="#141a3a" stroke="${INK}" stroke-width="6"/>
    <rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="14" fill="none" stroke="${c}" stroke-width="3" opacity="0.9"/>
    <circle cx="0" cy="${n(-h * 0.16)}" r="${n(w * 0.22)}" fill="${c}" stroke="${INK}" stroke-width="4"/>
    <rect x="${n(-w * 0.3)}" y="${n(h * 0.14)}" width="${n(w * 0.6)}" height="7" rx="3.5" fill="#e9edff" opacity="0.8"/>
    <rect x="${n(-w * 0.2)}" y="${n(h * 0.28)}" width="${n(w * 0.4)}" height="5" rx="2.5" fill="#9aa4c9" opacity="0.7"/>`;
  return gWrap(x, y, 1, p.rot || 0, body);
}
function shapeClock(x, y, r, c, rot) {
  let ticks = '';
  for (let i = 0; i < 12; i++) {
    const a = (i * 30 * Math.PI) / 180;
    const r1 = r * 0.78, r2 = i % 3 === 0 ? r * 0.6 : r * 0.69;
    ticks += `<line x1="${n(Math.sin(a) * r1)}" y1="${n(-Math.cos(a) * r1)}" x2="${n(Math.sin(a) * r2)}" y2="${n(-Math.cos(a) * r2)}" stroke="${i % 3 === 0 ? c : '#c7d0f0'}" stroke-width="${n(Math.max(3, r * 0.075))}" stroke-linecap="round" opacity="${i % 3 === 0 ? 1 : 0.6}"/>`;
  }
  const body = `
    <circle r="${n(r + 7)}" fill="${c}" opacity="0.2"/>
    <circle r="${r}" fill="#10152e" stroke="${INK}" stroke-width="${n(Math.max(6, r * 0.09))}"/>
    <circle r="${n(r - 2)}" fill="none" stroke="${c}" stroke-width="${n(Math.max(4, r * 0.06))}" opacity="0.9"/>
    ${ticks}
    <line x1="0" y1="0" x2="0" y2="${n(-r * 0.5)}" stroke="#fff" stroke-width="${n(Math.max(4, r * 0.08))}" stroke-linecap="round"/>
    <line x1="0" y1="0" x2="${n(r * 0.36)}" y2="${n(r * 0.12)}" stroke="${c}" stroke-width="${n(Math.max(4, r * 0.08))}" stroke-linecap="round"/>
    <circle r="${n(Math.max(5, r * 0.09))}" fill="${c}" stroke="${INK}" stroke-width="3"/>`;
  return gWrap(x, y, 1, rot || 0, body);
}
function shapeRings(x, y, s, t, rot) {
  const levels = [[236, '#ff5d4c', 6, '14 10'], [178, t.a, 6.5, ''], [122, t.a2, 7, ''], [74, t.a, 7, '']];
  let out = '';
  levels.forEach(([sz, col, sw, dash], i) => {
    out += `<rect x="${-sz / 2}" y="${-sz / 2}" width="${sz}" height="${sz}" rx="${20 + i * 6}" fill="none" stroke="${col}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''} opacity="${i === 0 ? 0.95 : 0.9 - i * 0.08}"/>`;
  });
  out += '<rect x="-37" y="-37" width="74" height="74" rx="14" fill="' + t.a + '" opacity="0.16"/>';
  for (let gx = -1; gx <= 1; gx++) {
    for (let gy = -1; gy <= 1; gy++) {
      out += `<rect x="${gx * 18 - 6}" y="${gy * 18 - 6}" width="12" height="12" rx="3" fill="${gx === 0 && gy === 0 ? t.a2 : t.a}" opacity="${gx === 0 && gy === 0 ? 0.95 : 0.55}"/>`;
    }
  }
  return gWrap(x, y, s, rot == null ? -6 : rot, out);
}
function shapeTarget(x, y, r, t, o) {
  const p = o || {};
  const c1 = '#ff5d4c', c2 = '#fff6e8';
  const body = `
    <circle r="${r}" fill="${c2}" stroke="${INK}" stroke-width="6"/>
    <circle r="${n(r * 0.76)}" fill="${c1}" stroke="${INK}" stroke-width="4"/>
    <circle r="${n(r * 0.52)}" fill="${c2}" stroke="${INK}" stroke-width="4"/>
    <circle r="${n(r * 0.3)}" fill="${c1}" stroke="${INK}" stroke-width="4"/>
    <circle r="${n(r * 0.11)}" fill="${t.a}" stroke="${INK}" stroke-width="3"/>`;
  return gWrap(x, y, p.sy || 1, p.rot || 0, body);
}
function shapePhone(x, y, s, c, rot) {
  const body = `
    <rect x="-38" y="-66" width="76" height="132" rx="16" fill="#10152e" stroke="${INK}" stroke-width="7"/>
    <rect x="-29" y="-54" width="58" height="108" rx="9" fill="${c}" opacity="0.18"/>
    <rect x="-29" y="-54" width="58" height="108" rx="9" fill="none" stroke="${c}" stroke-width="3.5"/>
    <rect x="-12" y="-60" width="24" height="7" rx="3.5" fill="${INK}"/>
    <circle cx="0" cy="47" r="5" fill="${c}"/>
    <rect x="-19" y="-36" width="16" height="16" rx="5" fill="${c}" opacity="0.9"/>
    <rect x="3" y="-36" width="16" height="16" rx="5" fill="${c}" opacity="0.45"/>
    <rect x="-19" y="-14" width="16" height="16" rx="5" fill="${c}" opacity="0.45"/>
    <rect x="3" y="-14" width="16" height="16" rx="5" fill="${c}" opacity="0.9"/>
    <rect x="-19" y="8" width="38" height="9" rx="4.5" fill="${c}" opacity="0.5"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeButterfly(x, y, s, c1, c2, rot) {
  const body = `
    <path d="M-4 0 C-34 -38 -58 -22 -48 2 C-58 22 -32 38 -4 8 Z" fill="${c1}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    <path d="M4 0 C34 -38 58 -22 48 2 C58 22 32 38 4 8 Z" fill="${c1}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    <path d="M-6 8 C-26 20 -30 36 -12 34 C-8 30 -6 20 -6 8 Z" fill="${c2}" stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"/>
    <path d="M6 8 C26 20 30 36 12 34 C8 30 6 20 6 8 Z" fill="${c2}" stroke="${INK}" stroke-width="4.5" stroke-linejoin="round"/>
    <ellipse cx="0" cy="6" rx="5" ry="18" fill="#14172e" stroke="${INK}" stroke-width="4"/>
    <path d="M-2 -10 Q-10 -26 -18 -28 M2 -10 Q10 -26 18 -28" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>
    <circle cx="-26" cy="-8" r="6" fill="${c2}" opacity="0.85"/><circle cx="26" cy="-8" r="6" fill="${c2}" opacity="0.85"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeFlower(x, y, s, c, c2) {
  let petals = '';
  for (let i = 0; i < 6; i++) petals += `<ellipse cx="0" cy="-22" rx="12" ry="20" fill="${c}" stroke="${INK}" stroke-width="4" transform="rotate(${i * 60})"/>`;
  return gWrap(x, y, s, 0, `${petals}<circle r="14" fill="${c2}" stroke="${INK}" stroke-width="4"/><circle cx="-4" cy="-4" r="4" fill="#fff" opacity="0.6"/>`);
}
function shapeWindmill(x, y, s) {
  let blades = '';
  for (let i = 0; i < 4; i++) {
    blades += `<g transform="rotate(${i * 90})"><path d="M0 -7 L14 -12 L54 -4 L56 6 L12 6 Z" fill="#f2ead8" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/></g>`;
  }
  const body = `
    <path d="M-22 68 L-13 -4 H13 L22 68 Z" fill="#d9c7a8" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M-15 12 H15 M-18 34 H18 M-21 54 H21" stroke="#9a8564" stroke-width="4" opacity="0.6"/>
    <rect x="-8" y="42" width="16" height="26" rx="6" fill="#5a3a22" stroke="${INK}" stroke-width="4"/>
    <g transform="translate(0 -4)">${blades}<circle r="12" fill="#ffcf5c" stroke="${INK}" stroke-width="5"/></g>`;
  return gWrap(x, y, s, 0, body);
}
function shapeFeather(x, y, s, c, c2, rot) {
  const body = `
    <path d="M-70 52 C-40 20 -6 -20 44 -52 C60 -62 74 -54 72 -36 C66 4 30 36 -20 54 C-40 62 -58 60 -70 52 Z" fill="${c}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M-64 48 C-20 10 26 -24 66 -42" fill="none" stroke="${c2}" stroke-width="5" stroke-linecap="round"/>
    <path d="M-30 22 L-34 -2 M-6 2 L0 -24 M20 -16 L26 -40 M-44 38 L-58 32" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" opacity="0.4"/>
    <path d="M-70 52 L-88 68" fill="none" stroke="${c2}" stroke-width="6" stroke-linecap="round"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeGem(x, y, s, c, c2, rot) {
  const body = `
    <path d="M0 -58 L46 -14 L0 58 L-46 -14 Z" fill="${c}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M0 -58 L46 -14 L0 -14 Z" fill="#fff" opacity="0.34"/>
    <path d="M0 -14 L0 58 L-46 -14 Z" fill="${c2}" opacity="0.45"/>
    <path d="M-46 -14 H46 M0 -58 V58" fill="none" stroke="${INK}" stroke-width="3.5" opacity="0.45"/>
    <path d="M0 -58 L46 -14 L0 58 L-46 -14 Z" fill="none" stroke="#fff" stroke-width="2.5" opacity="0.4"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeRobot(x, y, s, c, rot) {
  const body = `
    <line x1="0" y1="-40" x2="0" y2="-58" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>
    <circle cx="0" cy="-64" r="10" fill="${c}" stroke="${INK}" stroke-width="5"/>
    <rect x="-42" y="-40" width="84" height="74" rx="20" fill="#1c2446" stroke="${INK}" stroke-width="7"/>
    <rect x="-32" y="-26" width="64" height="30" rx="12" fill="${c}" opacity="0.92" stroke="${INK}" stroke-width="5"/>
    <circle cx="-15" cy="-11" r="7" fill="#0b1024"/><circle cx="15" cy="-11" r="7" fill="#0b1024"/>
    <circle cx="-13" cy="-13" r="2.5" fill="#fff"/><circle cx="17" cy="-13" r="2.5" fill="#fff"/>
    <rect x="-20" y="12" width="40" height="10" rx="5" fill="#0b1024" stroke="${INK}" stroke-width="3"/>
    <rect x="-46" y="-2" width="10" height="20" rx="4" fill="${c}" opacity="0.7"/>
    <rect x="36" y="-2" width="10" height="20" rx="4" fill="${c}" opacity="0.7"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeSpeaker(x, y, s, c, muted, rot) {
  const body = `
    <path d="M-40 -14 H-18 L10 -36 V36 L-18 14 H-40 Z" fill="#1c2446" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M-34 -8 H-18 L4 -24 V24 L-18 8 H-34 Z" fill="${c}" opacity="0.4"/>
    ${muted
      ? `<path d="M24 -14 L48 12 M48 -14 L24 12" fill="none" stroke="${c}" stroke-width="8" stroke-linecap="round"/>`
      : `<path d="M22 -16 Q34 0 22 16 M34 -26 Q54 0 34 26" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round"/>`}`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeSliders(x, y, s, c, c2, rot) {
  const rows = [[-24, 0.62, c], [0, 0.3, c2], [24, 0.78, c]];
  let r = '';
  rows.forEach(([yy, k, col]) => {
    r += `<line x1="-36" y1="${yy}" x2="36" y2="${yy}" stroke="#3a4676" stroke-width="6" stroke-linecap="round"/><line x1="-36" y1="${yy}" x2="${n(-36 + 72 * k)}" y2="${yy}" stroke="${col}" stroke-width="6" stroke-linecap="round"/><circle cx="${n(-36 + 72 * k)}" cy="${yy}" r="9" fill="${col}" stroke="${INK}" stroke-width="4"/>`;
  });
  return gWrap(x, y, s, rot || 0, `<rect x="-48" y="-44" width="96" height="88" rx="18" fill="#131a38" stroke="${INK}" stroke-width="6"/>${r}`);
}
function shapeChain(x, y, s, c, rot) {
  const body = `
    <rect x="-46" y="-15" width="60" height="30" rx="15" fill="none" stroke="${INK}" stroke-width="17" transform="rotate(-32)"/>
    <rect x="-46" y="-15" width="60" height="30" rx="15" fill="none" stroke="${c}" stroke-width="9" transform="rotate(-32)"/>
    <rect x="-14" y="-15" width="60" height="30" rx="15" fill="none" stroke="${INK}" stroke-width="17" transform="rotate(32)"/>
    <rect x="-14" y="-15" width="60" height="30" rx="15" fill="none" stroke="${c}" stroke-width="9" transform="rotate(32)"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeNote(x, y, s, c, rot) {
  const body = `
    <path d="M-18 22 V-34 L30 -46 V10" fill="none" stroke="${INK}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M-18 22 V-34 L30 -46 V10" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    <ellipse cx="-32" cy="26" rx="17" ry="13" fill="${c}" stroke="${INK}" stroke-width="6" transform="rotate(-18 -32 26)"/>
    <ellipse cx="16" cy="14" rx="17" ry="13" fill="${c}" stroke="${INK}" stroke-width="6" transform="rotate(-18 16 14)"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeTopHat(x, y, s, c, c2, rot) {
  const body = `
    <ellipse cx="0" cy="34" rx="56" ry="13" fill="${c}" stroke="${INK}" stroke-width="6"/>
    <path d="M-34 32 V-34 Q-34 -44 -22 -44 H22 Q34 -44 34 -34 V32 Z" fill="${c}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M-34 12 H34 V26 H-34 Z" fill="${c2}" stroke="${INK}" stroke-width="4"/>
    <path d="M-20 -34 V-8" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity="0.4"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeReticle(x, y, r, c, c2, rot) {
  const body = `
    <circle r="${r}" fill="none" stroke="${INK}" stroke-width="12" opacity="0.5"/>
    <circle r="${r}" fill="none" stroke="${c}" stroke-width="6"/>
    <circle r="${n(r * 0.62)}" fill="none" stroke="${c2}" stroke-width="4" stroke-dasharray="10 10" opacity="0.9"/>
    <path d="M${n(-r * 1.25)} 0 H${n(-r * 0.72)} M${n(r * 0.72)} 0 H${n(r * 1.25)} M0 ${n(-r * 1.25)} V${n(-r * 0.72)} M0 ${n(r * 0.72)} V${n(r * 1.25)}" stroke="${c}" stroke-width="7" stroke-linecap="round"/>
    <circle r="${n(r * 0.1)}" fill="${c}"/>`;
  return gWrap(x, y, 1, rot || 0, body);
}
function shapeTag(x, y, s, c, rot) {
  const body = `<path d="M-42 -20 H10 L42 0 L10 20 H-42 Z" fill="${c}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/><circle cx="-26" cy="0" r="7" fill="#11162e" stroke="${INK}" stroke-width="4"/><path d="M-8 -6 H18" stroke="#11162e" stroke-width="6" stroke-linecap="round" opacity="0.65"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapePause(x, y, s, c, rot) {
  const body = `<circle r="44" fill="#10152e" fill-opacity="0.86" stroke="${INK}" stroke-width="6"/><circle r="44" fill="none" stroke="${c}" stroke-width="4"/><rect x="-16" y="-20" width="12" height="40" rx="5" fill="${c}"/><rect x="4" y="-20" width="12" height="40" rx="5" fill="${c}"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeDpad(x, y, s, c, c2, rot) {
  const body = `<rect x="-46" y="-16" width="92" height="32" rx="10" fill="#1c2446" stroke="${INK}" stroke-width="6"/><rect x="-16" y="-46" width="32" height="92" rx="10" fill="#1c2446" stroke="${INK}" stroke-width="6"/><circle r="9" fill="${c}" stroke="${INK}" stroke-width="4"/><circle cx="-32" r="4" fill="${c2}"/><circle cx="32" r="4" fill="${c2}"/><circle cy="-32" r="4" fill="${c2}"/><circle cy="32" r="4" fill="${c2}"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeDial(x, y, r, c, rot) {
  const C = 2 * Math.PI * (r - 8);
  const body = `<circle r="${r}" fill="#111834" stroke="${INK}" stroke-width="7"/><circle r="${n(r - 2)}" fill="none" stroke="${c}" stroke-width="6" stroke-dasharray="${n(C * 0.72)} ${n(C * 0.28)}" transform="rotate(-90)"/><circle r="${n(r * 0.46)}" fill="${c}" stroke="${INK}" stroke-width="5"/><circle cx="${n(-r * 0.14)}" cy="${n(-r * 0.16)}" r="${n(r * 0.1)}" fill="#fff" opacity="0.55"/>`;
  return gWrap(x, y, 1, rot || 0, body);
}
function shapePin(x, y, s, c, rot) {
  const body = `<path d="M0 44 C-30 12 -38 -4 -38 -18 A38 38 0 0 1 38 -18 C38 -4 30 12 0 44 Z" fill="${c}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/><circle cy="-18" r="14" fill="#10152e" stroke="${INK}" stroke-width="5"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeCursor(x, y, s, c, rot) {
  const body = `<path d="M0 0 L0 40 L11 30 L19 48 L28 44 L20 26 L35 26 Z" fill="${c}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`;
  return gWrap(x, y, s, rot || 0, body);
}
function shapeSwirl(x, y, r, c, c2) {
  const body = `<circle r="${r}" fill="${c}" opacity="0.16"/><path d="M${n(-r * 0.8)} ${n(r * 0.2)} A${n(r * 0.8)} ${n(r * 0.8)} 0 1 1 ${n(r * 0.4)} ${n(-r * 0.68)}" fill="none" stroke="${c}" stroke-width="9" stroke-linecap="round"/><path d="M${n(r * 0.7)} ${n(-r * 0.1)} A${n(r * 0.5)} ${n(r * 0.5)} 0 1 1 ${n(-r * 0.1)} ${n(r * 0.48)}" fill="none" stroke="${c2}" stroke-width="8" stroke-linecap="round"/><circle r="${n(r * 0.16)}" fill="${c2}"/>`;
  return gWrap(x, y, 1, 0, body);
}
function shapeArrow(x, y, angle, len, c, sw) {
  const a = (angle * Math.PI) / 180;
  const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
  const hs = 18;
  const h1 = a + 2.55, h2 = a - 2.55;
  const head = `M${n(ex + Math.cos(h1) * hs)} ${n(ey + Math.sin(h1) * hs)} L${n(ex)} ${n(ey)} L${n(ex + Math.cos(h2) * hs)} ${n(ey + Math.sin(h2) * hs)}`;
  const w = sw || 8;
  return (
    `<line x1="${n(x)}" y1="${n(y)}" x2="${n(ex)}" y2="${n(ey)}" stroke="${INK}" stroke-width="${w + 6}" stroke-linecap="round"/>` +
    `<line x1="${n(x)}" y1="${n(y)}" x2="${n(ex)}" y2="${n(ey)}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>` +
    `<path d="${head}" fill="none" stroke="${INK}" stroke-width="${w + 6}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${head}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

// ---------------------------------------------------------------------------
// Fundo, padrão e brilhos
// ---------------------------------------------------------------------------
function bannerDefs(t) {
  return `
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${t.bg1}"/><stop offset="0.55" stop-color="${t.bg2}"/><stop offset="1" stop-color="${t.bg1}"/>
  </linearGradient>
  <radialGradient id="glowA" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="${t.a}" stop-opacity="0.58"/><stop offset="0.55" stop-color="${t.a}" stop-opacity="0.18"/><stop offset="1" stop-color="${t.a}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="glowB" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="${t.a2}" stop-opacity="0.52"/><stop offset="0.55" stop-color="${t.a2}" stop-opacity="0.16"/><stop offset="1" stop-color="${t.a2}" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="leftFade" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="${t.bg1}" stop-opacity="0.94"/><stop offset="0.36" stop-color="${t.bg1}" stop-opacity="0.62"/><stop offset="0.63" stop-color="${t.bg1}" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.14"/><stop offset="0.3" stop-color="#ffffff" stop-opacity="0"/>
  </linearGradient>
  <clipPath id="clipB"><rect width="1500" height="360"/></clipPath>${commonDefs()}`;
}

function patternLayer(t) {
  const c = t.a, c2 = t.a2;
  let out = '';
  if (t.pattern === 'dots') {
    for (let y = 20; y < 360; y += 34) for (let x = 600; x < 1500; x += 34) out += `<circle cx="${x}" cy="${y}" r="2.2" fill="${c}" opacity="0.22"/>`;
  } else if (t.pattern === 'grid') {
    for (let x = 600; x < 1500; x += 54) out += `<line x1="${x}" y1="0" x2="${x}" y2="360" stroke="${c}" stroke-width="1.5" opacity="0.14"/>`;
    for (let y = 0; y < 360; y += 54) out += `<line x1="560" y1="${y}" x2="1500" y2="${y}" stroke="${c}" stroke-width="1.5" opacity="0.12"/>`;
  } else if (t.pattern === 'rings') {
    for (let r = 120; r <= 520; r += 58) out += `<circle cx="1120" cy="185" r="${r}" fill="none" stroke="${c}" stroke-width="2" opacity="0.17"/>`;
  } else if (t.pattern === 'rays') {
    for (let i = 0; i < 16; i++) {
      const a0 = (i / 16) * Math.PI * 2, a1 = a0 + Math.PI / 16;
      out += `<path d="M1120 185 L${n(1120 + Math.cos(a0) * 760)} ${n(185 + Math.sin(a0) * 760)} L${n(1120 + Math.cos(a1) * 760)} ${n(185 + Math.sin(a1) * 760)} Z" fill="${i % 2 ? c : c2}" opacity="0.075"/>`;
    }
  } else if (t.pattern === 'stars') {
    for (let y = 26; y < 360; y += 58) for (let x = 610; x < 1500; x += 70) out += sparkle(x + ((y / 58) % 2) * 26, y, 5, c, { opacity: 0.3 }) + `<circle cx="${x + 18}" cy="${y + 20}" r="2" fill="${c2}" opacity="0.3"/>`;
  } else if (t.pattern === 'hazard') {
    for (let x = 560; x < 1700; x += 46) out += `<path d="M${x} 0 L${x + 18} 0 L${x - 140} 360 L${x - 158} 360 Z" fill="${c}" opacity="0.075"/>`;
  } else if (t.pattern === 'rain') {
    for (let i = 0; i < 64; i++) {
      const x = 560 + ((i * 73) % 940), y = (i * 61) % 360;
      out += `<line x1="${x}" y1="${y}" x2="${x - 22}" y2="${y + 50}" stroke="${i % 3 ? c2 : c}" stroke-width="2.4" stroke-linecap="round" opacity="0.2"/>`;
    }
  } else if (t.pattern === 'waves') {
    for (let r = 80; r <= 560; r += 56) out += `<ellipse cx="1430" cy="380" rx="${r}" ry="${n(r * 0.62)}" fill="none" stroke="${c}" stroke-width="2.2" opacity="0.17"/>`;
    for (let r = 50; r <= 300; r += 50) out += `<ellipse cx="640" cy="10" rx="${r}" ry="${n(r * 0.6)}" fill="none" stroke="${c2}" stroke-width="2" opacity="0.13"/>`;
  } else if (t.pattern === 'garden') {
    for (let y = 34; y < 350; y += 62) for (let x = 620; x < 1500; x += 76) out += shapeFlower(x + ((y / 62) % 2) * 32, y, 0.24, c, c2).replace(/stroke-width="[^"]+"/g, 'stroke-width="0"');
  } else if (t.pattern === 'circuit') {
    for (let x = 600; x < 1500; x += 72) {
      out += `<path d="M${x} 0 V${90 + (x % 5) * 22} H${x + 36} V${200 + (x % 4) * 20}" fill="none" stroke="${c}" stroke-width="2" opacity="0.18"/><circle cx="${x + 36}" cy="${200 + (x % 4) * 20}" r="4" fill="${c}" opacity="0.4"/>`;
    }
  } else if (t.pattern === 'target') {
    for (let r = 110; r <= 470; r += 76) out += `<circle cx="1110" cy="185" r="${r}" fill="none" stroke="${r % 152 === 34 ? c2 : c}" stroke-width="2" stroke-dasharray="${r === 262 ? '10 10' : ''}" opacity="0.16"/>`;
    out += `<line x1="560" y1="185" x2="1500" y2="185" stroke="${c}" stroke-width="1.5" opacity="0.12"/><line x1="1110" y1="0" x2="1110" y2="360" stroke="${c}" stroke-width="1.5" opacity="0.12"/>`;
  }
  return `<g clip-path="url(#clipB)">${out}</g>`;
}

function ambient(R, t, count, x0, x1) {
  let out = '';
  for (let i = 0; i < count; i++) {
    const x = x0 + R() * (x1 - x0), y = 18 + R() * 324;
    const kind = i % 5;
    if (kind === 0) out += sparkle(x, y, 5 + R() * 8, i % 2 ? t.a : t.a2, { opacity: 0.4 + R() * 0.35 });
    else if (kind === 1) out += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(2 + R() * 3.5)}" fill="${i % 2 ? t.a : t.a2}" opacity="${(0.2 + R() * 0.3).toFixed(2)}"/>`;
    else if (kind === 2) out += `<path d="M${n(x)} ${n(y - 5)} v10 M${n(x - 5)} ${n(y)} h10" stroke="${t.a}" stroke-width="3" stroke-linecap="round" opacity="0.32"/>`;
    else out += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(1.5 + R() * 2)}" fill="#fff" opacity="${(0.14 + R() * 0.22).toFixed(2)}"/>`;
  }
  return out;
}

function buildBanner(t, sceneBody) {
  const R = rng(hash(t.slug));
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="360" viewBox="0 0 1500 360" fill="none">` +
    `<defs>${bannerDefs(t)}</defs>` +
    `<rect width="1500" height="360" fill="url(#bg)"/>` +
    `<circle cx="1280" cy="70" r="320" fill="url(#glowB)"/>` +
    `<circle cx="1110" cy="190" r="360" fill="url(#glowA)"/>` +
    `<circle cx="720" cy="340" r="240" fill="url(#glowB)" opacity="0.55"/>` +
    patternLayer(t) +
    ambient(R, t, 30, 620, 1480) +
    `<ellipse cx="1110" cy="326" rx="250" ry="24" fill="#000" opacity="0.32"/>` +
    `<ellipse cx="1110" cy="326" rx="190" ry="12" fill="${t.a}" opacity="0.16"/>` +
    sceneBody +
    `<rect width="1500" height="360" fill="url(#leftFade)"/>` +
    `<rect width="1500" height="360" fill="url(#sheen)"/>` +
    `</svg>\n`
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const { SCENES } = require('./updates-art-scenes.js');
const PRIMS = {
  bomb, snowBomb, snowflake, boltShape, sparkle, star5, shapeNuke, shapeShield, shapeCrown, shapeJoystick, shapeCard,
  shapeClock, shapeRings, shapeTarget, shapePhone, shapeButterfly, shapeFlower, shapeWindmill, shapeFeather, shapeGem,
  shapeRobot, shapeSpeaker, shapeSliders, shapeChain, shapeNote, shapeTopHat, shapeReticle, shapeTag, shapePause,
  shapeDpad, shapeDial, shapePin, shapeCursor, shapeSwirl, shapeArrow, charGroup,
};

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let total = 0;
  for (const t of THEMES) {
    const scene = SCENES[t.ver];
    if (!scene) throw new Error('Cena ausente para ' + t.ver);
    const svg = buildBanner(t, scene(t, PRIMS, t.slug));
    const file = path.join(OUT_DIR, `banner-${t.slug}.svg`);
    fs.writeFileSync(file, svg, 'utf8');
    total += Buffer.byteLength(svg);
  }
  const gen = buildBanner(FALLBACK, SCENES.generico(FALLBACK, PRIMS, FALLBACK.slug));
  fs.writeFileSync(path.join(OUT_DIR, 'banner-generico.svg'), gen, 'utf8');
  total += Buffer.byteLength(gen);
  console.log(`public/assets/updates: ${THEMES.length + 1} banners (${(total / 1024).toFixed(1)} KB)`);
}

if (require.main === module) main();

module.exports = { THEMES, FALLBACK };
