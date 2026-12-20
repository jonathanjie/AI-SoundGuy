"""Render one self-contained stereo-safe mono A/B player with no API dependency."""

import argparse
import base64
import hashlib
import json
from pathlib import Path

from evaluate import output
from helium_channels import BASE, GUIDE
from measure import FILES, N, path, read_pcm


def build(destination, partial=False):
    rows, summary = output(not partial)
    audio = []
    unique = {}

    def index(raw):
        sha = hashlib.sha256(raw).hexdigest()
        if sha not in unique:
            unique[sha] = len(audio)
            audio.append(base64.b64encode(raw).decode("ascii"))
        assert base64.b64decode(audio[unique[sha]]) == raw
        return unique[sha]

    for row in rows:
        i = row["pair"]
        measurement = json.loads(Path(f"measurements/{i:02d}.json").read_text())
        tracks = []
        for name in FILES:
            pcm = read_pcm(path(i, name))
            m = measurement[name]
            tracks.append(
                {
                    "name": name,
                    "a": m["a"],
                    "b": m["b"],
                    "audio": [index(pcm[:N].tobytes()), index(pcm[-N:].tobytes())],
                }
            )
        row["tracks"] = tracks
    assert len(audio) == 52
    payload = {"rows": rows, "s": summary, "audio": audio, "prompt": BASE + "\n\n" + GUIDE}
    body = json.dumps(payload, ensure_ascii=True, separators=(",", ":"), allow_nan=False).replace(
        "<", r"\u003c"
    )
    template = Path("player-template.html").read_text()
    assert template.count("__DATA__") == 1
    destination.write_text(template.replace("__DATA__", body), encoding="utf-8")
    print(
        f"Built {destination.name}. {len(audio)} distinct four-second extracts • 108 pairs • {destination.stat().st_size:,} bytes"
    )
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "destination", type=Path, nargs="?", default=Path("AI-SoundGuy-Helium.html")
    )
    parser.add_argument(
        "--partial", action="store_true", help="Mark unavailable model answers as pending."
    )
    args = parser.parse_args()
    build(args.destination, args.partial)
