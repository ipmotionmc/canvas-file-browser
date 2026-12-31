import { cpSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { copyPlugins } from './scripts/build-editor.mjs'
import { macLauncher } from './scripts/macLauncher'

/**
 * Skills that can be installed stay ordinary files next to the main process. Our plugins are not part of the application:
 * BOHU_LOCAL_PLUGINS=1 puts the ones from here beside it, to work on them.
 */
const beside = () => {
  let out = '', building = true
  return {
    name: 'skills-and-local-plugins',
    configResolved(config: { root: string; build: { outDir: string; watch: unknown } }) { building = !config.build.watch; out = resolve(config.root, config.build.outDir, '..') },
    closeBundle() {
      if (process.env.BOHU_LOCAL_PLUGINS) return copyPlugins(resolve(out, 'plugins'), building && process.env.NODE_ENV_ELECTRON_VITE !== 'development')
      for (const name of ['plugins', 'skills']) rmSync(resolve(out, name), { recursive: true, force: true })
      cpSync(resolve(__dirname, 'skills'), resolve(out, 'skills'), { recursive: true })
    },
  }
}

/** The pictures and clips of the sample project, which are copied into the user's folder as they are. */
const sampleMedia = () => {
  let out = ''
  return {
    name: 'sample-media',
    configResolved(config: { root: string; build: { outDir: string } }) { out = resolve(config.root, config.build.outDir, '../sample') },
    closeBundle() { cpSync(resolve(__dirname, 'src/sample'), out, { recursive: true }) },
  }
}

const alias = { '@core': resolve(__dirname, 'src/core') }

if (process.platform === 'darwin') process.env.ELECTRON_EXEC_PATH ??= macLauncher(__dirname)

// Names the generation service in a release build. A token in an installer can be extracted, so give it daily limits.
const { BOHU_MEDIA_SERVICE_URL: url, BOHU_MEDIA_SERVICE_TOKEN: token } = process.env
const mediaService = url && token ? { url, token } : null

export default defineConfig({
  main: { plugins: [beside(), sampleMedia()], resolve: { alias }, define: { __MEDIA_SERVICE__: JSON.stringify(mediaService) } },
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
      history:resolve(__dirname,'src/renderer/history.html'),
      // What phones on the same network get. See src/main/phone.
      web:resolve(__dirname,'src/renderer/web.html'),
      // And a colleague a plugin was shared with: that plugin and nothing else.
      guest:resolve(__dirname,'src/renderer/guest.html')
    } } },
  },
})
