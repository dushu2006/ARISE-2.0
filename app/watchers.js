'use strict'
// Completion watchers (pass 2, §9). Every watcher completes only on a
// genuine signal — a process exiting, a download finishing (partial file
// gone + final size stable), a file changing/appearing, or a screen
// fingerprint changing. Silence/inactivity is NEVER treated as completion:
// a watcher that only observes quiet times out honestly instead.

const PARTIAL_EXT = /\.(crdownload|part|download|tmp\.part)$/i

function stripPartial(name) {
  return name.replace(PARTIAL_EXT, '')
}

function complete(detail) {
  return { type: 'complete', ...detail }
}

function createWatcher(spec, probes) {
  const type = spec.type
  const timeoutMs = spec.timeoutMs ?? ({ download: 1800000, file: 1800000, process: 1800000, 'app-window': 1800000, screen: 600000 }[type] ?? 600000)
  const intervalMs = spec.intervalMs ?? (type === 'screen' ? 4000 : 1200)
  const signal = spec.signal || null
  let timer = null,
    settled = false,
    cancelled = false
  let resolvePromise
  const promise = new Promise(res => { resolvePromise = res })
  const finish = result => {
    if (settled) return
    settled = true
    if (timer) { clearTimeout(timer); timer = null }
    resolvePromise(result)
  }
  const cancel = () => {
    cancelled = true
    finish({ type: 'cancelled' })
  }
  if (signal) {
    if (signal.aborted) { cancel(); return { promise, cancel } }
    signal.addEventListener?.('abort', cancel, { once: true })
  }

  const state = {
    baseline: undefined,
    seenPartials: new Set(),
    freshNames: new Set(),
    lastSize: new Map(),
    stable: new Map()
  }
  const deadline = Date.now() + timeoutMs

  async function pollDownload() {
    const entries = await probes.listDir(spec.dir)
    if (!entries) return null
    for (const e of entries) if (PARTIAL_EXT.test(e.name)) state.seenPartials.add(stripPartial(e.name))
    if (state.baseline === undefined) {
      state.baseline = new Set(entries.filter(e => !PARTIAL_EXT.test(e.name)).map(e => e.name))
      return null
    }
    for (const e of entries) {
      if (PARTIAL_EXT.test(e.name)) continue
      const isCandidate = spec.name ? e.name === spec.name :
        state.seenPartials.has(e.name) || !state.baseline.has(e.name)
      if (!isCandidate) continue
      const partialSibling = entries.some(x => PARTIAL_EXT.test(x.name) && stripPartial(x.name) === e.name)
      if (partialSibling || e.size <= 0) {
        state.stable.delete(e.name)
        continue
      }
      if (state.lastSize.get(e.name) === e.size && state.stable.get(e.name) >= 1)
        return complete({ kind: 'download', file: e.name, size: e.size, dir: spec.dir })
      state.stable.set(e.name, (state.stable.get(e.name) || 0) + 1)
      state.lastSize.set(e.name, e.size)
    }
    return null
  }

  async function pollFile() {
    const now = await probes.stat(spec.path)
    if (state.baseline === undefined) {
      state.baseline = now ? { size: now.size, mtimeMs: now.mtimeMs } : null
      // Baseline observed: nothing has happened yet by definition.
      if (spec.expect === 'appear' && now) return complete({ kind: 'file-appear', path: spec.path })
      return null
    }
    if (spec.expect === 'appear') {
      return now ? complete({ kind: 'file-appear', path: spec.path }) : null
    }
    if (!state.baseline && now) return complete({ kind: 'file-appear', path: spec.path })
    if (state.baseline && now && (now.size !== state.baseline.size || now.mtimeMs !== state.baseline.mtimeMs))
      return complete({ kind: 'file-change', path: spec.path, size: now.size })
    return null
  }

  async function pollProcess() {
    const alive = await probes.processAlive(spec.pid)
    if (state.baseline === undefined) {
      state.baseline = alive
      if (!alive) return complete({ kind: 'process-exit', pid: spec.pid, alreadyExited: true })
      return null
    }
    return alive ? null : complete({ kind: 'process-exit', pid: spec.pid })
  }

  async function pollScreen() {
    const fp = await probes.fingerprint(spec.id)
    if (fp === null || fp === undefined) return null // no evidence: keep waiting
    if (state.baseline === undefined) { state.baseline = fp; return null }
    return fp !== state.baseline ? complete({ kind: 'screen-change', id: spec.id }) : null
  }

  async function pollAppWindow() {
    const present = await probes.windowPresent(spec.exe)
    if (present === null || present === undefined) return null
    if (state.baseline === undefined) { state.baseline = present; return null }
    // Genuine signal: the application's window existed and is now gone.
    // Absence from the start proves nothing (app may not have opened yet).
    return state.baseline === true && present === false ?
      complete({ kind: 'app-closed', exe: spec.exe }) : null
  }

  const pollers = { download: pollDownload, file: pollFile, process: pollProcess, screen: pollScreen, 'app-window': pollAppWindow }
  const poll = pollers[type]
  if (!poll) {
    finish({ type: 'error', error: 'Unknown watcher type: ' + type })
    return { promise, cancel }
  }
  const tick = async () => {
    if (settled || cancelled) return
    if (Date.now() >= deadline) {
      finish({ type: 'timeout', kind: type })
      return
    }
    let result = null
    try {
      result = await poll()
    } catch {
      result = null // probe hiccup: keep watching until deadline
    }
    if (settled || cancelled) return
    if (result) finish(result)
    else timer = setTimeout(tick, intervalMs)
  }
  timer = setTimeout(tick, 0)
  return { promise, cancel }
}

module.exports = { createWatcher, PARTIAL_EXT }
