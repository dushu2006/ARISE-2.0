'use strict'
const {
  profile,
  local
} = require('./ai')

// Never follow a response-provided URL with an API credential.
async function discover(input, old, offline, get = fetch) {
  const p = profile({
    ...input,
    model: 'catalog'
  }, old)
  if (offline && !local(p.url)) throw Error('Disable Offline mode in Settings to fetch online models.')
  const gemini = p.provider === 'Gemini'
  const ids = new Set()
  let failed = 0
  for (const key of new Set(p.keys.length ? p.keys : [''])) {
    try {
      const headers = key ? (gemini ? {
        'x-goog-api-key': key
      } : {
        Authorization: 'Bearer ' + key
      }) : {}
      const signal = AbortSignal.timeout(15000)
      const tokens = new Set()
      let token = ''
      do {
        if (tokens.has(token) || tokens.size >= 100) throw Error()
        tokens.add(token)
        const url = new URL(gemini ? 'https://generativelanguage.googleapis.com/v1beta/models' : p.url +
          '/models')
        if (gemini) url.searchParams.set('pageSize', '1000')
        if (token) url.searchParams.set(gemini ? 'pageToken' : 'after', token)
        const res = await get(url, {
          headers,
          signal,
          redirect: 'error'
        })
        if (!res.ok) throw Error()
        const data = await res.json()
        const items = gemini ? data.models : data.data
        if (!Array.isArray(items)) throw Error()
        for (const item of items) {
          const id = gemini ? item.name?.replace(/^models\//, '') : item.id
          if (typeof id === 'string' && id.trim() && id.length <= 180) ids.add(id.trim())
        }
        token = gemini ? data.nextPageToken : data.has_more ? (data.last_id || items.at(-1)?.id) : ''
      } while (token)
    } catch {
      failed++
    }
  }
  if (!ids.size) throw Error('No models returned. Check the key and API base or enter an ID manually.')
  return {
    models: [...ids].sort(),
    failed
  }
}
module.exports = {
  discover
}

async function speech(s, input, get = fetch) {
  const p = s.profiles.find(x => x.id === s.realtimeProfile)
  if (!p || s.modelMode !== 'speech' || (s.localOnly && !local(p.url)) || !s.talk || s.speechMuted || s.quiet > Date.now())
  throw Error('Speech disabled.')
  // Speech synthesis has its own breaker (capability 'speech-synthesis'),
  // keyed by the speech model actually requested, using credential 0 (the
  // first key, as documented). Vision/chat health never affects it.
  const { breakers } = require('./ai')
  const breakerProfile = { ...p, model: s.realtimeModel }
  const breaker = breakers.forProfile(breakerProfile, 'speech-synthesis', 0)
  if (!breaker.acquire()) throw Error('Provider speech is temporarily unavailable (circuit breaker open).')
  const headers = {
    'Content-Type': 'application/json'
  }
  if (p.keys[0]) headers.Authorization = 'Bearer ' + p.keys[0]
  let recorded = false
  try {
    const res = await get(p.url + '/audio/speech', {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        model: s.realtimeModel,
        voice: s.realtimeVoice,
        input: String(input).slice(0, 1000),
        response_format: 'wav'
      })
    })
    if (!res.ok) {
      breaker.recordFailure()
      recorded = true
      throw Error('Speech service rejected the request.')
    }
    const chunks = []
    let length = 0
    for await (const chunk of res.body) {
      length += chunk.length
      if (length > 8e6) throw Error('Speech response too large.')
      chunks.push(chunk)
    }
    breaker.recordSuccess()
    return Buffer.concat(chunks)
  } catch (e) {
    if (!recorded) breaker.recordFailure()
    throw e
  }
}
module.exports.speech = speech
