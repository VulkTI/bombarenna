#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — assinatura sonora de seleção do BOT NÍVEL MÉDIO.

Degrau do meio da escada Fácil → Médio → Difícil, irmão de `sel_bot_facil.ogg`
(duas notas de marimba C5 → E5, 0,320 s, leve e saltitante). Mantém o mesmo
timbre de marimba/pluck arredondado, mas com andamento mais cadenciado
(142 ms entre as notas, contra 118 ms do Fácil) e um degrau mais encorpado.

Fonte procedural, determinística e reprodutível (numpy + soundfile; tudo
sintetizado do zero, sem samples). Gera SOMENTE `sel_bot_medio.ogg` na pasta
deste script:

    OGG Vorbis, 44,1 kHz, ESTÉREO, 0,380 s (16 758 amostras),
    pico decodificado em −6,0 dBFS, sem clipping, começo e fim limpos.

Comando (nesta pasta):
    py gerar_sel_bot_medio.py

Receita sonora
--------------
1. MOTIVO — duas notas em quinta justa ascendente, G4 (392,00 Hz) → D5
   (587,33 Hz): firme e equilibrado, um passo mais grave e "cheio" que o
   Fácil (C5 → E5) e mais leve/agudo que o Difícil. A primeira nota entra em
   0,008 s (velocidade 0,88) e a segunda em 0,150 s (velocidade 1,00), com
   ataque macio em cosseno elevado de 8 ms. G4 fica um pouco à esquerda
   (pan −0,14) e D5 um pouco à direita (+0,14), como no Fácil (−0,15/+0,15).
2. MARIMBA/PLUCK ARREDONDADO — som aditivo no mesmo parentesco do Fácil:
   fundamental dominante + 2f/3f de calor e definição + 4f (o "toc" de barra
   de marimba, que decai rápido) + 5f/6f bem suaves (máximo em 3,52 kHz).
   Em relação ao Fácil, os parciais de calor sobem um pouco e o fundamental
   decai mais devagar (τ ≈ 0,088 s / 0,102 s, com a nota final mais cheia),
   deixando o som encorpado sem escurecer nem turvar.
3. CORPO DE MADEIRA — camada leve uma oitava abaixo de cada nota (G3 196 Hz /
   D4 293,67 Hz): fundamental macia com par desafinado em ±3 cents aberto
   de leve em L/R, mais um toque discreto da quinta (3·f_corpo = D5/A5) e
   decaimento ~12% mais curto que o da nota. É o "corpo" que falta ao Fácil,
   ainda longe do peso grave do Difícil.
4. BAQUE FILTRADO — baqueta macia em ruído 650–2 600 Hz (≈ 5 ms, bem
   discreta, como no Fácil) somada a um baque de madeira em ruído
   150–650 Hz (≈ 15 ms), ambos normalizados e aplicados sob o ataque suave.
5. REFLEXÕES CURTAS — quatro primeiras reflexões de "caixinha de madeira"
   (13 / 23 / 37 / 53 ms, ganhos 0,075 / 0,048 / 0,028 / 0,014, alternando
   canais, cada uma com passa-baixas próprio). Dão largura e profundidade
   sem alongar nem lavar o som em cliques repetidos.
6. MASTER — passa-altas 85 Hz (tira subgrave; preserva o corpo em G3/D4),
   passa-baixas 5,4 kHz (2ª ordem, fase zero; nada áspero acima de ~6 kHz),
   micro-fade de entrada de 1,5 ms, fade-out de 68 ms em cosseno elevado e
   endpoints em zero. A codificação OGG Vorbis é iterada com ajuste fino do
   ganho pré-encode até o pico DECODIFICADO cair em −6,0 dBFS.
"""
from __future__ import annotations

from pathlib import Path
import sys

import numpy as np
import soundfile as sf

# ---------------------------------------------------------------------------
# Parâmetros principais
# ---------------------------------------------------------------------------
SR = 44100
DURATION = 0.380                       # s (faixa pedida: ~0,36–0,42 s)
FRAMES = int(round(SR * DURATION))     # 16 758 amostras exatas
PEAK_DB = -6.0                         # pico decodificado alvo, dBFS
OGG_COMPRESSION = 0.05                 # libsndfile: 0.05 = qualidade máxima (degraus de pico finos)
NOISE_SEED = 20270101                  # semente fixa (mesma família dos bots)
OUT_NAME = "sel_bot_medio.ogg"

# Notas: (nome, Hz, início s, velocidade, tau s, pan -1..1)
# G4 = 392,00 Hz e D5 = 587,33 Hz: quinta justa ascendente.
NOTES = [
    ("G4", 392.00, 0.008, 0.88, 0.088, -0.14),
    ("D5", 587.33, 0.150, 1.00, 0.102, +0.14),
]
ATTACK = 0.008                         # ataque macio em cosseno elevado, s
FADE_IN = 0.0015                       # micro-fade de entrada, s
FADE_OUT = 0.068                       # fade final em cosseno elevado, s

# Parciais da marimba/pluck: (razão, amplitude relativa, multiplicador de tau)
# Mesmo parentesco do Fácil: 1f corpo; 2f/3f calor e definição; 4f modo de
# barra (o "toc" de madeira, decai rápido); 5f/6f brilho curto e macio.
PARTIALS = [
    (1.0, 1.000, 1.00),                # fundamental (corpo da nota)
    (2.0, 0.260, 0.62),                # oitava: calor/pluck arredondado
    (3.0, 0.130, 0.44),                # leve definição
    (4.0, 0.330, 0.36),                # modo de barra de marimba, decai rápido
    (5.0, 0.115, 0.26),                # brilho curto de pluck
    (6.0, 0.045, 0.19),                # último toque de madeira
]

# Baqueta macia (ruído filtrado), no espírito do Fácil
MALLET_GAIN = 0.055
MALLET_TAU = 0.0050
MALLET_BAND = (650.0, 2600.0)

# Corpo de madeira (uma oitava abaixo da nota)
BODY_GAIN = 0.260                      # nível relativo ao fundamental da nota
BODY_TAU_SCALE = 0.88                  # decai um pouco mais rápido que a nota
BODY_DETUNE_CENTS = 3.0                # par desafinado L/R (batimento lento)
BODY_FIFTH_GAIN = 0.075                # toque discreto de 1,5·f (= quinta acima)

# Baque de madeira filtrado (ruído grave/médio curto)
THUMP_GAIN = 0.075
THUMP_TAU = 0.015
THUMP_BAND = (150.0, 650.0)

# Reflexões curtas: (atraso ms, ganho, "cross"/"same", passa-baixas Hz)
REFLECTIONS = [
    (13.0, 0.075, "cross", 3400.0),
    (23.0, 0.048, "same", 2900.0),
    (37.0, 0.028, "cross", 2500.0),
    (53.0, 0.014, "same", 2200.0),
]

# Filtros de segurança no master (fase zero, como no Fácil)
MASTER_HIGHPASS_HZ = 85.0              # tira subgrave, preserva G3/D4
MASTER_LOWPASS_HZ = 5400.0             # garante ausência de agudos cortantes


# ---------------------------------------------------------------------------
# Utilitários de DSP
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
    """Panning de potência constante: pan=-1 esquerda, 0 centro, +1 direita."""
    theta = (float(np.clip(pan, -1.0, 1.0)) + 1.0) * (np.pi / 4.0)
    return float(np.cos(theta)), float(np.sin(theta))


def raise_cosine(n: int) -> np.ndarray:
    """Rampa 0 -> 1 em cosseno elevado com n amostras."""
    if n <= 0:
        return np.zeros(0, dtype=np.float64)
    k = np.arange(n, dtype=np.float64)
    return 0.5 - 0.5 * np.cos(np.pi * k / float(n))


def shaped_noise(n: int, rng: np.random.Generator, lo: float, hi: float,
                 order: int = 3) -> np.ndarray:
    """Ruído branco filtrado em banda lo–hi (Butterworth fase zero), pico unitário."""
    raw = rng.standard_normal(n)
    freqs = np.fft.rfftfreq(n, d=1.0 / SR)
    mask = 1.0 / np.sqrt(1.0 + (lo / np.maximum(freqs, 1e-9)) ** (2 * order))
    mask *= 1.0 / np.sqrt(1.0 + (freqs / hi) ** (2 * order))
    noise = np.fft.irfft(np.fft.rfft(raw) * mask, n=n)
    peak = float(np.max(np.abs(noise)))
    return noise / peak if peak > 0 else noise


def add_panned(dst: np.ndarray, sig: np.ndarray, start_s: float,
               pan: float, gain: float = 1.0) -> None:
    """Soma um bloco mono (n,) em dst (N,2) a partir de start_s, com pan constante."""
    i0 = int(round(start_s * SR))
    if i0 >= len(dst):
        return
    n = min(len(sig), len(dst) - i0)
    if n <= 0:
        return
    gl, gr = pan_gains(pan)
    dst[i0:i0 + n, 0] += gain * gl * sig[:n]
    dst[i0:i0 + n, 1] += gain * gr * sig[:n]


# ---------------------------------------------------------------------------
# Notas: marimba/pluck + corpo de madeira + baques filtrados
# ---------------------------------------------------------------------------
def render_note(freq: float, start: float, velocity: float, tau: float,
                pan: float, pan_sign: int, rng: np.random.Generator) -> np.ndarray:
    """Renderiza uma nota completa (marimba + corpo + baques) como matriz (FRAMES, 2)."""
    out = np.zeros((FRAMES, 2), dtype=np.float64)
    i0 = int(round(start * SR))
    n = FRAMES - i0
    t = np.arange(n, dtype=np.float64) / SR

    # -- 1) Marimba/pluck arredondado (parciais aditivas, fase zero) ----------
    mono = np.zeros(n, dtype=np.float64)
    for ratio, amp, tau_scale in PARTIALS:
        f = freq * ratio
        if f >= 0.45 * SR:
            continue
        mono += amp * np.sin(2.0 * np.pi * f * t) * np.exp(-t / (tau * tau_scale))

    # -- 2) Baqueta macia + baque de madeira filtrado -------------------------
    noise = shaped_noise(n, rng, MALLET_BAND[0], MALLET_BAND[1], order=3)
    env_m = np.exp(-t / MALLET_TAU)
    n_rise = max(2, int(round(0.002 * SR)))
    env_m[:n_rise] *= raise_cosine(n_rise)
    mono += MALLET_GAIN * noise * env_m

    thump = shaped_noise(n, rng, THUMP_BAND[0], THUMP_BAND[1], order=3)
    env_t = np.exp(-t / THUMP_TAU)
    n_rise_t = max(2, int(round(0.003 * SR)))
    env_t[:n_rise_t] *= raise_cosine(n_rise_t)
    mono += THUMP_GAIN * thump * env_t

    # -- 3) Ataque macio comum a todas as camadas secas ----------------------
    n_att = max(2, int(round(ATTACK * SR)))
    att = np.ones(n, dtype=np.float64)
    att[:n_att] = raise_cosine(n_att)
    mono *= att

    gl, gr = pan_gains(pan)
    out[i0:, 0] += velocity * gl * mono
    out[i0:, 1] += velocity * gr * mono

    # -- 4) Corpo de madeira (uma oitava abaixo, leve e com largura) ----------
    fb = 0.5 * freq
    tau_b = tau * BODY_TAU_SCALE
    body_env = att * np.exp(-t / tau_b)

    # Fundamental do corpo, centrada (dá peso e calor sem puxar o pan da nota)
    g_l, g_r = pan_gains(0.0)
    body_center = np.sin(2.0 * np.pi * fb * t + 0.20) * body_env
    out[i0:, 0] += velocity * BODY_GAIN * 0.85 * g_l * body_center
    out[i0:, 1] += velocity * BODY_GAIN * 0.85 * g_r * body_center

    # Par desafinado ±3 cents, em lados opostos: batimento lento e largura
    for sign, pan_b, ph0 in ((-1, -0.22, 0.95), (+1, +0.22, 2.25)):
        f_d = fb * 2.0 ** (sign * BODY_DETUNE_CENTS / 1200.0)
        env_d = att * np.exp(-t / (tau_b * 0.94))
        sig_d = np.sin(2.0 * np.pi * f_d * t + ph0) * env_d
        gl, gr = pan_gains(pan_b)
        out[i0:, 0] += velocity * BODY_GAIN * 0.24 * gl * sig_d
        out[i0:, 1] += velocity * BODY_GAIN * 0.24 * gr * sig_d

    # Toque discreto da quinta do corpo (1,5·f = D5/A5): ressonância doce
    env_f = att * np.exp(-t / (tau_b * 0.55))
    sig_f = np.sin(2.0 * np.pi * 1.5 * freq * t + 1.05) * env_f
    gl, gr = pan_gains(-0.10 * pan_sign)
    out[i0:, 0] += velocity * BODY_GAIN * BODY_FIFTH_GAIN * gl * sig_f
    out[i0:, 1] += velocity * BODY_GAIN * BODY_FIFTH_GAIN * gr * sig_f

    return out


def add_reflections(dry: np.ndarray) -> np.ndarray:
    """Soma primeiras reflexões bem discretas (lowpass + atraso + cross/same)."""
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


def build_mix() -> tuple[np.ndarray, dict]:
    """Constrói o mix estéreo em escala arbitrária (normalizado depois)."""
    rng_master = np.random.default_rng(NOISE_SEED)
    dry = np.zeros((FRAMES, 2), dtype=np.float64)
    for i, (name, freq, start, vel, tau, pan) in enumerate(NOTES):
        rng = np.random.default_rng(rng_master.integers(0, 2**32 - 1))
        pan_sign = -1 if pan < 0 else (1 if pan > 0 else (1 if i % 2 == 0 else -1))
        dry += render_note(freq, start, vel, tau, pan, pan_sign, rng)

    reflections = add_reflections(dry)
    mix = dry + reflections

    # Filtros de segurança: sem subgrave e sem agudos cortantes.
    mix = fft_filter(mix, lowcut=MASTER_HIGHPASS_HZ, highcut=MASTER_LOWPASS_HZ, order=2)

    # Fade de saída em cosseno elevado + micro-fade de entrada (garante zero).
    n_fade_in = int(round(FADE_IN * SR))
    mix[:n_fade_in, :] *= raise_cosine(n_fade_in)[:, None]
    n_fade_out = int(round(FADE_OUT * SR))
    fade = 0.5 + 0.5 * np.cos(np.pi * np.arange(n_fade_out, dtype=np.float64) / (n_fade_out - 1))
    mix[-n_fade_out:, :] *= fade[:, None]

    # Remove DC residual (o highpass já cuida; isto é apenas garantia).
    mix -= np.mean(mix, axis=0, keepdims=True)
    mix[0, :] = 0.0
    mix[-1, :] = 0.0

    meta = {
        "duration": FRAMES / SR,
        "dry_pcm": rms_db(dry),
        "reflections_pcm": rms_db(reflections),
        "dry_peak": float(np.max(np.abs(dry))),
        "reflections_peak": float(np.max(np.abs(reflections))),
    }
    return mix, meta


def rms_db(x: np.ndarray) -> float:
    return 20.0 * np.log10(max(float(np.sqrt(np.mean(x * x))), 1e-15))


def peak_db(data: np.ndarray) -> float:
    p = float(np.max(np.abs(data)))
    return 20.0 * np.log10(max(p, 1e-15))


# ---------------------------------------------------------------------------
# Codificação OGG com pico decodificado exato
# ---------------------------------------------------------------------------
def write_ogg(path: Path, data: np.ndarray) -> None:
    """Escreve OGG Vorbis 44,1 kHz estéreo em blocos pequenos (seguro no Windows)."""
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2, format="OGG",
                      subtype="VORBIS", compression_level=OGG_COMPRESSION) as fh:
        for i in range(0, data.shape[0], 4096):
            fh.write(data[i:i + 4096])


def encode_to_target(mix: np.ndarray, out_path: Path) -> tuple[float, float]:
    """Ajusta iterativamente o ganho antes do Vorbis até o pico DECODIFICADO
    ficar em PEAK_DB (−6,000 dBFS).

    O ganho nominal (que deixaria o PCM pré-encode exatamente em −6,000 dBFS)
    não basta: o codificador Vorbis altera o pico em alguns centésimos de dB
    e o quantiza em degraus. Por isso o ganho é reavaliado em duas malhas,
    sempre codificando, decodificando e medindo o pico:
      1. malha grossa de −0,150 a +0,050 dB em passos de 0,005 dB;
      2. malha fina de ±0,006 dB em passos de 0,001 dB em torno do melhor.
    O candidato mais próximo de −6,000 dBFS (em empate, o que não ultrapassa
    o alvo) é regravado no arquivo final e conferido mais uma vez.
    """
    target = 10.0 ** (PEAK_DB / 20.0)
    nominal = target / float(np.max(np.abs(mix)))
    nominal_db = 20.0 * np.log10(nominal)

    results: dict[int, tuple[float, float]] = {}  # milésimos de dB -> (ganho, pico dBFS)

    def evaluate(offset_mdb: int) -> tuple[float, float]:
        """Codifica/decodifica com ganho = nominal + offset_mdb/1000 dB e mede o pico."""
        if offset_mdb not in results:
            g = 10.0 ** ((nominal_db + offset_mdb / 1000.0) / 20.0)
            write_ogg(out_path, mix * g)
            dec, sr = sf.read(str(out_path), dtype="float64", always_2d=True)
            if sr != SR or dec.shape[1] != 2 or dec.shape[0] != FRAMES:
                raise RuntimeError(f"OGG inesperado: sr={sr}, canais={dec.shape[1]}, "
                                   f"amostras={dec.shape[0]}")
            results[offset_mdb] = (g, peak_db(dec))
        return results[offset_mdb]

    def score(offset_mdb: int) -> tuple[float, float]:
        _, pdb = results[offset_mdb]
        err = abs(pdb - PEAK_DB)
        # Pequena preferência por não ultrapassar o alvo em caso de empate.
        return err + (0.0005 if pdb > PEAK_DB + 1e-9 else 0.0), err

    # 1) malha grossa: −0,150 .. +0,050 dB, passo 0,005 dB
    for offset_mdb in range(-150, 51, 5):
        evaluate(offset_mdb)
    coarse_best = min(results, key=score)

    # 2) malha fina: ±0,006 dB em torno do melhor, passo 0,001 dB
    for offset_mdb in range(coarse_best - 6, coarse_best + 7):
        evaluate(offset_mdb)
    best_mdb = min(results, key=score)

    # 3) regrava o melhor candidato e confere o pico decodificado final
    best_gain = results[best_mdb][0]
    write_ogg(out_path, mix * best_gain)
    dec, sr = sf.read(str(out_path), dtype="float64", always_2d=True)
    final_peak = peak_db(dec)
    assert abs(final_peak - results[best_mdb][1]) < 1e-6, "codificação não determinística"
    return best_gain, final_peak


# ---------------------------------------------------------------------------
# Diagnóstico e validação
# ---------------------------------------------------------------------------
def band_shares(x: np.ndarray) -> dict[str, float]:
    """% da energia (L²+R²) por faixa, com o corte explícito em 6 kHz e 7 kHz."""
    spec_l = np.abs(np.fft.rfft(x[:, 0])) ** 2
    spec_r = np.abs(np.fft.rfft(x[:, 1])) ** 2
    spec = spec_l + spec_r
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    total = float(np.sum(spec)) + 1e-30
    edges = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 6000),
             (6000, 7000), (7000, SR / 2 + 1)]
    names = ["sub<60", "bass60-250", "lowmid250-500", "mid500-2k",
             "highmid2k-6k", "6k-7k", ">7k"]
    return {n: 100.0 * float(np.sum(spec[(f >= a) & (f < b)])) / total
            for n, (a, b) in zip(names, edges)}


def main() -> int:
    here = Path(__file__).resolve().parent
    out_path = here / OUT_NAME

    mix, meta = build_mix()
    gain, final_peak = encode_to_target(mix, out_path)
    dec, sr = sf.read(str(out_path), dtype="float64", always_2d=True)
    info = sf.info(str(out_path))

    dur = dec.shape[0] / float(sr)
    rms = rms_db(dec)
    peak = float(np.max(np.abs(dec)))
    corr = float(np.corrcoef(dec[:, 0], dec[:, 1])[0, 1])
    head_abs = float(np.max(np.abs(dec[:8])))
    tail_abs = float(np.max(np.abs(dec[-8:])))
    head_5ms = rms_db(dec[:int(0.005 * SR), :])
    last_20ms = rms_db(dec[-int(0.020 * SR):, :])
    last_50ms = rms_db(dec[-int(0.050 * SR):, :])
    bands = band_shares(dec)
    gain_db = 20.0 * np.log10(gain)

    # Sanidades objetivas do entregável
    assert info.format == "OGG" and info.subtype == "VORBIS", (info.format, info.subtype)
    assert sr == 44100 and dec.shape[1] == 2, "formato precisa ser 44,1 kHz estéreo"
    assert dec.shape[0] == FRAMES, f"amostras {dec.shape[0]} != {FRAMES}"
    assert 0.36 <= dur <= 0.42, f"duração fora da faixa: {dur:.3f}s"
    assert abs(final_peak - PEAK_DB) <= 0.01, f"pico {final_peak:.3f} dBFS fora do alvo"
    assert peak < 1.0 and int(np.sum(np.abs(dec) >= 1.0)) == 0, "clipping"
    assert head_abs < 1e-3, "início sujo"
    assert tail_abs < 2e-3, "fim sujo"
    assert last_20ms < -35.0, f"cauda alta: {last_20ms:.2f} dBFS"
    assert bands["6k-7k"] + bands[">7k"] < 1.0, bands
    assert corr > 0.75, corr

    print("=== BOT MÉDIO — sel_bot_medio.ogg ===")
    print(f"[OK] {out_path}")
    print(f"     {info.format}/{info.subtype}, {sr} Hz, {dec.shape[1]} canais, "
          f"{dec.shape[0]} amostras, {dur:.4f} s")
    print(f"     ganho de encode {gain_db:+.4f} dB | pico decodificado {final_peak:.4f} dBFS "
          f"(amostra {peak:.6f})")
    print(f"     RMS {rms:.3f} dBFS | crista {final_peak - rms:.3f} dB | "
          f"correlação L/R {corr:.4f} | DC {float(np.mean(dec)):+.2e}")
    print(f"     RMS primeiros 5 ms {head_5ms:.2f} dBFS | últimos 20 ms {last_20ms:.2f} dBFS | "
          f"últimos 50 ms {last_50ms:.2f} dBFS")
    print(f"     início max |x| (8 amostras) {head_abs:.3e} | fim max |x| (8 amostras) {tail_abs:.3e} | "
          f"full scale {int(np.sum(np.abs(dec) >= 1.0))}")
    print(f"     mix pré-master: seco RMS {meta['dry_pcm']:.2f} (pico {meta['dry_peak']:.3f}) | "
          f"reflexões RMS {meta['reflections_pcm']:.2f} (pico {meta['reflections_peak']:.3f})")
    print("     energia por faixa (%): " + " | ".join(f"{k}={v:.3f}" for k, v in bands.items()))
    print("OK — duração, canais, pico, cauda, brilho e estereofonia dentro do alvo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
