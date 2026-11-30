import { NextRequest, NextResponse } from 'next/server'
import { abandonPending, runAgent, systemPromptFor } from '@/lib/agent/loop'
import { ensureSession, getSession, parseMode } from '@/lib/agent/session'
import { agentStream } from '@/lib/agent/stream'
import { defaultRoot, parseFolderMention, rememberWorkspace, withWorkspace } from '@/lib/agent/workspace'
import {
  activeProviderId,
  configDir,
  getProvider,
  publicProviders,
  resolvedKey,
  setProviderDefaultModel,
} from '@/lib/agent/providers'
import { listModels } from '@/lib/agent/openai'
import { z } from 'zod'
import { id, Mode, parseBody, ThinkingEffort } from '@/lib/http/validate'
import { DATA_URL, MAX_IMAGES, saveImage } from '@/lib/agent/images'
import { splitMessage } from '@/lib/attachments'
import { EditorContextSchema, editorNote } from '@/lib/editor/context'

/**
 * GET /api/agent — health of the ACTIVE provider plus its model list.
 * Keeps the legacy `models: [{ name }]` shape so existing clients still work.
 */
export async function GET(req: NextRequest) {
  const providerId = new URL(req.url).searchParams.get('providerId') || undefined
  const provider = getProvider(providerId ?? activeProviderId())

  try {
    const models = await listModels(provider.baseUrl, resolvedKey(provider), provider.kind)
    if (!models.length && provider.kind === 'ollama') {
      return NextResponse.json(
        { online: false, provider: provider.id, error: `no models at ${provider.baseUrl}` },
        { status: 502 },
      )
    }
    return NextResponse.json({
      provider: provider.id,
      kind: provider.kind,
      baseUrl: provider.baseUrl,
      online: true,
      models: models.map((m) => ({ ...m, name: m.id, model: m.id })),
      ...publicProviders(),
    })
  } catch (err: any) {
    return NextResponse.json(
      {
        provider: provider.id,
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        online: false,
        error: `${provider.label} is unreachable`,
        detail: err?.message ?? String(err),
      },
      { status: 503 },
    )
  }
}

/**
 * POST /api/agent — append a user message and run the agent loop.
 * Body: { sessionId, model, message, thinkingEffort?, providerId?, retry? }
 * retry: regenerate the answer to the last message instead of adding it again.
 * Returns an NDJSON stream of AgentEvent objects.
 */
const AgentBody = z.object({
  sessionId: id(),
  model: id(),
  // Pasted text attachments ride inside the message (lib/attachments.ts), so it can be long.
  message: z.string().max(400_000).default(''),
  /** Pictures as data: URLs (PNG, JPEG, WebP, GIF), already scaled down by the app. */
  images: z.array(z.string().max(12_000_000).regex(DATA_URL, 'must be a PNG, JPEG, WebP or GIF data URL')).max(MAX_IMAGES).optional(),
  thinkingEffort: ThinkingEffort.default('low'),
  providerId: id().optional(),
  mode: Mode.optional(),
  retry: z.boolean().optional(),
  /** The code editor's file, cursor and selection (when it is open). */
  editor: EditorContextSchema.optional(),
}).refine((b) => b.message.trim().length > 0 || !!b.images?.length, { message: 'message is required', path: ['message'] })

export async function POST(req: NextRequest) {
  const parsed = await parseBody(req, AgentBody)
  if (!parsed.ok) return parsed.response
  const { sessionId, model, message, thinkingEffort, providerId } = parsed.data
  const body = parsed.data

  // Store pasted pictures first, so a bad one changes nothing in the session.
  let images: string[] = []
  try {
    images = body.retry ? [] : (body.images ?? []).map(saveImage)
  } catch (err: any) {
    return NextResponse.json({ error: `could not attach the image: ${err?.message ?? err}` }, { status: 400 })
  }

  const resolvedProvider = providerId ?? activeProviderId()
  // Remember the pick so this provider reopens on the same model next time.
  try {
    setProviderDefaultModel(resolvedProvider, model)
  } catch {
    /* non-fatal */
  }
  // A session's mode is fixed when it is created; later requests can't flip it.
  const mode = getSession(sessionId)?.mode ?? parseMode(body.mode)
  const session = ensureSession(sessionId, model, '', resolvedProvider, mode)

  // "@<folder>" in the operator's own message: this session now works in that folder.
  // Only what you typed counts — not text inside a pasted attachment.
  const mention = body.retry
    ? { folder: undefined, problems: [] as string[] }
    : parseFolderMention(splitMessage(message).text, configDir())
  const switched = !!mention.folder && mention.folder !== session.workspace
  if (mention.folder) {
    session.workspace = mention.folder
    rememberWorkspace(configDir(), mention.folder)
  }

  // Keep the system prompt in sync when the operator switches models,
  // providers or folders mid-session (native tools vs text protocol differ per model).
  const prompt = await withWorkspace(session.workspace, () => systemPromptFor(model, resolvedProvider, mode))
  if (session.messages[0]?.role === 'system' && session.messages[0].content !== prompt) {
    session.messages[0] = { role: 'system', content: prompt }
  }

  // Retry: drop the last answer (and its tool calls) and answer the same message again.
  const lastUser = session.messages.map((m) => m.role).lastIndexOf('user')
  if (body.retry && lastUser > 0 && session.messages[lastUser].content === message) {
    session.messages.splice(lastUser + 1)
    session.pending = undefined
  } else {
    // An open permission card or question is answered by this message instead.
    abandonPending(session)
    // Tell the model what the app did with an @ mention (it can't see the app).
    const notes = [
      ...(switched ? [`[The app switched this session's project folder to ${session.workspace}.]`] : []),
      ...mention.problems.map((p) => `[The app could not use an @ folder: ${p}.]`),
      ...(body.editor ? [editorNote(body.editor)] : []),
    ]
    session.messages.push({
      role: 'user',
      content: notes.length ? `${message}\n\n${notes.join('\n')}`.trim() : message,
      ...(images.length ? { images } : {}),
    })
  }

  return agentStream((emit, signal) => {
    emit({ type: 'workspace', path: session.workspace ?? null, defaultRoot: defaultRoot(), problems: mention.problems })
    return runAgent(session, { thinkingEffort, providerId: resolvedProvider, signal }, emit)
  }, req.signal)
}
