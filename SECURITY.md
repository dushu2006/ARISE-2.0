# Security and privacy

Run as a standard Windows user. Do not share API keys, conversation databases or screenshots in issues. Report suspected security problems privately to the repository owner.

- Profiles and conversation text are encrypted using Electron safeStorage on the Windows account. This is not a boundary against other software running as you. SQLite metadata including times, states and workflow names may remain readable. Keep personal data out of workflow names.
- Offline mode prevents ARISE from requesting online model endpoints and using its own web commands. Applications opened by Windows and local services have independent network access. Offline mode is not a firewall.
- Screen analysis shares a full screenshot with an eligible vision profile on request. Optional fallback can send a request to more than one configured provider. Enable only providers you trust. Disable vision for confidential work. Gemini Live requests require separate approval by default. The optional Live screen setting lets the connected model request a full display without fresh confirmation. Even when a local model analyzes an image, the resulting answer goes back to Gemini Live.
- Wake recognition listens on the default local microphone. Gemini Live transmits microphone audio when connected. Quiet mode suppresses speech and notifications, without disabling listening or stopping timers.
- Keyboard actions, clicks, messages and computer-generated steps may require review. Review target, contact and content. The app never requires entering your Windows password or disabling UAC. Do not treat speaker identity as authentication.
- A local task cancellation cannot recall a submitted external operation. Verify uncertain sends before retrying. If the input destination changes, stop and select the intended window again.
- To delete local state, quit from the tray, then remove the ARISE2 folder under the Windows account's roaming AppData folder. Files created in Documents/ARISE or your selected workspace remain separate. Back up important files first.
