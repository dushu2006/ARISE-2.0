'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  CircuitBreaker,
  BreakerRegistry,
  breakerKey
} = require('../app/circuit')
const {
  profile,
  complete,
  eligibleProfiles,
  breakers
} = require('../app/ai')

function fakeClock(start = 1_000_000) {
  let now = start
  return {
    now: () => now,
    advance: ms => { now += ms },
    get value() { return now }
  }
}

test('Breaker keys isolate provider, endpoint, model, capability and credential', () => {
  const base = { provider: 'NVIDIA', url: 'https://integrate.api.nvidia.com/v1', model: 'm1' }
  const key = breakerKey(base, 'vision', 0)
  assert.match(key, /NVIDIA/)
  assert.match(key, /vision/)
  assert.notEqual(key, breakerKey(base, 'conversation', 0))
  assert.notEqual(key, breakerKey(base, 'vision', 1))
  assert.notEqual(key, breakerKey({ ...base, model: 'm2' }, 'vision', 0))
  assert.notEqual(key, breakerKey({ ...base, url: 'https://openrouter.ai/api/v1' }, 'vision', 0))
})

test('Closed -> open at threshold, half-open admits one bounded probe, success closes', () => {
  const clock = fakeClock()
  const b = new CircuitBreaker({ threshold: 3, cooldownMs: 1000, maxCooldownMs: 8000, now: clock.now })
  assert.equal(b.acquire(), true)
  b.recordFailure()
  assert.equal(b.status().state, 'closed')
  b.recordFailure(); b.recordFailure()
  assert.equal(b.status().state, 'open')
  assert.equal(b.acquire(), false)
  assert.equal(b.available(), false)
  clock.advance(999)
  assert.equal(b.acquire(), false)
  clock.advance(1)
  assert.equal(b.status().state, 'half-open')
  assert.equal(b.acquire(), true)
  assert.equal(b.acquire(), false) // second concurrent probe refused
  b.recordSuccess()
  assert.equal(b.status().state, 'closed')
  assert.equal(b.status().failures, 0)
  assert.equal(b.acquire(), true)
})

test('Failed half-open probe re-opens with a longer bounded cooldown', () => {
  const clock = fakeClock()
  const b = new CircuitBreaker({ threshold: 1, cooldownMs: 1000, maxCooldownMs: 8000, now: clock.now })
  b.recordFailure()
  assert.equal(b.status().state, 'open')
  clock.advance(1000)
  assert.equal(b.acquire(), true)
  b.recordFailure()
  assert.equal(b.status().state, 'open')
  clock.advance(1000)
  assert.equal(b.acquire(), false) // doubled cooldown (2000ms) not yet elapsed
  clock.advance(1000)
  assert.equal(b.acquire(), true)
  b.recordFailure()
  clock.advance(4000)
  assert.equal(b.acquire(), true) // 4000ms level reached
  b.recordFailure()
  clock.advance(7999)
  assert.equal(b.acquire(), false)
  clock.advance(1)
  assert.equal(b.acquire(), true) // capped at maxCooldownMs 8000, not 16000
})

test('Retry-After overrides the backoff cooldown (bounded by the cap)', () => {
  const clock = fakeClock()
  const b = new CircuitBreaker({ threshold: 1, cooldownMs: 1000, maxCooldownMs: 9000, now: clock.now })
  b.recordFailure(5000)
  assert.equal(b.retryAfterMs(), 5000)
  clock.advance(4999)
  assert.equal(b.acquire(), false)
  clock.advance(1)
  assert.equal(b.acquire(), true)
  b.recordFailure(60000)
  assert.equal(b.retryAfterMs(), 9000) // capped
})

test('Registry keeps vision and conversation health independent on one profile', () => {
  const registry = new BreakerRegistry({ threshold: 2, cooldownMs: 1000 })
  const p = { provider: 'NVIDIA', url: 'https://integrate.api.nvidia.com/v1', model: 'omni', keys: ['k1', 'k2'] }
  registry.forProfile(p, 'vision', 0).recordFailure()
  registry.forProfile(p, 'vision', 0).recordFailure()
  assert.equal(registry.available(p, 'vision', 0), false)
  assert.equal(registry.available(p, 'vision', 1), true) // credential scope
  assert.equal(registry.available(p, 'conversation', 0), true)
  assert.equal(registry.available(p, 'speech-synthesis', 0), true)
  const rows = registry.snapshot([p])
  assert.ok(rows.some(r => r.capability === 'vision' && r.state === 'open'))
  assert.ok(!rows.some(r => r.capability === 'conversation'))
})

test('allowFallback=false genuinely returns only the first eligible profile', () => {
  breakers.clear()
  const profiles = [
    { id: 'a', provider: 'Custom', url: 'http://127.0.0.1:9101/v1', model: 'ma', keys: ['k'], vision: true },
    { id: 'b', provider: 'Custom', url: 'http://127.0.0.1:9102/v1', model: 'mb', keys: ['k'], vision: true }
  ]
  // Open a's conversation breaker: with fallback off, eligibility must
  // still be [a] only (complete() fails fast rather than switching).
  const b = breakers.forProfile(profiles[0], 'conversation', 0)
  b.recordFailure(); b.recordFailure(); b.recordFailure()
  try {
    assert.deepEqual(eligibleProfiles({ profiles, localOnly: false, allowFallback: false }, false).map(p => p.id), ['a'])
    assert.deepEqual(eligibleProfiles({ profiles, localOnly: false, allowFallback: true }, false).map(p => p.id), ['b'])
    assert.deepEqual(eligibleProfiles({ profiles, localOnly: false, allowFallback: true }, { capability: 'vision' }).map(p => p.id), ['a', 'b'])
  } finally {
    breakers.clear()
  }
})

function localProfile(model, keys, extra = {}) {
  return profile({
    provider: 'Custom',
    url: 'http://127.0.0.1:9131/v1',
    model,
    keys: keys.join('\n'),
    ...extra
  })
}
const signal = () => new AbortController().signal
const messages = [{ role: 'user', content: 'hi' }]

async function withFetch(plan, fn) {
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), auth: options?.headers?.Authorization })
    return plan(calls.length, options)
  }
  try {
    return await fn(calls)
  } finally {
    globalThis.fetch = original
  }
}
const okJson = () => Response.json({ choices: [{ message: { content: 'fine' } }] })
const errStatus = (status, headers = {}) => () => new Response(
  JSON.stringify({ error: { message: 'provider says no' } }), { status, headers })

test('complete(): a 503 outage does not rotate through credentials', async () => {
  breakers.clear()
  const p = localProfile('svc-503', ['k1', 'k2', 'k3'])
  await withFetch(errStatus(503), async calls => {
    await assert.rejects(complete({ profiles: [p], localOnly: true, allowFallback: false }, messages, signal()),
      /503/)
    assert.equal(calls.length, 1)
  })
  breakers.clear()
})

test('complete(): a 401 rotates credentials (credential-scoped failure)', async () => {
  breakers.clear()
  const p = localProfile('svc-401', ['bad', 'good'])
  await withFetch((n, options) => n === 1 ? errStatus(401)() : okJson(), async calls => {
    const text = await complete({ profiles: [p], localOnly: true, allowFallback: false }, messages, signal())
    assert.equal(text, 'fine')
    assert.equal(calls.length, 2)
    assert.equal(calls[0].auth, 'Bearer bad')
    assert.equal(calls[1].auth, 'Bearer good')
  })
  breakers.clear()
})

test('complete(): a 429 rotates credentials but records per-credential health', async () => {
  breakers.clear()
  const p = localProfile('svc-429', ['limited', 'fresh'])
  await withFetch((n, options) => n === 1 ? errStatus(429, { 'Retry-After': '5' })() : okJson(), async calls => {
    const text = await complete({ profiles: [p], localOnly: true, allowFallback: false }, messages, signal())
    assert.equal(text, 'fine')
    assert.equal(calls.length, 2)
    assert.equal(breakers.forProfile(p, 'conversation', 0).status().failures, 1)
    assert.equal(breakers.forProfile(p, 'conversation', 1).status().failures, 0)
  })
  breakers.clear()
})

test('complete(): fallback disabled never calls the second provider; enabled does', async () => {
  breakers.clear()
  const first = localProfile('first-503', ['k'])
  const second = localProfile('second-ok', ['k'])
  profiles: {
    // distinct breaker keys come from distinct models, both loopback
  }
  await withFetch((n, options) => {
    const body = JSON.parse(options.body)
    return body.model === 'first-503' ? errStatus(503)() : okJson()
  }, async calls => {
    await assert.rejects(complete(
      { profiles: [first, second], localOnly: true, allowFallback: false }, messages, signal()), /503/)
    assert.equal(calls.length, 1)
    breakers.clear()
    calls.length = 0
    const text = await complete(
      { profiles: [first, second], localOnly: true, allowFallback: true }, messages, signal())
    assert.equal(text, 'fine')
    assert.equal(calls.length, 2)
  })
  breakers.clear()
})

test('complete(): breaker opens after threshold failures and then fails fast without network', async () => {
  breakers.clear()
  const p = localProfile('svc-flaky', ['k'])
  await withFetch(errStatus(503, { 'Retry-After': '30' }), async calls => {
    for (let i = 0; i < 3; i++)
      await assert.rejects(complete({ profiles: [p], localOnly: true, allowFallback: false }, messages, signal()), /503/)
    assert.equal(calls.length, 3)
    await assert.rejects(complete({ profiles: [p], localOnly: true, allowFallback: false }, messages, signal()),
      /circuit breaker is open/)
    assert.equal(calls.length, 3) // fail-fast: no network attempt
  })
  breakers.clear()
})

test('complete(): vision failures do not block conversation on the same profile', async () => {
  breakers.clear()
  const p = localProfile('omni-vision', ['k'], { vision: true })
  const breaker = breakers.forProfile(p, 'vision', 0)
  breaker.recordFailure(); breaker.recordFailure(); breaker.recordFailure()
  await withFetch(() => okJson(), async calls => {
    const text = await complete({ profiles: [p], localOnly: true, allowFallback: false }, messages, signal())
    assert.equal(text, 'fine')
    assert.equal(calls.length, 1)
    await assert.rejects(complete({ profiles: [p], localOnly: true, allowFallback: false },
      messages, signal(), { image: 'AAAA' }), /circuit breaker is open|vision-capable/)
    assert.equal(calls.length, 1) // vision path never hit the network
  })
  breakers.clear()
})
