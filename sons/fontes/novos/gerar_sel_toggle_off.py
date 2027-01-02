#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — som genérico de TOGGLE DESLIGADO (interruptor/chave sendo desativado).

Fonte procedural, determinística e reprodutível (numpy + soundfile + skill procedural-audio).
Gera SOMENTE arquivos nesta pasta:
  sel_toggle_off.ogg  — OGG Vorbis, 44,1 kHz, estéreo, 0,24 s, pico decodificado em −7,0 dBFS
  preview.png         — forma de onda + espectrograma (mc_sound.py plot)
  info.txt            — info + analyze da skill + diagnósticos do script

Comando (a partir desta pasta):
    py gerar_sel_toggle_off.py

ESPELHO do `sel_toggle_on`:
  - mesmo clique macio de chave (corpo 480/820/2050 Hz + ruído tátil 1,3–4,2 kHz);
  - mesmo timbre de pluck/sino suave (hum uma oitava abaixo, fundamental central,
    cópias ±1,7 cents panoramizadas, harmônicos 2–6, parciais de sino 2,756× e
    5,404×, "chiff" de baqueta em ruído 1,4–4,1 kHz), mesmos ataques e parciais;
  - mesmos instantes (14 ms e 94 ms, intervalo de 80 ms) e mesma sala curta (IR
    estéreo 300–3600 Hz, pré-atraso 6 ms, cauda ~40 ms, wet 0,115);
  - mesmo master (HP 85 Hz, LP 6,4 kHz, fade-in 0,6 ms, fade-out 45 ms, pico −7,0 dBFS);
  - calibração de volume percebido: a 1ª nota (A5) mantém τ = 80 ms e ganho 0,98;
    a 2ª nota (D5) fecha um pouco mais rápido (τ = 45 ms, ganho 1,00). O motivo
    descendente, com a mesma cauda longa do `on`, tem crista menor (9,82 dB) e
    soaria ~0,6 LU mais alto em LUFS-I com o mesmo pico; encurtar só o corpo da
    nota final devolve a crista (~10,4 dB) e o volume percebido do par
    (≈ −14,8 LUFS-I / −17,4 dBFS RMS), reforçando a sensação de "fechou".
A inversão principal é o MOTIVO: o `on` sobe D5 → A5 (quinta justa ascendente);
aqui ele DESCE A5 → D5 (880,00 → 587,33 Hz), fechando a frase sem soar como erro.

Receita sonora (tudo sintetizado do zero, sem samples):
  1. Clique macio de chave (0,000 s): "tock" encorpado em senoides amortecidas
     (480 Hz + 820 Hz + brilho breve em 2050 Hz) e ruído tátil curto em banda
     1,3–4,2 kHz (comum + laterais independentes), ataques de 0,4–0,7 ms.
  2. Nota 1 — A5 (880,00 Hz) em 0,014 s: pluck/sino aditivo; fundamental com
     ataque de 3,2 ms e decaimento τ = 80 ms (igual ao par); harmônicos 2–6 e
     parciais de sino decaem mais rápido; hum A4 (0,5×) e cópias desafinadas dão
     corpo/largura.
  3. Nota 2 — D5 (587,33 Hz) em 0,094 s: mesmo timbre, mesmos parciais/ataques,
     ganho 1,00; τ = 45 ms (corpo mais curto que os 80 ms do par) para compensar
     a crista menor do intervalo descendente e igualar o volume percebido do
     `sel_toggle_on` (−14,8 LUFS-I / −17,4 dBFS RMS, pico −7,0 dBFS). A descida
     de quinta com a nota final fechando mais rápido é o gesto de "desligou".
  4. Sala curta: reverb sintético estéreo (ruído 300–3600 Hz, pré-atraso 6 ms,
     cauda ~40 ms) a −19 dB, aplicado às notas + 55% do clique.
  5. Master: passa-altas 85 Hz + passa-baixas 6,4 kHz (zero-fase, com padding),
     fade-in 0,6 ms, fade-out 45 ms, DC removido, primeiro/último samples
     zerados e codificação OGG iterada até o pico DECODIFICADO ficar em −7,0 dBFS.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

# ---------------------------------------------------------------------------
# Parâmetros globais (espelham o sel_toggle_on)
# ---------------------------------------------------------------------------
SR = 44100
DUR = 0.24                      # 10 584 amostras
N = int(round(SR * DUR))
SEED = 20270101                 # determinístico
TARGET_PEAK_DB = -7.0
OGG_COMPRESSION = 0.2           # padrão de alta qualidade da skill (libsndfile)
OUT_NAME = "sel_toggle_off.ogg"
HERE = Path(__file__).resolve().parent

# Gesto: clique da chave + motivo descendente A5 -> D5 (espelho de D5 -> A5)
CLICK_T = 0.000
NOTE_TIMES = (0.014, 0.094)             # 80 ms entre as duas notas (igual ao par)
NOTE_FREQS = (880.0, 587.3295358348)    # A5 -> D5 (quinta justa descendente)
# A 1ª nota mantém o τ do par; a 2ª fecha mais rápido para igualar o volume
# percebido (crista ≈ 10,4 dB, LUFS-I ≈ −14,8, RMS ≈ −17,4 dBFS a −7,0 dBFS).
NOTE_TAUS = (0.080, 0.045)
NOTE_GAINS = (0.98, 1.00)
FADE_IN = 0.0006
FADE_OUT = 0.045

# Master (idêntico ao par)
HP_HZ = 85.0
LP_HZ = 6400.0
ROOM_WET = 0.115
ROOM_CLICK_MIX = 0.55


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
    m = min(len(sig), len(dst) - i0)
    if m <= 0:
        return
    gl, gr = pan_gains(pan)
    dst[i0:i0 + m, 0] += sig[:m] * gl
    dst[i0:i0 + m, 1] += sig[:m] * gr


def add_stereo(dst: np.ndarray, src: np.ndarray, start_s: float) -> None:
    """Soma um bloco estéreo (n,2) em dst a partir de start_s."""
    i0 = int(round(start_s * SR))
    if i0 >= len(dst):
        return
    m = min(len(src), len(dst) - i0)
    if m > 0:
        dst[i0:i0 + m] += src[:m]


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
# 1. Clique macio de chave (idêntico ao sel_toggle_on)
# ---------------------------------------------------------------------------
def make_click() -> np.ndarray:
    """Clique de interruptor: tock curto e encorpado + ruído tátil em banda média."""
    n = N
    t = np.arange(n) / SR
    rng = np.random.default_rng(SEED + 1)

    # Corpo ressonante (senoides amortecidas): 480 Hz dá o "tock" de plástico,
    # 820 Hz o encaixe da chave e 2050 Hz um brilho muito breve. Ataques de
    # 0,4–0,7 ms mantêm o contato macio, sem estalo agressivo.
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
# 2. Pluck/sino suave (A5 e D5) — mesmo timbre do par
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
        # Parciais de sino (inarmônicos), bem discretos, todos abaixo de 5,3 kHz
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
# 3. Sala curta (reverb estéreo discreto) — idêntica à do par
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
# 4. Mixagem e master
# ---------------------------------------------------------------------------
def build_mix() -> tuple[np.ndarray, dict[str, tuple[float, float]]]:
    """Retorna o mix estéreo pré-master (escala arbitrária) e métricas das camadas."""
    stems: dict[str, tuple[float, float]] = {}

    click = make_click()
    stems["clique_chave"] = (float(np.max(np.abs(click))), rms_db(click))

    notes = np.zeros((N, 2))
    for k, (start, freq, tau, gain) in enumerate(
            zip(NOTE_TIMES, NOTE_FREQS, NOTE_TAUS, NOTE_GAINS)):
        add_soft_pluck_bell(notes, start, freq, gain, tau, SEED + 10 + k)
    stems["motivo_A5_D5"] = (float(np.max(np.abs(notes))), rms_db(notes))

    # Sinais secos: clique + notas. A sala recebe notas e um pouco do clique.
    dry = np.zeros((N, 2))
    add_stereo(dry, click, CLICK_T)
    dry += notes
    ir = make_room_ir(SEED + 30)
    room = add_room(notes + ROOM_CLICK_MIX * click, ir, wet=ROOM_WET)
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
    hp = (ff / HP_HZ) ** 2 / np.sqrt(1.0 + (ff / HP_HZ) ** 4)
    lp = 1.0 / np.sqrt(1.0 + (ff / LP_HZ) ** 4)
    h = hp * lp
    y = np.empty_like(xp)
    for c in range(2):
        y[:, c] = np.fft.irfft(np.fft.rfft(xp[:, c]) * h, n)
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


# ---------------------------------------------------------------------------
# 5. Codificação OGG com pico decodificado exato
# ---------------------------------------------------------------------------
def write_ogg(path: Path, data: np.ndarray) -> None:
    """Grava OGG Vorbis 44,1 kHz estéreo em blocos (evita stack overflow no Windows)."""
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2,
                      format="OGG", subtype="VORBIS",
                      compression_level=OGG_COMPRESSION) as fh:
        for i in range(0, len(data), 8192):
            fh.write(data[i:i + 8192])


def encode_to_target(mastered: np.ndarray, path: Path) -> tuple[float, np.ndarray]:
    """
    Itera a codificação OGG até o pico decodificado ficar em TARGET_PEAK_DB.

    O ganho global do Vorbis é quantizado, então o pico decodificado pode oscilar
    em passos de ~0,02 dB; guardamos a tentativa mais próxima do alvo e regravamos
    essa versão no fim para o arquivo final ser sempre a melhor.
    """
    target = 10.0 ** (TARGET_PEAK_DB / 20.0)
    gain = 1.0
    best_abs = float("inf")
    best_gain = 1.0
    attempts_used = 0
    for _attempt in range(40):
        attempts_used += 1
        write_ogg(path, mastered * gain)
        decoded, sr = sf.read(str(path), dtype="float64", always_2d=True)
        assert sr == SR and decoded.shape == (N, 2), (sr, decoded.shape)
        peak = float(np.max(np.abs(decoded)))
        diff_db = 20.0 * math.log10(peak / target)
        if abs(diff_db) < best_abs:
            best_abs = abs(diff_db)
            best_gain = gain
        if abs(diff_db) < 0.002:
            break
        gain *= target / peak

    # Regrava a melhor tentativa (pode não ser a última se houve oscilação).
    write_ogg(path, mastered * best_gain)
    decoded, sr = sf.read(str(path), dtype="float64", always_2d=True)
    assert sr == SR and decoded.shape == (N, 2), (sr, decoded.shape)
    return best_gain, decoded


# ---------------------------------------------------------------------------
# 6. Diagnósticos e integração com a skill procedural-audio
# ---------------------------------------------------------------------------
def band_energy(decoded: np.ndarray) -> dict[str, float]:
    """% de energia por faixa (espectro de potência somado nos dois canais)."""
    spec = np.zeros(N // 2 + 1)
    for c in range(2):
        spec += np.abs(np.fft.rfft(decoded[:, c])) ** 2
    f = np.fft.rfftfreq(N, 1.0 / SR)
    total = float(np.sum(spec)) + 1e-30
    edges = [("sub<60", 0, 60), ("bass60-250", 60, 250), ("lowmid250-500", 250, 500),
             ("mid500-2k", 500, 2000), ("highmid2k-6k", 2000, 6000),
             ("air6k-6.5k", 6000, 6500), ("air6.5k-7k", 6500, 7000),
             ("air>7k", 7000, 22050)]
    return {name: 100.0 * float(np.sum(spec[(f >= a) & (f < b)])) / total
            for name, a, b in edges}


def skill_script() -> Path:
    env = os.environ.get("MC_SOUND")
    if env and Path(env).is_file():
        return Path(env)
    cand = Path.home() / ".config" / "opencode" / "skills" / "procedural-audio" / "scripts" / "mc_sound.py"
    if not cand.is_file():
        raise FileNotFoundError(f"mc_sound.py não encontrado em {cand}")
    return cand


def run_skill(args: list[str]) -> subprocess.CompletedProcess:
    cmd = [sys.executable, str(skill_script()), *args]
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    return subprocess.run(cmd, cwd=str(HERE), capture_output=True, text=True,
                          encoding="utf-8", errors="replace", env=env)


def main() -> None:
    np.random.seed(SEED)
    out_path = HERE / OUT_NAME

    mix, stems = build_mix()
    mastered = master(mix)
    gain, decoded = encode_to_target(mastered, out_path)

    # --- Medições do arquivo final decodificado ---------------------------
    peak = float(np.max(np.abs(decoded)))
    peak_db = 20.0 * math.log10(peak + 1e-30)
    rms = rms_db(decoded)
    peak_idx = int(np.argmax(np.max(np.abs(decoded), axis=1)))
    corr = float(np.corrcoef(decoded[:, 0], decoded[:, 1])[0, 1])
    side = 0.5 * (decoded[:, 0] - decoded[:, 1])
    mid = 0.5 * (decoded[:, 0] + decoded[:, 1])
    side_rel = rms_db(side) - rms_db(mid)
    bands = band_energy(decoded)
    head_5ms = rms_db(decoded[:int(0.005 * SR), :])
    tail_10ms = rms_db(decoded[-int(0.010 * SR):, :])
    tail_20ms = rms_db(decoded[-int(0.020 * SR):, :])
    full_scale = int(np.sum(np.abs(decoded) >= 1.0))
    max_step = float(np.max(np.abs(np.diff(decoded, axis=0))))
    pcm16_int, _ = sf.read(str(out_path), dtype="int16", always_2d=True)
    pcm_sha = hashlib.sha256(pcm16_int.tobytes()).hexdigest()
    lr_rms = [rms_db(decoded[:, c]) for c in range(2)]
    lr_peak = [20.0 * math.log10(float(np.max(np.abs(decoded[:, c]))) + 1e-30) for c in range(2)]

    # Envelope RMS em janelas de 10 ms (leitura da forma de onda)
    win = int(0.010 * SR)
    env_10ms = [rms_db(decoded[i:i + win, :]) for i in range(0, N - win + 1, win)]

    print("=== SEL_TOGGLE_OFF — sel_toggle_off.ogg ===")
    print(f"Arquivo: {out_path}")
    print(f"Formato: OGG Vorbis, {SR} Hz, {decoded.shape[1]} canais, "
          f"{decoded.shape[0]} amostras = {decoded.shape[0] / SR:.4f} s")
    print(f"Ganho de codificação (iteração OGG): {gain:.6f} ({20 * math.log10(gain):+.3f} dB)")
    print(f"Pico decodificado: {peak_db:.3f} dBFS (índice {peak_idx}, t={peak_idx / SR * 1000:.1f} ms) "
          f"| RMS: {rms:.2f} dBFS | crista: {peak_db - rms:.2f} dB")
    print(f"RMS L/R: {lr_rms[0]:.2f}/{lr_rms[1]:.2f} dBFS | pico L/R: "
          f"{lr_peak[0]:.2f}/{lr_peak[1]:.2f} dBFS | correlação L/R: {corr:.3f} | "
          f"side/mid RMS: {side_rel:+.2f} dB")
    print(f"Primeira amostra: {decoded[0]} | última amostra: {decoded[-1]}")
    print(f"RMS 0–5 ms: {head_5ms:.2f} dBFS | últimos 10 ms: {tail_10ms:.2f} dBFS | "
          f"últimos 20 ms: {tail_20ms:.2f} dBFS | maior degrau entre amostras: {max_step:.4f}")
    print("RMS em janelas de 10 ms (dBFS): " + " ".join(f"{v:.1f}" for v in env_10ms))
    print("Camadas (pré-master): " + " | ".join(
        f"{k}: pico {p:.3f}, RMS {r:.2f} dBFS" for k, (p, r) in stems.items()))
    print("Energia por faixa (%): " + " | ".join(f"{k}={v:.3f}" for k, v in bands.items()))
    print(f"Amostras em full scale: {full_scale}")

    # --- Verificações explícitas -----------------------------------------
    assert decoded.shape == (N, 2) and SR == 44100
    assert abs(decoded.shape[0] / SR - 0.24) < 1e-9
    assert abs(peak_db - TARGET_PEAK_DB) < 0.01, peak_db
    assert full_scale == 0
    edge_limit = 10.0 ** (-55.0 / 20.0)
    assert abs(decoded[0]).max() < edge_limit, decoded[0]
    assert abs(decoded[-1]).max() < edge_limit, decoded[-1]
    assert tail_10ms < -35.0, tail_10ms
    assert bands["air>7k"] < 0.1, bands
    assert 0.85 < corr < 0.9995, corr
    print("OK — pico, duração, canais, bordas, estéreo e brilho dentro do alvo.")

    # --- Preview, info e analyze via skill ---------------------------------
    marks = "clique_A5=0-0.094,D5=0.094-0.24"
    plot_res = run_skill([
        "plot", OUT_NAME, "-o", "preview.png",
        "--width", "1400", "--height", "620",
        "--target-duration", "0.24",
        "--marks", marks,
    ])
    info_res = run_skill(["info", OUT_NAME])
    analyze_res = run_skill(["analyze", OUT_NAME, "--marks", marks])
    analyze_json_res = run_skill(["analyze", OUT_NAME, "--marks", marks, "--json"])
    for label, res in (("plot", plot_res), ("info", info_res),
                       ("analyze", analyze_res), ("analyze --json", analyze_json_res)):
        if res.returncode != 0:
            raise RuntimeError(f"mc_sound.py {label} falhou ({res.returncode}):\n"
                               f"{res.stdout}\n{res.stderr}")

    ana = json.loads(analyze_json_res.stdout)
    ov = ana["overall"]
    overall = (
        f"LUFS-I: {ov['lufs']:.2f} | true peak: {ov['true_peak_db']:.2f} dBTP | "
        f"pico: {ov['peak_db']:.2f} dBFS | RMS: {ov['rms_db']:.2f} dBFS | "
        f"crista: {ov['crest_db']:.2f} dB"
    )

    extra_lines = [
        "=== Diagnósticos do gerador ===",
        f"Seed determinística: {SEED} | OGG compression_level: {OGG_COMPRESSION}",
        f"Reprodutibilidade: PCM 16-bit decodificado sha256 = {pcm_sha}",
        "  (idêntico entre execuções; o contêiner OGG pode variar apenas no número de série do stream)",
        f"Ganho de codificação (iteração OGG): {gain:.6f} ({20 * math.log10(gain):+.3f} dB)",
        f"Resumo (skill analyze): {overall}",
        f"RMS L/R: {lr_rms[0]:.2f}/{lr_rms[1]:.2f} dBFS | pico L/R: {lr_peak[0]:.2f}/{lr_peak[1]:.2f} dBFS",
        f"L/R correlação: {corr:.3f} | largura side/mid RMS: {side_rel:+.2f} dB | "
        f"maior degrau entre amostras: {max_step:.4f}",
        f"Primeira amostra: L={decoded[0, 0]:+.8f} R={decoded[0, 1]:+.8f} | "
        f"última amostra: L={decoded[-1, 0]:+.8f} R={decoded[-1, 1]:+.8f}",
        f"RMS 0–5 ms: {head_5ms:.2f} dBFS | últimos 10 ms: {tail_10ms:.2f} dBFS | "
        f"últimos 20 ms: {tail_20ms:.2f} dBFS",
        f"Amostras em full scale: {full_scale}",
        "RMS em janelas de 10 ms (dBFS): " + " ".join(f"{v:.1f}" for v in env_10ms),
        "Camadas (pré-master): " + " | ".join(
            f"{k}: pico {p:.3f}, RMS {r:.2f} dBFS" for k, (p, r) in stems.items()),
        "Energia por faixa (%): " + " | ".join(f"{k}={v:.3f}" for k, v in bands.items()),
        "Espelho do sel_toggle_on: mesmo clique, timbre de pluck/sino, instantes (14/94 ms),",
        "sala curta e master; motivo invertido para A5 → D5 e calibração de loudness.",
        "Notas: A5 = 880,000 Hz (em +14 ms, τ = 80 ms, ganho 0,98); D5 = 587,330 Hz",
        "(em +94 ms, τ = 45 ms, ganho 1,00) — quinta descendente; a 2ª nota fecha mais",
        "rápido para compensar a crista menor do motivo descendente e igualar o volume",
        "percebido ao do par (sel_toggle_on: LUFS-I −14,82, RMS −17,41 dBFS, crista 10,42 dB).",
        "Clique: corpo 480/820/2050 Hz + ruído tátil 1,3–4,2 kHz (idêntico ao par).",
        "Sem agudos em destaque acima de ~7 kHz: LP 6,4 kHz + parciais/chiff limitados a ~5,3 kHz.",
        "Comandos de análise (nesta pasta; <skill> = pasta da skill procedural-audio):",
        "  py gerar_sel_toggle_off.py",
        "  py <skill>/scripts/mc_sound.py plot sel_toggle_off.ogg -o preview.png --width 1400 --height 620 --target-duration 0.24 --marks \"clique_A5=0-0.094,D5=0.094-0.24\"",
        "  py <skill>/scripts/mc_sound.py info sel_toggle_off.ogg",
        "  py <skill>/scripts/mc_sound.py analyze sel_toggle_off.ogg --marks \"clique_A5=0-0.094,D5=0.094-0.24\"",
    ]

    info_txt = (
        "Bombarena — sel_toggle_off.ogg\n"
        "Som genérico de TOGGLE DESLIGADO (interruptor/chave sendo desativado).\n"
        "Espelho do sel_toggle_on: motivo descendente A5 (880,0 Hz) → D5 (587,33 Hz),\n"
        "mesmo clique macio, mesmo timbre de pluck/sino suave, mesma sala e master;\n"
        "2ª nota com τ = 45 ms para igualar o volume percebido do par (~−14,8 LUFS-I).\n"
        "Alvo: OGG Vorbis 44,1 kHz estéreo, 0,24 s, pico −7,0 dBFS, sem clipping.\n"
        "Comando de reprodução (nesta pasta): py gerar_sel_toggle_off.py\n"
        "\n"
        "=== mc_sound.py info sel_toggle_off.ogg ===\n"
        f"{info_res.stdout.strip()}\n"
        "\n"
        f"=== mc_sound.py analyze sel_toggle_off.ogg --marks \"{marks}\" ===\n"
        f"{analyze_res.stdout.strip()}\n"
        "\n"
        + "\n".join(extra_lines) + "\n"
    )
    (HERE / "info.txt").write_text(info_txt, encoding="utf-8")

    # Ecoa os relatórios da skill no stdout.
    print()
    print(info_res.stdout.strip())
    print()
    print(analyze_res.stdout.strip())
    print()
    print("\n".join(extra_lines))
    print(f"\nArquivos gravados em: {HERE}")
    print("  - sel_toggle_off.ogg")
    print("  - preview.png")
    print("  - info.txt")


if __name__ == "__main__":
    main()
