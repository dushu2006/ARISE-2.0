'use strict'
// Local wake-word state machine and protocol helpers.
//
// The state machine is deliberately independent of Voice/child-process
// plumbing: Voice owns spawning and timers, this module owns the observable
// states and the exact meanings of the PowerShell helper's output lines.
// "Armed" is true only in the listening state, which Voice enters only
// after the helper has printed READY — never merely because wake mode was
// requested.

const WAKE_STATES = Object.freeze([
  'disabled',
  'starting',
  'listening',
  'detected',
  'instruction',
  'recovering',
  'unavailable'
])

// Parse a recognized phrase for a leading wake word. Returns the trailing
// command text (everything the user said after the wake word in the same
// utterance) so "Arise, open Chrome" can run without asking for a repeat.
function parseWakeText(text) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim()
  const m = /^(hey\s+)?arise\b[,:\s]*(.*)$/i.exec(raw)
  if (!m) return { detected: false, trailing: '', text: raw }
  return { detected: true, trailing: m[2].trim(), text: raw }
}

// Interpret one line from listen.ps1.
//   INFO\t{json}            recognizer/language/input metadata
//   READY                   recognizer loaded and input attached
//   HEARD\t<conf>\t<text>   test-mode only: every recognized phrase
//   AWAKE[\t<trailing>]    wake detected; trailing may be empty
//   ERROR\t<message>       fatal helper error before exit
function parseWakeLine(line) {
  const text = String(line || '').replace(/\r$/, '')
  if (text === 'READY') return { type: 'ready' }
  if (text.startsWith('INFO\t')) {
    try { return { type: 'info', info: JSON.parse(text.slice(5)) } } catch { return { type: 'ignored', text } }
  }
  if (text.startsWith('HEARD\t')) {
    const parts = text.split('\t')
    const confidence = Number(parts[1])
    return { type: 'heard', confidence: Number.isFinite(confidence) ? confidence : null, text: parts.slice(2).join('\t') }
  }
  if (text === 'AWAKE' || text.startsWith('AWAKE\t')) {
    const trailing = text === 'AWAKE' ? '' : text.slice(6).trim()
    return { type: 'awake', trailing }
  }
  if (text.startsWith('ERROR\t')) return { type: 'error', message: text.slice(6).trim() }
  return { type: 'ignored', text }
}

// Turn a raw helper failure into an actionable, user-facing reason. The
// Settings surface shows this text; generic "speech unavailable" is only
// the fallback when nothing more specific can be established.
function classifyWakeError(detail, code = null, error = null) {
  const errName = error?.code || error?.name || ''
  const text = String(detail || error?.message || '').trim()
  const hay = (errName + ' ' + text).toLowerCase()
  if (errName === 'ENOENT' || /powershell.*not found|entit.*not|no such file/.test(hay))
    return 'Windows PowerShell was not found, so the local wake listener cannot start.'
  if (/recognizer|speech.*(not installed|unavailable|pack)|install windows english|no recognizer/.test(hay))
    return 'No Windows English speech recognizer is installed. Add the English speech pack in Windows Settings → Time & language → Language.'
  if (/microphone|audio device|audio input|device.*unavailable|no audio/.test(hay))
    return 'Microphone unavailable for the wake listener. Connect a microphone, then check Windows Sound settings.'
  if (/access denied|denied|privacy|permission/.test(hay))
    return 'Microphone access was denied. Allow microphone access for this app in Windows Settings → Privacy & security → Microphone.'
  if (/timeout|timed out|ready/.test(hay) && code === null && !text)
    return 'The wake listener did not start in time. It will be retried automatically.'
  if (text) return 'Wake listener failed: ' + text.split(/\r?\n/).map(s => s.trim()).find(Boolean)?.slice(0, 180)
  if (code === 0) return 'The wake listener exited unexpectedly. It will be retried automatically.'
  return 'The wake listener failed to start (exit ' + (code ?? 'unknown') + '). Check the microphone and Windows speech pack.'
}

// Bounded exponential recovery: 0.5s, 1s, 2s, 4s, then stop at unavailable.
function wakeRecoveryDelay(failures, capMs = 4000) {
  const n = Math.max(1, Number(failures) || 1)
  return Math.min(capMs, 500 * 2 ** (n - 1))
}

class WakeStateMachine {
  constructor() {
    this.state = 'disabled'
    this.reason = ''
    this.locale = ''
    this.input = ''
    this.test = false
    this.trailing = ''
    this.detectedAt = 0
    this.failures = 0
    this.updatedAt = 0
    this.lastError = ''
  }
  set(state, details = {}) {
    if (!WAKE_STATES.includes(state)) throw Error('Unknown wake state: ' + state)
    this.state = state
    this.updatedAt = Date.now()
    if (details.reason !== undefined) this.reason = String(details.reason || '')
    if (details.locale !== undefined) this.locale = String(details.locale || '')
    if (details.input !== undefined) this.input = String(details.input || '')
    if (details.test !== undefined) this.test = !!details.test
    if (details.trailing !== undefined) this.trailing = String(details.trailing || '')
    if (details.detectedAt !== undefined) this.detectedAt = Number(details.detectedAt) || 0
    if (details.lastError !== undefined) this.lastError = String(details.lastError || '')
    if (state === 'listening') this.failures = 0
    return this.snapshot()
  }
  fail(reason) {
    this.failures++
    this.lastError = String(reason || '')
    return this.failures
  }
  snapshot() {
    return {
      state: this.state,
      // Armed means the recognizer child actually printed READY and is in
      // the listening state. Starting/recovering/unavailable are not armed.
      armed: this.state === 'listening',
      reason: this.reason,
      lastError: this.lastError,
      locale: this.locale,
      input: this.input,
      test: this.test,
      trailing: this.trailing,
      detectedAt: this.detectedAt,
      failures: this.failures,
      updatedAt: this.updatedAt
    }
  }
}

function wakeStatusText(snapshot) {
  const s = snapshot || {}
  switch (s.state) {
    case 'listening': return s.test ? 'Wake-word test listening — say “ARISE”.' : 'Wake word armed — say “ARISE”.'
    case 'starting': return 'Wake word starting…'
    case 'detected': return 'Wake word detected — listening for your instruction.'
    case 'instruction': return 'Listening for your instruction.'
    case 'recovering': return 'Wake word recovering — ' + (s.reason || 'restarting the local listener.')
    case 'unavailable': return 'Wake word unavailable — ' + (s.lastError || s.reason || 'check microphone and speech settings.')
    case 'disabled': return s.reason ? 'Wake word off — ' + s.reason : 'Wake word off.'
    default: return 'Wake word status unknown.'
  }
}

module.exports = {
  WAKE_STATES,
  WakeStateMachine,
  parseWakeText,
  parseWakeLine,
  classifyWakeError,
  wakeRecoveryDelay,
  wakeStatusText
}
