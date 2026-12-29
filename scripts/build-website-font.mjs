// Cuts the website's heading font down to the characters its pages use.
//   node scripts/build-website-font.mjs <ZhuqueFangsong-Regular.ttf>
// Needs pyftsubset (pip install fonttools brotli). The font is Zhuque Fangsong v0.212 by TrionesType, under the
// SIL Open Font License 1.1 (src/site/zhuque-fangsong-LICENSE.txt): https://github.com/TrionesType/zhuque/releases. Run this again after changing a heading;
// tests/websiteFont.test.mts fails when a character is missing.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const site = new URL('../website/', import.meta.url)
export const SOURCES = [
  'src/site/film.ts', 'src/site/Reel.tsx', 'src/site/Abilities.tsx', 'src/site/Chrome.tsx', 'src/Gallery.tsx', 'src/Cover.tsx',
  'src/cases.ts', 'src/download.tsx', 'src/account-page.tsx', 'live-cases.json',
]
export function characters() {
  const text = SOURCES.map(file => readFileSync(new URL(file, site), 'utf8')).join('')
  const latin = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))
  return [...new Set([...text.match(/[　-〿一-鿿＀-￯·…—“”‘’]/g), ...latin])].sort().join('')
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = characters()
  const out = fileURLToPath(new URL('src/site/zhuque-fangsong.woff2', site))
  execFileSync('pyftsubset', [process.argv[2], '--text=' + text, '--flavor=woff2', '--layout-features=*', '--name-IDs=*', '--output-file=' + out], { stdio: 'inherit' })
  writeFileSync(new URL('src/site/zhuque-fangsong.txt', site), text + '\n')
  console.log(text.length, 'characters,', readFileSync(out).length, 'bytes')
}
