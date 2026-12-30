// Deploys one page of the website build (such as the download page) without touching the rest of the live site.
//   npx vite build --config vite.website.config.ts && npm run site:page -- download [--dry-run]
//   npx vite build --config vite.website.config.ts && npm run site:page -- docs [--dry-run]
//   npx vite build --config vite.website.config.ts --mode live && npm run site:page -- home [--dry-run]
// The live site is built differently (its showcase replays are not in this build), so a whole-site upload
// would replace them. Instead the current release is copied with hard links into releases/<time>/, only the
// page's index.html is replaced (for `home`, the one at the root; for `docs`, all of docs/ and llms*.txt), the assets it needs are added (their names
// carry content hashes), and `current` is switched; `.previous-release` keeps the release to go back to.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const page = process.argv[2]
if (!page || !/^[a-z-]+$/.test(page)) throw Error('Usage: deploy-page.mjs <page folder, such as download>')
// The home page has its own build: it names the replays that are only on the live site.
const home = page === 'home'
const site = fileURLToPath(new URL(home ? '../../dist/website-live/' : '../../dist/website/', import.meta.url))
const index = home ? 'index.html' : page + '/index.html'
const address = 'https://www.shinghan.com/canvas/' + (home ? '' : page + '/')
const html = join(site, index)
if (!existsSync(html)) throw Error('Build the website first: ' + html + ' is missing')

// Every asset the page loads, followed through imports, stylesheets and images.
const pages = page === 'docs'
  ? [...readdirSync(join(site, 'docs'), { recursive: true }).filter(name => /\.(html|md)$/.test(name)).map(name => posix.join('docs', name.replaceAll('\\', '/'))), 'llms.txt', 'llms-full.txt']
  : [index]
const files = new Set(pages)
const pending = pages.filter(name => name.endsWith('.html')).flatMap(name =>
  [...readFileSync(join(site, name), 'utf8').matchAll(/(?:src|href)="(?:\.\.?\/)+(assets\/[^"]+)"/g)].map(m => m[1]))
while (pending.length) {
  const file = pending.pop()
  if (files.has(file)) continue
  if (!existsSync(join(site, file))) throw Error('Missing ' + file)
  files.add(file)
  if (!/\.(js|css)$/.test(file)) continue
  const text = readFileSync(join(site, file), 'utf8')
  for (const [, ref] of text.matchAll(/["'(`]\.?\.?\/?((?:assets\/)?[\w.-]+\.(?:js|css|svg|png|jpe?g|webp|woff2?|mp4))["'`)]/g)) {
    const resolved = ref.startsWith('assets/') ? ref : posix.join('assets', ref)
    if (existsSync(join(site, resolved))) pending.push(resolved)
  }
}
console.log('Deploying', page, 'with', pages.length, 'pages and', files.size - pages.length, 'assets')
if (process.argv.includes('--dry-run')) { for (const file of files) console.log(' ', file); process.exit(0) }

const work = mkdtempSync(join(tmpdir(), 'bohu-site-'))
try {
  const archive = join(work, 'page.tgz')
  execFileSync('tar', ['--no-xattrs', '--no-mac-metadata', '-czf', archive, '-C', site, ...files], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  const remote = `set -eo pipefail
root=/srv/canvas-replay; cd $root
exec 9>>.publish.lock; flock 9
old=$(readlink current); test -d "$old"
new=releases/$(date -u +%Y%m%dT%H%M%SZ); test ! -e "$new"
incoming=$(mktemp -d $root/.incoming.XXXXXXXX); trap 'rm -rf "$incoming"' EXIT
tar -xzf - -C "$incoming"
cp -al "$old" "$new"
${page === 'docs' ? '# A page that was removed goes too. The release before keeps its own.\nrm -rf "$new/docs"' : ''}
cd "$incoming"
find . -type f | while read -r f; do
  target="$root/$new/\${f#./}"
  case "\${f#./}" in assets/*) asset=1;; *) asset=;; esac
  if [ -z "$asset" ]; then mkdir -p "$(dirname "$target")"; rm -f "$target"; cp "$f" "$target"; chmod 644 "$target"
  elif [ -e "$target" ]; then cmp -s "$f" "$target" || { echo "Different file with the same name: $f" >&2; exit 1; }
  else mkdir -p "$(dirname "$target")"; cp "$f" "$target"; chmod 644 "$target"; fi
done
cd $root
ln -sfn "$new" current.next && mv -T current.next current
echo "$old" > .previous-release
echo "current -> $new (previous $old)"`
  const deploy = fileURLToPath(new URL('./remote.sh', import.meta.url))
  execFileSync('/bin/bash', ['-c', 'source "$0"; SSH_OPTS+=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o LogLevel=ERROR); rssh "$1"', deploy, remote],
    { input: readFileSync(archive), stdio: ['pipe', 'inherit', 'inherit'] })
  // The public page now loads exactly these files.
  for (const file of pages) {
    const live = execFileSync('curl', ['-fsS', '--max-time', '30', 'https://www.shinghan.com/canvas/' + file.replace(/(^|\/)index\.html$/, '$1') + '?t=' + Date.now()]).toString()
    if (live !== readFileSync(join(site, file), 'utf8')) throw Error('The live copy of ' + file + ' is not the one just built')
  }
  for (const file of files) {
    if (pages.includes(file)) continue
    execFileSync('curl', ['-fsS', '-o', '/dev/null', '--max-time', '30', 'https://www.shinghan.com/canvas/' + file])
  }
  console.log('Live:', address)
} finally { rmSync(work, { recursive: true, force: true }) }
