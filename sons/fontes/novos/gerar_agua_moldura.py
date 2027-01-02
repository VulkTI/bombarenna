#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sintetiza `agua_moldura.ogg` — som da animação de ÁGUA do BombArena.

Toca quando `.is-extinguishing` comeca no card do mapa (900 ms de animacao,
12 quadros de 75 ms): agua apaga a moldura de fogo nos primeiros 300 ms,
nuvens de vapor sobem e no fim ha um brilho dourado; se o jogador soltar
antes, o jogo para o som com fade curto de 60 ms.

Saida (na propria pasta do script):
    agua_moldura.ogg   OGG Vorbis 44,1 kHz ESTEREO, 0,900 s, pico -5,0 dBFS
    agua_moldura.wav   WAV float32 do mesmo sinal (conferencia, sem perdas)

Uso:
    py gerar_agua_moldura.py [--out-dir DIR] [--no-wav]

Requisitos: Python 3 com numpy e soundfile. Sintese 100% procedural (sem
samples), deterministica (seed fixa): cada execucao gera o mesmo PCM.

Direcao sonora
--------------
1. VAPOR (0–0,45 s): sopro "fsss" morno — ruido modelado em 3 bandas
   (corpo 180–650 Hz, sopro 480–2800 Hz com leve formante ~1,15 kHz e
   chiado 2,1–5,6 kHz que decai mais rapido, entao o som "escurece").
   Ataque suave (~14 ms de subida; sem clique), pico do sopro ~45–50 ms,
   cauda de vapor; leve deriva de pan esquerda -> direita e flutuacao
   organica de amplitude. Nada de hiss agudo.
2. GOTAS E BORBULHAS (0,09–0,83 s): bolhas "blup" (seno com chirp
   ascendente, 240–760 Hz, decaimento 20–40 ms) e 5 gotas "plink"
   (descendentes 760–880 -> 480–560 Hz com micro-tic de contato). Primeiro
   discretas sob o vapor, cheias entre 0,34 e 0,64 s, depois se dissolvem.
   Pans alternados (movimento estereo leve) e pequena espacializacao
   (reflexoes difusas curtas).
3. CALMARIA + BRILHO (0,45–0,90 s): leito de agua assentando (ruido
   420–1700 Hz em swell), arzinho cintilante 3–5,8 kHz bem discreto e um
   cluster de sinos de vidro em Re maior pentatonico (A5, D6, E6, F#6, A6,
   B6, D7 — combinam com os jingles do jogo), ataques macios (16–21 ms),
   parciais 2/3 bem baixas e tremolo suave. O brilho floresce em ~0,70 s e
   decai; fade-out de 110 ms fecha em silencio exato.
4. MASTER: passa-altas 70 Hz, rolagem suave acima de ~5,8 kHz (nada de
   agudo perfurante), fade-in 7 ms, fade-out 110 ms (0,790 -> 0,900 s),
   normalizacao por varredura de ganho para o pico decodificado do OGG
   ficar em -5,0 dBFS (sem clipping). OGG Vorbis com compression_level
   0,12 do libsndfile (~33 KB, SNR ~27 dB contra o WAV float).
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
DUR = 0.90
N = int(round(SR * DUR))            # 39 690 amostras
SEED = 0x6A0A2027                   # = 0xA6A0A_2027 & 0x7FFFFFFF (gerador deterministico)
PEAK_DB = -5.0
OGG_COMPRESSION = 0.12              # compression_level do libsndfile (0 = melhor qualidade): ~32 KB, ~27 dB SNR
T = np.arange(N, dtype=np.float64) / SR

HERE = Path(__file__).resolve().parent

# Pesos das camadas (calibrados para o balanco percebido: vapor > gotas > brilho).
# A fria matematica: o vapor e ruido e tem pico alto por natureza; os pesos
# abaixo colocam gotas/brilho/calmaria alguns dB abaixo dele em RMS, de modo
# que cada quadro de 75 ms da animacao tenha energia audivel.
W_VAPOR = 1.38
W_GOTAS = 3.00
W_CALMARIA = 3.30
W_BRILHO = 1.88
W_SALA = 0.20                       # reflexoes difusas curtas sobre gotas+brilho
DRIVE_VAPOR = 0.60                  # saturacao macia (tanh) so no vapor: doma picos, aquece


# ----------------------------------------------------------------------------
# utilitarios
# ----------------------------------------------------------------------------
def db(x: float) -> float:
    return 10.0 ** (x / 20.0)


def to_db(x) -> np.ndarray:
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


def rms(x) -> float:
    return float(np.sqrt(np.mean(np.square(x))))


def rise_cos(t, t0: float, dur: float):
    """Degrau suave 0->1 (cosseno levantado) a partir de t0 ao longo de dur."""
    x = np.clip((t - t0) / dur, 0.0, 1.0)
    return 0.5 - 0.5 * np.cos(np.pi * x)


def fall_cos(t, t0: float, dur: float):
    """Degrau suave 1->0 (cosseno levantado) a partir de t0 ao longo de dur."""
    x = np.clip((t - t0) / dur, 0.0, 1.0)
    return 0.5 + 0.5 * np.cos(np.pi * x)


def shape_band(lo: float, hi: float, order: int = 2, tilt: float = 0.0, f_tilt: float = 1000.0):
    """|H(f)| de passa-banda (lo, hi) de ordem `order` com inclinacao f^-tilt."""
    def fn(f):
        hp = (f / lo) ** order / np.sqrt(1.0 + (f / lo) ** (2 * order))
        lp = 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order))
        return hp * lp * (f / f_tilt) ** (-tilt)
    return fn


def shaped_noise(rng, n: int, shape_fn) -> np.ndarray:
    """Ruido gaussiano modelado no dominio da FFT (RMS 1, media 0)."""
    pad = 4096
    m = n + pad
    w = rng.standard_normal(m)
    w -= w.mean()
    X = np.fft.rfft(w)
    f = np.fft.rfftfreq(m, 1.0 / SR)
    X *= shape_fn(np.maximum(f, 1e-3))
    X[0] = 0.0
    y = np.fft.irfft(X, m)[:n]
    y -= y.mean()
    return y / (np.std(y) + 1e-12)


def lowpass_noise(rng, n: int, fc: float, order: int = 2) -> np.ndarray:
    """Ruido lento (corte fc), RMS 1 — para flutuacoes organicas de amplitude."""
    return shaped_noise(rng, n, lambda f: 1.0 / np.sqrt(1.0 + (f / fc) ** (2 * order)))


def stereo_noise(rng, n: int, shape_fn, side: float = 0.5):
    """Par estéreo coerente: `side` = fracao de energia em laterais independentes
    (0 = mono, 1 = descorrelacionado; correlacao L/R = 1 - side). RMS 1 por canal."""
    mid = shaped_noise(rng, n, shape_fn)
    sl = shaped_noise(rng, n, shape_fn)
    sr = shaped_noise(rng, n, shape_fn)
    a = np.sqrt(1.0 - side)
    b = np.sqrt(side)
    return a * mid + b * sl, a * mid + b * sr


def pan_gains(p):
    """Pan de potencia constante normalizado (p=0 -> 1,1; p=+-1 -> (1.414, 0))."""
    p = np.clip(p, -1.0, 1.0)
    return np.sqrt(1.0 - p), np.sqrt(1.0 + p)


def fft_convolve(x: np.ndarray, ir: np.ndarray) -> np.ndarray:
    m = len(x) + len(ir) - 1
    M = 1 << int(np.ceil(np.log2(m)))
    y = np.fft.irfft(np.fft.rfft(x, M) * np.fft.rfft(ir, M), M)[:m]
    return y[: len(x)]


# ----------------------------------------------------------------------------
# 1) VAPOR — sopro "fsss" morno (0 – ~0,45 s)
# ----------------------------------------------------------------------------
def camada_vapor(rng) -> np.ndarray:
    n = N
    out = np.zeros((n, 2), dtype=np.float64)

    # (a) corpo morno de vapor: 180–650 Hz, sobe mais devagar e dura mais
    lowL, lowR = stereo_noise(rng, n, shape_band(180.0, 650.0, 2, tilt=0.35), side=0.40)
    t_pk, tau = 0.044, 0.185
    env_low = rise_cos(T, 0.0, 0.026) * np.exp(-np.maximum(T - t_pk, 0.0) / tau)

    # (b) sopro principal: 480–2800 Hz com formante morno ~1,15 kHz
    formant = lambda f: (f / 1000.0) ** (-0.72) * (
        1.0 + 0.85 * np.exp(-0.5 * (np.log2(f / 1150.0) / 0.55) ** 2)
    )
    def mid_shape(f):
        return shape_band(480.0, 2800.0, 2)(f) * formant(f)
    midL, midR = stereo_noise(rng, n, mid_shape, side=0.62)
    t_pk, tau_a, tau_b = 0.028, 0.165, 0.360
    td = np.maximum(T - t_pk, 0.0)
    env_mid = rise_cos(T, 0.0, 0.014) * (0.72 * np.exp(-td / tau_a) + 0.28 * np.exp(-td / tau_b))

    # (c) chiado do vapor: 2,1–5,6 kHz, discreto e some primeiro (o som escurece)
    hiL, hiR = stereo_noise(rng, n, shape_band(2100.0, 5600.0, 2, tilt=0.85), side=0.78)
    t_pk, tau = 0.026, 0.115
    env_hi = rise_cos(T, 0.0, 0.016) * np.exp(-np.maximum(T - t_pk, 0.0) / tau)

    # flutuacao organica de amplitude ("respiro" do jato de vapor)
    flut = 1.0 + 0.15 * lowpass_noise(rng, n, 26.0, 2)
    flut = np.clip(flut, 0.55, 1.45)
    flut_hi = 1.0 + 0.12 * lowpass_noise(rng, n, 34.0, 2)

    # leve deriva de pan: esquerda -> direita durante o sopro
    p = -0.08 + 0.44 * rise_cos(T, 0.025, 0.340)
    gl, gr = pan_gains(p)

    low = np.stack([lowL, lowR], axis=1)
    mid = np.stack([midL, midR], axis=1)
    hi = np.stack([hiL, hiR], axis=1)

    out += 0.42 * low * env_low[:, None]
    out += 0.62 * mid * (env_mid * flut)[:, None]
    out += 0.50 * hi * (env_hi * flut_hi)[:, None]
    out *= np.stack([gl, gr], axis=1)
    # saturacao macia (tanh): doma os picos aleatorios do ruido e aquece o sopro
    out = np.tanh(out * DRIVE_VAPOR) / DRIVE_VAPOR
    return out


# ----------------------------------------------------------------------------
# 2) GOTAS E BORBULHAS (0,09 – 0,83 s)
# ----------------------------------------------------------------------------
# Bolhas: (t0, f0, rise, tau, amp, pan0, pan_sweep)
#   f(t) = f0 * (1 + rise * (1 - exp(-td / glide)));  f_final = f0*(1+rise) <= 760 Hz
BOLHAS = [
    # primeiras bolhas sob o vapor — baixas e discretas
    (0.090, 300.0, 0.50, 0.024, 0.26, -0.35, +0.05),
    (0.140, 250.0, 0.58, 0.028, 0.30, +0.26, -0.04),
    (0.190, 360.0, 0.42, 0.020, 0.24, +0.05, +0.06),
    (0.235, 275.0, 0.62, 0.030, 0.34, -0.22, +0.05),
    (0.272, 420.0, 0.45, 0.019, 0.30, +0.38, -0.05),
    (0.310, 315.0, 0.52, 0.026, 0.42, -0.10, +0.04),
    (0.332, 375.0, 0.48, 0.024, 0.34, +0.12, +0.04),
    # miolo — as bolhas cheias da agua agindo
    (0.345, 480.0, 0.45, 0.020, 0.46, +0.44, -0.05),
    (0.378, 280.0, 0.68, 0.032, 0.56, -0.42, +0.06),
    (0.410, 410.0, 0.50, 0.022, 0.48, +0.16, -0.04),
    (0.438, 330.0, 0.55, 0.028, 0.54, -0.18, +0.05),
    (0.468, 520.0, 0.42, 0.019, 0.44, +0.36, -0.05),
    (0.498, 290.0, 0.66, 0.030, 0.58, -0.30, +0.04),
    (0.527, 455.0, 0.48, 0.021, 0.46, +0.10, +0.04),
    (0.558, 350.0, 0.58, 0.027, 0.52, +0.42, -0.05),
    (0.590, 310.0, 0.60, 0.030, 0.48, -0.36, +0.04),
    (0.622, 405.0, 0.50, 0.023, 0.40, +0.22, -0.04),
    # cauda — dissolvendo na calmaria
    (0.660, 300.0, 0.62, 0.034, 0.33, -0.16, +0.04),
    (0.698, 345.0, 0.55, 0.030, 0.36, +0.30, -0.04),
    (0.735, 265.0, 0.68, 0.036, 0.32, -0.30, +0.04),
    (0.772, 320.0, 0.58, 0.030, 0.24, +0.14, -0.03),
    (0.808, 285.0, 0.62, 0.030, 0.17, -0.08, +0.03),
]

# Gotas "plink" (agua caindo): (t0, f_hi, f_lo, tau, amp, pan, tick)
GOTAS = [
    (0.218, 820.0, 520.0, 0.020, 0.30, +0.30, 0.10),
    (0.392, 880.0, 560.0, 0.024, 0.48, -0.34, 0.10),
    (0.515, 800.0, 500.0, 0.022, 0.44, +0.28, 0.09),
    (0.648, 860.0, 540.0, 0.024, 0.38, -0.24, 0.08),
    (0.745, 760.0, 480.0, 0.022, 0.22, +0.18, 0.06),
]


def _add_panned(out: np.ndarray, i0: int, sig: np.ndarray, pan: np.ndarray) -> None:
    m = len(sig)
    if i0 >= N or m <= 0:
        return
    m = min(m, N - i0)
    theta = (np.clip(pan[:m], -1.0, 1.0) + 1.0) * (np.pi / 4.0)
    out[i0:i0 + m, 0] += sig[:m] * np.cos(theta)
    out[i0:i0 + m, 1] += sig[:m] * np.sin(theta)


def add_bolha(out, t0, f0, rise_r, tau, amp, pan0=0.0, pan_sweep=0.0,
              att=0.0042, peak=0.006, harm2=0.07, harm3=0.025) -> None:
    i0 = int(round(t0 * SR))
    dur = att + 8.0 * tau
    m = min(int(round(dur * SR)), N - i0)
    if m <= 0:
        return
    td = np.arange(m, dtype=np.float64) / SR
    glide = 0.38 * dur
    f = f0 * (1.0 + rise_r * (1.0 - np.exp(-td / glide)))
    phase = 2.0 * np.pi * np.cumsum(f) / SR
    env = rise_cos(td, 0.0, att) * np.exp(-np.maximum(td - peak, 0.0) / tau)
    sig = (np.sin(phase)
           + harm2 * np.exp(-td / (0.60 * tau)) * np.sin(2.0 * phase + 0.5)
           + harm3 * np.exp(-td / (0.40 * tau)) * np.sin(3.0 * phase + 0.9))
    sig *= env * amp
    pan = pan0 + pan_sweep * (td / max(td[-1], 1e-9))
    _add_panned(out, i0, sig, pan)


def add_gota(out, rng, t0, f_hi, f_lo, tau, amp, pan0, tick) -> None:
    scol = 0.016
    i0 = int(round(t0 * SR))
    dur = 7.0 * tau
    m = min(int(round(dur * SR)), N - i0)
    if m <= 0:
        return
    td = np.arange(m, dtype=np.float64) / SR
    # afinacao cai de f_hi para f_lo (gota cheia -> ressonancia menor)
    f = f_lo + (f_hi - f_lo) * np.exp(-td / scol)
    phase = 2.0 * np.pi * np.cumsum(f) / SR
    env = rise_cos(td, 0.0, 0.003) * np.exp(-np.maximum(td - 0.004, 0.0) / tau)
    sig = (np.sin(phase)
           + 0.10 * np.exp(-td / (0.55 * tau)) * np.sin(2.0 * phase + 0.3)
           + 0.03 * np.exp(-td / (0.40 * tau)) * np.sin(3.0 * phase + 0.8))
    sig *= env * amp
    # micro-tic de contato da gota (curtissimo, baixo nivel, sem estridencia)
    if tick > 0.0:
        mt = min(m, int(0.014 * SR))
        tt = np.arange(mt, dtype=np.float64) / SR
        band = shaped_noise(rng, mt, shape_band(2400.0, 5200.0, 2))
        env_t = rise_cos(tt, 0.0, 0.0008) * np.exp(-tt / 0.0022)
        sig[:len(band)] += tick * amp * 0.16 * band * env_t[:len(band)]
    _add_panned(out, i0, sig, np.full(m, pan0))


def camada_gotas(rng) -> np.ndarray:
    out = np.zeros((N, 2), dtype=np.float64)
    for (t0, f0, rise_r, tau, amp, pan0, sweep) in BOLHAS:
        add_bolha(out, t0, f0, rise_r, tau, amp, pan0, sweep)
    for (t0, f_hi, f_lo, tau, amp, pan0, tick) in GOTAS:
        add_gota(out, rng, t0, f_hi, f_lo, tau, amp, pan0, tick)
    return out


# ----------------------------------------------------------------------------
# 3) CALMARIA — leito de agua assentando + arzinho cintilante (0,45 – 0,90 s)
# ----------------------------------------------------------------------------
def camada_calmaria(rng) -> np.ndarray:
    n = N
    out = np.zeros((n, 2), dtype=np.float64)

    # (a) leito de agua/calmaria: 420–1700 Hz, swell lento, bem suave
    cL, cR = stereo_noise(rng, n, shape_band(420.0, 1700.0, 2, tilt=0.85), side=0.72)
    td = np.maximum(T - 0.670, 0.0)
    env_c = rise_cos(T, 0.450, 0.210) * (0.76 * np.exp(-td / 0.078) + 0.24 * np.exp(-td / 0.170))
    p = +0.14 - 0.28 * rise_cos(T, 0.480, 0.330)
    gl, gr = pan_gains(p)
    out += 0.125 * np.stack([cL * gl, cR * gr], axis=1) * env_c[:, None]

    # (b) arzinho cintilante: 3,0–5,8 kHz, discreto, com tremolo de brilho
    aL, aR = stereo_noise(rng, n, shape_band(3000.0, 5800.0, 3, tilt=1.20), side=0.85)
    td2 = np.maximum(T - 0.690, 0.0)
    env_a = rise_cos(T, 0.540, 0.160) * np.exp(-td2 / 0.062)
    tw = 0.74 + 0.26 * np.cos(2.0 * np.pi * 12.5 * (T - 0.660))
    out += 0.155 * np.stack([aL, aR], axis=1) * (env_a * tw)[:, None]
    # doma os picos aleatorios do ruido (tanh suave em ~4x o RMS da regiao ativa):
    # mantem o leito cheio sem um pico solto roubar headroom do master
    ref = 4.0 * rms(out[int(0.60 * SR):int(0.76 * SR)])
    return ref * np.tanh(out / ref)


# ----------------------------------------------------------------------------
# 4) BRILHO — sinos de vidro contidos (Re maior pentatonico) + bolha-calma
# ----------------------------------------------------------------------------
# (t0, freq, amp, pan, tau, att)
SINOS = [
    (0.552, 880.00, 0.30, -0.30, 0.105, 0.016),   # A5
    (0.600, 1174.66, 0.34, +0.26, 0.110, 0.016),  # D6
    (0.646, 1318.51, 0.27, -0.18, 0.095, 0.017),  # E6
    (0.688, 1479.98, 0.33, +0.32, 0.110, 0.018),  # F#6
    (0.718, 1760.00, 0.29, -0.12, 0.100, 0.019),  # A6
    (0.748, 1174.66, 0.20, +0.16, 0.090, 0.020),  # D6 (assenta)
    (0.756, 880.00, 0.22, -0.22, 0.100, 0.021),   # A5 (assenta)
    (0.772, 1975.53, 0.17, +0.24, 0.075, 0.019),  # B6 (cintila)
    (0.788, 2349.32, 0.115, -0.20, 0.060, 0.018), # D7 (cintila, bem discreto)
]


def add_sino(out, rng, t0, f, amp, pan, tau, att) -> None:
    i0 = int(round(t0 * SR))
    m = min(int(round((att + 7.0 * tau) * SR)), N - i0)
    if m <= 0:
        return
    td = np.arange(m, dtype=np.float64) / SR
    p1, p2, p3, p4, pt = rng.uniform(0.0, 2.0 * np.pi, 5)
    w = 2.0 * np.pi * f * td
    f_det = f * 2.0 ** (-5.5 / 1200.0)            # voz levemente desafinada: cintilancia por batimento
    env = rise_cos(td, 0.0, att) * np.exp(-np.maximum(td - 0.85 * att, 0.0) / tau)
    sig = (np.sin(w + p1)
           + 0.42 * np.sin(2.0 * np.pi * f_det * td + p2) * np.exp(-td / (2.4 * tau))
           + 0.15 * np.sin(2.0 * w + p3) * np.exp(-td / (0.75 * tau))
           + 0.045 * np.sin(3.0 * w + p4) * np.exp(-td / (0.50 * tau)))
    trem = 1.0 + 0.10 * np.sin(2.0 * np.pi * 7.3 * td + pt)
    sig *= env * trem * amp
    _add_panned(out, i0, sig, np.full(m, pan))


def camada_brilho(rng) -> np.ndarray:
    out = np.zeros((N, 2), dtype=np.float64)
    for (t0, f, amp, pan, tau, att) in SINOS:
        add_sino(out, rng, t0, f, amp, pan, tau, att)
    # "blup" redondo da calmaria (ancora o brilho no universo aquatico)
    add_bolha(out, 0.668, 250.0, 0.72, 0.042, 0.50, 0.0, 0.0, att=0.005, peak=0.008)
    return out


# ----------------------------------------------------------------------------
# 5) SALA — reflexoes difusas curtas (sobre gotas + brilho)
# ----------------------------------------------------------------------------
def sala_ir(rng, dur=0.30, decay=0.055, predelay=0.012):
    n = int(round(dur * SR))
    tt = np.arange(n, dtype=np.float64) / SR
    env = np.exp(-tt / decay) * rise_cos(tt, 0.0, 0.010)
    irl = shaped_noise(rng, n, shape_band(320.0, 4200.0, 2, tilt=0.7)) * env
    irr = shaped_noise(rng, n, shape_band(320.0, 4200.0, 2, tilt=0.7)) * env
    pad = np.zeros(int(round(predelay * SR)))
    irl = np.concatenate([pad, irl])
    irr = np.concatenate([pad, irr])
    irl /= np.sqrt(np.sum(irl ** 2))
    irr /= np.sqrt(np.sum(irr ** 2))
    return irl, irr


def camada_sala(rng, seca: np.ndarray) -> np.ndarray:
    irl, irr = sala_ir(rng)
    wl = fft_convolve(seca[:, 0], irl)
    wr = fft_convolve(seca[:, 1], irr)
    # uma pontinha de cruzamento para alargar
    wet = np.stack([wl + 0.18 * wr, wr + 0.18 * wl], axis=1) / np.sqrt(1.0 + 0.18 ** 2)
    return wet


# ----------------------------------------------------------------------------
# MASTER
# ----------------------------------------------------------------------------
def master_eq(x: np.ndarray) -> np.ndarray:
    """Passa-altas 70 Hz (tira rumor) + rolagem suave acima de ~5,8 kHz."""
    n = len(x)
    M = 1 << int(np.ceil(np.log2(n + 2048)))
    f = np.maximum(np.fft.rfftfreq(M, 1.0 / SR), 1e-3)
    hp = (f / 70.0) ** 2 / np.sqrt(1.0 + (f / 70.0) ** 4)
    lp = 1.0 / np.sqrt(1.0 + (f / 5800.0) ** (2 * 3))
    H = hp * lp
    out = np.empty_like(x)
    for c in range(x.shape[1]):
        y = np.fft.irfft(np.fft.rfft(x[:, c], M) * H, M)[:n]
        out[:, c] = y
    return out


def master_fades(x: np.ndarray) -> np.ndarray:
    y = x.copy()
    y *= rise_cos(T, 0.0, 0.007)[:, None]          # micro fade-in (anti-clique; ataque real ~14 ms)
    y *= fall_cos(T, 0.790, DUR - 0.790)[:, None]  # fade-out 110 ms -> silencio exato
    return y


def normalizar_para_pico(x: np.ndarray, peak_db: float) -> np.ndarray:
    pk = float(np.max(np.abs(x)))
    return x * (db(peak_db) / pk)


def _encode_decode(y: np.ndarray, out_path: Path, compression: float):
    """Codifica y em OGG Vorbis, decodifica de volta e mede o pico (dBFS)."""
    sf.write(str(out_path), y, SR, format="OGG", subtype="VORBIS", compression_level=float(compression))
    z, sr = sf.read(str(out_path), always_2d=True, dtype="float64")
    assert sr == SR and z.shape == y.shape, (sr, z.shape, y.shape)
    return z, float(to_db(np.max(np.abs(z))))


def codificar_ogg(x: np.ndarray, out_path: Path, compression: float, peak_db: float = PEAK_DB):
    """Codifica em OGG Vorbis e ajusta o ganho para o pico DECODIFICADO ficar em
    [peak_db - 0.035, peak_db] dBFS. O encoder Vorbis mexe um pouco nos picos de
    ruido conforme o ganho, entao fazemos varredura grossa + fina + micro de
    ganhos e escolhemos o candidato valido mais proximo do alvo (de baixo).
    Retorna (pcm_decodificado, pcm_final, pico_db)."""
    base = np.asarray(x, dtype=np.float64)
    # 1) ganho grosseiro: primeira codificacao -> corrige o pico para ~peak_db
    _, pk0 = _encode_decode(base, out_path, compression)
    y0 = base * db(peak_db - pk0)
    cache: dict[float, tuple[float, np.ndarray]] = {}

    def avaliar(off: float):
        key = round(float(off), 4)
        if key not in cache:
            z, pk = _encode_decode(y0 * db(key), out_path, compression)
            cache[key] = (pk, z)
        return cache[key]

    # 2) varredura grossa de -0.96 a +0.30 dB (passo 0.06 dB)
    validos = []
    for off in np.arange(-0.96, 0.3001, 0.06):
        pk, _ = avaliar(float(off))
        if pk <= peak_db:
            validos.append(float(off))
    off_c = max(validos) if validos else -0.96
    # 3) varredura fina em volta da fronteira (passo 0.015 dB, faixa -0.12..+0.24 dB)
    best = None  # (pk, off, z)
    for off in np.arange(off_c - 0.12, off_c + 0.2401, 0.015):
        pk, z = avaliar(float(off))
        if pk <= peak_db and (best is None or pk > best[0]):
            best = (pk, float(off), z)
    assert best is not None, "nao foi possivel achar ganho com pico decodificado <= alvo"
    # 4) micro-varredura (+-0.015 dB em passos de 0.005 dB) para colar no -5,00
    off_best = best[1]
    for off in np.arange(off_best - 0.015, off_best + 0.0151, 0.005):
        pk2, z2 = avaliar(float(off))
        if pk2 <= peak_db and pk2 > best[0]:
            best = (pk2, float(off), z2)
    pk, off_best, z = best
    y_final = y0 * db(off_best)
    # a varredura sobrescreveu o arquivo varias vezes: grava de novo o candidato vencedor
    z, pk = _encode_decode(y_final, out_path, compression)
    return z, y_final, pk


# ----------------------------------------------------------------------------
# sintese completa + estatisticas
# ----------------------------------------------------------------------------
def sintetizar():
    # geradores independentes por camada: ajustar uma camada nao muda o ruido das outras
    vapor = camada_vapor(np.random.default_rng(SEED + 1))
    gotas = camada_gotas(np.random.default_rng(SEED + 2))
    calmaria = camada_calmaria(np.random.default_rng(SEED + 3))
    brilho = camada_brilho(np.random.default_rng(SEED + 4))
    sala = camada_sala(np.random.default_rng(SEED + 5), gotas + brilho)

    camadas = {
        "vapor": (W_VAPOR, vapor),
        "gotas": (W_GOTAS, gotas),
        "calmaria": (W_CALMARIA, calmaria),
        "brilho": (W_BRILHO, brilho),
        "sala": (W_SALA, sala),
    }
    mix = np.zeros((N, 2), dtype=np.float64)
    for w, x in camadas.values():
        mix += w * x

    mix -= mix.mean(axis=0, keepdims=True)
    mix = master_eq(mix)
    mix = master_fades(mix)
    pk_raw = float(np.max(np.abs(mix)))
    escala = db(PEAK_DB) / pk_raw                   # pico de amostra pre-encode em -5,0 dBFS
    mix = mix * escala
    return mix, camadas, escala


def imprimir_estatisticas(mix: np.ndarray, camadas, escala: float) -> None:
    pk = float(np.max(np.abs(mix)))
    print(f"[mix pre-encode] pico {float(to_db(pk)):.2f} dBFS  rms {float(to_db(rms(mix))):.2f} dBFS  "
          f"crista {float(to_db(pk)) - float(to_db(rms(mix))):.1f} dB")
    print("[camadas] peso | pico dBFS | rms dBFS (na escala do mix pre-encode)")
    for nome, (w, x) in camadas.items():
        y = x * w * escala
        print(f"  {nome:<9} {w:5.2f} | {float(to_db(np.max(np.abs(y)))):7.2f} | {float(to_db(rms(y))):7.2f}")
    i_pk = np.unravel_index(int(np.argmax(np.abs(mix))), mix.shape)
    contrib = "  ".join(f"{nome} {x[i_pk] * w * escala:+.3f}" for nome, (w, x) in camadas.items())
    print(f"[pico do mix] t={i_pk[0] / SR * 1000:.1f} ms  canal {'L' if i_pk[1] == 0 else 'R'}: {contrib}")
    print("[quadros de 75 ms da animacao] (escala final, pre-encode)")
    fr = int(round(0.075 * SR))
    for k in range(12):
        seg = mix[k * fr:(k + 1) * fr]
        if len(seg) == 0:
            continue
        print(f"  quadro {k + 1:2d}  {k * 0.075:.3f}-{(k + 1) * 0.075:.3f} s  "
              f"rms {float(to_db(rms(seg))):7.2f} dBFS  pico {float(to_db(np.max(np.abs(seg)))):7.2f} dBFS  "
              f"L-R {float(to_db(rms(seg[:, 0]))) - float(to_db(rms(seg[:, 1]))):+.2f} dB")
    L, R = mix[:, 0], mix[:, 1]
    corr = float(np.corrcoef(L, R)[0, 1])
    print(f"[estereo] rms L {float(to_db(rms(L))):.2f}  R {float(to_db(rms(R))):.2f} dBFS  "
          f"correlacao L/R {corr:.3f}  lado/meio {float(to_db(rms((L - R) / 2))) - float(to_db(rms((L + R) / 2))):.1f} dB")
    # tempo de ataque pelo envelope RMS (janela 2 ms, hop 0,5 ms), pico dentro dos primeiros 120 ms
    win = int(0.002 * SR)
    hop = int(0.0005 * SR)
    mono = mix.mean(axis=1)
    n_env = int(0.12 * SR)
    env = np.array([rms(mono[i:i + win]) for i in range(0, n_env, hop)])
    t_env = (np.arange(len(env)) * hop + win / 2) / SR
    i_peak = int(np.argmax(env))
    pico_env = env[i_peak]
    def first_reach(frac):
        idx = np.where(env[: i_peak + 1] >= frac * pico_env)[0]
        return float(t_env[idx[0]]) if len(idx) else float("nan")
    print(f"[ataque] envelope RMS (2 ms): pico inicial ({pico_env:.3f}, {float(to_db(pico_env)):.1f} dBFS) "
          f"em {t_env[i_peak] * 1000:.1f} ms; 10% em {first_reach(0.10) * 1000:.1f} ms, "
          f"50% em {first_reach(0.50) * 1000:.1f} ms, 90% em {first_reach(0.90) * 1000:.1f} ms")
    tail = mix[int(0.880 * SR):]
    print(f"[cauda] rms ultimos 20 ms {float(to_db(rms(tail))):.1f} dBFS; "
          f"amostra final L {mix[-1, 0]:+.6f} R {mix[-1, 1]:+.6f}")


def main():
    ap = argparse.ArgumentParser(description="Gera agua_moldura.ogg (OGG Vorbis 44,1 kHz estereo).")
    ap.add_argument("--out-dir", default=str(HERE), help="pasta de saida (padrao: pasta do script)")
    ap.add_argument("--no-wav", action="store_true", help="nao gravar o WAV float de conferencia")
    args = ap.parse_args()
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    mix, camadas, escala = sintetizar()
    imprimir_estatisticas(mix, camadas, escala)

    ogg_path = out_dir / "agua_moldura.ogg"
    z, y_final, pk = codificar_ogg(mix, ogg_path, OGG_COMPRESSION)
    if not args.no_wav:
        sf.write(str(out_dir / "agua_moldura.wav"), y_final.astype(np.float32), SR,
                 format="WAV", subtype="FLOAT")

    zr = rms(z)
    zl, zrr = z[:, 0], z[:, 1]
    print(f"[OGG] {ogg_path.name}  {ogg_path.stat().st_size} B  {len(z) / SR:.3f} s ({len(z)} amostras)  "
          f"{SR} Hz estereo  compression_level {OGG_COMPRESSION}")
    print(f"      pico decodificado {pk:.2f} dBFS  rms {float(to_db(zr)):.2f} dBFS  "
          f"crista {pk - float(to_db(zr)):.1f} dB  dc {float(np.mean(z)):+.6f}  "
          f"amostras em full scale {int(np.sum(np.abs(z) >= 0.999))}")
    print(f"      L/R rms {float(to_db(rms(zl))):.2f}/{float(to_db(rms(zrr))):.2f} dBFS  "
          f"correlacao {float(np.corrcoef(zl, zrr)[0, 1]):.3f}  "
          f"cauda 20 ms {float(to_db(rms(z[int(0.880 * SR):]))):.1f} dBFS")


if __name__ == "__main__":
    main()
