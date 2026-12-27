'use strict'
// Capability-scoped provider circuit breakers.
//
// Health is tracked per (provider, endpoint, model, capability, credential
// index), never per profile as a whole: a vision outage (for example an
// HTTP 503 while NVIDIA's content safety screening is unavailable) must not
// disable text conversation on the same profile, and a bad API key must not
// be mistaken for a service outage. Each breaker is a classic
// closed -> open -> half-open machine with bounded recovery probes:
//
//   closed:    requests flow; consecutive failures are counted.
//              At `threshold` consecutive failures the breaker opens.
//   open:      requests fail fast until the cooldown expires (Retry-After
//              when the provider sends one, otherwise exponential backoff
//              from `cooldownMs`, capped at `maxCooldownMs`).
//   half-open: after the cooldown, at most `halfOpenProbes` trial requests
//              are admitted. One success fully closes the breaker; one
//              failure re-opens it with a longer cooldown.

const CAPABILITIES = [
  'conversation', // ordinary chat replies
  'planning', // structured plan generation
  'vision', // image understanding
  'tool-calling', // function/tool calling reliability
  'speech-recognition', // STT
  'speech-synthesis', // TTS (/audio/speech)
  'live-audio' // Gemini Live / Realtime sessions
]

function breakerKey(profile, capability = 'conversation', credentialIndex = 0) {
  return [
    String(profile?.provider || ''),
    String(profile?.url || '').replace(/\/+$/, ''),
    String(profile?.model || ''),
    String(capability || 'conversation'),
    String(credentialIndex || 0)
  ].join('|')
}

class CircuitBreaker {
  constructor({
    threshold = 3,
    cooldownMs = 60000,
    maxCooldownMs = 900000,
    halfOpenProbes = 1,
    now = () => Date.now()
  } = {}) {
    this.threshold = Math.max(1, threshold)
    this.cooldownMs = Math.max(1000, cooldownMs)
    this.maxCooldownMs = Math.max(this.cooldownMs, maxCooldownMs)
    this.halfOpenProbes = Math.max(1, halfOpenProbes)
    this.now = now
    this.failures = 0
    this.state = 'closed'
    this.openUntil = 0
    this.backoffLevel = 0
    this.probesInFlight = 0
  }
  cooldownFor(retryAfterMs) {
    const backoff = Math.min(this.maxCooldownMs, this.cooldownMs * 2 ** this.backoffLevel)
    const asked = Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : 0
    return Math.min(this.maxCooldownMs, Math.max(backoff, asked))
  }
  refresh() {
    if (this.state === 'open' && this.now() >= this.openUntil) {
      this.state = 'half-open'
      this.probesInFlight = 0
    }
    return this.state
  }
  // Peek without consuming a half-open probe.
  available() {
    const state = this.refresh()
    if (state === 'closed') return true
    if (state === 'open') return false
    return this.probesInFlight < this.halfOpenProbes
  }
  // Admit (and account) one request. Returns false when the caller must not
  // touch the network for this breaker right now.
  acquire() {
    const state = this.refresh()
    if (state === 'open') return false
    if (state === 'half-open') {
      if (this.probesInFlight >= this.halfOpenProbes) return false
      this.probesInFlight++
    }
    return true
  }
  recordSuccess() {
    this.failures = 0
    this.backoffLevel = 0
    this.state = 'closed'
    this.openUntil = 0
    this.probesInFlight = 0
  }
  recordFailure(retryAfterMs) {
    const state = this.refresh()
    this.probesInFlight = Math.max(0, this.probesInFlight - 1)
    this.failures++
    if (state === 'half-open') {
      // Failed recovery probe: re-open with a longer, bounded cooldown.
      this.backoffLevel++
      this.state = 'open'
      this.openUntil = this.now() + this.cooldownFor(retryAfterMs)
      return
    }
    if (this.failures >= this.threshold) {
      this.state = 'open'
      this.openUntil = this.now() + this.cooldownFor(retryAfterMs)
    }
  }
  retryAfterMs() {
    if (this.refresh() !== 'open') return 0
    return Math.max(0, this.openUntil - this.now())
  }
  status() {
    return {
      state: this.refresh(),
      failures: this.failures,
      threshold: this.threshold,
      retryAfterMs: this.retryAfterMs(),
      probesInFlight: this.probesInFlight
    }
  }
}

class BreakerRegistry {
  constructor(options = {}) {
    this.options = options
    this.breakers = new Map()
  }
  forKey(key) {
    let breaker = this.breakers.get(key)
    if (!breaker) {
      breaker = new CircuitBreaker(this.options)
      this.breakers.set(key, breaker)
    }
    return breaker
  }
  forProfile(profile, capability, credentialIndex = 0) {
    return this.forKey(breakerKey(profile, capability, credentialIndex))
  }
  available(profile, capability, credentialIndex = 0) {
    return this.forProfile(profile, capability, credentialIndex).available()
  }
  // Soonest moment any breaker for this capability becomes admissible again.
  retryAfterMs(profiles, capability) {
    let soonest = Infinity
    for (const p of profiles || [])
      for (let i = 0; i < Math.max(1, (p.keys || []).length); i++) {
        const breaker = this.forProfile(p, capability, i)
        if (breaker.available()) return 0
        soonest = Math.min(soonest, breaker.retryAfterMs())
      }
    return Number.isFinite(soonest) ? soonest : 0
  }
  snapshot(profiles, capabilities = CAPABILITIES) {
    const rows = []
    for (const p of profiles || [])
      for (const capability of capabilities)
        for (let i = 0; i < Math.max(1, (p.keys || []).length); i++) {
          const key = breakerKey(p, capability, i)
          const breaker = this.breakers.get(key)
          if (breaker && breaker.status().state !== 'closed')
            rows.push({
              key,
              provider: p.provider,
              model: p.model,
              capability,
              credential: i,
              ...breaker.status()
            })
        }
    return rows
  }
  clear() {
    this.breakers.clear()
  }
}

module.exports = {
  CAPABILITIES,
  CircuitBreaker,
  BreakerRegistry,
  breakerKey
}
