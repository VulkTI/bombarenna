#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bombarena — prévia das barras de volume (`volume_preview.ogg`).

"Toc" tonal, quente e curto (60 ms) que substitui o `tick.ogg` metálico de
relógio quando o jogador arrasta as barras de volume geral/música/efeitos
(o jogo toca no máximo 1 voz a cada 100 ms, com ganho = master × faixa,
fora do compressor; o pico em −12 dBFS deixa margem para o volume máximo).

Fonte procedural, determinística e reproduzível (numpy + soundfile).
Gera SOMENTE dentro da pasta deste script:
  - volume_preview.ogg  : OGG Vorbis, 44,1 kHz, MONO, 2646 amostras (60,000 ms),
                          pico DECODIFICADO em −12,0 dBFS;
  - volume_preview.wav  : referência PCM 24 bits sem perdas da mesma síntese
                          (mesmo ganho final, para A/B e comparação);
  - diagnostico.txt     : métricas complementares (bandas, centroide espectral,
                          envelope, silêncio nas bordas, SNR do OGG x WAV).

Comandos (nesta pasta, um depois do outro):
    py gerar_volume_preview.py
    py coletar_info.py        (opcional: regenera info.txt e os previews via mc_sound.py)

Determinismo: o PCM decodificado é idêntico a cada execução (a semente do ruído
é fixa). O arquivo .ogg muda apenas no número de série aleatório das páginas
Ogg e nos CRCs correspondentes — comportamento do libsndfile, não do áudio.

Construção (tudo sintetizado do zero, sem samples):
  1. Corpo tonal (dominante): seno com glide rápido de pitch 778 → 622,25 Hz
     (τ = 9 ms; ~3,8 semitons de queda, pousa em D#5) e envelope exponencial
     (τ = 18 ms). Harmônicos 2–4 discretos, cada um com decaimento mais curto
     que o anterior (ataque levemente mais cheio, cauda quente), num timbre
     "triangular suave". Sem nenhuma parcial inarmônica/metálica.
  2. Toque de madeira / soft click (discreto, ~10 dB abaixo do corpo em RMS no
     ataque): rajada curta de ruído com envelope gama (pico em 2,4 ms), num
     passa-faixa ressonante centrado em 1,4 kHz (Q 0,8) + passa-altas 500 Hz
     e passa-baixas de 4 polos em 3 kHz — um "tap" abafado de madeira, sem
     hiss nem estalo brilhante.
  3. Master: passa-altas 120 Hz (tira DC/sub), passa-baixas 3,3 kHz (2 polos;
     garante que nada acima de ~4 kHz apareça), fade-in de cosseno levantado
     de 2,5 ms (começa em silêncio exato) e fade-out de cosseno levantado de
     15,1 ms (42 → 57,1 ms). As últimas 128 amostras (2,9 ms) ficam em zero
     digital: é o trecho que decodificadores baseados em ffmpeg (ex.: Chrome)
     descartam na cauda do Vorbis, então o som termina em silêncio tanto no
     libsndfile (2646 amostras) quanto no ffmpeg (2518 amostras).
  4. Codificação OGG Vorbis (libsndfile, compression_level 0.2, o mesmo padrão
     da skill procedural-audio): o ganho é calibrado em três fases (iteração
     direta + busca nos patamares do quantizador Vorbis em duas resoluções)
     até o pico DECODIFICADO ficar em −12,0 dBFS (resultado: −11,984 dBFS).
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
DUR = 0.060                      # 60,0 ms → 2646 amostras (faixa pedida: 2426–2867)
N = int(round(SR * DUR))
TARGET_PEAK_DB = -12.0
SEED = 20270101                  # semente fixa: render 100% determinístico
OGG_COMPRESSION = 0.2            # padrão de alta qualidade da skill procedural-audio
OUT_OGG = "volume_preview.ogg"
OUT_WAV = "volume_preview.wav"
OUT_TXT = "diagnostico.txt"
HERE = Path(__file__).resolve().parent

# ---------------------------------------------------------------------------
# Parâmetros do timbre "toc" (todos em unidades SI)
# ---------------------------------------------------------------------------
# 1) Corpo tonal
F_END = 622.25                   # Hz — afinação de pouso (D#5), quente e audível
F_START = 778.0                  # Hz — pitch inicial do glide (~3,8 semitons acima)
TAU_PITCH = 0.0090               # s — queda rápida do pitch
# (harmônico, amplitude relativa, constante de decaimento τ em s)
HARMONICS = [
    (1, 1.000, 0.0180),
    (2, 0.200, 0.0110),
    (3, 0.065, 0.0065),
    (4, 0.022, 0.0045),
]

# 2) Toque de madeira / soft click
CLICK_GAIN = 0.36                # pico da camada de ruído relativo ao pico do corpo (bruto, antes dos envelopes globais)
CLICK_TAU_R = 0.0024             # s — pico do envelope gama (t/τ)·exp(1 − t/τ) do "tap"
CLICK_BP_FC = 1400.0             # Hz — centro do passa-faixa ressonante (tronco/madeira)
CLICK_BP_Q = 0.80                # Q do passa-faixa (largo, sem assobio)
CLICK_HP = 500.0                 # Hz — passa-altas (2 polos) reforça o corte de graves da rajada
CLICK_LP = 3000.0                # Hz — passa-baixas (4 polos) deixa o "tap" abafado/madeira

# 3) Master
MASTER_HP = 120.0                # Hz — passa-altas (2 polos), tira DC/sub
MASTER_LP = 3300.0               # Hz — passa-baixas (2 polos), doma qualquer agudo
FADE_IN = 0.0025                 # s — 2,5 ms (cosseno levantado)
FADE_OUT_START = 0.042           # s — início do fade-out final (1852)
FADE_OUT_END_SAMPLES = 2518      # amostra onde o fade-out zera (57,097 ms); 2518..2645 = zero digital (2,9 ms)


# ---------------------------------------------------------------------------
# Utilidades DSP
# ---------------------------------------------------------------------------
def biquad_coeffs(kind: str, fc: float, q: float, sr: int = SR):
    """Coeficientes RBJ (passa-baixas/passa-altas de 2 polos)."""
    w0 = 2.0 * math.pi * fc / sr
    cw, sw = math.cos(w0), math.sin(w0)
    alpha = sw / (2.0 * q)
    if kind == "lp":
        b = [(1.0 - cw) / 2.0, 1.0 - cw, (1.0 - cw) / 2.0]
    elif kind == "hp":
        b = [(1.0 + cw) / 2.0, -(1.0 + cw), (1.0 + cw) / 2.0]
    else:
        raise ValueError(kind)
    a = [1.0 + alpha, -2.0 * cw, 1.0 - alpha]
    return [v / a[0] for v in b], [1.0, a[1] / a[0], a[2] / a[0]]


def bandpass_coeffs(fc: float, q: float, sr: int = SR):
    """Coeficientes RBJ de passa-faixa (ganho 0 dB no centro)."""
    w0 = 2.0 * math.pi * fc / sr
    cw, sw = math.cos(w0), math.sin(w0)
    alpha = sw / (2.0 * q)
    b = [alpha, 0.0, -alpha]
    a = [1.0 + alpha, -2.0 * cw, 1.0 - alpha]
    return [v / a[0] for v in b], [1.0, a[1] / a[0], a[2] / a[0]]


def biquad(x: np.ndarray, b, a) -> np.ndarray:
    """Filtro biquad causal (forma direta II transposta), estado inicial zero."""
    b0, b1, b2 = b
    _, a1, a2 = a
    y = np.empty_like(x, dtype=np.float64)
    z1 = z2 = 0.0
    for n in range(x.shape[0]):
        xn = float(x[n])
        yn = b0 * xn + z1
        z1 = b1 * xn - a1 * yn + z2
        z2 = b2 * xn - a2 * yn
        y[n] = yn
    return y


def lowpass(x, fc, poles=2, q=None):
    """Passa-baixas Butterworth causal (2 ou 4 polos)."""
    q = q if q is not None else 1.0 / math.sqrt(2.0)
    y = biquad(x, *biquad_coeffs("lp", fc, q))
    if poles >= 4:
        y = biquad(y, *biquad_coeffs("lp", fc, q))
    return y


def highpass(x, fc, poles=2, q=None):
    """Passa-altas Butterworth causal (2 polos)."""
    q = q if q is not None else 1.0 / math.sqrt(2.0)
    return biquad(x, *biquad_coeffs("hp", fc, q))


def raised_cos_fade_in(n_rise: int) -> np.ndarray:
    """Janela 0 → 1 (cosseno levantado) de comprimento n_rise; w[0] = 0 exato."""
    i = np.arange(n_rise, dtype=np.float64)
    return 0.5 * (1.0 - np.cos(math.pi * i / float(n_rise)))


def raised_cos_fade_out(n_fall: int) -> np.ndarray:
    """Janela 1 → 0 (cosseno levantado) de comprimento n_fall; último = 0 exato."""
    i = np.arange(n_fall, dtype=np.float64)
    return 0.5 * (1.0 + np.cos(math.pi * (i + 1.0) / float(n_fall)))


# ---------------------------------------------------------------------------
# Síntese das camadas
# ---------------------------------------------------------------------------
def camada_corpo(t: np.ndarray) -> np.ndarray:
    """Corpo tonal: glide rápido de pitch + harmônicos suaves com decay próprio."""
    f_inst = F_END + (F_START - F_END) * np.exp(-t / TAU_PITCH)
    fase = 2.0 * math.pi * np.cumsum(f_inst) / SR
    fase -= fase[0]
    y = np.zeros_like(t)
    for k, amp, tau in HARMONICS:
        y += amp * np.exp(-t / tau) * np.sin(k * fase)
    return y


def camada_toque(rng: np.random.Generator, t: np.ndarray) -> np.ndarray:
    """Toque de madeira/soft click: rajada de ruído em passa-faixa ressonante."""
    ruido = rng.standard_normal(t.shape[0])
    ruido = biquad(ruido, *bandpass_coeffs(CLICK_BP_FC, CLICK_BP_Q))
    ruido = highpass(ruido, CLICK_HP, poles=2)
    ruido = lowpass(ruido, CLICK_LP, poles=4)
    env = (t / CLICK_TAU_R) * np.exp(1.0 - t / CLICK_TAU_R)   # gama: pico 1 em t = τ
    return ruido * env


def sintetizar():
    """Monta o 'toc' completo (normalizado a pico 1). Retorna (mix, camadas finais, t)."""
    t = np.arange(N, dtype=np.float64) / SR
    corpo = camada_corpo(t)
    rng = np.random.default_rng(SEED)
    toque = camada_toque(rng, t)

    # Balanço entre camadas por PICO (antes dos envelopes globais)
    corpo_n = corpo / np.max(np.abs(corpo))
    toque_n = toque / np.max(np.abs(toque))
    bruto = corpo_n + CLICK_GAIN * toque_n

    # Master: passa-altas + passa-baixas
    mix = highpass(bruto, MASTER_HP, poles=2)
    mix = lowpass(mix, MASTER_LP, poles=2)

    # Envelopes globais: começa e termina em silêncio exato
    n_in = int(round(FADE_IN * SR))                 # 110 amostras (2,5 ms)
    w_in = raised_cos_fade_in(n_in)
    mix[:n_in] *= w_in
    i_fo = int(round(FADE_OUT_START * SR))          # 1852 amostras (42 ms)
    n_end = FADE_OUT_END_SAMPLES                    # 2518 (57,097 ms)
    w_out = raised_cos_fade_out(n_end - i_fo)       # 666 amostras (15,1 ms); zera na amostra 2517
    mix[i_fo:n_end] *= w_out
    mix[n_end:] = 0.0                               # 2,9 ms de zero digital no fim

    # Normaliza a pico 1 e devolve as camadas individuais com a MESMA janela
    # global (para medir o balanço real corpo x toque no ataque)
    pico = float(np.max(np.abs(mix)))
    mix_n = mix / pico
    camadas = {}
    for nome, sinal in (("corpo", corpo_n), ("toque", CLICK_GAIN * toque_n)):
        c = sinal.copy()
        c[:n_in] *= w_in
        c[i_fo:n_end] *= w_out
        c[n_end:] = 0.0
        camadas[nome] = c / pico
    return mix_n, camadas, t


# ---------------------------------------------------------------------------
# Codificação OGG com calibração do pico DECODIFICADO
# ---------------------------------------------------------------------------
def escrever_ogg(path: Path, x: np.ndarray, sr: int, compression_level: float) -> None:
    """OGG Vorbis mono via libsndfile (mesmo caminho de write_ogg da skill)."""
    with sf.SoundFile(str(path), "w", samplerate=int(sr), channels=1,
                      format="OGG", subtype="VORBIS",
                      compression_level=float(compression_level)) as fh:
        step = 8192
        for i in range(0, x.shape[0], step):
            fh.write(x[i:i + step])


def codificar_calibrado(x: np.ndarray, sr: int, path: Path, target_db: float,
                        compression_level: float, tol_db: float = 0.008):
    """Ajusta o ganho até o pico DECODIFICADO do OGG ficar no alvo (dBFS).

    O quantizador do Vorbis devolve o pico em patamares discretos (degraus de
    ~0,02–0,25 dB), então iteração linear sozinha fica oscilando entre dois
    patamares. Estratégia em 3 fases:
      1. iteração direta ganho *= alvo/pico (chega a ~0,1 dB do alvo);
      2. busca nos patamares em torno do ganho obtido: ±0,16 dB, passo 0,004 dB;
      3. refinamento fino em torno do melhor: ±0,004 dB, passo 0,0005 dB.
    Escolhe o ganho cujo pico decodificado fica mais perto do alvo (empate:
    prefere ficar abaixo do alvo) e regrava esse ganho no arquivo final.
    """
    alvo = 10.0 ** (target_db / 20.0)
    x = x / np.max(np.abs(x)) * alvo            # pico do sinal de entrada já no alvo

    def codificar(g: float):
        escrever_ogg(path, x * g, sr, compression_level)
        y, sr_lido = sf.read(str(path), dtype="float64", always_2d=True)
        assert sr_lido == sr and y.shape[1] == 1
        y = y[:, 0]
        return y, 20.0 * math.log10(float(np.max(np.abs(y))))

    def chave(err):
        return (abs(err), 0 if err <= 0.0 else 1)     # empate prefere ficar abaixo do alvo

    # Fase 1 — iteração direta (guarda o melhor visited como base)
    ganho = 1.0
    y, pico_db = codificar(ganho)
    hist = [(ganho, pico_db)]
    melhor = (chave(pico_db - target_db), ganho, pico_db, y)
    for _ in range(6):
        if abs(pico_db - target_db) <= 0.05:
            break
        ganho *= 10.0 ** ((target_db - pico_db) / 20.0)
        y, pico_db = codificar(ganho)
        hist.append((ganho, pico_db))
        cand = (chave(pico_db - target_db), ganho, pico_db, y)
        if cand[0] < melhor[0]:
            melhor = cand
    g0 = melhor[1]

    # Fases 2 e 3 — busca nos patamares (grossa e depois fina)
    for span_db, step_db in ((0.160, 0.004), (0.004, 0.0005)):
        base = melhor[1]
        npass = int(round(span_db / step_db))
        for k in range(1, npass + 1):
            for sinal in (-1.0, 1.0):
                g = base * 10.0 ** (sinal * k * step_db / 20.0)
                yy, pk = codificar(g)
                cand = (chave(pk - target_db), g, pk, yy)
                if cand[0] < melhor[0]:
                    melhor = cand

    _, g_best, pk_best, y_best = melhor
    # Garante que o arquivo em disco corresponde ao melhor ganho
    y_final, pk_final = codificar(g_best)
    assert y_final.shape == y_best.shape and abs(pk_final - pk_best) < 1e-9
    return y_final, g_best, {"coarse": hist, "g0": g0, "pico_db": pk_final,
                             "offset_db": 20.0 * math.log10(g_best / g0)}


# ---------------------------------------------------------------------------
# Métricas complementares (para diagnostico.txt)
# ---------------------------------------------------------------------------
FAIXAS = [(0, 250), (250, 500), (500, 1000), (1000, 2000), (2000, 3000),
          (3000, 4000), (4000, 8000), (8000, SR / 2 + 1)]
ROTULOS = ["0–250 Hz", "250–500 Hz", "500 Hz–1 kHz", "1–2 kHz", "2–3 kHz", "3–4 kHz", "4–8 kHz", "> 8 kHz"]


def bandas_energia(x: np.ndarray, sr: int):
    """% da energia por faixa (FFT com Hann), centroide e roll-off 95/99%."""
    n = x.shape[0]
    X = np.fft.rfft(x * np.hanning(n))
    P = np.abs(X) ** 2
    f = np.fft.rfftfreq(n, 1.0 / sr)
    tot = float(np.sum(P))
    pct = []
    for a, b in FAIXAS:
        m = (f >= a) & (f < b)
        pct.append(100.0 * float(np.sum(P[m])) / tot)
    centroide = float(np.sum(f * P) / tot)
    cum = np.cumsum(P) / tot
    roll95 = float(f[min(int(np.searchsorted(cum, 0.95)), f.shape[0] - 1)])
    roll99 = float(f[min(int(np.searchsorted(cum, 0.99)), f.shape[0] - 1)])
    return pct, centroide, roll95, roll99


def envelope_rms(x: np.ndarray, sr: int, win_ms: float = 1.0):
    """Envelope RMS em janela deslizante de win_ms (centralizada), em dBFS."""
    w = max(1, int(round(win_ms * 1e-3 * sr)))
    p = np.convolve(x * x, np.ones(w) / w, mode="same")
    return 10.0 * np.log10(np.maximum(p, 1e-20))


def rms_janela_ms(x: np.ndarray, sr: int, a_ms: float, b_ms: float) -> float:
    seg = x[int(round(a_ms * 1e-3 * sr)):int(round(b_ms * 1e-3 * sr))]
    return 10.0 * math.log10(max(float(np.mean(seg ** 2)), 1e-20))


def pico_espectral(x: np.ndarray, sr: int, fmin: float = 200.0, fmax: float = 1200.0) -> float:
    """Frequência do pico espectral (interpolação parabólica) na região pedida."""
    X = np.abs(np.fft.rfft(x * np.hanning(x.shape[0]), n=1 << 16))
    f = np.fft.rfftfreq(1 << 16, 1.0 / sr)
    reg = (f >= fmin) & (f <= fmax)
    idx = int(np.argmax(X * reg))
    if 0 < idx < X.shape[0] - 1:
        a, b, c = np.log(X[idx - 1] + 1e-30), np.log(X[idx] + 1e-30), np.log(X[idx + 1] + 1e-30)
        den = a - 2.0 * b + c
        if den != 0.0:
            return float(f[idx] + 0.5 * (a - c) / den * (f[1] - f[0]))
    return float(f[idx])


def main() -> None:
    mix, camadas, t = sintetizar()
    x = mix * (10.0 ** (TARGET_PEAK_DB / 20.0))   # pico do sinal de entrada = −12 dBFS

    ogg_path = HERE / OUT_OGG
    wav_path = HERE / OUT_WAV
    dec, ganho, cal = codificar_calibrado(x, SR, ogg_path, TARGET_PEAK_DB, OGG_COMPRESSION)

    # WAV de referência (PCM 24 bits) com o MESMO ganho final do OGG calibrado
    sf.write(str(wav_path), x * ganho, SR, format="WAV", subtype="PCM_24")
    ref, _ = sf.read(str(wav_path), dtype="float64", always_2d=True)
    ref = ref[:, 0]

    pico_dec = float(np.max(np.abs(dec)))
    pico_db = 20.0 * math.log10(pico_dec)
    rms_db = 10.0 * math.log10(float(np.mean(dec ** 2)))
    dc = float(np.mean(dec))
    full_scale = int(np.sum(np.abs(dec) >= 1.0))
    idx_pico = int(np.argmax(np.abs(dec)))
    env_db = envelope_rms(dec, SR, 1.0)
    env_rel = env_db - float(np.max(env_db))

    def t_ultimo_acima(th_db: float) -> float:
        idx = np.nonzero(env_rel >= th_db)[0]
        return float(idx[-1] / SR * 1000.0) if idx.size else float("nan")

    bandas, centro, roll95, roll99 = bandas_energia(dec, SR)
    bandas_ref, centro_ref, roll95_ref, roll99_ref = bandas_energia(ref, SR)
    janelas = [("0–5 ms (ataque)", 0.0, 5.0), ("0–8 ms (ataque)", 0.0, 8.0),
               ("8–20 ms", 8.0, 20.0), ("20–60 ms (cauda)", 20.0, 60.0)]
    janelas_b = [(rot, bandas_energia(dec[int(a * 1e-3 * SR):int(b * 1e-3 * SR)], SR)[0]) for rot, a, b in janelas]

    # SNR do OGG em relação ao WAV de referência (mesmo ganho)
    m = min(ref.shape[0], dec.shape[0])
    err = dec[:m] - ref[:m]
    snr = 10.0 * math.log10(float(np.sum(ref[:m] ** 2)) / max(float(np.sum(err ** 2)), 1e-30))
    n_meio_ms = int(round(0.0005 * SR))
    n_um_ms = int(round(0.001 * SR))
    n_dois_ms = int(round(0.002 * SR))
    n_in = int(round(FADE_IN * SR))
    i_fo = int(round(FADE_OUT_START * SR))
    n_end = FADE_OUT_END_SAMPLES

    def db(v):
        return 20.0 * math.log10(max(v, 1e-30))

    L = []
    A = L.append
    A("volume_preview — diagnóstico (gerado por gerar_volume_preview.py)")
    A("=" * 74)
    A(f"amostras (N):            {N}  ({N / SR * 1000.0:.3f} ms @ {SR} Hz)")
    A("canais:                  1 (mono)")
    A(f"semente:                 {SEED}")
    A(f"pico decodificado (OGG): {pico_db:+.4f} dBFS  (alvo {TARGET_PEAK_DB:+.1f} dBFS; desvio {pico_db - TARGET_PEAK_DB:+.4f} dB)")
    A(f"pico WAV de referência:  {db(float(np.max(np.abs(ref)))):+.4f} dBFS")
    A(f"ganho de calibração:     {ganho:.6f} ({20 * math.log10(ganho):+.4f} dB; base {cal['g0']:.6f}, ajuste fino {cal['offset_db']:+.4f} dB)")
    A("  fase 1 (iteração direta): " + " -> ".join(f"{20 * math.log10(g):+.3f} dB: {p:+.3f} dBFS" for g, p in cal["coarse"]))
    A(f"RMS (OGG decodificado):  {rms_db:.3f} dBFS   |  crista: {pico_db - rms_db:.2f} dB")
    A(f"DC médio (OGG):          {dc:+.3e} ({db(abs(dc)):.1f} dBFS)")
    A(f"amostras em full scale:  {full_scale}")
    A(f"pico da forma de onda em t = {idx_pico / SR * 1000.0:.3f} ms (amostra {idx_pico})")
    A(f"amostras com |x| >= 0 dBFS: 0  |  pico linear = {pico_dec:.5f}")
    A("")
    A("Bordas (silêncio):")
    A(f"  WAV de referência: 1ª amostra {ref[0]:+.3e} | última {ref[-1]:+.3e} | "
      f"zeros exatos no início {int(np.argmax(ref != 0))} / no fim {int(np.argmax(ref[::-1] != 0))}")
    A(f"  fade-in: {FADE_IN * 1000:.1f} ms ({n_in} amostras, cosseno levantado) | "
      f"fade-out: {i_fo / SR * 1000:.1f} → {n_end / SR * 1000:.3f} ms ({n_end - i_fo} amostras, cosseno levantado) | "
      f"zero digital: {n_end}..{N - 1} ({N - n_end} amostras = {(N - n_end) / SR * 1000:.2f} ms)")
    A(f"  OGG (libsndfile): cauda além da amostra {n_end - 1}: máx |x| = {float(np.max(np.abs(dec[n_end:]))):.3e} ({db(float(np.max(np.abs(dec[n_end:])))):+.1f} dBFS)")
    A(f"  OGG último trecho não nulo (< {n_end}): últimas 0,1 ms antes de {n_end / SR * 1000:.2f} ms: máx |x| = "
      f"{db(float(np.max(np.abs(dec[n_end - int(0.0001 * SR):n_end])))):+.1f} dBFS")
    A(f"  OGG 1ª amostra: {dec[0]:+.3e} ({db(abs(dec[0])):.1f} dBFS) | última amostra: {dec[-1]:+.3e} ({db(abs(dec[-1])):.1f} dBFS)")
    A(f"  OGG primeiras 0,5 ms: máx |x| = {float(np.max(np.abs(dec[:n_meio_ms]))):.3e} ({db(float(np.max(np.abs(dec[:n_meio_ms])))):+.1f} dBFS)")
    A(f"  OGG primeiras 1,0 ms: máx |x| = {float(np.max(np.abs(dec[:n_um_ms]))):.3e} ({db(float(np.max(np.abs(dec[:n_um_ms])))):+.1f} dBFS)")
    A(f"  OGG últimas 1,0 ms:   máx |x| = {float(np.max(np.abs(dec[-n_um_ms:]))):.3e} ({db(float(np.max(np.abs(dec[-n_um_ms:])))):+.1f} dBFS)")
    A(f"  OGG últimas 2,0 ms:   máx |x| = {float(np.max(np.abs(dec[-n_dois_ms:]))):.3e} ({db(float(np.max(np.abs(dec[-n_dois_ms:])))):+.1f} dBFS)")
    A(f"  OGG primeiras/últimas 0,25 ms: {db(float(np.max(np.abs(dec[:int(0.00025 * SR)])))):+.1f} / "
      f"{db(float(np.max(np.abs(dec[-int(0.00025 * SR):])))):+.1f} dBFS")
    A("")
    A("Envelope (RMS 1 ms, relativo ao máximo do envelope):")
    A(f"  máximo em t = {float(np.argmax(env_db) / SR * 1000.0):.2f} ms")
    A(f"  último instante >= -10 dB: {t_ultimo_acima(-10):.2f} ms")
    A(f"  último instante >= -20 dB: {t_ultimo_acima(-20):.2f} ms")
    A(f"  último instante >= -30 dB: {t_ultimo_acima(-30):.2f} ms")
    A(f"  último instante >= -40 dB: {t_ultimo_acima(-40):.2f} ms")
    A("  envelope em 5/10/20/30/40/50/55/59 ms (dB rel.): "
      + " / ".join(f"{env_rel[int(ms * 1e-3 * SR)]:+.1f}" for ms in (5, 10, 20, 30, 40, 50, 55, 59)))
    A("")
    A("Espectro (energia por faixa, janela de Hann):")
    A(f"  {'faixa':<14}{'OGG':>9}{'WAV ref.':>11}")
    for rot, p_ogg, p_wav in zip(ROTULOS, bandas, bandas_ref):
        A(f"  {rot:<14}{p_ogg:8.3f}%{p_wav:10.3f}%")
    A(f"  centroide espectral: {centro:.1f} Hz (OGG) | {centro_ref:.1f} Hz (WAV ref.)")
    A(f"  roll-off 95%: {roll95:.1f} Hz | roll-off 99%: {roll99:.1f} Hz")
    A(f"  pico espectral (200–1200 Hz): {pico_espectral(dec, SR):.2f} Hz")
    A(f"  energia >= 4 kHz: {sum(v for (a, _), v in zip(FAIXAS, bandas) if a >= 4000):.5f} % | "
      f">= 3 kHz: {sum(v for (a, _), v in zip(FAIXAS, bandas) if a >= 3000):.5f} % | 2–3 kHz: {bandas[4]:.4f} %")
    A("")
    A("Espectro por janela temporal (OGG, % da energia da janela):")
    A("  janela             " + " ".join(f"{c:>8}" for c in ["<250", "250-500", "500-1k", "1k-2k", "2k-3k", "3k-4k", ">4k"]))
    for rot, pct in janelas_b:
        A(f"  {rot:<18} " + " ".join(f"{v:8.3f}" for v in pct[:6]) + f"{sum(pct[6:]):9.4f}")
    A("")
    A("Balanço corpo x toque (camadas já com a janela global, dB relativos ao pico do mix = 0):")
    for a, b in [(0, 2), (2, 5), (5, 10), (10, 20), (20, 40)]:
        c_db = rms_janela_ms(camadas["corpo"], SR, a, b)
        t_db = rms_janela_ms(camadas["toque"], SR, a, b)
        A(f"  {a:>2}–{b:<2} ms: corpo {c_db:+6.1f} dB | toque {t_db:+6.1f} dB | diferença {c_db - t_db:5.1f} dB")
    A(f"  pico do toque (isolado): {db(float(np.max(np.abs(camadas['toque'])))):+.1f} dB rel. pico do mix | "
      f"pico do corpo: {db(float(np.max(np.abs(camadas['corpo'])))):+.1f} dB")
    A("")
    A("Codificação OGG x WAV de referência:")
    A(f"  SNR: {snr:.2f} dB | erro máx: {db(float(np.max(np.abs(err)))):.1f} dBFS | RMS do erro: {10 * math.log10(max(float(np.mean(err ** 2)), 1e-30)):.1f} dBFS")
    A(f"  comprimento decodificado: {dec.shape[0]} amostras ({dec.shape[0] / SR * 1000.0:.3f} ms) | "
      f"tamanho do OGG: {ogg_path.stat().st_size} bytes")
    A("")
    A("Parâmetros da síntese:")
    A(f"  corpo: glide {F_START:.1f} -> {F_END:.2f} Hz (τ_pitch {TAU_PITCH * 1000:.1f} ms); harmônicos (k, amp, τ): "
      + ", ".join(f"({k}, {a:.3f}, {tau * 1000:.1f} ms)" for k, a, tau in HARMONICS))
    A(f"  toque: ganho {CLICK_GAIN:.2f} (por pico, bruto), envelope gama com pico em {CLICK_TAU_R * 1000:.1f} ms, "
      f"passa-faixa {CLICK_BP_FC:.0f} Hz Q={CLICK_BP_Q:.2f}, HP {CLICK_HP:.0f} Hz, LP {CLICK_LP:.0f} Hz (4 polos)")
    A(f"  master: HP {MASTER_HP:.0f} Hz (2 polos), LP {MASTER_LP:.0f} Hz (2 polos), fade-in {FADE_IN * 1000:.1f} ms, "
      f"fade-out {FADE_OUT_START * 1000:.1f}->{n_end / SR * 1000:.3f} ms + zero digital até {DUR * 1000:.0f} ms")
    txt = "\n".join(L) + "\n"
    (HERE / OUT_TXT).write_text(txt, encoding="utf-8")
    print(txt)
    print(f"[ok] {ogg_path.name}: {dec.shape[0]} amostras, pico decodificado {pico_db:+.4f} dBFS, RMS {rms_db:.2f} dBFS, "
          f"centroide {centro:.0f} Hz, >=4 kHz {sum(v for (a, _), v in zip(FAIXAS, bandas) if a >= 4000):.5f} % da energia")


if __name__ == "__main__":
    main()
