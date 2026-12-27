'use strict'
// OpenAI-compatible Realtime path: same duplicate/cancellation guarantees as
// Gemini Live (voice-live.test.js), driven through a fake socket.
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { realtime } = require('../app/realtime')

class FakeSocket extends EventEmitter {
  static OPEN = 1
  constructor() {
    super()
    this.readyState = 1
    this.terminated = false
  }
  send() {}
  terminate() { this.terminated = true }
}

function harness(runImpl) {
  const sent = []
  const runs = []
  const settings = {
    profiles: [{ id: 'p1', provider: 'OpenAI', url: 'https://api.openai.com/v1', keys: ['k'] }],
    realtimeProfile: 'p1', realtimeModel: 'gpt-realtime', realtimeVoice: 'marin',
    localOnly: false, talk: true, speechMuted: false, quiet: 0, microphone: '', micSensitivity: 1
  }
  const v = {
    epoch: 0,
    liveSeq: 0,
    store: { settings: () => settings, chat: () => {} },
    state: () => {},
    send: () => {},
    fail: msg => { throw Error('session failed: ' + msg) },
    transmit: data => { sent.push(data); return true },
    run: (q, source, session, options) => {
      const rec = { q, source, session, options }
      runs.push(rec)
      return runImpl(rec)
    }
  }
  const setup = {
    systemInstruction: { parts: [{ text: 'test' }] },
    tools: [{ functionDeclarations: [{ description: 'operate desc' }] }]
  }
  realtime(v, settings, 0, setup, FakeSocket)
  const ws = v.ws
  ws.emit('open')
  ws.emit('message', JSON.stringify({ type: 'session.updated' }))
  v.deadline?.unref?.() // do not hold the test process open for 15 minutes
  ws.emit('message', JSON.stringify({ type: 'response.created', response: { id: 'resp1' } }))
  const call = (call_id, request, response_id = 'resp1') => ws.emit('message', JSON.stringify({
    type: 'response.function_call_arguments.done',
    call_id, name: 'operate', response_id,
    arguments: JSON.stringify({ request })
  }))
  const outputs = () => sent.filter(m => m.type === 'conversation.item.create')
    .map(m => m.item.call_id)
  return { v, ws, sent, runs, call, outputs }
}

const settled = () => new Promise(r => setImmediate(r))
const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }

test('Duplicate Realtime function calls execute once and answer each call id', async () => {
  const gate = deferred()
  const { runs, call, outputs } = harness(() => gate.promise)
  call('c1', 'open chrome')
  call('c1', 'open chrome')
  call('c2', 'open chrome')
  assert.equal(runs.length, 1)
  assert.equal(runs[0].options.toolCallId, 'c1')
  gate.resolve('chrome is open.')
  await settled(); await settled()
  assert.deepEqual(outputs(), ['c1', 'c2'])
})

test('Cancelled Realtime call is aborted and never answered late', async () => {
  const gate = deferred()
  const { runs, call, outputs, ws } = harness(() => gate.promise)
  call('c9', 'open chrome')
  assert.equal(runs.length, 1)
  ws.emit('message', JSON.stringify({ type: 'response.cancelled', response: { id: 'resp1' } }))
  assert.equal(runs[0].options.signal.aborted, true)
  gate.resolve('chrome is open.')
  await settled(); await settled()
  assert.equal(outputs().length, 0)
})

test('A failing Realtime tool call returns its error as output; session survives', async () => {
  const { runs, call, outputs, ws, sent } = harness(async () => { throw Error('capture failed') })
  call('c5', 'read my screen')
  await settled(); await settled(); await settled()
  assert.equal(runs.length, 1)
  assert.deepEqual(outputs(), ['c5'])
  const out = sent.find(m => m.type === 'conversation.item.create')
  assert.match(out.item.output, /operate failed: capture failed/)
  assert.equal(ws.terminated, false)
})
