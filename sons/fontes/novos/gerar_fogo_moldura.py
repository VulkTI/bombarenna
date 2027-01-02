#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fogo da moldura (modo dificil) - SFX procedural do BombArena.

Toca quando o card do mapa entra em `.is-hard-hold` (800 ms de animacao: o fogo
acende em focos na esquerda, corre pela moldura ate a direita e assenta em brasas).

Sintese 100% procedural (numpy + soundfile), deterministica (seed fixa):
  - sopro quente 135-4400 Hz em 5 bandas com envelope dinamico e pan esquerda->direita;
  - pequenos "puffs" nos focos secundarios (lado direito e base);
  - halo tonal ambar (D3 + A3 + D4, quinta aberta) bem discreto;
  - estalos de madeira / pops / faisca / brasas em pontos discretos, sem metralhar;
  - master: passa-altas 70 Hz, passa-baixas 5 kHz (2 estagios), fade final suave,
    pico decodificado do OGG calibrado em -4,0 dBFS.
  - OGG Vorbis com compression_level 0.1 (alta qualidade; 27 KB).

Uso (a partir de bomberman/):
    py tmp_sfx/audio-fogo-moldura/gerar_fogo_moldura.py

Saidas nesta pasta:
    fogo_moldura.wav  (24 bits, intermediario)
    fogo_moldura.ogg  (OGG Vorbis 44,1 kHz, estereo, 0,820 s, pico -4,0 dBFS)

Conferencia (a partir de bomberman/):
    py C:/Users/Usuario/.config/opencode/skills/procedural-audio/scripts/mc_sound.py info tmp_sfx/audio-fogo-moldura/fogo_moldura.ogg
    py C:/Users/Usuario/.config/opencode/skills/procedural-audio/scripts/mc_sound.py analyze tmp_sfx/audio-fogo-moldura/fogo_moldura.ogg --marks "ignicao=0-0.12,varredura=0.12-0.40,cobertura=0.40-0.62,brasas=0.62-0.82"
    py C:/Users/Usuario/.config/opencode/skills/procedural-audio/scripts/mc_sound.py plot tmp_sfx/audio-fogo-moldura/fogo_moldura.ogg -o tmp_sfx/audio-fogo-moldura/preview.png --marks "ignicao=0-0.12,varredura=0.12-0.40,cobertura=0.40-0.62,brasas=0.62-0.82" --target-duration 0.80 --width 1400 --height 680
"""
from __future__ import annotations

import math
import os
from pathlib import Path

import numpy as np
import soundfile as sf

# ---------------------------------------------------------------------------
# Parametros gerais
# ---------------------------------------------------------------------------
SR = 44100
DUR = 0.82                       # 0,80-0,85 s pedido; 36162 amostras exatas
N = int(round(SR * DUR))
TARGET_PEAK_DB = -4.0            # pico medido no OGG decodificado
OGG_COMPRESSION = 0.1            # OGG Vorbis de alta qualidade (mc_sound.py usa 0.2)
SEED = 20270101
HERE = Path(__file__).resolve().parent
OUT_OGG = HERE / "fogo_moldura.ogg"
OUT_WAV = HERE / "fogo_moldura.wav"

TWO_PI = 2.0 * math.pi


# ---------------------------------------------------------------------------
# Utilidades de sinal
# ---------------------------------------------------------------------------
def rms(x) -> float:
    x = np.asarray(x, dtype=np.float64)
    return float(np.sqrt(np.mean(x * x)))


def peak(x) -> float:
    return float(np.max(np.abs(x)))


def norm_peak(x, target: float = 1.0):
    p = peak(x)
    return x if p <= 1e-12 else x * (target / p)


def smoothstep(a: float, b: float, x):
    u = np.clip((x - a) / (b - a), 0.0, 1.0)
    return u * u * (3.0 - 2.0 * u)


def gauss_smooth(y, sigma: float):
    if sigma <= 0.0:
        return y
    r = int(math.ceil(sigma * 3.5))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    yp = np.pad(y, (r, r), mode="edge")
    return np.convolve(yp, k, mode="valid")


def curve(t, points, smooth_ms: float = 0.0):
    """Interpola pontos (tempo, valor) e arredonda os cantos com Gaussiana."""
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    y = np.interp(t, xs, ys)
    if smooth_ms > 0.0:
        y = gauss_smooth(y, smooth_ms * 1e-3 * SR)
    return y


def next_fast_len(n: int) -> int:
    # Potencia de 2: sobra folga para o filtro de fase zero nao dar volta circular.
    return 1 << (max(1, n) - 1).bit_length()


def fft_eq(x, hp: float = 0.0, lp: float = 0.0, stages: int = 2,
           q: float = 0.7071067811865476, pad: int = 8192):
    """Filtro passa-altas/passa-baixas de fase zero (magnitude de biquad analogico)."""
    x = np.asarray(x, dtype=np.float64)
    if hp <= 0.0 and lp <= 0.0:
        return x.copy()
    n = x.shape[0]
    nfft = next_fast_len(n + pad)
    freqs = np.fft.rfftfreq(nfft, 1.0 / SR)
    resp = np.ones_like(freqs)
    tiny = 1e-12
    if lp > 0.0:
        r = freqs / float(lp)
        resp *= (1.0 / np.sqrt((1.0 - r * r) ** 2 + (r / q) ** 2 + tiny)) ** stages
    if hp > 0.0:
        r = freqs / float(hp)
        resp *= ((r * r) / np.sqrt((1.0 - r * r) ** 2 + (r / q) ** 2 + tiny)) ** stages
    spec = np.fft.rfft(x, n=nfft, axis=0)
    if spec.ndim == 2:
        resp = resp[:, None]
    y = np.fft.irfft(spec * resp, n=nfft, axis=0)
    return y[:n]


def pan_gains(pan):
    """Pan de potencia constante: pan -1..1 -> ganhos (L, R)."""
    th = (np.clip(pan, -1.0, 1.0) + 1.0) * (math.pi / 4.0)
    return np.cos(th), np.sin(th)


def stereo_band(n: int, rng, hp: float, lp: float, width: float,
                stages: int = 2) -> np.ndarray:
    """Ruido estereo de banda com RMS 1 por canal e correlacao controlada por width.

    M e S sao ruidos independentes, filtrados e normalizados; L=M+w*S, R=M-w*S.
    width=0 -> mono; width=0.3 -> correlacao ~0.83; width=0.5 -> ~0.6.
    """
    mid = fft_eq(rng.standard_normal(n), hp, lp, stages)
    side = fft_eq(rng.standard_normal(n), hp, lp, stages)
    mid /= max(rms(mid), 1e-12)
    side /= max(rms(side), 1e-12)
    k = 1.0 / math.sqrt(1.0 + width * width)
    return np.stack([(mid + width * side) * k, (mid - width * side) * k], axis=1)


def pan_mono(sig: np.ndarray, pan) -> np.ndarray:
    gl, gr = pan_gains(pan)
    return np.stack([sig * gl, sig * gr], axis=1)


def soft_knee(x: np.ndarray, threshold: float = 0.60, ceiling: float = 0.90) -> np.ndarray:
    """Doma apenas os raros picos acima de `threshold` com uma curva tanh macia.

    Nao mexe no corpo do sinal (abaixo de 60% do pico) e reduz o crest factor do
    leito de ruido sem achatar a envoltoria dinamica, evitando que um pico isolado
    de 4-5 sigma deixe o resto do sopro baixo demais.
    """
    y = norm_peak(x, 1.0)
    a = np.abs(y)
    over = a > threshold
    if np.any(over):
        span = ceiling - threshold
        a[over] = threshold + span * np.tanh((a[over] - threshold) / span)
    return norm_peak(np.sign(y) * a, 1.0)


# ---------------------------------------------------------------------------
# 1) Sopro quente: 5 bandas, envelope com ataque suave (~16 ms) e pan L -> R
# ---------------------------------------------------------------------------
# Ataque: 6 ms -> 22 ms (16 ms uteis, com arredondamento de 3 ms). Pico por volta
# de 320 ms (fogo contornando a moldura); queda a partir de 450 ms; brasas no fim.
BREATH_ENV = [
    (0.000, 0.000), (0.006, 0.000), (0.022, 0.64), (0.050, 0.60),
    (0.085, 0.66), (0.120, 0.72), (0.165, 0.80), (0.220, 0.90),
    (0.280, 0.97), (0.330, 1.00), (0.390, 0.98), (0.450, 0.90),
    (0.515, 0.80), (0.580, 0.70), (0.635, 0.60), (0.690, 0.50),
    (0.730, 0.37), (0.760, 0.22), (0.780, 0.11), (0.795, 0.040),
    (0.807, 0.000), (0.820, 0.000),
]

# Pan: comeca na esquerda (focos iniciais), atravessa para a direita junto com a
# faisca tardia (~0.39 s) e volta ao centro no assentamento.
BREATH_PAN = [
    (0.000, -0.45), (0.060, -0.45), (0.140, -0.34), (0.240, -0.12),
    (0.340, 0.14), (0.430, 0.38), (0.520, 0.48), (0.600, 0.38),
    (0.680, 0.22), (0.750, 0.08), (0.820, 0.00),
]

# (nome, hp, lp, width, ganho, curva de peso ao longo do tempo)
# A soma das bandas foi ajustada para uma queda suave: corpo forte em 250-1,5 kHz,
# highmid/ar (2-4 kHz) presentes para o "brasa" sem chegar a agudos cortantes.
BREATH_BANDS = [
    ("corpo", 135.0, 420.0, 0.15, 1.00, [
        (0.00, 0.92), (0.08, 0.88), (0.20, 0.78), (0.34, 0.72), (0.48, 0.80),
        (0.62, 0.92), (0.74, 1.00), (0.82, 0.95)]),
    ("lowmid", 300.0, 820.0, 0.28, 0.92, [
        (0.00, 0.95), (0.08, 0.95), (0.22, 0.86), (0.38, 0.76), (0.52, 0.78),
        (0.66, 0.84), (0.76, 0.92), (0.82, 0.90)]),
    ("mid", 620.0, 1750.0, 0.42, 0.78, [
        (0.00, 0.42), (0.07, 0.40), (0.15, 0.54), (0.25, 0.74), (0.35, 0.95),
        (0.45, 0.94), (0.55, 0.76), (0.65, 0.56), (0.74, 0.40), (0.82, 0.30)]),
    ("highmid", 1300.0, 3000.0, 0.54, 0.54, [
        (0.00, 0.12), (0.07, 0.10), (0.16, 0.23), (0.26, 0.42), (0.36, 0.64),
        (0.45, 0.61), (0.55, 0.44), (0.65, 0.29), (0.74, 0.17), (0.82, 0.10)]),
    ("ar", 2400.0, 4400.0, 0.58, 0.22, [
        (0.00, 0.00), (0.11, 0.00), (0.22, 0.06), (0.34, 0.13), (0.44, 0.12),
        (0.56, 0.07), (0.68, 0.025), (0.80, 0.00), (0.82, 0.00)]),
]


def build_breath(t, rng) -> np.ndarray:
    env = curve(t, BREATH_ENV, smooth_ms=3.0)
    # Flutter macio de chama (10 Hz + 6 Hz + 17 Hz), profundidade total ~ +/-9%.
    flutter = (1.0
               + 0.050 * np.sin(TWO_PI * 10.9 * t + 0.4)
               + 0.030 * np.sin(TWO_PI * 6.1 * t + 1.7)
               + 0.016 * np.sin(TWO_PI * 16.8 * t + 2.2))
    flutter *= 1.0 + 0.045 * np.sin(TWO_PI * 2.3 * t + 0.9)
    env = env * flutter
    pan = curve(t, BREATH_PAN, smooth_ms=24.0)
    gl, gr = pan_gains(pan)
    pg = np.stack([gl, gr], axis=1)

    out = np.zeros((N, 2), dtype=np.float64)
    for _name, hp, lp, width, gain, pts in BREATH_BANDS:
        band = stereo_band(N, rng, hp, lp, width, stages=2)
        w = curve(t, pts, smooth_ms=12.0)
        out += band * (env * w * gain)[:, None] * pg
    return soft_knee(out, threshold=0.60, ceiling=0.90)


# ---------------------------------------------------------------------------
# 2) Puffs dos focos secundarios (lado direito e base)
# ---------------------------------------------------------------------------
def build_puff(t, rng, t0: float, attack: float, tau: float, pan: float,
               gain: float) -> np.ndarray:
    u = t - t0
    up = np.maximum(u, 0.0)
    # Ataque arredondado e queda exponencial; 0 antes de t0.
    env_low = np.where(u >= 0.0, smoothstep(0.0, attack, up) * np.exp(-up / tau), 0.0)
    env_hi = np.where(u >= 0.0, smoothstep(0.0, attack * 0.85, up) * np.exp(-up / (tau * 0.72)), 0.0)
    low = stereo_band(N, rng, 170.0, 620.0, 0.26, stages=2)
    hi = stereo_band(N, rng, 520.0, 1500.0, 0.44, stages=2)
    sig = low * (env_low * 0.88)[:, None] + hi * (env_hi * 0.48)[:, None]
    gl, gr = pan_gains(pan)
    sig *= np.array([gl, gr])[None, :]
    return norm_peak(sig, gain)


# ---------------------------------------------------------------------------
# 3) Halo tonal ambar (D3 + A3 + D4): quinta aberta, quase subliminar
# ---------------------------------------------------------------------------
GLOW_ENV = [
    (0.000, 0.00), (0.045, 0.00), (0.110, 0.40), (0.200, 0.70),
    (0.320, 0.95), (0.420, 0.90), (0.540, 0.76), (0.650, 0.60),
    (0.720, 0.46), (0.765, 0.28), (0.790, 0.12), (0.805, 0.025),
    (0.815, 0.00), (0.820, 0.00),
]


def build_glow(t) -> np.ndarray:
    env = curve(t, GLOW_ENV, smooth_ms=9.0)
    drift = (1.0 + 0.10 * np.sin(TWO_PI * 3.7 * t + 0.8)
             + 0.04 * np.sin(TWO_PI * 1.3 * t + 2.1))
    voices = [
        # (hz, amp, pan, harmonicos [(mult, peso)], fase)
        (146.832, 0.80, -0.28, [(1, 1.00), (2, 0.16), (3, 0.055)], 0.20),
        (220.000, 0.62, 0.08, [(1, 1.00), (2, 0.12), (3, 0.040)], 1.10),
        (293.665, 0.36, 0.30, [(1, 1.00), (2, 0.08)], 2.35),
    ]
    out = np.zeros((N, 2), dtype=np.float64)
    for hz, amp, pan, harms, ph in voices:
        tone = np.zeros(N, dtype=np.float64)
        for mult, weight in harms:
            tone += weight * np.sin(TWO_PI * hz * mult * t + ph * mult)
        tone *= amp * env * drift
        gl, gr = pan_gains(pan)
        out[:, 0] += tone * gl
        out[:, 1] += tone * gr
    out = fft_eq(out, hp=100.0, lp=1100.0, stages=1, pad=2048)
    return norm_peak(out)


# ---------------------------------------------------------------------------
# 4) Crepitar discreto: madeira, pop, faisca e brasa (todos arredondados)
# ---------------------------------------------------------------------------
def _reson(tt, f, tau, phase=0.0, attack=0.0010):
    return np.sin(TWO_PI * f * tt + phase) * np.exp(-tt / tau) * smoothstep(0.0, attack, tt)


def _burst(rng, tt, hp, lp, tau, attack=0.0010, stages=2):
    x = fft_eq(rng.standard_normal(len(tt)), hp=hp, lp=lp, stages=stages, pad=2048)
    x *= smoothstep(0.0, attack, tt) * np.exp(-tt / tau)
    return norm_peak(x)


def _tail_fade(x, fade=0.008):
    m = min(len(x), max(2, int(fade * SR)))
    x = x.copy()
    x[-m:] *= np.cos(0.5 * np.pi * np.linspace(0.0, 1.0, m)) ** 2
    return x


def crackle_wood(rng, bright=0.0, roundness=0.0) -> np.ndarray:
    """Estalo de madeira: estalo de ruido arredondado (1-3,5 kHz) + corpo ressonante
    curto + baque macio. O ruido e o protagonista para o estalo se destacar do sopro."""
    dur = 0.115
    n = int(dur * SR)
    tt = np.arange(n, dtype=np.float64) / SR
    f1 = rng.uniform(340.0, 490.0) * (1.0 + 0.12 * bright) * (1.0 - 0.06 * roundness)
    ratios = [1.0, rng.uniform(1.48, 1.70), rng.uniform(2.22, 2.65), rng.uniform(3.05, 3.45)]
    amps = [0.92, 0.40, 0.19, 0.08]
    taus = [rng.uniform(0.026, 0.038) * (1.0 + 0.15 * roundness),
            rng.uniform(0.015, 0.022), rng.uniform(0.008, 0.012), 0.005]
    body = np.zeros(n)
    for i, (r, a, tau) in enumerate(zip(ratios, amps, taus)):
        body += a * _reson(tt, f1 * r, tau, phase=rng.uniform(0.0, TWO_PI),
                           attack=0.0012 + 0.0002 * i)
    body = norm_peak(body)

    low_burst = _burst(rng, tt, hp=720.0 + 150.0 * bright, lp=2550.0 + 250.0 * bright,
                       tau=rng.uniform(0.0055, 0.0085), attack=0.0015)
    snap = _burst(rng, tt, hp=1500.0 + 150.0 * bright, lp=3400.0 + 200.0 * bright,
                  tau=rng.uniform(0.0028, 0.0042), attack=0.0011)
    thump = _burst(rng, tt, hp=260.0, lp=820.0, tau=rng.uniform(0.022, 0.032), attack=0.0018)

    body_w = 0.50 + 0.22 * roundness
    snap_w = 0.70 - 0.22 * roundness
    mix = body_w * body + 0.74 * low_burst + snap_w * snap + 0.22 * thump

    # Micro-estalo de acompanhamento (nem todo estalo tem; intervalo irregular).
    if rng.random() < 0.62:
        delay = int(round(rng.uniform(0.014, 0.030) * SR))
        if delay + 400 < n:
            seg = tt[:n - delay]
            f2 = f1 * rng.uniform(1.16, 1.40)
            mini_body = norm_peak(_reson(seg, f2, rng.uniform(0.009, 0.014),
                                         phase=rng.uniform(0.0, TWO_PI), attack=0.0012))
            mini_burst = _burst(rng, seg, hp=1000.0, lp=2900.0,
                                tau=rng.uniform(0.0038, 0.0055), attack=0.0012)
            mini_snap = _burst(rng, seg, hp=1600.0, lp=3450.0,
                               tau=rng.uniform(0.0022, 0.0034), attack=0.0010)
            sub = 0.40 * mini_body + 0.72 * mini_burst + 0.55 * mini_snap
            mix[delay:] += rng.uniform(0.26, 0.38) * sub

    mix = fft_eq(mix, lp=3950.0, stages=2, pad=2048)
    return norm_peak(_tail_fade(mix))


def crackle_pop(rng, bright=0.0) -> np.ndarray:
    """Pop curto de ember: estalo de ruido macio (1-3,6 kHz) com corpo fino."""
    dur = 0.075
    n = int(dur * SR)
    tt = np.arange(n, dtype=np.float64) / SR
    f1 = rng.uniform(500.0, 740.0) * (1.0 + 0.10 * bright)
    ratios = [1.0, rng.uniform(1.54, 1.82), rng.uniform(2.30, 2.85)]
    amps = [0.80, 0.36, 0.16]
    taus = [rng.uniform(0.013, 0.021), rng.uniform(0.008, 0.012), rng.uniform(0.005, 0.007)]
    body = np.zeros(n)
    for r, a, tau in zip(ratios, amps, taus):
        body += a * _reson(tt, f1 * r, tau, phase=rng.uniform(0.0, TWO_PI), attack=0.0011)
    body = norm_peak(body)

    mid_burst = _burst(rng, tt, hp=900.0 + 150.0 * bright, lp=2950.0 + 250.0 * bright,
                       tau=rng.uniform(0.0044, 0.0062), attack=0.0014)
    snap = _burst(rng, tt, hp=1700.0 + 150.0 * bright, lp=3500.0 + 150.0 * bright,
                  tau=rng.uniform(0.0024, 0.0036), attack=0.0010)
    puff = _burst(rng, tt, hp=430.0, lp=1100.0, tau=rng.uniform(0.016, 0.024), attack=0.0017)
    mix = 0.38 * body + 0.66 * mid_burst + 0.64 * snap + 0.15 * puff

    if rng.random() < 0.35:
        delay = int(round(rng.uniform(0.007, 0.013) * SR))
        if delay + 200 < n:
            seg = tt[:n - delay]
            sub = 0.82 * _burst(rng, seg, hp=1600.0, lp=3450.0,
                                tau=rng.uniform(0.0026, 0.0040), attack=0.0010)
            sub += 0.32 * _reson(seg, f1 * 1.3, 0.007, attack=0.0011)
            mix[delay:] += rng.uniform(0.24, 0.34) * sub

    mix = fft_eq(mix, lp=3950.0, stages=2, pad=2048)
    return norm_peak(_tail_fade(mix))


def crackle_spark(rng) -> np.ndarray:
    """Faisca/estalinhos eletricos: crepitar curto e arredondado (1,4-4 kHz)."""
    dur = 0.135
    n = int(dur * SR)
    tt = np.arange(n, dtype=np.float64) / SR

    burst = _burst(rng, tt, hp=1500.0, lp=3550.0, tau=rng.uniform(0.0040, 0.0055), attack=0.0013)

    # Crepitar curto: 4 micro-estalos com intervalos e pesos irregulares + continuo macio.
    sizzle = np.zeros(n)
    delays = np.cumsum(rng.uniform(0.006, 0.011, 4)) + rng.uniform(0.003, 0.007)
    weights = [0.64, 0.48, 0.34, 0.22]
    for d, w in zip(delays, weights):
        i = int(round(d * SR))
        if i + 300 >= n:
            continue
        seg = tt[:n - i]
        g = _burst(rng, seg, hp=rng.uniform(1750.0, 2300.0), lp=rng.uniform(3450.0, 3850.0),
                   tau=rng.uniform(0.0022, 0.0036), attack=0.0010)
        sizzle[i:] += w * g
    cont = fft_eq(rng.standard_normal(n), hp=1600.0, lp=3150.0, stages=2, pad=2048)
    cont *= smoothstep(0.0, 0.004, tt) * np.exp(-tt / 0.040)
    sizzle += 0.20 * norm_peak(cont)

    low = _reson(tt, rng.uniform(285.0, 350.0), 0.016, phase=rng.uniform(0.0, TWO_PI), attack=0.0018)
    mix = 0.72 * burst + 0.78 * sizzle + 0.08 * low
    mix = fft_eq(mix, lp=4000.0, stages=2, pad=2048)
    return norm_peak(_tail_fade(mix, fade=0.012))


def crackle_ember(rng) -> np.ndarray:
    """Brasa assentando: 'pof' macio e grave-medio, sem agudo."""
    dur = 0.115
    n = int(dur * SR)
    tt = np.arange(n, dtype=np.float64) / SR
    f1 = rng.uniform(285.0, 360.0)
    ratios = [1.0, rng.uniform(1.46, 1.62), rng.uniform(2.08, 2.38)]
    amps = [0.92, 0.31, 0.12]
    taus = [rng.uniform(0.030, 0.042), rng.uniform(0.016, 0.023), rng.uniform(0.008, 0.012)]
    body = np.zeros(n)
    for r, a, tau in zip(ratios, amps, taus):
        body += a * _reson(tt, f1 * r, tau, phase=rng.uniform(0.0, TWO_PI), attack=0.0017)
    body = norm_peak(body)
    burst = _burst(rng, tt, hp=520.0, lp=1650.0, tau=rng.uniform(0.009, 0.013), attack=0.0020)
    mix = 0.86 * body + 0.30 * burst
    mix = fft_eq(mix, lp=2700.0, stages=2, pad=2048)
    return norm_peak(_tail_fade(mix))


# Linha do tempo dos estalos: (tempo_s, tipo, pan, ganho_relativo).
# Segue os focos da animacao: esquerda (0-0,08 s), direita (0,12 s), base (0,18 s),
# varredura (0,25-0,36 s), faisca tardia no topo-direito (0,395 s), fechamento e
# assentamento (0,47-0,73 s). Intervalos irregulares de 36 a 80 ms.
# Ganhos relativos ao pico do sopro (1,0): os estalos viram picos de ~-10 a -14 dBFS
# no arquivo final, audíveis e nítidos sem competir com o corpo quente.
CRACKLES = [
    (0.042, "spark", -0.50, 0.240, {}),
    (0.086, "wood", -0.18, 0.420, {"bright": -0.10}),
    (0.122, "wood", 0.44, 0.480, {"bright": 0.15}),
    (0.180, "pop", 0.10, 0.540, {"bright": 0.05}),
    (0.252, "wood", -0.30, 0.620, {"bright": -0.05, "roundness": 0.2}),
    (0.313, "pop", 0.00, 0.800, {"bright": 0.05}),
    (0.355, "pop", 0.34, 0.680, {"bright": 0.20}),
    (0.395, "spark", 0.52, 0.680, {}),
    (0.468, "wood", -0.15, 0.620, {"bright": -0.05}),
    (0.548, "pop", 0.24, 0.500, {"bright": 0.0}),
    (0.625, "ember", -0.36, 0.440, {}),
    (0.686, "wood", 0.12, 0.440, {"bright": -0.20, "roundness": 0.8}),
    (0.730, "pop", 0.30, 0.230, {"bright": -0.10}),
]


def build_crackles(t) -> np.ndarray:
    # RNG proprio para os estalos (nao depende da ordem em que o sopro consome numeros).
    rng = np.random.default_rng(SEED + 101)
    out = np.zeros((N, 2), dtype=np.float64)
    for time_s, kind, pan, gain, kw in CRACKLES:
        if kind == "wood":
            sig = crackle_wood(rng, **kw)
        elif kind == "pop":
            sig = crackle_pop(rng, **kw)
        elif kind == "spark":
            sig = crackle_spark(rng)
        elif kind == "ember":
            sig = crackle_ember(rng)
        else:  # pragma: no cover
            raise ValueError(kind)
        i = int(round(time_s * SR))
        m = min(len(sig), N - i)
        if m <= 0:
            continue
        seg = pan_mono(sig[:m] * gain, pan)
        # Fade de seguranca se o estalo encostar no fim do arquivo.
        out[i:i + m] += seg
    return out


# ---------------------------------------------------------------------------
# 5) Mixagem e master
# ---------------------------------------------------------------------------
def build_mix() -> np.ndarray:
    t = np.arange(N, dtype=np.float64) / SR

    # Sopro principal
    rng_breath = np.random.default_rng(SEED + 1)
    breath = build_breath(t, rng_breath)

    # Puffs dos focos que acendem fora da esquerda (lado direito e base)
    rng_puff = np.random.default_rng(SEED + 31)
    puff_right = build_puff(t, rng_puff, t0=0.088, attack=0.024, tau=0.070,
                            pan=0.46, gain=0.205)
    puff_base = build_puff(t, rng_puff, t0=0.152, attack=0.027, tau=0.076,
                           pan=0.06, gain=0.105)

    # Halo tonal ambar
    glow = build_glow(t) * 0.078

    # Estalos discretos
    crackles = build_crackles(t)

    mix = breath + puff_right + puff_base + glow + crackles

    # Master: tira subgrave/rumor, garante que nada brilhe acima de ~5 kHz.
    mix = fft_eq(mix, hp=70.0, lp=5000.0, stages=2, pad=8192)
    mix -= mix.mean(axis=0, keepdims=True)

    # Fade final de seguranca: o envelope ja cai ate zero em ~0,807 s; isto garante
    # silencio digital nos ultimos ~12 ms. Micro-fade de 1,5 ms na entrada.
    t = np.arange(N, dtype=np.float64) / SR
    end_fade = np.cos(0.5 * np.pi * smoothstep(0.788, 0.809, t)) ** 2
    start_fade = smoothstep(0.0, 0.0015, t)
    mix *= (end_fade * start_fade)[:, None]

    # Remove DC residual depois dos fades e normaliza para 1.0 (calibracao do OGG depois).
    mix -= mix.mean(axis=0, keepdims=True)
    mix = norm_peak(mix, 1.0)
    return mix


# ---------------------------------------------------------------------------
# 6) Codificacao OGG + calibracao de pico decodificado
# ---------------------------------------------------------------------------
def write_ogg(path: Path, data: np.ndarray) -> None:
    """Escreve OGG Vorbis em blocos (evita stack overflow do encoder no Windows)."""
    arr = np.asarray(data, dtype=np.float64)
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2,
                      format="OGG", subtype="VORBIS",
                      compression_level=float(OGG_COMPRESSION)) as fh:
        step = 4096
        for i in range(0, arr.shape[0], step):
            fh.write(arr[i:i + step])


def encode_calibrated(mix: np.ndarray, tol_db: float = 0.004) -> tuple[np.ndarray, float, float]:
    """Ajusta o ganho ate o pico DECODIFICADO do OGG ficar em TARGET_PEAK_DB.

    O encoder Vorbis quantiza o piso/espectro e o overshoot dos transientes nao varia
    de forma perfeitamente linear com o ganho. Por isso fazemos uma busca deterministica
    em duas escalas (grossa e fina) pelo multiplicador de ganho cuja codificacao tem o
    pico decodificado mais perto de -4,000 dBFS (tolerancia de 0,004 dB).
    """
    target = 10.0 ** (TARGET_PEAK_DB / 20.0)
    base_gain = target / peak(mix)
    tmp = HERE / "_fogo_moldura_try.ogg"
    best_file = HERE / "_fogo_moldura_best.ogg"
    best = None  # (erro_db, ganho, pico_lin, amostras_decodificadas)
    tries = 0

    def attempt(mult: float) -> float:
        nonlocal best, tries
        gain = base_gain * mult
        write_ogg(tmp, mix * gain)
        dec, sr = sf.read(str(tmp), always_2d=True)
        assert sr == SR and dec.shape == (N, 2), (sr, dec.shape)
        tries += 1
        pk = peak(dec)
        err_db = 20.0 * math.log10(pk / target)
        if best is None or abs(err_db) < abs(best[0]):
            os.replace(tmp, best_file)
            best = (err_db, gain, pk, dec.copy())
        return abs(err_db)

    # Varredura grossa de 0,88 a 1,03 do ganho teorico (passos de 0,005 = 31 tentativas).
    for k in range(31):
        mult = 0.88 + 0.005 * k
        if attempt(mult) <= tol_db * 0.5:
            break
    # Refinamento fino em volta do melhor candidato, se ainda nao chegou na tolerancia.
    if abs(best[0]) > tol_db * 0.5:
        center = best[1] / base_gain
        for k in range(-50, 51):
            if k == 0:
                continue
            mult = center + 0.0001 * k
            if mult > 0.0 and attempt(mult) <= tol_db * 0.5:
                break

    if tmp.exists():
        tmp.unlink()
    os.replace(best_file, OUT_OGG)
    data, sr = sf.read(str(OUT_OGG), always_2d=True)
    assert sr == SR and data.shape == (N, 2)
    decoded_peak_db = 20.0 * math.log10(peak(data))
    in_peak_db = 20.0 * math.log10(peak(mix) * best[1])
    print(f"[calibracao] {tries} codificacoes testadas; pico de entrada {in_peak_db:.3f} dBFS; "
          f"pico decodificado {decoded_peak_db:.4f} dBFS")
    return data, best[1], decoded_peak_db


def print_diagnostics(data: np.ndarray, gain: float, decoded_peak_db: float) -> None:
    l, r = data[:, 0], data[:, 1]
    corr = float(np.corrcoef(l, r)[0, 1])
    mid = 0.5 * (l + r)
    side = 0.5 * (l - r)
    # Bandas por FFT (mesmas faixas do analyze: sub/bass/lowmid/mid/highmid/air).
    spec = np.abs(np.fft.rfft(data, axis=0)) ** 2
    freqs = np.fft.rfftfreq(N, 1.0 / SR)
    edges = [("sub", 0, 60), ("bass", 60, 250), ("lowmid", 250, 500),
             ("mid", 500, 2000), ("highmid", 2000, 6000), ("air", 6000, SR / 2 + 1)]
    tot = float(spec.sum())
    band_txt = []
    for name, f0, f1 in edges:
        e = float(spec[(freqs >= f0) & (freqs < f1)].sum())
        band_txt.append(f"{name}={100.0 * e / tot:.1f}%")
    env = np.sqrt(np.mean(data.astype(np.float64) ** 2, axis=1))
    ipk = int(np.argmax(env))
    print(f"[OK] {OUT_OGG.name}: {N} amostras, {N / SR:.3f} s, {SR} Hz, estereo")
    print(f"     pico decodificado {decoded_peak_db:.2f} dBFS | RMS {20*math.log10(rms(data)):.2f} dBFS"
          f" | crista {20*math.log10(peak(data)/rms(data)):.2f} dB | ganho {20*math.log10(gain):.2f} dB")
    print(f"     RMS L {20*math.log10(rms(l)):.2f} / R {20*math.log10(rms(r)):.2f} dBFS"
          f" | corr L/R {corr:.3f} | side/mid {20*math.log10(rms(side)/rms(mid)):.2f} dB")
    print(f"     bandas: " + " ".join(band_txt))
    print(f"     pico de energia em t={ipk / SR:.3f} s | fim (ultimos 20 ms) RMS "
          f"{20*math.log10(max(rms(data[-int(0.02*SR):]), 1e-12)):.1f} dBFS")


def main() -> None:
    HERE.mkdir(parents=True, exist_ok=True)
    mix = build_mix()
    # WAV intermediario: regravado com o ganho calibrado para bater com o OGG.
    data, gain, decoded_peak_db = encode_calibrated(mix)
    sf.write(str(OUT_WAV), mix * gain, SR, format="WAV", subtype="PCM_24")
    print_diagnostics(data, gain, decoded_peak_db)


if __name__ == "__main__":
    main()
