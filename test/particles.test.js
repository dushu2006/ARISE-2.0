'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  ARISE_LOGO_ASPECT,
  ARISE_LOGO_ROWS,
  sampleLogoRow,
  buildLogoParticles
} = require('../app/particles/logo')
const { ARISE_STATES, createStateHub } = require('../app/particles/state')
const { createAudioReactive } = require('../app/particles/audio')
const {
  PARTICLE_QUALITY_PRESETS,
  SIM_VERT,
  RENDER_VERT,
  RENDER_FRAG
} = require('../app/particles/engine')

test('Logo geometry preserves exact aspect ratio, symmetry, negative space and gradient', () => {
  assert.ok(Math.abs(ARISE_LOGO_ASPECT - 1898 / 1344) < 1e-6)
  assert.equal(ARISE_LOGO_ROWS.length, 33)

  // Apex is golden yellow (#F3BC0B), tips are deep red-orange (#EC3E16)
  const apex = sampleLogoRow(0)
  const tip = sampleLogoRow(1)
  assert.ok(apex.r > 0.9 && apex.g > 0.7 && apex.b < 0.1)
  assert.ok(tip.r > 0.9 && tip.g < 0.3 && tip.b < 0.12)
  // Sharp inner arch opens around t=0.3125 leaving negative space in the center
  assert.equal(sampleLogoRow(0.2).inner, 0)
  assert.ok(sampleLogoRow(0.75).inner > 0.35)
  // Tapered tips narrow dramatically compared to mid-arm
  const mid = sampleLogoRow(0.55)
  assert.ok((tip.outer - tip.inner) < 0.02)
  assert.ok((mid.outer - mid.inner) > 0.2)

  // Generated particles are deterministic, balanced left/right, and respect central void
  const a = buildLogoParticles(5000)
  const b = buildLogoParticles(5000)
  assert.deepEqual(a.logoPos, b.logoPos)
  let left = 0, right = 0, interiorVoidViolations = 0
  let interior = 0, edge = 0, wisp = 0
  const halfH = 0.54, halfW = halfH * ARISE_LOGO_ASPECT
  for (let i = 0; i < a.count; i++) {
    const x = a.logoPos[i * 4]
    const y = a.logoPos[i * 4 + 1]
    const t = a.logoPos[i * 4 + 3]
    const role = a.meta[i * 4 + 1]
    if (x < 0) left++; else right++
    if (role === 0) interior++
    else if (role === 1) edge++
    else wisp++
    // Strictly interior particles must stay outside the central arch negative space
    if (role === 0 && t > 0.45) {
      const row = sampleLogoRow(t)
      if (Math.abs(x) / halfW < row.inner - 0.002) interiorVoidViolations++
    }
    assert.ok(Number.isFinite(x) && Number.isFinite(y))
  }
  assert.equal(left, right)
  assert.equal(interiorVoidViolations, 0)
  assert.ok(interior > 2500 && edge > 1000 && wisp > 250)
})

test('State hub supports all 13 states, concurrent priorities, pulses and interruptions', () => {
  const hub = createStateHub()
  assert.equal(hub.states.length, 13)
  for (const s of ['idle', 'wake', 'listening', 'thinking', 'planning', 'speaking', 'executing', 'monitoring', 'recovery', 'completed', 'error', 'waiting', 'sleeping']) {
    assert.ok(ARISE_STATES.includes(s))
  }

  // Starts idle
  assert.equal(hub.getSnapshot().primary, 'idle')

  // Immediate wake pulse
  hub.applyEvent('wake')
  assert.equal(hub.getSnapshot().primary, 'wake')
  hub.step(0.05)

  // Concurrent speaking + executing blends both simultaneously
  hub.applyEvent('taskState', { status: 'running', progress: 0.6 })
  hub.applyEvent('speaking', { on: true })
  let st = null
  for (let i = 0; i < 60; i++) st = hub.step(0.03)
  assert.ok(st.weights.speaking > 0.9)
  assert.ok(st.weights.executing > 0.35)
  assert.equal(st.progress, 0.6)

  // Interrupt immediately from planning -> speaking without blocking
  hub.applyEvent('speaking', { on: false })
  hub.applyEvent('taskState', { status: 'planning' })
  st = hub.step(0.05)
  assert.ok(st.weights.planning > 0)
  hub.applyEvent('speaking', { on: true })
  st = hub.step(0.05)
  assert.ok(st.weights.speaking > 0)

  // Completed and error pulses
  hub.applyEvent('speaking', { on: false })
  hub.applyEvent('taskState', { status: 'completed' })
  assert.equal(hub.getSnapshot().primary, 'completed')
  hub.applyEvent('taskState', { status: 'failed' })
  assert.equal(hub.getSnapshot().primary, 'error')

  // Muted puts idle entity to sleep
  for (let i = 0; i < 60; i++) hub.step(0.05)
  hub.applyEvent('muted', { on: true })
  for (let i = 0; i < 20; i++) st = hub.step(0.05)
  assert.ok(st.weights.sleeping > 0.8)
})

test('Audio analyzer extracts bands, gates mic hiss, syncs TTS and serializes packets', () => {
  const audio = createAudioReactive()
  // Fake AnalyserNode with loud mid/low speech signal
  const mkAnalyser = (amp, freqFill) => ({
    fftSize: 256,
    frequencyBinCount: 128,
    getByteTimeDomainData(buf) {
      for (let i = 0; i < buf.length; i++) buf[i] = 128 + Math.round(Math.sin(i * 0.3) * amp)
    },
    getByteFrequencyData(buf) {
      for (let i = 0; i < buf.length; i++) buf[i] = freqFill(i)
    }
  })

  // Faint mic background hiss is gated down
  const quiet = audio.extractFromAnalyser(mkAnalyser(1, () => 4), 'mic', 1)
  assert.equal(quiet.rms, 0)

  // Real voice energy drives rms/low/mid/high and packet roundtrip
  const loud = audio.extractFromAnalyser(mkAnalyser(48, i => i < 20 ? 220 : i < 60 ? 180 : 90), 'out', 1)
  assert.ok(loud.rms > 0.5)
  assert.ok(loud.low > loud.high)
  audio.applySample(loud, 0.05)
  assert.equal(audio.state.active, true)

  const pkt = audio.toPacket()
  assert.equal(pkt.spectrum.length, 16)
  const copy = createAudioReactive()
  copy.ingestPacket(pkt)
  assert.ok(copy.state.energy > 0.3)

  // TTS envelope only responds between ttsStart and ttsEnd
  const tts = createAudioReactive()
  tts.ttsStart()
  tts.ttsBoundary(0.9)
  tts.stepFallback(0.05, 0.5, 1)
  assert.ok(tts.state.rms > 0.2)
  tts.ttsEnd()
  for (let i = 0; i < 40; i++) tts.stepFallback(0.05, 1.0 + i * 0.05, 1)
  assert.ok(tts.state.rms < 0.05)
})

test('Particle engine defines valid WebGL 2 shaders and ordered quality presets', () => {
  assert.ok(PARTICLE_QUALITY_PRESETS.low < PARTICLE_QUALITY_PRESETS.medium)
  assert.ok(PARTICLE_QUALITY_PRESETS.medium < PARTICLE_QUALITY_PRESETS.high)
  assert.ok(PARTICLE_QUALITY_PRESETS.high < PARTICLE_QUALITY_PRESETS.ultra)
  for (const src of [SIM_VERT, RENDER_VERT, RENDER_FRAG]) {
    assert.ok(src.startsWith('#version 300 es'))
  }
  assert.match(SIM_VERT, /vNewPos/)
  assert.match(SIM_VERT, /vNewVel/)
  assert.match(RENDER_FRAG, /fragColor/)
})

test('Monitoring is a distinct state driven by watching tasks', () => {
  const hub = createStateHub()
  assert.ok(hub.states.includes('monitoring'))
  hub.applyEvent('taskState', { status: 'watching' })
  let snap = hub.getSnapshot()
  assert.equal(snap.active.monitoring, true)
  assert.equal(snap.active.executing, false)
  // Step until weights settle: monitoring becomes primary.
  for (let i = 0; i < 120; i++) hub.step(0.05)
  snap = hub.getSnapshot()
  assert.equal(snap.primary, 'monitoring')
  assert.ok(snap.weights.monitoring > 0.9)
  // A running task takes executing back and clears monitoring.
  hub.applyEvent('taskState', { status: 'running' })
  for (let i = 0; i < 120; i++) hub.step(0.05)
  snap = hub.getSnapshot()
  assert.equal(snap.primary, 'executing')
  assert.ok(snap.weights.monitoring < 0.05)
  // Completion clears monitoring too.
  hub.applyEvent('taskState', { status: 'watching' })
  hub.applyEvent('taskState', { status: 'completed' })
  assert.equal(hub.getSnapshot().active.monitoring, false)
  // Explicit monitoring event + jobs payload.
  hub.applyEvent('monitoring', { on: true })
  assert.equal(hub.getSnapshot().active.monitoring, true)
  hub.applyEvent('jobs', { count: 1, watching: false })
  assert.equal(hub.getSnapshot().active.monitoring, false)
  // Interrupt stops monitoring.
  hub.applyEvent('monitoring', { on: true })
  hub.applyEvent('interrupted')
  assert.equal(hub.getSnapshot().active.monitoring, false)
  // Override can preview monitoring.
  hub.setOverride({ states: ['monitoring'] })
  for (let i = 0; i < 120; i++) hub.step(0.05)
  assert.ok(hub.getSnapshot().weights.monitoring > 0.9)
})

test('Planning is distinct from thinking; recovery pulses and decays', () => {
  const hub = createStateHub()
  hub.applyEvent('mic', { mode: 'transcribing' })
  for (let i = 0; i < 60; i++) hub.step(0.05)
  assert.equal(hub.getSnapshot().active.recognizing, true)
  hub.applyEvent('taskState', { status: 'planning' })
  for (let i = 0; i < 120; i++) hub.step(0.05)
  let snap = hub.getSnapshot()
  assert.equal(snap.primary, 'planning')
  assert.ok(snap.weights.planning > 0.9)
  assert.ok(snap.weights.thinking < 0.1)
  // Recovery overlay: pulse drives weight+primary, then decays away.
  hub.applyEvent('taskState', { status: 'recovery' })
  snap = hub.getSnapshot()
  assert.equal(snap.primary, 'recovery')
  for (let i = 0; i < 10; i++) hub.step(0.05)
  assert.ok(hub.getSnapshot().weights.recovery > 0.3)
  for (let i = 0; i < 200; i++) hub.step(0.05)
  snap = hub.getSnapshot()
  assert.ok(snap.weights.recovery < 0.05)
  assert.notEqual(snap.primary, 'recovery')
  // Running clears planning.
  hub.applyEvent('taskState', { status: 'running' })
  assert.equal(hub.getSnapshot().active.planning, false)
})
