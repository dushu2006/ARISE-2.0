'use strict'
// Single-command performance report: `npm run bench` (alias bench:windows).
//
// Measures what can be measured without a microphone, speaker or Windows
// desktop: intent routing, ack policy, workflow generalise/bind, capability
// circuit-breaker decisions, and trace overhead — plus process CPU/memory.
// On the target Windows PC the same command also reports platform info for
// correlation with in-app E2E traces (wake→…→first-audio segments recorded
// by app/perf.js). Logic numbers are NOT end-to-end latency; the in-app
// perf snapshot and a real voice session remain the source for E2E.
const os = require('node:os')
const { route } = require('../app/router')
const { shouldAckOnStart } = require('../app/ack')
const { defaults } = require('../app/store')
const { Perf } = require('../app/perf')
const { parseWakeText } = require('../app/wake')
const { generalize, bindParams } = require('../app/workflows')
const { BreakerRegistry } = require('../app/circuit')

const N = 2000
function bench(label, fn, n = N) {
  fn() // warm-up
  const ts = []
  for (let i = 0; i < n; i++) {
    const a = performance.now()
    fn()
    ts.push(performance.now() - a)
  }
  ts.sort((x, y) => x - y)
  const pick = p => ts[Math.min(ts.length - 1, Math.ceil(p * ts.length) - 1)]
  console.log(
    `${label.padEnd(38)} p50=${pick(0.5).toFixed(3)}ms p95=${pick(0.95).toFixed(3)}ms ` +
    `p99=${pick(0.99).toFixed(3)}ms max=${ts.at(-1).toFixed(3)}ms (n=${n})`)
  return ts
}

console.log('ARISE bench —', os.platform(), os.arch(), 'Node', process.version,
  '| CPUs:', os.cpus().length, '| free mem:', Math.round(os.freemem() / 1048576), 'MB')
for (const phrase of ['open calculator', 'open chrome', 'bring back the chrome window',
  'search youtube for comedy videos', 'remind me in 5 minutes to stretch', 'system status',
  'click Settings', 'click the first result', 'click this button', 'Arise, open Chrome'])
  bench(`route: ${phrase}`, () => route(phrase))
bench('ack policy shouldAckOnStart', () => shouldAckOnStart(defaults, {}))
bench('wake trailing-command parse', () => parseWakeText('Arise, open Chrome'), 1000)
const wf = generalize('find me ar maps channel videos to watch', ['search ar maps channel'])
bench('workflow bindParams', () => bindParams(wf, 'find me berlin hotels videos to watch'), 1000)
bench('workflow generalize', () => generalize('find me ar maps channel videos to watch',
  ['search ar maps channel']), 200)
const registry = new BreakerRegistry()
const breaker = registry.forKey('bench|vision')
bench('circuit breaker available/record', () => {
  breaker.available()
  breaker.recordSuccess()
}, 1000)
const perf = new Perf()
bench('trace begin+4 stages+end', () => {
  perf.beginTrace('b')
  perf.stage('b', 'routed'); perf.stage('b', 'planned')
  perf.stage('b', 'spoken'); perf.stage('b', 'complete')
  perf.endTrace('b')
}, 1000)
const mem = process.memoryUsage()
console.log(`process: rss=${Math.round(mem.rss / 1048576)}MB heapUsed=${Math.round(mem.heapUsed / 1048576)}MB ` +
  `cpu=${JSON.stringify(process.cpuUsage())}`)
console.log('Note: logic cost only. Run a real voice session on Windows and quote ' +
  'app/perf.js trace segments (trace:*) for wake→first-audio E2E numbers.')
