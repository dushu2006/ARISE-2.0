'use strict'
// Pass-7 regression tests for the repeated-command loops observed on the
// Windows laptop transcript:
//   "open notepad" x7, "type at all" x8 (typed into the letter each time),
//   and the same acknowledgement spoken three times in a row.
// Simulated only: speaker echo acoustics on the real device still need the
// interactive Windows check.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const { Voice } = require('../app/voice')
const { isRepeatedSpeech } = require('../app/media')

function localVoice() {
  const events = []
  const runs = []
  const settings = { reviewSpeech: false, wake: false, talk: true, speechMuted: false, quiet: 0 }
  const voice = new Voice(
    { get: () => '', settings: () => settings, chat: () => {} },
    (k, v) => events.push([k, v]),
    async (q, source, session, options) => { runs.push({ q, source, options }); return 'done.' })
  return { voice, events, runs }
}

test('Identical command repeated after ARISE spoke is suppressed once, then allowed after the window', () => {
  const { voice, events, runs } = localVoice()
  voice.finish('type at all', 'en-US', 0.95, 1)
  assert.equal(runs.length, 1)
  // ARISE speaks its result/ack ("At all." / "Text input sent ..."), then
  // the re-recognized repeat arrives as a brand-new capture.
  voice.talk(true)
  voice.talk(false)
  voice.finish('type at all', 'en-US', 0.95, 1)
  assert.equal(runs.length, 1, 'echo repeat must not execute (or type) again')
  assert.ok(events.some(([k]) => k === 'transcript'), 'suppressed text surfaces for manual review, not silently lost')
  assert.ok(events.some(([k, v]) => k === 'trace' && v.stage === 'voice.final.duplicateSuppressed'))
  // After the window lapses, a genuine repeat executes again.
  voice._lastFinal.at = Date.now() - 20000
  voice.finish('type at all', 'en-US', 0.95, 1)
  assert.equal(runs.length, 2)
})

test('Identical command repeated with no playback between still executes (muted-speech dictation)', () => {
  const { voice, runs } = localVoice()
  voice.finish('type hello', 'en-US', 0.95, 1)
  voice.finish('type hello', 'en-US', 0.95, 1)
  assert.equal(runs.length, 2)
})

test('Fuzzy self-echo: reworded fragment of recent assistant speech is suppressed', () => {
  const { voice, events, runs } = localVoice()
  voice.send('answer', 'I have searched for the song again and the results are on your screen, Sir.')
  voice.finish('search for the song again', 'en-US', 0.95, 1)
  assert.equal(runs.length, 0)
  assert.ok(events.some(([k, v]) => k === 'trace' && v.stage === 'voice.final.echoSuppressed' && v.fuzzy === true))
})

test('A genuinely new command after assistant speech still executes', () => {
  const { voice, runs } = localVoice()
  voice.send('answer', 'Notepad is open. What would you like me to write in the letter?')
  voice.finish('type a letter to my friend', 'en-US', 0.95, 1)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].q, 'type a letter to my friend')
})

test('_recentPlayback covers speaking and the post-playback grace, then expires', () => {
  const { voice } = localVoice()
  assert.equal(voice._recentPlayback(), false)
  voice.talk(true)
  assert.equal(voice._recentPlayback(), true)
  voice.talk(false)
  assert.equal(voice._recentPlayback(), true)
  voice._playbackEndedAt = Date.now() - 5000
  assert.equal(voice._recentPlayback(), false)
})

// --- Live provider path -------------------------------------------------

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

test('Live: transcription + tool call in the post-playback grace are speaker echo, not a new instruction', async () => {
  const { voice, ws, events, runs, tool, toolResponses } = liveHarness(async r => 'ok:' + r.q)
  try {
    voice.speaking = false
    voice._playbackEndedAt = Date.now() // ARISE just finished speaking
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'type at all' } } }))
    tool(['c1', 'type at all'])
    await settled(); await settled()
    assert.equal(runs.length, 0, 'echo must not execute')
    assert.deepEqual(toolResponses().map(r => r.id), ['c1'])
    assert.match(toolResponses()[0].response.result, /operate blocked/)
    assert.ok(events.some(([k, v]) => k === 'trace' && v.stage === 'live.input.echoSuppressed'))
    assert.ok(!events.some(([k, v]) => k === 'trace' && v.stage === 'live.input.transcription'))
  } finally { voice.reset() }
})

test('Live: after the grace expires, user speech starts an intent and executes', async () => {
  const { voice, ws, runs, tool } = liveHarness(async r => 'ok:' + r.q)
  try {
    voice.speaking = false
    voice._playbackEndedAt = Date.now() - 5000
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'open notepad' } } }))
    tool(['c1', 'open notepad'])
    await settled(); await settled()
    assert.equal(runs.length, 1)
    assert.equal(runs[0].q, 'open notepad')
    assert.equal(runs[0].options.intentProvenance, 'user-transcript')
  } finally { voice.reset() }
})

test('Live: transcription matching recent assistant speech is suppressed as fuzzy echo', async () => {
  const { voice, ws, events } = liveHarness(async r => 'ok:' + r.q)
  try {
    voice.speaking = false
    voice._playbackEndedAt = Date.now() - 60000
    voice.send('liveAnswer', 'I have typed that into your letter for you, Sir.')
    ws.emit('message', JSON.stringify({ serverContent: { inputTranscription: { text: 'typed that into your letter' } } }))
    await settled()
    assert.ok(events.some(([k, v]) => k === 'trace' && v.stage === 'live.input.echoSuppressed'))
    assert.ok(!events.some(([k, v]) => k === 'trace' && v.stage === 'live.input.transcription'))
  } finally { voice.reset() }
})

// --- Local TTS dedupe -----------------------------------------------------

test('isRepeatedSpeech: identical sentence inside the window is a repeat, outside is not', () => {
  assert.equal(isRepeatedSpeech('i have searched again', 1000, 'i have searched again', 3000), true)
  assert.equal(isRepeatedSpeech('i have searched again', 1000, 'i have searched again', 7000), false)
  assert.equal(isRepeatedSpeech('i have searched again', 1000, 'different words', 3000), false)
  assert.equal(isRepeatedSpeech('', 1000, '', 3000), false)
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
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text } }
  })
  vm.runInContext(fs.readFileSync(require.resolve('../app/media'), 'utf8'), context)
  const player = context.voiceMedia(() => {}, () => {})
  const options = { talk: true, voice: 'Windows', rate: 1, localOnly: true, volume: 1 }
  return { player, spoken, options }
}

test('media.say speaks the identical acknowledgement once, not three times', () => {
  const { player, spoken, options } = mediaPlayer()
  const line = 'I have searched for the song again and the results are on your screen, Sir.'
  player.say(line, options)
  player.say(line, options)
  player.say(line, options)
  assert.equal(spoken.length, 1)
  spoken[0].onend()
  assert.equal(spoken.length, 1, 'repeats were dropped, not queued')
  player.say('Different sentence now.', options)
  assert.equal(spoken.length, 2)
  assert.equal(spoken[1].text, 'Different sentence now.')
})
