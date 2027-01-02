#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Assinatura de seleção do Revenante (v3): ATIVAÇÃO SOMBRIA E FUTURISTA —
sem ruído de banda/"vento" e sem cliques (ataques >= 20 ms em todas as camadas).

Identidade do Revenante (soldado de armadura preta, viseira vermelha, arma
compacta de energia ciano):
  1) zumbido grave de energia que sobe uma oitava (A1 55 Hz -> A2 110 Hz),
     com leque harmônico e leve batimento estéreo — a armadura "acordando";
  2) núcleo de plasma em FM suave subindo A2 110 -> A3 220 Hz (com voz
     desafinada L/R) e um brilho tonal E4 -> E5 bem discreto;
  3) engate metálico da arma em DOIS toques macios (parciais inarmônicos
     amortecidos, ataque 24 ms e 20 ms — "tonc" abafado, sem estalo);
  4) tom de viseira/sistema: terca menor descendente F5 -> D5 (FM frio com
     corpo uma oitava abaixo e halo), fechando em D menor (A-E + F-D).

Uso (a partir de bomberman/):
    py sons/fontes/novos/gerar_sel_personagem_revenante.py
    py sons/fontes/novos/gerar_sel_personagem_revenante.py --previews docs/revenante/som

Saída: public/assets/audio/sel_personagem_revenante.ogg (OGG Vorbis 44,1 kHz
estéreo, pico -6,0 dBFS calibrado no arquivo decodificado).
Determinístico (sem números aleatórios; nenhuma camada usa ruído). Requer numpy e
soundfile (Pillow só para --previews).
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from revenante_audio_util import (
    SR, add_pan, fall, fft_filter, harmonic_stack, phase_of, plot_preview,
    ramp, smoothstep, write_ogg_calibrated,
)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAME = "sel_personagem_revenante.ogg"
OUT_OGG = ROOT / "public" / "assets" / "audio" / NAME
DUR = 0.66
TARGET_DB = -6.0
OGG_COMPRESSION = 0.15


def soft_metal(freqs, amps, taus, bend=0.018, bend_tau=0.045, attack=0.022, dur=0.30, sr=SR):
    """Engate metálico MACIO: parciais inarmônicos amortecidos com ataque
    raised-cosine (>= 20 ms) e leve queda de afinação — sem transiente seco."""
    n = int(round(dur * sr))
    tt = np.arange(n) / sr
    y = np.zeros(n)
    for fq, amp, tau in zip(freqs, amps, taus):
        f = fq * (1.0 + bend * np.exp(-tt / bend_tau))
        ph = phase_of(f, sr)
        y += amp * np.sin(ph + 0.31 * fq / 100.0) * np.exp(-np.maximum(tt - attack * 0.6, 0.0) / tau)
    y *= ramp(tt, attack)
    y *= np.cos(0.5 * np.pi * np.clip((tt - (dur - 0.09)) / 0.09, 0.0, 1.0)) ** 2
    return y


def visor_note(fq, dur, attack, tau, fm_index, sr=SR):
    """Nota fria de viseira/sistema: seno em FM (razão 2:1) com corpo uma
    oitava abaixo e halo uma oitava acima; ataque suave e cauda amortecida."""
    n = int(round(dur * sr))
    tt = np.arange(n) / sr
    m_env = fm_index * (0.35 + 0.65 * np.exp(-tt / 0.075))
    ph = 2.0 * np.pi * fq * tt
    sig = np.sin(ph + m_env * np.sin(2.0 * ph + 0.3))
    sig += 0.30 * np.sin(0.5 * ph + 0.2) * np.exp(-tt / 0.16)      # corpo uma oitava abaixo
    sig += 0.10 * np.sin(2.0 * ph + 0.8) * np.exp(-tt / 0.055)      # halo uma oitava acima
    env = ramp(tt, attack) * np.exp(-np.maximum(tt - attack, 0.0) / tau)
    env *= np.cos(0.5 * np.pi * np.clip((tt - (dur - 0.07)) / 0.07, 0.0, 1.0)) ** 2
    return sig * env


def build_sel_revenante():
    n = int(round(DUR * SR))
    t = np.arange(n) / SR
    out = np.zeros((n, 2), dtype=np.float64)

    # ------------------------------------------------------------------
    # 1) Zumbido sombrio de energia: A1 55 Hz -> A2 110 Hz (sobe até 0,36 s
    #    e assenta em ~104 Hz). Leque harmônico com lowpass 780 Hz; L e R
    #    levemente desafinados (batimento lento = largura sem cancelar).
    # ------------------------------------------------------------------
    u = smoothstep(np.clip((t - 0.05) / 0.31, 0.0, 1.0))
    f_hum = 55.0 * (110.0 / 55.0) ** u
    f_hum *= 1.0 - 0.055 * smoothstep(np.clip((t - 0.36) / 0.24, 0.0, 1.0))  # relaxa p/ ~104 Hz
    hum_weights = [1.0, 0.50, 0.30, 0.17, 0.09, 0.05, 0.03]
    hum_phases = [0.0, 0.4, 0.9, 0.3, 1.2, 0.7, 1.5]
    e_hum = ramp(t, 0.060)
    e_hum *= 0.60 + 0.40 * smoothstep(np.clip((t - 0.03) / 0.33, 0.0, 1.0))
    e_hum *= 1.0 + 0.055 * np.sin(2.0 * np.pi * 16.0 * t) * np.exp(-np.maximum(t - 0.05, 0.0) / 0.30)
    e_hum *= fall(t, 0.44, 0.22)
    for ch, det in ((0, 0.9966), (1, 1.0034)):
        h = harmonic_stack(f_hum * det, hum_weights, phases=hum_phases)
        h += 0.14 * np.sin(phase_of(f_hum * det * 0.5) + 0.2)  # sub discreto (A0->A1)
        h = fft_filter(h, lowpass=780.0, highpass=34.0, order=2)
        out[:, ch] += 0.46 * h / np.max(np.abs(h)) * e_hum

    # ------------------------------------------------------------------
    # 2) Núcleo de plasma: FM suave subindo A2 110 -> A3 220 Hz, duas vozes
    #    desafinadas (L/R) para largura; ataque 45 ms; some até 0,58 s.
    # ------------------------------------------------------------------
    u_core = smoothstep(np.clip((t - 0.045) / 0.30, 0.0, 1.0))
    f_core = 110.0 * (220.0 / 110.0) ** u_core
    f_core *= 1.0 - 0.03 * smoothstep(np.clip((t - 0.36) / 0.26, 0.0, 1.0))
    e_core = ramp(t, 0.045) * (0.34 + 0.66 * smoothstep(np.clip((t - 0.045) / 0.27, 0.0, 1.0)))
    e_core *= fall(t, 0.365, 0.215)
    # duas vozes levemente desafinadas: a voz A pende para a esquerda, a voz B
    # para a direita (soma constante-potência, sem inversão de fase)
    for det, gl, gr in ((0.9952, 0.74, 0.26), (1.0048, 0.26, 0.74)):
        ph_c = phase_of(f_core * det)
        m_idx = 1.05 * np.exp(-np.maximum(t - 0.045, 0.0) / 0.17) + 0.30
        core = np.sin(ph_c + m_idx * np.sin(2.0 * ph_c + 0.35))
        core += 0.20 * np.sin(ph_c + 0.6)  # fundamental limpa por baixo do FM
        core = fft_filter(core, lowpass=3600.0, highpass=90.0, order=2)
        core = core / np.max(np.abs(core)) * e_core
        out[:, 0] += 0.30 * gl * core
        out[:, 1] += 0.30 * gr * core
    # brilho tonal discreto subindo E4 329,63 -> E5 659,25 Hz (sheen de carga)
    u_sh = smoothstep(np.clip((t - 0.06) / 0.30, 0.0, 1.0))
    f_sh = 329.63 * (659.25 / 329.63) ** u_sh
    f_sh *= 1.0 + 0.004 * np.sin(2.0 * np.pi * 5.6 * t)
    ph_s = phase_of(f_sh)
    sheen = (np.sin(ph_s) + 0.18 * np.sin(2.0 * ph_s + 0.4)) * ramp(t, 0.090)
    sheen *= 0.30 + 0.70 * smoothstep(np.clip((t - 0.06) / 0.30, 0.0, 1.0))
    sheen *= fall(t, 0.37, 0.17)
    sheen = sheen / np.max(np.abs(sheen))
    # L/R com pequeno atraso de fase (Haas ~6 ms) para abrir o brilho
    sheen_l = np.concatenate([sheen, np.zeros(n)])[:n]
    sheen_r = np.concatenate([np.zeros(int(0.006 * SR)), sheen])[:n]
    out[:, 0] += 0.125 * sheen_l
    out[:, 1] += 0.125 * sheen_r

    # ------------------------------------------------------------------
    # 3) Engate metálico da arma: dois toques macios (ataques 24 ms e 20 ms).
    # ------------------------------------------------------------------
    klunk1 = soft_metal(
        [196.00, 293.66, 466.16, 740.0, 1108.0],
        [0.55, 0.46, 0.32, 0.19, 0.09],
        [0.105, 0.085, 0.065, 0.048, 0.032],
        bend=0.018, bend_tau=0.045, attack=0.024, dur=0.32)
    klunk2 = soft_metal(
        [261.63, 392.00, 622.25, 987.77, 1480.0],
        [0.46, 0.40, 0.28, 0.15, 0.07],
        [0.075, 0.060, 0.050, 0.036, 0.024],
        bend=0.022, bend_tau=0.040, attack=0.020, dur=0.26)
    add_pan(out, klunk1 / np.max(np.abs(klunk1)), 0.245, 0.38, -0.20)
    add_pan(out, klunk2 / np.max(np.abs(klunk2)), 0.330, 0.34, 0.16)

    # ------------------------------------------------------------------
    # 4) Tom de viseira/sistema: F5 (698,46) -> D5 (587,33) — terça menor
    #    descendente fria, com corpo e halo; pings em D6/A6 bem discretos.
    # ------------------------------------------------------------------
    n1 = visor_note(698.46, 0.28, 0.032, 0.105, 0.55)
    n2 = visor_note(587.33, 0.215, 0.030, 0.120, 0.48)
    add_pan(out, n1 / np.max(np.abs(n1)), 0.380, 0.44, -0.22)
    add_pan(out, n2 / np.max(np.abs(n2)), 0.448, 0.47, 0.20)
    # halo cintilante (senoides puras, ataque longo) — sem ruído
    for start, fq, gain, tau, pan, att in (
        (0.415, 1760.00, 0.055, 0.090, 0.28, 0.050),
        (0.478, 2349.32, 0.046, 0.075, -0.26, 0.055),
        (0.530, 1174.66, 0.040, 0.090, 0.10, 0.060),
    ):
        nn = int(0.22 * SR)
        tt = np.arange(nn) / SR
        sig = (np.sin(2.0 * np.pi * fq * tt) + 0.10 * np.sin(2.0 * np.pi * 2.0 * fq * tt)) * ramp(tt, att)
        sig *= np.exp(-np.maximum(tt - att, 0.0) / tau)
        sig *= np.cos(0.5 * np.pi * np.clip((tt - 0.15) / 0.07, 0.0, 1.0)) ** 2
        add_pan(out, sig, start, gain, pan)

    # Fades globais (começo e fim em zero, sem cortes) + saturação mínima.
    fi = int(0.010 * SR)
    out[:fi] *= (np.linspace(0.0, 1.0, fi) ** 2)[:, None]
    fo = int(0.090 * SR)
    out[-fo:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fo)))[:, None]
    m = float(np.max(np.abs(out)))
    out = np.tanh(out / m * 1.06) / 1.06
    return out


TITULO = "Revenante — assinatura de seleção"
SUBTITULO = ("zumbido de energia 55→110 Hz + núcleo de plasma FM 110→220 Hz + brilho E4→E5 + "
             "engate metálico macio (0,245 s e 0,330 s) + viseira F5→D5 (FM) — sem ruído, ataques ≥ 20 ms")
MARCAS = [(0.05, "energia sobe 55→110 Hz"), (0.245, "engate 1"), (0.330, "engate 2"), (0.395, "viseira F5→D5")]


def main():
    ap = argparse.ArgumentParser(description="Gera a assinatura de seleção do Revenante (BombArena).")
    ap.add_argument("--previews", metavar="DIR", default=None,
                    help="grava PNG de forma de onda + espectrograma e atualiza metricas.json em DIR")
    args = ap.parse_args()
    out = build_sel_revenante()
    z, m = write_ogg_calibrated(OUT_OGG, out, TARGET_DB, compression=OGG_COMPRESSION, label=OUT_OGG.name)
    m["arquivo"] = NAME
    m["relativo"] = "public/assets/audio/" + NAME
    m["gerador"] = "sons/fontes/novos/gerar_sel_personagem_revenante.py"
    m["receita"] = SUBTITULO
    b = m["bands_pct"]
    print("     bandas: " + "  ".join(f"{k} {b[k]:.1f}%" for k in ("sub", "bass", "lowmid", "mid", "highmid", "air"))
          + f"  |  {m['size_bytes']} B  {m['kbps']} kbps  |  início {m['abs_first']:.1e}  fim {m['abs_last']:.1e}")
    if args.previews:
        prev_dir = Path(args.previews)
        prev_dir.mkdir(parents=True, exist_ok=True)
        png = prev_dir / "sel_personagem_revenante.png"
        plot_preview(png, z, SR, TITULO, SUBTITULO + f"  ·  {NAME}  ·  pico alvo {TARGET_DB:.1f} dBFS, estéreo",
                     metrics=m, marks=MARCAS, footer_extra=f"{m['size_bytes']} B ({m['kbps']} kbps)")
        print(f"     preview: {png}")
        jp = prev_dir / "metricas.json"
        antigo = {}
        if jp.exists():
            try:
                antigo = json.loads(jp.read_text(encoding="utf-8"))
            except Exception:
                antigo = {}
        antigo["sel_personagem_revenante"] = m
        jp.write_text(json.dumps(antigo, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
