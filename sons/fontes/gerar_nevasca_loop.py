#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sintetiza o leito de nevasca continua do Laboratorio Abandonado (v2).

Saida:
    public/assets/audio/nevasca_loop.ogg   OGG Vorbis 44,1 kHz mono, loop exato de 16,0 s

Uso (a partir da raiz do projeto):
    py sons/fontes/gerar_nevasca_loop.py          # regenera o OGG
    py sons/fontes/gerar_nevasca_loop.py --wav    # + WAV float em tmp_sfx/ para inspecao

Requisitos: Python 3 com numpy e soundfile. Deterministico (seed fixa).

Rework v2 (pedido do usuario: "nao gostei do efeito sonoro da nevasca")
-----------------------------------------------------------------------
O leito v1 tinha tres bandas estreitas de "uivo" (415/690/1080 Hz) que soavam
como assobio ressonante, chiado forte de granizo (2,6-9 kHz) e 330 estalos
secos: lembrava estática/ruido de radio. O v2 troca isso por um VENDAVAL
POLAR COESO, sem nenhum tom ou ressonancia estreita:
  1. pressao_grave   26-110 Hz: parede de ar frio (ruido marrom + sub).
  2. massa_vento     80-420 Hz: corpo encorpado do vento, com respiracao lenta.
  3. corrente_media  280-1100 Hz: massa de ar em movimento (realce LARGO em
                     ~520 Hz, largura ~0,9 oitava - sem pico ressonante).
  4. sopro_frio      850-3600 Hz: ar gelado correndo, inclinacao suave; so
                     aparece de fato nas rajadas (sem chiado constante).
  5. poeira_neve     2200-6000 Hz: cintilacao macia de neve levantada, bem
                     baixa, com AM granular suave (20-90 Hz, profundidade curta).
  6. brilho_cristal  4800-9500 Hz: veu cristalino sutil que cresce nas cristas.
  7. graos_gelo       ~140 cristais finos (4,5-9,5 kHz, 0,4-1,6 ms), discretos,
                     sem estalos duros, concentrados nas rajadas.
  8. sub_pressao      22-48 Hz discreto para dar peso em telas/headphone.

O loop e perfeito por construcao (tudo circular em N = 705 600 amostras):
ruido moldado nos bins da rfft, LFOs com ciclos INTEIROS por volta, rajadas
como gaussianas periodicas (distancia circular) e graos somados com indice
modulo N. Sem fade de entrada/saida (o cliente faz o fade pelo ganho do no).
Dois grandes swells por volta (4,2 s e 11,6 s) com vale profundo entre eles:
o vento "respira" sem nunca parar. Saturacao suave tanh(0,55*x) e pico
-1,0 dBFS medido depois de decodificar o OGG (reajusta ganho e recodifica).
"""
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
LOOP_SECONDS = 16.0
N = int(round(SR * LOOP_SECONDS))        # 705 600 amostras
SEED = 0xB1261A2
PEAK_DB = -1.0
OGG_QUALITY = 0.5
SOFT_DRIVE = 0.36

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT_OGG = ROOT / "public" / "assets" / "audio" / "nevasca_loop.ogg"
TMP = ROOT / "tmp_sfx"

FREQS = np.maximum(np.fft.rfftfreq(N, 1.0 / SR), 1e-3)
T = np.arange(N) / SR


def db(x):
    return 10.0 ** (x / 20.0)


def to_db(x):
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


def circular_noise(rng, shape_fn):
    """Ruido gaussiano de comprimento N moldado no dominio da FFT (circular). RMS 1."""
    w = rng.standard_normal(N)
    X = np.fft.rfft(w - w.mean())
    X *= shape_fn(FREQS)
    X[0] = 0.0
    y = np.fft.irfft(X, N)
    y -= y.mean()
    return y / (np.std(y) + 1e-12)


def bandpass(lo, hi, order=2, tilt=0.0, f_tilt=300.0):
    """|H(f)| de passa-banda (lo, hi) com inclinacao f^-tilt."""
    def shape(f):
        hp = (f / lo) ** order / np.sqrt(1.0 + (f / lo) ** (2 * order))
        lp = 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order))
        return hp * lp * (f / f_tilt) ** (-tilt)
    return shape


def broad_bump(fc, octaves, amount):
    """Realce LARGO em log-frequencia (sem ressonancia): multiplica por 1+amount*gauss."""
    def shape(f):
        w = max(0.2, octaves)
        return 1.0 + amount * np.exp(-0.5 * (np.log2(f / fc) / w) ** 2)
    return shape


def lfo(cycles, phase=0.0):
    """Senoide periodica com numero INTEIRO de ciclos por volta (f = cycles / 16 s)."""
    return np.sin(2.0 * np.pi * (cycles * T / LOOP_SECONDS + phase))


def gust_bumps(bumps, floor=0.0):
    """Envelope periodico: soma de gaussianas circulares (centro_s, sigma_s, amp)."""
    y = np.full(N, floor, dtype=np.float64)
    for (center, sigma, amp) in bumps:
        d = (T - center + LOOP_SECONDS / 2.0) % LOOP_SECONDS - LOOP_SECONDS / 2.0
        y += amp * np.exp(-0.5 * (d / sigma) ** 2)
    return y / y.max()


def wrap_index(idx):
    return np.mod(idx, N)


def crystal_tick(rng, fc, bw, tau):
    """Cristal de gelo fino: ruido passa-banda agudo com ataque ~0,2 ms e queda exp."""
    n = int(max(0.0016, 7.0 * tau) * SR)
    tt = np.arange(n) / SR
    w = rng.standard_normal(n)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    shape = np.exp(-0.5 * ((f - fc) / bw) ** 2) * (f ** 2) / (f ** 2 + (0.45 * fc) ** 2)
    g = np.fft.irfft(np.fft.rfft(w) * shape, n)
    g /= (np.max(np.abs(g)) + 1e-12)
    env = (1.0 - np.exp(-tt / 0.00022)) * np.exp(-tt / tau)
    tail = max(3, int(0.0005 * SR))
    env[-tail:] *= 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, tail)))
    return g * env

def sintetizar():
    """Retorna (mix, camadas)."""
    rng = np.random.default_rng(SEED)

    # --- envelopes de rajada (fecham na volta) --------------------------------
    # dois grandes swells (4,2 s e 11,6 s) e um tercinho discreto no fim da volta
    env = gust_bumps([(4.2, 1.95, 1.00), (11.6, 2.25, 0.86), (15.2, 0.80, 0.26)], floor=0.34)
    env_br = gust_bumps([(4.55, 1.70, 1.00), (11.95, 1.95, 0.84)], floor=0.12)
    env_far = gust_bumps([(3.6, 2.50, 1.00), (11.0, 2.80, 0.82)], floor=0.40)

    # LFOs com ciclos inteiros por volta (f = ciclos / 16 s)
    drift = 0.88 + 0.12 * lfo(1, 0.20) + 0.04 * lfo(3, 0.61)
    breathe = 0.84 + 0.10 * lfo(37, 0.10) + 0.07 * lfo(59, 0.42)      # ~2,3 e ~3,7 Hz
    flutter = 0.84 + 0.10 * lfo(67, 0.30) + 0.06 * lfo(103, 0.62)     # ~4,2 e ~6,4 Hz
    shiver = 0.78 + 0.14 * lfo(19, 0.15) + 0.08 * lfo(31, 0.55)       # ~1,2 e ~1,9 Hz

    layers = {}

    # 1) pressao grave: 30-110 Hz (parede de ar frio, sem excesso de sub)
    low_shape = bandpass(30.0, 110.0, 2, tilt=0.75)
    b_low = broad_bump(62.0, 0.50, 0.45)
    low = circular_noise(rng, lambda f: low_shape(f) * b_low(f))
    layers["pressao_grave"] = (low * (0.42 + 0.58 * env_far ** 1.15) * drift, 0.34)

    # 2) massa do vento: 110-480 Hz (corpo encorpado, respiracao lenta)
    mid_shape = bandpass(110.0, 480.0, 2, tilt=0.35)
    b_mid = broad_bump(210.0, 0.70, 0.35)
    mid = circular_noise(rng, lambda f: mid_shape(f) * b_mid(f))
    layers["massa_vento"] = (mid * (0.36 + 0.64 * env ** 1.05) * (0.86 + 0.14 * lfo(2, 0.35)), 0.66)

    # 3) corrente media: 300-1400 Hz, realce LARGO em ~600 Hz (sem pico ressonante)
    cur_shape = bandpass(300.0, 1400.0, 2, tilt=0.55)
    b_cur = broad_bump(600.0, 0.95, 0.50)
    cur = circular_noise(rng, lambda f: cur_shape(f) * b_cur(f))
    layers["corrente_media"] = (cur * (0.22 + 0.78 * env ** 1.25) * breathe * shiver, 0.80)

    # 4) sopro frio: 900-4200 Hz (ar gelado correndo, so nas rajadas)
    hush = circular_noise(rng, bandpass(900.0, 4200.0, 2, tilt=0.85))
    layers["sopro_frio"] = (hush * (0.14 + 0.86 * env_br ** 1.35) * flutter, 0.52)

    # 5) poeira de neve: 2,4-6,8 kHz, AM granular macia (18-85 Hz)
    dust = circular_noise(rng, bandpass(2400.0, 6800.0, 2, tilt=0.65))
    mod_lo = circular_noise(rng, bandpass(18.0, 85.0, 1))
    mod_hi = circular_noise(rng, bandpass(90.0, 260.0, 1))
    grain_am = np.clip(0.78 + 0.22 * mod_lo + 0.08 * mod_hi, 0.30, 1.40)
    layers["poeira_neve"] = (dust * (0.16 + 0.84 * env_br ** 1.45) * grain_am, 0.30)

    # 6) brilho cristalino: 4,8-9,5 kHz, veu sutil que cresce nas cristas
    glint_shape = bandpass(4800.0, 9500.0, 2, tilt=0.50)
    b_glint = broad_bump(6800.0, 0.60, 0.50)
    glint = circular_noise(rng, lambda f: glint_shape(f) * b_glint(f))
    layers["brilho_cristal"] = (glint * (0.12 + 0.88 * env_br ** 1.75) * (0.75 + 0.25 * lfo(83, 0.22)), 0.14)

    # 7) graos de gelo: ~140 cristais finos e discretos, concentrados nas rajadas
    grains = np.zeros(N, dtype=np.float64)
    env_norm = env / env.max()
    n_grains = 165
    placed = 0
    tries = 0
    while placed < n_grains and tries < 20000:
        tries += 1
        pos = int(rng.integers(0, N))
        if rng.random() > (0.10 + 0.90 * env_norm[pos]) ** 2.0:
            continue
        if rng.random() < 0.70:
            fc = rng.uniform(5200.0, 9200.0)
            bw = rng.uniform(900.0, 2000.0)
            tau = rng.uniform(0.00032, 0.00105)
            amp = rng.uniform(0.30, 1.0) ** 1.8
        else:
            fc = rng.uniform(3400.0, 5800.0)
            bw = rng.uniform(600.0, 1300.0)
            tau = rng.uniform(0.00065, 0.00170)
            amp = rng.uniform(0.35, 1.0) ** 1.6
        g = crystal_tick(rng, fc, bw, tau) * amp
        idx = wrap_index(pos + np.arange(len(g)))
        np.add.at(grains, idx, g)
        placed += 1
    grains = grains / (np.std(grains) + 1e-12)
    grains = 3.5 * np.tanh(grains / 3.5)
    layers["graos_gelo"] = (grains, 0.16)

    # 8) sub pressao: 22-48 Hz bem discreto
    sub = circular_noise(rng, bandpass(22.0, 48.0, 2, tilt=0.40))
    layers["sub_pressao"] = (sub * (0.45 + 0.55 * env_far ** 1.20) * drift, 0.15)

    mix = np.zeros(N, dtype=np.float64)
    for x, w in layers.values():
        mix += w * x
    return mix, layers


BANDAS = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 6000), (6000, 22050)]


def rodar_dft_bandas(x, edges):
    X = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    tot = float(np.sum(X[(f >= 20.0)]) + 1e-20)
    return [(f"{lo:g}-{hi:g} Hz", 100.0 * float(np.sum(X[(f >= lo) & (f < hi)])) / tot)
            for lo, hi in edges]


def lufs_de(z):
    """LUFS-I opcional via mcs_analysis (skill procedural-audio), se disponivel."""
    try:
        import os
        p = Path(os.environ.get(
            "MC_SOUND",
            Path.home() / ".config" / "opencode" / "skills" / "procedural-audio" / "scripts" / "mc_sound.py",
        ))
        if p.is_file():
            sys.path.insert(0, str(p.parent))
            from mcs_analysis import integrated_lufs
            return float(integrated_lufs(z, SR))
    except Exception:
        return None
    return None


def write_ogg(path, x, cl):
    """Grava OGG Vorbis em blocos (libsndfile 1.2.2 estoura a pilha em writes unicos
    muito grandes; blocos de 4096 amostras preservam o comprimento exato)."""
    with sf.SoundFile(str(path), "w", SR, 1, format="OGG", subtype="VORBIS", compression_level=cl) as f:
        for i in range(0, len(x), 4096):
            f.write(x[i:i + 4096])


def gerar_nevasca(wav=False):
    """Sintetiza, normaliza para PEAK_DB (medido no OGG decodificado) e grava o OGG."""
    mix, layers = sintetizar()
    x = mix - float(np.mean(mix))
    x /= np.max(np.abs(x)) + 1e-12
    # saturacao suave: arredonda as cristas sem achatar a dinamica das rajadas
    x = np.tanh(SOFT_DRIVE * x) / np.tanh(SOFT_DRIVE)
    x /= np.max(np.abs(x)) + 1e-12
    y = x * db(PEAK_DB - 0.12)
    OUT_OGG.parent.mkdir(parents=True, exist_ok=True)
    # O Vorbis pode alterar o pico decodificado: codifica, mede e corrige o ganho.
    z = None
    pk = 0.0
    for _ in range(16):
        write_ogg(OUT_OGG, y, OGG_QUALITY)
        z, sr = sf.read(str(OUT_OGG), always_2d=False)
        assert sr == SR and z.ndim == 1 and len(z) == N, (sr, z.shape, len(z))
        pk = float(to_db(np.max(np.abs(z))))
        if abs(pk - PEAK_DB) <= 0.03:
            break
        y *= db((PEAK_DB - pk) * 0.85)
    if wav:
        TMP.mkdir(parents=True, exist_ok=True)
        sf.write(str(TMP / "nevasca_loop.wav"), y.astype(np.float32), SR, subtype="FLOAT")

    rms = float(to_db(np.sqrt(np.mean(z * z))))
    d = np.abs(np.diff(z))
    seam = abs(float(z[0] - z[-1]))
    win = SR // 10
    rms_w = [float(to_db(np.sqrt(np.mean(z[i:i + win] ** 2)))) for i in range(0, N, win)]
    lu = lufs_de(z)
    print(f"[OK] {OUT_OGG.relative_to(ROOT)}  {OUT_OGG.stat().st_size} B  "
          f"{len(z) / sr:.3f} s ({len(z)} amostras)  {sr} Hz mono")
    print(f"     pico {pk:.2f} dBFS  rms {rms:.2f} dBFS  crista {pk - rms:.1f} dB  dc {float(np.mean(z)):.5f}"
          + (f"  LUFS-I {lu:.2f}" if lu is not None else ""))
    print(f"     emenda do loop: passo {seam:.4f} (mediana {float(np.median(d)):.4f}, p99 {float(np.percentile(d, 99)):.4f}, "
          f"p99.9 {float(np.percentile(d, 99.9)):.4f}, max {float(d.max()):.4f})")
    print(f"     rms por 100 ms: min {min(rms_w):.1f} dBFS, max {max(rms_w):.1f} dBFS")
    print("     bandas: " + "  ".join(f"{k} {v:.1f}%" for k, v in rodar_dft_bandas(z, BANDAS)))
    for name, (lx, w) in layers.items():
        print(f"     camada {name:<15} peso {w:.3f}  rms {float(to_db(np.sqrt(np.mean((w * lx) ** 2)))):6.1f} dB")
    return OUT_OGG


if __name__ == "__main__":
    gerar_nevasca(wav="--wav" in sys.argv)
