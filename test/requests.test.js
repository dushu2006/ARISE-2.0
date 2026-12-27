'use strict'
// Pass-4 regression suite for the Windows-reported duplicate-execution and
// voice-control bugs. Simulated tier (fake desktop adapter); real Windows
// behaviour is Gate 2/3 of checks/verify-windows.ps1.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { ExecutionLedger, normalizeRequestText } = require('../app/requests')
const { Runtime } = require('../app/runtime')
const { defaults } = require('../app/store')

// ---------- ledger unit behaviour ----------

test('Ledger key priority: toolCallId > utteranceId > requestId > turn key', () => {
  const l = new ExecutionLedger()
  assert.equal(l.keyFor({ toolCallId: 't1', utteranceId: 'u1', requestId: 'r1', sessionId: 's', turnId: 's:1', text: 'open chrome' }), 'tool:t1')
  assert.equal(l.keyFor({ utteranceId: 'u1', requestId: 'r1', text: 'open chrome' }), 'utt:u1')
  assert.equal(l.keyFor({ requestId: 'r1', text: 'open chrome' }), 'req:r1')
  assert.equal(l.keyFor({ sessionId: 's', turnId: 's:1', text: 'Open  Chrome!' }), 'turn:s:s:1:open chrome')
  assert.equal(l.keyFor({ text: 'open chrome' }), null)
  assert.equal(normalizeRequestText('  Open   Chrome. '), 'open chrome')
})

test('Ledger: duplicate claim shares one promise; cancelled outcome stays cancelled', async () => {
  const l = new ExecutionLedger()
  const first = l.claim('tool:x')
  assert.equal(first.duplicate, false)
  const dup = l.claim('tool:x')
  assert.equal(dup.duplicate, true)
  assert.equal(dup.entry, first.entry)
  assert.equal(l.settle('tool:x', 'Stopped. Completed actions were not reversed.', { cancelled: true }), true)
  assert.equal(await dup.entry.promise, 'Stopped. Completed actions were not reversed.')
  const late = l.claim('tool:x')
  assert.equal(late.duplicate, true)
  assert.equal(late.entry.state, 'cancelled')
  assert.equal(late.entry.attempts, 1)
})

test('Ledger prunes settled entries after TTL but never running ones', () => {
  let now = 1000
  const l = new ExecutionLedger({ ttlMs: 100, now: () => now })
  l.claim('tool:old')
  l.settle('tool:old', 'done')
  l.claim('tool:running')
  now = 5000
  l.prune()
  assert.equal(l.has('tool:old'), false)
  assert.equal(l.has('tool:running'), true)
})

// ---------- runtime harness ----------

function runtimeWith(winExtra = {}, { gated = false } = {}) {
  const calls = { launch: 0, closeApp: [], clipboard: 0, answers: [], clarify: [], stopSpeech: 0, micMuted: [] }
  let release
  let gate = new Promise(r => { release = r })
  const kv = { settings: { ...defaults, autoActions: true, learn: false, history: false, localOnly: false } }
  const store = {
    settings: () => structuredClone(kv.settings),
    public: () => structuredClone(kv.settings),
    set: (k, v) => { if (k === 'settings') kv.settings = v },
    get: (k, d) => d,
    chat: () => {}, history: () => [], task: () => {},
    skill: () => null, skills: () => [], learn: () => {}
  }
  const win = {
    target: () => ({ handle: 1, pid: 3, exe: 'chrome.exe', title: 'New Tab', scope: 'browser' }),
    userInput: () => false,
    scan: async () => [],
    resolveKnown: async () => null,
    check: () => {},
    launch: async (app, manual, signal) => {
      calls.launch++
      if (gated) await new Promise((res, rej) => {
        gate.then(res)
        signal?.addEventListener?.('abort', () => rej(Error('aborted')), { once: true })
      })
      return app + ' is open.'
    },
    closeApp: async (name, signal, preferred) => { calls.closeApp.push([name, preferred]); return 'Closed ' + name + '.' },
    capture: async () => ({
      image: { toPNG: () => Buffer.from('png-bytes'), toJPEG: () => Buffer.from('jpg') },
      capturedAt: Date.now(), capturedFor: 1, fingerprint: 'fp1'
    }),
    clipboard: { writeImage: () => { calls.clipboard++ } },
    ...winExtra
  }
  const rt = new Runtime({
    store,
    win,
    emit: (k, v) => {
      if (k === 'answer') calls.answers.push(v)
      if (k === 'clarify') calls.clarify.push(v)
    },
    ask: async () => true,
    external: async () => {},
    hooks: {
      stopSpeech: () => { calls.stopSpeech++ },
      setMicMuted: m => { calls.micMuted.push(m) },
      isSpeaking: () => false
    }
  })
  return { rt, calls, kv, release: () => { const r = release; gate = new Promise(res => { release = res }); r() } }
}

const tick = () => new Promise(r => setImmediate(r))
async function until(fn, ms = 2000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return true; await tick() }
  return fn()
}

// ---------- duplicate execution ----------

test('Same Live tool call delivered twice concurrently executes once, answers once', async () => {
  const { rt, calls, release } = runtimeWith({}, { gated: true })
  const liveSession = { signal: new AbortController().signal, approved: false }
  const opts = { toolCallId: 'call-1', sessionId: 's1', turnId: 's1:0' }
  const p1 = rt.run('open chrome', 'live', null, liveSession, opts)
  const p2 = rt.run('open chrome', 'live', null, liveSession, opts)
  assert.ok(await until(() => calls.launch === 1))
  release()
  assert.equal(await p1, 'chrome is open.')
  assert.equal(await p2, 'chrome is open.')
  assert.equal(calls.launch, 1)
  assert.equal(calls.answers.length, 1)
})

test('Retransmitted tool call after completion returns recorded outcome without re-executing', async () => {
  const { rt, calls } = runtimeWith()
  const liveSession = { signal: new AbortController().signal, approved: false }
  const opts = { toolCallId: 'call-9', sessionId: 's1', turnId: 's1:0' }
  assert.equal(await rt.run('open chrome', 'live', null, liveSession, opts), 'chrome is open.')
  assert.equal(await rt.run('open chrome', 'live', null, liveSession, opts), 'chrome is open.')
  assert.equal(calls.launch, 1)
})

test('Intentional repeat with a fresh tool call id executes again', async () => {
  const { rt, calls } = runtimeWith()
  const liveSession = { signal: new AbortController().signal, approved: false }
  await rt.run('open chrome', 'live', null, liveSession, { toolCallId: 'a', sessionId: 's1', turnId: 's1:0' })
  await rt.run('open chrome', 'live', null, liveSession, { toolCallId: 'b', sessionId: 's1', turnId: 's1:1' })
  assert.equal(calls.launch, 2)
})

test('Same utteranceId retransmitted concurrently executes once (standard voice path)', async () => {
  const { rt, calls, release } = runtimeWith({}, { gated: true })
  const opts = { utteranceId: 'utt-3-1', sessionId: 'voice-3' }
  const p1 = rt.run('open notepad', 'direct', null, null, opts)
  const p2 = rt.run('open notepad', 'direct', null, null, opts)
  assert.ok(await until(() => calls.launch === 1))
  release()
  await Promise.all([p1, p2])
  assert.equal(calls.launch, 1)
})

test('Late duplicate of a cancelled call never executes', async () => {
  const { rt, calls } = runtimeWith({
    launch: async (app, manual, signal) => {
      calls.launch++
      await new Promise((res, rej) => {
        const t = setTimeout(res, 5000)
        signal?.addEventListener?.('abort', () => { clearTimeout(t); rej(Error('aborted')) }, { once: true })
      })
      return app + ' is open.'
    }
  })
  const controller = new AbortController()
  const liveSession = { signal: new AbortController().signal, approved: false }
  const opts = { toolCallId: 'call-x', sessionId: 's1', turnId: 's1:0', signal: controller.signal }
  const p1 = rt.run('open chrome', 'live', null, liveSession, opts)
  assert.ok(await until(() => calls.launch === 1))
  controller.abort()
  assert.match(await p1, /^Stopped\./)
  const late = await rt.run('open chrome', 'live', null, liveSession, opts)
  assert.match(late, /^Stopped\./)
  assert.equal(calls.launch, 1)
})

// ---------- voice control semantics ----------

test('Speech mute stops speech but the background task continues; unmute restores', async () => {
  const { rt, calls, kv, release } = runtimeWith({}, { gated: true })
  const job = rt.run('open paint')
  assert.ok(await until(() => calls.launch === 1))
  assert.equal(await rt.run('mute'), 'Speech muted.')
  assert.equal(kv.settings.speechMuted, true)
  assert.equal(calls.stopSpeech, 1)
  assert.equal(rt.jobs.size, 1, 'background job must survive speech mute')
  release()
  assert.match(await job, /paint is open/)
  assert.equal(await rt.run('unmute'), 'Speech on.')
  assert.equal(kv.settings.speechMuted, false)
})

test('Bare stop during work stops speech, preserves work, and asks; cancel-it then cancels', async () => {
  const { rt, calls, release } = runtimeWith({}, { gated: true })
  const job = rt.run('open paint')
  assert.ok(await until(() => calls.launch === 1))
  const reply = await rt.run('stop')
  assert.match(reply, /still running.*cancel it or just stay quiet/i)
  assert.equal(calls.clarify.length, 1)
  assert.equal(calls.stopSpeech >= 1, true)
  assert.equal(rt.jobs.size, 1)
  release()
  assert.match(await job, /paint is open/, 'work preserved through ambiguous stop')
  // Now the clarify -> cancel path on a fresh gated job.
  const job2 = rt.run('open notepad')
  assert.ok(await until(() => calls.launch === 2))
  await rt.run('stop')
  assert.equal(await rt.run('cancel it'), 'Task cancelled.')
  assert.match(await job2, /^Stopped\./)
  assert.equal(await rt.run('cancel it'), 'No task is running.')
})

test('Stop talking stops speech only; cancel-all aborts everything and stops speech', async () => {
  const { rt, calls, release } = runtimeWith({}, { gated: true })
  assert.equal(await rt.run('stop talking'), 'Speech stopped.')
  assert.equal(calls.stopSpeech, 1)
  const j1 = rt.run('open paint')
  const j2 = rt.run('open notepad')
  assert.ok(await until(() => rt.jobs.size >= 1))
  assert.equal(await rt.run('stop everything'), 'All tasks cancelled. Speech stopped.')
  assert.match(await j1, /^Stopped\./)
  assert.match(await j2, /^Stopped\./)
  assert.equal(rt.jobs.size, 0)
  release()
})

test('Microphone mute is independent: hook fires, speaker settings untouched', async () => {
  const { rt, calls, kv } = runtimeWith()
  assert.match(await rt.run('mute the microphone'), /Microphone muted/)
  assert.deepEqual(calls.micMuted, [true])
  assert.equal(kv.settings.speechMuted, false)
  assert.match(await rt.run('unmute mic'), /Microphone unmuted/)
  assert.deepEqual(calls.micMuted, [true, false])
})

test('Explicit mute suppresses the clarification speech but keeps the visual notice', async () => {
  const { rt, calls, kv, release } = runtimeWith({}, { gated: true })
  await rt.run('mute')
  const answersBefore = calls.answers.length
  const job = rt.run('open paint')
  assert.ok(await until(() => calls.launch === 1))
  const reply = await rt.run('stop')
  assert.match(reply, /still running/)
  assert.equal(calls.clarify.length, 1, 'visual clarification still presented')
  assert.equal(calls.answers.length, answersBefore, 'clarification must not be spoken while muted')
  assert.equal(kv.settings.speechMuted, true)
  release()
  await job
})

// ---------- close-app context + screenshots ----------

test('Close-app passes the recently used matching handle as preferred target', async () => {
  const { rt, calls } = runtimeWith()
  rt.recordTarget({ target: { exe: 'CalculatorApp.exe', title: 'Calculator', handle: 77, pid: 9 } })
  const result = await rt.run('close calculator')
  assert.match(result, /Closed calculator/)
  assert.deepEqual(calls.closeApp, [['calculator', 77]])
})

test('Screenshot saves only when asked; plain screenshot goes to clipboard once', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arise-shot-'))
  try {
    const { rt, calls } = runtimeWith()
    rt.root = tmp
    const saved = await rt.run('save this screenshot')
    assert.match(saved, /Screenshot saved to/)
    const files = fs.readdirSync(path.join(tmp, 'screenshots'))
    assert.equal(files.length, 1)
    assert.equal(calls.clipboard, 0)
    const copied = await rt.run('take a screenshot')
    assert.match(copied, /clipboard/)
    assert.equal(calls.clipboard, 1)
    assert.equal(fs.readdirSync(path.join(tmp, 'screenshots')).length, 1)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
