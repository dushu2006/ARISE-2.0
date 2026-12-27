'use strict'
// Release-readiness gate: `npm run release:ready`.
// Runs the unit suite, the headless diagnostic, the benchmark and (on
// Windows) the PowerShell parse checks. Each step is named; any failure
// fails the gate. Packaging itself stays a separate, explicit step
// (`npm run dist`) so this report never silently builds an installer.
const { spawnSync } = require('node:child_process')

const steps = [
  ['unit tests', ['npm', ['test']]],
  ['diagnostic', ['node', ['tools/diagnose.cjs']]],
  ['benchmark', ['node', ['tools/bench-windows.cjs']]],
  ['powershell parse checks', ['node', ['tools/check-powershell.cjs']]]
]
let failed = 0
for (const [label, [cmd, args]] of steps) {
  console.log(`\n=== ${label} ===`)
  const isNpm = cmd === 'npm'
  const r = spawnSync(isNpm ? (process.platform === 'win32' ? 'npm.cmd' : 'npm') : process.execPath,
    isNpm ? args : args, { stdio: 'inherit', shell: false })
  const ok = r.status === 0
  console.log(`--- ${label}: ${ok ? 'PASS' : 'FAIL'} ---`)
  if (!ok) failed++
}
console.log(failed ? `\nRelease readiness: FAIL (${failed} step(s)).` : '\nRelease readiness: PASS (package with `npm run dist` when ready).')
process.exit(failed ? 1 : 0)
