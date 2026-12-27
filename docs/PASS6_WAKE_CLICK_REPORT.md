# Pass 6 — Wake-word reliability and click latency (2026-12-27)

Scope: fix the two Windows usability defects reported on the real laptop —
(1) the “ARISE” wake word was unreliable, (2) requested button clicks felt
too slow — while preserving the pass-4/5 guarantees (one execution per
proven user intent, targeted close only, Live session survives tool
errors).

**Evidence boundary.** Everything below that is marked *simulated* ran in
this Linux sandbox with mocked recognizer processes and a mocked desktop.
No pass-6 behaviour has been verified on real Windows hardware yet; the
Windows checker on this machine reports `PASS=1 BLOCKED=24
NOT_IMPLEMENTED=1`, and PowerShell parse checks report SKIP off-Windows.
Speed targets are therefore **not** claimed as met — they are listed as
remaining on-device measurements with the exact commands to take them.

## Wake word: exact root causes found

Tracing `app/store.js`, `app/listen.ps1`, `app/voice.js`, `app/main.js` and
`app/ui.js` found seven compounding defects:

1. **Off by default.** `wake: false` in the settings defaults meant a
   fresh install never listened until the user discovered and toggled the
   checkbox. (Fix: default `true`; an explicit saved `false` is still
   respected and persists — verified by a store round-trip test.)
2. **“Armed” was displayed before the listener existed.** `listen('wake')`
   called `state('wake')` immediately after spawn, before the helper
   printed `READY`; the rail showed “Wake word armed” purely from that
   mode. Fix: the new state machine (`app/wake.js`) enters `listening`
   (and `armed: true`) only on `READY`.
3. **Failures were invisible and terminal.** Helper stderr was discarded
   (`child.stderr.resume()`), any error/close produced one generic
   “Windows speech is unavailable” message and stopped — no retry, no
   reason. Fix: stderr is captured and classified (`app/wake.js`
   `classifyWakeError`: recognizer missing / microphone unavailable /
   permission / PowerShell missing), surfaced in Settings with language
   and input metadata from the helper’s `INFO` line, and retried with
   bounded backoff (0.5s, 1s, 2s) before settling in `unavailable`.
4. **Same-utterance commands were dropped.** The helper loaded only an
   exact-match wake grammar (`arise`/`hey arise`) and exited on `AWAKE`;
   “Arise, open Chrome” could only ever return the wake word. Fix: the
   helper also loads a wake+wildcard grammar and a dictation grammar
   (each best-effort), parses the leading wake word, and reports the
   trailing text (`AWAKE\t<trailing>`). Voice runs that trailing text
   immediately as a proven user-transcript intent; a bare wake word
   opens instruction capture after 30 ms instead of 130 ms.
5. **Recognition was too strict.** A fixed confidence ≥ 0.76 rejected
   quiet/accented “ARISE”. Fix: ≥ 0.50 for a bare wake word, ≥ 0.40 when
   a trailing command makes the phrase distinctive.
6. **Microphone semantics were wrong in both directions.** The wake
   helper always used `SetInputToDefaultAudioDevice()` (the only input
   the .NET speech API can attach to) while commands/Live used the
   selected microphone — silently, so a non-default command mic could
   break wake with no hint. And Voice-level microphone mute deliberately
   left the separate wake process listening. Fix: wake status now states
   the Windows-default input explicitly (Settings shows language + input
   from `INFO`), microphone mute stops the recognizer entirely (state
   `disabled`, reason “microphone muted”) and unmute rearms it; speaker
   mute/playback still pauses wake only while sound plays and rearms on
   playback end (previously a mode check could leave it dead).
7. **No lifecycle recovery.** There was no handling for sleep/resume,
   screen lock/unlock, microphone device changes, or a failed command
   capture. Fix: `powerMonitor` suspend/resume/lock/unlock and renderer
   `devicechange` drive `Voice.suspendWake()/resumeWake()`; `Voice.fail()`
   now rearms wake through the bounded startup path instead of leaving
   it dead. Duplicate `AWAKE` lines are generation-guarded so one
   physical wake creates exactly one instruction session, and a second
   recognizer is never spawned while one is alive.

### Wake state machine (new, `app/wake.js`)

States: `disabled`, `starting`, `listening`, `detected`, `instruction`,
`recovering`, `unavailable`. Snapshots (state, armed, reason, locale,
input, trailing, failures) are emitted as `wakeState` events, included in
the main-process snapshot, and rendered in Settings → Speech input plus
the rail/privacy lines. “Wake word armed” appears only in `listening`.

Diagnostics: Settings → Speech input now has **Test wake word** /
**Stop wake test**. Test mode runs the same local recognizer with
`ARISE_WAKE_TEST=1`; every recognized phrase is shown as a `HEARD` line
with confidence, and a detection shows the preserved trailing command.
Nothing is executed and no audio is recorded or sent anywhere.

### Before / after (simulated)

- Before: state claimed `wake` pre-READY; `mode=wake` ⇒ UI “armed”;
  helper exit ⇒ generic error, no retry; trailing command impossible.
- After (`test/pass6.test.js`, fake recognizer): `starting` → not armed;
  `READY` → `listening`/armed with locale `en-IN` from `INFO`; duplicate
  start spawns no second process; `AWAKE\topen Chrome` runs exactly
  `open Chrome` once with provenance `user-transcript`; bare `AWAKE`
  opens one capture in `instruction` state; playback pauses and rearms;
  recognizer close → `recovering` with “Microphone unavailable…” then a
  fresh process; past the retry cap → `unavailable`, one classified
  error, no further spawns; mic mute stops/rearms; test mode reports
  `HEARD` + trailing without running anything.

## Click latency: exact root causes found

Tracing speech-final → route → claim → consent/gate → window resolution
→ `windows.dispatch` → UIA/screenshot/OCR/vision → verification:

1. **Two PowerShell process spawns per labelled click.** The first
   `access find` resolved the control; after a fixed **260 ms** spark
   pause the code spawned PowerShell again for a second `find` purely to
   re-verify, then clicked the coordinate.
2. **Fixed sleeps.** 260 ms before the click plus 16 ms after, on every
   click, regardless of machine speed.
3. **Cold UIA every time.** Each lookup paid PowerShell startup +
   `Add-Type` assembly load; `target()/inspect()` identity calls were
   repeated around the waits.
4. **Cloud fallback was too eager.** Any UIA miss (including ambiguity,
   where the safe answer is to ask) fell through to OCR capture and then
   a screenshot + vision-model round trip, with no freshness check on
   the returned point beyond window bounds.

Direct local clicks also still honour the existing approval policy
(`autoActions` / session approval): the fast path removes transport
latency after authorisation; it does not silently waive consent.

### Fix (`app/access.ps1` new `click` op + `app/windows.js` worker)

- **One accessibility request per click** in a new persistent PowerShell
  UIA worker (one process, serialized requests, one-shot `ps()` fallback
  if the worker is unavailable *before* any invocation):
  resolve (label tiers / ordinal / pointer) → re-resolve the same element
  by **runtime id** in a fresh snapshot → verify name/control type,
  enabled/visible, root pid/handle and (for invocation) foreground
  window → invoke via `InvokePattern`, else `SelectionItemPattern`,
  else `TogglePattern`; otherwise return the fresh point for one mouse
  click. Right/double clicks always use pointer input at the verified
  point.
- **No fixed pauses.** The 260 ms and 16 ms waits are gone; the spark
  visual fires immediately before the mouse click, and the final
  identity/foreground `check()` still runs with no `await` before
  `SendInput`.
- **Window-move safety.** The returned window rect is compared with the
  current bounds; a moved window triggers one re-resolution, never a
  stale-coordinate click. OCR/cloud fallback points must still land
  inside the authorised window at dispatch time.
- **Uncertainty stops repetition.** The helper writes an
  `ARISE_UIA_INVOKING` marker to stderr immediately before calling a
  pattern. If the pattern throws, or the transport dies/times out after
  the marker, dispatch raises “outcome is uncertain — nothing was
  repeated” and never falls back to a mouse click. Ambiguous labels
  likewise stop with a clarification request instead of OCR/cloud
  guessing. The pass-5 one-shot effect claim is still consumed before
  dispatch, so a completed click cannot be replayed by a new provider
  call id, a reconnect, or a slow cloud response.
- **New phrasings.** Router now handles “click the first/second/…/last
  result|item|link|button|tab” (ordinal resolved against the current
  window’s visible clickable controls in reading order) and “click
  this/that button” (pointer context, resolved through accessibility at
  the pointer first). “click the Settings button” strips the descriptor
  suffix and resolves `Settings`.
- **Stage timings.** Perf now records `voice.finalized-to-task`,
  `intent.dispatch`, `click.window-resolution`, `click.uia-resolve`,
  `click.uia-invoke`, `click.mouse-dispatch`, `click.local-total` and
  `wake.detected-to-listening` samples (P50/P95 in the perf snapshot),
  plus trace stages `dispatch/targetVerified/pointShown/clickDispatched/
  postVerified`. A short-lived (1 s) identity cache is kept for move
  detection only — it is never used to invoke without a fresh
  runtime-id resolution — and is invalidated on display changes.

### Before / after (simulated + logic bench)

- Before (code path): 2 PowerShell spawns + ≥276 ms of fixed waits +
  possible OCR/screenshot/cloud seconds on a miss.
- After: 1 persistent-worker request for resolve+verify+invoke (or
  resolve+verify+point), zero fixed waits on the local path; cloud/OCR
  only after a local miss. `test/pass6.test.js` proves with a mocked
  desktop that a locally resolved click calls no capture/OCR/chat, that
  a slow cloud fallback completing late still yields exactly one click
  for the intent (and a genuine second intent clicks again), that a
  target change yields zero dispatches, and that ambiguous UIA results
  reach no cloud call. Logic-only bench on this sandbox (NOT Windows
  latency): route “click Settings” p50 ≈ 0.003 ms, “click the first
  result” p50 ≈ 0.003 ms, wake trailing parse p50 ≈ 0.001 ms.
- **Not yet measured:** real Windows cold/warm P50/P95 for
  wake→listening, UIA resolve/invoke, and full voice-to-click. The new
  opt-in check below records the click-run milliseconds on-device;
  until it (and an interactive wake session) run on the laptop, no
  `<300 ms` / `<200 ms` / `<50 ms` target is claimed.

## Windows diagnostics added

`npm run test:windows` (`tools/test-windows.cjs`) gained three honest
gates (BLOCKED off-Windows; Linux totals now PASS=1 BLOCKED=24
NOT_IMPLEMENTED=1):

- **Wake recognizer startup + language** — spawns the production
  `listen.ps1`, requires `INFO` (culture/recognizer/input) + `READY`.
- **Interactive wake-word detection** — opt-in
  `ARISE_INTERACTIVE_WAKE_CHECK=1`: say “ARISE” within 60 s.
- **Local UIA click latency (harmless window)** — opt-in
  `ARISE_WINDOWS_CLICK_CHECK=1`: Electron smoke opens Settings, invokes
  its Home sidebar control through the fast path, closes only that
  window, and prints `ARISE_CHECK local UIA click harmless window:
  Settings Home invoked in Xms`. No personal app is clicked.

`node tools/diagnose.cjs` gained pass-6 logic checks (trailing parse,
READY-gated armed, ordinal/pointer routing) — still logic only.

## Tests

- New `test/pass6.test.js` (17 tests): wake default/persistence, state
  machine armed semantics, trailing-command parse + protocol, error
  classification/backoff, lifecycle against a fake recognizer
  (start-before-READY, bare wake → instruction, trailing preserved
  exactly once under duplicate `AWAKE`, playback pause/rearm, bounded
  recovery → unavailable, speaker-mute vs mic-mute, safe test mode),
  router ordinal/pointer/descriptor clicks, clickfast cache/predicates,
  and runtime click behaviour (local path uses no capture/OCR/cloud;
  one-intent-one-click with a gated slow cloud fallback; target-change
  zero-dispatch; ambiguity reaches no cloud).
- Full simulated suite: **288/288 pass** (271 previous + 17 new).
  `verify-windows.ps1` still needs its on-device run; see below.

## Files changed

Production: `app/wake.js` (new), `app/clickfast.js` (new),
`app/listen.ps1`, `app/access.ps1`, `app/voice.js`, `app/windows.js`,
`app/runtime.js`, `app/router.js`, `app/store.js`, `app/main.js`,
`app/ui.js`, `app/preload.js`.
Tools/diagnostics: `tools/test-windows.cjs`, `tools/diagnose.cjs`,
`tools/bench-windows.cjs`.
Tests/docs: `test/pass6.test.js` (new), this report,
`docs/REQUIREMENTS_MATRIX.md`, `docs/WINDOWS_SETUP.md`,
`checks/verify-windows.ps1` (comments).

## Remaining on-device verification (not done here)

1. `npm run test:windows` on the laptop: wake startup gate PASS with the
   real culture/recognizer/input; then
   `$env:ARISE_INTERACTIVE_WAKE_CHECK='1'` and say “ARISE”, “Arise, open
   Chrome”, “Hey Arise, read my screen”, “ARISE, click Settings” — each
   once, no repeats. Check Settings → Speech input shows the true state
   and **Test wake word** reports detections.
2. `$env:ARISE_WINDOWS_CLICK_CHECK='1'; npm run test:windows` — record
   the printed UIA click milliseconds (n=1 smoke; repeat for warm
   numbers) and confirm Settings was the only window touched.
3. Real voice session timings: quote `perf` snapshot stages
   (`wake.detected-to-listening`, `click.*`, `trace:*`) for cold/warm
   P50/P95 with sample counts before claiming any speed target.
4. Sleep/resume and microphone unplug/replug while wake is armed;
   non-default command microphone selected (wake status must say it
   uses the Windows default input); playback-end rearm by ear.
5. Re-run the pass-5 harmless-window replay check
   (`ARISE_WINDOWS_REPLAY_CHECK=1`) alongside the new click check.
