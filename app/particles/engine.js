'use strict'

// GPU-accelerated WebGL 2 Transform Feedback particle simulation and renderer
// for the ARISE digital entity. Every visible particle is persistently simulated
// in 3D with velocity, spring attraction, coherent curl-like turbulence, real
// audio reactivity, concurrent state blending, pointer forces, and additive glow.
// Falls back cleanly to a Canvas 2D simulation if WebGL 2 is unavailable.

const PARTICLE_QUALITY_PRESETS = {
  low: 7500,
  medium: 22000,
  high: 50000,
  ultra: 75000
}

const SIM_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aVel;
layout(location = 2) in vec4 aLogo;   // x, y, z, t (0=apex..1=tips)
layout(location = 3) in vec4 aMeta;   // side (-1/+1), edge (0/1/2), uNorm, mass
layout(location = 4) in vec4 aSeed;   // s0, s1, s2, s3

uniform float uTime;
uniform float uDt;
uniform float uSpeed;
uniform float uIdleMotion;
uniform float uAudioSens;
uniform vec4 uW0;       // idle, listening, thinking, speaking
uniform vec4 uW1;       // executing, waiting, sleeping, progress (-1=indeterminate)
uniform float uMonitoring; // dedicated monitoring channel (background watch)
uniform vec3 uPulses;   // wake, completed, error
uniform vec4 uAudio;    // rms, low, mid, high
uniform float uSpec[16];
uniform vec4 uPointer;  // x, y (world), active (0/1), rippleAge (sec, <0 inactive)
uniform vec2 uRipplePos;
uniform vec2 uDragVel;
uniform float uScale;

out vec3 vNewPos;
out vec3 vNewVel;

// Coherent, divergence-free-style 3D flow displacement (smooth over space & time)
vec3 flowField(vec3 p, float t) {
  float a = sin(p.y * 2.9 + t * 0.95) * cos(p.z * 2.3 - t * 0.72);
  float b = sin(p.z * 2.7 + t * 0.84) * cos(p.x * 2.5 + t * 0.68);
  float c = sin(p.x * 2.4 - t * 0.79) * cos(p.y * 2.8 + t * 0.61);
  return vec3(a - b * 0.5, b - c * 0.5, c - a * 0.5);
}

float sampleSpec(float u) {
  float idx = clamp(u, 0.0, 1.0) * 15.0;
  int i0 = int(floor(idx));
  int i1 = min(15, i0 + 1);
  float f = fract(idx);
  return mix(uSpec[i0], uSpec[i1], f);
}

void main() {
  float t = uTime * uSpeed;
  float dt = clamp(uDt, 0.001, 0.045);
  float lt = aLogo.w;
  float side = aMeta.x;
  float edge = aMeta.y;
  float uNorm = aMeta.z;
  float mass = max(0.55, aMeta.w);
  float s0 = aSeed.x;
  float s1 = aSeed.y;
  float s2 = aSeed.z;
  float s3 = aSeed.w;
  float isWisp = step(1.5, edge);
  float sens = max(0.15, uAudioSens);
  float rms = min(1.3, uAudio.x * sens);
  float low = min(1.3, uAudio.y * sens);
  float mid = min(1.3, uAudio.z * sens);
  float high = min(1.3, uAudio.w * sens);

  // ---- A. IDLE / RESTING ARISE LOGO ----
  float breath = 1.0 + 0.022 * sin(t * 1.15) * uIdleMotion;
  vec3 idleP = aLogo.xyz * breath;
  // Gentle living drift along the arms and depth without losing the exact silhouette
  float armWave = sin(lt * 5.2 - t * 0.9 + s0 * 6.28318) * 0.014 * uIdleMotion;
  idleP.x += armWave * side * (0.35 + lt * 0.85);
  idleP.y += cos(lt * 4.4 + t * 0.7 + s1 * 6.28318) * 0.011 * uIdleMotion;
  idleP.z += sin(t * 0.85 + lt * 3.8 + s2 * 6.28318) * 0.032 * uIdleMotion;
  // Slow ambient wisps gently departing and returning around the logo
  if (isWisp > 0.5) {
    float orbit = t * (0.38 + s0 * 0.45) + s1 * 6.28318;
    vec3 wispDrift = vec3(
      cos(orbit) * (0.09 + 0.14 * s2),
      sin(orbit * 0.85) * (0.07 + 0.10 * s3) + 0.04 * sin(t * 0.6 + s0 * 6.28),
      sin(orbit * 1.2) * 0.14
    ) * (0.45 + 0.75 * uIdleMotion);
    idleP += wispDrift;
  }

  // ---- B. LISTENING: Open sweeping ribbon cradle reacting to real mic audio ----
  float uL = clamp(fract((aLogo.x / 0.77 + 1.0) * 0.5 + (s3 - 0.5) * 0.14), 0.0, 1.0);
  // Smooth continuous distribution across ribbon width without any center crease
  float uSpread = mix(uL, s0, 0.38);
  float specL = sampleSpec(uSpread);
  float cradleY = -0.30 + 0.52 * pow(abs(uSpread - 0.36), 1.45) + 0.34 * pow(max(0.0, uSpread - 0.48), 1.35);
  float lift = sin(uSpread * 3.14159) * (0.06 + low * 0.18);
  float rippleL = sin(uSpread * 8.5 - t * 3.2 + (s1 - 0.5) * 0.7) * (0.03 + mid * 0.13 + specL * 0.09);
  float ribbonWidth = (uNorm - 0.5) * (0.12 + rms * 0.16 + isWisp * 0.28) + (s2 - 0.5) * (0.07 + high * 0.08);
  vec3 listenP = vec3(
    (uSpread - 0.5) * 1.56 * (1.0 + low * 0.08),
    cradleY + rippleL + ribbonWidth * (0.95 - 0.30 * sin(uSpread * 3.14159)) - lift * 0.22,
    sin(uSpread * 5.2 + t * 1.8 + uNorm * 3.8) * (0.15 + mid * 0.16) + (s1 - 0.5) * 0.09
  );
  // Flowing upper-right opening sweep
  listenP.y += pow(max(0.0, uSpread - 0.62), 1.5) * (0.20 + rms * 0.22);

  // ---- C. THINKING: Concentrated bright core + 5 organic 3D vortex filaments ----
  float streamId = floor(s0 * 5.0);
  float spin = t * (0.92 + 0.14 * streamId) * (mod(streamId, 2.0) < 0.5 ? 1.0 : -0.78);
  float coreMask = step(0.86, s3); // 14% forms the hot rotating core
  vec3 thinkP;
  if (coreMask > 0.5) {
    float rC = 0.02 + pow(s1, 0.85) * 0.16;
    float th = s2 * 6.28318 + t * 2.4;
    float ph = (lt - 0.5) * 3.14159 + sin(t * 1.6 + s0 * 6.28) * 0.45;
    thinkP = vec3(
      rC * cos(th) * cos(ph),
      rC * sin(th) * cos(ph),
      rC * sin(ph)
    );
  } else {
    float armAngle = streamId * 1.2566 + spin;
    float uRad = fract(s1 + t * 0.10 * (0.7 + 0.5 * s2));
    float radial = 0.10 + pow(uRad, 0.78) * 0.68;
    float twist = radial * 5.8 + sin(t * 1.15 + streamId * 1.7) * 0.48;
    float ang = armAngle + twist;
    float ribbonOffset = (uNorm - 0.5) * (0.065 + 0.055 * sin(radial * 8.0 + t * 2.0)) + (isWisp * 0.18 * (s2 - 0.5));
    float tilt = 0.42 + 0.38 * sin(t * 0.62 + streamId * 2.1);
    float x0 = (radial + ribbonOffset * 0.5) * cos(ang);
    float y0 = (radial + ribbonOffset * 0.5) * sin(ang);
    float z0 = sin(ang * 2.0 - t * 1.35) * (0.14 + radial * 0.20) + ribbonOffset;
    thinkP = vec3(
      x0,
      y0 * cos(tilt) - z0 * sin(tilt),
      y0 * sin(tilt) + z0 * cos(tilt)
    );
  }
  thinkP *= 1.0 + 0.045 * sin(t * 2.0);

  // ---- D. SPEAKING: Dynamic layered audio-wave ribbons driven by live FFT ----
  float uS = mix(clamp((aLogo.x / 0.77 + 1.0) * 0.5, 0.0, 1.0), s1, 0.45);
  float layer = floor(s0 * 3.0); // 3 intersecting luminous wave sheets
  float layerPhase = layer * 2.094 + t * (2.5 + layer * 0.5);
  float specS = sampleSpec(abs(uS * 2.0 - 1.0));
  float env = sin(uS * 3.14159);
  float baseAmp = 0.075 + low * 0.22 + rms * 0.25;
  float waveA = sin(uS * (10.0 + layer * 2.4) - layerPhase) * (baseAmp + mid * 0.15);
  float waveB = sin(uS * 19.0 + t * 4.5 + s2 * 1.8) * (0.018 + specS * 0.12 + high * 0.055);
  float sheetOffset = (layer - 1.0) * 0.09 * (0.55 + 0.65 * rms) + (uNorm - 0.5) * (0.055 + isWisp * 0.20 + high * 0.05);
  vec3 speakP = vec3(
    (uS - 0.5) * 1.62 * (1.0 + low * 0.05),
    (waveA + waveB) * (0.38 + 0.85 * env) + sheetOffset * 0.52,
    (layer - 1.0) * 0.14 + cos(uS * 7.5 + layerPhase) * (0.08 + mid * 0.12) + (s2 - 0.5) * (0.04 + high * 0.10)
  );
  speakP.y += pow(max(0.0, 1.0 - abs(uS - 0.50) * 3.0), 1.9) * (0.11 + rms * 0.21);

  // ---- E. EXECUTING: Focused diagonal upward-right directional stream ----
  float prog = uW1.w;
  float flowSpeed = prog >= 0.0 ? (0.36 + prog * 0.50) : 0.48;
  float pFlow = fract(s1 + lt * 0.45 + t * flowSpeed);
  vec2 dir = normalize(vec2(0.80, 0.58));
  vec2 perp = vec2(-dir.y, dir.x);
  float along = (pFlow - 0.50) * 1.62;
  // Wide fiery tail narrowing smoothly into a razor-sharp arrowhead tip at upper-right
  float funnel = mix(0.38, 0.014, pow(pFlow, 1.10));
  if (isWisp > 0.5) funnel *= 1.65;
  float lane = (s0 - 0.5) * 1.85;
  float curve = sin(pFlow * 5.2 - t * 3.4 + s2 * 2.4) * 0.055 * (1.0 - pFlow * 0.72);
  vec2 exec2 = dir * along + perp * (lane * funnel + curve);
  vec3 execP = vec3(exec2.x, exec2.y, (s3 - 0.5) * funnel * 0.78 + cos(pFlow * 6.0 - t * 2.8) * 0.035);

  // ---- F. WAITING: Calm partially expanded open arch with slow breathing pulse ----
  float waitPulse = 1.0 + 0.075 * sin(t * 1.85);
  vec3 waitP = aLogo.xyz * (1.14 * waitPulse);
  waitP.x += side * 0.06 * lt;
  waitP.y += 0.03 * sin(lt * 3.5 + t * 1.2);
  waitP.z += sin(t * 1.0 + s0 * 6.28318) * 0.05;

  // ---- G. SLEEPING / MUTED: Compact resting low-energy logo ----
  vec3 sleepP = aLogo.xyz * (0.76 + 0.008 * sin(t * 0.55));
  sleepP.z *= 0.45;

  // ---- H. MONITORING: slow orbital ring sweep while a background
  // watcher waits on an external signal (calm, periodic, low energy) ----
  float monAng = s1 * 6.28318 + t * 0.45 + lt * 1.2;
  float monR = 0.62 + 0.16 * sin(t * 0.7 + s2 * 6.28318);
  vec3 monP = vec3(
    cos(monAng) * monR,
    sin(monAng) * monR * 0.72 + (s0 - 0.5) * 0.05,
    sin(monAng * 2.0 - t * 0.8) * 0.12
  );

  // ---- COMPOSITE CONCURRENT STATE BLEND ----
  float wSum = uW0.x + uW0.y + uW0.z + uW0.w + uW1.x + uW1.y + uW1.z + uMonitoring;
  float invW = wSum > 0.0001 ? 1.0 / wSum : 1.0;
  vec3 target = (
    idleP * uW0.x +
    listenP * uW0.y +
    thinkP * uW0.z +
    speakP * uW0.w +
    execP * uW1.x +
    waitP * uW1.y +
    sleepP * uW1.z +
    monP * uMonitoring
  ) * invW;

  // When executing concurrently with speaking/listening, bias a subset of fine particles
  // into subtle background directional streams so both states read simultaneously.
  if (uW1.x > 0.15 && (uW0.w > 0.35 || uW0.y > 0.35) && isWisp > 0.5) {
    target = mix(target, execP, 0.72);
  }

  // ---- TRANSIENT PULSES (interruptible) ----
  // Wake word detection: radial energy expansion wave from apex
  if (uPulses.x > 0.001) {
    vec3 fromApex = aLogo.xyz - vec3(0.0, 0.52, 0.0);
    float distA = length(fromApex);
    float wave = exp(-pow((distA - (1.2 - uPulses.x) * 1.35) * 4.5, 2.0));
    target += normalize(fromApex + vec3(0.0001)) * wave * uPulses.x * 0.24;
  }
  // Task completed: crisp logo reconstruction + outward celebratory spark halo
  if (uPulses.y > 0.001) {
    float expand = sin(uPulses.y * 3.14159) * (0.09 + isWisp * 0.28);
    target = mix(target, aLogo.xyz * (1.0 + expand), min(1.0, uPulses.y * 0.85));
  }
  // Error: restrained brief tremor disturbance
  if (uPulses.z > 0.001) {
    float jitter = sin(t * 26.0 + s0 * 40.0 + lt * 14.0) * 0.055 * uPulses.z;
    target.x += jitter;
    target.y += cos(t * 21.0 + s1 * 32.0) * 0.025 * uPulses.z;
  }

  // Scale into viewport space
  target *= uScale;

  // ---- PHYSICAL SPRING-DAMPER INTEGRATION ----
  float activeEnergy = clamp(uW0.y + uW0.z + uW0.w + uW1.x, 0.0, 1.0);
  float stiffness = mix(mix(20.0, 11.0, uW1.z), 32.0, activeEnergy) / mass;
  if (uPulses.y > 0.1) stiffness += 18.0;
  float damping = mix(6.8, 5.4, activeEnergy);

  vec3 vel = aVel;
  vec3 acc = (target - aPos) * stiffness;

  // Coherent curl-like organic turbulence
  float turbAmp = (0.06 * uIdleMotion + 0.14 * uW0.z + 0.10 * (uW0.y + uW0.w) * (0.35 + rms) + 0.08 * uW1.x) * (1.0 - 0.82 * uW1.z) * uScale;
  acc += flowField(aPos * (2.6 / max(0.25, uScale)), t) * turbAmp;

  // Hover pointer interaction (gentle local swirl + deflection)
  if (uPointer.z > 0.5) {
    vec2 dp = aPos.xy - uPointer.xy;
    float d = length(dp) + 0.001;
    float radius = 0.28 * uScale;
    if (d < radius) {
      float fall = 1.0 - d / radius;
      fall = fall * fall;
      vec2 push = dp / d;
      vec2 swirl = vec2(-push.y, push.x);
      acc.xy += (push * 0.9 + swirl * 0.45) * fall * uScale * 2.2 / mass;
    }
  }

  // Click energy ripple wave
  if (uPointer.w >= 0.0 && uPointer.w < 1.2) {
    vec2 rp = aPos.xy - uRipplePos;
    float rd = length(rp) + 0.001;
    float ringR = uPointer.w * 0.95 * uScale;
    float band = exp(-pow((rd - ringR) / (0.11 * uScale), 2.0));
    float fade = 1.0 - uPointer.w / 1.2;
    acc.xy += (rp / rd) * band * fade * uScale * 5.8 / mass;
    acc.z += band * fade * 0.9 * uScale * (s2 - 0.5);
  }

  // Subtle drag inertia from moving the floating overlay window
  acc.xy -= uDragVel * (0.9 / mass);

  vel += acc * dt;
  vel *= exp(-damping * dt);
  // Clamp extreme speeds to stay visually coherent
  float maxSpeed = 3.2 * max(0.35, uScale);
  float sp = length(vel);
  if (sp > maxSpeed) vel *= maxSpeed / sp;

  vec3 nextPos = aPos + vel * dt;
  vNewPos = nextPos;
  vNewVel = vel;
}
`

const RENDER_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aVel;
layout(location = 2) in vec4 aLogo;   // x, y, z, t
layout(location = 3) in vec4 aMeta;   // side, edge, uNorm, mass
layout(location = 4) in vec4 aSeed;   // s0, s1, s2, s3
layout(location = 5) in vec4 aColor;  // r, g, b, baseSize

uniform float uTime;
uniform float uAspect;
uniform float uDpr;
uniform float uPointScale;
uniform float uGlow;
uniform float uColorMix;      // 0=ARISE original gold/orange/red, 1=custom accent
uniform vec3 uPrimaryColor;
uniform vec3 uSecondaryColor;
uniform vec4 uW0;             // idle, listening, thinking, speaking
uniform vec4 uW1;             // executing, waiting, sleeping, progress
uniform vec3 uPulses;         // wake, completed, error
uniform float uMonitoring;    // dedicated monitoring channel
uniform vec4 uAudio;          // rms, low, mid, high

out vec3 vColor;
out float vAlpha;
out float vHot;

void main() {
  // Subtle perspective projection for volumetric 3D depth
  float yaw = sin(uTime * 0.35) * (0.06 + 0.16 * uW0.z);
  float c = cos(yaw), s = sin(yaw);
  vec3 p = vec3(aPos.x * c + aPos.z * s, aPos.y, -aPos.x * s + aPos.z * c);

  float camZ = 2.6;
  float depth = max(0.65, camZ - p.z);
  float persp = 2.15 / depth;

  vec2 ndc = vec2(p.x * persp / max(0.4, uAspect), p.y * persp);
  gl_Position = vec4(ndc, clamp(-p.z * 0.5, -0.99, 0.99), 1.0);

  float lt = aLogo.w;
  float edge = aMeta.y;
  float isWisp = step(1.5, edge);
  float isEdge = step(0.5, edge) * (1.0 - isWisp);
  float speed = length(aVel);

  // Exact original ARISE gradient (golden apex -> orange -> deep crimson-red tips)
  vec3 baseCol = aColor.rgb;
  // Enrich fiery saturation across active states (golden hot core, deep red-orange wings)
  baseCol.r = min(1.0, baseCol.r * 1.08);
  baseCol.g = pow(max(0.0, baseCol.g), 1.18);
  baseCol.b = baseCol.b * 0.55;
  // Center hot gold for thinking vortex core & executing arrowhead tip
  float coreBoost = uW0.z * exp(-dot(aPos.xy, aPos.xy) * 14.0) +
                    uW1.x * smoothstep(0.0, 0.55, aPos.x * 0.8 + aPos.y * 0.6);
  vec3 themeCol = mix(uPrimaryColor, uSecondaryColor, pow(lt, 0.9));
  vec3 col = mix(baseCol, themeCol, uColorMix);
  // Monitoring: gentle periodic brightening sweeping outward from centre.
  col *= 1.0 + uMonitoring * 0.10 * sin(uTime * 2.0 - length(aPos.xy) * 6.0);

  // Boost warm golden-orange highlights during energy surges, high-freq speech, or fast flow
  float energy = uAudio.x * (uW0.y + uW0.w) + uPulses.x * 0.9 + uPulses.y * 0.75 + coreBoost * 0.9;
  float hot = clamp(
    pow(1.0 - lt, 2.8) * 0.35 +
    coreBoost * 0.55 +
    uAudio.w * 0.40 * (uW0.y + uW0.w) +
    aSeed.x * 0.16 * energy +
    uPulses.x * 0.45 +
    uPulses.y * 0.35,
    0.0,
    1.0
  );
  // Fiery amber-gold highlight (keeps rich orange/red tone instead of washing pale white)
  col = mix(col, vec3(1.0, 0.78, 0.16), hot * 0.42);

  // Restrained crimson-amber shift on error pulse
  if (uPulses.z > 0.01) {
    col = mix(col, vec3(1.0, 0.22, 0.14), clamp(uPulses.z * 0.72, 0.0, 0.78));
  }

  // Sleeping / muted dims gently
  float sleepDim = mix(1.0, 0.42, uW1.z);
  float shimmer = 0.84 + 0.16 * sin(uTime * (2.2 + aSeed.y * 3.0) + aSeed.z * 6.28318);
  float bright = (0.72 + 0.36 * uGlow + energy * 0.45) * shimmer * sleepDim;

  vColor = col * bright;
  vHot = hot;
  vAlpha = clamp((isWisp > 0.5 ? 0.34 : isEdge > 0.5 ? 0.88 : 0.74) * sleepDim * (0.85 + 0.28 * uGlow), 0.08, 1.0);

  float sz = aColor.w * uPointScale * uDpr * (persp * 0.85) * (1.0 + 0.22 * uAudio.x * (uW0.y + uW0.w) + 0.25 * uPulses.x);
  gl_PointSize = clamp(sz, 1.15 * uDpr, 11.5 * uDpr);
}
`

const RENDER_FRAG = `#version 300 es
precision highp float;

in vec3 vColor;
in float vAlpha;
in float vHot;

uniform float uGlow;

out vec4 fragColor;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  // Crisp bright pinpoint core + smooth soft emissive halo (avoids large blurry blobs)
  float core = exp(-r * r * 14.0);
  float halo = exp(-r * r * 3.4) * (0.34 * uGlow);
  float alpha = clamp((core + halo) * vAlpha, 0.0, 1.0);
  vec3 rgb = vColor * (core * (1.15 + vHot * 0.55) + halo * 0.72);
  // Premultiplied additive-friendly output for true transparent Electron desktop compositing
  fragColor = vec4(rgb, alpha * 0.78);
}
`

function compileShader(gl, type, src) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh)
    gl.deleteShader(sh)
    throw Error('Particle shader error: ' + info)
  }
  return sh
}

function linkProgram(gl, vsSrc, fsSrc, varyings) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  if (varyings) gl.transformFeedbackVaryings(prog, varyings, gl.SEPARATE_ATTRIBS)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog)
    gl.deleteProgram(prog)
    throw Error('Particle program link error: ' + info)
  }
  return prog
}

// Dummy minimal fragment shader required for Transform Feedback program linking in WebGL 2
const TF_FRAG = `#version 300 es
precision lowp float;
out vec4 o;
void main(){ o = vec4(0.0); }
`

function createParticleEngine(canvas, options = {}) {
  const logoMod = options.logo || (typeof window !== 'undefined' ? window.AriseLogo : require('./logo'))
  const stateHub = options.stateHub
  const audio = options.audio

  const cfg = {
    enabled: true,
    quality: 'auto',      // 'auto' | 'low' | 'medium' | 'high' | 'ultra'
    colorMode: 'arise',   // 'arise' | 'theme'
    primaryColor: '#f3bc0b',
    secondaryColor: '#ec3e16',
    glow: 1.0,
    speed: 1.0,
    audioSensitivity: 1.0,
    idleMotion: 1.0,
    pointerEnabled: true,
    reduceMotion: false,
    powerSave: false,
    scale: 1.0,
    ...options.config
  }

  // Adaptive quality tracking
  const tiers = ['low', 'medium', 'high', 'ultra']
  let activeTier = cfg.quality === 'auto'
    ? ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency >= 10) ? 'high' : 'medium')
    : (PARTICLE_QUALITY_PRESETS[cfg.quality] ? cfg.quality : 'medium')
  let count = PARTICLE_QUALITY_PRESETS[activeTier]
  let dprCap = 2.0

  // Runtime metrics
  const metrics = {
    backend: 'none',
    fps: 0,
    frameMs: 0,
    p95Ms: 0,
    particles: 0,
    tier: activeTier
  }
  const frameSamples = new Float32Array(60)
  let frameSampleIdx = 0
  let frameSampleCount = 0
  let emaMs = 16.6
  let framesSinceAdjust = 0
  let lastMetricPush = 0

  // Animation state
  let raf = 0
  let running = false
  let visible = true
  let lastTime = 0
  let simTime = 0
  let lastRenderAt = 0

  // Pointer & drag interaction state (world coordinates)
  const pointer = { x: 0, y: 0, active: 0, rippleAge: -1, rx: 0, ry: 0 }
  const dragVel = { x: 0, y: 0 }

  // WebGL 2 resources
  let gl = null
  let simProg = null, renderProg = null
  let simLocs = null, renderLocs = null
  let staticBuf = { logo: null, meta: null, seed: null, color: null }
  let ping = 0
  let posBuf = [null, null]
  let velBuf = [null, null]
  let simVao = [null, null]
  let renderVao = [null, null]
  let tf = [null, null]

  // Canvas 2D fallback state
  let ctx2d = null
  let fallbackData = null
  let fallbackPos = null
  let fallbackVel = null

  function hexVec3(hex, fallback) {
    return logoMod.hexToRgb01(hex || fallback)
  }

  function releaseGlBuffers() {
    if (!gl) return
    for (let i = 0; i < 2; i++) {
      if (posBuf[i]) gl.deleteBuffer(posBuf[i])
      if (velBuf[i]) gl.deleteBuffer(velBuf[i])
      if (simVao[i]) gl.deleteVertexArray(simVao[i])
      if (renderVao[i]) gl.deleteVertexArray(renderVao[i])
      if (tf[i]) gl.deleteTransformFeedback(tf[i])
      posBuf[i] = velBuf[i] = simVao[i] = renderVao[i] = tf[i] = null
    }
    for (const k of Object.keys(staticBuf)) {
      if (staticBuf[k]) gl.deleteBuffer(staticBuf[k])
      staticBuf[k] = null
    }
  }

  function buildGlParticles(n) {
    releaseGlBuffers()
    const data = logoMod.buildLogoParticles(n)
    count = data.count
    metrics.particles = count
    metrics.tier = activeTier

    // Initial positions start directly on the exact ARISE logo silhouette
    const initPos = new Float32Array(count * 3)
    const initVel = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      initPos[i * 3 + 0] = data.logoPos[i * 4 + 0] * cfg.scale
      initPos[i * 3 + 1] = data.logoPos[i * 4 + 1] * cfg.scale
      initPos[i * 3 + 2] = data.logoPos[i * 4 + 2] * cfg.scale
    }

    const mkBuf = (arr, usage) => {
      const b = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, arr, usage)
      return b
    }

    staticBuf.logo = mkBuf(data.logoPos, gl.STATIC_DRAW)
    staticBuf.meta = mkBuf(data.meta, gl.STATIC_DRAW)
    staticBuf.seed = mkBuf(data.seeds, gl.STATIC_DRAW)
    staticBuf.color = mkBuf(data.color, gl.STATIC_DRAW)

    for (let i = 0; i < 2; i++) {
      posBuf[i] = mkBuf(initPos, gl.DYNAMIC_COPY)
      velBuf[i] = mkBuf(initVel, gl.DYNAMIC_COPY)
    }

    for (let i = 0; i < 2; i++) {
      // Simulation VAO reads from buffer i
      const sv = gl.createVertexArray()
      gl.bindVertexArray(sv)
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf[i])
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, velBuf[i])
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf.logo)
      gl.enableVertexAttribArray(2)
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf.meta)
      gl.enableVertexAttribArray(3)
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf.seed)
      gl.enableVertexAttribArray(4)
      gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0)
      simVao[i] = sv

      // Render VAO reads from buffer i + color
      const rv = gl.createVertexArray()
      gl.bindVertexArray(rv)
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf[i])
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, velBuf[i])
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf.logo)
      gl.enableVertexAttribArray(2)
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf.meta)
      gl.enableVertexAttribArray(3)
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf.seed)
      gl.enableVertexAttribArray(4)
      gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf.color)
      gl.enableVertexAttribArray(5)
      gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 0, 0)
      renderVao[i] = rv

      // Transform feedback target writes into buffer i
      const f = gl.createTransformFeedback()
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, f)
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, posBuf[i])
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 1, velBuf[i])
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null)
      tf[i] = f
    }
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    ping = 0
  }

  function initWebGL2() {
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        powerPreference: cfg.powerSave ? 'low-power' : 'default'
      })
      if (!gl) return false

      simProg = linkProgram(gl, SIM_VERT, TF_FRAG, ['vNewPos', 'vNewVel'])
      renderProg = linkProgram(gl, RENDER_VERT, RENDER_FRAG)

      simLocs = {
        uTime: gl.getUniformLocation(simProg, 'uTime'),
        uDt: gl.getUniformLocation(simProg, 'uDt'),
        uSpeed: gl.getUniformLocation(simProg, 'uSpeed'),
        uIdleMotion: gl.getUniformLocation(simProg, 'uIdleMotion'),
        uAudioSens: gl.getUniformLocation(simProg, 'uAudioSens'),
        uW0: gl.getUniformLocation(simProg, 'uW0'),
        uW1: gl.getUniformLocation(simProg, 'uW1'),
        uMonitoring: gl.getUniformLocation(simProg, 'uMonitoring'),
        uPulses: gl.getUniformLocation(simProg, 'uPulses'),
        uAudio: gl.getUniformLocation(simProg, 'uAudio'),
        uSpec: gl.getUniformLocation(simProg, 'uSpec[0]'),
        uPointer: gl.getUniformLocation(simProg, 'uPointer'),
        uRipplePos: gl.getUniformLocation(simProg, 'uRipplePos'),
        uDragVel: gl.getUniformLocation(simProg, 'uDragVel'),
        uScale: gl.getUniformLocation(simProg, 'uScale')
      }
      renderLocs = {
        uTime: gl.getUniformLocation(renderProg, 'uTime'),
        uAspect: gl.getUniformLocation(renderProg, 'uAspect'),
        uDpr: gl.getUniformLocation(renderProg, 'uDpr'),
        uPointScale: gl.getUniformLocation(renderProg, 'uPointScale'),
        uGlow: gl.getUniformLocation(renderProg, 'uGlow'),
        uColorMix: gl.getUniformLocation(renderProg, 'uColorMix'),
        uPrimaryColor: gl.getUniformLocation(renderProg, 'uPrimaryColor'),
        uSecondaryColor: gl.getUniformLocation(renderProg, 'uSecondaryColor'),
        uW0: gl.getUniformLocation(renderProg, 'uW0'),
        uW1: gl.getUniformLocation(renderProg, 'uW1'),
        uMonitoring: gl.getUniformLocation(renderProg, 'uMonitoring'),
        uPulses: gl.getUniformLocation(renderProg, 'uPulses'),
        uAudio: gl.getUniformLocation(renderProg, 'uAudio')
      }

      buildGlParticles(PARTICLE_QUALITY_PRESETS[activeTier])
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      gl.clearColor(0, 0, 0, 0)
      metrics.backend = 'webgl2-tf'
      canvas.addEventListener('webglcontextlost', e => {
        e.preventDefault()
        stop()
      })
      canvas.addEventListener('webglcontextrestored', () => {
        if (initWebGL2() && running) start()
      })
      return true
    } catch {
      gl = null
      return false
    }
  }

  function initFallback2D() {
    ctx2d = canvas.getContext('2d', { alpha: true })
    if (!ctx2d) return false
    const n = Math.min(2600, PARTICLE_QUALITY_PRESETS[activeTier])
    fallbackData = logoMod.buildLogoParticles(n)
    fallbackPos = new Float32Array(n * 2)
    fallbackVel = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) {
      fallbackPos[i * 2] = fallbackData.logoPos[i * 4]
      fallbackPos[i * 2 + 1] = fallbackData.logoPos[i * 4 + 1]
    }
    count = n
    metrics.particles = n
    metrics.backend = 'canvas2d'
    return true
  }

  function resize() {
    const rect = canvas.getBoundingClientRect()
    const w = Math.max(1, Math.round(rect.width || canvas.clientWidth || 180))
    const h = Math.max(1, Math.round(rect.height || canvas.clientHeight || 180))
    const dpr = Math.min(dprCap, (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1)
    const pw = Math.max(1, Math.round(w * dpr))
    const ph = Math.max(1, Math.round(h * dpr))
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw
      canvas.height = ph
    }
    return { w, h, pw, ph, dpr }
  }

  function adaptQuality(ms) {
    if (cfg.quality !== 'auto' || !gl || cfg.powerSave) return
    emaMs = emaMs * 0.92 + ms * 0.08
    framesSinceAdjust++
    if (framesSinceAdjust < 75) return
    const idx = tiers.indexOf(activeTier)
    if (emaMs > 20.5 && idx > 0) {
      activeTier = tiers[idx - 1]
      dprCap = Math.max(1.25, dprCap - 0.25)
      buildGlParticles(PARTICLE_QUALITY_PRESETS[activeTier])
      framesSinceAdjust = 0
    } else if (emaMs < 10.5 && idx < 2 && dprCap >= 1.5) {
      activeTier = tiers[idx + 1]
      buildGlParticles(PARTICLE_QUALITY_PRESETS[activeTier])
      framesSinceAdjust = 0
    }
  }

  function updateMetrics(now, dtMs) {
    frameSamples[frameSampleIdx] = dtMs
    frameSampleIdx = (frameSampleIdx + 1) % frameSamples.length
    if (frameSampleCount < frameSamples.length) frameSampleCount++
    if (now - lastMetricPush < 280) return
    lastMetricPush = now
    const filled = Array.from(frameSamples.subarray(0, frameSampleCount)).sort((a, b) => a - b)
    const p95 = filled[Math.floor(filled.length * 0.95)] || dtMs
    let sum = 0
    for (let i = 0; i < filled.length; i++) sum += filled[i]
    const avg = sum / Math.max(1, filled.length)
    metrics.frameMs = +avg.toFixed(2)
    metrics.p95Ms = +p95.toFixed(2)
    metrics.fps = avg > 0 ? Math.round(1000 / avg) : 0
    if (options.onMetrics) options.onMetrics({ ...metrics })
  }

  function renderFrame(now) {
    if (!running || !visible || !cfg.enabled) {
      raf = 0
      return
    }
    raf = requestAnimationFrame(renderFrame)

    const stSnap = stateHub ? stateHub.getSnapshot() : { primary: 'idle' }
    const isSleeping = stSnap.primary === 'sleeping'
    const minInterval = cfg.powerSave || cfg.reduceMotion ? 32 : isSleeping ? 48 : 0
    if (minInterval && now - lastRenderAt < minInterval) return

    const dt = lastTime ? Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000)) : 0.0167
    lastTime = now
    const t0 = performance.now()
    lastRenderAt = now

    const speed = (cfg.reduceMotion ? 0.35 : 1.0) * cfg.speed
    simTime += dt

    const hub = stateHub ? stateHub.step(dt, speed) : {
      weights: { idle: 1, listening: 0, thinking: 0, planning: 0, speaking: 0, executing: 0, monitoring: 0, recovery: 0, waiting: 0, sleeping: 0 },
      pulses: { wake: 0, completed: 0, error: 0 },
      primary: 'idle',
      progress: -1
    }
    const aud = audio ? (
      audio.state.source === 'mic' || audio.state.source === 'out'
        ? audio.state
        : audio.stepFallback(dt, simTime, cfg.audioSensitivity)
    ) : { rms: 0, low: 0, mid: 0, high: 0, spectrum: new Float32Array(16) }

    if (audio && (audio.state.source === 'mic' || audio.state.source === 'out')) {
      audio.stepFallback(dt, simTime, cfg.audioSensitivity)
    }

    if (pointer.rippleAge >= 0) {
      pointer.rippleAge += dt
      if (pointer.rippleAge > 1.25) pointer.rippleAge = -1
    }
    dragVel.x *= Math.exp(-8.5 * dt)
    dragVel.y *= Math.exp(-8.5 * dt)

    const { pw, ph, dpr } = resize()
    const aspect = pw / Math.max(1, ph)
    const w = hub.weights
    const p = hub.pulses
    const mon = w.monitoring || 0

    if (gl) {
      const next = 1 - ping
      const pCol = hexVec3(cfg.primaryColor, '#f3bc0b')
      const sCol = hexVec3(cfg.secondaryColor, '#ec3e16')

      // 1. GPU Transform Feedback physics pass (no fragment rasterization)
      gl.useProgram(simProg)
      gl.uniform1f(simLocs.uTime, simTime)
      gl.uniform1f(simLocs.uDt, dt)
      gl.uniform1f(simLocs.uSpeed, speed)
      gl.uniform1f(simLocs.uIdleMotion, cfg.reduceMotion ? 0.25 : cfg.idleMotion)
      gl.uniform1f(simLocs.uAudioSens, cfg.audioSensitivity)
      gl.uniform4f(simLocs.uW0, w.idle, w.listening, w.thinking, w.speaking)
      gl.uniform4f(simLocs.uW1, w.executing, w.waiting, w.sleeping, hub.progress)
      gl.uniform1f(simLocs.uMonitoring, mon)
      gl.uniform3f(simLocs.uPulses, p.wake, p.completed, p.error)
      gl.uniform4f(simLocs.uAudio, aud.rms, aud.low, aud.mid, aud.high)
      gl.uniform1fv(simLocs.uSpec, aud.spectrum)
      gl.uniform4f(simLocs.uPointer, pointer.x, pointer.y, cfg.pointerEnabled ? pointer.active : 0, pointer.rippleAge)
      gl.uniform2f(simLocs.uRipplePos, pointer.rx, pointer.ry)
      gl.uniform2f(simLocs.uDragVel, dragVel.x, dragVel.y)
      gl.uniform1f(simLocs.uScale, cfg.scale)

      gl.bindVertexArray(simVao[ping])
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf[next])
      gl.enable(gl.RASTERIZER_DISCARD)
      gl.beginTransformFeedback(gl.POINTS)
      gl.drawArrays(gl.POINTS, 0, count)
      gl.endTransformFeedback()
      gl.disable(gl.RASTERIZER_DISCARD)
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null)

      // 2. Render luminous additive particles over transparent desktop buffer
      gl.viewport(0, 0, pw, ph)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.useProgram(renderProg)
      gl.uniform1f(renderLocs.uTime, simTime)
      gl.uniform1f(renderLocs.uAspect, aspect)
      gl.uniform1f(renderLocs.uDpr, dpr)
      // Scale sprite size subtly with density so low/medium/high all feel equally lush
      const densityFactor = Math.sqrt(22000 / Math.max(4000, count))
      const sizeScale = Math.max(0.7, Math.min(1.65, (Math.min(pw, ph) / dpr / 180) * 1.15 * densityFactor))
      gl.uniform1f(renderLocs.uPointScale, sizeScale)
      gl.uniform1f(renderLocs.uGlow, cfg.glow)
      gl.uniform1f(renderLocs.uColorMix, cfg.colorMode === 'theme' ? 0.92 : 0.0)
      gl.uniform3f(renderLocs.uPrimaryColor, pCol[0], pCol[1], pCol[2])
      gl.uniform3f(renderLocs.uSecondaryColor, sCol[0], sCol[1], sCol[2])
      gl.uniform4f(renderLocs.uW0, w.idle, w.listening, w.thinking, w.speaking)
      gl.uniform4f(renderLocs.uW1, w.executing, w.waiting, w.sleeping, hub.progress)
      gl.uniform1f(renderLocs.uMonitoring, mon)
      gl.uniform3f(renderLocs.uPulses, p.wake, p.completed, p.error)
      gl.uniform4f(renderLocs.uAudio, aud.rms, aud.low, aud.mid, aud.high)

      gl.bindVertexArray(renderVao[next])
      gl.drawArrays(gl.POINTS, 0, count)
      gl.bindVertexArray(null)

      ping = next
    } else if (ctx2d && fallbackData) {
      ctx2d.clearRect(0, 0, pw, ph)
      ctx2d.globalCompositeOperation = 'lighter'
      const cx = pw * 0.5, cy = ph * 0.5, sc = Math.min(pw, ph) * 0.62 * cfg.scale
      const alpha = 1 - Math.exp(-8 * dt)
      for (let i = 0; i < count; i++) {
        const lx = fallbackData.logoPos[i * 4], ly = fallbackData.logoPos[i * 4 + 1]
        const lt = fallbackData.logoPos[i * 4 + 3]
        const wave = Math.sin(simTime * 2.5 + lt * 6) * 0.02 * (1 + aud.rms * 6 * (w.speaking + w.listening))
        const tx = lx + wave, ty = ly + Math.cos(simTime * 1.4 + lt * 4) * 0.02
        fallbackPos[i * 2] += (tx - fallbackPos[i * 2]) * alpha
        fallbackPos[i * 2 + 1] += (ty - fallbackPos[i * 2 + 1]) * alpha
        const sx = cx + fallbackPos[i * 2] * sc
        const sy = cy - fallbackPos[i * 2 + 1] * sc
        const r = Math.round(fallbackData.color[i * 4] * 255)
        const g = Math.round(fallbackData.color[i * 4 + 1] * 255)
        const b = Math.round(fallbackData.color[i * 4 + 2] * 255)
        ctx2d.fillStyle = `rgba(${r},${g},${b},${0.65 * (1 - 0.5 * w.sleeping)})`
        ctx2d.fillRect(sx, sy, Math.max(1, dpr), Math.max(1, dpr))
      }
      ctx2d.globalCompositeOperation = 'source-over'
    }

    const workMs = performance.now() - t0
    const totalMs = Math.max(workMs, dt * 1000)
    adaptQuality(totalMs)
    updateMetrics(now, totalMs)
  }

  function start() {
    if (!cfg.enabled || !visible) return
    if (!gl && !ctx2d) {
      if (!initWebGL2()) initFallback2D()
    }
    if (running) return
    running = true
    lastTime = 0
    if (!raf) raf = requestAnimationFrame(renderFrame)
  }

  function stop() {
    running = false
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  function setVisible(on) {
    visible = !!on
    if (visible && cfg.enabled) start()
    else stop()
  }

  function updateConfig(next = {}) {
    const prevQuality = cfg.quality
    const prevEnabled = cfg.enabled
    Object.assign(cfg, next)
    if (next.quality && next.quality !== prevQuality) {
      activeTier = cfg.quality === 'auto'
        ? ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency >= 10) ? 'high' : 'medium')
        : (PARTICLE_QUALITY_PRESETS[cfg.quality] ? cfg.quality : 'medium')
      if (gl) buildGlParticles(PARTICLE_QUALITY_PRESETS[activeTier])
    }
    if (cfg.enabled !== prevEnabled) {
      if (cfg.enabled && visible) start()
      else stop()
    }
  }

  function toWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return { x: 0, y: 0 }
    const aspect = rect.width / rect.height
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2
    return { x: nx * aspect * 1.2, y: ny * 1.2 }
  }

  function onPointerMove(clientX, clientY) {
    const w = toWorld(clientX, clientY)
    pointer.x = w.x
    pointer.y = w.y
    pointer.active = 1
  }

  function onPointerLeave() {
    pointer.active = 0
  }

  function onPointerClick(clientX, clientY) {
    const w = toWorld(clientX, clientY)
    pointer.rx = w.x
    pointer.ry = w.y
    pointer.rippleAge = 0
  }

  function injectDrag(dx, dy) {
    dragVel.x = Math.max(-2.4, Math.min(2.4, dragVel.x + dx * 0.03))
    dragVel.y = Math.max(-2.4, Math.min(2.4, dragVel.y - dy * 0.03))
  }

  function destroy() {
    stop()
    releaseGlBuffers()
    if (gl) {
      if (simProg) gl.deleteProgram(simProg)
      if (renderProg) gl.deleteProgram(renderProg)
      simProg = renderProg = null
      gl = null
    }
    ctx2d = null
  }

  return {
    start,
    stop,
    setVisible,
    updateConfig,
    onPointerMove,
    onPointerLeave,
    onPointerClick,
    injectDrag,
    resize,
    destroy,
    getMetrics: () => ({ ...metrics }),
    presets: PARTICLE_QUALITY_PRESETS
  }
}

const ARISE_PARTICLE_ENGINE = {
  PARTICLE_QUALITY_PRESETS,
  SIM_VERT,
  RENDER_VERT,
  RENDER_FRAG,
  createParticleEngine
}

if (typeof module !== 'undefined' && module.exports) module.exports = ARISE_PARTICLE_ENGINE
if (typeof window !== 'undefined') window.AriseParticleEngine = ARISE_PARTICLE_ENGINE
