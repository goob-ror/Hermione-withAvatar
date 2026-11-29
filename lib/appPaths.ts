import path from 'path'

/**
 * Where Hermione's files are. Both default to the project folder, so
 * `pnpm dev` and the project-folder desktop app behave as always; the
 * self-contained desktop app points them at its own folders.
 */

/** Files she ships with: built-in skills, the voice service script. */
export const appDir = () => path.resolve(/* turbopackIgnore: true */ process.env.HERMIONE_APP_DIR || process.cwd())

/** Her voice environment: the Python venv, the model cache (hf/) and her reference voice (voice/). */
export const voiceHome = () =>
  path.resolve(/* turbopackIgnore: true */ process.env.HERMIONE_VOICE_HOME || path.join(process.cwd(), 'tools', 'voxcpm'))
