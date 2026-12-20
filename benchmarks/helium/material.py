"""Re-render the six synthetic AI-SoundGuy samples used in the earlier local Gemma run."""

import array
import hashlib
import io
import json
import math
import subprocess
import sys
import wave
from pathlib import Path

prompt = 'Listen to this music clip. Which is the best description of the sound? Reply in JSON with a single key "label" and the value "bass" for a pitched bass line or "drums" for snare and hat percussion.'
order = [(1, 5), (0, 0), (0, 10), (1, 0), (1, 10), (0, 5)]


def make(directory):
    if sys.byteorder != "little":
        raise ValueError("Use little-endian host")
    render = """import {demoStems} from "./src/audio/demo.ts"; const {tracks,rate}=demoStems();for(const band of [1,2])process.stdout.write(Buffer.from(tracks[band].buffer));"""
    out = subprocess.check_output(["node", "--input-type=module", "-e", render], cwd=directory)
    stems = array.array("f", out)
    n = len(stems) // 2
    assert n == int(19.2 * 24000)
    Path("clips").mkdir(exist_ok=True)
    truth = []
    for i, (track, offset) in enumerate(order, 1):
        start = n * track + offset * 24000
        s = stems[start : start + 96000]
        gain = 10 ** (-28 / 20) / math.sqrt(sum(x * x for x in s) / len(s))
        assert max(abs(x) * gain for x in s) < 1
        b = io.BytesIO()
        with wave.open(b, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(24000)
            w.writeframes(array.array("h", (round(x * gain * 32767) for x in s)).tobytes())
        f = Path(f"clips/{i:02d}.wav")
        f.write_bytes(b.getvalue())
        truth.append(
            {
                "clip": i,
                "actual": ["drums", "bass"][track],
                "offset": offset,
                "sha256": hashlib.sha256(b.getvalue()).hexdigest(),
            }
        )
    Path("truth.json").write_text(json.dumps(truth, indent=2) + "\n")


def clip(i):
    b = Path(f"clips/{i:02d}.wav").read_bytes()
    assert (
        hashlib.sha256(b).hexdigest() == json.loads(Path("truth.json").read_text())[i - 1]["sha256"]
    )
    return b


if __name__ == "__main__":
    make(sys.argv[1])
