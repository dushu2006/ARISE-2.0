'use strict'
const {
  execFileSync
} = require('node:child_process')
const assert = require('node:assert/strict')
const whisper = require('../app/whisper')
async function check() {
  execFileSync(process.execPath, [require.resolve('../app/whisper')], {
    stdio: 'inherit',
    timeout: 240000
  })
  const wav = execFileSync('powershell.exe', ['-NoProfile', '-Command', `
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Speech
    $s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
    $m=[IO.MemoryStream]::new()
    $f=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
    $s.SetOutputToWaveStream($m,$f)
    $s.Speak('Please increase the brightness of my laptop screen.')
    $s.SetOutputToNull()
    [Convert]::ToBase64String($m.ToArray())
  `], {
    encoding: 'utf8'
  })
  const form = new FormData()
  form.set('file', new Blob([Buffer.from(wav.trim(), 'base64')], {
    type: 'audio/wav'
  }), 'test.wav')
  form.set('response_format', 'json')
  form.set('language', 'auto')
  const url = await whisper.start()
  const res = await fetch(url, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(45000)
  })
  assert.ok(res.ok, 'Whisper HTTP ' + res.status)
  const data = await res.json()
  console.log('ARISE_CHECK Whisper synthetic transcript', data.text)
  assert.match(data.text, /brightness/i)
}
check().catch(e => {
  console.error(e);
  process.exitCode = 1
}).finally(() => whisper.stop())
