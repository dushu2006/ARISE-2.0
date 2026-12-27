'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { PlanExecutor, validateGraph } = require('../app/engine')
const {
  forAction,
  alternativesFor,
  isRetrySafe,
  isBackgroundCapable
} = require('../app/capabilities')

test('Capability registry describes purpose, safety and alternatives', () => {
  assert.equal(forAction('open').capability, 'launch-app')
  assert.equal(forAction('message').retrySafe, false)
  assert.equal(forAction('message').permission, 'review')
  assert.equal(isBackgroundCapable('vision'), true)
  assert.equal(isBackgroundCapable('type'), false)
  assert.ok(alternativesFor('click').includes('vision-locate'))
  assert.ok(alternativesFor('open').includes('restore-window'))
  assert.equal(isRetrySafe('system', { action: 'system', value: { delta: 5 } }), false)
  assert.equal(isRetrySafe('screenshot', { action: 'screenshot' }), true)
  assert.equal(forAction('nonexistent-action'), null)
})

test('Graph validation rejects cycles, self-deps and unknown dependencies', () => {
  assert.throws(() => validateGraph([
    { id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }
  ]), /cycle/)
  assert.throws(() => validateGraph([{ id: 'a', dependsOn: ['a'] }]), /itself/)
  assert.throws(() => validateGraph([{ id: 'a', dependsOn: ['zzz'] }]), /unknown/)
  const { levels } = validateGraph([
    { id: 'a' }, { id: 'b', dependsOn: ['a'] }, { id: 'c' }
  ])
  assert.deepEqual(levels[0].map(s => s.id), ['a', 'c'])
  assert.deepEqual(levels[1].map(s => s.id), ['b'])
})

test('Engine executes dependencies in order and reports results in plan order', async () => {
  const order = []
  const executor = new PlanExecutor({
    execute: async step => {
      order.push(step.id)
      return 'done-' + step.id
    }
  })
  const out = await executor.run([
    { id: 'b', dependsOn: ['a'] },
    { id: 'a' },
    { id: 'c', dependsOn: ['a'] }
  ])
  assert.equal(out.status, 'completed')
  assert.deepEqual(out.results, ['done-b', 'done-a', 'done-c'])
  assert.ok(order.indexOf('a') < order.indexOf('b'))
  assert.ok(order.indexOf('a') < order.indexOf('c'))
})

test('Safe steps retry once; unsafe steps never repeat the primary', async () => {
  let calls = 0
  const safe = new PlanExecutor({
    execute: async () => {
      calls++
      if (calls === 1) throw Error('transient')
      return 'recovered'
    }
  })
  const out = await safe.run([{ id: 'a', retrySafe: true }])
  assert.equal(out.status, 'completed')
  assert.equal(calls, 2)

  calls = 0
  const unsafe = new PlanExecutor({
    execute: async () => {
      calls++
      throw Error('boom')
    }
  })
  const out2 = await unsafe.run([
    { id: 'a', retrySafe: false },
    { id: 'b', dependsOn: ['a'] }
  ])
  assert.equal(calls, 1)
  assert.equal(out2.status, 'failed')
  assert.equal(out2.records[0].status, 'failed')
  assert.equal(out2.records[1].status, 'blocked')
})

test('Failed verification falls through to a declared alternative strategy', async () => {
  const seen = []
  const executor = new PlanExecutor({
    execute: async (step, strategy) => {
      seen.push(strategy)
      return strategy === 'vision-locate' ? 'located visually' : 'primary result'
    },
    verify: (step, result) => result !== 'primary result'
  })
  const out = await executor.run([
    { id: 'a', alternatives: ['vision-locate'] }
  ])
  assert.equal(out.status, 'completed')
  assert.deepEqual(seen, ['primary', 'vision-locate'])
  assert.equal(out.records[0].result, 'located visually')
})

test('Duplicate idempotency keys never execute twice', async () => {
  let calls = 0
  const executor = new PlanExecutor({
    execute: async step => {
      calls++
      return 'sent-once'
    }
  })
  const out = await executor.run([
    { id: 'a', idempotencyKey: 'msg:to:mummy:hello' },
    { id: 'b', dependsOn: ['a'], idempotencyKey: 'msg:to:mummy:hello' }
  ])
  assert.equal(calls, 1)
  assert.equal(out.records[1].status, 'duplicate-skipped')
  assert.equal(out.records[1].result, 'sent-once')
})

test('Cancellation propagates and stops remaining steps', async () => {
  const controller = new AbortController()
  let calls = 0
  const executor = new PlanExecutor({
    execute: async () => {
      calls++
      controller.abort()
      throw Error('aborted')
    }
  })
  const out = await executor.run([
    { id: 'a' },
    { id: 'b', dependsOn: ['a'] },
    { id: 'c' }
  ], { signal: controller.signal })
  assert.equal(out.status, 'cancelled')
  assert.equal(calls, 1)
  assert.notEqual(out.records[1].status, 'completed')
  assert.notEqual(out.records[2].status, 'completed')
})

test('Repeated identical evidence with expected effects halts as no-progress', async () => {
  let calls = 0
  const executor = new PlanExecutor({
    execute: async () => {
      calls++
      return 'same window'
    },
    evidence: () => 'unchanged',
    budgets: { maxNoProgress: 2 }
  })
  const out = await executor.run([
    { id: 'a', expected: 'window changes' },
    { id: 'b', expected: 'window changes' },
    { id: 'c', expected: 'window changes' },
    { id: 'd', expected: 'window changes' }
  ])
  assert.equal(out.status, 'blocked')
  assert.ok(calls < 4, 'engine stopped instead of looping forever, calls=' + calls)
})

test('Background-capable steps run concurrently; foreground steps keep order', async () => {
  const foregroundOrder = []
  const executor = new PlanExecutor({
    concurrency: 3,
    execute: async step => {
      if (step.backgroundCapable) await new Promise(r => setTimeout(r, 70))
      else foregroundOrder.push(step.id)
      return 'ok-' + step.id
    }
  })
  const started = Date.now()
  const out = await executor.run([
    { id: 'bg1', backgroundCapable: true },
    { id: 'fg1' },
    { id: 'bg2', backgroundCapable: true },
    { id: 'fg2' },
    { id: 'bg3', backgroundCapable: true }
  ])
  const elapsed = Date.now() - started
  assert.equal(out.status, 'completed')
  assert.ok(elapsed < 180, 'parallel observers should beat sequential 210ms, took ' + elapsed)
  assert.deepEqual(foregroundOrder, ['fg1', 'fg2'])
})

test('Snapshot resume re-runs only pending retry-safe steps', async () => {
  const executed = []
  const first = new PlanExecutor({
    execute: async step => {
      executed.push(step.id)
      if (step.id === 'b') throw Error('interrupted')
      return 'done-' + step.id
    }
  })
  const initial = await first.run([
    { id: 'a', retrySafe: false, idempotencyKey: 'type:once' },
    { id: 'b', retrySafe: true },
    { id: 'c', retrySafe: false, dependsOn: ['b'] }
  ])
  assert.equal(initial.status, 'failed')
  const snapshot = JSON.parse(JSON.stringify(initial.snapshot))

  executed.length = 0
  const second = new PlanExecutor({
    execute: async step => {
      executed.push(step.id)
      return 'resumed-' + step.id
    }
  })
  const resumed = await second.resume(snapshot)
  assert.deepEqual(executed, ['b']) // a kept completed, c is not blindly repeated
  assert.equal(resumed.records[0].status, 'completed')
  assert.equal(resumed.records[0].result, 'done-a')
  assert.equal(resumed.records[1].result, 'resumed-b')
  assert.equal(resumed.records[2].status, 'needs-review')
})
