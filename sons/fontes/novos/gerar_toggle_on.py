#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — UI: TOGGLE LIGADO (sel_toggle_on).

Fonte procedural, determinística e reprodutível (numpy + soundfile).
Gera SOMENTE `sel_toggle_on.ogg` na pasta deste script:
  OGG Vorbis, 44,1 kHz, estéreo, 0,24 s, pico decodificado em −7,0 dBFS.

Comando (a partir desta pasta; o script grava sempre ao lado de si):
    py gerar_toggle_on.py

Receita sonora (tudo sintetizado do zero, sem samples):
  1. Clique macio de chave (0,000 s): corpo "tock" em senoides amortecidas
     (480 Hz + 820 Hz) e ruído estereofônico curto em banda 1,3–4,2 kHz,
     com ataque de 0,7 ms — tátil, sem estalo agressivo.
  2. Motivo ascendente de duas notas: D5 (587,33 Hz) → A5 (880,00 Hz),
     quinta justa, em 0,014 s e 0,094 s (intervalo de 80 ms). Timbre híbrido
     de pluck/sino suave: corpo fundamental, "hum" uma oitava abaixo, cópias
     levemente desafinadas e panoramizadas para largura, harmônicos 2–6
     decaindo rápido, parciais de sino discretos (2,756 e 5,404) e um
     "chiff" de baqueta em ruído filtrado. Mesmo envelope e mesmo ganho nas
     duas notas (espelho fiel: desligar = A5 → D5, mesmo clique e timbre).
  3. Sala curta: reverb sintético estéreo (IR de ruído 300–3600 Hz, cauda
     ~40 ms), a -19 dB, só para dar ar e largura sem lavar o gesto.
  4. Master: passa-altas 85 Hz + passa-baixas 6,4 kHz (12 dB/oitava,
     zero-fase), fade-in de 0,6 ms, fade-out de 45 ms e normalização iterada
     na codificação OGG até o pico DECODIFICADO ficar em −7,0 dBFS.
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import soundfile as sf

# ---------------------------------------------------------------------------
# Parâmetros globais
# ---------------------------------------------------------------------------
SR = 44100
DUR = 0.24                      # 10 584 amostras
N = int(round(SR * DUR))
SEED = 20270101                 # determinístico
TARGET_PEAK_DB = -7.0
OGG_QUALITY = 0.2               # padrão de alta qualidade da skill (libsndfile)
OUT_NAME = "sel_toggle_on.ogg"
HERE = Path(__file__).resolve().parent

# Gesto: clique da chave + motivo D5 -> A5
CLICK_T = 0.000
NOTE_TIMES = (0.014, 0.094)     # 80 ms entre as duas notas
NOTE_FREQS = (587.3295358348, 880.0)   # D5 -> A5 (quinta justa ascendente)
NOTE_TAU = 0.080                # mesmo decaimento para as duas notas
NOTE_GAIN = 1.0                 # mesmo peso para as duas notas
FADE_IN = 0.0006
FADE_OUT = 0.045


def hz(midi: float) -> float:
    """Frequência (Hz, A4 = 440) de uma nota MIDI."""
    return 440.0 * 2.0 ** ((midi - 69.0) / 12.0)


# ---------------------------------------------------------------------------
# Utilidades DSP
# ---------------------------------------------------------------------------
def pan_gains(pan: float) -> tuple[float, float]:
    """Pan de potência constante (-1 esq. .. +1 dir.); centro = 0,707 por canal."""
    pan = float(np.clip(pan, -1.0, 1.0))
    a = (pan + 1.0) * (math.pi / 4.0)
    return math.cos(a), math.sin(a)


def add_mono_panned(dst: np.ndarray, sig: np.ndarray, start_s: float, pan: float) -> None:
    """Soma um sinal mono em dst (n,2) com pan de potência constante."""
    i0 = int(round(start_s * SR))
    if i0 >= len(dst):
        return
    n = min(len(sig), len(dst) - i0)
    if n <= 0:
        return
    gl, gr = pan_gains(pan)
    dst[i0:i0 + n, 0] += sig[:n] * gl
    dst[i0:i0 + n, 1] += sig[:n] * gr


def add_stereo(dst: np.ndarray, src: np.ndarray, start_s: float) -> None:
    """Soma um bloco estéreo (n,2) em dst a partir de start_s."""
    i0 = int(round(start_s * SR))
    if i0 >= len(dst):
        return
    n = min(len(src), len(dst) - i0)
    if n > 0:
        dst[i0:i0 + n] += src[:n]


def bell_env(t: np.ndarray, attack: float, tau: float) -> np.ndarray:
    """Ataque em cosseno elevado (começa em 0) + decaimento exponencial."""
    a = np.clip(t / max(attack, 1e-6), 0.0, 1.0)
    atk = 0.5 - 0.5 * np.cos(np.pi * a)
    return atk * np.exp(-np.maximum(t, 0.0) / tau)


def bp_mag(f: np.ndarray, lo: float, hi: float, order: float = 2.0) -> np.ndarray:
    """Magnitude de passa-banda Butterworth-like (zero-fase) para modelar ruído."""
    ff = np.maximum(f, 1e-6)
    hp = (ff / lo) ** order / np.sqrt(1.0 + (ff / lo) ** (2.0 * order))
    lp = 1.0 / np.sqrt(1.0 + (ff / hi) ** (2.0 * order))
    return hp * lp


def shaped_noise(n: int, rng: np.random.Generator, mag_fn) -> np.ndarray:
    """Ruído branco moldado no domínio da frequência, com RMS unitário."""
    white = rng.standard_normal(n)
    spec = np.fft.rfft(white)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    y = np.fft.irfft(spec * mag_fn(f), n)
    return y / math.sqrt(float(np.mean(y * y)) + 1e-20)


def fft_convolve(x: np.ndarray, ir: np.ndarray) -> np.ndarray:
    """Convolução linear via FFT, truncada no comprimento de x."""
    n_out = len(x) + len(ir) - 1
    nfft = 1 << (n_out - 1).bit_length()
    y = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)
    return y[:len(x)]


def rms_db(x: np.ndarray) -> float:
    return 20.0 * math.log10(math.sqrt(float(np.mean(x * x))) + 1e-20)


# ---------------------------------------------------------------------------
# 1. Clique macio de chave
# ---------------------------------------------------------------------------
def make_click() -> np.ndarray:
    """Clique de interruptor: tock curto e encorpado + ruído tátil em banda média."""
    n = N
    t = np.arange(n) / SR
    rng = np.random.default_rng(SEED + 1)

    # Corpo ressonante (senoides amortecidas): 480 Hz dá o "tock" de plástico,
    # 820 Hz o encaixe da chave. Ataques de 0,7/0,6 ms mantêm tudo macio.
    body = (
        0.500 * bell_env(t, 0.0007, 0.0130) * np.sin(2.0 * math.pi * 480.0 * t)
        + 0.165 * bell_env(t, 0.0006, 0.0075) * np.sin(2.0 * math.pi * 820.0 * t + 0.40)
        + 0.050 * bell_env(t, 0.0004, 0.0030) * np.sin(2.0 * math.pi * 2050.0 * t + 0.20)
    )

    # Ruído tátil curto (1,3–4,2 kHz): comum + laterais independentes.
    n_env = bell_env(t, 0.0007, 0.0042)
    mag = lambda f: bp_mag(f, 1300.0, 4200.0, 2.0)
    common = shaped_noise(n, rng, mag)
    left = shaped_noise(n, rng, mag)
    right = shaped_noise(n, rng, mag)
    nz_l = n_env * (0.72 * common + 0.69 * left)
    nz_r = n_env * (0.72 * common + 0.69 * right)
    nz_peak = max(float(np.max(np.abs(nz_l))), float(np.max(np.abs(nz_r))))
    nz_l /= nz_peak + 1e-20
    nz_r /= nz_peak + 1e-20

    out = np.zeros((n, 2))
    gl, gr = pan_gains(0.0)
    out[:, 0] = 0.707 * gl * body + 0.250 * nz_l
    out[:, 1] = 0.707 * gr * body + 0.250 * nz_r
    return out


# ---------------------------------------------------------------------------
# 2. Pluck/sino suave (D5 e A5)
# ---------------------------------------------------------------------------
def add_soft_pluck_bell(dst: np.ndarray, start_s: float, freq: float,
                        gain: float, tau: float, seed: int) -> None:
    """Nota de pluck/sino macio: corpo, cópias desafinadas, parciais e chiff."""
    i0 = int(round(start_s * SR))
    n = N - i0
    t = np.arange(n) / SR
    buf = np.zeros((n, 2))
    rng = np.random.default_rng(seed)

    # (razão, amplitude, ataque s, mult. do tau, pan, fase)
    partials = [
        # Corpo: hum uma oitava abaixo + fundamental central
        (0.500, 0.070, 0.0140, 1.12, 0.00, 0.10),
        (1.000, 1.000, 0.0032, 1.00, 0.00, 0.00),
        # Cópias levemente desafinadas em lados opostos: largura estéreo suave
        (2.0 ** (-1.7 / 1200.0), 0.105, 0.0044, 0.94, -0.34, +0.35),
        (2.0 ** (+1.7 / 1200.0), 0.105, 0.0044, 0.92, +0.34, -0.30),
        # Harmônicos de pluck, decaindo mais rápido que o fundamental
        (2.000, 0.210, 0.0030, 0.56, +0.10, 0.20),
        (3.000, 0.064, 0.0026, 0.37, -0.12, 0.40),
        (4.000, 0.024, 0.0022, 0.26, +0.14, -0.10),
        (5.000, 0.009, 0.0020, 0.19, -0.16, 0.30),
        (6.000, 0.003, 0.0018, 0.14, 0.00, 0.00),
        # Parciais de sino (inarmônicos), bem discretos, também abaixo de 5 kHz
        (2.756, 0.046, 0.0028, 0.34, +0.22, 0.12),
        (5.404, 0.008, 0.0020, 0.17, -0.24, 0.20),
    ]
    for ratio, amp, att, tau_mult, pan, phase in partials:
        f = freq * ratio
        if f > 5600.0:
            continue
        sig = gain * amp * bell_env(t, att, tau * tau_mult) * np.sin(
            2.0 * math.pi * f * t + phase
        )
        add_mono_panned(buf, sig, 0.0, pan)

    # "Chiff" de baqueta/pluck: ruído curto em banda média, quase imperceptível,
    # abre o ataque sem criar agudo brilhante.
    chiff_env = bell_env(t, 0.0025, 0.0065)
    mag = lambda f: bp_mag(f, 1400.0, 4100.0, 2.0)
    nl = chiff_env * shaped_noise(n, rng, mag)
    nr = chiff_env * shaped_noise(n, rng, mag)
    cp = max(float(np.max(np.abs(nl))), float(np.max(np.abs(nr))))
    nl /= cp + 1e-20
    nr /= cp + 1e-20
    buf[:, 0] += gain * 0.030 * nl
    buf[:, 1] += gain * 0.030 * nr

    add_stereo(dst, buf, start_s)


# ---------------------------------------------------------------------------
# 3. Sala curta (reverb estéreo discreto)
# ---------------------------------------------------------------------------
def make_room_ir(seed: int, seconds: float = 0.110, pre_ms: float = 6.0,
                 decay: float = 0.040) -> np.ndarray:
    """IR estéreo curto: ruído 300–3600 Hz com decaimento exponencial."""
    rng = np.random.default_rng(seed)
    pre = int(round(pre_ms * SR / 1000.0))
    total = int(round(seconds * SR))
    n = total - pre
    t = np.arange(n) / SR
    env = np.exp(-t / decay) * (1.0 - np.exp(-t / 0.003))
    ir = np.zeros((total, 2))
    for c in range(2):
        mag = lambda f: bp_mag(f, 300.0, 3600.0, 2.0)
        nz = shaped_noise(n, rng, mag)
        h = nz * env
        h /= math.sqrt(float(np.sum(h * h)) + 1e-20)   # energia unitária
        ir[pre:, c] = h
    return ir


def add_room(x: np.ndarray, ir: np.ndarray, wet: float) -> np.ndarray:
    out = np.empty_like(x)
    for c in range(2):
        out[:, c] = fft_convolve(x[:, c], ir[:, c])
    return wet * out


# ---------------------------------------------------------------------------
# Mixagem, master e codificação
# ---------------------------------------------------------------------------
def build_mix() -> tuple[np.ndarray, dict[str, tuple[float, float]]]:
    """Retorna o mix estéreo pré-master (escala arbitrária) e métricas das camadas."""
    stems: dict[str, tuple[float, float]] = {}

    click = make_click()
    stems["clique_chave"] = (float(np.max(np.abs(click))), rms_db(click))

    notes = np.zeros((N, 2))
    for k, (start, freq) in enumerate(zip(NOTE_TIMES, NOTE_FREQS)):
        add_soft_pluck_bell(notes, start, freq, NOTE_GAIN, NOTE_TAU, SEED + 10 + k)
    stems["motivo_D5_A5"] = (float(np.max(np.abs(notes))), rms_db(notes))

    # Sinais secos: clique + notas. A sala recebe notas e um pouco do clique.
    dry = click + notes
    ir = make_room_ir(SEED + 30)
    room = add_room(notes + 0.55 * click, ir, wet=0.115)
    stems["sala_curta"] = (float(np.max(np.abs(room))), rms_db(room))

    mix = dry + room
    return mix, stems


def master(mix: np.ndarray) -> np.ndarray:
    """EQ suave (HP 85 Hz, LP 6,4 kHz), fades de cosseno e pico em −7,0 dBFS."""
    # Filtros zero-fase com padding para não haver circularidade nas bordas.
    pad = 2048
    xp = np.pad(mix, ((pad, pad), (0, 0)))
    n = len(xp)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    ff = np.maximum(f, 1e-6)
    hp = (ff / 85.0) ** 2 / np.sqrt(1.0 + (ff / 85.0) ** 4)
    lp = 1.0 / np.sqrt(1.0 + (ff / 6400.0) ** 4)
    H = hp * lp
    y = np.empty_like(xp)
    for c in range(2):
        y[:, c] = np.fft.irfft(np.fft.rfft(xp[:, c]) * H, n)
    x = y[pad:pad + len(mix)]

    x -= np.mean(x, axis=0, keepdims=True)

    t = np.arange(N) / SR
    gi = 0.5 - 0.5 * np.cos(np.pi * np.clip(t / FADE_IN, 0.0, 1.0))
    go = 0.5 - 0.5 * np.cos(np.pi * np.clip((DUR - t) / FADE_OUT, 0.0, 1.0))
    x *= (gi * go)[:, None]
    x[0, :] = 0.0
    x[-1, :] = 0.0

    peak = float(np.max(np.abs(x)))
    return x * (10.0 ** (TARGET_PEAK_DB / 20.0) / peak)


def write_ogg(path: Path, data: np.ndarray) -> None:
    """Grava OGG Vorbis 44,1 kHz estéreo em blocos (evita stack overflow no Windows)."""
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2,
                      format="OGG", subtype="VORBIS",
                      compression_level=OGG_QUALITY) as fh:
        for i in range(0, len(data), 8192):
            fh.write(data[i:i + 8192])


def encode_to_target(mastered: np.ndarray, path: Path) -> tuple[float, np.ndarray]:
    """Itera a codificação OGG até o pico decodificado ficar em −7,0 dBFS."""
    target = 10.0 ** (TARGET_PEAK_DB / 20.0)
    gain = 1.0
    decoded = None
    for _attempt in range(20):
        write_ogg(path, mastered * gain)
        decoded, sr = sf.read(str(path), dtype="float64", always_2d=True)
        assert sr == SR and decoded.shape[1] == 2
        peak = float(np.max(np.abs(decoded)))
        diff_db = 20.0 * math.log10(peak / target)
        if abs(diff_db) < 0.001:
            break
        gain *= target / peak
    return gain, decoded


def band_shares(x: np.ndarray) -> dict[str, float]:
    """% de energia por faixa (diagnóstico espectral)."""
    mono = np.mean(x, axis=1)
    spec = np.abs(np.fft.rfft(mono)) ** 2
    f = np.fft.rfftfreq(len(mono), 1.0 / SR)
    total = float(np.sum(spec)) + 1e-30
    edges = [
        ("sub<60", 0, 60), ("bass60-250", 60, 250), ("lowmid250-500", 250, 500),
        ("mid500-2k", 500, 2000), ("highmid2k-6k", 2000, 6000),
        ("air6k-7k", 6000, 7000), ("air>7k", 7000, 22050),
    ]
    return {
        name: 100.0 * float(np.sum(spec[(f >= a) & (f < b)])) / total
        for name, a, b in edges
    }


def main() -> None:
    np.random.seed(SEED)
    out_path = HERE / OUT_NAME

    mix, stems = build_mix()
    mastered = master(mix)
    gain, decoded = encode_to_target(mastered, out_path)

    # -- Diagnóstico e verificações automáticas ----------------------------
    peak = float(np.max(np.abs(decoded)))
    peak_db = 20.0 * math.log10(peak + 1e-30)
    rms = rms_db(decoded)
    corr = float(np.corrcoef(decoded[:, 0], decoded[:, 1])[0, 1])
    head_5ms = rms_db(decoded[:int(0.005 * SR), :])
    tail_10ms = rms_db(decoded[-int(0.010 * SR):, :])
    tail_20ms = rms_db(decoded[-int(0.020 * SR):, :])
    bands = band_shares(decoded)
    peak_idx = int(np.argmax(np.max(np.abs(decoded), axis=1)))
    lr_rms = [rms_db(decoded[:, c]) for c in range(2)]
    lr_peak = [20.0 * math.log10(float(np.max(np.abs(decoded[:, c]))) + 1e-30) for c in range(2)]
    full_scale = int(np.sum(np.abs(decoded) >= 1.0))

    print("=== TOGGLE LIGADO — sel_toggle_on.ogg ===")
    print(f"Arquivo: {out_path}")
    print(f"Formato: OGG Vorbis, {SR} Hz, {decoded.shape[1]} canais, "
          f"{decoded.shape[0]} amostras = {decoded.shape[0] / SR:.4f} s")
    print(f"Ganho de codificação (iteração OGG): {gain:.6f} ({20 * math.log10(gain):+.3f} dB)")
    print(f"Pico decodificado: {peak_db:.3f} dBFS (índice {peak_idx}, t={peak_idx / SR * 1000:.1f} ms) "
          f"| RMS: {rms:.2f} dBFS | crista: {peak_db - rms:.2f} dB")
    print(f"RMS L/R: {lr_rms[0]:.2f}/{lr_rms[1]:.2f} dBFS | pico L/R: "
          f"{lr_peak[0]:.2f}/{lr_peak[1]:.2f} dBFS | correlação L/R: {corr:.3f}")
    print(f"Primeira amostra: {decoded[0]} | última amostra: {decoded[-1]}")
    print(f"RMS primeiros 5 ms: {head_5ms:.2f} dBFS | últimos 20 ms: {tail_20ms:.2f} dBFS "
          f"| últimos 10 ms: {tail_10ms:.2f} dBFS")
    print("Camadas (pré-master): " + " | ".join(
        f"{k}: pico {p:.3f}, RMS {r:.2f} dBFS" for k, (p, r) in stems.items()))
    print("Energia por faixa (%): " + " | ".join(f"{k}={v:.2f}" for k, v in bands.items()))
    print(f"Amostras em full scale: {full_scale}")

    # Falhas explícitas
    assert decoded.shape == (N, 2) and SR == 44100
    assert abs(peak_db - TARGET_PEAK_DB) < 0.01, peak_db
    assert abs(decoded[0]).max() < 10.0 ** (-55.0 / 20.0)
    assert abs(decoded[-1]).max() < 10.0 ** (-55.0 / 20.0)
    assert full_scale == 0
    assert bands["air>7k"] < 1.0, bands["air>7k"]
    assert tail_10ms < -35.0, tail_10ms
    print("OK — pico, duração, canais, brilho e bordas dentro do alvo.")


if __name__ == "__main__":
    main()
