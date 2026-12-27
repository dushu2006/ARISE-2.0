'use strict'
const electron = require('electron')
const {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  shell,
  safeStorage,
  session,
  dialog,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  Notification,
  powerMonitor
} = electron
const path = require('node:path'),
  fs = require('node:fs')
const {
  pathToFileURL
} = require('node:url')
const {
  Store
} = require('./store'), {
  desktop
} = require('./windows'), {
  Runtime
} = require('./runtime')
const {
  Voice
} = require('./voice'), {
  profile,
  complete,
  endpoints,
  breakers
} = require('./ai')
const {
  browser
} = require('./research'), {
  groups,
  labels,
  validChord
} = require('./catalog')
const {
  escapeXml
} = require('./files')
const smoke = process.argv.includes('--smoke')
const base = smoke ? fs.mkdtempSync(path.join(app.getPath('temp'), 'ARISE2-Smoke-')) : path.join(app.getPath(
  'appData'), 'ARISE2')
fs.mkdirSync(base, {
  recursive: true
});
app.setPath('userData', base)
app.setAppUserModelId('dev.dushu.arise2')
const defaultRoot = path.join(app.getPath('documents'), 'ARISE')
let root = defaultRoot
const html = path.join(__dirname, 'index.html')
let home, orb, spark, tray, store, win, rt, voice, quitting = false,
  expanded = false,
  hidden = false,
  uiReady = false,
  lastAnswer = '',
  lastPointer = null,
  tick, frontTick, hideTimer, dragPos, speaking = false
const active = new Set()
const prefs = () => store.settings()
const send = (window, event, data) => {
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('view',
    event, data)
}
const sendBoth = (name, data) => {
  send(home, name, data);
  send(orb, name, data)
}

function showHome(tab = 'chat') {
  hidden = false;
  orb.hide()
  if (home.isMinimized()) home.restore()
  home.show();
  home.focus();
  send(home, 'tab', tab)
}

function floating(show = false) {
  if (!orb || orb.isDestroyed() || home.isVisible() && !home.isMinimized()) return
  const s = prefs()
  const busy = active.size || speaking || !['off', 'wake'].includes(voice.mode)
  if (hidden && !show || !busy && !show && s.autoHide && !expanded) return orb.hide()
  const side = Math.round(Math.max(96, s.size) * 1.38),
    width = expanded ? 440 : side,
    height = expanded ? Math.min(460, screen.getPrimaryDisplay().workArea.height) : side
  const a = screen.getDisplayNearestPoint(dragPos || screen.getCursorScreenPoint()).workArea
  const x = Math.round(Math.min(a.x + a.width - width, Math.max(a.x, (dragPos?.x ?? a.x + a.width / 2) - width /
    2)))
  const y = Math.round(Math.min(a.y + a.height - height, Math.max(a.y, dragPos?.y ?? a.y + 18)))
  orb.setBounds({
    x,
    y,
    width,
    height
  });
  orb.showInactive()
  send(orb, 'float', {
    expanded,
    lastAnswer,
    working: !!active.size,
    speaking,
    mode: voice.mode
  })
}

function hideHome() {
  home.hide();
  expanded = false;
  hidden = false;
  floating(true)
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => floating(), 3000)
}

function bind() {
  globalShortcut.unregisterAll()
  const register = (key, f) => {
    try {
      return globalShortcut.register(key, f)
    } catch {
      return false
    }
  }
  if (!register(prefs().shortcut, () => {
      if (['off', 'wake'].includes(voice.mode)) {
        send(home, 'audioInterrupt');
        voice.listen()
      } else voice.idle()
    })) send(home, 'error', 'Voice shortcut unavailable. Choose another combination.')
  register('Control+Alt+Escape', () => {
    rt.abort();
    voice.idle();
    sendBoth('stop');
    expanded = false;
    floating()
  })
  register('Control+Alt+A', () => home.isVisible() && !home.isMinimized() ? hideHome() : showHome())
}

function emit(event, data) {
  if (smoke) return
  if (event === 'transcript') {
    if (!data.test) showHome('chat')
    send(home, event, data)
    return
  }
  if (event === 'spark') {
    const {
      x,
      y,
      bounds,
      action = 'click',
      phase = 'click'
    } = data
    const b = bounds || screen.getDisplayNearestPoint({
      x,
      y
    }).bounds
    const toX = Math.round(x - b.x)
    const toY = Math.round(y - b.y)
    const origin = lastPointer && lastPointer.bx === b.x && lastPointer.by === b.y
      ? lastPointer
      : {
          x: dragPos ? Math.round(dragPos.x - b.x) : Math.round(b.width / 2),
          y: dragPos ? Math.round(dragPos.y - b.y) : 48
        }
    lastPointer = {
      x: toX,
      y: toY,
      bx: b.x,
      by: b.y
    }
    spark.setBounds({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height
    });
    spark.setAlwaysOnTop(true, 'screen-saver')
    spark.showInactive()
    send(spark, 'spark', {
      fromX: origin.x,
      fromY: origin.y,
      toX,
      toY,
      action,
      phase,
      theme: prefs().theme
    });
    clearTimeout(spark.timer);
    const ttl = phase === 'move' ? 1400 : phase === 'point' ? 2200 : 1050
    spark.timer = setTimeout(() => spark.hide(), ttl);
    return
  }
  if (event === 'begin') {
    active.add(data.id);
    hidden = false;
    expanded = false;
    floating(true)
  }
  if (event === 'end') {
    active.delete(data.id);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => floating(), 1100)
  }
  if (event === 'awake') {
    hidden = false;
    floating(true)
  }
  if (event === 'answer' || event === 'liveAnswer') {
    lastAnswer = event === 'answer' ? data.text : data
    if (!home.isVisible() && prefs().notify && prefs().quiet < Date.now() && Notification.isSupported() && !data
      .live) {
      const note = new Notification({
        title: 'ARISE',
        body: lastAnswer.slice(0, 150),
        silent: true
      })
      note.on('click', () => showHome());
      note.show()
    }
  }
  if (event === 'control') {
    if (data === 'clear history') {
      lastAnswer = '';
      expanded = false;
      floating()
    }
    if (data === 'skills') showHome('skills')
    else if (data === 'open arise settings') showHome('settings')
    else if (data.startsWith('show ')) {
      expanded = true;
      hidden = false;
      if (home.isVisible()) send(home, 'tab', 'chat');
      else floating(true)
    } else if (data === 'hide answer') {
      expanded = false;
      floating()
    } else if (['speech-unmute', 'unmute voice', 'resume speaking'].includes(data)) {
      // Runtime already cleared speechMuted/quiet in settings; just refresh UI.
      sendBoth('config', store.public())
    } else if (data === 'speech-mute') {
      sendBoth('stopSpeech');
      sendBoth('config', store.public())
    } else if (data === 'stop-speaking') {
      sendBoth('stopSpeech')
    } else if (data === 'end voice') {
      setImmediate(() => {
        voice.idle()
        sendBoth('stop')
      })
    } else if (['stop speaking', 'be quiet', 'mute voice'].includes(data)) {
      // Legacy values (no longer routed): stop speech without flipping the
      // user's 'talk' preference off permanently.
      sendBoth('stopSpeech');
      sendBoth('config', store.public())
    }
  }
  if (event === 'error' && !home.isVisible() && prefs().notify && prefs().quiet < Date.now() && Notification
    .isSupported()) {
    new Notification({
      title: 'ARISE · Check settings',
      body: String(data).slice(0, 150),
      silent: true
    }).show()
  }
  if (event === 'wakeState') {
    if (data?.state === 'instruction' && data.detectedAt && rt?.perf)
      rt.perf.mark('wake.detected-to-listening', Date.now() - data.detectedAt)
    floating()
  }
  if (event === 'mic') {
    if (!['off', 'wake'].includes(data)) hidden = false;
    floating()
  }
  if (event === 'taskState') {
    if (data?.status === 'approval') hidden = false
    floating()
  }
  if (event === 'silence') sendBoth('config', store.public())
  if (['audioStop', 'pcm', 'capture', 'audioInterrupt'].includes(event)) send(home, event, data)
  else sendBoth(event, data)
}

// Non-closed provider circuit breakers for the dashboard/diagnostics.
// Contains provider/model/capability/state only — never credentials.
function breakerSnapshot() {
  try {
    return breakers.snapshot((prefs().profiles || []))
  } catch {
    return []
  }
}

function snapshot() {
  return {
    docs: Object.fromEntries(Object.keys(groups).map(id => [id, require('./updates').docsFor(id)])),
    displays: screen.getAllDisplays().map((d, i) => [String(d.id), d.label || 'Display ' + (i + 1)]),
    config: store.public(),
    recognition: require('./whisper').engine(prefs()), jobs: store.tasks(),
    messages: store.history(),
    skills: store.skills(),
    timers: store.timers(),
    memory: store.get('memory', []),
    apps: win.apps().map(x => x.name),
    groups,
    labels,
    endpoints,
    perf: rt?.perf ? rt.perf.snapshot() : [],
    traces: rt?.perf ? rt.perf.traces() : [],
    breakers: breakerSnapshot(),
    mode: voice.mode,
    root
  }
}
let approvals = Promise.resolve()

function ask(detail, signal, session) {
  const operation = approvals.then(async () => {
    signal.throwIfAborted()
    if (session?.approved) return true
    const isVision = session && !session.allowAlways
    const buttons = isVision
      ? ['Cancel', 'Allow once', 'Allow this session']
      : session
        ? ['Cancel', 'Allow once', 'Allow this session', 'Always allow']
        : ['Cancel', 'Allow once']
    const {
      response
    } = await dialog.showMessageBox({
      type: 'question',
      title: 'ARISE · Review action',
      message: isVision ? 'Allow this Live provider to request screen analysis?' : 'Allow this action?',
      detail: detail.slice(0, 6000),
      buttons,
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal
    })
    signal.throwIfAborted()
    if (response === 2 && session) {
      session.approved = true
      return true
    }
    if (response === 3 && session?.allowAlways) {
      session.approved = true
      session.allowAlways()
      return true
    }
    return response === 1
  })
  approvals = operation.catch(() => false);
  return operation
}
async function pdf(text) {
  const p = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  try {
    await p.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
      '<meta charset=utf-8><style>body{font:14px/1.6 Segoe UI;white-space:pre-wrap;overflow-wrap:anywhere}</style>' +
      escapeXml(text)))
    return await p.webContents.printToPDF({
      pageSize: 'A4'
    })
  } finally {
    p.destroy()
  }
}

function change(next, voiceChanged = false) {
  store.set('settings', next);
  sendBoth('config', store.public())
  if (voiceChanged) {
    if(!smoke)require('./whisper').warm(next)
    sendBoth('silence');
    voice.idle()
  }
  emit('update');
  floating()
}

function settings(values) {
  const s = prefs(),
    next = {
      ...s
    }
  for (const k of ['wake', 'talk', 'speechMuted', 'reduceMotion', 'notify', 'autoHide', 'localOnly', 'allowFallback', 'vision',
      'startup', 'learn', 'autoLearn', 'history', 'liveVision', 'reviewSpeech', 'quickLaunch', 'autoActions',
      'particlesEnabled', 'particlePointer', 'particlePowerSave', 'taskStartAck', 'announceCompletion',
      'announceProgress'
    ])
    if (typeof values[k] === 'boolean') next[k] = values[k]
  if (typeof values.wake === 'boolean') next.wakeExplicit = true
  if (Number.isFinite(values.micSensitivity)) next.micSensitivity = Math.min(2, Math.max(.5, values.micSensitivity))
  if (['visual', 'local'].includes(values.voiceFallback)) next.voiceFallback = values.voiceFallback
  else if ('voiceFallback' in values) next.voiceFallback = 'visual'
  if (['concise', 'balanced', 'detailed'].includes(values.verbosity)) next.verbosity = values.verbosity
  else if ('verbosity' in values) next.verbosity = 'balanced'
  const personalityModes = ['Professional', 'Neutral', 'Friendly', 'Concise', 'Detailed', 'Formal']
  if (personalityModes.includes(values.personality)) next.mode = values.personality
  else if ('mode' in values && !personalityModes.includes(next.mode)) next.mode = 'Professional'
  for (const k of ['name', 'mode', 'voice', 'locale', 'display', 'modelMode', 'liveModel', 'liveVoice', 'whisper', 'microphone',
      'shortcut', 'realtimeProfile','realtimeModel','realtimeVoice','speechEngine', 'particleQuality', 'particleColorMode'
    ])
    if (typeof values[k] === 'string') next[k] = values[k].trim().slice(0, 250)
  for (const k of ['theme', 'particlePrimary', 'particleSecondary'])
    if (/^#[a-f\d]{6}$/i.test(values[k])) next[k] = values[k]
  if (!['auto', 'low', 'medium', 'high', 'ultra'].includes(next.particleQuality)) next.particleQuality = 'auto'
  if (!['arise', 'theme'].includes(next.particleColorMode)) next.particleColorMode = 'arise'
  for (const [k, min, max] of [
      ['volume', 0, 1],
      ['size', 64, 280],
      ['rate', 0.6, 1.7],
      ['particleGlow', 0.2, 2.0],
      ['particleSpeed', 0.3, 2.0],
      ['particleAudioSensitivity', 0.2, 2.5],
      ['particleIdleMotion', 0.0, 2.0]
    ])
    if (Number.isFinite(values[k])) next[k] = Math.min(max, Math.max(min, values[k]))
  if (!next.vision) next.liveVision = false
  if (next.localOnly && next.modelMode === 'live') throw Error('Gemini Live requires online access.')
  if (next.modelMode === 'live' && !store.get('liveKey', '')) throw Error('Save your Gemini Live API key first.')
  if(['realtime','speech'].includes(next.modelMode)){
    const p=next.profiles.find(x=>x.id===next.realtimeProfile)
    if(!p||!next.realtimeModel||!next.realtimeVoice) throw Error('Save a voice connection, model and voice under AI & models.')
    if(next.localOnly&&!require('./ai').local(p.url))throw Error('Offline mode blocks this Realtime provider.')
  }
  if (next.startup !== s.startup) app.setLoginItemSettings({
    openAtLogin: next.startup,
    args: ['--background']
  })
  if (next.history !== s.history) {
    lastAnswer = '';
    expanded = false;
    rt.last = null;
    rt.abort()
  }
  if (next.quickLaunch !== s.quickLaunch || next.autoActions !== s.autoActions || next.localOnly !== s.localOnly || next.vision !== s.vision || next.liveVision !== s.liveVision ||
    next.display !== s.display || next.allowFallback !== s.allowFallback) {
    if (!next.autoActions && rt?.actionSession) rt.actionSession.approved = false
    rt.abort()
  }
  change(next, true);
  bind()
}
async function ipc(event, key, value) {
  const source = event.sender
  const isOrb = source === orb.webContents
  if ((!isOrb && source !== home.webContents) || event.senderFrame !== source.mainFrame || source.getURL()
    .split('#')[0] !== pathToFileURL(html).href) throw Error('Untrusted window.')
  if (isOrb && !['get', 'show', 'expand', 'move', 'pin', 'listen', 'hide', 'stop'].includes(key)) throw Error(
    'Unavailable outside the workspace.')
  const s = prefs()
  switch (key) {
    case 'get':
      return isOrb ? {
        config: store.public(),
        mode: voice.mode,
        wake: voice.wakeSnapshot ? voice.wakeSnapshot() : null
      } : snapshot()
    case 'newChat':
      if (rt.jobs.size) throw Error('Finish or stop current tasks first.');
      lastAnswer = '';
      rt.last = null;
      if (rt.actionSession) rt.actionSession.approved = false;
      store.set('last', null);
      store.set('startChat', Date.now());
      emit('update');
      return
    case 'command':
      if (typeof value === 'string') return rt.run(value);
      if (value && typeof value.text === 'string' && value.text.trim())
        return rt.run(value.text, 'direct', null, null, {
          requestId: String(value.id || ''),
          sessionId: 'ui'
        });
      break
    case 'stop':
      rt.abort(value || undefined);
      if (!value) {
        voice.idle();
        sendBoth('stopSpeech');
        emit('stop')
      }
      return
    case 'pause':
      return rt.pause(value.id, !!value.paused)
    case 'listen':
      if (!['off', 'wake'].includes(voice.mode)) voice.idle();
      else {
        send(home, 'audioInterrupt');
        voice.listen()
      }
      return
    case 'speaking':
      speaking = !!value;
      voice.talk(speaking);
      floating();
      return
    case 'stopInput':
      if (voice.testing) voice.idle()
      return
    case 'testInput':
      send(home, 'audioInterrupt')
      voice.listen('test')
      return
    case 'testWake':
      voice.testWake()
      return
    case 'stopWakeTest':
      voice.stopWakeTest()
      return
    case 'deviceChange':
      if (voice.mode === 'off') voice.resumeWake('microphone changed')
      return
    case 'inputReady':
      return voice.readyInput(value.id, value.mode)
    case 'audio':
      return voice.audio(value)
    case 'audioError':
      if ((value?.id ?? value) === voice.epoch) {
        if (value?.reason === 'silent' && voice.onSilence(value?.id ?? value)) return
        const reasons = {
          silent: 'No clear speech in 15 seconds. Check the selected microphone and input volume.',
          limit: 'Recording limit reached. Try a shorter request.',
          NotAllowedError: 'Microphone permission denied. Check Windows microphone privacy settings.',
          OverconstrainedError: 'Selected microphone disconnected. Select the default microphone in Settings.',
          NotFoundError: 'No microphone found. Connect one and try again.'
        }
        voice.fail(reasons[value?.reason] || 'Microphone unavailable. Check Windows microphone settings.')
      }
      return
    case 'silence':
      change({
        ...s,
        quiet: 0
      });
      return
    case 'save':
      return settings(value)
    case 'synthesize':return require('./models').speech(s,value)
    case 'discover': {
      const saved=s.profiles.find(x=>x.id===value.id)
      const input=value.geminiLive?{provider:'Gemini',keys:value.keys?.trim()||store.get('liveKey','')}:
        value.saved&&saved?{provider:saved.provider,url:saved.url}:value
      return require('./models').discover(input,saved,s.localOnly)
    }
    case 'liveKey':
      store.set('liveKey', String(value).trim());
      if (!value && s.modelMode === 'live') change({
        ...s,
        modelMode: 'standard'
      });
      voice.idle();
      emit('update');
      return
    case 'profile': {
      const item = profile(value, s.profiles.find(x => x.id === value.id))
      rt.abort()
      change({
        ...s,
        ...(item.id===s.realtimeProfile&&item.url!==s.profiles.find(x=>x.id===item.id)?.url?{realtimeProfile:'',realtimeModel:'',modelMode:['realtime','speech'].includes(s.modelMode)?'standard':s.modelMode}:{}),
        profiles: [item, ...s.profiles.filter(x => x.id !== item.id)]
      }, true);
      return
    }
    case 'removeProfile':
    case 'chooseProfile': {
      const others = s.profiles.filter(x => x.id !== value)
      const picked = s.profiles.find(x => x.id === value)
      if (!picked) throw Error('Choose a saved profile.')
      rt.abort();
      change({
        ...s,
        ...(key==='removeProfile'&&value===s.realtimeProfile?{realtimeProfile:'',realtimeModel:'',modelMode:['realtime','speech'].includes(s.modelMode)?'standard':s.modelMode}:{}),
        profiles: key === 'removeProfile' ? others : [picked, ...others]
      }, true);
      return
    }
    case 'testProfile': {
      const p = s.profiles.find(x => x.id === value);
      if (!p) throw Error('Save a profile first.')
      return (await complete(s, [{
        role: 'user',
        content: 'Reply with OK.'
      }], new AbortController().signal, {
        force: p
      })).slice(0, 120)
    }
    case 'scan':
      await win.scan();
      emit('update');
      return
    case 'register': {
      const file = await dialog.showOpenDialog(home, {
        title: 'Register a trusted application',
        properties: ['openFile'],
        filters: [{
          name: 'Windows application',
          extensions: ['exe']
        }]
      })
      if (file.canceled) return
      const p = file.filePaths[0],
        name = String(value || path.basename(p, '.exe')).trim()
      if (!name || !p.toLowerCase().endsWith('.exe')) throw Error('Select a Windows executable.')
      change({
        ...s,
        manual: [...s.manual.filter(x => x.name !== name), {
          path: p,
          name
        }]
      });
      return
    }
    case 'removeApp':
      change({
        ...s,
        manual: s.manual.filter(x => x.path !== value)
      });
      return
    case 'bindings': {
      const {
        scope,
        phrase,
        chord
      } = value
      if (!Object.hasOwn(groups, scope) || !phrase?.trim() || phrase.length > 120 || (chord && !validChord(
          chord))) throw Error('Choose an app and use keys like ctrl+shift+p.')
      const map = {
        ...s.bindings[scope]
      }
      if (chord === null) delete map[phrase];
      else map[phrase] = chord
      change({
        ...s,
        bindings: {
          ...s.bindings,
          [scope]: map
        }
      });
      return
    }
    case 'skill':
      // Editing an existing workflow goes through updateSkill (version bump,
      // failure strikes cleared); a brand-new name is learned as-is.
      if (store.skill(value.name)) store.updateSkill(value.name, value.steps);
      else store.learn(value.name, value.steps, true);
      emit('update');
      return
    case 'dropSkill':
      store.eraseSkill(value);
      emit('update');
      return
    case 'cancelTimer':
      store.removeTimer(value);
      emit('update');
      return
    case 'forget':
      store.set('memory', store.get('memory', []).filter((x, i) => i !== value));
      emit('update');
      return
    case 'folder': {
      if (rt.jobs.size) throw Error('Wait for active work to finish before switching folders.')
      const folder = value === 'default' ? null : await dialog.showOpenDialog(home, {
        title: 'Choose the ARISE workspace folder',
        properties: ['openDirectory', 'createDirectory']
      })
      if (folder?.canceled) return
      if (rt.jobs.size || store.timers().some(x => x.data.command)) throw Error(
        'Finish tasks and cancel scheduled commands before switching folders.')
      const selected = folder ? folder.filePaths[0] : defaultRoot
      if (!path.isAbsolute(selected) || path.parse(selected).root === selected) throw Error(
        'Select a project folder rather than a whole drive.')
      store.set('workspace', selected)
      rt.root = root = selected;
      emit('update');
      return
    }
    case 'workspace':
      await fs.promises.mkdir(root, {
        recursive: true
      });
      return shell.openPath(root)
    case 'show':
      return showHome()
    case 'hide':
      if (isOrb) {
        hidden = true;
        orb.hide()
      } else hideHome();
      return
    case 'expand':
      hidden = false;
      expanded = !expanded;
      floating(true);
      return
    case 'pin':
      change({
        ...s,
        autoHide: !s.autoHide
      });
      return
    case 'move':
      if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) {
        dragPos = {
          x: Math.round(value.x),
          y: Math.round(value.y)
        };
        floating(true)
      }
      return
    case 'openSource':
      if (
        /^https:\/\/(?:support\.microsoft\.com|code\.visualstudio\.com|helpx\.adobe\.com|www\.blackmagicdesign\.com|support\.google\.com|help\.openai\.com)\//
        .test(value) && !s.localOnly) return shell.openExternal(value);
      throw Error('Offline mode or unsupported documentation link.')
    case 'quit':
      app.quit();
      return
    case 'smoke':
      if (smoke) {
        if (!value) {
          app.exit(1);
          return
        }
        setImmediate(() => smokeTest().then(() => app.exit(0)).catch(err => {
          console.error(err);
          app.exit(1)
        }))
      }
      return
  }
  throw Error('Unknown request.')
}

function make(role, options) {
  const w = new BrowserWindow({
    ...options,
    show: false,
    backgroundColor: role === 'workspace' ? '#080b10' : '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: !['workspace', 'spark', 'orb'].includes(role),
      devTools: !app.isPackaged
    }
  })
  w.webContents.setWindowOpenHandler(() => ({
    action: 'deny'
  }))
  w.webContents.on('will-navigate', e => e.preventDefault())
  w.setContentProtection(true)
  w.loadFile(html, {
    hash: role
  })
  return w
}
async function smokeTest() {
  const assert = require('node:assert/strict')
  store.set('smoke-test', 'test')
  assert.equal(store.get('smoke-test'), 'test')
  win.inspect()
  const scanned = await win.scan()
  assert(scanned.some(a => a.name === 'Explorer'))
  const selected = await win.resolveKnown('notepad', [], new AbortController().signal)
  assert.equal(path.basename(selected.path).toLowerCase(), 'notepad.exe')
  console.log('ARISE_CHECK known application resolved without launching')
  const chrome = await win.resolveKnown('chrome', [], new AbortController().signal)
  if (chrome) {
    assert.equal(path.basename(chrome.path).toLowerCase(), 'chrome.exe')
    const probe = new Runtime({
      store, emit, win: {
        target: () => null, resolveKnown: win.resolveKnown,
        launch: async (name, manual, signal, url, selected) => {
          assert.equal(selected.path, chrome.path)
          return 'Matched Chrome'
        }
      },
      ask: async () => { throw Error('Unexpected review for a recognized Chrome install') }
    })
    assert.equal(await probe.run('open chrome', 'live'), 'Matched Chrome')
    console.log('ARISE_CHECK Live Chrome request reached launch with no approval dialog')
  }
  console.log('ARISE_CHECK encrypted database, native Windows foreground lookup and catalog')
  home.show()
  for (const tab of ['settings', 'models', 'apps', 'tasks', 'skills', 'memory', 'chat']) {
    const result = await home.webContents.executeJavaScript('navigate(' + JSON.stringify(tab) +
      ');document.querySelector("#heading").textContent')
    assert(result)
    if (tab === 'settings') {
      const permission = await home.webContents.executeJavaScript(
        'Array.from(document.querySelectorAll("#page label")).find(label => label.textContent.includes("Allow Gemini Live screen requests"))?.querySelector("input")?.checked'
      )
      assert.equal(permission, false)
      console.log('ARISE_CHECK Live screen permission is visible and off on a clean install')
    }
    console.log('ARISE_CHECK rendered ' + result)
  }
  await new Promise(resolve => setTimeout(resolve, 350))
  if (process.env.GITHUB_ACTIONS === 'true') {
    const image = await home.webContents.capturePage()
    assert(!image.isEmpty())
    console.log('ARISE_VIEW ' + image.resize({
      width: 660
    }).toJPEG(72).toString('base64'))
  }
  const blocked = await rt.run('what can you see on the screen')
  assert.match(blocked, /Screen analysis is off/)
  const sample = await rt.run('system status')
  assert.match(sample, /logical processors/)
  assert(store.history().some(x => x.body === sample))
  console.log('ARISE_CHECK local routing and readback')
  // Opt-in harmless-window replay check (ARISE_WINDOWS_REPLAY_CHECK=1):
  // two temporary Notepad files prove the critical Windows bug is fixed —
  // one authorised Alt+F4 closes the first temp window, a model repeat
  // under the same user intent must not touch the sentinel second window,
  // and a genuine new intent still works. Temp files only; both windows
  // are closed by the check itself.
  if (process.env.ARISE_WINDOWS_REPLAY_CHECK === '1') {
    const os = require('node:os')
    const { spawn } = require('node:child_process')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arise-replay-'))
    const waitMs = ms => new Promise(r => setTimeout(r, ms))
    const exists = h => { try { return !!h && win.inspect(h).handle === h && win.inspect(h).pid !== 0 } catch { return false } }
    const openTemp = async name => {
      const file = path.join(dir, name)
      fs.writeFileSync(file, 'harmless replay check\r\n')
      const child = spawn('notepad.exe', [file], { stdio: 'ignore' })
      child.unref()
      for (let i = 0; i < 60; i++) {
        await waitMs(150)
        const t = win.target()
        if (t && String(t.title || '').includes(name)) return t
      }
      throw Error('temporary Notepad window did not appear: ' + name)
    }
    const probeRt = new Runtime({ store, emit, win, ask: async () => true, external: async () => {} })
    const live = { signal: new AbortController().signal, approved: false }
    let firstWin = null, sentinel = null
    try {
      firstWin = await openTemp('arise-first.txt')
      const first = await probeRt.run('press alt+f4', 'live', null, live, {
        intentId: 'replay-check:intent-1', intentProvenance: 'user-transcript',
        sessionId: 'replay-check', toolCallId: 'replay-1', turnId: 'replay-check:0'
      })
      assert.match(first, /Shortcut sent to/)
      await waitMs(500)
      assert.equal(exists(firstWin.handle), false, 'authorised Alt+F4 should close the first temp window')
      sentinel = await openTemp('arise-sentinel.txt')
      assert.notEqual(sentinel.handle, firstWin.handle)
      const repeat = await probeRt.run('press alt+f4', 'live', null, live, {
        intentId: 'replay-check:intent-1', intentProvenance: 'user-transcript',
        sessionId: 'replay-check', toolCallId: 'replay-2', turnId: 'replay-check:1'
      })
      assert.equal(repeat, first)
      await waitMs(300)
      assert.equal(exists(sentinel.handle), true, 'model repeat must not touch the sentinel window')
      const second = await probeRt.run('press alt+f4', 'live', null, live, {
        intentId: 'replay-check:intent-2', intentProvenance: 'user-transcript',
        sessionId: 'replay-check', toolCallId: 'replay-3', turnId: 'replay-check:2'
      })
      assert.match(second, /Shortcut sent to/)
      await waitMs(500)
      assert.equal(exists(sentinel.handle), false, 'a genuine new intent should still work')
      console.log('ARISE_CHECK replay guard harmless windows: one Alt+F4, sentinel untouched')
    } finally {
      for (const w of [firstWin, sentinel]) {
        // Cleanup only by the exact handles this check opened — never by
        // app name alone, which could match a user's own Notepad window.
        if (w && exists(w.handle)) try { await win.closeApp('notepad', new AbortController().signal, w.handle) } catch {}
      }
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
    }
  }
  // Opt-in harmless-window click check (ARISE_WINDOWS_CLICK_CHECK=1):
  // opens Settings, clicks its sidebar "Home" control through the local
  // UIA fast path, and closes only the Settings window this check opened.
  // No screenshot/OCR/cloud fallback is configured in the smoke store, so
  // a pass proves the accessibility path itself resolved and invoked.
  if (process.env.ARISE_WINDOWS_CLICK_CHECK === '1') {
    const waitMs = ms => new Promise(r => setTimeout(r, ms))
    const probeRt = new Runtime({ store, emit, win, ask: async () => true, external: async () => {} })
    let settingsTarget = null
    try {
      await probeRt.run('open settings', 'direct', null, null, {
        intentId: 'click-check:open-settings', intentProvenance: 'user-transcript', sessionId: 'click-check'
      })
      for (let i = 0; i < 60; i++) {
        const t = win.target()
        if (t && (/^SystemSettings\.exe$/i.test(t.exe || '') ||
          (/^ApplicationFrameHost\.exe$/i.test(t.exe || '') && t.title === 'Settings'))) { settingsTarget = t; break }
        await waitMs(150)
      }
      if (!settingsTarget) throw Error('temporary Settings window did not appear for the click check')
      const startedAt = performance.now()
      const clicked = await probeRt.run('click Home', 'direct', null, null, {
        intentId: 'click-check:home', intentProvenance: 'user-transcript', sessionId: 'click-check'
      })
      const elapsed = Math.round(performance.now() - startedAt)
      assert.match(clicked, /Click sent\./)
      console.log('ARISE_CHECK local UIA click harmless window: Settings Home invoked in ' + elapsed + 'ms')
    } finally {
      if (settingsTarget) try { await win.closeApp('settings', new AbortController().signal, settingsTarget.handle) } catch {}
    }
  }
  if (process.env.GITHUB_ACTIONS === 'true' && !app.isPackaged) await require('../checks/editor')(win, base)
}

function start() {
  if (process.platform !== 'win32') {
    dialog.showErrorBox('ARISE', 'This build supports Windows x64 only.');
    return app.quit()
  }
  if (!safeStorage.isEncryptionAvailable()) throw Error('Windows credential encryption unavailable.')
  store = new Store(path.join(base, 'arise.sqlite'), safeStorage)
  root = store.get('workspace', defaultRoot)
  win = desktop(electron)
  rt = new Runtime({
    store,
    win,
    root,
    ask,
    emit,
    onAutoActions: () => change({
      ...prefs(),
      autoActions: true
    }),
    pdf,
    research: browser(electron),
    external: url => shell.openExternal(url),
    hooks: {
      isSpeaking: () => speaking,
      stopSpeech: () => sendBoth('stopSpeech'),
      setMicMuted: muted => voice?.setMicMuted(muted)
    }
  })
  if(!smoke)require('./whisper').warm(prefs())
  // Continue a plan interrupted by a crash/restart, if one was persisted.
  // Fire-and-forget: resumePendingPlans reports honestly and always clears
  // the pending snapshot, so it cannot loop across restarts.
  rt.resumePendingPlans?.().catch(() => {})
  voice = new Voice(store, emit, (q, source, liveSession, options) => rt.run(q, source, null, liveSession, options))
  const def = session.defaultSession
  const allow = (wc, p, d) => wc === home?.webContents && p === 'media' && (!d?.mediaTypes || d.mediaTypes.every(
    t => t === 'audio'))
  def.setPermissionCheckHandler((wc, p, _o, d) => allow(wc, p, d))
  def.setPermissionRequestHandler((wc, p, cb, d) => cb(allow(wc, p, d)))
  ipcMain.handle('arise', ipc)
  ipcMain.on('arise-fx', (event, name, data) => {
    if (event.sender !== home?.webContents && event.sender !== orb?.webContents) return
    if (name === 'audioFx' && orb && !orb.isDestroyed() && orb.isVisible() && !orb.webContents.isDestroyed()) {
      orb.webContents.send('fx', 'audioFx', data)
    } else if (name === 'dragFx' && orb && !orb.isDestroyed() && !orb.webContents.isDestroyed()) {
      orb.webContents.send('fx', 'dragFx', data)
    }
  })
  home = make('workspace', {
    width: 1220,
    height: 800,
    minWidth: 820,
    minHeight: 570,
    title: 'ARISE',
    autoHideMenuBar: true
  })
  orb = make('orb', {
    width: 226,
    height: 226,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    focusable: false
  })
  orb.on('show', () => send(orb, 'fxVisible', true))
  orb.on('hide', () => send(orb, 'fxVisible', false))
  spark = make('spark', {
    width: 44,
    height: 44,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    focusable: false
  })
  spark.setIgnoreMouseEvents(true)
  home.on('close', event => {
    if (!quitting) {
      event.preventDefault();
      hideHome()
    }
  })
  home.on('minimize', () => {
    setTimeout(() => {
      if (home.isMinimized()) hideHome()
    }, 30)
  })
  home.on('focus', () => orb.hide())
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({
    width: 24
  }))
  tray.setToolTip('ARISE · Windows assistant')
  tray.setContextMenu(Menu.buildFromTemplate([{
    label: 'Open ARISE',
    click: () => showHome()
  }, {
    label: 'Voice',
    click: () => voice.listen()
  }, {
    label: 'Show companion',
    click: () => hideHome()
  }, {
    label: 'Settings',
    click: () => showHome('settings')
  }, {
    type: 'separator'
  }, {
    label: 'Stop all',
    click: () => {
      rt.abort();
      voice.idle();
      emit('stop')
    }
  }, {
    label: 'Quit ARISE',
    click: () => app.quit()
  }]))
  tray.on('click', () => showHome())
  home.webContents.once('did-finish-load', () => {
    uiReady = true
    if (smoke) return
    if (!process.argv.includes('--background')) {
      home.maximize();
      home.show()
    }
    bind();
    voice.idle()
    win.scan().then(() => emit('update')).catch(e => send(home, 'error', e.message))
    tick = setInterval(() => rt.tick().catch(e => send(home, 'error', e.message)), 950)
    frontTick = setInterval(() => {
      win.target()
      if (!orb.isVisible() || !prefs().autoHide || !win.userInput()) return
      const p = screen.getCursorScreenPoint(),
        b = orb.getBounds()
      if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height) return
      expanded = false;
      hidden = true;
      orb.hide()
    }, 180)
  })
  if (smoke) setTimeout(() => app.exit(1), 55000)
  screen.on('display-removed', () => {
    dragPos = null;
    floating()
  })
  screen.on('display-metrics-changed', () => {
    win.invalidateAccessCache?.()
    floating()
  })
  powerMonitor.on('lock-screen', () => {
    rt.abort();
    voice.reset();
    voice.suspendWake('screen locked');
    emit('silence');
    orb.hide()
  })
  powerMonitor.on('unlock-screen', () => voice.resumeWake('screen unlocked'))
  powerMonitor.on('suspend', () => voice.suspendWake('system sleep'))
  powerMonitor.on('resume', () => voice.resumeWake('system resumed'))
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (uiReady) showHome()
  })
  app.on('before-quit', () => {
    quitting = true;require('./whisper').stop()
    clearInterval(tick);
    clearInterval(frontTick);
    rt?.abort();
    voice?.reset();
    win?.closeAccessWorker?.();
    globalShortcut.unregisterAll()
  })
  app.on('quit', () => store?.close())
  app.whenReady().then(start).catch(e => {
    if (smoke) console.error(e);
    else dialog.showErrorBox('ARISE cannot start', e.message);
    app.exit(1)
  })
}
