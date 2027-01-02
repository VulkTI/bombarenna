#!/usr/bin/env python3
"""Gera a trilha propria do Laboratorio Abandonado ("Ecos da Geleira").

Uso (a partir da pasta bomberman/):
    py sons/fontes/gerar_musica_laboratorio.py
ou, na pasta de trabalho:
    py gerar_musica_laboratorio.py

Score: laboratorio_abandonado.song (coldwave / sci-fi arcade, F# menor com
Neapolitano G maior e tensoes geladas, 126 BPM, 4/4, 60 compassos por volta,
forma repetida 2x no arranjo = 120 compassos = 228,571 s). O render cru tem duas
voltas identicas (2 x 5 040 000 amostras); este script dobra a segunda volta
sobre a primeira com layer_loop (sample a sample, sem fades), como se o loop ja
estivesse rodando ha varias voltas - a cauda de reverb/delay/sustain do fim
emenda no comeco. No .song a tonalidade aparece como "Gb minor" (enarmonica de
F# menor) porque o parser de texto trata "#" como inicio de comentario.

Masterizacao: o loop dobrado e normalizado e passa por um limitador true-peak
com look-ahead (ganho linkado, poucas amostras tocadas), gravado em WAV 24 bits.
O OGG Vorbis q=0.5 e codificado, decodificado e medido; o ganho e ajustado em
laco fechado ate o OGG decodificado ficar em ~-14,5 LUFS-I, com pico <= -1,0
dBFS e true peak <= -1,0 dBTP. O WAV final tambem respeita os dois tetos.

Saidas (modo projeto, quando o script esta em sons/fontes/):
    public/assets/audio/bombarena_laboratorio_abandonado.ogg
    sons/mp3/bombarena_laboratorio_abandonado.mp3
    tmp_sfx/final/bombarena_laboratorio_abandonado.wav  (WAV 24 bits)
    tmp_sfx/audio-musica-laboratorio/{lint.txt,analyze.txt,info.txt,preview.png,
                                     emenda_loop.txt,emenda_loop.json,relatorio.txt}
    tmp_sfx/raw/bombarena_laboratorio_abandonado_raw.wav (render cru de 2 voltas)

Saidas (modo pasta de trabalho, quando o script esta fora de sons/fontes/):
    ./bombarena_laboratorio_abandonado.ogg, ./bombarena_laboratorio_abandonado.wav,
    ./lint.txt, ./analyze.txt, ./info.txt, ./preview.png, ./emenda_loop.txt,
    ./emenda_loop.json, ./relatorio.txt; raw em ./_build/.

Requisitos: Python 3 com numpy e soundfile, Pillow (para o preview) e o
mc_sound.py da skill procedural-audio (caminho padrao
~/.config/opencode/skills/procedural-audio/scripts/mc_sound.py ou variavel
MC_SOUND). Flags opcionais: --reuse-raw (reaproveita o WAV cru, se existir).
"""
import argparse
import datetime as _dt
import hashlib
import json
import math
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf

# ---------------------------------------------------------------------------
# caminhos e parametros
# ---------------------------------------------------------------------------
HERE = Path(__file__).resolve().parent
PROJECT_MODE = (HERE.parent.name == "sons" and (HERE.parent.parent / "public").is_dir())
if PROJECT_MODE:
    ROOT = HERE.parent.parent
    SONG = HERE / "laboratorio_abandonado.song"
    RAW_DIR = ROOT / "tmp_sfx" / "raw"
    FINAL_DIR = ROOT / "tmp_sfx" / "final"
    OUT_OGG_DIR = ROOT / "public" / "assets" / "audio"
    OUT_MP3_DIR = ROOT / "sons" / "mp3"
    REPORT_DIR = ROOT / "tmp_sfx" / "audio-musica-laboratorio"
else:
    ROOT = HERE
    SONG = HERE / "laboratorio_abandonado.song"
    RAW_DIR = HERE / "_build"
    FINAL_DIR = HERE
    OUT_OGG_DIR = HERE
    OUT_MP3_DIR = None
    REPORT_DIR = HERE

NAME = "bombarena_laboratorio_abandonado"
WAV_PATH = FINAL_DIR / (NAME + ".wav")
OGG_PATH = OUT_OGG_DIR / (NAME + ".ogg")
MP3_PATH = (OUT_MP3_DIR / (NAME + ".mp3")) if OUT_MP3_DIR else None
RAW_PATH = RAW_DIR / (NAME + "_raw.wav")

SKILL_PY = Path(os.environ.get(
    "MC_SOUND",
    Path.home() / ".config" / "opencode" / "skills" / "procedural-audio" / "scripts" / "mc_sound.py",
))
if not SKILL_PY.is_file():
    sys.exit("FALHOU: mc_sound.py nao encontrado em %s (defina MC_SOUND)" % SKILL_PY)
sys.path.insert(0, str(SKILL_PY.parent))
try:
    from mcs_analysis import (  # noqa: E402
        integrated_lufs, true_peak, band_energies, analyze_sections, format_analysis,
        _interp_phase_taps,
    )
except Exception as exc:  # pragma: no cover
    sys.exit("FALHOU: nao foi possivel importar mcs_analysis de %s: %s" % (SKILL_PY.parent, exc))

PY = sys.executable
SR = 44100
BPM = 126
TIME_SIG = "4/4"
KEY = "Gb minor (F# menor enarmonico)"
BARS = 60
BEATS = BARS * 4                     # 240 beats
LOOP_SAMPLES = BEATS * SR * 60 // BPM  # 5 040 000 amostras exatas (21 000 por beat)
BEAT_SECONDS = 60.0 / BPM
BAR_SECONDS = 4.0 * BEAT_SECONDS
PEAK_DB = -1.0
TRUE_PEAK_DB = -1.0
TARGET_LUFS = -14.5
LUFS_MIN, LUFS_MAX = -15.0, -14.0
OGG_QUALITY = 0.5
MP3_QUALITY = 0.6
LIMITER_CEILING_DB = -1.20           # teto pre-encode (margem para o Vorbis)
LUFS_TOL = 0.03                      # |LUFS_ogg - (-14,5)| aceito no laco
SAFE_TP = -1.03                      # margem de pico/TP para aceitar ajuste de ganho

SECTIONS = [
    ("intro", 0, 4), ("temaA", 4, 12), ("temaB", 12, 20), ("build", 20, 24),
    ("clmax", 24, 32), ("apagao", 32, 36), ("rebuild", 36, 40), ("clmax2", 40, 48),
    ("ponte", 48, 52), ("final", 52, 60),
]
SECTION_MARKS = [
    {"name": n, "start": a * BAR_SECONDS, "end": e * BAR_SECONDS} for n, a, e in SECTIONS
]
MARKS_STR = ",".join("%s=%.4f-%.4f" % (m["name"], m["start"], m["end"]) for m in SECTION_MARKS)

# Referencia medida nesta sessao: bomberman_arena_voltaica.ogg (outra trilha do projeto).
FALLBACK_REF = {
    "lufs": -14.50, "tp": -1.16, "peak": -1.48, "rms": -17.12,
    "step": 0.0273, "ratio_median": 1.43,
    "corr": 0.842, "mono_loss": 0.36, "width": -10.66,
}

for _d in (RAW_DIR, FINAL_DIR, OUT_OGG_DIR, REPORT_DIR):
    _d.mkdir(parents=True, exist_ok=True)
if OUT_MP3_DIR:
    OUT_MP3_DIR.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# utilitarios
# ---------------------------------------------------------------------------
def run(args, check=True, cwd=None):
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    r = subprocess.run([PY, str(SKILL_PY), *[str(a) for a in args]],
                       capture_output=True, text=True, encoding="utf-8",
                       errors="replace", env=env, cwd=cwd)
    if check and r.returncode != 0:
        sys.exit("FALHOU: mc_sound %s (codigo %d)\n%s\n%s" % (
            " ".join(str(a) for a in args), r.returncode, r.stdout, r.stderr))
    return r


def db(v):
    return 20.0 * math.log10(max(float(v), 1e-12))


def rms_db(x):
    return 10.0 * math.log10(float(np.mean(np.asarray(x, dtype=np.float64) ** 2)) + 1e-30)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def write_text(path, text):
    Path(path).write_text(text.rstrip() + "\n", encoding="utf-8", newline="\n")


def fmt_attempt(a):
    return ("  t=%4.1fs drive=%+.2f trim=%+.2f | WAV LUFS %8.3f TP %7.3f pico %7.3f | "
            "OGG LUFS %8.3f TP %7.3f pico %7.3f" % (
                a["seconds"], a["drive"], a["trim"], a["wav_lufs"], a["wav_tp"], a["wav_peak"],
                a["ogg_lufs"], a["ogg_tp"], a["ogg_peak"]))


# ---------------------------------------------------------------------------
# render + layer_loop
# ---------------------------------------------------------------------------
def render_raw(reuse=False):
    if reuse and RAW_PATH.is_file():
        print("[1/7] raw reaproveitado: %s" % RAW_PATH)
        return
    print("[1/7] renderizando o score 2x (120 compassos = 228,571 s)...")
    t0 = time.time()
    run(["render", str(SONG), "-o", str(RAW_PATH), "--bit-depth", "32f"])
    print("      ok em %.1fs -> %s" % (time.time() - t0, RAW_PATH))


def fold_loop(raw_path, loop_samples):
    """Dobra tudo o que passa do ponto de loop de volta para o inicio (layer_loop)."""
    x, sr = sf.read(str(raw_path), dtype="float64", always_2d=True)
    assert sr == SR, sr
    assert x.shape[1] == 2, x.shape
    assert len(x) >= 2 * loop_samples, "render cru curto: %d amostras" % len(x)
    y = x[:loop_samples].copy()
    for off in range(loop_samples, len(x), loop_samples):
        seg = x[off:off + loop_samples]
        y[:len(seg)] += seg
    return y, len(x)


# ---------------------------------------------------------------------------
# limitador true-peak com look-ahead (ganho linkado aos canais)
# ---------------------------------------------------------------------------
def tp_env(y, ceil_lin, taps):
    """Envelope de pico (base + 3 fases interp) por canal, so onde pode haver excesso."""
    n = len(y)
    ae = np.abs(y).max(axis=1)
    thr = ceil_lin * 0.80
    cand = np.flatnonzero(ae > thr)
    if len(cand):
        c2 = np.unique(np.clip(np.concatenate([cand - 2, cand - 1, cand, cand + 1, cand + 2]), 0, n - 1))
    else:
        c2 = cand
    env = np.ones(n)
    env[cand] = ae[cand] / ceil_lin
    peak_max = float(ae.max())
    for ci in range(y.shape[1]):
        sig = y[:, ci]
        for h in taps:
            if len(c2) == 0:
                continue
            # np.convolve(sig, h, 'same')[m] = sum_j h[j]*sig[m+8-j]
            sp = np.concatenate([np.zeros(8), sig, np.zeros(8)])
            idx = c2[:, None] + np.arange(17)[None, :]
            vals = sp[idx] @ h[::-1]
            env[c2] = np.maximum(env[c2], np.abs(vals) / ceil_lin)
            peak_max = max(peak_max, float(np.abs(vals).max()))
    return env, peak_max


def limiter(y, ceiling_db=-1.20, look=64, max_iter=12, verbose=False):
    """Limitador true-peak: segura o ganho em +-look amostras, suaviza com Hann
    (2*look+1 = 129 amostras ~ 2,9 ms) e itera ate o envelope de pico caber."""
    ceil_lin = 10.0 ** (ceiling_db / 20.0)
    taps = [_interp_phase_taps(p, 4) for p in (1, 2, 3)]
    win = np.hanning(2 * look + 1)
    win /= win.sum()
    n = len(y)
    out = y.copy()
    last_bad = 0
    max_red_db = 0.0
    for it in range(max_iter):
        env, peak = tp_env(out, ceil_lin, taps)
        peak_db = db(peak)
        if verbose:
            print("      limiter it %d: pico atual %.4f dB (teto %.3f)" % (it, peak_db, ceiling_db))
        if peak <= ceil_lin * 1.0005:
            break
        req = np.minimum(1.0, 1.0 / np.maximum(env, 1e-12))
        bad = np.flatnonzero(req < 1.0)
        if len(bad) == 0:
            break
        g_hold = np.ones(n)
        if len(bad) > 200000:
            g_hold = req.copy()
            for k in range(1, look + 1):
                g_hold[:-k] = np.minimum(g_hold[:-k], req[k:])
                g_hold[k:] = np.minimum(g_hold[k:], req[:-k])
        else:
            for i in bad:
                lo = max(0, i - look)
                hi = min(n, i + look + 1)
                np.minimum(g_hold[lo:hi], req[i], out=g_hold[lo:hi])
        pad = np.concatenate([np.ones(look), g_hold, np.ones(look)])
        g_s = np.convolve(pad, win, mode="same")[look:look + n]
        g_s = np.minimum(g_s, 1.0)
        out *= g_s[:, None]
        last_bad = int(len(bad))
        max_red_db = min(max_red_db, db(float(g_s.min())))
        if verbose:
            print("        amostras com ganho<1: %d | reducao max %.3f dB" % (len(bad), db(float(g_s.min()))))
    else:
        peak = float(true_peak(out))
        if peak > ceil_lin * 1.0005:
            raise RuntimeError("limitador nao convergiu: TP %.3f dB > teto %.3f" % (db(peak), ceiling_db))
    stats = {"events_max": last_bad, "max_reduction_db": max_red_db}
    return out, stats


# ---------------------------------------------------------------------------
# emenda do loop e metricas
# ---------------------------------------------------------------------------
def seam_report(path, lufs=True):
    x, sr = sf.read(str(path), dtype="float64", always_2d=True)
    n, ch = len(x), x.shape[1]
    step_vec = x[0] - x[-1]
    step = np.abs(step_vec)
    d = np.abs(np.diff(x, axis=0)).ravel()
    med = float(np.median(d))
    p99 = float(np.percentile(d, 99.0))
    p999 = float(np.percentile(d, 99.9))
    dmax = float(d.max())
    step_max = float(step.max())
    win = SR // 100  # 10 ms = 441 amostras
    wins = []
    for k in range(-15, 15):          # 30 janelas: [-150 ms, +150 ms)
        s = (k * win) % n
        idx = (np.arange(s, s + win)) % n
        seg = x[idx]
        wins.append({"start_ms": k * 10, "rms_db": round(rms_db(seg), 2)})
    edges = [w["rms_db"] for w in wins]
    L, R = x[:, 0], x[:, 1]
    corr = float(np.corrcoef(L, R)[0, 1])
    mid = (L + R) * 0.5
    side = (L - R) * 0.5
    rl = rms_db(x)
    mono_loss = rl - rms_db(mid)
    width = rms_db(side) - rms_db(mid)
    rep = {
        "path": str(path), "frames": n, "channels": ch, "sample_rate": sr,
        "duration_s": n / sr, "peak_db": db(np.abs(x).max()),
        "true_peak_db": db(true_peak(x)), "rms_db": rl,
        "lufs": integrated_lufs(x, sr) if lufs else None,
        "step_max": step_max, "step_db": db(step_max),
        "step_lr": [float(step_vec[0]), float(step_vec[1])] if ch == 2 else [float(step_vec[0])],
        "median_step": med, "p99_step": p99, "p999_step": p999, "max_step": dmax,
        "ratio_median": step_max / med, "ratio_p999": step_max / p999,
        "exceeds_p99": bool(step_max > p99), "exceeds_p999": bool(step_max > p999),
        "equals_max": bool(step_max >= dmax),
        "windows_start_ms": [w["start_ms"] for w in wins],
        "windows_rms_db": [w["rms_db"] for w in wins],
        "window_min_db": min(edges), "window_max_db": max(edges),
        "window_range_db": max(edges) - min(edges),
        "win_m150_db": edges[0], "win_0_db": [w["rms_db"] for w in wins if w["start_ms"] == 0][0],
        "win_p140_db": edges[-1], "win_p150_db": edges[-1],
        "corr_lr": corr, "mono_loss_db": mono_loss, "width_db": width,
    }
    return rep


def fmt_seam_txt(rep, title):
    lines = []
    lines.append("Emenda do loop (layer_loop, sem fade) - %s" % title)
    lines.append("Arquivo: %s" % Path(rep["path"]).name)
    lines.append("Formato: %d amostras | %.4f s | %d Hz | %s (%d ch)" % (
        rep["frames"], rep["duration_s"], rep["sample_rate"],
        "estereo" if rep["channels"] == 2 else "mono", rep["channels"]))
    lines.append("Nivel: pico %.2f dBFS | true peak %.2f dBTP | RMS %.2f dBFS | LUFS-I %s" % (
        rep["peak_db"], rep["true_peak_db"], rep["rms_db"],
        ("%.2f" % rep["lufs"]) if rep["lufs"] is not None else "n/d"))
    lines.append("")
    lines.append("Degrau na emenda (ultima -> primeira amostra): %.6f (%.1f dBFS)  [L %+.4f | R %+.4f]" % (
        rep["step_max"], rep["step_db"], rep["step_lr"][0], rep["step_lr"][-1]))
    lines.append("Degraus internos entre amostras adjacentes: mediano %.6f | p99 %.6f | p99.9 %.6f | max %.6f" % (
        rep["median_step"], rep["p99_step"], rep["p999_step"], rep["max_step"]))
    lines.append("Razoes: emenda/mediano = %.2fx | emenda/p99.9 = %.2fx | emenda/p99 = %.2fx" % (
        rep["ratio_median"], rep["ratio_p999"], rep["step_max"] / rep["p99_step"]))
    lines.append("Passa do p99? %s | passa do p99.9? %s | passa do maximo? %s" % (
        "sim" if rep["exceeds_p99"] else "nao", "sim" if rep["exceeds_p999"] else "nao",
        "sim" if rep["equals_max"] else "nao"))
    lines.append("")
    lines.append("RMS em 30 janelas de 10 ms em volta da emenda (ms rel. a emenda : dBFS):")
    ws = list(zip(rep["windows_start_ms"], rep["windows_rms_db"]))
    for i in range(0, len(ws), 10):
        lines.append("  " + "  ".join("%+4d:%6.1f" % w for w in ws[i:i + 10]))
    lines.append("  (janelas com inicio de -150 ms a +140 ms; cobrem [-150 ms, +150 ms) em torno da emenda)")
    lines.append("Faixa das janelas: %.2f a %.2f dBFS | -150 ms: %.2f | 0 ms: %.2f | +140 ms: %.2f" % (
        rep["window_min_db"], rep["window_max_db"], rep["win_m150_db"], rep["win_0_db"], rep["win_p140_db"]))
    lines.append("")
    lines.append("Estereo: correlacao L/R %.3f | perda mono %.2f dB | largura (side/mid) %.2f dB" % (
        rep["corr_lr"], rep["mono_loss_db"], rep["width_db"]))
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# principal
# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(description="Gera e masteriza a trilha do Laboratorio Abandonado.")
    ap.add_argument("--reuse-raw", action="store_true", help="reaproveita o WAV cru de 2 voltas, se existir")
    args = ap.parse_args()
    t_start = time.time()
    if not SONG.is_file():
        sys.exit("FALHOU: score nao encontrado: %s" % SONG)
    print("BombArena - Laboratorio Abandonado (Ecos da Geleira) | 126 BPM | %s | %d compassos" % (KEY, BARS))

    # 1) render 2x + fold ----------------------------------------------------
    render_raw(reuse=args.reuse_raw)
    y_raw, n_raw = fold_loop(RAW_PATH, LOOP_SAMPLES)
    assert len(y_raw) == LOOP_SAMPLES, (len(y_raw), LOOP_SAMPLES)
    peak_fold = float(np.abs(y_raw).max())
    y0 = y_raw * (10.0 ** (PEAK_DB / 20.0) / peak_fold)
    base_lufs = integrated_lufs(y0, SR)
    base_tp = db(true_peak(y0))
    print("[2/7] layer_loop: %d amostras cruas -> %d (%.4f s) | pico dobrado %.2f dBFS | base LUFS %.2f TP %.2f" % (
        n_raw, len(y0), len(y0) / SR, db(peak_fold), base_lufs, base_tp))

    # 2) masterizacao + encode com laco fechado ------------------------------
    print("[3/7] masterizacao (limitador true-peak) + OGG q=%.2f com laco fechado..." % OGG_QUALITY)
    drive = TARGET_LUFS + 0.30 - base_lufs   # parte ~0,3 LU acima do alvo; o trim fecha
    trim = 0.0
    limited = None
    limited_drive = None
    lim_stats = {}
    attempts = []
    chosen = None
    for it in range(10):
        if limited is None or abs(drive - limited_drive) > 1e-9:
            yg = y0 * (10.0 ** (drive / 20.0))
            limited, lim_stats = limiter(yg, ceiling_db=LIMITER_CEILING_DB, look=64, max_iter=12)
            limited_drive = drive
        cand = limited * (10.0 ** (trim / 20.0))
        sf.write(str(WAV_PATH), cand, SR, subtype="PCM_24")
        run(["convert", str(WAV_PATH), "-o", str(OGG_PATH), "--quality", "%.2f" % OGG_QUALITY, "--force"])
        w, _ = sf.read(str(WAV_PATH), dtype="float64", always_2d=True)
        z, zsr = sf.read(str(OGG_PATH), dtype="float64", always_2d=True)
        a = {
            "seconds": time.time() - t_start, "drive": drive, "trim": trim,
            "wav_lufs": integrated_lufs(w, SR), "wav_tp": db(true_peak(w)),
            "wav_peak": db(np.abs(w).max()),
            "ogg_lufs": integrated_lufs(z, zsr), "ogg_tp": db(true_peak(z)),
            "ogg_peak": db(np.abs(z).max()), "ogg_frames": len(z),
        }
        attempts.append(a)
        print("      tentativa %d: %s" % (it + 1, fmt_attempt(a)[2:]))
        err = a["ogg_lufs"] - TARGET_LUFS
        peaks_ok = (a["ogg_tp"] <= TRUE_PEAK_DB + 1e-6 and a["ogg_peak"] <= PEAK_DB + 1e-6 and
                    a["wav_tp"] <= TRUE_PEAK_DB + 1e-6 and a["wav_peak"] <= PEAK_DB + 1e-6)
        if abs(err) <= LUFS_TOL and peaks_ok:
            chosen = (w, z, a)
            break
        if not peaks_ok:
            over = max(a["ogg_tp"] - TRUE_PEAK_DB, a["ogg_peak"] - PEAK_DB,
                       a["wav_tp"] - TRUE_PEAK_DB, a["wav_peak"] - PEAK_DB, 0.0)
            trim -= over + 0.03
            if err < -LUFS_TOL and trim < 0.0:
                # precisa mais volume e mais teto: aumenta o drive e re-limita
                drive += (-err) + 0.15
                trim = 0.0
        elif err > 0.0:
            trim -= err
        else:
            need = -err
            if (a["ogg_tp"] + need <= SAFE_TP and a["ogg_peak"] + need <= SAFE_TP and
                    a["wav_tp"] + need <= SAFE_TP and a["wav_peak"] + need <= SAFE_TP):
                trim += need
            else:
                drive += need + 0.15
                trim = 0.0
    if chosen is None:
        sys.exit("FALHOU: laco de masterizacao/encode nao convergiu para LUFS ~-14,5 e picos <= -1,0")
    wav_data, ogg_data, fin = chosen
    print("      convergiu: drive %+.2f dB | trim %+.2f dB | teto pre-encode %.2f dBTP | reducao max %.2f dB em %d amostras" % (
        fin["drive"], fin["trim"], LIMITER_CEILING_DB, lim_stats.get("max_reduction_db", 0.0),
        lim_stats.get("events_max", 0)))
    if MP3_PATH is not None:
        run(["convert", str(WAV_PATH), "-o", str(MP3_PATH), "--quality", "%.2f" % MP3_QUALITY, "--force"])

    # 3) medicao final dos arquivos gravados --------------------------------
    print("[4/7] medindo OGG e WAV finais...")
    wav_file, wsr = sf.read(str(WAV_PATH), dtype="float64", always_2d=True)
    ogg_file, osr = sf.read(str(OGG_PATH), dtype="float64", always_2d=True)
    assert wsr == SR and osr == SR, (wsr, osr)
    assert wav_file.shape == (LOOP_SAMPLES, 2), wav_file.shape
    assert ogg_file.shape == (LOOP_SAMPLES, 2), ogg_file.shape
    ogg_m = {
        "frames": len(ogg_file), "channels": ogg_file.shape[1], "sr": osr,
        "duration_s": len(ogg_file) / osr,
        "lufs": integrated_lufs(ogg_file, osr), "tp_db": db(true_peak(ogg_file)),
        "peak_db": db(np.abs(ogg_file).max()), "rms_db": rms_db(ogg_file),
        "crest_db": db(np.abs(ogg_file).max()) - rms_db(ogg_file),
        "bands": {k: v["share_pct"] for k, v in band_energies(ogg_file, osr).items()},
    }
    wav_m = {
        "frames": len(wav_file), "channels": wav_file.shape[1], "sr": wsr,
        "duration_s": len(wav_file) / wsr,
        "lufs": integrated_lufs(wav_file, wsr), "tp_db": db(true_peak(wav_file)),
        "peak_db": db(np.abs(wav_file).max()), "rms_db": rms_db(wav_file),
        "crest_db": db(np.abs(wav_file).max()) - rms_db(wav_file),
        "bands": {k: v["share_pct"] for k, v in band_energies(wav_file, wsr).items()},
    }
    seam_ogg = seam_report(OGG_PATH)
    seam_wav = seam_report(WAV_PATH)

    # validacoes obrigatorias
    errors = []
    if ogg_m["frames"] != LOOP_SAMPLES or ogg_m["sr"] != SR or ogg_m["channels"] != 2:
        errors.append("OGG fora do formato (amostras/canais/taxa)")
    if wav_m["frames"] != LOOP_SAMPLES or wav_m["sr"] != SR or wav_m["channels"] != 2:
        errors.append("WAV fora do formato (amostras/canais/taxa)")
    if ogg_m["peak_db"] > PEAK_DB + 1e-6 or ogg_m["tp_db"] > TRUE_PEAK_DB + 1e-6:
        errors.append("OGG acima de -1,0 dBFS/dBTP (pico %.3f, TP %.3f)" % (ogg_m["peak_db"], ogg_m["tp_db"]))
    if wav_m["peak_db"] > PEAK_DB + 1e-6 or wav_m["tp_db"] > TRUE_PEAK_DB + 1e-6:
        errors.append("WAV acima de -1,0 dBFS/dBTP (pico %.3f, TP %.3f)" % (wav_m["peak_db"], wav_m["tp_db"]))
    if not (LUFS_MIN <= ogg_m["lufs"] <= LUFS_MAX):
        errors.append("LUFS-I do OGG fora de [-15,0; -14,0]: %.3f" % ogg_m["lufs"])
    if abs(ogg_m["lufs"] - TARGET_LUFS) > 0.10:
        errors.append("LUFS-I do OGG longe de -14,5: %.3f" % ogg_m["lufs"])
    if seam_ogg["exceeds_p999"] or seam_ogg["equals_max"]:
        errors.append("emenda do OGG acima do p99.9/maximo dos degraus internos")
    if errors:
        for e in errors:
            print("  [ERRO] " + e)
        sys.exit("FALHOU: validacao final")

    # 4) lint / analyze / info / plot ----------------------------------------
    print("[5/7] lint, analyze, info e preview...")
    lint_r = run(["lint", str(SONG)], check=False, cwd=str(SONG.parent))
    lint_text = (lint_r.stdout or "") + (lint_r.stderr or "")
    lint_lines = [ln for ln in lint_text.splitlines() if ln.strip()]
    lint_header = lint_lines[0] if lint_lines else "Lint"
    lint_warn = ""
    others = [ln for ln in lint_lines[1:] if "aviso" in ln.lower() or "warning" in ln.lower()]
    if others:
        lint_warn = others[0].strip().rstrip(":")
    write_text(REPORT_DIR / "lint.txt",
               "Lint do score (saida de mc_sound lint; codigo %d - avisos nao bloqueiam o render)\n%s\n\n%s" % (
                   lint_r.returncode, "=" * 72, lint_text))

    an_r = run(["analyze", str(OGG_PATH), "--marks", MARKS_STR], check=True)
    write_text(REPORT_DIR / "analyze.txt",
               "Analise do OGG final decodificado com marcadores de secao (mc_sound analyze --marks)\n%s\n\n%s" % (
                   "=" * 72, an_r.stdout))

    inf_o = run(["info", str(OGG_PATH)], check=True).stdout
    inf_w = run(["info", str(WAV_PATH)], check=True).stdout
    info_txt = (
        "Info do OGG final (mc_sound info)\n%s\n%s\n\n"
        "Info do WAV final 24 bits (mc_sound info)\n%s\n%s\n\n"
        "SHA-256\n  OGG: %s (%d bytes)\n  WAV: %s (%d bytes)\n" % (
            "=" * 72, inf_o.strip(), "=" * 72, inf_w.strip(),
            sha256(OGG_PATH), OGG_PATH.stat().st_size, sha256(WAV_PATH), WAV_PATH.stat().st_size))
    if MP3_PATH is not None and MP3_PATH.is_file():
        info_txt += "  MP3: %s (%d bytes)\n" % (sha256(MP3_PATH), MP3_PATH.stat().st_size)
    write_text(REPORT_DIR / "info.txt", info_txt)

    plot_r = run(["plot", str(OGG_PATH), "-o", str(REPORT_DIR / "preview.png"),
                  "--marks", MARKS_STR, "--width", "1400", "--height", "600"], check=True)
    print("      " + (plot_r.stdout.strip().splitlines()[0] if plot_r.stdout.strip() else "preview ok"))

    # 5) emenda + relatorio ---------------------------------------------------
    print("[6/7] gravando emenda_loop e relatorio...")
    emenda_txt = fmt_seam_txt(seam_ogg, "OGG final decodificado (entrega)")
    emenda_txt += "\n\n" + "-" * 72 + "\n\n" + fmt_seam_txt(seam_wav, "WAV final 24 bits (referencia sem perdas)")
    write_text(REPORT_DIR / "emenda_loop.txt", emenda_txt)
    write_text(REPORT_DIR / "emenda_loop.json", json.dumps({
        "ogg": seam_ogg, "wav": seam_wav, "target": {
            "loop_samples": LOOP_SAMPLES, "sample_rate": SR, "channels": 2,
            "bpm": BPM, "beats": BEATS, "bars": BARS, "lufs_target": TARGET_LUFS,
            "peak_max_db": PEAK_DB, "true_peak_max_db": TRUE_PEAK_DB,
        },
    }, ensure_ascii=False, indent=2))

    # tabela de secoes (medicao interna, mesma metodologia do analyze.txt)
    sec_analysis_txt = "\n".join(format_analysis(
        analyze_sections(ogg_file, osr, SECTION_MARKS), str(OGG_PATH)))

    def mrow(label, m):
        return ("  %-22s %8.2f %9.2f %9.2f %8.2f %7.2f" % (
            label, m["lufs"], m["tp_db"], m["peak_db"], m["rms_db"], m["crest_db"]))

    def brow(label, m):
        b = m["bands"]
        return ("  %-22s %5.2f%% %5.2f%% %5.2f%% %5.2f%% %5.2f%% %5.2f%%" % (
            label, b["sub"], b["bass"], b["lowmid"], b["mid"], b["highmid"], b["air"]))

    att_lines = "\n".join(fmt_attempt(a) for a in attempts)
    passed_checks = [
        ("OGG Vorbis 44,1 kHz estereo", ogg_m["sr"] == SR and ogg_m["channels"] == 2),
        ("%d amostras exatas (%.4f s)" % (ogg_m["frames"], ogg_m["duration_s"]), ogg_m["frames"] == LOOP_SAMPLES),
        ("pico OGG <= -1,0 dBFS (%.3f)" % ogg_m["peak_db"], ogg_m["peak_db"] <= PEAK_DB + 1e-6),
        ("true peak OGG <= -1,0 dBTP (%.3f)" % ogg_m["tp_db"], ogg_m["tp_db"] <= TRUE_PEAK_DB + 1e-6),
        ("LUFS-I OGG ~-14,5 (%.3f, faixa -15,0..-14,0)" % ogg_m["lufs"], LUFS_MIN <= ogg_m["lufs"] <= LUFS_MAX),
        ("pico/TP WAV <= -1,0 (pico %.3f, TP %.3f)" % (wav_m["peak_db"], wav_m["tp_db"]),
         wav_m["peak_db"] <= PEAK_DB + 1e-6 and wav_m["tp_db"] <= TRUE_PEAK_DB + 1e-6),
        ("emenda OGG: degrau %.4f = %.2fx mediano = %.2fx p99.9 (nao passa p99.9)" % (
            seam_ogg["step_max"], seam_ogg["ratio_median"], seam_ogg["ratio_p999"]),
         not seam_ogg["exceeds_p999"] and not seam_ogg["equals_max"]),
    ]
    rel = []
    rel.append("BombArena - Laboratorio Abandonado (\"Ecos da Geleira\") - relatorio de entrega")
    rel.append("Gerado em %s por gerar_musica_laboratorio.py" % _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    rel.append("=" * 78)
    rel.append("")
    rel.append("1) IDENTIDADE E FORMA")
    rel.append("  Score: laboratorio_abandonado.song | %d trilhas | %d secoes | %s | %s | %d BPM | %s" % (
        26, len(SECTIONS), KEY, TIME_SIG, BPM, "60 compassos por volta, arranjo 2x (120 compassos)"))
    rel.append("  Estrutura: " + " -> ".join("%s(%d)" % (n, e - a) for n, a, e in SECTIONS))
    rel.append("  Duracao exata do loop: %d beats * 60/%d s = %.6f s = %d amostras a %d Hz (beat = %d amostras)" % (
        BEATS, BPM, BEATS * BEAT_SECONDS, LOOP_SAMPLES, SR, LOOP_SAMPLES // BEATS))
    rel.append("  Loop: render cru com 2 voltas (%.6f s, %d amostras) + layer_loop (dobra x[L:] sobre x[:L], sem fade)" % (
        n_raw / SR, n_raw))
    rel.append("")
    rel.append("2) MASTERIZACAO (laco fechado encode -> decode -> medicao)")
    rel.append("  Loop dobrado normalizado a -1,0 dBFS: LUFS-I %.3f | TP %.3f dBTP" % (base_lufs, base_tp))
    rel.append("  Limitador true-peak look-ahead: teto pre-encode %.2f dBTP | hold +-64 amostras | Hann 129 amostras" % LIMITER_CEILING_DB)
    rel.append("  Reducao maxima do limitador: %.2f dB | amostras com ganho<1 na ultima passada: %d" % (
        lim_stats.get("max_reduction_db", 0.0), lim_stats.get("events_max", 0)))
    rel.append("  Tentativas (cada uma grava WAV 24 bits, converte OGG q=0.5 e mede o OGG decodificado):")
    rel.append(att_lines)
    rel.append("  Escolhida: drive %+.2f dB, trim %+.2f dB (ganho global) -> OGG LUFS %.3f, TP %.3f, pico %.3f" % (
        fin["drive"], fin["trim"], ogg_m["lufs"], ogg_m["tp_db"], ogg_m["peak_db"]))
    rel.append("")
    rel.append("3) MEDICOES FINAIS (arquivos gravados)")
    rel.append("  %-22s %8s %9s %9s %8s %7s" % ("arquivo", "LUFS-I", "TP(dBTP)", "pico(dBFS)", "RMS(dBFS)", "crista"))
    rel.append(mrow("OGG final (entrega)", ogg_m))
    rel.append(mrow("WAV final 24 bits", wav_m))
    rel.append("  Bandas (share%% da energia): %-22s %6s %6s %7s %5s %8s %5s" % (
        "arquivo", "sub", "bass", "lowmid", "mid", "highmid", "air"))
    rel.append(brow("OGG final (entrega)", ogg_m))
    rel.append(brow("WAV final 24 bits", wav_m))
    rel.append("  Estereo (OGG): correlacao L/R %.3f | perda mono %.2f dB | largura (side/mid) %.2f dB" % (
        seam_ogg["corr_lr"], seam_ogg["mono_loss_db"], seam_ogg["width_db"]))
    rel.append("  Crista OGG %.2f dB | DC %.6f" % (
        ogg_m["crest_db"], float(np.mean(ogg_file))))
    rel.append("")
    rel.append("4) EMENDA DO LOOP (OGG decodificado; detalhe completo em emenda_loop.txt)")
    rel.append("  Degrau ultima->primeira amostra: %.6f (%.1f dBFS) | mediano %.6f | p99 %.6f | p99.9 %.6f | max %.6f" % (
        seam_ogg["step_max"], seam_ogg["step_db"], seam_ogg["median_step"], seam_ogg["p99_step"],
        seam_ogg["p999_step"], seam_ogg["max_step"]))
    rel.append("  emenda/mediano = %.2fx | emenda/p99.9 = %.2fx | passa p99? %s | passa p99.9? %s" % (
        seam_ogg["ratio_median"], seam_ogg["ratio_p999"],
        "sim" if seam_ogg["exceeds_p99"] else "nao", "sim" if seam_ogg["exceeds_p999"] else "nao"))
    rel.append("  RMS 10 ms: faixa %.2f a %.2f dBFS | -150 ms %.2f | 0 ms %.2f | +10 ms %.2f | +140 ms %.2f" % (
        seam_ogg["window_min_db"], seam_ogg["window_max_db"], seam_ogg["win_m150_db"],
        seam_ogg["win_0_db"], seam_ogg["windows_rms_db"][16], seam_ogg["win_p140_db"]))
    rel.append("")
    rel.append("5) CONFERENCIA CONTRA OS REQUISITOS")
    for label, ok in passed_checks:
        rel.append("  [%s] %s" % ("OK" if ok else "FALHOU", label))
    rel.append("  Lint: %s | %s (avisos esperados: Neapolitano G maior/bII fora da escala Gb minor; sem secao excedida/sobreposicao)" % (
        lint_header.replace("Lint: ", ""), lint_warn or "avisos"))
    rel.append("")
    rel.append("6) COMPARACAO COM A REFERENCIA DO PROJETO (Arena Voltaica, medida nesta sessao)")
    rel.append("  %-18s %10s %12s %12s" % ("metrica", "voltaica", "laboratorio", "dif."))
    rel.append("  %-18s %10.2f %12.3f %+12.3f" % ("LUFS-I", FALLBACK_REF["lufs"], ogg_m["lufs"], ogg_m["lufs"] - FALLBACK_REF["lufs"]))
    rel.append("  %-18s %10.2f %12.3f %+12.3f" % ("true peak (dBTP)", FALLBACK_REF["tp"], ogg_m["tp_db"], ogg_m["tp_db"] - FALLBACK_REF["tp"]))
    rel.append("  %-18s %10.2f %12.3f %+12.3f" % ("pico (dBFS)", FALLBACK_REF["peak"], ogg_m["peak_db"], ogg_m["peak_db"] - FALLBACK_REF["peak"]))
    rel.append("  %-18s %10.2f %12.3f %+12.3f" % ("RMS (dBFS)", FALLBACK_REF["rms"], ogg_m["rms_db"], ogg_m["rms_db"] - FALLBACK_REF["rms"]))
    rel.append("  %-18s %10.4f %12.4f %+12.4f" % ("degrau emenda", FALLBACK_REF["step"], seam_ogg["step_max"], seam_ogg["step_max"] - FALLBACK_REF["step"]))
    rel.append("  %-18s %9.2fx %11.2fx" % ("emenda/mediano", FALLBACK_REF["ratio_median"], seam_ogg["ratio_median"]))
    rel.append("  %-18s %10.3f %12.3f %+12.3f" % ("correlacao L/R", FALLBACK_REF["corr"], seam_ogg["corr_lr"], seam_ogg["corr_lr"] - FALLBACK_REF["corr"]))
    rel.append("  %-18s %10.2f %12.2f %+12.2f" % ("perda mono (dB)", FALLBACK_REF["mono_loss"], seam_ogg["mono_loss_db"], seam_ogg["mono_loss_db"] - FALLBACK_REF["mono_loss"]))
    rel.append("  %-18s %10.2f %12.2f %+12.2f" % ("largura (dB)", FALLBACK_REF["width"], seam_ogg["width_db"], seam_ogg["width_db"] - FALLBACK_REF["width"]))
    rel.append("")
    rel.append("7) ANALISE POR SECAO DO OGG FINAL")
    rel.append(sec_analysis_txt)
    rel.append("")
    rel.append("8) ARQUIVOS GERADOS")
    for label, p in [("score", SONG), ("OGG final", OGG_PATH), ("WAV final 24 bits", WAV_PATH),
                     ("lint.txt", REPORT_DIR / "lint.txt"), ("analyze.txt", REPORT_DIR / "analyze.txt"),
                     ("info.txt", REPORT_DIR / "info.txt"), ("preview.png", REPORT_DIR / "preview.png"),
                     ("emenda_loop.txt", REPORT_DIR / "emenda_loop.txt"),
                     ("emenda_loop.json", REPORT_DIR / "emenda_loop.json"),
                     ("WAV cru 2x", RAW_PATH)] + ([("MP3", MP3_PATH)] if MP3_PATH else []):
        rel.append("  %-18s %s (%d bytes)" % (label, p, p.stat().st_size if p.is_file() else 0))
    rel.append("  %-18s %s (este arquivo)" % ("relatorio.txt", REPORT_DIR / "relatorio.txt"))
    rel.append("")
    rel.append("9) REPRODUCAO")
    rel.append("  py %s" % (Path(__file__).resolve()))
    rel.append("  (variavel MC_SOUND pode apontar para outro mc_sound.py; requer numpy, soundfile, Pillow)")
    write_text(REPORT_DIR / "relatorio.txt", "\n".join(rel))

    print("[7/7] OK em %.1fs" % (time.time() - t_start))
    print("  OGG: %s" % OGG_PATH)
    print("  formato: %d amostras | %.4f s | %d Hz | %d ch" % (
        ogg_m["frames"], ogg_m["duration_s"], ogg_m["sr"], ogg_m["channels"]))
    print("  OGG: LUFS-I %.3f | TP %.3f dBTP | pico %.3f dBFS | RMS %.3f dBFS" % (
        ogg_m["lufs"], ogg_m["tp_db"], ogg_m["peak_db"], ogg_m["rms_db"]))
    print("  WAV: LUFS-I %.3f | TP %.3f dBTP | pico %.3f dBFS" % (
        wav_m["lufs"], wav_m["tp_db"], wav_m["peak_db"]))
    print("  emenda OGG: degrau %.5f (%.2fx mediano, %.2fx p99.9) | janelas 10 ms: %.2f a %.2f dBFS" % (
        seam_ogg["step_max"], seam_ogg["ratio_median"], seam_ogg["ratio_p999"],
        seam_ogg["window_min_db"], seam_ogg["window_max_db"]))
    print("  relatorio: %s" % (REPORT_DIR / "relatorio.txt"))


if __name__ == "__main__":
    main()
