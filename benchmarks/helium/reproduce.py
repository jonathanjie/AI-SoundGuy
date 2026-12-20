"""Reproduce the published partial benchmark from the local synth, without API calls."""

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ARCHIVE = HERE / "archived"
BUILD = HERE / "build"
PROJECT = HERE.parents[1]


def run(file, *args):
    env = {**os.environ, "OPENBLAS_NUM_THREADS": "1"}
    env.pop("GEMINI_API_KEY", None)
    subprocess.run([sys.executable, str(HERE / file), *args], cwd=BUILD, env=env, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", action="store_true", help="Also test the local audio player")
    args = parser.parse_args()
    if not __debug__ or os.environ.get("PYTHONOPTIMIZE"):
        raise SystemExit("Run without Python optimization so all verification checks are active.")
    BUILD.mkdir(exist_ok=True)
    # Never replace extra responses from a deliberate follow-up experiment.
    for name in ("responses.jsonl", "rejections.jsonl"):
        target = BUILD / name
        if target.exists() and target.read_bytes() != (ARCHIVE / name).read_bytes():
            raise SystemExit(f"Preserve your local run by renaming {BUILD} before rebuilding.")
    for file in ARCHIVE.iterdir():
        if file.suffix in (".jsonl", ".txt") or file.name in ("questions.json", "mix-repairs.csv"):
            shutil.copyfile(file, BUILD / file.name)
    shutil.copyfile(HERE / "player-template.html", BUILD / "player-template.html")
    run("material.py", str(PROJECT))
    run("mixes.py", str(PROJECT))
    run("render_channels.py")
    run("measure.py")
    run("make_player.py", "--partial")
    for source in ARCHIVE.iterdir():
        if source.is_file() and (BUILD / source.name).read_bytes() != source.read_bytes():
            raise SystemExit(f"Archived evidence mismatch: {source.name}")
    run("test_benchmark.py", "-v")
    if args.browser:
        run("test_player.py")
    print(f"Verified the saved benchmark. Open {BUILD / 'AI-SoundGuy-Helium.html'}")


if __name__ == "__main__":
    main()
