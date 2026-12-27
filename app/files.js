'use strict'
const fs = require('node:fs/promises'),
  fss = require('node:fs'),
  path = require('node:path')
const {
  crc32,
  deflateRawSync,
  inflateRawSync
} = require('node:zlib')

function archive(files) {
  let offset = 0,
    csize = 0
  const data = [],
    central = []
  for (const [key, value] of Object.entries(files)) {
    const n = Buffer.from(key),
      b = Buffer.from(value),
      compressed = deflateRawSync(b)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(33, 12)
    head.writeUInt32LE(crc32(b), 14);
    head.writeUInt32LE(compressed.length, 18);
    head.writeUInt32LE(b.length, 22);
    head.writeUInt16LE(n.length, 26)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(20, 4);
    head.copy(record, 6, 4, 30);
    record.writeUInt32LE(offset, 42)
    data.push(head, n, compressed);
    central.push(record, n)
    if (!inflateRawSync(compressed).equals(b)) throw Error('Document compression failed.')
    offset += 30 + n.length + compressed.length;
    csize += 46 + n.length
  }
  const tail = Buffer.alloc(22);
  tail.writeUInt32LE(0x06054b50)
  for (const p of [8, 10]) tail.writeUInt16LE(central.length / 2, p)
  tail.writeUInt32LE(csize, 12);
  tail.writeUInt32LE(offset, 16)
  return Buffer.concat([...data, ...central, tail])
}
const escapeXml = x => x.replace(/[\x00-\x08\x0B-\x0C\x0E-\x1F]/g, '').replaceAll('&', '&amp;').replaceAll('<',
  '&lt;').replaceAll('>', '&gt;')

function csv(text) {
  const rows = [];
  let row = [],
    v = '',
    quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        v += '"';
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(v);
      v = '';
      if (c === '\n') {
        rows.push(row);
        row = []
      }
    } else if (c !== '\r') v += c
  }
  if (quoted) throw Error('Unclosed CSV quote.')
  row.push(v);
  rows.push(row)
  return rows
}

function office(text, sheet) {
  const base = 'http://schemas.openxmlformats.org/',
    rel = base + 'officeDocument/2006/relationships'
  const name = sheet ? 'xl/workbook.xml' : 'word/document.xml'
  const types = 'application/vnd.openxmlformats-officedocument.'
  const r = (type, target) => '<Relationships xmlns="' + base +
    'package/2006/relationships"><Relationship Id="rId1" Type="' + rel + '/' + type + '" Target="' + target +
    '"/></Relationships>'
  const xl = base + 'spreadsheetml/2006/main'
  const parts = {
    '[Content_Types].xml': '<Types xmlns="' + base +
      'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/' +
      name + '" ContentType="' + types + (sheet ?
        'spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + types +
        'spreadsheetml.worksheet+xml' : 'wordprocessingml.document.main+xml') + '"/></Types>',
    '_rels/.rels': r('officeDocument', name)
  }
  if (sheet) {
    parts[name] = '<workbook xmlns="' + xl + '" xmlns:r="' + rel +
      '"><sheets><sheet name="ARISE" sheetId="1" r:id="rId1"/></sheets></workbook>'
    parts['xl/_rels/workbook.xml.rels'] = r('worksheet', 'worksheets/sheet1.xml')
    parts['xl/worksheets/sheet1.xml'] = '<worksheet xmlns="' + xl +
      '"><cols><col min="1" max="32" width="26" customWidth="1"/></cols><sheetData>' + csv(text).map(row =>
        '<row>' + row.map(cell => '<c t="inlineStr"><is><t xml:space="preserve">' + escapeXml(cell) +
          '</t></is></c>').join('') + '</row>').join('') + '</sheetData></worksheet>'
  } else parts[name] = '<w:document xmlns:w="' + base + 'wordprocessingml/2006/main"><w:body>' + text.split('\n')
    .map(line => '<w:p><w:r><w:t xml:space="preserve">' + escapeXml(line) + '</w:t></w:r></w:p>').join('') +
    '</w:body></w:document>'
  return archive(parts)
}

function filename(s) {
  if (!s || s.length > 140 || /[\\/:*?"<>|\x00-\x1f]/.test(s) ||
    /^[. ]|[. ]$|^(con|aux|nul|prn|com\d|lpt\d)(\.|$)/i.test(s)) throw Error(
    'Use a single file name in the ARISE workspace.')
  return s
}
async function files(root, op, arg, pdf, signal) {
  await fs.mkdir(root, {
    recursive: true
  })
  if (op === 'list') return (await fs.readdir(root)).slice(0, 120).join('\n') || 'The workspace is empty.'
  if (op === 'read') {
    const file = path.join(root, filename(arg))
    const st = await fs.lstat(file)
    if (!st.isFile() || st.size > 256000 || !/\.(txt|md|csv|json|py|js|ts|log)$/i.test(file)) throw Error(
      'Choose a small plain text file in the workspace.')
    return (await fs.readFile(file, 'utf8')).slice(0, 18000)
  }
  const ext = {
    note: '.txt',
    spreadsheet: '.xlsx',
    document: '.docx',
    pdf: '.pdf'
  } [op]
  const dest = path.join(root, filename(arg.name.replace(new RegExp('\\' + ext + '$', 'i'), '')) + ext)
  const data = op === 'pdf' ? await pdf(arg.text) : op === 'note' ? Buffer.from(arg.text) : office(arg.text,
    op === 'spreadsheet')
  signal?.throwIfAborted()
  await fs.writeFile(dest, data, {
    flag: 'wx'
  })
  if (!(await fs.readFile(dest)).equals(data)) throw Error('The file could not be verified.')
  return 'Saved and checked ' + dest
}
const PROJECT_EXTS = {
  python: 'py', javascript: 'js', typescript: 'ts', java: 'java', rust: 'rs',
  'c++': 'cpp', cpp: 'cpp', 'c#': 'cs', csharp: 'cs', go: 'go', ruby: 'rb', php: 'php'
}
const PROJECT_SKIP = new Set(['node_modules', 'appdata', 'program files', 'program files (x86)',
  'windows', '$recycle.bin', 'system volume information'])

// Most recently modified directory (depth <= 2 under baseDir) that looks
// like a project of the given kind: it directly contains a source file
// with the kind's extension. Bounded scan; returns null when none qualifies.
function latestProjectDir(kind, baseDir) {
  const ext = PROJECT_EXTS[String(kind || '').toLowerCase()] ||
    String(kind || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!ext) return null
  const os = require('node:os')
  const base = baseDir || os.homedir()
  let best = null
  const consider = (dir, depth) => {
    let entries
    try {
      entries = fss.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    if (entries.some(e => e.isFile() && e.name.toLowerCase().endsWith('.' + ext))) {
      let mtimeMs = 0
      try {
        mtimeMs = fss.statSync(dir).mtimeMs
      } catch {}
      if (!best || mtimeMs > best.mtimeMs) best = { dir, mtimeMs }
    }
    if (depth >= 2) return
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue
      if (PROJECT_SKIP.has(e.name.toLowerCase())) continue
      consider(path.join(dir, e.name), depth + 1)
    }
  }
  consider(base, 0)
  return best ? best.dir : null
}

module.exports = {
  office,
  csv,
  filename,
  files,
  escapeXml,
  latestProjectDir
}
