import { promises as fs } from 'node:fs'
import { nativeImage } from 'electron'
import { imageType } from './pastedImages'
import { turned } from './pictureBytes'
import type { Shrink } from './imageInput'

/** Neither CLI shows the model more than this. */
const EDGE = 2048
const SMALL = 400 * 1024

export const shrinkPicture: Shrink = async path => {
  if ((await fs.stat(path)).size <= SMALL) return
  const bytes = await fs.readFile(path), type = imageType(bytes)
  // Electron decodes only these two, and drops the note that says a photo is to be turned.
  if (type !== '.png' && type !== '.jpg' || turned(bytes)) return
  let image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) return
  const { width, height } = image.getSize()
  const large = Math.max(width, height) > EDGE
  if (large) image = image.resize({ ...(width >= height ? { width: EDGE } : { height: EDGE }), quality: 'best' })
  const clear = type === '.png' && seeThrough(image.toBitmap())
  const data = clear ? large ? image.toPNG() : undefined : image.toJPEG(88)
  return data && data.length < bytes.length * .8 ? { data, mime: clear ? 'image/png' : 'image/jpeg' } : undefined
}

function seeThrough(pixels: Buffer) {
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 250) return true
  return false
}
