'use strict'
// Execution-ownership ledger: one finalized utterance / provider tool call
// may execute at most once, even when the transport retransmits it, the
// model emits it twice under different call ids in the same turn, or the
// session reconnects and the provider resends it.
//
// Identity priority (strongest first):
//   toolCallId  — provider-stable id of one function call (Gemini/Realtime)
//   utteranceId — assigned by Voice to one finalized transcript segment
//   requestId   — assigned by the renderer to one typed/submitted command
//   turn key    — session+turn+normalized text; only ever a supplement for
//                 Live tool calls without a usable stable id, and scoped to
//                 a single provider turn so an intentional repeat in a
//                 later turn always executes again.
//
// Entries are retained briefly after settling so retransmissions and
// reconnect replays return the recorded outcome instead of re-executing.
// Cancelled executions stay cancelled: a late duplicate of a cancelled
// call never runs.

function normalizeRequestText(text) {
  return String(text || '').trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '').trim()
}

class ExecutionLedger {
  constructor({ ttlMs = 600000, maxEntries = 1000, now = () => Date.now() } = {}) {
    this.ttlMs = ttlMs
    this.maxEntries = maxEntries
    this.now = now
    this.entries = new Map()
  }
  keyFor({ toolCallId, utteranceId, requestId, sessionId, turnId, text } = {}) {
    if (toolCallId) return 'tool:' + toolCallId
    if (utteranceId) return 'utt:' + utteranceId
    if (requestId) return 'req:' + requestId
    if (sessionId && turnId) {
      const norm = normalizeRequestText(text)
      if (norm) return 'turn:' + sessionId + ':' + turnId + ':' + norm
    }
    return null
  }
  prune() {
    const at = this.now()
    for (const [key, entry] of this.entries) {
      if (entry.state !== 'running' && at - entry.settledAt > this.ttlMs) this.entries.delete(key)
    }
    while (this.entries.size > this.maxEntries) {
      let dropped = false
      for (const [key, entry] of this.entries) {
        if (entry.state !== 'running') { this.entries.delete(key); dropped = true; break }
      }
      if (!dropped) break // never evict a running execution
    }
  }
  // Returns {duplicate:false, entry} when the caller owns execution, or
  // {duplicate:true, entry} when an identical logical request is already
  // running or has settled. entry.promise always resolves to the single
  // result string for this logical request.
  claim(key, meta = {}) {
    this.prune()
    const existing = this.entries.get(key)
    if (existing) return { duplicate: true, entry: existing }
    let resolve
    const promise = new Promise(r => { resolve = r })
    const entry = {
      key,
      state: 'running',
      result: null,
      attempts: 1,
      meta,
      createdAt: this.now(),
      settledAt: null,
      promise,
      resolve
    }
    this.entries.set(key, entry)
    return { duplicate: false, entry }
  }
  settle(key, result, { cancelled = false } = {}) {
    const entry = this.entries.get(key)
    if (!entry || entry.state !== 'running') return false
    entry.state = cancelled ? 'cancelled' : 'completed'
    entry.result = String(result)
    entry.settledAt = this.now()
    entry.resolve(entry.result)
    this.prune()
    return true
  }
  get(key) {
    return this.entries.get(key) || null
  }
  has(key) {
    return this.entries.has(key)
  }
  get size() {
    return this.entries.size
  }
}

module.exports = { ExecutionLedger, normalizeRequestText }
