# -*- coding: utf-8 -*-
"""
Gera os sprites de FX dedicados dos mapas (WebP com alfa, sRGB).

Uso: py scripts/gen-fx-sprites.py

Saida:
  public/assets/maps/arena-voltaica/fx/gem-idle-sheet.webp       3072x256 (12 x 256)
  public/assets/maps/arena-voltaica/fx/gem-charge-sheet.webp     4096x256 (16 x 256)
  public/assets/maps/arena-voltaica/fx/gem-discharge-sheet.webp  3072x256 (12 x 256)
  (os sprites do Raio da Arena Voltaica ficam em scripts/gen-bolt-fx.py, v1.8.0)
  public/assets/maps/campos-gramados/fx/butterfly-sheet.webp  384x64 (6 x 64)
  public/assets/maps/campos-gramados/fx/pollen-sprite.webp    16x16
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AV = os.path.join(ROOT, 'public', 'assets', 'maps', 'arena-voltaica', 'fx')
CG = os.path.join(ROOT, 'public', 'assets', 'maps', 'campos-gramados', 'fx')
os.makedirs(AV, exist_ok=True)
os.makedirs(CG, exist_ok=True)
os.makedirs(os.path.join(os.environ.get('TEMP', '.'), 'opencode', 'campo-preview'), exist_ok=True)
PREV = os.path.join(os.environ.get('TEMP', '.'), 'opencode', 'campo-preview')

INK = (30, 16, 34, 255)
AMBER = (255, 178, 62)
AMBER_L = (255, 224, 140)
AMBER_HI = (255, 247, 214)
AMBER_D = (232, 132, 40)
AMBER_DD = (176, 86, 28)
LILAC = (167, 123, 255)
LILAC_L = (214, 178, 255)
LILAC_D = (110, 70, 190)
PURPLE = (72, 40, 128)


def rgba(c, a=255):
    return (int(c[0]), int(c[1]), int(c[2]), int(a))


def mix(c1, c2, t):
    return tuple(int(round(c1[i] + (c2[i] - c1[i]) * t)) for i in range(3))


def ss(img):
    """Suaviza um RGBA preservando o alfa."""
    return img.convert('RGBa').resize(img.size, Image.LANCZOS).convert('RGBA')


class Frame:
    """Quadro RGBA em supersampling (unidades 0..size) com brilho aditivo."""

    def __init__(self, w, h, s=4):
        self.w, self.h, self.s = w, h, s
        self.px = np.zeros((h * s, w * s, 4), dtype=np.float32)  # RGBA reto 0..255

    def _composite(self, layer):
        """layer: RGBA PIL (mesmo tamanho)."""
        a = np.asarray(layer, dtype=np.float32) / 255.0
        src_a = a[:, :, 3:4]
        dst_a = self.px[:, :, 3:4] / 255.0
        out_a = src_a + dst_a * (1 - src_a)
        out_rgb = (a[:, :, :3] * src_a + (self.px[:, :, :3] / 255.0) * dst_a * (1 - src_a)) / np.maximum(out_a, 1e-6)
        self.px[:, :, :3] = out_rgb * 255.0
        self.px[:, :, 3:4] = out_a * 255.0

    def layer(self):
        return Image.new('RGBA', (self.w * self.s, self.h * self.s), (0, 0, 0, 0))

    def add(self, layer):
        self._composite(layer)

    def glow(self, cx, cy, r, color, peak, power=2.2):
        """Brilho radial aditivo (em unidades do quadro)."""
        s = self.s
        H, W = self.h * s, self.w * s
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        d = np.sqrt((xx - cx * s) ** 2 + (yy - cy * s) ** 2) / (r * s)
        f = np.clip(1.0 - d, 0.0, 1.0) ** power * peak
        dst_a = self.px[:, :, 3] / 255.0
        col = np.array(color, dtype=np.float32)
        out_a = np.clip(f + dst_a * (1 - f), 0, 1)
        rgb = (col[None, None, :] * f[:, :, None] + self.px[:, :, :3] * (dst_a * (1 - f))[:, :, None]) / np.maximum(out_a, 1e-6)[:, :, None]
        self.px[:, :, :3] = np.clip(rgb, 0, 255)
        self.px[:, :, 3] = out_a * 255.0

    def wash(self, rgb_color, amount):
        """Clareia o que ja foi desenhado (mantem o alfa)."""
        mask = self.px[:, :, 3] > 0
        for ch in range(3):
            self.px[:, :, ch] = np.where(mask, self.px[:, :, ch] + (rgb_color[ch] - self.px[:, :, ch]) * amount, self.px[:, :, ch])

    def image(self):
        img = Image.fromarray(np.clip(self.px, 0, 255).astype(np.uint8), 'RGBA')
        return ss(img.resize((self.w, self.h), Image.LANCZOS))


def rot_pts(cx, cy, pts, rot=0.0, scale=1.0, dx=0.0, dy=0.0):
    c, s = math.cos(rot) * scale, math.sin(rot) * scale
    return [(cx + dx + x * c - y * s, cy + dy + x * s + y * c) for x, y in pts]


# ---------------------------------------------------------------------------
# GEMA (256x256 por quadro): ociosa (12), carga (16) e descarga (12)
# ---------------------------------------------------------------------------
GEM_N = 256
GEM_SS = 3
GEM_CENTER = GEM_N / 2.0
GEM_INK = (38, 20, 34)
# silhueta hexagonal facetada (unidades de projeto; 124 px de altura em 192)
GEM_A = (0, -62)
GEM_B = (-36, -28)
GEM_C = (-43, 4)
GEM_D = (-25, 35)
GEM_E = (0, 62)
GEM_F = (25, 35)
GEM_G = (43, 4)
GEM_H = (36, -28)
GEM_P = (0, -28)
GEM_Q = (-13, -5)
GEM_R = (-8, 21)
GEM_S = (0, 29)
GEM_T = (8, 21)
GEM_U = (13, -5)
GEM_SIL = [GEM_A, GEM_H, GEM_G, GEM_F, GEM_E, GEM_D, GEM_C, GEM_B]
GEM_CORE = [GEM_P, GEM_U, GEM_T, GEM_S, GEM_R, GEM_Q]


def gem_rgba(c, a=255):
    return (int(max(0, min(255, c[0]))), int(max(0, min(255, c[1]))), int(max(0, min(255, c[2]))), int(a))


def gem_mix(c1, c2, t):
    return tuple(c1[i] + (c2[i] - c1[i]) * t for i in range(len(c1)))


def make_gem(scale=1.0, rot=0.0, dy=0.0, dx=0.0, wash=0.0, core=0.0, seal=0.0):
    """Gema âmbar facetada (silhueta + facetas + núcleo luminoso + faíscas)."""
    N, SS, C0 = GEM_N, GEM_SS, GEM_CENTER
    W = N * SS
    K = N / 192.0
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    cx = C0 * SS
    cy = (C0 + dy * K) * SS
    cr = math.cos(rot) * scale * SS
    sr = math.sin(rot) * scale * SS

    def tp(p):
        x, y = p
        return (cx + x * cr - y * sr + dx * SS, cy + x * sr + y * cr)

    def poly(d, pts, col):
        d.polygon([tp(p) for p in pts], fill=gem_rgba(col))

    d = ImageDraw.Draw(img)
    poly(d, [(x * 1.105, y * 1.105) for x, y in GEM_SIL], GEM_INK)
    cols = {
        'cl': (255, 204, 96), 'cr': (255, 226, 134), 'ul': (255, 185, 70), 'ur': (255, 206, 100),
        'ls': (241, 147, 46), 'rs': (225, 127, 39), 'll': (207, 100, 35), 'lr': (176, 78, 32),
    }
    poly(d, [GEM_A, GEM_B, GEM_Q, GEM_P], cols['cl'])
    poly(d, [GEM_A, GEM_B, GEM_Q], (255, 224, 138))
    poly(d, [GEM_A, GEM_H, GEM_U, GEM_P], cols['cr'])
    poly(d, [GEM_A, GEM_H, GEM_P], (255, 243, 184))
    poly(d, [GEM_B, GEM_C, GEM_Q], cols['ul'])
    poly(d, [GEM_C, GEM_D, GEM_R, GEM_Q], cols['ls'])
    poly(d, [GEM_C, GEM_D, GEM_Q], (252, 165, 56))
    poly(d, [GEM_D, GEM_E, GEM_S, GEM_R], cols['ll'])
    poly(d, [GEM_E, GEM_F, GEM_T, GEM_S], cols['lr'])
    poly(d, [GEM_F, GEM_G, GEM_U, GEM_T], cols['rs'])
    poly(d, [GEM_F, GEM_G, GEM_T], (236, 139, 46))
    poly(d, [GEM_G, GEM_H, GEM_P, GEM_U], cols['ur'])
    # chanfros internos e núcleo luminoso
    poly(d, [GEM_Q, GEM_U, GEM_P], (255, 233, 150))
    poly(d, [GEM_U, GEM_T, GEM_R, GEM_Q], (255, 216, 120))
    poly(d, [GEM_T, GEM_S, GEM_R], (255, 195, 86))
    for f, col in zip([1.0, 0.78, 0.54, 0.30], [(255, 214, 106), (255, 231, 150), (255, 244, 198), (255, 250, 230)]):
        poly(d, [(x * f, y * f) for x, y in GEM_CORE], col)
    # reflexos nas facetas
    poly(d, [gem_mix(GEM_A, GEM_H, 0.25), gem_mix(GEM_A, GEM_H, 0.62), gem_mix(GEM_P, GEM_U, 0.7), gem_mix(GEM_A, GEM_P, 0.55)], (255, 247, 214))
    poly(d, [gem_mix(GEM_A, GEM_B, 0.18), gem_mix(GEM_A, GEM_B, 0.42), gem_mix(GEM_Q, GEM_P, 0.45), gem_mix(GEM_A, GEM_P, 0.62)], (255, 236, 170))

    def ln(p1, p2, col, w):
        d.line([tp(p1), tp(p2)], fill=gem_rgba(col), width=max(1, int(round(w * scale * K * SS))))

    for p1, p2 in [(GEM_A, GEM_P), (GEM_A, GEM_Q), (GEM_B, GEM_Q), (GEM_C, GEM_Q), (GEM_Q, GEM_R), (GEM_C, GEM_R),
                   (GEM_D, GEM_R), (GEM_R, GEM_S), (GEM_S, GEM_T), (GEM_T, GEM_U), (GEM_U, GEM_G), (GEM_H, GEM_P),
                   (GEM_H, GEM_U), (GEM_P, GEM_U), (GEM_P, GEM_R)]:
        ln(p1, p2, (255, 247, 214, 120), 1.2)
    ln(GEM_P, GEM_S, (255, 244, 196, 110), 1.1)
    ln(GEM_Q, GEM_T, (172, 86, 28, 90), 1.0)
    ln(GEM_R, GEM_U, (172, 86, 28, 80), 1.0)
    # brilho do núcleo (recortado pela silhueta interna)
    cg = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    dg = ImageDraw.Draw(cg)
    cxx, cyy = tp((0, -2))
    rr = (30 + 10 * core) * K * scale * SS
    dg.ellipse((cxx - rr, cyy - rr * 1.08, cxx + rr, cyy + rr * 1.08), fill=(255, 250, 225, int(150 + 80 * core)))
    cg = cg.filter(ImageFilter.GaussianBlur(10 * K * SS))
    mask = Image.new('L', (W, W), 0)
    ImageDraw.Draw(mask).polygon([tp((x * 0.86, y * 0.9)) for x, y in GEM_SIL], fill=255)
    gem = Image.alpha_composite(img, Image.composite(cg, Image.new('RGBA', (W, W), (0, 0, 0, 0)), mask))
    # contorno e bordas iluminadas
    d = ImageDraw.Draw(gem)
    silp = [tp(p) for p in GEM_SIL]
    d.line(silp + [silp[0]], fill=gem_rgba(GEM_INK), width=max(2, int(round(5.2 * scale * K * SS))), joint='curve')
    d.line([tp(gem_mix(GEM_A, GEM_B, 0.14)), tp(gem_mix(GEM_B, GEM_C, 0.18)), tp(gem_mix(GEM_C, GEM_D, 0.2))],
           fill=(255, 245, 200, 145), width=max(1, int(round(1.5 * scale * K * SS))), joint='curve')
    d.line([tp(gem_mix(GEM_A, GEM_H, 0.12)), tp(gem_mix(GEM_H, GEM_G, 0.2))],
           fill=(255, 250, 224, 190), width=max(1, int(round(2.0 * scale * K * SS))), joint='curve')

    def spark(x, y, r, a=230):
        px, py = tp((x, y))
        r = r * K * scale * SS
        d.polygon([(px, py - r), (px + r * 0.27, py), (px, py + r), (px - r * 0.27, py)], fill=(255, 252, 238, int(a)))
        d.polygon([(px, py - r * 0.55), (px + r, py), (px, py + r * 0.55), (px - r, py)], fill=(255, 252, 238, int(a * 0.8)))

    spark(20, -32, 6.5 + 2 * seal, 225)
    spark(-27, -8, 4.3 + 1.5 * core, 205)
    gem = gem.convert('RGBa').resize((N, N), Image.LANCZOS).convert('RGBA')
    if wash > 0:
        arr = np.asarray(gem, dtype=np.float32).copy()
        tgt = np.array([255, 248, 224], np.float32)
        m = arr[:, :, 3] > 0
        arr[:, :, :3] = np.where(m[:, :, None], arr[:, :, :3] + (tgt - arr[:, :, :3]) * wash, arr[:, :, :3])
        gem = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGBA')
    return gem


def make_gem_frame(scale, rot, dy, wash, core, halo_r, halo_a, white=0.0, seal=0.0):
    """Quadro da gema: halo radial (âmbar → lilás → branco na descarga) + gema."""
    N = GEM_N
    G = N * 2
    K = N / 192.0
    yy, xx = np.mgrid[0:G, 0:G].astype(np.float32)
    cx = cy = N
    d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / (halo_r * K * 2.0)
    f = np.clip(1 - d, 0, 1) ** 2.2 * halo_a
    inner = np.array([255, 190, 90], np.float32)
    outer = np.array([170, 130, 255], np.float32)
    wh = np.array([255, 252, 244], np.float32)
    tt = np.clip(d * 1.35, 0, 1)[:, :, None]
    col = inner[None, None, :] * (1 - tt) + outer[None, None, :] * tt
    if white > 0:
        col = col * (1 - white) + wh[None, None, :] * white
    glow = np.zeros((G, G, 4), np.float32)
    glow[:, :, :3] = col
    glow[:, :, 3] = np.clip(f * 0.82, 0, 0.95) * 255
    gl = Image.fromarray(glow.astype(np.uint8), 'RGBA')
    # miolo branco-quente ao redor da gema (carga forte / descarga)
    if white > 0 or core > 0.3:
        cg = Image.new('RGBA', (G, G), (0, 0, 0, 0))
        dg = ImageDraw.Draw(cg)
        rr = (30 + 12 * core + 18 * white) * K * 2
        dg.ellipse((cx - rr, cy - rr * 1.08, cx + rr, cy + rr * 1.08), fill=(255, 250, 232, int(70 + 120 * white + 40 * core)))
        cg = cg.filter(ImageFilter.GaussianBlur(13 * K * 2))
        gl = Image.alpha_composite(gl, cg)
    frame = gl.resize((N, N), Image.LANCZOS)
    frame.alpha_composite(make_gem(scale, rot, dy, wash=wash, core=core, seal=seal))
    return frame


def gem_idle_frame(k, total=12):
    ph = 2 * math.pi * k / total
    pulse = 0.5 + 0.5 * math.sin(ph)
    dy = -2.8 * math.sin(ph)
    scale = 1.0 + 0.018 * math.sin(ph + 0.7)
    rot = 0.02 * math.sin(ph + 0.4)
    return make_gem_frame(scale, rot, dy, wash=0.015 + 0.022 * pulse, core=0.35 + 0.25 * pulse,
                          halo_r=62 + 4 * pulse, halo_a=0.45 + 0.07 * pulse, seal=0.30 + 0.30 * pulse)


def gem_charge_frame(k, total=16):
    p = k / (total - 1)
    e = p ** 1.25
    dy = -2.4 * math.sin(p * math.pi * 1.5) + 0.7 * math.sin(p * 30) * (0.2 + 0.8 * p)
    scale = 1.0 + 0.085 * e + 0.006 * math.sin(p * 40) * e
    rot = 0.022 * math.sin(p * 18) * e
    wash = 0.02 + 0.54 * e
    core = 0.40 + 0.60 * e
    return make_gem_frame(scale, rot, dy, wash=wash, core=core, halo_r=62 + 24 * e, halo_a=0.45 + 0.40 * e,
                          white=0.07 * e + 0.20 * e * e, seal=0.35 + 0.65 * e)


def gem_discharge_frame(k, total=12):
    """Impacto: clarão branco forte nos primeiros quadros, decaindo até
    terminar visualmente igual ao primeiro quadro ocioso (retorno suave)."""
    p = k / (total - 1)
    flash = math.exp(-p * 5.6)
    end = 1 - flash
    scale = 1.0 + 0.10 * flash + 0.004 * end
    dy = -3.2 * flash
    wash = 0.03 + 0.60 * (flash ** 1.2)
    core = 0.475 + 0.525 * flash
    return make_gem_frame(scale, 0.03 * math.sin(p * 22) * flash, dy, wash=wash, core=core,
                          halo_r=62 + 34 * flash, halo_a=0.455 + 0.50 * flash,
                          white=min(1.0, 0.95 * (flash ** 1.1)), seal=0.3 + 0.7 * flash)


def sheet(frames):
    w, h = frames[0].size
    out = Image.new('RGBA', (w * len(frames), h), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        out.alpha_composite(f, (i * w, 0))
    return out


# ---------------------------------------------------------------------------
# BORBOLETA (6 x 64x64) e POLEN (16x16)
# ---------------------------------------------------------------------------
def build_butterfly_frame(spread, phase):
    fr = Frame(64, 64, 6)
    s = fr.s
    cx, cy = 32.0, 31.0
    L = fr.layer()
    d = ImageDraw.Draw(L)
    body_col = (56, 34, 22)
    wing_top = (255, 196, 77)
    wing_low = (255, 156, 60)
    wing_edge = (255, 232, 150)
    ink = (44, 26, 18)

    def wing(sign, upper, pts_local, col, outline=True):
        pts = [((cx + sign * x * spread) * s, (cy + y) * s) for x, y in pts_local]
        d.polygon(pts, fill=rgba(col))
        if outline:
            d.line(pts + [pts[0]], fill=rgba(ink), width=max(2, int(round(2.2 * s))), joint='curve')
        return pts

    sp = max(0.16, spread)
    # asas inferiores
    low = [(2, 3), (17, 4), (23, 11), (20, 20), (10, 21), (3, 13)]
    # asas superiores
    up = [(1, -3), (9, -22), (21, -24), (27, -14), (23, -3), (10, 2)]
    for sign in (-1, 1):
        p_lo = wing(sign, False, low, wing_low)
        p_up = wing(sign, True, up, wing_top)
        # manchas claras
        for (mx, my, rx, ry, col, al) in [(16, -15, 4.6, 4.2, (255, 248, 214), 240), (10, 10, 3.2, 3.0, (255, 240, 196), 230),
                                           (23, 12, 2.4, 2.2, (255, 240, 196), 210)]:
            ex = (cx + sign * mx * spread) * s
            ey = (cy + my) * s
            d.ellipse((ex - rx * s, ey - ry * s, ex + rx * s, ey + ry * s), fill=rgba(col, al))
        # borda clara na ponta da asa superior
        tip = [((cx + sign * x * spread) * s, (cy + y) * s) for x, y in [(19, -22), (24, -20), (26.5, -14)]]
        d.line(tip, fill=rgba(wing_edge, 230), width=max(2, int(round(1.4 * s))), joint='curve')
        # veios
        v = [((cx + sign * x * spread) * s, (cy + y) * s) for x, y in [(8, -4), (18, -13)]]
        d.line(v, fill=rgba((176, 96, 30), 170), width=max(1, int(round(1.0 * s))))
        v2 = [((cx + sign * x * spread) * s, (cy + y) * s) for x, y in [(6, 6), (16, 12)]]
        d.line(v2, fill=rgba((176, 96, 30), 150), width=max(1, int(round(1.0 * s))))
    # corpo
    d.ellipse(((cx - 2.6) * s, (cy - 7) * s, (cx + 2.6) * s, (cy + 17) * s), fill=rgba(ink))
    d.ellipse(((cx - 1.5) * s, (cy - 5) * s, (cx + 0.4) * s, (cy + 13) * s), fill=rgba((112, 72, 42)))
    d.ellipse(((cx - 3.4) * s, (cy - 12.5) * s, (cx + 3.4) * s, (cy - 5.5) * s), fill=rgba(ink))
    # antenas (leve balanco pela fase)
    wob = 1.4 * math.sin(phase)
    for sign in (-1, 1):
        pts = [((cx + sign * 1.2) * s, (cy - 11) * s), ((cx + sign * (6 + wob)) * s, (cy - 18) * s), ((cx + sign * (10 + wob * 1.4)) * s, (cy - 20) * s)]
        d.line(pts, fill=rgba(ink), width=max(2, int(round(1.4 * s))), joint='curve')
        d.ellipse(((cx + sign * (10 + wob * 1.4) - 1.5) * s, (cy - 21.5) * s, (cx + sign * (10 + wob * 1.4) + 1.5) * s, (cy - 18.5) * s), fill=rgba(ink))
    fr.add(L)
    fr.glow(32, 26, 22, (255, 224, 140), 0.16, 2.4)
    return fr.image()


def build_pollen():
    fr = Frame(16, 16, 6)
    fr.glow(8, 8, 8, (255, 240, 176), 0.95, 1.8)
    fr.glow(8, 8, 4.4, (255, 252, 226), 1.0, 1.8)
    return fr.image()


def save_webp(img, path, lossless=True):
    img.save(path, 'WEBP', lossless=lossless, quality=92, method=6)
    print('%-52s %4dx%-4d %6.1f KB' % (os.path.basename(path), img.size[0], img.size[1], os.path.getsize(path) / 1024.0))


def main():
    idle = [gem_idle_frame(k) for k in range(12)]
    save_webp(sheet(idle), os.path.join(AV, 'gem-idle-sheet.webp'), lossless=False)
    charge = [gem_charge_frame(k) for k in range(16)]
    save_webp(sheet(charge), os.path.join(AV, 'gem-charge-sheet.webp'), lossless=False)
    discharge = [gem_discharge_frame(k) for k in range(12)]
    save_webp(sheet(discharge), os.path.join(AV, 'gem-discharge-sheet.webp'), lossless=False)
    spreads = [1.0, 0.78, 0.48, 0.22, 0.48, 0.78]
    bf = [build_butterfly_frame(sp, i * 0.9) for i, sp in enumerate(spreads)]
    save_webp(sheet(bf), os.path.join(CG, 'butterfly-sheet.webp'))
    save_webp(build_pollen(), os.path.join(CG, 'pollen-sprite.webp'))

    # previa em fundo escuro para inspecao (gema: idle, carga, descarga)
    prev = Image.new('RGBA', (GEM_N * 8, GEM_N * 2), (14, 18, 38, 255))
    for i, f in enumerate(idle[:8]):
        prev.alpha_composite(f, (i * GEM_N, 0))
    row = [charge[0], charge[5], charge[10], charge[15], discharge[0], discharge[1], discharge[3], discharge[8]]
    for i, f in enumerate(row):
        prev.alpha_composite(f, (i * GEM_N, GEM_N))
    prev.convert('RGB').save(os.path.join(PREV, 'fx-sprites-gems.jpg'), quality=90)

    prev2 = Image.new('RGBA', (1024, 720), (14, 18, 38, 255))
    prev2.alpha_composite(sheet(bf).resize((384, 64)), (0, 0))
    prev2.alpha_composite(build_pollen().resize((64, 64)), (480, 80))
    prev2.convert('RGB').save(os.path.join(PREV, 'fx-sprites.jpg'), quality=90)


if __name__ == '__main__':
    main()
