"""Generate paired comparisons from the same demo and the original six WAVs."""

import hashlib
import io
import json
import random
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
from scipy.signal import sosfilt

from material import clip

Fs = 24000


def rms(x):
    return np.sqrt(np.mean(x * x, axis=-1))


def db(x):
    return 20 * np.log10(np.maximum(1e-12, x))


def shelf(x, kind, frequency, gain):
    # RBJ Audio EQ Cookbook, shelf slope S=1
    A = 10 ** (gain / 40)
    w = 2 * np.pi * frequency / Fs
    c = np.cos(w)
    v = np.sqrt(2 * A) * np.sin(w)
    a = A + 1
    b = A - 1
    if kind == "low":
        top = [A * (a - b * c + v), 2 * A * (b - a * c), A * (a - b * c - v)]
        bottom = [a + b * c + v, -2 * (b + a * c), a + b * c - v]
    else:
        top = [A * (a + b * c + v), -2 * A * (b + a * c), A * (a + b * c - v)]
        bottom = [a - b * c + v, 2 * (b - a * c), a - b * c - v]
    y = sosfilt(np.array([top + bottom]) / bottom[0], x)
    return y * (rms(x) / rms(y))


def read(i):
    with wave.open(io.BytesIO(clip(i))) as f:
        return np.frombuffer(f.readframes(96000), dtype="<i2").astype("float64") / 32767


def render(src):
    code = """import {demoStems} from "./src/audio/demo.ts";for(const t of demoStems().tracks)process.stdout.write(Buffer.from(t.buffer))"""
    raw = subprocess.check_output(["node", "--input-type=module", "-e", code], cwd=src)
    stems = np.frombuffer(raw, dtype="<f4").astype("float64").reshape(8, -1)
    original = {
        (r["actual"], r["offset"]): read(r["clip"])
        for r in json.loads(Path("truth.json").read_text())
    }
    cases = [
        (0, "none"),
        (5, "none"),
        (10, "none"),
        (5, "none"),
        (0, "bass_level_up"),
        (5, "bass_level_down"),
        (5, "drums_level_up"),
        (10, "drums_level_down"),
        (10, "bass_low_up"),
        (0, "bass_low_down"),
        (0, "drums_high_up"),
        (10, "drums_high_down"),
    ]
    # One unique control at 15 s uses the same sample generator as the six
    # original clips. No file name or offset is sent to the model.
    cases[3] = (15, "none")
    random.Random(2351).shuffle(cases)
    Path("mixes").mkdir(exist_ok=True)
    truth = []
    for num, (at, change) in enumerate(cases, 1):
        tracks = stems[:, at * Fs : (at + 4) * Fs].copy()
        nominal = np.array([-31, -28, -28, -35, -35, -31, -38, -38])
        tracks *= ((10 ** (nominal / 20)) / rms(tracks))[:, None]
        if at != 15:
            tracks[1] = original[("drums", at)]
            tracks[2] = original[("bass", at)]
        modified = tracks.copy()
        fix = "none"
        if change != "none":
            which, control, direction = change.split("_")
            idx = 2 if which == "bass" else 1
            sign = 1 if direction == "up" else -1
            if control == "level":
                modified[idx] *= 10 ** (sign * 6 / 20)
            else:
                modified[idx] = shelf(
                    modified[idx], control, 120 if control == "low" else 4000, sign * 9
                )
            fix = "_".join([which, control, "down" if sign == 1 else "up"])
            if control != "level":
                assert abs(db(rms(modified[idx]) / rms(tracks[idx]))) < 1e-6
            else:
                assert abs(db(rms(modified[idx]) / rms(tracks[idx])) - 6 * sign) < 1e-6
        # Fixed attenuation, identical in both halves and across all cases.
        a, b = tracks.sum(axis=0) * 0.5, modified.sum(axis=0) * 0.5
        for x in (a, b):
            f = np.sin(np.linspace(0, np.pi / 2, 480)) ** 2
            x[: len(f)] *= f
            x[-len(f) :] *= f[::-1]
        joined = np.concatenate([a, np.zeros(6000), b])
        assert max(abs(joined)) < 0.99
        raw = (joined * 32767).round().astype("<i2")
        assert np.array_equal(raw[: 4 * Fs], raw[-4 * Fs :]) == (fix == "none")
        path = Path(f"mixes/{num:02d}.wav")
        with wave.open(str(path), "wb") as w:
            w.setparams((1, 2, Fs, 0, "NONE", "NONE"))
            w.writeframes(raw.tobytes())
        truth.append(
            {
                "pair": num,
                "offset": at,
                "change": change,
                "fix": fix,
                "peak_dbfs": round(float(db(max(abs(joined)))), 2),
                "reference_rms": round(float(db(rms(a))), 2),
                "modified_rms": round(float(db(rms(b))), 2),
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            }
        )
    Path("mix-truth.json").write_text(json.dumps(truth, indent=2) + "\n")


if __name__ == "__main__":
    render(sys.argv[1])
