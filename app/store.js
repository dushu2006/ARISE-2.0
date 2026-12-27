'use strict'
const {
  DatabaseSync
} = require('node:sqlite')
const {
  randomUUID
} = require('node:crypto')
const {
  normalize
} = require('./router')
const {
  generalize,
  normalizeWorkflow
} = require('./workflows')
const defaults = {
  name: '',
  theme: '#30c6ff',
  mode: 'Professional',
  // Phase 3 voice defaults: no spoken task-start acknowledgement, no silent
  // voice switching. Visual (particle) feedback signals activation instead.
  taskStartAck: false,
  announceCompletion: true,
  announceProgress: false,
  voiceFallback: 'visual',
  verbosity: 'balanced',
  talk: true,
  speechMuted: false,
  voice: '',
  rate: 1,
  wake: false,
  microphone: '',
  reviewSpeech: false,
  quickLaunch: true,
  autoActions: false,
  startup: false,
  autoHide: true,
  volume: 0.9,
  reduceMotion: false,
  size: 164,
  particlesEnabled: true,
  particleQuality: 'auto',
  particleColorMode: 'arise',
  particlePrimary: '#f3bc0b',
  particleSecondary: '#ec3e16',
  particleGlow: 1.0,
  particleSpeed: 1.0,
  particleAudioSensitivity: 1.0,
  particleIdleMotion: 1.0,
  particlePointer: true,
  particlePowerSave: false,
  locale: 'en-US',
  display: 'active',
  vision: false,
  liveVision: false,
  localOnly: true,
  liveModel: 'gemini-4-live',
  liveVoice: 'Kore',
  allowFallback: false,
  learn: true,
  autoLearn: true,
  micSensitivity: 1,
  manual: [],
  bindings: {},
  profiles: [],
  quiet: 0,
  notify: true,
  history: true,
  realtimeProfile: '', realtimeModel: '', realtimeVoice: 'marin', speechEngine: 'auto', whisper: '',
  shortcut: 'Control+Alt+Space',
  modelMode: 'standard'
}
class Store {
  constructor(file, vault) {
    this.db = new DatabaseSync(file);
    this.vault = vault;
    this.temporary = []
    this.db.exec('PRAGMA journal_mode=WAL;PRAGMA busy_timeout=2000;PRAGMA secure_delete=ON;' +
      'CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT);' +
      'CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,role TEXT,body TEXT,at INTEGER);' +
      'CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,goal TEXT,state TEXT,detail TEXT,at INTEGER);' +
      'CREATE TABLE IF NOT EXISTS timers(id TEXT PRIMARY KEY,due INTEGER,data TEXT);' +
      'CREATE TABLE IF NOT EXISTS skills(name TEXT PRIMARY KEY,data TEXT,n INTEGER,approved INTEGER);')
    this.db.exec(
      "UPDATE tasks SET state='unconfirmed' WHERE state IN ('running','approval','planning','watching','paused')"
      )
  }
  encode(v) {
    return this.vault.encryptString(JSON.stringify(v)).toString('base64')
  }
  decode(s) {
    return JSON.parse(this.vault.decryptString(Buffer.from(s, 'base64')))
  }
  set(k, v) {
    if (k === 'startChat' || (k === 'settings' && !!v.history !== this.settings().history)) this.temporary = [];
    this.db.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').run(k, this.encode(v));
    if (k === 'settings') this.cachedSettings = null
  }
  get(k, d) {
    const r = this.db.prepare('SELECT v FROM kv WHERE k=?').get(k);
    return r ? this.decode(r.v) : d
  }
  settings() {
    this.cachedSettings ??= {
      ...defaults,
      ...this.get('settings', {})
    }
    return structuredClone(this.cachedSettings)
  }
  public() {
    const s = this.settings()
    s.profiles = s.profiles.map(({
      keys,
      ...rest
    }) => ({
      ...rest,
      count: keys.length
    }))
    s.hasLiveKey = !!this.get('liveKey', '')
    return s
  }
  chat(role, body) {
    if (!this.settings().history) {
      this.temporary.push({
        role,
        body,
        at: Date.now()
      })
      this.temporary = this.temporary.slice(-80)
      return
    }
    this.db.prepare('INSERT INTO chat(role,body,at) VALUES(?,?,?)').run(role, this.encode(body), Date.now())
    this.db.exec('DELETE FROM chat WHERE id <= (SELECT MAX(id)-500 FROM chat)')
  }
  history(n = 80) {
    if (!this.settings().history) return this.temporary.slice(-n);
    return this.db.prepare('SELECT * FROM chat WHERE at>=? ORDER BY id DESC LIMIT ?').all(this.get('startChat',
      0), n).reverse().map(i => ({
      ...i,
      body: this.decode(i.body)
    }))
  }
  task(id, goal, state, detail = '') {
    this.db.prepare('INSERT OR REPLACE INTO tasks VALUES(?,?,?,?,?)').run(id, this.encode(this.settings()
        .history ? goal : 'Private task'), state, this.encode(this.settings().history ? detail : ''), Date
      .now())
    this.db.exec(
      "DELETE FROM tasks WHERE state NOT IN ('running','approval','paused','watching') AND id NOT IN (SELECT id FROM tasks ORDER BY at DESC LIMIT 100)"
      )
  }
  tasks() {
    return this.db.prepare('SELECT * FROM tasks ORDER BY at DESC LIMIT 50').all().map(t => ({
      ...t,
      goal: this.decode(t.goal),
      detail: this.decode(t.detail)
    }))
  }
  schedule(ms, data) {
    if (!(ms >= 500 && ms <= 365 * 86400000)) throw Error('Choose a time between half a second and a year.')
    const id = randomUUID(),
      due = Date.now() + ms
    this.db.prepare('INSERT INTO timers VALUES(?,?,?)').run(id, due, this.encode(data))
    return due
  }
  timers() {
    return this.db.prepare('SELECT * FROM timers ORDER BY due').all().map(t => ({
      ...t,
      data: this.decode(t.data)
    }))
  }
  removeTimer(id) {
    return this.db.prepare('DELETE FROM timers WHERE id=?').run(id).changes
  }
  learn(goal, commands, approved = false, auto = false) {
    const key = normalize(goal)
    if (!key || !commands.length || commands.length > 20 || commands.some(c => typeof c !== 'string' || !c
      .trim() || c.length > 2000)) throw Error('Use 1–20 short instructions.')
    const old = this.skill(key)
    if (old?.approved && !approved) return
    // Store a parameterised workflow (template + slots), not raw commands.
    const workflow = generalize(goal, commands)
    const oldWf = old?.workflow
    const same = oldWf && JSON.stringify(oldWf.template) === JSON.stringify(workflow.template)
    const n = same ? old.n + 1 : 1
    if (oldWf) {
      workflow.version = same ? oldWf.version : (oldWf.version || 1) + 1
      if (same) {
        workflow.failures = oldWf.failures || 0
        workflow.invalid = !!oldWf.invalid
        workflow.invalidReason = oldWf.invalidReason || ''
      }
    }
    this.db.prepare('INSERT OR REPLACE INTO skills VALUES(?,?,?,?)').run(key, this.encode(workflow), n, Number(
      !!(approved || (auto && n >= 2) || old?.approved)))
  }
  skill(name) {
    const row = this.db.prepare('SELECT * FROM skills WHERE name=?').get(normalize(name))
    if (!row) return null
    const workflow = normalizeWorkflow(this.decode(row.data), row.name)
    return {
      ...row,
      data: workflow,
      workflow,
      template: workflow.template
    }
  }
  // Record a replay outcome. Two consecutive failures mark the workflow
  // invalid (detected breakage): it stops matching until it is edited or
  // relearned successfully. Success resets the strike count.
  recordSkillOutcome(name, ok, reason = '') {
    const skill = this.skill(name)
    if (!skill) return null
    const wf = { ...skill.workflow }
    wf.failures = ok ? 0 : (wf.failures || 0) + 1
    if (ok) {
      wf.invalid = false
      wf.invalidReason = ''
    } else if (wf.failures >= 2) {
      wf.invalid = true
      wf.invalidReason = String(reason || 'Repeated verification failures').slice(0, 200)
    }
    wf.updatedAt = Date.now()
    this.db.prepare('UPDATE skills SET data=? WHERE name=?').run(this.encode(wf), normalize(name))
    return wf
  }
  // Edit a workflow's steps: bumps the version, clears failure strikes.
  updateSkill(name, commands, sourceText) {
    const skill = this.skill(name)
    if (!skill) throw Error('No workflow with that name.')
    if (!Array.isArray(commands) || !commands.length || commands.length > 20) throw Error(
      'Use 1–20 short instructions.')
    const wf = generalize(sourceText || skill.workflow.sourceText || name, commands.map(String))
    wf.version = (skill.workflow.version || 1) + 1
    this.db.prepare('UPDATE skills SET data=? WHERE name=?').run(this.encode(wf), normalize(name))
    return this.skill(name)
  }
  skills() {
    return this.db.prepare('SELECT name,n,approved FROM skills WHERE n>=2 OR approved=1 ORDER BY name').all()
      .map(s => this.skill(s.name))
  }
  eraseSkill(name) {
    this.db.prepare('DELETE FROM skills WHERE name=?').run(normalize(name))
  }
  clear() {
    this.temporary = [];
    this.db.exec(
      "DELETE FROM chat;DELETE FROM tasks;DELETE FROM kv WHERE k IN ('last','memory'); DELETE FROM skills WHERE approved=0; PRAGMA wal_checkpoint(TRUNCATE)"
      )
  }
  close() {
    this.db.close()
  }
}
module.exports = {
  Store,
  defaults
}
