import { app } from 'electron'
import { join } from 'node:path'
import { PRODUCT_NAME } from '@core/brand'

export function configureProfile() {
  app.setName(PRODUCT_NAME)
  if (app.commandLine.hasSwitch('user-data-dir')) return
  const base = app.getPath('appData')
  for (const key of ['userData', 'sessionData'] as const) {
    if (app.getPath(key) === join(base, PRODUCT_NAME)) app.setPath(key, join(base, 'canvas-file-browser'))
  }
}
