# ARISE 2.0 — Automation Capabilities

Verified against code on 2026-12-27. Native Windows behaviours are
“implemented, awaiting Windows verification” unless a unit test covers the
pure logic. Nothing here claims a capability that only exists as a button.

## Application & window management

- **Discovery:** Start Menu + registered apps scanned locally
  (`catalog.ps1`), plus known-install entries (Chrome, Edge, VS Code,
  Antigravity, DaVinci Resolve, Microsoft 365 apps, …). Rescan on miss.
- **Open/launch:** manual aliases → exact catalog match → single substring
  match (ambiguous ⇒ error listing candidates) → `shell:AppsFolder` for
  packaged apps. Existing browser windows are focused instead of duplicated.
  After spawn, ARISE polls ≈2 s for a matching window and reports
  “Active window matches …” or honestly “Launch requested … I could not
  confirm its window”, marking the task unconfirmed in the latter case.
- **App vs website vs setting:** Router keeps these distinct — `open paint/
  calculator/notepad` are applications; `open youtube/google/…` are sites;
  `open settings` / `<x> settings` are `ms-settings:` pages (verified by
  polling for the Settings window); files/folders, search queries, running
  windows and aliases are separate actions. Browser alias opens the default
  browser (blocked in Offline mode).
- **Chrome:** `open chrome` = the Chrome application (existing window
  preferred). Site/search-in-Chrome actions launch the verified
  `chrome.exe` with the URL and poll for a Chrome window; no approval prompt
  for a recognised install when `quickLaunch` allows it. If Chrome is not
  installed, the request goes to the default browser and says so.
- **Window ops:** minimize, maximize, restore, resize smaller/bigger (±%),
  snap left/right, center — routed deterministically, target re-validated.
- **Close/switch:** via window ops, taskbar-equivalent activation through
  verified handles, and `stop`/cancel for ARISE tasks. (No blind
  “kill process” command by design.)

## Intent resolution (Phase 4)

Deterministic outcomes first: “open Chrome”, “launch the browser”, “get
Chrome running”, “bring back the Chrome window”, “open the browser I
normally use”, “open <site> in Chrome”, Telugu equivalents. Anything
unfamiliar goes to model planning with a ≤12-step validated plan,
`observe:true` screen batches, and re-planning from fresh observations.
Context follow-ups (“again”, “restore window”, “smaller”) resolve from the
last verified task with a target-drift guard.

## Interaction hierarchy (actual order used)

1. Native/supported operations (launch, `ms-settings:`, window placement).
2. Windows UI Automation labels/patterns and accessibility actions.
3. Verified keyboard shortcuts (per-app catalog + user bindings).
4. Clipboard-paste Unicode typing (focus-guarded, per-code-point checks).
5. Browser navigation/search URLs and DOM-era site actions via launch.
6. Vision-guided label clicking (screenshot → model label → UIA/coords).
7. Coordinate clicking — explicit/coordinate requests and last resort.

Mouse movement is avoided when a shortcut/native path exists. Focus is
re-checked before typing; drift, takeover, pointer activity or stuck keys
abort input (fail-closed, heavily tested in `input-guard.test.js`).

## Application knowledge registry

`catalog.js` groups (windows, chrome, edge, vscode, antigravity, claude
code, word, excel, powerpoint, google docs/sheets, photoshop, premiere,
davinci resolve, explorer, whatsapp, chatgpt, gemini, youtube, gmail, …)
with default chords, user-customisable bindings (applied immediately,
validated `validChord`), disable/restore, conflict visibility in the UI,
and documentation links opened out-of-browser. No shortcuts were fabricated
in this pass; defaults are the pre-existing researched set.

## Background & multitasking

- Foreground mutations serialize; the queued task re-validates that the
  original target is still foreground, else it refuses rather than typing
  into the wrong app. Observers (vision reads, watchers, research, timers)
  run while you work.
- WhatsApp/message flow: resolve contact → verify conversation → consent
  gate → type guarded → send invokes send once; result distinguishes
  “composed/invoked” from confirmed delivery and marks unconfirmed when
  verification is impossible. Duplicate-send protection: repeated identical
  Live calls share one execution.
- Honest limit: typing into another app still requires that app to be the
  foreground target at dispatch time; ARISE explains rather than stealing
  focus silently (see KNOWN_LIMITATIONS).

## Recovery chains (examples)

Launch: cached catalog → rescan → manual alias → AppsFolder → existing
window focus → verified poll → precise blocker (never a bare “I can’t”).
Browser: existing Chrome window → verified chrome.exe → default browser
(needing `localOnly` off for web actions). Provider: key rotation →
profile cooldown/fallback → classified error with provider detail.
