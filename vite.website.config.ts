import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  resolve: { alias: { '@core': resolve(__dirname, 'src/core') } },
  root: resolve(__dirname, 'website'), base: './', plugins: [react()],
  server: { host: '127.0.0.1', port: 8775, strictPort: true, fs: { allow: [__dirname] },
    // The site backend (services/site) in development.
    proxy: { '/canvas/api': 'http://127.0.0.1:8781' } },
  preview: { host: '127.0.0.1', port: 8775, strictPort: true },
  build: {
    outDir: resolve(__dirname, 'dist/website'), emptyOutDir: true,
    rollupOptions: { input: {
      gallery: resolve(__dirname, 'website/index.html'),
      download: resolve(__dirname, 'website/download/index.html'),
      account: resolve(__dirname, 'website/account/index.html'),
    } },
  },
})
