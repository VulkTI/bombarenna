#!/usr/bin/env python3
"""Gera `sel_aba.ogg` — som genérico de troca de ABA / navegação do Bombarena.

Toque curto e macio de interface (estéreo, 44,1 kHz, 0,16 s, pico -8,0 dBFS):
  - "tap" arredondado: ruído bem curto filtrado (contato) + corpo tonal suave
    em ~612 -> 659 Hz (E5, micro-glide ascendente) com oitava inferior discreta
    e 2º/3º harmônicos que fecham cedo;
  - brilho de troca: mini whoosh de ~45 ms (ruído em 3 bandas que sobem de
    ~1,5 kHz para ~4 kHz) em mid/side, com leve deslize de pan da esquerda
    para a direita;
  - sem estalo seco nem agudo metálico: ataques de 3-8 ms, passa-baixa de
    4ª ordem em 5,0 kHz (controle acima de ~6,5-7 kHz) e fade-out suave.

Sementes fixas: o áudio gerado é idêntico a cada execução (o contêiner OGG pode mudar
de bytes pelo número de série do stream Vorbis, mas as amostras decodificadas não mudam).
Uso (a partir desta pasta):
    py gerar_sel_aba.py
Saídas na mesma pasta do script:
    sel_aba.wav  (master float32, pré-codificação, pico -8,0 dBFS)
    sel_aba.ogg  (OGG Vorbis 44,1 kHz estéreo, pico decodificado -8,0 dBFS)
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import soundfile as sf

# ----------------------------------------------------------------------------
# Parâmetros globais
# ----------------------------------------------------------------------------
SR = 44100
DUR = 0.160                # s
N = int(round(SR * DUR))   # 7056 amostras
OUT_DIR = Path(__file__).resolve().parent
TARGET_PEAK_DB = -8.0
OGG_COMPRESSION = 0.2      # mesmo padrão do mc_sound.py (qualidade ~0.8)

# 1) Corpo tonal (E5 = 659,25 Hz)
BODY = dict(
    f_start=612.0, f_end=659.25, glide_tau=0.030,
    att=0.008, tau=0.046,
    sub_amp=0.12, sub_att=0.006, sub_tau=0.022,   # oitava abaixo: aquece o contato
    h2_amp=0.20, h2_att=0.005, h2_tau=0.030,
    h3_amp=0.05, h3_att=0.004, h3_tau=0.016,
)
# 2) Contato / tap (ruído curto e filtrado)
TAP = dict(seed=11, lo=400.0, hi=2200.0, order=2, att=0.0030, tau=0.0060, level=0.36, pan=-0.08)
# 3) Brilho de troca (mini whoosh em mid/side)
WHOOSH = dict(
    seed_mid=23, seed_side=41, level=0.25, width=0.50, t0=0.004,
    pan_from=-0.20, pan_to=0.20, pan_time=0.050,
    bands=[
        # (lo, hi, t_peak_rel, tau_fall, peso)
        (1150.0, 2050.0, 0.007, 0.009, 0.75),
        (2050.0, 3300.0, 0.018, 0.011, 1.00),
        (3300.0, 4900.0, 0.029, 0.010, 0.90),
    ],
)
# 4) Master
MASTER = dict(hp_hz=110.0, lp_hz=5000.0, lp_order=4, fade_out=0.045, fade_in=0.0006)


# ----------------------------------------------------------------------------
# Utilidades DSP
# ----------------------------------------------------------------------------
def db_to_lin(db: float) -> float:
    return float(10.0 ** (db / 20.0))


def lin_to_db(x: float) -> float:
    return float(20.0 * np.log10(max(float(x), 1e-15)))


def fft_band(x: np.ndarray, lo: float, hi: float, order: int = 2) -> np.ndarray:
    """Filtro passa-faixa de fase zero (magnitude Butterworth) via FFT."""
    n = len(x)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    fe = np.maximum(f, 1e-9)
    H = 1.0 / np.sqrt((1.0 + (lo / fe) ** (2 * order)) * (1.0 + (f / hi) ** (2 * order)))
    H[0] = 0.0
    return np.fft.irfft(np.fft.rfft(x) * H, n)


def biquad(kind: str, fc: float, q: float) -> tuple[np.ndarray, np.ndarray]:
    """Coeficientes RBJ (lowpass/highpass) normalizados por a0."""
    w0 = 2.0 * np.pi * fc / SR
    cw, sw = np.cos(w0), np.sin(w0)
    alpha = sw / (2.0 * q)
    if kind == "lp":
        b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2]
    elif kind == "hp":
        b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]
    else:
        raise ValueError(kind)
    a = [1 + alpha, -2 * cw, 1 - alpha]
    return np.array(b) / a[0], np.array(a) / a[0]


def biquad_apply(x: np.ndarray, b: np.ndarray, a: np.ndarray) -> np.ndarray:
    """Forma direta I causal (estável, sem pré-ringing)."""
    y = np.zeros_like(x, dtype=np.float64)
    x1 = x2 = y1 = y2 = 0.0
    b0, b1, b2 = b
    _, a1, a2 = a
    for i in range(len(x)):
        xi = float(x[i])
        yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1 = x1, xi
        y2, y1 = y1, yi
        y[i] = yi
    return y


def butter_cascade(x: np.ndarray, kind: str, fc: float, order: int) -> np.ndarray:
    """Butterworth causal (Q das seções). order 2 -> 1 seção; order 4 -> 2 seções."""
    if kind in ("lp", "hp") and order == 4:
        qs = [0.54119610, 1.30656296]
    elif kind in ("lp", "hp") and order == 2:
        qs = [0.70710678]
    else:
        raise ValueError((kind, order))
    y = np.asarray(x, dtype=np.float64).copy()
    for q in qs:
        b, a = biquad(kind, fc, q)
        y = biquad_apply(y, b, a)
    return y


def sin2_ramp(t: np.ndarray, t_att: float) -> np.ndarray:
    """Ataque suave sin² (0 -> 1) em t_att segundos, depois 1."""
    u = np.clip(t / t_att, 0.0, 1.0)
    return np.sin(0.5 * np.pi * u) ** 2


def smoothstep(u: np.ndarray) -> np.ndarray:
    u = np.clip(u, 0.0, 1.0)
    return u * u * (3.0 - 2.0 * u)


def pan_gains(pan: np.ndarray | float) -> tuple[np.ndarray, np.ndarray]:
    """Pan de potência constante: pan -1 (esq.) .. +1 (dir.)."""
    ang = (np.asarray(pan, dtype=np.float64) + 1.0) * (np.pi / 4.0)
    return np.cos(ang), np.sin(ang)


# ----------------------------------------------------------------------------
# Camadas (cada uma retorna estéreo (N, 2) já com pan)
# ----------------------------------------------------------------------------
def layer_body(t: np.ndarray) -> np.ndarray:
    """Corpo tonal suave: seno com micro-glide ascendente + oitava inferior + 2º/3º harmônicos."""
    p = BODY
    f_inst = p["f_end"] + (p["f_start"] - p["f_end"]) * np.exp(-t / p["glide_tau"])
    phase = 2.0 * np.pi * np.cumsum(f_inst) / SR
    phase -= phase[0]

    def env(att: float, tau: float) -> np.ndarray:
        return sin2_ramp(t, att) * np.exp(-np.maximum(t - att, 0.0) / tau)

    body = env(p["att"], p["tau"]) * np.sin(phase)
    body += p["sub_amp"] * env(p["sub_att"], p["sub_tau"]) * np.sin(0.5 * phase + 0.2)
    body += p["h2_amp"] * env(p["h2_att"], p["h2_tau"]) * np.sin(2.0 * phase + 0.35)
    body += p["h3_amp"] * env(p["h3_att"], p["h3_tau"]) * np.sin(3.0 * phase + 0.8)
    return np.stack([body, body], axis=1)


def layer_tap_noise(t: np.ndarray) -> np.ndarray:
    """Ruído curto e filtrado (contato arredondado do tap), sem estalo seco."""
    p = TAP
    rng = np.random.default_rng(p["seed"])
    noise = rng.standard_normal(N)
    noise = fft_band(noise, p["lo"], p["hi"], p["order"])
    noise /= np.sqrt(np.mean(noise ** 2))  # RMS unitário antes do envelope
    env = sin2_ramp(t, p["att"]) * np.exp(-np.maximum(t - p["att"], 0.0) / p["tau"])
    sig = p["level"] * noise * env
    gl, gr = pan_gains(p["pan"])
    norm = np.sqrt(2.0)  # compensa o -3 dB do centro do pan de potência constante
    return np.stack([sig * gl * norm, sig * gr * norm], axis=1)


def whoosh_envelope(tb: np.ndarray, t_peak: float, tau_fall: float) -> np.ndarray:
    """Bump assimétrico: sobe em sin² até t_peak, decai exponencialmente."""
    e = np.zeros_like(tb)
    rise = (tb >= 0.0) & (tb <= t_peak)
    fall = tb > t_peak
    e[rise] = np.sin(0.5 * np.pi * tb[rise] / t_peak) ** 2
    e[fall] = np.exp(-(tb[fall] - t_peak) / tau_fall)
    return e


def layer_whoosh(t: np.ndarray) -> np.ndarray:
    """Mini whoosh de troca: ruído em 3 bandas que sobem de frequência; mid/side + pan L->R."""
    p = WHOOSH
    tb = t - p["t0"]
    rng_m = np.random.default_rng(p["seed_mid"])
    rng_s = np.random.default_rng(p["seed_side"])
    wm = rng_m.standard_normal(N)
    ws = rng_s.standard_normal(N)
    mid = np.zeros(N)
    side = np.zeros(N)
    wnorm = np.sqrt(sum(b[4] ** 2 for b in p["bands"]))
    for lo, hi, tp, tau, w in p["bands"]:
        bm = fft_band(wm, lo, hi, 2)
        bs = fft_band(ws, lo, hi, 2)
        bm /= np.sqrt(np.mean(bm ** 2))  # RMS unitário por banda
        bs /= np.sqrt(np.mean(bs ** 2))
        env = whoosh_envelope(tb, tp, tau)
        mid += (w / wnorm) * bm * env
        side += (w / wnorm) * bs * env
    u = smoothstep(t / p["pan_time"])
    pan = p["pan_from"] + (p["pan_to"] - p["pan_from"]) * u
    gl, gr = pan_gains(pan)
    norm = np.sqrt(2.0) * p["level"]
    left = norm * (mid * gl + p["width"] * side)
    right = norm * (mid * gr - p["width"] * side)
    return np.stack([left, right], axis=1)


# ----------------------------------------------------------------------------
# Master
# ----------------------------------------------------------------------------
def master_chain(mix: np.ndarray, t: np.ndarray) -> np.ndarray:
    """EQ causal (HP 110 Hz + LP 4ª ordem), micro-fade de entrada, fade-out suave, sem DC."""
    out = np.array(mix, dtype=np.float64, copy=True)
    for ch in range(out.shape[1]):
        y = butter_cascade(out[:, ch], "hp", MASTER["hp_hz"], 2)
        y = butter_cascade(y, "lp", MASTER["lp_hz"], MASTER["lp_order"])
        out[:, ch] = y
    fin = sin2_ramp(t, MASTER["fade_in"])
    t_fo = DUR - MASTER["fade_out"]
    u = np.clip((t - t_fo) / MASTER["fade_out"], 0.0, 1.0)
    fout = np.cos(0.5 * np.pi * u) ** 2
    out *= (fin * fout)[:, None]
    out -= np.mean(out, axis=0, keepdims=True)
    out[0, :] = 0.0
    out[-1, :] = 0.0
    return out


def build_master() -> tuple[np.ndarray, dict]:
    t = np.arange(N, dtype=np.float64) / SR
    layers = {
        "corpo": layer_body(t),
        "tap": layer_tap_noise(t),
        "whoosh": layer_whoosh(t),
    }
    mix = master_chain(sum(layers.values()), t)

    # Diagnóstico: energia (RMS²) e pico de cada camada depois do EQ/fades, antes de normalizar
    diag = {}
    total_e = 0.0
    tmp = {}
    for name, sig in layers.items():
        y = master_chain(sig, t)
        e = float(np.mean(y ** 2))
        tmp[name] = (e, float(np.max(np.abs(y))))
        total_e += e
    for name, (e, pk) in tmp.items():
        diag[name] = {"energia_pct": 100.0 * e / total_e, "pico_rel": pk}

    # Normaliza para o pico alvo (pré-codificação)
    peak = float(np.max(np.abs(mix)))
    mix *= db_to_lin(TARGET_PEAK_DB) / peak
    return mix, diag


def _encode_ogg(path: Path, data: np.ndarray) -> None:
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=2,
                      format="OGG", subtype="VORBIS",
                      compression_level=OGG_COMPRESSION) as fh:
        step = 8192
        for i in range(0, len(data), step):
            fh.write(data[i:i + step])


def encode_ogg_to_target(master: np.ndarray, out_path: Path, target_db: float,
                         scan_db: tuple[float, float] = (-0.14, 0.02),
                         scan_step_db: float = 0.002) -> dict:
    """Codifica OGG Vorbis e varre o ganho (em dB, passo fino) até o pico DECODIFICADO
    ficar em target_db. O encoder Vorbis quantiza o pico em degraus de ~0,05 dB, então
    a varredura determinística acha o ganho que encosta no alvo (em vez de iterar às cegas)."""
    lo, hi = scan_db
    n_steps = int(round((hi - lo) / scan_step_db))
    tmp = out_path.with_name(out_path.stem + ".tmp.ogg")
    best = None
    for k in range(n_steps + 1):
        off_db = lo + k * scan_step_db
        gain = 10.0 ** (off_db / 20.0)
        _encode_ogg(tmp, np.clip(master * gain, -1.0, 1.0))
        dec, _ = sf.read(str(tmp), dtype="float64", always_2d=True)
        pk_db = lin_to_db(np.max(np.abs(dec)))
        err = abs(pk_db - target_db)
        # empate: prefira não passar do alvo
        key = (round(err, 6), 0 if pk_db <= target_db + 1e-9 else 1)
        if best is None or key < best[0]:
            best = (key, gain, pk_db, off_db)
    _, gain, pk_db, off_db = best
    tmp.unlink()
    # regrava o arquivo final com o MELHOR ganho encontrado (o tmp continha o último testado)
    _encode_ogg(out_path, np.clip(master * gain, -1.0, 1.0))
    dec, sr_dec = sf.read(str(out_path), dtype="float64", always_2d=True)
    return {
        "gain_final": gain,
        "offset_db": off_db,
        "passos_varridos": n_steps + 1,
        "dec_peak_db": lin_to_db(np.max(np.abs(dec))),
        "dec_frames": int(dec.shape[0]),
        "dec_sr": int(sr_dec),
        "dec_channels": int(dec.shape[1]),
        "dec_rms_db": lin_to_db(np.sqrt(np.mean(dec ** 2))),
    }


def main() -> int:
    master, diag = build_master()
    wav_path = OUT_DIR / "sel_aba.wav"
    sf.write(str(wav_path), master, SR, format="WAV", subtype="FLOAT")

    ogg_path = OUT_DIR / "sel_aba.ogg"
    enc = encode_ogg_to_target(master, ogg_path, TARGET_PEAK_DB)

    print(f"master WAV: {wav_path}")
    print(f"  frames={N} sr={SR} canais=2 dur={N / SR:.4f}s pico=-8.00 dBFS (float32)")
    print("  camadas (pós-EQ, antes do master): "
          + ", ".join(f"{k}={v['energia_pct']:.1f}% energia (pico rel {v['pico_rel']:.2f})"
                      for k, v in diag.items()))
    print(f"OGG: {ogg_path}")
    print(f"  varredura de ganho: {enc['passos_varridos']} passos; melhor offset={enc['offset_db']:+.3f} dB "
          f"(ganho={enc['gain_final']:.5f})")
    print(f"  decodificado: {enc['dec_frames']} frames, {enc['dec_sr']} Hz, "
          f"{enc['dec_channels']} canais, {enc['dec_frames'] / enc['dec_sr']:.4f} s, "
          f"pico={enc['dec_peak_db']:.3f} dBFS, RMS={enc['dec_rms_db']:.2f} dBFS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
