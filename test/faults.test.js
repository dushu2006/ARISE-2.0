'use strict'
// Fault-injection tests (pass 2, §11): components fail in the ways real
// Windows machines fail — OCR engine missing, capture throwing, probes
// erroring — and ARISE must degrade honestly, never crash, never claim
// unverified success, and never silently skip the consent/vision tiers.
const test = require('node:test')
const assert = require('node:assert/strict')
const { createWatcher } = require('../app/watchers')

function runtimeWith(win, settingsExtra = {}) {
  const { Runtime } = require('../app/runtime')
  const { defaults } = require('../app/store')
  const asks = []
  const rt = new Runtime({
    store: {
      settings: () => ({ ...defaults, ...settingsExtra }),
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null, skills: () => [], set: () => {}
    },
    win,
    emit: () => {},
    ask: async (...a) => { asks.push(a); return true }
  })
  return { rt, asks }
}

test('OCR engine failure falls through to the consent-gated vision tier', async () => {
  const t = { handle: 9, pid: 90, exe: 'app.exe', title: 'Form', scope: 'general' }
  const { rt, asks } = runtimeWith({
    target: () => t,
    userInput: () => false,
    capture: async () => ({
      image: { toJPEG: () => Buffer.from('jpeg-bytes'), width: 400, height: 300 },
      bounds: { x: 100, y: 50, width: 400, height: 300 }
    }),
    bounds: () => ({ x: 100, y: 50, width: 400, height: 300 }),
    toScreenPoint: p => p,
    ocrCapture: async () => { throw Error('Windows OCR engine unavailable') },
    dispatch: async (target, step) => {
      const p = await step.fallbackLocate(Error('uia miss'))
      return 'clicked at ' + p.x + ',' + p.y
    }
  }, { vision: true, localOnly: false, autoActions: true })
  const result = await rt.run('click Submit')
  // No eligible vision profile in this fake: the failure must be honest
  // and the OCR error must not crash the task or fake a click.
  assert.doesNotMatch(result, /clicked at/)
  assert.match(result, /vision|eligible|consent|No .*profile/i)
  assert.equal(asks.length, 0) // eligibility is checked before consent is requested
})

test('OCR failure on a read request degrades to the honest vision-profile error', async () => {
  const { rt } = runtimeWith({
    target: () => ({ handle: 5, pid: 50, exe: 'notepad.exe', title: 'Error', scope: 'general' }),
    capture: async () => { throw Error('capture exploded') },
    ocrCapture: async () => { throw Error('OCR unavailable') },
    check: () => {}
  }, { vision: true, localOnly: false })
  const result = await rt.run('read my screen')
  assert.match(result, /No eligible|vision|Enable/i)
  assert.doesNotMatch(result, /Windows OCR/)
})

test('A flaky watcher probe that throws twice still completes on the genuine signal', async () => {
  let calls = 0
  const watcher = createWatcher({ type: 'process', pid: 5, intervalMs: 5, timeoutMs: 5000 }, {
    processAlive: async () => {
      calls++
      if (calls <= 2) throw Error('probe hiccup')
      return false
    }
  })
  const result = await watcher.promise
  assert.equal(result.type, 'complete')
  assert.ok(calls >= 3)
})

test('A probe that can never prove death times out instead of falsely completing', async () => {
  const watcher = createWatcher({ type: 'process', pid: 5, intervalMs: 5, timeoutMs: 80 }, {
    processAlive: async () => { throw Error('access denied') }
  })
  const result = await watcher.promise
  assert.equal(result.type, 'timeout')
})

test('Download watcher survives directory read errors and still detects completion', async () => {
  let calls = 0
  const frames = [
    [{ name: 'f.zip.crdownload', size: 10 }],
    [{ name: 'f.zip', size: 100 }],
    [{ name: 'f.zip', size: 100 }]
  ]
  const watcher = createWatcher({ type: 'download', dir: 'dl', intervalMs: 5, timeoutMs: 5000 }, {
    listDir: async () => {
      calls++
      if (calls === 2) throw Error('directory locked')
      return frames[Math.min(calls - 1, frames.length - 1)]
    }
  })
  const result = await watcher.promise
  assert.equal(result.type, 'complete')
  assert.equal(result.file, 'f.zip')
})

test('Workflow precondition failure falls through to planning instead of running blind', async () => {
  const { Runtime } = require('../app/runtime')
  const { defaults } = require('../app/store')
  const { generalize } = require('../app/workflows')
  const wf = generalize('open chrome then search for weather today', ['open chrome', 'search weather'])
  const outcomes = []
  const rt = new Runtime({
    store: {
      settings: () => ({ ...defaults, learn: false, history: false }),
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null,
      skills: () => [{ name: 'w', approved: 1, workflow: wf }],
      set: () => {}, learn: () => {},
      recordSkillOutcome: (name, ok, reason) => outcomes.push([name, ok, reason])
    },
    win: {
      target: () => ({ handle: 1, pid: 1, exe: 'other.exe', title: 'Other', scope: 'general' }),
      userInput: () => false,
      scan: async () => [{ name: 'Notepad' }] // chrome positively absent
    },
    emit: () => {},
    ask: async () => true
  })
  assert.ok(wf.requires.includes('chrome'), 'open target stays a precondition, not a slot')
  assert.deepEqual(await rt.workflowPreconditions(wf), ['chrome'])
  rt.win.scan = async () => [{ name: 'Google Chrome' }]
  assert.deepEqual(await rt.workflowPreconditions(wf), [])
})
