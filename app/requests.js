'use strict'
// Execution-ownership ledger: one finalized utterance / provider tool call
// may execute at most once, even when the transport retransmits it, the
// model emits it twice under different call ids in later provider turns, or
// the session reconnects and the provider resends it.
//
// Identity priority (strongest first):
//   intentId    — one proven user instruction (a Live/Realtime user speech
//                 turn, or a standard-voice utterance). A fresh provider
//                 toolCallId is NOT a new intent: model-generated calls
//                 after a result, with no new user input, reuse this key.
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
// call never runs. Aliases let one execution be found by any of its stable
// ids (intent, tool call, utterance, request) after a reconnect.
const { createHash } = require('node:crypto')

function normalizeRequestText(text) {
  return String(text || '').trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '').trim()
}

function hashForTrace(text) {
  return createHash('sha256').update(String(text || '')).digest('hex').slice(0, 12)
}

function targetIdentity(t) {
  if (!t) return 'none'
  return [t.handle || 0, t.pid || 0, String(t.exe || '').toLowerCase(),
    normalizeRequestText(t.title || '')].join(':')
}

// Canonical signature of one requested side effect, used by Runtime's
// perform() guard and the plan engine's idempotency keys. Literal payloads
// (typed text, message bodies) are hashed so traces/keys never carry them.
function effectSignatureFor(action, value) {
  const norm = v => normalizeRequestText(v)
  switch (action) {
    case 'keys':
      return 'keys:' + norm(value)
    case 'click':
    case 'point': {
      const o = value && typeof value === 'object' ? value : null
      const label = o ? (o.label || '') : String(value || '')
      const where = label ? 'label:' + norm(label) :
        (o && Number.isFinite(o.x) && Number.isFinite(o.y) ? `xy:${Math.round(o.x)},${Math.round(o.y)}` : 'cursor')
      return `click:${where}:${o?.button === 'right' ? 'right' : 'left'}:${o?.count === 2 ? 2 : 1}`
    }
    case 'window':
      return 'window:' + norm(value?.op || '')
    case 'close-app':
      return 'close-app:' + norm(String(value || '').replace(/\.exe$/, ''))
    case 'type':
      return 'type:' + hashForTrace(value)
    case 'message':
      return 'message:' + norm(value?.contact || '') + ':' + hashForTrace(value?.text || '')
    case 'screenshot':
      return 'screenshot:' + (value?.save ? 'save' : 'clipboard')
    case 'open':
      return 'open:' + norm(value)
    case 'site':
    case 'chromeSite':
      return action + ':' + norm(value)
    default:
      return action + ':' + norm(typeof value === 'string' ? value : JSON.stringify(value || ''))
  }
}

const CONSEQUENTIAL_ACTIONS = new Set(['keys', 'click', 'type', 'window', 'close-app',
  'message', 'screenshot'])

class ExecutionLedger {
  constructor({ ttlMs = 600000, maxEntries = 1000, now = () => Date.now() } = {}) {
    this.ttlMs = ttlMs
    this.maxEntries = maxEntries
    this.now = now
    this.entries = new Map()
    this.aliases = new Map() // alias key -> primary key
  }
  keysFor({ intentId, toolCallId, utteranceId, requestId, sessionId, turnId, text } = {}) {
    const keys = []
    const norm = normalizeRequestText(text)
    if (intentId) keys.push('intent:' + intentId + ':' + (norm || 'operate'))
    if (toolCallId) keys.push('tool:' + toolCallId)
    if (utteranceId) keys.push('utt:' + utteranceId)
    if (requestId) keys.push('req:' + requestId)
    if (sessionId && turnId && norm) keys.push('turn:' + sessionId + ':' + turnId + ':' + norm)
    return keys
  }
  keyFor(ids = {}) {
    return this.keysFor(ids)[0] || null
  }
  _resolve(key) {
    if (!key) return null
    const primary = this.aliases.get(key) || key
    return this.entries.get(primary) || null
  }
  _drop(entry) {
    this.entries.delete(entry.key)
    for (const k of entry.keys || [entry.key]) if (this.aliases.get(k) === entry.key) this.aliases.delete(k)
  }
  prune() {
    const at = this.now()
    for (const entry of [...this.entries.values()]) {
      if (entry.state !== 'running' && at - entry.settledAt > this.ttlMs) this._drop(entry)
    }
    while (this.entries.size > this.maxEntries) {
      let dropped = false
      for (const entry of this.entries.values()) {
        if (entry.state !== 'running') { this._drop(entry); dropped = true; break }
      }
      if (!dropped) break // never evict a running execution
    }
  }
  // Returns {duplicate:false, entry} when the caller owns execution, or
  // {duplicate:true, entry} when an identical logical request is already
  // running or has settled under ANY of its stable ids. entry.promise
  // always resolves to the single result string for this logical request.
  claim(key, meta = {}, aliases = []) {
    this.prune()
    for (const candidate of [key, ...aliases]) {
      const existing = this._resolve(candidate)
      if (existing) return { duplicate: true, entry: existing }
    }
    let resolve
    const promise = new Promise(r => { resolve = r })
    const entry = {
      key,
      keys: [key, ...aliases],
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
    for (const alias of aliases) this.aliases.set(alias, key)
    return { duplicate: false, entry }
  }
  settle(key, result, { cancelled = false } = {}) {
    const entry = this._resolve(key)
    if (!entry || entry.state !== 'running') return false
    entry.state = cancelled ? 'cancelled' : 'completed'
    entry.result = String(result)
    entry.settledAt = this.now()
    entry.resolve(entry.result)
    this.prune()
    return true
  }
  get(key) {
    return this._resolve(key)
  }
  has(key) {
    return !!this._resolve(key)
  }
  get size() {
    return this.entries.size
  }
}

module.exports = {
  ExecutionLedger,
  normalizeRequestText,
  hashForTrace,
  targetIdentity,
  effectSignatureFor,
  CONSEQUENTIAL_ACTIONS
}
