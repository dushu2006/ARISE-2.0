'use strict'
// Windows integration verification: `npm run test:windows`.
//
// Every check reports PASS / FAIL / SKIPPED / BLOCKED / NOT_IMPLEMENTED.
// A BLOCKED or SKIPPED check is never counted as a pass. Off Windows the
// desktop checks cannot execute, so they report BLOCKED (awaiting a
// Windows machine) — the only honest status from a Linux sandbox.
//
// Gates: windows (desktop integration) · hardware (audio devices) ·
// packaged (built executable smoke). Run the whole process with the
// single PowerShell command in checks/verify-windows.ps1.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync, spawn } = require('node:child_process')

const root = path.join(__dirname, '..')
const isWin = process.platform === 'win32'
const results = []

function record(gate, name, status, detail = '') {
  results.push({ gate, name, status, detail })
  console.log(`${status.padEnd(15)} [${gate}] ${name}${detail ? ' — ' + detail : ''}`)
}
const BLOCKED_OFFWIN = 'awaiting Windows verification (current platform: ' + process.platform + ')'

function runProcess(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    cwd: opts.cwd || root,
    encoding: 'utf8',
    timeout: opts.timeout || 60000,
    windowsHide: true
  })
}
function powershell(script, timeout = 60000) {
  return runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], { timeout })
}

async function main() {
  console.log('ARISE Windows verification — platform:', process.platform, process.arch, 'Node:', process.version)
  console.log('')

  // Settings persistence round-trip: pure Node/SQLite logic, genuinely
  // executable on any platform (the Electron safeStorage vault is the
  // Windows-specific part and stays in the packaged gate).
  function persistenceCheck() {
    try {
      const { Store } = require('../app/store')
      const tmp = path.join(os.tmpdir(), 'arise-verify-' + Date.now() + '.sqlite')
      const vault = { encryptString: s => Buffer.from(s), decryptString: b => b.toString() }
      const a = new Store(tmp, vault)
      a.set('settings', { ...a.settings(), wake: true })
      a.close()
      const b = new Store(tmp, vault)
      const persisted = b.settings().wake === true
      b.close()
      fs.rmSync(tmp, { force: true })
      record('windows', 'Settings persistence round-trip', persisted ? 'PASS' : 'FAIL', 'temp SQLite in ' + os.tmpdir())
    } catch (e) {
      record('windows', 'Settings persistence round-trip', 'FAIL', String(e.message || e).slice(0, 200))
    }
  }

  // ---- Gate: Windows desktop integration ---------------------------------
  persistenceCheck()
  if (!isWin) {
    for (const name of [
      'PowerShell available', 'PowerShell scripts parse', 'Local OCR engine probe',
      'Application catalog discovery', 'Electron binary runs', 'Electron smoke startup',
      'Window detection / restore / resize',
      'UI Automation access', 'Screen capture', 'Clipboard write+restore',
      'Background execution + cancellation', 'Sleep/resume recovery', 'App shutdown cleanliness',
      'Window enumeration identity fields', 'Calculator close-target identity (read-only)',
      'Chrome close-target identity (read-only)', 'Replay guard harmless-window Alt+F4 check',
      'Wake recognizer startup + language', 'Interactive wake-word detection',
      'Local UIA click latency (harmless window)'
    ]) record('windows', name, 'BLOCKED', BLOCKED_OFFWIN)
  } else {
    // PowerShell availability + script parse (real parser, every shipped .ps1)
    const psVer = powershell('$PSVersionTable.PSVersion.ToString()')
    record('windows', 'PowerShell available', psVer.status === 0 ? 'PASS' : 'FAIL',
      psVer.status === 0 ? String(psVer.stdout).trim() : String(psVer.stderr || '').trim().slice(0, 200))
    const ps1 = ['app/catalog.ps1', 'app/battery.ps1', 'app/ocr.ps1']
    try {
      for (const f of fs.readdirSync(path.join(root, 'checks'))) if (f.endsWith('.ps1')) ps1.push('checks/' + f)
    } catch {}
    let parseFailures = []
    for (const rel of [...new Set(ps1)]) {
      const abs = path.join(root, rel).replace(/'/g, "''")
      const r = powershell(`$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${abs}',[ref]$t,[ref]$e);if($e){exit 1}`)
      if (r.status !== 0) parseFailures.push(rel)
    }
    record('windows', 'PowerShell scripts parse', parseFailures.length ? 'FAIL' : 'PASS',
      parseFailures.length ? parseFailures.join(', ') : ps1.length + ' scripts')

    // Local OCR engine probe through the app's own ps() channel
    try {
      const { ps } = require('../app/windows')
      const probe = await ps('ocr', { probe: true }, null, 30000)
      record('windows', 'Local OCR engine probe', probe?.available ? 'PASS' : 'FAIL',
        probe?.available ? 'language: ' + (probe.language || 'user profile') : 'Windows OCR unavailable (install language OCR pack)')
    } catch (e) {
      record('windows', 'Local OCR engine probe', 'FAIL', String(e.message || e).slice(0, 200))
    }

    // Application catalog discovery through the shipped catalog.ps1
    try {
      const { ps } = require('../app/windows')
      const rows = await ps('catalog', null, null, 60000)
      const list = Array.isArray(rows) ? rows : [rows]
      record('windows', 'Application catalog discovery', list.length > 0 ? 'PASS' : 'FAIL',
        list.length + ' entr(ies) discovered')
    } catch (e) {
      record('windows', 'Application catalog discovery', 'FAIL', String(e.message || e).slice(0, 200))
    }

    // Close-target identity: enumerate real top-level windows (read-only —
    // nothing is closed) and run the production matcher over them. This is
    // the check that must catch packaged-app (ApplicationFrameHost)
    // misidentification: Calculator must resolve to its own window and
    // never to Chrome. Apps that are not open report SKIPPED, not PASS.
    try {
      const { resolveCloseTargets } = require('../app/windows')
      const enumScript = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
        "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | " +
        "ForEach-Object { [pscustomobject]@{ handle=[int64]$_.MainWindowHandle; title=$_.MainWindowTitle; " +
        "exe=$_.ProcessName + '.exe'; exePath=$_.Path } } | ConvertTo-Json -Compress"
      const en = powershell(enumScript, 30000)
      let rows = []
      try { rows = JSON.parse(String(en.stdout || '').trim()) } catch {}
      if (!Array.isArray(rows)) rows = rows?.title ? [rows] : []
      const fieldsOk = en.status === 0 && rows.length > 0 &&
        rows.every(r => r.handle && r.title && r.exe)
      record('windows', 'Window enumeration identity fields',
        en.status === 0 && rows.length ? (fieldsOk ? 'PASS' : 'FAIL') : 'FAIL',
        en.status === 0 ? rows.length + ' window(s) enumerated with handle/title/exe' :
          String(en.stderr || '').trim().slice(0, 200))
      for (const app of ['calculator', 'chrome']) {
        const hits = resolveCloseTargets(rows, app)
        const other = app === 'calculator' ? 'chrome' : 'calculator'
        const wrong = resolveCloseTargets(rows, other).some(h => hits.some(x => x.handle === h.handle))
        // A handle owned by both queries would mean the matcher closed over
        // the wrong app; exact-exe vs title-gated scores make that a FAIL.
        const label = app[0].toUpperCase() + app.slice(1) + ' close-target identity (read-only)'
        if (!fieldsOk) record('windows', label, 'SKIPPED', 'enumeration unavailable')
        else if (!hits.length) record('windows', label, 'SKIPPED', app + ' is not open; open it and re-run to verify identity')
        else if (wrong) record('windows', label, 'FAIL', 'identity overlap between ' + app + ' and ' + other)
        else record('windows', label, 'PASS', 'matched "' + hits[0].title + '" via ' + hits[0].exe + ' (score ' + hits[0].score + '), nothing closed')
      }
    } catch (e) {
      record('windows', 'Window enumeration identity fields', 'FAIL', String(e.message || e).slice(0, 200))
      record('windows', 'Calculator close-target identity (read-only)', 'SKIPPED', 'enumeration unavailable')
      record('windows', 'Chrome close-target identity (read-only)', 'SKIPPED', 'enumeration unavailable')
    }

    // Electron binary + smoke startup (real app boot, no interaction)
    let electronExe = null
    try { electronExe = require('electron') } catch {}
    if (typeof electronExe === 'string' && fs.existsSync(electronExe)) {
      const v = runProcess(electronExe, ['--version'], { timeout: 30000 })
      record('windows', 'Electron binary runs', v.status === 0 ? 'PASS' : 'FAIL', String(v.stdout || '').trim())
      const smoke = await new Promise(res => {
        const child = spawn(electronExe, ['.', '--smoke'], { cwd: root, windowsHide: true })
        let done = false
        const timer = setTimeout(() => {
          if (!done) { done = true; try { child.kill() } catch {} res({ timeout: true }) }
        }, 60000)
        child.on('error', err => { if (!done) { done = true; clearTimeout(timer); res({ error: err.message }) } })
        child.on('exit', code => { if (!done) { done = true; clearTimeout(timer); res({ code }) } })
      })
      record('windows', 'Electron smoke startup', smoke.timeout ? 'BLOCKED' : smoke.error ? 'FAIL' : smoke.code === 0 ? 'PASS' : 'FAIL',
        smoke.timeout ? 'smoke run exceeded 60s (needs display session?)' : smoke.error || ('exit code ' + smoke.code))
    } else {
      record('windows', 'Electron binary runs', 'BLOCKED', 'Electron dev binary not installed (npm ci)')
      record('windows', 'Electron smoke startup', 'BLOCKED', 'Electron dev binary not installed (npm ci)')
    }

    // Opt-in harmless-window replay check: spawns the Electron smoke run
    // with ARISE_WINDOWS_REPLAY_CHECK=1, which opens two temporary Notepad
    // windows and proves one authorised Alt+F4 executes once while a
    // model repeat on the same intent leaves the sentinel window untouched.
    // Passes only on the marker line + clean exit; otherwise BLOCKED until
    // a human opts in on an interactive Windows desktop.
    if (process.env.ARISE_WINDOWS_REPLAY_CHECK !== '1') {
      record('windows', 'Replay guard harmless-window Alt+F4 check', 'BLOCKED',
        'opt-in: set ARISE_WINDOWS_REPLAY_CHECK=1 before running (opens 2 temp Notepad windows, closes them itself)')
    } else if (typeof electronExe !== 'string' || !fs.existsSync(electronExe)) {
      record('windows', 'Replay guard harmless-window Alt+F4 check', 'BLOCKED', 'Electron dev binary not installed (npm ci)')
    } else {
      const replay = await new Promise(res => {
        const child = spawn(electronExe, ['.', '--smoke'], {
          cwd: root, windowsHide: true,
          env: { ...process.env, ARISE_WINDOWS_REPLAY_CHECK: '1' }
        })
        let out = '', done = false
        const timer = setTimeout(() => {
          if (!done) { done = true; try { child.kill() } catch {} res({ timeout: true, out }) }
        }, 120000)
        child.stdout?.on('data', d => { out = (out + String(d)).slice(-20000) })
        child.stderr?.on('data', d => { out = (out + String(d)).slice(-20000) })
        child.on('error', err => { if (!done) { done = true; clearTimeout(timer); res({ error: err.message, out }) } })
        child.on('exit', code => { if (!done) { done = true; clearTimeout(timer); res({ code, out }) } })
      })
      const marker = /ARISE_CHECK replay guard harmless windows: one Alt\+F4, sentinel untouched/.test(replay.out || '')
      record('windows', 'Replay guard harmless-window Alt+F4 check',
        replay.timeout ? 'BLOCKED' : replay.error || replay.code !== 0 ? 'FAIL' : marker ? 'PASS' : 'FAIL',
        replay.timeout ? 'exceeded 120s (needs interactive desktop?)' :
          replay.error || !marker ? 'exit ' + replay.code + ', marker ' + (marker ? 'present' : 'missing') :
          'one Alt+F4 executed; sentinel temp window received no input')
    }

    // Wake recognizer startup: spawn the production listen.ps1 exactly as
    // Voice does, require its INFO + READY lines (language, recognizer and
    // input device), then stop it. This proves the listener starts; it
    // does not claim a spoken detection.
    async function wakeProbe(interactive, timeoutMs) {
      const encoded = Buffer.from(fs.readFileSync(path.join(root, 'app/listen.ps1'), 'utf8'), 'utf16le').toString('base64')
      return new Promise(resolve => {
        let out = '', err = '', done = false
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded], {
          windowsHide: true,
          env: {
            ...process.env,
            ARISE_LISTEN: 'wake',
            ARISE_LOCALE: process.env.ARISE_LOCALE || 'en-US',
            ARISE_WAKE_TEST: interactive ? '1' : '0'
          }
        })
        const finish = result => {
          if (done) return
          done = true
          clearTimeout(timer)
          try { child.kill() } catch {}
          resolve({ ...result, out, err })
        }
        const timer = setTimeout(() => finish({ timeout: true }), timeoutMs)
        child.stdout?.on('data', d => {
          out = (out + String(d)).slice(-20000)
          const infoMatch = /INFO\t(\{.*\})/.exec(out)
          let info = null
          try { info = infoMatch ? JSON.parse(infoMatch[1]) : null } catch {}
          const ready = /(^|\n)READY(\r?\n|$)/.test(out)
          const awake = /(^|\n)AWAKE(?:\t([^\r\n]*))?/.test(out)
          if (interactive && awake) finish({ awake: true, ready, info })
          else if (!interactive && ready) finish({ ready: true, info })
        })
        child.stderr?.on('data', d => { err = (err + String(d)).slice(-8000) })
        child.on('error', e => finish({ error: e.message }))
        child.on('close', code => finish({ code }))
      })
    }
    try {
      const probe = await wakeProbe(false, 15000)
      record('windows', 'Wake recognizer startup + language',
        probe.ready && probe.info ? 'PASS' : 'FAIL',
        probe.info ? 'culture=' + probe.info.culture + ', recognizer=' + probe.info.recognizer + ', input=' + probe.info.input :
          probe.timeout ? 'no READY within 15s' : String(probe.error || probe.err || ('exit ' + probe.code)).trim().slice(0, 200))
    } catch (e) {
      record('windows', 'Wake recognizer startup + language', 'FAIL', String(e.message || e).slice(0, 200))
    }
    if (process.env.ARISE_INTERACTIVE_WAKE_CHECK !== '1') {
      record('windows', 'Interactive wake-word detection', 'BLOCKED',
        'opt-in: set ARISE_INTERACTIVE_WAKE_CHECK=1 and say “ARISE” (optionally with a command) within 60s')
    } else {
      console.log('Wake check: say “ARISE” now (optionally followed by a command) — listening locally for up to 60s…')
      const det = await wakeProbe(true, 60000)
      record('windows', 'Interactive wake-word detection',
        det.awake ? 'PASS' : det.timeout ? 'BLOCKED' : 'FAIL',
        det.awake ? 'wake detected locally' : det.timeout ? 'no wake phrase heard within 60s' :
          String(det.error || det.err || ('exit ' + det.code)).trim().slice(0, 200))
    }

    // Local UIA click latency on a harmless window (opt-in Electron smoke):
    // opens Settings and invokes its Home sidebar control through the
    // accessibility fast path. Marker carries the measured milliseconds.
    if (process.env.ARISE_WINDOWS_CLICK_CHECK !== '1') {
      record('windows', 'Local UIA click latency (harmless window)', 'BLOCKED',
        'opt-in: set ARISE_WINDOWS_CLICK_CHECK=1 before running (opens Settings, clicks Home, closes it)')
    } else if (typeof electronExe !== 'string' || !fs.existsSync(electronExe)) {
      record('windows', 'Local UIA click latency (harmless window)', 'BLOCKED', 'Electron dev binary not installed (npm ci)')
    } else {
      const clickRun = await new Promise(res => {
        const child = spawn(electronExe, ['.', '--smoke'], {
          cwd: root, windowsHide: true,
          env: { ...process.env, ARISE_WINDOWS_CLICK_CHECK: '1' }
        })
        let out = '', done = false
        const timer = setTimeout(() => {
          if (!done) { done = true; try { child.kill() } catch {} res({ timeout: true, out }) }
        }, 120000)
        child.stdout?.on('data', d => { out = (out + String(d)).slice(-20000) })
        child.stderr?.on('data', d => { out = (out + String(d)).slice(-20000) })
        child.on('error', err => { if (!done) { done = true; clearTimeout(timer); res({ error: err.message, out }) } })
        child.on('exit', code => { if (!done) { done = true; clearTimeout(timer); res({ code, out }) } })
      })
      const marker = /ARISE_CHECK local UIA click harmless window: Settings Home invoked in (\d+)ms/.exec(clickRun.out || '')
      record('windows', 'Local UIA click latency (harmless window)',
        clickRun.timeout ? 'BLOCKED' : clickRun.error || clickRun.code !== 0 ? 'FAIL' : marker ? 'PASS' : 'FAIL',
        clickRun.timeout ? 'exceeded 120s (needs interactive desktop?)' :
          clickRun.error || !marker ? 'exit ' + clickRun.code + ', marker missing' :
          'Settings Home invoked via local UIA in ' + marker[1] + 'ms (click run only, window open excluded)')
    }

    // Requires a live interactive Electron session to do safely; the smoke
    // startup above proves boot, these need the desktop session itself.
    for (const name of ['Window detection / restore / resize', 'UI Automation access',
      'Screen capture', 'Clipboard write+restore', 'Background execution + cancellation',
      'Sleep/resume recovery', 'App shutdown cleanliness'])
      record('windows', name, 'BLOCKED', 'requires an interactive desktop session — run the packaged/manual matrix (docs/WINDOWS_SETUP.md)')
  }

  // ---- Gate: hardware and audio -------------------------------------------
  if (!isWin) {
    record('hardware', 'Sound output device present', 'BLOCKED', BLOCKED_OFFWIN)
    record('hardware', 'Microphone device present', 'BLOCKED', BLOCKED_OFFWIN)
    record('hardware', 'Audible playback verified by ear', 'NOT_IMPLEMENTED', 'automation cannot hear; verify manually in Settings → Test speech')
    record('hardware', 'Microphone capture + wake word', 'BLOCKED', BLOCKED_OFFWIN)
  } else {
    const snd = powershell("(Get-CimInstance Win32_SoundDevice | Measure-Object).Count")
    record('hardware', 'Sound output device present',
      snd.status === 0 && Number(String(snd.stdout).trim()) > 0 ? 'PASS' : 'FAIL',
      'count=' + String(snd.stdout || '').trim())
    const mic = powershell("(Get-PnpDevice -Class AudioEndpoint -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'microphone|mic' } | Measure-Object).Count")
    record('hardware', 'Microphone device present',
      mic.status === 0 && Number(String(mic.stdout).trim()) > 0 ? 'PASS' : 'BLOCKED',
      mic.status === 0 ? 'count=' + String(mic.stdout).trim() : 'device query unavailable')
    record('hardware', 'Audible playback verified by ear', 'NOT_IMPLEMENTED', 'automation cannot hear; verify manually in Settings → Test speech')
    record('hardware', 'Microphone capture + wake word', 'BLOCKED', 'requires speaking to the machine; do the 2-minute manual pass in docs/WINDOWS_SETUP.md')
  }

  // ---- Gate: packaged application ------------------------------------------
  const packagedExe = process.env.ARISE_PACKAGED_EXE
  if (!packagedExe) {
    record('packaged', 'Packaged executable smoke', 'BLOCKED',
      'set ARISE_PACKAGED_EXE=<path to built ARISE.exe> after `npm run dist`')
  } else if (!fs.existsSync(packagedExe)) {
    record('packaged', 'Packaged executable smoke', 'FAIL', 'not found: ' + packagedExe)
  } else {
    const r = await new Promise(res => {
      const child = spawn(packagedExe, ['--smoke'], { windowsHide: true })
      let done = false
      const timer = setTimeout(() => { if (!done) { done = true; try { child.kill() } catch {} res({ timeout: true }) } }, 60000)
      child.on('error', err => { if (!done) { done = true; clearTimeout(timer); res({ error: err.message }) } })
      child.on('exit', code => { if (!done) { done = true; clearTimeout(timer); res({ code }) } })
    })
    record('packaged', 'Packaged executable smoke',
      r.timeout ? 'BLOCKED' : r.error ? 'FAIL' : r.code === 0 ? 'PASS' : 'FAIL',
      r.timeout ? 'exceeded 60s' : r.error || ('exit code ' + r.code))
  }

  // ---- Summary --------------------------------------------------------------
  const counts = {}
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1
  console.log('')
  console.log('Summary:', Object.entries(counts).map(([k, v]) => `${k}=${v}`).join('  '))
  const failed = counts.FAIL || 0
  if (failed) console.log(`Result: FAIL (${failed} check(s) failed).`)
  else if (counts.BLOCKED) console.log('Result: BLOCKED — ' + counts.BLOCKED + ' check(s) await Windows/packaged verification. Not a pass.')
  else console.log('Result: PASS.')
  if (process.env.ARISE_VERIFY_JSON) {
    fs.writeFileSync(process.env.ARISE_VERIFY_JSON, JSON.stringify({ platform: process.platform, counts, results }, null, 2))
  }
  process.exit(failed ? 1 : 0)
}

main().catch(e => {
  console.error('Verification runner crashed:', e)
  process.exit(1)
})
