"""Signal-only measurements for mono AB WAVs. No render settings or answer key."""

import hashlib
import json
import wave
from pathlib import Path

import numpy as np

FS = 24000
N = FS * 4
FILES = ("Mix", "Kick", "Drums", "Bass", "Guitar", "Keys", "Lead", "Backing", "Pad")
BANDS = ((20, 120), (120, 500), (500, 4000), (4000, 12000))
FIELDS = ("rms", "peak", "20-120", "120-500", "500-4000", "4000-12000")


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def path(i, name):
    if name == "Mix":
        return Path(f"mixes/{i:02d}.wav")
    return Path(f"channels/{i:02d}/{name}.wav")


def read_pcm(p):
    with wave.open(str(p), "rb") as f:
        assert f.getparams()[:4] == (1, 2, FS, 2 * N + FS // 4), str(p)
        return np.frombuffer(f.readframes(f.getnframes()), dtype="<i2").copy()


def levels(raw):
    x = raw.astype(np.float64) / 32768.0
    # One-sided energy bins with Parseval scaling. Identical fades in A and B.
    power = np.abs(np.fft.rfft(x) / len(x)) ** 2
    power[1:-1] *= 2
    hz = np.fft.rfftfreq(len(x), d=1 / FS)
    values = [np.mean(x * x), np.max(np.abs(x)) ** 2]
    assert np.isclose(values[0], np.sum(power), rtol=1e-10, atol=1e-16)
    for lo, hi in BANDS:
        values.append(np.sum(power[(hz >= lo) & (hz < hi)]))
    return [round(float(10 * np.log10(max(v, 1e-12))), 1) for v in values]


def measure(i):
    result = {}
    for name in FILES:
        p = path(i, name)
        raw = read_pcm(p)
        assert len(raw) == 198000 and not np.any(raw[N:-N])
        result[name] = {"a": levels(raw[:N]), "b": levels(raw[-N:]), "sha256": sha(p)}
    return result


def table(rows):
    lines = ["Track | A values | B values"]
    for k in FILES:
        a, b = (rows[k][side] for side in ("a", "b"))
        row = [" ".join(f"{v:.1f}" for v in vals) for vals in (a, b)]
        lines.append(k + " | " + " | ".join(row))
    return "\n".join(lines)


def run():
    Path("measurements").mkdir(exist_ok=True)
    for i in range(1, 13):
        rows = measure(i)
        Path(f"measurements/{i:02d}.json").write_text(json.dumps(rows, indent=2) + "\n")
    print("Measured 12 mixes plus 96 individual channel pairs.")


if __name__ == "__main__":
    run()
