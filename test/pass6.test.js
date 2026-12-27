'use strict'
// Pass-6 regression suite (simulated): wake-word state machine + local
// accessibility click fast path. These tests run on any platform with fake
// recognizer processes and a mocked desktop; they never claim real Windows
// microphone/UIA behaviour. Real coverage lives in
// tools/test-windows.cjs (BLOCKED off-Windows).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { Voice } = require('../app/voice')
const {
  WakeStateMachine,
  parseWakeText,
  parseWakeLine,
  classifyWakeError,
  wakeRecoveryDelay,
  wakeStatusText
} = require('../app/wake')
const {
  AccessClickCache,
  cacheKeyFor,
  shouldInvokeViaUia,
  isUncertainInvocation,
  isAmbiguousAccessError,
  isTargetChangedError
} = require('../app/clickfast')
const { route } = require('../app/router')
const { Store, defaults } = require('../app/store')
const { Runtime } = require('../app/runtime')
const { profile } = require('../app/ai')

process.env.SystemRoot ||= path.join(os.tmpdir(), 'Windows')
const wait = ms => new Promise(r => setTimeout(r, ms))
const tick = () => new Promise(r => setImmediate(r))
const vault = { encryptString: s => Buffer.from(s), decryptString: b => b.toString() }

function fakeWakeChild() {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.killed = false
  child.kill = () => { child.killed = true }
  child.line = text => child.stdout.write(text + '\n')
  child.ready = () => {
    child.line('INFO\t' + JSON.stringify({ culture: 'en-IN', recognizer: 'Test recognizer', input: 'Windows default audio device' }))
    child.line('READY')
  }
  return child
}

function wakeHarness(settingsExtra = {}) {
  const s = { modelMode: 'standard', speechEngine: 'custom', whisper: 'http://127.0.0.1:8080/inference', wake: true, locale: 'en-IN', ...settingsExtra }
  const events = []
  const runs = []
  const children = []
  const spawns = []
  const voice = new Voice(
    { settings: () => s, get: () => 'fake' },
    (k, v) => events.push([k, v]),
    async (q, source, liveSession, options) => { runs.push({ q, source, options }); return 'done' },
    {
      spawnWake: (cmd, args, opts) => {
        const child = fakeWakeChild()
        children.push(child)
        spawns.push({ cmd, args, opts })
        return child
      }
    }
  )
  return { voice, s, events, runs, children, spawns }
}
const wakeStates = events => events.filter(([k]) => k === 'wakeState').map(([, v]) => v.state)

// --- Wake machine (pure) ---------------------------------------------------

test('wake defaults on and an explicit off choice persists', () => {
  assert.equal(defaults.wake, true)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arise-pass6-'))
  const file = path.join(dir, 'store.sqlite')
  try {
    const a = new Store(file, vault)
    assert.equal(a.settings().wake, true)
    a.set('settings', { ...a.settings(), wake: false })
    a.close()
    const b = new Store(file, vault)
    assert.equal(b.settings().wake, false)
    b.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('wake machine is armed only in the listening state', () => {
  const m = new WakeStateMachine()
  assert.equal(m.set('starting').armed, false)
  assert.equal(m.set('listening').armed, true)
  assert.equal(m.set('recovering', { reason: 'Mic unavailable.' }).armed, false)
  assert.match(wakeStatusText(m.snapshot()), /recovering/)
  assert.equal(m.set('unavailable', { lastError: 'No recognizer.' }).armed, false)
  assert.match(wakeStatusText(m.snapshot()), /unavailable — No recognizer/)
})

test('wake text parsing preserves trailing commands and protocol lines', () => {
  assert.deepEqual(parseWakeText('Arise, open Chrome'), { detected: true, trailing: 'open Chrome', text: 'Arise, open Chrome' })
  assert.equal(parseWakeText('Hey Arise, read my screen').trailing, 'read my screen')
  assert.equal(parseWakeText('ARISE').trailing, '')
  assert.equal(parseWakeText('open Chrome').detected, false)
  assert.deepEqual(parseWakeLine('AWAKE\tclick Settings'), { type: 'awake', trailing: 'click Settings' })
  assert.deepEqual(parseWakeLine('AWAKE'), { type: 'awake', trailing: '' })
  assert.equal(parseWakeLine('READY').type, 'ready')
  assert.equal(parseWakeLine('HEARD\t0.81\topen Chrome').text, 'open Chrome')
})

test('wake error classification gives actionable reasons and bounded delays', () => {
  assert.match(classifyWakeError('No English Windows speech recognizer is installed.'), /speech recognizer is installed/)
  assert.match(classifyWakeError('No audio input device'), /Microphone unavailable/)
  assert.match(classifyWakeError('', null, { code: 'ENOENT', message: 'spawn ENOENT' }), /PowerShell was not found/)
  assert.deepEqual([wakeRecoveryDelay(1), wakeRecoveryDelay(2), wakeRecoveryDelay(3), wakeRecoveryDelay(9)], [500, 1000, 2000, 4000])
})

// --- Wake lifecycle (fake recognizer process) ------------------------------

test('1-2: wake starts, is not armed before READY, then transitions to listening', async () => {
  const { voice, children, spawns } = wakeHarness()
  try {
    voice.listen('wake')
    assert.equal(children.length, 1)
    assert.equal(spawns[0].opts.env.ARISE_LISTEN, 'wake')
    assert.equal(voice.wakeSnapshot().state, 'starting')
    assert.equal(voice.wakeSnapshot().armed, false)
    assert.equal(voice.mode, 'starting')
    children[0].ready()
    await tick()
    assert.equal(voice.wakeSnapshot().state, 'listening')
    assert.equal(voice.wakeSnapshot().armed, true)
    assert.equal(voice.wakeSnapshot().locale, 'en-IN')
    assert.equal(voice.mode, 'wake')
    // A second start request must not open another recognizer.
    assert.equal(voice._startWake(false), true)
    assert.equal(children.length, 1)
  } finally { voice.reset() }
})

test('3+9: “Arise open Chrome” preserves the trailing command exactly once', async () => {
  const { voice, children, runs, events } = wakeHarness()
  try {
    voice.listen('wake')
    children[0].ready()
    await tick()
    children[0].line('AWAKE\topen Chrome')
    children[0].line('AWAKE\topen Chrome') // duplicate report must be ignored
    await tick()
    assert.deepEqual(runs.map(r => r.q), ['open Chrome'])
    assert.equal(runs[0].options.intentProvenance, 'user-transcript')
    assert.ok(wakeStates(events).includes('detected'))
    assert.equal(voice.wakeSnapshot().state, 'instruction')
    assert.equal(voice.wakeSnapshot().trailing, 'open Chrome')
    assert.equal(events.filter(([k]) => k === 'capture').length, 0)
  } finally { voice.reset() }
})

test('2: bare wake word switches to instruction listening without repeating the word', async () => {
  const { voice, children, events } = wakeHarness()
  try {
    voice.listen('wake')
    children[0].ready()
    await tick()
    children[0].line('AWAKE')
    await wait(70)
    assert.equal(events.filter(([k]) => k === 'capture').length, 1)
    assert.equal(voice.wakeSnapshot().state, 'instruction')
    assert.equal(voice.activeSession, true)
  } finally { voice.reset() }
})

test('4+6: wake pauses during playback and rearms when playback ends', async () => {
  const { voice, children } = wakeHarness()
  try {
    voice.listen('wake')
    children[0].ready()
    await tick()
    assert.equal(voice.wakeSnapshot().armed, true)
    voice.talk(true)
    assert.equal(children[0].killed, true)
    assert.equal(voice.wakeSnapshot().state, 'disabled')
    assert.match(voice.wakeSnapshot().reason, /sound is playing/)
    voice.talk(false)
    await wait(460)
    assert.equal(children.length, 2)
    children[1].ready()
    await tick()
    assert.equal(voice.wakeSnapshot().armed, true)
  } finally { voice.reset() }
})

test('5: wake recovers after a recognizer failure, with bounded retries then unavailable', async () => {
  const { voice, children, events } = wakeHarness()
  try {
    voice.listen('wake')
    children[0].stderr.write('ARISE_WAKE_ERROR: No audio input device is available.\n')
    children[0].emit('close', 1)
    assert.equal(voice.wakeSnapshot().state, 'recovering')
    assert.match(voice.wakeSnapshot().reason, /Microphone unavailable/)
    await wait(560)
    assert.equal(children.length, 2)
    children[1].ready()
    await tick()
    assert.equal(voice.wakeSnapshot().state, 'listening')
    assert.equal(voice.wakeSnapshot().failures, 0)
    // Exhaust the bounded retries: next failure past the cap is terminal.
    voice.wakeMachine.failures = 3
    voice._stopWakeProcess()
    voice._startWake(false)
    const last = children.at(-1)
    last.stderr.write('ARISE_WAKE_ERROR: No audio input device is available.\n')
    last.emit('close', 1)
    assert.equal(voice.wakeSnapshot().state, 'unavailable')
    assert.match(voice.wakeSnapshot().lastError, /Microphone unavailable/)
    assert.ok(events.some(([k, v]) => k === 'error' && /Microphone unavailable/.test(String(v))))
    const count = children.length
    await wait(600)
    assert.equal(children.length, count)
  } finally { voice.reset() }
})

test('6-8: speaker mute does not stop wake; microphone mute pauses it until unmuted', async () => {
  const { voice, children, s } = wakeHarness()
  try {
    voice.listen('wake')
    children[0].ready()
    await tick()
    s.speechMuted = true // speaker mute must not touch wake
    assert.equal(voice.wakeSnapshot().armed, true)
    assert.equal(children[0].killed, false)
    voice.setMicMuted(true)
    assert.equal(children[0].killed, true)
    assert.equal(voice.wakeSnapshot().state, 'disabled')
    assert.match(voice.wakeSnapshot().reason, /microphone muted/)
    assert.equal(voice.wakeSnapshot().armed, false)
    voice.setMicMuted(false)
    await wait(320)
    assert.equal(children.length, 2)
    children[1].ready()
    await tick()
    assert.equal(voice.wakeSnapshot().armed, true)
  } finally { voice.reset() }
})

test('wake test mode reports detections and trailing text without running anything', async () => {
  const { voice, children, runs, events } = wakeHarness()
  try {
    voice.testWake()
    assert.equal(children.length, 1)
    assert.equal(voice.wakeSnapshot().test, true)
    children[0].ready()
    await tick()
    children[0].line('HEARD\t0.83\tArise open Chrome')
    children[0].line('AWAKE\topen Chrome')
    await tick()
    const heard = events.filter(([k]) => k === 'wakeTest').map(([, v]) => v)
    assert.equal(heard[0].detected, false)
    assert.equal(heard.at(-1).detected, true)
    assert.equal(heard.at(-1).trailing, 'open Chrome')
    assert.deepEqual(runs, [])
    assert.equal(events.filter(([k]) => k === 'capture').length, 0)
  } finally { voice.reset() }
})

// --- Router: ordinal / pointer / labelled clicks ---------------------------

test('router: ordinal, pointer-context and descriptor clicks', () => {
  assert.deepEqual(route('click the first result'), { action: 'click', value: { ordinal: 1, noun: 'result' } })
  assert.deepEqual(route('click second button'), { action: 'click', value: { ordinal: 2, noun: 'button' } })
  assert.deepEqual(route('right click the first link'), { action: 'click', value: { ordinal: 1, noun: 'link', button: 'right' } })
  assert.deepEqual(route('click this button'), { action: 'click', value: { cursor: true, button: 'left', count: 1 } })
  assert.deepEqual(route('click the Settings button'), { action: 'click', value: 'settings' })
  assert.deepEqual(route('Arise, click Settings'), { action: 'click', value: 'settings' })
})

// --- Click fast-path helpers ------------------------------------------------

test('clickfast: cache expiry, invoke eligibility and safety predicates', () => {
  const cache = new AccessClickCache(100)
  const key = cacheKeyFor({ handle: 7, pid: 9 }, 'Settings')
  cache.set(key, { point: { x: 1, y: 2 } }, 1000)
  assert.deepEqual(cache.get(key, 1050), { point: { x: 1, y: 2 } })
  assert.equal(cache.get(key, 1201), null)
  cache.set(key, { point: { x: 3, y: 4 } }, 2000)
  cache.invalidate(key)
  assert.equal(cache.get(key, 2001), null)

  assert.equal(shouldInvokeViaUia('Settings'), true)
  assert.equal(shouldInvokeViaUia({ label: 'Settings' }), true)
  assert.equal(shouldInvokeViaUia({ label: 'Settings', button: 'right' }), false)
  assert.equal(shouldInvokeViaUia({ label: 'Settings', count: 2 }), false)

  const uncertain = Error('UIA invocation outcome is uncertain'); uncertain.uiaUncertain = true
  assert.equal(isUncertainInvocation(uncertain), true)
  assert.equal(isUncertainInvocation(Error('No visible control')), false)
  assert.equal(isAmbiguousAccessError(Error('Multiple visible controls match that label. Be more specific.')), true)
  assert.equal(isTargetChangedError(Error('Target window changed.')), true)
  assert.equal(isTargetChangedError(Error('No visible control with that label.')), false)
})

// --- Runtime: local fast path, once-only, target safety --------------------

function clickRuntime(t, dispatch, extraWin = {}, settingsExtra = {}) {
  const store = new Store(':memory:', vault)
  t.after(() => store.close())
  const target = { handle: 42, pid: 4242, exe: 'Settings.exe', title: 'Settings', scope: 'general' }
  let chatCalls = 0
  const win = {
    target: () => target,
    dispatch,
    capture: async () => { throw Error('capture must not be used on the local path') },
    ocrCapture: async () => { throw Error('OCR must not be used on the local path') },
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 800 }),
    toScreenPoint: p => p,
    ...extraWin
  }
  const rt = new Runtime({
    store,
    win,
    emit: () => {},
    ask: async () => true,
    external: async () => {}
  })
  rt.chat = async () => { chatCalls++; throw Error('cloud chat must not be called') }
  store.set('settings', {
    ...store.settings(), vision: true, autoActions: true, localOnly: false,
    profiles: [profile({ provider: 'Ollama', model: 'vision-test', vision: true })],
    ...settingsExtra
  })
  return { rt, store, target, win, chatCalls: () => chatCalls }
}

test('10: a locally resolved click runs with no capture, OCR or cloud call and records timings', async t => {
  let dispatched = null
  const { rt, chatCalls } = clickRuntime(t, async (_target, step) => {
    dispatched = step
    step._clickTimings = { 'click.uia-resolve': 37, 'click.local-total': 41 }
    return 'Click sent.'
  })
  assert.equal(await rt.run('click Settings'), 'Click sent.')
  assert.equal(dispatched.action, 'click')
  assert.equal(typeof dispatched.fallbackLocate, 'function') // available only if UIA misses
  assert.equal(chatCalls(), 0)
  assert.equal(rt.perf.stats('click.local-total').n, 1)
  assert.equal(rt.perf.stats('intent.dispatch').n >= 1, true)
})

test('11+13+15: one user click executes once; a slow cloud fallback cannot replay it; a genuine second command works', async t => {
  let clicks = 0
  let releaseCloud
  const cloudGate = new Promise(r => { releaseCloud = r })
  const { rt } = clickRuntime(t, async (_target, step) => {
    await step.fallbackLocate(Error('No visible control with that label.'))
    clicks++
    return 'Click sent.'
  }, {
    capture: async () => ({
      bounds: { x: 100, y: 50, width: 400, height: 300 },
      image: { toJPEG: () => Buffer.from('img') }
    })
  })
  rt.chat = async () => {
    await cloudGate
    return '{"found":true,"x":500,"y":500}'
  }
  const options = { intentId: 'pass6-click-intent-1', intentProvenance: 'user-transcript', sessionId: 'pass6', toolCallId: 'call-1' }
  const first = rt.run('click Settings', 'live', null, { signal: new AbortController().signal, approved: false }, options)
  await tick()
  const replay = rt.run('click Settings', 'live', null, { signal: new AbortController().signal, approved: false },
    { ...options, toolCallId: 'call-2', turnId: 'pass6:9' })
  releaseCloud()
  assert.deepEqual(await Promise.all([first, replay]), ['Click sent.', 'Click sent.'])
  assert.equal(clicks, 1)
  const second = await rt.run('click Settings', 'live', null, { signal: new AbortController().signal, approved: false },
    { intentId: 'pass6-click-intent-2', intentProvenance: 'user-transcript', sessionId: 'pass6', toolCallId: 'call-3' })
  assert.equal(second, 'Click sent.')
  assert.equal(clicks, 2)
})

test('12+14: a foreground/target change before dispatch prevents the click entirely', async t => {
  let dispatchCalls = 0
  const first = { handle: 42, pid: 4242, exe: 'Settings.exe', title: 'Settings', scope: 'general' }
  const other = { handle: 99, pid: 9999, exe: 'Chrome.exe', title: 'Other window', scope: 'browser' }
  let calls = 0
  const { rt } = clickRuntime(t, async () => { dispatchCalls++; return 'Click sent.' }, {
    target: () => (++calls === 1 ? first : other)
  })
  const result = await rt.run('click Settings')
  assert.match(result, /target changed before the action could run/i)
  assert.equal(dispatchCalls, 0)
})

test('ambiguous UIA results are reported, not guessed via cloud fallback invocation', async t => {
  let chatCalls = 0
  const { rt } = clickRuntime(t, async () => {
    throw Error('Multiple visible controls match that label. Be more specific.')
  })
  rt.chat = async () => { chatCalls++; return '{"found":true,"x":1,"y":1}' }
  const result = await rt.run('click Save')
  assert.match(result, /Multiple visible controls/)
  assert.equal(chatCalls, 0)
})
