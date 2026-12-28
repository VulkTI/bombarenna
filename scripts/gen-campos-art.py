# -*- coding: utf-8 -*-
"""
Arte propria do mapa Campos Gramados (4 JPGs) -- 100% procedural, deterministica.

Saida em public/assets/maps/campos-gramados/:
    thumb.jpg           640x400   (<= 90 KB)
    lobby-bg.jpg        1920x1080 (<= 450 KB)
    match-ultrawide.jpg 2048x864  (<= 650 KB, 21:9)
    match-portrait.jpg  1080x1920 (<= 450 KB)
    fx/windmill-rotor.webp      1024x1024 RGBA (rotor do moinho animado na partida)
    fx/windmill-flag-sheet.webp 12x(144x72) RGBA (bandeirola do moinho, 12 quadros)
Pre-visualizacoes em %TEMP%\\opencode\\campo-preview\\.

Uso:
    py scripts/gen-campos-art.py [all|thumb|lobby|wide|portrait|rotor|flag] [--crops]

Estilo: ilustracao painterly de hora dourada (conto de fadas): ceu dramatico
com nuvens volumetricas, colinas em camadas com nevoa, moinho de pedra, carvalho
antigo, arco de pedra com runas, casinha, caminho de pedras, prado florido.
Sem texto, logo ou UI. JPG progressivo, sRGB, RGB sem alfa.
"""
import math
import os
import random
import sys
import time

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'assets', 'maps', 'campos-gramados')
PREVIEW = os.path.join(os.environ.get('TEMP', '.'), 'opencode', 'campo-preview')
os.makedirs(PREVIEW, exist_ok=True)

TAU = 2.0 * math.pi


# ===========================================================================
# Utilidades gerais
# ===========================================================================
def clamp(x, a=0.0, b=1.0):
    return a if x < a else (b if x > b else x)


def mixc(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)


def shade(c, k):
    return (clamp(c[0] * k, 0, 255), clamp(c[1] * k, 0, 255), clamp(c[2] * k, 0, 255))


def lighten(c, t, target=(255, 244, 214)):
    return mixc(c, target, t)


def ic(c, a=255):
    return (int(clamp(round(c[0]), 0, 255)), int(clamp(round(c[1]), 0, 255)),
            int(clamp(round(c[2]), 0, 255)), int(clamp(round(a), 0, 255)))


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-9), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def grad_map(t, stops):
    """Mapeia array escalar t em cores: stops = [(pos, (r,g,b)), ...]."""
    t = np.clip(t, 0.0, 1.0)
    pos = np.array([s[0] for s in stops], np.float32)
    cols = np.array([s[1] for s in stops], np.float32)
    out = np.empty(t.shape + (3,), np.float32)
    for ch in range(3):
        out[..., ch] = np.interp(t, pos, cols[:, ch])
    return out


def ellipse_pts(cx, cy, rx, ry, rot=0.0, n=22, jitter=0.0, rng=None):
    pts = []
    cr, sr = math.cos(rot), math.sin(rot)
    for i in range(n):
        a = TAU * i / n
        k = 1.0 + (rng.uniform(-jitter, jitter) if (rng is not None and jitter > 0) else 0.0)
        x, y = rx * k * math.cos(a), ry * k * math.sin(a)
        pts.append((cx + x * cr - y * sr, cy + x * sr + y * cr))
    return pts


def bez2(p0, p1, p2, n=14):
    out = []
    for i in range(n + 1):
        t = i / n
        a, b, c = (1 - t) ** 2, 2 * (1 - t) * t, t * t
        out.append((a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]))
    return out


def bez3(p0, p1, p2, p3, n=18):
    out = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        a, b, c, d = u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t
        out.append((a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
                    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]))
    return out


def rot_pt(x, y, cx, cy, ang):
    ca, sa = math.cos(ang), math.sin(ang)
    return (cx + x * ca - y * sa, cy + x * sa + y * ca)


# ===========================================================================
# Ruido (numpy + PIL)
# ===========================================================================
def _resize_f(arr, w, h, resample=Image.BICUBIC):
    return np.asarray(Image.fromarray(np.ascontiguousarray(arr, dtype=np.float32), 'F').resize((w, h), resample), np.float32)


def fbm(W, H, cx, cy, octaves=5, rng=None, gain=0.5, lac=2.0, normal=True, ridged=False):
    """fBm de ruido de valor (grade aleatoria reescalada com bicubica)."""
    if rng is None:
        rng = np.random.default_rng(1)
    fx, fy = max(1.0, float(cx)), max(1.0, float(cy))
    out = np.zeros((H, W), np.float32)
    amp, norm = 1.0, 0.0
    for _ in range(octaves):
        gx, gy = int(math.ceil(fx)) + 2, int(math.ceil(fy)) + 2
        g = rng.random((gy, gx)).astype(np.float32)
        n = _resize_f(g, W, H)
        if ridged:
            n = 1.0 - np.abs(2.0 * n - 1.0)
        out += amp * n
        norm += amp
        amp *= gain
        fx *= lac
        fy *= lac
        if fx > W * 1.2 or fy > H * 1.2:
            break
    out /= norm
    if normal:
        lo, hi = float(out.min()), float(out.max())
        out = (out - lo) / (hi - lo + 1e-6)
    return out


def _box1(a, r, axis):
    if r < 1:
        return a
    pad = [(r + 1, r) if i == axis else (0, 0) for i in range(a.ndim)]
    p = np.pad(a, pad, mode='edge').astype(np.float64)
    cs = np.cumsum(p, axis=axis)
    n = a.shape[axis]
    hi = [slice(None)] * a.ndim
    lo = [slice(None)] * a.ndim
    hi[axis] = slice(2 * r + 1, 2 * r + 1 + n)
    lo[axis] = slice(0, n)
    return ((cs[tuple(hi)] - cs[tuple(lo)]) / (2 * r + 1)).astype(np.float32)


def gauss_blur(a, sigma):
    """Aproximacao gaussiana rapida (3 box blurs) para arrays 2D float32."""
    r = int(round(max(0.5, sigma) * 0.85))
    if r < 1:
        return a
    b = _box1(_box1(a, r, 0), r, 1)
    b = _box1(_box1(b, r, 0), r, 1)
    b = _box1(_box1(b, r, 0), r, 1)
    return b


# ===========================================================================
# Canvas (RGB float32) e Layer (RGBA vetorial com supersampling)
# ===========================================================================
class Canvas:
    def __init__(self, W, H, fill=(0, 0, 0)):
        self.W, self.H = int(W), int(H)
        self.rgb = np.empty((self.H, self.W, 3), np.float32)
        self.rgb[:] = np.array(fill, np.float32)

    def over(self, img, x0=0, y0=0, opacity=1.0):
        arr = np.asarray(img, np.float32)
        x0, y0 = int(round(x0)), int(round(y0))
        if arr.ndim == 2:
            arr = np.repeat(arr[:, :, None], 3, axis=2)
        h, w = arr.shape[:2]
        xs0, ys0 = max(0, -x0), max(0, -y0)
        xs1, ys1 = min(w, self.W - x0), min(h, self.H - y0)
        if xs1 <= xs0 or ys1 <= ys0:
            return
        sub = arr[ys0:ys1, xs0:xs1]
        dst = self.rgb[y0 + ys0:y0 + ys1, x0 + xs0:x0 + xs1]
        if arr.shape[2] == 3:
            dst[:] = sub
        else:
            a = sub[..., 3:4] / 255.0 * opacity
            dst[:] = dst * (1.0 - a) + sub[..., :3] * a

    def glow(self, cx, cy, rx, ry, color, strength=0.8, power=2.0, mode='screen'):
        x0 = max(0, int(cx - rx))
        x1 = min(self.W, int(cx + rx) + 1)
        y0 = max(0, int(cy - ry))
        y1 = min(self.H, int(cy + ry) + 1)
        if x1 <= x0 or y1 <= y0:
            return
        xs = np.arange(x0, x1, dtype=np.float32) - cx
        ys = np.arange(y0, y1, dtype=np.float32) - cy
        d = np.sqrt((xs[None, :] / rx) ** 2 + (ys[:, None] / ry) ** 2)
        f = np.clip(1.0 - d, 0.0, 1.0) ** power
        sub = self.rgb[y0:y1, x0:x1]
        c = np.array(color, np.float32)
        if mode == 'add':
            sub += (f * strength)[..., None] * c[None, None, :]
        else:
            k = (f * strength)[..., None] * (c / 255.0)[None, None, :]
            sub[:] = 255.0 - (255.0 - sub) * (1.0 - k)
        np.clip(sub, 0, 255, out=sub)

    def blob(self, cx, cy, rx, ry, color, strength=0.5, power=2.0, mode='paint', tint=(0.42, 0.52, 0.60), spread=1.8):
        """Mancha suave eliptica: paint (mistura cor), mul (multiplica tint), add (soma cor*strength)."""
        rx = max(1.0, rx)
        ry = max(1.0, ry)
        x0 = max(0, int(cx - rx * spread))
        x1 = min(self.W, int(cx + rx * spread) + 1)
        y0 = max(0, int(cy - ry * spread))
        y1 = min(self.H, int(cy + ry * spread) + 1)
        if x1 <= x0 or y1 <= y0:
            return
        xs = (np.arange(x0, x1, dtype=np.float32) - cx) / rx
        ys = (np.arange(y0, y1, dtype=np.float32) - cy) / ry
        d2 = xs[None, :] ** 2 + ys[:, None] ** 2
        f = np.clip(1.0 - d2 / (spread * spread), 0.0, 1.0) ** power * strength
        sub = self.rgb[y0:y1, x0:x1]
        f = f[..., None]
        if mode == 'mul':
            t = np.array(tint, np.float32)[None, None, :]
            sub[:] = sub * (1.0 - f + f * t)
        elif mode == 'add':
            sub += f * np.array(color, np.float32)[None, None, :]
        else:
            sub[:] = sub * (1.0 - f) + np.array(color, np.float32)[None, None, :] * f
        np.clip(sub, 0, 255, out=sub)


class RgbaCanvas:
    """Canvas transparente (RGB + alfa) para camadas de FX recortadas da arte.

    Aceita os mesmos `over(img, x0, y0, opacity)` das Layers (flores, folhas,
    tufos) usando composicao src-over padrao sobre fundo transparente.
    """

    def __init__(self, W, H):
        self.W, self.H = int(W), int(H)
        self.rgb = np.zeros((self.H, self.W, 3), np.float32)
        self.a = np.zeros((self.H, self.W), np.float32)  # 0..255

    def over(self, img, x0=0, y0=0, opacity=1.0):
        arr = np.asarray(img, np.float32)
        if arr.ndim == 2:
            arr = np.repeat(arr[:, :, None], 3, axis=2)
        x0, y0 = int(round(x0)), int(round(y0))
        h, w = arr.shape[:2]
        xs0, ys0 = max(0, -x0), max(0, -y0)
        xs1, ys1 = min(w, self.W - x0), min(h, self.H - y0)
        if xs1 <= xs0 or ys1 <= ys0:
            return
        sub = arr[ys0:ys1, xs0:xs1]
        src_a = sub[..., 3] / 255.0 * opacity
        da = self.a[y0 + ys0:y0 + ys1, x0 + xs0:x0 + xs1] / 255.0
        out_a = src_a + da * (1.0 - src_a)
        nz = out_a > 1e-5
        dst = self.rgb[y0 + ys0:y0 + ys1, x0 + xs0:x0 + xs1]
        num = sub[..., :3] * src_a[..., None] + dst * (da * (1.0 - src_a))[..., None]
        safe = np.where(nz, out_a, 1.0)
        dst[:] = np.where(nz[..., None], num / safe[..., None], dst)
        self.a[y0 + ys0:y0 + ys1, x0 + xs0:x0 + xs1] = np.clip(out_a * 255.0, 0, 255)


class Layer:
    """Camada RGBA desenhada em supersampling e reduzida com LANCZOS."""

    def __init__(self, W, H, ss=2, bbox=None):
        x0, y0, x1, y1 = bbox if bbox is not None else (0, 0, W, H)
        x0 = max(0, int(math.floor(x0)))
        y0 = max(0, int(math.floor(y0)))
        x1 = min(W, int(math.ceil(x1)))
        y1 = min(H, int(math.ceil(y1)))
        if x1 <= x0:
            x1 = min(W, x0 + 1)
        if y1 <= y0:
            y1 = min(H, y0 + 1)
        self.W, self.H, self.ss = W, H, ss
        self.x0, self.y0, self.x1, self.y1 = x0, y0, x1, y1
        self.w, self.h = (x1 - x0) * ss, (y1 - y0) * ss
        self.img = Image.new('RGBA', (self.w, self.h), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.img)

    def p(self, x, y):
        return ((x - self.x0) * self.ss, (y - self.y0) * self.ss)

    def q(self, pts):
        s, ox, oy = self.ss, self.x0, self.y0
        return [((x - ox) * s, (y - oy) * s) for x, y in pts]

    def k(self, v):
        return v * self.ss

    def finish(self, blur=0.0, opacity=1.0):
        img = self.img
        if blur > 0:
            img = img.convert('RGBa').filter(ImageFilter.GaussianBlur(blur * self.ss)).convert('RGBA')
        out = img.convert('RGBa').resize((self.x1 - self.x0, self.y1 - self.y0), Image.LANCZOS).convert('RGBA')
        if opacity != 1.0:
            arr = np.asarray(out, np.float32).copy()
            arr[..., 3] = np.clip(arr[..., 3] * opacity, 0, 255)
            out = Image.fromarray(arr.astype(np.uint8), 'RGBA')
        return out

    def put(self, cv, blur=0.0, opacity=1.0):
        cv.over(self.finish(blur, opacity), self.x0, self.y0)
        return cv

    def mask_img(self):
        return self.img.getchannel('A')


def lpoly(L, pts, col, alpha=255):
    if len(pts) < 3:
        return
    L.d.polygon(L.q(pts), fill=ic(col, alpha))


def lell(L, x, y, rx, ry, col, alpha=255, rot=0.0, n=18):
    if rx <= 0 or ry <= 0:
        return
    if abs(rot) < 1e-4:
        a = L.p(x - rx, y - ry)
        b = L.p(x + rx, y + ry)
        L.d.ellipse((a[0], a[1], b[0], b[1]), fill=ic(col, alpha))
    else:
        lpoly(L, ellipse_pts(x, y, rx, ry, rot, n), col, alpha)


def lline(L, pts, col, w, alpha=255, caps=True):
    if len(pts) < 2:
        return
    ww = max(1, int(round(w * L.ss)))
    L.d.line(L.q(pts), fill=ic(col, alpha), width=ww, joint='curve')
    if caps and ww > 2:
        r = ww * 0.5
        for (x, y) in (pts[0], pts[-1]):
            a = L.p(x, y)
            L.d.ellipse((a[0] - r, a[1] - r, a[0] + r, a[1] + r), fill=ic(col, alpha))


def larc(L, x, y, rx, ry, a0, a1, col, w, alpha=255, n=20):
    pts = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n
        pts.append((x + rx * math.cos(a), y + ry * math.sin(a)))
    lline(L, pts, col, w, alpha)


def lgrad_poly(L, pts, c0, c1, axis='v', alpha=255, steps=None):
    """Poligono com gradiente aproximado por faixas (recortado pela bbox do poligono)."""
    if len(pts) < 3:
        return
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    if steps is None:
        steps = 14
    for i in range(steps):
        t0, t1 = i / steps, (i + 1) / steps
        c = mixc(c0, c1, (t0 + t1) * 0.5)
        if axis == 'v':
            p0 = (x0, y0 + (y1 - y0) * t0)
            p1 = (x1, y0 + (y1 - y0) * (t1 + 0.02))
        else:
            p0 = (x0 + (x1 - x0) * t0, y0)
            p1 = (x0 + (x1 - x0) * (t1 + 0.02), y1)
        lpoly(L, [p0, (p1[0], p0[1]), p1, (p0[0], p1[1])], c, alpha)


def clip_rgba(layer_img, mask_L):
    """Recorta RGBA por mascara L (mesmo tamanho)."""
    r, g, b, a = layer_img.split()
    a = ImageChops.multiply(a, mask_L)
    return Image.merge('RGBA', (r, g, b, a))



# ===========================================================================
# Ceu: gradiente, sol, cirros, cumulos volumetricos, raios, passaros
# ===========================================================================
SKY_STOPS = [
    (0.00, (12, 38, 78)),
    (0.16, (18, 62, 108)),
    (0.36, (28, 104, 142)),
    (0.55, (52, 144, 160)),
    (0.70, (112, 184, 178)),
    (0.82, (206, 212, 172)),
    (0.91, (255, 206, 130)),
    (1.00, (255, 158, 92)),
]


def paint_sky(cv, horizon_v, sun_u, sun_v, sun_r=1.0, seed=1):
    W, H = cv.W, cv.H
    ys = (np.arange(H, dtype=np.float32) + 0.5) / H
    tt = np.clip(ys / (horizon_v * 1.05), 0.0, 1.0)
    g1 = grad_map(tt, SKY_STOPS)
    cv.rgb[:] = g1[:, None, :]
    sx, sy = sun_u * W, sun_v * H
    # aquecimento horizontal do lado do sol
    xs = ((np.arange(W, dtype=np.float32) + 0.5) / W - sun_u)
    yv = ys[:, None]
    xv = xs[None, :]
    warm = np.exp(-(xv / 0.55) ** 2) * np.exp(-((yv - horizon_v * 0.92) / (0.34 * horizon_v + 0.10)) ** 2)
    cv.rgb += warm[..., None] * np.array((42, 22, -6), np.float32)
    # halos do sol (screen)
    R = H
    cv.glow(sx, sy, R * 0.62 * sun_r, R * 0.58 * sun_r, (255, 168, 100), 0.42, 2.2)
    cv.glow(sx, sy, R * 0.30 * sun_r, R * 0.28 * sun_r, (255, 200, 120), 0.72, 2.0)
    cv.glow(sx, sy, R * 0.13 * sun_r, R * 0.13 * sun_r, (255, 232, 170), 0.95, 1.8)
    cv.glow(sx, sy, R * 0.045 * sun_r, R * 0.045 * sun_r, (255, 250, 228), 1.35, 1.3)
    cv.glow(sx, sy, R * 0.022 * sun_r, R * 0.022 * sun_r, (255, 255, 248), 1.6, 1.0)
    return sx, sy


def _patch_fade(Wl, Hl, x0, x1, y0, y1, W, H, fx, fy):
    """Janela de desvanecimento nas bordas de um patch interno (evita cortes retangulares)."""
    fx = max(2.0, float(fx))
    fy = max(2.0, float(fy))
    wx = np.ones(Wl, np.float32)
    wy = np.ones(Hl, np.float32)
    xs = np.arange(Wl, dtype=np.float32) + 0.5
    ys = np.arange(Hl, dtype=np.float32) + 0.5
    if x0 > 0:
        wx = wx * smoothstep(0.0, fx, xs)
    if x1 < W:
        wx = wx * smoothstep(0.0, fx, Wl - xs)
    if y0 > 0:
        wy = wy * smoothstep(0.0, fy, ys)
    if y1 < H:
        wy = wy * smoothstep(0.0, fy, Hl - ys)
    return wy[:, None] * wx[None, :]


def cumulus(cv, sx, sy, u, v, w, h, seed=1, tone=0.6, op=0.96, lumps=18, base_fill=10,
            spread=0.46, warm_glow=0.4, rim=0.9, haze=0.0, flatness=0.30, dense=1.0, soften=1.0):
    """Nuvem cumulo volumosa: campo de metaballs + fBm, sombreada por normais do campo."""
    W, H = cv.W, cv.H
    cx, cy = u * W, v * H
    x0 = max(0, int(cx - w * 0.78))
    x1 = min(W, int(cx + w * 0.78))
    y0 = max(0, int(cy - h * 1.12))
    y1 = min(H, int(cy + h * 1.12))
    if x1 - x0 < 12 or y1 - y0 < 12:
        return
    Wl, Hl = x1 - x0, y1 - y0
    rng = np.random.default_rng(seed)
    px = (np.arange(Wl, dtype=np.float32) + x0 - cx)[None, :]
    py = (np.arange(Hl, dtype=np.float32) + y0 - cy)[:, None]
    puffs = []
    for i in range(lumps):
        t = rng.uniform(-1.0, 1.0)
        xi = t * spread * w
        k = max(0.0, 1.0 - t * t) ** 0.55
        top = -(0.12 + (0.36 + 0.13 * rng.random()) * k) * h
        r = (0.12 + 0.19 * k + 0.09 * rng.random()) * h
        puffs.append((xi, top + r * 0.50, r * rng.uniform(1.15, 1.55), r))
    for i in range(base_fill):
        xi = rng.uniform(-0.42, 0.42) * w
        r = rng.uniform(0.15, 0.25) * h
        yi = (flatness - 0.30) * h + rng.uniform(-0.08, 0.08) * h
        puffs.append((xi, yi, r * rng.uniform(1.3, 1.9), r))
    field = np.zeros((Hl, Wl), np.float32)
    for (xi, yi, rx, ry) in puffs:
        d = ((px - xi) / rx) ** 2 + ((py - yi) / ry) ** 2
        np.maximum(field, 1.0 - d, out=field)
    # ruido de borda (couve-flor)
    cell_h = max(0.05 * h, 6.0)
    nc = max(3, int(round(w / (cell_h * 2.6))))
    nr = max(2, int(round(h / (cell_h * 2.2))))
    n = fbm(Wl, Hl, nc, nr, 5, rng, gain=0.56)
    n2 = fbm(Wl, Hl, max(2, nc // 2), max(2, nr // 2), 3, rng)
    nw = np.clip(field * 3.5 + 0.12, 0.0, 1.0)
    raw = field * dense + ((n - 0.5) * 0.88 + (n2 - 0.5) * 0.38) * nw
    dens = smoothstep(-0.02 + 0.03 * soften, 0.40 + 0.10 * soften, raw)
    fade = _patch_fade(Wl, Hl, x0, x1, y0, y1, W, H, 0.15 * Wl, 0.17 * Hl)
    dens = dens * fade
    base_y = flatness * h + (n2 - 0.5) * 0.16 * h
    cut = smoothstep(base_y + 0.14 * h, base_y - 0.05 * h, py)
    alpha = dens * cut * op
    if float(alpha.max()) < 0.01:
        return
    # sombreamento
    s1 = max(1.5, 0.045 * h)
    db1 = gauss_blur(dens, s1)
    k1 = 0.15 * h
    gx1 = np.gradient(db1, axis=1) * k1
    gy1 = np.gradient(db1, axis=0) * k1
    db2 = gauss_blur(dens, max(2.0, 0.17 * h))
    k2 = 0.62 * h
    gx2 = np.gradient(db2, axis=1) * k2
    gy2 = np.gradient(db2, axis=0) * k2
    lx_, ly_ = (sx - cx), (sy - cy)
    ln = math.hypot(lx_, ly_) + 1e-6
    lx_, ly_ = lx_ / ln, ly_ / ln
    Lz = 0.60
    Lh = math.sqrt(1.0 - Lz * Lz)

    def _lit(gx, gy):
        inv = 1.0 / np.sqrt(gx * gx + gy * gy + 1.0)
        nx, ny, nz = -gx * inv, -gy * inv, inv
        ndl = nx * lx_ * Lh + ny * ly_ * Lh + nz * Lz
        return np.clip((ndl - (Lz - Lh * 0.92)) / (1.0 - (Lz - Lh * 0.92)), 0.0, 1.0)

    lit1 = _lit(gx1, gy1)
    lit2 = _lit(gx2, gy2)
    body_dark = smoothstep(0.28, 1.0, db2 / (float(db2.max()) + 1e-6))
    lit = 0.42 * lit1 + 0.60 * lit2 + 0.14 - 0.40 * body_dark
    lit = lit - 0.13 * np.clip(py / (0.5 * h), -1.0, 1.0)
    lit = np.clip(lit, 0.0, 1.0)
    # cores por tonalidade (tone: 0 = alto/roxo-azulado, 1 = perto do sol/dourado)
    tw = clamp(tone)
    c_sh = np.array(mixc((44, 60, 128), (104, 66, 116), tw), np.float32)
    c_md = np.array(mixc((150, 122, 180), (250, 164, 116), tw), np.float32)
    c_hi = np.array(mixc((232, 222, 228), (255, 238, 200), tw), np.float32)
    c_top = np.array(mixc((248, 244, 248), (255, 252, 230), tw), np.float32)
    stops = [(0.0, c_sh * 0.72), (0.22, c_sh), (0.48, c_md), (0.76, c_hi), (1.0, c_top)]
    col = grad_map(lit, stops)
    # calor lateral: metade voltada para o sol recebe tinta mais quente
    side_w = np.clip((lit2 - 0.45) * 2.0, 0.0, 1.0)[..., None]
    col = col * (1.0 - 0.22 * side_w) + np.array(mixc((236, 226, 220), (255, 230, 170), tw), np.float32) * (0.22 * side_w)
    # brilho quente na base voltada para o sol
    dsun = np.sqrt((px + cx - sx) ** 2 + (py + cy - sy) ** 2) / max(1.0, 0.9 * w)
    ug = smoothstep(base_y - 0.30 * h, base_y + 0.12 * h, py) * np.exp(-dsun * 1.3) * warm_glow
    col = col * (1.0 - ug[..., None] * 0.5) + np.array((255, 190, 108), np.float32) * (ug[..., None] * 0.74)
    # rim dourado na borda voltada ao sol
    rimm = smoothstep(0.64, 0.97, lit1) * smoothstep(0.08, 0.5, dens) * rim
    col += rimm[..., None] * np.array((255, 204, 126), np.float32) * 0.62
    # nevoa atmosferica
    if haze > 0:
        hz = np.array((255, 214, 160), np.float32) if tone > 0.5 else np.array((190, 186, 204), np.float32)
        col = col * (1.0 - haze) + hz * haze
    col = np.clip(col, 0, 255)
    sub = cv.rgb[y0:y1, x0:x1]
    a = alpha[..., None]
    sub[:] = sub * (1.0 - a) + col * a


def cirrus(cv, sx, sy, u, v, w, h, seed=1, color=(255, 226, 204), color2=(255, 176, 140), op=0.55,
           angle=0.0, stretch=1.0, warm=0.0):
    W, H = cv.W, cv.H
    cx, cy = u * W, v * H
    R = int(max(w, h) * 0.95)
    x0, x1 = max(0, int(cx - R)), min(W, int(cx + R))
    y0, y1 = max(0, int(cy - R * 0.7)), min(H, int(cy + R * 0.7))
    if x1 - x0 < 8 or y1 - y0 < 8:
        return
    Wl, Hl = x1 - x0, y1 - y0
    rng = np.random.default_rng(seed)
    X = (np.arange(Wl, dtype=np.float32) + x0 - cx)[None, :] / w
    Y = (np.arange(Hl, dtype=np.float32) + y0 - cy)[:, None] / h
    # ruido esticado em filamentos (muitas celulas horizontais, poucas verticais)
    thick = max(2.4, 6.0 / max(0.5, stretch))
    n = fbm(Wl, Hl, max(3.0, 9.0 * stretch), thick, 5, rng, gain=0.58)
    n2 = fbm(Wl, Hl, max(2.0, 4.5 * stretch), max(1.6, thick * 0.55), 4, rng, gain=0.5)
    noise = n * 0.7 + n2 * 0.3
    win = np.exp(-(X * 1.05) ** 2 * 1.5 - (Y * 2.0) ** 2 * 1.15)
    a = smoothstep(0.40, 0.68, noise * (0.70 + 0.30 * win)) * win * op
    a = a * _patch_fade(Wl, Hl, x0, x1, y0, y1, W, H, 0.30 * Wl, 0.35 * Hl)
    g = np.exp(-((X + 0.2) ** 2 * 1.2 + (Y + 0.25) ** 2 * 2.0))
    col = np.array(color, np.float32)[None, None, :] * (1 - g[..., None]) + np.array(color2, np.float32)[None, None, :] * g[..., None] * (0.35 + 0.65 * win[..., None])
    if warm > 0:
        dsun = np.sqrt((X + (cx - sx) / w) ** 2 + ((Y + (cy - sy) / h) * (h / w)) ** 2)
        col = col + np.array((255, 190, 120), np.float32) * (warm * np.exp(-dsun * 1.5))[..., None]
    sub = cv.rgb[y0:y1, x0:x1]
    aa = a[..., None]
    sub[:] = sub * (1.0 - aa) + np.clip(col, 0, 255) * aa


def god_rays(cv, sx, sy, length, strength=0.30, seed=1, n_rays=11, a0=0.25, a1=math.pi - 0.25,
             color=(255, 206, 140), width=0.045, decay=1.25, sigma_scale=1.0):
    """Feixes de luz volumetricos (leque aditivo suave) a partir do sol."""
    W, H = cv.W, cv.H
    x0 = max(0, int(sx - length * 1.05))
    x1 = min(W, int(sx + length * 1.05))
    y0 = max(0, int(sy - length * 0.25))
    y1 = min(H, int(sy + length * 1.08))
    if x1 - x0 < 8 or y1 - y0 < 8:
        return
    rng = np.random.default_rng(seed)
    xs = np.arange(x0, x1, dtype=np.float32)[None, :] - sx
    ys = np.arange(y0, y1, dtype=np.float32)[:, None] - sy
    r = np.sqrt(xs * xs + ys * ys) + 1.0
    ang = np.arctan2(ys, xs)
    pat = np.zeros_like(r)
    for i in range(n_rays):
        c = rng.uniform(a0, a1)
        wd = width * rng.uniform(0.35, 1.6) * sigma_scale
        amp = rng.uniform(0.35, 1.0)
        d = np.angle(np.exp(1j * (ang - c)))
        pat += amp * np.exp(-(d / wd) ** 2)
    pat = np.clip(pat, 0.0, 1.8)
    fall = 1.0 / (1.0 + (r / (length * 0.42)) ** decay)
    near = smoothstep(0.02 * length, 0.13 * length, r)
    rays = pat * fall * near * smoothstep(length * 1.05, length * 0.66, r)
    c = np.array(color, np.float32)
    cv.rgb[y0:y1, x0:x1] += (rays * strength)[..., None] * c[None, None, :]
    np.clip(cv.rgb[y0:y1, x0:x1], 0, 255, out=cv.rgb[y0:y1, x0:x1])


def draw_birds(cv, items, color=(44, 38, 58), rim=(255, 196, 130)):
    """items: [(u, v, size_px, tilt_rad, wing_up)]"""
    if not items:
        return
    xs = [it[0] * cv.W for it in items]
    ys = [it[1] * cv.H for it in items]
    ms = max(it[2] for it in items) * 1.6 + 4
    L = Layer(cv.W, cv.H, ss=3, bbox=(min(xs) - ms, min(ys) - ms, max(xs) + ms, max(ys) + ms))
    for (u, v, s, tilt, up) in items:
        x, y = u * cv.W, v * cv.H
        ca, sa = math.cos(tilt), math.sin(tilt)

        def tp(px, py):
            return (x + (px * ca - py * sa) * s, y + (px * sa + py * ca) * s)

        for sgn in (-1, 1):
            tip = tp(sgn * 1.0, -0.55 * up)
            mid_u = tp(sgn * 0.52, -0.62 * up)
            top = [tp(0.0, 0.0), tp(sgn * 0.30, -0.30 * up - 0.08), mid_u, tip]
            low = [tip, tp(sgn * 0.62, -0.06 * up + 0.14), tp(sgn * 0.26, 0.10), tp(0.0, 0.0)]
            lpoly(L, bez2(top[0], mid_u, tip, 8) + bez2(tip, tp(sgn * 0.52, 0.02), top[0], 8), color)
        lell(L, x, y, s * 0.10, s * 0.14, color, rot=tilt)
    L.put(cv)


# ===========================================================================
# Colinas em camadas, nevoa, lago, prado
# ===========================================================================
def make_crest(W, base, waves=(), bumps=(), dents=()):
    """Retorna array (W,) de v do cume. bumps/dents: [(u0, sigma, amp)]."""
    u = (np.arange(W, dtype=np.float32) + 0.5) / W
    v = np.full(W, base, np.float32)
    for (a, f, p) in waves:
        v += a * np.sin(TAU * f * u + p)
    for (u0, sg, amp) in bumps:
        v -= amp * np.exp(-((u - u0) / sg) ** 2)
    for (u0, sg, amp) in dents:
        v += amp * np.exp(-((u - u0) / sg) ** 2)
    return v


def paint_hill(cv, crest, stops, seed=1, sun_u=0.75, tex=None, lit=0.30, shade_amt=0.22,
               rim_color=(255, 226, 150), rim_strength=0.65, rim_w=0.0045, rim_base=0.25,
               tex_stops=None, fields=None, haze=None, bottom_v=1.0, top_fade=0.0,
               path_fn=None):
    """Pinta uma camada de colina com gradiente, textura fBm, taludes iluminados, campos e nevoa."""
    W, H = cv.W, cv.H
    rng = np.random.default_rng(seed)
    yy = ((np.arange(H, dtype=np.float32) + 0.5) / H)[:, None]
    xx = ((np.arange(W, dtype=np.float32) + 0.5) / W)[None, :]
    cre = crest[None, :]
    mask = yy >= cre
    if bottom_v < 1.0:
        mask &= yy <= bottom_v
    t = np.clip((yy - cre) / max(1e-3, (bottom_v - float(crest.mean()))), 0.0, 1.0)
    col = grad_map((yy * np.ones((1, W), np.float32)), stops)
    # taludes voltados para o sol
    dvdu = np.gradient(crest) * W
    sgn = 1.0 if sun_u >= 0.5 else -1.0
    fac = np.tanh(dvdu * 9.0 * sgn)[None, :]
    warm_c = np.array((255, 226, 132), np.float32)
    cool_c = np.array((26, 74, 104), np.float32)
    with np.errstate(invalid='ignore'):
        pos = np.clip(fac, 0.0, 1.0)
        neg = np.clip(-fac, 0.0, 1.0)
    col = col + (warm_c - col) * (pos * lit * (0.55 + 0.45 * np.exp(-t * 1.2)))[..., None]
    col = col + (cool_c - col) * (neg * shade_amt)[..., None]
    # textura fBm
    if tex is not None:
        amp = tex.get('amp', 0.25)
        s = tex.get('px', 0.20) * H
        n = fbm(W, H, max(2.0, W / (s * 1.8)), max(2.0, H / (s * 1.0)), tex.get('oct', 5), rng,
                gain=tex.get('gain', 0.52), ridged=tex.get('ridged', False))
        ts = tex_stops or [(0.0, (24, 82, 78)), (0.5, (70, 140, 80)), (1.0, (176, 196, 96))]
        tc = grad_map(n, ts)
        w = amp * (0.35 + 0.65 * smoothstep(0.0, 0.06, t))
        if tex.get('fade_bottom', 0) > 0:
            w = w * (1.0 - tex['fade_bottom'] * smoothstep(0.55, 1.0, t))
        col = col * (1.0 - w[..., None]) + tc * w[..., None]
    # campos em retalhos (patchwork) com fileiras
    if fields is not None:
        cw = max(6.0, fields.get('cw', 0.09) * H)
        chh = max(5.0, fields.get('ch', 0.034) * H)
        s = cw
        cx = max(2.0, W / cw)
        cy = max(1.5, H / chh)
        g = rng.random((int(math.ceil(cy)) + 1, int(math.ceil(cx)) + 1)).astype(np.float32)
        pn = _resize_f(g, W, H, resample=Image.NEAREST)
        pal = fields['palette']
        ncls = len(pal)
        qs = np.array(fields.get('qs', [0.30, 0.42, 0.51, 0.60, 0.69, 0.78, 0.88]), np.float32)
        idx = np.digitize(pn, qs)
        perm = [2, 1, 0, 4, 5, 3, 6, 2, 4, 0, 1, 5, 3, 6]
        pc = np.array(pal, np.float32)
        idxm = np.array(perm, np.int32)[idx % len(perm)]
        fcol = pc[idxm % ncls].astype(np.float32)
        # variacao suave de tom dentro dos talhoes
        vn = fbm(W, H, max(3.0, W / (s * 2.4)), max(2.0, H / (s * 1.5)), 3, rng)
        fcol *= (0.86 + 0.28 * vn)[..., None]
        # fileiras de plantio (linhas finas em perspectiva)
        rows_f = fields.get('rows', 0.0)
        if rows_f > 0:
            persp = 1.0 / (0.35 + t * 1.1)
            ph = np.sin(TAU * (yy * rows_f * 20.0 / persp + xx * rows_f * 0.8) + pn * 2.2)
            ph2 = np.sin(TAU * (xx * rows_f * 34.0 / (0.7 + t * 3.0)) + pn * 1.3)
            fcol *= (1.0 + 0.095 * ph + 0.045 * ph2)[..., None]
        # sebes escuras nas divisas entre talhoes
        hstr = fields.get('hedge', 0.0)
        if hstr > 0:
            e0 = idx != np.roll(idx, 1, axis=1)
            e1 = idx != np.roll(idx, 1, axis=0)
            em = (e0 | e1).astype(np.float32)
            hm = np.clip(gauss_blur(em, max(0.8, chh * 0.045)) * 2.4, 0.0, 1.0) * hstr
            fcol = fcol * (1.0 - hm[..., None]) + np.array((34, 78, 56), np.float32) * hm[..., None]
            # brilho de sol logo apos a sebe (relevo)
            hl = np.roll(em, 2, axis=0) * (1.0 - em)
            hl = np.clip(gauss_blur(hl.astype(np.float32), 1.2) * 1.6, 0.0, 1.0) * hstr * 0.55
            fcol = fcol + (np.array((255, 236, 170), np.float32) - fcol) * hl[..., None] * 0.35
        # suavizacao minima das bordas
        soft_px = float(fields.get('soft', 0.7))
        if soft_px > 0.25:
            fcol = np.stack([gauss_blur(fcol[..., k], soft_px) for k in range(3)], axis=-1)
        fa = fields.get('amp', 0.5) * smoothstep(fields.get('t0', 0.02), fields.get('t1', 0.14), t) \
            * (1.0 - fields.get('fade', 0.5) * smoothstep(0.55, 1.0, t))
        # deixa o cume limpo (sem retalhos colados na linha da crista)
        fa = fa * smoothstep(0.0, fields.get('rim_fade', 0.008), yy - cre)
        col = col * (1.0 - fa[..., None]) + fcol * fa[..., None]
    # luz de contorno no cume (lado do sol e um pouco em toda a crista)
    edge_d = np.exp(-np.clip(yy - cre, 0.0, 1.0) / max(1e-4, rim_w / H * 0.5))
    nm = fbm(W, H, max(4.0, W / (0.02 * H)), 3.0, 3, rng)
    rim_w_m = (rim_base + 0.75 * np.clip(fac, 0.0, 1.0)) * (0.65 + 0.35 * nm)
    col = col + np.array(rim_color, np.float32) * (edge_d * rim_w_m * rim_strength)[..., None]
    # nevoa na base da camada
    if haze is not None:
        hv, hs, hc, hstr = haze
        hz = np.exp(-np.clip(yy - (cre + hv), 0.0, 1.0) / hs) * hstr
        col = col * (1.0 - hz[..., None]) + np.array(hc, np.float32) * hz[..., None]
    col = np.clip(col, 0, 255)
    sub = cv.rgb
    sub[mask] = col[mask]


def paint_mist(cv, v, thickness, color=(255, 226, 180), strength=0.45, seed=1, u0=0.0, u1=1.0,
               feathers=3, cells=5, power=1.0):
    """Faixa de nevoa/bruma em vale (screen suave)."""
    W, H = cv.W, cv.H
    rng = np.random.default_rng(seed)
    y0 = max(0, int((v - thickness * feathers - 0.02) * H))
    y1 = min(H, int((v + thickness * feathers + 0.02) * H))
    x0, x1 = max(0, int(u0 * W)), min(W, int(u1 * W))
    if x1 <= x0 or y1 <= y0:
        return
    Wl, Hl = x1 - x0, y1 - y0
    ys = ((np.arange(y0, y1, dtype=np.float32) + 0.5) / H)[:, None]
    n = fbm(Wl, Hl, max(2.0, cells * 2.4), max(2.0, cells * 1.2), 3, rng)
    g = np.exp(-((ys - v) / thickness) ** 2) * (0.45 + 0.55 * n) ** power * strength
    xs = ((np.arange(x0, x1, dtype=np.float32)) / W)[None, :]
    g *= np.clip((xs - u0) / 0.04, 0, 1) * np.clip((u1 - xs) / 0.04, 0, 1)
    sub = cv.rgb[y0:y1, x0:x1]
    c = np.array(color, np.float32) / 255.0
    sub[:] = 255.0 - (255.0 - sub) * (1.0 - g[..., None] * c[None, None, :])


def paint_pond(cv, cx, cy, rx, ry, seed=1, sun=(0.8, 0.2), top_col=(255, 214, 152), mid_col=(110, 156, 150),
               low_col=(52, 98, 102), sparkle=1.0, bank=(84, 122, 80)):
    """Laguinho refletindo o ceu, com ondulacoes, brilho do sol e margem escura."""
    W, H = cv.W, cv.H
    rng = np.random.default_rng(seed)
    x0, x1 = max(0, int(cx - rx * 1.25)), min(W, int(cx + rx * 1.25))
    y0, y1 = max(0, int(cy - ry * 1.4)), min(H, int(cy + ry * 1.4))
    if x1 - x0 < 6 or y1 - y0 < 4:
        return
    Wl, Hl = x1 - x0, y1 - y0
    xs = (np.arange(x0, x1, dtype=np.float32) + 0.5 - cx) / rx
    ys = (np.arange(y0, y1, dtype=np.float32) + 0.5 - cy) / ry
    X, Y = xs[None, :], ys[:, None]
    # contorno organico
    nb = fbm(Wl, Hl, 3, 2, 3, rng)
    R = np.sqrt(X * X + Y * Y)
    edge = 1.0 + (nb - 0.5) * 0.15
    mask = smoothstep(1.02, 0.90, R / edge)
    bankm = smoothstep(1.24, 1.02, R / edge) * (1.0 - mask)
    # reflexo: gradiente vertical (topo = horizonte dourado, base = azul profundo)
    t = np.clip((Y / edge + 1.0) * 0.5, 0.0, 1.0)
    stops = [(0.0, top_col), (0.34, mixc(top_col, mid_col, 0.7)), (0.58, mid_col), (0.82, low_col), (1.0, mixc(low_col, (14, 46, 84), 0.5))]
    col = grad_map(t, stops)
    # ondulacoes horizontais
    rip = fbm(Wl, Hl, max(3.0, Wl / 14.0), max(1.5, Hl / 5.0), 3, rng)
    waves = np.sin((ys[:, None] * 24.0) + rip * 5.0 + xs[None, :] * 3.0)
    col *= (1.0 + 0.10 * (waves * 0.6 + (rip - 0.5) * 1.2))[..., None]
    # faixas claras (sheen)
    sheen = smoothstep(0.55, 0.85, fbm(Wl, Hl, max(4.0, Wl / 10.0), max(2.0, Hl / 2.2), 2, rng))
    col += sheen[..., None] * np.array((255, 226, 176), np.float32) * 0.16
    # brilho do sol refletido (coluna de cintilancia)
    sxm = clamp((sun[0] * W - cx) / rx, -0.7, 0.7)
    glit = np.exp(-((X - sxm) / 0.30) ** 2) * smoothstep(0.35, 0.75, rip) * sparkle
    col += glit[..., None] * np.array((255, 236, 186), np.float32) * 0.85
    # margem (barranco escuro com brilho de grama)
    bcol = np.array(bank, np.float32) * (0.55 + 0.45 * (ys[:, None, None] * 0.5 + 0.5))
    sub = cv.rgb[y0:y1, x0:x1]
    sub[:] = sub * (1.0 - bankm[..., None] * 0.72) + bcol * (bankm[..., None] * 0.72)
    sub[:] = sub * (1.0 - mask[..., None]) + np.clip(col, 0, 255) * mask[..., None]


def paint_meadow(cv, crest, stops, seed=1, tex_amp=0.10, tex_px=0.012, patch_amp=0.24, patch_px=0.42,
                 patch_stops=None, stripes=None, pools=None, shade_pools=None, bottom_dark=0.0,
                 grain_oct=3, top_mask_v=None, second_tex_amp=0.0):
    """Prado principal: gradiente + manchas fBm + grao de grama + faixas de rocada + poços de luz."""
    W, H = cv.W, cv.H
    rng = np.random.default_rng(seed)
    yy = ((np.arange(H, dtype=np.float32) + 0.5) / H)[:, None]
    xx = ((np.arange(W, dtype=np.float32) + 0.5) / W)[None, :]
    cre = crest[None, :]
    mask = yy >= cre
    col = grad_map(yy * np.ones((1, W), np.float32), stops)
    t = np.clip((yy - cre) / (1.0 - cre), 0.0, 1.0)
    # manchas grandes de cor (verde dourado x verde profundo)
    pn = fbm(W, H, max(2.0, W / (patch_px * H * 2.0)), max(2.0, H / (patch_px * H * 1.0)), 4, rng)
    pstops = patch_stops or [(0.0, (36, 104, 82)), (0.45, (70, 140, 74)), (0.75, (104, 158, 78)), (1.0, (168, 180, 86))]
    pc = grad_map(pn, pstops)
    w = patch_amp * (0.30 + 0.70 * smoothstep(0.01, 0.22, t))
    col = col * (1.0 - w[..., None]) + pc * w[..., None]
    # grao fino de grama (frequencia alta em x, baixa em y)
    gx = max(4.0, W / (tex_px * H))
    gy = max(2.0, H / (tex_px * H * 7.0))
    g = fbm(W, H, gx, gy, grain_oct, rng, gain=0.6)
    g2 = fbm(W, H, max(3.0, W / (0.06 * H)), max(2.0, H / (0.03 * H)), 3, rng, gain=0.55)
    tw = smoothstep(0.0, 0.25, t)
    mod = 1.0 + tex_amp * ((g - 0.5) * 2.2 + (g2 - 0.5) * 1.0) * tw
    if second_tex_amp > 0:
        g3 = fbm(W, H, max(3.0, W / (0.035 * H)), max(2.0, H / (0.06 * H)), 3, rng)
        mod = mod + second_tex_amp * (g3 - 0.5) * 2.0 * smoothstep(0.2, 0.9, t)
    col *= mod[..., None]
    # realce de cor pelo grao (mais amarelo nas pontas iluminadas)
    hi = smoothstep(0.55, 0.85, g) * smoothstep(0.15, 0.6, t)
    col += hi[..., None] * np.array((64, 54, 12), np.float32) * (tex_amp * 2.4)
    # faixas de grama rocada em perspectiva
    if stripes is not None:
        vx = stripes.get('vx', 0.5) * W
        vy = stripes.get('vy', 0.02) * H
        n = stripes.get('n', 26)
        amp = stripes.get('amp', 0.032)
        ang = np.arctan2((xx * W - vx), (yy * H - vy + 0.32 * H))
        s = np.sin(ang * n + stripes.get('phase', 0.4)) * 0.65 + 0.32 * np.sin(ang * n * 2.03 + 1.7)
        sw = smoothstep(0.015, 0.10, t) * (0.55 + 0.45 * smoothstep(0.25, 0.9, t))
        sm = stripes.get('amp', amp)
        col *= (1.0 + sm * s * sw)[..., None]
        col += (np.clip(s, 0, 1) * sw * sm * 1.6)[..., None] * np.array((70, 66, 16), np.float32)
    # poços de luz / sombra
    if pools:
        for (pu, pv, prx, pry, pc_, pst) in pools:
            px0, px1 = max(0, int((pu - prx * 2.2) * W)), min(W, int((pu + prx * 2.2) * W))
            py0, py1 = max(0, int((pv - pry * 2.2) * H)), min(H, int((pv + pry * 2.2) * H))
            if px1 <= px0 or py1 <= py0:
                continue
            dx = (np.arange(px0, px1, dtype=np.float32) / W - pu) / prx
            dy = (np.arange(py0, py1, dtype=np.float32) / H - pv) / pry
            f = np.exp(-(dx[None, :] ** 2 + dy[:, None] ** 2) * 1.4) * pst
            f = f * (0.75 + 0.25 * g2[py0:py1, px0:px1])
            col[py0:py1, px0:px1] += f[..., None] * np.array(pc_, np.float32)
    if shade_pools:
        for (pu, pv, prx, pry, pst) in shade_pools:
            px0, px1 = max(0, int((pu - prx * 2.2) * W)), min(W, int((pu + prx * 2.2) * W))
            py0, py1 = max(0, int((pv - pry * 2.2) * H)), min(H, int((pv + pry * 2.2) * H))
            if px1 <= px0 or py1 <= py0:
                continue
            dx = (np.arange(px0, px1, dtype=np.float32) / W - pu) / prx
            dy = (np.arange(py0, py1, dtype=np.float32) / H - pv) / pry
            f = np.exp(-(dx[None, :] ** 2 + dy[:, None] ** 2) * 1.4) * pst
            col[py0:py1, px0:px1] *= (1.0 - f[..., None] * (1.0 - np.array((0.50, 0.74, 0.86), np.float32)))
    if bottom_dark > 0:
        col *= (1.0 - bottom_dark * smoothstep(0.70, 1.02, yy))[..., None]
    col = np.clip(col, 0, 255)
    cv.rgb[mask] = col[mask]



# ===========================================================================
# Atmosfera: polen, bokeh, veu de luz
# ===========================================================================
def screen_veil(cv, cx, cy, rx, ry, color=(255, 214, 150), strength=0.25, power=1.0):
    x0, x1 = max(0, int(cx - rx * 2.6)), min(cv.W, int(cx + rx * 2.6) + 1)
    y0, y1 = max(0, int(cy - ry * 2.6)), min(cv.H, int(cy + ry * 2.6) + 1)
    if x1 <= x0 or y1 <= y0:
        return
    xs = (np.arange(x0, x1, dtype=np.float32) - cx) / rx
    ys = (np.arange(y0, y1, dtype=np.float32) - cy) / ry
    g = np.exp(-(xs[None, :] ** 2 + ys[:, None] ** 2) * power) * strength
    sub = cv.rgb[y0:y1, x0:x1]
    k = g[..., None] * (np.array(color, np.float32) / 255.0)[None, None, :]
    sub[:] = 255.0 - (255.0 - sub) * (1.0 - np.clip(k, 0, 1))


def draw_bokeh(cv, cx, cy, r, color=(255, 220, 150), strength=0.22, ring_w=0.16, solid=0.25):
    x0, x1 = max(0, int(cx - r * 1.25)), min(cv.W, int(cx + r * 1.25) + 1)
    y0, y1 = max(0, int(cy - r * 1.25)), min(cv.H, int(cy + r * 1.25) + 1)
    if x1 <= x0 or y1 <= y0 or r < 1:
        return
    xs = np.arange(x0, x1, dtype=np.float32) - cx
    ys = np.arange(y0, y1, dtype=np.float32) - cy
    d = np.sqrt(xs[None, :] ** 2 + ys[:, None] ** 2) / r
    body = np.clip(1.0 - d, 0, 1) ** 0.45 * (d < 1.0) * solid
    ring = np.exp(-((d - 1.0 + ring_w * 0.4) / ring_w) ** 2) * 0.85 + np.exp(-((d - 1.0) / (ring_w * 0.35)) ** 2) * 0.25
    g = (body * (1.0 - smoothstep(0.82, 1.0, d)) + ring * (d < 1.15)) * strength
    sub = cv.rgb[y0:y1, x0:x1]
    k = g[..., None] * (np.array(color, np.float32) / 255.0)[None, None, :]
    sub[:] = 255.0 - (255.0 - sub) * (1.0 - np.clip(k, 0, 1))


def atmosphere_pollen(cv, items, seed=1, warm=(255, 226, 152)):
    """items: [(u, v, size_px, strength)] - motas de polen com halo suave."""
    if not items:
        return
    L = Layer(cv.W, cv.H, ss=2, bbox=(min(i[0] for i in items) * cv.W - 20, min(i[1] for i in items) * cv.H - 20,
                                       max(i[0] for i in items) * cv.W + 20, max(i[1] for i in items) * cv.H + 20))
    for (u, v, s, k) in items:
        x, y = u * cv.W, v * cv.H
        cv.glow(x, y, s * 5.0, s * 5.0, warm, 0.42 * k, 2.4)
        cv.glow(x, y, s * 2.3, s * 2.3, (255, 240, 196), 0.55 * k, 2.0)
        lell(L, x, y, s * 0.62, s * 0.62, (255, 250, 224), 235)
        lell(L, x - s * 0.15, y - s * 0.15, s * 0.30, s * 0.30, (255, 255, 248), 255)
    L.put(cv)


def dandelion_seed(cv, x, y, s, L):
    """Semente de dandelion flutuando (diásporo): haste + paraquedas de filamentos."""
    lline(L, [(x, y), (x + s * 0.1, y + s * 1.25)], (214, 196, 150), max(0.8, s * 0.06))
    for i in range(11):
        a = -math.pi * 0.5 + (i - 5) * 0.21
        p1 = (x + math.cos(a) * s, y + math.sin(a) * s * 0.82)
        lline(L, [(x, y), p1], (255, 248, 228), max(0.7, s * 0.05))
        lell(L, p1[0], p1[1], s * 0.10, s * 0.10, (255, 252, 240))


# ===========================================================================
# Pos-processamento e gravacao
# ===========================================================================
def finish_image(cv, bloom=0.24, bloom_thr=0.70, bloom_sigma=0.022, bloom_tint=(1.0, 0.88, 0.72),
                 contrast=0.10, sat=1.10, warm=0.03, shadow_tint=(0.90, 1.02, 1.08), high_tint=(1.05, 1.0, 0.93),
                 vignette=0.22, vig_cx=0.5, vig_cy=0.5, vig_inner=0.42, grain=1.5, seed=1, exposure=1.0,
                 lift=(0.004, 0.009, 0.012), gamma=1.0, clarity=0.0):
    arr = cv.rgb.astype(np.float32) / 255.0
    H, W = arr.shape[:2]
    if exposure != 1.0:
        arr = np.clip(arr * exposure, 0.0, 1.0)
    # brilho (bloom) em resolucao reduzida
    if bloom > 0:
        lum = arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722
        hl = np.clip((lum - bloom_thr) / (1.0 - bloom_thr), 0.0, 1.0) ** 1.35
        src = np.clip(arr * hl[..., None], 0.0, 1.0)
        sw, sh = max(8, W // 4), max(8, H // 4)
        small = Image.fromarray((src * 255.0).astype(np.uint8), 'RGB').resize((sw, sh), Image.BILINEAR)
        small = small.filter(ImageFilter.GaussianBlur(max(1.0, bloom_sigma * H / 4.0)))
        bl = np.asarray(small.resize((W, H), Image.BICUBIC), np.float32) / 255.0
        bl = bl * np.array(bloom_tint, np.float32)[None, None, :] * bloom
        arr = 1.0 - (1.0 - arr) * (1.0 - np.clip(bl, 0.0, 0.98))
        # segundo bloom mais aberto (halo)
        small2 = Image.fromarray((src * 255.0).astype(np.uint8), 'RGB').resize((max(4, sw // 4), max(4, sh // 4)), Image.BILINEAR)
        small2 = small2.filter(ImageFilter.GaussianBlur(max(1.0, bloom_sigma * H / 10.0)))
        bl2 = np.asarray(small2.resize((W, H), Image.BICUBIC), np.float32) / 255.0
        bl2 = bl2 * np.array((1.0, 0.82, 0.62), np.float32)[None, None, :] * (bloom * 0.55)
        arr = 1.0 - (1.0 - arr) * (1.0 - np.clip(bl2, 0.0, 0.9))
    # contraste em S
    if contrast > 0:
        arr = np.clip(arr, 0.0, 1.0)
        s = arr * arr * (3.0 - 2.0 * arr)
        arr = arr * (1.0 - contrast) + s * contrast
    # split toning (sombras frias, luzes quentes)
    lum = np.clip(arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722, 0.0, 1.0)
    m = smoothstep(0.08, 0.78, lum)[..., None]
    st = np.array(shadow_tint, np.float32)[None, None, :]
    ht = np.array(high_tint, np.float32)[None, None, :]
    arr = arr * (st * (1.0 - m) + ht * m)
    # saturacao
    if sat != 1.0:
        lum = (arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722)[..., None]
        arr = lum + (arr - lum) * sat
    # temperatura
    if warm != 0.0:
        arr[..., 0] *= (1.0 + warm * 0.65)
        arr[..., 1] *= (1.0 + warm * 0.15)
        arr[..., 2] *= (1.0 - warm * 0.75)
    # lift (negros levemente coloridos)
    arr = arr * (1.0 - 0.0) + np.array(lift, np.float32)[None, None, :] * (1.0 - np.clip(arr, 0, 1))
    if clarity > 0:
        small = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8), 'RGB').resize((max(8, W // 6), max(8, H // 6)), Image.BILINEAR)
        small = small.filter(ImageFilter.GaussianBlur(6.0))
        blur = np.asarray(small.resize((W, H), Image.BILINEAR), np.float32) / 255.0
        arr = arr + (arr - blur) * clarity
    # vinheta suave
    if vignette > 0:
        yy = (np.arange(H, dtype=np.float32) + 0.5) / H
        xx = (np.arange(W, dtype=np.float32) + 0.5) / W
        dx = (xx[None, :] - vig_cx) / 0.5
        dy = (yy[:, None] - vig_cy) / 0.5
        d = np.sqrt(dx * dx * 0.82 + dy * dy) / 1.25
        v = 1.0 - vignette * smoothstep(vig_inner, 1.08, d) ** 1.6
        arr = arr * v[..., None]
    np.clip(arr, 0.0, 1.0, out=arr)
    if gamma != 1.0:
        arr = arr ** gamma
    if grain > 0:
        rng = np.random.default_rng(seed)
        lum = arr[..., 0] * 0.3 + arr[..., 1] * 0.59 + arr[..., 2] * 0.11
        ng = rng.normal(0.0, 1.0, (H, W)).astype(np.float32) * grain / 255.0
        ng *= (0.55 + 0.45 * (1.0 - lum))
        arr = arr + ng[..., None]
    arr = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, 'RGB')


def save_jpg(img, name, quality=86, max_bytes=None, min_q=72, subsampling=2, crops=None):
    path = os.path.join(OUT, name)
    icc_kw = {}
    try:
        from PIL import ImageCms
        prof = bytearray(ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes())
        prof[24:36] = b'\x07\xea\x00\x01\x00\x01\x00\x00\x00\x00\x00\x00'  # data fixa no cabecalho ICC (saida deterministica)
        icc_kw['icc_profile'] = bytes(prof)
    except Exception:
        pass
    q = quality
    data = None
    while True:
        img.save(path, 'JPEG', quality=q, optimize=True, progressive=True, subsampling=subsampling, **icc_kw)
        size = os.path.getsize(path)
        if max_bytes is None or size <= max_bytes or q <= min_q:
            break
        q -= 3
    # ultimo recurso: baixa mais a qualidade se ainda estourar (evita falhar contrato)
    while max_bytes is not None and size > max_bytes and q > 50:
        q -= 3
        img.save(path, 'JPEG', quality=q, optimize=True, progressive=True, subsampling=subsampling, **icc_kw)
        size = os.path.getsize(path)
    print('%-22s %dx%d  %6.1f KB (q=%d, sub=%d)' % (name, img.size[0], img.size[1], size / 1024.0, q, subsampling))
    prev = img.copy()
    prev.thumbnail((1100, 1100), Image.LANCZOS)
    prev.save(os.path.join(PREVIEW, name), 'JPEG', quality=84)
    if crops:
        W, H = img.size
        for i, (cx, cy, cw, ch) in enumerate(crops):
            x0 = int(clamp(cx * W - cw * W * 0.5, 0, W - cw * W))
            y0 = int(clamp(cy * H - ch * H * 0.5, 0, H - ch * H))
            c = img.crop((x0, y0, x0 + int(cw * W), y0 + int(ch * H)))
            if c.size[0] > 1100:
                c.thumbnail((1100, 1100), Image.LANCZOS)
            base, ext = os.path.splitext(name)
            c.save(os.path.join(PREVIEW, '%s_crop%d%s' % (base, i + 1, ext)), 'JPEG', quality=88)
    return path



# ===========================================================================
# Helpers vetoriais comuns
# ===========================================================================
def lround(L, x0, y0, x1, y1, r, col, alpha=255):
    a = L.p(x0, y0)
    b = L.p(x1, y1)
    L.d.rounded_rectangle((a[0], a[1], b[0], b[1]), radius=max(1.0, r * L.ss), fill=ic(col, alpha))


def apply_tint_arr(cv, x0, y0, alpha, color, opacity=1.0):
    h, w = alpha.shape
    xs0, ys0 = max(0, -x0), max(0, -y0)
    xs1, ys1 = min(w, cv.W - x0), min(h, cv.H - y0)
    if xs1 <= xs0 or ys1 <= ys0:
        return
    a = (alpha[ys0:ys1, xs0:xs1, None] * opacity)
    sub = cv.rgb[y0 + ys0:y0 + ys1, x0 + xs0:x0 + xs1]
    sub[:] = sub * (1.0 - a) + np.array(color, np.float32) * a


def layer_mask(bb, draw_fn, W, H, ss=2):
    L = Layer(W, H, ss=ss, bbox=bb)
    draw_fn(L)
    a = L.img.getchannel('A').resize((L.x1 - L.x0, L.y1 - L.y0), Image.LANCZOS)
    return L.x0, L.y0, np.asarray(a, np.float32) / 255.0, L.img.getchannel('A')


def composite_rgba(cv, img, x0, y0, x1, y1, opacity=1.0):
    out = img.convert('RGBa').resize((x1 - x0, y1 - y0), Image.LANCZOS).convert('RGBA')
    if opacity != 1.0:
        arr = np.asarray(out, np.float32).copy()
        arr[..., 3] *= opacity
        out = Image.fromarray(arr.astype(np.uint8), 'RGBA')
    cv.over(out, x0, y0)


WOOD_D = (84, 52, 42)
WOOD_M = (150, 96, 56)
WOOD_L = (214, 156, 96)
WOOD_HI = (252, 216, 152)
UP_LIGHT = (255, 234, 186)
UP_SHADE = (92, 80, 132)


def draw_wood_bar(L, p0, p1, w, col=WOOD_M, lit=None, dark=None, rng=None, grain=True):
    """Barra de madeira retangular com brilho na borda superior e sombra na inferior."""
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    ln = math.hypot(dx, dy) + 1e-6
    nx, ny = -dy / ln, dx / ln
    hw = w * 0.5
    quad = [(p0[0] + nx * hw, p0[1] + ny * hw), (p1[0] + nx * hw, p1[1] + ny * hw),
            (p1[0] - nx * hw, p1[1] - ny * hw), (p0[0] - nx * hw, p0[1] - ny * hw)]
    lpoly(L, quad, col)
    lc = lit or lighten(col, 0.35)
    dc = dark or shade(col, 0.66)
    lline(L, [(p0[0] + nx * hw * 0.72, p0[1] + ny * hw * 0.72), (p1[0] + nx * hw * 0.72, p1[1] + ny * hw * 0.72)], lc, w * 0.26, caps=False)
    lline(L, [(p0[0] - nx * hw * 0.78, p0[1] - ny * hw * 0.78), (p1[0] - nx * hw * 0.78, p1[1] - ny * hw * 0.78)], dc, w * 0.22, caps=False)
    if grain and rng is not None and w > 3.0:
        for k in range(2):
            off = rng.uniform(-0.35, 0.35) * hw
            t0, t1 = rng.uniform(0.05, 0.3), rng.uniform(0.6, 0.95)
            a = (p0[0] + dx * t0 + nx * off, p0[1] + dy * t0 + ny * off)
            b = (p0[0] + dx * t1 + nx * off, p0[1] + dy * t1 + ny * off)
            lline(L, [a, b], mixc(col, dc, 0.5), max(0.7, w * 0.09), alpha=150, caps=False)


def grass_tuft(L, x, y, s, rng, n=8, palette=None, lean=0.0, spread=1.0, shadows=True):
    """Tufo de grama com laminas curvas em 2-3 tons."""
    pal = palette or [((30, 88, 56), (62, 132, 66)), ((42, 104, 60), (92, 158, 70)), ((52, 118, 62), (128, 178, 78)),
                      ((70, 134, 64), (168, 196, 86))]
    for i in range(n):
        t = (i / max(1, n - 1) - 0.5) * 2.0
        bx = x + t * s * 0.30 * spread + rng.uniform(-0.05, 0.05) * s
        hgt = s * rng.uniform(0.55, 1.15) * (1.0 - 0.25 * abs(t))
        ln = (t * 0.55 + lean + rng.uniform(-0.18, 0.18)) * hgt
        w = max(0.9, s * rng.uniform(0.045, 0.075))
        c0, c1 = pal[rng.randrange(len(pal))]
        c0 = mixc(c0, pal[0][0], rng.uniform(0.0, 0.35))
        tip = (bx + ln, y - hgt)
        mid = (bx + ln * 0.32, y - hgt * 0.52)
        pts = [(bx - w, y), (mid[0] - w * 0.72, mid[1]), tip, (mid[0] + w * 0.72, mid[1]), (bx + w, y)]
        lpoly(L, pts, c0)
        # metade iluminada
        hi = [(bx - w * 0.1, y), (mid[0] - w * 0.15, mid[1]), tip, (mid[0] + w * 0.5, mid[1]), (bx + w * 0.8, y)]
        lpoly(L, hi, c1, 175)
        if s > 26:
            lline(L, [(bx, y), tip], lighten(c1, 0.3, (255, 246, 190)), max(0.7, w * 0.28), alpha=110, caps=False)


# ===========================================================================
# Moinho de vento rustico de pedra
# ===========================================================================
def _sail_pt(hub_, a_, x_, y_):
    ca_, sa_ = math.cos(a_), math.sin(a_)
    return (hub_[0] + x_ * ca_ + y_ * sa_, hub_[1] + x_ * sa_ - y_ * ca_)


def draw_windmill_rotor(L, hub, H, rot=0.34, sun_right=True, rng=None):
    """Desenha as 4 velas em trelica + cubo central na Layer L (fundo transparente).

    `hub` e o centro do eixo e `H` a altura de referencia do moinho (mesma
    escala usada em draw_windmill). O sprite do rotor usa exatamente esta
    funcao, entao as pas animadas no cliente sao as mesmas da arte.
    """
    if rng is None:
        rng = random.Random(101)
    sgn = 1.0 if sun_right else -1.0
    Ls = 0.55 * H
    bw = 0.138 * H
    fills = [1.0, 1.0, 0.0, 0.72]

    def sail_pt(a_, x_, y_):
        # x_ para fora ao longo do mastro, y_ positivo = lado da trelica
        return _sail_pt(hub, a_, x_, y_)

    for k in range(4):
        a_ = rot + k * math.pi * 0.5
        wd = 0.020 * H  # meia largura do mastro
        xs0, xs1 = 0.055 * H, Ls + 0.045 * H
        # paineis de lona
        f = fills[k]
        if f > 0.0:
            nribs = 8
            xr0, xr1 = 0.165 * H, Ls + 0.012 * H
            rw = (xr1 - xr0) / nribs
            nfill = max(0, int(round(f * nribs)))
            for r_ in range(nfill):
                xa_ = xr0 + r_ * rw + 0.006 * H
                xb_ = xr0 + (r_ + 1) * rw - 0.006 * H
                ya_, yb_ = 0.030 * H, bw - 0.014 * H
                # cor base da lona conforme lado iluminado
                mid = sail_pt(a_, (xa_ + xb_) * 0.5, (ya_ + yb_) * 0.5)
                lf = clamp(sgn * (mid[0] - hub[0]) / (0.45 * H), -0.8, 0.8)
                cozy = clamp((hub[1] - mid[1]) / (0.5 * H), -0.8, 0.8) * 0.4 - clamp((mid[0] - hub[0]) * sgn / (0.5 * H)) * 0.0
                lit_t = clamp(0.55 + 0.45 * sgn * ((mid[0] - hub[0]) * 0.7 + (hub[1] - mid[1]) * 0.5) / (0.4 * H))
                c_base = mixc((224, 190, 168), (255, 240, 208), lit_t)
                c_dark = mixc((188, 150, 150), (236, 206, 172), lit_t)
                c_hi = mixc((240, 214, 196), (255, 250, 230), lit_t)
                # painel em 3 tiras com dobras
                for j in range(3):
                    xl_ = xa_ + (xb_ - xa_) * j / 3.0
                    xr_ = xa_ + (xb_ - xa_) * (j + 1) / 3.15
                    cc = [c_dark, c_base, c_hi][j] if sgn > 0 else [c_hi, c_base, c_dark][j]
                    if rng.random() < 0.35:
                        cc = mixc(cc, c_dark, 0.35)
                    lpoly(L, [sail_pt(a_, xl_, ya_), sail_pt(a_, xr_, ya_), sail_pt(a_, xr_ + 0.012 * H, yb_), sail_pt(a_, xl_ + 0.008 * H, yb_)], cc)
                # barra de tensao (sombra) no topo e brilho junto ao mastro
                lline(L, [sail_pt(a_, xa_, ya_ + 0.010 * H), sail_pt(a_, xb_, ya_ + 0.010 * H)], shade(c_dark, 0.78), 0.008 * H, alpha=160, caps=False)
        # mastro principal
        stq = [sail_pt(a_, xs0, -wd), sail_pt(a_, xs1, -wd * 0.72), sail_pt(a_, xs1, wd * 0.72), sail_pt(a_, xs0, wd)]
        lpoly(L, stq, (126, 80, 48))
        # metade iluminada do mastro (lado -wd) e sombra (lado +wd)
        lpoly(L, [sail_pt(a_, xs0, -wd * 0.92), sail_pt(a_, xs1, -wd * 0.66), sail_pt(a_, xs1, -wd * 0.15), sail_pt(a_, xs0, -wd * 0.2)], (208, 152, 92))
        lline(L, [sail_pt(a_, xs0, -wd * 0.80), sail_pt(a_, xs1, -wd * 0.56)], (252, 214, 150), 0.006 * H, alpha=200, caps=False)
        lline(L, [sail_pt(a_, xs0, wd * 0.86), sail_pt(a_, xs1, wd * 0.62)], (76, 46, 42), 0.010 * H, caps=False)
        # ponta do mastro com bolinha ambar
        tip = sail_pt(a_, xs1 + 0.012 * H, 0.0)
        lell(L, tip[0], tip[1], 0.026 * H, 0.026 * H, (112, 70, 46))
        lell(L, tip[0] - sgn * 0.005 * H, tip[1] - 0.004 * H, 0.016 * H, 0.016 * H, (238, 170, 68))
        lell(L, tip[0] - sgn * 0.008 * H, tip[1] - 0.008 * H, 0.007 * H, 0.007 * H, (255, 236, 168))
        # trelica da vela
        nribs = 8
        xr0, xr1 = 0.165 * H, Ls + 0.012 * H
        rw = (xr1 - xr0) / nribs
        y_in, y_out = 0.024 * H, bw
        # travessa central
        draw_wood_bar(L, sail_pt(a_, xr0, (y_in + y_out) * 0.5), sail_pt(a_, xr1, (y_in + y_out) * 0.5), 0.020 * H, (156, 104, 62), rng=rng)
        # travessao externo
        draw_wood_bar(L, sail_pt(a_, xr0, y_out), sail_pt(a_, xr1 + 0.004 * H, y_out), 0.024 * H, (150, 98, 58), rng=rng)
        # borda de ataque e de fuga
        draw_wood_bar(L, sail_pt(a_, xr0, y_out), sail_pt(a_, xr0, y_in), 0.022 * H, (142, 92, 56), rng=rng)
        draw_wood_bar(L, sail_pt(a_, xr1 + 0.004 * H, y_out), sail_pt(a_, xr1 + 0.004 * H, -wd * 0.5), 0.028 * H, (128, 82, 50), rng=rng)
        for r_ in range(1, nribs):
            xr_ = xr0 + r_ * rw
            cc = (166, 112, 66) if r_ % 2 else (146, 96, 58)
            draw_wood_bar(L, sail_pt(a_, xr_, y_in), sail_pt(a_, xr_, y_out), 0.020 * H, cc, rng=rng)
            # preguinhos
            for yy_ in (y_in + 0.01 * H, y_out - 0.012 * H):
                pp = sail_pt(a_, xr_, yy_)
                lell(L, pp[0], pp[1], 0.0055 * H, 0.0055 * H, (58, 40, 44))
                lell(L, pp[0] - sgn * 0.0015 * H, pp[1] - 0.0015 * H, 0.0025 * H, 0.0025 * H, (232, 190, 120))
        # arame/contravento
        lline(L, [sail_pt(a_, 0.07 * H, -0.035 * H), sail_pt(a_, 0.07 * H, 0.04 * H)], (70, 56, 64), 0.010 * H)
    # cubo central
    hr = 0.070 * H
    lell(L, hub[0], hub[1], hr, hr, (74, 46, 40))
    lell(L, hub[0], hub[1], hr * 0.86, hr * 0.86, (128, 82, 52))
    larc(L, hub[0], hub[1], hr * 0.80, hr * 0.80, -2.6, -0.4 if sun_right else 2.2, (228, 174, 110), 0.012 * H)
    lell(L, hub[0], hub[1], hr * 0.56, hr * 0.56, (56, 42, 52))
    lell(L, hub[0], hub[1], hr * 0.42, hr * 0.42, (224, 152, 58))
    lell(L, hub[0] - 0.010 * H * sgn, hub[1] - 0.010 * H, hr * 0.22, hr * 0.22, (255, 218, 120))
    lell(L, hub[0] - 0.014 * H * sgn, hub[1] - 0.014 * H, hr * 0.09, hr * 0.09, (255, 248, 214))
    for k in range(8):
        a_ = k * TAU / 8.0 + 0.3
        lell(L, hub[0] + math.cos(a_) * hr * 0.72, hub[1] + math.sin(a_) * hr * 0.72, 0.008 * H, 0.008 * H, (40, 34, 48))
        lell(L, hub[0] + math.cos(a_) * hr * 0.72 - 0.002 * H, hub[1] + math.sin(a_) * hr * 0.72 - 0.002 * H, 0.0035 * H, 0.0035 * H, (210, 180, 150))


def draw_windmill(cv, cx, base_y, H, rot=0.36, sun_right=True, seed=1, shadow=True, blades=True, flag=True):
    """Moinho de pedra com capuz de colmo, galeria de madeira, janelas acesas e 4 velas em trelica.

    `blades=False` deixa a torre solida sem as velas/cubo: usado na arte de
    partida, onde o rotor e animado no cliente (fx/windmill-rotor.webp).
    `flag=False` deixa o mastro sem a bandeirola: na arte de partida ela e o
    sprite sheet animado no cliente (fx/windmill-flag-sheet.webp, vento oeste).
    """
    rng = random.Random(seed)
    sgn = 1.0 if sun_right else -1.0
    yy_top = base_y - 0.98 * H
    rt, rb = 0.125 * H, 0.190 * H
    PL = 0.030 * H
    hub = (cx, base_y - 0.855 * H)
    Ls = 0.55 * H

    def rad(y):
        t = clamp((base_y - y) / (base_y - yy_top))
        r = rb + (rt - rb) * (t ** 0.92)
        r += PL * (1.0 - clamp(clamp(t) / 0.11))
        return r

    if shadow:
        # sombra comprida no chao (afastando-se do sol) + oclusao na base
        cv.blob(cx - sgn * 0.30 * H, base_y + 0.035 * H, 0.36 * H, 0.075 * H, (0, 0, 0), 0.62, 1.7, 'mul', tint=(0.40, 0.50, 0.62))
        cv.blob(cx - sgn * 0.05 * H, base_y + 0.012 * H, 0.21 * H, 0.045 * H, (0, 0, 0), 0.55, 1.6, 'mul', tint=(0.34, 0.44, 0.56))

    # ---------- torre de pedra (mascara + bloco de alvenaria + tijolos) ----------
    tower_bb = (cx - rb - 0.06 * H, yy_top - 0.03 * H, cx + rb + 0.06 * H, base_y + 0.03 * H)
    ys_s = [base_y + 0.03 * H - (base_y + 0.03 * H - yy_top) * i / 40.0 for i in range(41)]
    body_poly = [(cx - rad(y), y) for y in ys_s] + [(cx + rad(y), y) for y in reversed(ys_s)]
    tx0, ty0, tmask, rawmask = layer_mask(tower_bb, lambda L: lpoly(L, body_poly, (255, 255, 255)), cv.W, cv.H, ss=2)

    S = Layer(cv.W, cv.H, ss=2, bbox=tower_bb)
    pal = [(234, 210, 170), (216, 184, 138), (200, 164, 126), (188, 174, 152), (178, 162, 134), (224, 192, 148), (204, 176, 150)]
    # Base opaca de argamassa: a torre e um volume fechado; os rejuntes entre
    # os tijolos mostram esta massa (nunca o fundo).
    lpoly(S, body_poly, (128, 102, 92))
    for i in range(14):
        yb0 = yy_top + (base_y - yy_top) * i / 14.0
        yb1 = yy_top + (base_y - yy_top) * (i + 1) / 14.0
        rbm = rad((yb0 + yb1) * 0.5)
        for (ua, ub, cc, aa) in [(-1.0, -0.25, (88, 74, 96), 165), (-0.25, 0.30, (156, 130, 110), 120), (0.30, 1.0, (204, 172, 130), 135)]:
            lpoly(S, [(cx + ua * rbm, yb0), (cx + ub * rbm, yb0), (cx + ub * rbm, yb1), (cx + ua * rbm, yb1)], cc, aa)
    courses = 11
    ch = (base_y - yy_top) / courses
    gap = 0.0028 * H
    bw_nom = 0.100 * H
    for i in range(courses):
        y1 = yy_top + i * ch
        y0 = y1 + ch
        rr = rad(y0)  # raio no ponto mais largo da fiada: tijolos cobrem toda a largura
        x_off = (bw_nom * 0.5 if i % 2 else 0.0) + rng.uniform(-0.018, 0.018) * H
        x = cx - rr - x_off - rng.uniform(0.01, 0.04) * H
        while x < cx + rr + x_off:
            w = bw_nom * rng.uniform(0.86, 1.14)
            xa, xb = x + gap, x + w - gap
            xc = clamp((xa + xb) * 0.5, cx - rr, cx + rr)
            lf = sgn * (xc - cx) / max(1.0, rr)
            base = pal[rng.randrange(len(pal))]
            j = rng.uniform(0.94, 1.06)
            c = shade(base, j)
            if lf > 0:
                c = mixc(c, UP_LIGHT, 0.30 * lf)
            else:
                c = mixc(c, UP_SHADE, 0.46 * (-lf))
            ya, yb = y1 + gap, y0 - gap
            lround(S, xa, ya, xb, yb, 0.012 * H, c)
            # brilho superior e sombra inferior (parede, nao ladrilho solto)
            lround(S, xa + 0.008 * H, ya + 0.004 * H, xb - 0.008 * H, ya + 0.015 * H, 0.006 * H, lighten(c, 0.22), 170)
            lround(S, xa + 0.008 * H, yb - 0.014 * H, xb - 0.008 * H, yb - 0.003 * H, 0.005 * H, shade(c, 0.76), 170)
            if rng.random() < 0.4 and (xb - xa) > 0.05 * H:
                # rachadura / mancha
                mx = rng.uniform(xa + 0.02 * H, xb - 0.02 * H)
                lline(S, [(mx, ya + ch * 0.22), (mx + rng.uniform(-0.01, 0.01) * H, ya + ch * 0.52),
                          (mx + rng.uniform(-0.015, 0.015) * H, ya + ch * 0.8)], shade(c, 0.68), 0.004 * H, alpha=110, caps=False)
            x += w
    # recorta a alvenaria pela silhueta da torre (nada vaza para fora do contorno)
    S.img = clip_rgba(S.img, rawmask)
    S.put(cv)
    # iluminacao volumetrica da torre (lado do sol x lado sombra) + AO sob o telhado
    if True:
        yy = (np.arange(ty0, ty0 + tmask.shape[0], dtype=np.float32) + 0.5)
        xx = (np.arange(tx0, tx0 + tmask.shape[1], dtype=np.float32) + 0.5)
        tprof = np.clip((base_y - yy) / (base_y - yy_top), 0, 1)
        r_at = rb + (rt - rb) * (tprof ** 0.92) + PL * (1.0 - np.clip(tprof / 0.11, 0, 1))
        lx = np.clip(sgn * (xx[None, :] - cx) / r_at[:, None], -1.0, 1.0)
        hi_a = np.clip(lx, 0, 1) ** 1.6 * 0.30 * tmask
        apply_tint_arr(cv, tx0, ty0, hi_a, UP_LIGHT)
        sh_a = np.clip(-lx, 0, 1) ** 1.15 * 0.56 * tmask
        apply_tint_arr(cv, tx0, ty0, sh_a, (66, 56, 112))
        # borda de contorno escura suave (leve) e AO no topo
        ao_top = np.exp(-((yy - yy_top) / (0.05 * H)) ** 2)[:, None] * 0.35 * tmask
        apply_tint_arr(cv, tx0, ty0, ao_top, (44, 36, 78))

    # ---------- camada de detalhes (capuz, galeria, porta, janelas, hera) ----------
    bb = (cx - 0.30 * H, base_y - 1.42 * H, cx + 0.30 * H, base_y + 0.05 * H)
    D = Layer(cv.W, cv.H, ss=2, bbox=bb)
    gal_y = base_y - 0.56 * H
    gw = rad(gal_y) + 0.058 * H

    # sombra da galeria e das velas sobre a torre
    shp = Layer(cv.W, cv.H, ss=1, bbox=tower_bb)
    sd = shp.d
    a = shp.p(cx - rad(gal_y + 0.05 * H), gal_y + 0.030 * H)
    b = shp.p(cx + rad(gal_y + 0.05 * H), gal_y + 0.085 * H)
    sd.rectangle((a[0], a[1], b[0], b[1]), fill=(0, 0, 0, 255))

    # ---- capuz conico de colmo ----
    cap_eave_y = base_y - 0.935 * H
    cap_apex_y = base_y - 1.285 * H
    cw = 0.186 * H

    def cap_half(t):
        return cw * (max(0.0, t) ** 0.80)

    cap_bb = (cx - cw - 0.03 * H, cap_apex_y - 0.03 * H, cx + cw + 0.03 * H, cap_eave_y + 0.05 * H)

    def _cap_poly(L):
        left = [(cx - cap_half(t), cap_apex_y + (cap_eave_y - cap_apex_y) * t) for t in [i / 16.0 for i in range(17)]]
        right = [(cx + cap_half(t), cap_apex_y + (cap_eave_y - cap_apex_y) * t) for t in [i / 16.0 for i in range(17)]]
        lpoly(L, left + right[::-1], (255, 255, 255))

    cx0, cy0, cmask, cap_raw = layer_mask(cap_bb, _cap_poly, cv.W, cv.H, ss=2)
    C = Layer(cv.W, cv.H, ss=2, bbox=cap_bb)
    tiers = 9
    th_b = (cap_eave_y - cap_apex_y) / tiers
    for i in range(tiers):
        t0 = i / tiers
        t1 = (i + 1) / tiers
        ya = cap_apex_y + (cap_eave_y - cap_apex_y) * t0
        yb = ya + th_b * 1.06
        wa, wb = cap_half(t0 * 1.0), cap_half((i + 1) / tiers)
        nst = 9
        for k in range(nst):
            u0, u1 = -1 + 2.0 * k / nst, -1 + 2.0 * (k + 1) / nst
            # cor por lado (luz/sombra) com variacao
            ucen = (u0 + u1) * 0.5
            lf = clamp(sgn * ucen, -1, 1)
            base = mixc((212, 158, 92), (255, 210, 128), max(0.0, lf) * 0.85)
            base = mixc(base, (112, 80, 112), max(0.0, -lf) * 0.72)
            base = shade(base, rng.uniform(0.92, 1.07) * (0.94 - 0.06 * i / tiers))
            # trapezio da faixa
            pa = (cx + wa * u0, ya)
            pb = (cx + wa * u1, ya)
            pc = (cx + wb * u1, yb)
            pd = (cx + wb * u0, yb)
            lpoly(C, [pa, pb, pc, pd], base)
            # borda inferior arredondada (colmo em camadas)
            lm = (cx + (wa * u0 + wb * u0) * 0.5 * 0.0 + wb * u0, yb)
            rm = (cx + wb * u1, yb)
            r_b = math.hypot(rm[0] - lm[0], 0) * 0.5
            if r_b > 1.0:
                lell(C, (lm[0] + rm[0]) * 0.5, (lm[1] + rm[1]) * 0.5 - r_b * 0.25, r_b * 0.98, r_b * 0.62, base)
            # fios de palha
            if i > 0 or True:
                xm0, xm1 = (pa[0] + pd[0]) * 0.5 + rng.uniform(-0.2, 0.2) * (pd[0] - pa[0]), (pb[0] + pc[0]) * 0.5
                xm1 += rng.uniform(-0.2, 0.2) * (pc[0] - pb[0])
                lline(C, [(xm0, ya + th_b * 0.15), (xm1, yb - th_b * 0.05)], shade(base, 0.74), 0.0045 * H, alpha=150, caps=False)
            # brilho no topo da faixa
            lline(C, [(pa[0], ya + th_b * 0.08), (pb[0], ya + th_b * 0.08)], lighten(base, 0.32, (255, 232, 170)), 0.005 * H, alpha=135, caps=False)
    # recorta o capuz pela silhueta
    C.img = clip_rgba(C.img, cap_raw)
    composite_rgba(cv, C.img, C.x0, C.y0, C.x1, C.y1)
    # faixa de palha trançada na aba do capuz
    eave_y = cap_eave_y + 0.004 * H
    for k in range(3):
        yy_ = eave_y + (k - 1) * 0.014 * H
        for xx_ in range(-1, 2):
            pass
    lround(D, cx - cw * 1.03, cap_eave_y - 0.010 * H, cx + cw * 1.03, cap_eave_y + 0.032 * H, 0.016 * H, (128, 82, 52))
    lround(D, cx - cw * 1.0, cap_eave_y - 0.006 * H, cx + cw * 1.0, cap_eave_y + 0.016 * H, 0.010 * H, mixc((176, 116, 66), (236, 180, 104), 0.5 if sun_right else 0.3))
    for k in range(17):
        xx_ = cx - cw + 2 * cw * k / 16.0
        c_ = (244, 198, 124) if (sgn * (xx_ - cx) > 0) else (160, 110, 92)
        lline(D, [(xx_ - 0.012 * H, cap_eave_y + 0.016 * H), (xx_ + 0.012 * H, cap_eave_y - 0.004 * H)], c_, 0.006 * H, alpha=190, caps=False)
    # cata-vento / pinaculo com bandeirola
    fy0 = cap_apex_y + 0.02 * H
    lline(D, [(cx, cap_apex_y + 0.06 * H), (cx, cap_apex_y - 0.085 * H)], (96, 62, 46), 0.014 * H)
    lline(D, [(cx + sgn * 0.004 * H, cap_apex_y + 0.05 * H), (cx + sgn * 0.004 * H, cap_apex_y - 0.08 * H)], (214, 160, 100), 0.005 * H, alpha=200, caps=False)
    lell(D, cx, cap_apex_y + 0.01 * H, 0.030 * H, 0.030 * H, (226, 150, 54))
    lell(D, cx - sgn * 0.008 * H, cap_apex_y + 0.001 * H, 0.016 * H, 0.016 * H, (255, 214, 112))
    lell(D, cx - sgn * 0.012 * H, cap_apex_y - 0.006 * H, 0.007 * H, 0.007 * H, (255, 246, 208))
    # bandeirola âmbar esvoaçando (para o lado oposto ao sol/vento)
    if flag:
        wd = -sgn
        f0 = (cx, cap_apex_y - 0.078 * H)
        f1 = (cx + wd * 0.115 * H, cap_apex_y - 0.070 * H + 0.006 * H)
        f2 = (cx + wd * 0.085 * H, cap_apex_y - 0.048 * H)
        f3 = (cx + wd * 0.115 * H, cap_apex_y - 0.020 * H + 0.004 * H)
        f4 = (cx, cap_apex_y - 0.040 * H)
        lpoly(D, [f0, ((f0[0] + f1[0]) * 0.5, f0[1] - 0.012 * H), f1, f2, f3, ((f0[0] + f3[0]) * 0.5, (f0[1] + f3[1]) * 0.5 + 0.006 * H), f4], (232, 132, 64))
        lpoly(D, [f0, ((f0[0] + f1[0]) * 0.5, f0[1] - 0.012 * H), f1, ((f1[0] + f3[0]) * 0.5, (f1[1] + f3[1]) * 0.5), f4], (255, 190, 96))
        lline(D, [(f0[0] + wd * 0.02 * H, f0[1] - 0.004 * H), (cx + wd * 0.10 * H, cap_apex_y - 0.046 * H)], (255, 226, 150), 0.006 * H, alpha=180, caps=False)

    # ---- galeria de madeira ----
    deck_top = gal_y
    deck_bot = gal_y + 0.032 * H
    rail_top = gal_y - 0.082 * H
    # suportes curvos sob o deck
    for k in range(-2, 3):
        bx = cx + k * gw * 0.36
        bx_in = cx + k * rad(gal_y + 0.11 * H) * 0.86
        lpoly(D, [(bx_in, deck_bot + 0.085 * H), (bx, deck_bot), (bx, deck_bot + 0.022 * H), (bx_in, deck_bot + 0.098 * H)],
              (104, 66, 46))
        lline(D, [(bx_in + sgn * 0.004 * H, deck_bot + 0.086 * H), (bx, deck_bot + 0.006 * H)], (188, 130, 80), 0.007 * H, alpha=190, caps=False)
    # sombra do deck sobre a torre
    lround(D, cx - rad(deck_bot + 0.035 * H), deck_bot, cx + rad(deck_bot + 0.035 * H), deck_bot + 0.055 * H, 0.010 * H, (40, 32, 72), 105)
    # tabuas do deck
    for k in range(11):
        xa = cx - gw + 2 * gw * k / 11.0
        xb = cx - gw + 2 * gw * (k + 1) / 11.0
        cc = (150, 98, 58) if k % 2 == 0 else (128, 82, 52)
        lf = clamp(sgn * ((xa + xb) * 0.5 - cx) / gw, -1, 1)
        cc = mixc(cc, (236, 186, 118), max(0.0, lf) * 0.55)
        cc = mixc(cc, (86, 60, 80), max(0.0, -lf) * 0.5)
        lpoly(D, [(xa, deck_top), (xb, deck_top), (xb, deck_bot), (xa, deck_bot)], cc)
        lline(D, [(xa + 0.002 * H, deck_top + 0.004 * H), (xb - 0.002 * H, deck_top + 0.004 * H)], lighten(cc, 0.34), 0.006 * H, alpha=200, caps=False)
        lline(D, [(xa, deck_bot - 0.003 * H), (xb, deck_bot - 0.003 * H)], shade(cc, 0.62), 0.007 * H, alpha=190, caps=False)
    # postes e corrimao
    posts = [-1.0, -0.66, -0.33, 0.0, 0.33, 0.66, 1.0]
    for k, pu in enumerate(posts):
        px = cx + pu * (gw - 0.012 * H)
        pw = 0.014 * H
        cc = mixc((146, 94, 58), (226, 172, 108), max(0.0, sgn * pu) * 0.55)
        cc = mixc(cc, (94, 66, 86), max(0.0, -sgn * pu) * 0.45)
        lround(D, px - pw, rail_top, px + pw, deck_top + 0.006 * H, 0.006 * H, cc)
        lline(D, [(px + sgn * pw * 0.5, rail_top + 0.008 * H), (px + sgn * pw * 0.5, deck_top)], lighten(cc, 0.36), 0.005 * H, alpha=190, caps=False)
        lell(D, px, rail_top - 0.004 * H, pw * 1.25, 0.010 * H, lighten(cc, 0.18))
    # travessas em X entre postes
    for k in range(len(posts) - 1):
        xa = cx + posts[k] * (gw - 0.012 * H)
        xb = cx + posts[k + 1] * (gw - 0.012 * H)
        cc = mixc((120, 78, 52), (196, 144, 92), max(0.0, sgn * (xa + xb) * 0.5 / gw) * 0.5)
        lline(D, [(xa, rail_top + 0.012 * H), (xb, deck_top - 0.008 * H)], shade(cc, 0.78), 0.010 * H, caps=False)
        lline(D, [(xa, deck_top - 0.008 * H), (xb, rail_top + 0.012 * H)], cc, 0.010 * H, caps=False)
        lline(D, [(xa, rail_top + 0.010 * H), (xb, deck_top - 0.010 * H)], lighten(cc, 0.30), 0.004 * H, alpha=170, caps=False)
    # corrimao superior
    for k in range(len(posts) - 1):
        xa = cx + posts[k] * (gw - 0.012 * H)
        xb = cx + posts[k + 1] * (gw - 0.012 * H)
        cc = mixc((160, 106, 62), (238, 186, 116), max(0.0, sgn * (xa + xb) * 0.5 / gw) * 0.6)
        cc = mixc(cc, (100, 70, 86), max(0.0, -sgn * (xa + xb) * 0.5 / gw) * 0.5)
        lround(D, xa, rail_top - 0.012 * H, xb, rail_top + 0.010 * H, 0.007 * H, cc)
        lline(D, [(xa + 0.01 * H, rail_top - 0.008 * H), (xb - 0.01 * H, rail_top - 0.008 * H)], lighten(cc, 0.4), 0.005 * H, alpha=200, caps=False)

    # ---- porta em arco ----
    door_hw = 0.054 * H
    door_top = base_y - 0.150 * H
    door_cy = base_y - 0.150 * H + door_hw
    # aduelas de pedra ao redor da porta
    for k in range(9):
        a0 = math.pi + k * math.pi / 9.0
        a1 = a0 + math.pi / 9.0
        def _dp(r_, a_):
            return (cx + r_ * math.cos(a_), door_cy + r_ * math.sin(a_))
        ri, ro = door_hw + 0.004 * H, door_hw + 0.032 * H
        cc = mixc((204, 180, 146), (246, 226, 186), (0.65 if math.cos((a0 + a1) * 0.5) * sgn > 0 else 0.15) + rng.uniform(-0.08, 0.08))
        lpoly(D, [_dp(ri, a0), _dp(ro, a0), _dp(ro, a1), _dp(ri, a1)], cc)
        lpoly(D, [_dp(ri, a0 + 0.02), _dp(ri + 0.008 * H, a0 + 0.02), _dp(ri + 0.008 * H, a1 - 0.02), _dp(ri, a1 - 0.02)], shade(cc, 0.7), 200)
    # jambs de pedra
    for sx in (-1, 1):
        cc = (234, 212, 172) if sx * sgn > 0 else (166, 146, 146)
        lround(D, cx + sx * (door_hw + 0.004 * H) - (0.028 * H if sx < 0 else 0), door_cy, cx + sx * (door_hw + 0.004 * H) + (0.028 * H if sx > 0 else 0), base_y, 0.010 * H, cc)
        for k in range(3):
            yb = door_cy + (base_y - door_cy) * (k + 1) / 3.0
            lline(D, [(cx + sx * (door_hw + 0.006 * H), yb), (cx + sx * (door_hw + 0.030 * H), yb)], shade(cc, 0.68), 0.006 * H, alpha=180, caps=False)
    # interior escuro e batente de madeira
    lround(D, cx - door_hw, door_cy, cx + door_hw, base_y, 0.006 * H, (36, 24, 34))
    lell(D, cx, door_cy, door_hw, door_hw, (36, 24, 34))
    for k in range(4):
        pa_ = math.pi + (k + 0.10) * math.pi / 4.0
        pb_ = math.pi + (k + 0.90) * math.pi / 4.0
        rr_ = door_hw - 0.006 * H
        pts = [(cx + rr_ * math.cos(a_), door_cy + rr_ * math.sin(a_)) for a_ in [pa_ + (pb_ - pa_) * j / 6.0 for j in range(7)]]
        pts += [(cx + rr_ * math.cos(pb_), base_y - 0.004 * H), (cx + rr_ * math.cos(pa_), base_y - 0.004 * H)]
        lpoly(D, pts, (62, 40, 40))
    for k in range(4):
        u0 = -1 + 2.0 * k / 4.0
        u1 = -1 + 2.0 * (k + 1) / 4.0
        xa, xb = cx + u0 * (door_hw - 0.008 * H), cx + u1 * (door_hw - 0.008 * H)
        g = 0.004 * H
        xa, xb = xa + g, xb - g
        cc = [(150, 96, 58), (170, 112, 66), (140, 88, 54), (158, 100, 60)][k]
        cc = mixc(cc, (240, 190, 120), (0.20 if sun_right else 0.05) * (k / 3.0))
        xm = xb - (xb - xa) * 0.32
        # parte retangular + topo arredondado (aproxima o arco)
        hh = (door_cy - door_top) / door_hw
        top_y = door_cy - math.sqrt(max(0.0, 1.0 - ((xa + xb) * 0.5 - cx) / (door_hw - 0.008 * H) ** 2 * 0.0 - 0.0)) * 0.0
        # recorte: desenha retangulo e depois o topo por faixas
        lpoly(D, [(xa, door_cy), (xb, door_cy), (xb, base_y - 0.004 * H), (xa, base_y - 0.004 * H)], cc)
        for j in range(14):
            yy_ = door_cy - (door_hw - 0.008 * H) + (door_hw - 0.008 * H) * (j + 0.5) / 14.0
            dy_ = yy_ - door_cy
            half = math.sqrt(max(0.0, (door_hw - 0.008 * H) ** 2 - dy_ * dy_))
            if xb > cx - half and xa < cx + half:
                lpoly(D, [(xa, yy_), (xb, yy_), (xb, yy_ + (door_hw - 0.008 * H) / 14.0 + 0.003 * H), (xa, yy_ + (door_hw - 0.008 * H) / 14.0 + 0.003 * H)], cc)
        lline(D, [(xa + 0.004 * H, base_y - 0.012 * H), (xa + 0.004 * H, door_cy - 0.02 * H)], lighten(cc, 0.3), 0.005 * H, alpha=150, caps=False)
    # ferragens e maçaneta
    for hy in (base_y - 0.11 * H, base_y - 0.045 * H):
        lround(D, cx - door_hw + 0.016 * H, hy - 0.006 * H, cx + door_hw * 0.25, hy + 0.006 * H, 0.005 * H, (52, 44, 58))
        for k in range(3):
            lell(D, cx - door_hw + 0.032 * H + k * 0.022 * H, hy, 0.0035 * H, 0.0035 * H, (150, 136, 140))
    lell(D, cx + door_hw * 0.48, base_y - 0.082 * H, 0.011 * H, 0.011 * H, (52, 44, 58))
    lell(D, cx + door_hw * 0.48, base_y - 0.082 * H, 0.007 * H, 0.007 * H, (236, 176, 78))
    lell(D, cx + door_hw * 0.48 - 0.002 * H, base_y - 0.085 * H, 0.003 * H, 0.003 * H, (255, 236, 170))
    # degrau de pedra
    lround(D, cx - door_hw - 0.030 * H, base_y - 0.020 * H, cx + door_hw + 0.030 * H, base_y + 0.006 * H, 0.008 * H, (186, 166, 140))
    lround(D, cx - door_hw - 0.026 * H, base_y - 0.020 * H, cx + door_hw + 0.026 * H, base_y - 0.010 * H, 0.005 * H, (232, 212, 174))

    # ---- janelas acesas ----
    def _window(cx_, cy_, w_, h_, arch=True):
        # moldura de pedra
        lround(D, cx_ - w_ * 0.5 - 0.012 * H, cy_ - h_ * 0.5 - 0.014 * H, cx_ + w_ * 0.5 + 0.012 * H, cy_ + h_ * 0.5 + 0.014 * H, 0.014 * H, (222, 198, 160))
        if arch:
            lell(D, cx_, cy_ - h_ * 0.5, w_ * 0.5 + 0.012 * H, w_ * 0.5 + 0.012 * H, (228, 206, 168))
        # vao com brilho ambar
        lround(D, cx_ - w_ * 0.5, cy_ - h_ * 0.5, cx_ + w_ * 0.5, cy_ + h_ * 0.5, 0.010 * H, (238, 148, 48))
        if arch:
            lell(D, cx_, cy_ - h_ * 0.5, w_ * 0.5, w_ * 0.5, (238, 148, 48))
        lround(D, cx_ - w_ * 0.36, cy_ - h_ * 0.34, cx_ + w_ * 0.26, cy_ + h_ * 0.36, 0.008 * H, (255, 198, 84))
        if arch:
            lell(D, cx_ - w_ * 0.05, cy_ - h_ * 0.5, w_ * 0.30, w_ * 0.30, (255, 204, 96))
        lround(D, cx_ - w_ * 0.20, cy_ - h_ * 0.12, cx_ + w_ * 0.10, cy_ + h_ * 0.22, 0.006 * H, (255, 238, 168))
        # caixilhos
        cw_ = 0.010 * H
        lround(D, cx_ - cw_ * 0.5, cy_ - h_ * 0.5 - (w_ * 0.42 if arch else 0), cx_ + cw_ * 0.5, cy_ + h_ * 0.5, 0.003 * H, (74, 44, 32))
        lround(D, cx_ - w_ * 0.5, cy_ - cw_ * 0.5, cx_ + w_ * 0.5, cy_ + cw_ * 0.5, 0.003 * H, (74, 44, 32))
        lline(D, [(cx_ - w_ * 0.5 + 0.006 * H, cy_ - cw_ * 0.5), (cx_ + w_ * 0.5 - 0.006 * H, cy_ - cw_ * 0.5)], (188, 130, 82), 0.003 * H, alpha=170, caps=False)
        # peitoril
        lround(D, cx_ - w_ * 0.5 - 0.022 * H, cy_ + h_ * 0.5 + 0.010 * H, cx_ + w_ * 0.5 + 0.022 * H, cy_ + h_ * 0.5 + 0.032 * H, 0.007 * H, (216, 192, 154))
        lround(D, cx_ - w_ * 0.5 - 0.020 * H, cy_ + h_ * 0.5 + 0.010 * H, cx_ + w_ * 0.5 + 0.020 * H, cy_ + h_ * 0.5 + 0.019 * H, 0.004 * H, (250, 230, 190))
        return cx_, cy_ - h_ * 0.5 + h_ * 0.12

    w1 = _window(cx, base_y - 0.400 * H, 0.072 * H, 0.108 * H, arch=True)
    w2 = _window(cx, base_y - 0.760 * H, 0.056 * H, 0.070 * H, arch=True)
    # floreira sob a janela principal
    fb_y = base_y - 0.400 * H + 0.054 * H + 0.030 * H
    lround(D, cx - 0.058 * H, fb_y, cx + 0.058 * H, fb_y + 0.036 * H, 0.008 * H, (122, 76, 50))
    lround(D, cx - 0.055 * H, fb_y, cx + 0.055 * H, fb_y + 0.010 * H, 0.004 * H, (186, 130, 82))
    for k in range(7):
        fx = cx - 0.050 * H + k * 0.0165 * H
        lell(D, fx, fb_y - 0.004 * H, 0.012 * H, 0.010 * H, (54, 122, 62) if k % 2 else (84, 148, 70))
        c_ = [(255, 196, 80), (255, 132, 148), (255, 244, 224), (214, 160, 250)][k % 4]
        for j in range(5):
            a_ = j * TAU / 5 + k
            lell(D, fx + math.cos(a_) * 0.007 * H, fb_y - 0.012 * H + math.sin(a_) * 0.006 * H, 0.0055 * H, 0.0045 * H, c_)
        lell(D, fx, fb_y - 0.012 * H, 0.0045 * H, 0.0045 * H, (236, 160, 48))

    # ---- hera subindo pelo lado sombrio ----
    ivy_side = -sgn
    def _ivy(x0_, y0_, x1_, y1_, n_, spread_):
        pts = bez3((x0_, y0_), (x0_ + ivy_side * 0.06 * H, y0_ - (y0_ - y1_) * 0.35),
                   (x1_ - ivy_side * 0.05 * H, y0_ - (y0_ - y1_) * 0.7), (x1_, y1_), 20)
        lline(D, pts, (70, 100, 54), 0.008 * H)
        for i in range(n_):
            t = rng.uniform(0.05, 1.0)
            bb_ = pts[int(t * (len(pts) - 1))]
            offx = rng.gauss(0, spread_ * 0.42)
            offy = rng.gauss(0, spread_ * 0.32)
            sz = 0.017 * H * rng.uniform(0.7, 1.25)
            dx_ = (bb_[0] + offx + ivy_side * 0.012 * H) - bb_[0]
            c_ = [(34, 92, 62), (48, 112, 60), (72, 138, 62), (104, 162, 70), (144, 184, 78)][rng.randrange(5)]
            if (bb_[0] + offx - cx) * sgn > 0:
                c_ = lighten(c_, 0.2, (232, 220, 120))
            for j in range(3):
                a_ = rng.uniform(0, TAU)
                lx_, ly_ = bb_[0] + offx + math.cos(a_) * sz * 0.55, bb_[1] + offy + math.sin(a_) * sz * 0.45
                lell(D, lx_, ly_, sz * 0.62, sz * 0.48, c_, rot=a_)
            lell(D, bb_[0] + offx - sz * 0.15, bb_[1] + offy - sz * 0.15, sz * 0.26, sz * 0.18, lighten(c_, 0.35, (240, 232, 130)), rot=rng.uniform(0, 3))
    _ivy(cx + ivy_side * 0.15 * H, base_y - 0.02 * H, cx + ivy_side * 0.085 * H, base_y - 0.50 * H, 70, 0.055 * H)
    _ivy(cx + ivy_side * 0.11 * H, base_y - 0.06 * H, cx + ivy_side * 0.13 * H, base_y - 0.30 * H, 35, 0.045 * H)
    _ivy(cx + ivy_side * 0.10 * H, base_y - 0.60 * H, cx + ivy_side * 0.07 * H, base_y - 0.92 * H, 45, 0.045 * H)

    if not blades:
        # eixo discreto no lugar do cubo: o rotor animado cobre; se o sprite
        # nao carregar, a torre ainda mostra o encaixe das velas
        lell(D, hub[0], hub[1], 0.042 * H, 0.042 * H, (74, 46, 40))
        lell(D, hub[0], hub[1], 0.030 * H, 0.030 * H, (128, 82, 52))
        lell(D, hub[0] - 0.006 * H * sgn, hub[1] - 0.006 * H, 0.013 * H, 0.013 * H, (224, 152, 58))

    D.put(cv)

    if blades:
        # sombra suave das velas na torre (recortada pela silhueta)
        bw = 0.138 * H
        shL = Layer(cv.W, cv.H, ss=1, bbox=tower_bb)
        offx, offy = -sgn * 0.045 * H, 0.050 * H
        for k in range(4):
            a_ = rot + k * math.pi * 0.5
            q = [_sail_pt(hub, a_, 0.06 * H, -0.02 * H), _sail_pt(hub, a_, Ls + 0.04 * H, -0.02 * H),
                 _sail_pt(hub, a_, Ls + 0.04 * H, -bw), _sail_pt(hub, a_, 0.16 * H, -bw)]
            lpoly(shL, [(x_ + offx, y_ + offy) for x_, y_ in q], (255, 255, 255))
        sh_img = shL.img.filter(ImageFilter.GaussianBlur(max(1.0, 0.011 * H)))
        shA = np.asarray(sh_img.getchannel('A'), np.float32) / 255.0
        tm1 = Layer(cv.W, cv.H, ss=1, bbox=tower_bb)
        lpoly(tm1, body_poly, (255, 255, 255))
        tmA = np.asarray(tm1.img.getchannel('A'), np.float32) / 255.0
        apply_tint_arr(cv, shL.x0, shL.y0, shA * tmA * 0.60, (38, 32, 76))

        SL = Layer(cv.W, cv.H, ss=2, bbox=(hub[0] - Ls * 1.17, hub[1] - Ls * 1.17, hub[0] + Ls * 1.17, hub[1] + Ls * 1.17))
        draw_windmill_rotor(SL, hub, H, rot=rot, sun_right=sun_right, rng=rng)
        SL.put(cv)

    # brilho quente das janelas
    for (wx, wy) in (w1, w2):
        cv.glow(wx, wy, 0.17 * H, 0.17 * H, (255, 184, 84), 0.42, 2.2)
        cv.glow(wx, wy, 0.07 * H, 0.07 * H, (255, 214, 120), 0.40, 2.0)
    return hub


# ---------------------------------------------------------------------------
# Rotor do moinho (sprite transparente para animacao no cliente, #mapFx)
# ---------------------------------------------------------------------------
ROTOR_PX = 1024       # lado do sprite em px
ROTOR_SPAN = 1.30     # lado do sprite em multiplos de H (raio das pas ~0,633H + margem)
ROTOR_ROT = 0.34      # fase inicial das velas (mesma rot=0.34 da arte estatica)
ROTOR_SCRIM = 0.27    # veu escuro do .map-bg::after na altura do moinho (partida)


def build_windmill_rotor(px=ROTOR_PX, span=ROTOR_SPAN, rot=ROTOR_ROT, sun_right=True, seed=101):
    """Gera o rotor (4 velas + cubo) em RGBA, quadrado, com o eixo no centro.

    Aplica o mesmo gradiente de cor de finish_image() usado na arte de partida
    (contraste/saturacao/temperatura, sem os efeitos espaciais) e embute o veu
    escuro que o CSS joga sobre o fundo do mapa, para o rotor desenhado acima
    do veu (#mapFx) casar de cor com a torre pintada no JPG.
    """
    Hm = px / span
    hub = (px * 0.5, px * 0.5)
    L = Layer(px, px, ss=2, bbox=(0, 0, px, px))
    draw_windmill_rotor(L, hub, Hm, rot=rot, sun_right=sun_right, rng=random.Random(seed))
    arr = np.asarray(L.finish(), np.float32) / 255.0
    rgb = arr[..., :3].astype(np.float32)
    # finish_image() do match-ultrawide/match-portrait: contrast=.09/.085, sat=1.13/1.12, warm=.03
    s = rgb * rgb * (3.0 - 2.0 * rgb)
    rgb = rgb * (1.0 - 0.09) + s * 0.09
    lum = np.clip(rgb[..., 0] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 2] * 0.0722, 0.0, 1.0)
    m = smoothstep(0.08, 0.78, lum)[..., None]
    st = np.array((0.90, 1.02, 1.08), np.float32)[None, None, :]
    ht = np.array((1.05, 1.00, 0.93), np.float32)[None, None, :]
    rgb = rgb * (st * (1.0 - m) + ht * m)
    lum = (rgb[..., 0] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 2] * 0.0722)[..., None]
    rgb = lum + (rgb - lum) * 1.13
    rgb[..., 0] *= (1.0 + 0.03 * 0.65)
    rgb[..., 1] *= (1.0 + 0.03 * 0.15)
    rgb[..., 2] *= (1.0 - 0.03 * 0.75)
    rgb = rgb + np.array((0.004, 0.009, 0.012), np.float32)[None, None, :] * (1.0 - np.clip(rgb, 0.0, 1.0))
    rgb = np.clip(rgb, 0.0, 1.0)
    rgb = rgb * (1.0 - ROTOR_SCRIM) + (np.array((4, 6, 18), np.float32) / 255.0)[None, None, :] * ROTOR_SCRIM
    out = np.empty(arr.shape, np.float32)
    out[..., :3] = np.clip(rgb * 255.0 + 0.5, 0, 255)
    out[..., 3] = np.clip(arr[..., 3] * 255.0 + 0.5, 0, 255)
    return Image.fromarray(out.astype(np.uint8), 'RGBA')


# ---------------------------------------------------------------------------
# Bandeirola do moinho (sprite sheet transparente para animacao no cliente)
# ---------------------------------------------------------------------------
FLAG_FRAMES = 12                 # quadros do loop (uma volta completa da onda)
FLAG_FW, FLAG_FH = 144, 72       # px por quadro (2:1)
FLAG_SPAN = 0.18                 # largura do quadro em multiplos de H (altura do moinho)
FLAG_ANCHOR = (0.90, 0.50)       # amarra no mastro (x, y em fracao do quadro)
FLAG_LEN = 0.132                 # comprimento da bandeirola (em H)
FLAG_H0, FLAG_H1 = 0.021, 0.015  # meia-altura no mastro e na ponta (em H)
FLAG_WAVE = 0.012                # amplitude da onda (em H)
# mesmo grade + veu do CSS da arte de partida na altura do moinho (topo ~0.25)
FLAG_GRADE = dict(contrast=0.085, sat=1.12, warm=0.03, vignette=0.0, scrim_top=0.25, scrim_bot=0.25)


def draw_flag_frame(L, ax, ay, Hm, phase, length=FLAG_LEN, h0=FLAG_H0, h1=FLAG_H1, wave=FLAG_WAVE, sgn=-1.0):
    """Bandeirola ambar em asa de andorinha, apontando para a esquerda (sgn=-1 = vento oeste).

    `ax, ay` = amarra no mastro (px de L); `Hm` = altura do moinho na mesma
    unidade (as medidas sao em multiplos de Hm); `phase` em voltas (0..1) faz a
    onda viajar do mastro para a ponta. Metade superior (lado do sol) mais
    clara, inferior mais escura, com brilho acompanhando as cristas da onda.
    """
    n = 18
    top, mid, bot, wv_s = [], [], [], []
    for k in range(n + 1):
        s = k / float(n)
        ph = TAU * (s * 1.15 - phase)
        wv = math.sin(ph) * (s ** 1.1)
        wv_s.append(math.sin(ph))
        x = ax + sgn * (s * length * Hm - (1.0 - math.cos(ph)) * 0.004 * Hm * s)
        cy = ay + (wave * wv - 0.005 * s * s) * Hm
        hh = (h0 + (h1 - h0) * (s ** 0.8)) * Hm
        tilt = sgn * 0.005 * Hm * math.cos(ph) * (s ** 0.7)
        top.append((x + tilt, cy - hh))
        mid.append((x, cy))
        bot.append((x - tilt, cy + hh))
    ni = int(round(n * 0.70))
    N_ = mid[ni]
    TU, TL = top[-1], bot[-1]

    def lerp2(p, q, t):
        return (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t)

    for k in range(n):
        sm = (k + 0.5) / float(n)
        t = 0.5 + 0.5 * wv_s[k] * (sm ** 0.6)
        cu = mixc((236, 156, 72), (255, 206, 114), t)
        cl = mixc((202, 102, 50), (246, 150, 76), t)
        if k < ni:
            lpoly(L, [top[k], top[k + 1], mid[k + 1], mid[k]], cu)
            lpoly(L, [mid[k], mid[k + 1], bot[k + 1], bot[k]], cl)
        else:
            f0_, f1_ = (k - ni) / float(n - ni), (k + 1 - ni) / float(n - ni)
            lpoly(L, [top[k], top[k + 1], lerp2(N_, TU, f1_), lerp2(N_, TU, f0_)], cu)
            lpoly(L, [lerp2(N_, TL, f0_), lerp2(N_, TL, f1_), bot[k + 1], bot[k]], cl)
    # vinco central (separa as duas faces) e brilho na crista superior
    lline(L, mid[:ni + 1], (186, 92, 48), 0.0018 * Hm, alpha=110, caps=False)
    ridge = [(x, cy - (h0 + (h1 - h0) * ((k / float(n)) ** 0.8)) * Hm * 0.38)
             for k, (x, cy) in enumerate(mid[:ni + 1]) if k >= 1]
    lline(L, ridge, (255, 230, 158), 0.0038 * Hm, alpha=165, caps=False)


def build_windmill_flag(frames=FLAG_FRAMES, fw=FLAG_FW, fh=FLAG_FH, span=FLAG_SPAN):
    """Gera o sprite sheet horizontal da bandeirola (frames quadros de fw x fh).

    O quadro tem `span` de largura em multiplos de H do moinho (H = altura do
    moinho na arte); a amarra no mastro fica em FLAG_ANCHOR do quadro. Cada
    quadro recebe o grade de finish_overlay_rgba() + veu fixo de 0.25 (altura
    do moinho na partida), para casar de cor com o JPG quando desenhado no #mapFx.
    """
    Hm = fw / span
    ax, ay = FLAG_ANCHOR[0] * fw, FLAG_ANCHOR[1] * fh
    sheet = Image.new('RGBA', (fw * frames, fh), (0, 0, 0, 0))
    for f in range(frames):
        L = Layer(fw, fh, ss=4, bbox=(0, 0, fw, fh))
        draw_flag_frame(L, ax, ay, Hm, f / float(frames))
        ov = RgbaCanvas(fw, fh)
        ov.over(L.finish())
        sheet.paste(finish_overlay_rgba(ov, **FLAG_GRADE), (f * fw, 0))
    return sheet


def save_webp_alpha(img, rel, quality=92):
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, 'WEBP', quality=quality, method=6, alpha_quality=100)
    size = os.path.getsize(path)
    print('%-22s %dx%d  %6.1f KB (webp q=%d, alpha)' % (rel, img.size[0], img.size[1], size / 1024.0, quality))
    prev = Image.new('RGB', img.size, (30, 70, 80))
    prev.paste(img, (0, 0), img)
    prev.thumbnail((900, 900), Image.LANCZOS)
    prev.save(os.path.join(PREVIEW, os.path.basename(rel).replace('.webp', '.jpg')), 'JPEG', quality=88)
    return path


# ---------------------------------------------------------------------------
# Camadas de flores que balancam (#mapFx): RGBA recortado da arte base.
# A camada recebe o mesmo gradiente de cor do finish_image() da partida e o veu
# escuro que o CSS joga sobre o fundo (.map-bg::after: rgba(4,6,18) de 0.22 no
# topo a 0.50 na base), para casar com o JPG quando desenhada acima do veu.
# ---------------------------------------------------------------------------
def finish_overlay_rgba(ov, contrast=0.09, sat=1.13, warm=0.03, vignette=0.15, vig_cy=0.50,
                        shadow_tint=(0.90, 1.02, 1.08), high_tint=(1.05, 1.00, 0.93),
                        lift=(0.004, 0.009, 0.012), scrim_top=0.22, scrim_bot=0.50, alpha_thr=0.004):
    arr = np.clip(ov.rgb.astype(np.float32) / 255.0, 0.0, 1.0)
    H, W = arr.shape[:2]
    if contrast > 0:
        s = arr * arr * (3.0 - 2.0 * arr)
        arr = arr * (1.0 - contrast) + s * contrast
    lum = np.clip(arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722, 0.0, 1.0)
    m = smoothstep(0.08, 0.78, lum)[..., None]
    st = np.array(shadow_tint, np.float32)[None, None, :]
    ht = np.array(high_tint, np.float32)[None, None, :]
    arr = arr * (st * (1.0 - m) + ht * m)
    if sat != 1.0:
        lum = (arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722)[..., None]
        arr = lum + (arr - lum) * sat
    if warm != 0.0:
        arr[..., 0] *= (1.0 + warm * 0.65)
        arr[..., 1] *= (1.0 + warm * 0.15)
        arr[..., 2] *= (1.0 - warm * 0.75)
    arr = arr + np.array(lift, np.float32)[None, None, :] * (1.0 - np.clip(arr, 0, 1))
    if vignette > 0:
        yy = (np.arange(H, dtype=np.float32) + 0.5) / H
        xx = (np.arange(W, dtype=np.float32) + 0.5) / W
        dx = (xx[None, :] - 0.5) / 0.5
        dy = (yy[:, None] - vig_cy) / 0.5
        d = np.sqrt(dx * dx * 0.82 + dy * dy) / 1.25
        arr = arr * (1.0 - vignette * smoothstep(0.42, 1.08, d) ** 1.6)[..., None]
    arr = np.clip(arr, 0.0, 1.0)
    # veu do CSS na tela de jogo (por linha: topo 0.22 -> base 0.50)
    yv = (np.arange(H, dtype=np.float32) + 0.5) / H
    sa = (scrim_top + (scrim_bot - scrim_top) * np.clip(yv, 0.0, 1.0))[:, None, None]
    sc = np.array((4, 6, 18), np.float32) / 255.0
    arr = arr * (1.0 - sa) + sc[None, None, :] * sa
    a = np.clip(ov.a / 255.0, 0.0, 1.0)
    a = np.where(a < alpha_thr, 0.0, a)
    out = np.empty((H, W, 4), np.uint8)
    out[..., :3] = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
    out[..., 3] = np.clip(a * 255.0 + 0.5, 0, 255).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def crop_overlay(img, pad=4):
    """Recorta um RGBA para a caixa justa do canal alfa; devolve (img, (x, y, w, h) na arte)."""
    a = np.asarray(img.getchannel('A'))
    ys, xs = np.where(a > 1)
    if len(xs) == 0:
        return None, None
    H, W = a.shape
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(W, int(xs.max()) + 1 + pad)
    y1 = min(H, int(ys.max()) + 1 + pad)
    return img.crop((x0, y0, x1, y1)), [x0, y0, x1 - x0, y1 - y0]


def save_sway_layer(ov, rel, grade, pad=4, quality=92):
    """Finaliza uma camada RgbaCanvas, recorta e salva WebP; devolve o rect [x,y,w,h] na arte."""
    full = finish_overlay_rgba(ov, **grade)
    crop, rect = crop_overlay(full, pad=pad)
    if crop is None:
        return None
    save_webp_alpha(crop, rel, quality=quality)
    print('  rect %-28s %s' % (os.path.basename(rel), rect))
    return rect


# ===========================================================================
# Carvalho antigo
# ===========================================================================
OAK_PAL = [(0.00, (14, 52, 66)), (0.20, (22, 74, 68)), (0.42, (38, 102, 62)), (0.62, (64, 130, 58)),
           (0.80, (104, 158, 62)), (0.92, (158, 186, 74)), (1.00, (218, 214, 100))]


def oak_col(v):
    v = clamp(v, 0.0, 1.0)
    for i in range(len(OAK_PAL) - 1):
        if v <= OAK_PAL[i + 1][0]:
            p0, c0 = OAK_PAL[i]
            p1, c1 = OAK_PAL[i + 1]
            return mixc(c0, c1, (v - p0) / (p1 - p0 + 1e-6))
    return OAK_PAL[-1][1]


def _limb(L, p0, p1, p2, w0, w1, sun_right=True, col=(104, 68, 50), n=16):
    sgn = 1.0 if sun_right else -1.0
    pts = bez2(p0, p1, p2, n)
    left, right, lit_l, lit_r = [], [], [], []
    for i, (x, y) in enumerate(pts):
        t = i / (len(pts) - 1)
        if i == 0:
            dx, dy = pts[1][0] - x, pts[1][1] - y
        elif i == len(pts) - 1:
            dx, dy = x - pts[i - 1][0], y - pts[i - 1][1]
        else:
            dx, dy = pts[i + 1][0] - pts[i - 1][0], pts[i + 1][1] - pts[i - 1][1]
        ln = math.hypot(dx, dy) + 1e-6
        nx, ny = -dy / ln, dx / ln
        w = (w0 + (w1 - w0) * (t ** 0.8)) * 0.5
        left.append((x + nx * w, y + ny * w))
        right.append((x - nx * w, y - ny * w))
        if (nx * sgn) < 0:
            ex, ey = x + nx * w * 0.82, y + ny * w * 0.82
            ix, iy = x + nx * w * 0.10, y + ny * w * 0.10
        else:
            ex, ey = x - nx * w * 0.82, y - ny * w * 0.82
            ix, iy = x - nx * w * 0.10, y - ny * w * 0.10
        lit_l.append((ex, ey))
        lit_r.append((ix, iy))
    lpoly(L, left + right[::-1], col)
    lpoly(L, lit_l + lit_r[::-1], mixc(col, (214, 158, 98), 0.55))
    for k in range(3):
        off = (k - 1) * 0.22
        line = [(pts[i][0] + (lit_r[i][0] - lit_l[i][0]) * -off, pts[i][1] + (lit_r[i][1] - lit_l[i][1]) * -off)
                for i in range(len(pts))]
        lline(L, line, shade(col, 0.62), max(1.0, w0 * 0.045), alpha=150, caps=False)


def draw_oak(cv, cx, base_y, H, sun_right=True, seed=1, shadow=True, spread=1.0, n_clumps=52, lush=1.0,
             crown_top=1.0):
    """Carvalho frondoso: tronco retorcido com raizes, galhos e copa em massas de folhas (luz -> sombra)."""
    rng = random.Random(seed)
    sgn = 1.0 if sun_right else -1.0
    if shadow:
        cv.blob(cx - sgn * 0.36 * H * spread, base_y + 0.032 * H, 0.56 * H * spread, 0.115 * H, (0, 0, 0), 0.64, 1.6, 'mul', tint=(0.38, 0.48, 0.62))
        cv.blob(cx - sgn * 0.04 * H, base_y + 0.012 * H, 0.25 * H, 0.060 * H, (0, 0, 0), 0.58, 1.5, 'mul', tint=(0.30, 0.40, 0.54))
    bb = (cx - 0.68 * H * spread, base_y - 1.16 * H * crown_top, cx + 0.68 * H * spread, base_y + 0.07 * H)
    L = Layer(cv.W, cv.H, ss=2, bbox=bb)

    def axis(t):
        return cx + 0.028 * H * math.sin(t * 5.2 + 0.4) + 0.018 * H * t

    def halfw(t):
        return H * (0.128 * max(0.0, 1.0 - t / 0.50) ** 2.1 + 0.042 + 0.010 * math.sin(t * 26.0))

    # ---- tronco ----
    ts = [i / 24.0 * 0.47 for i in range(25)]
    left, right = [], []
    for i, t in enumerate(ts):
        xx, ww = axis(t), halfw(t)
        y = base_y - t * H
        flare = 0.072 * H * math.exp(-t / 0.028)
        lobe = 0.028 * H * math.exp(-t / 0.02) * (1.0 + math.sin(t * 90.0))
        left.append((xx - ww - flare - lobe, y + (0.012 * H * (1.0 - t / 0.1) if t < 0.1 else 0.0)))
        right.append((xx + ww + flare * 0.92 + lobe * 0.7, y + (0.012 * H * (1.0 - t / 0.1) if t < 0.1 else 0.0)))
    left[0] = (left[0][0] - 0.02 * H, base_y + 0.035 * H)
    right[0] = (right[0][0] + 0.02 * H, base_y + 0.035 * H)
    left[1] = (left[1][0] - 0.01 * H, base_y + 0.028 * H)
    right[1] = (right[1][0] + 0.01 * H, base_y + 0.028 * H)
    trunk_poly = left + right[::-1]
    lpoly(L, trunk_poly, (98, 64, 48))
    lit_pts, lit_in = [], []
    for i, t in enumerate(ts):
        xx, ww = axis(t), halfw(t)
        y = base_y - t * H
        if sgn > 0:
            lit_pts.append(right[i])
            lit_in.append((xx + ww * 0.05, y))
        else:
            lit_pts.append(left[i])
            lit_in.append((xx - ww * 0.05, y))
    lpoly(L, lit_pts + lit_in[::-1], (182, 130, 82))
    sh_pts, sh_in = [], []
    for i, t in enumerate(ts):
        xx, ww = axis(t), halfw(t)
        y = base_y - t * H
        if sgn > 0:
            sh_pts.append(left[i])
            sh_in.append((xx - ww * 0.42, y))
        else:
            sh_pts.append(right[i])
            sh_in.append((xx + ww * 0.42, y))
    lpoly(L, sh_pts + sh_in[::-1], (62, 46, 64))
    for k in range(26):
        u = rng.uniform(-0.92, 0.92)
        t0 = rng.uniform(0.0, 0.16)
        t1 = min(0.46, t0 + rng.uniform(0.12, 0.30))
        pts = []
        ph = rng.uniform(0, TAU)
        for j in range(11):
            t = t0 + (t1 - t0) * j / 10.0
            xx, ww = axis(t), halfw(t) * (1.0 + 1.5 * math.exp(-t / 0.03))
            pts.append((xx + u * ww + math.sin(j * 0.8 + ph) * 0.008 * H, base_y - t * H))
        lit_side = (u * sgn) > 0
        cc = (218, 166, 108) if lit_side else (50, 36, 52)
        if rng.random() < 0.25:
            cc = (76, 52, 46) if lit_side else (132, 94, 72)
        lline(L, pts, cc, H * rng.uniform(0.005, 0.011), alpha=175, caps=False)
    for (nx_, ny_, nr) in [(0.030, -0.17, 0.028), (-0.030, -0.26, 0.021)]:
        xx_, yy_ = axis(-ny_ / H) + nx_ * H, base_y + ny_ * H
        lell(L, xx_, yy_, nr * 1.25 * H, nr * 1.6 * H, (56, 38, 44), rot=0.15)
        lell(L, xx_, yy_ + 0.004 * H, nr * 0.9 * H, nr * 1.2 * H, (30, 22, 36), rot=0.15)
        larc(L, xx_, yy_, nr * 1.55 * H, nr * 1.95 * H, 0.4, 2.6, (186, 134, 86), 0.008 * H)
    edge_lit = [(x - 0.010 * H * sgn, y) for (x, y) in (right if sgn > 0 else left)][2:-2]
    lline(L, edge_lit, (236, 190, 122), 0.012 * H, alpha=170, caps=False)
    for k in range(14):
        t = rng.uniform(0.0, 0.07)
        u = rng.uniform(-1.0, -0.25) * sgn
        xx = axis(t) + u * (halfw(t) + 0.045 * H * math.exp(-t / 0.03))
        yy = base_y - t * H + rng.uniform(-0.01, 0.015) * H
        rr = rng.uniform(0.012, 0.026) * H
        lell(L, xx, yy, rr * 1.3, rr * 0.9, rng.choice([(64, 126, 64), (86, 148, 66), (110, 166, 72)]), rot=rng.uniform(-0.5, 0.5))

    # ---- galhos principais ----
    limbs = [
        ((cx - 0.02 * H, base_y - 0.30 * H), (cx - 0.22 * H, base_y - 0.42 * H), (cx - 0.43 * H * spread, base_y - 0.58 * H), 0.085 * H, 0.030 * H),
        ((cx + 0.02 * H, base_y - 0.31 * H), (cx + 0.23 * H, base_y - 0.42 * H), (cx + 0.44 * H * spread, base_y - 0.62 * H), 0.085 * H, 0.030 * H),
        ((cx - 0.02 * H, base_y - 0.24 * H), (cx - 0.20 * H, base_y - 0.29 * H), (cx - 0.37 * H * spread, base_y - 0.44 * H), 0.058 * H, 0.020 * H),
        ((cx + 0.02 * H, base_y - 0.25 * H), (cx + 0.21 * H, base_y - 0.29 * H), (cx + 0.38 * H * spread, base_y - 0.47 * H), 0.058 * H, 0.020 * H),
        ((cx - 0.01 * H, base_y - 0.34 * H), (cx - 0.10 * H, base_y - 0.58 * H), (cx - 0.21 * H * spread, base_y - 0.80 * H), 0.070 * H, 0.026 * H),
        ((cx + 0.01 * H, base_y - 0.34 * H), (cx + 0.11 * H, base_y - 0.58 * H), (cx + 0.25 * H * spread, base_y - 0.82 * H), 0.070 * H, 0.026 * H),
        ((cx + 0.00 * H, base_y - 0.33 * H), (cx + 0.03 * H, base_y - 0.58 * H), (cx + 0.03 * H, base_y - 0.86 * H), 0.080 * H, 0.032 * H),
    ]
    for (p0, p1, p2, w0, w1) in limbs:
        _limb(L, p0, p1, p2, w0, w1, sun_right, col=(100, 66, 50))
    sub_limbs = [
        ((cx - 0.43 * H * spread, base_y - 0.58 * H), (cx - 0.50 * H * spread, base_y - 0.64 * H), (cx - 0.55 * H * spread, base_y - 0.76 * H), 0.028 * H, 0.012 * H),
        ((cx + 0.44 * H * spread, base_y - 0.62 * H), (cx + 0.52 * H * spread, base_y - 0.68 * H), (cx + 0.57 * H * spread, base_y - 0.80 * H), 0.028 * H, 0.012 * H),
        ((cx - 0.21 * H * spread, base_y - 0.80 * H), (cx - 0.30 * H * spread, base_y - 0.86 * H), (cx - 0.36 * H * spread, base_y - 0.92 * H), 0.024 * H, 0.010 * H),
        ((cx + 0.25 * H * spread, base_y - 0.82 * H), (cx + 0.34 * H * spread, base_y - 0.88 * H), (cx + 0.40 * H * spread, base_y - 0.94 * H), 0.024 * H, 0.010 * H),
    ]
    for (p0, p1, p2, w0, w1) in sub_limbs:
        _limb(L, p0, p1, p2, w0, w1, sun_right, col=(92, 60, 48), n=12)

    # ---- copa: massas de folhas em camadas ----
    clumps = []
    tries = 0
    target = n_clumps
    cy_crown = -0.705 * crown_top
    while len(clumps) < target and tries < target * 60:
        tries += 1
        a = rng.uniform(0, TAU)
        rr = math.sqrt(rng.random())
        ox = math.cos(a) * rr * 0.475 * spread
        oy = cy_crown + math.sin(a) * rr * 0.265 * crown_top
        if oy > -0.54 * crown_top and rr > 0.48 and rng.random() < 0.72:
            continue
        if abs(ox) > 0.41 * spread and oy > -0.62 * crown_top and rng.random() < 0.5:
            continue
        ok = True
        for (c0, c1, c2, c3) in clumps:
            if (ox - c0) ** 2 * 1.0 + (oy - c1) ** 2 * 2.8 < 0.00135 * lush:
                ok = False
                break
        if not ok:
            continue
        rad = rng.uniform(0.088, 0.132) * (1.0 - 0.22 * rr)
        lv = 0.50 + 0.33 * (ox * sgn / (0.47 * spread)) + 0.34 * (-(oy - cy_crown) / (0.265 * crown_top)) \
            + rng.uniform(-0.20, 0.20) - 0.12 * rr
        clumps.append((ox, oy, rad, clamp(lv, 0.0, 1.0)))
    for (ox, oy, rad) in [(-0.38 * spread, -0.50 * crown_top, 0.085), (0.40 * spread, -0.52 * crown_top, 0.088),
                          (-0.49 * spread, -0.62 * crown_top, 0.080), (0.50 * spread, -0.66 * crown_top, 0.080),
                          (0.02, -0.99 * crown_top, 0.095), (-0.18 * spread, -0.95 * crown_top, 0.090),
                          (0.19 * spread, -0.94 * crown_top, 0.088)]:
        lv = 0.42 + 0.32 * (ox * sgn / (0.47 * spread)) + 0.34 * (-(oy - cy_crown) / (0.265 * crown_top)) + rng.uniform(-0.1, 0.1)
        clumps.append((ox, oy, rad * rng.uniform(0.9, 1.1), clamp(lv, 0.05, 1.0)))
    # tufos baixos que cobrem a forquilha dos galhos (dão volume à copa)
    for (ox, oy, rad, lv) in [(-0.285 * spread, -0.470 * crown_top, 0.088, 0.34), (0.305 * spread, -0.478 * crown_top, 0.088, 0.40),
                              (0.02, -0.445 * crown_top, 0.094, 0.44), (-0.125 * spread, -0.452 * crown_top, 0.084, 0.38),
                              (0.155 * spread, -0.448 * crown_top, 0.086, 0.42), (-0.235 * spread, -0.520 * crown_top, 0.082, 0.40),
                              (0.250 * spread, -0.525 * crown_top, 0.082, 0.46)]:
        clumps.append((ox, oy, rad * rng.uniform(0.92, 1.08), clamp(lv, 0.05, 1.0)))
    clumps.sort(key=lambda c: c[3])

    def leaf_dab(x, y, ln, wd, ang, col, hi=None):
        ca, sa = math.cos(ang), math.sin(ang)
        pts = []
        for j in range(6):
            t = j / 5.0
            pts.append((x + ca * ln * t + sa * wd * math.sin(math.pi * t) * 0.9, y + sa * ln * t - ca * wd * math.sin(math.pi * t) * 0.9))
        for j in range(5, 0, -1):
            t = j / 5.0
            pts.append((x + ca * ln * t - sa * wd * 0.7 * math.sin(math.pi * t), y + sa * ln * t + ca * wd * 0.7 * math.sin(math.pi * t)))
        lpoly(L, pts, col)
        if hi is not None:
            px_, py_ = x + ca * ln * 0.56 + sa * wd * 0.34, y + sa * ln * 0.56 - ca * wd * 0.34
            lell(L, px_, py_, ln * 0.30, wd * 0.36, hi, rot=ang, n=7, alpha=210)

    def draw_clump(ccx, ccy, R, lv, n_dabs=10):
        # 1) massa escura de fundo (volume)
        dark = oak_col(lv - 0.34)
        for k in range(5):
            a_ = rng.uniform(0, TAU)
            d_ = rng.uniform(0.08, 0.42) * R
            lell(L, ccx + math.cos(a_) * d_ - sgn * 0.06 * R, ccy + math.sin(a_) * d_ * 0.82 + 0.16 * R, R * rng.uniform(0.58, 0.80), R * rng.uniform(0.46, 0.64), dark, n=12)
        # 2) lobos medios
        for k in range(9):
            a_ = rng.uniform(0, TAU)
            d_ = rng.uniform(0.10, 0.62) * R
            ox_, oy_ = math.cos(a_) * d_, math.sin(a_) * d_ * 0.82
            bias = 0.16 * ((ox_ * sgn) + (-oy_) * 0.8) / R
            c_ = oak_col(lv - 0.10 + bias + rng.uniform(-0.10, 0.10))
            rr_ = R * rng.uniform(0.30, 0.46)
            lell(L, ccx + ox_, ccy + oy_ + 0.04 * R, rr_ * rng.uniform(1.0, 1.25), rr_ * rng.uniform(0.72, 0.9), c_, rot=rng.uniform(-0.5, 0.5), n=10)
        # 3) lobos iluminados (topo/lado do sol)
        for k in range(6):
            a_ = rng.uniform(-math.pi, math.pi)
            d_ = rng.uniform(0.10, 0.58) * R
            ox_ = math.cos(a_) * d_ * 0.9 + sgn * 0.20 * R
            oy_ = math.sin(a_) * d_ * 0.66 - 0.22 * R
            c_ = oak_col(lv + 0.12 + rng.uniform(-0.08, 0.10))
            rr_ = R * rng.uniform(0.22, 0.36)
            lell(L, ccx + ox_, ccy + oy_, rr_ * 1.15, rr_ * 0.78, c_, rot=rng.uniform(-0.5, 0.5), n=10)
        # 4) realces quentes
        if lv > 0.50:
            for k in range(4):
                a_ = rng.uniform(-math.pi, 0.4)
                d_ = rng.uniform(0.18, 0.62) * R
                ox_ = math.cos(a_) * d_ * 0.9 + sgn * 0.30 * R
                oy_ = math.sin(a_) * d_ * 0.62 - 0.30 * R
                c_ = oak_col(lv + 0.27 + rng.uniform(-0.06, 0.08))
                rr_ = R * rng.uniform(0.14, 0.24)
                lell(L, ccx + ox_, ccy + oy_, rr_ * 1.2, rr_ * 0.72, c_, rot=rng.uniform(-0.6, 0.2), n=9, alpha=225)
        # 5) folhinhas nítidas na borda (quebra o aspecto de bolha)
        for k in range(n_dabs):
            a_ = rng.uniform(0, TAU)
            d_ = rng.uniform(0.55, 1.02) * R
            lx = ccx + math.cos(a_) * d_ * 1.05
            ly = ccy + math.sin(a_) * d_ * 0.84
            bias = 0.15 * (((lx - ccx) * sgn) + ((ccy - ly) * 0.8)) / R
            cvv = lv - 0.04 + bias + rng.uniform(-0.12, 0.12)
            ln = R * rng.uniform(0.26, 0.40)
            leaf_dab(lx, ly, ln, ln * 0.46, rng.uniform(0, TAU), oak_col(cvv), oak_col(cvv + 0.16) if rng.random() < 0.6 else None)
        # frutinhas ambar ocasionais
        if lv > 0.48 and rng.random() < 0.30:
            for k in range(rng.randint(1, 3)):
                fx = ccx + rng.uniform(-0.6, 0.6) * R
                fy = ccy + rng.uniform(-0.5, 0.4) * R
                fr = max(1.0, 0.013 * H)
                lell(L, fx, fy, fr, fr, (226, 146, 56))
                lell(L, fx - fr * 0.3, fy - fr * 0.3, fr * 0.45, fr * 0.45, (255, 224, 140))

    for (ox, oy, rad, lv) in clumps:
        draw_clump(cx + ox * H, base_y + oy * H, rad * H, lv, n_dabs=10)
    # galhos e tufos em primeiro plano (dão profundidade e escondem a base da copa)
    for (ox, oy) in [(-0.27, -0.55), (0.31, -0.59), (-0.11, -0.51), (0.13, -0.55), (0.02, -0.50)]:
        _limb(L, (cx + ox * 0.34 * H, base_y + (oy - 0.11) * H), (cx + ox * 0.72 * H, base_y + oy * H),
              (cx + ox * H * 1.13, base_y + (oy - 0.075) * H), 0.030 * H, 0.012 * H, sun_right, col=(92, 60, 46), n=10)
        lv = 0.56 + 0.30 * (ox * sgn / 0.3) + rng.uniform(-0.14, 0.12)
        draw_clump(cx + ox * 1.06 * H, base_y + (oy - 0.06) * H, 0.098 * H, clamp(lv, 0.25, 0.95), n_dabs=8)
    L.put(cv)
    return [(cx + ox * H, base_y + oy * H, rad * H) for (ox, oy, rad, lv) in clumps]



# ===========================================================================
# Arco de pedra musgoso com runas brilhantes
# ===========================================================================
STONE_PAL = [(226, 204, 168), (208, 182, 142), (192, 164, 132), (178, 164, 146), (170, 150, 126), (214, 186, 150), (156, 148, 140)]

RUNE_GLYPHS = [
    [((-0.42, -1.0), (-0.42, 1.0)), ((-0.42, -0.55), (0.55, -1.0)), ((-0.42, 0.15), (0.55, -0.35))],
    [((-0.45, -1.0), (-0.45, 1.0)), ((-0.45, -0.55), (0.5, 0.05)), ((0.5, 0.05), (0.5, 1.0))],
    [((0.0, -1.0), (0.0, 1.0)), ((-0.5, -0.35), (0.0, 0.15)), ((0.5, -0.35), (0.0, 0.15))],
    [((-0.5, 1.0), (-0.5, -1.0)), ((0.5, 1.0), (0.5, -1.0)), ((-0.5, -0.55), (0.5, 0.15))],
    [((0.0, -1.0), (-0.5, 0.05)), ((0.0, -1.0), (0.5, 0.05)), ((-0.5, 0.05), (0.0, 0.55)), ((0.5, 0.05), (0.0, 0.55)), ((0.0, 0.55), (0.0, 1.0))],
    [((-0.5, -1.0), (-0.5, 0.35)), ((0.5, -1.0), (0.5, 0.35)), ((-0.5, 0.35), (0.5, -0.45))],
    [((-0.45, -0.9), (0.45, 0.9)), ((0.45, -0.9), (-0.45, 0.9)), ((-0.5, 0.95), (0.5, 0.95))],
    [((0.0, -1.0), (0.0, 1.0)), ((0.0, -0.6), (0.55, -0.15)), ((0.0, -0.05), (0.55, 0.4))],
]


def draw_rune(L, x, y, s, gi, col, w, glow_pts=None):
    for (a, b) in RUNE_GLYPHS[gi % len(RUNE_GLYPHS)]:
        p0 = (x + a[0] * s, y + a[1] * s)
        p1 = (x + b[0] * s, y + b[1] * s)
        lline(L, [p0, p1], col, w)
        if glow_pts is not None:
            for k in range(4):
                t = k / 3.0
                glow_pts.append((p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t))


def _stone_block(L, rng, x0, y0, x1, y1, base, lit=0.0, H=100.0, crack=True, bevel=True):
    w, h = x1 - x0, y1 - y0
    if w <= 1 or h <= 1:
        return
    c = min(w, h) * 0.20
    j = lambda k=0.035: rng.uniform(-k, k) * min(w, h)

    pts = [(x0 + c + j(), y0 + j()), (x1 - c + j(), y0 + j()), (x1 + j(), y0 + c + j()), (x1 + j(), y1 - c + j()),
           (x1 - c + j(), y1 + j()), (x0 + c + j(), y1 + j()), (x0 + j(), y1 - c + j()), (x0 + j(), y0 + c + j())]
    col = base
    if lit > 0:
        col = mixc(col, UP_LIGHT, 0.34 * lit)
    elif lit < 0:
        col = mixc(col, UP_SHADE, 0.50 * (-lit))
    lpoly(L, pts, col)
    # luz superior (topo da pedra) e sombra inferior
    lpoly(L, [(x0 + c * 1.15, y0 + h * 0.05), (x1 - c * 1.15, y0 + h * 0.05), (x1 - c * 0.45, y0 + h * 0.24), (x0 + c * 0.45, y0 + h * 0.24)],
          lighten(col, 0.30, (255, 240, 204)))
    lpoly(L, [(x0 + c * 0.35, y1 - h * 0.21), (x1 - c * 0.35, y1 - h * 0.21), (x1 - c * 0.85, y1 - h * 0.04), (x0 + c * 0.85, y1 - h * 0.04)],
          shade(col, 0.68))
    # flanco sombreado
    sx0 = x1 - w * 0.16
    lpoly(L, [(sx0, y0 + c * 0.9), (x1 - c * 0.15, y0 + c * 1.1), (x1 - c * 0.15, y1 - c * 1.1), (sx0, y1 - c * 0.9)],
          shade(col, 0.80), 150)
    # textura: poros e manchinhas
    for k in range(int(3 + w * h / (H * H) * 140)):
        px = rng.uniform(x0 + w * 0.14, x1 - w * 0.14)
        py = rng.uniform(y0 + h * 0.18, y1 - h * 0.18)
        rr = rng.uniform(0.004, 0.011) * H
        cc = lighten(col, 0.22) if rng.random() < 0.45 else shade(col, 0.76)
        lell(L, px, py, rr * 1.5, rr, cc, alpha=135, rot=rng.uniform(0, 3))
    # liquen (manchas verde-amareladas)
    if rng.random() < 0.45:
        lx, ly = rng.uniform(x0 + w * 0.2, x1 - w * 0.2), rng.uniform(y0 + h * 0.25, y1 - h * 0.25)
        for k in range(3):
            lell(L, lx + rng.uniform(-0.08, 0.08) * w, ly + rng.uniform(-0.05, 0.05) * h, w * rng.uniform(0.05, 0.11), h * rng.uniform(0.05, 0.10),
                 rng.choice([(168, 176, 104), (188, 184, 110), (146, 166, 100)]), alpha=125)
    if crack and w > H * 0.06 and rng.random() < 0.62:
        px = rng.uniform(x0 + 0.25 * w, x0 + 0.7 * w)
        py = rng.uniform(y0 + 0.15 * h, y0 + 0.5 * h)
        pc = [(px, py)]
        for k in range(rng.randint(2, 4)):
            px += rng.uniform(-0.05, 0.10) * w
            py += rng.uniform(0.07, 0.16) * h
            pc.append((px, py))
        lline(L, pc, shade(col, 0.58), max(1.0, 0.007 * H), alpha=175, caps=False)
        lline(L, [(x + 0.004 * H, y) for x, y in pc], lighten(col, 0.22), max(0.8, 0.003 * H), alpha=110, caps=False)
    return pts


def _moss_clump(L, rng, x, y, s, n=6):
    cols = [(92, 152, 66), (118, 172, 72), (146, 190, 80), (70, 130, 64), (170, 204, 92)]
    for k in range(n):
        ox = rng.uniform(-0.8, 0.8) * s
        oy = rng.uniform(-0.25, 0.30) * s
        r = rng.uniform(0.28, 0.55) * s
        c = rng.choice(cols)
        lell(L, x + ox, y + oy, r * 1.25, r * 0.85, c)
        lell(L, x + ox - r * 0.22, y + oy - r * 0.25, r * 0.55, r * 0.35, lighten(c, 0.35, (226, 232, 130)))


def draw_arch(cv, cx, base_y, H, sun_right=True, seed=1, shadow=True, rune_glow=1.0, vines=True, flowers=True):
    """Arco de pedra antigo: pilares de blocos, aduelas, pedra de fecho com runas, hera e musgo."""
    rng = random.Random(seed)
    sgn = 1.0 if sun_right else -1.0
    Wd = H * 0.94
    rxo = Wd * 0.5
    pl = Wd * 0.265
    ryo = H * 0.435
    cy = base_y - H * 0.565
    rxi = rxo - pl
    ryi = ryo - pl * 0.95
    top_y = cy - ryo
    if shadow:
        cv.blob(cx - sgn * 0.24 * H, base_y + 0.028 * H, 0.62 * H, 0.085 * H, (0, 0, 0), 0.60, 1.7, 'mul', tint=(0.38, 0.49, 0.61))
        cv.blob(cx, base_y + 0.012 * H, 0.46 * H, 0.05 * H, (0, 0, 0), 0.42, 1.6, 'mul', tint=(0.34, 0.45, 0.56))
    bb = (cx - rxo - 0.12 * H, top_y - 0.10 * H, cx + rxo + 0.12 * H, base_y + 0.07 * H)
    L = Layer(cv.W, cv.H, ss=2, bbox=bb)
    rune_pts = []

    def light_at(xc):
        return clamp(sgn * (xc - cx) / rxo, -1.0, 1.0)

    # ---- pilares ----
    plinth_h = 0.095 * H
    for side in (-1, 1):
        if side < 0:
            xa, xb = cx - rxo, cx - rxo + pl
        else:
            xa, xb = cx + rxo - pl, cx + rxo
        # base alargada
        _stone_block(L, rng, xa - 0.045 * H, base_y - plinth_h, xb + 0.045 * H, base_y + 0.012 * H,
                     rng.choice(STONE_PAL), light_at((xa + xb) * 0.5), H)
        # segunda pedra da base
        _stone_block(L, rng, xa - 0.022 * H, base_y - plinth_h - 0.055 * H, xb + 0.022 * H, base_y - plinth_h - 0.006 * H,
                     rng.choice(STONE_PAL), light_at((xa + xb) * 0.5), H)
        # fustes: 4 fiadas
        y_hi = base_y - plinth_h - 0.055 * H
        n_courses = 4
        ch = (y_hi - cy) / n_courses
        for i in range(n_courses):
            y1 = cy + ch * i
            y0 = y1 + ch
            xa_i, xb_i = xa + rng.uniform(-0.012, 0.012) * H, xb + rng.uniform(-0.012, 0.012) * H
            if i % 2 == 0:
                _stone_block(L, rng, xa_i, y1 + 0.006 * H, xb_i, y0 - 0.006 * H, rng.choice(STONE_PAL), light_at((xa_i + xb_i) * 0.5), H)
            else:
                # duas pedras por fiada
                xm = (xa_i + xb_i) * 0.5 + rng.uniform(-0.14, 0.14) * pl
                _stone_block(L, rng, xa_i, y1 + 0.006 * H, xm - 0.006 * H, y0 - 0.006 * H, rng.choice(STONE_PAL), light_at((xa_i + xm) * 0.5), H)
                _stone_block(L, rng, xm + 0.006 * H, y1 + 0.006 * H, xb_i, y0 - 0.006 * H, rng.choice(STONE_PAL), light_at((xm + xb_i) * 0.5), H)
        # capitel / imposta
        _stone_block(L, rng, xa - 0.020 * H, cy - 0.030 * H, xb + 0.020 * H, cy + 0.006 * H, (236, 216, 180), light_at((xa + xb) * 0.5), H, crack=False)
        # luz de borda no lado do sol + sombra interna
        if side * sgn > 0:
            ex = xb if side > 0 else xa
            lline(L, [(ex - sgn * 0.004 * H, base_y - plinth_h - 0.10 * H), (ex - sgn * 0.006 * H, cy + 0.01 * H)], (255, 238, 196), 0.014 * H, alpha=170, caps=False)
        else:
            ex = xb if side > 0 else xa
            lpoly(L, [(ex - sgn * 0.10 * H, cy), (ex, cy), (ex, base_y - plinth_h), (ex - sgn * 0.10 * H, base_y - plinth_h)], (70, 58, 104), 70)
            lline(L, [(ex + sgn * 0.002 * H, base_y - plinth_h - 0.06 * H), (ex + sgn * 0.002 * H, cy)], (74, 58, 78), 0.012 * H, alpha=170, caps=False)
        # musgo nos cantos das pedras
        if side * sgn > 0:
            _moss_clump(L, rng, xa + 0.02 * H, cy + 0.015 * H, 0.040 * H, 5)
            _moss_clump(L, rng, xb - 0.03 * H, base_y - plinth_h + 0.01 * H, 0.032 * H, 4)
        else:
            _moss_clump(L, rng, xb - 0.02 * H, cy, 0.045 * H, 6)
            _moss_clump(L, rng, xa + 0.035 * H, base_y - plinth_h + 0.005 * H, 0.040 * H, 5)
            _moss_clump(L, rng, xb - 0.03 * H, cy + ch * 2.05, 0.03 * H, 4)

    # ---- anel do arco (aduelas) ----
    n_v = 9
    angles = [math.pi + math.pi * k / n_v for k in range(n_v + 1)]
    # pedra de fecho ocupa a fatia central (k=4)
    for k in range(n_v):
        a0, a1 = angles[k], angles[k + 1]
        keystone = (k == 4)
        if keystone:
            a0 -= 0.045
            a1 += 0.045
        pts = []
        rxo_k, ryo_k = rxo, ryo
        if keystone:
            rxo_k += 0.030 * H
            ryo_k += 0.050 * H
        for j in range(9):
            a = a0 + (a1 - a0) * j / 8.0
            pts.append((cx + rxo_k * math.cos(a), cy + ryo_k * math.sin(a)))
        for j in range(8, -1, -1):
            a = a0 + (a1 - a0) * j / 8.0
            pts.append((cx + rxi * math.cos(a), cy + ryi * math.sin(a)))
        am = (a0 + a1) * 0.5
        lf = clamp(sgn * math.cos(am), -1, 1)
        base = (236, 216, 180) if keystone else rng.choice(STONE_PAL)
        col = base
        if lf > 0:
            col = mixc(col, UP_LIGHT, 0.36 * lf)
        else:
            col = mixc(col, UP_SHADE, 0.50 * (-lf))
        lpoly(L, pts, col)
        # bisel: brilho na borda interna (abertura) e sombra na externa
        for j in range(8):
            t0, t1 = j / 8.0, (j + 0.9) / 8.0
            aa0, aa1 = a0 + (a1 - a0) * t0, a0 + (a1 - a0) * t1
            def _pp(rr, ry_, a_):
                return (cx + rr * math.cos(a_), cy + ry_ * math.sin(a_))
            shade_k = 0.72 * (1.0 - 0.25 * lf)
            lpoly(L, [_pp(rxo_k, ryo_k, aa0), _pp(rxo_k, ryo_k, aa1), _pp(rxo_k - 0.022 * H, ryo_k - 0.022 * H, aa1), _pp(rxo_k - 0.022 * H, ryo_k - 0.022 * H, aa0)],
                  shade(col, shade_k))
            lpoly(L, [_pp(rxi + 0.020 * H, ryi + 0.022 * H, aa0), _pp(rxi + 0.020 * H, ryi + 0.022 * H, aa1), _pp(rxi, ryi, aa1), _pp(rxi, ryi, aa0)],
                  lighten(col, 0.34, (255, 242, 208)))
        # juntas radiais escuras
        for a_ in (a0, a1):
            lline(L, [(cx + (rxo_k - 0.01 * H) * math.cos(a_), cy + (ryo_k - 0.01 * H) * math.sin(a_)),
                      (cx + (rxi + 0.01 * H) * math.cos(a_), cy + (ryi + 0.012 * H) * math.sin(a_))], (70, 54, 64), 0.011 * H, alpha=190, caps=False)
        # textura e rachaduras
        for kk in range(3):
            rr_ = rng.uniform(rxi + 0.25 * (rxo_k - rxi), rxo_k - 0.25 * (rxo_k - rxi))
            aa_ = rng.uniform(a0 + 0.15 * (a1 - a0), a1 - 0.15 * (a1 - a0))
            lell(L, cx + rr_ * math.cos(aa_), cy + (ryi + 0.25 * (ryo_k - ryi)) * math.sin(aa_), 0.010 * H, 0.006 * H,
                 lighten(col, 0.25) if kk else shade(col, 0.75), alpha=140, rot=aa_ + 1.57)
        # runa em algumas aduelas
        if keystone or k in ((1, 7) if sgn > 0 else (1, 7)):
            rm = rxi + (rxo_k - rxi) * 0.52
            rym = ryi + (ryo_k - ryi) * 0.52
            rx_, ry_ = cx + rm * math.cos(am), cy + rym * math.sin(am)
            rs = 0.030 * H if keystone else 0.022 * H
            # entalhe escuro + runa dourada
            lpoly(L, [(rx_ - rs * 0.9, ry_ - rs * 1.0), (rx_ + rs * 0.9, ry_ - rs * 1.0), (rx_ + rs * 0.9, ry_ + rs * 1.0), (rx_ - rs * 0.9, ry_ + rs * 1.0)], shade(col, 0.55), 150)
            draw_rune(L, rx_, ry_, rs, (k * 3 + (1 if keystone else 0)) % len(RUNE_GLYPHS), (255, 224, 128), 0.008 * H, rune_pts)
            draw_rune(L, rx_ - 0.002 * H, ry_ - 0.002 * H, rs * 0.96, (k * 3 + (1 if keystone else 0)) % len(RUNE_GLYPHS), (255, 248, 206), 0.004 * H, None)
    # runas nos pilares (1 em cada)
    for side in (-1, 1):
        xr = cx + side * (rxo - pl * 0.5)
        yr = base_y - plinth_h - 0.055 * H - (base_y - plinth_h - 0.055 * H - cy) * 0.50
        rs = 0.026 * H
        lpoly(L, [(xr - rs, yr - rs * 1.1), (xr + rs, yr - rs * 1.1), (xr + rs, yr + rs * 1.1), (xr - rs, yr + rs * 1.1)], (70, 60, 82), 120)
        draw_rune(L, xr, yr, rs, 5 + side, (255, 220, 120), 0.0075 * H, rune_pts)
        draw_rune(L, xr - 0.001 * H, yr - 0.001 * H, rs * 0.95, 5 + side, (255, 246, 200), 0.0035 * H, None)
    # faixa interna escura do intrados (profundidade)
    larc(L, cx, cy, rxi + 0.006 * H, ryi + 0.006 * H, math.pi, TAU, (58, 46, 72), 0.014 * H, alpha=150)
    # musgo no topo e nas laterais do arco
    _moss_clump(L, rng, cx - rxo * 0.62, cy - ryo * 0.80, 0.048 * H, 7)
    _moss_clump(L, rng, cx + rxo * 0.56, cy - ryo * 0.84, 0.044 * H, 6)
    _moss_clump(L, rng, cx - 0.05 * H, top_y + 0.03 * H, 0.035 * H, 5)
    _moss_clump(L, rng, cx + rxo * 0.82, cy - ryo * 0.56, 0.036 * H, 5)

    # ---- hera e trepadeiras ----
    if vines:
        leaf_cols = [(36, 96, 62), (50, 116, 60), (72, 140, 62), (100, 160, 70), (138, 182, 78)]
        def _vine(pts, w0, n_leaves, leaf_s, col_bias=0.0):
            pts = bez3(pts[0], pts[1], pts[2], pts[3], 26)
            lline(L, pts, (74, 104, 56), w0)
            for k in range(n_leaves):
                t = rng.uniform(0.03, 1.0)
                bp = pts[int(t * (len(pts) - 1))]
                side_ = rng.choice([-1, 1])
                off = rng.uniform(0.2, 1.0) * leaf_s * 1.15 * side_
                lx = bp[0] + off + rng.uniform(-0.2, 0.2) * leaf_s
                ly = bp[1] + rng.uniform(-0.45, 0.45) * leaf_s
                # folhinha de 3 lobos
                cc = leaf_cols[rng.randrange(len(leaf_cols))]
                lit_leaf = clamp(col_bias + 0.35 * sgn * (lx - cx) / (rxo + 1e-6) + rng.uniform(-0.2, 0.2))
                cc = oak_col(0.38 + 0.5 * lit_leaf)
                cc = mixc(cc, leaf_cols[rng.randrange(len(leaf_cols))], 0.35)
                for j in range(3):
                    a_ = rng.uniform(0, TAU)
                    lell(L, lx + math.cos(a_) * leaf_s * 0.32, ly + math.sin(a_) * leaf_s * 0.26, leaf_s * 0.60, leaf_s * 0.44, cc, rot=a_)
                lell(L, lx - leaf_s * 0.12, ly - leaf_s * 0.12, leaf_s * 0.26, leaf_s * 0.18, lighten(cc, 0.32, (236, 234, 136)), rot=rng.uniform(0, 3))
        # trepadeira no pilar sombrio subindo e contornando o arco
        if sgn > 0:
            s_x = cx - rxo + pl * 0.35
            _vine([(s_x, base_y - 0.02 * H), (s_x - 0.05 * H, base_y - 0.25 * H), (s_x + 0.05 * H, cy + 0.05 * H), (cx - rxo * 0.70, cy - ryo * 0.62)], 0.012 * H, 46, 0.028 * H)
            _vine([(cx + rxo - pl * 0.3, base_y - 0.02 * H), (cx + rxo + 0.02 * H, base_y - 0.3 * H), (cx + rxo * 0.80, cy - 0.02 * H), (cx + rxo * 0.55, cy - ryo * 0.76)], 0.010 * H, 30, 0.024 * H)
            # gavinhas penduradas do topo
            for (hx, hy, hl) in [(cx - 0.16 * H, top_y + 0.02 * H, 0.22), (cx + 0.13 * H, top_y + 0.06 * H, 0.17), (cx - 0.31 * H, cy - ryo * 0.62, 0.15)]:
                p1 = (hx + 0.03 * H, hy + hl * H * 0.35)
                p2 = (hx - 0.03 * H, hy + hl * H * 0.7)
                p3 = (hx + 0.015 * H, hy + hl * H)
                pth = bez3((hx, hy), p1, p2, p3, 16)
                lline(L, pth, (72, 108, 58), 0.007 * H)
                for k in range(int(hl * 34)):
                    t = rng.uniform(0.1, 0.95)
                    bp = pth[int(t * 15)]
                    cc = oak_col(rng.uniform(0.30, 0.72))
                    ls = 0.022 * H * rng.uniform(0.7, 1.15)
                    for j in range(2):
                        lell(L, bp[0] + rng.uniform(-0.6, 0.6) * ls, bp[1] + rng.uniform(-0.3, 0.3) * ls, ls * 0.7, ls * 0.48, cc, rot=rng.uniform(0, 3))
                    lell(L, bp[0] - ls * 0.1, bp[1] - ls * 0.15, ls * 0.28, ls * 0.18, lighten(cc, 0.34, (238, 236, 140)), rot=rng.uniform(0, 3))
        else:
            s_x = cx + rxo - pl * 0.35
            _vine([(s_x, base_y - 0.02 * H), (s_x + 0.05 * H, base_y - 0.25 * H), (s_x - 0.05 * H, cy + 0.05 * H), (cx + rxo * 0.70, cy - ryo * 0.62)], 0.012 * H, 46, 0.028 * H)
            _vine([(cx - rxo + pl * 0.3, base_y - 0.02 * H), (cx - rxo - 0.02 * H, base_y - 0.3 * H), (cx - rxo * 0.80, cy - 0.02 * H), (cx - rxo * 0.55, cy - ryo * 0.76)], 0.010 * H, 30, 0.024 * H)
            for (hx, hy, hl) in [(cx + 0.16 * H, top_y + 0.02 * H, 0.22), (cx - 0.13 * H, top_y + 0.06 * H, 0.17)]:
                pth = bez3((hx, hy), (hx - 0.03 * H, hy + hl * H * 0.35), (hx + 0.03 * H, hy + hl * H * 0.7), (hx - 0.015 * H, hy + hl * H), 16)
                lline(L, pth, (72, 108, 58), 0.007 * H)
                for k in range(int(hl * 34)):
                    t = rng.uniform(0.1, 0.95)
                    bp = pth[int(t * 15)]
                    cc = oak_col(rng.uniform(0.30, 0.72))
                    ls = 0.022 * H * rng.uniform(0.7, 1.15)
                    for j in range(2):
                        lell(L, bp[0] + rng.uniform(-0.6, 0.6) * ls, bp[1] + rng.uniform(-0.3, 0.3) * ls, ls * 0.7, ls * 0.48, cc, rot=rng.uniform(0, 3))
                    lell(L, bp[0] - ls * 0.1, bp[1] - ls * 0.15, ls * 0.28, ls * 0.18, lighten(cc, 0.34, (238, 236, 140)), rot=rng.uniform(0, 3))
        # florzinhas na hera
        if flowers:
            for k in range(9):
                fx = cx + rng.uniform(-0.85, 0.85) * rxo
                fy = cy - rng.uniform(0.0, 0.95) * ryo + rng.uniform(-0.02, 0.04) * H
                cc = rng.choice([(255, 244, 224), (255, 196, 210), (255, 224, 140)])
                for j in range(5):
                    a_ = j * TAU / 5
                    lell(L, fx + math.cos(a_) * 0.011 * H, fy + math.sin(a_) * 0.011 * H, 0.008 * H, 0.006 * H, cc, rot=a_)
                lell(L, fx, fy, 0.005 * H, 0.005 * H, (246, 178, 62))
    L.put(cv)

    # brilho das runas (screen aditivo suave)
    if rune_glow > 0 and rune_pts:
        step = max(1, len(rune_pts) // 26)
        for i in range(0, len(rune_pts), step):
            rx_, ry_ = rune_pts[i]
            cv.glow(rx_, ry_, 0.070 * H, 0.070 * H, (255, 162, 56), 0.22 * rune_glow, 2.2)
            cv.glow(rx_, ry_, 0.028 * H, 0.028 * H, (255, 228, 140), 0.26 * rune_glow, 1.8)
    return rune_pts



# ===========================================================================
# Casinha de campo, fumaca, arvores distantes, juncos, caminho, cerca
# ===========================================================================
def smoke_plume(cv, x0, y0, s, seed=1, drift=-1.0, n=10, strength=0.8, color=(196, 178, 196), color2=(255, 236, 212)):
    rng = random.Random(seed)
    puffs = []
    for i in range(n):
        t = i / (n - 1.0)
        px = x0 + drift * s * (0.12 + 2.0 * t ** 1.25) + rng.uniform(-0.12, 0.12) * s
        py = y0 - s * (0.10 + 2.5 * t ** 1.02) + rng.uniform(-0.10, 0.10) * s
        r = s * (0.17 + 0.62 * t) * rng.uniform(0.85, 1.15)
        puffs.append((px, py, r, t))
    x_min = int(max(0, min(p[0] - p[2] * 2.0 for p in puffs)))
    x_max = int(min(cv.W, max(p[0] + p[2] * 2.0 for p in puffs)))
    y_min = int(max(0, min(p[1] - p[2] * 2.0 for p in puffs)))
    y_max = int(min(cv.H, max(p[1] + p[2] * 2.0 for p in puffs)))
    if x_max - x_min < 4 or y_max - y_min < 4:
        return
    Wl, Hl = x_max - x_min, y_max - y_min
    XX = (np.arange(x_min, x_max, dtype=np.float32) + 0.5)[None, :]
    YY = (np.arange(y_min, y_max, dtype=np.float32) + 0.5)[:, None]
    a = np.zeros((Hl, Wl), np.float32)
    sh = np.zeros((Hl, Wl), np.float32)
    for (px, py, r, t) in puffs:
        d2 = ((XX - px) / r) ** 2 + ((YY - py) / r) ** 2
        f = np.clip(1.0 - d2 * 0.62, 0.0, 1.0) ** 1.25
        f2 = f * (0.55 + 0.45 * (1 - t))
        a = a + (f2 - a) * np.minimum(1.0, f2 * 1.8) * 0.9
        sh = np.maximum(sh, f * (t ** 0.8))
    n1 = fbm(Wl, Hl, max(2.0, Wl / (s * 0.9)), max(2.0, Hl / (s * 0.9)), 3, np.random.default_rng(seed + 5))
    a = np.clip(a * (0.72 + 0.5 * n1) * strength, 0.0, 0.92)
    col = grad_map(sh, [(0.0, color), (0.55, mixc(color, color2, 0.55)), (1.0, color2)])
    # realce quente no lado do sol
    grad = np.linspace(1.0, 0.0, Wl, dtype=np.float32)[None, :] if drift < 0 else np.linspace(0.0, 1.0, Wl, dtype=np.float32)[None, :]
    col = col + grad[..., None] * np.array((22, 18, 4), np.float32) * 0.6
    sub = cv.rgb[y_min:y_max, x_min:x_max]
    aa = a[..., None]
    sub[:] = sub * (1.0 - aa) + np.clip(col, 0, 255) * aa


def draw_small_trees(cv, items, seed=1, sun_right=True, ss=2):
    """items: [(x_px, y_px, altura_px, kind)] - arvores/arbustos distantes estilizados."""
    if not items:
        return
    sgn = 1.0 if sun_right else -1.0
    rng = random.Random(seed)
    xs = [it[0] for it in items]
    ys = [it[1] for it in items]
    hs = [it[2] for it in items]
    bb = (min(xs) - max(hs) * 0.9, min(ys) - max(hs) * 1.3, max(xs) + max(hs) * 0.9, max(ys) + max(hs) * 0.4)
    L = Layer(cv.W, cv.H, ss=ss, bbox=bb)
    for (x, y, h, kind) in sorted(items, key=lambda it: it[1]):
        if kind == 'bush':
            for k in range(4):
                ox = rng.uniform(-0.5, 0.5) * h
                rr = h * rng.uniform(0.35, 0.52)
                lell(L, x + ox, y - rr * 0.6, rr * 1.25, rr * 0.82, (36, 92, 66))
                lell(L, x + ox + sgn * rr * 0.35, y - rr * 0.82, rr * 0.82, rr * 0.52, (76, 134, 62))
                lell(L, x + ox + sgn * rr * 0.5, y - rr * 0.95, rr * 0.45, rr * 0.28, (140, 170, 70))
            continue
        tw = h * 0.07
        col_t = (92, 62, 46)
        lline(L, [(x, y), (x + h * 0.02 * sgn, y - h * 0.42)], col_t, max(1.0, tw * 2.0))
        # copa: 3 camadas de bolhas
        if kind == 'poplar':
            blobs = [(0.0, -0.35, 0.30, 0.34), (-0.02, -0.55, 0.27, 0.32), (0.02, -0.76, 0.22, 0.28), (0.0, -0.58, 0.20, 0.24)]
        elif kind == 'pine':
            blobs = [(0.0, -0.38, 0.36, 0.20), (0.0, -0.58, 0.28, 0.22), (0.0, -0.78, 0.18, 0.22)]
        else:
            blobs = [(0.0, -0.52, 0.42, 0.30), (-0.24, -0.44, 0.28, 0.22), (0.25, -0.46, 0.27, 0.21), (0.02, -0.74, 0.30, 0.22)]
        for (ox, oy, rx, ry) in blobs:
            lell(L, x + ox * h, y + oy * h + h * 0.03, rx * h * 1.06, ry * h * 1.06, (22, 66, 64))
        for (ox, oy, rx, ry) in blobs:
            lell(L, x + ox * h, y + oy * h, rx * h, ry * h, (40, 100, 62))
        for (ox, oy, rx, ry) in blobs:
            lell(L, x + (ox + sgn * 0.07) * h, y + (oy - 0.045) * h, rx * h * 0.76, ry * h * 0.72, (76, 142, 58))
        for (ox, oy, rx, ry) in blobs:
            lell(L, x + (ox + sgn * 0.15) * h, y + (oy - 0.095) * h, rx * h * 0.44, ry * h * 0.40, (148, 182, 66))
        lell(L, x + sgn * 0.18 * h, y - 0.78 * h, 0.14 * h, 0.11 * h, (216, 208, 96))
        # tronco visivel
        lline(L, [(x, y), (x + h * 0.01 * sgn, y - h * 0.30)], (82, 56, 46), max(1.0, h * 0.075))
        lline(L, [(x + sgn * h * 0.012, y), (x + sgn * h * 0.02, y - h * 0.28)], (176, 126, 84), max(0.8, h * 0.03), alpha=180)
        # sombrinha no chao
        lell(L, x - sgn * h * 0.16, y + h * 0.025, h * 0.32, h * 0.07, (24, 56, 56), alpha=110)
    L.put(cv)


def draw_reeds(cv, x, y, s, seed=1, n=7, sun_right=True):
    rng = random.Random(seed)
    bb = (x - s * 1.2, y - s * 2.6, x + s * 1.2, y + s * 0.3)
    L = Layer(cv.W, cv.H, ss=2, bbox=bb)
    for i in range(int(n * 2.2)):
        bx = x + rng.uniform(-0.7, 0.7) * s
        ln = rng.uniform(0.7, 1.9) * s
        lean = rng.uniform(-0.35, 0.35) * s + (0.12 * s if sun_right else -0.12 * s)
        c0 = rng.choice([(42, 104, 66), (56, 120, 66), (74, 138, 68), (96, 152, 72)])
        pts = [(bx - ln * 0.035, y), (bx + lean * 0.3 - ln * 0.03, y - ln * 0.5), (bx + lean, y - ln), (bx + lean * 0.35 + ln * 0.035, y - ln * 0.5), (bx + ln * 0.05, y)]
        lpoly(L, pts, c0)
        lline(L, [(bx, y), (bx + lean, y - ln)], lighten(c0, 0.32, (226, 226, 130)), max(1.0, ln * 0.022), alpha=150, caps=False)
    for i in range(n):
        bx = x + rng.uniform(-0.55, 0.55) * s
        ln = rng.uniform(1.25, 2.1) * s
        lean = rng.uniform(-0.28, 0.28) * s
        tip = (bx + lean, y - ln)
        lline(L, [(bx, y), (bx + lean * 0.45, y - ln * 0.5), tip], (86, 118, 62), max(1.5, s * 0.04))
        lline(L, [(bx + 0.02 * s, y), (bx + lean * 0.45 + 0.02 * s, y - ln * 0.5), (tip[0] + 0.012 * s, tip[1])], (158, 168, 96), max(1.0, s * 0.018), alpha=170, caps=False)
        # espiga (cattail)
        hx, hy = bx + lean * 0.86, y - ln * 0.86
        ang = math.atan2(lean, ln) + math.pi * 0.5
        ex, ey = hx + math.cos(ang) * 0.23 * s, hy + math.sin(ang) * 0.23 * s
        lline(L, [(hx, hy), (ex, ey)], (112, 68, 44), s * 0.13)
        lline(L, [(hx + (ex - hx) * 0.15 - s * 0.025, hy + (ey - hy) * 0.15), (hx + (ex - hx) * 0.85 - s * 0.025, hy + (ey - hy) * 0.85)], (188, 128, 78), s * 0.035, alpha=190, caps=False)
        lline(L, [(ex, ey), (ex + math.cos(ang) * 0.12 * s, ey + math.sin(ang) * 0.12 * s)], (120, 112, 66), max(1.0, s * 0.035))
    L.put(cv)


def draw_fence(cv, knots, seed=1, sun_right=True):
    """Cerca rustica: knots = [(x_px, y_px, altura_px)] do mais distante ao mais proximo."""
    rng = random.Random(seed)
    sgn = 1.0 if sun_right else -1.0
    xs = [k[0] for k in knots]
    ys = [k[1] for k in knots]
    hs = [k[2] for k in knots]
    bb = (min(xs) - 0.3 * max(hs), min(ys) - 1.15 * max(hs), max(xs) + 0.3 * max(hs), max(ys) + 0.15 * max(hs))
    L = Layer(cv.W, cv.H, ss=2, bbox=bb)
    posts = []
    for i, (x, y, h) in enumerate(knots):
        r = random.Random(seed * 131 + i)
        lell(L, x - sgn * h * 0.16, y + h * 0.02, h * 0.42, h * 0.075, (22, 50, 54), alpha=120)
        pw = h * 0.075
        base_c = mixc((134, 88, 58), (214, 160, 102), clamp(0.5 + 0.5 * r.uniform(-0.6, 0.8) + 0.15 * sgn * r.uniform(-1, 1)))
        lit = lighten(base_c, 0.30, (250, 216, 150))
        dk = shade(base_c, 0.66)
        # poste com topo chanfrado
        pts = [(x - pw, y), (x - pw * 0.94, y - h * 0.86), (x, y - h), (x + pw * 0.94, y - h * 0.86), (x + pw, y)]
        lpoly(L, pts, base_c)
        lpoly(L, [(x - pw, y), (x - pw * 0.94, y - h * 0.86), (x - pw * 0.30, y - h * 0.93), (x - pw * 0.32, y)], lit)
        lpoly(L, [(x + pw * 0.30, y), (x + pw * 0.30, y - h * 0.93), (x + pw * 0.94, y - h * 0.86), (x + pw, y)], dk)
        # topo iluminado
        lpoly(L, [(x - pw * 0.94, y - h * 0.86), (x, y - h), (x + pw * 0.94, y - h * 0.86), (x, y - h * 0.80)], lighten(base_c, 0.45, (255, 232, 176)))
        for k in range(3):
            gx = x + r.uniform(-0.5, 0.5) * pw
            lline(L, [(gx, y - h * 0.06), (gx + r.uniform(-0.1, 0.1) * pw, y - h * r.uniform(0.5, 0.8))], shade(base_c, 0.7), max(0.8, pw * 0.12), alpha=150, caps=False)
        lell(L, x - pw * 1.1, y, pw * 1.25, pw * 0.45, (92, 146, 68))
        lell(L, x + pw * 0.8, y, pw * 1.0, pw * 0.4, (60, 112, 62))
        posts.append((x, y, h))
    # travessas
    for i in range(len(posts) - 1):
        (xa, ya, ha) = posts[i]
        (xb, yb, hb) = posts[i + 1]
        for frac in (0.72, 0.38):
            pa = (xa, ya - ha * frac)
            pb = (xb, yb - hb * frac)
            sag = (0.02 if frac > 0.5 else -0.015) * (ha + hb) * 0.5
            mid = ((pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5 + sag)
            pts = bez2(pa, mid, pb, 12)
            w = (ha + hb) * 0.5 * 0.055
            # faixa principal
            lline(L, pts, (150, 100, 64), w * 1.15, caps=False)
            lline(L, [(x + sgn * 0.0, y - w * 0.30) for x, y in pts], (222, 172, 112), w * 0.42, alpha=210, caps=False)
            lline(L, [(x, y + w * 0.32) for x, y in pts], (90, 58, 50), w * 0.36, alpha=200, caps=False)
    L.put(cv)


def draw_path(cv, knots, seed=1, sun_right=True, base_dirt=(162, 122, 82), cobble=True, ss=2):
    """Caminho sinuoso de terra e pedras: knots = [(x_px, y_px, meia_largura_px)] (topo->base)."""
    rng = random.Random(seed)
    sgn = 1.0 if sun_right else -1.0
    ky = np.array([k[1] for k in knots], np.float32)
    kx = np.array([k[0] for k in knots], np.float32)
    kh = np.array([k[2] for k in knots], np.float32)
    y_top, y_bot = float(ky[0]), float(ky[-1])
    bb = (float(kx.min() - kh.max() * 1.35), y_top - kh[0] * 0.8, float(kx.max() + kh.max() * 1.35), min(cv.H + 10, y_bot + kh[-1] * 0.6 + 8))
    L = Layer(cv.W, cv.H, ss=ss, bbox=bb)
    ys_s = np.linspace(y_top, y_bot, 64)
    xs_s = np.interp(ys_s, ky, kx)
    hs_s = np.interp(ys_s, ky, kh)
    left = [(xs_s[i] - hs_s[i], ys_s[i]) for i in range(len(ys_s))]
    right = [(xs_s[i] + hs_s[i], ys_s[i]) for i in range(len(ys_s))]
    # borda de terra escura + leito
    lpoly(L, [(x - sgn * 0.0 + (dx), y) for (x, y), dx in zip(left, [0] * len(left))] + right[::-1], shade(base_dirt, 0.62))
    li = [(xs_s[i] - hs_s[i] * 0.88, ys_s[i]) for i in range(len(ys_s))]
    ri = [(xs_s[i] + hs_s[i] * 0.88, ys_s[i]) for i in range(len(ys_s))]
    lpoly(L, li + ri[::-1], base_dirt)
    # faixa central mais clara (luz)
    li2 = [(xs_s[i] - hs_s[i] * 0.46 + hs_s[i] * 0.10 * sgn, ys_s[i]) for i in range(len(ys_s))]
    ri2 = [(xs_s[i] + hs_s[i] * 0.22 + hs_s[i] * 0.10 * sgn, ys_s[i]) for i in range(len(ys_s))]
    lpoly(L, li2 + ri2[::-1], lighten(base_dirt, 0.26, (224, 190, 136)), 190)
    # textura de terra: manchinhas e pedriscos
    for k in range(int(40 + (y_bot - y_top) * 0.22)):
        yy = rng.uniform(y_top, y_bot)
        hw = float(np.interp(yy, ky, kh))
        xx = float(np.interp(yy, ky, kx)) + rng.uniform(-0.82, 0.82) * hw
        rr = max(0.8, hw * rng.uniform(0.03, 0.09))
        lell(L, xx, yy, rr * rng.uniform(1.2, 2.2), rr * rng.uniform(0.5, 0.9),
             rng.choice([shade(base_dirt, 0.72), lighten(base_dirt, 0.25, (230, 200, 150)), (196, 166, 132)]), alpha=150, rot=rng.uniform(-0.3, 0.3))
    if cobble:
        yy = y_top + max(1.5, float(kh[0]) * 0.5)
        row = 0
        while yy < y_bot + 2:
            xc = float(np.interp(yy, ky, kx))
            hw = float(np.interp(yy, ky, kh))
            sh_h = max(1.4, hw * 0.50)      # altura da pedra
            sh_w = sh_h * 1.45               # largura aprox.
            n_across = max(1, int(round((2 * hw * 0.80) / sh_w)))
            usable = hw * 1.62
            step = usable / n_across
            off = rng.uniform(-0.5, 0.5) * step if row % 2 == 0 else 0.0
            for k in range(-1, n_across + 1):
                sx = xc - usable * 0.5 + (k + 0.5) * step + off + rng.uniform(-0.16, 0.16) * step
                sy = yy + rng.uniform(-0.12, 0.12) * sh_h
                rx = sh_w * 0.43 * rng.uniform(0.82, 1.12)
                ry = sh_h * 0.46 * rng.uniform(0.82, 1.1)
                if abs(sx - xc) > hw * 0.80:
                    continue
                # sombra da pedra (lado oposto ao sol)
                lell(L, sx - sgn * rx * 0.16, sy + ry * 0.42, rx * 1.04, ry * 0.95, (58, 44, 48), alpha=150, n=12)
                tone = rng.choice([(206, 188, 160), (190, 168, 138), (214, 196, 164), (176, 158, 140), (200, 176, 146), (218, 202, 172)])
                lf = clamp(sgn * rng.uniform(-0.4, 1.0))
                c_main = mixc(tone, (255, 240, 208), 0.25 * lf)
                c_main = mixc(c_main, (120, 104, 126), 0.22 * (1 - lf))
                pts = ellipse_pts(sx, sy, rx, ry, rot=rng.uniform(-0.08, 0.08), n=10, jitter=0.10, rng=rng)
                lpoly(L, pts, c_main)
                # topo iluminado
                lell(L, sx + sgn * rx * 0.14, sy - ry * 0.26, rx * 0.68, ry * 0.48, lighten(c_main, 0.36, (255, 244, 216)), alpha=220, n=10, rot=rng.uniform(-0.08, 0.08))
                # base sombreada
                lell(L, sx - sgn * rx * 0.12, sy + ry * 0.50, rx * 0.70, ry * 0.32, shade(c_main, 0.62), alpha=170, n=10)
                if sh_h > 6 and rng.random() < 0.45:
                    # musgo/grama na junta
                    mx = sx + rng.choice([-1, 1]) * rx * 0.95
                    lell(L, mx, sy + ry * 0.1, rx * 0.24, ry * 0.34, rng.choice([(86, 142, 66), (64, 120, 62)]), alpha=220)
            yy += sh_h * 0.98
            row += 1
    # tufos de grama nas bordas
    for side, arr in ((-1, left), (1, right)):
        n_t = max(4, int((y_bot - y_top) / 26))
        for k in range(n_t):
            yy = rng.uniform(y_top, y_bot)
            xx = float(np.interp(yy, ky, kx)) + side * float(np.interp(yy, ky, kh)) * rng.uniform(0.78, 0.94)
            s_ = max(3.0, float(np.interp(yy, ky, kh)) * rng.uniform(0.45, 0.75))
            grass_tuft(L, xx, yy + 1.0, s_, rng, n=5, lean=side * 0.25)
    L.put(cv)


# ===========================================================================
# Casinha de campo
# ===========================================================================
def draw_cottage(cv, cx, base_y, H, sun_right=True, seed=1, shadow=True, smoke=True, smoke_drift=-1.0, smoke_strength=0.85):
    rng = random.Random(seed)
    sgn = 1.0 if sun_right else -1.0
    if shadow:
        cv.blob(cx - sgn * 0.24 * H, base_y + 0.03 * H, 0.74 * H, 0.10 * H, (0, 0, 0), 0.60, 1.7, 'mul', tint=(0.38, 0.49, 0.62))
        cv.blob(cx, base_y + 0.014 * H, 0.52 * H, 0.055 * H, (0, 0, 0), 0.46, 1.6, 'mul', tint=(0.32, 0.43, 0.55))
    bb = (cx - 0.74 * H, base_y - 1.32 * H, cx + 0.74 * H, base_y + 0.07 * H)
    L = Layer(cv.W, cv.H, ss=2, bbox=bb)
    ww = 0.43 * H
    wall_top = base_y - 0.54 * H
    eave_y = base_y - 0.47 * H
    ridge_y = base_y - 1.0 * H
    ex = ww + 0.115 * H

    def lf_at(x_):
        return clamp(sgn * (x_ - cx) / ww, -1.0, 1.0)

    # ---- parede com gradiente de luz ----
    nst = 20
    for i in range(nst):
        u0, u1 = -1 + 2.0 * i / nst, -1 + 2.0 * (i + 1) / nst
        xa, xb = cx + u0 * ww, cx + u1 * ww + 0.5
        lf = lf_at((xa + xb) * 0.5)
        if lf >= 0:
            c = mixc((238, 214, 176), (255, 238, 198), lf * 0.9)
        else:
            c = mixc((238, 214, 176), (162, 136, 162), (-lf) * 0.70)
        lpoly(L, [(xa, wall_top), (xb, wall_top), (xb, base_y), (xa, base_y)], c)
    # reboco: manchas sutis
    for k in range(16):
        px = rng.uniform(cx - ww * 0.9, cx + ww * 0.9)
        py = rng.uniform(wall_top + 0.04 * H, base_y - 0.12 * H)
        lell(L, px, py, rng.uniform(0.02, 0.05) * H, rng.uniform(0.012, 0.03) * H, (196, 164, 142), alpha=55)
    # sombra do beiral na parede
    lpoly(L, [(cx - ww, eave_y - 0.02 * H), (cx + ww, eave_y - 0.02 * H), (cx + ww, eave_y + 0.065 * H), (cx - ww, eave_y + 0.065 * H)], (56, 38, 68), 95)
    # rodape de pedra
    n_b = 6
    for i in range(n_b):
        xa = cx - ww + 2 * ww * i / n_b
        xb = cx - ww + 2 * ww * (i + 1) / n_b
        lf = lf_at((xa + xb) * 0.5)
        c = mixc((196, 180, 158), (246, 226, 192), max(lf, 0) * 0.8)
        c = mixc(c, (126, 112, 136), max(-lf, 0) * 0.55)
        c = shade(c, rng.uniform(0.9, 1.06))
        lround(L, xa + 0.006 * H, base_y - 0.115 * H + rng.uniform(-0.008, 0.008) * H, xb - 0.006 * H, base_y + 0.004 * H, 0.018 * H, c)
        lround(L, xa + 0.014 * H, base_y - 0.108 * H, xb - 0.014 * H, base_y - 0.092 * H, 0.008 * H, lighten(c, 0.30), 200)
    # vigas de madeira (enxaimel)
    beam = (110, 72, 52)
    def _beam(p0, p1, w):
        mid_x = (p0[0] + p1[0]) * 0.5
        m = 1.0 if lf_at(mid_x) > 0 else -1.0
        c = mixc(beam, (196, 138, 88), 0.45 * max(lf_at(mid_x), 0)) if lf_at(mid_x) > 0 else mixc(beam, (74, 58, 86), 0.45)
        draw_wood_bar(L, p0, p1, w, c, lit=lighten(c, 0.36, (250, 210, 150)), dark=shade(c, 0.66), rng=rng)
    _beam((cx - ww + 0.022 * H, wall_top), (cx - ww + 0.022 * H, base_y - 0.11 * H), 0.055 * H)
    _beam((cx + ww - 0.022 * H, wall_top), (cx + ww - 0.022 * H, base_y - 0.11 * H), 0.055 * H)
    _beam((cx - ww, wall_top + 0.03 * H), (cx + ww, wall_top + 0.03 * H), 0.048 * H)
    _beam((cx - ww * 0.34, wall_top + 0.03 * H), (cx - ww * 0.34, base_y - 0.11 * H), 0.038 * H)
    _beam((cx + ww * 0.06, wall_top + 0.03 * H), (cx + ww * 0.06, base_y - 0.11 * H), 0.038 * H)
    _beam((cx - ww + 0.03 * H, base_y - 0.11 * H), (cx - ww * 0.34, wall_top + 0.04 * H), 0.034 * H)
    _beam((cx + ww - 0.03 * H, base_y - 0.11 * H), (cx + ww * 0.06, wall_top + 0.04 * H), 0.034 * H)

    # ---- telhado de colmo ----
    left_c = bez3((cx - ex, eave_y), (cx - ex * 0.92, eave_y - 0.22 * H), (cx - 0.26 * H, ridge_y + 0.12 * H), (cx - 0.055 * H, ridge_y + 0.028 * H), 14)
    ridge_pts = [(cx - 0.055 * H + 0.11 * H * i / 6.0, ridge_y + 0.028 * H - 0.035 * H * math.sin(math.pi * i / 6.0)) for i in range(1, 6)]
    right_c = bez3((cx + 0.055 * H, ridge_y + 0.028 * H), (cx + 0.26 * H, ridge_y + 0.12 * H), (cx + ex * 0.92, eave_y - 0.22 * H), (cx + ex, eave_y), 14)
    eave_b = [(cx + ex * 0.94, eave_y + 0.040 * H), (cx + ex * 0.45, eave_y + 0.062 * H), (cx, eave_y + 0.050 * H),
              (cx - ex * 0.45, eave_y + 0.062 * H), (cx - ex * 0.94, eave_y + 0.040 * H)]
    roof_poly = left_c + ridge_pts + right_c + eave_b
    c_sh = (132, 96, 108)
    c_mid = (200, 146, 96)
    c_lit = (250, 196, 112)
    c_hi = (255, 226, 152)
    # metade sombria
    lpoly(L, roof_poly, c_mid)
    # lado do sol (inteiro) e lado sombrio recortado por faixas
    for i in range(14):
        u0, u1 = i / 14.0, (i + 1) / 14.0
        xa = cx - ex + 2 * ex * u0
        xb = cx - ex + 2 * ex * u1 + 0.5
        uc = (u0 + u1) - 1.0     # -1..1
        lf = uc * sgn
        if lf >= 0:
            c = mixc(c_mid, c_lit, min(1.0, lf * 1.25))
            if lf > 0.55:
                c = mixc(c, c_hi, (lf - 0.55) * 0.9)
        else:
            c = mixc(c_mid, c_sh, min(1.0, (-lf) * 1.15))
        lpoly(L, [(xa, ridge_y - 0.03 * H), (xb, ridge_y - 0.03 * H), (xb, eave_y + 0.075 * H), (xa, eave_y + 0.075 * H)], c, 215)
    # textura de colmo: milhares de fiapos
    mimg = Image.new('L', (L.w, L.h), 0)
    ImageDraw.Draw(mimg).polygon(L.q(roof_poly), fill=255)

    def inside(x_, y_):
        px_, py_ = L.p(x_, y_)
        ix, iy = int(px_), int(py_)
        if 0 <= ix < L.w and 0 <= iy < L.h:
            return mimg.getpixel((ix, iy)) > 0
        return False

    for k in range(340):
        x_ = rng.uniform(cx - ex, cx + ex)
        y_ = rng.uniform(ridge_y - 0.02 * H, eave_y + 0.07 * H)
        if not inside(x_, y_):
            continue
        lf = lf_at(x_)
        uc = clamp((x_ - cx) / ex, -1, 1) * sgn
        # direcao da palha: descendo a encosta
        dirx = (1.0 if uc > 0 else -1.0) * (0.45 + 0.55 * abs(uc))
        ln = rng.uniform(0.045, 0.10) * H
        bend = rng.uniform(-0.02, 0.02) * H
        p0 = (x_, y_)
        p1 = (x_ + dirx * ln * 0.5 + bend, y_ + ln * 0.5)
        p2 = (x_ + dirx * ln * 0.8 + bend * 0.3, y_ + ln)
        lit_side = (uc >= 0) if sgn > 0 else (uc <= 0)
        if rng.random() < 0.5:
            cc = (255, 226, 150) if lit_side else (176, 138, 140)
            al = 150
        else:
            cc = (156, 104, 76) if lit_side else (88, 64, 92)
            al = 150
        lline(L, [p0, p1, p2], cc, rng.uniform(0.006, 0.012) * H, alpha=al, caps=False)
    # brilho na cumeeira e na aba
    ridge_line = [(cx - 0.09 * H, ridge_y + 0.045 * H), (cx, ridge_y - 0.004 * H), (cx + 0.09 * H, ridge_y + 0.045 * H)]
    rl = bez3((cx - 0.095 * H, ridge_y + 0.045 * H), (cx - 0.03 * H, ridge_y - 0.012 * H), (cx + 0.03 * H, ridge_y - 0.012 * H), (cx + 0.095 * H, ridge_y + 0.045 * H), 14)
    lline(L, rl, (166, 110, 70), 0.058 * H)
    lline(L, [(x, y - 0.008 * H) for x, y in rl], (255, 214, 130), 0.030 * H, alpha=210, caps=False)
    lline(L, [(x, y + 0.014 * H) for x, y in rl], (112, 74, 72), 0.014 * H, alpha=200, caps=False)
    for k in range(12):
        t = k / 11.0
        bx = cx - 0.085 * H + 0.17 * H * t
        by = ridge_y + 0.012 * H + 0.03 * H * abs(2 * t - 1)
        lline(L, [(bx - 0.012 * H, by + 0.014 * H), (bx + 0.012 * H, by - 0.018 * H)], (250, 204, 122) if (bx - cx) * sgn > 0 else (136, 104, 116), 0.010 * H, alpha=200, caps=False)
    # aba do colmo: borda grossa e irregular
    lpoly(L, eave_b + [(cx - ex, eave_y + 0.012 * H), (cx + ex, eave_y + 0.012 * H)], (120, 82, 70))
    n_sc = 22
    for k in range(n_sc):
        t = (k + 0.5) / n_sc
        sx_ = cx - ex * 0.94 + 2 * ex * 0.94 * t
        sy_ = eave_y + 0.050 * H + 0.012 * H * math.sin(math.pi * t)
        uc = (sx_ - cx) / ex
        c = (226, 170, 100) if uc * sgn > 0 else (128, 94, 104)
        lell(L, sx_, sy_ + 0.01 * H, ex * 0.055, 0.026 * H, c)
    # pontas da cumeeira (feixes amarrados)
    for sxx in (-1, 1):
        bx = cx + sxx * 0.095 * H
        by = ridge_y + 0.04 * H
        lline(L, [(bx, by), (bx + sxx * 0.035 * H, by - 0.055 * H)], (150, 100, 66), 0.026 * H)
        lline(L, [(bx, by), (bx + sxx * 0.045 * H, by + 0.01 * H)], (150, 100, 66), 0.022 * H)
        lline(L, [(bx - sxx * 0.008 * H, by - 0.02 * H), (bx + sxx * 0.02 * H, by - 0.03 * H)], (240, 190, 110), 0.012 * H)

    # ---- chamine de pedra ----
    ch_x = cx - sgn * 0.255 * H
    ch_top = base_y - 1.115 * H
    ch_bot = base_y - 0.80 * H
    ch_hw = 0.052 * H
    for i in range(4):
        ya = ch_top + (ch_bot - ch_top) * i / 4.0
        yb = ch_top + (ch_bot - ch_top) * (i + 1) / 4.0
        c = mixc((176, 148, 140), (232, 206, 172), 0.35 if (sgn > 0) else 0.22)
        c = shade(c, rng.uniform(0.88, 1.05))
        lround(L, ch_x - ch_hw + 0.004 * H, ya + 0.005 * H, ch_x + ch_hw - 0.004 * H, yb - 0.005 * H, 0.012 * H, c)
        lround(L, ch_x - ch_hw + 0.010 * H, ya + 0.010 * H, ch_x + ch_hw - 0.022 * H, ya + 0.026 * H, 0.006 * H, lighten(c, 0.3), 190)
        lround(L, ch_x + sgn * 0.020 * H, ya + 0.008 * H, ch_x + ch_hw - 0.006 * H, yb - 0.008 * H, 0.006 * H, shade(c, 0.72), 170)
    lround(L, ch_x - ch_hw - 0.018 * H, ch_top - 0.032 * H, ch_x + ch_hw + 0.018 * H, ch_top + 0.012 * H, 0.012 * H, (158, 132, 130))
    lround(L, ch_x - ch_hw - 0.014 * H, ch_top - 0.030 * H, ch_x + ch_hw + 0.014 * H, ch_top - 0.012 * H, 0.008 * H, (246, 224, 186))
    lround(L, ch_x - ch_hw * 0.55, ch_top - 0.030 * H, ch_x + ch_hw * 0.55, ch_top - 0.014 * H, 0.006 * H, (54, 38, 50))
    # musgo na chamine
    lell(L, ch_x - ch_hw * 0.6, ch_top + 0.03 * H, ch_hw * 0.6, ch_hw * 0.32, (104, 154, 72))

    # ---- trapeira (dormer) ----
    dm_x = cx + sgn * 0.085 * H
    dm_y = base_y - 0.700 * H
    dm_w = 0.085 * H
    dm_h = 0.085 * H
    lpoly(L, [(dm_x - dm_w, dm_y + dm_h), (dm_x - dm_w * 0.82, dm_y), (dm_x + dm_w * 0.82, dm_y), (dm_x + dm_w, dm_y + dm_h)], (236, 208, 168) if sgn > 0 else (206, 178, 160))
    lpoly(L, [(dm_x - dm_w * 0.6, dm_y + dm_h), (dm_x - dm_w * 0.6, dm_y + 0.01 * H), (dm_x + dm_w * 0.2, dm_y + 0.01 * H), (dm_x + dm_w * 0.2, dm_y + dm_h)], (255, 232, 190), 170)
    # janelinha arqueada acesa
    lell(L, dm_x, dm_y + 0.036 * H, dm_w * 0.44, dm_w * 0.40, (250, 190, 80))
    lround(L, dm_x - dm_w * 0.44, dm_y + 0.036 * H, dm_x + dm_w * 0.44, dm_y + dm_h - 0.012 * H, 0.006 * H, (250, 190, 80))
    lell(L, dm_x - dm_w * 0.08, dm_y + 0.028 * H, dm_w * 0.24, dm_w * 0.20, (255, 236, 160))
    lround(L, dm_x - 0.007 * H, dm_y - 0.004 * H, dm_x + 0.007 * H, dm_y + dm_h - 0.012 * H, 0.003 * H, (84, 52, 36))
    lround(L, dm_x - dm_w * 0.44, dm_y + 0.034 * H, dm_x + dm_w * 0.44, dm_y + 0.046 * H, 0.003 * H, (84, 52, 36))
    # telhadinho da trapeira
    dr = [(dm_x - dm_w * 1.25, dm_y + 0.028 * H), (dm_x, dm_y - 0.085 * H), (dm_x + dm_w * 1.25, dm_y + 0.028 * H), (dm_x + dm_w * 1.05, dm_y + 0.045 * H), (dm_x - dm_w * 1.05, dm_y + 0.045 * H)]
    lpoly(L, dr, (214, 160, 96) if sgn > 0 else (156, 114, 108))
    lpoly(L, [(dm_x, dm_y - 0.085 * H), (dm_x + dm_w * 1.25, dm_y + 0.028 * H), (dm_x + dm_w * 1.05, dm_y + 0.045 * H), (dm_x, dm_y - 0.05 * H)], (252, 202, 120) if sgn > 0 else (132, 98, 116))
    for k in range(9):
        t = (k + 0.5) / 9.0
        lline(L, [(dm_x - dm_w * 1.15 + 2.3 * dm_w * t, dm_y + 0.03 * H), (dm_x - dm_w * 0.85 + 1.7 * dm_w * t, dm_y - 0.03 * H)], shade((214, 160, 96), 0.72), 0.008 * H, alpha=150, caps=False)
    lline(L, [(dm_x - dm_w * 1.25, dm_y + 0.03 * H), (dm_x, dm_y - 0.085 * H), (dm_x + dm_w * 1.25, dm_y + 0.03 * H)], (255, 220, 140), 0.012 * H, alpha=200, caps=False)

    # ---- janelas com janelas de madeira e floreiras ----
    win_centers = []
    def _cwin(wx, wy, wwin, hwin, shutters=True, flowerbox=True):
        # moldura de madeira
        lround(L, wx - wwin * 0.5 - 0.022 * H, wy - hwin * 0.5 - 0.022 * H, wx + wwin * 0.5 + 0.022 * H, wy + hwin * 0.5 + 0.030 * H, 0.014 * H, (112, 72, 50))
        lround(L, wx - wwin * 0.5 - 0.016 * H, wy - hwin * 0.5 - 0.016 * H, wx + wwin * 0.5 + 0.016 * H, wy - hwin * 0.5 + 0.004 * H, 0.006 * H, (212, 158, 98))
        # vidro aceso
        lround(L, wx - wwin * 0.5, wy - hwin * 0.5, wx + wwin * 0.5, wy + hwin * 0.5, 0.012 * H, (238, 148, 48))
        lround(L, wx - wwin * 0.38, wy - hwin * 0.36, wx + wwin * 0.28, wy + hwin * 0.36, 0.010 * H, (255, 198, 86))
        lround(L, wx - wwin * 0.22, wy - hwin * 0.20, wx + wwin * 0.10, wy + hwin * 0.22, 0.008 * H, (255, 236, 160))
        # caixilhos
        lround(L, wx - 0.008 * H, wy - hwin * 0.5, wx + 0.008 * H, wy + hwin * 0.5, 0.003 * H, (92, 56, 38))
        lround(L, wx - wwin * 0.5, wy - 0.008 * H, wx + wwin * 0.5, wy + 0.008 * H, 0.003 * H, (92, 56, 38))
        lline(L, [(wx - wwin * 0.5 + 0.008 * H, wy - 0.008 * H), (wx + wwin * 0.5 - 0.008 * H, wy - 0.008 * H)], (206, 148, 92), 0.004 * H, alpha=180, caps=False)
        if shutters:
            for sdx in (-1, 1):
                sx0 = wx + sdx * (wwin * 0.5 + 0.024 * H)
                sx1 = sx0 + sdx * 0.066 * H
                xa, xb = min(sx0, sx1), max(sx0, sx1)
                sc = (92, 134, 122) if sgn > 0 else (74, 104, 110)
                if sdx * sgn < 0:
                    sc = shade(sc, 0.74)
                lround(L, xa, wy - hwin * 0.5 - 0.012 * H, xb, wy + hwin * 0.5 + 0.012 * H, 0.010 * H, sc)
                for k in range(5):
                    ly = wy - hwin * 0.5 + hwin * (k + 0.5) / 5.0
                    lline(L, [(xa + 0.008 * H, ly), (xb - 0.008 * H, ly)], shade(sc, 0.68), 0.007 * H, alpha=190, caps=False)
                    lline(L, [(xa + 0.008 * H, ly - 0.007 * H), (xb - 0.008 * H, ly - 0.007 * H)], lighten(sc, 0.3), 0.004 * H, alpha=160, caps=False)
        # peitoril
        lround(L, wx - wwin * 0.5 - 0.036 * H, wy + hwin * 0.5 + 0.020 * H, wx + wwin * 0.5 + 0.036 * H, wy + hwin * 0.5 + 0.044 * H, 0.008 * H, (132, 88, 58))
        lround(L, wx - wwin * 0.5 - 0.032 * H, wy + hwin * 0.5 + 0.020 * H, wx + wwin * 0.5 + 0.032 * H, wy + hwin * 0.5 + 0.030 * H, 0.004 * H, (232, 188, 126))
        if flowerbox:
            fb_y = wy + hwin * 0.5 + 0.044 * H
            lround(L, wx - wwin * 0.52, fb_y, wx + wwin * 0.52, fb_y + 0.050 * H, 0.008 * H, (122, 76, 50))
            lround(L, wx - wwin * 0.50, fb_y, wx + wwin * 0.50, fb_y + 0.012 * H, 0.004 * H, (188, 132, 84))
            for k in range(8):
                fx = wx - wwin * 0.44 + wwin * 0.88 * k / 7.0
                lell(L, fx, fb_y - 0.010 * H, 0.018 * H, 0.016 * H, (54, 122, 62) if k % 2 else (84, 148, 70))
                cc = [(255, 200, 84), (255, 132, 150), (255, 244, 224), (214, 160, 250), (255, 160, 96)][k % 5]
                for j in range(5):
                    a_ = j * TAU / 5 + k
                    lell(L, fx + math.cos(a_) * 0.010 * H, fb_y - 0.022 * H + math.sin(a_) * 0.009 * H, 0.0075 * H, 0.006 * H, cc)
                lell(L, fx, fb_y - 0.022 * H, 0.006 * H, 0.006 * H, (236, 160, 48))
        win_centers.append((wx, wy))

    _cwin(cx + sgn * 0.225 * H, base_y - 0.335 * H, 0.105 * H, 0.125 * H, shutters=True, flowerbox=True)
    _cwin(cx - sgn * 0.255 * H, base_y - 0.335 * H, 0.095 * H, 0.115 * H, shutters=True, flowerbox=True)

    # ---- porta ----
    dx_ = cx - sgn * 0.015 * H
    dw = 0.068 * H
    dh = 0.215 * H
    dtop = base_y - dh
    # arco de pedra
    for k in range(5):
        a_ = math.pi + (k + 0.5) * math.pi / 5.0
        for rr0, rr1, cc in [(dw + 0.006 * H, dw + 0.034 * H, (240, 216, 174) if math.cos(a_) * sgn > 0 else (188, 160, 150))]:
            p_ = [(dx_ + rr0 * math.cos(a_ - 0.20), dtop + dw + rr0 * math.sin(a_ - 0.20)),
                  (dx_ + rr1 * math.cos(a_ - 0.16), dtop + dw + rr1 * math.sin(a_ - 0.16)),
                  (dx_ + rr1 * math.cos(a_ + 0.16), dtop + dw + rr1 * math.sin(a_ + 0.16)),
                  (dx_ + rr0 * math.cos(a_ + 0.20), dtop + dw + rr0 * math.sin(a_ + 0.20))]
            lpoly(L, p_, cc)
    lround(L, dx_ - dw, dtop + dw * 0.5, dx_ + dw, base_y, 0.012 * H, (46, 32, 40))
    # folha da porta em arco
    for k in range(3):
        xa = dx_ - dw + 0.008 * H + (2 * dw - 0.016 * H) * k / 3.0
        xb = dx_ - dw + 0.008 * H + (2 * dw - 0.016 * H) * (k + 1) / 3.0 - 0.004 * H
        cc = mixc([(150, 96, 58), (176, 116, 66), (160, 102, 60)][k], (238, 190, 122), 0.2 if sgn > 0 else 0.0)
        lround(L, xa, dtop + 0.03 * H, xb, base_y - 0.006 * H, 0.006 * H, cc)
    # topo arredondado da porta (fatias do semicirculo)
    rad_d = dw - 0.009 * H
    yc_d = dtop + dw
    for k in range(9):
        yy0 = yc_d - rad_d * (k + 1) / 9.0
        yy1 = yc_d - rad_d * k / 9.0
        half = math.sqrt(max(0.0, rad_d * rad_d - (yy0 - yc_d) ** 2))
        cc = mixc([(150, 96, 58), (176, 116, 66), (160, 102, 60)][k % 2], (238, 190, 122), 0.2 if sgn > 0 else 0.05)
        lpoly(L, [(dx_ - half, yy0), (dx_ + half, yy0), (dx_ + half + 0.5, yy1 + 0.6), (dx_ - half - 0.5, yy1 + 0.6)], cc)
    # janelinha redonda na porta
    lell(L, dx_, dtop + 0.062 * H, dw * 0.44, dw * 0.44, (84, 54, 40))
    lell(L, dx_, dtop + 0.062 * H, dw * 0.34, dw * 0.34, (255, 208, 98))
    lell(L, dx_ - dw * 0.06, dtop + 0.054 * H, dw * 0.16, dw * 0.16, (255, 240, 170))
    lline(L, [(dx_ - dw * 0.34, dtop + 0.062 * H), (dx_ + dw * 0.34, dtop + 0.062 * H)], (84, 54, 40), 0.008 * H)
    lline(L, [(dx_, dtop + 0.062 * H - dw * 0.34), (dx_, dtop + 0.062 * H + dw * 0.34)], (84, 54, 40), 0.008 * H)
    # ferragens, macaneta e degraus
    for hy in (dtop + 0.135 * H, base_y - 0.040 * H):
        lround(L, dx_ - dw + 0.014 * H, hy - 0.008 * H, dx_ + dw - 0.014 * H, hy + 0.008 * H, 0.006 * H, (54, 46, 58))
        for k in range(3):
            lell(L, dx_ - dw + 0.034 * H + k * 0.034 * H, hy, 0.005 * H, 0.005 * H, (168, 152, 152))
    lell(L, dx_ + sgn * dw * 0.55, base_y - 0.095 * H, 0.014 * H, 0.014 * H, (56, 46, 56))
    lell(L, dx_ + sgn * dw * 0.55, base_y - 0.095 * H, 0.009 * H, 0.009 * H, (244, 184, 80))
    lround(L, dx_ - dw - 0.035 * H, base_y - 0.032 * H, dx_ + dw + 0.035 * H, base_y + 0.008 * H, 0.012 * H, (178, 160, 140))
    lround(L, dx_ - dw - 0.030 * H, base_y - 0.032 * H, dx_ + dw + 0.030 * H, base_y - 0.018 * H, 0.007 * H, (238, 218, 180))

    # ---- hera na parede e arbustos na base ----
    for k in range(52):
        t = rng.random()
        vx = cx - sgn * ww * rng.uniform(0.55, 0.94) + math.sin(t * 5.0) * 0.05 * H
        vy = base_y - 0.11 * H - t * 0.36 * H
        ls_ = 0.022 * H * rng.uniform(0.7, 1.2)
        cc = oak_col(0.34 + 0.36 * (1 - t) + rng.uniform(-0.15, 0.15))
        for j in range(3):
            a_ = rng.uniform(0, TAU)
            lell(L, vx + math.cos(a_) * ls_ * 0.36 + rng.uniform(-0.03, 0.03) * H, vy + math.sin(a_) * ls_ * 0.3, ls_ * 0.62, ls_ * 0.46, cc, rot=a_)
        lell(L, vx - ls_ * 0.12, vy - ls_ * 0.14, ls_ * 0.26, ls_ * 0.18, lighten(cc, 0.34, (236, 232, 130)), rot=rng.uniform(0, 3))
    # arbustos
    for (bx, by, bs, n_) in [(cx - ww - 0.04 * H, base_y + 0.01 * H, 0.11 * H, 16), (cx + ww + 0.03 * H, base_y + 0.012 * H, 0.10 * H, 14), (cx + sgn * ww * 0.68, base_y - 0.02 * H, 0.075 * H, 10)]:
        for k in range(9):
            ox = rng.uniform(-0.7, 0.7) * bs
            oy = -abs(rng.uniform(0.0, 0.55)) * bs
            rr = bs * rng.uniform(0.34, 0.52)
            lell(L, bx + ox, by + oy, rr * 1.2, rr * 0.88, (34, 96, 64))
        for k in range(16):
            ox = rng.uniform(-0.75, 0.75) * bs
            oy = -rng.uniform(0.05, 0.62) * bs
            rr = bs * rng.uniform(0.22, 0.36)
            cc = oak_col(0.36 + 0.25 * sgn * ox / bs + 0.25 * (-oy / bs) + rng.uniform(-0.14, 0.14))
            lell(L, bx + ox + sgn * 0.05 * bs, by + oy - 0.04 * bs, rr * 1.15, rr * 0.8, cc, rot=rng.uniform(-0.4, 0.4))
            lell(L, bx + ox + sgn * bs * 0.12, by + oy - 0.08 * bs, rr * 0.5, rr * 0.34, lighten(cc, 0.34, (232, 232, 124)), rot=rng.uniform(-0.4, 0.4))
        for k in range(n_):
            fx = bx + rng.uniform(-0.7, 0.7) * bs
            fy = by - rng.uniform(0.10, 0.68) * bs
            cc = rng.choice([(255, 244, 224), (255, 190, 206), (255, 220, 124), (246, 170, 96)])
            for j in range(5):
                a_ = j * TAU / 5
                lell(L, fx + math.cos(a_) * bs * 0.085, fy + math.sin(a_) * bs * 0.085, bs * 0.065, bs * 0.052, cc, rot=a_)
            lell(L, fx, fy, bs * 0.045, bs * 0.045, (244, 176, 60))
    L.put(cv)
    for (wx, wy) in win_centers + [(dm_x, dm_y + 0.045 * H)]:
        cv.glow(wx, wy, 0.22 * H, 0.22 * H, (255, 178, 84), 0.36, 2.2)
        cv.glow(wx, wy, 0.09 * H, 0.09 * H, (255, 208, 116), 0.34, 2.0)
    cv.glow(dx_, dtop + 0.06 * H, 0.09 * H, 0.09 * H, (255, 188, 92), 0.28, 2.0)
    if smoke:
        smoke_plume(cv, ch_x, ch_top - 0.03 * H, 0.105 * H, seed=seed + 9, drift=smoke_drift, strength=smoke_strength)
    return (ch_x, ch_top)



# ===========================================================================
# Flores, folhagem e borboletas
# ===========================================================================
GREEN_DK = (34, 92, 62)
GREEN_M = (56, 124, 64)
GREEN_L = (104, 164, 74)
GREEN_HI = (168, 202, 92)


def stem_curve(L, pts, w, col=GREEN_M, hi=GREEN_L, rng=None):
    """Caule curvo com sombra e brilho lateral."""
    lline(L, pts, shade(col, 0.62), w * 1.25)
    lline(L, pts, col, w)
    lline(L, [(p[0] - w * 0.34, p[1]) for p in pts], hi, w * 0.38, alpha=210, caps=False)


def leaf_blade(L, x, y, ln, wd, ang, c_base, c_hi, c_dark, veins=True, curve=0.0):
    ca, sa = math.cos(ang), math.sin(ang)

    def tr(u, v):
        bend = curve * ln * (u / max(ln, 1e-6)) ** 2
        return (x + ca * u - sa * (v + bend), y + sa * u + ca * (v + bend))

    N = 10
    top = [tr(ln * i / N, -wd * math.sin(math.pi * i / N) ** 0.85 * (0.72 + 0.28 * i / N)) for i in range(N + 1)]
    bot = [tr(ln * i / N, wd * math.sin(math.pi * i / N) ** 0.85) for i in range(N + 1)]
    lpoly(L, top + bot[::-1], c_base)
    lpoly(L, top + [tr(ln * i / N, 0) for i in range(N, -1, -1)], c_hi)
    lpoly(L, [tr(ln * i / N, wd * 0.30 * math.sin(math.pi * i / N)) for i in range(N + 1)] + bot[::-1], c_dark, 140)
    if veins:
        lline(L, [tr(ln * i / N, 0) for i in range(N + 1)], mixc(c_dark, c_base, 0.25), max(1.0, ln * 0.022))
        for k in range(1, 5):
            t = k / 5.5
            for sgn in (-1, 1):
                p0 = tr(ln * t, 0)
                tm = t + 0.10
                p1 = tr(ln * (t + 0.19), sgn * wd * 0.62 * math.sin(math.pi * min(1.0, tm)) ** 0.85)
                pm = ((p0[0] + p1[0]) * 0.5 + sa * sgn * 0.05 * ln, (p0[1] + p1[1]) * 0.5 - ca * sgn * 0.05 * ln)
                lline(L, [p0, pm, p1], mixc(c_dark, c_base, 0.18), max(0.8, ln * 0.013), alpha=150, caps=False)


def big_leaf(L, x, y, ln, ang, rng, tone=0.5, curve=0.10):
    c_hi = mixc((78, 150, 78), (132, 186, 84), tone)
    c_base = mixc((44, 112, 66), (70, 140, 66), tone)
    c_dk = (26, 80, 64)
    leaf_blade(L, x, y, ln, ln * rng.uniform(0.22, 0.28), ang, c_base, c_hi, c_dk, True, curve)
    # reflexo ceroso
    ca, sa = math.cos(ang), math.sin(ang)
    px = x + ca * ln * 0.45 - sa * (-ln * 0.06)
    py = y + sa * ln * 0.45 + ca * (-ln * 0.06)
    lell(L, px, py, ln * 0.16, ln * 0.035, (226, 244, 176), alpha=110, rot=ang)


def fl_daisy(L, x, y, s, rng, lean=0.0, petal=(255, 250, 236), petal_sh=(212, 202, 196), center=(246, 176, 44),
             center_dk=(166, 94, 26), stem_h=4.4):
    hh = s * stem_h * rng.uniform(0.85, 1.15)
    hx = x + lean * hh + rng.uniform(-0.25, 0.25) * s
    hy = y - hh
    sp = bez3((x, y), (x + lean * hh * 0.25, y - hh * 0.4), (x + lean * hh * 1.05, y - hh * 0.72), (hx, hy), 10)
    stem_curve(L, sp, max(1.2, s * 0.12))
    for k in range(rng.randint(1, 2)):
        bp = sp[rng.randint(2, 6)]
        sd = rng.choice([-1, 1])
        ang = (-0.50 if sd > 0 else math.pi + 0.50) + rng.uniform(-0.2, 0.2)
        leaf_blade(L, bp[0], bp[1], s * rng.uniform(1.5, 2.2), s * rng.uniform(0.42, 0.55), ang, GREEN_M, GREEN_L, GREEN_DK)
    n = rng.randint(13, 17)
    R = s
    a0 = rng.uniform(0, TAU)
    petals = []
    for i in range(n):
        a = a0 + i * TAU / n + rng.uniform(-0.06, 0.06)
        ln = R * rng.uniform(0.88, 1.08)
        petals.append((a, ln))
    # sombra das petalas
    for (a, ln) in petals:
        cx_, cy_ = hx + math.cos(a) * R * 0.62 + R * 0.05, hy + math.sin(a) * R * 0.62 + R * 0.075
        lell(L, cx_, cy_, ln * 0.40, R * 0.175, mixc(petal_sh, (120, 110, 140), 0.25), rot=a, n=12)
    for (a, ln) in petals:
        cx_, cy_ = hx + math.cos(a) * R * 0.62, hy + math.sin(a) * R * 0.62
        ca, sa = math.cos(a), math.sin(a)
        # vinco central mais escuro
        lell(L, cx_, cy_, ln * 0.40, R * 0.165, mixc(petal, petal_sh, 0.55), rot=a, n=12)
        lell(L, cx_ - sa * R * 0.045, cy_ + ca * R * 0.045, ln * 0.385, R * 0.135, petal, rot=a, n=12)
        # sombra perto do miolo
        lell(L, hx + ca * R * 0.34, hy + sa * R * 0.34, R * 0.16, R * 0.10, petal_sh, rot=a, alpha=170, n=10)
        # brilho
        lell(L, cx_ + ca * R * 0.12 - sa * R * 0.02, cy_ + sa * R * 0.12 + ca * R * 0.02, ln * 0.20, R * 0.045, (255, 255, 250), rot=a, alpha=215, n=10)
    # miolo
    lell(L, hx + s * 0.05, hy + s * 0.08, s * 0.35, s * 0.33, mixc(petal_sh, (110, 84, 90), 0.45))
    lell(L, hx, hy, s * 0.34, s * 0.32, center_dk)
    lell(L, hx - s * 0.015, hy - s * 0.02, s * 0.29, s * 0.27, center)
    lell(L, hx - s * 0.09, hy - s * 0.10, s * 0.13, s * 0.11, mixc(center, (255, 240, 170), 0.55))
    for k in range(11):
        a = k * 2.4 + 0.5
        rr = s * 0.25 * math.sqrt((k + 0.5) / 11.0)
        dx_, dy_ = hx + math.cos(a) * rr, hy + math.sin(a) * rr * 0.92
        lell(L, dx_, dy_, s * 0.045, s * 0.042, (150, 82, 22) if k % 2 else (255, 218, 120))


def fl_sunflower(L, x, y, s, rng, lean=0.0):
    hh = s * 5.6 * rng.uniform(0.9, 1.1)
    hx = x + lean * hh + rng.uniform(-0.2, 0.2) * s
    hy = y - hh
    sp = bez3((x, y), (x + lean * hh * 0.15, y - hh * 0.35), (x + lean * hh * 1.1, y - hh * 0.72), (hx, hy), 12)
    stem_curve(L, sp, max(1.8, s * 0.22), (58, 118, 62), (118, 168, 80))
    # folhas grandes no caule
    for k, (t, sd, sc) in enumerate([(0.22, -1, 2.4), (0.42, 1, 2.7), (0.62, -1, 2.1)]):
        if rng.random() < 0.85:
            bp = sp[int(t * 12)]
            ang = (-0.42 if sd > 0 else math.pi + 0.42) + rng.uniform(-0.18, 0.18)
            leaf_blade(L, bp[0], bp[1], s * sc * rng.uniform(0.85, 1.1), s * sc * 0.27, ang,
                       (40, 106, 64), (92, 152, 72), (24, 76, 62), True, curve=0.16 * sd)
    R = s
    at = rng.uniform(0, TAU)
    # petalas de tras (mais escuras)
    nb = 21
    for i in range(nb):
        a = at + i * TAU / nb + rng.uniform(-0.04, 0.04)
        cx_, cy_ = hx + math.cos(a) * R * 0.80 + R * 0.05, hy + math.sin(a) * R * 0.80 + R * 0.06
        lell(L, cx_ + R * 0.05, cy_ + R * 0.07, R * 0.36, R * 0.115, (150, 82, 20), rot=a, n=10)
        lell(L, cx_, cy_, R * 0.36, R * 0.115, (222, 138, 24), rot=a, n=10)
        ca, sa = math.cos(a), math.sin(a)
        lell(L, cx_ + ca * R * 0.08, cy_ + sa * R * 0.08, R * 0.22, R * 0.055, (250, 176, 44), rot=a, n=8, alpha=220)
    # petalas da frente (douradas, pontudas)
    nf = 19
    for i in range(nf):
        a = at + (i + 0.5) * TAU / nf + rng.uniform(-0.05, 0.05)
        ca, sa = math.cos(a), math.sin(a)
        Lp = R * rng.uniform(0.90, 1.06)
        wv = R * 0.145
        p0 = (hx + ca * R * 0.34, hy + sa * R * 0.34)
        pm = (hx + ca * R * 0.78, hy + sa * R * 0.78)
        tip = (hx + ca * (R * 0.36 + Lp), hy + sa * (R * 0.36 + Lp))
        nx_, ny_ = -sa, ca
        # sombra
        lpoly(L, [(p0[0] + nx_ * wv * 0.8 + R * 0.04, p0[1] + ny_ * wv * 0.8 + R * 0.05), (pm[0] + nx_ * wv + R * 0.05, pm[1] + ny_ * wv + R * 0.06),
                  (tip[0] + R * 0.05, tip[1] + R * 0.06), (pm[0] - nx_ * wv + R * 0.04, pm[1] - ny_ * wv + R * 0.05),
                  (p0[0] - nx_ * wv * 0.8 + R * 0.04, p0[1] - ny_ * wv * 0.8 + R * 0.05)], (150, 82, 22))
        # petala: metade base escura, metade ponta clara
        lpoly(L, [p0, (pm[0] + nx_ * wv, pm[1] + ny_ * wv), tip, (pm[0] - nx_ * wv, pm[1] - ny_ * wv)], (216, 128, 22))
        lpoly(L, [(hx + ca * R * 0.58, hy + sa * R * 0.58), (pm[0] + nx_ * wv * 0.95, pm[1] + ny_ * wv * 0.95), tip,
                  (pm[0] - nx_ * wv * 0.95, pm[1] - ny_ * wv * 0.95)], (252, 186, 50))
        lpoly(L, [(hx + ca * R * 0.66 - nx_ * wv * 0.2, hy + sa * R * 0.66 - ny_ * wv * 0.2),
                  (pm[0] - nx_ * wv * 0.25, pm[1] - ny_ * wv * 0.25), tip,
                  (pm[0] - nx_ * wv * 0.62, pm[1] - ny_ * wv * 0.62)], (255, 220, 104), 210)
        lline(L, [p0, tip], (188, 104, 20), max(0.8, R * 0.028), alpha=170, caps=False)
    # disco central
    lell(L, hx + R * 0.04, hy + R * 0.055, R * 0.52, R * 0.50, (86, 46, 20))
    lell(L, hx, hy, R * 0.50, R * 0.48, (64, 36, 18))
    lell(L, hx, hy, R * 0.45, R * 0.43, (112, 64, 28))
    lell(L, hx - R * 0.06, hy - R * 0.07, R * 0.32, R * 0.29, (140, 84, 38))
    larc(L, hx, hy, R * 0.47, R * 0.45, 3.5, 5.6, (232, 160, 66), max(1.2, R * 0.05))
    for k in range(70):
        a = k * 2.39996 + 0.4
        rr = R * 0.42 * math.sqrt((k + 0.6) / 70.0)
        dx_, dy_ = hx + math.cos(a) * rr, hy + math.sin(a) * rr * 0.94
        lell(L, dx_, dy_, R * 0.036, R * 0.030, (58, 30, 14) if k % 2 else (206, 136, 64))


def fl_rose(L, x, y, s, rng, lean=0.0, kind='pink'):
    pals = {'pink': ((255, 196, 214), (244, 118, 156), (176, 56, 100), (116, 30, 72)),
            'peach': ((255, 234, 204), (252, 170, 122), (206, 100, 78), (146, 58, 56)),
            'cream': ((255, 250, 228), (252, 222, 160), (212, 150, 88), (158, 96, 60))}
    hi, main, dk, deep = pals.get(kind, pals['pink'])
    hh = s * 4.2 * rng.uniform(0.86, 1.12)
    hx = x + lean * hh + rng.uniform(-0.2, 0.2) * s
    hy = y - hh
    sp = bez3((x, y), (x + lean * hh * 0.25, y - hh * 0.35), (x + lean * hh * 1.05, y - hh * 0.7), (hx, hy), 10)
    stem_curve(L, sp, max(1.3, s * 0.13), (48, 110, 62), (110, 164, 80))
    # espinhos
    for k in range(3):
        bp = sp[rng.randint(2, 7)]
        sd = rng.choice([-1, 1])
        lpoly(L, [(bp[0], bp[1]), (bp[0] + sd * s * 0.28, bp[1] - s * 0.10), (bp[0] + sd * s * 0.03, bp[1] + s * 0.07)], (88, 66, 52))
    for k in range(2):
        bp = sp[rng.randint(2, 6)]
        sd = rng.choice([-1, 1])
        leaf_blade(L, bp[0], bp[1], s * rng.uniform(1.5, 2.0), s * rng.uniform(0.45, 0.58), (-0.4 if sd > 0 else math.pi + 0.4), (44, 112, 64), (96, 156, 74), (26, 78, 62))
    # sepals
    for k in range(5):
        a = math.pi * 0.15 + k * TAU / 5 + 0.4
        leaf_blade(L, hx, hy, s * 0.92, s * 0.26, a, (46, 112, 66), (92, 152, 72), (26, 78, 62), veins=False)
    # camadas de petalas
    for (nr, rad, sz, cmain, cedge, calpha) in [(8, 0.56, 0.60, mixc(main, dk, 0.18), hi, 255),
                                               (7, 0.38, 0.50, mixc(main, dk, 0.36), hi, 255),
                                               (6, 0.22, 0.38, mixc(main, dk, 0.52), hi, 255),
                                               (5, 0.10, 0.26, mixc(main, dk, 0.66), hi, 255)]:
        a0 = rng.uniform(0, TAU)
        for i in range(nr):
            a = a0 + i * TAU / nr
            px, py = hx + math.cos(a) * s * rad, hy + math.sin(a) * s * rad
            lell(L, px + s * 0.035, py + s * 0.05, s * sz, s * sz * 0.72, deep, rot=a, n=14)
            lell(L, px, py, s * sz, s * sz * 0.72, cmain, rot=a, n=14)
            # borda iluminada
            larc(L, px - math.cos(a) * s * sz * 0.08, py - math.sin(a) * s * sz * 0.08, s * sz * 0.86, s * sz * 0.58, a - 1.15, a + 1.15, cedge, max(1.0, s * 0.075), n=10)
            # vinco
            larc(L, px + math.cos(a) * s * sz * 0.15, py + math.sin(a) * s * sz * 0.15, s * sz * 0.5, s * sz * 0.30, a - 0.8, a + 0.8, deep, max(0.8, s * 0.045), n=8)
    # espiral central
    lell(L, hx, hy, s * 0.14, s * 0.13, deep)
    larc(L, hx, hy, s * 0.13, s * 0.12, 0.2, 4.2, hi, max(1.0, s * 0.06), n=14)
    larc(L, hx, hy, s * 0.07, s * 0.065, 2.4, 6.6, mixc(main, hi, 0.4), max(0.9, s * 0.05), n=12)


def fl_tulip(L, x, y, s, rng, lean=0.0, kind='rose'):
    pals = {'rose': ((255, 176, 196), (236, 96, 132), (160, 38, 82)),
            'gold': ((255, 232, 138), (250, 176, 48), (190, 104, 28)),
            'red': ((255, 138, 120), (216, 60, 72), (132, 26, 48)),
            'white': ((255, 252, 236), (246, 228, 194), (188, 158, 124))}
    hi, main, dk = pals.get(kind, pals['rose'])
    hh = s * 5.0 * rng.uniform(0.88, 1.1)
    hx = x + lean * hh + rng.uniform(-0.15, 0.15) * s
    hy = y - hh
    sp = bez3((x, y), (x + lean * hh * 0.1, y - hh * 0.4), (x + lean * hh * 0.9, y - hh * 0.75), (hx, hy + s * 0.5), 10)
    stem_curve(L, sp, max(1.4, s * 0.15), (60, 128, 66), (126, 176, 86))
    # folhas longas na base
    for sd in (-1, 1):
        ang = (math.pi + 0.38 if sd < 0 else -0.38) + rng.uniform(-0.12, 0.12)
        leaf_blade(L, x, y, s * rng.uniform(3.4, 4.4), s * 0.34, ang, (52, 120, 72), (108, 168, 88), (30, 86, 68), True, curve=0.10 * sd)
    # taca de petalas
    # petala central de tras
    lpoly(L, [(hx - s * 0.50, hy + s * 0.30), (hx - s * 0.42, hy - s * 0.55), (hx - s * 0.06, hy - s * 1.05), (hx + s * 0.22, hy - s * 0.72),
              (hx + s * 0.46, hy - s * 0.20), (hx + s * 0.40, hy + s * 0.42)], mixc(main, dk, 0.35))
    # petala esquerda
    lpoly(L, [(hx - s * 0.05, hy + s * 0.62), (hx - s * 0.72, hy + s * 0.42), (hx - s * 0.84, hy - s * 0.30), (hx - s * 0.52, hy - s * 0.92),
              (hx - s * 0.26, hy - s * 0.35), (hx - s * 0.10, hy + s * 0.1)], main)
    lpoly(L, [(hx - s * 0.62, hy + s * 0.36), (hx - s * 0.78, hy - s * 0.24), (hx - s * 0.52, hy - s * 0.84), (hx - s * 0.40, hy - s * 0.30), (hx - s * 0.34, hy + s * 0.24)], hi, 190)
    # petala direita (frente)
    lpoly(L, [(hx + s * 0.02, hy + s * 0.68), (hx + s * 0.66, hy + s * 0.46), (hx + s * 0.88, hy - s * 0.22), (hx + s * 0.56, hy - s * 0.84),
              (hx + s * 0.30, hy - s * 0.28), (hx + s * 0.10, hy + s * 0.12)], mixc(main, hi, 0.22))
    lpoly(L, [(hx + s * 0.30, hy + s * 0.50), (hx + s * 0.62, hy + s * 0.34), (hx + s * 0.80, hy - s * 0.18), (hx + s * 0.56, hy - s * 0.66),
              (hx + s * 0.46, hy - s * 0.16), (hx + s * 0.34, hy + s * 0.22)], hi, 170)
    lpoly(L, [(hx - s * 0.12, hy + s * 0.62), (hx + s * 0.16, hy + s * 0.66), (hx + s * 0.22, hy - s * 0.10), (hx - s * 0.04, hy - s * 0.42)], mixc(main, dk, 0.42))
    lline(L, [(hx - s * 0.46, hy - s * 0.55), (hx - s * 0.34, hy + s * 0.10)], dk, max(1.0, s * 0.07), alpha=150, caps=False)
    lline(L, [(hx + s * 0.48, hy - s * 0.50), (hx + s * 0.40, hy + s * 0.16)], dk, max(1.0, s * 0.07), alpha=140, caps=False)


def fl_lavender(L, x, y, s, rng, lean=0.0, h=8.0):
    hh = s * h * rng.uniform(0.85, 1.12)
    hx = x + lean * hh + rng.uniform(-0.2, 0.2) * s
    hy = y - hh
    sp = bez3((x, y), (x + lean * hh * 0.28, y - hh * 0.4), (x + lean * hh * 0.95, y - hh * 0.72), (hx, hy), 12)
    # folhas basais
    for k in range(4):
        sd = -1 if k % 2 else 1
        ang = (math.pi + 0.30 if sd < 0 else -0.30) + rng.uniform(-0.22, 0.22)
        ln = s * rng.uniform(3.2, 4.6)
        ca, sa = math.cos(ang), math.sin(ang)
        wd = s * 0.24
        pts = [(x, y - wd), (x + ca * ln * 0.5 - wd * 0.5, y + sa * ln * 0.5), (x + ca * ln, y + sa * ln), (x + ca * ln * 0.5 + wd * 0.6, y + sa * ln * 0.5), (x, y + wd)]
        lpoly(L, pts, rng.choice([(92, 134, 102), (112, 150, 108), (74, 120, 94)]))
        lline(L, [(x, y), (x + ca * ln * 0.95, y + sa * ln * 0.95)], (156, 186, 138), max(0.8, s * 0.06), alpha=170, caps=False)
    stem_curve(L, sp, max(1.2, s * 0.17), (100, 140, 100), (150, 180, 128))
    # espiga: verticilos de floreszinhas
    nw = 17
    for k in range(nw):
        t = k / (nw - 1.0)
        yy_ = hy + (0.42 * hh) * (t ** 1.05) * (1.0 if hr_ok(lean) else 1.0)
        xx_ = hx - lean * (0.42 * hh) * 0.75 * (1.0 - t ** 1.05) + 0.0
        # largura da espiga: estreita no topo, cheia no meio
        wid = s * (0.25 + 0.72 * math.sin(math.pi * min(1.0, 0.12 + t * 0.88)))
        nf = 3 if t > 0.25 else 2
        for j in range(nf):
            off = rng.uniform(-1.0, 1.0) * wid
            fx = xx_ + off
            fy = yy_ + rng.uniform(-0.45, 0.45) * s
            fs = s * (1.04 - 0.38 * t) * rng.uniform(0.82, 1.15)
            base_c = mixc((84, 56, 170), (140, 102, 230), rng.uniform(0.0, 1.0))
            base_c = mixc(base_c, (178, 146, 250), 0.35 * (off * (1 if lean >= 0 else -1) / (wid + 1e-6)))
            lell(L, fx + fs * 0.10, fy + fs * 0.12, fs * 0.72, fs * 0.55, (58, 38, 128), rot=rng.uniform(-0.6, 0.6), n=8)
            lell(L, fx, fy, fs * 0.68, fs * 0.52, base_c, rot=rng.uniform(-0.6, 0.6), n=8)
            lell(L, fx - fs * 0.2, fy - fs * 0.2, fs * 0.30, fs * 0.22, (226, 208, 255), alpha=225, rot=-0.5, n=7)
    # broto no topo
    for j in range(3):
        lell(L, hx + rng.uniform(-0.2, 0.2) * s, hy + rng.uniform(-0.25, 0.1) * s, s * 0.34, s * 0.55, (110, 80, 204), rot=rng.uniform(-0.4, 0.4), n=8)
        lell(L, hx - s * 0.08, hy - s * 0.14, s * 0.14, s * 0.20, (214, 194, 252), rot=-0.4, n=7)


def hr_ok(lean):
    return True


def fl_bluebell(L, x, y, s, rng, lean=0.0):
    hh = s * 7.2 * rng.uniform(0.85, 1.1)
    hx = x + rng.uniform(-0.4, 0.4) * s
    hy = y - hh
    arch_dir = 1.0 if rng.random() < 0.6 else -1.0
    p1 = (x + lean * hh * 0.2, y - hh * 0.55)
    p2 = (x + arch_dir * s * 2.2, y - hh * 1.12)
    p3 = (hx + arch_dir * s * 3.6, y - hh * 0.78)
    sp = bez3((x, y), p1, p2, p3, 22)
    stem_curve(L, sp, max(1.2, s * 0.15), (70, 128, 70), (130, 176, 96))
    # folhas basais em tiras
    for k in range(4):
        sd = rng.choice([-1, 1])
        ang = (math.pi + 0.22 if sd < 0 else -0.22) + rng.uniform(-0.25, 0.25)
        ln = s * rng.uniform(5.0, 7.0)
        ca, sa = math.cos(ang), math.sin(ang)
        wd = s * 0.30
        pts = [(x, y - wd), (x + ca * ln * 0.45 - wd * 0.45, y + sa * ln * 0.45), (x + ca * ln, y + sa * ln),
               (x + ca * ln * 0.45 + wd * 0.55, y + sa * ln * 0.45), (x, y + wd)]
        cc = rng.choice([(56, 122, 70), (72, 138, 72), (46, 108, 66)])
        lpoly(L, pts, cc)
        lline(L, [(x, y), (x + ca * ln * 0.95, y + sa * ln * 0.95)], lighten(cc, 0.3, (200, 226, 140)), max(0.8, s * 0.06), alpha=170, caps=False)
    # sinos pendurados na parte curvada
    nb = rng.randint(5, 7)
    for k in range(nb):
        t = 0.50 + 0.47 * k / max(1, nb - 1)
        bp = sp[int(t * 22)]
        ped = bez2(bp, (bp[0] + arch_dir * s * 0.3, bp[1] + s * 0.45), (bp[0] + arch_dir * s * 0.28, bp[1] + s * 0.95), 6)
        lline(L, ped, (78, 130, 78), max(1.0, s * 0.09))
        hx_ , hy_ = ped[-1]
        cs = s * rng.uniform(0.9, 1.18)
        tilt = arch_dir * rng.uniform(0.15, 0.5)
        ca_, sa_ = math.cos(tilt), math.sin(tilt)

        def tp(px, py):
            return (hx_ + px * ca_ - py * sa_, hy_ + py * ca_ + px * sa_)

        # sino: calice que abre para baixo com 5 pontas
        body = [tp(-cs * 0.24, 0.0), tp(-cs * 0.62, cs * 0.62), tp(-cs * 0.98, cs * 1.28), tp(-cs * 0.62, cs * 1.20), tp(-cs * 0.34, cs * 1.48),
                tp(0.0, cs * 1.24), tp(cs * 0.34, cs * 1.48), tp(cs * 0.62, cs * 1.20), tp(cs * 0.98, cs * 1.28), tp(cs * 0.62, cs * 0.62), tp(cs * 0.24, 0.0)]
        lpoly(L, [(px + cs * 0.12, py + cs * 0.12) for px, py in body], (44, 62, 150))
        lpoly(L, body, (96, 136, 236))
        lpoly(L, [tp(-cs * 0.22, cs * 0.1), tp(-cs * 0.56, cs * 0.66), tp(-cs * 0.84, cs * 1.18), tp(-cs * 0.38, cs * 1.12), tp(-cs * 0.10, cs * 0.5)], (170, 202, 255), 225)
        lpoly(L, [tp(cs * 0.24, cs * 0.15), tp(cs * 0.6, cs * 0.72), tp(cs * 0.88, cs * 1.2), tp(cs * 0.42, cs * 1.28), tp(cs * 0.2, cs * 0.6)], (56, 82, 196), 200)
        lline(L, [tp(0.0, cs * 0.3), tp(0.0, cs * 1.18)], (54, 74, 176), max(0.8, s * 0.07), alpha=160, caps=False)
        lell(L, *tp(0.0, cs * 1.22), cs * 0.10, cs * 0.16, (236, 226, 140))
        lell(L, *tp(0.0, 0.0), cs * 0.26, cs * 0.2, (64, 110, 76))


def fl_poppy(L, x, y, s, rng, lean=0.0):
    hh = s * 5.2 * rng.uniform(0.85, 1.15)
    hx = x + lean * hh + rng.uniform(-0.25, 0.25) * s
    hy = y - hh
    sp = bez3((x, y), (x + lean * hh * 0.25, y - hh * 0.42), (x + lean * hh * 1.1, y - hh * 0.74), (hx, hy + s * 0.1), 10)
    stem_curve(L, sp, max(1.2, s * 0.11), (78, 128, 76), (140, 174, 104))
    # pelos no caule
    for k in range(6):
        bp = sp[rng.randint(1, 8)]
        sd = rng.choice([-1, 1])
        lline(L, [bp, (bp[0] + sd * s * 0.22, bp[1] - s * 0.12)], (188, 200, 156), max(0.7, s * 0.045), alpha=200, caps=False)
    for k in range(rng.randint(1, 2)):
        bp = sp[rng.randint(2, 6)]
        sd = rng.choice([-1, 1])
        leaf_blade(L, bp[0], bp[1], s * rng.uniform(1.5, 2.0), s * rng.uniform(0.34, 0.46), (-0.55 if sd > 0 else math.pi + 0.55), (58, 122, 74), (112, 166, 88), (32, 86, 68))
    R = s
    a0 = rng.uniform(0, TAU)
    # petalas de tras
    for i in range(2):
        a = a0 + i * math.pi + 0.4
        px, py = hx + math.cos(a) * R * 0.36 + R * 0.05, hy + math.sin(a) * R * 0.36 + R * 0.07
        lell(L, px, py, R * 0.74, R * 0.56, (156, 38, 38), rot=a, n=16)
        lell(L, px - R * 0.03, py - R * 0.03, R * 0.68, R * 0.50, (208, 62, 40), rot=a, n=16)
    # petalas da frente (4 lobos grandes)
    for i in range(4):
        a = a0 + i * TAU / 4 + 0.2
        px, py = hx + math.cos(a) * R * 0.40, hy + math.sin(a) * R * 0.40
        lell(L, px + R * 0.04, py + R * 0.06, R * 0.70, R * 0.54, (150, 36, 38), rot=a, n=16)
        lell(L, px, py, R * 0.66, R * 0.50, (240, 88, 44), rot=a, n=16)
        ca, sa = math.cos(a), math.sin(a)
        lell(L, px - sa * R * 0.13, py + ca * R * 0.13, R * 0.42, R * 0.26, (255, 138, 62), rot=a, n=14)
        lell(L, px - sa * R * 0.20 - ca * R * 0.06, py + ca * R * 0.20 - sa * R * 0.06, R * 0.20, R * 0.09, (255, 190, 110), rot=a, alpha=210, n=10)
        # rugas
        larc(L, px, py, R * 0.46, R * 0.30, a - 0.9, a + 0.9, (182, 48, 38), max(0.9, R * 0.05), alpha=150, n=10)
        larc(L, px, py, R * 0.26, R * 0.16, a - 0.7, a + 0.7, (176, 44, 38), max(0.8, R * 0.04), alpha=140, n=8)
    # centro: poderao e estames
    lell(L, hx, hy, R * 0.27, R * 0.26, (40, 26, 32))
    for k in range(12):
        a = k * TAU / 12 + 0.3
        p0 = (hx + math.cos(a) * R * 0.10, hy + math.sin(a) * R * 0.10)
        p1 = (hx + math.cos(a) * R * 0.34, hy + math.sin(a) * R * 0.34)
        lline(L, [p0, p1], (34, 24, 30), max(0.8, R * 0.035))
        lell(L, p1[0], p1[1], R * 0.045, R * 0.04, (32, 24, 28))
        lell(L, p1[0] - R * 0.012, p1[1] - R * 0.012, R * 0.02, R * 0.02, (150, 132, 110))
    lell(L, hx, hy, R * 0.11, R * 0.10, (104, 128, 64))
    lell(L, hx - R * 0.03, hy - R * 0.03, R * 0.045, R * 0.04, (170, 190, 100))


def fl_dandelion(L, x, y, s, rng, lean=0.0, puff=True):
    hh = s * 5.6 * rng.uniform(0.85, 1.12)
    hx = x + lean * hh + rng.uniform(-0.2, 0.2) * s
    hy = y - hh
    sp = bez3((x, y), (x + lean * hh * 0.2, y - hh * 0.4), (x + lean * hh * 1.05, y - hh * 0.72), (hx, hy), 10)
    stem_curve(L, sp, max(1.2, s * 0.11), (96, 140, 96), (160, 190, 130))
    for k in range(2):
        bp = sp[rng.randint(2, 6)]
        sd = rng.choice([-1, 1])
        # folha recortada (aprox. 3 lobos)
        ang = (-0.5 if sd > 0 else math.pi + 0.5) + rng.uniform(-0.15, 0.15)
        leaf_blade(L, bp[0], bp[1], s * rng.uniform(1.9, 2.5), s * rng.uniform(0.36, 0.46), ang, (64, 132, 74), (120, 174, 88), (34, 92, 68), True, curve=0.14 * sd)
    if puff:
        R = s
        lell(L, hx + R * 0.04, hy + R * 0.05, R * 0.95, R * 0.93, (210, 204, 188), alpha=120, n=22)
        for i in range(46):
            a = i * 2.39996 * 1.0 + 0.3
            rr = R * rng.uniform(0.78, 1.08)
            ex, ey = hx + math.cos(a) * rr, hy + math.sin(a) * rr * 0.96
            lline(L, [(hx, hy), (ex, ey)], (250, 248, 236), max(0.8, R * 0.045), alpha=225, caps=False)
            ang = a + 0.6
            lline(L, [(ex, ey), (ex + math.cos(ang) * R * 0.16, ey + math.sin(ang) * R * 0.16)], (255, 252, 240), max(0.8, R * 0.05), caps=False)
            lell(L, ex + math.cos(ang) * R * 0.18, ey + math.sin(ang) * R * 0.18, R * 0.055, R * 0.045, (244, 236, 210), rot=ang, n=6)
        lell(L, hx, hy, R * 0.30, R * 0.29, (196, 182, 150))
        lell(L, hx - R * 0.06, hy - R * 0.07, R * 0.18, R * 0.16, (244, 236, 206))
        lell(L, hx - R * 0.09, hy - R * 0.10, R * 0.08, R * 0.07, (255, 252, 236))
    else:
        R = s
        lell(L, hx + R * 0.05, hy + R * 0.07, R * 0.86, R * 0.80, (160, 96, 24), n=20)
        for i in range(34):
            a = i * TAU / 34 + rng.uniform(-0.04, 0.04)
            ln = R * rng.uniform(0.95, 1.25)
            ca, sa = math.cos(a), math.sin(a)
            px, py = hx + ca * R * 0.56, hy + sa * R * 0.54
            lell(L, px, py, ln * 0.54, ln * 0.13, (212, 128, 24), rot=a, n=8)
            lell(L, px + ca * R * 0.10 - sa * R * 0.02, py + sa * R * 0.10 + ca * R * 0.02, ln * 0.36, ln * 0.075, (255, 204, 64), rot=a, n=8)
        lell(L, hx, hy, R * 0.34, R * 0.33, (204, 120, 22))
        lell(L, hx - R * 0.06, hy - R * 0.07, R * 0.22, R * 0.2, (255, 176, 48))
        lell(L, hx - R * 0.10, hy - R * 0.11, R * 0.09, R * 0.08, (255, 236, 150))


def fl_clover(L, x, y, s, rng, lean=0.0):
    hh = s * 3.4 * rng.uniform(0.85, 1.1)
    hx, hy = x + lean * hh, y - hh
    stem_curve(L, bez2((x, y), (x + lean * hh * 0.4, y - hh * 0.6), (hx, hy), 8), max(1.1, s * 0.13), (84, 136, 80), (150, 184, 120))
    for k in range(3):
        ang = k * TAU / 3 + rng.uniform(-0.2, 0.2)
        px, py = hx + math.cos(ang) * s * 0.42, hy + math.sin(ang) * s * 0.42
        lell(L, px, py, s * 0.48, s * 0.40, (132, 180, 88), rot=ang, n=10)
        lell(L, px - s * 0.06, py - s * 0.06, s * 0.28, s * 0.2, (190, 214, 110), rot=ang, n=8)
        lline(L, [(hx, hy), (px, py)], (86, 136, 72), max(0.7, s * 0.06), alpha=160, caps=False)
    # globo de floreszinhas
    R = s * 1.05 * (0.8 + 0.4 * (hh / (s * 3.4) - 0.85))
    lell(L, hx + R * 0.06, hy + R * 0.08, R, R * 0.94, (130, 96, 140), n=18)
    for k in range(22):
        a = k * 2.39996
        rr = R * 0.86 * math.sqrt((k + 0.5) / 22.0)
        px, py = hx + math.cos(a) * rr, hy + math.sin(a) * rr * 0.92
        cc = mixc((196, 156, 196), (255, 226, 236), 0.5 + 0.5 * (-(py - hy) / R))
        lell(L, px, py, R * 0.24, R * 0.20, cc, rot=a, n=7)
        lell(L, px - R * 0.05, py - R * 0.05, R * 0.11, R * 0.08, (255, 248, 248), alpha=220, rot=a, n=6)


def mushroom(L, x, y, s, rng, kind='red'):
    capline = [(200, 58, 46), (220, 76, 52), (236, 100, 64)] if kind == 'red' else [(158, 104, 66), (186, 130, 82), (206, 154, 98)]
    dk = (120, 28, 36) if kind == 'red' else (96, 60, 48)
    # caule
    lpoly(L, [(x - s * 0.20, y), (x - s * 0.13, y - s * 0.85), (x + s * 0.13, y - s * 0.85), (x + s * 0.22, y)], (216, 198, 168))
    lpoly(L, [(x - s * 0.20, y), (x - s * 0.13, y - s * 0.85), (x - s * 0.01, y - s * 0.85), (x - s * 0.04, y)], (248, 234, 206))
    lpoly(L, [(x + s * 0.06, y - s * 0.85), (x + s * 0.13, y - s * 0.85), (x + s * 0.22, y), (x + s * 0.10, y)], (150, 132, 132), 190)
    # brilho do chapeu
    lpoly(L, [(x - s * 0.86, y - s * 0.78), (x - s * 0.60, y - s * 1.34), (x, y - s * 1.56), (x + s * 0.62, y - s * 1.34), (x + s * 0.88, y - s * 0.78), (x + s * 0.6, y - s * 0.66), (x - s * 0.6, y - s * 0.66)], dk)
    lpoly(L, [(x - s * 0.88, y - s * 0.80), (x - s * 0.62, y - s * 1.36), (x, y - s * 1.58), (x + s * 0.62, y - s * 1.36), (x + s * 0.88, y - s * 0.80), (x + s * 0.56, y - s * 0.72), (x - s * 0.56, y - s * 0.72)], capline[0])
    lpoly(L, [(x - s * 0.80, y - s * 0.86), (x - s * 0.56, y - s * 1.32), (x - s * 0.12, y - s * 1.52), (x + s * 0.05, y - s * 1.5), (x - s * 0.2, y - s * 1.24), (x - s * 0.5, y - s * 0.92)], capline[2], 205)
    lell(L, x - s * 0.36, y - s * 1.24, s * 0.20, s * 0.10, (255, 196, 140), rot=-0.5, alpha=200)
    if kind == 'red':
        for (dx_, dy_, rr) in [(-0.44, -1.06, 0.15), (0.16, -1.28, 0.13), (0.52, -0.98, 0.12), (-0.06, -0.90, 0.10), (-0.66, -0.84, 0.07)]:
            lell(L, x + dx_ * s, y + dy_ * s, s * rr * 1.2, s * rr * 0.9, (255, 244, 224))
            lell(L, x + dx_ * s - s * rr * 0.15, y + dy_ * s - s * rr * 0.12, s * rr * 0.5, s * rr * 0.36, (255, 255, 250))
    else:
        lline(L, [(x - s * 0.3, y - s * 1.2), (x, y - s * 1.5), (x + s * 0.34, y - s * 1.22)], (255, 222, 170), max(1.0, s * 0.07), alpha=170, caps=False)
    # laminas sob o chapeu
    lline(L, [(x - s * 0.56, y - s * 0.72), (x + s * 0.56, y - s * 0.72)], (66, 40, 48), max(1.0, s * 0.12))


def pebble(L, x, y, s, rng):
    tone = rng.choice([(186, 174, 156), (164, 156, 150), (202, 184, 158), (150, 140, 140)])
    pts = ellipse_pts(x, y, s, s * 0.56, rot=rng.uniform(-0.2, 0.2), n=9, jitter=0.14, rng=rng)
    lpoly(L, [(px + s * 0.07, py + s * 0.28) for px, py in pts], (60, 48, 58), 140)
    lpoly(L, pts, tone)
    lpoly(L, [(x - s * 0.72, y - s * 0.10), (x - s * 0.36, y - s * 0.44), (x + s * 0.2, y - s * 0.48), (x + s * 0.34, y - s * 0.16), (x - s * 0.2, y - s * 0.12)], lighten(tone, 0.36, (248, 236, 212)), 215)
    lpoly(L, [(x + s * 0.2, y - s * 0.05), (x + s * 0.86, y + s * 0.02), (x + s * 0.5, y + s * 0.46), (x - s * 0.1, y + s * 0.48)], shade(tone, 0.68), 190)
    lell(L, x - s * 0.3, y - s * 0.3, s * 0.2, s * 0.08, (255, 250, 236), alpha=170, rot=-0.3)


def butterfly(L, x, y, s, rng, kind='monarch', angle=-0.3, k=0.86):
    """Borboleta detalhada; s = meia envergadura (px)."""
    K = {'monarch': ((255, 196, 76), (246, 122, 44), (56, 34, 36), (255, 240, 204), (255, 160, 60)),
         'morpho': ((96, 170, 255), (52, 104, 226), (30, 30, 62), (176, 224, 255), (96, 200, 255)),
         'peach': ((255, 190, 170), (244, 124, 120), (72, 40, 46), (255, 240, 214), (255, 210, 130)),
         'lilac': ((204, 170, 255), (150, 108, 230), (46, 34, 74), (240, 226, 255), (220, 190, 255))}[kind]
    c_hi, c_main, c_dark, c_spot, c_glow = K
    ca, sa = math.cos(angle), math.sin(angle)

    def tp(px, py):
        px, py = px * s, py * s
        return (x + px * ca - py * sa, y + px * sa + py * ca)

    # asas: 2 pares espelhados
    for sgn in (-1, 1):
        # asa anterior
        fcx, fcy = sgn * 0.56 * k, -0.46
        frx, fry = 0.50, 0.40
        frot = sgn * (-0.55)
        fpts = []
        for i in range(22):
            a = TAU * i / 22
            rr = 1.0 + 0.10 * math.cos(3 * a + 0.6) + 0.05 * math.sin(5 * a)
            ex, ey = frx * math.cos(a) * rr, fry * math.sin(a) * rr
            ex_r = ex * math.cos(frot) - ey * math.sin(frot)
            ey_r = ex * math.sin(frot) + ey * math.cos(frot)
            fpts.append(tp(fcx + ex_r, fcy + ey_r))
        # asa posterior
        hcx, hcy = sgn * 0.46 * k, 0.32
        hrx, hry = 0.40, 0.36
        hrot = sgn * 0.45
        hpts = []
        for i in range(20):
            a = TAU * i / 20
            rr = 1.0 + 0.12 * math.cos(3 * a) + 0.06 * math.sin(4 * a + 0.5)
            ex, ey = hrx * math.cos(a) * rr, hry * math.sin(a) * rr
            ex_r = ex * math.cos(hrot) - ey * math.sin(hrot)
            ey_r = ex * math.sin(hrot) + ey * math.cos(hrot)
            hpts.append(tp(hcx + ex_r, hcy + ey_r))
        for pts, ccx, ccy, rx_, ry_ in ((hpts, hcx, hcy, hrx, hry), (fpts, fcx, fcy, frx, fry)):
            # sombra
            lpoly(L, [(px + s * 0.035, py + s * 0.05) for px, py in pts], (30, 24, 44), 90)
            lpoly(L, pts, c_dark)
            # interior colorido (elipse interna)
            inner = []
            for i in range(18):
                a = TAU * i / 18
                ex, ey = rx_ * 0.80 * math.cos(a), ry_ * 0.80 * math.sin(a)
                rot_ = frot if pts is fpts else hrot
                ex_r = ex * math.cos(rot_) - ey * math.sin(rot_)
                ey_r = ex * math.sin(rot_) + ey * math.cos(rot_)
                inner.append(tp(ccx + ex_r, ccy + ey_r))
            lpoly(L, inner, c_main)
            # mancha clara central
            mid = []
            for i in range(16):
                a = TAU * i / 16
                ex, ey = rx_ * 0.50 * math.cos(a) + sgn * 0.05, ry_ * 0.50 * math.sin(a)
                rot_ = frot if pts is fpts else hrot
                ex_r = ex * math.cos(rot_) - ey * math.sin(rot_)
                ey_r = ex * math.sin(rot_) + ey * math.cos(rot_)
                mid.append(tp(ccx + ex_r, ccy + ey_r))
            lpoly(L, mid, c_hi, 220)
            # nervuras
            for j in range(5):
                a = (-0.8 + 0.4 * j) if pts is fpts else (0.5 + 0.6 * j - 1.2 * 0.0)
                a = (TAU * j / 5.0 + 0.4) if pts is fpts else (TAU * j / 5.0 + 0.9)
                ex_r = rx_ * 0.90 * math.cos(a)
                ey_r = ry_ * 0.90 * math.sin(a)
                lline(L, [tp(ccx * 0.72, ccy * 0.72), tp(ccx + ex_r, ccy + ey_r)], c_dark, max(1.0, s * 0.028), alpha=170, caps=False)
            # pontos claros na margem
            for j in range(6):
                a = TAU * j / 6.0 + (0.3 if pts is fpts else 0.7)
                lx_, ly_ = ccx + rx_ * 0.92 * math.cos(a), ccy + ry_ * 0.92 * math.sin(a)
                px_, py_ = tp(lx_, ly_)
                lell(L, px_, py_, s * 0.035, s * 0.026, c_spot, rot=angle + a)
        # ocelo na asa anterior
        ox_, oy_ = tp(sgn * 0.70 * k, -0.62)
        lell(L, ox_, oy_, s * 0.10, s * 0.085, c_glow, rot=angle)
        lell(L, ox_, oy_, s * 0.06, s * 0.05, c_dark, rot=angle)
        lell(L, ox_ - s * 0.02, oy_ - s * 0.02, s * 0.025, s * 0.02, c_spot, rot=angle)
        # brilho da borda superior da asa
        lline(L, [tp(sgn * 0.28 * k, -0.72), tp(sgn * 0.62 * k, -0.86), tp(sgn * 0.94 * k, -0.60)], lighten(c_main, 0.45, (255, 250, 236)), max(1.0, s * 0.045), alpha=190)
    # corpo
    lline(L, [tp(0, -0.52), tp(0, 0.46)], c_dark, max(2.0, s * 0.17))
    lell(L, *tp(0, -0.14), s * 0.105, s * 0.24, mixc(c_dark, c_main, 0.25), rot=angle)
    for j in range(4):
        lell(L, *tp(0, 0.08 + j * 0.11), s * 0.085 - j * 0.01, s * 0.05, c_dark, rot=angle)
    lell(L, *tp(0, -0.58), s * 0.13, s * 0.12, c_dark)
    lell(L, *tp(0.04, -0.60), s * 0.05, s * 0.05, c_spot, rot=angle)
    # antenas
    for sgn in (-1, 1):
        a1 = tp(sgn * 0.46, -1.02)
        a0 = tp(sgn * 0.07, -0.68)
        lline(L, bez2(a0, tp(sgn * 0.20, -0.92), a1, 8), c_dark, max(1.0, s * 0.04))
        lell(L, a1[0], a1[1], s * 0.055, s * 0.055, c_dark)
        lell(L, a1[0] - s * 0.015, a1[1] - s * 0.015, s * 0.022, s * 0.022, c_spot)



# ===========================================================================
# Montagem de canteiros, tufos, folhas grandes e borboletas
# ===========================================================================
HILL_TEX_TS = [(0.0, (22, 80, 78)), (0.42, (58, 130, 84)), (0.74, (106, 162, 86)), (1.0, (184, 194, 96))]
FIELD_PAL = [(214, 176, 82), (150, 182, 80), (98, 150, 80), (198, 150, 72), (126, 164, 86), (80, 132, 86), (230, 200, 104)]


def crest_at(crest, u):
    n = len(crest)
    i = int(clamp(u, 0.0, 0.99999) * n)
    return float(crest[i])


def draw_tufts(cv, items, seed=1, ss=2, bbox=None):
    """items: [(x, y, s, n, lean)]"""
    if not items:
        return
    xs = [i[0] for i in items]
    ys = [i[1] for i in items]
    ss_ = max(i[2] for i in items)
    if bbox is None:
        bbox = (min(xs) - ss_ * 2.0, min(ys) - ss_ * 2.2, max(xs) + ss_ * 2.0, max(ys) + ss_ * 0.5)
    L = Layer(cv.W, cv.H, ss=ss, bbox=bbox)
    rng = random.Random(seed)
    for (x, y, s, n, lean) in sorted(items, key=lambda it: it[1]):
        grass_tuft(L, x, y, s, rng, n=n, lean=lean)
    L.put(cv)


def draw_big_leaves(cv, items, seed=1, ss=2, bbox=None):
    """items: [(x, y, ln, ang, tone, curve)]"""
    if not items:
        return
    xs = [i[0] for i in items]
    ys = [i[1] for i in items]
    ml = max(i[2] for i in items)
    if bbox is None:
        bbox = (min(xs) - ml * 1.1, min(ys) - ml * 1.1, max(xs) + ml * 1.1, max(ys) + ml * 0.4)
    L = Layer(cv.W, cv.H, ss=ss, bbox=bbox)
    rng = random.Random(seed)
    for (x, y, ln, ang, tone, curve) in sorted(items, key=lambda it: it[2]):
        big_leaf(L, x, y, ln, ang, rng, tone, curve)
    L.put(cv)


def draw_flower_bed(cv, items, sun_right=True, seed=1, ss=2, shadows=True, bbox=None, shadows_only=False, shadow_cv=None):
    """items: [(fn, x, y, s, kwargs)]"""
    if not items:
        return
    rng = random.Random(seed)
    sgn = 1.0 if sun_right else -1.0
    if shadows:
        # As sombras ficam sempre na arte base (shadow_cv quando as flores vao
        # para uma camada de FX transparente), para continuarem ancoradas no chao.
        scv = shadow_cv if shadow_cv is not None else cv
        for (fn, x, y, s, kw) in items:
            k = kw.get('shadow', 1.0)
            if k <= 0:
                continue
            tall = kw.get('_tall', 1.0)
            scv.blob(x - sgn * s * 0.9 * tall, y + s * 0.16, s * 1.6, s * 0.55, (0, 0, 0), 0.36 * k, 1.35, 'mul', tint=(0.43, 0.55, 0.64), spread=1.65)
    if shadows_only:
        return
    if bbox is None:
        xs = [it[1] for it in items]
        ys = [it[2] for it in items]
        ms = max(it[3] for it in items)
        bbox = (min(xs) - ms * 10.0, min(ys) - ms * 26.0, max(xs) + ms * 10.0, max(ys) + ms * 3.0)
    L = Layer(cv.W, cv.H, ss=ss, bbox=bbox)
    for (fn, x, y, s, kw) in sorted(items, key=lambda it: it[2]):
        kw2 = {k: v for k, v in kw.items() if not k.startswith('_')}
        fn(L, x, y, s, rng, **kw2)
    L.put(cv)


def draw_ground_details(cv, items, seed=1, ss=2, bbox=None):
    """miscelanea no chao: ('mushroom', x,y,s,kind), ('pebble', x,y,s), ('clover',...)."""
    if not items:
        return
    xs = [i[1] for i in items]
    ys = [i[2] for i in items]
    ms = max(i[3] for i in items)
    if bbox is None:
        bbox = (min(xs) - ms * 3, min(ys) - ms * 3, max(xs) + ms * 3, max(ys) + ms * 2)
    L = Layer(cv.W, cv.H, ss=ss, bbox=bbox)
    rng = random.Random(seed)
    for it in sorted(items, key=lambda i: i[2]):
        kind, x, y, s = it[0], it[1], it[2], it[3]
        if kind == 'mushroom':
            mushroom(L, x, y, s, rng, it[4] if len(it) > 4 else 'red')
        elif kind == 'pebble':
            pebble(L, x, y, s, rng)
        elif kind == 'clover':
            fl_clover(L, x, y, s, rng, lean=rng.uniform(-0.15, 0.15))
    L.put(cv)


def draw_butterflies(cv, items, seed=1, ss=3, drop=True):
    """items: [(x, y, s, kind, angle, spread_k)]"""
    if not items:
        return
    xs = [i[0] for i in items]
    ys = [i[1] for i in items]
    ms = max(i[2] for i in items)
    if drop:
        S = Layer(cv.W, cv.H, ss=1, bbox=(min(xs) - ms * 1.6, min(ys) - ms * 1.6, max(xs) + ms * 1.6, max(ys) + ms * 1.6))
        for (x, y, s, kind, ang, k) in items:
            lell(S, x + s * 0.18, y + s * 0.24, s * 1.0, s * 0.76, (40, 34, 66), rot=ang)
        S.put(cv, blur=max(1.0, ms * 0.10), opacity=0.32)
    L = Layer(cv.W, cv.H, ss=ss, bbox=(min(xs) - ms * 1.8, min(ys) - ms * 1.8, max(xs) + ms * 1.8, max(ys) + ms * 1.8))
    rng = random.Random(seed)
    for (x, y, s, kind, ang, k) in sorted(items, key=lambda it: it[2]):
        butterfly(L, x, y, s, rng, kind, ang, k)
    L.put(cv)


def float_seeds(cv, pts, seed=1):
    """pts: [(x, y, s)] - sementes de dandelion flutuando."""
    if not pts:
        return
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    ms = max(p[2] for p in pts)
    L = Layer(cv.W, cv.H, ss=2, bbox=(min(xs) - ms * 2, min(ys) - ms * 2, max(xs) + ms * 2, max(ys) + ms * 2.5))
    for (x, y, s) in pts:
        cv.glow(x, y - s * 0.5, s * 3.0, s * 3.0, (255, 236, 180), 0.22, 2.2)
        dandelion_seed(cv, x, y, s, L)
    L.put(cv)


# ===========================================================================
# CENA: THUMB 640x400 (capa do mapa - cena heroica mais rica)
# ===========================================================================
def build_thumb():
    W, H, S = 640, 400, 3
    cv = Canvas(W, H, (16, 44, 80))
    rng = random.Random(1907)
    sun_u, sun_v = 0.655, 0.205
    sx, sy = paint_sky(cv, 0.50, sun_u, sun_v, sun_r=1.0, seed=1)

    # cirros altos
    cirrus(cv, sx, sy, 0.20, 0.085, 0.62 * W, 0.15 * H, seed=3, color=(255, 206, 220), color2=(255, 164, 170), op=0.62, stretch=1.2)
    cirrus(cv, sx, sy, 0.50, 0.065, 0.42 * W, 0.10 * H, seed=4, color=(255, 232, 208), color2=(255, 186, 150), op=0.55, stretch=1.0, warm=0.5)
    cirrus(cv, sx, sy, 0.86, 0.105, 0.36 * W, 0.10 * H, seed=5, color=(255, 236, 190), color2=(255, 190, 120), op=0.6, stretch=1.0, warm=0.8)
    cirrus(cv, sx, sy, 0.36, 0.255, 0.44 * W, 0.075 * H, seed=6, color=(255, 222, 190), color2=(255, 170, 130), op=0.5, stretch=1.3, warm=0.3)

    # cumulos: longe -> perto
    cumulus(cv, sx, sy, 0.455, 0.115, 0.17 * W, 0.085 * H, seed=11, tone=0.36, op=0.84, lumps=15, base_fill=7, rim=0.7, haze=0.12)
    cumulus(cv, sx, sy, 0.895, 0.075, 0.16 * W, 0.080 * H, seed=12, tone=0.66, op=0.90, lumps=15, base_fill=7, rim=0.9, haze=0.06)
    cumulus(cv, sx, sy, 0.205, 0.185, 0.42 * W, 0.205 * H, seed=13, tone=0.50, op=0.96, lumps=30, base_fill=14, rim=0.85, haze=0.04, warm_glow=0.5)
    cumulus(cv, sx, sy, 0.055, 0.275, 0.23 * W, 0.115 * H, seed=14, tone=0.60, op=0.95, lumps=18, base_fill=9, rim=0.85, haze=0.04)
    cumulus(cv, sx, sy, 0.905, 0.275, 0.27 * W, 0.135 * H, seed=15, tone=1.0, op=0.96, lumps=22, base_fill=10, rim=1.0, warm_glow=1.0, haze=0.0)
    cumulus(cv, sx, sy, 0.545, 0.268, 0.20 * W, 0.070 * H, seed=16, tone=0.85, op=0.86, lumps=16, base_fill=8, rim=0.9, warm_glow=0.8, haze=0.06)
    # faixas de nuvens quentes rente ao horizonte
    cirrus(cv, sx, sy, 0.40, 0.345, 0.46 * W, 0.055 * H, seed=7, color=(255, 226, 178), color2=(255, 170, 120), op=0.55, stretch=1.8, warm=0.6)
    cirrus(cv, sx, sy, 0.76, 0.335, 0.40 * W, 0.050 * H, seed=8, color=(255, 222, 160), color2=(255, 150, 100), op=0.5, stretch=1.8, warm=0.9)
    # raios de sol e passaros
    god_rays(cv, sx, sy, 0.62 * H, strength=0.30, seed=21, n_rays=11, a0=0.30, a1=2.45, width=0.040, color=(255, 208, 138))
    draw_birds(cv, [(0.50, 0.085, 4.2, -0.12, 0.95), (0.545, 0.060, 3.2, 0.06, 0.80), (0.452, 0.058, 2.7, -0.2, 0.7),
                    (0.588, 0.108, 2.6, 0.12, 0.9), (0.418, 0.105, 2.3, -0.05, 0.8)], color=(48, 40, 62))

    # ---- colinas distantes ----
    crest_far = make_crest(W, 0.352, waves=[(0.010, 1.25, 0.4), (0.005, 2.9, 1.1)], bumps=[(0.43, 0.17, 0.045), (0.90, 0.14, 0.030)])
    paint_hill(cv, crest_far, [(0.30, (128, 162, 182)), (0.36, (108, 154, 164)), (0.46, (86, 142, 146))], seed=31, sun_u=sun_u,
               tex=dict(amp=0.22, px=0.16, oct=4), tex_stops=[(0.0, (70, 122, 150)), (0.5, (110, 158, 164)), (1.0, (160, 192, 170))],
               rim_color=(255, 232, 184), rim_strength=0.55, rim_w=0.0035, lit=0.38, shade_amt=0.20,
               fields=dict(amp=0.62, cw=0.10, ch=0.030, palette=FIELD_PAL, rows=0.6, hedge=0.42, soft=0.5, t0=0.004, t1=0.030, rim_fade=0.004),
               haze=(0.02, 0.06, (255, 222, 184), 0.32))
    # arvores distantes na crista distante
    far_trees = []
    for (u, hh_) in [(0.315, 0.040), (0.338, 0.034), (0.362, 0.044), (0.60, 0.038), (0.625, 0.044), (0.648, 0.034), (0.752, 0.030), (0.79, 0.034)]:
        far_trees.append((u * W, crest_at(crest_far, u) * H + 3, hh_ * H, 'round' if rng.random() < 0.6 else 'poplar'))
    draw_small_trees(cv, far_trees, seed=41, sun_right=True, ss=2)

    crest_mf = make_crest(W, 0.408, waves=[(0.013, 0.95, 2.1), (0.006, 2.4, 0.2)], bumps=[(0.80, 0.13, 0.036), (0.30, 0.15, 0.022)])
    paint_hill(cv, crest_mf, [(0.37, (156, 180, 122)), (0.44, (120, 164, 104)), (0.50, (92, 146, 98))], seed=32, sun_u=sun_u,
               tex=dict(amp=0.20, px=0.14, oct=4), lit=0.36, shade_amt=0.18, rim_color=(255, 236, 170), rim_strength=0.60, rim_w=0.0035,
               fields=dict(amp=0.80, cw=0.16, ch=0.047, palette=FIELD_PAL, rows=0.9, hedge=0.45, soft=0.6, t0=0.006, t1=0.040, fade=0.25, rim_fade=0.004),
               haze=(0.05, 0.07, (255, 226, 184), 0.26))
    paint_mist(cv, 0.458, 0.016, color=(255, 228, 186), strength=0.42, seed=33, feathers=3, cells=4)

    # ---- colina media: casinha, lago, arvores ----
    crest_mid = make_crest(W, 0.452, waves=[(0.016, 0.85, 2.5), (0.007, 2.2, 0.4)], bumps=[(0.475, 0.11, 0.030), (0.68, 0.10, 0.024)])
    paint_hill(cv, crest_mid, [(0.40, (138, 176, 100)), (0.48, (100, 156, 92)), (0.56, (76, 134, 86))], seed=34, sun_u=sun_u,
               tex=dict(amp=0.30, px=0.11, oct=5), tex_stops=HILL_TEX_TS, lit=0.36, shade_amt=0.22,
               rim_color=(255, 234, 160), rim_strength=0.62, rim_w=0.0038, haze=(0.08, 0.09, (255, 228, 188), 0.30))
    # lago refletindo o ceu
    paint_pond(cv, 0.485 * W, 0.518 * H, 0.108 * W, 0.030 * H, seed=35, sun=(sun_u, sun_v), sparkle=1.15, bank=(72, 118, 84))
    # casinha a esquerda do lago + fumaca
    draw_cottage(cv, 0.405 * W, 0.505 * H, 0.150 * H, sun_right=True, seed=36, smoke=True, smoke_drift=1.0, smoke_strength=0.9)
    # cerca e juncos
    draw_fence(cv, [(0.447 * W, 0.512 * H, 0.034 * H), (0.468 * W, 0.520 * H, 0.038 * H), (0.487 * W, 0.528 * H, 0.042 * H)], seed=37, sun_right=True)
    draw_reeds(cv, 0.578 * W, 0.530 * H, 0.040 * H, seed=38, n=5)
    draw_reeds(cv, 0.398 * W, 0.534 * H, 0.036 * H, seed=39, n=4)
    # arvores da colina media
    mid_trees = []
    for (u, hh_, kind) in [(0.325, 0.095, 'round'), (0.352, 0.070, 'round'), (0.608, 0.085, 'round'), (0.632, 0.060, 'poplar'), (0.705, 0.055, 'round')]:
        mid_trees.append((u * W, min(0.545, crest_at(crest_mid, u) + 0.070 + 0.02 * rng.random()) * H, hh_ * H, kind))
    draw_small_trees(cv, mid_trees, seed=42, sun_right=True, ss=2)

    # ---- prado principal ----
    crest_fg = make_crest(W, 0.575, waves=[(0.011, 1.05, 1.3), (0.005, 2.6, 0.4)],
                          bumps=[(0.705, 0.15, 0.088), (0.115, 0.16, 0.072)], dents=[(0.42, 0.17, 0.028)])
    meadow_thumb = dict(
        seed=51, tex_amp=0.085, tex_px=0.0135, patch_amp=0.24, patch_px=0.36,
        patch_stops=[(0.0, (34, 104, 80)), (0.42, (66, 138, 76)), (0.72, (104, 160, 80)), (1.0, (176, 182, 88))],
        stripes=dict(vx=0.5, vy=0.30, n=24, amp=0.034, phase=0.5),
        pools=[(0.66, 0.74, 0.22, 0.11, (76, 66, 16), 0.60), (0.36, 0.86, 0.16, 0.08, (50, 58, 14), 0.35)],
        shade_pools=[(0.24, 0.68, 0.14, 0.07, 0.36), (0.86, 0.60, 0.12, 0.07, 0.30), (0.50, 0.99, 0.30, 0.06, 0.26)],
        bottom_dark=0.16)
    paint_meadow(cv, crest_fg, [(0.46, (118, 168, 86)), (0.56, (86, 152, 78)), (0.70, (62, 136, 72)), (0.84, (46, 118, 66)), (1.0, (36, 100, 60))], **meadow_thumb)

    # ---- caminho de pedras ----
    draw_path(cv, [(0.322 * W, 0.672 * H, 0.011 * H), (0.338 * W, 0.725 * H, 0.026 * H), (0.385 * W, 0.795 * H, 0.050 * H),
                   (0.455 * W, 0.875 * H, 0.085 * H), (0.492 * W, 0.955 * H, 0.125 * H), (0.475 * W, 1.04 * H, 0.155 * H)],
              seed=61, base_dirt=(160, 122, 84))
    # tufos de fundo ao longo da crista do prado
    tufts_back = []
    for k in range(58):
        u = rng.uniform(-0.01, 1.01)
        v = crest_at(crest_fg, u) + rng.uniform(0.008, 0.05)
        tufts_back.append((u * W, v * H, rng.uniform(0.030, 0.052) * H, 7, rng.uniform(-0.2, 0.2)))
    # tufos nas laterais / base dos herois
    for k in range(40):
        side = rng.choice([-1, 1])
        u = 0.5 + side * rng.uniform(0.27, 0.5)
        v = rng.uniform(0.64, 0.97)
        tufts_back.append((u * W, v * H + rng.uniform(-3, 3), rng.uniform(0.030, 0.060) * H * (0.65 + 0.55 * (v - 0.6) / 0.4), 7, rng.uniform(-0.25, 0.25)))
    draw_tufts(cv, sorted(tufts_back, key=lambda t: t[1])[:70], seed=71, ss=S)

    # ---- herois ----
    draw_arch(cv, 0.305 * W, 0.702 * H, 0.245 * H, sun_right=True, seed=7, rune_glow=1.0)
    draw_oak(cv, 0.135 * W, 0.728 * H, 0.455 * H, sun_right=True, seed=11, spread=1.04, n_clumps=62)
    # moinho sobre o morrinho direito
    draw_windmill(cv, 0.705 * W, 0.606 * H, 0.315 * H, rot=0.34, sun_right=True, seed=5)
    # cerca descendo a direita
    draw_fence(cv, [(0.852 * W, 0.585 * H, 0.040 * H), (0.892 * W, 0.640 * H, 0.050 * H), (0.930 * W, 0.710 * H, 0.062 * H)], seed=9, sun_right=True)
    # tufos cobrindo a base dos herois
    base_tufts = []
    for (u0, v0, sp_) in [(0.135, 0.732, 0.34), (0.305, 0.708, 0.27), (0.705, 0.612, 0.26)]:
        for k in range(9):
            u = u0 + rng.uniform(-sp_, sp_) * 0.16
            base_tufts.append((u * W, (v0 + rng.uniform(-0.006, 0.018)) * H, rng.uniform(0.032, 0.058) * H, 8, rng.uniform(-0.2, 0.2)))
    draw_tufts(cv, base_tufts, seed=72, ss=S)

    # ---- canteiros de flores ----
    items = []
    D, SU, R, T, LV, BB, P, PU, CL = fl_daisy, fl_sunflower, fl_rose, fl_tulip, fl_lavender, fl_bluebell, fl_poppy, fl_dandelion, fl_clover

    def add(fn, u, v, s, tall=1.0, **kw):
        kw['_tall'] = tall
        items.append((fn, u * W, v * H, s * H, kw))

    # esquerda
    add(SU, 0.068, 0.900, 0.060, 2.2)
    add(SU, 0.188, 0.842, 0.047, 2.0)
    add(LV, 0.030, 0.775, 0.0115, 2.0, h=10.5, lean=0.05)
    add(LV, 0.226, 0.768, 0.0105, 2.0, h=9.5, lean=-0.04)
    add(LV, 0.155, 0.752, 0.0095, 2.0, h=9.0, lean=0.03)
    add(D, 0.128, 0.735, 0.024, 1.6)
    add(D, 0.205, 0.905, 0.028, 1.5)
    add(D, 0.040, 0.815, 0.024, 1.5)
    add(D, 0.108, 0.962, 0.030, 1.5)
    add(R, 0.118, 0.905, 0.044, 1.5, kind='pink')
    add(R, 0.236, 0.935, 0.034, 1.4, kind='cream')
    add(R, 0.016, 0.900, 0.030, 1.4, kind='peach')
    add(P, 0.058, 0.958, 0.032, 1.5)
    add(P, 0.205, 0.986, 0.030, 1.4)
    add(T, 0.062, 0.842, 0.019, 1.6, kind='rose')
    add(T, 0.145, 0.800, 0.016, 1.6, kind='gold')
    add(T, 0.262, 0.878, 0.017, 1.6, kind='red')
    add(BB, 0.028, 0.862, 0.011, 1.8, lean=-0.05)
    add(BB, 0.095, 0.882, 0.010, 1.8, lean=0.04)
    add(PU, 0.262, 0.815, 0.024, 1.6)
    add(PU, 0.090, 0.988, 0.022, 1.5, puff=False)
    add(CL, 0.075, 0.930, 0.016, 1.3)
    add(CL, 0.300, 0.945, 0.014, 1.3)
    # direita
    add(SU, 0.930, 0.865, 0.062, 2.2)
    add(SU, 0.842, 0.795, 0.044, 2.0)
    add(LV, 0.972, 0.782, 0.0115, 2.0, h=10.5, lean=-0.05)
    add(LV, 0.812, 0.752, 0.0095, 2.0, h=9.0, lean=0.04)
    add(LV, 0.895, 0.735, 0.0090, 2.0, h=8.5, lean=0.02)
    add(D, 0.795, 0.925, 0.028, 1.5)
    add(D, 0.975, 0.952, 0.030, 1.5)
    add(D, 0.880, 0.778, 0.024, 1.5)
    add(D, 0.652, 0.775, 0.022, 1.5)
    add(R, 0.868, 0.982, 0.040, 1.5, kind='peach')
    add(R, 0.985, 0.898, 0.030, 1.4, kind='pink')
    add(P, 0.952, 0.905, 0.033, 1.5)
    add(P, 0.800, 1.000, 0.028, 1.4)
    add(T, 0.828, 0.862, 0.020, 1.6, kind='gold')
    add(T, 0.902, 0.950, 0.018, 1.6, kind='rose')
    add(T, 0.766, 0.905, 0.017, 1.6, kind='white')
    add(BB, 0.985, 0.838, 0.011, 1.8, lean=-0.04)
    add(BB, 0.770, 0.842, 0.010, 1.8, lean=0.04)
    add(PU, 0.908, 0.752, 0.022, 1.6)
    add(CL, 0.815, 0.972, 0.015, 1.3)
    # centro (perto da borda inferior, emoldurando o caminho)
    add(D, 0.318, 1.002, 0.028, 1.4)
    add(T, 0.365, 0.978, 0.017, 1.6, kind='rose')
    add(D, 0.572, 0.990, 0.026, 1.4)
    add(P, 0.612, 0.972, 0.026, 1.4)
    add(T, 0.648, 1.010, 0.017, 1.5, kind='gold')
    add(CL, 0.388, 1.010, 0.014, 1.3)
    draw_flower_bed(cv, items, sun_right=True, seed=81, ss=S)

    # pedrinhas e cogumelos
    det = []
    for (u, v, s, k) in [(0.213, 0.900, 0.024, 'red'), (0.236, 0.918, 0.015, 'red'), (0.790, 0.896, 0.022, 'brown'), (0.772, 0.912, 0.014, 'red'),
                         (0.064, 0.985, 0.016, 'pebble'), (0.290, 0.965, 0.013, 'pebble'), (0.672, 0.935, 0.012, 'pebble'), (0.958, 0.985, 0.015, 'pebble')]:
        det.append((k if k in ('red', 'brown') else 'pebble', u * W, v * H, s * H, k))
    draw_ground_details(cv, det, seed=85, ss=S)

    # folhas grandes nos cantos inferiores
    leaves = []
    for (u, v, ln, ang, tone, curve) in [(-0.005, 1.03, 0.34, -0.50, 0.55, 0.10), (0.030, 1.035, 0.31, -0.86, 0.35, 0.12), (0.075, 1.035, 0.27, -1.12, 0.65, 0.08),
                                         (0.000, 0.955, 0.22, -1.30, 0.30, 0.10),
                                         (1.005, 1.03, 0.34, math.pi + 0.50, 0.58, -0.10), (0.965, 1.035, 0.31, math.pi + 0.86, 0.40, -0.12),
                                         (0.918, 1.035, 0.27, math.pi + 1.12, 0.68, -0.08), (1.000, 0.955, 0.22, math.pi + 1.30, 0.32, -0.10),
                                         (0.325, 1.03, 0.19, -1.05, 0.50, 0.08), (0.660, 1.035, 0.20, math.pi + 1.05, 0.52, -0.08)]:
        leaves.append((u * W, v * H, ln * H, ang, tone, curve))
    draw_big_leaves(cv, leaves, seed=87, ss=S)

    # laminas altas em primeiro plano (cantos)
    front_t = []
    for (u0, v0, s0, cnt, lean) in [(0.015, 1.01, 0.115, 9, 0.10), (0.075, 1.02, 0.10, 8, 0.0), (0.255, 1.02, 0.085, 8, -0.05),
                                    (0.985, 1.01, 0.115, 9, -0.10), (0.925, 1.02, 0.10, 8, 0.0), (0.745, 1.02, 0.085, 8, 0.05),
                                    (0.345, 1.02, 0.070, 6, 0.0), (0.655, 1.02, 0.070, 6, 0.0)]:
        for k in range(cnt):
            u = u0 + rng.uniform(-0.045, 0.045)
            v = v0 + rng.uniform(-0.02, 0.015)
            front_t.append((u * W, v * H, s0 * H * rng.uniform(0.7, 1.1), 6, lean + rng.uniform(-0.14, 0.14)))
    draw_tufts(cv, front_t, seed=89, ss=S)

    # ---- borboletas ----
    draw_butterflies(cv, [(0.372 * W, 0.612 * H, 0.054 * H, 'monarch', -0.36, 0.88),
                          (0.638 * W, 0.472 * H, 0.032 * H, 'morpho', 0.30, 0.86),
                          (0.255 * W, 0.560 * H, 0.036 * H, 'peach', -0.22, 0.84),
                          (0.826 * W, 0.705 * H, 0.032 * H, 'lilac', 0.42, 0.86)], seed=91, ss=S)

    # ---- atmosfera ----
    for (u, v, r, st) in [(0.03, 0.86, 0.050, 0.16), (0.96, 0.93, 0.055, 0.15), (0.245, 0.955, 0.040, 0.12), (0.78, 0.97, 0.045, 0.13),
                          (0.08, 0.70, 0.035, 0.11), (0.90, 0.72, 0.040, 0.12)]:
        draw_bokeh(cv, u * W, v * H, r * H, (255, 220, 150), st, ring_w=0.18, solid=0.35)
    pollen_pts = []
    for k in range(30):
        u = rng.uniform(0.01, 0.99)
        v = rng.uniform(0.50, 0.97)
        if 0.24 < u < 0.76 and 0.56 < v < 0.84 and rng.random() < 0.72:
            continue
        pollen_pts.append((u, v, rng.uniform(0.0014, 0.0032) * H, rng.uniform(0.55, 1.0)))
    atmosphere_pollen(cv, pollen_pts, seed=93)
    float_seeds(cv, [(0.300 * W, 0.690 * H, 0.013 * H), (0.655 * W, 0.560 * H, 0.011 * H), (0.545 * W, 0.690 * H, 0.012 * H)], seed=95)
    screen_veil(cv, sx, sy, 0.62 * W, 0.55 * H, (255, 208, 140), 0.14, 1.0)

    return finish_image(cv, bloom=0.27, bloom_thr=0.70, bloom_sigma=0.020, contrast=0.09, sat=1.13, warm=0.03,
                        vignette=0.20, vig_cy=0.52, grain=1.2, seed=44, clarity=0.10)



# ===========================================================================
# CENA: LOBBY 1920x1080
# ===========================================================================
def _fl_add(items, fn, u, v, W, H, s, tall=1.0, **kw):
    kw['_tall'] = tall
    items.append((fn, u * W, v * H, s * H, kw))


def _long_road(cv, W, H, knots_uv, seed, base_dirt=(150, 116, 84), cobble=True):
    draw_path(cv, [(u * W, v * H, hw * H) for (u, v, hw) in knots_uv], seed=seed, base_dirt=base_dirt, cobble=cobble)


def _tuft_band(crest, rng, W, H, n, v0=0.006, v1=0.05, s0=0.028, s1=0.05, u_lo=-0.01, u_hi=1.01):
    out = []
    for k in range(n):
        u = rng.uniform(u_lo, u_hi)
        v = crest_at(crest, u) + rng.uniform(v0, v1)
        out.append((u * W, v * H, rng.uniform(s0, s1) * H, 7, rng.uniform(-0.2, 0.2)))
    return out


def build_lobby():
    W, H, S = 1920, 1080, 2
    cv = Canvas(W, H, (16, 44, 80))
    rng = random.Random(2901)
    sun_u, sun_v = 0.715, 0.235
    sx, sy = paint_sky(cv, 0.53, sun_u, sun_v, sun_r=0.78, seed=1)

    # cirros
    cirrus(cv, sx, sy, 0.20, 0.085, 0.58 * W, 0.13 * H, seed=3, color=(255, 208, 218), color2=(255, 166, 168), op=0.55, stretch=1.2)
    cirrus(cv, sx, sy, 0.50, 0.062, 0.42 * W, 0.085 * H, seed=4, color=(255, 232, 206), color2=(255, 188, 150), op=0.52, stretch=1.1, warm=0.5)
    cirrus(cv, sx, sy, 0.885, 0.095, 0.34 * W, 0.085 * H, seed=5, color=(255, 236, 190), color2=(255, 190, 118), op=0.6, stretch=1.0, warm=0.9)
    cirrus(cv, sx, sy, 0.33, 0.36, 0.42 * W, 0.06 * H, seed=6, color=(255, 224, 190), color2=(255, 170, 128), op=0.46, stretch=1.5, warm=0.4)

    # cumulos
    cumulus(cv, sx, sy, 0.455, 0.115, 0.16 * W, 0.075 * H, seed=11, tone=0.36, op=0.82, lumps=16, base_fill=7, rim=0.7, haze=0.16)
    cumulus(cv, sx, sy, 0.94, 0.075, 0.14 * W, 0.068 * H, seed=12, tone=0.62, op=0.86, lumps=16, base_fill=7, rim=0.9, haze=0.12)
    cumulus(cv, sx, sy, 0.165, 0.215, 0.43 * W, 0.195 * H, seed=13, tone=0.50, op=0.96, lumps=34, base_fill=15, rim=0.85, haze=0.04, warm_glow=0.45)
    cumulus(cv, sx, sy, 0.035, 0.33, 0.20 * W, 0.10 * H, seed=14, tone=0.60, op=0.94, lumps=18, base_fill=9, rim=0.85, haze=0.05)
    cumulus(cv, sx, sy, 0.905, 0.325, 0.27 * W, 0.125 * H, seed=15, tone=1.0, op=0.96, lumps=24, base_fill=11, rim=1.0, warm_glow=1.0, haze=0.0)
    cumulus(cv, sx, sy, 0.60, 0.375, 0.17 * W, 0.052 * H, seed=16, tone=0.86, op=0.86, lumps=15, base_fill=7, rim=0.9, warm_glow=0.8, haze=0.08)
    cirrus(cv, sx, sy, 0.39, 0.42, 0.44 * W, 0.045 * H, seed=7, color=(255, 226, 178), color2=(255, 170, 120), op=0.52, stretch=1.9, warm=0.6)
    cirrus(cv, sx, sy, 0.77, 0.41, 0.38 * W, 0.042 * H, seed=8, color=(255, 222, 160), color2=(255, 150, 100), op=0.5, stretch=1.9, warm=0.9)
    god_rays(cv, sx, sy, 0.60 * H, strength=0.26, seed=21, n_rays=12, a0=0.30, a1=2.45, width=0.038, color=(255, 208, 138))
    draw_birds(cv, [(0.40, 0.105, 6.4, -0.12, 0.95), (0.445, 0.078, 5.0, 0.06, 0.80), (0.365, 0.072, 4.2, -0.2, 0.7),
                    (0.482, 0.118, 4.0, 0.12, 0.9), (0.342, 0.118, 3.4, -0.05, 0.8), (0.515, 0.092, 3.0, 0.1, 0.85)], color=(48, 40, 62))

    # ---- colinas distantes ----
    crest_far = make_crest(W, 0.442, waves=[(0.009, 1.25, 0.4), (0.0045, 2.9, 1.1)], bumps=[(0.43, 0.17, 0.030), (0.91, 0.14, 0.028)])
    paint_hill(cv, crest_far, [(0.36, (126, 162, 180)), (0.42, (104, 152, 162)), (0.50, (88, 142, 134))], seed=31, sun_u=sun_u,
               tex=dict(amp=0.30, px=0.07, oct=4), tex_stops=[(0.0, (68, 120, 148)), (0.5, (104, 154, 158)), (1.0, (166, 196, 164))],
               rim_color=(255, 232, 184), rim_strength=0.62, rim_w=0.0022, lit=0.40, shade_amt=0.24,
               fields=dict(amp=0.66, cw=0.072, ch=0.026, palette=FIELD_PAL, rows=0.7, hedge=0.42, soft=0.6, t0=0.003, t1=0.018, rim_fade=0.006),
               haze=(0.015, 0.06, (255, 222, 184), 0.26))
    far_trees = []
    for (u, hh_) in [(0.26, 0.030), (0.28, 0.026), (0.30, 0.034), (0.60, 0.028), (0.622, 0.033), (0.645, 0.025),
                     (0.92, 0.028), (0.94, 0.032), (0.50, 0.026), (0.525, 0.031)]:
        far_trees.append((u * W, crest_at(crest_far, u) * H + 5, hh_ * H, 'round' if rng.random() < 0.6 else 'poplar'))
    draw_small_trees(cv, far_trees, seed=41, sun_right=True, ss=2)

    crest_mf = make_crest(W, 0.482, waves=[(0.011, 0.95, 2.1), (0.005, 2.4, 0.2)], bumps=[(0.82, 0.13, 0.034), (0.27, 0.15, 0.022)])
    paint_hill(cv, crest_mf, [(0.44, (156, 180, 122)), (0.50, (120, 164, 104)), (0.56, (92, 146, 98))], seed=32, sun_u=sun_u,
               tex=dict(amp=0.20, px=0.09, oct=4), lit=0.36, shade_amt=0.18, rim_color=(255, 236, 170), rim_strength=0.60, rim_w=0.0022,
               fields=dict(amp=0.86, cw=0.105, ch=0.040, palette=FIELD_PAL, rows=1.0, hedge=0.46, soft=0.7, t0=0.004, t1=0.024, fade=0.12, rim_fade=0.006),
               haze=(0.05, 0.07, (255, 226, 184), 0.20))
    paint_mist(cv, 0.530, 0.007, color=(255, 230, 190), strength=0.34, seed=33, feathers=2, cells=4)

    # ---- colina media: casinha, lago, arvores ----
    crest_mid = make_crest(W, 0.535, waves=[(0.013, 0.85, 2.5), (0.006, 2.2, 0.4)], bumps=[(0.47, 0.11, 0.030), (0.67, 0.10, 0.024), (0.13, 0.13, 0.026)])
    paint_hill(cv, crest_mid, [(0.48, (138, 176, 100)), (0.56, (100, 156, 92)), (0.64, (76, 134, 86))], seed=34, sun_u=sun_u,
               tex=dict(amp=0.30, px=0.07, oct=5), tex_stops=HILL_TEX_TS, lit=0.36, shade_amt=0.22,
               rim_color=(255, 234, 160), rim_strength=0.62, rim_w=0.0024, haze=(0.08, 0.08, (255, 228, 188), 0.22))
    paint_pond(cv, 0.468 * W, 0.590 * H, 0.108 * W, 0.026 * H, seed=35, sun=(sun_u, sun_v), sparkle=1.2, bank=(72, 118, 84))
    draw_cottage(cv, 0.598 * W, 0.586 * H, 0.135 * H, sun_right=True, seed=36, smoke=True, smoke_drift=1.0, smoke_strength=0.9)
    draw_fence(cv, [(0.652 * W, 0.598 * H, 0.030 * H), (0.675 * W, 0.607 * H, 0.034 * H), (0.696 * W, 0.617 * H, 0.038 * H)], seed=37, sun_right=True)
    draw_reeds(cv, 0.572 * W, 0.600 * H, 0.034 * H, seed=38, n=5)
    draw_reeds(cv, 0.366 * W, 0.603 * H, 0.030 * H, seed=39, n=4)
    mid_trees = []
    for (u, hh_, kind, off) in [(0.292, 0.085, 'round', 0.062), (0.318, 0.062, 'round', 0.070), (0.272, 0.056, 'poplar', 0.068),
                                 (0.662, 0.078, 'round', 0.066), (0.686, 0.054, 'poplar', 0.070), (0.722, 0.058, 'round', 0.058),
                                 (0.746, 0.044, 'round', 0.050)]:
        mid_trees.append((u * W, min(0.635, crest_at(crest_mid, u) + off) * H, hh_ * H, kind))
    draw_small_trees(cv, mid_trees, seed=42, sun_right=True, ss=2)

    # ---- prado principal ----
    crest_fg = make_crest(W, 0.615, waves=[(0.010, 1.05, 1.3), (0.0045, 2.6, 0.4)],
                          bumps=[(0.825, 0.13, 0.085), (0.115, 0.15, 0.070)], dents=[(0.46, 0.16, 0.030)])
    paint_meadow(cv, crest_fg, [(0.52, (118, 168, 86)), (0.62, (86, 152, 78)), (0.74, (62, 136, 72)), (0.87, (46, 118, 66)), (1.0, (36, 100, 60))],
                 seed=51, tex_amp=0.085, tex_px=0.0062, patch_amp=0.24, patch_px=0.20,
                 patch_stops=[(0.0, (34, 104, 80)), (0.42, (66, 138, 76)), (0.72, (104, 160, 80)), (1.0, (176, 182, 88))],
                 stripes=dict(vx=0.42, vy=0.585, n=30, amp=0.032, phase=0.5),
                 pools=[(0.50, 0.70, 0.16, 0.08, (76, 66, 16), 0.55), (0.66, 0.62, 0.10, 0.05, (76, 66, 16), 0.45),
                        (0.30, 0.82, 0.12, 0.07, (50, 58, 14), 0.35)],
                 shade_pools=[(0.135, 0.70, 0.11, 0.07, 0.36), (0.86, 0.62, 0.10, 0.07, 0.34), (0.50, 0.995, 0.30, 0.06, 0.26),
                              (0.22, 0.62, 0.06, 0.04, 0.26)],
                 bottom_dark=0.16)

    # ---- caminho ----
    _long_road(cv, W, H, [(0.243, 0.700, 0.006), (0.250, 0.745, 0.014), (0.266, 0.800, 0.028), (0.300, 0.875, 0.050),
                          (0.352, 0.955, 0.078), (0.398, 1.035, 0.102)], seed=61, base_dirt=(160, 122, 84))

    # tufos ao longo da crista do prado
    tufts = _tuft_band(crest_fg, rng, W, H, 96, 0.006, 0.045, 0.026, 0.040)
    for k in range(64):
        u = rng.uniform(-0.01, 1.01)
        v = crest_at(crest_fg, u) + rng.uniform(0.05, 0.30)
        tufts.append((u * W, v * H, rng.uniform(0.026, 0.044) * H * (0.75 + 0.5 * (v - 0.6) / 0.4), 7, rng.uniform(-0.25, 0.25)))
    draw_tufts(cv, sorted(tufts, key=lambda t: t[1]), seed=71, ss=S)

    # ---- herois ----
    draw_arch(cv, 0.245 * W, 0.700 * H, 0.262 * H, sun_right=True, seed=7, rune_glow=1.0)
    draw_oak(cv, 0.095 * W, 0.738 * H, 0.525 * H, sun_right=True, seed=11, spread=1.02, n_clumps=78)
    draw_windmill(cv, 0.825 * W, 0.607 * H, 0.235 * H, rot=0.34, sun_right=True, seed=5)
    draw_fence(cv, [(0.932 * W, 0.560 * H, 0.030 * H), (0.958 * W, 0.606 * H, 0.038 * H), (0.985 * W, 0.664 * H, 0.048 * H)], seed=9, sun_right=True)

    base_tufts = []
    for (u0, v0, sp_, sd) in [(0.095, 0.744, 0.085, 101), (0.245, 0.706, 0.052, 102), (0.825, 0.613, 0.060, 103), (0.598, 0.592, 0.045, 104)]:
        r2 = random.Random(sd)
        for k in range(14):
            u = u0 + r2.uniform(-sp_, sp_)
            base_tufts.append((u * W, (v0 + r2.uniform(-0.005, 0.020)) * H, r2.uniform(0.030, 0.052) * H, 8, r2.uniform(-0.2, 0.2)))
    draw_tufts(cv, base_tufts, seed=72, ss=S)

    # ---- flores: cantos inferiores e bordas ----
    items = []
    D, SU, R, T, LV, BB, P, PU, CL = fl_daisy, fl_sunflower, fl_rose, fl_tulip, fl_lavender, fl_bluebell, fl_poppy, fl_dandelion, fl_clover
    A = lambda fn, u, v, s, tall=1.0, **kw: _fl_add(items, fn, u, v, W, H, s, tall, **kw)
    # esquerda (canto inferior)
    A(SU, 0.048, 0.900, 0.062, 2.2)
    A(SU, 0.142, 0.870, 0.050, 2.0)
    A(R, 0.104, 0.955, 0.046, 1.5, kind='pink')
    A(R, 0.020, 0.972, 0.034, 1.4, kind='cream')
    A(R, 0.165, 0.985, 0.036, 1.4, kind='peach')
    A(P, 0.062, 0.995, 0.032, 1.5)
    A(P, 0.185, 0.932, 0.028, 1.4)
    A(D, 0.028, 0.850, 0.026, 1.5)
    A(D, 0.080, 0.812, 0.023, 1.5)
    A(D, 0.128, 0.930, 0.028, 1.5)
    A(D, 0.200, 0.965, 0.026, 1.5)
    A(D, 0.168, 0.800, 0.021, 1.5)
    A(T, 0.150, 0.845, 0.020, 1.6, kind='gold')
    A(T, 0.040, 0.830, 0.018, 1.6, kind='rose')
    A(T, 0.112, 0.902, 0.019, 1.6, kind='red')
    A(LV, 0.014, 0.790, 0.0115, 2.0, h=10.5, lean=0.04)
    A(LV, 0.170, 0.772, 0.0105, 2.0, h=9.5, lean=-0.04)
    A(LV, 0.212, 0.842, 0.0095, 2.0, h=9.0, lean=0.03)
    A(BB, 0.060, 0.790, 0.011, 1.8, lean=-0.05)
    A(BB, 0.198, 0.898, 0.010, 1.8, lean=0.04)
    A(PU, 0.030, 0.905, 0.024, 1.6)
    A(PU, 0.192, 1.005, 0.022, 1.5, puff=False)
    A(CL, 0.152, 1.010, 0.015, 1.3)
    A(CL, 0.075, 0.840, 0.014, 1.3)
    # direita (canto inferior)
    A(SU, 0.952, 0.900, 0.062, 2.2)
    A(SU, 0.858, 0.862, 0.048, 2.0)
    A(R, 0.900, 0.958, 0.046, 1.5, kind='peach')
    A(R, 0.985, 0.965, 0.034, 1.4, kind='pink')
    A(R, 0.838, 0.990, 0.036, 1.4, kind='cream')
    A(P, 0.878, 0.995, 0.032, 1.5)
    A(P, 0.972, 0.865, 0.030, 1.4)
    A(D, 0.990, 0.812, 0.025, 1.5)
    A(D, 0.932, 0.842, 0.024, 1.5)
    A(D, 0.845, 0.930, 0.028, 1.5)
    A(D, 0.795, 0.962, 0.026, 1.5)
    A(D, 0.822, 0.800, 0.021, 1.5)
    A(T, 0.822, 0.852, 0.020, 1.6, kind='gold')
    A(T, 0.928, 0.895, 0.019, 1.6, kind='rose')
    A(T, 0.872, 0.912, 0.018, 1.6, kind='white')
    A(LV, 0.984, 0.760, 0.0115, 2.0, h=10.5, lean=-0.04)
    A(LV, 0.836, 0.752, 0.0105, 2.0, h=9.5, lean=0.04)
    A(LV, 0.790, 0.832, 0.0095, 2.0, h=9.0, lean=-0.03)
    A(BB, 0.950, 0.792, 0.011, 1.8, lean=-0.04)
    A(BB, 0.808, 0.905, 0.010, 1.8, lean=0.04)
    A(PU, 0.962, 0.822, 0.022, 1.6)
    A(PU, 0.808, 1.005, 0.022, 1.5, puff=False)
    A(CL, 0.862, 1.010, 0.015, 1.3)
    A(CL, 0.935, 0.836, 0.014, 1.3)
    # pequenos acentos no centro (borda inferior e junto ao caminho)
    A(D, 0.270, 0.995, 0.024, 1.4)
    A(T, 0.322, 1.000, 0.018, 1.6, kind='rose')
    A(D, 0.452, 0.988, 0.022, 1.4)
    A(P, 0.510, 0.998, 0.024, 1.4)
    A(T, 0.562, 1.000, 0.017, 1.5, kind='gold')
    A(D, 0.618, 0.972, 0.022, 1.4)
    A(D, 0.726, 0.985, 0.024, 1.4)
    A(CL, 0.700, 1.000, 0.014, 1.3)
    A(CL, 0.410, 1.000, 0.014, 1.3)
    draw_flower_bed(cv, items, sun_right=True, seed=81, ss=S)

    det = []
    for (u, v, s, k) in [(0.188, 0.968, 0.022, 'red'), (0.206, 0.985, 0.014, 'red'), (0.816, 0.990, 0.022, 'brown'), (0.800, 1.002, 0.014, 'red'),
                         (0.044, 0.978, 0.015, 'pebble'), (0.230, 0.940, 0.012, 'pebble'), (0.766, 0.946, 0.012, 'pebble'), (0.956, 0.962, 0.016, 'pebble'),
                         (0.105, 0.866, 0.012, 'pebble'), (0.908, 0.872, 0.012, 'pebble')]:
        det.append((k if k in ('red', 'brown') else 'pebble', u * W, v * H, s * H, k))
    draw_ground_details(cv, det, seed=85, ss=S)

    leaves = []
    for (u, v, ln, ang, tone, curve) in [(-0.004, 1.03, 0.36, -0.50, 0.55, 0.10), (0.034, 1.035, 0.33, -0.86, 0.35, 0.12), (0.076, 1.035, 0.29, -1.12, 0.65, 0.08),
                                         (0.000, 0.960, 0.24, -1.30, 0.30, 0.10), (0.118, 1.04, 0.22, -1.24, 0.48, 0.08),
                                         (1.004, 1.03, 0.36, math.pi + 0.50, 0.58, -0.10), (0.966, 1.035, 0.33, math.pi + 0.86, 0.40, -0.12),
                                         (0.924, 1.035, 0.29, math.pi + 1.12, 0.68, -0.08), (1.000, 0.960, 0.24, math.pi + 1.30, 0.32, -0.10),
                                         (0.882, 1.04, 0.22, math.pi + 1.24, 0.50, -0.08),
                                         (0.275, 1.03, 0.17, -1.10, 0.50, 0.08), (0.735, 1.035, 0.18, math.pi + 1.10, 0.52, -0.08)]:
        leaves.append((u * W, v * H, ln * H, ang, tone, curve))
    draw_big_leaves(cv, leaves, seed=87, ss=S)

    front_t = []
    for (u0, v0, s0, cnt, lean) in [(0.012, 1.01, 0.100, 10, 0.10), (0.090, 1.02, 0.090, 9, 0.0), (0.240, 1.02, 0.075, 8, -0.05), (0.300, 1.02, 0.060, 6, 0.0),
                                    (0.988, 1.01, 0.100, 10, -0.10), (0.910, 1.02, 0.090, 9, 0.0), (0.762, 1.02, 0.075, 8, 0.05), (0.700, 1.02, 0.060, 6, 0.0),
                                    (0.430, 1.03, 0.050, 5, 0.0), (0.560, 1.03, 0.050, 5, 0.0)]:
        for k in range(cnt):
            u = u0 + rng.uniform(-0.032, 0.032)
            v = v0 + rng.uniform(-0.016, 0.012)
            front_t.append((u * W, v * H, s0 * H * rng.uniform(0.7, 1.1), 6, lean + rng.uniform(-0.14, 0.14)))
    draw_tufts(cv, front_t, seed=89, ss=S)

    # ---- borboletas ----
    draw_butterflies(cv, [(0.352 * W, 0.668 * H, 0.034 * H, 'monarch', -0.34, 0.88),
                          (0.668 * W, 0.572 * H, 0.028 * H, 'morpho', 0.30, 0.86),
                          (0.196 * W, 0.596 * H, 0.030 * H, 'peach', -0.22, 0.84),
                          (0.908 * W, 0.724 * H, 0.032 * H, 'lilac', 0.42, 0.86)], seed=91, ss=S)

    # ---- atmosfera ----
    for (u, v, r, st) in [(0.03, 0.86, 0.050, 0.15), (0.96, 0.90, 0.055, 0.14), (0.245, 0.94, 0.040, 0.11), (0.80, 0.955, 0.045, 0.12),
                          (0.60, 0.905, 0.036, 0.09), (0.08, 0.72, 0.032, 0.10), (0.91, 0.74, 0.038, 0.11)]:
        draw_bokeh(cv, u * W, v * H, r * H, (255, 220, 150), st, ring_w=0.18, solid=0.35)
    pollen_pts = []
    for k in range(46):
        u = rng.uniform(0.01, 0.99)
        v = rng.uniform(0.58, 0.97)
        if 0.30 < u < 0.70 and 0.64 < v < 0.92 and rng.random() < 0.75:
            continue
        pollen_pts.append((u, v, rng.uniform(0.0010, 0.0022) * H, rng.uniform(0.55, 1.0)))
    atmosphere_pollen(cv, pollen_pts, seed=93)
    float_seeds(cv, [(0.243 * W, 0.800 * H, 0.010 * H), (0.585 * W, 0.690 * H, 0.009 * H), (0.470 * W, 0.800 * H, 0.010 * H)], seed=95)
    screen_veil(cv, sx, sy, 0.68 * W, 0.60 * H, (255, 208, 140), 0.10, 1.0)

    return finish_image(cv, bloom=0.27, bloom_thr=0.70, bloom_sigma=0.020, contrast=0.09, sat=1.13, warm=0.03,
                        vignette=0.20, vig_cy=0.52, grain=1.1, seed=45, clarity=0.10)



# ===========================================================================
# CENA: MATCH ULTRAWIDE 2048x864 (21:9, mesmo padrao da Arena Voltaica)
# Centro liso para o tabuleiro; herois nas laterais visiveis em 16:9
# (0,125..0,875 da arte) e cenario extra nas pontas para monitores 21:9.
# As flores do canto inferior viram camadas RGBA animadas no #mapFx
# (fx/meadow-sway-wide-l.webp / -r.webp) e as borboletas saem da arte
# (passam a voar no cenario pelo MapFx).
# ===========================================================================
WIDE_GRADE = dict(contrast=0.085, sat=1.12, warm=0.03, vignette=0.15, vig_cy=0.50)
PORTRAIT_GRADE = dict(contrast=0.085, sat=1.12, warm=0.03, vignette=0.20, vig_cy=0.52)


def build_wide():
    W, H, S = 2048, 864, 2
    cv = Canvas(W, H, (16, 44, 80))
    rng = random.Random(3901)
    sun_u, sun_v = 0.848, 0.070
    sx, sy = paint_sky(cv, 0.385, sun_u, sun_v, sun_r=0.68, seed=1)

    # cirros
    cirrus(cv, sx, sy, 0.240, 0.070, 0.50 * W, 0.110 * H, seed=3, color=(255, 208, 218), color2=(255, 166, 168), op=0.55, stretch=1.3)
    cirrus(cv, sx, sy, 0.490, 0.050, 0.36 * W, 0.070 * H, seed=4, color=(255, 232, 206), color2=(255, 188, 150), op=0.52, stretch=1.1, warm=0.5)
    cirrus(cv, sx, sy, 0.700, 0.185, 0.24 * W, 0.064 * H, seed=5, color=(255, 236, 190), color2=(255, 190, 118), op=0.6, stretch=1.0, warm=0.9)
    cirrus(cv, sx, sy, 0.400, 0.292, 0.40 * W, 0.046 * H, seed=6, color=(255, 224, 190), color2=(255, 170, 128), op=0.46, stretch=1.6, warm=0.4)

    # cumulos
    cumulus(cv, sx, sy, 0.430, 0.092, 0.145 * W, 0.074 * H, seed=11, tone=0.36, op=0.82, lumps=16, base_fill=7, rim=0.7, haze=0.18)
    cumulus(cv, sx, sy, 0.612, 0.078, 0.125 * W, 0.064 * H, seed=12, tone=0.58, op=0.86, lumps=15, base_fill=7, rim=0.85, haze=0.14)
    cumulus(cv, sx, sy, 0.075, 0.195, 0.255 * W, 0.185 * H, seed=13, tone=0.50, op=0.96, lumps=30, base_fill=14, rim=0.85, haze=0.04, warm_glow=0.45)
    cumulus(cv, sx, sy, -0.005, 0.285, 0.130 * W, 0.105 * H, seed=14, tone=0.60, op=0.94, lumps=18, base_fill=9, rim=0.85, haze=0.05)
    cumulus(cv, sx, sy, 0.982, 0.232, 0.175 * W, 0.130 * H, seed=15, tone=1.0, op=0.96, lumps=22, base_fill=10, rim=1.0, warm_glow=1.0, haze=0.0)
    cumulus(cv, sx, sy, 0.290, 0.250, 0.140 * W, 0.072 * H, seed=16, tone=0.80, op=0.88, lumps=18, base_fill=8, rim=0.9, warm_glow=0.7, haze=0.10)
    cumulus(cv, sx, sy, 0.548, 0.292, 0.120 * W, 0.050 * H, seed=17, tone=0.86, op=0.80, lumps=14, base_fill=7, rim=0.9, warm_glow=0.8, haze=0.12)
    cirrus(cv, sx, sy, 0.470, 0.318, 0.40 * W, 0.038 * H, seed=7, color=(255, 226, 178), color2=(255, 170, 120), op=0.50, stretch=2.0, warm=0.6)
    cirrus(cv, sx, sy, 0.705, 0.308, 0.22 * W, 0.036 * H, seed=8, color=(255, 222, 160), color2=(255, 150, 100), op=0.48, stretch=1.9, warm=0.9)
    # raios de sol: animados aditivamente no #mapFx (fx.sun em shared/maps.js);
    # o JPG guarda so o disco/halo do sol pintado em paint_sky().
    draw_birds(cv, [(0.300, 0.105, 5.0, -0.12, 0.95), (0.334, 0.082, 4.0, 0.06, 0.80), (0.270, 0.074, 3.3, -0.2, 0.7),
                    (0.372, 0.112, 3.0, 0.12, 0.9), (0.245, 0.112, 2.7, -0.05, 0.8), (0.520, 0.140, 2.9, 0.1, 0.85),
                    (0.548, 0.122, 2.3, -0.1, 0.8), (0.668, 0.062, 2.7, 0.08, 0.85)], color=(48, 40, 62))

    # ---- colinas distantes (faixa fina no horizonte) ----
    crest_far = make_crest(W, 0.326, waves=[(0.006, 1.25, 0.4), (0.003, 2.9, 1.1)],
                           bumps=[(0.16, 0.13, 0.020), (0.50, 0.16, 0.024), (0.82, 0.09, 0.030)])
    paint_hill(cv, crest_far, [(0.24, (126, 162, 180)), (0.29, (104, 152, 162)), (0.34, (88, 142, 134))], seed=31, sun_u=sun_u,
               tex=dict(amp=0.30, px=0.05, oct=4), tex_stops=[(0.0, (68, 120, 148)), (0.5, (104, 154, 158)), (1.0, (166, 196, 164))],
               rim_color=(255, 232, 184), rim_strength=0.62, rim_w=0.0026, lit=0.40, shade_amt=0.24,
               fields=dict(amp=0.66, cw=0.068, ch=0.024, palette=FIELD_PAL, rows=0.7, hedge=0.42, soft=0.7, t0=0.003, t1=0.014, rim_fade=0.005),
               haze=(0.010, 0.05, (255, 222, 184), 0.26))
    far_trees = []
    for (u, hh_) in [(0.075, 0.022), (0.095, 0.027), (0.115, 0.021), (0.345, 0.022), (0.370, 0.027), (0.395, 0.021),
                     (0.565, 0.023), (0.585, 0.027), (0.605, 0.020), (0.690, 0.022), (0.712, 0.026),
                     (0.905, 0.024), (0.928, 0.028), (0.952, 0.022)]:
        far_trees.append((u * W, crest_at(crest_far, u) * H + 0.005 * H, hh_ * H, 'round' if rng.random() < 0.6 else 'poplar'))
    draw_small_trees(cv, far_trees, seed=41, sun_right=True, ss=2)

    crest_mf = make_crest(W, 0.350, waves=[(0.008, 0.95, 2.1), (0.0035, 2.4, 0.2)],
                          bumps=[(0.27, 0.14, 0.014), (0.56, 0.12, 0.016), (0.90, 0.09, 0.022), (0.045, 0.11, 0.018)])
    paint_hill(cv, crest_mf, [(0.29, (156, 180, 122)), (0.33, (120, 164, 104)), (0.37, (92, 146, 98))], seed=32, sun_u=sun_u,
               tex=dict(amp=0.20, px=0.08, oct=4), lit=0.36, shade_amt=0.18, rim_color=(255, 236, 170), rim_strength=0.60, rim_w=0.0026,
               fields=dict(amp=0.88, cw=0.105, ch=0.040, palette=FIELD_PAL, rows=1.0, hedge=0.46, soft=0.8, t0=0.003, t1=0.012, fade=0.08, rim_fade=0.006),
               haze=(0.05, 0.07, (255, 226, 184), 0.20))
    paint_mist(cv, 0.373, 0.007, color=(255, 230, 190), strength=0.34, seed=33, feathers=2, cells=4)

    # ---- prado principal ----
    crest_fg = make_crest(W, 0.382, waves=[(0.008, 1.05, 1.3), (0.0035, 2.6, 0.4)],
                          bumps=[(0.815, 0.085, 0.048), (0.140, 0.090, 0.044), (0.50, 0.22, 0.010)], dents=[(0.42, 0.12, 0.008)])
    paint_meadow(cv, crest_fg, [(0.36, (118, 168, 86)), (0.46, (96, 156, 80)), (0.60, (76, 144, 76)), (0.75, (58, 128, 70)), (0.90, (44, 112, 64)), (1.0, (36, 98, 60))],
                 seed=51, tex_amp=0.075, tex_px=0.0062, patch_amp=0.20, patch_px=0.200,
                 patch_stops=[(0.0, (40, 108, 82)), (0.42, (68, 138, 78)), (0.72, (100, 158, 80)), (1.0, (160, 176, 88))],
                 stripes=dict(vx=0.50, vy=0.390, n=34, amp=0.030, phase=0.4),
                 pools=[(0.42, 0.62, 0.15, 0.09, (72, 64, 16), 0.36), (0.60, 0.79, 0.13, 0.08, (72, 64, 16), 0.34),
                        (0.34, 0.86, 0.11, 0.07, (48, 56, 14), 0.28), (0.52, 0.48, 0.10, 0.05, (72, 64, 16), 0.22)],
                 shade_pools=[(0.215, 0.60, 0.075, 0.10, 0.30), (0.790, 0.58, 0.070, 0.09, 0.28), (0.19, 0.93, 0.08, 0.07, 0.22),
                              (0.81, 0.93, 0.08, 0.07, 0.22), (0.50, 1.03, 0.30, 0.05, 0.24), (0.08, 0.70, 0.07, 0.08, 0.32),
                              (0.93, 0.68, 0.07, 0.08, 0.30)],
                 bottom_dark=0.15)

    # ---- lago e caminho (lado esquerdo) ----
    paint_pond(cv, 0.190 * W, 0.360 * H, 0.040 * W, 0.0155 * H, seed=35, sun=(sun_u, sun_v), sparkle=1.3, bank=(72, 118, 84))
    _long_road(cv, W, H, [(0.236, 0.675, 0.005), (0.230, 0.735, 0.010), (0.212, 0.795, 0.019), (0.190, 0.860, 0.030),
                          (0.170, 0.930, 0.046), (0.150, 1.010, 0.064)], seed=61, base_dirt=(160, 122, 84))
    draw_reeds(cv, 0.243 * W, 0.373 * H, 0.032 * H, seed=38, n=4)
    draw_reeds(cv, 0.138 * W, 0.378 * H, 0.032 * H, seed=39, n=4)

    # tufos ao longo da crista do prado
    tufts = _tuft_band(crest_fg, rng, W, H, 130, 0.004, 0.034, 0.019, 0.030)
    for k in range(150):
        u = rng.uniform(-0.01, 1.01)
        if 0.27 < u < 0.73:
            # centro: apenas tufos pequenos e esparsos
            v = rng.uniform(0.40, 0.99)
            tufts.append((u * W, v * H, rng.uniform(0.011, 0.018) * H, 6, rng.uniform(-0.22, 0.22)))
        else:
            v = rng.uniform(0.34, 0.99)
            tufts.append((u * W, v * H, rng.uniform(0.017, 0.031) * H * (0.7 + 0.6 * (v - 0.33) / 0.67), 7, rng.uniform(-0.25, 0.25)))
    draw_tufts(cv, sorted(tufts, key=lambda t: t[1]), seed=71, ss=S)

    # ---- herois ----
    draw_arch(cv, 0.243 * W, 0.648 * H, 0.200 * H, sun_right=True, seed=7, rune_glow=1.0)
    draw_oak(cv, 0.160 * W, 0.662 * H, 0.400 * H, sun_right=True, seed=11, spread=0.90, n_clumps=76)
    draw_windmill(cv, 0.805 * W, 0.430 * H, 0.245 * H, rot=0.34, sun_right=True, seed=5, blades=False, flag=False)
    draw_fence(cv, [(0.855 * W, 0.500 * H, 0.030 * H), (0.885 * W, 0.555 * H, 0.038 * H), (0.915 * W, 0.615 * H, 0.048 * H),
                    (0.948 * W, 0.685 * H, 0.058 * H)], seed=9, sun_right=True)

    base_tufts = []
    for (u0, v0, sp_, sd, smin, smax) in [(0.160, 0.668, 0.058, 101, 0.022, 0.036), (0.243, 0.654, 0.034, 102, 0.020, 0.032),
                                          (0.805, 0.437, 0.048, 103, 0.020, 0.034)]:
        r2 = random.Random(sd)
        for k in range(18):
            u = u0 + r2.uniform(-sp_, sp_)
            base_tufts.append((u * W, (v0 + r2.uniform(-0.004, 0.018)) * H, r2.uniform(smin, smax) * H, 8, r2.uniform(-0.2, 0.2)))
    draw_tufts(cv, base_tufts, seed=72, ss=S)

    # ---- flores ----
    D, SU, R, T, LV, BB, P, PU, CL = fl_daisy, fl_sunflower, fl_rose, fl_tulip, fl_lavender, fl_bluebell, fl_poppy, fl_dandelion, fl_clover

    def A(lst, fn, u, v, s, tall=1.0, **kw):
        _fl_add(lst, fn, u, v, W, H, s, tall, **kw)

    sway_l, sway_r, static_items = [], [], []
    # esquerda: canteiro do canto inferior (camada que balanca). O canteiro
    # wide e visto com corte lateral (background-size: cover) em 16:9 e no
    # celular deitado (~2,16:1): os girassois ficam dentro da faixa segura
    # (u 0,13-0,87), com margem para o cisalhamento do balanco/rajada
    # (o topo vai para a esquerda ate ~85 px de tela em 16:9).
    A(sway_l, SU, 0.208, 0.905, 0.055, 2.2)
    A(sway_l, SU, 0.273, 0.878, 0.042, 2.0)
    # (sem girassol em u≈0,01/0,99: a flor ficava cortada pela borda da arte)
    A(sway_l, R, 0.196, 0.955, 0.040, 1.5, kind='pink')
    A(sway_l, R, 0.118, 0.985, 0.032, 1.4, kind='cream')
    A(sway_l, R, 0.262, 0.992, 0.030, 1.4, kind='peach')
    A(sway_l, R, 0.042, 0.972, 0.034, 1.5, kind='peach')
    A(sway_l, P, 0.166, 0.995, 0.028, 1.5)
    A(sway_l, P, 0.286, 0.935, 0.024, 1.4)
    A(sway_l, P, 0.084, 0.962, 0.026, 1.5)
    A(sway_l, D, 0.136, 0.848, 0.022, 1.5)
    A(sway_l, D, 0.173, 0.842, 0.020, 1.5)
    A(sway_l, D, 0.222, 0.935, 0.024, 1.5)
    A(sway_l, D, 0.298, 0.968, 0.022, 1.5)
    A(sway_l, D, 0.100, 0.862, 0.021, 1.5)
    A(sway_l, D, 0.052, 0.842, 0.019, 1.5)
    A(sway_l, D, 0.022, 0.868, 0.020, 1.5)
    A(sway_l, T, 0.240, 0.850, 0.017, 1.6, kind='gold')
    A(sway_l, T, 0.150, 0.848, 0.016, 1.6, kind='rose')
    A(sway_l, T, 0.208, 0.902, 0.017, 1.6, kind='red')
    A(sway_l, T, 0.288, 0.852, 0.015, 1.6, kind='white')
    A(sway_l, T, 0.092, 0.905, 0.016, 1.6, kind='gold')
    A(sway_l, BB, 0.160, 0.864, 0.0095, 1.8, lean=-0.05)
    A(sway_l, BB, 0.272, 0.902, 0.0090, 1.8, lean=0.04)
    A(sway_l, BB, 0.072, 0.880, 0.0090, 1.8, lean=-0.04)
    A(sway_l, PU, 0.020, 0.880, 0.020, 1.6)
    A(sway_l, PU, 0.268, 1.004, 0.019, 1.5, puff=False)
    A(sway_l, CL, 0.130, 1.008, 0.013, 1.3)
    A(sway_l, CL, 0.055, 0.866, 0.012, 1.3)
    A(sway_l, CL, 0.300, 1.010, 0.012, 1.3)
    # direita: canteiro do canto inferior (camada que balanca), espelhado e
    # tambem dentro da faixa segura do corte lateral (o girassol maior fica
    # em 0,833 para nao encostar na borda direita em 16:9 quando o balanco
    # joga o topo para a direita).
    A(sway_r, SU, 0.833, 0.900, 0.055, 2.2)
    A(sway_r, SU, 0.760, 0.878, 0.042, 2.0)
    # (sem girassol em u≈0,99: a flor ficava cortada pela borda da arte)
    A(sway_r, R, 0.800, 0.955, 0.040, 1.5, kind='peach')
    A(sway_r, R, 0.878, 0.985, 0.032, 1.4, kind='cream')
    A(sway_r, R, 0.724, 0.990, 0.030, 1.4, kind='pink')
    A(sway_r, R, 0.968, 0.980, 0.032, 1.4, kind='pink')
    A(sway_r, P, 0.834, 0.995, 0.028, 1.5)
    A(sway_r, P, 0.700, 0.935, 0.024, 1.4)
    A(sway_r, P, 0.918, 0.968, 0.026, 1.5)
    A(sway_r, D, 0.862, 0.848, 0.022, 1.5)
    A(sway_r, D, 0.826, 0.842, 0.020, 1.5)
    A(sway_r, D, 0.780, 0.935, 0.024, 1.5)
    A(sway_r, D, 0.702, 0.968, 0.022, 1.5)
    A(sway_r, D, 0.900, 0.862, 0.021, 1.5)
    A(sway_r, D, 0.945, 0.842, 0.019, 1.5)
    A(sway_r, D, 0.976, 0.868, 0.020, 1.5)
    A(sway_r, T, 0.756, 0.850, 0.017, 1.6, kind='gold')
    A(sway_r, T, 0.848, 0.848, 0.016, 1.6, kind='rose')
    A(sway_r, T, 0.792, 0.902, 0.017, 1.6, kind='white')
    A(sway_r, T, 0.868, 0.905, 0.016, 1.6, kind='gold')
    A(sway_r, T, 0.692, 0.870, 0.015, 1.6, kind='red')
    A(sway_r, BB, 0.864, 0.864, 0.0095, 1.8, lean=-0.04)
    A(sway_r, BB, 0.746, 0.902, 0.0090, 1.8, lean=0.04)
    A(sway_r, BB, 0.952, 0.885, 0.0090, 1.8, lean=0.04)
    A(sway_r, PU, 0.978, 0.885, 0.020, 1.6)
    A(sway_r, PU, 0.732, 1.004, 0.019, 1.5, puff=False)
    A(sway_r, CL, 0.870, 1.008, 0.013, 1.3)
    A(sway_r, CL, 0.945, 0.866, 0.012, 1.3)
    A(sway_r, CL, 0.700, 1.010, 0.012, 1.3)
    # flores pequenas de meio de lateral: ficam estaticas na arte base
    A(static_items, D, 0.292, 0.748, 0.018, 1.5)
    A(static_items, T, 0.280, 0.718, 0.014, 1.6, kind='rose')
    A(static_items, LV, 0.104, 0.720, 0.0085, 2.0, h=9.0, lean=0.03)
    A(static_items, D, 0.044, 0.742, 0.017, 1.5)
    A(static_items, P, 0.066, 0.738, 0.019, 1.4)
    A(static_items, CL, 0.318, 0.800, 0.010, 1.3)
    A(static_items, D, 0.742, 0.505, 0.016, 1.5)
    A(static_items, D, 0.856, 0.478, 0.017, 1.5)
    A(static_items, T, 0.822, 0.512, 0.013, 1.6, kind='gold')
    A(static_items, T, 0.892, 0.538, 0.013, 1.6, kind='rose')
    A(static_items, LV, 0.722, 0.528, 0.0080, 2.0, h=9.0, lean=0.03)
    A(static_items, LV, 0.906, 0.590, 0.0085, 2.0, h=9.5, lean=-0.03)
    A(static_items, P, 0.842, 0.568, 0.020, 1.4)
    A(static_items, D, 0.774, 0.588, 0.019, 1.5)
    A(static_items, D, 0.866, 0.642, 0.020, 1.5)
    A(static_items, T, 0.752, 0.660, 0.015, 1.6, kind='white')
    A(static_items, LV, 0.808, 0.674, 0.0085, 2.0, h=9.0, lean=0.02)
    A(static_items, D, 0.920, 0.646, 0.018, 1.5)
    A(static_items, T, 0.944, 0.590, 0.013, 1.6, kind='gold')
    A(static_items, D, 0.952, 0.706, 0.019, 1.5)
    A(static_items, LV, 0.778, 0.752, 0.0085, 2.0, h=9.5, lean=0.03)
    A(static_items, LV, 0.902, 0.754, 0.0085, 2.0, h=9.5, lean=-0.03)
    # esquerda: florzinhas junto ao arco
    A(static_items, D, 0.300, 0.742, 0.018, 1.5)
    A(static_items, T, 0.294, 0.712, 0.014, 1.6, kind='rose')
    A(static_items, P, 0.318, 0.668, 0.019, 1.4)
    A(static_items, D, 0.332, 0.632, 0.016, 1.5)
    draw_flower_bed(cv, static_items, sun_right=True, seed=81, ss=S)
    # sombras das flores que balancam ficam ancoradas na arte base
    draw_flower_bed(cv, sway_l + sway_r, sun_right=True, seed=81, ss=S, shadows_only=True, shadow_cv=cv)

    det = []
    for (u, v, s, k) in [(0.206, 0.968, 0.020, 'red'), (0.222, 0.986, 0.013, 'red'), (0.786, 0.988, 0.020, 'brown'), (0.770, 1.000, 0.013, 'red'),
                         (0.034, 0.978, 0.014, 'pebble'), (0.250, 0.940, 0.011, 'pebble'), (0.750, 0.944, 0.011, 'pebble'), (0.966, 0.958, 0.014, 'pebble'),
                         (0.110, 0.878, 0.011, 'pebble'), (0.906, 0.880, 0.011, 'pebble'), (0.286, 0.705, 0.010, 'pebble'), (0.735, 0.640, 0.010, 'pebble')]:
        det.append((k if k in ('red', 'brown') else 'pebble', u * W, v * H, s * H, k))
    draw_ground_details(cv, det, seed=85, ss=S)

    # folhas grandes e tufos da frente: vao para as camadas que balancam
    leaves_l = [(u * W, v * H, ln * H, ang, tone, curve) for (u, v, ln, ang, tone, curve) in [
        (-0.004, 1.030, 0.320, -0.50, 0.55, 0.10), (0.028, 1.035, 0.290, -0.86, 0.35, 0.12), (0.062, 1.035, 0.260, -1.12, 0.65, 0.08),
        (0.000, 0.972, 0.210, -1.30, 0.30, 0.10), (0.096, 1.040, 0.190, -1.24, 0.48, 0.08), (0.140, 1.044, 0.165, -1.16, 0.52, 0.08),
        (0.270, 1.040, 0.150, -1.10, 0.50, 0.08)]]
    leaves_r = [(u * W, v * H, ln * H, ang, tone, curve) for (u, v, ln, ang, tone, curve) in [
        (1.004, 1.030, 0.320, math.pi + 0.50, 0.58, -0.10), (0.972, 1.035, 0.290, math.pi + 0.86, 0.40, -0.12), (0.938, 1.035, 0.260, math.pi + 1.12, 0.68, -0.08),
        (1.000, 0.972, 0.210, math.pi + 1.30, 0.32, -0.10), (0.904, 1.040, 0.190, math.pi + 1.24, 0.50, -0.08), (0.860, 1.044, 0.165, math.pi + 1.16, 0.54, -0.08),
        (0.730, 1.040, 0.150, math.pi + 1.10, 0.52, -0.08)]]

    ft_l, ft_r, front_mid = [], [], []
    for (u0, v0, s0, cnt, lean) in [(0.012, 1.010, 0.080, 9, 0.10), (0.070, 1.016, 0.072, 9, 0.04), (0.135, 1.020, 0.068, 9, 0.02),
                                    (0.200, 1.020, 0.062, 8, 0.0), (0.262, 1.020, 0.052, 7, -0.03), (0.306, 1.020, 0.044, 6, -0.04),
                                    (0.040, 1.010, 0.075, 7, 0.08)]:
        for k in range(cnt):
            u = u0 + rng.uniform(-0.020, 0.020)
            v = v0 + rng.uniform(-0.012, 0.008)
            ft_l.append((u * W, v * H, s0 * H * rng.uniform(0.7, 1.1), 6, lean + rng.uniform(-0.14, 0.14)))
    for (u0, v0, s0, cnt, lean) in [(0.988, 1.010, 0.080, 9, -0.10), (0.930, 1.016, 0.072, 9, -0.04), (0.865, 1.020, 0.068, 9, -0.02),
                                    (0.800, 1.020, 0.062, 8, 0.0), (0.738, 1.020, 0.052, 7, 0.03), (0.694, 1.020, 0.044, 6, 0.04),
                                    (0.960, 1.010, 0.075, 7, -0.08)]:
        for k in range(cnt):
            u = u0 + rng.uniform(-0.020, 0.020)
            v = v0 + rng.uniform(-0.012, 0.008)
            ft_r.append((u * W, v * H, s0 * H * rng.uniform(0.7, 1.1), 6, lean + rng.uniform(-0.14, 0.14)))
    for (u, v, s_) in [(0.070, 0.66, 0.024), (0.100, 0.60, 0.022), (0.205, 0.62, 0.020), (0.300, 0.70, 0.022),
                       (0.900, 0.47, 0.024), (0.735, 0.66, 0.020), (0.640, 0.56, 0.018), (0.840, 0.69, 0.021)]:
        for k in range(5):
            front_mid.append(((u + rng.uniform(-0.012, 0.012)) * W, (v + rng.uniform(-0.008, 0.008)) * H, s_ * H * rng.uniform(0.7, 1.1), 6, rng.uniform(-0.2, 0.2)))
    draw_tufts(cv, front_mid, seed=89, ss=S)

    # ---- atmosfera (bordas) ----
    for (u, v, r, st) in [(0.03, 0.86, 0.070, 0.14), (0.97, 0.90, 0.072, 0.13), (0.215, 0.945, 0.052, 0.10), (0.785, 0.955, 0.054, 0.11),
                          (0.07, 0.72, 0.044, 0.10), (0.93, 0.74, 0.046, 0.10)]:
        draw_bokeh(cv, u * W, v * H, r * H, (255, 220, 150), st, ring_w=0.18, solid=0.35)
    pollen_pts = []
    for k in range(70):
        u = rng.uniform(0.005, 0.995)
        v = rng.uniform(0.37, 0.98)
        if 0.22 < u < 0.78 and v < 0.955 and rng.random() < 0.88:
            continue
        pollen_pts.append((u, v, rng.uniform(0.0008, 0.0018) * H, rng.uniform(0.55, 1.0)))
    atmosphere_pollen(cv, pollen_pts, seed=93)
    float_seeds(cv, [(0.112 * W, 0.790 * H, 0.009 * H), (0.268 * W, 0.670 * H, 0.008 * H), (0.728 * W, 0.690 * H, 0.008 * H)], seed=95)
    screen_veil(cv, sx, sy, 0.66 * W, 0.60 * H, (255, 208, 140), 0.10, 1.0)

    img = finish_image(cv, bloom=0.25, bloom_thr=0.70, bloom_sigma=0.020, contrast=0.085, sat=1.12, warm=0.03,
                       vignette=0.15, vig_cy=0.50, grain=0.9, seed=46, clarity=0.08)

    # ---- camadas RGBA das flores que balancam (esquerda e direita) ----
    ovl = RgbaCanvas(W, H)
    draw_flower_bed(ovl, sway_l, sun_right=True, seed=81, ss=S, shadows=False)
    draw_big_leaves(ovl, leaves_l, seed=87, ss=S)
    draw_tufts(ovl, ft_l, seed=89, ss=S)
    ovr = RgbaCanvas(W, H)
    draw_flower_bed(ovr, sway_r, sun_right=True, seed=81, ss=S, shadows=False)
    draw_big_leaves(ovr, leaves_r, seed=87, ss=S)
    draw_tufts(ovr, ft_r, seed=89, ss=S)
    return img, ovl, ovr



# ===========================================================================
# CENA: MATCH PORTRAIT 1080x1920 (topo rico, centro calmo, base florida)
# ===========================================================================
def build_portrait():
    W, H, S = 1080, 1920, 2
    cv = Canvas(W, H, (16, 44, 80))
    rng = random.Random(4901)
    sun_u, sun_v = 0.255, 0.078
    sx, sy = paint_sky(cv, 0.245, sun_u, sun_v, sun_r=0.36, seed=1)

    # cirros
    cirrus(cv, sx, sy, 0.52, 0.045, 0.62 * W, 0.035 * H, seed=3, color=(255, 208, 218), color2=(255, 166, 168), op=0.52, stretch=1.3)
    cirrus(cv, sx, sy, 0.70, 0.100, 0.50 * W, 0.030 * H, seed=4, color=(255, 232, 206), color2=(255, 188, 150), op=0.52, stretch=1.2, warm=0.6)
    cirrus(cv, sx, sy, 0.32, 0.160, 0.40 * W, 0.022 * H, seed=5, color=(255, 236, 190), color2=(255, 190, 118), op=0.55, stretch=1.5, warm=0.6)
    cirrus(cv, sx, sy, 0.60, 0.195, 0.60 * W, 0.016 * H, seed=6, color=(255, 224, 190), color2=(255, 170, 128), op=0.50, stretch=2.0, warm=0.5)

    # cumulos
    cumulus(cv, sx, sy, 0.835, 0.108, 0.54 * W, 0.098 * H, seed=13, tone=0.72, op=0.96, lumps=32, base_fill=15, rim=0.9, haze=0.03, warm_glow=0.5)
    cumulus(cv, sx, sy, 0.985, 0.050, 0.30 * W, 0.050 * H, seed=11, tone=0.52, op=0.88, lumps=18, base_fill=8, rim=0.8, haze=0.10)
    cumulus(cv, sx, sy, 0.44, 0.062, 0.22 * W, 0.034 * H, seed=12, tone=0.50, op=0.86, lumps=16, base_fill=7, rim=0.9, haze=0.10, warm_glow=0.8)
    cumulus(cv, sx, sy, 0.52, 0.186, 0.36 * W, 0.026 * H, seed=16, tone=0.90, op=0.82, lumps=16, base_fill=8, rim=0.9, warm_glow=0.9, haze=0.08)
    cumulus(cv, sx, sy, 0.05, 0.196, 0.18 * W, 0.030 * H, seed=14, tone=0.76, op=0.84, lumps=14, base_fill=7, rim=0.9, warm_glow=0.6, haze=0.08)
    cumulus(cv, sx, sy, 0.93, 0.205, 0.20 * W, 0.026 * H, seed=15, tone=0.96, op=0.84, lumps=14, base_fill=7, rim=1.0, warm_glow=0.9, haze=0.06)
    # raios de sol: animados aditivamente no #mapFx (fx.sun em shared/maps.js);
    # o JPG guarda so o disco/halo do sol pintado em paint_sky().
    draw_birds(cv, [(0.47, 0.115, 5.2, -0.12, 0.95), (0.505, 0.098, 4.0, 0.06, 0.80), (0.44, 0.090, 3.4, -0.2, 0.7),
                    (0.548, 0.128, 3.0, 0.12, 0.9), (0.40, 0.130, 2.8, -0.05, 0.8)], color=(48, 40, 62))

    # ---- colinas distantes (topo) ----
    crest_far = make_crest(W, 0.206, waves=[(0.010, 1.05, 0.4), (0.005, 2.7, 1.1)], bumps=[(0.30, 0.16, 0.014), (0.86, 0.12, 0.018)])
    paint_hill(cv, crest_far, [(0.16, (126, 162, 180)), (0.20, (104, 152, 162)), (0.235, (88, 142, 134))], seed=31, sun_u=sun_u,
               tex=dict(amp=0.30, px=0.045, oct=4), tex_stops=[(0.0, (68, 120, 148)), (0.5, (104, 154, 158)), (1.0, (166, 196, 164))],
               rim_color=(255, 232, 184), rim_strength=0.62, rim_w=0.0018, lit=0.40, shade_amt=0.24,
               fields=dict(amp=0.64, cw=0.10, ch=0.020, palette=FIELD_PAL, rows=0.7, hedge=0.42, soft=0.6, t0=0.002, t1=0.012, rim_fade=0.004),
               haze=(0.008, 0.05, (255, 222, 184), 0.26))
    crest_mf = make_crest(W, 0.222, waves=[(0.012, 0.95, 2.1), (0.006, 2.4, 0.2)], bumps=[(0.36, 0.15, 0.012), (0.62, 0.14, 0.014), (0.80, 0.11, 0.014)])
    paint_hill(cv, crest_mf, [(0.192, (156, 180, 122)), (0.216, (120, 164, 104)), (0.240, (92, 146, 98))], seed=32, sun_u=sun_u,
               tex=dict(amp=0.20, px=0.18, oct=4), lit=0.36, shade_amt=0.18, rim_color=(255, 236, 170), rim_strength=0.60, rim_w=0.0018,
               fields=dict(amp=0.86, cw=0.145, ch=0.030, palette=FIELD_PAL, rows=0.8, hedge=0.46, soft=0.6, t0=0.003, t1=0.015, fade=0.08, rim_fade=0.005),
               haze=(0.03, 0.06, (255, 226, 184), 0.20))
    paint_mist(cv, 0.2365, 0.0042, color=(255, 230, 190), strength=0.32, seed=33, feathers=2, cells=4)

    # ---- prado principal ----
    crest_fg = make_crest(W, 0.240, waves=[(0.007, 1.05, 1.3), (0.003, 2.6, 0.4)],
                          bumps=[(0.775, 0.13, 0.016), (0.10, 0.14, 0.009), (0.48, 0.22, 0.004)], dents=[(0.38, 0.10, 0.003)])
    paint_meadow(cv, crest_fg, [(0.235, (120, 170, 88)), (0.32, (100, 160, 82)), (0.48, (82, 148, 78)), (0.66, (64, 134, 72)), (0.84, (48, 114, 64)), (1.0, (36, 98, 58))],
                 seed=51, tex_amp=0.075, tex_px=0.0042, patch_amp=0.20, patch_px=0.115,
                 patch_stops=[(0.0, (40, 108, 82)), (0.42, (68, 138, 76)), (0.72, (100, 158, 80)), (1.0, (164, 178, 88))],
                 stripes=dict(vx=0.5, vy=0.24, n=30, amp=0.036, phase=0.35),
                 pools=[(0.50, 0.40, 0.36, 0.085, (72, 64, 16), 0.34), (0.42, 0.56, 0.28, 0.08, (72, 64, 16), 0.30),
                        (0.62, 0.68, 0.26, 0.07, (60, 60, 14), 0.26), (0.36, 0.80, 0.20, 0.05, (30, 44, 12), 0.30),
                        (0.66, 0.90, 0.20, 0.05, (30, 44, 12), 0.28)],
                 shade_pools=[(0.06, 0.34, 0.10, 0.080, 0.34), (0.94, 0.36, 0.10, 0.080, 0.32), (0.10, 0.62, 0.10, 0.060, 0.28),
                              (0.90, 0.64, 0.10, 0.060, 0.26), (0.50, 0.735, 0.42, 0.022, 0.22), (0.20, 1.02, 0.30, 0.04, 0.26),
                              (0.84, 1.02, 0.30, 0.04, 0.26)],
                 bottom_dark=0.15)

    # ---- arvores e casinha minusculas na crista ----
    far_trees = []
    for (u, hh_) in [(0.075, 0.030), (0.098, 0.040), (0.124, 0.034), (0.285, 0.026), (0.305, 0.030),
                     (0.585, 0.024), (0.607, 0.029), (0.640, 0.022), (0.955, 0.030), (0.975, 0.036)]:
        base_v = min(crest_at(crest_far, u), crest_at(crest_mf, u)) + 0.006
        far_trees.append((u * W, base_v * H, hh_ * H, 'round' if (int(u * 1000) % 2 == 0) else 'poplar'))
    draw_small_trees(cv, far_trees, seed=41, sun_right=False, ss=2)
    draw_cottage(cv, 0.335 * W, 0.2435 * H, 0.041 * H, sun_right=False, seed=36, smoke=True, smoke_drift=1.0, smoke_strength=0.85)
    draw_fence(cv, [(0.905 * W, 0.252 * H, 0.016 * H), (0.938 * W, 0.266 * H, 0.019 * H), (0.972 * W, 0.284 * H, 0.022 * H)], seed=9, sun_right=False)

    # tufos na crista (pequenos) e esparsos
    tufts = _tuft_band(crest_fg, rng, W, H, 70, 0.004, 0.016, 0.010, 0.016)
    for k in range(46):
        u = rng.uniform(0.01, 0.99)
        v = rng.uniform(0.26, 0.69)
        tufts.append((u * W, v * H, rng.uniform(0.008, 0.015) * H * (0.7 + 0.7 * (v - 0.24) / 0.45), 6, rng.uniform(-0.22, 0.22)))
    for k in range(70):
        v = rng.uniform(0.70, 0.99)
        u = rng.uniform(0.0, 1.0)
        tufts.append((u * W, v * H, rng.uniform(0.015, 0.030) * H * (0.7 + 0.6 * (v - 0.7) / 0.3), 7, rng.uniform(-0.25, 0.25)))
    draw_tufts(cv, sorted(tufts, key=lambda t: t[1]), seed=71, ss=S)

    # ---- moinho no topo direito ----
    draw_windmill(cv, 0.775 * W, 0.2435 * H, 0.116 * H, rot=0.34, sun_right=False, seed=5, blades=False, flag=False)
    base_tufts = []
    r2 = random.Random(103)
    for k in range(16):
        u = 0.775 + r2.uniform(-0.075, 0.075)
        base_tufts.append((u * W, (0.246 + r2.uniform(-0.002, 0.010)) * H, r2.uniform(0.010, 0.017) * H, 8, r2.uniform(-0.2, 0.2)))
    draw_tufts(cv, base_tufts, seed=72, ss=S)

    # ---- base florida (v >= 0.72) ----
    items = []
    D, SU, R, T, LV, BB, P, PU, CL = fl_daisy, fl_sunflower, fl_rose, fl_tulip, fl_lavender, fl_bluebell, fl_poppy, fl_dandelion, fl_clover
    A = lambda fn, u, v, s, tall=1.0, **kw: _fl_add(items, fn, u, v, W, H, s, tall, **kw)
    # linha distante de flores pequenas (faz a transicao para o canteiro)
    for (u, v, k) in [(0.045, 0.742, 'daisy'), (0.115, 0.730, 'poppy'), (0.195, 0.748, 'daisy'), (0.265, 0.722, 'clover'),
                      (0.33, 0.752, 'daisy'), (0.405, 0.730, 'poppy'), (0.475, 0.745, 'daisy'), (0.545, 0.726, 'clover'),
                      (0.615, 0.752, 'daisy'), (0.685, 0.734, 'poppy'), (0.755, 0.748, 'clover'), (0.825, 0.728, 'daisy'),
                      (0.895, 0.744, 'poppy'), (0.955, 0.736, 'daisy')]:
        if k == 'daisy':
            A(D, u, v, 0.0125, 1.5)
        elif k == 'poppy':
            A(P, u, v, 0.0155, 1.5)
        else:
            A(CL, u, v, 0.0085, 1.3)
    # esquerda
    A(LV, 0.035, 0.795, 0.0080, 2.0, h=11.0, lean=0.04)
    A(LV, 0.030, 0.872, 0.0095, 2.0, h=12.0, lean=0.05)
    A(LV, 0.175, 0.842, 0.0085, 2.0, h=10.5, lean=-0.04)
    A(LV, 0.242, 0.905, 0.0080, 2.0, h=10.0, lean=0.03)
    A(SU, 0.075, 0.958, 0.050, 2.2)
    A(SU, 0.255, 0.930, 0.038, 2.0)
    A(R, 0.140, 0.992, 0.036, 1.5, kind='pink')
    A(R, 0.020, 1.006, 0.026, 1.4, kind='cream')
    A(R, 0.230, 1.022, 0.028, 1.4, kind='peach')
    A(P, 0.060, 1.032, 0.026, 1.5)
    A(P, 0.190, 0.915, 0.022, 1.4)
    A(P, 0.302, 0.985, 0.024, 1.4)
    A(D, 0.045, 0.908, 0.019, 1.5)
    A(D, 0.110, 0.872, 0.017, 1.5)
    A(D, 0.150, 0.952, 0.021, 1.5)
    A(D, 0.215, 0.868, 0.016, 1.5)
    A(D, 0.300, 0.935, 0.018, 1.5)
    A(D, 0.275, 1.030, 0.019, 1.5)
    A(D, 0.128, 0.820, 0.014, 1.5)
    A(T, 0.095, 0.892, 0.015, 1.6, kind='gold')
    A(T, 0.035, 0.938, 0.014, 1.6, kind='rose')
    A(T, 0.205, 0.988, 0.015, 1.6, kind='red')
    A(T, 0.165, 0.860, 0.013, 1.6, kind='gold')
    A(BB, 0.078, 0.840, 0.0085, 1.8, lean=-0.05)
    A(BB, 0.232, 0.940, 0.0085, 1.8, lean=0.04)
    A(BB, 0.325, 0.905, 0.0075, 1.8, lean=0.04)
    A(PU, 0.035, 0.985, 0.019, 1.6)
    A(PU, 0.338, 0.935, 0.017, 1.6)
    A(PU, 0.060, 0.820, 0.015, 1.6, puff=False)
    A(CL, 0.165, 0.822, 0.010, 1.3)
    A(CL, 0.285, 0.872, 0.010, 1.3)
    A(CL, 0.100, 1.022, 0.012, 1.3)
    # direita
    A(LV, 0.968, 0.790, 0.0080, 2.0, h=11.0, lean=-0.04)
    A(LV, 0.972, 0.868, 0.0095, 2.0, h=12.0, lean=-0.05)
    A(LV, 0.828, 0.842, 0.0085, 2.0, h=10.5, lean=0.04)
    A(LV, 0.762, 0.905, 0.0080, 2.0, h=10.0, lean=-0.03)
    A(SU, 0.925, 0.955, 0.050, 2.2)
    A(SU, 0.748, 0.932, 0.037, 2.0)
    A(R, 0.862, 0.988, 0.036, 1.5, kind='peach')
    A(R, 0.982, 1.004, 0.026, 1.4, kind='pink')
    A(R, 0.772, 1.022, 0.028, 1.4, kind='cream')
    A(P, 0.942, 1.030, 0.026, 1.5)
    A(P, 0.812, 0.916, 0.022, 1.4)
    A(P, 0.700, 0.985, 0.024, 1.4)
    A(D, 0.955, 0.905, 0.019, 1.5)
    A(D, 0.892, 0.870, 0.017, 1.5)
    A(D, 0.850, 0.950, 0.021, 1.5)
    A(D, 0.785, 0.866, 0.016, 1.5)
    A(D, 0.702, 0.936, 0.018, 1.5)
    A(D, 0.725, 1.030, 0.019, 1.5)
    A(D, 0.872, 0.818, 0.014, 1.5)
    A(T, 0.905, 0.890, 0.015, 1.6, kind='gold')
    A(T, 0.965, 0.938, 0.014, 1.6, kind='rose')
    A(T, 0.795, 0.986, 0.015, 1.6, kind='red')
    A(T, 0.835, 0.860, 0.013, 1.6, kind='white')
    A(BB, 0.922, 0.840, 0.0085, 1.8, lean=-0.05)
    A(BB, 0.768, 0.940, 0.0085, 1.8, lean=0.04)
    A(BB, 0.675, 0.905, 0.0075, 1.8, lean=0.04)
    A(PU, 0.965, 0.848, 0.019, 1.6)
    A(PU, 0.662, 0.932, 0.017, 1.6)
    A(PU, 0.940, 0.892, 0.015, 1.6, puff=False)
    A(CL, 0.835, 0.822, 0.010, 1.3)
    A(CL, 0.715, 0.872, 0.010, 1.3)
    A(CL, 0.900, 1.020, 0.012, 1.3)
    # centro inferior
    A(R, 0.500, 0.985, 0.032, 1.5, kind='pink')
    A(SU, 0.560, 0.975, 0.033, 2.0)
    A(P, 0.450, 0.972, 0.026, 1.5)
    A(P, 0.600, 0.942, 0.022, 1.4)
    A(D, 0.395, 0.912, 0.017, 1.5)
    A(D, 0.500, 0.890, 0.020, 1.5)
    A(D, 0.618, 0.885, 0.018, 1.5)
    A(D, 0.430, 0.802, 0.014, 1.5)
    A(D, 0.560, 0.812, 0.014, 1.5)
    A(T, 0.520, 0.930, 0.014, 1.6, kind='rose')
    A(T, 0.660, 1.010, 0.015, 1.6, kind='gold')
    A(T, 0.380, 1.010, 0.015, 1.6, kind='gold')
    A(T, 0.480, 0.848, 0.012, 1.6, kind='white')
    A(CL, 0.630, 0.858, 0.0095, 1.3)
    A(CL, 0.372, 0.862, 0.0095, 1.3)
    A(CL, 0.545, 1.020, 0.012, 1.3)
    A(LV, 0.700, 0.800, 0.0075, 2.0, h=10.0, lean=0.03)
    A(LV, 0.300, 0.800, 0.0075, 2.0, h=10.0, lean=-0.03)
    # flores do canteiro rente a base viram camada RGBA animada (#mapFx);
    # as linhas mais altas (v < 0.845) ficam estaticas na arte base
    sway_items = [it for it in items if it[2] >= 0.845 * H]
    static_items = [it for it in items if it[2] < 0.845 * H]
    draw_flower_bed(cv, static_items, sun_right=False, seed=81, ss=S)
    draw_flower_bed(cv, sway_items, sun_right=False, seed=81, ss=S, shadows_only=True, shadow_cv=cv)

    det = []
    for (u, v, s, k) in [(0.248, 0.985, 0.017, 'red'), (0.270, 1.002, 0.011, 'red'), (0.752, 0.990, 0.017, 'brown'), (0.770, 1.004, 0.011, 'red'),
                         (0.052, 1.010, 0.012, 'pebble'), (0.322, 0.962, 0.010, 'pebble'), (0.678, 0.964, 0.010, 'pebble'), (0.952, 0.990, 0.013, 'pebble'),
                         (0.112, 0.990, 0.010, 'pebble'), (0.890, 0.992, 0.010, 'pebble'), (0.412, 0.942, 0.009, 'pebble'), (0.590, 0.926, 0.009, 'pebble'),
                         (0.360, 0.775, 0.011, 'pebble'), (0.645, 0.768, 0.011, 'pebble')]:
        det.append((k if k in ('red', 'brown') else 'pebble', u * W, v * H, s * H, k))
    draw_ground_details(cv, det, seed=85, ss=S)

    leaves = []
    for (u, v, ln, ang, tone, curve) in [(-0.006, 1.015, 0.150, -0.50, 0.55, 0.10), (0.060, 1.020, 0.135, -0.86, 0.35, 0.12), (0.125, 1.020, 0.120, -1.12, 0.65, 0.08),
                                         (0.000, 0.955, 0.100, -1.30, 0.30, 0.10), (0.185, 1.022, 0.095, -1.24, 0.48, 0.08),
                                         (1.006, 1.015, 0.150, math.pi + 0.50, 0.58, -0.10), (0.940, 1.020, 0.135, math.pi + 0.86, 0.40, -0.12),
                                         (0.875, 1.020, 0.120, math.pi + 1.12, 0.68, -0.08), (1.000, 0.955, 0.100, math.pi + 1.30, 0.32, -0.10),
                                         (0.815, 1.022, 0.095, math.pi + 1.24, 0.50, -0.08),
                                         (0.345, 1.022, 0.085, -1.10, 0.50, 0.08), (0.655, 1.024, 0.085, math.pi + 1.10, 0.52, -0.08),
                                         (0.30, 0.80, 0.058, -1.15, 0.42, 0.10), (0.70, 0.80, 0.058, math.pi + 1.15, 0.44, -0.10)]:
        leaves.append((u * W, v * H, ln * H, ang, tone, curve))
    leaves_sway = [it for it in leaves if it[1] >= 0.94 * H]
    leaves_static = [it for it in leaves if it[1] < 0.94 * H]
    draw_big_leaves(cv, leaves_static, seed=87, ss=S)

    front_t, front_sway = [], []
    for (u0, v0, s0, cnt, lean) in [(0.015, 1.005, 0.052, 10, 0.10), (0.110, 1.012, 0.046, 9, 0.0), (0.270, 1.015, 0.040, 8, -0.05), (0.360, 1.018, 0.034, 6, 0.0),
                                    (0.985, 1.005, 0.052, 10, -0.10), (0.890, 1.012, 0.046, 9, 0.0), (0.730, 1.015, 0.040, 8, 0.05), (0.640, 1.018, 0.034, 6, 0.0),
                                    (0.450, 1.020, 0.028, 5, 0.0), (0.550, 1.020, 0.028, 5, 0.0)]:
        for k in range(cnt):
            u = u0 + rng.uniform(-0.022, 0.022)
            v = v0 + rng.uniform(-0.010, 0.006)
            front_sway.append((u * W, v * H, s0 * H * rng.uniform(0.7, 1.1), 6, lean + rng.uniform(-0.14, 0.14)))
    # faixa de transicao: laminas altas entre o prado calmo e o canteiro
    for k in range(46):
        u = rng.uniform(0.01, 0.99)
        v = rng.uniform(0.706, 0.742)
        front_t.append((u * W, v * H, rng.uniform(0.022, 0.038) * H, 6, rng.uniform(-0.22, 0.22)))
    draw_tufts(cv, front_t, seed=89, ss=S)

    # ---- borboletas: agora voam no cenario pelo MapFx (nao ficam pintadas) ----

    # ---- atmosfera ----
    for (u, v, r, st) in [(0.05, 0.90, 0.040, 0.14), (0.95, 0.91, 0.042, 0.13), (0.22, 0.965, 0.034, 0.11), (0.78, 0.972, 0.034, 0.11),
                          (0.10, 0.78, 0.026, 0.09), (0.90, 0.76, 0.028, 0.10)]:
        draw_bokeh(cv, u * W, v * H, r * H, (255, 220, 150), st, ring_w=0.18, solid=0.35)
    pollen_pts = []
    for k in range(52):
        u = rng.uniform(0.01, 0.99)
        v = rng.uniform(0.70, 0.98)
        if 0.25 < u < 0.75 and v < 0.78 and rng.random() < 0.7:
            continue
        pollen_pts.append((u, v, rng.uniform(0.0008, 0.0017) * H, rng.uniform(0.55, 1.0)))
    atmosphere_pollen(cv, pollen_pts, seed=93)
    float_seeds(cv, [(0.365 * W, 0.800 * H, 0.007 * H), (0.635 * W, 0.840 * H, 0.007 * H), (0.500 * W, 0.735 * H, 0.006 * H)], seed=95)
    screen_veil(cv, sx, sy, 0.60 * W, 0.30 * H, (255, 208, 140), 0.13, 1.0)

    img = finish_image(cv, bloom=0.26, bloom_thr=0.70, bloom_sigma=0.018, contrast=0.085, sat=1.12, warm=0.03,
                       vignette=0.20, vig_cy=0.52, grain=1.0, seed=47, clarity=0.08)

    # ---- camada RGBA do canteiro que balanca (base do retrato) ----
    ov = RgbaCanvas(W, H)
    draw_flower_bed(ov, sway_items, sun_right=False, seed=81, ss=S, shadows=False)
    draw_big_leaves(ov, leaves_sway, seed=87, ss=S)
    draw_tufts(ov, front_sway, seed=89, ss=S)
    return img, ov



# ===========================================================================
# CLI
# ===========================================================================
def main():
    argv = sys.argv[1:]
    flags = [a for a in argv if a.startswith('--')]
    args = [a for a in argv if not a.startswith('--')]
    only = (args[0] if args else 'all').lower()
    if only not in ('all', 'thumb', 'lobby', 'wide', 'portrait', 'rotor', 'flag'):
        print('uso: py scripts/gen-campos-art.py [all|thumb|lobby|wide|portrait|rotor|flag] [--crops]')
        sys.exit(2)
    crops = '--crops' in flags
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(PREVIEW, exist_ok=True)
    t0 = time.time()

    def _crops(spec):
        return spec if crops else None

    if only in ('all', 'thumb'):
        t1 = time.time()
        img = build_thumb()
        save_jpg(img, 'thumb.jpg', 88, 90 * 1024, min_q=72, crops=_crops([
            (0.70, 0.42, 0.42, 0.62), (0.15, 0.62, 0.42, 0.64), (0.50, 0.31, 0.50, 0.46)]))
        print('  thumb %.1fs' % (time.time() - t1))
        sys.stdout.flush()
    if only in ('all', 'lobby'):
        t1 = time.time()
        img = build_lobby()
        save_jpg(img, 'lobby-bg.jpg', 86, 450 * 1024, min_q=72, crops=_crops([
            (0.14, 0.60, 0.28, 0.60), (0.80, 0.50, 0.26, 0.62), (0.42, 0.80, 0.34, 0.34), (0.48, 0.33, 0.36, 0.46)]))
        print('  lobby %.1fs' % (time.time() - t1))
        sys.stdout.flush()
    if only in ('all', 'wide'):
        t1 = time.time()
        img, ovl, ovr = build_wide()
        save_jpg(img, 'match-ultrawide.jpg', 86, 650 * 1024, min_q=72, crops=_crops([
            (0.105, 0.56, 0.19, 0.62), (0.875, 0.32, 0.19, 0.64), (0.40, 0.20, 0.40, 0.38), (0.5, 0.66, 0.42, 0.50)]))
        save_sway_layer(ovl, 'fx/meadow-sway-wide-l.webp', WIDE_GRADE)
        save_sway_layer(ovr, 'fx/meadow-sway-wide-r.webp', WIDE_GRADE)
        print('  wide %.1fs' % (time.time() - t1))
        sys.stdout.flush()
    if only in ('all', 'portrait'):
        t1 = time.time()
        img, ovp = build_portrait()
        save_jpg(img, 'match-portrait.jpg', 86, 450 * 1024, min_q=72, crops=_crops([
            (0.50, 0.115, 0.86, 0.19), (0.50, 0.83, 0.90, 0.30), (0.08, 0.68, 0.50, 0.50), (0.50, 0.46, 0.60, 0.40)]))
        save_sway_layer(ovp, 'fx/meadow-sway-portrait.webp', PORTRAIT_GRADE)
        print('  portrait %.1fs' % (time.time() - t1))
        sys.stdout.flush()
    if only in ('all', 'rotor'):
        t1 = time.time()
        img = build_windmill_rotor()
        save_webp_alpha(img, 'fx/windmill-rotor.webp')
        print('  rotor %.1fs' % (time.time() - t1))
        sys.stdout.flush()
    if only in ('all', 'flag'):
        t1 = time.time()
        img = build_windmill_flag()
        save_webp_alpha(img, 'fx/windmill-flag-sheet.webp')
        print('  flag %.1fs' % (time.time() - t1))
        sys.stdout.flush()
    print('total %.1fs' % (time.time() - t0))


if __name__ == '__main__':
    main()
