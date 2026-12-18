'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {
  spawn,
  execFileSync
} = require('node:child_process')
const {
  randomUUID,
  createHash
} = require('node:crypto')
const {
  setTimeout: wait
} = require('node:timers/promises')
const root = path.join(process.env.LOCALAPPDATA || process.cwd(), 'ARISE2', 'speech-b5907')
const model = path.join(root, 'ggml-small.bin')
const exe = path.join(root, 'runtime', 'whisper-server.exe')

function installed() {
  return fs.existsSync(exe) && fs.existsSync(model)
}
async function download(file, url, sha) {
  const tmp = file + '.part'
  console.log('Downloading ' + path.basename(file))
  execFileSync('curl.exe', ['-fL', '--proto', '=https', '--retry', '3', '-o', tmp, url], {
    stdio: 'inherit'
  })
  const hash = createHash('sha256')
  for await (const data of fs.createReadStream(tmp)) hash.update(data)
  if (hash.digest('hex') !== sha) {
    fs.rmSync(tmp);
    throw Error('Whisper download checksum failed.')
  }
  fs.renameSync(tmp, file)
}
async function setup() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Use 64-bit Node on Windows.')
  if (installed()) return
  fs.mkdirSync(root, {
    recursive: true
  })
  if (!fs.existsSync(exe)) {
    const archive = path.join(root, 'runtime.zip')
    await download(archive,
      'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
      'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b')
    fs.rmSync(path.join(root,'unpacked'),{recursive:true,force:true})
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
     $ErrorActionPreference='Stop'
     Add-Type -AssemblyName System.IO.Compression.FileSystem
     [IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $pwd.Path 'runtime.zip'),(Join-Path $pwd.Path 'unpacked'))
     $bin=Get-ChildItem unpacked -Recurse -Filter whisper-server.exe | Select-Object -First 1
     if(!$bin){throw 'Whisper server missing from archive'}
     New-Item -ItemType Directory -Force runtime | Out-Null
     Copy-Item ($bin.DirectoryName+'\\*') runtime -Recurse -Force
   `], {
      cwd: root
    })
    fs.rmSync(path.join(root, 'unpacked'), {
      recursive: true
    })
    fs.unlinkSync(archive)
  }
  if (!fs.existsSync(model)) await download(model,
    'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b')
  if (!installed()) throw Error('Local transcription setup failed.')
}
let worker, ready

function stop() {
  const child = worker
  worker = ready = null
  child?.kill()
}

function start() {
  if (ready) return ready
  const port = require('node:crypto').randomInt(49152, 65536)
  const base = 'http://127.0.0.1:' + port
  const route = '/' + randomUUID()
  const child = worker = spawn(exe, ['-m', model, '-l', 'auto', '-t', '4', '-bs', '1', '--host', '127.0.0.1',
    '--port', String(port), '--inference-path', route
  ], {
    cwd: path.dirname(exe),
    stdio: 'ignore',
    windowsHide: true
  })
  const ended = () => {
    if (worker === child) worker = ready = null
  }
  child.once('error', ended);
  child.once('exit', ended)
  ready = (async () => {
    for (let i = 0; i < 120 && worker === child; i++) {
      await wait(150)
      try {
        const res = await fetch(base + '/health', {
          redirect: 'error',
          signal: AbortSignal.timeout(600)
        })
        if (res.ok && (await res.json()).status === 'ok' && worker === child) return base + route
      } catch {}
    }
    if (worker === child) stop()
    throw Error('Whisper could not start. Restart ARISE or select Windows speech.')
  })()
  return ready
}

function engine(s) {
  if (s.speechEngine === 'windows') return 'windows'
  if (s.speechEngine === 'custom' || s.whisper) return 'custom'
  return installed() ? 'managed' : 'windows'
}

function warm(s) {
  if (engine(s) === 'managed' && ['standard','speech'].includes(s.modelMode)) start().catch(e => console.warn(e.message))
  else stop()
}
module.exports = {
  engine,
  stop,
  start,
  warm,
  installed
}
if (require.main === module) setup().catch(e => {
  console.error(e.message);
  process.exitCode = 1
})
