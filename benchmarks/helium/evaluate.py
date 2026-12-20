"""Pairwise scoring with an independent, task-specific DSP rule. No model calls."""

import csv
import hashlib
import json
from pathlib import Path
from statistics import median

from helium_channels import CHOICES, MODEL, packet, readlog, usd
from measure import FIELDS, FILES, measure
from signal_rule import signal_rule


def display(k):
    if k is None:
        return "Unscored"
    if k in ("none", "unsure", "invalid"):
        return {"none": "Leave unchanged", "unsure": "Unsure", "invalid": "No complete answer"}[k]
    assert k in CHOICES
    name, role, direction = k.split("_")
    control = {"low": "low shelf", "high": "high shelf", "level": "fader"}[role]
    sign = "+" if direction == "up" else "−"
    amount = 6 if role == "level" else 9
    return f"{name.title()} {control} {sign}{amount} dB"


def records_by_pair(records, validate_payloads=False):
    groups = {i: [] for i in range(1, 13)}
    for row in records:
        i = row["pair"]
        group = groups[i]
        attempt = len(group) + 1
        assert row["model"] == MODEL and row["fix"] in CHOICES + ["invalid"]
        assert attempt == 1 or (attempt == 2 and group[0]["finish"] == "MAX_TOKENS")
        assert row.get("attempt", attempt) == attempt
        if row["finish"] != "STOP":
            assert row["fix"] == "invalid"
        if validate_payloads:
            sent = packet(i, 640 if attempt == 1 else 1408)
            assert hashlib.sha256(sent).hexdigest() == row["body_sha256"], ("request mismatch", i)
        group.append(row)
    return groups


def usage_summary(records):
    if not records:
        return None
    usages = [r["usage"] for r in records]
    details = [t for u in usages for t in u["promptTokensDetails"]]
    input_tokens = sum(u["promptTokenCount"] for u in usages)
    audio_tokens = sum(t["tokenCount"] for t in details if t["modality"] == "AUDIO")
    text_tokens = sum(t["tokenCount"] for t in details if t["modality"] == "TEXT")
    output_tokens = sum(u["totalTokenCount"] for u in usages) - input_tokens
    assert input_tokens == audio_tokens + text_tokens
    assert all(u["totalTokenCount"] >= u["promptTokenCount"] for u in usages)
    assert all(
        u["totalTokenCount"] - u["promptTokenCount"]
        == u.get("thoughtsTokenCount", 0) + u.get("candidatesTokenCount", 0)
        for u in usages
    )
    return {
        "audio_tokens": audio_tokens,
        "text_tokens": text_tokens,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "cached_tokens": sum(u.get("cachedContentTokenCount", 0) for u in usages),
        "attempts": len(records),
        "list_usd": round(sum(usd(u) for u in usages), 9),
    }


def method_summary(rows, key, groups=None):
    counted = [r for r in rows if r[key] is not None]
    count = len(counted)
    result = {"n": count, "correct": sum(r[key] == r["target"] for r in counted)}
    for category in ("level", "EQ", "control", "changed"):
        subset = [
            r
            for r in counted
            if (r["category"] == category if category != "changed" else r["category"] != "control")
        ]
        result[category] = {"n": len(subset), "correct": sum(r[key] == r["target"] for r in subset)}
    result["false_edits"] = sum(
        r["category"] == "control" and r[key] not in ("none", "unsure", "invalid") for r in counted
    )
    result["unsure"] = sum(r[key] == "unsure" for r in counted)
    result["invalid"] = sum(r[key] == "invalid" for r in counted)
    if groups and count:
        firsts = [g[0] for g in groups.values() if g]
        records = [v for g in groups.values() for v in g]
        times = [v["request_seconds"] for v in firsts]
        elapsed = [sum(v["request_seconds"] for v in g) for g in groups.values() if g]
        result.update(
            first=usage_summary(firsts),
            all=usage_summary(records),
            median_s=round(median(times), 5),
            min_s=min(times),
            max_s=max(times),
            median_including_retries_s=round(median(elapsed), 5),
            per_hour_usd_at_30s=round(120 * sum(usd(r["usage"]) for r in firsts) / len(firsts), 6),
            first_correct=sum(
                firsts_row["fix"] == rows[firsts_row["pair"] - 1]["target"] for firsts_row in firsts
            ),
        )
    return result


def evaluate(complete=True, check_requests=True):
    truth = json.loads(Path("mix-truth.json").read_text())
    assert [t["pair"] for t in truth] == list(range(1, 13))
    old = records_by_pair(readlog(Path("pairs.jsonl")) + readlog(Path("retries.jsonl")))
    new = records_by_pair(readlog(), check_requests)
    assert all(old.values())
    if complete and not all(new.values()):
        raise ValueError(
            "This run is incomplete. Use --partial for a clearly labeled progress report."
        )
    previous = list(
        csv.DictReader(Path("mix-repairs.csv").read_text(encoding="utf-8-sig").splitlines())
    )
    rows = []
    meters = []
    for i in range(1, 13):
        t = truth[i - 1]
        prev = previous[i - 1]
        if check_requests:
            measured = measure(i)
            assert measured == json.loads(Path(f"measurements/{i:02d}.json").read_text())
        else:
            measured = json.loads(Path(f"measurements/{i:02d}.json").read_text())
        assert measured["Mix"]["sha256"] == t["sha256"]
        for name in FILES:
            mr = {"pair": i, "track": name}
            for j, f in enumerate(FIELDS):
                a, b = measured[name]["a"][j], measured[name]["b"][j]
                mr[f"A_{f}_dBFS"] = a
                mr[f"B_{f}_dBFS"] = b
                mr[f"B_minus_A_{f}_dB"] = round(b - a, 1)
            meters.append(mr)
        original = old[i][-1]["fix"]
        target = t["fix"]
        assert (
            original == prev["recommended"]
            and target == prev["expected"]
            and t["change"] == prev["fault"]
        )
        assert display(target) == prev["needed"] and display(original) == prev["suggestion"]
        combined = new[i][-1]["fix"] if new[i] else None
        rule = signal_rule(measured)
        row = {
            "pair": i,
            "category": prev["category"],
            "inserted": t["change"],
            "target": target,
            "mix_only": original,
            "channels_and_dsp": combined,
            "dsp_rule": rule,
        }
        for k in list(row)[2:]:
            row[k + "_label"] = display(row[k])
        for k in ("mix_only", "channels_and_dsp", "dsp_rule"):
            row[k + "_correct"] = None if row[k] is None else row[k] == target
        for k, g in [("mix_only", old[i]), ("channels_and_dsp", new[i])]:
            row[k + "_first_s"] = g[0]["request_seconds"] if g else None
            row[k + "_first_answer"] = g[0]["fix"] if g else None
            row[k + "_attempts"] = len(g)
            row[k + "_all_s"] = round(sum(v["request_seconds"] for v in g), 4) if g else None
            row[k + "_list_usd"] = round(sum(usd(v["usage"]) for v in g), 9) if g else None
        rows.append(row)
    scored = [r for r in rows if r["channels_and_dsp"] is not None]
    summary = {
        "mix_only": method_summary(rows, "mix_only", old),
        "channels_and_dsp": method_summary(rows, "channels_and_dsp", new),
        "dsp_rule": method_summary(rows, "dsp_rule"),
        "paired": {
            "n": len(scored),
            "improved": sum(
                not r["mix_only_correct"] and r["channels_and_dsp_correct"] for r in scored
            ),
            "regressed": sum(
                r["mix_only_correct"] and not r["channels_and_dsp_correct"] for r in scored
            ),
            "same_result": sum(
                r["mix_only_correct"] == r["channels_and_dsp_correct"] for r in scored
            ),
        },
        "rejections_excluded": len(readlog(Path("rejections.jsonl"))),
    }
    assert summary["mix_only"]["correct"] == 3
    assert summary["mix_only"]["all"]["list_usd"] == 0.053802
    assert summary["mix_only"]["median_s"] == 3.695
    assert summary["dsp_rule"]["correct"] == 12
    return rows, meters, summary


def write_csv(path, rows):
    with Path(path).open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def output(complete=True):
    rows, meters, summary = evaluate(complete=complete)
    write_csv("comparison.csv", rows)
    write_csv("signal-levels.csv", meters)
    Path("summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    return rows, summary


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--partial", action="store_true")
    args = parser.parse_args()
    rows, summary = output(not args.partial)
    for m in ("mix_only", "channels_and_dsp", "dsp_rule"):
        s = summary[m]
        print(
            m,
            f"{s['correct']}/{s['n']}",
            s["changed"],
            "changes",
            s["false_edits"],
            "unneeded edits",
            s.get("median_s"),
            "s",
            s.get("all", {}).get("list_usd"),
            "USD",
        )
    print(summary["paired"])
