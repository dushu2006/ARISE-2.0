'use strict'
const {
  shortcut
} = require('./shortcuts')
const {
  binding,
  validChord
} = require('./catalog')
const sites = {
  youtube: 'https://www.youtube.com/',
  google: 'https://www.google.com/',
  chatgpt: 'https://chatgpt.com/',
  gemini: 'https://gemini.google.com/app',
  gmail: 'https://mail.google.com/',
  maps: 'https://maps.google.com/',
  github: 'https://github.com/',
  codechef: 'https://www.codechef.com/',
  deepseek: 'https://chat.deepseek.com/',
  grok: 'https://grok.com/',
  claude: 'https://claude.ai/',
  reddit: 'https://www.reddit.com/',
  linkedin: 'https://www.linkedin.com/',
  netflix: 'https://www.netflix.com/',
  drive: 'https://drive.google.com/',
  outlook: 'https://outlook.live.com/',
  calendar: 'https://calendar.google.com/',
  wikipedia: 'https://www.wikipedia.org/',
  stackoverflow: 'https://stackoverflow.com/',
  canva: 'https://www.canva.com/'
}
const settings = {
  settings: '',
  bluetooth: 'bluetooth',
  display: 'display',
  sound: 'sound',
  wifi: 'network-wifi',
  network: 'network',
  battery: 'batterysaver',
  notifications: 'notifications',
  apps: 'appsfeatures',
  camera: 'privacy-webcam',
  microphone: 'privacy-microphone',
  privacy: 'privacy',
  wallpaper: 'personalization-background',
  colors: 'colors',
  themes: 'themes',
  update: 'windowsupdate',
  mouse: 'mousetouchpad',
  keyboard: 'easeofaccess-keyboard',
  storage: 'storagesense',
  accounts: 'yourinfo',
  startup: 'startupapps',
  language: 'regionlanguage',
  date: 'dateandtime',
  printers: 'printers',
  accessibility: 'easeofaccess',
  focus: 'quiethours',
  about: 'about',
  taskbar: 'taskbar',
  activation: 'activation',
  power: 'powersleep'
}
const phrases = {
  'కిందికి స్క్రోల్ చేయి': 'scroll down',
  'పైకి స్క్రోల్ చేయి': 'scroll up',
  'కాలిక్యులేటర్ తెరువు': 'open calculator',
  'బ్రౌజర్ తెరువు': 'open browser',
  'మళ్ళీ చేయి': 'again',
  'malli chey': 'again',
  'inka tagginchu': 'smaller',
  'inka penchu': 'larger',
  'chupinchu': 'show answer',
  'ఆపు': 'stop'
}
const normalize = s => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
const parseCoords = text => {
  const cm = /^(-?\d{1,5})\s*(?:,\s*|\s+)(-?\d{1,5})$/.exec(text)
  if (!cm) return null
  const x = Number(cm[1]), y = Number(cm[2])
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 32767 || Math.abs(y) > 32767) return null
  return { x, y }
}

const direct = (action, value) => ({
  action,
  value
})
const duration = (n, unit) => Math.round(Number(n) * ({
  s: 1000,
  m: 60000,
  h: 3600000,
  d: 86400000
})[unit[0]])

const normChord = v => {
  let k = v.replace(/\s*(?:\+| plus )\s*/g, '+').replace(/\bcontrol\b/g, 'ctrl').replace(/\bwindows\b/g, 'meta').replace(/\badd\b/g, '=')
  while (/\b(ctrl|primary|alt|shift|meta)\s+(?=[a-z0-9=])/.test(k))
    k = k.replace(/\b(ctrl|primary|alt|shift|meta)\s+/g, '$1+')
  return k
}

function route(raw, scope = 'general', custom = {}) {
  let original = raw.trim().replace(/^(?:hey\s+)?arise\b[,\s]*/i, '').replace(
    /^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:please\s+)?/i, '')
  let s = normalize(original),
    m
  s = Object.hasOwn(phrases, s) ? phrases[s] : s
  s = s.replace(
    /^(.*?)(one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|sixty) (seconds?|minutes?|hours?)\b/,
    (_, start, n, unit) => start + ({
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
      fifteen: 15,
      twenty: 20,
      thirty: 30,
      sixty: 60
    })[n] + ' ' + unit)

  if (!s) return direct('hello')
  // Voice control is deliberately finer-grained than a single "stop":
  // speech mute (speaker only), microphone mute, stop-speaking, cancel the
  // current task and cancel-everything are different actions in runtime.
  if (/^(?:stop everything|cancel everything|(?:stop|cancel) all(?: tasks)?|abort everything)$/.test(s))
    return direct('cancel-all')
  if (/^(?:cancel|stop|abort) (?:(?:the|this) (?:current )?|current )?(?:task|it|that)$/.test(s))
    return direct('cancel-task', /\b(?:it|that)$/.test(s) ? 'it' : 'current')
  if (/^(?:stop|halt|cancel)$/.test(s)) return direct('stop')
  if (/^(?:mute|unmute) (?:the )?(?:mic|microphone)(?: muted)?$/.test(s))
    return direct(s.startsWith('mute') ? 'mic-mute' : 'mic-unmute')
  if (/^(?:stop speaking|stop talking)$/.test(s)) return direct('stop-speaking')
  if (/^(?:unmute|unmute voice|resume speaking|you can speak(?: again)?|speak again)$/.test(s))
    return direct('speech-unmute')
  if (/^(?:keep it running|leave it running|don't cancel(?: it)?|do not cancel(?: it)?)$/.test(s))
    return direct('control', 'keep-running')
  if (/^(?:mute|mute voice|be quiet|keep quiet|be silent|stay quiet|just stay quiet|silence|quiet)$/.test(s))
    return direct('speech-mute')
  if (
    /^(show (?:the |last )?(?:answer|response)|hide answer|open arise settings|clear history)$/
    .test(s)) return direct('control', s)
  if (/^(?:end|stop|close|turn off|disconnect|exit|quit) (?:the )?(?:voice|listening|live(?: voice| session)?|mic(?:rophone)?)$/.test(s))
    return direct('control', 'end voice')
  if ((m =
      /^(?:(?:okay|ok)[, ]+)?(?:again|repeat|do (?:it|that) again|once more|repeat that|try again)(?:,?\s+but\s+(?:now\s+)?(?:use|with)\s+(.+?))(?:\s+this time)?$/
      .exec(s))) return direct('repeat-modified', m[1])
  if (
    /^(?:(?:okay|ok)[, ]+)?(?:again|repeat|do (?:it|that) again|once more|repeat that|try again|a little more|more|even more)$/
    .test(s)) return direct('repeat')
  if ((m =
      /^(?:stay |be |keep |go )?(?:silent|quiet|mute|silence)(?: for)? (\d+(?:\.\d+)?) (seconds?|minutes?|hours?|days?)$/
      .exec(s))) return direct('quiet', duration(m[1], m[2]))
  if ((m =
      /^(?:remind me|tell me|notify me|check back|set (?:a )?timer)(?: in| after| for)? (\d+(?:\.\d+)?) (seconds?|minutes?|hours?|days?)(?: (?:to )?(.+))?$/
      .exec(s))) return direct('timer', {
    ms: duration(m[1], m[2]),
    note: m[3] || 'Your timer has finished.'
  })
  if ((m = /^(?:in|after) (\d+) (seconds?|minutes?|hours?) (.+)$/.exec(s))) return direct('delay', {
    ms: duration(m[1], m[2]),
    command: original.replace(/^(?:in|after)\s+\S+\s+(?:seconds?|minutes?|hours?)\s+/i, '')
  })
  if ((m = /^remind me to (.+) in (\d+) (seconds?|minutes?|hours?)$/.exec(s))) return direct('timer', {
    ms: duration(m[2], m[3]),
    note: m[1]
  })
  if ((m =
      /^(?:run|execute)\s+(.+?)(?:\s+in\s+(?:the\s+)?terminal)?\s+and\s+(?:tell|notify|inform)\s+me\s+when\s+(?:it|that)\s+finishes$/
      .exec(s))) return direct('watch-command', m[1])
  if ((m =
      /^bring back the (document|file|spreadsheet|presentation|drawing|code|window) i was (?:editing|working on|using)$/
      .exec(s))) return direct('refocus-last', m[1])
  if (/video i watched (?:yesterday|earlier|before|last (?:night|time|week))/.test(s) &&
    /\b(?:play|open|resume|reopen|show)\b/.test(s)) return direct('replay-video', s)
  if ((m =
      /^find (?:my )?(?:latest|most recent) ([a-z0-9+#.]+) project and open it in (.+)$/.exec(s)))
    return direct('open-project', {
      kind: m[1],
      app: m[2]
    })
  if (/^(?:watch |monitor |notify me when |tell me when |call me when |review when )/.test(s) &&
    !/^(?:watch|monitor) (?:my |the |this )?screen\b/.test(s)) return direct('watch', original)
  const key = binding(scope, s, custom)
  if (key === null) return direct('disabled', s)
  if (key === '@newchat') return direct('site', 'gemini')
  if (key) return direct('keys', key)
  if ((m = /^(?:turn on |enable |switch to |use )?(dark|light) mode$/.exec(s))) return direct('system', {
    op: 'theme',
    value: m[1]
  })
  if ((m=/^(increase|raise|decrease|lower|reduce|turn up|turn down) (?:the )?(?:screen |display )?brightness(?: (by|to)?\s*(\d{1,3})(?:%| percent)?)?$/.exec(s))) {
    const amount=Number(m[3]??10)
    return direct('system',m[2]==='to'?{op:'brightness',value:amount}:{op:'brightness',delta:/^(increase|raise|turn up)$/.test(m[1])?amount:-amount})
  }
  if ((m = /^(?:set )?brightness (?:to )?(\d{1,3})(?:%| percent)?$/.exec(s))) return direct('system', {
    op: 'brightness',
    value: +m[1]
  })
  if ((m = /^(?:check )?(storage|network)(?: status)?$/.exec(s))) return direct('system', {
    op: m[1]
  })
  if ((m = /^(?:fix|update|check|repair) (?:the )?shortcut (?:for )?(.+)$/.exec(s))) return direct('fix', m[1])
  if ((m = /^(?:play|put on) (.+?) on youtube$/.exec(s))) return direct('video', m[1])
  if ((m = /^(?:find|search) (.+?) videos? on youtube$/.exec(s))) return direct('search', { engine: 'youtube', query: m[1] })
  if ((m = /^play (.+?) videos?$/.exec(s))) return direct('video', m[1])
  if ((m = /^open (?:google )?chrome and (?:search for |search google for )(.+)$/.exec(s))) return direct(
    'chromeSearch', m[1])
  if (s === 'list files') return direct('list')
  if ((m = /^read file (.+)$/i.exec(original))) return direct('read', m[1])
  if ((m = /^(?:create|save|write) (?:a )?(note|document|pdf|spreadsheet) ([^:]+):\s*([\s\S]+)$/i.exec(original)))
    return direct(m[1].toLowerCase(), {
      name: m[2].trim(),
      text: m[3]
    })
  if ((m = /^(?:type|dictate) ([\s\S]+)$/i.exec(original))) return direct('type', m[1])
  if ((m =
      /^(?:send (?:a )?(?:whatsapp )?message (?:on whatsapp )?to |whatsapp |message )(.+?)(?: saying | that says |[:,] )([\s\S]+)$/i
      .exec(original))) return direct('message', {
    contact: m[1],
    text: m[2]
  })
  if ((m = /^(?:remember (?:that )?|save memory )(.+)$/i.exec(original))) return direct('remember', m[1])
  if ((m = /^(?:run (?:workflow|skill) |use skill )(.+)$/i.exec(original))) return direct('skill', m[1])
  if ((m = /^(?:research|look up|check the web for|search the web for|find online) (.+)$/i.exec(original)))
  return direct('research', m[1])
  // Local clipboard commands must never match the prefix of a vision request.
  if (/^(?:save (?:this|the) screenshot|capture (?:my |the )?screen and save)$/.test(s))
    return direct('screenshot', { save: true })
  if (/^(?:take (?:a )?(?:ss|screenshot)|screenshot|capture (?:my |the )?screen)$/.test(s))
    return direct('screenshot')
  if (/^(?:(?:tell me )?what (?:can|do) you see on (?:my |the |this )?screen|(?:describe|show me) (?:what's|what is) on (?:my |the |this )?screen|describe (?:my |the |this )?screen)(?: right now| now)?$/.test(s))
    return direct('vision', s)
  if ((m = /^((?:what(?:'s| is) on (?:my |the |this )?screen|(?:read|look at|watch|monitor|analy[sz]e) (?:my |the |this )?screen|screen))(?:[,: ]+(.+))?$/.exec(s)))
    return direct('vision', m[2] || (/^read\b/.test(m[1]) ? m[1] : 'Describe the visible window and any errors.'))
  if (/^(?:check )?(?:what|which) error\b.*\bscreen\b|error (?:is )?(?:showing|visible) (?:on|in) (?:my|the) screen/.test(s))
    return direct('vision', 'Explain the error visible on screen and how to solve it.')
  // Ordinal clicks inspect the current window's accessibility structure
  // and pick by position ("click the first result"), never by guessing a
  // control literally named "first result".
  if ((m = /^((?:double|right)[ -]click|click|press|point(?: to| at)?)(?: (?:on|at))? (?:the )?(first|second|third|fourth|fifth|last)(?: (result|item|link|entry|option|button|tab|control|element))?$/.exec(s))) {
    const verb = m[1].replace('double', 'double').startsWith('point') ? 'point' : 'click'
    const ordinal = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, last: -1 }[m[2]]
    const value = { ordinal, noun: m[3] || 'item' }
    if (m[1].startsWith('double')) value.count = 2
    if (m[1].startsWith('right')) value.button = 'right'
    return direct(verb, value)
  }
  // Pointer-context clicks ("click this button") act at the current
  // pointer position; the fast path resolves the control under the
  // pointer through accessibility before any mouse fallback.
  if ((m = /^((?:double|right)[ -]click|click)(?: (?:on|at))? (?:this|that|it)(?: (button|control|element|target))?$/.exec(s)) ||
      /^click (?:here|there|it|current (?:position|spot|cursor))$/.test(s)) {
    const verb = m?.[1] || 'click'
    const value = { cursor: true, button: verb.startsWith('right') ? 'right' : 'left', count: verb.startsWith('double') ? 2 : 1 }
    return direct('click', value)
  }
  if ((m = /^(double|right)[ -]click(?: (?:on |at )?(?:here|there|it|the target|current (?:position|spot|cursor)))?$/.exec(s)))
    return direct('click', {
      cursor: true,
      button: m[1] === 'right' ? 'right' : 'left',
      count: m[1] === 'double' ? 2 : 1
    })
  if ((m = /^(double|right)[ -]click(?: (?:on|at))? (?:the )?(.+)$/.exec(s))) {
    const coords = parseCoords(m[2])
    const opts = { button: m[1] === 'right' ? 'right' : 'left', count: m[1] === 'double' ? 2 : 1 }
    if (coords) return direct('click', { ...coords, ...opts })
    return direct('click', { label: m[2].replace(/^chat\s+/i, '').replace(/\s+(?:button|control|link|tab)$/i, ''), ...opts })
  }
  if ((m = /^(?:click(?: (?:on|at))?|point (?:to|at)) (?:the )?(-?\d{1,5}\s*(?:,\s*|\s+)-?\d{1,5})$/.exec(s))) {
    const coords = parseCoords(m[1])
    if (coords) return direct(s.startsWith('point') ? 'point' : 'click', coords)
  }
  if (/^click (?:here|there|it|current (?:position|spot|cursor))$/.test(s))
    return direct('click', { cursor: true, button: 'left', count: 1 })
  if ((m = /^(?:click(?: on)?|press (?:the )?button|point (?:to|at)) (?:the )?(.+)$/.exec(s))) return direct(s.startsWith(
    'point') ? 'point' : 'click', m[1].replace(/^chat\s+/i, '').replace(/\s+(?:button|control|link|tab)$/i, ''))
  if ((m = /^(?:open |launch )?(?:a )?new (chatgpt|gemini|claude|deepseek) chat$/.exec(s))) return direct('site',
    m[1])
  if ((m =
      /^(?:open (?:chrome|browser|youtube) and )?(?:search|find) (?:on )?(youtube|google|github|maps|wikipedia)(?: for)? (.+)$/
      .exec(s))) return direct('search', {
    engine: m[1],
    query: m[2]
  })
  if ((m =
      /^(?:open (?:chrome|browser) and )?search (?:for )?(.+?)(?: on (google|youtube|maps|github|wikipedia))?$/
      .exec(s))) return direct('search', {
    engine: m[2] || 'google',
    query: m[1]
  })
  if ((m = /^(?:chrome open chesi )?youtube lo (.+) search chey(?:i)?$/.exec(s))) return direct('search', {
    engine: 'youtube',
    query: m[1]
  })
  if ((m = /^(?:open|launch|go to) (.+?) in (?:the )?(?:existing |current )?(chrome|google chrome|browser)(?: window| tab)?$/.exec(s))) {
    const siteName = m[1].replace(/^(?:the |my )/, '')
    if (Object.hasOwn(sites, siteName)) return direct(m[2].includes('chrome') ? 'chromeSite' : 'site', siteName)
  }
  if ((m = /^(?:open|launch|go to) (.+?) in (?:a )?new tab$/.exec(s))) {
    const siteName = m[1].replace(/^(?:the |my )/, '')
    if (Object.hasOwn(sites, siteName)) return direct('site', siteName)
  }
  if ((m = /^open installed app (.+)$/i.exec(original))) return direct('open', m[1])
  // Outcome phrasings for the same intent: "get Chrome running",
  // "bring back the Chrome window", "open the browser I normally use".
  if ((m = /^(?:bring back|restore|bring up|show me again)(?: the| my)? (.+?)(?: window| app)?$/.exec(s))) {
    const name = m[1].replace(/^(?:the |my )/, '').replace(/ app$/, '')
    // "restore window" / "restore it" stay window operations, handled below.
    if (!['', 'window', 'it', 'this'].includes(name)) {
      if (Object.hasOwn(sites, name)) return direct('site', name)
      if (name === 'settings' || (name.endsWith(' settings') && Object.hasOwn(settings, name.slice(0, -9))))
        return direct('settings', name === 'settings' ? name : name.slice(0, -9))
      return direct('open', name)
    }
  }
  if ((m = /^(?:get|have) (.+?) (?:running|started|up)$/.exec(s))) {
    const name = m[1].replace(/^(?:the |my )/, '')
    if (Object.hasOwn(sites, name)) return direct('site', name)
    return direct('open', name)
  }
  if ((m = /^(?:open|start|launch) (.+)$/.exec(s)) && !
    /\b(?:and then|and search|then|and (?:open|play|go|type|click|send|write|find|do|make|set|close|run))\b/.test(
      m[1])) {
    const name = m[1].replace(/^(?:the |my )/, '').replace(/ app$/, '')
      .replace(/^(?:browser i normally use|my (?:usual|default) browser|(?:usual|default) browser)$/, 'browser')
      .replace(/^(?:latest\s+)?(?:python|javascript|js|java|node|web)?\s*project(?: in (vscode|visual studio code))?$/, (mm, ed) => ed ? 'project:' + ed : 'project')
    if (Object.hasOwn(sites, name)) return direct('site', name)
    if (name === 'settings' || (name.endsWith(' settings') && Object.hasOwn(settings, name.slice(0, -9))))
    return direct('settings', name === 'settings' ? name : name.slice(0, -9))
    return direct('open', name)
  }
  if ((m = /^(.+?) (?:open chey(?:i)?|తెరువు)$/.exec(s))) return direct('open', m[1])
  if ((m =
      /^(?:make (?:it|this|this window) (?:a little |a bit |even )?|resize (?:the )?window |a little |even )?(minimi[zs]e|maximi[zs]e|restore|smaller|bigger|larger|shrink|expand|snap left|snap right|center|centre|close)(?: (?:this|it|the|current))?(?: window)?(?: (?:by )?(\d{1,2})(?:%| percent))?$/
      .exec(s))) return direct('window', {
    op: m[1].replace('ise', 'ize').replace('centre', 'center'),
    percent: Number(m[2] || 12)
  })
  if (/^(?:switch (?:to )?(?:the )?(?:next )?window|alt[ -]tab)$/.test(s)) return direct('keys', 'alt+tab')
  if (/^(?:lock (?:my )?(?:pc|computer|laptop)|lock screen)$/.test(s)) return direct('keys', 'meta+l')
  if ((m = /^(?:close|quit|exit) (.+)$/.exec(s)) &&
    !/^(?:this|the|current|it)(?: window)?$/.test(m[1]) && !m[1].endsWith(' window')) {
    const app = m[1].trim().replace(/^(?:the|my) /, '').replace(/ app$/, '').trim()
    if (app && app !== 'app') return direct('close-app', app)
  }
  if (
    /^(?:time|date|what time is it|what is the date|system status|battery status|list apps|refresh apps|list tasks|list skills|what do you remember|what did i (?:say|ask)|check shortcuts)$/
    .test(s)) return direct('info', s)
  if ((m = /^press (.+)$/.exec(s))) {
    const key = normChord(m[1])
    if (validChord(key)) return direct('keys', key)
  }
  if (s.includes('+') && validChord(normChord(s))) return direct('keys', normChord(s))
  const quick = shortcut(s, 'win32')
  if (quick?.action === 'scroll') return direct('scroll', Math.min(3000, Math.max(-3000, quick.dy)))
  if (quick?.action === 'press') return direct('keys', quick.text)
  if (quick?.action === 'double_click') return direct('click', { cursor: true, button: 'left', count: 2 })
  if (quick?.action === 'right_click') return direct('click', { cursor: true, button: 'right', count: 1 })
  if ((m = /^go to (.+)$/.exec(s)) && Object.hasOwn(sites, m[1])) return direct('site', m[1])
  if (/\bon (?:my |the )?screen\b/.test(s) && /explain|read|describe|what|error/i.test(s)) return direct('vision', original)
  if (/^(?:how (?:do|can|to)|why|explain|what|where|who|when|do not|don't|never)\b/.test(s)) return direct(
    'answer', original)
  return direct('model', original)
}
const searchUrl = ({
  engine,
  query
}) => ({
  google: 'https://www.google.com/search?q=',
  youtube: 'https://www.youtube.com/results?search_query=',
  maps: 'https://www.google.com/maps/search/?api=1&query=',
  github: 'https://github.com/search?q=',
  wikipedia: 'https://en.wikipedia.org/w/index.php?search='
})[engine] + encodeURIComponent(query)
// "Do that again, but use Edge this time": swap the previously used
// app/browser token in the last goal for the replacement. Returns null
// when the goal contains no swappable token (caller must ask, not guess).
const REPEATABLE_APPS = ['chrome', 'edge', 'firefox', 'brave', 'opera', 'arc', 'vscode', 'code',
  'antigravity', 'notepad', 'calculator', 'paint', 'spotify', 'youtube']
function modifyRepeat(goal, replacement) {
  const rep = String(replacement || '').trim()
  if (!rep || !goal) return null
  if (REPEATABLE_APPS.some(a => a === rep.toLowerCase())) {
    // still fine: replacing a *different* app below
  }
  for (const app of REPEATABLE_APPS) {
    if (app === rep.toLowerCase()) continue
    const re = new RegExp('\\b' + app + '\\b', 'i')
    if (re.test(goal)) return goal.replace(re, rep)
  }
  return null
}

module.exports = {
  route,
  sites,
  settings,
  searchUrl,
  normalize,
  modifyRepeat
}
