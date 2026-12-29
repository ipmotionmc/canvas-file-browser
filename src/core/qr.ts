// A QR code for a short address: byte mode, error correction M, versions 1 to 10 (up to 213 bytes).
// ISO/IEC 18004. Only what is needed to show one link, so nothing has to be installed for it.
const ECC = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLOCKS: [count: number, data: number][][] = [
  [[1, 16]], [[1, 28]], [[1, 44]], [[2, 32]], [[2, 43]], [[4, 27]], [[4, 31]], [[2, 38], [2, 39]], [[3, 36], [2, 37]], [[4, 43], [1, 44]],
]
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]]

const exp = new Uint8Array(512), log = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) { exp[i] = exp[i + 255] = x; log[x] = i; x <<= 1; if (x & 256) x ^= 0x11d }
const times = (a: number, b: number) => a && b ? exp[log[a] + log[b]] : 0

function correction(data: number[], length: number) {
  let generator = [1]
  for (let i = 0; i < length; i++) {
    const next = Array<number>(generator.length + 1).fill(0)
    generator.forEach((value, at) => { next[at] ^= value; next[at + 1] ^= times(value, exp[i]) })
    generator = next
  }
  const rest = [...data, ...Array<number>(length).fill(0)]
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i]
    if (factor) generator.forEach((value, at) => { rest[i + at] ^= times(value, factor) })
  }
  return rest.slice(data.length)
}

const masks: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0,
]

function penalty(grid: boolean[][]) {
  const n = grid.length, lines = [...grid, ...grid.map((_, c) => grid.map(row => row[c]))]
  let score = 0, dark = 0
  for (const line of lines) {
    let run = 1
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) { run++; continue }
      if (run >= 5) score += run - 2
      run = 1
    }
    const text = line.map(Number).join('')
    for (const pattern of ['10111010000', '00001011101']) for (let at = text.indexOf(pattern); at >= 0; at = text.indexOf(pattern, at + 1)) score += 40
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (grid[r][c]) dark++
    if (r && c && grid[r][c] === grid[r - 1][c] && grid[r][c] === grid[r][c - 1] && grid[r][c] === grid[r - 1][c - 1]) score += 3
  }
  return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10
}

/** Rows of modules, true for dark. The quiet zone around it is up to whoever draws it. */
export function qrCode(text: string): boolean[][] {
  const input = [...new TextEncoder().encode(text)]
  const version = BLOCKS.findIndex((blocks, i) => input.length + (i < 9 ? 2 : 3) <= blocks.reduce((sum, [count, data]) => sum + count * data, 0)) + 1
  if (!version) throw Error('Too long for a QR code')
  const blocks = BLOCKS[version - 1], capacity = blocks.reduce((sum, [count, data]) => sum + count * data, 0)

  let bits = '0100' + input.length.toString(2).padStart(version < 10 ? 8 : 16, '0') + input.map(b => b.toString(2).padStart(8, '0')).join('')
  bits += '0'.repeat(Math.min(4, capacity * 8 - bits.length))
  bits += '0'.repeat((8 - bits.length % 8) % 8)
  const data = bits.match(/.{8}/g)!.map(b => parseInt(b, 2))
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad)

  const parts: { data: number[]; ecc: number[] }[] = []
  let from = 0
  for (const [count, length] of blocks) for (let i = 0; i < count; i++) {
    const part = data.slice(from, from += length)
    parts.push({ data: part, ecc: correction(part, ECC[version - 1]) })
  }
  const stream: number[] = []
  for (const key of ['data', 'ecc'] as const) for (let i = 0; i < Math.max(...parts.map(p => p[key].length)); i++)
    for (const part of parts) if (i < part[key].length) stream.push(part[key][i])

  const n = version * 4 + 17
  const grid = Array.from({ length: n }, () => Array<boolean>(n).fill(false)), fixed = grid.map(row => row.map(() => false))
  const set = (r: number, c: number, dark: boolean) => { if (r >= 0 && c >= 0 && r < n && c < n) { grid[r][c] = dark; fixed[r][c] = true } }
  for (const [r, c] of [[3, 3], [3, n - 4], [n - 4, 3]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
    const ring = Math.max(Math.abs(y), Math.abs(x))
    set(r + y, c + x, ring !== 2 && ring !== 4)
  }
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  const centers = ALIGN[version - 1], last = centers.length - 1
  centers.forEach((r, i) => centers.forEach((c, j) => {
    if ((!i && !j) || (!i && j === last) || (i === last && !j)) return
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(r + y, c + x, Math.max(Math.abs(y), Math.abs(x)) !== 1)
  }))
  const format = (mask: number) => {
    // Level M is 00, so the data is only the mask.
    let rest = mask << 10
    for (let i = 14; i >= 10; i--) if (rest >> i & 1) rest ^= 0x537 << i - 10
    const value = (mask << 10 | rest) ^ 0x5412, bit = (i: number) => !!(value >> i & 1)
    for (let i = 0; i < 6; i++) set(i, 8, bit(i))
    set(7, 8, bit(6)); set(8, 8, bit(7)); set(8, 7, bit(8))
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i))
    for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(i))
    for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(i))
    set(n - 8, 8, true)
  }
  format(0)
  if (version >= 7) {
    let rest = version << 12
    for (let i = 17; i >= 12; i--) if (rest >> i & 1) rest ^= 0x1f25 << i - 12
    const value = version << 12 | rest
    for (let i = 0; i < 18; i++) { const dark = !!(value >> i & 1), a = n - 11 + i % 3, b = Math.floor(i / 3); set(a, b, dark); set(b, a, dark) }
  }
  const all = stream.map(b => b.toString(2).padStart(8, '0')).join('')
  let at = 0
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5
    for (let step = 0; step < n; step++) for (const c of [right, right - 1]) {
      const r = up ? n - 1 - step : step
      if (!fixed[r][c]) grid[r][c] = all[at++] === '1'
    }
  }
  const base = grid.map(row => [...row])
  let best: boolean[][] | undefined, least = Infinity
  masks.forEach((mask, i) => {
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) grid[r][c] = fixed[r][c] ? grid[r][c] : base[r][c] !== mask(r, c)
    format(i)
    const score = penalty(grid)
    if (score < least) { least = score; best = grid.map(row => [...row]) }
  })
  return best!
}
