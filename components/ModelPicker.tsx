'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Cloud, Cpu, HardDrive, Plus, Search, Settings2 } from 'lucide-react'

export interface PickerGroup {
  providerId: string
  label: string
  scope: 'local' | 'cloud'
  online: boolean
  models: { id: string; context?: number }[]
}

function fmtContext(n?: number): string {
  if (!n) return ''
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`
  return `${Math.round(n / 1000)}k`
}

/**
 * The one model picker (top bar): every provider's models in one searchable
 * list, grouped by provider, with each model's context size.
 */
export function ModelPicker({
  groups,
  fallbackModels,
  activeProviderId,
  activeModel,
  onSelect,
  onAddProvider,
  onManageLocal,
  disabled,
}: {
  groups: PickerGroup[]
  /** The active provider's plain list, used when the grouped list hasn't loaded. */
  fallbackModels: string[]
  activeProviderId: string
  activeModel: string
  onSelect: (providerId: string, model: string) => void
  onAddProvider: () => void
  onManageLocal: () => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    searchRef.current?.focus()
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const list: PickerGroup[] = useMemo(() => {
    const base = groups.some((g) => g.models.length)
      ? groups
      : [{ providerId: activeProviderId, label: 'Models', scope: 'cloud' as const, online: true, models: fallbackModels.map((id) => ({ id })) }]
    const q = query.trim().toLowerCase()
    return base
      .map((g) => ({ ...g, models: q ? g.models.filter((m) => m.id.toLowerCase().includes(q) || g.label.toLowerCase().includes(q)) : g.models }))
      .filter((g) => g.models.length || (!q && !g.online))
  }, [groups, fallbackModels, activeProviderId, query])

  const pick = (providerId: string, model: string) => {
    onSelect(providerId, model)
    setOpen(false)
    setQuery('')
  }

  return (
    <div className="model-picker" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-expanded={open}
        title={disabled ? 'Wait for Hermione to finish before switching models' : 'Pick the model Hermione uses'}
        className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#171618] hover:bg-[#232126] border border-[#27252a] text-[#dedbd7] transition-colors text-xs font-mono disabled:opacity-60"
      >
        <Cpu className="size-3 text-[#d2b278]" />
        <span className="max-w-45 truncate">{activeModel.replace(':latest', '')}</span>
        <ChevronDown className={`size-3 text-zinc-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="model-picker-pop" role="listbox">
          <div className="model-picker-search">
            <Search className="size-3.5 flex-none" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models…"
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                const first = list.find((g) => g.models.length)
                if (first) pick(first.providerId, first.models[0].id)
              }}
            />
          </div>
          <div className="model-picker-list">
            {list.length === 0 && <div className="model-picker-empty">No model matches “{query}”.</div>}
            {list.map((g) => (
              <div key={g.providerId} className="model-picker-group">
                <div className="model-picker-group-head">
                  {g.scope === 'local' ? <HardDrive className="size-3" /> : <Cloud className="size-3" />}
                  <span>{g.label}</span>
                  <span className={`dot ${g.online ? 'is-on' : ''}`} title={g.online ? 'online' : 'offline'} />
                  {!g.online && <span className="off">offline</span>}
                </div>
                {g.models.map((m) => {
                  const active = g.providerId === activeProviderId && m.id === activeModel
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`model-picker-item ${active ? 'is-active' : ''}`}
                      onClick={() => pick(g.providerId, m.id)}
                    >
                      <span className="check">{active && <Check className="size-3" />}</span>
                      <span className="id">{m.id}</span>
                      {m.context ? <span className="ctx">{fmtContext(m.context)}</span> : null}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
          <div className="model-picker-foot">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onAddProvider()
              }}
            >
              <Plus className="size-3.5" /> Add model / provider
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onManageLocal()
              }}
            >
              <Settings2 className="size-3.5" /> Local models (Ollama)
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
