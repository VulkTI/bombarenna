#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Utilidades dos sons do Revenante (BombArena): DSP, metricas e previews.

Usado por `gerar_revenante_sfx.py` (SFX do mundo) e por
`gerar_sel_personagem_revenante.py` (assinatura de selecao). Tudo em numpy +
soundfile + Pillow, sem scipy e sem samples.

- Sintese/filtros: FFT zero-fase (passa-alta/baixa/banda), ruido modelado,
  envelopes, harmônicos, etc.
- Metricas: pico, true peak 4x, RMS, DC, LUFS-I (BS.1770 simplificado:
  K-weighting + blocos de 400 ms / hop 100 ms + portoes -70 LUFS e -10 LU),
  bandas (sub/bass/lowmid/mid/highmid/air).
- Gravacao OGG: calibra o pico no arquivo DECODIFICADO (o Vorbis altera
  alguns centesimos de dB), como nos demais geradores de `fontes/novos/`.
- Preview: PNG com forma de onda + espectrograma em frequencia log +
  metricas e marcas de tempo (para revisao visual em docs/revenante/som/).
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np

SR = 44100

# Bandas espectrais (mesma divisao de mcs_analysis / LEIA-ME: sub, bass,
# lowmid, mid, highmid, air).
BANDS = (
    ("sub", 0.0, 60.0),
    ("bass", 60.0, 250.0),
    ("lowmid", 250.0, 500.0),
    ("mid", 500.0, 2000.0),
    ("highmid", 2000.0, 6000.0),
    ("air", 6000.0, None),
)
BAND_COLORS = (
    (96, 125, 255),   # sub
    (63, 224, 255),   # bass
    (64, 208, 160),   # lowmid
    (190, 214, 92),   # mid
    (255, 170, 64),   # highmid
    (255, 96, 140),   # air
)


# ---------------------------------------------------------------------------
# utilidades gerais
# ---------------------------------------------------------------------------
def db(x):
    return 10.0 ** (x / 20.0)


def to_db(x):
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


def norm_peak(x):
    return x / (np.max(np.abs(x)) + 1e-12)


def smoothstep(u):
    u = np.clip(u, 0.0, 1.0)
    return u * u * (3.0 - 2.0 * u)


def rise(t, t0, dur):
    """0 -> 1 em cosseno levantado a partir de t0 ao longo de dur."""
    u = np.clip((t - t0) / dur, 0.0, 1.0)
    return 0.5 - 0.5 * np.cos(np.pi * u)


def fall(t, t0, dur):
    """1 -> 0 em cosseno levantado a partir de t0 ao longo de dur."""
    u = np.clip((t - t0) / dur, 0.0, 1.0)
    return 0.5 + 0.5 * np.cos(np.pi * u)


def ramp(t, a):
    """Ataque sen^2 de duração a (0 -> 1)."""
    return np.sin(0.5 * np.pi * np.clip(t / max(a, 1e-9), 0.0, 1.0)) ** 2


def env_ad(n, attack, tau, sr=SR):
    """Ataque raised-cosine (attack s) + queda exponencial (tau s)."""
    t = np.arange(n) / sr
    a = np.clip(t / max(attack, 1e-6), 0.0, 1.0)
    a = 0.5 - 0.5 * np.cos(np.pi * a)
    return a * np.exp(-np.maximum(t - attack, 0.0) / tau)


def phase_of(freq, sr=SR, ph0=0.0):
    return 2.0 * np.pi * np.cumsum(freq) / sr + ph0


def add_at(buf, sig, start_s, gain=1.0, sr=SR):
    i0 = int(round(start_s * sr))
    if i0 >= len(buf):
        return
    m = min(len(sig), len(buf) - i0)
    if m > 0:
        buf[i0:i0 + m] += gain * sig[:m]


def add_pan(buf, sig, start_s, gain, pan, sr=SR):
    """Soma sig (mono) em buf (n,2) com pan -1..1 (lei do cosseno)."""
    i0 = int(round(start_s * sr))
    if i0 >= len(buf):
        return
    m = min(len(sig), len(buf) - i0)
    if m <= 0:
        return
    gl = math.cos(0.5 * math.pi * (0.5 + 0.5 * pan))
    gr = math.cos(0.5 * math.pi * (0.5 - 0.5 * pan))
    buf[i0:i0 + m, 0] += gain * gl * sig[:m]
    buf[i0:i0 + m, 1] += gain * gr * sig[:m]


# ---------------------------------------------------------------------------
# filtros e ruidos (FFT zero-fase)
# ---------------------------------------------------------------------------
def fft_filter(x, lowpass=0.0, highpass=0.0, order=2, pad=4096, sr=SR):
    """Filtro zero-phase no dominio da FFT (passa-alta + passa-baixa Butterworth)."""
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    nfft = 1 << (n + 2 * pad - 1).bit_length()
    xp = np.concatenate([np.zeros(pad), x, np.zeros(nfft - n - pad)])
    f = np.fft.rfftfreq(nfft, 1.0 / sr)
    h = np.ones_like(f)
    if highpass > 0:
        r = f / highpass
        h *= (r ** order) / np.sqrt(1.0 + r ** (2 * order))
    if lowpass > 0:
        r = f / lowpass
        h *= 1.0 / np.sqrt(1.0 + r ** (2 * order))
    y = np.fft.irfft(np.fft.rfft(xp) * h, nfft)
    return y[pad:pad + n]


def band_noise(rng, n, lo, hi, order=2, tilt=0.0, f_tilt=300.0, norm="peak"):
    """Ruido gaussiano modelado por passa-banda (lo, hi) com inclinacao f^-tilt.

    norm: "peak" (pico 1), "std" (desvio 1) ou None.
    """
    m = n + 2048
    w = rng.standard_normal(m)
    w -= w.mean()
    X = np.fft.rfft(w)
    f = np.maximum(np.fft.rfftfreq(m, 1.0 / SR), 1e-3)
    hp = (f / lo) ** order / np.sqrt(1.0 + (f / lo) ** (2 * order)) if lo > 0 else 1.0
    lp = 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order)) if hi > 0 else 1.0
    X *= hp * lp * (f / f_tilt) ** (-tilt)
    X[0] = 0.0
    y = np.fft.irfft(X, m)[:n]
    y -= y.mean()
    if norm == "peak":
        y /= np.max(np.abs(y)) + 1e-12
    elif norm == "std":
        y /= np.std(y) + 1e-12
    return y


def telegraph(n, rng, hz, sharp=1.8, sr=SR):
    """Tremulacao irregular 0..1 (ruido passbaixo + tanh)."""
    w = fft_filter(rng.standard_normal(n), lowpass=hz, order=1)
    w = w / (np.std(w) + 1e-12)
    return 0.5 + 0.5 * np.tanh(sharp * w)


def harmonic_stack(freq, weights, phases=None, sr=SR):
    """Pilha harmonica com f(t) variavel: sum_k w_k sin(k*phi + fase_k)."""
    ph = phase_of(freq, sr)
    y = np.zeros_like(freq, dtype=np.float64)
    for k, w in enumerate(weights, start=1):
        p0 = 0.0 if phases is None else phases[(k - 1) % len(phases)]
        y += w * np.sin(k * ph + p0)
    return y


# ---------------------------------------------------------------------------
# metricas
# ---------------------------------------------------------------------------
def _as_2d(z):
    z = np.asarray(z, dtype=np.float64)
    return z[:, None] if z.ndim == 1 else z


def _k_weight_freq_response(nf, sr):
    """Resposta em frequencia do K-weighting (ITU-R BS.1770-4)."""
    w = 2.0 * math.pi * np.arange(nf // 2 + 1, dtype=np.float64) / float(nf)
    z1 = np.exp(-1j * w)
    z2 = z1 * z1
    # estagio 1: high-shelf
    f0, G, Q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    K = math.tan(math.pi * f0 / float(sr))
    Vh = 10.0 ** (G / 20.0)
    Vb = Vh ** 0.4996667741545416
    a0 = 1.0 + K / Q + K * K
    b0 = (Vh + Vb * K / Q + K * K) / a0
    b1 = 2.0 * (K * K - Vh) / a0
    b2 = (Vh - Vb * K / Q + K * K) / a0
    a1 = 2.0 * (K * K - 1.0) / a0
    a2 = (1.0 - K / Q + K * K) / a0
    H = (b0 + b1 * z1 + b2 * z2) / (1.0 + a1 * z1 + a2 * z2)
    # estagio 2: highpass RLB
    f0, Q = 38.13547087602444, 0.5003270373238773
    K = math.tan(math.pi * f0 / float(sr))
    a0 = 1.0 + K / Q + K * K
    b0 = 1.0 / a0
    b1 = -2.0 / a0
    b2 = 1.0 / a0
    a1 = 2.0 * (K * K - 1.0) / a0
    a2 = (1.0 - K / Q + K * K) / a0
    H = H * (b0 + b1 * z1 + b2 * z2) / (1.0 + a1 * z1 + a2 * z2)
    return H


def integrated_lufs(x, sr=SR):
    """LUFS-I aproximado (BS.1770 simplificado). x: (n,) ou (n,c)."""
    x = _as_2d(x)
    n, ch = x.shape
    if n == 0:
        return None
    nf = 1
    while nf < n:
        nf <<= 1
    H = _k_weight_freq_response(nf, sr)
    y = np.fft.irfft(np.fft.rfft(x, n=nf, axis=0) * H[:, None], n=nf, axis=0)[:n]
    sq = np.sum(y * y, axis=1)
    block = max(1, int(round(0.4 * sr)))
    hop = max(1, int(round(0.1 * sr)))
    if n < block:
        z = float(np.mean(sq))
        return None if z <= 1e-12 else -0.691 + 10.0 * math.log10(z)
    csum = np.concatenate(([0.0], np.cumsum(sq)))
    starts = np.arange(0, n - block + 1, hop)
    z = np.maximum((csum[starts + block] - csum[starts]) / float(block), 0.0)
    keep = z > 10.0 ** ((-70.0 + 0.691) / 10.0)
    if not np.any(keep):
        return None
    z_abs = z[keep]
    keep2 = z_abs > float(np.mean(z_abs)) * 0.1  # portao relativo -10 LU
    if not np.any(keep2):
        keep2 = np.ones_like(z_abs, dtype=bool)
    zz = float(np.mean(z_abs[keep2]))
    return None if zz <= 1e-12 else -0.691 + 10.0 * math.log10(zz)


def _interp_phase_taps(phase, oversample=4, half_taps=8):
    d = np.arange(-half_taps, half_taps + 1, dtype=np.float64)
    nidx = oversample * d + phase
    return np.sinc(nidx / float(oversample)) * np.kaiser(len(d), 8.0)


def true_peak(x, oversample=4):
    """Pico real aproximado por sobreamostragem 4x (valor linear)."""
    x = _as_2d(x)
    pk = float(np.max(np.abs(x))) if x.size else 0.0
    if pk <= 0.0:
        return 0.0
    taps = [_interp_phase_taps(p, oversample) for p in range(1, oversample)]
    for ci in range(x.shape[1]):
        sig = x[:, ci]
        if len(sig) < 8:
            continue
        for h in taps:
            p = float(np.max(np.abs(np.convolve(sig, h, mode="same"))))
            if p > pk:
                pk = p
    return pk


def band_shares(z, sr=SR):
    """Energia por banda em % (mesmas bandas de mcs_analysis)."""
    x = _as_2d(z)
    mono = np.mean(x, axis=1)
    n = len(mono)
    if n == 0:
        return {name: 0.0 for name, _, _ in BANDS}
    win = np.hanning(n) if n >= 8 else np.ones(n)
    spec = np.abs(np.fft.rfft(mono * win)) ** 2
    freqs = np.fft.rfftfreq(n, 1.0 / float(sr))
    total = float(np.sum(spec)) + 1e-20
    out = {}
    for name, lo, hi in BANDS:
        mask = freqs >= lo if hi is None else ((freqs >= lo) & (freqs < hi))
        out[name] = 100.0 * float(np.sum(spec[mask])) / total
    return out


def measure(z, sr=SR, size_bytes=None):
    """Metricas completas do audio decodificado z (n,) ou (n,c)."""
    x = _as_2d(z)
    n, ch = x.shape
    pk = float(np.max(np.abs(x))) if n else 0.0
    rms = float(np.sqrt(np.mean(x * x))) if n else 0.0
    tp = true_peak(x)
    lu = integrated_lufs(x, sr)
    peak_db = float(to_db(pk))
    rms_db = float(to_db(rms))
    tp_db = float(to_db(tp))
    xr = np.asarray(z)
    m = {
        "samples": int(n),
        "duration_s": round(n / float(sr), 5),
        "channels": int(ch),
        "sample_rate": int(sr),
        "peak_db": round(peak_db, 2),
        "true_peak_db": round(tp_db, 2),
        "rms_db": round(rms_db, 2),
        "crest_db": round(peak_db - rms_db, 2),
        "lufs_i": round(float(lu), 2) if lu is not None else None,
        "dc": round(float(np.mean(x)), 7),
        "abs_first": float(np.max(np.abs(xr[0]))) if n else 0.0,
        "abs_last": float(np.max(np.abs(xr[-1]))) if n else 0.0,
        "full_scale_samples": int(np.sum(np.abs(x) >= 0.999)),
        "bands_pct": {k: round(v, 2) for k, v in band_shares(x, sr).items()},
    }
    if size_bytes is not None:
        m["size_bytes"] = int(size_bytes)
        m["kbps"] = round(size_bytes * 8.0 / (n / float(sr)) / 1000.0, 1)
    return m


# ---------------------------------------------------------------------------
# gravacao OGG com pico calibrado no arquivo decodificado
# ---------------------------------------------------------------------------
def write_ogg_calibrated(out_path, y, peak_db, sr=SR, compression=0.2,
                         tol_db=0.025, max_iter=18, verbose=True, label=None):
    """Grava y em OGG Vorbis e itera o ganho ate o pico DECODIFICADO cair em
    peak_db (+-tol_db). Devolve (z, metricas) com z decodificado."""
    import soundfile as sf

    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    y = np.asarray(y, dtype=np.float64)
    y = y - np.mean(y, axis=0)  # garante DC ~ 0 (antes de normalizar)
    target = db(peak_db)
    y = y / (np.max(np.abs(y)) + 1e-12) * target
    def _try(yy):
        sf.write(str(out_path), yy, sr, format="OGG", subtype="VORBIS", compression_level=compression)
        zz, sr_r = sf.read(str(out_path), always_2d=False)
        if sr_r != sr:
            raise RuntimeError(f"taxa inesperada no OGG: {sr_r}")
        pk = float(np.max(np.abs(zz)))
        return zz, pk, float(to_db(pk))

    z, pk, pk_db = _try(y)
    best = (abs(pk_db - peak_db), y, z, pk)  # (erro_db, y, z, pico_linear)
    for _ in range(max_iter - 1):
        if best[0] <= tol_db:
            break
        y = best[1] * (target / best[3]) ** 0.90
        z, pk, pk_db = _try(y)
        err = abs(pk_db - peak_db)
        if err < best[0]:
            best = (err, y, z, pk)
    if best[0] > tol_db:
        # O pico decodificado do Vorbis varia em degraus de ~0,01-0,03 dB:
        # varre ganhos finos em torno da correcao ideal e guarda o melhor.
        yb, pkb = best[1], best[3]
        g0 = target / pkb
        for k in range(1, 13):
            for sgn in (1, -1):
                gk = g0 * (1.0 + sgn * k * 0.0005)
                zk, pkk, pkd = _try(yb * gk)
                e = abs(pkd - peak_db)
                if e < best[0]:
                    best = (e, yb * gk, zk, pkk)
            if best[0] <= tol_db:
                break
    # garante que o arquivo em disco corresponde ao melhor candidato
    z, pk, pk_db = _try(best[1])
    m = measure(z, sr, size_bytes=out_path.stat().st_size)
    if verbose:
        name = label or out_path.name
        print(f"[OK] {name}: {m['duration_s']:.3f} s ({m['samples']} amostras)  "
              f"{m['channels']} canal(is)  {m['sample_rate']} Hz  "
              f"pico {m['peak_db']:.2f} dBFS  true peak {m['true_peak_db']:.2f} dBTP  "
              f"rms {m['rms_db']:.2f} dBFS  crista {m['crest_db']:.1f} dB  "
              f"LUFS-I {m['lufs_i']:.2f}  |ini| {m['abs_first']:.1e}  |fim| {m['abs_last']:.1e}")
    return z, m


# ---------------------------------------------------------------------------
# preview PNG (forma de onda + espectrograma + metricas)
# ---------------------------------------------------------------------------
def _load_font(size, bold=False, mono=False):
    from PIL import ImageFont

    candidates = []
    if mono:
        candidates += [r"C:\Windows\Fonts\consolab.ttf", r"C:\Windows\Fonts\consola.ttf"]
    elif bold:
        candidates += [r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\arialbd.ttf"]
    else:
        candidates += [r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arial.ttf"]
    for c in candidates:
        try:
            return ImageFont.truetype(c, size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=size)
    except Exception:
        return ImageFont.load_default()


def _colormap(v):
    """v: array 0..1 -> RGB uint8 (mapa escuro -> roxo -> magenta -> ambar -> creme)."""
    stops = np.array([
        [0.00, 6, 10, 22],
        [0.14, 14, 22, 58],
        [0.30, 38, 28, 112],
        [0.48, 104, 26, 132],
        [0.64, 196, 46, 104],
        [0.80, 248, 110, 46],
        [0.92, 255, 192, 64],
        [1.00, 255, 250, 218],
    ])
    out = np.zeros(v.shape + (3,), dtype=np.float64)
    for c in range(3):
        out[..., c] = np.interp(v, stops[:, 0], stops[:, c + 1])
    return np.clip(out, 0, 255).astype(np.uint8)


def _wrap_text(draw, s, font, max_w):
    """Quebra s em linhas de largura <= max_w (por palavras)."""
    words = s.split()
    lines, cur = [], ""
    for w in words:
        cand = w if not cur else cur + " " + w
        if draw.textlength(cand, font=font) <= max_w:
            cur = cand
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def plot_preview(out_png, z, sr, title, subtitle, metrics=None, marks=None, footer_extra=None):
    """Desenha um PNG de revisao: forma de onda (L/R ou mono) + RMS, eixo de
    tempo, espectrograma em frequencia log (30 Hz-18 kHz), marcas de tempo,
    metricas e barra de bandas. z: (n,) ou (n,c)."""
    from PIL import Image, ImageDraw

    z = np.asarray(z, dtype=np.float64)
    x = _as_2d(z)
    n, ch = x.shape
    dur = n / float(sr)
    if metrics is None:
        metrics = measure(z, sr, size_bytes=None)

    W, H = 1500, 860
    bg = (10, 14, 24)
    panel = (16, 22, 38)
    grid = (46, 58, 84)
    text = (226, 234, 248)
    dim = (142, 158, 186)
    accent = (63, 224, 255)
    accent2 = (255, 112, 168)
    amber = (255, 190, 70)
    img = Image.new("RGB", (W, H), bg)
    d = ImageDraw.Draw(img)

    f_title = _load_font(25, bold=True)
    f_sub = _load_font(15)
    f_small = _load_font(12)
    f_tiny = _load_font(11)
    f_mono = _load_font(13, mono=True)

    # cabecalho
    d.text((56, 18), title, font=f_title, fill=text)
    # legenda de cores do canal (mesma linha do titulo, alinhada a direita)
    if ch == 1:
        leg = "forma de onda: mono (ciano)  ·  curva branca = RMS"
    else:
        leg = "forma de onda: L (ciano) + R (rosa)  ·  curva branca = RMS do mid"
    d.text((W - 56 - d.textlength(leg, font=f_tiny), 28), leg, font=f_tiny, fill=(150, 168, 198))
    # subtitulo com quebra de linha automatica na largura util
    sub_lines = _wrap_text(d, subtitle, f_sub, W - 112)
    ysub = 50
    for sline in sub_lines[:3]:
        d.text((56, ysub), sline, font=f_sub, fill=dim)
        ysub += 19
    dy = max(0, ysub - 76)
    d.line([(56, 78 + dy), (W - 56, 78 + dy)], fill=(36, 46, 70), width=1)

    x0, x1 = 92, W - 56
    pw = x1 - x0

    # ---------------- painel da forma de onda ----------------
    wy0, wy1 = 98 + dy, 356 + dy
    d.rounded_rectangle([56, wy0, W - 56, wy1], radius=10, fill=panel, outline=(34, 46, 72))
    wmid = 0.5 * (wy0 + wy1)
    wh = wy1 - wy0 - 18
    pk = float(np.max(np.abs(x))) or 1.0
    ymax = pk * 1.12

    def ty(v):
        return wmid - (v / ymax) * (wh * 0.5)

    # grade vertical (tempo)
    # escolhe passo "bonito" de acordo com a duração
    if dur <= 0.22:
        step = 0.02
    elif dur <= 0.45:
        step = 0.05
    elif dur <= 0.95:
        step = 0.1
    else:
        step = 0.2
    tt = 0.0
    while tt <= dur + 1e-9:
        xx = x0 + (tt / dur) * pw
        d.line([(xx, wy0 + 4), (xx, wy1 - 4)], fill=(26, 36, 58), width=1)
        d.line([(xx, wy1 + 2), (xx, wy1 + 7)], fill=dim, width=1)
        lab = f"{tt:.2f}".rstrip("0").rstrip(".") if step < 0.1 else f"{tt:.1f}"
        d.text((xx + 4, wy1 + 9), lab.replace(".", ",") + " s" if tt == 0.0 else lab.replace(".", ","),
               font=f_tiny, fill=dim)
        tt += step
    # linhas horizontais
    for frac, lab in ((1.0, f"+{20*math.log10(pk):.2f}"), (0.5, "+0,5"), (0.0, "0"), (-0.5, "-0,5")):
        yy = ty(frac * pk)
        d.line([(x0, yy), (x1, yy)], fill=grid if frac != 0 else (86, 102, 134), width=1)
    d.text((64, ty(pk) - 7), "pico", font=f_tiny, fill=dim)
    d.text((64, ty(-pk) - 7), "−pico", font=f_tiny, fill=dim)

    # envelope por coluna de pixel
    cols = pw
    edges = np.linspace(0, n, cols + 1).astype(int)
    for ci in range(cols):
        a, b = edges[ci], edges[ci + 1]
        if b <= a:
            continue
        seg = x[a:b]
        if ch == 1:
            lo = float(np.min(seg[:, 0])); hi = float(np.max(seg[:, 0]))
            xx = x0 + ci
            d.line([(xx, ty(hi)), (xx, ty(lo) + 1)], fill=accent, width=1)
        else:
            # stereo: L em ciano, R em rosa (ambos semitransparentes pela mistura)
            for cidx, col in ((0, accent), (1, accent2)):
                lo = float(np.min(seg[:, cidx])); hi = float(np.max(seg[:, cidx]))
                xx = x0 + ci
                if abs(hi - lo) < 1e-9:
                    d.point((xx, ty(hi)), fill=col)
                else:
                    d.line([(xx, ty(hi)), (xx, ty(lo) + 1)], fill=col, width=1)
    # curva RMS (janela ~6 ms)
    rms_win = max(32, int(0.006 * sr))
    mono = np.mean(x, axis=1)
    if n > rms_win:
        cs = np.concatenate(([0.0], np.cumsum(mono * mono)))
        centers = np.arange(rms_win // 2, n - rms_win // 2, max(1, rms_win // 2))
        rv = np.sqrt(np.maximum((cs[centers + rms_win // 2] - cs[centers - rms_win // 2]) / rms_win, 0.0))
        pts = []
        for cidx, val in zip(centers, rv):
            xx = x0 + (cidx / max(n - 1, 1)) * pw
            pts.append((xx, ty(val)))
            pts.append((xx, ty(-val)))
        # desenha +/- RMS como linhas finas claras
        pos = [(px, py) for k, (px, py) in enumerate(pts) if k % 2 == 0]
        neg = [(px, py) for k, (px, py) in enumerate(pts) if k % 2 == 1]
        if len(pos) > 1:
            d.line(pos, fill=(245, 248, 255), width=2)
            d.line(neg, fill=(245, 248, 255), width=2)
    # linha de pico
    d.line([(x0, ty(pk)), (x1, ty(pk))], fill=amber, width=1)
    d.line([(x0, ty(-pk)), (x1, ty(-pk))], fill=amber, width=1)

    # ---------------- painel do espectrograma ----------------
    sy0, sy1 = 398 + dy, 720 + dy
    d.rounded_rectangle([56, sy0, W - 56, sy1], radius=10, fill=panel, outline=(34, 46, 72))
    f_lo, f_hi = 30.0, 18000.0
    nfft = 1024 if dur < 0.62 else 2048
    win = np.hanning(nfft)
    half = nfft // 2
    xp = np.pad(mono, (half, half))
    sw, sh = pw, sy1 - sy0 - 6
    # espectro por coluna (janela centrada no tempo de cada coluna)
    pos = (np.arange(sw) / max(sw - 1, 1) * (n - 1)).astype(int)
    cols_spec = np.empty((sw, nfft // 2 + 1), dtype=np.float64)
    for i, p in enumerate(pos):
        seg = xp[p:p + nfft] * win
        cols_spec[i] = np.abs(np.fft.rfft(seg)) ** 2
    # eixo log de frequencia (linha 0 = topo = f_hi)
    logf = np.linspace(math.log(f_hi), math.log(f_lo), sh)
    fq = np.exp(logf)
    bins = fq * nfft / float(sr)
    b0 = np.clip(np.floor(bins).astype(int), 0, nfft // 2 - 1)
    bf = np.clip(bins - b0, 0.0, 1.0)
    spec_mean = np.mean(cols_spec, axis=0) + 1e-20
    mat = cols_spec[:, b0] * (1.0 - bf) + cols_spec[:, b0 + 1] * bf  # (sw, sh)
    # normaliza pelo maximo do espectro medio em dB e converte para dB
    ref = float(np.max(cols_spec[:, 1:])) + 1e-20
    dbmat = 10.0 * np.log10(mat / ref + 1e-20)
    floor_db = -78.0
    v = np.clip((dbmat - floor_db) / (0.0 - floor_db), 0.0, 1.0).T  # (sh, sw)
    rgb = _colormap(v)
    spec_img = Image.fromarray(rgb, mode="RGB")
    img.paste(spec_img, (x0, sy0 + 3))
    # rotulos de frequencia
    d.rectangle([x0, sy0 + 3, x0 + 44, sy1 - 3], fill=panel)
    for fq_lab in (50, 100, 250, 500, 1000, 2000, 4000, 8000, 16000):
        yy = sy0 + 3 + int((math.log(f_hi) - math.log(fq_lab)) / (math.log(f_hi) - math.log(f_lo)) * sh)
        d.line([(x0, yy), (x0 + 5, yy)], fill=dim, width=1)
        lab = f"{fq_lab/1000:g}k" if fq_lab >= 1000 else f"{fq_lab:g}"
        d.text((x0 - 8 - d.textlength(lab, font=f_tiny), yy - 6), lab, font=f_tiny, fill=dim)
    # grade vertical do espectrograma alinhada ao tempo
    tt = 0.0
    while tt <= dur + 1e-9:
        xx = x0 + (tt / dur) * pw
        d.line([(xx, sy0 + 3), (xx, sy0 + 12)], fill=(200, 214, 236), width=1)
        tt += step

    # marcas de tempo (linhas verticais em ambos os paineis + rotulo)
    if marks:
        for k, (mt, mlab) in enumerate(marks):
            xx = x0 + (mt / dur) * pw
            for yy0, yy1 in ((wy0 + 6, wy1 - 6), (sy0 + 6, sy1 - 6)):
                yy = yy0
                while yy < yy1:
                    d.line([(xx, yy), (xx, min(yy + 5, yy1))], fill=(255, 214, 120), width=1)
                    yy += 10
            tw = d.textlength(mlab, font=f_tiny)
            lx = min(max(xx + 5, x0 + 4), x1 - tw - 6)
            ly = wy0 + 6 + (k % 2) * 16
            d.rectangle([lx - 3, ly - 1, lx + tw + 3, ly + 13], fill=(28, 34, 52))
            d.text((lx, ly), mlab, font=f_tiny, fill=(255, 220, 140))

    # ---------------- rodape: metricas + bandas ----------------
    fy = 744 + dy
    d.line([(56, fy - 8), (W - 56, fy - 8)], fill=(36, 46, 70), width=1)
    lu_s = f"LUFS-I ≈ {metrics['lufs_i']:.2f}" if metrics.get("lufs_i") is not None else "LUFS-I n/d"
    line1 = (f"duração {metrics['duration_s']:.3f} s ({metrics['samples']} amostras)  ·  "
             f"{'mono' if ch == 1 else 'estéreo'}  ·  {sr} Hz  ·  "
             f"pico {metrics['peak_db']:.2f} dBFS  ·  true peak {metrics['true_peak_db']:.2f} dBTP  ·  "
             f"RMS {metrics['rms_db']:.2f} dBFS  ·  crista {metrics['crest_db']:.1f} dB  ·  "
             f"{lu_s}")
    d.text((56, fy), line1, font=f_mono, fill=text)
    line2 = (f"DC {metrics['dc']:+.6f}  ·  |1ª amostra| {metrics['abs_first']:.1e}  ·  "
             f"|última amostra| {metrics['abs_last']:.1e}  ·  amostras em full scale {metrics['full_scale_samples']}"
             + (f"  ·  {footer_extra}" if footer_extra else ""))
    d.text((56, fy + 22), line2, font=f_mono, fill=dim)

    # barra de bandas
    by = fy + 52
    bx0, bx1 = 56, 56 + 760
    d.text((bx0, by - 2), "bandas", font=f_tiny, fill=dim)
    bands = metrics["bands_pct"]
    bx = bx0 + 52
    bw = bx1 - bx
    for (name, _, _), col in zip(BANDS, BAND_COLORS):
        wseg = max(1, int(round(bands[name] / 100.0 * bw)))
        d.rectangle([bx, by, min(bx + wseg, bx1), by + 12], fill=col)
        bx = min(bx + wseg, bx1)
    # legenda
    lx = bx1 + 22
    for (name, _, _), col in zip(BANDS, BAND_COLORS):
        d.rectangle([lx, by, lx + 9, by + 12], fill=col)
        s = f"{name} {bands[name]:.0f}%"
        d.text((lx + 13, by - 2), s, font=f_tiny, fill=text)
        lx += 13 + int(d.textlength(s, font=f_tiny)) + 14

    out_png = Path(out_png)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    img.save(str(out_png), optimize=True)
    return out_png
