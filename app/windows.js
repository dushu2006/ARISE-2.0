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
  regionFractionForDip
} = require('./perception')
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
      if (code !== 0) {
        const failure = Error(psError(err))
        failure.stderr = err
        failure.stdout = out
        failure.code = code
        if (/ARISE_UIA_INVOKING/.test(err)) failure.uiaUncertain = true
        return reject(failure)
      }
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

// --- Launch recovery candidates (pure helpers, unit-tested) -----------------
// Ranking order mirrors the recovery hierarchy: exact manual registrations
// first, then verified known executables, other catalog executables, Start
// Menu shortcuts, and finally registered AppIDs (shell:AppsFolder).
const isShortcutPath = p => typeof p === 'string' && /\.lnk$/i.test(p)
function candidateKind(item) {
  if (!item) return 'none'
  if (item.manual && item.path) return 'manual-executable'
  if (isShortcutPath(item.path)) return 'start-menu-shortcut'
  if (item.known && item.path) return 'known-executable'
  if (item.path) return 'catalog-executable'
  if (item.id) return 'registered-app'
  return 'unknown'
}
function candidatePriority(item) {
  return {
    'manual-executable': 0,
    'known-executable': 1,
    'catalog-executable': 2,
    'start-menu-shortcut': 3,
    'registered-app': 4,
    unknown: 5,
    none: 6
  }[candidateKind(item)]
}
// All plausible candidates for a query, best first. Exact name/alias matches
// always outrank substring matches; ties break by mechanism reliability.
function rankCandidates(list, query) {
  const name = normalize(query).replace(/\.exe$/, '')
  if (!name) return []
  const wanted = Object.hasOwn(aliases, name) ? aliases[name] : name
  const terms = [...new Set([wanted, name].filter(Boolean))]
  const clean = s => normalize(s || '').replace(/\.exe$/, '').replace(/\.lnk$/, '')
  const exact = list.filter(item => terms.some(t => [clean(item.name), clean(item.alias || '')].includes(t)))
  const pool = exact.length ? exact : (name.length >= 3 ? list.filter(item => terms.some(t => clean(item.name).includes(t))) : [])
  return pool.sort((a, b) => candidatePriority(a) - candidatePriority(b))
}

// --- Close-target identity resolution (pure helpers, unit-tested) -----
// Modern Windows apps are often packaged (MSIX/UWP): their windows are
// hosted by ApplicationFrameHost.exe, so the process executable alone does
// not identify the app. Paint/Calculator/Notepad/Settings on Windows 11 are
// in this class. Matching therefore combines, in confidence order: exact
// executable basename (classic Win32 apps), ApplicationFrameHost + exact
// window title (packaged apps), then exact/leading title matches.
const CLOSE_EXE_ALIASES = {
  calculator: ['calculator.exe', 'calculatorapp.exe'],
  paint: ['mspaint.exe', 'paintapp.exe'],
  notepad: ['notepad.exe'],
  settings: ['systemsettings.exe'],
  chrome: ['chrome.exe'],
  'google chrome': ['chrome.exe'],
  edge: ['msedge.exe'],
  'microsoft edge': ['msedge.exe'],
  firefox: ['firefox.exe'],
  vscode: ['code.exe'],
  'vs code': ['code.exe'],
  'visual studio code': ['code.exe'],
  spotify: ['spotify.exe'],
  discord: ['discord.exe'],
  telegram: ['telegram.exe'],
  steam: ['steam.exe'],
  obsidian: ['obsidian.exe'],
  explorer: ['explorer.exe']
}
function closeExeNames(name, extra = []) {
  const q = normalize(name).replace(/\.exe$/, '')
  const set = new Set()
  for (const e of CLOSE_EXE_ALIASES[q] || []) set.add(e)
  const alias = aliases[q]
  if (alias) for (const e of CLOSE_EXE_ALIASES[alias] || []) set.add(e)
  for (const e of extra) {
    const x = String(e || '').trim().toLowerCase().replace(/\.exe$/, '')
    if (x) set.add(x + '.exe')
  }
  if (q) set.add(q + '.exe')
  return set
}
function windowMatchScore(w, name, exeNames) {
  if (!w) return 0
  const q = normalize(name).replace(/\.exe$/, '')
  const exeBase = String(w.exe || String(w.exePath || '').split(/[\\/]/).pop() || '').toLowerCase()
  const title = normalize(w.title || '')
  if (exeNames.has(exeBase)) return 100
  if (exeBase === 'applicationframehost.exe') return title === q ? 95 : 0
  if (q.length >= 3 && title === q) return 80
  if (q.length >= 3 && title.startsWith(q + ' ')) return 50
  return 0
}
// All windows that plausibly belong to the named app, best first. Callers
// must refuse to guess between tied top scores — closing the wrong window
// (e.g. whatever is foreground) is the failure this prevents.
function resolveCloseTargets(windows, name, extraExes = []) {
  const exeNames = closeExeNames(name, extraExes)
  return (windows || [])
    .map(w => ({ ...w, score: windowMatchScore(w, name, exeNames) }))
    .filter(w => w.score > 0)
    .sort((a, b) => b.score - a.score)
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
  const getClass = user.func('int GetClassNameW(uintptr_t,void *,int)')
  const postMsg = user.func('int PostMessageW(uintptr_t,uint32_t,uintptr_t,intptr_t)'),
    isWindow = user.func('int IsWindow(uintptr_t)')
  const active = user.func('int SetForegroundWindow(uintptr_t)'),
    isMin = user.func('int IsIconic(uintptr_t)'),
    isMax = user.func('int IsZoomed(uintptr_t)'),
    topWin = user.func('uintptr_t GetTopWindow(uintptr_t)'),
    nextWin = user.func('uintptr_t GetWindow(uintptr_t, uint32_t)'),
    isVisible = user.func('int IsWindowVisible(uintptr_t)')
  const open = kernel.func('uintptr_t OpenProcess(uint32_t,int,uint32_t)'),
    close = kernel.func('int CloseHandle(uintptr_t)'),
    exitCodeFor = kernel.func('int GetExitCodeProcess(uintptr_t,_Out_ uint32_t *)')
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
    let exe = '',
      exePath = ''
    const proc = open(4096, 0, p[0])
    if (proc) try {
      const b = Buffer.alloc(65536),
        n = [32768];
      if (image(proc, 0, b, n)) exePath = b.toString('utf16le', 0, n[0] * 2)
    } finally {
      close(proc)
    }
    if (exePath) exe = path.basename(exePath)
    let className = ''
    try {
      const cb = Buffer.alloc(512),
        cn = getClass(handle, cb, 256)
      if (cn > 0) className = cb.toString('utf16le', 0, cn * 2)
    } catch {}
    return {
      handle,
      pid: p[0],
      title,
      exe,
      exePath,
      className,
      scope: context(exe, title)
    }
  }
  // Every visible top-level window (including minimized ones) with full
  // identity: handle, pid, title, exe basename, full exe path, class name.
  function enumerateWindows() {
    const out = []
    for (let h = Number(topWin(0)), n = 0; h && n < 500; h = Number(nextWin(h, 2)), n++) {
      if (!isVisible(h)) continue
      try {
        const w = inspect(h)
        if (w.pid && w.pid !== process.pid) out.push(w)
      } catch {}
    }
    return out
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

  // One-shot dispatch consumption, keyed by Runtime's effect claim. Even if
  // a caller bypassed the claim layer, the same authorised action can reach
  // SendInput at most once in this process.
  const consumedEffects = new Map()
  function consumeEffect(step) {
    const key = step?.effectScopeKey
    if (!key) return
    const now = Date.now()
    for (const [k, at] of consumedEffects) if (now - at > 600000) consumedEffects.delete(k)
    if (consumedEffects.has(key)) throw Error(
      'This action was already executed once for the current user instruction. It will not be repeated.')
    consumedEffects.set(key, now)
  }
  function check(t, signal, requireActive = true) {
    signal?.throwIfAborted()
    if (!t?.handle) throw Error('Select the target application first.')
    const cur = inspect(t.handle)
    if (cur.pid !== t.pid || t.pid === process.pid) throw Error(
      'Select the target application first.')
    if ((t.exe && cur.exe && cur.exe.toLowerCase() !== String(t.exe).toLowerCase()) ||
      (t.scope && cur.scope && cur.scope !== t.scope) ||
      (/applicationframehost\.exe/i.test(cur.exe || t.exe || '') && t.title &&
        normalize(cur.title) !== normalize(t.title)))
      throw Error('The target window changed identity. Nothing was sent.')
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
    if (op === 'close') {
      // Graceful WM_CLOSE: the app gets its own save/confirm prompt if it
      // wants one. Never TerminateProcess from here (contrast: a watched
      // browser process exit is observed, not caused, by us).
      if (!postMsg(h, 0x0010, 0, 0)) throw Error('Windows declined the close request.')
      await wait(600, null, {
        signal
      })
      if (isWindow(h)) throw Error('The window stayed open — it may be waiting for you to save or confirm.')
      return 'Window closed.'
    }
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
  // Launch recovery chain. Mechanisms are tried in reliability order —
  // already-running window, manual/known/catalog executables, App Paths
  // entries (present in the scanned catalog), Start Menu shortcuts, then
  // registered AppIDs via shell:AppsFolder. Once an activation has actually
  // been dispatched we never try another mechanism: that could double-launch
  // the application. Every attempt is recorded for honest error reporting.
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
    const list = () => [...manual.map(a => ({ ...a, manual: true })), ...catalog]
    const attempts = []
    const isFile = p => {
      try {
        return fs.statSync(p).isFile()
      } catch {
        return false
      }
    }
    let candidates = selected ? [selected] : rankCandidates(list(), name)
    if (!candidates.length) {
      attempts.push('installed-application catalog (first pass)')
      await scan()
      candidates = rankCandidates(list(), name)
      if (candidates.length) attempts.push('installed-application catalog (rescan)')
    }
    if (!candidates.length)
      throw Error('No installed match for “' + name + '”. Tried: catalog, registered applications, App Paths and Start Menu shortcuts. Use Apps to register its executable.')
    if (!selected) matchApp(list(), name) // throws on ambiguous substring matches: refuse to guess
    const pollForWindow = async (names, tries = 18, interval = 110) => {
      for (let i = 0; i < tries; i++) {
        await wait(interval, null, { signal })
        const w = target()
        if (w && names.some(n => [w.title, w.exe].some(v => normalize(v).replace(/[^a-z0-9]/g, '').includes(n)))) return w
      }
      return null
    }
    let dispatched = null
    for (const item of candidates.slice(0, 3)) {
      signal?.throwIfAborted()
      const kind = candidateKind(item)
      if (url) {
        if (!item.path || isShortcutPath(item.path) || path.basename(item.path).toLowerCase() !== 'chrome.exe') {
          attempts.push('verified Chrome executable not available from ' + kind)
          continue
        }
      }
      if (item.path) {
        if (isShortcutPath(item.path)) {
          if (!path.isAbsolute(item.path) || !isFile(item.path)) {
            attempts.push('Start Menu shortcut is missing: ' + item.path)
            continue
          }
          attempts.push('Start Menu shortcut activation')
          const error = await shell.openPath(item.path)
          if (error) {
            attempts.push('shortcut activation failed: ' + error)
            continue
          }
          dispatched = item
        } else {
          if (!path.isAbsolute(item.path) || !item.path.toLowerCase().endsWith('.exe') || !isFile(item.path)) {
            attempts.push('executable is missing (' + kind + '): ' + item.path)
            continue
          }
          const exeName = path.basename(item.path).toLowerCase()
          // Already running wins over launching again for every app type.
          const existing = findWindow(exeName)
          if (existing && !url) {
          attempts.push('existing window found')
          // Verify focus actually landed before claiming the active window
          // matches: SetForegroundWindow from a background process is often
          // denied silently, and reporting success anyway leaves the user
          // repeating "open notepad" at a window that never came forward.
          focusWindow(existing.handle)
          let verified = false
          for (let round = 0; round < 2 && !verified; round++) {
            for (let i = 0; i < 8; i++) {
              await wait(60, null, { signal })
              const w = target()
              if (w && w.handle === existing.handle) { verified = true; break }
            }
            if (!verified) focusWindow(existing.handle)
          }
          return verified ? 'Active window matches ' + item.name + '.' :
            item.name + ' is open, but I could not bring it to the front.'
          }
          if (url) {
            if (/[\r\n\0]/.test(url) || !/^https:\/\/[^/\s]+/i.test(url)) throw Error('No verified Chrome executable.')
            if (existing) focusWindow(existing.handle)
            attempts.push('verified Chrome executable with URL')
            await new Promise((ok, no) => {
              const child = spawn(item.path, [url], { shell: false, detached: true, stdio: 'ignore' })
              child.once('error', no);
              child.once('spawn', () => { child.unref(); ok() })
            })
            dispatched = item
            for (let i = 0; i < 12; i++) {
              await wait(90, null, { signal })
              const w = target()
              if (w && w.exe.toLowerCase() === 'chrome.exe') break
            }
            return /^https:\/\/www\.google\.com\/search\?q=/.test(url) ? 'Search requested in Google Chrome.' :
              'Opened in Google Chrome.'
          }
          attempts.push(kind + ' launch')
          const error = await shell.openPath(item.path)
          if (error) {
            attempts.push('launch failed: ' + error)
            continue
          }
          dispatched = item
        }
      } else if (item.id) {
        if (url) {
          attempts.push('registered application cannot receive a URL directly')
          continue
        }
        if (/[\r\n"]/.test(item.id)) {
          attempts.push('invalid Windows application ID')
          continue
        }
        attempts.push('registered application activation (shell:AppsFolder)')
        try {
          await new Promise((ok, no) => {
            const child = spawn(path.join(process.env.SystemRoot, 'explorer.exe'), ['shell:AppsFolder\\' + item.id], {
              stdio: 'ignore',
              shell: false,
              windowsHide: true
            })
            child.once('error', no);
            child.once('spawn', () => { child.unref(); ok() })
          })
          dispatched = item
        } catch (e) {
          attempts.push('registered activation failed: ' + (e.message || e))
          continue
        }
      } else {
        attempts.push('unusable catalog entry for ' + (item.name || name))
        continue
      }
      // An activation was dispatched. Verify by observable window state; do
      // not try further mechanisms (duplicate-launch risk).
      break
    }
    if (!dispatched)
      throw Error(url && !/chrome/i.test(name) ? 'No verified Chrome executable.' :
        'Could not launch “' + name + '”. Tried: ' + [...new Set(attempts)].join('; ') +
        '. Register its executable under Windows apps if it is installed portably.')
    const names = [name, dispatched.name, dispatched.alias, path.basename(dispatched.path || '', '.exe')]
      .filter(Boolean).map(x => normalize(x).replace(/[^a-z0-9]/g, '')).filter(x => x.length > 2)
    if (await pollForWindow(names)) return 'Active window matches ' + dispatched.name + '.'
    return 'Launch requested for ' + dispatched.name + '. I could not confirm its window. Tried: ' +
      [...new Set(attempts)].join('; ') + '.'
  }
  async function capture(t, signal, display = 'active', options = {}) {
    const monitor = display === 'active' && t ? getScreen(t.handle) : screen.getAllDisplays().find(d => String(d
      .id) === String(display)) || screen.getPrimaryDisplay()
    const size = monitor.size
    // Adaptive resolution: full-display captures cap at 1440px wide for
    // vision; small regions keep their native resolution (capped at 1920).
    const regionDip = options.regionDip || null
    const thumbWidth = regionDip ? Math.min(1920, Math.max(320, Math.round(regionDip.width))) :
      Math.min(options.maxWidth || 1440, size.width)
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: thumbWidth,
        height: Math.max(1, Math.round(thumbWidth * size.height / size.width))
      }
    })
    signal.throwIfAborted()
    const source = sources.find(s => s.display_id === String(monitor.id)) || (sources.length === 1 ? sources[0] : null)
    if (!source || source.thumbnail.isEmpty()) throw Error('The chosen display could not be captured.')
    let image = source.thumbnail
    let boundsDip = { ...monitor.bounds }
    if (regionDip) {
      const thumbSize = image.getSize()
      const fr = regionFractionForDip(regionDip, monitor.bounds)
      const fx = fr ? fr.x : 0,
        fy = fr ? fr.y : 0,
        fw = fr ? fr.width : 1,
        fh = fr ? fr.height : 1
      const rect = {
        x: Math.max(0, Math.round(fx * thumbSize.width)),
        y: Math.max(0, Math.round(fy * thumbSize.height)),
        width: Math.min(thumbSize.width, Math.max(1, Math.round(fw * thumbSize.width))),
        height: Math.min(thumbSize.height, Math.max(1, Math.round(fh * thumbSize.height)))
      }
      if (rect.width >= 8 && rect.height >= 8 && (rect.x > 0 || rect.y > 0 || rect.width < thumbSize.width || rect.height < thumbSize.height)) {
        image = image.crop(rect)
        boundsDip = { x: regionDip.x, y: regionDip.y, width: regionDip.width, height: regionDip.height }
      }
    }
    // Cheap fingerprint for screen-change/freshness checks (16×16 luma).
    let fingerprint = null
    try {
      const small = image.resize({ width: 16, height: 16 }).toBitmap()
      let hash = 5381
      for (let i = 3; i < small.length; i += 64) hash = ((hash * 33) ^ small[i]) >>> 0
      fingerprint = hash.toString(16)
    } catch {}
    return {
      image,
      bounds: boundsDip,
      id: monitor.id,
      scaleFactor: monitor.scaleFactor || 1,
      capturedAt: Date.now(),
      capturedFor: t?.handle ?? null,
      fingerprint,
      region: regionDip
    }
  }
  // Local OCR via the built-in Windows.Media.Ocr engine (app/ocr.ps1). No
  // installation, no upload: the screenshot never leaves this machine.
  async function ocr(imagePath, signal) {
    try {
      const result = await ps('ocr', { image: imagePath }, signal, 30000)
      return {
        text: String(result?.text || ''),
        lines: Array.isArray(result?.lines) ? result.lines : [],
        width: result?.width || 0,
        height: result?.height || 0,
        engine: 'windows-media-ocr'
      }
    } catch (e) {
      return { text: '', lines: [], width: 0, height: 0, engine: 'windows-media-ocr', error: String(e?.message || e) }
    }
  }
  // --- Persistent accessibility worker -----------------------------------
  // One PowerShell process hosts the UIA client for label/ordinal/point
  // clicks, so repeated clicks do not pay PowerShell + assembly startup
  // per lookup. Requests are serialized (one in flight); every request
  // still re-resolves its target by runtime id inside access.ps1, so the
  // reused process never acts on a stale element. If the worker is
  // unavailable before any invocation marker, dispatch falls back to the
  // one-shot ps() transport for the same access.ps1 click operation.
  const accessCache = new AccessClickCache(1000)
  let accessWorker = null
  function accessWorkerBootstrap() {
    const source = fs.readFileSync(path.join(__dirname, 'access.ps1'), 'utf8').replace(/^\uFEFF/, '')
    const bootstrap = [
      "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)",
      "$ErrorActionPreference='Stop'",
      "Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase",
      "$accessSource=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()))",
      "[Console]::Out.WriteLine('READY')",
      "[Console]::Out.Flush()",
      "while($true){",
      " $line=[Console]::In.ReadLine()",
      " if($null -eq $line){break}",
      " try { $q=$line|ConvertFrom-Json; & ([ScriptBlock]::Create($accessSource)) } catch { $msg='Accessibility lookup failed.'; try{$msg=$_.Exception.Message}catch{}; [Console]::Out.WriteLine((@{error=$msg}|ConvertTo-Json -Compress)) }",
      " [Console]::Out.Flush()",
      "}"
    ].join('\n')
    return { encoded: Buffer.from(bootstrap, 'utf16le').toString('base64'), source }
  }
  function terminateAccessWorker(worker) {
    if (!worker) return
    worker.dead = true
    if (accessWorker === worker) accessWorker = null
    try { worker.child.stdin.end() } catch {}
    try { worker.child.kill() } catch {}
  }
  function ensureAccessWorker() {
    if (accessWorker && !accessWorker.dead) return accessWorker
    const { encoded, source } = accessWorkerBootstrap()
    const child = spawn(exe(), ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const worker = {
      child, dead: false, invoking: false, pending: null, buffer: '', chain: Promise.resolve()
    }
    worker.readyPromise = new Promise((resolve, reject) => { worker._readyResolve = resolve; worker._readyReject = reject })
    accessWorker = worker
    const settleFromLine = line => {
      if (line === 'READY') { worker._readyResolve?.(worker); return }
      const pending = worker.pending
      if (!pending) return
      worker.pending = null
      clearTimeout(pending.timer)
      worker.invoking = false
      try {
        const parsed = JSON.parse(line.replace(/^\uFEFF/, ''))
        if (parsed && typeof parsed === 'object' && 'error' in parsed && !('invoked' in parsed) && !('point' in parsed)) {
          const e = Error(String(parsed.error || 'Accessibility lookup failed.'))
          e.fromAccessWorker = true
          pending.reject(e)
        } else pending.resolve(parsed)
      } catch {
        pending.reject(Error('Windows returned no readable result.'))
      }
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      worker.buffer += chunk
      let idx
      while ((idx = worker.buffer.indexOf('\n')) >= 0) {
        const line = worker.buffer.slice(0, idx).trim()
        worker.buffer = worker.buffer.slice(idx + 1)
        if (line) settleFromLine(line)
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => {
      if (/ARISE_UIA_INVOKING/.test(String(chunk))) {
        worker.invoking = true
        if (worker.pending) worker.pending.invoking = true
      }
    })
    const die = err => {
      if (worker.dead) return
      worker.dead = true
      if (accessWorker === worker) accessWorker = null
      const failure = err instanceof Error ? err : Error('Accessibility worker unavailable.')
      if (worker.pending?.invoking || worker.invoking) {
        failure.uiaUncertain = true
        failure.message = 'UIA invocation outcome is uncertain because the accessibility worker stopped during invocation. Nothing was repeated.'
      } else failure.workerUnavailable = true
      worker._readyReject?.(failure)
      const pending = worker.pending
      worker.pending = null
      if (pending) {
        clearTimeout(pending.timer)
        pending.reject(failure)
      }
    }
    child.on('error', die)
    child.on('close', code => die(Error('Accessibility worker exited (' + (code ?? 'signal') + ').')))
    try { child.stdin.on('error', () => {}) } catch {}
    try { child.stdin.write(Buffer.from(source, 'utf8').toString('base64') + '\n') } catch (e) { die(e) }
    return worker
  }
  async function accessClickViaWorker(input, signal, timeoutMs = 9000) {
    const worker = ensureAccessWorker()
    await worker.readyPromise
    return new Promise((resolve, reject) => {
      const run = () => {
        if (worker.dead || accessWorker !== worker) {
          const e = Error('Accessibility worker unavailable.')
          e.workerUnavailable = true
          return reject(e)
        }
        if (signal?.aborted) return reject(Error('Stopped. Completed actions were not reversed.'))
        let onAbort = null
        const pending = {
          invoking: worker.invoking,
          timer: null,
          resolve: value => { signal?.removeEventListener?.('abort', onAbort); resolve(value) },
          reject: err => { signal?.removeEventListener?.('abort', onAbort); reject(err) }
        }
        onAbort = () => {
          if (worker.pending !== pending) return
          worker.pending = null
          clearTimeout(pending.timer)
          terminateAccessWorker(worker)
          const e = Error('UIA invocation outcome is uncertain because the accessibility worker stopped during invocation. Nothing was repeated.')
          e.uiaUncertain = true
          pending.reject(e)
        }
        signal?.addEventListener?.('abort', onAbort, { once: true })
        pending.timer = setTimeout(() => {
          if (worker.pending !== pending) return
          worker.pending = null
          terminateAccessWorker(worker)
          if (pending.invoking || worker.invoking) {
            const e = Error('UIA invocation outcome is uncertain because the accessibility worker timed out during invocation. Nothing was repeated.')
            e.uiaUncertain = true
            pending.reject(e)
          } else {
            const e = Error('Accessibility worker timed out before invocation.')
            e.workerUnavailable = true
            pending.reject(e)
          }
        }, timeoutMs)
        worker.pending = pending
        try {
          worker.child.stdin.write(JSON.stringify(input) + '\n')
        } catch {
          worker.pending = null
          clearTimeout(pending.timer)
          terminateAccessWorker(worker)
          const e = Error('Accessibility worker unavailable.')
          e.workerUnavailable = true
          pending.reject(e)
        }
      }
      worker.chain = worker.chain.then(run, run)
    })
  }
  async function accessClick(input, signal) {
    try {
      return await accessClickViaWorker(input, signal)
    } catch (e) {
      if (e?.workerUnavailable && !isUncertainInvocation(e))
        return ps('access', input, signal, 10000)
      throw e
    }
  }
  function closeAccessWorker() {
    const worker = accessWorker
    accessWorker = null
    if (!worker) return
    worker.dead = true
    try { worker.child.stdin.end() } catch {}
    try { worker.child.kill() } catch {}
  }

  async function ocrCapture(t, signal, display = 'active') {
    const regionDip = t ? bounds(t.handle) : null
    const frame = await capture(t, signal, display, regionDip ? { regionDip } : {})
    const os = require('node:os')
    const tmp = path.join(os.tmpdir(), 'arise-ocr-' + process.pid + '-' + Date.now() + '.png')
    try {
      fs.writeFileSync(tmp, frame.image.toPNG())
      const read = await ocr(tmp, signal)
      return { ...read, frame }
    } finally {
      try { fs.unlinkSync(tmp) } catch {}
    }
  }
  async function dispatch(t, step, signal, spark) {
    const {
      action,
      value
    } = step
    consumeEffect(step)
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
      const ordinal = isObj && Number.isInteger(value.ordinal) ? value.ordinal : 0
      const noun = isObj && typeof value.noun === 'string' ? value.noun : ''
      const useCursor = !!(isObj && value.cursor)
      const hasCoords = !!(isObj && Number.isFinite(value.x) && Number.isFinite(value.y))
      const invokeViaUia = action === 'click' && shouldInvokeViaUia(value)
      const timings = step._clickTimings ||= {}
      const dispatchStartedAt = performance.now()
      const cacheKey = cacheKeyFor(t, label, ordinal, noun)
      let accessResult = null
      let usedFallbackLocate = false
      let p
      if (hasCoords) {
        p = { x: Math.round(value.x), y: Math.round(value.y) }
        const b = screen.getDisplayNearestPoint(screen.screenToDipPoint(p)).bounds
        const min = screen.dipToScreenPoint({ x: b.x, y: b.y })
        const max = screen.dipToScreenPoint({ x: b.x + b.width, y: b.y + b.height })
        if (p.x < min.x || p.x >= max.x || p.y < min.y || p.y >= max.y)
          throw Error('Coordinates are outside the display bounds.')
      } else {
        // Local accessibility fast path: one worker request resolves the
        // control, re-resolves it by runtime id, verifies foreground
        // identity, and invokes it when a pattern exists. No screenshot,
        // OCR or cloud call is involved unless this lookup cannot
        // identify the target reliably.
        const cursorPoint = useCursor
          ? (input.cursorPos?.() || screen.dipToScreenPoint(screen.getCursorScreenPoint()))
          : null
        if (useCursor && (!cursorPoint || !Number.isFinite(cursorPoint.x) || !Number.isFinite(cursorPoint.y)))
          throw Error('Could not read the current pointer position.')
        const accessInput = {
          ...t,
          op: 'click',
          mode: useCursor ? 'point' : ordinal ? 'ordinal' : 'label',
          label: label || '',
          ordinal,
          noun,
          invoke: invokeViaUia,
          ...(cursorPoint ? { x: Math.round(cursorPoint.x), y: Math.round(cursorPoint.y) } : {})
        }
        const accessStartedAt = performance.now()
        let accessError = null
        try {
          accessResult = await accessClick(accessInput, signal)
        } catch (e) {
          accessError = e
        }
        timings['click.uia-resolve'] = Math.round(performance.now() - accessStartedAt)
        if (accessResult?.uncertain || isUncertainInvocation(accessError))
          throw Error('UIA invocation outcome is uncertain, so nothing was repeated. Check the window before trying again.')
        if (accessError) {
          // Ambiguity and target changes are safety stops, not invites to
          // guess with OCR/cloud coordinates.
          if (isAmbiguousAccessError(accessError))
            throw Error('That target matches multiple controls. Be more specific — nothing was clicked.')
          if (isTargetChangedError(accessError)) throw accessError
          if (useCursor) p = cursorPoint
          else if (step.fallbackLocate) {
            p = await step.fallbackLocate(accessError)
            usedFallbackLocate = true
          } else throw accessError
        } else if (accessResult?.invoked) {
          timings['click.uia-invoke'] = timings['click.uia-resolve']
          timings['click.local-total'] = Math.round(performance.now() - dispatchStartedAt)
          const invokedPoint = accessResult.point
          if (!invokedPoint || !Number.isFinite(invokedPoint.x) || !Number.isFinite(invokedPoint.y))
            throw Error('Click outcome could not be verified at the target. Nothing was repeated.')
          accessCache.set(cacheKey, accessResult)
          const invokedDip = screen.screenToDipPoint({
            x: Math.round(invokedPoint.x),
            y: Math.round(invokedPoint.y)
          })
          spark({
            x: invokedDip.x,
            y: invokedDip.y,
            bounds: screen.getDisplayNearestPoint(invokedDip).bounds,
            action,
            phase: 'click',
            method: accessResult.method || 'uia'
          })
          const kind = 'Click'
          return kind + ' sent.'
        } else {
          p = accessResult?.point || null
          if (!p && useCursor) p = cursorPoint
          if (!p && step.fallbackLocate) {
            // The worker could not name a point (e.g. no element under the
            // pointer): only now may the authorized OCR/vision fallback run.
            p = await step.fallbackLocate(Error('No visible control with that label.'))
            usedFallbackLocate = true
          }
          if (p) accessCache.set(cacheKey, accessResult)
        }
        // If the window moved after resolution, re-resolve once in the
        // same worker instead of clicking stale coordinates.
        if (p && accessResult?.window?.rect && !usedFallbackLocate) {
          try {
            const nowRect = screen.dipToScreenRect(null, bounds(t.handle))
            const wr = accessResult.window.rect
            if (Math.abs(nowRect.x - wr.x) > 3 || Math.abs(nowRect.y - wr.y) > 3 ||
                Math.abs(nowRect.width - wr.width) > 3 || Math.abs(nowRect.height - wr.height) > 3) {
              const refreshed = await accessClick(accessInput, signal)
              if (refreshed?.uncertain || isUncertainInvocation(refreshed))
                throw Error('UIA invocation outcome is uncertain, so nothing was repeated. Check the window before trying again.')
              if (refreshed?.invoked) {
                timings['click.uia-invoke'] = timings['click.uia-resolve']
                timings['click.local-total'] = Math.round(performance.now() - dispatchStartedAt)
                const refreshedDip = screen.screenToDipPoint({
                  x: Math.round(refreshed.point.x),
                  y: Math.round(refreshed.point.y)
                })
                spark({
                  x: refreshedDip.x,
                  y: refreshedDip.y,
                  bounds: screen.getDisplayNearestPoint(refreshedDip).bounds,
                  action,
                  phase: 'click',
                  method: refreshed.method || 'uia'
                })
                accessCache.set(cacheKey, refreshed)
                return 'Click sent.'
              }
              if (!refreshed?.point) throw Error('The target changed before the click, so nothing was clicked.')
              accessResult = refreshed
              accessCache.set(cacheKey, refreshed)
              p = refreshed.point
            }
          } catch (e) {
            if (isUncertainInvocation(e)) throw e
            if (/target changed|no longer foreground/i.test(String(e?.message || ''))) throw e
            // A failed refresh leaves the original fresh point usable only
            // if the window identity check below still passes; otherwise
            // the shared check throws before any click.
          }
        }
      }
      check(t, signal)
      let point = { x: Math.round(p.x), y: Math.round(p.y) }
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw Error('No unique visible control.')
      let dip = screen.screenToDipPoint(point)
      let displayBounds = screen.getDisplayNearestPoint(dip).bounds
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
      // Re-verify a label-located target immediately before clicking: the
      // UI may have moved or rebuilt during the pointer move. A stale
      // point is never clicked blindly.
      if (action === 'click' && label && !useCursor && !hasCoords) {
        let fresh = null
        try {
          fresh = await ps('access', { ...t, op: 'find', label }, signal)
        } catch (e) {
          if (step.fallbackLocate) {
            fresh = await step.fallbackLocate(e)
          } else throw Error('The target “' + label + '” is no longer present, so nothing was clicked.')
        }
        if (!fresh || !Number.isFinite(fresh.x) || !Number.isFinite(fresh.y))
          throw Error('The target “' + label + '” is no longer present, so nothing was clicked.')
        point = { x: Math.round(fresh.x), y: Math.round(fresh.y) }
        dip = screen.screenToDipPoint(point)
        displayBounds = screen.getDisplayNearestPoint(dip).bounds
        check(t, signal)
      }
      if (action === 'click') {
        // Final identity + foreground verification immediately before the
        // click is sent: no await separates this check from SendInput.
        check(t, signal)
        const previous = useCursor ? null : input.cursorPos?.()
        const mouseStartedAt = performance.now()
        input.click(point, button, count)
        timings['click.mouse-dispatch'] = Math.round(performance.now() - mouseStartedAt)
        timings['click.local-total'] = Math.round(performance.now() - dispatchStartedAt)
        spark({
          x: dip.x,
          y: dip.y,
          bounds: displayBounds,
          action,
          phase: 'click'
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
  // Genuine process-liveness probe for completion watchers. Fail-safe: if
  // the process cannot be opened (e.g. elevated integrity level), report
  // alive rather than falsely signalling completion.
  function processAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false
    let handle = 0
    try {
      handle = open(0x1000, 0, pid) // PROCESS_QUERY_LIMITED_INFORMATION
    } catch {
      return true
    }
    if (!handle) return true
    try {
      const code = Buffer.alloc(4)
      if (!exitCodeFor(handle, code)) return true
      return code.readUInt32LE(0) === 259 // STILL_ACTIVE
    } catch {
      return true
    } finally {
      try { close(handle) } catch {}
    }
  }
  // Terminal shell integration: spawn a user-requested command as its own
  // process and return its pid, so completion is the genuine process-exit
  // signal (not inactivity heuristics in someone's terminal window).
  function spawnWatched(command) {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String(command)], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    child.unref()
    return child.pid
  }
  // Close a named app's window gracefully and verifiably:
  //  1. resolve the app's identity (catalog hint + exe aliases),
  //  2. enumerate all top-level windows and score matches (packaged apps
  //     hosted by ApplicationFrameHost.exe are matched by exact title),
  //  3. pick the intended window — a caller-supplied recently used handle,
  //     otherwise a unique top score; ties are refused, never guessed,
  //  4. re-verify the handle's identity immediately before posting,
  //  5. post WM_CLOSE to that handle only (never Alt+F4, never the
  //     foreground window, never TerminateProcess),
  //  6. verify that exact handle is destroyed; if it survives, it is most
  //     likely waiting for a save/confirm prompt — reported as such.
  async function closeApp(name, signal, preferredHandle = 0) {
    signal?.throwIfAborted()
    const q = normalize(name).replace(/\.exe$/, '')
    let hintExes = []
    try {
      if (!catalog.length) await scan()
      signal?.throwIfAborted()
      const item = catalog.length ? matchApp(catalog, name) : null
      if (item?.path) hintExes.push(path.basename(item.path))
    } catch {}
    const matches = resolveCloseTargets(enumerateWindows(), name, hintExes)
    if (!matches.length) throw Error(
      'I could not find a ' + name + ' window to close. Nothing was closed.')
    let chosen = preferredHandle ? matches.find(m => m.handle === preferredHandle) : null
    if (!chosen) {
      const top = matches[0].score
      const tied = matches.filter(m => m.score === top)
      if (tied.length !== 1) throw Error(
        'Several ' + name + ' windows are open (' + tied.slice(0, 3).map(m => '"' + (m.title || 'untitled') + '"')
          .join(', ') + '). Tell me which one to close. Nothing was closed.')
      chosen = tied[0]
    }
    signal?.throwIfAborted()
    const again = enumerateWindows().find(w => w.handle === chosen.handle)
    if (!again || again.pid !== chosen.pid ||
      !resolveCloseTargets([again], name, hintExes).length) throw Error(
      'The ' + name + ' window changed before I could close it. Nothing was closed — please try again.')
    if (!postMsg(chosen.handle, 0x0010, 0, 0)) throw Error(
      'Windows declined the close request for ' + name + '. Nothing was closed.')
    for (let i = 0; i < 20; i++) {
      await wait(100, null, { signal })
      if (!isWindow(chosen.handle)) return 'Closed ' + name + '.'
    }
    throw Error('The ' + name + ' window stayed open — it may be waiting for you to save or confirm.')
  }
  return {
    closeApp,
    spawnWatched,
    processAlive,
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
    ocr,
    ocrCapture,
    check,
    closeAccessWorker,
    invalidateAccessCache: () => accessCache.invalidate(),
    apps: () => catalog,
    clipboard
  }
}
module.exports = {
  desktop,
  resolveCloseTargets,
  windowMatchScore,
  closeExeNames,
  CLOSE_EXE_ALIASES,
  matchApp,
  knownApp,
  rankCandidates,
  candidateKind,
  candidatePriority,
  isShortcutPath,
  ps,
  psError,
  exe
}
