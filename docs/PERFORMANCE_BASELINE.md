# ARISE 2.0 — Performance Baseline (before optimisation claims)

Measured 2026-12-27 in the Linux sandbox (Node v22.22.3) — **not** the
Windows target. These numbers describe JIT-warm, in-process logic cost and
exist to prove the local layers are not the bottleneck; they must not be
quoted as Windows end-to-end latency. Reproduce with `node tools/bench.cjs`.

## Local logic micro-benchmark (2000 iterations each, warm)

| Operation | p50 | p95 | p99 | max |
|---|---:|---:|---:|---:|
| `route("open calculator")` | 0.003 ms | 0.006 ms | 0.034 ms | 4.625 ms |
| `route("open chrome")` | 0.003 ms | 0.003 ms | 0.030 ms | 3.032 ms |
| `route("system status")` | 0.002 ms | 0.003 ms | 0.016 ms | 0.591 ms |
| `route("what is psychology")` | 0.003 ms | 0.004 ms | 0.019 ms | 0.671 ms |
| `route("search youtube for comedy videos")` | 0.002 ms | 0.004 ms | 0.011 ms | 0.220 ms |
| `route("remind me in 5 minutes to stretch")` | 0.001 ms | 0.002 ms | 0.004 ms | 0.209 ms |
| `shouldAckOnStart(defaults)` (×20000) | <0.001 ms | <0.001 ms | <0.001 ms | 0.050 ms |

Interpretation: intent routing and the Phase 3 policy check are effectively
free relative to every real stage (IPC, PowerShell spawn, provider RTT,
audio pipelines). The directive targets (routing <20 ms, dispatch <50 ms,
capture <50 ms, audio interrupt <150 ms, 60 FPS particles, cloud TTFT
<1 s) therefore stand or fall on the Windows stages listed below.

## Stages instrumented now

`app/perf.js` records per-stage samples and P50/P95/P99; `Runtime` marks
`route` and `task-total` on every run and emits a `perf` snapshot at task
end; the main-process snapshot exposes the same data to the UI. Percentile
computation is unit-tested (`test/ack.test.js`).

## Stages still to measure on the target HP Victus (Windows 11)

Wake-word detection → mic capture → VAD finalisation → STT → transcript →
route → context load → model TTFT (streaming first token) → tool dispatch
(PowerShell/UIA) → screen capture/encode → vision inference → verification
poll → TTS synthesis → first audible sample. Until those are captured on
hardware, no target in the directive table is claimed as met.
