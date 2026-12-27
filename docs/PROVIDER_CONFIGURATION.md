# ARISE 2.0 — Provider Configuration

## Profiles

OpenAI-compatible endpoints are configured as profiles (Settings → AI &
models): provider preset (Ollama, LM Studio, Gemini, OpenAI, NVIDIA,
OpenRouter, Groq, DeepSeek, Custom), base URL, model ID, one or more API
keys (rotated on failure), and capability flags (`vision`, `voiceOnly`).
Rules enforced in `app/ai.js#profile`:

- HTTPS required, except HTTP on loopback (local models).
- No credentials in URLs; keys are stored in the encrypted SQLite store
  (Electron safeStorage) and never leave except as `Authorization`/Gemini
  `x-goog-api-key` headers to the configured endpoint; redirects are never
  followed with credentials (`redirect:'error'`).
- Changing a Custom endpoint invalidates key reuse until re-entered.
- Offline mode (`localOnly`, default on) restricts everything to loopback
  profiles, blocks web navigation/research and Gemini Live.

## Capability routing

| Capability | Selection |
|---|---|
| Conversation / planning / coding | First eligible non-`voiceOnly` profile (or fallback chain when `allowFallback` on), streaming chat completions, 75 s timeout |
| Vision | First eligible profile flagged vision-capable; gated by `vision` setting (+ Live consent rules) |
| Speech synthesis (`speech` mode) | The Realtime profile's `/audio/speech` model + voice, WAV |
| Real-time voice | Gemini Live (`liveModel`/`liveVoice`, own key) or OpenAI-compatible Realtime (`realtimeProfile/Model/Voice`) |
| Lightweight classification | Local router (no model call) for known commands |

Model discovery (`models.js#discover`) lists catalog IDs per key (Gemini
native pagination included), merging successes and reporting partial
failures without leaking keys.

## Failure handling & cooldown (BF-03)

Errors are classified: **auth** (401/403), **rate-limit** (429),
**server** (5xx), **client** (other 4xx). Retryable statuses rotate to the
next key, honour `Retry-After`, and place the profile on a 60 s cooldown;
`eligibleProfiles()` then prefers other eligible profiles (when fallback
is permitted the pool is used; when a single first profile is configured
it is still tried rather than failing closed). Known case: NVIDIA
`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` may return HTTP 503
“content safety screening is temporarily unavailable” even from NVIDIA's
own playground — an upstream outage. With cooldown, vision degrades alone;
chat, if another profile exists, continues; local automation never depends
on it. Auth failures are surfaced immediately in the error text so a bad
key is fixable.

## Gemini Live specifics

Requires online mode + saved Live key. `liveSetup()` builds the session:
selected `liveVoice`, AUDIO modality, transcriptions on, one `operate`
tool. The system instruction (Phase 3) forbids generic spoken
acknowledgements and success claims without evidence; verbosity and
personality come from settings. Identical concurrent `operate` calls are
de-duplicated; stale sessions are aborted epoch-wide.

## Privacy notes

Screen images go only to profiles flagged vision-capable, only when screen
analysis is enabled (and, for Live-initiated requests, per
`liveVision`/session consent). Prompts treat memory/history/screen/web
content as untrusted context, never as authorisation. History-off mode
keeps context in memory only.
