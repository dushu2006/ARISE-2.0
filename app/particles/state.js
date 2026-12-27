'use strict'

// Event-driven concurrent state controller for the ARISE particle entity.
// Handles simultaneous operations (e.g., speaking while executing a background
// task) with smooth exponential weight interpolation and interruptible pulses.
const ARISE_STATES = [
  'idle',
  'wake',
  'listening',
  'thinking',
  'planning',
  'speaking',
  'executing',
  'monitoring',
  'recovery',
  'completed',
  'error',
  'waiting',
  'sleeping'
]

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function createStateHub() {
  const active = {
    listening: false,
    recognizing: false,
    thinking: false,
    planning: false,
    executing: false,
    monitoring: false,
    speaking: false,
    waiting: false,
    muted: false,
    sleeping: false,
    visible: true,
    progress: -1 // < 0 means indeterminate execution
  }

  // Smoothly blended state weights [0..1]
  const weights = {
    idle: 1,
    listening: 0,
    thinking: 0,
    planning: 0,
    speaking: 0,
    executing: 0,
    monitoring: 0,
    recovery: 0,
    waiting: 0,
    sleeping: 0
  }

  // Instant transient pulses (decay smoothly, never block state changes)
  const pulses = {
    wake: 0,
    completed: 0,
    error: 0,
    recovery: 0
  }

  // Optional manual override used strictly by the development preview panel
  let override = null
  const listeners = new Set()

  function notify() {
    const snap = getSnapshot()
    for (const cb of listeners) cb(snap)
  }

  function triggerPulse(name, strength = 1) {
    if (!Object.hasOwn(pulses, name)) return
    pulses[name] = Math.min(1.4, Math.max(pulses[name], strength))
    notify()
  }

  function applyEvent(type, payload = {}) {
    switch (type) {
      case 'wake':
        active.sleeping = false
        triggerPulse('wake', 1.2)
        break
      case 'mic': {
        const mode = String(payload.mode || payload || 'off')
        active.listening = ['starting', 'command', 'whisper', 'live', 'connecting'].includes(mode)
        active.recognizing = mode === 'transcribing'
        if (mode === 'off' && active.muted) active.sleeping = true
        else if (active.listening || active.recognizing) active.sleeping = false
        break
      }
      case 'taskState': {
        const status = payload.status
        if (status === 'planning') {
          active.planning = true
          active.thinking = false
        } else if (status === 'recovery') {
          triggerPulse('recovery', 1.2)
        } else if (status === 'running') {
          active.thinking = false
          active.planning = false
          active.executing = true
          active.monitoring = false
          if (typeof payload.progress === 'number' && Number.isFinite(payload.progress)) {
            active.progress = clamp01(payload.progress)
          }
        } else if (status === 'watching') {
          // Distinct from executing: ARISE is waiting on an external
          // genuine signal (download, file, process, generation), not
          // actively driving the desktop.
          active.thinking = false
          active.planning = false
          active.executing = false
          active.monitoring = true
        } else if (status === 'approval') {
          active.waiting = true
          active.thinking = false
          active.planning = false
        } else if (status === 'completed') {
          active.thinking = false
          active.planning = false
          active.executing = false
          active.monitoring = false
          active.waiting = false
          active.progress = -1
          triggerPulse('completed', 1.15)
        } else if (status === 'failed' || status === 'partial' || status === 'unconfirmed') {
          active.thinking = false
          active.planning = false
          active.executing = false
          active.monitoring = false
          active.waiting = false
          active.progress = -1
          triggerPulse('error', 1.0)
        } else if (status === 'cancelled') {
          active.thinking = false
          active.planning = false
          active.executing = false
          active.monitoring = false
          active.waiting = false
          active.progress = -1
        }
        break
      }
      case 'monitoring':
        active.monitoring = !!payload.on
        break
      case 'recovery':
        triggerPulse('recovery', 1.2)
        break
      case 'jobs': {
        const count = Number(payload.count ?? 0)
        const pendingApproval = !!payload.waiting
        const planning = !!payload.thinking
        if (payload.planning !== undefined) active.planning = !!payload.planning
        if (payload.watching !== undefined) active.monitoring = !!payload.watching
        active.executing = count > 0 && !planning && !pendingApproval && !active.monitoring && !active.planning
        active.thinking = planning && !active.planning
        active.waiting = pendingApproval
        if (typeof payload.progress === 'number' && Number.isFinite(payload.progress)) {
          active.progress = clamp01(payload.progress)
        } else if (count === 0) {
          active.progress = -1
        }
        break
      }
      case 'speaking':
        active.speaking = !!payload.on
        if (active.speaking) active.sleeping = false
        break
      case 'muted':
        active.muted = !!payload.on
        active.sleeping = active.muted && !active.speaking && !active.executing && !active.listening
        break
      case 'sleeping':
        active.sleeping = !!payload.on
        break
      case 'visible':
        active.visible = !!payload.on
        break
      case 'interrupted':
      case 'stop':
        active.thinking = false
        active.planning = false
        active.executing = false
        active.monitoring = false
        active.waiting = false
        active.speaking = false
        active.recognizing = false
        active.progress = -1
        break
      default:
        break
    }
    notify()
  }

  function setOverride(next) {
    // next: null | { states: ['speaking', 'executing'], progress?: number }
    override = next ? {
      states: new Set(Array.isArray(next.states) ? next.states : [next]),
      progress: typeof next.progress === 'number' ? clamp01(next.progress) : -1
    } : null
    if (override) {
      if (override.states.has('wake')) pulses.wake = 1.25
      if (override.states.has('completed')) pulses.completed = 1.2
      if (override.states.has('error')) pulses.error = 1.05
      if (override.states.has('recovery')) pulses.recovery = 1.2
    }
    notify()
  }

  function targetWeights() {
    const src = override ? {
      listening: override.states.has('listening') || override.states.has('wake'),
      recognizing: false,
      thinking: override.states.has('thinking'),
      planning: override.states.has('planning'),
      executing: override.states.has('executing'),
      monitoring: override.states.has('monitoring'),
      speaking: override.states.has('speaking'),
      waiting: override.states.has('waiting'),
      sleeping: override.states.has('sleeping'),
      muted: override.states.has('sleeping')
    } : active

    const t = {
      idle: 0,
      listening: 0,
      thinking: 0,
      planning: 0,
      speaking: 0,
      executing: 0,
      monitoring: 0,
      recovery: 0,
      waiting: 0,
      sleeping: 0
    }

    // Priority & concurrent composite blending rules:
    // Speaking takes primary shape while executing can remain layered as internal directional streams.
    if (src.speaking) {
      t.speaking = 1
      if (src.executing) t.executing = 0.42
      if (src.monitoring) t.monitoring = 0.5
      if (src.listening) t.listening = 0.18
      return t
    }
    if (src.waiting) {
      t.waiting = 1
      if (src.executing) t.executing = 0.25
      return t
    }
    if (src.planning) {
      // Planning is its own state (decomposition/replanning), distinct
      // from thinking (recognition/model inference).
      t.planning = 1
      if (src.executing) t.executing = 0.3
      if (src.listening) t.listening = 0.2
      return t
    }
    if (src.thinking || src.recognizing) {
      t.thinking = 1
      if (src.executing) t.executing = 0.35
      if (src.listening) t.listening = 0.22
      return t
    }
    if (src.listening) {
      t.listening = 1
      if (src.executing) t.executing = 0.45
      if (src.monitoring) t.monitoring = 0.4
      return t
    }
    if (src.monitoring) {
      // Watchers run alongside other work: monitoring can layer under
      // executing, but it is its own primary state when alone.
      t.monitoring = 1
      if (src.executing) t.executing = 0.45
      return t
    }
    if (src.executing) {
      t.executing = 1
      return t
    }
    if (src.sleeping || (src.muted && !src.speaking)) {
      t.sleeping = 1
      return t
    }
    t.idle = 1
    return t
  }

  function primaryState() {
    if (pulses.error > 0.25) return 'error'
    if (pulses.wake > 0.35) return 'wake'
    if (pulses.completed > 0.30) return 'completed'
    const t = targetWeights()
    if ((pulses.recovery || 0) > 0.6 && t.speaking < 0.5) return 'recovery'
    let best = 'idle'
    let max = -1
    for (const [k, v] of Object.entries(t)) {
      if (v > max) {
        max = v
        best = k
      }
    }
    return best
  }

  // Advance smooth state weights and transient pulses by dt seconds.
  // Interruptible: immediately redirects toward new targets from current weights.
  function step(dt, speed = 1) {
    const clampedDt = Math.min(0.1, Math.max(0.001, dt))
    const target = targetWeights()
    const rate = Math.max(1.5, 6.2 * speed)
    const alpha = 1 - Math.exp(-rate * clampedDt)
    for (const k of Object.keys(weights)) {
      weights[k] += (target[k] - weights[k]) * alpha
      if (weights[k] < 0.001 && target[k] === 0) weights[k] = 0
    }
    pulses.wake = Math.max(0, pulses.wake - clampedDt * 1.45)
    pulses.completed = Math.max(0, pulses.completed - clampedDt * 0.92)
    pulses.error = Math.max(0, pulses.error - clampedDt * 1.35)
    pulses.recovery = Math.max(0, pulses.recovery - clampedDt * 0.45)
    // Recovery is an overlay weight driven by its pulse, layered over any
    // primary state (the engine folds it into executing streams).
    const recoveryTarget = pulses.recovery > 0.2 ? 0.75 : 0
    weights.recovery += (recoveryTarget - weights.recovery) * alpha
    if (weights.recovery < 0.001 && recoveryTarget === 0) weights.recovery = 0
    return {
      weights,
      pulses,
      primary: primaryState(),
      progress: override ? override.progress : active.progress
    }
  }

  function getSnapshot() {
    return {
      active: { ...active },
      weights: { ...weights },
      pulses: { ...pulses },
      primary: primaryState(),
      progress: override ? override.progress : active.progress,
      override: override ? [...override.states] : null
    }
  }

  return {
    states: ARISE_STATES,
    applyEvent,
    triggerPulse,
    setOverride,
    step,
    getSnapshot,
    subscribe(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    }
  }
}

const ARISE_PARTICLE_STATE = { ARISE_STATES, createStateHub }

if (typeof module !== 'undefined' && module.exports) module.exports = ARISE_PARTICLE_STATE
if (typeof window !== 'undefined') window.AriseParticleState = ARISE_PARTICLE_STATE
