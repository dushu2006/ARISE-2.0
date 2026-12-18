'use strict'
const {
  spawn
} = require('node:child_process')
const {
  once
} = require('node:events')
const {
  createInterface
} = require('node:readline')
const {
  readFileSync,
  writeFileSync
} = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {
  setTimeout: wait
} = require('node:timers/promises')
const {
  exe,
  ps
} = require('../app/windows')
const {
  observation
} = require('../app/runtime')
module.exports = async function checkEditor(win, base) {
  const done = path.join(base, 'response.finished')
  const source = readFileSync(path.join(__dirname, 'editor.ps1'), 'utf8')
  const child = spawn(exe(), ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', Buffer.from(source,
    'utf16le').toString('base64')], {
    windowsHide: false,
    env: {
      ...process.env,
      ARISE_FIXTURE_DONE: done
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stderr.on('data', d => console.error(d.toString().slice(0, 350)))
  const lines = createInterface({
    input: child.stdout
  })
  try {
    const [handle] = await once(lines, 'line', {
      signal: AbortSignal.timeout(12000)
    })
    assert(Number(handle) > 0, 'Missing synthetic window')
    const t = win.inspect(Number(handle))
    assert.equal(t.pid, child.pid)
    assert.equal(t.title, 'ARISE synthetic response')
    const signal = AbortSignal.timeout(26000)
    const frame = () => ps('access', {
      ...t,
      op: 'status'
    }, signal)
    await wait(600)
    const old = await frame()
    console.log('ARISE_CHECK synthetic response before resize', old)
    if (!old.busy) {
      // Collect only synthetic fixture diagnostics. No desktop-wide enumeration.
      const probe =
        'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase; $w=[Windows.Automation.AutomationElement]::FromHandle([IntPtr]' +
        t.handle + '); if ($w.Current.ProcessId -ne ' + child.pid +
        '){exit 1}; $w.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current | Select-Object ClassName,Name,IsPassword,IsOffscreen,@{n="Type";e={$_.ControlType.ProgrammaticName}} | ConvertTo-Json -Compress }'
      const r = require('node:child_process').spawnSync(exe(), ['-NoProfile', '-EncodedCommand', Buffer.from(
        probe, 'utf16le').toString('base64')], {
        encoding: 'utf8',
        timeout: 6000
      })
      console.log('ARISE_CHECK fixture providers', r.stdout?.slice(0, 2000), r.stderr?.slice(0, 250))
    }
    assert(old.busy, 'The test Stop control was not detected')
    const result = await win.dispatch(t, {
      action: 'window',
      value: {
        op: 'smaller',
        percent: 10
      }
    }, signal)
    assert.match(result, /Window is/)
    writeFileSync(done, 'Ready')
    await wait(500)
    const ready = await frame()
    console.log('ARISE_CHECK synthetic response after resize', ready)
    assert(ready.ready && !ready.busy, 'The test Send control was not detected')
    assert.match(ready.text, /Test complete/)
    let state = observation({
      busy: false,
      text: '',
      stable: 0
    }, old)
    for (let i = 0; i < 3; i++) state = observation(state, ready)
    assert(state.finished)
    console.log('ARISE_CHECK independent WPF process, Windows UI Automation busy to ready and native resize')
  } finally {
    lines.close()
    child.kill()
  }
}
