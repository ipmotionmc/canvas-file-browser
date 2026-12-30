import { crc32, deflateRawSync } from 'node:zlib'

/** A plain zip archive, which every system opens without help. */
export function zip(files: { name: string; data: Buffer }[], at = new Date()) {
  const time = at.getHours() << 11 | at.getMinutes() << 5 | at.getSeconds() >> 1
  const date = at.getFullYear() - 1980 << 9 | at.getMonth() + 1 << 5 | at.getDate()
  const parts: Buffer[] = [], index: Buffer[] = []
  let offset = 0
  for (const { name, data } of files) {
    const path = Buffer.from(name), packed = deflateRawSync(data)
    // Shared by both headers: version 2.0, names in UTF-8, deflate.
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x800, 2); common.writeUInt16LE(8, 4)
    common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8)
    common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(path.length, 22)
    parts.push(Buffer.from('PK\x03\x04'), common, path, packed)
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE(offset, 10)
    index.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), common, rest, path)
    offset += 4 + common.length + path.length + packed.length
  }
  const table = Buffer.concat(index), end = Buffer.alloc(18)
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6)
  end.writeUInt32LE(table.length, 8); end.writeUInt32LE(offset, 12)
  return Buffer.concat([...parts, table, Buffer.from('PK\x05\x06'), end])
}
