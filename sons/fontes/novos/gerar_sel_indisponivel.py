#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — UI: ação indisponível / opção bloqueada ("não dá para escolher isso agora").

Fonte procedural, determinística e reprodutível (numpy + soundfile).
Gera SOMENTE `sel_indisponivel.ogg` na mesma pasta deste script:
  OGG Vorbis, 44,1 kHz, estéreo, ~0,29 s, pico decodificado em −7,0 dBFS.

Comando exato (a partir desta pasta):
    py gerar_sel_indisponivel.py

Ideia sonora: negativa educada e curta — dois toques graves e abafados
("bup-bup") em segunda menor descendente, F3 (174,61 Hz) → E3 (164,81 Hz),
com 130 ms entre os ataques. O timbre é um híbrido de piano elétrico abafado
e madeira macia: fundamental redonda (τ ≈ 78 ms) com leve "scoop" de afinação
na batida e parciais 2–5 que escurecem rápido (2º harmônico presente para dar
calor, 3º harmônico e modo inarmônico de madeira 3,88×f para o "tock"), corpo
uma oitava abaixo bem discreto e um "thock" de baqueta em ruído de banda
estreita (320–1500 Hz; lateral 450–1700 Hz). Nada de serra, quadrada, buzzer ou distorção.
Os parciais superiores entram em quadratura (+90°), o que suaviza o pico do
ataque e deixa o corpo mais denso.

Estéreo discreto: 1º toque levemente à esquerda (pan −0,14), 2º levemente à
direita (+0,14), parciais superiores abertos em panos opostos e um halo curto
de sala de madeira (IR de ruído filtrado 240–2000 Hz, pré-atraso 9 ms,
decaimento ~32 ms, −14,5 dB em relação ao corpo seco).
Master: passa-altas 58 Hz, passa-baixas 2,0 kHz em 4 polos (24 dB/oitava),
fade-in de 3 ms, fade-out de 22 ms, DC removido, primeiro/último samples
zerados e normalização de pico. A codificação OGG testa níveis Vorbis
(0,2–0,6) e ajusta o ganho até o pico DECODIFICADO ficar em −7,0 dBFS.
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
DUR = 0.290                    # s → 12 789 amostras
N = int(round(SR * DUR))
SEED = 20270101                # semente fixa: 100% determinístico
TARGET_PEAK_DB = -7.0
OGG_QUALITIES = (0.2, 0.3, 0.4, 0.5, 0.6)  # níveis Vorbis testados; vence o de pico mais preciso
OUT_NAME = "sel_indisponivel.ogg"
HERE = Path(__file__).resolve().parent

# Gesto: F3 → E3 (segunda menor descendente)
F_F3 = 440.0 * 2.0 ** ((53 - 69) / 12.0)   # 174,614 Hz
F_E3 = 440.0 * 2.0 ** ((52 - 69) / 12.0)   # 164,814 Hz
T_NOTE1 = 0.012                # s (ataque do 1º "bup")
T_NOTE2 = 0.142                # s (ataque do 2º "bup"; intervalo = 130 ms)
DUR_NOTE1 = 0.142              # s (cauda termina em 0,154 s, já sumindo)
DUR_NOTE2 = 0.146              # s (termina em 0,288 s, 2 ms antes do fim)

WET_REL_DB = -14.5             # halo de sala em relação ao RMS do corpo seco
CUT_HP = 58.0                  # Hz (2 polos, Q 0,707)
CUT_LP = 2000.0                # Hz (dois biquads em cascata, Q 0,64 → 4 polos)
PHASE_Q = 0.5 * math.pi        # parciais superiores em quadratura: ataque mais macio


# ---------------------------------------------------------------------------
# Utilitários DSP
# ---------------------------------------------------------------------------
def db_to_lin(db: float) -> float:
    return 10.0 ** (db / 20.0)


def rms_db(x: np.ndarray) -> float:
    return 20.0 * math.log10(math.sqrt(float(np.mean(x * x))) + 1e-20)


def atk_env(t: np.ndarray, rise: float) -> np.ndarray:
    """Sobe de 0 a 1 em `rise` segundos (cosseno elevado)."""
    u = np.clip(t / max(rise, 1e-6), 0.0, 1.0)
    return 0.5 - 0.5 * np.cos(np.pi * u)


def pan_gains(pan: float) -> tuple[float, float]:
    """Pan de potência constante (-1 esq. .. +1 dir.); centro = 0,707 por canal."""
    p = float(np.clip(pan, -1.0, 1.0))
    a = (p + 1.0) * (math.pi / 4.0)
    return math.cos(a), math.sin(a)


def bp_mag(f: np.ndarray, lo: float, hi: float, order: float = 2.0) -> np.ndarray:
    """Magnitude de passa-banda Butterworth-like (zero-fase) para moldar ruído."""
    ff = np.maximum(f, 1e-6)
    hp = (ff / lo) ** order / np.sqrt(1.0 + (ff / lo) ** (2.0 * order))
    lp = 1.0 / np.sqrt(1.0 + (ff / hi) ** (2.0 * order))
    return hp * lp


def shaped_noise(n: int, rng: np.random.Generator, lo: float, hi: float,
                 order: float = 2.0) -> np.ndarray:
    """Ruído branco moldado no domínio da frequência, com RMS unitário."""
    white = rng.standard_normal(n)
    spec = np.fft.rfft(white)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    y = np.fft.irfft(spec * bp_mag(f, lo, hi, order), n)
    return y / math.sqrt(float(np.mean(y * y)) + 1e-20)


def biquad(x: np.ndarray, kind: str, f: float, q: float) -> np.ndarray:
    """Biquad RBJ causal em float64 (DF-II transposto)."""
    w0 = 2.0 * math.pi * f / SR
    cw, sw = math.cos(w0), math.sin(w0)
    alpha = sw / (2.0 * q)
    if kind == "lp":
        b0 = b1 = b2 = (1.0 - cw) / 2.0
        b1 = 1.0 - cw
    elif kind == "hp":
        b0 = b2 = (1.0 + cw) / 2.0
        b1 = -(1.0 + cw)
    else:
        raise ValueError(kind)
    a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
    b0 /= a0
    b1 /= a0
    b2 /= a0
    a1 /= a0
    a2 /= a0
    y = np.empty(len(x), dtype=np.float64)
    z1 = z2 = 0.0
    for i in range(len(x)):
        xi = float(x[i])
        yi = b0 * xi + z1
        z1 = b1 * xi - a1 * yi + z2
        z2 = b2 * xi - a2 * yi
        y[i] = yi
    return y


def add_at(bus: np.ndarray, sig: np.ndarray, t0: float) -> None:
    """Soma um bloco estéreo (n, 2) em `bus` a partir de t0 segundos."""
    i0 = int(round(t0 * SR))
    m = min(len(sig), len(bus) - i0)
    if m > 0:
        bus[i0:i0 + m] += sig[:m]


# ---------------------------------------------------------------------------
# 1. Toque "bup": piano elétrico abafado + madeira macia
# ---------------------------------------------------------------------------
def synth_bup(f0: float, dur: float, gain: float, tau_scale: float, pan: float,
              scoop: float, tail_fade: float, seed: int, mallet: float) -> np.ndarray:
    """Um toque grave e macio: fundamental + parciais que escurecem + thock.

    - `scoop`: desvio inicial de afinação (fração de f0) que decai em 18 ms —
      dá a sensação arredondada de "bup" sem soar como glide.
    - parciais: (razão ×f0, amplitude, tau [s], pan relativo, fase, mult. ataque)
    """
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)

    # Afinação com leve queda inicial (integrada para manter fase contínua)
    f_inst = f0 * (1.0 + scoop * np.exp(-t / 0.018))
    phase = 2.0 * math.pi * np.cumsum(f_inst) / SR

    partials = [
        # razão, amp,   tau,              pan_rel, fase,  atk_mult
        (0.50, 0.075, 0.038 * tau_scale, 0.00, 0.00, 1.05),     # corpo 1 oitava abaixo
        (1.00, 1.000, 0.078 * tau_scale, 0.00, 0.00, 1.00),     # fundamental (EP abafado)
        (2.00, 0.580, 0.044 * tau_scale, -0.22, PHASE_Q, 0.88), # 2º harmônico (calor/octavação)
        (3.00, 0.380, 0.029 * tau_scale, +0.28, PHASE_Q, 0.78), # 3º harmônico (madeira/EP)
        (3.88, 0.155, 0.019 * tau_scale, +0.18, PHASE_Q, 0.72), # modo de madeira (inarmônico)
        (4.00, 0.085, 0.019 * tau_scale, -0.28, PHASE_Q, 0.72), # 4º harmônico
        (5.00, 0.038, 0.013 * tau_scale, +0.22, PHASE_Q, 0.68), # 5º harmônico (discreto)
    ]

    out = np.zeros((n, 2), dtype=np.float64)
    for ratio, amp, tau, pan_rel, ph, atk_mult in partials:
        env = atk_env(t, 0.0055 * atk_mult) * np.exp(-t / tau)
        sig = amp * env * np.sin(ratio * phase + ph)
        gl, gr = pan_gains(pan + pan_rel)
        out[:, 0] += gl * sig
        out[:, 1] += gr * sig

    # "Thock" de baqueta macia: ruído em banda estreita (320–1500 Hz), ~10 ms,
    # com parte comum (centro) e parte independente por canal (largura sutil).
    env_noise = atk_env(t, 0.0028) * np.exp(-t / 0.010)
    shared = shaped_noise(n, rng, 320.0, 1500.0, 2.0)
    for c, pan_noise in ((0, pan - 0.30), (1, pan + 0.30)):
        own = shaped_noise(n, rng, 450.0, 1700.0, 2.0)
        nz = mallet * env_noise * (0.70 * shared + 0.62 * own)
        gl, gr = pan_gains(pan_noise)
        g = gl if c == 0 else gr
        out[:, c] += g * nz

    # Fade de cauda do próprio toque (cosseno elevado, termina em zero exato)
    nf = int(round(tail_fade * SR))
    w = 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, nf, endpoint=True))
    out[-nf:] *= w[:, None]
    return out * gain


# ---------------------------------------------------------------------------
# 2. Halo curto de sala de madeira (reverb sintético)
# ---------------------------------------------------------------------------
def make_room_ir(seconds: float = 0.14, pre_ms: float = 9.0,
                 tau: float = 0.032, seed: int = 0) -> np.ndarray:
    """IR estéreo curto: ruído filtrado 240–2000 Hz com decaimento exponencial."""
    rng = np.random.default_rng(seed)
    pre = int(round(pre_ms * SR / 1000.0))
    total = int(round(seconds * SR))
    m = total - pre
    tt = np.arange(m) / SR
    env = np.exp(-tt / tau) * (1.0 - np.exp(-tt / 0.0035))
    ir = np.zeros((total, 2), dtype=np.float64)
    for c in range(2):
        nz = shaped_noise(m, rng, 240.0, 2000.0, 2.0)
        h = nz * env
        h /= math.sqrt(float(np.sum(h * h)) + 1e-20)   # energia unitária por canal
        ir[pre:, c] = h
    return ir


def fft_convolve_trunc(x: np.ndarray, ir: np.ndarray, n_out: int) -> np.ndarray:
    total = len(x) + len(ir) - 1
    nfft = 1 << (total - 1).bit_length()
    y = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)[:total]
    out = np.zeros(n_out, dtype=np.float64)
    m = min(n_out, len(y))
    out[:m] = y[:m]
    return out


# ---------------------------------------------------------------------------
# 3. Mixagem e master
# ---------------------------------------------------------------------------
def build_mix() -> tuple[np.ndarray, np.ndarray, dict[str, float]]:
    dry = np.zeros((N, 2), dtype=np.float64)

    n1 = synth_bup(F_F3, DUR_NOTE1, gain=1.00, tau_scale=1.00, pan=-0.14,
                   scoop=0.009, tail_fade=0.032, seed=SEED + 1, mallet=0.120)
    n2 = synth_bup(F_E3, DUR_NOTE2, gain=0.94, tau_scale=0.95, pan=+0.14,
                   scoop=0.007, tail_fade=0.036, seed=SEED + 2, mallet=0.108)
    add_at(dry, n1, T_NOTE1)
    add_at(dry, n2, T_NOTE2)

    # Halo curto de sala (nível relativo ao RMS do corpo seco)
    ir = make_room_ir(seed=SEED + 33)
    wet = np.zeros_like(dry)
    for c in range(2):
        wet[:, c] = fft_convolve_trunc(dry[:, c], ir[:, c], N)
    dry_rms = math.sqrt(float(np.mean(dry * dry)))
    wet_rms = math.sqrt(float(np.mean(wet * wet)))
    wet *= dry_rms * db_to_lin(WET_REL_DB) / (wet_rms + 1e-20)

    mix = dry + wet
    diag = {
        "dry_rms_pre": dry_rms,
        "wet_rms_pre": wet_rms,
        "nota1_peak_pre": float(np.max(np.abs(n1))),
        "nota2_peak_pre": float(np.max(np.abs(n2))),
    }
    return mix, wet, diag


def master(mix: np.ndarray) -> np.ndarray:
    """HP 58 Hz + LP 2,0 kHz (4 polos), fades de cosseno e normalização de pico."""
    x = np.empty_like(mix)
    for c in range(2):
        y = biquad(mix[:, c], "hp", CUT_HP, 0.7071)
        y = biquad(y, "lp", CUT_LP, 0.64)
        y = biquad(y, "lp", CUT_LP, 0.64)
        x[:, c] = y
    x -= np.mean(x, axis=0, keepdims=True)

    t = np.arange(N) / SR
    g_in = atk_env(t, 0.0030)
    u = np.clip((DUR - t) / 0.022, 0.0, 1.0)
    g_out = 0.5 - 0.5 * np.cos(np.pi * u)
    x *= (g_in * g_out)[:, None]
    x[0, :] = 0.0
    x[-1, :] = 0.0

    peak = float(np.max(np.abs(x)))
    return x * (db_to_lin(TARGET_PEAK_DB) / (peak + 1e-30))


# ---------------------------------------------------------------------------
# 4. Codificação OGG com pico decodificado no alvo
# ---------------------------------------------------------------------------
def write_ogg(path: Path, data: np.ndarray, quality: float = 0.2) -> None:
    """Grava OGG Vorbis 44,1 kHz estéreo em blocos (evita stack overflow no Windows)."""
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2,
                      format="OGG", subtype="VORBIS",
                      compression_level=float(quality)) as fh:
        for i in range(0, len(data), 8192):
            fh.write(data[i:i + 8192])


def _encode_and_measure(path: Path, data: np.ndarray, gain: float,
                        quality: float) -> tuple[float, np.ndarray]:
    """Codifica `data * gain` em OGG e devolve (pico decodificado, áudio decodificado)."""
    write_ogg(path, data * gain, quality)
    decoded, sr = sf.read(str(path), dtype="float64", always_2d=True)
    assert sr == SR and decoded.shape == (N, 2), (sr, decoded.shape)
    return float(np.max(np.abs(decoded))), decoded


def encode_to_target(master_audio: np.ndarray, path: Path) -> tuple[float, float, np.ndarray]:
    """Busca ganho (e nível Vorbis) que deixa o pico DECODIFICADO em TARGET_PEAK_DB.

    O Vorbis quantiza o pico em degraus de ~0,02–0,04 dB e esses degraus mudam
    com o nível de compressão. Para cada nível, o ganho é aproximado de forma
    adaptativa e depois varrido em passos finos de 0,005 dB; vence o candidato
    com menor |pico decodificado − alvo|.
    """
    target = db_to_lin(TARGET_PEAK_DB)

    def err_of(decoded: np.ndarray) -> float:
        return 20.0 * math.log10(float(np.max(np.abs(decoded))) / target)

    # best = (|erro| dB, qualidade, ganho, áudio decodificado)
    best: tuple[float, float, float, np.ndarray] | None = None
    for q in OGG_QUALITIES:
        # 1) aproximação adaptativa
        gain = 1.0
        qbest: tuple[float, float, np.ndarray] | None = None   # (|erro|, ganho, áudio)
        for _ in range(6):
            _, decoded = _encode_and_measure(path, master_audio, gain, q)
            e = err_of(decoded)
            if qbest is None or abs(e) < qbest[0]:
                qbest = (abs(e), gain, decoded)
            if abs(e) < 0.002:
                break
            gain *= db_to_lin(-e) ** 0.9
        assert qbest is not None
        # 2) varredura fina em volta do melhor ganho, se ainda não colou no alvo
        if qbest[0] > 0.0025:
            base_gain = qbest[1]
            for off_db in np.linspace(-0.06, 0.06, 25):
                g = base_gain * db_to_lin(float(off_db))
                _, decoded = _encode_and_measure(path, master_audio, g, q)
                e = err_of(decoded)
                if abs(e) < qbest[0]:
                    qbest = (abs(e), g, decoded)
                if qbest[0] < 0.0015:
                    break
        if best is None or qbest[0] < best[0]:
            best = (qbest[0], q, qbest[1], qbest[2])
        if best[0] < 0.002:
            break

    assert best is not None
    _, best_q, best_gain, _ = best
    # 3) grava definitivamente o melhor candidato e confere o resultado decodificado
    _, decoded = _encode_and_measure(path, master_audio, best_gain, best_q)
    final_err = err_of(decoded)
    if abs(final_err) > best[0] + 0.002:
        for q_try in (best_q, 0.2):
            _, alt = _encode_and_measure(path, master_audio, best_gain, q_try)
            if abs(err_of(alt)) < abs(final_err):
                best_q, decoded, final_err = q_try, alt, err_of(alt)
    print(f"Calibração OGG: erro de pico {final_err:+.4f} dB "
          f"(qualidade {best_q}, ganho {best_gain:.6f}, busca {best[0]:.4f} dB)")
    return best_q, best_gain, decoded


# ---------------------------------------------------------------------------
# 5. Diagnóstico
# ---------------------------------------------------------------------------
def band_shares(x: np.ndarray) -> dict[str, float]:
    mono = np.mean(x, axis=1)
    spec = np.abs(np.fft.rfft(mono)) ** 2
    f = np.fft.rfftfreq(len(mono), 1.0 / SR)
    total = float(np.sum(spec)) + 1e-30
    edges = [(0, 60, "sub<60"), (60, 250, "bass60-250"), (250, 500, "lowmid250-500"),
             (500, 2000, "mid500-2k"), (2000, 6000, "highmid2k-6k"),
             (6000, 22050, "air>6k")]
    return {name: 100.0 * float(np.sum(spec[(f >= a) & (f < b)])) / total
            for a, b, name in edges}


def dominant_hz(x: np.ndarray, t_ini: float, t_fim: float) -> float:
    mono = np.mean(x, axis=1)
    seg = mono[int(round(t_ini * SR)):int(round(t_fim * SR))]
    win = np.hanning(len(seg))
    nfft = 1 << 17
    spec = np.abs(np.fft.rfft(seg * win, nfft))
    f = np.fft.rfftfreq(nfft, 1.0 / SR)
    mask = (f >= 60.0) & (f <= 1000.0)
    return float(f[mask][int(np.argmax(spec[mask]))])


def main() -> None:
    out_path = HERE / OUT_NAME

    mix, wet, diag = build_mix()
    mastered = master(mix)
    _q, gain, decoded = encode_to_target(mastered, out_path)

    peak = float(np.max(np.abs(decoded)))
    peak_db = 20.0 * math.log10(peak + 1e-30)
    rms = rms_db(decoded)
    corr = float(np.corrcoef(decoded[:, 0], decoded[:, 1])[0, 1])
    side = 0.5 * (decoded[:, 0] - decoded[:, 1])
    mid = 0.5 * (decoded[:, 0] + decoded[:, 1])
    width_db = 20.0 * math.log10((float(np.sqrt(np.mean(side * side))) + 1e-20) /
                                 (float(np.sqrt(np.mean(mid * mid))) + 1e-20))
    head_10 = rms_db(decoded[:int(0.010 * SR), :])
    tail_10 = rms_db(decoded[-int(0.010 * SR):, :])
    bands = band_shares(decoded)

    # Envelopes RMS em janelas de 10 ms para achar os ataques e o intervalo
    hop = int(0.005 * SR)
    mono = np.mean(decoded, axis=1)
    env = np.array([np.sqrt(float(np.mean(mono[i:i + hop] ** 2)) + 1e-30)
                    for i in range(0, N - hop, hop)])
    env_db = 20.0 * np.log10(env + 1e-30)

    p1 = dominant_hz(decoded, 0.022, 0.122)
    p2 = dominant_hz(decoded, 0.152, 0.252)

    print("=== AÇÃO INDISPONÍVEL — sel_indisponivel.ogg ===")
    print(f"Arquivo: {out_path}")
    print(f"Formato: OGG Vorbis, {SR} Hz, {decoded.shape[1]} canais, "
          f"{decoded.shape[0]} amostras = {decoded.shape[0] / SR:.4f} s")
    print(f"Ganho de codificação (iteração OGG): {gain:.6f} ({20 * math.log10(gain):+.3f} dB)")
    print(f"Pico decodificado: {peak_db:.3f} dBFS | RMS: {rms:.2f} dBFS | "
          f"crista: {peak_db - rms:.2f} dB | L/R corr: {corr:.3f} | side/mid: {width_db:.1f} dB")
    print(f"Primeira amostra: {decoded[0]} | última amostra: {decoded[-1]}")
    print(f"RMS primeiros 10 ms: {head_10:.2f} dBFS | últimos 10 ms: {tail_10:.2f} dBFS")
    print(f"Pico espectral: 1º toque ≈ {p1:.1f} Hz | 2º toque ≈ {p2:.1f} Hz")
    print(f"Stems pré-master: pico nota1 {diag['nota1_peak_pre']:.3f}, "
          f"nota2 {diag['nota2_peak_pre']:.3f}; halo wet (RMS rel.) {WET_REL_DB:+.1f} dB")
    print("Energia por faixa (%): " + " | ".join(f"{k}={v:.3f}" for k, v in bands.items()))
    print("Envelope RMS (dBFS, janelas de 5 ms):")
    print("  " + " ".join(f"{v:.1f}" for v in env_db))
    print(f"Amostras em full scale: {int(np.sum(np.abs(decoded) >= 1.0))}")

    # Verificações explícitas
    assert decoded.shape == (N, 2) and SR == 44100
    assert abs(peak_db - TARGET_PEAK_DB) < 0.01, peak_db
    assert np.sum(np.abs(decoded) >= 1.0) == 0
    assert head_10 < -55.0, head_10
    assert tail_10 < -40.0, tail_10
    assert bands["air>6k"] < 0.1, bands["air>6k"]
    assert 0.22 <= DUR <= 0.34
    print("OK — pico, duração, canais, início/fim limpos e ausência de agudos dentro do alvo.")


if __name__ == "__main__":
    main()
