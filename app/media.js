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

function voiceMedia(call, onTalk) {
  let ctx, stream, processor, mic, epoch = 0,
    next = 0,
    queue = [],
    talking = false,
    voiceId = 0,
    pcm = new Set()
  const state = b => {
    if (talking !== b) {
      talking = b;
      onTalk(b);
      call('speaking', b)
    }
  }

  function clear() {
    ++voiceId;
    queue = [];
    speechSynthesis.cancel()
    for (const n of pcm) n.stop()
    pcm.clear();
    next = 0;
    state(false)
  }

  function play() {
    if (!queue.length) {
      if (!pcm.size) state(false);
      return
    }
    const id = voiceId,
      u = queue.shift()
    state(true);
    u.onend = u.onerror = () => {
      if (id === voiceId) play()
    };
    speechSynthesis.speak(u)
  }

  function say(text, s) {
    if (!s.talk || s.quiet > Date.now()) return
    const clean = text.replace(/https?:\/\/\S+/gi, 'link').replace(/[*#_`]/g, '').slice(0, 3500)
    const chunks = clean.match(/[^.!?\n]{1,200}[.!?]?/g) || []
    const start = !queue.length && !talking
    for (const chunk of chunks) {
      const u = new SpeechSynthesisUtterance(chunk)
      u.rate = s.rate;
      u.lang = s.locale || 'en-US';
      u.volume = s.volume
      const voice = speechSynthesis.getVoices().find(v => v.name === s.voice && (!s.localOnly || v.localService))
      const chosen = voice || speechSynthesis.getVoices().find(v => v.localService && v.lang.startsWith('en'))
      if (chosen) {
        u.voice = chosen;
        u.lang = chosen.lang
      }
      if (!chosen && s.localOnly && speechSynthesis.getVoices().length) continue
      queue.push(u)
    }
    if (start) play()
  }

  function output(b64, s) {
    if (!ctx || s.quiet > Date.now() || !s.talk) return
    const raw = atob(b64),
      bytes = Uint8Array.from(raw, c => c.charCodeAt(0)),
      ints = new Int16Array(bytes.buffer)
    const buf = ctx.createBuffer(1, ints.length, 24000),
      wave = buf.getChannelData(0)
    ints.forEach((x, i) => wave[i] = x / 32768 * s.volume)
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination)
    next = Math.max(next, ctx.currentTime + .025);
    src.start(next);
    next += buf.duration
    pcm.add(src);
    state(true);
    src.onended = () => {
      if (!pcm.delete(src)) return;
      if (!pcm.size && !speechSynthesis.speaking) play()
    }
  }

  function stop() {
    epoch++;
    processor?.disconnect();
    mic?.disconnect();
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
  async function capture({
    mode,
    id
  }) {
    stop();
    const token = epoch
    try {
      const acquired = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      if (token !== epoch) {
        acquired.getTracks().forEach(t => t.stop());
        return
      }
      stream = acquired;
      ctx = new AudioContext({
        sampleRate: 16000
      });
      await ctx.resume()
      if (token !== epoch) return
      mic = ctx.createMediaStreamSource(stream);
      processor = ctx.createScriptProcessor(1024, 1, 1)
      const parts = [];
      let count = 0,
        loud = false,
        silent = 0
      processor.onaudioprocess = e => {
        if (epoch !== token) return
        const x = e.inputBuffer.getChannelData(0),
          samples = new Int16Array(x.length)
        let power = 0
        for (let i = 0; i < x.length; i++) {
          power += x[i] * x[i];
          samples[i] = Math.max(-32768, Math.min(32767, x[i] * 32768))
        }
        if (mode === 'live') {
          call('audio', {
            id,
            bytes: new Uint8Array(samples.buffer)
          });
          return
        }
        parts.push(samples);
        count += samples.length
        if (Math.sqrt(power / x.length) > .018) {
          loud = true;
          silent = 0
        } else silent += samples.length
        if (loud && silent > 15000 || count >= 16000 * 180 || !loud && count > 16000 * 14) {
          const bytes = wav(parts, count);
          stop()
          if (loud) call('audio', {
            id,
            bytes
          });
          else call('audioError', id)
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
    } catch {
      if (token === epoch) {
        stop();
        call('audioError', id)
      }
    }
  }
  return {
    say,
    clear,
    output,
    stop,
    capture
  }
}
