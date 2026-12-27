'use strict'
const $ = id => document.getElementById(id)
const icons = {
  plus: 'M12 4v16M4 12h16',
  chat: 'M4 4h16v12H9l-5 4z M8 9h8m-8 3h4',
  tasks: 'M9 6h11M9 12h11M9 18h11M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2',
  skills: 'M12 3 3 8l9 5 9-5z M3 12l9 5 9-5M3 16l9 5 9-5',
  apps: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  memory: 'M5 4h14v16H5z M9 4v16M12 9h4m-4 4h4',
  models: 'M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  settings: 'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  orb: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  stop: 'M5 5h14v14H5z',
  mic: 'M9 5a3 3 0 1 1 6 0v7a3 3 0 1 1-6 0zM5 11v1a7 7 0 0 0 14 0v-1M12 19v3',
  send: 'M12 20V4m-7 7 7-7 7 7',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  timer: 'M21 13a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 8v5l3 2M9 2h6'
}
const tabs = {
  chat: 'Conversation',
  tasks: 'Tasks & timers',
  skills: 'Skills & shortcuts',
  apps: 'Windows apps',
  memory: 'Memory',
  models: 'AI & models',
  settings: 'Settings'
}
const role = location.hash.slice(1) || 'workspace'
let data = {},
  s = {},
  tab = 'chat',
  partial = '',
  pending = new Set(),
  mic = 'off',
  wakeState = null,
  speaking = false,
  media, timer, latest = 0,
  fxState = null,
  fxAudio = null,
  introEngine = null,
  orbEngine = null,
  previewPanel = null,
  previewEngine = null

function particleConfig(cfg) {
  return {
    enabled: cfg.particlesEnabled !== false,
    quality: cfg.particleQuality || 'auto',
    colorMode: cfg.particleColorMode || 'arise',
    primaryColor: cfg.particlePrimary || '#f3bc0b',
    secondaryColor: cfg.particleSecondary || '#ec3e16',
    glow: Number.isFinite(cfg.particleGlow) ? cfg.particleGlow : 1,
    speed: Number.isFinite(cfg.particleSpeed) ? cfg.particleSpeed : 1,
    audioSensitivity: Number.isFinite(cfg.particleAudioSensitivity) ? cfg.particleAudioSensitivity : 1,
    idleMotion: Number.isFinite(cfg.particleIdleMotion) ? cfg.particleIdleMotion : 1,
    pointerEnabled: cfg.particlePointer !== false,
    reduceMotion: !!cfg.reduceMotion,
    powerSave: !!cfg.particlePowerSave
  }
}

function syncParticleConfigs(cfg) {
  const pc = particleConfig(cfg)
  introEngine?.updateConfig(pc)
  orbEngine?.updateConfig(pc)
  previewEngine?.updateConfig(pc)
  if (fxState) {
    const muted = !cfg.talk || (cfg.quiet || 0) > Date.now()
    fxState.applyEvent('muted', { on: muted })
  }
}

function destroyPreview() {
  if (previewPanel) {
    previewPanel.destroy()
    previewPanel = null
  }
  if (previewEngine) {
    previewEngine.destroy()
    previewEngine = null
  }
}
const element = (tag, txt = '', cls = '') => {
  const e = document.createElement(tag);
  e.textContent = txt;
  e.className = cls;
  return e
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    p = document.createElementNS(svg.namespaceURI, 'path')
  svg.setAttribute('viewBox', '0 0 24 24')
  for (const [k, v] of Object.entries({
      d: icons[name],
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.65',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    })) p.setAttribute(k, v)
  svg.append(p);
  return svg
}

function notice(msg) {
  if (role !== 'workspace') return
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => $('toast').hidden = true, 4800)
}
const call = (k, v) => window.arise.call(k, v)
window.addEventListener('unhandledrejection', e => {
  notice(String(e.reason?.message || e.reason).split('Error: ').at(-1));
  e.preventDefault()
})
const button = (text, fn, cls = '', name) => {
  const b = element('button', text, cls);
  b.type = 'button';
  b.onclick = fn;
  if (name) b.prepend(icon(name));
  return b
}

function box(cls, ...kids) {
  const b = element('div', '', cls);
  b.append(...kids);
  return b
}
const row = (...kids) => box('row', ...kids),
  panel = (...kids) => box('panel', ...kids),
  p = t => element('p', t),
  h = t => element('h3', t)
const item = (title, desc, ...actions) => box('item', box('', element('div', title), p(desc)), row(...actions))

function field(label, type = 'text', value = '', options = []) {
  const input = element(type === 'select' ? 'select' : type === 'area' ? 'textarea' : 'input')
  if (type === 'select')
    for (const choice of options) {
      const [id, name] = Array.isArray(choice) ? choice : [choice, choice];
      input.append(new Option(name, id))
    }
  else if (type === 'area') input.rows = 4
  else input.type = type
  if (type === 'checkbox') input.checked = value
  else input.value = value
  input.autocomplete = 'off';
  input.spellcheck = false
  const wrapper = element('label', label);
  wrapper.append(input)
  return {
    input,
    el: wrapper,
    get val() {
      return type === 'checkbox' ? input.checked : type === 'range' ? Number(input.value) : input.value.trim()
    }
  }
}

function theme(config) {
  s = config
  document.documentElement.style.setProperty('--a', s.theme)
  document.documentElement.style.setProperty('--size', s.size + 'px')
  document.body.classList.toggle('reduce', s.reduceMotion)
  syncParticleConfigs(s)
}

function wakeStatusText(snapshot) {
  const w = snapshot || wakeState || {}
  switch (w.state) {
    case 'listening': return w.test ? 'Wake-word test listening — say “ARISE”.' : 'Wake word armed — say “ARISE”.'
    case 'starting': return 'Wake word starting…'
    case 'detected': return 'Wake word detected — listening for your instruction.'
    case 'instruction': return 'Listening for your instruction.'
    case 'recovering': return 'Wake word recovering — ' + (w.reason || 'restarting the local listener.')
    case 'unavailable': return 'Wake word unavailable — ' + (w.lastError || w.reason || 'check microphone and speech settings.')
    case 'disabled': return w.reason ? 'Wake word off — ' + w.reason : 'Wake word off.'
    default: return s.wake ? 'Wake word starting…' : 'Wake word off.'
  }
}
function updateWakeSurfaces() {
  const status = $('wakeStatus')
  if (status) {
    const w = wakeState || {}
    const detail = [w.locale ? 'Language ' + w.locale : '', w.input || ''].filter(Boolean).join(' · ')
    status.textContent = wakeStatusText(w) + (detail ? '  (' + detail + ')' : '')
  }
}
function reflect() {
  document.body.dataset.state = speaking ? 'speak' : !['off', 'wake'].includes(mic) ? 'listen' : pending.size ?
    'busy' : 'idle'
  if (role !== 'workspace') return
  $('listen').querySelector('span').textContent = ['off', 'wake'].includes(mic) ? 'Speak' : 'End voice'
  $('listen').classList.toggle('accent', !['off', 'wake'].includes(mic))
  $('stop').hidden = !pending.size && !speaking
  const liveHost=s.modelMode==='realtime'?new URL(s.profiles.find(x=>x.id===s.realtimeProfile)?.url||'https://unknown').host:'Gemini'
  $('status').textContent = (s.quiet > Date.now() ? 'Quiet until ' + new Date(s.quiet).toLocaleTimeString() +
    '   ' : '') + ({
    live: 'Live · audio shared with '+liveHost+(pending.size?' · '+pending.size+' pending':''),
    connecting: 'Connecting to '+liveHost+'…',
    whisper: 'Listening · local Whisper',
    command: 'Listening…',
    transcribing: 'Transcribing…',
    working: 'Working…',
    starting: 'Opening microphone…'
  } [mic] || (speaking ? 'Speaking' : pending.size ? 'Working on ' + pending.size + ' task' + (pending.size >
    1 ? 's' : '') + '…' : ''))
  $('privacy').textContent = (s.localOnly ? 'Offline · local providers only' : 'Online · ' + (s.vision ?
    'screen analysis on request' : 'screen analysis off')) + '   /   ' + (s.wake ? (wakeState?.armed ?
    'Say “ARISE”' : wakeStatusText()) : s.shortcut
    .replaceAll('+', ' + '))
  updateWakeSurfaces()
  $('railInfo').replaceChildren(element('div', wakeState?.armed ? 'Wake word armed' : !['off', 'wake'].includes(mic) ?
    'Voice active' : wakeState && s.wake ? wakeStatusText() : mic === 'off' ? 'Voice on demand' : 'Voice active', 'dot'), element('div', s.modelMode === 'live' ? 'Gemini Live' :
    ['speech','realtime'].includes(s.modelMode)?'Voice · '+s.realtimeModel:'Local · '+(data.recognition||'Windows')))
  $('model').textContent = s.profiles.filter(x=>!x.voiceOnly).find(x => !s.localOnly || /^http:\/\/(127\.0\.0\.1|localhost)/.test(x.url))
    ?.model || 'Local commands'
}

function chat() {
  const feed = $('feed'),
    near = feed.scrollTop + feed.clientHeight > feed.scrollHeight - 80
  if (!data.messages.length && !partial) {
    if ($('intro') && introEngine) {
      introEngine.setVisible(true)
      return
    }
    feed.replaceChildren()
    const intro = box('');
    intro.id = 'intro'
    const btn = button('', () => call('listen'), 'entity-host');
    btn.id = 'introEntity'
    btn.title = 'Start voice'
    btn.setAttribute('aria-label', 'Start voice')
    if (s.particlesEnabled !== false && window.AriseParticleEngine && fxState && fxAudio) {
      const canvas = element('canvas', '', 'entity-canvas')
      btn.append(canvas)
      if (introEngine) introEngine.destroy()
      introEngine = window.AriseParticleEngine.createParticleEngine(canvas, {
        stateHub: fxState,
        audio: fxAudio,
        config: { ...particleConfig(s), scale: 1.08 }
      })
      btn.addEventListener('pointermove', e => introEngine?.onPointerMove(e.clientX, e.clientY))
      btn.addEventListener('pointerleave', () => introEngine?.onPointerLeave())
      btn.addEventListener('pointerdown', e => introEngine?.onPointerClick(e.clientX, e.clientY))
      introEngine.start()
    } else {
      btn.className = 'halo'
      const mark = element('span', '', 'mark');
      mark.append($('logo').content.cloneNode(true));
      btn.append(mark)
    }
    intro.append(btn, element('h1', s.name ? 'Ready, ' + s.name + '?' : 'What can I do for you?'), p(
        'Speak a command or type a request to get started.'),
      row(...[
        ['apps', 'Open an app', 'open '],
        ['eye', 'Read my screen', 'read my screen'],
        ['timer', 'Set a reminder', 'remind me in 10 minutes to ']
      ].map(([i, l, q]) => button(l, () => {
        $('input').value = q;
        $('input').focus()
      }, '', i))))
    feed.append(intro)
    return
  }
  if (introEngine) {
    introEngine.destroy()
    introEngine = null
  }
  feed.replaceChildren()
  for (const msg of data.messages) feed.append(element('div', msg.body, 'message ' + msg.role))
  if (partial) feed.append(element('div', partial, 'message assistant partial'))
  if (near || pending.size) feed.scrollTop = feed.scrollHeight
}

function navigate(id) {
  if (!Object.hasOwn(tabs, id)) return
  if (id !== 'settings') destroyPreview()
  if (id !== 'chat' && introEngine) introEngine.setVisible(false)
  tab = id;
  $('heading').textContent = tabs[id];
  $('chat').hidden = id !== 'chat';
  $('page').hidden = id === 'chat'
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('selected', b.dataset.tab === id))
  if (id === 'chat') {
    chat();
    $('feed').scrollTop = $('feed').scrollHeight;
    return
  }
  $('page').scrollTop = 0;
  draw()
}
async function update(drawAll = false) {
  const seq = ++latest,
    r = await call('get')
  if (seq !== latest && !drawAll) return
  data = r;
  theme(r.config);
  mic = r.mode;
  if (r.wake) wakeState = r.wake;
  reflect()
  if (tab === 'chat') chat()
  else if (drawAll || tab === 'tasks') draw()
}
async function save(key, value) {
  await call(key, value);
  await update(true);
  notice('Saved')
}

function draw() {
  const page = $('page')
  page.replaceChildren()
  const intro = (title, body) => page.append(element('h2', title), p(body))
  if (tab === 'settings') {
    intro('Make ARISE yours', 'Choose how your assistant listens, speaks and appears over other windows.')
    const fields = {},
      f = (key, title, type = 'text', options = []) => {
        const a = field(title, type, s[key], options);
        fields[key] = a
        if (type === 'checkbox') {
          a.el.className = 'item'
        }
        if (type === 'range') {
          const [min, max, step] = options;
          Object.assign(a.input, {
            min,
            max,
            step,
            value: s[key]
          })
        }
        return a.el
      }
    const devices = f('microphone', 'Microphone for commands and Live', 'select',
      [
        ['', 'Windows default'], ...(s.microphone ? [
          [s.microphone, 'Saved microphone']
        ] : [])
      ])
    const meter = element('meter')
    meter.id = 'inputLevel'
    meter.style.width = '100%'
    const feedback = p('Save your settings, then test a phrase. The test never runs a command.')
    feedback.id = 'inputFeedback'
    const wakeStatus = p(wakeStatusText(data.wake || wakeState))
    wakeStatus.id = 'wakeStatus'
    async function refreshInputs() {
      const input = fields.microphone.input
      const previous = input.value
      const sources = (await navigator.mediaDevices.enumerateDevices()).filter(d =>
        d.kind === 'audioinput' && d.deviceId && !['default', 'communications'].includes(d.deviceId))
      input.replaceChildren(new Option('Windows default', ''))
      sources.forEach((d, i) => input.append(new Option(d.label || 'Microphone ' + (i + 1), d.deviceId)))
      if (previous && !sources.some(d => d.deviceId === previous)) input.append(new Option(
        'Saved microphone · unavailable', previous))
      input.value = previous
    }
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) refreshInputs().catch(
  () => {})
    page.append(panel(h('Interaction'), box('grid', f('name', 'What should I call you?'), f('mode',
          'Personality / speaking style', 'select', ['Professional', 'Neutral', 'Friendly', 'Concise', 'Detailed', 'Formal']), f(
          'modelMode', 'Voice engine', 'select', [
            ['standard', 'Local transcription + chat'], ['realtime','OpenAI-compatible Realtime'],['speech','Local transcription + provider speech'],
            ['live', 'Gemini Live · direct voice']
          ]), f('voice', 'Windows voice', 'select', [
          ['', 'Default English voice'], ...speechSynthesis.getVoices().map(v => v.name)
        ]), f('rate', 'Speaking speed', 'range', [.6, 1.7, .05]), f('volume', 'Volume', 'range', [0, 1, .05]),
          f('micSensitivity', 'Microphone sensitivity (higher = louder voice needed)', 'range', [.5, 2, .1])),
        f('talk', 'Speak answers aloud', 'checkbox'), f('speechMuted', 'Mute speech only — microphone and tasks keep working', 'checkbox'), f('wake',
          'Listen locally for “ARISE” using Windows speech', 'checkbox'),
        p(
          'Say “ARISE” once, optionally with the command in the same breath (“Arise, open Chrome”) — it is never dropped. With Live enabled the next microphone session streams to your selected voice provider. End voice disconnects it.'
          ),
        f('taskStartAck', 'Speak a short acknowledgement when a task starts (“On it” — off by default)', 'checkbox'),
        f('announceCompletion', 'Announce completed actions aloud', 'checkbox'),
        f('announceProgress', 'Announce progress on long-running tasks', 'checkbox'),
        f('voiceFallback', 'If the selected voice fails', 'select', [
          ['visual', 'Show the problem — never switch voice'],
          ['local', 'Allow Windows voice fallback']
        ]),
        f('verbosity', 'Response verbosity', 'select', [
          ['concise', 'Concise'],
          ['balanced', 'Balanced'],
          ['detailed', 'Detailed']
        ]),
        f('locale', 'Windows speech language', 'select', ['en-US', 'en-IN', 'en-GB', 'en-AU']), f('speechEngine','Command recognition','select',[['auto','Whisper when installed'],['windows','Windows speech'],['custom','Custom Whisper URL']]), f('whisper',
          'Optional local whisper.cpp URL for mixed Telugu / English, e.g. http://127.0.0.1:8080/inference'), f(
          'shortcut', 'Voice shortcut'), p('Ctrl + Alt + A opens ARISE. Ctrl + Alt + Esc stops all actions.')),
      panel(h('Speech input'),p('Saved command engine · '+(data.recognition||'Windows')+'. A saved Whisper URL takes priority in automatic mode.'), devices, meter, feedback, wakeStatus,
        row(button('Test recognition', async () => {
          if (fields.speechEngine.val !== s.speechEngine || fields.microphone.val !== s.microphone || fields.locale.val !== s.locale || fields.whisper
            .val !== s.whisper)
            return notice('Save settings before testing your changes.')
          feedback.textContent = 'Opening microphone…'
          await call('testInput')
        }), button('Refresh microphones', refreshInputs), button('Stop test', () => call('stopInput'))),
        row(button('Test wake word', async () => {
          feedback.textContent = 'Wake-word test listening — say “ARISE”, optionally followed by a command. Nothing will run.'
          await call('testWake')
        }), button('Stop wake test', () => call('stopWakeTest'))),
        f('reviewSpeech', 'Review standard voice commands before running', 'checkbox'),
        p(
          'The wake word runs locally and uses the Windows default input device; the microphone selected above is used for commands and Live. “Wake word armed” is shown only while the local listener is actually running. Test recognition uses Windows English or the configured local Whisper server.')
        ),
      panel(h('Appearance'), box('grid', f('theme', 'Accent color', 'color'), f('size', 'Floating entity size', 'range',
        [64, 280, 4])), f('autoHide', 'Hide the floating entity when idle', 'checkbox'), f('reduceMotion',
        'Reduce animation', 'checkbox'), f('notify', 'Show task notifications', 'checkbox'), f('startup',
        'Open in the background when I sign in', 'checkbox')),
      (() => {
        const previewSlot = box('')
        const togglePreview = button('Open Particle Preview', () => {
          if (previewPanel) {
            destroyPreview()
            previewSlot.replaceChildren()
            togglePreview.textContent = 'Open Particle Preview'
            return
          }
          if (!window.AriseParticleEngine || !window.createParticlePreviewPanel || !fxState || !fxAudio) {
            return notice('Particle engine unavailable.')
          }
          const canvasEl = element('canvas', '', 'entity-canvas')
          previewEngine = window.AriseParticleEngine.createParticleEngine(canvasEl, {
            stateHub: fxState,
            audio: fxAudio,
            config: { ...particleConfig(s), scale: 1.0 }
          })
          previewPanel = window.createParticlePreviewPanel({
            h, p, row, box, panel, button, field, canvasEl,
            stateHub: fxState,
            audio: fxAudio,
            engine: previewEngine,
            getSettings: () => s,
            onMicTest: () => call('testInput'),
            onSpeechTest: () => { media.setSpeechSuppressed?.(false); media.say('Testing outgoing audio reactivity across frequencies.', {
              ...s, talk: true, speechMuted: false, quiet: 0, rate: fields.rate.val, voice: fields.voice.val
            }) }
          })
          previewSlot.replaceChildren(previewPanel.el)
          previewEngine.start()
          togglePreview.textContent = 'Close Particle Preview'
        })
        return panel(
          h('Particle entity'),
          p('GPU-accelerated WebGL 2 particle simulation forming the ARISE logo and morphing across live operational states.'),
          f('particlesEnabled', 'Enable particle visualization', 'checkbox'),
          box('grid',
            f('particleQuality', 'Particle quality', 'select', [
              ['auto', 'Auto (adaptive)'],
              ['low', 'Low (7,500)'],
              ['medium', 'Medium (22,000)'],
              ['high', 'High (50,000)'],
              ['ultra', 'Ultra (75,000)']
            ]),
            f('particleColorMode', 'Color palette', 'select', [
              ['arise', 'Original ARISE (gold → orange → red)'],
              ['theme', 'Custom particle colors']
            ]),
            f('particlePrimary', 'Primary / apex color', 'color'),
            f('particleSecondary', 'Secondary / tip color', 'color'),
            f('particleGlow', 'Glow intensity', 'range', [0.2, 2.0, 0.05]),
            f('particleSpeed', 'Animation speed', 'range', [0.3, 2.0, 0.05]),
            f('particleAudioSensitivity', 'Audio reactivity sensitivity', 'range', [0.2, 2.5, 0.05]),
            f('particleIdleMotion', 'Idle movement intensity', 'range', [0.0, 2.0, 0.05])
          ),
          f('particlePointer', 'Respond to mouse hover, click ripples and drag inertia', 'checkbox'),
          f('particlePowerSave', 'Power-saving mode (lower frame rate and GPU usage)', 'checkbox'),
          row(togglePreview),
          previewSlot
        )
      })(),
      panel(h('Privacy and learning'), f('localOnly',
          'Offline mode · no online AI, research or website commands', 'checkbox'), p(
          'Applications you launch have their own network settings. Offline mode does not disconnect Windows.'),
        f('quickLaunch', 'Open recognized apps without asking in Live voice', 'checkbox'),
        p('Applies to direct launches and repeats of common apps at known installation paths. Other actions keep their own review settings.'),
        f('autoActions', 'Allow desktop actions without asking', 'checkbox'),
        p('Run direct and Live typing, shortcuts, clicks, searches and websites automatically without a confirmation prompt. WhatsApp messages and screen sharing keep their own approval settings.'),
        f('vision', 'Allow on-demand screen analysis by a vision profile', 'checkbox'), p(
          'A full display image is sent to the selected vision model. Select a local profile for private work.'
        ), f('liveVision', 'Allow Gemini Live screen requests without asking', 'checkbox'), p(
          'Optional. During a Live conversation, Gemini can request the selected display without another prompt. The vision profile receives the image and Gemini receives its answer. Turning off screen analysis clears this permission.'
        ), f('display', 'Screen to analyze', 'select', [
          ['active', 'Target display'],
          ['primary', 'Primary display'], ...(data.displays || [])
        ]), f('history', 'Keep local conversation and task history', 'checkbox'), f('learn',
          'Learn repeat workflows and suggest new skills', 'checkbox'), f('autoLearn',
          'Automatically save successful multi-step tasks as workflows (parameterised for reuse)', 'checkbox'), f('allowFallback',
          'Try other eligible profiles if the selected provider fails', 'checkbox')),
      row(button('Save settings', () => save('save', Object.fromEntries(Object.entries(fields).map(([k, x]) => [
        k, x.val
      ]))), 'primary'), button('Test speech', () => { media.setSpeechSuppressed?.(false); media.say('I’m ready. What would you like to do?', {
        ...s,
        talk: true,
        speechMuted: false,
        quiet: 0,
        rate: fields.rate.val,
        voice: fields.voice.val
      }) }), button('End quiet time', () => save('silence')), button('Quit ARISE', () => call('quit'))))
  }
  if (tab === 'models') {
    intro('AI connections',
      'Local commands work without keys. Choose the first eligible profile for reasoning and enable vision only on models that support images.'
    )
    const list = panel(h('Model priority'))
    if (!s.profiles.length) list.append(p(
      'No models configured. Start with an existing local Ollama model, or add a provider.'))
    let editing
    for (const [i, m] of s.profiles.entries()) list.append(item(m.model, m.provider + ' · ' + m.count + ' keys' +
      (m.voiceOnly?' · Voice only':'') + (m.vision ? ' · Vision' : '') + (!m.voiceOnly && m===s.profiles.find(x=>!x.voiceOnly) ? ' · First' : ''), button('Test', async () => notice(
        await call('testProfile', m.id))), button('First', () => save('chooseProfile', m.id)), button('Edit',
        () => {
          editing = m.id;
          provider.input.value = m.provider;
          url.input.value = m.url; url.input.readOnly=m.provider!=='Custom'
          model.input.value = m.model;
          vision.input.checked = m.vision;
          keys.input.value = '';
          only.input.checked=!!m.voiceOnly; lookup.refresh(); model.input.focus()
        }), button('Remove', () => save('removeProfile', m.id), 'warn')))
    const provider = field('Provider', 'select', '', [['','Choose a provider'],...Object.keys(data.endpoints)]),
      url = field('OpenAI-compatible API base', 'text', ''),
      model = field('Model ID'),
      only = field('Voice-only connection · exclude from chat and vision','checkbox',false), vision = field('Vision capable', 'checkbox', false),
      keys = field('API keys, one per line', 'area')
    keys.input.style.webkitTextSecurity = 'disc'
    url.input.readOnly=true
    provider.input.onchange = () => {
      url.input.readOnly=provider.val!=='Custom'
      url.input.value = data.endpoints[provider.val]||''; model.input.value=''; lookup.schedule();
      keys.input.value = ''
    }
    const liveKey = field(s.hasLiveKey ? 'Replace saved Gemini Live key' : 'Gemini Live API key', 'password'),
      liveModel = field('Live model', 'text', s.liveModel),
      liveVoice = field('Native voice', 'select', s.liveVoice, ['Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede',
        'Leda', 'Orus', 'Zephyr'
      ])
    function catalog(target,params){
      const select=field('Available models','select','',[['','Choose a model or enter an ID']])
      const status=p('')
      let revision=0,timer
      select.input.onchange=()=>{if(select.val)target.input.value=select.val}
      const refresh=async()=>{
        clearTimeout(timer)
        const id=++revision
        select.input.replaceChildren(new Option('Choose a model or enter an ID',''))
        status.textContent='Fetching models…'
        try{
          const request=params()
          if(!request.geminiLive&&!request.provider&&!request.saved || request.saved&&!request.id){
            status.textContent='Choose a connection to list models.'
            return
          }
          if(!request.saved&&!request.geminiLive&&!request.id&&!request.keys&&!['Ollama','LMStudio'].includes(request.provider)&&!(request.provider==='Custom'&&request.url)){
            status.textContent='Enter the API connection details to fetch models.'
            return
          }
          const {models,failed}=await call('discover',request)
          if(id!==revision)return
          for(const m of models)select.input.append(new Option(m,m))
          if(models.includes(target.val))select.input.value=target.val
          status.textContent=models.length+' models'+(failed?' · Some keys or pages failed':'')
        }catch(e){if(id===revision)status.textContent=String(e.message).split('Error: ').at(-1)}
      }
      const schedule=()=>{
        revision++;clearTimeout(timer)
        select.input.replaceChildren(new Option('Waiting for connection…',''))
        timer=setTimeout(refresh,750)
      }
      return {refresh,schedule,el:box('',select.el,row(button('Refresh models',refresh),status),target.el)}
    }
    const lookup=catalog(model,()=>({id:editing,provider:provider.val,url:url.val,keys:keys.val}))
    url.input.oninput=()=>{keys.input.value='';lookup.schedule()}
    keys.input.oninput=lookup.schedule
    const google=catalog(liveModel,()=>({geminiLive:true,keys:liveKey.val}))
    liveKey.input.oninput=google.schedule
    if(s.hasLiveKey&&!s.localOnly)google.refresh()
    const connection=field('Voice connection','select',s.realtimeProfile,[['','Choose a saved profile'],...s.profiles.map(x=>[x.id,x.provider+' · '+x.model])])
    const audioModel=field('Voice model ID','text',s.realtimeModel)
    const speaker=field('Voice ID','text',s.realtimeVoice)
    const names=element('datalist'); names.id='voices'
    for(const name of 'marin cedar alloy ash ballad coral echo sage shimmer verse'.split(' '))names.append(new Option(name,name))
    speaker.input.setAttribute('list',names.id)
    const audio=catalog(audioModel,()=>({id:connection.val,saved:true}))
    connection.input.onchange=()=>{
      audioModel.input.value=s.profiles.find(x=>x.id===connection.val)?.model||''
      audio.refresh()
    }
    if(s.realtimeProfile)audio.refresh()
    page.append(list, panel(h('Model profile'), provider.el, url.el, keys.el,lookup.el,only.el,vision.el,p(
        'Keys stay encrypted on this Windows account. A blank key field keeps existing keys only for the same endpoint. Check the connection with Test.'
      ), button('Save profile', () => save('profile', {
        id: editing,
        provider: provider.val,
        url: url.val,
        model: model.val,
        voiceOnly:only.val,vision: vision.val,
        keys: keys.val
      }), 'primary')),
      panel(h('Compatible voice · Realtime or speech'),p('Save an NVIDIA or Custom profile above. Choose a Realtime model with audio and function calls, or a speech model supporting /audio/speech with WAV output. The catalog includes text and speech-only models too. Enter a provider voice ID or use a suggested voice.'),connection.el,audio.el,speaker.el,names,button('Save voice configuration',()=>save('save',{realtimeProfile:connection.val,realtimeModel:audioModel.val,realtimeVoice:speaker.val}),'primary'),p('Under Settings → Voice engine, Realtime sends microphone audio. Provider speech sends answer text, including any screen answers, to this profile. If it fails, ARISE never switches voice silently: it shows the problem, unless you enable Windows voice fallback under Settings → Interaction. Both use the first key.')),
      panel(h('Gemini Live'), p(
        'Select Gemini Live under Settings to use native streaming speech. Online providers may charge for usage.'
      ), liveKey.el, google.el,liveVoice.el, row(button('Save Live configuration',
        async () => {
          if (liveKey.val) await call('liveKey', liveKey.val);
          await save('save', {
            liveModel: liveModel.val,
            liveVoice: liveVoice.val
          })
        }, 'primary'), button('Remove key', () => save('liveKey', '')))))
  }
  if (tab === 'apps') {
    intro('Installed applications',
      'Start menu and registered applications are discovered locally. Register a trusted portable executable under an alias.'
    )
    const alias = field('Optional application alias'),
      search = field('Filter installed apps'),
      list = panel()

    function filter() {
      list.replaceChildren(...[...new Set(data.apps)].sort().filter(x => x.toLowerCase().includes(search.val
        .toLowerCase())).map(x => item(x, '', button('Open', () => submit('open installed app ' + x)))))
    }
    search.input.oninput = filter;
    filter()
    page.append(panel(h('File workspace'), p(data.root || 'Documents / ARISE'), p(
      'Commands can list files, read small text files and create new documents here. Choose a folder without private or confidential content.'
    ), row(button('Choose folder', () => save('folder', 'choose')), button('Restore default', () => save(
      'folder', 'default')), button('Open folder', () => call('workspace')))), panel(alias.el, row(button(
      'Register executable', () => save('register', alias.val), 'primary'), button('Rescan', () => save(
      'scan'))), ...s.manual.map(m => item(m.name, m.path, button('Remove', () => save('removeApp', m
      .path))))), search.el, list)
  }
  if (tab === 'tasks') {
    intro('Activity', 'Timers run while ARISE is open. Pausing takes effect at the next action boundary.')
    if (data.timers.length) page.append(panel(h('Scheduled'), ...data.timers.map(t => item(t.data.note || t.data
      .command, new Date(t.due).toLocaleString(), button('Cancel', () => save('cancelTimer', t.id))))))
    page.append(panel(h('Recent tasks'), ...(data.jobs.length ? data.jobs.map(t => item(t.goal, t.state + ' · ' +
      t.detail.slice(0, 310), ...(['running', 'planning', 'paused', 'watching', 'approval'].includes(t
        .state) ? [button(t.state === 'paused' ? 'Resume' : 'Pause', () => call('pause', {
        id: t.id,
        paused: t.state !== 'paused'
      })), button('Stop', () => call('stop', t.id), 'warn')] : []))) : [p(
      'No tasks yet. Try “remind me in 10 minutes to stretch”.')])))
  }
  if (tab === 'memory') {
    intro('Personal memory',
      'Say “remember that…” to add a preference. Recent turns provide context for follow-up questions.')
    page.append(panel(h('Saved memories'), ...(data.memory.length ? data.memory.map((x, i) => item(x, '', button(
      'Forget', () => save('forget', i)))) : [p('No personal preferences saved.')]), button(
      'Clear history and memories', () => submit('clear history'), 'warn')))
  }
  if (tab === 'skills') {
    intro('Skills & shortcuts',
      'Run reusable instructions, customize app shortcuts or inspect a suggested workflow before saving it.')
    const name = field('Skill name'),
      arg = field('Input for the next run'),
      steps = field('Steps, one command per line', 'area');
    steps.input.placeholder = 'open calculator\nmaximize'
    page.append(panel(h('Workflows'), name.el, steps.el, button('Save workflow', () => save('skill', {
        name: name.val,
        steps: steps.val.split('\n').map(s => s.trim()).filter(Boolean)
      }), 'primary'),
      p(
        'Use {{input}} as a search topic or inside document text. Use {{result}} to insert the previous result. Say “run skill NAME with TOPIC”.'
        ),
      arg.el, ...data.skills.map(x => {
        const tpl = x.template || x.data || []
        return item(x.name + (x.workflow?.invalid ? ' (invalid — edit to repair)' : ''), tpl.join(' → '), button(x.approved ? 'Run' : 'Approve',
          () => x.approved ? submit('run skill ' + x.name + (tpl.some(c => c.includes('{{input}}') || /\{\{p\d+\}\}/.test(c)) &&
            arg.val ? ' with ' + arg.val : '')) : save('skill', {
            name: x.name,
            steps: tpl
          })), button('Edit', () => {
          name.input.value = x.name;
          steps.input.value = tpl.join('\n')
        }), button('Remove', () => save('dropSkill', x.name), 'warn'))
      })))
    const scope = field('Application', 'select', 'general', Object.keys(data.groups).map(x => [x, data.labels[
        x] || x[0].toUpperCase() + x.slice(1)])),
      phrase = field('Spoken command'),
      key = field('Keys, e.g. ctrl+shift+p'),
      list = box('')
    const map = chord => save('bindings', {
      scope: scope.val,
      phrase: phrase.val.toLowerCase(),
      chord
    })

    function fill() {
      const overrides = s.bindings[scope.val] || {},
        all = {
          ...data.groups[scope.val],
          ...overrides
        }
      list.replaceChildren(...Object.entries(all).map(([n, k]) => item(n, Object.hasOwn(overrides, n) ? 'Custom' :
        '', element('kbd', k || 'Disabled'), button('Edit', () => {
          phrase.input.value = n;
          key.input.value = k;
          key.input.focus()
        }))))
    }
    scope.input.onchange = fill;
    fill()
    page.append(panel(h('Keyboard mappings'), scope.el, box('grid', phrase.el, key.el), row(button('Apply', () =>
      map(key.val.toLowerCase()), 'primary'), button('Disable', () => map('')), button('Restore default',
      () => map(null)), button('Check & suggest', () => phrase.val.trim() ? submit('fix shortcut for ' +
      scope.val + ' ' + phrase.val) : notice('Select a shortcut to check first.')), button(
      'Documentation', () => call('openSource', data.docs[scope.val]))), p(
      'Defaults depend on app version, language and active panel. Changes apply immediately. Use “new Gemini chat” for direct navigation.'
    ), list))
  }
}

function submit(t) {
  if (!t.trim()) return
  navigate('chat');
  $('input').value = '';
  $('input').style.height = ''
  // One id per submitted command: retransmits/double-submits of this exact
  // submission are deduped in the runtime; a fresh submit is a new command.
  const id = window.crypto?.randomUUID ? crypto.randomUUID() : 'req-' + Date.now() + '-' + Math.random()
  call('command', { text: t, id })
}

async function initialize() {
  if (role === 'spark') {
    const pointer = $('pointer'),
      flash = $('flash')
    let hideTimer
    window.arise.events((k, v) => {
      if (k !== 'spark') return
      const payload = typeof v === 'string' ? { theme: v, fromX: 22, fromY: 22, toX: 22, toY: 22, phase: 'click' } : v
      document.documentElement.style.setProperty('--a', payload.theme || '#30c6ff')
      clearTimeout(hideTimer)
      pointer.hidden = false
      pointer.classList.remove('fade', 'clicking', 'pointing')
      if (payload.phase === 'move') {
        pointer.style.transition = 'none'
        pointer.style.transform = `translate3d(${payload.fromX}px, ${payload.fromY}px, 0)`
        void pointer.offsetWidth
        pointer.style.transition = ''
        pointer.style.transform = `translate3d(${payload.toX}px, ${payload.toY}px, 0)`
      } else {
        pointer.style.transform = `translate3d(${payload.toX}px, ${payload.toY}px, 0)`
        void flash.offsetWidth
        pointer.classList.add(payload.phase === 'point' ? 'pointing' : 'clicking')
        hideTimer = setTimeout(() => pointer.classList.add('fade'), payload.phase === 'point' ? 1700 : 650)
      }
    })
    return
  }
  document.querySelectorAll('.mark').forEach(n => n.append($('logo').content.cloneNode(true)))
  document.querySelectorAll('[data-icon]').forEach(i => i.replaceWith(icon(i.dataset.icon)))
  fxState = window.AriseParticleState?.createStateHub() || null
  fxAudio = window.AriseAudioFx?.createAudioReactive() || null
  if (role === 'orb') {
    $('companion').hidden = false
    const b = $('bubble');
    b.replaceChildren()
    const cfg0 = (await call('get')).config
    theme(cfg0)
    if (window.AriseParticleEngine && fxState && fxAudio) {
      const canvas = element('canvas', '', 'entity-canvas')
      b.append(canvas)
      orbEngine = window.AriseParticleEngine.createParticleEngine(canvas, {
        stateHub: fxState,
        audio: fxAudio,
        config: { ...particleConfig(cfg0), scale: 1.0 }
      })
      orbEngine.start()
    } else {
      const mark = element('span', '', 'mark')
      mark.append($('logo').content.cloneNode(true))
      b.append(mark)
    }
    let drag, lastDragX = 0, lastDragY = 0
    b.onpointerdown = e => {
      if (e.button !== 0) return;
      orbEngine?.onPointerClick(e.clientX, e.clientY)
      drag = {
        x: e.screenX,
        y: e.screenY,
        top: e.clientY,
        moved: false
      };
      lastDragX = e.screenX
      lastDragY = e.screenY
      b.setPointerCapture(e.pointerId)
    }
    b.onpointermove = e => {
      orbEngine?.onPointerMove(e.clientX, e.clientY)
      if (!drag) return;
      if (Math.hypot(e.screenX - drag.x, e.screenY - drag.y) > 4) drag.moved = true;
      if (drag.moved) {
        orbEngine?.injectDrag(e.screenX - lastDragX, e.screenY - lastDragY)
        lastDragX = e.screenX
        lastDragY = e.screenY
        call('move', {
          x: e.screenX,
          y: e.screenY - drag.top
        })
      }
    }
    b.onpointerleave = () => orbEngine?.onPointerLeave()
    b.onpointerup = e => {
      if (drag && !drag.moved) call('show');
      drag = null
    }
    b.onpointercancel = () => drag = null
    b.oncontextmenu = e => {
      e.preventDefault();
      call('expand')
    }
    for (const [id, k] of Object.entries({
        pin: 'pin',
        full: 'show',
        abort: 'stop',
        dismiss: 'hide',
        collapse: 'expand',
        talkNow: 'listen'
      })) $(id).onclick = () => call(k)
    window.arise.events((k, v) => {
      if (k === 'float') {
        $('companion').classList.toggle('is-expanded', !!v.expanded)
        $('companion').querySelector('article').hidden = !v.expanded
        $('quick').textContent = v.lastAnswer || 'No response yet.'
        $('pin').textContent = s.autoHide ? 'Pin' : 'Auto-hide'
        document.body.dataset.state = v.speaking ? 'speak' : !['off', 'wake'].includes(v.mode) ? 'listen' :
          v.working ? 'busy' : 'idle'
        fxState?.applyEvent('speaking', { on: !!v.speaking })
        fxState?.applyEvent('mic', { mode: v.mode })
      }
      if (k === 'awake') fxState?.applyEvent('wake')
      if (k === 'mic') fxState?.applyEvent('mic', { mode: v })
      if (k === 'taskState') fxState?.applyEvent('taskState', v)
      if (k === 'fxVisible') orbEngine?.setVisible(!!v)
      if (k === 'stop' || k === 'silence') fxState?.applyEvent('stop')
      if (k === 'config') theme(v)
      if (k === 'partial') $('quick').textContent = v.text
      if (k === 'answer') $('quick').textContent = v.text
    })
    window.arise.onFx?.((k, v) => {
      if (k === 'audioFx') fxAudio?.ingestPacket(v)
      if (k === 'dragFx' && v) orbEngine?.injectDrag(v.dx || 0, v.dy || 0)
    })
    return
  }
  media = voiceMedia(call, b => {
    speaking = b;
    fxState?.applyEvent('speaking', { on: b })
    reflect()
  }, level => {
    const meter = $('inputLevel');
    if (meter) meter.value = level
  }, fxAudio, pkt => window.arise.sendFx?.('audioFx', pkt))
  if (navigator.mediaDevices?.addEventListener)
    navigator.mediaDevices.addEventListener('devicechange', () => call('deviceChange').catch(() => {}))
  let lastAudio=0,acknowledging=false,ackGuard=null
  const stream = sentenceStream(t => media.say(t, s))
  for (const key of Object.keys(tabs).filter(t => t !== 'settings')) {
    const b = button(tabs[key], () => navigate(key), 'nav', key);
    b.dataset.tab = key
    document.querySelector('nav').append(b)
  }
  document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => navigate(b.dataset.tab))
  $('compose').onclick = async () => {
    await call('newChat');
    await update();
    navigate('chat');
    $('input').focus()
  }
  $('min').onclick = () => call('hide');
  $('stop').onclick = () => call('stop')
  $('listen').onclick = () => call('listen')
  $('inputForm').onsubmit = e => {
    e.preventDefault();
    submit($('input').value)
  }
  $('input').oninput = e => {
    e.target.style.height = 'auto';
    e.target.style.height = e.target.scrollHeight + 'px'
  }
  $('input').onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit(e.target.value)
    }
  }
  document.onkeydown = e => {
    if (e.key === 'Escape') {
      media.clear();
      call('stop')
    }
  }
  window.arise.events((key, v) => {
    switch (key) {
      case 'update':
        update();
        break
      case 'config':
        theme(v);
        reflect();
        break
      case 'transcript': {
        const detail = v.language + (Number.isFinite(v.confidence) ? ' · ' + Math.round(v.confidence *
          100) + '% confidence' : '') + ' — ' + v.text
        if (v.test) {
          if ($('inputFeedback')) $('inputFeedback').textContent = detail
          else notice(detail)
        } else {
          const input = $('input')
          input.value = input.value ? input.value + ' ' + v.text : v.text
          input.focus()
          notice('Review the transcript before sending. ' + detail)
        }
        break
      }
      case 'awake':
        fxState?.applyEvent('wake')
        break
      case 'taskState':
        fxState?.applyEvent('taskState', v)
        break
      case 'mic':
        if ($('inputFeedback') && ['command', 'whisper', 'transcribing'].includes(v))
          $('inputFeedback').textContent = v === 'transcribing' ? 'Transcribing…' :
          'Listening now. Say a short phrase.'
        mic = v;
        fxState?.applyEvent('mic', { mode: v })
        reflect();
        break
      case 'wakeState':
        wakeState = v;
        updateWakeSurfaces();
        reflect();
        break
      case 'wakeTest':
        if ($('inputFeedback')) $('inputFeedback').textContent = v.detected ?
          'Wake word detected.' + (v.trailing ? ' Trailing command preserved: “' + v.trailing + '” — nothing was run.' : '') :
          'Heard: ' + (v.text || '') + (Number.isFinite(v.confidence) ? ' (' + Math.round(v.confidence * 100) + '%)' : '');
        break
      case 'elapsed':
        $('latency').textContent = v.ms < 1000 ? v.ms + ' ms' : (v.ms / 1000).toFixed(1) + ' s';
        break
      case 'begin':
        pending.add(v.id);
        // Phase 3: no generic spoken acknowledgement by default. The particle
        // entity signals activation visually; speech happens only when the
        // user explicitly enabled taskStartAck (see app/ack.js).
        if(v.liveTask&&mic==='live'&&pending.size===1){
          const before=lastAudio
          // Guarded delay: completion, cancellation, a spoken answer, or a
          // newer task invalidates the pending ack so it can never fire late.
          (ackGuard ||= window.AriseAck.createDelayedAckGuard()).schedule(1300, ()=>{
            if(pending.has(v.id)&&mic==='live'&&lastAudio===before&&window.AriseAck?.shouldAckOnStart(s,{speaking})){
              acknowledging=true
              media.say(window.AriseAck.ackPhrase(s),{...s,modelMode:'standard'})
            }
          })
        }
        partial = ''
        if (v.ack && mic !== 'live' && window.AriseAck?.shouldAckOnStart(s, {speaking})) media.say(window.AriseAck.ackPhrase(s), {...s,modelMode:'standard'})
        reflect();
        break
      case 'end':
        ackGuard?.invalidate(); // task finished: a delayed ack must not fire now
        stream.drop(v.id);
        pending.delete(v.id);
        partial = '';
        reflect();
        break
      case 'partial':
        partial = v.text;
        if (v.speak && mic !== 'live' && pending.size === 1) stream.update(v.id, v.text);
        if (tab === 'chat') chat();
        break
      case 'answer':
        ackGuard?.invalidate(); // result arrived: acknowledging now would be late noise
        partial = '';
        if (!v.live && mic !== 'live' && window.AriseAck?.shouldAnnounceCompletion(s, { completionOnly: v.completionOnly }) !== false) stream.update(v.id, v.text, true);
        break
      case 'announcement':
        if (mic !== 'live' && s.announceProgress && s.talk && s.quiet < Date.now() && !speaking) media.say(v.text, s)
        break
      case 'localAnswer':
        media.say(v, s)
        break
      case 'liveAnswer':
        partial = '';
        break
      case 'error':
        if ($('inputFeedback')) $('inputFeedback').textContent = v
        notice(v);
        break
      case 'tab':
        navigate(v);
        break
      case 'stopSpeech':
        // Hard stop: clear current audio and suppress late audio until the
        // next spoken turn (capture re-enables it in the media layer).
        ackGuard?.invalidate();
        acknowledging=false;lastAudio++;media.setSpeechSuppressed?.(true);
        fxState?.applyEvent('stop')
        break
      case 'clarify':
        notice(typeof v === 'string' ? v : v?.text || 'Should I cancel the running task or just stay quiet?')
        break
      case 'stop':
      case 'silence':
      case 'audioInterrupt':
        ackGuard?.invalidate(); // cancelled/interrupted: no delayed ack may fire
        acknowledging=false;lastAudio++;media.clear();
        fxState?.applyEvent(key === 'audioInterrupt' ? 'interrupted' : 'stop')
        break
      case 'capture':
        media.capture(v);
        break
      case 'pcm':
        lastAudio++
        if(acknowledging){acknowledging=false;if(speaking)media.clear()}
        media.output(v, s);
        break
      case 'audioStop':
        ackGuard?.invalidate();
        media.stop();
        break
    }
  })
  await update();
  $('app').hidden = false;
  navigate('chat')
  setInterval(reflect, 10000)
  await call('smoke', !!$('input') && !!data.config)
}
initialize().catch(e => {
  document.body.replaceChildren(element('p', 'Could not start ARISE. ' + e.message))
})
