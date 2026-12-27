# ARISE 2.0 — Windows bug-fix report (duplicates, close targeting, Live screen reading, voice control)

Date: 2026-12-27 · Branch: `arena/3ddfba8a-arise-2-0`
Automated suite (simulated tier): **258/258 PASS** (`npm test`).
Windows gates on the development host (Linux): **PASS=1 BLOCKED=20
NOT_IMPLEMENTED=1** — every desktop/audio/packaged check below is code-complete
and test-covered at the simulated tier, but only the target PC can confirm
real desktop behaviour. Nothing BLOCKED is reported as a pass.

## Verify on the laptop (from the repo root)

```powershell
npm ci
npm test
powershell -ExecutionPolicy Bypass -File checks\verify-windows.ps1
```

Then, with ARISE running: open Calculator and Chrome, say “close Calculator”
once and confirm Chrome stays open; in Gemini Live say “read my screen” and
confirm the answer is spoken in the same voice and follow-ups still work;
say “mute” during a long task and confirm the task continues; “stop
everything” and confirm speech and tasks both stop.

## Root cause 1 — duplicate requests and executions

There was **no request identity anywhere** in the pipeline:

- Standard voice: `Voice.finish()` turned every finalized segment into an
  independent `Runtime.run()`; a retransmitted/echoed final transcript was
  indistinguishable from a new command.
- Gemini Live: dedupe was a `Set` of provider call ids plus a text-keyed
  `pendingCalls` map that **deleted its entry when the job settled**, so a
  retransmitted or re-emitted call (new id, same turn) executed again.
  The same pattern existed in the Realtime path.
- The `missedCommand` local-recovery fallback ran in the same message
  handler *before* tool calls were processed and keyed off a per-turn flag,
  so a turn that both called `operate` and completed could execute twice.
- `Runtime.run()` queued duplicate foreground jobs and executed each one;
  renderer IPC listeners could also accumulate (`preload.events()` added a
  fresh `ipcRenderer.on` per registration).

Fixes (production paths, not test-only):

- New `app/requests.js` **execution ledger** in `Runtime.run()`: identity
  priority toolCallId → utteranceId (assigned per finalized transcript in
  `Voice.finish`, with a 1.5 s same-capture retransmission guard) →
  renderer requestId → Live turn key. Duplicates (concurrent, post-success
  retransmits, reconnect replays, late duplicates of cancelled calls)
  return the single recorded outcome; intent­ional repeats carry fresh ids
  and execute. Entries are retained ~10 min and capped; running entries are
  never evicted.
- Voice (Gemini) and Realtime now claim each turn's tool calls *before* the
  turn-complete fallback, dedupe per turn in the transport layer as well,
  answer every provider call id exactly once, and honour
  `toolCallCancellation` / `response.cancelled` / item deletion by aborting
  that call's execution — late results are neither acted on nor spoken.
  Interim transcripts never execute (asserted in tests).
- `preload.js` registers exactly one `view`/`fx` listener per renderer.
- Structured `trace` events carry sessionId, utteranceId, toolCallId,
  turnId, taskId, source, attempt and target identity (handle/pid/exe/title
  only — no audio or credentials); the same ids land in perf trace metadata.

## Root cause 2 — closing the wrong (or no) window

- `closeApp` matched **only exact exe basenames** (`calculator.exe`), but
  Windows 11 Calculator is a packaged app hosted by
  `ApplicationFrameHost.exe`; Paint/Notepad/Settings are likewise packaged.
  Hence “no Calculator window” while it was visibly open, and success only
  after manual focus (when the command degraded to a foreground-target
  close). Post-close verification also re-queried by exe name, which is
  meaningless for shared hosts.
- The accidental Chrome closes: the `window-operation` capability listed
  `keyboard-shortcut` as an automatic alternative, the default catalog
  binding mapped “close window” to `alt+f4`, and duplicate executions
  queued behind each other — after Calculator closed, a later Alt+F4 (or a
  fallback retry) landed on whatever was foreground next (Chrome).

Fixes (`app/windows.js`, `app/catalog.js`, `app/runtime.js`, `app/engine.js`
via `buildExecutor`):

- Full top-level enumeration with handle, pid, title, exe basename, **full
  exe path** and window class. Pure, unit-tested matcher
  (`resolveCloseTargets`): exact exe (100) > ApplicationFrameHost + exact
  title (95) > exact title (80) > leading title word (50). Catalog hints
  feed exe identity.
- Selection: caller-supplied recently used handle wins (runtime passes it),
  otherwise a unique top score; **ties are refused with a question**, and a
  no-match closes nothing. Identity is re-verified immediately before
  posting, `WM_CLOSE` goes to that handle only, and success requires that
  exact handle to be destroyed (a surviving window is reported as
  likely waiting for save/confirm). No Alt+F4 fallback anywhere: the
  catalog `close window` binding was removed (the phrase now routes to the
  targeted window close), and engine alternatives for close operations are
  refused outright. Processes are never terminated to fake a close.

## Root cause 3 — Gemini Live screen reading killed the session

No single line “crashed” the model; several paths could each terminate or
stall the Live turn, and the tool layer converted **every** failure into a
session teardown:

- Any tool-job rejection called `end()` → `fail()` → websocket terminate.
- A malformed server frame also ended the session.
- Screen requests that fell through local OCR needed cloud vision consent;
  in Live that meant a modal dialog chained behind any earlier pending
  approval, so the tool could hang with no speech and no error. Plain
  *screenshots* (local clipboard only, nothing uploaded) pointlessly went
  through the same approval path.
- The local `missedCommand` recovery for screen questions spoke its result
  with the **local Windows voice**, silently abandoning the selected
  Gemini voice; its phrase list also missed “what is on my screen?”,
  “take a screenshot” and “explain the error on my screen”.

Fixes:

- Tool errors are now returned to the model as the tool result
  (“operate failed: …”) and the session stays up; malformed frames are
  ignored; genuine transport close/error still ends the session. A failed
  screen read therefore produces an honest spoken/visual failure with the
  conversation preserved.
- The Live screen path reuses the exact workspace pipeline
  (`Runtime` vision: local OCR first, then consent-gated vision) — no
  second implementation. Local screenshots need no upload consent.
- `missedCommand` now covers all reported screen phrasings, runs only when
  no tool call handled the turn, and delivers its result back into the Live
  session as a text turn so the **same Gemini voice** speaks it (local
  speech only when Settings explicitly allow fallback; otherwise visual).
- `toolCallCancellation` and barge-in interruptions abort the in-flight
  execution instead of answering it late into a new turn.

## Voice control (mute vs stop vs cancel)

Previously: bare “stop/cancel” aborted *all* work and speech together;
“be quiet/mute voice” permanently flipped the `talk` preference off;
bare “mute/keep quiet/stop talking” were not routed at all.

Now (`app/router.js`, `app/runtime.js`, `app/main.js`, `app/media.js`,
`app/store.js`, `app/ui.js`):

- **Speech mute** (“mute”, “keep quiet”, “be silent”, …): persistent
  `speechMuted` setting + immediate hard speech stop incl. suppression of
  late audio until the next user turn. Background work continues; wake word
  unaffected. **Unmute** (“unmute”, “you can speak”, “resume speaking”)
  clears it and any temporary quiet.
- **Stop talking** stops current/late speech only.
- **Microphone mute** is separate (`mute the microphone`): capture audio is
  dropped in the voice layer; speaker and wake word unchanged.
- **Cancel task** (“cancel the task”, “cancel it”) aborts only the newest
  (or clarified) job. **Cancel all** (“stop everything”) aborts all jobs,
  stops speech, and late callbacks cannot restart actions (ledger +
  per-call signals).
- Bare **“stop”** is contextual: speech stops immediately; if work is
  running it is preserved and a short clarification is shown (never spoken
  while speech is muted) — “cancel it” / “just stay quiet” / “keep it
  running” resolve it. With nothing running, bare stop just stops speech.
- Generic task-start speech remains off by default (particles signal
  start); the selected Gemini voice is preserved (see above).

## Screenshots and clicks

- One screenshot request = one capture (duplicate requests deduped by the
  ledger; freshness recapture remains the only retry). “Save this
  screenshot” writes a timestamped PNG under `<workspace>/screenshots/` and
  returns the path; plain screenshots still go to the clipboard only.
- Label clicks re-verify the target is present immediately before clicking
  (fresh UIA find, falling back to the existing OCR/vision locate) — a
  stale point is never clicked. DPI/multi-monitor handling is the existing
  DIP/screen conversion in `dispatch`.

## Tests actually executed (this host, simulated tier — 258/258)

- `test/requests.test.js` (15): ledger priorities/TTL/cancelled-stays;
  concurrent + retransmitted duplicate tool calls and utterances execute
  once; fresh ids execute again; late duplicate of a cancelled call never
  runs; mute-preserves-work, contextual stop/clarify/cancel-it,
  stop-talking, cancel-all, mic-mute independence, muted clarification;
  close-app preferred handle; screenshot save vs clipboard-once.
- `test/voice-live.test.js` (8): interim fragments execute nothing;
  duplicate ids same/different execute once and answer all ids;
  cancellation aborts and answers nothing late; failing screen call keeps
  the session alive; screen reading delivers into the turn and follow-ups
  work; missed screen command recovers into the Live voice; no double
  execution with the fallback; phrase coverage.
- `test/realtime-dedupe.test.js` (3), `test/windows-close.test.js` (7):
  Realtime parity; Calculator/Chrome/Settings/Paint/Notepad identity,
  ties, missing-app and title gates.
- Updated `test/voice.test.js` Live expectations and
  `test/acceptance.test.js` (116 route scenarios incl. new control phrases).
- Full suite re-run: **258/258**.

## Still pending real Windows verification (Gate 2/3/4 — run the command above)

- Enumeration identity checks on the laptop (Calculator/Chrome rows; open
  each app first), plus actually closing Calculator while Chrome stays open.
- Gemini Live screen read end-to-end with the real provider (voice parity,
  follow-ups, provider failure, empty OCR, interruption, reconnect replay).
- Mic/speaker/echo behaviour, wake word, sleep/resume, packaged smoke.
  `tools/test-windows.cjs` now reports these as BLOCKED=20 on non-Windows;
  on Windows the new identity checks execute read-only enumeration.
