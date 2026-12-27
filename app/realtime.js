'use strict'
const {
  WebSocket
} = require('ws')
const {
  local
} = require('./ai')

function realtime(v, s, id, setup, Socket = WebSocket) {
  const profile = s.profiles.find(p => p.id === s.realtimeProfile)
  if (!profile || !s.realtimeModel || !s.realtimeVoice || s.localOnly && !local(profile.url))
    return v.fail('Check your Realtime profile, model, voice and Offline mode.')
  const url = new URL(profile.url + '/realtime')
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('model', s.realtimeModel)
  const key = profile.keys[0]
  const controller = v.liveController = new AbortController()
  const session = {
    signal: controller.signal,
    provider: profile.provider,
    realtime: true,
    approved: false
  }
  const current = () => v.epoch === id && !session.signal.aborted
  const fail = () => {
    if (current()) v.fail(
      'Realtime connection failed. Check the API base, first key, voice and model. This requires OpenAI Realtime WebSocket support.'
      )
  }
  v.state('connecting')
  let ws
  try {
    ws = v.ws = new Socket(url, {
      headers: key ? {
        Authorization: 'Bearer ' + key
      } : {},
      handshakeTimeout: 12000
    })
  } catch {
    return fail()
  }
  const send = data => {
    if (current()) v.transmit(data)
  }
  const format = {
    type: 'audio/pcm',
    rate: 24000
  }
  const tools = [{
    type: 'function',
    name: 'operate',
    description: setup.tools[0].functionDeclarations[0].description,
    parameters: {
      type: 'object',
      properties: {
        request: {
          type: 'string'
        }
      },
      required: ['request']
    }
  }]
  ws.on('error', fail)
  ws.on('close', fail)
  v.deadline = setTimeout(fail, 18000)
  ws.on('open', () => send({
    type: 'session.update',
    session: {
      type: 'realtime',
      instructions: setup.systemInstruction.parts[0].text,
      output_modalities: ['audio'],
      tools,
      tool_choice: 'auto',
      audio: {
        input: {
          format,
          turn_detection: {
            type: 'server_vad'
          }
        },
        output: {
          format,
          voice: s.realtimeVoice
        }
      }
    }
  }))
  const seen = new Set()
  const pendingCalls = new Map()
  let busy = false,
    pending = 0,
    needsResponse = false,
    reply = '',
    listening = false
  const respond = () => {
    if (needsResponse && !busy && !pending && !listening) {
      needsResponse = false;
      busy = true;
      send({
        type: 'response.create'
      })
    }
  }
  ws.on('message', raw => {
    if (!current()) return
    let e
    try {
      e = JSON.parse(raw)
    } catch {
      return fail()
    }
    switch (e?.type) {
      case 'error':
        return fail()
      case 'session.updated':
        if (v.ready) return
        clearTimeout(v.deadline)
        v.ready = true;
        v.state('live')
        v.send('capture', {
          mode: 'live',
          sampleRate: 24000,
          microphone: s.microphone,
          sensitivity: s.micSensitivity,
          id
        })
        v.deadline = setTimeout(() => v.idle(), 900000)
        break
      case 'input_audio_buffer.speech_started':
        listening = true;
        v.send('audioInterrupt');
        break
      case 'input_audio_buffer.speech_stopped':
        listening = false;
        break
      case 'response.created':
        busy = true;
        reply = '';
        break
      case 'response.audio.delta':
      case 'response.output_audio.delta':
        if (s.talk && v.store.settings().quiet < Date.now() && typeof e.delta === 'string') v.send('pcm', e
          .delta)
        break
      case 'response.audio_transcript.delta':
      case 'response.output_audio_transcript.delta':
        reply += e.delta;
        v.send('partial', {
          id: 'live',
          text: reply
        });
        break
      case 'response.function_call_arguments.done': {
        if (!e.call_id || seen.has(e.call_id)) return
        seen.add(e.call_id)
        let request
        try {
          request = JSON.parse(e.arguments).request
        } catch {}
        pending++
        const valid = e.name === 'operate' && typeof request === 'string' && request.trim()
        const key = valid ? request.trim().toLowerCase() : null
        let operation = key && pendingCalls.get(key)
        if (!operation) {
          operation = valid ? v.run(request, 'live', session) : Promise.resolve('Invalid Windows request.')
          if (key) {
            pendingCalls.set(key, operation)
            const clear = () => pendingCalls.delete(key)
            Promise.resolve(operation).then(clear, clear)
          }
        }
        Promise.resolve(operation).then(result => {
          if (!current()) return
          send({
            type: 'conversation.item.create',
            item: {
              type: 'function_call_output',
              call_id: e.call_id,
              output: JSON.stringify({
                result: String(result).slice(0, 4000)
              })
            }
          })
          pending--;
          needsResponse = true;
          respond()
        }).catch(fail)
        break
      }
      case 'response.done':
        busy = false
        if (e.response?.status === 'failed') return fail()
        if (reply.trim() && e.response?.status !== 'cancelled') {
          v.store.chat('assistant', reply);
          v.send('liveAnswer', reply);
          v.send('update')
        }
        reply = '';
        respond();
        break
    }
  })
}
module.exports = {
  realtime
}
