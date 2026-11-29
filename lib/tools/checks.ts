import { execFile } from 'child_process'
import fs from 'fs'
import { createRequire } from 'module'
import path from 'path'
import type * as TS from 'typescript'

/**
 * Checks after every edit, so Hermione sees what she broke right away instead
 * of finding out later (or never):
 *
 *   .ts .tsx .js .jsx …  TypeScript's own language service — the project's
 *                        TypeScript and tsconfig when it has them — errors in
 *                        the edited file only, kept warm between edits.
 *   .py                  python -m py_compile (syntax).
 *   .json                must parse (tsconfig-style files with comments are skipped).
 *
 * Best effort: anything that goes wrong here returns '' and never blocks an edit.
 */

const MAX_DIAGNOSTICS = 15
const TS_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i

/** The project's TypeScript if it has one, else Hermione's own. */
function loadTypeScript(projectDir: string): typeof TS | null {
  for (const from of [path.join(projectDir, 'package.json'), path.join(process.cwd(), 'package.json')]) {
    try {
      return createRequire(from)('typescript') as typeof TS
    } catch {
      /* try the next */
    }
  }
  return null
}

interface Service {
  ts: typeof TS
  service: TS.LanguageService
  files: Set<string>
}

const g = globalThis as unknown as { __hermioneTsServices?: Map<string, Service> }
const SERVICES = (g.__hermioneTsServices ??= new Map())

/** TypeScript wants forward slashes. */
const fwd = (p: string) => p.split(path.sep).join('/')

function serviceFor(file: string): Service | null {
  const ts0 = loadTypeScript(path.dirname(file))
  if (!ts0) return null
  const config = ts0.findConfigFile(path.dirname(file), ts0.sys.fileExists, 'tsconfig.json') ?? ts0.findConfigFile(path.dirname(file), ts0.sys.fileExists, 'jsconfig.json')
  const key = config ?? `single:${file}`
  const cached = SERVICES.get(key)
  if (cached) {
    cached.files.add(file)
    return cached
  }
  const ts = config ? (loadTypeScript(path.dirname(config)) ?? ts0) : ts0
  let options: TS.CompilerOptions = { allowJs: true, checkJs: false, noEmit: true, skipLibCheck: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler }
  let names: string[] = [file]
  if (config) {
    const read = ts.readConfigFile(config, ts.sys.readFile)
    const parsed = ts.parseJsonConfigFileContent(read.config ?? {}, ts.sys, path.dirname(config))
    options = { ...parsed.options, noEmit: true }
    names = parsed.fileNames
  }
  const files = new Set(names.map(fwd))
  files.add(file)
  const host: TS.LanguageServiceHost = {
    getScriptFileNames: () => [...files],
    getScriptVersion: (f) => {
      try {
        return String(fs.statSync(f).mtimeMs)
      } catch {
        return '0'
      }
    },
    getScriptSnapshot: (f) => {
      try {
        return ts.ScriptSnapshot.fromString(fs.readFileSync(f, 'utf-8'))
      } catch {
        return undefined
      }
    },
    getCurrentDirectory: () => (config ? path.dirname(config) : path.dirname(file)),
    getCompilationSettings: () => options,
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  }
  const svc = { ts, service: ts.createLanguageService(host, ts.createDocumentRegistry()), files }
  SERVICES.set(key, svc)
  return svc
}

function tsCheck(file: string): string {
  file = fwd(path.resolve(file))
  const svc = serviceFor(file)
  if (!svc) return ''
  const { ts, service } = svc
  const isJs = /\.(js|jsx|mjs|cjs)$/i.test(file)
  const diags = [...service.getSyntacticDiagnostics(file), ...(isJs && !service.getProgram()?.getCompilerOptions().checkJs ? [] : service.getSemanticDiagnostics(file))].filter(
    (d) => d.category === ts.DiagnosticCategory.Error,
  )
  if (!diags.length) return `TypeScript: no errors in ${path.basename(file)}.`
  const lines = diags.slice(0, MAX_DIAGNOSTICS).map((d) => {
    const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null
    return `  ${pos ? `${pos.line + 1}:${pos.character + 1}` : '?'}  ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`
  })
  return [
    `TypeScript found ${diags.length} error${diags.length === 1 ? '' : 's'} in ${path.basename(file)} — fix them${diags.length > MAX_DIAGNOSTICS ? ` (first ${MAX_DIAGNOSTICS} shown)` : ''}:`,
    ...lines,
  ].join('\n')
}

function pyCheck(file: string): Promise<string> {
  return new Promise((resolve) => {
    execFile('python', ['-m', 'py_compile', file], { timeout: 15_000, windowsHide: true }, (err, _out, stderr) => {
      if (err && (err as any).code === 'ENOENT') return resolve('')
      if (!err) return resolve(`Python: ${path.basename(file)} compiles.`)
      resolve(`Python found a problem in ${path.basename(file)} — fix it:\n${String(stderr || err.message).trim().split('\n').slice(-6).join('\n')}`)
    })
  })
}

function jsonCheck(file: string): string {
  const base = path.basename(file).toLowerCase()
  if (/^(tsconfig|jsconfig).*\.json$/.test(base) || base.startsWith('.') || base.endsWith('.jsonc')) return ''
  try {
    JSON.parse(fs.readFileSync(file, 'utf-8'))
    return ''
  } catch (err: any) {
    return `JSON: ${base} does not parse — ${err?.message ?? err}`
  }
}

/** Diagnostics for a file Hermione just changed, or '' (nothing to say / can't check). */
export async function checkAfterEdit(file: string): Promise<string> {
  try {
    if (!fs.existsSync(file)) return ''
    if (TS_EXT.test(file)) return tsCheck(file)
    if (/\.py$/i.test(file)) return await pyCheck(file)
    if (/\.json$/i.test(file)) return jsonCheck(file)
  } catch {
    /* checks are best-effort */
  }
  return ''
}

/** For tests. */
export function _resetChecks() {
  SERVICES.clear()
}
