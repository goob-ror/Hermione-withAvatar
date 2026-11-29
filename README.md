# Hermione AI Agent

> A comprehensive AI assistant with productivity integrations, smart context engine, and development tools.

Built on **Next.js 16 + React 19 + TypeScript**, integrating with Google Workspace, Telegram, GitHub, and local/cloud AI providers.

---

## ✨ Features

### 🤖 Models — any provider, automatic failover
- **Auto-detection**: local runtimes (Ollama, LM Studio, llama.cpp, vLLM, Jan, KoboldCpp…) found on their default ports; API keys in `.env` show up as ready-to-add providers
- **One-click presets**: OpenAI, Anthropic, Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI, Together, Fireworks — paste a key, models load
- **One picker** for every model on every provider; non-chat models (embeddings, TTS, image, agent-only…) are hidden automatically
- **Failover**: when a provider runs out of quota / credit or is rate-limited, the turn continues on the next model or provider (local first) and the exhausted one is skipped until it resets

### 🎬 Content Forge
- Separate **Chat** and **Content Forge** workspaces, each with its own session history
- **Trending in your country**: today's and tomorrow's viral topics from live Google Trends data, one AI call cached for 48 h
- A content-strategist prompt and a research-only tool set for short-form video work
- **Clips by [AutoClip](../../Tools/AutoClip)** (your local clipper, connected as an MCP server with `autoclip mcp`): a long video or YouTube link in, ranked, captioned 9:16 clips out, played in the chat (`clip_show`) and attached on the upload page (`clip_upload`). Found at `AUTOCLIP_DIR` or `~/Documents/Projects/Tools/AutoClip` and added as a default connector
- **Motion videos** (`motion-video` skill): explainers, promos, title sequences, kinetic type and animated charts. She storyboards, designs the scene as an HTML/CSS/JS animation and renders it frame by frame in Chrome/Edge (virtual clock, WebCodecs H.264, no ffmpeg) to an `.mp4`, checks the preview frames herself, and the chat shows a player with **Download MP4**. Sound to fit the video: narration in her own voice (`voice_record`: ElevenLabs or local VoxCPM2 — ElevenLabs is used for her voice only), **music she composes** (`score.mjs`: a score of chords, sections, builds and drops in five styles, rendered offline, with beat/bar/kick times so the visuals sync to the music) or open-license library tracks (`sound_search` / `sound_fetch` on Openverse: CC0, public domain, CC BY — credits collected automatically), and sound effects (free offline kit, or Openverse). Mixed with ducking under the voice and mastered to -14 LUFS

### 🌐 Web Research
- `web_search`, `web_fetch`, `site_inspect`, `page_open` run **without approval** on the public internet (never localhost / LAN)
- Keyless search (DuckDuckGo → Bing), optional **Chrome profile** search for fewer bot checks, optional Google API / own SearXNG

### 🎯 Token Optimization
- **History compaction**: last 6 exchanges in full, older ones summarised, old tool output trimmed (~77% fewer tokens per request in long research sessions)
- **Real token usage**: counts reported by the provider, shown per chat and per day under the composer
- **RTK Compression**: 60-90% token reduction on terminal output (git/grep/ls/tree/logs)
- **Lazy Senior Dev Mode**: YAGNI-biased coding with auto-detection

### 📧 Communication Hub
- **Gmail**: Multi-account support, search, send, read
- **Google Calendar**: Event management and scheduling
- **Google Tasks**: Task lists with subtasks
- **Google Drive**: Filename + full-text content search
- **Telegram Bot**: Message sending and chat monitoring
- **Documents Auto-sync**: Bi-directional sync with Google Drive

### 🧠 Smart Context Engine
- **Unified Search**: Query across Gmail, Calendar, Tasks, Drive, GitHub in one call
- **Session Restoration**: Resume where you left off (24-hour window)
- **Agent Memory**: Learns user preferences, communication style, domain expertise
- **Context Suggestions**: Auto-suggest relevant resources from conversation

### 💾 Session Management & Persistence
- **Session History**: Browse and resume recent sessions from sidebar
- **Persistent Storage**: Sessions automatically saved to disk (`.hermione/sessions/`)
- **Session Continuity**: Resume existing sessions without welcome screen—only show welcome for new sessions
- **Auto-restore**: Sessions load from disk on server restart
- **Session Metadata**: Track message count, last activity, creation time

### 🧠 Thinking & Extended Reasoning
- **Thinking Effort Dropdown**: Control AI reasoning depth (off/low/medium/high)
- **Token Budgets**: 0K / 2K / 5K / 10K tokens per level to prevent slow inference
- **Extended Thinking**: Extended thinking mode when enabled
- **Performance Optimized**: Prevents slowness from token budget caps

### ⚡ Smart Caching System
- **Multi-layer Caching**: UI state, providers, models, sessions, preferences
- **TTL-based Expiration**: 
  - UI state: 5 minutes
  - Providers/models: 1-24 hours
  - Sessions: 24 hours
  - User preferences: 7 days
- **localStorage Backend**: Fast, local, persistent cache
- **Auto-cleanup**: Expired entries automatically removed
- **Zero-cost Restarts**: Cold start with warm cache = instant availability

### 💻 Coding Agent
- **Works in any project**: point her at a folder with `@C:\path\to\project`; she reads its `HERMIONE.md` / `AGENTS.md` / `CLAUDE.md` / `.github/copilot-instructions.md`
- **Search, then edit**: `fs_grep` (regex in files) and `fs_glob` (files by pattern); `fs_read` pages long files with line numbers; `fs_edit` makes exact replacements only after reading the file, and `fs_write` won't overwrite a file she hasn't fully read
- **Sees what she broke**: every edit to TypeScript/JavaScript comes back with the project's TypeScript errors for that file (Python: syntax; JSON: parse)
- **Review and undo**: approval cards show a coloured diff; each turn's file changes appear in the chat with an **Undo** button (files changed since are never overwritten)
- **Git** (via simple-git): `git_status`, `git_diff`, `git_log`, and `git_commit` with approval — never pushes
- **Background processes**: `process_start` a dev server or watcher, `process_read` its output, `process_input` into interactive programs, `process_stop` (whole process tree)
- **Up to 50 tool rounds per message** (`HERMIONE_MAX_ROUNDS`), with older tool output compacted so long runs fit the context
- **Coding bench**: `npm run bench` runs 10 realistic tasks against the running Hermione and reports a pass rate (`--only <id>`, `--model <id>`, `--selftest`)

### 💻 Development Tools
- **GitHub Integration**: Issues, PRs, CI status monitoring, snippet library
- **Document Generation**: Auto-generate README, API docs, setup guides
- **Deployment Monitoring**: Track GitHub Actions, Vercel, Railway, health checks
- **Workflow Templates**: PR templates, issue templates, pre-commit hooks, CI/CD configs

### 🎨 User Interface
- **Live2D Avatar**: Interactive companion with personality (see SOUL.md)
- **One model picker** in the top bar: every provider's models, searchable, with context sizes
- **Chat input**: paste or drop pictures (vision models), long pastes as `pasted[n].txt` chips, 🎤 push-to-talk
- **Context meter** beside Send, with a *New chat* button when the context fills up
- **Memory Bank** and **Capabilities** pages; voice settings (⚙ next to Voice)

---

## 🚀 Quick Start

### Choose a setup

Hermione is the same app either way. What differs is **where her voice comes from**:

| | **Setup A: local voice (VoxCPM2)** | **Setup B: ElevenLabs (no local voice)** |
|---|---|---|
| Best for | A PC with an NVIDIA GPU, 8 GB+ VRAM | Any PC (no GPU), or a light, fast install |
| Voice | VoxCPM2 on your GPU: private, free, unlimited | ElevenLabs in the cloud: very natural, needs an account |
| Download | ≈ 10 GB once (Python env + models) | Nothing extra |
| Cost | Free | Free plan ≈ 10,000 characters a month, then a paid plan |
| Push-to-talk 🎤 | ✅ Whisper, on your PC | ❌ needs Setup A |
| Privacy | Nothing leaves your PC | What she says aloud is sent to ElevenLabs |

**Both:** add an ElevenLabs key to Setup A. ElevenLabs then speaks her summaries and VoxCPM2 everything else, and
VoxCPM2 takes over completely when the month's characters run low.

### 1. Install Hermione (both setups)

Prerequisites:
- Node.js 20+ (pnpm comes with it via `corepack`)
- At least one model source: [Ollama](https://ollama.com) or an API key (free tiers: Groq, OpenRouter, Mistral, Gemini)
- Optional: Google Chrome, for searching through a Chrome profile

```bash
git clone <your-repo-url>
cd Hermione-withAvatar
corepack pnpm install
cp .env.example .env
```

Every setting is documented in [`.env.example`](./.env.example).

### 2A. Voice with VoxCPM2 (local)

Needs Windows, an NVIDIA GPU with 8 GB+ VRAM, and [Python 3.12](https://www.python.org/downloads/) (tick "Add to PATH").

```bash
corepack pnpm setup:voice                  # PyTorch (CUDA 12.8), VoxCPM2, Whisper small — ≈10 GB
corepack pnpm setup:voice -- -NoWhisper    # without push-to-talk (≈1 GB less)
corepack pnpm setup:voice -- -DryRun       # show the steps, download nothing
```

It creates `tools/voxcpm/.venv`, downloads the models into `tools/voxcpm/hf`, and checks the GPU. It's safe to run
again: finished steps are skipped. Versions are pinned to the ones Hermione is tested with.

**How it runs**
- Her voice starts with the app and loads in the background: 1–3 minutes the very first time (she designs her voice
  once and compiles for your GPU), then about 45–60 seconds.
- **Her voice:** `tools/voxcpm/voice/reference-<lang>.wav` (+ `.txt` transcript) is the voice she clones for English
  and Indonesian. Replace it with 10–20 s of clean speech and its exact transcript to change her voice. Cloning
  quality depends mostly on this clip.

**Tuning (8 GB GPUs)**
- On an RTX 4060 Laptop she speaks at about 0.85× real time: the GPU is the limit, so playback buffers about 1–2 s
  first. That buffer is learned from your machine.
- Push-to-talk recognition runs on the GPU when ≥ 900 MB of VRAM is free (0.3–1 s per sentence), otherwise on the CPU
  (about 4 s). Force one with `HERMIONE_ASR_DEVICE=cpu|cuda`.
- Free the GPU when she's idle: `HERMIONE_VOXCPM_IDLE_MIN=10` unloads the voice after 10 unused minutes. The desktop
  app also unloads it after 15 minutes in the tray, and while a game runs (see below).
- Turn the local voice off without uninstalling it: `HERMIONE_VOXCPM=off`.

### 2B. Voice with ElevenLabs (no GPU)

Skip `setup:voice` entirely. Then:

1. Create an account at [elevenlabs.io](https://elevenlabs.io) and copy an API key (Profile → API keys).
2. Start Hermione (step 3), click **⚙** next to **Voice** in the bottom bar, and paste the key. Or set
   `ELEVENLABS_API_KEY` in `.env`.
3. Pick a voice (▶ plays ElevenLabs' free sample).
4. **Use ElevenLabs for:** with no local voice she speaks her summaries, questions, greetings and Read aloud; thinking
   lines stay silent so the month lasts. Choose **Everything** to hear the thinking lines too.

**Making the free characters last**
- **Model:** *Flash v2.5* (the default) is the fastest and costs half a credit per character. *Multilingual v2* sounds
  richest.
- **Caching:** a line she has said before plays from disk and costs nothing.
- **Usage:** the ⚙ panel shows this month's usage and the reset date. Below 300 characters left she stops using
  ElevenLabs until the reset, and uses the browser's voice if there's no local one.
- **Terms:** one account. ElevenLabs' terms don't allow multiple free accounts. On the free plan their audio is for
  non-commercial use, with attribution.

### 3. Run it

```bash
corepack pnpm dev                # in the browser: http://localhost:3000
corepack pnpm desktop            # as a desktop app (Windows), from this folder
corepack pnpm desktop:installer  # build a self-contained installer: dist-desktop/Hermione Setup <version>.exe
```

### Desktop app (Windows)

`pnpm desktop` runs her production server from this folder and rebuilds by itself when the source is newer than the
last build. A desktop shortcut can point at `node_modules\electron\dist\electron.exe "<this folder>"`.

- Closing the window keeps her in the tray so the voice stays loaded; tray → **Quit** stops everything.
- **Ctrl+Alt+H** shows or hides her, and **Ctrl+Alt+Space** starts push-to-talk, from anywhere.
- The server and the voice service stop on their own if the app crashes, so GPU memory is always freed.
- Only the app's own window can use her server: a fresh access token every launch (tray → Open in browser passes it on).
- Logs: `%APPDATA%\Hermione\logs\server.log` (tray → Open logs folder). Port 3210 by default (`HERMIONE_PORT`).

**The installer** (`pnpm desktop:installer`) is **self-contained**: it carries her server (≈500 MB) and runs it with
its own Node, with no project folder or Node install needed.
- **Data:** `%APPDATA%\Hermione\data`. On first launch it is copied once from this project's `.hermione` (chats,
  providers, memories, permissions, capabilities). Browser profiles are recreated rather than copied. The project
  folder is never changed. Her default workspace is `Documents\Hermione`.
- **Voice:** `%LOCALAPPDATA%\Hermione\voice` if set up there, otherwise this project's `tools/voxcpm` is reused
  (`HERMIONE_VOICE_HOME` to choose), otherwise ElevenLabs (Setup B).
- **Safety:** packaging copies only a whitelist out of Next's standalone build, which traces the whole project
  including `.env` and API keys. It then completes the packages from the pnpm store, and refuses to package if any of
  your secret values appears in the bundle.

**Talking to her** (Setup A)
- 🎤 in the input bar, or **Ctrl+Alt+Space**: talk, and it stops when you go quiet. Whisper writes it down locally, and
  the text lands in the input box for you to check and send. It's never sent automatically.
- **Interrupt** (next to Voice, off by default): while she speaks the microphone listens (echo-cancelled), and she
  stops when you start talking.

**GPU**
- The app's window draws on the integrated GPU so the RTX stays free for her voice (`HERMIONE_GPU=high` to undo).
- Hidden in the tray for 15 minutes → the voice unloads, and starts reloading the moment you open her
  (`HERMIONE_UNLOAD_HIDDEN_MIN`, 0 = never).
- A game in exclusive fullscreen, or any fullscreen app while VRAM is short (< 600 MB free), for 20 s → the voice
  pauses and stays unloaded until it closes. A fullscreen video doesn't count. `HERMIONE_GAME_PAUSE=off` disables it.

---

## 🔧 Configuration

### Environment Variables

```env
GOOGLE_CLIENT_ID=your_client_id
GOOGLE_CLIENT_SECRET=your_client_secret
GOOGLE_REDIRECT_URI=http://localhost:3000/api/google/callback

TELEGRAM_BOT_TOKEN=your_bot_token

GITHUB_TOKEN=ghp_your_token
GITHUB_OWNER=your_username
```

### First Run Setup

1. **Startup Modal**: Configure the AI provider
2. **Voice**: Setup A (`pnpm setup:voice`) or Setup B (ElevenLabs key in ⚙ next to Voice)
3. **Integrations**: Set up Google, Telegram, GitHub
4. **Agent Name**: Customize personality

---

## 📁 Project Structure

```
lib/
├── compression/    # RTK token compression
├── modes/          # Lazy Dev mode
├── google/         # Google APIs (6 modules)
├── telegram/       # Telegram bot
├── github/         # GitHub client
├── context/        # Search + session restoration
├── memory/         # Agent learnings + user profile
├── cache/          # Multi-layer caching system (NEW)
├── storage/        # Session persistence
└── dev/            # Document gen + deployment

components/
├── ModelPicker.tsx          # Top-bar model picker
├── ComposerAttachments.tsx  # Pictures, pasted files, copyable blocks
├── VoiceInput.tsx           # Push-to-talk, interrupt toggle
├── VoiceSettings.tsx        # ElevenLabs settings
├── MemoryBank.tsx           # Memories, notes, lessons
└── Capabilities.tsx         # Skills, connectors, plugins

capabilities/skills/         # Built-in skills (documents, motion video, code review, research…)
electron/                    # Desktop app (main process, splash, icon)

app/api/
├── context/        # Search + restoration
├── google/         # OAuth + operations
├── telegram/       # Bot endpoints
├── github/         # Issues, PRs, snippets
├── memory/         # Profile + learnings
├── sessions/       # Session list & load (NEW)
└── dev/            # Documents, workflows, deployments
```

---

## 🎭 Personality

See [SOUL.md](./SOUL.md) for complete specification.

**Core**: Technically sharp, warm, curious, honest. Dry humor. Never pretends to emotions.

---

## 🔌 Integrations

### Google Workspace
- **Gmail**: Multi-account, search, send
- **Calendar**: Events CRUD
- **Tasks**: Task lists, subtasks
- **Drive**: Filename + content search, auto-sync

### Telegram
- Send messages
- Monitor updates
- Forward messages

### GitHub
- Issues & PRs
- CI/CD monitoring
- Code snippets

### Deployment
- GitHub Actions
- Vercel
- Railway
- Health checks

---

## 🧪 Development

```bash
corepack pnpm dev            # Start dev server
corepack pnpm check          # typecheck + lint + tests + publish (secret) check
corepack pnpm test           # vitest (unit + integration, never touches .hermione)
corepack pnpm lint           # ESLint (Next 16 flat config)
corepack pnpm format         # Prettier
corepack pnpm build          # Production build
```

Tests live in `tests/`; the failover integration test runs two fake providers in-process.

---

## 📊 Token Efficiency

**RTK Compression reduces tokens by 60-90%**:
- Git logs: ~90% reduction
- File listings: Filenames + sizes only
- Tree structures: 2-level collapse
- Log files: Grouped by level

**Real-world**: 10,000-token git log → 1,000 tokens

---

## 🎯 Lazy Senior Dev Mode

Auto-detects coding tasks, YAGNI-biased prompting:
- Reuse stdlib
- No premature abstraction
- Minimal code

---

## 🔐 Security

- **Approval gates**: file writes/deletes, shell and terminal commands, and clicking/typing on websites (`page_act` click/fill/submit/scroll) always ask first
- **Public-internet-only automatic tools**: every request and redirect hop must resolve to a public address — no localhost, LAN or cloud-metadata access
- **Sandboxed preview**: pages render with an opaque origin (CSP `sandbox` + iframe `sandbox`), so their scripts can't reach Hermione
- **API guard** (`proxy.ts`): loopback hosts only (DNS-rebinding safe), refuses `Origin: null`, cross-origin writes and cross-site background requests
- **Validated input**: state-changing API routes check request bodies with zod; approvals require an explicit `approve`/`deny`
- **Prompt-injection screening**: page text is scanned for instruction-shaped content and always treated as data
- **Secrets**: API keys stay server-side and are never returned to the browser; keys can live in `.env` (referenced by name) instead of `.hermione/providers.json`. Note: `.hermione/` (provider keys, Google OAuth tokens) is stored **unencrypted** — keep it private
- Root-locked filesystem and allowlist-based shell

---

## 📝 License

MIT

---

## 📊 Implementation

- **18 libraries** (~11K+ lines)
- **10 React components**
- **15 API routes**
- **7 storage modules**
- **All typecheck ✅ passing**

### Phases Completed
✅ Phase 1: RTK compression + Lazy Dev Mode
✅ Phase 2: Google multi-account integration
✅ Phase 3: Telegram + GitHub
✅ Phase 4: Smart context engine + memory
✅ Phase 5: Development tools
✅ Phase 6: UI components
✅ Phase 7: Session persistence + thinking controls + caching system

---

**Note**: Hermione is designed for personal use with your own API keys. No telemetry or data collection.
