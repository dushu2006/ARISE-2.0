'use strict'
// Pass-3 Phase 11 (simulated tier): repeated commands, repeated failures,
// concurrent load and the active-job guard. Real Windows idle/restart/
// crash behaviour is Gate 2/3 of checks/verify-windows.ps1 — not claimed
// by these tests.
const test = require('node:test')
const assert = require('node:assert/strict')
const { Runtime } = require('../app/runtime')
const { defaults } = require('../app/store')

function runtimeWith(winExtra = {}) {
  const calls = { launch: 0 }
  const settings = { ...defaults, autoActions: true, learn: false, history: false, localOnly: false }
  const rt = new Runtime({
    store: {
      settings: () => settings,
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null, skills: () => [], set: () => {}, learn: () => {}
    },
    win: {
      target: () => ({ handle: 1, pid: 3, exe: 'chrome.exe', title: 'New Tab', scope: 'browser' }),
      userInput: () => false,
      scan: async () => [],
      resolveKnown: async () => null,
      launch: async app => { calls.launch++; return app + ' is open.' },
      ...winExtra
    },
    emit: () => {},
    ask: async () => true,
    external: async () => {}
  })
  return { rt, calls }
}

const tick = () => new Promise(r => setImmediate(r))
async function until(fn, ms = 2000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return true; await tick() }
  return fn()
}

test('25 repeated identical commands all complete and leave no jobs behind', async () => {
  const { rt, calls } = runtimeWith()
  for (let i = 0; i < 25; i++) {
    const result = await rt.run('open paint')
    assert.match(result, /paint is open/)
    assert.equal(rt.jobs.size, 0, 'job leaked after run ' + i)
  }
  assert.equal(calls.launch, 25)
})

test('Repeated launch failures return errors each time without wedging the runtime', async () => {
  const { rt } = runtimeWith({
    launch: async () => { throw Error('boom') }
  })
  for (let i = 0; i < 5; i++) {
    const result = await rt.run('open paint')
    assert.match(result, /boom/)
    assert.equal(rt.jobs.size, 0)
  }
  // And a later good command still works.
  rt.win.launch = async app => app + ' is open.'
  assert.match(await rt.run('open paint'), /paint is open/)
})

test('Eight concurrent jobs run; a ninth is refused as Busy, then all drain', async () => {
  let release
  const gate = new Promise(r => { release = r })
  const { rt } = runtimeWith({
    launch: async app => { await gate; return app + ' is open.' }
  })
  const runs = Array.from({ length: 8 }, () => rt.run('open notepad'))
  assert.ok(await until(() => rt.jobs.size >= 8), 'jobs never registered')
  assert.equal(await rt.run('open notepad'), 'Busy')
  release()
  const results = await Promise.all(runs)
  assert.ok(results.every(r => /notepad is open/.test(r)))
  assert.equal(rt.jobs.size, 0)
})

test('Stop after a storm of commands still responds and drains jobs', async () => {
  const { rt } = runtimeWith()
  for (let i = 0; i < 10; i++) await rt.run('open calculator')
  assert.equal(await rt.run('stop'), 'Stopped.')
  assert.equal(rt.jobs.size, 0)
})
