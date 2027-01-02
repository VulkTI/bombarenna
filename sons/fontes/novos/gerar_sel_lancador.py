#!/usr/bin/env python3
"""Assinatura de seleção do Lançador (v3): ARREMESSO DE ESTILINGUE — sem vento
e sem ruído. O "thwip" elástico da borracha soltando (descida de tom com
ressalto de boing), um empurrão grave macio e um assobio tonal de giro do
projétil que atravessa de um lado ao outro. Sem trava, gatilho ou estalos;
ataques suaves (>= 18 ms).

Uso (a partir de bomberman/):  py sons/fontes/novos/gerar_sel_lancador.py
Saída: public/assets/audio/sel_personagem_lancador.ogg (OGG Vorbis 44,1 kHz estéreo)
       + cópia em tmp_sfx/audio-sel-lancador/sel_personagem_lancador.ogg
Determinístico (seed fixa). Requer numpy e soundfile.
"""
from pathlib import Path
import numpy as np
import soundfile as sf

SR = 44100
DUR = 0.50
TARGET_DB = -6.0
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAME = "sel_personagem_lancador.ogg"
OUT_OGG = ROOT / "public" / "assets" / "audio" / NAME
OUT_TMP = ROOT / "tmp_sfx" / "audio-sel-lancador" / NAME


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


def main():
    n = int(round(DUR * SR))
    t = np.arange(n) / SR
    out = np.zeros((n, 2), dtype=np.float64)

    # 1) "Thwip" elástico do arremesso: o tom cai rápido (700 -> 235 Hz) como
    #    a borracha do estilingue soltando, com um ressalto/boing curto e
    #    harmônicos abafados. Ataque de 18 ms (sem estalo).
    f = np.interp(t, [0.0, 0.018, 0.055, 0.115, 0.190, 0.300, DUR],
                  [700.0, 610.0, 330.0, 238.0, 252.0, 232.0, 220.0])
    f *= 1.0 + 0.016 * np.sin(2 * np.pi * 14.0 * t) * np.exp(-t / 0.10)
    ph = 2 * np.pi * np.cumsum(f) / SR
    twang = (np.sin(ph) + 0.34 * np.sin(2 * ph + 0.25) + 0.13 * np.sin(3 * ph + 0.5))
    twang = fft_filter(twang, lowpass=2200.0, highpass=130.0, order=2)
    e_tw = ramp(t, 0.024) * np.exp(-np.maximum(0.0, t - 0.038) / 0.100)
    e_tw *= 1.0 + 0.22 * np.exp(-t / 0.075) * np.sin(2 * np.pi * 18.0 * t + 0.6)
    e_tw *= np.cos(0.5 * np.pi * np.clip((t - (DUR - 0.16)) / 0.16, 0.0, 1.0)) ** 2
    twang = twang / max(1e-12, float(np.max(np.abs(twang)))) * e_tw

    # 2) Empurrão grave do arremesso: senoide que desce 165 -> 88 Hz, ataque
    #    de 24 ms — dá corpo sem estardalhaço.
    fb = np.interp(t, [0.0, 0.060, 0.170, DUR], [165.0, 128.0, 96.0, 88.0])
    pb = 2 * np.pi * np.cumsum(fb) / SR
    push = np.sin(pb) + 0.18 * np.sin(2 * pb + 0.4) + 0.05 * np.sin(3 * pb)
    e_p = ramp(t, 0.028) * np.exp(-np.maximum(0.0, t - 0.065) / 0.125)
    e_p *= np.cos(0.5 * np.pi * np.clip((t - (DUR - 0.18)) / 0.18, 0.0, 1.0)) ** 2
    push = push * e_p

    # 3) Projétil zipping: assobio tonal que sobe e some ao longe (620 -> 1480
    #    -> 1080 Hz), com vibrato de rotação (15 Hz) e pan suave L -> R.
    #    É senoide pura (sem ruído), então não vira "vento".
    fz = np.interp(t, [0.0, 0.055, 0.150, 0.260, 0.360, DUR],
                   [620.0, 760.0, 1480.0, 1400.0, 1160.0, 1060.0])
    spin_in = np.clip((t - 0.055) / 0.08, 0.0, 1.0)
    fz *= 1.0 + 0.026 * np.sin(2 * np.pi * 15.0 * t) * spin_in
    pz = 2 * np.pi * np.cumsum(fz) / SR
    zip_sig = np.sin(pz) + 0.17 * np.sin(2 * pz + 0.3) + 0.05 * np.sin(3 * pz)
    zip_sig *= 1.0 + 0.20 * np.sin(2 * np.pi * 15.0 * t + 0.9) * spin_in
    tt = t - 0.055
    e_z = ramp(np.maximum(tt, 0.0), 0.045) * (tt >= 0)
    e_z *= np.exp(-np.maximum(0.0, tt - 0.050) / 0.140)
    e_z *= np.cos(0.5 * np.pi * np.clip((t - (DUR - 0.14)) / 0.14, 0.0, 1.0)) ** 2
    zip_sig *= e_z
    # pan L -> R com curva suave (constante-potência)
    s = np.clip((t - 0.05) / 0.30, 0.0, 1.0)
    s = s * s * (3.0 - 2.0 * s)
    pan = -0.45 + 0.95 * s
    gl = np.cos(0.5 * np.pi * (0.5 + 0.5 * pan))
    gr = np.cos(0.5 * np.pi * (0.5 - 0.5 * pan))

    out[:, 0] += 0.62 * twang + 0.38 * push + 0.30 * zip_sig * gl
    out[:, 1] += 0.62 * twang + 0.38 * push + 0.30 * zip_sig * gr

    fi = int(0.010 * SR)
    fo = int(0.075 * SR)
    out[:fi] *= (np.linspace(0.0, 1.0, fi) ** 2)[:, None]
    out[-fo:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fo)))[:, None]
    # Saturação bem leve só para arredondar os picos do twang.
    m = float(np.max(np.abs(out)))
    out = np.tanh(out / m * 1.05) / 1.05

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
