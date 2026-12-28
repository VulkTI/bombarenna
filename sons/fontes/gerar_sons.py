#!/usr/bin/env python3
"""Gera todos os efeitos sonoros do BombArena (sintetizados com a skill procedural-audio).

Uso (a partir da pasta bomberman/):
    py sons/fontes/gerar_sons.py            # gera os OGGs em public/assets/audio e MP3s em sons/mp3
    py sons/fontes/gerar_sons.py --png      # alem dos audios, salva previews em tmp_sfx/*.png

Requisitos: Python 3 com numpy e soundfile, e o script mc_sound.py da skill procedural-audio.
O caminho do mc_sound.py pode ser definido pela variavel de ambiente MC_SOUND; por padrao usa
~/.config/opencode/skills/procedural-audio/scripts/mc_sound.py.

Saida:
    public/assets/audio/<nome>.ogg   (OGG Vorbis 44,1 kHz)  <- usados pelo jogo em /assets/audio/*.ogg
    sons/mp3/<nome>.mp3   (MP3 44,1 kHz, nao versionado)
    fontes: sons/fontes/*.song  +  receitas/ajustes definidos neste script
    + no fim (secao 5) a trilha propria de Campos Gramados: fontes/campos_gramados.song
      -> public/assets/audio/bombarena_campos_gramados.ogg (loop perfeito, 108 BPM, Do maior)
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

HERE = Path(__file__).resolve().parent
SONS = HERE.parent
ROOT = SONS.parent
TMP = ROOT / "tmp_sfx"
RAW = TMP / "raw"      # saidas cruas de sfx/render
FINAL = TMP / "final"  # WAVs finais (camada/mixagem/normalizacao)
OUT_OGG = ROOT / "public" / "assets" / "audio"
OUT_MP3 = SONS / "mp3"

SKILL_PY = Path(os.environ.get(
    "MC_SOUND",
    Path.home() / ".config" / "opencode" / "skills" / "procedural-audio" / "scripts" / "mc_sound.py",
))
PY = sys.executable
SR = 44100
WANT_PNG = "--png" in sys.argv

for _d in (RAW, FINAL, OUT_OGG, OUT_MP3):
    _d.mkdir(parents=True, exist_ok=True)


def run(args):
    r = subprocess.run([PY, str(SKILL_PY), *args], capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    if r.returncode != 0:
        sys.exit("FALHOU: %s\n%s\n%s" % (" ".join(map(str, args)), r.stdout, r.stderr))
    return r.stdout


def sfx(name, recipe, *args):
    """Renderiza uma receita procedural para tmp_sfx/raw/<name>.wav"""
    run(["sfx", recipe, "-o", str(RAW / (name + ".wav")), *args])


def render(name, score):
    """Renderiza um score .song de fontes/ para tmp_sfx/raw/<name>.wav"""
    run(["render", str(HERE / score), "-o", str(RAW / (name + ".wav"))])


def layer(name, parts, peak_db=-1.0, fade_out=0.04, trim_db=-62.0):
    """Soma camadas mono [(wav, ganho_db[, atraso_s]), ...], corta silencio final,
    aplica micro-fades e normaliza o pico para peak_db. Grava FINAL/<name>.wav (mono 16 bits)."""
    total = 0
    loaded = []
    for part in parts:
        path, gain_db = part[0], part[1]
        delay = part[2] if len(part) > 2 else 0.0
        x, sr = sf.read(str(path), always_2d=True)
        assert sr == SR, (path, sr)
        x = x.mean(axis=1, keepdims=True) * (10.0 ** (gain_db / 20.0))
        d = int(round(delay * SR))
        loaded.append((x, d))
        total = max(total, len(x) + d)
    buf = np.zeros((total, 1), dtype=np.float64)
    for x, d in loaded:
        buf[d:d + len(x)] += x
    env = np.abs(buf).max(axis=1)
    idx = np.where(env > env.max() * (10.0 ** (trim_db / 20.0)))[0]
    buf = buf[:min(len(buf), idx[-1] + int(0.02 * SR))]
    n_in = min(len(buf), int(0.001 * SR))
    n_out = min(len(buf), int(fade_out * SR))
    buf[:n_in] *= np.linspace(0.0, 1.0, n_in)[:, None]
    buf[-n_out:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, n_out)))[:, None]
    buf *= 10.0 ** (peak_db / 20.0) / np.abs(buf).max()
    sf.write(str(FINAL / (name + ".wav")), buf, SR, subtype="PCM_16")


def keep(name, raw_name=None):
    """Usa uma saida crua (ja normalizada pela skill) como WAV final."""
    shutil.copyfile(RAW / ((raw_name or name) + ".wav"), FINAL / (name + ".wav"))


def layer_loop(name, loop_seconds, peak_db=-1.0):
    """Loop perfeito (gapless): o render cru tem N voltas do loop + cauda; tudo o que passa
    do ponto de loop e dobrado de volta para o inicio, sample a sample (equivale a somar
    infinitas repeticoes do ciclo). Sai um arquivo com exatamente loop_seconds, sem fades."""
    x, sr = sf.read(str(RAW / (name + "_raw.wav")), always_2d=True)
    assert sr == SR, sr
    L = int(round(loop_seconds * sr))
    assert len(x) >= 2 * L, "renderize o score com pelo menos 2x a duracao do loop (loop + cauda)"
    y = x[:L].copy()
    for off in range(L, len(x), L):          # dobra a cauda (e qualquer sobra) para o inicio
        seg = x[off:off + L]
        y[:len(seg)] += seg
    y *= 10.0 ** (peak_db / 20.0) / np.abs(y).max()
    sf.write(str(FINAL / (name + ".wav")), y, SR, subtype="PCM_16")


# =============================================================================
# 1) RECEITAS PROCEDURAIS (camadas)
# =============================================================================
# --- power-ups (3 sabores, todos com a raiz em Re para combinar com a trilha) ---
sfx("powerup_alcance_arp", "powerup", "--set", "base=587.33,dur=0.6")               # D5, arpejo ascendente
sfx("powerup_alcance_fogo", "fire_crackle", "--set", "dur=0.55,density=34", "--seed", "5")

sfx("powerup_bomba_arp", "pickup", "--set", "base=440,dur=0.45")                    # A4, arpejo curto
sfx("powerup_bomba_thump", "hit", "--set", "body=110,dur=0.22")

sfx("powerup_velocidade", "powerup", "--set", "base=587.33,dur=0.36", "--pitch", "4")  # rapido e agudo

sfx("powerup_queimar_fogo", "fire_crackle", "--set", "dur=0.42,density=55", "--seed", "8")
sfx("powerup_queimar_puff", "explosion", "--set", "low=175,dur=0.3", "--seed", "5")

# --- bomba ---
sfx("bomba_plantar_hit", "hit", "--set", "body=110,dur=0.2")
sfx("bomba_plantar_lever", "lever", "--set", "gap=0.055,dur=0.16")
sfx("bomba_explodir", "explosion", "--set", "low=60,dur=1.05", "--seed", "7")

# --- tijolo / parede / arena ---
sfx("tijolo_quebrar_glass", "glass_break", "--set", "base=1100,dur=0.5", "--seed", "4")
sfx("tijolo_quebrar_boom", "explosion", "--set", "low=150,dur=0.3", "--seed", "2")
sfx("tijolo_quebrar_hit", "hit", "--set", "body=170,dur=0.22")

sfx("parede_sumir_glass", "glass_break", "--set", "base=1600,dur=0.5", "--seed", "6")
sfx("parede_sumir_boom", "explosion", "--set", "low=140,dur=0.32", "--seed", "4")
sfx("parede_sumir_hit", "hit", "--set", "body=200,dur=0.2")

sfx("arena_fechar_impact", "impact", "--set", "low=66,bright=0.25,dur=1.0", "--seed", "3")
sfx("arena_fechar_portao", "door_close", "--set", "f0=240,f1=110,dur=0.55", "--seed", "2")

# --- jogador, jingles e UI ---
sfx("jogador_morrer", "death", "--set", "base=440,dur=0.95", "--pitch", "-2")
sfx("rodada_vitoria", "level_up", "--set", "base=587.33", "--stereo")
# tick: tique de relogio mecanico (score fontes/tick.song), ver secao 2

# --- v1.4.1: escudo (estilhacando / expirando) e selecao de personagem ---
# Escudo estilhacando: janela quebrando (dois estilhacar em oitavas diferentes) + baque.
sfx("escudo_quebrar_glass_hi", "glass_break", "--set", "base=3100,dur=0.58", "--seed", "12")
sfx("escudo_quebrar_glass_lo", "glass_break", "--set", "base=1900,dur=0.66", "--seed", "5")
sfx("escudo_quebrar_punch", "impact", "--set", "low=135,bright=0.38,dur=0.34", "--seed", "3")
# Escudo expirando: chirp ressonante descendente/abafado por baixo do sino que se apaga
# (pitch -10 para ficar mais grave e longo, bem discreto na mixagem).
sfx("escudo_expirar_chirp", "teleport", "--set", "base=640,dur=0.46", "--pitch", "-10", "--seed", "4")

# =============================================================================
# 2) SCORES (fontes/*.song) -> stereo
# =============================================================================
render("som_ligar", "som_ligar.song")
render("selecao_personagem", "selecao_personagem.song")
# tick: tique de relogio mecanico (estalo de ruido + ressonancias metalicas FM + corpo grave),
# seco, estereo, pico -7 dBFS; fica pronto na saida crua e vai para o OGG via keep("tick").
render("tick", "tick.song")
# v1.5.1: alerta suave de pedido de troca de lugar (D5 -> A5, pico -7 dBFS) no lugar do bipe duplo
render("alerta_troca", "alerta_troca.song")
render("escudo_expirar_chime", "escudo_expirar.song")
render("rodada_derrota", "rodada_derrota.song")
render("jogo_derrota", "jogo_derrota.song")   # derrota no jogo (melhor de 3) ~5 s
# jogo_vitoria e um loop perfeito: o score tem 35 beats = 14 do loop (6.0 s a 140 BPM)
# + 21 de cauda; a cauda e dobrada de volta ao inicio em layer_loop (ver secao 3).
render("jogo_vitoria_raw", "jogo_vitoria.song")

# =============================================================================
# 3) CAMADAS / MIXAGEM (sons do mundo = mono)
# =============================================================================
layer("powerup_alcance", [(RAW / "powerup_alcance_arp.wav", 0.0), (RAW / "powerup_alcance_fogo.wav", -9.0)])
layer("powerup_bomba", [(RAW / "powerup_bomba_arp.wav", 0.0), (RAW / "powerup_bomba_thump.wav", -5.0)])
layer("bomba_plantar", [(RAW / "bomba_plantar_hit.wav", 0.0), (RAW / "bomba_plantar_lever.wav", -5.0, 0.01)])
layer("powerup_queimar", [(RAW / "powerup_queimar_puff.wav", -9.0), (RAW / "powerup_queimar_fogo.wav", 0.0)],
      fade_out=0.05)
layer("tijolo_quebrar", [(RAW / "tijolo_quebrar_glass.wav", 0.0), (RAW / "tijolo_quebrar_boom.wav", -8.0),
                         (RAW / "tijolo_quebrar_hit.wav", -4.0)])
layer("parede_sumir", [(RAW / "parede_sumir_glass.wav", 0.0), (RAW / "parede_sumir_boom.wav", -7.5),
                       (RAW / "parede_sumir_hit.wav", -5.0)])
layer("arena_fechar", [(RAW / "arena_fechar_impact.wav", 0.0), (RAW / "arena_fechar_portao.wav", -4.5, 0.02)],
      fade_out=0.08)
# v1.4.1: escudo estilhacando (vidro em duas camadas + baque) e expirando (sino + chirp)
layer("escudo_quebrar", [(RAW / "escudo_quebrar_glass_hi.wav", 0.0),
                         (RAW / "escudo_quebrar_glass_lo.wav", -2.0, 0.025),
                         (RAW / "escudo_quebrar_punch.wav", -7.5)], fade_out=0.06)
layer("escudo_expirar", [(RAW / "escudo_expirar_chime.wav", 0.0),
                         (RAW / "escudo_expirar_chirp.wav", -12.0, 0.02)], fade_out=0.07, peak_db=-4.0)

# jogo_vitoria: loop perfeito de 14 beats a 140 BPM = 6.0 s = 264600 amostras (sem fades)
layer_loop("jogo_vitoria", loop_seconds=14 * 60.0 / 140.0, peak_db=-1.0)

# saidas que ja saem prontas da skill
for n in ("powerup_velocidade", "bomba_explodir", "jogador_morrer",
          "rodada_vitoria", "tick", "som_ligar", "rodada_derrota",
          "jogo_derrota", "selecao_personagem", "alerta_troca"):
    keep(n)

# =============================================================================
# 4) EXPORTACAO (OGG + MP3)
# =============================================================================
ORDER = [
    "powerup_alcance", "powerup_bomba", "powerup_velocidade", "powerup_queimar",
    "bomba_plantar", "bomba_explodir", "tijolo_quebrar",
    "parede_sumir", "arena_fechar",
    "jogador_morrer",
    "tick", "rodada_vitoria", "rodada_derrota",
    "jogo_vitoria", "jogo_derrota",
    "som_ligar",
    "selecao_personagem", "escudo_quebrar", "escudo_expirar", "alerta_troca",
]
# (bombarena_campos_gramados.wav e a trilha propria de Campos Gramados, gerada a parte na secao 5)
assert sorted(ORDER) == sorted(p.stem for p in FINAL.glob("*.wav") if p.stem != "bombarena_campos_gramados"), "lista ORDER desatualizada"

OUT_OGG.mkdir(parents=True, exist_ok=True)
OUT_MP3.mkdir(parents=True, exist_ok=True)
print(f"{'arquivo':<22} {'dur':>6} {'ch':>2} {'pico dBFS':>10} {'rms dBFS':>9}")
for name in ORDER:
    wav = FINAL / (name + ".wav")
    run(["convert", str(wav), "-o", str(OUT_OGG / (name + ".ogg")), "--quality", "0.5", "--force"])
    run(["convert", str(wav), "-o", str(OUT_MP3 / (name + ".mp3")), "--quality", "0.6", "--force"])
    x, sr = sf.read(str(wav), always_2d=True)
    pk = 20 * np.log10(np.abs(x).max())
    rms = 10 * np.log10(np.mean(x ** 2))
    print(f"{name:<22} {len(x) / sr:5.2f}s {x.shape[1]:>2} {pk:>10.1f} {rms:>9.1f}")
    if WANT_PNG:
        png = TMP / (name + ".png")
        run(["plot", str(wav), "-o", str(png), "--width", "900", "--height", "360"])

print(f"\n[OK] {len(ORDER)} sons -> {OUT_OGG} e {OUT_MP3}")


# =============================================================================
# 5) MUSICA PROPRIA DE CAMPOS GRAMADOS (loop perfeito/gapless)
# =============================================================================
def gerar_musica_campos_gramados():
    """Renderiza fontes/campos_gramados.song e grava a trilha propria de Campos Gramados.

    O score e pastoral-arcade (108 BPM, Do maior, 4/4, 48 compassos por volta) e o
    arranjo repete a forma DUAS vezes (96 compassos = 213,33 s): a skill renderiza
    loop + uma volta inteira de sobra. layer_loop corta em exatamente uma volta
    (192 beats a 108 BPM = 106,6667 s = 4 704 000 amostras) e dobra a sobra de volta
    para o inicio, sample a sample, como se o loop ja estivesse rodando ha varias
    voltas: a cauda de reverb/delay/sustain do fim emenda no comeco sem fade, corte
    nem clique (mesma tecnica do jogo_vitoria). Saida: public/assets/audio/
    bombarena_campos_gramados.ogg (OGG Vorbis 44,1 kHz estereo, ~2 MB)."""
    loop_seconds = 192 * 60.0 / 108.0            # 106,6667 s = 4 704 000 amostras
    name = "bombarena_campos_gramados"
    render(name + "_raw", "campos_gramados.song")     # tmp_sfx/raw/bombarena_campos_gramados_raw.wav
    layer_loop(name, loop_seconds=loop_seconds, peak_db=-1.0)
    wav = FINAL / (name + ".wav")
    run(["convert", str(wav), "-o", str(OUT_OGG / (name + ".ogg")), "--quality", "0.5", "--force"])
    run(["convert", str(wav), "-o", str(OUT_MP3 / (name + ".mp3")), "--quality", "0.6", "--force"])
    x, sr = sf.read(str(wav), always_2d=True)
    pk = 20 * np.log10(np.abs(x).max())
    rms = 10 * np.log10(np.mean(x ** 2))
    print(f"\n[OK] {name}: loop de {len(x) / sr:.4f}s ({len(x)} amostras, {x.shape[1]} ch) "
          f"pico {pk:.1f} dBFS, rms {rms:.1f} dBFS -> {OUT_OGG / (name + '.ogg')}")
    if WANT_PNG:
        png = TMP / (name + ".png")
        marks = "intro=0-8.889,temaA=8.889-26.667,temaB=26.667-44.444,refrao=44.444-62.222,ponte=62.222-71.111,refrao2=71.111-88.889,volta=88.889-106.667"
        run(["plot", str(wav), "-o", str(png), "--width", "1600", "--height", "640", "--marks", marks])


gerar_musica_campos_gramados()
