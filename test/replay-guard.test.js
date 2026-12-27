'use strict'
// Critical replay regressions (Windows report after cff0322): one spoken
// instruction produced repeated Alt+F4 side effects across Paint, Chrome
// and Explorer. Root cause: execution ownership was keyed by provider
// toolCallId, so every model-generated repeat (new id, later turn) looked
// like a new command and re-snapshotted whatever window was foreground.
// These suites drive the real Voice.live handler, the real Runtime with a
// recording fake desktop, and the real preload listener registry.
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Voice } = require('../app/voice')
const { Runtime } = require('../app/runtime')
const { ExecutionLedger, effectSignatureFor } = require('../app/requests')
const { defaults } = require('../app/store')

const settled = () => new Promise(r => setImmediate(r))
async function flush(n = 4) { for (let i = 0; i < n; i++) await settled() }
async function until(fn, ms = 3000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return true; await settled() }
  return fn()
}

// ---------- Gemini Live transport ----------

class FakeSocket extends EventEmitter {
  static OPEN = 1
  constructor() { super(); this.readyState = 1; this.sent = []; this.terminated = false }
  send(m) { this.sent.push(JSON.parse(m)) }
  terminate() { this.readyState = 3; this.terminated = true }
}

function liveHarness(runImpl) {
  const events = [], runs = []
  const settings = {
    modelMode: 'live', liveModel: 'synthetic', liveVoice: 'Kore', localOnly: false,
    talk: true, speechMuted: false, quiet: 0, voiceFallback: 'visual',
    mode: 'Professional', verbosity: 'balanced', name: '', microphone: '', micSensitivity: 1
  }
  const voice = new Voice(
    { get: () => 'fake-key', settings: () => settings, chat: () => {} },
    (k, v) => events.push([k, v]),
    (q, source, session, options) => { const rec = { q, source, session, options }; runs.push(rec); return runImpl(rec) })
  voice.live(settings, voice.epoch, FakeSocket)
  const ws = voice.ws
  ws.emit('open')
  ws.emit('message', JSON.stringify({ setupComplete: {} }))
  const input = text => ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text } } }))
  const tool = (...calls) => ws.emit('message', JSON.stringify({
    toolCall: { functionCalls: calls.map(([id, request]) => ({ id, name: 'operate', args: { request } })) }
  }))
  const turnComplete = () => ws.emit('message', JSON.stringify({ serverContent: { turnComplete: true } }))
  const responses = () => ws.sent.filter(m => m.toolResponse).map(m => m.toolResponse.functionResponses[0])
  const traces = stage => events.filter(([k, v]) => k === 'trace' && v.stage === stage).map(([, v]) => v)
  return { voice, ws, events, runs, settings, input, tool, turnComplete, responses, traces }
}

test('Ledger: intent identity outranks toolCallId and aliases survive reconnect ids', async () => {
  const l = new ExecutionLedger()
  assert.equal(
    l.keyFor({ intentId: 's:intent-1', toolCallId: 'c1', sessionId: 's', turnId: 's:3', text: 'Press Alt+F4!' }),
    'intent:s:intent-1:press alt+f4')
  const first = l.claim('intent:s:intent-1:press alt+f4', {}, ['tool:c1', 'utt:s:intent-1'])
  assert.equal(first.duplicate, false)
  // Same execution replayed under its old provider ids after reconnect:
  const replay = l.claim('tool:c1')
  assert.equal(replay.duplicate, true)
  assert.equal(replay.entry, first.entry)
  l.settle('tool:c1', 'Shortcut sent to mspaint.exe.')
  assert.equal(await l.get('utt:s:intent-1').promise, 'Shortcut sent to mspaint.exe.')
  assert.equal(effectSignatureFor('keys', 'alt+f4'), 'keys:alt+f4')
  assert.equal(effectSignatureFor('click', 'WhatsApp'), 'click:label:whatsapp:left:1')
  assert.equal(effectSignatureFor('close-app', 'Paint'), 'close-app:paint')
})

test('Live: one utterance + 10 duplicate calls across turns executes exactly once', async () => {
  const { voice, runs, input, tool, turnComplete, responses, traces } = liveHarness(async () => 'Shortcut sent to mspaint.exe.')
  try {
    input('close Paint')
    for (let i = 1; i <= 10; i++) {
      tool(['call-' + i, 'press alt+f4'])
      turnComplete()
    }
    await flush()
    assert.equal(runs.length, 1, 'exactly one side-effecting execution')
    assert.equal(runs[0].q, 'press alt+f4')
    assert.match(runs[0].options.intentId, /:intent-1$/)
    assert.equal(responses().length, 10, 'every provider call id is still answered')
    assert.deepEqual(responses().map(r => r.id),
      Array.from({ length: 10 }, (_, i) => 'call-' + (i + 1)))
    assert.ok(responses().every(r => r.response.alreadyExecuted === true))
    assert.equal(traces('live.toolCall.blocked').length, 9)
    assert.equal(traces('live.toolCall.claimed').length, 1)
  } finally { voice.reset() }
})

test('Live: different phrasing after success is blocked; genuine new speech executes', async () => {
  const { voice, runs, input, tool, turnComplete, responses } = liveHarness(async r => 'did:' + r.q)
  try {
    input('close Paint')
    tool(['c1', 'press alt+f4'])
    await flush()
    turnComplete()
    tool(['c2', 'close paint'])
    await flush()
    assert.equal(runs.length, 1)
    assert.match(responses().at(-1).response.result, /operate blocked/)
    input('click WhatsApp')
    tool(['c3', 'click WhatsApp'])
    await flush()
    assert.equal(runs.length, 2)
    assert.equal(runs[1].q, 'click WhatsApp')
    assert.notEqual(runs[1].options.intentId, runs[0].options.intentId)
  } finally { voice.reset() }
})

test('Live: delayed duplicate callbacks while the first execution is pending run once', async () => {
  let release
  const gate = new Promise(r => { release = r })
  const { voice, runs, input, tool, responses } = liveHarness(() => gate)
  try {
    input('open chrome')
    tool(['d1', 'open chrome'])
    tool(['d2', 'open chrome'])
    assert.equal(runs.length, 1)
    release('Chrome is open.')
    await flush()
    assert.equal(runs.length, 1)
    assert.deepEqual(responses().map(r => r.id), ['d1', 'd2'])
  } finally { voice.reset() }
})

test('Live: cancellation during execution — late result and model repeats cannot act', async () => {
  const { voice, ws, runs, input, tool, responses } = liveHarness(rec => new Promise((resolve, reject) => {
    rec.options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })
    rec._resolve = resolve
  }))
  try {
    input('close Paint')
    tool(['x1', 'press alt+f4'])
    assert.equal(runs.length, 1)
    ws.emit('message', JSON.stringify({ toolCallCancellation: { ids: ['x1'] } }))
    assert.equal(runs[0].options.signal.aborted, true)
    runs[0]._resolve('Shortcut sent to mspaint.exe.')
    await flush()
    assert.equal(responses().length, 0, 'cancelled call is never answered late')
    tool(['x2', 'press alt+f4'])
    await flush()
    assert.equal(runs.length, 1, 'model repeat after cancellation must not re-execute')
    assert.equal(ws.terminated, false, 'session survives cancellation')
  } finally { voice.reset() }
})

test('Live: assistant speech echo cannot start an intent or a tool execution', async () => {
  const { voice, runs, input, tool, responses, traces } = liveHarness(async () => 'ran it')
  try {
    voice.speaking = true
    input('press alt+f4')
    tool(['e1', 'press alt+f4'])
    await flush()
    assert.equal(runs.length, 0)
    assert.match(responses().at(-1).response.result, /operate blocked/)
    assert.equal(traces('live.input.echoSuppressed').length, 1)
    assert.equal(traces('live.toolCall.blockedEcho').length, 1)
    voice.speaking = false
    input('press alt+f4')
    tool(['e2', 'press alt+f4'])
    await flush()
    assert.equal(runs.length, 1, 'the same words as genuine user speech execute once')
  } finally { voice.reset() }
})

test('Standard voice: a final matching ARISE’s own just-spoken answer is suppressed as echo', async () => {
  const events = [], runs = []
  const s = {}
  const voice = new Voice({ settings: () => s }, (k, v) => events.push([k, v]),
    async q => { runs.push(q); return 'done' })
  try {
    voice.send('answer', { text: 'Open Chrome.' })
    voice.finish('open chrome', 'en', 0.95)
    assert.deepEqual(runs, [])
    assert.ok(events.some(([k, v]) => k === 'trace' && v.stage === 'voice.final.echoSuppressed'))
    voice.finish('open notepad', 'en', 0.95)
    assert.deepEqual(runs, ['open notepad'])
  } finally { voice.reset() }
})

// ---------- preload listener registry ----------

test('Preload: repeated events() registration keeps exactly one IPC listener', () => {
  const Module = require('node:module')
  const orig = Module._load
  const listeners = {}
  let api
  const fake = {
    contextBridge: { exposeInMainWorld: (n, a) => { api = a } },
    ipcRenderer: {
      on: (ch, fn) => { (listeners[ch] ??= []).push(fn) },
      invoke: async () => {}
    }
  }
  Module._load = function (request, ...args) {
    return request === 'electron' ? fake : orig.call(this, request, ...args)
  }
  try {
    delete require.cache[require.resolve('../app/preload')]
    require('../app/preload')
  } finally {
    Module._load = orig
    delete require.cache[require.resolve('../app/preload')]
  }
  const seen = []
  api.events((k, v) => seen.push(['first', k, v]))
  api.events((k, v) => seen.push(['second', k, v]))
  api.onFx(() => {})
  api.onFx(() => {})
  assert.equal(listeners.view.length, 1)
  assert.equal(listeners.fx.length, 1)
  listeners.view[0](null, 'update', {})
  assert.deepEqual(seen, [['second', 'update', {}]], 'latest callback only, delivered once')
})

// ---------- Runtime with a recording fake desktop ----------

function runtimeHarness() {
  const paint = { handle: 101, pid: 1101, exe: 'mspaint.exe', title: 'Paint', scope: 'paint' }
  const chrome = { handle: 102, pid: 1102, exe: 'chrome.exe', title: 'New Tab', scope: 'browser' }
  const explorer = { handle: 103, pid: 1103, exe: 'explorer.exe', title: 'Home', scope: 'explorer' }
  let current = paint
  const kv = { settings: { ...defaults, autoActions: true, learn: false, history: false, localOnly: false } }
  const store = {
    settings: () => structuredClone(kv.settings),
    public: () => structuredClone(kv.settings),
    set: (k, v) => { if (k === 'settings') kv.settings = v },
    get: (k, d) => d,
    chat: () => {}, history: () => [], task: () => {},
    skill: () => null, skills: () => [], learn: () => {}
  }
  const calls = [], traces = []
  const win = {
    target: () => current,
    userInput: () => false,
    scan: async () => [],
    resolveKnown: async () => null,
    check: () => {},
    dispatch: async (t, step) => {
      calls.push({ handle: t.handle, exe: t.exe, action: step.action, value: typeof step.value === 'string' ? step.value : step.value?.label || step.value?.op })
      return step.action === 'click' ? 'Click sent.' : 'Shortcut sent to ' + t.exe + '.'
    },
    closeApp: async name => { calls.push({ action: 'close-app', name }); return 'Closed ' + name + '.' },
    capture: async () => ({
      image: { toPNG: () => Buffer.from('png'), toJPEG: () => Buffer.from('jpg') },
      capturedAt: Date.now(), capturedFor: 1, fingerprint: 'fp'
    }),
    clipboard: { writeImage: () => {} }
  }
  const rt = new Runtime({
    store, win,
    emit: (k, v) => { if (k === 'trace') traces.push(v) },
    ask: async () => true,
    external: async () => {},
    hooks: { isSpeaking: () => false, stopSpeech: () => {}, setMicMuted: () => {} }
  })
  return {
    rt, calls, traces, kv, win,
    targets: { paint, chrome, explorer },
    setTarget: t => { current = t }
  }
}

const liveSess = () => ({ signal: new AbortController().signal, approved: false })

test('Runtime: same user intent can never migrate Alt+F4 Paint -> Chrome -> Explorer', async () => {
  const { rt, calls, traces, setTarget, targets } = runtimeHarness()
  const live = liveSess()
  const opts = toolCallId => ({
    intentId: 'sess:intent-1', intentProvenance: 'user-transcript',
    sessionId: 'sess', toolCallId, turnId: 'sess:0'
  })
  const first = await rt.run('press alt+f4', 'live', null, live, opts('c1'))
  assert.match(first, /Shortcut sent to mspaint\.exe/)
  assert.deepEqual(calls.map(c => c.exe), ['mspaint.exe'])
  setTarget(targets.chrome)
  const second = await rt.run('press alt+f4', 'live', null, live, opts('c2'))
  setTarget(targets.explorer)
  const third = await rt.run('press alt+f4', 'live', null, live, opts('c3'))
  const other = await rt.run('click WhatsApp', 'live', null, live, opts('c4'))
  assert.equal(second, first)
  assert.equal(third, first)
  assert.equal(other, first, 'a different action under the same intent returns the single outcome')
  assert.deepEqual(calls.map(c => c.exe), ['mspaint.exe'], 'no unrelated window ever received input')
  assert.ok(traces.some(t => t.stage === 'runtime.intentDuplicate'))
  // A genuine new user intent is a fresh authorisation and executes again.
  setTarget(targets.chrome)
  const again = await rt.run('press alt+f4', 'live', null, live, {
    intentId: 'sess:intent-2', intentProvenance: 'user-transcript', sessionId: 'sess', toolCallId: 'c5', turnId: 'sess:1'
  })
  assert.match(again, /Shortcut sent to chrome\.exe/)
  assert.deepEqual(calls.map(c => c.exe), ['mspaint.exe', 'chrome.exe'])
})

test('Runtime: reconnect replay under fresh ids (tool-only) cannot re-execute or migrate', async () => {
  const { rt, calls, setTarget, targets } = runtimeHarness()
  const live = liveSess()
  const first = await rt.run('press alt+f4', 'live', null, live, {
    intentId: 'sessA:intent-1', intentProvenance: 'tool-only', sessionId: 'sessA', toolCallId: 'old-1', turnId: 'sessA:0'
  })
  assert.deepEqual(calls.map(c => c.exe), ['mspaint.exe'])
  setTarget(targets.chrome)
  // Reconnect: new session, new intent id, new tool call id, same action.
  const replay = await rt.run('press alt+f4', 'live', null, live, {
    intentId: 'sessB:intent-1', intentProvenance: 'tool-only', sessionId: 'sessB', toolCallId: 'new-9', turnId: 'sessB:0'
  })
  assert.equal(replay, first)
  assert.deepEqual(calls.map(c => c.exe), ['mspaint.exe'], 'replay must not land on Chrome')
  setTarget(targets.explorer)
  const replay2 = await rt.run('click WhatsApp', 'live', null, live, {
    intentId: 'sessC:intent-1', intentProvenance: 'tool-only', sessionId: 'sessC', toolCallId: 'new-10', turnId: 'sessC:0'
  })
  assert.equal(replay2, first)
  assert.equal(calls.length, 1, 'no tool-only consequential action may follow a recent one')
})

test('Runtime: one click per user intent; target change cannot retarget the repeat', async () => {
  const { rt, calls, setTarget, targets } = runtimeHarness()
  const live = liveSess()
  const opts = toolCallId => ({
    intentId: 'sess:intent-1', intentProvenance: 'user-transcript',
    sessionId: 'sess', toolCallId, turnId: 'sess:0'
  })
  const first = await rt.run('click WhatsApp', 'live', null, live, opts('k1'))
  assert.equal(first, 'Click sent.')
  assert.equal(calls.length, 1)
  setTarget(targets.explorer)
  const again = await rt.run('click WhatsApp', 'live', null, live, opts('k2'))
  assert.equal(again, first)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].handle, targets.paint.handle)
})

test('Runtime: cancellation during a shortcut dispatch — late duplicates never re-dispatch', async () => {
  const { rt, calls, win } = runtimeHarness()
  let entered
  const enteredP = new Promise(r => { entered = r })
  win.dispatch = (t, step, signal) => new Promise((resolve, reject) => {
    calls.push({ exe: t.exe, action: step.action })
    entered()
    signal?.addEventListener?.('abort', () => reject(Error('aborted')), { once: true })
  })
  const controller = new AbortController()
  const opts = {
    intentId: 'sess:intent-7', intentProvenance: 'user-transcript',
    sessionId: 'sess', toolCallId: 'z1', turnId: 'sess:0', signal: controller.signal
  }
  const pending = rt.run('press alt+f4', 'live', null, liveSess(), opts)
  assert.ok(await until(() => calls.length === 1))
  await enteredP
  controller.abort()
  assert.match(await pending, /^Stopped\./)
  const late = await rt.run('press alt+f4', 'live', null, liveSess(), { ...opts, toolCallId: 'z2', signal: undefined })
  assert.match(late, /^Stopped\./)
  assert.equal(calls.length, 1)
})

test('Runtime plan: a failed one-shot click is never re-dispatched under an alternative', async () => {
  const { rt, calls, win, kv, targets } = runtimeHarness()
  win.dispatch = async t => { calls.push({ exe: t.exe }); throw Error('target not found') }
  const j = {
    id: 'job-plan-1',
    goal: 'click WhatsApp',
    target: targets.paint,
    controller: new AbortController(),
    source: 'live', origin: 'live',
    s: structuredClone(kv.settings),
    commands: [], steps: [], unsafe: false, dynamic: false,
    trace: { intentId: 'sess:intent-plan', intentProvenance: 'user-transcript', source: 'live', attempt: 1 }
  }
  j.signal = j.controller.signal
  await assert.rejects(() => rt.sequence(j, ['click WhatsApp'], 'live'),
    /not repeated|target not found|one-shot/)
  assert.equal(calls.length, 1, 'primary dispatch only; alternatives must not click again')
})
