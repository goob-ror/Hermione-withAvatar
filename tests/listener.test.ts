import { describe, expect, it } from 'vitest'
import { BARGE_VAD, createVad, frameDb, PTT_VAD } from '@/lib/voice/listener'

const FRAME = 480
const noise = (db: number) => {
  // White noise at roughly `db` dBFS.
  const amp = 10 ** (db / 20) * Math.sqrt(3)
  return Float32Array.from({ length: FRAME }, () => (Math.random() * 2 - 1) * amp)
}
const tone = (db: number) => {
  const amp = 10 ** (db / 20) * Math.SQRT2
  return Float32Array.from({ length: FRAME }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / 16000))
}
const run = (vad: ReturnType<typeof createVad>, frames: Float32Array[]) => frames.map((f) => vad.push(frameDb(f)))
const times = (n: number, f: () => Float32Array) => Array.from({ length: n }, f)

describe('frame level', () => {
  it('measures dBFS', () => {
    expect(frameDb(tone(-20))).toBeCloseTo(-20, 0)
    expect(frameDb(new Float32Array(FRAME))).toBeLessThan(-150)
  })
})

describe('push-to-talk detector', () => {
  it('starts on speech over room noise and ends after ~1.2 s of quiet', () => {
    const vad = createVad(PTT_VAD)
    const events = run(vad, [...times(20, () => noise(-62)), ...times(30, () => tone(-25)), ...times(50, () => noise(-62))])
    const start = events.indexOf('start')
    const end = events.indexOf('end')
    expect(start).toBeGreaterThanOrEqual(20)
    expect(start).toBeLessThan(28) // ~150 ms after speech begins
    expect(end - 50).toBeGreaterThanOrEqual(38) // ≥ 1.2 s (40 frames) of silence…
    expect(end - 50).toBeLessThanOrEqual(42)
  })

  it('ignores a short click and steady noise', () => {
    const vad = createVad(PTT_VAD)
    const events = run(vad, [...times(20, () => noise(-55)), tone(-20), tone(-20), ...times(60, () => noise(-55))])
    expect(events).not.toContain('start')
  })

  it('a pause shorter than the end time does not split the utterance', () => {
    const vad = createVad(PTT_VAD)
    const events = run(vad, [
      ...times(12, () => noise(-62)),
      ...times(20, () => tone(-25)),
      ...times(20, () => noise(-62)), // 0.6 s breath
      ...times(20, () => tone(-25)),
    ])
    expect(events.filter((e) => e === 'start')).toHaveLength(1)
    expect(events).not.toContain('end')
  })
})

describe('interrupt detector', () => {
  it('does not fire on her own (echo-cancelled) voice, fires when you talk louder', () => {
    const vad = createVad(BARGE_VAD)
    // Her residual echo after cancellation, steady around -48 dB.
    const echo = run(vad, times(60, () => noise(-48)))
    expect(echo).not.toContain('start')
    const you = run(vad, times(20, () => tone(-28)))
    expect(you).toContain('start')
    expect(you.indexOf('start')).toBeLessThanOrEqual(12) // ~350 ms
  })

  it('never fires on quiet sounds, whatever the floor', () => {
    const vad = createVad(BARGE_VAD)
    const events = run(vad, [...times(20, () => noise(-80)), ...times(30, () => tone(-50))])
    expect(events).not.toContain('start')
  })
})
