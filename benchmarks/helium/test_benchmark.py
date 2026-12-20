"""Offline checks only. No network methods are invoked."""

import base64
import copy
import hashlib
import json
import math
import unittest
from pathlib import Path

import numpy as np

from evaluate import evaluate, records_by_pair
from helium_channels import BASE, CHOICES, GUIDE, decode, packet, readlog, settings
from measure import FILES, FS, N, levels, measure, path, read_pcm, sha, table
from signal_rule import signal_rule


class AudioTest(unittest.TestCase):
    def test_original_masters_and_channel_sums(self):
        checks = json.loads(Path("mix-truth.json").read_text())
        self.assertEqual(len(checks), 12)
        changes = 0
        for i, item in enumerate(checks, 1):
            self.assertEqual(item["pair"], i)
            master = path(i, "Mix")
            self.assertEqual(sha(master), item["sha256"])
            full = read_pcm(master)
            self.assertEqual(len(full), 198000)
            self.assertFalse(np.any(full[N:-N]))
            self.assertEqual(np.array_equal(full[:N], full[-N:]), item["change"] == "none")
            channels = [read_pcm(path(i, name)) for name in FILES[1:]]
            summed = np.array(channels, dtype="int32").sum(axis=0)
            self.assertLessEqual(np.max(np.abs(summed - full)), 4)
            changed = [
                name
                for name, s in zip(FILES[1:], channels, strict=True)
                if not np.array_equal(s[:N], s[-N:])
            ]
            expected = [] if item["change"] == "none" else [item["change"].split("_")[0].title()]
            self.assertEqual(changed, expected)
            if changed:
                changes += 1
        self.assertEqual(changes, 8)

    def test_tone_bins_and_scale(self):
        for frequency, idx in [
            (50, 2),
            (120, 3),
            (320, 3),
            (500, 4),
            (1800, 4),
            (4000, 5),
            (7200, 5),
        ]:
            x = np.rint(16384 * np.sin(2 * np.pi * np.arange(N) * frequency / FS)).astype("<i2")
            report = levels(x)
            self.assertAlmostEqual(report[0], -9.0, delta=0.1)
            self.assertAlmostEqual(report[idx], report[0], delta=0.1)
            self.assertTrue(all(v < -85 for n, v in enumerate(report) if n >= 2 and n != idx))
        self.assertEqual(levels(np.zeros(N, dtype="<i2")), [-120] * 6)

    def test_raw_meters_and_rule(self):
        rows, meters, summary = evaluate(complete=False, check_requests=False)
        self.assertEqual(len(meters), 108)
        self.assertEqual(summary["dsp_rule"]["correct"], 12)
        self.assertEqual(summary["mix_only"]["correct"], 3)
        self.assertAlmostEqual(summary["mix_only"]["all"]["list_usd"], 0.053802)
        for r in rows:
            m = measure(r["pair"])
            self.assertEqual(signal_rule(m), r["target"])
            for name in FILES:
                s = read_pcm(path(r["pair"], name))
                self.assertFalse(np.any(s[N:-N]))
                for y, key in [(s[:N], "a"), (s[-N:], "b")]:
                    v = y.astype(float) / 32768
                    rms = 10 * math.log10(float(np.dot(v, v)) / N)
                    self.assertAlmostEqual(m[name][key][0], rms, delta=0.051)
                    self.assertAlmostEqual(
                        m[name][key][1],
                        20 * math.log10(max(abs(v.min()), abs(v.max()))),
                        delta=0.051,
                    )

    def test_rule_refuses_unsupported_changes(self):
        data = measure(3)  # Known control
        self.assertEqual(signal_rule(data), "none")
        other = copy.deepcopy(data)
        other["Kick"]["b"][0] += 6
        self.assertEqual(signal_rule(other), "unsure")
        other["Bass"]["b"][0] -= 6
        self.assertEqual(signal_rule(other), "unsure")
        data["Bass"]["b"] = [v + 2 for v in data["Bass"]["a"]]
        self.assertEqual(signal_rule(data), "unsure")


class ClientTest(unittest.TestCase):
    def test_twelve_fresh_questions(self):
        hashes = Path("packet-sha256.txt").read_text().splitlines()
        self.assertEqual(len(hashes), 12)
        for i in range(1, 13):
            raw = packet(i)
            self.assertEqual(hashlib.sha256(raw).hexdigest(), hashes[i - 1].split()[0])
            req = json.loads(raw)
            self.assertEqual(set(req), {"contents", "generationConfig"})
            self.assertEqual(req["generationConfig"], settings(640))
            self.assertEqual(len(req["contents"]), 1)
            self.assertEqual(req["contents"][0]["role"], "user")
            parts = req["contents"][0]["parts"]
            self.assertEqual(len(parts), 19)
            for k, label in enumerate(FILES):
                self.assertEqual(parts[k * 2], {"text": label + " (A then B)"})
                attachment = parts[k * 2 + 1]["inlineData"]
                self.assertEqual(attachment["mimeType"], "audio/wav")
                self.assertEqual(
                    base64.b64decode(attachment["data"], validate=True), path(i, label).read_bytes()
                )
            prompt = parts[-1]["text"]
            self.assertEqual(prompt, BASE + "\n\n" + GUIDE + "\n" + table(measure(i)))
            self.assertNotIn("pair=", prompt.lower())
            self.assertNotIn("sha256", prompt.lower())
            self.assertEqual(
                CHOICES, settings(640)["responseJsonSchema"]["properties"]["fix"]["enum"]
            )

    def test_decode_is_strict(self):
        for value, reason, expected in [
            ('{"fix":"none"}', "STOP", "none"),
            ('{"fix":"bass_low_down"}', "STOP", "bass_low_down"),
            ('{"fix":"bass_low_down"}', "MAX_TOKENS", "invalid"),
            ('{"fix":"bad"}', "STOP", "invalid"),
            ('{"fix":"none","extra":1}', "STOP", "invalid"),
            ("", "STOP", "invalid"),
            ('{"fix":"unsure"}', "STOP", "unsure"),
        ]:
            msg = {
                "candidates": [{"content": {"parts": [{"text": value}]}, "finishReason": reason}]
            }
            self.assertEqual(decode(msg)[0], expected)

    def test_duplicate_successes_rejected(self):
        r = readlog(Path("pairs.jsonl"))[0]
        with self.assertRaises(AssertionError):
            records_by_pair([r, r])

    def test_archived_requests(self):
        rows, _meters, summary = evaluate(complete=False)
        first = readlog()[0]
        self.assertEqual(first["pair"], 1)
        self.assertEqual(first["fix"], "bass_level_up")
        self.assertGreater(first["usage"]["promptTokenCount"], 3000)
        self.assertEqual(len(rows), 12)
        n = sum(r["channels_and_dsp"] is not None for r in rows)
        self.assertEqual(n, summary["channels_and_dsp"]["n"])
        self.assertEqual(n, sum(x for k, x in summary["paired"].items() if k != "n"))
        for rec in readlog():
            tokens = sum(
                d["tokenCount"]
                for d in rec["usage"]["promptTokensDetails"]
                if d["modality"] == "AUDIO"
            )
            self.assertGreater(tokens, 2000)


if __name__ == "__main__":
    unittest.main()
