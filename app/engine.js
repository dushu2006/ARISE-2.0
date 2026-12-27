'use strict'
// Structured plan execution engine.
//
// Consumes a dependency graph of steps (built from a decomposed goal),
// executes each step through a caller-provided `execute(step, strategy)`
// hook, verifies outcomes, and applies bounded recovery:
//   1. primary strategy
//   2. one safe retry (only when the step is marked retry-safe)
//   3. declared alternative strategies, in order
// A step whose verified outcome does not change observable evidence counts
// as no-progress; exceeding the no-progress budget blocks the remainder of
// the plan instead of looping. Completed idempotency keys are never
// executed twice within a plan, so a recovered plan cannot duplicate an
// external side effect (message, purchase, file) that already happened.
// Snapshots are serialisable; resume() re-runs only pending steps that are
// safe to retry and reports the rest as needing review — it never blindly
// repeats an operation that may already have succeeded.

function validateGraph(steps) {
  const byId = new Map()
  steps.forEach((s, i) => {
    s.id = s.id || 's' + (i + 1)
    if (byId.has(s.id)) throw Error('Duplicate plan step id: ' + s.id)
    byId.set(s.id, s)
    s.dependsOn = [...new Set(s.dependsOn || [])]
    for (const d of s.dependsOn)
      if (d === s.id) throw Error('Plan step depends on itself: ' + s.id)
  })
  for (const s of steps)
    for (const d of s.dependsOn)
      if (!byId.has(d)) throw Error('Plan step ' + s.id + ' depends on unknown step ' + d)
  // Cycle detection via topological levels.
  const level = new Map()
  const visiting = new Set()
  const levelOf = s => {
    if (level.has(s.id)) return level.get(s.id)
    if (visiting.has(s.id)) throw Error('Plan dependency cycle at step ' + s.id)
    visiting.add(s.id)
    const deps = (s.dependsOn || []).map(d => byId.get(d))
    const value = deps.length ? 1 + Math.max(...deps.map(levelOf)) : 0
    visiting.delete(s.id)
    level.set(s.id, value)
    return value
  }
  steps.forEach(levelOf)
  const levels = []
  for (const s of steps) {
    const l = level.get(s.id)
    ;(levels[l] = levels[l] || []).push(s)
  }
  return { byId, levels }
}

class PlanExecutor {
  constructor({
    execute,
    verify = null,
    evidence = null,
    budgets = {},
    onEvent = null,
    onSnapshot = null,
    concurrency = 3
  } = {}) {
    if (typeof execute !== 'function') throw Error('PlanExecutor needs an execute hook.')
    this.executeHook = execute
    this.onSnapshotHook = onSnapshot
    this.verifyHook = verify
    this.evidenceHook = evidence || (step => String(step.command ?? step.action ?? ''))
    this.budgets = {
      maxAttemptsPerStep: 2, // primary attempts when retrySafe
      maxNoProgress: 2,
      maxAlternativesPerStep: 3,
      ...budgets
    }
    this.onEvent = onEvent
    this.concurrency = Math.max(1, concurrency)
  }
  emit(type, payload) {
    try {
      this.onEvent?.(type, payload)
    } catch {}
  }
  recordFor(step, index) {
    return {
      id: step.id,
      index,
      capability: step.capability || null,
      action: step.action || null,
      command: step.command ?? null,
      dependsOn: [...(step.dependsOn || [])],
      retrySafe: !!step.retrySafe,
      alternatives: (step.alternatives || []).map(a => typeof a === 'string' ? a : a.via),
      idempotencyKey: step.idempotencyKey || null,
      status: 'pending',
      attempts: [],
      result: null,
      evidence: null,
      reason: null
    }
  }
  async attempt(record, step, strategy, ctx) {
    const started = Date.now()
    try {
      const result = await this.executeHook(step, strategy, ctx)
      let verified = true
      if (this.verifyHook) {
        const verdict = await this.verifyHook(step, result)
        verified = verdict === true || verdict?.verified === true
      }
      const entry = {
        strategy,
        ok: verified,
        detail: verified ? 'verified' : 'outcome could not be verified',
        ms: Date.now() - started
      }
      record.attempts.push(entry)
      this.emit('step-attempt', { id: record.id, ...entry })
      if (!verified) record.result = typeof result === 'string' ? result : String(result ?? '')
      return { ok: verified, result }
    } catch (e) {
      const entry = {
        strategy,
        ok: false,
        detail: String(e?.message || e).slice(0, 300),
        ms: Date.now() - started
      }
      record.attempts.push(entry)
      this.emit('step-attempt', { id: record.id, ...entry })
      // Permission refusals are permanent for this plan: never retry and
      // never route around a declined consent via an alternative.
      const permanent = /declined|not executed|permission denied|access denied|refused/i.test(entry.detail)
      return { ok: false, error: e, permanent }
    }
  }
  async runStep(record, step, ctx) {
    // Idempotency: a completed key is never executed again in this plan.
    if (record.idempotencyKey && ctx.completedKeys.has(record.idempotencyKey)) {
      record.status = 'duplicate-skipped'
      record.result = ctx.completedKeys.get(record.idempotencyKey)
      record.reason = 'already completed with the same idempotency key; not repeated'
      return record
    }
    if (ctx.signal?.aborted) {
      record.status = 'cancelled'
      return record
    }
    let outcome = await this.attempt(record, step, 'primary', ctx)
    // One bounded retry, only when the step is safe to repeat.
    if (!outcome.ok && !outcome.permanent && !ctx.signal?.aborted && record.retrySafe &&
      this.budgets.maxAttemptsPerStep > 1) {
      outcome = await this.attempt(record, step, 'primary-retry', ctx)
    }
    // Alternative strategies, bounded (never around a declined consent).
    if (!outcome.ok && !outcome.permanent && !ctx.signal?.aborted) {
      const alts = (step.alternatives || []).slice(0, this.budgets.maxAlternativesPerStep)
      for (const alt of alts) {
        const via = typeof alt === 'string' ? alt : alt.via
        outcome = await this.attempt(record, step, via, ctx)
        if (outcome.ok) break
        if (ctx.signal?.aborted) break
      }
    }
    if (ctx.signal?.aborted && !outcome.ok) {
      record.status = 'cancelled'
      record.reason = 'cancelled during execution'
      return record
    }
    if (!outcome.ok) {
      record.status = 'failed'
      record.reason = record.attempts.at(-1)?.detail || 'step failed'
      return record
    }
    record.result = typeof outcome.result === 'string' ? outcome.result : String(outcome.result ?? '')
    record.evidence = this.evidenceHook(step, record.result)
    record.status = 'completed'
    if (record.idempotencyKey) ctx.completedKeys.set(record.idempotencyKey, record.result)
    this.emit('step-completed', { id: record.id, evidence: record.evidence })
    return record
  }
  async run(steps, { signal } = {}) {
    const { levels } = validateGraph(steps)
    const records = steps.map((s, i) => this.recordFor(s, i))
    // Persist hook: callers (Runtime) save each snapshot so an interrupted
    // plan can be resumed after a crash/restart instead of lost.
    const persist = () => {
      try {
        this.onSnapshotHook?.(this.snapshot(records))
      } catch {}
    }
    persist()
    const recordById = new Map(records.map(r => [r.id, r]))
    const ctx = {
      signal,
      completedKeys: new Map(),
      resultsById: new Map()
    }
    let noProgress = 0
    let lastEvidence = null
    let halted = false
    for (const levelSteps of levels) {
      if (halted) break
      const runnable = []
      for (const step of levelSteps) {
        const record = recordById.get(step.id)
        const unmet = (step.dependsOn || []).filter(d => recordById.get(d).status !== 'completed' &&
          recordById.get(d).status !== 'duplicate-skipped')
        if (unmet.length) {
          record.status = 'blocked'
          record.reason = 'dependency not completed: ' + unmet.join(', ')
        } else runnable.push(step)
      }
      // Foreground steps keep order; background-capable steps may run in
      // parallel batches. Results are always reported in plan order.
      const foreground = runnable.filter(s => !s.backgroundCapable)
      const background = runnable.filter(s => s.backgroundCapable)
      const ordered = []
      for (const step of foreground) ordered.push(step)
      for (let i = 0; i < background.length; i += this.concurrency)
        ordered.push(...background.slice(i, i + this.concurrency))
      // Execute: foreground strictly in order, background in bounded batches.
      const execOne = async step => {
        if (halted || signal?.aborted) return
        const record = recordById.get(step.id)
        await this.runStep(record, step, ctx)
        persist()
        if (record.status === 'completed' || record.status === 'duplicate-skipped') {
          ctx.resultsById.set(record.id, record.result)
          const sig = record.evidence
          if (sig !== null && sig !== undefined && sig === lastEvidence && step.expected) noProgress++
          else noProgress = 0
          if (sig !== null && sig !== undefined) lastEvidence = sig
          if (noProgress >= this.budgets.maxNoProgress) {
            halted = true
            this.emit('no-progress', { id: record.id, count: noProgress })
          }
        } else if (record.status === 'failed' || record.status === 'cancelled') {
          halted = true
        }
      }
      for (const step of foreground) {
        await execOne(step)
        if (halted) break
      }
      if (!halted)
        for (let i = 0; i < background.length; i += this.concurrency) {
          await Promise.all(background.slice(i, i + this.concurrency).map(execOne))
          if (halted) break
        }
      for (const step of levelSteps) {
        const record = recordById.get(step.id)
        if (record.status === 'pending') {
          record.status = halted ? 'blocked' : record.status
          if (halted) record.reason = 'plan halted before this step'
        }
      }
    }
    for (const record of records)
      if (record.status === 'pending') {
        record.status = signal?.aborted ? 'cancelled' : 'blocked'
        record.reason = signal?.aborted ? 'cancelled before execution' : 'plan halted before this step'
      }
    const results = records.map(r => r.result)
    const status = signal?.aborted ? 'cancelled' :
      records.some(r => r.status === 'failed') ? 'failed' :
      records.some(r => r.status === 'blocked') ? 'blocked' : 'completed'
    return {
      status,
      records,
      results,
      snapshot: this.snapshot(records)
    }
  }
  snapshot(records) {
    return {
      version: 1,
      savedAt: Date.now(),
      steps: records.map(r => ({
        id: r.id,
        index: r.index,
        capability: r.capability,
        action: r.action,
        command: r.command,
        dependsOn: r.dependsOn,
        retrySafe: r.retrySafe,
        alternatives: r.alternatives,
        idempotencyKey: r.idempotencyKey,
        status: r.status,
        result: r.result,
        attempts: r.attempts
      }))
    }
  }
  // Resume a snapshot: completed steps are kept; pending/blocked steps run
  // again only when retry-safe; anything else is reported needs-review and
  // never blindly repeated.
  async resume(snapshot, { signal } = {}) {
    if (!snapshot || !Array.isArray(snapshot.steps)) throw Error('Invalid plan snapshot.')
    const steps = snapshot.steps.map((s, i) => ({
      id: s.id,
      index: Number.isInteger(s.index) ? s.index : i,
      capability: s.capability,
      action: s.action,
      command: s.command,
      dependsOn: s.dependsOn || [],
      retrySafe: s.retrySafe,
      alternatives: s.alternatives || [],
      idempotencyKey: s.idempotencyKey,
      backgroundCapable: s.backgroundCapable || false,
      expected: s.expected || null
    }))
    const prior = new Map(snapshot.steps.map(s => [s.id, s]))
    const ctx = {
      signal,
      completedKeys: new Map(),
      resultsById: new Map()
    }
    const records = []
    for (const step of steps) {
      const old = prior.get(step.id)
      const record = this.recordFor(step, records.length)
      record.attempts = [...(old.attempts || [])]
      if (old.status === 'completed' || old.status === 'duplicate-skipped') {
        record.status = 'completed'
        record.result = old.result
        if (record.idempotencyKey && old.status === 'completed')
          ctx.completedKeys.set(record.idempotencyKey, old.result)
        ctx.resultsById.set(record.id, old.result)
      } else if (!step.retrySafe) {
        record.status = 'needs-review'
        record.reason = 'not provably safe to repeat after interruption; review before retrying'
      }
      records.push(record)
    }
    for (const record of records) {
      if (record.status !== 'pending') continue
      const step = steps[record.index]
      const unmet = (step.dependsOn || []).filter(d => {
        const dep = records.find(r => r.id === d)
        return !dep || (dep.status !== 'completed' && dep.status !== 'duplicate-skipped')
      })
      if (unmet.length) {
        record.status = 'blocked'
        record.reason = 'dependency not completed: ' + unmet.join(', ')
        continue
      }
      await this.runStep(record, step, ctx)
      if (record.status === 'completed') ctx.resultsById.set(record.id, record.result)
      if (signal?.aborted) break
    }
    const status = signal?.aborted ? 'cancelled' :
      records.some(r => r.status === 'failed') ? 'failed' :
      records.some(r => r.status === 'needs-review' || r.status === 'blocked') ? 'blocked' : 'completed'
    return {
      status,
      records,
      results: records.map(r => r.result),
      snapshot: this.snapshot(records)
    }
  }
}

module.exports = {
  PlanExecutor,
  validateGraph
}
