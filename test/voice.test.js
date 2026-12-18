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
  const {EventEmitter} = require('node:events')
  const sent = [], jobs = []
  class Socket extends EventEmitter {
    static OPEN = 1
    readyState = 1
    send(message) { sent.push(JSON.parse(message)) }
    terminate() { this.readyState = 3 }
  }
  const context = vm.createContext({
    module:{exports:{}}, Buffer, setTimeout, clearTimeout, AbortController,
    __dirname:require('node:path').dirname(require.resolve('../app/voice')),
    require: name => name === 'ws' ? {WebSocket:Socket} : name.startsWith('./') ?
      require('../app/' + name.slice(2)) : require(name)
  })
  vm.runInContext(fs.readFileSync(require.resolve('../app/voice'),'utf8'), context)
  const {Voice} = context.module.exports
  const s = {modelMode:'live', liveModel:'synthetic', localOnly:false}
  const voice = new Voice({get:()=> 'fake', settings:()=>s}, () => {},
    (q, source, session) => new Promise(resolve => jobs.push({q, source, session, resolve})))
  try {
    voice.listen()
    const ws = voice.ws
    ws.emit('open')
    ws.emit('message', JSON.stringify({setupComplete:{}}))
    const send = (...ids) => ws.emit('message', JSON.stringify({toolCall:{functionCalls:ids.map(id => ({
      id, name:'operate',args:{request:'screen what can you see on the screen'}
    }))}}))
    send('x','y','x')
    assert.equal(jobs.length, 1)
    jobs[0].resolve('One response')
    await new Promise(setImmediate)
    assert.deepEqual(sent.filter(m=>m.toolResponse).map(m=>m.toolResponse.functionResponses[0].id), ['x','y'])
    send('z')
    assert.equal(jobs.length, 2)
    voice.reset()
    assert.equal(jobs[1].session.signal.aborted, true)
    jobs[1].resolve('Stale response')
    await new Promise(setImmediate)
    assert.equal(sent.filter(m=>m.toolResponse).length,2)
  } finally {
    voice.reset()
  }
})
