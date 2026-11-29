#!/usr/bin/env node
/**
 * Hermione's composer: a score (JSON) → an instrumental music track (.wav) and
 * the times of its beats, bars, kicks, sections and hits (.times.js), so the
 * video's scenes can cut on the bar and pulse on the kick.
 *
 *   node score.mjs <score.json> [--out music.wav]
 *
 * She writes the music (tempo, chords, sections, which instruments play,
 * builds, drops, hits); this fixed engine plays it: pads, bass, arpeggio,
 * lead, electric piano, drums, risers and impacts, with reverb, ping-pong
 * delay, sidechain pumping and a master bus. Pure JavaScript, offline,
 * deterministic. The format is in SCORE.md beside this file.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  add,
  buffer,
  clamp,
  env,
  midi,
  mixInto,
  noise,
  peakOf,
  pingPong,
  rand,
  reseed,
  reverb,
  SFX,
  SR,
  svf,
  TAU,
  wav,
} from './dsp.mjs'

/* ------------------------------------------------------------------ */
/* Presets: the sound of a style when the score doesn't say otherwise  */
/* ------------------------------------------------------------------ */

const PRESETS = {
  calm: {
    bpm: 78,
    play: ['pad', 'keys', 'bass'],
    drums: 'none',
    bass: 'whole',
    arp: 'eighths',
    keys: 'whole',
    swing: 0,
    pump: 0,
    room: 0.88,
    bright: 0.45,
    lead: 'soft',
  },
  corporate: {
    bpm: 108,
    play: ['pad', 'bass', 'arp', 'drums'],
    drums: 'backbeat',
    bass: 'eighths',
    arp: 'eighths',
    keys: 'stabs',
    swing: 0,
    pump: 0.3,
    room: 0.75,
    bright: 0.65,
    lead: 'pluck',
  },
  hype: {
    bpm: 124,
    play: ['pad', 'bass', 'arp', 'drums', 'lead'],
    drums: 'four',
    bass: 'offbeat',
    arp: 'sixteenths',
    keys: 'stabs',
    swing: 0,
    pump: 0.6,
    room: 0.7,
    bright: 0.85,
    lead: 'saw',
  },
  cinematic: {
    bpm: 90,
    play: ['pad', 'bass', 'drums'],
    drums: 'cinematic',
    bass: 'drone',
    arp: 'eighths',
    keys: 'whole',
    swing: 0,
    pump: 0,
    room: 0.93,
    bright: 0.4,
    lead: 'soft',
  },
  lofi: {
    bpm: 82,
    play: ['keys', 'bass', 'drums', 'pad'],
    drums: 'lofi',
    bass: 'lofi',
    arp: 'eighths',
    keys: 'lofi',
    swing: 0.58,
    pump: 0.15,
    room: 0.7,
    bright: 0.35,
    lead: 'soft',
  },
}

/** Drum patterns on 16 steps: kick, snare/clap, closed hat, open hat. */
const PATTERNS = {
  four: { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14], open: [14], clap: true },
  backbeat: { kick: [0, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], open: [] },
  halftime: { kick: [0, 10], snare: [8], hat: [0, 2, 4, 6, 8, 10, 12, 14], open: [6] },
  lofi: { kick: [0, 7, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], open: [], soft: true },
  cinematic: { kick: [], snare: [], hat: [], open: [], toms: [0, 3, 6, 12, 14], boom: true },
  none: { kick: [], snare: [], hat: [], open: [] },
}

const INSTRUMENTS = ['pad', 'bass', 'arp', 'lead', 'keys', 'drums', 'hats']

/* ------------------------------------------------------------------ */
/* Chords                                                              */
/* ------------------------------------------------------------------ */

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const QUALITIES = {
  '': [0, 4, 7],
  maj: [0, 4, 7],
  M: [0, 4, 7],
  m: [0, 3, 7],
  min: [0, 3, 7],
  '-': [0, 3, 7],
  5: [0, 7],
  6: [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  7: [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  M7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  min7: [0, 3, 7, 10],
  9: [0, 4, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  m9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  sus: [0, 5, 7],
  '7sus4': [0, 5, 7, 10],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  aug: [0, 4, 8],
  '+': [0, 4, 8],
  11: [0, 4, 7, 10, 17],
  m11: [0, 3, 7, 10, 17],
}

/** "Am9", "F#m7b5", "C/E" → { name, root (0–11), intervals, bass (0–11) } or null. */
export function parseChord(symbol) {
  const m = String(symbol)
    .trim()
    .match(/^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/)
  if (!m) return null
  const acc = (a) => (a === '#' ? 1 : a === 'b' ? -1 : 0)
  const root = (PC[m[1]] + acc(m[2]) + 12) % 12
  const intervals = QUALITIES[m[3]]
  if (!intervals) return null
  const bass = m[4] ? (PC[m[4]] + acc(m[5]) + 12) % 12 : root
  return { name: String(symbol).trim(), root, intervals, bass }
}

/** Chord tones as MIDI notes near `center`, close voicing, at most 4 notes. */
function voicing(chord, center = 62) {
  let iv = chord.intervals
  if (iv.length > 4) iv = iv.filter((x) => x !== 7) // drop the fifth from 9th/11th chords
  const notes = iv.slice(0, 4).map((x) => {
    let n = chord.root + x
    while (n < center - 6) n += 12
    while (n > center + 6) n -= 12
    return n
  })
  return [...new Set(notes)].sort((a, b) => a - b)
}

/** "E5" / "C#4" / "r" → MIDI or null (rest). */
function noteNumber(s) {
  const m = String(s).match(/^([A-G])([#b]?)(-?\d)$/)
  if (!m) return null
  return 12 * (Number(m[3]) + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0)
}

/* ------------------------------------------------------------------ */
/* The score → a timeline                                              */
/* ------------------------------------------------------------------ */

export function plan(score) {
  const warnings = []
  const preset = PRESETS[score.preset] ?? PRESETS.corporate
  if (score.preset && !PRESETS[score.preset])
    warnings.push(`unknown preset "${score.preset}" — used corporate (${Object.keys(PRESETS).join(', ')})`)
  const sectionsIn =
    Array.isArray(score.sections) && score.sections.length
      ? score.sections
      : [{ name: 'main', bars: 8, chords: ['C', 'G', 'Am', 'F'] }]
  const end = ['ring', 'stop', 'fade'].includes(score.end) ? score.end : 'ring'
  const tail = end === 'fade' ? 0.3 : 2
  const totalBars = sectionsIn.reduce((s, x) => s + Math.max(1, Math.round(Number(x.bars) || 4)), 0)
  let bpm = clamp(Number(score.bpm) || preset.bpm, 50, 180)
  // length: fit the bars exactly into the video (the tempo moves a little).
  if (Number(score.length) > 0) {
    const fitted = (totalBars * 4 * 60) / Math.max(1, Number(score.length) - tail)
    if (Math.abs(fitted - bpm) / bpm > 0.15)
      warnings.push(
        `tempo moved from ${bpm} to ${Math.round(fitted * 10) / 10} bpm to fit ${score.length} s — change the number of bars if that is too far`,
      )
    bpm = clamp(fitted, 40, 200)
  }
  const beat = 60 / bpm
  const bar = beat * 4
  const sections = []
  let barIndex = 0
  for (const s of sectionsIn) {
    const bars = Math.max(1, Math.round(Number(s.bars) || 4))
    const tokens = (Array.isArray(s.chords) ? s.chords : String(s.chords ?? 'C').split(/\s+/)).flatMap((c) => {
      const [sym, times] = String(c).split('*')
      return Array(Math.max(1, Math.round(Number(times) || 1))).fill(sym)
    })
    const chords = tokens.map((sym) => {
      const c = parseChord(sym)
      if (!c) warnings.push(`unknown chord "${sym}" — used C`)
      return c ?? parseChord('C')
    })
    const play = new Set((Array.isArray(s.play) ? s.play : preset.play).filter((p) => INSTRUMENTS.includes(p)))
    for (const p of Array.isArray(s.play) ? s.play : [])
      if (!INSTRUMENTS.includes(p)) warnings.push(`unknown instrument "${p}" (${INSTRUMENTS.join(', ')})`)
    sections.push({
      name: String(s.name ?? `section ${sections.length + 1}`),
      startBar: barIndex,
      bars,
      start: barIndex * bar,
      end: (barIndex + bars) * bar,
      chordAt: (k) => chords[k % chords.length],
      play,
      drums: PATTERNS[s.drums] ? s.drums : preset.drums,
      energy: clamp(Number(s.energy ?? 0.7), 0, 1),
      build: !!s.build,
      melody: typeof s.melody === 'string' ? s.melody : null,
    })
    barIndex += bars
  }
  const length = barIndex * bar + tail
  // Drops: a section right after a build starts with an impact and a crash.
  sections.forEach((s, k) => (s.drop = k > 0 && sections[k - 1].build))
  return {
    preset,
    bpm,
    beat,
    bar,
    sections,
    length,
    end,
    tail,
    warnings,
    seed: Number(score.seed) || 1,
    mix: score.mix ?? {},
    hits: Array.isArray(score.hits) ? score.hits : [],
  }
}

/* ------------------------------------------------------------------ */
/* Instruments                                                         */
/* ------------------------------------------------------------------ */

function kick(b, at, vel = 1) {
  let ph = 0
  add(b, at, 0.45, (t) => {
    ph += (TAU * (46 + 120 * Math.exp(-t * 32))) / SR
    return (Math.sin(ph) * env(t, 0.001, 0.16) + Math.sin(TAU * 1500 * t) * env(t, 0.0003, 0.003) * 0.3) * vel
  })
}
function snare(b, at, vel = 1, clap = false) {
  const f = svf()
  if (clap) {
    for (const d of [0, 0.011, 0.022])
      add(b, at + d, 0.25, (t) => f(noise(), 1500, 1, 'band') * env(t, 0.001, d < 0.02 ? 0.01 : 0.07) * vel * 0.9, 0.05)
    return
  }
  add(
    b,
    at,
    0.3,
    (t) =>
      (f(noise(), 3500, 0.8, 'high') * env(t, 0.001, 0.07) * 0.8 +
        Math.sin(TAU * 190 * t) * env(t, 0.001, 0.05) * 0.5) *
      vel,
    -0.05,
  )
}
function hat(b, at, vel = 1, open = false) {
  const f = svf()
  add(
    b,
    at,
    open ? 0.35 : 0.07,
    (t) => f(noise(), 8500, 0.7, 'high') * env(t, 0.0008, open ? 0.12 : 0.018) * vel * 0.45,
    0.3,
  )
}
function tom(b, at, note, vel = 1) {
  let ph = 0
  const f0 = midi(note)
  add(
    b,
    at,
    0.6,
    (t) => {
      ph += (TAU * f0 * (1 + 0.5 * Math.exp(-t * 20))) / SR
      return Math.sin(ph) * env(t, 0.002, 0.22) * vel
    },
    (note - 45) / 20,
  )
}

/** Detuned saws through a slow low-pass: the pad. */
function padChord(b, at, seconds, notes, bright, attack) {
  notes.forEach((n, v) => {
    for (const det of [-0.1, 0, 0.1]) {
      const f0 = midi(n) * Math.pow(2, det / 12)
      const filt = svf()
      let ph = rand()
      add(
        b,
        at,
        seconds + 0.8,
        (t) => {
          ph = (ph + f0 / SR) % 1
          const e = Math.min(1, t / attack) * (t > seconds ? Math.exp(-(t - seconds) / 0.3) : 1)
          return filt(2 * ph - 1, 500 + 2400 * bright + 300 * Math.sin(TAU * 0.13 * (at + t)), 0.7) * e * 0.05
        },
        det * 6 + (v - notes.length / 2) * 0.15,
      )
    }
  })
}

function bassNote(b, at, seconds, note, style) {
  const f0 = midi(note)
  const filt = svf()
  let ph = 0
  const drone = style === 'drone' || style === 'whole'
  add(b, at, seconds + 0.05, (t) => {
    ph = (ph + f0 / SR) % 1
    const saw = 2 * ph - 1
    const sub = Math.sin(TAU * ph)
    const e = drone
      ? Math.min(1, t / 0.05) * (t > seconds - 0.05 ? Math.max(0, (seconds + 0.05 - t) / 0.1) : 1)
      : env(t, 0.004, seconds * 0.7)
    return (filt(saw, drone ? 300 : 700 * (0.4 + Math.exp(-t * 8)), 0.9) * 0.5 + sub * 0.7) * e * 0.5
  })
}

function pluck(b, at, note, pan, bright, decay = 0.12) {
  const f0 = midi(note)
  const filt = svf()
  let ph = 0
  add(
    b,
    at,
    decay * 5,
    (t) => {
      ph = (ph + f0 / SR) % 1
      return filt(ph < 0.5 ? 1 : -1, 800 + 4000 * bright * Math.exp(-t * 18), 0.8) * env(t, 0.002, decay) * 0.14
    },
    pan,
  )
}

function leadNote(b, at, seconds, note, style, bright) {
  const f0 = midi(note)
  const filt = svf()
  let p1 = 0
  let p2 = 0
  add(b, at, seconds + 0.3, (t) => {
    const vib = 1 + (t > 0.18 ? 0.004 * Math.sin(TAU * 5.5 * t) : 0)
    p1 = (p1 + (f0 * vib) / SR) % 1
    p2 = (p2 + (f0 * vib * 1.004) / SR) % 1
    const e = Math.min(1, t / 0.01) * (t > seconds ? Math.exp(-(t - seconds) / 0.08) : 1)
    if (style === 'soft') return (Math.sin(TAU * p1) + 0.2 * Math.sin(TAU * 2 * p1)) * e * 0.16
    if (style === 'pluck')
      return filt(2 * p1 - 1, 900 + 3500 * bright * Math.exp(-t * 6), 0.8) * env(t, 0.003, 0.35) * 0.2
    return filt((2 * p1 - 1 + 2 * p2 - 1) * 0.5, 1200 + 2600 * bright, 0.9) * e * 0.16
  })
}

/** Electric piano (FM): a bell-like attack that mellows. */
function epChord(b, at, seconds, notes, strum = 0.012) {
  notes.forEach((n, k) => {
    const f0 = midi(n)
    add(
      b,
      at + k * strum,
      seconds + 1,
      (t) => {
        const idx = 1.6 * Math.exp(-t * 4)
        const e = env(t, 0.003, 1.1) * (t > seconds ? Math.exp(-(t - seconds) / 0.25) : 1)
        return Math.sin(TAU * f0 * t + idx * Math.sin(TAU * f0 * t)) * e * 0.12 * (1 + 0.15 * Math.sin(TAU * 4.5 * t))
      },
      (k - notes.length / 2) * 0.2,
    )
  })
}

/* ------------------------------------------------------------------ */
/* Render                                                              */
/* ------------------------------------------------------------------ */

export function render(score) {
  const P = plan(score)
  reseed(P.seed)
  const { preset, beat, bar, sections, length } = P
  const step = beat / 4
  const swing = (k) => (k % 2 ? step * (preset.swing ? (preset.swing - 0.5) * 2 : 0) : 0)
  const bus = Object.fromEntries(['drums', 'bass', 'pad', 'arp', 'lead', 'keys', 'fx'].map((k) => [k, buffer(length)]))
  const times = { kicks: [], snares: [], hits: [], chords: [], drops: [] }

  // An auto melody: a 2-bar motif on chord tones, repeated with the harmony.
  const motif = [0, 2, 1, 3, 2, 1, 0, 2].map(() => Math.floor(rand() * 4))
  const rhythm = [
    [0, 1.5],
    [1.5, 0.5],
    [2, 1],
    [3, 1],
    [4, 0.5],
    [4.5, 1],
    [5.5, 0.5],
    [6, 2],
  ]

  for (const s of sections) {
    for (let k = 0; k < s.bars; k++) {
      const t0 = s.start + k * bar
      const chord = s.chordAt(k)
      const lastBar = k === s.bars - 1
      const buildP = s.build ? (k + 1) / s.bars : 0
      times.chords.push({ at: round(t0), chord: chord.name })
      const bright = clamp(preset.bright * (0.6 + 0.6 * s.energy) * (s.build ? 0.6 + 0.6 * buildP : 1), 0.1, 1)

      if (s.play.has('pad'))
        padChord(
          bus.pad,
          t0,
          bar,
          voicing(chord, 62),
          bright,
          preset === PRESETS.calm || preset === PRESETS.cinematic ? 0.9 : 0.25,
        )

      if (s.play.has('keys')) {
        const notes = voicing(chord, 64)
        if (preset.keys === 'lofi') {
          epChord(bus.keys, t0, beat * 1.5, notes)
          epChord(bus.keys, t0 + beat * 2.5 + swing(1), beat * 1.2, notes)
        } else if (preset.keys === 'stabs') {
          for (const st of [0, 3, 6, 10]) epChord(bus.keys, t0 + st * step, step * 2, notes, 0.004)
        } else epChord(bus.keys, t0, bar * 0.95, notes, 0.03)
      }

      if (s.play.has('bass')) {
        const root = 36 + chord.bass
        const style = preset.bass
        if (style === 'drone' || style === 'whole') bassNote(bus.bass, t0, bar, root, style)
        else if (style === 'offbeat')
          for (const st of [2, 6, 10, 14]) bassNote(bus.bass, t0 + st * step, step * 1.6, root, style)
        else if (style === 'lofi') {
          bassNote(bus.bass, t0, beat * 1.4, root, style)
          bassNote(bus.bass, t0 + 7 * step + swing(1), beat * 0.6, root + 7, style)
          bassNote(bus.bass, t0 + 10 * step, beat * 1.2, root, style)
        } else for (let st = 0; st < 16; st += 2) bassNote(bus.bass, t0 + st * step, step * 1.7, root, style)
      }

      if (s.play.has('arp')) {
        const notes = voicing(chord, 70)
        const seq = [...notes, ...notes.map((n) => n + 12)]
        const every = preset.arp === 'sixteenths' ? 1 : 2
        for (let st = 0; st < 16; st += every)
          pluck(
            bus.arp,
            t0 + st * step + swing(st / every),
            seq[(st / every) % seq.length],
            st % 4 ? 0.3 : -0.3,
            bright,
          )
      }

      if (s.play.has('lead')) {
        if (s.melody) {
          // Written melody for this section: "E5:1 D5:0.5 r:0.5 …" (beats), from its first bar.
          if (k === 0) {
            let pos = s.start
            for (const tok of s.melody.trim().split(/\s+/)) {
              const [n, d] = tok.split(':')
              const dur = (Number(d) || 1) * beat
              const note = noteNumber(n)
              if (note !== null && pos < s.end) leadNote(bus.lead, pos, dur * 0.95, note, preset.lead, bright)
              else if (n !== 'r' && note === null)
                P.warnings.push(`melody note "${n}" not understood (use like E5:1, r:0.5)`)
              pos += dur
            }
          }
        } else {
          const tones = voicing(chord, 76)
          const half = (s.startBar + k) % 2
          for (const [pos, dur] of rhythm) {
            if (Math.floor(pos / 4) !== half) continue
            const idx = motif[rhythm.findIndex((r) => r[0] === pos)]
            leadNote(bus.lead, t0 + (pos % 4) * beat, dur * beat * 0.9, tones[idx % tones.length], preset.lead, bright)
          }
        }
      }

      const pat = PATTERNS[s.drums]
      if (s.play.has('drums') || s.play.has('hats')) {
        const soft = pat.soft ? 0.65 : 1
        const vel = (0.7 + 0.3 * s.energy) * soft
        if (s.play.has('drums') && !(s.build && lastBar && preset !== PRESETS.cinematic)) {
          for (const st of pat.kick) {
            kick(bus.drums, t0 + st * step + swing(st), vel)
            times.kicks.push(round(t0 + st * step + swing(st)))
          }
          for (const st of pat.snare) {
            snare(bus.drums, t0 + st * step, vel * 0.9, !!pat.clap)
            times.snares.push(round(t0 + st * step))
          }
          if (pat.toms) pat.toms.forEach((st, j) => tom(bus.drums, t0 + st * step, [45, 43, 41, 38, 36][j % 5], vel))
          if (pat.boom && k % 2 === 0) {
            mixInto(bus.drums, SFX.boom(), t0, 0.7 * vel)
            times.kicks.push(round(t0))
          }
        }
        for (const st of pat.hat)
          hat(bus.drums, t0 + st * step + swing(st), vel * (st % 4 ? 0.7 : 1), pat.open.includes(st))
      }

      // Build: a snare roll speeding up through the last bar, and a riser into the next section.
      if (s.build && lastBar) {
        const hits = 16
        for (let j = 0; j < hits; j++) {
          const p = j / hits
          snare(bus.drums, t0 + bar * (1 - Math.pow(1 - p, 1.6)), 0.25 + 0.6 * p)
        }
        const r = SFX.riser()
        mixInto(bus.fx, r, s.end - r[0].length / SR, 0.7)
      }
    }
    if (s.drop) {
      mixInto(bus.fx, SFX.impact(), s.start, 0.9)
      mixInto(bus.fx, SFX.crash(), s.start, 0.45)
      times.drops.push(round(s.start))
    }
  }

  // The end: the last chord rings out, or a final hit.
  const last = sections[sections.length - 1]
  const endAt = last.end
  if (P.end === 'ring') {
    const c = last.chordAt(last.bars)
    padChord(bus.pad, endAt, P.tail - 0.6, voicing(c, 62), preset.bright * 0.6, 0.05)
    if (last.play.has('keys')) epChord(bus.keys, endAt, P.tail - 0.4, voicing(c, 64))
    if (last.play.has('bass')) bassNote(bus.bass, endAt, P.tail - 0.8, 36 + c.bass, 'whole')
  } else if (P.end === 'stop') {
    mixInto(bus.fx, SFX.impact(), endAt, 1)
    mixInto(bus.fx, SFX.crash(), endAt, 0.5)
    kick(bus.drums, endAt, 1)
  }

  // Hits the score asks for: { "at": seconds | "bar": n, "sound": "impact", "align": "start"|"end"|"peak", "volume": 0.8 }
  for (const h of P.hits) {
    const make = SFX[h.sound]
    if (!make) {
      P.warnings.push(`unknown hit sound "${h.sound}" (${Object.keys(SFX).join(', ')})`)
      continue
    }
    const at = Number.isFinite(Number(h.at))
      ? Number(h.at)
      : Number.isFinite(Number(h.bar))
        ? Number(h.bar) * bar
        : null
    if (at === null) continue
    const sfx = make()
    const len = sfx[0].length / SR
    const align =
      h.align ?? (h.sound === 'riser' || h.sound === 'reverse' ? 'end' : h.sound === 'whoosh' ? 'peak' : 'start')
    const startAt = align === 'end' ? at - len : align === 'peak' ? at - len * 0.45 : at
    mixInto(bus.fx, sfx, startAt, clamp(Number(h.volume ?? 0.8), 0, 2))
    times.hits.push({ sound: h.sound, at: round(at) })
  }

  // Sidechain: the music breathes with the kick.
  if (preset.pump > 0 && times.kicks.length) {
    const duck = new Float32Array(bus.pad[0].length).fill(1)
    for (const k of times.kicks) {
      const s0 = Math.floor(k * SR)
      for (let i = 0; i < 0.35 * SR && s0 + i < duck.length; i++) {
        const t = i / SR
        const g = 1 - preset.pump * (t < 0.004 ? t / 0.004 : Math.exp(-(t - 0.004) / 0.09))
        if (g < duck[s0 + i]) duck[s0 + i] = g
      }
    }
    for (const name of ['pad', 'arp', 'keys', 'bass']) {
      const depth = name === 'bass' ? 0.6 : 1
      for (const ch of bus[name]) for (let i = 0; i < ch.length; i++) ch[i] *= 1 - (1 - duck[i]) * depth
    }
  }

  // Mix: levels, reverb and delay sends.
  const level = { drums: 0.9, bass: 0.8, pad: 0.75, arp: 0.5, lead: 0.6, keys: 0.7, fx: 0.8, ...P.mix }
  const out = buffer(length)
  const verbSend = buffer(length)
  const delaySend = buffer(length)
  const sends = {
    drums: [0.08, 0],
    bass: [0, 0],
    pad: [0.35, 0],
    arp: [0.2, 0.3],
    lead: [0.25, 0.25],
    keys: [0.3, 0.1],
    fx: [0.25, 0],
  }
  for (const [name, b] of Object.entries(bus)) {
    const g = clamp(Number(level[name] ?? 1), 0, 2)
    const [rv, dl] = sends[name]
    for (let c = 0; c < 2; c++) {
      for (let i = 0; i < b[c].length; i++) {
        const v = b[c][i] * g
        out[c][i] += v
        verbSend[c][i] += v * rv
        delaySend[c][i] += v * dl
      }
    }
  }
  mixInto(out, reverb(verbSend, { room: preset.room, damp: 0.4 }), 0, 0.9)
  mixInto(out, pingPong(delaySend, beat * 0.75, 0.4), 0, 0.8)

  // Master: lo-fi colour, fade, gentle saturation, peak at -1 dBFS (the video renderer sets the loudness).
  if (preset === PRESETS.lofi) {
    const fl = svf()
    const fr = svf()
    for (let i = 0; i < out[0].length; i++) {
      const crackle = rand() < 0.0008 ? noise() * 0.25 : 0
      out[0][i] = fl(out[0][i], 5500, 0.6) + crackle + noise() * 0.003
      out[1][i] = fr(out[1][i], 5500, 0.6) + crackle + noise() * 0.003
    }
  }
  const n = out[0].length
  const fadeFrom = P.end === 'fade' ? Math.floor(last.start * SR) : n - Math.floor(0.25 * SR)
  for (const ch of out) {
    for (let i = 0; i < n; i++) {
      const f = i >= fadeFrom ? Math.max(0, 1 - (i - fadeFrom) / (n - fadeFrom)) : 1
      ch[i] = Math.tanh(ch[i] * 1.1) * f * Math.min(1, i / 240)
    }
  }
  const peak = peakOf(out)
  if (peak > 0) for (const ch of out) for (let i = 0; i < n; i++) ch[i] *= 0.891 / peak

  return {
    buffer: out,
    times: {
      bpm: round(P.bpm),
      beat: round(beat, 4),
      bar: round(bar, 4),
      length: round(length),
      bars: Array.from({ length: Math.round(last.end / bar) + 1 }, (_, k) => round(k * bar)),
      beats: Array.from({ length: Math.round(last.end / beat) + 1 }, (_, k) => round(k * beat)),
      sections: sections.map((s) => ({ name: s.name, start: round(s.start), end: round(s.end), bars: s.bars })),
      ...times,
      kicks: [...new Set(times.kicks)].sort((a, b) => a - b),
    },
    warnings: P.warnings,
  }
}

function round(v, d = 3) {
  const m = Math.pow(10, d)
  return Math.round(v * m) / m
}

/* ------------------------------------------------------------------ */
/* Command line                                                        */
/* ------------------------------------------------------------------ */

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const args = process.argv.slice(2)
  const specPath = args.find((a) => !a.startsWith('--'))
  if (!specPath) {
    console.error('usage: node score.mjs <score.json> [--out music.wav]')
    process.exit(2)
  }
  let score
  try {
    score = JSON.parse(readFileSync(specPath, 'utf8'))
  } catch (err) {
    console.log(JSON.stringify({ error: `cannot read the score: ${err.message}` }))
    process.exit(1)
  }
  const outIdx = args.indexOf('--out')
  const out = path.resolve(outIdx >= 0 ? args[outIdx + 1] : specPath.replace(/\.json$/i, '') + '.wav')
  const started = Date.now()
  const r = render(score)
  mkdirSync(path.dirname(out), { recursive: true })
  writeFileSync(out, wav(r.buffer))
  const timesFile = out.replace(/\.wav$/i, '') + '.times.js'
  writeFileSync(
    timesFile,
    `// Made by score.mjs: the music's timing, for syncing the visuals.\nwindow.SCORE = ${JSON.stringify(r.times)}\n`,
  )
  console.log(
    JSON.stringify(
      {
        music: out,
        times: timesFile,
        bpm: r.times.bpm,
        seconds: r.times.length,
        bar: r.times.bar,
        sections: r.times.sections,
        drops: r.times.drops,
        hits: r.times.hits,
        renderSeconds: Math.round((Date.now() - started) / 100) / 10,
        warnings: r.warnings,
      },
      null,
      2,
    ),
  )
}
