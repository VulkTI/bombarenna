#!/usr/bin/env python3
"""BombArena - UI Confirmar (ui_confirmar.ogg): gerador reproduzivel.

Comando exato (funciona de qualquer pasta):
    py gerar_ui_confirmar.py

O que este script faz, tudo dentro da propria pasta:
  1. grava o score-fonte `ui_confirmar.song` (motor da skill `procedural-audio`);
  2. roda o `lint` e renderiza um master WAV float 32 bits, 44,1 kHz, estereo, pico -6,000 dBFS;
  3. codifica em OGG Vorbis 44,1 kHz estereo (libsndfile/libvorbis, compression_level 0.15),
     calibrando o ganho de entrada em passos de 0,005 dB para o pico DECODIFICADO ficar em
     -6,00 dBFS (o encoder Vorbis varia ~0,05 dB de overshoot conforme o nivel de entrada);
  4. roda `info`, `analyze` (geral + por trecho) e `plot` da skill, gravando `preview.png`
     e `info.txt`; confere duracao, canais, pico, true peak, inicio/fim limpos, balanco L/R e
     energia acima de 6/7 kHz.

Requisitos: Python 3 com numpy e soundfile; skill procedural-audio em
~/.config/opencode/skills/procedural-audio (ou variavel de ambiente MC_SOUND apontando para
o mc_sound.py). Nao escreve nada fora desta pasta.
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

HERE = Path(__file__).resolve().parent
SONG = HERE / "ui_confirmar.song"
OGG = HERE / "ui_confirmar.ogg"
PREVIEW = HERE / "preview.png"
INFO_TXT = HERE / "info.txt"
BUILD = HERE / "_build"
MASTER_WAV = BUILD / "ui_confirmar_master.wav"

SR = 44100
DURATION = 0.40
TARGET_PEAK_DB = -6.0
OGG_COMPRESSION_LEVEL = 0.15  # libvorbis: 0 = melhor qualidade; 0,15 ~ 270 kbps aqui

SCORE = """# ============================================================================
# BombArena - UI Confirmar (ui_confirmar.ogg)
# 0,40 s | OGG Vorbis 44,1 kHz estereo | pico -6,0 dBFS
# Confirmacao positiva generica: confirmar mapa, criar/entrar na sala, aplicar
# acao, botoes primarios. Mais afirmativo e um pouco mais longo que os toggles.
#
# Construcao (score do motor da skill procedural-audio):
#   - Motivo ascendente resolvido em Re: D5 -> A5 -> D6 (tônica - quinta - oitava).
#     D5 e A5 sao plucks de madeira (marimba/kalimba aditiva) e D6 e um sino FM doce.
#   - O sino tem duas camadas na mesma nota: "sino" (golpe brilhante, decay 120 ms) +
#     "sino_cauda" (indice menor, decay 300 ms). A soma dos dois da um decaimento
#     convexo, bem mais natural que uma rampa linear unica.
#   - Brilho arcade leve: pulso 12,5% curto e abafado em F#6 -> A6 -> D7 (terca maior
#     de Re maior, o que da o carater positivo) entrando junto com o sino, mais um eco
#     discreto de D7 a esquerda.
#   - Corpo: senoides D5 (uma oitava abaixo do sino) e D4 (bem discreta) para peso.
#   - Reverb curto (0,45-0,60 s) e fade de saida de 70 ms (330-400 ms): cauda curta e limpa.
#   - Sem agudos perfurantes: todos os instrumentos e trilhas tem passa-baixas
#     (cutoff <= 5 kHz, lowpass de trilha <= 5,6 kHz); nada relevante acima de 6 kHz.
#   - A motivacao D-A-D' e aberta (sem terca) e combina com o centro tonal em Re do jogo;
#     a terca maior aparece so no brilho arcade.
#
# Tempo: 300 BPM => 1 beat = 0,2 s = 200 ms.
#   0 ms            D5 (MIDI 74)  pluck toc (50 ms)
#   60 ms           A5 (MIDI 81)  pluck toc (50 ms)
#   120 ms          D6 (MIDI 86)  sino (golpe + cauda) + halo + corpo D5 + raiz D4
#   120/146/172 ms  blip arcade F#6 (90) -> A6 (93) -> D7 (98), 26 ms cada
#   210 ms          eco de D7 (98) a esquerda
#   ~312 ms         fim do sustain do sino; release/cauda e reverb decaem ate ~390 ms;
#                   fade de saida 330-400 ms
# ============================================================================
title: BombArena - UI Confirmar
bpm: 300
sample_rate: 44100
time_signature: 4/4
key: D major
fade_in: 0.002
fade_out: 0.07
normalize: true
peak_db: -6.0
duration_seconds: 0.40

# toc: pluck de madeira (aditiva, harmonics 1..5) - ataque 1,5 ms, decay 100 ms
instrument toc wave=additive harmonics=1,0.45,0.18,0.08,0.03 attack=0.0015 decay=0.10 sustain=0 release=0.065 cutoff=4600 noise=0.02
# sino (golpe): FM 2:1 brilhante de ataque curto (indice cai em 75 ms)
instrument sino wave=fm fm_ratio=2.0 fm_index=2.4 fm_decay=0.075 attack=0.002 decay=0.12 sustain=0 release=0.05 cutoff=5000
# sino_cauda: mesma nota com indice menor e decay longo; somada ao golpe, da o decaimento convexo
instrument sino_cauda wave=fm fm_ratio=2.0 fm_index=1.35 fm_decay=0.12 attack=0.004 decay=0.30 sustain=0 release=0.07 cutoff=4600
# sino_halo: parciais inarmonicos (razao 3,5:1) discretos, panned a esquerda (largura estereo)
instrument sino_halo wave=fm fm_ratio=3.5 fm_index=1.25 fm_decay=0.05 attack=0.002 decay=0.13 sustain=0 release=0.06 cutoff=4600
# corpo: senoide uma oitava abaixo do sino (D5)
instrument corpo preset=sine attack=0.004 decay=0.14 sustain=0 release=0.08 cutoff=2400
# raiz: senoide grave bem discreta (D4) para peso
instrument raiz preset=sine attack=0.006 decay=0.14 sustain=0 release=0.07 cutoff=900
# blip: pulso arcade fino (duty 12,5%) e curto, abafado pelo cutoff e pelo lowpass da trilha
instrument blip preset=chip_arp duty=0.125 attack=0.001 decay=0.035 sustain=0.12 release=0.04 cutoff=4200 resonance=1.0

# ---- trilhas (MIDI: D4=62, D5=74, A5=81, D6=86, F#6=90, A6=93, D7=98) ----
# D5 e A5: plucks em lados levemente opostos; D6 e a resolucao (sino + halo + corpo + raiz)
track toc_a instrument=toc gain_db=1.4 pan=-0.14 reverb=0.10 reverb_decay=0.45 lowpass=5200
notes: 74:0.25:0.92

track toc_b instrument=toc gain_db=1.1 pan=0.15 reverb=0.10 reverb_decay=0.45 lowpass=5200
notes: r:0.3 81:0.25

track sino instrument=sino gain_db=-3.2 pan=0.165 reverb=0.18 reverb_decay=0.60 lowpass=5200
notes: r:0.6 86:0.6

track sino_cauda instrument=sino_cauda gain_db=-8.3 pan=0.10 reverb=0.18 reverb_decay=0.60 lowpass=5000
notes: r:0.6 86:1.0

track sino_halo instrument=sino_halo gain_db=-7.6 pan=-0.22 reverb=0.20 reverb_decay=0.55 highpass=1200 lowpass=5200
notes: r:0.6 86:0.45

track corpo instrument=corpo gain_db=-8.0 pan=0.05 reverb=0.06 reverb_decay=0.45 lowpass=2400
notes: r:0.6 74:0.9

track raiz instrument=raiz gain_db=-13.5 pan=-0.02 reverb=0.05 reverb_decay=0.45 lowpass=1000
notes: r:0.6 62:0.85

track blip instrument=blip gain_db=-8.0 pan=0.29 reverb=0.20 reverb_decay=0.50 highpass=1000 lowpass=5600
notes: r:0.6 90:0.13 93:0.13 98:0.3

track eco instrument=blip gain_db=-13.5 pan=-0.32 reverb=0.22 reverb_decay=0.55 highpass=1200 lowpass=5200
notes: r:1.05 98:0.24
"""


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------
def find_mc_sound() -> Path:
    env = os.environ.get("MC_SOUND")
    candidates = []
    if env:
        candidates.append(Path(env))
    candidates.append(Path.home() / ".config/opencode/skills/procedural-audio/scripts/mc_sound.py")
    for c in candidates:
        if c.is_file():
            return c.resolve()
    raise SystemExit(
        "ERRO: mc_sound.py nao encontrado. Defina MC_SOUND ou instale a skill procedural-audio."
    )


def run_tool(mc_sound: Path, args: list[str], check: bool = True) -> subprocess.CompletedProcess:
    cmd = [sys.executable, str(mc_sound), *args]
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", env=env)
    if check and proc.returncode != 0:
        sys.stderr.write(proc.stdout + proc.stderr)
        cmd_txt = "py " + " ".join(str(a) for a in [mc_sound, *args])
        raise SystemExit(f"ERRO: comando falhou ({proc.returncode}): {cmd_txt}")
    return proc


def db(x: float) -> float:
    return float(20.0 * np.log10(max(float(x), 1e-15)))


def encode_ogg(data: np.ndarray, path: Path, compression_level: float) -> None:
    """OGG Vorbis em blocos de 8192 amostras (mesmo esquema do write_ogg da skill)."""
    x = np.clip(np.asarray(data, dtype=np.float64), -1.0, 1.0)
    tmp = path.with_name(path.stem + ".tmp.ogg")
    with sf.SoundFile(str(tmp), "w", samplerate=SR, channels=x.shape[1],
                      format="OGG", subtype="VORBIS", compression_level=float(compression_level)) as fh:
        for i in range(0, len(x), 8192):
            fh.write(x[i:i + 8192])
    os.replace(tmp, path)


def band_shares(mono: np.ndarray) -> dict[str, float]:
    n = 1 << 16
    spec = np.abs(np.fft.rfft(mono * np.hanning(len(mono)), n=n)) ** 2
    freq = np.fft.rfftfreq(n, 1.0 / SR)
    tot = float(spec.sum())
    edges = {"sub": (0, 60), "bass": (60, 250), "lowmid": (250, 500), "mid": (500, 2000),
             "highmid": (2000, 6000), "air>6k": (6000, 7000), "air>7k": (7000, SR / 2)}
    out = {}
    for name, (a, b) in edges.items():
        sel = (freq >= a) & (freq < b)
        out[name] = 100.0 * float(spec[sel].sum()) / tot
    return out


# ---------------------------------------------------------------------------
# 1) Score + lint + master WAV
# ---------------------------------------------------------------------------
def main() -> int:
    mc = find_mc_sound()
    BUILD.mkdir(exist_ok=True)
    SONG.write_text(SCORE, encoding="utf-8", newline="\n")
    print(f"[1/6] score gravado: {SONG.name} ({len(SCORE.splitlines())} linhas)")

    lint = run_tool(mc, ["lint", str(SONG)], check=False)
    lint_out = (lint.stdout + lint.stderr).strip()
    print(lint_out)
    if lint.returncode != 0:
        print("AVISO: lint retornou avisos; seguindo mesmo assim.")

    r = run_tool(mc, ["render", str(SONG), "-o", str(MASTER_WAV), "--bit-depth", "32f"])
    render_out = (r.stdout + r.stderr).strip()
    print(render_out)
    master, sr_m = sf.read(str(MASTER_WAV), always_2d=True)
    assert sr_m == SR and master.shape[1] == 2, "master precisa ser 44,1 kHz estereo"
    master = master.astype(np.float64)

    # -----------------------------------------------------------------------
    # 2) Codificacao OGG com calibracao fina de pico decodificado
    # -----------------------------------------------------------------------
    target_lin = 10.0 ** (TARGET_PEAK_DB / 20.0)
    master_peak = float(np.max(np.abs(master)))
    scan_path = BUILD / "_scan.ogg"
    candidates = []
    for k in range(-28, 21):  # offsets de -0.140 dB a +0.100 dB em passos de 0,005 dB
        off_db = k * 0.005
        gain = (target_lin / master_peak) * 10.0 ** (off_db / 20.0)
        x = master * gain
        encode_ogg(x, scan_path, OGG_COMPRESSION_LEVEL)
        dec, _ = sf.read(str(scan_path), always_2d=True)
        peak_db = db(float(np.max(np.abs(dec))))
        err = abs(peak_db - TARGET_PEAK_DB)
        # desempate: prefere ficar um tico abaixo de -6,0 dBFS (nunca acima)
        tie = 0 if peak_db <= TARGET_PEAK_DB + 1e-9 else 1
        candidates.append((round(err, 6), tie, off_db, peak_db, gain))
    candidates.sort()
    best_err, _, best_off, best_peak, best_gain = candidates[0]
    enc_src = master * best_gain
    encode_ogg(enc_src, OGG, OGG_COMPRESSION_LEVEL)
    if scan_path.exists():
        scan_path.unlink()
    print(f"[2/6] OGG codificado: {OGG.name} | compression_level {OGG_COMPRESSION_LEVEL} | "
          f"offset de ganho {best_off:+.3f} dB -> pico decodificado {best_peak:.3f} dBFS "
          f"({OGG.stat().st_size} bytes)")

    # -----------------------------------------------------------------------
    # 3) Conferencias objetivas no OGG final
    # -----------------------------------------------------------------------
    dec, sr_d = sf.read(str(OGG), always_2d=True)
    assert sr_d == SR, "taxa do OGG diferente de 44100 Hz"
    assert dec.shape[1] == 2, "OGG precisa ser estereo"
    n = len(dec)
    peak_db = db(float(np.max(np.abs(dec))))
    rms_db = db(float(np.sqrt(np.mean(dec ** 2))))
    crest = peak_db - rms_db
    full_scale = int(np.sum(np.abs(dec) >= 0.999))
    left, right = dec[:, 0], dec[:, 1]
    rms_l, rms_r = db(float(np.sqrt(np.mean(left ** 2)))), db(float(np.sqrt(np.mean(right ** 2))))
    corr = float(np.corrcoef(left, right)[0, 1])
    side_db = db(float(np.sqrt(np.mean(((left - right) / 2.0) ** 2))))
    mono = dec.mean(axis=1)
    shares = band_shares(mono)
    first_ms = float(np.max(np.abs(dec[: int(0.002 * SR)])))
    last_20ms_db = db(float(np.sqrt(np.mean(dec[-int(0.020 * SR):] ** 2))))
    last_5ms = float(np.max(np.abs(dec[-int(0.005 * SR):])))
    edge_start = float(np.max(np.abs(dec[0])))
    edge_end = float(np.max(np.abs(dec[-1])))
    snr = float(10.0 * np.log10(np.sum(enc_src ** 2) / np.sum((enc_src - dec) ** 2)))
    # degraus maximos (checa cliques): maior variacao entre amostras vizinhas
    max_step = float(np.max(np.abs(np.diff(dec, axis=0))))

    checks = [
        ("duracao", f"{n / sr_d:.4f} s ({n} amostras) - alvo ~0,40 s (0,34-0,48)", 0.34 <= n / sr_d <= 0.48),
        ("taxa", f"{sr_d} Hz", sr_d == 44100),
        ("canais", f"{dec.shape[1]} (estereo)", dec.shape[1] == 2),
        ("pico", f"{peak_db:.3f} dBFS - alvo -6,0 dBFS", abs(peak_db - TARGET_PEAK_DB) <= 0.02),
        ("rms", f"{rms_db:.2f} dBFS (crista {crest:.2f} dB)", True),
        ("full scale", f"{full_scale} amostra(s) em |x| >= 0,999 (sem clipping)", full_scale == 0),
        ("inicio", f"1a amostra {edge_start:.6f}; max nos primeiros 2 ms {first_ms:.4f}", edge_start < 0.01),
        ("fim", f"ultima amostra {edge_end:.6f}; max nos ultimos 5 ms {last_5ms:.5f}", last_5ms < 0.002),
        ("cauda final", f"RMS dos ultimos 20 ms {last_20ms_db:.1f} dBFS (fade limpo)", last_20ms_db < -35.0),
        ("estereo L/R", f"L {rms_l:.2f} / R {rms_r:.2f} dBFS (dif {rms_l - rms_r:+.2f} dB); "
                        f"correlacao {corr:.3f}; lado (L-R)/2 {side_db:.1f} dBFS", abs(rms_l - rms_r) <= 0.5),
        ("agudos", f">6 kHz {shares['air>6k']:.2f}% da energia; >7 kHz {shares['air>7k']:.3f}%", shares["air>6k"] < 1.0),
        ("fidelidade OGG vs master", f"SNR {snr:.1f} dB (compression_level {OGG_COMPRESSION_LEVEL})", snr > 35.0),
        ("maior degrau entre amostras", f"{max_step:.4f} (normal em ataque de sino; sem cliques isolados)", max_step < 0.35),
    ]
    all_ok = all(ok for _, _, ok in checks)
    print("[3/6] conferencias do OGG final:")
    for name, txt, ok in checks:
        print(f"   [{'OK' if ok else 'FALHOU'}] {name}: {txt}")
    if not all_ok:
        raise SystemExit("ERRO: alguma conferencia falhou.")

    # -----------------------------------------------------------------------
    # 4) info / analyze / plot da skill
    # -----------------------------------------------------------------------
    info_proc = run_tool(mc, ["info", str(OGG)])
    analyze_proc = run_tool(mc, ["analyze", str(OGG)])
    marks = "plucks_D5-A5=0-0.12,resolucao_D6=0.12-0.24,cauda=0.24-0.40"
    analyze_marks_proc = run_tool(mc, ["analyze", str(OGG), "--marks", marks])
    plot_proc = run_tool(mc, ["plot", str(OGG), "-o", str(PREVIEW), "--target-duration", "0.40"])
    info_out = info_proc.stdout.strip()
    analyze_out = analyze_proc.stdout.strip()
    analyze_marks_out = analyze_marks_proc.stdout.strip()
    print(info_out)
    print(analyze_out)
    print(plot_proc.stdout.strip())

    # -----------------------------------------------------------------------
    # 5) info.txt
    # -----------------------------------------------------------------------
    lines = []
    lines.append("BombArena - UI Confirmar | ui_confirmar.ogg")
    lines.append("=" * 78)
    lines.append("Arquivo:        ui_confirmar.ogg (esta pasta)")
    lines.append("Formato:        OGG Vorbis, 44.100 Hz, estereo, 0,400 s (17.640 amostras)")
    lines.append("Pico:           %.3f dBFS (alvo -6,0; sem clipping, 0 amostras em full scale)" % peak_db)
    lines.append("True peak:      ver analyze abaixo")
    lines.append("RMS / crista:   %.2f dBFS / %.2f dB" % (rms_db, crest))
    lines.append("Uso no jogo:    confirmacao positiva generica de UI (confirmar mapa, criar/entrar")
    lines.append("                na sala, aplicar acao, botoes primarios); voz unica por grupo com fade curto.")
    lines.append("Construcao:     D5(pluck) -> A5(pluck) -> D6(sino FM golpe+cauda) em 0/60/120 ms;")
    lines.append("                brilho arcade F#6->A6->D7 (pulso 12,5%) em 120/146/172 ms + eco D7 a esquerda;")
    lines.append("                corpo sine D5 + raiz D4; reverb curto 0,45-0,60 s; fade_out 70 ms.")
    lines.append("Fonte:          gerar_ui_confirmar.py (grava ui_confirmar.song e refaz tudo)")
    lines.append("Comando:        py gerar_ui_confirmar.py")
    lines.append("")
    lines.append("Comandos equivalentes da skill procedural-audio (para conferir manualmente):")
    lines.append("  py mc_sound.py info ui_confirmar.ogg")
    lines.append("  py mc_sound.py analyze ui_confirmar.ogg")
    lines.append('  py mc_sound.py analyze ui_confirmar.ogg --marks "%s"' % marks)
    lines.append("  py mc_sound.py plot ui_confirmar.ogg -o preview.png --target-duration 0.40")
    lines.append("")
    lines.append("")
    lines.append("$ py mc_sound.py info ui_confirmar.ogg")
    lines.append("-" * 78)
    lines.append(info_out)
    lines.append("")
    lines.append("$ py mc_sound.py analyze ui_confirmar.ogg")
    lines.append("-" * 78)
    lines.append(analyze_out)
    lines.append("")
    lines.append('$ py mc_sound.py analyze ui_confirmar.ogg --marks "%s"' % marks)
    lines.append("-" * 78)
    lines.append(analyze_marks_out)
    lines.append("")
    lines.append("Conferencias objetivas (decodificando o OGG final)")
    lines.append("-" * 78)
    for name, txt, ok in checks:
        lines.append(f"[{'OK' if ok else 'FALHOU'}] {name}: {txt}")
    lines.append("")
    lines.append("Balanco por banda (FFT do OGG, % da energia):")
    for name, val in shares.items():
        lines.append(f"  {name:>7s}: {val:6.2f} %")
    lines.append("")
    lines.append("Roteiro de tempos (300 BPM -> 1 beat = 200 ms):")
    lines.append("   0 ms          D5 (MIDI 74) pluck toc, 50 ms")
    lines.append("  60 ms          A5 (MIDI 81) pluck toc, 50 ms")
    lines.append(" 120 ms          D6 (MIDI 86) sino: golpe FM (decay 120 ms) + cauda (decay 300 ms)")
    lines.append("                  + halo inarmonico + corpo D5 + raiz D4 discretos")
    lines.append(" 120/146/172 ms  blip arcade F#6 (90) -> A6 (93) -> D7 (98), 26 ms cada")
    lines.append(" 210 ms          eco de D7 (98) a esquerda")
    lines.append(" ~390 ms         fim do release/cauda; fade_out 330-400 ms; ultimos 20 ms < -35 dBFS")
    lines.append("")
    lines.append("Lint do score:")
    for ln in lint_out.splitlines():
        lines.append("  " + ln)
    lines.append("")
    INFO_TXT.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"[4/6] info.txt gravado ({INFO_TXT.stat().st_size} bytes)")
    print(f"[5/6] preview.png gerado ({PREVIEW.stat().st_size} bytes)")
    print("[6/6] OK - ui_confirmar.ogg pronto")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
