#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — som genérico de seleção de PÍLULA / chip (Ajuda, Novidades, filtros).

Fonte procedural, determinística e reprodutível (numpy + soundfile).
Gera SOMENTE `sel_pilula.ogg` na pasta deste script:
  OGG Vorbis, 44,1 kHz, estéreo, 0,18 s, pico decodificado em −8,0 dBFS.

Comando:
    py gerar_sel_pilula.py

Receita sonora (tudo sintetizado do zero, sem samples):
  1. Corpo "pop" arredondado: senoide com glide ascendente curtíssimo
     420 → 680 Hz (τ = 16 ms; ~8,3 semitons), ataque macio de 4 ms em
     cosseno elevado e decaimento rápido em duas constantes (34 ms + cauda
     de 78 ms). Uma oitava abaixo (210 → 340 Hz) dá corpo/quente; um par
     estéreo levemente desafinado (±2,2 cents) abre o corpo sem perder o
     centro; 2º e 3º harmônicos curtos dão definição sem brilho.
  2. Toque de bolha/água: sopro úmido de ruído filtrado (650–3300 Hz,
     ataque 6 ms, decaimento 22 ms) + duas microgotas ascendentes e
     arredondadas (760 → 1120 Hz em +24 ms, à direita; 610 → 860 Hz em
     +52 ms, à esquerda), com 2º harmônico fraco.
  3. Estéreo suave e compatível em mono: corpo central, sub-oitava e
     harmônicos levemente panorâmicos, gotas em lados opostos, sopro com
     ruído comum + independente.
  4. Master: passa-altas 55 Hz e passa-baixas zero-fase de 8ª ordem em
     6,0 kHz (controla acima de ~6,5 kHz), fade-in de 1,5 ms, fade-out
     de 36 ms, sem clipping. A codificação OGG é iterada até o pico
     DECODIFICADO ficar em −8,0 dBFS.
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
DUR = 0.18                     # 7 938 amostras
N = int(round(SR * DUR))
SEED = 20270102                # semente fixa: render 100% determinístico
TARGET_PEAK_DB = -8.0
OGG_COMPRESSION = 0.2          # padrão de alta qualidade da skill (libsndfile)
OUT_NAME = "sel_pilula.ogg"
HERE = Path(__file__).resolve().parent


# ---------------------------------------------------------------------------
# Utilidades DSP
# ---------------------------------------------------------------------------
def pan_gains(pan: float) -> tuple[float, float]:
    """Pan de potência constante (-1 esq. .. +1 dir.); centro = 0,707 em cada canal."""
    pan = float(np.clip(pan, -1.0, 1.0))
    a = (pan + 1.0) * (math.pi / 4.0)
    return math.cos(a), math.sin(a)


def add_mono_panned(dst: np.ndarray, sig: np.ndarray, start_s: float, pan: float) -> None:
    """Soma um sinal mono em dst (estéreo) a partir de start_s com pan de potência constante."""
    i0 = int(round(start_s * SR))
    if i0 >= len(dst) or len(sig) == 0:
        return
    m = min(len(sig), len(dst) - i0)
    if m <= 0:
        return
    gl, gr = pan_gains(pan)
    dst[i0:i0 + m, 0] += gl * sig[:m]
    dst[i0:i0 + m, 1] += gr * sig[:m]


def soft_env(t: np.ndarray, attack: float) -> np.ndarray:
    """Ataque em cosseno elevado (começa exatamente em 0), válido para t >= 0."""
    a = np.clip(t / max(attack, 1e-6), 0.0, 1.0)
    return 0.5 - 0.5 * np.cos(np.pi * a)


def glide_phase(t: np.ndarray, f_start: float, f_end: float, tau_f: float) -> np.ndarray:
    """Fase (radianos) de um glide exponencial ascendente f_start -> f_end."""
    df = f_end - f_start
    integral = f_start * t + df * (t - tau_f * (1.0 - np.exp(-t / tau_f)))
    return 2.0 * math.pi * integral


def bp_mag(f: np.ndarray, lo: float, hi: float, order: float = 2.0) -> np.ndarray:
    """Magnitude de passa-banda Butterworth-like (zero-fase) para modelar ruído."""
    ff = np.maximum(f, 1e-6)
    hp = (ff / lo) ** order / np.sqrt(1.0 + (ff / lo) ** (2.0 * order))
    lp = 1.0 / np.sqrt(1.0 + (ff / hi) ** (2.0 * order))
    return hp * lp


def shaped_noise(n: int, rng: np.random.Generator, mag_fn) -> np.ndarray:
    """Ruído branco moldado no domínio da frequência e normalizado para RMS unitário."""
    white = rng.standard_normal(n)
    spec = np.fft.rfft(white)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    y = np.fft.irfft(spec * mag_fn(f), n)
    return y / math.sqrt(float(np.mean(y * y)) + 1e-20)


def stereo_process(x: np.ndarray, fn) -> np.ndarray:
    """Aplica filtro espectral zero-fase (fn(freqs) -> magnitude) em cada canal."""
    n = x.shape[0]
    f = np.fft.rfftfreq(n, 1.0 / SR)
    h = fn(f)
    out = np.empty_like(x)
    for c in range(x.shape[1]):
        out[:, c] = np.fft.irfft(np.fft.rfft(x[:, c]) * h, n)
    return out


def rms_db(x: np.ndarray) -> float:
    return 20.0 * math.log10(math.sqrt(float(np.mean(x * x))) + 1e-20)


# ---------------------------------------------------------------------------
# 1. Corpo "pop" arredondado (glide 420 -> 680 Hz)
# ---------------------------------------------------------------------------
F_START = 420.0
F_END = 680.0
TAU_F = 0.016                  # glide curtíssimo: 420 Hz -> ~650 Hz em 40 ms
T_TAU_FAST = 0.034             # decaimento principal
T_TAU_TAIL = 0.078             # cauda macia
TAIL_MIX = 0.22


def pop_envelope(t: np.ndarray, attack: float = 0.004) -> np.ndarray:
    """Ataque macio + decaimento rápido de duas constantes (pop redondo)."""
    body = (1.0 - TAIL_MIX) * np.exp(-t / T_TAU_FAST) + TAIL_MIX * np.exp(-t / T_TAU_TAIL)
    return soft_env(t, attack) * body


def make_round_pop() -> np.ndarray:
    """Corpo central: fundamental + sub-oitava quente + 2º harmônico curto."""
    t = np.arange(N) / SR
    buf = np.zeros((N, 2))

    phi = glide_phase(t, F_START, F_END, TAU_F)
    env = pop_envelope(t)

    # Fundamental (centro) + par estéreo desafinado (±3,2 cents): largura macia
    add_mono_panned(buf, 0.82 * env * np.sin(phi), 0.0, 0.0)
    for cents, pan, phase in ((-3.2, -0.72, 0.25), (+3.2, +0.72, -0.20)):
        det = 2.0 ** (cents / 1200.0)
        phi_d = glide_phase(t, F_START * det, F_END * det, TAU_F)
        wide = 0.27 * env * np.sin(phi_d + phase)
        add_mono_panned(buf, wide, 0.0, pan)

    # Sub-oitava (210 -> 340 Hz): dá corpo e arredonda, com leve lado esquerdo
    phi_sub = 0.5 * phi + 0.10
    sub = 0.22 * pop_envelope(t, 0.0055) * np.exp(-t / (T_TAU_FAST * 1.10)) * np.sin(phi_sub)
    add_mono_panned(buf, sub, 0.0, -0.30)

    # 2º harmônico (840 -> 1360 Hz), curto e discreto, lado direito
    h2_env = soft_env(t, 0.0045) * np.exp(-t / 0.023)
    h2 = 0.19 * h2_env * np.sin(2.0 * phi + 0.35)
    add_mono_panned(buf, h2, 0.0, +0.50)

    # 3º harmônico bem fraco: apenas "madeira/encordoamento" do corpo
    h3 = 0.065 * soft_env(t, 0.005) * np.exp(-t / 0.014) * np.sin(3.0 * phi + 0.9)
    add_mono_panned(buf, h3, 0.0, -0.40)

    # 4º harmônico quase imperceptível (até ~2720 Hz): um verniz de definição
    h4 = 0.030 * soft_env(t, 0.005) * np.exp(-t / 0.011) * np.sin(4.0 * phi + 0.2)
    add_mono_panned(buf, h4, 0.0, +0.30)

    return buf


# ---------------------------------------------------------------------------
# 2. Toque de bolha/água: sopro úmido + microgotas ascendentes
# ---------------------------------------------------------------------------
def make_water_breath() -> np.ndarray:
    """Sopro curto e macio (ruído modelado 650–3300 Hz), sem estalo seco."""
    t = np.arange(N) / SR
    rng = np.random.default_rng(SEED + 11)
    mag = lambda f: bp_mag(f, 650.0, 3300.0, 2.0)
    # Ruído comum garante centro/Mono; laterais dão largura suave
    common = shaped_noise(N, rng, mag)
    left = shaped_noise(N, rng, mag)
    right = shaped_noise(N, rng, mag)
    noise = np.empty((N, 2))
    noise[:, 0] = 0.56 * common + 0.83 * left
    noise[:, 1] = 0.56 * common + 0.83 * right
    env = soft_env(t, 0.006) * np.exp(-t / 0.022)
    noise *= env[:, None]
    # Calibra pelo pico para um "puff" úmido discreto
    noise /= float(np.max(np.abs(noise))) + 1e-20
    return noise


def make_droplet(f_start: float, f_end: float, tau_f: float, attack: float,
                 decay: float, amp: float, pan: float, h2: float) -> np.ndarray:
    """Microgota ascendente e arredondada (para o toque de bolha/água)."""
    n = N
    t = np.arange(n) / SR
    buf = np.zeros((n, 2))
    phi = glide_phase(t, f_start, f_end, tau_f)
    env = soft_env(t, attack) * np.exp(-t / decay)
    sig = env * (np.sin(phi) + h2 * np.exp(-t / (decay * 0.55)) * np.sin(2.0 * phi + 0.3))
    add_mono_panned(buf, amp * sig, 0.0, pan)
    return buf


def make_bubble_touch() -> np.ndarray:
    """Duas microgotas curtas, em lados opostos, depois do corpo principal."""
    out = np.zeros((N, 2))
    # Gota 1: +24 ms, 760 -> 1120 Hz, mais presente
    g1 = make_droplet(760.0, 1120.0, 0.0045, 0.0025, 0.018, 0.205, +0.55, 0.10)
    add_stereo(out, g1, 0.024)
    # Gota 2: +52 ms, 610 -> 860 Hz, mais baixa e discreta
    g2 = make_droplet(610.0, 860.0, 0.0055, 0.0028, 0.016, 0.100, -0.52, 0.07)
    add_stereo(out, g2, 0.052)
    return out


def add_stereo(dst: np.ndarray, src: np.ndarray, start_s: float) -> None:
    """Soma um bloco estéreo (n, 2) em dst a partir de start_s."""
    i0 = int(round(start_s * SR))
    if i0 >= len(dst):
        return
    m = min(len(src), len(dst) - i0)
    if m > 0:
        dst[i0:i0 + m] += src[:m]


# ---------------------------------------------------------------------------
# Mixagem e master
# ---------------------------------------------------------------------------
def build_mix() -> tuple[np.ndarray, dict[str, tuple[float, float]]]:
    stems: dict[str, tuple[float, float]] = {}

    pop = make_round_pop()
    stems["corpo_pop"] = (float(np.max(np.abs(pop))), rms_db(pop))

    breath = make_water_breath()
    breath_peak = float(np.max(np.abs(breath))) + 1e-20
    breath = breath / breath_peak * 0.420        # pico relativo ao corpo (~ -7 dB)
    stems["sopro_agua"] = (float(np.max(np.abs(breath))), rms_db(breath))

    drops = make_bubble_touch()
    stems["microgotas"] = (float(np.max(np.abs(drops))), rms_db(drops))

    mix = pop + breath + drops
    return mix, stems


def master(mix: np.ndarray) -> np.ndarray:
    """HP 55 Hz, LP 6 kHz (8ª ordem, zero-fase), fades de cosseno e pico alvo."""
    def h(f: np.ndarray) -> np.ndarray:
        ff = np.maximum(f, 1e-6)
        hp = (ff / 55.0) ** 2 / np.sqrt(1.0 + (ff / 55.0) ** 4)
        lp = 1.0 / np.sqrt(1.0 + (ff / 6000.0) ** 16)
        return hp * lp

    x = stereo_process(mix, h)
    x -= np.mean(x, axis=0, keepdims=True)

    t = np.arange(N) / SR
    fade_in = 0.0015
    fade_out = 0.036
    g_in = np.clip(t / fade_in, 0.0, 1.0)
    g_in = 0.5 - 0.5 * np.cos(np.pi * g_in)
    u = np.clip((DUR - t) / fade_out, 0.0, 1.0)
    g_out = 0.5 - 0.5 * np.cos(np.pi * u)
    x *= (g_in * g_out)[:, None]

    x[0, :] = 0.0
    x[-1, :] = 0.0
    peak = float(np.max(np.abs(x)))
    return x * (10.0 ** (TARGET_PEAK_DB / 20.0) / peak)


def write_ogg(path: Path, data: np.ndarray) -> None:
    """Grava OGG Vorbis 44,1 kHz estéreo em blocos (evita stack overflow no Windows)."""
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2,
                      format="OGG", subtype="VORBIS",
                      compression_level=OGG_COMPRESSION) as fh:
        for i in range(0, len(data), 8192):
            fh.write(data[i:i + 8192])


def encode_to_target(master_audio: np.ndarray, path: Path) -> tuple[float, np.ndarray]:
    """Itera a codificação OGG até o pico decodificado ficar em TARGET_PEAK_DB.

    Como o Vorbis é lossy, o pico decodificado não varia de forma perfeitamente
    linear com o ganho. Primeiro converge proporcionalmente; depois varre uma
    malha fina de ganhos em torno do melhor ponto e mantém o de pico mais próximo
    do alvo (o encode é determinístico, então o melhor resultado é reproduzível).
    """
    target = 10.0 ** (TARGET_PEAK_DB / 20.0)

    def measure(gain: float) -> tuple[float, float, np.ndarray]:
        write_ogg(path, master_audio * gain)
        dec, sr = sf.read(str(path), dtype="float64", always_2d=True)
        assert sr == SR and dec.shape[1] == 2
        pk = float(np.max(np.abs(dec)))
        return pk, 20.0 * math.log10(pk / target), dec

    gain = 1.0
    best: tuple[float, float, np.ndarray] | None = None   # (erro_db, ganho, áudio)
    for _attempt in range(12):
        peak, diff_db, dec = measure(gain)
        if best is None or abs(diff_db) < best[0]:
            best = (abs(diff_db), gain, dec.copy())
        if abs(diff_db) < 0.003:
            return gain, dec
        gain *= target / peak

    assert best is not None
    center_gain = best[1]
    for off_db in np.linspace(-0.08, 0.08, 121):
        g_try = center_gain * 10.0 ** (off_db / 20.0)
        peak, diff_db, dec = measure(g_try)
        if abs(diff_db) < best[0]:
            best = (abs(diff_db), g_try, dec.copy())
        if abs(diff_db) < 0.002:
            break

    _, best_gain, _ = best
    peak, diff_db, dec = measure(best_gain)
    return best_gain, dec


def energy_bands(x: np.ndarray) -> dict[str, float]:
    """% de energia por faixa (diagnóstico de balanço espectral)."""
    mono = np.mean(x, axis=1)
    spec = np.abs(np.fft.rfft(mono)) ** 2
    f = np.fft.rfftfreq(len(mono), 1.0 / SR)
    total = float(np.sum(spec)) + 1e-30
    edges = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 6000),
             (6000, 6500), (6500, 22050)]
    names = ["sub<60", "bass60-250", "lowmid250-500", "mid500-2k", "highmid2k-6k",
             "6k-6.5k", ">6.5k"]
    return {n: 100.0 * float(np.sum(spec[(f >= a) & (f < b)])) / total
            for n, (a, b) in zip(names, edges)}


def main() -> None:
    np.random.seed(SEED)
    out_path = HERE / OUT_NAME

    mix, stems = build_mix()
    mastered = master(mix)
    gain, decoded = encode_to_target(mastered, out_path)

    peak = float(np.max(np.abs(decoded)))
    peak_db = 20.0 * math.log10(peak + 1e-30)
    rms = rms_db(decoded)
    corr = float(np.corrcoef(decoded[:, 0], decoded[:, 1])[0, 1])
    head_10ms = rms_db(decoded[:int(0.010 * SR), :])
    tail_20ms = rms_db(decoded[-int(0.020 * SR):, :])
    bands = energy_bands(decoded)
    peak_idx = int(np.argmax(np.max(np.abs(decoded), axis=1)))
    # Centroide espectral (250–900 Hz) em janelas de 20 ms: acompanha o glide
    mono = np.mean(decoded, axis=1)
    def centroide_janela(centro_s: float) -> float:
        nw = int(0.020 * SR)
        c = int(round(centro_s * SR))
        i0 = max(0, c - nw // 2)
        seg = mono[i0:i0 + nw]
        w = np.hanning(len(seg))
        esp = np.abs(np.fft.rfft(seg * w, 16384)) ** 2
        f = np.fft.rfftfreq(16384, 1.0 / SR)
        m = (f >= 250.0) & (f <= 900.0)
        return float(np.sum(f[m] * esp[m]) / (np.sum(esp[m]) + 1e-30))
    f_ini = centroide_janela(0.008)
    f_meio = centroide_janela(0.025)
    f_fim = centroide_janela(0.060)

    print("=== SEL_PILULA — sel_pilula.ogg ===")
    print(f"Arquivo: {out_path}")
    print(f"Formato: OGG Vorbis, {SR} Hz, {decoded.shape[1]} canais, "
          f"{decoded.shape[0]} amostras = {decoded.shape[0] / SR:.4f} s")
    print(f"Ganho de codificação (iteração OGG): {gain:.6f} ({20 * math.log10(gain):+.3f} dB)")
    print(f"Pico decodificado: {peak_db:.3f} dBFS (t = {peak_idx / SR * 1000:.1f} ms) | "
          f"RMS: {rms:.2f} dBFS | crista: {peak_db - rms:.2f} dB | L/R corr: {corr:.3f}")
    print(f"Primeira amostra: {decoded[0]}  | última amostra: {decoded[-1]}")
    print(f"RMS primeiros 10 ms: {head_10ms:.2f} dBFS | últimos 20 ms: {tail_20ms:.2f} dBFS")
    print(f"Centroide 250–900 Hz (janela 20 ms): 8 ms={f_ini:.0f} Hz | "
          f"25 ms={f_meio:.0f} Hz | 60 ms={f_fim:.0f} Hz")
    print("Camadas (pré-master): " + " | ".join(
        f"{k}: pico {p:.3f}, RMS {r:.2f} dBFS" for k, (p, r) in stems.items()))
    print("Energia por faixa (%): " + " | ".join(f"{k}={v:.2f}" for k, v in bands.items()))
    print(f"Amostras em full scale: {int(np.sum(np.abs(decoded) >= 1.0))}")

    # Verificações explícitas
    assert decoded.shape == (N, 2) and SR == 44100
    assert abs(peak_db - TARGET_PEAK_DB) < 0.015, peak_db
    assert 0.80 < corr < 0.975, corr
    assert int(np.sum(np.abs(decoded) >= 1.0)) == 0
    assert tail_20ms < -45.0, tail_20ms
    assert bands[">6.5k"] < 0.25, bands
    print("OK — pico, duração, canais, brilho e cauda dentro do alvo.")


if __name__ == "__main__":
    main()
