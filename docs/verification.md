# Verification

Checks were run on Linux x86-64 with Node 24.22.3, npm 11.19.1, Chromium 156.0.8078.79, Rust 1.88.0 and Python 3.12.14. Browser checks use the production build and Playwright. Audio was generated for these tests. No console, venue, occupied room, personal Mac or live audio feed was involved.

## Reproducible checks

Follow the [build instructions](../README.md#start-here). With Chromium available, run the following commands from the repository root. The optional SDK client uses a separate Python virtual environment as described in the [bridge guide](../bridge/README.md#run-locally).

| Command | Result | Coverage |
| --- | --- | --- |
| `npm run check` | Build passed, 45 unit tests and 12 browser scenarios passed | Local commands, aliases, model limits, privacy boundaries, Web Audio, synthetic mic, WAV import, real measured level change after EQ, drag and keyboard controls, 24-strip overview, small screens, cancellation, undo and stale replies |
| `npm run test:bridge` | 3 Rust tests and 7 Python acceptance tests passed | Exact MIDI bytes, fragmented replies, loopback TCP, stdio MCP, operator, aliases, limits, expiry, stale apply/undo and uncertain write |
| `npm run test:link` | Passed | Browser and server to the Rust fixture. An HTTP approval attempt was rejected. A separate operator approved, the browser read back the result and undo restored the exact baseline. |
| `npm run test:standalone` | Passed | Self-contained client loaded from one loopback HTTP document. No other requests, assets or model services were needed for chat commands, playback and listening. |
| `cd bridge && .venv/bin/python tests/sdk.py` | Passed with mcp 1.30.0 | Independent MCP SDK initialization, tool listing and calls, followed by operator apply, readback and undo |

For the fixture, **Test vocal → Spare aux** began at raw 12823 (approximately −20 dB). The approved −18 dB result read back as 13059. Undo returned to 12823 with two total writes and the Main LR sentinel still 15200. A simulated manual move to −21 between preview and approval caused zero writes. Losing a reply required a fresh read and left the write count unchanged during reconciliation. These are fixture assertions. An unchanged fader cannot establish unchanged live audio.

## Local models

The following optional checks were run separately from the default test suite. Live responses depend on the model, hardware, timing and the exact excerpt. See [setup and disclosure](providers.md) for how to repeat them. Model weights and recordings are excluded from the source.

- **Text.** [Qwen2.5 1.5B Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF), Q4_K_M, served by llama.cpp, returned the expected lead vocal move from −5 to −7 dB. It also made mistakes. A high shelf request produced an incorrect cut, so the app offered the local interpretation (+1 dB) for explicit review. A model-proposed edit in response to a level question was discarded.
- **Voice.** The [whisper.cpp](https://github.com/ggml-org/whisper.cpp) v1.9.6 server with base.en transcribed a synthesized “Please mute the guitar channel.” from Chromium’s simulated mic. `node scripts/check-voice.mjs /path/to/command.wav --model` checked the editable transcript, local LLM request and proposed guitar mute. The strip remained unmuted through review. Apply and undo passed. A shorter prompt in an earlier trial was misheard, a reason to retain transcript review.
- **Local signal analysis.** With an imported 55 Hz sine wave, applying a 1.5 dB shelf cut measurably lowered the captured signal. The automatic path on a loud demo stem made bounded trims and stopped after at most three passes. This path uses signal measurements without a model.

### Local audio model

[Gemma 4 E2B](https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF/tree/2a8538c2e2d4687953a86c422c7c623cfd022880) with Q4_0 weights and matching Q8_0 projector ran under llama.cpp build 13526. Both `node scripts/check-local-audio.mjs --hot` and the same command with `--auto` passed through the browser and loopback server.

The test raised only a virtual bass strip to +5 dB with its 120 Hz shelf at +9 dB. The four-second, 44.1 kHz mono PCM16 WAV was 352,844 bytes. The floating-point signal measured −4.0 dBFS RMS and +4.2 dBFS peak before output processing. The encoder attenuated the model copy by 5.2 dB to preserve the waveform. The model received both the audio and the original measurements. It chose a 1 dB cut to the low shelf. One run waited for review and the other applied automatically. The test stopped the next pass and verified the fader and all four EQ controls after undo.

![Browser result from the actual local audio model](listening.png)

An earlier incomplete reply and a separate 3 dB edit were rejected. Providing explicit target ranges and using the documented server flags improved the tested responses. At lower level the model also recommended leaving the mix alone. These checks demonstrate the data path and enforcement of limits. They do not establish musical accuracy, how much the model relied on the supplied metrics, or suitability for real-time or live use. A CPU-only response can take tens of seconds. The llama.cpp build labels audio input experimental.

## Separate channel listening experiment

The [Helium benchmark](../benchmarks/helium/) uses the same 12 full mixes as its original run. Eight offline tests passed for the source recordings, channel sums, frequency bands, request contents, stored answers and scoring. The Python Playwright check verified synchronized playback, all 216 excerpt levels and nine viewport widths. The new model run stopped at the daily quota after one correct fader answer. Its EQ and unchanged cases are unscored.

## Compatibility still to establish

| Area | Evidence and remaining work |
| --- | --- |
| Gemini | The app gateway checks used simulated responses. The separate benchmark sent synthetic audio to Gemini Helium through its own client. The app gateway still needs end-to-end testing with a live provider. |
| Browser speech service | Simulated recognition and cancellation passed. Real browser speech services, permissions, human voices, room microphones, Safari and macOS remain unverified. |
| Single-file preview | Verified over loopback HTTP. Managed Chromium blocked direct file navigation in this environment. If local file playback is restricted, use the full app or serve the preview from a private localhost directory. |
| Original SQ-6 | Documented MIDI, experimental Ethernet and simulated readback only. See the [compatibility table](../bridge/README.md#evidence-and-compatibility) and [first rehearsal checklist](../bridge/README.md#first-closed-rehearsal). Firmware, channel map, MIDI channel, taper, ganging, User Scene settings and USB occupancy are unknown. |
| Processing | The virtual EQ works on browser audio. No SQ EQ or dynamics control was connected. The official Mixing Station desktop app stopped at its license prompt. No agreement was accepted or SQ-specific API parameters inferred. |
