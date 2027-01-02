#!/usr/bin/env node
/*
 * Gera a arte vetorial do menu principal em public/assets/menu/ (cards, bandas
 * e dicas; o fundo hero-scene.svg/hero-wide.svg é gerado por
 * scripts/gen-menu-revenante.js):
 *   - card-create.svg  ilustração do card "Criar Sala"
 *   - card-join.svg    ilustração do card "Entrar em Sala"
 *   - card-create-bg.svg  fundo do card "Criar Sala" (arena sob refletores)
 *   - card-join-bg.svg    fundo do card "Entrar em Sala" (planeta e anel)
 *   - tip-01..20.svg   ilustrações da "Dica do dia" (1 por dica)
 *
 * Tudo é montado a partir das artes dos personagens já existentes em
 * public/bots/arena/*.svg (mesmos contornos, gradientes e cores), com IDs de
 * gradiente prefixados para poderem ser embutidos vários no mesmo SVG.
 *
 * Uso: node scripts/gen-menu-art.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'menu');
const ARENA_DIR = path.join(ROOT, 'public', 'bots', 'arena');

// ---------------------------------------------------------------------------
// Personagens: extrai defs + corpo do SVG 128x128 e prefixa os IDs.
// ---------------------------------------------------------------------------
const charSrcCache = new Map();
function loadChar(ch, lv) {
  const key = ch + '-' + lv;
  if (charSrcCache.has(key)) return charSrcCache.get(key);
  const file = path.join(ARENA_DIR, `${ch}-${lv}.svg`);
  const raw = fs.readFileSync(file, 'utf8');
  const defsMatch = raw.match(/<defs>([\s\S]*?)<\/defs>/);
  const defsBody = defsMatch ? defsMatch[1] : '';
  const body = raw
    .replace(/^[\s\S]*?<defs>[\s\S]*?<\/defs>/, '')
    .replace(/<\/svg>\s*$/, '');
  const out = { defs: defsBody, body };
  charSrcCache.set(key, out);
  return out;
}

/**
 * Embute um personagem (arte arena 128x128) com prefixo único de IDs.
 * opts: { cx, cy, s, rot, flip, alpha, prefix, lv }
 * (cx, cy) = centro do quadro 128x128 na cena; s = escala.
 */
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
  for (const id of ids) {
    body = body.split(`url(#${id})`).join(`url(#${prefix}${id})`);
  }
  const s = o.s == null ? 1 : o.s;
  const cx = o.cx == null ? 64 : o.cx;
  const cy = o.cy == null ? 64 : o.cy;
  const rot = o.rot || 0;
  const flip = o.flip ? -1 : 1;
  const parts = [];
  parts.push(`<g transform="translate(${cx} ${cy}) rotate(${rot}) scale(${flip * s} ${s}) translate(-64 -64)"${o.alpha != null ? ` opacity="${o.alpha}"` : ''}>`);
  parts.push(`<defs>${defs}</defs>`);
  parts.push(body.trim());
  parts.push('</g>');
  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// Helpers de desenho (estilo cartoon: contorno grosso escuro + gradiente)
// ---------------------------------------------------------------------------
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function sparkle(x, y, r, fill, opts) {
  const o = opts || {};
  const k = 0.2;
  const fillOp = o.opacity != null ? ` opacity="${o.opacity}"` : '';
  const stroke = o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.sw || 2}"` : '';
  return (
    `<path d="M${x} ${y - r} Q${x + r * k} ${y - r * k} ${x + r} ${y} Q${x + r * k} ${y + r * k} ${x} ${y + r} ` +
    `Q${x - r * k} ${y + r * k} ${x - r} ${y} Q${x - r * k} ${y - r * k} ${x} ${y - r} Z" fill="${fill}"${stroke}${fillOp}/>`
  );
}

function dot(x, y, r, fill, opacity) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"${opacity != null ? ` opacity="${opacity}"` : ''}/>`;
}

/** Bomba preta clássica com pavio e faísca. */
function bomb(x, y, r, o) {
  const p = Object.assign({ rot: 0, fuse: true, spark: true, ice: false, shadow: true }, o || {});
  const g = [];
  if (p.shadow) g.push(`<ellipse cx="${x}" cy="${y + r * 0.96}" rx="${r * 0.86}" ry="${r * 0.24}" fill="#050818" opacity="0.45"/>`);
  g.push(`<g transform="rotate(${p.rot} ${x} ${y})">`);
  // pavio
  if (p.fuse) {
    g.push(`<path d="M${x + r * 0.22} ${y - r * 0.9} C${x + r * 0.3} ${y - r * 1.42} ${x + r * 0.72} ${y - r * 1.34} ${x + r * 0.7} ${y - r * 1.66}" fill="none" stroke="#3a2008" stroke-width="${r * 0.2 + 2}" stroke-linecap="round"/>`);
    g.push(`<path d="M${x + r * 0.22} ${y - r * 0.9} C${x + r * 0.3} ${y - r * 1.42} ${x + r * 0.72} ${y - r * 1.34} ${x + r * 0.7} ${y - r * 1.66}" fill="none" stroke="#ffcf5c" stroke-width="${Math.max(2.6, r * 0.13)}" stroke-linecap="round"/>`);
    if (p.spark) {
      const sx = x + r * 0.7;
      const sy = y - r * 1.72;
      g.push(`<circle cx="${sx}" cy="${sy}" r="${r * 0.36}" fill="#ff8a1f" opacity="0.45"/>`);
      g.push(sparkle(sx, sy, r * 0.42, '#ffe27a', { stroke: '#ff8a1f', sw: Math.max(2, r * 0.09) }));
      g.push(sparkle(sx, sy, r * 0.2, '#ffffff'));
    }
  }
  // corpo
  g.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="url(#g-bomb)" stroke="#050812" stroke-width="${Math.max(3, r * 0.13)}"/>`);
  g.push(`<ellipse cx="${x - r * 0.36}" cy="${y - r * 0.4}" rx="${r * 0.26}" ry="${r * 0.15}" fill="#ffffff" opacity="0.28" transform="rotate(-32 ${x - r * 0.36} ${y - r * 0.4})"/>`);
  // bocal
  g.push(`<g transform="rotate(32 ${x + r * 0.28} ${y - r * 0.84})"><rect x="${x + r * 0.1}" y="${y - r * 1.02}" width="${r * 0.42}" height="${r * 0.34}" rx="${r * 0.1}" fill="#3c465f" stroke="#050812" stroke-width="${Math.max(2.2, r * 0.1)}"/></g>`);
  g.push('</g>');
  return g.join('');
}

/** Bomba congelada (bola de neve com cordinha) para o Boneco de Neve. */
function snowBomb(x, y, r, o) {
  const p = Object.assign({ rot: 0 }, o || {});
  const g = [];
  g.push(`<ellipse cx="${x}" cy="${y + r * 0.98}" rx="${r * 0.86}" ry="${r * 0.24}" fill="#050818" opacity="0.4"/>`);
  g.push(`<g transform="rotate(${p.rot} ${x} ${y})">`);
  g.push(`<path d="M${x + r * 0.2} ${y - r * 0.9} C${x + r * 0.3} ${y - r * 1.36} ${x + r * 0.7} ${y - r * 1.3} ${x + r * 0.68} ${y - r * 1.58}" fill="none" stroke="#3a2008" stroke-width="${r * 0.2 + 2}" stroke-linecap="round"/>`);
  g.push(`<path d="M${x + r * 0.2} ${y - r * 0.9} C${x + r * 0.3} ${y - r * 1.36} ${x + r * 0.7} ${y - r * 1.3} ${x + r * 0.68} ${y - r * 1.58}" fill="none" stroke="#ffe0d0" stroke-width="${Math.max(2.4, r * 0.12)}" stroke-linecap="round"/>`);
  g.push(sparkle(x + r * 0.66, y - r * 1.66, r * 0.34, '#dff6ff', { stroke: '#4db4ff', sw: Math.max(2, r * 0.08) }));
  g.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="url(#g-snowbomb)" stroke="#1d4f86" stroke-width="${Math.max(3, r * 0.13)}"/>`);
  g.push(`<path d="M${x - r * 0.62} ${y - r * 0.18} Q${x - r * 0.46} ${y - r * 0.66} ${x - r * 0.02} ${y - r * 0.72}" fill="none" stroke="#ffffff" stroke-width="${Math.max(2.4, r * 0.14)}" stroke-linecap="round" opacity="0.85"/>`);
  g.push(`<circle cx="${x + r * 0.26}" cy="${y - r * 0.3}" r="${r * 0.12}" fill="#bfe9ff" opacity="0.9"/>`);
  g.push('</g>');
  return g.join('');
}

/** Floco de neve de 6 pontas. */
function snowflake(x, y, r, color, sw, opacity) {
  let s = `<g transform="translate(${x} ${y})" stroke="${color}" stroke-width="${sw || 3}" stroke-linecap="round" fill="none"${opacity != null ? ` opacity="${opacity}"` : ''}>`;
  for (let i = 0; i < 6; i++) {
    s += `<g transform="rotate(${i * 60})"><path d="M0 0 V${-r}"/><path d="M0 ${-r * 0.56} L${r * 0.26} ${-r * 0.78} M0 ${-r * 0.56} L${-r * 0.26} ${-r * 0.78}"/></g>`;
  }
  s += '</g>';
  return s;
}

/** Raio (bolt) estilizado. */
function boltShape(x, y, w, h, fill, stroke, sw) {
  const pts = [
    [0.56, 0.0], [0.12, 0.54], [0.42, 0.54], [0.28, 1.0], [0.88, 0.4], [0.56, 0.4], [0.8, 0.0],
  ].map(([px, py]) => `${(x + px * w).toFixed(1)} ${(y + py * h).toFixed(1)}`).join(' L');
  return `<path d="M${pts} Z" fill="${fill}" stroke="${stroke || 'none'}" stroke-width="${sw || 0}" stroke-linejoin="round"/>`;
}

/** Tijolo (bloco destrutível) em perspectiva simples. */
function brick(x, y, w, h, o) {
  const p = Object.assign({ lit: '#ffb45c', mid: '#e07a34', dark: '#9c4216', line: '#5a2109' }, o || {});
  const g = [];
  g.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${w * 0.08}" fill="${p.mid}" stroke="${p.line}" stroke-width="${Math.max(2.4, w * 0.06)}"/>`);
  g.push(`<rect x="${x + w * 0.07}" y="${y + h * 0.07}" width="${w * 0.86}" height="${h * 0.26}" rx="${w * 0.04}" fill="${p.lit}" opacity="0.85"/>`);
  g.push(`<path d="M${x} ${y + h * 0.4} H${x + w} M${x} ${y + h * 0.68} H${x + w}" stroke="${p.line}" stroke-width="${Math.max(2, w * 0.045)}" opacity="0.8"/>`);
  g.push(`<path d="M${x + w * 0.36} ${y + h * 0.03} V${y + h * 0.4} M${x + w * 0.7} ${y + h * 0.4} V${y + h * 0.68} M${x + w * 0.3} ${y + h * 0.68} V${y + h * 0.97} M${x + w * 0.72} ${y + h * 0.68} V${y + h * 0.97}" stroke="${p.line}" stroke-width="${Math.max(2, w * 0.045)}" opacity="0.8"/>`);
  return g.join('');
}

/** Chama cartoon (camada externa laranja + interna amarela). */
function flame(x, y, w, h, o) {
  const p = Object.assign({ flick: 0 }, o || {});
  const pts = (k) => {
    const ww = w * k;
    const hh = h * k;
    return (
      `M${x - ww * 0.5} ${y} C${x - ww * 0.62} ${y - hh * 0.34} ${x - ww * 0.3} ${y - hh * 0.46} ${x - ww * 0.22} ${y - hh * 0.7} ` +
      `C${x - ww * 0.05} ${y - hh * 0.58} ${x + ww * 0.02} ${y - hh * 0.86} ${x + ww * 0.1} ${y - hh} ` +
      `C${x + ww * 0.2} ${y - hh * 0.74} ${x + ww * 0.48} ${y - hh * 0.62} ${x + ww * 0.4} ${y - hh * 0.32} ` +
      `C${x + ww * 0.56} ${y - hh * 0.24} ${x + ww * 0.5} ${y} ${x + ww * 0.5} ${y} Z`
    );
  };
  return (
    `<g>` +
    `<path d="${pts(1)}" fill="#ff7a1a" stroke="#7a2a05" stroke-width="${Math.max(3, w * 0.06)}" stroke-linejoin="round"/>` +
    `<path d="${pts(0.62)}" fill="#ffb52e" transform="translate(0 ${h * 0.02})"/>` +
    `<path d="${pts(0.32)}" fill="#fff2a6" transform="translate(0 ${h * 0.04})"/>` +
    `</g>`
  );
}

/** Estrela de 5 pontas. */
function star5(x, y, r, o) {
  const p = Object.assign({ fill: 'url(#g-gold)', stroke: '#6b3a05', sw: Math.max(2.5, r * 0.16), inner: 0.46 }, o || {});
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * p.inner;
    pts.push(`${(x + Math.cos(a) * rr).toFixed(1)} ${(y + Math.sin(a) * rr).toFixed(1)}`);
  }
  return `<path d="M${pts.join(' L')} Z" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${p.sw}" stroke-linejoin="round"/>`;
}

// Defs compartilhados por todos os SVGs (gradientes dos props).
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
  </linearGradient>
  <radialGradient id="g-cyanGlow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#9fe9ff" stop-opacity="0.75"/><stop offset="0.55" stop-color="#3ea8ff" stop-opacity="0.3"/><stop offset="1" stop-color="#3ea8ff" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="g-amberGlow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffe08a" stop-opacity="0.85"/><stop offset="0.55" stop-color="#ff9a2c" stop-opacity="0.34"/><stop offset="1" stop-color="#ff9a2c" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="g-violetGlow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#d7b3ff" stop-opacity="0.8"/><stop offset="0.55" stop-color="#8a55ff" stop-opacity="0.3"/><stop offset="1" stop-color="#8a55ff" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="g-redGlow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffb199" stop-opacity="0.85"/><stop offset="0.55" stop-color="#ff5d4c" stop-opacity="0.34"/><stop offset="1" stop-color="#ff5d4c" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="g-greenGlow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#c9ffb3" stop-opacity="0.85"/><stop offset="0.55" stop-color="#4fd07f" stop-opacity="0.34"/><stop offset="1" stop-color="#4fd07f" stop-opacity="0"/>
  </radialGradient>`;
}

function writeSvg(name, width, height, viewBox, body, extraDefs) {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}" fill="none">` +
    `<defs>${commonDefs()}${extraDefs || ''}</defs>` +
    body +
    `</svg>\n`;
  fs.writeFileSync(path.join(OUT_DIR, name), svg, 'utf8');
  return Buffer.byteLength(svg);
}

// ---------------------------------------------------------------------------
// Cena principal do menu (hero-scene.svg — 1600x900)
// Composição casada com o layout 16:9 do menu (e não o contrário):
//   - zona superior (y ~ 40..472, os ~52% de cima da tela): explosão radial
//     gigante + portal de cristal + os 4 personagens em escala grande. Os pés
//     do Boneco de Neve e do Robô ficam ABAIXO de y 469 (topo dos cartões de
//     CTA), então os cartões cortam os dois — eles aparecem por trás dos
//     botões. A Maga e o Lançador ficam no fundo da plataforma (pés em
//     y ≈ 440), inteiros acima dos cartões, e os cartões (mais estreitos,
//     ~83% da coluna de conteúdo) não os cortam ao meio;
//   - canto direito livre (x ≈ 1320..1600, à direita dos cartões): pilha de
//     blocos da arena sobre a plataforma, com o brilho âmbar do portal;
//   - lado esquerdo escuro (x 0..520): torres/castelo + fade, atrás do rail e
//     do wordmark/subtítulo;
//   - faixa inferior (y ~ 838..900): piso + tijolos, bombas e chamas visíveis
//     no rodapé livre (~6% da altura) abaixo da faixa de notícias / dica.
// A mesma cena serve de ilustração em fluxo no retrato / fallback e no fundo
// do modo paisagem em toque.
//
// Versão ultrawide (hero-wide.svg, viewBox "-2600 0 4200 900"): a cena 16:9
// continua exatamente igual, ancorada à direita (x 0..1600), e o trecho à
// esquerda (x -2600..0) continua a cidade/arena no mesmo tom do canto
// esquerdo já escurecido da cena (céu, torres com janelas acesas, piso e a
// faixa de tijolos/bombas/chamas do rodapé). Em janelas mais largas que 16:9
// o <picture> do menu troca para este SVG; assim a arte cobre a tela inteira
// sem faixa vazia e sem desfoque, e o rail pode ficar colado na borda
// esquerda. As cores de base foram amostradas na coluna x≈0 do hero-scene
// (#060818 no topo, #0b0f26 no piso, #060819 na base) para a emenda sumir.
// ---------------------------------------------------------------------------
function buildHeroWideExt() {
  const X0 = -2600, X1 = 0;
  const R = rng(20261231); // estrelas
  const T = rng(20261237); // torres
  const back = [];
  const front = [];
  // Céu/base + auroras suaves (somem antes da emenda x=0)
  back.push(`<rect x="${X0}" y="0" width="4200" height="900" fill="url(#sc-extSky)"/>`);
  back.push('<ellipse cx="-1320" cy="310" rx="860" ry="320" fill="url(#sc-violetAura)" opacity="0.44"/>');
  back.push('<ellipse cx="-760" cy="520" rx="520" ry="210" fill="url(#sc-horizon)" opacity="0.26"/>');
  // Estrelas e brilhos
  for (let i = 0; i < 300; i++) {
    const x = X0 + R() * (X1 - X0 - 14);
    const y = 8 + R() * 450;
    const r = 0.8 + R() * 1.9;
    const col = R() < 0.25 ? '#ffe2a8' : R() < 0.55 ? '#bcd4ff' : '#ffffff';
    const op = 0.2 + R() * 0.55 * (1 - y / 560);
    back.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${col}" opacity="${op.toFixed(2)}"/>`);
  }
  for (let i = 0; i < 15; i++) {
    const x = X0 + 80 + R() * 2400;
    const y = 26 + R() * 336;
    back.push(sparkle(Math.round(x), Math.round(y), Math.round(5 + R() * 6), R() < 0.5 ? '#d9c7ff' : '#fff4cf', { opacity: 0.34 + R() * 0.3 }));
  }
  // Skyline distante (atrás das torres)
  let fx = X0 - 30;
  while (fx < -124) {
    const w = 34 + T() * 66;
    const h = 72 + T() * 150;
    const top = 470 - h;
    back.push(`<rect x="${fx.toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="url(#sc-extDistant)" opacity="0.9"/>`);
    if (T() < 0.45) {
      back.push(`<path d="M${(fx + w / 2).toFixed(1)} ${(top - 18 - T() * 26).toFixed(1)} L${(fx + w * 0.84).toFixed(1)} ${top.toFixed(1)} H${(fx + w * 0.16).toFixed(1)} Z" fill="#0c1232" opacity="0.9"/>`);
    }
    fx += w * (0.64 + T() * 0.42);
  }
  // Torres próximas: silhuetas com telhados/ameias, friso de luz e janelas acesas
  let tx = X0 - 6;
  while (tx < -34) {
    const w = 44 + T() * 66;
    const h = 112 + T() * 214;
    if (tx + w > -12) break;
    const base = 470;
    const top = base - h;
    const kind = T();
    back.push(`<rect x="${tx.toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}" height="${(h + 2).toFixed(1)}" rx="${(w * 0.05).toFixed(1)}" fill="url(#sc-extTower)"/>`);
    if (kind < 0.5) {
      const spire = 34 + T() * 48;
      const ax = tx + w / 2, ay = top - spire;
      back.push(`<path d="M${ax.toFixed(1)} ${ay.toFixed(1)} L${(tx + w * 0.92).toFixed(1)} ${top.toFixed(1)} H${(tx + w * 0.08).toFixed(1)} Z" fill="#0e1537"/>`);
      if (T() < 0.55) {
        back.push(`<path d="M${ax.toFixed(1)} ${ay.toFixed(1)} V${(ay - 16).toFixed(1)}" stroke="#1c2757" stroke-width="2.4" stroke-linecap="round"/>`);
        back.push(`<circle cx="${ax.toFixed(1)}" cy="${(ay - 18).toFixed(1)}" r="5.5" fill="#ffb648" opacity="0.16"/>`);
        back.push(`<circle cx="${ax.toFixed(1)}" cy="${(ay - 18).toFixed(1)}" r="2.4" fill="#ffc766" opacity="0.85"/>`);
      }
    } else if (kind < 0.8) {
      const n = Math.max(3, Math.round(w / 24));
      const mw = w / (n * 2 - 1);
      let mer = '';
      for (let i = 0; i < n; i++) mer += `<rect x="${(tx + i * 2 * mw).toFixed(1)}" y="${(top - 12).toFixed(1)}" width="${mw.toFixed(1)}" height="12" fill="#0e1537"/>`;
      back.push(mer);
    } else {
      back.push(`<rect x="${(tx + w * 0.16).toFixed(1)}" y="${(top - 20).toFixed(1)}" width="${(w * 0.68).toFixed(1)}" height="20" fill="#0d1436"/>`);
      back.push(`<rect x="${(tx + w * 0.32).toFixed(1)}" y="${(top - 38).toFixed(1)}" width="${(w * 0.36).toFixed(1)}" height="18" fill="#0d1436"/>`);
    }
    // friso de luz à esquerda e sombra à direita (volume)
    back.push(`<path d="M${(tx + 1.5).toFixed(1)} ${(top + 8).toFixed(1)} V${(base - 6).toFixed(1)}" stroke="#2a3676" stroke-width="2" opacity="0.5"/>`);
    back.push(`<path d="M${(tx + w - 1.5).toFixed(1)} ${(top + 8).toFixed(1)} V${(base - 6).toFixed(1)}" stroke="#04060f" stroke-width="2.4" opacity="0.5"/>`);
    // janelas
    const rows = Math.floor((h - 34) / 40);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < 2; c++) {
        if (T() < 0.5) {
          const ww = w * 0.15, wh = w * 0.2;
          const wx = tx + w * (c === 0 ? 0.27 : 0.58);
          const wy = top + 26 + r * 40;
          const warm = T() < 0.82;
          const col = warm ? '#ffb648' : '#9fb6ff';
          const op = warm ? 0.36 + T() * 0.34 : 0.22 + T() * 0.14;
          back.push(`<rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="${ww.toFixed(1)}" height="${wh.toFixed(1)}" rx="1.6" fill="${col}" opacity="${op.toFixed(2)}"/>`);
        }
      }
    }
    tx += w + 8 + T() * 34;
  }
  // Piso: continua o piso da arena (topo em y≈468..474, frente escura até 900)
  back.push('<path d="M -2600 474 L 0 468 L 0 900 L -2600 900 Z" fill="url(#sc-extFloor)"/>');
  back.push('<path d="M -2600 747 L 0 656" stroke="#131b46" stroke-width="4" opacity="0.6"/>');
  back.push('<path d="M -2250 900 L 0 810" stroke="#111842" stroke-width="4" opacity="0.5"/>');
  for (const sx of [-140, -420, -720, -1040, -1380, -1740, -2120, -2500]) {
    const bx = sx - (0 - sx) * 0.16;
    back.push(`<path d="M ${sx} 474 L ${bx.toFixed(1)} 900" stroke="#0e153c" stroke-width="4" opacity="0.5"/>`);
  }
  back.push('<path d="M -2600 474 L 0 468" stroke="#141b46" stroke-width="5" opacity="0.8"/>');
  back.push('<path d="M -2600 480 L 0 474" stroke="#0a0e2a" stroke-width="6" opacity="0.6"/>');
  // Escurecimento do extremo esquerdo (só aparece em 32:9)
  back.push('<rect x="-2600" y="0" width="900" height="900" fill="url(#sc-extFarShade)"/>');

  // Primeiro plano (depois de tudo): brilhos, tijolos, bombas e chamas na
  // faixa livre do rodapé, à esquerda da cena original.
  front.push('<circle cx="-1410" cy="886" r="130" fill="url(#g-amberGlow)" opacity="0.8"/>');
  front.push(flame(-1462, 906, 96, 88));
  front.push(flame(-1372, 906, 82, 72));
  front.push(flame(-1518, 902, 58, 58));
  front.push(flame(-1324, 902, 48, 48));
  front.push(star5(-1412, 852, 13, { fill: '#fff3b0', stroke: '#ff8a1f', sw: 3.4 }));
  front.push(brick(-1820, 850, 66, 52));
  front.push(brick(-1758, 828, 62, 74));
  front.push(brick(-1700, 864, 54, 38));
  front.push(bomb(-1620, 876, 27, { rot: 8 }));
  front.push(brick(-1150, 848, 66, 54));
  front.push(brick(-1086, 826, 64, 76));
  front.push(brick(-1024, 864, 54, 38));
  front.push(bomb(-950, 878, 29, { rot: -8 }));
  front.push(bomb(-898, 884, 23, { rot: 6 }));
  front.push('<circle cx="-452" cy="886" r="126" fill="url(#g-amberGlow)" opacity="0.82"/>');
  front.push(flame(-502, 906, 92, 88));
  front.push(flame(-412, 906, 78, 72));
  front.push(flame(-552, 902, 54, 54));
  front.push(flame(-362, 902, 46, 46));
  front.push(star5(-438, 854, 12, { fill: '#fff3b0', stroke: '#ff8a1f', sw: 3.4 }));
  front.push(brick(-200, 848, 66, 54));
  front.push(brick(-136, 826, 64, 76));
  front.push(brick(-74, 864, 54, 38));
  front.push(bomb(-34, 878, 21, { rot: -6 }));
  front.push('<circle cx="-770" cy="888" r="92" fill="url(#g-amberGlow)" opacity="0.6"/>');
  front.push(flame(-806, 906, 74, 68));
  front.push(flame(-722, 904, 56, 52));
  front.push(brick(-672, 852, 54, 44));
  front.push(bomb(-600, 878, 26, { rot: 7 }));
  // Brasas e faíscas flutuando no lado esquerdo
  const embers = [[-66, 152, 3.4], [-122, 322, 3.2], [-252, 98, 3.6], [-332, 238, 3.2], [-410, 142, 3.8], [-522, 304, 3.4], [-612, 192, 3.2], [-702, 386, 3.4], [-782, 122, 3.6], [-842, 542, 3.2], [-902, 252, 3.4], [-332, 602, 3.2], [-164, 720, 3.2], [-984, 640, 3.2], [-1118, 400, 3.4], [-1248, 522, 3.2], [-642, 760, 3.2]];
  for (const [ex, ey, er] of embers) {
    front.push(`<circle cx="${ex}" cy="${ey}" r="${(er * 2.4).toFixed(1)}" fill="#ff9a2c" opacity="0.22"/>`);
    front.push(`<circle cx="${ex}" cy="${ey}" r="${er}" fill="#ffd36b"/>`);
  }
  front.push(sparkle(-98, 232, 11, '#fff4cf', { opacity: 0.85 }));
  front.push(sparkle(-190, 122, 9, '#d9c7ff', { opacity: 0.8 }));
  front.push(sparkle(-302, 356, 12, '#ffe9a8', { opacity: 0.8 }));
  front.push(sparkle(-548, 208, 10, '#fff4cf', { opacity: 0.75 }));
  front.push(sparkle(-744, 330, 9, '#d9c7ff', { opacity: 0.7 }));
  front.push(sparkle(-1012, 180, 10, '#ffe9a8', { opacity: 0.7 }));
  return { back, front };
}

function buildHeroScene(wide) {
  let defs = `
  <linearGradient id="sc-sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#060920"/><stop offset="0.36" stop-color="#101646"/><stop offset="0.68" stop-color="#1f1a4f"/><stop offset="1" stop-color="#120e2e"/>
  </linearGradient>
  <radialGradient id="sc-portalAura" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffc45c" stop-opacity="0.82"/><stop offset="0.45" stop-color="#ff8a2a" stop-opacity="0.38"/><stop offset="1" stop-color="#ff8a2a" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="sc-horizon" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ff9a2c" stop-opacity="0.38"/><stop offset="0.55" stop-color="#e8631c" stop-opacity="0.15"/><stop offset="1" stop-color="#e8631c" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="sc-violetAura" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#8a5bff" stop-opacity="0.45"/><stop offset="0.55" stop-color="#5a34d6" stop-opacity="0.18"/><stop offset="1" stop-color="#5a34d6" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="sc-portalCore" cx="50%" cy="42%" r="62%">
    <stop offset="0" stop-color="#fff6c9"/><stop offset="0.34" stop-color="#ffbe4a"/><stop offset="0.72" stop-color="#e8631c"/><stop offset="1" stop-color="#7a1e4e"/>
  </radialGradient>
  <linearGradient id="sc-ring" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fff0b0"/><stop offset="0.5" stop-color="#ffb22e"/><stop offset="1" stop-color="#b8541c"/>
  </linearGradient>
  <linearGradient id="sc-stoneTop" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#3a4690"/><stop offset="1" stop-color="#232c66"/>
  </linearGradient>
  <linearGradient id="sc-stoneFront" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#1a2154"/><stop offset="1" stop-color="#0b0f2e"/>
  </linearGradient>
  <linearGradient id="sc-crystal" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fff8d8"/><stop offset="0.45" stop-color="#ffc23d"/><stop offset="1" stop-color="#ff6a1a"/>
  </linearGradient>
  <linearGradient id="sc-tower" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#161d4a"/><stop offset="1" stop-color="#080b24"/></linearGradient>
  <linearGradient id="sc-leftFade" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#050818" stop-opacity="0.66"/><stop offset="0.36" stop-color="#050818" stop-opacity="0.34"/><stop offset="0.56" stop-color="#050818" stop-opacity="0"/>
  </linearGradient>`;
  if (wide) {
    defs += `
  <linearGradient id="sc-extSky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#060818"/><stop offset="0.11" stop-color="#06091b"/><stop offset="0.22" stop-color="#070a1e"/><stop offset="0.33" stop-color="#080b23"/><stop offset="0.42" stop-color="#090c24"/><stop offset="0.5" stop-color="#0a0d25"/><stop offset="0.522" stop-color="#0b0f26"/><stop offset="0.56" stop-color="#090c23"/><stop offset="0.62" stop-color="#080b20"/><stop offset="0.67" stop-color="#080b1f"/><stop offset="0.73" stop-color="#090c21"/><stop offset="0.78" stop-color="#070a1c"/><stop offset="0.84" stop-color="#06091b"/><stop offset="0.9" stop-color="#070a1e"/><stop offset="0.955" stop-color="#06081a"/><stop offset="1" stop-color="#060819"/>
  </linearGradient>
  <linearGradient id="sc-extFloor" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0b0f27"/><stop offset="0.2" stop-color="#080b21"/><stop offset="0.42" stop-color="#070a1e"/><stop offset="0.62" stop-color="#06091c"/><stop offset="0.84" stop-color="#06091a"/><stop offset="1" stop-color="#060819"/>
  </linearGradient>
  <linearGradient id="sc-extTower" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1334"/><stop offset="1" stop-color="#06091f"/></linearGradient>
  <linearGradient id="sc-extDistant" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#090e29"/><stop offset="1" stop-color="#070a1f"/></linearGradient>
  <linearGradient id="sc-extFarShade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#03050f" stop-opacity="0.55"/><stop offset="0.6" stop-color="#03050f" stop-opacity="0.16"/><stop offset="1" stop-color="#03050f" stop-opacity="0"/></linearGradient>`;
  }

  const R = rng(20261230);
  const parts = [];
  const bx = 1095; // centro da explosão / portal
  const by = 232;
  const k = 1.42; // escala do portal/explosão em relação à composição antiga

  // Céu, auras e brilho quente da explosão
  parts.push('<rect width="1600" height="900" fill="url(#sc-sky)"/>');
  parts.push('<ellipse cx="700" cy="430" rx="780" ry="500" fill="url(#sc-violetAura)"/>');
  parts.push(`<ellipse cx="${bx}" cy="${by + 90}" rx="800" ry="350" fill="url(#sc-horizon)"/>`);
  parts.push(`<circle cx="${bx}" cy="${by}" r="650" fill="url(#sc-portalAura)"/>`);

  // Estrelas (parte de cima do céu, até a altura dos cartões)
  for (let i = 0; i < 130; i++) {
    const x = R() * 1600;
    const y = R() * 470;
    const r = 0.8 + R() * 2.0;
    const col = R() < 0.25 ? '#ffe2a8' : R() < 0.5 ? '#bcd4ff' : '#ffffff';
    const op = 0.22 + R() * 0.62 * (1 - y / 620);
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${col}" opacity="${op.toFixed(2)}"/>`);
  }
  for (let i = 0; i < 14; i++) {
    const x = 640 + R() * 940;
    const y = 14 + R() * 410;
    parts.push(sparkle(x, y, 5 + R() * 7, '#fff4cf', { opacity: 0.5 + R() * 0.4 }));
  }

  // Explosão radial (estrela de raios irregulares) atrás do portal
  const burstRays = (cx, cy, n, rIn, rOut, seed) => {
    const B = rng(seed);
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / n;
      const tip = i % 2 === 0;
      const rr = tip ? rOut * (0.8 + B() * 0.36) : rIn * (0.88 + B() * 0.2);
      const j = (B() - 0.5) * (tip ? 0.14 : 0.06);
      pts.push(`${(cx + Math.cos(a + j) * rr).toFixed(1)} ${(cy + Math.sin(a + j) * rr).toFixed(1)}`);
    }
    return `M${pts.join(' L')} Z`;
  };
  parts.push(`<path d="${burstRays(bx, by, 13, 150 * k, 468 * k, 11)}" fill="#ff8a2a" opacity="0.3"/>`);
  parts.push(`<path d="${burstRays(bx, by, 13, 130 * k, 382 * k, 23)}" fill="#ffb43a" opacity="0.42"/>`);
  parts.push(`<path d="${burstRays(bx, by, 10, 110 * k, 292 * k, 37)}" fill="#ffd36b" opacity="0.55"/>`);
  parts.push(`<path d="${burstRays(bx, by, 8, 90 * k, 206 * k, 41)}" fill="#fff0b8" opacity="0.72"/>`);
  parts.push(`<circle cx="${bx}" cy="${by}" r="${(232 * k).toFixed(1)}" fill="none" stroke="#ffd36b" stroke-width="7" stroke-dasharray="22 30" stroke-linecap="round" opacity="0.6"/>`);
  parts.push(`<circle cx="${bx}" cy="${by}" r="${(178 * k).toFixed(1)}" fill="none" stroke="#fff3c4" stroke-width="4" stroke-dasharray="6 22" stroke-linecap="round" opacity="0.5"/>`);

  // Portal de cristal (anel âmbar) — Arena Voltaica
  parts.push(`<g transform="translate(${bx} ${by + 4})">`);
  parts.push('<ellipse rx="170" ry="179" fill="none" stroke="#ff9a2c" stroke-width="42" opacity="0.16"/>');
  parts.push('<ellipse rx="148" ry="156" fill="none" stroke="#ffb43a" stroke-width="20" opacity="0.22"/>');
  parts.push('<ellipse rx="125" ry="133" fill="url(#sc-portalCore)" stroke="url(#sc-ring)" stroke-width="15.5"/>');
  parts.push('<ellipse rx="125" ry="133" fill="none" stroke="#5a1c14" stroke-width="4.5" opacity="0.6"/>');
  parts.push('<ellipse rx="105" ry="114" fill="none" stroke="#fff3c4" stroke-width="3.6" stroke-dasharray="4 18" stroke-linecap="round" opacity="0.85"/>');
  parts.push('<ellipse rx="85" ry="94" fill="none" stroke="#ffe9ad" stroke-width="3" stroke-dasharray="3 15" stroke-linecap="round" opacity="0.6"/>');
  // cristal central
  parts.push('<g transform="translate(0 -1) scale(0.85)">');
  parts.push('<path d="M0 -92 L36 -12 L0 80 L-36 -12 Z" fill="#7a2408" stroke="#4a1204" stroke-width="9" stroke-linejoin="round"/>');
  parts.push('<path d="M0 -82 L29 -12 L0 68 L-29 -12 Z" fill="url(#sc-crystal)" stroke="#ffe9a8" stroke-width="3.6" stroke-linejoin="round"/>');
  parts.push('<path d="M0 -82 L29 -12 L0 68 Z" fill="#ff7a1a" opacity="0.34"/>');
  parts.push('<path d="M0 -82 L0 68" stroke="#fff6d0" stroke-width="3.6" opacity="0.8"/>');
  parts.push('<path d="M-29 -12 L29 -12" stroke="#fff6d0" stroke-width="3" opacity="0.65"/>');
  parts.push(sparkle(0, -34, 18, '#ffffff', { opacity: 0.9 }));
  parts.push('</g>');
  // satélites do anel
  const sat = [[-139, -43, 8.5], [131, 65, 10], [-60, 133, 7], [82, -128, 6.4], [148, -74, 5.7]];
  for (const [sx, sy, sr] of sat) {
    parts.push(`<circle cx="${sx}" cy="${sy}" r="${sr + 4}" fill="#ffb43a" opacity="0.35"/>`);
    parts.push(`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="#fff0b8" stroke="#b8541c" stroke-width="3"/>`);
  }
  parts.push('</g>');

  // Arcos de energia saindo do portal
  parts.push(`<path d="M${bx - 173} ${by - 14} Q${bx - 270} ${by - 88} ${bx - 372} ${by - 62}" fill="none" stroke="#ffb43a" stroke-width="7" stroke-linecap="round" opacity="0.55" stroke-dasharray="14 23"/>`);
  parts.push(`<path d="M${bx + 159} ${by - 80} Q${bx + 227} ${by - 136} ${bx + 278} ${by - 122}" fill="none" stroke="#ffb43a" stroke-width="7" stroke-linecap="round" opacity="0.5" stroke-dasharray="11 20"/>`);

  // Silhuetas de torres ao fundo (lado esquerdo calmo, atrás do rail/wordmark)
  const tower = (x, base, w, h, spire) => {
    let s = `<g fill="url(#sc-tower)">`;
    s += `<rect x="${x}" y="${base - h}" width="${w}" height="${h}" rx="${w * 0.06}"/>`;
    s += `<path d="M${x + w * 0.5} ${base - h - spire} L${x + w * 0.94} ${base - h} H${x + w * 0.06} Z"/>`;
    s += '</g>';
    for (let r = 0; r < Math.floor(h / 40); r++) {
      for (let c = 0; c < 2; c++) {
        if (R() < 0.42) {
          const wx = x + w * (0.26 + c * 0.34);
          const wy = base - h + 24 + r * 40;
          s += `<rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="${(w * 0.14).toFixed(1)}" height="${(w * 0.2).toFixed(1)}" rx="2" fill="#ffb648" opacity="${(0.4 + R() * 0.4).toFixed(2)}"/>`;
        }
      }
    }
    return s;
  };
  parts.push(tower(22, 472, 86, 252, 64));
  parts.push(tower(118, 472, 62, 176, 46));
  parts.push(tower(190, 472, 98, 268, 72));
  parts.push(tower(300, 472, 66, 192, 50));
  parts.push(tower(374, 472, 78, 228, 60));
  parts.push(tower(456, 472, 50, 136, 38));

  // Plataforma / piso da arena: o topo fica logo acima dos cartões e o
  // restante do piso some atrás deles; a frente escura reaparece no rodapé.
  parts.push('<path d="M 500 468 L 1600 428 L 1600 540 L 448 588 Z" fill="url(#sc-stoneTop)"/>');
  parts.push('<path d="M 0 468 L 500 464 L 448 588 L 330 900 L 0 900 Z" fill="url(#sc-stoneFront)"/>');
  parts.push('<path d="M 448 588 L 1600 540 L 1600 900 L 330 900 Z" fill="url(#sc-stoneFront)"/>');
  parts.push('<path d="M 448 588 L 1600 540" stroke="#5a6cd6" stroke-width="7" opacity="0.7"/>');
  parts.push('<path d="M 500 468 L 1600 428" stroke="#141a44" stroke-width="8" opacity="0.85"/>');
  parts.push('<path d="M 0 468 L 500 464" stroke="#2a3272" stroke-width="5" opacity="0.7"/>');
  parts.push('<path d="M 448 588 L 330 900" stroke="#2a3272" stroke-width="5" opacity="0.45"/>');
  // juntas do piso
  for (let i = 0; i < 10; i++) {
    const x0 = 536 + i * 114;
    const y0 = 588 - (x0 - 448) * (48 / 1152);
    parts.push(`<path d="M${x0.toFixed(1)} ${y0.toFixed(1)} L${(x0 - (x0 - 330) * 0.25).toFixed(1)} 900" stroke="#2f3a86" stroke-width="4" opacity="0.5"/>`);
  }
  parts.push('<path d="M 0 656 L 1600 600" stroke="#2f3a86" stroke-width="4" opacity="0.4"/>');
  parts.push('<path d="M 0 810 L 1600 746" stroke="#2f3a86" stroke-width="4" opacity="0.34"/>');
  // luz âmbar/roxa refletida no piso
  parts.push(`<ellipse cx="${bx}" cy="548" rx="420" ry="58" fill="#ff9a2c" opacity="0.22"/>`);
  parts.push('<ellipse cx="770" cy="566" rx="280" ry="44" fill="#7a4bff" opacity="0.15"/>');
  parts.push('<ellipse cx="1470" cy="884" rx="220" ry="34" fill="#ff9a2c" opacity="0.24"/>');
  parts.push('<ellipse cx="880" cy="892" rx="340" ry="26" fill="#ff9a2c" opacity="0.12"/>');

  // Sombras dos personagens sobre a plataforma (pés abaixo do topo dos cartões)
  parts.push('<ellipse cx="870" cy="524" rx="96" ry="19" fill="#040618" opacity="0.5"/>');
  parts.push('<ellipse cx="1075" cy="555" rx="166" ry="27" fill="#040618" opacity="0.58"/>');
  // Maga e Lançador ficam no fundo da plataforma, acima do topo dos cartões
  // (y < 469): os cartões mais estreitos não cortam mais os dois ao meio.
  parts.push('<ellipse cx="1352" cy="441" rx="88" ry="15" fill="#040618" opacity="0.5"/>');
  parts.push('<ellipse cx="1505" cy="441" rx="80" ry="14" fill="#040618" opacity="0.5"/>');

  // Boneco de Neve (à esquerda do grupo, jogando bolas de neve)
  parts.push(charGroup('neve', { cx: 870, cy: 408, s: 1.95, rot: -6, prefix: 'cN_' }));
  parts.push('<path d="M 767 537 Q 870 556 981 534" fill="none" stroke="#9fe6ff" stroke-width="9" stroke-linecap="round" opacity="0.55"/>');
  const snowball = (x, y, r) => {
    const sw = Math.max(4, r * 0.2);
    let s = `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#g-snowbomb)" stroke="#1d4f86" stroke-width="${sw.toFixed(1)}"/>`;
    s += `<path d="M${x - r * 0.56} ${y - r * 0.1} Q${x - r * 0.42} ${y - r * 0.56} ${x - r * 0.02} ${y - r * 0.62}" fill="none" stroke="#ffffff" stroke-width="${(r * 0.2).toFixed(1)}" stroke-linecap="round" opacity="0.85"/>`;
    s += `<path d="M${x + r + 12} ${y - 7} h-25 M${x + r + 26} ${y + 9} h-29 M${x + r + 13} ${y + 21} h-20" stroke="#d7f3ff" stroke-width="5" stroke-linecap="round" opacity="0.65"/>`;
    return s;
  };
  parts.push(snowball(722, 360, 25));
  parts.push(snowball(670, 400, 16));
  parts.push(snowflake(722, 462, 13, '#c9efff', 4.2, 0.8));
  parts.push(snowflake(1004, 148, 11, '#c9efff', 3.6, 0.7));

  // Maga (à direita do Robô, invocando o portal — no fundo da plataforma)
  parts.push(charGroup('maga', { cx: 1352, cy: 286, s: 2.4, rot: 3, prefix: 'cM_' }));
  parts.push('<circle cx="1365" cy="172" r="40" fill="#fff3b0" opacity="0.26"/>');
  parts.push(sparkle(1345, 101, 21, '#ffe6a8', { stroke: '#b8541c', sw: 3.2 }));
  parts.push(sparkle(1452, 196, 16, '#e7ccff', { stroke: '#7a4bff', sw: 2.8 }));

  // Lançador (à direita, com a granada na mão — no fundo da plataforma)
  const lx = 1505, ly = 302, lk = 2.15 / 1.42;
  parts.push(`<g transform="translate(${(lx + 50 * lk).toFixed(1)} ${(ly + 47 * lk).toFixed(1)}) rotate(-10) scale(${(0.835 * lk).toFixed(3)})">`);
  parts.push('<ellipse cx="0" cy="0" rx="25" ry="29" fill="#4f7a34" stroke="#10240c" stroke-width="7"/>');
  parts.push('<ellipse cx="0" cy="0" rx="25" ry="29" fill="#6ea34a" stroke="#10240c" stroke-width="3.6"/>');
  parts.push('<path d="M0 -26 V26 M-19 -18 Q-3 0 -21 16 M19 -18 Q3 0 21 16" stroke="#2f4f1c" stroke-width="3.6" fill="none" stroke-linecap="round"/>');
  parts.push('<rect x="-8" y="-38" width="16" height="13" rx="4" fill="#ffd257" stroke="#5a3a05" stroke-width="3.6"/>');
  parts.push('<path d="M0 -38 Q12 -51 26 -44" stroke="#ffcf5c" stroke-width="4.6" fill="none" stroke-linecap="round"/>');
  parts.push(sparkle(32, -50, 11, '#ffe27a', { stroke: '#ff8a1f', sw: 2.4 }));
  parts.push('</g>');
  parts.push(charGroup('lancador', { cx: lx, cy: ly, s: 2.15, rot: -4, prefix: 'cL_' }));

  // Robô (protagonista, gigante no centro) com a bomba na mão direita
  parts.push(charGroup('robo', { cx: 1075, cy: 371, s: 3.15, prefix: 'cR_' }));
  parts.push(bomb(1258, 388, 60, { rot: 8, fuse: true, spark: true }));

  // Canto direito livre (à direita dos cartões, x ≈ 1320..1600 em 16:9):
  // pilha de blocos da arena sobre a plataforma, com luz âmbar do portal.
  parts.push('<ellipse cx="1482" cy="546" rx="134" ry="17" fill="#040618" opacity="0.42"/>');
  parts.push('<ellipse cx="1488" cy="530" rx="112" ry="36" fill="url(#g-amberGlow)" opacity="0.46"/>');
  const arenaCube = (cx, cy, s, pal) => {
    const w = s, h = s * 0.42, v = s * 0.85;
    const top = `M${cx} ${(cy - h).toFixed(1)} L${(cx + w).toFixed(1)} ${cy} L${cx} ${(cy + h).toFixed(1)} L${(cx - w).toFixed(1)} ${cy} Z`;
    const left = `M${(cx - w).toFixed(1)} ${cy} L${cx} ${(cy + h).toFixed(1)} L${cx} ${(cy + h + v).toFixed(1)} L${(cx - w).toFixed(1)} ${(cy + v).toFixed(1)} Z`;
    const right = `M${(cx + w).toFixed(1)} ${cy} L${cx} ${(cy + h).toFixed(1)} L${cx} ${(cy + h + v).toFixed(1)} L${(cx + w).toFixed(1)} ${(cy + v).toFixed(1)} Z`;
    const sw = Math.max(3.2, s * 0.11);
    const g = [];
    g.push(`<path d="${left}" fill="${pal.left}" stroke="${pal.line}" stroke-width="${sw}" stroke-linejoin="round"/>`);
    g.push(`<path d="${right}" fill="${pal.right}" stroke="${pal.line}" stroke-width="${sw}" stroke-linejoin="round"/>`);
    g.push(`<path d="${top}" fill="${pal.top}" stroke="${pal.line}" stroke-width="${sw}" stroke-linejoin="round"/>`);
    // chanfro superior + brilho nas quinas
    g.push(`<path d="M${(cx - w * 0.56).toFixed(1)} ${cy} L${cx} ${(cy - h * 0.5).toFixed(1)} L${(cx + w * 0.56).toFixed(1)} ${cy}" fill="none" stroke="${pal.hi}" stroke-width="${(sw * 0.72).toFixed(1)}" stroke-linecap="round" opacity="0.85"/>`);
    g.push(`<path d="M${(cx - w * 0.08).toFixed(1)} ${(cy + h + 2).toFixed(1)} L${(cx - w * 0.08).toFixed(1)} ${(cy + h + v * 0.6).toFixed(1)}" stroke="${pal.hi}" stroke-width="${(sw * 0.62).toFixed(1)}" stroke-linecap="round" opacity="0.32"/>`);
    return g.join('');
  };
  const palBlkAmber = { top: '#ffcf88', hi: '#fff0cf', left: '#e2802f', right: '#a84e1b', line: '#3a1607' };
  const palBlkViolet = { top: '#b9a8ff', hi: '#e8e0ff', left: '#6a4fe0', right: '#402c9a', line: '#180f46' };
  parts.push(arenaCube(1552, 498, 36, palBlkViolet));
  parts.push(arenaCube(1544, 471.5, 24, palBlkAmber));
  parts.push(arenaCube(1445, 495, 42, palBlkAmber));
  parts.push(arenaCube(1435, 463.5, 28, palBlkViolet));
  parts.push(bomb(1388, 559, 21, { rot: -8 }));
  parts.push(sparkle(1572, 452, 11, '#ffe9a8', { opacity: 0.9 }));
  parts.push(sparkle(1392, 478, 9, '#fff3c4', { opacity: 0.8 }));

  // Primeiro plano: faixa que aparece ABAIXO da faixa de notícias / dica
  // (SVG y ~838..900 no desktop 16:9). Tudo cabe nessa faixa de ~56px.
  parts.push(brick(296, 850, 66, 52));
  parts.push(brick(358, 828, 62, 74));
  parts.push(brick(416, 864, 54, 38));
  parts.push(bomb(534, 876, 27, { rot: 8 }));
  parts.push(brick(688, 848, 66, 54));
  parts.push(brick(750, 826, 64, 76));
  parts.push(brick(810, 864, 54, 38));
  parts.push(bomb(906, 878, 29, { rot: -8 }));
  parts.push(bomb(990, 884, 23, { rot: 6 }));
  parts.push(brick(1072, 862, 58, 40));
  parts.push('<circle cx="1482" cy="884" r="130" fill="url(#g-amberGlow)"/>');
  parts.push(flame(1430, 906, 104, 92));
  parts.push(flame(1524, 906, 86, 76));
  parts.push(flame(1370, 906, 62, 62));
  parts.push(flame(1586, 902, 54, 54));
  parts.push(star5(1496, 854, 14, { fill: '#fff3b0', stroke: '#ff8a1f', sw: 3.5 }));

  // Brasas e faíscas flutuando
  const embers = [[760, 130, 4], [860, 80, 3.5], [1010, 60, 4], [1240, 74, 4], [1470, 54, 4], [1560, 150, 4], [560, 210, 3.5], [500, 330, 3.5], [690, 410, 3.5], [1196, 190, 4], [1340, 168, 3.5], [618, 862, 4], [856, 848, 4], [1168, 862, 4], [1290, 846, 3.5], [668, 884, 3.5], [1030, 844, 3.5]];
  for (const [ex, ey, er] of embers) {
    parts.push(`<circle cx="${ex}" cy="${ey}" r="${(er * 2.4).toFixed(1)}" fill="#ff9a2c" opacity="0.22"/>`);
    parts.push(`<circle cx="${ex}" cy="${ey}" r="${er}" fill="#ffd36b"/>`);
  }
  // brilhos
  parts.push(sparkle(1002, 118, 17, '#fff4cf', { opacity: 0.95 }));
  parts.push(sparkle(1392, 62, 15, '#fff4cf', { opacity: 0.9 }));
  parts.push(sparkle(1560, 210, 12, '#ffe9a8', { opacity: 0.85 }));
  parts.push(sparkle(640, 300, 13, '#e7ccff', { opacity: 0.85 }));
  parts.push(sparkle(842, 56, 11, '#d9c7ff', { opacity: 0.8 }));
  parts.push(sparkle(588, 846, 10, '#fff3c4', { opacity: 0.85 }));
  parts.push(sparkle(1206, 848, 10, '#ffe9a8', { opacity: 0.85 }));
  parts.push(sparkle(1330, 876, 9, '#d9c7ff', { opacity: 0.7 }));

  // Escurecimento do lado esquerdo + vinheta
  const extra = `<radialGradient id="sc-vignette" cx="70%" cy="30%" r="84%">
    <stop offset="0.64" stop-color="#040614" stop-opacity="0"/><stop offset="1" stop-color="#040614" stop-opacity="0.58"/>
  </radialGradient>`;
  if (!wide) {
    parts.push('<rect width="930" height="900" fill="url(#sc-leftFade)"/>');
    parts.push('<rect width="1600" height="900" fill="url(#sc-vignette)"/>');
    return writeSvg('hero-scene.svg', 1600, 900, '0 0 1600 900', parts.join('\n'), defs + extra);
  }
  // Ultrawide: a cena original mantém o fade (0..930) e a vinheta (0..1600),
  // e a extensão já entra com o tom escurecido equivalente à borda esquerda;
  // os props da extensão vêm por cima de tudo para ficarem vivos como os do
  // canto direito.
  parts.push('<rect width="930" height="900" fill="url(#sc-leftFade)"/>');
  parts.push('<rect width="1600" height="900" fill="url(#sc-vignette)"/>');
  const ext = buildHeroWideExt();
  return writeSvg('hero-wide.svg', 4200, 900, '-2600 0 4200 900', ext.back.concat(parts, ext.front).join('\n'), defs + extra);
}

// ---------------------------------------------------------------------------
// Personagem da faixa de notícias (band-lancador.svg — 220x260, fundo transparente)
// ---------------------------------------------------------------------------
function buildBandLancador() {
  const defs = `
  <radialGradient id="bl-halo" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffe9a8" stop-opacity="0.5"/><stop offset="0.6" stop-color="#ffb43a" stop-opacity="0.18"/><stop offset="1" stop-color="#ffb43a" stop-opacity="0"/>
  </radialGradient>`;
  const p = [];
  p.push('<circle cx="110" cy="136" r="108" fill="url(#bl-halo)"/>');
  p.push(charGroup('lancador', { cx: 110, cy: 136, s: 1.82, rot: 0, prefix: 'blL_' }));
  p.push(sparkle(18, 46, 13, '#fff0b8', { stroke: '#b8541c', sw: 2.4 }));
  p.push(sparkle(202, 72, 10, '#fff0b8'));
  p.push(sparkle(190, 22, 6, '#ffe6a8'));
  return writeSvg('band-lancador.svg', 220, 260, '0 0 220 260', p.join('\n'), defs);
}

// ---------------------------------------------------------------------------
// Fundo da faixa de notícias (band-bg.svg — 1400x250): noite roxa + sol
// laranja no centro + céu da cidade com janelas acesas à direita. O texto
// fica na metade esquerda (escura); o personagem e o botão, sobre o sol/cidade.
// ---------------------------------------------------------------------------
function buildBandBg() {
  const defs = `
  <linearGradient id="bb-sky" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#0c0b20"/><stop offset="0.3" stop-color="#12102a"/><stop offset="0.52" stop-color="#211233"/><stop offset="0.78" stop-color="#2a1638"/><stop offset="1" stop-color="#241333"/>
  </linearGradient>
  <radialGradient id="bb-glow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffb43a" stop-opacity="0.6"/><stop offset="0.48" stop-color="#f0681a" stop-opacity="0.3"/><stop offset="1" stop-color="#f0681a" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="bb-sun" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#fff3cc"/><stop offset="0.2" stop-color="#ffd069" stop-opacity="0.96"/><stop offset="0.44" stop-color="#ff9a2c" stop-opacity="0.88"/><stop offset="0.66" stop-color="#e0561c" stop-opacity="0.55"/><stop offset="0.84" stop-color="#7a2436" stop-opacity="0.24"/><stop offset="1" stop-color="#3a1638" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="bb-left" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#0a0920" stop-opacity="0.74"/><stop offset="0.34" stop-color="#0a0920" stop-opacity="0.3"/><stop offset="0.54" stop-color="#0a0920" stop-opacity="0"/>
  </linearGradient>`;
  const R = rng(707);
  const p = [];
  p.push('<rect width="1400" height="250" fill="url(#bb-sky)"/>');
  // estrelas
  for (let i = 0; i < 54; i++) {
    const x = R() * 1400, y = 6 + R() * 150, r = 0.7 + R() * 1.6;
    const col = R() < 0.4 ? '#ffe2a8' : '#dfe6ff';
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${col}" opacity="${(0.16 + R() * 0.4).toFixed(2)}"/>`);
  }
  // sol / brilho central
  const sx = 742, sy = 170;
  p.push(`<ellipse cx="${sx}" cy="${sy}" rx="580" ry="200" fill="url(#bb-glow)"/>`);
  p.push(`<circle cx="${sx}" cy="${sy}" r="304" fill="none" stroke="#ffcf70" stroke-width="4" stroke-dasharray="6 26" stroke-linecap="round" opacity="0.2"/>`);
  p.push(`<circle cx="${sx}" cy="${sy}" r="240" fill="none" stroke="#ffd98a" stroke-width="12" opacity="0.09"/>`);
  p.push(`<circle cx="${sx}" cy="${sy}" r="192" fill="url(#bb-sun)"/>`);
  // raios de luz diagonais bem suaves
  p.push(`<path d="M${sx} ${sy} L1290 -20 L1010 -20 Z" fill="#ffe2a8" opacity="0.045"/>`);
  p.push(`<path d="M${sx} ${sy} L420 -20 L210 -20 Z" fill="#ffe2a8" opacity="0.035"/>`);
  p.push(`<path d="M${sx} ${sy} L1400 120 L1400 210 Z" fill="#ffcf70" opacity="0.04"/>`);

  // skyline à direita (atrás do personagem / botão)
  const blds = [
    [836, 128, 52, '#1a0f2e'], [894, 96, 40, '#221338'], [940, 122, 58, '#1c1032'],
    [1004, 70, 46, '#2a1740'], [1056, 108, 38, '#201236'], [1100, 86, 54, '#2a1740'],
    [1160, 118, 42, '#1e1134'], [1208, 64, 58, '#301a46'], [1272, 104, 44, '#221338'],
    [1322, 82, 52, '#2b1842'], [1380, 114, 46, '#1d1132'],
  ];
  for (const [x, top, w, col] of blds) {
    p.push(`<rect x="${x}" y="${top}" width="${w}" height="${250 - top}" fill="${col}"/>`);
    p.push(`<rect x="${x}" y="${top}" width="${w}" height="5" fill="#ffffff" opacity="0.06"/>`);
  }
  // antenas
  p.push('<path d="M1027 70 V46 M1237 64 V38 M1348 82 V58" stroke="#2b1842" stroke-width="4" stroke-linecap="round"/>');
  p.push('<circle cx="1027" cy="44" r="4" fill="#ff7a6a"/><circle cx="1237" cy="36" r="4" fill="#ff7a6a"/>');
  // janelas acesas
  const winCols = ['#ffb648', '#ffb648', '#ffcf70', '#ff7ab0', '#7fd9ff'];
  for (const [x, top, w] of blds) {
    const cols = Math.max(1, Math.floor((w - 10) / 13));
    for (let row = 0; row < 9; row++) {
      for (let c = 0; c < cols; c++) {
        const wy = top + 16 + row * 22;
        if (wy > 236) continue;
        if (R() < 0.32) {
          const wx = x + 8 + c * 13;
          const col = winCols[Math.floor(R() * winCols.length)];
          p.push(`<rect x="${wx}" y="${wy}" width="6" height="10" rx="1.5" fill="${col}" opacity="${(0.5 + R() * 0.4).toFixed(2)}"/>`);
        }
      }
    }
  }
  // silhueta bem escura à esquerda (quase some no fade do texto)
  const leftB = [[26, 186, 48], [80, 162, 40], [126, 196, 54], [186, 174, 42], [234, 202, 46]];
  for (const [x, top, w] of leftB) {
    p.push(`<rect x="${x}" y="${top}" width="${w}" height="${250 - top}" fill="#171129"/>`);
    for (let i = 0; i < 3; i++) if (R() < 0.5) p.push(`<rect x="${x + 10 + i * 12}" y="${top + 16 + (i % 2) * 14}" width="6" height="9" rx="1.5" fill="#ffb648" opacity="0.26"/>`);
  }
  // chão
  p.push('<rect x="0" y="236" width="1400" height="14" fill="#0f0a22"/>');
  // brasas flutuando perto do sol
  for (let i = 0; i < 34; i++) {
    const x = 400 + R() * 640, y = 26 + R() * 200, r = 1.3 + R() * 2.6;
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r * 2.6).toFixed(1)}" fill="#ff9a2c" opacity="0.16"/>`);
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${R() < 0.5 ? '#ffd36b' : '#ffb43a'}" opacity="${(0.5 + R() * 0.4).toFixed(2)}"/>`);
  }
  // escurecimento da esquerda para o texto ficar sempre legível
  p.push('<rect width="920" height="250" fill="url(#bb-left)"/>');
  return writeSvg('band-bg.svg', 1400, 250, '0 0 1400 250', p.join('\n'), defs);
}

// ---------------------------------------------------------------------------
// Ilustrações dos cards de CTA (320x220, fundo transparente)
// ---------------------------------------------------------------------------
function buildCardCreate() {
  const defs = `
  <radialGradient id="cc-glow" cx="58%" cy="58%" r="60%">
    <stop offset="0" stop-color="#ffb43a" stop-opacity="0.62"/><stop offset="0.55" stop-color="#ff7a1a" stop-opacity="0.24"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/>
  </radialGradient>`;
  const p = [];
  // (sem retângulo de fundo: a arte é transparente e pousa sobre o cartão laranja)
  // chamas ao fundo
  p.push(flame(268, 196, 92, 112));
  p.push(flame(302, 206, 66, 86));
  p.push(flame(224, 162, 58, 72));
  // tijolos
  p.push(brick(226, 172, 70, 56));
  // Robô
  p.push(charGroup('robo', { cx: 118, cy: 132, s: 1.26, rot: -5, prefix: 'ccR_' }));
  // bomba grande na mão direita (a mão da arte aparece por baixo, segurando)
  p.push(bomb(210, 128, 40, { rot: 10 }));
  // brilhos
  p.push(sparkle(292, 52, 16, '#ffe9a8', { stroke: '#b8541c', sw: 2.4 }));
  p.push(sparkle(52, 46, 13, '#ffe9a8'));
  p.push(sparkle(48, 172, 9, '#ffd36b'));
  p.push(sparkle(166, 42, 8, '#fff3c4'));
  return writeSvg('card-create.svg', 320, 220, '0 0 320 220', p.join('\n'), defs);
}

function buildCardJoin() {
  const defs = `
  <radialGradient id="cj-glow" cx="52%" cy="56%" r="62%">
    <stop offset="0" stop-color="#4fb4ff" stop-opacity="0.62"/><stop offset="0.55" stop-color="#3a6bff" stop-opacity="0.24"/><stop offset="1" stop-color="#3a6bff" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="cj-ring" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#c9f1ff"/><stop offset="0.5" stop-color="#5cc0ff"/><stop offset="1" stop-color="#3a5bff"/>
  </linearGradient>
  <radialGradient id="cj-core" cx="50%" cy="46%" r="60%">
    <stop offset="0" stop-color="#9fe9ff"/><stop offset="0.6" stop-color="#2f6fe6"/><stop offset="1" stop-color="#141a6a"/>
  </radialGradient>`;
  const p = [];
  // (sem retângulo de fundo: a arte é transparente e pousa sobre o cartão azul)
  // portal
  p.push('<g transform="translate(176 112)">');
  p.push('<ellipse rx="92" ry="98" fill="none" stroke="#5cc0ff" stroke-width="20" opacity="0.16"/>');
  p.push('<ellipse rx="78" ry="84" fill="url(#cj-core)" stroke="url(#cj-ring)" stroke-width="12"/>');
  p.push('<ellipse rx="64" ry="70" fill="none" stroke="#e6f8ff" stroke-width="3" stroke-dasharray="3 14" stroke-linecap="round" opacity="0.85"/>');
  p.push('<ellipse rx="52" ry="58" fill="#0e1e5e" opacity="0.42"/>');
  p.push('</g>');
  // Lançador saindo do portal
  p.push(charGroup('lancador', { cx: 178, cy: 124, s: 1.24, prefix: 'cjL_' }));
  // setas de entrada à esquerda
  p.push('<path d="M18 108 H56 M40 92 L58 108 L40 124" fill="none" stroke="#9fe9ff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>');
  p.push('<path d="M4 134 H24" fill="none" stroke="#9fe9ff" stroke-width="6" stroke-linecap="round" opacity="0.6"/>');
  // Boneco de Neve espiando à direita
  p.push(charGroup('neve', { cx: 286, cy: 150, s: 0.94, rot: 7, prefix: 'cjN_' }));
  // brilhos
  p.push(sparkle(268, 42, 16, '#d6f4ff', { stroke: '#2a7ad6', sw: 2.4 }));
  p.push(sparkle(88, 40, 11, '#d6f4ff'));
  p.push(sparkle(34, 54, 8, '#b9e6ff'));
  p.push(sparkle(240, 190, 9, '#b9e6ff'));
  p.push(snowflake(126, 32, 9, '#c9efff', 2.8, 0.9));
  return writeSvg('card-join.svg', 320, 220, '0 0 320 220', p.join('\n'), defs);
}

// ---------------------------------------------------------------------------
// Fundos ilustrados dos 2 cards de destaque (1200x400, ~3:1 — a proporção do
// cartão; aplicados via background-size: cover). Cada cartão é um "cartaz"
// escuro com a cena do seu botão à direita (a ilustração transparente do
// card, card-create.svg / card-join.svg, pousa por cima) e o terço esquerdo
// escuro para o texto/ícone ficarem sempre legíveis:
//   card-create-bg.svg = arena sob os refletores: piso em perspectiva de
//     lajotas com blocos de tijolo e blocos voltaicos verdes, facho de luz
//     descendo do topo e brasas (âmbar/laranja).
//   card-join-bg.svg   = planeta azul com continentes, nuvens, brilho
//     atmosférico e anel orbital (atrás e na frente), estrelas e nebulosa
//     violeta (azul/ciano).
// ---------------------------------------------------------------------------
function isoCube(cx, cy, s, pal) {
  const w = s, h = s * 0.3, d = s * 0.52;
  const top = `M${cx} ${(cy - h).toFixed(1)} L${(cx + w).toFixed(1)} ${cy} L${cx} ${(cy + h).toFixed(1)} L${(cx - w).toFixed(1)} ${cy} Z`;
  const left = `M${(cx - w).toFixed(1)} ${cy} L${cx} ${(cy + h).toFixed(1)} L${cx} ${(cy + h + d).toFixed(1)} L${(cx - w).toFixed(1)} ${(cy + d).toFixed(1)} Z`;
  const right = `M${(cx + w).toFixed(1)} ${cy} L${cx} ${(cy + h).toFixed(1)} L${cx} ${(cy + h + d).toFixed(1)} L${(cx + w).toFixed(1)} ${(cy + d).toFixed(1)} Z`;
  const g = [];
  g.push(`<path d="${left}" fill="${pal.left}" stroke="${pal.line}" stroke-width="3.6" stroke-linejoin="round"/>`);
  g.push(`<path d="${right}" fill="${pal.right}" stroke="${pal.line}" stroke-width="3.6" stroke-linejoin="round"/>`);
  g.push(`<path d="${top}" fill="${pal.top}" stroke="${pal.line}" stroke-width="3.6" stroke-linejoin="round"/>`);
  g.push(`<path d="M${(cx - w * 0.6).toFixed(1)} ${(cy - h * 0.34).toFixed(1)} L${(cx - w * 0.05).toFixed(1)} ${(cy - h * 0.72).toFixed(1)} L${(cx + w * 0.46).toFixed(1)} ${(cy - h * 0.54).toFixed(1)}" fill="none" stroke="${pal.edge}" stroke-width="3" stroke-linecap="round" opacity="0.5"/>`);
  if (pal.bolt) {
    g.push(`<g transform="translate(${(cx - w * 0.5).toFixed(1)} ${(cy + h * 0.5 + d * 0.48).toFixed(1)}) scale(${(s / 46).toFixed(2)})">${boltShape(-6, -9, 12, 18, '#c6fff2')}</g>`);
  }
  return `<g>${g.join('')}</g>`;
}

function buildCardCreateBg() {
  const defs = `
  <linearGradient id="cb-base" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#0c0603"/><stop offset="0.28" stop-color="#160904"/><stop offset="0.46" stop-color="#261007"/><stop offset="0.62" stop-color="#451b09"/><stop offset="0.8" stop-color="#7c340e"/><stop offset="0.93" stop-color="#9a420f"/><stop offset="1" stop-color="#64280b"/>
  </linearGradient>
  <radialGradient id="cb-sky" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffe2a0" stop-opacity="0.78"/><stop offset="0.34" stop-color="#ffab3d" stop-opacity="0.46"/><stop offset="0.68" stop-color="#d95a10" stop-opacity="0.18"/><stop offset="1" stop-color="#d95a10" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="cb-hot" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#fff6d8" stop-opacity="0.95"/><stop offset="0.45" stop-color="#ffc45c" stop-opacity="0.5"/><stop offset="1" stop-color="#ff9a2c" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="cb-beam" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff0c0" stop-opacity="0.62"/><stop offset="0.5" stop-color="#ffbe5a" stop-opacity="0.24"/><stop offset="1" stop-color="#ff9a2c" stop-opacity="0.05"/>
  </linearGradient>
  <linearGradient id="cb-floor" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#b9541a"/><stop offset="0.45" stop-color="#8a3a10"/><stop offset="1" stop-color="#451a08"/>
  </linearGradient>
  <radialGradient id="cb-floorGlow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffd98a" stop-opacity="0.6"/><stop offset="0.55" stop-color="#ff9a2c" stop-opacity="0.22"/><stop offset="1" stop-color="#ff9a2c" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="cb-fadeL" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#000"/><stop offset="0.12" stop-color="#000"/><stop offset="0.66" stop-color="#fff"/><stop offset="1" stop-color="#fff"/>
  </linearGradient>
  <linearGradient id="cb-scrim" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#0b0503" stop-opacity="0.82"/><stop offset="0.22" stop-color="#0b0503" stop-opacity="0.68"/><stop offset="0.4" stop-color="#0b0503" stop-opacity="0.4"/><stop offset="0.52" stop-color="#0b0503" stop-opacity="0.14"/><stop offset="0.62" stop-color="#0b0503" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="cb-top" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0b0503" stop-opacity="0.58"/><stop offset="1" stop-color="#0b0503" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="cb-bot" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0b0503" stop-opacity="0"/><stop offset="1" stop-color="#0b0503" stop-opacity="0.56"/>
  </linearGradient>
  <mask id="cb-maskL" maskUnits="userSpaceOnUse" x="0" y="0" width="1200" height="400">
    <rect x="560" y="0" width="450" height="400" fill="url(#cb-fadeL)"/>
  </mask>`;
  const R = rng(8117);
  const p = [];
  // base escura + atmosfera quente da arena à direita
  p.push('<rect width="1200" height="400" fill="url(#cb-base)"/>');
  p.push('<ellipse cx="960" cy="238" rx="470" ry="255" fill="url(#cb-sky)" opacity="0.92"/>');
  // facho de luz descendo do topo sobre a arena
  p.push('<path d="M952 -24 L688 332 L1216 332 Z" fill="url(#cb-beam)" opacity="0.9"/>');
  p.push('<path d="M952 -24 L806 332 L1112 332 Z" fill="url(#cb-beam)" opacity="0.55"/>');
  p.push('<ellipse cx="952" cy="-4" rx="104" ry="40" fill="url(#cb-hot)"/>');
  p.push('<ellipse cx="952" cy="2" rx="40" ry="13" fill="#fff6d8" opacity="0.9"/>');
  // piso + blocos da arena (nascem do escuro à esquerda)
  p.push('<g mask="url(#cb-maskL)">');
  p.push('<path d="M560 400 V306 H1210 V400 Z" fill="url(#cb-floor)"/>');
  // lajotas em perspectiva
  const floorY = [306, 318, 334, 354, 380, 402];
  for (let r = 0; r < floorY.length - 1; r++) {
    const y0 = floorY[r], y1 = floorY[r + 1];
    const w = (yy) => 46 + (yy - 300) * 0.42;
    const w0 = w(y0), w1 = w(y1), off = r % 2 ? 0.5 : 0;
    for (let c = -11; c <= 10; c++) {
      const k = c + off;
      const xa0 = 930 + k * w0, xb0 = 930 + (k + 1) * w0;
      const xa1 = 930 + k * w1, xb1 = 930 + (k + 1) * w1;
      if (xb0 < 590 || xa1 > 1215) continue;
      const light = (c + r) % 2 === 0;
      p.push(`<path d="M${xa0.toFixed(1)} ${y0} L${xb0.toFixed(1)} ${y0} L${xb1.toFixed(1)} ${y1} L${xa1.toFixed(1)} ${y1} Z" fill="${light ? '#d86a1e' : '#6f2c0b'}" opacity="${light ? 0.52 : 0.5}"/>`);
    }
    p.push(`<path d="M580 ${y0} H1212" stroke="#ffd58a" stroke-width="2.2" opacity="${(0.2 - r * 0.025).toFixed(3)}"/>`);
  }
  p.push('<path d="M580 306 H1212" stroke="#ffd48a" stroke-width="3" opacity="0.34"/>');
  p.push('<ellipse cx="940" cy="336" rx="255" ry="36" fill="url(#cb-floorGlow)" opacity="0.85"/>');
  // blocos ao fundo, em silhueta (profundidade)
  const palSil = { top: '#6a3112', left: '#3a1a09', right: '#230e05', line: '#180903', edge: '#ffb45c' };
  p.push(isoCube(648, 300, 40, palSil));
  p.push(isoCube(706, 288, 50, palSil));
  p.push(isoCube(768, 300, 36, palSil));
  p.push(isoCube(1086, 292, 46, palSil));
  p.push(isoCube(1144, 282, 42, palSil));
  p.push(isoCube(1198, 296, 34, palSil));
  // blocos (tijolo + voltaicos verdes) sobre o piso
  const palBrick = { top: '#ffb85c', left: '#dd771f', right: '#9a4213', line: '#4a1d07', edge: '#ffe2a8' };
  const palTeal = { top: '#86e8cc', left: '#319f8a', right: '#1a6258', line: '#0c3a36', edge: '#d6fff4', bolt: true };
  const palDark = { top: '#b85a1c', left: '#6e2c0d', right: '#421806', line: '#2a0e04', edge: '#ffc172' };
  p.push(isoCube(714, 328, 44, palTeal));
  p.push(isoCube(780, 352, 36, palBrick));
  p.push(isoCube(650, 350, 30, palDark));
  p.push(isoCube(1128, 356, 38, palBrick));
  p.push(isoCube(1182, 336, 32, palTeal));
  p.push(isoCube(1066, 340, 26, palDark));
  p.push('</g>');
  // partículas: brasas e poeira subindo
  for (let i = 0; i < 54; i++) {
    const x = 120 + R() * 1060, y = 16 + R() * 360, r = 1 + R() * 2.1;
    const left = x < 600;
    if (left && R() < 0.62) continue;
    const op = left ? 0.2 + R() * 0.18 : 0.45 + R() * 0.42;
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r * 2.6).toFixed(1)}" fill="#ff9a2c" opacity="${(op * 0.3).toFixed(2)}"/>`);
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${R() < 0.5 ? '#ffe08a' : '#ffb43a'}" opacity="${op.toFixed(2)}"/>`);
  }
  // brilhos
  p.push(sparkle(770, 92, 11, '#fff3c8', { opacity: 0.85 }));
  p.push(sparkle(1126, 62, 13, '#fff3c8', { opacity: 0.8 }));
  p.push(sparkle(1090, 352, 9, '#ffe9a8', { opacity: 0.85 }));
  p.push(sparkle(836, 200, 8, '#fff3c8', { opacity: 0.6 }));
  p.push(sparkle(690, 268, 7, '#ffe9a8', { opacity: 0.6 }));
  p.push(sparkle(1184, 232, 8, '#ffd36b', { opacity: 0.7 }));
  p.push(sparkle(900, 58, 7, '#ffe9a8', { opacity: 0.6 }));
  // escurecimento da esquerda (texto) + vinhetas
  p.push('<rect width="1200" height="400" fill="url(#cb-scrim)"/>');
  p.push('<rect width="1200" height="90" fill="url(#cb-top)"/>');
  p.push('<rect y="300" width="1200" height="100" fill="url(#cb-bot)"/>');
  return writeSvg('card-create-bg.svg', 1200, 400, '0 0 1200 400', p.join('\n'), defs);
}

function buildCardJoinBg() {
  const defs = `
  <linearGradient id="jb-base" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#04061a"/><stop offset="0.3" stop-color="#070b28"/><stop offset="0.5" stop-color="#0b133c"/><stop offset="0.68" stop-color="#111e58"/><stop offset="0.84" stop-color="#182b7c"/><stop offset="1" stop-color="#0d184f"/>
  </linearGradient>
  <radialGradient id="jb-nebula" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#7d5cff" stop-opacity="0.5"/><stop offset="0.55" stop-color="#4a35c8" stop-opacity="0.18"/><stop offset="1" stop-color="#4a35c8" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="jb-nebulaB" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#3f8bff" stop-opacity="0.5"/><stop offset="0.6" stop-color="#2a55d8" stop-opacity="0.16"/><stop offset="1" stop-color="#2a55d8" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="jb-atmo" cx="50%" cy="50%" r="50%">
    <stop offset="0.76" stop-color="#5aa3ff" stop-opacity="0"/><stop offset="0.86" stop-color="#6fb4ff" stop-opacity="0.42"/><stop offset="0.94" stop-color="#3f7dff" stop-opacity="0.16"/><stop offset="1" stop-color="#3f7dff" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="jb-planet" cx="36%" cy="28%" r="82%">
    <stop offset="0" stop-color="#eaf9ff"/><stop offset="0.12" stop-color="#a6dcff"/><stop offset="0.3" stop-color="#62a8ff"/><stop offset="0.5" stop-color="#3273ee"/><stop offset="0.7" stop-color="#1c49c2"/><stop offset="0.88" stop-color="#112e8a"/><stop offset="1" stop-color="#0a1e5e"/>
  </radialGradient>
  <radialGradient id="jb-shade" cx="30%" cy="24%" r="86%">
    <stop offset="0" stop-color="#030a2a" stop-opacity="0"/><stop offset="0.56" stop-color="#030a2a" stop-opacity="0"/><stop offset="0.82" stop-color="#030a2a" stop-opacity="0.42"/><stop offset="1" stop-color="#030a2a" stop-opacity="0.82"/>
  </radialGradient>
  <radialGradient id="jb-spec" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.62"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="0.22"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="jb-ring" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#9fc4ff" stop-opacity="0.1"/><stop offset="0.22" stop-color="#bfd9ff" stop-opacity="0.55"/><stop offset="0.48" stop-color="#eaf6ff" stop-opacity="0.95"/><stop offset="0.76" stop-color="#a9c8ff" stop-opacity="0.6"/><stop offset="1" stop-color="#8fb0ff" stop-opacity="0.1"/>
  </linearGradient>
  <linearGradient id="jb-fadeL" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#000"/><stop offset="0.3" stop-color="#fff"/><stop offset="1" stop-color="#fff"/>
  </linearGradient>
  <linearGradient id="jb-scrim" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#020416" stop-opacity="0.86"/><stop offset="0.26" stop-color="#020416" stop-opacity="0.66"/><stop offset="0.44" stop-color="#020416" stop-opacity="0.34"/><stop offset="0.56" stop-color="#020416" stop-opacity="0.08"/><stop offset="0.66" stop-color="#020416" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="jb-top" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#020416" stop-opacity="0.5"/><stop offset="1" stop-color="#020416" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="jb-bot" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#020416" stop-opacity="0"/><stop offset="1" stop-color="#020416" stop-opacity="0.58"/>
  </linearGradient>
  <clipPath id="jb-clip"><circle cx="1022" cy="206" r="170"/></clipPath>
  <mask id="jb-maskL" maskUnits="userSpaceOnUse" x="0" y="0" width="1200" height="400">
    <rect x="738" y="0" width="520" height="400" fill="url(#jb-fadeL)"/>
  </mask>`;
  const R = rng(8129);
  const p = [];
  const cx = 1022, cy = 206, r = 170;
  p.push('<rect width="1200" height="400" fill="url(#jb-base)"/>');
  // nebulosas (violeta à esquerda do planeta, azul ao redor)
  p.push('<ellipse cx="470" cy="26" rx="440" ry="170" fill="url(#jb-nebula)" opacity="0.62"/>');
  p.push('<ellipse cx="1030" cy="210" rx="430" ry="270" fill="url(#jb-nebulaB)" opacity="0.9"/>');
  // estrelas (algumas atrás do planeta)
  for (let i = 0; i < 86; i++) {
    const x = R() * 1200, y = 4 + R() * 392, rr = 0.6 + R() * 1.45;
    const col = R() < 0.22 ? '#ffe2a8' : R() < 0.6 ? '#cfe8ff' : '#ffffff';
    const left = x < 620;
    if (left && R() < 0.45) continue;
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rr.toFixed(2)}" fill="${col}" opacity="${((left ? 0.14 : 0.3) + R() * (left ? 0.3 : 0.58)).toFixed(2)}"/>`);
  }
  // anel orbital — metade de trás (desenhada antes do planeta)
  p.push('<g transform="rotate(-16 1022 206)">');
  p.push(`<path d="M${cx - 252} ${cy} A252 50 0 0 1 ${cx + 252} ${cy}" fill="none" stroke="url(#jb-ring)" stroke-width="5" stroke-linecap="round" opacity="0.9"/>`);
  p.push('</g>');
  // planeta (com fade suave à esquerda)
  p.push('<g mask="url(#jb-maskL)">');
  p.push(`<circle cx="${cx}" cy="${cy}" r="${r + 12}" fill="url(#jb-atmo)"/>`);
  p.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#jb-planet)"/>`);
  p.push('<g clip-path="url(#jb-clip)">');
  // continentes (manchas orgânicas)
  p.push('<path d="M898 118 C 930 92 978 88 1002 106 C 1024 122 1018 148 994 156 C 970 164 958 186 934 184 C 906 182 880 150 898 118 Z" fill="#8fd0ff" opacity="0.5"/>');
  p.push('<path d="M1064 92 C 1102 82 1146 104 1152 136 C 1158 162 1130 172 1112 160 C 1094 148 1086 128 1066 122 C 1050 116 1048 98 1064 92 Z" fill="#9ad6ff" opacity="0.42"/>');
  p.push('<path d="M948 222 C 986 206 1034 214 1062 238 C 1090 262 1074 298 1032 306 C 990 314 946 290 936 260 C 930 242 934 230 948 222 Z" fill="#4d92f5" opacity="0.55"/>');
  p.push('<path d="M1108 210 C 1140 204 1174 224 1176 252 C 1178 278 1150 296 1122 286 C 1096 276 1088 246 1108 210 Z" fill="#3f80ea" opacity="0.5"/>');
  p.push('<path d="M866 210 C 886 202 902 218 898 240 C 894 262 874 268 862 252 C 852 238 854 218 866 210 Z" fill="#6aa9fb" opacity="0.4"/>');
  // nuvens/faixas claras
  p.push('<path d="M912 156 C 960 138 1010 150 1052 138 C 1074 132 1096 136 1114 146" fill="none" stroke="#eaf7ff" stroke-width="7" stroke-linecap="round" opacity="0.34"/>');
  p.push('<path d="M896 262 C 934 248 968 268 1002 262 C 1030 257 1048 244 1076 248" fill="none" stroke="#d6f0ff" stroke-width="6" stroke-linecap="round" opacity="0.26"/>');
  p.push('<path d="M1088 172 C 1120 166 1150 176 1168 196" fill="none" stroke="#eaf7ff" stroke-width="6" stroke-linecap="round" opacity="0.3"/>');
  // sombra do terminador (base/direita) + brilho especular
  p.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#jb-shade)"/>`);
  p.push('<ellipse cx="962" cy="112" rx="92" ry="44" fill="url(#jb-spec)" transform="rotate(-34 962 112)"/>');
  p.push('</g>');
  // luz na borda iluminada (limbo superior esquerdo → topo)
  p.push('<path d="M868 132 A170 170 0 0 1 1112 64" fill="none" stroke="#e2f6ff" stroke-width="5" stroke-linecap="round" opacity="0.55"/>');
  p.push('</g>');
  // anel orbital — metade da frente (cruza na frente do planeta) + luar no anel
  p.push('<g transform="rotate(-16 1022 206)">');
  p.push(`<path d="M${cx - 252} ${cy} A252 50 0 0 0 ${cx + 252} ${cy}" fill="none" stroke="url(#jb-ring)" stroke-width="5" stroke-linecap="round" opacity="0.95"/>`);
  p.push('</g>');
  const mAng = Math.PI - 0.5, mrx = 252, mry = 50;
  const mx0 = mrx * Math.cos(mAng), my0 = mry * Math.sin(mAng);
  const rot = (-16 * Math.PI) / 180;
  const mxo = cx + mx0 * Math.cos(rot) - my0 * Math.sin(rot);
  const myo = cy + mx0 * Math.sin(rot) + my0 * Math.cos(rot);
  p.push(`<circle cx="${mxo.toFixed(1)}" cy="${myo.toFixed(1)}" r="13" fill="#9fd0ff" opacity="0.3"/>`);
  p.push(`<circle cx="${mxo.toFixed(1)}" cy="${myo.toFixed(1)}" r="6.5" fill="#f2fbff"/>`);
  // brilhos e poeira
  p.push(sparkle(734, 76, 10, '#e6f4ff', { opacity: 0.8 }));
  p.push(sparkle(808, 310, 8, '#cfe8ff', { opacity: 0.7 }));
  p.push(sparkle(1182, 44, 12, '#eaf6ff', { opacity: 0.85 }));
  p.push(sparkle(666, 232, 7, '#cfe8ff', { opacity: 0.55 }));
  p.push(sparkle(1136, 356, 8, '#d6f0ff', { opacity: 0.75 }));
  p.push(sparkle(566, 138, 7, '#e6f4ff', { opacity: 0.45 }));
  p.push(sparkle(920, 38, 9, '#f2fbff', { opacity: 0.8 }));
  for (let i = 0; i < 26; i++) {
    const x = 640 + R() * 550, y = 10 + R() * 380, rr = 0.8 + R() * 1.3;
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(rr * 2.6).toFixed(1)}" fill="#6fb4ff" opacity="${(0.12 + R() * 0.12).toFixed(2)}"/>`);
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rr.toFixed(1)}" fill="#eaf6ff" opacity="${(0.4 + R() * 0.4).toFixed(2)}"/>`);
  }
  // escurecimento da esquerda (texto) + vinhetas
  p.push('<rect width="1200" height="400" fill="url(#jb-scrim)"/>');
  p.push('<rect width="1200" height="86" fill="url(#jb-top)"/>');
  p.push('<rect y="304" width="1200" height="96" fill="url(#jb-bot)"/>');
  return writeSvg('card-join-bg.svg', 1200, 400, '0 0 1200 400', p.join('\n'), defs);
}

// ---------------------------------------------------------------------------
// Dicas do dia (tip-01..20.svg — 220x220)
// ---------------------------------------------------------------------------
const THEMES = {
  robo: {
    bg0: '#3150b8', bg1: '#182a72', bg2: '#0a1036',
    glow: '#ffb43a', ring: '#7fb2ff', accent: '#ffcf5c',
  },
  neve: {
    bg0: '#2f7ac9', bg1: '#163d86', bg2: '#080f36',
    glow: '#8fe6ff', ring: '#bfeaff', accent: '#bfefff',
  },
  maga: {
    bg0: '#6a38cf', bg1: '#3a1c8e', bg2: '#140a3c',
    glow: '#ff8ad4', ring: '#c9a2ff', accent: '#ffd36b',
  },
  lancador: {
    bg0: '#1e7a63', bg1: '#12465a', bg2: '#081428',
    glow: '#ffd257', ring: '#8fe3b0', accent: '#ffd257',
  },
};

/** Moldura padrão das dicas: SEM cartão de fundo — só um halo suave da cor do
 *  personagem, raios bem leves e a sombra do chão, para o personagem pousar
 *  direto sobre o cartão "Dica do dia" (como um adesivo recortado). */
function tipFrame(theme, seed) {
  const t = THEMES[theme];
  const R = rng(seed);
  const p = [];
  p.push('<circle cx="110" cy="116" r="106" fill="url(#tf-halo)"/>');
  // raios suaves ao fundo
  p.push('<g opacity="0.07" fill="#ffffff">');
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + R() * 0.3;
    const x1 = 110 + Math.cos(a - 0.12) * 210;
    const y1 = 110 + Math.sin(a - 0.12) * 210;
    const x2 = 110 + Math.cos(a + 0.12) * 210;
    const y2 = 110 + Math.sin(a + 0.12) * 210;
    p.push(`<path d="M110 110 L${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} Z"/>`);
  }
  p.push('</g>');
  // bolinhas decorativas
  for (let i = 0; i < 9; i++) {
    const x = 22 + R() * 176;
    const y = 22 + R() * 168;
    p.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(1.3 + R() * 1.9).toFixed(1)}" fill="#ffe9c4" opacity="${(0.14 + R() * 0.22).toFixed(2)}"/>`);
  }
  // chão (elipse escura)
  p.push('<ellipse cx="110" cy="192" rx="76" ry="13" fill="#040618" opacity="0.4"/>');
  return p;
}

function tipDefs(theme) {
  const t = THEMES[theme];
  return `
  <radialGradient id="tf-halo" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="${t.glow}" stop-opacity="0.34"/><stop offset="0.6" stop-color="${t.glow}" stop-opacity="0.12"/><stop offset="1" stop-color="${t.glow}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="tf-glow" cx="50%" cy="50%" r="50%">
    <stop offset="0" stop-color="${t.glow}" stop-opacity="0.7"/><stop offset="0.6" stop-color="${t.glow}" stop-opacity="0.25"/><stop offset="1" stop-color="${t.glow}" stop-opacity="0"/>
  </radialGradient>`;
}

/** Cartão do Robô com o Campo de Força (escudo hexagonal). */
function tip01() {
  const p = tipFrame('robo', 101);
  p.push('<circle cx="150" cy="112" r="86" fill="url(#g-cyanGlow)"/>');
  p.push(charGroup('robo', { cx: 86, cy: 128, s: 1.38, rot: -4, prefix: 't1R_' }));
  // explosão batendo no escudo (à direita)
  p.push(flame(196, 128, 46, 58, {}));
  p.push(star5(196, 116, 11, { fill: '#fff3b0', stroke: '#b8541c', sw: 3 }));
  // escudo hexagonal
  const hx = 146, hy = 112, hr = 64;
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (i * 60 - 90);
    pts.push(`${(hx + Math.cos(a) * hr).toFixed(1)} ${(hy + Math.sin(a) * hr * 1.05).toFixed(1)}`);
  }
  const hex = 'M' + pts.join(' L') + ' Z';
  p.push(`<path d="${hex}" fill="#7fe6ff" opacity="0.26"/>`);
  p.push(`<path d="${hex}" fill="none" stroke="#05264a" stroke-width="11" stroke-linejoin="round" opacity="0.55"/>`);
  p.push(`<path d="${hex}" fill="none" stroke="#9fe9ff" stroke-width="6.5" stroke-linejoin="round"/>`);
  p.push(`<path d="${hex}" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round" opacity="0.8" transform="translate(${hx} ${hy}) scale(0.86) translate(${-hx} ${-hy})"/>`);
  p.push(`<path d="M98 84 Q116 70 140 66" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" opacity="0.75"/>`);
  p.push(sparkle(206, 66, 12, '#d6f4ff', { stroke: '#2a7ad6', sw: 2.2 }));
  p.push(sparkle(92, 46, 9, '#ffe9a8'));
  return p;
}

/** Robô Supercharged (eletricidade). */
function tip02() {
  const p = tipFrame('robo', 102);
  p.push('<circle cx="110" cy="114" r="98" fill="url(#tf-glow)"/>');
  // raios atrás
  p.push('<g opacity="0.95">');
  p.push(boltShape(152, 34, 34, 62, '#fff3a8', '#7a4a05', 5));
  p.push(boltShape(30, 60, 28, 52, '#fff3a8', '#7a4a05', 5));
  p.push(boltShape(168, 128, 26, 48, '#fff3a8', '#7a4a05', 5));
  p.push('</g>');
  p.push(charGroup('robo', { cx: 108, cy: 128, s: 1.46, rot: -3, prefix: 't2R_' }));
  // arco elétrico por cima (da antena para os lados)
  p.push('<path d="M108 44 L92 62 L108 70 L84 98" fill="none" stroke="#fff6b0" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>');
  p.push('<path d="M108 44 L120 60 L104 68 L132 96" fill="none" stroke="#fff6b0" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>');
  p.push('<path d="M108 44 L92 62 L108 70 L84 98" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>');
  p.push('<path d="M108 44 L120 60 L104 68 L132 96" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>');
  p.push(sparkle(110, 30, 16, '#fff8c9', { stroke: '#ffb02e', sw: 3 }));
  p.push(sparkle(46, 40, 10, '#fff3c4'));
  p.push(sparkle(184, 62, 9, '#fff3c4'));
  return p;
}

/** Robô + bomba extra (+bomba). */
function tip03() {
  const p = tipFrame('robo', 103);
  p.push('<circle cx="152" cy="132" r="80" fill="url(#tf-glow)"/>');
  p.push(charGroup('robo', { cx: 76, cy: 132, s: 1.36, rot: -3, prefix: 't3R_' }));
  // bombas extras
  p.push(bomb(150, 146, 34, { rot: -6 }));
  p.push(bomb(176, 96, 25, { rot: 10 }));
  // selo +
  p.push('<circle cx="178" cy="46" r="23" fill="#2a1204" opacity="0.5"/>');
  p.push('<circle cx="176" cy="44" r="22" fill="url(#g-amber)" stroke="#5a2c00" stroke-width="5"/>');
  p.push('<path d="M176 33 V55 M165 44 H187" stroke="#3a1c02" stroke-width="7" stroke-linecap="round"/>');
  p.push('<path d="M132 92 Q140 108 142 120" fill="none" stroke="#ffd36b" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 10"/>');
  p.push(sparkle(42, 52, 10, '#ffe9a8'));
  p.push(sparkle(196, 168, 8, '#ffe9a8'));
  return p;
}

/** Robô + alvo (bots e precisão). */
function tip04() {
  const p = tipFrame('robo', 104);
  p.push('<circle cx="158" cy="96" r="76" fill="url(#tf-glow)"/>');
  // alvo
  p.push('<g transform="translate(158 96)">');
  p.push('<circle r="52" fill="#fff6e8" stroke="#2a1206" stroke-width="6"/>');
  p.push('<circle r="40" fill="#ff5d4c" stroke="#2a1206" stroke-width="4"/>');
  p.push('<circle r="28" fill="#fff6e8" stroke="#2a1206" stroke-width="4"/>');
  p.push('<circle r="17" fill="#ff5d4c" stroke="#2a1206" stroke-width="4"/>');
  p.push('<circle r="6" fill="#ffd257" stroke="#2a1206" stroke-width="3"/>');
  p.push('</g>');
  // dardo cravado no centro
  p.push('<g transform="rotate(-38 158 96)"><rect x="154" y="6" width="8" height="90" rx="4" fill="#9fe6ff" stroke="#05264a" stroke-width="3.6"/><path d="M158 96 l-13 22 l13 -7 l13 7 Z" fill="#ffd257" stroke="#2a1206" stroke-width="3.4" stroke-linejoin="round"/></g>');
  p.push(charGroup('robo', { cx: 82, cy: 132, s: 1.34, rot: -4, prefix: 't4R_' }));
  // 3 pinguinhos de dificuldade
  p.push('<g transform="translate(0 0)">');
  p.push('<circle cx="146" cy="180" r="11" fill="#58e39a" stroke="#0c3a24" stroke-width="4"/>');
  p.push('<circle cx="172" cy="180" r="11" fill="#ffb02e" stroke="#5a2c00" stroke-width="4"/>');
  p.push('<circle cx="198" cy="180" r="11" fill="#ff5d4c" stroke="#4a0c10" stroke-width="4"/>');
  p.push('</g>');
  p.push(sparkle(40, 48, 10, '#ffe9a8'));
  return p;
}

/** Robô + troféu (objetivo: 3 pontos). */
function tip05() {
  const p = tipFrame('robo', 105);
  p.push('<circle cx="152" cy="112" r="86" fill="url(#tf-glow)"/>');
  p.push(charGroup('robo', { cx: 78, cy: 134, s: 1.38, rot: -4, prefix: 't5R_' }));
  // troféu
  const tx = 154, ty = 74;
  p.push('<g>');
  p.push(`<path d="M${tx - 34} ${ty} H${tx + 34} V${ty + 26} Q${tx + 34} ${ty + 60} ${tx + 18} ${ty + 66} V${ty + 82} H${tx - 18} V${ty + 66} Q${tx - 34} ${ty + 60} ${tx - 34} ${ty + 26} Z" fill="url(#g-gold)" stroke="#6b3a05" stroke-width="6" stroke-linejoin="round"/>`);
  p.push(`<path d="M${tx - 34} ${ty + 8} Q${tx - 60} ${ty + 12} ${tx - 56} ${ty + 36} Q${tx - 48} ${ty + 54} ${tx - 34} ${ty + 50}" fill="none" stroke="#6b3a05" stroke-width="10" stroke-linecap="round"/>`);
  p.push(`<path d="M${tx - 34} ${ty + 8} Q${tx - 60} ${ty + 12} ${tx - 56} ${ty + 36} Q${tx - 48} ${ty + 54} ${tx - 34} ${ty + 50}" fill="none" stroke="#ffcf5c" stroke-width="4.4" stroke-linecap="round"/>`);
  p.push(`<path d="M${tx + 34} ${ty + 8} Q${tx + 60} ${ty + 12} ${tx + 56} ${ty + 36} Q${tx + 48} ${ty + 54} ${tx + 34} ${ty + 50}" fill="none" stroke="#6b3a05" stroke-width="10" stroke-linecap="round"/>`);
  p.push(`<path d="M${tx + 34} ${ty + 8} Q${tx + 60} ${ty + 12} ${tx + 56} ${ty + 36} Q${tx + 48} ${ty + 54} ${tx + 34} ${ty + 50}" fill="none" stroke="#ffcf5c" stroke-width="4.4" stroke-linecap="round"/>`);
  p.push(star5(tx, ty + 32, 16, { fill: '#fff6cf', stroke: '#8a4a05', sw: 3.4 }));
  p.push(`<rect x="${tx - 14}" y="${ty + 80}" width="28" height="18" rx="4" fill="url(#g-gold)" stroke="#6b3a05" stroke-width="5"/>`);
  p.push(`<rect x="${tx - 34}" y="${ty + 96}" width="68" height="20" rx="7" fill="#3a2a14" stroke="#160e04" stroke-width="5"/>`);
  p.push(`<rect x="${tx - 26}" y="${ty + 100}" width="52" height="6" rx="3" fill="#ffcf5c" opacity="0.8"/>`);
  p.push('</g>');
  // 3 pontinhos dourados
  p.push(star5(116, 44, 12, {}));
  p.push(star5(140, 32, 9, {}));
  p.push(star5(164, 40, 8, {}));
  p.push(sparkle(202, 62, 10, '#fff3c4'));
  p.push(sparkle(96, 68, 8, '#fff3c4'));
  return p;
}

/** Neve + Toque Congelante (bomba congelada em cristal de gelo). */
function tip06() {
  const p = tipFrame('neve', 106);
  p.push('<circle cx="156" cy="132" r="84" fill="url(#g-cyanGlow)"/>');
  p.push(charGroup('neve', { cx: 74, cy: 132, s: 1.4, rot: -4, prefix: 't6N_' }));
  // cristal de gelo atrás da bomba
  const cx = 160, cy = 142;
  p.push(`<path d="M${cx} ${cy - 58} L${cx + 40} ${cy - 22} L${cx + 34} ${cy + 34} L${cx} ${cy + 56} L${cx - 34} ${cy + 34} L${cx - 40} ${cy - 22} Z" fill="#9fe6ff" fill-opacity="0.34" stroke="#1d5a96" stroke-width="8" stroke-linejoin="round"/>`);
  p.push(`<path d="M${cx} ${cy - 58} L${cx + 40} ${cy - 22} L${cx + 34} ${cy + 34} L${cx} ${cy + 56} L${cx - 34} ${cy + 34} L${cx - 40} ${cy - 22} Z" fill="none" stroke="#e6f9ff" stroke-width="3.4" stroke-linejoin="round"/>`);
  p.push(snowBomb(cx, cy + 4, 33, { rot: 6 }));
  // brilhos de gelo
  p.push(snowflake(cx + 43, cy - 46, 12, '#e6f9ff', 3.6, 0.95));
  p.push(snowflake(cx - 46, cy + 12, 9, '#d6f4ff', 3, 0.85));
  p.push(snowflake(96, 52, 11, '#d6f4ff', 3.4, 0.9));
  p.push(sparkle(190, 66, 9, '#ffffff'));
  // sopro gelado saindo do Neve
  p.push('<path d="M96 132 Q118 122 128 140 M100 112 Q118 100 130 106" fill="none" stroke="#d6f4ff" stroke-width="5" stroke-linecap="round" opacity="0.85"/>');
  return p;
}

/** Neve empurrando a bomba congelada (1 casa a cada 0,75 s). */
function tip07() {
  const p = tipFrame('neve', 107);
  p.push('<circle cx="154" cy="146" r="76" fill="url(#g-cyanGlow)"/>');
  // posição futura (fantasma) da bomba
  p.push('<g opacity="0.34"><circle cx="192" cy="152" r="26" fill="none" stroke="#d6f4ff" stroke-width="5" stroke-dasharray="7 9"/></g>');
  p.push(charGroup('neve', { cx: 68, cy: 132, s: 1.38, rot: 9, prefix: 't7N_' }));
  p.push(snowBomb(146, 152, 30, { rot: 4 }));
  // setas de empurrão
  p.push('<path d="M112 90 L150 78 M126 104 L164 92" fill="none" stroke="#fff3b0" stroke-width="6" stroke-linecap="round"/>');
  p.push('<path d="M144 68 L162 76 L148 92" fill="none" stroke="#fff3b0" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>');
  // poeirinha
  p.push('<circle cx="118" cy="176" r="7" fill="#d6f4ff" opacity="0.6"/><circle cx="132" cy="182" r="5" fill="#d6f4ff" opacity="0.5"/><circle cx="104" cy="182" r="5" fill="#d6f4ff" opacity="0.45"/>');
  p.push(snowflake(44, 56, 11, '#d6f4ff', 3.4, 0.9));
  p.push(snowflake(188, 60, 10, '#d6f4ff', 3.2, 0.85));
  p.push(sparkle(196, 112, 9, '#ffffff'));
  return p;
}

/** Neve protegido atrás dos tijolos (fogo bloqueado). */
function tip08() {
  const p = tipFrame('neve', 108);
  p.push('<circle cx="190" cy="110" r="60" fill="url(#g-redGlow)"/>');
  p.push(charGroup('neve', { cx: 68, cy: 136, s: 1.32, rot: -3, prefix: 't8N_' }));
  // parede de tijolos
  p.push(brick(120, 92, 46, 40));
  p.push(brick(120, 132, 46, 40));
  p.push(brick(120, 172 - 30, 46, 40));
  p.push(brick(164, 112, 46, 40));
  p.push(brick(164, 152, 46, 40));
  // chama batendo nos tijolos pela direita
  p.push(flame(200, 162, 46, 76));
  p.push(flame(204, 118, 34, 52));
  // faíscas do impacto
  p.push('<path d="M206 88 l10 -10 M214 100 l14 -2 M176 84 l-6 -10" stroke="#ffe27a" stroke-width="5" stroke-linecap="round"/>');
  p.push(sparkle(210, 70, 10, '#ffe9a8', { stroke: '#ff8a1f', sw: 2.2 }));
  p.push(sparkle(44, 50, 10, '#d6f4ff'));
  return p;
}

/** Neve contra a Rajada de Vento (Campos Gramados). */
function tip09() {
  const p = tipFrame('neve', 109);
  p.push('<circle cx="176" cy="110" r="80" fill="url(#g-cyanGlow)"/>');
  // moinho simplificado ao fundo (Campos Gramados)
  p.push('<g opacity="0.5" transform="translate(178 66)"><rect x="-7" y="-8" width="14" height="46" rx="4" fill="#1a3a3a"/><g stroke="#e6f9ff" stroke-width="6" stroke-linecap="round"><path d="M0 0 L-26 -22 M0 0 L26 -22 M0 0 L-26 22 M0 0 L26 22"/></g><circle r="6" fill="#ffd257"/></g>');
  p.push(charGroup('neve', { cx: 150, cy: 134, s: 1.42, rot: -14, prefix: 't9N_' }));
  // linhas de vento (da direita para a esquerda)
  p.push('<g fill="none" stroke="#e6f9ff" stroke-width="7" stroke-linecap="round" opacity="0.95">');
  p.push('<path d="M204 74 Q170 58 128 70 Q96 78 64 66"/>');
  p.push('<path d="M208 104 Q166 92 122 104 Q88 112 38 100"/>');
  p.push('<path d="M204 158 Q160 150 120 160 Q84 168 48 158"/>');
  p.push('</g>');
  p.push('<g fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" opacity="0.7">');
  p.push('<path d="M198 70 Q170 58 132 68"/><path d="M200 100 Q166 90 126 100"/><path d="M196 154 Q160 147 124 156"/>');
  p.push('</g>');
  // folhas voando
  p.push('<path d="M46 78 q10 -10 20 -4 q-10 10 -20 4z" fill="#8fe3a0" stroke="#0c3a24" stroke-width="3"/>');
  p.push('<path d="M62 140 q10 -10 20 -4 q-10 10 -20 4z" fill="#b7f08a" stroke="#0c3a24" stroke-width="3"/>');
  p.push('<path d="M26 116 h26 M20 128 h20 M30 94 h18" stroke="#e6f9ff" stroke-width="4" stroke-linecap="round" opacity="0.7"/>');
  p.push(sparkle(40, 48, 9, '#e6f9ff'));
  return p;
}

/** Neve e a borboleta ladra (Campos Gramados). */
function tip10() {
  const p = tipFrame('neve', 110);
  p.push('<circle cx="150" cy="84" r="72" fill="url(#g-greenGlow)"/>');
  p.push('<circle cx="150" cy="84" r="52" fill="url(#tf-glow)" opacity="0.6"/>');
  // grama
  p.push('<path d="M20 186 Q44 166 62 184 Q80 164 100 184 Q120 168 140 186" fill="none" stroke="#3fae6a" stroke-width="6" stroke-linecap="round" opacity="0.8"/>');
  p.push(charGroup('neve', { cx: 62, cy: 144, s: 1.26, rot: 4, prefix: 't10N_' }));
  // borboleta (asas coloridas) carregando a bomba
  const bx = 156, by = 78;
  p.push('<g transform="rotate(-10 156 78)">');
  // asas
  p.push(`<path d="M${bx} ${by} C${bx - 54} ${by - 56} ${bx - 62} ${by + 6} ${bx - 8} ${by + 12} Z" fill="#ff8ad4" stroke="#4a0c3a" stroke-width="5" stroke-linejoin="round"/>`);
  p.push(`<path d="M${bx} ${by} C${bx + 54} ${by - 56} ${bx + 62} ${by + 6} ${bx + 8} ${by + 12} Z" fill="#ffb43a" stroke="#4a2204" stroke-width="5" stroke-linejoin="round"/>`);
  p.push(`<path d="M${bx} ${by + 12} C${bx - 44} ${by + 30} ${bx - 34} ${by + 62} ${bx - 4} ${by + 30} Z" fill="#7fd8ff" stroke="#0c2a4a" stroke-width="5" stroke-linejoin="round"/>`);
  p.push(`<path d="M${bx} ${by + 12} C${bx + 44} ${by + 30} ${bx + 34} ${by + 62} ${bx + 4} ${by + 30} Z" fill="#b58cff" stroke="#2a0c5a" stroke-width="5" stroke-linejoin="round"/>`);
  // miolo
  p.push(`<rect x="${bx - 7}" y="${by - 14}" width="14" height="52" rx="7" fill="#2a1a44" stroke="#0c061c" stroke-width="4"/>`);
  p.push(`<circle cx="${bx}" cy="${by - 16}" r="11" fill="#2a1a44" stroke="#0c061c" stroke-width="4"/>`);
  p.push(`<path d="M${bx - 4} ${by - 26} Q${bx - 14} ${by - 40} ${bx - 20} ${by - 38} M${bx + 4} ${by - 26} Q${bx + 14} ${by - 40} ${bx + 20} ${by - 38}" fill="none" stroke="#2a1a44" stroke-width="4" stroke-linecap="round"/>`);
  p.push(`<circle cx="${bx - 4}" cy="${by - 18}" r="2.4" fill="#fff"/><circle cx="${bx + 4}" cy="${by - 18}" r="2.4" fill="#fff"/>`);
  p.push('</g>');
  // bomba pendurada
  p.push(bomb(bx + 4, by + 62, 24, { fuse: false, shadow: false }));
  p.push('<path d="M142 96 Q140 108 144 116 M168 94 Q172 106 166 116" fill="none" stroke="#2a1a44" stroke-width="4.4" stroke-linecap="round"/>');
  // rastro pontilhado
  p.push('<path d="M62 86 Q92 62 118 70" fill="none" stroke="#e6f9ff" stroke-width="5" stroke-linecap="round" stroke-dasharray="3 12" opacity="0.8"/>');
  p.push(sparkle(52, 50, 10, '#d6f4ff'));
  p.push(sparkle(204, 150, 9, '#ffe9a8'));
  return p;
}

/** Maga + Salto Arcano (portal roxo). */
function tip11() {
  const p = tipFrame('maga', 111);
  p.push('<circle cx="70" cy="154" r="82" fill="url(#g-violetGlow)"/>');
  // portal de origem (vórtice)
  p.push('<g transform="translate(64 156) rotate(-18)">');
  p.push('<ellipse rx="48" ry="15" fill="#2a0c66" stroke="#0c0420" stroke-width="8"/>');
  p.push('<ellipse rx="48" ry="15" fill="none" stroke="#b58cff" stroke-width="5"/>');
  p.push('<ellipse rx="30" ry="8" fill="none" stroke="#ffd36b" stroke-width="4" stroke-dasharray="6 9"/>');
  p.push('<ellipse rx="14" ry="4" fill="#fff3c4"/>');
  p.push('</g>');
  // vulto arcano no ponto de partida
  p.push('<g opacity="0.32"><ellipse cx="64" cy="128" rx="22" ry="30" fill="#c9a2ff"/><circle cx="64" cy="92" r="16" fill="#c9a2ff"/><path d="M46 84 L64 44 L82 84 Z" fill="#c9a2ff"/></g>');
  // Maga no ar
  p.push(charGroup('maga', { cx: 152, cy: 104, s: 1.4, rot: 10, prefix: 't11M_' }));
  // arco pontilhado do salto
  p.push('<path d="M84 110 Q106 34 154 48" fill="none" stroke="#ffe9a8" stroke-width="6" stroke-linecap="round" stroke-dasharray="3 14"/>');
  p.push('<path d="M140 36 L164 46 L148 66" fill="none" stroke="#ffe9a8" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>');
  // brilhos e estrelas
  p.push(sparkle(48, 50, 12, '#fff0c2', { stroke: '#8a4a05', sw: 2.2 }));
  p.push(sparkle(192, 162, 11, '#e7ccff', { stroke: '#5a2bd0', sw: 2.2 }));
  p.push(sparkle(106, 176, 9, '#ffd36b'));
  p.push(sparkle(198, 52, 8, '#e7ccff'));
  return p;
}

/** Maga + +alcance (chama grande). */
function tip12() {
  const p = tipFrame('maga', 112);
  p.push('<circle cx="150" cy="118" r="86" fill="url(#g-amberGlow)"/>');
  p.push(charGroup('maga', { cx: 74, cy: 136, s: 1.38, rot: -4, prefix: 't12M_' }));
  // chama grande
  p.push(flame(152, 176, 78, 128));
  p.push(flame(188, 176, 52, 88));
  p.push(flame(118, 176, 42, 70));
  // pilha de + alcance (3 selos)
  p.push('<g>');
  for (let i = 0; i < 3; i++) {
    const yy = 56 + i * 0;
    const xx = 168 + i * 0;
    void yy; void xx;
  }
  p.push('</g>');
  p.push('<g transform="translate(176 42)">');
  p.push('<circle r="17" fill="url(#g-amber)" stroke="#5a2c00" stroke-width="4.5"/>');
  p.push('<path d="M0 -8 V8 M-8 0 H8" stroke="#3a1c02" stroke-width="5.4" stroke-linecap="round"/>');
  p.push('</g>');
  p.push('<g transform="translate(200 68)"><circle r="12" fill="url(#g-amber)" stroke="#5a2c00" stroke-width="4"/><path d="M0 -5.5 V5.5 M-5.5 0 H5.5" stroke="#3a1c02" stroke-width="4" stroke-linecap="round"/></g>');
  p.push('<g transform="translate(186 92)"><circle r="9" fill="url(#g-amber)" stroke="#5a2c00" stroke-width="3.4"/><path d="M0 -4 V4 M-4 0 H4" stroke="#3a1c02" stroke-width="3.2" stroke-linecap="round"/></g>');
  // faíscas
  p.push('<path d="M152 52 l-8 -14 M170 56 l6 -14 M136 64 l-14 -8" stroke="#ffe27a" stroke-width="5" stroke-linecap="round"/>');
  p.push(sparkle(44, 54, 10, '#ffe9a8'));
  p.push(sparkle(116, 46, 8, '#ffe9a8'));
  return p;
}

/** Maga + NUKE (prévia ao vivo). */
function tip13() {
  const p = tipFrame('maga', 113);
  p.push('<circle cx="154" cy="110" r="86" fill="url(#g-redGlow)"/>');
  // círculo de alcance tracejado
  p.push('<circle cx="156" cy="108" r="74" fill="#ff6a5c" fill-opacity="0.14" stroke="#ff8a7a" stroke-width="5" stroke-dasharray="10 9" stroke-linecap="round"/>');
  p.push('<circle cx="156" cy="108" r="50" fill="none" stroke="#ffe27a" stroke-width="4" stroke-dasharray="4 9" opacity="0.85"/>');
  // anel de carga (0,45 s)
  p.push('<path d="M156 22 A86 86 0 1 1 84 64" fill="none" stroke="#ffd257" stroke-width="9" stroke-linecap="round"/>');
  p.push('<circle cx="84" cy="64" r="9" fill="#fff3c4" stroke="#b8541c" stroke-width="3"/>');
  // bomba nuclear simplificada
  const bx = 156, by = 118;
  p.push(`<circle cx="${bx}" cy="${by}" r="46" fill="url(#g-bomb)" stroke="#050812" stroke-width="8"/>`);
  p.push(`<ellipse cx="${bx - 16}" cy="${by - 18}" rx="12" ry="7" fill="#fff" opacity="0.26" transform="rotate(-32 ${bx - 16} ${by - 18})"/>`);
  // trevo de radiação
  p.push(`<g transform="translate(${bx} ${by})"><circle r="20" fill="#ffd257" stroke="#3a2204" stroke-width="4"/><g fill="#2a1604"><path d="M0 0 L-14 -11 A18 18 0 0 1 14 -11 Z" transform="rotate(0)"/><path d="M0 0 L-14 -11 A18 18 0 0 1 14 -11 Z" transform="rotate(120)"/><path d="M0 0 L-14 -11 A18 18 0 0 1 14 -11 Z" transform="rotate(240)"/></g><circle r="5.4" fill="#ffd257" stroke="#3a2204" stroke-width="3"/></g>`);
  // tampa
  p.push(`<rect x="${bx - 12}" y="${by - 58}" width="24" height="16" rx="5" fill="#3c465f" stroke="#050812" stroke-width="5"/>`);
  p.push(charGroup('maga', { cx: 68, cy: 140, s: 1.3, rot: -5, prefix: 't13M_' }));
  p.push(sparkle(46, 58, 11, '#ffe9a8'));
  p.push(sparkle(202, 60, 10, '#ffd36b', { stroke: '#b8541c', sw: 2 }));
  p.push(sparkle(44, 168, 8, '#e7ccff'));
  return p;
}

/** Maga + fechamento da arena em anéis. */
function tip14() {
  const p = tipFrame('maga', 114);
  p.push('<circle cx="110" cy="112" r="92" fill="url(#g-redGlow)" opacity="0.8"/>');
  // anel externo (vermelho, piscando) e área segura central
  p.push('<rect x="26" y="34" width="168" height="156" rx="22" fill="#ff5d4c" fill-opacity="0.16" stroke="#ff8a7a" stroke-width="6" stroke-dasharray="13 10" stroke-linecap="round"/>');
  p.push('<rect x="62" y="62" width="96" height="100" rx="16" fill="#160c44" fill-opacity="0.72" stroke="#ffcf5c" stroke-width="5"/>');
  p.push('<rect x="70" y="70" width="80" height="84" rx="11" fill="none" stroke="#ffe9a8" stroke-width="2.4" stroke-dasharray="5 7" opacity="0.7"/>');
  // setas apontando para o centro
  const arrow = (x, y, rot) => `<path d="M0 -11 L10 6 L3 6 L3 16 L-3 16 L-3 6 L-10 6 Z" fill="#ffd257" stroke="#5a2c00" stroke-width="3.4" stroke-linejoin="round" transform="translate(${x} ${y}) rotate(${rot})"/>`;
  p.push(arrow(110, 26, 180));
  p.push(arrow(110, 200, 0));
  p.push(arrow(20, 112, 90));
  p.push(arrow(202, 112, -90));
  // Maga no quadrado seguro
  p.push(charGroup('maga', { cx: 110, cy: 118, s: 1.14, rot: -2, prefix: 't14M_' }));
  // plaquinha de alerta
  p.push('<g transform="translate(182 44) rotate(12)"><path d="M0 -20 L19 14 H-19 Z" fill="#ffd257" stroke="#5a2c00" stroke-width="5" stroke-linejoin="round"/><rect x="-3" y="-8" width="6" height="12" rx="3" fill="#3a1c02"/><circle cy="9" r="3.4" fill="#3a1c02"/></g>');
  p.push(sparkle(44, 50, 9, '#ffe9a8'));
  p.push(sparkle(184, 152, 9, '#ffd36b'));
  return p;
}

/** Maga + relógio (tempo esgotado → empate com pontos). */
function tip15() {
  const p = tipFrame('maga', 115);
  p.push('<circle cx="158" cy="106" r="80" fill="url(#tf-glow)"/>');
  p.push(charGroup('maga', { cx: 72, cy: 136, s: 1.36, rot: -4, prefix: 't15M_' }));
  // relógio de despertador
  const cx = 158, cy = 112;
  p.push(`<circle cx="${cx - 32}" cy="${cy - 46}" r="17" fill="#ff8a7a" stroke="#2a1206" stroke-width="6"/>`);
  p.push(`<circle cx="${cx + 32}" cy="${cy - 46}" r="17" fill="#ff8a7a" stroke="#2a1206" stroke-width="6"/>`);
  p.push(`<rect x="${cx - 8}" y="${cy - 70}" width="16" height="18" rx="5" fill="#3a2a14" stroke="#2a1206" stroke-width="5"/>`);
  p.push(`<circle cx="${cx}" cy="${cy}" r="56" fill="#2a1a3c" stroke="#12061e" stroke-width="8"/>`);
  p.push(`<circle cx="${cx}" cy="${cy}" r="46" fill="#fff6e8" stroke="#5a2c00" stroke-width="4"/>`);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const r1 = i % 3 === 0 ? 36 : 40;
    p.push(`<path d="M${(cx + Math.sin(a) * r1).toFixed(1)} ${(cy - Math.cos(a) * r1).toFixed(1)} L${(cx + Math.sin(a) * 43).toFixed(1)} ${(cy - Math.cos(a) * 43).toFixed(1)}" stroke="${i % 3 === 0 ? '#3a1c02' : '#8a5a3a'}" stroke-width="${i % 3 === 0 ? 5 : 3}" stroke-linecap="round"/>`);
  }
  // ponteiros no 12 (tempo zerado)
  p.push(`<path d="M${cx} ${cy} V${cy - 32} M${cx} ${cy} L${cx + 24} ${cy}" stroke="#3a1c02" stroke-width="6" stroke-linecap="round"/>`);
  p.push(`<circle cx="${cx}" cy="${cy}" r="6" fill="#ff5d4c" stroke="#3a1c02" stroke-width="3"/>`);
  p.push(`<path d="M${cx - 26} ${cy + 58} l-10 12 M${cx + 26} ${cy + 58} l10 12" stroke="#3a2a14" stroke-width="7" stroke-linecap="round"/>`);
  // ponto de sobrevivente (+1)
  p.push('<g transform="translate(190 178)"><circle r="19" fill="url(#g-amber)" stroke="#5a2c00" stroke-width="5"/><path d="M0 -8 V8 M-8 0 H8" stroke="#3a1c02" stroke-width="5.6" stroke-linecap="round"/></g>');
  p.push(sparkle(42, 52, 10, '#e7ccff'));
  p.push(sparkle(206, 52, 9, '#ffe9a8'));
  return p;
}

/** Lançador arremessando por cima do tijolo (arco). */
function tip16() {
  const p = tipFrame('lancador', 116);
  p.push('<circle cx="120" cy="140" r="88" fill="url(#tf-glow)"/>');
  // tijolo no meio do caminho
  p.push(brick(104, 138, 44, 42));
  // alvo no chão
  p.push('<ellipse cx="176" cy="176" rx="26" ry="9" fill="#ffe08a" fill-opacity="0.3" stroke="#ffe08a" stroke-width="4" stroke-dasharray="6 6"/>');
  // arco pontilhado
  p.push('<path d="M86 104 Q140 22 188 158" fill="none" stroke="#ffe08a" stroke-width="6" stroke-linecap="round" stroke-dasharray="3 13"/>');
  p.push('<path d="M172 144 L190 166 L164 170" fill="none" stroke="#ffe08a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>');
  // marcadores de distância no chão
  p.push('<g fill="#bfeaff"><circle cx="92" cy="184" r="5"/><circle cx="122" cy="188" r="5"/><circle cx="152" cy="190" r="5"/></g>');
  // Lançador
  p.push(charGroup('lancador', { cx: 62, cy: 136, s: 1.38, rot: -5, prefix: 't16L_' }));
  // granada voando no arco
  p.push('<g transform="rotate(-28 132 62)"><ellipse cx="132" cy="66" rx="15" ry="18" fill="#6ea34a" stroke="#10240c" stroke-width="5"/><path d="M132 50 V82 M120 56 Q130 68 119 78 M144 56 Q134 68 145 78" stroke="#2f4f1c" stroke-width="2.6" fill="none"/><rect x="127" y="42" width="10" height="9" rx="3" fill="#ffd257" stroke="#5a3a05" stroke-width="3"/></g>');
  p.push(sparkle(50, 48, 9, '#ffe9a8'));
  p.push(sparkle(204, 52, 10, '#ffe9a8'));
  return p;
}

/** Lançador mirando: o pavio continua correndo (mínimo 1 s). */
function tip17() {
  const p = tipFrame('lancador', 117);
  p.push('<circle cx="156" cy="110" r="82" fill="url(#tf-glow)"/>');
  p.push(charGroup('lancador', { cx: 72, cy: 136, s: 1.4, rot: -3, prefix: 't17L_' }));
  // mira (retículo)
  const rx = 160, ry = 112;
  p.push(`<circle cx="${rx}" cy="${ry}" r="42" fill="#9fe9ff" fill-opacity="0.12" stroke="#05264a" stroke-width="9"/>`);
  p.push(`<circle cx="${rx}" cy="${ry}" r="42" fill="none" stroke="#9fe9ff" stroke-width="5"/>`);
  p.push(`<circle cx="${rx}" cy="${ry}" r="20" fill="none" stroke="#ffd257" stroke-width="4" stroke-dasharray="5 6"/>`);
  p.push(`<path d="M${rx} ${ry - 56} V${ry - 30} M${rx} ${ry + 30} V${ry + 56} M${rx - 56} ${ry} H${rx - 30} M${rx + 30} ${ry} H${rx + 56}" stroke="#9fe9ff" stroke-width="5.4" stroke-linecap="round"/>`);
  p.push(`<circle cx="${rx}" cy="${ry}" r="6" fill="#ff5d4c" stroke="#3a0c08" stroke-width="2.6"/>`);
  // cronômetro pequeno (1 s)
  p.push('<g transform="translate(182 48)">');
  p.push('<circle r="27" fill="#2a1a3c" stroke="#12061e" stroke-width="6"/>');
  p.push('<circle r="20" fill="#fff6e8" stroke="#5a2c00" stroke-width="3.4"/>');
  p.push('<path d="M0 0 V-12 M0 0 L11 5" stroke="#3a1c02" stroke-width="4.6" stroke-linecap="round"/>');
  p.push('<path d="M0 -20 A20 20 0 1 1 -19 -5" fill="none" stroke="#ffb02e" stroke-width="4.6" stroke-linecap="round"/>');
  p.push('<rect x="-4" y="-36" width="8" height="9" rx="2.5" fill="#3a2a14" stroke="#12061e" stroke-width="3.4"/>');
  p.push('</g>');
  // faísca do pavio
  p.push(sparkle(106, 96, 12, '#ffe27a', { stroke: '#ff8a1f', sw: 2.4 }));
  p.push(sparkle(44, 54, 9, '#ffe9a8'));
  p.push(sparkle(110, 172, 8, '#bfeaff'));
  return p;
}

/** Lançador + velocidade (3 riscos e relâmpago). */
function tip18() {
  const p = tipFrame('lancador', 118);
  p.push('<circle cx="118" cy="128" r="90" fill="url(#tf-glow)"/>');
  // linhas de velocidade atrás
  p.push('<g fill="none" stroke="#ffe08a" stroke-width="7" stroke-linecap="round" opacity="0.9">');
  p.push('<path d="M24 92 H64"/><path d="M16 122 H54"/><path d="M28 152 H70"/>');
  p.push('</g>');
  p.push('<g fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" opacity="0.55"><path d="M32 88 H58"/><path d="M24 118 H50"/><path d="M38 148 H62"/></g>');
  // nuvem de poeira
  p.push('<g fill="#d6f4ff" opacity="0.55"><circle cx="50" cy="178" r="13"/><circle cx="72" cy="184" r="10"/><circle cx="34" cy="184" r="8"/></g>');
  p.push(charGroup('lancador', { cx: 122, cy: 132, s: 1.46, rot: 8, prefix: 't18L_' }));
  // selo de relâmpago
  p.push('<g transform="translate(54 52)"><circle r="24" fill="url(#g-amber)" stroke="#5a2c00" stroke-width="5"/>' + boltShape(42, 36, 24, 34, '#3a1c02', 'none', 0) + '</g>');
  // chevrons
  p.push('<path d="M180 62 l14 14 -14 14 M198 62 l14 14 -14 14" fill="none" stroke="#ffe08a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>');
  p.push(sparkle(190, 148, 11, '#ffe9a8'));
  p.push(sparkle(176, 172, 8, '#bfeaff'));
  return p;
}

/** Lançador + Raio da Arena Voltaica (cruz branca de 5 casas). */
function tip19() {
  const p = tipFrame('lancador', 119);
  p.push('<circle cx="150" cy="110" r="86" fill="url(#g-cyanGlow)" opacity="0.7"/>');
  p.push('<circle cx="150" cy="110" r="70" fill="url(#tf-glow)" opacity="0.65"/>');
  // cruz de 5 casas (marcação branca)
  const cell = (x, y) => `<rect x="${x}" y="${y}" width="32" height="32" rx="8" fill="#ffffff" fill-opacity="0.26" stroke="#ffffff" stroke-width="4.4"/>`;
  p.push(cell(134, 68));
  p.push(cell(100, 102));
  p.push(cell(134, 102));
  p.push(cell(168, 102));
  p.push(cell(134, 136));
  p.push('<rect x="118" y="52" width="64" height="132" rx="14" fill="none" stroke="#bfefff" stroke-width="3" stroke-dasharray="7 8" opacity="0.85"/>');
  // raio caindo no centro
  p.push('<path d="M150 10 L126 62 L158 62 L128 150 L164 62 L136 62 L160 10 Z" fill="#fff3b0" stroke="#b8541c" stroke-width="7" stroke-linejoin="round"/>');
  p.push('<path d="M150 14 L132 58 L160 58 L134 134 L160 62 L140 62 L156 14 Z" fill="#fffbe6"/>');
  p.push(sparkle(150, 158, 16, '#ffffff', { stroke: '#3aa8ff', sw: 3 }));
  p.push(sparkle(104, 54, 10, '#ffffff'));
  p.push(sparkle(200, 72, 9, '#ffe9a8'));
  // Lançador correndo para longe
  p.push(charGroup('lancador', { cx: 58, cy: 142, s: 1.3, rot: -10, prefix: 't19L_' }));
  // linhas de fuga
  p.push('<path d="M84 118 h14 M82 138 h18 M86 158 h12" stroke="#d6f4ff" stroke-width="4.4" stroke-linecap="round" opacity="0.7"/>');
  return p;
}

/** Lançador + cadeado (salas Código e Privada). */
function tip20() {
  const p = tipFrame('lancador', 120);
  p.push('<circle cx="150" cy="110" r="80" fill="url(#tf-glow)"/>');
  // cadeado
  const lx = 152, ly = 104;
  p.push(`<path d="M${lx - 30} ${ly} V${ly - 24} A30 30 0 0 1 ${lx + 30} ${ly - 24} V${ly}" fill="none" stroke="#1c1206" stroke-width="16" stroke-linecap="round"/>`);
  p.push(`<path d="M${lx - 30} ${ly} V${ly - 24} A30 30 0 0 1 ${lx + 30} ${ly - 24} V${ly}" fill="none" stroke="#ffcf5c" stroke-width="9" stroke-linecap="round"/>`);
  p.push(`<rect x="${lx - 48}" y="${ly - 4}" width="96" height="78" rx="18" fill="url(#g-amber)" stroke="#4a2204" stroke-width="7"/>`);
  p.push(`<rect x="${lx - 39}" y="${ly + 5}" width="78" height="60" rx="12" fill="none" stroke="#fff3c4" stroke-width="2.6" opacity="0.6"/>`);
  p.push(`<circle cx="${lx}" cy="${ly + 28}" r="11" fill="#3a1c02"/><path d="M${lx} ${ly + 32} V${ly + 50}" stroke="#3a1c02" stroke-width="8" stroke-linecap="round"/>`);
  // chave dourada ao lado
  p.push('<g transform="rotate(-32 62 158)"><circle cx="50" cy="152" r="16" fill="url(#g-gold)" stroke="#4a2204" stroke-width="5.4"/><circle cx="50" cy="152" r="6" fill="#1c1206"/><rect x="64" y="147" width="42" height="10" rx="4" fill="url(#g-gold)" stroke="#4a2204" stroke-width="5"/><rect x="90" y="155" width="8" height="12" rx="2.6" fill="url(#g-gold)" stroke="#4a2204" stroke-width="4"/><rect x="100" y="155" width="7" height="10" rx="2.6" fill="url(#g-gold)" stroke="#4a2204" stroke-width="4"/></g>');
  p.push(charGroup('lancador', { cx: 60, cy: 128, s: 1.3, rot: -4, prefix: 't20L_' }));
  p.push(sparkle(46, 50, 10, '#ffe9a8'));
  p.push(sparkle(196, 54, 11, '#ffe9a8', { stroke: '#b8541c', sw: 2.2 }));
  p.push(sparkle(196, 164, 8, '#bfeaff'));
  return p;
}

// ---------------------------------------------------------------------------
// Geração
// ---------------------------------------------------------------------------
const TIPS = [
  { file: 'tip-01.svg', theme: 'robo', build: tip01 },
  { file: 'tip-02.svg', theme: 'robo', build: tip02 },
  { file: 'tip-03.svg', theme: 'robo', build: tip03 },
  { file: 'tip-04.svg', theme: 'robo', build: tip04 },
  { file: 'tip-05.svg', theme: 'robo', build: tip05 },
  { file: 'tip-06.svg', theme: 'neve', build: tip06 },
  { file: 'tip-07.svg', theme: 'neve', build: tip07 },
  { file: 'tip-08.svg', theme: 'neve', build: tip08 },
  { file: 'tip-09.svg', theme: 'neve', build: tip09 },
  { file: 'tip-10.svg', theme: 'neve', build: tip10 },
  { file: 'tip-11.svg', theme: 'maga', build: tip11 },
  { file: 'tip-12.svg', theme: 'maga', build: tip12 },
  { file: 'tip-13.svg', theme: 'maga', build: tip13 },
  { file: 'tip-14.svg', theme: 'maga', build: tip14 },
  { file: 'tip-15.svg', theme: 'maga', build: tip15 },
  { file: 'tip-16.svg', theme: 'lancador', build: tip16 },
  { file: 'tip-17.svg', theme: 'lancador', build: tip17 },
  { file: 'tip-18.svg', theme: 'lancador', build: tip18 },
  { file: 'tip-19.svg', theme: 'lancador', build: tip19 },
  { file: 'tip-20.svg', theme: 'lancador', build: tip20 },
];

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const report = [];
  report.push(['card-create.svg', buildCardCreate()]);
  report.push(['card-join.svg', buildCardJoin()]);
  report.push(['card-create-bg.svg', buildCardCreateBg()]);
  report.push(['card-join-bg.svg', buildCardJoinBg()]);
  report.push(['band-lancador.svg', buildBandLancador()]);
  report.push(['band-bg.svg', buildBandBg()]);
  for (const t of TIPS) {
    const body = t.build().join('\n');
    const bytes = writeSvg(t.file, 220, 220, '0 0 220 220', body, tipDefs(t.theme));
    report.push([t.file, bytes]);
  }
  let total = 0;
  for (const [name, bytes] of report) {
    total += bytes;
    console.log(String(bytes).padStart(7) + '  ' + name);
  }
  console.log(String(total).padStart(7) + '  total (' + report.length + ' arquivos)');
}

main();
