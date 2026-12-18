import type { AgentSkill } from './agent'
import type { Manifest } from './plugins'

export const exampleManifest: Manifest = {
  apiVersion: 1, id: 'note-reader', name: 'Note reader', match: { extensions: ['.note'] },
  thumbnail: { label: 'NOTE', color: '#186854', layout: 'document' }, logic: false, writeMarker: false,
}

// This is an ordinary user-selected skill. It never alters CLI permissions.
export const buildPlugin: AgentSkill = {
  title: 'Build a plugin',
  instructions: [
    'Build a working Bohu desktop plugin in the current workspace. Write the files directly. The user selected plugin build mode to work specifically in .canvas/plugins. Leave all other private .canvas records alone.',
    'Work in .canvas/plugins/<id>/ under the workspace root. Use a new lowercase kebab-case id (1–48 characters, starts with a letter) unless asked to update an existing plugin. Never overwrite unrelated files.',
    'Write plugin.json (8 KiB max), view.html (512 KiB max) and only when logic is true, logic.js (512 KiB max). The directory name must equal id. No other package files are served.',
    'Use this exact API v1 JSON shape with no unknown fields: ' + JSON.stringify(exampleManifest),
    'Match up to 16 lowercase dot extensions or replace match with {"marker":"edit.json","suffix":".cut"} for a folder. The optional suffix narrows the required direct regular JSON marker. Avoid generic names. Use thumbnail layout document, table or timeline, label 1–18 characters and a six-digit hex color. For a marker under 64 KiB, optional thumbnail.titleField names a top-level string to display.',
    'view.html is a self-contained HTML fragment with inline CSS and scripts in an isolated browser. No Node, shell, network, external libraries, eval, frames or external scripts. Treat all content as untrusted. Use textContent, never insert file text as markup.',
    'window.bohu.info() resolves to {name, marker}. await bohu.text() reads the file or folder marker as UTF-8 up to 2 MiB. bohu.asset() returns a streamable URL for the selected file. Folder plugins may use await bohu.list(relativeDir = "") for up to 4096 visible {name,kind:"file"|"dir"} entries, await bohu.text(relativePath), bohu.asset(relativePath) for descendant media. Only visible, slash-separated relative paths work.',
    'await bohu.marker() reads a JSON object from a folder marker. await bohu.table() parses a small CSV or TSV file (up to 262144 characters) into {headers,rows,warning?}.',
    'If specifically requested, folder plugins can declare writeMarker true and call await bohu.save(object) after reading the marker. Save only from a user action, handle refusal or stale files and preserve unknown fields. Only a JSON object marker can be saved. Views unload on tab switch.',
    'For heavy logic set logic true. In logic.js implement window.run = async input => result. It runs in a dedicated sandbox without bohu. In the view call await bohu.run(input) with structured-cloneable data. Calls time out after 15 seconds.',
    'Test syntax and manifest shape without running untrusted input. Create a small non-hidden sample when useful. Report package path, how to test the sample and how to trust it in Workspace menu > Plugins. Never enable your own code, change approvals or edit host configuration.',
  ].join('\n'),
}

export function buildingPlugin(skill?: AgentSkill) {
  return skill?.instructions === buildPlugin.instructions
}
