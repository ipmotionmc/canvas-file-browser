import { bundlePluginSdk } from './scripts/pluginSdk'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { macLauncher } from './scripts/macLauncher'

const alias = { '@core': resolve(__dirname, 'src/core') }

if (process.platform === 'darwin') process.env.ELECTRON_EXEC_PATH ??= macLauncher(__dirname)

export default defineConfig({
  main: {
    resolve: { alias },
    plugins: [{
      name: 'plugin-sdk', enforce: 'pre',
      load(id) {
        if (!id.endsWith('?guest')) return
        this.addWatchFile(resolve(__dirname, 'src/core/pluginWire.ts'))
        return 'export default ' + JSON.stringify(bundlePluginSdk(id.slice(0, -6)))
      },
    }],
  },
  preload: {
    resolve: { alias },
    build: {
      externalizeDeps: { exclude: ['zod'] },
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          history: resolve(__dirname, 'src/preload/history.ts'),
          plugin: resolve(__dirname, 'src/preload/plugin.ts'),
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
