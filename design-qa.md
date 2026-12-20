# Interface review

The supplied Churchfront screenshot shows a desktop conversation, color-coded channel strips and chronological activity. It informed the information layout. This is an original working rehearsal mixer with its own controls and branding.

- [Detailed view](docs/mixer.png) shows a persistent conversation, grouped colors, eight channel strips, live peak meters, local monitoring and a four-band response curve.
- [Overview](docs/overview.png) shows three rows of eight strips and a desktop activity panel. Click any strip name to return to its full control view. On narrower screens use the Activity tab.
- Desktop checks covered playback, pointer drag, keyboard input, level readback, undo, redo, mute, solo, pan, bypass, source selection and changing banks. The visible selected strip and inspector refer to the same input.
- Initial testing found an EQ graph pushing the controls outside the panel at 1280 × 720. The inspector now constrains the graph to the available track. A regression test checks the visible EQ bounds at 1366, 1280, 1024, 390 and 320 CSS pixels wide.
- Phones use a slide-out conversation and horizontal mixer travel. The entire desk is best viewed in landscape or on a desktop.

The browser tests and captures used headless Chromium on Linux. The shared browser service could not start in this environment. Physical touch screens, Safari, microphone permissions on macOS and OS-level dictation are unverified.

Final result: passed for the tested Chromium flows.
