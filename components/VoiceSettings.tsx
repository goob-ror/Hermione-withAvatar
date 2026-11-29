'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Play, Settings2, Square, X } from 'lucide-react'

interface Usage {
  used: number
  limit: number
  resetsAt?: number
  tier?: string
}
interface Settings {
  keySet: boolean
  keyHint: string | null
  keyFromEnv: boolean
  voiceId?: string
  voiceName?: string
  model: string
  use: 'off' | 'summaries' | 'all'
  reserve: number
  models: { id: string; label: string }[]
  usage: Usage | null
}
interface Voice {
  id: string
  name: string
  category?: string
  preview?: string
}

/**
 * Voice settings beside the Voice toggle: her local voice (VoxCPM2) plus an
 * optional ElevenLabs account, used for the lines you choose while the month's
 * characters last.
 */
export function VoiceSettings() {
  const [open, setOpen] = useState(false)
  const [s, setS] = useState<Settings | null>(null)
  const [voices, setVoices] = useState<Voice[]>([])
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const root = useRef<HTMLDivElement>(null)

  /** Her local voice: 'off' = not installed or turned off (HERMIONE_VOXCPM=off). */
  const [localState, setLocalState] = useState<string | null>(null)

  const load = useCallback(async (fresh = false) => {
    try {
      const [r, t] = await Promise.all([
        fetch(`/api/voice/elevenlabs${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' }),
        fetch('/api/tts', { cache: 'no-store' }).catch(() => null),
      ])
      if (r.ok) setS(await r.json())
      const d = t?.ok ? await t.json() : null
      setLocalState(d?.state ?? 'off')
    } catch {
      /* keep what we have */
    }
  }, [])

  const loadVoices = useCallback(async () => {
    setError('')
    try {
      const r = await fetch('/api/voice/elevenlabs?voices=1', { cache: 'no-store' })
      const d = await r.json()
      if (!r.ok) throw new Error(d?.error || 'could not load voices')
      setVoices(d.voices || [])
    } catch (err: any) {
      setError(err?.message ?? String(err))
    }
  }, [])

  const save = useCallback(
    async (patch: Record<string, unknown>) => {
      setBusy(true)
      setError('')
      try {
        const r = await fetch('/api/voice/elevenlabs', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        })
        const d = await r.json()
        if (!r.ok) throw new Error(d?.error || 'saving failed')
        setS(d)
        if ('apiKey' in patch) {
          setKey('')
          if (d.keySet) await loadVoices()
          else setVoices([])
        }
      } catch (err: any) {
        setError(err?.message ?? String(err))
      } finally {
        setBusy(false)
      }
    },
    [loadVoices],
  )

  useEffect(() => {
    if (!open) return
    void load(true)
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, load])

  useEffect(() => {
    if (open && s?.keySet && !voices.length) void loadVoices()
  }, [open, s?.keySet, voices.length, loadVoices])

  useEffect(() => () => audio.current?.pause(), [])

  /** ElevenLabs' own preview clip of a voice (free — no characters used). */
  const preview = (v: Voice) => {
    audio.current?.pause()
    if (playing === v.id || !v.preview) return setPlaying(null)
    const a = new Audio(v.preview)
    audio.current = a
    setPlaying(v.id)
    a.onended = a.onerror = () => setPlaying(null)
    void a.play().catch(() => setPlaying(null))
  }

  const u = s?.usage
  const pct = u && u.limit ? Math.min(100, Math.round((u.used / u.limit) * 100)) : 0
  const resets = u?.resetsAt ? new Date(u.resetsAt * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' }) : null
  const active = !!(s?.keySet && s.voiceId && s.use !== 'off')
  const selected = voices.find((v) => v.id === s?.voiceId)

  return (
    <div className="voice-settings" ref={root}>
      <button
        type="button"
        className={`voice-settings-btn ${active ? 'is-cloud' : ''}`}
        onClick={() => setOpen((o) => !o)}
        title={active ? `Voice settings — ElevenLabs on for ${s?.use === 'all' ? 'everything' : 'summaries & questions'}` : 'Voice settings (ElevenLabs)'}
        aria-expanded={open}
      >
        <Settings2 className="size-3.5" />
      </button>
      {open && (
        <div className="voice-settings-pop" role="dialog" aria-label="Voice settings">
          <div className="vs-head">
            <strong>Her voice</strong>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close">
              <X className="size-3.5" />
            </button>
          </div>
          {localState === 'off' ? (
            <p className="vs-note">
              Her local voice (VoxCPM2) is off on this PC, so ElevenLabs is her voice: summaries, questions, greetings and Read
              aloud (choose <em>Everything</em> to hear her thinking lines too). Without a key she uses the browser&apos;s voice.
            </p>
          ) : (
            <p className="vs-note">
              Her own voice (VoxCPM2) runs on this PC. ElevenLabs is optional: one account, used only for the lines you pick below,
              back to her own voice when the month&apos;s characters run low.
            </p>
          )}

          <label className="vs-label">ElevenLabs API key</label>
          {s?.keySet ? (
            <div className="vs-row">
              <span className="vs-key">Saved {s.keyHint}{s.keyFromEnv ? ' (from ELEVENLABS_API_KEY)' : ''}</span>
              {!s.keyFromEnv && (
                <button type="button" className="vs-link" disabled={busy} onClick={() => save({ apiKey: '' })}>
                  Remove
                </button>
              )}
            </div>
          ) : (
            <form
              className="vs-row"
              onSubmit={(e) => {
                e.preventDefault()
                if (key.trim()) void save({ apiKey: key.trim() })
              }}
            >
              <input
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="Paste your key (elevenlabs.io → Profile → API keys)"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" disabled={busy || !key.trim()}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : 'Save'}
              </button>
            </form>
          )}

          {s?.keySet && (
            <>
              <label className="vs-label">Voice</label>
              <div className="vs-row">
                <select
                  value={s.voiceId ?? ''}
                  disabled={busy || !voices.length}
                  onChange={(e) => {
                    const v = voices.find((x) => x.id === e.target.value)
                    if (v) void save({ voiceId: v.id, voiceName: v.name })
                  }}
                >
                  <option value="" disabled>
                    {voices.length ? 'Pick a voice…' : 'Loading voices…'}
                  </option>
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                      {v.category ? ` · ${v.category}` : ''}
                    </option>
                  ))}
                </select>
                {selected?.preview && (
                  <button type="button" className="vs-icon" onClick={() => preview(selected)} title="Hear ElevenLabs' sample (free)">
                    {playing === selected.id ? <Square className="size-3" /> : <Play className="size-3" />}
                  </button>
                )}
              </div>

              <label className="vs-label">Model</label>
              <select value={s.model} disabled={busy} onChange={(e) => save({ model: e.target.value })}>
                {s.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>

              <label className="vs-label">Use ElevenLabs for</label>
              <div className="vs-choices">
                {(
                  [
                    ['summaries', 'Summaries & questions', 'Thinking lines stay on her own voice. Two voices, but the month lasts.'],
                    ['all', 'Everything', 'One voice throughout; the month runs out much faster.'],
                    ['off', 'Off', 'Only her own voice.'],
                  ] as const
                ).map(([value, label, hint]) => (
                  <label key={value} className={`vs-choice ${s.use === value ? 'is-on' : ''}`} title={hint}>
                    <input type="radio" name="vs-use" checked={s.use === value} disabled={busy} onChange={() => save({ use: value })} />
                    {label}
                  </label>
                ))}
              </div>

              {u && u.limit > 0 && (
                <div className="vs-usage">
                  <div className="vs-usage-top">
                    <span>
                      {u.used.toLocaleString()} / {u.limit.toLocaleString()} characters this month
                    </span>
                    <span>{resets ? `resets ${resets}` : ''}</span>
                  </div>
                  <div className="vs-bar">
                    <div className={pct >= 90 ? 'is-full' : pct >= 70 ? 'is-high' : ''} style={{ width: `${pct}%` }} />
                  </div>
                  <span className="vs-hint">
                    Back to her own voice when fewer than {s.reserve.toLocaleString()} are left.
                    {s.model.includes('flash') ? ' Flash uses half a credit per character.' : ''}
                  </span>
                </div>
              )}
            </>
          )}

          {error && <div className="vs-error">{error}</div>}
          <p className="vs-fine">
            Lines spoken with ElevenLabs are sent to ElevenLabs. On the free plan their audio is for non-commercial use, with
            attribution — check their terms. Repeated lines are cached and cost nothing again.
          </p>
        </div>
      )}
    </div>
  )
}
