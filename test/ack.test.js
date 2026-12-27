'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { defaults } = require('../app/store')
const {
  shouldAckOnStart,
  shouldAnnounceCompletion,
  voiceFallbackAllowsLocal,
  ackPhrase
} = require('../app/ack')
const { liveSetup } = require('../app/voice')
const { route } = require('../app/router')
const { Perf } = require('../app/perf')
const { classifyProviderError, eligibleProfiles, breakers } = require('../app/ai')

test('Phase 3 defaults: no task-start acknowledgement and no silent voice switch', () => {
  assert.equal(defaults.taskStartAck, false)
  assert.equal(defaults.voiceFallback, 'visual')
  assert.equal(defaults.announceProgress, false)
  assert.equal(defaults.announceCompletion, true)
  // Legacy stored settings without the new keys behave the same as defaults.
  for (const legacy of [{}, { mode: 'Professional', talk: true }, { mode: 'Friendly', talk: true }]) {
    assert.equal(shouldAckOnStart(legacy, {}), false)
    assert.equal(shouldAckOnStart(legacy, { speaking: false }), false)
    assert.equal(voiceFallbackAllowsLocal(legacy), false)
  }
})

test('A spoken acknowledgement happens only on explicit opt-in', () => {
  const on = { ...defaults, taskStartAck: true, talk: true, quiet: 0 }
  assert.equal(shouldAckOnStart(on, {}), true)
  assert.equal(shouldAckOnStart(on, { speaking: true }), false)
  assert.equal(shouldAckOnStart({ ...on, talk: false }, {}), false)
  assert.equal(shouldAckOnStart({ ...on, quiet: Date.now() + 60000 }, {}), false)
  assert.equal(shouldAckOnStart({ ...on, mode: 'Concise' }, {}), false)
  assert.match(ackPhrase({ mode: 'Friendly' }), /On it/)
})

test('Gemini Live instructions forbid a spoken task-start acknowledgement', () => {
  const prompt = liveSetup({ liveModel: 'fixture', mode: 'Professional', verbosity: 'balanced' })
    .setup.systemInstruction.parts[0].text
  assert.match(prompt, /call operate immediately/)
  assert.match(prompt, /Do not speak a generic acknowledgement/)
  assert.doesNotMatch(prompt, /Use a short acknowledgement/)
})

test('Completion announcements can be silenced without muting answers', () => {
  assert.equal(shouldAnnounceCompletion({ announceCompletion: false }, { completionOnly: true }), false)
  assert.equal(shouldAnnounceCompletion({ announceCompletion: false }, { completionOnly: false }), true)
  assert.equal(shouldAnnounceCompletion({ announceCompletion: true }, { completionOnly: true }), true)
  assert.equal(shouldAnnounceCompletion({}, { completionOnly: true }), true)
})

function providerMedia(fail) {
  const spoken = []
  const speechSynthesis = {
    speak: u => spoken.push(u),
    getVoices: () => [{ name: 'Windows', localService: true, lang: 'en-US' }],
    cancel: () => {},
    speaking: false
  }
  const context = vm.createContext({
    speechSynthesis,
    SpeechSynthesisUtterance: class {
      constructor(text) { this.text = text }
    }
  })
  vm.runInContext(fs.readFileSync(require.resolve('../app/media'), 'utf8'), context)
  const player = context.voiceMedia(async key => {
    if (key === 'synthesize') throw Error(fail)
  }, () => {})
  return { player, spoken }
}

test('Failed provider speech never falls back to a different local voice by default', async () => {
  const { player, spoken } = providerMedia('provider down')
  const options = { talk: true, voice: 'Windows', rate: 1, localOnly: true, volume: 1, modelMode: 'speech' }
  player.say('The answer is shown as text.', options)
  await new Promise(r => setTimeout(r, 30))
  assert.equal(spoken.length, 0)
  player.clear()
})

test('Windows voice fallback happens only when the user enabled it', async () => {
  const { player, spoken } = providerMedia('provider down')
  const options = {
    talk: true, voice: 'Windows', rate: 1, localOnly: true, volume: 1,
    modelMode: 'speech', voiceFallback: 'local'
  }
  player.say('Fallback sentence.', options)
  await new Promise(r => setTimeout(r, 30))
  assert.deepEqual(spoken.map(u => u.text), ['Fallback sentence.'])
  player.clear()
})

test('Runtime begin event carries ack=false unless the user opted in', async () => {
  const { Runtime } = require('../app/runtime')
  async function beginFor(settings) {
    const events = []
    const rt = new Runtime({
      store: {
        settings: () => settings,
        chat: () => {},
        history: () => [],
        get: () => [],
        task: () => {},
        skill: () => null,
        set: () => {}
      },
      win: {
        target: () => null,
        resolveKnown: async () => null,
        launch: async () => 'Active window matches Notepad.'
      },
      emit: (k, v) => events.push([k, v]),
      ask: async () => true
    })
    const result = await rt.run('open notepad')
    assert.match(result, /Notepad/)
    return events
  }
  const off = await beginFor({ ...defaults })
  const beginOff = off.find(([k]) => k === 'begin')
  assert.equal(beginOff[1].ack, false)
  const answerOff = off.find(([k]) => k === 'answer')
  assert.equal(answerOff[1].completionOnly, true)

  const on = await beginFor({ ...defaults, taskStartAck: true })
  assert.equal(on.find(([k]) => k === 'begin')[1].ack, true)
})

test('Outcome phrasings resolve to the intended Windows action', () => {
  assert.deepEqual(route('get chrome running'), { action: 'open', value: 'chrome' })
  assert.deepEqual(route('bring back the chrome window'), { action: 'open', value: 'chrome' })
  assert.deepEqual(route('open the browser I normally use'), { action: 'open', value: 'browser' })
  assert.equal(route('restore window').action, 'window')
  // Windows applications are never mistaken for web domains.
  assert.deepEqual(route('open paint'), { action: 'open', value: 'paint' })
  assert.deepEqual(route('open calculator'), { action: 'open', value: 'calculator' })
  assert.equal(route('open settings').action, 'settings')
  assert.deepEqual(route('open youtube'), { action: 'site', value: 'youtube' })
})

test('Perf percentiles are computed from observed samples', () => {
  const perf = new Perf()
  for (let i = 1; i <= 10; i++) perf.mark('route', i * 10)
  const stats = perf.stats('route')
  assert.equal(stats.n, 10)
  assert.equal(stats.p50, 50)
  assert.equal(stats.p99, 100)
  assert.deepEqual(perf.stats('missing'), { stage: 'missing', n: 0 })
})

test('Provider errors are classified and cooled-down profiles are skipped', () => {
  assert.equal(classifyProviderError(503), 'server')
  assert.equal(classifyProviderError(401), 'auth')
  assert.equal(classifyProviderError(429), 'rate-limit')
  assert.equal(classifyProviderError(400), 'client')
  const profiles = [
    { id: 'a', provider: 'NVIDIA', url: 'https://integrate.api.nvidia.com/v1', keys: ['k'], vision: true },
    { id: 'b', provider: 'Groq', url: 'https://api.groq.com/openai/v1', keys: ['k'], vision: true }
  ]
  const s = { profiles, localOnly: false, allowFallback: true }
  // Capability-scoped: an open *vision* breaker for profile a must not
  // remove it from conversation eligibility (second-pass fix).
  breakers.clear()
  const visionBreaker = breakers.forProfile(profiles[0], 'vision', 0)
  visionBreaker.recordFailure(); visionBreaker.recordFailure(); visionBreaker.recordFailure()
  try {
    assert.equal(visionBreaker.status().state, 'open')
    assert.deepEqual(eligibleProfiles(s, { capability: 'vision' }).map(p => p.id), ['b'])
    assert.deepEqual(eligibleProfiles(s, false).map(p => p.id), ['a', 'b'])
  } finally {
    breakers.clear()
  }
  assert.deepEqual(eligibleProfiles(s, false).map(p => p.id), ['a', 'b'])
})
