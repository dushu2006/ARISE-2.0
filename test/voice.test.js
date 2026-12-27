'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

function media() {
  const spoken = []
  const speechSynthesis = {
    speak: u => spoken.push(u),
    getVoices: () => [{
      name: 'Windows',
      localService: true,
      lang: 'en-US'
    }],
    cancel: () => {}
  }
  const context = vm.createContext({
    speechSynthesis,
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text
      }
    }
  })
  vm.runInContext(fs.readFileSync(require.resolve('../app/media'), 'utf8'), context)
  const player = context.voiceMedia(() => {}, () => {})
  const options = {
    talk: true,
    voice: 'Windows',
    rate: 1,
    localOnly: true,
    volume: 1
  }
  return {
    player,
    spoken,
    options,
    stream: context.sentenceStream(text => player.say(text, options))
  }
}
test('Streaming starts on a whole sentence and appends the remainder once', () => {
  const {
    stream,
    spoken
  } = media()
  const first = 'The first sentence is ready.'
  stream.update('a', first + ' Part')
  assert.equal(spoken.length, 1)
  stream.update('a', first + ' Part two is here.')
  stream.update('a', first + ' Part two is here.', true)
  assert.equal(spoken.length, 1)
  spoken[0].onend()
  assert.equal(spoken[0].text, first)
  assert.equal(spoken[1].text, 'Part two is here.')
  spoken[1].onend()
  assert.equal(spoken.length, 2)
})
test('New responses queue behind active voice output and cancellation discards old callbacks', () => {
  const {
    player,
    spoken,
    options
  } = media()
  player.say('First.', options)
  player.say('Second.', options)
  player.say('Third.', options)
  assert.equal(spoken.length, 1)
  spoken[0].onend()
  assert.equal(spoken[1].text, 'Second.')
  player.clear()
  player.say('Fresh.', options)
  spoken[1].onend()
  assert.deepEqual(spoken.map(v => v.text), ['First.', 'Second.', 'Fresh.'])
})
test('Quiet time mutes local output and streaming errors are announced in full', () => {
  const {
    player,
    spoken,
    options,
    stream
  } = media()
  player.say('Muted.', {
    ...options,
    quiet: Date.now() + 5000
  })
  assert.equal(spoken.length, 0)
  stream.update('b', 'The response started. Next')
  stream.update('b', 'Connection failed.', true)
  spoken[0].onend()
  assert.equal(spoken[1].text, 'Connection failed.')
})

test('Simultaneous Live requests for the same view share a capture and answer both tool IDs', async () => {
  const {
    EventEmitter
  } = require('node:events')
  const sent = [],
    jobs = []
  class Socket extends EventEmitter {
    static OPEN = 1
    readyState = 1
    send(message) {
      sent.push(JSON.parse(message))
    }
    terminate() {
      this.readyState = 3
    }
  }
  const context = vm.createContext({
    module: {
      exports: {}
    },
    Buffer,
    setTimeout,
    clearTimeout,
    AbortController,
    __dirname: require('node:path').dirname(require.resolve('../app/voice')),
    require: name => name === 'ws' ? {
        WebSocket: Socket
      } : name.startsWith('./') ?
      require('../app/' + name.slice(2)) : require(name)
  })
  vm.runInContext(fs.readFileSync(require.resolve('../app/voice'), 'utf8'), context)
  const {
    Voice
  } = context.module.exports
  const s = {
    modelMode: 'live',
    liveModel: 'synthetic',
    localOnly: false
  }
  const voice = new Voice({
      get: () => 'fake',
      settings: () => s
    }, () => {},
    (q, source, session) => new Promise(resolve => jobs.push({
      q,
      source,
      session,
      resolve
    })))
  try {
    voice.listen()
    const ws = voice.ws
    ws.emit('open')
    ws.emit('message', JSON.stringify({
      setupComplete: {}
    }))
    const send = (...ids) => ws.emit('message', JSON.stringify({
      toolCall: {
        functionCalls: ids.map(id => ({
          id,
          name: 'operate',
          args: {
            request: 'screen what can you see on the screen'
          }
        }))
      }
    }))
    send('x', 'y', 'x')
    assert.equal(jobs.length, 1)
    jobs[0].resolve('One response')
    await new Promise(setImmediate)
    assert.deepEqual(sent.filter(m => m.toolResponse).map(m => m.toolResponse.functionResponses[0].id), [
      'x', 'y'
    ])
    // Same-turn repeats never re-execute, and neither does a model-only
    // call in a later turn (turnComplete alone is not a new instruction).
    // Only new user speech opens a fresh intent budget.
    send('z')
    assert.equal(jobs.length, 1)
    await new Promise(setImmediate)
    ws.emit('message', JSON.stringify({ serverContent: { turnComplete: true } }))
    send('z2')
    assert.equal(jobs.length, 1)
    await new Promise(setImmediate)
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'screen what can you see on the screen' } } }))
    send('z3')
    assert.equal(jobs.length, 2)
    voice.reset()
    assert.equal(jobs[1].session.signal.aborted, true)
    jobs[1].resolve('Stale response')
    await new Promise(setImmediate)
    // x, y (first execution), z + z2 (answered from the single execution);
    // the stale z3 result after reset is never answered.
    assert.equal(sent.filter(m => m.toolResponse).length, 4)
  } finally {
    voice.reset()
  }
})

test('Quiet speech is detected while isolated clicks and brief pauses do not end a request', () => {
  const scope = vm.createContext({})
  vm.runInContext(fs.readFileSync(require.resolve('../app/media'), 'utf8'), scope)
  const gate = scope.speechGate()
  assert.equal(gate(.05, 1024), 'waiting')
  for (let n = 0; n < 20; n++) assert.equal(gate(.001, 1024), 'waiting')
  for (let n = 0; n < 6; n++) gate(.009, 1024)
  assert.equal(gate(.001, 16000), 'speech')
  assert.equal(gate(.009, 1024), 'speech')
  assert.equal(gate(.001, 22400), 'done')
  assert.equal(scope.speechGate()(0, 240000), 'silent')
})
test('Recognition test, uncertain audio and review mode never dispatch desktop actions', () => {
  const {
    Voice
  } = require('../app/voice')
  const events = [],
    calls = [],
    s = {}
  const voice = new Voice({
    settings: () => s
  }, (k, v) => {
    if (k === 'transcript') events.push(v)
  }, q => calls.push(q))
  voice.testing = true
  voice.finish('open chrome', 'en-IN', .99)
  voice.finish('open calc', 'en-US', .39)
  voice.finish('open chrome', 'en-US', .96, 2)
  s.reviewSpeech = true
  voice.finish('open notepad', 'Whisper')
  assert.equal(events.length, 4)
  assert.equal(events[0].test, true)
  assert.deepEqual(calls, [])
  s.reviewSpeech = false
  voice.finish('open chrome', 'en-IN', .91)
  assert.deepEqual(calls, ['open chrome'])
})
test('ARISE Live has action instructions and narrowly scoped recovery', () => {
  const {
    liveSetup,
    missedCommand
  } = require('../app/voice')
  const prompt = liveSetup({
    liveModel: 'fixture',
    mode: 'Formal',
    name: 'Example'
  }).setup.systemInstruction.parts[0].text
  assert.match(prompt, /call operate immediately/)
  assert.match(prompt, /Do not speak a generic acknowledgement/)
  assert.doesNotMatch(prompt, /Use a short acknowledgement/)
  assert.match(prompt, /Formal/)
  assert.match(prompt, /Example/)
  assert.equal(missedCommand('Open Notepad.', "I can't open apps."), 'open notepad')
  for (const phrase of ['delete the file', 'do not open notepad', 'type hello', 'send a message',
      'click Send', 'open chrome then press enter'
    ]) {
    assert.equal(missedCommand(phrase, "I can't do that."), undefined)
  }
  assert.equal(missedCommand('open chrome', 'Chrome opened.'), undefined)
})

test('Local voice stays active across commands, waits for speech to end, and recovers from silence', async () => {
  const { Voice } = require('../app/voice')
  const events = [], runs = []
  const s = { modelMode: 'standard', speechEngine: 'custom', whisper: 'http://127.0.0.1:8080/inference', wake: false }
  const voice = new Voice(
    { settings: () => s },
    (k, v) => events.push([k, v]),
    async q => {
      runs.push(q)
      return 'done'
    }
  )
  try {
    voice.listen('command')
    assert.equal(voice.activeSession, true)
    assert.equal(events.filter(([k]) => k === 'capture').length, 1)

    // Simulate speaking while command runs so capture waits until speech finishes
    voice.talk(true)
    voice.finish('open notepad', 'Whisper')
    await new Promise(r => setTimeout(r, 480))
    assert.deepEqual(runs, ['open notepad'])
    assert.equal(events.filter(([k]) => k === 'capture').length, 1)

    voice.talk(false)
    await new Promise(r => setTimeout(r, 420))
    assert.equal(events.filter(([k]) => k === 'capture').length, 2)

    // Blank audio and 15s silence should re-arm without throwing an error
    voice.finish('', 'Whisper')
    await new Promise(r => setTimeout(r, 320))
    assert.equal(events.filter(([k]) => k === 'capture').length, 3)
    assert.equal(events.some(([k]) => k === 'error'), false)

    assert.equal(voice.onSilence(voice.epoch), true)
    await new Promise(r => setTimeout(r, 220))
    assert.equal(events.filter(([k]) => k === 'capture').length, 4)

    voice.idle()
    assert.equal(voice.activeSession, false)
    assert.equal(voice.mode, 'off')
  } finally {
    voice.reset()
  }
})

test('Concurrent identical Live operate calls share one execution and answer both tool IDs', async () => {
  const { EventEmitter } = require('node:events')
  const sent = [], jobs = []
  class Socket extends EventEmitter {
    static OPEN = 1
    readyState = 1
    send(message) { sent.push(JSON.parse(message)) }
    terminate() { this.readyState = 3 }
  }
  const context = vm.createContext({
    module: { exports: {} },
    Buffer, setTimeout, clearTimeout, AbortController,
    __dirname: require('node:path').dirname(require.resolve('../app/voice')),
    require: name => name === 'ws' ? { WebSocket: Socket } : name.startsWith('./') ?
      require('../app/' + name.slice(2)) : require(name)
  })
  vm.runInContext(fs.readFileSync(require.resolve('../app/voice'), 'utf8'), context)
  const { Voice } = context.module.exports
  const s = { modelMode: 'live', liveModel: 'synthetic', localOnly: false }
  const voice = new Voice(
    { get: () => 'fake', settings: () => s },
    () => {},
    q => new Promise(resolve => jobs.push({ q, resolve }))
  )
  try {
    voice.listen()
    const ws = voice.ws
    ws.emit('open')
    ws.emit('message', JSON.stringify({ setupComplete: {} }))
    ws.emit('message', JSON.stringify({
      toolCall: {
        functionCalls: [
          { id: 'c1', name: 'operate', args: { request: 'open notepad' } },
          { id: 'c2', name: 'operate', args: { request: 'open notepad' } }
        ]
      }
    }))
    assert.equal(jobs.length, 1)
    jobs[0].resolve('Active window matches Notepad.')
    await new Promise(setImmediate)
    assert.deepEqual(
      sent.filter(m => m.toolResponse).map(m => m.toolResponse.functionResponses[0].id),
      ['c1', 'c2']
    )
  } finally {
    voice.reset()
  }
})
