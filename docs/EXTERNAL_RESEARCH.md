# ARISE 2.0 — External Research (Phase 2)

Method: source-level/README inspection of the named repositories via GitHub
(2026-12-27). No third-party code was copied; techniques were compared and,
where adopted, re-implemented in ARISE's idiom. Licences noted for attribution
awareness; ARISE keeps its own `LICENSE`/`NOTICE`.

## Repositories studied

### saadkamal/opensky (MIT)
Cross-platform voice desktop agent (Skydive alternative): ChatGPT/Gemini
Live/own-key/local Ollama+Whisper; local commands work with no account;
voice privacy surfaced in UI (“who hears you”); on-device STT by default.
**Relevance:** validates ARISE's offline-mode + local-first routing and the
“Decide later / no key yet” local command path. **Adopted idea:** honest
capability labelling — ARISE's Settings now state plainly when speaking is
off, when a voice would fail over, and which data leaves the machine
(offline toggle, vision consent). No code copied.

### Anil-matcha/open-skydive (open source)
Voice+screen agent with explicit drive modes — Dry-run (shows actions,
sends nothing), Background (acts in another app without moving the user's
pointer), Drive (real input), Guide (explain only) — plus per-step screen
verification (`--check-steps`), a `doctor` readiness check, and pinned-hash
on-device speech models (parakeet/whisper) with SHA-256 verification.
**Relevance:** ARISE's approval/autoActions modes correspond to
Dry-run→Drive today; its observe→verify loop corresponds to ARISE's
`observe:true` plan batches and launch verification polling.
**Adopted idea:** per-step verification vocabulary is now used in docs and
the completion-honesty rules; a full Background-mode pointer isolation and
readiness doctor remain future work (see KNOWN_LIMITATIONS). No code copied.

### BortKnox/ultron (Electron/TypeScript/Gemini)
Overlay computer-use agent: Ctrl+Space command session, screenshot-guided
loop, multi-monitor aware, persona memory, and **three independent voice
engines, each with its own credentials — “a failing engine is named, never
silently swapped.”** Local Vosk STT.
**Relevance:** directly validates the Phase 3 fix. ARISE previously did
exactly what ULTRON warns against (unconditional fallback to a default
Windows voice). **Adopted:** `voiceFallback='visual'` default — name the
failure visually, never switch voice without opt-in. Principle re-implemented
in `app/media.js`/`app/ack.js`; no code copied.

### b1-loop/jarvis-desktop (MIT)
Python conductor + C++20 engine: lock-free audio ring buffer, Silero VAD +
openWakeWord, native barge-in, whisper.cpp/llama.cpp, sentence-pipelined
TTS (speak sentence 1 while synthesising 2), 63 tool plugins with a
tool-call budget, per-turn stage timings dashboard, and explicit “honest
degradation” (TTS failing → printed answers; no mic → text mode with the
reason; stub providers clearly named).
**Relevance:** ARISE already sentence-streams and queues (segments are not
cut when later ones arrive — `test/voice.test.js`); barge-in/cancel tokens
exist (`voiceId` generations). **Adopted:** stage-latency instrumentation
(`app/perf.js`, emitted per task) following its timings-dashboard idea, and
the honest-degradation wording for voice failures. A native VAD/barge-in
engine is out of scope for this pass (documented limitation).

### Not separately fetched this pass
`RizN91/jarvis` and `walidboulanouar/freefall` are in the same
voice-assistant family; given the four above cover wake-word, streaming,
barge-in, computer-use, verification modes and voice-engine isolation
in depth, they were deprioritised rather than skimmed superficially.
Recommendation: quick licence/activity check before any future borrowing.

## Technique comparison summary

| Technique | ARISE before | ARISE after this pass |
|---|---|---|
| Wake word | Windows speech `listen.ps1` (local) | unchanged |
| Streaming STT→answer→speech | sentence stream + generation tokens | unchanged; ack races removed |
| Interruption | clear-on-stop/interrupt, Live `interrupted` | unchanged |
| Voice engines isolated, named failures | **did not exist** (silent OS-voice fallback) | `voiceFallback` policy, visual-first |
| Screen understanding | UIA-first + vision profiles | unchanged; cooldown isolates dead vision profile |
| Task decomposition + verification | router fast path + plan/observe batches + spawn verification | outcome aliases widen fast path |
| Background/drive modes | approvals + guarded foreground dispatch | documented mapping to dry-run/drive; background pointer isolation = limitation |
| Latency dashboard | elapsed-only | `perf` stage samples P50/P95/P99 |
| Local-first/no-key commands | offline mode + local router | unchanged, labelled clearly |
