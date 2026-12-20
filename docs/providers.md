# Model and audio setup

The built-in rehearsal works without any provider. Add services one at a time. In a private folder copy `.env.example` to `.env`, uncomment the settings you need, and restart `npm start`. Use only loopback services that you control and trust. A local gateway can itself forward data or write logs. Check that service’s configuration and retention separately.

## Text

For a running [Ollama OpenAI-compatible endpoint](https://docs.ollama.com/api/openai-chat-completions) use the exact installed model tag. One small example follows.

```ini
LOCAL_BASE_URL=http://127.0.0.1:11434/v1
LOCAL_MODEL=qwen2.5:1.5b
```

Alternatively start [llama.cpp](https://github.com/ggml-org/llama.cpp/tree/master/tools/server) with your own compatible GGUF file and set the URL and alias accordingly.

```sh
llama-server --host 127.0.0.1 --port 8080 -m /path/to/model.gguf --alias local-chat -c 8192
```

```ini
LOCAL_BASE_URL=http://127.0.0.1:8080/v1
LOCAL_MODEL=local-chat
```

Select **Settings → Chat assistant → Local LLM**, then **Use assistant**. The model must accept POST /v1/chat/completions with JSON mode. The app sends the current virtual desk and at most eight previous messages. An edit request gets a preview. Always inspect the exact labels, values and units. An explicit single-control command that conflicts with the model is shown as a local interpretation. Delayed changes after intervening desk edits are discarded. The model never receives a hardware approval function.

## Voice

- The mic in **Chat** dictates text. It pauses playback, fills the editor and waits for you to submit. It does not automatically run a command.
- For local speech recognition, run the [whisper.cpp server](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server) with an English model. Configure the service before launching the desk.

```sh
whisper-server --host 127.0.0.1 --port 8081 -m /path/to/ggml-base.en.bin
```

```ini
WHISPER_URL=http://127.0.0.1:8081/inference
```

The browser records four seconds, converts to mono 16 kHz PCM16 WAV and sends it to the loopback server. Review the result. To run the optional test, supply a synthetic WAV of “Please mute the guitar channel” to `node scripts/check-voice.mjs /path/to/command.wav` with the app and Whisper running. This uses Chromium’s simulated microphone. Append `--model` to pass the reviewed transcript through the local chat model, check the exact change and undo it. The test needs the local text provider configured for this option.

Without WHISPER_URL, the mic uses the [browser’s speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) where available. Some browsers transmit speech to a recognition service. The app asks before starting it. If this is unsuitable, decline and type or use your own offline dictation.

## Listening

**Listen & mix** analyzes four seconds at a time. The mix tap follows the bus compressor before monitor trim. The selected-channel tap follows EQ, level, pan, mute and solo. The independent mic/line-in reference bypasses playback and targets one selected loaded channel. Capture is downmixed to mono. Anti-phase content may cancel. The energy percentages are broad overlapping estimates, not standardized metering. Each pass validates a single absolute target against the current desk and ±2 dB movement limit.

### Local audio model

Use a local endpoint that accepts OpenAI-style `input_audio` WAV data in a chat message. A normal text endpoint cannot listen. [llama.cpp multimodal support](https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md) requires a matching model and projector. For example, use a compatible pair from [Gemma 4 E2B](https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF). Model files are not bundled. Review the model’s license before use.

```sh
llama-server --host 127.0.0.1 --port 8082 --alias local-audio -c 8192 --reasoning off --reasoning-budget 0 \
  -m /path/to/gemma-4-E2B-it-Q4_0.gguf \
  --mmproj /path/to/mmproj-gemma-4-E2B-it-Q8_0.gguf
```

```ini
LOCAL_AUDIO_BASE_URL=http://127.0.0.1:8082/v1
LOCAL_AUDIO_MODEL=local-audio
```

In Listen, choose **Local audio model**. Start with Analyze once. The app sends a WAV, relevant channel data, peak, RMS and frequency distribution. A model that responds slowly may still be working on a previous section of the song. An analysis pass is a snapshot. Live feedback suppression, room calibration and real-time mix continuity are outside the scope of this build.

For the tested Gemma 4 configuration use both reasoning flags shown above with a recent llama.cpp build. The response limit is 500 tokens. A partial or invalid response is discarded. The selected channel’s floating-point signal can exceed 0 dBFS before output processing. In that case, only the model’s WAV is attenuated to preserve its shape. The assistant receives the original peak and RMS along with the WAV trim.

Run these optional checks with Chromium, the full app and the configured local audio model running. They use the demo’s synthetic bass, verify the WAV and check the actual displayed controls before and after undo. The second check deliberately raises a virtual fader to +5 dB and the low shelf to +9 dB to exercise limited headroom. It stops after the first automatic move. No model is required to recommend an edit.

```sh
node scripts/check-local-audio.mjs --hot
node scripts/check-local-audio.mjs --hot --auto
```

### Optional Gemini

Set GEMINI_API_KEY and GEMINI_MODEL on the local server. Select a [Gemini model with audio input](https://ai.google.dev/gemini-api/docs/audio) and [generateContent JSON responses](https://ai.google.dev/api/generate-content). Model availability, cost, usage policies and retention depend on your account. Keep secrets out of browser code and screenshots.

- Choosing Gemini chat and accepting the disclosure sends text, recent conversation and channel settings including names to Google. It does not activate audio.
- Selecting Gemini in Listen and pressing Send transmits the clip and relevant settings to Google. Auto mode may send up to three separate clips. Leaving the panel returns to local analysis. A canceled request cannot recall audio already sent.
- Avoid occupied rooms and private conversations. Local files, mic input and labels must be authorized for the selected service. The app does not send Spotify, a livestream, the Instagram video or any other external reference.

## Boundaries

The local app’s HTTP API provides configuration flags, model generation, speech transcription, and an optional single-pair SQ read/preview. It uses same-origin POSTs and fixed loopback destinations for local services. It has no user authentication. Do not proxy it over a LAN or publish a live instance with credentials. Browser controls, recording permissions, model validation and the independent operator are complementary safeguards. No component is a substitute for host access control.
