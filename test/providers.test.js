'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  EventEmitter
} = require('node:events')
const {
  discover,
  speech
} = require('../app/models')
const {
  profile,
  eligibleProfiles
} = require('../app/ai')
const {
  realtime
} = require('../app/realtime')
const {
  liveSetup
} = require('../app/voice')
test('NVIDIA catalogs merge different keys and pages without leaking keys', async () => {
  const input = {
    provider: 'NVIDIA',
    keys: 'one\ntwo\nthree'
  }
  const result = await discover(input, null, false, async (url, options) => {
    assert.equal(url.origin, 'https://integrate.api.nvidia.com')
    assert.equal(options.redirect, 'error')
    if (options.headers.Authorization === 'Bearer three') throw Error('private')
    const second = url.searchParams.has('after')
    return Response.json({
      has_more: !second,
      data: [{
        id: second ? 'audio' : options.headers.Authorization === 'Bearer one' ? 'a' : 'b'
      }]
    })
  })
  assert.deepEqual(result, {
    failed: 1,
    models: ['a', 'audio', 'b']
  })
})
test('Gemini uses the native catalog and includes Live model IDs', async () => {
  const result = await discover({
    provider: 'Gemini',
    keys: 'fake'
  }, null, false, async (url, {
    headers
  }) => {
    assert.equal(headers['x-goog-api-key'], 'fake')
    return Response.json({
      models: [{
        name: 'models/live-voice'
      }]
    })
  })
  assert.deepEqual(result.models, ['live-voice'])
})
test('Offline and changed custom URLs cannot reuse an online key', async () => {
  const saved = profile({
    provider: 'Custom',
    url: 'https://example.com/v1',
    model: 'one',
    keys: 'fake'
  })
  let count = 0
  const get = () => count++
  await assert.rejects(discover({
    ...saved,
    keys: ''
  }, saved, true, get), /Offline/)
  await assert.rejects(discover({
    ...saved,
    keys: '',
    url: 'https://other.example/v1'
  }, saved, false, get), /key/)
  assert.equal(count, 0)
})
const p = profile({
  provider: 'Custom',
  model: 'voice',
  url: 'http://127.0.0.1:9123/v1',
  voiceOnly: true
})
const s = {
  profiles: [p],
  realtimeProfile: p.id,
  realtimeModel: 'audio/model',
  realtimeVoice: 'marin',
  liveModel: 'dummy',
  modelMode: 'speech',
  talk: true,
  localOnly: true
}
test('Speech uses its own model and never enters chat fallback', async () => {
  assert.equal(eligibleProfiles(s, false).length, 0)
  const data = await speech(s, 'hello', async (url, o) => {
    assert.equal(url, p.url + '/audio/speech')
    assert.equal(JSON.parse(o.body).model, s.realtimeModel)
    return new Response('binary')
  })
  assert.equal(data.toString(), 'binary')
})
test('Realtime assistant returns one tool output after duplicate events and waits for response.done', async t => {
  class Socket extends EventEmitter {
    constructor(url) {
      super();
      this.url = url
    }
  }
  const frames = [],
    events = []
  let runs = 0
  const v = {
    epoch: 2,
    state() {},
    fail() {
      assert.fail()
    },
    store: {
      settings: () => s
    },
    send: (...a) => events.push(a),
    transmit: e => frames.push(e),
    run: async () => {
      runs++;
      return 'done'
    }
  }
  realtime(v, s, 2, liveSetup(s).setup, Socket)
  t.after(() => clearTimeout(v.deadline))
  assert.equal(v.ws.url.protocol, 'ws:')
  assert.equal(v.ws.url.searchParams.get('model'), 'audio/model')
  v.ws.emit('open')
  const msg = (type, props = {}) => v.ws.emit('message', JSON.stringify({
    type,
    ...props
  }))
  msg('session.updated')
  assert.equal(events[0][1].sampleRate, 24000)
  msg('response.created')
  for (let i = 0; i < 2; i++) msg('response.function_call_arguments.done', {
    call_id: 'a',
    name: 'operate',
    arguments: '{"request":"open settings"}'
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(runs, 1)
  assert.equal(frames.at(-1).item.call_id, 'a')
  msg('response.done')
  assert.equal(frames.at(-1).type, 'response.create')
})
