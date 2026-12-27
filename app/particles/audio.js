'use strict'

// Real-time audio feature analyzer for microphone input and ARISE outgoing audio.
// Uses Web Audio AnalyserNode FFT with attack/release smoothing, noise-floor gating,
// and zero per-frame allocations.
function createAudioReactive(opts = {}) {
  const binsOut = 16
  const state = {
    rms: 0,
    energy: 0,
    low: 0,
    mid: 0,
    high: 0,
    transient: 0,
    active: false,
    source: 'none', // 'none' | 'mic' | 'out' | 'tts' | 'sim'
    spectrum: new Float32Array(binsOut)
  }

  let micFloor = opts.noiseFloor ?? 0.012
  let simLevel = 0
  let ttsPulse = 0
  let ttsActive = false
  let lastEnergy = 0
  let prevSample = 0

  let freqBuf = null
  let timeBuf = null

  function ensureBuffers(analyser) {
    const fLen = analyser.frequencyBinCount
    if (!freqBuf || freqBuf.length !== fLen) freqBuf = new Uint8Array(fLen)
    const tLen = analyser.fftSize
    if (!timeBuf || timeBuf.length !== tLen) timeBuf = new Uint8Array(tLen)
  }

  function extractFromAnalyser(analyser, source, sensitivity = 1) {
    ensureBuffers(analyser)
    analyser.getByteFrequencyData(freqBuf)
    analyser.getByteTimeDomainData(timeBuf)

    let sumSq = 0
    for (let i = 0; i < timeBuf.length; i++) {
      const v = (timeBuf[i] - 128) / 128
      sumSq += v * v
    }
    const rawRms = Math.sqrt(sumSq / timeBuf.length)

    // Adaptive noise floor only for microphone input so background hiss stays calm
    let gatedRms = rawRms
    if (source === 'mic') {
      if (rawRms < Math.max(0.008, micFloor * 2.1)) {
        micFloor = micFloor * 0.985 + rawRms * 0.015
        gatedRms = 0
      } else {
        gatedRms = Math.max(0, rawRms - micFloor * 1.45)
      }
    }

    const fLen = freqBuf.length
    const lowEnd = Math.max(2, Math.floor(fLen * 0.12))
    const midEnd = Math.max(lowEnd + 2, Math.floor(fLen * 0.45))

    let low = 0, mid = 0, high = 0
    for (let i = 0; i < fLen; i++) {
      const v = freqBuf[i] / 255
      if (i < lowEnd) low += v
      else if (i < midEnd) mid += v
      else high += v
    }
    low /= lowEnd
    mid /= Math.max(1, midEnd - lowEnd)
    high /= Math.max(1, fLen - midEnd)

    // Compact 16-band spectrum for GLSL wave deformation
    const step = fLen / binsOut
    for (let b = 0; b < binsOut; b++) {
      const s = Math.floor(b * step)
      const e = Math.max(s + 1, Math.floor((b + 1) * step))
      let acc = 0
      for (let j = s; j < e && j < fLen; j++) acc += freqBuf[j] / 255
      const band = Math.min(1, (acc / (e - s)) * sensitivity)
      state.spectrum[b] = state.spectrum[b] * 0.52 + band * 0.48
    }

    const gain = Math.max(0.1, sensitivity)
    const scaledRms = Math.min(1, gatedRms * (source === 'mic' ? 5.2 : 3.6) * gain)
    return {
      rms: scaledRms,
      low: Math.min(1, low * (source === 'mic' && gatedRms === 0 ? 0.05 : 1.15 * gain)),
      mid: Math.min(1, mid * (source === 'mic' && gatedRms === 0 ? 0.05 : 1.25 * gain)),
      high: Math.min(1, high * (source === 'mic' && gatedRms === 0 ? 0.05 : 1.45 * gain)),
      source
    }
  }

  function applySample(sample, dt) {
    const cDt = Math.min(0.1, Math.max(0.001, dt))
    const attack = 1 - Math.exp(-26 * cDt)
    const release = 1 - Math.exp(-7.5 * cDt)

    const kRms = sample.rms > state.rms ? attack : release
    state.rms += (sample.rms - state.rms) * kRms

    const targetEnergy = Math.min(1, sample.rms * 0.65 + sample.low * 0.2 + sample.mid * 0.25 + sample.high * 0.12)
    state.energy += (targetEnergy - state.energy) * (targetEnergy > state.energy ? attack : release)

    state.low += (sample.low - state.low) * (sample.low > state.low ? attack : release)
    state.mid += (sample.mid - state.mid) * (sample.mid > state.mid ? attack : release)
    state.high += (sample.high - state.high) * (sample.high > state.high ? attack : release)

    const delta = targetEnergy - lastEnergy
    if (delta > 0.09) state.transient = Math.min(1, Math.max(state.transient, delta * 3.2))
    else state.transient = Math.max(0, state.transient - cDt * 5.2)
    lastEnergy = targetEnergy

    state.active = state.energy > 0.035 || sample.rms > 0.025
    state.source = sample.source
    return state
  }

  // Feed a direct RMS/band packet (e.g. relayed via IPC from the workspace window to the floating orb)
  function ingestPacket(pkt) {
    if (!pkt) return
    state.source = pkt.source || 'none'
    state.rms = Math.max(0, Math.min(1, Number(pkt.rms) || 0))
    state.energy = Math.max(0, Math.min(1, Number(pkt.energy) || 0))
    state.low = Math.max(0, Math.min(1, Number(pkt.low) || 0))
    state.mid = Math.max(0, Math.min(1, Number(pkt.mid) || 0))
    state.high = Math.max(0, Math.min(1, Number(pkt.high) || 0))
    state.transient = Math.max(0, Math.min(1, Number(pkt.transient) || 0))
    state.active = !!pkt.active
    if (Array.isArray(pkt.spectrum)) {
      for (let i = 0; i < binsOut; i++) state.spectrum[i] = Math.max(0, Math.min(1, Number(pkt.spectrum[i]) || 0))
    }
    prevSample = Date.now()
  }

  // Event-driven envelope for local Windows speechSynthesis (which does not expose raw PCM nodes)
  function ttsStart() {
    ttsActive = true
    ttsPulse = 0.55
  }
  function ttsBoundary(strength = 0.8) {
    if (!ttsActive) return
    ttsPulse = Math.min(1, Math.max(ttsPulse, strength))
  }
  function ttsEnd() {
    ttsActive = false
    ttsPulse = 0
  }

  function setSimulated(level) {
    simLevel = Math.max(0, Math.min(1, Number(level) || 0))
  }

  function stepFallback(dt, t, sensitivity = 1) {
    if (simLevel > 0.005) {
      const e = simLevel * sensitivity
      const w1 = 0.5 + 0.5 * Math.sin(t * 9.5)
      const w2 = 0.5 + 0.5 * Math.sin(t * 15.2 + 1.1)
      const w3 = 0.5 + 0.5 * Math.cos(t * 23.1 + 0.4)
      for (let i = 0; i < binsOut; i++) {
        state.spectrum[i] = Math.min(1, e * (0.35 + 0.65 * Math.abs(Math.sin(t * (5.5 + i * 0.65) + i * 0.55))))
      }
      return applySample({
        rms: Math.min(1, e * (0.55 + 0.45 * w1)),
        low: Math.min(1, e * (0.45 + 0.55 * w1)),
        mid: Math.min(1, e * (0.40 + 0.60 * w2)),
        high: Math.min(1, e * (0.30 + 0.70 * w3)),
        source: 'sim'
      }, dt)
    }
    if (ttsActive) {
      // Decay strictly between actual utterance onboundary events (never a fake loop after playback ends)
      ttsPulse = Math.max(0.14, ttsPulse - dt * 2.4)
      const e = Math.min(1, ttsPulse * sensitivity)
      for (let i = 0; i < binsOut; i++) {
        const band = e * (0.35 + 0.65 * Math.abs(Math.sin(t * (6.2 + i * 0.45) + i * 0.7)))
        state.spectrum[i] = state.spectrum[i] * 0.5 + band * 0.5
      }
      return applySample({
        rms: e,
        low: e * 0.85,
        mid: e * 0.95,
        high: e * 0.65,
        source: 'tts'
      }, dt)
    }
    // If an external IPC packet arrived recently, decay gently if silent
    if (prevSample && Date.now() - prevSample < 140) return state
    for (let i = 0; i < binsOut; i++) state.spectrum[i] *= Math.exp(-9 * Math.min(0.1, dt))
    return applySample({ rms: 0, low: 0, mid: 0, high: 0, source: 'none' }, dt)
  }

  function toPacket() {
    return {
      source: state.source,
      rms: +state.rms.toFixed(3),
      energy: +state.energy.toFixed(3),
      low: +state.low.toFixed(3),
      mid: +state.mid.toFixed(3),
      high: +state.high.toFixed(3),
      transient: +state.transient.toFixed(3),
      active: state.active,
      spectrum: Array.from(state.spectrum, v => +v.toFixed(3))
    }
  }

  return {
    state,
    extractFromAnalyser,
    applySample,
    ingestPacket,
    ttsStart,
    ttsBoundary,
    ttsEnd,
    setSimulated,
    stepFallback,
    toPacket
  }
}

const ARISE_AUDIO_FX = { createAudioReactive }

if (typeof module !== 'undefined' && module.exports) module.exports = ARISE_AUDIO_FX
if (typeof window !== 'undefined') window.AriseAudioFx = ARISE_AUDIO_FX
