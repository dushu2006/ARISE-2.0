'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { ResourceLocks } = require('../app/locks')
const {
  choosePerception,
  isReadOriented,
  checkFreshness,
  screenChanged,
  imageToDip,
  dipToImage,
  findTextBox,
  regionFractionForDip
} = require('../app/perception')

test('Perception tiers prefer local evidence and put cloud vision last', () => {
  assert.deepEqual(choosePerception({}), ['metadata'])
  assert.deepEqual(choosePerception({ hasUIA: true, ocrAvailable: true, visionEnabled: true }),
    ['metadata', 'uia', 'ocr', 'vision'])
  assert.deepEqual(choosePerception({ ocrAvailable: true }), ['metadata', 'ocr'])
  assert.deepEqual(choosePerception({ needsText: true, visionEnabled: true }), ['metadata', 'vision'])
})

test('Read-oriented questions are recognised; explanation questions are not', () => {
  for (const q of ['read my screen', 'read the error', 'what does this say', 'read the text on the screen'])
    assert.equal(isReadOriented(q), true, q)
  for (const q of ['explain the code on my screen', 'why is this app broken', 'describe what you see'])
    assert.equal(isReadOriented(q), false, q)
})

test('Freshness rejects old captures and captures of another window', () => {
  const cap = { capturedAt: 1000, capturedFor: 42, fingerprint: 'abc' }
  assert.equal(checkFreshness(cap, { now: 2000, maxAgeMs: 10000, expectedHandle: 42 }).fresh, true)
  assert.equal(checkFreshness(cap, { now: 20000, maxAgeMs: 10000, expectedHandle: 42 }).fresh, false)
  assert.match(checkFreshness(cap, { now: 2000, expectedHandle: 7 }).reason, /different window/)
  assert.equal(checkFreshness(null).fresh, false)
  assert.equal(screenChanged({ fingerprint: 'a' }, { fingerprint: 'b' }), true)
  assert.equal(screenChanged({ fingerprint: 'a' }, { fingerprint: 'a' }), false)
  assert.equal(screenChanged({ fingerprint: 'a' }, {}), true)
})

test('Coordinate translation round-trips across a negative-origin second monitor', () => {
  const frame = { bounds: { x: -1920, y: 0, width: 1920, height: 1080 } }
  const dip = imageToDip({ x: 0.5, y: 0.25 }, frame)
  assert.deepEqual(dip, { x: -960, y: 270 })
  const back = dipToImage(dip, frame)
  assert.ok(Math.abs(back.x - 0.5) < 1e-9 && Math.abs(back.y - 0.25) < 1e-9)
  assert.equal(imageToDip({ x: NaN, y: 0 }, frame), null)
})

test('Region fractions clamp a window rect inside its display', () => {
  const region = regionFractionForDip(
    { x: 480, y: 270, width: 960, height: 540 },
    { x: 0, y: 0, width: 1920, height: 1080 })
  assert.deepEqual(region, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
  assert.equal(regionFractionForDip({ x: 5000, y: 0, width: 10, height: 10 },
    { x: 0, y: 0, width: 1920, height: 1080 }), null)
})

test('findTextBox centers unique matches and refuses ambiguity', () => {
  const lines = [
    { text: 'Submit', x: 0.4, y: 0.2, width: 0.2, height: 0.1 },
    { text: 'Cancel', centerX: 0.8, centerY: 0.9 },
    { text: 'Submit now', centerX: 0.1, centerY: 0.5 }
  ]
  assert.deepEqual(findTextBox(lines, 'Cancel'), { x: 0.8, y: 0.9, text: 'Cancel' })
  assert.equal(findTextBox(lines, 'Submit'), null) // two different lines match
  assert.deepEqual(findTextBox([lines[0]], 'submit'), { x: 0.5, y: 0.25, text: 'Submit' })
  assert.equal(findTextBox(lines, 'Missing'), null)
})

test('ResourceLocks are FIFO per key and concurrent across keys', async () => {
  const locks = new ResourceLocks()
  const order = []
  const first = await locks.acquire('app:1')
  const p2 = locks.withLock('app:1', async () => { order.push('second') })
  const p3 = locks.withLock('app:1', async () => { order.push('third') })
  const other = locks.withLock('app:2', async () => { order.push('other-key') })
  await other // different key: does not wait for app:1
  assert.deepEqual(order, ['other-key'])
  first()
  await Promise.all([p2, p3])
  assert.deepEqual(order, ['other-key', 'second', 'third'])
})

test('ResourceLocks honour abort and timeout, and release on throw', async () => {
  const locks = new ResourceLocks()
  const held = await locks.acquire('app:9')
  const controller = new AbortController()
  const waiting = locks.acquire('app:9', { signal: controller.signal })
  controller.abort()
  await assert.rejects(waiting, /Interrupted/)
  await assert.rejects(locks.acquire('app:9', { timeoutMs: 20 }), /Timed out/)
  held()
  await assert.rejects(locks.withLock('app:9', async () => { throw Error('inside') }), /inside/)
  const again = await locks.acquire('app:9', { timeoutMs: 100 })
  again()
  assert.deepEqual(locks.snapshot(), [])
})

function runtimeWith(win, settingsExtra = {}) {
  const { Runtime } = require('../app/runtime')
  const { defaults } = require('../app/store')
  const events = []
  const asks = []
  const rt = new Runtime({
    store: {
      settings: () => ({ ...defaults, ...settingsExtra }),
      chat: () => {},
      history: () => [],
      get: () => [],
      task: () => {},
      skill: () => null,
      skills: () => [],
      set: () => {}
    },
    win,
    emit: (k, v) => events.push([k, v]),
    ask: async (...a) => { asks.push(a); return true }
  })
  return { rt, events, asks }
}

test('Foreground steps defer while the user is typing, then proceed', async () => {
  let calls = 0
  const { rt } = runtimeWith({
    target: () => null,
    userInput: () => ++calls <= 3 ? true : false
  })
  rt.deferPollMs = 5
  rt.deferBudgetMs = 5000
  const job = { id: 't1', goal: 'type hello', signal: new AbortController().signal }
  assert.equal(await rt.deferWhileUserTypes(job), false) // proceeded after a pause
  assert.ok(calls >= 4)
})

test('Foreground steps refuse to compete with a user who never pauses', async () => {
  const { rt } = runtimeWith({
    target: () => null,
    userInput: () => true
  })
  rt.deferPollMs = 5
  rt.deferBudgetMs = 30
  const job = { id: 't2', goal: 'type hello', signal: new AbortController().signal }
  assert.equal(await rt.deferWhileUserTypes(job), true) // still typing -> caller defers
})

test('Read-oriented screen questions are answered by local OCR with no cloud consent', async () => {
  let captures = 0
  const { rt, asks } = runtimeWith({
    target: () => ({ handle: 5, pid: 50, exe: 'notepad.exe', title: 'Error', scope: 'general' }),
    capture: async () => { captures++; throw Error('cloud capture must not happen') },
    ocrCapture: async () => ({ text: 'Error: the file could not be found anywhere', lines: [] }),
    check: () => {}
  }, { vision: true, localOnly: false })
  const result = await rt.run('read my screen')
  assert.match(result, /Windows OCR/)
  assert.match(result, /file could not be found/)
  assert.equal(asks.length, 0)
  assert.equal(captures, 0)
})

test('Non-read screen questions still require a vision profile (no silent OCR substitution)', async () => {
  const { rt } = runtimeWith({
    target: () => ({ handle: 5, pid: 50, exe: 'code.exe', title: 'app.js', scope: 'vscode' }),
    capture: async () => { throw Error('unreachable') },
    ocrCapture: async () => ({ text: 'some code text that is long enough to pass the threshold', lines: [] }),
    check: () => {}
  }, { vision: true, localOnly: false })
  const result = await rt.run('analyze my screen and explain the code')
  assert.match(result, /No eligible vision|Enable a vision/)
  assert.doesNotMatch(result, /Windows OCR/)
})

test('Click location tries local OCR before any cloud vision consent', async () => {
  const t = { handle: 9, pid: 90, exe: 'app.exe', title: 'Form', scope: 'general' }
  const { rt, asks } = runtimeWith({
    target: () => t,
    userInput: () => false,
    capture: async () => ({ image: {}, bounds: { x: 100, y: 50, width: 400, height: 300 } }),
    bounds: () => ({ x: 100, y: 50, width: 400, height: 300 }),
    toScreenPoint: p => p,
    ocrCapture: async () => ({
      text: 'Submit form',
      lines: [{ text: 'Submit', centerX: 0.5, centerY: 0.25 }],
      frame: { bounds: { x: 100, y: 50, width: 400, height: 300 } }
    }),
    dispatch: async (target, step) => {
      const p = await step.fallbackLocate(Error('uia miss'))
      return 'clicked at ' + p.x + ',' + p.y
    }
  }, { vision: true, localOnly: false, autoActions: true })
  const result = await rt.run('click Submit')
  assert.match(result, /clicked at 300,125/)
  assert.equal(asks.length, 0)
})

test('redactSensitive masks emails, credentials, SSNs and card-like numbers', () => {
  const { redactSensitive } = require('../app/perception')
  const out = redactSensitive('mail bob@example.com password: hunter2 token=abc123 ssn 123-45-6789 card 4111 1111 1111 1111 error: file not found')
  assert.doesNotMatch(out, /bob@example\.com/)
  assert.doesNotMatch(out, /hunter2/)
  assert.doesNotMatch(out, /abc123/)
  assert.doesNotMatch(out, /123-45-6789/)
  assert.doesNotMatch(out, /4111/)
  assert.match(out, /error: file not found/)
  assert.equal(redactSensitive(''), '')
  assert.equal(redactSensitive(null), '')
})

test('checkFreshness reports unchanged vs previous frame fingerprint', () => {
  const { checkFreshness } = require('../app/perception')
  const now = Date.now()
  const prev = { capturedAt: now - 1000, fingerprint: 'abc' }
  assert.equal(checkFreshness({ capturedAt: now, fingerprint: 'abc' }, { now, previous: prev }).unchanged, true)
  assert.equal(checkFreshness({ capturedAt: now, fingerprint: 'def' }, { now, previous: prev }).unchanged, false)
  assert.equal(checkFreshness({ capturedAt: now, fingerprint: 'abc' }, { now }).unchanged, null)
  assert.equal(checkFreshness({ capturedAt: now, fingerprint: 'abc' }, { now, previous: { capturedAt: now - 5 } }).unchanged, null)
  assert.equal(checkFreshness(null, { now, previous: prev }).unchanged, null)
})
