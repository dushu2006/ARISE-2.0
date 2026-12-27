'use strict'
// Queue only completed sentences while a short direct answer is streaming.
// Use the final text to recover tokens that were batched or skipped between frames.
function sentenceStream(say) {
  const offsets = new Map()

  function update(id, text, final = false) {
    const value = text.trimStart()
    const previous = offsets.get(id) || ''
    const start = value.startsWith(previous) ? previous.length : 0
    if (final) offsets.delete(id)
    const remaining = value.slice(start, 3500)
    if (!remaining) return
    let cut = final ? remaining.length : 0
    if (!final) {
      for (const m of remaining.matchAll(/[.!?]["’”)]?(?=\s)/g)) {
        if (m.index >= 16) cut = m.index + m[0].length
      }
    }
    if (!cut) return
    if (!final) offsets.set(id, value.slice(0, start + cut))
    const phrase = remaining.slice(0, cut).trim()
    if (phrase) say(phrase)
  }
  return {
    update,
    drop: id => offsets.delete(id)
  }
}

// 16 kHz mono frames. Require sustained energy and keep a short lead-in.
// `sensitivity` (Settings, 0.5..2) scales the voicing threshold: higher
// values demand louder speech (noisier rooms), lower values hear quieter
// voices (at the cost of more false triggers).
function speechGate(silence=22400, sensitivity=1) {
  const scale = Number.isFinite(sensitivity) ? Math.min(2, Math.max(.5, sensitivity)) : 1
  let floor = .001,
    voiced = 0,
    quiet = 0,
    total = 0,
    started = false
  return (rms, n) => {
    total += n
    const active = rms > Math.max(.003, Math.min(.028, floor * 2.6)) * scale
    if (!started && !active) floor += .12 * (rms - floor)
    if (active) {
      voiced += n
      quiet = 0
      if (voiced >= 2400) started = true
    } else {
      quiet += n
      if (quiet > 1600) voiced = 0
    }
    if (!started && total >= 240000) return 'silent'
    if (started && quiet >= silence) return 'done'
    if (total >= 2880000) return 'limit'
    return started ? 'speech' : 'waiting'
  }
}

// Echo-aware barge-in decision for live capture while audio is playing.
// The speaker's own output leaks into the microphone at a roughly steady
// level (the adaptive floor). User speech is markedly louder and sustained:
// pass it through to the provider's VAD only after `need` consecutive loud
// frames, so ARISE can hear interruptions without hearing itself.
function bargeDecision(rms, state, need = 3) {
  state.floor = Math.max(.002, Math.min(.06, state.floor))
  if (rms > state.floor) state.floor += .04 * (rms - state.floor)
  const threshold = Math.max(.018, state.floor * 2.8)
  state.run = rms > threshold ? state.run + 1 : 0
  return { pass: state.run >= need, threshold, run: state.run }
}
function bargeState() {
  return { floor: .004, run: 0 }
}
// Spoken-output dedupe: the identical sentence sent to TTS again within a
// few seconds is a repeated delivery (same answer re-announced), not a new
// thing to say. Genuinely repeated answers arrive after the window or with
// different wording.
function isRepeatedSpeech(lastKey, lastAt, key, now, windowMs = 5000) {
  return !!key && key === lastKey && now - lastAt < windowMs
}

// Ordered, cancellable playback segments. One controller instance owns
// every audible segment (local TTS, provider TTS, Live PCM) so engines can
// never compete: segments play strictly in enqueue order via pump(), and
// interrupt() bumps the generation, stops every active source instantly,
// and drops every queued segment — nothing superseded can sound afterwards.
function PlaybackController() {
  let generation = 0,
    seq = 0,
    pumping = false
  const active = new Map(),
    queue = []
  const dropStale = () => {
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].generation !== generation) {
        const dropped = queue.splice(i, 1)[0]
        dropped.state = 'cancelled'
        dropped.onend?.('cancelled')
      }
    }
  }
  return {
    get generation() {
      return generation
    },
    enqueue(segment) {
      const seg = {
        id: segment.id || 'seg-' + (++seq),
        generation,
        play: segment.play,
        onend: segment.onend,
        state: 'queued'
      }
      queue.push(seg)
      return seg
    },
    async pump() {
      if (pumping) return
      pumping = true
      try {
        while (queue.length) {
          dropStale()
          const seg = queue[0]
          if (!seg) break
          seg.state = 'playing'
          active.set(seg.id, seg)
          try {
            await seg.play(() => seg.generation !== generation)
          } catch {}
          active.delete(seg.id)
          if (queue[0] === seg) queue.shift()
          const stale = seg.generation !== generation
          seg.state = stale ? 'cancelled' : 'done'
          seg.onend?.(seg.state)
          dropStale()
        }
      } finally {
        pumping = false
      }
    },
    // Register an already-playing source (scheduled PCM, provider node,
    // speechSynthesis utterance) so interrupt() can stop it instantly.
    register(stop, id) {
      const seg = { id: id || 'seg-' + (++seq), generation, stop, state: 'active' }
      active.set(seg.id, seg)
      return seg
    },
    release(seg) {
      if (seg && active.get(seg.id) === seg) active.delete(seg.id)
    },
    interrupt(reason) {
      generation++
      const stops = [...active.values()]
      const wasPlaying = new Set(stops.map(s => s.id))
      for (const seg of stops) {
        try {
          seg.stop?.()
        } catch {}
      }
      active.clear()
      // Drop every queued segment. The playing segment's onend belongs to
      // pump() (it fires exactly once when play() settles); segments that
      // never started are completed here.
      for (const seg of queue.splice(0)) {
        seg.state = 'cancelled'
        if (!wasPlaying.has(seg.id)) seg.onend?.('cancelled')
      }
      return { generation, stopped: stops.length, reason: reason || 'interrupt' }
    },
    snapshot() {
      return {
        generation,
        active: [...active.keys()],
        queued: queue.map(s => s.id)
      }
    }
  }
}

function voiceMedia(call, onTalk, onLevel = () => {}, audioFx = null, onFxPacket = null) {
  let ctx, stream, processor, mic, epoch = 0,
    next = 0,
    queue = [],
    talking = false,
    quietUntil = 0,
    lastSpokenKey = '',
    lastSpokenAt = 0,
    voiceId = 0,
    providerContext, pcm = new Set(),
    outAnalyser = null, micAnalyser = null,
    speechSuppressed = false,
    providerAnalyser = null,
    fxRaf = 0, lastFxPush = 0
  const playback = PlaybackController()
  const stopFxLoop = () => {
    if (fxRaf) { cancelAnimationFrame(fxRaf); fxRaf = 0 }
  }
  const tickFx = () => {
    if (!audioFx) { fxRaf = 0; return }
    const now = performance.now()
    const hasOut = pcm.size > 0 && outAnalyser
    const hasProv = talking && providerAnalyser && providerContext
    const hasMic = !!micAnalyser
    if (!hasOut && !hasProv && !hasMic) {
      fxRaf = 0
      return
    }
    fxRaf = requestAnimationFrame(tickFx)
    if (now - lastFxPush < 32) return
    const dt = Math.min(0.08, Math.max(0.016, (now - lastFxPush) / 1000))
    lastFxPush = now
    const analyser = hasOut ? outAnalyser : hasProv ? providerAnalyser : micAnalyser
    const src = hasOut || hasProv ? 'out' : 'mic'
    const sample = audioFx.extractFromAnalyser(analyser, src, 1.0)
    audioFx.applySample(sample, dt)
    if (onFxPacket) onFxPacket(audioFx.toPacket())
  }
  const ensureFxLoop = () => {
    if (audioFx && !fxRaf && typeof requestAnimationFrame === 'function') {
      lastFxPush = performance.now()
      fxRaf = requestAnimationFrame(tickFx)
    }
  }
  const state = b => {
    if (talking !== b) {
      talking = b;
      // Post-playback echo grace: speaker tail (room reflections, device
      // latency) must decay before the microphone is trusted again.
      if (!b) quietUntil = Date.now() + 900
      onTalk(b);
      call('speaking', b)
    }
  }

  function clear() {
    ++voiceId;
    playback.interrupt('clear') // stops registered sources, bumps generation
    queue = [];
    lastSpokenKey = ''
    speechSynthesis.cancel()
    providerContext?.close().catch(()=>{})
    providerContext=null
    providerAnalyser=null
    for (const n of pcm) n.stop()
    pcm.clear();
    next = 0;
    if (audioFx) audioFx.ttsEnd()
    state(false)
  }

  function play() {
    if (!queue.length) {
      if (!pcm.size) state(false);
      return
    }
    const id = voiceId,
      gen = playback.generation,
      u = queue.shift()
    state(true);
    const seg = playback.register(() => speechSynthesis.cancel())
    u.onstart = () => {
      if (id === voiceId && !u.provider && audioFx) audioFx.ttsStart()
    }
    u.onboundary = () => {
      if (id === voiceId && !u.provider && audioFx) audioFx.ttsBoundary(0.88)
    }
    u.onend = u.onerror = () => {
      playback.release(seg)
      if (!u.provider && audioFx) audioFx.ttsEnd()
      if (id === voiceId && gen === playback.generation) play()
    };
    if(!u.provider)return speechSynthesis.speak(u)
    const render=async()=>{
      const bytes=await call('synthesize',u.text)
      if(id!==voiceId)return
      const context=providerContext ||= new AudioContext()
      await context.resume()
      const buffer=await context.decodeAudioData(new Uint8Array(bytes).buffer)
      if(id!==voiceId)return
      const node=context.createBufferSource(),gain=context.createGain()
      node.buffer=buffer
      gain.gain.value=u.volume
      if (!providerAnalyser && context.createAnalyser) {
        providerAnalyser = context.createAnalyser()
        providerAnalyser.fftSize = 256
        providerAnalyser.smoothingTimeConstant = 0.65
      }
      if (providerAnalyser) {
        node.connect(gain); gain.connect(providerAnalyser); providerAnalyser.connect(context.destination)
        ensureFxLoop()
      } else {
        node.connect(gain); gain.connect(context.destination)
      }
      seg.stop = () => { try { node.stop() } catch {} } // interrupt stops this exact source
      node.onended = () => u.onend?.()
      node.start()
    }
    render().catch(()=>{
      if(id!==voiceId)return
      onLevel(0)
      const policy = (u.settings && u.settings.voiceFallback) || 'visual'
      const localAllowed = typeof window !== 'undefined' && window.AriseAck?.voiceFallbackAllowsLocal ?
        window.AriseAck.voiceFallbackAllowsLocal(policy) : policy === 'local'
      if (localAllowed) {
        if(typeof notice==='function')notice('Provider speech failed. Using Windows speech, as allowed in Settings.')
        speechSynthesis.speak(u)
      } else {
        // Never silently switch to an unrelated default voice. Show the
        // problem visually and move on; the text answer remains on screen.
        if(typeof notice==='function')notice('Provider speech is unavailable. The answer is shown as text; ARISE will not switch voices unless Windows voice fallback is enabled in Settings.')
        u.onend?.()
      }
    })
  }

  function say(text, s) {
    if (speechSuppressed || !s.talk || s.speechMuted || s.quiet > Date.now()) return
    const clean = text.replace(/https?:\/\/\S+/gi, 'link').replace(/[*#_`]/g, '').slice(0, 3500)
    const speechKey = clean.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    if (isRepeatedSpeech(lastSpokenKey, lastSpokenAt, speechKey, Date.now())) return
    lastSpokenKey = speechKey
    lastSpokenAt = Date.now()
    const chunks = clean.match(/[^.!?\n]{1,200}[.!?]?/g) || []
    const start = !queue.length && !talking
    for (const chunk of chunks) {
      const u = new SpeechSynthesisUtterance(chunk)
      u.provider=s.modelMode==='speech'
      u.settings={voiceFallback:s.voiceFallback, modelMode:s.modelMode}
      u.rate = s.rate;
      u.lang = s.locale || 'en-US';
      u.volume = s.volume
      const voices = speechSynthesis.getVoices()
      const voice = voices.find(v => v.name === s.voice && (!s.localOnly || v.localService))
      // A user-selected voice that is unavailable must not silently become a
      // different voice. With no explicit choice, the local default is used.
      // Provider utterances never take a local voice unless fallback is allowed.
      const chosen = u.provider && s.voiceFallback!=='local' ? null :
        voice || (!s.voice ? voices.find(v => v.localService && v.lang.startsWith('en')) : null)
      if (chosen) {
        u.voice = chosen;
        u.lang = chosen.lang
      }
      if (!chosen && !u.provider && s.voice && voices.length) {
        if(typeof notice==='function')notice('The selected Windows voice is unavailable. Choose a voice in Settings.')
        continue
      }
      if (!chosen && s.localOnly && voices.length && !u.provider) continue
      queue.push(u)
    }
    if (start) play()
  }

  function output(b64, s) {
    if (!ctx || speechSuppressed || s.speechMuted || s.quiet > Date.now() || !s.talk) return
    const raw = atob(b64),
      bytes = Uint8Array.from(raw, c => c.charCodeAt(0)),
      ints = new Int16Array(bytes.buffer)
    const buf = ctx.createBuffer(1, ints.length, 24000),
      wave = buf.getChannelData(0)
    ints.forEach((x, i) => wave[i] = x / 32768 * s.volume)
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (!outAnalyser && ctx.createAnalyser) {
      outAnalyser = ctx.createAnalyser()
      outAnalyser.fftSize = 256
      outAnalyser.smoothingTimeConstant = 0.65
      outAnalyser.connect(ctx.destination)
    }
    if (outAnalyser) {
      src.connect(outAnalyser)
      ensureFxLoop()
    } else {
      src.connect(ctx.destination)
    }
    next = Math.max(next, ctx.currentTime + .025);
    src.start(next);
    next += buf.duration
    pcm.add(src);
    const seg = playback.register(() => { try { src.stop() } catch {} })
    state(true);
    src.onended = () => {
      playback.release(seg)
      if (!pcm.delete(src)) return;
      if (!pcm.size && !speechSynthesis.speaking) play()
    }
  }

  function stop() {
    epoch++;
    onLevel(0)
    processor?.disconnect();
    mic?.disconnect();
    micAnalyser = null
    outAnalyser = null
    stopFxLoop()
    stream?.getTracks().forEach(t => t.stop())
    stream = null;
    processor = null;
    mic = null
    if (ctx) {
      clear();
      ctx.close().catch(() => {});
      ctx = null
    }
  }

  const captureState = { retried: false, barge: bargeState() }
  async function capture({
    mode,
    sampleRate=16000, microphone,
    id, sensitivity = 1
  }) {
    speechSuppressed = false // a new user turn may be spoken to again
    stop();
    const token = epoch
    try {
      let acquired
      try {
        acquired = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(microphone ? {
              deviceId: {
                exact: microphone
              }
            } : {}),
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        })
      } catch (micErr) {
        // Device recovery: a selected microphone that vanished (unplugged,
        // driver reset) gets ONE retry with the system default device.
        // Named in the notice; never an unbounded retry loop.
        if (!microphone || captureState.retried || token !== epoch) throw micErr
        captureState.retried = true
        onNotice('Your selected microphone was unavailable; trying the default microphone.')
        acquired = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        })
      }
      captureState.retried = false
      if (token !== epoch) {
        acquired.getTracks().forEach(t => t.stop());
        return
      }
      stream = acquired;
      ctx = new AudioContext({
        sampleRate
      });
      await ctx.resume()
      if (token !== epoch) return
      mic = ctx.createMediaStreamSource(stream);
      if (ctx.createAnalyser) {
        micAnalyser = ctx.createAnalyser()
        micAnalyser.fftSize = 256
        micAnalyser.smoothingTimeConstant = 0.65
        mic.connect(micAnalyser)
        ensureFxLoop()
      }
      processor = ctx.createScriptProcessor(1024, 1, 1)
      const parts = [];
      let count = 0
      const gate = speechGate(mode==='whisper'?14400:22400, sensitivity)
      if (mode !== 'live') await call('inputReady', {
        id,
        mode
      })
      if (token !== epoch) return
      processor.onaudioprocess = e => {
        if (epoch !== token) return
        const x = e.inputBuffer.getChannelData(0),
          samples = new Int16Array(x.length)
        let power = 0
        for (let i = 0; i < x.length; i++) {
          power += x[i] * x[i];
          samples[i] = Math.max(-32768, Math.min(32767, x[i] * 32768))
        }
        const rms = Math.sqrt(power / x.length)
        onLevel(Math.min(1, rms * 12))
        const muted = talking || Date.now() < quietUntil
        if (mode === 'live') {
          // Echo-aware barge-in: while ARISE is speaking — and during the
          // short post-playback grace while speaker tail decays — forward
          // audio only when sustained loud frames indicate the USER
          // speaking (not speaker echo at the adaptive floor). Outside
          // playback and its grace, all audio streams normally.
          const pass = !muted || bargeDecision(rms, captureState.barge).pass
          if (pass) speechSuppressed = false // the user spoke again: speech may resume
          call('audio', {
            id,
            bytes: (muted && !pass) ? new Uint8Array(samples.length * 2) : new Uint8Array(samples.buffer)
          });
          return
        }
        if (muted) {
          onLevel(0)
          return
        }
        parts.push(samples);
        count += samples.length
        const decision = gate(rms, samples.length)
        if (decision === 'waiting' && parts.length > 12) count -= parts.shift().length
        if (decision === 'done') {
          const bytes = wav(parts, count)
          stop()
          call('audio', {
            id,
            bytes
          })
        } else if (decision === 'silent' || decision === 'limit') {
          stop()
          call('audioError', {
            id,
            reason: decision
          })
        }
      }
      mic.connect(processor);
      processor.connect(ctx.destination)
      stream.getTracks()[0].onended = () => {
        if (token === epoch) {
          stop();
          call('audioError', id)
        }
      }
    } catch (error) {
      if (token === epoch) {
        stop();
        call('audioError', {
          id,
          reason: error.name
        })
      }
    }
  }
  // Instant barge-in/cancel: stop every active+queued segment now. The
  // generation bump also invalidates any delayed completion callback.
  function interruptPlayback(reason) {
    const stopped = playback.interrupt(reason || 'interrupt')
    queue = [] // drop queued utterances so the next say() starts cleanly
    for (const n of pcm) {
      try { n.stop() } catch {}
    }
    pcm.clear()
    next = 0
    speechSynthesis.cancel()
    if (audioFx) audioFx.ttsEnd()
    state(false)
    return stopped
  }
  // Hard speech stop: clear everything audible AND suppress anything new
  // (late PCM/TTS) until the next capture turn. setSpeechSuppressed(false)
  // re-enables immediately (explicit Test speech is the only user of that).
  function setSpeechSuppressed(on) {
    speechSuppressed = !!on
    if (on) clear()
    return speechSuppressed
  }
  return {
    say,
    clear,
    output,
    stop,
    capture,
    interruptPlayback,
    setSpeechSuppressed,
    playbackSnapshot: () => playback.snapshot()
  }
}

function wav(parts, count) {
  const b = new Uint8Array(44 + count * 2),
    d = new DataView(b.buffer)
  for (const [i, s] of [
      [0, 'RIFF'],
      [8, 'WAVEfmt '],
      [36, 'data']
    ]) b.set(new TextEncoder().encode(s), i)
  for (const [i, n] of [
      [4, b.length - 8],
      [16, 16],
      [24, 16000],
      [28, 32000],
      [40, b.length - 44]
    ]) d.setUint32(i, n, true)
  for (const [i, n] of [
      [20, 1],
      [22, 1],
      [32, 2],
      [34, 16]
    ]) d.setUint16(i, n, true)
  const out = new Int16Array(b.buffer, 44);
  let off = 0
  for (const x of parts) {
    out.set(x, off);
    off += x.length
  }
  return b
}
if(typeof module!=='undefined')module.exports={wav,bargeDecision,bargeState,PlaybackController,speechGate,isRepeatedSpeech}
