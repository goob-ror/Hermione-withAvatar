'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Ear, EarOff, Loader2, Mic, Square } from 'lucide-react'
import {
  bargeInEnabled,
  recordUtterance,
  setBargeInEnabled,
  warmRecognition,
  watchForInterruptions,
  type ListenState,
  type Recording,
} from '@/lib/voice/listener'

/** Fired by the desktop app's global push-to-talk hotkey (electron/preload.cjs). */
export const PUSH_TO_TALK_EVENT = 'hermione-push-to-talk'

/**
 * Push-to-talk mic in the input bar. Click (or Ctrl+Alt+Space in the desktop
 * app) and talk; it stops when you go quiet — or click again to stop — and the
 * text lands in the input box for you to check and send.
 */
export function MicButton({ onText, onError, disabled }: { onText: (text: string) => void; onError: (message: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<ListenState>('idle')
  const [level, setLevel] = useState(0)
  const rec = useRef<Recording | null>(null)

  const start = useCallback(async () => {
    if (rec.current || disabled) return
    // Push-to-talk lives in her local voice service (Setup A). Say so before
    // recording, instead of failing after you've talked.
    try {
      const probe = await fetch('/api/voice/transcribe').then((r) => r.json())
      if (/not installed/i.test(String(probe?.error ?? ''))) {
        onError('Push-to-talk needs her local voice: run "pnpm setup:voice" once (README → Setup A).')
        return
      }
    } catch {
      /* the recording path reports any other problem */
    }
    try {
      const r = await recordUtterance({
        onState: setState,
        // -60 dB … -15 dB → 0 … 1, for the little level ring.
        onLevel: (db) => setLevel(Math.max(0, Math.min(1, (db + 60) / 45))),
      })
      rec.current = r
      const text = await r.result
      if (text) onText(text)
      else onError("I didn't catch anything. Try again, a little closer to the microphone.")
    } catch (err: any) {
      onError(
        err?.name === 'NotAllowedError'
          ? 'Microphone access is blocked. Allow it in Windows Settings → Privacy → Microphone.'
          : err?.name === 'NotFoundError'
            ? 'No microphone found.'
            : `Couldn't hear you: ${err?.message ?? err}`,
      )
      setState('idle')
    } finally {
      rec.current = null
      setLevel(0)
    }
  }, [disabled, onText, onError])

  const toggle = useCallback(() => {
    if (rec.current && state === 'listening') rec.current.finish()
    else if (state === 'idle') void start()
  }, [state, start])

  // Global hotkey from the desktop app; Escape cancels while listening.
  useEffect(() => {
    const onPtt = () => toggle()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && rec.current) rec.current.cancel()
    }
    window.addEventListener(PUSH_TO_TALK_EVENT, onPtt)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener(PUSH_TO_TALK_EVENT, onPtt)
      window.removeEventListener('keydown', onKey)
    }
  }, [toggle])

  return (
    <button
      type="button"
      className={`composer-mic is-${state}`}
      onClick={toggle}
      onPointerEnter={warmRecognition}
      disabled={disabled || state === 'transcribing'}
      style={{ ['--level' as string]: level }}
      title={
        state === 'listening'
          ? 'Listening… stops when you go quiet (click to stop now, Esc to cancel)'
          : state === 'transcribing'
            ? 'Writing down what you said…'
            : 'Talk to Hermione (Ctrl+Alt+Space in the desktop app)'
      }
      aria-label={state === 'listening' ? 'Stop listening' : 'Talk'}
    >
      {state === 'transcribing' ? <Loader2 className="size-4 animate-spin" /> : state === 'listening' ? <Square className="size-3.5" /> : <Mic className="size-4" />}
    </button>
  )
}

/** "Interrupt by voice" on/off, beside the Voice toggle. Off by default (it opens the mic while she talks). */
export function InterruptToggle({ onInterrupt }: { onInterrupt?: () => void }) {
  const [on, setOn] = useState(false)
  useEffect(() => {
    // localStorage after mount, so server and client render the same.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOn(bargeInEnabled())
  }, [])
  useEffect(() => watchForInterruptions(onInterrupt), [onInterrupt])
  return (
    <button
      type="button"
      className={`voice-toggle ${on ? 'is-on' : ''}`}
      aria-pressed={on}
      onClick={() => {
        setBargeInEnabled(!on)
        setOn(!on)
      }}
      title={
        on
          ? 'Interrupt by voice: on. While she speaks, the microphone listens and she stops when you talk. Click to turn off.'
          : 'Interrupt by voice: off. Turn on to stop her by just talking (the microphone listens only while she speaks).'
      }
    >
      {on ? <Ear className="size-3.5" /> : <EarOff className="size-3.5" />}
      Interrupt
    </button>
  )
}
