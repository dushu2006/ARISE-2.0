# ARISE 2.0 — Repeated-execution (Alt+F4 migration) fix report

Date: 2026-12-27 · Branch: `arena/3ddfba8a-arise-2-0`
Simulated suite: **271/271 PASS** (`node --test`).
Windows gates on this development host (Linux): **PASS=1 BLOCKED=21
NOT_IMPLEMENTED=1**. The desktop side-effect counts below are from the real
`Voice.live` handler and the real `Runtime` driven by recording fakes; the
harmless-window Windows proof is implemented and opt-in (see “Verify on the
laptop”) but has **not** been executed on this host. Do not read the
simulated tier as Windows evidence.

## Verify on the laptop

```powershell
npm ci
npm test
$env:ARISE_WINDOWS_REPLAY_CHECK='1'
powershell -ExecutionPolicy Bypass -File checks\verify-windows.ps1
```

The replay check opens two temporary Notepad windows, runs one authorised
Alt+F4 (closes the first), repeats the same model intent while the second
is foreground (must leave it untouched), then a genuine new intent (must
work), and closes everything it opened by exact handle. It passes only
with the marker `ARISE_CHECK replay guard harmless windows: one Alt+F4,
sentinel untouched` and a clean exit.

## Exact root cause

The previous ledger keyed ownership by **provider toolCallId**. A fresh
tool-call ID is not evidence of a new user instruction, and the model
repeatedly generates new IDs for the same instruction after each tool
result. Reproduced before the fix with the real Live handler (one user
utterance “close Paint”, then five successive model turns):

```text
before: runs=5  requests=[press alt+f4 ×5]
        toolCallIds=[call-1..call-5]
        turnIds=[gemini-live-1-0:0 .. :4]     <- 5 side effects, 1 intent
after:  runs=1  requests=[press alt+f4]
        toolCallIds=[call-1]
        intents=[gemini-live-1-0:intent-1]
        responses=[call-1..call-5]           <- all answered, 1 execution
```

Contributing defects, all in production paths:

1. `app/voice.js` `Voice.live` — dedupe state (`turnJobs`, `handledThisTurn`)
   was **cleared on every `turnComplete`** (pre-fix end of the message
   handler). A tool call generated after a result therefore belonged to a
   “new turn” and executed again. Same pattern in `app/realtime.js`
   (`turnCache.clear()` on `response.done`).
2. `app/requests.js` `ExecutionLedger.keyFor` — priority was toolCallId
   first, so each new model call ID was a new ledger key by construction.
3. `app/runtime.js` `_runOnce` — the target window was snapshotted from
   the foreground at job arrival. A repeat arriving after Paint closed
   legitimately snapshotted Chrome, then Explorer: the migration in the
   report. `validForContext` accepted any non-null target.
4. `app/runtime.js` `buildExecutor`/`sequence` — alternative strategies
   could re-dispatch a one-shot action in a plan (click alternatives), and
   only message-like actions had idempotency keys.
5. Session-scoped Live approval (`actionApprovalSession.approved`) could
   authorise later Alt+F4 repeats without any current user task.
6. Self-triggering gaps: Live input transcription arriving while ARISE
   spoke was accepted unconditionally; standard-voice finals had only a
   1.5 s same-capture guard and no assistant-output fingerprint.

## Fix — one execution per proven user intent, at every layer

- **Live/Realtime transports** (`app/voice.js:463-478, 620-674`;
  `app/realtime.js:105-121, 211-246`): a bounded intent budget. New user
  speech (accepted input transcription / server-VAD speech) starts an
  intent; exactly one `operate` execution is claimed for it. The claim
  survives `turnComplete`, tool responses, provider cancellation and
  reconnect-replay shapes. Later calls — any new call ID, any turn, any
  phrasing — are answered from the single execution (`alreadyExecuted`)
  or with an explicit blocked result, and never reach `Runtime`. Tool
  results now carry `intentId`/`alreadyExecuted`, and locally recovered
  results are labelled “not a new user instruction”.
- **Runtime run ownership** (`app/runtime.js:411-447`, `:448-449`):
  `run()` keeps one logical task per `intentId`; a second run under the
  same intent returns the recorded outcome without creating a job. The
  ledger (`app/requests.js:89-100`) now prioritises intent identity and
  registers tool/utterance/request ids as **aliases** of the one entry,
  so reconnect replays under old ids are recognised.
- **One-shot side-effect claims** (`app/runtime.js:216-285`, wrapper at
  `:1060-1072`): keys/click/type/window/close/message/screenshot are
  claimed by intent + canonical effect **before** consent/dispatch and
  settled with the single outcome — including failures and cancellations,
  so delayed callbacks and plan alternatives cannot re-dispatch. Plan
  steps for these actions also gained idempotency keys
  (`sequence()`), and `buildExecutor` refuses alternative strategies for
  them outright (in addition to the existing close refusal).
- **Tool-only cross-session guard** (`app/runtime.js` `claimEffect`):
  a consequential action claimed from a model call with no proven user
  transcript cannot run again under a fresh intent/session for ten
  minutes, even with a different phrasing or foreground window. Genuine
  repeats are transcript-proven new intents and are unaffected.
- **Shortcut/click target binding** (`app/runtime.js:1098-1100, 1160-1175`;
  `app/windows.js:339-365, 702-714, 799-803`): destructive chords are no
  longer authorised by stale session approval; the authorised target
  identity (handle/pid/exe, plus title for packaged hosts) is re-verified
  immediately before input and before every click; a changed target
  throws before anything is sent. `windows.dispatch` additionally
  consumes each effect key at the SendInput layer, so bypassing the claim
  layer still cannot dispatch twice. Named-app close remains the targeted
  `WM_CLOSE` path — no Alt+F4 fallback was reintroduced.
- **Self-trigger guards** (`app/voice.js:145-160, 360-375, 560-585,
  615-628`): structured traces (`audio.received`, `voice.final`,
  `live.input.transcription`, `live.intent.started`,
  `live.toolCall.claimed/blocked`, `live.toolResult.sent`,
  `sideEffect.claimed/duplicate`, `runtime.intentDuplicate`) carry
  timestamps and session/intent/utterance/tool/task IDs with text hashes
  only — no audio, transcripts or credentials. Live transcription while
  ARISE speaks (without barge-in) is suppressed as echo and cannot start
  an intent; tool-only calls arriving while speaking are blocked; a
  standard-voice final matching ARISE’s own recent spoken answer is
  suppressed. IPC listeners were already single-registered in
  `app/preload.js`; that is now regression-tested.

Compound instructions still work as one task: the model sends one
`operate` request and `Runtime` decomposes clauses/plans internally, with
distinct steps in that single job unaffected. Intentional repeats work
because they arrive as new proven intents (new speech, new typed
submission).

## Tests actually executed (simulated tier — 271/271)

New `test/replay-guard.test.js` (13), plus updated Live expectations in
`test/voice.test.js`/`test/voice-live.test.js`:

- 1 utterance + 10 duplicate calls across turns → **1 execution**, 10
  answered call IDs, 9 `live.toolCall.blocked` traces.
- Different phrasing after success (`press alt+f4` → `close paint`, same
  intent) → blocked, still 1 execution; new user speech → executes.
- Delayed duplicates while pending → 1 execution.
- Provider cancellation mid-execution → late result unanswered, model
  repeat blocked, session alive.
- Assistant-speech echo (Live transcription-while-speaking and standard
  final matching ARISE’s own answer) → 0 executions; same words as real
  user speech → 1.
- Multiple preload `events()` registrations → exactly one listener.
- Runtime migration: Alt+F4 Paint → Chrome → Explorer under one intent →
  **dispatches = [mspaint.exe] only**; fresh intent on Chrome executes.
- Reconnect replay (fresh session/intent/call IDs, tool-only) → blocked
  for both the same and a different consequential action.
- One click per intent across a target change; cancellation during
  dispatch → late duplicates return `Stopped.` with no re-dispatch.
- Failed one-shot click in a plan → alternatives refused, dispatch
  count stays 1.

## Remaining Windows verification

Run the command above on the laptop: the opt-in harmless-window check
(replay marker PASS/FAIL), Calculator/Chrome identity enumeration, and
the manual Live pass (screen read, follow-ups, echo/cancel) from
`docs/WINDOWS_SETUP.md`. Until that marker passes on real Windows, treat
the migration defect as code-fixed and simulation-proven, not
field-proven.
