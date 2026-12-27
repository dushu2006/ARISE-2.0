# ARISE 2.0 — Windows Setup & Build

Target: Windows 11 x64 (developed against the HP Victus-class hardware:
i5-13420H / 16 GB / RTX 2050; other Windows PCs are supported).

## Prerequisites

- Windows 11 x64; an English (India/US/GB/AU) Windows speech pack for
  Windows-speech recognition and the wake word (Settings → Time &
  language → Speech), or a local Whisper setup (below).
- Node.js ≥ 24 (per `package.json` engines) for development/builds.
- Microphone permission for the app (Windows Settings → Privacy &
  security → Microphone). ARISE's own permission handler only allows
  audio capture, from the workspace window only.
- Optional: Ollama/LM Studio or any OpenAI-compatible provider key;
  Google AI key only for Gemini Live. **No key is required** for local
  commands, launches, timers, files or system status.
- Optional local Whisper: run `npm run dev` (starts the managed
  whisper.cpp helper) or point Settings → Speech input at your own
  loopback Whisper server URL; verify with `npm run check:whisper`.

## Install & run (development)

```powershell
npm ci            # installs electron, koffi, ws — required before tests/run
npm test          # node --test — expect all tests passing
npm start         # electron .
npm run smoke     # electron . --smoke — headless self-checks incl. rendering every tab
```

Without `npm ci`, tests fail to load `ws`/`koffi` — that is expected and
is not an app defect. The prebuilt route is `Build-Windows.cmd` in the
repo root, or:

## Release build

```powershell
npm run dist      # electron-builder --win nsis --x64 --publish never
```

Produces the NSIS installer (per-user, desktop shortcut, selectable
directory). `koffi` native modules are asar-unpacked by build config.
Existing installs keep their `%APPDATA%\ARISE2` data (encrypted SQLite +
settings); new settings keys merge with safe defaults, so upgrades do not
reset preferences, profiles, skills or history. Rollback = reinstall the
previous build; the database schema is unchanged by this pass (new keys
live inside the encrypted `settings` value).

## First-run checklist

1. Launch; complete the smoke-visible tabs sanity (chat renders).
2. Settings → Interaction: confirm **task-start acknowledgement is off**,
   choose personality, verbosity, Windows voice (or provider voice mode),
   and voice-fallback policy (recommended: “Show the problem — never
   switch voice”).
3. Test speech (button), Test recognition (never runs a command), and
   **Test wake word** — say “ARISE” (optionally followed by a command);
   the panel shows the recognizer’s actual detections and the true wake
   state. “Wake word armed” appears only while the local listener is
   running; any startup failure shows its classified reason there.
4. Offline mode is on by default: enable online access + add profiles in
   AI & models only for cloud features; add a Gemini Live key only for
   Live mode.
5. Enable screen analysis only with a vision-capable profile you trust;
   choose the display to analyse.
6. Say “open notepad” — ARISE should act **silently** (particle entity
   shows activity) and only speak a completion result if you left
   completion announcements on.

## Troubleshooting essentials

- Wake word silent → open Settings → Speech input and read the wake
  status line (it names the recognizer language and the failure reason),
  then check the speech pack, microphone privacy, and note that wake
  uses the Windows default input device even when a different command
  microphone is selected. Unmute the microphone if it was muted — wake
  pauses while muted and rearms on unmute.
- “Windows speech is unavailable” → install the English speech pack or
  configure Whisper.
- Slow clicks → run `$env:ARISE_WINDOWS_CLICK_CHECK='1'; npm run
  test:windows` to measure the local UIA click path on this machine, and
  quote the `click.*` stages from the in-app perf snapshot for real
  voice-to-click numbers. With “Allow desktop actions without asking”
  off, each click still waits for your approval by design.
- Provider 503/auth errors → read the classified message; wait out the
  cooldown or fix the key/model; local commands keep working.
- Same command keeps repeating (“type …” typed again and again) →
  that is speaker echo: the microphone re-heard ARISE’s own spoken
  result. Pass 7 suppresses repeats during/just after playback and
  surfaces them as review transcripts instead of executing. If it still
  happens, lower the speaker volume or use headphones, move the mic away
  from the speakers, and tell us — the trace stages
  `voice.final.duplicateSuppressed` / `live.input.echoSuppressed` show
  whether suppression engaged. If `open <app>` answers “is open, but I
  could not bring it to the front”, Windows denied the background focus
  request; click the app window once yourself, then retry.
- App not found → Apps tab → Rescan, or register its `.exe` under an alias.
- Elevated (admin) target windows may reject input (UAC isolation);
  run ARISE at a matching integrity level or choose another route.
