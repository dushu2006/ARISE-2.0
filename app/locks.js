'use strict'
// Per-resource FIFO locks for background execution.
//
// The desktop input itself stays globally exclusive (there is one keyboard),
// but passive per-application work — captures, vision reads, file-bound
// steps — only needs to serialise against work on the *same* application.
// Independent applications proceed concurrently. Waiters are FIFO, honour
// AbortSignal, and can time out instead of queueing forever.

class ResourceLocks {
  constructor() {
    this.queues = new Map() // key -> { holder: token|null, waiters: [] }
  }
  entry(key) {
    let e = this.queues.get(key)
    if (!e) {
      e = { holder: null, waiters: [] }
      this.queues.set(key, e)
    }
    return e
  }
  acquire(key, { signal, timeoutMs = 0 } = {}) {
    signal?.throwIfAborted()
    const entry = this.entry(key)
    return new Promise((resolve, reject) => {
      if (!entry.holder && !entry.waiters.length) {
        const token = {}
        entry.holder = token
        resolve(this.releaseFor(key, token))
        return
      }
      const waiter = { token: {}, resolve, reject, timer: null, onAbort: null }
      const cleanup = () => {
        if (waiter.timer) clearTimeout(waiter.timer)
        if (waiter.onAbort && signal) signal.removeEventListener('abort', waiter.onAbort)
      }
      waiter.cleanup = cleanup
      if (timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          this.removeWaiter(entry, waiter)
          cleanup()
          reject(Error('Timed out waiting for resource ' + key + '.'))
        }, timeoutMs)
      }
      if (signal) {
        waiter.onAbort = () => {
          this.removeWaiter(entry, waiter)
          cleanup()
          const err = Error('Interrupted while waiting for ' + key + '.')
          err.name = 'AbortError'
          reject(err)
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      entry.waiters.push(waiter)
    })
  }
  removeWaiter(entry, waiter) {
    const i = entry.waiters.indexOf(waiter)
    if (i >= 0) entry.waiters.splice(i, 1)
  }
  releaseFor(key, token) {
    let released = false
    return () => {
      if (released) return
      released = true
      const entry = this.queues.get(key)
      if (!entry || entry.holder !== token) return
      entry.holder = null
      const next = entry.waiters.shift()
      if (next) {
        next.cleanup?.()
        entry.holder = next.token
        next.resolve(this.releaseFor(key, next.token))
      } else {
        this.queues.delete(key)
      }
    }
  }
  async withLock(key, fn, options) {
    const release = await this.acquire(key, options)
    try {
      return await fn()
    } finally {
      release()
    }
  }
  snapshot() {
    return [...this.queues.entries()].map(([key, e]) => ({
      key,
      held: !!e.holder,
      waiting: e.waiters.length
    }))
  }
  keyForTarget(t) {
    if (!t) return 'app:none'
    return 'app:' + (t.pid || t.exe || t.handle || 'unknown')
  }
}

module.exports = { ResourceLocks }
