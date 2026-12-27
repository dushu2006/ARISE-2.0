'use strict'
// Pure helpers for the local accessibility click fast path. windows.js owns
// the persistent UIA worker and mouse dispatch; this module owns the
// short-lived identity cache and the safety predicates around invocation
// uncertainty, so both can be unit-tested without a Windows desktop.

function normalizeLabel(label) {
  return String(label || '').toLowerCase().replace(/&(?=[a-z0-9])/g, '').replace(/\s+/g, ' ').trim()
}

function cacheKeyFor(target, label, ordinal = 0, noun = '') {
  return [target?.handle || 0, target?.pid || 0, ordinal || 0, normalizeLabel(noun), normalizeLabel(label)].join('|')
}

// Short-lived UIA result cache. Entries are identity metadata only — a
// cached point is never invoked or clicked without a fresh accessibility
// resolution (the worker re-resolves by runtime id on every request) and
// a fresh window-identity check. The cache exists to detect window moves
// and to avoid repeating identical lookups inside one dispatch.
class AccessClickCache {
  constructor(ttlMs = 1000) {
    this.ttlMs = ttlMs
    this.entries = new Map()
  }
  set(key, value, now = Date.now()) {
    if (!key || !value) return
    this.entries.set(key, { value, at: now })
    this.prune(now)
  }
  get(key, now = Date.now()) {
    const entry = this.entries.get(key)
    if (!entry) return null
    if (now - entry.at > this.ttlMs) {
      this.entries.delete(key)
      return null
    }
    return entry.value
  }
  invalidate(key) {
    if (key) this.entries.delete(key)
    else this.entries.clear()
  }
  prune(now = Date.now()) {
    for (const [k, e] of this.entries)
      if (now - e.at > this.ttlMs) this.entries.delete(k)
  }
}

// Only a single left click can be served by an accessibility pattern
// invocation. Right/double clicks need real pointer input at the point.
function shouldInvokeViaUia(value) {
  if (!value || typeof value !== 'object') return true
  return value.button !== 'right' && value.count !== 2
}

// An invoke attempt whose outcome cannot be known (pattern threw, or the
// transport died after the invoking marker) must never fall back to a
// mouse click or a second dispatch: repeating it could double-click.
function isUncertainInvocation(error) {
  return !!error?.uiaUncertain || /outcome is uncertain|invocation outcome/i.test(String(error?.message || ''))
}

function isAmbiguousAccessError(error) {
  return /multiple visible controls|be more specific|fewer than .*matching controls/i.test(String(error?.message || ''))
}

function isTargetChangedError(error) {
  return /target (?:window )?(?:changed|is no longer)|no longer foreground|pointer is over a different window/i
    .test(String(error?.message || ''))
}

module.exports = {
  AccessClickCache,
  normalizeLabel,
  cacheKeyFor,
  shouldInvokeViaUia,
  isUncertainInvocation,
  isAmbiguousAccessError,
  isTargetChangedError
}
