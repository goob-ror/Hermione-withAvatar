'use client'

import { MessageSquarePlus } from 'lucide-react'

/** Used when the provider doesn't say how large the model's context is. */
const DEFAULT_WINDOW = 128_000
/** From here on the meter suggests a fresh chat. */
const SUGGEST_NEW_AT = 75

function fmt(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(n)
}

/**
 * How full the model's context window is: what the latest model call sent
 * (prompt + reply), against the model's limit. Older turns are compacted
 * before that point, but answers get worse long before — so past 75% it
 * offers a fresh chat.
 */
export function ContextMeter({
  used,
  approximate,
  contextWindow,
  model,
  onNewChat,
  disabled,
}: {
  /** Tokens in the latest call, or null before the first one. */
  used: number | null
  /** True when `used` is estimated from the transcript (reopened chat). */
  approximate?: boolean
  /** The model's context size, when the provider reports it. */
  contextWindow?: number
  model: string
  onNewChat: () => void
  disabled?: boolean
}) {
  const limit = contextWindow && contextWindow > 0 ? contextWindow : DEFAULT_WINDOW
  const pct = used === null ? 0 : Math.min(100, Math.round((used / limit) * 100))
  const level = pct >= 90 ? 'is-full' : pct >= SUGGEST_NEW_AT ? 'is-high' : pct >= 50 ? 'is-mid' : ''
  const r = 6
  const circ = 2 * Math.PI * r
  const title = [
    used === null
      ? `Context: empty — ${model} holds ${fmt(limit)} tokens`
      : `Context: ${approximate ? '~' : ''}${fmt(used)} of ${fmt(limit)} tokens used (${pct}%) on ${model}`,
    contextWindow ? '' : `(${model} didn't report its size; assuming ${fmt(DEFAULT_WINDOW)})`,
    pct >= SUGGEST_NEW_AT ? 'Getting full: older messages are being summarised. A new chat keeps her sharp.' : '',
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <span className={`context-meter ${level}`} title={title}>
      <svg viewBox="0 0 16 16" className="ring" aria-hidden>
        <circle cx="8" cy="8" r={r} className="track" />
        <circle
          cx="8"
          cy="8"
          r={r}
          className="fill"
          strokeDasharray={`${(pct / 100) * circ} ${circ}`}
          transform="rotate(-90 8 8)"
        />
      </svg>
      <span className="pct">
        {approximate && used !== null ? '~' : ''}
        {pct}%
      </span>
      <span className="of">of {fmt(limit)}</span>
      {pct >= SUGGEST_NEW_AT && (
        <button type="button" className="context-new" onClick={onNewChat} disabled={disabled} title="Start a new chat with the same model">
          <MessageSquarePlus className="size-3" /> New chat
        </button>
      )}
    </span>
  )
}
