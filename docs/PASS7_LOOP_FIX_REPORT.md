# Pass 7 — Echo-loop fix report

Evidence: the laptop transcript pasted after pass 6, showing three loops in
one session — `open notepad` repeated 7 times answered only by “Active
window matches Notepad.”, `type at all` repeated 8 times typing “at all”
into the letter each time, and the same “searched for the song again”
acknowledgement spoken 3–4 times in a row. This pass breaks those loops in
simulation. **Nothing here is Windows-verified yet**; the acoustic and
focus behaviour must be re-checked on the laptop (steps at the end).

## Root causes found in code

1. **Post-playback echo reached the Live provider unguarded.**
   `app/media.js` sent real microphone audio again the instant playback
   ended (`pass = !talking || …`): the 280 ms `quietUntil` grace was
   ineffective for Live forwarding because `pass` was already true once
   `talking` went false. Speaker tail (room echo, device/Bluetooth latency)
   flowed straight to the provider, which transcribed fragments of
   ARISE’s own speech as new user instructions.
2. **Live echo guard checked only the `speaking` flag, with no grace and
   no text comparison** (`app/voice.js`): transcription arriving just
   *after* playback ended started a brand-new intent — the pass-5 budget is
   per-intent, so each echo intent legitimately executed once.
3. **Local duplicate guard was epoch-scoped and 1.5 s.** A repeat arriving
   as a new capture (the normal case after an acknowledgement) always ran.
   The self-echo guard required exact/substring equality with the last
   assistant sentence, so reworded echoes (“typed that … as well” heard as
   “type at all”) passed through.
4. **False focus claim.** `open` on an already-running app returned
   “Active window matches …” even when the 8×60 ms verification loop never
   saw the target in the foreground. `SetForegroundWindow` from a
   background process is commonly denied silently — the user saw Notepad
   never come forward and kept repeating the command.
5. **No spoken-output dedupe.** The identical acknowledgement delivered
   again (one per tool result in a batch) was spoken again every time.
6. **The model spoke dictation aloud before typing it** (“At all.”, then
   the `type` call), feeding the microphone its own next command.

## Fixes

- `app/media.js`: post-playback grace 280 ms → 900 ms; during playback
  *and* grace, Live audio is forwarded only when sustained-loud barge-in
  frames indicate the user (`pass = !muted || bargeDecision(…)`), otherwise
  silence is sent. `say()` drops a normalized-identical sentence repeated
  within 5 s (`isRepeatedSpeech`, reset by `clear()`).
- `app/voice.js`:
  - playback sequence + end-time tracking in `talk()`;
    `_recentPlayback()` covers speaking + 1.2 s grace.
  - assistant-output ring (last 6) with `_echoLike()`: ≥75% token overlap
    with something ARISE said in the last 12 s ⇒ echo.
  - Live: input transcription suppressed during playback/grace or when
    fuzzy-echo-like (no intent started, nothing appended to `heard`);
    tool-only calls in the grace window blocked like during-playback calls.
  - Local `finish()`: consecutive identical finalized command within 15 s
    **with playback between** ⇒ suppressed (traced
    `voice.final.duplicateSuppressed`) and surfaced as a review transcript
    instead of executing; fuzzy self-echo likewise. Repeats with no
    playback between (muted-speech dictation) still execute.
  - Live system prompt: never speak text aloud before typing it.
- `app/windows.js`: existing-window `open` now verifies the target really
  became foreground (one focus retry); if it never lands, the honest
  result is “\<app\> is open, but I could not bring it to the front.”
  instead of a false “Active window matches”.

## Simulated evidence (this sandbox)

- New `test/pass7.test.js`: **10/10 PASS** — duplicate suppression +
  transcript surfacing + after-window re-execution; no-playback repeats
  still execute; fuzzy echo suppressed; genuine new command executes;
  Live grace blocks transcription + tool call (answered `operate
  blocked`, zero runs); post-grace speech executes with
  `user-transcript` provenance; `media.say` speaks an identical line once.
- Full suite: **298/298 PASS** (`npm test`), no regressions.
- `npm run diagnose`: PASS incl. new “pass-7 echo-loop logic” line.
- Linux Windows checker: PASS=1 BLOCKED=24 NOT_IMPLEMENTED=1 (unchanged;
  not Windows evidence).

Trade-off, deliberately: a genuine identical repeat spoken right after
ARISE’s acknowledgement is suppressed for up to 15 s (local path), but the
words land in the input box for review/manual send, and anything at all
after the window — or with different wording — executes normally.

## Still to verify on the laptop

1. `git pull`, `npm ci`, `npm run diagnose` (pass-7 line PASS).
2. Echo loop: start Live, say “type hello” with Notepad open; after the
   acknowledgement, stay silent 10 s. No further typing, no
   `live.input.echoSuppressed`-less phantom commands in the trace.
   Then deliberately repeat “type hello” immediately — it should appear
   as a review transcript, not type twice; wait ~15 s or rephrase and it
   works.
3. `open notepad` twice from another app: first brings Notepad forward
   with “Active window matches Notepad.” If Windows denies foreground,
   you now hear that it is open but could not be brought to the front —
   note whether that occurs (further focus work needs that evidence).
4. Batch a few commands (“click search”, “press ctrl+a”, “type …”);
   the same acknowledgement must be heard once.
5. `npm run test:windows` and `checks/verify-windows.ps1` for the
   carried-over BLOCKED gates (wake, UIA click, replay sentinel).

Not addressed (observed in the same transcript, needs device evidence or
model behaviour): the assistant searched YouTube but did not play a
result (user had to micromanage clicks) — planning quality, not a loop;
“press delete” transcribed in Telugu script yet executed correctly via
Live — local wake/recognizer language on a te-IN system still needs the
Settings wake-test `INFO` line to confirm English recognition.
