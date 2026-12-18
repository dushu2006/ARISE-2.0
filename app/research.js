'use strict'
const {
  isIP
} = require('node:net')
const {
  setTimeout: wait
} = require('node:timers/promises')

function publicUrl(value) {
  try {
    const u = new URL(value)
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && u.hostname.includes('.') && !isIP(u
      .hostname) && !u.hostname.includes(':') && !/(?:^|\.)(?:home|local|internal|localhost|lan)\.?$/i.test(u
      .hostname)
  } catch {
    return false
  }
}

function browser({
  BrowserWindow,
  session
}) {
  const s = session.fromPartition('arise-search')
  s.setPermissionCheckHandler(() => false)
  s.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  s.on('will-download', e => e.preventDefault())
  s.webRequest.onBeforeRequest((d, cb) => cb({
    cancel: !publicUrl(d.url) || !['mainFrame', 'xhr', 'script', 'stylesheet'].includes(d.resourceType)
  }))
  async function visit(url, script, signal) {
    if (!publicUrl(url)) throw Error('Use a public HTTPS page.')
    signal.throwIfAborted()
    const w = new BrowserWindow({
      show: false,
      webPreferences: {
        session: s,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false
      }
    })
    const close = () => {
      if (!w.isDestroyed()) w.destroy()
    }
    w.webContents.setWindowOpenHandler(() => ({
      action: 'deny'
    }))
    w.webContents.on('will-navigate', e => e.preventDefault())
    w.webContents.setAudioMuted(true)
    signal.addEventListener('abort', close, {
      once: true
    })
    const timer = setTimeout(close, 14000)
    try {
      await w.loadURL(url)
      await wait(350, null, {
        signal
      })
      return await w.webContents.executeJavaScript(script)
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', close);
      close()
    }
  }
  const extract =
    "(document.querySelector('article,main,[role=main]')||document.body).innerText.replace(/\\s+/g,' ').slice(0,7000)"
  async function video(query, signal) {
    const link = await visit('https://www.youtube.com/results?search_query=' + encodeURIComponent(query),
      "new Promise(resolve=>{let tries=0;const timer=setInterval(()=>{const a=document.querySelector('ytd-video-renderer a#video-title[href*=watch]');if(a||++tries>15){clearInterval(timer);resolve(a?.href)}},300)})",
      signal)
    if (!link || !link.startsWith('https://www.youtube.com/watch?')) throw Error(
      'No playable result found. Try search YouTube for ' + query)
    return link
  }
  async function research(topic, signal, phrase) {
    const direct = publicUrl(topic)
    let links = direct ? [{
      url: topic,
      title: new URL(topic).hostname
    }] : []
    for (const engine of ['https://html.duckduckgo.com/html/?q=', 'https://www.google.com/search?q=']) {
      if (links.length) break
      try {
        const results = await visit(engine + encodeURIComponent(topic),
          "[...document.querySelectorAll('a.result__a, a:has(h3)')].map(a=>{const u=new URL(a.href);return {title:a.innerText.slice(0,180),url:u.searchParams.get('uddg')||u.searchParams.get('q')||u.href}}).slice(0,12)",
          signal)
        links = results.filter((x, i) => publicUrl(x.url) && results.findIndex(l => l.url === x.url) === i)
          .slice(0, 4)
      } catch {
        signal.throwIfAborted()
      }
    }
    if (!links.length) throw Error('No accessible search results. Try “search Google for ' + topic.slice(0,
      80) + '” or research a direct HTTPS link.')
    const pages = await Promise.all(links.map(async l => {
      try {
        return {
          ...l,
          text: await visit(l.url, phrase ?
            "(()=>{const s=document.body.innerText;const i=Math.max(0,s.toLowerCase().indexOf(" + JSON
            .stringify(phrase) + "));return s.slice(Math.max(0,i-2400),i+6000)})()" : extract, signal)
        }
      } catch {
        return null
      }
    }))
    signal.throwIfAborted()
    const readable = pages.filter(p => p && p.text.length > 80 && !
      /verify you are human|enable javascript to continue|checking your browser/i.test(p.text))
    if (!readable.length) throw Error('The pages were blocked or unreadable. I cannot verify an answer.')
    return readable
  }
  research.video = video
  return research
}
module.exports = {
  publicUrl,
  browser
}
