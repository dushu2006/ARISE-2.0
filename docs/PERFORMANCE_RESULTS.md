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
