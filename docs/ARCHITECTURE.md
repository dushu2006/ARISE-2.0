# ARISE 2.0 — Architecture

## Process and window topology

- **Main process** (`app/main.js`): owns three hidden-title BrowserWindows —
  workspace (full UI), orb (floating particle companion), spark (pointer
  trail) — tray, global shortcuts (`Ctrl+Alt+Space` voice,
  `Ctrl+Alt+Escape` stop, `Ctrl+Alt+A` toggle), notifications, PDF printing,
  login-item, display/power events. All renderer operations enter through
  one validated IPC channel `arise` (sender/window/frame/URL checks, orb
  allow-list). `emit()` fans runtime/voice events to the windows and handles
  transient UI state (orb visibility, notifications, spark routing).
- **Renderer** (`app/ui.js` + `app/index.html`): sandboxed, context-isolated,
  preload allow-list (`app/preload.js`). Loads, in order: particle engine
  modules, `ack.js` (voice policy), `media.js` (capture/playback/TTS queue),
  then `ui.js`. The same `ui.js` serves workspace and orb roles (hash route).
- **Helpers**: PowerShell scripts (`windows.js` spawns STA, base64-encoded
  bootstrap) for UIA/window/clipboard/speech; `koffi` native calls for
  low-latency input guards; optional local Whisper server or managed
  whisper.cpp child.

## Data flow

```text
Voice (wake/Whisper/Live/Realtime) or typed text
  → main IPC 'command'/'audio' → Voice.finish/live tool call
  → Runtime.run(raw, source, savedTarget, liveSession)
      route() ── deterministic hit ──→ perform(execute steps) ──→ windows.dispatch / files / research
             └─ model action ──→ ai.complete() streaming ──→ parsePlan ──→ sequence(steps, observe→replan)
      approval gate (consent) for consequential/non-direct actions
      verification (window appears, foreground matches, message sent flag…)
  → emit begin/taskState/partial/answer/end/perf
  → renderer: chat text + particle state + sentence-streamed speech
```

Foreground-mutating actions serialize on `Runtime.tail` (previous task's
focus/failure is re-validated before re-targeting); read-only observers
(vision, watch, research, info) run concurrently. Tasks persist in SQLite
(`tasks`, `timers`, `skills`, `kv`, `chat`), with in-memory-only mode when
history is disabled.

## Voice policy layer (Phase 3)

`app/ack.js` is the single source of truth, shared by main (CommonJS) and
renderer (`window.AriseAck`):

- `taskStartAck` — default `false`. Even the runtime `begin` event only sets
  `ack:true` when `shouldAckOnStart()` passes (opt-in + talk on + not quiet +
  not Concise + not already speaking). Renderer re-checks before speaking.
  Hence default installs generate **no task-start audio in any mode**:
  standard, provider-speech, Gemini Live (prompt forbids it), Realtime
  (same prompt text reused).
- `announceCompletion` — pure-action results are tagged `completionOnly` on
  the `answer` event; renderer suppresses their speech when off. Answers
  and errors are unaffected.
- `announceProgress` — off by default; when on, `Runtime` emits one
  `announcement` after 20 s for tasks still running; renderer speaks it.
- `voiceFallback` — `visual` (default): provider-TTS failure or missing
  selected voice shows a visual notice and never speaks with a different
  voice. `local`: explicit opt-in to Windows-voice fallback.
- `verbosity` — `concise|balanced|detailed`, injected into chat prompts and
  the Live system instruction. Personality remains `mode`
  (Professional/Neutral/Friendly/Concise/Detailed/Formal); `personality`
  is accepted as an alias in `main.js` settings validation.

## Provider layer

`ai.js` keeps per-capability profiles: chat profiles (optionally
vision-capable), `voiceOnly` profiles reserved for Realtime/speech. Privacy
mode (`localOnly`) filters to loopback endpoints. Failures are classified
(authentication, rate-limit, server, client); retryable 429/5xx responses
set a per-profile cooldown (Retry-After aware, 60 s default) and
`eligibleProfiles()` skips cooling profiles when alternatives exist — so an
NVIDIA 503 (“content safety screening is temporarily unavailable”) degrades
vision only, not conversation/automation. Streaming SSE is consumed
incrementally (`onText`) enabling sentence-streamed speech before the full
answer exists.

## Perception and action hierarchy

Window metadata + UIA tree first; targeted screenshots only for vision or
label-not-found clicks; keyboard shortcuts and clipboard Unicode typing
before coordinate clicks; every dispatch re-checks the foreground target
through the input guard and fails closed on drift, takeover, or stuck keys.

## Performance instrumentation

`app/perf.js` (`Perf`): bounded per-stage samples with P50/P95/P99. Runtime
marks `route` and `task-total` today; emits `perf` snapshots on task end;
main exposes them in the UI snapshot. See `docs/PERFORMANCE_BASELINE.md`
for what is and is not yet measured.
