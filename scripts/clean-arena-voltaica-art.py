# -*- coding: utf-8 -*-
"""
Limpa a arte de partida da Arena Voltaica (ultrawide 2048x864 e retrato
1080x1920):

  1. remove TODOS os raios/arcos elétricos estáticos do céu (difusão suave do
     céu nas áreas abertas e inpaint local onde o raio cruza estruturas);
  2. remove a gema âmbar pintada no topo central (com os anéis e o clarão) e
     reconstrói céu, borda e o santuário das asas de cristal vazio;
  3. remove as gemas pintadas secundárias (torre direita e roda/moinho no
     ultrawide; dois pedestais no retrato) — elas passam a ser animadas pelo
     MapFx (public/game.js);
  4. recorta os destroços flutuantes (pedras, lajes de runas e plataformas)
     como sprites em `fx/debris-sheet.webp` e limpa o fundo atrás deles —
     eles também passam a flutuar animados pelo MapFx.

Uso: py scripts/clean-arena-voltaica-art.py

Entrada: originais do commit HEAD (git show HEAD:public/assets/maps/arena-voltaica/...).
Saída:
  public/assets/maps/arena-voltaica/match-ultrawide.jpg  (2048x864, JPG)
  public/assets/maps/arena-voltaica/match-portrait.jpg   (1080x1920, JPG)
  public/assets/maps/arena-voltaica/fx/debris-sheet.webp (atlas RGBA)
  <tmp>/debris_meta.json  (metadados dos sprites p/ shared/maps.js e theme.json)

Determinístico (seeds fixas; céu/estrelas procedurais + seamlessClone nas
bordas da máscara do topo para casar cor com a arte ao redor).
"""
import io
import json
import math
import os
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP_DIR = os.path.join(ROOT, 'public', 'assets', 'maps', 'arena-voltaica')
FX_DIR = os.path.join(MAP_DIR, 'fx')
REL_WIDE = 'public/assets/maps/arena-voltaica/match-ultrawide.jpg'
REL_PORTRAIT = 'public/assets/maps/arena-voltaica/match-portrait.jpg'


def load_original(rel, fallback_name):
    """Lê o original do HEAD do git (a arte atual já está limpa)."""
    try:
        data = subprocess.check_output(['git', 'show', 'HEAD:' + rel], cwd=ROOT, stderr=subprocess.DEVNULL)
        return Image.open(io.BytesIO(data)).convert('RGB')
    except Exception as exc:  # sem git: usa o arquivo atual (pode já estar limpo)
        print('aviso: git show falhou (%s); usando %s atual' % (exc.__class__.__name__, fallback_name))
        return Image.open(os.path.join(MAP_DIR, fallback_name)).convert('RGB')


# ===========================================================================
# Céu procedural (usado no patch do topo central)
# ===========================================================================
def gradient_array(stops, yy):
    ys = np.array([s[0] for s in stops], np.float32)
    cs = np.array([s[1] for s in stops], np.float32)
    out = np.zeros((len(yy), 3), np.float32)
    for ch in range(3):
        out[:, ch] = np.interp(yy, ys, cs[:, ch])
    return out


def noise_field(h, w, scale, rng, amp):
    small = rng.normal(0, 1, (max(2, h // scale + 2), max(2, w // scale + 2))).astype(np.float32)
    big = cv2.resize(small, (w, h), interpolation=cv2.INTER_CUBIC)
    return big * amp


def make_sky(bx0, by0, bw, bh, S, stops, seed, tint_center=None, star_count=30, sparkle_count=4):
    """Céu índigo/violeta com nebulosa suave, estrelas e alguns brilhos em cruz."""
    H, W = bh * S, bw * S
    rng = np.random.default_rng(seed)
    yy_full = (np.arange(H, dtype=np.float32) / S) + by0
    col = gradient_array(stops, yy_full)
    arr = np.repeat(col[:, None, :], W, axis=1).copy()
    xx_full = (np.arange(W, dtype=np.float32) / S) + bx0
    if tint_center:
        cx, cy, sx, sy, rgb = tint_center
        gx = np.exp(-((xx_full - cx) ** 2) / (2 * sx * sx))[None, :]
        gy = np.exp(-((yy_full - cy) ** 2) / (2 * sy * sy))[:, None]
        g = gx * gy
        for ch in range(3):
            arr[:, :, ch] += g * rgb[ch]
    for scale, amp in [(60, 3.0), (22, 2.0), (8, 1.3), (3, 0.8)]:
        n = noise_field(H, W, scale * S, rng, amp)
        arr[:, :, 0] += n * 0.9
        arr[:, :, 1] += n * 0.7
        arr[:, :, 2] += n * 1.2
    arr = np.clip(arr, 0, 255)
    layer = Image.fromarray(np.dstack([arr, np.full((H, W), 255, np.float32)]).astype(np.uint8), 'RGBA')
    st = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(st)
    y_hi = min(by0 + bh * 0.82, 330 if bh > 300 else by0 + bh * 0.82)
    for _ in range(star_count):
        x = rng.uniform(bx0 + 10, bx0 + bw - 10)
        y = rng.uniform(by0 + 2, max(by0 + 4, y_hi))
        r = rng.uniform(0.35, 1.15)
        a = int(rng.uniform(55, 185))
        colst = (int(rng.uniform(190, 240)), int(rng.uniform(190, 230)), 255, a)
        X, Y, R = (x - bx0) * S, (y - by0) * S, r * S
        d.ellipse((X - R, Y - R, X + R, Y + R), fill=colst)
    for _ in range(sparkle_count):
        x = rng.uniform(bx0 + 25, bx0 + bw - 25)
        y = rng.uniform(by0 + 14, min(by0 + bh * 0.55, 300 if bh > 300 else by0 + bh * 0.55))
        X, Y, r = (x - bx0) * S, (y - by0) * S, rng.uniform(2.4, 4.2) * S
        d.line((X - r, Y, X + r, Y), fill=(225, 220, 255, 150), width=max(1, int(S * 0.7)))
        d.line((X, Y - r, X, Y + r), fill=(225, 220, 255, 150), width=max(1, int(S * 0.7)))
        d.ellipse((X - 1.3 * S, Y - 1.3 * S, X + 1.3 * S, Y + 1.3 * S), fill=(255, 250, 255, 230))
    gl = st.filter(ImageFilter.GaussianBlur(2.2 * S))
    layer = Image.alpha_composite(layer, gl)
    return Image.alpha_composite(layer, st)


def gradient_poly(layer, pts, ctop, cbot, atop=255, abot=255):
    W, H = layer.size
    mask = Image.new('L', (W, H), 0)
    ImageDraw.Draw(mask).polygon(pts, fill=255)
    ys = [p[1] for p in pts]
    ymin, ymax = min(ys), max(ys)
    if ymax - ymin < 1:
        ymax = ymin + 1
    t = np.clip((np.arange(H, dtype=np.float32) - ymin) / (ymax - ymin), 0, 1)[:, None]
    rgb = np.zeros((H, W, 4), np.float32)
    for ch in range(3):
        rgb[:, :, ch] = ctop[ch] + (cbot[ch] - ctop[ch]) * t
    rgb[:, :, 3] = atop + (abot - atop) * t
    g = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), 'RGBA')
    g.putalpha(Image.fromarray((np.asarray(mask, dtype=np.float32) * np.asarray(g.split()[3], dtype=np.float32) / 255).astype(np.uint8), 'L'))
    layer.alpha_composite(g)


def build_rim(bx0, by0, bw, bh, S, spec, ic, glow):
    """Reconstrói o arco da borda da arena (perfil azul/lilás + trilho dourado)."""
    H, W = bh * S, bw * S
    xs = (np.arange(W, dtype=np.float32) + 0.5) / S + bx0
    ys = (np.arange(H, dtype=np.float32) + 0.5) / S + by0
    X = xs[None, :]
    Y = ys[:, None]
    d = Y - spec['y0'](X)
    stops = spec['rim_profile']
    ds = np.array([s[0] for s in stops], np.float32)
    df = d.ravel()
    rgb = np.stack([np.interp(df, ds, np.array([s[1][c] for s in stops], np.float32)) for c in range(3)], axis=1).reshape(H, W, 3)
    al = np.interp(df, ds, np.array([s[2] for s in stops], np.float32)).reshape(H, W)
    period, phase, seamw, dark = spec['seams']
    rel = (X - phase) % period
    seam = np.clip(1 - np.abs(rel - seamw / 2) / (seamw / 2 + 0.01), 0, 1)
    pan = np.floor((X - phase) / period)
    panvar = 1 + 0.10 * np.sin(pan * 2.37 + 0.7)
    mask = (d > 1.8) & (d < spec['gold_lo'] - 0.6)
    rgb = np.where(mask[:, :, None], rgb * panvar[:, :, None] * (1 - (1 - dark) * seam[:, :, None] * 0.82), rgb)
    rim_end = spec['rim_end']
    inter_a = np.clip((d - rim_end) / 3.0, 0, 1)
    ys_st = np.array([s[0] for s in ic], np.float32)
    cs_st = np.array([s[1] for s in ic], np.float32)
    inter_rgb = np.zeros((H, W, 3), np.float32)
    for ch in range(3):
        inter_rgb[:, :, ch] = np.interp(ys, ys_st, cs_st[:, ch])[:, None]
    rng = np.random.default_rng(909)
    rgb = np.clip(rgb + rng.normal(0, 1.5, (H, W, 1)), 0, 255)
    inter_rgb = np.clip(inter_rgb + rng.normal(0, 1.2, (H, W, 1)), 0, 255)
    final_rgb = rgb * (1 - inter_a[:, :, None]) + inter_rgb * inter_a[:, :, None]
    final_a = np.maximum(al, inter_a)
    img = Image.fromarray(np.clip(np.dstack([final_rgb, final_a * 255]), 0, 255).astype(np.uint8), 'RGBA')
    gl = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    dg = ImageDraw.Draw(gl)
    gx = np.linspace(bx0, bx0 + bw, 240)
    pts = [((x - bx0) * S, (spec['y0'](np.float32(x)) - by0) * S) for x in gx]
    dg.line(pts, fill=glow[0], width=max(2, int(glow[1] * S)), joint='curve')
    gl = gl.filter(ImageFilter.GaussianBlur(glow[2] * S))
    return Image.alpha_composite(img, gl)


def draw_shrine(layer, bx0, by0, S, spec):
    """Santuário vazio: base/altar, asas de cristal facetadas, runas e soquete."""
    W, H = layer.size

    def P(p):
        return ((p[0] - bx0) * S, (p[1] - by0) * S)

    def line(d, pts, fill, width, cap=True):
        xy = [P(p) for p in pts]
        w = max(1, int(round(width * S)))
        d.line(xy, fill=fill, width=w, joint='curve')
        if cap:
            r = w / 2
            for X, Y in xy:
                d.ellipse((X - r, Y - r, X + r, Y + r), fill=fill)

    def poly(d, pts, fill):
        d.polygon([P(p) for p in pts], fill=fill)

    def diamond(cx, cy, r, stroke, fill=None, w=1.6, inner=True):
        pts = [(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)]
        l = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        dd = ImageDraw.Draw(l)
        if fill:
            poly(dd, pts, fill)
        line(dd, pts + [pts[0]], stroke, w, False)
        if inner:
            r2 = r * 0.38
            p2 = [(cx, cy - r2), (cx + r2, cy), (cx, cy + r2), (cx - r2, cy)]
            line(dd, p2 + [p2[0]], stroke, w * 0.75, False)
        layer.alpha_composite(l)

    sp = spec
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    dg = ImageDraw.Draw(glow)
    bx = sp['base']
    xl = min(p[0] for p in bx)
    xr = max(p[0] for p in bx)
    ytop = min(p[1] for p in bx)
    ybot = max(p[1] for p in bx)
    dg.rectangle((P((xl + 12, ytop + 2))[0], P((xl + 12, ytop + 2))[1],
                  P((xr - 12, ybot - 2))[0], P((xr - 12, ybot - 2))[1]), fill=(255, 175, 80, 55))
    layer.alpha_composite(glow.filter(ImageFilter.GaussianBlur(5 * S)))
    gradient_poly(layer, [P(p) for p in bx], (70, 62, 124), (36, 29, 68))
    d = ImageDraw.Draw(layer)
    for pts, col in sp.get('base_blocks', []):
        poly(d, [P(p) for p in pts], col)
    line(d, [(xl + 3, ytop + 0.6), (xr - 3, ytop + 0.6)], (152, 152, 222, 185), sp.get('base_hi_w', 1.4), False)
    line(d, [(xl + 4, ybot - 4), (xr - 4, ybot - 4)], (224, 176, 98, 245), sp.get('trim_w', 2.0))
    line(d, [(xl + 10, ytop + 7), (xr - 10, ytop + 7)], (130, 125, 198, 90), 1.0, False)
    line(d, [(xl + 12, ybot - 9), (xr - 12, ybot - 9)], (168, 132, 88, 110), 1.0, False)
    for wing in sp['wings']:
        gradient_poly(layer, [P(p) for p in wing['pts']], wing['ctop'], wing['cbot'], wing['atop'], wing['abot'])
        for fpts, fcol in wing.get('facets', []):
            l = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            poly(ImageDraw.Draw(l), fpts, fcol)
            layer.alpha_composite(l)
        d = ImageDraw.Draw(layer)
        line(d, wing['pts'] + [wing['pts'][0]], (218, 226, 255, 205), wing.get('edge_w', 1.5), True)
        for ridge in wing.get('ridges', []):
            line(d, ridge[0], ridge[1], ridge[2], False)
    if 'socket' in sp:
        sk = sp['socket']
        gradient_poly(layer, [P(p) for p in sk['pts']], (86, 76, 144), (45, 36, 82))
        d = ImageDraw.Draw(layer)
        line(d, [sk['pts'][0], sk['pts'][1]], (190, 196, 255, 190), 1.3, False)
        line(d, [sk['trim'][0], sk['trim'][1]], (236, 186, 104, 235), sp.get('trim_w', 2.0) * 0.8)
        for fpts, fcol in sk.get('facets', []):
            l = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            poly(ImageDraw.Draw(l), fpts, fcol)
            layer.alpha_composite(l)
    for rn in sp.get('runes', []):
        diamond(rn[0], rn[1], rn[2], (255, 214, 132, 245), (44, 32, 60, 170), rn[3], True)
    return layer


def process(orig_img, box, S, mask_pts, feather, sky_fn, rim_fn, shrine_fn, out_path):
    """Reconstrói o topo central (céu + borda + santuário) sobre `orig_img`."""
    orig = orig_img if isinstance(orig_img, Image.Image) else Image.fromarray(orig_img.astype(np.uint8))
    orig = orig.convert('RGB')
    bx0, by0, bx1, by1 = box
    bw, bh = bx1 - bx0, by1 - by0
    layer = sky_fn(bx0, by0, bw, bh, S)
    layer = rim_fn(layer, bx0, by0, bw, bh, S)
    layer = shrine_fn(layer, bx0, by0, bw, bh, S)
    patch = layer.resize((bw, bh), Image.LANCZOS)
    src_rgb = np.asarray(patch.convert('RGB'))[:, :, ::-1].copy()
    dst_rgb = np.asarray(orig)[:, :, ::-1].copy()
    mm = np.zeros((bh, bw), np.uint8)
    local = [(int(round(x - bx0)), int(round(y - by0))) for x, y in mask_pts]
    cv2.fillPoly(mm, [np.array(local, np.int32)], 255)
    pad = 24
    top = np.repeat(src_rgb[0:1, :, :], pad, axis=0)
    src_p = np.concatenate([top, src_rgb], axis=0)
    dst_top = np.repeat(dst_rgb[0:1, :, :], pad, axis=0)
    dst_top[:, bx0:bx1, :] = top
    dst_p = np.concatenate([dst_top, dst_rgb], axis=0)
    mm_p = np.zeros((bh + pad, bw), np.uint8)
    local_p = [(int(round(x - bx0)), int(round(y + pad - by0))) for x, y in mask_pts]
    cv2.fillPoly(mm_p, [np.array(local_p, np.int32)], 255)
    ys_p, xs_p = np.nonzero(mm_p)
    center_p = (int((xs_p.min() + xs_p.max()) // 2), int((ys_p.min() + ys_p.max()) // 2))
    out_p = cv2.seamlessClone(src_p, dst_p, mm_p, (bx0 + center_p[0], center_p[1]), cv2.NORMAL_CLONE)
    out_rgb = out_p[pad:, :, :]
    out = Image.fromarray(out_rgb[:, :, ::-1])
    if out_path:
        out.save(out_path, quality=94, subsampling=0)
        print('%-24s %4dx%-4d %5d KB' % (os.path.basename(out_path), out.size[0], out.size[1], os.path.getsize(out_path) // 1024))
    return out


# ===========================================================================
# Limpeza de raios estáticos, gemas pintadas e destroços
# ===========================================================================
def poly_mask(shape, polys):
    H, W = shape
    m = np.zeros((H, W), np.uint8)
    for pts in polys:
        cv2.fillPoly(m, [np.array(pts, np.int32)], 1)
    return m


def ellipse_mask(shape, ells):
    H, W = shape
    m = np.zeros((H, W), np.uint8)
    for (cx, cy, rx, ry, ang) in ells:
        cv2.ellipse(m, (int(cx), int(cy)), (int(rx), int(ry)), ang, 0, 360, 1, -1)
    return m


def smooth_fill(img, mask, sigmas=(7, 16, 34, 70), min_den=0.08, source=None):
    """Preenche `mask` (bool) com difusão multi-escala; `source` (bool, opcional)
    limita quais pixels fora da máscara podem servir de cor (ex.: só céu aberto)."""
    src = img.astype(np.float32)
    cur = src.copy()
    known = (~mask).astype(np.float32)
    if source is not None:
        known *= source.astype(np.float32)
    out = src.copy()
    rem = mask.copy()
    for sig in sigmas:
        den = cv2.GaussianBlur(known, (0, 0), sig)
        num = cv2.GaussianBlur(cur * known[:, :, None], (0, 0), sig)
        fill = num / np.maximum(den[:, :, None], 1e-4)
        take = rem & (den > min_den)
        out[take] = fill[take]
        cur[take] = fill[take]
        rem[take] = False
        known[take] = 1.0
    if rem.any():
        if source is not None and known.sum() > 0:
            mean = (src * known[:, :, None]).sum(axis=(0, 1)) / known.sum()
        else:
            mean = src[~mask].mean(axis=0)
        out[rem] = mean
    return out


def add_stars(img, mask, seed, count, ymax):
    """Estrelas procedurais apenas dentro de `mask` (bool; >0 = céu refeito)."""
    H, W = mask.shape
    inside = np.argwhere(mask)
    if len(inside):
        inside = inside[inside[:, 0] <= ymax]
    if len(inside) == 0:
        return img
    rng = np.random.default_rng(seed)
    layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for i in range(count):
        yy, xx = inside[rng.integers(0, len(inside))]
        r = rng.uniform(0.35, 1.15)
        a = int(rng.uniform(70, 195))
        d.ellipse((xx - r, yy - r, xx + r, yy + r), fill=(int(rng.uniform(190, 240)), int(rng.uniform(190, 230)), 255, a))
        if i % 11 == 0:
            s = rng.uniform(2.2, 4.2)
            d.line((xx - s, yy, xx + s, yy), fill=(225, 220, 255, 150), width=1)
            d.line((xx, yy - s, xx, yy + s), fill=(225, 220, 255, 150), width=1)
    layer = layer.filter(ImageFilter.GaussianBlur(0.5))
    base = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).convert('RGBA')
    return np.asarray(Image.alpha_composite(base, layer).convert('RGB')).astype(np.float32)


def _filter_comps(binary, min_area, min_dim, rim_ring=None, rim_max_area=420, rim_frac=0.82):
    """Mantém componentes conexos com área/dimensão mínimas; descarta riscos
    curtos isolados sobre o aro da arena (são realces do próprio aro)."""
    m = binary.astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m, 8)
    keep = np.zeros_like(m)
    for i in range(1, n):
        x, y, w, h, a = stats[i]
        if a < min_area or max(w, h) < min_dim:
            continue
        comp = lab[y:y + h, x:x + w] == i
        if rim_ring is not None and a < rim_max_area:
            sub_rim = rim_ring[y:y + h, x:x + w]
            if sub_rim[comp].sum() / float(a) > rim_frac:
                continue
        keep[y:y + h, x:x + w][comp] = 1
    return keep


def _bilin(img, x, y):
    H, W = img.shape[:2]
    if x < 0 or y < 0 or x > W - 1.001 or y > H - 1.001:
        return None
    x0 = int(x)
    y0 = int(y)
    fx = x - x0
    fy = y - y0
    a = img[y0, x0] * ((1 - fx) * (1 - fy)) + img[y0, x0 + 1] * (fx * (1 - fy))
    b = img[y0 + 1, x0] * ((1 - fx) * fy) + img[y0 + 1, x0 + 1] * (fx * fy)
    return a + b


def _ring_fill(src, fallback, valid_region, mask, cx, cy, rx, ry, step=0.5, max_iter=240):
    """Preenche `mask` copiando ao longo da elipse concêntrica de mesmo raio
    normalizado: interpola (bilinear) entre os pixels válidos mais próximos nos
    dois sentidos do arco (ou usa o único encontrado). Mantém o perfil radial
    (frisos dourados, realces) sem listras/borrão do inpaint."""
    out = fallback.copy()
    H, W = mask.shape
    valid = valid_region & (~mask)
    ys, xs = np.nonzero(mask)
    avg_r = (rx + ry) * 0.5
    for y, x in zip(ys.tolist(), xs.tolist()):
        u = (x - cx) / rx
        v = (y - cy) / ry
        r = math.hypot(u, v)
        if r < 1e-3:
            continue
        th = math.atan2(v, u)
        da = step / max(r * avg_r, 1.0)
        c0 = c1 = None
        k0 = k1 = 0
        for k in range(1, max_iter + 1):
            if c0 is None:
                a = th - k * da
                xa = cx + rx * r * math.cos(a)
                ya = cy + ry * r * math.sin(a)
                xi, yi = int(round(xa)), int(round(ya))
                if 0 <= xi < W and 0 <= yi < H and valid[yi, xi]:
                    bb = _bilin(src, xa, ya)
                    if bb is not None:
                        c0 = bb
                        k0 = k
            if c1 is None:
                a = th + k * da
                xb = cx + rx * r * math.cos(a)
                yb = cy + ry * r * math.sin(a)
                xi, yi = int(round(xb)), int(round(yb))
                if 0 <= xi < W and 0 <= yi < H and valid[yi, xi]:
                    bb = _bilin(src, xb, yb)
                    if bb is not None:
                        c1 = bb
                        k1 = k
            if c0 is not None and c1 is not None:
                break
        if c0 is not None and c1 is not None:
            t = k0 / float(k0 + k1)
            out[y, x] = c0 * (1 - t) + c1 * t
        elif c0 is not None:
            out[y, x] = c0
        elif c1 is not None:
            out[y, x] = c1
    return out


def remove_static_lightning(img, spec):
    """Tira raios/arcos elétricos estáticos:
      - céu aberto: máscara generosa (roxo/lavanda/brilho) + difusão multi-escala
        só de escalas grandes (sem puxar halos escuros locais) + estrelas novas;
      - estruturas: máscara fria/lavanda justa (não pega runas douradas nem
        realces azuis do aro) + inpaint Telea local.
    `protect_*` preserva planetas, destroços, gema principal (caixa refeita),
    hub da roda e ornamentos de runas."""
    H, W = img.shape[:2]
    src = np.clip(img, 0, 255).astype(np.uint8)
    hsv = cv2.cvtColor(src, cv2.COLOR_RGB2HSV).astype(np.float32)
    Hh, S, V = hsv[:, :, 0] * 2.0, hsv[:, :, 1] / 255.0, hsv[:, :, 2] / 255.0
    R, G, B = [src[:, :, i].astype(np.float32) for i in range(3)]
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    ax, ay, arx, ary = spec['arena']
    ell = np.sqrt(((xx - ax) / arx) ** 2 + ((yy - ay) / ary) ** 2)
    rlo, rhi = spec.get('rim_ring', (0.95, 1.085))
    rim_ring = (ell > rlo) & (ell <= rhi)
    glass = ell <= rlo
    struct = poly_mask((H, W), spec['struct_polys'])
    struct = np.maximum(struct, ellipse_mask((H, W), spec['struct_ellipses']))
    struct = (struct > 0) | rim_ring
    debris_m = poly_mask((H, W), list(spec['debris'].values()))
    extra_clean = poly_mask((H, W), spec.get('extra_clean_polys', []))
    protect = poly_mask((H, W), spec.get('protect_polys', []))
    protect = np.maximum(protect, ellipse_mask((H, W), spec.get('protect_ellipses', [])))
    for (x0, y0, x1, y1) in spec.get('protect_rects', []):
        protect[y0:y1, x0:x1] = 1
    protect = protect > 0
    roi_y = yy < spec.get('struct_ymax', spec['sky_ymax'])

    # 1) céu aberto: candidatos generosos a raio/arco/brilho, incluindo traços
    #    violetas mais apagados (saliência local em relação ao céu difuso); os
    #    traços apagados só valem longe de estruturas (o brilho de contorno de
    #    torres/aro não deve virar mancha no céu)
    lin = V - cv2.GaussianBlur(V, (0, 0), 6)
    strong = (((Hh >= 284) & (S >= 0.08) & (V >= 0.42)) |
              ((V >= 0.72) & (S <= 0.36)) |
              ((Hh >= 228) & (Hh <= 284) & (S <= 0.62) & (V >= 0.66)))
    weak = (((lin > 0.04) & (Hh >= 236) & (Hh <= 356) & (V >= 0.28)) |
            ((lin > 0.05) & (S <= 0.55) & (V >= 0.35)))
    gen = (strong.astype(np.uint8) | weak.astype(np.uint8))
    gen = cv2.morphologyEx(gen, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8)) > 0
    keep_sky = _filter_comps(gen, 40, 18)
    # 2) estruturas: lavanda/rosado (raio) — exclui azul do aro e dourado das runas
    cool = (((V >= 0.52) & (S <= 0.58) & (Hh >= 252) & (Hh <= 350) & (B >= G * 1.02) & (R >= G * 0.93)) |
            ((V >= 0.64) & (S <= 0.26) & (R >= G * 0.94) & (B >= R * 0.96)))
    keep_st = _filter_comps(cool, 14, 8)

    clean_zone = (struct | glass | (debris_m > 0) | (extra_clean > 0)) & roi_y & (~protect)
    wide_zone = rim_ring | glass | (ellipse_mask((H, W), spec.get('wide_ellipses', [])) > 0)
    closed_wide = cv2.morphologyEx(keep_st, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21)))
    st_mask = (((cv2.dilate(closed_wide, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))) > 0) & wide_zone) |
               (cv2.dilate(keep_st, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))) > 0)) & clean_zone
    # arcos finos (1-2 px) de raio cruzando o aro/vidro/moinho: saliência local fria
    arc = ((lin > 0.045) & (S >= 0.10) & (Hh >= 246) & (Hh <= 358) & (V >= 0.30)) | cool
    arc_m = cv2.dilate(arc.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))) > 0
    st_mask |= arc_m & clean_zone & (rim_ring | glass)
    for (cx, cy, rx, ry) in spec.get('struct_extra', []):
        m = np.zeros((H, W), np.uint8)
        cv2.ellipse(m, (int(cx), int(cy)), (int(rx), int(ry)), 0, 0, 360, 1, -1)
        st_mask |= (m > 0) & clean_zone
    st_mask = st_mask.astype(np.uint8)
    work = src
    if st_mask.any():
        work = cv2.inpaint(src, st_mask * 255, 4, cv2.INPAINT_TELEA).astype(np.float32)
    # no aro/vidro: preenche ao longo de elipses concêntricas (mantém perfil
    # radial, frisos dourados e realces do aro; sem borrão do inpaint)
    ring_allowed = (ell <= rhi) & (~(poly_mask((H, W), spec['struct_polys']) > 0)) & (~protect) & roi_y
    ring_mask = (st_mask > 0) & ring_allowed
    srcf = src.astype(np.float32)
    if ring_mask.any():
        work = _ring_fill(srcf, work, ring_allowed, ring_mask, spec['arena'][0], spec['arena'][1], spec['arena'][2], spec['arena'][3])
    # coroa do moinho: mesma técnica em torno do eixo da roda (raios/aura/brilho
    # roxo sobre os painéis somem copiando o painel vizinho no mesmo raio)
    wc = spec.get('wheel_crown')
    if wc:
        wcx, wcy, wrx, wry, irx, iry = wc
        ew = np.sqrt(((xx - wcx) / wrx) ** 2 + ((yy - wcy) / wry) ** 2)
        hole = ((xx - wcx) / irx) ** 2 + ((yy - wcy) / iry) ** 2
        crown = (ew <= 1.0) & (hole >= 1.0)
        lav = (V >= 0.46) & (Hh >= 246) & (Hh <= 360) & (S >= 0.06) & (B >= G * 1.02)
        cm = (cool | arc | lav) & crown
        cm = cv2.dilate(cm.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) > 0
        cm &= crown & clean_zone
        if cm.any():
            work = _ring_fill(srcf, work, crown & (~protect), cm, wcx, wcy, wrx, wry, step=0.5, max_iter=260)
    #

    # 3) céu aberto: difusão multi-escala (escalas grandes) + grão + estrelas novas
    sky_area = (yy < spec['sky_ymax']) & (ell > 1.0) & (~struct) & (debris_m == 0) & (extra_clean == 0)
    sky_keep = cv2.dilate(keep_sky, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    if spec.get('sky_extra'):
        ex = np.zeros((H, W), np.uint8)
        for (cx, cy, rx, ry) in spec['sky_extra']:
            cv2.ellipse(ex, (int(cx), int(cy)), (int(rx), int(ry)), 0, 0, 360, 1, -1)
        sky_keep |= ex
    sky_mask = (sky_keep > 0) & sky_area
    src_ok = sky_area & (~sky_mask)
    filled = smooth_fill(work, sky_mask, sigmas=spec.get('sky_sigmas', (14, 30, 60, 120)), min_den=0.02,
                         source=src_ok)
    rng = np.random.default_rng(spec['star_seed'] + 77)
    grain = np.zeros((H, W), np.float32)
    for sc, amp in ((48, 4.2), (21, 2.8), (8, 1.5), (3, 0.8)):
        grain += noise_field(H, W, sc, rng, amp)
    filled = np.clip(filled + grain[:, :, None] * np.array([0.85, 0.72, 1.0], np.float32), 0, 255)
    core_m = cv2.erode(sky_mask.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    if core_m.any():
        filled = add_stars(filled, core_m, spec['star_seed'], max(24, int(core_m.sum() / 7000)), spec['sky_ymax'] - 30)
    alpha = cv2.GaussianBlur(sky_mask.astype(np.float32), (0, 0), 2.6)
    alpha = np.clip(alpha * 1.5, 0, 1)[:, :, None]
    out = work * (1 - alpha) + filled * alpha
    dbg = os.environ.get('CLEAN_DUMP')
    if dbg:
        np.savez(os.path.join(dbg, 'masks_%s.npz' % spec['name']), st=st_mask, keep_st=keep_st, keep_sky=keep_sky,
                 sky_mask=sky_mask, cool=cool, ell=ell, work=work.astype(np.uint8))
    return out, {'sky': int(sky_mask.sum()), 'struct': int(st_mask.sum())}


# ===========================================================================
# Destroços: polígonos (coordenadas da arte original), sprites e metadados
# ===========================================================================
WIDE_DEBRIS = {
    'd1': [(545, 89), (559, 83), (563, 99), (559, 106), (548, 106), (543, 98)],
    'd2': [(537, 121), (603, 120), (609, 124), (609, 140), (601, 145), (536, 145), (531, 140), (532, 127)],
    'd3': [(582, 228), (597, 211), (601, 220), (622, 234), (603, 247), (582, 241)],
    'd4': [(456, 298), (476, 288), (492, 301), (482, 314), (460, 313)],
    'd5': [(497, 380), (512, 369), (526, 379), (514, 392), (500, 390)],
    'd6': [(290, 324), (318, 320), (338, 330), (342, 452), (332, 460), (294, 456), (285, 332)],
    'd7': [(256, 420), (272, 408), (282, 418), (268, 430), (258, 428)],
    'd8': [(215, 334), (228, 322), (239, 328), (234, 342), (219, 344)],
    'd9': [(206, 584), (214, 575), (223, 580), (221, 593), (209, 593)],
    'd10': [(444, 531), (456, 519), (470, 532), (461, 547), (447, 545)],
    'w1': [(1506, 70), (1518, 63), (1526, 69), (1520, 78), (1508, 77)],
    'w2': [(1602, 79), (1612, 69), (1620, 75), (1618, 88), (1606, 88)],
    'w3': [(1638, 92), (1651, 82), (1660, 88), (1655, 100), (1642, 99)],
    'w4': [(1555, 105), (1614, 104), (1620, 108), (1620, 123), (1612, 128), (1553, 128), (1550, 124), (1550, 110)],
    'w5': [(1557, 240), (1570, 230), (1581, 236), (1576, 250), (1560, 248)],
    'w6': [(1808, 222), (1834, 228), (1838, 326), (1820, 342), (1792, 334), (1792, 236)],
    'w7': [(1562, 376), (1582, 365), (1604, 377), (1592, 391), (1568, 390)],
    'w8': [(1569, 301), (1610, 300), (1616, 304), (1616, 317), (1608, 322), (1567, 322), (1564, 317), (1564, 306)],
    'w9': [(1540, 503), (1552, 493), (1563, 501), (1556, 514), (1543, 512)],
    'w10': [(1508, 560), (1530, 566), (1574, 668), (1562, 686), (1528, 676), (1503, 574)],
    'w11': [(1750, 473), (1769, 478), (1780, 566), (1777, 584), (1752, 590), (1728, 576), (1727, 548), (1738, 480)],
    'w12': [(1804, 616), (1816, 607), (1826, 613), (1822, 626), (1808, 624)],
}

PORTRAIT_DEBRIS = {
    'p1': [(217, 331), (239, 317), (265, 325), (267, 351), (248, 361), (230, 349)],
    'p2': [(283, 311), (291, 303), (349, 302), (351, 307), (351, 322), (345, 327), (285, 327), (283, 322)],
    'p3': [(702, 227), (712, 219), (732, 216), (734, 225), (727, 235), (711, 240), (704, 234)],
    'p4': [(742, 297), (750, 291), (800, 291), (806, 295), (806, 313), (801, 318), (745, 318), (742, 314)],
    'p5': [(825, 307), (850, 311), (857, 327), (843, 344), (830, 343), (817, 330), (818, 315)],
    'p6': [(37, 494), (68, 521), (69, 528), (49, 537), (30, 534), (26, 516)],
    'p7': [(1019, 552), (1040, 544), (1059, 553), (1052, 572), (1035, 579), (1020, 569)],
    'p8': [(35, 1250), (55, 1263), (55, 1267), (48, 1277), (31, 1279), (21, 1266)],
    'p9': [(1045, 1295), (1064, 1308), (1065, 1314), (1057, 1321), (1036, 1320), (1027, 1310)],
}


def extract_debris_sprites(img, debris):
    """Recorta cada destroço como RGBA (polígono com alpha suave) -> (sprites, meta)."""
    H, W = img.shape[:2]
    base = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).convert('RGBA')
    out = []
    k = 4
    for name, pts in debris.items():
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        x0, y0 = max(0, min(xs) - 3), max(0, min(ys) - 3)
        x1, y1 = min(W, max(xs) + 4), min(H, max(ys) + 4)
        m = Image.new('L', ((x1 - x0) * k, (y1 - y0) * k), 0)
        ImageDraw.Draw(m).polygon([((x - x0) * k, (y - y0) * k) for x, y in pts], fill=255)
        m = m.resize((x1 - x0, y1 - y0), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.6))
        a = np.asarray(m)
        arr = np.asarray(base.crop((x0, y0, x1, y1))).copy()
        arr[:, :, 3] = a
        out.append({'name': name, 'img': Image.fromarray(arr, 'RGBA'), 'x0': x0, 'y0': y0, 'w': x1 - x0, 'h': y1 - y0,
                    'cx': (x0 + x1) / 2.0, 'cy': (y0 + y1) / 2.0})
    return out


def pack_atlas(sprites, path, max_w=512):
    """Empacota os sprites em prateleiras num atlas WebP RGBA."""
    order = sorted(sprites, key=lambda s: (-s['h'], -s['w']))
    x = 0
    y = 0
    shelf_h = 0
    pos = {}
    for s in order:
        if x + s['w'] > max_w:
            x = 0
            y += shelf_h + 2
            shelf_h = 0
        pos[s['name']] = (x, y)
        x += s['w'] + 2
        shelf_h = max(shelf_h, s['h'])
    atlas_h = y + shelf_h
    atlas = Image.new('RGBA', (max_w, atlas_h), (0, 0, 0, 0))
    for s in order:
        px, py = pos[s['name']]
        atlas.paste(s['img'], (px, py))
    atlas.save(path, 'WEBP', quality=92, method=6)
    meta = {}
    for s in order:
        px, py = pos[s['name']]
        meta[s['name']] = {'fx': px, 'fy': py, 'fw': s['w'], 'fh': s['h']}
    print('%-24s %4dx%-4d %5d KB (%d destroços)' % (os.path.basename(path), atlas.size[0], atlas.size[1], os.path.getsize(path) // 1024, len(sprites)))
    return meta


def remove_debris(img, debris, sigmas=(6, 14, 30, 60)):
    """Preenche o fundo atrás dos destroços com céu suave (difusão)."""
    H, W = img.shape[:2]
    m = poly_mask((H, W), list(debris.values()))
    m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    mask = m > 0
    filled = smooth_fill(img, mask, sigmas=sigmas)
    alpha = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 1.8)
    out = img * (1 - alpha[:, :, None]) + filled * alpha[:, :, None]
    return out


# ===========================================================================
# Reconstruções específicas das gemas secundárias
# ===========================================================================
def _poly_alpha(w, h, pts, x0, y0, S, blur=0.0):
    """Máscara de polígono (supersampling S) em float 0..1, do tamanho (h, w)."""
    m = Image.new('L', (w, h), 0)
    ImageDraw.Draw(m).polygon([((x - x0) * S, (y - y0) * S) for x, y in pts], fill=255)
    if blur:
        m = m.filter(ImageFilter.GaussianBlur(blur * S))
    return np.asarray(m, np.float32) / 255.0


def _vgrad_array(h, w, oy, stops):
    """Degradê vertical (lista de (y, rgb)) -> array (h, w, 3)."""
    col = np.zeros((h, w, 3), np.float32)
    for i in range(len(stops) - 1):
        y0, c0 = stops[i]
        y1, c1 = stops[i + 1]
        u = np.clip((oy - y0) / (y1 - y0), 0, 1)
        sel = (oy >= y0) & (oy <= y1 + 1e-4)
        for ch in range(3):
            col[:, :, ch] = np.where(sel, c0[ch] + (c1[ch] - c0[ch]) * u, col[:, :, ch])
    return col


def _paste_layer(base, arr, x0, y0, tw, th):
    # reduz (LANCZOS) e compoe um layer RGBA supersampleado sobre o canvas
    base.alpha_composite(arr.resize((tw, th), Image.LANCZOS), (x0, y0))


def rebuild_tower2_spire(img):
    """Refaz o topo da torre esquerda (telhado pontudo + runa) onde havia o
    orbe de descarga estática e seu clarão."""
    x0, y0, x1, y1 = 345, 148, 458, 242
    S = 4
    w, h = (x1 - x0) * S, (y1 - y0) * S
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    ox = x0 + (xx + 0.5) / S
    oy = y0 + (yy + 0.5) / S
    left = [(396, 158), (394, 236), (354, 236)]
    right = [(396, 158), (448, 236), (394, 236)]
    Al = _poly_alpha(w, h, left, x0, y0, S)
    Ar = _poly_alpha(w, h, right, x0, y0, S)
    # faces: esquerda um pouco mais clara (luz fria), direita mais escura
    tl = np.clip((oy - 158.0) / 78.0, 0, 1)
    col_l = np.stack([70 - 22 * tl, 62 - 20 * tl, 116 - 30 * tl], axis=-1)
    tr_ = np.clip((oy - 158.0) / 78.0, 0, 1)
    col_r = np.stack([38 + 16 * tr_, 34 + 16 * tr_, 74 + 22 * tr_], axis=-1)
    shade_l = 1.0 - 0.14 * np.clip((396 - ox) / 42.0, 0, 1) ** 1.5
    shade_r = 1.0 - 0.10 * np.clip((ox - 396) / 52.0, 0, 1) ** 1.5
    col = col_l * shade_l[:, :, None] * Al[:, :, None] + col_r * shade_r[:, :, None] * Ar[:, :, None]
    alpha = np.clip(Al + Ar, 0, 1)
    # sombra na base do telhado
    base_sh = np.clip((oy - 226.0) / 10.0, 0, 1) * 0.28
    col *= (1 - base_sh)[:, :, None]
    lay = Image.fromarray(np.clip(np.dstack([col, alpha * 255]), 0, 255).astype(np.uint8), 'RGBA')
    vec = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(vec)

    def P(p):
        return ((p[0] - x0) * S, (p[1] - y0) * S)

    sil = [(396, 158), (448, 236), (354, 236)]
    d.line([P(p) for p in sil + [sil[0]]], fill=(15, 13, 32, 215), width=int(1.2 * S))
    d.line([P((397, 160)), P((446, 234))], fill=(158, 158, 232, 165), width=int(1.2 * S))
    d.line([P((395, 160)), P((356, 234))], fill=(112, 110, 188, 105), width=int(1.1 * S))
    d.line([P((395, 160)), P((394, 235))], fill=(150, 146, 226, 90), width=int(1.0 * S))
    # faixa de base do telhado
    d.line([P((356, 236)), P((446, 236))], fill=(14, 12, 30, 235), width=int(2.0 * S))
    # runa dourada (diamante + losango interno)
    cx, cy, r, r2 = 397.0, 205.0, 10.5, 4.2
    for rr, wd in ((r, 1.7), (r2, 1.3)):
        pts = [(cx, cy - rr), (cx + rr * 0.82, cy), (cx, cy + rr), (cx - rr * 0.82, cy), (cx, cy - rr)]
        d.line([P(p) for p in pts], fill=(246, 216, 136, 250), width=max(1, int(wd * S)), joint='curve')
    glow = vec.filter(ImageFilter.GaussianBlur(1.6 * S))
    base = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).convert('RGBA')
    _paste_layer(base, lay, x0, y0, x1 - x0, y1 - y0)
    _paste_layer(base, glow, x0, y0, x1 - x0, y1 - y0)
    _paste_layer(base, vec, x0, y0, x1 - x0, y1 - y0)
    return np.asarray(base.convert('RGB')).astype(np.float32)


def rebuild_tower3_cup(img):
    """Refaz o copo/soquete de pedra no topo da torre direita (onde ficava a
    gema âmbar pintada); a gema animada do MapFx flutua sobre ele."""
    x0, y0, x1, y1 = 1622, 228, 1716, 314
    S = 4
    w, h = (x1 - x0) * S, (y1 - y0) * S
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    ox = x0 + (xx + 0.5) / S
    oy = y0 + (yy + 0.5) / S
    body = [(1634, 306), (1634, 288), (1638, 268), (1645, 252), (1656, 241), (1668, 237),
            (1680, 241), (1691, 252), (1698, 268), (1702, 288), (1702, 306)]
    col = _vgrad_array(h, w, oy, [(237, (104, 98, 148)), (252, (80, 74, 120)), (278, (60, 56, 100)), (306, (40, 38, 74))])
    # sombreamento cilíndrico + faixa de luz fria à esquerda
    u = np.clip(np.abs(ox - 1668.0) / 34.0, 0, 1)
    k = 1.0 - 0.36 * u ** 1.8 + 0.10 * np.exp(-((ox - 1652.0) / 8.0) ** 2)
    col *= k[:, :, None]
    # nervuras verticais (pedra facetada)
    for rx_, lean, al in ((1647, -0.03, 0.34), (1658, -0.01, 0.18), (1678, 0.01, 0.22), (1689, 0.03, 0.38)):
        dist = np.abs(ox - rx_ - (oy - 250.0) * lean)
        col *= (1 - al * np.exp(-(dist / 1.25) ** 2))[:, :, None]
    # realce na curva superior e escurecimento da base
    top_hi = np.exp(-((oy - (252.0 + 0.004 * (ox - 1668.0) ** 2)) / 4.0) ** 2) * np.clip(1 - np.abs(ox - 1668.0) / 31.0, 0, 1)
    col += top_hi[:, :, None] * np.array([26, 25, 46], np.float32)
    low = np.clip((oy - 288.0) / 18.0, 0, 1)
    col *= (1 - 0.22 * low)[:, :, None]
    alpha = _poly_alpha(w, h, body, x0, y0, S, blur=0.5)
    lay = Image.fromarray(np.clip(np.dstack([col, alpha * 255]), 0, 255).astype(np.uint8), 'RGBA')
    vec = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(vec)

    def P(p):
        return ((p[0] - x0) * S, (p[1] - y0) * S)

    # garras laterais segurando o soquete
    d.polygon([P(p) for p in [(1632, 306), (1633, 282), (1639, 260), (1650, 246), (1655, 251), (1646, 266), (1642, 288), (1643, 306)]],
              fill=(32, 28, 60, 255))
    d.polygon([P(p) for p in [(1704, 306), (1703, 282), (1697, 260), (1686, 246), (1681, 251), (1690, 266), (1694, 288), (1693, 306)]],
              fill=(27, 24, 54, 255))
    d.line([P((1639, 260)), P((1650, 246)), P((1655, 251))], fill=(140, 136, 200, 160), width=int(1.1 * S), joint='curve')
    d.line([P((1697, 260)), P((1686, 246)), P((1681, 251))], fill=(156, 150, 210, 150), width=int(1.1 * S), joint='curve')
    d.line([P((1634, 282)), P((1633, 304))], fill=(20, 18, 44, 120), width=int(1.0 * S))
    d.line([P((1702, 282)), P((1703, 304))], fill=(18, 16, 40, 140), width=int(1.0 * S))
    # boca/soquete (interior escuro)
    bx0, by0 = P((1650, 246))
    bx1, by1 = P((1686, 260))
    d.ellipse((bx0, by0, bx1, by1), fill=(20, 17, 42, 165))
    # friso dourado + luz de borda
    d.line([P((1641, 301)), P((1696, 301))], fill=(226, 180, 106, 238), width=int(1.7 * S))
    d.line([P((1646, 296)), P((1690, 296))], fill=(118, 94, 78, 130), width=int(1.0 * S))
    sil = body + [body[0]]
    d.line([P(p) for p in sil], fill=(20, 18, 44, 130), width=int(1.0 * S), joint='curve')
    base = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).convert('RGBA')
    _paste_layer(base, lay, x0, y0, x1 - x0, y1 - y0)
    _paste_layer(base, vec, x0, y0, x1 - x0, y1 - y0)
    # brilho suave da runa/faixa dourada (sem vazar para fora do copo)
    glow = vec.filter(ImageFilter.GaussianBlur(1.4 * S))
    ga = np.asarray(glow.split()[3], np.float32) / 255.0
    glow.putalpha(Image.fromarray((ga * alpha * 255).astype(np.uint8), 'L'))
    _paste_layer(base, glow, x0, y0, x1 - x0, y1 - y0)
    return np.asarray(base.convert('RGB')).astype(np.float32)


def _wheel_hub_layer(x0, y0, x1, y1, S, cx, cy, rx, ry):
    """Disco met?lico do cubo da roda (soquete da gema animada)."""
    w, h = (x1 - x0) * S, (y1 - y0) * S
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    ox = x0 + (xx + 0.5) / S
    oy = y0 + (yy + 0.5) / S
    rr = np.sqrt(((ox - cx) / rx) ** 2 + ((oy - cy) / ry) ** 2)
    col = np.zeros((h, w, 3), np.float32)
    stops = [(0.0, (94, 64, 66)), (0.22, (76, 54, 68)), (0.48, (60, 46, 70)), (0.72, (47, 42, 70)),
             (0.90, (38, 36, 64)), (0.945, (64, 50, 60)), (1.0, (42, 36, 58))]
    for i in range(len(stops) - 1):
        r0, c0 = stops[i]
        r1, c1 = stops[i + 1]
        u = np.clip((rr - r0) / (r1 - r0), 0, 1)
        sel = (rr >= r0) & (rr <= r1 + 1e-4)
        for ch in range(3):
            col[:, :, ch] = np.where(sel, c0[ch] + (c1[ch] - c0[ch]) * u, col[:, :, ch])
    ang = np.arctan2((oy - cy) / ry, (ox - cx) / rx)
    spoke = np.abs(np.sin(ang * 6.0 + 0.3)) ** 16
    col *= (1 - 0.32 * spoke * np.clip((rr - 0.26) / 0.10, 0, 1) * np.clip((0.90 - rr) / 0.06, 0, 1))[:, :, None]
    spokes_hi = np.abs(np.sin(ang * 6.0 + 0.3 + 0.09)) ** 22
    col += (spokes_hi * np.clip((rr - 0.30) / 0.10, 0, 1) * np.clip((0.86 - rr) / 0.08, 0, 1))[:, :, None] * np.array([22, 22, 34], np.float32)
    for rad, wd, dark in ((0.40, 0.018, 0.24), (0.61, 0.016, 0.22), (0.80, 0.020, 0.28)):
        band = np.exp(-((rr - rad) / wd) ** 2)
        col *= (1 - dark * band)[:, :, None]
        hi = np.exp(-((rr - rad - 0.032) / (wd * 0.7)) ** 2)
        col += hi[:, :, None] * np.array([26, 22, 34], np.float32)
    ring = np.clip((rr - 0.925) / 0.02, 0, 1) * np.clip((1.005 - rr) / 0.012, 0, 1)
    gold = np.array([150, 110, 70], np.float32)
    col = col * (1 - 0.70 * ring[:, :, None]) + gold * (0.70 * ring[:, :, None])
    hl = np.exp(-((rr - 0.95) / 0.010) ** 2)
    col += hl[:, :, None] * np.array([96, 84, 64], np.float32)
    col += np.exp(-(rr / 0.30) ** 2)[:, :, None] * np.array([74, 46, 34], np.float32)
    col += np.exp(-(rr / 0.12) ** 2)[:, :, None] * np.array([62, 48, 42], np.float32)
    t = np.clip((rr - 1.01) / 0.035, 0, 1)
    alpha = 1 - t * t * (3 - 2 * t)
    return Image.fromarray(np.clip(np.dstack([col, alpha * 255]), 0, 255).astype(np.uint8), 'RGBA')


def _wheel_crown_layer(x0, y0, x1, y1, S, cx, cy, hrx, hry, orx, ory, clip_x=1980.0, seed=7):
    """Coroa da roda/moinho: anel de pain?is de pedra azul com juntas radiais,
    friso dourado em arco na parte inferior, runas-diamante e realce externo."""
    w, h = (x1 - x0) * S, (y1 - y0) * S
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    ox = x0 + (xx + 0.5) / S
    oy = y0 + (yy + 0.5) / S
    dx = ox - cx
    dy = oy - cy
    r = np.sqrt(dx * dx + dy * dy) + 1e-4
    cs = dx / r
    sn = dy / r
    r_in = hrx * hry / np.sqrt((hry * cs) ** 2 + (hrx * sn) ** 2)
    r_out = orx * ory / np.sqrt((ory * cs) ** 2 + (orx * sn) ** 2)
    t = (r - r_in) / (r_out - r_in)
    inside = (t >= 0) & (t <= 1)
    th = np.arctan2(dy, dx)
    N = 22.0
    th0 = math.radians(90.0) - 0.5 * (2 * math.pi / N)
    dth = 2 * math.pi / N
    panel_f = (th - th0) / dth
    idx = np.floor(panel_f)
    frac = panel_f - idx
    base = _vgrad_array(h, w, t * 260.0 + 100.0, [(100, (168, 186, 228)), (109, (108, 124, 172)), (126, (84, 98, 148)),
                                                   (157, (72, 86, 134)), (165, (46, 54, 92)), (243, (66, 78, 122)),
                                                   (287, (50, 58, 98)), (334, (32, 36, 70)), (352, (26, 28, 58)),
                                                   (360, (12, 13, 32))])
    # faceta por painel (alterna tom e inclina a luz dentro do painel)
    alt = np.where((idx % 2) == 0, 1.045, 0.955).astype(np.float32)
    facet = 1.0 + (frac - 0.5) * 0.16 + (alt - 1.0)
    col = base * facet[:, :, None]
    # luz fria vinda de cima/esquerda
    col *= (1.06 - 0.16 * np.clip((dx / orx + 0.2) * 0.5 + 0.25, 0, 1))[:, :, None]
    col *= (1.0 + 0.07 * np.clip(-dy / ory, -1, 1) - 0.16 * np.clip(dy / ory, 0, 1))[:, :, None]
    # juntas radiais (escuras, com filete dourado no trecho externo)
    seam_x = np.minimum(frac, 1 - frac) * dth * r
    seam = np.exp(-(seam_x / 1.35) ** 2)
    col *= (1 - 0.66 * seam)[:, :, None]
    seam_g = np.exp(-((seam_x - 1.25) / 0.85) ** 2) * np.clip((t - 0.18) / 0.10, 0, 1) * np.clip((0.94 - t) / 0.10, 0, 1)
    col += seam_g[:, :, None] * np.array([112, 84, 52], np.float32)
    # contorno externo escuro + linha de brilho azul-claro na borda
    col *= (1 - 0.55 * np.clip((t - 0.965) / 0.035, 0, 1))[:, :, None]
    edge_dark = np.exp(-((t - 0.048) / 0.020) ** 2)
    col *= (1 - 0.35 * edge_dark)[:, :, None]
    # vinco junto ao cubo (borda interna escura)
    col *= (1 - 0.50 * np.clip((0.07 - t) / 0.07, 0, 1))[:, :, None]
    # arco dourado inferior (do lado esquerdo ao direito, passando embaixo)
    a_deg = np.degrees(th)
    a_deg = (a_deg + 360.0) % 360.0
    arc_r = r_in + 0.40 * (r_out - r_in)
    arc_r_px = np.abs(r - arc_r)
    sel_arc = (a_deg > 16.0) & (a_deg < 164.0)
    taper = np.clip(np.minimum(a_deg - 16.0, 164.0 - a_deg) / 10.0, 0, 1)
    arc = np.exp(-(arc_r_px / 2.15) ** 2) * sel_arc * taper
    arc_glow = np.exp(-(arc_r_px / 6.5) ** 2) * sel_arc * taper
    col = col * (1 - 0.86 * arc[:, :, None]) + np.array([255, 214, 118], np.float32) * (0.86 * arc[:, :, None])
    col += arc_glow[:, :, None] * np.array([86, 58, 26], np.float32)
    alpha = inside.astype(np.float32)
    # recorte vertical suave antes da torre da direita
    alpha *= np.clip((clip_x + 3.0 - ox) / 6.0, 0, 1)
    lay = Image.fromarray(np.clip(np.dstack([col, alpha * 255]), 0, 255).astype(np.uint8), 'RGBA')
    vec = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(vec)

    def P(px, py):
        return ((px - x0) * S, (py - y0) * S)

    # runas-diamante no centro de cada painel
    for k in range(int(N)):
        a = th0 + (k + 0.5) * dth
        ca, sa = math.cos(a), math.sin(a)
        ri = hrx * hry / math.sqrt((hry * ca) ** 2 + (hrx * sa) ** 2)
        ro = orx * ory / math.sqrt((ory * ca) ** 2 + (orx * sa) ** 2)
        pr = ri + 0.56 * (ro - ri)
        px, py = cx + pr * ca, cy + pr * sa
        if px > clip_x - 2:
            continue
        for rr_, wd, colr in ((4.3, 1.25, (226, 196, 132, 225)), (1.7, 1.0, (255, 238, 176, 240))):
            pts = [(px, py - rr_), (px + rr_ * 0.82, py), (px, py + rr_), (px - rr_ * 0.82, py), (px, py - rr_)]
            d.line([P(q[0], q[1]) for q in pts], fill=colr, width=max(1, int(wd * S)), joint='curve')
    lay2 = Image.alpha_composite(lay, vec)
    glow = vec.filter(ImageFilter.GaussianBlur(1.1 * S))
    ga = np.asarray(glow.split()[3], np.float32)
    lay2.putalpha(Image.fromarray(np.clip(np.asarray(lay2.split()[3], np.float32) + ga * 0.35, 0, 255).astype(np.uint8), 'L'))
    return lay2


def rebuild_wheel_hub(img):
    """Substitui a gema pintada da roda, sua aura e os raios est?ticos por uma
    roda limpa: coroa de pain?is de pedra azul com arco dourado e runas +
    cubo met?lico escuro com aro dourado; a gema animada e os an?is do MapFx
    ficam por cima."""
    base = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).convert('RGBA')
    cx, cy = 1928.0, 418.0
    S = 3
    # coroa (recortada antes da torre da direita)
    x0, y0, x1, y1 = 1770, 256, 1992, 582
    crown = _wheel_crown_layer(x0, y0, x1, y1, S, cx, cy, 101.0, 95.0, 146.0, 150.0, clip_x=1979.0)
    _paste_layer(base, crown, x0, y0, x1 - x0, y1 - y0)
    # cubo met?lico
    x0, y0, x1, y1 = int(cx - 108), int(cy - 102), int(cx + 108), int(cy + 102)
    hub = _wheel_hub_layer(x0, y0, x1, y1, S, cx, cy, 101.0, 95.0)
    _paste_layer(base, hub, x0, y0, x1 - x0, y1 - y0)
    return np.asarray(base.convert('RGB')).astype(np.float32)


def _portrait_rim_y(x):
    """Altura da linha da borda do deck na arte retrato (fit quadrático do
    lado direito; esquerdo por simetria em x=1080/2)."""
    xa = np.asarray(x, dtype=np.float64)
    xs = np.where(xa >= 540.0, xa, 1080.0 - xa)
    return 1473.82083 - 0.168648661 * xs + 2.03311041e-4 * xs * xs


def _vinterp_fill(img, mask):
    """Preenche `mask` interpolando verticalmente entre os pixels limpos
    imediatamente acima e abaixo em cada coluna (faixas horizontais finas)."""
    out = img.copy()
    H, W = mask.shape
    for x in range(W):
        col = np.where(mask[:, x])[0]
        if not len(col):
            continue
        for run in np.split(col, np.where(np.diff(col) > 1)[0] + 1):
            y0, y1 = int(run[0]), int(run[-1])
            ya = y0 - 1
            while ya >= 0 and mask[ya, x]:
                ya -= 1
            yb = y1 + 1
            while yb < H and mask[yb, x]:
                yb += 1
            if ya < 0 or yb >= H:
                continue
            ca, cb = img[ya, x], img[yb, x]
            for y in range(y0, y1 + 1):
                t = (y - ya) / float(yb - ya)
                out[y, x] = ca * (1 - t) + cb * t
    return out


def _clone_pedestal_deck(img, cx, side):
    """Reconstrói o deck atrás da gema de um pedestal do retrato clonando o
    deck vizinho limpo (mesmo x deslocado 200 px) com deslocamento vertical
    para alinhar a curva da borda (topo/friso/assoalho)."""
    H, W = img.shape[:2]
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    rx, ry, cy = 60.0, 44.0, 1503.5
    r = np.sqrt(((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2)
    m = (r < 1.0) & (yy < 1548.0)
    ys, xs = np.where(m)
    sx = xs.astype(np.float32) + 200.0 * side
    sy = ys.astype(np.float32) + (_portrait_rim_y(sx) - _portrait_rim_y(xs.astype(np.float32)))
    x0 = np.clip(np.floor(sx).astype(int), 0, W - 2)
    y0 = np.clip(np.floor(sy).astype(int), 0, H - 2)
    fx = (sx - x0)[:, None]
    fy = (sy - y0)[:, None]
    samp = (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x0 + 1] * fx * (1 - fy) +
            img[y0 + 1, x0] * (1 - fx) * fy + img[y0 + 1, x0 + 1] * fx * fy)
    src = img.copy()
    src[ys, xs] = samp
    mask = m.astype(np.uint8) * 255
    ys_m, xs_m = np.where(mask > 0)
    cx_b = int(round((xs_m.min() + xs_m.max()) * 0.5))
    cy_b = int(round((ys_m.min() + ys_m.max()) * 0.5))
    src8 = np.clip(src, 0, 255).astype(np.uint8)
    dst8 = np.clip(img, 0, 255).astype(np.uint8)
    res = cv2.seamlessClone(src8, dst8, mask, (cx_b, cy_b), cv2.NORMAL_CLONE)
    return res.astype(np.float32)


def _draw_pedestal_cap(img, cx, top=1536.2):
    """Redesenha o chapéu de pedra do pedestal (mesma silhueta octogonal da
    arte: topo reto, ombros em chanfro, laterais retas, base chanfrada) em
    ardósia azulada limpa, com realce no topo, friso dourado e runas-diamante."""
    x0, x1 = int(cx) - 52, int(cx) + 53
    y0, y1 = int(top) - 4, int(top) + 42
    S = 4
    Wp, Hp = (x1 - x0) * S, (y1 - y0) * S

    def q(x, y):
        return ((x - x0) * S, (y - y0) * S)

    hw, top_w, b_in = 46.3, 38.0, 7.0
    Ht = 36.8
    pts = [(cx - top_w, top), (cx + top_w, top), (cx + hw, top + 8.4), (cx + hw, top + 34.2),
           (cx + hw - b_in, top + Ht), (cx - hw + b_in, top + Ht), (cx - hw, top + 34.2), (cx - hw, top + 8.4)]
    msk = Image.new('L', (Wp, Hp), 0)
    ImageDraw.Draw(msk).polygon([q(*p) for p in pts], fill=255)
    arr = np.zeros((Hp, Wp, 4), np.float32)
    ty = np.clip(((np.arange(Hp, dtype=np.float32) / S + y0) - top) / Ht, 0, 1)[:, None]
    c_top = np.array([100, 106, 144], np.float32)
    c_mid = np.array([82, 87, 121], np.float32)
    c_bot = np.array([56, 58, 88], np.float32)
    grad = np.where(ty < 0.55, c_top + (c_mid - c_top) * (ty / 0.55), c_mid + (c_bot - c_mid) * ((ty - 0.55) / 0.45))
    arr[..., :3] = grad[:, None, :]
    tx = (np.arange(Wp, dtype=np.float32) / S + x0 - cx) / hw
    arr[..., :3] += ((np.clip(1 - np.abs(tx), 0, 1) ** 2 * 12.0)[None, :] * (1 - ty))[..., None]
    arr[..., 3] = np.asarray(msk, np.float32)
    patch = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGBA')
    dr = ImageDraw.Draw(patch)
    # chanfro/realce superior (luz fria)
    dr.line([q(cx - top_w + 1.6, top + 1.5), q(cx + top_w - 1.6, top + 1.5)], fill=(168, 180, 222, 255), width=int(1.1 * S))
    dr.line([q(cx - hw + 1.6, top + 9.6), q(cx - top_w + 1.5, top + 2.6)], fill=(128, 136, 176, 200), width=int(1.0 * S))
    dr.line([q(cx + hw - 1.6, top + 9.6), q(cx + top_w - 1.5, top + 2.6)], fill=(112, 118, 156, 170), width=int(1.0 * S))
    # runas-diamante
    for dcx in (cx - 29.5, cx + 29.5):
        dcy = top + 16.2
        dia = lambda s: [q(dcx, dcy - s), q(dcx + s * 0.8, dcy), q(dcx, dcy + s), q(dcx - s * 0.8, dcy)]
        dr.polygon(dia(6.2), fill=(36, 34, 56, 235))
        dr.line(dia(6.2) + [q(dcx, dcy - 6.2)], fill=(240, 218, 146, 255), width=int(2.1 * S), joint='curve')
        dr.polygon(dia(1.5), fill=(255, 238, 178, 255))
    # friso dourado horizontal
    gy = top + 29.4
    dr.line([q(cx - 37.5, gy + 1.6), q(cx + 37.5, gy + 1.6)], fill=(34, 28, 40, 190), width=int(1.3 * S))
    dr.line([q(cx - 38.0, gy), q(cx + 38.0, gy)], fill=(230, 188, 86, 255), width=int(2.6 * S))
    dr.line([q(cx - 36.5, gy - 0.9), q(cx + 36.5, gy - 0.9)], fill=(255, 240, 172, 235), width=int(0.9 * S))
    # contorno escuro
    dr.line([q(*p) for p in pts] + [q(*pts[0])], fill=(14, 12, 24, 255), width=int(1.5 * S), joint='curve')
    small = patch.resize((x1 - x0, y1 - y0), Image.LANCZOS)
    base = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).convert('RGBA')
    base.alpha_composite(small, (x0, y0))
    return np.asarray(base.convert('RGB')).astype(np.float32)


def _clean_portrait_conduits(img):
    """Remove os arcos curvos decorativos que ligam os pedestais ao emblema
    central (dourado à esquerda, violeta à direita) — fora do emblema."""
    H, W = img.shape[:2]
    band = np.zeros((H, W), np.uint8)
    left = [(186, 1581), (188, 1585), (191, 1588), (194, 1591), (197, 1592), (203, 1595), (209, 1599), (225, 1605),
            (240, 1610), (255, 1614), (270, 1618), (285, 1621), (300, 1624), (315, 1628), (330, 1630),
            (345, 1632), (360, 1634), (375, 1635), (390, 1636), (404, 1637)]
    right = [(680, 1637), (705, 1635), (720, 1632), (735, 1630), (750, 1629), (765, 1626), (780, 1624),
             (795, 1621), (810, 1617), (825, 1612), (840, 1607), (855, 1600), (870, 1593), (882, 1588),
             (888, 1584), (895, 1579)]
    for pts in (left, right):
        cv2.polylines(band, [np.array(pts, np.int32)], False, 255, thickness=34, lineType=cv2.LINE_8)
    m = band > 0
    yy, xx = np.mgrid[0:H, 0:W]
    m &= ((xx <= 404) | (xx >= 680))
    # não apaga o pedestal (chapéu/topo do corpo): o arco some atrás dele
    half = np.where(yy <= 1574.5, 46.4, 35.5)
    m &= ~(((np.abs(xx - 149) <= half) | (np.abs(xx - 931) <= half)) & (yy >= 1500))
    return _vinterp_fill(img, m)


def clean_portrait_pedestal_gems(img):
    """Retira as duas gemas pintadas dos pedestais do retrato: clona o deck
    limpo atrás de cada uma, redesenha o chapéu de pedra do pedestal e remove
    os arcos condutores estáticos (dourado/violeta) até o emblema."""
    img = _clean_portrait_conduits(img)
    img = _clone_pedestal_deck(img, 149.0, +1.0)
    img = _clone_pedestal_deck(img, 931.0, -1.0)
    img = _draw_pedestal_cap(img, 149.0)
    img = _draw_pedestal_cap(img, 931.0)
    return img


# ===========================================================================
# Especificações das artes
# ===========================================================================
def wide_spec():
    return {
        'name': 'wide',
        'arena': (1023.05, 469.5, 495.85, 362.46),
        'rim_ring': (0.935, 1.035),
        'sky_ymax': 660,
        'struct_ymax': 660,
        'star_seed': 5101,
        'struct_polys': [
            [(54, 192), (54, 174), (56, 162), (68, 155), (77, 82), (86, 85), (95, 118), (101, 152), (112, 124), (122, 74), (129, 56),
             (137, 88), (148, 130), (153, 152), (161, 130), (171, 102), (177, 99), (186, 120), (196, 140), (191, 152), (196, 163),
             (204, 170), (204, 193), (184, 193), (184, 322), (74, 322), (74, 193)],
            [(48, 322), (206, 322), (206, 346), (197, 346), (197, 468), (212, 468), (212, 494), (198, 494), (198, 640), (56, 640),
             (56, 494), (44, 494), (44, 468), (58, 468), (58, 346), (48, 346)],
            [(220, 440), (278, 440), (278, 566), (284, 566), (284, 584), (276, 584), (276, 640), (220, 640), (220, 584), (208, 584),
             (208, 566), (222, 566)],
            [(446, 440), (522, 440), (522, 640), (446, 640)],
            [(350, 232), (448, 232), (448, 248), (441, 252), (441, 288), (448, 290), (448, 302), (442, 306), (442, 466), (455, 468),
             (455, 484), (440, 486), (440, 556), (458, 558), (458, 580), (442, 582), (442, 640), (352, 640), (352, 582), (337, 580),
             (337, 558), (350, 556), (350, 486), (341, 484), (341, 468), (352, 466), (352, 306), (350, 302), (350, 290), (355, 288),
             (355, 252), (350, 248)],
            [(377, 236), (388, 205), (391, 184), (396, 160), (402, 184), (406, 205), (420, 236)],
            [(1640, 252), (1692, 252), (1700, 300), (1708, 302), (1708, 320), (1698, 322), (1698, 368), (1706, 372), (1706, 390),
             (1696, 392), (1696, 468), (1722, 472), (1722, 492), (1708, 494), (1708, 556), (1721, 560), (1721, 578), (1710, 580),
             (1710, 636), (1725, 640), (1725, 700), (1600, 700), (1600, 640), (1630, 636), (1630, 580), (1621, 578), (1621, 560),
             (1632, 556), (1632, 494), (1628, 492), (1628, 472), (1636, 468), (1636, 392), (1626, 390), (1626, 372), (1636, 368),
             (1636, 322), (1628, 320), (1628, 302), (1636, 300)],
            [(1990, 300), (2048, 290), (2048, 660), (1974, 660), (1974, 560), (1982, 552), (1996, 548), (1996, 520), (1988, 516),
             (1988, 400), (1994, 392), (1994, 382), (1984, 372), (1980, 362), (1994, 352), (1990, 318)],
        ],
        'struct_ellipses': [(1480, 104, 41, 41, 0), (1484, 109, 88, 25, -13), (1924, 418, 142, 154, 0)],
        'wide_ellipses': [(1924, 418, 148, 160, 0)],
        'wheel_crown': (1928, 418, 146, 150, 101, 96),
        'struct_extra': [(393, 180, 30, 26), (393, 234, 44, 9)],
        'protect_ellipses': [(1480, 104, 46, 46, 0), (1484, 109, 94, 31, -13), (1668, 272, 42, 40, 0), (1928, 406, 104, 98, 0),
                             (1343, 179, 16, 16, 0)],
        'sky_extra': [(394, 174, 96, 82), (1672, 258, 112, 100), (1782, 268, 28, 60)],
        'protect_rects': [(793, 0, 1241, 236)],
        'protect_polys': [[(1797, 224), (1828, 224), (1828, 350), (1797, 350)],
                          [(1754, 480), (1766, 483), (1775, 562), (1772, 579), (1752, 584), (1733, 573), (1733, 550), (1744, 483)]],
        'extra_clean_polys': [[(1806, 256), (1842, 256), (1842, 338), (1806, 338)]],
        'debris': WIDE_DEBRIS,
    }


def portrait_spec():
    return {
        'name': 'portrait',
        'arena': (537.2, 894.1, 483.6, 589.8),
        'rim_ring': (0.935, 1.055),
        'sky_ymax': 372,
        'struct_ymax': 372,
        'star_seed': 5202,
        'protect_rects': [(273, 0, 827, 447)],
        'sky_extra': [(120, 232, 78, 62), (930, 232, 78, 62)],
        'struct_polys': [
            [(69, 309), (73, 300), (85, 296), (88, 222), (100, 235), (112, 262), (123, 200), (134, 236), (148, 264), (160, 230),
             (172, 242), (176, 297), (180, 300), (184, 310), (172, 322), (172, 400), (79, 400), (79, 322)],
            [(893, 325), (893, 312), (900, 302), (910, 298), (938, 226), (952, 270), (966, 290), (976, 300), (986, 303), (986, 325),
             (980, 328), (980, 430), (897, 430), (897, 328)],
            [(0, 1500), (80, 1470), (260, 1447), (540, 1434), (820, 1447), (1000, 1470), (1080, 1500), (1080, 1920), (0, 1920)],
        ],
        'struct_ellipses': [(540, 950, 512, 628, 0)],
        'debris': PORTRAIT_DEBRIS,
    }


def wide_art(S=2):
    def sky(bx0, by0, bw, bh, S):
        stops = [(0, (15, 12, 36)), (35, (22, 16, 44)), (65, (29, 20, 50)), (90, (34, 24, 56)),
                 (112, (28, 20, 46)), (132, (23, 17, 38)), (155, (21, 17, 35)), (190, (19, 17, 34)), (230, (18, 17, 34))]
        return make_sky(bx0, by0, bw, bh, S, stops, 1401, tint_center=(1024, 70, 150, 62, (5, 2, 10)), star_count=42, sparkle_count=4)

    def rim(layer, bx0, by0, bw, bh, S):
        spec = {
            'y0': lambda X: 105.5 + 0.00082 * (X - 1024.0) ** 2,
            'rim_end': 26.0,
            'gold_lo': 15.0,
            'seams': (42.0, 1011.0, 2.4, 0.60),
            'rim_profile': [(-1.6, (20, 16, 42), 0), (-0.4, (60, 62, 112), 0.55), (0.7, (182, 204, 250), 1.0),
                            (1.6, (170, 190, 246), 1.0), (2.8, (112, 114, 180), 1.0), (5.0, (80, 82, 140), 1.0),
                            (9.0, (65, 67, 116), 1.0), (13.0, (54, 55, 96), 1.0), (14.7, (50, 48, 88), 1.0),
                            (15.0, (194, 146, 88), 1.0), (16.3, (214, 166, 98), 1.0), (17.6, (150, 108, 82), 1.0),
                            (18.8, (78, 50, 72), 1.0), (21.0, (45, 30, 54), 1.0), (24.5, (33, 24, 42), 1.0),
                            (26.0, (27, 20, 36), 1.0), (27.0, (27, 20, 36), 0.0)],
        }
        ic = [(126, (27, 20, 38)), (150, (24, 18, 36)), (180, (20, 17, 33)), (230, (18, 17, 33))]
        img = build_rim(bx0, by0, bw, bh, S, spec, ic, ((110, 130, 255, 65), 3.5, 3.0))
        layer.alpha_composite(img)
        return layer

    def shrine(layer, bx0, by0, bw, bh, S):
        spec = {
            'base': [(950, 128), (1098, 128), (1094, 148), (954, 148)],
            'base_blocks': [([(950, 128), (958, 128), (960, 148), (954, 148)], (40, 34, 76, 210)),
                            ([(1090, 128), (1098, 128), (1094, 148), (1088, 148)], (40, 34, 76, 210))],
            'wings': [
                {'pts': [(966, 47), (991, 54), (997, 132), (966, 139), (956, 101), (958, 68)],
                 'ctop': (196, 204, 252), 'cbot': (96, 106, 196), 'atop': 205, 'abot': 140,
                 'facets': [([(966, 47), (979, 53), (972, 96), (961, 73)], (236, 240, 255, 95)),
                            ([(991, 54), (997, 132), (985, 123), (979, 88), (972, 96)], (82, 88, 166, 85)),
                            ([(956, 101), (966, 139), (960, 131), (961, 101)], (76, 84, 160, 70))],
                 'ridges': [([(979, 53), (982, 136)], (224, 232, 255, 130), 1.1),
                            ([(961, 73), (972, 96), (985, 123)], (205, 216, 255, 80), 0.9)]},
                {'pts': [(1082, 47), (1057, 54), (1051, 132), (1082, 139), (1092, 101), (1090, 68)],
                 'ctop': (196, 204, 252), 'cbot': (96, 106, 196), 'atop': 205, 'abot': 140,
                 'facets': [([(1082, 47), (1069, 53), (1076, 96), (1087, 73)], (236, 240, 255, 95)),
                            ([(1057, 54), (1051, 132), (1063, 123), (1069, 88), (1076, 96)], (82, 88, 166, 85)),
                            ([(1092, 101), (1082, 139), (1088, 131), (1087, 101)], (76, 84, 160, 70))],
                 'ridges': [([(1069, 53), (1066, 136)], (224, 232, 255, 130), 1.1),
                            ([(1087, 73), (1076, 96), (1063, 123)], (205, 216, 255, 80), 0.9)]},
            ],
            'socket': {'pts': [(1008, 127), (1040, 127), (1035, 148), (1013, 148)], 'trim': [(1013, 143), (1035, 143)],
                       'facets': [([(1015, 128), (1033, 128), (1029, 136), (1019, 136)], (150, 150, 235, 95))]},
            'runes': [(972, 93, 6.4, 1.7), (1076, 93, 6.4, 1.7), (971, 135, 4.2, 1.4), (1077, 135, 4.2, 1.4)],
            'base_hi_w': 1.3, 'trim_w': 2.2,
        }
        return draw_shrine(layer, bx0, by0, S, spec)

    return sky, rim, shrine


def portrait_art(S=2):
    def sky(bx0, by0, bw, bh, S):
        stops = [(0, (20, 13, 28)), (30, (25, 15, 35)), (60, (33, 20, 46)), (90, (42, 26, 56)),
                 (120, (46, 29, 58)), (150, (50, 31, 58)), (180, (61, 38, 67)), (215, (73, 45, 88)),
                 (250, (81, 49, 99)), (290, (82, 50, 102)), (330, (70, 42, 90)), (365, (59, 36, 77)),
                 (412, (47, 31, 64)), (440, (44, 30, 60))]
        return make_sky(bx0, by0, bw, bh, S, stops, 2402, tint_center=(540, 245, 120, 110, (8, 2, 16)), star_count=76, sparkle_count=6)

    def rim(layer, bx0, by0, bw, bh, S):
        spec = {
            'y0': lambda X: 322.5 + 0.00093 * (X - 540.0) ** 2,
            'rim_end': 43.0,
            'gold_lo': 31.0,
            'seams': (64.0, 548.0, 3.4, 0.62),
            'rim_profile': [(-2.4, (40, 26, 62), 0), (-0.6, (90, 95, 160), 0.5), (1.2, (205, 185, 250), 1.0),
                            (2.6, (188, 170, 246), 1.0), (4.6, (114, 118, 198), 1.0), (8.0, (78, 82, 150), 1.0),
                            (14.0, (58, 66, 126), 1.0), (22.0, (50, 60, 112), 1.0), (27.5, (44, 50, 96), 1.0),
                            (30.5, (40, 40, 82), 1.0), (31.5, (190, 150, 104), 1.0), (33.2, (224, 184, 124), 1.0),
                            (35.0, (158, 122, 104), 1.0), (36.4, (84, 62, 88), 1.0), (38.2, (55, 40, 66), 1.0),
                            (41.0, (38, 27, 48), 1.0), (43.0, (29, 21, 38), 1.0), (44.5, (29, 21, 38), 0.0)],
        }
        ic = [(360, (36, 25, 48)), (372, (30, 22, 42)), (400, (23, 18, 35)), (432, (19, 17, 32))]
        layer.alpha_composite(build_rim(bx0, by0, bw, bh, S, spec, ic, ((150, 140, 255, 80), 4.0, 3.4)))
        return layer

    def shrine(layer, bx0, by0, bw, bh, S):
        spec = {
            'base': [(448, 307), (652, 307), (646, 330), (454, 330)],
            'base_blocks': [([(448, 307), (460, 307), (462, 330), (454, 330)], (42, 35, 80, 215)),
                            ([(640, 307), (652, 307), (646, 330), (638, 330)], (42, 35, 80, 215))],
            'wings': [
                {'pts': [(462, 180), (492, 190), (501, 306), (468, 312), (446, 272), (448, 220), (454, 196)],
                 'ctop': (206, 210, 255), 'cbot': (112, 118, 210), 'atop': 205, 'abot': 150,
                 'facets': [([(462, 180), (478, 188), (470, 242), (452, 214)], (242, 244, 255, 105)),
                            ([(492, 190), (501, 306), (486, 293), (478, 238)], (88, 92, 178, 85)),
                            ([(446, 272), (468, 312), (456, 306), (448, 272)], (82, 86, 170, 70))],
                 'ridges': [([(479, 188), (482, 306)], (228, 234, 255, 135), 1.5),
                            ([(452, 214), (470, 242), (486, 293)], (210, 218, 255, 85), 1.2)]},
                {'pts': [(618, 180), (588, 190), (579, 306), (612, 312), (634, 272), (632, 220), (626, 196)],
                 'ctop': (206, 210, 255), 'cbot': (112, 118, 210), 'atop': 205, 'abot': 150,
                 'facets': [([(618, 180), (602, 188), (610, 242), (628, 214)], (242, 244, 255, 105)),
                            ([(588, 190), (579, 306), (594, 293), (602, 238)], (88, 90, 178, 85)),
                            ([(634, 272), (612, 312), (624, 306), (632, 272)], (82, 86, 170, 70))],
                 'ridges': [([(601, 188), (598, 306)], (228, 234, 255, 135), 1.5),
                            ([(628, 214), (610, 242), (594, 293)], (210, 218, 255, 85), 1.2)]},
            ],
            'socket': {'pts': [(512, 303), (568, 303), (560, 332), (520, 332)], 'trim': [(520, 324), (560, 324)],
                       'facets': [([(522, 304), (558, 304), (550, 316), (530, 316)], (154, 152, 238, 100))]},
            'runes': [(468, 242, 10.5, 2.7), (612, 242, 10.5, 2.7), (476, 297, 8.0, 2.3), (604, 297, 8.0, 2.3)],
            'base_hi_w': 2.0, 'trim_w': 3.2,
        }
        return draw_shrine(layer, bx0, by0, S, spec)

    return sky, rim, shrine


WIDE_MASK = [(912, -20), (1136, -20), (1142, 45), (1178, 70), (1182, 120), (1150, 162), (1110, 198),
             (1076, 230), (972, 230), (938, 198), (898, 162), (866, 120), (866, 70), (906, 45)]
PORTRAIT_MASK = [(400, 2), (680, 2), (700, 55), (730, 115), (770, 170), (786, 220), (786, 260), (772, 310),
                 (746, 360), (702, 402), (540, 424), (378, 402), (336, 360), (308, 310), (294, 260), (294, 220),
                 (310, 170), (350, 115), (380, 55)]
WIDE_BOX = (800, 0, 1234, 230)
PORTRAIT_BOX = (280, 0, 820, 440)


def build_wide(meta_out, save=True):
    S = 2
    orig = load_original(REL_WIDE, 'match-ultrawide.jpg')
    img = np.asarray(orig).astype(np.float32)
    spec = wide_spec()
    img, stats = remove_static_lightning(img, spec)
    # topo central (gema principal pintada)
    sky, rim, shrine = wide_art(S)
    out_path = os.path.join(MAP_DIR, 'match-ultrawide.jpg') if save else None
    pil = process(img, WIDE_BOX, S, WIDE_MASK, 5, sky, rim, shrine, None)
    img = np.asarray(pil).astype(np.float32)
    # gemas secundárias
    img = rebuild_tower2_spire(img)
    img = rebuild_tower3_cup(img)
    img = rebuild_wheel_hub(img)
    # destroços: sprites recortados da arte já limpa; depois o fundo atrás deles
    sprites = extract_debris_sprites(img, spec['debris'])
    # a laje w6 tinha raios estáticos cruzando a pedra na arte original: usa o
    # recorte limpo da laje irmã w11 (mesma família de runas) reescalado
    by_name = {s['name']: s for s in sprites}
    if 'w6' in by_name and 'w11' in by_name:
        a, b = by_name['w11'], by_name['w6']
        b['img'] = a['img'].resize((b['w'], b['h']), Image.LANCZOS)
    if save:
        meta_out['debris'].update(pack_atlas(sprites, os.path.join(FX_DIR, 'debris-sheet.webp'), max_w=512))
    img = remove_debris(img, spec['debris'])
    final = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    if save:
        final.save(out_path, quality=94, subsampling=0)
        print('%-24s %4dx%-4d %5d KB' % (os.path.basename(out_path), final.size[0], final.size[1], os.path.getsize(out_path) // 1024))
    print('wide lightning:', stats)
    return final, sprites, meta_out


def build_portrait(meta_out, save=True):
    S = 2
    orig = load_original(REL_PORTRAIT, 'match-portrait.jpg')
    img = np.asarray(orig).astype(np.float32)
    spec = portrait_spec()
    img, stats = remove_static_lightning(img, spec)
    sky, rim, shrine = portrait_art(S)
    out_path = os.path.join(MAP_DIR, 'match-portrait.jpg') if save else None
    pil = process(img, PORTRAIT_BOX, S, PORTRAIT_MASK, 11, sky, rim, shrine, None)
    img = np.asarray(pil).astype(np.float32)
    img = clean_portrait_pedestal_gems(img)
    sprites = extract_debris_sprites(img, spec['debris'])
    img = remove_debris(img, spec['debris'])
    final = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    if save:
        final.save(out_path, quality=94, subsampling=0)
        print('%-24s %4dx%-4d %5d KB' % (os.path.basename(out_path), final.size[0], final.size[1], os.path.getsize(out_path) // 1024))
    print('portrait lightning:', stats)
    return final, sprites, meta_out


def main():
    os.makedirs(FX_DIR, exist_ok=True)
    meta = {'wide': {}, 'portrait': {}, 'debris': {}}
    save = '--dry' not in sys.argv
    final_w, sp_w, meta = build_wide(meta, save=save)
    final_p, sp_p, meta = build_portrait(meta, save=save)
    if save:
        # atlas final: junta destroços das duas artes num único sheet
        all_sprites = sp_w + sp_p
        meta['debris'] = pack_atlas(all_sprites, os.path.join(FX_DIR, 'debris-sheet.webp'), max_w=512)
        for s in all_sprites:
            k = 'wide' if s in sp_w else 'portrait'
            m = meta['debris'][s['name']]
            meta[k][s['name']] = {'x': round(s['cx'], 1), 'y': round(s['cy'], 1), 'w': s['w'], 'h': s['h'],
                                  'fx': m['fx'], 'fy': m['fy'], 'fw': m['fw'], 'fh': m['fh']}
        out_meta = sys.argv[sys.argv.index('--meta') + 1] if '--meta' in sys.argv else os.path.join(os.path.dirname(ROOT), 'debris_meta.json')
        with open(out_meta, 'w', encoding='utf-8') as f:
            json.dump(meta, f, ensure_ascii=False, indent=1)
        print('meta ->', out_meta, '| sprites:', len(all_sprites))
    else:
        # dry-run: só prévias em tmp
        tmp = os.path.join(os.environ.get('TEMP', '.'), 'opencode', 'gemwork', 'review')
        os.makedirs(tmp, exist_ok=True)
        fw = final_w.copy(); fw.thumbnail((1400, 900), Image.LANCZOS); fw.save(os.path.join(tmp, 'new-wide-full.jpg'), quality=88)
        fp = final_p.copy(); fp.thumbnail((700, 1100), Image.LANCZOS); fp.save(os.path.join(tmp, 'new-port-full.jpg'), quality=88)
        print('dry previews ->', tmp)


if __name__ == '__main__':
    main()
