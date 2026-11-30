'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Editor, { loader, type OnMount } from '@monaco-editor/react'
import { Brain, ChevronDown, ChevronRight, File, FolderClosed, FolderOpen, RefreshCw, RotateCcw, Save, Sparkles, X } from 'lucide-react'
import { InlineCompletionProvider } from '@/lib/editor/inline-completion'
import { quickLint, type CodeComment } from '@/lib/editor/code-reviewer'
import { detectCompletionOpportunity, shouldOfferCompletion, type FileContext } from '@/lib/editor/context-analyzer'
import { DiffViewer } from '@/components/DiffViewer'
import { MonacoCommentProvider } from '@/lib/editor/monaco-comments'
import { commentManager, commentToSpeech } from '@/lib/editor/comment-manager'
import { speakAuto } from '@/lib/voice/speaker'

// Monaco from the installed package (/api/monaco), never a CDN: works offline.
// The address must be absolute: Monaco's language workers (TypeScript, JSON …)
// fetch their files from inside a worker, where "/api/…" can't be resolved.
if (typeof window !== 'undefined') loader.config({ paths: { vs: `${window.location.origin}/api/monaco/vs` } })

/** What the chat gets to know about the editor (sent with your next message). */
export interface EditorContext {
  path: string
  language: string
  line: number
  column: number
  /** Selected text, if any (trimmed to a few thousand characters by the sender). */
  selection?: string
  dirty: boolean
}

interface Tab {
  path: string
  language: string
  /** Content as saved on disk. */
  saved: string
  /** Content in the editor. */
  value: string
  mtime: number
  versions: number
  /** Set when the file changed on disk while you had unsaved edits. */
  conflict?: boolean
}

interface Node {
  name: string
  path: string
  dir: boolean
}

const api = (sessionId: string, q: Record<string, string>) => `/api/code?${new URLSearchParams({ sessionId, ...q }).toString()}`

async function json<T>(res: Response): Promise<T> {
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(d?.error || `request failed (${res.status})`), { status: res.status })
  return d as T
}

/**
 * Hermione's code editor (Monaco, the editor inside VS Code), in the preview panel.
 * Files of the session's project folder; saves keep the previous version; files
 * she edits from the chat update here live.
 */
export function CodeEditor({ sessionId, onContext, onClose }: { sessionId: string; onContext?: (c: EditorContext | null) => void; onClose: () => void }) {
  const [root, setRoot] = useState('')
  const [tree, setTree] = useState<Record<string, Node[]>>({})
  const [open, setOpen] = useState<Record<string, boolean>>({ '.': true })
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'error' } | null>(null)
  const [reviewEnabled, setReviewEnabled] = useState(true)
  const [isReviewing, setIsReviewing] = useState(false)
  const [showDiff, setShowDiff] = useState(false)
  const [completedContent, setCompletedContent] = useState<string | null>(null)
  const [isCompleting, setIsCompleting] = useState(false)
  const [completionOpportunity, setCompletionOpportunity] = useState<ReturnType<typeof detectCompletionOpportunity> | null>(null)
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null)
  const completionProviderRef = useRef<InlineCompletionProvider | null>(null)
  const commentProviderRef = useRef<MonacoCommentProvider | null>(null)
  const reviewTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const lastTypingRef = useRef<number>(0)
  const tabsRef = useRef(tabs)
  const activeRef = useRef(active)
  useEffect(() => {
    tabsRef.current = tabs
    activeRef.current = active
  }, [tabs, active])

  const say = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setNotice({ text, tone })
    window.setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), tone === 'error' ? 6000 : 3000)
  }, [])

  const loadDir = useCallback(
    async (dir: string) => {
      try {
        const d = await json<{ entries: Node[] }>(await fetch(api(sessionId, { op: 'tree', dir })))
        setTree((t) => ({ ...t, [dir]: d.entries }))
      } catch (err: any) {
        say(err.message, 'error')
      }
    },
    [sessionId, say],
  )

  // The project changes with the session (its @folder workspace).
  useEffect(() => {
    setTree({})
    setOpen({ '.': true })
    fetch(api(sessionId, { op: 'root' }))
      .then((r) => json<{ root: string }>(r))
      .then((d) => setRoot(d.root))
      .catch(() => setRoot(''))
    void loadDir('.')
  }, [sessionId, loadDir])

  const openFile = useCallback(
    async (path: string) => {
      if (tabsRef.current.some((t) => t.path === path)) return setActive(path)
      try {
        const f = await json<{ path: string; content: string; mtime: number; language: string; versions: number }>(await fetch(api(sessionId, { op: 'file', path })))
        setTabs((ts) => [...ts, { path: f.path, language: f.language, saved: f.content, value: f.content, mtime: f.mtime, versions: f.versions }])
        setActive(f.path)
      } catch (err: any) {
        say(err.message, 'error')
      }
    },
    [sessionId, say],
  )

  const patchTab = (path: string, patch: Partial<Tab>) => setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, ...patch } : t)))

  const reloadFromDisk = useCallback(
    async (path: string) => {
      const f = await json<{ content: string; mtime: number; versions: number }>(await fetch(api(sessionId, { op: 'file', path })))
      patchTab(path, { saved: f.content, value: f.content, mtime: f.mtime, versions: f.versions, conflict: false })
    },
    [sessionId],
  )

  const save = useCallback(
    async (force = false) => {
      const tab = tabsRef.current.find((t) => t.path === activeRef.current)
      if (!tab) return
      try {
        const r = await json<{ mtime: number; versions: number }>(
          await fetch('/api/code', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId, path: tab.path, content: tab.value, baseMtime: tab.mtime, force }),
          }),
        )
        patchTab(tab.path, { saved: tab.value, mtime: r.mtime, versions: r.versions, conflict: false })
        say(`Saved ${tab.path}`)
      } catch (err: any) {
        if (err.status === 409) {
          patchTab(tab.path, { conflict: true })
          say('This file changed on disk since you opened it. Reload it, or overwrite with your version.', 'error')
        } else say(err.message, 'error')
      }
    },
    [sessionId, say],
  )

  const undoSave = useCallback(async () => {
    const tab = tabsRef.current.find((t) => t.path === activeRef.current)
    if (!tab) return
    try {
      const r = await json<{ content: string; mtime: number; versions: number }>(
        await fetch('/api/code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, op: 'undo', path: tab.path }) }),
      )
      patchTab(tab.path, { saved: r.content, value: r.content, mtime: r.mtime, versions: r.versions, conflict: false })
      say('Put back the version from before your last save.')
    } catch (err: any) {
      say(err.message, 'error')
    }
  }, [sessionId, say])

  // Review code and add inline comments
  const runReview = useCallback(
    async (tab: Tab) => {
      if (!reviewEnabled || !commentProviderRef.current) return

      setIsReviewing(true)
      try {
        const res = await fetch('/api/code/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            filePath: tab.path,
            language: tab.language,
            content: tab.value,
          }),
        })

        if (!res.ok) {
          throw new Error('Review failed')
        }

        const result = await res.json()
        const comments = result.comments

        // Display comments in Monaco
        commentProviderRef.current.setComments(result.comments)

        // Speak the primary comment if conditions allow
        if (result.primaryComment && commentManager.canSpeak(result.primaryComment)) {
          const spokenText = commentToSpeech(result.primaryComment)
          speakAuto(spokenText)
          commentManager.markSpoken(result.primaryComment)
        }

        if (result.comments.length > 0) {
          say(`Found ${result.comments.length} issue${result.comments.length > 1 ? 's' : ''}`)
        }
      } catch (err: any) {
        console.error('Code review failed:', err)
      } finally {
        setIsReviewing(false)
      }
    },
    [reviewEnabled, say],
  )

  // Schedule review after typing pause (3 seconds)
  const scheduleReview = useCallback(() => {
    if (!reviewEnabled) return

    const tab = tabsRef.current.find((t) => t.path === activeRef.current)
    if (!tab) return

    lastTypingRef.current = Date.now()

    if (reviewTimeoutRef.current) {
      clearTimeout(reviewTimeoutRef.current)
    }

    reviewTimeoutRef.current = setTimeout(() => {
      const timeSinceTyping = Date.now() - lastTypingRef.current
      if (timeSinceTyping >= 3000) {
        void runReview(tab)
      }
    }, 3000)
  }, [reviewEnabled, runReview])

  // Detect completion opportunities when tab changes
  useEffect(() => {
    const tab = tabs.find((t) => t.path === active)
    if (!tab) {
      setCompletionOpportunity(null)
      return
    }

    const ctx: FileContext = {
      path: tab.path,
      language: tab.language,
      content: tab.value,
    }

    const opportunity = detectCompletionOpportunity(ctx)
    setCompletionOpportunity(opportunity)
  }, [tabs, active])

  // Handle whole-file completion
  const handleCompleteFile = useCallback(async () => {
    if (!tab) return

    setIsCompleting(true)
    say('Hermione is completing the file...')

    try {
      const res = await fetch('/api/code/complete-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          path: tab.path,
          language: tab.language,
          content: tab.value,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Completion failed')
      }

      const data = await res.json()
      setCompletedContent(data.content)
      setShowDiff(true)
      say('Completion ready. Review the changes.')
    } catch (err: any) {
      say(err.message, 'error')
    } finally {
      setIsCompleting(false)
    }
  }, [tabs, active, say, sessionId])

  // Accept completion and apply changes
  const handleAcceptCompletion = useCallback(() => {
    if (!tab || !completedContent) return

    patchTab(tab.path, { value: completedContent })
    setShowDiff(false)
    setCompletedContent(null)
    say('Applied Hermione\'s completion')
  }, [tabs, active, completedContent, say])

  // Reject completion
  const handleRejectCompletion = useCallback(() => {
    setShowDiff(false)
    setCompletedContent(null)
    say('Completion rejected')
  }, [say])



  // Files changed outside the editor (Hermione, git, another program): reload
  // untouched tabs; flag tabs with unsaved edits instead of overwriting them.
  useEffect(() => {
    const timer = window.setInterval(async () => {
      const ts = tabsRef.current
      if (!ts.length || document.hidden) return
      try {
        const { mtimes } = await json<{ mtimes: Record<string, number | null> }>(await fetch(api(sessionId, { op: 'stat', paths: ts.map((t) => t.path).join(',') })))
        for (const t of ts) {
          const m = mtimes[t.path]
          if (m === null || m === undefined || Math.abs(m - t.mtime) <= 1) continue
          if (t.value === t.saved) {
            await reloadFromDisk(t.path)
            say(`${t.path} was updated on disk: reloaded.`)
          } else if (!t.conflict) {
            patchTab(t.path, { conflict: true })
            say(`${t.path} changed on disk while you have unsaved edits.`, 'error')
          }
        }
      } catch {
        /* next round */
      }
    }, 2000)
    return () => window.clearInterval(timer)
  }, [sessionId, reloadFromDisk, say])

  const closeTab = (path: string) => {
    const t = tabsRef.current.find((x) => x.path === path)
    if (t && t.value !== t.saved && !window.confirm(`${path} has unsaved changes. Close it anyway?`)) return
    const rest = tabsRef.current.filter((x) => x.path !== path)
    setTabs(rest)
    // Free the closed file's editor model (models are kept per tab while open).
    const mon = (window as any).monaco
    mon?.editor.getModel(mon.Uri.parse(path))?.dispose()
    if (activeRef.current === path) setActive(rest.length ? rest[rest.length - 1].path : null)
  }

  const tab = tabs.find((t) => t.path === active) ?? null

  // Tell the chat what you're looking at.
  const report = useCallback(() => {
    const ed = editorRef.current
    const t = tabsRef.current.find((x) => x.path === activeRef.current)
    if (!ed || !t) return onContext?.(null)
    const pos = ed.getPosition()
    const sel = ed.getSelection()
    const selection = sel && !sel.isEmpty() ? ed.getModel()?.getValueInRange(sel) : undefined
    onContext?.({ path: t.path, language: t.language, line: pos?.lineNumber ?? 1, column: pos?.column ?? 1, selection, dirty: t.value !== t.saved })
  }, [onContext])
  useEffect(() => {
    report()
  }, [active, tab?.value, report])
  useEffect(() => () => onContext?.(null), [onContext])

  // Update autocomplete provider when file changes
  useEffect(() => {
    const tab = tabs.find((t) => t.path === active)
    if (completionProviderRef.current && tab) {
      completionProviderRef.current.updateOptions({
        path: tab.path,
        language: tab.language,
      })
    }
  }, [tabs, active])

  // Autosave: save dirty tabs after 2 seconds of inactivity
  useEffect(() => {
    const dirtyTabs = tabs.filter((t) => t.value !== t.saved)
    if (!dirtyTabs.length) return

    const timer = setTimeout(() => {
      dirtyTabs.forEach((t) => {
        if (t.path === active) {
          save()
        }
      })
    }, 2000)

    return () => clearTimeout(timer)
  }, [tabs, active, save])

  const onMount: OnMount = (editor, monaco) => {
    editorRef.current = editor
    monaco.editor.defineTheme('hermione', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: { 'editor.background': '#0f0e11', 'editorLineNumber.foreground': '#4b4650', 'editor.selectionBackground': '#3a2f1c', 'editorCursor.foreground': '#e7c78d' },
    })
    monaco.editor.setTheme('hermione')
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void save())
    editor.onDidChangeCursorSelection(() => report())

    // Register inline completion provider for ghost text autocomplete
    completionProviderRef.current = new InlineCompletionProvider({ debounceMs: 400 })
    commentProviderRef.current = new MonacoCommentProvider(editor, monaco)
    const disposable = monaco.languages.registerInlineCompletionsProvider({ pattern: '**' }, completionProviderRef.current)
    
    // Cleanup on unmount
    return () => {
      disposable.dispose()
      completionProviderRef.current?.dispose()
      completionProviderRef.current = null
    }
  }

  const renderDir = (dir: string, depth: number) =>
    (tree[dir] ?? []).map((n) => (
      <div key={n.path}>
        <button
          type="button"
          className={`code-node ${active === n.path ? 'is-active' : ''}`}
          style={{ paddingLeft: 8 + depth * 12 }}
          title={n.path}
          onClick={() => {
            if (!n.dir) return void openFile(n.path)
            const next = !open[n.path]
            setOpen((o) => ({ ...o, [n.path]: next }))
            if (next && !tree[n.path]) void loadDir(n.path)
          }}
        >
          {n.dir ? (open[n.path] ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />) : <span className="w-3" />}
          {n.dir ? open[n.path] ? <FolderOpen className="size-3.5 text-[#c5a871]" /> : <FolderClosed className="size-3.5 text-[#c5a871]" /> : <File className="size-3.5 text-[#8e8791]" />}
          <span className="truncate">{n.name}</span>
        </button>
        {n.dir && open[n.path] && renderDir(n.path, depth + 1)}
      </div>
    ))

  const dirty = !!tab && tab.value !== tab.saved

  return (
    <div className="code-editor">
      <div className="code-bar">
        <span className="code-root" title={root}>
          {root ? root.split(/[\\/]/).filter(Boolean).pop() : 'Project'}
        </span>
        <button type="button" onClick={() => void loadDir('.')} title="Refresh the file list">
          <RefreshCw className="size-3.5" />
        </button>
        <span className="flex-1" />
        {tab && (
          <>
            <button type="button" disabled={!tab.versions} onClick={() => void undoSave()} title={tab.versions ? 'Put back the version from before your last save' : 'No earlier saved version'}>
              <RotateCcw className="size-3.5" /> Undo save
            </button>
            <button type="button" className={dirty ? 'is-primary' : ''} disabled={!dirty} onClick={() => void save()} title="Save (Ctrl+S)">
              <Save className="size-3.5" /> Save
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => {
            const unsaved = tabsRef.current.filter((t) => t.value !== t.saved).map((t) => t.path)
            if (unsaved.length && !window.confirm(`Unsaved changes in ${unsaved.join(', ')}. Close the editor anyway?`)) return
            onClose()
          }}
          title="Close the editor"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="code-body">
        <nav className="code-tree" aria-label="Project files">
          {renderDir('.', 0)}
        </nav>
        <div className="code-main">
          {tabs.length > 0 && (
            <div className="code-tabs" role="tablist">
              {tabs.map((t) => (
                <div key={t.path} className={`code-tab ${t.path === active ? 'is-active' : ''}`} role="tab" aria-selected={t.path === active}>
                  <button type="button" onClick={() => setActive(t.path)} title={t.path}>
                    {t.path.split('/').pop()}
                    {t.value !== t.saved && <span className="code-dot" aria-label="unsaved" />}
                  </button>
                  <button type="button" className="code-tab-x" onClick={() => closeTab(t.path)} aria-label={`Close ${t.path}`}>
                    <X className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {tab?.conflict && (
            <div className="code-conflict">
              {tab.path} changed on disk while you had unsaved edits.
              <button type="button" onClick={() => void reloadFromDisk(tab.path)}>Use the version on disk</button>
              <button type="button" onClick={() => void save(true)}>Keep mine (overwrite)</button>
            </div>
          )}
          {tab ? (
            <Editor
              // One model per file (by path), kept while switching tabs: each tab
              // keeps its own undo history, cursor and scroll position.
              path={tab.path}
              keepCurrentModel
              saveViewState
              language={tab.language}
              value={tab.value}
              theme="hermione"
              onMount={onMount}
              onChange={(v) => patchTab(tab.path, { value: v ?? '' })}
              options={{ fontSize: 13, minimap: { enabled: false }, scrollBeyondLastLine: false, automaticLayout: true, tabSize: 2, wordWrap: 'off', renderWhitespace: 'selection' }}
              loading={<div className="code-empty">Loading the editor…</div>}
            />
          ) : (
            <div className="code-empty">
              <p>Open a file from the list.</p>
              <p className="code-hint">Ctrl+S saves. Hermione sees the file, line and selection you&apos;re on when you chat.</p>
            </div>
          )}
          {notice && <div className={`code-notice is-${notice.tone}`}>{notice.text}</div>}
        </div>
      </div>

      {/* Diff Viewer for whole-file completion */}
      {showDiff && tab && completedContent && (
        <DiffViewer
          original={tab.value}
          modified={completedContent}
          language={tab.language}
          path={tab.path}
          onAcceptAll={handleAcceptCompletion}
          onReject={handleRejectCompletion}
          onClose={() => setShowDiff(false)}
        />
      )}
    </div>
  )
}
