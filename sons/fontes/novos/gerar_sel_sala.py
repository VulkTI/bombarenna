#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — assinatura sonora única do seletor de visibilidade da sala
(Pública, Código e Privada usam o mesmo som).

Fonte procedural, determinística e reprodutível (numpy + soundfile).
Gera SOMENTE `sel_sala.ogg` na pasta deste script:
  OGG Vorbis, 44,1 kHz, estéreo, 0,38 s, pico decodificado em −6,0 dBFS.

Comando:
    py gerar_sel_sala.py

Ideia sonora — "duas notas abertas e convidativas, sem vento":
  1. Duas notas abertas D5 → A5 (quinta justa, 131 ms de intervalo): timbre
     híbrido de pluck macio + sino contido, com "hum" uma oitava abaixo (D4 → A4)
     para dar calor, harmônicos rápidos e parciais de sino bem discretos; a
     segunda nota é um pouco mais fechada em brilho. D5 pende de leve para a
     esquerda, A5 para a direita.
  2. Halo curto de ambiente: reverb sintético estéreo (IR de ruído filtrado
     260–4.200 Hz, decaimento ~60 ms, pré-atraso 12 ms) aplicado só às notas,
     sem camada de ar/vento.
  3. Master: passa-altas 55 Hz + passa-baixas íngreme em 6,0 kHz (36 dB/oit.),
     fade-in de 2 ms, fade-out de 80 ms, zero DC, sem clipping. O ganho de
     codificação OGG é escolhido por busca determinística (em memória) para o
     pico DECODIFICADO ficar em −6,0 dBFS.
"""
from __future__ import annotations

import io
import math
from pathlib import Path

import numpy as np
import soundfile as sf

# ---------------------------------------------------------------------------
# Parâmetros globais
# ---------------------------------------------------------------------------
SR = 44100
DUR = 0.38                      # 16 758 amostras
N = int(round(SR * DUR))
SEED = 20270101                 # semente fixa: render 100% determinístico
TARGET_PEAK_DB = -6.0
OGG_QUALITY = 0.25              # compression_level do libsndfile (= qualidade Vorbis)
OUT_NAME = "sel_sala.ogg"
HERE = Path(__file__).resolve().parent

FADE_IN = 0.002
FADE_OUT = 0.080

# Notas: quinta justa aberta D5 → A5, com hum uma oitava abaixo (D4 → A4)
T_NOTE1 = 0.014
T_NOTE2 = 0.145                 # 131 ms depois
D5 = 440.0 * 2.0 ** ((74 - 69) / 12.0)   # 587,33 Hz
A5 = 440.0 * 2.0 ** ((81 - 69) / 12.0)   # 880,00 Hz


# ---------------------------------------------------------------------------
# Utilidades DSP
# ---------------------------------------------------------------------------
def rms_db(x: np.ndarray) -> float:
    return 20.0 * math.log10(math.sqrt(float(np.mean(x * x))) + 1e-20)


def pan_gains(pan: float) -> tuple[float, float]:
    """Pan de potência constante (-1 esq. .. +1 dir.); centro = 0,707 em cada canal."""
    pan = float(np.clip(pan, -1.0, 1.0))
    a = (pan + 1.0) * (math.pi / 4.0)
    return math.cos(a), math.sin(a)


def add_mono_panned(dst: np.ndarray, sig: np.ndarray, start_s: float, pan: float) -> None:
    """Soma um sinal mono em dst (n, 2) com pan de potência constante."""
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
    i0 = int(round(start_s * SR))
    if i0 >= len(dst):
        return
    n = min(len(src), len(dst) - i0)
    if n > 0:
        dst[i0:i0 + n] += src[:n]


def bp_mag(f: np.ndarray, lo: float, hi: float, order: float = 2.0) -> np.ndarray:
    """Magnitude de passa-banda Butterworth-like (zero-fase) para modelar ruído."""
    ff = np.maximum(f, 1e-6)
    hp = (ff / lo) ** order / np.sqrt(1.0 + (ff / lo) ** (2.0 * order))
    lp = 1.0 / np.sqrt(1.0 + (ff / hi) ** (2.0 * order))
    return hp * lp


def shaped_noise(n: int, rng: np.random.Generator, mag_fn) -> np.ndarray:
    """Ruído branco moldado no domínio da frequência, normalizado para RMS unitário."""
    white = rng.standard_normal(n)
    spec = np.fft.rfft(white)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    y = np.fft.irfft(spec * mag_fn(f), n)
    return y / (math.sqrt(float(np.mean(y * y))) + 1e-20)


def fft_convolve(x: np.ndarray, ir: np.ndarray) -> np.ndarray:
    """Convolução linear via FFT, mantendo o comprimento de x."""
    n_out = len(x) + len(ir) - 1
    nfft = 1 << (n_out - 1).bit_length()
    y = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)
    return y[:len(x)]


def stereo_process(x: np.ndarray, fn) -> np.ndarray:
    """Aplica um filtro espectral zero-fase (fn(freqs) -> magnitude) em cada canal."""
    n = x.shape[0]
    f = np.fft.rfftfreq(n, 1.0 / SR)
    h = fn(f)
    out = np.empty_like(x)
    for c in range(x.shape[1]):
        out[:, c] = np.fft.irfft(np.fft.rfft(x[:, c]) * h, n)
    return out


# ---------------------------------------------------------------------------
# 1. Notas abertas e convidativas — pluck/sino macio D5 → A5
# ---------------------------------------------------------------------------
def add_open_note(dst: np.ndarray, start_s: float, f0: float, gain: float, pan: float,
                  tau: float, bright: float, seed: int, hum_amp: float = 0.25) -> None:
    """Nota macia de pluck/sino: hum uma oitava abaixo, fundamental com leve coro
    estéreo, harmônicos rápidos e parciais de sino contidos (nada acima de ~5 kHz)."""
    i0 = int(round(start_s * SR))
    n = N - i0
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)

    # (frequência, amplitude, ataque, tau, pan, fase)
    partials: list[tuple[float, float, float, float, float, float]] = []

    # Corpo caloroso uma oitava abaixo (D4 / A4) — dá a sensação de "ambiente"
    partials.append((0.5 * f0, hum_amp * 0.62, 0.012, tau * 1.40, pan * 0.30, 0.15))
    partials.append((0.5 * f0 * 2.0 ** (+1.6 / 1200.0), hum_amp * 0.38, 0.014,
                     tau * 1.30, pan * 0.30 - 0.40, 0.55))
    partials.append((0.5 * f0 * 2.0 ** (-1.6 / 1200.0), hum_amp * 0.38, 0.014,
                     tau * 1.30, pan * 0.30 + 0.40, -0.35))

    # Fundamental: centro + duas cópias levemente desafinadas em lados opostos
    partials.append((f0, 1.00, 0.0055, tau, pan, -0.10))
    partials.append((f0 * 2.0 ** (-2.2 / 1200.0), 0.34, 0.0070, tau * 0.97, pan - 0.46, 0.25))
    partials.append((f0 * 2.0 ** (+2.2 / 1200.0), 0.34, 0.0070, tau * 0.97, pan + 0.46, -0.25))

    # Harmônicos suaves (madeira/pluck), decaindo mais rápido que a fundamental
    partials.append((2.003 * f0, 0.220 * bright, 0.0040, tau * 0.48, pan - 0.12, 0.33))
    partials.append((3.006 * f0, 0.085 * bright, 0.0032, tau * 0.31, pan + 0.14, 0.72))
    partials.append((4.010 * f0, 0.024 * bright, 0.0026, tau * 0.22, pan - 0.18, -0.40))

    # Parciais de sino (inarmônicos), bem contidos e com cauda curta
    chime1 = 2.756 * f0
    if chime1 < 5200.0:
        partials.append((chime1, 0.050 * bright, 0.0030, tau * 0.38, pan + 0.34, 0.20))
    chime2 = 5.404 * f0
    if chime2 < 5200.0:
        partials.append((chime2, 0.010 * bright, 0.0024, tau * 0.20, pan - 0.32, -0.55))

    y = np.zeros(n)
    for freq, amp, att, ptau, ppan, phase in partials:
        sig = amp * np.sin(2.0 * math.pi * freq * t + phase)
        a = np.clip(t / att, 0.0, 1.0)
        env = (0.5 - 0.5 * np.cos(np.pi * a)) * np.exp(-np.maximum(t, 0.0) / ptau)
        y += sig * env

    add_mono_panned(dst, gain * y, start_s, pan)

    # "Chiff" macio de contato da baqueta/dedo (ruído curto em banda média)
    mag = lambda f: bp_mag(f, 900.0, 2600.0, 1.6)
    ch = shaped_noise(n, rng, mag)
    cenv = 0.030 * bright * (1.0 - np.exp(-t / 0.0025)) * np.exp(-t / 0.013)
    add_mono_panned(dst, gain * cenv * ch, start_s, pan)


def make_notes() -> np.ndarray:
    notes = np.zeros((N, 2))
    # D5: nota de acolhimento, ligeiramente à esquerda, corpo macio
    add_open_note(notes, T_NOTE1, D5, gain=1.00, pan=-0.16, tau=0.108,
                  bright=1.00, seed=SEED + 201, hum_amp=0.40)
    # A5: resposta aberta, um pouco à direita, brilho contido e cauda mais curta
    add_open_note(notes, T_NOTE2, A5, gain=0.94, pan=+0.17, tau=0.088,
                  bright=0.92, seed=SEED + 202, hum_amp=0.34)
    return notes


# ---------------------------------------------------------------------------
# 2. Halo curto de ambiente (reverb estéreo)
# ---------------------------------------------------------------------------
def make_ambience_ir(seed: int, seconds: float = 0.24, pre_ms: float = 12.0,
                     decay: float = 0.060) -> tuple[np.ndarray, np.ndarray]:
    """Par de IRs estéreo decorrelacionados: reflexões iniciais + cauda difusa filtrada."""
    rng = np.random.default_rng(seed)
    total = int(round(seconds * SR))
    pre = int(round(pre_ms * SR / 1000.0))
    n = total - pre
    t = np.arange(n) / SR
    irs = []
    for ch in range(2):
        env = (1.0 - np.exp(-t / 0.006)) * np.exp(-t / decay)
        mag = lambda f: bp_mag(f, 260.0, 4200.0, 2.0)
        h = shaped_noise(n, rng, mag) * env
        ir = np.zeros(total)
        ir[pre:] = h
        # Reflexões iniciais suaves e alternadas (dão noção de espaço, não de sala fechada)
        taps = (0.012, 0.019, 0.027) if ch == 0 else (0.015, 0.022, 0.032)
        gains = (0.34, -0.22, 0.14) if ch == 0 else (0.30, -0.20, 0.13)
        for ts, g in zip(taps, gains):
            idx = int(round(ts * SR))
            if idx < total:
                ir[idx] += g
        ir /= math.sqrt(float(np.sum(ir * ir)) + 1e-20)
        irs.append(ir)
    return irs[0], irs[1]


def make_reverb_send(x: np.ndarray, wet: float) -> np.ndarray:
    """Convolução estéreo com leve cruzamento entre canais (aumenta a abertura)."""
    ir_a, ir_b = make_ambience_ir(SEED + 301)
    xl, xr = x[:, 0], x[:, 1]
    wl = fft_convolve(xl, ir_a) + 0.30 * fft_convolve(xr, ir_b)
    wr = fft_convolve(xr, ir_b) + 0.30 * fft_convolve(xl, ir_a)
    out = np.empty_like(x)
    out[:, 0] = wet * wl
    out[:, 1] = wet * wr
    return out


# ---------------------------------------------------------------------------
# Mixagem, master e codificação
# ---------------------------------------------------------------------------
def build_mix() -> tuple[np.ndarray, dict[str, np.ndarray]]:
    """Retorna o mix estéreo pré-master (só notas + halo) e os stems para diagnóstico."""
    notes = make_notes()

    # Reverb: envia apenas as notas (sem camada de ar/vento)
    wet = make_reverb_send(notes, wet=0.19)

    mix = notes + wet
    stems = {"notas_D5_A5": notes, "halo_reverb": wet}
    return mix, stems


def master(mix: np.ndarray) -> np.ndarray:
    """EQ suave (HP 55 Hz; LP 6 kHz de 36 dB/oit.), fades de cosseno e normalização."""
    def h(f: np.ndarray) -> np.ndarray:
        ff = np.maximum(f, 1e-6)
        hp = (ff / 55.0) ** 2 / np.sqrt(1.0 + (ff / 55.0) ** 4)
        lp = 1.0 / np.sqrt(1.0 + (ff / 6000.0) ** 12)   # 6ª ordem (36 dB/oit.)
        return hp * lp

    x = stereo_process(mix, h)
    x -= np.mean(x, axis=0, keepdims=True)

    t = np.arange(N) / SR
    g_in = 0.5 - 0.5 * np.cos(np.pi * np.clip(t / FADE_IN, 0.0, 1.0))
    g_out = 0.5 - 0.5 * np.cos(np.pi * np.clip((DUR - t) / FADE_OUT, 0.0, 1.0))
    x *= (g_in * g_out)[:, None]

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


def decode_ogg_bytes(data: np.ndarray) -> np.ndarray:
    """Codifica em memória com os mesmos parâmetros do arquivo final e devolve o decodificado."""
    buf = io.BytesIO()
    with sf.SoundFile(buf, "w", samplerate=SR, channels=2,
                      format="OGG", subtype="VORBIS",
                      compression_level=OGG_QUALITY) as fh:
        for i in range(0, len(data), 8192):
            fh.write(data[i:i + 8192])
    buf.seek(0)
    dec, sr = sf.read(buf, dtype="float64", always_2d=True)
    assert sr == SR and dec.shape[1] == 2
    return dec


def encode_to_target(master_audio: np.ndarray, path: Path) -> tuple[float, np.ndarray]:
    """Escolhe o ganho de codificação cujo pico DECODIFICADO fica mais perto de −6,0 dBFS.

    O Vorbis é um codificador perceptual com perdas: o pico decodificado não varia de
    forma perfeitamente monotônica com o ganho de entrada (a quantização muda em
    degraus). Por isso fazemos uma varredura determinística em memória (rápida) e
    gravamos em disco apenas o melhor ganho encontrado.
    """
    target = 10.0 ** (TARGET_PEAK_DB / 20.0)
    target_db = TARGET_PEAK_DB

    def trial(gain: float) -> tuple[float, float]:
        dec = decode_ogg_bytes(master_audio * gain)
        peak = float(np.max(np.abs(dec)))
        return abs(20.0 * math.log10(peak / target)), peak

    best_err, best_gain = float("inf"), 1.0
    # 1) leque em torno de 1,0 (o master já sai normalizado em −6,0 dBFS), passo 0,00025
    for k in range(-60, 61):
        g = 1.0 + k * 0.00025
        err, _ = trial(g)
        if err < best_err:
            best_err, best_gain = err, g
        if best_err < 0.0005:
            break
    # 2) refinamento local fino, se necessário
    if best_err >= 0.0005:
        center = best_gain
        for k in range(-12, 13):
            if k == 0:
                continue
            g = center + k * 0.00004
            err, _ = trial(g)
            if err < best_err:
                best_err, best_gain = err, g
            if best_err < 0.0005:
                break

    # Grava em disco o melhor ganho encontrado e confere o pico já decodificado do arquivo
    write_ogg(path, master_audio * best_gain)
    decoded, sr = sf.read(str(path), dtype="float64", always_2d=True)
    assert sr == SR and decoded.shape[1] == 2
    peak_db = 20.0 * math.log10(float(np.max(np.abs(decoded))))
    assert abs(peak_db - target_db) < 0.005, (peak_db, best_gain, best_err)
    return best_gain, decoded


def energy_bands(x: np.ndarray) -> dict[str, float]:
    """% de energia por faixa (diagnóstico), calculada no mix mono."""
    mono = np.mean(x, axis=1)
    spec = np.abs(np.fft.rfft(mono)) ** 2
    f = np.fft.rfftfreq(len(mono), 1.0 / SR)
    total = float(np.sum(spec)) + 1e-30
    edges = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 5000),
             (5000, 6000), (6000, 7000), (7000, 22050)]
    names = ["sub<60", "bass60-250", "lowmid250-500", "mid500-2k", "highmid2k-5k",
             "5k-6k", "6k-7k", ">7k"]
    return {n: 100.0 * float(np.sum(spec[(f >= a) & (f < b)])) / total
            for n, (a, b) in zip(names, edges)}


def main() -> None:
    out_path = HERE / OUT_NAME

    mix, stems = build_mix()
    mastered = master(mix)
    gain, decoded = encode_to_target(mastered, out_path)

    peak = float(np.max(np.abs(decoded)))
    peak_db = 20.0 * math.log10(peak + 1e-30)
    rms = rms_db(decoded)
    corr = float(np.corrcoef(decoded[:, 0], decoded[:, 1])[0, 1])
    head_20 = rms_db(decoded[:int(0.020 * SR), :])
    tail_20 = rms_db(decoded[-int(0.020 * SR):, :])
    tail_50 = rms_db(decoded[-int(0.050 * SR):, :])
    bands = energy_bands(decoded)

    print("=== SELETOR DE VISIBILIDADE — sel_sala.ogg ===")
    print(f"Arquivo: {out_path}")
    print(f"Formato: OGG Vorbis, {SR} Hz, {decoded.shape[1]} canais, "
          f"{decoded.shape[0]} amostras = {decoded.shape[0] / SR:.4f} s")
    print(f"Ganho de codificação (busca OGG): {gain:.6f} "
          f"({20 * math.log10(gain):+.3f} dB)")
    print(f"Pico decodificado: {peak_db:.3f} dBFS  | RMS: {rms:.2f} dBFS  | "
          f"crista: {peak_db - rms:.2f} dB  | L/R corr: {corr:.3f}")
    print(f"Primeira amostra: {decoded[0]}  | última amostra: {decoded[-1]}")
    print(f"RMS primeiros 20 ms: {head_20:.2f} dBFS | últimos 20 ms: {tail_20:.2f} dBFS | "
          f"últimos 50 ms: {tail_50:.2f} dBFS")
    stem_parts = []
    for k, v in stems.items():
        e = float(np.sum(v * v))
        stem_parts.append(f"{k}: RMS {rms_db(v):.2f} dBFS, pico "
                          f"{20 * math.log10(float(np.max(np.abs(v))) + 1e-20):.2f} dB, "
                          f"energia {e:.2f}")
    print("Camadas (pré-master): " + " | ".join(stem_parts))
    total_e = sum(float(np.sum(v * v)) for v in stems.values()) + 1e-20
    print("Participação na energia: " + " | ".join(
        f"{k}={100.0 * float(np.sum(v * v)) / total_e:.1f}%" for k, v in stems.items()))
    print("Energia por faixa (%): " + " | ".join(f"{k}={v:.3f}" for k, v in bands.items()))
    print(f"Amostras em full scale: {int(np.sum(np.abs(decoded) >= 1.0))}")

    # Verificações explícitas do alvo
    assert decoded.shape == (N, 2) and SR == 44100
    assert 0.32 <= decoded.shape[0] / SR <= 0.45
    assert abs(peak_db - TARGET_PEAK_DB) < 0.02, peak_db
    assert bands[">7k"] < 0.25, bands[">7k"]
    assert tail_20 < -45.0, tail_20
    assert int(np.sum(np.abs(decoded) >= 1.0)) == 0
    print("OK — pico, duração, canais, brilho contido e cauda dentro do alvo.")


if __name__ == "__main__":
    main()
