'use strict'
// PowerShell parse-check for every .ps1 the app ships: `npm run check:powershell`.
// Windows-only (uses the real PowerShell parser). Elsewhere it reports a
// skip — a skip is never presented as a pass for Windows behaviour.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

if (process.platform !== 'win32') {
  console.log('SKIP: PowerShell parse checks require Windows. Run on the target PC:')
  console.log('      npm run check:powershell')
  process.exit(0)
}

const root = path.join(__dirname, '..')
const files = ['app/catalog.ps1', 'app/battery.ps1', 'app/ocr.ps1', ...listPs1(path.join(root, 'checks'))]
  .filter((v, i, a) => a.indexOf(v) === i)
function listPs1(dir) {
  try { return fs.readdirSync(dir).filter(f => f.endsWith('.ps1')).map(f => path.join('checks', f)) }
  catch { return [] }
}

let failed = 0
for (const rel of files) {
  const abs = path.join(root, rel)
  const script = `$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${abs.replace(/'/g, "''")}',[ref]$t,[ref]$e);if($e){$e|ForEach-Object{$_.Message};exit 1}`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', timeout: 60000 })
  if (r.status === 0) console.log('PASS', rel)
  else {
    failed++
    console.log('FAIL', rel, (r.stdout || r.stderr || '').trim().slice(0, 400))
  }
}
console.log(failed ? `${failed} file(s) failed to parse.` : `All ${files.length} scripts parse cleanly.`)
process.exit(failed ? 1 : 0)
