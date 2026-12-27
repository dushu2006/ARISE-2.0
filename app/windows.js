'use strict'
const {
  spawn
} = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const {
  setTimeout: wait
} = require('node:timers/promises')
const {
  context,
  validChord
} = require('./catalog')
const {
  normalize
} = require('./router')
const exe = () => path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const aliases = {
  chrome: 'google chrome',
  vscode: 'visual studio code',
  'vs code': 'visual studio code',
  edge: 'microsoft edge',
  word: 'word',
  excel: 'excel',
  ppt: 'powerpoint',
  resolve: 'davinci resolve',
  photoshop: 'adobe photoshop',
  premiere: 'adobe premiere pro',
  illustrator: 'adobe illustrator',
  terminal: 'windows terminal',
  browser: 'browser',
  'file explorer': 'explorer',
  files: 'explorer',
  'క్రోమ్': 'google chrome'
}

function psError(err) {
  let clean = String(err || '').replace(/^#<\s*CLIXML\s*/i, '')
  const errors = [...clean.matchAll(/<S S="Error">([\s\S]*?)<\/S>/gi)].map(m => m[1])
  if (errors.length) clean = errors.join('\n')
  clean = clean
    .replace(/_x000D__x000A_|_x000A_|_x000D_/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
  const line = clean.split(/\r?\n/).map(s => s.trim()).find(Boolean)
  return (line || 'Windows automation timed out or was cancelled.').slice(0, 200)
}

const psBootstrap = Buffer.from(
  "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n" +
  "$ErrorActionPreference='Stop'\n" +
  "$q=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))|ConvertFrom-Json\n" +
  "$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))\n" +
  ". ([ScriptBlock]::Create($s))\n",
  'utf16le'
).toString('base64')

function ps(name, input = {}, signal, timeout = 18000) {
  signal?.throwIfAborted()
  const source = fs.readFileSync(path.join(__dirname, name + '.ps1'), 'utf8').replace(/^\uFEFF/, '')
  return new Promise((resolve, reject) => {
    const child = spawn(exe(), ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', psBootstrap], {
      windowsHide: true,
      signal,
      timeout
    })
    let out = '',
      err = ''
    child.stdout.setEncoding('utf8').on('data', s => {
      out += s;
      if (out.length > 4e6) child.kill()
    })
    child.stderr.setEncoding('utf8').on('data', s => err += s)
    child.on('error', reject)
    child.stdin.on('error', () => {})
    child.stdin.end(
      Buffer.from(JSON.stringify(input)).toString('base64') + '\n' +
      Buffer.from(source, 'utf8').toString('base64') + '\n'
    )
    child.on('close', code => {
      if (code !== 0) return reject(Error(psError(err)))
      try {
        resolve(JSON.parse(out.replace(/^\uFEFF/, '').trim()))
      } catch {
        reject(Error('Windows returned no readable result.'))
      }
    })
  })
}

function matchApp(list, query) {
  const name = normalize(query)
  const wanted = Object.hasOwn(aliases, name) ? aliases[name] : name
  const clean = s => normalize(s).replace(/\.exe$/, '')
  for (const term of new Set([wanted, name])) {
    const exact = list.filter(item => [clean(item.name), clean(item.alias || '')].includes(term))
    if (exact.length) return exact.find(i => i.manual) || exact.find(i => i.known) || exact.find(i => i.path) || exact[0]
  }
  if (name.length < 3) return
  const matches = list.filter(i => clean(i.name).includes(wanted))
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) throw Error('Choose an exact application name: ' + matches.slice(0, 5).map(i => i.name)
    .join(', '))
}

// Registry entries, manual aliases and substring matches never qualify.
function knownApp(catalog, manual, query) {
  const name = normalize(query).replace(/\.exe$/, '')
  if (!name || manual.some(m => normalize(m.name).replace(/\.exe$/, '') === name)) return
  const wanted = Object.hasOwn(aliases, name) ? aliases[name] : name
  if (manual.some(m => normalize(m.name).replace(/\.exe$/, '') === wanted)) return
  return catalog.find(i => i.known === true && i.path && !i.manual &&
    [name, wanted].includes(normalize(i.name)))
}

function desktop(electron) {
  const {
    screen,
    app,
    shell,
    clipboard,
    desktopCapturer
  } = electron
  const ffi = require('koffi'),
    input = require('./native')
  const user = ffi.load('user32.dll'),
    kernel = ffi.load('kernel32.dll')
  const front = user.func('uintptr_t GetForegroundWindow()'),
    getText = user.func('int GetWindowTextW(uintptr_t,void *,int)')
  const show = user.func('int ShowWindowAsync(uintptr_t,int)'),
    winRect = user.func('int GetWindowRect(uintptr_t,void *)')
  const pidFor = user.func('uint32_t GetWindowThreadProcessId(uintptr_t, _Out_ uint32_t *)')
  const set = user.func('int SetWindowPos(uintptr_t,uintptr_t,int,int,int,int,uint32_t)')
  const active = user.func('int SetForegroundWindow(uintptr_t)'),
    isMin = user.func('int IsIconic(uintptr_t)'),
    isMax = user.func('int IsZoomed(uintptr_t)'),
    topWin = user.func('uintptr_t GetTopWindow(uintptr_t)'),
    nextWin = user.func('uintptr_t GetWindow(uintptr_t, uint32_t)'),
    isVisible = user.func('int IsWindowVisible(uintptr_t)')
  const open = kernel.func('uintptr_t OpenProcess(uint32_t,int,uint32_t)'),
    close = kernel.func('int CloseHandle(uintptr_t)')
  const image = kernel.func('int QueryFullProcessImageNameW(uintptr_t,uint32_t,void *,_Inout_ uint32_t *)')
  const getScreen = h => screen.getDisplayMatching(bounds(h))

  function bounds(h) {
    const b = Buffer.alloc(16)
    if (!winRect(h, b)) throw Error('That window is no longer available.')
    const [x, y, r, d] = [0, 4, 8, 12].map(i => b.readInt32LE(i))
    return screen.screenToDipRect(null, {
      x,
      y,
      width: r - x,
      height: d - y
    })
  }

  function inspect(handle = Number(front())) {
    const p = [0],
      t = Buffer.alloc(4096)
    pidFor(handle, p)
    const title = t.toString('utf16le', 0, Math.max(0, getText(handle, t, 2048)) * 2)
    let exe = ''
    const proc = open(4096, 0, p[0])
    if (proc) try {
      const b = Buffer.alloc(65536),
        n = [32768];
      if (image(proc, 0, b, n)) exe = path.basename(b.toString('utf16le', 0, n[0] * 2))
    } finally {
      close(proc)
    }
    return {
      handle,
      pid: p[0],
      title,
      exe,
      scope: context(exe, title)
    }
  }
  function findWindow(exeName) {
    const wanted = String(exeName || '').toLowerCase()
    if (!wanted) return null
    for (let h = Number(topWin(0)), n = 0; h && n < 500; h = Number(nextWin(h, 2)), n++) {
      if (!isVisible(h)) continue
      const w = inspect(h)
      if (w.pid && w.pid !== process.pid && w.title && w.exe.toLowerCase() === wanted) return w
    }
    return null
  }
  function focusWindow(h) {
    if (isMin(h)) show(h, 9)
    active(h)
  }
  let last

  function target() {
    const t = inspect()
    if (t.pid && t.pid !== process.pid && t.title) last = t
    return last
  }

  function check(t, signal, requireActive = true) {
    signal?.throwIfAborted()
    if (!t?.handle || inspect(t.handle).pid !== t.pid || t.pid === process.pid) throw Error(
      'Select the target application first.')
    if (requireActive && (Number(front()) !== t.handle || input.typing() || input.pressing())) throw Error(
      'Paused. Your active window or input changed.')
  }
  async function acquire(t, signal) {
    check(t, signal, false)
    if (inspect().pid === process.pid) active(t.handle)
    for (let i = 0; i < 12 && (Number(front()) !== t.handle || input.typing() || input.pressing()); i++)
      await wait(28, null, {
        signal
      })
    check(t, signal)
    if (inspect().scope !== t.scope) throw Error('The active app or browser context changed.')
  }
  async function resize(t, {
    op,
    percent
  }, signal) {
    check(t, signal, false)
    let h = t.handle
    if (['minimize', 'maximize', 'restore'].includes(op)) {
      show(h, {
        minimize: 6,
        maximize: 3,
        restore: 9
      } [op])
      await wait(220, null, {
        signal
      })
      if (op === 'minimize' ? !isMin(h) : op === 'maximize' ? !isMax(h) : isMin(h) || isMax(h)) throw Error(
        'The application did not enter the requested window state.')
      return 'Window state updated.'
    }
    if (isMax(h) || isMin(h)) {
      show(h, 9);
      await wait(200, null, {
        signal
      })
    }
    const a = getScreen(h).workArea,
      b = bounds(h),
      scale = 1 + (['smaller', 'shrink'].includes(op) ? -1 : 1) * Math.min(85, percent) / 100
    const snap = op.startsWith('snap'),
      center = op === 'center'
    let width = snap ? Math.floor(a.width / 2) : Math.min(a.width, Math.max(300, Math.round(b.width * (center ?
      1 : scale))))
    let height = snap ? a.height : Math.min(a.height, Math.max(180, Math.round(b.height * (center ? 1 :
      scale))))
    const x = snap ? a.x + (op.endsWith('right') ? a.width - width : 0) : Math.max(a.x, Math.min(a.x + a.width -
      width, Math.round(center ? a.x + (a.width - width) / 2 : b.x + (b.width - width) / 2)))
    const y = snap ? a.y : Math.max(a.y, Math.min(a.y + a.height - height, Math.round(center ? a.y + (a.height -
      height) / 2 : b.y + (b.height - height) / 2)))
    const r = screen.dipToScreenRect(null, {
      x,
      y,
      width,
      height
    })
    check(t, signal, false)
    if (!set(h, 0, r.x, r.y, r.width, r.height, 0x4014)) throw Error('Windows declined the resize.')
    await wait(150, null, {
      signal
    });
    const after = bounds(h)
    return 'Window is ' + after.width + ' × ' + after.height + '.'
  }
  let catalog = [],
    pending
  async function scan() {
    if (!pending) pending = ps('catalog').then(rows => catalog = Array.isArray(rows) ? rows : [rows]).finally(
    () => pending = null)
    return pending
  }
  const folders = {
    desktop: 'desktop',
    downloads: 'downloads',
    documents: 'documents',
    pictures: 'pictures',
    music: 'music',
    videos: 'videos',
    home: 'home'
  }
  async function resolveKnown(query, manual, signal) {
    if (!catalog.length) await scan()
    signal.throwIfAborted()
    return knownApp(catalog, manual, query)
  }
  async function launch(query, manual, signal, url, selected) {
    const name = normalize(query).replace(/ folder$/, '')
    if (Object.hasOwn(folders, name)) {
      const error = await shell.openPath(app.getPath(folders[name]));
      if (error) throw Error(error);
      return 'Opened ' + name + '.'
    }
    if (name === 'browser') {
      await shell.openExternal('https://www.google.com/');
      return 'Requested the default browser.'
    }
    const list = () => [...manual.map(a => ({
      ...a,
      manual: true
    })), ...catalog]
    let item = selected || matchApp(list(), name)
    if (!item) {
      await scan();
      item = matchApp(list(), name)
    }
    if (!item) throw Error('No installed match for “' + name + '”. Use Apps to register its executable.')
    signal?.throwIfAborted()
    if (item.path) {
      if (!path.isAbsolute(item.path) || !item.path.toLowerCase().endsWith('.exe') || !fs.statSync(item.path)
        .isFile()) throw Error('The executable is missing. Refresh Apps.')
      if (url) {
        if (/[\r\n\0]/.test(url) || !/^https:\/\/[^/\s]+/i.test(url) || path.basename(item.path).toLowerCase() !==
          'chrome.exe') throw Error('No verified Chrome executable.')
        const existing = findWindow('chrome.exe')
        if (existing) focusWindow(existing.handle)
        await new Promise((ok, no) => {
          const child = spawn(item.path, [url], {
            shell: false,
            detached: true,
            stdio: 'ignore'
          })
          child.once('error', no);
          child.once('spawn', () => {
            child.unref();
            ok()
          })
        })
        for (let i = 0; i < 12; i++) {
          await wait(90, null, {
            signal
          })
          const w = target()
          if (w && w.exe.toLowerCase() === 'chrome.exe') break
        }
        return /^https:\/\/www\.google\.com\/search\?q=/.test(url) ? 'Search requested in Google Chrome.' :
          'Opened in Google Chrome.'
      }
      const exeName = path.basename(item.path).toLowerCase()
      const browsers = ['chrome.exe', 'msedge.exe', 'brave.exe', 'firefox.exe', 'opera.exe', 'vivaldi.exe']
      const existing = browsers.includes(exeName) ? findWindow(exeName) : null
      if (existing) {
        focusWindow(existing.handle)
        for (let i = 0; i < 8; i++) {
          await wait(60, null, {
            signal
          })
          const w = target()
          if (w && w.handle === existing.handle) return 'Active window matches ' + item.name + '.'
        }
        return 'Active window matches ' + item.name + '.'
      }
      const error = await shell.openPath(item.path)
      if (error) throw Error(error)
    } else {
      if (url) throw Error('Select a Chrome executable under Windows apps.')
      if (!item.id || /[\r\n"]/.test(item.id)) throw Error('Invalid Windows application ID.')
      await new Promise((ok, no) => {
        const child = spawn(path.join(process.env.SystemRoot, 'explorer.exe'), ['shell:AppsFolder\\' + item
          .id
        ], {
          stdio: 'ignore',
          shell: false,
          windowsHide: true
        })
        child.once('error', no);
        child.once('spawn', () => {
          child.unref();
          ok()
        })
      })
    }
    const names = [name, item.name, item.alias, path.basename(item.path || '', '.exe')].filter(Boolean).map(x =>
      normalize(x).replace(/[^a-z0-9]/g, '')).filter(x => x.length > 2)
    for (let i = 0; i < 18; i++) {
      await wait(110, null, {
        signal
      })
      const w = target()
      if (w && names.some(n => [w.title, w.exe].some(v => normalize(v).replace(/[^a-z0-9]/g, '').includes(n))))
        return 'Active window matches ' + item.name + '.'
    }
    return 'Launch requested for ' + item.name + '. I could not confirm its window.'
  }
  async function capture(t, signal, display = 'active') {
    const monitor = display === 'active' && t ? getScreen(t.handle) : screen.getAllDisplays().find(d => String(d
      .id) === String(display)) || screen.getPrimaryDisplay()
    const size = monitor.size
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.min(1440, size.width),
        height: Math.round(Math.min(1440, size.width) * size.height / size.width)
      }
    })
    signal.throwIfAborted()
    const chosen = sources.find(s => s.display_id === String(monitor.id)) || (sources.length === 1 ? sources[
      0] : null)
    if (!chosen || chosen.thumbnail.isEmpty()) throw Error('The chosen display could not be captured.')
    return {
      image: chosen.thumbnail,
      bounds: monitor.bounds,
      id: monitor.id
    }
  }
  async function dispatch(t, step, signal, spark) {
    const {
      action,
      value
    } = step
    if (action === 'window') return resize(t, value, signal)
    await acquire(t, signal)
    if (action === 'keys') {
      if (!validChord(value)) throw Error('Unsupported key combination.')
      for (const chord of value.split(' ')) {
        check(t, signal);
        input.press(chord);
        await wait(38, null, {
          signal
        })
      }
      return 'Shortcut sent to ' + t.exe + '.'
    }
    if (action === 'scroll') {
      input.scroll(value);
      return 'Scroll input sent.'
    }
    if(action==='type'&&step.settingsSearch){
      return (await ps('settings-search',{handle:t.handle,pid:t.pid,text:value.replace(/[.]$/,'')},signal,6500)).result
    }
    if (action === 'type') {
      for (const part of value.match(/.{1,16}/gsu) || []) {
        check(t, signal);
        input.type(part);
        await wait(10, null, {
          signal
        })
      }
      return 'Text input sent to ' + t.exe + '.'
    }
    if (action === 'click' || action === 'point') {
      const isObj = value && typeof value === 'object'
      const button = isObj && value.button === 'right' ? 'right' : 'left'
      const count = isObj && value.count === 2 ? 2 : 1
      const label = typeof value === 'string' ? value : isObj ? value.label : null
      const useCursor = !!(isObj && value.cursor)
      const hasCoords = !!(isObj && Number.isFinite(value.x) && Number.isFinite(value.y))
      let p
      if (useCursor) {
        p = input.cursorPos?.() || screen.dipToScreenPoint(screen.getCursorScreenPoint())
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw Error('Could not read the current pointer position.')
      } else if (hasCoords) {
        p = { x: Math.round(value.x), y: Math.round(value.y) }
        const b = screen.getDisplayNearestPoint(screen.screenToDipPoint(p)).bounds
        const min = screen.dipToScreenPoint({ x: b.x, y: b.y })
        const max = screen.dipToScreenPoint({ x: b.x + b.width, y: b.y + b.height })
        if (p.x < min.x || p.x >= max.x || p.y < min.y || p.y >= max.y)
          throw Error('Coordinates are outside the display bounds.')
      } else {
        try {
          p = await ps('access', {
            ...t,
            op: 'find',
            label
          }, signal)
        } catch (e) {
          if (step.fallbackLocate) p = await step.fallbackLocate(e)
          else throw e
        }
      }
      check(t, signal)
      const point = {
        x: Math.round(p.x),
        y: Math.round(p.y)
      }
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw Error('No unique visible control.')
      const dip = screen.screenToDipPoint(point)
      const displayBounds = screen.getDisplayNearestPoint(dip).bounds
      spark({
        x: dip.x,
        y: dip.y,
        bounds: displayBounds,
        action,
        phase: 'move'
      })
      await wait(260, null, {
        signal
      })
      check(t, signal)
      if (action === 'click') {
        const previous = useCursor ? null : input.cursorPos?.()
        input.click(point, button, count)
        spark({
          x: dip.x,
          y: dip.y,
          bounds: displayBounds,
          action,
          phase: 'click'
        })
        await wait(16, null, {
          signal
        })
        if (previous && Number.isFinite(previous.x) && Number.isFinite(previous.y)) {
          try {
            input.move(previous)
          } catch {}
        }
      } else {
        spark({
          x: dip.x,
          y: dip.y,
          bounds: displayBounds,
          action,
          phase: 'point'
        })
      }
      const kind = button === 'right' ? 'Right-click' : count === 2 ? 'Double-click' : 'Click'
      const desc = hasCoords ? `${point.x},${point.y}` : (label || 'pointer')
      return action === 'click' ? `${kind} sent.` : 'Pointed to ' + desc + '.'
    }
    throw Error('Unsupported desktop step.')
  }
  return {
    userInput: () => input.typing() || input.pressing(),
    target,
    inspect,
    bounds,
    toScreenPoint: p => screen.dipToScreenPoint(p),
    hasWindow: exeName => !!findWindow(exeName),
    scan,
    resolveKnown,
    launch,
    dispatch,
    capture,
    check,
    apps: () => catalog,
    clipboard
  }
}
module.exports = {
  desktop,
  matchApp,
  knownApp,
  ps,
  psError,
  exe
}
