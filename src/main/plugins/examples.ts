/// <reference types="vite/client" />
import cutPreview from '../../../demo/plugins/cut-editor/thumbnail.js?raw'
import tablePreview from '../../../demo/plugins/csv-reader/thumbnail.js?raw'
import tableManifest from '../../../demo/plugins/csv-reader/plugin.json?raw'
import tableView from '../../../demo/plugins/csv-reader/view.html?raw'
import cutManifest from '../../../demo/plugins/cut-editor/plugin.json?raw'
import cutView from '../../../demo/plugins/cut-editor/view.html?raw'
import cutLogic from '../../../demo/plugins/cut-editor/logic.js?raw'
import type { PackageFiles } from './catalog'

export const examples: PackageFiles[] = [
  { manifest: tableManifest, view: tableView, preview: tablePreview },
  { manifest: cutManifest, view: cutView, logic: cutLogic, preview: cutPreview },
]
