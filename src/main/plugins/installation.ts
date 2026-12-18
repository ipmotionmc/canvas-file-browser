import { dialog, shell, type BrowserWindow } from 'electron'
import { basename, dirname, join } from 'node:path'
import { lstat, writeFile } from 'node:fs/promises'
import type { Management } from '@core/plugins'
import { approve, diskPackage, type Registry } from './catalog'
import { install, pack, readBundle, unpack } from './bundles'

type Change = Extract<Management, { action: 'install' | 'remove' | 'export' }>

export async function installation(win: BrowserWindow, data: string, registry: Registry,
  action: Change, current: () => boolean) {
  const { catalog, sources } = registry
  if (action.action === 'install') {
    const choice = await dialog.showOpenDialog(win, {
      title: 'Install a package or restore an archived plugin.json',
      properties: ['openFile'], filters: [{ name: 'Bohu plugin', extensions: ['bohu-plugin', 'json'] }],
    })
    if (choice.canceled || !current()) return
    const path = choice.filePaths[0]
    const files = basename(path) === 'plugin.json'
      ? await diskPackage(dirname(path)) : (await readBundle(path)).files
    const { manifest } = unpack(pack(files))
    const previous = catalog.items.find(item => item.scope === 'user' && item.id === manifest.id)
    const result = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Cancel', previous ? 'Replace' : 'Install'], cancelId: 0, defaultId: 0,
      message: manifest.name + ' · ' + manifest.id,
      detail: 'Install in ' + catalog.user + '. Review permissions separately before enabling.' +
        (previous ? '\nExisting files will be archived in ' + join(data, 'plugin-versions') : ''),
    })
    if (result.response !== 1 || !current()) return
    if (previous?.digest) await approve(data, previous.digest, false, previous.installation)
    if (!current()) return
    await install(data, files, previous?.digest ? sources.get(previous.digest) : undefined)
    return
  }
  const item = catalog.items.find(row => row.digest === action.digest)
  const files = sources.get(action.digest)
  if (!files || !item) throw Error('Package changed')
  if (action.action === 'export') {
    const result = await dialog.showSaveDialog(win, {
      defaultPath: item.id + '.bohu-plugin',
      filters: [{ name: 'Bohu plugin', extensions: ['bohu-plugin'] }],
    })
    if (!result.canceled && result.filePath && current())
      await writeFile(result.filePath, pack(files), { flag: 'wx', mode: 0o600 })
    return
  }
  if (item.scope !== 'user') throw Error('Only profile installations can be removed')
  const path = join(catalog.user, item.id)
  const result = await dialog.showMessageBox(win, {
    type: 'warning', message: 'Move this plugin directory to Trash?', detail: path,
    buttons: ['Cancel', 'Move to Trash'], cancelId: 0, defaultId: 0,
  })
  if (result.response !== 1 || !current()) return
  if (!(await lstat(path)).isDirectory() || pack(await diskPackage(path)) !== pack(files))
    throw Error('Installation changed')
  await approve(data, action.digest, false, item.installation)
  if (current()) await shell.trashItem(path)
}
