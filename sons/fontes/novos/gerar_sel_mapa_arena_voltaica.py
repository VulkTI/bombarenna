#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Assinatura sonora de selecao do mapa ARENA VOLTAICA (UI do BombArena).

Tema: ambar + tempestade violeta (raio/gema eletrica, energia). Toca quando o
jogador clica no card do mapa no seletor e na pilula do mapa na Ajuda.

Saidas (na mesma pasta deste script):
    sel_mapa_arena_voltaica.ogg   OGG Vorbis 44,1 kHz estereo, pico -6,0 dBFS
    sel_mapa_arena_voltaica.wav   intermediario float 32 (conferencia)

Uso:
    py gerar_sel_mapa_arena_voltaica.py

Requisitos: Python 3 com numpy e soundfile. Sintese deterministica (seed fixa).

Construcao (0,000 -> 0,550 s)
-----------------------------
  1. faisca_eletrica (crepitar + zap contido)  0,003 -> ~0,16 s
     Micro-estalos de ruido em banda (2,2-3,9 kHz, ~5-10 ms, alternando L/R)
     e um "ziip" ascendente 720 -> 1872 Hz com leve buzz de 88 Hz. Peso baixo:
     abre a assinatura sem ser um estalo agressivo nem um trovao.
  2. zumbido_bobina (energia ambar)            0,008 -> ~0,30 s
     Pilha harmonica de bobina com fundamental deslizando D2 -> D3 (73,4 ->
     146,8 Hz) em smoothstep, subindo rapido com o envelope. Os harmonicos 4 e
     6 ganham destaque no topo da subida: 4*f = D5 (587 Hz) e 6*f = A5 (881 Hz)
     vindo pronto o acorde do ping. Passa-baixa em 1,9 kHz = timbre quente.
  3. ping_gema D5 + A5 (+ halo D6)             0,185 -> fim
     Sinos FM (D5 ratio 3,5; A5 ratio 2,76; indice decaindo = ataque metalico
     que assenta numa cauda doce) com ataque suave (~2 ms). D5 entra em 0,185 s
     e A5 em 0,200 s (gesto rapidissimo em quinta).
  4. cauda_metalica                            0,185 -> fim
     Parciais harmonicas D/A (A6, D7, A7) com batimento/AM curto + reverb de
     placa curto (IR estereo 0,32 s, 380-4,3 kHz, pre-delay 12 ms).
  5. residuo_violeta                           0,185 -> ~0,45 s
     Chiado eletrico estereo bem discreto (1,8-4,6 kHz) e 3 micro-faiscas
     suaves depois do ping, lembrando os arcos violetas da arena.

Master: passa-altas 40 Hz, passa-baixas Butterworth 4a ordem em 6,2 kHz (nada
perfurante acima de 7 kHz), fade-in 3 ms, fade-out 75 ms em cosseno, pico
decodificado do OGG normalizado em -6,0 dBFS (sem clipping, inicio/fim em zero).
"""
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
DUR = 0.55
N = int(round(SR * DUR))              # 24 255 amostras
SEED = 0x0A7E4A                       # "ARENA"
PEAK_DB = -6.0
OGG_COMPRESSION = 0.2                 # libsndfile: 0.2 = alta qualidade (evita overshoot)
T = np.arange(N) / SR

HERE = Path(__file__).resolve().parent
OUT_OGG = HERE / "sel_mapa_arena_voltaica.ogg"
OUT_WAV = HERE / "sel_mapa_arena_voltaica.wav"

# Frequencias (D maior / pentatonica aberta D-A)
D2 = 73.4162
D3 = 146.8324
D5 = 587.3295
A5 = 880.0000
D6 = 1174.6591
A6 = 1760.0000
D7 = 2349.3181
A7 = 3520.0000


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------
def db(x):
    return 10.0 ** (x / 20.0)


def to_db(x):
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


def pan_gains(pan):
    """Pan de potencia constante (pan 0 = -3 dB em cada canal)."""
    ang = (float(pan) + 1.0) * np.pi / 4.0
    return float(np.cos(ang)), float(np.sin(ang))


def add_at(dst, sig, start_s, gain=1.0, pan=0.0):
    """Soma sig (mono ou estereo) em dst a partir de start_s."""
    i0 = int(round(start_s * SR))
    n = min(len(sig), N - i0)
    if n <= 0:
        return
    if sig.ndim == 1:
        gl, gr = pan_gains(pan)
        dst[i0:i0 + n, 0] += gain * gl * sig[:n]
        dst[i0:i0 + n, 1] += gain * gr * sig[:n]
    else:
        dst[i0:i0 + n, :] += gain * sig[:n, :]


def normalize_peak(x, peak=1.0):
    return x * (peak / (float(np.max(np.abs(x))) + 1e-12))


def biquad(x, b0, b1, b2, a1, a2):
    """Biquad direct-form II transposto (x 1D ou 2D)."""
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 2:
        y = np.empty_like(x)
        for c in range(x.shape[1]):
            y[:, c] = biquad(x[:, c], b0, b1, b2, a1, a2)
        return y
    y = np.empty(len(x), dtype=np.float64)
    z1 = 0.0
    z2 = 0.0
    for i in range(len(x)):
        xi = x[i]
        yi = b0 * xi + z1
        z1 = b1 * xi - a1 * yi + z2
        z2 = b2 * xi - a2 * yi
        y[i] = yi
    return y


def lowpass(x, fc, q=0.70710678):
    w0 = 2.0 * np.pi * fc / SR
    cw, sw = np.cos(w0), np.sin(w0)
    alpha = sw / (2.0 * q)
    b0, b1, b2 = (1.0 - cw) / 2.0, 1.0 - cw, (1.0 - cw) / 2.0
    a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
    return biquad(x, b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0)


def highpass(x, fc, q=0.70710678):
    w0 = 2.0 * np.pi * fc / SR
    cw, sw = np.cos(w0), np.sin(w0)
    alpha = sw / (2.0 * q)
    b0, b1, b2 = (1.0 + cw) / 2.0, -(1.0 + cw), (1.0 + cw) / 2.0
    a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
    return biquad(x, b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0)


def lowpass4(x, fc):
    """Butterworth de 4a ordem (cascata de dois biquads, 24 dB/oitava)."""
    return lowpass(lowpass(x, fc, 0.54119610), fc, 1.30656296)


def fft_convolve(x, h):
    L = len(x) + len(h) - 1
    nfft = 1 << (L - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(h, nfft), nfft)[:L]


def cosine_fade(sig, n_in=0, n_out=0):
    y = np.array(sig, dtype=np.float64)
    if n_in > 0:
        ramp = 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, n_in)))
        if y.ndim == 1:
            y[:n_in] *= ramp
        else:
            y[:n_in, :] *= ramp[:, None]
    if n_out > 0:
        ramp = 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, n_out)))
        if y.ndim == 1:
            y[-n_out:] *= ramp
        else:
            y[-n_out:, :] *= ramp[:, None]
    return y


# ---------------------------------------------------------------------------
# 1) Faisca eletrica: micro-estalos em banda + zap ascendente contido
# ---------------------------------------------------------------------------
def band_noise(rng, n, fc, bw, low_reject=True):
    """Ruido em banda estreita em volta de fc (sino gaussiano em frequencia)."""
    w = rng.standard_normal(n)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    shape = np.exp(-0.5 * ((f - fc) / bw) ** 2)
    if low_reject:
        # rejeita graves para o estalo nao ganhar corpo de "thump"
        shape *= (f ** 2) / (f ** 2 + (0.55 * fc) ** 2)
    y = np.fft.irfft(np.fft.rfft(w) * shape, n)
    y -= y.mean()
    return y / (float(np.max(np.abs(y))) + 1e-12)


def crackle_grain(rng, fc, bw, tau, amp=1.0):
    """Estalo curto de ruido em banda, ataque < 1 ms, decaimento exp em tau s."""
    n = int(max(0.004, 5.5 * tau) * SR)
    tt = np.arange(n) / SR
    y = band_noise(rng, n, fc, bw)
    env = (1.0 - np.exp(-tt / 0.0006)) * np.exp(-tt / tau)
    k = max(8, int(0.0012 * SR))
    env[-k:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, k)))
    return amp * y * env


def zap_chirp():
    """Zap curto e arredondado: seno ascendente 720 -> 1872 Hz com buzz de 88 Hz."""
    L = int(0.10 * SR)
    tt = np.arange(L) / SR
    u = np.clip(tt / 0.052, 0.0, 1.0)
    f = 720.0 * (2.6 ** (u ** 0.72))
    ph = 2.0 * np.pi * np.cumsum(f) / SR
    s = np.sin(ph) + 0.28 * np.sin(2.0 * ph + 0.5) + 0.10 * np.sin(3.0 * ph + 1.0)
    buzz = 1.0 - 0.32 * (0.5 + 0.5 * np.sin(2.0 * np.pi * 88.0 * tt - 1.3))
    env = (1.0 - np.exp(-tt / 0.0020)) * np.exp(-tt / 0.017)
    y = s * buzz * env
    return normalize_peak(cosine_fade(y, 0, int(0.004 * SR)))


# ---------------------------------------------------------------------------
# 2) Zumbido de bobina / energia ambar (sobe D2 -> D3, harmonicos 4 e 6 = D5/A5)
# ---------------------------------------------------------------------------
def coil_hum():
    t_on, t_pk, tau_rel = 0.004, 0.185, 0.055
    u = np.clip((T - t_on) / (t_pk - t_on), 0.0, 1.0)
    us = u * u * (3.0 - 2.0 * u)                    # smoothstep (derivada zero no topo)
    f = D2 * (2.0 ** us)                            # D2 -> D3
    ph = 2.0 * np.pi * np.cumsum(f) / SR
    env_rise = us ** 0.95
    env_fall = np.exp(-np.maximum(T - t_pk, 0.0) / tau_rel)
    env = np.where(T <= t_pk, env_rise, env_fall)
    env *= 1.0 + 0.05 * np.sin(2.0 * np.pi * 23.0 * T)   # leve cintilacao de energia

    weights = [1.00, 0.52, 0.34, 0.20, 0.13, 0.09, 0.06, 0.045, 0.035, 0.028, 0.022, 0.018]
    phases = [0.0, 0.7, 1.9, 0.3, 2.6, 1.1, 0.5, 2.2, 1.4, 0.9, 2.9, 0.2]
    pans = [0.0, -0.18, 0.16, -0.28, 0.22, 0.34, -0.32, 0.28, -0.20, 0.18, -0.12, 0.10]

    out = np.zeros((N, 2), dtype=np.float64)
    for k, (w, ph0, pan) in enumerate(zip(weights, phases, pans), start=1):
        w_t = w
        if k == 4:
            w_t = w + 0.42 * (us ** 2)              # 4*f = D5 no topo da subida
        elif k == 6:
            w_t = w + 0.26 * (us ** 2)              # 6*f ~ A5 no topo da subida
        sig = w_t * np.sin(k * ph + ph0)
        gl, gr = pan_gains(pan)
        out[:, 0] += gl * sig
        out[:, 1] += gr * sig
    out *= env[:, None]
    out = lowpass(out, 1900.0)                      # timbre quente (ambar)
    return normalize_peak(out)


# ---------------------------------------------------------------------------
# 3) Ping de gema (sinos FM D5/A5 + halo D6) e cauda metalica (parciais + reverb)
# ---------------------------------------------------------------------------
def fm_bell(freq, ratio, index, idx_tau, amp_tau, attack, dur, base_index=0.10, mod_phase=0.0):
    n = int(round(dur * SR))
    tt = np.arange(n) / SR
    ph = 2.0 * np.pi * freq * tt
    idx = index * np.exp(-tt / idx_tau) + base_index
    s = np.sin(ph + idx * np.sin(ratio * ph + mod_phase))
    env = (1.0 - np.exp(-tt / attack)) * np.exp(-tt / amp_tau)
    return s * env


def halo_tone(freq, amp_tau, attack, dur, detune_cents=5.0):
    n = int(round(dur * SR))
    tt = np.arange(n) / SR
    f2 = freq * 2.0 ** (detune_cents / 1200.0)
    env = (1.0 - np.exp(-tt / attack)) * np.exp(-tt / amp_tau)
    s = 0.62 * np.sin(2.0 * np.pi * freq * tt) + 0.38 * np.sin(2.0 * np.pi * f2 * tt + 0.6)
    return s * env


def metal_partial(freq, amp_tau, attack, dur, beat_hz, beat_depth, phase=0.0):
    n = int(round(dur * SR))
    tt = np.arange(n) / SR
    env = (1.0 - np.exp(-tt / attack)) * np.exp(-tt / amp_tau)
    s = np.sin(2.0 * np.pi * freq * tt + phase)
    s *= 1.0 - beat_depth * (0.5 + 0.5 * np.sin(2.0 * np.pi * beat_hz * tt))
    return s * env


def plate_ir(rng, dur=0.36, tau=0.072, predelay=0.014, lo=380.0, hi=4300.0):
    """Impulso de reverb curto tipo placa: ruido estereo decorrelacionado, faixa lo-hi."""
    n = int(dur * SR)
    tt = np.arange(n) / SR
    env = np.exp(-tt / tau) * (1.0 - np.exp(-tt / 0.003))
    f = np.fft.rfftfreq(n, 1.0 / SR)
    hp = (f / lo) ** 2 / np.sqrt(1.0 + (f / lo) ** 4)
    lp = 1.0 / np.sqrt(1.0 + (f / hi) ** 4)
    shape = hp * lp
    ir = np.zeros((n, 2), dtype=np.float64)
    for c in range(2):
        w = rng.standard_normal(n)
        x = np.fft.irfft(np.fft.rfft(w) * shape, n) * env
        ir[:, c] = x
    ir /= np.sqrt(np.sum(ir ** 2, axis=0, keepdims=True))   # energia unitaria por canal
    pad = int(predelay * SR)
    return np.vstack([np.zeros((pad, 2)), ir])


# ---------------------------------------------------------------------------
# 5) Residuo violeta: chiado eletrico estereo + micro-faiscas depois do ping
# ---------------------------------------------------------------------------
def electric_hiss(rng, t_p=0.185, dur_after=0.24):
    n = int(dur_after * SR)
    tt = np.arange(n) / SR
    fc, bw = 3000.0, 900.0
    f = np.fft.rfftfreq(n, 1.0 / SR)
    shape = np.exp(-0.5 * ((f - fc) / bw) ** 2) * (f ** 2) / (f ** 2 + (0.55 * fc) ** 2)
    n1 = np.fft.irfft(np.fft.rfft(rng.standard_normal(n)) * shape, n)
    n2 = np.fft.irfft(np.fft.rfft(rng.standard_normal(n)) * shape, n)
    n1 /= np.std(n1) + 1e-12
    n2 /= np.std(n2) + 1e-12
    hiss = np.stack([0.88 * n1 + 0.28 * n2, 0.88 * n2 + 0.28 * n1], axis=1)
    env = (1.0 - np.exp(-tt / 0.010)) * np.exp(-tt / 0.070)
    hiss *= env[:, None]
    hiss = cosine_fade(hiss, 0, int(0.03 * SR))
    return hiss / (float(np.max(np.abs(hiss))) + 1e-12)


# ---------------------------------------------------------------------------
# Montagem
# ---------------------------------------------------------------------------
def sintetizar():
    rng = np.random.default_rng(SEED)
    layers = {}                     # nome -> array estereo (N, 2) ja com o ganho da camada

    # --- 2) zumbido de bobina (energia ambar) --------------------------------
    layers["zumbido_bobina"] = coil_hum() * 0.62

    # --- 1) faisca eletrica (crepitar + zap) --------------------------------
    pre = np.zeros((N, 2), dtype=np.float64)
    pre_grains = [
        # (t_s, amp, fc_Hz, bw_Hz, tau_s, pan)
        (0.003, 0.95, 3100.0, 1100.0, 0.0070, -0.34),
        (0.019, 0.66, 2500.0, 900.0, 0.0060, 0.30),
        (0.036, 0.82, 3700.0, 1000.0, 0.0080, -0.22),
        (0.055, 0.56, 2900.0, 850.0, 0.0060, 0.36),
        (0.076, 0.66, 2200.0, 800.0, 0.0070, -0.28),
        (0.100, 0.50, 3400.0, 900.0, 0.0060, 0.24),
        (0.126, 0.42, 2700.0, 800.0, 0.0060, -0.16),
        (0.152, 0.34, 3100.0, 850.0, 0.0055, 0.18),
    ]
    for (tg, amp, fc, bw, tau, pan) in pre_grains:
        add_at(pre, crackle_grain(rng, fc, bw, tau, amp), tg, 1.0, pan)
    layers["faisca_crepitar"] = normalize_peak(pre) * 0.46

    zap = np.zeros((N, 2), dtype=np.float64)
    add_at(zap, zap_chirp(), 0.009, 1.0, 0.06)
    layers["faisca_zap"] = normalize_peak(zap) * 0.40

    # --- 3) ping de gema D/A -------------------------------------------------
    t_p = 0.185
    layers["gema_D5"] = np.zeros((N, 2), dtype=np.float64)
    add_at(layers["gema_D5"], fm_bell(D5, 3.50, 2.10, 0.050, 0.105, 0.0022, DUR - t_p,
                                      base_index=0.10, mod_phase=0.0), t_p, 1.0, -0.20)
    layers["gema_D5"] = normalize_peak(layers["gema_D5"]) * 1.00

    layers["gema_A5"] = np.zeros((N, 2), dtype=np.float64)
    add_at(layers["gema_A5"], fm_bell(A5, 2.76, 1.65, 0.045, 0.095, 0.0025, DUR - 0.198,
                                      base_index=0.08, mod_phase=0.4), 0.198, 1.0, 0.24)
    layers["gema_A5"] = normalize_peak(layers["gema_A5"]) * 0.68

    layers["halo_D6"] = np.zeros((N, 2), dtype=np.float64)
    add_at(layers["halo_D6"], halo_tone(D6, 0.150, 0.0040, DUR - 0.190, 5.0), 0.190, 1.0, 0.08)
    layers["halo_D6"] = normalize_peak(layers["halo_D6"]) * 0.18

    # --- 4) cauda metalica: parciais D/A com batimento + reverb de placa -----
    metal = np.zeros((N, 2), dtype=np.float64)
    add_at(metal, metal_partial(A6, 0.075, 0.0015, DUR - 0.185, 19.0, 0.35, 0.2), 0.185, 0.165, 0.40)
    add_at(metal, metal_partial(D7, 0.058, 0.0015, DUR - 0.187, 31.0, 0.35, 1.1), 0.187, 0.120, -0.36)
    add_at(metal, metal_partial(A7, 0.042, 0.0015, DUR - 0.189, 43.0, 0.40, 2.0), 0.189, 0.070, 0.46)
    layers["cauda_metalica"] = normalize_peak(metal) * 0.27

    ping_bus = layers["gema_D5"] + layers["gema_A5"] + layers["halo_D6"] + layers["cauda_metalica"]
    ir = plate_ir(rng)
    wet = np.zeros((N, 2), dtype=np.float64)
    for c in range(2):
        wet[:, c] = fft_convolve(ping_bus[:, c], ir[:, c])[:N]
    wet = cosine_fade(wet, 0, int(0.05 * SR))
    layers["reverb_placa"] = normalize_peak(wet) * (0.32 * float(np.max(np.abs(ping_bus))))

    # --- 5) residuo violeta --------------------------------------------------
    hiss = np.zeros((N, 2), dtype=np.float64)
    add_at(hiss, electric_hiss(rng), 0.185, 1.0, 0.0)
    layers["chiado_eletrico"] = normalize_peak(hiss) * 0.075

    pos = np.zeros((N, 2), dtype=np.float64)
    pos_grains = [
        (0.286, 0.60, 3400.0, 900.0, 0.0040, 0.42),
        (0.334, 0.44, 2900.0, 800.0, 0.0040, -0.36),
        (0.389, 0.34, 3900.0, 900.0, 0.0035, 0.48),
    ]
    for (tg, amp, fc, bw, tau, pan) in pos_grains:
        add_at(pos, crackle_grain(rng, fc, bw, tau, amp), tg, 1.0, pan)
    layers["faiscas_residuo"] = normalize_peak(pos) * 0.12

    return layers


def master(layers):
    mix = np.zeros((N, 2), dtype=np.float64)
    for x in layers.values():
        mix += x
    mix -= mix.mean(axis=0, keepdims=True)
    mix = highpass(mix, 40.0)                 # tira sub/DC
    mix = lowpass4(mix, 6200.0)               # nada perfurante acima de 7 kHz
    mix = cosine_fade(mix, int(0.003 * SR), int(0.075 * SR))
    raw_peak = float(np.max(np.abs(mix)))
    mix = normalize_peak(mix)
    print(f"[info] pico do mix antes do master: {raw_peak:.3f} (escala {db(PEAK_DB) / raw_peak:.3f})")
    return mix * db(PEAK_DB)


def analisar(x, sr=SR):
    pk = float(np.max(np.abs(x)))
    rms = float(np.sqrt(np.mean(x ** 2)))
    corr = float(np.corrcoef(x[:, 0], x[:, 1])[0, 1])
    X = np.abs(np.fft.rfft(x[:, 0] + x[:, 1])) ** 2
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    tot = float(np.sum(X[f >= 20.0]) + 1e-20)
    bands = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 6000), (6000, 22050)]
    shares = [(f"{lo:g}-{hi:g}", 100.0 * float(np.sum(X[(f >= lo) & (f < hi)])) / tot)
              for lo, hi in bands]
    over7k = 100.0 * float(np.sum(X[f >= 7000.0])) / tot
    over6k = 100.0 * float(np.sum(X[f >= 6000.0])) / tot
    return {
        "peak_db": float(to_db(pk)), "rms_db": float(to_db(rms)),
        "crest_db": float(to_db(pk) - to_db(rms)), "corr": corr,
        "dc": float(np.mean(x)), "bands": shares, "over6k": over6k, "over7k": over7k,
        "first": float(np.max(np.abs(x[0]))), "last": float(np.max(np.abs(x[-1]))),
    }


def janelas_rms(x, win_s=0.025):
    win = int(win_s * SR)
    out = []
    mono = np.sqrt(np.mean(x ** 2, axis=1))
    for i in range(0, N - win + 1, win):
        seg = mono[i:i + win]
        out.append((i / SR, float(to_db(np.sqrt(np.mean(seg ** 2))))))
    return out


def gerar():
    layers = sintetizar()
    y = master(layers)

    # WAV intermediario (float 32) = referencia pré-codificação, pico exato -6,000 dBFS
    sf.write(str(OUT_WAV), y.astype(np.float32), SR, format="WAV", subtype="FLOAT")

    # OGG Vorbis: codifica, mede o pico DECODIFICADO e ajusta o ganho ate -6,0 dBFS
    def encode_measure(gain):
        sf.write(str(OUT_OGG), np.clip(y * gain, -1.0, 1.0), SR, format="OGG", subtype="VORBIS",
                 compression_level=OGG_COMPRESSION)
        dec, sr_ = sf.read(str(OUT_OGG), always_2d=True)
        assert sr_ == SR and dec.shape == (N, 2), (sr_, dec.shape)
        return dec, float(to_db(np.max(np.abs(dec))))

    g = 1.0
    z, pk_db = encode_measure(g)
    for _ in range(10):
        if abs(pk_db - PEAK_DB) <= 0.004:
            break
        g *= db(PEAK_DB - pk_db)
        z, pk_db = encode_measure(g)
    # refinamento fino: o encoder Vorbis quantiza o pico em passos de ~0,03 dB
    best_err = abs(pk_db - PEAK_DB)
    if best_err > 0.004:
        best_g = g
        for off_db in np.linspace(-0.06, 0.06, 25):
            gt = g * db(off_db)
            zt, pkt = encode_measure(gt)
            err = abs(pkt - PEAK_DB)
            if err < best_err:
                best_err, best_g = err, gt
        g = best_g
        z, pk_db = encode_measure(g)

    # Relatorio
    print(f"[OK] {OUT_OGG.name}  {OUT_OGG.stat().st_size} B  "
          f"{len(z) / SR:.3f} s ({len(z)} amostras)  {SR} Hz estereo")
    st = analisar(z)
    print(f"     OGG decodificado: pico {st['peak_db']:.2f} dBFS | rms {st['rms_db']:.2f} dBFS | "
          f"crista {st['crest_db']:.1f} dB | corr L/R {st['corr']:.2f}")
    print(f"     DC {st['dc']:.2e} | |ini| {st['first']:.2e} | |fim| {st['last']:.2e} | "
          f"amostras em full scale: {int(np.sum(np.abs(z) >= 1.0))}")
    print("     bandas (% energia): " + "  ".join(f"{k} {v:.1f}%" for k, v in st["bands"]) +
          f"  |  >6 kHz {st['over6k']:.2f}%  >7 kHz {st['over7k']:.2f}%")
    i_pk = int(np.argmax(np.max(np.abs(z), axis=1)))
    print(f"     pico em t = {i_pk / SR * 1000:.1f} ms")
    ws = janelas_rms(z, 0.025)
    print("     RMS por 25 ms (dBFS): " +
          " ".join(f"{v:.0f}" for _, v in ws))

    print("     camadas (unidades de mix, antes do master):")
    for name, x in layers.items():
        r = float(np.sqrt(np.mean(x ** 2)))
        p = float(np.max(np.abs(x)))
        print(f"       {name:<17} pico {float(to_db(p)):6.1f} dB  rms {float(to_db(r)):6.1f} dB  "
              f"t_pico {int(np.argmax(np.max(np.abs(x), axis=1))) / SR * 1000:5.1f} ms")

    return OUT_OGG


if __name__ == "__main__":
    gerar()
