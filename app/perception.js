'use strict'
// Hybrid screen perception planning (pure logic; capture/OCR/vision I/O
// lives in windows.js / runtime.js).
//
// Tier order — cheapest sufficient evidence first, cloud last:
//   window metadata -> UI Automation tree -> local OCR -> cloud vision.
// Screenshots are fingerprinted so callers can detect screen changes and
// reject stale evidence instead of acting on an outdated frame.

function normalizeText(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
}

// Which perception tiers to consult for a request, in order.
function choosePerception({ needsText = false, hasUIA = false, ocrAvailable = false, visionEnabled = false } = {}) {
  const tiers = ['metadata']
  if (hasUIA) tiers.push('uia')
  if (ocrAvailable) tiers.push('ocr')
  if (visionEnabled) tiers.push('vision')
  if (needsText && !tiers.includes('ocr') && visionEnabled && !tiers.includes('vision')) tiers.push('vision')
  return tiers
}

// A question is "read-oriented" when local OCR can plausibly satisfy it
// without a cloud round trip. Everything else (explain, diagnose, compare)
// still uses vision, with OCR available as a locating aid.
function isReadOriented(question) {
  const q = normalizeText(question)
  return /\b(read|transcribe|what (?:does|do|is) (?:it|the screen|this|that) (?:say|show)|text on (?:my|the) screen|read (?:this|the|my) (?:error|text|message|screen)|error (?:message|text)|what'?s written|copy (?:the|this) text)\b/.test(q) ||
    /\bwhat can you see\b/.test(q) && /\b(read|say|text|error)\b/.test(q)
}

// Captures carry {capturedAt, capturedFor(handle), fingerprint}. A capture
// is stale when it is too old, belongs to a different window than the one
// now being acted on, or its fingerprint no longer matches a fresher one.
function checkFreshness(capture, { now = Date.now(), maxAgeMs = 10000, expectedHandle = null, previous = null } = {}) {
  if (!capture) return { fresh: false, reason: 'no capture', unchanged: null }
  if (expectedHandle !== null && expectedHandle !== undefined &&
    capture.capturedFor !== undefined && capture.capturedFor !== expectedHandle)
    return { fresh: false, reason: 'capture belongs to a different window', unchanged: null }
  const age = now - (capture.capturedAt || 0)
  if (!Number.isFinite(age) || age < 0 || age > maxAgeMs)
    return { fresh: false, reason: 'capture is ' + Math.max(0, Math.round(age || 0)) + 'ms old (limit ' + maxAgeMs + 'ms)', unchanged: null }
  // Change detection vs the previous frame of (presumably) the same
  // window: null when no comparable frame/fingerprint exists.
  const unchanged = (previous && previous.fingerprint && capture.fingerprint)
    ? !screenChanged(previous, capture) : null
  return { fresh: true, reason: 'fresh', unchanged }
}

function screenChanged(a, b) {
  if (!a || !b) return true
  if (!a.fingerprint || !b.fingerprint) return true
  return a.fingerprint !== b.fingerprint
}

// Coordinate translation. Frames are DIP rects (display.bounds, possibly a
// region crop of it). Normalized image coordinates are 0..1 across the
// frame, which is how OCR boxes and vision models report positions.
function imageToDip(point, frame) {
  const b = frame?.bounds
  if (!b || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return null
  return {
    x: Math.round(b.x + point.x * b.width),
    y: Math.round(b.y + point.y * b.height)
  }
}
function dipToImage(point, frame) {
  const b = frame?.bounds
  if (!b || !Number.isFinite(point?.x) || !Number.isFinite(point?.y) || !b.width || !b.height) return null
  return {
    x: (point.x - b.x) / b.width,
    y: (point.y - b.y) / b.height
  }
}

// Find the center (normalized) of the OCR line containing a label.
// Returns null when nothing matches or the match is ambiguous across
// genuinely different lines — guessing a click target is never acceptable.
function findTextBox(lines, label) {
  const wanted = normalizeText(label)
  if (!wanted || !Array.isArray(lines)) return null
  const hits = []
  for (const line of lines) {
    const text = normalizeText(line?.text)
    if (!text) continue
    if (text === wanted || text.includes(wanted)) {
      const cx = Number.isFinite(line.centerX) ? line.centerX :
        (Number.isFinite(line.x) && Number.isFinite(line.width) ? line.x + line.width / 2 : NaN)
      const cy = Number.isFinite(line.centerY) ? line.centerY :
        (Number.isFinite(line.y) && Number.isFinite(line.height) ? line.y + line.height / 2 : NaN)
      if (Number.isFinite(cx) && Number.isFinite(cy)) hits.push({ x: cx, y: cy, text: line.text })
    }
  }
  if (hits.length !== 1) return null
  return hits[0]
}

// Region of a display (as fractions 0..1) covered by a DIP window rect.
// Used to capture just the target window instead of the whole display.
function regionFractionForDip(dipRect, displayBounds) {
  if (!dipRect || !displayBounds || !displayBounds.width || !displayBounds.height) return null
  const x0 = Math.max(displayBounds.x, dipRect.x)
  const y0 = Math.max(displayBounds.y, dipRect.y)
  const x1 = Math.min(displayBounds.x + displayBounds.width, dipRect.x + dipRect.width)
  const y1 = Math.min(displayBounds.y + displayBounds.height, dipRect.y + dipRect.height)
  if (x1 <= x0 || y1 <= y0) return null
  return {
    x: (x0 - displayBounds.x) / displayBounds.width,
    y: (y0 - displayBounds.y) / displayBounds.height,
    width: (x1 - x0) / displayBounds.width,
    height: (y1 - y0) / displayBounds.height
  }
}

// Redact obvious secrets before on-screen text leaves the machine (e.g.
// watcher review sent to a provider). Deliberately conservative: emails,
// credential assignments, SSNs and long card-like digit runs.
function redactSensitive(text) {
  return String(text || '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|token|authorization)\b(\s*[:=]\s*)\S+/gi, '$1$2[redacted]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[ssn]')
    .replace(/\b\d(?:[ -]?\d){12,18}\b/g, '[card]')
}

module.exports = {
  choosePerception,
  isReadOriented,
  checkFreshness,
  screenChanged,
  imageToDip,
  dipToImage,
  findTextBox,
  regionFractionForDip,
  redactSensitive
}
