# ARISE 2.0 for Windows

A voice and text desktop assistant for Windows 11 x64. A Windows-specific derivative of [OpenSky](https://github.com/saadkamal/opensky/tree/e94a0f1e2f2aa6c7d9f093c74700654db13e12df). This is a development build. Verify the native checks below before relying on it for messages or important work.

## Run from VS Code · 2.0.4

Use Windows 11 x64, Git and [Node.js 24 x64](https://nodejs.org/). Quit ARISE from its tray menu before running another copy. Source and installed builds use the same Windows account settings under `%APPDATA%\ARISE2`. Disable launch at sign-in while testing.

```powershell
git clone https://github.com/dushu2006/ARISE-2.0.git
cd ARISE-2.0
code .
npm.cmd ci
npm.cmd run dev
```

For updates, quit ARISE and run these commands from the repository folder. Stop if Git reports a conflict.

```powershell
git pull --ff-only
npm.cmd ci
npm.cmd run dev
```

The first dev run downloads [whisper.cpp b5907](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) and [multilingual small](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-small.bin) with SHA-256 checks, roughly 500 MB total. The files stay in `%LOCALAPPDATA%\ARISE2\speech-b5907` across pulls. A local server starts automatically for standard commands on a random loopback port and closes on normal quit. Use `npm.cmd start` to skip downloads or `npm.cmd run check:whisper` to test synthetic speech on Windows. No API key is needed for Whisper.

1. In Settings select **Local transcription + chat**, **Whisper when installed**, clear any old custom Whisper URL and save. Select a microphone and use **Test recognition**. Windows speech handles the optional wake word separately. Wait for listening before speaking each standard command. Test Telugu and English separately before relying on mixed speech.
2. For online discovery, turn off Offline mode and save. Under **AI & models** choose a provider and paste a key. Custom expects the API root including any version path, for example `https://host.example/v1`. Paste credentials only after verifying the destination. The catalog fetches as you edit, merges keys and supports manual IDs. Edit a profile or use Refresh models to check again. Test checks chat completions only.
3. Save a chat profile. If using a different speech service, save another profile marked **Voice-only**. Under **Compatible voice** select a saved connection, a voice model and a voice ID. Save and choose the matching engine in Settings. Gemini Live retains its separate key and model picker.
4. **OpenAI-compatible Realtime** expects WebSocket `/realtime?model=…`, 24 kHz PCM, server turn detection and function calling. **Local transcription + provider speech** sends spoken reply text to `/audio/speech` for WAV synthesis. If provider speech fails, ARISE shows the problem and does **not** switch to a Windows voice unless you enable “Windows voice fallback” in Settings → Interaction. Both use the first saved key. NVIDIA or Custom endpoints must implement the selected protocol. Catalog membership alone does not establish support. Voice IDs are editable suggestions. A Realtime screen request requires its own consent.
5. Try “Open Settings” followed by “type wallpaper”. ARISE waits for the Settings window and checks the search field before entering a short search. It stops if the target changes. Try “increase the brightness” or “decrease brightness by 5 percent” on a laptop with a supported WMI panel. Default changes are 10 percentage points. Direct Live adjustments up to 10 points and simple Settings searches skip review. Larger steps retain review.

## Installer

Sign in to GitHub and open the [Windows builds](https://github.com/dushu2006/ARISE-2.0/actions/workflows/windows.yml). Choose a successful run for the current revision, download **ARISE-Windows-x64** under Artifacts and extract the ZIP. Check the installer with PowerShell in the extracted directory, then open the installer. The checksum confirms file integrity. Only use a build from a repository and revision you trust.

```powershell
(Get-FileHash -Algorithm SHA256 -Path .\*.exe).Hash
Get-Content .\SHA256SUMS.txt
```

For a local build install [Node.js 24 x64](https://nodejs.org/) and double-click **Build-Windows.cmd** in the extracted repository. It downloads locked dependencies, runs tests, starts a smoke session and builds an NSIS installer in `dist`. Installers built without a signing certificate are unsigned. Keep Windows protections enabled.

## First conversation

- ARISE never speaks a generic “On it” when a task starts — the particle companion shows activity instead. Completion announcements, long-task progress announcements, voice-fallback policy, verbosity and personality are configurable in Settings → Interaction (acknowledgement is off by default). See `docs/` for architecture, audit, requirements matrix and test evidence.
- Open Settings, choose the voice, accent, speaking style and size. Save at the bottom. A local English Windows speech recognizer is needed for the wake word. Say “ARISE”, wait for the listening state and speak. The microphone shortcut defaults to Ctrl + Alt + Space. Standard speech can start with the first complete sentence for direct questions and screen descriptions. Later sentences queue behind the one playing.
- Ctrl + Alt + A toggles the workspace. Click the circle to open it, drag to move or right-click for the answer and controls. Ctrl + Alt + Escape cancels active work. Quit from the tray to close completely.
- Try “open calculator”, “maximize”, “make it smaller”, “again”, “take a screenshot”, “system status”, “stay silent for 10 minutes” and “remind me in 2 minutes to check the build”.
- For a portable program use **Windows apps → Register executable**. Only register programs you trust. Keyboard actions target your last non-ARISE window. Existing shortcuts are examples of common defaults. Verify your application, active panel and custom keymap under **Skills & shortcuts**.
- Choose **AI & models** to add a model ID for an already-running local Ollama or LM Studio server. The default offline setting leaves deterministic commands available without a provider. For remote services enable online access in Settings. Profiles use the OpenAI-compatible chat completion format. Enter one key per line, then use Test. Only mark a model vision capable if it accepts JPEG input.
- Gemini Live uses its own Google API key and a compatible BidiGenerateContent model. Save the Live key in AI & models, turn off offline mode, choose Gemini Live in Settings and save. Start voice to stream the microphone until stopped or timed out. Live audio is sent to Google. Screen requests are separate and require the vision setting and an eligible chat profile. Provider availability, charges and delay depend on your account and network.
- For multilingual input use a running multilingual whisper.cpp server on loopback, e.g. `http://127.0.0.1:8080/inference`. Leave that field empty for Windows dictation. Recognition accuracy depends on installed languages and the model. Wake recognition is local and does not identify the speaker.
- Use “research Windows keyboard shortcuts” to try an isolated background browser. Search sites can block automated visitors. ARISE only summarizes readable pages and includes retrieved source links. Check important answers against their sources.
- Try “save note meeting: Call the team”, “create document ideas: First draft”, “create spreadsheet budget: Item,Price” and “list files”. Outputs default to Documents/ARISE. Select **Windows apps → Choose folder** to use another project folder. Only files directly in the chosen folder are in scope. Writes refuse existing filenames. A CSV body can contain multiple lines. Plain text, Word, PDF and single-sheet Excel output are supported.
- Add commands in Skills, one per line. Run with “run skill NAME”. Use “run skill briefing with electric vehicles” for a workflow named “briefing” with the steps below. Changing the topic never inserts a new action. Existing documents are preserved.

  ```text
  research {{input}}
  create document briefing: {{result}}
  ```

- Unknown tasks use an eligible model to propose a bounded sequence. Unsupported steps are rejected. Tool names, not executable scripts, drive desktop actions. Eligible repeated sequences can become saved suggestions or low-risk shortcuts. Changes never grant a new permission.

## Screen questions in 2.0.1

1. In **AI & models**, select a compatible chat profile and enable **Vision capable**. Google Live voice and the image model are configured separately.
2. In **Settings → Privacy and learning**, enable **Allow on-demand screen analysis by a vision profile**, choose the display and save. “What can you see on the screen?” and “Read my screen” use this permission for direct text or standard dictation.
3. Gemini Live asks before requesting an image by default. Choose **Allow once** for a single request or **Allow this session** until the voice connection ends. To skip this review in future Live conversations, enable **Allow Gemini Live screen requests without asking** and save. Turning off screen analysis also clears that preference.
4. A vision request can share a full display with the eligible vision model and any allowed fallbacks. The Live assistant receives the answer. Keep private information off the selected display. Timers, saved workflows and model-generated plans still require review for screen analysis.

The standalone “screenshot” command copies an image to the Windows clipboard. It does not send the image to an AI provider.

## Personalization and examples

- Say “fix shortcut for vscode command palette” or use **Check & suggest** after editing a mapping. Online checks require an eligible model and a readable vendor page. Review the proposed keys and source before saving. A changed local keymap may differ from published defaults. You can restore the built-in mapping.
- Repeated successful dynamic plans with the same name and steps can be reused after two consistent runs. Only a small set of low-risk actions can be approved automatically. Other eligible plans appear for review. Automatic learning skips messages, text entry and screen contents.
- Try “set brightness to 60 percent”, “dark mode”, “storage status”, “open Bluetooth settings”, “snap left” or “in five minutes make it smaller”. Brightness requires a supported panel. A scheduled window action keeps the original target and checks that the process still owns the window.
- Disable saved history for a temporary conversation. Starting a new chat or exiting discards those temporary messages. The setting preserves previous saved history. Explicit timers, saved workflows, settings and files are separate. Use “clear history” to remove chat history, memories and unapproved suggestions.

## Background work and limitations

**WhatsApp Desktop** · Try “WhatsApp Alice: I’ll join in five minutes” using a test contact only. A review is required. The adapter uses Windows UI Automation instead of injecting keys into your focused editor. It attempts a minimized launch of the recognized Microsoft Store app if necessary. Windows or the app may still activate a new window. For background use, start WhatsApp first. This requires an accessible WhatsApp Desktop window exposing an exact contact, header, empty writable input and enabled Send control in English. It can fail on minimized, localized, virtualized or redesigned clients. A send invocation is not proof of delivery. Check the conversation before retrying.

**Editor watching** · Start generating a response and select its window. Say “tell me when the response finishes” while the Stop control is visible. ARISE observes an accessible busy → ready transition plus stable text and times out after an hour. “Watch this response and review it” asks for a full accessible chat document. Include “send a correction” to permit one reviewed follow-up proposal. Some editors hide their transcript or controls. A generic UI signal is not proof that generated code is correct.

**Scope** · Windows only. No admin bypass. No promise of universal app access, instant model latency, support for all keymaps or unattended authenticated workflows. Desktop shortcuts simulate input. A sent keystroke does not prove a downstream action completed. Use the separate history, permissions and quiet controls. Keep other apps focused during read-only background work. Tasks using the actual foreground keyboard need that target active.

## Data and safety

See [SECURITY.md](SECURITY.md) for local data, approvals and network boundaries. No automatic upstream updater. A new installer is required for binary updates. Test code and development files are excluded from the installer.

## Validation

Run `npm test` for mock, routing and storage tests, `npm run smoke` for an isolated Electron startup check and `npm run dist` for packaging. On Windows exercise first launch, microphone denial, wake + cancel, overlapping speech, Bluetooth disconnect, mixed-DPI screens, application activation, read-only editor watching, duplicate recipients, interrupted sends, sleep and resumption. Never use real external messages for unattended tests.

The Windows workflow uses a separate WPF window to test UI Automation, changes from a busy to a ready state and a native resize. It builds the installer, starts the unpacked application, then tests a per-user installation on the disposable runner. A synthetic editor cannot validate the accessibility tree of a particular third-party app. A provider test verifies the selected chat endpoint separately from voice, screen or desktop actions.

## Licensing

New ARISE code is under [Apache-2.0](LICENSE). [NOTICE](NOTICE) includes OpenSky's copyright and MIT permission terms for the adapted sources. Third-party dependencies retain their own terms.

## Voice troubleshooting in 2.0.2

Open Settings → Speech input. Select a microphone and save. Use **Test recognition** and wait for “Listening now”. Speak a short phrase and pause. The test displays the transcript without running anything. Refresh microphones after first use if Windows initially hides device names. Wake detection uses the Windows default microphone. Pause after “ARISE” until listening begins.

Windows recognition uses installed English speech packs. Check the test result for the actual language used. For an alternative to managed Whisper, configure a running multilingual whisper.cpp server on loopback or select Gemini Live. The installer does not download a Whisper model. Windows and Whisper command capture use a short rolling lead-in and about 1.4 seconds of trailing quiet. Audio is processed in memory. Windows results below 60% confidence or with several segments open for review. Enable review for all standard voice commands if needed.

Live asks Gemini to call ARISE tools and report verified outcomes. For a short list of exact English commands, including “open Notepad” and “read my screen”, ARISE also checks the transcript when Gemini gives a generic capability response without calling a tool. Recovery follows Live permissions and uses local speech for the result. Free-form typing, messages and clicks are excluded from this fallback.

## App launch review in 2.0.3

“Open Chrome” through Gemini Live can launch an exact match at a recognized installation path without a popup. This also covers ordinary repeats, Edge, VS Code, Antigravity, Resolve, Word, Excel, PowerPoint, Explorer, Calculator, Notepad and Paint at recognized paths. To ask each time in Live, turn off **Settings → Privacy and learning → Open recognized apps without asking in Gemini Live**. Custom executables, partial matches, scheduled launches, saved workflows and planner-selected launches still require review in this mode. Screen access and message approval are separate.
