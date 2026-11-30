# Auto-Verification System for Hermione

## Overview

This system ensures Hermione verifies her code changes work correctly by:
1. Starting/monitoring a dev server in the background
2. Checking logs for errors
3. Capturing screenshots
4. Using vision AI to analyze the UI
5. Reporting issues or confirming success

---

## Architecture

### Components Created

#### 1. **Dev Server Manager** (`lib/agent/dev-server-manager.ts`)
- Starts dev server as background process
- Monitors logs for "ready" and error patterns
- Keeps server running across tasks
- Auto-restarts on crashes
- Provides real-time log access

```typescript
const devServer = getDevServer({
  command: 'npm run dev',
  cwd: projectRoot,
  port: 3000,
  readyPattern: /ready|compiled/i,
  errorPattern: /error|failed/i,
})

await devServer.start()
```

#### 2. **Visual Verifier** (`lib/agent/visual-verifier.ts`)
- Captures screenshot of running app
- Uses main model (with vision) to analyze
- Checks for: layout issues, errors, broken UI, styling problems
- Returns structured feedback: passed/failed, issues, fixes

```typescript
const result = await verifyVisual({
  screenshotPath: './screenshot.png',
  changesDescription: 'Added code review feature',
  url: 'http://localhost:3000',
})

// result.passed: boolean
// result.issues: string[]
// result.fixes: string[]
```

#### 3. **Verification Workflow** (`lib/agent/verify-workflow.ts`)
- Orchestrates: server → logs → screenshot → analysis
- Two modes: full (with vision) or quick (logs only)
- Returns comprehensive report
- Formats results for Hermione to speak

```typescript
const result = await runVerificationWorkflow({
  projectRoot: '/path/to/project',
  devCommand: 'npm run dev',
  port: 3000,
}, 'Implemented Phase 3 code review')

console.log(formatVerificationReport(result))
```

#### 4. **API Endpoints** (`app/api/verify/route.ts`)
- `POST /api/verify` — Full verification with vision
- `GET /api/verify/quick` — Quick log-only check

#### 5. **Screenshot Utility** (`lib/browser/screenshot.ts`)
- Placeholder for Playwright MCP integration
- Ready for real screenshot capture implementation

---

## Integration Points

### Where This Should Be Used

#### **A. In Code Mode (Automatic)**

After Hermione makes code changes, automatically verify:

```typescript
// In lib/agent/code-mode-handler.ts or similar

async function afterCodeChange(context: {
  filesChanged: string[]
  description: string
  projectRoot: string
}) {
  // User can disable with "skip verification"
  if (context.skipVerification) return

  say('Let me verify these changes work...')

  const result = await runVerificationWorkflow({
    projectRoot: context.projectRoot,
    devCommand: detectDevCommand(context.projectRoot), // npm/pnpm/yarn run dev
    port: detectPort(context.projectRoot), // from package.json or env
  }, context.description)

  if (!result.success) {
    say(`Found issues: ${result.errors.join(', ')}. Let me fix them.`)
    // Hermione fixes the issues based on result.visual.fixes
    await fixIssues(result)
  } else {
    say('Verification passed! Changes are working correctly.')
  }
}
```

#### **B. On User Request**

User says: "verify this", "test it", "does it work?"

```typescript
// In agent loop message handling

if (userAsksToVerify(message)) {
  const result = await runVerificationWorkflow(config, currentContext)
  reply(formatVerificationReport(result))
}
```

#### **C. Before Marking Tasks Complete**

```typescript
// In task completion workflow

async function completeTask(task: Task) {
  // Run verification
  const result = await quickVerify(config)
  
  if (!result.success) {
    return {
      status: 'needs_fix',
      issues: result.errors,
    }
  }

  // Mark as done
  task.status = 'completed'
  say(`Task complete and verified!`)
}
```

---

## Configuration

### Project Detection

Auto-detect dev server settings from project:

```typescript
function detectDevCommand(projectRoot: string): string {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')
  )
  
  if (packageJson.scripts?.dev) return 'npm run dev'
  if (packageJson.scripts?.start) return 'npm start'
  
  return 'npm run dev' // default
}

function detectPort(projectRoot: string): number {
  // Check .env, next.config.js, vite.config.ts, etc.
  // Default: 3000
}
```

### User Preferences

Add to Hermione's settings:

```typescript
interface VerificationSettings {
  enabled: boolean // default: true
  mode: 'full' | 'quick' // full includes visual, quick is logs only
  autoRunAfterChanges: boolean // default: true
  askBeforeRunning: boolean // default: false
}
```

---

## Workflow Example

**Scenario:** User asks Hermione to add a button

1. Hermione edits the code
2. Auto-verification triggers:
   ```
   Hermione: "Let me verify the button works..."
   
   [starts dev server if not running]
   [waits for "ready"]
   [checks logs — no errors ✓]
   [captures screenshot]
   [analyzes with vision]
   
   Vision AI sees: "Button is visible, properly styled, 
                   correct position, no layout issues"
   
   Hermione: "Verification passed! The button is working correctly."
   ```

3. If issues found:
   ```
   Vision AI sees: "Button text is cut off, overlaps with header"
   
   Hermione: "Found an issue: button text is cut off. 
             Let me adjust the styles."
   
   [fixes the CSS]
   [re-verifies]
   
   Hermione: "Fixed! Button now displays correctly."
   ```

---

## TODO: Full Implementation

### Current Status
- ✅ Architecture designed
- ✅ Core components created
- ✅ API endpoints ready
- ⚠️ Screenshot capture (placeholder - needs Playwright MCP integration)
- ⚠️ Vision analysis (ready, but needs vision-capable model)
- ❌ Integration into agent loop (needs wiring)

### Next Steps

1. **Integrate Playwright MCP for screenshots**
   - Replace placeholder in `lib/browser/screenshot.ts`
   - Call `mcp__playwright__browser_take_screenshot`

2. **Wire into agent loop**
   - Add verification step after file edits
   - Add "verify" command handler
   - Add auto-verify config to settings

3. **Enhance vision analysis**
   - Ensure main model supports vision (GPT-4V, Claude 3+, Gemini Pro Vision)
   - Fine-tune verification prompts
   - Add screenshot comparison (before/after)

4. **Polish**
   - Better error recovery
   - Retry logic for transient failures
   - Progress indicators in UI
   - Screenshot gallery in session

---

## Usage in Agent Loop

### Pseudo-code Integration

```typescript
// In lib/agent/loop.ts or similar

export async function afterToolExecution(context: AgentContext) {
  // Check if file changes were made
  const fileChanges = context.toolResults.filter(r => 
    r.tool === 'fs_edit' || r.tool === 'fs_write'
  )

  if (fileChanges.length === 0) return

  // Check if user disabled verification
  if (context.session.settings?.skipVerification) return

  // Run verification
  try {
    const result = await runVerificationWorkflow({
      projectRoot: context.session.workspace,
      devCommand: 'npm run dev',
      port: 3000,
    }, summarizeChanges(fileChanges))

    // Add result to context so Hermione can speak about it
    context.verificationResult = result

    if (!result.success) {
      // Hermione will address issues in next turn
      context.needsFix = true
    }
  } catch (err) {
    console.error('Verification failed:', err)
    // Don't block the workflow, just log
  }
}
```

---

## Benefits

✅ **Catches errors immediately** (before user sees them)
✅ **Prevents blind coding** (Hermione sees what she built)
✅ **Faster iteration** (auto-fix without user intervention)
✅ **Higher quality** (UI is actually tested)
✅ **User confidence** (Hermione confirms it works)

---

## User Control

Users can:
- Disable verification: "skip verification"
- Run manually: "verify this", "does it work?"
- Choose mode: "quick check" (logs only) vs full visual
- See screenshot: "show me what it looks like"
