#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Arena Voltaica — "Onde o âmbar encontra a tempestade violeta".

Gerador 100% procedural/determinístico da arte estática do mapa (4 JPGs) e
dos sprites dos objetos flutuantes (atlas WebP RGBA + metadados):

  public/assets/maps/arena-voltaica/match-ultrawide.jpg   2048x864
  public/assets/maps/arena-voltaica/match-portrait.jpg    1080x1920
  public/assets/maps/arena-voltaica/lobby-bg.jpg          1920x1080
  public/assets/maps/arena-voltaica/thumb.jpg             480x270
  public/assets/maps/arena-voltaica/fx/debris-sheet.webp  512x248 (VP8L)

Uso:
  python scripts/gen-arena-voltaica-art.py all|wide|portrait|lobby|thumb|debris|preview|sky

Os sprites da gema (gem-*-sheet.webp) e do raio (bolt-*-sheet.webp) NÃO são
tocados por este script. As âncoras das gemas (soquetes vazios) e a área de
jogo calma no centro da arena são respeitadas pela composição.
"""
import json
import math
import os
import sys
import time

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP_DIR = os.path.join(ROOT, 'public', 'assets', 'maps', 'arena-voltaica')
FX_DIR = os.path.join(MAP_DIR, 'fx')
TMP_DIR = os.path.join(os.environ.get('TEMP', os.environ.get('TMP', '/tmp')), 'opencode', 'arena-voltaica-preview')
META_PATH = os.path.join(TMP_DIR, 'debris_meta.json')
ART_WIDE = os.path.join(MAP_DIR, 'match-ultrawide.jpg')
ART_PORTRAIT = os.path.join(MAP_DIR, 'match-portrait.jpg')
ART_LOBBY = os.path.join(MAP_DIR, 'lobby-bg.jpg')
ART_THUMB = os.path.join(MAP_DIR, 'thumb.jpg')
ATLAS_PATH = os.path.join(FX_DIR, 'debris-sheet.webp')
GEM_SHEET = os.path.join(FX_DIR, 'gem-idle-sheet.webp')

TAU = 2.0 * math.pi

# ---------------------------------------------------------------------------
# Paleta da arena (mesmos tons dos tiles do jogo)
# ---------------------------------------------------------------------------
FLOOR = (17, 26, 51)
FLOOR_ALT = (26, 40, 72)
FLOOR_SHINE = (59, 86, 136)
FLOOR_SHADE = (8, 13, 29)
BORDER = (91, 112, 168)
BORDER_HI = (167, 196, 255)
STONE_TOP = (59, 79, 130)
STONE_MID = (39, 55, 97)
STONE_BOT = (21, 31, 61)
STONE_HI = (155, 184, 255)
DETAIL = (255, 178, 62)
COPPER_TOP = (242, 163, 59)
COPPER_ALT = (219, 129, 38)
COPPER_BOT = (142, 61, 31)
COPPER_HI = (255, 215, 130)
VIOLET = (167, 123, 255)
AMBER = (255, 178, 62)
AMBER_DEEP = (255, 138, 31)
AMBER_HOT = (255, 236, 190)
WHITE_WARM = (255, 248, 232)

# Âncoras de gameplay (px da arte) — espelham shared/maps.js fx.gem/fx.gems
ANCHOR_WIDE_GEM = (1024.0, 99.0)      # 50% x, 11.5% y
ANCHOR_WIDE_TOWER3 = (1668.0, 246.0)  # r=14, aim -90
ANCHOR_WIDE_WHEEL = (1928.0, 416.0)   # r=30, aim 180
ANCHOR_PORT_GEM = (540.0, 240.0)      # 50% x, 12.5% y
ANCHOR_PORT_PEDL = (149.0, 1508.0)    # r=17, aim -65
ANCHOR_PORT_PEDR = (931.0, 1508.0)    # r=17, aim -115


# ===========================================================================
# Utilidades matemáticas / ruído
# ===========================================================================
def clamp(x, a=0.0, b=1.0):
    return a if x < a else (b if x > b else x)


def mixc(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)


def shade(c, k):
    return (clamp(c[0] * k, 0, 255), clamp(c[1] * k, 0, 255), clamp(c[2] * k, 0, 255))


def lighten(c, t, target=(255, 244, 220)):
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


def _resize_f(arr, w, h, resample=Image.BICUBIC):
    return np.asarray(Image.fromarray(np.ascontiguousarray(arr, dtype=np.float32), 'F').resize((w, h), resample), np.float32)


def fbm(W, H, cx, cy, octaves=5, rng=None, gain=0.5, lac=2.0, normal=True, ridged=False):
    """fBm de ruído de valor (grade aleatória reescalada com bicúbica)."""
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
        if fx > W * 1.4 or fy > H * 1.4:
            break
    out /= norm
    if normal:
        lo, hi = float(out.min()), float(out.max())
        out = (out - lo) / (hi - lo + 1e-6)
    return out


def gblur(arr, sigma):
    if sigma <= 0.05:
        return arr
    return cv2.GaussianBlur(arr, (0, 0), float(sigma), borderType=cv2.BORDER_REPLICATE)


def warp_field(arr, dx, dy):
    """Desloca arr por campos dx/dy (px)."""
    H, W = arr.shape[:2]
    gx, gy = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
    return cv2.remap(arr, gx + dx.astype(np.float32), gy + dy.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)


def ellipse_pts(cx, cy, rx, ry, rot=0.0, n=28, jitter=0.0, rng=None):
    pts = []
    cr, sr = math.cos(rot), math.sin(rot)
    for i in range(n):
        a = TAU * i / n
        k = 1.0 + (rng.uniform(-jitter, jitter) if (rng is not None and jitter > 0) else 0.0)
        x, y = rx * k * math.cos(a), ry * k * math.sin(a)
        pts.append((cx + x * cr - y * sr, cy + x * sr + y * cr))
    return pts


def rot_pt(x, y, cx, cy, ang):
    ca, sa = math.cos(ang), math.sin(ang)
    return (cx + x * ca - y * sa, cy + x * sa + y * ca)


def bez3(p0, p1, p2, p3, n=20):
    out = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        a, b, c, d = u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t
        out.append((a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
                    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]))
    return out


def lerp_pts(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


# ===========================================================================
# Rasterização de máscaras (PIL supersample) e camadas
# ===========================================================================
def raster_poly(pts, x0, y0, w, h, ss=2):
    """Máscara float (h,w) 0..1 de um polígono em coordenadas do canvas."""
    if w <= 0 or h <= 0 or len(pts) < 3:
        return None
    im = Image.new('L', (w * ss, h * ss), 0)
    d = ImageDraw.Draw(im)
    d.polygon([((px - x0) * ss, (py - y0) * ss) for px, py in pts], fill=255)
    if ss != 1:
        im = im.resize((w, h), Image.LANCZOS)
    return np.asarray(im, np.float32) / 255.0


def raster_lines(pts_list, widths, x0, y0, w, h, ss=2, closed=False):
    """Máscara float de polilinhas (larguras em px)."""
    if w <= 0 or h <= 0:
        return None
    im = Image.new('L', (w * ss, h * ss), 0)
    d = ImageDraw.Draw(im)
    for pts, wd in zip(pts_list, widths):
        if len(pts) < 1:
            continue
        q = [((px - x0) * ss, (py - y0) * ss) for px, py in pts]
        ww = max(1, int(round(wd * ss)))
        if len(q) >= 2:
            seq = q + [q[0]] if closed else q
            d.line(seq, fill=255, width=ww, joint='curve')
        r = ww * 0.5
        if ww > 2 and not closed:
            for (px, py) in (q[0], q[-1]):
                d.ellipse((px - r, py - r, px + r, py + r), fill=255)
        elif ww <= 2:
            for (px, py) in q:
                d.point((px, py), fill=255)
    if ss != 1:
        im = im.resize((w, h), Image.LANCZOS)
    return np.asarray(im, np.float32) / 255.0


class Art:
    """Canvas RGB float32 (0..255)."""

    def __init__(self, W, H, fill=(0, 0, 0)):
        self.W, self.H = int(W), int(H)
        self.rgb = np.empty((self.H, self.W, 3), np.float32)
        self.rgb[:] = np.array(fill, np.float32)

    def comp(self, layer, opacity=1.0, mode='over'):
        a = np.clip(layer.a * opacity, 0.0, 1.0)[..., None]
        if mode == 'over':
            self.rgb = self.rgb * (1.0 - a) + layer.rgb * a
        elif mode == 'add':
            self.rgb = self.rgb + layer.rgb * a
        elif mode == 'screen':
            self.rgb = 255.0 - (255.0 - self.rgb) * (1.0 - np.clip(layer.rgb * a / 255.0, 0.0, 1.0))
        elif mode == 'mul':
            self.rgb = self.rgb * (1.0 - a + layer.rgb / 255.0 * a)
        np.clip(self.rgb, 0.0, 255.0, out=self.rgb)

    def glow(self, cx, cy, rx, ry, color, strength=0.6, power=2.0, mode='add'):
        rx = max(1.0, float(rx))
        ry = max(1.0, float(ry))
        x0 = max(0, int(math.floor(cx - rx * 1.6)))
        x1 = min(self.W, int(math.ceil(cx + rx * 1.6)) + 1)
        y0 = max(0, int(math.floor(cy - ry * 1.6)))
        y1 = min(self.H, int(math.ceil(cy + ry * 1.6)) + 1)
        if x1 <= x0 or y1 <= y0:
            return
        xs = (np.arange(x0, x1, dtype=np.float32) - cx) / rx
        ys = (np.arange(y0, y1, dtype=np.float32) - cy) / ry
        d = np.sqrt(xs[None, :] ** 2 + ys[:, None] ** 2)
        f = np.clip(1.0 - d / 1.6, 0.0, 1.0) ** power * strength
        sub = self.rgb[y0:y1, x0:x1]
        c = np.array(color, np.float32)
        if mode == 'add':
            sub += f[..., None] * c[None, None, :]
        else:
            k = (f[..., None] * (c / 255.0)[None, None, :])
            sub[:] = 255.0 - (255.0 - sub) * (1.0 - np.clip(k, 0, 1))
        np.clip(sub, 0, 255, out=sub)

    def to_pil(self):
        return Image.fromarray(np.clip(self.rgb + 0.5, 0, 255).astype(np.uint8), 'RGB')


class Layer:
    """Camada RGBA float (rgb 0..255, alfa 0..1) do tamanho do canvas.

    Primitivas rasterizam máscaras supersampleadas (PIL) e compõem com
    alpha-blending real (src-over) dentro da própria camada.
    """

    def __init__(self, W, H):
        self.W, self.H = int(W), int(H)
        self.rgb = np.zeros((self.H, self.W, 3), np.float32)
        self.a = np.zeros((self.H, self.W), np.float32)

    # -- composição interna ------------------------------------------------
    def _over(self, x0, y0, rgb_sub, a_sub):
        sub_rgb = self.rgb[y0:y0 + rgb_sub.shape[0], x0:x0 + rgb_sub.shape[1]]
        sub_a = self.a[y0:y0 + rgb_sub.shape[0], x0:x0 + rgb_sub.shape[1]]
        na = a_sub + sub_a * (1.0 - a_sub)
        nz = na > 1e-6
        num = rgb_sub * a_sub[..., None] + sub_rgb * (sub_a * (1.0 - a_sub))[..., None]
        out = np.where(nz[..., None], num / np.where(nz, na, 1.0)[..., None], sub_rgb)
        sub_rgb[:] = out
        sub_a[:] = na

    def _over_col(self, x0, y0, col, mask):
        h, w = mask.shape
        rgb_sub = np.broadcast_to(np.array(col, np.float32)[None, None, :], (h, w, 3))
        self._over(x0, y0, rgb_sub, mask)

    def _bbox_of(self, pts, pad=2):
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        x0 = max(0, int(math.floor(min(xs))) - pad)
        y0 = max(0, int(math.floor(min(ys))) - pad)
        x1 = min(self.W, int(math.ceil(max(xs))) + pad + 1)
        y1 = min(self.H, int(math.ceil(max(ys))) + pad + 1)
        return x0, y0, x1, y1

    # -- polígonos ---------------------------------------------------------
    def poly_mask(self, pts, ss=2, pad=2):
        x0, y0, x1, y1 = self._bbox_of(pts, pad)
        if x1 <= x0 or y1 <= y0:
            return None
        m = raster_poly(pts, x0, y0, x1 - x0, y1 - y0, ss)
        if m is None:
            return None
        return x0, y0, m

    def poly(self, pts, col, alpha=1.0, ss=2):
        r = self.poly_mask(pts, ss)
        if r is None:
            return
        x0, y0, m = r
        self._over_col(x0, y0, col, m * alpha)

    def gpoly(self, pts, stops, p0, p1, alpha=1.0, ss=2):
        """Polígono com gradiente linear: t = projeção em (p1-p0). stops=[(t,(r,g,b)),...]."""
        r = self.poly_mask(pts, ss)
        if r is None:
            return
        x0, y0, m = r
        h, w = m.shape
        if isinstance(stops[0], (int, float)):
            stops = [(i / (len(stops) - 1), c) for i, c in enumerate(stops)]
        xs = np.arange(x0, x0 + w, dtype=np.float32)[None, :]
        ys = np.arange(y0, y0 + h, dtype=np.float32)[:, None]
        dx, dy = p1[0] - p0[0], p1[1] - p0[1]
        L2 = dx * dx + dy * dy + 1e-6
        t = np.clip(((xs - p0[0]) * dx + (ys - p0[1]) * dy) / L2, 0.0, 1.0)
        rgb = grad_map(t, stops)
        self._over(x0, y0, rgb, m * alpha)

    def gpoly_vertical(self, pts, stops, y_top=None, y_bot=None, alpha=1.0, ss=2):
        ys = [p[1] for p in pts]
        y0 = min(ys) if y_top is None else y_top
        y1 = max(ys) if y_bot is None else y_bot
        self.gpoly(pts, stops, (0, y0), (0, y1), alpha, ss)

    def gpoly_horizontal(self, pts, stops, x_left=None, x_right=None, alpha=1.0, ss=2):
        xs = [p[0] for p in pts]
        x0 = min(xs) if x_left is None else x_left
        x1 = max(xs) if x_right is None else x_right
        self.gpoly(pts, stops, (x0, 0), (x1, 0), alpha, ss)

    # -- linhas / arcos ----------------------------------------------------
    def lines(self, pts_list, col, width, alpha=1.0, ss=2, closed=False):
        allp = [p for pts in pts_list for p in pts]
        if not allp:
            return
        ws = width if isinstance(width, (list, tuple)) else [width] * len(pts_list)
        x0, y0, x1, y1 = self._bbox_of(allp, pad=int(max(ws)) + 3)
        m = raster_lines(pts_list, ws, x0, y0, x1 - x0, y1 - y0, ss, closed)
        if m is None:
            return
        self._over_col(x0, y0, col, m * alpha)

    def line(self, pts, col, width, alpha=1.0, ss=2, closed=False):
        self.lines([pts], col, [width], alpha, ss, closed)

    # -- elipses -----------------------------------------------------------
    def ellipse(self, cx, cy, rx, ry, col, alpha=1.0, rot=0.0, n=36, ss=2):
        if rx <= 0 or ry <= 0:
            return
        self.poly(ellipse_pts(cx, cy, rx, ry, rot, n), col, alpha, ss)

    def arc(self, cx, cy, rx, ry, a0, a1, col, width, alpha=1.0, n=40, ss=2):
        pts = [(cx + rx * math.cos(a0 + (a1 - a0) * i / n), cy + ry * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]
        self.line(pts, col, width, alpha, ss)

    def ring(self, cx, cy, rx, ry, width, col, alpha=1.0, n=64, ss=2):
        self.arc(cx, cy, rx, ry, 0, TAU, col, width, alpha, n, ss)

    def rect(self, x0, y0, x1, y1, col, alpha=1.0, ss=2):
        self.poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], col, alpha, ss)

    # -- modificadores -----------------------------------------------------
    def blur_rgba(self, sigma):
        if sigma <= 0.05:
            return self
        pm = self.rgb * self.a[..., None]
        pm = gblur(pm, sigma)
        a = gblur(self.a, sigma)
        nz = a > 1e-5
        out = Layer(self.W, self.H)
        out.a = np.clip(a, 0.0, 1.0)
        out.rgb = np.where(nz[..., None], pm / np.where(nz, a, 1.0)[..., None], 0.0)
        return out

    def scaled_alpha(self, k):
        self.a = np.clip(self.a * k, 0.0, 1.0)
        return self

    def mask_alpha(self, mask):
        self.a = np.clip(self.a * mask, 0.0, 1.0)
        return self

    def bbox(self):
        ys, xs = np.where(self.a > 0.004)
        if len(xs) == 0:
            return None
        return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1

    def texture(self, seed, scale=7.0, octaves=4, amp=0.16, ridged=False, gain=0.55, fine=None, fine_amp=0.0):
        """Modula o RGB por ruído fBm dentro da área não-transparente (pedra, terra)."""
        bb = self.bbox()
        if bb is None:
            return self
        x0, y0, x1, y1 = bb
        w, h = x1 - x0, y1 - y0
        rng = np.random.default_rng(seed)
        n = fbm(w, h, w / scale, h / scale, octaves, rng, gain=gain, ridged=ridged) - 0.5
        mod = 1.0 + n * 2.0 * amp
        if fine is not None and fine_amp > 0.0:
            n2 = fbm(w, h, w / fine, h / fine, 2, np.random.default_rng(seed + 77)) - 0.5
            mod = mod + n2 * 2.0 * fine_amp
        self.rgb[y0:y1, x0:x1] = np.clip(self.rgb[y0:y1, x0:x1] * mod[..., None], 0.0, 255.0)
        return self

    def bevel(self, light=(-0.55, -0.83), hi=(214, 228, 255), lo=(4, 6, 16), width=2.2, hi_amt=0.55, lo_amt=0.45, band=None):
        """Realce na borda voltada para a luz e sombra na borda oposta (alpha-aware)."""
        bb = self.bbox()
        if bb is None:
            return self
        x0, y0, x1, y1 = bb
        pad = int(width * 3) + 3
        bx0, by0 = max(0, x0 - pad), max(0, y0 - pad)
        bx1, by1 = min(self.W, x1 + pad), min(self.H, y1 + pad)
        a = self.a[by0:by1, bx0:bx1]
        ab = gblur(a, max(0.8, width * 0.55))
        gx = cv2.Sobel(ab, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(ab, cv2.CV_32F, 0, 1, ksize=3)
        mag = np.sqrt(gx * gx + gy * gy) + 1e-5
        nx, ny = gx / mag, gy / mag       # normal interna (aponta para dentro)
        lit = np.clip(-(nx * light[0] + ny * light[1]), 0.0, 1.0)
        shd = np.clip(-(nx * -light[0] + ny * -light[1]), 0.0, 1.0)
        edge = np.clip(mag * (2.2 if band is None else band), 0.0, 1.0) * a
        sub = self.rgb[by0:by1, bx0:bx1]
        hi_c = np.array(hi, np.float32)[None, None, :]
        lo_c = np.array(lo, np.float32)[None, None, :]
        hl = (edge * lit * hi_amt)[..., None]
        sl = (edge * shd * lo_amt)[..., None]
        sub[:] = np.clip(sub * (1.0 - sl) + (hi_c - sub) * hl, 0.0, 255.0)
        return self

    def cast_to(self, art, opacity=1.0, mode='over', blur=0.0):
        lay = self.blur_rgba(blur) if blur > 0 else self
        art.comp(lay, opacity, mode)
        return self

    def over_layer(self, other, opacity=1.0):
        """Compõe outra camada por cima desta (src-over), alterando esta camada."""
        sa = np.clip(other.a * opacity, 0.0, 1.0)
        na = sa + self.a * (1.0 - sa)
        nz = na > 1e-6
        num = other.rgb * sa[..., None] + self.rgb * (self.a * (1.0 - sa))[..., None]
        self.rgb = np.where(nz[..., None], num / np.where(nz, na, 1.0)[..., None], self.rgb).astype(np.float32)
        self.a = na.astype(np.float32)
        return self

    def clip_to(self, other):
        self.a = np.minimum(self.a, other.a)
        return self

    def glow(self, cx, cy, rx, ry, color, strength=0.6, power=2.0, mode='screen'):
        """Halo suave dentro da camada (emissivos): blend screen ou over."""
        rx = max(1.0, float(rx))
        ry = max(1.0, float(ry))
        x0 = max(0, int(math.floor(cx - rx * 1.6)))
        x1 = min(self.W, int(math.ceil(cx + rx * 1.6)) + 1)
        y0 = max(0, int(math.floor(cy - ry * 1.6)))
        y1 = min(self.H, int(math.ceil(cy + ry * 1.6)) + 1)
        if x1 <= x0 or y1 <= y0:
            return
        xs = (np.arange(x0, x1, dtype=np.float32) - cx) / rx
        ys = (np.arange(y0, y1, dtype=np.float32) - cy) / ry
        d = np.sqrt(xs[None, :] ** 2 + ys[:, None] ** 2)
        f = np.clip(1.0 - d / 1.6, 0.0, 1.0) ** power * strength
        c = np.array(color, np.float32)
        if mode == 'add':
            self.rgb[y0:y1, x0:x1] += f[..., None] * c[None, None, :]
            self.a[y0:y1, x0:x1] = np.clip(self.a[y0:y1, x0:x1] + f * 0.9, 0.0, 1.0)
        elif mode == 'over':
            self.over_layer_rgb(x0, y0, np.broadcast_to(c[None, None, :], (y1 - y0, x1 - x0, 3)).copy(), f)
        else:  # screen
            sub = self.rgb[y0:y1, x0:x1]
            k = f[..., None] * np.clip(c[None, None, :] / 255.0, 0, 1) * 0.85
            sub[:] = 255.0 - (255.0 - sub) * (1.0 - k)
            self.a[y0:y1, x0:x1] = np.clip(self.a[y0:y1, x0:x1] + f * 0.55, 0.0, 1.0)

    def over_layer_rgb(self, x0, y0, rgb_sub, a_sub):
        self._over(x0, y0, rgb_sub, np.clip(a_sub, 0.0, 1.0))

    def copy(self):
        c = Layer(self.W, self.H)
        c.rgb = self.rgb.copy()
        c.a = self.a.copy()
        return c


def cast_emissive(art, emis, core_op=1.0, glow_specs=((4.0, 0.50), (14.0, 0.28)), gain=1.0):
    """Compõe uma camada emissiva: halos aditivos (blur) + núcleo nítido por cima."""
    for sig, k in glow_specs:
        gl = emis.blur_rgba(sig)
        if gain != 1.0:
            gl.rgb = gl.rgb * gain
        art.comp(gl, k, 'add')
    art.comp(emis, core_op, 'over')


# ===========================================================================
# Céu: gradiente, nebulosa, estrelas, nuvens tempestuosas, planeta, relâmpagos
# ===========================================================================
def paint_sky_base(art, stops, seed=1, side_tint=None, glows=()):
    """Gradiente vertical + tonalização lateral + halos de tempestade."""
    W, H = art.W, art.H
    ys = (np.arange(H, dtype=np.float32) + 0.5) / H
    xs = (np.arange(W, dtype=np.float32) + 0.5) / W
    col = grad_map(ys, stops)
    art.rgb[:] = col[:, None, :]
    if side_tint:
        # (x0, x1, cor_esq, cor_dir, peso)
        for (u0, u1, c0, c1, wt) in side_tint:
            f = smoothstep(u0, u1, xs)[None, :, None]
            target = np.array(c0, np.float32) * (1 - f) + np.array(c1, np.float32) * f
            art.rgb[:] = art.rgb * (1 - wt) + (art.rgb * 0.5 + target * 0.5) * wt
    for (u, v, rx, ry, colr, strength, power, mode) in glows:
        art.glow(u * W, v * H, rx * W, ry * H, colr, strength, power, mode)


def paint_nebula(art, seed=3, band=None, strength=1.0, warm=False, fine=1.0):
    """Nebulosa em faixas: fBm com domain warping, rampa violeta/magenta + poeira escura."""
    W, H = art.W, art.H
    rng = np.random.default_rng(seed)
    yy, xx = np.meshgrid(np.linspace(0, 1, H, dtype=np.float32), np.linspace(0, 1, W, dtype=np.float32), indexing='ij')
    # ruído base e campos de warp
    n = fbm(W, H, max(2.0, W / 520.0), max(2.0, H / 300.0), 6, rng, gain=0.55)
    wx = (fbm(W, H, max(2.0, W / 430.0), max(2.0, H / 260.0), 4, rng) - 0.5) * W * 0.14
    wy = (fbm(W, H, max(2.0, W / 430.0), max(2.0, H / 260.0), 4, rng) - 0.5) * H * 0.14
    nw = warp_field(n, wx, wy)
    nw2 = warp_field(fbm(W, H, max(3.0, W / 220.0), max(3.0, H / 140.0), 5, rng, gain=0.58), -wx * 0.7, wy * 0.9)
    fil = warp_field(fbm(W, H, max(4.0, W / 140.0), max(4.0, H / 90.0), 4, rng, ridged=True), wx * 0.5, wy * 0.6)
    f = 0.58 * nw + 0.30 * nw2 + 0.12 * fil
    f = np.clip((f - 0.42) / 0.34, 0.0, 1.0)
    if band is not None:
        # faixa diagonal suave: tu = (u, v) centro, largura, inclinação
        (uc, vc, wid, slope) = band
        d = (yy - (vc + slope * (xx - uc))) / wid
        env = np.exp(-d * d * 1.4)
        env *= 0.35 + 0.65 * np.exp(-((xx - uc) / 0.62) ** 2)
        f = f * env
    f = f * strength
    # rampa de cor
    ramp = [(0.0, (0, 0, 0)), (0.16, (14, 16, 58)), (0.40, (40, 32, 116)),
            (0.64, (84, 50, 176)), (0.84, (138, 82, 224)), (1.0, (204, 150, 252))]
    if warm:
        ramp = [(0.0, (0, 0, 0)), (0.2, (30, 18, 66)), (0.45, (84, 40, 118)),
                (0.7, (150, 68, 168)), (0.88, (206, 122, 190)), (1.0, (246, 190, 214))]
    col = grad_map(np.clip(f * 1.05, 0, 1), ramp)
    # poeira escura
    dust = smoothstep(0.52, 0.72, warp_field(fbm(W, H, max(3.0, W / 180.0), max(3.0, H / 110.0), 5, rng, gain=0.55), -wx * 0.6, wy * 0.5))
    col *= (1.0 - 0.55 * dust * np.clip(f * 2.2, 0, 1))[..., None]
    a = np.clip(f * 1.35, 0.0, 0.92)
    if fine > 0:
        # grânulos/estrelas embutidas na nebulosa
        hot = np.clip(f * 1.6 - 0.55, 0, 1) ** 2 * fine
        col += hot[..., None] * np.array((90, 66, 130), np.float32)
    for ch in range(3):
        art.rgb[..., ch] = art.rgb[..., ch] * (1 - a) + (255 - (255 - art.rgb[..., ch]) * (1 - np.clip(col[..., ch] / 255.0, 0, 1))) * a
    np.clip(art.rgb, 0, 255, out=art.rgb)


def paint_stars(art, seed=5, count=900, region=None, big=16, dust=900, bright_boost=1.0, max_y=None):
    """Campo de estrelas: pontos pequenos, poeira e algumas estrelas brilhantes com cruz."""
    W, H = art.W, art.H
    rng = np.random.default_rng(seed)
    x0, y0, x1, y1 = region if region else (0, 0, W, H)

    def splat(buf, px, py, sigma, col, amp):
        r = int(math.ceil(sigma * 3.2)) + 1
        cxp, cyp = int(round(px)), int(round(py))
        ix0, ix1 = max(0, cxp - r), min(W, cxp + r + 1)
        iy0, iy1 = max(0, cyp - r), min(H, cyp + r + 1)
        if ix1 <= ix0 or iy1 <= iy0:
            return
        gx = np.arange(ix0, ix1, dtype=np.float32) - px
        gy = np.arange(iy0, iy1, dtype=np.float32) - py
        g = np.exp(-(gx[None, :] ** 2 + gy[:, None] ** 2) / (2.0 * sigma * sigma)) * amp
        buf[iy0:iy1, ix0:ix1] += g[..., None] * np.array(col, np.float32)[None, None, :]

    buf = np.zeros((H, W, 3), np.float32)
    palette = [(255, 244, 228), (206, 224, 255), (196, 178, 255), (255, 214, 188), (232, 234, 255)]
    # poeira fina
    for _ in range(dust):
        px = rng.uniform(x0, x1)
        py = rng.uniform(y0, y1)
        if max_y is not None and py > max_y and rng.random() < 0.75:
            continue
        c = palette[int(rng.integers(0, len(palette)))]
        b = rng.uniform(0.06, 0.32) * bright_boost
        splat(buf, px, py, rng.uniform(0.55, 0.95), c, b)
    # estrelas médias
    for _ in range(count):
        px = rng.uniform(x0, x1)
        py = rng.uniform(y0, y1)
        if max_y is not None and py > max_y and rng.random() < 0.6:
            continue
        c = palette[int(rng.integers(0, len(palette)))]
        m = rng.random()
        b = (0.35 + 0.85 * m * m) * bright_boost
        sig = rng.uniform(0.7, 1.25) + 0.35 * m
        splat(buf, px, py, sig, c, b)
        if m > 0.86:
            splat(buf, px, py, sig * 2.6, c, b * 0.22)
    # estrelas grandes com cruz de difração
    for _ in range(big):
        px = rng.uniform(x0 + 20, x1 - 20)
        py = rng.uniform(y0 + 14, y1 - 14)
        if max_y is not None and py > max_y and rng.random() < 0.5:
            continue
        c = palette[int(rng.integers(0, len(palette)))]
        b = rng.uniform(0.8, 1.25) * bright_boost
        splat(buf, px, py, rng.uniform(1.3, 2.0), c, b)
        splat(buf, px, py, rng.uniform(4.5, 7.5), c, b * 0.16)
        # cruz suave
        r = int(rng.uniform(9, 17))
        col = np.array(c, np.float32) * 0.55
        for k in range(-r, r + 1):
            f = math.exp(-(k * k) / (2.0 * (r * 0.38) ** 2))
            for ox, oy in ((k, 0), (0, k)):
                ix, iy = int(round(px + ox)), int(round(py + oy))
                if 0 <= ix < W and 0 <= iy < H:
                    buf[iy, ix] += col * f * b * 0.42
    art.rgb += buf
    np.clip(art.rgb, 0, 255, out=art.rgb)


def paint_cloud(art, cx, cy, w, h, seed=1, pal=None, lumps=13, base_fill=7, spread=0.46,
                flatness=0.30, op=0.95, light=(0.15, 0.85), inner=1.0, href=1.0, lean=0.0,
                fuzz=0.72, k_h=0.14, top_h=1.0, base_soft=0.10, detail=0.62, spec=0.42, crisp=0.9):
    """Nuvem cumulus pictórica: união suave de bolhas + borda erodida por fBm + mapa de altura
    (silhueta + caroços) iluminada por baixo (luz do horizonte/arena). pal = (sombra, escuro,
    meio, luz, rim)."""
    W, H = art.W, art.H
    if pal is None:
        pal = ((8, 9, 32), (22, 24, 70), (74, 56, 156), (170, 126, 240), (255, 232, 255))
    padx = spread * w + 0.52 * h + 26
    x0 = max(0, int(cx - padx))
    x1 = min(W, int(cx + padx))
    y0 = max(0, int(cy - (0.80 * top_h + 0.50) * h - 22))
    y1 = min(H, int(cy + (flatness + 0.48) * h + 22))
    if x1 - x0 < 16 or y1 - y0 < 12:
        return
    Wl, Hl = x1 - x0, y1 - y0
    rng = np.random.default_rng(seed)
    px = (np.arange(Wl, dtype=np.float32) + x0 - cx)[None, :]
    py = (np.arange(Hl, dtype=np.float32) + y0 - cy)[:, None]
    keep = np.ones((Hl, Wl), np.float32)

    def blob(xi, yi, rx, ry):
        nonlocal keep
        b = np.clip(1.0 - ((px - xi) / rx) ** 2 - ((py - yi) / ry) ** 2, 0.0, 1.0)
        keep *= (1.0 - b)

    # miolo sólido (garante corpo cheio entre o topo e a base)
    blob(0.0, (flatness - 0.24) * h, 0.38 * w, (0.22 + 0.52 * flatness) * h)
    blob(-0.22 * w, (flatness - 0.20) * h, 0.22 * w, (0.18 + 0.5 * flatness) * h)
    blob(0.22 * w, (flatness - 0.20) * h, 0.22 * w, (0.18 + 0.5 * flatness) * h)
    # caroços principais do topo (arco com torres altas e baixas)
    for i in range(lumps):
        t = -1.0 + 2.0 * (i + rng.random()) / lumps
        xi = t * spread * w
        k = max(0.0, 1.0 - t * t) ** 0.5
        hh = (0.12 + (0.36 + 0.24 * rng.random()) * k) * top_h
        r = (0.14 + 0.13 * k + 0.07 * rng.random()) * h
        yi = -hh * h + r * 0.58 + lean * (xi / max(1.0, w))
        blob(xi, yi, r * rng.uniform(1.05, 1.45), r)
    # bolhas menores (couve-flor) no topo e nas laterais
    for i in range(lumps * 2):
        t = rng.uniform(-1.0, 1.0)
        xi = t * spread * w * rng.uniform(0.72, 1.0)
        k = max(0.0, 1.0 - t * t) ** 0.5
        r = (0.07 + 0.08 * k + 0.045 * rng.random()) * h
        hh = (0.16 + (0.30 + 0.30 * rng.random()) * k) * top_h
        yi = -hh * h + r * 0.7 + lean * (xi / max(1.0, w))
        blob(xi, yi, r * rng.uniform(1.0, 1.35), r)
    # base preenchida
    for i in range(base_fill):
        xi = (-0.42 + 0.84 * (i + rng.random()) / max(1, base_fill)) * w
        r = rng.uniform(0.16, 0.24) * h
        yi = (flatness - 0.15) * h + rng.uniform(-0.05, 0.03) * h + lean * (xi / max(1.0, w))
        blob(xi, yi, r * rng.uniform(1.5, 2.1), r)
    union = 1.0 - keep
    # borda erodida por ruído (só perto da silhueta; nunca abre buracos no miolo)
    nc = max(5.0, w / (0.10 * h))
    nr = max(3.0, h / (0.10 * h))
    rn = np.random.default_rng(seed + 101)
    ne = fbm(Wl, Hl, nc, nr, 5, rn, gain=0.56)
    nf = fbm(Wl, Hl, nc * 2.4, nr * 2.4, 4, rn, gain=0.55)
    edge_w = np.clip((1.0 - gblur(union, 0.030 * h)) * 3.2, 0.0, 1.0)
    raw = union + ((ne - 0.5) * fuzz + (nf - 0.5) * fuzz * 0.45) * edge_w
    dens = smoothstep(0.40, 0.40 + 0.20 / max(0.3, crisp), raw)
    # base plana (fundo da nuvem)
    n2 = fbm(Wl, Hl, max(3.0, nc * 0.6), max(2.0, nr * 0.6), 3, rn)
    yb = cy + flatness * h + (n2 - 0.5) * 0.09 * h + lean * (px / max(1.0, w))
    cut = smoothstep(yb + base_soft * h, yb - 0.45 * base_soft * h, py)
    den = dens * cut
    # fade nas bordas do patch (nunca corta em retângulo)
    xs_ = np.arange(Wl, dtype=np.float32) + 0.5
    ys_ = np.arange(Hl, dtype=np.float32) + 0.5
    fade = np.ones((Hl, Wl), np.float32)
    if x0 > 0:
        fade *= smoothstep(0.0, 0.45 * Wl, xs_)[None, :]
    if x1 < W:
        fade *= smoothstep(0.0, 0.45 * Wl, Wl - xs_)[None, :]
    if y0 > 0:
        fade *= smoothstep(0.0, 0.35 * Hl, ys_)[:, None]
    if y1 < H:
        fade *= smoothstep(0.0, 0.35 * Hl, Hl - ys_)[:, None]
    den = den * fade
    alpha = np.clip(den * op, 0.0, 1.0)
    if float(alpha.max()) < 0.01:
        return
    # mapa de altura: silhueta arredondada + caroços fBm (alongados na horizontal)
    h_sil = 0.55 * gblur(den, max(1.8, 0.05 * h)) + 0.45 * gblur(den, max(3.0, 0.16 * h))
    nb = fbm(Wl, Hl, max(4.0, w / (0.26 * h)), max(3.0, h / (0.20 * h)), 3, np.random.default_rng(seed + 303), gain=0.52)
    nb2 = fbm(Wl, Hl, max(5.0, w / (0.12 * h)), max(4.0, h / (0.085 * h)), 3, np.random.default_rng(seed + 404), gain=0.5)
    bumps = (nb - 0.5) * 0.90 + (nb2 - 0.5) * 0.30
    hmap = h_sil + bumps * detail * np.clip(den * 1.6, 0.0, 1.0)
    hmap = gblur(hmap, max(1.0, 0.014 * h))
    hs = float(hmap.max() - hmap.min()) + 1e-5
    hmap = (hmap - float(hmap.min())) / hs
    K = k_h * h
    dhx = np.gradient(hmap, axis=1) * K
    dhy = np.gradient(hmap, axis=0) * K
    nl = math.sqrt(light[0] ** 2 + light[1] ** 2 + 0.58 ** 2)
    lx, ly, lz = light[0] / nl, light[1] / nl, 0.58 / nl
    nzz = 1.0 / np.sqrt(dhx * dhx + dhy * dhy + 1.0)
    diff = np.clip((-dhx * nzz) * lx + (-dhy * nzz) * ly + nzz * lz, 0.0, 1.0)
    yrel = np.clip((ys_ + y0 - (cy - 0.75 * h)) / (1.55 * h), 0.0, 1.0)
    amb = 0.06 + 0.30 * yrel[:, None] ** 1.35
    diffn = np.clip((diff - 0.50) / 0.50, 0.0, 1.0) ** 1.15
    val = np.clip(amb + diffn * 0.96 + 0.10 * np.clip(hmap - 0.45, 0.0, 1.0), 0.0, 1.35)
    val = gblur(val, max(0.9, 0.006 * h))
    ramp = [(0.0, pal[0]), (0.30, pal[1]), (0.56, pal[2]), (0.80, pal[3]), (1.04, pal[4]), (1.32, (255, 246, 255))]
    col = grad_map(np.clip(val / 1.32, 0.0, 1.0), ramp)
    din = np.clip((gblur(den, 0.14 * h) - 0.55) / 0.45, 0.0, 1.0) * inner
    col = col + np.array(pal[2], np.float32)[None, None, :] * (din * 0.14)[..., None]
    edge_b = np.clip(den * (1.0 - gblur(den, max(1.4, 0.024 * h))), 0.0, 1.0)
    rim = np.clip((diff - 0.56) / 0.44, 0.0, 1.0) * edge_b * 2.8 * spec * href
    col = col + np.array(pal[4], np.float32)[None, None, :] * rim[..., None]
    sub = art.rgb[y0:y1, x0:x1]
    sub[:] = np.clip(sub * (1 - alpha[..., None]) + col * alpha[..., None], 0, 255)


def paint_lightning(art, x0, y0, x1, y1, seed=1, width=2.0, color=(214, 176, 255), core=(255, 250, 255),
                    branches=2, opacity=0.75, glow=1.0, jitter=0.16, segs=10):
    """Relâmpago fino e ramificado (para o céu distante / arte de lobby e thumb)."""
    rng = np.random.default_rng(seed)
    L = Layer(art.W, art.H)

    def zig(ax, ay, bx, by, n, jit):
        pts = [(ax, ay)]
        dx, dy = bx - ax, by - ay
        ln = math.hypot(dx, dy) + 1e-6
        nx, ny = -dy / ln, dx / ln
        for i in range(1, n):
            f = i / n
            env = math.sin(f * math.pi) ** 0.7
            off = (rng.random() * 2 - 1) * jit * ln * env * 0.55
            pts.append((ax + dx * f + nx * off, ay + dy * f + ny * off))
        pts.append((bx, by))
        return pts

    main = zig(x0, y0, x1, y1, segs, jitter)
    L.line(main, color, width * 2.6, 0.55 * opacity)
    L.line(main, core, width * 0.9, opacity)
    for b in range(branches):
        si = int(rng.integers(2, max(3, len(main) - 2)))
        sx, sy = main[si]
        ang = math.atan2(y1 - y0, x1 - x0) + (0.55 if b % 2 == 0 else -0.55) + rng.uniform(-0.2, 0.2)
        bl = math.hypot(x1 - x0, y1 - y0) * rng.uniform(0.22, 0.38)
        br = zig(sx, sy, sx + math.cos(ang) * bl, sy + math.sin(ang) * bl, 5, jitter * 1.2)
        L.line(br, color, width * 1.7, 0.5 * opacity)
        L.line(br, core, width * 0.65, 0.8 * opacity)
    if glow > 0:
        gl = L.blur_rgba(width * 3.2)
        art.comp(gl, 0.55 * glow * opacity, 'add')
        gl2 = L.blur_rgba(width * 9.0)
        art.comp(gl2, 0.35 * glow * opacity, 'add')
    art.comp(L, 1.0, 'over')


def paint_planet(art, cx, cy, r, seed=1, tilt=-0.36, ring=True, ring_scale=1.95, light=(-0.45, -0.55, 0.70),
                 cols=((226, 238, 255), (128, 158, 232), (62, 74, 164), (22, 22, 68)),
                 accent=(255, 190, 120), accent_amt=0.25, ring_cols=((230, 214, 255), (140, 110, 210), (70, 54, 140)),
                 ring_alpha=0.85, back_alpha=0.55, glow=0.35):
    """Planeta esférico com bandas, terminador e anel inclinado (metade atrás, metade na frente)."""
    W, H = art.W, art.H
    if glow > 0:
        art.glow(cx, cy, r * 2.6, r * 2.6, (150, 140, 255), glow * 0.55, 2.2, 'screen')
    c_hi, c_mid, c_low, c_sh = [np.array(c, np.float32) for c in cols]
    lx, ly, lz = light
    ln = math.sqrt(lx * lx + ly * ly + lz * lz)
    lx, ly, lz = lx / ln, ly / ln, lz / ln

    # ---- anel: metade de trás ----
    def draw_ring(front):
        R = int(r * ring_scale * 1.15) + 8
        x0, x1 = max(0, int(cx - R)), min(W, int(cx + R))
        y0, y1 = max(0, int(cy - R * 0.75)), min(H, int(cy + R * 0.75))
        if x1 <= x0 or y1 <= y0:
            return
        yy, xx = np.meshgrid(np.arange(y0, y1, dtype=np.float32) - cy, np.arange(x0, x1, dtype=np.float32) - cx, indexing='ij')
        ca, sa = math.cos(tilt), math.sin(tilt)
        u = xx * ca + yy * sa
        v = -xx * sa + yy * ca
        rx = r * ring_scale
        ry = rx * 0.30
        rr = np.sqrt((u / rx) ** 2 + (v / ry) ** 2)
        band_in, band_out = 0.70, 1.0
        rad = np.clip((rr - band_in) / (band_out - band_in), 0.0, 1.0)
        inband = smoothstep(band_in - 0.02, band_in + 0.03, rr) * (1.0 - smoothstep(band_out - 0.03, band_out + 0.02, rr))
        # faixas internas do anel
        stripes = 0.62 + 0.38 * np.sin(rad * 21.0 + np.sin(u / rx * 5.0) * 0.8) ** 2
        gap = 1.0 - 0.55 * np.exp(-((rad - 0.48) / 0.06) ** 2)
        # oclusão pelo planeta
        sphere = (xx * xx + yy * yy) < (r * 1.01) ** 2
        if front:
            # frente: só a metade de baixo do anel (v > 0) é redesenhada por cima do planeta
            vis = smoothstep(0.0, r * 0.05, v)
            mask_a = inband * stripes * gap * ring_alpha * vis
        else:
            # atrás: anel inteiro; o planeta desenhado depois cobre a parte sobreposta
            mask_a = inband * stripes * gap * ring_alpha * back_alpha * (~sphere)
        # cor do anel: gradiente ao longo de u, com lado esquerdo mais claro
        tt = np.clip(0.5 + 0.5 * (u / rx), 0.0, 1.0)
        rc0, rc1, rc2 = [np.array(c, np.float32) for c in ring_cols]
        col = rc0[None, None, :] * (1 - tt[..., None]) + rc1[None, None, :] * tt[..., None]
        col = col * (1 - rad[..., None] * 0.5) + rc2[None, None, :] * (rad[..., None] * 0.5)
        col = col * (0.80 + 0.35 * stripes[..., None] * (1 - tt[..., None] * 0.5))
        # brilho especular no anel
        col = col + 40 * np.exp(-((tt - 0.18) / 0.10) ** 2)[..., None]
        sub = art.rgb[y0:y1, x0:x1]
        sub[:] = np.clip(sub * (1 - mask_a[..., None]) + col * mask_a[..., None], 0, 255)

    if ring:
        draw_ring(False)

    # ---- corpo ----
    R = int(r) + 4
    x0, x1 = max(0, int(cx - R)), min(W, int(cx + R))
    y0, y1 = max(0, int(cy - R)), min(H, int(cy + R))
    if x1 > x0 and y1 > y0:
        yy, xx = np.meshgrid(np.arange(y0, y1, dtype=np.float32) + 0.5 - cy, np.arange(x0, x1, dtype=np.float32) + 0.5 - cx, indexing='ij')
        d = np.sqrt(xx * xx + yy * yy) / r
        a = np.clip((1.0 - d) * r + 0.5, 0.0, 1.0)
        nz = np.sqrt(np.clip(1.0 - d * d, 0.0, 1.0))
        ndl = np.clip((xx / r) * lx + (yy / r) * ly + nz * lz, 0.0, 1.0)
        # bandas atmosféricas (fbm esticado em x)
        rng = np.random.default_rng(seed)
        Hh, Ww = y1 - y0, x1 - x0
        nb = fbm(Ww, Hh, max(2.0, Ww / 42.0), max(2.0, Hh / 9.0), 4, rng, gain=0.55)
        nb = warp_field(nb, (fbm(Ww, Hh, 3, 3, 3, rng) - 0.5) * 14.0 * r / 40.0, np.zeros((Hh, Ww), np.float32))
        bands = 0.5 + 0.5 * np.sin((yy / r) * 7.5 + (nb - 0.5) * 5.0)
        tex = 0.80 + 0.22 * nb + 0.10 * bands
        col = c_hi[None, None, :] * (1 - ndl[..., None]) + c_mid[None, None, :] * ndl[..., None]
        # sombreamento em duas faixas (luz suave, meio, sombra)
        lit = smoothstep(0.05, 0.72, ndl)
        col = c_low[None, None, :] * (1 - lit[..., None]) + col * lit[..., None]
        deep = smoothstep(0.35, 0.0, ndl)
        col = col * (1 - deep[..., None] * 0.82) + c_sh[None, None, :] * deep[..., None] * 0.82
        # luz de contorno (rim) quente/ambiente
        rim = np.clip(1.0 - nz, 0.0, 1.0) ** 2.4
        rim_lit = np.clip((xx / r) * lx + (yy / r) * ly + 0.35, 0.0, 1.0)
        col = col * (1 - 0.30 * rim[..., None]) + np.array((180, 190, 255), np.float32)[None, None, :] * (rim * rim_lit * 0.30)[..., None]
        col = col * tex[..., None]
        acc = (smoothstep(0.30, 0.62, nb) * accent_amt * (0.4 + 0.6 * ndl))[..., None]
        col = col * (1 - acc) + np.array(accent, np.float32)[None, None, :] * acc
        # terminador escuro suave
        col = col * (0.55 + 0.45 * smoothstep(-0.10, 0.25, ndl))[..., None]
        sub = art.rgb[y0:y1, x0:x1]
        sub[:] = np.clip(sub * (1 - a[..., None]) + col * a[..., None], 0, 255)
    if ring:
        draw_ring(True)


# ===========================================================================
# Kit de arquitetura: pedra azul-grafite, cobre, janelas âmbar, runas, cristais
# ===========================================================================
LIGHT = (-0.52, -0.85)       # direção da luz principal (vem de cima/esquerda)
WARM_HI = (255, 222, 150)


def add_rect_pts(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def shaft_x(cx, y, y_top, y_bot, hw_top, hw_base):
    t = clamp((y - y_top) / max(1e-6, y_bot - y_top), 0.0, 1.0)
    return cx - (hw_top + (hw_base - hw_top) * t), cx + (hw_top + (hw_base - hw_top) * t)


def draw_roof(L, E, cx, y_base, hw, y_apex, seed=1, overhang=9.0, ribs=3, finial_y=None, apex_dx=2.0):
    """Telhado cônico de cobre (faces esquerda iluminada / direita em sombra) sobre cornija de pedra."""
    draw_cornice(L, cx, y_base, hw, 12.0, overhang, copper=False, seed=seed, shadow=True, studs=False)
    y0 = y_base - 1.5
    ax = cx + apex_dx
    rw = hw + overhang
    apex = (ax, y_apex)
    left = [(cx - rw, y0), (ax, y0), apex]
    right = [(ax, y0), (cx + rw, y0), apex]
    L.gpoly(left, [(0.0, (255, 222, 142)), (0.28, (246, 174, 68)), (0.62, (214, 128, 44)), (1.0, (146, 72, 34))],
            (cx - rw, y0), apex, 1.0)
    L.gpoly(right, [(0.0, (168, 88, 40)), (0.45, (124, 62, 34)), (1.0, (82, 38, 26))],
            (ax, y0), apex, 1.0)
    # ripas/arcos horizontais
    for k in range(ribs):
        f = (k + 1) / (ribs + 1)
        yy = y0 + (y_apex - y0) * f
        half = rw * (1 - f)
        pts = [(ax - half, yy + 3.0 * f), (ax - half * 0.5, yy + 1.0 * f), (ax, yy), (ax + half * 0.5, yy + 1.0 * f), (ax + half, yy + 3.0 * f)]
        L.line(pts, (92, 42, 24), 1.4, 0.62)
        L.line([(px, py - 1.4) for px, py in pts], (255, 212, 128), 1.0, 0.30)
    # aresta central e beiral
    L.line([(ax, y0), apex], (255, 228, 156), 1.8, 0.82)
    L.line([(cx - rw + 1, y0 + 0.6), (cx + rw - 1, y0 + 0.6)], (255, 222, 150), 1.8, 0.72)
    L.line([(cx - rw + 1, y0 + 3.0), (cx + rw - 1, y0 + 3.0)], (74, 34, 22), 1.6, 0.6)
    # sombra da ponta
    L.ellipse(ax, y0 + 1.5, 3.0, 2.0, (80, 36, 22), 0.6)
    # pináculo/finial
    fy = (y_apex - 10) if finial_y is None else finial_y
    L.gpoly([(ax - 4.5, y_apex + 2), (ax + 4.5, y_apex + 2), (ax, y_apex - 16)], [(0.0, (214, 128, 44)), (1.0, (255, 222, 142))],
            (ax - 4, y_apex), (ax + 4, y_apex - 10), 1.0)
    E.ellipse(ax, y_apex - 17, 3.2, 3.2, (255, 232, 170), 0.95)
    E.glow(ax, y_apex - 17, 11, 11, (255, 176, 72), 0.6, 2.0, 'screen')
    return apex


def draw_shaft(L, cx, y_top, y_bot, hw_top, hw_base, seed=1, c_top=(70, 92, 148), c_mid=STONE_MID, c_bot=(26, 37, 70),
               courses=26.0, joint_a=0.42, hi_a=0.20, sh_a=0.34, skew=0.45, row_offset=0, block_dark=(9, 13, 30),
               block_hi=(156, 184, 244)):
    """Fuste trapezoidal de pedra com gradiente diagonal, facetas cilíndricas e juntas de alvenaria."""
    pts = [(cx - hw_top, y_top), (cx + hw_top, y_top), (cx + hw_base, y_bot), (cx - hw_base, y_bot)]
    # gradiente: claro no topo-esquerda → escuro na base-direita
    L.gpoly(pts, [(0.0, c_top), (0.45, c_mid), (1.0, c_bot)],
            (cx - hw_base, y_top), (cx + hw_base * 0.9, y_bot), 1.0)
    # lado direito na sombra (faixa curva)
    sh = [(cx + hw_top * 0.42, y_top), (cx + hw_top, y_top), (cx + hw_base, y_bot), (cx + hw_base * 0.42, y_bot)]
    L.poly(sh, (8, 10, 26), sh_a)
    # lado esquerdo com luz fria
    hl = [(cx - hw_top, y_top), (cx - hw_top * 0.62, y_top), (cx - hw_base * 0.62, y_bot), (cx - hw_base, y_bot)]
    L.poly(hl, (160, 190, 255), hi_a)
    # brilho especular vertical suave perto da esquerda
    hl2 = [(cx - hw_top * 0.74, y_top), (cx - hw_top * 0.64, y_top), (cx - hw_base * 0.64, y_bot), (cx - hw_base * 0.74, y_bot)]
    L.poly(hl2, (196, 216, 255), hi_a * 0.45)
    # juntas horizontais (alvenaria)
    rng = np.random.default_rng(seed)
    y = y_top + courses * (0.55 + 0.5 * rng.random())
    row = row_offset
    while y < y_bot - 2:
        xl, xr = shaft_x(cx, y, y_top, y_bot, hw_top, hw_base)
        # linha escura da junta + luz logo abaixo
        L.line([(xl + 1, y), (xr - 1, y)], block_dark, 1.15, joint_a)
        L.line([(xl + 1, y + 1.3), (xr - 1, y + 1.3)], block_hi, 1.0, 0.10)
        # juntas verticais alternadas
        nblk = max(2, int(round((xr - xl) / (courses * 1.35))))
        for b in range(nblk):
            bx = xl + (xr - xl) * ((b + (0.5 if row % 2 else 0.15) + 0.25 * rng.random()) / nblk)
            y2 = min(y_bot, y + courses * (0.9 + 0.2 * rng.random()))
            L.line([(bx, y + 1), (bx + rng.uniform(-1.5, 1.5), y2)], block_dark, 1.0, joint_a * 0.75)
            L.line([(bx + 1.2, y + 2), (bx + 1.2 + rng.uniform(-1.5, 1.5), y2)], block_hi, 0.9, 0.07)
        y += courses * (0.86 + 0.28 * rng.random())
        row += 1
    return pts


def draw_cornice(L, cx, y, hw, th=12.0, over=9.0, copper=False, seed=1, shadow=True, studs=True):
    """Cornija/argola saliente: face superior iluminada, frente em gradiente e sombra sob a borda."""
    # sombra projetada no fuste logo abaixo
    if shadow:
        L.gpoly([(cx - hw - over * 0.5, y + th), (cx + hw + over * 0.5, y + th),
                 (cx + hw + 1, y + th + 12), (cx - hw - 1, y + th + 12)],
                [(0.0, (4, 6, 18)), (1.0, (4, 6, 18))], (0, 0), (0, 1), 0.42)
    # colar cônico sob a cornija (mísula)
    L.gpoly([(cx - hw * 0.97, y + th - 1), (cx + hw * 0.97, y + th - 1),
             (cx + hw * 0.86, y + th + 9), (cx - hw * 0.86, y + th + 9)],
            [(0.0, (18, 27, 54)), (1.0, (68, 90, 146))], (cx, y + th), (cx + hw, y + th + 9), 1.0)
    # topo (face de cima) claro
    top = [(cx - hw - over, y), (cx + hw + over, y), (cx + hw + over * 0.82, y - th * 0.42), (cx - hw - over * 0.82, y - th * 0.42)]
    L.gpoly(top, [(0.0, (156, 182, 240)), (0.55, (96, 122, 186)), (1.0, (70, 92, 150))], (cx - hw, y), (cx + hw, y), 1.0)
    # frente
    front = [(cx - hw - over, y), (cx + hw + over, y), (cx + hw + over * 0.94, y + th), (cx - hw - over * 0.94, y + th)]
    L.gpoly(front, [(0.0, (86, 108, 168)), (0.35, (52, 70, 120)), (1.0, (24, 35, 68))],
            (cx - hw - over, y), (cx + hw + over * 0.6, y + th), 1.0)
    # aresta superior brilhante
    L.line([(cx - hw - over + 1, y + 0.8), (cx + hw + over - 1, y + 0.8)], (176, 200, 255), 1.5, 0.75)
    L.line([(cx - hw - over * 0.94 + 1, y + th - 0.6), (cx + hw + over * 0.94 - 1, y + th - 0.6)], (8, 11, 26), 1.4, 0.7)
    if copper:
        # faixa de cobre cravada na frente
        cy0, cy1 = y + th * 0.22, y + th * 0.78
        L.gpoly([(cx - hw - over * 0.97, cy0), (cx + hw + over * 0.97, cy0), (cx + hw + over * 0.95, cy1), (cx - hw - over * 0.95, cy1)],
                [(0.0, (255, 215, 130)), (0.3, (242, 163, 59)), (0.68, (219, 129, 38)), (1.0, (142, 61, 31))],
                (cx, cy0), (cx, cy1), 1.0)
        rng = np.random.default_rng(seed)
        nx = max(4, int((hw * 2) / 22))
        for i in range(nx):
            rx = cx - (hw + over * 0.9) + (i + 0.5) * (2 * (hw + over * 0.9)) / nx
            L.ellipse(rx, (cy0 + cy1) * 0.5, 1.7, 1.7, (255, 236, 180), 0.75)
            L.ellipse(rx + 0.6, (cy0 + cy1) * 0.5 + 0.7, 1.0, 1.0, (110, 48, 24), 0.55)
    elif studs:
        # pequenos blocos/merlões e pinos de luz
        nst = max(3, int((hw * 2) / 46))
        for i in range(nst):
            sx = cx - hw * 0.78 + i * (hw * 1.56) / max(1, nst - 1)
            L.poly([(sx - 4.5, y + 1), (sx + 4.5, y + 1), (sx + 3.5, y + th * 0.55), (sx - 3.5, y + th * 0.55)], (140, 168, 226), 0.55)
            L.poly([(sx - 1.8, y + th * 0.25), (sx + 1.8, y + th * 0.25), (sx, y + th * 0.25 + 3.2)], (255, 205, 120), 0.9)


def draw_copper_band(L, x0, x1, y0, th, rivets=True, seed=1, skew=0.0):
    """Faixa/tira de cobre horizontal (ou inclinada em skew px nas pontas)."""
    p = [(x0, y0), (x1, y0 + skew), (x1, y0 + skew + th), (x0, y0 + th)]
    L.gpoly(p, [(0.0, (255, 220, 138)), (0.22, (242, 170, 66)), (0.55, (219, 129, 38)), (0.86, (150, 66, 34)), (1.0, (112, 48, 28))],
            (x0, y0), (x0, y0 + th), 1.0)
    # brilho superior e sombra inferior
    L.line([(x0 + 1, y0 + 1.0), (x1 - 1, y0 + skew + 1.0)], (255, 244, 200), 1.3, 0.8)
    L.line([(x0 + 1, y0 + th - 1.0), (x1 - 1, y0 + skew + th - 1.0)], (70, 30, 20), 1.3, 0.7)
    if rivets:
        n = max(2, int(abs(x1 - x0) / 20))
        for i in range(n):
            t = (i + 0.5) / n
            rx = x0 + (x1 - x0) * t
            ry = y0 + skew * t + th * 0.5
            L.ellipse(rx, ry, 1.8, 1.8, (255, 232, 176), 0.65)
            L.ellipse(rx + 0.7, ry + 0.8, 1.1, 1.1, (104, 44, 22), 0.55)


def draw_stone_block(L, x0, y0, x1, y1, skew_top=0.0, c_top=(84, 106, 164), c_mid=(48, 65, 114), c_bot=(26, 37, 72), hi_a=0.55):
    """Bloco/paralelepípedo de pedra retangular com bisel simples."""
    pts = [(x0 + skew_top, y0), (x1 + skew_top, y0), (x1, y1), (x0, y1)]
    L.gpoly(pts, [(0.0, c_top), (0.5, c_mid), (1.0, c_bot)], (x0, y0), (x1, y1), 1.0)
    L.line([(x0 + skew_top + 1, y0 + 1), (x1 + skew_top - 1, y0 + 1)], (178, 202, 255), 1.4, hi_a)
    L.line([(x0 + 1, y0 + 1.5), (x0 + 1, y1 - 1)], (150, 178, 240), 1.2, hi_a * 0.55)
    L.line([(x1 - 1 + skew_top * 0.5, y0 + 1.5), (x1 - 1, y1 - 1)], (8, 12, 28), 1.5, 0.55)
    L.line([(x0 + 1, y1 - 1), (x1 - 1, y1 - 1)], (6, 9, 22), 1.5, 0.6)


def arch_window_pts(x, y_bot, w, h, arch=True):
    """Contorno de janela (arco românico no topo)."""
    r = w * 0.5
    if not arch:
        return [(x - r, y_bot), (x - r, y_bot - h), (x + r, y_bot - h), (x + r, y_bot)]
    ys = y_bot - h + r
    pts = [(x - r, y_bot), (x - r, ys)]
    for i in range(1, 10):
        a = math.pi - math.pi * i / 10
        pts.append((x + r * math.cos(a), ys - r * math.sin(a)))
    pts += [(x + r, ys), (x + r, y_bot)]
    return pts


def draw_window(L, E, x, y_bot, w, h, lit=True, arch=True, seed=1, frame=3.2, split=True, panes=1):
    """Janela de ruína: moldura de pedra clara + vidro âmbar emissivo (ou escuro) + cruz de caixilho."""
    inner = arch_window_pts(x, y_bot, w, h, arch)
    # moldura externa (pedra chanfrada)
    ow, oh = w + frame * 2, h + frame * 1.2
    outer = arch_window_pts(x, y_bot + frame * 0.5, ow, oh, arch)
    L.poly(outer, (96, 120, 178), 1.0)
    # lado direito/inferior da moldura em sombra
    L.line([(x + w * 0.5 + frame, y_bot - h * 0.5), (x + w * 0.5 + frame, y_bot + frame * 0.4)], (18, 26, 54), 2.0, 0.8)
    L.line([(x - w * 0.5 - frame, y_bot + frame * 0.4), (x + w * 0.5 + frame, y_bot + frame * 0.4)], (14, 20, 44), 2.2, 0.85)
    L.line([(x - w * 0.5 - frame + 0.5, y_bot - h * 0.5), (x - w * 0.5 - frame + 0.5, y_bot + frame * 0.2)], (190, 212, 255), 1.2, 0.6)
    # peitoril saliente
    L.poly([(x - w * 0.5 - frame - 2.5, y_bot + frame * 0.35), (x + w * 0.5 + frame + 2.5, y_bot + frame * 0.35),
            (x + w * 0.5 + frame + 1.5, y_bot + frame * 0.35 + 3.4), (x - w * 0.5 - frame - 1.5, y_bot + frame * 0.35 + 3.4)], (120, 146, 204), 1.0)
    L.poly([(x - w * 0.5 - frame - 1.2, y_bot + frame * 0.35 + 3.0), (x + w * 0.5 + frame + 1.2, y_bot + frame * 0.35 + 3.0),
            (x + w * 0.5 + frame + 0.6, y_bot + frame * 0.35 + 6.0), (x - w * 0.5 - frame - 0.6, y_bot + frame * 0.35 + 6.0)], (12, 18, 40), 0.62)
    if lit:
        stops = [(0.0, (255, 238, 184)), (0.35, (255, 200, 96)), (0.70, (255, 150, 44)), (1.0, (214, 92, 26))]
        E.gpoly(inner, stops, (x, y_bot), (x - w * 0.15, y_bot - h), 1.0)
        # núcleo quente deslocado (chama/lanterna interna)
        E.glow(x, y_bot - h * 0.36, w * 0.62, h * 0.52, (255, 250, 220), 0.55, 1.8, 'screen')
        # reflexo diagonal no vidro
        E.poly([(x - w * 0.36, y_bot - h * 0.18), (x - w * 0.12, y_bot - h * 0.18), (x - w * 0.36, y_bot - h * 0.62)], (255, 250, 228), 0.22)
    else:
        E.gpoly(inner, [(0.0, (30, 46, 88)), (0.6, (16, 26, 54)), (1.0, (10, 17, 38))], (x, y_bot), (x, y_bot - h), 1.0)
    # caixilho (cruz) e borda interna escura
    L.line(inner + [inner[0]], (48, 30, 30) if lit else (8, 12, 26), 1.7, 0.86, closed=True)
    if split:
        if panes == 1:
            L.line([(x, y_bot - 1), (x, y_bot - h + 1.5)], (54, 32, 28) if lit else (8, 12, 26), 1.6, 0.85)
        else:
            for k in range(1, panes):
                px = x - w * 0.5 + w * k / panes
                L.line([(px, y_bot - 1), (px, y_bot - h + 1.5)], (54, 32, 28) if lit else (8, 12, 26), 1.5, 0.82)
        hy = y_bot - h * 0.42
        L.line([(x - w * 0.5 + 1, hy), (x + w * 0.5 - 1, hy)], (54, 32, 28) if lit else (8, 12, 26), 1.5, 0.82)


def draw_rune_diamond(E, x, y, r, col=(255, 224, 150), width=1.8, alpha=1.0, dot=True, inner=True):
    """Runa losango (contorno + ponto interno) com brilho."""
    pts = [(x, y - r), (x + r * 0.72, y), (x, y + r), (x - r * 0.72, y)]
    E.line(pts + [pts[0]], col, width, alpha, closed=True)
    if inner:
        k = 0.48
        p2 = [(x, y - r * k), (x + r * 0.72 * k, y), (x, y + r * k), (x - r * 0.72 * k, y)]
        E.poly(p2, col, 0.85 * alpha)
    elif dot:
        E.ellipse(x, y, max(0.8, r * 0.18), max(0.8, r * 0.18), (255, 248, 228), alpha)


def draw_rune_chain(E, x, ys, r, col=(255, 224, 150), width=1.8, alpha=1.0, ticks=True, inner=True):
    """Corrente vertical de runas: losangos ligados por um fio de luz."""
    E.line([(x, ys[0] - r), (x, ys[-1] + r)], col, width * 0.85, alpha * 0.9)
    for i, y in enumerate(ys):
        draw_rune_diamond(E, x, y, r, col, width, alpha, inner=inner)
        if ticks:
            E.line([(x - r * 0.34, y - r - 5), (x + r * 0.34, y - r - 5)], col, width * 0.7, alpha * 0.7)
            E.line([(x - r * 0.34, y + r + 5), (x + r * 0.34, y + r + 5)], col, width * 0.7, alpha * 0.7)


def draw_rune_tick(E, x, y, s, kind=0, col=(255, 214, 132), width=1.5, alpha=1.0):
    """Pequenos glifos geométricos variados."""
    if kind == 0:  # losango aberto
        pts = [(x, y - s), (x + s * 0.8, y), (x, y + s), (x - s * 0.8, y)]
        E.line(pts + [pts[0]], col, width, alpha, closed=True)
    elif kind == 1:  # chevron duplo
        E.line([(x - s * 0.8, y - s * 0.6), (x, y), (x - s * 0.8, y + s * 0.6)], col, width, alpha)
        E.line([(x + s * 0.1, y - s * 0.6), (x + s * 0.9, y), (x + s * 0.1, y + s * 0.6)], col, width, alpha)
    elif kind == 2:  # círculo com ponto
        pts = ellipse_pts(x, y, s * 0.8, s * 0.8, 0, 14)
        E.line(pts + [pts[0]], col, width, alpha, closed=True)
        E.ellipse(x, y, s * 0.24, s * 0.24, col, alpha)
    elif kind == 3:  # haste com barra
        E.line([(x, y - s), (x, y + s)], col, width, alpha)
        E.line([(x - s * 0.6, y - s * 0.2), (x + s * 0.6, y - s * 0.2)], col, width, alpha)
        E.line([(x - s * 0.4, y + s * 0.45), (x + s * 0.4, y + s * 0.45)], col, width * 0.8, alpha)
    elif kind == 4:  # triângulo
        pts = [(x, y - s), (x + s * 0.85, y + s * 0.7), (x - s * 0.85, y + s * 0.7)]
        E.line(pts + [pts[0]], col, width, alpha, closed=True)
    elif kind == 5:  # zigue-zague (raio)
        E.line([(x - s * 0.5, y - s), (x + s * 0.45, y - s * 0.2), (x - s * 0.35, y + s * 0.15), (x + s * 0.55, y + s)], col, width, alpha)


def crystal_polys(x, y_base, length, width, ang, bul=0.34):
    """Prisma de cristal: retorna (contorno, faceta_esq, faceta_centro, faceta_dir) em coordenadas do canvas.

    ang = ângulo em radianos a partir do eixo vertical para cima (positivo = inclina p/ direita)."""
    ca, sa = math.cos(ang), math.sin(ang)

    def P(u, v):  # u = ao longo do eixo (0 base → length ponta), v = lateral
        # eixo para cima rotacionado
        ex, ey = sa, -ca
        px, py = ca, sa
        return (x + ex * u + px * v, y_base + ey * u + py * v)

    hw = width * 0.5
    b0 = P(0, -hw * 0.86)
    b1 = P(0, hw * 0.86)
    m0 = P(length * bul, -hw * 1.12)
    m1 = P(length * bul, hw * 1.12)
    s0 = P(length * 0.72, -hw * 0.74)
    s1 = P(length * 0.72, hw * 0.74)
    tip = P(length, 0.0)
    ridge_top = P(length * 0.82, -hw * 0.05)
    ridge_bot = P(length * 0.08, -hw * 0.05)
    outline = [b0, m0, s0, tip, s1, m1, b1]
    left = [b0, m0, s0, tip, ridge_top, ridge_bot]
    mid = [ridge_bot, ridge_top, tip, s1, m1, b1]
    right_lit = [ridge_bot, ridge_top, tip, s0, m0, b0]   # face esquerda (voltada p/ luz)
    return outline, right_lit, mid, [b0, b1, ridge_bot]


def draw_crystal(L, E, x, y_base, length, width, ang, seed=1, hue='violet', lit_left=True, glow=0.55, facet=0.36):
    """Cristal facetado com faces clara/média/escura, aresta viva e ponta luminosa."""
    if hue == 'violet':
        c_lit, c_mid, c_dark, c_deep, c_rim, c_glow = (232, 216, 255), (167, 123, 255), (100, 62, 190), (54, 32, 122), (250, 240, 255), (150, 100, 255)
    elif hue == 'amber':
        c_lit, c_mid, c_dark, c_deep, c_rim, c_glow = (255, 240, 190), (255, 178, 62), (219, 129, 38), (128, 56, 30), (255, 250, 226), (255, 170, 66)
    else:  # ice / azul
        c_lit, c_mid, c_dark, c_deep, c_rim, c_glow = (226, 240, 255), (130, 172, 246), (70, 100, 190), (34, 48, 112), (246, 250, 255), (120, 170, 255)
    outline, face_a, mid, side = crystal_polys(x, y_base, length, width, ang, facet)
    if not lit_left:
        c_lit, c_dark = c_dark, c_lit
    b0, b1, ridge_bot = side
    tip = outline[3]
    # face voltada para a luz (gradiente base→ponta)
    L.gpoly(face_a, [(0.0, c_dark), (0.35, c_mid), (0.75, c_lit), (1.0, c_rim)], b0, tip, 0.98)
    # face central (mais escura, translúcida)
    L.gpoly(mid, [(0.0, c_deep), (0.45, c_dark), (0.85, c_mid), (1.0, c_lit)], ridge_bot, tip, 0.94)
    # aresta central
    L.line([ridge_bot, tip], c_rim, max(0.9, width * 0.035), 0.55)
    # contorno
    L.line(outline + [outline[0]], c_deep, max(1.0, width * 0.05), 0.5, closed=True)
    # brilho interno perto da ponta
    tx, ty = tip
    bx, by = b0
    ix, iy = tx + (bx - tx) * 0.12, ty + (by - ty) * 0.12
    E.glow(ix, iy, length * 0.30, length * 0.30, c_glow, glow, 2.0, 'add')
    E.line([lerp_pts(ridge_bot, tip, 0.62), lerp_pts(ridge_bot, tip, 0.9)], c_rim, max(0.9, width * 0.05), 0.55)
    return outline, tip


def draw_crystal_cluster(L, E, x, y_base, items, seed=1, hue='violet', glow=0.5):
    """items: lista de (dx, dy_base, comprimento, largura, ângulo_rad, hue_opcional)."""
    for i, it in enumerate(items):
        dx, dy, ln, wd, ang = it[:5]
        h = it[5] if len(it) > 5 else hue
        draw_crystal(L, E, x + dx, y_base + dy, ln, wd, ang, seed + i * 7, h, lit_left=(ang <= 0.05), glow=glow)

# ===========================================================================
# Rochas flutuantes, soquetes, santuário, roda e anel da arena
# ===========================================================================
def rock_outline(top_pts, tips, left_wall, right_wall):
    """Contorno de ilha flutuante: topo (esq→dir), parede direita, pontas (dir→esq,
    com vales rasos entre elas) e parede esquerda (baixo→cima)."""
    pts = list(top_pts) + list(right_wall)
    for i in range(len(tips) - 1):
        a, b = tips[i], tips[i + 1]
        ya, yb = a[1], b[1]
        yv = min(ya, yb) - (abs(ya - yb) * 0.35 + 16)
        xv = (a[0] + b[0]) * 0.5 + (b[0] - a[0]) * 0.04
        pts.append(a)
        pts.append((xv, yv))
    pts += list(tips[-1:]) + list(left_wall)
    return pts


def build_rock(art, outline, top_pts, seed, c_top=(84, 108, 168), c_mid=(46, 64, 112), c_bot=(22, 32, 66),
               c_deep=(9, 14, 34), facet_n=14, strata_n=5, cracks_n=5, tex=0.12):
    """Rocha flutuante pictórica: gradiente, facetas angulares, estratos, rachaduras, textura e bisel."""
    W, H = art.W, art.H
    ys = [p[1] for p in outline]
    xs = [p[0] for p in outline]
    y0, y1 = min(ys), max(ys)
    x0, x1 = min(xs), max(xs)
    rock = Layer(W, H)
    rock.gpoly(outline, [(0.0, c_top), (0.26, c_mid), (0.60, c_bot), (1.0, c_deep)], (0, y0), (0, y1), 1.0)
    rng = np.random.default_rng(seed)
    fac = Layer(W, H)
    for i in range(facet_n):
        tx = x0 + (x1 - x0) * rng.uniform(0.05, 0.95)
        tp = min(top_pts, key=lambda p: abs(p[0] - tx))
        dx = rng.uniform(-0.09, 0.09) * (x1 - x0)
        dy = rng.uniform(0.14, 0.55) * (y1 - y0)
        tri = [tp, (tp[0] + dx * 0.55 + rng.uniform(-14, 14), tp[1] + dy * 0.32), (tp[0] + dx, tp[1] + dy)]
        if rng.random() < 0.5:
            fac.poly(tri, (150, 178, 240), rng.uniform(0.08, 0.17))
        else:
            fac.poly(tri, (8, 12, 30), rng.uniform(0.16, 0.34))
    for i in range(facet_n * 2):
        cx = rng.uniform(x0 + 0.06 * (x1 - x0), x1 - 0.06 * (x1 - x0))
        cy = rng.uniform(y0 + 0.10 * (y1 - y0), y0 + 0.82 * (y1 - y0))
        w = rng.uniform(0.035, 0.085) * (x1 - x0)
        h = rng.uniform(0.06, 0.16) * (y1 - y0)
        pts = ellipse_pts(cx, cy, w, h, rng.uniform(-0.6, 0.6), int(rng.integers(3, 6)), 0.4, rng)
        if rng.random() < 0.42:
            fac.poly(pts, (170, 194, 248), rng.uniform(0.07, 0.15))
        else:
            fac.poly(pts, (7, 10, 26), rng.uniform(0.18, 0.36))
    for i in range(strata_n):
        yy = y0 + (y1 - y0) * rng.uniform(0.16, 0.86)
        pts = []
        n = 8
        xa = x0 + (x1 - x0) * rng.uniform(0.02, 0.25)
        xb = x1 - (x1 - x0) * rng.uniform(0.02, 0.25)
        for k in range(n + 1):
            f = k / n
            pts.append((xa + (xb - xa) * f, yy + math.sin(f * rng.uniform(3.0, 6.0) + i) * 5.0 + rng.uniform(-2.5, 2.5)))
        fac.line(pts, (6, 9, 24), rng.uniform(1.2, 2.4), rng.uniform(0.28, 0.46))
        fac.line([(px, py + 2.0) for px, py in pts], (160, 186, 244), 1.0, 0.12)
    for i in range(cracks_n):
        sx = rng.uniform(x0 + 0.12 * (x1 - x0), x1 - 0.12 * (x1 - x0))
        sy = rng.uniform(y0 + 0.14 * (y1 - y0), y0 + 0.55 * (y1 - y0))
        pts = [(sx, sy)]
        for k in range(5):
            sx += rng.uniform(-16, 16)
            sy += rng.uniform(8, 24)
            pts.append((sx, sy))
        fac.line(pts, (5, 8, 22), 1.6, 0.6)
    fac.clip_to(rock)
    rock.over_layer(fac)
    rock.texture(seed * 3 + 1, scale=11.0, amp=tex, fine=2.8, fine_amp=0.045)
    rock.bevel(light=LIGHT, hi=(198, 218, 255), lo=(4, 6, 18), width=2.4, hi_amt=0.52, lo_amt=0.52)
    return rock


def rock_top_light(art, top_pts, col=(190, 212, 255), width=2.2, alpha=0.78):
    """Realce de luz na borda superior da ilha (luz fria de cima)."""
    L = Layer(art.W, art.H)
    L.line(top_pts, col, width, alpha)
    L.line([(x, y + 2.8) for x, y in top_pts], (120, 150, 214), 1.5, 0.35)
    art.comp(L, 1.0, 'over')


def draw_socket(L, E, cx, cy, r, ring_w=11.0, rivets=8, runes=True, plate=True):
    """Soquete circular VAZIO (sem gema): aro de cobre, bisel de pedra, fundo rebaixado escuro."""
    r_copper = r + ring_w
    if plate:
        L.gpoly(ellipse_pts(cx, cy, r_copper + 11, r_copper + 11, 0, 40),
                [(0.0, (82, 104, 162)), (0.5, (44, 60, 110)), (1.0, (20, 30, 62))],
                (cx - r_copper, cy - r_copper), (cx + r_copper, cy + r_copper), 1.0)
        ep = ellipse_pts(cx, cy, r_copper + 4.5, r_copper + 4.5, 0, 44)
        L.line(ep + [ep[0]], (10, 14, 32), 1.6, 0.6, closed=True)
    L.gpoly(ellipse_pts(cx, cy, r_copper, r_copper, 0, 40),
            [(0.0, (255, 226, 150)), (0.25, (246, 172, 68)), (0.55, (214, 126, 40)), (0.82, (146, 68, 34)), (1.0, (98, 44, 28))],
            (cx - r_copper * 0.9, cy - r_copper * 0.9), (cx + r_copper * 0.9, cy + r_copper * 0.9), 1.0)
    L.gpoly(ellipse_pts(cx, cy, r + 1.5, r + 1.5, 0, 36),
            [(0.0, (150, 176, 236)), (0.5, (74, 96, 152)), (1.0, (28, 40, 78))],
            (cx - r, cy - r), (cx + r, cy + r), 1.0)
    L.gpoly(ellipse_pts(cx, cy, r - 2.2, r - 2.2, 0, 36),
            [(0.0, (26, 38, 78)), (0.45, (13, 20, 46)), (1.0, (5, 8, 20))],
            (cx - r * 0.6, cy - r * 0.7), (cx + r * 0.7, cy + r * 0.8), 1.0)
    L.arc(cx, cy, r - 1.2, r - 1.2, math.pi * 1.05, math.pi * 1.95, (2, 4, 12), 2.4, 0.75, 20)
    L.arc(cx, cy, r - 1.2, r - 1.2, math.pi * 0.08, math.pi * 0.92, (170, 196, 255), 1.8, 0.55, 20)
    L.arc(cx, cy, r_copper - 1.0, r_copper - 1.0, math.pi * 0.95, math.pi * 1.72, (255, 244, 208), 1.8, 0.75, 22)
    L.arc(cx, cy, r + ring_w * 0.5, r + ring_w * 0.5, 0.1, 1.5, (255, 214, 130), 1.2, 0.4, 18)
    for i in range(rivets):
        a = TAU * (i + 0.5) / rivets
        rx_, ry_ = cx + math.cos(a) * (r + ring_w * 0.5), cy + math.sin(a) * (r + ring_w * 0.5)
        L.ellipse(rx_, ry_, 1.9, 1.9, (255, 236, 184), 0.72)
        L.ellipse(rx_ + 0.7, ry_ + 0.8, 1.15, 1.15, (96, 42, 22), 0.6)
    if runes:
        for i in range(4):
            a = TAU * i / 4 + math.pi * 0.25
            rx_, ry_ = cx + math.cos(a) * (r + ring_w * 0.5), cy + math.sin(a) * (r + ring_w * 0.5)
            draw_rune_diamond(E, rx_, ry_, max(2.2, ring_w * 0.3), (255, 232, 170), 1.3, 0.9, inner=True)
    E.arc(cx, cy, r * 0.72, r * 0.72, 0, TAU, (255, 170, 70), 2.2, 0.42, 26)
    E.glow(cx, cy, r * 0.78, r * 0.78, (255, 150, 60), 0.42, 2.2, 'add')
    E.glow(cx - r * 0.25, cy - r * 0.3, r * 0.5, r * 0.5, (255, 200, 120), 0.22, 2.4, 'add')


def draw_wing(L, E, gx, gy, side=-1, length=1.0, tilt=0.0):
    """Asa/lamela curva de pedra com veio âmbar e ponta de cristal (lado -1 esquerdo, +1 direito)."""
    s = side
    sc = length
    base_out = (gx + s * 30 * sc, gy + 52 * sc)
    tip = (gx + s * 118 * sc, gy - 64 * sc + tilt)
    c1, c2 = (gx + s * 96 * sc, gy + 34 * sc), (gx + s * 126 * sc, gy - 16 * sc + tilt * 0.5)
    c3, c4 = (gx + s * 104 * sc, gy - 40 * sc + tilt * 0.8), (gx + s * 62 * sc, gy + 6 * sc)
    outer = bez3(base_out, c1, c2, tip, 16)
    inner = bez3(tip, c3, c4, (gx + s * 36 * sc, gy + 30 * sc), 16)
    wing = outer + inner[1:]
    if s < 0:
        L.gpoly(wing, [(0.0, (26, 38, 78)), (0.35, (54, 74, 132)), (0.72, (92, 120, 186)), (1.0, (170, 196, 250))], base_out, tip, 1.0)
    else:
        L.gpoly(wing, [(0.0, (20, 30, 66)), (0.4, (40, 56, 108)), (0.75, (66, 90, 152)), (1.0, (118, 144, 208))], base_out, tip, 1.0)
    ridge = bez3((gx + s * 34 * sc, gy + 40 * sc), (gx + s * 70 * sc, gy + 24 * sc), (gx + s * 92 * sc, gy - 16 * sc + tilt * 0.5), tip, 14)
    under = ridge + inner[::-1][1:]
    L.poly(under, (10, 14, 34), 0.34)
    L.line(ridge, (206, 224, 255) if s < 0 else (150, 170, 226), 2.2, 0.72)
    L.line(bez3((gx + s * 34 * sc, gy + 44 * sc), (gx + s * 70 * sc, gy + 28 * sc), (gx + s * 92 * sc, gy - 12 * sc + tilt * 0.5), (tip[0], tip[1] + 4), 14),
           (8, 12, 28), 1.6, 0.5)
    L.line(outer, (214, 230, 255) if s < 0 else (170, 190, 240), 2.0, 0.78)
    L.line(inner, (8, 12, 28), 2.0, 0.62)
    tip_in = lerp_pts(tip, (gx, gy), 0.14)
    vein = bez3((gx + s * 44 * sc, gy + 34 * sc), (gx + s * 74 * sc, gy + 14 * sc), (gx + s * 92 * sc, gy - 24 * sc + tilt * 0.5), tip_in, 16)
    E.line(vein, (255, 196, 96), 2.2, 0.85)
    E.line(vein, (255, 240, 200), 0.9, 0.9)
    for f in (0.34, 0.56, 0.78):
        px, py = vein[int(f * (len(vein) - 1))]
        draw_rune_diamond(E, px - s * 3, py + 2, max(2.4, 4.6 * sc), (255, 226, 160), 1.4, 0.92, inner=True)
    draw_crystal(L, E, tip[0] - s * 6 * sc, tip[1] + 12 * sc, 34 * sc, 11 * sc, s * 0.62, hue='violet', lit_left=(s < 0), glow=0.55)
    for j, (drop, kk) in enumerate(((24, 1.0), (48, 0.86))):
        b0 = (gx + s * (34 + j * 3) * sc, gy + (50 + j * 6) * sc)
        t1 = (gx + s * (128 - j * 12) * sc, gy + (-10 + drop) * sc)
        co1 = (gx + s * (84 - j * 8) * sc, gy + (26 + drop * 0.5) * sc)
        co2 = (gx + s * (116 - j * 10) * sc, gy + (drop * 0.35) * sc)
        co3 = (gx + s * (98 - j * 8) * sc, gy + (6 + drop * 0.55) * sc)
        co4 = (gx + s * 58 * sc, gy + (42 + drop * 0.3) * sc)
        outer2 = bez3(b0, co1, co2, t1, 12)
        inner2 = bez3(t1, co3, co4, (gx + s * 36 * sc, gy + (44 + j * 4) * sc), 12)
        lam = outer2 + inner2[1:]
        L.gpoly(lam, [(0.0, (22, 32, 68)), (0.45, (46, 64, 116)), (1.0, (116, 142, 206) if s < 0 else (74, 96, 160))], b0, t1, 0.97)
        L.line(outer2, (170, 194, 246) if s < 0 else (120, 142, 204), 1.8, 0.7)
        L.line(inner2, (8, 12, 28), 1.7, 0.55)
        v2 = bez3(lerp_pts(b0, tip_in, 0.1), co1, co2, lerp_pts(t1, tip_in, 0.1), 10)
        E.line(v2, (255, 190, 90), 1.6, 0.72)


def draw_sanctuary(art, gx, gy, scale=1.0, seed=7):
    """Santuário das asas: soquete da gema principal ladeado por asas de pedra/cristal e púlpito."""
    W, H = art.W, art.H
    L = Layer(W, H)
    E = Layer(W, H)
    s = scale
    ytop = gy + 44 * s
    L.gpoly(ellipse_pts(gx, gy, 62 * s, 60 * s, 0, 36), [(0.0, (74, 96, 154)), (0.55, (38, 54, 102)), (1.0, (16, 24, 52))],
            (gx - 55 * s, gy - 55 * s), (gx + 55 * s, gy + 55 * s), 1.0)
    L.arc(gx, gy, 58 * s, 56 * s, 0, TAU, (12, 17, 38), 2.2, 0.7, 36)
    for side in (-1, 1):
        draw_wing(L, E, gx, gy, side, length=s, tilt=0.0)
    for i, (hw, y0, y1) in enumerate(((52, 0, 16), (78, 14, 34), (108, 32, 54))):
        yy0, yy1 = ytop + y0 * s, ytop + y1 * s
        draw_stone_block(L, gx - hw * s, yy0, gx + hw * s, yy1, skew_top=0, c_top=(92, 116, 176), c_mid=(50, 68, 120), c_bot=(24, 34, 68))
        draw_copper_band(L, gx - hw * s + 5 * s, gx + hw * s - 5 * s, yy0 + 3.5 * s, 4.2 * s, rivets=True)
        for k in range(3):
            px = gx + (k - 1) * hw * 0.55 * s
            draw_rune_diamond(E, px, (yy0 + yy1) * 0.5 + 2.2 * s, 4.4 * s, (255, 224, 150), 1.6, 0.85, inner=True)
    for dx, ang in ((-96, -0.5), (96, 0.5), (-64, -0.28), (64, 0.28)):
        draw_crystal(L, E, gx + dx * s, ytop + 36 * s, 30 * s, 11 * s, ang, hue='violet', lit_left=(dx < 0), glow=0.4)
    draw_socket(L, E, gx, gy, 34 * s, ring_w=11.5 * s, rivets=8, runes=True, plate=True)
    E.arc(gx, gy, 50 * s, 50 * s, math.pi * 1.08, math.pi * 1.92, (255, 206, 120), 1.8, 0.55, 24)
    L.texture(seed, scale=8, amp=0.08, fine=2.6, fine_amp=0.035)
    L.cast_to(art)
    cast_emissive(art, E, glow_specs=((3.5, 0.42), (13.0, 0.24)))


def draw_wheel_mount(art, cx, cy, R=150.0, r_sock=44.0, seed=13):
    """Roda mecânica voltaica com soquete central vazio (gema desenhada pelo cliente)."""
    W, H = art.W, art.H
    L = Layer(W, H)
    E = Layer(W, H)
    L.gpoly(ellipse_pts(cx, cy, R + 14, R + 14, 0, 56), [(0.0, (58, 78, 132)), (0.45, (32, 46, 88)), (1.0, (12, 18, 42))],
            (cx - R, cy - R), (cx + R, cy + R), 1.0)
    L.arc(cx, cy, R + 10, R + 10, 0, TAU, (8, 12, 30), 3.0, 0.72, 56)
    L.arc(cx, cy, R + 11, R + 11, math.pi * 0.9, math.pi * 1.75, (150, 178, 240), 2.0, 0.55, 26)
    r_out, r_in = R, R - 30
    nseg = 12
    for i in range(nseg):
        a0 = TAU * i / nseg - math.pi / 2 + 0.025
        a1 = TAU * (i + 1) / nseg - math.pi / 2 - 0.025
        n = 6
        outer = [(cx + math.cos(a0 + (a1 - a0) * k / n) * r_out, cy + math.sin(a0 + (a1 - a0) * k / n) * r_out) for k in range(n + 1)]
        inner = [(cx + math.cos(a1 + (a0 - a1) * k / n) * r_in, cy + math.sin(a1 + (a0 - a1) * k / n) * r_in) for k in range(n + 1)]
        seg = outer + inner
        am = (a0 + a1) * 0.5
        copper = (i % 2 == 0)
        if copper:
            c0, c1, c2 = (255, 212, 128), (206, 122, 42), (104, 48, 28)
        else:
            c0, c1, c2 = (118, 142, 200), (56, 76, 130), (20, 30, 62)
        p0 = (cx + math.cos(am) * r_out, cy + math.sin(am) * r_out)
        p1 = (cx + math.cos(am) * r_in, cy + math.sin(am) * r_in)
        L.gpoly(seg, [(0.0, c0), (0.5, c1), (1.0, c2)], p0, p1, 1.0)
        rm = (r_out + r_in) * 0.5
        rxp, ryp = cx + math.cos(am) * rm, cy + math.sin(am) * rm
        if copper:
            draw_rune_diamond(E, rxp, ryp, 5.2, (255, 244, 206), 1.7, 0.92, inner=(i % 4 == 0))
        else:
            draw_rune_tick(E, rxp, ryp, 4.6, kind=(i // 2) % 6, col=(255, 214, 130), width=1.6, alpha=0.8)
    for i in range(nseg):
        a = TAU * i / nseg - math.pi / 2
        p0 = (cx + math.cos(a) * r_out, cy + math.sin(a) * r_out)
        p1 = (cx + math.cos(a) * r_in, cy + math.sin(a) * r_in)
        L.line([p0, p1], (8, 11, 26), 2.4, 0.78)
    L.arc(cx, cy, r_out - 1.2, r_out - 1.2, 0, TAU, (10, 14, 32), 2.2, 0.6, 56)
    L.arc(cx, cy, r_out - 0.8, r_out - 0.8, math.pi * 0.86, math.pi * 1.72, (240, 246, 255), 2.4, 0.72, 30)
    L.arc(cx, cy, r_out - 0.8, r_out - 0.8, -0.15, 1.0, (6, 9, 22), 2.8, 0.7, 22)
    L.gpoly(ellipse_pts(cx, cy, r_in + 1, r_in + 1, 0, 48), [(0.0, (255, 224, 150)), (0.3, (236, 160, 62)), (0.65, (186, 100, 40)), (1.0, (96, 44, 26))],
            (cx - r_in, cy - r_in), (cx + r_in, cy + r_in), 1.0)
    hole = Layer(W, H)
    hole.ellipse(cx, cy, r_in - 7, r_in - 7, (13, 18, 42), 1.0)
    L.over_layer(hole)
    r_hub = r_sock + 18
    nsp = 8
    for i in range(nsp):
        a = TAU * i / nsp + math.pi / 8
        ca, sa = math.cos(a), math.sin(a)
        pa, pb = -sa, ca
        w0, w1 = 5.2, 8.0
        r0, r1 = r_hub - 2, r_in - 4
        sp = [(cx + ca * r0 + pa * w0, cy + sa * r0 + pb * w0), (cx + ca * r1 + pa * w1, cy + sa * r1 + pb * w1),
              (cx + ca * r1 - pa * w1, cy + sa * r1 - pb * w1), (cx + ca * r0 - pa * w0, cy + sa * r0 - pb * w0)]
        lit = ca * -0.55 + sa * -0.83
        if lit > -0.1:
            L.gpoly(sp, [(0.0, (255, 218, 140)), (0.45, (226, 146, 56)), (1.0, (128, 62, 32))], sp[0], sp[2], 1.0)
            L.line([sp[0], sp[1]], (255, 240, 198), 1.5, 0.7)
        else:
            L.gpoly(sp, [(0.0, (170, 96, 46)), (0.5, (120, 62, 36)), (1.0, (70, 34, 26))], sp[0], sp[2], 1.0)
            L.line([sp[0], sp[1]], (240, 190, 120), 1.2, 0.4)
        L.line([sp[3], sp[2]], (8, 10, 24), 1.5, 0.6)
        rm = (r0 + r1) * 0.5 + 4
        L.ellipse(cx + ca * rm, cy + sa * rm, 2.4, 2.4, (255, 236, 184), 0.7)
        L.ellipse(cx + ca * rm + 0.8, cy + sa * rm + 0.9, 1.3, 1.3, (84, 36, 22), 0.6)
    draw_socket(L, E, cx, cy, r_sock, ring_w=13.0, rivets=10, runes=True, plate=True)
    for i in range(0, nseg, 2):
        a = TAU * (i + 0.5) / nseg - math.pi / 2
        rm = r_out - 15
        E.glow(cx + math.cos(a) * rm, cy + math.sin(a) * rm, 10, 10, (255, 170, 70), 0.35, 2.0, 'add')
    L.texture(seed, scale=9, amp=0.07, fine=2.5, fine_amp=0.04)
    L.cast_to(art)
    cast_emissive(art, E, glow_specs=((3.5, 0.44), (12.0, 0.24)))


def draw_arena_ring(art, cx, cy, rx, ry, in_rx, in_ry, depth=26.0, seed=17, floor_light=(0.34, 0.26), glow_k=1.0, floor_k=1.0):
    """Anel/plataforma da arena visto de cima em perspectiva: parede lateral, aro de pedra
    com gomos, cobre e runas, e piso naval calmo (centro escuro para o tabuleiro)."""
    W, H = art.W, art.H
    outer = ellipse_pts(cx, cy, rx, ry, 0, 110)
    inner = ellipse_pts(cx, cy, in_rx, in_ry, 0, 110)
    # ---------- parede lateral (espessura do disco) ----------
    SW = Layer(W, H)
    SW.gpoly(ellipse_pts(cx, cy + depth, rx * 0.996, ry * 0.992, 0, 100),
             [(0.0, (40, 54, 100)), (0.35, (24, 35, 72)), (0.7, (13, 20, 44)), (1.0, (6, 9, 22))],
             (cx, cy + depth - ry), (cx, cy + depth + ry), 1.0)
    sg = Layer(W, H)
    for k in range(0, 49):
        a = math.pi * k / 48.0
        ca, sa = math.cos(a), math.sin(a)
        p0 = (cx + rx * ca, cy + ry * sa)
        p1 = (p0[0], p0[1] + depth)
        if k % 4 == 0:
            sg.line([p0, p1], (255, 196, 104), 2.6, 0.42)
            sg.line([(p0[0] + 1.6, p0[1] + 1), (p1[0] + 1.6, p1[1] - 1)], (92, 44, 24), 1.4, 0.5)
        else:
            sg.line([p0, (p0[0] + 0.5, p1[1])], (5, 8, 20), 2.0, 0.62)
            if k % 2 == 0:
                sg.line([(p0[0] + 2.2, p0[1] + 2), (p1[0] + 2.2, p1[1] - 1)], (140, 168, 232), 1.1, 0.16)
    # faixa de luz na base da parede lateral (reflexo do céu/neblina)
    sg.arc(cx, cy + depth, rx * 0.985, ry * 0.955, math.pi * 0.14, math.pi * 0.86, (130, 110, 210), 2.6, 0.28, 40)
    sg.clip_to(SW)
    SW.over_layer(sg)
    art.comp(SW, 1.0, 'over')

    # ---------- aro (topo) ----------
    L = Layer(W, H)
    L.gpoly(outer, [(0.0, (142, 168, 230)), (0.18, (96, 120, 182)), (0.48, (58, 76, 130)), (0.78, (33, 47, 90)), (1.0, (20, 30, 62))],
            (cx - rx * 0.72, cy - ry * 0.86), (cx + rx * 0.82, cy + ry * 0.86), 1.0)
    # máscara do anel (fora menos dentro)
    om = Layer(W, H)
    om.poly(outer, (255, 255, 255), 1.0)
    im = Layer(W, H)
    im.poly(inner, (255, 255, 255), 1.0)
    band = np.clip(om.a - im.a, 0.0, 1.0)
    rng = np.random.default_rng(seed)
    D = Layer(W, H)
    # gomos alternados (leve zigue-zague de tons)
    nseg = 44
    for i in range(nseg):
        a0 = TAU * i / nseg + 0.012
        a1 = TAU * (i + 1) / nseg - 0.012
        q = [outer[0], outer[0]]
        pts = ([(cx + rx * math.cos(a0 + (a1 - a0) * k / 4), cy + ry * math.sin(a0 + (a1 - a0) * k / 4)) for k in range(5)] +
               [(cx + in_rx * math.cos(a1 + (a0 - a1) * k / 4), cy + in_ry * math.sin(a1 + (a0 - a1) * k / 4)) for k in range(5)])
        r = rng.random()
        if r < 0.36:
            D.poly(pts, (168, 194, 252), rng.uniform(0.04, 0.11))
        elif r < 0.72:
            D.poly(pts, (6, 9, 24), rng.uniform(0.06, 0.16))
    # ranhuras concêntricas
    for f in (0.30, 0.64):
        ex, ey = rx + (in_rx - rx) * f, ry + (in_ry - ry) * f
        D.arc(cx, cy, ex, ey, 0, TAU, (7, 10, 26), 1.8, 0.46, 80)
        D.arc(cx, cy, ex - 1.4, ey - 1.2, math.pi * 0.95, math.pi * 1.75, (176, 200, 255), 1.0, 0.24, 36)
    # juntas radiais entre gomos
    for i in range(nseg):
        a = TAU * i / nseg
        p0 = (cx + (rx - 1) * math.cos(a), cy + (ry - 1) * math.sin(a))
        p1 = (cx + (in_rx + 1) * math.cos(a), cy + (in_ry + 1) * math.sin(a))
        D.line([p0, p1], (6, 9, 22), 2.0, 0.62)
        D.line([(p0[0] + 1.6, p0[1] + 1.2), (p1[0] + 1.6, p1[1] + 1.2)], (170, 196, 255), 1.0, 0.18)
    # faixa de cobre junto à borda interna
    cw = max(7.0, (ry - in_ry) * 0.16)
    ex_c, ey_c = in_rx + cw * 1.45, in_ry + cw * 1.45
    D.arc(cx, cy, ex_c, ey_c, 0, TAU, (176, 98, 44), cw, 0.95, 96)
    D.arc(cx, cy, ex_c, ey_c, math.pi * 0.86, math.pi * 1.68, (255, 214, 130), cw * 0.42, 0.82, 50)
    D.arc(cx, cy, ex_c + cw * 0.34, ey_c + cw * 0.34, math.pi * 0.05, math.pi * 0.98, (96, 44, 24), cw * 0.34, 0.62, 42)
    D.arc(cx, cy, ex_c - cw * 0.38, ey_c - cw * 0.38, math.pi * 0.95, math.pi * 1.72, (255, 240, 196), 1.5, 0.7, 44)
    # placas de runas gravadas ao redor do aro
    rc_x, rc_y = rx + (in_rx - rx) * 0.5, ry + (in_ry - ry) * 0.5
    for i in range(26):
        a = TAU * (i + 0.5) / 26
        px, py = cx + rc_x * math.cos(a), cy + rc_y * math.sin(a)
        lit = 0.75 if (math.cos(a) < 0.25 and math.sin(a) < 0.45) else 0.42
        draw_rune_tick(D, px, py, 6.2, kind=i % 6, col=(214, 228, 255), width=1.7, alpha=lit)
    # garras/batentes de cobre em 3 pontos do aro
    for adeg in (52, 90, 128):
        a = math.radians(adeg)
        ca, sa = math.cos(a), math.sin(a)
        p0 = (cx + (rx + 2) * ca, cy + (ry + 2) * sa)
        p1 = (cx + (in_rx - 3) * ca, cy + (in_ry - 3) * sa)
        D.line([p0, p1], (14, 20, 46), 11.0, 0.9)
        D.line([p0, p1], (208, 122, 44), 8.0, 0.95)
        D.line([(p0[0] - 1.2, p0[1] - 1.2), (p1[0] - 1.2, p1[1] - 1.2)], (255, 218, 140), 2.2, 0.8)
        for f in (0.2, 0.5, 0.8):
            D.ellipse(p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f, 2.2, 2.2, (255, 238, 190), 0.8)
    # lábios: externo (luz em cima/esq, sombra embaixo/dir) e interno
    D.arc(cx, cy, rx - 2.2, ry - 2.2, 0, TAU, (6, 9, 22), 3.4, 0.6, 96)
    D.arc(cx, cy, rx - 3.2, ry - 3.2, math.pi * 0.86, math.pi * 1.64, (236, 244, 255), 3.6, 0.82, 44)
    D.arc(cx, cy, rx - 7.5, ry - 7.5, math.pi * 0.9, math.pi * 1.55, (168, 194, 252), 1.8, 0.5, 36)
    D.arc(cx, cy, rx - 2.8, ry - 2.8, -0.30, 0.55, (167, 123, 255), 2.8, 0.42, 24)
    D.mask_alpha(band)
    L.over_layer(D)
    L.texture(seed + 2, scale=9.0, amp=0.10, fine=2.8, fine_amp=0.04)
    L.bevel(light=LIGHT, hi=(206, 224, 255), lo=(3, 5, 15), width=2.6, hi_amt=0.55, lo_amt=0.5)
    art.comp(L, 1.0, 'over')

    # ---------- piso (elipse interna) ----------
    ys, xs = np.where(im.a > 0.5)
    fx0, fx1 = max(0, int(xs.min()) - 4), min(W, int(xs.max()) + 5)
    fy0, fy1 = max(0, int(ys.min()) - 4), min(H, int(ys.max()) + 5)
    xg = np.arange(fx0, fx1, dtype=np.float32)[None, :] + 0.5
    yg = np.arange(fy0, fy1, dtype=np.float32)[:, None] + 0.5
    u = (xg - cx) / in_rx
    v = (yg - cy) / in_ry
    d = np.sqrt(u * u + v * v)
    yy = np.linspace(0.0, 1.0, 512, dtype=np.float32)
    ramp = grad_map(yy, [(0.0, (26, 42, 78)), (0.30, (18, 29, 56)), (0.62, (13, 22, 45)), (0.86, (9, 16, 35)), (1.0, (6, 10, 25))])
    di = np.clip(d * 0.5, 0.0, 1.0) * 2.0
    col = np.empty((fy1 - fy0, fx1 - fx0, 3), np.float32)
    for ch in range(3):
        col[..., ch] = np.interp(np.clip(d, 0, 1), np.linspace(0, 1, 512, dtype=np.float32), ramp[:, ch])
    # luz ambiente do canto superior esquerdo (tom azul-aço) e sombra no inferior direito
    lx_, ly_ = floor_light
    beam = np.clip(1.0 - (u * lx_ + v * ly_ + 0.55) / 1.4, 0.0, 1.0) ** 2.0
    col += beam[..., None] * np.array((24, 34, 62), np.float32) * floor_k
    col -= np.clip((u * ly_ + v * lx_ + 0.2), 0.0, 1.0)[..., None] * np.array((4, 5, 8), np.float32) * floor_k
    # textura sutil de pedra
    rngf = np.random.default_rng(seed + 9)
    ntex = fbm(fx1 - fx0, fy1 - fy0, max(3.0, (fx1 - fx0) / 34.0), max(2.0, (fy1 - fy0) / 26.0), 4, rngf, gain=0.55) - 0.5
    col *= (1.0 + ntex * 0.10)[..., None]
    m_in = im.a[fy0:fy1, fx0:fx1]
    sub = art.rgb[fy0:fy1, fx0:fx1]
    sub[:] = sub * (1.0 - m_in[..., None]) + np.clip(col, 0, 255) * m_in[..., None]

    # ---------- marcações do piso (calmas) ----------
    M = Layer(W, H)
    # anéis concêntricos
    for f, wd, a_ in ((0.955, 2.2, 0.45), (0.80, 2.0, 0.34), (0.62, 1.8, 0.34), (0.46, 1.6, 0.28), (0.33, 1.5, 0.22)):
        M.arc(cx, cy, in_rx * f, in_ry * f, 0, TAU, (4, 8, 20), wd, a_, 90)
        M.arc(cx, cy, in_rx * f - 1.3, in_ry * f - 1.1, math.pi * 0.94, math.pi * 1.72, (86, 120, 184), wd * 0.7, 0.34, 40)
    # anel de runas em d=0.80 (tracejado + glifos)
    n_dash = 48
    for i in range(n_dash):
        if i % 2 == 0:
            a0 = TAU * i / n_dash + 0.02
            a1 = TAU * (i + 0.72) / n_dash - 0.02
            pts = [(cx + in_rx * 0.80 * math.cos(a0 + (a1 - a0) * k / 5), cy + in_ry * 0.80 * math.sin(a0 + (a1 - a0) * k / 5)) for k in range(6)]
            warm = (i // 2) % 3 == 0
            M.line(pts, (255, 184, 92) if warm else (150, 126, 250), 2.0, 0.30)
    for i in range(24):
        a = TAU * (i + 0.5) / 24
        px, py = cx + in_rx * 0.80 * math.cos(a), cy + in_ry * 0.80 * math.sin(a)
        big = (i % 3 == 0)
        draw_rune_tick(M, px, py, 8.0 if big else 5.6, kind=i % 6, col=(255, 196, 110) if i % 2 == 0 else (160, 140, 250), width=1.8, alpha=0.36 if big else 0.26)
    # raios setoriais muito suaves
    for i in range(24):
        a = TAU * i / 24 + 0.065
        p0 = (cx + in_rx * 0.46 * math.cos(a), cy + in_ry * 0.46 * math.sin(a))
        p1 = (cx + in_rx * 0.62 * math.cos(a), cy + in_ry * 0.62 * math.sin(a))
        M.line([p0, p1], (70, 104, 170), 1.4, 0.20)
        if i % 2 == 0:
            p2 = (cx + in_rx * 0.955 * math.cos(a), cy + in_ry * 0.955 * math.sin(a))
            M.line([p1, p2], (8, 12, 28), 1.3, 0.26)
    # medalhão central: losango + quadrado rotacionado + aro
    for f, wd, a_ in ((0.235, 2.2, 0.42), (0.165, 1.7, 0.34)):
        M.arc(cx, cy, in_rx * f, in_ry * f, 0, TAU, (255, 190, 100) if f > 0.2 else (158, 134, 250), wd, a_, 48)
    for rot, sc_, col_, a_ in ((0.0, 0.145, (255, 196, 108), 0.40), (math.pi / 4, 0.105, (160, 140, 252), 0.34)):
        pts = [(cx + in_rx * sc_ * math.cos(rot + k * math.pi / 2), cy + in_ry * sc_ * math.sin(rot + k * math.pi / 2)) for k in range(4)]
        M.line(pts + [pts[0]], col_, 2.0, a_, closed=True)
    M.ellipse(cx, cy, in_rx * 0.022, in_ry * 0.022, (255, 214, 140), 0.55)
    M.mask_alpha(im.a)
    M.texture(seed + 5, scale=6.0, amp=0.05)
    art.comp(M, 1.0, 'over')
    # lábio interno do aro por cima do piso
    R2 = Layer(W, H)
    R2.arc(cx, cy, in_rx + 1.0, in_ry + 1.0, 0, TAU, (4, 7, 18), 3.0, 0.72, 96)
    R2.arc(cx, cy, in_rx + 2.0, in_ry + 2.0, math.pi * 0.88, math.pi * 1.66, (190, 212, 255), 2.4, 0.62, 44)
    R2.arc(cx, cy, in_rx + 1.4, in_ry + 1.4, -0.2, 0.6, (167, 123, 255), 2.2, 0.34, 26)
    art.comp(R2, 1.0, 'over')

    # ---------- emissivos do aro (veios âmbar, runas, cintilâncias) ----------
    E = Layer(W, H)
    # veio âmbar no cobre interno (mais forte à esquerda/topo, onde bate a luz do núcleo)
    ex_g, ey_g = in_rx + cw * 1.45, in_ry + cw * 1.45
    E.arc(cx, cy, ex_g, ey_g, 0, TAU, (255, 176, 72), 2.0, 0.34 * glow_k, 96)
    E.arc(cx, cy, ex_g, ey_g, math.pi * 0.80, math.pi * 1.72, (255, 206, 120), 2.6, 0.72 * glow_k, 52)
    E.arc(cx, cy, ex_g, ey_g, math.pi * 0.90, math.pi * 1.50, (255, 244, 210), 1.1, 0.85 * glow_k, 40)
    # runas acesas no aro (lado esquerdo/topo em âmbar; direita em violeta suave)
    lit_deg = [186, 200, 214, 228, 244, 258, 268]
    for j, adeg in enumerate(lit_deg):
        a = math.radians(adeg)
        px, py = cx + rc_x * math.cos(a), cy + rc_y * math.sin(a)
        draw_rune_tick(E, px, py, 7.2, kind=j % 6, col=(255, 222, 156), width=2.0, alpha=0.92)
        E.glow(px, py, 13, 13, (255, 170, 70), 0.55, 2.0, 'screen')
    for j, adeg in enumerate([296, 314, 336, 358, 22, 44, 70, 110, 136, 160]):
        a = math.radians(adeg)
        px, py = cx + rc_x * math.cos(a), cy + rc_y * math.sin(a)
        colr = (186, 160, 255) if j % 2 else (255, 200, 130)
        draw_rune_tick(E, px, py, 6.0, kind=(j + 2) % 6, col=colr, width=1.7, alpha=0.62)
    # pontos de luz nos batentes inferiores
    for adeg in (52, 90, 128):
        a = math.radians(adeg)
        px, py = cx + (in_rx + cw * 2.2) * math.cos(a), cy + (in_ry + cw * 2.2) * math.sin(a)
        E.glow(px, py, 9, 9, (255, 190, 100), 0.6, 2.0, 'screen')
        draw_rune_diamond(E, px, py, 4.0, (255, 236, 190), 1.6, 0.9, inner=True)
    # brilho suave do piso no lado da luz
    fg = Layer(W, H)
    fg.glow(cx - in_rx * 0.42, cy - in_ry * 0.46, in_rx * 0.62, in_ry * 0.55, (64, 96, 160), 0.36 * floor_k, 2.2, 'add')
    fg.mask_alpha(im.a)
    art.comp(fg, 1.0, 'add')
    cast_emissive(art, E, glow_specs=((3.6, 0.42 * glow_k), (13.0, 0.24 * glow_k)))


def finish_image(art, bloom=0.20, bloom_thr=0.72, bloom_sigma=0.016, bloom_tint=(1.0, 0.86, 0.72),
                 contrast=0.08, sat=1.08, warm=0.0, shadow_tint=(0.94, 1.0, 1.06), high_tint=(1.04, 1.0, 0.95),
                 vignette=0.18, vig_cx=0.5, vig_cy=0.5, vig_inner=0.45, grain=1.3, seed=1, exposure=1.0):
    arr = np.clip(art.rgb, 0.0, 255.0) / 255.0
    H, W = arr.shape[:2]
    if exposure != 1.0:
        arr = np.clip(arr * exposure, 0.0, 1.0)
    if bloom > 0:
        lum = arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722
        hl = np.clip((lum - bloom_thr) / (1.0 - bloom_thr), 0.0, 1.0) ** 1.3
        src = np.clip(arr * hl[..., None], 0.0, 1.0)
        sw, sh = max(8, W // 4), max(8, H // 4)
        small = Image.fromarray((src * 255.0).astype(np.uint8), 'RGB').resize((sw, sh), Image.BILINEAR)
        small = small.filter(ImageFilter.GaussianBlur(max(1.0, bloom_sigma * H / 4.0)))
        bl = np.asarray(small.resize((W, H), Image.BICUBIC), np.float32) / 255.0
        bl = bl * np.array(bloom_tint, np.float32)[None, None, :] * bloom
        arr = 1.0 - (1.0 - arr) * (1.0 - np.clip(bl, 0.0, 0.98))
        small2 = Image.fromarray((src * 255.0).astype(np.uint8), 'RGB').resize((max(4, sw // 4), max(4, sh // 4)), Image.BILINEAR)
        small2 = small2.filter(ImageFilter.GaussianBlur(max(1.0, bloom_sigma * H / 10.0)))
        bl2 = np.asarray(small2.resize((W, H), Image.BICUBIC), np.float32) / 255.0
        bl2 = bl2 * np.array((1.0, 0.80, 0.62), np.float32)[None, None, :] * (bloom * 0.5)
        arr = 1.0 - (1.0 - arr) * (1.0 - np.clip(bl2, 0.0, 0.9))
    if contrast > 0:
        arr = np.clip(arr, 0.0, 1.0)
        s = arr * arr * (3.0 - 2.0 * arr)
        arr = arr * (1.0 - contrast) + s * contrast
    lum = np.clip(arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722, 0.0, 1.0)
    m = smoothstep(0.06, 0.8, lum)[..., None]
    arr = arr * (np.array(shadow_tint, np.float32)[None, None, :] * (1.0 - m) + np.array(high_tint, np.float32)[None, None, :] * m)
    if sat != 1.0:
        lum = (arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722)[..., None]
        arr = lum + (arr - lum) * sat
    if warm != 0.0:
        arr[..., 0] *= (1.0 + warm * 0.65)
        arr[..., 1] *= (1.0 + warm * 0.15)
        arr[..., 2] *= (1.0 - warm * 0.75)
    if vignette > 0:
        yy = (np.arange(H, dtype=np.float32) + 0.5) / H
        xx = (np.arange(W, dtype=np.float32) + 0.5) / W
        dx = (xx[None, :] - vig_cx) / 0.5
        dy = (yy[:, None] - vig_cy) / 0.5
        d = np.sqrt(dx * dx * 0.82 + dy * dy) / 1.25
        v = 1.0 - vignette * smoothstep(vig_inner, 1.08, d) ** 1.6
        arr = arr * v[..., None]
    np.clip(arr, 0.0, 1.0, out=arr)
    if grain > 0:
        rng = np.random.default_rng(seed)
        lum = arr[..., 0] * 0.3 + arr[..., 1] * 0.59 + arr[..., 2] * 0.11
        ng = rng.normal(0.0, 1.0, (H, W)).astype(np.float32) * grain / 255.0
        ng *= (0.55 + 0.45 * (1.0 - lum))
        arr = np.clip(arr + ng[..., None], 0.0, 1.0)
    return Image.fromarray(np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8), 'RGB')


def save_jpg(img, path, quality=88, max_bytes=None, min_q=70, subsampling=2):
    icc_kw = {}
    try:
        from PIL import ImageCms
        prof = bytearray(ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes())
        prof[24:36] = b'\x07\xea\x00\x01\x00\x01\x00\x00\x00\x00\x00\x00'
        icc_kw['icc_profile'] = bytes(prof)
    except Exception:
        pass
    q = quality
    while True:
        img.save(path, 'JPEG', quality=q, optimize=True, progressive=True, subsampling=subsampling, **icc_kw)
        size = os.path.getsize(path)
        if max_bytes is None or size <= max_bytes or q <= min_q:
            break
        q = max(min_q, q - 3)
    while max_bytes is not None and size > max_bytes and q > 45:
        q -= 3
        img.save(path, 'JPEG', quality=q, optimize=True, progressive=True, subsampling=subsampling, **icc_kw)
        size = os.path.getsize(path)
    print('%-24s %dx%d  %6.1f KB (q=%d, sub=%d)' % (os.path.basename(path), img.size[0], img.size[1], size / 1024.0, q, subsampling))
    return size


def save_preview(img, name, scale=1.0):
    os.makedirs(TMP_DIR, exist_ok=True)
    p = img
    if scale != 1.0:
        p = img.resize((int(round(img.width * scale)), int(round(img.height * scale))), Image.LANCZOS)
    out = os.path.join(TMP_DIR, name)
    if name.lower().endswith('.png'):
        p.save(out, 'PNG')
    else:
        if p.mode != 'RGB':
            p = p.convert('RGB')
        p.save(out, 'JPEG', quality=90)
    return out


# ===========================================================================
# Teste de céu (desenvolvimento)
# ===========================================================================
WIDE_SKY = [
    (0.00, (4, 7, 24)),
    (0.14, (8, 12, 42)),
    (0.30, (15, 20, 66)),
    (0.48, (28, 26, 96)),
    (0.66, (56, 34, 128)),
    (0.84, (84, 44, 146)),
    (1.00, (40, 24, 88)),
]


def draw_parapet(L, E, x0, x1, y_top, h=18.0, seed=1, copper=True, studs=True, merlons=3):
    """Mureta/parapeito baixo no topo da ilha: blocos de pedra, faixa de cobre e pinos de luz."""
    rng = np.random.default_rng(seed)
    n = max(1, int(round((x1 - x0) / 26.0)))
    bw = (x1 - x0) / n
    for i in range(n):
        bx0, bx1 = x0 + i * bw, x0 + (i + 1) * bw
        draw_stone_block(L, bx0 + 0.6, y_top, bx1 - 0.6, y_top + h, skew_top=0, c_top=(86, 108, 168), c_mid=(48, 65, 116), c_bot=(24, 34, 68))
    # ameias/merlões
    for i in range(merlons):
        mx = x0 + (i + 0.5) * (x1 - x0) / merlons
        L.gpoly([(mx - 9, y_top + 1), (mx + 9, y_top + 1), (mx + 8, y_top - 7), (mx - 8, y_top - 7)],
                [(0.0, (120, 146, 206)), (1.0, (48, 66, 118))], (mx, y_top - 7), (mx, y_top + 1), 1.0)
        L.line([(mx - 8, y_top - 6.6), (mx + 8, y_top - 6.6)], (188, 210, 255), 1.2, 0.75)
    if copper:
        draw_copper_band(L, x0 + 1, x1 - 1, y_top + h - 6.5, 4.2, rivets=False)
    if studs:
        for i in range(max(2, n)):
            sx = x0 + (i + 0.5) * (x1 - x0) / max(2, n)
            draw_rune_diamond(E, sx, y_top + h * 0.42, 3.2, (255, 220, 146), 1.3, 0.85, inner=True)


def paint_far_island(art, cx, cy, w, h, seed=1, c_top=(150, 140, 240), c_mid=(96, 80, 190), c_bot=(46, 40, 110), alpha=0.62, spires=0):
    """Ilha flutuante distante e enevoada (silhueta suave com luz superior)."""
    rng = np.random.default_rng(seed)
    top = []
    n = 7
    for i in range(n):
        t = i / (n - 1)
        top.append((cx - w * 0.5 + w * t, cy + math.sin(t * math.pi) * (-h * 0.08) + rng.uniform(-h * 0.03, h * 0.03)))
    pts = top + [(cx + w * 0.46, cy + h * 0.14), (cx + w * 0.30, cy + h * 0.22)]
    tips = [(cx + w * 0.16, cy + h * 0.80 + rng.uniform(-6, 6)), (cx - w * 0.02, cy + h * 0.96), (cx - w * 0.20, cy + h * 0.76 + rng.uniform(-6, 6))]
    for i in range(len(tips)):
        a = (cx + w * 0.30, cy + h * 0.24) if i == 0 else ((cx + w * 0.06, cy + h * 0.42) if i == 1 else (cx - w * 0.16, cy + h * 0.34))
        b = tips[i]
        pts += [b, (b[0] - (b[0] - a[0]) * 0.5 - w * 0.03, (a[1] + b[1]) * 0.5 - 6)]
    pts += [(cx - w * 0.34, cy + h * 0.24), (cx - w * 0.47, cy + h * 0.12)]
    L = Layer(art.W, art.H)
    L.poly(pts, c_mid, 1.0)
    # gradiente suave
    G = Layer(art.W, art.H)
    G.gpoly(pts, [(0.0, c_top), (0.45, c_mid), (1.0, c_bot)], (cx, cy - h * 0.1), (cx, cy + h), 1.0)
    L = G
    L.line(top, c_top, 2.0, 0.75)
    # torrezinhas / pináculos opcionais
    for s in range(spires):
        sx = cx - w * 0.28 + (s + 0.5) * w * 0.56 / max(1, spires)
        sh = h * rng.uniform(0.28, 0.5)
        sw = max(3.0, w * 0.028)
        L.gpoly([(sx - sw, cy - 1), (sx + sw, cy - 1), (sx + sw * 0.6, cy - sh), (sx - sw * 0.6, cy - sh)],
                [(0.0, c_top), (1.0, c_mid)], (sx, cy - sh), (sx, cy), 1.0)
        L.poly([(sx - sw * 1.3, cy - sh), (sx, cy - sh - sw * 2.4), (sx + sw * 1.3, cy - sh)], c_top, 0.95)
    L.cast_to(art, alpha)


def paint_mist_band(art, y_c, height, color=(120, 86, 190), color2=(255, 160, 110), strength=0.5, seed=1, x0f=0.0, x1f=1.0):
    """Faixa de névoa/bruma com fBm deformado (dá profundidade e some com as bordas)."""
    W, H = art.W, art.H
    rng = np.random.default_rng(seed)
    yy, xx = np.meshgrid(np.arange(H, dtype=np.float32), np.arange(W, dtype=np.float32), indexing='ij')
    n = fbm(W, H, max(3.0, W / 300.0), max(2.0, H / 42.0), 5, rng, gain=0.55)
    wx = (fbm(W, H, max(2.0, W / 260.0), max(2.0, H / 60.0), 3, rng) - 0.5) * 90.0
    wy = (fbm(W, H, max(2.0, W / 260.0), max(2.0, H / 60.0), 3, rng) - 0.5) * 30.0
    n = warp_field(n, wx, wy)
    env = np.exp(-((yy - y_c) / (height * 0.5)) ** 2 * 1.4)
    env *= smoothstep(x0f, x0f + 0.12, xx / W) * (1.0 - smoothstep(x1f - 0.12, x1f, xx / W))
    d = smoothstep(0.42, 0.82, n) * env * strength
    # cor: mistura névoa violeta com luz âmbar vinda de baixo
    wv = np.clip((yy - (y_c - height * 0.2)) / (height * 0.7), 0.0, 1.0)
    col = np.array(color, np.float32)[None, None, :] * (1 - wv[..., None] * 0.6) + np.array(color2, np.float32)[None, None, :] * (wv[..., None] * 0.6)
    art.rgb[:] = art.rgb * (1 - d[..., None]) + (255.0 - (255.0 - art.rgb) * (1 - np.clip(col / 255.0, 0, 1))) * d[..., None]


def draw_standard_tower(L, E, cx, y_top, y_base, hw_top, hw_base, seed=1, roof=True, roof_h=96.0,
                        crystal=True, roof_dx=2.0, copper=(True, False, True, True), overhang=8.0,
                        side_crystals=0.0, lit_doors=True):
    """Torre completa: fuste em níveis, cornijas, janelas âmbar, runas, portal e telhado de cobre."""
    draw_shaft(L, cx, y_top, y_base, hw_top, hw_base, seed=seed)
    Hh = float(y_base - y_top)

    def hw_at(y):
        t = clamp((y - y_top) / max(1.0, Hh))
        return hw_top + (hw_base - hw_top) * t

    if roof:
        draw_roof(L, E, cx, y_top, hw_top, y_top - roof_h, seed=seed + 1, overhang=overhang, ribs=3, apex_dx=roof_dx)
    ycs = [y_top + Hh * 0.25, y_top + Hh * 0.49, y_top + Hh * 0.73]
    for i, yc in enumerate(ycs):
        hw = hw_at(yc) + 1.2
        draw_cornice(L, cx, yc, hw, th=max(9.0, min(14.0, Hh * 0.032)), over=max(5.0, overhang * 0.8),
                     copper=copper[i % len(copper)], seed=seed + 5 + i)
    # janelas por nível
    tops = [y_top + 20, ycs[0] + 17, ycs[1] + 17, ycs[2] + 17]
    bots = [ycs[0] - 9, ycs[1] - 8, ycs[2] - 8, y_base - 20]
    for i in range(3):
        lv0, lv1 = tops[i], bots[i]
        lh = lv1 - lv0
        if lh < 20:
            continue
        hw = hw_at((lv0 + lv1) * 0.5)
        ww = clamp(hw * 0.52, 11.0, 26.0)
        wh = clamp(lh * 0.72, 20.0, 52.0)
        lit = (i != 2) or (seed % 2 == 0)
        draw_window(L, E, cx, lv1 - 2, ww, wh, lit=lit, arch=True, seed=seed + i, frame=2.8, split=True)
        # frestas laterais quando o fuste é largo
        if hw > 34:
            for sgn in (-1, 1):
                draw_window(L, E, cx + sgn * hw * 0.62, lv1 - 4, 7.5, min(wh * 0.72, lh * 0.55), lit=(i == 1), arch=True,
                            seed=seed + 9 + i, frame=1.8, split=False)
    # nível térreo: portal + correntes de runas
    base_lv0, base_lv1 = tops[3], bots[3]
    if base_lv1 - base_lv0 > 34:
        dh = clamp((base_lv1 - base_lv0) * 0.86, 30.0, 84.0)
        dw = clamp(hw_base * 0.62, 18.0, 40.0)
        draw_window(L, E, cx, y_base - 6, dw, dh, lit=lit_doors, arch=True, seed=seed + 20, frame=3.4, split=True, panes=2)
        ys_r = [base_lv0 + 12 + k * 19 for k in range(max(0, int((y_base - 34 - dh - base_lv0 - 10) / 19)))]
        if ys_r:
            draw_rune_chain(E, cx, ys_r[:4], 5.6, col=(255, 224, 150), width=1.6, alpha=0.9)
    # plinto
    draw_cornice(L, cx, y_base - 22, hw_base + 1.5, th=13.0, over=overhang, copper=copper[3 % len(copper)], seed=seed + 31, shadow=False)
    if crystal:
        top_y = (y_top - roof_h + 6) if roof else y_top
        s = clamp(hw_top / 44.0, 0.62, 1.08)
        draw_crystal_cluster(L, E, cx + roof_dx, top_y + (2 if roof else 6),
                             [(-15 * s, 0, 48 * s, 17 * s, -0.42), (10 * s, 0, 66 * s, 21 * s, 0.30), (-2 * s, 0, 44 * s, 14 * s, 0.02)],
                             seed=seed + 40, hue='violet', glow=0.50)
    if side_crystals > 0:
        for sgn in (-1, 1):
            draw_crystal_cluster(L, E, cx + sgn * (hw_base - 4), y_base - 12,
                                 [(sgn * 6, 0, 36 * side_crystals, 13 * side_crystals, sgn * 0.52)],
                                 seed=seed + 50 + sgn, hue='violet', glow=0.4)


def draw_left_island(art, L, E, seed=61):
    top = [(-12, 702), (70, 690), (170, 686), (300, 688), (430, 694), (545, 702), (640, 712), (700, 724)]
    right_wall = [(686, 756), (654, 794)]
    tips = [(600, 852), (512, 806), (420, 860), (330, 808), (236, 852), (150, 806), (66, 840)]
    left_wall = [(-12, 766)]
    outline = rock_outline(top, tips, left_wall, right_wall)
    rock = build_rock(art, outline, top, seed=seed, facet_n=18, strata_n=7, cracks_n=6, tex=0.13)
    rock.cast_to(art)
    rock_top_light(art, top, alpha=0.72)
    # muretas/plataformas
    draw_parapet(L, E, 30, 120, 684, h=15, seed=seed + 1, copper=True, merlons=2)
    draw_parapet(L, E, 384, 470, 686, h=14, seed=seed + 2, copper=True, merlons=2)
    draw_parapet(L, E, 520, 640, 700, h=15, seed=seed + 3, copper=False, merlons=3)
    # torre principal (esq), torre média, torre menor
    draw_standard_tower(L, E, 176, 322, 704, 36, 56, seed=seed + 10, roof=True, roof_h=108, crystal=True, copper=(True, False, True, True))
    draw_standard_tower(L, E, 330, 438, 706, 27, 42, seed=seed + 20, roof=True, roof_h=82, crystal=True, copper=(False, True, False, True))
    draw_standard_tower(L, E, 470, 522, 712, 20, 31, seed=seed + 30, roof=True, roof_h=64, crystal=True, copper=(True, False, True, True))
    # cristais nas pontas / base
    draw_crystal_cluster(L, E, 270, 756, [(-30, 0, 42, 15, -0.55), (0, 2, 56, 18, 0.05), (26, 0, 38, 14, 0.5)], hue='violet', glow=0.45)
    draw_crystal_cluster(L, E, 566, 800, [(-14, 0, 40, 14, -0.35), (10, 2, 54, 18, 0.28)], hue='violet', glow=0.42)


def draw_right_island(art, L, E, seed=71):
    top = [(1566, 716), (1640, 698), (1712, 692), (1752, 690), (1792, 642), (1838, 592), (1902, 566), (1980, 548), (2062, 524)]
    right_wall = [(2060, 764), (2044, 824)]
    tips = [(1990, 864), (1902, 812), (1826, 858), (1754, 806), (1678, 846), (1618, 802)]
    left_wall = [(1558, 756), (1552, 728)]
    outline = rock_outline(top, tips, left_wall, right_wall)
    rock = build_rock(art, outline, top, seed=seed, facet_n=20, strata_n=7, cracks_n=7, tex=0.13)
    rock.cast_to(art)
    rock_top_light(art, top, alpha=0.70)
    draw_parapet(L, E, 1592, 1700, 692, h=15, seed=seed + 1, copper=True, merlons=3)
    draw_parapet(L, E, 1732, 1788, 652, h=13, seed=seed + 2, copper=False, merlons=2)
    # torre3: obelisco com soquete exposto ao céu em (1668, 246)
    cx = 1668
    draw_shaft(L, cx, 292, 694, 34, 52, seed=seed + 10)
    draw_cornice(L, cx, 600, 49, th=13, over=8, copper=True, seed=seed + 11)
    draw_cornice(L, cx, 506, 44, th=12, over=7, copper=False, seed=seed + 12)
    draw_cornice(L, cx, 412, 41, th=12, over=7, copper=True, seed=seed + 13)
    draw_cornice(L, cx, 318, 38, th=11, over=7, copper=False, seed=seed + 14)
    draw_window(L, E, cx, 584, 22, 46, lit=True, seed=seed + 21)
    draw_window(L, E, cx, 492, 20, 42, lit=True, seed=seed + 22)
    draw_window(L, E, cx, 398, 18, 38, lit=True, seed=seed + 23)
    draw_window(L, E, cx, 666, 26, 26, lit=False, seed=seed + 24, split=False)
    draw_rune_chain(E, cx, [650, 628], 6.0, col=(255, 224, 150), width=1.6, alpha=0.85)
    # coroa/obelisco: bloco escalonado que segura o soquete em (1668,246)
    for hw_, y0_, y1_ in ((40, 300, 286), (33, 288, 274), (26, 276, 262)):
        draw_stone_block(L, cx - hw_, y0_, cx + hw_, y1_, c_top=(92, 116, 176), c_mid=(52, 70, 122), c_bot=(24, 34, 68))
    draw_copper_band(L, cx - 37, cx + 37, 291, 5.0, rivets=True)
    # pináculos laterais com cristais ladeando o soquete
    for sgn in (-1, 1):
        bx = cx + sgn * 33
        L.gpoly([(bx - 6, 292), (bx + 6, 292), (bx + 3, 246), (bx - 3, 246)], [(0.0, (118, 144, 204)), (1.0, (34, 48, 92))],
                (bx, 292), (bx, 246), 1.0)
        draw_crystal(L, E, bx, 250, 30, 10, sgn * 0.28, hue='violet', lit_left=(sgn < 0), glow=0.5)
        E.ellipse(bx, 242, 2.2, 2.2, (255, 230, 168), 0.85)
    draw_socket(L, E, cx, 246, 15.5, ring_w=8.0, rivets=6, runes=False, plate=False)
    # cristais no cume da rocha
    draw_crystal_cluster(L, E, 1818, 666, [(-16, 0, 36, 13, -0.4), (6, 2, 48, 15, 0.2)], hue='violet', glow=0.42)


def build_wide(seed=11):
    art = Art(2048, 864)
    paint_wide_sky(art, seed=seed)
    # relâmpagos distantes e discretos
    paint_lightning(art, 1612, 128, 1578, 214, seed=5, width=1.15, opacity=0.42, branches=1, glow=0.7)
    paint_lightning(art, 598, 148, 566, 228, seed=6, width=1.0, opacity=0.30, branches=1, glow=0.6)
    # ilhas distantes enevoadas
    paint_far_island(art, 642, 322, 150, 108, seed=3, alpha=0.56, spires=2)
    paint_far_island(art, 1462, 300, 130, 92, seed=4, alpha=0.52, spires=2)
    paint_far_island(art, 838, 168, 74, 54, seed=6, alpha=0.42, spires=1)
    paint_mist_band(art, 742, 280, color=(88, 62, 168), color2=(255, 150, 104), strength=0.34, seed=8)
    # arquitetura de fundo
    L = Layer(art.W, art.H)
    E = Layer(art.W, art.H)
    draw_left_island(art, L, E, seed=seed + 50)
    draw_right_island(art, L, E, seed=seed + 60)
    L.texture(seed + 9, scale=8.5, amp=0.075, fine=2.6, fine_amp=0.035)
    L.cast_to(art)
    cast_emissive(art, E, glow_specs=((3.6, 0.46), (13.0, 0.26)))
    # anel da arena
    draw_arena_ring(art, 1024, 456, 520, 356, 458, 296, depth=26, seed=17, floor_light=(0.34, 0.26))
    draw_sanctuary(art, 1024, 99, scale=0.92, seed=7)
    draw_wheel_mount(art, 1928, 416, R=150.0, r_sock=31.0, seed=13)
    # bruma baixa suave sobre as bases
    paint_mist_band(art, 844, 150, color=(66, 44, 138), color2=(120, 70, 180), strength=0.30, seed=9)
    return art


def paint_wide_sky(art, seed=11):
    W, H = art.W, art.H
    paint_sky_base(art, WIDE_SKY, seed,
                   side_tint=[(0.0, 0.42, (8, 20, 54), (18, 20, 80), 0.35), (0.55, 1.0, (58, 30, 118), (8, 12, 44), 0.28)],
                   glows=[(0.80, 0.16, 0.24, 0.32, (110, 56, 208), 0.52, 1.8, 'screen'),
                          (0.24, 0.04, 0.20, 0.24, (64, 54, 180), 0.36, 2.0, 'screen'),
                          (0.50, 0.84, 0.44, 0.34, (255, 130, 68), 0.24, 2.2, 'screen'),
                          (0.96, 0.52, 0.18, 0.38, (150, 60, 186), 0.32, 2.0, 'screen')])
    paint_nebula(art, seed=21, band=(0.46, 0.20, 0.19, -0.05), strength=1.0)
    paint_nebula(art, seed=25, band=(0.84, 0.36, 0.17, 0.08), strength=0.8, warm=True)
    paint_nebula(art, seed=27, band=(0.14, 0.30, 0.14, 0.10), strength=0.55)
    paint_stars(art, seed=31, count=760, dust=1100, big=16, bright_boost=1.0, max_y=560)
    paint_planet(art, 1400, 80, 35, seed=41, tilt=-0.36, ring=True, ring_scale=1.98)
    palA = ((8, 9, 32), (22, 24, 74), (74, 56, 158), (176, 130, 246), (255, 232, 255))
    palB = ((10, 9, 34), (30, 24, 84), (96, 56, 170), (226, 144, 250), (255, 230, 255))
    palW = ((18, 14, 48), (46, 28, 96), (112, 56, 156), (236, 146, 196), (255, 236, 230))
    # banco tempestuoso superior (esquerda e direita)
    paint_cloud(art, 210, 96, 560, 190, seed=51, lumps=15, base_fill=8, flatness=0.30, pal=palA, op=0.96, top_h=0.95)
    paint_cloud(art, 1668, 86, 620, 220, seed=52, lumps=16, base_fill=9, flatness=0.30, lean=-0.03, pal=palB, op=0.96)
    paint_cloud(art, 1040, 52, 430, 120, seed=53, lumps=11, base_fill=6, flatness=0.30, pal=palA, op=0.86)
    paint_cloud(art, 650, 70, 300, 92, seed=58, lumps=9, base_fill=5, flatness=0.28, pal=palA, op=0.78)
    # nuvens laterais médias
    paint_cloud(art, 40, 330, 290, 190, seed=54, lumps=12, base_fill=7, flatness=0.30, op=0.9, pal=palA)
    paint_cloud(art, 2000, 330, 310, 200, seed=55, lumps=13, base_fill=7, flatness=0.30, op=0.92, pal=palB, lean=0.04)
    # bruma baixa (horizonte) com luz âmbar
    paint_cloud(art, 120, 838, 580, 170, seed=56, lumps=14, base_fill=9, flatness=0.26, op=0.88, pal=palW, light=(0.2, 0.88), top_h=0.8, base_soft=0.2)
    paint_cloud(art, 1915, 838, 600, 180, seed=57, lumps=14, base_fill=9, flatness=0.26, op=0.9, pal=palW, light=(0.2, 0.88), top_h=0.8, base_soft=0.2)


PORTRAIT_SKY = [
    (0.00, (4, 6, 24)),
    (0.12, (9, 11, 42)),
    (0.27, (20, 18, 72)),
    (0.42, (42, 28, 108)),
    (0.58, (50, 32, 118)),
    (0.74, (26, 20, 80)),
    (0.88, (12, 12, 44)),
    (1.00, (6, 7, 24)),
]


def paint_portrait_sky(art, seed=13):
    paint_sky_base(art, PORTRAIT_SKY, seed,
                   side_tint=[(0.0, 0.5, (10, 16, 58), (30, 22, 92), 0.32), (0.5, 1.0, (46, 26, 104), (8, 12, 46), 0.22)],
                   glows=[(0.80, 0.16, 0.46, 0.20, (118, 58, 214), 0.46, 1.8, 'screen'),
                          (0.16, 0.26, 0.40, 0.16, (66, 70, 196), 0.32, 2.0, 'screen'),
                          (0.52, 0.86, 0.60, 0.18, (255, 128, 72), 0.22, 2.2, 'screen')])
    paint_nebula(art, seed=seed + 4, band=(0.52, 0.14, 0.10, -0.055), strength=0.92)
    paint_nebula(art, seed=seed + 8, band=(0.20, 0.24, 0.10, 0.03), strength=0.55, warm=True)
    paint_stars(art, seed=seed + 12, count=560, dust=760, big=13, bright_boost=1.0)
    paint_planet(art, 814, 70, 27, seed=41, tilt=-0.40, ring=True, ring_scale=1.92)
    palA = ((8, 9, 32), (22, 24, 76), (76, 58, 162), (178, 132, 248), (255, 232, 255))
    palB = ((10, 9, 34), (32, 24, 88), (100, 56, 172), (228, 146, 250), (255, 230, 255))
    palW = ((18, 14, 48), (46, 28, 96), (112, 56, 156), (236, 146, 196), (255, 236, 230))
    # nuvens escuras nos cantos/topo
    paint_cloud(art, 130, 66, 360, 128, seed=151, lumps=11, base_fill=6, flatness=0.30, pal=palA, op=0.90)
    paint_cloud(art, 980, 96, 330, 120, seed=152, lumps=10, base_fill=6, flatness=0.30, pal=palB, op=0.86, lean=0.04)
    paint_cloud(art, 20, 520, 240, 170, seed=153, lumps=11, base_fill=7, flatness=0.30, pal=palA, op=0.88)
    paint_cloud(art, 1084, 600, 250, 190, seed=154, lumps=12, base_fill=7, flatness=0.30, pal=palB, op=0.9, lean=-0.03)
    paint_cloud(art, 40, 880, 220, 160, seed=155, lumps=10, base_fill=7, flatness=0.28, pal=palA, op=0.82)
    paint_cloud(art, 1050, 930, 230, 170, seed=156, lumps=10, base_fill=7, flatness=0.28, pal=palW, op=0.72, light=(0.24, 0.86))
    paint_cloud(art, 250, 1868, 560, 170, seed=157, lumps=14, base_fill=9, flatness=0.24, op=0.72, pal=palW, light=(0.2, 0.86), base_soft=0.3)
    paint_cloud(art, 860, 1868, 560, 170, seed=158, lumps=14, base_fill=9, flatness=0.24, op=0.72, pal=palA, base_soft=0.3)


def port_edge(x, cx=540.0):
    dx = (x - cx) / 540.0
    return 1492.0 + 78.0 * dx * dx


def draw_pedestal_mount(L, E, cx, ay, seed=1):
    """Pedestal/braseiro com soquete circular VAZIO voltado para cima em (cx, ay)."""
    # coluna de pedra
    y_top_col = ay + 30
    y_bot_col = ay + 138
    draw_shaft(L, cx, y_top_col, y_bot_col, 21, 29, seed=seed, courses=14.0, joint_a=0.42)
    # capitel sob o soquete
    draw_cornice(L, cx, ay + 26, 25, th=11, over=7.5, copper=True, seed=seed + 1, shadow=True, studs=False)
    # base/plinto
    draw_cornice(L, cx, ay + 128, 29, th=13, over=8.5, copper=False, seed=seed + 2, shadow=False)
    draw_stone_block(L, cx - 34, ay + 140, cx + 34, ay + 158, c_top=(84, 108, 168), c_mid=(44, 60, 112), c_bot=(20, 30, 62))
    # faixa de cobre no fuste + runas
    draw_copper_band(L, cx - 25, cx + 25, ay + 84, 4.6, rivets=False)
    draw_rune_chain(E, cx, [ay + 50, ay + 66], 4.4, col=(255, 224, 150), width=1.4, alpha=0.82)
    # pequenos cristais ladeando a base
    draw_crystal(L, E, cx - 36, ay + 128, 24, 9, -0.55, hue='violet', lit_left=True, glow=0.35)
    draw_crystal(L, E, cx + 36, ay + 128, 24, 9, 0.55, hue='violet', lit_left=False, glow=0.35)
    # soquete (aro de cobre + bisel + fundo escuro), sem gema e sem prongs acima
    draw_socket(L, E, cx, ay, 18.0, ring_w=7.2, rivets=8, runes=True, plate=True)


def draw_terrace_portrait(art, seed=91):
    W, H = art.W, art.H
    L = Layer(W, H)
    E = Layer(W, H)
    # silhueta da terraça (parede frontal)
    xs = np.linspace(-10, W + 10, 48)
    top = [(float(x), port_edge(float(x))) for x in xs]
    poly = top + [(W + 10, H + 10), (-10, H + 10)]
    L.gpoly(poly, [(0.0, (74, 96, 156)), (0.10, (50, 68, 120)), (0.26, (32, 46, 92)), (0.48, (18, 28, 62)), (0.75, (10, 16, 40)), (1.0, (5, 8, 24))],
            (0, 1492), (0, 1920), 1.0)
    # faixa/lábio superior (luz fria)
    lip = top + [(float(x), port_edge(float(x)) + 24) for x in xs[::-1]]
    L.gpoly(lip, [(0.0, (128, 154, 216)), (0.45, (78, 102, 164)), (1.0, (34, 48, 94))], (0, 1492), (0, 1600), 1.0)
    L.line(top, (198, 218, 255), 2.6, 0.82)
    L.line([(x, y + 1.5) for x, y in top], (232, 240, 255), 1.0, 0.55)
    L.line([(x, y + 24) for x, y in top], (6, 9, 22), 2.6, 0.78)
    L.line([(x, y + 27) for x, y in top], (122, 148, 210), 1.1, 0.22)
    # juntas/placas da parede
    rng = np.random.default_rng(seed)
    D = Layer(W, H)
    for row_y in (1568, 1632, 1702, 1780, 1858):
        pts = []
        for i in range(33):
            x = i * W / 32.0
            yy = row_y + 78.0 * ((x - 540.0) / 540.0) ** 2 * 0.22 + math.sin(i * 0.7 + row_y) * 1.6
            pts.append((x, yy))
        D.line(pts, (5, 8, 20), 1.9, 0.40)
        D.line([(px, py + 2.0) for px, py in pts], (126, 152, 214), 1.0, 0.12)
        # juntas verticais
        nj = 9
        for k in range(nj):
            x = (k + 0.5 + 0.30 * (rng.random() - 0.5)) * W / nj + (row_y % 3) * 17
            ya = row_y + 78.0 * ((x - 540.0) / 540.0) ** 2 * 0.22 + 2
            yb = row_y + 70 + 78.0 * ((x - 540.0) / 540.0) ** 2 * 0.22
            D.line([(x, ya), (x + rng.uniform(-2, 2), yb)], (5, 8, 20), 1.5, 0.34)
            D.line([(x + 1.6, ya + 2), (x + 1.6, yb - 2)], (126, 152, 214), 1.0, 0.09)
    # arcos/faixas concêntricas gravadas ao redor do medalhão
    for i, (rx, ry, a_) in enumerate(((268, 112, 0.30), (338, 138, 0.24), (412, 164, 0.18))):
        D.arc(540, 1690, rx, ry, math.pi * 0.08, math.pi * 0.92, (5, 8, 22), 2.0, a_ + 0.08, 44)
        D.arc(540, 1690, rx, ry, math.pi * 0.14, math.pi * 0.86, (255, 196, 112) if i % 2 == 0 else (156, 132, 250), 1.5, a_, 40)
    D.mask_alpha(L.a)
    L.over_layer(D)
    # medalhão central de runas (sem gema)
    mx, my = 540.0, 1668.0
    rx, ry = 128.0, 72.0
    L.gpoly(ellipse_pts(mx, my, rx + 12, ry + 12, 0, 48), [(0.0, (64, 84, 142)), (0.5, (36, 50, 98)), (1.0, (16, 24, 54))],
            (mx, my - ry), (mx, my + ry), 1.0)
    L.gpoly(ellipse_pts(mx, my, rx, ry, 0, 48), [(0.0, (16, 24, 54)), (0.55, (9, 15, 36)), (1.0, (5, 8, 22))],
            (mx, my - ry), (mx, my + ry), 1.0)
    # aro de cobre e aro violeta
    L.arc(mx, my, rx + 2, ry + 2, 0, TAU, (168, 94, 42), 7.0, 0.95, 60)
    L.arc(mx, my, rx + 2, ry + 2, math.pi * 0.85, math.pi * 1.68, (255, 216, 132), 3.2, 0.85, 40)
    L.arc(mx, my, rx + 2, ry + 2, math.pi * 0.05, math.pi * 0.8, (86, 40, 24), 2.8, 0.62, 36)
    L.arc(mx, my, rx - 9, ry - 9, 0, TAU, (5, 8, 22), 2.2, 0.7, 54)
    # runas/estrelas de 8 pontas em losangos concêntricos
    for k_, w_, alpha_ in ((1.0, 2.4, 0.85), (0.72, 2.0, 0.72), (0.46, 1.8, 0.62)):
        for typ, rot in ((0, 0.0), (1, math.pi / 4)):
            pts = [(mx + rx * 0.62 * k_ * math.cos(rot + j * math.pi / 2), my + ry * 0.86 * k_ * math.sin(rot + j * math.pi / 2)) for j in range(4)]
            L.line(pts + [pts[0]], (255, 208, 128) if typ == 0 else (170, 146, 255), w_, alpha_, closed=True)
            E.line(pts + [pts[0]], (255, 208, 128) if typ == 0 else (170, 146, 255), w_ * 0.8, alpha_ * 0.55, closed=True)
    E.ellipse(mx, my, 7.0, 5.0, (255, 230, 170), 0.9)
    E.glow(mx, my, 26, 16, (255, 178, 80), 0.5, 2.0, 'screen')
    # pequenos losangos de runas no aro
    for k in range(8):
        a = TAU * (k + 0.5) / 8
        px, py = mx + (rx + 2) * math.cos(a), my + (ry + 2) * math.sin(a)
        E.ellipse(px, py, 2.6, 2.6, (255, 232, 176), 0.8)
    # pedestais/braseiros com soquete (âncoras 149,1508 e 931,1508)
    draw_pedestal_mount(L, E, 149, 1508, seed=seed + 10)
    draw_pedestal_mount(L, E, 931, 1508, seed=seed + 20)
    # cristais nos cantos da terraça
    draw_crystal_cluster(L, E, 36, 1700, [(-10, 0, 58, 20, -0.42), (8, 6, 76, 24, 0.18), (24, 12, 46, 16, 0.62)], hue='violet', glow=0.5)
    draw_crystal_cluster(L, E, 1044, 1700, [(-24, 12, 46, 16, -0.62), (-8, 6, 76, 24, -0.18), (10, 0, 58, 20, 0.42)], hue='violet', glow=0.5)
    # luminárias/braseiros discretos sobre a terraça
    for lx, ly_off in ((318, 0), (762, 0)):
        ly = port_edge(lx) - 2
        L.gpoly([(lx - 20, ly - 12), (lx + 20, ly - 12), (lx + 13, ly + 4), (lx - 13, ly + 4)],
                [(0.0, (255, 214, 132)), (0.45, (214, 128, 44)), (1.0, (92, 42, 24))], (lx, ly - 12), (lx, ly + 4), 1.0)
        L.line([(lx - 20, ly - 12), (lx + 20, ly - 12)], (255, 240, 196), 2.0, 0.8)
        E.glow(lx, ly - 16, 18, 16, (255, 186, 96), 0.85, 2.0, 'screen')
        E.ellipse(lx, ly - 15, 7.5, 10.5, (255, 240, 200), 0.92)
        E.ellipse(lx, ly - 11, 4.0, 6.5, (255, 252, 236), 0.95)
    # fendas de luz âmbar nas laterais da terraça
    for k in range(9):
        x = 40 + k * 125
        if abs(x - 149) < 70 or abs(x - 931) < 70 or abs(x - 540) < 170:
            continue
        yy = port_edge(x) + 58
        draw_rune_tick(E, x, yy, 7.5, kind=k % 6, col=(255, 206, 126), width=1.8, alpha=0.55)
    L.texture(seed, scale=9.5, amp=0.075, fine=2.8, fine_amp=0.035)
    L.cast_to(art)
    cast_emissive(art, E, glow_specs=((3.6, 0.44), (13.0, 0.26)))


def build_portrait(seed=13):
    art = Art(1080, 1920)
    paint_portrait_sky(art, seed=seed)
    # ilhas distantes e bruma
    paint_far_island(art, 300, 440, 96, 68, seed=5, alpha=0.42, spires=1)
    paint_far_island(art, 800, 520, 88, 62, seed=6, alpha=0.38, spires=1)
    paint_mist_band(art, 1270, 300, color=(86, 60, 166), color2=(255, 150, 104), strength=0.30, seed=8)
    # torres laterais (atrás do anel)
    L = Layer(art.W, art.H)
    E = Layer(art.W, art.H)
    draw_standard_tower(L, E, 128, 360, 830, 31, 47, seed=seed + 10, roof=True, roof_h=86, crystal=True,
                        copper=(True, False, True, True), overhang=8.0)
    draw_standard_tower(L, E, 952, 360, 830, 31, 47, seed=seed + 20, roof=True, roof_h=86, crystal=True,
                        copper=(False, True, False, True), overhang=8.0)
    # cristais/rochas laterais surgindo atrás do anel
    draw_crystal_cluster(L, E, 70, 690, [(-10, 0, 54, 18, -0.5), (8, 4, 72, 22, 0.08), (24, 8, 44, 15, 0.5)], hue='violet', glow=0.45)
    draw_crystal_cluster(L, E, 1010, 690, [(-24, 8, 44, 15, -0.5), (-8, 4, 72, 22, -0.08), (10, 0, 54, 18, 0.5)], hue='violet', glow=0.45)
    L.texture(seed + 3, scale=8.5, amp=0.075, fine=2.6, fine_amp=0.035)
    L.cast_to(art)
    cast_emissive(art, E, glow_specs=((3.6, 0.46), (13.0, 0.26)))
    # anel da arena
    draw_arena_ring(art, 540, 905, 498, 575, 442, 520, depth=30, seed=27, floor_light=(0.26, 0.24))
    draw_sanctuary(art, 540, 240, scale=1.0, seed=7)
    draw_terrace_portrait(art, seed=seed + 80)
    return art


def stamp_rgba(art, im, cx, cy, size, opacity=1.0, mode="over"):
    """Cola uma imagem PIL RGBA (redimensionada para size x size) centrada em (cx, cy)."""
    im2 = im.resize((int(size), int(size)), Image.LANCZOS)
    arr = np.asarray(im2, np.float32)
    rgb, a = arr[..., :3], arr[..., 3] / 255.0 * opacity
    h, w = a.shape
    x0 = int(round(cx - w / 2.0))
    y0 = int(round(cy - h / 2.0))
    ix0, iy0 = max(0, x0), max(0, y0)
    ix1, iy1 = min(art.W, x0 + w), min(art.H, y0 + h)
    if ix1 <= ix0 or iy1 <= iy0:
        return
    sa = a[iy0 - y0:iy1 - y0, ix0 - x0:ix1 - x0, None]
    srgb = rgb[iy0 - y0:iy1 - y0, ix0 - x0:ix1 - x0]
    sub = art.rgb[iy0:iy1, ix0:ix1]
    if mode == "add":
        sub[:] = np.clip(sub + srgb * sa, 0, 255)
    else:
        sub[:] = sub * (1 - sa) + srgb * sa


def load_gem_frame(frame=0):
    im = Image.open(GEM_SHEET).convert("RGBA")
    return im.crop((frame * 256, 0, frame * 256 + 256, 256))


def draw_sparkle(L, x, y, s, col=(255, 236, 190), alpha=0.9, width=1.5):
    L.line([(x - s, y), (x + s, y)], col, width, alpha)
    L.line([(x, y - s), (x, y + s)], col, width, alpha)
    L.line([(x - s * 0.45, y - s * 0.45), (x + s * 0.45, y + s * 0.45)], col, width * 0.7, alpha * 0.8)
    L.line([(x - s * 0.45, y + s * 0.45), (x + s * 0.45, y - s * 0.45)], col, width * 0.7, alpha * 0.8)
    L.ellipse(x, y, s * 0.26, s * 0.26, (255, 250, 236), alpha)


def draw_lobby_gate(art, cx, cy, r_out=332.0, r_in=258.0, depth=28.0, seed=77):
    """Portão-anel gigante de pedra e cobre: interior de portal violeta/âmbar + aro segmentado."""
    W, H = art.W, art.H
    # ---------- interior do portal (disco) ----------
    M = Layer(W, H)
    M.ellipse(cx, cy, r_in + 1.5, r_in + 1.5, (255, 255, 255), 1.0, n=96)
    bb = M.bbox()
    x0, y0, x1, y1 = bb
    xs = np.arange(x0, x1, dtype=np.float32)[None, :] - cx
    ys = np.arange(y0, y1, dtype=np.float32)[:, None] - cy
    d = np.sqrt(xs * xs + ys * ys) / r_in
    col = grad_map(np.clip(d, 0, 1), [(0.0, (62, 36, 104)), (0.30, (44, 28, 98)), (0.58, (30, 20, 80)), (0.84, (17, 13, 54)), (1.0, (7, 7, 28))])
    mm = M.a[y0:y1, x0:x1, None]
    art.rgb[y0:y1, x0:x1] = art.rgb[y0:y1, x0:x1] * (1 - mm) + col * mm
    # raios e espirais do portal
    P = Layer(W, H)
    rng = np.random.default_rng(seed)
    for i in range(36):
        a = TAU * i / 36 + 0.05 * rng.uniform(-1, 1)
        r0 = r_in * rng.uniform(0.16, 0.30)
        r1 = r_in * rng.uniform(0.72, 0.99)
        colr = (255, 196, 118) if i % 3 == 0 else ((196, 160, 255) if i % 3 == 1 else (128, 104, 236))
        P.line([(cx + math.cos(a) * r0, cy + math.sin(a) * r0), (cx + math.cos(a) * r1, cy + math.sin(a) * r1)],
               colr, rng.uniform(2.0, 4.8), rng.uniform(0.10, 0.28))
    for f_, wd, colr, a_ in ((0.42, 2.6, (200, 168, 255), 0.46), (0.58, 3.2, (255, 204, 138), 0.42), (0.74, 2.6, (176, 146, 255), 0.42), (0.88, 2.4, (255, 212, 150), 0.36)):
        P.arc(cx, cy, r_in * f_, r_in * f_, TAU * 0.10, TAU * 0.58, colr, wd, a_, 40)
        P.arc(cx, cy, r_in * f_, r_in * f_, TAU * 0.64, TAU * 0.94, colr, wd * 0.8, a_ * 0.7, 30)
    for k in range(3):
        rr = r_in * (0.30 + 0.12 * k)
        P.arc(cx, cy, rr, rr, TAU * (0.15 + 0.3 * k), TAU * (0.42 + 0.3 * k), (255, 214, 150), 3.0, 0.22, 24)
    P.glow(cx, cy, r_in * 0.80, r_in * 0.80, (110, 66, 220), 0.22, 2.0, "screen")
    P.glow(cx, cy, r_in * 0.48, r_in * 0.48, (255, 168, 84), 0.26, 2.0, "screen")
    P.mask_alpha(M.a)
    art.comp(P, 1.0, "screen")

    # ---------- parede lateral do aro (espessura) ----------
    sh = Layer(W, H)
    sh.ellipse(cx, cy + depth, r_out, r_out, (255, 255, 255), 1.0, n=96)
    ih = Layer(W, H)
    ih.ellipse(cx, cy + depth, r_in, r_in, (255, 255, 255), 1.0, n=96)
    side_a = np.clip(sh.a - ih.a, 0.0, 1.0)
    barn = Layer(W, H)
    barn.gpoly(ellipse_pts(cx, cy + depth, r_out, r_out, 0, 96),
               [(0.0, (40, 54, 100)), (0.4, (24, 35, 72)), (0.75, (12, 18, 42)), (1.0, (5, 8, 22))],
               (cx, cy + depth - r_out), (cx, cy + depth + r_out), 1.0)
    sd = Layer(W, H)
    for i in range(40):
        a = TAU * i / 40
        p0 = (cx + (r_out - 2) * math.cos(a), cy + depth + (r_out - 2) * math.sin(a))
        p1 = (cx + (r_in + 2) * math.cos(a), cy + depth + (r_in + 2) * math.sin(a))
        if i % 3 == 0:
            sd.line([p0, p1], (255, 196, 104), 3.0, 0.55)
        else:
            sd.line([p0, p1], (5, 8, 20), 2.4, 0.6)
    sd.mask_alpha(side_a)
    barn.over_layer(sd)
    barn.a *= side_a
    art.comp(barn, 1.0, "over")

    # ---------- aro superior ----------
    A = Layer(W, H)
    A.gpoly(ellipse_pts(cx, cy, r_out, r_out, 0, 96),
            [(0.0, (150, 176, 238)), (0.2, (100, 124, 188)), (0.5, (58, 78, 134)), (0.8, (32, 46, 90)), (1.0, (18, 28, 60))],
            (cx - r_out * 0.72, cy - r_out * 0.86), (cx + r_out * 0.82, cy + r_out * 0.86), 1.0)
    om = Layer(W, H)
    om.ellipse(cx, cy, r_out, r_out, (255, 255, 255), 1.0, n=96)
    im = Layer(W, H)
    im.ellipse(cx, cy, r_in, r_in, (255, 255, 255), 1.0, n=96)
    band = np.clip(om.a - im.a, 0.0, 1.0)
    D = Layer(W, H)
    nseg = 20
    for i in range(nseg):
        a0 = TAU * i / nseg - math.pi / 2 + 0.010
        a1 = TAU * (i + 1) / nseg - math.pi / 2 - 0.010
        n = 6
        outer = [(cx + math.cos(a0 + (a1 - a0) * k / n) * (r_out - 1.5), cy + math.sin(a0 + (a1 - a0) * k / n) * (r_out - 1.5)) for k in range(n + 1)]
        inner = [(cx + math.cos(a1 + (a0 - a1) * k / n) * (r_in + 8), cy + math.sin(a1 + (a0 - a1) * k / n) * (r_in + 8)) for k in range(n + 1)]
        seg = outer + inner
        am = (a0 + a1) * 0.5
        copper = (i % 2 == 0)
        if copper:
            c0, c1, c2 = (255, 214, 132), (214, 132, 48), (108, 50, 28)
            rm = r_out - 22
            rxp, ryp = cx + math.cos(am) * rm, cy + math.sin(am) * rm
            draw_rune_diamond(D, rxp, ryp, 8.2, (255, 246, 214), 2.2, 0.95, inner=(i % 4 == 0))
            r2m = r_in + 26
            r2x, r2y = cx + math.cos(am) * r2m, cy + math.sin(am) * r2m
            D.ellipse(r2x, r2y, 3.0, 3.0, (255, 240, 196), 0.85)
            D.ellipse(r2x + 1.0, r2y + 1.1, 1.5, 1.5, (92, 40, 22), 0.7)
        else:
            c0, c1, c2 = (128, 152, 212), (60, 80, 136), (22, 32, 68)
            rm = (r_out + r_in) * 0.5 + 4
            rxp, ryp = cx + math.cos(am) * rm, cy + math.sin(am) * rm
            draw_rune_tick(D, rxp, ryp, 8.5, kind=(i // 2) % 6, col=(255, 216, 136), width=2.1, alpha=0.85)
        p0 = (cx + math.cos(am) * r_out, cy + math.sin(am) * r_out)
        p1 = (cx + math.cos(am) * r_in, cy + math.sin(am) * r_in)
        D.gpoly(seg, [(0.0, c0), (0.5, c1), (1.0, c2)], p0, p1, 1.0)
    for i in range(nseg):
        a = TAU * i / nseg - math.pi / 2
        D.line([(cx + math.cos(a) * (r_out - 1), cy + math.sin(a) * (r_out - 1)), (cx + math.cos(a) * (r_in + 6), cy + math.sin(a) * (r_in + 6))], (8, 11, 26), 2.8, 0.78)
    cw = 10.0
    D.arc(cx, cy, r_in + cw + 3, r_in + cw + 3, 0, TAU, (176, 98, 44), cw, 0.96, 96)
    D.arc(cx, cy, r_in + cw + 3, r_in + cw + 3, math.pi * 0.84, math.pi * 1.66, (255, 218, 136), cw * 0.42, 0.88, 52)
    D.arc(cx, cy, r_in + cw + 6.5, r_in + cw + 6.5, math.pi * 0.04, math.pi * 0.96, (92, 42, 24), cw * 0.34, 0.66, 44)
    D.arc(cx, cy, r_in + cw - 1.0, r_in + cw - 1.0, math.pi * 0.92, math.pi * 1.7, (255, 242, 200), 1.8, 0.7, 44)
    D.arc(cx, cy, r_out - 3.0, r_out - 3.0, 0, TAU, (6, 9, 22), 3.8, 0.6, 96)
    D.arc(cx, cy, r_out - 4.2, r_out - 4.2, math.pi * 0.84, math.pi * 1.66, (240, 246, 255), 4.0, 0.84, 48)
    D.arc(cx, cy, r_out - 9.0, r_out - 9.0, math.pi * 0.9, math.pi * 1.55, (176, 200, 255), 1.8, 0.5, 36)
    D.arc(cx, cy, r_out - 3.6, r_out - 3.6, -0.32, 0.5, (167, 123, 255), 3.0, 0.42, 24)
    D.arc(cx, cy, r_in + 2.0, r_in + 2.0, 0, TAU, (3, 5, 14), 3.4, 0.72, 96)
    D.arc(cx, cy, r_in + 2.4, r_in + 2.4, math.pi * 0.86, math.pi * 1.6, (255, 226, 160), 2.4, 0.62, 46)
    D.mask_alpha(band)
    A.over_layer(D)
    A.a = np.clip(A.a * band, 0.0, 1.0)
    A.texture(seed, scale=10.0, amp=0.10, fine=2.8, fine_amp=0.04)
    A.bevel(light=LIGHT, hi=(210, 226, 255), lo=(3, 5, 15), width=2.8, hi_amt=0.55, lo_amt=0.5)
    art.comp(A, 1.0, "over")

    # ---------- emissivos do aro ----------
    E = Layer(W, H)
    for i in range(0, nseg, 2):
        a = TAU * (i + 0.5) / nseg - math.pi / 2
        rm = r_out - 22
        px, py = cx + math.cos(a) * rm, cy + math.sin(a) * rm
        E.glow(px, py, 16, 16, (255, 176, 82), 0.5, 2.0, "screen")
    E.arc(cx, cy, r_in + cw + 3, r_in + cw + 3, math.pi * 0.82, math.pi * 1.70, (255, 250, 226), 2.0, 0.78, 48)
    E.arc(cx, cy, r_in + cw + 3, r_in + cw + 3, math.pi * 0.06, math.pi * 0.74, (255, 186, 88), 2.6, 0.5, 40)
    cast_emissive(art, E, glow_specs=((4.2, 0.46), (16.0, 0.26)))


def draw_portal_orbits(art, cx, cy, size, front=True, seed=5):
    """Órbitas douradas/violetas ao redor da gema (metade de trás antes, frente depois)."""
    W, H = art.W, art.H
    L = Layer(W, H)
    E = Layer(W, H)
    rx, ry = size * 0.62, size * 0.20

    def arc_ell(a0, a1, col, wd, alpha, tilt, erx=rx, ery=ry, off=0.0):
        pts = []
        n = 36
        for i in range(n + 1):
            a = a0 + (a1 - a0) * i / n
            x_, y_ = math.cos(a) * erx, math.sin(a) * ery
            pts.append((cx + x_ * math.cos(tilt) - y_ * math.sin(tilt), cy + off + x_ * math.sin(tilt) + y_ * math.cos(tilt)))
        E.line(pts, col, wd, alpha)

    if not front:
        arc_ell(math.pi * 1.02, math.pi * 1.98, (255, 214, 128), 4.2, 0.72, -0.34)
        arc_ell(math.pi * 1.08, math.pi * 1.92, (172, 142, 255), 2.6, 0.62, 0.42, erx=rx * 0.86, ery=ry * 1.1)
    else:
        arc_ell(-0.02, math.pi * 1.02, (255, 234, 170), 5.2, 0.95, -0.34)
        arc_ell(0.0, math.pi, (255, 168, 64), 2.2, 0.8, -0.34)
        arc_ell(0.0, math.pi * 0.92, (206, 190, 255), 3.2, 0.88, 0.42, erx=rx * 0.86, ery=ry * 1.1)
        for a_, r_, s_, tl in ((0.06, 1.0, 12.0, -0.34), (math.pi * 0.94, 1.0, 10.0, -0.34), (math.pi * 0.36, 0.86, 7.5, 0.42)):
            x_ = math.cos(a_) * rx * r_
            y_ = math.sin(a_) * ry * r_ * (1.0 if a_ < 1 else 1.1)
            px = cx + x_ * math.cos(tl) - y_ * math.sin(tl)
            py = cy + x_ * math.sin(tl) + y_ * math.cos(tl)
            draw_crystal(L, E, px, py + s_ * 0.7, s_ * 2.0, s_ * 0.62, 0.35, hue="amber" if r_ == 1.0 else "violet", glow=0.5)
        for dx, dy, s_ in ((-size * 0.42, -size * 0.30, 11), (size * 0.36, -size * 0.24, 8), (size * 0.44, size * 0.16, 9), (-size * 0.28, size * 0.34, 7)):
            draw_sparkle(E, cx + dx, cy + dy, s_, (255, 238, 196), 0.95, 1.8)
    L.cast_to(art)
    cast_emissive(art, E, glow_specs=((3.2, 0.5), (12.0, 0.3)))


def build_lobby(seed=31):
    W, H = 1920, 1080
    art = Art(W, H)
    SKY = [(0.0, (4, 6, 22)), (0.28, (8, 10, 38)), (0.55, (15, 15, 58)), (0.80, (28, 20, 84)), (1.0, (10, 10, 36))]
    paint_sky_base(art, SKY, seed,
                   side_tint=[(0.0, 0.5, (5, 8, 26), (10, 12, 46), 0.45)],
                   glows=[(0.76, 0.46, 0.30, 0.34, (112, 60, 204), 0.50, 1.8, "screen"),
                          (0.74, 0.48, 0.18, 0.22, (255, 150, 76), 0.34, 2.2, "screen"),
                          (0.86, 0.16, 0.22, 0.22, (70, 82, 200), 0.30, 2.0, "screen")])
    paint_nebula(art, seed=seed + 3, band=(0.79, 0.30, 0.27, -0.09), strength=0.95)
    paint_nebula(art, seed=seed + 7, band=(0.88, 0.48, 0.19, 0.06), strength=0.72, warm=True)
    paint_nebula(art, seed=seed + 11, band=(0.08, 0.16, 0.13, 0.05), strength=0.35)
    paint_stars(art, seed=seed + 15, count=680, dust=820, big=15, region=(840, 0, W, H), bright_boost=1.0)
    paint_stars(art, seed=seed + 16, count=130, dust=160, big=2, region=(0, 40, 840, H - 60), bright_boost=0.5)
    paint_planet(art, 1668, 118, 72, seed=41, tilt=-0.36, ring=True, ring_scale=1.96)
    palA = ((8, 9, 32), (22, 24, 74), (74, 56, 158), (176, 130, 246), (255, 232, 255))
    palB = ((10, 9, 34), (30, 24, 84), (96, 56, 170), (226, 144, 250), (255, 230, 255))
    palW = ((18, 14, 48), (46, 28, 96), (112, 56, 156), (236, 146, 196), (255, 236, 230))
    paint_cloud(art, 1700, 46, 470, 140, seed=201, lumps=12, base_fill=6, flatness=0.30, pal=palB, op=0.9)
    paint_cloud(art, 1924, 300, 300, 190, seed=202, lumps=12, base_fill=7, flatness=0.30, pal=palB, op=0.88, lean=0.04)
    paint_cloud(art, 930, 60, 390, 130, seed=203, lumps=11, base_fill=6, flatness=0.30, pal=palA, op=0.62)
    paint_cloud(art, 120, 92, 420, 150, seed=204, lumps=12, base_fill=6, flatness=0.30, pal=palA, op=0.5)
    paint_cloud(art, 1740, 1020, 540, 170, seed=205, lumps=14, base_fill=9, flatness=0.24, op=0.8, pal=palW, light=(0.2, 0.86), base_soft=0.3)
    paint_lightning(art, 1186, 238, 1090, 88, seed=5, width=2.3, opacity=0.62, branches=2, glow=0.9)
    paint_lightning(art, 1722, 250, 1796, 120, seed=6, width=1.8, opacity=0.46, branches=1, glow=0.8)
    paint_far_island(art, 900, 760, 120, 86, seed=3, alpha=0.34, spires=1)
    paint_far_island(art, 786, 930, 86, 62, seed=4, alpha=0.28, spires=1)
    paint_far_island(art, 1080, 580, 64, 46, seed=6, alpha=0.25, spires=1)
    paint_mist_band(art, 930, 280, color=(86, 60, 168), color2=(255, 150, 104), strength=0.34, seed=8)

    top = [(996, 872), (1046, 852), (1120, 844), (1260, 838), (1436, 836), (1600, 840), (1730, 846), (1830, 856), (1928, 874)]
    right_wall = [(1928, 920), (1890, 972)]
    tips = [(1900, 1052), (1810, 972), (1722, 1046), (1624, 968), (1530, 1042), (1436, 966), (1330, 1040), (1224, 966), (1120, 1030), (1030, 958)]
    left_wall = [(984, 906)]
    outline = rock_outline(top, tips, left_wall, right_wall)
    rock = build_rock(art, outline, top, seed=seed + 50, facet_n=24, strata_n=8, cracks_n=8, tex=0.13)
    rock.cast_to(art)
    rock_top_light(art, top, alpha=0.75)
    L = Layer(W, H)
    E = Layer(W, H)
    draw_crystal_cluster(L, E, 1040, 900, [(-18, 0, 44, 15, -0.5), (4, 4, 62, 20, 0.05), (22, 6, 40, 14, 0.5)], hue="violet", glow=0.5)
    draw_crystal_cluster(L, E, 1872, 902, [(-18, 4, 46, 15, -0.5), (0, 2, 64, 20, -0.05), (20, 0, 44, 15, 0.45)], hue="violet", glow=0.48)
    draw_standard_tower(L, E, 1076, 468, 858, 30, 45, seed=seed + 60, roof=True, roof_h=92, crystal=True, copper=(True, False, True, True), overhang=8.0)
    draw_standard_tower(L, E, 1802, 432, 862, 32, 48, seed=seed + 70, roof=True, roof_h=102, crystal=True, copper=(False, True, False, True), overhang=8.5)
    draw_parapet(L, E, 1150, 1310, 836, h=15, seed=seed + 61, copper=True, merlons=4)
    L.texture(seed + 9, scale=9.0, amp=0.075, fine=2.6, fine_amp=0.035)
    L.cast_to(art)
    cast_emissive(art, E, glow_specs=((3.6, 0.46), (13.0, 0.26)))

    gcx, gcy = 1436, 492
    B = Layer(W, H)
    draw_stone_block(B, gcx - 150, 802, gcx + 150, 852, c_top=(90, 114, 176), c_mid=(48, 66, 118), c_bot=(22, 32, 66))
    draw_copper_band(B, gcx - 140, gcx + 140, 812, 6.0, rivets=True)
    B.cast_to(art)
    draw_lobby_gate(art, gcx, gcy, r_out=332.0, r_in=258.0, depth=28.0, seed=seed + 20)
    art.glow(gcx, gcy + 4, 250, 250, (255, 150, 64), 0.26, 2.0, "add")
    art.glow(gcx, gcy + 4, 140, 140, (255, 200, 120), 0.22, 2.2, "add")
    draw_portal_orbits(art, gcx, gcy + 4, 432, front=False)
    gem = load_gem_frame(0)
    ga = np.asarray(gem, np.float32)
    gl = Layer(256, 256)
    gl.rgb = ga[..., :3]
    gl.a = ga[..., 3] / 255.0
    glb = gl.blur_rgba(9.0)
    glow_im = Image.fromarray(np.dstack([np.clip(glb.rgb, 0, 255), np.clip(glb.a * 255, 0, 255)]).astype(np.uint8), "RGBA")
    stamp_rgba(art, glow_im, gcx, gcy + 2, 500, opacity=0.42, mode="add")
    stamp_rgba(art, gem, gcx, gcy + 2, 470, opacity=1.0, mode="over")
    draw_portal_orbits(art, gcx, gcy + 4, 432, front=True)
    F = Layer(W, H)
    for dx, dy, s_ in ((-296, -150, 10), (286, 216, 12), (-250, 214, 8), (238, -204, 9), (-100, -312, 7), (82, 318, 8)):
        draw_sparkle(F, gcx + dx, gcy + dy, s_, (255, 232, 180), 0.9, 1.7)
    cast_emissive(art, F, glow_specs=((3.0, 0.5), (11.0, 0.3)))
    L2 = Layer(W, H)
    E2 = Layer(W, H)
    for (fx, fy, fl, fw, fa, hue) in ((1180, 190, 46, 14, -0.5, "violet"), (1704, 838, 52, 16, 0.4, "violet"),
                                      (992, 690, 40, 13, 0.45, "violet"), (1900, 640, 44, 14, 0.3, "amber")):
        draw_crystal(L2, E2, fx, fy, fl, fw, fa, hue=hue, glow=0.5)
    L2.cast_to(art)
    cast_emissive(art, E2, glow_specs=((3.2, 0.42), (11.0, 0.24)))
    paint_mist_band(art, 1030, 170, color=(56, 38, 130), color2=(120, 70, 190), strength=0.36, seed=9)
    xx = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    left_shade = (1.0 - smoothstep(0.05, 0.50, xx)) * 0.42
    art.rgb[:] = art.rgb * (1.0 - left_shade[..., None] * 0.45)
    return art


# ===========================================================================
# Destroços flutuantes: 31 sprites vetoriais locais + empacotador do atlas
# ===========================================================================
def _P(pts, w, h):
    return [(x * w, y * h) for x, y in pts]


def _rot_pts(pts, w, h, ang):
    cx, cy = w * 0.5, h * 0.5
    ca, sa = math.cos(ang), math.sin(ang)
    return [(cx + (x - cx) * ca - (y - cy) * sa, cy + (x - cx) * sa + (y - cy) * ca) for x, y in pts]


def _chunk_pts(w, h, seed, margin=2.0, jag=0.03):
    rng = np.random.default_rng(seed)
    base = [(0.20, 0.07), (0.64, 0.03), (0.92, 0.18), (0.98, 0.60), (0.84, 0.92), (0.42, 0.98), (0.08, 0.84), (0.03, 0.36)]
    out = []
    for fx, fy in base:
        x = margin + clamp(fx + rng.uniform(-jag, jag)) * (w - 2 * margin)
        y = margin + clamp(fy + rng.uniform(-jag, jag)) * (h - 2 * margin)
        out.append((x, y))
    return out


def rock_layer(w, h, pts, seed, copper=None, c_top=(114, 140, 206), c_mid=(56, 76, 136), c_bot=(18, 28, 62),
               facets=True, tex_amp=0.10, bevel=1.5, hi_amt=0.66, lo_amt=0.58):
    """Bloco de pedra azul-grafite local: gradiente, facetas, faixas de cobre, textura e bisel."""
    L = Layer(w, h)
    xs = [q[0] for q in pts]
    ys = [q[1] for q in pts]
    bb = (min(xs), min(ys), max(xs), max(ys))
    L.gpoly(pts, [(0.0, c_top), (0.42, c_mid), (1.0, c_bot)], (bb[0], bb[1]), (bb[2], bb[3]), 1.0, ss=3)
    if facets:
        F = Layer(w, h)
        rng = np.random.default_rng(seed)
        cx = sum(xs) / len(xs)
        cy = sum(ys) / len(ys)
        n = len(pts)
        for i in range(n):
            a, b = pts[i], pts[(i + 1) % n]
            mx, my = (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5
            ex, ey = b[0] - a[0], b[1] - a[1]
            ln = math.hypot(ex, ey) + 1e-6
            nx, ny = ey / ln, -ex / ln
            if nx * (mx - cx) + ny * (my - cy) < 0:
                nx, ny = -nx, -ny
            lit = -(nx * LIGHT[0] + ny * LIGHT[1])
            if rng.random() < 0.88:
                if lit > 0.12:
                    col, al = (200, 220, 255), rng.uniform(0.10, 0.25)
                else:
                    col, al = (6, 9, 24), rng.uniform(0.22, 0.42)
                m = (cx + (mx - cx) * 0.18, cy + (my - cy) * 0.18)
                tri = [a, b, (m[0] + rng.uniform(-w * 0.07, w * 0.07), m[1] + rng.uniform(-h * 0.07, h * 0.07))]
                F.poly(tri, col, al, ss=3)
        # pequenos planos internos
        for _ in range(2):
            px = rng.uniform(bb[0] + 0.22 * (bb[2] - bb[0]), bb[2] - 0.22 * (bb[2] - bb[0]))
            py = rng.uniform(bb[1] + 0.22 * (bb[3] - bb[1]), bb[3] - 0.22 * (bb[3] - bb[1]))
            if rng.random() < 0.5:
                F.poly([(px, py), (px + rng.uniform(5, 11), py - 2), (px + rng.uniform(2, 7), py + rng.uniform(7, 14))], (206, 224, 255), 0.16, ss=3)
            else:
                F.poly([(px, py), (px + rng.uniform(5, 12), py + 2), (px + rng.uniform(1, 6), py + rng.uniform(8, 15))], (5, 8, 22), 0.28, ss=3)
        F.clip_to(L)
        L.over_layer(F)
    if copper:
        M = Layer(w, h)
        M.poly(pts, (255, 255, 255), 1.0, ss=3)
        C = Layer(w, h)
        x0, x1 = bb[0], bb[2]
        for (yf, th, skew) in copper:
            yc = bb[1] + (bb[3] - bb[1]) * yf
            xm = (x0 + x1) * 0.5
            band = [(x0 - 2, yc - skew * 0.5), (x1 + 2, yc + skew * 0.5), (x1 + 2, yc + skew * 0.5 + th), (x0 - 2, yc - skew * 0.5 + th)]
            C.gpoly(band, [(0.0, (255, 226, 146)), (0.28, (244, 170, 66)), (0.66, (212, 124, 40)), (1.0, (128, 58, 30))],
                    (x0, yc), (x1, yc + th), 1.0, ss=3)
            C.line([(x0, yc - skew * 0.5 + 0.9), (x1, yc + skew * 0.5 + 0.9)], (255, 246, 208), 1.1, 0.85, ss=3)
            C.line([(x0, yc - skew * 0.5 + th - 0.8), (x1, yc + skew * 0.5 + th - 0.8)], (72, 32, 20), 1.2, 0.68, ss=3)
            nc = max(2, int((x1 - x0) / 12.0))
            for k in range(nc):
                rx = x0 + (k + 0.5) * (x1 - x0) / nc
                ry = yc + th * 0.5 + skew * (rx - xm) / max(1.0, x1 - x0)
                C.ellipse(rx, ry, 1.25, 1.25, (255, 240, 196), 0.85, ss=3)
                C.ellipse(rx + 0.5, ry + 0.6, 0.8, 0.8, (86, 36, 20), 0.62, ss=3)
        C.clip_to(M)
        L.over_layer(C)
    # (sem ruído fino: mantém o lossless VP8L compacto)
    if bevel > 0:
        L.bevel(light=LIGHT, hi=(220, 234, 255), lo=(3, 5, 15), width=bevel, hi_amt=hi_amt, lo_amt=lo_amt)
    return L


def rune_chain_local(E, x, ys, r, width=1.6, alpha=0.96, col=(255, 228, 158)):
    draw_rune_chain(E, x, list(ys), r, col=col, width=width, alpha=alpha, ticks=True, inner=True)


def crystal_local(L, E, x, y_base, length, width, ang, hue="violet", lit_left=True):
    draw_crystal(L, E, x, y_base, length, width, ang, seed=1, hue=hue, lit_left=lit_left, glow=0.0)


def sp_crystals(w, h, items, seed=1, hue="violet", base=True):
    """Cluster de cristais: items = [(xfrac, ybase_frac, len_frac, width_frac, ang)]."""
    L, E = Layer(w, h), Layer(w, h)
    if base:
        bp = _P([(0.12, 0.88), (0.28, 0.76), (0.66, 0.75), (0.88, 0.85), (0.80, 0.97), (0.32, 0.98), (0.16, 0.95)], w, h)
        B = rock_layer(w, h, bp, seed + 3, c_top=(88, 110, 170), c_mid=(44, 62, 114), c_bot=(16, 24, 54), facets=True, bevel=1.2)
        L.over_layer(B)
    for i, (fx, fy, lf, wf, ang) in enumerate(items):
        crystal_local(L, E, fx * w, fy * h, lf * h, wf * w, ang, hue=hue, lit_left=(ang <= 0.05))
    return L, E


def sp_plate(w, h, seed, glyphs=3, copper_top=True, corner_chip=True, crystal_tip=False, tilt=0.0):
    """Placa/tábua de runas com painel recluso, moldura de pedra e correntes de runas âmbar."""
    outer = _P([(0.14, 0.04), (0.74, 0.02), (0.93, 0.12), (0.97, 0.84), (0.86, 0.97), (0.16, 0.97), (0.04, 0.86), (0.06, 0.12)], w, h)
    if corner_chip:
        outer[1] = (outer[1][0], outer[1][1])
    if tilt:
        outer = _rot_pts(outer, w, h, tilt)
    L = rock_layer(w, h, outer, seed, copper=None, c_top=(108, 132, 198), c_mid=(54, 74, 132), c_bot=(20, 30, 64), facets=True, bevel=1.6)
    M = Layer(w, h)
    M.poly(outer, (255, 255, 255), 1.0, ss=3)
    # painel interno recluso
    inner = _P([(0.20, 0.16), (0.74, 0.13), (0.84, 0.22), (0.86, 0.80), (0.76, 0.88), (0.22, 0.88), (0.14, 0.78), (0.16, 0.22)], w, h)
    if tilt:
        inner = _rot_pts(inner, w, h, tilt)
    P = Layer(w, h)
    P.gpoly(inner, [(0.0, (24, 34, 72)), (0.45, (13, 20, 48)), (1.0, (7, 11, 28))], (min(q[0] for q in inner), min(q[1] for q in inner)),
            (max(q[0] for q in inner), max(q[1] for q in inner)), 1.0, ss=3)
    P.line(inner + [inner[0]], (3, 5, 15), 1.5, 0.85, ss=3, closed=True)
    P.line([(inner[0][0] + 1, inner[0][1] + 1.4), (inner[1][0] - 1, inner[1][1] + 1.4)], (150, 176, 238), 1.0, 0.42, ss=3)
    P.line([(inner[-1][0] + 1, inner[-1][1] - 1), (inner[0][0] + 1, inner[0][1] + 2)], (150, 176, 238), 1.0, 0.30, ss=3)
    P.clip_to(M)
    L.over_layer(P)
    # barra de cobre no topo
    if copper_top:
        C = Layer(w, h)
        band = _P([(0.06, 0.09), (0.94, 0.09), (0.94, 0.175), (0.06, 0.175)], w, h)
        if tilt:
            band = _rot_pts(band, w, h, tilt)
        C.gpoly(band, [(0.0, (255, 226, 146)), (0.3, (244, 170, 66)), (0.68, (210, 122, 40)), (1.0, (128, 58, 30))],
                band[0], band[3], 1.0, ss=3)
        C.line([band[0], band[1]], (255, 246, 208), 1.1, 0.85, ss=3)
        C.line([band[3], band[2]], (72, 32, 20), 1.1, 0.66, ss=3)
        for k in range(3):
            rx = band[0][0] + (band[1][0] - band[0][0]) * (0.2 + 0.3 * k)
            ry = band[0][1] + (band[1][1] - band[0][1]) * (0.2 + 0.3 * k) + (band[3][1] - band[0][1]) * 0.5
            C.ellipse(rx, ry, 1.2, 1.2, (255, 240, 194), 0.85, ss=3)
            C.ellipse(rx + 0.5, ry + 0.6, 0.8, 0.8, (84, 36, 20), 0.62, ss=3)
        C.clip_to(M)
        L.over_layer(C)
    E = Layer(w, h)
    cxr = 0.5 * w
    y0 = 0.29 * h
    y1 = 0.74 * h if glyphs >= 3 else 0.66 * h
    ys = [y0 + (y1 - y0) * i / max(1, glyphs - 1) for i in range(glyphs)]
    if tilt:
        ys = [q[1] for q in _rot_pts([(cxr, yy) for yy in ys], w, h, tilt)]
        cxr = _rot_pts([(cxr, 0.5 * h)], w, h, tilt)[0][0]
    rune_chain_local(E, cxr, ys, max(3.4, min(w, h) * 0.085), width=1.6)
    # pequenos glifos laterais
    for sgn in (-1, 1):
        for k in range(2):
            gx = cxr + sgn * w * 0.25
            gy = ys[0] + (ys[-1] - ys[0]) * (0.28 + 0.44 * k)
            draw_rune_tick(E, gx, gy, 2.6, kind=(k + (0 if sgn < 0 else 2)), col=(255, 204, 124), width=1.1, alpha=0.72)
    if crystal_tip:
        crystal_local(L, E, 0.84 * w, 0.2 * h, 0.3 * h, 0.12 * w, 0.55, hue="violet", lit_left=False)
    return L, E


def sp_obelisk(w, h, seed, tilt=0.05, runes=4, bands=((0.24, 5.0, 1.0), (0.80, 6.0, -1.0)), crystal_side=1, broken=False):
    """Obelisco/monólito alto com planos facetados, faixas de cobre, runas e cristais na base."""
    top_pts = [(0.34, 0.04), (0.62, 0.015), (0.80, 0.11)]
    if broken:
        top_pts = [(0.26, 0.075), (0.48, 0.02), (0.66, 0.07), (0.80, 0.14)]
    base_pts = top_pts + [(0.89, 0.82), (0.76, 0.96), (0.34, 0.975), (0.11, 0.86), (0.14, 0.18)]
    outer = _rot_pts(_P(base_pts, w, h), w, h, tilt)
    L = rock_layer(w, h, outer, seed, copper=list(bands), c_top=(112, 138, 204), c_mid=(54, 74, 134), c_bot=(18, 28, 62), facets=True, bevel=1.6)
    M = Layer(w, h)
    M.poly(outer, (255, 255, 255), 1.0, ss=3)
    # plano direito na sombra + aresta viva central
    ridge = _rot_pts(_P([(0.49, 0.075), (0.80, 0.13), (0.88, 0.81), (0.76, 0.955), (0.55, 0.965), (0.51, 0.52)], w, h), w, h, tilt)
    R = Layer(w, h)
    R.poly(ridge, (7, 11, 28), 0.34, ss=3)
    R.line([ridge[0], (ridge[0][0] + (ridge[-1][0] - ridge[0][0]) * 0.72, ridge[0][1] + (ridge[-1][1] - ridge[0][1]) * 0.72)], (198, 218, 255), 1.3, 0.45, ss=3)
    # plano esquerdo iluminado
    left = _rot_pts(_P([(0.17, 0.20), (0.30, 0.10), (0.42, 0.92), (0.15, 0.85)], w, h), w, h, tilt)
    R.poly(left, (184, 208, 255), 0.13, ss=3)
    R.clip_to(M)
    L.over_layer(R)
    # rachaduras
    rng = np.random.default_rng(seed + 5)
    Ck = Layer(w, h)
    for k in range(2):
        sx = rng.uniform(0.25, 0.68) * w
        sy = rng.uniform(0.42, 0.78) * h
        pts = _rot_pts([(sx, sy)], w, h, tilt)
        pth = [pts[0]]
        for _ in range(3):
            sx += rng.uniform(-5, 6)
            sy += rng.uniform(5, 10)
            pth.append(_rot_pts([(sx, sy)], w, h, tilt)[0])
        Ck.line(pth, (4, 7, 20), 1.3, 0.62, ss=3)
    Ck.clip_to(M)
    L.over_layer(Ck)
    E = Layer(w, h)
    cxr = _rot_pts([(0.455 * w, 0.5 * h)], w, h, tilt)[0][0]
    ys_f = [0.20 + (0.52 * i / max(1, runes - 1)) for i in range(runes)]
    ys = []
    for yf in ys_f:
        q = _rot_pts([(0.46 * w, yf * h)], w, h, tilt)
        ys.append(q[0][1])
        # desloca x conforme inclinação (usa o ponto rotacionado correspondente)
    # calcular x de cada runa seguindo a inclinação da aresta
    Q = _rot_pts([(0.46 * w, yf * h) for yf in ys_f], w, h, tilt)
    rune_chain_local(E, cxr, ys, max(4.0, min(w, h) * 0.062), width=1.8)
    # pequenos glifos no plano direito (mais apagados)
    for i in range(min(3, max(2, runes - 1))):
        qy = Q[i][1] + (Q[min(i + 1, len(Q) - 1)][1] - Q[i][1]) * 0.0
        gx = Q[i][0] + w * 0.20
        draw_rune_tick(E, gx, qy, 3.3, kind=(i + 1) % 6, col=(255, 200, 122), width=1.2, alpha=0.62)
    # ponta/estilhaço luminoso no topo
    tip = _rot_pts([(0.50 * w, 0.075 * h)], w, h, tilt)[0]
    E.line([(tip[0] - 5, tip[1] + 4), tip, (tip[0] + 6, tip[1] + 7)], (255, 224, 150), 1.6, 0.72, ss=3)
    if crystal_side:
        sx = (0.82 if crystal_side > 0 else 0.18) * w
        sy = 0.95 * h
        crystal_local(L, E, sx, sy, 0.20 * h, 0.10 * w, 0.5 * crystal_side, hue="violet", lit_left=(crystal_side < 0))
        crystal_local(L, E, sx - 0.08 * w * crystal_side, sy, 0.13 * h, 0.075 * w, 0.16 * crystal_side, hue="violet", lit_left=(crystal_side < 0))
    return L, E


def sp_block(w, h, seed, copper=True, rune=True, crystal=0, tilt=0.0):
    pts = _chunk_pts(w, h, seed, margin=2.0)
    if tilt:
        pts = _rot_pts(pts, w, h, tilt)
    bands_ = [(0.60, 5.2, 2.0)] if copper else None
    L = rock_layer(w, h, pts, seed, copper=bands_, facets=True, bevel=1.6)
    E = Layer(w, h)
    if rune:
        px, py = 0.44 * w, 0.36 * h
        if tilt:
            px, py = _rot_pts([(px, py)], w, h, tilt)[0]
        draw_rune_diamond(E, px, py, max(3.4, min(w, h) * 0.13), (255, 230, 162), 1.7, 0.95, inner=True)
        if copper:
            draw_rune_tick(E, px + 0.22 * w, py - 0.03 * h, 2.8, kind=1, col=(255, 206, 130), width=1.2, alpha=0.78)
    if crystal:
        sx = (0.74 if crystal > 0 else 0.26) * w
        crystal_local(L, E, sx, 0.30 * h if crystal > 0 else 0.34 * h, 0.36 * h, 0.18 * w, 0.45 * crystal, hue="violet", lit_left=(crystal < 0))
    return L, E


def sp_wedge(w, h, seed, tilt=-0.05, rune=True, amber=False):
    pts = _P([(0.10, 0.22), (0.52, 0.04), (0.93, 0.16), (0.96, 0.62), (0.72, 0.95), (0.26, 0.93), (0.04, 0.66)], w, h)
    if tilt:
        pts = _rot_pts(pts, w, h, tilt)
    L = rock_layer(w, h, pts, seed, copper=[(0.70, 4.6, 1.5)], facets=True, bevel=1.6)
    M = Layer(w, h)
    M.poly(pts, (255, 255, 255), 1.0, ss=3)
    # face inferior escura
    R = Layer(w, h)
    low = _P([(0.05, 0.62), (0.72, 0.50), (0.93, 0.60), (0.70, 0.94), (0.26, 0.93), (0.08, 0.70)], w, h)
    if tilt:
        low = _rot_pts(low, w, h, tilt)
    R.poly(low, (6, 10, 26), 0.32, ss=3)
    R.clip_to(M)
    L.over_layer(R)
    E = Layer(w, h)
    if rune:
        px, py = _rot_pts([(0.40 * w, 0.38 * h)], w, h, tilt)[0]
        draw_rune_diamond(E, px, py, max(3.6, min(w, h) * 0.14), (255, 230, 160) if not amber else (255, 214, 136), 1.7, 0.95, inner=True)
        qx, qy = _rot_pts([(0.62 * w, 0.38 * h)], w, h, tilt)[0]
        draw_rune_tick(E, qx, qy, 2.8, kind=5 if not amber else 3, col=(255, 202, 126), width=1.2, alpha=0.8)
    elif amber:
        px, py = _rot_pts([(0.5 * w, 0.42 * h)], w, h, tilt)[0]
        E.ellipse(px, py, 3.2, 3.2, (255, 226, 160), 0.9)
    return L, E


def sp_medallion(w, h, seed, copper=True):
    """Medalhão octogonal de runas (elo/aro de cobre com estrela de losangos âmbar)."""
    L, E = Layer(w, h), Layer(w, h)
    cx, cy = w * 0.5, h * 0.5
    rx, ry = w * 0.46, h * 0.46
    outer = ellipse_pts(cx, cy, rx, ry, 0, 28)
    L.gpoly(outer, [(0.0, (112, 138, 204)), (0.45, (56, 76, 136)), (1.0, (18, 28, 62))],
            (cx - rx, cy - ry), (cx + rx, cy + ry), 1.0, ss=3)
    L.bevel(light=LIGHT, hi=(218, 232, 255), lo=(3, 5, 15), width=1.5, hi_amt=0.65, lo_amt=0.58)
    # aro de cobre
    if copper:
        L.gpoly(ellipse_pts(cx, cy, rx * 0.80, ry * 0.80, 0, 26),
                [(0.0, (255, 224, 142)), (0.3, (242, 168, 64)), (0.68, (204, 118, 40)), (1.0, (114, 52, 28))],
                (cx - rx * 0.7, cy - ry * 0.7), (cx + rx * 0.7, cy + ry * 0.7), 1.0, ss=3)
        L.arc(cx, cy, rx * 0.80, ry * 0.80, math.pi * 0.86, math.pi * 1.66, (255, 244, 206), 1.3, 0.82, 22, ss=3)
        for k in range(8):
            a = TAU * (k + 0.5) / 8
            L.ellipse(cx + math.cos(a) * rx * 0.70, cy + math.sin(a) * ry * 0.70, 1.2, 1.2, (255, 240, 196), 0.82, ss=3)
    # painel interno escuro
    L.gpoly(ellipse_pts(cx, cy, rx * 0.62, ry * 0.62, 0, 24),
            [(0.0, (26, 36, 76)), (0.5, (13, 20, 48)), (1.0, (6, 10, 26))],
            (cx - rx * 0.4, cy - ry * 0.4), (cx + rx * 0.4, cy + ry * 0.4), 1.0, ss=3)
    L.arc(cx, cy, rx * 0.62, ry * 0.62, 0, TAU, (3, 5, 15), 1.3, 0.8, 26, ss=3)
    # runas: losango + cruz de 4 pontas
    rr = rx * 0.44
    for rot_, col_, wd_ in ((0.0, (255, 232, 164), 1.8), (math.pi / 4, (176, 148, 255), 1.4)):
        pts = [(cx + rr * math.cos(rot_ + k * math.pi / 2), cy + rr * (ry / rx) * math.sin(rot_ + k * math.pi / 2)) for k in range(4)]
        E.line(pts + [pts[0]], col_, wd_, 0.95, ss=3, closed=True)
    E.ellipse(cx, cy, rx * 0.13, ry * 0.13, (255, 236, 182), 0.95, ss=3)
    for k in range(4):
        a = TAU * (k + 0.5) / 4
        E.ellipse(cx + math.cos(a) * rx * 0.50, cy + math.sin(a) * ry * 0.50, 1.5, 1.5, (255, 220, 148), 0.85, ss=3)
    return L, E


def build_debris_cells():
    """Desenha os 31 sprites e devolve {name: RGBA uint8 array} já recortado."""
    specs = {}
    cells = {}

    def add(name, w, h, fn):
        L, E = fn(w, h)
        out = L.copy()
        out.over_layer(E)
        a = np.clip(out.a, 0.0, 1.0)
        arr = np.dstack([np.clip(out.rgb + 0.5, 0, 255), a * 255.0]).astype(np.uint8)
        arr[a < 0.02] = 0
        ys, xs = np.where(arr[..., 3] > 0)
        crop = arr[ys.min():ys.max() + 1, xs.min():xs.max() + 1].copy()
        cells[name] = crop
        specs[name] = (crop.shape[1], crop.shape[0])

    # ---------------- WIDE: esquerda (d1..d10) ----------------
    add("d1", 48, 42, lambda w, h: sp_block(w, h, 101, copper=True, rune=True, tilt=0.04))
    add("d2", 54, 68, lambda w, h: sp_plate(w, h, 102, glyphs=4, copper_top=True))
    add("d3", 40, 54, lambda w, h: sp_crystals(w, h, [(0.26, 0.80, 0.62, 0.20, -0.42), (0.50, 0.82, 0.88, 0.24, 0.04), (0.74, 0.82, 0.58, 0.19, 0.46)], seed=103))
    add("d4", 30, 32, lambda w, h: sp_block(w, h, 104, copper=False, rune=True, tilt=-0.06))
    add("d5", 42, 38, lambda w, h: sp_wedge(w, h, 105, tilt=-0.04, rune=True))
    add("d6", 78, 140, lambda w, h: sp_obelisk(w, h, 106, tilt=0.055, runes=5, bands=((0.25, 5.2, 1.2), (0.80, 6.2, -1.2)), crystal_side=1))
    add("d7", 46, 40, lambda w, h: sp_block(w, h, 107, copper=True, rune=False, crystal=1, tilt=-0.03))
    add("d8", 28, 32, lambda w, h: sp_crystals(w, h, [(0.36, 0.84, 0.70, 0.26, -0.26), (0.66, 0.86, 0.56, 0.24, 0.36)], seed=108, base=True))
    add("d9", 38, 40, lambda w, h: sp_medallion(w, h, 109, copper=True))
    add("d10", 32, 28, lambda w, h: sp_wedge(w, h, 110, tilt=0.06, rune=False, amber=True))

    # ---------------- WIDE: direita (w1..w12) ----------------
    add("w1", 48, 42, lambda w, h: sp_block(w, h, 201, copper=True, rune=True, tilt=-0.04))
    add("w2", 42, 56, lambda w, h: sp_crystals(w, h, [(0.28, 0.80, 0.60, 0.20, -0.44), (0.52, 0.82, 0.86, 0.24, 0.0), (0.74, 0.82, 0.56, 0.19, 0.44)], seed=202))
    add("w3", 30, 34, lambda w, h: sp_crystals(w, h, [(0.38, 0.86, 0.78, 0.28, -0.30), (0.64, 0.86, 0.58, 0.25, 0.30)], seed=203, base=False))
    add("w4", 48, 62, lambda w, h: sp_plate(w, h, 204, glyphs=3, copper_top=True))
    add("w5", 44, 38, lambda w, h: sp_wedge(w, h, 205, tilt=0.05, rune=True))
    add("w6", 76, 140, lambda w, h: sp_obelisk(w, h, 206, tilt=-0.05, runes=5, bands=((0.22, 5.2, -1.2), (0.79, 6.2, 1.2)), crystal_side=-1, broken=True))
    add("w7", 42, 56, lambda w, h: sp_plate(w, h, 207, glyphs=3, copper_top=False, crystal_tip=True))
    add("w8", 46, 52, lambda w, h: sp_plate(w, h, 208, glyphs=3, copper_top=True, tilt=0.035))
    add("w9", 36, 34, lambda w, h: sp_block(w, h, 209, copper=False, rune=True, tilt=0.05))
    add("w10", 74, 136, lambda w, h: sp_obelisk(w, h, 210, tilt=0.03, runes=4, bands=((0.17, 6.2, 0.8), (0.55, 5.0, -0.8), (0.84, 6.4, 1.0)), crystal_side=-1, broken=True))
    add("w11", 82, 126, lambda w, h: sp_block(w, h, 211, copper=True, rune=True, crystal=1, tilt=0.04))
    add("w12", 30, 36, lambda w, h: sp_crystals(w, h, [(0.40, 0.86, 0.82, 0.28, -0.24), (0.64, 0.88, 0.50, 0.24, 0.34)], seed=212, base=True))

    # ---------------- PORTRAIT (p1..p9) ----------------
    add("p1", 48, 60, lambda w, h: sp_plate(w, h, 301, glyphs=4, copper_top=True))
    add("p2", 40, 52, lambda w, h: sp_crystals(w, h, [(0.28, 0.82, 0.62, 0.21, -0.40), (0.52, 0.82, 0.86, 0.25, 0.02), (0.74, 0.82, 0.54, 0.19, 0.44)], seed=302))
    add("p3", 46, 40, lambda w, h: sp_block(w, h, 303, copper=True, rune=True, tilt=-0.04))
    add("p4", 58, 102, lambda w, h: sp_obelisk(w, h, 304, tilt=0.05, runes=4, bands=((0.24, 5.0, 1.0), (0.80, 5.4, -1.0)), crystal_side=1))
    add("p5", 30, 32, lambda w, h: sp_wedge(w, h, 305, tilt=0.05, rune=False, amber=True))
    add("p6", 42, 50, lambda w, h: sp_plate(w, h, 306, glyphs=3, copper_top=True))
    add("p7", 42, 38, lambda w, h: sp_block(w, h, 307, copper=True, rune=True, tilt=0.04))
    add("p8", 56, 98, lambda w, h: sp_obelisk(w, h, 308, tilt=-0.055, runes=4, bands=((0.25, 4.8, -1.0), (0.81, 5.4, 1.0)), crystal_side=-1, broken=True))
    add("p9", 48, 64, lambda w, h: sp_crystals(w, h, [(0.24, 0.82, 0.56, 0.18, -0.46), (0.44, 0.84, 0.80, 0.22, -0.10), (0.66, 0.84, 0.90, 0.24, 0.22), (0.82, 0.84, 0.52, 0.17, 0.52)], seed=309))
    return cells


def pack_debris(cells, W=512, H=248, gap=2):
    """Empacota retângulos (MaxRects) com folga `gap` px entre sprites e 1px de borda."""
    INF = 10 ** 9
    frees = [(0, 0, W, H)]
    placed = {}
    order = sorted(cells.keys(), key=lambda n: (-cells[n].shape[0], -cells[n].shape[1], n))

    def place(rect, w, h):
        # best short side fit
        best = None
        for (fx, fy, fw, fh) in frees:
            if w <= fw and h <= fh:
                score = (min(fw - w, fh - h), max(fw - w, fh - h))
                if best is None or score < best[0]:
                    best = (score, fx, fy)
        if best is None:
            return None
        _, x, y = best
        # dividir o retângulo livre
        newf = []
        for r in frees:
            rx, ry, rw, rh = r
            if x >= rx + rw or x + w <= rx or y >= ry + rh or y + h <= ry:
                newf.append(r)
                continue
            if x > rx:
                newf.append((rx, ry, x - rx, rh))
            if x + w < rx + rw:
                newf.append((x + w, ry, rx + rw - (x + w), rh))
            if y > ry:
                newf.append((rx, ry, rw, y - ry))
            if y + h < ry + rh:
                newf.append((rx, y + h, rw, ry + rh - (y + h)))
        # podar contidos
        newf = [r for r in newf if r[2] > 0 and r[3] > 0]
        pruned = []
        for i, r in enumerate(newf):
            contained = False
            for j, q in enumerate(newf):
                if i != j and q[0] <= r[0] and q[1] <= r[1] and q[0] + q[2] >= r[0] + r[2] and q[1] + q[3] >= r[1] + r[3]:
                    if q != r or j < i:
                        contained = True
                        break
            if not contained:
                pruned.append(r)
        frees[:] = pruned
        return x, y

    for name in order:
        ch, cw = cells[name].shape[:2]
        ew, eh = cw + gap, ch + gap
        pos = place(None, ew, eh)
        if pos is None:
            return None
        x, y = pos
        placed[name] = (x + gap // 2, y + gap // 2, cw, ch)
    return placed


def build_debris(atlas_path=None, write_meta=True):
    cells = build_debris_cells()
    packed = None
    for gap in (2, 1):
        packed = pack_debris(cells, 512, 248, gap=gap)
        if packed is not None:
            break
    if packed is None:
        raise RuntimeError("debris atlas nao cabe em 512x248")
    atlas = np.zeros((248, 512, 4), np.float32)
    for name, (sx, sy, cw, ch) in packed.items():
        arr = cells[name].astype(np.float32)
        atlas[sy:sy + ch, sx:sx + cw, :3] = arr[..., :3]
        atlas[sy:sy + ch, sx:sx + cw, 3] = arr[..., 3]
        # garante que a área ao redor da célula fique vazia (limpeza de alpha)
        atlas[sy:sy + ch, sx:sx + cw] *= (arr[..., 3:4] > 0)
    # limpeza final: qualquer alpha < 1/255 vira 0
    out = np.clip(atlas + 0.5, 0, 255).astype(np.uint8)
    out[out[..., 3] < 2] = 0
    # quantização suave (5 bits por canal + 5 bits de alfa) para manter o VP8L <= ~80 KB
    for c in range(3):
        v = out[..., c].astype(np.uint16)
        out[..., c] = np.minimum(255, (((v + 4) >> 3) << 3)).astype(np.uint8)
    va = out[..., 3].astype(np.uint16)
    out[..., 3] = np.minimum(255, (((va + 4) >> 3) << 3)).astype(np.uint8)
    out[out[..., 3] < 10] = 0
    img = Image.fromarray(out, 'RGBA')
    if atlas_path:
        img.save(atlas_path, 'WEBP', lossless=True, quality=100, exact=True, method=6)
    # preview 3x em fundo escuro com grade
    bg = Image.new('RGBA', (512, 248), (13, 17, 40, 255))
    bg.alpha_composite(img)
    save_preview(bg.convert('RGB'), 'debris-atlas-3x.png', scale=3.0)
    return cells, packed, img


# posições dos destroços (centros em px da arte) — fora do tabuleiro, mounts e pedestais
DEBRIS_POS_WIDE = [
    # esquerda: bolsão superior (acima/entre torres) + frestas entre torres + canto esquerdo
    ("d6", 420.0, 166.0), ("d2", 288.0, 104.0), ("d1", 336.0, 62.0), ("d4", 244.0, 214.0),
    ("d3", 520.0, 100.0), ("d5", 524.0, 238.0), ("d7", 258.0, 566.0), ("d8", 258.0, 446.0),
    ("d9", 406.0, 594.0), ("d10", 510.0, 328.0),
    # direita: bolsão superior (acima da torre3 e da roda) + frestas laterais
    ("w11", 1548.0, 142.0), ("w6", 1640.0, 104.0), ("w10", 1742.0, 128.0), ("w2", 1858.0, 96.0),
    ("w1", 1906.0, 186.0), ("w4", 1576.0, 306.0), ("w7", 1580.0, 428.0), ("w8", 1582.0, 548.0),
    ("w9", 1568.0, 636.0), ("w5", 1768.0, 306.0), ("w12", 1808.0, 92.0), ("w3", 1832.0, 164.0),
]
DEBRIS_POS_PORTRAIT = [
    ("p4", 196.0, 112.0), ("p1", 332.0, 208.0), ("p2", 128.0, 176.0), ("p6", 724.0, 148.0),
    ("p3", 896.0, 206.0), ("p5", 850.0, 292.0), ("p7", 250.0, 372.0), ("p8", 128.0, 1345.0), ("p9", 946.0, 1330.0),
]


def debris_tuples(packed, cells, names_pos, center_x=0.0, center_y=0.0):
    out = []
    for name, cx, cy in names_pos:
        sx, sy, cw, ch = packed[name]
        out.append([name, round(cx, 1), round(cy, 1), int(cw), int(ch), int(sx), int(sy)])
    return out


def build_debris_meta(packed, cells):
    return {
        "wide": debris_tuples(packed, cells, DEBRIS_POS_WIDE),
        "portrait": debris_tuples(packed, cells, DEBRIS_POS_PORTRAIT),
    }


def draw_debris_mock(art_dir, base_img, tuples, atlas_img, out_name, anchors=(), scale=1.0):
    """Compõe os sprites do atlas sobre a arte (1:1 em coords da arte) + marcadores de âncora."""
    im = base_img.convert('RGBA')
    at = atlas_img
    for (name, cx, cy, w, h, sx, sy) in tuples:
        cell = at.crop((sx, sy, sx + w, sy + h))
        im.alpha_composite(cell, (int(round(cx - w / 2.0)), int(round(cy - h / 2.0))))
    dr = ImageDraw.Draw(im)
    for (ax, ay, r, label) in anchors:
        dr.ellipse([ax - r, ay - r, ax + r, ay + r], outline=(0, 255, 170, 255), width=2)
        dr.line([ax - r - 5, ay, ax + r + 5, ay], fill=(0, 255, 170, 255), width=1)
        dr.line([ax, ay - r - 5, ax, ay + r + 5], fill=(0, 255, 170, 255), width=1)
    save_preview(im.convert('RGB'), out_name, scale=scale)
    return im


def build_thumb(seed=51, cells=None):
    """Miniatura 960x540 (reduzida para 480x270): arena, gema, torres, roda, planeta e tempestade."""
    W, H = 960, 540
    art = Art(W, H)
    SKY = [(0.0, (5, 7, 24)), (0.28, (13, 17, 60)), (0.52, (30, 25, 98)), (0.78, (62, 38, 134)), (1.0, (22, 15, 66))]
    paint_sky_base(art, SKY, seed,
                   side_tint=[(0.0, 0.5, (8, 14, 48), (18, 20, 80), 0.32), (0.5, 1.0, (52, 30, 112), (10, 12, 46), 0.25)],
                   glows=[(0.76, 0.20, 0.36, 0.30, (118, 58, 212), 0.48, 1.8, "screen"),
                          (0.22, 0.10, 0.30, 0.24, (62, 56, 188), 0.32, 2.0, "screen"),
                          (0.50, 0.86, 0.55, 0.30, (255, 132, 70), 0.26, 2.2, "screen")])
    paint_nebula(art, seed=seed + 4, band=(0.44, 0.20, 0.20, -0.06), strength=0.95)
    paint_nebula(art, seed=seed + 8, band=(0.82, 0.34, 0.18, 0.06), strength=0.78, warm=True)
    paint_stars(art, seed=seed + 12, count=300, dust=380, big=8, bright_boost=1.0, max_y=330)
    paint_planet(art, 812, 78, 34, seed=41, tilt=-0.36, ring=True, ring_scale=1.96)
    palA = ((8, 9, 32), (22, 24, 74), (74, 56, 158), (176, 130, 246), (255, 232, 255))
    palB = ((10, 9, 34), (30, 24, 84), (96, 56, 170), (226, 144, 250), (255, 230, 255))
    palW = ((18, 14, 48), (46, 28, 96), (112, 56, 156), (236, 146, 196), (255, 236, 230))
    paint_cloud(art, 118, 42, 290, 92, seed=251, lumps=11, base_fill=6, flatness=0.30, pal=palA, op=0.92)
    paint_cloud(art, 800, 36, 320, 96, seed=252, lumps=12, base_fill=6, flatness=0.30, pal=palB, op=0.92, lean=-0.03)
    paint_cloud(art, 930, 206, 200, 112, seed=253, lumps=10, base_fill=6, flatness=0.30, pal=palB, op=0.85, lean=0.04)
    paint_cloud(art, 568, 26, 180, 54, seed=254, lumps=8, base_fill=5, flatness=0.28, pal=palA, op=0.7)
    paint_cloud(art, 40, 500, 320, 110, seed=255, lumps=13, base_fill=8, flatness=0.24, op=0.86, pal=palW, light=(0.2, 0.86), base_soft=0.3)
    paint_cloud(art, 930, 500, 260, 104, seed=256, lumps=11, base_fill=8, flatness=0.24, op=0.84, pal=palA, base_soft=0.3)
    paint_lightning(art, 266, 64, 224, 140, seed=5, width=1.5, opacity=0.56, branches=1, glow=0.8, jitter=0.18)
    paint_lightning(art, 690, 56, 724, 132, seed=6, width=1.3, opacity=0.44, branches=1, glow=0.7, jitter=0.18)
    paint_far_island(art, 168, 306, 92, 64, seed=3, alpha=0.5, spires=2)
    paint_far_island(art, 816, 300, 82, 56, seed=4, alpha=0.46, spires=1)
    paint_far_island(art, 330, 194, 56, 40, seed=6, alpha=0.36, spires=1)
    paint_far_island(art, 574, 228, 48, 34, seed=7, alpha=0.32, spires=1)
    paint_mist_band(art, 452, 170, color=(86, 60, 168), color2=(255, 150, 104), strength=0.32, seed=8)

    # ilha esquerda + torres
    topL = [(-8, 392), (40, 384), (110, 380), (176, 382), (228, 390), (270, 400), (296, 408)]
    rwL = [(288, 426), (270, 448)]
    tipsL = [(254, 488), (222, 458), (186, 500), (146, 454), (108, 494), (70, 452), (36, 486), (8, 448)]
    lwL = [(-8, 428)]
    rockL = build_rock(art, rock_outline(topL, tipsL, lwL, rwL), topL, seed=seed + 50, facet_n=12, strata_n=4, cracks_n=4, tex=0.11)
    rockL.cast_to(art)
    rock_top_light(art, topL, alpha=0.72)
    # ilha direita + torre3 + roda
    topR = [(690, 412), (730, 396), (768, 388), (802, 386), (830, 372), (862, 360), (900, 354), (948, 348), (972, 344)]
    rwR = [(970, 420), (958, 462)]
    tipsR = [(934, 500), (896, 462), (858, 496), (822, 458), (784, 490), (752, 456), (716, 482), (692, 446)]
    lwR = [(684, 430), (682, 414)]
    rockR = build_rock(art, rock_outline(topR, tipsR, lwR, rwR), topR, seed=seed + 60, facet_n=12, strata_n=4, cracks_n=4, tex=0.11)
    rockR.cast_to(art)
    rock_top_light(art, topR, alpha=0.7)
    L, E = Layer(W, H), Layer(W, H)
    draw_crystal_cluster(L, E, 56, 386, [(-10, 0, 24, 8, -0.5), (2, 2, 32, 10, 0.05), (14, 4, 22, 8, 0.5)], hue="violet", glow=0.4)
    draw_crystal_cluster(L, E, 724, 408, [(-10, 0, 24, 8, -0.45), (4, 2, 34, 10, 0.1), (16, 4, 22, 8, 0.5)], hue="violet", glow=0.4)
    # torres esquerdas
    draw_standard_tower(L, E, 104, 178, 388, 18, 28, seed=seed + 10, roof=True, roof_h=48, crystal=True, copper=(True, False, True, True), overhang=4.5)
    draw_standard_tower(L, E, 176, 238, 386, 13, 21, seed=seed + 20, roof=True, roof_h=34, crystal=True, copper=(False, True, False, True), overhang=3.8)
    # torre3 (direita) com soquete
    cx = 778
    draw_shaft(L, cx, 232, 388, 16, 25, seed=seed + 30)
    for yc, hw_, cop in ((322, 24, True), (276, 21, False), (236, 18.5, True)):
        draw_cornice(L, cx, yc, hw_, th=6.5, over=4.0, copper=cop, seed=seed + 31 + int(yc))
    draw_window(L, E, cx, 314, 10, 20, lit=True, frame=1.9)
    draw_window(L, E, cx, 268, 9, 18, lit=True, frame=1.8)
    draw_window(L, E, cx, 356, 12, 13, lit=False, frame=1.8, split=False)
    for hw_, y0_, y1_ in ((20, 234, 226), (16, 227, 219), (12, 220, 212)):
        draw_stone_block(L, cx - hw_, y0_, cx + hw_, y1_, c_top=(92, 116, 176), c_mid=(52, 70, 122), c_bot=(24, 34, 68))
    for sgn in (-1, 1):
        draw_crystal(L, E, cx + sgn * 16, 208, 16, 6, sgn * 0.28, hue="violet", lit_left=(sgn < 0), glow=0.4)
    draw_socket(L, E, cx, 204, 8.0, ring_w=4.0, rivets=6, runes=False, plate=False)
    L.texture(seed + 9, scale=4.5, amp=0.075, fine=1.6, fine_amp=0.035)
    L.cast_to(art)
    cast_emissive(art, E, glow_specs=((2.2, 0.44), (8.0, 0.26)))
    # roda direita
    draw_wheel_mount(art, 908, 246, R=74.0, r_sock=16.0, seed=seed + 40)
    # anel da arena
    draw_arena_ring(art, 480, 364, 356, 172, 300, 134, depth=17, seed=17, floor_light=(0.34, 0.26))
    # santuário + gema
    draw_sanctuary(art, 480, 194, scale=0.62, seed=7)
    gx, gy = 480, 190
    art.glow(gx, gy, 86, 86, (255, 156, 68), 0.42, 2.0, "add")
    gem = load_gem_frame(0)
    stamp_rgba(art, gem, gx, gy, 184, opacity=1.0, mode="over")
    # brilhos extras
    F = Layer(W, H)
    for dx, dy, s_ in ((-150, -120, 5.5), (160, 110, 6.5), (128, -134, 4.5), (-92, 128, 4.5), (-250, 40, 4.0), (252, -40, 4.0)):
        draw_sparkle(F, gx + dx, gy + dy, s_, (255, 232, 184), 0.9, 1.1)
    cast_emissive(art, F, glow_specs=((2.2, 0.5), (8.0, 0.3)))
    # destroços (alguns sprites próprios) nos cantos
    if cells:
        for nm, dx, dy in (("w2", 600, 72), ("d2", 352, 76), ("w1", 704, 186)):
            arr = cells[nm]
            ch, cw = arr.shape[:2]
            sa = (arr[..., 3:4].astype(np.float32) / 255.0)
            x0, y0 = int(dx - cw / 2), int(dy - ch / 2)
            x1, y1 = min(W, x0 + cw), min(H, y0 + ch)
            if x0 >= 0 and y0 >= 0 and x1 > x0 and y1 > y0:
                sub = art.rgb[y0:y1, x0:x1]
                srgb = arr[:y1 - y0, :x1 - x0, :3].astype(np.float32)
                sA = sa[:y1 - y0, :x1 - x0]
                sub[:] = sub * (1 - sA) + srgb * sA
    paint_mist_band(art, 520, 110, color=(64, 42, 136), color2=(132, 78, 196), strength=0.28, seed=9)
    return art


def make_thumb_image(cells=None, seed=51):
    art = build_thumb(seed=seed, cells=cells)
    big = finish_image(art, seed=11, bloom=0.22, bloom_thr=0.70, bloom_sigma=0.02, vignette=0.16, grain=0.9)
    small = big.resize((480, 270), Image.LANCZOS)
    small = small.filter(ImageFilter.UnsharpMask(radius=0.6, percent=55, threshold=2))
    return small


def _fmt_coord(v):
    return "%.1f" % float(v)


def format_debris_js(meta):
    lines = ["        debris: {", "          wide: ["]
    for t in meta["wide"]:
        lines.append("            ['%s', %s, %s, %d, %d, %d, %d]," % (t[0], _fmt_coord(t[1]), _fmt_coord(t[2]), t[3], t[4], t[5], t[6]))
    lines.append("          ],")
    lines.append("          portrait: [")
    for t in meta["portrait"]:
        lines.append("            ['%s', %s, %s, %d, %d, %d, %d]," % (t[0], _fmt_coord(t[1]), _fmt_coord(t[2]), t[3], t[4], t[5], t[6]))
    lines.append("          ],")
    lines.append("        },")
    return "\n".join(lines)


def format_debris_json(meta):
    lines = json.dumps(meta, indent=2, ensure_ascii=False).splitlines()
    return '    "debris": ' + lines[0] + "\n" + "\n".join("    " + ln for ln in lines[1:])


def update_sources(meta):
    """Regrava APENAS os blocos fx.debris em shared/maps.js e theme.json (espelhados)."""
    maps_path = os.path.join(ROOT, "shared", "maps.js")
    theme_path = os.path.join(ROOT, "public", "assets", "maps", "arena-voltaica", "theme.json")
    ms = open(maps_path, encoding="utf-8").read()
    a = ms.index("        debris: {\n          wide: [")
    end_marker = "        },\n        // Sprites de FX"
    b = ms.index(end_marker, a) + len("        },\n")
    ms2 = ms[:a] + format_debris_js(meta) + "\n" + ms[b:]
    # valida sintaxe JS (sem alterar nada): bloco de debris precisa continuar antes de sprites
    assert ms2.index("        // Sprites de FX", a) > a
    open(maps_path, "w", encoding="utf-8", newline="\n").write(ms2)
    ts = open(theme_path, encoding="utf-8").read()
    ta = ts.index('    "debris": {\n      "wide": [')
    tail = "\n  }\n}\n"
    assert ts.endswith(tail), "theme.json: cauda inesperada"
    # o bloco de debris é o último campo de fx: substitui até o fechamento do objeto
    end_obj = ts.rindex("\n    }\n  }\n}\n")
    ts2 = ts[:ta] + format_debris_json(meta) + ts[end_obj + 6:]
    json.loads(ts2)
    open(theme_path, "w", encoding="utf-8", newline="\n").write(ts2)
    # valida espelhamento
    ma = json.loads(ts2)
    assert json.dumps(ma["fx"]["debris"], sort_keys=True) == json.dumps(meta, sort_keys=True)
    return maps_path, theme_path


# ---------------------------------------------------------------------------
# Geração final dos assets
# ---------------------------------------------------------------------------
WIDE_BOARD = (693, 135, 1355, 729)
PORTRAIT_BOARD = (120, 520, 960, 1450)
WIDE_ANCHORS = [(1024, 99, 44), (1668, 246, 14), (1928, 416, 30)]
PORTRAIT_ANCHORS = [(540, 240, 60), (149, 1508, 17), (931, 1508, 17)]


def generate_wide():
    art = build_wide()
    img = finish_image(art, seed=3, bloom=0.20, vignette=0.18)
    save_preview(img, "final-wide-preview.jpg", scale=0.5)
    return save_jpg(img, ART_WIDE, quality=90, max_bytes=650 * 1024, min_q=70, subsampling=2)


def generate_portrait():
    art = build_portrait()
    img = finish_image(art, seed=5, bloom=0.20, vignette=0.16)
    save_preview(img, "final-portrait-preview.jpg", scale=0.45)
    return save_jpg(img, ART_PORTRAIT, quality=88, max_bytes=500 * 1024, min_q=68, subsampling=2)


def generate_lobby():
    art = build_lobby()
    img = finish_image(art, seed=7, bloom=0.24, vignette=0.20, vig_cx=0.62)
    save_preview(img, "final-lobby-preview.jpg", scale=0.55)
    return save_jpg(img, ART_LOBBY, quality=88, max_bytes=450 * 1024, min_q=66, subsampling=2)


def generate_thumb(cells=None):
    if cells is None:
        cells = build_debris_cells()
    th = make_thumb_image(cells, seed=51)
    save_preview(th, "final-thumb-preview.jpg")
    return save_jpg(th, ART_THUMB, quality=92, max_bytes=92 * 1024, min_q=78, subsampling=2)


def generate_debris(update=True):
    cells, packed, img = build_debris(atlas_path=ATLAS_PATH)
    meta = build_debris_meta(packed, cells)
    with open(META_PATH, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    if update:
        update_sources(meta)
    size = os.path.getsize(ATLAS_PATH)
    print("%-24s %dx%d  %6.1f KB (VP8L, %d sprites)" % (os.path.basename(ATLAS_PATH), img.size[0], img.size[1], size / 1024.0, len(cells)))
    return cells, packed, meta


def _fit(im, w=None, h=None):
    if w is not None:
        h = int(round(im.height * w / im.width))
        return im.resize((int(w), h), Image.LANCZOS)
    w = int(round(im.width * h / im.height))
    return im.resize((w, int(h)), Image.LANCZOS)


def _mock_layer(base_rgba, tuples, atlas, anchors, board=None):
    im = base_rgba.copy()
    for (name, cx, cy, w, h, sx, sy) in tuples:
        cell = atlas.crop((sx, sy, sx + w, sy + h))
        im.alpha_composite(cell, (int(round(cx - w / 2.0)), int(round(cy - h / 2.0))))
    ov = Image.new("RGBA", im.size, (0, 0, 0, 0))
    dr = ImageDraw.Draw(ov)
    if board:
        x0, y0, x1, y1 = board
        dr.rectangle([x0, y0, x1, y1], outline=(120, 255, 120, 150), width=2)
    for (ax, ay, r) in anchors:
        dr.ellipse([ax - r, ay - r, ax + r, ay + r], outline=(0, 255, 190, 230), width=2)
        dr.line([ax - r - 6, ay, ax + r + 6, ay], fill=(0, 255, 190, 230), width=1)
        dr.line([ax, ay - r - 6, ax, ay + r + 6], fill=(0, 255, 190, 230), width=1)
    im.alpha_composite(ov)
    return im


def make_previews():
    os.makedirs(TMP_DIR, exist_ok=True)
    meta = json.load(open(META_PATH, encoding="utf-8"))
    atlas = Image.open(ATLAS_PATH).convert("RGBA")
    wide = Image.open(ART_WIDE).convert("RGBA")
    port = Image.open(ART_PORTRAIT).convert("RGBA")
    lobby = Image.open(ART_LOBBY).convert("RGBA")
    thumb = Image.open(ART_THUMB).convert("RGBA")

    # arte pura
    save_preview(_fit(wide, w=1024), "preview-wide.jpg")
    save_preview(_fit(wide.crop((332, 0, 1716, 864)), w=1038), "preview-wide-cover1440.jpg")
    save_preview(_fit(port, w=486), "preview-portrait.jpg")
    save_preview(_fit(lobby, w=1056), "preview-lobby.jpg")
    save_preview(thumb, "preview-thumb.jpg")
    save_preview(thumb, "preview-thumb-3x.png", scale=3.0)

    # mocks com sprites + âncoras + retângulo do tabuleiro
    mw = _mock_layer(wide, meta["wide"], atlas, WIDE_ANCHORS, board=WIDE_BOARD)
    save_preview(_fit(mw, w=1536), "preview-mock-wide.jpg")
    mc = mw.crop((332, 0, 1716, 864))
    save_preview(_fit(mc, w=1038), "preview-mock-wide-cover.jpg")
    ms = _fit(wide.crop((256, 0, 1792, 864)), w=1280)  # 1920x1080 cover simplificado
    ms = Image.open(ART_WIDE).convert("RGBA")
    # cena 1920x1080: arte escalada 1.25, offset x=-320 (arte x 256..1792)
    scn = ms.crop((256, 0, 1792, 864)).resize((1920, 1080), Image.LANCZOS)
    for (name, cx, cy, w, h, sx, sy) in meta["wide"]:
        cell = atlas.crop((sx, sy, sx + w, sy + h))
        cw, ch = int(round(w * 1.25)), int(round(h * 1.25))
        cell = cell.resize((cw, ch), Image.LANCZOS)
        px = int(round((cx - 256 - w / 2.0) * 1.25))
        py = int(round((cy - h / 2.0) * 1.25))
        scn.alpha_composite(cell, (px, py))
    save_preview(_fit(scn.convert("RGB"), w=1280), "preview-mock-wide-screen.jpg")
    mp = _mock_layer(port, meta["portrait"], atlas, PORTRAIT_ANCHORS, board=PORTRAIT_BOARD)
    save_preview(_fit(mp, w=486), "preview-mock-portrait.jpg")
    ps = _fit(mp.crop((96, 0, 984, 1920)), w=390)
    save_preview(ps, "preview-mock-portrait-390.jpg")

    # atlas 3x com rótulos
    bg = Image.new("RGBA", (512, 248), (13, 17, 40, 255))
    bg.alpha_composite(atlas)
    big = bg.convert("RGB").resize((1536, 744), Image.NEAREST)
    dr = ImageDraw.Draw(big)
    try:
        font = ImageFont.load_default(size=15)
    except Exception:
        font = None
    for grp in ("wide", "portrait"):
        for (name, cx, cy, w, h, sx, sy) in meta[grp]:
            dr.rectangle([sx * 3 - 1, sy * 3 - 1, (sx + w) * 3, (sy + h) * 3], outline=(60, 86, 130), width=1)
            dr.text((sx * 3 + 3, sy * 3 + 2), name, fill=(130, 255, 170), font=font,
                    stroke_width=2, stroke_fill=(6, 10, 26))
    big.save(os.path.join(TMP_DIR, "preview-atlas-3x.png"))
    print("preview ok")


def main():
    os.makedirs(TMP_DIR, exist_ok=True)
    args = sys.argv[1:] or ['all']
    cmd = args[0]
    t0 = time.time()
    if cmd == 'all':
        cells, packed, meta = generate_debris(update=True)
        generate_wide()
        generate_portrait()
        generate_lobby()
        generate_thumb(cells)
        make_previews()
        print('all ok %.1fs' % (time.time() - t0))
        return
    if cmd == 'wide':
        generate_wide()
    elif cmd == 'portrait':
        generate_portrait()
    elif cmd == 'lobby':
        generate_lobby()
    elif cmd == 'thumb':
        generate_thumb()
    elif cmd == 'debris':
        generate_debris(update=True)
    elif cmd == 'preview':
        make_previews()
    else:
        print('uso: python scripts/gen-arena-voltaica-art.py all|wide|portrait|lobby|thumb|debris|preview')
        sys.exit(2)
    print('%s ok %.1fs' % (cmd, time.time() - t0))


if __name__ == '__main__':
    main()
