/**
 * Hermione's icon from electron/icon-art.svg:
 *   electron/icon.png     512 px — the exe, window and tray (electron-builder makes the .ico)
 *   public/hermione.ico   16/32/48/256 px — browser tab and Windows shortcuts
 *   public/apple-icon.png 180 px
 *
 *   node scripts/make-icon.mjs
 */
import { readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const svg = readFileSync(path.join(root, 'electron', 'icon-art.svg'))
const render = (size) => sharp(svg, { density: Math.max(72, (size / 512) * 144) }).resize(size, size).png().toBuffer()

/** An .ico holding PNG images (supported since Windows Vista). */
function ico(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // icon
  header.writeUInt16LE(images.length, 4)
  const dir = Buffer.alloc(16 * images.length)
  let offset = 6 + dir.length
  images.forEach(({ size, png }, i) => {
    const o = i * 16
    dir.writeUInt8(size >= 256 ? 0 : size, o)
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1)
    dir.writeUInt16LE(1, o + 4) // planes
    dir.writeUInt16LE(32, o + 6) // bits per pixel
    dir.writeUInt32LE(png.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += png.length
  })
  return Buffer.concat([header, dir, ...images.map((x) => x.png)])
}

writeFileSync(path.join(root, 'electron', 'icon.png'), await render(512))
const sizes = [16, 32, 48, 256]
writeFileSync(path.join(root, 'public', 'hermione.ico'), ico(await Promise.all(sizes.map(async (size) => ({ size, png: await render(size) })))))
writeFileSync(path.join(root, 'public', 'apple-icon.png'), await render(180))
console.log('icon: electron/icon.png, public/hermione.ico, public/apple-icon.png')
