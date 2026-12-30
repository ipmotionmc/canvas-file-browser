import { cpSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { copyPlugins } from './scripts/build-editor.mjs'
import { copyServerPlugins } from './scripts/server-plugins.mjs'
import { macLauncher } from './scripts/macLauncher'

/** Plugins that come with the application stay ordinary files next to the main process. */
const builtinPlugins = () => {
  let out = '', building = true
  return {
    name: 'builtin-plugins',
    configResolved(config: { root: string; build: { outDir: string; watch: unknown } }) { building = !config.build.watch; out = resolve(config.root, config.build.outDir, '../plugins') },
    closeBundle() {
      copyPlugins(out, building && process.env.NODE_ENV_ELECTRON_VITE !== 'development')
      // Ones with a native program, when there are any. An installer can be built for another system than this one.
      copyServerPlugins(resolve(out, '../server-plugins'), process.env.BOHU_TARGET)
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
  main: { plugins: [builtinPlugins(), sampleMedia()], resolve: { alias }, define: { __MEDIA_SERVICE__: JSON.stringify(mediaService) } },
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
      web:resolve(__dirname,'src/renderer/web.html')
    } } },
  },
})
