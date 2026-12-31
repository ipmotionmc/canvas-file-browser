import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import { siteDocs } from './scripts/siteDocs'

// `--mode live` builds the home page for www.shinghan.com/canvas/. The replays shown there were built and uploaded
// on their own and are not in this repository, so that build only names them (website/live-cases.json) and leaves
// their files where they are. See website/README.md.
const liveSite = 'https://www.shinghan.com'
const liveMedia = 'https://oss.zqyd.setbug.com/canvas/'
const liveFiles: Record<string, ProxyOptions> = {
  '^/(covers|replay-media)/|^/film-[a-z0-9-]+\\.canvas-replay\\.json$': {
    target: liveSite, changeOrigin: true, rewrite: path => '/canvas' + path,
  },
}
/** The live home page asks search engines to stay away, as it has since it was published. */
const unlisted: Plugin = {
  name: 'unlisted-home',
  transformIndexHtml: (_html, { path }) => path === '/index.html'
    ? [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' }, injectTo: 'head' }] : [],
}

export default defineConfig(({ mode }) => {
  const live = mode === 'live'
  // The site backend (services/site), and for a live build, which has no replays of its own, the public ones.
  const proxy = { '/canvas/api': 'http://127.0.0.1:8781', ...(live && liveFiles) }
  return {
    resolve: { alias: { '@core': resolve(__dirname, 'src/core') } },
    root: resolve(__dirname, 'website'), base: './', plugins: [react(), siteDocs(), live && unlisted],
    ...(live && {
      publicDir: false as const,
      define: {
        __SHOWCASE_CASES__: readFileSync(resolve(__dirname, 'website/live-cases.json'), 'utf8'),
        __SHARE_ONLY__: 'true',
        __SHOWCASE_MEDIA_BASE__: JSON.stringify(liveMedia),
      },
    }),
    server: { host: '127.0.0.1', port: 8775, strictPort: true, fs: { allow: [__dirname] }, proxy },
    preview: { host: '127.0.0.1', port: 8775, strictPort: true, proxy },
    build: {
      outDir: resolve(__dirname, live ? 'dist/website-live' : 'dist/website'), emptyOutDir: true,
      rollupOptions: { input: {
        gallery: resolve(__dirname, 'website/index.html'),
        download: resolve(__dirname, 'website/download/index.html'),
        account: resolve(__dirname, 'website/account/index.html'),
        admin: resolve(__dirname, 'website/admin/index.html'),
        docs: resolve(__dirname, 'website/docs/index.html'),
      } },
    },
  }
})
