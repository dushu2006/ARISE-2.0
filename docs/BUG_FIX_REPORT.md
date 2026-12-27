# ARISE 2.0 — Bug Fix Report

Format per directive: Problem · Root cause · Affected files · Correction ·
Regression test · Verification · Remaining limitations.

## BF-01 — “On it” spoken at every task start (Phase 3, highest priority)

- **Problem:** ARISE spoke “On it.” whenever a task began, often in an
  unwanted Windows male/default voice even when a Gemini/provider voice was
  selected. Also “On it!” / “Certainly.” / “I’ll check that now.” variants.
- **Root cause (three independent sources):**
  1. Renderer `begin` handler (`app/ui.js`): for standard mode it called
     `media.say('On it.', {...s, modelMode:'standard'})` on every task
     (the forced `standard` override is why a local voice spoke even under
     provider settings).
  2. Renderer Live path (`app/ui.js`): 1.3 s after a Live task began with
     no provider audio yet, it spoke “On it.” locally.
  3. Gemini Live system prompt (`app/voice.js` `liveSetup`): instructed
     “Use a short acknowledgement such as ‘Opening Notepad’”, and the
     OpenAI-compatible Realtime path reuses the same text.
- **Correction:** New shared policy module `app/ack.js`. Setting
  `taskStartAck` defaults to **false** (including legacy stored settings).
  `Runtime` only flags `begin.ack` when `shouldAckOnStart()` passes
  (explicit opt-in, talk on, not in quiet time, not Concise, not already
  speaking); renderer re-checks the same predicate before speaking in both
  standard and Live paths. Live/Realtime prompts now say: call `operate`
  immediately, do **not** speak a generic acknowledgement, speak only the
  verified result / genuine long-task progress / precise blocker. Chat
  prompts likewise forbid “On it”. Activation feedback is visual (particle
  executing state). Opt-in users keep a personality-matched phrase.
- **Regression tests:** `test/ack.test.js` — defaults off in all modes,
  legacy settings off, opt-in-only speaking, runtime `begin.ack=false`
  (and `true` when opted in), Live prompt contains the prohibition and not
  the old instruction.
- **Verification:** `node --test`: 117/117 pass. Grep audit: remaining
  “On it” strings are only inside prohibition sentences, the Settings
  label, and the gated phrase table in `ack.js`.
- **Limitations:** Spoken acknowledgement can still be re-enabled by the
  user deliberately (that is the configurable requirement). Live *provider*
  models could theoretically disobey the prompt; the pre-existing guard
  (provider PCM clears any local ack) plus prompt prohibition mitigate this.

## BF-02 — Silent switching to a different voice on failure

- **Problem:** If provider speech (`/audio/speech`) failed, `media.js`
  spoke the text with the local Windows voice anyway; a selected-but-missing
  Windows voice was silently replaced by another local voice.
- **Root cause:** Unconditional `speechSynthesis.speak(u)` in the provider
  render `catch`, and permissive “first local en voice” selection in `say()`.
- **Correction:** `voiceFallback` setting (`visual` default, `local`
  opt-in). Provider utterances record the policy at creation; on failure
  they either fall back (only if `local`) or show a visual notice and skip
  audio, advancing the queue. Provider utterances no longer pick a local
  voice unless fallback is allowed. A named Windows voice that is missing
  is skipped with a notice instead of being substituted (the unnamed
  “Default English voice” choice still uses the local default).
- **Regression tests:** `test/ack.test.js` provider-media tests (fallback
  denied by default; allowed only when opted in).
- **Verification:** Full suite green. **Limitations:** Live/Realtime
  provider-native audio has no local equivalent to fall back to, so visual
  notice is the only option there (by design).

## BF-03 — Unavailable provider (HTTP 503) repeatedly hammered; errors unclassified

- **Problem:** e.g. `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`
  returning 503 “content safety screening is temporarily unavailable” was
  retried across every key with no memory, and failures of different kinds
  (auth vs quota vs server) were indistinguishable to routing.
- **Root cause:** `ai.js` had key rotation but no failure memory or error
  taxonomy.
- **Correction:** `classifyProviderError()` (auth/rate-limit/server/client)
  attaches `status`/`kind` to thrown errors; retryable 429/5xx set a
  per-profile cooldown (Retry-After header honoured, 60 s default);
  `eligibleProfiles()` skips cooling profiles only when another eligible
  profile exists, so the *first-profile* semantics and privacy filtering
  are preserved. Local automation and unrelated capabilities are
  unaffected (they never depended on that profile).
- **Regression tests:** `test/ack.test.js` classification + cooldown-skip
  test. **Verification:** suite green. **Limitations:** single first-profile
  default remains when `allowFallback` is off and it is cooling down with
  no alternative — the pool deliberately falls back to the cooling profile
  rather than reporting “no model”.

## BF-04 — Outcome phrasings fell through to slow model path

- **Problem:** “Get Chrome running”, “bring back the Chrome window”, “open
  the browser I normally use” were not recognised locally.
- **Root cause:** Router only recognised verb+object forms.
- **Correction:** Intent aliases in `router.js` mapping to the same
  app/site/settings distinction as “open X” (Chrome resolves as the
  *application*, whose launch prefers an existing window — the desired
  outcome). Guard added so “restore window” remains a window operation.
- **Regression tests:** routing cases in `test/ack.test.js`, including
  Paint/Calculator/Settings never becoming sites.
- **Verification:** suite green. **Limitations:** Highly idiomatic phrasings
  still go to the model planner — by design (deterministic first, model second).

## BF-05 — No latency instrumentation (improvement, not a crash bug)

- **Problem:** Only total task elapsed time was displayed; no stage data to
  optimise against (Phase 5 requires measured baselines).
- **Correction:** `app/perf.js` sampler (bounded ring, P50/P95/P99);
  `Runtime` marks `route` and `task-total`, emits `perf` snapshots;
  `main.js` includes them in the UI snapshot; `tools/bench.cjs` reproduces
  local-logic numbers. Honest scoping in `PERFORMANCE_BASELINE.md`.
- **Verification:** percentile unit test; bench executed (numbers recorded
  with caveats). **Limitations:** wake/STT/network/TTS stage timing on
  Windows not yet instrumented end-to-end.

## BF-06 — Settings UI misdescribed speech behaviour (corrected)

- **Problem:** Checkbox said “Speak answers and acknowledge tasks” and the
  models panel promised unconditional Windows-speech fallback.
- **Correction:** Labels updated; new Interaction controls added
  (task-start ack off-by-default, completion announcement, long-task
  progress, voice-fallback policy, verbosity); provider-speech copy now
  describes the visual-first policy. Mode select gains **Neutral** and is
  labelled “Personality / speaking style”.
- **Verification:** renderer syntax-checked; settings persist via the
  existing fields→`save('save', …)` collection and are validated in
  `main.js` (`voiceFallback`, `verbosity`, `personality` alias, booleans).
