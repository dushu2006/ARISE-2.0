'use strict'
// Gemini Live regression scenarios for the Windows-reported failures:
// duplicate tool execution, and screen-reading killing the Live session.
// Drives the real Voice.live handler through a fake WebSocket; the `run`
// callback stands in for Runtime (covered separately in requests.test.js).
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Voice, missedCommand } = require('../app/voice')

class FakeSocket extends EventEmitter {
  static OPEN = 1
  constructor() {
    super()
    this.readyState = 1
    this.sent = []
    this.terminated = false
  }
  send(message) { this.sent.push(JSON.parse(message)) }
  terminate() { this.readyState = 3; this.terminated = true }
}

function liveHarness(runImpl) {
  const events = []
  const runs = []
  const settings = {
    modelMode: 'live', liveModel: 'synthetic', liveVoice: 'Kore', localOnly: false,
    talk: true, speechMuted: false, quiet: 0, voiceFallback: 'visual',
    mode: 'Professional', verbosity: 'balanced', name: '', microphone: '', micSensitivity: 1
  }
  const voice = new Voice(
    { get: () => 'fake-key', settings: () => settings, chat: () => {} },
    (k, v) => events.push([k, v]),
    (q, source, session, options) => {
      const rec = { q, source, session, options }
      runs.push(rec)
      return runImpl(rec)
    })
  voice.live(settings, voice.epoch, FakeSocket)
  const ws = voice.ws
  ws.emit('open')
  ws.emit('message', JSON.stringify({ setupComplete: {} }))
  const tool = (...calls) => ws.emit('message', JSON.stringify({
    toolCall: { functionCalls: calls.map(([id, request]) => ({ id, name: 'operate', args: { request } })) }
  }))
  const toolResponses = () => ws.sent.filter(m => m.toolResponse)
    .map(m => m.toolResponse.functionResponses[0])
  return { voice, ws, events, runs, settings, tool, toolResponses }
}

const settled = () => new Promise(r => setImmediate(r))
const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }

test('Interim/late transcript fragments alone execute nothing', async () => {
  const { voice, ws, runs } = liveHarness(async r => 'ok:' + r.q)
  try {
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'open chr' } } }))
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'ome' } } }))
    await settled()
    assert.equal(runs.length, 0)
  } finally { voice.reset() }
})

test('Duplicate Live tool calls execute once and answer every call id', async () => {
  const gate = deferred()
  const { voice, runs, tool, toolResponses, ws } = liveHarness(() => gate.promise)
  try {
    tool(['c1', 'open chrome'], ['c1', 'open chrome'], ['c2', 'open chrome'])
    assert.equal(runs.length, 1)
    assert.equal(runs[0].options.toolCallId, 'c1')
    assert.ok(runs[0].options.sessionId)
    gate.resolve('chrome is open.')
    await settled(); await settled()
    assert.deepEqual(toolResponses().map(r => r.id), ['c1', 'c2'])
    assert.equal(ws.terminated, false)
  } finally { voice.reset() }
})

test('Provider cancellation aborts the execution and nothing is answered late', async () => {
  const gate = deferred()
  const { voice, runs, tool, toolResponses, ws } = liveHarness(() => gate.promise)
  try {
    tool(['c9', 'open chrome'])
    assert.equal(runs.length, 1)
    ws.emit('message', JSON.stringify({ toolCallCancellation: { ids: ['c9'] } }))
    assert.equal(runs[0].options.signal.aborted, true)
    gate.resolve('chrome is open.')
    await settled(); await settled()
    assert.equal(toolResponses().length, 0)
    assert.equal(ws.terminated, false, 'session must survive cancellation')
  } finally { voice.reset() }
})

test('A failing screen tool call answers with the error and the session stays alive', async () => {
  const { voice, runs, tool, toolResponses, ws } = liveHarness(async () => {
    throw Error('Screen analysis is off. Enable vision.')
  })
  try {
    tool(['s1', 'screen read my screen'])
    await settled(); await settled(); await settled()
    assert.equal(runs.length, 1)
    const [resp] = toolResponses()
    assert.equal(resp.id, 's1')
    assert.match(resp.response.result, /operate failed: Screen analysis is off/)
    assert.equal(ws.terminated, false)
    assert.equal(voice.mode, 'live', 'session must not be torn down by a tool error')
  } finally { voice.reset() }
})

test('Live screen reading delivers the result into the turn and the session continues', async () => {
  const { voice, runs, tool, toolResponses, ws } = liveHarness(async r => 'The screen shows Settings with Display selected.')
  try {
    tool(['s1', 'screen what can you see on the screen'])
    await settled(); await settled()
    assert.equal(runs.length, 1)
    assert.equal(runs[0].source, 'live')
    assert.match(toolResponses()[0].response.result, /Display selected/)
    assert.equal(ws.terminated, false)
    // End of turn. A model-only repeat (new call id, no new user speech)
    // must NOT execute again; a genuine follow-up — new user transcription
    // first — executes exactly once.
    ws.emit('message', JSON.stringify({ serverContent: { turnComplete: true } }))
    tool(['sX', 'screen what can you see on the screen'])
    await settled(); await settled()
    assert.equal(runs.length, 1, 'model-generated repeat after a result must not re-execute')
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'open notepad' } } }))
    tool(['s2', 'open notepad'])
    await settled(); await settled()
    assert.equal(runs.length, 2)
    assert.equal(ws.terminated, false)
  } finally { voice.reset() }
})

test('Missed screen command recovers locally and hands the result back to the Live voice', async () => {
  const { voice, ws, runs, events } = liveHarness(async () => 'Calculator shows 42.')
  try {
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'Read my screen.' } } }))
    ws.emit('message', JSON.stringify({
      serverContent: {
        outputTranscription: { text: "I can't access your screen." },
        turnComplete: true
      }
    }))
    await settled(); await settled(); await settled()
    assert.equal(runs.length, 1)
    assert.equal(runs[0].q, 'read my screen')
    const injected = ws.sent.filter(m => m.clientContent)
    assert.equal(injected.length, 1, 'result must be delivered into the Live turn')
    assert.match(injected[0].clientContent.turns[0].parts[0].text, /Calculator shows 42/)
    assert.equal(events.some(([k]) => k === 'localAnswer'), false, 'no silent switch to a local voice')
    assert.equal(ws.terminated, false)
  } finally { voice.reset() }
})

test('Missed screen command does not double-execute when the model also called operate', async () => {
  const { voice, ws, runs, tool } = liveHarness(async () => 'screen text')
  try {
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'read my screen' } } }))
    tool(['s1', 'read my screen'])
    ws.emit('message', JSON.stringify({
      serverContent: {
        outputTranscription: { text: "I can't access your screen." },
        turnComplete: true
      }
    }))
    await settled(); await settled()
    assert.equal(runs.length, 1, 'tool path handled it; fallback must stay out')
  } finally { voice.reset() }
})

test('missedCommand covers the reported screen phrasings only when the model disclaims access', () => {
  const cant = "I can't do that"
  assert.equal(missedCommand('Read my screen', cant), 'read my screen')
  assert.equal(missedCommand('What is on my screen?', cant), 'what is on my screen')
  assert.equal(missedCommand('Take a screenshot', cant), 'take a screenshot')
  assert.equal(missedCommand('Explain the error on my screen', cant), 'explain the error on my screen')
  assert.equal(missedCommand('read my screen', 'Your screen shows a calculator.'), undefined)
  assert.equal(missedCommand('tell me a joke', cant), undefined)
})
