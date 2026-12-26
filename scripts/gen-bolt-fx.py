# -*- coding: utf-8 -*-
"""
Gera os sprites procedurais do VFX do Raio da Arena Voltaica (v1.8.0).

Uso: py scripts/gen-bolt-fx.py

Tudo é 100% branco/prateado (núcleo branco puro + halo prateado; sem matiz
laranja/azul/violeta), determinístico (RNG com semente fixa) e com fundo
transparente. Saída em public/assets/maps/arena-voltaica/fx/:

  bolt-arrive-sheet.webp        384x128   (3 quadros de 128x128) chegada do raio
  bolt-burst-sheet.webp        1536x192   (8 quadros de 192x192) explosão em cruz (5 casas)
  bolt-burst-single-sheet.webp  512x64    (8 quadros de 64x64)   explosão na casa única
  bolt-mark-sheet.webp          512x64    (8 quadros de 64x64)   marcação branca pulsante

Previews para revisão em %TEMP%/opencode/bolt-preview/.
"""
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AV = os.path.join(ROOT, 'public', 'assets', 'maps', 'arena-voltaica', 'fx')
PREV = os.path.join(os.environ.get('TEMP', '.'), 'opencode', 'bolt-preview')
os.makedirs(AV, exist_ok=True)
os.makedirs(PREV, exist_ok=True)

WHITE = (255, 255, 255)
SILVER = (226, 232, 242)
SILVER_D = (196, 204, 218)


def rgba(col, a):
    return (int(col[0]), int(col[1]), int(col[2]), int(max(0, min(255, round(a * 255)))))


def jag(p0, p1, n, amp, rng, env_pow=0.6):
    """Polilinha orgânica (raio) de p0 a p1 com desvio perpendicular."""
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy) or 1.0
    nx, ny = -dy / L, dx / L
    pts = [p0]
    for i in range(1, n):
        f = i / n
        env = math.sin(math.pi * f) ** env_pow
        off = (rng.random() * 2.0 - 1.0) * amp * env
        pts.append((p0[0] + dx * f + nx * off, p0[1] + dy * f + ny * off))
    pts.append(p1)
    return pts


def stroke(d, pts, col, width, a=1.0, caps=True):
    w = max(1, int(round(width)))
    fill = rgba(col, a)
    d.line([(p[0], p[1]) for p in pts], fill=fill, width=w, joint='curve')
    if caps:
        r = w / 2.0
        for p in (pts[0], pts[-1]):
            d.ellipse((p[0] - r, p[1] - r, p[0] + r, p[1] + r), fill=fill)


class Canvas:
    """Camada RGBA em supersampling com brilho por blur gaussiano."""

    def __init__(self, size, ss=3):
        self.size = size
        self.ss = ss
        self.W = size * ss
        self.img = Image.new('RGBA', (self.W, self.W), (0, 0, 0, 0))

    def glow_ellipse(self, cx, cy, rx, ry, col, a, blur):
        g = Image.new('RGBA', (self.W, self.W), (0, 0, 0, 0))
        d = ImageDraw.Draw(g)
        s = self.ss
        d.ellipse(((cx - rx) * s, (cy - ry) * s, (cx + rx) * s, (cy + ry) * s), fill=rgba(col, a))
        g = g.filter(ImageFilter.GaussianBlur(blur * s))
        self.img.alpha_composite(g)

    def bolt(self, pts, core_w, halo_w, a=1.0, halo_a=0.55, halo_blur=2.4):
        s = self.ss
        # halo prateado (borrado)
        if halo_w > 0 and halo_a > 0:
            g = Image.new('RGBA', (self.W, self.W), (0, 0, 0, 0))
            d = ImageDraw.Draw(g)
            stroke(d, [(p[0] * s, p[1] * s) for p in pts], SILVER, halo_w * s, halo_a)
            g = g.filter(ImageFilter.GaussianBlur(halo_blur * s))
            self.img.alpha_composite(g)
        # núcleo branco puro (nítido)
        c = Image.new('RGBA', (self.W, self.W), (0, 0, 0, 0))
        d = ImageDraw.Draw(c)
        stroke(d, [(p[0] * s, p[1] * s) for p in pts], WHITE, core_w * s, a)
        self.img.alpha_composite(c)

    def dot(self, x, y, r, col=WHITE, a=1.0, blur=0.0):
        s = self.ss
        l = Image.new('RGBA', (self.W, self.W), (0, 0, 0, 0))
        d = ImageDraw.Draw(l)
        d.ellipse(((x - r) * s, (y - r) * s, (x + r) * s, (y + r) * s), fill=rgba(col, a))
        if blur > 0:
            l = l.filter(ImageFilter.GaussianBlur(blur * s))
        self.img.alpha_composite(l)

    def star(self, x, y, spikes, outer, inner, rot, col=WHITE, a=1.0):
        s = self.ss
        l = Image.new('RGBA', (self.W, self.W), (0, 0, 0, 0))
        d = ImageDraw.Draw(l)
        pts = []
        for i in range(spikes * 2):
            r = outer if i % 2 == 0 else inner
            ang = rot + i * math.pi / spikes - math.pi / 2
            pts.append(((x + math.cos(ang) * r) * s, (y + math.sin(ang) * r) * s))
        d.polygon(pts, fill=rgba(col, a))
        self.img.alpha_composite(l)

    def ring(self, cx, cy, r, width, col=SILVER, a=0.6, blur=0.8, arcs=None):
        s = self.ss
        l = Image.new('RGBA', (self.W, self.W), (0, 0, 0, 0))
        d = ImageDraw.Draw(l)
        box = ((cx - r) * s, (cy - r) * s, (cx + r) * s, (cy + r) * s)
        w = max(1, int(round(width * s)))
        if arcs is None:
            d.ellipse(box, outline=rgba(col, a), width=w)
        else:
            for (a0, a1) in arcs:
                d.arc(box, a0, a1, fill=rgba(col, a), width=w)
        if blur > 0:
            l = l.filter(ImageFilter.GaussianBlur(blur * s))
        self.img.alpha_composite(l)

    def finish(self):
        s = self.ss
        out = self.img.convert('RGBa').resize((self.size, self.size), Image.LANCZOS).convert('RGBA')
        return out


# ---------------------------------------------------------------------------
# Chegada do raio (128x128, 3 quadros): o raio desce até o centro da casa alvo.
# ---------------------------------------------------------------------------
def build_arrive(k):
    c = Canvas(128)
    rng = random.Random(1100 + k * 37)
    end_y = 92.0
    # altura que o raio já alcançou em cada quadro
    reach = [0.42, 0.74, 1.0][k]
    tip_y = 8.0 + (end_y - 8.0) * reach
    x_top, x_bot = 64.0, 64.0
    tipx = 64.0 + math.sin(k * 1.7) * 3.0
    tip = (tipx, tip_y)
    # clarão no ponto de impacto (cresce com a chegada)
    c.glow_ellipse(tipx, tip_y, 10 + 14 * reach, 10 + 14 * reach, SILVER, 0.35 + 0.3 * reach, 6.5)
    # halo/fundo do raio
    c.bolt(jag((x_top, 2.0), tip, 9, 7.5, rng), 0.0, 11.0 + 4 * reach, 1.0, 0.5, 4.0)
    # ramificações laterais (aparecem a partir do quadro 1)
    if k >= 1:
        for side in (-1, 1):
            a0 = (64.0 + side * 2.0, 16.0 + (k - 1) * 20.0)
            a1 = (a0[0] + side * (13 + 5 * k), a0[1] + 18 + 4 * k)
            c.bolt(jag(a0, a1, 4, 4.0, rng), 1.3, 5.5, 0.75, 0.32, 2.2)
    # núcleo principal (duas passadas para dar energia)
    c.bolt(jag((x_top, 2.0), tip, 10, 7.5 + 1.5 * k, rng), 2.6 + 1.4 * k, 0.0)
    c.bolt(jag((x_top, 2.0), tip, 13, 4.5, rng), 1.2 + 0.6 * k, 0.0, 0.9)
    # ponta brilhante
    c.dot(tipx, tip_y, 2.6 + 2.6 * reach, WHITE, 1.0, 1.2)
    c.star(tipx, tip_y, 4, 5.0 + 8.0 * reach, 1.4 + 2.0 * reach, 0.0, WHITE, 0.85)
    # faíscas curtas caindo
    for i in range(3 + 3 * k):
        ang = rng.random() * math.tau
        d = 6 + rng.random() * (10 + 12 * reach)
        sx, sy = tipx + math.cos(ang) * d, tip_y + math.sin(ang) * d * 0.8 + 3
        c.dot(sx, sy, 0.9 + rng.random() * 0.9, SILVER, 0.8, 0.3)
    return c.finish()


# ---------------------------------------------------------------------------
# Marcação branca pulsante (64x64, 8 quadros): anel + glifo de raio + brilho.
# ---------------------------------------------------------------------------
def build_mark(k):
    c = Canvas(64)
    total = 8
    phase = k / total
    pulse = 0.5 - 0.5 * math.cos(phase * math.tau)  # 0 -> 1 -> 0 suave
    rng = random.Random(2200 + k * 13)
    cx = cy = 32.0
    # halo central pulsante
    c.glow_ellipse(cx, cy, 20 + 4 * pulse, 20 + 4 * pulse, SILVER, 0.22 + 0.26 * pulse, 5.0)
    # anel externo (com 4 aberturas nos cantos cardeais) girando devagar
    rot = phase * 22.0
    gap = 10.0
    arcs = []
    for i in range(4):
        a0 = rot + i * 90 + gap
        arcs.append((a0, a0 + 90 - gap * 2))
    c.ring(cx, cy, 23.5 + 1.5 * pulse, 2.4 + 0.8 * pulse, WHITE, 0.78 + 0.2 * pulse, 0.45, arcs)
    c.ring(cx, cy, 18.0 + 1.0 * pulse, 1.1, SILVER, 0.5 + 0.3 * pulse, 0.3)
    # cantoneiras prateadas nos 4 cantos do quadro
    for sx in (-1, 1):
        for sy in (-1, 1):
            px, py = cx + sx * 26, cy + sy * 26
            l = 5.5
            c.bolt([(px - sx * l, py), (px, py), (px, py - sy * l)], 1.4, 0.0, 0.65 + 0.3 * pulse)
    # glifo central: raio branco vertical
    glyph = [(33.5, 14.0), (27.0, 31.5), (32.5, 31.5), (29.5, 50.0)]
    c.bolt(glyph, 2.4 + 0.7 * pulse, 6.5, 0.92 + 0.08 * pulse, 0.45 + 0.2 * pulse, 2.0)
    c.bolt(glyph, 1.2, 0.0, 0.95)
    # pontinha de estrela no meio
    c.star(cx, cy, 4, 4.5 + 3.5 * pulse, 1.2 + 0.8 * pulse, pulse * 0.6, WHITE, 0.5 + 0.4 * pulse)
    # faíscas orbitando (2 por quadro, posições determinísticas)
    for i in range(4):
        ang = phase * math.tau + i * math.pi / 2 + 0.5
        r = 24.0
        sx, sy = cx + math.cos(ang) * r, cy + math.sin(ang) * r
        c.dot(sx, sy, 1.0 + 0.7 * pulse, WHITE, 0.55 + 0.4 * pulse, 0.25)
    return c.finish()


# ---------------------------------------------------------------------------
# Explosão em cruz (192x192, 8 quadros): centro (96,96) + 4 vizinhos a 48 px.
# ---------------------------------------------------------------------------
ARMS = [((96.0, 96.0), (144.0, 96.0)), ((96.0, 96.0), (48.0, 96.0)),
        ((96.0, 96.0), (96.0, 144.0)), ((96.0, 96.0), (96.0, 48.0))]


def build_burst(k):
    c = Canvas(192)
    rng = random.Random(3300 + k * 71)
    total = 8
    t = k / (total - 1)  # 0..1
    fade = max(0.0, 1.0 - t)
    cx = cy = 96.0
    # clarão central (some rápido)
    flash = max(0.0, 1.0 - t * 2.2)
    if flash > 0:
        c.glow_ellipse(cx, cy, 30 + 22 * flash, 30 + 22 * flash, SILVER, 0.35 + 0.35 * flash, 11.0)
        c.glow_ellipse(cx, cy, 14 + 10 * flash, 14 + 10 * flash, WHITE, 0.55 + 0.35 * flash, 5.0)

    if k == 0:
        # impacto: estrela central + primeiros arcos saltando
        c.star(cx, cy, 8, 25, 5.5, 0.0, WHITE, 0.95)
        c.star(cx, cy, 4, 34, 4.0, 0.0, SILVER, 0.8)
        for i, (a, b) in enumerate(ARMS):
            A = (a[0] + (b[0] - a[0]) * 0.16, a[1] + (b[1] - a[1]) * 0.16)
            B = (a[0] + (b[0] - a[0]) * 0.46, a[1] + (b[1] - a[1]) * 0.46)
            c.bolt(jag(A, B, 4, 4.5, rng), 2.6, 9.0, 0.95, 0.55, 3.6)
        return c.finish()

    if k <= 3:
        reach = [0.0, 0.80, 1.0, 1.0][k]
        core_w = [0.0, 3.4, 3.0, 2.2][k]
        halo_a = [0.0, 0.62, 0.52, 0.38][k]
        # arcos principais (4 braços da cruz) chegando aos vizinhos
        for i, (a, b) in enumerate(ARMS):
            dx, dy = b[0] - a[0], b[1] - a[1]
            end = (a[0] + dx * reach, a[1] + dy * reach)
            c.bolt(jag(a, end, 7, 7.5 - k * 1.2, rng), core_w, 10.5 - k * 1.6, 0.95, halo_a, 4.0)
            c.bolt(jag(a, end, 10, 3.8, rng), core_w * 0.45, 0.0, 0.9)
            # forquilhas laterais saindo do meio do braço
            if k >= 1:
                mid = (a[0] + dx * 0.56, a[1] + dy * 0.56)
                nx, ny = -dy / 48.0, dx / 48.0
                for sgn in (-1, 1):
                    if (i + (1 if sgn > 0 else 0) + k) % 3 == 0:
                        continue
                    fl = (15.0 if i % 2 == 0 else 11.0) + 4.0 * (k - 1) * 0.5
                    tip = (mid[0] + dx * 0.30 + nx * sgn * fl, mid[1] + dy * 0.30 + ny * sgn * fl)
                    c.bolt(jag(mid, tip, 4, 4.0, rng), core_w * 0.45, 5.0, 0.8, 0.32, 2.2)
            # estrela/faísca no vizinho quando o braço chega
            if k >= 2:
                c.glow_ellipse(b[0], b[1], 9 + 4 * (k - 2), 9 + 4 * (k - 2), SILVER, 0.45, 4.5)
                c.star(b[0], b[1], 4, 7.5 + 2.5 * (k - 2), 1.8, rng.random() * 0.5, WHITE, 0.9)
        # arcos diagonais curtos (dão volume à explosão sem sair da cruz)
        for i in range(4):
            ang = math.pi / 4 + i * math.pi / 2 + 0.12 * (k - 1)
            d = [16.0, 24.0, 28.0, 26.0][k]
            tip = (cx + math.cos(ang) * d, cy + math.sin(ang) * d)
            c.bolt(jag((cx, cy), tip, 4, 4.5, rng), core_w * 0.42, 5.5, 0.8, 0.3, 2.2)
        # anel de choque
        if k >= 2:
            rr = [0, 0, 26.0, 38.0][k]
            c.ring(cx, cy, rr, 2.6 - 0.5 * (k - 2), WHITE, 0.75 if k == 2 else 0.45, 1.6)
        c.star(cx, cy, 4, 18 - 4 * k, 3.0, 0.3, WHITE, 0.75 - 0.15 * k)
        return c.finish()

    # k = 4..7: arcos se fragmentando, faíscas e anel externo sumindo
    if k <= 5:
        for i, (a, b) in enumerate(ARMS):
            dx, dy = b[0] - a[0], b[1] - a[1]
            nx, ny = -dy / 48.0, dx / 48.0
            # 2–3 segmentos soltos por braço, encolhendo e afinando
            segs = 3 if k == 4 else 2
            for s in range(segs):
                f0 = 0.12 + 0.30 * s + rng.random() * 0.06
                f1 = min(1.02, f0 + (0.20 if k == 4 else 0.11))
                off = (rng.random() * 2 - 1) * (4.0 - (k - 4))
                p0 = (a[0] + dx * f0 + nx * off, a[1] + dy * f0 + ny * off)
                p1 = (a[0] + dx * f1 + nx * off * 0.6, a[1] + dy * f1 + ny * off * 0.6)
                c.bolt(jag(p0, p1, 4, 4.5, rng), 2.4 - (k - 4) * 1.0, 7.0 - (k - 4) * 2.0, 0.85 - (k - 4) * 0.2, 0.3, 2.6)
        rr = [44.0, 56.0][k - 4]
        arcs = [(0, 70), (95, 160), (188, 250), (278, 338)]
        c.ring(cx, cy, rr, 2.0, SILVER, 0.42 if k == 4 else 0.22, 1.4, arcs)
        if k == 4:
            c.star(cx, cy, 4, 9.0, 2.2, 0.6, WHITE, 0.55)

    # faíscas/pontinhos brancos espalhados pela cruz (todos os quadros 3..7)
    if k >= 3:
        n = [0, 0, 0, 16, 20, 14, 9, 5][k]
        for _ in range(n):
            arm = rng.randrange(4)
            ang = [0, math.pi, -math.pi / 2, math.pi / 2][arm] + (rng.random() * 2 - 1) * 0.35
            d = 20 + rng.random() * 52
            sx, sy = cx + math.cos(ang) * d, cy + math.sin(ang) * d
            a = (0.85 - 0.11 * (k - 3)) * (0.55 + 0.45 * rng.random())
            c.dot(sx, sy, 0.9 + rng.random() * 1.3, WHITE if rng.random() < 0.7 else SILVER, a, 0.35)
            if rng.random() < 0.35:
                c.star(sx, sy, 4, 3.2 + rng.random() * 2.2, 0.9, rng.random(), WHITE, a * 0.9)
    return c.finish()


# ---------------------------------------------------------------------------
# Explosão na casa única (64x64, 8 quadros): mesmo vocabulário, sem cruz.
# ---------------------------------------------------------------------------
def build_burst_single(k):
    c = Canvas(64)
    rng = random.Random(4400 + k * 53)
    cx = cy = 32.0
    t = k / 7.0
    fade = max(0.0, 1.0 - t)
    flash = max(0.0, 1.0 - t * 2.2)
    if flash > 0:
        c.glow_ellipse(cx, cy, 14 + 12 * flash, 14 + 12 * flash, SILVER, 0.35 + 0.35 * flash, 5.5)
        c.glow_ellipse(cx, cy, 7 + 5 * flash, 7 + 5 * flash, WHITE, 0.6 + 0.35 * flash, 2.6)
    if k == 0:
        c.star(cx, cy, 8, 15, 3.4, 0.0, WHITE, 0.95)
        c.star(cx, cy, 4, 21, 2.6, 0.0, SILVER, 0.8)
        for i in range(8):
            ang = i * math.pi / 4 + 0.2
            c.bolt(jag((cx + math.cos(ang) * 5, cy + math.sin(ang) * 5),
                       (cx + math.cos(ang) * 15, cy + math.sin(ang) * 15), 4, 3.2, rng), 2.0, 6.0, 0.95, 0.5, 2.4)
        return c.finish()
    if k <= 3:
        # 8 mini-arcos radiais + anel elétrico irregular
        reach = [0.0, 0.8, 1.0, 1.0][k]
        core_w = [0.0, 2.6, 2.2, 1.7][k]
        n = 8
        for i in range(n):
            ang = i * math.pi / 4 + 0.18 * k
            L = (17.0 + 5.0 * math.sin(i * 1.9 + k)) * reach
            c.bolt(jag((cx, cy), (cx + math.cos(ang) * L, cy + math.sin(ang) * L), 5, 4.0, rng),
                   core_w, 6.5, 0.92, 0.45 - 0.06 * k, 2.2)
        # anel de choque irregular
        if k >= 2:
            rr = 13.0 + 5.0 * (k - 2)
            arcs = [(0 + k * 17, 60 + k * 17), (100 + k * 11, 170 + k * 11), (200, 255), (270, 330)]
            c.ring(cx, cy, rr, 2.0 - 0.4 * (k - 2), WHITE, 0.7 if k == 2 else 0.42, 1.2, arcs)
        c.star(cx, cy, 4, 10 - 2 * k, 1.8, 0.4, WHITE, 0.8 - 0.15 * k)
        return c.finish()
    # k = 4..7: fragmentos + faíscas
    if k <= 5:
        for i in range(6):
            ang = i * math.tau / 6 + rng.random() * 0.5
            r0 = 8 + rng.random() * 8
            r1 = r0 + (7.0 if k == 4 else 4.0)
            c.bolt(jag((cx + math.cos(ang) * r0, cy + math.sin(ang) * r0),
                       (cx + math.cos(ang) * r1, cy + math.sin(ang) * r1), 3, 2.6, rng),
                   1.8 - (k - 4) * 0.7, 4.5, 0.8 - (k - 4) * 0.25, 0.28, 1.6)
    n = [0, 0, 0, 0, 12, 8, 6, 4][k]
    for _ in range(n):
        ang = rng.random() * math.tau
        d = 6 + rng.random() * 22
        c.dot(cx + math.cos(ang) * d, cy + math.sin(ang) * d, 0.8 + rng.random() * 1.0, WHITE, 0.8 - 0.12 * (k - 4), 0.3)
    return c.finish()


def sheet(frames):
    w, h = frames[0].size
    out = Image.new('RGBA', (w * len(frames), h), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        out.alpha_composite(f, (i * w, 0))
    return out


def save_webp(img, path):
    img.save(path, 'WEBP', lossless=True, quality=95, method=6)
    print('%-46s %4dx%-4d %6.1f KB' % (os.path.basename(path), img.size[0], img.size[1], os.path.getsize(path) / 1024.0))


def make_previews(arrive, burst, single, mark):
    # Fundo escuro + mini-tabuleiro (3x3 casas de 48 px = 144 px) para revisar
    # a leitura da cruz e da casa única em escala de jogo.
    W, H = 1180, 760
    bg = Image.new('RGBA', (W, H), (12, 16, 34, 255))
    d = ImageDraw.Draw(bg)
    for gy in range(0, H, 48):
        for gx in range(0, W, 48):
            col = (20, 28, 52, 255) if ((gx // 48 + gy // 48) % 2 == 0) else (17, 24, 46, 255)
            d.rectangle((gx, gy, gx + 47, gy + 47), fill=col)
    # chevron: tira de quadros no topo (escalados 0.55)
    x = 12
    for f in arrive:
        bg.alpha_composite(f.resize((96, 96), Image.LANCZOS), (x, 10))
        x += 104
    x = 340
    for f in mark:
        bg.alpha_composite(f.resize((56, 56), Image.LANCZOS), (x, 20))
        x += 62
    # cruz: quadros 0..7 a 144 px (1x de jogo) com 3x3 casas ao redor
    for i, f in enumerate(burst):
        gx = 16 + (i % 4) * 176
        gy = 130 + (i // 4) * 176
        # marca o centro e os 4 vizinhos da cruz (células de 48 px)
        for oy in range(3):
            for ox in range(3):
                if (ox == 1) != (oy == 1) or (ox == 1 and oy == 1):
                    d.rectangle((gx + ox * 48, gy + oy * 48, gx + ox * 48 + 47, gy + oy * 48 + 47), outline=(46, 58, 92, 255))
        bg.alpha_composite(f.resize((144, 144), Image.LANCZOS), (gx, gy))
        bg.alpha_composite(f.resize((72, 72), Image.LANCZOS), (gx + 160, gy + 36))
    # casa única: quadros a 67 px e 134 px
    for i, f in enumerate(single):
        gx = 16 + i * 76
        gy = 512
        d.rectangle((gx, gy, gx + 47, gy + 47), outline=(46, 58, 92, 255))
        bg.alpha_composite(f.resize((67, 67), Image.LANCZOS), (gx - 10, gy - 10))
    for i, f in enumerate(single):
        gx = 640 + (i % 4) * 84
        gy = 550 + (i // 4) * 84
        bg.alpha_composite(f.resize((67, 67), Image.LANCZOS), (gx, gy))
    # chegada em tamanho de jogo (115 px) sobre uma casa
    for i, f in enumerate(arrive):
        gx = 16 + i * 130
        gy = 610
        d.rectangle((gx + 20, gy + 20, gx + 67, gy + 67), outline=(56, 70, 110, 255))
        bg.alpha_composite(f.resize((115, 115), Image.LANCZOS), (gx - 4, gy - 6))
    bg.convert('RGB').save(os.path.join(PREV, 'bolt-preview.jpg'), quality=92)
    # folha dos sprites originais (fundo escuro) para revisão de px
    for name, img in [('arrive', sheet(arrive)), ('burst', burst[0]), ('single', single[0]), ('mark', mark[0])]:
        b = Image.new('RGBA', img.size, (12, 16, 34, 255))
        b.alpha_composite(img)
        b.convert('RGB').save(os.path.join(PREV, 'sheet-%s.jpg' % name), quality=92)


def main():
    arrive = [build_arrive(k) for k in range(3)]
    burst = [build_burst(k) for k in range(8)]
    single = [build_burst_single(k) for k in range(8)]
    mark = [build_mark(k) for k in range(8)]
    save_webp(sheet(arrive), os.path.join(AV, 'bolt-arrive-sheet.webp'))
    save_webp(sheet(burst), os.path.join(AV, 'bolt-burst-sheet.webp'))
    save_webp(sheet(single), os.path.join(AV, 'bolt-burst-single-sheet.webp'))
    save_webp(sheet(mark), os.path.join(AV, 'bolt-mark-sheet.webp'))
    make_previews(arrive, burst, single, mark)
    print('previews em', PREV)


if __name__ == '__main__':
    main()
