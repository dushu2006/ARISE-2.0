'use strict'

// Internal development preview and benchmark panel for the ARISE particle entity.
// Allows manually triggering every operational state, concurrent combinations,
// rapid interruptions, simulated/live audio reactivity, quality presets, and
// inspecting real-time FPS / frame-time / p95 metrics.
function createParticlePreviewPanel(deps) {
  const { h, p, row, box, panel, button, field, canvasEl, stateHub, audio, engine, getSettings, onMicTest, onSpeechTest } = deps

  let seqTimer = null
  let interruptTimer = null
  let currentStates = new Set(['idle'])
  const metricsEl = document.createElement('div')
  metricsEl.className = 'fx-hud'
  metricsEl.textContent = 'Initializing WebGL 2 particle engine…'

  const stage = box('fx-stage')
  stage.append(canvasEl, metricsEl)

  const stateLabels = [
    ['idle', 'Idle'],
    ['wake', 'Wake pulse'],
    ['listening', 'Listening'],
    ['thinking', 'Thinking'],
    ['speaking', 'Speaking'],
    ['executing', 'Executing'],
    ['completed', 'Completed'],
    ['error', 'Error'],
    ['waiting', 'Waiting'],
    ['sleeping', 'Sleeping']
  ]

  const concurrentToggle = field('Allow concurrent state toggles', 'checkbox', false)
  const simAudio = field('Simulated audio amplitude', 'range', 0, [0, 1, 0.02])
  simAudio.input.min = 0; simAudio.input.max = 1; simAudio.input.step = 0.02
  simAudio.input.value = 0
  simAudio.input.oninput = () => audio.setSimulated(Number(simAudio.input.value))

  const progressSlider = field('Execution progress (0 = indeterminate)', 'range', 0, [0, 1, 0.05])
  progressSlider.input.min = 0; progressSlider.input.max = 1; progressSlider.input.step = 0.05
  progressSlider.input.value = 0

  const stateBtns = new Map()
  function syncButtons() {
    for (const [id, b] of stateBtns) b.classList.toggle('primary', currentStates.has(id))
  }

  function applySelection(id) {
    stopSequence()
    if (concurrentToggle.val && !['wake', 'completed', 'error', 'idle'].includes(id)) {
      currentStates.delete('idle')
      if (currentStates.has(id) && currentStates.size > 1) currentStates.delete(id)
      else currentStates.add(id)
    } else {
      currentStates = new Set([id])
    }
    const prog = Number(progressSlider.input.value)
    stateHub.setOverride({ states: [...currentStates], progress: prog > 0 ? prog : -1 })
    syncButtons()
  }

  progressSlider.input.oninput = () => {
    const prog = Number(progressSlider.input.value)
    stateHub.setOverride({ states: [...currentStates], progress: prog > 0 ? prog : -1 })
  }

  const stateRow = row(...stateLabels.map(([id, label]) => {
    const b = button(label, () => applySelection(id))
    stateBtns.set(id, b)
    return b
  }))
  syncButtons()

  function stopSequence() {
    if (seqTimer) { clearInterval(seqTimer); seqTimer = null }
    if (interruptTimer) { clearInterval(interruptTimer); interruptTimer = null }
  }

  const sequence = ['idle', 'wake', 'listening', 'thinking', 'speaking', 'executing', 'completed', 'waiting', 'error', 'sleeping']
  function startAutoSequence() {
    stopSequence()
    let i = 0
    const next = () => {
      const st = sequence[i % sequence.length]
      currentStates = new Set([st])
      stateHub.setOverride({ states: [st], progress: st === 'executing' ? ((i % 5) + 1) / 5 : -1 })
      audio.setSimulated(st === 'listening' || st === 'speaking' ? 0.72 : 0)
      simAudio.input.value = st === 'listening' || st === 'speaking' ? 0.72 : 0
      syncButtons()
      i++
    }
    next()
    seqTimer = setInterval(next, 2400)
  }

  function startRapidInterruptions() {
    stopSequence()
    const rapid = ['thinking', 'speaking', 'executing', 'listening', 'waiting', 'completed']
    let i = 0
    interruptTimer = setInterval(() => {
      const st = rapid[i % rapid.length]
      currentStates = new Set([st])
      stateHub.setOverride({ states: [st], progress: -1 })
      syncButtons()
      i++
      if (i > 18) stopSequence()
    }, 340)
  }

  const s = getSettings()
  const qualitySel = field('Quality preset', 'select', s.particleQuality || 'auto', [
    ['auto', 'Auto (adaptive)'],
    ['low', 'Low (7,500)'],
    ['medium', 'Medium (22,000)'],
    ['high', 'High (50,000)'],
    ['ultra', 'Ultra (75,000)']
  ])
  qualitySel.input.onchange = () => engine.updateConfig({ quality: qualitySel.val })

  const metricTimer = setInterval(() => {
    const m = engine.getMetrics()
    const snap = stateHub.getSnapshot()
    const activeW = Object.entries(snap.weights)
      .filter(([, v]) => v > 0.05)
      .map(([k, v]) => `${k}:${Math.round(v * 100)}%`)
      .join(' ')
    metricsEl.textContent = `${m.backend} · ${m.particles.toLocaleString()} pts (${m.tier}) · ${m.fps} FPS · ${m.frameMs} ms avg · ${m.p95Ms} ms p95 · ${activeW || snap.primary}`
  }, 300)

  // Pointer interaction bindings directly on preview canvas
  canvasEl.addEventListener('pointermove', e => engine.onPointerMove(e.clientX, e.clientY))
  canvasEl.addEventListener('pointerleave', () => engine.onPointerLeave())
  canvasEl.addEventListener('pointerdown', e => engine.onPointerClick(e.clientX, e.clientY))

  const root = panel(
    h('Particle Entity · Development Preview & Benchmark'),
    p('Hover, click for radial ripple, or toggle concurrent states to verify smooth GPU Transform Feedback morphing and frame times.'),
    stage,
    stateRow,
    box('grid', concurrentToggle.el, qualitySel.el, simAudio.el, progressSlider.el),
    row(
      button('Auto sequence', startAutoSequence, 'primary'),
      button('Rapid interrupt test', startRapidInterruptions),
      button('Speaking + Executing', () => {
        stopSequence()
        currentStates = new Set(['speaking', 'executing'])
        stateHub.setOverride({ states: ['speaking', 'executing'], progress: -1 })
        audio.setSimulated(0.68); simAudio.input.value = 0.68
        syncButtons()
      }),
      button('Test mic input', () => onMicTest && onMicTest()),
      button('Test outgoing audio', () => onSpeechTest && onSpeechTest()),
      button('Return to live state', () => {
        stopSequence()
        audio.setSimulated(0); simAudio.input.value = 0
        stateHub.setOverride(null)
        currentStates = new Set(['idle'])
        syncButtons()
      })
    )
  )

  return {
    el: root,
    destroy() {
      stopSequence()
      clearInterval(metricTimer)
      audio.setSimulated(0)
      stateHub.setOverride(null)
    }
  }
}

if (typeof window !== 'undefined') window.createParticlePreviewPanel = createParticlePreviewPanel
