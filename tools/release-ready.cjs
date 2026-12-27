'use strict'
// Release-readiness gate: `npm run release:ready`.
//
// Four gates, labelled honestly:
//   1. Cross-platform automated checks (unit tests, diagnostic, benchmark,
//      PowerShell parse checks — parse checks skip off Windows).
//   2. Windows integration checks (tools/test-windows.cjs windows gate).
//      Off Windows this gate is BLOCKED, never a pass.
//   3. Hardware and audio verification (inside test-windows.cjs; several
//      items inherently need a human at the machine).
//   4. Packaged application verification (ARISE_PACKAGED_EXE smoke;
//      BLOCKED until an installer is built with `npm run dist`).
// Packaging itself stays a separate, explicit step so this gate never
// silently builds an installer. Exit 1 only on genuine FAIL steps.
const { spawnSync } = require('node:child_process')

const isWin = process.platform === 'win32'
const npm = isWin ? 'npm.cmd' : 'npm'
const steps = [
  ['Gate 1 · cross-platform: unit tests', npm, ['test']],
  ['Gate 1 · cross-platform: diagnostic', process.execPath, ['tools/diagnose.cjs']],
  ['Gate 1 · cross-platform: benchmark', process.execPath, ['tools/bench-windows.cjs']],
  ['Gate 1 · cross-platform: powershell parse', process.execPath, ['tools/check-powershell.cjs']],
  ['Gate 2+3 · windows integration + hardware/audio', process.execPath, ['tools/test-windows.cjs']]
]
let failed = 0
for (const [label, cmd, args] of steps) {
  console.log(`\n=== ${label} ===`)
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: false })
  const ok = r.status === 0
  let verdict = ok ? 'PASS' : 'FAIL'
  if (ok && label.startsWith('Gate 2') && !isWin) verdict = 'BLOCKED (awaiting Windows — not a pass)'
  if (ok && label.startsWith('Gate 1 · cross-platform: powershell') && !isWin) verdict = 'PASS (parse checks skipped off Windows)'
  console.log(`--- ${label}: ${verdict} ---`)
  if (!ok) failed++
}

console.log('\n=== Gate 4 · packaged application ===')
if (process.env.ARISE_PACKAGED_EXE) {
  console.log('ARISE_PACKAGED_EXE set — packaged smoke runs inside tools/test-windows.cjs above.')
} else {
  console.log('BLOCKED — build with `npm run dist`, then set ARISE_PACKAGED_EXE=<path> and re-run.')
}

console.log(failed ? `\nRelease readiness: FAIL (${failed} step(s)).` :
  '\nRelease readiness: PASS for all executable gates. BLOCKED gates above still need Windows/packaged verification — not a full pass.')
process.exit(failed ? 1 : 0)
