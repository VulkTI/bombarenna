#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Gera a assinatura sonora de selecao do mapa CAMPOS GRAMADOS (UI do Bombarena).

Saidas (nesta pasta):
    sel_mapa_campos_gramados.ogg   OGG Vorbis 44,1 kHz estereo, 0,60 s, pico -6,0 dBFS
    sel_mapa_campos_gramados.wav   WAV 24 bits de conferencia (mesmo PCM antes do Vorbis)
    preview.png                    forma de onda + espectrograma (mc_sound.py plot)
    info.txt                       info + analyze (LUFS/true peak/bandas) do OGG final

Construcao:
    1. `sel_mapa_campos.song` (BPM 200 -> 1 beat = 0,3 s; 2 beats = 0,60 s) e renderizado
       pelo motor da skill procedural-audio: marimba + harpa em G4 (45 ms) -> C5 (195 ms),
       tema "Brisa entre Flores" (Do maior), e um gorjeio distante E6-G6-A6 (345-520 ms)
       bem abaixo na mixagem.
    2. A brisa/folhas e sintetizada aqui em numpy: tres camadas de ruido colorido
       (corpo de ar 190-950 Hz, sopro de folhas 650-3400 Hz com cintilacao lenta,
       ar fino 2,4-5,2 kHz bem discreto), stereo parcialmente descorrelacionado, com
       dois sopros suaves (pico ~0,10 s e ~0,25 s) e uma cauda que morre antes do fim.
    3. Mixagem: notas (score) + brisa com RMS X dB abaixo das notas; fade-in de 3 ms,
       fade-out cosseno de 95 ms, normalizacao para pico -6,0 dBFS medido DEPOIS de
       decodificar o OGG (o script reajusta o ganho e recodifica ate fechar em -6,0).
       O Vorbis e gravado com compression_level 0.2 (mesmo ajuste do projeto).

Uso:
    py gerar_sel_mapa_campos.py
    (variavel opcional MC_SOUND=<caminho do mc_sound.py>; padrao:
     ~/.config/opencode/skills/procedural-audio/scripts/mc_sound.py)

Requisitos: Python 3 com numpy e soundfile (+ Pillow para o preview via mc_sound.py).
Deterministico: semente fixa; rodar de novo gera o mesmo audio.
"""
from __future__ import annotations

import math
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

HERE = Path(__file__).resolve().parent
SR = 44100
DUR = 0.60
N = int(round(SR * DUR))                 # 26 460 amostras
PEAK_DB = -6.0                           # pico alvo medido no OGG decodificado
OGG_COMPRESSION = 0.2                    # libsndfile/Vorbis: igual aos OGGs do projeto
SEED = 0xCA0F05                          # "CAMPO" (hex)

# --- mixagem / master -------------------------------------------------------
BREEZE_REL_DB = -9.5                     # RMS da brisa relativo ao RMS das notas (janela ativa)
SWEEP_S = 0.010                          # leve avanco da brisa no canal L (varredura L->R)
FADE_IN_S = 0.003                        # micro-fade de entrada (cosseno)
FADE_OUT_S = 0.075                       # fade de saida (cosseno), comeca em 0,525 s

# --- brisa: camadas (ganho relativo, correlacao L/R, forma espectral) -------
BREEZE_LAYERS = [
    # nome        peso  corr  lo     hi     ordem  tilt  bump_hz  bump_ganho  bump_oitavas
    ("corpo_ar",  0.55, 0.46, 180.0, 1000.0, 2,     0.75, 350.0,   0.25,       0.45),
    ("folhas",    0.86, 0.30, 600.0, 3200.0, 2,     0.55, 1500.0,  0.30,       0.42),
    ("ar_fino",   0.24, 0.22, 2200.0, 5000.0, 2,    0.85, 3200.0,  0.05,       0.35),
]
FOLHAS_FLUTTER = (18.0, 0.16)            # (fc Hz do ruido modulador, profundidade) nas folhas
AR_FINO_FLUTTER = (24.0, 0.10)

# --- brisa: envelope de rajada (somas de gaussianas; pico em ~0,10 s) -------
GUSTS = [(0.100, 0.058, 1.00), (0.255, 0.072, 0.56), (0.405, 0.080, 0.38)]
GUST_RISE_S = 0.050                      # entrada suave: 1 - exp(-(t/rise)^2)
GUST_TAIL = (0.445, 0.592)               # fade-out cosseno da brisa ate zero em 0,592 s

SONG = HERE / "sel_mapa_campos.song"
NOTAS_WAV = HERE / "_notas_dry.wav"
OUT_OGG = HERE / "sel_mapa_campos_gramados.ogg"
OUT_WAV = HERE / "sel_mapa_campos_gramados.wav"
PREVIEW = HERE / "preview.png"
INFO_TXT = HERE / "info.txt"


def find_mc_sound() -> Path:
    env = os.environ.get("MC_SOUND")
    cands = []
    if env:
        cands.append(Path(env))
    cands.append(Path.home() / ".config" / "opencode" / "skills" / "procedural-audio" / "scripts" / "mc_sound.py")
    cands.append(Path(__file__).resolve().parent.parent.parent / ".." / ".config" / "opencode" / "skills" / "procedural-audio" / "scripts" / "mc_sound.py")
    for c in cands:
        if c.is_file():
            return c.resolve()
    raise SystemExit("ERRO: mc_sound.py nao encontrado; defina MC_SOUND=<caminho>")


def rodar(mc: Path, *args: str) -> str:
    proc = subprocess.run([sys.executable, str(mc), *args], capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        sys.stderr.write(proc.stdout + proc.stderr)
        raise SystemExit(f"ERRO: mc_sound.py {' '.join(args[:2])} falhou (codigo {proc.returncode})")
    return proc.stdout


# ---------------------------------------------------------------------------
# Sintese da brisa
# ---------------------------------------------------------------------------
def shaped_noise(rng: np.random.Generator, shape_fn) -> np.ndarray:
    """Ruido gaussiano de comprimento N moldado em frequencia (rfft), media 0, RMS 1."""
    w = rng.standard_normal(N)
    X = np.fft.rfft(w - w.mean())
    f = np.maximum(np.fft.rfftfreq(N, 1.0 / SR), 1e-3)
    X *= shape_fn(f)
    X[0] = 0.0
    y = np.fft.irfft(X, N)
    y -= y.mean()
    return y / (np.std(y) + 1e-12)


def shape_band(lo: float, hi: float, order: int, tilt: float, bump_hz: float, bump_gain: float, bump_oct: float):
    def fn(f):
        hp = (f / lo) ** order / np.sqrt(1.0 + (f / lo) ** (2 * order))
        lp = 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order))
        tiltf = (f / 300.0) ** (-tilt)
        # rolloff extra e suave acima de ~5 kHz para manter os agudos controlados
        top = 1.0 / np.sqrt(1.0 + (f / 5600.0) ** 4)
        bump = 1.0 + bump_gain * np.exp(-0.5 * (np.log2(f / bump_hz) / bump_oct) ** 2)
        return hp * lp * tiltf * top * bump
    return fn


def slow_mod(rng: np.random.Generator, fc: float, depth: float) -> np.ndarray:
    """Modulador lento (ruido passa-baixa, media 1, profundidade depth)."""
    w = rng.standard_normal(N)
    X = np.fft.rfft(w - w.mean())
    f = np.maximum(np.fft.rfftfreq(N, 1.0 / SR), 1e-3)
    X *= 1.0 / np.sqrt(1.0 + (f / fc) ** 2)
    X[0] = 0.0
    m = np.fft.irfft(X, N)
    m /= (np.std(m) + 1e-12)
    return np.clip(1.0 + depth * m, 0.35, 2.0)


def breeze_envelope(t: np.ndarray) -> np.ndarray:
    t_c = np.clip(t, 0.0, None)
    raw = np.zeros_like(t_c)
    for center, sigma, amp in GUSTS:
        raw += amp * np.exp(-0.5 * ((t_c - center) / sigma) ** 2)
    rise = 1.0 - np.exp(-(t_c / GUST_RISE_S) ** 2)
    a, b = GUST_TAIL
    u = np.clip((t_c - a) / (b - a), 0.0, 1.0)
    tail = np.cos(0.5 * math.pi * u) ** 2
    env = raw * rise * tail
    env[t < 0.0] = 0.0
    return env


def sintetizar_brisa() -> tuple[np.ndarray, dict]:
    """Retorna (brisa (N,2) com RMS total = 1 na janela ativa, diagnostico)."""
    rng = np.random.default_rng(SEED)
    t = np.arange(N) / SR
    unidades = []
    for nome, peso, corr, lo, hi, order, tilt, bump_hz, bump_gain, bump_oct in BREEZE_LAYERS:
        fn = shape_band(lo, hi, order, tilt, bump_hz, bump_gain, bump_oct)
        mid = shaped_noise(rng, fn)
        side_l = shaped_noise(rng, fn)
        side_r = shaped_noise(rng, fn)
        a, b = math.sqrt(corr), math.sqrt(1.0 - corr)
        layer = np.stack([a * mid + b * side_l, a * mid + b * side_r], axis=1)
        # cintilacao de folhas (AM coerente nos dois canais)
        if nome == "folhas":
            fc, depth = FOLHAS_FLUTTER
            layer *= slow_mod(rng, fc, depth)[:, None]
        elif nome == "ar_fino":
            fc, depth = AR_FINO_FLUTTER
            layer *= slow_mod(rng, fc, depth)[:, None]
        layer /= math.sqrt(float(np.mean(layer ** 2)))
        unidades.append((nome, peso, layer))

    # envelope de rajada: pico normalizado em 1; L 10 ms adiantado (brisa entra pela esquerda)
    env0 = breeze_envelope(t)
    escala = float(env0.max())
    env_l = breeze_envelope(t + SWEEP_S) / escala
    env_r = breeze_envelope(t - SWEEP_S) / escala

    brisa = np.zeros((N, 2), dtype=np.float64)
    for _, peso, layer in unidades:
        brisa[:, 0] += peso * layer[:, 0] * env_l
        brisa[:, 1] += peso * layer[:, 1] * env_r

    ativa = slice(int(0.03 * SR), int(0.52 * SR))
    brisa /= math.sqrt(float(np.mean(brisa[ativa] ** 2)))
    diag = {"env0": env0 / escala}
    return brisa, diag


# ---------------------------------------------------------------------------
# Master
# ---------------------------------------------------------------------------
def fades(n: int) -> np.ndarray:
    w = np.ones(n, dtype=np.float64)
    ai = int(round(FADE_IN_S * SR))
    w[:ai] *= 0.5 - 0.5 * np.cos(np.linspace(0.0, math.pi, ai))
    ao = int(round(FADE_OUT_S * SR))
    w[n - ao:] *= 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, ao))
    return w


def escreve_ogg(path: Path, data: np.ndarray, comp: float = OGG_COMPRESSION) -> None:
    arr = np.asarray(data, dtype=np.float64)
    with sf.SoundFile(str(path), "w", samplerate=SR, channels=arr.shape[1],
                      format="OGG", subtype="VORBIS", compression_level=float(comp)) as fh:
        for i in range(0, arr.shape[0], 8192):
            fh.write(arr[i:i + 8192])


def db(x: float) -> float:
    return 20.0 * math.log10(max(float(x), 1e-12))


def main() -> None:
    mc = find_mc_sound()
    print(f"[1/4] mc_sound.py: {mc}")

    # 1) notas + passarinho (score) -----------------------------------------
    rodar(mc, "render", str(SONG), "-o", str(NOTAS_WAV))
    notas, sr = sf.read(str(NOTAS_WAV), always_2d=True)
    assert sr == SR and notas.shape == (N, 2), (sr, notas.shape)

    # 2) brisa ---------------------------------------------------------------
    brisa, diag = sintetizar_brisa()
    janela = slice(int(0.03 * SR), int(0.52 * SR))
    rms_notas = math.sqrt(float(np.mean(notas[janela] ** 2)))
    alvo_brisa = rms_notas * 10.0 ** (BREEZE_REL_DB / 20.0)
    brisa *= alvo_brisa  # brisa ja tem RMS 1 na janela ativa

    # 3) mix + fades + normalizacao provisoria ------------------------------
    mix = notas + brisa
    mix *= fades(N)[:, None]
    escala = 10.0 ** (PEAK_DB / 20.0) / float(np.max(np.abs(mix)))
    mix *= escala

    # 4) OGG: ajusta o ganho ate o pico DECODIFICADO fechar em PEAK_DB ------
    alvo = 10.0 ** (PEAK_DB / 20.0)
    hist = []
    for it in range(8):
        escreve_ogg(OUT_OGG, mix)
        dec, sr_dec = sf.read(str(OUT_OGG), always_2d=True)
        pk = float(np.max(np.abs(dec)))
        erro_db = db(alvo) - db(pk)
        hist.append((it, db(pk), db(alvo)))
        if abs(erro_db) <= 0.02:
            break
        mix *= 10.0 ** (erro_db / 20.0)
    # WAV de conferencia com o mesmo PCM que gerou o OGG final
    sf.write(str(OUT_WAV), mix, SR, format="WAV", subtype="PCM_24")
    dec, _ = sf.read(str(OUT_OGG), always_2d=True)
    pk_dec = float(np.max(np.abs(dec)))
    print(f"[2/4] OGG: {OUT_OGG.name}  {len(dec)} amostras ({len(dec)/SR:.4f} s)  "
          f"pico decodificado {db(pk_dec):.2f} dBFS  (iteracoes: {len(hist)})")
    print(f"      notas: RMS {db(rms_notas):.2f} dBFS | brisa: RMS {db(alvo_brisa):.2f} dBFS "
          f"({BREEZE_REL_DB:+.1f} dB vs notas) | mix RMS {db(math.sqrt(float(np.mean(dec[janela]**2)))):.2f} dBFS")

    # 5) preview + info ------------------------------------------------------
    marks = "notas=0.045-0.52,passaro=0.345-0.52,brisa=0-0.60"
    rodar(mc, "plot", str(OUT_OGG), "-o", str(PREVIEW), "--width", "1200", "--height", "540",
          "--target-duration", "0.6", "--marks", marks)
    print(f"[3/4] preview: {PREVIEW.name}")
    info = rodar(mc, "info", str(OUT_OGG))
    analise = rodar(mc, "analyze", str(OUT_OGG), "--marks", "geral=0-0.6,notas=0.045-0.30,gorjeio=0.345-0.52,cauda=0.45-0.60")
    linhas = [
        "sel_mapa_campos_gramados.ogg - assinatura de selecao do mapa Campos Gramados (Bombarena)",
        f"Construcao: score sel_mapa_campos.song (marimba+harpa G4->C5 em Do maior + passarinho E6-G6-A6) + brisa/folhas procedural",
        f"Gerado por: py gerar_sel_mapa_campos.py  (semente 0x{SEED:X}; brisa {BREEZE_REL_DB:+.1f} dB RMS vs notas; fade-in {FADE_IN_S*1000:.0f} ms; fade-out {FADE_OUT_S*1000:.0f} ms)",
        "",
        "=== info (mc_sound.py info) ===",
        info.rstrip(),
        "",
        "=== analyze (mc_sound.py analyze) ===",
        analise.rstrip(),
        "",
        f"Pico decodificado medido no OGG: {db(pk_dec):.2f} dBFS (alvo {PEAK_DB:.1f} dBFS); iteracoes de ganho: {hist}",
        "",
    ]
    INFO_TXT.write_text("\n".join(linhas), encoding="utf-8")
    print(f"[4/4] info: {INFO_TXT.name}")

    # limpeza: o render intermediario do score nao fica na pasta de entrega
    NOTAS_WAV.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
