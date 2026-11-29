#!/usr/bin/env node
/**
 * Hermione's offline sound-effects kit, synthesized here (no internet, no
 * credits, no licences to worry about).
 *
 *   node sounds.mjs kit <folder>
 *       writes whoosh, swipe, riser, reverse, pop, click, tick, ding, chime,
 *       success, impact, boom, subdrop, crash, typing, notify and glitch .wav
 *
 * Music comes from score.mjs (composed) or a library track (sound_search).
 * Prints a JSON report with every file and its length.
 */
import { mkdirSync, writeFileSync } from 'fs'
import path from 'path'
import { finish, reseed, SFX, SR, wav } from './dsp.mjs'

const [cmd, target] = process.argv.slice(2)

if (cmd === 'kit' && target) {
  mkdirSync(target, { recursive: true })
  const files = []
  for (const [name, make] of Object.entries(SFX)) {
    reseed(7)
    const file = path.resolve(target, `${name}.wav`)
    const buf = finish(make())
    writeFileSync(file, wav(buf))
    files.push({ name, file, seconds: Math.round((buf[0].length / SR) * 100) / 100 })
  }
  console.log(JSON.stringify({ kit: path.resolve(target), files }, null, 2))
} else {
  console.error('usage: node sounds.mjs kit <folder>   (music: node score.mjs <score.json>)')
  process.exit(2)
}
