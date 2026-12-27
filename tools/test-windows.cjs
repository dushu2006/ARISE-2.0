'use strict'
// Windows integration test entry: `npm run test:windows`.
// On Windows this runs the full unit suite; off Windows it explains the
// skip (hosted/CI Linux cannot prove microphone, speaker, UIA or GPU
// behaviour, and this script will not pretend otherwise).
const { spawnSync } = require('node:child_process')

if (process.platform !== 'win32') {
  console.log('SKIP: Windows integration tests require a Windows desktop.')
  console.log('Run on the target PC:  npm run test:windows')
  console.log('Headless logic tests are available everywhere:  npm test')
  process.exit(0)
}
const r = spawnSync(process.execPath, ['--test'], { stdio: 'inherit' })
process.exit(r.status ?? 1)
