# -*- coding: utf-8 -*-
"""
Arte propria do mapa Laboratorio Abandonado (4 JPGs) -- 100% procedural,
deterministica, sem dependencia externa alem de PIL + numpy.

Saida em public/assets/maps/laboratorio-abandonado/:
    thumb.jpg           640x360   (16:9, recorte 16:9 da arte ultrawide)
    lobby-bg.jpg        1920x1080 (fachada externa do laboratorio na geleira)
    match-ultrawide.jpg 2048x864  (21:9, corte transversal do laboratorio)
    match-portrait.jpg  1080x1920 (9:16, versao vertical para celular)

Estilo: corte transversal (planta baixa ilustrada) de um laboratorio
cientifico abandonado dentro de uma geleira. Salao principal 15x13 no centro
(a arte da arena cobre o tabuleiro 720x624), ala leste a direita com
Criogenia (04) em cima, Corredor de Acesso (02, 12 m) no meio e Robotica (05)
embaixo; entrada com porta unica na fachada leste (direita) -- unica fonte de
luz externa, com feixes entrando pelo corredor.

Geometria (px da arte) usada tambem pelo cliente (shared/maps.js -> fx.lab):
    wide    porta (1728, 458)  corredor y 372..540  criogenia x 1445..1700
    portrait porta (1012, 1435)
Uso:
    python scripts/gen-laboratorio-abandonado-art.py [all|wide|portrait|thumb|lobby]
"""
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'assets', 'maps', 'laboratorio-abandonado')
PREV = os.path.join(os.environ.get('TEMP', 'C:/Users/Usuario/AppData/Local/Temp'), 'opencode', 'lab-preview')
os.makedirs(OUT, exist_ok=True)
os.makedirs(PREV, exist_ok=True)

# ---------------------------------------------------------------- paleta
ICE_DEEP = (5, 14, 25)
ICE_MID = (12, 40, 60)
ICE_LIGHT = (36, 96, 124)
ICE_HI = (150, 224, 240)
SNOW = (224, 242, 250)
STEEL_0 = (7, 12, 19)
STEEL_1 = (16, 25, 36)
STEEL_2 = (30, 44, 59)
STEEL_3 = (66, 86, 104)
STEEL_4 = (148, 168, 186)
STEEL_HI = (214, 230, 242)
CYAN = (88, 224, 255)
CYAN_HI = (196, 246, 255)
TEAL = (36, 132, 150)
AMBER = (255, 178, 62)
AMBER_HI = (255, 226, 160)
ORANGE = (255, 128, 52)
RED = (255, 84, 84)
GREEN = (86, 240, 150)
BLUE = (86, 168, 255)

FONT_DISPLAY = 'C:/Windows/Fonts/bahnschrift.ttf'
FONT_BOLD = 'C:/Windows/Fonts/segoeuib.ttf'
FONT_MONO = 'C:/Windows/Fonts/consolab.ttf'


def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x


def mixc(a, b, t):
    t = clamp(t)
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def shade(c, k):
    return tuple(int(clamp(v * k, 0, 255)) for v in c[:3])


def rgba(c, a):
    return (int(c[0]), int(c[1]), int(c[2]), int(clamp(a, 0, 1) * 255))


def smooth(e0, e1, x):
    t = clamp((x - e0) / (e1 - e0 if e1 != e0 else 1e-9))
    return t * t * (3 - 2 * t)


def font(path, size):
    try:
        return ImageFont.truetype(path, int(size))
    except Exception:
        return ImageFont.load_default()


def text(d, xy, s, f, fill, anchor='la', spacing=2):
    # letter-spacing manual para fonte de rotulo
    if spacing <= 0:
        d.text(xy, s, font=f, fill=fill, anchor=anchor)
        return
    x, y = xy
    if anchor[0] == 'm':
        total = sum(d.textlength(ch, font=f) + spacing for ch in s) - spacing
        x -= total / 2
    elif anchor[0] == 'r':
        total = sum(d.textlength(ch, font=f) + spacing for ch in s) - spacing
        x -= total
    for ch in s:
        d.text((x, y), ch, font=f, fill=fill, anchor='l' + anchor[1])
        x += d.textlength(ch, font=f) + spacing


def vgrad(w, h, stops):
    """Gradiente vertical (numpy) a partir de [(pos, (r,g,b)), ...]."""
    ys = np.linspace(0, 1, h)[:, None]
    pos = np.array([s[0] for s in stops], dtype=np.float32)
    cols = np.array([s[1] for s in stops], dtype=np.float32)
    out = np.zeros((h, 3), dtype=np.float32)
    for ch in range(3):
        out[:, ch] = np.interp(ys[:, 0], pos, cols[:, ch])
    img = np.repeat(out[:, None, :], w, axis=1)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), 'RGB')


def fbm_np(w, h, seed, base=6, octaves=5, persistence=0.55):
    """Ruido fractal barato: octaves de ruido aleatorio em baixa resolucao
    ampliados com bicubic, normalizado em 0..1."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), dtype=np.float32)
    amp = 1.0
    norm = 0.0
    for o in range(octaves):
        gw = max(2, int(base * (2 ** o)))
        gh = max(2, int(base * (2 ** o) * h / max(1, w)))
        g = rng.random((gh, gw), dtype=np.float32)
        layer = np.asarray(Image.fromarray((g * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC), dtype=np.float32) / 255.0
        acc += layer * amp
        norm += amp
        amp *= persistence
    acc /= max(norm, 1e-6)
    acc = (acc - acc.min()) / max(1e-6, (acc.max() - acc.min()))
    return acc


def add_noise_layer(img, seed, strength=0.10, base=8, octaves=5, tint=(120, 190, 225)):
    """Mistura ruido tipo nebulosa/geada sobre a imagem RGB."""
    w, h = img.size
    n = fbm_np(w, h, seed, base=base, octaves=octaves)
    arr = np.asarray(img, dtype=np.float32).copy()
    t = np.array(tint, dtype=np.float32)
    mask = (n - 0.5) * 2.0 * strength
    pos = np.clip(mask, 0, 1)[..., None]
    neg = np.clip(-mask, 0, 1)[..., None]
    arr = arr * (1 - pos * 0.8) + t * (pos * 0.8)
    arr = arr * (1 - neg * 0.55)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')


def glow_layer(size, cx, cy, r, color, strength=1.0, power=2.0):
    """Camada RGBA aditiva (para compor com screen/lighter) de um brilho radial."""
    w, h = size
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.sqrt((xs - cx) ** 2 + (ys - cy) ** 2) / max(1.0, r)
    a = np.clip(1 - d, 0, 1) ** power * strength
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    arr[..., 0] = color[0]
    arr[..., 1] = color[1]
    arr[..., 2] = color[2]
    arr[..., 3] = np.clip(a * 255, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, 'RGBA')


def comp_add(base, layer, opacity=1.0):
    """Composicao aditiva suave (base RGB + camada RGBA colorida)."""
    if layer is None:
        return base
    if opacity < 1.0:
        a = layer.getchannel('A').point(lambda v: int(v * opacity))
        layer = layer.copy()
        layer.putalpha(a)
    return ImageChops.screen(base, Image.alpha_composite(Image.new('RGBA', base.size, (0, 0, 0, 0)), layer).convert('RGB'))


def comp_glow(base, cx, cy, r, color, strength=1.0, power=2.0):
    w, h = base.size
    x0 = max(0, int(cx - r)); x1 = min(w, int(cx + r))
    y0 = max(0, int(cy - r)); y1 = min(h, int(cy + r))
    if x1 <= x0 or y1 <= y0:
        return base
    g = glow_layer((x1 - x0, y1 - y0), cx - x0, cy - y0, r, color, strength, power)
    reg = base.crop((x0, y0, x1, y1)).convert('RGBA')
    reg = Image.alpha_composite(reg, g)
    base.paste(reg.convert('RGB'), (x0, y0))
    return base


def overlay_rgba(base, layer, blur=0, opacity=1.0):
    if layer is None:
        return base
    if opacity < 1.0:
        layer = layer.copy()
        layer.putalpha(layer.getchannel('A').point(lambda v: int(v * opacity)))
    if blur > 0:
        layer = layer.filter(ImageFilter.GaussianBlur(blur))
    out = Image.alpha_composite(base.convert('RGBA'), layer)
    return out.convert('RGB')


def comp_screen(base, layer):
    """Screen de uma camada RGBA sobre base RGB, respeitando o alfa (pre-
    multiplica a cor pela cobertura; sem isso o RGB transparente vazaria)."""
    arr = np.asarray(layer.convert('RGBA'), dtype=np.float32)
    a = arr[..., 3:4] / 255.0
    add = Image.fromarray(np.clip(arr[..., :3] * a, 0, 255).astype(np.uint8), 'RGB')
    return ImageChops.screen(base, add)


def round_rect(d, box, r, fill=None, outline=None, width=1):
    d.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=width)


def diamond(d, cx, cy, r, fill, outline=None, width=1):
    pts = [(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)]
    d.polygon(pts, fill=fill)
    if outline:
        d.line(pts + [pts[0]], fill=outline, width=width, joint='curve')


def hazard_strip(d, x0, y0, x1, y1, step=14, c1=(255, 178, 62), c2=(18, 24, 32), horiz=None):
    """Faixa de perigo listrada (recortada no retangulo dado)."""
    if horiz is None:
        horiz = (x1 - x0) >= (y1 - y0)
    # desenha em camada propria e recorta
    w, h = max(1, x1 - x0), max(1, y1 - y0)
    tmp = Image.new('RGB', (w, h), c2)
    td = ImageDraw.Draw(tmp)
    span = w + h
    for k in range(-h - step, span + step, step * 2):
        if horiz:
            td.polygon([(k, h), (k + step, h), (k + step + h, 0), (k + h, 0)], fill=c1)
        else:
            td.polygon([(0, k), (0, k + step), (w, k + step + w), (w, k + w)], fill=c1)
    return tmp


def paste_hazard(base, x0, y0, x1, y1, step=14, c1=(255, 178, 62), c2=(18, 24, 32), horiz=None):
    tmp = hazard_strip(None, 0, 0, max(1, x1 - x0), max(1, y1 - y0), step, c1, c2, horiz)
    base.paste(tmp, (x0, y0))


def ice_cracks(d, x0, y0, x1, y1, seed, n=10, color=(170, 224, 240), alpha=90, width=2):
    rng = random.Random(seed)
    for _ in range(n):
        x = rng.uniform(x0, x1); y = rng.uniform(y0, y1)
        ang = rng.uniform(-1.4, 1.4) + (math.pi / 2 if rng.random() < 0.35 else 0)
        pts = [(x, y)]
        for _s in range(rng.randint(3, 7)):
            ang += rng.uniform(-0.55, 0.55)
            ln = rng.uniform(14, 48)
            x += math.cos(ang) * ln; y += math.sin(ang) * ln
            pts.append((x, y))
            if rng.random() < 0.3:
                bx, by = x, y
                ba = ang + rng.choice([-1, 1]) * rng.uniform(0.6, 1.1)
                d.line([(bx, by), (bx + math.cos(ba) * ln * 0.6, by + math.sin(ba) * ln * 0.6)], fill=rgba(color, alpha * 0.55 / 255), width=max(1, width - 1))
        d.line(pts, fill=rgba(color, alpha / 255), width=width, joint='curve')


def snow_flakes(layer_draw, x0, y0, x1, y1, seed, n=160, rmax=2.2, alpha=150):
    rng = random.Random(seed)
    for _ in range(n):
        x = rng.uniform(x0, x1); y = rng.uniform(y0, y1)
        r = rng.uniform(0.5, rmax)
        layer_draw.ellipse([x - r, y - r * 0.8, x + r, y + r * 0.8], fill=(235, 248, 255, int(rng.uniform(alpha * 0.35, alpha))))


def snow_drift(base, x0, x1, y, amp, seed, color=(206, 232, 246), shade_col=(108, 154, 184), depth=None):
    """Monte de neve com degrade suave (faixa limitada em profundidade)."""
    w, h = base.size
    rng = random.Random(seed)
    phases = [rng.uniform(0, 6.28) for _ in range(4)]
    pts_top = []
    for x in range(int(x0), int(x1) + 1, 8):
        u = (x - x0) / max(1.0, (x1 - x0))
        yy = y - amp * (0.55 + 0.25 * math.sin(u * 6.1 + phases[0]) + 0.14 * math.sin(u * 13.3 + phases[1]) + 0.06 * math.sin(u * 29.0 + phases[2])) * math.sin(math.pi * clamp(u, 0, 1)) ** 0.55
        pts_top.append((x, yy))
    if depth is None:
        depth = max(18.0, amp * 0.9)
    y_bot = min(float(h), y + depth)
    top = int(max(0, y - amp - 16))
    reg_h = max(1, int(y_bot - top))
    mask = Image.new('L', (w, h), 0)
    md = ImageDraw.Draw(mask)
    md.polygon(pts_top + [(x1, y_bot), (x1, y_bot - 1), (x0, y_bot - 1), (x0, y_bot)], fill=255)
    ga = np.zeros((h, w, 3), dtype=np.uint8)
    for yy in range(top, min(h, int(y_bot) + 1)):
        t = clamp((yy - top) / max(1, reg_h))
        cc = mixc(color, shade_col, t ** 1.35)
        ga[yy, :, :] = cc
    grad = Image.fromarray(ga, 'RGB')
    return Image.composite(grad, base, mask)


def soft_snow_patch(base, cx, cy, rx, ry, strength=0.55, color=(206, 234, 248), seed=0, rough=0.42):
    """Mancha de neve suave (borda irregular via fbm, sem faixa retangular)."""
    w, h = base.size
    x0 = max(0, int(cx - rx * 1.5)); x1 = min(w, int(cx + rx * 1.5))
    y0 = max(0, int(cy - ry * 1.5)); y1 = min(h, int(cy + ry * 1.5))
    if x1 <= x0 or y1 <= y0:
        return base
    ys, xs = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    d = np.sqrt(((xs - cx) / max(1.0, rx)) ** 2 + ((ys - cy) / max(1.0, ry)) ** 2)
    n = fbm_np(x1 - x0, y1 - y0, 500 + seed, base=5, octaves=4)
    a = np.clip(1.12 - d + (n - 0.5) * rough, 0, 1) ** 1.5 * strength
    reg = np.asarray(base.crop((x0, y0, x1, y1)), dtype=np.float32)
    col = np.array(color, dtype=np.float32)
    out = reg + (col[None, None, :] - reg) * a[..., None]
    base.paste(Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), 'RGB'), (x0, y0))
    return base


def rock(pen, x, y, w, h, seed=0, snow=True):
    """Rocha de gelo angulosa com cobertura de neve."""
    rng = random.Random(seed)
    pts = [(x - w * 0.5, y), (x - w * rng.uniform(0.38, 0.5), y - h * rng.uniform(0.55, 0.8)),
           (x - w * rng.uniform(0.05, 0.2), y - h), (x + w * rng.uniform(0.2, 0.36), y - h * rng.uniform(0.72, 0.92)),
           (x + w * 0.5, y - h * rng.uniform(0.1, 0.24)), (x + w * 0.44, y)]
    pen.poly(pts, fill=rgba(rng.choice([(20, 46, 68), (26, 56, 80), (16, 40, 60)]), 0.96))
    pen.poly([pts[0], pts[1], pts[2], (x - w * 0.05, y - h * 0.55)], fill=rgba((60, 108, 140), 0.55))
    if snow:
        pen.poly([pts[1], pts[2], pts[3], (x + w * 0.16, y - h * 0.74), (x - w * 0.1, y - h * 0.78)], fill=rgba((216, 240, 252), 0.88))
        pen.line([pts[2], pts[3]], fill=rgba((240, 250, 255), 0.75), width=2)


# =========================================================================
# ARTE DE PARTIDA -- ULTRAWIDE 2048x864
# =========================================================================

class Pen:
    """Caneta vetorial com supersampling: desenha numa camada RGBA em 2x e
    devolve a camada reduzida com LANCZOS para compor sobre a arte final."""
    def __init__(self, size, s=2):
        self.s = s
        self.w, self.h = size
        self.img = Image.new('RGBA', (self.w * s, self.h * s), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.img)

    def sc(self, v):
        return v * self.s

    def _w(self, width):
        return max(1, int(round(width * self.s)))

    def rect(self, x0, y0, x1, y1, fill=None, outline=None, width=1):
        self.d.rectangle([x0 * self.s, y0 * self.s, x1 * self.s, y1 * self.s], fill=fill, outline=outline, width=self._w(width))

    def rrect(self, x0, y0, x1, y1, r, fill=None, outline=None, width=1):
        self.d.rounded_rectangle([x0 * self.s, y0 * self.s, x1 * self.s, y1 * self.s], radius=r * self.s, fill=fill, outline=outline, width=self._w(width))

    def poly(self, pts, fill=None, outline=None, width=1):
        p = [(x * self.s, y * self.s) for x, y in pts]
        self.d.polygon(p, fill=fill)
        if outline:
            self.d.line(p + [p[0]], fill=outline, width=self._w(width), joint='curve')

    def line(self, pts, fill, width=1, joint='curve'):
        p = [(x * self.s, y * self.s) for x, y in pts]
        self.d.line(p, fill=fill, width=self._w(width), joint=joint)

    def ellipse(self, x0, y0, x1, y1, fill=None, outline=None, width=1):
        self.d.ellipse([x0 * self.s, y0 * self.s, x1 * self.s, y1 * self.s], fill=fill, outline=outline, width=self._w(width))

    def circle(self, cx, cy, r, fill=None, outline=None, width=1):
        self.ellipse(cx - r, cy - r, cx + r, cy + r, fill=fill, outline=outline, width=width)

    def arc(self, x0, y0, x1, y1, a0, a1, fill, width=2):
        self.d.arc([x0 * self.s, y0 * self.s, x1 * self.s, y1 * self.s], a0, a1, fill=fill, width=self._w(width))

    def chord(self, x0, y0, x1, y1, a0, a1, fill):
        self.d.chord([x0 * self.s, y0 * self.s, x1 * self.s, y1 * self.s], a0, a1, fill=fill)

    def pieslice(self, x0, y0, x1, y1, a0, a1, fill=None, outline=None, width=1):
        self.d.pieslice([x0 * self.s, y0 * self.s, x1 * self.s, y1 * self.s], a0, a1, fill=fill, outline=outline, width=self._w(width))

    def diamond(self, cx, cy, r, fill, outline=None, width=1):
        pts = [(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)]
        self.poly(pts, fill=fill, outline=outline, width=width)

    def text(self, x, y, s, fpath, size, fill, anchor='la', spacing=0):
        f = font(fpath, size * self.s)
        if spacing <= 0:
            self.d.text((x * self.s, y * self.s), s, font=f, fill=fill, anchor=anchor)
            return
        total = sum(self.d.textlength(ch, font=f) + spacing * self.s for ch in s) - spacing * self.s
        px = x * self.s
        if anchor[0] == 'm':
            px -= total / 2
        elif anchor[0] == 'r':
            px -= total
        for ch in s:
            self.d.text((px, y * self.s), ch, font=f, fill=fill, anchor='l' + anchor[1])
            px += self.d.textlength(ch, font=f) + spacing * self.s

    def hazard(self, x0, y0, x1, y1, step=12, c1=(255, 178, 62, 255), c2=(18, 24, 32, 255), horiz=None):
        if horiz is None:
            horiz = (x1 - x0) >= (y1 - y0)
        w, h = x1 - x0, y1 - y0
        tmp = Image.new('RGBA', (int(w * self.s), int(h * self.s)), c2)
        td = ImageDraw.Draw(tmp)
        ss = self.s
        if horiz:
            for k in range(-int(h) - step, int(w) + step, step * 2):
                td.polygon([(k * ss, h * ss), ((k + step) * ss, h * ss), ((k + step + h) * ss, 0), ((k + h) * ss, 0)], fill=c1)
        else:
            for k in range(-int(w) - step, int(h) + step, step * 2):
                td.polygon([(0, k * ss), (0, (k + step) * ss), (w * ss, (k + step + w) * ss), (w * ss, (k + w) * ss)], fill=c1)
        self.img.alpha_composite(tmp, (int(x0 * self.s), int(y0 * self.s)))

    def done(self):
        return self.img.resize((self.w, self.h), Image.LANCZOS)


def comp_pen(base, pen, blur=0.0, opacity=1.0):
    return overlay_rgba(base, pen.done(), blur=blur, opacity=opacity)


def paste_glow(base, cx, cy, rx, ry, color, strength=0.5, power=2.0):
    """Brilho eliptico aditivo (screen) em base RGB."""
    w, h = base.size
    x0 = max(0, int(cx - rx)); x1 = min(w, int(cx + rx))
    y0 = max(0, int(cy - ry)); y1 = min(h, int(cy + ry))
    if x1 <= x0 or y1 <= y0:
        return base
    ys, xs = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dx = (xs - cx) / max(1.0, rx)
    dy = (ys - cy) / max(1.0, ry)
    a = np.clip(1 - np.sqrt(dx * dx + dy * dy), 0, 1) ** power * strength
    reg = np.asarray(base.crop((x0, y0, x1, y1)), dtype=np.float32)
    col = np.array(color, dtype=np.float32)
    out = reg + (col[None, None, :] - reg) * a[..., None]
    base.paste(Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), 'RGB'), (x0, y0))
    return base


def draw_ice_bg(w, h, seed=7, stops=None, tint=(90, 170, 210), strength=0.11):
    stops = stops or [(0.0, (3, 10, 18)), (0.28, (7, 24, 38)), (0.62, (9, 30, 47)), (1.0, (3, 10, 19))]
    img = vgrad(w, h, stops)
    img = add_noise_layer(img, seed, strength=strength, base=5, octaves=5, tint=tint)
    return img


def snow_streaks(pen, x0, y0, x1, y1, seed, n=60, color=(220, 240, 252), alpha=80, wind=0.55, len0=30, len1=110):
    rng = random.Random(seed)
    for _ in range(n):
        x = rng.uniform(x0, x1); y = rng.uniform(y0, y1)
        ln = rng.uniform(len0, len1)
        dx = -abs(math.cos(wind)) * ln
        dy = math.sin(wind) * ln * 0.45
        a = int(rng.uniform(alpha * 0.25, alpha))
        pen.line([(x, y), (x + dx, y + dy)], fill=rgba(color, a / 255.0), width=rng.uniform(0.9, 2.3))


# =========================================================================
# ARTE DE PARTIDA -- ULTRAWIDE 2048x864
# =========================================================================

def p_grad(pen, x0, y0, x1, y1, c0, c1, a0=255, a1=255, horiz=False, steps=36):
    """Preenchimento em gradiente dentro de uma caneta (faixas solidas)."""
    for i in range(steps):
        t0 = i / steps
        t1 = (i + 1) / steps
        t = (t0 + t1) * 0.5
        cc = mixc(c0, c1, t)
        aa = int(a0 + (a1 - a0) * t)
        if horiz:
            xa = x0 + (x1 - x0) * t0; xb = x0 + (x1 - x0) * t1 + 0.6
            pen.rect(xa, y0, xb, y1, fill=rgba(cc, aa / 255.0))
        else:
            ya = y0 + (y1 - y0) * t0; yb = y0 + (y1 - y0) * t1 + 0.6
            pen.rect(x0, ya, x1, yb, fill=rgba(cc, aa / 255.0))


def wide_floor_tiles(pen, x0, y0, x1, y1, cols=15, rows=13, base=(10, 32, 48), alt=(13, 40, 58), line=(44, 92, 116), highlight=(120, 200, 230)):
    tw = (x1 - x0) / cols
    th = (y1 - y0) / rows
    pen.rect(x0 - 2, y0 - 2, x1 + 2, y1 + 2, fill=rgba(base, 1))
    for r in range(rows):
        for c in range(cols):
            if (r + c) % 2 == 0:
                pen.rect(x0 + c * tw, y0 + r * th, x0 + (c + 1) * tw, y0 + (r + 1) * th, fill=rgba(alt, 0.85))
    for c in range(cols + 1):
        x = x0 + c * tw
        pen.line([(x, y0), (x, y1)], fill=rgba(line, 0.30), width=1)
    for r in range(rows + 1):
        y = y0 + r * th
        pen.line([(x0, y), (x1, y)], fill=rgba(line, 0.30), width=1)
    # brilho diagonal bem discreto em algumas casas
    rng = random.Random(41)
    for _ in range(20):
        c = rng.randrange(cols); r = rng.randrange(rows)
        xx = x0 + (c + 0.16) * tw; yy = y0 + (r + 0.18) * th
        pen.line([(xx, yy), (xx + tw * 0.36, yy)], fill=rgba(highlight, 0.09), width=1.5)


def wide_frame(pen, x0, y0, x1, y1, r=12, light=(132, 156, 176), mid=(44, 62, 80), dark=(8, 14, 22), thick=14):
    """Moldura de aco em corte (brilho superior/esquerdo, sombra inferior)."""
    pen.rrect(x0 - thick - 3, y0 - thick - 3, x1 + thick + 3, y1 + thick + 3, r + 6, fill=rgba((2, 6, 12), 0.75))
    pen.rrect(x0 - thick, y0 - thick, x1 + thick, y1 + thick, r + 4, fill=rgba(mid, 1), outline=rgba(dark, 1), width=2.5)
    pen.rrect(x0 - thick + 3, y0 - thick + 3, x1 + thick - 3, y1 + thick - 3, r + 2, fill=rgba(mixc(mid, light, 0.22), 1))
    # chanfro superior/esquerdo claro
    pen.line([(x0 - thick + 5, y1 + thick - 8), (x0 - thick + 5, y0 - thick + 9), (x0 - thick + 9, y0 - thick + 5), (x1 + thick - 9, y0 - thick + 5), (x1 + thick - 5, y0 - thick + 9)], fill=rgba(light, 0.95), width=3)
    pen.line([(x0 + thick - 5, y1 + thick - 5), (x1 + thick - 5, y1 + thick - 5), (x1 + thick - 5, y0 + thick - 5)], fill=rgba(dark, 0.65), width=3)
    # rebaixo interno escuro
    pen.rrect(x0, y0, x1, y1, r, fill=rgba((3, 9, 16), 1))


def rivets_rect(pen, x0, y0, x1, y1, step=46, r=2.2, col=(186, 206, 222, 185)):
    for x in range(int(x0), int(x1) + 1, step):
        pen.circle(x, y0, r, fill=col); pen.circle(x, y1, r, fill=col)
    for y in range(int(y0) + step, int(y1), step):
        pen.circle(x0, y, r, fill=col); pen.circle(x1, y, r, fill=col)


def wide_capsule(pen, cx, cy, w, h, idx, state='ok', col=CYAN):
    """Capsula de criogenia: casulo de vidro com liquido, especime e base."""
    x0, y0, x1, y1 = cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2
    if state == 'open':
        # casulo aberto: tampa quebrada e interior escuro
        pen.rrect(x0, y0, x1, y1, w * 0.42, fill=rgba((5, 14, 22), 1), outline=rgba((92, 116, 132), 1), width=3)
        pen.rrect(x0 + 5, y0 + 6, x1 - 5, y1 - 6, w * 0.34, fill=rgba((8, 26, 38), 0.9), outline=rgba((52, 82, 98), 0.8), width=1.5)
        # lascas/quina quebrada no topo direito
        pen.poly([(cx + w * 0.10, y0 - 2), (cx + w * 0.48, y0 + h * 0.10), (cx + w * 0.36, y0 + h * 0.24), (cx + w * 0.16, y0 + h * 0.16)], fill=rgba((28, 46, 60), 1), outline=rgba((160, 190, 206), 0.9), width=2)
        pen.line([(x0 + w * 0.30, cy + h * 0.05), (x1 - w * 0.26, cy - h * 0.06)], fill=rgba((150, 190, 205), 0.45), width=1.5)
        pen.line([(x0 + w * 0.36, cy + h * 0.18), (x1 - w * 0.22, cy + h * 0.12)], fill=rgba((70, 112, 130), 0.5), width=1.2)
    else:
        dim = state == 'low'
        c_main = (52, 108, 126) if dim else col
        c_hi = (130, 190, 205) if dim else CYAN_HI
        pen.rrect(x0 - 2, y0 - 2, x1 + 2, y1 + 2, w * 0.44, fill=rgba((6, 16, 26), 1), outline=rgba((154, 184, 202), 0.95), width=2.5)
        p_grad(pen, x0 + 4, y0 + 5, x1 - 4, y1 - 5, shade(c_main, 0.42), mixc(c_main, c_hi, 0.32), 220, 220, horiz=True, steps=10)
        pen.rrect(x0 + 4, y0 + 5, x1 - 4, y1 - 5, w * 0.36, fill=None, outline=rgba(c_hi, 0.55), width=1.4)
        # liquido (metade inferior) e linha de nivel
        pen.chord(x0 + 6, y0 + 6, x1 - 6, y1 - 6, 8, 172, fill=rgba(shade(c_main, 0.55), 0.42))
        ly = cy + h * 0.12
        pen.line([(x0 + 9, ly), (x1 - 9, ly)], fill=rgba(c_hi, 0.45), width=1.5)
        # especime (silhueta escura simples) dentro do casulo
        pen.ellipse(cx - w * 0.13, cy - h * 0.23, cx + w * 0.13, cy - h * 0.02, fill=rgba((10, 34, 46), 0.50))
        pen.rrect(cx - w * 0.10, cy - h * 0.06, cx + w * 0.10, cy + h * 0.30, w * 0.06, fill=rgba((10, 34, 46), 0.42))
        # reflexo de vidro
        pen.line([(x0 + w * 0.20, y0 + h * 0.20), (x0 + w * 0.20, y0 + h * 0.52)], fill=rgba(CYAN_HI, 0.75), width=2.2)
        pen.line([(x0 + w * 0.31, y0 + h * 0.16), (x0 + w * 0.31, y0 + h * 0.34)], fill=rgba((236, 252, 255), 0.55), width=1.5)
        # tampa superior/inferior metalica
        pen.rrect(cx - w * 0.26, y0 - 5, cx + w * 0.26, y0 + 4, 3, fill=rgba((126, 152, 170), 1), outline=rgba((10, 20, 30), 0.9), width=1.5)
        pen.rrect(cx - w * 0.30, y1 - 7, cx + w * 0.30, y1 + 5, 4, fill=rgba((54, 76, 94), 1), outline=rgba((8, 16, 24), 0.9), width=2)
    # etiqueta numerica
    pen.rrect(cx - 15, cy - 6, cx + 15, cy + 7, 6, fill=rgba((6, 18, 28), 0.88), outline=rgba(col, 0.75), width=1.3)
    pen.text(cx, cy + 0.5, '%02d' % idx, FONT_MONO, 11, rgba((220, 244, 252), 0.95), anchor='mm')


def wide_robot_arm(pen, bx, by, scale=1.0):
    """Braco robotico articulado (base, dois segmentos, garras)."""
    # base
    pen.rrect(bx - 26 * scale, by - 14 * scale, bx + 26 * scale, by + 14 * scale, 6 * scale, fill=rgba((32, 48, 64), 1), outline=rgba((120, 144, 164), 0.9), width=2.2)
    pen.circle(bx, by - 12 * scale, 11 * scale, fill=rgba((16, 28, 40), 1), outline=rgba(AMBER, 0.85), width=2.5)
    pen.circle(bx, by - 12 * scale, 4 * scale, fill=rgba(AMBER_HI, 0.95))
    # segmentos (ombro -> cotovelo -> punho)
    p0 = (bx, by - 12 * scale)
    p1 = (bx - 42 * scale, by - 62 * scale)
    p2 = (bx + 18 * scale, by - 98 * scale)
    for a, b, wd in [(p0, p1, 15 * scale), (p1, p2, 12 * scale)]:
        pen.line([a, b], rgba((8, 16, 24), 1), width=wd + 5 * scale)
        pen.line([a, b], rgba((160, 178, 194), 1), width=wd)
        pen.line([a, b], rgba((226, 238, 248), 0.65), width=wd * 0.30)
    # detalhe laranja no segundo segmento
    pen.line([(p1[0] + 12 * scale, p1[1] - 10 * scale), (p2[0] - 10 * scale, p2[1] + 12 * scale)], rgba(ORANGE, 0.85), width=3 * scale)
    for jx, jy, jr in [(p1[0], p1[1], 10 * scale), (p2[0], p2[1], 8 * scale)]:
        pen.circle(jx, jy, jr + 2, fill=rgba((8, 16, 24), 1), outline=rgba(AMBER, 0.9), width=2)
        pen.circle(jx, jy, jr * 0.45, fill=rgba(AMBER_HI, 0.95))
    # garras abertas
    gx, gy = p2
    pen.line([(gx, gy), (gx + 18 * scale, gy - 10 * scale), (gx + 22 * scale, gy - 26 * scale)], rgba((212, 226, 238), 1), width=5 * scale)
    pen.line([(gx, gy), (gx + 22 * scale, gy + 8 * scale), (gx + 38 * scale, gy + 2 * scale)], rgba((212, 226, 238), 1), width=5 * scale)
    pen.line([(gx + 22 * scale, gy - 26 * scale), (gx + 16 * scale, gy - 32 * scale)], rgba(CYAN, 0.85), width=2.5 * scale)


def wide_robot_body(pen, cx, cy, scale=1.0):
    """Corpo incompleto do Projeto Icaro (torax aberto, sem pernas)."""
    pen.rrect(cx - 34 * scale, cy - 28 * scale, cx + 34 * scale, cy + 42 * scale, 12 * scale, fill=rgba((24, 42, 58), 1), outline=rgba((158, 182, 200), 1), width=2.5)
    pen.rrect(cx - 24 * scale, cy - 14 * scale, cx + 24 * scale, cy + 26 * scale, 7 * scale, fill=rgba((8, 18, 28), 1), outline=rgba(CYAN, 0.55), width=1.8)
    # circuitos/fios internos
    pen.line([(cx - 15 * scale, cy - 4 * scale), (cx + 6 * scale, cy - 4 * scale), (cx + 14 * scale, cy + 6 * scale)], rgba(ORANGE, 0.85), width=2.2)
    pen.line([(cx - 12 * scale, cy + 12 * scale), (cx + 18 * scale, cy + 12 * scale)], rgba(CYAN, 0.7), width=2)
    pen.circle(cx - 15 * scale, cy + 12 * scale, 3 * scale, fill=rgba(AMBER_HI, 0.9))
    # cabeca inclinada, visor apagado
    pen.rrect(cx - 24 * scale, cy - 58 * scale, cx + 24 * scale, cy - 30 * scale, 10 * scale, fill=rgba((34, 54, 72), 1), outline=rgba((170, 194, 212), 1), width=2.3)
    pen.rrect(cx - 16 * scale, cy - 49 * scale, cx + 16 * scale, cy - 39 * scale, 4 * scale, fill=rgba((6, 16, 24), 1), outline=rgba(CYAN, 0.5), width=1.4)
    pen.line([(cx - 12 * scale, cy - 44 * scale), (cx - 2 * scale, cy - 44 * scale)], rgba(CYAN, 0.75), width=2)
    # braco ausente (so o soquete) e fios soltos
    pen.rrect(cx + 30 * scale, cy - 22 * scale, cx + 44 * scale, cy + 4 * scale, 5 * scale, fill=rgba((10, 20, 30), 1), outline=rgba((110, 134, 152), 1), width=2)
    pen.line([(cx + 38 * scale, cy + 2 * scale), (cx + 48 * scale, cy + 16 * scale), (cx + 40 * scale, cy + 28 * scale)], rgba((172, 196, 214), 0.8), width=2)


def wide_pipe(pen, pts, color=(74, 98, 116), hi=(168, 194, 212), width=7):
    pen.line(pts, rgba((6, 12, 18), 1), width=width + 4)
    pen.line(pts, rgba(color, 1), width=width)
    pen.line([(x, y - width * 0.26) for x, y in pts], rgba(hi, 0.55), width=max(1.2, width * 0.22))


def wide_art():
    W, H = 2048, 864
    base = draw_ice_bg(W, H, seed=71, stops=[(0.0, (3, 9, 17)), (0.25, (7, 21, 35)), (0.6, (9, 27, 44)), (0.82, (8, 26, 42)), (1.0, (3, 10, 18))])
    # textura de geleira: veios claros e escuros
    base = add_noise_layer(base, 72, strength=0.13, base=9, octaves=5, tint=(90, 176, 214))
    pen_bg = Pen((W, H))
    ice_cracks(pen_bg.d, 0, 0, W * 2, H * 2, 3, n=0)
    # riscos de gelo nas bordas (fora do laboratorio)
    for _ in range(26):
        x = random.Random(100 + _).uniform(0, 160); y = random.Random(200 + _).uniform(0, H)
        ln = random.Random(300 + _).uniform(30, 110)
        ang = random.Random(400 + _).uniform(0.6, 1.5)
        pen_bg.line([(x, y), (x + math.cos(ang) * ln, y + math.sin(ang) * ln * 0.4), (x + math.cos(ang) * ln * 1.3, y + math.sin(ang) * ln * 0.2 + 10)], fill=rgba((150, 214, 238), 0.12), width=1.5)
    for _ in range(26):
        x = random.Random(500 + _).uniform(1810, 2048); y = random.Random(600 + _).uniform(0, H)
        ln = random.Random(700 + _).uniform(30, 110)
        ang = random.Random(800 + _).uniform(0.6, 1.5)
        pen_bg.line([(x, y), (x - math.cos(ang) * ln, y + math.sin(ang) * ln * 0.4)], fill=rgba((150, 214, 238), 0.12), width=1.5)
    base = comp_pen(base, pen_bg)

    pen = Pen((W, H))

    # ---------------- corredor e portal (desenhados antes das salas) --------
    # piso do corredor (luz entrando da porta a direita)
    corr_x0, corr_y0, corr_x1, corr_y1 = 1446, 374, 1698, 538
    wide_frame(pen, corr_x0, corr_y0, corr_x1, corr_y1, r=8, thick=11)
    p_grad(pen, corr_x0 + 3, corr_y0 + 3, corr_x1 - 3, corr_y1 - 3, (13, 32, 46), (24, 52, 66), horiz=True)
    # faixas de piso e placas de acesso
    for yy in (corr_y0 + 44, corr_y0 + 92, corr_y0 + 126):
        pen.line([(corr_x0 + 10, yy), (corr_x1 - 10, yy)], fill=rgba((92, 146, 164), 0.35), width=1.5)
    # setas amarelas apontando para a esquerda (rota de entrada)
    for i, ax in enumerate((1648, 1588, 1528, 1470)):
        ay = corr_y0 + 76
        pen.poly([(ax + 16, ay), (ax - 12, ay), (ax - 2, ay - 16)], fill=rgba(AMBER, 0.95))
        pen.poly([(ax + 16, ay + 5), (ax - 12, ay + 5), (ax - 2, ay + 21)], fill=rgba((255, 210, 120), 0.55))
    # tubulacoes no teto do corredor
    wide_pipe(pen, [(corr_x0 + 6, corr_y0 + 16), (corr_x1 - 14, corr_y0 + 16)], width=7)
    wide_pipe(pen, [(corr_x0 + 6, corr_y0 + 27), (corr_x1 - 90, corr_y0 + 27)], color=(58, 78, 96), width=4)
    # caixotes e destrocos no corredor
    for (bx, by, bw, bh, tilt) in [(1602, 500, 28, 18, 0), (1556, 506, 20, 14, 0), (1650, 512, 14, 12, 0)]:
        pen.rrect(bx, by, bx + bw, by + bh, 2.5, fill=rgba((44, 62, 78), 1), outline=rgba((122, 148, 166), 0.8), width=1.5)
        pen.line([(bx + 4, by + bh * 0.45), (bx + bw - 4, by + bh * 0.45)], fill=rgba((18, 30, 42), 0.9), width=1.4)
    # rotulo do corredor
    pen.rrect(1456, corr_y1 - 27, 1604, corr_y1 - 9, 4, fill=rgba((5, 14, 22), 0.86), outline=rgba(AMBER, 0.55), width=1.4)
    pen.text(1463, corr_y1 - 18, '02  CORREDOR DE ACESSO', FONT_MONO, 9.5, rgba((255, 222, 160), 0.95), anchor='lm', spacing=0.5)

    # ---------------- porta leste e exterior --------------------------------
    # plataforma externa de gelo (fora da parede leste)
    p_grad(pen, 1716, 356, 2048, 352, (0, 0, 0), (0, 0, 0), 0, 0)
    pen.poly([(1716, 350), (2048, 330), (2048, 636), (1716, 620)], fill=rgba((16, 38, 56), 0.92))
    pen.poly([(1716, 350), (2048, 330), (2048, 372), (1716, 386)], fill=rgba((170, 214, 236), 0.55))
    pen.poly([(1716, 560), (1790, 556), (2048, 566), (2048, 636), (1716, 620)], fill=rgba((196, 228, 244), 0.72))
    pen.line([(1716, 350), (2048, 330)], fill=rgba((226, 246, 255), 0.8), width=2.5)
    # estacas/antenas e mastro com luz no gelo externo
    pen.line([(1940, 560), (1940, 392)], fill=rgba((64, 86, 104), 1), width=4)
    pen.line([(1940, 398), (1976, 418)], fill=rgba((64, 86, 104), 1), width=3)
    pen.circle(1940, 390, 4.5, fill=rgba(CYAN, 0.9))
    pen.circle(1940, 390, 9, outline=rgba(CYAN, 0.35), width=1.5)
    # cerca/corrimao
    for rx in range(1810, 2010, 34):
        pen.line([(rx, 522 + (rx - 1810) * -0.03), (rx, 556 + (rx - 1810) * -0.03)], fill=rgba((94, 120, 140), 0.85), width=3)
    pen.line([(1804, 526), (2010, 520)], fill=rgba((118, 146, 166), 0.85), width=3)
    # pingentes de gelo na borda superior externa
    rng = random.Random(19)
    for _ in range(12):
        ix = rng.uniform(1724, 2036); il = rng.uniform(14, 46)
        pen.poly([(ix - 4, 340), (ix + 4, 338), (ix + rng.uniform(-1, 2), 340 - il)], fill=rgba((190, 230, 246), 0.55))

    # parede/fachada leste (entre corredor e exterior) com vao da porta
    pen.rect(1698, 300, 1718, 422, fill=rgba((32, 48, 64), 1), outline=rgba((120, 146, 166), 0.9), width=2)
    pen.rect(1698, 498, 1718, 610, fill=rgba((32, 48, 64), 1), outline=rgba((120, 146, 166), 0.9), width=2)
    # batentes hachurados e folhas da porta (entreaberta: fresta de luz)
    pen.rect(1696, 414, 1722, 424, fill=rgba((22, 32, 44), 1), outline=rgba((150, 176, 194), 0.9), width=1.5)
    pen.rect(1696, 496, 1722, 506, fill=rgba((22, 32, 44), 1), outline=rgba((150, 176, 194), 0.9), width=1.5)
    pen.rect(1700, 424, 1710, 496, fill=rgba((54, 74, 92), 1), outline=rgba((140, 166, 184), 0.9), width=1.5)
    pen.rect(1712, 424, 1718, 496, fill=rgba((170, 222, 240), 0.95))  # fresta de luz externa
    pen.hazard(1694, 424, 1699, 496, step=7, c1=rgba(AMBER, 0.9), c2=rgba((16, 24, 34), 1), horiz=False)
    pen.hazard(1719, 424, 1724, 496, step=7, c1=rgba(AMBER, 0.9), c2=rgba((16, 24, 34), 1), horiz=False)
    # placa ENTRADA
    pen.rrect(1728, 404, 1790, 420, 3, fill=rgba((6, 16, 24), 0.86), outline=rgba(CYAN, 0.6), width=1.2)
    pen.text(1759, 412, 'ENTRADA', FONT_MONO, 8, rgba((190, 240, 255), 0.95), anchor='mm', spacing=1.2)

    # ---------------- CRIOGENIA (04) ----------------------------------------
    cx0, cy0, cx1, cy1 = 1446, 84, 1694, 360
    wide_frame(pen, cx0, cy0, cx1, cy1, r=10, thick=12, light=(150, 190, 208))
    p_grad(pen, cx0 + 3, cy0 + 3, cx1 - 3, cy1 - 3, (8, 32, 46), (12, 46, 62))
    # piso ladrilhado e paredes de gelo
    for yy in range(cy0 + 44, cy1, 34):
        pen.line([(cx0 + 6, yy), (cx1 - 6, yy)], fill=rgba((80, 148, 170), 0.22), width=1.2)
    for xx in range(cx0 + 30, cx1, 38):
        pen.line([(xx, cy0 + 6), (xx, cy1 - 6)], fill=rgba((80, 148, 170), 0.15), width=1.2)
    # tubos de refrigeracao no topo
    wide_pipe(pen, [(cx0 + 10, cy0 + 20), (cx1 - 10, cy0 + 20)], color=(56, 108, 126), hi=(170, 226, 240), width=5)
    for tx in (1470, 1522, 1604, 1662):
        pen.rect(tx, cy0 + 26, tx + 8, cy0 + 38, fill=rgba((60, 118, 136), 1), outline=rgba((170, 226, 240), 0.6), width=1.2)
    # rotulo CRIOGENIA 04
    pen.rrect(cx0 + 10, cy0 + 10, cx0 + 132, cy0 + 28, 4, fill=rgba((5, 18, 28), 0.86), outline=rgba(CYAN, 0.55), width=1.3)
    pen.text(cx0 + 18, cy0 + 19, '04  CRIOGENIA', FONT_MONO, 10, rgba((200, 246, 255), 0.96), anchor='lm', spacing=0.8)
    # capsulas 01..06 (2 colunas x 3 linhas); a 03 esta aberta
    cw, ch = 78, 54
    cols_x = (1528, 1640)
    rows_y = (140, 202, 264)
    n = 1
    for ry in rows_y:
        for cxi in cols_x:
            st = 'open' if n == 3 else ('low' if n in (5,) else 'ok')
            wide_capsule(pen, cxi, ry, cw, ch, n, state=st)
            n += 1
    # criatura/experimento A flutuando perto da capsula 03 (aberta) e selo A
    pen.ellipse(1524, 218, 1562, 238, fill=rgba((12, 48, 64), 0.85), outline=rgba(CYAN, 0.7), width=2)
    pen.arc(1528, 214, 1558, 242, 200, 340, fill=rgba(CYAN_HI, 0.7), width=2)
    pen.diamond(1612, 226, 11, fill=rgba((10, 22, 32), 0.95), outline=rgba(AMBER, 0.95), width=2)
    pen.text(1612, 226, 'A', FONT_BOLD, 11, rgba(AMBER_HI, 0.98), anchor='mm')
    pen.line([(1603, 234), (1574, 258)], fill=rgba(AMBER, 0.65), width=1.6)
    # gelo acumulado no canto inferior esquerdo da criogenia
    pen.poly([(cx0 + 8, cy1 - 10), (cx0 + 24, cy1 - 42), (cx0 + 52, cy1 - 30), (cx0 + 74, cy1 - 46), (cx0 + 104, cy1 - 18), (cx0 + 116, cy1 - 10)], fill=rgba((150, 204, 226), 0.42))
    pen.poly([(cx0 + 24, cy1 - 42), (cx0 + 37, cy1 - 22), (cx0 + 52, cy1 - 30)], fill=rgba((220, 244, 252), 0.55))
    # porta de ligacao criogenia -> corredor (arco)
    pen.pieslice(1548, cy1 - 3, 1588, cy1 + 30, 180, 360, fill=rgba((8, 20, 30), 1), outline=rgba(CYAN, 0.45), width=1.5)

    # ---------------- ROBOTICA (05) -----------------------------------------
    rx0, ry0, rx1, ry1 = 1446, 552, 1694, 792
    wide_frame(pen, rx0, ry0, rx1, ry1, r=10, thick=12, light=(158, 170, 184))
    p_grad(pen, rx0 + 3, ry0 + 3, rx1 - 3, ry1 - 3, (11, 22, 36), (16, 30, 46))
    # piso e grade tecnica
    for yy in range(ry0 + 52, ry1, 40):
        pen.line([(rx0 + 6, yy), (rx1 - 6, yy)], fill=rgba((92, 110, 134), 0.25), width=1.2)
    for xx in range(rx0 + 34, rx1, 44):
        pen.line([(xx, ry0 + 6), (xx, ry1 - 6)], fill=rgba((92, 110, 134), 0.18), width=1.2)
    # rotulo ROBOTICA 05
    pen.rrect(rx0 + 10, ry0 + 10, rx0 + 120, ry0 + 28, 4, fill=rgba((12, 16, 24), 0.88), outline=rgba(AMBER, 0.55), width=1.3)
    pen.text(rx0 + 18, ry0 + 19, '05  ROBOTICA', FONT_MONO, 10, rgba((255, 224, 168), 0.96), anchor='lm', spacing=0.8)
    # bancada e monitor
    pen.rrect(rx0 + 14, ry0 + 40, rx0 + 86, ry0 + 86, 5, fill=rgba((22, 36, 52), 1), outline=rgba((112, 134, 156), 0.8), width=1.6)
    pen.rrect(rx0 + 22, ry0 + 48, rx0 + 78, ry0 + 76, 3, fill=rgba((4, 16, 24), 1), outline=rgba(AMBER, 0.5), width=1.2)
    pen.line([(rx0 + 29, ry0 + 56), (rx0 + 44, ry0 + 56), (rx0 + 50, ry0 + 64), (rx0 + 64, ry0 + 64)], fill=rgba(AMBER_HI, 0.75), width=1.8)
    pen.line([(rx0 + 29, ry0 + 69), (rx0 + 56, ry0 + 69)], fill=rgba(CYAN, 0.55), width=1.5)
    # prateleira com pecas
    pen.rect(rx0 + 516, ry0 + 40, rx0 + 560, ry0 + 46, fill=rgba((94, 112, 132), 0.8))
    for k in range(3):
        pen.rect(rx0 + 522 + k * 12, ry0 + 30, rx0 + 530 + k * 12, ry0 + 40, fill=rgba((54, 76, 96), 1), outline=rgba((150, 170, 190), 0.7), width=1)
    # braco robotico (base a direita) e corpo do Projeto Icaro (a esquerda/baixo)
    wide_robot_arm(pen, rx0 + 182, ry0 + 176, scale=0.95)
    wide_robot_body(pen, rx0 + 82, ry0 + 140, scale=0.95)
    # selo B (experimento)
    pen.diamond(rx0 + 196, ry0 + 92, 11, fill=rgba((10, 22, 32), 0.95), outline=rgba(AMBER, 0.95), width=2)
    pen.text(rx0 + 196, ry0 + 92, 'B', FONT_BOLD, 11, rgba(AMBER_HI, 0.98), anchor='mm')
    # faisca/cabo solto e engrenagens no chao
    pen.line([(rx0 + 40, ry1 - 34), (rx0 + 72, ry1 - 22), (rx0 + 96, ry1 - 40), (rx0 + 126, ry1 - 24)], fill=rgba(AMBER, 0.55), width=2)
    for gx, gy, gr in [(rx0 + 170, ry1 - 28, 13), (rx0 + 204, ry1 - 34, 9), (rx0 + 224, ry1 - 24, 6)]:
        pen.circle(gx, gy, gr, fill=rgba((22, 36, 52), 1), outline=rgba((158, 178, 196), 0.8), width=2)
        pen.circle(gx, gy, gr * 0.35, fill=rgba((8, 16, 26), 1), outline=rgba((158, 178, 196), 0.7), width=1.2)

    # ---------------- SALAO PRINCIPAL (15x13) -------------------------------
    hx0, hy0, hx1, hy1 = 566, 62, 1432, 802
    wide_frame(pen, hx0, hy0, hx1, hy1, r=14, thick=18, light=(172, 194, 212), mid=(40, 58, 76))
    # piso do salao (15x13) -- a arte da arena cobre o miolo; as bordas ficam visiveis
    fx0, fy0, fx1, fy1 = 606, 100, 1392, 764
    wide_floor_tiles(pen, fx0, fy0, fx1, fy1, cols=15, rows=13, base=(8, 26, 40), alt=(11, 34, 52), line=(60, 128, 156), highlight=(150, 224, 248))
    # moldura interna fina e cantoneiras de perigo (laranja) nos 4 cantos do piso
    pen.rrect(fx0 - 4, fy0 - 4, fx1 + 4, fy1 + 4, 8, fill=None, outline=rgba((4, 12, 20), 0.95), width=5)
    pen.rrect(fx0 - 1, fy0 - 1, fx1 + 1, fy1 + 1, 6, fill=None, outline=rgba(CYAN, 0.28), width=1.5)
    for (sx, sy, dx, dy) in [(fx0 - 10, fy0 - 10, 1, 1), (fx1 + 10, fy0 - 10, -1, 1), (fx0 - 10, fy1 + 10, 1, -1), (fx1 + 10, fy1 + 10, -1, -1)]:
        pen.line([(sx + dx * 74, sy), (sx, sy), (sx, sy + dy * 74)], fill=rgba(AMBER, 0.85), width=3)
        pen.line([(sx + dx * 62, sy + dy * 6), (sx + dx * 6, sy + dy * 6), (sx + dx * 6, sy + dy * 62)], fill=rgba((255, 216, 142), 0.35), width=1.5)
    # marcas de canto do tabuleiro (X/Y) e faixas de zona de teste nas bordas
    pen.line([(fx0 + 14, fy0 + 14), (fx0 + 30, fy0 + 30)], fill=rgba(CYAN, 0.28), width=1.5)
    pen.line([(fx0 + 30, fy0 + 14), (fx0 + 14, fy0 + 30)], fill=rgba(CYAN, 0.28), width=1.5)
    # colunas/pilares estruturais nos cantos externos do salao
    for (px, py) in [(hx0 - 4, hy0 - 4), (hx1 + 4, hy0 - 4), (hx0 - 4, hy1 + 4), (hx1 + 4, hy1 + 4)]:
        pen.rrect(px - 13, py - 13, px + 13, py + 13, 4, fill=rgba((72, 94, 114), 1), outline=rgba((8, 16, 24), 0.95), width=2.5)
        pen.rrect(px - 6, py - 6, px + 6, py + 6, 2, fill=rgba((26, 42, 58), 1), outline=rgba((160, 184, 202), 0.8), width=1.2)
    # painel de identificacao na base do salao
    pen.rrect(888, hy1 - 21, 1110, hy1 - 2, 5, fill=rgba((5, 14, 22), 0.92), outline=rgba(AMBER, 0.55), width=1.4)
    pen.text(999, hy1 - 11.5, 'SALAO PRINCIPAL  ·  ARENA 15x13', FONT_MONO, 10, rgba((255, 222, 160), 0.95), anchor='mm', spacing=1.0)
    # marca d'agua de zona de teste na lateral esquerda do salao (vertical)
    pen.text(586, 432, 'ZONA DE TESTE 03', FONT_MONO, 8.5, rgba((150, 208, 230), 0.55), anchor='mm', spacing=1.4)
    # dutos e luminarias APAGADAS no teto do salao (sem luz embutida)
    wide_pipe(pen, [(hx0 + 40, hy0 + 12), (hx1 - 40, hy0 + 12)], color=(46, 66, 84), hi=(140, 166, 186), width=6)
    for lx in (700, 864, 1024, 1184, 1340):
        pen.rrect(lx - 22, hy0 + 2, lx + 22, hy0 + 8, 3, fill=rgba((16, 28, 40), 1), outline=rgba((90, 112, 130), 0.7), width=1.2)
    # indicação de acesso ao corredor na parede direita do salao
    pen.rrect(hx1 - 12, 424, hx1 + 10, 500, 4, fill=rgba((8, 16, 24), 0.95), outline=rgba((140, 166, 186), 0.8), width=2)
    pen.poly([(hx1 - 5, 444), (hx1 + 5, 458), (hx1 - 5, 472)], fill=rgba(AMBER, 0.85))
    pen.text(hx1 + 38, 442, 'ACESSO', FONT_MONO, 8, rgba((180, 226, 244), 0.7), anchor='mm', spacing=1.0)
    pen.text(hx1 + 38, 455, 'ALA LESTE', FONT_MONO, 8, rgba((180, 226, 244), 0.55), anchor='mm', spacing=0.8)
    # cabos e rachaduras de gelo no piso (fora do miolo coberto pela arena)
    rng = random.Random(88)
    for _ in range(10):
        side = rng.choice(['t', 'b', 'l', 'r'])
        if side == 't': x, y = rng.uniform(fx0 + 30, fx1 - 30), rng.uniform(fy0 + 8, fy0 + 26)
        elif side == 'b': x, y = rng.uniform(fx0 + 30, fx1 - 30), rng.uniform(fy1 - 26, fy1 - 8)
        elif side == 'l': x, y = rng.uniform(fx0 + 6, fx0 + 24), rng.uniform(fy0 + 30, fy1 - 30)
        else: x, y = rng.uniform(fx1 - 24, fx1 - 6), rng.uniform(fy0 + 30, fy1 - 30)
        pen.line([(x, y), (x + rng.uniform(-24, 24), y + rng.uniform(-18, 18)), (x + rng.uniform(-36, 36), y + rng.uniform(-28, 28))], fill=rgba((160, 220, 240), 0.28), width=1.4)

    # ---------------- EXTERIOR: borda de gelo e neve -------------------------
    # formacoes de gelo nas laterais (agulhas/cristais) para dar profundidade a geleira
    rng = random.Random(404)
    for side in (0, 1):
        for _ in range(9):
            if side == 0:
                bx = rng.uniform(-20, 250); bw = rng.uniform(26, 74); bh = rng.uniform(70, 240)
            else:
                bx = rng.uniform(1880, 2060); bw = rng.uniform(26, 74); bh = rng.uniform(70, 240)
            by = 790 - rng.uniform(0, 80)
            lean = rng.uniform(-18, 18)
            c = rng.choice([(16, 46, 70), (22, 60, 88), (12, 36, 58)])
            pen.poly([(bx - bw / 2, by), (bx + bw / 2, by), (bx + lean, by - bh)], fill=rgba(c, 0.80), outline=rgba((120, 182, 214), 0.26), width=1.4)
            pen.poly([(bx + lean, by - bh), (bx + bw * 0.12, by), (bx + bw / 2, by)], fill=rgba((74, 132, 166), 0.28))
    # placas de gelo (estrato) nas laterais
    for yy, ln in [(210, 330), (330, 240), (486, 300), (612, 220)]:
        pen.line([(20, yy), (60 + ln * 0.5, yy - 14), (40 + ln, yy + 6)], fill=rgba((140, 202, 230), 0.14), width=5)
        pen.line([(2040 - ln * 0.6, yy + 20), (2040 - ln * 0.2, yy + 4), (2040, yy + 12)], fill=rgba((140, 202, 230), 0.12), width=5)
    # bloco de gelo sob o laboratorio (corte)
    pen.poly([(520, 838), (548, 806), (1420, 800), (1740, 786), (1760, 838)], fill=rgba((10, 30, 48), 0.95))
    pen.poly([(1740, 786), (1798, 760), (2048, 744), (2048, 864), (1740, 864)], fill=rgba((7, 22, 36), 0.9))
    # estalactites de gelo na base do corte
    rng = random.Random(33)
    for _ in range(18):
        ix = rng.uniform(560, 1730); iw = rng.uniform(16, 42); il = rng.uniform(16, 58)
        pen.poly([(ix - iw / 2, 802), (ix + iw / 2, 802), (ix + rng.uniform(-8, 8), 802 - il)], fill=rgba((30, 74, 100), 0.85), outline=rgba((110, 180, 210), 0.35), width=1.2)
    # moldura tracejada externa (area de contecao) ao redor do salao
    for seg in ([(hx0 - 40, hy0 - 30), (hx1 + 40, hy0 - 30)], [(hx0 - 40, hy1 + 30), (hx1 + 40, hy1 + 30)]):
        for k in range(0, 100, 6):
            t0 = k / 100; t1 = min(1, t0 + 0.032)
            xa = seg[0][0] + (seg[1][0] - seg[0][0]) * t0; xb = seg[0][0] + (seg[1][0] - seg[0][0]) * t1
            pen.line([(xa, seg[0][1]), (xb, seg[1][1])], fill=rgba(AMBER, 0.26), width=1.4)

    base = comp_pen(base, pen)

    # ---------------- luzes e atmosfera (resolucao final) -------------------
    # criogenia: luz fria ciano; robotica: luz ambar; corredor: luz da porta
    base = paste_glow(base, 1570, 190, 190, 180, CYAN, 0.26, 2.0)
    base = paste_glow(base, 1570, 650, 200, 190, AMBER, 0.20, 2.0)
    base = paste_glow(base, 1650, 456, 240, 130, (255, 224, 168), 0.22, 1.8)
    base = paste_glow(base, 1720, 458, 110, 110, (190, 244, 255), 0.85, 1.8)
    # feixe de luz da porta entrando pelo corredor ate o salao (suave, estatico)
    beam = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(beam)
    bd.polygon([(1712, 426), (1712, 494), (1420, 684), (1420, 316)], fill=(190, 236, 255, 34))
    bd.polygon([(1712, 438), (1712, 484), (1452, 610), (1452, 396)], fill=(220, 246, 255, 46))
    beam = beam.filter(ImageFilter.GaussianBlur(12))
    base = comp_screen(base, beam)
    base = paste_glow(base, 1400, 480, 260, 220, (170, 228, 250), 0.10, 2.0)
    # brilho do selo A/B e da capsula aberta
    base = paste_glow(base, 1612, 226, 40, 40, AMBER, 0.22, 2.0)
    base = paste_glow(base, 1642, 644, 40, 40, AMBER, 0.20, 2.0)

    # neve/poeira suspensa no ar
    snow = Pen((W, H))
    snow_flakes(snow.d, 0, 0, W * 2, H * 2, 5, n=0)
    rng = random.Random(123)
    for _ in range(130):
        x = rng.uniform(0, W); y = rng.uniform(0, H)
        r = rng.uniform(0.6, 2.2)
        snow.circle(x, y, r, fill=rgba((220, 242, 255), rng.uniform(0.10, 0.42)))
    # rajadas finas de neve no exterior (lado direito)
    for _ in range(34):
        x = rng.uniform(1722, 2048); y = rng.uniform(300, 660); ln = rng.uniform(16, 54)
        snow.line([(x, y), (x - ln, y + ln * 0.35)], fill=rgba((226, 246, 255), rng.uniform(0.10, 0.34)), width=rng.uniform(0.9, 1.8))
    base = comp_pen(base, snow)

    # neve acumulada no peitoril externo e topo do corte
    base = snow_drift(base, 1716, 2048, 358, 26, 4, color=(224, 242, 252), shade_col=(92, 146, 180))
    base = snow_drift(base, 0, 2048, 864, 58, 9, color=(22, 58, 84), shade_col=(4, 14, 26))
    base = snow_drift(base, 0, 2048, 18, 30, 11, color=(130, 190, 220), shade_col=(10, 34, 54))

    # vinheta suave e fria
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    dx = (xs - W / 2) / (W / 2); dy = (ys - H / 2) / (H / 2)
    vig = np.clip((dx * dx * 0.55 + dy * dy * 0.65) - 0.55, 0, 1) * 0.55
    arr = np.asarray(base, dtype=np.float32) * (1 - vig[..., None])
    base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')

    return base


def portrait_floor_tiles(pen, x0, y0, x1, y1, cols=8, rows=8, base=(8, 26, 40), alt=(11, 34, 52), line=(60, 128, 156)):
    tw = (x1 - x0) / cols; th = (y1 - y0) / rows
    pen.rect(x0 - 2, y0 - 2, x1 + 2, y1 + 2, fill=rgba(base, 1))
    for r in range(rows):
        for c in range(cols):
            if (r + c) % 2 == 0:
                pen.rect(x0 + c * tw, y0 + r * th, x0 + (c + 1) * tw, y0 + (r + 1) * th, fill=rgba(alt, 0.85))
    for c in range(cols + 1):
        pen.line([(x0 + c * tw, y0), (x0 + c * tw, y1)], fill=rgba(line, 0.25), width=1)
    for r in range(rows + 1):
        pen.line([(x0, y0 + r * th), (x1, y0 + r * th)], fill=rgba(line, 0.25), width=1)


def portrait_art():
    W, H = 1080, 1920
    base = draw_ice_bg(W, H, seed=171, stops=[(0.0, (3, 10, 18)), (0.16, (7, 24, 38)), (0.35, (9, 30, 47)), (0.7, (8, 26, 42)), (1.0, (3, 10, 19))])
    base = add_noise_layer(base, 172, strength=0.13, base=9, octaves=5, tint=(90, 176, 214))

    pen_bg = Pen((W, H))
    rng = random.Random(310)
    for _ in range(24):
        x = rng.uniform(0, W); y = rng.uniform(0, H); ln = rng.uniform(30, 96)
        ang = rng.uniform(0.5, 1.5)
        pen_bg.line([(x, y), (x + math.cos(ang) * ln, y + math.sin(ang) * ln * 0.5)], fill=rgba((150, 214, 238), 0.10), width=1.4)
    base = comp_pen(base, pen_bg)

    pen = Pen((W, H))

    # ---------------- TOPO: CRIOGENIA (04) -----------------------------------
    cx0, cy0, cx1, cy1 = 64, 150, 1016, 532
    wide_frame(pen, cx0, cy0, cx1, cy1, r=16, thick=16, light=(156, 194, 212))
    p_grad(pen, cx0 + 4, cy0 + 4, cx1 - 4, cy1 - 4, (7, 30, 44), (12, 48, 64))
    # piso e tubos
    for yy in range(cy0 + 60, cy1, 54):
        pen.line([(cx0 + 8, yy), (cx1 - 8, yy)], fill=rgba((80, 148, 170), 0.22), width=1.4)
    for xx in range(cx0 + 44, cx1, 64):
        pen.line([(xx, cy0 + 8), (xx, cy1 - 8)], fill=rgba((80, 148, 170), 0.15), width=1.3)
    wide_pipe(pen, [(cx0 + 14, cy0 + 30), (cx1 - 14, cy0 + 30)], color=(56, 108, 126), hi=(170, 226, 240), width=8)
    for tx in range(cx0 + 60, cx1 - 30, 110):
        pen.rect(tx, cy0 + 40, tx + 14, cy0 + 58, fill=rgba((60, 118, 136), 1), outline=rgba((170, 226, 240), 0.6), width=1.5)
    # rotulo e subtitulo
    pen.rrect(cx0 + 18, cy0 + 16, cx0 + 280, cy0 + 48, 6, fill=rgba((5, 18, 28), 0.88), outline=rgba(CYAN, 0.55), width=1.6)
    pen.text(cx0 + 30, cy0 + 32, '04  CRIOGENIA', FONT_MONO, 18, rgba((200, 246, 255), 0.97), anchor='lm', spacing=1.6)
    pen.text(cx0 + 300, cy0 + 33, 'CAPSULAS 01-06  ·  A 03 ESTA ABERTA', FONT_MONO, 12, rgba((130, 206, 226), 0.8), anchor='lm', spacing=1.0)
    # capsulas grandes 2x3
    cw, ch = 246, 96
    cols_x = (cx0 + 190, cx0 + 555)
    rows_y = (cy0 + 115, cy0 + 212, cy0 + 309)
    n = 1
    for ry in rows_y:
        for cxi in cols_x:
            wide_capsule(pen, cxi, ry, cw, ch, n, state=('open' if n == 3 else ('low' if n == 5 else 'ok')))
            n += 1
    # criatura luminosa e selo A perto da capsula 03 (aberta)
    ax, ay = cx0 + 190, cy0 + 208
    pen.ellipse(ax - 40, ay + 26, ax + 58, ay + 60, fill=rgba((12, 48, 64), 0.85), outline=rgba(CYAN, 0.75), width=3)
    pen.arc(ax - 28, ay + 20, ax + 38, ay + 66, 200, 340, fill=rgba(CYAN_HI, 0.75), width=3)
    pen.diamond(cx0 + 350, cy0 + 128, 20, fill=rgba((10, 22, 32), 0.95), outline=rgba(AMBER, 0.95), width=3)
    pen.text(cx0 + 350, cy0 + 128, 'A', FONT_BOLD, 22, rgba(AMBER_HI, 0.98), anchor='mm')
    pen.line([(cx0 + 335, cy0 + 144), (cx0 + 300, cy0 + 190)], fill=rgba(AMBER, 0.65), width=2.4)
    # gelo acumulado e pingentes na base da criogenia
    pen.poly([(cx0 + 14, cy1 - 14), (cx0 + 46, cy1 - 62), (cx0 + 96, cy1 - 40), (cx0 + 140, cy1 - 78), (cx0 + 196, cy1 - 32), (cx0 + 240, cy1 - 14)], fill=rgba((150, 204, 226), 0.42))
    pen.poly([(cx0 + 46, cy1 - 62), (cx0 + 70, cy1 - 32), (cx0 + 96, cy1 - 40)], fill=rgba((220, 244, 252), 0.55))
    rng = random.Random(57)
    for _ in range(14):
        ix = rng.uniform(cx0 + 20, cx1 - 20); il = rng.uniform(14, 44)
        pen.poly([(ix - 7, cy1 + 14), (ix + 7, cy1 + 14), (ix + rng.uniform(-2, 2), cy1 + 14 + il)], fill=rgba((180, 226, 244), 0.5))

    # ---------------- AREA CENTRAL (coberta pela arena) ----------------------
    # Estrutura/corte do salao principal: fica quase toda atras do tabuleiro,
    # mas as bordas (laterais) aparecem: pilares e faixas de contecao.
    hx0, hy0, hx1, hy1 = 54, 562, 1026, 1300
    pen.rrect(hx0 - 6, hy0 - 6, hx1 + 6, hy1 + 6, 18, fill=rgba((30, 46, 62), 1), outline=rgba((8, 16, 24), 0.95), width=3)
    pen.rrect(hx0, hy0, hx1, hy1, 14, fill=rgba((8, 26, 40), 1), outline=rgba((150, 174, 192), 0.8), width=2.5)
    # faixas de perigo laterais (visiveis nas margens estreitas)
    for yy in range(hy0 + 30, hy1 - 20, 26):
        pen.poly([(12, yy), (32, yy), (42, yy + 12), (22, yy + 12)], fill=rgba(AMBER, 0.42))
        pen.poly([(1048, yy + 13), (1068, yy + 13), (1058, yy + 25), (1038, yy + 25)], fill=rgba(AMBER, 0.42))
    # canos laterais
    wide_pipe(pen, [(28, hy0 + 40), (28, hy1 - 40)], color=(50, 72, 90), hi=(150, 178, 198), width=7)
    wide_pipe(pen, [(1052, hy0 + 40), (1052, hy1 - 40)], color=(50, 72, 90), hi=(150, 178, 198), width=7)

    # ---------------- CORREDOR DE ACESSO (02) + PORTA LESTE ---------------
    kr_x0, kr_y0, kr_x1, kr_y1 = 64, 1332, 1008, 1506
    wide_frame(pen, kr_x0, kr_y0, kr_x1, kr_y1, r=12, thick=14, light=(166, 186, 204))
    p_grad(pen, kr_x0 + 4, kr_y0 + 4, kr_x1 - 4, kr_y1 - 4, (11, 28, 42), (26, 56, 70), horiz=True)
    for yy in (kr_y0 + 48, kr_y0 + 100, kr_y0 + 138):
        pen.line([(kr_x0 + 12, yy), (kr_x1 - 12, yy)], fill=rgba((92, 146, 164), 0.35), width=2)
    # setas amarelas apontando para a esquerda (rota de entrada -> salao)
    for ax in (880, 760, 640, 520, 400, 280, 170):
        ay = kr_y0 + 86
        pen.poly([(ax + 28, ay), (ax - 22, ay), (ax - 4, ay - 26)], fill=rgba(AMBER, 0.95))
        pen.poly([(ax + 28, ay + 8), (ax - 22, ay + 8), (ax - 4, ay + 34)], fill=rgba((255, 210, 120), 0.5))
    wide_pipe(pen, [(kr_x0 + 10, kr_y0 + 20), (kr_x1 - 20, kr_y0 + 20)], width=8)
    wide_pipe(pen, [(kr_x0 + 10, kr_y0 + 34), (kr_x1 - 110, kr_y0 + 34)], color=(58, 78, 96), width=5)
    # caixotes
    for (bx, by, bw, bh) in [(470, kr_y1 - 46, 54, 30), (380, kr_y1 - 40, 40, 24), (880, kr_y1 - 44, 34, 28)]:
        pen.rrect(bx, by, bx + bw, by + bh, 4, fill=rgba((44, 62, 78), 1), outline=rgba((122, 148, 166), 0.8), width=2)
        pen.line([(bx + 6, by + bh * 0.45), (bx + bw - 6, by + bh * 0.45)], fill=rgba((18, 30, 42), 0.9), width=2)
    # rotulo do corredor
    pen.rrect(kr_x0 + 20, kr_y1 + 12, kr_x0 + 340, kr_y1 + 42, 6, fill=rgba((5, 14, 22), 0.88), outline=rgba(AMBER, 0.55), width=1.6)
    pen.text(kr_x0 + 34, kr_y1 + 27, '02  CORREDOR DE ACESSO  ·  12 m', FONT_MONO, 16, rgba((255, 222, 160), 0.96), anchor='lm', spacing=1.2)

    # parede/fachada leste e porta (vao na lateral direita)
    pen.rect(1006, 1250, 1026, 1350, fill=rgba((32, 48, 64), 1), outline=rgba((120, 146, 166), 0.9), width=2.5)
    pen.rect(1006, 1490, 1026, 1580, fill=rgba((32, 48, 64), 1), outline=rgba((120, 146, 166), 0.9), width=2.5)
    pen.rect(1002, 1362, 1030, 1374, fill=rgba((22, 32, 44), 1), outline=rgba((150, 176, 194), 0.9), width=2)
    pen.rect(1002, 1474, 1030, 1486, fill=rgba((22, 32, 44), 1), outline=rgba((150, 176, 194), 0.9), width=2)
    pen.rect(1006, 1374, 1018, 1474, fill=rgba((54, 74, 92), 1), outline=rgba((140, 166, 184), 0.9), width=2)
    pen.rect(1020, 1374, 1028, 1474, fill=rgba((170, 222, 240), 0.95))
    pen.hazard(1001, 1374, 1007, 1474, step=9, c1=rgba(AMBER, 0.9), c2=rgba((16, 24, 34), 1), horiz=False)
    pen.hazard(1028, 1374, 1034, 1474, step=9, c1=rgba(AMBER, 0.9), c2=rgba((16, 24, 34), 1), horiz=False)
    pen.rrect(1038, 1344, 1074, 1364, 4, fill=rgba((6, 16, 24), 0.88), outline=rgba(CYAN, 0.6), width=1.4)
    pen.text(1056, 1354, 'ENTRADA', FONT_MONO, 9, rgba((190, 240, 255), 0.95), anchor='mm', spacing=0.8)

    # ---------------- ROBOTICA (05) (rodape esquerdo) -----------------------
    rx0, ry0, rx1, ry1 = 64, 1580, 628, 1868
    wide_frame(pen, rx0, ry0, rx1, ry1, r=14, thick=14, light=(160, 172, 188))
    p_grad(pen, rx0 + 4, ry0 + 4, rx1 - 4, ry1 - 4, (10, 20, 34), (17, 32, 48))
    for yy in range(ry0 + 66, ry1, 50):
        pen.line([(rx0 + 8, yy), (rx1 - 8, yy)], fill=rgba((92, 110, 134), 0.25), width=1.5)
    for xx in range(rx0 + 50, rx1, 58):
        pen.line([(xx, ry0 + 8), (xx, ry1 - 8)], fill=rgba((92, 110, 134), 0.18), width=1.3)
    pen.rrect(rx0 + 18, ry0 + 16, rx0 + 240, ry0 + 46, 6, fill=rgba((12, 16, 24), 0.9), outline=rgba(AMBER, 0.55), width=1.6)
    pen.text(rx0 + 30, ry0 + 31, '05  ROBOTICA', FONT_MONO, 18, rgba((255, 224, 168), 0.97), anchor='lm', spacing=1.6)
    # bancada/monitor
    pen.rrect(rx0 + 30, ry0 + 66, rx0 + 162, ry0 + 146, 7, fill=rgba((22, 36, 52), 1), outline=rgba((112, 134, 156), 0.8), width=2)
    pen.rrect(rx0 + 46, ry0 + 80, rx0 + 146, ry0 + 128, 5, fill=rgba((4, 16, 24), 1), outline=rgba(AMBER, 0.5), width=1.8)
    pen.line([(rx0 + 58, ry0 + 96), (rx0 + 84, ry0 + 96), (rx0 + 96, ry0 + 112), (rx0 + 124, ry0 + 112)], fill=rgba(AMBER_HI, 0.75), width=3)
    pen.line([(rx0 + 58, ry0 + 118), (rx0 + 108, ry0 + 118)], fill=rgba(CYAN, 0.55), width=2.4)
    # braco robotico e corpo do Projeto Icaro
    wide_robot_arm(pen, rx0 + 470, ry0 + 150, scale=1.28)
    wide_robot_body(pen, rx0 + 236, ry0 + 188, scale=1.32)
    pen.diamond(rx0 + 456, ry0 + 78, 20, fill=rgba((10, 22, 32), 0.95), outline=rgba(AMBER, 0.95), width=3)
    pen.text(rx0 + 456, ry0 + 78, 'B', FONT_BOLD, 22, rgba(AMBER_HI, 0.98), anchor='mm')
    # fios e engrenagens
    pen.line([(rx0 + 80, ry1 - 32), (rx0 + 140, ry1 - 18), (rx0 + 190, ry1 - 40), (rx0 + 240, ry1 - 22)], fill=rgba(AMBER, 0.55), width=3)
    for gx, gy, gr in [(rx0 + 360, ry1 - 40, 22), (rx0 + 420, ry1 - 48, 14), (rx0 + 456, ry1 - 34, 10)]:
        pen.circle(gx, gy, gr, fill=rgba((22, 36, 52), 1), outline=rgba((158, 178, 196), 0.8), width=3)
        pen.circle(gx, gy, gr * 0.35, fill=rgba((8, 16, 26), 1), outline=rgba((158, 178, 196), 0.7), width=2)

    # ---------------- EXTERIOR (rodape direito): geleira e neve -------------
    ex0, ey0, ex1, ey1 = 650, 1580, 1016, 1868
    pen.rrect(ex0, ey0, ex1, ey1, 16, fill=rgba((8, 24, 40), 0.85), outline=rgba((110, 166, 196), 0.5), width=3)
    pen.poly([(ex0 + 10, ey0 + 120), (ex1 - 12, ey0 + 70), (ex1 - 12, ey1 - 12), (ex0 + 10, ey1 - 12)], fill=rgba((16, 40, 60), 0.9))
    pen.poly([(ex0 + 10, ey0 + 120), (ex1 - 12, ey0 + 70), (ex1 - 12, ey0 + 112), (ex0 + 10, ey0 + 156)], fill=rgba((176, 218, 238), 0.55))
    pen.poly([(ex0 + 10, ey1 - 80), (ex1 - 12, ey1 - 96), (ex1 - 12, ey1 - 12), (ex0 + 10, ey1 - 12)], fill=rgba((204, 234, 248), 0.75))
    # mastro/antena e cerca
    pen.line([(ex0 + 240, ey1 - 84), (ex0 + 240, ey0 + 76)], fill=rgba((64, 86, 104), 1), width=6)
    pen.line([(ex0 + 240, ey0 + 86), (ex0 + 292, ey0 + 112)], fill=rgba((64, 86, 104), 1), width=4)
    pen.circle(ex0 + 240, ey0 + 72, 7, fill=rgba(CYAN, 0.9))
    pen.circle(ex0 + 240, ey0 + 72, 14, outline=rgba(CYAN, 0.35), width=2)
    for rx in range(ex0 + 40, ex1 - 30, 46):
        yy = ey0 + 196 - (rx - ex0) * 0.06
        pen.line([(rx, yy), (rx, yy + 44)], fill=rgba((94, 120, 140), 0.85), width=4)
    pen.line([(ex0 + 30, ey0 + 194), (ex1 - 34, ey0 + 164)], fill=rgba((118, 146, 166), 0.85), width=4)
    # pingentes na borda superior
    rng = random.Random(77)
    for _ in range(10):
        ix = rng.uniform(ex0 + 20, ex1 - 20); il = rng.uniform(18, 54)
        pen.poly([(ix - 6, ey0 + 2), (ix + 6, ey0 + 2), (ix + rng.uniform(-2, 2), ey0 + 2 + il)], fill=rgba((190, 230, 246), 0.55))

    # ---------------- gelo no topo e na base ---------------------------------
    pen.poly([(0, 122), (120, 96), (300, 110), (520, 78), (760, 98), (980, 72), (1080, 92), (1080, 0), (0, 0)], fill=rgba((6, 22, 38), 0.92))
    pen.poly([(0, 122), (120, 96), (300, 110), (520, 78), (760, 98), (980, 72), (1080, 92), (1080, 132), (0, 138)], fill=rgba((170, 214, 236), 0.42))
    # base de gelo sob tudo
    pen.poly([(0, 1892), (90, 1870), (540, 1884), (700, 1868), (1080, 1880), (1080, 1920), (0, 1920)], fill=rgba((8, 26, 42), 0.95))
    rng = random.Random(91)
    for _ in range(20):
        ix = rng.uniform(20, 1060); iw = rng.uniform(22, 56); il = rng.uniform(18, 74)
        base_y = 1884 + rng.uniform(-8, 12)
        pen.poly([(ix - iw / 2, base_y), (ix + iw / 2, base_y), (ix + rng.uniform(-8, 8), base_y - il)], fill=rgba((28, 72, 98), 0.85), outline=rgba((110, 180, 210), 0.35), width=1.5)

    base = comp_pen(base, pen)

    # ---------------- luzes e atmosfera --------------------------------------
    base = paste_glow(base, 560, 322, 420, 190, CYAN, 0.26, 2.0)
    base = paste_glow(base, 360, 1690, 320, 200, AMBER, 0.20, 2.0)
    base = paste_glow(base, 840, 1418, 300, 120, (255, 224, 168), 0.22, 1.8)
    base = paste_glow(base, 1016, 1424, 130, 130, (190, 244, 255), 0.85, 1.8)
    beam = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(beam)
    bd.polygon([(1008, 1376), (1008, 1472), (70, 1360), (70, 1440)], fill=(190, 236, 255, 38))
    bd.polygon([(1008, 1400), (1008, 1452), (80, 1390), (80, 1428)], fill=(220, 246, 255, 44))
    beam = beam.filter(ImageFilter.GaussianBlur(14))
    base = comp_screen(base, beam)
    base = paste_glow(base, 350, 203, 46, 46, AMBER, 0.20, 2.0)
    base = paste_glow(base, 520, 1658, 46, 46, AMBER, 0.20, 2.0)

    snow = Pen((W, H))
    rng = random.Random(223)
    for _ in range(170):
        x = rng.uniform(0, W); y = rng.uniform(0, H)
        r = rng.uniform(0.7, 2.6)
        snow.circle(x, y, r, fill=rgba((220, 242, 255), rng.uniform(0.10, 0.42)))
    for _ in range(30):
        x = rng.uniform(660, 1016); y = rng.uniform(1600, 1860); ln = rng.uniform(20, 64)
        snow.line([(x, y), (x - ln, y + ln * 0.35)], fill=rgba((226, 246, 255), rng.uniform(0.10, 0.34)), width=rng.uniform(1.0, 2.2))
    base = comp_pen(base, snow)

    base = snow_drift(base, 0, 1080, 136, 26, 14, color=(220, 242, 252), shade_col=(42, 92, 126), depth=12)
    base = snow_drift(base, 0, 1080, 1920, 64, 19, color=(22, 58, 84), shade_col=(4, 14, 26))

    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    dx = (xs - W / 2) / (W / 2); dy = (ys - H / 2) / (H / 2)
    vig = np.clip((dx * dx * 0.5 + dy * dy * 0.55) - 0.6, 0, 1) * 0.5
    arr = np.asarray(base, dtype=np.float32) * (1 - vig[..., None])
    base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')
    return base


def lobby_art():
    """Fachada externa do laboratorio na geleira (fundo do lobby, 1920x1080)."""
    W, H = 1920, 1080
    base = vgrad(W, H, [(0.0, (3, 8, 16)), (0.35, (7, 22, 38)), (0.7, (10, 30, 48)), (1.0, (4, 14, 24))])
    base = add_noise_layer(base, 511, strength=0.14, base=6, octaves=5, tint=(82, 160, 200))
    # aurora fria bem discreta no ceu
    base = paste_glow(base, 420, 170, 620, 190, (40, 150, 170), 0.20, 1.8)
    base = paste_glow(base, 1420, 140, 560, 170, (70, 110, 210), 0.16, 2.0)

    pen = Pen((W, H))
    # estrelas
    rng = random.Random(601)
    for _ in range(90):
        x = rng.uniform(0, W); y = rng.uniform(0, 430); r = rng.uniform(0.6, 1.9)
        pen.circle(x, y, r, fill=rgba((206, 236, 255), rng.uniform(0.25, 0.8)))

    # paredao de geleira ao fundo (silhuetas em camadas)
    pen.poly([(0, 560), (120, 470), (280, 520), (420, 380), (600, 470), (760, 420), (900, 500), (1040, 440), (1180, 520), (1320, 420), (1500, 510), (1670, 440), (1800, 500), (1920, 460), (1920, 1080), (0, 1080)], fill=rgba((12, 36, 56), 0.9))
    pen.poly([(0, 620), (180, 560), (330, 610), (520, 500), (700, 590), (900, 540), (1120, 640), (1320, 560), (1540, 640), (1740, 580), (1920, 620), (1920, 1080), (0, 1080)], fill=rgba((16, 44, 66), 0.92))
    # facetas de gelo
    rng = random.Random(602)
    for _ in range(30):
        x = rng.uniform(0, W); y = rng.uniform(420, 760); w = rng.uniform(30, 100); h = rng.uniform(30, 90)
        pen.poly([(x, y), (x + w, y + rng.uniform(-18, 12)), (x + w * 0.7, y + h), (x - w * 0.15, y + h * 0.62)], fill=rgba(rng.choice([(38, 86, 116), (22, 60, 86), (56, 110, 140)]), rng.uniform(0.16, 0.32)))

    # macico de gelo onde o laboratorio esta embutido (centro/direita)
    pen.poly([(380, 1080), (430, 760), (540, 600), (700, 520), (880, 500), (1040, 470), (1260, 490), (1440, 470), (1600, 560), (1700, 760), (1740, 1080)], fill=rgba((24, 58, 84), 1))
    pen.poly([(540, 600), (700, 520), (880, 500), (1040, 470), (1260, 490), (1440, 470), (1600, 560), (1460, 640), (1240, 590), (1040, 640), (860, 590), (700, 660)], fill=rgba((58, 112, 144), 0.75))
    pen.poly([(540, 600), (700, 520), (880, 500), (1040, 470), (1260, 490), (1440, 470), (1600, 560)], fill=rgba((150, 204, 230), 0.38))
    # paredes laterais de gelo em primeiro plano (enquadramento)
    pen.poly([(0, 0), (150, 0), (220, 250), (170, 560), (240, 860), (320, 1080), (0, 1080)], fill=rgba((6, 20, 34), 0.96))
    pen.poly([(0, 0), (150, 0), (192, 150), (120, 330), (170, 560), (100, 760), (0, 800)], fill=rgba((26, 66, 94), 0.55))
    pen.poly([(1920, 0), (1790, 0), (1740, 220), (1800, 520), (1720, 800), (1660, 1080), (1920, 1080)], fill=rgba((6, 20, 34), 0.96))
    pen.poly([(1920, 0), (1790, 0), (1750, 180), (1820, 360), (1760, 600), (1840, 760), (1920, 800)], fill=rgba((26, 66, 94), 0.55))

    # ---------------- fachada do laboratorio --------------------------------
    fx0, fy0, fx1, fy1 = 560, 430, 1400, 880
    # bloco de concreto/aco embutido no gelo
    pen.rrect(fx0 - 26, fy0 - 22, fx1 + 26, fy1 + 20, 26, fill=rgba((6, 14, 24), 0.92))
    pen.rrect(fx0 - 12, fy0 - 10, fx1 + 12, fy1 + 8, 20, fill=rgba((56, 76, 94), 1), outline=rgba((150, 174, 192), 0.65), width=3)
    pen.rrect(fx0 + 2, fy0 + 4, fx1 - 2, fy1 - 8, 14, fill=rgba((18, 30, 44), 1), outline=rgba((8, 16, 24), 0.95), width=3)
    # faixa de topo e janelas escuras (sem luz interna; so reflexo de gelo)
    pen.rect(fx0 + 40, fy0 + 26, fx1 - 40, fy0 + 46, fill=rgba((10, 22, 34), 1), outline=rgba((96, 122, 142), 0.6), width=2)
    for wx in range(fx0 + 70, fx1 - 130, 130):
        pen.rrect(wx, fy0 + 88, wx + 86, fy0 + 178, 6, fill=rgba((4, 12, 20), 1), outline=rgba((98, 124, 144), 0.75), width=2.5)
        pen.line([(wx + 10, fy0 + 100), (wx + 36, fy0 + 100)], fill=rgba((150, 200, 224), 0.30), width=3)
        # caixilho cruzado e gelo nos cantos
        pen.line([(wx + 43, fy0 + 88), (wx + 43, fy0 + 178)], fill=rgba((48, 68, 86), 0.9), width=3)
        pen.line([(wx, fy0 + 133), (wx + 86, fy0 + 133)], fill=rgba((48, 68, 86), 0.9), width=3)
        pen.poly([(wx + 2, fy0 + 176), (wx + 26, fy0 + 152), (wx + 44, fy0 + 176)], fill=rgba((132, 188, 216), 0.28))
    # dutos, antena e placa
    wide_pipe(pen, [(fx0 - 30, fy0 - 30), (fx0 + 250, fy0 - 30), (fx0 + 250, fy0 - 2)], color=(64, 84, 102), hi=(176, 198, 214), width=12)
    wide_pipe(pen, [(fx1 + 26, fy0 + 120), (fx1 + 78, fy0 + 120), (fx1 + 78, fy0 + 320)], color=(64, 84, 102), hi=(176, 198, 214), width=12)
    pen.line([(fx0 + 130, fy0 - 10), (fx0 + 130, fy0 - 210)], fill=rgba((74, 96, 114), 1), width=7)
    pen.line([(fx0 + 130, fy0 - 190), (fx0 + 186, fy0 - 160)], fill=rgba((74, 96, 114), 1), width=5)
    pen.line([(fx0 + 130, fy0 - 150), (fx0 + 82, fy0 - 122)], fill=rgba((74, 96, 114), 1), width=5)
    pen.circle(fx0 + 130, fy0 - 214, 9, fill=rgba(RED, 0.9))
    pen.circle(fx0 + 130, fy0 - 214, 20, outline=rgba(RED, 0.35), width=3)
    # letreiro LABORATORIO
    pen.rrect(fx0 + 340, fy0 + 24, fx1 - 100, fy0 + 72, 8, fill=rgba((6, 16, 26), 0.96), outline=rgba(CYAN, 0.5), width=2.5)
    pen.text(fx0 + 362, fy0 + 48, 'LABORATORIO ABANDONADO', FONT_DISPLAY, 27, rgba((206, 242, 255), 0.95), anchor='lm', spacing=3.5)
    # tubulacao exposta e paineis
    wide_pipe(pen, [(fx0 + 30, fy1 - 66), (fx0 + 330, fy1 - 66)], color=(72, 92, 110), hi=(170, 192, 210), width=12)
    wide_pipe(pen, [(fx1 - 330, fy1 - 92), (fx1 - 30, fy1 - 92)], color=(72, 92, 110), hi=(170, 192, 210), width=9)

    # portal da entrada (porta blindada dupla, entreaberta com fresta de luz)
    dx0, dy0, dx1, dy1 = fx0 + 356, fy0 + 230, fx0 + 602, fy1 - 40
    dcx, dcy = (dx0 + dx1) / 2, (dy0 + dy1) / 2
    pen.rrect(dx0 - 30, dy0 - 30, dx1 + 30, dy1 + 22, 16, fill=rgba((10, 18, 28), 1), outline=rgba((156, 184, 204), 0.85), width=4)
    pen.rrect(dx0 - 16, dy0 - 16, dx1 + 16, dy1 + 8, 12, fill=rgba((46, 64, 82), 1))
    # folhas da porta
    pen.rrect(dx0, dy0, dcx - 5, dy1, 6, fill=rgba((30, 48, 64), 1), outline=rgba((128, 154, 174), 0.8), width=3)
    pen.rrect(dcx + 5, dy0, dx1, dy1, 6, fill=rgba((30, 48, 64), 1), outline=rgba((128, 154, 174), 0.8), width=3)
    # fresta de luz externa/portal
    pen.rect(dcx - 5, dy0 + 2, dcx + 5, dy1 - 2, fill=rgba((214, 248, 255), 0.96))
    # detalhes das folhas: paineis e faixas de perigo
    for sx0, sx1 in [(dx0 + 18, dcx - 26), (dcx + 26, dx1 - 18)]:
        pen.rrect(sx0, dy0 + 26, sx1, dy0 + 128, 6, fill=rgba((10, 22, 34), 1), outline=rgba(CYAN, 0.45), width=2.5)
        pen.rrect(sx0 + 10, dy1 - 78, sx1 - 10, dy1 - 28, 4, fill=rgba((8, 18, 28), 0.9), outline=rgba((96, 122, 142), 0.6), width=2)
    pen.hazard(dx0 + 4, dy0 + 4, dx1 - 4, dy0 + 18, step=14, c1=rgba(AMBER, 0.95), c2=rgba((14, 22, 32), 1), horiz=True)
    pen.hazard(dx0 + 4, dy1 - 18, dx1 - 4, dy1 - 4, step=14, c1=rgba(AMBER, 0.95), c2=rgba((14, 22, 32), 1), horiz=True)
    # batentes hachurados verticais
    pen.hazard(dx0 - 14, dy0 - 8, dx0 - 3, dy1 + 2, step=14, c1=rgba(AMBER, 0.92), c2=rgba((16, 24, 34), 1), horiz=False)
    pen.hazard(dx1 + 3, dy0 - 8, dx1 + 14, dy1 + 2, step=14, c1=rgba(AMBER, 0.92), c2=rgba((16, 24, 34), 1), horiz=False)
    # placa ENTRADA LESTE
    pen.rrect(dcx - 104, dy1 + 26, dcx + 104, dy1 + 58, 6, fill=rgba((6, 16, 26), 0.96), outline=rgba(CYAN, 0.6), width=2.2)
    pen.text(dcx, dy1 + 42, 'ENTRADA LESTE', FONT_MONO, 17, rgba((200, 242, 255), 0.95), anchor='mm', spacing=3.0)

    # neve acumulada no topo do bloco e rampa na base
    pen.poly([(fx0 - 20, fy0 - 6), (fx0 + 60, fy0 - 44), (fx0 + 230, fy0 - 30), (fx0 + 420, fy0 - 52), (fx0 + 640, fy0 - 30), (fx1 + 16, fy0 - 4), (fx0 - 20, fy0 + 2)], fill=rgba((206, 234, 248), 0.88))
    pen.poly([(dcx - 190, fy1 + 30), (dcx - 60, fy1 - 12), (dcx + 160, fy1 - 6), (dcx + 280, fy1 + 36)], fill=rgba((176, 214, 236), 0.8))
    base = comp_pen(base, pen)

    # ---------------- luzes --------------------------------------------------
    base = paste_glow(base, dcx, dcy, 320, 300, (170, 236, 255), 0.55, 1.8)
    base = paste_glow(base, dcx, dcy + 20, 110, 190, (210, 248, 255), 0.85, 1.6)
    base = paste_glow(base, fx0 + 130, fy0 - 214, 42, 42, RED, 0.42, 2.0)
    base = paste_glow(base, fx0 + 470, fy0 + 48, 280, 70, CYAN, 0.16, 2.0)
    # feixe suave saindo da fresta da porta para a neve (esquerda/baixo)
    beam = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(beam)
    bd.polygon([(dcx - 4, dy0 + 10), (dcx + 6, dy0 + 10), (dcx - 260, fy1 + 120), (dcx - 330, fy1 + 30)], fill=(190, 238, 255, 40))
    bd.polygon([(dcx - 4, dy1 - 10), (dcx + 6, dy1 - 10), (dcx - 240, fy1 + 150), (dcx - 300, fy1 + 80)], fill=(210, 246, 255, 42))
    beam = beam.filter(ImageFilter.GaussianBlur(16))
    base = comp_screen(base, beam)

    # neve/rajadas de nevasca atravessando a cena
    snow = Pen((W, H))
    rng = random.Random(701)
    for _ in range(70):
        x = rng.uniform(-20, W + 40); y = rng.uniform(0, H); ln = rng.uniform(30, 130)
        snow.line([(x, y), (x - ln, y + ln * 0.36)], fill=rgba((226, 246, 255), rng.uniform(0.07, 0.28)), width=rng.uniform(1.0, 2.6))
    for _ in range(160):
        x = rng.uniform(0, W); y = rng.uniform(0, H); r = rng.uniform(0.8, 2.8)
        snow.circle(x, y, r, fill=rgba((230, 246, 255), rng.uniform(0.18, 0.55)))
    base = comp_pen(base, snow)

    base = snow_drift(base, -20, W + 20, 920, 70, 31, color=(212, 236, 250), shade_col=(80, 130, 164))
    base = snow_drift(base, -20, W + 20, 1085, 96, 37, color=(190, 226, 246), shade_col=(28, 68, 98))
    base = snow_drift(base, -20, W + 20, 60, 46, 39, color=(180, 218, 240), shade_col=(14, 44, 68))

    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    dx = (xs - W / 2) / (W / 2); dy = (ys - H / 2) / (H / 2)
    vig = np.clip((dx * dx * 0.55 + dy * dy * 0.65) - 0.42, 0, 1) * 0.68
    arr = np.asarray(base, dtype=np.float32) * (1 - vig[..., None])
    base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')
    return base


# =========================================================================
# EXTERIOR DA GELEIRA (artes de partida) — o laboratorio em si (salao 15x13,
# ala leste, porta e luzes) e desenhado pelo cliente (MapFx) ancorado no
# retangulo real da arena; estas artes mostram a geleira ao redor por inteiro:
# campo de neve, paredoes de gelo, fendas, pinheiros, aurora e instalacoes
# externas do laboratorio.
# =========================================================================

def snow_pine(pen, x, y, h, seed=0):
    """Pinheiro coberto de neve (silhueta estilizada, base em y)."""
    rng = random.Random(seed)
    w = h * rng.uniform(0.40, 0.52)
    pen.ellipse(x - w * 0.55, y - 5, x + w * 0.55, y + 7, fill=rgba((3, 12, 22), 0.5))
    pen.poly([(x - w * 0.065, y), (x + w * 0.065, y), (x + w * 0.05, y - h * 0.84), (x - w * 0.05, y - h * 0.84)], fill=rgba((30, 42, 54), 1))
    c_dark = rng.choice([(11, 38, 58), (15, 46, 68), (18, 54, 78)])
    tiers = 4
    for i in range(tiers):
        f0 = i / tiers
        yb = y - h * (0.14 + f0 * 0.64)
        yt = y - h * (0.14 + (i + 1) / tiers * 0.64) - h * 0.16
        tw = w * (1.0 - f0 * 0.64)
        pen.poly([(x - tw / 2, yb), (x + tw / 2, yb), (x + rng.uniform(-2, 2), yt)], fill=rgba(c_dark, 0.97))
        pen.poly([(x - tw / 2, yb), (x, yb), (x, yt)], fill=rgba(mixc(c_dark, (112, 178, 212), 0.42), 0.9))
        pen.line([(x, yt + 2), (x + tw * 0.43, yb - 2)], fill=rgba((198, 232, 248), 0.62), width=max(1.2, h * 0.022))
        pen.line([(x - tw * 0.40, yb - 3), (x + tw * 0.30, yb - 3)], fill=rgba((222, 244, 254), 0.34), width=max(1.0, h * 0.014))
    pen.poly([(x, y - h), (x - w * 0.10, y - h * 0.84), (x + w * 0.10, y - h * 0.84)], fill=rgba((218, 242, 254), 0.9))
    pen.poly([(x, y - h), (x, y - h * 0.84), (x + w * 0.10, y - h * 0.84)], fill=rgba((150, 206, 236), 0.8))


def crevasse(pen, x, y, length, ang, width, seed=0):
    """Fenda de gelo: poligono escuro com bordas irregulares e brilho interno."""
    rng = random.Random(seed)
    n = 10
    ca, sa = math.cos(ang), math.sin(ang)
    nx, ny = -sa, ca
    top, bot, mid = [], [], []
    for i in range(n + 1):
        t = i / n
        taper = math.sin(math.pi * t) ** 0.65
        wob = rng.uniform(-0.32, 0.32) * width * taper
        w = width * taper * rng.uniform(0.55, 1.0)
        cx = x + ca * t * length + nx * wob
        cy = y + sa * t * length + ny * wob
        top.append((cx + nx * w, cy + ny * w))
        bot.append((cx - nx * w, cy - ny * w))
        if 0 < i < n:
            mid.append((cx + nx * w * rng.uniform(-0.25, 0.25), cy + ny * w * rng.uniform(-0.25, 0.25)))
    pen.poly(top + bot[::-1], fill=rgba((2, 9, 18), 0.94))
    if len(mid) >= 2:
        pen.line(mid, fill=rgba((30, 108, 144), 0.55), width=max(1.2, width * 0.26))
    pen.line(top, fill=rgba((180, 226, 246), 0.58), width=max(1.2, width * 0.15))
    pen.line(bot, fill=rgba((86, 148, 184), 0.36), width=max(1.0, width * 0.11))


def ext_pipe(pen, pts, width=10, col=(56, 82, 102), hi=(176, 206, 226)):
    wide_pipe(pen, pts, color=col, hi=hi, width=width)
    for (x, y) in pts:
        r = width * 0.62
        pen.circle(x, y, r, fill=rgba((28, 44, 60), 1), outline=rgba((152, 178, 198), 0.75), width=1.5)
        pen.circle(x, y, r * 0.36, fill=rgba(hi, 0.62))


def ext_crate(pen, x, y, w, h, snow=True):
    pen.rect(x, y, x + w, y + h, fill=rgba((40, 58, 76), 1), outline=rgba((132, 158, 178), 0.85), width=1.6)
    pen.line([(x, y + h * 0.36), (x + w, y + h * 0.36)], fill=rgba((22, 34, 48), 0.9), width=1.4)
    pen.line([(x + w * 0.5, y), (x + w * 0.5, y + h * 0.36)], fill=rgba((22, 34, 48), 0.8), width=1.3)
    pen.line([(x + 3, y + 3), (x + w - 3, y + 3)], fill=rgba((160, 200, 224), 0.3), width=1.2)
    if snow:
        pen.poly([(x - 2, y + 1), (x + w * 0.25, y - 5), (x + w * 0.7, y - 3), (x + w + 2, y + 1)], fill=rgba((214, 238, 250), 0.85))


def ext_tank(pen, x, y, r, h, col=(62, 88, 108), hi=(172, 204, 224)):
    """Tanque/cilindro vertical (vista lateral) com cúpula e neve no topo."""
    pen.rrect(x - r, y - h, x + r, y, min(r * 0.55, 9), fill=rgba(col, 1), outline=rgba((12, 22, 34), 0.95), width=2)
    pen.ellipse(x - r, y - h - r * 0.34, x + r, y - h + r * 0.34, fill=rgba(mixc(col, hi, 0.25), 1), outline=rgba((12, 22, 34), 0.9), width=1.6)
    pen.line([(x - r * 0.55, y - h + 4), (x - r * 0.55, y - 6)], fill=rgba(hi, 0.35), width=max(2, r * 0.16))
    pen.line([(x - r + 2, y - h * 0.62), (x + r - 2, y - h * 0.62)], fill=rgba((18, 30, 44), 0.75), width=2)
    pen.line([(x - r + 2, y - h * 0.30), (x + r - 2, y - h * 0.30)], fill=rgba((18, 30, 44), 0.75), width=2)
    pen.poly([(x - r * 0.9, y - h - r * 0.14), (x - r * 0.2, y - h - r * 0.62), (x + r * 0.5, y - h - r * 0.5), (x + r * 0.94, y - h - r * 0.1)], fill=rgba((216, 240, 252), 0.9))


def ext_tower(pen, x, y, h, w=26, beacon=(255, 110, 104)):
    """Torre de comunicacao em trelica, com luz de topo."""
    legs = [(x - w * 0.5, y), (x + w * 0.5, y), (x + w * 0.12, y - h), (x - w * 0.12, y - h)]
    pen.line([legs[0], legs[3]], fill=rgba((80, 104, 124), 1), width=3.2)
    pen.line([legs[1], legs[2]], fill=rgba((80, 104, 124), 1), width=3.2)
    pen.line([legs[0], legs[2]], fill=rgba((64, 86, 104), 0.9), width=2)
    pen.line([legs[1], legs[3]], fill=rgba((64, 86, 104), 0.9), width=2)
    steps = 5
    for i in range(1, steps):
        t = i / steps
        yl = y - h * t
        xl = x - w * 0.5 * (1 - t * 0.76)
        xr = x + w * 0.5 * (1 - t * 0.76)
        pen.line([(xl, yl), (xr, yl)], fill=rgba((96, 120, 140), 0.9), width=1.8)
        pen.line([(xl, yl), (x + w * 0.5 * (1 - (t + 1 / steps) * 0.76), y - h * (t + 1 / steps))], fill=rgba((76, 100, 120), 0.7), width=1.4)
    pen.line([(x - w * 0.36, y), (x - w * 1.4, y + 8)], fill=rgba((100, 124, 144), 0.45), width=1.3)
    pen.line([(x + w * 0.36, y), (x + w * 1.4, y + 8)], fill=rgba((100, 124, 144), 0.45), width=1.3)
    pen.line([(x, y - h), (x, y - h - 26)], fill=rgba((90, 112, 132), 1), width=2.6)
    pen.circle(x, y - h - 28, 4.2, fill=rgba(beacon, 0.95))
    pen.circle(x, y - h - 28, 10, outline=rgba(beacon, 0.35), width=1.6)
    pen.poly([(x - w * 0.16, y - h + 2), (x - w * 0.22, y - h * 0.82), (x + w * 0.22, y - h * 0.82), (x + w * 0.16, y - h + 2)], fill=rgba((196, 226, 242), 0.5))


def ice_ridge(pen, W, y_base, amp, seed, col_far=(10, 34, 54), col_near=(18, 52, 78), snow=True):
    """Paredao de geleira no horizonte: duas camadas de picos facetados."""
    rng = random.Random(seed)
    for layer in (0, 1):
        pts = [(-20, y_base + 80)]
        x = -20
        step = rng.uniform(55, 110) if layer == 0 else rng.uniform(38, 76)
        base_y = y_base - (24 if layer else 0)
        while x < W + 40:
            x += step * rng.uniform(0.7, 1.25)
            peak = base_y - rng.uniform(0.35, 1.0) * amp * (1.0 if layer == 0 else 0.72)
            pts.append((x, peak))
            x += step * rng.uniform(0.55, 0.95)
            pts.append((x, base_y - rng.uniform(0.0, 0.22) * amp))
            step = rng.uniform(52, 104) if layer == 0 else rng.uniform(36, 70)
        pts += [(W + 40, y_base + 80)]
        c = col_far if layer == 0 else col_near
        pen.poly(pts, fill=rgba(c, 0.96))
        if snow:
            # facetas iluminadas nos picos
            for i in range(1, len(pts) - 2, 2):
                px, py = pts[i]
                nx2, ny2 = pts[i + 1]
                if ny2 - py < 8:
                    continue
                pen.poly([(px, py), (nx2, ny2), (px + (nx2 - px) * 0.34, ny2 + 8)], fill=rgba((156, 206, 234), 0.34 if layer == 0 else 0.42))
                pen.line([(px, py), (px + (nx2 - px) * 0.28, ny2 - 2)], fill=rgba((208, 236, 250), 0.5 if layer == 0 else 0.62), width=2 if layer == 0 else 2.6)


def aurora_glow(base, W, H, bands, seed=0):
    for (cx, cy, rx, ry, col, strength) in bands:
        base = paste_glow(base, cx * W, cy * H, rx * W, ry * H, col, strength, 1.8)
    return base


def glacier_wide_art():
    W, H = 2048, 864
    # ceu/aurora no topo e campo de gelo azul profundo na base
    base = draw_ice_bg(W, H, seed=171, stops=[
        (0.0, (4, 13, 26)), (0.14, (10, 32, 52)), (0.42, (18, 60, 90)),
        (0.72, (15, 52, 80)), (1.0, (5, 20, 36))])
    base = add_noise_layer(base, 172, strength=0.17, base=6, octaves=5, tint=(112, 190, 226))
    # campo de neve: manchas claras (fbm) com faixa mais forte no vale
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    field = fbm_np(W, H, 173, base=4, octaves=4)
    band = 0.42 + 0.58 * np.exp(-(((ys - (470 + (xs - W / 2) * 0.08)) / 250.0) ** 2))
    snowmask = np.clip((field - 0.40) * 2.3, 0, 1) * band * 0.62
    arr = np.asarray(base, dtype=np.float32)
    arr = arr + (np.array([132, 180, 208], dtype=np.float32)[None, None, :] - arr) * snowmask[..., None]
    base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')
    # manchas de neve grandes (bordas suaves) nas laterais e na faixa inferior
    for (cx, cy, rx, ry, st, sd) in [
        (170, 480, 240, 150, 0.55, 1), (330, 760, 300, 110, 0.62, 2), (640, 800, 260, 110, 0.52, 3),
        (1040, 820, 360, 100, 0.55, 4), (1420, 800, 280, 110, 0.52, 5), (1760, 720, 300, 140, 0.60, 6),
        (1900, 430, 220, 180, 0.42, 7), (560, 300, 220, 120, 0.30, 8), (1500, 300, 240, 130, 0.34, 9),
    ]:
        base = soft_snow_patch(base, cx, cy, rx, ry, strength=st, color=(196, 226, 244), seed=sd)
    # aurora fria (verde-agua e violeta) por tras dos picos
    base = aurora_glow(base, W, H, [
        (0.16, 0.10, 0.26, 0.15, (46, 186, 190), 0.34),
        (0.48, 0.06, 0.30, 0.14, (76, 132, 228), 0.28),
        (0.82, 0.10, 0.24, 0.15, (62, 176, 198), 0.30),
    ])

    pen = Pen((W, H))
    # estrelas no ceu
    rng = random.Random(811)
    for _ in range(130):
        x = rng.uniform(0, W); y = rng.uniform(0, 84); r = rng.uniform(0.6, 1.8)
        pen.circle(x, y, r, fill=rgba((214, 240, 255), rng.uniform(0.22, 0.78)))
    # paredoes de geleira no topo (horizonte)
    ice_ridge(pen, W, 92, 84, 21)
    # facetas grandes de gelo translucido
    rng = random.Random(812)
    for _ in range(30):
        x = rng.uniform(-40, W); y = rng.uniform(160, H - 60)
        w = rng.uniform(120, 320); h = rng.uniform(50, 130)
        col = rng.choice([(120, 176, 208), (40, 104, 140), (150, 200, 228), (24, 78, 110)])
        pen.poly([(x, y), (x + w * rng.uniform(0.7, 1.2), y + rng.uniform(-30, 26)),
                  (x + w * rng.uniform(0.55, 0.95), y + h), (x - w * rng.uniform(0.0, 0.25), y + h * rng.uniform(0.55, 0.95))],
                 fill=rgba(col, rng.uniform(0.05, 0.12)))
    # fendas de gelo espalhadas pelo exterior
    for (cx, cy, ln, ang, wd, sd) in [
        (36, 320, 240, 0.34, 16, 1), (120, 590, 190, -0.42, 14, 2), (292, 700, 170, 0.22, 12, 3),
        (352, 196, 150, 0.62, 11, 4), (1600, 130, 190, 0.18, 12, 5), (1716, 594, 180, -0.30, 14, 6),
        (1856, 268, 200, 0.52, 14, 7), (1968, 646, 160, 0.15, 12, 8), (760, 828, 180, 0.06, 11, 9),
        (1324, 84, 150, -0.10, 10, 10), (506, 514, 150, 0.28, 11, 11), (1632, 494, 140, 0.24, 11, 12),
    ]:
        crevasse(pen, cx, cy, ln, ang, wd, seed=sd)

    # ---- instalacoes externas do laboratorio (o lab dinamico cobre o centro)
    # dutos principais contornando a base e a lateral esquerda
    ext_pipe(pen, [(-20, 656), (210, 620), (430, 634), (600, 612)], width=11, col=(62, 88, 108))
    ext_pipe(pen, [(-20, 682), (196, 646), (360, 660), (470, 648)], width=6, col=(48, 72, 92))
    ext_pipe(pen, [(92, 858), (92, 580), (148, 512), (148, 404)], width=8, col=(56, 82, 102))
    ext_pipe(pen, [(1478, 858), (1478, 748), (1560, 712), (1700, 716)], width=9, col=(56, 82, 102))
    # tanques externos
    ext_tank(pen, 50, 442, 26, 98)
    ext_tank(pen, 112, 458, 20, 76)
    ext_tank(pen, 1962, 520, 28, 104)
    ext_tank(pen, 2012, 536, 18, 70)
    # torres de comunicacao com luzes de topo
    ext_tower(pen, 246, 330, 170, 30)
    ext_tower(pen, 1836, 310, 130, 24, beacon=(104, 226, 255))
    # modulo de suprimentos (container) a esquerda e caixotes
    pen.rrect(56, 246, 154, 296, 8, fill=rgba((34, 52, 70), 1), outline=rgba((134, 162, 184), 0.85), width=2)
    pen.line([(68, 258), (142, 258)], fill=rgba(CYAN, 0.55), width=3)
    pen.line([(68, 272), (122, 272)], fill=rgba((170, 196, 214), 0.45), width=2)
    for (bx, by, bw, bh) in [(314, 560, 44, 30), (366, 574, 30, 22), (316, 598, 28, 20), (440, 532, 34, 24)]:
        ext_crate(pen, bx, by, bw, bh)
    ext_crate(pen, 1674, 616, 46, 32)
    ext_crate(pen, 1728, 630, 34, 24)
    ext_crate(pen, 1570, 590, 30, 22)
    # tunel de gelo / portal externo a direita (rota de entrada)
    pen.poly([(1852, 568), (1882, 438), (1952, 380), (2048, 410), (2048, 628), (1866, 614)], fill=rgba((18, 52, 78), 1))
    pen.poly([(1866, 580), (1902, 468), (1962, 422), (2048, 446), (2048, 620), (1880, 606)], fill=rgba((4, 12, 22), 0.95))
    pen.poly([(1852, 568), (1882, 438), (1952, 380), (2048, 410)], fill=rgba((140, 198, 228), 0.42))
    pen.line([(1852, 568), (1882, 438), (1952, 380), (2048, 410)], fill=rgba((214, 240, 254), 0.6), width=3)
    rng = random.Random(819)
    for _ in range(12):
        ix = rng.uniform(1898, 2042); il = rng.uniform(14, 42)
        ty = 444 + (ix - 1900) * 0.16
        pen.poly([(ix - 4, ty), (ix + 4, ty), (ix + rng.uniform(-2, 2), ty + il)], fill=rgba((196, 232, 248), 0.6))
    # caminho de neve compactada saindo do portal em direcao ao laboratorio
    pen.poly([(1738, 478), (1898, 460), (1936, 604), (1760, 612)], fill=rgba((146, 196, 222), 0.26))
    for rx in range(1764, 1904, 34):
        pen.line([(rx, 648 - (rx - 1764) * 0.06), (rx, 672 - (rx - 1764) * 0.06)], fill=rgba((100, 128, 150), 0.92), width=3)
        pen.circle(rx, 645 - (rx - 1764) * 0.06, 3.2, fill=rgba(AMBER, 0.9))
    pen.line([(1758, 652), (1902, 642)], fill=rgba((120, 150, 172), 0.85), width=3)

    # rochas de gelo com neve
    for (rx, ry, rw, rh, sd) in [
        (292, 516, 46, 26, 1), (420, 610, 52, 30, 2), (398, 760, 60, 34, 3), (1900, 742, 58, 34, 4),
        (1628, 554, 46, 28, 5), (764, 838, 40, 22, 6), (1338, 842, 42, 24, 7), (188, 718, 36, 22, 8),
        (1690, 842, 38, 20, 9), (560, 584, 36, 20, 10),
    ]:
        rock(pen, rx, ry, rw, rh, seed=sd)

    # trilha de veiculo de neve (dois sulcos paralelos) cruzando a faixa inferior
    for k in range(22):
        t = k / 22
        x = 460 + t * 560
        y = 756 + math.sin(t * 5.2) * 18 + t * 36
        pen.line([(x, y), (x + 20, y + 5)], fill=rgba((24, 62, 92), 0.55), width=3)
        pen.line([(x + 2, y + 12), (x + 22, y + 17)], fill=rgba((24, 62, 92), 0.55), width=3)

    # pinheiros nevados: aglomerados nas laterais, cantos e faixa inferior
    rng = random.Random(820)
    pine_groups = [
        (34, 836, 8, 120, 200), (150, 826, 6, 100, 160), (292, 846, 4, 84, 136),
        (1668, 846, 7, 104, 182), (1812, 850, 6, 100, 168), (1950, 838, 5, 104, 190),
        (30, 168, 4, 74, 126), (402, 150, 5, 68, 114), (1646, 132, 5, 72, 128),
        (1904, 140, 4, 72, 124), (604, 858, 5, 62, 108), (986, 862, 6, 66, 112),
        (1318, 858, 5, 60, 104), (1508, 862, 4, 56, 96),
    ]
    for (gx, gy, n, hmin, hmax) in pine_groups:
        for i in range(n):
            px = gx + rng.uniform(-72, 72) + (i - n / 2) * 22
            py = gy + rng.uniform(-24, 16)
            hh = rng.uniform(hmin, hmax) * (1.0 - abs(i - n / 2) / max(1, n) * 0.25)
            snow_pine(pen, px, py, hh, seed=900 + int(px) + i * 7)

    base = comp_pen(base, pen)

    # brilho ambiente do gelo (reflexo de aurora nas superficies)
    base = paste_glow(base, 300, 480, 440, 270, (70, 164, 200), 0.18, 2.0)
    base = paste_glow(base, 1740, 440, 440, 270, (70, 156, 196), 0.16, 2.0)
    base = paste_glow(base, 1000, 760, 620, 190, (90, 160, 196), 0.12, 2.0)
    base = paste_glow(base, 248, 158, 46, 46, (255, 110, 104), 0.46, 2.0)
    base = paste_glow(base, 1836, 152, 40, 40, (104, 226, 255), 0.44, 2.0)

    # neve acumulada nas bordas inferior (bancos de neve) e topo do paredao
    base = snow_drift(base, 0, W, 864, 62, 21, color=(196, 228, 246), shade_col=(22, 58, 86))
    base = snow_drift(base, 0, 560, 864, 58, 22, color=(220, 240, 252), shade_col=(36, 82, 114))
    base = snow_drift(base, 1480, W, 864, 60, 23, color=(216, 238, 250), shade_col=(32, 78, 110))
    base = soft_snow_patch(base, 1898, 408, 170, 34, strength=0.7, color=(224, 242, 252), seed=44)

    # neve estatica leve + riscos (a nevasca animada e desenhada no cliente)
    snow = Pen((W, H))
    snow_streaks(snow, 0, 0, W, H, 51, n=46, alpha=46, wind=0.55, len0=18, len1=62)
    for _ in range(130):
        x = rng.uniform(0, W); y = rng.uniform(0, H); r = rng.uniform(0.6, 2.0)
        snow.circle(x, y, r, fill=rgba((226, 246, 255), rng.uniform(0.10, 0.40)))
    base = comp_pen(base, snow)

    # vinheta fria suave
    dx = (xs - W / 2) / (W / 2); dy = (ys - H / 2) / (H / 2)
    vig = np.clip((dx * dx * 0.45 + dy * dy * 0.58) - 0.62, 0, 1) * 0.5
    arr = np.asarray(base, dtype=np.float32) * (1 - vig[..., None])
    base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')
    return base


def glacier_portrait_art():
    W, H = 1080, 1920
    base = draw_ice_bg(W, H, seed=271, stops=[
        (0.0, (4, 13, 26)), (0.10, (10, 32, 54)), (0.34, (18, 60, 90)),
        (0.68, (15, 52, 80)), (1.0, (5, 20, 36))])
    base = add_noise_layer(base, 272, strength=0.17, base=6, octaves=5, tint=(112, 190, 226))
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    field = fbm_np(W, H, 273, base=4, octaves=4)
    band = 0.40 + 0.60 * np.exp(-(((ys - (H * 0.50 + (xs - W / 2) * 0.05)) / (H * 0.32)) ** 2))
    snowmask = np.clip((field - 0.40) * 2.3, 0, 1) * band * 0.62
    arr = np.asarray(base, dtype=np.float32)
    arr = arr + (np.array([132, 180, 208], dtype=np.float32)[None, None, :] - arr) * snowmask[..., None]
    base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')
    for (cx, cy, rx, ry, st, sd) in [
        (40, 640, 150, 360, 0.50, 21), (1040, 900, 150, 380, 0.48, 22), (60, 1420, 170, 260, 0.54, 23),
        (1020, 1520, 170, 240, 0.52, 24), (240, 1820, 320, 130, 0.62, 25), (760, 1830, 320, 120, 0.58, 26),
        (360, 350, 260, 90, 0.34, 27), (760, 1560, 230, 110, 0.30, 28),
    ]:
        base = soft_snow_patch(base, cx, cy, rx, ry, strength=st, color=(196, 226, 244), seed=sd)
    base = aurora_glow(base, W, H, [
        (0.24, 0.055, 0.52, 0.10, (46, 186, 190), 0.34),
        (0.72, 0.035, 0.52, 0.09, (76, 132, 228), 0.28),
        (0.50, 0.085, 0.44, 0.08, (62, 176, 198), 0.26),
    ])

    pen = Pen((W, H))
    rng = random.Random(861)
    for _ in range(120):
        x = rng.uniform(0, W); y = rng.uniform(0, 180); r = rng.uniform(0.7, 2.0)
        pen.circle(x, y, r, fill=rgba((214, 240, 255), rng.uniform(0.22, 0.78)))
    # paredao de geleira no topo
    ice_ridge(pen, W, 236, 150, 31)

    # facetas grandes de gelo
    rng = random.Random(862)
    for _ in range(36):
        x = rng.uniform(-60, W); y = rng.uniform(300, H - 80)
        w = rng.uniform(90, 240); h = rng.uniform(60, 150)
        col = rng.choice([(120, 176, 208), (40, 104, 140), (150, 200, 228), (24, 78, 110)])
        pen.poly([(x, y), (x + w * rng.uniform(0.7, 1.2), y + rng.uniform(-26, 26)),
                  (x + w * rng.uniform(0.55, 0.95), y + h), (x - w * rng.uniform(0.0, 0.25), y + h * rng.uniform(0.55, 0.95))],
                 fill=rgba(col, rng.uniform(0.05, 0.12)))
    # fendas
    for (cx, cy, ln, ang, wd, sd) in [
        (30, 370, 200, 1.34, 12, 11), (58, 910, 180, 1.18, 13, 12), (986, 526, 200, 1.72, 13, 13),
        (1014, 1060, 190, 1.48, 12, 14), (66, 1486, 190, 1.28, 13, 15), (996, 1606, 200, 1.62, 14, 16),
        (520, 118, 160, 0.25, 10, 17), (430, 1812, 190, 0.10, 12, 18), (150, 1198, 170, 1.42, 11, 19),
    ]:
        crevasse(pen, cx, cy, ln, ang, wd, seed=sd)

    # instalacoes externas nas laterais (o centro recebe o laboratorio dinamico)
    ext_pipe(pen, [(32, 320), (32, 650), (62, 770), (62, 1500), (38, 1706)], width=9, col=(60, 86, 106))
    ext_pipe(pen, [(1050, 530), (1050, 990), (1018, 1150), (1018, 1430)], width=9, col=(60, 86, 106))
    ext_pipe(pen, [(62, 1500), (132, 1548), (204, 1548)], width=7, col=(52, 76, 96))
    ext_tank(pen, 94, 648, 24, 88)
    ext_tank(pen, 992, 878, 24, 88)
    ext_tank(pen, 1006, 1518, 22, 80)
    ext_tower(pen, 176, 322, 134, 26)
    ext_tower(pen, 906, 1020, 106, 22, beacon=(104, 226, 255))
    # modulo de suprimentos
    pen.rrect(846, 326, 958, 376, 8, fill=rgba((34, 52, 70), 1), outline=rgba((134, 162, 184), 0.85), width=2)
    pen.line([(858, 340), (944, 340)], fill=rgba(CYAN, 0.55), width=3)
    pen.line([(858, 354), (920, 354)], fill=rgba((170, 196, 214), 0.45), width=2)
    for (bx, by, bw, bh) in [(56, 1128, 42, 28), (104, 1142, 28, 20), (934, 610, 42, 30), (986, 624, 28, 20), (84, 1670, 38, 26)]:
        ext_crate(pen, bx, by, bw, bh)
    # tunel de gelo no canto inferior esquerdo
    pen.poly([(-10, 1872), (18, 1732), (92, 1680), (190, 1704), (208, 1894), (-10, 1904)], fill=rgba((18, 52, 78), 1))
    pen.poly([(6, 1876), (36, 1764), (98, 1724), (178, 1744), (192, 1888)], fill=rgba((4, 12, 22), 0.95))
    pen.poly([(-10, 1872), (18, 1732), (92, 1680), (190, 1704)], fill=rgba((140, 198, 228), 0.42))
    pen.line([(-10, 1872), (18, 1732), (92, 1680), (190, 1704)], fill=rgba((214, 240, 254), 0.6), width=3)
    rng = random.Random(869)
    for _ in range(10):
        ix = rng.uniform(40, 176); il = rng.uniform(18, 46)
        top_y = 1734 - (ix - 18) * 0.70 if ix < 92 else 1682 + (ix - 92) * 0.24
        pen.poly([(ix - 4, top_y + 8), (ix + 4, top_y + 8), (ix + rng.uniform(-2, 2), top_y + 8 + il)], fill=rgba((196, 232, 248), 0.6))
    # caminho de neve compactada entre o tunel e o laboratorio
    pen.poly([(136, 1606), (302, 1566), (338, 1666), (190, 1724)], fill=rgba((146, 196, 222), 0.22))
    # rochas de gelo
    for (rx, ry, rw, rh, sd) in [
        (86, 1010, 44, 26, 31), (1004, 712, 42, 26, 32), (956, 1392, 46, 28, 33), (770, 1868, 40, 22, 34), (318, 1866, 38, 22, 35),
    ]:
        rock(pen, rx, ry, rw, rh, seed=sd)
    # pinheiros nevados nas bordas e nos cantos
    rng = random.Random(870)
    pine_groups = [
        (84, 1904, 6, 124, 214), (232, 1916, 5, 104, 180), (936, 1912, 7, 120, 210), (764, 1922, 4, 84, 146),
        (56, 1496, 4, 92, 154), (1022, 1468, 4, 92, 158), (962, 336, 4, 80, 132), (110, 340, 4, 80, 132),
        (522, 1918, 3, 74, 124),
    ]
    for (gx, gy, n, hmin, hmax) in pine_groups:
        for i in range(n):
            px = gx + rng.uniform(-70, 70) + (i - n / 2) * 24
            py = gy + rng.uniform(-20, 16)
            hh = rng.uniform(hmin, hmax) * (1.0 - abs(i - n / 2) / max(1, n) * 0.25)
            snow_pine(pen, px, py, hh, seed=1900 + int(px) + i * 7)

    base = comp_pen(base, pen)
    base = paste_glow(base, 180, 900, 300, 460, (70, 164, 200), 0.17, 2.0)
    base = paste_glow(base, 930, 1220, 280, 460, (70, 156, 196), 0.15, 2.0)
    base = paste_glow(base, 176, 156, 42, 42, (255, 110, 104), 0.46, 2.0)
    base = paste_glow(base, 906, 890, 36, 36, (104, 226, 255), 0.44, 2.0)

    # montes de neve nas bordas (sem faixas soltas no meio)
    base = snow_drift(base, 0, W, H, 82, 51, color=(198, 230, 246), shade_col=(22, 58, 86))
    base = snow_drift(base, 0, 520, H, 62, 52, color=(218, 240, 252), shade_col=(36, 82, 114))
    base = snow_drift(base, 560, W, H, 64, 53, color=(212, 236, 250), shade_col=(32, 78, 110))
    base = soft_snow_patch(base, 540, 318, 460, 36, strength=0.72, color=(226, 242, 252), seed=54)
    base = soft_snow_patch(base, 986, 1710, 150, 44, strength=0.5, color=(224, 242, 252), seed=55)

    snow = Pen((W, H))
    snow_streaks(snow, 0, 0, W, H, 71, n=44, alpha=42, wind=0.55, len0=18, len1=58)
    for _ in range(150):
        x = rng.uniform(0, W); y = rng.uniform(0, H); r = rng.uniform(0.6, 2.0)
        snow.circle(x, y, r, fill=rgba((226, 246, 255), rng.uniform(0.10, 0.40)))
    base = comp_pen(base, snow)

    dx = (xs - W / 2) / (W / 2); dy = (ys - H / 2) / (H / 2)
    vig = np.clip((dx * dx * 0.45 + dy * dy * 0.58) - 0.62, 0, 1) * 0.5
    arr = np.asarray(base, dtype=np.float32) * (1 - vig[..., None])
    base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB')
    return base


def save_jpg(img, name, quality=90):
    path = os.path.join(OUT, name)
    img.convert('RGB').save(path, 'JPEG', quality=quality, optimize=True, progressive=True)
    print('ok', name, img.size, os.path.getsize(path))


def make_thumb(lobby):
    # Miniatura = fachada do laboratorio na geleira (mesma cena do lobby).
    return lobby.resize((640, 360), Image.LANCZOS)


def main():
    what = (sys.argv[1] if len(sys.argv) > 1 else 'all').lower()
    do_all = what == 'all'
    if do_all or what == 'wide':
        wide = glacier_wide_art()
        save_jpg(wide, 'match-ultrawide.jpg', 90)
        wide.save(os.path.join(PREV, 'wide.png'))
    if do_all or what == 'portrait':
        portrait = glacier_portrait_art()
        save_jpg(portrait, 'match-portrait.jpg', 90)
        portrait.save(os.path.join(PREV, 'portrait.png'))
    if do_all or what == 'lobby' or what == 'thumb':
        lobby = lobby_art()
        if do_all or what == 'lobby':
            save_jpg(lobby, 'lobby-bg.jpg', 90)
            lobby.save(os.path.join(PREV, 'lobby.png'))
        save_jpg(make_thumb(lobby), 'thumb.jpg', 90)


if __name__ == '__main__':
    main()

