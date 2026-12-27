# ARISE 2.0 — Requirements Traceability Matrix

Statuses use the directive vocabulary. “Awaiting Windows verification” means
the code path is implemented and unit-tested where testable without Windows,
but final proof requires the Windows app on the target machine — no such
claim is made from mocks alone.

| # | Requirement | Current implementation | Files | Status | Problems found | Root cause | Solution | Verification |
|---|---|---|---|---|---|---|---|---|
| R1 | No automatic spoken “On it”/equivalent at task start; visual acknowledgement instead | `taskStartAck` (default **false**) gates both renderer paths; particles show executing state | `app/ack.js`, `app/ui.js`, `app/runtime.js`, `app/store.js` | Implemented and verified (unit) | “On it.”/“On it!”/“Certainly.” spoken on every standard task; delayed “On it.” in Live; Gemini prompt instructed “Opening Notepad.” | Renderer `begin` handler + Live prompt design | Central policy module, default-off setting, prompts rewritten to forbid generic acknowledgements | `test/ack.test.js` (defaults, opt-in only, runtime `begin.ack=false`, Live prompt text); grep audit |
| R2 | Provider-native voice consistency; never silently switch voices | `voiceFallback: 'visual'|'local'`; media layer honours it; missing selected Windows voice no longer substituted | `app/media.js`, `app/ack.js`, `app/models.js` | Implemented and verified (unit) | Provider TTS failure → Windows male/default voice; missing voice → different local voice | Unconditional fallback in `render().catch`; permissive voice pick in `say()` | Policy-gated fallback with visual notice; selected-but-missing voice is skipped with a notice | `test/ack.test.js` provider-media tests |
| R3 | Independent settings: task-start ack, completion announcement, long-task progress, provider/local voice, preferred voice, fallback policy, rate, verbosity, personality | `taskStartAck=false`, `announceCompletion=true`, `announceProgress=false`, `voiceFallback='visual'`, `verbosity='balanced'`; existing `voice`, `rate`, `mode` (personality incl. new **Neutral**) | `app/store.js`, `app/main.js`, `app/ui.js`, `app/ai.js`, `app/voice.js` | Implemented and verified (unit) | None of the new keys existed; `talk` conflated answers+acks | Settings schema predated the requirement | New validated keys + Settings → Interaction controls; `personality` accepted as alias for `mode` | `test/ack.test.js`; `node --check` all modules |
| R4 | Understand outcome phrasings without memorised commands | Deterministic aliases + model planning (`plan/observe`) | `app/router.js`, `app/runtime.js`, `app/ai.js` | Implemented; Windows verification pending for live launches | “get Chrome running”, “bring back…”, “browser I normally use” missed fast path | Router only knew verb-object forms | Intent aliases with app/website/settings distinction preserved | `test/ack.test.js` routing cases |
| R5 | Persistent autonomous loop: understand → inspect → plan → act → observe → verify → recover/replan → report | `Runtime.resolve/plan/sequence/watch`, spawn-verify polling, honest “could not confirm” states | `app/runtime.js`, `app/windows.js` | Implemented (unit-verified, pass 2 engine); Windows verification pending | First plan could be trusted too much in screen tasks | — | Pre-existing observe batches + verification retained; unverified outcomes flagged `unconfirmed` instead of claimed success | Existing test suite; Windows verification pending |
| R6 | Never give up prematurely; bounded retries/alternatives; no duplicate side-effects | Rescan on miss, Live de-duplication, single-flight captures, approval gates | `app/windows.js`, `app/voice.js`, `app/runtime.js` | Implemented (unit-verified, pass 2) | Launch failure path ended at one mechanism for path-less catalog entries | Single-attempt launch, no recorded attempts | Bounded recorded recovery chain (running window → executables → App Paths → Start Menu .lnk → AppID); decline is permanent (no retry); idempotency keys; no-progress halt | `test/engine.test.js`, `test/launch.test.js`; Windows verification pending |
| R7 | Latency measurement P50/P95/P99 and optimisation | `app/perf.js` ring-buffer samples (`route`, `task-total`); emitted per task; snapshot exposure; `tools/bench.cjs` micro-benchmark | `app/perf.js`, `app/runtime.js`, `app/main.js` | Implemented (unit-verified, pass 2) | Only total elapsed shown; no stage data | No trace identity across stages | Per-task traces (routed→planned→spoken→verified→complete/failed), per-leg `trace:*` percentiles, `step:<action>` timings, `npm run bench` | `test/perf.test.js`; bench recorded in `docs/PASS2_FINAL_REPORT.md` |
| R8 | Multiple execution paths (fast local / intelligent / learned / background) sharing task tracking | All four exist: router fast path, model plan, learned skills, timers/watchers | `app/runtime.js`, `app/store.js` | Implemented (pre-existing, kept) | — | — | Retained; completion/progress speech policies apply uniformly | Existing tests |
| R9 | Reliable app/window management; apps ≠ websites; verify launches | Catalog scan (Start Menu, registry, known exes), `knownApp` strict matching, `shell:AppsFolder`, window verification poll, Settings verification loop | `app/windows.js`, `app/catalog.ps1`, `app/router.js`, `app/runtime.js` | Implemented; Windows verification pending | Historically Chrome launch fragility | Browser-as-site vs app ambiguity | Router keeps `open`=app, `site`=web; strict known-exe resolution for approval-free Live launch returns verified path before spawn | `test/ack.test.js` (paint/calculator/settings ≠ sites); smoke test on Windows pending |
| R10 | Interaction hierarchy API → native → UIA → DOM → shortcuts → OCR → vision → coordinates | UIA dispatch, keyboard, clipboard paste for Unicode, accessibility labels, vision fallback | `app/windows.js`, `app/runtime.js` | Partially implemented (pre-existing) | OCR tier not present as separate engine | Scope | Documented actual hierarchy; vision tier exists via vision profiles | Existing windows/input-guard tests |
| R11 | App-specific shortcut/capability registry | `catalog.js` groups per app, user bindings, docs links, repair flow | `app/catalog.js`, `app/shortcuts.js`, `app/updates.js`, `app/ui.js` | Implemented (pre-existing) | — | — | Retained; no invented shortcuts added | Existing tests |
| R12 | Background work while user types; never type into wrong app; focus ownership | Input guard fails closed on focus change/stuck keys; approval-key lifting checks; serialized foreground mutations with target re-validation | `app/input-guard.js`, `app/runtime.js`, `app/windows.js` | Implemented for guarded dispatch; full per-app background APIs partial | WhatsApp-style flows still need foreground target for typing | Windows input is global | Honest foreground requirement retained for typing; observers run concurrently | `test/input-guard.test.js`, `test/windows-extended-keys.test.js` |
| R13 | Hybrid screen understanding, fresh evidence, privacy | UIA/window metadata first, targeted capture, vision profiles gated by `vision`/`liveVision`, display selection | `app/windows.js`, `app/runtime.js`, `app/ai.js` | Implemented (pre-existing) | — | — | Retained; cooldown prevents a dead vision profile blocking chat | Existing tests; Windows verification pending |
| R14 | Capability-based provider routing, health, fallback chains, timeouts, retries, circuit breaking | Profiles per capability (chat/vision/voiceOnly), discovery, streaming, 75s timeout, key rotation, new error classification + cooldown | `app/ai.js`, `app/models.js`, `app/realtime.js` | Implemented (unit-verified, pass 2) | 503 (NVIDIA safety screening) hammered repeatedly | No failure memory | `classifyProviderError` + `providerCooldowns` (Retry-After aware, default 60s), skipped only when alternatives exist | `test/ack.test.js` cooldown test |
| R15 | Real-time voice: streaming, interruption, no skipped/duplicated/clipped segments | Sentence-stream queue, generation tokens, Live `interrupted` handling, speech gate, barge-in clear | `app/media.js`, `app/voice.js`, `app/realtime.js` | Implemented (pre-existing queue kept; Phase 3 paths removed) | Ack audio could overlap provider audio in Live (acknowledging flag cleared it, audibly) | Two speech sources raced | Ack removed by default; provider PCM clears any opt-in ack before playing | `test/voice.test.js` queue tests |
| R16 | Context/memory categories + follow-ups (“again”, “close that”, …) | Chat history, `last` task, memory list, skills, task store; repeat with target-drift guard | `app/store.js`, `app/runtime.js` | Implemented (pre-existing) | — | — | Retained | Existing tests |
| R17 | Learned reusable workflows | `learn()` after successful direct runs, approval after 2 successes or manual save, `{{input}}`/`{{result}}` params | `app/store.js`, `app/runtime.js` | Implemented (pre-existing) | — | — | Retained | Existing tests |
| R18 | Persistent watchers/reminders with restart recovery | SQLite timers, tick loop, missed-task surfacing, cancel, watch observations | `app/store.js`, `app/runtime.js` | Implemented (pre-existing) | — | — | Retained | Existing tests |
| R19 | Living particle interface, 11 states, replaces spoken ack | WebGL2 engine + state hub: idle, wake, listening, thinking, speaking, executing, waiting (approval), completed, error, sleeping, muted flag; monitoring = executing+watching; audio-reactive | `app/particles/*`, `app/ui.js` | Implemented (pre-existing); FPS claim unverified on target | — | — | Visual activation now the default (and only non-opt-in) task-start signal | `test/particles.test.js` |
| R20 | Reliability/security: offline, provider outage, auth/quota, device loss, sleep/resume, corrupted config | Offline mode blocks network profiles; safeStorage encryption; consent gates; untrusted-content rules; lock-screen abort | `app/main.js`, `app/ai.js`, `app/store.js`, `app/runtime.js` | Partially implemented | Raw provider detail could surface in speech | Error text passed through `say()` | Accepted for-errors (errors always spoken); provider detail retained in message for diagnosis | Existing tests |
| R21 | Real-world test matrix (26 scenarios + A–E) | Automated unit/integration suite; Windows smoke script (`--smoke`, `checks/`) | `test/*`, `app/main.js` smokeTest | Partially implemented | Live Windows behaviours cannot run in this Linux sandbox | Environment | Suite expanded (117 tests); Windows matrix documented as pending in `docs/TEST_RESULTS.md` | `node --test` results |
| R22 | Documentation deliverables + honest completion classes | This `docs/` set | `docs/` | Implemented | No docs existed | — | 14 deliverables written from code evidence | — |

## Pass 2 status addendum (2026-12-27)

Pass 2 implemented the partials above. Superseding statuses (evidence in
`docs/PASS2_FINAL_REPORT.md`): R5/R6 implemented via `app/engine.js` +
`app/capabilities.js` and the `app/windows.js` launch recovery chain;
R7 implemented via trace IDs in `app/perf.js` + `npm run bench`;
R10 gained the local OCR tier (`app/ocr.ps1`) between UIA and consent-gated
vision; R12 gained per-app locks and user-typing deferral; R13 gained
region/adaptive capture, fingerprints and freshness checks; R14 implemented
via capability-scoped circuit breakers (`app/circuit.js`); R15 gained the
`PlaybackController`, echo-aware barge-in, mic recovery and the delayed-ack
guard; R17 gained parameterised workflows with preconditions, strikes and
versions (`app/workflows.js`); R18 gained genuine-signal watchers
(`app/watchers.js`) alongside the UIA generation watcher; R19 gained the
distinct `monitoring` hub state; R21 grew to 196 automated tests plus
fault-injection coverage and single-command diagnostics
(`npm run diagnose`, `npm run release:ready`).

Still pending on-device Windows verification (unchanged honesty rule):
real launches per mechanism, Live/Realtime audio, provider speech, OCR
accuracy, wake behaviour, particle FPS, sleep/resume, installer smoke.
Dedicated monitoring shader channel and per-command terminal completion
remain documented follow-ups, not silent gaps.

## Pass-3 addendum (2026-12-27)

Phase 1 audit wired the disconnected pass-2 pieces: plan snapshots persist
under `plan:pending` and resume at startup (`engine.resume()` preserves
completed steps/indexes, reruns only retry-safe pending steps, reports
failed/blocked steps); existing-skill edits use `store.updateSkill`;
capability alternatives, perception freshness/tiers, lock keys and ack
helpers are called from production paths; traces + breaker snapshot are
exposed in main. Phase 3 added contextual routing (`repeat-modified`,
`refocus-last`, `replay-video`, `open-project`, `watch-command`,
screen-error `vision`) and runtime recent-target/video memory, bounded
latest-project scan, genuine spawned-process watching and app
window-presence watching. Phase 9 completed the dedicated monitoring
shader channel (`uMonitoring`) plus distinct `planning`/`recovery` states
— this closes the pass-2 follow-up noted above. Phase 10 added 110
acceptance scenarios (`test/acceptance.test.js`); Phase 11 added
simulated stability coverage (`test/stability.test.js`). Dead
capabilities exports were removed after a caller audit;
`checkFreshness` now reports fingerprint change vs the previous frame.
Suite: 225/225 simulated tier. Windows/packaged gates remain BLOCKED
off-Windows by design — see `docs/PASS3_FINAL_REPORT.md`.

## Pass-4 addendum (2026-12-27, Windows-reported bugs)

Duplicate execution: an execution ledger (`app/requests.js`) keys work by
provider toolCallId, Voice utteranceId, renderer requestId, then Live turn;
Gemini Live and Realtime claim calls before any local fallback, honour
provider cancellation with per-call abort signals, and no longer tear the
session down on tool errors. Close targeting: full window enumeration with
exe-path/class identity and a scored pure matcher
(`resolveCloseTargets`) handles packaged apps under
ApplicationFrameHost by exact title; ties refuse, missing targets close
nothing, Alt+F4 fallbacks (catalog binding and engine alternative) removed,
verification is handle-scoped. Live screen reading reuses the workspace
vision pipeline, answers failures as tool results instead of ending the
session, and delivers local recovery results back into the Live turn in
the selected voice. Voice control split into speech mute / unmute,
stop-speaking, microphone mute, cancel-task, cancel-all and contextual
bare stop with visual clarification. Suite: 258/258 simulated tier;
Windows gates BLOCKED=20 off-Windows. See `docs/WINDOWS_FIX_REPORT.md`.

## Pass-5 addendum (2026-12-27, repeated Alt+F4 migration)

Root cause: ownership was keyed by provider toolCallId and Live dedupe was
cleared on every turnComplete, so model-generated repeats after a result
executed again and re-snapshotted whatever window was then foreground
(Paint -> Chrome -> Explorer). Fix: one execution budget per proven user
intent in the Live/Realtime transports (survives turns/results/cancel/
reconnect), intent-first ledger keys with id aliases, Runtime one-task-per-
intent plus one-shot side-effect claims (consumed before dispatch, no
alternative-strategy re-dispatch), a tool-only cross-session replay guard,
per-action authorisation for destructive chords, and target-identity
re-verification immediately before shortcuts/clicks. Self-trigger guards:
Live echo suppression while speaking and standard-voice assistant-output
fingerprints. Evidence: before 5 executions/1 intent, after 1 execution
with all call ids answered; suite 271/271 simulated. Opt-in harmless-
window check (`ARISE_WINDOWS_REPLAY_CHECK=1`) in the Windows verifier is
BLOCKED until run interactively on the laptop. See
`docs/REPLAY_FIX_REPORT.md`.

## Pass-6 addendum (2026-12-27, wake reliability + click latency)

Wake: observable local state machine (`app/wake.js`: disabled, starting,
listening, detected, instruction, recovering, unavailable) replacing the
pre-READY `mic==='wake'` claim; “Wake word armed” only after the helper’s
READY. The helper (`app/listen.ps1`) now reports INFO (culture,
recognizer, Windows-default input), loads wake+wildcard and dictation
grammars best-effort, lowers the confidence threshold (0.50 bare / 0.40
with trailing text), and returns trailing same-utterance commands
(`AWAKE\t<text>`) which Voice runs as a proven user-transcript intent
instead of dropping them. Bounded recovery (0.5s/1s/2s, then
unavailable) with classified, Settings-visible reasons; wake defaults on
(explicit saved off still persists); microphone mute stops the
recognizer, speaker mute/playback only pauses it; suspend/resume, lock/
unlock and device-change rearm wake; duplicate detections are
generation-guarded to one session. Settings gained a safe Test wake word
mode (HEARD lines, nothing executed).

Click: new one-request UIA `click` op in `app/access.ps1` served by a
persistent PowerShell worker in `app/windows.js` — resolve, re-resolve
by runtime id, foreground/identity verification, then pattern invoke
(Invoke/SelectionItem/Toggle) or a verified point for pointer input.
Removed two-spawn lookup + fixed 260ms/16ms waits; moved-window
re-resolution replaces stale coordinates; ambiguous or changed targets
stop for clarification; post-invocation uncertainty (stderr marker)
never falls back to a second click. Router adds ordinal (“first
result”) and pointer-context (“this button”) clicks. Pass-5 intent
budgets/effect claims unchanged: one user intent ⇒ at most one click,
cloud fallback only after a local miss and only on authorised paths.
New perf stages (`click.uia-resolve`, `click.local-total`,
`wake.detected-to-listening`, …) record on-device P50/P95 once measured.

Evidence: simulated suite 288/288 (17 new pass-6 tests in
`test/pass6.test.js`); Linux Windows checker PASS=1 BLOCKED=24
NOT_IMPLEMENTED=1. New on-device gates (wake startup/language,
interactive wake detection, harmless Settings UIA click latency) are
BLOCKED until run on the laptop — no Windows speed target is claimed.
See `docs/PASS6_WAKE_CLICK_REPORT.md`.

## Pass-7 addendum — repeated-command (echo) loops

Evidence: laptop transcript after pass 6 — `open notepad` ×7 answered only
“Active window matches Notepad.”, `type at all` ×8 typed into the letter
each time, one acknowledgement spoken 3–4 times. Root causes: Live audio
forwarding resumed the instant playback ended (280 ms grace ineffective),
Live transcription guard had no post-playback window or text comparison,
local duplicate guard was same-capture/1.5 s only, existing-window `open`
claimed an active match without verifying foreground focus, and spoken
output had no dedupe.

Fixes: 900 ms post-playback grace with barge-gated Live forwarding
(`app/media.js`); `_recentPlayback()` + assistant-output ring +
`_echoLike()` fuzzy guard in Live transcription/tool-call paths and local
`finish()` (`app/voice.js`), consecutive-identical-final suppression
within 15 s when playback intervened (surfaced as review transcript, not
executed); `media.say` identical-sentence dedupe (5 s); verified-focus
result for already-running apps with an honest “open, but I could not
bring it to the front” fallback (`app/windows.js`); Live prompt no longer
speaks dictation aloud before typing. Pass-5 intent budgets/claims and
pass-6 wake lifecycle unchanged underneath.

Evidence: simulated suite 298/298 (10 new tests in `test/pass7.test.js`);
diagnose PASS incl. pass-7 line; Linux checker unchanged PASS=1
BLOCKED=24 NOT_IMPLEMENTED=1. Speaker-echo behaviour and foreground-focus
denials are device acoustics/OS policy — on-laptop verification steps in
`docs/PASS7_LOOP_FIX_REPORT.md`; no Windows claim made.
