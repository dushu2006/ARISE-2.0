'use strict'
// Capability registry: every executable action in ARISE is described by
// structured metadata — purpose, arguments, preconditions, expected
// effects, verification, failure modes, alternative mechanisms, permission
// requirements and retry safety. The execution engine (app/engine.js) and
// the runtime's locking/lane decisions consume this registry instead of
// scattering such knowledge across call sites.

const C = (id, o) => ({
  capability: id,
  purpose: '',
  args: [],
  preconditions: [],
  expectedEffects: [],
  verification: 'result returned by the dispatch layer',
  failures: [],
  alternatives: [],
  permission: 'review',
  retrySafe: false,
  sideEffect: 'local',
  foreground: true,
  backgroundCapable: false,
  ...o
})

const CAPABILITIES = [
  C('converse', {
    actions: ['hello', 'answer'],
    purpose: 'Answer a question or greet, with no desktop side effects.',
    permission: 'none',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('control-ui', {
    actions: ['control'],
    purpose: 'Toggle ARISE’s own UI/voice state (show/hide answer, silence, end voice, clear history).',
    args: [{ name: 'command', type: 'string', required: true }],
    preconditions: ['ARISE UI is running'],
    expectedEffects: ['UI or voice state changes immediately'],
    permission: 'none',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('launch-app', {
    actions: ['open'],
    purpose: 'Open or focus an installed Windows application and verify its window.',
    args: [{ name: 'app', type: 'string', required: true }, { name: 'url', type: 'string', required: false }],
    preconditions: ['application is discoverable in the catalog, manual aliases, App Paths, Start Menu shortcuts or registered AppIDs'],
    expectedEffects: ['a verified window for the application is foreground'],
    verification: 'poll for a matching window after activation; otherwise the outcome is reported unconfirmed, never claimed',
    failures: ['no installed match', 'executable missing', 'window could not be confirmed'],
    alternatives: ['restore-window', 'launch-registered', 'launch-app-paths', 'launch-shortcut'],
    permission: 'session',
    retrySafe: false,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('restore-window', {
    actions: [],
    purpose: 'Focus an already-running instance instead of launching a duplicate.',
    retrySafe: true,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('open-site', {
    actions: ['site', 'chromeSite', 'search', 'chromeSearch', 'video'],
    purpose: 'Open a website or search results in Chrome or the default browser.',
    args: [{ name: 'siteOrQuery', type: 'string', required: true }],
    preconditions: ['online mode enabled', 'a browser is available'],
    expectedEffects: ['browser is foreground showing the requested page'],
    verification: 'browser window becomes the verified target',
    failures: ['offline mode', 'no verified Chrome executable'],
    alternatives: ['launch-app', 'external-open'],
    permission: 'session',
    retrySafe: false,
    sideEffect: 'external',
    lane: 'foreground'
  }),
  C('external-open', {
    actions: [],
    purpose: 'Hand a URL or ms-settings: URI to the default handler.',
    retrySafe: false,
    sideEffect: 'external',
    lane: 'foreground'
  }),
  C('open-settings-page', {
    actions: ['settings'],
    purpose: 'Open a specific Windows Settings page and verify the Settings window.',
    args: [{ name: 'page', type: 'string', required: true }],
    expectedEffects: ['Windows Settings is foreground'],
    verification: 'poll until the Settings window is the verified target',
    failures: ['Settings window could not be verified'],
    alternatives: ['launch-app'],
    permission: 'session',
    retrySafe: true,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('window-operation', {
    actions: ['window'],
    purpose: 'Minimize, maximize, restore, resize, snap or center the target window.',
    args: [{ name: 'op', type: 'string', required: true }, { name: 'percent', type: 'number', required: false }],
    preconditions: ['a target window is selected'],
    expectedEffects: ['window state or geometry matches the operation'],
    verification: 'read back window state/geometry after the operation',
    failures: ['operation declined by Windows', 'target changed'],
    alternatives: ['keyboard-shortcut'],
    permission: 'review',
    retrySafe: false,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('keyboard-shortcut', {
    actions: ['keys'],
    purpose: 'Send a validated keyboard chord to the foreground target application.',
    args: [{ name: 'chord', type: 'string', required: true }],
    preconditions: ['target window is foreground', 'user is not typing', 'chord is valid for the context'],
    expectedEffects: ['the target application receives the chord'],
    verification: 'input-guard confirms focus stayed on the target throughout',
    failures: ['focus changed', 'stuck modifier', 'user takeover'],
    alternatives: [],
    permission: 'review',
    retrySafe: false,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('type-text', {
    actions: ['type'],
    purpose: 'Type literal text into the foreground target (Unicode-safe, focus-guarded, per-code-point checks).',
    args: [{ name: 'text', type: 'string', required: true }],
    preconditions: ['target window is foreground', 'approval granted'],
    expectedEffects: ['text appears in the target'],
    verification: 'input guard re-checks the foreground window before every chunk; SentInput is the mechanism, never the clipboard',
    failures: ['focus changed mid-type', 'user takeover'],
    alternatives: [],
    permission: 'review',
    retrySafe: false,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('click-ui', {
    actions: ['click'],
    purpose: 'Click a control found via UI Automation, local OCR, or vision-guided location (in that order).',
    args: [{ name: 'labelOrCoords', type: 'string|{x,y}', required: true }],
    preconditions: ['target window is foreground', 'a unique control is located'],
    expectedEffects: ['the control receives the click'],
    verification: 'unique accessible/OCR/visual match inside the target window bounds',
    failures: ['control not found', 'ambiguous match', 'focus changed'],
    alternatives: ['vision-locate', 'point-ui'],
    permission: 'review',
    retrySafe: false,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('point-ui', {
    actions: ['point'],
    purpose: 'Move the ARISE pointer indicator to a located control without clicking.',
    retrySafe: true,
    sideEffect: 'none',
    lane: 'foreground'
  }),
  C('vision-locate', {
    actions: [],
    purpose: 'Locate a UI element from a fresh screenshot with a vision model (consent-gated).',
    permission: 'review',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('scroll-view', {
    actions: ['scroll'],
    purpose: 'Scroll the foreground target by a bounded amount.',
    args: [{ name: 'delta', type: 'number', required: true }],
    preconditions: ['target window is foreground'],
    permission: 'review',
    retrySafe: false,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('capture-screen', {
    actions: ['screenshot'],
    purpose: 'Capture the selected display (optionally a region) and copy it to the clipboard.',
    permission: 'none',
    retrySafe: true,
    sideEffect: 'local',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('screen-understanding', {
    actions: ['vision'],
    purpose: 'Explain or read the current screen using local perception first, cloud vision when needed.',
    args: [{ name: 'question', type: 'string', required: true }],
    preconditions: ['screen analysis enabled', 'an eligible vision profile or local OCR exists'],
    expectedEffects: ['answer grounded in a fresh capture'],
    verification: 'capture carries a timestamp, display id and target handle; stale captures are rejected',
    failures: ['screen analysis off', 'no eligible vision profile', 'stale capture'],
    alternatives: ['local-ocr'],
    permission: 'review',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('local-ocr', {
    actions: [],
    purpose: 'Read on-screen text locally with the Windows OCR engine (no upload).',
    permission: 'none',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('web-research', {
    actions: ['research'],
    purpose: 'Research a topic in an isolated background browser and summarise with sources.',
    args: [{ name: 'topic', type: 'string', required: true }],
    preconditions: ['online mode enabled'],
    expectedEffects: ['a sourced summary'],
    verification: 'source links are returned alongside claims',
    failures: ['offline mode', 'sources unreachable'],
    alternatives: ['converse'],
    permission: 'none',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('file-operation', {
    actions: ['list', 'read'],
    purpose: 'List or read files inside the configured ARISE workspace folder.',
    permission: 'none',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('create-file', {
    actions: ['note', 'document', 'pdf', 'spreadsheet'],
    purpose: 'Create a new document/note/PDF/spreadsheet in the workspace (refuses existing names).',
    args: [{ name: 'name', type: 'string', required: true }, { name: 'text', type: 'string', required: true }],
    preconditions: ['workspace folder selected'],
    expectedEffects: ['a new file exists with the requested content'],
    verification: 'file write completes and existing names are refused (safe to retry)',
    failures: ['name already exists', 'invalid path'],
    alternatives: [],
    permission: 'review',
    retrySafe: true,
    sideEffect: 'local',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('system-control', {
    actions: ['system'],
    purpose: 'System operations: theme, brightness, storage/network status.',
    args: [{ name: 'op', type: 'string', required: true }],
    expectedEffects: ['the requested system state is applied or reported'],
    verification: 'the system helper returns the applied/reported state',
    failures: ['unsupported hardware (e.g. fixed brightness panel)'],
    alternatives: ['open-settings-page'],
    permission: 'session',
    retrySafe: false,
    sideEffect: 'local',
    lane: 'foreground'
  }),
  C('system-info', {
    actions: ['info'],
    purpose: 'Report time, date, battery, tasks, skills, memories or installed apps.',
    permission: 'none',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('send-message', {
    actions: ['message'],
    purpose: 'Send a WhatsApp Desktop message after verifying contact, conversation and consent.',
    args: [{ name: 'contact', type: 'string', required: true }, { name: 'text', type: 'string', required: true }],
    preconditions: ['conversation verified', 'explicit approval'],
    expectedEffects: ['exactly one outgoing message'],
    verification: 'post-send readback distinguishes invoked vs visible; delivery is reported unconfirmed unless seen',
    failures: ['conversation mismatch', 'user interruption'],
    alternatives: [],
    permission: 'review',
    retrySafe: false,
    sideEffect: 'external',
    lane: 'foreground'
  }),
  C('remember-fact', {
    actions: ['remember'],
    purpose: 'Save a user fact to local memory.',
    permission: 'none',
    retrySafe: true,
    sideEffect: 'local',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('schedule', {
    actions: ['timer', 'delay', 'quiet'],
    purpose: 'Schedule a timer, delayed command or quiet period (persisted for restart recovery).',
    args: [{ name: 'ms', type: 'number', required: true }],
    expectedEffects: ['a persisted timer exists'],
    verification: 'the timer row is stored and fires via the tick loop',
    failures: ['duration out of range'],
    alternatives: [],
    permission: 'none',
    retrySafe: false,
    sideEffect: 'local',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('watch', {
    actions: ['watch'],
    purpose: 'Monitor an editor/browser response, terminal process, file, download or window until a genuine completion signal.',
    args: [{ name: 'goal', type: 'string', required: true }],
    preconditions: ['a supported target window or file is selected'],
    expectedEffects: ['completion is detected from a positive signal, never from mere inactivity'],
    verification: 'generation indicator cleared + text stable, process exit, or stable final file state',
    failures: ['no accessible controls', 'timeout'],
    alternatives: [],
    permission: 'none',
    retrySafe: true,
    sideEffect: 'none',
    foreground: false,
    backgroundCapable: true,
    lane: 'observer'
  }),
  C('repair-shortcut', {
    actions: ['fix'],
    purpose: 'Check, update or repair an application shortcut mapping.',
    permission: 'review',
    retrySafe: false,
    sideEffect: 'local',
    lane: 'foreground'
  })
]

const byId = new Map(CAPABILITIES.map(c => [c.capability, c]))
const byAction = new Map()
for (const c of CAPABILITIES)
  for (const a of c.actions || []) byAction.set(a, c)

function forAction(action) {
  return byAction.get(action) || null
}
function forCapability(id) {
  return byId.get(id) || null
}
function describe(action) {
  const c = forAction(action)
  return c ? { ...c } : null
}
function alternativesFor(action) {
  const c = forAction(action)
  return c ? [...(c.alternatives || [])] : []
}
function isRetrySafe(action, step) {
  const c = forAction(action)
  if (!c) return false
  // Relative operations are not safely repeatable even though their
  // capability class is: resizing/scrolling/brightness-delta would compound.
  if (step && (step.action === 'window' || step.action === 'scroll')) return false
  if (step && step.action === 'system' && typeof step.value?.delta === 'number') return false
  return !!c.retrySafe
}
function isBackgroundCapable(action) {
  const c = forAction(action)
  return !!c && (c.backgroundCapable === true || c.lane === 'observer')
}
function laneFor(action) {
  const c = forAction(action)
  return c?.lane || 'foreground'
}

module.exports = {
  CAPABILITIES,
  forAction,
  forCapability,
  describe,
  alternativesFor,
  isRetrySafe,
  isBackgroundCapable,
  laneFor
}
