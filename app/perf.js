'use strict'
// Lightweight latency instrumentation (Phase 5).
//
// Records per-stage durations in a bounded ring buffer and reports
// P50/P95/P99. This module only measures; it never fabricates numbers.
// Values are samples observed on the machine that produced them — cloud
// provider and network latency are recorded separately from local stages
// by using distinct stage names, so reports stay honest about what is local.

class Perf {
  constructor(capacity = 240) {
    this.capacity = capacity
    this.samples = new Map()
  }
  mark(stage, ms) {
    if (!stage || !Number.isFinite(ms) || ms < 0) return
    let list = this.samples.get(stage)
    if (!list) {
      list = []
      this.samples.set(stage, list)
    }
    list.push(ms)
    if (list.length > this.capacity) list.splice(0, list.length - this.capacity)
  }
  measure(stage, startedAt, now = performance.now()) {
    this.mark(stage, now - startedAt)
  }
  stats(stage) {
    const list = [...(this.samples.get(stage) || [])].sort((a, b) => a - b)
    if (!list.length) return { stage, n: 0 }
    const pick = p => list[Math.min(list.length - 1, Math.max(0, Math.ceil(p * list.length) - 1))]
    return {
      stage,
      n: list.length,
      p50: Math.round(pick(0.5)),
      p95: Math.round(pick(0.95)),
      p99: Math.round(pick(0.99)),
      max: Math.round(list.at(-1))
    }
  }
  snapshot() {
    return [...this.samples.keys()].sort().map(stage => this.stats(stage))
  }
  clear() {
    this.samples.clear()
  }
}

module.exports = { Perf }
