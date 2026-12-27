'use strict'

// Exact 33-row contour and gradient table sampled directly from the ARISE logo PNG
// (2000x2000 RGBA, bbox [50, 328, 1948, 1672], aspect = 1898 / 1344 = 1.4122).
// Columns: [t (0=apex..1=tips), outerX (norm to half-width), innerX (norm to half-width), r, g, b (0..1)]
const ARISE_LOGO_ASPECT = 1898 / 1344
const ARISE_LOGO_ROWS = [
  [0.0000, 0.0011, 0.0000, 0.953, 0.737, 0.043],
  [0.0312, 0.0221, 0.0000, 0.945, 0.714, 0.047],
  [0.0625, 0.0453, 0.0000, 0.941, 0.690, 0.051],
  [0.0938, 0.0685, 0.0000, 0.933, 0.671, 0.059],
  [0.1250, 0.0906, 0.0000, 0.925, 0.647, 0.063],
  [0.1562, 0.1138, 0.0000, 0.922, 0.624, 0.071],
  [0.1875, 0.1359, 0.0000, 0.914, 0.604, 0.075],
  [0.2188, 0.1591, 0.0000, 0.906, 0.580, 0.082],
  [0.2500, 0.1823, 0.0000, 0.898, 0.561, 0.086],
  [0.2812, 0.2055, 0.0000, 0.894, 0.537, 0.094],
  [0.3125, 0.2297, 0.0021, 0.886, 0.514, 0.098],
  [0.3438, 0.2540, 0.0169, 0.878, 0.494, 0.106],
  [0.3750, 0.2771, 0.0369, 0.875, 0.471, 0.110],
  [0.4062, 0.3024, 0.0590, 0.867, 0.451, 0.118],
  [0.4375, 0.3277, 0.0832, 0.863, 0.427, 0.122],
  [0.4688, 0.3541, 0.1075, 0.855, 0.408, 0.125],
  [0.5000, 0.3804, 0.1338, 0.847, 0.388, 0.133],
  [0.5312, 0.4078, 0.1591, 0.843, 0.369, 0.137],
  [0.5625, 0.4362, 0.1876, 0.851, 0.357, 0.133],
  [0.5938, 0.4658, 0.2160, 0.855, 0.349, 0.129],
  [0.6250, 0.4953, 0.2476, 0.863, 0.341, 0.125],
  [0.6562, 0.5269, 0.2803, 0.871, 0.333, 0.122],
  [0.6875, 0.5585, 0.3151, 0.875, 0.322, 0.118],
  [0.7188, 0.5922, 0.3519, 0.882, 0.314, 0.114],
  [0.7500, 0.6280, 0.3920, 0.886, 0.306, 0.114],
  [0.7812, 0.6649, 0.4362, 0.894, 0.298, 0.110],
  [0.8125, 0.7028, 0.4858, 0.898, 0.290, 0.106],
  [0.8438, 0.7439, 0.5406, 0.906, 0.282, 0.102],
  [0.8750, 0.7871, 0.6006, 0.910, 0.275, 0.098],
  [0.9062, 0.8346, 0.6691, 0.918, 0.263, 0.094],
  [0.9375, 0.8841, 0.7503, 0.922, 0.259, 0.094],
  [0.9688, 0.9399, 0.8514, 0.925, 0.251, 0.090],
  [1.0000, 1.0000, 0.9958, 0.925, 0.243, 0.086]
]

function sampleLogoRow(t) {
  const clamped = Math.max(0, Math.min(1, t))
  const scaled = clamped * (ARISE_LOGO_ROWS.length - 1)
  const i0 = Math.floor(scaled)
  const i1 = Math.min(ARISE_LOGO_ROWS.length - 1, i0 + 1)
  const f = scaled - i0
  const a = ARISE_LOGO_ROWS[i0]
  const b = ARISE_LOGO_ROWS[i1]
  return {
    outer: a[1] + (b[1] - a[1]) * f,
    inner: a[2] + (b[2] - a[2]) * f,
    r: a[3] + (b[3] - a[3]) * f,
    g: a[4] + (b[4] - a[4]) * f,
    b: a[5] + (b[5] - a[5]) * f
  }
}

// Compute exact normalized cumulative area CDF across rows so uniform random
// sampling distributes particles with true geometric density (heavier near
// wider mid-arms, gracefully tapering into sharp apex and fine tips).
const ARISE_LOGO_CDF = (() => {
  const cdf = [0]
  let total = 0
  for (let i = 1; i < ARISE_LOGO_ROWS.length; i++) {
    const prev = ARISE_LOGO_ROWS[i - 1]
    const curr = ARISE_LOGO_ROWS[i]
    const w0 = Math.max(0.008, prev[1] - prev[2])
    const w1 = Math.max(0.008, curr[1] - curr[2])
    total += 0.5 * (w0 + w1) * (curr[0] - prev[0])
    cdf.push(total)
  }
  for (let i = 0; i < cdf.length; i++) cdf[i] /= total
  return cdf
})()

function sampleTByArea(u) {
  let lo = 0, hi = ARISE_LOGO_CDF.length - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (ARISE_LOGO_CDF[mid] < u) lo = mid
    else hi = mid
  }
  const f = (u - ARISE_LOGO_CDF[lo]) / Math.max(1e-6, ARISE_LOGO_CDF[hi] - ARISE_LOGO_CDF[lo])
  return ARISE_LOGO_ROWS[lo][0] + (ARISE_LOGO_ROWS[hi][0] - ARISE_LOGO_ROWS[lo][0]) * f
}

// Deterministic Mulberry32 PRNG so every particle keeps a stable identity across resizes.
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hexToRgb01(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || '').trim())
  if (!m) return [0.95, 0.74, 0.04]
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255]
}

// Build typed GPU attribute arrays representing the exact ARISE logo silhouette.
// Each particle receives:
//   logoPos (vec4): x, y (in ~[-0.78, 0.78] x [-0.55, 0.55]), z (volumetric thickness), t (0=apex..1=tip)
//   meta    (vec4): side (-1/+1), edgeFactor (0=interior,1=edge,2=ambient wisp), uNorm (0..1 across arm), mass
//   seed    (vec4): random seeds [s0, s1, s2, s3] for coherent procedural behaviors
//   color   (vec4): r, g, b (exact sampled gradient), baseSize (1..3.2px scale factor)
function buildLogoParticles(count, seed = 20260417) {
  const rand = mulberry32(seed)
  const logoPos = new Float32Array(count * 4)
  const meta = new Float32Array(count * 4)
  const seeds = new Float32Array(count * 4)
  const color = new Float32Array(count * 4)

  const halfH = 0.54
  const halfW = halfH * ARISE_LOGO_ASPECT

  for (let i = 0; i < count; i++) {
    const k = i * 4
    const role = rand()
    // 62% interior silhouette, 28% edge-enriched contour, 10% soft drifting ember wisps
    const isWisp = role > 0.90
    const isEdge = !isWisp && role > 0.62
    const side = (i & 1) === 0 ? -1 : 1

    let t
    if (isWisp) {
      // Slight bias toward apex and sweeping outer wings like the concept art
      t = Math.pow(rand(), 1.15)
    } else if (isEdge) {
      // Edge outline covers apex through tapered tips uniformly with mild apex boost
      t = Math.pow(rand(), 0.92)
    } else {
      t = sampleTByArea(rand())
    }

    const row = sampleLogoRow(t)
    let uAcross
    if (isEdge) {
      // Pin tightly to either outer or inner contour curve
      const onOuter = rand() < 0.55
      uAcross = onOuter ? (1.0 - rand() * 0.08) : (rand() * 0.08)
    } else if (isWisp) {
      // Drifting gently outside the logo boundary
      const outward = rand() < 0.72
      uAcross = outward ? (1.0 + Math.pow(rand(), 1.6) * 0.85) : (-Math.pow(rand(), 1.8) * 0.45)
    } else {
      uAcross = rand()
    }

    const xMag = row.inner + (row.outer - row.inner) * uAcross
    // Extra organic vertical feathering for ambient wisps
    let y = (0.5 - t) * (halfH * 2.0)
    if (isWisp) {
      const drift = (rand() - 0.5) * 0.22 * (0.4 + 0.6 * t)
      y += drift
    }
    const x = side * xMag * halfW
    // Subtle 3D volumetric cross-section (thicker in middle of arm, crisp at edges/apex)
    const armWidth = Math.max(0.015, row.outer - row.inner)
    const profile = isWisp ? 0.28 : (0.14 * Math.sin(Math.min(1, Math.max(0, uAcross)) * Math.PI) + armWidth * 0.16)
    const z = (rand() - 0.5) * 2.0 * profile

    logoPos[k + 0] = x
    logoPos[k + 1] = y
    logoPos[k + 2] = z
    logoPos[k + 3] = t

    const edgeFactor = isWisp ? 2.0 : isEdge ? 1.0 : 0.0
    const mass = 0.72 + rand() * 0.68
    meta[k + 0] = side
    meta[k + 1] = edgeFactor
    meta[k + 2] = Math.min(1, Math.max(0, uAcross))
    meta[k + 3] = mass

    seeds[k + 0] = rand()
    seeds[k + 1] = rand()
    seeds[k + 2] = rand()
    seeds[k + 3] = rand()

    // Fine luminous grain with a sparse layer of brighter ember sparks
    const spark = rand()
    const size = isWisp
      ? 0.75 + rand() * 1.15
      : spark > 0.965
        ? 2.1 + rand() * 1.2
        : isEdge
          ? 0.85 + rand() * 0.95
          : 0.75 + rand() * 1.05

    // Slight warm brightness boost near the apex and along crisp inner/outer edges
    const apexBoost = Math.pow(1.0 - t, 2.2) * 0.28
    const rimBoost = isEdge ? 0.12 : 0.0
    color[k + 0] = Math.min(1.0, row.r + apexBoost * 0.5 + rimBoost)
    color[k + 1] = Math.min(1.0, row.g + apexBoost * 0.95 + rimBoost * 0.45)
    color[k + 2] = Math.min(1.0, row.b + apexBoost * 0.65)
    color[k + 3] = size
  }

  return { count, logoPos, meta, seeds, color, aspect: ARISE_LOGO_ASPECT }
}

const ARISE_PARTICLE_LOGO = {
  ARISE_LOGO_ASPECT,
  ARISE_LOGO_ROWS,
  sampleLogoRow,
  buildLogoParticles,
  hexToRgb01
}

if (typeof module !== 'undefined' && module.exports) module.exports = ARISE_PARTICLE_LOGO
if (typeof window !== 'undefined') window.AriseLogo = ARISE_PARTICLE_LOGO
