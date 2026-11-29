'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, Server, Globe2, Volume2, X } from 'lucide-react'

export interface StartupConfig {
  aiProvider: {
    kind: 'ollama' | 'openai' | 'cloudflare'
    label: string
    baseUrl?: string
    apiKey?: string
    model?: string
  }
  ttsProvider: {
    /** 'cloudflare' only in configs saved by older versions (it was never wired to speech). */
    kind: 'local' | 'elevenlabs' | 'skip' | 'cloudflare'
    label: string
  }
  agentName: string
}

interface Props {
  open: boolean
  onComplete: (config: StartupConfig) => void
}

type Step = 'welcome' | 'ai-model' | 'tts-model' | 'agent-name' | 'review'

export function StartupConfigModal({ open, onComplete }: Props) {
  const [step, setStep] = useState<Step>('welcome')
  const [aiKind, setAiKind] = useState<'ollama' | 'openai' | 'cloudflare'>('ollama')
  const [aiUrl, setAiUrl] = useState('http://127.0.0.1:11434')
  const [aiKey, setAiKey] = useState('')
  const [aiModel, setAiModel] = useState('hermes')
  const [ttsKind, setTtsKind] = useState<'local' | 'elevenlabs' | 'skip'>('elevenlabs')
  const [ttsKey, setTtsKey] = useState('')
  /** The local voice: 'off' = not installed; anything else = installed (loading or ready). */
  const [localState, setLocalState] = useState<string | null>(null)
  const [voices, setVoices] = useState<{ id: string; name: string; category?: string }[]>([])
  const [voiceId, setVoiceId] = useState('')
  const [busy, setBusy] = useState(false)

  // Is her local voice installed? Pick it by default when it is.
  useEffect(() => {
    if (!open) return
    fetch('/api/tts')
      .then((r) => r.json())
      .then((d) => {
        const state = String(d?.state ?? 'off')
        setLocalState(state)
        if (state !== 'off') setTtsKind('local')
      })
      .catch(() => setLocalState('off'))
  }, [open])
  const [agentName, setAgentName] = useState('Hermione')
  const [error, setError] = useState('')

  if (!open) return null

  /** ElevenLabs: save the key, load the voices, then save the chosen voice. False = stay on this step. */
  const setUpElevenLabs = async (): Promise<boolean> => {
    if (!ttsKey.trim()) {
      setError('Paste your ElevenLabs API key (elevenlabs.io → Profile → API keys), or pick another option.')
      return false
    }
    setBusy(true)
    try {
      const put = (body: object) =>
        fetch('/api/voice/elevenlabs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!voices.length) {
        await put({ apiKey: ttsKey.trim(), use: 'summaries' })
        const r = await fetch('/api/voice/elevenlabs?voices=1')
        const d = await r.json()
        if (!r.ok || !d.voices?.length) throw new Error(d?.error || 'No voices on this account.')
        setVoices(d.voices)
        setVoiceId(d.voices[0].id)
        return false // show the voice picker first
      }
      const v = voices.find((x) => x.id === voiceId) ?? voices[0]
      await put({ voiceId: v.id, voiceName: v.name })
      return true
    } catch (err: any) {
      setError(`ElevenLabs: ${err?.message ?? err}`)
      return false
    } finally {
      setBusy(false)
    }
  }

  const handleNext = async () => {
    if (busy) return
    setError('')
    if (step === 'welcome') setStep('ai-model')
    else if (step === 'ai-model') {
      if (aiKind === 'openai' && !aiUrl) {
        setError('API endpoint required for OpenAI-compatible models')
        return
      }
      if (aiKind === 'openai' && !aiKey) {
        setError('API key required for OpenAI-compatible models')
        return
      }
      setStep('tts-model')
    } else if (step === 'tts-model') {
      if (ttsKind === 'elevenlabs' && !(await setUpElevenLabs())) return
      setStep('agent-name')
    } else if (step === 'agent-name') {
      if (!agentName.trim()) {
        setError('Agent name is required')
        return
      }
      setStep('review')
    } else if (step === 'review') {
      const config: StartupConfig = {
        aiProvider: {
          kind: aiKind,
          label: aiKind === 'ollama' ? 'Ollama (local)' : aiKind === 'cloudflare' ? 'Cloudflare AI' : 'OpenAI-compatible',
          baseUrl: aiKind === 'ollama' ? aiUrl : aiUrl,
          apiKey: aiKind === 'openai' ? aiKey : undefined,
          model: aiModel,
        },
        // The ElevenLabs key is saved by its own settings (/api/voice/elevenlabs), never here.
        ttsProvider: {
          kind: ttsKind,
          label: ttsKind === 'local' ? 'VoxCPM2 (local)' : ttsKind === 'elevenlabs' ? 'ElevenLabs' : 'None',
        },
        agentName,
      }
      onComplete(config)
    }
  }

  const handleBack = () => {
    if (step === 'ai-model') setStep('welcome')
    else if (step === 'tts-model') setStep('ai-model')
    else if (step === 'agent-name') setStep('tts-model')
    else if (step === 'review') setStep('agent-name')
  }

  return (
    <div className="fixed inset-0 z-[999] bg-black/80 flex items-center justify-center">
      <div className="bg-[#1a1a1c] border border-[#2a2a2c] rounded-lg shadow-xl w-full max-w-md mx-4">
        {/* Header */}
        <div className="border-b border-[#2a2a2c] px-6 py-4">
          <h1 className="text-lg font-semibold text-gray-100">Configure Hermione</h1>
          <p className="text-xs text-gray-500 mt-1">
            {step === 'welcome' && 'Welcome! Let\u0027s set up your AI assistant'}
            {step === 'ai-model' && 'Choose your AI model provider'}
            {step === 'tts-model' && 'Her voice (optional, change any time)'}
            {step === 'agent-name' && 'Name your AI assistant'}
            {step === 'review' && 'Review and confirm'}
          </p>
        </div>

        {/* Content */}
        <div className="px-6 py-4 min-h-64">
          {step === 'welcome' && (
            <div className="space-y-4">
              <p className="text-sm text-gray-300">
                Hermione is your personal AI agent. First, configure where the AI runs and how it speaks.
              </p>
              <div className="bg-[#0a0a0b] border border-[#2a2a2c] rounded p-4">
                <p className="text-xs text-gray-400">
                  <strong>Local mode:</strong> Use Ollama for offline AI. <br />
                  <strong>Cloud mode:</strong> Use OpenAI-compatible APIs or Cloudflare Workers AI.
                </p>
              </div>
            </div>
          )}

          {step === 'ai-model' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-300 mb-3">AI Provider</label>
                <div className="space-y-2">
                  <button
                    onClick={() => { setAiKind('ollama'); setError('') }}
                    className={`w-full text-left p-3 rounded border transition ${
                      aiKind === 'ollama'
                        ? 'bg-[#1f1f21] border-[#80a9c1]'
                        : 'bg-[#0a0a0b] border-[#2a2a2c] hover:border-[#3a3a3c]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Server size={16} />
                      <div>
                        <div className="text-sm font-medium text-gray-200">Ollama (Local)</div>
                        <div className="text-xs text-gray-500">Runs on your machine</div>
                      </div>
                    </div>
                  </button>

                  <button
                    onClick={() => { setAiKind('openai'); setError('') }}
                    className={`w-full text-left p-3 rounded border transition ${
                      aiKind === 'openai'
                        ? 'bg-[#1f1f21] border-[#80a9c1]'
                        : 'bg-[#0a0a0b] border-[#2a2a2c] hover:border-[#3a3a3c]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Globe2 size={16} />
                      <div>
                        <div className="text-sm font-medium text-gray-200">OpenAI-compatible</div>
                        <div className="text-xs text-gray-500">Any OpenAI API or compatible endpoint</div>
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              {aiKind === 'ollama' && (
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-2">Ollama URL</label>
                  <input
                    type="text"
                    value={aiUrl}
                    onChange={(e) => setAiUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434"
                    className="w-full px-3 py-2 bg-[#0a0a0b] border border-[#2a2a2c] rounded text-sm text-gray-100 placeholder-gray-600 focus:border-[#80a9c1] outline-none"
                  />
                  <label className="block text-xs font-semibold text-gray-300 mb-2 mt-3">Model name</label>
                  <input
                    type="text"
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    placeholder="hermes"
                    className="w-full px-3 py-2 bg-[#0a0a0b] border border-[#2a2a2c] rounded text-sm text-gray-100 placeholder-gray-600 focus:border-[#80a9c1] outline-none"
                  />
                </div>
              )}

              {aiKind === 'openai' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-gray-300 mb-2">API Endpoint</label>
                    <input
                      type="text"
                      value={aiUrl}
                      onChange={(e) => setAiUrl(e.target.value)}
                      placeholder="https://api.openai.com/v1"
                      className="w-full px-3 py-2 bg-[#0a0a0b] border border-[#2a2a2c] rounded text-sm text-gray-100 placeholder-gray-600 focus:border-[#80a9c1] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-300 mb-2">API Key</label>
                    <input
                      type="password"
                      value={aiKey}
                      onChange={(e) => setAiKey(e.target.value)}
                      placeholder="sk-…"
                      className="w-full px-3 py-2 bg-[#0a0a0b] border border-[#2a2a2c] rounded text-sm text-gray-100 placeholder-gray-600 focus:border-[#80a9c1] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-300 mb-2">Model</label>
                    <input
                      type="text"
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                      placeholder="gpt-4o-mini"
                      className="w-full px-3 py-2 bg-[#0a0a0b] border border-[#2a2a2c] rounded text-sm text-gray-100 placeholder-gray-600 focus:border-[#80a9c1] outline-none"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {step === 'tts-model' && (
            <div className="space-y-3">
              <label className="block text-xs font-semibold text-gray-300">How she speaks</label>
              <button
                onClick={() => { setTtsKind('local'); setError('') }}
                className={`w-full text-left p-3 rounded border transition ${
                  ttsKind === 'local' ? 'bg-[#1f1f21] border-[#80a9c1]' : 'bg-[#0a0a0b] border-[#2a2a2c] hover:border-[#3a3a3c]'
                }`}
              >
                <div className="flex items-start gap-2">
                  <Volume2 size={16} className="mt-0.5" />
                  <div>
                    <div className="text-sm font-medium text-gray-200">
                      Her local voice (VoxCPM2){' '}
                      <span className={`text-xs ${localState === 'off' ? 'text-amber-400' : 'text-emerald-400'}`}>
                        {localState === null ? '' : localState === 'off' ? '· not installed' : '· installed'}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500">
                      On your PC: private, free, unlimited, push-to-talk. Needs an NVIDIA GPU (8 GB+).
                      {localState === 'off' && (
                        <>
                          {' '}Install once with <code className="text-gray-300">pnpm setup:voice</code> (≈10 GB, README → Setup A).
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </button>

              <button
                onClick={() => { setTtsKind('elevenlabs'); setError('') }}
                className={`w-full text-left p-3 rounded border transition ${
                  ttsKind === 'elevenlabs' ? 'bg-[#1f1f21] border-[#80a9c1]' : 'bg-[#0a0a0b] border-[#2a2a2c] hover:border-[#3a3a3c]'
                }`}
              >
                <div className="flex items-start gap-2">
                  <Volume2 size={16} className="mt-0.5" />
                  <div>
                    <div className="text-sm font-medium text-gray-200">ElevenLabs (cloud)</div>
                    <div className="text-xs text-gray-500">
                      No GPU or download. Free plan ≈ 10,000 characters a month. With the local voice installed it speaks
                      just her summaries; she falls back to the local voice when the month runs low.
                    </div>
                  </div>
                </div>
              </button>

              <button
                onClick={() => { setTtsKind('skip'); setError('') }}
                className={`w-full text-left p-3 rounded border transition ${
                  ttsKind === 'skip' ? 'bg-[#1f1f21] border-[#80a9c1]' : 'bg-[#0a0a0b] border-[#2a2a2c] hover:border-[#3a3a3c]'
                }`}
              >
                <div className="text-sm font-medium text-gray-200">None for now</div>
                <div className="text-xs text-gray-500">Set it up later: ⚙ next to Voice in the bottom bar.</div>
              </button>

              {ttsKind === 'elevenlabs' && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-gray-300">ElevenLabs API key</label>
                  <input
                    type="password"
                    value={ttsKey}
                    onChange={(e) => { setTtsKey(e.target.value); setVoices([]); setVoiceId('') }}
                    placeholder="elevenlabs.io → Profile → API keys"
                    autoComplete="off"
                    className="w-full px-3 py-2 bg-[#0a0a0b] border border-[#2a2a2c] rounded text-sm text-gray-100 placeholder-gray-600 focus:border-[#80a9c1] outline-none"
                  />
                  {voices.length > 0 && (
                    <>
                      <label className="block text-xs font-semibold text-gray-300">Her voice</label>
                      <select
                        value={voiceId}
                        onChange={(e) => setVoiceId(e.target.value)}
                        className="w-full px-3 py-2 bg-[#0a0a0b] border border-[#2a2a2c] rounded text-sm text-gray-100 outline-none"
                      >
                        {voices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                            {v.category ? ` · ${v.category}` : ''}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <p className="text-xs text-gray-500">
                    {voices.length ? 'Change it any time in ⚙ next to Voice.' : 'Next checks the key and loads your voices.'} What she
                    says with ElevenLabs is sent to ElevenLabs.
                  </p>
                </div>
              )}
            </div>
          )}

          {step === 'agent-name' && (
            <div className="space-y-4">
              <label className="block text-xs font-semibold text-gray-300 mb-2">Agent Name</label>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="Hermione"
                className="w-full px-3 py-2 bg-[#0a0a0b] border border-[#2a2a2c] rounded text-sm text-gray-100 placeholder-gray-600 focus:border-[#80a9c1] outline-none"
              />
              <p className="text-xs text-gray-400">
                This is how the agent will refer to itself.
              </p>
            </div>
          )}

          {step === 'review' && (
            <div className="space-y-3 text-sm">
              <div className="bg-[#0a0a0b] border border-[#2a2a2c] rounded p-3">
                <div className="text-xs font-semibold text-gray-400 mb-2">AI Provider</div>
                <div className="text-gray-200">{aiKind === 'ollama' ? 'Ollama' : 'OpenAI-compatible'}</div>
                {aiKind === 'ollama' && <div className="text-xs text-gray-500">{aiUrl}</div>}
              </div>
              <div className="bg-[#0a0a0b] border border-[#2a2a2c] rounded p-3">
                <div className="text-xs font-semibold text-gray-400 mb-2">TTS Provider</div>
                <div className="text-gray-200">
                  {ttsKind === 'elevenlabs'
                    ? `ElevenLabs${voices.find((v) => v.id === voiceId) ? ` · ${voices.find((v) => v.id === voiceId)!.name}` : ''}`
                    : ttsKind === 'local'
                      ? `VoxCPM2 (local)${localState === 'off' ? ' · run pnpm setup:voice' : ''}`
                      : 'None for now'}
                </div>
              </div>
              <div className="bg-[#0a0a0b] border border-[#2a2a2c] rounded p-3">
                <div className="text-xs font-semibold text-gray-400 mb-2">Agent Name</div>
                <div className="text-gray-200">{agentName}</div>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 p-3 bg-red-900/20 border border-red-800 rounded text-xs text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-[#2a2a2c] px-6 py-4 flex justify-between gap-3">
          {step !== 'welcome' && (
            <button
              onClick={handleBack}
              className="px-4 py-2 text-sm text-gray-300 hover:text-gray-100 transition"
            >
              Back
            </button>
          )}
          <div className="flex-1" />
          <button
            onClick={() => void handleNext()}
            disabled={busy}
            className="px-4 py-2 bg-[#80a9c1] hover:bg-[#6d98ad] text-black text-sm font-medium rounded transition flex items-center gap-2"
          >
            {busy ? 'Checking…' : step === 'review' ? 'Complete' : 'Next'}
            {step !== 'review' && !busy && <ChevronRight size={16} />}
          </button>
        </div>
      </div>
    </div>
  )
}
