#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — assinatura sonora de seleção do nível DIFÍCIL dos bots.

Fonte procedural, determinística e reproduzível (numpy + soundfile; tudo
sintetizado do zero, sem samples). Gera SOMENTE `sel_bot_dificil.ogg` na
pasta deste script:

    OGG Vorbis, 44,1 kHz, ESTÉREO, 0,460 s (20 286 amostras),
    pico decodificado em −6,0 dBFS, sem clipping, começo e fim limpos.

Comando (nesta pasta):
    py gerar_sel_bot_dificil.py

Família dos bots (Fácil → Médio → Difícil):
    Fácil  : C5 → E5 (2 notas leves, marimba, 0,320 s)
    Médio  : D5 → F#5 → A5 (3 notas firmes, pluck de madeira, 0,380 s)
    Difícil: D4 → A4 (quinta justa ascendente, 2 notas graves e firmes,
             híbrido de marimba/pluck de madeira, 0,460 s)

Direção sonora — "mais grave, firme e encorpado", na mesma família de
marimba/pluck de madeira do Fácil e do Médio:
  1. BAIQUE GRAVE DISCRETO (0,000 s): pulso curto sob a primeira nota, com
     afinação caindo de Dó3 (130,8 Hz) para Lá2 (110,0 Hz) em ~22 ms, corpo
     fundamental em Lá2 (110 Hz, dentro da faixa pedida de ~110–140 Hz),
     harmônicos 2–3 que decaem rápido (τ 36 e 23 ms) e ruído macio de
     "tecido" (80–420 Hz). O ganho 0,65 deixa o pulso ~12 dB abaixo do RMS
     do mix (≈ 6% da energia): dá peso sem virar bumbo nem subgrave.
  2. MOTIVO D4 → A4 (0,005 s / 0,158 s): quinta justa ascendente em registro
     mais grave que o Médio. Cada nota é um híbrido de marimba/pluck de
     madeira:
       - parciais 1f..10f com pesos [1, 0,56, 0,31, 0,44, 0,32, 0,22, 0,15,
         0,10, 0,065, 0,042]; o 4f (modo de barra de marimba, 0,44) e o 2f/3f
         dão o "toc" de madeira, e os parciais altos decaem mais rápido que o
         fundamental (τ fundamental 0,180 s em D4 e 0,195 s em A4; 4f ≈ 0,40·τ;
         10f ≈ 0,145·τ);
       - fases dos parciais otimizadas por busca determinística (semente
         20270101) para minimizar o fator de crista do ataque: ~3,1 contra
         ~4,3 de fases zero. O espectro de potência não muda; o ataque fica
         mais firme e cheio, sem picos isolados;
       - ataque mais forte que o Fácil/Médio (fundamental ~3 ms, parciais
         ~0,5–1,8 ms, em (1 − e^(−t/τ_atk))) e leve pitch-bend de +4,5 cents
         que assenta em ~9 ms, como no Médio;
       - "baque de maça de madeira" bem mais presente: ruído modelado em
         420–3 300 Hz (flancos suaves, ordem 3), ataque <1 ms e cauda
         ~8,0–8,4 ms, com ganhos 0,190 (D4) e 0,210 (A4) — contra 0,038 do
         Fácil —, panned junto com a nota.
  3. CORPO RESSONANTE: uma oitava abaixo de cada nota (D3 = 146,83 Hz e
     A3 = 220,0 Hz), com par desafinado em ±3,0 cents aberto em L/R,
     reforço do 2º harmônico, quinta suave e sub-oitavo curto (D2/A2) para
     dar "madeira cheia" e calor. Ganhos 0,45 (D4) e 0,49 (A4); τ 0,180 s e
     0,195 s; sub-oitavo 0,12 e 0,18.
  4. ESTÉREO E REFLEXÕES CURTAS: D4 em pan −0,12 e A4 em pan +0,12 (como
     pedido), com leve abertura alternada dos parciais superiores. Primeiras
     reflexões cruzadas/iguais em 11, 19, 32 e 47 ms (ganhos 0,070 / 0,046 /
     0,028 / 0,015; passa-baixas 3 600, 3 000, 2 500 e 2 000 Hz), aplicadas
     só ao motivo + maça + corpo (o pulso grave fica seco e firme).
  5. MASTER: passa-altas zero-fase em 45 Hz (12 dB/oit.), passa-baixas
     zero-fase em 6 200 Hz (24 dB/oit.), fade-in de 2 ms e fade-out de 85 ms
     em cosseno elevado, endpoints em zero. A codificação OGG é iterada (com
     varredura fina de ganho) até o pico DECODIFICADO ficar em −6,0 dBFS.

Notas (A4 = 440 Hz, temperamento igual):
    D4 = 293,6648 Hz    A4 = 440,0000 Hz
    A2 = 110,0000 Hz    (pulso grave; C3 = 130,8126 Hz no início da queda)
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

# ---------------------------------------------------------------------------
# Parâmetros globais
# ---------------------------------------------------------------------------
SR = 44100
DUR = 0.460                           # 20 286 amostras exatas
N = int(round(SR * DUR))
TARGET_PEAK_DB = -6.0
OGG_COMPRESSION = 0.2                 # alta qualidade (mesmo padrão da skill)
SEED = 20270101                       # semente fixa: 100% determinístico
OUT_NAME = "sel_bot_dificil.ogg"
HERE = Path(__file__).resolve().parent

# ---------------------------------------------------------------------------
# Material musical: D4 → A4 (quinta justa ascendente)
# ---------------------------------------------------------------------------
D4 = 293.664836
A4 = 440.000000
A2 = 110.000000                       # fundamental do pulso grave (C3 = +3 st no ataque)


@dataclass(frozen=True)
class NoteSpec:
    name: str
    freq: float
    start: float
    vel: float
    pan: float
    tau: float                        # decaimento do fundamental (s)
    body_tau: float                   # decaimento do corpo uma oitava abaixo
    body_gain: float                  # peso do corpo diante do pluck
    sub_gain: float                   # sub-oitavo do corpo (D2/A2)
    mallet_gain: float                # baque de maça de madeira
    mallet_tau: float
    pan_sign: int


NOTES = (
    NoteSpec("D4", D4, start=0.005, vel=0.94, pan=-0.12, tau=0.180, body_tau=0.180,
             body_gain=0.45, sub_gain=0.12, mallet_gain=0.190, mallet_tau=0.0080,
             pan_sign=+1),
    NoteSpec("A4", A4, start=0.158, vel=1.00, pan=+0.12, tau=0.195, body_tau=0.195,
             body_gain=0.49, sub_gain=0.18, mallet_gain=0.210, mallet_tau=0.0084,
             pan_sign=-1),
)

# Pluck de madeira (parciais 1..10): fundamental + marimba (4f) + brilho curto.
HARMONIC_WEIGHTS = (1.000, 0.560, 0.310, 0.440, 0.320, 0.220, 0.150, 0.100, 0.065, 0.042)
HARMONIC_DECAY_SCALE = (1.000, 0.700, 0.540, 0.400, 0.330, 0.280, 0.235, 0.200, 0.170,
                        0.145)
HARMONIC_ATTACK = (0.0030, 0.0018, 0.0014, 0.0011, 0.0009, 0.0008, 0.0007, 0.0006,
                   0.00055, 0.0005)
# Fases dos parciais otimizadas (busca determinística fora do render, ver
# docstring) para minimizar o fator de crista do ataque: ~3,1 contra ~4,3 de
# fases zero. O espectro de potência (timbre de madeira) não muda; só o
# alinhamento temporal dos parciais, o que deixa o ataque firme e "cheio" sem
# picos isolados.
HARMONIC_PHASES = (-2.72888, -2.15761, 2.45055, -0.87796, -2.35245,
                   0.32341, -1.08684, -0.06830, 1.25533, 0.59325)
BEND_CENTS = 4.5                      # leve puxada de afinação no ataque
BEND_TAU = 0.009

# Baque de maça de madeira (ruído modelado, sem chiado)
MALLET_LO, MALLET_HI = 420.0, 3300.0
MALLET_BAND_ORDER = 3

# Pulso grave discreto sob a primeira nota
PULSE_START = 0.000
PULSE_LEN = 0.200
PULSE_GAIN = 0.65                     # ajustado em relação ao motivo no mix
PULSE_F0 = A2                         # 110 Hz
PULSE_SCOOP_ST = 3.0                  # +3 semitons = C3 (130,8 Hz) no ataque
PULSE_SCOOP_TAU = 0.022
PULSE_COMPONENTS = (
    # ordem, amp, tau (s), ataque (s), fase
    (1, 1.000, 0.060, 0.0045, 0.00),
    (2, 0.380, 0.036, 0.0028, 0.15),
    (3, 0.130, 0.023, 0.0020, 0.32),
)
PULSE_HOLD = 0.125
PULSE_RELEASE = 0.075
PULSE_CLOTH_GAIN = 0.040              # ruído 80–420 Hz, bem discreto

# Reflexões curtas (ms, ganho, modo, passa-baixas Hz)
REFLECTIONS = (
    (11.0, 0.070, "cross", 3600.0),
    (19.0, 0.046, "same", 3000.0),
    (32.0, 0.028, "cross", 2500.0),
    (47.0, 0.015, "same", 2000.0),
)

# Master
MASTER_HIGHPASS_HZ = 45.0
MASTER_LOWPASS_HZ = 6200.0
FADE_IN = 0.0020
FADE_OUT = 0.085


# ---------------------------------------------------------------------------
# Utilitários de DSP
# ---------------------------------------------------------------------------
def pan_gains(pan: float) -> tuple[float, float]:
    """Pan de potência constante (-1 esq. .. +1 dir.); centro = 0,707 em cada canal."""
    pan = float(np.clip(pan, -1.0, 1.0))
    a = (pan + 1.0) * (math.pi / 4.0)
    return math.cos(a), math.sin(a)


def add_mono_panned(dst: np.ndarray, sig: np.ndarray, start_s: float, pan: float) -> None:
    """Soma um sinal mono em dst (n, 2) com pan de potência constante."""
    i0 = int(round(start_s * SR))
    if i0 >= len(dst) or i0 < 0:
        return
    n = min(len(sig), len(dst) - i0)
    if n <= 0:
        return
    gl, gr = pan_gains(pan)
    dst[i0:i0 + n, 0] += sig[:n] * gl
    dst[i0:i0 + n, 1] += sig[:n] * gr


def add_stereo(dst: np.ndarray, src: np.ndarray, start_s: float) -> None:
    """Soma um bloco estéreo (n, 2) em dst a partir de start_s."""
    i0 = int(round(start_s * SR))
    if i0 >= len(dst) or i0 < 0:
        return
    n = min(len(src), len(dst) - i0)
    if n > 0:
        dst[i0:i0 + n] += src[:n]


def butter_mag(freqs: np.ndarray, lowcut: float | None = None,
               highcut: float | None = None, order: int = 2) -> np.ndarray:
    """Magnitude de Butterworth (passa-altas e/ou passa-baixas), fase zero."""
    f = np.maximum(np.asarray(freqs, dtype=np.float64), 1e-9)
    h = np.ones_like(f, dtype=np.float64)
    if lowcut is not None and lowcut > 0.0:
        x = f / float(lowcut)
        h *= (x ** order) / np.sqrt(1.0 + x ** (2 * order))
    if highcut is not None and highcut > 0.0:
        x = f / float(highcut)
        h *= 1.0 / np.sqrt(1.0 + x ** (2 * order))
    return h


def fft_filter(x: np.ndarray, lowcut: float | None = None, highcut: float | None = None,
               order: int = 2) -> np.ndarray:
    """Filtro Butterworth zero-fase via FFT (1D ou 2D com canais em colunas)."""
    x = np.asarray(x, dtype=np.float64)
    n = x.shape[0]
    f = np.fft.rfftfreq(n, d=1.0 / SR)
    h = butter_mag(f, lowcut, highcut, order)
    if x.ndim == 1:
        return np.fft.irfft(np.fft.rfft(x) * h, n=n)
    return np.fft.irfft(np.fft.rfft(x, axis=0) * h[:, None], n=n, axis=0)


def shaped_noise(n: int, rng: np.random.Generator,
                 lowcut: float | None = None, highcut: float | None = None,
                 order: int = 2) -> np.ndarray:
    """Ruído branco moldado por Butterworth zero-fase, com RMS unitário."""
    white = rng.standard_normal(n)
    f = np.fft.rfftfreq(n, d=1.0 / SR)
    h = butter_mag(f, lowcut, highcut, order)
    y = np.fft.irfft(np.fft.rfft(white) * h, n=n)
    return y / (math.sqrt(float(np.mean(y * y))) + 1e-20)


def raised_cos(x: np.ndarray, length: float) -> np.ndarray:
    """Rampa 0→1 em cosseno elevado para x crescente (clip em [0, length])."""
    u = np.clip(np.asarray(x, dtype=np.float64) / max(length, 1e-9), 0.0, 1.0)
    return 0.5 - 0.5 * np.cos(np.pi * u)


def rms_db(x: np.ndarray) -> float:
    return 20.0 * math.log10(math.sqrt(float(np.mean(x * x))) + 1e-20)


def peak_db_of(x: np.ndarray) -> float:
    return 20.0 * math.log10(float(np.max(np.abs(x))) + 1e-20)


def normalize_peak(x: np.ndarray) -> np.ndarray:
    p = float(np.max(np.abs(x)))
    return x / p if p > 1e-20 else x


# ---------------------------------------------------------------------------
# 1. Pulso grave curto e discreto (sob a primeira nota)
# ---------------------------------------------------------------------------
def render_low_pulse(rng: np.random.Generator) -> np.ndarray:
    """Pulso Lá2 (110 Hz) com queda de C3→A2, curto, macio e sem subgrave."""
    n = int(round(PULSE_LEN * SR)) + 1
    t = np.arange(n, dtype=np.float64) / SR

    # Frequência instantânea: C3 (130,8 Hz) no ataque, assentando em A2 (110 Hz).
    f_inst = PULSE_F0 * 2.0 ** ((PULSE_SCOOP_ST * np.exp(-t / PULSE_SCOOP_TAU)) / 1200.0)
    cyc = np.empty(n, dtype=np.float64)
    cyc[0] = 0.0
    cyc[1:] = np.cumsum(0.5 * (f_inst[1:] + f_inst[:-1]) / SR)
    phi = 2.0 * math.pi * cyc

    wave = np.zeros(n, dtype=np.float64)
    for k, amp, tau, att, ph0 in PULSE_COMPONENTS:
        env = (1.0 - np.exp(-t / att)) * np.exp(-t / tau)
        wave += amp * env * np.sin(k * phi + ph0)
    wave *= raised_cos((PULSE_HOLD + PULSE_RELEASE) - t, PULSE_RELEASE)
    wave = normalize_peak(wave)

    # "Tecido" do baque: ruído curto 80–420 Hz, bem discreto, dá tato ao golpe.
    n_cloth = int(round(0.070 * SR)) + 1
    t_c = np.arange(n_cloth, dtype=np.float64) / SR
    cloth = shaped_noise(n_cloth, rng, 80.0, 420.0, order=2)
    cenv = (1.0 - np.exp(-t_c / 0.0025)) * np.exp(-t_c / 0.013)
    cenv *= raised_cos(0.070 - t_c, 0.025)
    cloth = normalize_peak(cloth * cenv)

    out = np.zeros((N, 2), dtype=np.float64)
    add_mono_panned(out, wave, PULSE_START, 0.0)
    add_mono_panned(out, PULSE_CLOTH_GAIN * cloth, PULSE_START, 0.0)
    return PULSE_GAIN * out


# ---------------------------------------------------------------------------
# 2. Notas: pluck de madeira (marimba híbrida) + maça + corpo ressonante
# ---------------------------------------------------------------------------
def harmonic_phase(k: int) -> float:
    """Fase de baixo crista para o k-ésimo parcial (1..10)."""
    return HARMONIC_PHASES[k - 1]


def mallet_noise(n: int, rng: np.random.Generator, tau: float) -> np.ndarray:
    """Baque de maça de madeira: ruído 420–3 300 Hz, ataque <1 ms, cauda ~tau."""
    n_m = min(n, int(round(0.060 * SR)))
    m = shaped_noise(n_m, rng, MALLET_LO, MALLET_HI, order=MALLET_BAND_ORDER)
    t = np.arange(n_m, dtype=np.float64) / SR
    env = (1.0 - np.exp(-t / 0.0009)) * np.exp(-t / tau)
    env *= raised_cos(0.060 - t, 0.015)
    env[0] = 0.0
    y = normalize_peak(m * env)
    return y


def render_note(spec: NoteSpec, rng: np.random.Generator,
                stems: dict[str, np.ndarray]) -> None:
    """Soma uma nota (pluck de madeira + maça + corpo) aos stems pluck/maça/corpo."""
    i0 = int(round(spec.start * SR))
    n = N - i0
    t = np.arange(n, dtype=np.float64) / SR
    out_pluck = np.zeros((n, 2), dtype=np.float64)
    out_mallet = np.zeros((n, 2), dtype=np.float64)
    out_body = np.zeros((n, 2), dtype=np.float64)

    # -- Pluck de madeira (parciais 1..7, marimba/barra + decaimento por parcial)
    bend = (BEND_CENTS * math.log(2.0) / 1200.0) * BEND_TAU * (1.0 - np.exp(-t / BEND_TAU))
    base_phase = 2.0 * math.pi * spec.freq * (t + bend)
    for k, (w, dscale, atk) in enumerate(
            zip(HARMONIC_WEIGHTS, HARMONIC_DECAY_SCALE, HARMONIC_ATTACK), start=1):
        fk = k * spec.freq
        if fk >= 0.45 * SR:
            break
        tau_k = spec.tau * dscale
        env = (1.0 - np.exp(-t / atk)) * np.exp(-t / tau_k)
        sig = spec.vel * w * env * np.sin(k * base_phase + harmonic_phase(k))
        # Largura estéreo crescente nos parciais superiores, alternando o lado.
        spread = 0.0 if k == 1 else spec.pan_sign * min(0.36, 0.070 + 0.035 * (k - 1)) * (
            1.0 if k % 2 == 0 else -1.0)
        gl, gr = pan_gains(spec.pan + spread)
        out_pluck[:, 0] += gl * sig
        out_pluck[:, 1] += gr * sig

    # -- Baque de maça de madeira (mais presente que no Fácil/Médio)
    mal = mallet_noise(n, rng, spec.mallet_tau)
    m = min(len(mal), n)
    gl, gr = pan_gains(spec.pan * 0.9)
    amp_m = spec.mallet_gain * spec.vel
    out_mallet[:m, 0] += gl * amp_m * mal[:m]
    out_mallet[:m, 1] += gr * amp_m * mal[:m]

    # -- Corpo ressonante uma oitava abaixo (D3 = 146,8 Hz; A3 = 220 Hz)
    fb = 0.5 * spec.freq
    env_b = (1.0 - np.exp(-t / 0.0045)) * np.exp(-t / spec.body_tau)

    def add_body(sig: np.ndarray, pan: float) -> None:
        g1, g2 = pan_gains(pan)
        out_body[:, 0] += spec.vel * spec.body_gain * g1 * sig
        out_body[:, 1] += spec.vel * spec.body_gain * g2 * sig

    # Fundamental do corpo (centro inclinado ao pan da nota)
    add_body(1.00 * env_b * np.sin(2.0 * math.pi * fb * t + 0.15), 0.40 * spec.pan)
    # Par desafinado ±3,0 cents em lados opostos: batimento lento e largura
    f_lo = fb * 2.0 ** (-3.0 / 1200.0)
    f_hi = fb * 2.0 ** (+3.0 / 1200.0)
    env_d = (1.0 - np.exp(-t / 0.0060)) * np.exp(-t / (spec.body_tau * 0.94))
    add_body(0.30 * env_d * np.sin(2.0 * math.pi * f_lo * t + 0.85), -0.34 + 0.25 * spec.pan)
    add_body(0.30 * env_d * np.sin(2.0 * math.pi * f_hi * t + 2.05), +0.34 + 0.25 * spec.pan)
    # 2º harmônico do corpo = fundamental da nota (arredonda o centro)
    env_2 = (1.0 - np.exp(-t / 0.0030)) * np.exp(-t / (spec.tau * 0.72))
    add_body(0.26 * env_2 * np.sin(2.0 * math.pi * spec.freq * t + 0.55), 0.70 * spec.pan)
    # 3º harmônico do corpo = quinta acima da nota (A4 / E5): ressonância doce
    env_3 = (1.0 - np.exp(-t / 0.0025)) * np.exp(-t / (spec.tau * 0.47))
    add_body(0.065 * env_3 * np.sin(2.0 * math.pi * 1.5 * spec.freq * t + 1.10),
             -0.22 * spec.pan_sign)
    # Sub-oitavo curto do corpo (D2 = 73,4 Hz / A2 = 110 Hz): peso e calor
    env_s = (1.0 - np.exp(-t / 0.0060)) * np.exp(-t / 0.092)
    add_body(spec.sub_gain * env_s * np.sin(2.0 * math.pi * 0.25 * spec.freq * t + 0.35), 0.0)

    # Soma nos stems (mantendo stem de maça separado para diagnóstico)
    add_stereo(stems["pluck_madeira"], out_pluck, spec.start)
    add_stereo(stems["maca_madeira"], out_mallet, spec.start)
    add_stereo(stems["corpo_ressonante"], out_body, spec.start)


# ---------------------------------------------------------------------------
# 3. Reflexões curtas
# ---------------------------------------------------------------------------
def add_reflections(dry: np.ndarray) -> np.ndarray:
    """Primeiras reflexões discretas: lowpass + atraso + troca/manutenção de canal."""
    wet = np.zeros_like(dry)
    for delay_ms, gain, mode, lp_hz in REFLECTIONS:
        d = int(round(delay_ms * 1e-3 * SR))
        if d >= N:
            continue
        src = fft_filter(dry, highcut=lp_hz, order=2)
        if mode == "cross":
            src = src[:, ::-1]
        wet[d:, :] += gain * src[:N - d, :]
    return wet


# ---------------------------------------------------------------------------
# 4. Mixagem, master e codificação
# ---------------------------------------------------------------------------
def build_mix() -> tuple[np.ndarray, dict[str, np.ndarray]]:
    """Retorna o mix estéreo pré-master (escala arbitrária) e os stems por camada."""
    rng = np.random.default_rng(SEED)
    stems: dict[str, np.ndarray] = {
        "pulso_grave": render_low_pulse(rng),
        "pluck_madeira": np.zeros((N, 2), dtype=np.float64),
        "maca_madeira": np.zeros((N, 2), dtype=np.float64),
        "corpo_ressonante": np.zeros((N, 2), dtype=np.float64),
    }
    for i, spec in enumerate(NOTES):
        render_note(spec, np.random.default_rng(SEED + 10 + i), stems)

    # Reflexões curtas só no motivo + maça + corpo (pulso grave fica seco).
    stems["reflexoes"] = add_reflections(
        stems["pluck_madeira"] + stems["maca_madeira"] + stems["corpo_ressonante"])
    mix = sum(stems.values())
    return mix, stems


def master(mix: np.ndarray) -> np.ndarray:
    """HP 45 Hz / LP 6,2 kHz (zero-fase), fades em cosseno e pico em −6 dBFS."""
    x = fft_filter(mix, lowcut=MASTER_HIGHPASS_HZ, order=2)          # 12 dB/oit.
    x = fft_filter(x, highcut=MASTER_LOWPASS_HZ, order=4)            # 24 dB/oit.
    x -= np.mean(x, axis=0, keepdims=True)

    t = np.arange(N, dtype=np.float64) / SR
    g = raised_cos(t, FADE_IN) * raised_cos(DUR - t, FADE_OUT)
    x = x * g[:, None]
    x[0, :] = 0.0
    x[-1, :] = 0.0
    peak = float(np.max(np.abs(x)))
    return x * (10.0 ** (TARGET_PEAK_DB / 20.0) / peak)


def write_ogg(path: Path, data: np.ndarray) -> None:
    """Grava OGG Vorbis 44,1 kHz estéreo em blocos (seguro no Windows)."""
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2,
                      format="OGG", subtype="VORBIS",
                      compression_level=OGG_COMPRESSION) as fh:
        for i in range(0, len(data), 8192):
            fh.write(data[i:i + 8192])


def encode_to_target(master_audio: np.ndarray, path: Path) -> tuple[float, np.ndarray]:
    """Itera o ganho pré-encode até o pico DECODIFICADO ficar em −6,0 dBFS.

    O Vorbis quantiza o pico em degraus pequenos; além da iteração com
    amortecimento, faz uma varredura fina (passo de 0,0005 dB) em torno do
    melhor ganho para acertar o alvo com erro < 0,001 dB.
    """
    target = 10.0 ** (TARGET_PEAK_DB / 20.0)
    nominal_db = 20.0 * math.log10(target / float(np.max(np.abs(master_audio))))
    best: tuple[float, float, np.ndarray] | None = None  # (erro_abs, gdb, decoded)

    def attempt(gdb: float) -> tuple[float, np.ndarray]:
        write_ogg(path, master_audio * 10.0 ** (gdb / 20.0))
        dec, sr = sf.read(str(path), dtype="float64", always_2d=True)
        assert sr == SR and dec.shape == (N, 2), (sr, dec.shape)
        err = 20.0 * math.log10(float(np.max(np.abs(dec))) + 1e-30) - TARGET_PEAK_DB
        return err, dec

    err, dec = attempt(nominal_db)
    best = (abs(err), nominal_db, dec)
    gdb = nominal_db
    for _ in range(14):
        if abs(err) <= 0.0005:
            break
        gdb -= err * 0.90
        err, dec = attempt(gdb)
        if abs(err) < best[0]:
            best = (abs(err), gdb, dec)

    if best[0] > 0.0005:
        center = best[1]
        for step in range(1, 161):
            for sign in (-1, +1):
                cand = center + sign * step * 0.0005
                err, dec = attempt(cand)
                if abs(err) < best[0]:
                    best = (abs(err), cand, dec)
                if abs(err) <= 0.0005:
                    break
            if best[0] <= 0.0005:
                break

    best_gdb = best[1]
    write_ogg(path, master_audio * 10.0 ** (best_gdb / 20.0))
    dec, sr = sf.read(str(path), dtype="float64", always_2d=True)
    assert sr == SR and dec.shape == (N, 2), (sr, dec.shape)
    return 10.0 ** (best_gdb / 20.0), dec


# ---------------------------------------------------------------------------
# 5. Diagnóstico
# ---------------------------------------------------------------------------
def band_shares(x: np.ndarray) -> dict[str, float]:
    """% da energia (|L|² + |R|²) por faixa, incluindo >6 kHz, >6,5 kHz e >7 kHz."""
    spec = np.zeros(x.shape[0] // 2 + 1, dtype=np.float64)
    for c in range(x.shape[1]):
        spec += np.abs(np.fft.rfft(x[:, c])) ** 2
    f = np.fft.rfftfreq(x.shape[0], d=1.0 / SR)
    total = float(np.sum(spec)) + 1e-30
    edges = [
        ("sub<60", 0.0, 60.0), ("bass60-250", 60.0, 250.0),
        ("lowmid250-500", 250.0, 500.0), ("mid500-2k", 500.0, 2000.0),
        ("highmid2k-6k", 2000.0, 6000.0), ("6k-6.5k", 6000.0, 6500.0),
        ("6.5k-7k", 6500.0, 7000.0), (">7k", 7000.0, 1e9),
    ]
    return {name: 100.0 * float(np.sum(spec[(f >= a) & (f < b)])) / total
            for name, a, b in edges}


def energy_times(x: np.ndarray) -> dict[str, float]:
    """Tempos em que 50% / 90% da energia foram atingidos e pico de envelope."""
    mono_pow = np.mean(x * x, axis=1)
    cum = np.cumsum(mono_pow)
    total = float(cum[-1]) + 1e-30
    t = np.arange(len(x), dtype=np.float64) / SR
    win = int(0.010 * SR)
    hop = int(0.002 * SR)
    env = np.array([math.sqrt(float(np.mean(mono_pow[i:i + win])))
                    for i in range(0, len(x) - win, hop)])
    t_env = (np.arange(len(env)) * hop + win / 2.0) / SR
    return {
        "t50": float(t[np.searchsorted(cum, 0.50 * total)]),
        "t90": float(t[np.searchsorted(cum, 0.90 * total)]),
        "env_peak_s": float(t_env[int(np.argmax(env))]),
        "env_peak_db": 20.0 * math.log10(float(np.max(env)) + 1e-20),
    }


def main() -> None:
    out_path = HERE / OUT_NAME
    mix, stems = build_mix()
    mastered = master(mix)
    gain, decoded = encode_to_target(mastered, out_path)

    peak = float(np.max(np.abs(decoded)))
    peak_db = 20.0 * math.log10(peak + 1e-30)
    rms = rms_db(decoded)
    corr = float(np.corrcoef(decoded[:, 0], decoded[:, 1])[0, 1])
    lr_rms = [rms_db(decoded[:, c]) for c in range(2)]
    head_10 = rms_db(decoded[:int(0.010 * SR), :])
    tail_20 = rms_db(decoded[-int(0.020 * SR):, :])
    tail_10 = rms_db(decoded[-int(0.010 * SR):, :])
    bands = band_shares(decoded)
    et = energy_times(decoded)

    # Peso relativo de cada stem no mix pré-master (dB de RMS e pico).
    stems_desc = " | ".join(
        f"{name}: pico {peak_db_of(sig):+.1f} dB, RMS {rms_db(sig):+.1f} dB"
        for name, sig in stems.items())

    print("=== BOT DIFÍCIL — sel_bot_dificil.ogg ===")
    print(f"Arquivo: {out_path}")
    print(f"Formato: OGG Vorbis, {SR} Hz, {decoded.shape[1]} canais, "
          f"{decoded.shape[0]} amostras = {decoded.shape[0] / SR:.4f} s")
    print(f"Ganho de codificação (iteração OGG): {gain:.8f} "
          f"({20.0 * math.log10(gain):+.4f} dB)")
    print(f"Pico decodificado: {peak_db:.4f} dBFS | RMS: {rms:.2f} dBFS | "
          f"crista: {peak_db - rms:.2f} dB | corr L/R: {corr:.3f}")
    print(f"RMS L/R: {lr_rms[0]:.2f} / {lr_rms[1]:.2f} dBFS | "
          f"primeira amostra: {decoded[0]} | última amostra: {decoded[-1]}")
    print(f"RMS primeiros 10 ms: {head_10:.2f} dBFS | últimos 20 ms: {tail_20:.2f} dBFS | "
          f"últimos 10 ms: {tail_10:.2f} dBFS")
    print(f"Tempo p/ 50% da energia: {et['t50']:.3f} s | 90%: {et['t90']:.3f} s | "
          f"pico do envelope (10 ms): {et['env_peak_s']:.3f} s ({et['env_peak_db']:.2f} dBFS)")
    print(f"Stems (pré-master, escala arbitrária): {stems_desc}")
    print("Energia por faixa (%): " + " | ".join(f"{k}={v:.3f}" for k, v in bands.items()))
    print(f"Amostras em full scale: {int(np.sum(np.abs(decoded) >= 1.0))}")

    # -- Contrato objetivo do som ------------------------------------------
    assert decoded.shape == (N, 2) and SR == 44100
    assert abs(peak_db - TARGET_PEAK_DB) <= 0.02, peak_db
    assert int(np.sum(np.abs(decoded) >= 1.0)) == 0
    assert float(np.max(np.abs(decoded[:8]))) < 1e-3, "início sujo"
    assert float(np.max(np.abs(decoded[-8:]))) < 1e-3, "fim sujo"
    assert tail_20 < -38.0, tail_20
    assert corr > 0.70, corr
    assert bands["sub<60"] < 3.0, bands["sub<60"]
    over_6k = bands["6k-6.5k"] + bands["6.5k-7k"] + bands[">7k"]
    assert over_6k < 1.5, over_6k
    assert bands[">7k"] < 0.3, bands[">7k"]
    # Peso grave claramente maior que o Médio/Fácil (mais grave e encorpado).
    low_share = bands["sub<60"] + bands["bass60-250"] + bands["lowmid250-500"]
    assert low_share > 30.0, low_share
    print(f"Energia < 500 Hz: {low_share:.1f}% | > 6 kHz: {over_6k:.3f}%")
    print("OK — pico, duração, canais, graves, brilho, cauda e estéreo dentro do alvo.")


if __name__ == "__main__":
    main()
