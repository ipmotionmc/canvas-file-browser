/** Whether a JPEG carries a note that it is to be shown turned or mirrored, as photos from phones do. */
export function turned(bytes: Buffer) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1], length = bytes.readUInt16BE(at + 2)
    // The picture itself begins: no notes come after it.
    if (marker === 0xda || length < 2) return false
    if (marker === 0xe1 && bytes.toString('latin1', at + 4, at + 10) === 'Exif\0\0') return orientation(bytes.subarray(at + 10, at + 2 + length)) > 1
    at += 2 + length
  }
  return false
}

function orientation(tiff: Buffer) {
  try {
    const little = tiff.toString('latin1', 0, 2) === 'II'
    const u16 = (at: number) => little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at)
    const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)
    for (let i = 0, n = u16(start); i < n; i++) if (u16(start + 2 + i * 12) === 0x0112) return u16(start + 10 + i * 12)
  } catch { /* A damaged note says nothing. */ }
  return 1
}
