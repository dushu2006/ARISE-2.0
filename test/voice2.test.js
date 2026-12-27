'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { createDelayedAckGuard } = require('../app/ack')

function mediaScope() {
  const scope = vm.createContext({})
  vm.runInContext(fs.readFileSync(require.resolve('../app/media'), 'utf8'), scope)
  return scope
}

const wait = ms => new Promise(r => setTimeout(r, ms))

test('Delayed ack guard fires only while still valid', async () => {
  const guard = createDelayedAckGuard()
  let fired = 0
  guard.schedule(10, () => fired++)
  assert.equal(guard.pending(), true)
  await wait(30)
  assert.equal(fired, 1)
  assert.equal(guard.pending(), false)
})

test('Delayed ack guard is suppressed by invalidation (completion/cancel)', async () => {
  const guard = createDelayedAckGuard()
  let fired = 0
  guard.schedule(10, () => fired++)
  guard.invalidate() // task completed before the delay elapsed
  await wait(30)
  assert.equal(fired, 0)
  const genBefore = guard.generation()
  guard.schedule(10, () => fired++)
  guard.invalidate()
  assert.ok(guard.generation() > genBefore)
  await wait(30)
  assert.equal(fired, 0)
})

test('A newer schedule supersedes the previous pending ack', async () => {
  const guard = createDelayedAckGuard()
  const fired = []
  guard.schedule(25, () => fired.push('first'))
  guard.schedule(10, () => fired.push('second'))
  await wait(50)
  assert.deepEqual(fired, ['second'])
})

test('PlaybackController plays segments strictly in order', async () => {
  const { PlaybackController } = mediaScope()
  const pc = PlaybackController()
  const order = []
  for (const name of ['one', 'two', 'three'])
    pc.enqueue({ play: async () => { await wait(5); order.push(name) } })
  await pc.pump()
  assert.deepEqual(order, ['one', 'two', 'three'])
  const snap = pc.snapshot()
  assert.equal(snap.generation, 0)
  assert.equal(snap.active.length, 0)
  assert.equal(snap.queued.length, 0)
})

test('PlaybackController interrupt stops the active segment and drops the queue', async () => {
  const { PlaybackController } = mediaScope()
  const pc = PlaybackController()
  const states = []
  let releasePlay
  pc.enqueue({
    play: cancelled => new Promise(res => {
      releasePlay = () => res()
      const iv = setInterval(() => { if (cancelled()) { clearInterval(iv); res() } }, 2)
    }),
    onend: s => states.push('first:' + s)
  })
  pc.enqueue({ play: async () => states.push('second:ran'), onend: s => states.push('second:' + s) })
  pc.enqueue({ play: async () => states.push('third:ran'), onend: s => states.push('third:' + s) })
  const pumping = pc.pump()
  await wait(10)
  assert.equal(pc.snapshot().active.length, 1)
  const result = pc.interrupt('barge-in')
  assert.equal(result.generation, 1)
  await pumping
  releasePlay?.()
  assert.deepEqual(states, ['second:cancelled', 'third:cancelled', 'first:cancelled'])
  assert.equal(pc.snapshot().queued.length, 0)
  assert.equal(pc.snapshot().active.length, 0)
})

test('PlaybackController registered sources stop instantly on interrupt', () => {
  const { PlaybackController } = mediaScope()
  const pc = PlaybackController()
  let stopped = 0
  const seg = pc.register(() => stopped++)
  assert.equal(typeof seg.id, 'string')
  pc.interrupt('user spoke')
  assert.equal(stopped, 1)
  pc.release(seg) // late release after interrupt is a harmless no-op
  assert.equal(pc.snapshot().active.length, 0)
})

test('Echo-aware barge-in ignores speaker echo but passes user speech', () => {
  const { bargeDecision, bargeState } = mediaScope()
  const st = bargeState()
  // Sustained speaker echo at the mic: never passes.
  for (let i = 0; i < 15; i++) assert.equal(bargeDecision(.01, st).pass, false)
  // The user speaks over playback: passes after 3 loud frames.
  assert.equal(bargeDecision(.18, st).pass, false)
  assert.equal(bargeDecision(.18, st).pass, false)
  assert.equal(bargeDecision(.18, st).pass, true)
  // A single loud click does not pass.
  const st2 = bargeState()
  assert.equal(bargeDecision(.2, st2).pass, false)
  assert.equal(bargeDecision(.005, st2).pass, false)
})

test('speechGate sensitivity scales the voicing threshold', () => {
  const { speechGate } = mediaScope()
  const sensitive = speechGate(22400, .5)
  const strict = speechGate(22400, 2)
  let sensitiveResult, strictResult
  for (let i = 0; i < 5; i++) {
    sensitiveResult = sensitive(.005, 800)
    strictResult = strict(.005, 800)
  }
  assert.equal(sensitiveResult, 'speech') // quiet voice heard
  assert.equal(strictResult, 'waiting') // same voice below the raised threshold
})

function mediaPlayer() {
  const spoken = []
  const speechSynthesis = {
    speak: u => spoken.push(u),
    getVoices: () => [{ name: 'Windows', localService: true, lang: 'en-US' }],
    cancel: () => {}
  }
  const context = vm.createContext({
    speechSynthesis,
    SpeechSynthesisUtterance: class {
      constructor(text) { this.text = text }
    }
  })
  vm.runInContext(fs.readFileSync(require.resolve('../app/media'), 'utf8'), context)
  const player = context.voiceMedia(() => {}, () => {})
  const options = { talk: true, voice: 'Windows', rate: 1, localOnly: true, volume: 1 }
  return { player, spoken, options }
}

test('interruptPlayback invalidates queued speech so nothing stale is spoken', () => {
  const { player, spoken, options } = mediaPlayer()
  player.say('First sentence. Second sentence.', options)
  assert.equal(spoken.length, 1) // first utterance started immediately
  const before = player.playbackSnapshot().generation
  player.interruptPlayback('barge-in')
  assert.ok(player.playbackSnapshot().generation > before)
  assert.equal(player.playbackSnapshot().active.length, 0)
  // The interrupted utterance ending now must NOT advance to the stale
  // second sentence (it was invalidated and dropped).
  spoken[0].onend?.()
  assert.equal(spoken.length, 1)
  // A fresh utterance still speaks normally afterwards.
  player.say('Fresh reply.', options)
  assert.equal(spoken.length, 2)
  assert.equal(spoken[1].text, 'Fresh reply.')
})
