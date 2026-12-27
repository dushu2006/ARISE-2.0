# ARISE 2.0 — Test Results

Environment for this pass: Linux sandbox, Node v22.22.3, after
`npm ci`. Command: `node --test` (discovers `test/*.test.js`).

## Results

| Run | Tests | Pass | Fail |
|---|---:|---:|---:|
| Baseline (before overhaul changes, deps installed) | 107 | 107 | 0 |
| After Phase 3 + routing + provider changes | **117** | **117** | **0** |

(Without `node_modules`, 6 files fail to load on `ws`/`koffi` imports —
an environment prerequisite, resolved by `npm ci`; see WINDOWS_SETUP.)

## Coverage by file

| File | Covers |
|---|---|
| `test/arise.test.js` | End-to-end runtime/routing/task behaviours of the existing app |
| `test/voice.test.js` | Sentence queue ordering & cancellation, speech gate, review/test modes never dispatch, Live/Realtime tool de-duplication, **Live prompt forbids spoken acknowledgements** (extended this pass) |
| `test/ack.test.js` (new) | **Phase 3:** defaults off (incl. legacy settings), opt-in-only ack, completion-announcement gating, provider-TTS fallback denied by default / allowed on opt-in, runtime `begin.ack=false`→`true`; outcome-phrasing routing; Paint/Calculator/Settings ≠ websites; `Perf` percentiles; provider error classification + cooldown skip |
| `test/providers.test.js` | Model discovery (NVIDIA/Gemini), key non-leakage, offline/URL-change key rules, speech-profile isolation, Realtime tool flow |
| `test/input-guard.test.js`, `test/windows-extended-keys.test.js` | Fail-closed typing guards, focus/stuck-key handling, extended keys via recorded user32 |
| `test/particles.test.js` | Logo geometry, 10-state hub priorities/pulses, audio analyser, WebGL shader validity & quality presets |

## Directive §23 scenario matrix — honest status

Automated equivalents cover the logic of scenarios 10 (interrupt), 12
(**no “On it”**), 13 (provider 503 classification/cooldown), 17 (follow-up
context), 18 (already-open window focus logic), 20–23 (cancel, de-dup,
concurrency, long conversation) at unit level. Scenarios requiring a real
Windows desktop (01–09, 11 live provider audio, 14 offline behaviour in the
packaged app, 15 live focus races, 16 real watcher timing, 19 live unknown
tasks, 24 sleep/resume, 25 restart persistence) are **implemented but
awaiting Windows verification**; the app's built-in `--smoke` check
(`app/main.js#smokeTest`, `checks/`) is the vehicle. Complex scenarios
A–E are supported by the same mechanisms (research+files, watchers,
plan/observe, router distinctions) but have not been executed end-to-end on
Windows in this pass and are not claimed as verified.

## Syntax/static checks

`node --check` passes for every modified module
(`ack`, `perf`, `store`, `voice`, `media`, `runtime`, `ai`, `main`, `ui`,
`router`). Final grep audit for acknowledgement strings is recorded in
`docs/BUG_FIX_REPORT.md` BF-01.
