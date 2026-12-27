'use strict'
// Pass-3 Phase 10 acceptance scenarios.
//
// Honesty note: route-level rows assert the deterministic local router
// (simulated — no Windows desktop touched). Runtime rows use fake `win`
// adapters, the same pattern as test/contextual.test.js. Real Windows
// execution of these same phrasings is Gate 2/3 of
// checks/verify-windows.ps1, which reports BLOCKED on non-Windows hosts;
// route/runtime passes here never count as desktop verification.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { route } = require('../app/router')
const { Runtime } = require('../app/runtime')
const { defaults } = require('../app/store')

// [input, expectedAction, expectedValue?] — value omitted = action only.
const SCENARIOS = [
  // Open / launch apps (17)
  ['open paint', 'open', 'paint'],
  ['open notepad', 'open', 'notepad'],
  ['open calculator', 'open', 'calculator'],
  ['open explorer', 'open', 'explorer'],
  ['open chrome', 'open', 'chrome'],
  ['open firefox', 'open', 'firefox'],
  ['open vscode', 'open', 'vscode'],
  ['open visual studio code', 'open', 'visual studio code'],
  ['open spotify', 'open', 'spotify'],
  ['open discord', 'open', 'discord'],
  ['open telegram', 'open', 'telegram'],
  ['launch steam', 'open', 'steam'],
  ['start obsidian', 'open', 'obsidian'],
  ['get chrome running', 'open', 'chrome'],
  ['bring back the chrome window', 'open', 'chrome'],
  ['open the browser i normally use', 'open', 'browser'],
  ['open my usual browser', 'open', 'browser'],
  // Sites, search, video (12)
  ['open youtube', 'site', 'youtube'],
  ['go to youtube', 'site', 'youtube'],
  ['go to github', 'site', 'github'],
  ['open google', 'site', 'google'],
  ['search cats', 'search', { engine: 'google', query: 'cats' }],
  ['search cats on youtube', 'search', { engine: 'youtube', query: 'cats' }],
  ['search youtube for lofi beats', 'search', { engine: 'youtube', query: 'lofi beats' }],
  ['find cats videos on youtube', 'search', { engine: 'youtube', query: 'cats' }],
  ['play lofi on youtube', 'video', 'lofi'],
  ['play cats videos', 'video', 'cats'],
  ['open google in existing chrome window', 'chromeSite', 'google'],
  ['open youtube in chrome', 'chromeSite', 'youtube'],
  // Window operations (8 + 1 documented ambiguity)
  ['close this window', 'window', { op: 'close', percent: 12 }],
  ['minimize this window', 'window', { op: 'minimize', percent: 12 }],
  ['maximize the window', 'window', { op: 'maximize', percent: 12 }],
  ['make it bigger', 'window', { op: 'bigger', percent: 12 }],
  ['make it smaller', 'window', { op: 'smaller', percent: 12 }],
  ['restore window', 'window', { op: 'restore', percent: 12 }],
  ['snap left', 'window', { op: 'snap left', percent: 12 }],
  ['center this window', 'window', { op: 'center', percent: 12 }],
  // Bare "resize by N%" has no direction; left to the model, not guessed.
  ['resize window by 20 percent', 'model'],
  // Close a named app (3)
  ['close paint', 'close-app', 'paint'],
  ['quit chrome', 'close-app', 'chrome'],
  ['quit the chrome app', 'close-app', 'chrome'],
  // Input (13)
  ['take a screenshot', 'screenshot'],
  ['screenshot', 'screenshot'],
  ['press ctrl a', 'keys', 'ctrl+a'],
  ['ctrl+shift+p', 'keys', 'ctrl+shift+p'],
  ['click submit', 'click', 'submit'],
  ['double click the icon', 'click', { label: 'icon', button: 'left', count: 2 }],
  ['right click the icon', 'click', { label: 'icon', button: 'right', count: 1 }],
  ['type hello world', 'type', 'hello world'],
  ['scroll down', 'scroll', 600],
  ['show desktop', 'keys', 'meta+d'],
  ['switch window', 'keys', 'alt+tab'],
  ['alt tab', 'keys', 'alt+tab'],
  ['lock my pc', 'keys', 'meta+l'],
  // Info queries (8)
  ['system status', 'info', 'system status'],
  ['battery status', 'info', 'battery status'],
  ['list apps', 'info', 'list apps'],
  ['list skills', 'info', 'list skills'],
  ['what do you remember', 'info', 'what do you remember'],
  ['what time is it', 'info', 'what time is it'],
  ['what is the date', 'info', 'what is the date'],
  ['check shortcuts', 'info', 'check shortcuts'],
  // System theme / brightness (4)
  ['dark mode', 'system', { op: 'theme', value: 'dark' }],
  ['light mode', 'system', { op: 'theme', value: 'light' }],
  ['increase brightness', 'system', { op: 'brightness', delta: 10 }],
  ['decrease brightness', 'system', { op: 'brightness', delta: -10 }],
  // Memory / notes / files (3)
  ['remember that my dentist is tuesday', 'remember', 'my dentist is tuesday'],
  ['create a note shopping: milk and eggs', 'note', { name: 'shopping', text: 'milk and eggs' }],
  ['list files', 'list'],
  // Timers / quiet / stop / voice control (5)
  ['remind me in 5 minutes to stretch', 'timer', { ms: 300000, note: 'stretch' }],
  ['stay silent for 10 minutes', 'quiet', 600000],
  ['stop', 'stop'],
  ['cancel everything', 'cancel-all'],
  ['end voice', 'control', 'end voice'],
  ['mute', 'speech-mute'],
  ['keep quiet', 'speech-mute'],
  ['stop talking', 'stop-speaking'],
  ['unmute', 'speech-unmute'],
  ['you can speak', 'speech-unmute'],
  ['mute the microphone', 'mic-mute'],
  ['cancel the task', 'cancel-task', 'current'],
  ['save this screenshot', 'screenshot', { save: true }],
  // Messages (3)
  ['message bob saying hello', 'message', { contact: 'bob', text: 'hello' }],
  ['whatsapp bob: hello there', 'message', { contact: 'bob', text: 'hello there' }],
  ['send a message to alice saying hi', 'message', { contact: 'alice', text: 'hi' }],
  // Settings pages (4)
  ['open settings', 'settings', 'settings'],
  ['open display settings', 'settings', 'display'],
  ['open sound settings', 'settings', 'sound'],
  ['open bluetooth settings', 'settings', 'bluetooth'],
  // Screen understanding (7)
  ['read my screen', 'vision'],
  ['watch my screen', 'vision'],
  ['describe my screen', 'vision'],
  ['explain the code on my screen', 'vision'],
  ['read the error on my screen', 'vision'],
  ['what can you see on the screen', 'vision'],
  ['check what error is showing on my screen and explain how to solve it', 'vision'],
  // Monitoring / watch (6)
  ['monitor my download', 'watch', 'monitor my download'],
  ['notify me when the download finishes', 'watch', 'notify me when the download finishes'],
  ['watch this folder', 'watch', 'watch this folder'],
  ['monitor Antigravity and inform me when it finishes', 'watch', 'monitor Antigravity and inform me when it finishes'],
  ['run npm test and tell me when it finishes', 'watch-command', 'npm test'],
  ['run python train.py and notify me when it finishes', 'watch-command', 'python train.py'],
  // Contextual references (8)
  ['do that again', 'repeat'],
  ['do that again but use Edge this time', 'repeat-modified', 'edge'],
  ['bring back the document I was editing', 'refocus-last', 'document'],
  ['play the video I watched yesterday', 'replay-video'],
  ['open youtube and play the video I watched yesterday', 'replay-video'],
  ['find my latest python project and open it in vscode', 'open-project', { kind: 'python', app: 'vscode' }],
  ['open my project in vscode', 'open', 'project:vscode'],
  ['open my latest python project', 'open', 'project'],
  // Plain Q&A stays conversational, never a desktop action (5)
  ['what is 2+2', 'answer', 'what is 2+2'],
  ['why is the sky blue', 'answer', 'why is the sky blue'],
  ['explain photosynthesis', 'answer', 'explain photosynthesis'],
  ['how do i boil an egg', 'answer', 'how do i boil an egg'],
  ['who are you', 'answer', 'who are you'],
  // Negative guards: look-alikes must NOT trigger desktop/vision actions (3)
  ['what is on my screensaver?', 'answer'],
  ['how do i take a screenshot?', 'answer'],
  ['play video games', 'model']
]

test('Acceptance table holds at least 100 scenarios', () => {
  assert.ok(SCENARIOS.length >= 100, 'only ' + SCENARIOS.length + ' scenarios')
})

test('All acceptance scenarios route as expected', () => {
  const failures = []
  for (const [input, action, value] of SCENARIOS) {
    const r = route(input)
    if (r.action !== action) failures.push(input + ': got ' + r.action + ', want ' + action)
    else if (value !== undefined) {
      try { assert.deepEqual(r.value, value) } catch {
        failures.push(input + ': value ' + JSON.stringify(r.value) + ', want ' + JSON.stringify(value))
      }
    }
  }
  assert.deepEqual(failures, [])
})

function runtimeWith(winExtra = {}, settingsExtra = {}) {
  const calls = { launch: [], external: [], closeApp: [] }
  const settings = { ...defaults, autoActions: true, learn: false, history: false, localOnly: false, ...settingsExtra }
  const rt = new Runtime({
    store: {
      settings: () => settings,
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null, skills: () => [], set: () => {}, learn: () => {}
    },
    win: {
      target: () => ({ handle: 1, pid: 3, exe: 'chrome.exe', title: 'New Tab', scope: 'browser' }),
      userInput: () => false,
      scan: async () => [],
      resolveKnown: async () => null,
      launch: async (app, manual, signal, extra) => { calls.launch.push([app, extra]); return app + ' is open.' },
      ...winExtra
    },
    emit: () => {},
    ask: async () => true,
    external: async url => { calls.external.push(url) }
  })
  return { rt, calls }
}

test('Close-app reaches the desktop adapter with the app name', async () => {
  const { rt, calls } = runtimeWith({
    closeApp: async name => { calls.closeApp.push(name); return 'Closed ' + name + '.' }
  })
  const result = await rt.run('close paint')
  assert.match(result, /Closed paint/)
  assert.deepEqual(calls.closeApp, ['paint'])
})

test('Close-app without adapter support fails honestly, not silently', async () => {
  const { rt } = runtimeWith()
  const result = await rt.run('close paint')
  assert.match(result, /unavailable/i)
})

test('Open-my-project resolves to the newest project folder in the editor', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arise-acc-'))
  const proj = path.join(tmp, 'myapp')
  fs.mkdirSync(proj, { recursive: true })
  fs.writeFileSync(path.join(proj, 'main.py'), 'print(1)')
  const origHome = os.homedir
  os.homedir = () => tmp
  try {
    const { rt, calls } = runtimeWith()
    const result = await rt.run('open my project in vscode')
    assert.match(result, /vscode/i)
    assert.deepEqual(calls.launch, [['vscode', proj]])
  } finally {
    os.homedir = origHome
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('Offline mode blocks video playback instead of navigating', async () => {
  const { rt, calls } = runtimeWith({}, { localOnly: true })
  const result = await rt.run('play cats videos')
  assert.match(result, /disabled|offline/i)
  assert.deepEqual(calls.external, [])
})

test('Stop word aborts and confirms without running a task', async () => {
  const { rt } = runtimeWith()
  assert.equal(await rt.run('stop'), 'Stopped.')
  assert.equal(await rt.run('cancel everything'), 'All tasks cancelled. Speech stopped.')
})
