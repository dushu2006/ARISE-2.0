# ARISE 2.0 — Known Limitations

Honest boundaries as of 2026-12-27. “Awaiting Windows verification” items
are implemented but unproven on the target until run there.

## Voice

- **No task-start speech by default is guaranteed by code + tests**, but a
  Live provider model speaking despite its instructions cannot be 100%
  prevented locally; ARISE clears local ack audio when provider audio
  arrives, and the prompt prohibition is the primary control. Opt-in
  `taskStartAck` in Live mode uses local speech while the provider is
  silent (documented behaviour).
- Speaking rate applies to local TTS and provider `/audio/speech` requests;
  Gemini Live `speakingRate` is not set (no unverified API fields were
  added), so Live rate follows the selected provider voice.
- Barge-in is renderer-level (mic gate + clear), not a native-engine VAD
  like reference projects; heavy noise/reverb can still cause false
  interruptions. Echo is mitigated by muting capture during playback.
- Wake word uses Windows speech recognition (English speech pack required)
  unless a local Whisper command engine is configured for commands.

## Automation & background work

- Typing/messaging into another application requires it to be foreground
  at dispatch; ARISE fails closed and explains instead of typing blind or
  stealing focus. True per-app background input (UIA set-value without
  focus) works only where the app exposes it.
- Launch verification is window-title/exe based; an app that opens without
  a detectable window within ≈2 s is reported “could not confirm” and the
  task marked unconfirmed rather than claimed successful.
- No OS-level privilege elevation (UAC) bypass — by design; elevated
  windows may reject input and ARISE reports the blocker.
- Coordinate clicking remains the last resort; high-DPI/multi-monitor edge
  cases should be re-verified on the target displays.

## Providers

- First-profile semantics: unless “try other profiles” (`allowFallback`) is
  on, only the first eligible profile is used (cooldowns prefer alternatives
  when they exist in the eligible pool). Full health-probe scheduling and
  automatic model migration are not built.
- The NVIDIA Nemotron 503 (“content safety screening is temporarily
  unavailable”) is an upstream outage reproduced outside ARISE; ARISE now
  classifies and cools down instead of hammering, but cannot restore the
  service.
- Realtime requires a genuinely Realtime-capable endpoint/model;
  speech mode requires `/audio/speech` WAV support.

## Performance

- Stage timing exists for `route` and `task-total` only; wake/STT/model
  TTFT/TTS-first-audio timings are not yet instrumented end-to-end, and no
  directive latency target is claimed met until measured on the HP Victus.
- Particle 60 FPS, capture <50 ms and cloud TTFT targets: unverified.

## Platform & packaging

- Windows x64 only (main process refuses other platforms). This overhaul
  was developed/tested in a Linux sandbox: all Windows-native paths are
  classified “awaiting Windows verification”.
- No code-signing/automatic-update channel changes were made; use the
  existing build scripts (`docs/WINDOWS_SETUP.md`).
- Telugu/Tenglish coverage is phrase-based plus Whisper auto-language;
  free-form Telugu conversation quality depends on the selected model.
