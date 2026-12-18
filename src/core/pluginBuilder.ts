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
    'Write plugin.json (8 KiB max), view.html (512 KiB max) and only when logic is true, logic.js (512 KiB max). The directory name must equal id. A thumbnail provider also needs thumbnail.js (512 KiB max). Include optional version "1.0.0" and sample, a visible direct child name under the workspace root.',
    'Use this exact API v1 JSON shape with no unknown fields: ' + JSON.stringify(exampleManifest),
    'Match up to 16 lowercase dot extensions or replace match with {"marker":"edit.json","suffix":".cut"} for a folder. Folder rules also support requires:[{name:"media",kind:"dir"}] (up to eight direct files or directories) and where:{field:"format",equals:"cut-v1"} for JSON markers up to 256 KiB. The optional suffix narrows the required direct regular JSON marker. Avoid generic names. Use thumbnail layout document, table, timeline or icon, label 1–18 characters and a six-digit hex color. For a marker under 64 KiB, optional thumbnail.titleField names a top-level string to display.',
    'view.html is a self-contained HTML fragment with inline CSS and scripts in an isolated browser. No Node, shell, network, external libraries, eval, frames or external scripts. Treat all content as untrusted. Use textContent, never insert file text as markup.',
    'window.bohu.info() resolves to {name, marker}. await bohu.text() reads the file or folder marker as UTF-8 up to 2 MiB. bohu.asset() returns a streamable URL for the selected file. Folder plugins may use await bohu.list(relativeDir = "") for visible {name,kind:"file"|"dir"} entries, await bohu.text(relativePath), bohu.asset(relativePath) for descendant media. Only visible, slash-separated relative paths work.',
    'For large projects use for await (const items of bohu.pages(relativeDir)) or await bohu.page(relativeDir, cursor) for {items,next,revision}. Restart on 409. bohu.observe(path, callback) watches a marker (empty string), folder root (/) or descendant and returns an unsubscribe function.',
    'To draw content-specific previews set thumbnail.provider true and write thumbnail.js with window.run = ({name,text,bytes,size,truncated}) => ({title,lines,bars}). The first 256 KiB are supplied. Return up to four lines of 120 characters, up to 64 nonnegative bars or pixels from a 256x160 RGBA Uint8ClampedArray. For icon layout draw in the centered 160x160 square (x=48..207) with transparent margins. The host draws the filename. No bohu in this sandbox.',
    'await bohu.marker() reads a JSON object from a folder marker. await bohu.table() parses a small CSV or TSV file (up to 262144 characters) into {headers,rows,warning?}.',
    'If specifically requested, folder plugins can declare writeMarker true and use const {value,revision} = await bohu.snapshot(). After each accepted edit await bohu.checkpoint(value,revision). Restore with await bohu.restore(), retaining the original draft revision. Handle conflicts without overwriting. await bohu.discard() clears the draft. await bohu.save(value,revision) returns the new revision. Save only from a user action, handle refusal or stale files and preserve unknown fields. Only a JSON object marker can be saved. Views unload on tab switch.',
    'For heavy logic set logic true. In logic.js implement window.run = async input => result. It runs in a dedicated sandbox without bohu. In the view call await bohu.run(input) with bounded plain or binary data, up to 4 MiB including overhead. An optional second argument {signal,progress} supports cancellation and progress in both calls. Calls time out after 15 seconds.',
    'Test syntax and manifest shape without running untrusted input. Create a small visible matching sample and set sample in the manifest unless the user opts out. Report package path, how to test the sample and how to trust it in Workspace menu > Plugins. Never enable your own code, change approvals or edit host configuration.',
  ].join('\n'),
}

export function buildingPlugin(skill?: AgentSkill) {
  // Migrate drafts created before the explicit mode field was introduced.
  return skill?.title === buildPlugin.title && skill.instructions.startsWith('Build a working Bohu desktop plugin in the current workspace.')
}
