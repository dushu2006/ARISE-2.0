'use strict'
// Task-start spoken acknowledgement policy (Phase 3).
//
// The default experience must never speak a generic acknowledgement such as
// "On it" when a task starts. Visual feedback (the particle entity) signals
// activation instead. A short acknowledgement is spoken only when the user
// has explicitly enabled it in Settings (`taskStartAck`), which defaults to
// false for every install, including existing installs whose stored settings
// predate this key.
//
// This module is loaded both in the Electron main process (CommonJS) and in
// the renderer (window.AriseAck). It must stay free of Electron/DOM access so
// it can be unit-tested directly.

const ACK_PHRASES = {
  Friendly: 'On it!',
  Formal: 'Certainly.',
  Detailed: 'I’ll check that now.',
  Professional: 'On it.',
  Neutral: 'Okay — working on it.'
}

function ackPhrase(settings = {}) {
  return ACK_PHRASES[settings.mode] || 'On it.'
}

function voiceFallbackAllowsLocal(settings = {}) {
  // Default policy is 'visual': show the problem, never silently switch to a
  // different (Windows) voice. Local fallback happens only on explicit opt-in.
  return settings.voiceFallback === 'local'
}

function shouldAckOnStart(settings = {}, context = {}) {
  if (settings.taskStartAck !== true) return false
  if (!settings.talk) return false
  if ((settings.quiet || 0) > Date.now()) return false
  if (settings.mode === 'Concise') return false
  if (context.speaking) return false
  if (context.quietUntil && context.quietUntil > Date.now()) return false
  return true
}

function shouldAnnounceCompletion(settings = {}, context = {}) {
  if (context.completionOnly && settings.announceCompletion === false) return false
  return true
}

const api = {
  ackPhrase,
  shouldAckOnStart,
  shouldAnnounceCompletion,
  voiceFallbackAllowsLocal,
  ACK_PHRASES
}
if (typeof module !== 'undefined' && module.exports) module.exports = api
if (typeof window !== 'undefined') window.AriseAck = api
