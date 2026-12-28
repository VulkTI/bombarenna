#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sintetiza o leito de ventania da Rajada de Vento (Campos Gramados).

Saida:
    public/assets/audio/rajada_vento.ogg   OGG Vorbis 44,1 kHz mono, loop exato de 5,0 s

Uso (a partir da raiz do projeto):
    py sons/fontes/gerar_rajada_vento.py          # regenera o OGG
    py sons/fontes/gerar_rajada_vento.py --wav    # + WAV normalizado em tmp_sfx/ para inspecao

Requisitos: Python 3 com numpy e soundfile (os mesmos de sons/fontes/gerar_sons.py).
O OGG e gravado direto pelo soundfile (libsndfile/Vorbis), sem depender do mc_sound.py
(mesmo esquema de scripts/gen-sons-raio.py). O audio e deterministico (seed fixa): cada
execucao gera exatamente o mesmo PCM decodificado (so o numero de serie do container Ogg
muda, por isso o hash do arquivo pode variar).

Como o loop e perfeito (sem clique na emenda)
---------------------------------------------
O sinal tem exatamente N = 5,0 s * 44 100 = 220 500 amostras e e construido inteiramente
no "circulo" do loop:
  * cada camada de ruido e ruido branco moldado no dominio da FFT (resposta em frequencia
    aplicada aos bins de rfft/irfft) -> filtragem circular: o fim de cada camada ja e
    continuo com o seu inicio;
  * os LFOs (flutter, vibrato, deriva de afinacao) usam numeros INTEIROS de ciclos por
    volta (frequencia = k / 5,0 s), entao fecham exatamente na emenda;
  * os envelopes de rajada sao gaussianas periodicas (distancia circular), suaves tambem
    na volta;
  * nao ha fade de entrada/saida: o arquivo comeca e termina em pleno vento (o cliente
    faz o fade de entrada/saida pelo ganho, seguindo o envelope da rajada).

Sintese (camadas normalizadas em RMS antes dos pesos)
-----------------------------------------------------
  1. corpo_grave   55-230 Hz, ruido marrom com leve ressonancia em ~95 Hz: peso do vento.
  2. corpo_medio   150-700 Hz, ruido medio-escuro: grosso do sopro.
  3. corpo_brilho  450-1500 Hz que sobe mais forte que o corpo nos picos (o timbre clareia
                   no auge da rajada e escurece nas valas).
  4. sopro         900-4200 Hz, inclinado (~f^-0.85): chiado do capim/folhagem, com flutter
                   rapido (1,4 / 2,2 Hz) e "crepitar" de folhas (3,8 / 6,2 Hz).
  5. assobio_grave "huuu" (C5 ~523,2 Hz, quase senoidal com FM lento + AM soprado): ressoa
                   no rastro da rajada principal e da secundaria.
  6. assobio_agudo "fiuuu" (C6 ~1046,4 Hz, FM +-6,5%, estreito): so aparece nos picos das
                   rajadas. Os dois assobios ficam na escala de Do maior da trilha do mapa.
  7. ar            3,2-7,0 kHz bem discreto: aerodinamica, sem estridencia.

Envelope de rajada: 5,0 s com dois sopros desiguais (principal em ~1,05 s, secundario em
~3,35 s, piso ~0,20) + uma deriva lenta (1 ciclo por volta). Pico alvo -1,0 dBFS medido
depois de decodificar o OGG (se o Vorbis passar do alvo, o ganho e corrigido e o arquivo
e recodificado). Equalizacao final: nenhum filtro extra; o balanco vem dos pesos.
"""
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
LOOP_SECONDS = 5.0
N = int(round(SR * LOOP_SECONDS))        # 220 500 amostras
SEED = 0x9A7DA
PEAK_DB = -1.0
OGG_QUALITY = 0.5                        # compression_level do libsndfile (como os OGGs do projeto)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT_OGG = ROOT / "public" / "assets" / "audio" / "rajada_vento.ogg"
TMP = ROOT / "tmp_sfx"

FREQS = np.fft.rfftfreq(N, 1.0 / SR)
T = np.arange(N) / SR


def db(x):
    return 10.0 ** (x / 20.0)


def to_db(x):
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


def circular_noise(rng, shape_fn):
    """Ruido gaussiano de comprimento N moldado por shape_fn(f) no dominio da FFT
    (filtragem circular: periodico, sem transitorio na emenda). RMS 1, media 0."""
    w = rng.standard_normal(N)
    X = np.fft.rfft(w - w.mean())
    X *= shape_fn(np.maximum(FREQS, 1e-3))
    X[0] = 0.0
    y = np.fft.irfft(X, N)
    y -= y.mean()
    return y / (np.std(y) + 1e-12)


def bandpass(lo, hi, order=2, tilt=0.0, f_tilt=300.0):
    """|H(f)| de passa-banda (lo, hi) com inclinacao espectral f^-tilt
    (tilt=0 branco, 0.5 rosa, 1.0 marrom)."""
    def shape(f):
        hp = (f / lo) ** order / np.sqrt(1.0 + (f / lo) ** (2 * order))
        lp = 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order))
        return hp * lp * (f / f_tilt) ** (-tilt)
    return shape


def lowpass_noise(rng, fc, order=2):
    """Ruido lento periodico (corte fc em Hz), RMS 1 - usado no AM "soprado" e no vibrato."""
    w = rng.standard_normal(N)
    X = np.fft.rfft(w - w.mean())
    X *= 1.0 / np.sqrt(1.0 + (FREQS / fc) ** (2 * order))
    X[0] = 0.0
    y = np.fft.irfft(X, N)
    return y / (np.std(y) + 1e-12)


def lfo(cycles, phase=0.0):
    """Senoide periodica com numero INTEIRO de ciclos por volta (f = cycles / 5,0 s)."""
    return np.sin(2.0 * np.pi * (cycles * T / LOOP_SECONDS + phase))


def gust_bumps(bumps, floor=0.0):
    """Envelope de rajada periodico: soma de gaussianas (centro_s, sigma_s, amplitude)
    com distancia circular + piso; normalizado para maximo 1."""
    y = np.full(N, floor, dtype=np.float64)
    for (center, sigma, amp) in bumps:
        d = (T - center + LOOP_SECONDS / 2.0) % LOOP_SECONDS - LOOP_SECONDS / 2.0
        y += amp * np.exp(-0.5 * (d / sigma) ** 2)
    return y / y.max()


def tonal_whistle(rng, f0, fm, breath_hz, harm=0.12):
    """Voz de assobio ressoante: portadora quase senoidal com FM lento periodico
    (f0 em Hz; fm = [(ciclos, profundidade_relativa, fase), ...]; exige f0 * 5 s inteiro),
    2o harmonico discreto e AM "soprado" (ruido passa-baixa breath_hz)."""
    assert abs(f0 * LOOP_SECONDS - round(f0 * LOOP_SECONDS)) < 1e-9, "f0 precisa fechar em ciclo inteiro"
    ph = 2.0 * np.pi * f0 * T
    for k, depth, phase in fm:
        # integral de f0 * (1 + depth * sen(2*pi*(k t/L + fase))) -> fase fechada na volta
        ph -= f0 * LOOP_SECONDS * (depth / k) * np.cos(2.0 * np.pi * (k * T / LOOP_SECONDS + phase))
    carrier = np.cos(ph) + harm * np.cos(2.0 * ph)
    breath = np.tanh(0.9 * lowpass_noise(rng, breath_hz, 2)) / np.tanh(0.9)
    return carrier * (0.60 + 0.40 * breath)


def sintetizar():
    """Retorna (mix, camadas, envelopes) - mix em float64, sem normalizacao de pico."""
    rng = np.random.default_rng(SEED)

    # --- envelopes de rajada (fecham na volta: gaussianas circulares + LFOs inteiros) ---
    env = gust_bumps([(1.05, 0.58, 1.00), (3.35, 0.72, 0.68)], floor=0.20)
    drift = 0.86 + 0.14 * lfo(1, 0.12)                                   # 0,2 Hz
    flutter = 0.80 + 0.12 * lfo(7, 0.05) + 0.08 * lfo(11, 0.37)          # 1,4 Hz e 2,2 Hz
    rustle = 0.72 + 0.16 * lfo(19, 0.21) + 0.12 * lfo(31, 0.63)          # 3,8 Hz e 6,2 Hz

    layers = {}

    # 1) corpo grave: ruido marrom 55-230 Hz com leve ressonancia em ~95 Hz
    low_shape = bandpass(55.0, 230.0, 2, tilt=0.7)
    low = circular_noise(rng, lambda f: low_shape(f) * (1.0 + 0.8 * np.exp(-0.5 * (np.log2(f / 95.0) / 0.35) ** 2)))
    layers["corpo_grave"] = (low * (0.30 + 0.70 * env ** 1.15) * drift, 0.48)

    # 2) corpo medio: ruido 150-700 Hz (grosso do sopro)
    mid = circular_noise(rng, bandpass(150.0, 700.0, 2, tilt=0.6))
    layers["corpo_medio"] = (mid * (0.20 + 0.80 * env ** 1.05) * (0.86 + 0.14 * lfo(3, 0.2)), 0.74)

    # 3) brilho do sopro: 450-1500 Hz que sobe mais que o corpo nos picos da rajada
    #    (o timbre clareia no auge e escurece nas valas, como vento de verdade)
    bright = circular_noise(rng, bandpass(450.0, 1500.0, 2, tilt=0.85))
    env_br = gust_bumps([(1.12, 0.52, 1.00), (3.42, 0.64, 0.64)], floor=0.06)
    layers["corpo_brilho"] = (bright * (0.06 + 0.94 * env_br ** 1.55) * (0.88 + 0.12 * lfo(2, 0.63)), 0.46)

    # 4) sopro/folhagem: ruido 900-4200 Hz inclinado, com flutter e crepitar rapidos
    hush = circular_noise(rng, bandpass(900.0, 4200.0, 2, tilt=0.85))
    env_hush = gust_bumps([(1.22, 0.52, 1.00), (3.50, 0.66, 0.62)], floor=0.10)
    layers["sopro"] = (hush * (0.10 + 0.90 * env_hush ** 1.35) * flutter * rustle, 0.50)

    # 5) assobio grave "huuu" (C5 ~523,2 Hz, afinado com a trilha de Campos Gramados):
    #    ressoa no rastro dos sopros (principal e secundario)
    env_lo = gust_bumps([(1.38, 0.44, 1.00), (3.58, 0.46, 0.55)], floor=0.03)
    whistle_lo = tonal_whistle(
        rng, 523.2,
        fm=[(1, 0.050, 0.17), (3, 0.020, 0.41)],
        breath_hz=16.0, harm=0.14,
    )
    layers["assobio_grave"] = (whistle_lo * env_lo ** 1.25, 0.30)

    # 6) assobio agudo "fiuuu" (C6 ~1046,4 Hz): estreito, so nos picos das rajadas
    env_hi = gust_bumps([(1.62, 0.36, 1.00), (3.76, 0.30, 0.34)], floor=0.0)
    whistle_hi = tonal_whistle(
        rng, 1046.4,
        fm=[(2, 0.065, 0.58), (5, 0.022, 0.09)],
        breath_hz=22.0, harm=0.08,
    )
    layers["assobio_agudo"] = (whistle_hi * env_hi ** 1.2, 0.155)

    # 7) ar/chiado: 3,2-7,0 kHz bem discreto (aerodinamica, sem estridencia)
    air = circular_noise(rng, bandpass(3200.0, 7000.0, 2, tilt=1.0))
    env_air = gust_bumps([(1.00, 0.55, 1.00), (3.28, 0.66, 0.66)], floor=0.10)
    layers["ar"] = (air * (0.08 + 0.92 * env_air ** 1.6) * (0.78 + 0.22 * rustle), 0.11)

    mix = np.zeros(N, dtype=np.float64)
    for x, w in layers.values():
        mix += w * x
    return mix, layers


def rodar_dft_bandas(x, edges):
    X = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    tot = float(np.sum(X[(f >= 20.0)]) + 1e-20)
    return [(f"{lo:g}-{hi:g} Hz", 100.0 * float(np.sum(X[(f >= lo) & (f < hi)])) / tot)
            for lo, hi in edges]


BANDAS = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 6000), (6000, 22050)]


def gerar_rajada_vento(wav=False):
    """Sintetiza, normaliza para PEAK_DB e grava public/assets/audio/rajada_vento.ogg.
    Retorna o caminho do OGG. Imprime o relatorio de niveis/loop."""
    mix, layers = sintetizar()
    x = mix - float(np.mean(mix))
    x /= np.max(np.abs(x)) + 1e-12
    y = x * db(PEAK_DB - 0.15)
    OUT_OGG.parent.mkdir(parents=True, exist_ok=True)
    # O Vorbis pode alterar o pico decodificado: codifica, mede e corrige o ganho se preciso.
    for _ in range(6):
        sf.write(str(OUT_OGG), y, SR, format="OGG", subtype="VORBIS", compression_level=OGG_QUALITY)
        z, sr = sf.read(str(OUT_OGG), always_2d=False)
        assert sr == SR and z.ndim == 1 and len(z) == N, (sr, z.shape, len(z))
        pk = float(to_db(np.max(np.abs(z))))
        if pk <= PEAK_DB:
            break
        y *= db(PEAK_DB - pk) * 0.999
    if wav:
        TMP.mkdir(parents=True, exist_ok=True)
        sf.write(str(TMP / "rajada_vento.wav"), y.astype(np.float32), SR, subtype="FLOAT")

    rms = float(to_db(np.sqrt(np.mean(z * z))))
    d = np.abs(np.diff(z))
    seam = abs(float(z[0] - z[-1]))
    win = SR // 10
    rms_w = [float(to_db(np.sqrt(np.mean(z[i:i + win] ** 2)))) for i in range(0, N, win)]
    print(f"[OK] {OUT_OGG.relative_to(ROOT)}  {OUT_OGG.stat().st_size} B  "
          f"{len(z) / sr:.3f} s ({len(z)} amostras)  {sr} Hz mono")
    print(f"     pico {pk:.2f} dBFS  rms {rms:.2f} dBFS  crista {pk - rms:.1f} dB  dc {float(np.mean(z)):.5f}")
    print(f"     emenda do loop: passo {seam:.4f} (mediana {float(np.median(d)):.4f}, p99 {float(np.percentile(d, 99)):.4f}, max {float(d.max()):.4f})")
    print(f"     rms por 100 ms: min {min(rms_w):.1f} dBFS, max {max(rms_w):.1f} dBFS")
    print("     bandas: " + "  ".join(f"{k} {v:.1f}%" for k, v in rodar_dft_bandas(z, BANDAS)))
    for name, (lx, w) in layers.items():
        print(f"     camada {name:<13} peso {w:.3f}  rms {float(to_db(np.sqrt(np.mean(lx ** 2)))):6.1f} dB")
    return OUT_OGG


if __name__ == "__main__":
    gerar_rajada_vento(wav="--wav" in sys.argv)
