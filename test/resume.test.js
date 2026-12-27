'use strict'
// Startup continuation: a plan interrupted mid-run (crash/restart) must be
// resumable from its persisted snapshot — completed steps kept, pending
// retry-safe steps re-run, everything else reported for review.
const test = require('node:test')
const assert = require('node:assert/strict')
const { Runtime } = require('../app/runtime')
const { defaults } = require('../app/store')

function runtimeWith(storeExtra, winExtra = {}) {
  const sets = []
  const externals = []
  const rt = new Runtime({
    store: {
      settings: () => ({ ...defaults, autoActions: true, learn: false, history: false, localOnly: false }),
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null, skills: () => [],
      set: (k, v) => sets.push([k, v]),
      learn: () => {},
      ...storeExtra
    },
    win: {
      target: () => ({ handle: 1, pid: 3, exe: 'calc.exe', title: 'Calculator', scope: 'general' }),
      userInput: () => false,
      scan: async () => [],
      ...winExtra
    },
    emit: () => {},
    ask: async () => true,
    external: async url => { externals.push(url) }
  })
  return { rt, sets, externals }
}

test('resumePendingPlans keeps completed steps and reports non-retry-safe steps', async () => {
  const pending = {
    goal: 'open calculator then search cats',
    steps: [
      { id: 's1', index: 0, action: 'open', command: 'open calculator', capability: 'app-launch', dependsOn: [], retrySafe: false, alternatives: [], status: 'completed', result: 'Calculator is open.', attempts: [{ strategy: 'primary', ok: true }] },
      { id: 's2', index: 1, action: 'search', command: 'search cats', capability: 'web-search', dependsOn: [], retrySafe: true, alternatives: [], status: 'pending', attempts: [] },
      { id: 's3', index: 2, action: 'message', command: 'message bob: done', capability: 'message', dependsOn: [], retrySafe: false, alternatives: [], status: 'pending', attempts: [] }
    ]
  }
  const { rt, sets, externals } = runtimeWith({
    get: (k, d) => k === 'plan:pending' ? pending : d
  }, {
    target: () => ({ handle: 1, pid: 3, exe: 'chrome.exe', title: 'New Tab', scope: 'browser' })
  })
  const text = await rt.resumePendingPlans()
  assert.equal(externals.length, 1) // only the retry-safe pending step ran
  assert.match(externals[0], /cats/)
  assert.match(text, /Resumed/)
  assert.match(text, /not repeated automatically/)
  assert.match(text, /message bob/)
  assert.ok(sets.some(([k, v]) => k === 'plan:pending' && v === null), 'pending snapshot cleared')
})

test('No pending plan is a no-op', async () => {
  const { rt } = runtimeWith({ get: (k, d) => d })
  assert.equal(await rt.resumePendingPlans(), null)
})

test('Mid-run snapshots persist completed steps before a later failure', async () => {
  let calls = 0
  const { rt, sets } = runtimeWith({}, {
    target: () => ({ handle: 1, pid: 3, exe: 'chrome.exe', title: 'New Tab', scope: 'browser' })
  })
  rt.external = async () => {
    calls++
    if (calls >= 2) throw Error('network went away')
  }
  const controller = new AbortController()
  const j = {
    goal: 'search cats then search dogs',
    id: 'job-test',
    signal: controller.signal,
    s: rt.store.settings(),
    target: { handle: 1, pid: 3, exe: 'chrome.exe', title: 'New Tab', scope: 'browser' },
    commands: [], steps: [], unsafe: false, source: 'direct', dynamic: false
  }
  await assert.rejects(rt.sequence(j, ['search cats', 'search dogs'], 'direct'), /network went away/)
  const snapshots = sets.filter(([k, v]) => k === 'plan:pending' && v && Array.isArray(v.steps))
  assert.ok(snapshots.length >= 2, 'expected initial + progress snapshots, got ' + snapshots.length)
  const last = snapshots.at(-1)[1]
  assert.equal(last.steps[0].status, 'completed')
  assert.equal(last.goal, 'search cats then search dogs')
})
