/**
 * The small synthesis toolbox behind Hermione's sound kit (sounds.mjs) and
 * composer (score.mjs): stereo buffers, filters, envelopes, a reverb, a
 * ping-pong delay, WAV writing, and the motion-graphics sound effects.
 * Pure JavaScript, 48 kHz, deterministic (seeded random).
 */

export const SR = 48000
export const TAU = Math.PI * 2

let seedState = 7
/** Seeded random 0…1 — the same sound on every run. */
export const rand = () => ((seedState = (seedState * 16807) % 2147483647) - 1) / 2147483646
export function reseed(n) {
  seedState = Math.abs(Math.floor(n)) % 2147483646 || 7
}
export const noise = () => rand() * 2 - 1
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
export const midi = (n) => 440 * Math.pow(2, (n - 69) / 12)

/** A stereo buffer of `seconds`. */
export const buffer = (seconds) => [
  new Float32Array(Math.ceil(seconds * SR)),
  new Float32Array(Math.ceil(seconds * SR)),
]

/** State-variable filter; cutoff can change every sample. */
export function svf() {
  let low = 0
  let band = 0
  return (x, cutoff, q = 0.7, mode = 'low') => {
    const f = 2 * Math.sin((Math.PI * clamp(cutoff, 20, SR / 6)) / SR)
    low += f * band
    const high = x - low - band / q
    band += f * high
    return mode === 'low' ? low : mode === 'band' ? band : high
  }
}

/** Add a mono signal fn(t, i) into the buffer from `at` seconds, panned (-1 … 1). */
export function add(buf, at, seconds, fn, pan = 0, gain = 1) {
  const start = Math.max(0, Math.floor(at * SR))
  const n = Math.min(Math.ceil(seconds * SR), buf[0].length - start)
  const l = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * gain
  const r = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * gain
  for (let i = 0; i < n; i++) {
    const v = fn(i / SR, i)
    buf[0][start + i] += v * l
    buf[1][start + i] += v * r
  }
}

/** Add a stereo buffer into another at `at` seconds. */
export function mixInto(dst, src, at, gain = 1) {
  const start = Math.floor(at * SR)
  for (let c = 0; c < 2; c++) {
    const d = dst[c]
    const s = src[c]
    for (let i = Math.max(0, -start); i < s.length && start + i < d.length; i++) d[start + i] += s[i] * gain
  }
}

/** Attack/decay envelope: exponential decay after a linear attack. */
export const env = (t, attack, decay) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay))

/** Peak of a stereo buffer. */
export function peakOf(buf) {
  let p = 0
  for (const ch of buf) for (let i = 0; i < ch.length; i++) p = Math.max(p, Math.abs(ch[i]))
  return p
}

/** Normalise to a peak of `peakDb` dBFS and fade the very ends (no clicks). */
export function finish(buf, fade = 0.005, peakDb = -3) {
  const peak = peakOf(buf)
  const g = peak > 0 ? Math.pow(10, peakDb / 20) / peak : 1
  const f = Math.max(1, Math.floor(fade * SR))
  for (const ch of buf) {
    for (let i = 0; i < ch.length; i++) ch[i] = ch[i] * g * Math.min(1, i / f, (ch.length - 1 - i) / f)
  }
  return buf
}

/** 16-bit stereo WAV. */
export function wav(buf) {
  const n = buf[0].length
  const out = Buffer.alloc(44 + n * 4)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + n * 4, 4)
  out.write('WAVE', 8)
  out.write('fmt ', 12)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(2, 22)
  out.writeUInt32LE(SR, 24)
  out.writeUInt32LE(SR * 4, 28)
  out.writeUInt16LE(4, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    out.writeInt16LE(Math.round(clamp(buf[0][i], -1, 1) * 32767), 44 + i * 4)
    out.writeInt16LE(Math.round(clamp(buf[1][i], -1, 1) * 32767), 46 + i * 4)
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Effects: reverb and delay                                           */
/* ------------------------------------------------------------------ */

/** Freeverb-style stereo reverb (8 combs + 4 all-passes per side). Returns the wet signal. */
export function reverb(input, { room = 0.8, damp = 0.35 } = {}) {
  const scale = SR / 44100
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
  const passes = [556, 441, 341, 225]
  const feedback = room * 0.28 + 0.7
  const d1 = damp * 0.4
  const n = input[0].length
  const out = [new Float32Array(n), new Float32Array(n)]
  for (let c = 0; c < 2; c++) {
    const spread = c ? 23 : 0
    const cb = combs.map((len) => ({ buf: new Float32Array(Math.round((len + spread) * scale)), i: 0, store: 0 }))
    const ap = passes.map((len) => ({ buf: new Float32Array(Math.round((len + spread) * scale)), i: 0 }))
    const x = input[0]
    const y = input[1]
    const o = out[c]
    for (let s = 0; s < n; s++) {
      const inp = (x[s] + y[s]) * 0.015
      let acc = 0
      for (const k of cb) {
        const v = k.buf[k.i]
        k.store = v * (1 - d1) + k.store * d1
        k.buf[k.i] = inp + k.store * feedback
        if (++k.i >= k.buf.length) k.i = 0
        acc += v
      }
      for (const k of ap) {
        const v = k.buf[k.i]
        k.buf[k.i] = acc + v * 0.5
        acc = v - acc
        if (++k.i >= k.buf.length) k.i = 0
      }
      o[s] = acc * 3
    }
  }
  return out
}

/** Ping-pong delay (left, then right, …) with a darkening feedback. Returns the wet signal. */
export function pingPong(input, seconds, feedback = 0.38, tone = 3500) {
  const d = Math.max(1, Math.round(seconds * SR))
  const n = input[0].length
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const out = [new Float32Array(n), new Float32Array(n)]
  const a = Math.exp((-TAU * tone) / SR)
  let lpL = 0
  let lpR = 0
  for (let i = 0; i < n; i++) {
    const tapL = i >= d ? L[i - d] : 0
    const tapR = i >= d ? R[i - d] : 0
    lpL = tapL * (1 - a) + lpL * a
    lpR = tapR * (1 - a) + lpR * a
    L[i] = (input[0][i] + input[1][i]) * 0.5 + lpR * feedback
    R[i] = lpL * feedback
    out[0][i] = tapL
    out[1][i] = tapR
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Sound effects (the kit; the composer uses them as hits too)         */
/* ------------------------------------------------------------------ */

export const SFX = {
  /** Air moving past: band-passed noise sweeping up then down (0.7 s). */
  whoosh() {
    const b = buffer(0.7)
    const fl = svf()
    const fr = svf()
    add(b, 0, 0.7, (t) => {
      const p = t / 0.7
      const cut = 300 + 3200 * Math.sin(Math.PI * Math.pow(p, 0.8))
      const e = Math.sin(Math.PI * Math.pow(p, 0.7)) ** 2
      return (fl(noise(), cut, 1.4, 'band') + 0.4 * fr(noise(), cut * 1.5, 2, 'band')) * e
    })
    return b
  },
  /** A quick swipe for slides and wipes (0.3 s). */
  swipe() {
    const b = buffer(0.3)
    const f = svf()
    add(b, 0, 0.3, (t) => f(noise(), 1500 + 6000 * (t / 0.3), 1.2, 'band') * Math.sin((Math.PI * t) / 0.3) ** 1.5, 0.2)
    return b
  },
  /** Build-up before a reveal: rising noise and tone (2 s). */
  riser() {
    const b = buffer(2)
    const f = svf()
    let ph = 0
    add(b, 0, 2, (t) => {
      const p = t / 2
      ph += (TAU * (180 + 900 * p * p)) / SR
      return (f(noise(), 400 + 7000 * p * p, 1.5, 'band') * 0.8 + Math.sin(ph) * 0.25) * Math.pow(p, 2.2)
    })
    return b
  },
  /** Reversed cymbal swell (1.5 s), ends on the downbeat. */
  reverse() {
    const b = buffer(1.5)
    const f = svf()
    add(b, 0, 1.5, (t) => f(noise(), 6000, 0.7, 'high') * Math.pow(t / 1.5, 3))
    return b
  },
  /** Bubbly pop for elements appearing (0.12 s). */
  pop() {
    const b = buffer(0.15)
    let ph = 0
    add(b, 0, 0.15, (t) => {
      ph += (TAU * (900 * Math.exp(-t * 30) + 220)) / SR
      return Math.sin(ph) * env(t, 0.002, 0.035)
    })
    return b
  },
  /** UI click (0.04 s). */
  click() {
    const b = buffer(0.05)
    const f = svf()
    add(
      b,
      0,
      0.05,
      (t) => (f(noise(), 4000, 0.8, 'high') * 0.6 + Math.sin(TAU * 1800 * t) * 0.5) * env(t, 0.0005, 0.006),
    )
    return b
  },
  /** Soft tick for counters and steps (0.03 s). */
  tick() {
    const b = buffer(0.04)
    add(b, 0, 0.04, (t) => Math.sin(TAU * 2600 * t) * env(t, 0.0005, 0.008))
    return b
  },
  /** Clear bell ding (1.2 s). */
  ding() {
    const b = buffer(1.4)
    add(b, 0, 1.4, (t) =>
      [1, 2.76, 5.4].reduce(
        (s, h, k) => s + Math.sin(TAU * 1320 * h * t) * env(t, 0.002, 0.5 / (k + 1)) * [1, 0.4, 0.15][k],
        0,
      ),
    )
    return b
  },
  /** Three-note chime (1.5 s). */
  chime() {
    const b = buffer(1.6)
    ;[84, 88, 91].forEach((n, k) =>
      add(
        b,
        k * 0.12,
        1.3,
        (t) => (Math.sin(TAU * midi(n) * t) + 0.3 * Math.sin(TAU * midi(n) * 3 * t)) * env(t, 0.003, 0.45),
        (k - 1) * 0.4,
      ),
    )
    return b
  },
  /** Bright success: rising major arpeggio with sparkle (1.2 s). */
  success() {
    const b = buffer(1.3)
    ;[72, 76, 79, 84].forEach((n, k) =>
      add(
        b,
        k * 0.08,
        1,
        (t) => (Math.sin(TAU * midi(n) * t) * 0.8 + Math.sin(TAU * midi(n + 12) * t) * 0.25) * env(t, 0.004, 0.3),
        (k - 1.5) * 0.3,
      ),
    )
    return b
  },
  /** Punchy hit for titles landing (0.8 s). */
  impact() {
    const b = buffer(0.9)
    const f = svf()
    let ph = 0
    add(b, 0, 0.9, (t) => {
      ph += (TAU * (40 + 90 * Math.exp(-t * 18))) / SR
      return Math.sin(ph) * env(t, 0.002, 0.25) + f(noise(), 2500, 0.7, 'low') * env(t, 0.001, 0.04) * 0.8
    })
    return b
  },
  /** Deep cinematic boom with a tail (2 s). */
  boom() {
    const b = buffer(2.2)
    const f = svf()
    let ph = 0
    add(b, 0, 2.2, (t) => {
      ph += (TAU * (32 + 50 * Math.exp(-t * 6))) / SR
      return Math.sin(ph) * env(t, 0.005, 0.7) + f(noise(), 300, 0.7, 'low') * env(t, 0.003, 0.5) * 0.9
    })
    return b
  },
  /** Falling sub sweep, the moment before a drop (1 s). */
  subdrop() {
    const b = buffer(1.1)
    let ph = 0
    add(b, 0, 1.1, (t) => {
      ph += (TAU * (30 + 90 * Math.exp(-t * 3))) / SR
      return Math.sin(ph) * env(t, 0.01, 0.4)
    })
    return b
  },
  /** Crash cymbal (2 s). */
  crash() {
    const b = buffer(2.2)
    const fl = svf()
    const fr = svf()
    const bl = buffer(2.2)
    add(bl, 0, 2.2, (t) => fl(noise(), 5000, 0.6, 'high') * env(t, 0.001, 0.6), -0.4)
    add(bl, 0, 2.2, (t) => fr(noise(), 7000, 0.6, 'high') * env(t, 0.001, 0.5), 0.4)
    mixInto(b, bl, 0)
    return b
  },
  /** Keyboard typing, about 12 keys (1.5 s). */
  typing() {
    const b = buffer(1.6)
    let at = 0.02
    while (at < 1.45) {
      const pitch = 2200 + rand() * 1800
      const f = svf()
      add(
        b,
        at,
        0.05,
        (t) => (f(noise(), pitch, 1, 'band') + Math.sin(TAU * pitch * 0.5 * t) * 0.3) * env(t, 0.0005, 0.01),
        rand() * 0.6 - 0.3,
      )
      at += 0.07 + rand() * 0.09
    }
    return b
  },
  /** Two-tone notification (0.6 s). */
  notify() {
    const b = buffer(0.7)
    ;[81, 88].forEach((n, k) => add(b, k * 0.13, 0.5, (t) => Math.sin(TAU * midi(n) * t) * env(t, 0.003, 0.12)))
    return b
  },
  /** Digital glitch stutter (0.4 s). */
  glitch() {
    const b = buffer(0.45)
    let hold = 0
    add(b, 0, 0.45, (t, i) => {
      if (i % 900 === 0) hold = rand()
      const gate = hold > 0.35 ? 1 : 0
      return (Math.sign(Math.sin(TAU * (200 + hold * 1400) * t)) * 0.3 + noise() * 0.2) * gate * (1 - t / 0.45)
    })
    return b
  },
}
