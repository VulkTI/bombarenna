#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — SFX `sel_tempo.ogg` (seletor de tempo / relógio da rodada).

Revisão (pedido do usuário): o som termina logo após o PRIMEIRO "tic" — só a
primeira batida de madeira (B5, pan leve à esquerda), sem o "tac" e sem a nota
A5 de confirmação. Duração 0,090 s.

Síntese procedural própria (numpy + soundfile), determinística:
  1) "tic"  — batida de madeira macia (modos ressonantes + corpo grave + baqueta
              filtrada), pan leve à esquerda.

Timbre: ressonância em 600–1200 Hz, corpo low-mid (250–500 Hz) para o "quente"
de madeira; parciais altos contidos + passa-baixas suave em ~5,6 kHz (nada de
estridência > 7 kHz, sem estalo cortante). Nada de metal: sem parciais densos
ou muito inharmônicos; ataque de ~1,9 ms em coseno levantado.

Estéreo: tic levemente à esquerda (pan -0.26); matriz M/S com SIDE_GAIN=1.45
abre a imagem mantendo o equilíbrio L/R (mono fold-down praticamente sem perda).

Uso (a partir de qualquer pasta):
    py gerar_sel_tempo.py
Saída (na pasta do próprio script):
    sel_tempo.wav   — intermediário sem perdas (PCM 24 bits, 44,1 kHz, estéreo)
    sel_tempo.ogg   — entrega: OGG Vorbis 44,1 kHz, estéreo, pico decodificado -7,0 dBFS
    _medicoes.json  — medições da síntese/encodificação (usado no info.txt)
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path

import numpy as np
import soundfile as sf

# ----------------------------------------------------------------------------
# Parâmetros do desenho sonoro
# ----------------------------------------------------------------------------
SR = 44100
DUR = 0.090                     # duração total (s) — só o primeiro "tic"
N = int(round(SR * DUR))        # 3969 amostras
PEAK_DB = -7.0                  # pico decodificado alvo (dBFS)
SEED = 20270101
OGG_COMPRESSION = 0.08          # libsndfile: 0 = melhor qualidade, 1 = menor arquivo

# Início do único gesto: o "tic" de madeira (B5), em 0 ms.
T_TIC = 0.000

# Altura do "tic" (B5)
TIC_HZ = 987.77                 # B5 — madeira mais clara ("tic")

# Pan (equal-power; -1 = esquerda, +1 = direita)
TIC_PAN = -0.26
# Largura estéreo em matriz M/S (1.0 = sem alargar).
SIDE_GAIN = 1.45

# Amplitude do gesto (antes da normalização final para -7,0 dBFS)
G_TIC = 0.570

# Filtros de master (zero-fase, via FFT com padding)
MASTER_HP_HZ = 90.0
MASTER_LP_HZ = 5600.0
MASTER_ORDER = 2

FADE_IN_S = 0.0005
# O próprio "tic" já termina em zero (fade de 14 ms dentro do clipe de 86 ms);
# no master fica só um fade curto de segurança nos últimos 6 ms do arquivo.
FADE_OUT_S = 0.006


# ----------------------------------------------------------------------------
# Utilidades de DSP
# ----------------------------------------------------------------------------
def smooth_attack(t: np.ndarray, attack_s: float) -> np.ndarray:
    """Rampa de ataque em coseno levantado (0 -> 1), sem degrau/estalo."""
    return 0.5 - 0.5 * np.cos(np.pi * np.clip(t / max(attack_s, 1e-9), 0.0, 1.0))


def raised_cos_fade(n: int, fade_n: int, at_start: bool) -> np.ndarray:
    env = np.ones(n, dtype=np.float64)
    fade_n = int(min(max(fade_n, 1), n))
    w = 0.5 - 0.5 * np.cos(np.pi * np.arange(fade_n) / fade_n)
    if at_start:
        env[:fade_n] *= w
    else:
        env[n - fade_n:] *= w[::-1]
    return env


def eq_curve(freqs: np.ndarray, sr: int, hp=None, lp=None, order: int = 2) -> np.ndarray:
    """Magnitude de filtros Butterworth (HP e/ou LP) aplicada no domínio da frequência."""
    mag = np.ones_like(freqs, dtype=np.float64)
    if hp is not None:
        r = (freqs / hp) ** order
        mag *= r / np.sqrt(1.0 + r * r)
    if lp is not None:
        r = (freqs / lp) ** order
        mag *= 1.0 / np.sqrt(1.0 + r * r)
    return mag


def fft_filter(x: np.ndarray, sr: int, hp=None, lp=None, order: int = 2, pad: int = 4096) -> np.ndarray:
    """Filtro zero-fase (magnitude Butterworth) com padding para não haver wrap circular."""
    x = np.asarray(x, dtype=np.float64)
    n = x.shape[0]
    scale = np.max(np.abs(x)) or 1.0
    padded = np.zeros(n + 2 * pad, dtype=np.float64)
    padded[pad:pad + n] = x / scale
    freqs = np.fft.rfftfreq(padded.size, 1.0 / sr)
    spec = np.fft.rfft(padded) * eq_curve(freqs, sr, hp=hp, lp=lp, order=order)
    y = np.fft.irfft(spec, n=padded.size)[pad:pad + n]
    return y * scale


def band_noise_burst(n: int, sr: int, f_lo: float, f_hi: float, rng: np.random.Generator) -> np.ndarray:
    """Ruído branco filtrado (banda com bordas suaves) normalizado para RMS 1."""
    raw = rng.standard_normal(n + 4096)
    freqs = np.fft.rfftfreq(raw.size, 1.0 / sr)
    # passa-banda em coseno levantado nas bordas (1/3 de oitava)
    lo_w = np.clip((freqs / f_lo - 0.82) / 0.36, 0.0, 1.0)
    hi_w = np.clip((f_hi * 1.22 - freqs) / (f_hi * 0.44), 0.0, 1.0)
    shape = (0.5 - 0.5 * np.cos(np.pi * lo_w)) * (0.5 - 0.5 * np.cos(np.pi * hi_w))
    y = np.fft.irfft(np.fft.rfft(raw) * shape, n=raw.size)[2048:2048 + n]
    rms = float(np.sqrt(np.mean(y * y)))
    return y / rms if rms > 0 else y


def pan_gains(pan: float) -> tuple[float, float]:
    """Pan equal-power (-1..+1)."""
    theta = (float(pan) + 1.0) * (math.pi / 4.0)
    return math.cos(theta), math.sin(theta)


# ----------------------------------------------------------------------------
# Vozes
# ----------------------------------------------------------------------------
def wood_hit(dur: float, f0: float, *, tau_main: float, tau_body: float,
             body_ratio: float, body_amp: float, partial_mix: float,
             mallet_amp: float, mallet_band: tuple[float, float],
             attack_s: float, seed: int, noise_rms_lr: tuple[float, float] = (1.0, 1.0)) -> np.ndarray:
    """Batida de madeira macia (mono): modos ressonantes + corpo + baqueta ruidosa.

    - f0           : ressonância principal (Hz), no centro da região 600–1200 Hz
    - tau_main     : decaimento do modo principal (s)
    - body_ratio   : f0 / frequência do corpo grave (caixa de madeira)
    - partial_mix  : escala dos parciais de madeira (curtos, levemente inharmônicos)
    - mallet_amp   : nível do "tok" de baqueta (ruído em banda, bem curto)
    """
    n = int(round(dur * SR))
    t = np.arange(n, dtype=np.float64) / SR
    att = smooth_attack(t, attack_s)

    # Modo principal (ressonância de madeira)
    main = np.sin(2.0 * np.pi * f0 * t) * np.exp(-t / tau_main)

    # Corpo grave: dá o "toc" quente de caixa de madeira (250–380 Hz)
    fb = f0 / body_ratio
    body = body_amp * np.sin(2.0 * np.pi * fb * t + 0.25) * np.exp(-t / tau_body)

    # Parciais de madeira: poucos, curtos e pouco inharmônicos (sem caráter metálico)
    p_a = 0.26 * np.sin(2.0 * np.pi * (f0 * 2.42) * t + 0.55) * np.exp(-t / 0.0110)
    p_b = 0.15 * np.sin(2.0 * np.pi * (f0 * 1.54) * t + 1.00) * np.exp(-t / 0.0175)
    p_c = 0.06 * np.sin(2.0 * np.pi * (f0 * 3.72) * t + 0.20) * np.exp(-t / 0.0052)
    partials = partial_mix * (p_a + p_b + p_c)

    # Baqueta: ruído em banda (650 Hz–2,7 kHz), bem curto, envelopes suaves
    rng_l = np.random.default_rng(seed)
    rng_r = np.random.default_rng(seed + 7919)
    nb_l = band_noise_burst(n, SR, mallet_band[0], mallet_band[1], rng_l)
    nb_r = band_noise_burst(n, SR, mallet_band[0], mallet_band[1], rng_r)
    nb_env = (1.0 - np.exp(-t / 0.0009)) * np.exp(-t / 0.0040)
    nb_att = smooth_attack(t, 0.0012)
    mallet_l = mallet_amp * noise_rms_lr[0] * nb_l * nb_env * nb_att
    mallet_r = mallet_amp * noise_rms_lr[1] * nb_r * nb_env * nb_att

    core = att * (main + body + partials)
    left = core + mallet_l
    right = core + mallet_r

    tail = raised_cos_fade(n, int(0.014 * SR), at_start=False)
    return np.stack([left * tail, right * tail], axis=1)


def confirm_note(dur: float, f0: float, *, tau: float, attack_s: float,
                 bloom_cents: float = 3.5, bloom_tau: float = 0.016) -> np.ndarray:
    """Nota límpida de confirmação (estéreo): aditiva 1–4 harmônicos, ataque macio,
    leve 'bloom' de afinação no ataque (alguns cents, sem vibrato) e cauda curta.
    O fundamental fica centralizado; o 2º harmônico ganha um leve 'sheen' estéreo
    (duas cópias dessintonizadas ±3 Hz, bem baixas) para abrir a imagem sem
    comprometer o mono."""
    n = int(round(dur * SR))
    t = np.arange(n, dtype=np.float64) / SR

    # Pequeno deslocamento de afinação que decai (dá vida orgânica, não é vibrato)
    f_inst = f0 * np.power(2.0, (bloom_cents * np.exp(-t / bloom_tau)) / 1200.0)
    phase = 2.0 * np.pi * np.cumsum(f_inst) / SR

    att = smooth_attack(t, attack_s)
    h1 = 1.000 * np.sin(phase) * np.exp(-t / tau)
    h2 = 0.160 * np.sin(2.0 * phase + 0.15) * np.exp(-t / (tau * 0.55))
    h3 = 0.048 * np.sin(3.0 * phase + 0.40) * np.exp(-t / (tau * 0.36))
    h4 = 0.014 * np.sin(4.0 * phase + 0.10) * np.exp(-t / (tau * 0.28))
    core = att * (h1 + h2 + h3 + h4)

    # "Sheen" estéreo no 2º harmônico (2*f0 ± 3 Hz), envelope curto e suave
    env_w = att * np.exp(-t / (tau * 0.48))
    wide_l = 0.060 * np.sin(2.0 * np.pi * (2.0 * f0 - 3.0) * t + 0.15) * env_w
    wide_r = 0.060 * np.sin(2.0 * np.pi * (2.0 * f0 + 3.0) * t + 0.15) * env_w

    tail = raised_cos_fade(n, int(0.028 * SR), at_start=False)
    left = (core + wide_l) * tail
    right = (core + wide_r) * tail
    return np.stack([left, right], axis=1)


def widen_ms(buf: np.ndarray, side_gain: float) -> np.ndarray:
    """Alargamento M/S: M = (L+R)/2 intacto, S = (L-R)/2 * side_gain.
    Preserva o centro e o equilíbrio L/R (não há interferência coerente de
    'sala' sobre a nota), e mantém compatibilidade mono perfeita do mid."""
    mid = (buf[:, 0] + buf[:, 1]) * 0.5
    side = (buf[:, 0] - buf[:, 1]) * 0.5 * float(side_gain)
    return np.stack([mid + side, mid - side], axis=1)


def place(buf: np.ndarray, clip: np.ndarray, t0: float) -> None:
    """Soma um clipe estéreo em buf a partir de t0 (corta se passar do fim)."""
    i0 = int(round(t0 * SR))
    i1 = min(buf.shape[0], i0 + clip.shape[0])
    if i1 > i0:
        buf[i0:i1] += clip[: i1 - i0]


# ----------------------------------------------------------------------------
# Construção do som
# ----------------------------------------------------------------------------
def build() -> tuple[np.ndarray, dict]:
    buf = np.zeros((N, 2), dtype=np.float64)

    # --- "tic": madeira mais clara e um pouco mais curta (B5) -----------------
    tic = wood_hit(
        0.086, TIC_HZ,
        tau_main=0.029, tau_body=0.021, body_ratio=3.05, body_amp=0.36,
        partial_mix=1.00, mallet_amp=0.150, mallet_band=(750.0, 3000.0),
        attack_s=0.0019, seed=SEED,
    )
    gl, gr = pan_gains(TIC_PAN)
    tic_p = tic * np.array([gl, gr]) * (G_TIC / 0.70710678)
    place(buf, tic_p, T_TIC)

    # (Revisão: sem "tac" e sem nota A5 — o som acaba junto com o primeiro "tic".)

    # --- Largura estéreo (M/S): abre o lado --------------------------------------------------
    buf = widen_ms(buf, SIDE_GAIN)

    # --- Master: passa-altas + passa-baixas suave (controla >7 kHz), fades ----
    for ch in range(2):
        buf[:, ch] = fft_filter(buf[:, ch], SR, hp=MASTER_HP_HZ, lp=MASTER_LP_HZ, order=MASTER_ORDER)

    # remove DC residual
    buf -= buf.mean(axis=0, keepdims=True)

    # fades de segurança nas pontas (começa e termina em zero)
    buf *= raised_cos_fade(N, int(round(FADE_IN_S * SR)), at_start=True)[:, None]
    buf *= raised_cos_fade(N, int(round(FADE_OUT_S * SR)), at_start=False)[:, None]

    # normaliza pico para -7,0 dBFS
    target = 10.0 ** (PEAK_DB / 20.0)
    buf *= target / float(np.max(np.abs(buf)))

    meta = {
        "sr": SR, "n": N, "dur": N / SR, "peak_db_target": PEAK_DB,
        "tic_hz": TIC_HZ,
        "t_tic": T_TIC,
        "tic_pan": TIC_PAN, "side_gain": SIDE_GAIN,
        "g_tic": G_TIC,
        "master_hp_hz": MASTER_HP_HZ, "master_lp_hz": MASTER_LP_HZ, "master_order": MASTER_ORDER,
        "fade_out_s": FADE_OUT_S,
        "seed": SEED,
    }
    return buf, meta


# ----------------------------------------------------------------------------
# Exportação
# ----------------------------------------------------------------------------
def encode_ogg_exact(wav_data: np.ndarray, out_path: Path, target_peak_db: float,
                     compression: float = OGG_COMPRESSION, tol_db: float = 0.015) -> dict:
    """Codifica em OGG Vorbis iterando o ganho de entrada até o PICO DECODIFICADO
    ficar em target_peak_db (dentro de tol_db). Nunca amplifica além do necessário."""
    target = 10.0 ** (target_peak_db / 20.0)
    tmp = out_path.with_name(out_path.stem + ".tmp.ogg")
    gain = 1.0
    log = []
    best = None  # (abs(err_db), gain, sr_dec)
    for attempt in range(14):
        data = wav_data * gain
        peak_in = float(np.max(np.abs(data)))
        if peak_in >= 1.0:
            raise RuntimeError("sinal interno passaria de 0 dBFS antes do encoder")
        with sf.SoundFile(str(tmp), "w", samplerate=SR, channels=2, format="OGG",
                          subtype="VORBIS", compression_level=float(compression)) as fh:
            step = 8192
            for i in range(0, data.shape[0], step):
                fh.write(data[i:i + step])
        dec, sr_dec = sf.read(str(tmp), dtype="float64", always_2d=True)
        pk = float(np.max(np.abs(dec)))
        err_db = 20.0 * math.log10(pk / target)
        log.append({"attempt": attempt + 1, "gain": gain, "peak_dec_db": 20.0 * math.log10(pk),
                    "err_db": err_db, "dec_sr": int(sr_dec), "dec_frames": int(dec.shape[0])})
        if best is None or abs(err_db) < best[0]:
            best = (abs(err_db), gain, int(sr_dec))
        if abs(err_db) <= tol_db:
            break
        gain *= (target / pk) ** 0.92
    # o encoder Vorbis quantiza o pico em degraus: se não cair dentro da tolerância,
    # regrava com o ganho que chegou mais perto e usa esse decodificado.
    best_err, best_gain, best_sr = best
    data = wav_data * best_gain
    with sf.SoundFile(str(tmp), "w", samplerate=SR, channels=2, format="OGG",
                      subtype="VORBIS", compression_level=float(compression)) as fh:
        step = 8192
        for i in range(0, data.shape[0], step):
            fh.write(data[i:i + step])
    dec, sr_dec = sf.read(str(tmp), dtype="float64", always_2d=True)
    os.replace(tmp, out_path)
    return {"gain_final": best_gain, "attempts": log, "decoded": dec, "decoded_sr": sr_dec,
            "best_abs_err_db": best_err}


def main() -> None:
    here = Path(__file__).resolve().parent
    wav_path = here / "sel_tempo.wav"
    ogg_path = here / "sel_tempo.ogg"
    meta_path = here / "_medicoes.json"

    buf, meta = build()

    # 1) intermediário sem perdas (PCM 24 bits)
    sf.write(str(wav_path), buf, SR, format="WAV", subtype="PCM_24")

    # 2) OGG Vorbis com pico decodificado exato
    enc = encode_ogg_exact(buf, ogg_path, PEAK_DB)
    dec = enc["decoded"]

    # 3) medições de conferência
    def db(x: float) -> float:
        return 20.0 * math.log10(max(float(x), 1e-12))

    mono_wav = buf.mean(axis=1)
    mono_ogg = dec.mean(axis=1)
    corr = float(np.corrcoef(dec[:, 0], dec[:, 1])[0, 1])

    # defeito de quantização: sinal decodificado vs. fonte (alinhado ao mesmo tamanho)
    nmin = min(dec.shape[0], buf.shape[0])
    err = dec[:nmin] - buf[:nmin]
    snr = 10.0 * math.log10(float(np.sum(buf[:nmin] ** 2)) / max(float(np.sum(err ** 2)), 1e-20))

    # janelas de verificação
    def window_peak_db(sig: np.ndarray, t0: float, t1: float) -> float:
        i0, i1 = int(t0 * SR), min(int(t1 * SR), sig.shape[0])
        return db(np.max(np.abs(sig[i0:i1])))

    def window_lr_db(sig: np.ndarray, t0: float, t1: float) -> float:
        i0, i1 = int(t0 * SR), min(int(t1 * SR), sig.shape[0])
        return (db(np.sqrt(np.mean(sig[i0:i1, 0] ** 2)))
                - db(np.sqrt(np.mean(sig[i0:i1, 1] ** 2))))

    # centroide espectral (FFT de todo o trecho)
    spec = np.abs(np.fft.rfft(dec[:, 0] * np.hanning(dec.shape[0])))
    fr = np.fft.rfftfreq(dec.shape[0], 1.0 / SR)
    centroid = float(np.sum(fr * spec) / np.sum(spec))

    # atenuação medida nas bandas altas (para documentar ">7 kHz controlado")
    def band_rms_db(sig: np.ndarray, f0: float, f1: float) -> float:
        s = np.fft.rfft(sig)
        f = np.fft.rfftfreq(len(sig), 1.0 / SR)
        m = (f >= f0) & (f < f1)
        e = np.sum(np.abs(s[m]) ** 2) * 2.0 / (len(sig) ** 2)
        return 10.0 * math.log10(max(e, 1e-20))

    meas = {
        **meta,
        "ogg_bytes": ogg_path.stat().st_size,
        "wav_bytes": wav_path.stat().st_size,
        "ogg_compression_level": OGG_COMPRESSION,
        "ogg_encode_gain": enc["gain_final"],
        "ogg_encode_attempts": enc["attempts"],
        "ogg_frames": int(dec.shape[0]),
        "ogg_sr": int(enc["decoded_sr"]),
        "ogg_peak_db": db(np.max(np.abs(dec))),
        "wav_peak_db": db(np.max(np.abs(buf))),
        "ogg_rms_db": db(np.sqrt(np.mean(dec ** 2))),
        "wav_rms_db": db(np.sqrt(np.mean(buf ** 2))),
        "ogg_crest_db": db(np.max(np.abs(dec)) / np.sqrt(np.mean(dec ** 2))),
        "ogg_dc_l": float(dec[:, 0].mean()),
        "ogg_dc_r": float(dec[:, 1].mean()),
        "first_sample_ogg": [float(dec[0, 0]), float(dec[0, 1])],
        "last_sample_ogg": [float(dec[-1, 0]), float(dec[-1, 1])],
        "first_0p5ms_peak_db": db(np.max(np.abs(dec[: int(0.0005 * SR)]))),
        "last_5ms_peak_db": db(np.max(np.abs(dec[-int(0.005 * SR):]))),
        "last_1ms_peak_db": db(np.max(np.abs(dec[-int(0.001 * SR):]))),
        "peak_tic_db": window_peak_db(dec, 0.0, DUR),
        "stereo_corr": corr,
        "rms_l_db": db(np.sqrt(np.mean(dec[:, 0] ** 2))),
        "rms_r_db": db(np.sqrt(np.mean(dec[:, 1] ** 2))),
        "lr_balance_db": db(np.sqrt(np.mean(dec[:, 0] ** 2))) - db(np.sqrt(np.mean(dec[:, 1] ** 2))),
        "mono_fold_loss_db": db(np.sqrt(np.mean(mono_ogg ** 2)))
                             - db(np.sqrt((np.mean(dec[:, 0] ** 2) + np.mean(dec[:, 1] ** 2)) / 2.0)),
        "lr_section_db": {
            "tic": window_lr_db(dec, 0.0, DUR),
        },
        "snr_vs_wav_db": snr,
        "centroid_hz": centroid,
        "band_rms_db": {
            "60-250": band_rms_db(dec[:, 0], 60, 250),
            "250-500": band_rms_db(dec[:, 0], 250, 500),
            "500-1200": band_rms_db(dec[:, 0], 500, 1200),
            "1200-2000": band_rms_db(dec[:, 0], 1200, 2000),
            "2000-6000": band_rms_db(dec[:, 0], 2000, 6000),
            "6000-12000": band_rms_db(dec[:, 0], 6000, 12000),
            "12000-22050": band_rms_db(dec[:, 0], 12000, 22050),
        },
        "full_scale_samples": int(np.sum(np.abs(dec) >= 0.9999)),
        "clipped_samples": int(np.sum(np.abs(dec) >= 1.0)),
    }
    meta_path.write_text(json.dumps(meas, indent=2, ensure_ascii=False), encoding="utf-8")

    # resumo no console
    print(f"WAV: {wav_path}  ({wav_path.stat().st_size} bytes)")
    print(f"OGG: {ogg_path}  ({ogg_path.stat().st_size} bytes)")
    print(f"OGG decodificado: {dec.shape[0]} amostras @ {enc['decoded_sr']} Hz, "
          f"{dec.shape[0] / enc['decoded_sr']:.4f} s")
    print(f"Pico OGG: {meas['ogg_peak_db']:.3f} dBFS | RMS: {meas['ogg_rms_db']:.2f} dBFS | "
          f"crista: {meas['ogg_crest_db']:.2f} dB | SNR vs WAV: {snr:.2f} dB")
    print(f"Pan: tic {TIC_PAN:+.2f} | corr estéreo: {corr:.3f}")
    print(f"Pico do tic: {meas['peak_tic_db']:.2f} dBFS")
    print(f"Primeira amostra: {meas['first_sample_ogg']} | última: {meas['last_sample_ogg']} | "
          f"últimos 1 ms: {meas['last_1ms_peak_db']:.1f} dBFS | >=0,9999: {meas['full_scale_samples']}")


if __name__ == "__main__":
    main()
