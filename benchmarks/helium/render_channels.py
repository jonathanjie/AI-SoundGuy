"""Re-create the original eight tracks and verify the sum against every archived sample.

Only this step and offline scoring use the answer key. The network client only
opens finished recordings and their signal measurements.
"""

import json
import subprocess
import wave
from pathlib import Path

import numpy as np

from measure import FILES, FS, N, path, read_pcm, sha
from mixes import read, rms, shelf


def write_wav(p, samples):
    p.parent.mkdir(exist_ok=True, parents=True)
    assert np.max(np.abs(samples)) < 1
    with wave.open(str(p), "wb") as f:
        f.setparams((1, 2, FS, 0, "NONE", "NONE"))
        f.writeframes(np.rint(samples * 32767).astype("<i2").tobytes())


def main():
    code = """import {demoStems} from "./src/audio/demo.ts";for(const t of demoStems().tracks)process.stdout.write(Buffer.from(t.buffer))"""
    raw = subprocess.check_output(
        ["node", "--input-type=module", "-e", code], cwd=Path(__file__).resolve().parents[2]
    )
    stems = np.frombuffer(raw, dtype="<f4").astype("float64").reshape(8, -1)
    original = {
        (r["actual"], r["offset"]): read(r["clip"])
        for r in json.loads(Path("truth.json").read_text())
    }
    truth = json.loads(Path("mix-truth.json").read_text())
    assert len(truth) == 12
    fade = np.sin(np.linspace(0, np.pi / 2, 480)) ** 2

    def tapered(x):
        y = x * 0.5
        y[..., :480] *= fade
        y[..., -480:] *= fade[::-1]
        return y

    max_error = 0
    for i, test in enumerate(truth, 1):
        assert i == test["pair"]
        start = test["offset"] * FS
        a = stems[:, start : start + N].copy()
        nominal = np.array([-31, -28, -28, -35, -35, -31, -38, -38])
        a *= ((10 ** (nominal / 20)) / rms(a))[:, None]
        if test["offset"] != 15:
            for index, name in [(1, "drums"), (2, "bass")]:
                a[index] = original[(name, test["offset"])]
        b = a.copy()
        if test["change"] != "none":
            src, kind, direction = test["change"].split("_")
            idx = {"bass": 2, "drums": 1}[src]
            sign = {"up": 1, "down": -1}[direction]
            if kind == "level":
                b[idx] *= 10 ** (sign * 6 / 20)
            else:
                b[idx] = shelf(b[idx], kind, {"low": 120, "high": 4000}[kind], sign * 9)
        mix_path = path(i, "Mix")
        assert sha(mix_path) == test["sha256"]
        original_mix = read_pcm(mix_path)
        expected = np.concatenate(
            [tapered(a.sum(axis=0)), np.zeros(FS // 4), tapered(b.sum(axis=0))]
        )
        assert np.array_equal(np.rint(expected * 32767).astype("<i2"), original_mix), i
        all_stems = np.concatenate([tapered(a), np.zeros((8, FS // 4)), tapered(b)], axis=1)
        assert np.max(np.abs(expected - all_stems.sum(axis=0))) < 1e-14
        for r, name in enumerate(FILES[1:]):
            write_wav(path(i, name), all_stems[r])
        quantized_sum = sum(read_pcm(path(i, name)).astype("int32") for name in FILES[1:])
        max_error = max(max_error, int(np.max(np.abs(quantized_sum - original_mix))))
    assert max_error <= 4
    print("12/12 master WAVs matched their recorded hashes and every regenerated sample.")
    print(
        "After rounding the stems independently to 16 bits, peak summing difference in PCM counts:",
        max_error,
    )


if __name__ == "__main__":
    main()
