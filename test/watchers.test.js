'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createWatcher } = require('../app/watchers')

const tick = (seq, intervalMs = 5) => ({ seq, calls: 0, intervalMs })

function scripted(entries, intervalMs = 5) {
  const s = tick(null, intervalMs)
  s.next = () => entries[Math.min(s.calls++, entries.length - 1)]
  return s
}

test('Download watcher completes only when the partial file is gone and size is stable', async () => {
  const frames = [
    [{ name: 'report.pdf.crdownload', size: 100 }],
    [{ name: 'report.pdf.crdownload', size: 900 }],
    [{ name: 'report.pdf', size: 1000 }],
    [{ name: 'report.pdf', size: 1000 }]
  ]
  const s = scripted(frames)
  const watcher = createWatcher({ type: 'download', dir: 'dl', intervalMs: s.intervalMs, timeoutMs: 5000 },
    { listDir: async () => s.next() })
  const result = await watcher.promise
  assert.equal(result.type, 'complete')
  assert.equal(result.file, 'report.pdf')
  assert.equal(result.size, 1000)
})

test('Download watcher never completes on inactivity alone (timeout instead)', async () => {
  const watcher = createWatcher({ type: 'download', dir: 'dl', intervalMs: 5, timeoutMs: 60 },
    { listDir: async () => [{ name: 'old.txt', size: 5 }] })
  const result = await watcher.promise
  assert.equal(result.type, 'timeout')
})

test('Download watcher waits while the size is still changing', async () => {
  const frames = [
    [],
    [{ name: 'a.zip', size: 100 }],
    [{ name: 'a.zip', size: 200 }],
    [{ name: 'a.zip', size: 200 }]
  ]
  const s = scripted(frames)
  const watcher = createWatcher({ type: 'download', dir: 'dl', intervalMs: s.intervalMs, timeoutMs: 5000 },
    { listDir: async () => s.next() })
  const result = await watcher.promise
  assert.equal(result.type, 'complete')
  assert.equal(result.size, 200)
})

test('File watcher signals appearance and change, not mere passage of time', async () => {
  const appear = scripted([null, null, { size: 10, mtimeMs: 1 }])
  const w1 = createWatcher({ type: 'file', path: 'x', expect: 'appear', intervalMs: 5, timeoutMs: 5000 },
    { stat: async () => appear.next() })
  assert.equal((await w1.promise).kind, 'file-appear')

  const change = scripted([{ size: 10, mtimeMs: 1 }, { size: 10, mtimeMs: 1 }, { size: 10, mtimeMs: 1 },
    { size: 12, mtimeMs: 2 }])
  const w2 = createWatcher({ type: 'file', path: 'x', intervalMs: 5, timeoutMs: 5000 },
    { stat: async () => change.next() })
  assert.equal((await w2.promise).kind, 'file-change')

  const quiet = createWatcher({ type: 'file', path: 'x', intervalMs: 5, timeoutMs: 60 },
    { stat: async () => ({ size: 1, mtimeMs: 1 }) })
  assert.equal((await quiet.promise).type, 'timeout')
})

test('Process watcher completes on exit and reports already-exited processes', async () => {
  const seq = scripted([true, true, false])
  const w1 = createWatcher({ type: 'process', pid: 42, intervalMs: 5, timeoutMs: 5000 },
    { processAlive: async () => seq.next() })
  const r1 = await w1.promise
  assert.equal(r1.type, 'complete')
  assert.equal(r1.pid, 42)

  const w2 = createWatcher({ type: 'process', pid: 7, intervalMs: 5, timeoutMs: 5000 },
    { processAlive: async () => false })
  const r2 = await w2.promise
  assert.equal(r2.alreadyExited, true)
})

test('Screen watcher completes only on a fingerprint change', async () => {
  const seq = scripted(['aaa', 'aaa', null, 'bbb'])
  const w = createWatcher({ type: 'screen', intervalMs: 5, timeoutMs: 5000 },
    { fingerprint: async () => seq.next() })
  assert.equal((await w.promise).kind, 'screen-change')

  const quiet = createWatcher({ type: 'screen', intervalMs: 5, timeoutMs: 60 },
    { fingerprint: async () => 'same' })
  assert.equal((await quiet.promise).type, 'timeout')
})

test('Watcher cancellation and abort settle promptly without completing', async () => {
  const w = createWatcher({ type: 'process', pid: 1, intervalMs: 5, timeoutMs: 60000 },
    { processAlive: async () => true })
  w.cancel()
  assert.equal((await w.promise).type, 'cancelled')

  const controller = new AbortController()
  const w2 = createWatcher({ type: 'process', pid: 1, intervalMs: 5, timeoutMs: 60000, signal: controller.signal },
    { processAlive: async () => true })
  controller.abort()
  assert.equal((await w2.promise).type, 'cancelled')
})

test('Runtime download watch reports cancellation honestly', async () => {
  const { Runtime } = require('../app/runtime')
  const { defaults } = require('../app/store')
  const controller = new AbortController()
  controller.abort()
  const rt = new Runtime({
    store: {
      settings: () => ({ ...defaults }),
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null, skills: () => [], set: () => {}
    },
    win: { target: () => null },
    emit: () => {},
    ask: async () => true
  })
  await assert.rejects(
    rt.watchDownload({ id: 'w1', signal: controller.signal, s: { ...defaults }, state: () => {} },
      'notify me when the download finishes'),
    /cancelled/i)
})

test('Runtime file watch detects a created file in a temp directory', async () => {
  const { Runtime } = require('../app/runtime')
  const { defaults } = require('../app/store')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arise-watch-'))
  const target = path.join(dir, 'done.txt')
  const rt = new Runtime({
    store: {
      settings: () => ({ ...defaults }),
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null, skills: () => [], set: () => {}
    },
    win: { target: () => null },
    emit: () => {},
    ask: async () => true
  })
  const job = { id: 'w2', signal: new AbortController().signal, s: { ...defaults } }
  const pending = rt.watchPath(job, target, 'notify me when "' + target + '" appears')
  await new Promise(r => setTimeout(r, 60))
  fs.writeFileSync(target, 'hello')
  const message = await pending
  assert.match(message, /exists/)
  fs.rmSync(dir, { recursive: true, force: true })
})
