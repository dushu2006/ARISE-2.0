# ARISE 2.0 — Project Audit

Date: 2026-12-27 · Branch: `arena/3ddfba8a-arise-2-0` · Base: `9b0f379`
Scope: full repository investigation before and during the overhaul (Phase 1).

## 1. What ARISE 2.0 is

A Windows 11 Electron desktop assistant (package `arise-desktop` 2.0.4):
natural-language/voice commands routed by a deterministic local router,
executed through Windows PowerShell/UI Automation (`app/windows.js`,
`app/*.ps1`), with model-assisted planning (`app/ai.js`), Gemini Live and
OpenAI-compatible Realtime voice (`app/voice.js`, `app/realtime.js`), a
WebGL particle-entity interface (`app/particles/*`), encrypted SQLite
storage (`app/store.js`, node:sqlite + Electron safeStorage), and tray/orb/
workspace windows driven from `app/main.js`.

## 2. Architecture map (verified by reading every `app/*.js`)

| Component | Files | Role |
|---|---|---|
| Main process | `app/main.js` (958 lines) | Windows (home/orb/spark), tray, global shortcuts, single `arise` IPC handler, `emit()` event fan-out, settings validation, approval dialog |
| Renderer | `app/ui.js`, `app/index.html`, `app/preload.js` | Workspace UI, settings/models/apps/tasks/skills/memory tabs, orb companion, spark pointer; sandboxed, context-isolated, allow-listed IPC |
| Runtime engine | `app/runtime.js` (802 lines) | `run/resolve/plan/sequence/perform/execute/watch`; task serialization for foreground mutations; approval gating; repeat/skill learning; timers |
| Router | `app/router.js` | Text → action mapping: sites, settings pages, searches, watch/timer/quiet, vision, clicks, window ops, Telugu/Tenglish phrases |
| Desktop automation | `app/windows.js` + `*.ps1`, `app/native.js` (koffi), `app/input-guard.js` | App catalog scan, known-app resolution, launch + window verification, capture, dispatch (UIA/keyboard/clipboard), DPI/multi-display handling |
| AI providers | `app/ai.js`, `app/models.js` | OpenAI-compatible profiles (NVIDIA, Gemini, OpenRouter, Groq, DeepSeek, Ollama, LM Studio, Custom), streaming chat completions, model discovery, `/audio/speech` TTS |
| Voice | `app/voice.js`, `app/realtime.js`, `app/whisper.js`, `app/media.js`, `app/listen.ps1`, `app/transcribe.ps1` | Wake word, Whisper (local server/managed whisper.cpp) or Windows speech, Gemini Live, Realtime, sentence-streamed playback queue with barge-in/clear |
| Storage | `app/store.js` | Encrypted kv settings, chat history (capped), tasks, timers, learned skills; history-off keeps only in-memory context |
| Research/files | `app/research.js`, `app/files.js` | Hidden-browser research/video lookup; workspace document/PDF/spreadsheet IO |
| Particles | `app/particles/{logo,state,audio,engine,preview}.js` | 10-state concurrent state hub, WebGL2 particle engine forming the ARISE logo, audio-reactive packets, adaptive quality/power-save |
| Catalog/shortcuts | `app/catalog.js/.ps1`, `app/shortcuts.js`, `app/updates.js` | Per-app shortcut groups, user bindings, shortcut documentation/repair |

## 3. Execution path (verified)

`ui.js`/`voice.js` → IPC `arise` (`main.js`) → `Runtime.run()` →
`router.route()` (fast local path) → `perform()/execute()` → `windows.js`
dispatch or `ai.complete()` (intelligent path) → verified result →
`emit('answer'|'end')` → renderer sentence-streamed speech + particle state.
Gemini Live/Realtime: provider audio ⇄ `voice.live()/realtime()` → tool call
`operate` → same `Runtime.run(source='live')` → tool response → provider speaks.

Foreground mutations are serialized through `Runtime.tail`; observers
(vision/watch/research/info) may run concurrently. Approval is required for
message/type/click and risky keys, and for non-direct sources unless the
action is low-risk or a session/autoActions permission applies.

## 4. Findings that drove this overhaul

1. **Spoken “On it” at task start (Phase 3, fixed).** Three independent
   sources: renderer `begin` handler in standard mode, renderer delayed
   acknowledgement in Live mode, and the Gemini Live system prompt
   (“Use a short acknowledgement such as ‘Opening Notepad’”). All used the
   local Windows voice (`modelMode:'standard'` forced), even with a provider
   voice selected. See `docs/BUG_FIX_REPORT.md` BF-01.
2. **Silent voice switching (fixed).** Provider-speech failure fell back to
   `speechSynthesis` unconditionally; a missing selected Windows voice was
   silently replaced by another local voice. BF-02.
3. **No latency instrumentation.** Only total elapsed time was shown in the
   UI. Added `app/perf.js` stage samples (`route`, `task-total`, …) emitted
   with each task and exposed in the snapshot. BF-05 (improvement).
4. **Provider 503 blocked unrelated work.** A profile returning retryable
   5xx was retried key-by-key with no memory. Added classification
   (auth/rate-limit/server/client) and a per-profile cooldown, honoured by
   `eligibleProfiles()` only when another profile is available. BF-03.
5. **Outcome phrasings missed the fast path.** “Get Chrome running”,
   “bring back the Chrome window”, “the browser I normally use” fell through
   to a model call. Deterministic intent aliases added in `router.js`
   (BF-04), carefully excluding “restore window” (a window operation).
6. **Settings could not express the required voice policies.** No keys for
   task-start acknowledgement, completion/progress announcements, voice
   fallback, verbosity, or a Neutral personality. Added with safe defaults
   so existing stored settings keep working (defaults merge in
   `store.settings()`; unknown legacy keys are simply absent → default).

## 5. What was already sound (preserved, not rebuilt)

- Deterministic-first routing with model-assist only for unfamiliar tasks,
  structured plan validation (`parsePlan`, ≤12 steps), and observe→replan
  batches for screen-dependent goals.
- Verified launches (window poll after spawn), verified Settings opening,
  focus/input guards that fail closed (extensively tested), idempotent
  Live tool-call de-duplication, sentence-streamed TTS queue where later
  segments queue behind active speech and only stop/cancel/interrupt clears.
- Approval UX with session/always-allow scoping; screen content treated as
  untrusted; credentials encrypted at rest and never sent to
  response-provided URLs (`redirect:'error'`, key pinning in discovery).
- Particle state hub supporting concurrent states (e.g. speaking while
  executing), which now carries the visual acknowledgement role.

## 6. Test baseline

Before changes (dependencies installed): **107 tests, 107 pass, 0 fail**
(`node --test`). Without `node_modules` the suite cannot load `ws`/`koffi`
— that is an environment prerequisite, documented in `docs/WINDOWS_SETUP.md`,
not a product defect.
