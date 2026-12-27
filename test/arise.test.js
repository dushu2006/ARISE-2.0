const test = require('node:test')
const assert = require('node:assert/strict')
const {
  route
} = require('../app/router')
const {
  groups,
  validChord,
  binding,
  context
} = require('../app/catalog')
const {
  profile,
  parsePlan,
  complete
} = require('../app/ai')
const {
  matchApp
} = require('../app/windows')
const {
  Store
} = require('../app/store')
const {
  Runtime,
  observation
} = require('../app/runtime')
const {
  filename,
  csv,
  office
} = require('../app/files')
const {
  publicUrl
} = require('../app/research')
const {
  liveSetup
} = require('../app/voice')
const {
  createServer
} = require('node:http')
const {
  once
} = require('node:events')
const vault = {
  encryptString: s => Buffer.from(s),
  decryptString: b => b.toString()
}

function mock(t) {
  const store = new Store(':memory:', vault)
  t.after(() => store.close())
  const actions = [],
    answers = [],
    requests = []
  let target = {
    handle: 1,
    scope: 'vscode',
    title: 'Project',
    exe: 'Code.exe'
  }
  const rt = new Runtime({
    store,
    win: {
      target: () => target,
      dispatch: async (w, x) => {
        actions.push(x);
        return 'sent'
      },
      launch: async name => {
        actions.push(name);
        return 'Active window matches ' + name
      }
    },
    emit: (key, v) => {
      if (key === 'answer') answers.push(v)
    },
    ask: async detail => {
      requests.push(detail);
      return false
    }
  })
  return {
    rt,
    store,
    actions,
    answers,
    requests,
    change: () => target = {
      ...target,
      handle: 2
    }
  }
}
for (const [q, expected] of Object.entries({
    'ARISE, open Chrome': 'open',
    'take SS': 'screenshot',
    'take a screenshot': 'screenshot',
    'open Brave': 'open',
    'open Antigravity': 'open',
    'new Gemini chat': 'site',
    'new ChatGPT chat': 'site',
    'turn on light mode': 'system',
    'open chrome and search for physics': 'chromeSearch',
    'Chrome open chesi YouTube lo Telugu songs search chey': 'search',
    'మళ్ళీ చేయి': 'repeat',
    'కిందికి స్క్రోల్ చేయి': 'scroll',
    'Please make it a little smaller': 'window',
    'make it bigger': 'window',
    'Open VS Code': 'open',
    'Ctrl P': 'model',
    'remind me in 10 minutes to return': 'timer',
    'after 3 minutes check the response': 'delay',
    'type delete everything': 'type',
    'How do I open Chrome?': 'answer',
    'do not open Chrome': 'answer',
    'WhatsApp Nanda: See you there': 'message',
    'watch this response': 'watch',
    'send a WhatsApp message to Prashanth saying Hello': 'message',
    'why are you here?': 'answer',
    'open bluetooth settings': 'settings',
    'save note notes: One': 'note'
  })) test('Route ' + q, () => assert.equal(route(q).action, expected))
test('Each binding has a supported representation', () => {
  for (const [scope, items] of Object.entries(groups))
    for (const [phrase, k] of Object.entries(items)) {
      assert(k === '@newchat' || validChord(k), scope + '/' + phrase + ' ' + k)
      assert.equal(binding(scope, phrase), k)
    }
  assert.equal(binding('excel', 'save', {
    excel: {
      save: ''
    }
  }), null)
  assert.equal(binding('excel', 'save', {
    excel: {
      save: 'ctrl+x'
    }
  }), 'ctrl+x')
  assert.equal(context('Code.exe'), 'vscode')
  assert.equal(context('chrome.exe', 'ChatGPT - Browser'), 'chatgpt')
})
test('Dynamic plans reject partial output and unexpected tools', () => {
  assert.throws(() => parsePlan('{"steps":['));
  assert.throws(() => parsePlan('{"steps":[{}]}'))
  assert.deepEqual(parsePlan('{"steps":["open chrome"]}').steps, ['open chrome'])
})
test('Windows app identity and ambiguity', () => {
  const list = [{
    name: 'Google Chrome'
  }, {
    name: 'Dev suite 1'
  }, {
    name: 'Dev suite 2'
  }]
  assert.equal(matchApp(list, 'Chrome'), list[0])
  assert.throws(() => matchApp(list, 'dev'));
  assert(!matchApp(list, 'unknown'))
})
test('No repeat to another window', async t => {
  const {
    rt,
    change,
    actions
  } = mock(t)
  await rt.run('smaller');
  await rt.run('again')
  change();
  const msg = await rt.run('again')
  assert.equal(actions.length, 2);
  assert.match(msg, /target changed/i)
})
test('A compound action has a local path', async t => {
  const {
    rt,
    actions
  } = mock(t)
  await rt.run('open calculator then maximize')
  assert.equal(actions.length, 2)
  assert.equal(actions[1].action, 'window')
})
test('No automatic sends, including through skills', async t => {
  const {
    rt,
    actions,
    requests,
    store
  } = mock(t)
  store.learn('greet', ['whatsapp John: hello'], true)
  await rt.run('run skill greet')
  assert.equal(actions.length, 0);
  assert.equal(requests.length, 1)
  assert.match(requests[0], /John/)
})
test('Private profile secrets never reach public config', t => {
  const {
    store
  } = mock(t)
  const p = profile({
    provider: 'Gemini',
    model: 'model',
    keys: 'first\nsecond'
  })
  store.set('settings', {
    profiles: [p]
  });
  assert.equal(store.public().profiles[0].count, 2)
  assert.equal(store.public().profiles[0].keys, undefined)
  assert.throws(() => profile({
    provider: 'Custom',
    url: 'https://other.invalid/v1',
    model: 'x'
  }, p))
  assert.throws(() => profile({
    provider: 'Custom',
    url: 'http://other.invalid',
    model: 'x',
    keys: 'test'
  }))
})
test('Automatic workflow learning needs consistent successful traces', t => {
  const {
    store
  } = mock(t)
  store.learn('small', ['smaller'], false, true)
  assert.equal(store.skill('small').approved, 0)
  store.learn('small', ['smaller'], false, true)
  assert.equal(store.skill('small').approved, 1)
  store.learn('risk', ['type hello']);
  store.learn('risk', ['type hello'])
  assert.equal(store.skill('risk').approved, 0)
})
test('Timers and quiet mode are independent of model access', async t => {
  const {
    rt,
    store
  } = mock(t)
  await rt.run('stay silent for 10 minutes')
  assert(store.settings().quiet > Date.now() + 590000)
  await rt.run('remind me in 1 minute to check in')
  const [timer] = store.timers()
  assert.equal(timer.data.note, 'check in')
  store.db.exec('UPDATE timers SET due=0')
  await Promise.all([rt.tick(), rt.tick()])
  assert.equal(store.timers().length, 0)
  assert.equal(store.history().filter(r => r.body === 'check in').length, 1)
})
test('Generation must be observed before ready plus stable can count', () => {
  let frame = {
    busy: false,
    ready: true,
    text: 'initial'
  }
  let state = {
    busy: false,
    stable: 0,
    text: ''
  }
  for (let i = 0; i < 5; i++) state = observation(state, frame)
  assert.equal(state.finished, false)
  state = observation(state, {
    ...frame,
    busy: true
  })
  for (let i = 0; i < 3; i++) state = observation(state, {
    ...frame,
    text: 'done'
  })
  assert.equal(state.finished, true)
})
test('Safe filenames and literal spreadsheet cells', () => {
  for (const s of ['../foo', '..', 'D:\\bar', 'aux.txt', 'NUL', 'x:y']) assert.throws(() => filename(s))
  assert.deepEqual(csv('a,"x,y"\n1,2'), [
    ['a', 'x,y'],
    ['1', '2']
  ])
  assert.equal(office('title\n=1+1', true).readUInt32LE(0), 0x04034b50)
  assert.equal(office('A & B', false).readUInt32LE(0), 0x04034b50)
})
test('Research rejects local URLs and credentials', () => {
  for (const v of ['file:///foo', 'http://test.org', 'https://localhost', 'https://127.0.0.1',
      'https://x.internal', 'https://x:y@example.com'
    ]) assert(!publicUrl(v))
  assert(publicUrl('https://example.org/'))
})
test('Audio generation and tools enabled on live connection', () => {
  const {
    setup
  } = liveSetup({
    liveModel: 'gemini-4-live',
    liveVoice: 'Kore'
  })
  assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO'])
  assert.equal(setup.tools[0].functionDeclarations[0].name, 'operate')
})
test('Stream assembly plus retry on a second key', async t => {
  const events = []
  const server = createServer((req, res) => {
    events.push(req.headers.authorization)
    if (events.length === 1) {
      res.writeHead(429);
      res.end();
      return
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream'
    })
    for (const text of ['Hel', 'lo']) res.write('data: ' + JSON.stringify({
      choices: [{
        delta: {
          content: text
        }
      }]
    }) + '\n\n')
    res.end('data: [DONE]\n\n')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening');
  t.after(() => server.close())
  const p = profile({
    provider: 'Custom',
    url: 'http://127.0.0.1:' + server.address().port + '/v1',
    model: 'test',
    keys: 'a\nb'
  })
  const r = await complete({
    profiles: [p],
    localOnly: true
  }, [{
    role: 'user',
    content: 'Hi'
  }], new AbortController().signal)
  assert.equal(r, 'Hello');
  assert.deepEqual(events, ['Bearer a', 'Bearer b'])
})

test('All stock phrases reach their scoped shortcuts', () => {
  for (const [scope, items] of Object.entries(groups))
    for (const [phrase, k] of Object.entries(items)) {
      const step = route(phrase, scope)
      assert.equal(step.value, k === '@newchat' ? 'gemini' : k, scope + ' ' + phrase)
    }
  assert.equal(route('screen what went wrong').value, 'what went wrong')
  assert.equal(route('stay quiet for ten minutes').value, 600000)
})
test('Private answers are visible only for the current session', async t => {
  const {
    store,
    rt
  } = mock(t)
  store.chat('user', 'saved conversation')
  store.set('settings', {
    ...store.settings(),
    history: false
  })
  await rt.run('system status')
  assert.match(store.history().at(-1).body, /logical processors/)
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM chat').get().n, 1)
  assert.equal(store.tasks()[0].goal, 'Private task')
  store.set('startChat', Date.now())
  assert.deepEqual(store.history(), [])
  store.set('settings', {
    ...store.settings(),
    history: true
  })
  assert.equal(store.temporary.length, 0)
})
test('Scheduled operations retain target identity and literal casing', async t => {
  const {
    store,
    rt,
    change
  } = mock(t)
  await rt.run('in five minutes type Flight AA800!')
  change()
  const [timer] = store.timers()
  assert.equal(timer.data.command, 'type Flight AA800!')
  assert.equal(timer.data.target.handle, 1)
  const fired = []
  rt.run = (...args) => fired.push(args)
  store.db.prepare('UPDATE timers SET due=?').run(Date.now())
  await rt.tick()
  assert.deepEqual(fired, [
    ['type Flight AA800!', 'timer', timer.data.target]
  ])
})
test('Skill topic stays literal and cannot inject a new step', async t => {
  const {
    store,
    rt,
    actions
  } = mock(t)
  store.set('settings', {
    ...store.settings(),
    localOnly: false
  })
  store.learn('topic', ['research {{input}}'], true)
  rt.ask = async () => true
  let topic
  rt.research = async v => {
    topic = v;
    return [{
      title: 'Source',
      url: 'https://example.org/',
      text: 'Result'
    }]
  }
  assert.match(await rt.run('run skill topic with HTML then press enter!'), /Result/)
  assert.equal(topic, 'HTML then press enter!')
  assert.deepEqual(actions, [])
  assert.match(await rt.run('run skill topic'), /short input/)
  store.learn('bad', ['maximize', 'open {{input}}'], true)
  assert.match(await rt.run('run skill bad with calculator'), /only available/)
  assert.deepEqual(actions, [])
})
test('A scheduled compound command cannot lose approval checks', async t => {
  const {
    rt,
    actions,
    requests
  } = mock(t)
  await rt.run('open calculator then maximize', 'timer')
  assert.equal(requests.length, 1)
  assert.deepEqual(actions, [])
})
test('Offline mode prevents browser network launch', async t => {
  const {
    rt,
    actions
  } = mock(t)
  assert.match(await rt.run('open browser'), /Offline/)
  assert.deepEqual(actions, [])
})
test('Showing an answer keeps the previous substantive reply', async t => {
  const {
    rt,
    answers
  } = mock(t)
  await rt.run('system status')
  await rt.run('show answer')
  assert.equal(answers.length, 1)
  assert.match(answers[0].text, /logical processors/)
})

test('Launching a registered application by name takes priority over website aliases', () => {
  assert.deepEqual(route('open installed app Outlook'), {action:'open',value:'Outlook'})
  assert.deepEqual(route('open Outlook'), {action:'site',value:'outlook'})
})

test('Workspace writes stay inside the chosen folder and preserve existing files', async t => {
  const fs = require('node:fs/promises')
  const root = await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(), 'arise-fixture-'))
  t.after(() => fs.rm(root, {recursive:true,force:true}))
  const {rt} = mock(t)
  rt.root = root
  await rt.run('save note sample: Example text')
  await rt.run('save note sample: New text')
  assert.equal(await rt.run('read file sample.txt'), 'Example text')
  assert.match(await rt.run('read file ../outside.txt'), /single file name/)
  assert.deepEqual(await fs.readdir(root), ['sample.txt'])
})

function screenFixture(t) {
  const fixture = mock(t)
  const {rt, store, actions} = fixture
  const settings = {...store.settings(), vision: true, profiles: [
    profile({provider: 'Ollama', model: 'example-vision', vision: true})
  ]}
  store.set('settings', settings)
  rt.win.check = () => {}
  rt.win.capture = async () => {
    actions.push('capture')
    return {image: {toJPEG: () => Buffer.from('fixture')}}
  }
  rt.win.clipboard = {writeImage: () => actions.push('clipboard')}
  rt.chat = async (job, goal, plan, extra, options) => {
    assert.equal(options.image, Buffer.from('fixture').toString('base64'))
    actions.push('analyze')
    return 'Test image'
  }
  return {...fixture, settings}
}

function liveSession() {
  const controller = new AbortController()
  return {approved: false, signal: controller.signal, close: () => controller.abort()}
}

test('The reported screen question uses one vision request without a generic planner or prompt', async t => {
  const {rt, actions, requests} = screenFixture(t)
  for (const q of ['What can you see on the screen?', 'ARISE, what do you see on my screen right now?',
    'Describe my screen', 'Please tell me what can you see on this screen']) {
    assert.equal(await rt.run(q), 'Test image')
    assert.deepEqual(actions.splice(0), ['capture', 'analyze'])
  }
  assert.equal(requests.length, 0)
})

test('Screenshot is a local clipboard command. Screen prefixes never authorize unintended uploads', async t => {
  const {rt, actions, requests} = screenFixture(t)
  assert.match(await rt.run('screenshot'), /clipboard/)
  assert.deepEqual(actions, ['capture', 'clipboard'])
  assert.equal(requests.length, 0)
  for (const q of ['screensaver','screenshot settings','screening','What is a screen?',
    'Do not read the screen','How do I take a screenshot?', 'what is on my screensaver?']) {
    assert.notEqual(route(q).action, 'vision', q)
  }
})

test('Disabled vision and missing or offline-only profiles block review and capture', async t => {
  const {rt, store, actions, requests, settings} = screenFixture(t)
  const run = () => rt.run('screen what can you see on the screen', 'live', null, liveSession())
  store.set('settings', {...settings, vision:false, liveVision:true})
  assert.match(await run(), /Screen analysis is off/)
  store.set('settings', {...settings, profiles:[]})
  assert.match(await run(), /No eligible vision profile/)
  store.set('settings', {...settings, profiles:[profile({provider:'Gemini',model:'test',keys:'fake',vision:true})]})
  assert.match(await run(), /Offline mode/)
  assert.deepEqual(actions, [])
  assert.deepEqual(requests, [])
})

test('Live requires consent by default. Declining leaves the screen untouched', async t => {
  const {rt, actions, requests} = screenFixture(t)
  const label = 'screen what can you see on the screen'
  assert.match(await rt.run(label, 'live', null, liveSession()), /Declined/)
  assert.equal(requests.length, 1)
  assert.match(requests[0], /example-vision/)
  assert.match(requests[0], /Gemini Live/)
  assert.deepEqual(actions, [])
})

test('Live session permission expires and cannot transfer to a new session', async t => {
  const {rt, actions, requests} = screenFixture(t)
  const first = liveSession()
  rt.ask = async (detail, signal, session) => {
    requests.push(detail)
    if (session !== first) return false
    session.approved = true
    return true
  }
  const see = session => rt.run('screen describe this', 'live', null, session)
  assert.equal(await see(first), 'Test image')
  assert.equal(await see(first), 'Test image')
  assert.equal(requests.length, 1)
  first.close()
  assert.match(await see(first), /Stopped/)
  assert.match(await see(liveSession()), /Declined/)
  assert.equal(requests.length, 2)
  assert.deepEqual(actions, ['capture','analyze','capture','analyze'])
})

test('A Live opt-in is scoped to direct vision calls. Other actions still need review', async t => {
  const {rt, actions, requests, store, settings} = screenFixture(t)
  store.set('settings', {...settings, liveVision:true})
  const session = liveSession()
  assert.equal(await rt.run('screen read this', 'live', null, session), 'Test image')
  assert.equal(requests.length, 0)
  store.learn('look here', ['read my screen'], true)
  assert.match(await rt.run('run skill look here', 'live', null, session), /Declined/)
  assert.match(await rt.run('read my screen', 'timer'), /Declined/)
  assert.match(await rt.run('WhatsApp Alex: hello', 'live', null, session), /Declined/)
  assert.match(await rt.run('click Send', 'live', null, session), /Declined/)
  assert.match(await rt.run('read my screen', 'model'), /Declined/)
  assert.equal(requests.length, 5)
  assert.deepEqual(actions, ['capture','analyze'])
})

test('Ending voice during review blocks the pending capture', async t => {
  const {rt, actions} = screenFixture(t)
  const session = liveSession()
  rt.ask = async () => {
    session.close()
    return true
  }
  assert.match(await rt.run('screen review', 'live', null, session), /Stopped/)
  assert.deepEqual(actions, [])
})

test('Live Chrome launch and repeat use the exact recognized executable without a popup', async t => {
  const {rt, store, requests} = mock(t)
  const {knownApp} = require('../app/windows')
  const chrome = {name:'Google Chrome', known:true, path:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'}
  rt.win.resolveKnown = (q, manual) => knownApp([chrome], manual, q)
  let launched = 0
  rt.win.launch = async (q, manual, signal, url, selected) => {
    assert.equal(selected, chrome)
    assert.equal(url, undefined)
    launched++
    return 'Active window matches Google Chrome.'
  }
  await rt.run('open chrome','live')
  await rt.run('again','live')
  assert.equal(launched,2)
  assert.equal(requests.length,0)
  store.set('settings',{...store.settings(),quickLaunch:false})
  assert.match(await rt.run('open Google Chrome','live'), /Declined/)
  assert.equal(launched,2)
})

test('Quick launch does not cover aliases registered by users, fuzzy matches or automation', async t => {
  const {rt, store, requests, actions} = mock(t)
  const {knownApp} = require('../app/windows')
  const list = [{name:'Google Chrome',path:'chrome.exe',known:true},{name:'Custom',path:'custom.exe'}]
  rt.win.resolveKnown = (q, manual) => knownApp(list,manual,q)
  for(const q of ['open chrom','open custom','open chrome --flag']) await rt.run(q,'live')
  await rt.run('open chrome','timer')
  await rt.run('open chrome','model')
  store.learn('browser task',['open chrome'],true)
  await rt.run('run skill browser task','live')
  store.set('settings',{...store.settings(),manual:[{name:'Chrome',path:'custom.exe'}]})
  await rt.run('open chrome','live')
  assert.equal(requests.length,7)
  assert.deepEqual(actions,[])
})

test('Live Settings waits for the verified window before a queued wallpaper search',async t=>{
 const {rt,actions,requests}=mock(t)
 const opened=Promise.withResolvers()
 let current=rt.win.target()
 rt.win.target=()=>current
 rt.external=async url=>{
   assert.equal(url,'ms-settings:')
   await opened.promise
   current={exe:'SystemSettings.exe',pid:100,handle:22,title:'Settings'}
 }
 const a=rt.run('open settings','live')
 const b=rt.run('type wallpaper','live')
 assert.equal(actions.length,0)
 opened.resolve()
 assert.match(await a,/Settings is open/)
 assert.equal(await b,'sent')
 assert.equal(actions[0].settingsSearch,true)
 assert.equal(requests.length,0)
})
test('A failed Settings transition cannot redirect queued dictation',async t=>{
 const {rt,actions}=mock(t)
 rt.external=async()=>{throw Error('blocked')}
 const a=rt.run('open settings')
 const b=rt.run('type wallpaper')
 assert.match(await a,/blocked/)
 assert.match(await b,/Previous task/)
 assert.deepEqual(actions,[])
})
test('Brightness resolves locally and typing into other apps still requires review',async t=>{
 const {rt,requests}=mock(t)
 assert.deepEqual(route('increase the brightness').value,{op:'brightness',delta:10})
 assert.deepEqual(route('decrease brightness by 15%').value,{op:'brightness',delta:-15})
 assert.deepEqual(route('raise screen brightness to 60 percent').value,{op:'brightness',value:60})
 await rt.run('type wallpaper','live')
 assert.equal(requests.length,1)
})

test('autoActions skips confirmation for desktop actions while keeping message and timer review', async t => {
  const { rt, store, actions, requests } = mock(t)
  store.set('settings', { ...store.settings(), autoActions: true, localOnly: false })
  rt.external = async url => actions.push(url)
  assert.equal(await rt.run('type good morning'), 'sent')
  assert.equal(await rt.run('press enter', 'live'), 'sent')
  assert.equal(await rt.run('open google', 'live'), 'Sent the request to your default browser.')
  assert.equal(requests.length, 0)
  assert.match(await rt.run('WhatsApp Alex: hello', 'live'), /Declined/)
  assert.match(await rt.run('type delayed', 'timer'), /Declined/)
  assert.equal(requests.length, 2)
})

test('Action session permission avoids repeat prompts within a session without leaking to new Live sessions', async t => {
  const { rt, actions, requests } = mock(t)
  const first = liveSession()
  rt.ask = async (detail, signal, session) => {
    requests.push(detail)
    if (session?.allowAlways && firstActive) {
      session.approved = true
      return true
    }
    return false
  }
  let firstActive = true
  assert.equal(await rt.run('type hello', 'live', null, first), 'sent')
  assert.equal(await rt.run('press enter', 'live', null, first), 'sent')
  assert.equal(requests.length, 1)
  firstActive = false
  assert.match(await rt.run('type hello', 'live', null, liveSession()), /Declined/)
  assert.equal(requests.length, 2)
  assert.equal(actions.length, 2)
})

test('Typing followed by Enter works both queued and in sequences without false unsafe failure', async t => {
  const { rt, store, actions } = mock(t)
  store.set('settings', { ...store.settings(), autoActions: true })
  const a = rt.run('type penetration', 'live')
  const b = rt.run('press enter', 'live')
  assert.equal(await a, 'sent')
  assert.equal(await b, 'sent')
  store.learn('search box', ['type hello', 'press enter'], true)
  assert.equal(await rt.run('run skill search box'), 'sent\nsent')
  assert.equal(actions.length, 4)
})

test('Existing Chrome window receives sites and quickLaunch allows direct sites in Live voice', async t => {
  const { rt, store, requests } = mock(t)
  store.set('settings', { ...store.settings(), localOnly: false })
  const launched = []
  rt.win.hasWindow = exe => exe === 'chrome.exe'
  rt.win.launch = async (name, manual, signal, url) => {
    launched.push({ name, url })
    return 'Opened in Google Chrome.'
  }
  assert.equal(await rt.run('open google', 'live'), 'Opened in Google Chrome.')
  assert.equal(await rt.run('open youtube in the existing chrome window', 'live'), 'Opened in Google Chrome.')
  assert.deepEqual(launched, [
    { name: 'chrome', url: 'https://www.google.com/' },
    { name: 'chrome', url: 'https://www.youtube.com/' }
  ])
  assert.equal(requests.length, 0)
})

test('Voice end phrases and spaced or + shortcuts route cleanly', () => {
  assert.deepEqual(route('end the voice'), { action: 'control', value: 'end voice' })
  assert.deepEqual(route('stop listening'), { action: 'control', value: 'end voice' })
  assert.deepEqual(route('press ctrl a'), { action: 'keys', value: 'ctrl+a' })
  assert.deepEqual(route('ctrl+a'), { action: 'keys', value: 'ctrl+a' })
  assert.deepEqual(route('press ctrl+add'), { action: 'keys', value: 'ctrl+=' })
  assert.deepEqual(route('click on chat Nanna'), { action: 'click', value: 'nanna' })
  assert.deepEqual(route('watch my screen'), { action: 'vision', value: 'Describe the visible window and any errors.' })
  assert.deepEqual(route('watch this response'), { action: 'watch', value: 'watch this response' })
  assert.deepEqual(route('open google in existing chrome window'), { action: 'chromeSite', value: 'google' })
  const { setup } = liveSetup({ liveModel: 'gemini-4-live', liveVoice: 'Kore', mode: 'Professional' })
  const instr = setup.systemInstruction.parts[0].text
  assert.match(instr, /press ctrl\+a/i)
  assert.match(instr, /end voice/i)
})

test('AI complete handles array content, non-SSE JSON, error payloads, and empty-stream fallback', async t => {
  let mode = 'empty-stream'
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', c => body += c)
    req.on('end', () => {
      const parsed = JSON.parse(body)
      if (mode === 'empty-stream') {
        if (parsed.stream) {
          if (mode === 'http-503') {
        res.writeHead(503, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Model is scaling up, retry in 10s' } }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
          res.end('data: {"choices":[{"delta":{}}]}\n\ndata: [DONE]\n\n')
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: 'Visible notepad' }] } }] }))
        return
      }
      if (mode === 'plain-json') {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        res.end(JSON.stringify({ choices: [{ message: { content: 'Plain JSON answer' } }] }))
        return
      }
      if (mode === 'http-503') {
        res.writeHead(503, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Model is scaling up, retry in 10s' } }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end('data: {"error":{"message":"Vision unsupported for this model"}}\n\n')
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const p = profile({
    provider: 'Custom',
    url: 'http://127.0.0.1:' + server.address().port + '/v1',
    model: 'vision-test',
    vision: true
  })
  const s = { profiles: [p], localOnly: true }
  const msg = [{ role: 'user', content: 'Describe screen' }]
  assert.equal(await complete(s, msg, new AbortController().signal, { image: 'ZmFrZQ==' }), 'Visible notepad')
  mode = 'plain-json'
  assert.equal(await complete(s, msg, new AbortController().signal), 'Plain JSON answer')
  mode = 'sse-error'
  await assert.rejects(complete(s, msg, new AbortController().signal), /Vision unsupported for this model/)
  mode = 'http-503'
  await assert.rejects(complete(s, msg, new AbortController().signal), /HTTP 503: Model is scaling up/)
})

test('PowerShell CLIXML stderr errors decode to readable messages', () => {
  const { psError } = require('../app/windows')
  const clixml = '#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04">' +
    '<S S="Error">No visible control with that label._x000D__x000A_At line:1 char:1</S></Objs>'
  assert.equal(psError(clixml), 'No visible control with that label.')
})

test('Click vision fallback locates inside target window bounds and rejects outside points', async t => {
  const { rt, store } = mock(t)
  store.set('settings', {
    ...store.settings(),
    vision: true,
    autoActions: true,
    profiles: [profile({ provider: 'Ollama', model: 'vision-test', vision: true })]
  })
  rt.win.capture = async () => ({
    bounds: { x: 0, y: 0, width: 1000, height: 1000 },
    image: { toJPEG: () => Buffer.from('img') }
  })
  rt.win.bounds = () => ({ x: 100, y: 100, width: 500, height: 500 })
  rt.win.toScreenPoint = p => ({ x: p.x * 2, y: p.y * 2 })
  let reply = '{"found":true,"x":300,"y":400}'
  rt.chat = async () => reply
  let located
  rt.win.dispatch = async (_t, step) => {
    located = await step.fallbackLocate(Error('No visible control with that label.'))
    return 'Click sent.'
  }
  assert.equal(await rt.run('click Mummy'), 'Click sent.')
  assert.deepEqual(located, { x: 600, y: 800 })
  reply = '{"found":true,"x":900,"y":900}'
  assert.match(await rt.run('click Outside'), /No visible control/)
})

test('Coordinate, double-click, and right-click commands route and skip vision fallback', async t => {
  assert.deepEqual(route('click 0,0'), { action: 'click', value: { x: 0, y: 0 } })
  assert.deepEqual(route('click at 120, 340'), { action: 'click', value: { x: 120, y: 340 } })
  assert.deepEqual(route('click -10 20'), { action: 'click', value: { x: -10, y: 20 } })
  assert.deepEqual(route('point to 10,20'), { action: 'point', value: { x: 10, y: 20 } })
  assert.deepEqual(route('click here'), { action: 'click', value: { cursor: true, button: 'left', count: 1 } })
  assert.deepEqual(route('double click'), { action: 'click', value: { cursor: true, button: 'left', count: 2 } })
  assert.deepEqual(route('double click on it'), { action: 'click', value: { cursor: true, button: 'left', count: 2 } })
  assert.deepEqual(route('right click'), { action: 'click', value: { cursor: true, button: 'right', count: 1 } })
  assert.deepEqual(route('right click 50,60'), { action: 'click', value: { x: 50, y: 60, button: 'right', count: 1 } })
  assert.deepEqual(route('double click Save'), { action: 'click', value: { label: 'save', button: 'left', count: 2 } })
  assert.deepEqual(route('right click chat Nanna'), { action: 'click', value: { label: 'nanna', button: 'right', count: 1 } })

  const { rt, store } = mock(t)
  store.set('settings', {
    ...store.settings(),
    vision: true,
    autoActions: true,
    profiles: [profile({ provider: 'Ollama', model: 'vision-test', vision: true })]
  })
  let captured = 0
  rt.win.capture = async () => { captured++; throw Error('Should not capture') }
  rt.win.bounds = () => ({ x: 0, y: 0, width: 1000, height: 1000 })
  rt.win.toScreenPoint = p => p
  const seen = []
  rt.win.dispatch = async (_t, step) => {
    seen.push({ value: step.value, hasFallback: typeof step.fallbackLocate === 'function' })
    return 'Click sent.'
  }
  assert.equal(await rt.run('click 0,0'), 'Click sent.')
  assert.equal(await rt.run('double click'), 'Click sent.')
  assert.equal(await rt.run('right click'), 'Click sent.')
  assert.equal(await rt.run('right click Mummy'), 'Click sent.')
  assert.equal(captured, 0)
  assert.deepEqual(seen, [
    { value: { x: 0, y: 0 }, hasFallback: false },
    { value: { cursor: true, button: 'left', count: 2 }, hasFallback: false },
    { value: { cursor: true, button: 'right', count: 1 }, hasFallback: false },
    { value: { label: 'mummy', button: 'right', count: 1 }, hasFallback: true }
  ])
})
