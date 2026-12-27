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
    this.activeTraces = new Map()
    this.completedTraces = []
  }
  // End-to-end trace: one id spans a whole interaction (wake → route →
  // plan → act → verify → speak → complete). Stages are timestamps;
  // endTrace converts them into per-segment samples ('trace:<segment>')
  // so the existing P50/P95/P99 reporting covers each leg of the journey,
  // and keeps the last 25 completed traces for inspection.
  beginTrace(id, meta = {}) {
    if (!id) return null
    const trace = {
      id,
      meta,
      start: performance.now(),
      stages: new Map()
    }
    this.activeTraces.set(id, trace)
    return trace
  }
  stage(id, name) {
    const trace = this.activeTraces.get(id)
    if (!trace || !name) return false
    if (!trace.stages.has(name)) trace.stages.set(name, performance.now())
    return true
  }
  endTrace(id) {
    const trace = this.activeTraces.get(id)
    if (!trace) return null
    this.activeTraces.delete(id)
    const order = [...trace.stages.entries()].sort((a, b) => a[1] - b[1])
    const segments = {}
    let prev = trace.start
    for (const [name, at] of order) {
      const dur = Math.max(0, at - prev)
      segments[name] = Math.round(dur)
      this.mark('trace:' + name, dur)
      prev = at
    }
    const total = Math.max(0, performance.now() - trace.start)
    const done = {
      id,
      meta: trace.meta,
      at: new Date().toISOString(),
      total: Math.round(total),
      segments
    }
    this.completedTraces.push(done)
    if (this.completedTraces.length > 25) this.completedTraces.splice(0, this.completedTraces.length - 25)
    return done
  }
  traces() {
    return [...this.completedTraces]
  }
  snapshotFull() {
    return { stages: this.snapshot(), traces: this.traces(), active: this.activeTraces.size }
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
    this.activeTraces.clear()
    this.completedTraces = []
  }
}

module.exports = { Perf }
