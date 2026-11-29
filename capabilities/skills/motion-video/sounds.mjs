#!/usr/bin/env node
/**
 * Hermione's offline sound kit: motion-graphics sound effects and simple music
 * beds, synthesized here (no internet, no credits, no licences to worry about).
 *
 *   node sounds.mjs kit <folder>
 *       writes whoosh.wav, swipe.wav, riser.wav, pop.wav, click.wav, tick.wav,
 *       ding.wav, chime.wav, success.wav, impact.wav, boom.wav, typing.wav,
 *       notify.wav, glitch.wav into the folder
 *   node sounds.mjs bed <file.wav> [--style ambient|pulse|uplift] [--seconds 30] [--bpm 100] [--key C] [--minor]
 *       a loopable instrumental bed: ambient (soft pads), pulse (pads, bass,
 *       arpeggio, light drums) or uplift (brighter, driving, for promos)
 *
 * Prints a JSON report with every file and its length.
 */
import { mkdirSync, writeFileSync } from 'fs'
import path from 'path'

const SR = 48000
const TAU = Math.PI * 2

/* ------------------------------------------------------------------ */
/* Tiny DSP toolbox                                                    */
/* ------------------------------------------------------------------ */

let seed = 7
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const noise = () => rand() * 2 - 1
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/** A stereo buffer of `seconds`. */
const buffer = (seconds) => [new Float32Array(Math.ceil(seconds * SR)), new Float32Array(Math.ceil(seconds * SR))]

/** State-variable filter; cutoff can change every sample. */
function svf() {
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
function add(buf, at, seconds, fn, pan = 0) {
  const start = Math.floor(at * SR)
  const n = Math.min(Math.ceil(seconds * SR), buf[0].length - start)
  const l = Math.cos(((pan + 1) * Math.PI) / 4)
  const r = Math.sin(((pan + 1) * Math.PI) / 4)
  for (let i = 0; i < n; i++) {
    const v = fn(i / SR, i)
    buf[0][start + i] += v * l * Math.SQRT2
    buf[1][start + i] += v * r * Math.SQRT2
  }
}

/** Attack/decay envelope: exponential decay after a linear attack. */
const env = (t, attack, decay) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay))

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12)

/** Normalise to a peak of -3 dBFS and fade the very ends (no clicks). */
function finish(buf, fade = 0.005) {
  let peak = 0
  for (const ch of buf) for (const v of ch) peak = Math.max(peak, Math.abs(v))
  const g = peak > 0 ? 0.707 / peak : 1
  const f = Math.floor(fade * SR)
  for (const ch of buf) {
    for (let i = 0; i < ch.length; i++) {
      const edge = Math.min(1, i / f, (ch.length - 1 - i) / f)
      ch[i] = ch[i] * g * edge
    }
  }
  return buf
}

function wav(buf) {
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
/* Sound effects                                                       */
/* ------------------------------------------------------------------ */

const SFX = {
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

/* ------------------------------------------------------------------ */
/* Music beds                                                          */
/* ------------------------------------------------------------------ */

const KEYS = {
  C: 48,
  'C#': 49,
  Db: 49,
  D: 50,
  'D#': 51,
  Eb: 51,
  E: 52,
  F: 53,
  'F#': 54,
  Gb: 54,
  G: 55,
  'G#': 56,
  Ab: 56,
  A: 57,
  'A#': 58,
  Bb: 58,
  B: 59,
}

function bed({ style = 'pulse', seconds = 30, bpm = 100, key = 'C', minor = false }) {
  const root = KEYS[key] ?? 48
  const beat = 60 / bpm
  const bar = beat * 4
  // I–V–vi–IV (major) or i–VI–III–VII (minor): chord tones as semitones above the root.
  const prog = minor
    ? [
        [0, 3, 7],
        [8, 12, 15],
        [3, 7, 10],
        [10, 14, 17],
      ]
    : [
        [0, 4, 7],
        [7, 11, 14],
        [9, 12, 16],
        [5, 9, 12],
      ]
  // Whole bars, so the bed loops cleanly.
  const bars = Math.max(2, Math.round(seconds / bar))
  const len = bars * bar
  const b = buffer(len + 2) // + tail, trimmed below
  const bright = style === 'uplift'

  for (let k = 0; k < bars; k++) {
    const chord = prog[k % 4]
    const at = k * bar
    // Pads: detuned saws through a slow low-pass, wide stereo.
    chord.forEach((iv, v) => {
      for (const det of [-0.08, 0.08]) {
        const f0 = midi(root + 12 + iv) * Math.pow(2, det / 12)
        const filt = svf()
        let ph = 0
        add(
          b,
          at,
          bar + 0.6,
          (t) => {
            ph = (ph + f0 / SR) % 1
            const saw = 2 * ph - 1
            const e = Math.min(1, t / (style === 'ambient' ? 1.2 : 0.4)) * (t > bar ? Math.exp(-(t - bar) / 0.25) : 1)
            return filt(saw, (bright ? 2400 : 1300) + 400 * Math.sin(TAU * 0.1 * (at + t)), 0.8) * e * 0.09
          },
          det < 0 ? -0.6 + v * 0.1 : 0.6 - v * 0.1,
        )
      }
    })
    if (style === 'ambient') {
      // A soft high bell on each bar.
      const n = root + 24 + chord[(k * 2) % 3]
      add(b, at + beat * 2, 2.5, (t) => Math.sin(TAU * midi(n) * t) * env(t, 0.01, 0.9) * 0.08, (k % 2) * 0.8 - 0.4)
      continue
    }
    // Bass: root on 1 and 3 (eighths in uplift).
    const step = bright ? beat / 2 : beat * 2
    for (let s = 0; s < bar / step - 0.01; s++) {
      const f0 = midi(root - 12 + chord[0])
      const filt = svf()
      let ph = 0
      add(b, at + s * step, step * 0.95, (t) => {
        ph = (ph + f0 / SR) % 1
        return filt(2 * ph - 1, 500, 0.9) * env(t, 0.005, step * 0.6) * 0.35
      })
    }
    // Arpeggio in sixteenths (pulse) or eighths (uplift).
    const arp = bright ? beat / 2 : beat / 4
    const tones = [chord[0], chord[1], chord[2], chord[1] + 12, chord[2], chord[1]]
    for (let s = 0; s < bar / arp - 0.01; s++) {
      const n = root + 24 + tones[s % tones.length]
      add(
        b,
        at + s * arp,
        0.4,
        (t) => (Math.sin(TAU * midi(n) * t) + 0.25 * Math.sin(TAU * midi(n) * 2 * t)) * env(t, 0.002, 0.09) * 0.07,
        s % 2 ? 0.35 : -0.35,
      )
    }
    // Drums: kick on every beat (four on the floor), hats on the off-beats, clap on 2 and 4 in uplift.
    for (let s = 0; s < 4; s++) {
      let ph = 0
      add(b, at + s * beat, 0.35, (t) => {
        ph += (TAU * (45 + 110 * Math.exp(-t * 35))) / SR
        return Math.sin(ph) * env(t, 0.001, 0.12) * 0.55
      })
      const hf = svf()
      add(b, at + s * beat + beat / 2, 0.06, (t) => hf(noise(), 8000, 0.7, 'high') * env(t, 0.001, 0.015) * 0.18, 0.3)
      if (bright && s % 2 === 1) {
        const cf = svf()
        add(b, at + s * beat, 0.25, (t) => cf(noise(), 1800, 1, 'band') * env(t, 0.002, 0.06) * 0.5, -0.1)
      }
    }
  }
  // Fold the tail back onto the start so the loop point is seamless, then trim.
  const n = Math.ceil(len * SR)
  for (const ch of b) {
    for (let i = n; i < ch.length; i++) ch[i - n] += ch[i]
  }
  return finish([b[0].subarray(0, n), b[1].subarray(0, n)], 0.002)
}

/* ------------------------------------------------------------------ */
/* Command line                                                        */
/* ------------------------------------------------------------------ */

const [cmd, target, ...rest] = process.argv.slice(2)
const opt = {}
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--minor') opt.minor = true
  else if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[++i]
}

const seconds = (buf) => Math.round((buf[0].length / SR) * 100) / 100

if (cmd === 'kit' && target) {
  mkdirSync(target, { recursive: true })
  const files = []
  for (const [name, make] of Object.entries(SFX)) {
    const file = path.resolve(target, `${name}.wav`)
    const buf = finish(make())
    writeFileSync(file, wav(buf))
    files.push({ name, file, seconds: seconds(buf) })
  }
  console.log(JSON.stringify({ kit: path.resolve(target), files }, null, 2))
} else if (cmd === 'bed' && target) {
  if (!/\.wav$/i.test(target)) {
    console.log(JSON.stringify({ error: 'the bed file must end in .wav' }))
    process.exit(1)
  }
  const style = ['ambient', 'pulse', 'uplift'].includes(opt.style) ? opt.style : 'pulse'
  const buf = bed({
    style,
    seconds: clamp(Number(opt.seconds) || 30, 4, 300),
    bpm: clamp(Number(opt.bpm) || (style === 'ambient' ? 70 : style === 'uplift' ? 118 : 100), 50, 180),
    key: opt.key ?? 'C',
    minor: !!opt.minor,
  })
  mkdirSync(path.dirname(path.resolve(target)), { recursive: true })
  writeFileSync(target, wav(buf))
  console.log(JSON.stringify({ bed: path.resolve(target), style, seconds: seconds(buf), loopable: true }, null, 2))
} else {
  console.error(
    'usage: node sounds.mjs kit <folder>\n       node sounds.mjs bed <file.wav> [--style ambient|pulse|uplift] [--seconds 30] [--bpm 100] [--key C] [--minor]',
  )
  process.exit(2)
}
