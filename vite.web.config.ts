import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  root: resolve('src/renderer'),
  resolve: { alias: { '@core': resolve('src/core') } },
  plugins: [react()],
  build: { outDir: resolve('dist/web/public'), emptyOutDir: true, target: 'es2022', rollupOptions: { input: resolve('src/renderer/web.html') } },
})
