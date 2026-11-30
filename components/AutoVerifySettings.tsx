/**
 * Auto-Verify Settings Component
 * Allows users to toggle auto-verification and configure its behavior
 */

'use client'

import { useState, useEffect } from 'react'
import { Check, X, Loader2 } from 'lucide-react'

export interface AutoVerifySettingsProps {
  sessionId: string
  onSettingsChange?: (settings: AutoVerifySettings) => void
}

export interface AutoVerifySettings {
  enabled: boolean
  mode: 'full' | 'quick'
  askFirst: boolean
  devCommand?: string
  port?: number
}

export function AutoVerifySettings({ sessionId, onSettingsChange }: AutoVerifySettingsProps) {
  const [settings, setSettings] = useState<AutoVerifySettings>({
    enabled: true,
    mode: 'quick',
    askFirst: false,
    port: 3210,
  })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  // Load settings from session
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}`)
        if (res.ok) {
          const data = await res.json()
          if (data.session?.autoVerifySettings) {
            setSettings(data.session.autoVerifySettings)
          }
        }
      } catch (err) {
        console.error('Failed to load auto-verify settings:', err)
      }
    }
    loadSettings()
  }, [sessionId])

  const handleSave = async () => {
    setSaving(true)
    setSaved(false)

    try {
      const res = await fetch(`/api/sessions/${sessionId}/auto-verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      })

      if (res.ok) {
        setSaved(true)
        setTimeout(() => setSaved(false), 2000)
        onSettingsChange?.(settings)
      }
    } catch (err) {
      console.error('Failed to save settings:', err)
    } finally {
      setSaving(false)
    }
  }

  const updateSetting = <K extends keyof AutoVerifySettings>(
    key: K,
    value: AutoVerifySettings[K]
  ) => {
    setSettings(prev => ({ ...prev, [key]: value }))
  }

  return (
    <div className="auto-verify-settings">
      <div className="settings-header">
        <h3>Auto-Verification</h3>
        <p>Hermione verifies her code changes work correctly</p>
      </div>

      <div className="settings-body">
        {/* Enable/Disable */}
        <div className="setting-row">
          <label>
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={e => updateSetting('enabled', e.target.checked)}
            />
            <span className="setting-label">Enable auto-verification</span>
          </label>
          <span className="setting-hint">
            Automatically verify after code changes
          </span>
        </div>

        {/* Mode */}
        <div className="setting-row">
          <span className="setting-label">Verification mode</span>
          <div className="setting-options">
            <label className="radio-option">
              <input
                type="radio"
                checked={settings.mode === 'quick'}
                onChange={() => updateSetting('mode', 'quick')}
                disabled={!settings.enabled}
              />
              <span>Quick (logs only)</span>
            </label>
            <label className="radio-option">
              <input
                type="radio"
                checked={settings.mode === 'full'}
                onChange={() => updateSetting('mode', 'full')}
                disabled={!settings.enabled}
              />
              <span>Full (with screenshots)</span>
            </label>
          </div>
          <span className="setting-hint">
            Quick is faster, Full includes visual verification
          </span>
        </div>

        {/* Ask First */}
        <div className="setting-row">
          <label>
            <input
              type="checkbox"
              checked={settings.askFirst}
              onChange={e => updateSetting('askFirst', e.target.checked)}
              disabled={!settings.enabled}
            />
            <span className="setting-label">Ask before verifying</span>
          </label>
          <span className="setting-hint">
            Hermione will ask permission before running verification
          </span>
        </div>

        {/* Port */}
        <div className="setting-row">
          <label>
            <span className="setting-label">Dev server port</span>
            <input
              type="number"
              value={settings.port || 3210}
              onChange={e => updateSetting('port', parseInt(e.target.value))}
              disabled={!settings.enabled}
              className="port-input"
            />
          </label>
          <span className="setting-hint">
            Default: 3210 (Hermione's port)
          </span>
        </div>
      </div>

      <div className="settings-footer">
        <button
          type="button"
          className="save-button"
          onClick={handleSave}
          disabled={saving}
        >
          {saving ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Saving...
            </>
          ) : saved ? (
            <>
              <Check className="size-4" />
              Saved
            </>
          ) : (
            'Save Settings'
          )}
        </button>
      </div>
    </div>
  )
}
