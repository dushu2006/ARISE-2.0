'use strict'
// Parameterised workflow learning (pass 2, §8).
//
// A learned workflow is a template of router commands with slots
// ({{p1}}, {{p2}}, …) where the original run had user-specific content.
// generalize() derives the template from a successful run: the longest
// spans of the user's phrasing that also appear in the executed commands
// are the data (e.g. "ar maps channel location") and become slots.
// bindParams() fills slots from a new utterance by token-boundary
// alignment: the value is whatever sits between the last matched source
// token before the slot and the first matched source token after it.
// If alignment cannot produce a confident, non-empty binding for every
// slot, the workflow simply does not match — no guessing.

const STOPWORDS = new Set(['the', 'and', 'then', 'for', 'with', 'from', 'that', 'this', 'please',
  'search', 'find', 'look', 'open', 'run', 'show', 'tell', 'what', 'when', 'file', 'files'])
const MAX_PARAMS = 3

const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Whole-phrase pattern: slots replace whole words only, never the inside
// of a longer word ("small" must not carve up "smaller").
function phrasePattern(phrase) {
  return new RegExp("(?<![a-z0-9'])" + escapeRegExp(phrase) + "(?![a-z0-9'])", 'i')
}

function tokens(text) {
  return String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9'.-]*/g) || []
}

function isContent(t) {
  return t.length >= 3 && !STOPWORDS.has(t)
}

// Token range [start, end) of an example phrase inside source tokens.
function spanRange(srcTokens, example) {
  const ex = tokens(example)
  if (!ex.length) return null
  outer: for (let i = 0; i + ex.length <= srcTokens.length; i++) {
    for (let j = 0; j < ex.length; j++) if (srcTokens[i + j] !== ex[j]) continue outer
    return { start: i, end: i + ex.length }
  }
  return null
}

// Longest-first greedy selection of disjoint spans that appear verbatim
// in at least one executed command. A span must contain a content token
// and may not start or end with a stopword. The target of an `open …`
// command is structural (a precondition), never data, so spans covering
// it are protected from selection.
function selectSpans(srcTokens, loweredCmds, cmds) {
  const protectedRanges = []
  for (const c of cmds || []) {
    const m = /^open\s+(.+)$/i.exec(String(c).trim())
    if (!m) continue
    const target = m[1].trim().replace(/\{\{[^}]+\}\}/g, '').trim().toLowerCase()
    if (!target) continue
    const range = spanRange(srcTokens, target)
    if (range) protectedRanges.push(range)
  }
  const candidates = []
  for (let len = 1; len <= 5; len++) {
    for (let i = 0; i + len <= srcTokens.length; i++) {
      const part = srcTokens.slice(i, i + len)
      if (STOPWORDS.has(part[0]) || STOPWORDS.has(part[len - 1])) continue
      if (!part.some(isContent)) continue
      if (protectedRanges.some(r => i < r.end && r.start < i + len)) continue
      const phrase = part.join(' ')
      if (!loweredCmds.some(c => phrasePattern(phrase).test(c))) continue
      candidates.push({ phrase, start: i, end: i + len })
    }
  }
  candidates.sort((a, b) => (b.end - b.start) - (a.end - a.start) ||
    b.phrase.length - a.phrase.length || a.start - b.start)
  const chosen = []
  for (const cand of candidates) {
    if (chosen.length >= MAX_PARAMS) break
    if (chosen.some(c => cand.start < c.end && c.start < cand.end)) continue
    chosen.push(cand)
  }
  return chosen.sort((a, b) => a.start - b.start)
}

function generalize(sourceText, commands) {
  const cmds = (Array.isArray(commands) ? commands : []).map(String)
  const src = String(sourceText || '')
  if (!cmds.length || !src.trim()) return legacyWorkflow(src, cmds)
  if (cmds.some(c => /\{\{\s*(input|p\d+)\s*\}\}/.test(c))) return manualWorkflow(src, cmds)
  const srcTokens = tokens(src)
  const lowered = cmds.map(c => c.toLowerCase())
  const spans = selectSpans(srcTokens, lowered, cmds)
  const params = spans.map((span, i) => ({
    name: 'p' + (i + 1),
    example: span.phrase,
    anchorAfter: srcTokens[span.end] || null
  }))
  const template = cmds.map(c => {
    let out = c
    // Longest first so a chosen span is replaced before any shorter one
    // that might textually overlap its interior.
    const ordered = [...spans].sort((a, b) => b.phrase.length - a.phrase.length)
    ordered.forEach(span => {
      const idx = spans.indexOf(span)
      out = out.replace(new RegExp("(?<![a-z0-9'])" + escapeRegExp(span.phrase) + "(?![a-z0-9'])", 'gi'),
        '{{p' + (idx + 1) + '}}')
    })
    return out
  })
  return {
    v: 2,
    template,
    params,
    sourceText: src,
    requires: requiresOf(template),
    version: 1,
    failures: 0,
    invalid: false,
    invalidReason: '',
    updatedAt: Date.now()
  }
}

function legacyWorkflow(sourceText, cmds) {
  const hasInput = cmds.some(c => c.includes('{{input}}'))
  return {
    v: 1,
    template: cmds,
    params: hasInput ? [{ name: 'input', example: '', anchorAfter: null }] : [],
    sourceText: String(sourceText || ''),
    requires: requiresOf(cmds),
    version: 1,
    failures: 0,
    invalid: false,
    invalidReason: '',
    updatedAt: Date.now()
  }
}

function manualWorkflow(sourceText, cmds) {
  const names = [...new Set([...cmds.join('\n').matchAll(/\{\{\s*(input|p\d+)\s*\}\}/g)].map(m => m[1]))]
  return {
    v: 2,
    template: cmds,
    params: names.map(name => ({ name, example: '', anchorAfter: null })),
    sourceText: String(sourceText || ''),
    requires: requiresOf(cmds),
    version: 1,
    failures: 0,
    invalid: false,
    invalidReason: '',
    updatedAt: Date.now()
  }
}

// App names a workflow needs present (from `open <app>` steps).
function requiresOf(template) {
  const apps = []
  for (const c of template || []) {
    const m = /^open\s+(.+)$/i.exec(String(c).trim())
    if (m) {
      const name = m[1].trim().replace(/\{\{[^}]+\}\}/g, '').trim()
      if (name && name.length <= 40 && !apps.includes(name.toLowerCase())) apps.push(name)
    }
  }
  return apps.slice(0, 5)
}

function normalizeWorkflow(data, name) {
  if (Array.isArray(data)) return legacyWorkflow(name || '', data.map(String))
  if (data && Array.isArray(data.template)) return {
    v: data.v || 2,
    template: data.template.map(String),
    params: Array.isArray(data.params) ? data.params : [],
    sourceText: data.sourceText || name || '',
    requires: Array.isArray(data.requires) ? data.requires : requiresOf(data.template),
    version: data.version || 1,
    failures: data.failures || 0,
    invalid: !!data.invalid,
    invalidReason: data.invalidReason || '',
    updatedAt: data.updatedAt || 0
  }
  return legacyWorkflow(name || '', [])
}

// Bind slots from a new utterance via token-boundary alignment.
// Returns null unless every slot binds confidently.
function bindParams(workflow, utterance) {
  const params = (workflow.params || []).filter(p => p.name !== 'input')
  const text = String(utterance || '').trim()
  if (!params.length) return {}
  if (!text) return null
  const S = tokens(workflow.sourceText || '')
  const U = tokens(text)
  if (!S.length || !U.length) return null
  const ordered = params.map(p => ({ ...p, range: p.example ? spanRange(S, p.example) : null }))
    .filter(p => p.range)
  if (ordered.length !== params.length) return null // a slot has no anchorable example
  ordered.sort((a, b) => a.range.start - b.range.start)
  const values = {}
  let cursor = 0 // token index in U
  for (let i = 0; i < ordered.length; i++) {
    const p = ordered[i]
    const leftStart = i === 0 ? 0 : ordered[i - 1].range.end
    const leftContext = S.slice(leftStart, p.range.start)
    const rightEnd = i === ordered.length - 1 ? S.length : ordered[i + 1].range.start
    const rightContext = S.slice(p.range.end, rightEnd)
    // Right boundary: first right-context token present in U at/after cursor.
    let rightIdx = U.length
    for (const tok of rightContext) {
      const at = U.indexOf(tok, cursor)
      if (at >= 0) { rightIdx = at; break }
    }
    if (rightContext.length && rightIdx === U.length && i < ordered.length - 1) return null
    if (rightContext.length && rightIdx === U.length && ordered.length > 1) return null
    // Left boundary: last left-context token present in U before rightIdx.
    let leftPos = cursor - 1
    for (let j = leftContext.length - 1; j >= 0; j--) {
      let at = -1
      for (let k = Math.min(rightIdx, U.length) - 1; k >= cursor; k--) {
        if (U[k] === leftContext[j]) { at = k; break }
      }
      if (at >= 0) { leftPos = at; break }
    }
    if (leftPos < cursor - 1) return null
    if (leftPos === cursor - 1 && i === 0 && leftContext.length === 0) {
      // Slot at the very start with no left anchor: take from cursor.
      leftPos = cursor - 1
    } else if (leftPos === cursor - 1) {
      // No left-context token matched: require the utterance to share the
      // source's opening verb token, else the alignment is a guess.
      if (!(U[cursor] && S[leftStart] && U[cursor] === S[leftStart])) return null
      leftPos = cursor - 1
    }
    const valueTokens = U.slice(leftPos + 1, rightIdx)
    if (!valueTokens.length) return null
    values[p.name] = valueTokens.join(' ')
    cursor = rightIdx === U.length ? U.length : rightIdx
    if (i < ordered.length - 1 && cursor >= U.length) return null
  }
  for (const p of params) if (!values[p.name]) return null
  return values
}

// Concrete commands from a template + bound values. Throws on any slot
// left unbound, and rejects values that could smuggle structure (newlines,
// nested placeholders) into a command.
function instantiate(workflow, values = {}) {
  return workflow.template.map(c => {
    let out = String(c)
    for (const m of out.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) {
      const name = m[1]
      if (name === 'input') continue // handled by the legacy input path
      const value = values[name]
      if (value === undefined || value === null || !String(value).trim())
        throw Error('Workflow parameter ' + name + ' was not supplied. Nothing was run.')
      const clean = String(value).replace(/[\r\n]+/g, ' ').replace(/\{\{|\}\}/g, '').trim().slice(0, 200)
      if (!clean) throw Error('Workflow parameter ' + name + ' is empty. Nothing was run.')
      out = out.split(m[0]).join(clean)
    }
    return out
  })
}

function jaccard(a, b) {
  const A = new Set(a), B = new Set(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  return inter / (A.size + B.size - inter)
}

// Best matching approved, valid workflow for an utterance, with bound
// parameters. Returns null when nothing matches confidently.
function matchWorkflow(skills, utterance) {
  const uTokens = [...new Set(tokens(utterance))]
  if (!uTokens.length) return null
  let best = null
  for (const skill of skills || []) {
    const wf = skill.workflow || normalizeWorkflow(skill.data, skill.name)
    if (!skill.approved || wf.invalid) continue
    const srcText = wf.sourceText || skill.name || ''
    // Compare outside slot examples so the variable content can't inflate
    // or deflate the score.
    let comparable = srcText
    for (const p of wf.params || []) if (p.example) comparable = comparable.replace(new RegExp(phrasePattern(p.example).source, 'gi'), ' ')
    const score = jaccard(uTokens, tokens(comparable))
    const hasSlots = (wf.params || []).some(p => p.name !== 'input')
    if (hasSlots) {
      if (score < 0.4) continue
      const values = bindParams(wf, utterance)
      if (!values) continue
      if (!best || score > best.score) best = { skill, workflow: wf, values, score }
    } else {
      if (score < 0.7) continue
      if (!best || score > best.score) best = { skill, workflow: wf, values: {}, score }
    }
  }
  return best
}

module.exports = {
  generalize,
  bindParams,
  instantiate,
  matchWorkflow,
  requiresOf,
  normalizeWorkflow,
  tokens
}
