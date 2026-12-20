# AI-SoundGuy

A local rehearsal mixer with a conversation beside the desk. Type or dictate a request, move the faders yourself, or ask a listening assistant to work on a short excerpt. The three routes share one **virtual** mix, one history and one undo stack.

![AI-SoundGuy in eight-strip view with live meters, side conversation and channel EQ](docs/mixer.png)

## Start here

Use Node.js 22.18+ and npm. The build and verification environment uses Node 24. No Rust, audio hardware, microphone, cloud account or API key is needed to play the demo.

```sh
npm ci
npm run build
npm start
```

Open [the loopback app](http://127.0.0.1:4316) in a current desktop browser. Lower the computer’s speaker volume first. The browser does not start playing or request the mic on launch. The included demo is an original 19.2-second synthesized loop. The “vocal” parts are synthesized melody lines.

For a self-contained preview run `npm run standalone` and use `dist/AI-SoundGuy.html`. If the browser restricts local audio worklets, serve it from localhost. The single file includes local commands, the mixer and local audio analysis. Model connections, local Whisper and SQ access require the full server. `npm run dev` is frontend-only.

### Three ways to work

1. **Chat.** Press Play and try “Lower lead vocal by 2 dB”, “Pan keys 30 left” or “Boost the keys high mids by 1 dB”. The default is a small offline command parser. The mic button opens dictation with transcript review. Settings can switch to a local language model or Gemini. Model edits show exact before/after controls before you apply them.
2. **Desk.** Choose an eight-channel bank or **All 24**. Use the illuminated name to open the selected EQ. Drag a fader, use its arrow keys for 1 dB or Shift + arrow for 0.1 dB, or edit the numeric value. Double-click a fader or pan control for unity or center. The four EQ bands are fixed at 120 Hz, 400 Hz, 2.5 kHz and 8 kHz. Use an EQ arrow key for 0.5 dB or Shift + arrow for 0.1 dB. Press the EQ power button to compare bypass. Cmd/Ctrl-Z undoes a desk edit. Add Shift to redo. Monitor volume affects local playback only.
3. **Listen & mix.** Start with **Analyze once** on the selected bass or the full mix. Review the result and apply or dismiss it. **Auto-adjust** is optional for virtual playback. Each pass samples four seconds, applies at most one 2 dB adjustment and then listens again, up to three passes. It stops on silence, an invalid response, a changed desk, an explicit stop or no suggested edit. The mic/line-in reference always requires review and never plays through the speakers.

![All 24 strips with a conversation and an activity log](docs/overview.png)

### Rehearse with your own material

**Load stems** accepts up to 24 authorized audio files. Use equal-length tracks with the same start time. Each buffer loops at its own length. Files are limited to 80 MB each and a batch to 512 MB decoded. Supported formats depend on the browser. A stereo song loads as one channel. To change individual instruments, supply separate stems. Select the source name in a strip’s inspector to replace just that track.

Changes are held in memory. Refreshing the page discards the mix. Replacing sources clears undo history and chat. The activity view shows up to 100 events. Manual and automated edits use the same in-memory state. Delayed model results are discarded after an intervening desk edit. The app does not separate sources, recall scenes, route outputs, or claim to master a recording.

## Enable a model

Copy `.env.example` to `.env`, configure only the services you want and restart `npm start`. Text and audio models are selected separately. See [provider setup and privacy](docs/providers.md) for local llama.cpp, Ollama, whisper.cpp and Gemini.

| Mode | Input and behavior |
| --- | --- |
| Local commands | English phrases parsed in the browser. Direct, undoable virtual edits. |
| Text model | Local OpenAI-compatible chat completions or Gemini. Responses are validated and shown for review. |
| Local analysis | Browser DSP on real PCM. Checks peak, RMS and broad frequency distribution. It does not understand lyrics or musical intent. |
| Audio model | A local multimodal model accepting WAV, or Gemini with explicit cloud selection. Receives a four-second mono clip and relevant settings. |
| Voice entry | A configured loopback Whisper server, otherwise browser speech recognition when supported. The browser service may process audio remotely. |

Use only material you have permission to process. Never commit API keys or recordings. Imported file names can become channel names. They can be included with model requests. The local HTTP server binds only to 127.0.0.1. Keep it private.

The [listening test](docs/verification.md#local-audio-model) used a real local audio model with a synthetic bass stem. The result shows what the model did, without grading its musical judgment.

![Local audio model lowering the virtual bass shelf by one dB](docs/listening.png)

## Original Allen & Heath SQ-6

The [Rust bridge](bridge/README.md) is independent. It provides local Codex/LLM tools for reading and proposing a single configured input-to-aux send. Settings → SQ-6 send exposes the same two operations only when a socket and aliases are configured. The browser’s faders and listening assistant have no hardware write route. All virtual channel names and numbers are examples.

Start with a fake desk. Run these commands from the project root in another terminal with Rust installed.

```sh
umask 077
mkdir -p "$HOME/.sq6"
chmod 700 "$HOME/.sq6"
cargo build --locked --manifest-path bridge/Cargo.toml
bridge/target/debug/sq6 operator bridge/fixture.json "$HOME/.sq6/desk.sock"
```

Set SQ_SOCKET to the absolute path, SQ_SOURCE to Test vocal and SQ_DESTINATION to Spare aux in .env. Restart the web server. Use **Read send**, then **Propose** −18 dB. Inspect `status` in the separate terminal. Use its displayed ID with `approve ID` or `reject`. Undo with `undo ID` only after verification. To use Codex over stdio, see the [MCP configuration](bridge/README.md#run-locally).

Do not use the experimental Ethernet adapter during a service. Read the [closed-rehearsal guide](bridge/README.md#first-closed-rehearsal) before a bench test. No physical EQ or dynamics adapter is enabled. The virtual desk’s gain law is independent of the SQ’s NRPN fader law. A model with unrestricted shell or network access could bypass application-level separation.

## Listening benchmark

[Rebuild the Helium comparison and offline A/B player](benchmarks/helium/). Explore 12 synthetic mix pairs, solo the eight channels and review the measured levels. The original full-mix test scored 3/12. Helium corrected the first pair with separate tracks and meter readings before the daily quota stopped the run. The other 11 are unscored. A separate rule designed for these exact controls scored 12/12.

## Test and develop

```sh
# One-time browser install if Chromium is unavailable
npx playwright install chromium
npm run check
npm run standalone
node scripts/check-standalone.mjs

# Additional checks requiring Rust, Cargo and Python 3.10+
npm run test:bridge
npm run test:link
```

The browser suite uses a synthetic microphone. It does not need credentials. Set CHROMIUM_PATH to use an existing Chromium executable. [Verification and remaining limits](docs/verification.md) distinguishes the measured results from untested capabilities.

| Directory | Purpose |
| --- | --- |
| src/audio | Web Audio graph, original synth stems, capture, PCM metrics and WAV encoding |
| src/agent | Commands, response checks and model requests |
| src/components | Mixer, chat, EQ, listening and settings |
| server | Loopback-only model gateway, static server and Unix socket client |
| bridge | Separate Rust MCP process, operator and optional TCP MIDI transport |
| tests and scripts | Offline, browser and full-process checks |

Interface inspiration came from a supplied screenshot of a [Churchfront post](https://www.instagram.com/p/Dg-UT6LBTuZ/). Artifacts in this repository show this implementation. The original post and third-party app assets are not bundled. See [third-party notices](docs/licenses/).
