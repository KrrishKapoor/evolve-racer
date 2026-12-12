"""Synthesizes the background track from scratch with numpy: no samples, no loops, no third-party audio.

    python3 demo-video-opus/music.py <seconds> <out.wav>

A calm piece at 76 BPM in D major: a soft pad, a plucked arpeggio, a sine bass and a few bell notes,
through a simple convolution reverb. It builds slowly, peaks around the clean-lap section and thins
out for the end card.
"""
import sys
import wave

import numpy as np

SR = 48000
BPM = 76
BEAT = 60 / BPM
BAR = 4 * BEAT
rng = np.random.default_rng(7)


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


def env_adsr(n, a, d, s, r):
    """Linear-ish ADSR in samples; n is the total length including release."""
    e = np.ones(n) * s
    a, d, r = int(a * SR), int(d * SR), int(r * SR)
    a = max(a, 1)
    e[:a] = np.linspace(0, 1, a) ** 2
    e[a:a + d] = np.linspace(1, s, len(e[a:a + d]))
    if r > 0:
        e[-r:] *= np.linspace(1, 0, r) ** 1.5
    return e


def pad_voice(f, dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    for det in (-0.08, 0.0, 0.07):  # three slightly detuned oscillators
        ff = f * 2 ** (det / 12)
        ph = rng.uniform(0, 2 * np.pi)
        # Soft saw-like tone from a few decaying harmonics.
        for k, amp in ((1, 1.0), (2, 0.32), (3, 0.14), (4, 0.06)):
            out += amp * np.sin(2 * np.pi * ff * k * t + ph * k)
    trem = 1 + 0.06 * np.sin(2 * np.pi * 0.23 * t + rng.uniform(0, 6))
    return out * trem * env_adsr(n, 1.6, 0.5, 0.85, 1.8) / 3


def pluck(f, dur=1.6):
    n = int(dur * SR)
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t * 6) + 0.12 * np.sin(2 * np.pi * 3 * f * t) * np.exp(-t * 10)
    e = np.exp(-t * 3.2) * np.minimum(1, t / 0.004)
    return tone * e


def bell(f, dur=3.5):
    n = int(dur * SR)
    t = np.arange(n) / SR
    # Simple inharmonic partials for a soft glassy bell.
    parts = ((1, 1.0, 1.4), (2.76, 0.32, 2.6), (5.4, 0.12, 4.0), (2.0, 0.25, 1.9))
    out = sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t * d) for r, a, d in parts)
    return out * np.minimum(1, t / 0.006)


def bass(f, dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * f * t) + 0.18 * np.sin(2 * np.pi * 2 * f * t)
    return tone * env_adsr(n, 0.05, 0.4, 0.7, 0.5)


def add(buf, sig, at, gain=1.0, pan=0.0):
    i = int(at * SR)
    if i >= buf.shape[1]:
        return
    sig = sig[: buf.shape[1] - i]
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    buf[0, i:i + len(sig)] += sig * gain * l * 1.414
    buf[1, i:i + len(sig)] += sig * gain * r * 1.414


def reverb(x, seconds=3.2, mix=0.32):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.empty_like(x)
    for c in range(2):
        ir = rng.standard_normal(n) * np.exp(-t * 6.9 / seconds)
        # Darken the tail: average neighbouring samples a few times.
        for _ in range(6):
            ir = 0.5 * (ir + np.roll(ir, 1))
        ir[: int(0.012 * SR)] = 0  # predelay
        ir /= np.sqrt(np.sum(ir ** 2))
        size = 1 << int(np.ceil(np.log2(len(x[c]) + n)))
        wet = np.fft.irfft(np.fft.rfft(x[c], size) * np.fft.rfft(ir, size), size)[: len(x[c])]
        out[c] = (1 - mix) * x[c] + mix * wet * 0.9
    return out


def main():
    total = float(sys.argv[1]) if len(sys.argv) > 1 else 70.0
    path = sys.argv[2] if len(sys.argv) > 2 else 'music.wav'
    n = int((total + 0.5) * SR)
    buf = np.zeros((2, n))
    dry = np.zeros((2, n))  # bass stays out of the reverb so the low end stays clean

    # D major: Dmaj9, Bm7, Gmaj7, Asus4 -> A. MIDI notes; pads voiced around middle C.
    chords = [
        (50, [62, 66, 69, 73, 76]),  # D: D F# A C# E
        (47, [62, 66, 69, 71, 74]),  # Bm7: B D F# A
        (43, [62, 66, 67, 71, 74]),  # Gmaj7: G B D F#
        (45, [61, 64, 69, 71, 74]),  # A(add9) with sus feel
    ]
    bars = int(np.ceil(total / BAR)) + 1
    arp_pattern = [0, 2, 3, 1, 4, 2, 3, 1]  # indexes into the chord tones, eighth notes
    melody = {  # bar -> list of (beat, midi) bell notes, sparse
        4: [(0, 78), (2.5, 76)], 6: [(0, 74), (1.5, 76), (3, 73)],
        8: [(0, 81), (2, 78)], 10: [(0, 79), (1.5, 78), (3, 76)],
        12: [(0, 78), (2.5, 81)], 14: [(0, 83), (2, 81), (3, 78)],
        16: [(0, 78), (2, 76)], 18: [(0, 74)],
    }

    for b in range(bars):
        t0 = b * BAR
        if t0 > total:
            break
        root, tones = chords[(b // 1) % 4]
        # Intensity curve over the piece: 0 at start, full in the middle, thinning at the end.
        prog = t0 / total
        # Pad always, slowly swelling in.
        pad_gain = 0.09 * min(1, 0.45 + t0 / 10)
        for k, m in enumerate(tones[:4]):
            add(buf, pad_voice(hz(m), BAR + 1.6), t0, pad_gain / 2.2, pan=(k - 1.5) * 0.35)
        # Arpeggio enters after the intro and leaves for the final bars.
        if 2 <= b and prog < 0.9:
            g = 0.075 * min(1, (b - 1) / 3)
            for e, idx in enumerate(arp_pattern):
                m = tones[idx % len(tones)] + (12 if e in (4,) and b % 2 else 0)
                vel = 0.8 + 0.2 * rng.random()
                add(buf, pluck(hz(m)), t0 + e * BEAT / 2, g * vel, pan=0.35 if e % 2 else -0.35)
        # Bass from bar 4.
        if 4 <= b and prog < 0.94:
            g = 0.075 * min(1, (b - 3) / 3)  # eases in over three bars
            add(dry, bass(hz(root - 12), BEAT * 2.2), t0, g)
            add(dry, bass(hz(root - 12), BEAT * 1.6), t0 + 2.5 * BEAT, g * 0.7)
        for beat, m in melody.get(b, []):
            add(buf, bell(hz(m)), t0 + beat * BEAT, 0.05, pan=0.15)

    # Final chord rings out under the end card.
    end_t = max(0, total - 7.5)
    for k, m in enumerate([62, 66, 69, 73, 78]):
        add(buf, pad_voice(hz(m), 7.5), end_t, 0.05, pan=(k - 2) * 0.3)
    add(buf, bell(hz(74), 5), end_t + 0.2, 0.05)

    buf = reverb(buf) + dry
    # Gentle fades and normalisation (final loudness is set again by ffmpeg loudnorm).
    fade_in, fade_out = int(1.5 * SR), int(4.0 * SR)
    ramp = np.ones(n)
    ramp[:fade_in] = np.linspace(0, 1, fade_in) ** 2
    ramp[-fade_out:] = np.linspace(1, 0, fade_out) ** 1.6
    buf *= ramp
    buf = np.tanh(buf / np.max(np.abs(buf)) * 1.1) * 0.89
    pcm = (buf.T * 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f'wrote {path} ({total:.1f} s)')


if __name__ == '__main__':
    main()
