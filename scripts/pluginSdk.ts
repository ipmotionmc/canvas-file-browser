import { buildSync } from 'esbuild'

// The same browser-only SDK runs in packaged builds and the Electron test.
export function bundlePluginSdk(file: string) {
  return buildSync({
    entryPoints: [file], platform: 'browser', format: 'iife', bundle: true, minify: true,
    write: false, target: 'es2022', legalComments: 'none',
  }).outputFiles[0].text
}
