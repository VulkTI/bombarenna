#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""sel_bot_facil.ogg - assinatura de selecao do nivel FACIL dos bots (Bombarena).

Descricao sonora
----------------
Duas notas curtas e ascendentes em registro medio - Do5 (523,25 Hz) e Mi5
(659,25 Hz), uma terca maior amigavel e "saltitante" - com timbre de marimba
aditiva arredondada: fundamental dominante + 2f/3f de calor e definicao + 4f
(o "toc" de madeira da barra de marimba) + 5f/6f bem suaves, todos os
parciais superiores decaindo mais rapido que o fundamental. Ataque macio em
cosseno elevado (8 ms) e um baque de maca filtrado (700-2800 Hz) muito
discreto. Nao ha graves (passa-altas 190 Hz) nem agudos cortantes
(passa-baixas 5,2 kHz; maior parcial em 3,96 kHz, com nivel baixo).

Estereo: C5 um pouco a esquerda (-0,15) e E5 um pouco a direita (+0,15), com
primeiras reflexoes bem baixas (-23 a -32 dB, 11/19/31 ms) para dar largura
e um ar de caixinha de madeira sem alongar nem "lavar" o som.

Formato final: OGG Vorbis, 44,1 kHz, estereo, 0,320 s (14.112 amostras),
pico decodificado -6,00 dBFS, sem clipping, inicio e fim em zero.

Uso (nesta pasta):
    py gerar_sel_bot_facil.py

Saida:
    sel_bot_facil.ogg
"""
from __future__ import annotations

from pathlib import Path
import sys

import numpy as np
import soundfile as sf

# ---------------------------------------------------------------------------
# Parametros principais
# ---------------------------------------------------------------------------
SR = 44100
DURATION = 0.320                 # s (alvo ~0,32 s; faixa aceita 0,28-0,38 s)
FRAMES = int(round(SR * DURATION))  # 14.112 amostras exatas
PEAK_DB = -6.0                   # pico decodificado alvo, dBFS
OGG_COMPRESSION = 0.1            # libsndfile: menor = mais qualidade (0.2 e o padrao da skill)
NOISE_SEED = 20270101

# Notas: (nome, frequencia Hz, inicio s, velocidade, tau s, pan -1..1)
NOTES = [
    ("C5", 523.25, 0.006, 0.86, 0.062, -0.15),
    ("E5", 659.25, 0.124, 1.00, 0.068, +0.15),
]
ATTACK = 0.008                   # ataque macio (cosseno elevado), s
FADE_OUT = 0.050                 # fade final em cosseno elevado, s

# Parciais (ratio, amplitude relativa, multiplicador de tau)
# 1f = corpo; 2f/3f = calor e definicao de pluck; 4f = modo de barra de
# marimba (o "toc" de madeira); 5f/6f = brilho curto e macio, sem aspereza.
PARTIALS = [
    (1.0, 1.000, 1.00),          # fundamental (corpo da nota)
    (2.0, 0.240, 0.60),          # oitava: calor/pluck arredondado
    (3.0, 0.110, 0.42),          # leve definicao
    (4.0, 0.320, 0.34),          # modo de barra de marimba, decai rapido
    (5.0, 0.120, 0.25),          # brilho curto de pluck (max ~3,3 kHz)
    (6.0, 0.050, 0.18),          # ultimo toque de madeira (max ~4,0 kHz)
]

# Baque de maca (ruido filtrado) por nota: ganho relativo e tau
MALLET_GAIN = 0.050
MALLET_TAU = 0.0045
MALLET_BAND = (700.0, 2800.0)

# Filtros de seguranca no master
MASTER_HIGHPASS_HZ = 190.0       # tira qualquer grave/subgrave
MASTER_LOWPASS_HZ = 5200.0       # garante ausencia de agudos cortantes

# Reflexoes iniciais: (atraso ms, ganho, "cross"/"same", passa-baixas Hz)
REFLECTIONS = [
    (11.0, 0.070, "cross", 3600.0),
    (19.0, 0.045, "same", 3000.0),
    (31.0, 0.025, "cross", 2600.0),
]

OUT_NAME = "sel_bot_facil.ogg"


# ---------------------------------------------------------------------------
# Utilitarios de DSP
# ---------------------------------------------------------------------------
def butter_mag(freqs: np.ndarray, lowcut: float | None, highcut: float | None,
               order: int = 2) -> np.ndarray:
    """Magnitude de Butterworth (passa-altas e/ou passa-baixas), fase zero."""
    h = np.ones_like(freqs, dtype=np.float64)
    if lowcut is not None:
        x = freqs / float(lowcut)
        h *= (x ** order) / np.sqrt(1.0 + x ** (2 * order))
    if highcut is not None:
        x = freqs / float(highcut)
        h *= 1.0 / np.sqrt(1.0 + x ** (2 * order))
    return h


def fft_filter(signal: np.ndarray, lowcut: float | None = None,
               highcut: float | None = None, order: int = 2) -> np.ndarray:
    """Aplica Butterworth de fase zero via FFT (sinal 1D ou 2D: canais em colunas)."""
    x = np.asarray(signal, dtype=np.float64)
    freqs = np.fft.rfftfreq(x.shape[0], d=1.0 / SR)
    h = butter_mag(freqs, lowcut, highcut, order)
    if x.ndim == 1:
        return np.fft.irfft(np.fft.rfft(x) * h, n=x.shape[0])
    return np.fft.irfft(np.fft.rfft(x, axis=0) * h[:, None], n=x.shape[0], axis=0)


def pan_gains(pan: float) -> tuple[float, float]:
    """Panning de potencia constante: pan=-1 esquerda, 0 centro, +1 direita."""
    theta = (float(np.clip(pan, -1.0, 1.0)) + 1.0) * (np.pi / 4.0)
    return float(np.cos(theta)), float(np.sin(theta))


def raise_cosine(n: int) -> np.ndarray:
    """Rampa 0 -> 1 em cosseno elevado com n amostras."""
    if n <= 0:
        return np.zeros(0, dtype=np.float64)
    k = np.arange(n, dtype=np.float64)
    return 0.5 - 0.5 * np.cos(np.pi * k / float(n))


def synth_mallet_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    """Baque de maca: ruido com banda 550-1900 Hz e decaimento bem curto."""
    raw = rng.standard_normal(n)
    freqs = np.fft.rfftfreq(n, d=1.0 / SR)
    lo, hi = MALLET_BAND
    # Banda com flancos suaves (gaussianos) para nao gerar ringing.
    mask = np.ones_like(freqs)
    mask *= 1.0 / np.sqrt(1.0 + (lo / np.maximum(freqs, 1e-9)) ** 6)
    mask *= 1.0 / np.sqrt(1.0 + (freqs / hi) ** 6)
    noise = np.fft.irfft(np.fft.rfft(raw) * mask, n=n)
    t = np.arange(n, dtype=np.float64) / SR
    env = np.exp(-t / MALLET_TAU)
    n_rise = max(2, int(round(0.002 * SR)))
    env[:n_rise] *= raise_cosine(n_rise)
    noise = noise * env
    peak = np.max(np.abs(noise))
    return noise / peak if peak > 0 else noise


def render_note(freq: float, start: float, velocity: float, tau: float,
                pan: float, rng: np.random.Generator) -> np.ndarray:
    """Renderiza uma nota de marimba/pluck arredondada e devolve a matriz (N, 2)."""
    out = np.zeros((FRAMES, 2), dtype=np.float64)
    i0 = int(round(start * SR))
    n = FRAMES - i0
    t = np.arange(n, dtype=np.float64) / SR

    mono = np.zeros(n, dtype=np.float64)
    for ratio, amp, tau_scale in PARTIALS:
        f = freq * ratio
        if f >= 0.45 * SR:  # nunca chega perto de Nyquist neste som
            continue
        partial = np.sin(2.0 * np.pi * f * t) * np.exp(-t / (tau * tau_scale))
        mono += amp * partial

    # Ataque macio (cosseno elevado) em todas as parciais + baque de maca.
    n_att = max(2, int(round(ATTACK * SR)))
    att = np.ones(n, dtype=np.float64)
    att[:n_att] = raise_cosine(n_att)
    mono *= att

    noise = synth_mallet_noise(n, rng)
    mono += MALLET_GAIN * noise * att

    gl, gr = pan_gains(pan)
    out[i0:, 0] += velocity * gl * mono
    out[i0:, 1] += velocity * gr * mono
    return out


def add_reflections(dry: np.ndarray) -> np.ndarray:
    """Soma primeiras reflexoes bem discretas (lowpass + atraso + cross/same)."""
    wet = np.zeros_like(dry)
    for delay_ms, gain, mode, hpf in REFLECTIONS:
        d = int(round(delay_ms * 1e-3 * SR))
        if d >= FRAMES:
            continue
        src = fft_filter(dry, highcut=hpf, order=2)
        if mode == "cross":
            src = src[:, ::-1]
        wet[d:, :] += gain * src[:FRAMES - d, :]
    return wet


def build_mix() -> np.ndarray:
    """Constroi o mix stereo em escala arbitraria (normalizado depois)."""
    rng_master = np.random.default_rng(NOISE_SEED)
    dry = np.zeros((FRAMES, 2), dtype=np.float64)
    for name, freq, start, vel, tau, pan in NOTES:
        rng = np.random.default_rng(rng_master.integers(0, 2**32 - 1))
        dry += render_note(freq, start, vel, tau, pan, rng)

    mix = dry + add_reflections(dry)

    # Filtros de seguranca: sem graves e sem agudos cortantes.
    mix = fft_filter(mix, lowcut=MASTER_HIGHPASS_HZ, highcut=MASTER_LOWPASS_HZ, order=2)

    # Fade de saida em cosseno elevado + micro-fade de entrada (garante zero).
    n_fade_in = int(round(0.0015 * SR))
    mix[:n_fade_in, :] *= raise_cosine(n_fade_in)[:, None]
    n_fade_out = int(round(FADE_OUT * SR))
    fade = 0.5 + 0.5 * np.cos(np.pi * np.arange(n_fade_out, dtype=np.float64) / (n_fade_out - 1))
    mix[-n_fade_out:, :] *= fade[:, None]

    # Remove DC residual (o highpass ja cuida, isto e apenas garantia).
    mix -= np.mean(mix, axis=0, keepdims=True)
    return mix


# ---------------------------------------------------------------------------
# Codificacao OGG com pico decodificado exato
# ---------------------------------------------------------------------------
def write_ogg(path: Path, data: np.ndarray) -> None:
    """Escreve OGG Vorbis 44,1 kHz estereo em blocos pequenos (seguro no Windows)."""
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2, format="OGG",
                      subtype="VORBIS", compression_level=OGG_COMPRESSION) as fh:
        for i in range(0, data.shape[0], 4096):
            fh.write(data[i:i + 4096])


def peak_db(data: np.ndarray) -> float:
    p = float(np.max(np.abs(data)))
    return 20.0 * np.log10(max(p, 1e-15))


def _encode_peak(mix: np.ndarray, gain: float, out_path: Path) -> float:
    """Codifica mix*gain em OGG, le de volta e devolve o pico decodificado em dBFS."""
    write_ogg(out_path, mix * gain)
    dec, sr = sf.read(str(out_path), dtype="float64", always_2d=True)
    if sr != SR or dec.shape[1] != 2:
        raise RuntimeError(f"OGG inesperado: sr={sr}, canais={dec.shape[1]}")
    return peak_db(dec)


def encode_to_target(mix: np.ndarray, out_path: Path) -> tuple[float, float]:
    """Ajusta o ganho antes do Vorbis para o pico DECODIFICADO cair em PEAK_DB.

    O Vorbis quantiza o pico em degraus de ~0,01-0,1 dB, entao o pico
    decodificado nao e monotono no ganho. Fazemos uma varredura em dois niveis
    em torno do ganho nominal: grade grossa (-0,12 a +0,04 dB, passo 0,004 dB)
    e, junto do melhor ponto, grade fina (+-0,006 dB, passo 0,0004 dB). O ganho
    escolhido minimiza |pico - PEAK_DB|, com preferencia por nao ultrapassar o
    alvo. O arquivo final e regravado com o melhor ganho.
    """
    target = 10.0 ** (PEAK_DB / 20.0)
    nominal_db = 20.0 * np.log10(target / float(np.max(np.abs(mix))))

    def score(gdb: float) -> tuple[float, float, float]:
        g = 10.0 ** (gdb / 20.0)
        pdb = _encode_peak(mix, g, out_path)
        err = abs(pdb - PEAK_DB)
        pen = err + (0.002 if pdb > PEAK_DB + 1e-9 else 0.0)
        return pen, g, pdb

    # 1) Varredura grossa, de baixo para cima (o overshoot do Vorbis costuma
    #    pedir ganho um pouco abaixo do nominal).
    best = None
    for k in range(0, 41):
        cand = score(nominal_db - 0.120 + 0.004 * k)
        if best is None or cand[0] < best[0]:
            best = cand
        if abs(cand[2] - PEAK_DB) <= 0.003:
            break
    coarse_db = 20.0 * np.log10(best[1])

    # 2) Varredura fina em volta do melhor ponto da grade grossa.
    for k in range(-15, 16):
        gdb = coarse_db + 0.0004 * k
        cand = score(gdb)
        if cand[0] < best[0]:
            best = cand
        if abs(cand[2] - PEAK_DB) <= 0.001:
            break

    write_ogg(out_path, mix * best[1])
    dec, _ = sf.read(str(out_path), dtype="float64", always_2d=True)
    return best[1], peak_db(dec)


def main() -> int:
    here = Path(__file__).resolve().parent
    out_path = here / OUT_NAME

    mix = build_mix()
    gain, final_peak = encode_to_target(mix, out_path)
    dec, sr = sf.read(str(out_path), dtype="float64", always_2d=True)

    rms_db = 20.0 * np.log10(max(float(np.sqrt(np.mean(dec ** 2))), 1e-15))
    dur = dec.shape[0] / float(sr)
    info = sf.info(str(out_path))

    # Sanidades objetivas do entregavel.
    assert sr == 44100 and dec.shape[1] == 2, "formato precisa ser 44,1 kHz estereo"
    assert dec.shape[0] == FRAMES, f"amostras {dec.shape[0]} != {FRAMES}"
    assert 0.28 <= dur <= 0.38, f"duracao fora da faixa: {dur:.3f}s"
    assert abs(final_peak - PEAK_DB) <= 0.03, f"pico {final_peak:.3f} dBFS fora do alvo"
    assert float(np.max(np.abs(dec))) < 1.0, "clipping"
    assert float(np.max(np.abs(dec[:8]))) < 1e-3, "inicio sujo"
    assert float(np.max(np.abs(dec[-8:]))) < 2e-3, "fim sujo"

    print(f"[OK] {out_path.name}: {info.format}/{info.subtype}, {sr} Hz, {dec.shape[1]} canais, "
          f"{dec.shape[0]} amostras, {dur:.3f} s")
    print(f"     pico decodificado {final_peak:.3f} dBFS | RMS {rms_db:.2f} dBFS | "
          f"crista {final_peak - rms_db:.2f} dB | ganho de encode {20*np.log10(gain):.2f} dB")
    print(f"     inicio max |x| = {np.max(np.abs(dec[:8])):.2e} | "
          f"fim max |x| = {np.max(np.abs(dec[-8:])):.2e}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
