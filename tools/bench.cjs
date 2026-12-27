'use strict'
// Reproducible local micro-benchmark for the parts of ARISE that run without
// Windows, Electron or a network: intent routing and the acknowledgement
// policy. Run with: node tools/bench.cjs
//
// Numbers from this script describe JIT-warm logic cost on the machine that
// runs it. They are NOT a substitute for end-to-end measurements on the
// target Windows PC (IPC, PowerShell dispatch, provider and audio latency
// dominate there). See docs/PERFORMANCE_BASELINE.md.
const { route } = require('../app/router')
const { shouldAckOnStart } = require('../app/ack')
const { defaults } = require('../app/store')

const samples = [
  'open calculator',
  'open chrome',
  'system status',
  'what is psychology',
  'search youtube for comedy videos',
  'remind me in 5 minutes to stretch'
]

function bench(label, fn, n) {
  const ts = []
  for (let i = 0; i < n; i++) {
    const a = performance.now()
    fn()
    ts.push(performance.now() - a)
  }
  ts.sort((x, y) => x - y)
  const pick = q => ts[Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1))].toFixed(3)
  console.log(`${label} n=${n} p50=${pick(0.5)}ms p95=${pick(0.95)}ms p99=${pick(0.99)}ms max=${ts.at(-1).toFixed(3)}ms`)
}

for (const s of samples) bench(JSON.stringify(s), () => route(s), 2000)
bench('shouldAckOnStart(defaults)', () => shouldAckOnStart(defaults, {}), 20000)
