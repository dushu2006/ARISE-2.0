# ARISE 2.0 — Pass 2 Final Report

Engineering pass 2 on branch `arena/3ddfba8a-arise-2-0` (base `ba66405`, pass 1).
Every claim below is backed by committed code and this sandbox's test runs.
Live Windows/Electron behaviour (real launches, Gemini Live/Realtime audio,
provider speech, wake word, GPU particle FPS) was **not** verifiable in the
Linux sandbox and remains pending the on-device run documented at the end.

## New functionality

1. **Capability-scoped circuit breakers** (`ea6e819`, `a4b33d0`) — provider
   health keyed by provider+endpoint+model+capability+credential
   (`app/circuit.js`). A vision 503 (e.g. NVIDIA safety screening) no longer
   blocks text on the same profile. Auth/429 rotate credentials; 5xx records
   once and stops (no retry storm). `allowFallback=false` genuinely picks the
   first eligible profile only. Speech synthesis has its own breaker.
2. **Structured execution engine + capability registry** (`0558169`) —
   `app/capabilities.js` describes every tool/capability (purpose, args,
   preconditions, effects, verification, failure modes, alternatives,
   permission, retry-safety). `app/engine.js` executes dependency-ordered
   plans with postcondition checks, bounded alternatives, idempotency keys,
   no-progress halting, cancellation propagation, concurrent background
   batches, serialisable snapshots and `resume()`. `Runtime.sequence` runs on it.
3. **Launch recovery chain** (`4b0b924`) — ranked candidates (running window →
   manual/known/catalog executables incl. App Paths → Start Menu `.lnk` →
   registered AppID), attempts recorded, no second mechanism after dispatch
   (no duplicate launches), missing files fall through safely.
4. **Hybrid perception + background execution** (`157caa2`) —
   `app/ocr.ps1` local Windows OCR (zero-install, probe mode), region/adaptive
   capture with timestamps/handles/fingerprints, local-first tiering
   (metadata → UIA → OCR → consent-gated vision), per-app FIFO `ResourceLocks`,
   and bounded deferral of foreground steps while the user physically types.
5. **Real-time voice hardening** (`a0d90f0`) — `PlaybackController` owns every
   audible segment (strict order, generation tokens, instant interrupt),
   echo-aware barge-in (sustained loud frames only), one-shot microphone
   device recovery, mic-sensitivity setting, and a generation-guarded delayed
   ack that can never fire after completion/cancellation.
6. **Parameterised workflow learning** (`1e8cfbe`) — successful runs are
   generalised into templates with `{{pN}}` slots (longest whole-word spans
   that appear in executed commands; `open` targets stay preconditions).
   New utterances bind by token-boundary alignment or don't match. Store v2:
   versioning, failure strikes invalidating after two consecutive failures,
   edit-to-repair, `autoLearn` setting.
7. **Genuine-signal watchers** (`1e8cfbe`) — `app/watchers.js`: download
   (partial file gone + stable size), file appear/change, process exit
   (new `win.processAlive`), screen fingerprint change; timeouts are honest,
   inactivity never completes. The existing UIA generation watcher remains
   for editor/browser scopes.
8. **Distinct particle `monitoring` state** (`6764ab9`) — hub weight driven by
   `watching` task states, layered under speaking/thinking/listening.
9. **Trace-ID latency plumbing + tooling** (`1207c29`) — one trace id per task
   (routed → planned → spoken → verified → complete/failed), per-leg
   `trace:*` percentile samples, per-step `step:<action>` timings, last-25
   trace retention; npm commands `bench`, `diagnose`, `check:powershell`,
   `test:windows`, `release:ready`.

## Improvements over pass 1

- Provider cooldown (whole-profile) replaced by capability breakers (R14).
- Ad-hoc sequence execution replaced by the dependency-aware engine (R5/R6).
- Single-mechanism launch replaced by the recorded recovery chain (R6/R9).
- Vision-only screen reading gained a local OCR tier before any upload (R10/R13).
- Foreground typing gained explicit user-typing deferral (R12).
- Text-command skills gained parameterisation, preconditions, verification
  strikes and versions (R17).
- Inactivity-adjacent watching gained genuine completion signals (R18).
- Two-stage latency (`route`, `task-total`) gained full task traces (R7).
- Particles gained an independent monitoring state (R19).

## Bugs fixed during pass 2

- Retry policy treated 429 (per-credential quota) like 5xx (service outage):
  rotation wrongly stopped after the first key (`a4b33d0`).
- Engine retried after consent was declined (6 provider requests instead of
  5): declined/permission outcomes are now permanent, never retried (`0558169`).
- Dependent step stayed `pending` after a halt instead of `blocked`.
- Launch rewrite threw on missing shortcut/executable instead of falling
  through the recovery chain (safe `isFile` guard).
- Lock waiter timer `unref()` let the event loop drain mid-wait (test
  cancellation); removed.
- Workflow generalisation carved slots mid-word (`small` inside `smaller`)
  and produced NaN approved flags; whole-word patterns + boolean coercion fixed.
- `interruptPlayback` initially left queued local utterances stranded; queue
  is now dropped on interrupt.
- PlaybackController double-fired `onend('cancelled')` for the playing
  segment during interrupt; pump owns that completion now.

## Performance (before/after)

Logic-only micro-benchmarks (this sandbox; NOT Windows E2E):

| Path | Pass 1 | Pass 2 |
|---|---|---|
| route "open calculator" p50/p95/p99 | 0.003 / 0.005 / 0.031 ms | 0.003 / 0.005 / 0.035 ms |
| route "open chrome" p50/p95/p99 | 0.002 / 0.004 / 0.019 ms | 0.002 / 0.004 / 0.016 ms |
| route "system status" p50/p95/p99 | 0.002 / 0.004 / 0.015 ms | 0.002 / 0.002 / 0.006 ms |
| workflow bindParams (new) | — | 0.002 / 0.002 / 0.009 ms |
| trace begin+4 stages+end (new) | — | 0.004 / 0.005 / 0.024 ms |

No measurable routing regression; new machinery costs microseconds.
Run `npm run bench` on the target PC alongside a real voice session and
quote `trace:*` segments for wake→first-audio numbers.

## Verification evidence

- Full suite: **196 tests, 196 pass, 0 fail** (`node --test`), up from 117 in pass 1.
- New suites: circuit (12), engine (10), launch (4), perception (13),
  voice2 (9), workflows (10), watchers (9), particles monitoring (+1),
  perf traces (4), fault injection (6).
- `npm run release:ready` — PASS in this sandbox: unit tests, `diagnose`
  (no failures; Node 22 WARN only), `bench`, PowerShell parse checks
  (honest SKIP off Windows).
- Pre-existing Windows CI (`.github/workflows/windows.yml`) is unchanged and
  still gates merges on `windows-latest`.

## Windows verification still required

Run on the target PC: `npm run test:windows`, `npm run check:powershell`,
`npm run diagnose`, `npm run bench`, plus a manual pass over: real app
launches (each recovery mechanism), Gemini Live/Realtime audio and barge-in,
provider speech quality, Windows OCR accuracy/latency on the target display
setup, wake sensitivity at the chosen setting, particle FPS/quality tiers on
the target GPU, sleep/resume, permission prompts, installer smoke. None of
these were provable from the Linux sandbox; unit tests do not substitute.

## Incomplete requirements / blockers

- **Dedicated monitoring shader channel**: the hub state is independent, but
  the renderer folds it into executing/waiting channels until a shader change
  can be GPU-verified on target hardware.
- **Per-command terminal completion**: process-exit watching is genuine for
  application exit; per-command completion needs shell-integration hooks
  (documented, not faked).
- **Local Windows TTS has no real analyser** (platform limitation): particle
  reactivity for local speech is synthetic boundary pulses, as in pass 1.
- **Workflow editing UI**: edit/version works via the Skills editor text
  field and `store.updateSkill`; there is no dedicated parameter editor UI.
- **Cold/warm E2E latency split**: trace plumbing records the legs; cold vs
  warm separation needs repeated on-device sessions to attribute (e.g.
  first-frame model load vs warm path).

## Validation commands

```sh
npm test                # 196 unit/integration tests
npm run diagnose        # headless environment report (no secrets printed)
npm run bench           # logic micro-benchmarks + CPU/memory (alias bench:windows)
npm run check:powershell# parse-checks every shipped .ps1 (Windows)
npm run test:windows    # full suite on Windows (honest skip elsewhere)
npm run release:ready   # tests + diagnose + bench + parse checks gate
npm run dist            # installer build (explicit, separate step)
```

## Commits (pass 2)

| Commit | Subject |
|---|---|
| `ea6e819` | feat(routing): capability-scoped circuit breakers replace profile cooldown |
| `a4b33d0` | fix(routing): 429 rotates credentials as quota failure; only 5xx stops rotation |
| `0558169` | feat(engine): structured plan execution with capability registry, recovery and resume |
| `4b0b924` | feat(launch): recorded recovery chain across running windows, executables, App Paths, shortcuts and AppIDs |
| `157caa2` | feat(perception+background): local OCR tier, region capture, per-app locks, typing deferral |
| `a0d90f0` | feat(voice): ordered cancellable playback, echo-aware barge-in, delayed-ack guard |
| `1e8cfbe` | feat(workflows+watchers): parameterised learned workflows and genuine-signal watchers |
| `6764ab9` | feat(particles): distinct monitoring state for background watchers |
| `1207c29` | feat(perf+tooling): end-to-end trace IDs and single-command diagnostics |
| (this commit) | fault-injection tests + pass-2 documentation |

40 files changed vs `ba66405` at last count (`git diff --stat ba66405..HEAD`).
