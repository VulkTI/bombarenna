#!/usr/bin/env python3
"""Assinatura de seleção do Robô (v3): servo mecânico + toque de "sistema pronto",
SEM cliques, estalos nem notas percussivas (as antigas notas metálicas D4 -> A4
foram removidas). Tudo com ataques suaves (sen^2 >= 16 ms) e sem ruído impulsivo;
a identidade vem do zumbido de servo que sobe e assenta, do ar do motor e do
toque suave de quinta abafada.

Uso (a partir de bomberman/):  py sons/fontes/novos/gerar_sel_robo.py
Saída: public/assets/audio/sel_personagem_robo.ogg (OGG Vorbis 44,1 kHz estéreo)
       + cópia em tmp_sfx/audio-sel-robo/sel_personagem_robo.ogg
Determinístico (seed fixa). Requer numpy e soundfile.
"""
from pathlib import Path
import numpy as np
import soundfile as sf

SR = 44100
DUR = 0.56
TARGET_DB = -6.0
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAME = "sel_personagem_robo.ogg"
OUT_OGG = ROOT / "public" / "assets" / "audio" / NAME
OUT_TMP = ROOT / "tmp_sfx" / "audio-sel-robo" / NAME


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


def band_noise(n, lo, hi, rng, order=2):
    return fft_filter(rng.standard_normal(n), lowpass=hi, highpass=lo, order=order)


def ramp(t, a):
    return np.sin(0.5 * np.pi * np.clip(t / a, 0.0, 1.0)) ** 2


def main():
    n = int(round(DUR * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(1101)
    out = np.zeros((n, 2), dtype=np.float64)

    # 1) Servo: rotação que sobe, assenta e alivia; zumbido harmônico + tremor do motor.
    f = np.interp(t, [0.0, 0.10, 0.24, 0.40, DUR], [150.0, 238.0, 208.0, 196.0, 184.0])
    f *= 1.0 + 0.012 * np.sin(2 * np.pi * 26.0 * t)
    ph = 2 * np.pi * np.cumsum(f) / SR
    servo = np.zeros(n)
    for k, a in ((1, 1.0), (2, 0.52), (3, 0.34), (4, 0.20), (5, 0.12), (6, 0.07)):
        servo += a * np.sin(k * ph + 0.37 * k)
    servo = fft_filter(servo, lowpass=1750, highpass=110, order=2)
    servo *= 1.0 + 0.16 * np.sin(2 * np.pi * 26.0 * t + 0.6)
    e_servo = ramp(t, 0.020) * (0.78 + 0.22 * np.exp(-np.maximum(0, t - 0.24) / 0.16))
    e_servo *= np.cos(0.5 * np.pi * np.clip((t - (DUR - 0.15)) / 0.15, 0.0, 1.0)) ** 2
    servo_n = servo / np.max(np.abs(servo)) * e_servo

    # 2) Ar do motor: ruído em banda com o mesmo tremor, entrada bem macia.
    air = band_noise(n, 480, 2600, rng) * (1.0 + 0.42 * np.sin(2 * np.pi * 26.0 * t + 0.3))
    air /= np.max(np.abs(air))
    e_air = ramp(t, 0.050) * np.exp(-np.maximum(0, t - 0.07) / 0.42)
    e_air *= np.cos(0.5 * np.pi * np.clip((t - (DUR - 0.18)) / 0.18, 0.0, 1.0)) ** 2
    air *= e_air

    # 3) Toque de "sistema pronto": quinta muito suave e abafada (sem sino/estalo).
    ready = np.zeros(n)
    for start, fq, g, tau in ((0.245, 587.33, 0.16, 0.16), (0.300, 880.0, 0.10, 0.14)):
        nn = int(0.30 * SR)
        tt = np.arange(nn) / SR
        sig = np.sin(2 * np.pi * fq * tt) + 0.30 * np.sin(2 * np.pi * 2 * fq * tt)
        sig = fft_filter(sig, lowpass=2200, highpass=260, order=2)
        sig /= np.max(np.abs(sig))
        e = ramp(tt, 0.026) * np.exp(-np.maximum(0, tt - 0.04) / tau)
        e *= np.sin(0.5 * np.pi * np.clip((0.30 - tt) / 0.05, 0.0, 1.0)) ** 2
        i0 = int(start * SR)
        m = min(nn, n - i0)
        ready[i0:i0 + m] += g * sig[:m] * e[:m]

    mono = 0.40 * servo_n + 0.085 * air + 0.55 * ready
    out[:, 0] = mono + 0.055 * np.roll(mono, 9)   # leve alargamento (delay ~0,2 ms)
    out[:, 1] = mono - 0.045 * np.roll(mono, 13)
    # Garante começo e fim em zero (fades suaves, não cortes).
    fi = int(0.008 * SR)
    fo = int(0.040 * SR)
    out[:fi] *= (np.linspace(0.0, 1.0, fi) ** 2)[:, None]
    out[-fo:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fo)))[:, None]

    # Calibra o ganho pré-encode para o pico decodificado cair em -6,0 dBFS.
    target = 10.0 ** (TARGET_DB / 20.0)
    y = out / np.max(np.abs(out)) * target
    for _ in range(12):
        OUT_OGG.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(OUT_OGG), y, SR, format="OGG", subtype="VORBIS", compression_level=0.15)
        z, _ = sf.read(str(OUT_OGG), always_2d=True)
        pk = float(np.max(np.abs(z)))
        if abs(20.0 * np.log10(pk + 1e-12) - TARGET_DB) <= 0.02:
            break
        y *= target / pk
    if OUT_TMP.parent.exists():
        sf.write(str(OUT_TMP), y, SR, format="OGG", subtype="VORBIS", compression_level=0.15)
    print(f"[OK] {OUT_OGG.name}: {len(z)} amostras ({len(z)/SR:.3f} s), pico {20*np.log10(pk):.2f} dBFS")


if __name__ == "__main__":
    main()
