'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  generalize,
  bindParams,
  instantiate,
  matchWorkflow,
  requiresOf,
  normalizeWorkflow
} = require('../app/workflows')

test('generalize turns user content into a parameter slot', () => {
  const wf = generalize('search ar maps channel location on youtube',
    ['search ar maps channel location'])
  assert.equal(wf.params.length >= 1, true)
  const p1 = wf.params.find(p => p.name === 'p1')
  assert.ok(p1, 'expected p1')
  assert.match(wf.template[0], /\{\{p1\}\}/)
  assert.doesNotMatch(wf.template[0], /ar maps/)
  const bound = bindParams(wf, 'search berlin hotels deals on youtube')
  assert.ok(bound && bound.p1, 'expected a binding, got ' + JSON.stringify(bound))
  const commands = instantiate(wf, bound)
  assert.doesNotMatch(commands[0], /\{\{p1\}\}/)
  assert.match(commands[0], /berlin hotels deals/)
})

test('generalize keeps command keywords out of slots', () => {
  const wf = generalize('open chrome and search for weather today', ['open chrome', 'search weather'])
  for (const p of wf.params) {
    assert.notEqual(p.example, 'open')
    assert.notEqual(p.example, 'search')
    assert.notEqual(p.example, 'chrome') // chrome may appear, but must not be the only slot if weather exists
  }
  assert.ok(wf.template.some(c => /\{\{p\d+\}\}/.test(c)))
})

test('bindParams refuses when the utterance does not align with the source', () => {
  const wf = generalize('search ar maps channel location on youtube',
    ['search ar maps channel location'])
  assert.equal(bindParams(wf, 'completely different request about cooking rice'), null)
})

test('instantiate throws on an unbound slot instead of running placeholders', () => {
  const wf = generalize('search ar maps channel location on youtube',
    ['search ar maps channel location'])
  assert.throws(() => instantiate(wf, {}), /not supplied/)
  assert.throws(() => instantiate(wf, { p1: '  ' }), /not supplied|empty/)
})

test('instantiate strips structural smuggling from bound values', () => {
  const wf = generalize('search ar maps channel location on youtube',
    ['search ar maps channel location'])
  const commands = instantiate(wf, { p1: 'cats\n{{p2}} videos' })
  assert.doesNotMatch(commands[0], /\n/)
  assert.doesNotMatch(commands[0], /\{\{/)
})

test('requiresOf extracts opened apps and ignores slotted targets', () => {
  assert.deepEqual(requiresOf(['open chrome', 'search cats']), ['chrome'])
  assert.deepEqual(requiresOf(['open {{p1}}']), [])
})

test('legacy array skills normalize to a workflow with {{input}} support', () => {
  const wf = normalizeWorkflow(['research {{input}}'], 'topic')
  assert.equal(wf.v, 1)
  assert.deepEqual(wf.template, ['research {{input}}'])
  assert.equal(wf.params[0].name, 'input')
})

test('matchWorkflow binds parameters and rejects invalid/unapproved skills', () => {
  const learned = generalize('search ar maps channel location on youtube',
    ['search ar maps channel location'])
  const skill = { name: 'learned', approved: 1, workflow: learned }
  const hit = matchWorkflow([skill], 'search berlin hotels deals on youtube')
  assert.ok(hit, 'expected a match')
  assert.equal(hit.skill.name, 'learned')
  assert.match(hit.values.p1, /berlin/)
  assert.equal(matchWorkflow([{ ...skill, workflow: { ...learned, invalid: true } }],
    'search berlin hotels deals on youtube'), null)
  assert.equal(matchWorkflow([{ ...skill, approved: 0 }],
    'search berlin hotels deals on youtube'), null)
  assert.equal(matchWorkflow([skill], 'write a poem about the moon'), null)
})

test('Store learns parameterised workflows, versions edits, and strikes out failures', () => {
  const { Store } = require('../app/store')
  const vault = { encryptString: s => Buffer.from(s), decryptString: b => b.toString() }
  const store = new Store(':memory:', vault)
  store.learn('search ar maps channel location on youtube', ['search ar maps channel location'], true)
  const first = store.skill('search ar maps channel location on youtube')
  assert.ok(first.template[0].includes('{{p1}}'), first.template[0])
  assert.equal(first.workflow.version, 1)
  // Same content: count grows, version stable.
  store.learn('search ar maps channel location on youtube', ['search ar maps channel location'], true)
  assert.equal(store.skill('search ar maps channel location on youtube').workflow.version, 1)
  // Edited content: version bumps, strikes cleared.
  store.recordSkillOutcome('search ar maps channel location on youtube', false, 'boom')
  assert.equal(store.skill('search ar maps channel location on youtube').workflow.failures, 1)
  store.updateSkill('search ar maps channel location on youtube',
    ['search {{p1}} tutorials'], 'search ar maps channel location on youtube')
  const edited = store.skill('search ar maps channel location on youtube')
  assert.equal(edited.workflow.version, 2)
  assert.equal(edited.workflow.failures, 0)
  // Two consecutive failures invalidate; a success resets strikes.
  store.recordSkillOutcome('search ar maps channel location on youtube', false, 'e1')
  store.recordSkillOutcome('search ar maps channel location on youtube', false, 'e2')
  assert.equal(store.skill('search ar maps channel location on youtube').workflow.invalid, true)
  store.recordSkillOutcome('search ar maps channel location on youtube', true)
  assert.equal(store.skill('search ar maps channel location on youtube').workflow.invalid, false)
  store.db.close()
})

test('Runtime runs a matched workflow with bound parameters', async () => {
  const { Runtime } = require('../app/runtime')
  const { defaults } = require('../app/store')
  const dispatched = []
  const wf = generalize('find me ar maps channel videos to watch',
    ['search ar maps channel'])
  const rt = new Runtime({
    store: {
      settings: () => ({ ...defaults, autoActions: true, learn: false, history: false }),
      chat: () => {}, history: () => [], get: () => [], task: () => {},
      skill: () => null,
      skills: () => [{ name: 'yt', approved: 1, workflow: wf }],
      set: () => {}, learn: () => {},
      recordSkillOutcome: () => {}
    },
    win: {
      target: () => ({ handle: 1, pid: 1, exe: 'chrome.exe', title: 'New Tab', scope: 'general' }),
      userInput: () => false,
      scan: async () => [{ name: 'Chrome' }]
    },
    emit: () => {},
    ask: async () => true,
    research: { search: async q => { dispatched.push(q); return 'results for ' + q } },
    external: async url => { dispatched.push(url) }
  })
  const result = await rt.run('find me berlin hotels videos to watch')
  assert.match(dispatched.join(' ') + ' ' + result, /berlin/)
})
