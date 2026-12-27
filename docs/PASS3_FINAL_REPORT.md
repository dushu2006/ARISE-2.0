# ARISE 2.0 — Pass 3 Final Report

Date: 2026-12-27 · Branch: `arena/3ddfba8a-arise-2-0`
Automated suite (simulated tier): **225/225 PASS** (`npm test`, Linux sandbox)
Windows gates on this host: **BLOCKED** — see below. Nothing Windows-only is
claimed as executed.

## Run the complete safe verification on the target PC (one command)

```powershell
powershell -ExecutionPolicy Bypass -File checks\verify-windows.ps1
```

It prints one readable PASS / FAIL / SKIPPED / BLOCKED / NOT_IMPLEMENTED line
per check across four labelled gates: (1) cross-platform automated,
(2) Windows integration, (3) hardware/audio, (4) packaged application.
Skipped/unsupported never counts as success.

## What is verified working (simulated tier, evidence in `test/`)

- **Audit wiring (Phase 1):** interrupted plans persist (`plan:pending`) and
  resume on startup keeping completed steps; capability alternatives,
  perception tiers/freshness, lock keys, ack policy, perf traces and the
  circuit-breaker snapshot are all connected to production paths
  (`test/resume.test.js`, commit `40eaf89`).
- **Verification honesty (Phase 2):** `tools/test-windows.cjs` runs genuine
  gated checks and reports BLOCKED off-Windows instead of implying desktop
  success; `diagnose` no longer claims desktop checks it did not run.
- **Contextual commands (Phase 3):** "do that again, but use Edge",
  "bring back the document I was editing", "play the video I watched
  yesterday", "open my project in vscode", "run npm test and tell me when
  it finishes" (genuine process-exit watch), "monitor Antigravity"
  (window-presence watch), screen-error → vision
  (`test/contextual.test.js`, `test/acceptance.test.js`).
- **Acceptance scenarios (Phase 10):** 110 phrasings route as specified
  (meta-asserted count ≥100), plus runtime rows for close-app, project
  resolution, offline blocking and stop. Route/runtime tier only.
- **Stability (Phase 11, simulated):** 25 repeated commands, repeated
  failures, 8 concurrent jobs + 9th refused as Busy, no leaked jobs
  (`test/stability.test.js`).
- **Particles (Phase 9):** 13 hub states incl. distinct `planning` and
  `recovery`; dedicated `uMonitoring` shader channel (orbital ring +
  brightness sweep) replaces the pass-2 fold; original logo/gradient kept
  (`test/particles.test.js`).
- **Latency/privacy increments (Phases 5/7):** traces carry a cold flag
  (first 3 tasks), OCR stage is marked, undici keep-alive dispatcher for
  provider connections (guarded), `redactSensitive` masks emails,
  credentials, SSNs and card-like numbers in screen text sent for review;
  `checkFreshness` now reports fingerprint change vs the previous frame.

## Bugs found by the pass-3 audit and fixed

1. `PlanExecutor` ignored its `onSnapshot` callback; `engine.resume()`
   dropped step indexes and hid failed steps — interrupted-work resume was
   unreachable in production. Wired end-to-end (persist → startup resume).
2. Skill edits for existing skills were unreachable (`updateSkill` dead).
3. Perf traces/breaker snapshot and several perception/lock/ack helpers
   were test-only; now called from runtime/main/UI paths.
4. `test:windows`/`diagnose` could report desktop success without running
   desktop operations. Replaced with gated, status-honest checks.
5. "open my project in vscode" launched an app literally named
   `project:vscode`; now resolves the newest project folder.
6. No close-window/close-app primitive existed ("close this window",
   "close paint" fell to the model). Added graceful `WM_CLOSE` in
   `windows.js` (app may prompt to save; never `TerminateProcess`) with
   post-close verification, plus `close-app` routing/runtime/capability.
7. "explain the code on my screen" bypassed vision (answered blind);
   fixed, with a word-boundary guard so "screensaver" does not match.
8. "open my usual browser", "find/play … videos on youtube",
   "switch window", "lock my pc" were not deterministic; now routed
   (`alt+tab`, `meta+l`, YouTube search/video, browser alias).
9. Dead capabilities exports (`forCapability`, `describe`, `laneFor`)
   removed after a whole-repo caller audit; `PARTIAL_EXT`/`requiresOf`
   confirmed live internally.

## Partial / known gaps (honest)

- "list notes", "open note X", "find todo.txt" fall through to the model
  (model tool planning may still fulfil them; no deterministic route).
- Bare "resize window by 20 percent" has no direction — left to the model
  rather than guessing bigger/smaller.
- "resume"/"continue" as bare words go to the model; startup plan-resume
  is deterministic, in-session continuation is model-mediated.
- `closeApp`, `meta+l` lock, and the monitoring shader are code-complete
  but their real Windows visual/effect behaviour is unverified until
  Gate 2 runs on the target machine.
- Undici keep-alive only takes effect where the host exposes `undici`;
  guarded fallback otherwise.

## Performance (measured here vs targets)

Warm-JIT logic cost on this sandbox (`node tools/bench.cjs`, n=2000):
router p50 ≈ 0.003 ms, p95 ≈ 0.006 ms (e.g. "open chrome",
"search youtube for comedy videos"). This is **not** end-to-end latency:
wake-word, provider first-token, TTS first-audio, capture/OCR and launch
targets (<50 ms visual, <300 ms first local action, <1 s first cloud
audio, 60 FPS) remain unmeasured until traced on the Victus. In-app
traces now separate cold (first 3 tasks) from warm.

## Windows integration / audio / packaged (Gate 2–4)

On this Linux host: `PASS=1 BLOCKED=17 NOT_IMPLEMENTED=1`
(settings persistence passes cross-platform; Electron startup, IPC,
discovery/launch, window ops incl. new close, UIA, capture, OCR,
clipboard restore, mic/playback/wake, background execution, sleep/resume,
shutdown, packaged smoke all await the target PC). Audible-by-ear is
`NOT_IMPLEMENTED` by design — verify manually via Settings → Test speech.
Voice defaults unchanged: no generic spoken ack ("On it" etc. off by
default, particles are the feedback), selected Gemini voice preserved,
no silent switch to a Windows voice.

## Real-world success rates

**Not measured.** No Windows runs exist yet; simulated acceptance is
110/110 at route tier with runtime-row coverage in
`test/acceptance.test.js`. Do not quote these as desktop success rates.

## Packaged readiness

Gate 4 BLOCKED until `npm run dist` on Windows and
`ARISE_PACKAGED_EXE` is set, then re-run the PowerShell command above.
Settings/workflows/API profiles/history formats were preserved throughout
pass 3; no credentials or private data were committed.
