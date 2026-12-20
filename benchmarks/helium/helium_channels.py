"""Gemini Helium A/B experiment. Running this file explicitly sends synthetic audio to Google."""

import base64
import hashlib
import json
import os
import re
import sys
import time
from getpass import getpass
from pathlib import Path

import httpx

from measure import FILES, measure, path, table

MODEL = "gemini-helium"
URL = "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent"
CHOICES = [
    "none",
    "bass_level_down",
    "bass_level_up",
    "drums_level_down",
    "drums_level_up",
    "bass_low_down",
    "bass_low_up",
    "drums_high_down",
    "drums_high_up",
    "unsure",
]
BASE = json.loads(Path("questions.json").read_text())["mix"]
GUIDE = (
    "Each labeled WAV uses this same A / silence / B timing. Mix is the original full mix. "
    "The other eight WAVs are the separate, synchronized channels that sum to it. "
    "Here are signal measurements from the WAVs for A and B. Each set lists overall RMS, "
    "sample peak, then RMS in four frequency bands (20–120, 120–500, 500–4000, 4000–12000 Hz), "
    "all in dBFS. Use the audio and measurements to choose the correction."
)
LOG = Path("responses.jsonl")
REJECT = Path("rejections.jsonl")


def settings(cap):
    schema = {
        "type": "object",
        "properties": {"fix": {"type": "string", "enum": CHOICES}},
        "required": ["fix"],
        "additionalProperties": False,
    }
    return {
        "temperature": 0,
        "thinkingConfig": {"thinkingLevel": "LOW"},
        "maxOutputTokens": cap,
        "responseMimeType": "application/json",
        "responseJsonSchema": schema,
    }


def packet(i, cap=640):
    # This code has no access to the scoring data in the isolated request directory.
    rows = measure(i)
    assert rows == json.loads(Path(f"measurements/{i:02d}.json").read_text())
    parts = []
    for label in FILES:
        audio = path(i, label).read_bytes()
        assert len(audio) == 396044
        parts.append({"text": label + " (A then B)"})
        parts.append(
            {
                "inlineData": {
                    "mimeType": "audio/wav",
                    "data": base64.b64encode(audio).decode("ascii"),
                }
            }
        )
    parts.append({"text": BASE + "\n\n" + GUIDE + "\n" + table(rows)})
    body = {"contents": [{"role": "user", "parts": parts}], "generationConfig": settings(cap)}
    return json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def decode(msg):
    candidate = (msg.get("candidates") or [{}])[0]
    value = "".join(
        p.get("text", "")
        for p in candidate.get("content", {}).get("parts", [])
        if not p.get("thought")
    )
    try:
        obj = json.loads(value)
    except (ValueError, TypeError):
        obj = {}
    reason = candidate.get("finishReason")
    valid = reason == "STOP" and type(obj) == dict and set(obj) == {"fix"} and obj["fix"] in CHOICES
    return (obj["fix"] if valid else "invalid"), reason


def usd(usage):
    inp = usage["promptTokenCount"]
    cached = usage.get("cachedContentTokenCount", 0)
    out = usage["totalTokenCount"] - inp
    return ((inp - cached) * 1.50 + cached * 0.075 + out * 7.50) / 1e6


def readlog(p=LOG):
    return [json.loads(s) for s in p.read_text().splitlines()] if p.exists() else []


def write(p, record):
    with p.open("a") as f:
        f.write(json.dumps(record, separators=(",", ":")) + "\n")
        f.flush()
        os.fsync(f.fileno())


def run(key, first=False):
    with httpx.Client(timeout=80, follow_redirects=False) as client:
        for attempt in [1, 2]:
            for i in range(1, 13):
                records = readlog()
                prior = [r for r in records if r["pair"] == i]
                if attempt == 1 and prior:
                    continue
                if attempt == 2 and (len(prior) != 1 or prior[0]["finish"] != "MAX_TOKENS"):
                    continue
                cap = 640 if attempt == 1 else 1408
                total = sum(usd(r["usage"]) for r in records)
                if total + (5200 * 1.5 + cap * 7.5) / 1e6 > 0.165:
                    print("Paused at the experiment cost guard.", round(total, 6))
                    return
                body = packet(i, cap)
                sent_hash = hashlib.sha256(body).hexdigest()
                started = time.perf_counter()
                try:
                    r = client.post(
                        URL,
                        headers={"x-goog-api-key": key, "Content-Type": "application/json"},
                        content=body,
                    )
                except httpx.HTTPError as ex:
                    print(type(ex).__name__, "delivery uncertain, stopped.")
                    return
                elapsed = round(time.perf_counter() - started, 4)
                if r.status_code != 200:
                    rec = {
                        "pair": i,
                        "attempt": attempt,
                        "code": r.status_code,
                        "request_seconds": elapsed,
                    }
                    try:
                        err = r.json()["error"]
                        rec["status"] = err.get("status")
                        rec["reasons"] = [
                            v["reason"] for v in err.get("details", []) if "reason" in v
                        ]
                        rec["delay"] = [
                            v["retryDelay"] for v in err.get("details", []) if "retryDelay" in v
                        ]
                        rec["limits"] = [
                            v.get("quotaId")
                            for d in err.get("details", [])
                            for v in d.get("violations", [])
                        ]
                        if r.status_code == 400:
                            print(
                                "Request issue:",
                                re.sub(
                                    r"AIza[0-9A-Za-z_-]{35}",
                                    "[redacted]",
                                    err.get("message", "").replace(key, "[redacted]"),
                                )[:240],
                            )
                    except (ValueError, TypeError, KeyError, AttributeError):
                        rec["unparsed_error"] = True
                    print("Rejected", rec, flush=True)
                    write(REJECT, rec)
                    return
                msg = r.json()
                choice, finish = decode(msg)
                u = msg.get("usageMetadata", {})
                record = {
                    "pair": i,
                    "attempt": attempt,
                    "model": msg.get("modelVersion", MODEL),
                    "fix": choice,
                    "finish": finish,
                    "request_seconds": elapsed,
                    "usage": u,
                    "body_sha256": sent_hash,
                }
                write(LOG, record)
                audio = sum(
                    x["tokenCount"]
                    for x in u.get("promptTokensDetails", [])
                    if x["modality"] == "AUDIO"
                )
                print(
                    "Recorded",
                    i,
                    attempt,
                    choice,
                    finish,
                    elapsed,
                    "s. Audio",
                    audio,
                    "input",
                    u.get("promptTokenCount"),
                    "output",
                    u.get("totalTokenCount", 0) - u.get("promptTokenCount", 0),
                    "USD",
                    round(usd(u), 7),
                    flush=True,
                )
                if not audio or not u:
                    print("Stop to inspect usage.")
                    return
                if first:
                    return
                if i != 12:
                    time.sleep(1.1)
    print("Finished", len(readlog()), "calls.", flush=True)


def main():
    if sys.argv[1:] not in (["--first"], ["--run"]):
        raise SystemExit(
            "Use --first for a single paid request or --run to resume a complete trial."
        )
    key = os.getenv("GEMINI_API_KEY") or getpass("Google trial key (hidden): ").strip()
    if not key:
        raise SystemExit("Empty key.")
    run(key, first=sys.argv[1] == "--first")


if __name__ == "__main__":
    main()
