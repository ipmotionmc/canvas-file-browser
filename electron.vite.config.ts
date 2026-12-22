import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { macLauncher } from './scripts/macLauncher'

const alias = { '@core': resolve(__dirname, 'src/core') }

if (process.platform === 'darwin') process.env.ELECTRON_EXEC_PATH ??= macLauncher(__dirname)

// Names the generation service in a release build. A token in an installer can be extracted, so give it daily limits.
const { BOHU_MEDIA_SERVICE_URL: url, BOHU_MEDIA_SERVICE_TOKEN: token } = process.env
const mediaService = url && token ? { url, token } : null

export default defineConfig({
  main: { resolve: { alias }, define: { __MEDIA_SERVICE__: JSON.stringify(mediaService) } },
  preload: {
    resolve: { alias },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          history: resolve(__dirname, 'src/preload/history.ts'),
          browser: resolve(__dirname, 'src/preload/browser.ts'),
        },
        output: { format: 'cjs' },
      },
    },
  },
  renderer: {
    resolve: { alias },
    plugins: [react()],
    build: { rollupOptions: { input: {
      index:resolve(__dirname,'src/renderer/index.html'),
      history:resolve(__dirname,'src/renderer/history.html')
    } } },
  },
})
