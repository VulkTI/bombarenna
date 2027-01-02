#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Assinatura sonora de selecao do mapa LABORATORIO ABANDONADO (UI do BombArena).

Tema: laboratorio de ficcao cientifica abandonado num vale congelado sob nevasca — a
luz vermelha da antena e o brilho que escapa da entrada indicam que nem tudo foi
desligado. Toca quando o jogador clica no card do mapa no seletor e na pilula do mapa
na Ajuda (Sound.selMap('laboratorio-abandonado') -> selMapLab).

Saida (gravada diretamente pelo script):
    public/assets/audio/sel_mapa_laboratorio.ogg   OGG Vorbis 44,1 kHz estereo, 0,66 s, pico -6,0 dBFS

Uso (a partir de bomberman/):
    py sons/fontes/novos/gerar_sel_mapa_laboratorio.py

Requisitos: Python 3 com numpy e soundfile. Sintese deterministica (seed fixa), sem samples.

Construcao (0,000 -> 0,660 s) — v2 "sinal de vida no gelo"
-----------------------------------------------------------
A versao anterior (trava de painel + zumbido subindo 55->110 Hz + sopro + sinos FM de
vidro + micro-estalos) foi descartada por soar dura/barulhenta demais. A v2 e uma
assinatura limpa e musical de 3 camadas + cauda, sem estalos, sem trava mecanica e sem
ruido em banda alta:

  1. sopro gelado (0,00 -> ~0,60 s): corpo de ar frio em ruido estereo 350-2600 Hz (corr L/R
     0,25) com dois swells macios (pico ~0,075 s e ~0,265 s), ataque de ~45 ms e varredura
     leve L->R (18 ms); sobre ele, um brilho de ar gelado bem discreto (2,6-5,2 kHz, corr
     0,15, 42% do pico do sopro) que acompanha o primeiro swell e some ate ~0,38 s. Fica por
     baixo, como a nevasca do lado de fora.
  2. zumbido de laboratorio (0,00 -> fim): hum estavel de energia em F# (F#1 46,25 Hz +
     F#2 92,50 Hz com par levemente desafinado + quinta C#3 e harmonicos F#3/C#4/F#4),
     passa-baixa 520 Hz, tremolo eletrico discreto de 6,5 Hz e queda lenta (tau 0,34 s).
     Nao sobe nem "acelera": e so o que restou ligado.
  3. motif da luz vermelha (0,095 -> fim): duas notas de sino de vidro macio, F#5 (740,0 Hz,
     0,095 s, pan -0,26) -> A5 (880,0 Hz, 0,195 s, pan +0,26), terca menor ascendente em
     F# menor (a tonica da trilha do mapa), com ataque suave (6-8 ms), leve shimmer (+-4
     cents) e parciais aditivos (1x, 2x, 3x, 4x e 5,4x com decaimento rapido; sem FM de
     indice alto). A segunda nota ganha um corpo F#4 discreto (0,195 s, pan -0,04) e um
     halo-sino C#6 (1108,7 Hz, 0,245 s, pan +0,06) bem suave, fechando o acorde de F# menor
     sem agressividade — um "farol" suave, nao um alarme.
  4. cauda (reverb de placa): IR estereo 0,42 s (tau 0,11 s, pre-delay 15 ms, 450-4800 Hz)
     aplicado so ao motif, com wet 0,25 do pico do barramento de sinos.

Resultado medido no OGG final: 0,660 s, ~16,9 kB, pico -6,00 dBFS (true peak -6,0 dBTP),
RMS -20,8 dBFS, crista 14,8 dB, corr L/R 0,89, LUFS-I ~-16,7; energia por banda: 0-60 Hz
2,6% | 60-250 12,6% | 250-500 6,5% | 500-2k 77,1% | 2k-6k 1,2% | >6 kHz 0,03%.

Master: passa-altas 35 Hz, passa-baixas Butterworth 4a ordem em 6,5 kHz, fade-in 4 ms,
fade-out 120 ms em cosseno, pico decodificado do OGG calibrado em -6,0 dBFS (iteracao de
ganho + refinamento fino; sem clipping, inicio/fim em zero). O relatorio imprime pico,
RMS, crista, correlacao L/R, energia por banda e, se achar o mc_sound.py da skill
procedural-audio, LUFS-I / true peak do OGG final.
"""
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
DUR = 0.66
N = int(round(SR * DUR))              # 29 106 amostras
SEED = 0x1AB0F2                       # "LABO" v2 (F2)
PEAK_DB = -6.0
OGG_COMPRESSION = 0.2                 # libsndfile: 0.2 = alta qualidade (evita overshoot)
T = np.arange(N) / SR

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUT_OGG = ROOT / "public" / "assets" / "audio" / "sel_mapa_laboratorio.ogg"

# Frequencias (F# menor / La maior: F#5, A5, C#6, C#3...)
FS1 = 46.2493
FS2 = 92.4986
CS3 = 138.5913
FS3 = 184.9972
CS4 = 277.1826
FS4 = 369.9944
FS5 = 739.9888
A5 = 880.0000
CS6 = 1108.7310

# Ganhos das camadas (pico de cada camada, antes do master)
G_SOPRO = 0.58
AIR_MIX = 0.42                        # fracao do pico do sopro que vai para o brilho de ar (2-5 kHz)
G_ZUMBIDO = 0.32
G_SINO_1 = 0.70
G_SINO_2 = 1.00
G_CORPO = 0.24
G_HALO = 0.20
G_REVERB = 0.25


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------
def db(x):
    return 10.0 ** (x / 20.0)


def to_db(x):
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


def pan_gains(pan):
    ang = (float(pan) + 1.0) * np.pi / 4.0
    return float(np.cos(ang)), float(np.sin(ang))


def add_at(dst, sig, start_s, gain=1.0, pan=0.0):
    i0 = int(round(start_s * SR))
    m = min(len(sig), N - i0)
    if m <= 0:
        return
    if sig.ndim == 1:
        gl, gr = pan_gains(pan)
        dst[i0:i0 + m, 0] += gain * gl * sig[:m]
        dst[i0:i0 + m, 1] += gain * gr * sig[:m]
    else:
        dst[i0:i0 + m, :] += gain * sig[:m, :]


def normalize_peak(x, peak=1.0):
    return x * (peak / (float(np.max(np.abs(x))) + 1e-12))


def biquad(x, b0, b1, b2, a1, a2):
    x = np.asarray(x, dtype=np.float64)
    if x.ndim == 2:
        return np.stack([biquad(x[:, c], b0, b1, b2, a1, a2) for c in range(x.shape[1])], axis=1)
    y = np.empty(len(x), dtype=np.float64)
    z1 = z2 = 0.0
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
    return lowpass(lowpass(x, fc, 0.54119610), fc, 1.30656296)


def fft_convolve(x, h):
    L = len(x) + len(h) - 1
    nfft = 1 << (L - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(h, nfft), nfft)[:L]


def cosine_fade(sig, n_in=0, n_out=0):
    y = np.array(sig, dtype=np.float64)
    if n_in > 0:
        r = 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, n_in)))
        y[:n_in] *= r[:, None] if y.ndim == 2 else r
    if n_out > 0:
        r = 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, n_out)))
        y[-n_out:] *= r[:, None] if y.ndim == 2 else r
    return y


def shaped_noise(rng, n, shape_fn):
    """Ruido gaussiano moldado em frequencia (rfft), media 0, RMS 1."""
    w = rng.standard_normal(n)
    X = np.fft.rfft(w - w.mean())
    f = np.maximum(np.fft.rfftfreq(n, 1.0 / SR), 1e-3)
    X *= shape_fn(f)
    X[0] = 0.0
    y = np.fft.irfft(X, n)
    y -= y.mean()
    return y / (float(np.std(y)) + 1e-12)


def stereo_noise(rng, shape_fn, corr=0.35):
    """Ruido estereo com correlacao L/R dada (mid comum + laterais independentes)."""
    mid = shaped_noise(rng, N, shape_fn)
    sl = shaped_noise(rng, N, shape_fn)
    sr_ = shaped_noise(rng, N, shape_fn)
    a, b = np.sqrt(corr), np.sqrt(1.0 - corr)
    return np.stack([a * mid + b * sl, a * mid + b * sr_], axis=1)


# ---------------------------------------------------------------------------
# 1) Sopro gelado (ar frio, dois swells suaves, varredura L->R)
# ---------------------------------------------------------------------------
GUSTS = [(0.075, 0.050, 1.00), (0.265, 0.080, 0.36)]
SWEEP_S = 0.018
TAIL = (0.460, 0.605)


def sopro_env(t):
    tc = np.clip(t, 0.0, None)
    raw = np.zeros_like(tc)
    for center, sigma, amp in GUSTS:
        raw += amp * np.exp(-0.5 * ((tc - center) / sigma) ** 2)
    rise = 1.0 - np.exp(-(tc / 0.045) ** 2)
    a, b = TAIL
    u = np.clip((tc - a) / (b - a), 0.0, 1.0)
    tail = np.cos(0.5 * np.pi * u) ** 2
    return raw * rise * tail


def sopro_gelado(rng):
    def shape(f):
        hp = (f / 350.0) ** 2 / np.sqrt(1.0 + (f / 350.0) ** 4)
        lp = 1.0 / np.sqrt(1.0 + (f / 2600.0) ** 4)
        tilt = (f / 800.0) ** (-0.55)
        bump = 1.0 + 0.22 * np.exp(-0.5 * (np.log2(f / 1100.0) / 0.55) ** 2)
        top = 1.0 / np.sqrt(1.0 + (f / 4500.0) ** 4)
        return hp * lp * tilt * bump * top

    def shape_ar(f):
        # brilho de ar gelado bem discreto (cristais de gelo suspensos no ar)
        bp = (f / 2600.0) ** 2 / np.sqrt(1.0 + (f / 2600.0) ** 4)
        lp = 1.0 / np.sqrt(1.0 + (f / 5200.0) ** 4)
        bump = 1.0 + 0.25 * np.exp(-0.5 * (np.log2(f / 3600.0) / 0.35) ** 2)
        return bp * lp * bump

    n = stereo_noise(rng, shape, corr=0.25)
    ar = stereo_noise(rng, shape_ar, corr=0.15)
    e0 = sopro_env(T)
    e0 /= float(e0.max())
    el = sopro_env(T + SWEEP_S)
    el /= float(el.max())
    er = sopro_env(T - SWEEP_S)
    er /= float(er.max())
    out = np.stack([n[:, 0] * el, n[:, 1] * er], axis=1)
    # o brilho de ar acompanha o primeiro swell e some mais cedo que o corpo
    ea = np.exp(-0.5 * ((T - 0.090) / 0.060) ** 2) * (1.0 - np.exp(-(np.clip(T, 0.0, None) / 0.045) ** 2))
    ea *= np.cos(0.5 * np.pi * np.clip((T - 0.220) / 0.160, 0.0, 1.0)) ** 2
    ar_out = ar * ea[:, None]
    out = normalize_peak(out) * (1.0 - AIR_MIX) + normalize_peak(ar_out) * AIR_MIX
    return normalize_peak(out) * G_SOPRO


# ---------------------------------------------------------------------------
# 2) Zumbido de laboratorio (hum estavel em F#, tremolo eletrico discreto)
# ---------------------------------------------------------------------------
def zumbido_lab():
    hum = np.zeros((N, 2), dtype=np.float64)
    # (freq Hz, peso, fase, pan)
    parciais = [
        (FS1, 0.55, 0.0, 0.00),
        (FS2, 1.00, 0.3, -0.06),
        (FS2 + 0.37, 0.38, 1.5, 0.12),
        (CS3, 0.30, 2.1, 0.10),
        (FS3, 0.22, 0.8, -0.10),
        (CS4, 0.11, 2.8, 0.14),
        (FS4, 0.06, 1.2, -0.14),
    ]
    for f, w, ph0, pan in parciais:
        gl, gr = pan_gains(pan)
        s = w * np.sin(2.0 * np.pi * f * T + ph0)
        hum[:, 0] += gl * s
        hum[:, 1] += gr * s
    rise = 1.0 - np.exp(-T / 0.028)
    decay = 0.55 + 0.45 * np.exp(-T / 0.34)
    trem = 1.0 + 0.09 * np.sin(2.0 * np.pi * 6.5 * T - 0.6)
    hum *= (rise * decay * trem)[:, None]
    hum = lowpass(hum, 520.0)
    return normalize_peak(hum) * G_ZUMBIDO


# ---------------------------------------------------------------------------
# 3) Motif da luz vermelha: sinos de vidro macios (aditivos) F#5 -> A5 (+ halo C#6)
# ---------------------------------------------------------------------------
def glass_bell(freq, amp_tau, attack, dur, partials, detune_cents=0.0, shimmer=0.0):
    """Sino de vidro aditivo e macio.

    partials: lista de (razao, peso, fator_tau, fase). O ataque e aplicado ao som todo.
    detune_cents: leve desafinacao; shimmer: par de parciais desafinados (+-cents) no 1x.
    """
    n = int(round(dur * SR))
    tt = np.arange(n) / SR
    f0 = freq * 2.0 ** (detune_cents / 1200.0)
    s = np.zeros(n, dtype=np.float64)
    for ratio, weight, tau_f, ph0 in partials:
        tau = amp_tau * tau_f
        s += weight * np.sin(2.0 * np.pi * f0 * ratio * tt + ph0) * np.exp(-tt / tau)
    if shimmer > 0.0:
        fd = f0 * 2.0 ** (shimmer / 1200.0)
        s += 0.5 * np.sin(2.0 * np.pi * fd * tt + 0.7) * np.exp(-tt / amp_tau)
    env = 1.0 - np.exp(-tt / attack)
    # fecha os ultimos 8 ms para a nota nunca terminar em degrau
    k = max(8, int(0.008 * SR))
    env[-k:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, k)))
    return s * env


VIDRO = [
    (1.00, 1.000, 1.00, 0.0),    # fundamental
    (2.00, 0.220, 0.72, 0.4),    # oitava
    (3.00, 0.055, 0.50, 1.1),    # doze
    (4.00, 0.170, 0.30, 0.2),    # brilho de ataque (decai rapido)
    (5.40, 0.080, 0.20, 1.7),    # "ping" de vidro (curto, sem perfurar)
]


def motif():
    layers = {}

    s1 = np.zeros((N, 2), dtype=np.float64)
    add_at(s1, glass_bell(FS5, 0.150, 0.006, DUR - 0.095, VIDRO, shimmer=4.0), 0.095, 1.0, -0.26)
    layers["sino_Fs5"] = normalize_peak(s1) * G_SINO_1

    s2 = np.zeros((N, 2), dtype=np.float64)
    add_at(s2, glass_bell(A5, 0.175, 0.008, DUR - 0.195, VIDRO, shimmer=4.0), 0.195, 1.0, 0.26)
    layers["sino_A5"] = normalize_peak(s2) * G_SINO_2

    corpo = np.zeros((N, 2), dtype=np.float64)
    add_at(corpo, glass_bell(FS4, 0.200, 0.010, DUR - 0.195, [(1.0, 1.0, 1.0, 0.0), (2.0, 0.12, 0.6, 0.5)]),
           0.195, 1.0, -0.04)
    layers["corpo_Fs4"] = normalize_peak(corpo) * G_CORPO

    halo = np.zeros((N, 2), dtype=np.float64)
    add_at(halo, glass_bell(CS6, 0.170, 0.012, DUR - 0.245,
                            [(1.0, 1.0, 1.0, 0.0), (2.0, 0.15, 0.70, 0.5), (3.0, 0.04, 0.50, 1.0), (4.0, 0.09, 0.30, 0.2)]),
           0.245, 1.0, 0.06)
    layers["halo_Cs6"] = normalize_peak(halo) * G_HALO

    return layers


def plate_ir(rng, dur=0.42, tau=0.11, predelay=0.015, lo=450.0, hi=4800.0):
    n = int(dur * SR)
    tt = np.arange(n) / SR
    env = np.exp(-tt / tau) * (1.0 - np.exp(-tt / 0.004))
    f = np.fft.rfftfreq(n, 1.0 / SR)
    hp = (f / lo) ** 2 / np.sqrt(1.0 + (f / lo) ** 4)
    lp = 1.0 / np.sqrt(1.0 + (f / hi) ** 4)
    ir = np.zeros((n, 2), dtype=np.float64)
    for c in range(2):
        w = rng.standard_normal(n)
        x = np.fft.irfft(np.fft.rfft(w) * hp * lp, n) * env
        ir[:, c] = x
    ir /= np.sqrt(np.sum(ir ** 2, axis=0, keepdims=True))
    pad = int(predelay * SR)
    return np.vstack([np.zeros((pad, 2)), ir])


# ---------------------------------------------------------------------------
# Montagem
# ---------------------------------------------------------------------------
def sintetizar():
    rng = np.random.default_rng(SEED)
    layers = {}

    # 1) sopro gelado
    layers["sopro_gelado"] = sopro_gelado(rng)

    # 2) zumbido de laboratorio
    layers["zumbido_lab"] = zumbido_lab()

    # 3) motif: F#5 -> A5 + corpo F#4 + halo C#6
    motif_layers = motif()
    layers.update(motif_layers)

    # 4) reverb de placa so no motif
    bus = sum(motif_layers.values())
    ir = plate_ir(rng)
    wet = np.zeros((N, 2), dtype=np.float64)
    for c in range(2):
        wet[:, c] = fft_convolve(bus[:, c], ir[:, c])[:N]
    wet = cosine_fade(wet, 0, int(0.05 * SR))
    layers["reverb_placa"] = normalize_peak(wet) * (G_REVERB * float(np.max(np.abs(bus))))

    return layers


def master(layers):
    mix = np.zeros((N, 2), dtype=np.float64)
    for x in layers.values():
        mix += x
    mix -= mix.mean(axis=0, keepdims=True)
    mix = highpass(mix, 35.0)
    mix = lowpass4(mix, 6500.0)
    mix = cosine_fade(mix, int(0.004 * SR), int(0.120 * SR))
    return normalize_peak(mix)


def analisar(z):
    pk = float(np.max(np.abs(z)))
    rms = float(np.sqrt(np.mean(z ** 2)))
    corr = float(np.corrcoef(z[:, 0], z[:, 1])[0, 1])
    X = np.abs(np.fft.rfft(z[:, 0] + z[:, 1])) ** 2
    f = np.fft.rfftfreq(len(z), 1.0 / SR)
    tot = float(np.sum(X[f >= 20.0]) + 1e-20)
    bands = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 6000), (6000, 22050)]
    shares = [(f"{lo:g}-{hi:g}", 100.0 * float(np.sum(X[(f >= lo) & (f < hi)])) / tot) for lo, hi in bands]
    return {
        "peak_db": float(to_db(pk)), "rms_db": float(to_db(rms)),
        "crest_db": float(to_db(pk) - to_db(rms)), "corr": corr,
        "bands": shares, "over6k": 100.0 * float(np.sum(X[f >= 6000.0])) / tot,
        "first": float(np.max(np.abs(z[0]))), "last": float(np.max(np.abs(z[-1]))),
        "full": int(np.sum(np.abs(z) >= 1.0)),
    }


def lufs_opcional(path):
    """LUFS-I / true peak via mc_sound.py da skill procedural-audio, se disponivel."""
    import os
    import re
    import subprocess
    import sys

    cands = [os.environ.get("MC_SOUND", ""),
             str(Path.home() / ".config" / "opencode" / "skills" / "procedural-audio" / "scripts" / "mc_sound.py")]
    for c in cands:
        if c and Path(c).is_file():
            try:
                out = subprocess.run([sys.executable, c, "analyze", str(path)],
                                     capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120).stdout
                m = re.search(r"LUFS-I\s+(-?[\d.]+)\s*\|\s*true peak\s+(-?[\d.]+)", out)
                if m:
                    return float(m.group(1)), float(m.group(2))
            except Exception:
                pass
    return None


def gerar():
    layers = sintetizar()
    y = master(layers)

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
    # refinamento fino (o encoder Vorbis quantiza o pico em passos de ~0,03 dB)
    if abs(pk_db - PEAK_DB) > 0.004:
        best_err, best_g = abs(pk_db - PEAK_DB), g
        for off_db in np.linspace(-0.06, 0.06, 25):
            gt = g * db(off_db)
            zt, pkt = encode_measure(gt)
            err = abs(pkt - PEAK_DB)
            if err < best_err:
                best_err, best_g = err, gt
        g = best_g
        z, pk_db = encode_measure(g)

    st = analisar(z)
    print(f"[OK] {OUT_OGG.relative_to(ROOT)}  {OUT_OGG.stat().st_size} B  {len(z)} amostras ({len(z) / SR:.3f} s)  "
          f"{SR} Hz estereo  pico {st['peak_db']:.2f} dBFS  rms {st['rms_db']:.2f} dBFS  "
          f"crista {st['crest_db']:.1f} dB  corr L/R {st['corr']:.2f}")
    print(f"     DC {float(np.mean(z)):.2e} | |ini| {st['first']:.2e} | |fim| {st['last']:.2e} | "
          f"amostras em full scale: {st['full']}")
    print("     bandas (% energia): " + "  ".join(f"{k} {v:.1f}%" for k, v in st["bands"]) +
          f"  |  >6 kHz {st['over6k']:.2f}%")
    lufs = lufs_opcional(OUT_OGG)
    if lufs:
        print(f"     LUFS-I {lufs[0]:.1f}  true peak {lufs[1]:.1f} dBTP")
    for name, x in layers.items():
        print(f"     camada {name:<17} pico {float(to_db(np.max(np.abs(x)))):6.1f} dB  "
              f"rms {float(to_db(np.sqrt(np.mean(x ** 2)))):6.1f} dB")
    return OUT_OGG


if __name__ == "__main__":
    gerar()
