'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Perf } = require('../app/perf')

const wait = ms => new Promise(r => setTimeout(r, ms))

test('Trace segments convert stage timestamps into per-leg samples', async () => {
  const perf = new Perf()
  perf.beginTrace('t1', { source: 'direct' })
  await wait(5)
  assert.equal(perf.stage('t1', 'routed'), true)
  await wait(5)
  perf.stage('t1', 'planned')
  await wait(5)
  perf.stage('t1', 'spoken')
  perf.stage('t1', 'complete')
  const done = perf.endTrace('t1')
  assert.ok(done)
  assert.equal(done.id, 't1')
  assert.deepEqual(Object.keys(done.segments), ['routed', 'planned', 'spoken', 'complete'])
  for (const v of Object.values(done.segments)) assert.ok(v >= 0 && Number.isFinite(v))
  const sum = Object.values(done.segments).reduce((a, b) => a + b, 0)
  assert.ok(done.total >= sum - 2 && done.total < 5000)
  // Segment samples feed the existing percentile reporting.
  assert.equal(perf.stats('trace:planned').n, 1)
  assert.equal(perf.stats('trace:routed').n, 1)
})

test('Duplicate stage keeps the first timestamp; unknown traces are safe', async () => {
  const perf = new Perf()
  assert.equal(perf.stage('nope', 'routed'), false)
  assert.equal(perf.endTrace('nope'), null)
  perf.beginTrace('t2')
  perf.stage('t2', 'routed')
  const first = perf.activeTraces.get('t2').stages.get('routed')
  await wait(10)
  perf.stage('t2', 'routed') // no-op: first wins
  assert.equal(perf.activeTraces.get('t2').stages.get('routed'), first)
  perf.stage('t2', 'complete')
  perf.endTrace('t2')
  assert.equal(perf.endTrace('t2'), null) // already ended
})

test('snapshotFull reports stages, recent traces (capped), and active count', () => {
  const perf = new Perf()
  for (let i = 0; i < 30; i++) {
    perf.beginTrace('x' + i)
    perf.stage('x' + i, 'complete')
    perf.endTrace('x' + i)
  }
  perf.beginTrace('pending')
  const full = perf.snapshotFull() // snapshot() stays an array for existing consumers
  assert.ok(Array.isArray(perf.snapshot()))
  assert.equal(full.traces.length, 25)
  assert.equal(full.active, 1)
  assert.ok(full.stages.some(s => s.stage === 'trace:complete'))
  perf.clear()
  assert.equal(perf.snapshotFull().traces.length, 0)
  assert.equal(perf.snapshotFull().active, 0)
})

test('Runtime completes a trace with routed/planned/complete segments', async () => {
  const { Runtime } = require('../app/runtime')
  const { defaults } = require('../app/store')
  const rt = new Runtime({
    store: {
      settings: () => ({ ...defaults, learn: false, history: false }),
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null, skills: () => [], set: () => {}, learn: () => {}
    },
    win: { target: () => null, userInput: () => false },
    emit: () => {},
    ask: async () => true
  })
  const result = await rt.run('stay silent for 10 minutes')
  assert.match(result, /Silent/)
  const traces = rt.perf.traces()
  assert.equal(traces.length, 1)
  assert.ok('routed' in traces[0].segments)
  assert.ok('planned' in traces[0].segments)
  assert.ok('verified' in traces[0].segments)
  assert.ok('complete' in traces[0].segments)
  assert.ok(traces[0].total >= 0)
})
