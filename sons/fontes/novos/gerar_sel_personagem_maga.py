#!/usr/bin/env python3
"""Assinatura de seleção da Maga (v3): FEITIÇO TONAL E CINTILANTE — sem vento
e sem ruído. Um colchão mágico quente que abre devagar (D4+A4), um arpejo de
sinos de vidro em FM suave (D5-F5-A5-D6-F6, ataques >= 28 ms) e um halo de
faíscas agudas em senoides puras com ataque longo. Sem cliques/estalos.

Uso (a partir de bomberman/):  py sons/fontes/novos/gerar_sel_personagem_maga.py
Saída: public/assets/audio/sel_personagem_maga.ogg (OGG Vorbis 44,1 kHz estéreo)
       + cópia em tmp_sfx/audio-sel-maga/sel_personagem_maga.ogg
Determinístico (seed fixa). Requer numpy e soundfile.
"""
from pathlib import Path
import numpy as np
import soundfile as sf

SR = 44100
DUR = 0.74
TARGET_DB = -7.5
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAME = "sel_personagem_maga.ogg"
OUT_OGG = ROOT / "public" / "assets" / "audio" / NAME
OUT_TMP = ROOT / "tmp_sfx" / "audio-sel-maga" / NAME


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


def add_pan(buf, sig, start, gain, pan):
    i0 = int(round(start * SR))
    if i0 >= len(buf):
        return
    m = min(len(sig), len(buf) - i0)
    gl = np.cos(0.5 * np.pi * (0.5 + 0.5 * pan))
    gr = np.cos(0.5 * np.pi * (0.5 - 0.5 * pan))
    buf[i0:i0 + m, 0] += gain * gl * sig[:m]
    buf[i0:i0 + m, 1] += gain * gr * sig[:m]


def glass_bell(fq, tt, index=0.55, decay=0.19):
    """Sino de vidro em FM suave: fundamental modulada por 2f com índice que
    decai, mais dois parciais inarmônicos bem discretos. Sem ataque seco."""
    env_mod = np.exp(-np.maximum(0.0, tt - 0.02) / 0.085)
    mod = np.sin(2 * np.pi * 2.0 * fq * tt + 0.3) * (index * env_mod)
    sig = np.sin(2 * np.pi * fq * tt + mod)
    sig += 0.16 * np.sin(2 * np.pi * 3.0 * fq * tt + 0.5) * np.exp(-tt / 0.075)
    sig += 0.05 * np.sin(2 * np.pi * 4.07 * fq * tt + 0.2) * np.exp(-tt / 0.05)
    return sig


def main():
    n = int(round(DUR * SR))
    t = np.arange(n) / SR
    out = np.zeros((n, 2), dtype=np.float64)

    # 1) Colchão arcano quente: D4 + A4 com ataque bem lento (110 ms), vibrato
    #    discreto e leve detunagem estéreo — abre o "feitiço" sem sopro.
    pad = np.zeros((n, 2), dtype=np.float64)
    for fq, gain, pan in ((293.66, 0.13, -0.12), (440.0, 0.085, 0.12)):
        dur = 0.70
        nn = int(dur * SR)
        tt = np.arange(nn) / SR
        vib = 1.0 + 0.0035 * np.sin(2 * np.pi * 4.6 * tt) * np.clip(tt / 0.16, 0.0, 1.0)
        ph = 2 * np.pi * np.cumsum(fq * vib) / SR
        sig = np.sin(ph) + 0.12 * np.sin(2 * ph + 0.2)
        e = ramp(tt, 0.110) * np.exp(-np.maximum(0.0, tt - 0.20) / 0.32)
        e *= np.cos(0.5 * np.pi * np.clip((dur - tt) / 0.24, 0.0, 1.0)) ** 2
        add_pan(pad, sig * e, 0.0, gain, pan)

    # 2) Arpejo de sinos de vidro D5 - F5 - A5 - D6 - F6 (FM suave), cada nota
    #    com ataque >= 28 ms e cauda sobreposta — o "feitiço" é musical.
    arp = np.zeros((n, 2), dtype=np.float64)
    for start, fq, gain, pan, index in (
        (0.000, 587.33, 0.52, -0.22, 0.44),
        (0.062, 698.46, 0.48, 0.18, 0.42),
        (0.124, 880.00, 0.50, -0.08, 0.46),
        (0.186, 1174.66, 0.52, 0.20, 0.48),
        (0.258, 1396.91, 0.34, 0.04, 0.40),
    ):
        dur = 0.46
        nn = int(dur * SR)
        tt = np.arange(nn) / SR
        sig = glass_bell(fq, tt, index=index)
        # leve coro/detunagem para brilho mágico (sem ruído)
        sig += 0.28 * glass_bell(fq * 1.003, tt, index=index * 0.8)
        e = ramp(tt, 0.034) * np.exp(-np.maximum(0.0, tt - 0.080) / 0.16)
        e *= np.sin(0.5 * np.pi * np.clip((dur - tt) / 0.11, 0.0, 1.0)) ** 2
        add_pan(arp, sig * e, start, gain * 0.42, pan)

    # 3) Halo de faíscas mágicas: senoides puras no agudo, ataque longo (45 ms),
    #    trêmulo suave e panorama alternado — cintilância sem "tinks".
    halo = np.zeros((n, 2), dtype=np.float64)
    for start, fq, gain, tau, pan in (
        (0.295, 1760.00, 0.060, 0.18, -0.26),
        (0.360, 2093.00, 0.042, 0.16, 0.28),
        (0.430, 2637.02, 0.028, 0.14, -0.06),
        (0.470, 2349.32, 0.020, 0.13, 0.14),
    ):
        dur = 0.32
        nn = int(dur * SR)
        tt = np.arange(nn) / SR
        trem = 1.0 + 0.18 * np.sin(2 * np.pi * 7.5 * tt + 0.4)
        e = ramp(tt, 0.045) * np.exp(-np.maximum(0.0, tt - 0.060) / tau) * trem
        e *= np.sin(0.5 * np.pi * np.clip((dur - tt) / 0.09, 0.0, 1.0)) ** 2
        sig = np.sin(2 * np.pi * fq * tt) + 0.10 * np.sin(2 * np.pi * 2 * fq * tt)
        add_pan(halo, sig * e, start, gain, pan)
        add_pan(halo, sig * e, start + 0.012, gain * 0.4, -pan * 0.7)

    out += pad
    out += arp
    out += halo

    fi = int(0.014 * SR)
    fo = int(0.100 * SR)
    out[:fi] *= (np.linspace(0.0, 1.0, fi) ** 2)[:, None]
    out[-fo:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fo)))[:, None]
    # Toque mínimo de saturação só para arredondar picos (sem endurecer).
    m = float(np.max(np.abs(out)))
    out = np.tanh(out / m * 1.08) / 1.08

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
