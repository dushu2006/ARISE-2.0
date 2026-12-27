# ARISE 2.0 — User Guide

ARISE is a Windows desktop assistant you talk or type to. Say what outcome
you want — you do not need memorised phrasing.

## Talking to ARISE

- Press **Ctrl+Alt+Space**, click Speak, or enable the wake word
  (“ARISE”, Settings → Listen locally…). With voice commands on, ARISE
  keeps listening between requests until you end voice or say
  “end voice”. **Ctrl+Alt+Escape** or the Stop button stops everything.
- You can also just type in the chat box.

## What happens when you give a task (important)

ARISE **does not speak “On it” or any generic acknowledgement** when a
task starts. The particle companion shows it is working; ARISE speaks only
the answer/result (and errors). Example:

> “ARISE, open Chrome.” → Chrome opens; you may hear a short completion
> line (“Active window matches Google Chrome”) unless you turn completion
> announcements off. Nothing else is said first.

If you ever want the old behaviour back, enable
**Settings → “Speak a short acknowledgement when a task starts”** — it is
off by default.

## Things you can say

- Apps & windows: “open Notepad”, “get Chrome running”, “bring back the
  Chrome window”, “open the browser I normally use”, “open Paint”,
  “open Settings”, “maximize”, “make it smaller”, “restore window”.
- Web: “open YouTube”, “search YouTube for comedy videos”,
  “play <title> on YouTube”, “research the best laptops under ₹60,000”.
- Screen: “what can you see on my screen?”, “read this error”,
  “take a screenshot” (screen analysis must be enabled first).
- Files in your ARISE folder: “list files”, “create document report:
  …”, “read file notes.txt”.
- System: “system status”, “increase brightness”, “dark mode”.
- Planning/memory: “remind me in 20 minutes to stretch”,
  “stay silent for ten minutes”, “remember that …”, “again”,
  “run skill <name>”, “monitor this download”, “watch …”.
- Telugu/Tenglish supported for common commands and Whisper input.

Unfamiliar or multi-step requests are planned step-by-step with fresh
screen checks where needed; ARISE verifies outcomes (e.g. that the window
actually appeared) and tells you plainly when something is unconfirmed
instead of claiming success.

## Voice & speech settings (Settings → Interaction)

- **Speak answers** — master switch for spoken replies.
- **Task-start acknowledgement** — off by default (see above).
- **Announce completed actions** — completion lines for actions like
  opening apps; answers/questions are unaffected.
- **Announce progress on long tasks** — one spoken update if a task is
  still running after a while.
- **If the selected voice fails** — “Show the problem — never switch
  voice” (recommended) or “Allow Windows voice fallback”. ARISE will
  never silently speak in a different voice.
- **Personality / speaking style**, **Response verbosity**, Windows
  voice, speaking speed, volume, speech language, recognition engine
  (Windows speech or local Whisper), microphone, and
  review-before-running for uncertain transcripts.

## Voice modes

Standard (local transcription + chat answers), provider speech
(local listening, provider voice speaks), Gemini Live (select your Live
voice; conversation is fully provider-voiced), and OpenAI-compatible
Realtime. Switching mode never leaves a stray local voice speaking
ARIES phrases — failures are shown on screen.

## Privacy & control

Offline mode (default) keeps AI on your machine/local network only.
Screen analysis and cloud vision are opt-in per profile. History can be
turned off (in-memory only). Memories and learned skills are listed in
their tabs and can be deleted; “clear history” wipes chat, tasks and
memories. Destructive or consequential actions ask for confirmation
unless you grant session/always allowances.

## Companion & particles

The floating particle entity mirrors real state — listening, thinking,
executing, speaking, waiting for your confirmation, completed, error,
muted, sleeping — and reacts to your voice and ARISE's audio. Click to
expand answers/progress; right-click toggles expansion. Quality, colors,
motion and power-save are in Settings → Particle entity, with a live
preview.
