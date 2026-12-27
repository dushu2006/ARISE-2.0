# ARISE 2.0 — Performance Results

Honesty rule (directive §25): nothing below claims a Windows number that was
not measured on Windows. The sandbox used for this overhaul has no Windows,
no Electron display server, and no access to the target HP Victus.

## What changed and its measured local effect

| Change | Effect | Evidence |
|---|---|---|
| Removed task-start spoken acknowledgement (standard + Live) | Eliminates one full local TTS utterance (synthesis + playback ≈ hundreds of ms) before real work on many tasks; removes a speech-source race in Live | Code path deleted/gated (`app/ui.js`); `shouldAckOnStart` ≈ 0 ms in bench |
| Provider fallback gated by policy | Failed provider speech no longer pays for a second, unwanted local synthesis | `test/ack.test.js` provider-media tests |
| Provider cooldown (60 s / Retry-After) | A 503 profile is skipped while alternatives exist instead of burning a request + timeout per call | `test/ack.test.js` cooldown test |
| Outcome-phrasing aliases | “get Chrome running” etc. take the local route instead of a cloud planning round-trip | routing tests; route p95 ≈ 0.003–0.006 ms warm |
| `Perf` instrumentation | Stage samples now available for on-device optimisation | percentile unit test; bench script |

## Targets vs evidence

| Directive target | Status |
|---|---|
| Visual feedback within 1–2 frames | Not measured on target. Particle state is event-driven (`taskState`/`begin` applied synchronously in renderer); awaiting Windows FPS capture |
| Local intent routing <20 ms | **Supported locally:** warm p95 ≈ 0.006 ms worst sampled command (sandbox). Cold-start/JIT on Windows still to confirm, but margin is ~3 orders of magnitude |
| Cached workflow retrieval <10 ms | SQLite `skill()` by primary key; not separately benchmarked on target |
| Local action dispatch <50 ms | Not claimed — PowerShell spawn + UIA dominate and must be measured on Windows |
| Screen capture <50 ms | Not claimed — `desktopCapturer` thumbnail path exists; target measurement pending |
| Audio interruption <150 ms | Not claimed — `clear()` stops queue, synthesis and PCM immediately in renderer; device-output latency unmeasured |
| Common local command initiation <200 ms after finalised input | Not claimed end-to-end; local segments (route/policy) are ≈0 ms |
| Cloud first response <1 s / vision <1.5 s | Provider/network dependent; streaming (`onText`) enables speaking before completion — not benchmarked here |
| Particles stable 60 FPS | Not claimed — engine has adaptive quality + power-save; needs target GPU run (RTX 2050) |

## How to produce real numbers

Run the app on the target machine, perform representative commands
(§23 scenarios 01–09), and read the `perf` snapshot (now emitted per task
and included in the UI snapshot) plus the on-screen elapsed readout.
Add stage marks for STT/TTS/provider TTFT per `PERFORMANCE_BASELINE.md`
before quoting P95/P99 for voice paths.

## Pass 2 addendum (2026-12-27)

`npm run bench` (alias `bench:windows`) supersedes `tools/bench.cjs`:

| Path | p50 | p95 | p99 | n |
|---|---|---|---|---|
| route: open calculator | 0.003ms | 0.005ms | 0.035ms | 2000 |
| route: open chrome | 0.002ms | 0.004ms | 0.016ms | 2000 |
| route: bring back the chrome window | 0.002ms | 0.003ms | 0.007ms | 2000 |
| route: system status | 0.002ms | 0.002ms | 0.006ms | 2000 |
| ack policy | 0.000ms | 0.000ms | 0.000ms | 2000 |
| workflow bindParams | 0.002ms | 0.002ms | 0.009ms | 1000 |
| workflow generalize | 0.024ms | 0.052ms | 0.096ms | 200 |
| circuit breaker available/record | 0.000ms | 0.000ms | 0.000ms | 1000 |
| trace begin+4 stages+end | 0.004ms | 0.005ms | 0.024ms | 1000 |

Environment: Linux sandbox, Node v22.22.3, 2 CPUs — logic cost only, not
Windows E2E latency. End-to-end stage timing now exists in-app: every task
carries a trace id with routed/planned/spoken/verified/complete segments
recorded as `trace:*` samples in the perf snapshot; quote those from a real
Windows voice session for wake→first-audio numbers. See
`docs/PASS2_FINAL_REPORT.md`.

## Pass-3 addendum (2026-12-27)

Router micro-benchmark re-run (`node tools/bench.cjs`, Linux sandbox,
warm JIT, logic cost only): "open chrome" p50 0.003ms / p95 0.006ms /
p99 0.042ms (n=2000); "search youtube for comedy videos" p50 0.002ms.
Traces now carry a `cold` flag for the first 3 tasks so cold vs warm can
be separated in-app; an `ocr` stage is marked in the vision path.
End-to-end targets (wake→audio, capture, launch, FPS) are still
unmeasured until a traced session on the target Victus — see
`docs/PASS3_FINAL_REPORT.md`.
