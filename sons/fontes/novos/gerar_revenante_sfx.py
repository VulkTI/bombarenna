#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Gera os 4 SFX do mundo do Revenante (BombArena).

Saidas em public/assets/audio/ (OGG Vorbis 44,1 kHz, MONO, pico -1,0 dBFS):
    revenante_disparo.ogg      0,46 s  tiro da arma de plasma compacta
    revenante_impacto.ogg      0,40 s  acerto do projetil ciano
    revenante_desintegrar.ogg  0,82 s  desintegracao do alvo (contorno ciano + fade-out)
    revenante_carregar.ogg     1,37 s  recarga/inicio do cooldown (sem bipe de "pronto")

Familia sonora: energia ciano do Revenante = corpo tonal de plasma (descidas
rapidas e harmonicos que fecham), thump/baque com saturacao leve, estalos
secos, crepitar de faiscas filtrado no agudo e anel cristalino em D menor
(D6/G6/A6/D7...). Os quatro sons sao sintetizados do zero (numpy + soundfile,
sem samples), deterministicos (sementes fixas) e com o pico calibrado no OGG
DECODIFICADO.

Uso (a partir de bomberman/):
    py sons/fontes/novos/gerar_revenante_sfx.py
    py sons/fontes/novos/gerar_revenante_sfx.py --only revenante_disparo
    py sons/fontes/novos/gerar_revenante_sfx.py --previews docs/revenante/som
    py sons/fontes/novos/gerar_revenante_sfx.py --verbose

Requer Python 3 com numpy, soundfile e Pillow (Pillow so para --previews).
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np

from revenante_audio_util import (
    SR, add_at, band_noise, env_ad, fall, fft_filter, harmonic_stack, norm_peak,
    phase_of, plot_preview, ramp, smoothstep, telegraph, to_db,
    write_ogg_calibrated,
)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUT_DIR = ROOT / "public" / "assets" / "audio"
PEAK_DB = -1.0
OGG_COMPRESSION = 0.2


# ---------------------------------------------------------------------------
# blocos auxiliares (so deste script)
# ---------------------------------------------------------------------------
def mix_layers(n, layers):
    """Soma camadas (nome, sinal, peso): cada camada e normalizada pelo proprio
    pico e o peso e o ganho de pico dela na soma (o balanco de energia e
    conferido no diagnostico --verbose; o glue arredonda os picos depois)."""
    y = np.zeros(n, dtype=np.float64)
    for _, sig, w in layers:
        sig = np.asarray(sig, dtype=np.float64)
        pk = float(np.max(np.abs(sig)))
        if pk <= 0.0:
            continue
        assert len(sig) <= n, "camada maior que a duracao total"
        y[:len(sig)] += w * sig / pk
    return y


def glue(y, drive=1.1):
    """Saturacao tanh suave: arredonda picos e cola as camadas sem clipar."""
    return np.tanh(drive * norm_peak(y)) / np.tanh(drive)


def crackle_bank(rng, count, lo, hi, kernel_ms=(0.4, 2.0)):
    """Banco de estalinhos: ruido filtrado em banda com queda ~0,5-1 ms."""
    bank = []
    for _ in range(count):
        kl = max(8, int(rng.uniform(*kernel_ms) * 0.001 * SR))
        kt = np.arange(kl) / SR
        tau = rng.uniform(0.0004, 0.0011)
        k = rng.standard_normal(kl) * np.exp(-kt / tau)
        k = fft_filter(k, lowpass=hi, highpass=lo, order=2)
        bank.append(norm_peak(k))
    return bank


def scatter_crackles(n, rng, bank, rate_fn, amp_fn, dur):
    """Crepitar de Poisson: estalinhos com taxa e volume variando no tempo."""
    out = np.zeros(n)
    t = 0.0
    for _ in range(40000):
        rate = rate_fn(t)
        if rate <= 0.0:
            break
        t += rng.exponential(1.0 / rate)
        if t >= dur:
            break
        a = amp_fn(t) * rng.uniform(0.25, 1.0)
        if a <= 1e-4:
            continue
        k = bank[int(rng.integers(0, len(bank)))]
        i0 = int(t * SR)
        i1 = min(n, i0 + len(k))
        if i1 > i0:
            out[i0:i1] += a * k[:i1 - i0]
    return out


def grain_bank(rng, count, fc_lo, fc_hi, ms=(5.0, 17.0)):
    """Banco de graos de ruido em banda estreita (chiado granular de particulas)."""
    bank = []
    for _ in range(count):
        gl = max(16, int(rng.uniform(*ms) * 0.001 * SR))
        gt = np.arange(gl) / SR
        fc = math.exp(rng.uniform(math.log(fc_lo), math.log(fc_hi)))
        g = rng.standard_normal(gl)
        g = fft_filter(g, lowpass=fc * 1.38, highpass=fc / 1.38, order=2, pad=512)
        tau = gl / SR / rng.uniform(2.2, 3.6)
        env = np.clip(gt / 0.0007, 0.0, 1.0) * np.exp(-gt / tau)
        bank.append(norm_peak(g * env))
    return bank


def scatter_grains(n, rng, bank, density_fn, amp_fn, dur, rate_max, t0=0.0):
    """Distribui graos com densidade variavel (thinning deterministico)."""
    out = np.zeros(n)
    dt = 1.0 / rate_max
    k = 0
    while True:
        tc = t0 + (k + rng.uniform(0.0, 1.0)) * dt
        k += 1
        if tc >= dur:
            break
        d = float(density_fn(tc))
        if rng.uniform() >= d:
            continue
        g = bank[int(rng.integers(0, len(bank)))]
        a = float(amp_fn(tc)) * rng.uniform(0.35, 1.0)
        i0 = int(tc * SR)
        m = min(len(g), n - i0)
        if m > 0:
            out[i0:i0 + m] += a * g[:m]
    return out


def lock_clack(rng, partials, noise_band, noise_tau, knock=None, dur=0.115, noise_att=0.00035):
    """Estalo mecanico de trava/rele: ruido curto + parciais amortecidos + baque."""
    n = int(round(dur * SR))
    tt = np.arange(n) / SR
    y = np.zeros(n)
    y += 1.65 * band_noise(rng, n, noise_band[0], noise_band[1], order=2) * env_ad(n, noise_att, noise_tau)
    for fq, amp, tau in partials:
        y += 1.55 * amp * np.sin(2.0 * np.pi * fq * tt + 0.25 + 0.31 * fq / 100.0) * env_ad(n, 0.0003, tau)
    if knock is not None:
        fk, f1, tauk = knock
        f = f1 + (fk - f1) * np.exp(-tt / 0.012)
        y += 0.45 * np.sin(phase_of(f)) * env_ad(n, 0.0012, tauk)
    # fade curto no fim do buffer para nao cortar a cauda do knock
    y *= np.cos(0.5 * np.pi * np.clip((tt - (dur - 0.030)) / 0.030, 0.0, 1.0)) ** 2
    return y


# ---------------------------------------------------------------------------
# 1) DISPARO — estalo seco + plasma 900->~115 Hz + thump + sizzle/faiscas
# ---------------------------------------------------------------------------
def build_disparo():
    dur = 0.46
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0x5E7A01)
    layers = []

    # (1) Estalo seco: ruido agudo quase instantaneo + corpo medio/grave +
    #     micro-ressonancias do emissor (o "tk" metalico da arma compacta).
    nb = int(0.10 * SR)
    tb = np.arange(nb) / SR
    click = np.zeros(nb)
    click += 1.00 * band_noise(rng, nb, 1700.0, 11000.0, order=2) * env_ad(nb, 0.00025, 0.0036)
    click += 0.85 * band_noise(rng, nb, 500.0, 3600.0, order=2) * env_ad(nb, 0.00035, 0.0100)
    click += 0.50 * band_noise(rng, nb, 240.0, 950.0, order=2) * env_ad(nb, 0.0006, 0.0200)
    for fq, amp, tau in ((2740.0, 0.20, 0.0060), (4180.0, 0.16, 0.0042)):
        click += amp * np.sin(2.0 * np.pi * fq * tb + 0.4) * env_ad(nb, 0.0002, tau)
    layers.append(("estalo", click, 2.00))

    # (2) Corpo de plasma: varredura tonal 900 -> ~95 Hz; harmonicos ricos
    #     que fecham enquanto o tom cai, FM de plasma no ataque e parcial ionica.
    f = 115.0 + 785.0 * np.exp(-t / 0.075)
    f *= 1.0 + 0.014 * np.exp(-t / 0.09) * np.sin(2.0 * np.pi * 31.0 * t + 0.7)
    ph = phase_of(f)
    plasma = np.zeros(n)
    for k in range(1, 16):
        ak = (1.0 / k ** 0.35) * np.exp(-(k - 1) * t / 0.45)
        plasma += ak * np.sin(k * ph + 0.13 * k * k)
    fm_idx = 1.05 * np.exp(-t / 0.040) + 0.08
    plasma += 0.55 * np.sin(ph + fm_idx * np.sin(2.0 * ph + 0.4)) * np.exp(-t / 0.10)
    plasma += 0.30 * np.sin(3.01 * ph + 0.9) * np.exp(-t / 0.055)
    plasma *= 1.0 + 0.09 * np.sin(2.0 * np.pi * 47.0 * t) * np.exp(-t / 0.09)
    e_pl = ramp(t, 0.0015) * (0.88 * np.exp(-t / 0.065) + 0.12 * np.exp(-t / 0.12))
    plasma *= e_pl
    layers.append(("plasma", plasma, 1.05))

    # (3) Thump sub grave: seno 146 -> 46 Hz com saturacao leve (punch curto).
    nth = int(0.36 * SR)
    tth = np.arange(nth) / SR
    fth = 46.0 + 100.0 * np.exp(-tth / 0.030)
    th = np.sin(phase_of(fth))
    e_th = (1.0 - np.exp(-tth / 0.0014)) * (0.88 * np.exp(-tth / 0.038) + 0.12 * np.exp(-tth / 0.085))
    th = np.tanh(1.8 * th * e_th) / np.tanh(1.8)
    layers.append(("thump", th, 0.15))

    # (4) Cauda curta de sibilado picotado (fizz) + faiscas de Poisson.
    ns = int(0.42 * SR)
    ts = np.arange(ns) / SR
    siz = band_noise(rng, ns, 2800.0, 11500.0, order=2, tilt=0.35)
    gate = telegraph(ns, rng, 140.0, 1.6)
    e_s = ramp(ts, 0.0035) * (0.86 * np.exp(-ts / 0.038) + 0.14 * np.exp(-ts / 0.085))
    e_s *= 0.30 + 0.70 * gate ** 1.1
    sizzle = norm_peak(siz * e_s)
    layers.append(("fizz", sizzle, 0.64))
    bank = crackle_bank(rng, 18, 2800.0, 10500.0, (0.4, 1.8))
    sp = scatter_crackles(ns, rng, bank,
                          lambda tt: 170.0 * max(0.06, 1.0 - tt / 0.34) ** 1.4,
                          lambda tt: math.exp(-tt / 0.085), 0.34)
    layers.append(("faiscas", sp, 0.65))

    # (5) Anel ionico do emissor (chirp curto 1950 -> 900 Hz com cauda morna).
    nt = int(0.09 * SR)
    tt_ = np.arange(nt) / SR
    ft = 900.0 + 1050.0 * np.exp(-tt_ / 0.014)
    pt = phase_of(ft)
    tick = (np.sin(pt) + 0.30 * np.sin(2.0 * pt + 0.3)) * env_ad(nt, 0.0008, 0.022)
    layers.append(("ion", tick, 0.58))

    y = glue(mix_layers(n, layers), 2.20)
    fi = int(0.0006 * SR)
    y[:fi] *= np.linspace(0.0, 1.0, fi) ** 2
    fe = int(0.13 * SR)
    y[-fe:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fe))) ** 2
    return y, layers


# ---------------------------------------------------------------------------
# 2) IMPACTO — estouro + bloom 595->165 Hz + anel cristalino + crepitar + baque
# ---------------------------------------------------------------------------
def build_impacto():
    dur = 0.40
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0x1A9C02)
    layers = []

    # (1) Estouro/estalo: ruido em tres andares + micro-ressonancia de contato.
    nb = int(0.12 * SR)
    tb = np.arange(nb) / SR
    burst = np.zeros(nb)
    burst += 1.00 * band_noise(rng, nb, 1000.0, 9000.0, order=2) * env_ad(nb, 0.00030, 0.0055)
    burst += 0.85 * band_noise(rng, nb, 350.0, 2200.0, order=2) * env_ad(nb, 0.00040, 0.0160)
    burst += 1.65 * band_noise(rng, nb, 180.0, 700.0, order=2) * env_ad(nb, 0.00060, 0.0300)
    burst += 1.05 * band_noise(rng, nb, 300.0, 1400.0, order=2) * env_ad(nb, 0.00050, 0.0200)
    burst += 0.15 * np.sin(2.0 * np.pi * 2050.0 * tb + 0.2) * env_ad(nb, 0.0002, 0.0040)
    layers.append(("estouro", burst, 1.92))

    # (2) Bloom energetico: tom redondo que despenca 595 -> ~165 Hz (bloop curto).
    fb = 165.0 + 430.0 * np.exp(-t / 0.030)
    pb = phase_of(fb)
    bloom = np.sin(pb) + 0.42 * np.sin(2.0 * pb + 0.5) + 0.20 * np.sin(3.0 * pb + 0.9)
    e_b = ramp(t, 0.0012) * (0.80 * np.exp(-t / 0.045) + 0.20 * np.exp(-t / 0.11))
    bloom = np.tanh(1.3 * bloom * e_b) / np.tanh(1.3)
    layers.append(("bloom", bloom, 0.48))

    # (3) Anel cristalino ciano: parciais inarmonicos amortecidos (D6, G6, A6,
    #     D7, G7, D8) com batimentos suaves — o "tilintar" de energia.
    nc = int(0.37 * SR)
    tc = np.arange(nc) / SR
    ring = np.zeros(nc)
    for fq, amp, tau, beat, ph0 in (
        (1174.66, 0.20, 0.058, 0.0, 0.0),
        (1567.98, 0.20, 0.050, 37.0, 0.4),
        (1760.00, 0.18, 0.044, 29.0, 1.1),
        (2349.32, 0.22, 0.038, 53.0, 0.2),
        (3135.96, 0.17, 0.026, 47.0, 0.7),
        (3951.07, 0.11, 0.018, 0.0, 1.3),
        (4698.64, 0.07, 0.012, 0.0, 0.5),
    ):
        s = np.sin(2.0 * np.pi * fq * tc + ph0)
        if beat > 0:
            s = s * (1.0 - 0.35 * (0.5 + 0.5 * np.sin(2.0 * np.pi * beat * tc + ph0)))
        ring += amp * s * np.exp(-tc / tau)
    ring *= ramp(tc, 0.0012)
    layers.append(("anel", ring, 1.00))

    # (4) Crepitar metalico/eletrico curto: fizz picotado + faiscas + tinks.
    ns = int(0.36 * SR)
    ts = np.arange(ns) / SR
    fizz = band_noise(rng, ns, 3600.0, 12500.0, order=2, tilt=0.25)
    gate = telegraph(ns, rng, 125.0, 1.7)
    e_f = ramp(ts, 0.0015) * (0.82 * np.exp(-ts / 0.045) + 0.18 * np.exp(-ts / 0.11)) * (0.32 + 0.68 * gate ** 1.15)
    layers.append(("fizz", fizz * e_f, 0.78))
    bank = crackle_bank(rng, 16, 3000.0, 11000.0, (0.4, 1.6))
    sp = scatter_crackles(ns, rng, bank,
                          lambda tt: 180.0 * max(0.05, 1.0 - tt / 0.27) ** 1.3,
                          lambda tt: math.exp(-tt / 0.075), 0.28)
    layers.append(("faiscas", sp, 1.05))
    tinks = np.zeros(n)
    for t0, fq, amp, tau in ((0.014, 2870.0, 0.9, 0.014), (0.041, 3610.0, 0.6, 0.010),
                             (0.083, 4310.0, 0.45, 0.008), (0.132, 3180.0, 0.30, 0.009),
                             (0.190, 3820.0, 0.20, 0.007)):
        m = int(0.08 * SR)
        tm = np.arange(m) / SR
        sig = (np.sin(2.0 * np.pi * fq * tm) + 0.3 * np.sin(2.0 * np.pi * fq * 1.47 * tm)) * env_ad(m, 0.0005, tau)
        add_at(tinks, amp * sig, t0)
    layers.append(("tinks", tinks, 0.36))

    # (5) Re-ignicao (~50 ms depois): chirp curto subindo 620 -> 2100 Hz com
    #     tremulacao eletrica + micro-estalo — assinatura de "energia ciano".
    n2 = int(0.16 * SR)
    t2 = np.arange(n2) / SR
    fr = 620.0 * (2100.0 / 620.0) ** np.clip(t2 / 0.045, 0.0, 1.0)
    pr = phase_of(fr)
    sput = (np.sin(pr) + 0.30 * np.sin(2.0 * pr + 0.3)) * env_ad(n2, 0.004, 0.032)
    sput *= 0.55 + 0.45 * telegraph(n2, rng, 160.0, 1.5)
    reign = np.zeros(n)
    add_at(reign, sput, 0.048)
    layers.append(("reignicao", reign, 0.62))
    re_b = int(0.05 * SR)
    re_burst = band_noise(rng, re_b, 1500.0, 7500.0, order=2) * env_ad(re_b, 0.0006, 0.008)
    reign_b = np.zeros(n)
    add_at(reign_b, re_burst, 0.050)
    layers.append(("reignicao_estalo", reign_b, 0.52))

    # (6) Baque: sub/knock 147 -> 52 Hz + toque de 232 Hz.
    nth = int(0.30 * SR)
    tth = np.arange(nth) / SR
    fth = 52.0 + 95.0 * np.exp(-tth / 0.028)
    e_th = (1.0 - np.exp(-tth / 0.0012)) * (0.84 * np.exp(-tth / 0.040) + 0.16 * np.exp(-tth / 0.09))
    th = np.tanh(1.6 * np.sin(phase_of(fth)) * e_th) / np.tanh(1.6)
    knock = 0.55 * np.sin(2.0 * np.pi * 232.0 * tth + 0.3) * env_ad(nth, 0.001, 0.018)
    layers.append(("baque", th + knock, 0.46))

    y = glue(mix_layers(n, layers), 2.00)
    fi = int(0.0005 * SR)
    y[:fi] *= np.linspace(0.0, 1.0, fi) ** 2
    fe = int(0.14 * SR)
    y[-fe:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fe))) ** 2
    return y, layers


# ---------------------------------------------------------------------------
# 3) DESINTEGRAR — abertura + sopro reverso + tons subindo + granulos/pings
#    ciano + varredura digital em degraus + nucleo grave; fade-out suave
# ---------------------------------------------------------------------------
def build_desintegrar():
    dur = 0.82
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0xD31503)
    layers = []

    # Curva de densidade das particulas: sobe ate ~0.24 s, estoura e some.
    def dens(tt):
        up = smoothstep(tt / 0.24)
        dn = math.exp(-max(0.0, tt - 0.26) / 0.20)
        return (0.16 + 0.84 * up) * dn

    # (1) Abertura: "fwoom" suave (194 -> 86 Hz) + sopro arejado.
    na = int(0.66 * SR)
    ta = np.arange(na) / SR
    fa = 86.0 + 108.0 * np.exp(-ta / 0.055)
    pa = phase_of(fa)
    fwoom = (np.sin(pa) + 0.22 * np.sin(2.0 * pa + 0.4)) * (1.0 - np.exp(-ta / 0.006))
    fwoom *= 0.35 * np.exp(-ta / 0.045) + 0.65 * np.exp(-ta / 0.22)
    layers.append(("fwoom", fwoom, 0.42))
    air = band_noise(rng, na, 450.0, 4500.0, order=2, tilt=0.2) * ramp(ta, 0.010) * np.exp(-ta / 0.058)
    layers.append(("abertura_ar", air, 0.46))

    # (1a) Estalo de abertura: ruptura curta e brilhante que dispara o efeito.
    ne = int(0.06 * SR)
    te = np.arange(ne) / SR
    est = (1.00 * band_noise(rng, ne, 1800.0, 7500.0, order=2) * env_ad(ne, 0.0004, 0.0045)
           + 0.70 * band_noise(rng, ne, 900.0, 3200.0, order=2) * env_ad(ne, 0.0005, 0.0100)
           + 0.35 * np.sin(2.0 * np.pi * 2480.0 * te + 0.4) * env_ad(ne, 0.0003, 0.008))
    estr = np.zeros(n)
    add_at(estr, est, 0.002)
    layers.append(("estalo_abertura", estr, 0.95))

    # (1b) Corpo lowmid: tom morno 340 -> 250 Hz que da peso ao "desmanche".
    nco = int(0.62 * SR)
    tco = np.arange(nco) / SR
    fco = 250.0 + 90.0 * np.exp(-tco / 0.070)
    pco = phase_of(fco)
    corpo = (np.sin(pco) + 0.28 * np.sin(2.0 * pco + 0.5)) * (1.0 - np.exp(-tco / 0.010))
    corpo *= 0.30 * np.exp(-tco / 0.045) + 0.70 * np.exp(-tco / 0.19)
    layers.append(("corpo", corpo, 0.55))

    # (2) Sopro reverso: ruido em banda que "inspira" ate ~0.25 s e solta.
    nr = int(0.46 * SR)
    tr = np.arange(nr) / SR
    rev_env = np.where(tr < 0.25, (tr / 0.25) ** 2.8, np.exp(-(tr - 0.25) / 0.045))
    rev_n = (0.62 * band_noise(rng, nr, 420.0, 2600.0, order=2, tilt=0.15)
             + 0.38 * band_noise(rng, nr, 1800.0, 6200.0, order=2, tilt=0.3))
    rev_n *= 0.86 + 0.14 * np.sin(2.0 * np.pi * 23.0 * tr)
    layers.append(("sopro_reverso", rev_n * rev_env, 0.36))

    # (3) Tons crescentes cristalinos: D4 293,66 -> D5 587,33 Hz (FM suave) +
    #     voz discreta uma quinta acima (A4 -> A5), subindo junto com o sopro.
    ng = int(0.68 * SR)
    tg = np.arange(ng) / SR
    u = smoothstep(np.clip((tg - 0.03) / 0.25, 0.0, 1.0))
    fg = 293.66 * (587.33 / 293.66) ** u
    pg = phase_of(fg)
    fm_i = 0.90 * np.exp(-tg / 0.18) + 0.22
    gl = np.sin(pg + fm_i * np.sin(2.0 * pg + 0.3)) + 0.25 * np.sin(3.0 * pg)
    e_g = ramp(tg, 0.09) * np.where(tg < 0.27, 0.25 + 0.75 * smoothstep(np.clip(tg / 0.27, 0.0, 1.0)),
                                    np.exp(-(tg - 0.27) / 0.105))
    gl *= e_g * (1.0 + 0.08 * np.sin(2.0 * np.pi * 9.0 * tg))
    tone1 = np.zeros(n)
    add_at(tone1, gl, 0.010)
    layers.append(("tom_subindo", tone1, 0.095))

    fg2 = 440.0 * (880.0 / 440.0) ** smoothstep(np.clip((tg - 0.09) / 0.22, 0.0, 1.0))
    pg2 = phase_of(fg2)
    gl2 = np.sin(pg2 + 0.45 * np.sin(2.0 * pg2 + 0.6))
    e_g2 = ramp(tg, 0.07) * np.where(tg < 0.29, 0.20 + 0.80 * smoothstep(np.clip((tg - 0.06) / 0.23, 0.0, 1.0)),
                                    np.exp(-(tg - 0.29) / 0.09))
    tone2 = np.zeros(n)
    add_at(tone2, gl2 * e_g2 * 0.50, 0.03)
    layers.append(("tom_subindo_quinta", tone2, 0.055))

    # (4) Chiado granular de particulas: ~100 graos de ruido filtrado 2,6-10,5 kHz.
    gbank = grain_bank(rng, 32, 2200.0, 9000.0, (5.0, 17.0))
    grains = scatter_grains(n, rng, gbank, dens, lambda tt: 0.22 + 0.78 * dens(tt), 0.80, 330.0, t0=0.015)
    layers.append(("graos", grains, 0.66))

    # (5) Pings de dados ciano: notas de D menor (D6..A7) que vao subindo de
    #     registro e rareando; cada um com leve chirp para cima.
    notes = [1174.66, 1396.91, 1567.98, 1760.00, 2093.00, 2349.32, 2793.83, 3135.96, 3520.00]
    pings = np.zeros(n)
    dt_p = 1.0 / 88.0
    k = 0
    while True:
        tc = 0.045 + (k + rng.uniform(0.0, 1.0)) * dt_p
        k += 1
        if tc >= 0.795:
            break
        if rng.uniform() >= dens(tc):
            continue
        frac = tc / 0.80
        idx = int(np.clip(round(frac * 4.6 + rng.normal(0.0, 1.7)), 0, len(notes) - 1))
        fq = notes[idx]
        glen = int(round(rng.uniform(0.045, 0.085) * SR))
        tp = np.arange(glen) / SR
        chirp = 1.0 + rng.uniform(0.012, 0.040) * (tp / tp[-1])  # sobe um tico
        pp = phase_of(fq * chirp)
        sig = np.sin(pp) + 0.26 * np.sin(2.0 * pp + 0.4)
        att = rng.uniform(0.002, 0.004)
        tau = rng.uniform(0.011, 0.022)
        env = np.clip(tp / att, 0.0, 1.0) ** 2 * np.exp(-np.maximum(tp - att, 0.0) / tau)
        env *= np.cos(0.5 * np.pi * np.clip((tp - (glen / SR - 0.012)) / 0.012, 0.0, 1.0)) ** 2
        amp = (0.30 + 0.70 * dens(tc)) * float(10.0 ** rng.uniform(-0.35, 0.0))
        add_at(pings, amp * sig * env, tc)
    layers.append(("pings", pings, 0.32))

    # (6) Varredura digital de "desmanche": glissando descendente em degraus
    #     (sample-and-hold) 1900 -> 360 Hz com tremolo que acelera.
    nd = int(0.68 * SR)
    td = np.arange(nd) / SR
    step = 0.017
    idx_steps = np.floor(td / step)
    u_steps = np.clip((idx_steps * step - 0.05) / 0.54, 0.0, 1.0)
    fd = 1900.0 * (360.0 / 1900.0) ** (u_steps ** 1.05)
    pd_ = phase_of(fd)
    sw = np.sin(pd_) + 0.22 * np.sin(3.0 * pd_ + 0.4) + 0.10 * np.sin(2.0 * pd_)
    trem_rate = 11.0 + 34.0 * np.clip(td / 0.66, 0.0, 1.0)
    trem = 0.5 + 0.5 * np.sin(2.0 * np.pi * np.cumsum(trem_rate) / SR)
    e_sw = ramp(td, 0.05) * np.where(td < 0.28, 0.30 + 0.70 * smoothstep(np.clip(td / 0.28, 0.0, 1.0)),
                                     np.exp(-(td - 0.28) / 0.14))
    sw = fft_filter(sw * (0.45 + 0.55 * trem ** 1.5) * e_sw, lowpass=3200.0, highpass=140.0, order=2)
    sw = sw * np.cos(0.5 * np.pi * np.clip((td - 0.56) / 0.12, 0.0, 1.0)) ** 2
    sweep = np.zeros(n)
    add_at(sweep, sw, 0.04)
    layers.append(("varredura_digital", sweep, 0.10))

    # (7) Nucleo grave: 148 -> 62 Hz, decai em ~0,09 s.
    nk = int(0.66 * SR)
    tk = np.arange(nk) / SR
    fk = 62.0 + 86.0 * np.exp(-tk / 0.055)
    core = np.sin(phase_of(fk))
    e_k = (1.0 - np.exp(-tk / 0.005)) * (0.30 * np.exp(-tk / 0.035) + 0.70 * np.exp(-tk / 0.20))
    core = np.tanh(1.35 * core * e_k) / np.tanh(1.35)
    layers.append(("nucleo", core, 0.34))

    # (8) Halo/poeira final: ruido alto bem discreto para o chiado nao sumir
    #     de golpe entre os graos, com decaimento suave.
    nz = int(0.78 * SR)
    tz = np.arange(nz) / SR
    dust = band_noise(rng, nz, 4000.0, 11000.0, order=2, tilt=0.3)
    e_d = ramp(tz, 0.10) * np.exp(-np.maximum(tz - 0.20, 0.0) / 0.18) * (0.65 + 0.35 * np.sin(2.0 * np.pi * 17.0 * tz) ** 2)
    e_d *= np.cos(0.5 * np.pi * np.clip((tz - 0.52) / 0.24, 0.0, 1.0)) ** 2
    layers.append(("poeira", dust * e_d, 0.26))

    # Sem compressao (drive ~0): o contorno do desintegrar ja e dinamico e a
    # compressao anterior abaixava a crista para ~14 dB (LUFS alto demais).
    y = glue(mix_layers(n, layers), 0.15)
    fi = int(0.0005 * SR)
    y[:fi] *= np.linspace(0.0, 1.0, fi) ** 2
    fe = int(0.16 * SR)
    y[-fe:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fe))) ** 2
    return y, layers


# ---------------------------------------------------------------------------
# 4) CARREGAR — zumbido/assobio subindo + pulsos + brilho + trava (s/ bipe)
# ---------------------------------------------------------------------------
def build_carregar():
    dur = 1.37
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0xC0A403)
    layers = []
    T_CUT = 1.050      # inicio do corte da energia (antes das travas)
    T_LOCK1 = 1.060    # primeira trava (lingueta)
    T_LOCK2 = 1.132    # segunda trava (ferrolho assenta)

    # (1) Zumbido harmonico crescente 55 -> 110 Hz (uma oitava de subida).
    u = smoothstep(np.clip((t - 0.03) / 1.005, 0.0, 1.0))
    fh = 55.0 * (110.0 / 55.0) ** u
    fh *= 1.0 + 0.004 * np.sin(2.0 * np.pi * 5.3 * t) + 0.0025 * np.sin(2.0 * np.pi * 31.0 * t)
    hum = harmonic_stack(fh, [1.0, 0.66, 0.46, 0.32, 0.22, 0.15, 0.10, 0.06],
                         phases=[0.0, 0.5, 1.1, 0.3, 0.9, 1.4, 0.2, 0.8])
    hum = fft_filter(hum, lowpass=1400.0, highpass=42.0, order=2)
    lvl_h = 0.42 + 0.58 * smoothstep(np.clip((t - 0.04) / 1.00, 0.0, 1.0))
    e_h = ramp(t, 0.075) * lvl_h * fall(t, T_CUT, 0.14)
    e_h *= 1.0 + 0.07 * np.sin(2.0 * np.pi * 31.0 * t) * (0.4 + 0.6 * u)
    layers.append(("hum", norm_peak(hum) * e_h, 0.195))

    # (2) Assobio de capacitor subindo 520 -> 1420 Hz (seno + harmonicos
    #     suaves + quinta discreta); cortado junto com a energia na trava.
    uw = smoothstep(np.clip((t - 0.05) / 0.985, 0.0, 1.0))
    fw = 520.0 * (1420.0 / 520.0) ** uw
    fw *= 1.0 + 0.006 * np.sin(2.0 * np.pi * 5.2 * t) * (0.3 + 0.7 * uw)
    pw = phase_of(fw)
    whine = np.sin(pw) + 0.18 * np.sin(2.0 * pw + 0.4) + 0.07 * np.sin(3.0 * pw + 0.9) + 0.16 * np.sin(1.5 * pw + 0.2)
    whine = fft_filter(whine, lowpass=4200.0, highpass=250.0, order=2)
    e_w = ramp(t, 0.085) * (0.16 + 0.84 * smoothstep(np.clip((t - 0.08) / 0.93, 0.0, 1.0)))
    e_w *= 1.0 + 0.05 * np.sin(2.0 * np.pi * 7.0 * t + 0.5) * uw
    e_w *= fall(t, T_CUT + 0.004, 0.070)
    layers.append(("whine", norm_peak(whine) * e_w, 0.175))

    # (3) Pulsos de energia (throbs macios) acelerando em direcao a trava.
    pulse_times = [0.14, 0.31, 0.47, 0.61, 0.74, 0.85, 0.95, 1.03]
    pulses = np.zeros(n)
    for i, t0 in enumerate(pulse_times):
        uu = i / (len(pulse_times) - 1)
        m = int(0.26 * SR)
        tm = np.arange(m) / SR
        fp = 66.0 * (112.0 / 66.0) ** uu
        p = (np.sin(2.0 * np.pi * fp * tm) + 0.38 * np.sin(4.0 * np.pi * fp * tm + 0.3)
             + 0.18 * np.sin(6.0 * np.pi * fp * tm + 0.6))
        ep = ramp(tm, 0.016) * np.exp(-np.maximum(tm - 0.02, 0.0) / 0.062)
        ep *= np.cos(0.5 * np.pi * np.clip((tm - 0.16) / 0.10, 0.0, 1.0)) ** 2
        puff = band_noise(rng, m, 800.0, 2800.0, order=2) * ramp(tm, 0.020) * np.exp(-tm / 0.030)
        amp = 0.42 + 0.58 * uu ** 0.85
        add_at(pulses, amp * (0.78 * norm_peak(p) * ep + 0.24 * norm_peak(puff) * ep), t0)
    layers.append(("pulsos", pulses, 0.22))

    # (4) Brilho eletrico crescente: shimmer 2,6-7,8 kHz + micro-faiscas.
    shim = band_noise(rng, n, 2600.0, 7800.0, order=2, tilt=0.35)
    u2 = np.clip((t - 0.10) / 0.95, 0.0, 1.0)
    e_sh = ramp(t, 0.16) * (u2 ** 2.0) * (1.0 + 0.18 * np.sin(2.0 * np.pi * 27.0 * t + 0.4))
    e_sh *= fall(t, T_CUT, 0.065)
    layers.append(("shimmer", shim * e_sh, 0.31))
    sparks = np.zeros(n)
    sbank = crackle_bank(rng, 14, 3200.0, 9500.0, (0.35, 1.1))
    tc_ = 0.22
    while tc_ < 1.045:
        pr = ((tc_ - 0.22) / 0.825) ** 1.8
        if rng.uniform() < pr:
            kk = sbank[int(rng.integers(0, len(sbank)))]
            amp = (0.30 + 0.70 * pr) * rng.uniform(0.4, 1.0)
            add_at(sparks, amp * kk, tc_)
        tc_ += 1.0 / 95.0
    layers.append(("micro_faiscas", sparks, 0.72))

    # (5) Trava mecanica / rele no fim: lingueta (1,060 s) + ferrolho (1,132 s).
    latch1 = lock_clack(
        rng,
        [(392.0, 0.52, 0.022), (776.0, 0.40, 0.015), (1265.0, 0.28, 0.011), (1990.0, 0.16, 0.008)],
        (1300.0, 5200.0), 0.0038, knock=(172.0, 92.0, 0.030), dur=0.120)
    latch2 = lock_clack(
        rng,
        [(318.0, 0.50, 0.026), (628.0, 0.38, 0.017), (1010.0, 0.24, 0.012), (1610.0, 0.12, 0.008)],
        (950.0, 4200.0), 0.0042, knock=(138.0, 70.0, 0.042), dur=0.140)
    locks = np.zeros(n)
    add_at(locks, latch1, T_LOCK1)
    add_at(locks, 0.95 * latch2, T_LOCK2)
    layers.append(("travas", locks, 1.02))

    # (6) Respiro curto de carga residual depois das travas (bem discreto).
    nh = int(0.12 * SR)
    th_ = np.arange(nh) / SR
    hiss = band_noise(rng, nh, 2500.0, 7500.0, order=2) * ramp(th_, 0.012) * np.exp(-th_ / 0.040)
    resid = np.zeros(n)
    add_at(resid, hiss, T_LOCK1 + 0.040)
    layers.append(("residual", resid, 0.20))

    y = glue(mix_layers(n, layers), 1.10)
    fi = int(0.0006 * SR)
    y[:fi] *= np.linspace(0.0, 1.0, fi) ** 2
    fe = int(0.15 * SR)
    y[-fe:] *= (0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, fe))) ** 2
    return y, layers


# ---------------------------------------------------------------------------
# registro dos sons
# ---------------------------------------------------------------------------
GERADORES = {
    "revenante_disparo": {
        "fn": build_disparo,
        "titulo": "Revenante — disparo da arma de plasma",
        "subtitulo": ("estalo seco + corpo de plasma 900→~115 Hz (harmônicos fechando) + thump sub 146→46 Hz "
                      "+ sizzle/faíscas curtas + tick iônico 1,95→0,9 kHz"),
        "marcas": [(0.004, "estalo"), (0.03, "plasma 900→~115 Hz"), (0.12, "fizz + faíscas"), (0.33, "fade")],
    },
    "revenante_impacto": {
        "fn": build_impacto,
        "titulo": "Revenante — impacto do projétil ciano",
        "subtitulo": ("estouro em 4 faixas de ruído (0,18–9 kHz) + bloom 595→165 Hz + anel cristalino D6–D8 "
                      "+ crepitar metálico + re-ignição 620→2100 Hz (~50 ms) + baque 147→52 Hz"),
        "marcas": [(0.005, "estouro"), (0.048, "re-ignição"), (0.11, "anel + faíscas"), (0.26, "fade")],
    },
    "revenante_desintegrar": {
        "fn": build_desintegrar,
        "titulo": "Revenante — desintegração do alvo",
        "subtitulo": ("estalo de abertura + fwoom 194→86 Hz + corpo 340→250 Hz + sopro reverso (pico ~0,25 s) + tons "
                      "D4→D5/A4→A5 subindo + grânulos 2,2–9 kHz + pings D6→A7 + varredura digital 1900→360 Hz + núcleo 148→62 Hz"),
        "marcas": [(0.012, "abertura"), (0.25, "sopro reverso"), (0.42, "partículas + pings"), (0.66, "fade-out")],
    },
    "revenante_carregar": {
        "fn": build_carregar,
        "titulo": "Revenante — recarga (início do cooldown)",
        "subtitulo": ("zumbido 55→110 Hz + assobio de capacitor 520→1420 Hz + 8 pulsos de energia acelerando + "
                      "shimmer/micro-faíscas crescendo + travas mecânicas em 1,060 s e 1,132 s (sem bipe de pronto)"),
        "marcas": [(0.08, "início suave"), (0.55, "pulsos + brilho"), (1.060, "trava 1"), (1.132, "trava 2")],
    },
}


def main():
    ap = argparse.ArgumentParser(description="Gera os 4 SFX do mundo do Revenante (BombArena).")
    ap.add_argument("--only", choices=sorted(GERADORES), default=None, help="gera apenas um SFX")
    ap.add_argument("--previews", metavar="DIR", default=None,
                    help="grava PNGs de forma de onda + espectrograma e metricas.json em DIR")
    ap.add_argument("--verbose", action="store_true", help="mostra pico/rms de cada camada")
    args = ap.parse_args()

    names = [args.only] if args.only else list(GERADORES)
    prev_dir = Path(args.previews) if args.previews else None
    if prev_dir is not None:
        prev_dir.mkdir(parents=True, exist_ok=True)
    todas_metricas = {}
    for name in names:
        info = GERADORES[name]
        y, layers = info["fn"]()
        if args.verbose:
            print(f"-- {name}: camadas")
            for lname, sig, w in layers:
                pk = float(np.max(np.abs(sig)))
                rms = float(np.sqrt(np.mean(np.square(sig)))) if len(sig) else 0.0
                print(f"   {lname:<20} peso {w:.3f}  pico {to_db(pk):6.1f} dB  rms {to_db(rms):6.1f} dB  "
                      f"dur {len(sig)/SR:.3f} s")
        out = OUT_DIR / f"{name}.ogg"
        z, m = write_ogg_calibrated(out, y, PEAK_DB, compression=OGG_COMPRESSION, label=out.name)
        m["arquivo"] = out.name
        m["relativo"] = "public/assets/audio/" + out.name
        m["gerador"] = "sons/fontes/novos/gerar_revenante_sfx.py"
        m["receita"] = info["subtitulo"]
        todas_metricas[name] = m
        b = m["bands_pct"]
        print("     bandas: " + "  ".join(f"{k} {b[k]:.1f}%" for k in ("sub", "bass", "lowmid", "mid", "highmid", "air"))
              + f"  |  {m['size_bytes']} B  {m['kbps']} kbps")
        if prev_dir is not None:
            png = prev_dir / f"{name}.png"
            plot_preview(png, z, SR, info["titulo"],
                         info["subtitulo"] + f"  ·  {out.name}  ·  pico alvo {PEAK_DB:.1f} dBFS, mono",
                         metrics=m, marks=info["marcas"],
                         footer_extra=f"{m['size_bytes']} B ({m['kbps']} kbps)")
            print(f"     preview: {png}")
    if prev_dir is not None:
        jp = prev_dir / "metricas.json"
        antigo = {}
        if jp.exists():
            try:
                antigo = json.loads(jp.read_text(encoding="utf-8"))
            except Exception:
                antigo = {}
        antigo.update(todas_metricas)
        jp.write_text(json.dumps(antigo, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
