'use client'

import { SPEAK_EVENT, currentSpeaker, stopSpeaking } from './speaker'

/**
 * Hermione's ears.
 *
 *  - Push-to-talk: record until you stop talking, then speech → text with
 *    Whisper (on the CPU, in her voice service). The text goes to the input box;
 *    nothing is sent until you press Enter.
 *  - Interrupt by voice (opt-in): while she speaks, the microphone listens with
 *    echo cancellation; when you start talking she stops.
 *
 * Audio is 16 kHz mono end to end (the AudioContext resamples the microphone).
 */

export const RATE = 16000
const FRAME = 480 // 30 ms

/* ------------------------------------------------------------------ */
/* Voice activity detection (pure; tested)                             */
/* ------------------------------------------------------------------ */

export interface VadOptions {
  /** dB above the learned noise floor that counts as speech. */
  margin: number
  /** Never treat anything quieter than this (dBFS) as speech. */
  minDb: number
  /** Speech must last this long to count as you talking (ms). */
  startMs: number
  /** This much silence after speech ends the utterance (ms). */
  endMs: number
  /** Frames used to learn the noise floor before anything can trigger. */
  calibrateFrames: number
}

export type VadEvent = 'start' | 'end' | null

/** Level of one frame in dBFS. */
export function frameDb(frame: Float32Array): number {
  let sum = 0
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
  return 20 * Math.log10(Math.sqrt(sum / Math.max(1, frame.length)) + 1e-9)
}

/**
 * Energy-based detector with an adaptive noise floor: the floor follows the
 * room (and, while she speaks, whatever echo is left after cancellation), so
 * only a clearly louder voice — you, close to the microphone — triggers it.
 */
export function createVad(o: VadOptions, frameMs = (FRAME / RATE) * 1000) {
  let floor = 0
  let calibrated = 0
  let speechRun = 0
  let silenceRun = 0
  let talking = false
  return {
    get talking() {
      return talking
    },
    get floor() {
      return floor
    },
    push(db: number): VadEvent {
      if (calibrated < o.calibrateFrames) {
        floor = calibrated === 0 ? db : floor + (db - floor) / (calibrated + 1)
        calibrated++
        return null
      }
      const speech = db > Math.max(floor + o.margin, o.minDb)
      if (!speech) {
        // Learn the floor only from non-speech; fall fast, rise slowly.
        floor += (db - floor) * (db < floor ? 0.2 : 0.02)
        speechRun = 0
        if (talking && (silenceRun += frameMs) >= o.endMs) {
          talking = false
          silenceRun = 0
          return 'end'
        }
        return null
      }
      silenceRun = 0
      if (!talking && (speechRun += frameMs) >= o.startMs) {
        talking = true
        return 'start'
      }
      return null
    },
  }
}

/** Push-to-talk: speech starts quickly, ends after 1.2 s of quiet. */
export const PTT_VAD: VadOptions = { margin: 10, minDb: -50, startMs: 150, endMs: 1200, calibrateFrames: 8 }
/** Interrupting: a clearly louder voice for 0.35 s, over her echo. */
export const BARGE_VAD: VadOptions = { margin: 12, minDb: -42, startMs: 350, endMs: 600, calibrateFrames: 14 }

/* ------------------------------------------------------------------ */
/* Microphone                                                          */
/* ------------------------------------------------------------------ */

const WORKLET = `
class HermioneCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) this.port.postMessage(ch.slice(0))
    return true
  }
}
registerProcessor('hermione-capture', HermioneCapture)
`

interface Mic {
  close: () => void
}

/** Open the microphone; `onFrame` gets 30 ms frames of 16 kHz audio. */
async function openMic(onFrame: (frame: Float32Array) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  const ctx = new AudioContext({ sampleRate: RATE })
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
  try {
    await ctx.audioWorklet.addModule(url)
  } finally {
    URL.revokeObjectURL(url)
  }
  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'hermione-capture')
  let buf = new Float32Array(FRAME)
  let fill = 0
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    const data = e.data
    for (let i = 0; i < data.length; i++) {
      buf[fill++] = data[i]
      if (fill === FRAME) {
        onFrame(buf)
        buf = new Float32Array(FRAME)
        fill = 0
      }
    }
  }
  source.connect(node)
  // Not connected to the speakers: we only listen.
  return {
    close: () => {
      node.port.onmessage = null
      source.disconnect()
      node.disconnect()
      for (const t of stream.getTracks()) t.stop()
      void ctx.close().catch(() => {})
    },
  }
}

function toPcm16(chunks: Float32Array[]): Uint8Array {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const out = new DataView(new ArrayBuffer(total * 2))
  let o = 0
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, c[i]))
      out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    }
  }
  return new Uint8Array(out.buffer)
}

/* ------------------------------------------------------------------ */
/* Push-to-talk                                                        */
/* ------------------------------------------------------------------ */

export type ListenState = 'idle' | 'listening' | 'transcribing'

export interface Recording {
  /** Stop now and transcribe what was said so far. */
  finish: () => void
  /** Stop and drop it. */
  cancel: () => void
  /** The text (empty if nothing was said). */
  result: Promise<string>
}

/** Ask the voice service to load recognition now (first use takes a few seconds). */
export function warmRecognition() {
  void fetch('/api/voice/transcribe').catch(() => {})
}

/**
 * Record one utterance: stops by itself after you stop talking (or after 6 s
 * with no speech, or 45 s at most), then transcribes it. Interrupts her first.
 */
export async function recordUtterance(opts: { onLevel?: (db: number) => void; onState?: (s: ListenState) => void } = {}): Promise<Recording> {
  stopSpeaking()
  const vad = createVad(PTT_VAD)
  const frames: Float32Array[] = []
  const pre: Float32Array[] = [] // a little audio from before speech was detected
  let heard = false
  let stopped = false
  let elapsed = 0
  let resolveStop!: (keep: boolean) => void
  const stoppedP = new Promise<boolean>((r) => (resolveStop = r))
  const stop = (keep: boolean) => {
    if (stopped) return
    stopped = true
    resolveStop(keep)
  }

  const mic = await openMic((frame) => {
    if (stopped) return
    elapsed += (FRAME / RATE) * 1000
    const db = frameDb(frame)
    opts.onLevel?.(db)
    const ev = vad.push(db)
    if (heard) frames.push(frame)
    else {
      pre.push(frame)
      if (pre.length > 10) pre.shift()
    }
    if (ev === 'start' && !heard) {
      heard = true
      frames.push(...pre)
    }
    if (ev === 'end' || elapsed > 45_000 || (!heard && elapsed > 6_000)) stop(true)
  })
  opts.onState?.('listening')

  const result = stoppedP.then(async (keep) => {
    mic.close()
    if (!keep || !frames.length) {
      opts.onState?.('idle')
      return ''
    }
    opts.onState?.('transcribing')
    try {
      const res = await fetch('/api/voice/transcribe', { method: 'POST', body: toPcm16(frames) as BodyInit })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'speech recognition failed')
      return String(data.text ?? '').trim()
    } finally {
      opts.onState?.('idle')
    }
  })

  return {
    finish: () => {
      // Pressed stop before speech was detected: keep whatever was recorded.
      if (!heard) frames.push(...pre)
      stop(true)
    },
    cancel: () => stop(false),
    result,
  }
}

/* ------------------------------------------------------------------ */
/* Interrupt by voice                                                  */
/* ------------------------------------------------------------------ */

const BARGE_KEY = 'hermione-barge-in'

export function bargeInEnabled(): boolean {
  try {
    return localStorage.getItem(BARGE_KEY) === 'on'
  } catch {
    return false
  }
}

export function setBargeInEnabled(on: boolean) {
  try {
    localStorage.setItem(BARGE_KEY, on ? 'on' : 'off')
  } catch {
    /* this page only */
  }
}

/**
 * While she speaks, listen; stop her when you talk. Returns an unsubscribe.
 * The microphone is open only while she is speaking.
 */
export function watchForInterruptions(onInterrupt?: () => void): () => void {
  let mic: Mic | null = null
  let opening = false
  const close = () => {
    mic?.close()
    mic = null
  }
  const onSpeak = async () => {
    const speaking = currentSpeaker()
    if (!speaking) return close()
    if (mic || opening || !bargeInEnabled()) return
    opening = true
    try {
      const vad = createVad(BARGE_VAD)
      mic = await openMic((frame) => {
        if (vad.push(frameDb(frame)) === 'start' && currentSpeaker()) {
          stopSpeaking()
          onInterrupt?.()
          close()
        }
      })
      if (!currentSpeaker()) close() // she finished while the mic was opening
    } catch {
      close() // no microphone or permission denied: stay quiet
    } finally {
      opening = false
    }
  }
  window.addEventListener(SPEAK_EVENT, onSpeak)
  return () => {
    window.removeEventListener(SPEAK_EVENT, onSpeak)
    close()
  }
}
