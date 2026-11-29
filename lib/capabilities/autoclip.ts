import fs from 'fs'
import os from 'os'
import path from 'path'

/**
 * AutoClip (the operator's local video clipper) as Hermione's clip maker.
 *
 * AutoClip ships an MCP server (`autoclip mcp`); Hermione runs it as a stdio
 * connector, so its tools appear as mcp__autoclip__*. Finished clips are MP4s
 * under AutoClip's exports folder, which the chat player and clip_upload read.
 *
 * Where it lives: AUTOCLIP_DIR, else ~/Documents/Projects/Tools/AutoClip.
 * Its data: AUTOCLIP_HOME, else ~/.autoclip (the same rule AutoClip uses).
 */

export function autoclipDir(): string {
  return process.env.AUTOCLIP_DIR || path.join(os.homedir(), 'Documents', 'Projects', 'Tools', 'AutoClip')
}

/** The `autoclip` program in AutoClip's virtualenv, or null when not installed. */
export function autoclipCommand(dir = autoclipDir()): string | null {
  const exe = process.platform === 'win32' ? path.join(dir, '.venv', 'Scripts', 'autoclip.exe') : path.join(dir, '.venv', 'bin', 'autoclip')
  return fs.existsSync(exe) ? exe : null
}

export function autoclipExportsDir(): string {
  const home = process.env.AUTOCLIP_HOME ? path.resolve(process.env.AUTOCLIP_HOME) : path.join(os.homedir(), '.autoclip')
  return path.join(home, 'exports')
}

/**
 * The real path of an AutoClip export, or null unless `file` is an existing
 * .mp4 inside the exports folder (symlinks and ../ resolved first).
 */
export function autoclipFile(file: string, root = autoclipExportsDir()): string | null {
  if (!file || !/\.mp4$/i.test(file)) return null
  try {
    const real = fs.realpathSync(path.resolve(file))
    const base = fs.realpathSync(root)
    const rel = path.relative(base, real)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
    return fs.statSync(real).isFile() ? real : null
  } catch {
    return null
  }
}

/** The connector config for AutoClip, or null when it isn't installed here. */
export function autoclipConnector(): { command: string; args: string[] } | null {
  const command = autoclipCommand()
  return command ? { command, args: ['mcp'] } : null
}
