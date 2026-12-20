# Can Helium match a mix with separate tracks and meters?

**Partial experiment, 20 December 2026.** The daily API quota stopped the new run on pair 02. Helium completed **one of twelve** comparisons. Eleven remain unscored. There is no scheduled continuation.

| Method | Fader fixes | EQ fixes | Correct holds | Overall |
| --- | ---: | ---: | ---: | ---: |
| Helium, original full mix | 1/4 | 0/4 | 2/4 | 3/12 |
| Helium, full mix plus eight tracks and meters | 1/1 | Unscored | Unscored | 1/1 completed |
| Local rule designed for this test | 4/4 | 4/4 | 4/4 | 12/12 |

On pair 01, the bass fell from −34.0 to −40.0 dBFS RMS. The full mix changed only 1.1 dB. Helium originally suggested boosting treble on the drums. With the separate tracks and measurements it correctly requested a 6 dB bass boost. One result cannot establish a reliable improvement or separate the effects of audio and meter data.

The local rule knows the two possible strips, control types and allowed changes. That makes it a useful check on the measurements. Matching one repeated synthetic performance does not establish artistic quality or live reliability. No mixer was connected.

[Pair-by-pair answers](archived/comparison.csv) · [108 sets of measurements](archived/signal-levels.csv) · [Usage and totals](archived/summary.json)

## Rebuild and listen offline

From the repository root, use Python 3.12 and Node 24 on a little-endian machine. This path uses the [original synth](../../src/audio/demo.ts). No API key or console is needed. After installing dependencies, the benchmark runs offline.

```sh
cd benchmarks/helium
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r requirements.txt
python3 reproduce.py
```

Open `build/AI-SoundGuy-Helium.html` in a current browser. Select a pair and a channel, press Play, then switch between A and B at the same point in the performance. B − A isolates the waveform difference. Identical recordings cancel to silence. Pair 02 demonstrates how the bass can change tone while staying at the same overall RMS.

For an optional browser check, install Chromium with `python3 -m playwright install chromium` or set CHROMIUM to an installed executable. Run `python3 reproduce.py --browser`. The browser test supplies the document from memory, checks synchronized playback and routing, verifies all 216 excerpts against their RMS readings and checks nine viewport widths. It does not send recordings anywhere.

The rebuild checks generated signals, saved results and the exact hashes of all 12 prepared request bodies. Only the first received a new model answer. Generated WAVs, the self-contained player and local runs stay under the ignored `build/` directory. The tested versions were Python 3.12.14 and Node 24.22.3 on Linux x86-64. Small floating-point differences on another platform may cause a strict recording hash check to fail.

## What the model received

Each pair is four seconds of reference A, 250 ms of silence and four seconds of the same passage B at 24 kHz, mono PCM16. Four pairs change either bass or the snare/hi-hat strip by ±6 dB. Four apply a ±9 dB shelf at 120 Hz on bass or 4 kHz on percussion and restore that strip’s RMS. The other four pairs are identical. The goal is the exact inverse control move, including its direction, or leaving an identical pair alone.

The new request contains nine labeled A/B WAVs, the original ten-choice question and a table with each side’s RMS, sample peak and four frequency-band RMS levels. [Measurement code](measure.py) computes the bands from a one-sided FFT over 20–120, 120–500, 500–4,000 and 4,000–12,000 Hz. The model sees rounded readings in dBFS. The client supplies no answer key, console settings, pair number, meter differences or previous replies. Both model runs used `gemini-helium`, temperature zero, LOW thinking and a JSON response schema.

The [local rule](signal_rule.py) compares the same measurements. A broadband shift near ±6 dB suggests a fader change. With stable RMS it checks the relative movement of the bands around the permitted shelf. It can abstain on unsupported changes. Its score is separate from Helium’s.

## Timing and list-price estimates

The original 12 requests had a median first-call time of 3.70 seconds and cost $0.053802 including one retry after an output limit. The new call took 6.42 seconds including upload, with 3,735 input tokens and 315 output tokens. Its [list-price equivalent](https://aistudio.google.com/docs/pricing#gemini-helium) was $0.007965 at $1.50 per million input and $7.50 per million output tokens. At that single observed rate a check every 30 seconds would cost about $0.96 per hour. Actual charges depend on plan and credits. Timing excludes audio collection, local processing and quota waits.

## Optional manual continuation

Only run this part if you intend to send these synthetic recordings to Google. Calls use quota and may incur charges. The archive is immutable during a run. After an offline rebuild, enter the generated working directory. The client prompts privately for a key, or reads GEMINI_API_KEY from the local environment.

```sh
cd build
python3 ../helium_channels.py --run
python3 ../make_player.py --partial
```

The client skips saved answers, so a fresh copy of this archive begins at pair 02. It stops on API errors and allows one larger-cap retry only for a truncated response. Check any uncertain delivery before resuming. The cost guard is an estimate. Never commit credentials or send real recordings without permission. Move a changed `build/` directory aside before rebuilding the original archive.

The [prior full-mix records](archived/pairs.jsonl), [one truncated-response retry](archived/retries.jsonl), [new response](archived/responses.jsonl) and [sanitized quota event](archived/rejections.jsonl) are separate. Use `python3 ../make_player.py` without the partial flag to require a complete result set.
