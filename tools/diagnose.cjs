'use strict'
// One-command environment diagnostic: `npm run diagnose`.
// Reports what can be verified headlessly and says plainly what needs the
// Windows desktop. Never prints secrets: provider profiles live in the
// encrypted in-app store and are intentionally not read here.
let failures = 0
function report(status, label, detail = '') {
  if (status === 'FAIL') failures++
  console.log(`${status.padEnd(4)} ${label}${detail ? ' — ' + detail : ''}`)
}

console.log('ARISE diagnostic report')
console.log('platform:', process.platform, process.arch, '| Node:', process.version,
  '| OS:', require('node:os').type(), require('node:os').release())

const major = Number(process.versions.node.split('.')[0])
report(major >= 24 ? 'PASS' : 'WARN', 'Node >= 24 (engines)', 'running ' + process.version)

for (const dep of ['koffi', 'ws', 'electron']) {
  try {
    require.resolve(dep)
    report('PASS', `dependency ${dep}`, 'resolvable')
  } catch {
    report(dep === 'electron' ? 'WARN' : 'FAIL', `dependency ${dep}`, 'not installed — run npm ci')
  }
}

try {
  const { DatabaseSync } = require('node:sqlite')
  new DatabaseSync(':memory:').close()
  report('PASS', 'node:sqlite (settings store)', 'available')
} catch (e) {
  report('FAIL', 'node:sqlite (settings store)', e.message)
}

try {
  const { defaults } = require('../app/store')
  const ok = defaults.taskStartAck === false && defaults.voiceFallback === 'visual' &&
    defaults.allowFallback === false && defaults.autoLearn === true && defaults.wake === true
  report(ok ? 'PASS' : 'FAIL', 'safe defaults',
    'no spoken task-start ack, visual voice fallback, provider fallback off, autoLearn on, local wake word on by default')
} catch (e) {
  report('FAIL', 'safe defaults', e.message)
}

try {
  const { route } = require('../app/router')
  const checks = [
    ['get chrome running', 'open'],
    ['bring back the chrome window', 'open'],
    ['open the browser I normally use', 'open'],
    ['restore window', 'window']
  ]
  const bad = checks.filter(([s, a]) => route(s).action !== a)
  report(bad.length ? 'FAIL' : 'PASS', 'outcome-phrasing routing',
    bad.length ? 'failed: ' + bad.map(([s]) => s).join('; ') : checks.length + ' phrases')
} catch (e) {
  report('FAIL', 'outcome-phrasing routing', e.message)
}

try {
  const { parseWakeText, parseWakeLine, WakeStateMachine } = require('../app/wake')
  const { route } = require('../app/router')
  const machine = new WakeStateMachine()
  const checks = [
    parseWakeText('Arise, open Chrome').trailing === 'open Chrome',
    parseWakeLine('AWAKE\tclick Settings').trailing === 'click Settings',
    machine.set('starting').armed === false,
    machine.set('listening').armed === true,
    route('click the first result').value.ordinal === 1,
    route('click this button').value.cursor === true,
    route('click the Settings button') === 'settings' || route('click the Settings button').value === 'settings'
  ]
  report(checks.every(Boolean) ? 'PASS' : 'FAIL', 'pass-6 wake/click logic',
    'same-utterance trailing command, READY-gated armed state, ordinal and pointer clicks')
} catch (e) {
  report('FAIL', 'pass-6 wake/click logic', e.message)
}

try {
  const { Voice } = require('../app/voice')
  const { isRepeatedSpeech } = require('../app/media')
  const probe = new Voice({ settings: () => ({}) }, () => {}, async () => {})
  probe._noteAssistantOutput('I have searched for the song again and the results are on your screen, Sir.')
  const checks = [
    probe._echoLike('search for the song again') === true,
    probe._echoLike('open a new spreadsheet') === false,
    isRepeatedSpeech('same line', 1000, 'same line', 3000) === true,
    isRepeatedSpeech('same line', 1000, 'same line', 9000) === false
  ]
  report(checks.every(Boolean) ? 'PASS' : 'FAIL', 'pass-7 echo-loop logic',
    'post-playback grace, fuzzy self-echo, duplicate-final and repeated-speech suppression')
} catch (e) {
  report('FAIL', 'pass-7 echo-loop logic', e.message)
}

try {
  require('../app/circuit'); require('../app/engine'); require('../app/capabilities')
  require('../app/workflows'); require('../app/watchers'); require('../app/locks')
  require('../app/perception'); require('../app/ack'); require('../app/perf')
  require('../app/wake'); require('../app/clickfast')
  report('PASS', 'core modules load', 'circuit, engine, capabilities, workflows, watchers, locks, perception, ack, perf, wake, clickfast')
} catch (e) {
  report('FAIL', 'core modules load', e.message)
}

// Honest status only: diagnose does not execute desktop operations, so it
// must never claim them. Real checks live in tools/test-windows.cjs.
if (process.platform === 'win32') {
  report('INFO', 'Windows desktop checks', 'not executed by diagnose — run `npm run test:windows` (or checks/verify-windows.ps1) for real integration results')
} else {
  report('WARN', 'Windows desktop checks', 'not runnable here (microphone, speaker, GPU, UIA, real launches need Windows)')
}
report('INFO', 'provider profiles & API keys', 'stored encrypted in-app; configure under AI & models (never printed)')

console.log(failures ? `\n${failures} check(s) FAILED.` : '\nNo failures. Warnings above need the Windows desktop or `npm ci`.')
process.exit(failures ? 1 : 0)
