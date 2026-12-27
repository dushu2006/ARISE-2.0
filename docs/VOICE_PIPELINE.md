# ARISE 2.0 — Voice Pipeline

## Modes

| `modelMode` | Input | Output voice | Notes |
|---|---|---|---|
| `standard` | Windows speech or local Whisper (`speechEngine`) | Selected Windows voice / default English voice | Default. No task-start speech (Phase 3) |
| `speech` | as above | Provider `/audio/speech` (Realtime profile's model+voice) | Fallback only if `voiceFallback='local'` |
| `live` | Gemini Live bidirectional audio | Selected Gemini Live voice (`liveVoice`) | System prompt forbids generic acknowledgements |
| `realtime` | OpenAI-compatible Realtime WebSocket | Realtime session voice | Reuses the same Live system instruction |

Wake word: local Windows speech (`listen.ps1`) detects “ARISE”, then a
command session opens. Continuous command sessions re-arm after speech ends
or after silence timeouts, without speaking anything in between.

## Task-start acknowledgement (Phase 3)

- Default **off** everywhere (`taskStartAck=false`), including legacy
  settings. Activation is shown by the particle entity (`begin` → executing
  state) and orb.
- Standard mode: renderer previously spoke personality phrases on `begin`;
  now gated by `window.AriseAck.shouldAckOnStart()` and runtime `ack` flag.
- Live mode: the 1.3 s delayed local “On it.” is gated by the same predicate
  (and cancelled if provider audio starts — `lastAudio` guard retained).
- Gemini Live system prompt: “call operate immediately. Do not speak a
  generic acknowledgement such as ‘On it’…” Realtime uses identical text.
- Opt-in (`taskStartAck=true`): one short phrase in the *standard/local*
  voice for standard mode; in Live it still uses local speech only if the
  provider has produced no audio — the acknowledged race the
  `acknowledging` flag clears when provider PCM arrives.

## Voice consistency rules

1. One voice family per response: provider utterances never carry a local
   voice unless `voiceFallback='local'`; local utterances never call the
   provider. Live PCM and local TTS are mutually cleared on interrupt.
2. Provider TTS failure: visual notice by default; Windows fallback only
   when opted in (`app/media.js` render catch). The text answer always
   remains visible.
3. Selected Windows voice missing: skip + notice, never substitute a
   different voice. No selection ⇒ local default English voice.
4. `talk=false`, quiet-until, or mute commands (`be quiet`, `stop
   speaking`) silence every path, including completion/progress speech.

## Playback queue, interruption, barge-in

`voiceMedia` (`app/media.js`) queues whole sentences
(`sentenceStream`: ≥16-char sentence ends, final flush recovers batched
tokens, 3500-char cap). Segments play strictly in order; a later segment
never cuts an earlier one — only `clear()` (stop/Escape/interrupt/new
generation via `voiceId` token) invalidates queued audio. Provider PCM
(Live/Realtime) tracks scheduled sources and stops with the same clear.
Mic capture is muted while talking plus a 280 ms tail, with echo
cancellation/noise suppression/AGC requested, and silence/limit decisions
from `speechGate` (sustained-energy VAD with lead-in).

## Languages

Recognition: Windows speech in the configured locale, or local Whisper
(auto language) for English/Telugu/mixed. Router includes Telugu and
Tenglish phrases (e.g. “కాలిక్యులేటర్ తెరువు”, “youtube lo … search chey”).
Providers receive Telugu/English input; Live is instructed to speak English
only (clarity), while chat answers follow the configured locale/personality.

## Settings (Settings → Interaction)

Speak answers (`talk`), task-start acknowledgement (off), completion
announcements, long-task progress announcements, voice-fallback policy,
Windows voice, speaking rate (`rate` 0.6–1.7, local/provider speech),
verbosity, personality/mode, speech language, command-recognition engine,
microphone, review-before-running. “Test speech” speaks a sample on demand
only — it never runs at task start.
