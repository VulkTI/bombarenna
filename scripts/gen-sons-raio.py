# -*- coding: utf-8 -*-
"""
Gera os sons do impacto do Raio da Arena Voltaica (v1.8.0):

  public/assets/audio/raio_atingir.ogg   estalo elétrico seco + descarga (zap)
  public/assets/audio/trovao.ogg         trovão grave e encorpado com cauda/rumble

Uso: py scripts/gen-sons-raio.py

Tudo é sintetizado do zero (numpy + soundfile, sem samples), determinístico
(sementes fixas), OGG Vorbis 44,1 kHz mono com pico em -1 dBFS (o mesmo padrão
dos outros sons do mundo em public/assets/audio). O jogo toca os dois arquivos
em `fx.k === 'boltStrike'` via `Sound.boltStrike()` (public/game.js).

Previews para revisão (WAV + PNG de forma de onda/espectrograma) ficam em
%TEMP%/opencode/audio-raio/.
"""
import math
import os
import sys

import numpy as np
import soundfile as sf

try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO = os.path.join(ROOT, 'public', 'assets', 'audio')
PREV = os.path.join(os.environ.get('TEMP', '.'), 'opencode', 'audio-raio')
PEAK_DB = -1.0
OGG_QUALITY = 0.6


def db(x):
    return 10.0 ** (x / 20.0)


def to_db(x):
    return 20.0 * np.log10(np.maximum(np.abs(x), 1e-12))


# ---------------------------------------------------------------------------
# Blocos de DSP (numpy puro; filtros zero-fase aplicados no domínio da FFT)
# ---------------------------------------------------------------------------

def spectral(x, gain_fn):
    """Multiplica o espectro de x por gain_fn(f) (resposta em magnitude)."""
    n = len(x)
    m = 1
    while m < n * 2:
        m <<= 1
    X = np.fft.rfft(x, m)
    f = np.maximum(np.fft.rfftfreq(m, 1.0 / SR), 1e-3)
    X *= gain_fn(f)
    return np.fft.irfft(X, m)[:n]


def lowpass(x, fc, order=2):
    return spectral(x, lambda f: 1.0 / np.sqrt(1.0 + (f / fc) ** (2 * order)))


def highpass(x, fc, order=2):
    return spectral(x, lambda f: 1.0 / np.sqrt(1.0 + (fc / f) ** (2 * order)))


def band(x, lo, hi, order=2):
    return highpass(lowpass(x, hi, order), lo, order)


def colored(n, rng, alpha):
    """Ruído colorido: alpha=0 branco, 1 rosa, 2 marrom (amplitude ~ 1/f^(alpha/2))."""
    w = rng.standard_normal(n)
    m = 1
    while m < n * 2:
        m <<= 1
    X = np.fft.rfft(w, m)
    f = np.maximum(np.fft.rfftfreq(m, 1.0 / SR), 18.0)
    X *= 1.0 / f ** (alpha / 2.0)
    y = np.fft.irfft(X, m)[:n]
    return y / (np.std(y) + 1e-12)


def env_ad(n, attack, tau):
    """Ataque raised-cosine (attack s) + queda exponencial (tau s)."""
    t = np.arange(n) / SR
    a = np.clip(t / max(attack, 1e-6), 0.0, 1.0)
    a = 0.5 - 0.5 * np.cos(np.pi * a)
    return a * np.exp(-np.maximum(t - attack, 0.0) / tau)


def norm_peak(x):
    return x / (np.max(np.abs(x)) + 1e-12)


def telegraph(n, rng, hz, sharp=1.8):
    """Tremulação irregular 0..1 (ruído branco filtrado passbaixas + tanh)."""
    w = lowpass(rng.standard_normal(n), hz, 1)
    w = w / (np.std(w) + 1e-12)
    return 0.5 + 0.5 * np.tanh(sharp * w)


def crackle_bank(rng, count, lo, hi, kernel_ms=(0.5, 2.6)):
    """Banco de estalinhos: ruído filtrado com queda exponencial de ~1 ms."""
    bank = []
    for _ in range(count):
        kl = int(rng.uniform(*kernel_ms) * 0.001 * SR)
        kt = np.arange(kl) / SR
        tau = rng.uniform(0.0004, 0.0012)
        k = rng.standard_normal(kl) * np.exp(-kt / tau)
        k = band(k, lo, hi, 2)
        bank.append(norm_peak(k))
    return bank


def scatter_crackles(n, rng, bank, rate_fn, amp_fn, dur):
    """Crepitar: impulsos de Poisson (taxa/volume variando no tempo)."""
    out = np.zeros(n)
    t = 0.0
    for _ in range(20000):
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


# ---------------------------------------------------------------------------
# 1) RAIO ATINGINDO — estalo seco + descarga elétrica (0,62 s)
# ---------------------------------------------------------------------------

def build_raio():
    dur = 0.62
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0xB017)
    layers = []

    # (1) Estalo: micro-explosões de ruído filtrado, quase instantâneas, em
    #     rajada (o "crack" seco e rasgado de um relâmpago próximo). O primeiro
    #     disparo é o mais agudo; os seguintes (3–66 ms) dão a textura de
    #     re-rupturas do ar.
    ck = np.zeros(n)
    bursts = [
        # atraso, ganho, tau, f_lo, f_hi, ataque
        (0.0000, 1.00, 0.0150, 1700, 11500, 0.00025),
        (0.0030, 0.85, 0.0032, 5000, 15000, 0.00012),
        (0.0115, 0.66, 0.0105, 1500, 8500, 0.00040),
        (0.0250, 0.52, 0.0120, 1400, 7500, 0.00050),
        (0.0430, 0.38, 0.0110, 1300, 7000, 0.00055),
        (0.0660, 0.25, 0.0100, 1200, 6500, 0.00060),
    ]
    for (d, amp, tau, lo, hi, att) in bursts:
        i0 = int(d * SR)
        m = n - i0
        w = norm_peak(band(rng.standard_normal(m), lo, hi, 2))
        ck[i0:] += amp * w * env_ad(m, att, tau)
    # Corpo médio do estalo (dá "tapa" em alto-falantes pequenos).
    body = norm_peak(band(rng.standard_normal(n), 520, 2400, 2))
    ck += 0.42 * body * env_ad(n, 0.0004, 0.022)
    layers.append(('estalo', norm_peak(ck), 1.00))

    # (2) Descarga (zap/buzz de arco): dente-de-serra com fundamental caindo
    #     210 -> 72 Hz, harmônicos até ~7 kHz, tremulação de arco em ~85 Hz,
    #     filtrado em 480–5200 Hz e com uma re-ignição ~65 ms depois.
    nz = int(0.50 * SR)
    tz = np.arange(nz) / SR
    wob = norm_peak(lowpass(rng.standard_normal(nz), 45, 1))
    f0 = 210.0 * (72.0 / 210.0) ** np.clip(tz / 0.32, 0, 1) * (1.0 + 0.07 * wob)
    phi = 2 * np.pi * np.cumsum(f0) / SR
    saw = np.zeros(nz)
    for k in range(1, 41):
        saw += np.sin(k * phi) / k
    saw = norm_peak(band(saw, 480, 5200, 2))
    sput = telegraph(nz, rng, 85, 1.6)
    envz = env_ad(nz, 0.0018, 0.110)
    for (dt, amp, tau2) in ((0.070, 0.60, 0.080), (0.155, 0.40, 0.060)):
        d2 = int(dt * SR)
        envz[d2:] += amp * env_ad(nz - d2, 0.002, tau2)
    zap = norm_peak(saw * (0.40 + 0.60 * sput ** 1.2) * envz)
    z = np.zeros(n)
    z[:nz] = zap
    layers.append(('zap', z, 0.95))

    # (3) Chirp de descarga: 4600 -> 780 Hz em 85 ms com vibrato elétrico.
    nch = int(0.10 * SR)
    tc = np.arange(nch) / SR
    fc = 4600.0 * (780.0 / 4600.0) ** np.clip(tc / 0.085, 0, 1)
    fc *= 1.0 + 0.09 * np.sin(2 * np.pi * 118 * tc)
    pc = 2 * np.pi * np.cumsum(fc) / SR
    chirp = (np.sin(pc) + 0.30 * np.sin(2 * pc)) * env_ad(nch, 0.0006, 0.024)
    chirp *= 0.55 + 0.45 * telegraph(nch, rng, 120, 1.2)
    chirp = norm_peak(chirp)
    c = np.zeros(n)
    d = int(0.0015 * SR)
    c[d:d + nch] = chirp[:n - d]
    layers.append(('chirp', c, 0.34))

    # (4) Sibilado do arco ("fzzzt"): ruído acima de 4,2 kHz picotado pelo
    #     arco, com cauda curta que some antes de 0,45 s.
    ns = int(0.56 * SR)
    siz = highpass(rng.standard_normal(ns), 4200, 2)
    siz = spectral(siz, lambda f: 1.0 / np.sqrt(1.0 + (f / 13000.0) ** 4))
    siz = norm_peak(siz)
    gate = telegraph(ns, rng, 105, 2.0)
    envs = env_ad(ns, 0.003, 0.075) + 0.48 * env_ad(ns, 0.030, 0.250)
    sizzle = norm_peak(siz * gate ** 1.2 * envs)
    s = np.zeros(n)
    s[:ns] = sizzle
    layers.append(('sizzle', s, 0.55))

    # (5) Baque grave curto (peso físico do impacto): 112 -> 44 Hz, 0,2 s.
    nb = int(0.20 * SR)
    tb = np.arange(nb) / SR
    fb = 44.0 + (112.0 - 44.0) * np.exp(-tb / 0.040)
    sub = np.sin(2 * np.pi * np.cumsum(fb) / SR) * env_ad(nb, 0.002, 0.050)
    sub = np.tanh(1.7 * sub) / np.tanh(1.7)
    b = np.zeros(n)
    b[:nb] = sub
    layers.append(('sub', b, 0.15))

    # (6) Crepitar de faíscas: estalinhos de Poisson (taxa e volume caindo)
    #     entre 2,8 e 9,5 kHz, sem competir com o estalo inicial.
    bank = crackle_bank(rng, 14, 2800, 9500, (0.5, 2.6))
    sp = scatter_crackles(
        n, rng, bank,
        lambda tt: 120.0 * max(0.10, 1.0 - tt / 0.60) ** 1.2,
        lambda tt: math.exp(-tt / 0.20),
        0.60,
    )
    sp *= np.clip((t - 0.012) / 0.02, 0.0, 1.0)
    layers.append(('faiscas', norm_peak(sp), 0.62))

    mix = np.zeros(n)
    for _, x, w in layers:
        mix += w * x
    # Saturação suave: arredonda o pico do estalo e engrossa o corpo.
    mix = np.tanh(1.10 * mix) / np.tanh(1.10)

    # Fades curtos nas pontas (começa e termina em silêncio, sem clique).
    ia = int(0.0004 * SR)
    mix[:ia] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(ia) / ia)
    tail_s = 0.05
    ie = int(tail_s * SR)
    mix[-ie:] *= (0.5 + 0.5 * np.cos(np.pi * np.arange(ie) / ie)) ** 1.5
    return mix, layers


# ---------------------------------------------------------------------------
# 2) TROVÃO — estouro grave + rumble rolante com cauda (3,4 s)
# ---------------------------------------------------------------------------

def build_trovao():
    dur = 3.4
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    rng = np.random.default_rng(0x7A0A)
    layers = []

    # (1) Estouro inicial (o "bow" do trovão): seno 86 -> 36 Hz + ruído marrom
    #     bem grave, ataque de 10 ms e saturação tanh (gera harmônicos que dão
    #     corpo no grave sem precisar de subwoofer).
    nb = int(1.6 * SR)
    tb = np.arange(nb) / SR
    fb = 36.0 + (86.0 - 36.0) * np.exp(-tb / 0.10)
    sub = np.sin(2 * np.pi * np.cumsum(fb) / SR)
    bn = norm_peak(lowpass(colored(nb, rng, 2.0), 115, 2))
    boom = (0.58 * sub + 0.86 * bn) * env_ad(nb, 0.010, 0.24)
    boom = norm_peak(np.tanh(1.9 * boom))
    b = np.zeros(n)
    b[:nb] = boom
    layers.append(('estouro', b, 0.62))

    # (2) Rumble rolante: ruído grave (26–235 Hz) com "rolos" sobrepostos que
    #     decaem até ~3,2 s + modulação lenta aleatória (movimento do estrondo).
    rolls = [
        # início, ganho, ataque, tau
        (0.00, 1.00, 0.016, 0.34),
        (0.26, 0.86, 0.050, 0.32),
        (0.55, 0.92, 0.070, 0.38),
        (0.90, 0.78, 0.090, 0.42),
        (1.28, 0.64, 0.100, 0.46),
        (1.70, 0.48, 0.120, 0.50),
        (2.14, 0.34, 0.140, 0.48),
        (2.56, 0.22, 0.160, 0.40),
    ]
    env = np.zeros(n)
    for (t0, amp, rise, tau) in rolls:
        i0 = int(t0 * SR)
        env[i0:] += amp * env_ad(n - i0, rise, tau)
    mod_w = norm_peak(lowpass(rng.standard_normal(n), 4.5, 1))
    rumble = 0.58 * colored(n, rng, 2.0) + 0.42 * colored(n, rng, 1.0)
    rumble = band(rumble, 34, 260, 2)
    rumble /= np.std(rumble) + 1e-12
    rumble = norm_peak(rumble * env * (0.74 + 0.26 * mod_w))
    rumble = np.tanh(1.2 * rumble) / np.tanh(1.2)
    layers.append(('rumble', rumble, 0.70))

    # (3) Corpo médio ("o trovão rasgando"): ruído 170–1050 Hz com rasgos
    #     irregulares; dá presença em alto-falantes pequenos e fones, e decai
    #     mais rápido que o rumble para não abafar a gema nem os outros SFX.
    mid = colored(n, rng, 1.0)
    mid = band(mid, 170, 1050, 2)
    mid /= np.std(mid) + 1e-12
    mid_env = env_ad(n, 0.010, 0.30) + 0.42 * env / (np.max(env) + 1e-12)
    tear = 0.42 + 0.58 * telegraph(n, rng, 22, 1.4)
    mid = norm_peak(mid * mid_env * tear)
    mid = np.tanh(1.3 * mid) / np.tanh(1.3)
    layers.append(('corpo', mid, 0.86))

    # (4) Sopro/chiado do deslocamento de ar (bem discreto, 700–4500 Hz).
    air = norm_peak(band(rng.standard_normal(n), 700, 4500, 1))
    air *= env_ad(n, 0.020, 0.13) * (0.60 + 0.40 * telegraph(n, rng, 30, 1.0))
    layers.append(('ar', norm_peak(air), 0.22))

    # (5) Detritos/estalos: crepitar esparso que decai junto com o estrondo.
    bank = crackle_bank(rng, 12, 320, 1900, (0.8, 3.2))
    deb = scatter_crackles(
        n, rng, bank,
        lambda tt: 26.0 * max(0.05, 1.0 - tt / 2.7) ** 1.5,
        lambda tt: math.exp(-tt / 0.55),
        2.8,
    )
    deb *= np.clip((t - 0.03) / 0.06, 0.0, 1.0)
    layers.append(('detritos', norm_peak(deb), 0.12))

    mix = np.zeros(n)
    for _, x, w in layers:
        mix += w * x
    # Saturação suave no conjunto (mais densidade, sem clip).
    mix = np.tanh(1.05 * mix) / np.tanh(1.05)

    # Micro fade inicial e cauda: atenua suavemente de 2,70 s até 0 em 3,40 s.
    ia = int(0.002 * SR)
    mix[:ia] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(ia) / ia)
    i0 = int(2.70 * SR)
    x = np.arange(n - i0) / (n - i0)
    mix[i0:] *= (0.5 + 0.5 * np.cos(np.pi * x)) ** 1.5
    return mix, layers


# ---------------------------------------------------------------------------
# Normalização, codificação OGG Vorbis e relatório
# ---------------------------------------------------------------------------

def band_energy(mix, edges):
    X = np.abs(np.fft.rfft(mix)) ** 2
    f = np.fft.rfftfreq(len(mix), 1.0 / SR)
    tot = np.sum(X) + 1e-20
    return [(f"{lo:g}-{hi:g}Hz", 100.0 * np.sum(X[(f >= lo) & (f < hi)]) / tot) for lo, hi in edges]


def write_ogg(name, mix):
    os.makedirs(AUDIO, exist_ok=True)
    os.makedirs(PREV, exist_ok=True)
    mix = mix - float(np.mean(mix))
    y = mix / (np.max(np.abs(mix)) + 1e-12) * db(PEAK_DB - 0.15)
    wav_path = os.path.join(PREV, name + '.wav')
    sf.write(wav_path, y, SR, subtype='PCM_24')
    out = os.path.join(AUDIO, name + '.ogg')
    for _ in range(5):
        sf.write(out, y, SR, format='OGG', subtype='VORBIS', compression_level=OGG_QUALITY)
        z, sr = sf.read(out, always_2d=False)
        pk_db = float(to_db(np.max(np.abs(z))))
        if pk_db <= PEAK_DB:
            break
        y *= db(PEAK_DB - pk_db) * 0.999
    return out, z, sr


def report(name, mix, layers, edges, windows):
    print(f'\n== {name} ==')
    for lname, x, w in layers:
        print(f'  camada {lname:<8} peso {w:.3f}  pico {to_db(np.max(np.abs(x))):6.1f} dB  rms {to_db(np.sqrt(np.mean(x * x))):6.1f} dB')
    out, z, sr = write_ogg(name, mix)
    size = os.path.getsize(out)
    dur = len(z) / sr
    pk = float(to_db(np.max(np.abs(z))))
    rms = float(to_db(np.sqrt(np.mean(z * z))))
    crest = pk - rms
    dc = float(np.mean(z))
    print(f'  -> {os.path.relpath(out, ROOT)}  {size} B  {size * 8 / dur / 1000:.0f} kbps')
    print(f'     {sr} Hz  {1 if z.ndim == 1 else z.shape[1]} canal(is)  {len(z)} amostras  {dur:.3f} s')
    print(f'     pico {pk:.2f} dBFS  rms {rms:.2f} dBFS  crista {crest:.1f} dB  dc {dc:.5f}  amostras em full scale: {int(np.sum(np.abs(z) >= 0.999))}')
    print('     bandas: ' + '  '.join(f'{k} {v:.1f}%' for k, v in band_energy(z, edges)))
    print('     rms por janela: ' + '  '.join(f'{a:.2f}-{b:.2f}s {to_db(np.sqrt(np.mean(z[int(a * sr):int(b * sr)] ** 2))):.1f}' for a, b in windows))
    print('     primeiras/últimas amostras: %.5f / %.5f' % (z[0], z[-1]))


def main():
    edges_raio = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 6000), (6000, 22050)]
    edges_tro = [(0, 60), (60, 250), (250, 500), (500, 2000), (2000, 6000), (6000, 22050)]
    try:
        from mc_plot import plot  # type: ignore  # noqa: F401
    except Exception:
        pass

    raio, lr = build_raio()
    report('raio_atingir', raio, lr, edges_raio, [(0, 0.02), (0.02, 0.05), (0.05, 0.10), (0.10, 0.20), (0.20, 0.35), (0.35, 0.50), (0.50, 0.62)])
    tro, lt = build_trovao()
    report('trovao', tro, lt, edges_tro, [(0, 0.10), (0.10, 0.25), (0.25, 0.50), (0.50, 1.0), (1.0, 1.5), (1.5, 2.0), (2.0, 2.7), (2.7, 3.4)])


if __name__ == '__main__':
    main()
