#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Gera os SFX do evento do Laboratorio Abandonado (BombArena).

Saidas em public/assets/audio/ (OGG Vorbis 44,1 kHz, mono, pico -1,0 dBFS):
    porta_lab_fechar.ogg           1,90 s  v2: porta blindada pneumatica de duas folhas
                                           (destrava, sopro, servo, folhas correndo, batida
                                           dupla no centro, catraca de travas e ferrolhao)
    nevasca_chegando.ogg           2,90 s  frente de vento chegando (2 s antes do evento;
                                           cresce e assenta na familia do nevasca_loop.ogg)
    laboratorio_energia_cair.ogg   1,45 s  queda de energia (zumbido descendente + reles)
    laboratorio_energia_voltar.ogg 1,15 s  energia religando (estalo + hum subindo)

Rework v2 (pedido do usuario: "nao gostei do som de quando a porta fecha")
-----------------------------------------------------------------------
O v1 era um servo agudo com rangidos e batida unica. O v2 e uma porta
pneumatica de duas folhas, com fases bem separadas e legiveis: solenoide,
"sff" de pressao, servo grave e curto, rolo/ar das folhas, frenagem, DUAS
batidas metalicas de chapa (1,000 s e 1,085 s), catraca de 4 travas, ferrolhao
pesado (1,600 s) e cauda de casco/ar. Sem rangidos tonais.

Uso (a partir de bomberman/):
    py sons/fontes/novos/gerar_evento_laboratorio.py
    py sons/fontes/novos/gerar_evento_laboratorio.py --only porta_lab_fechar
    py sons/fontes/novos/gerar_evento_laboratorio.py --wav   # + WAV float em tmp_sfx/evento-laboratorio/

Requisitos: Python 3 com numpy e soundfile. Sintese 100% procedural, deterministica
(seed fixa) e sem samples. O pico e calibrado no OGG DECODIFICADO (o Vorbis altera
alguns centesimos de dB): o script codifica, mede e reajusta o ganho ate -1,0 dBFS.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
PEAK_DB = -1.0
OGG_COMPRESSION = 0.2
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUT_DIR = ROOT / "public" / "assets" / "audio"
TMP_DIR = ROOT / "tmp_sfx" / "evento-laboratorio"


# ---------------------------------------------------------------------------
# utilitarios de sintese
# ---------------------------------------------------------------------------
def db(x):
    return 10.0 ** (x / 20.0)


def to_db(x):
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


def fft_filter(x, lowpass=0.0, highpass=0.0, order=2, pad=4096):
    """Filtro zero-phase no dominio da FFT (passa-alta + passa-baixa de ordem N)."""
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    nfft = 1 << (n + 2 * pad - 1).bit_length()
    xp = np.concatenate([np.zeros(pad), x, np.zeros(nfft - n - pad)])
    f = np.fft.rfftfreq(nfft, 1.0 / SR)
    h = np.ones_like(f)
    if highpass > 0:
        r = f / highpass
        h *= (r ** order) / np.sqrt(1.0 + r ** (2 * order))
    if lowpass > 0:
        r = f / lowpass
        h *= 1.0 / np.sqrt(1.0 + r ** (2 * order))
    y = np.fft.irfft(np.fft.rfft(xp) * h, nfft)
    return y[pad:pad + n]


def shaped_noise(rng, n, lo, hi, order=2, tilt=0.0, f_tilt=300.0, norm_peak=True):
    """Ruido gaussiano modelado por passa-banda (lo, hi) com inclinacao f^-tilt."""
    m = n + 2048
    w = rng.standard_normal(m)
    w -= w.mean()
    X = np.fft.rfft(w)
    f = np.maximum(np.fft.rfftfreq(m, 1.0 / SR), 1e-3)
    hp = (f / lo) ** order / np.sqrt(1.0 + (f / lo) ** (2 * order))
    lp = 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order))
    X *= hp * lp * (f / f_tilt) ** (-tilt)
    X[0] = 0.0
    y = np.fft.irfft(X, m)[:n]
    y -= y.mean()
    if norm_peak:
        y /= np.max(np.abs(y)) + 1e-12
    else:
        y /= np.std(y) + 1e-12
    return y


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


def add_at(buf, sig, start_s, gain=1.0):
    i0 = int(round(start_s * SR))
    m = min(len(sig), len(buf) - i0)
    if m > 0:
        buf[i0:i0 + m] += gain * sig[:m]


def phase_of(freq):
    return 2.0 * np.pi * np.cumsum(freq) / SR


def harmonic_stack(freq, weights, phases=None, detune_pairs=0.0, pair_mix=0.35):
    """Pilha harmonica com f(t) variavel; opcionalmente cada harmonico e um par
    levemente desafinado (batimento de transformador)."""
    ph = phase_of(freq)
    y = np.zeros_like(freq)
    for k, w in enumerate(weights, start=1):
        p0 = 0.0 if phases is None else phases[(k - 1) % len(phases)]
        if detune_pairs > 0.0:
            # segundo oscilador com leve offset de frequencia proporcional a k
            ph2 = 2.0 * np.pi * np.cumsum(freq * (1.0 + detune_pairs * (0.7 + 0.3 * k))) / SR
            y += w * ((1.0 - pair_mix) * np.sin(k * ph + p0) + pair_mix * np.sin(k * ph2 + p0 + 1.1))
        else:
            y += w * np.sin(k * ph + p0)
    return y


def metal_clang(n, partials, attack=0.0008):
    """Clangue metalico: partials = [(freq, amp, tau, beat_hz), ...]."""
    t = np.arange(n) / SR
    y = np.zeros(n)
    for (fq, amp, tau, beat) in partials:
        s = np.sin(2.0 * np.pi * fq * t)
        if beat > 0:
            s = s * (1.0 - 0.30 * (0.5 + 0.5 * np.sin(2.0 * np.pi * beat * t)))
        y += amp * s * np.exp(-t / tau)
    y *= 1.0 - np.exp(-t / attack)
    return y


def transient_click(rng, n, lo, hi, tau, attack=0.0003):
    """Estalo de ruido em banda com queda exponencial."""
    t = np.arange(n) / SR
    y = shaped_noise(rng, n, lo, hi, order=2)
    env = (1.0 - np.exp(-t / attack)) * np.exp(-t / tau)
    return y * env


def thump(n, f0, f1, tau, tau_f, drive=1.5, attack=0.0015):
    """Baque grave: seno com frequencia caindo de f0 a f1 e saturacao tanh."""
    t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t / tau_f)
    ph = 2.0 * np.pi * np.cumsum(f) / SR
    env = np.exp(-t / tau) * (1.0 - np.exp(-t / attack))
    return np.tanh(drive * np.sin(ph) * env)


def relay_clack(rng, scale=1.0, bright=1.0, body=1.0):
    """Claque de rele/lingueta metalica (~70 ms): estalo + ressonancias + corpo."""
    n = int(0.085 * SR)
    t = np.arange(n) / SR
    y = np.zeros(n)
    # estalo de contato
    y += 0.9 * bright * shaped_noise(rng, n, 1400.0 * scale, 5200.0 * scale, order=2) * np.exp(-t / 0.0022) * (1 - np.exp(-t / 0.0002))
    # ressonancias metalicas amortecidas
    for fq, amp, tau in ((430.0, 0.55, 0.011), (930.0, 0.42, 0.008), (1660.0, 0.30, 0.006), (2740.0, 0.18, 0.004)):
        y += amp * bright * np.sin(2.0 * np.pi * fq * scale * t + 0.3) * np.exp(-t / tau)
    # corpo/knock
    f = 150.0 * scale * (0.72 + 0.28 * np.exp(-t / 0.012))
    y += body * 0.85 * np.sin(2.0 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.016)
    return y * (1.0 - np.exp(-t / 0.00025))


# ---------------------------------------------------------------------------
# 1) PORTA BLINDADA PNEUMATICA (v2): destrava, folhas deslizam e batem em
#    duas etapas, catraca de travas fecha e o ferrolho assenta (1,90 s)
# ---------------------------------------------------------------------------
def steel_hit(rng, partials, dur=0.5, attack=0.0005, click=0.5, click_band=(700.0, 3800.0)):
    """Impacto de chapa de aco: parciais inarmonicos amortecidos + estalo de ruido."""
    n = int(dur * SR)
    y = metal_clang(n, partials, attack=attack)
    if click > 0:
        m = int(0.045 * SR)
        c = transient_click(rng, m, click_band[0], click_band[1], 0.0085, attack=0.0004)
        y[:m] += click * c
    return y


def porta_lab_fechar():
    dur = 1.90
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0x90A1B2)
    y = np.zeros(n)

    # --- 1) destrava: solenoide + clique (0,00-0,07 s) ---------------------------
    add_at(y, 0.60 * relay_clack(rng, scale=0.88, bright=0.95, body=1.05), 0.010)
    add_at(y, 0.22 * thump(int(0.18 * SR), 104.0, 58.0, 0.045, 0.025, drive=1.3), 0.012)

    # --- 2) sopro pneumatico de liberacao (0,03-0,38 s) -------------------------
    m = int(0.40 * SR)
    tt = np.arange(m) / SR
    pneu_lo = shaped_noise(rng, m, 1700.0, 3600.0, order=2, tilt=0.4)
    pneu_hi = shaped_noise(rng, m, 3200.0, 6800.0, order=2, tilt=0.7)
    sweep = np.clip(tt / 0.34, 0.0, 1.0)
    pneu = pneu_lo * (1.0 - sweep) + 0.85 * pneu_hi * sweep
    e_pneu = (1.0 - np.exp(-tt / 0.010)) * np.exp(-tt / 0.085)
    e_pneu *= 0.86 + 0.14 * np.sin(2.0 * np.pi * 37.0 * tt)
    add_at(y, 0.28 * pneu * e_pneu, 0.030)
    add_at(y, 0.20 * transient_click(rng, int(0.05 * SR), 1500.0, 5200.0, 0.0045, attack=0.0003), 0.032)

    # --- 3) servo de acionamento: sobe e descansa (0,02-1,02 s) -----------------
    f_servo = np.interp(t, [0.0, 0.08, 0.30, 0.72, 0.92, 1.02, 1.90],
                        [70.0, 150.0, 172.0, 158.0, 134.0, 92.0, 60.0])
    f_servo *= 1.0 + 0.012 * np.sin(2.0 * np.pi * 5.1 * t) + 0.005 * np.sin(2.0 * np.pi * 21.0 * t)
    servo = harmonic_stack(f_servo, [1.0, 0.42, 0.24, 0.12, 0.06], phases=[0.0, 0.7, 1.5, 0.3, 2.0])
    servo = fft_filter(servo, lowpass=720.0, highpass=60.0, order=2)
    servo /= np.max(np.abs(servo)) + 1e-12
    e_servo = rise(t, 0.020, 0.09) * (0.72 + 0.28 * np.sin(np.pi * np.clip((t - 0.06) / 0.78, 0.0, 1.0)))
    e_servo *= fall(t, 0.90, 0.12)
    y += 0.20 * servo * e_servo

    # --- 4) folhas correndo no trilho (0,10-1,01 s): rolo grave + ar empurrado ---
    slide = rise(t, 0.10, 0.14) * fall(t, 0.94, 0.07)
    slide *= 0.72 + 0.28 * np.sin(np.pi * np.clip((t - 0.10) / 0.86, 0.0, 1.0)) ** 0.8
    rumble = shaped_noise(rng, n, 36.0, 155.0, order=2, tilt=0.5)
    rumble *= 1.0 + 0.26 * np.sin(2.0 * np.pi * 23.0 * t + 0.5) + 0.10 * np.sin(2.0 * np.pi * 9.5 * t)
    y += 0.20 * rumble * slide
    push = shaped_noise(rng, n, 190.0, 950.0, order=2, tilt=0.65)
    push *= 0.82 + 0.12 * np.sin(2.0 * np.pi * 19.0 * t + 0.3) + 0.06 * np.sin(2.0 * np.pi * 43.0 * t)
    y += 0.17 * push * slide
    # chiado mecanico das guias (bem discreto, sem "rangido" tonal)
    guides = shaped_noise(rng, n, 1400.0, 3200.0, order=2, tilt=0.9)
    y += 0.045 * guides * slide * (0.7 + 0.3 * np.sin(2.0 * np.pi * 14.0 * t) ** 2)

    # --- 5) amortecedor hidraulico na frenagem (0,93-1,10 s) ----------------------
    m = int(0.24 * SR)
    tt = np.arange(m) / SR
    damp = shaped_noise(rng, m, 1300.0, 4600.0, order=2, tilt=0.5)
    damp *= (1.0 - np.exp(-tt / 0.008)) * np.exp(-tt / 0.048)
    add_at(y, 0.19 * damp, 0.925)

    # --- 6) batida dupla das folhas no centro (1,000 s e 1,085 s) ---------------
    t_hit1 = 1.000
    hit1 = steel_hit(rng, [(196.0, 0.50, 0.135, 2.7), (333.0, 0.42, 0.105, 3.9), (527.0, 0.40, 0.085, 5.1),
                           (842.0, 0.34, 0.062, 6.6), (1286.0, 0.26, 0.045, 8.3), (1943.0, 0.18, 0.030, 10.7),
                           (2870.0, 0.09, 0.022, 14.1)],
                     dur=0.46, click=0.55)
    add_at(y, 0.66 * hit1, t_hit1)
    add_at(y, 0.40 * thump(int(0.34 * SR), 98.0, 50.0, 0.075, 0.038, drive=1.5), t_hit1)
    t_hit2 = 1.085
    hit2 = steel_hit(rng, [(183.0, 0.56, 0.190, 2.3), (309.0, 0.48, 0.150, 3.4), (487.0, 0.46, 0.118, 4.8),
                           (771.0, 0.40, 0.090, 6.1), (1191.0, 0.32, 0.066, 7.9), (1820.0, 0.24, 0.046, 10.2),
                           (2510.0, 0.16, 0.030, 13.3), (3290.0, 0.09, 0.024, 15.2)],
                     dur=0.56, click=0.62)
    add_at(y, 0.86 * hit2, t_hit2)
    add_at(y, 0.50 * thump(int(0.42 * SR), 86.0, 43.0, 0.105, 0.048, drive=1.65), t_hit2)
    add_at(y, 0.30 * transient_click(rng, int(0.06 * SR), 520.0, 3400.0, 0.010, attack=0.0004), t_hit2)

    # --- 7) catraca de travas (1,245 / 1,325 / 1,395 / 1,455 s) ----------------
    for i, (tc, g, sc) in enumerate(((1.245, 0.46, 1.20), (1.325, 0.54, 1.08), (1.395, 0.62, 0.98), (1.455, 0.70, 0.90))):
        add_at(y, g * relay_clack(rng, scale=sc, bright=1.15 - 0.05 * i, body=0.95), tc)

    # --- 8) ferrolho pesado assentando (1,60 s) ---------------------------------
    t_bolt = 1.600
    add_at(y, 0.52 * thump(int(0.42 * SR), 84.0, 42.0, 0.115, 0.050, drive=1.6), t_bolt)
    bolt = steel_hit(rng, [(154.0, 0.46, 0.150, 2.1), (263.0, 0.38, 0.115, 3.2), (417.0, 0.34, 0.085, 4.6),
                           (662.0, 0.26, 0.060, 6.0), (1040.0, 0.18, 0.040, 8.1), (1685.0, 0.10, 0.028, 10.9)],
                     dur=0.40, click=0.62, click_band=(1100.0, 5200.0))
    add_at(y, 0.74 * bolt, t_bolt)
    add_at(y, 0.96 * relay_clack(rng, scale=0.84, bright=1.10, body=1.30), 1.602)
    add_at(y, 0.30 * relay_clack(rng, scale=1.05, bright=0.85, body=0.85), 1.705)

    # --- 9) cauda: ressonancia do casco + ar residual (1,62-1,90 s) -------------
    hull = metal_clang(int(0.60 * SR), [(106.0, 0.50, 0.220, 2.0), (214.0, 0.26, 0.140, 3.3), (372.0, 0.16, 0.095, 4.7)])
    add_at(y, 0.085 * hull, 1.590)
    air = shaped_noise(rng, n, 240.0, 1100.0, order=2, tilt=0.85)
    y += 0.085 * air * rise(t, 0.05, 0.25) * fall(t, 1.58, 0.31)

    # --- master -----------------------------------------------------------------
    y -= y.mean()
    y = fft_filter(y, highpass=28.0, order=2)
    y = fft_filter(y, lowpass=10500.0, order=1)
    y /= np.max(np.abs(y)) + 1e-12
    y = np.tanh(2.10 * y) / np.tanh(2.10)
    y *= rise(t, 0.0, 0.003) * fall(t, dur - 0.14, 0.138)
    return y


# ---------------------------------------------------------------------------
# 2) QUEDA DE ENERGIA: zumbido descendente + reles + apagao (1,45 s)
# ---------------------------------------------------------------------------
def laboratorio_energia_cair():
    dur = 1.45
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0x0B1AC0)
    y = np.zeros(n)

    # --- zumbido de transformador descendente: 118 Hz -> 31 Hz -------------------
    u = np.clip(t / 1.18, 0.0, 1.0)
    f_hum = 118.0 * (31.0 / 118.0) ** (u ** 0.82)
    # pequeno "tremor" de rede que morre junto
    f_hum *= 1.0 + 0.012 * np.sin(2.0 * np.pi * 7.3 * t) * (1.0 - 0.6 * u)
    hum = harmonic_stack(f_hum, [1.0, 0.72, 0.58, 0.47, 0.38, 0.30, 0.24, 0.19, 0.15, 0.12, 0.09, 0.07, 0.055, 0.04],
                         phases=[0.0, 0.7, 1.5, 0.3, 2.0, 1.1, 0.4, 2.4],
                         detune_pairs=0.007, pair_mix=0.32)
    hum = fft_filter(hum, lowpass=3200.0, highpass=24.0, order=2)
    hum /= np.max(np.abs(hum)) + 1e-12
    e_hum = rise(t, 0.0, 0.03) * (0.78 + 0.22 * np.exp(-np.maximum(t - 0.16, 0.0) / 0.30))
    e_hum *= 1.0 - 0.16 * (0.5 + 0.5 * np.sin(2.0 * np.pi * 10.0 * t)) * smoothstep((t - 0.5) / 0.5)
    e_hum *= fall(t, 0.30, 1.0) ** 0.8
    y += 0.50 * hum * e_hum

    # --- assobio de capacitor descarregando: 2500 Hz -> 230 Hz -------------------
    u2 = np.clip(t / 0.62, 0.0, 1.0)
    f_whine = 2500.0 * (230.0 / 2500.0) ** (u2 ** 0.70)
    f_whine *= 1.0 + 0.006 * np.sin(2.0 * np.pi * 33.0 * t)
    ph = phase_of(f_whine)
    whine = np.sin(ph) + 0.22 * np.sin(2.0 * ph + 0.4) + 0.08 * np.sin(3.0 * ph + 1.0)
    e_whine = rise(t, 0.005, 0.025) * np.exp(-np.maximum(t - 0.03, 0.0) / 0.20) * fall(t, 0.56, 0.10)
    whine *= e_whine * (1.0 - 0.25 * (0.5 + 0.5 * np.sin(2.0 * np.pi * 27.0 * t)))
    y += 0.50 * whine

    # --- cintilacao das lampadas morrendo (0-0,42 s) -----------------------------
    buzz = shaped_noise(rng, n, 1700.0, 5200.0, order=2)
    fl = (0.5 + 0.5 * np.sign(np.sin(2.0 * np.pi * 100.0 * t + 0.2)))
    e_buzz = rise(t, 0.0, 0.008) * np.exp(-np.maximum(t - 0.02, 0.0) / 0.085)
    e_buzz *= 0.55 + 0.45 * (0.5 + 0.5 * np.sin(2.0 * np.pi * 13.0 * t))   # piscadas irregulares
    y += 0.32 * buzz * fl * e_buzz

    # --- estalos/faiscas iniciais ------------------------------------------------
    for tc, g, sc in ((0.018, 0.80, 1.10), (0.058, 0.62, 0.94)):
        add_at(y, g * transient_click(rng, int(0.03 * SR), 1800.0, 6200.0, 0.0035, attack=0.0002), tc)

    # --- reles caindo em cascata (cada vez mais graves e distantes) --------------
    for tc, g, sc, br in ((0.170, 1.20, 1.06, 1.10), (0.355, 1.10, 0.95, 1.05), (0.560, 1.20, 0.86, 1.0),
                          (0.790, 1.45, 0.78, 0.95)):
        add_at(y, g * relay_clack(rng, scale=sc, bright=br, body=1.15), tc)

    # --- "thud" final do subsolo entregando (0,84 s) -----------------------------
    add_at(y, 0.45 * thump(int(0.50 * SR), 68.0, 34.0, 0.16, 0.075, drive=1.4), 0.845)
    low_end = shaped_noise(rng, int(0.55 * SR), 30.0, 110.0, order=2, tilt=0.6)
    tl = np.arange(len(low_end)) / SR
    low_end *= (1.0 - np.exp(-tl / 0.03)) * np.exp(-tl / 0.16)
    add_at(y, 0.14 * low_end, 0.845)

    # --- sopro de ar/ventilador parando (bem discreto) ---------------------------
    air = shaped_noise(rng, n, 300.0, 1500.0, order=2, tilt=0.9)
    y += 0.09 * air * rise(t, 0.0, 0.05) * fall(t, 0.18, 0.95) ** 1.3
    # micro-estalos finais do circuito morrendo (bem discretos, agudos)
    for tc, g in ((0.985, 0.16), (1.085, 0.11)):
        add_at(y, g * transient_click(rng, int(0.02 * SR), 2200.0, 6500.0, 0.0022, attack=0.0002), tc)

    # --- master -------------------------------------------------------------------
    y -= y.mean()
    y = fft_filter(y, highpass=24.0, order=2)
    y = fft_filter(y, lowpass=8500.0, order=1)
    y /= np.max(np.abs(y)) + 1e-12
    y = np.tanh(2.05 * y) / np.tanh(2.05)
    y *= rise(t, 0.0, 0.004) * fall(t, dur - 0.14, 0.138)
    return y


# ---------------------------------------------------------------------------
# 3) ENERGIA VOLTANDO: estalo + hum subindo + lampadas acendendo (1,15 s)
# ---------------------------------------------------------------------------
def laboratorio_energia_voltar():
    dur = 1.15
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0x0B0E47)
    y = np.zeros(n)

    # --- estalo do disjuntor fechando (0,03 s) -----------------------------------
    add_at(y, 1.00 * relay_clack(rng, scale=0.92, bright=1.30, body=1.30), 0.030)
    add_at(y, 0.34 * thump(int(0.20 * SR), 104.0, 58.0, 0.048, 0.026, drive=1.4), 0.031)
    add_at(y, 0.62 * transient_click(rng, int(0.04 * SR), 1200.0, 5600.0, 0.004, attack=0.0002), 0.030)

    # --- hum do transformador subindo: 34 Hz -> 110 Hz ---------------------------
    f_hum = np.interp(t, [0.0, 0.045, 0.10, 0.24, 0.40, 0.52, 1.15],
                      [34.0, 36.0, 57.0, 92.0, 114.0, 110.0, 110.0])
    f_hum *= 1.0 + 0.006 * np.sin(2.0 * np.pi * 6.1 * t) * fall(t, 0.42, 0.4)
    hum = harmonic_stack(f_hum, [1.0, 0.74, 0.58, 0.46, 0.36, 0.28, 0.22, 0.17, 0.13, 0.10, 0.075, 0.055],
                         phases=[0.0, 0.5, 1.3, 0.2, 1.9, 1.0, 0.2, 2.2],
                         detune_pairs=0.006, pair_mix=0.30)
    hum = fft_filter(hum, lowpass=3200.0, highpass=25.0, order=2)
    hum /= np.max(np.abs(hum)) + 1e-12
    e_hum = rise(t, 0.040, 0.055) * (0.58 + 0.42 * smoothstep((t - 0.07) / 0.34))
    # leve "overshoot" quando a rede estabiliza, depois assenta
    e_hum *= 1.0 + 0.14 * np.exp(-0.5 * ((t - 0.42) / 0.06) ** 2)
    e_hum *= fall(t, dur - 0.24, 0.235)
    y += 0.48 * hum * e_hum

    # --- arco/crackle eletrico curto (0,06-0,26 s) --------------------------------
    for tc, g, fc in ((0.070, 0.95, 3400.0), (0.118, 0.74, 4100.0), (0.176, 0.56, 3000.0), (0.226, 0.42, 3800.0)):
        m = int(0.045 * SR)
        tt = np.arange(m) / SR
        arc = shaped_noise(rng, m, fc * 0.6, fc * 1.7, order=2)
        arc *= (1.0 - np.exp(-tt / 0.0008)) * np.exp(-tt / 0.007) * (0.55 + 0.45 * np.abs(np.sin(2.0 * np.pi * 97.0 * tt)))
        add_at(y, g * arc, tc)

    # --- tubos/lampadas acendendo: "tsss" + brilho de vidro (0,27-0,55 s) --------
    m = int(0.42 * SR)
    tt = np.arange(m) / SR
    tsss = shaped_noise(rng, m, 2600.0, 7200.0, order=2, tilt=0.3)
    e_t = (1.0 - np.exp(-tt / 0.022)) * np.exp(-tt / 0.085)
    e_t *= 0.7 + 0.3 * np.abs(np.sin(2.0 * np.pi * 52.0 * tt))
    add_at(y, 0.36 * tsss * e_t, 0.275)
    # segundo estalo de rele, mais macio, quando o circuito estabiliza
    add_at(y, 0.62 * relay_clack(rng, scale=1.12, bright=1.05, body=0.9), 0.292)
    # "ting" de filamento/vidro aquecendo: parciais agudas e curtas, bem discretas
    ting = metal_clang(int(0.45 * SR), [(1760.0, 0.26, 0.10, 7.3), (2637.0, 0.18, 0.075, 10.1),
                                         (3520.0, 0.10, 0.05, 13.0)], attack=0.004)
    add_at(y, 0.38 * ting, 0.405)

    # --- zumbido de rede estabilizada + chiado de lampadas (0,45-0,90 s) ---------
    hum_hi = harmonic_stack(np.full(n, 110.0), [0.5, 0.32, 0.2, 0.1], phases=[0.0, 0.4, 1.2, 0.8])
    y += 0.15 * hum_hi * rise(t, 0.34, 0.12) * fall(t, dur - 0.30, 0.26)
    lamp = shaped_noise(rng, n, 3200.0, 7600.0, order=2, tilt=0.4)
    y += 0.20 * lamp * rise(t, 0.30, 0.10) * fall(t, 0.52, 0.50)
    # ar/ventilacao voltando de leve
    air = shaped_noise(rng, n, 260.0, 1100.0, order=2, tilt=0.85)
    y += 0.075 * air * rise(t, 0.12, 0.28) * fall(t, 0.80, 0.32)
    # estalinhos de lampada piscando antes de firmar
    for tc, g in ((0.318, 0.26), (0.360, 0.30), (0.412, 0.20)):
        add_at(y, g * transient_click(rng, int(0.02 * SR), 2600.0, 7000.0, 0.0020, attack=0.0002), tc)

    # --- master -------------------------------------------------------------------
    y -= y.mean()
    y = fft_filter(y, highpass=24.0, order=2)
    y = fft_filter(y, lowpass=8800.0, order=1)
    y /= np.max(np.abs(y)) + 1e-12
    y = np.tanh(2.10 * y) / np.tanh(2.10)
    y *= rise(t, 0.0, 0.004) * fall(t, dur - 0.12, 0.118)
    return y


# ---------------------------------------------------------------------------
# 4) NEVASCA CHEGANDO: frente de vento que se aproxima e emenda no loop (2,90 s)
#    Toca em fx `labArrive` (2 s antes do evento). O ganho do loop
#    (blizzardAudioTarget) ja sobe de 0 a 0,55 nesses 2 s, entao esta peca
#    cresce, atinge o pico por volta de 2,05 s e assenta na mesma familia de
#    camadas do nevasca_loop.ogg (grave + massa media + sopro + neve + graos).
# ---------------------------------------------------------------------------
def nevasca_chegando():
    dur = 2.90
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0x5AE7A)
    y = np.zeros(n)

    # --- 1) ronco distante que abre o filtro (0,00-2,10 s) ----------------------
    dist_lo = shaped_noise(rng, n, 42.0, 190.0, order=2, tilt=0.75)
    dist_hi = shaped_noise(rng, n, 150.0, 520.0, order=2, tilt=0.65)
    open_k = smoothstep((t - 0.10) / 1.45)          # filtro "abrindo" conforme se aproxima
    far_env = smoothstep(t / 1.55) * (0.86 + 0.14 * np.sin(2.0 * np.pi * (1.1 + 1.6 * t) * t + 0.4))
    far = dist_lo * (1.0 - 0.55 * open_k) + 0.95 * dist_hi * open_k
    far *= far_env * fall(t, 2.25, 0.60)
    y += 0.46 * far

    # --- 2) massa de ar em movimento (0,35-2,85 s), acelerando e assentando -----
    rush = shaped_noise(rng, n, 240.0, 1400.0, order=2, tilt=0.65)
    rush_env = smoothstep((t - 0.35) / 1.55) ** 1.25
    rush_env *= 0.80 + 0.20 * np.sin(2.0 * np.pi * (1.5 + 2.9 * np.clip((t - 0.4) / 1.6, 0.0, 1.0)) * t + 0.2)
    rush_env *= fall(t, 2.25, 0.60) ** 0.85
    y += 0.64 * rush * rush_env

    # --- 3) frente de rajada: golpe crescente em ~2,05 s e cauda que assenta ----
    gust = shaped_noise(rng, n, 800.0, 4800.0, order=2, tilt=0.75)
    g_env = smoothstep((t - 1.05) / 0.92) ** 1.7 * fall(t, 2.15, 0.68) ** 0.9
    g_env *= 0.84 + 0.16 * np.sin(2.0 * np.pi * 3.8 * t + 0.7) * np.sin(2.0 * np.pi * 6.1 * t + 0.1)
    y += 0.50 * gust * g_env

    # --- 4) poeira/neve levantada (2,0-2,85 s) descendo ate o nivel do loop -----
    snow = shaped_noise(rng, n, 2400.0, 7000.0, order=2, tilt=0.65)
    s_env = smoothstep((t - 1.20) / 0.78) ** 1.6 * fall(t, 2.20, 0.65)
    s_env *= 0.78 + 0.22 * np.sin(2.0 * np.pi * 24.0 * t + 0.3) * np.sin(2.0 * np.pi * 3.1 * t)
    y += 0.34 * snow * s_env
    # veu cristalino (5-9 kHz) igual ao brilho_cristal do loop, entrando no pico
    glint = shaped_noise(rng, n, 5000.0, 9500.0, order=2, tilt=0.55)
    glint_env = smoothstep((t - 1.45) / 0.62) ** 1.5 * fall(t, 2.22, 0.62)
    y += 0.11 * glint * glint_env

    # --- 5) peso grave da frente chegando (~1,95 s) ------------------------------
    add_at(y, 0.28 * thump(int(0.62 * SR), 74.0, 39.0, 0.17, 0.085, drive=1.35, attack=0.020), 1.84)
    sub = shaped_noise(rng, n, 24.0, 62.0, order=2, tilt=0.5)
    sub_env = smoothstep((t - 0.40) / 1.35) ** 1.2 * fall(t, 2.15, 0.68)
    y += 0.22 * sub * sub_env

    # --- 6) cristais de gelo carregados pelo vento (1,55-2,85 s) ----------------
    # densidade sobe com a frente, pico em ~2,05 s, e some junto com a cauda
    placed = 0
    tries = 0
    while placed < 74 and tries < 6000:
        tries += 1
        pos_s = rng.uniform(1.50, 2.84)
        dens = np.exp(-0.5 * ((pos_s - 2.08) / 0.30) ** 2)
        if rng.random() > dens:
            continue
        fc = rng.uniform(3600.0, 8600.0)
        bw = rng.uniform(700.0, 1900.0)
        tau = rng.uniform(0.00035, 0.0013)
        amp = rng.uniform(0.25, 1.0) ** 1.5
        m = int(max(0.0018, 7.0 * tau) * SR)
        tt = np.arange(m) / SR
        w = rng.standard_normal(m)
        f = np.fft.rfftfreq(m, 1.0 / SR)
        shape = np.exp(-0.5 * ((f - fc) / bw) ** 2) * (f ** 2) / (f ** 2 + (0.45 * fc) ** 2)
        gr = np.fft.irfft(np.fft.rfft(w) * shape, m)
        gr /= np.max(np.abs(gr)) + 1e-12
        gr *= (1.0 - np.exp(-tt / 0.00025)) * np.exp(-tt / tau)
        tail = max(3, int(0.0005 * SR))
        gr[-tail:] *= 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, tail)))
        add_at(y, 0.26 * amp * gr, pos_s)
        placed += 1

    # --- master: termina macio para emendar no ganho do loop --------------------
    y -= y.mean()
    y = fft_filter(y, highpass=24.0, order=2)
    y = fft_filter(y, lowpass=10500.0, order=1)
    y /= np.max(np.abs(y)) + 1e-12
    y = np.tanh(1.40 * y) / np.tanh(1.40)
    y *= rise(t, 0.0, 0.05) * fall(t, dur - 0.075, 0.072)
    return y


# ---------------------------------------------------------------------------
# gravacao: calibra o pico no OGG decodificado
# ---------------------------------------------------------------------------
def lufs_de(z):
    """LUFS-I opcional via mcs_analysis (skill procedural-audio), se disponivel."""
    try:
        import os
        import sys as _sys
        p = Path(os.environ.get(
            "MC_SOUND",
            Path.home() / ".config" / "opencode" / "skills" / "procedural-audio" / "scripts" / "mc_sound.py",
        ))
        if p.is_file():
            _sys.path.insert(0, str(p.parent))
            from mcs_analysis import integrated_lufs
            return float(integrated_lufs(z, SR))
    except Exception:
        return None
    return None


def calibrate_ogg(name, y, peak_db=PEAK_DB, save_wav=False):
    n = len(y)
    target = db(peak_db)
    y = y / (np.max(np.abs(y)) + 1e-12) * target
    out = OUT_DIR / (name + ".ogg")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    z = None
    pk_db = 0.0
    for _ in range(14):
        sf.write(str(out), y, SR, format="OGG", subtype="VORBIS", compression_level=OGG_COMPRESSION)
        z, sr = sf.read(str(out), always_2d=False)
        assert sr == SR and len(z) == n, (sr, len(z), n)
        pk = float(np.max(np.abs(z)))
        pk_db = float(to_db(pk))
        if abs(pk_db - peak_db) <= 0.03:
            break
        y = y * (target / pk) ** 0.90
    if save_wav:
        TMP_DIR.mkdir(parents=True, exist_ok=True)
        sf.write(str(TMP_DIR / (name + ".wav")), y.astype(np.float32), SR, subtype="FLOAT")
    rms_db = float(to_db(np.sqrt(np.mean(z * z))))
    lu = lufs_de(z)
    print(f"[OK] {out.relative_to(ROOT)}  {out.stat().st_size} B  {n / SR:.3f} s ({n} amostras)  "
          f"{SR} Hz mono  pico {pk_db:.2f} dBFS  rms {rms_db:.2f} dBFS"
          + (f"  LUFS-I {lu:.2f}" if lu is not None else "")
          + f"  |ini| {abs(float(z[0])):.1e}  |fim| {abs(float(z[-1])):.1e}")
    return out


GERADORES = {
    "porta_lab_fechar": (porta_lab_fechar, -1.0),
    "nevasca_chegando": (nevasca_chegando, -1.0),
    "laboratorio_energia_cair": (laboratorio_energia_cair, -1.0),
    "laboratorio_energia_voltar": (laboratorio_energia_voltar, -1.0),
}


def main():
    ap = argparse.ArgumentParser(description="Gera os SFX do evento do Laboratorio Abandonado.")
    ap.add_argument("--only", choices=sorted(GERADORES), default=None, help="gera apenas um SFX")
    ap.add_argument("--wav", action="store_true", help="grava tambem WAV float em tmp_sfx/evento-laboratorio/")
    args = ap.parse_args()
    names = [args.only] if args.only else list(GERADORES)
    for name in names:
        fn, peak = GERADORES[name]
        calibrate_ogg(name, fn(), peak_db=peak, save_wav=args.wav)


if __name__ == "__main__":
    main()
