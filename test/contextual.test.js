'use strict'
// Contextual references (pass 3, phase 3): "do that again, but use Edge",
// "the document I was editing", "the video I watched yesterday", latest
// project, monitor-an-app, run-and-notify terminal commands.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { route, modifyRepeat } = require('../app/router')
const { latestProjectDir } = require('../app/files')
const { Runtime } = require('../app/runtime')
const { defaults } = require('../app/store')

test('Router resolves contextual phrasings deterministically', () => {
  assert.deepEqual(route('do that again but use Edge this time'), { action: 'repeat-modified', value: 'edge' })
  assert.deepEqual(route('bring back the document I was editing'), { action: 'refocus-last', value: 'document' })
  assert.equal(route('open youtube and play the video I watched yesterday').action, 'replay-video')
  assert.deepEqual(route('find my latest python project and open it in vscode'),
    { action: 'open-project', value: { kind: 'python', app: 'vscode' } })
  assert.deepEqual(route('run npm test and tell me when it finishes'), { action: 'watch-command', value: 'npm test' })
  assert.equal(route('check what error is showing on my screen and explain how to solve it').action, 'vision')
  // Regressions: plain forms unchanged.
  assert.equal(route('do that again').action, 'repeat')
  assert.equal(route('open chrome').action, 'open')
  assert.equal(route('restore window').action, 'window')
})

test('modifyRepeat swaps the previous app token or refuses to guess', () => {
  assert.equal(modifyRepeat('open chrome', 'edge'), 'open edge')
  assert.equal(modifyRepeat('search cats in chrome', 'firefox'), 'search cats in firefox')
  assert.equal(modifyRepeat('open youtube in chrome', 'edge'), 'open youtube in edge')
  assert.equal(modifyRepeat('tell me a joke', 'edge'), null)
  assert.equal(modifyRepeat('open edge', 'edge'), null)
})

function runtimeWith(winExtra = {}, storeExtra = {}) {
  const calls = { launch: [], external: [] }
  const settings = { ...defaults, autoActions: true, learn: false, history: false, localOnly: false }
  const rt = new Runtime({
    store: {
      settings: () => settings,
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null, skills: () => [], set: () => {}, learn: () => {},
      ...storeExtra
    },
    win: {
      target: () => ({ handle: 1, pid: 3, exe: 'chrome.exe', title: 'New Tab', scope: 'browser' }),
      userInput: () => false,
      scan: async () => [],
      resolveKnown: async () => null,
      launch: async (app, manual, signal, extra) => { calls.launch.push([app, extra]); return app + ' is open.' },
      ...winExtra
    },
    emit: () => {},
    ask: async () => true,
    external: async url => { calls.external.push(url) }
  })
  return { rt, calls }
}

test('Repeat-with-modification re-runs the last goal against the new app', async () => {
  const { rt, calls } = runtimeWith()
  rt.last = { goal: 'open chrome', at: Date.now(), handle: 0, scope: 'browser' }
  const result = await rt.run('do that again but use Edge this time')
  assert.match(result, /edge/i)
  assert.deepEqual(calls.launch.map(([app]) => app), ['edge'])
})

test('Repeat-with-modification asks instead of guessing when no app token exists', async () => {
  const { rt } = runtimeWith()
  rt.last = { goal: 'tell me a joke', at: Date.now(), handle: 0, scope: 'general' }
  const result = await rt.run('do that again but use Edge this time')
  assert.match(result, /full instruction|could not find/i)
})

test('Bring back the document I was editing refocuses the recorded document window', async () => {
  const { rt, calls } = runtimeWith()
  rt.recordTarget({ target: { exe: 'WINWORD.EXE', title: 'report.docx', handle: 7 } })
  rt.recordTarget({ target: { exe: 'chrome.exe', title: 'New Tab', scope: 'browser', handle: 1 } })
  const result = await rt.run('bring back the document I was editing')
  assert.match(result, /WINWORD/i)
  assert.equal(calls.launch[0][0], 'WINWORD')
})

test('Bring back with no recorded document fails honestly', async () => {
  const { rt } = runtimeWith()
  const result = await rt.run('bring back the document I was editing')
  assert.match(result, /no record/i)
})

test('Replay-video resumes the last watched video from history', async () => {
  const { rt, calls } = runtimeWith({}, {
    get: (k, d) => k === 'recentVideos' ? [{ url: 'https://youtube.com/watch?v=abc', query: 'cats', at: 1 }] : d
  })
  const result = await rt.run('play the video I watched yesterday')
  assert.match(result, /cats/)
  assert.deepEqual(calls.external, ['https://youtube.com/watch?v=abc'])
})

test('Replay-video with no history fails honestly', async () => {
  const { rt } = runtimeWith()
  const result = await rt.run('play the video I watched yesterday')
  assert.match(result, /no record/i)
})

test('latestProjectDir finds the newest folder containing source files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arise-proj-'))
  try {
    const old = path.join(tmp, 'oldproj'), recent = path.join(tmp, 'nested', 'newproj')
    fs.mkdirSync(old, { recursive: true })
    fs.mkdirSync(recent, { recursive: true })
    fs.writeFileSync(path.join(old, 'a.py'), 'x')
    fs.writeFileSync(path.join(tmp, 'notes.txt'), 'x')
    fs.writeFileSync(path.join(recent, 'main.py'), 'x')
    const oldDate = new Date(Date.now() - 86400000)
    fs.utimesSync(old, oldDate, oldDate)
    assert.equal(latestProjectDir('python', tmp), recent)
    assert.equal(latestProjectDir('rust', tmp), null)
    assert.equal(latestProjectDir('', tmp), null)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('Open-project launches the editor on the latest project folder', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arise-proj-'))
  const proj = path.join(tmp, 'myapp')
  fs.mkdirSync(proj, { recursive: true })
  fs.writeFileSync(path.join(proj, 'main.py'), 'print(1)')
  const origHome = os.homedir
  os.homedir = () => tmp
  try {
    const { rt, calls } = runtimeWith()
    const result = await rt.run('find my latest python project and open it in vscode')
    assert.match(result, /vscode/i)
    assert.deepEqual(calls.launch, [['vscode', proj]])
  } finally {
    os.homedir = origHome
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('Run-and-notify spawns the command and completes on its genuine exit', async () => {
  let aliveCalls = 0
  const { rt } = runtimeWith({
    spawnWatched: () => 4242,
    processAlive: () => ++aliveCalls < 3
  })
  const result = await rt.run('run npm test and tell me when it finishes')
  assert.match(result, /Command finished: npm test/)
})

test('Monitoring an installed app completes when its window disappears', async () => {
  let presentCalls = 0
  const { rt } = runtimeWith({
    scan: async () => [{ name: 'Antigravity', path: 'C:\\Apps\\Antigravity.exe' }],
    hasWindow: () => ++presentCalls < 3
  })
  const result = await rt.run('monitor Antigravity and inform me when it finishes')
  assert.match(result, /Antigravity has closed/)
})
