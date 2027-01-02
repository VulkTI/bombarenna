#!/usr/bin/env python3
"""Assinatura de seleção do Boneco de Neve (v3): NEVE FOFA E MACIA — sem vento,
sem chiado e sem susto. Um "pof" grave e abafado de neve assentando, um fofo
de neve em ruído só de graves/médios-graves (90–1100 Hz, envelopes bem lentos,
nada de sopro/vento) e um cintilar de floco muito discreto em senoides puras
com ataque longo. Sem transientes, sem distorção e com pico ~2,5 dB abaixo das
outras assinaturas para nunca assustar quem clica.

Uso (a partir de bomberman/):  py sons/fontes/novos/gerar_sel_neve.py
Saída: public/assets/audio/sel_personagem_neve.ogg (OGG Vorbis 44,1 kHz estéreo)
       + cópia em tmp_sfx/audio-sel-neve/sel_personagem_neve.ogg
Determinístico (seed fixa). Requer numpy e soundfile.
"""
from pathlib import Path
import numpy as np
import soundfile as sf

SR = 44100
DUR = 0.68
TARGET_DB = -7.8
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAME = "sel_personagem_neve.ogg"
OUT_OGG = ROOT / "public" / "assets" / "audio" / NAME
OUT_TMP = ROOT / "tmp_sfx" / "audio-sel-neve" / NAME


def fft_filter(x, lowpass=0.0, highpass=0.0, order=2, pad=4096):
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


def ramp(t, a):
    return np.sin(0.5 * np.pi * np.clip(t / a, 0.0, 1.0)) ** 2


def release(t, dur, tail):
    return np.cos(0.5 * np.pi * np.clip((t - (dur - tail)) / tail, 0.0, 1.0)) ** 2


def add_pan(buf, sig, start, gain, pan):
    i0 = int(round(start * SR))
    m = min(len(sig), len(buf) - i0)
    if m <= 0:
        return
    gl = np.cos(0.5 * np.pi * (0.5 + 0.5 * pan))
    gr = np.cos(0.5 * np.pi * (0.5 - 0.5 * pan))
    buf[i0:i0 + m, 0] += gain * gl * sig[:m]
    buf[i0:i0 + m, 1] += gain * gr * sig[:m]


def main():
    n = int(round(DUR * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(2203)
    out = np.zeros((n, 2), dtype=np.float64)

    # 1) "Pof" de neve assentando: senoide grave e abafada (190 -> 105 Hz),
    #    ataque bem lento (55 ms) e cauda longa; quase sem harmônicos.
    f = np.interp(t, [0.0, 0.10, 0.26, DUR], [190.0, 150.0, 115.0, 102.0])
    ph = 2 * np.pi * np.cumsum(f) / SR
    pof = (np.sin(ph) + 0.16 * np.sin(2 * ph + 0.3) + 0.04 * np.sin(3 * ph)) * ramp(t, 0.060)
    pof *= np.exp(-np.maximum(0.0, t - 0.095) / 0.23)
    pof *= release(t, DUR, 0.26)
    pof_n = 0.42 * pof / max(1e-12, float(np.max(np.abs(pof))))

    # 2) Fofo de neve: ruído só de graves/médios-graves (nada acima de ~1,1 kHz,
    #    ou seja, sem chiado nem sopro de vento), com envelopes muito lentos.
    body = np.zeros((n, 2), dtype=np.float64)
    common = rng.standard_normal(n)
    left = rng.standard_normal(n)
    right = rng.standard_normal(n)
    for lo, hi, att, tau, gain in (
        (90.0, 520.0, 0.100, 0.24, 0.66),     # neve fofa/compacta
        (380.0, 1100.0, 0.130, 0.20, 0.30),   # pó fino, já abafado
    ):
        c = fft_filter(common, lowpass=hi, highpass=lo, order=3)
        l = fft_filter(left, lowpass=hi, highpass=lo, order=3)
        r = fft_filter(right, lowpass=hi, highpass=lo, order=3)
        sc = 1.0 / max(1e-12, float(np.sqrt(np.mean(c * c))))
        c *= sc
        l *= sc
        r *= sc
        e = ramp(t, att) * np.exp(-np.maximum(0.0, t - att - 0.03) / tau)
        e *= release(t, DUR, 0.24)
        body[:, 0] += gain * e * (0.72 * c + 0.42 * l)
        body[:, 1] += gain * e * (0.72 * c + 0.42 * r)
    # Nível do fofo discreto (RMS ~0,27 na banda somada) e sem saturação.
    body_rms = float(np.sqrt(np.mean(body[: int(0.50 * SR)] ** 2)))
    body *= 0.27 / max(1e-12, body_rms)

    # 3) Cintilar de floco: duas senoides puras, ataque longo (>= 50 ms) e
    #    ganho baixíssimo — só um brilho de gelo, sem "tink" e sem vento.
    shimmer = np.zeros((n, 2), dtype=np.float64)
    for start, fq, gain, tau, pan in (
        (0.165, 1568.0, 0.045, 0.17, -0.22),
        (0.270, 2093.0, 0.028, 0.15, 0.24),
    ):
        nn = int(0.30 * SR)
        tt = np.arange(nn) / SR
        e = ramp(tt, 0.052) * np.exp(-np.maximum(0.0, tt - 0.065) / tau)
        e *= np.sin(0.5 * np.pi * np.clip((0.30 - tt) / 0.10, 0.0, 1.0)) ** 2
        sig = np.sin(2 * np.pi * fq * tt) + 0.12 * np.sin(2 * np.pi * 2 * fq * tt)
        add_pan(shimmer, sig * e, start, gain, pan)

    out += pof_n[:, None]
    out += body
    out += shimmer

    # Fades globais suaves (começo e fim em zero, sem corte).
    fi = int(0.018 * SR)
    fo = int(0.130 * SR)
    out[:fi] *= (np.linspace(0.0, 1.0, fi) ** 2)[:, None]
    out[-fo:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fo)))[:, None]

    target = 10.0 ** (TARGET_DB / 20.0)
    y = out / np.max(np.abs(out)) * target
    for _ in range(30):
        OUT_OGG.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(OUT_OGG), y, SR, format="OGG", subtype="VORBIS", compression_level=0.15)
        z, _ = sf.read(str(OUT_OGG), always_2d=True)
        pk = float(np.max(np.abs(z)))
        if abs(20.0 * np.log10(pk + 1e-12) - TARGET_DB) <= 0.03:
            break
        y *= target / pk
    if OUT_TMP.parent.exists():
        sf.write(str(OUT_TMP), y, SR, format="OGG", subtype="VORBIS", compression_level=0.15)
    print(f"[OK] {OUT_OGG.name}: {len(z)} amostras ({len(z)/SR:.3f} s), pico {20*np.log10(pk):.2f} dBFS")


if __name__ == "__main__":
    main()
