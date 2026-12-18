# Desktop plugins

A Bohu desktop plugin can claim a file extension or a project folder, draw a preview, open a dedicated tab and optionally start an isolated logic process. Disk plugins run in Electron. Web workspaces and replay pages do not start them.

## Try the examples

1. Run `npm ci` and `npm run dev`. Open [demo/plugin-workspace](../demo/plugin-workspace) as the workspace. Choose the parent of `Coast.cut` so the project appears on the canvas.
2. In **Workspace menu → Plugins**, inspect the requested access. Choose **Trust and enable** for **CSV reader** and **Cut editor**. Both start disabled.
3. Open `Clips.csv` to see a read-only searchable table. Its preview uses real file content. Choose **Use built-in viewer** to edit this file with the native table editor.
4. Double-click `Coast.cut` or select it and press Enter. The plugin draws a clapperboard icon with colored segments proportional to the first eight clips. The editor opens in a tab. The directory stays intact for moves, references and file operations.
5. Drag the ruler to seek, then choose **Split**. The filmstrip samples visible clips on demand. **In** and **Out** use source seconds. Use the arrows to reorder clips or **Play cut** to preview the sequence. Undo and redo keep up to 50 edits while the tab is open. Under **Project media**, open `media/`, select a video and choose **Add clip** or **Relink selected clip**. Use **Load more** to page through large directories.
6. Switch to the grid and reopen the editor. Accepted edits are restored from a private local draft. **Discard draft** asks for a second click. **Save timeline** requests confirmation of the exact path and updates `timeline.json`. Work on a copy to avoid modifying this checkout.

The [cut editor](../demo/plugins/cut-editor) demonstrates timeline editing and sequential playback of existing files. It does not transcode or export a movie. The example accepts 1–1,000 clips. Its tab runs the player and a muted decoder for the filmstrip. Preview timing follows the browser media clock. The aim is interactive editing without a frame-accurate export guarantee.

## Build with the local agent

Open **Plugins → Build a plugin**. A separate draft opens at the workspace root. The original composer text, references, task and working directory are preserved. Choose an installed local Codex or Claude provider. For example, try this request.

> Create a .note reader with live search. Show the first three lines in a thumbnail. Include a sample named Start.note.

The build mode supplies the directory layout, API and sandbox constraints to the agent. It stays selected for follow-up turns. Normal CLI permissions and approval settings apply. Removing the build chip exits the mode. A build is a scoped authoring workflow, not an extra filesystem sandbox for the CLI.

The workbench compares project packages before and after a turn. It checks the manifest, file sizes, requested entry points and script syntax without executing package code. **Add errors to draft** inserts diagnostics for a follow-up request. Inspect generated files before enabling them. A successful check does not grant execution rights. Use **Plugins → Trust and enable → Open sample** to test the resulting package. The optional sample must be a visible direct child of the root and resolve to the approved package.

## Installation and upgrades

| Scope | Directory | Approval covers |
| --- | --- | --- |
| Project | `<workspace>/.canvas/plugins/<id>/` | One location in this project |
| User | `<Electron userData>/plugins/<id>/` | This installation across projects on the current profile |
| Examples | [demo/plugins](../demo/plugins) | A bundled snapshot in the current profile |

The manager displays the absolute project and user directories. Create missing directories for manual installations. The application may exclude project metadata from Git. Export a package or keep its source separately when sharing it.

**Export** writes a portable `.bohu-plugin` JSON bundle to a new file. It includes the declared package entry points. Project data, samples, drafts and permissions stay local. **Install or restore** accepts that file or a directory's `plugin.json` and installs the package into the user scope. Replacements require confirmation. The previous directory is archived in `<userData>/plugin-versions/`. Select its `plugin.json` to restore the prior version. **Move to Trash** removes a user installation after confirmation. Project packages remain under the workspace owner's control.

The host scans up to 64 visible package directories per disk scope. The first enabled match wins, in project, user and example order, then in lexical directory order. The workspace root remains a container. Seed cards and paired outputs retain native routing. **Open as folder** and **Use built-in viewer** bypass a single association until **Restore plugin associations** or a workspace reset. These actions also allow recovery from a broken project marker.

The host binds grants to the scope, installation location and entry point bytes. Approved snapshots remain unchanged until a rescan. Edited bytes need fresh approval. Disabling an installation revokes earlier versions at that location. After editing files manually, reopen the manager or choose **Rescan**. Invalid packages appear with diagnostics. The manager does not run package code during discovery.

## Write a viewer by hand

Create `.canvas/plugins/note-reader/plugin.json` and save a matching `Start.note` at the workspace root.

```json
{
  "apiVersion": 1,
  "id": "note-reader",
  "version": "1.0.0",
  "name": "Note reader",
  "sample": "Start.note",
  "match": { "extensions": [".note"] },
  "thumbnail": { "label": "NOTE", "color": "#186854", "provider": true }
}
```

Create `view.html` in the package directory.

```html
<style>body { font: 16px system-ui; margin: 24px } pre { white-space: pre-wrap }</style>
<pre id="note"></pre>
<script type="module">
  const output = document.querySelector('#note')
  try { output.textContent = await bohu.text() }
  catch { output.textContent = 'The file could not be read.' }
</script>
```

Add `thumbnail.js` alongside it.

```js
window.run = ({ name, text }) => ({
  title: name.slice(0, 100),
  lines: text.split(/\r?\n/, 3).map(line => line.slice(0, 120))
})
```

For a static preview, omit `provider` and `thumbnail.js`. The package can consist of just the manifest and the HTML fragment. Inline scripts and styles must be self-contained. Bundle external dependencies locally. Use `textContent` to display untrusted text. The host supplies [TypeScript declarations](plugin-api.d.ts) for the SDK and makes Zod available at `window.bohuZod` for runtime validation of application data.

## Manifest and extension points

The [v1 manifest](../src/core/plugins.ts) uses strict Zod schemas. Unknown keys are rejected. Use a lowercase id matching the directory name with 1–48 letters, digits or hyphens and a letter first. Use a display name up to 60 characters. The optional package `version` is a numeric major.minor.patch string. The host checks `apiVersion` independently. Keep `plugin.json` within 8 KiB and each entry point within 512 KiB.

For a file, specify 1–16 lowercase dot suffixes under `match.extensions`. Matching is case insensitive and supports compound extensions. For a folder, replace the entire `match` object with a marker rule. The following example includes optional constraints.

```json
{
  "marker": "timeline.json",
  "suffix": ".cut",
  "requires": [{ "name": "media", "kind": "dir" }],
  "where": { "field": "format", "equals": "cut/v1" }
}
```

The marker must be a direct regular JSON file. A suffix can limit eligible folders. Up to eight direct children can be required by name and kind. An optional `where` predicate compares a top-level scalar in a marker up to 256 KiB. Plain marker rules check presence cheaply. A malformed marker can still match a plain rule. Provide a readable error in the tab. A matched folder skips child counting and recursive expansion. The host never needs to index all its assets to show the card.

### Thumbnail provider

`thumbnail` requires a label of 1–18 characters and a six-digit hex color. Choose a `layout` of `document`, `table`, `timeline` or `icon`. Optional `titleField` reads a string from a marker up to 64 KiB. For custom rendering set `provider: true` and supply `thumbnail.js` implementing `window.run(input)`.

A separate preview sandbox receives `{ name, size, bytes, text, truncated }`. The host supplies at most the first 256 KiB of the file or marker. The provider has no filesystem or view API. A result may include a title of up to 100 characters, color, up to four lines of 120 characters, or up to 64 nonnegative bar values. For full artwork, return `{ pixels: context.getImageData(0, 0, 256, 160).data }` from a 256 × 160 canvas. Fixed-size RGBA pixels take precedence over the host layout.

For an `icon`, draw inside the center 160 × 160 square of that same buffer (from x = 48 to 207). The host preserves transparency and aspect ratio, places the filename below the canvas icon and uses the square for hit testing. With no pixels or while loading, the icon uses the manifest color and label. No changes to the host are needed to supply a new design.

Visible cards request previews on demand. The grid and canvas share up to 128 cached results keyed by package digest, path and resource revision. A window reuses one preview renderer for a package and retires it on package change, idle, revocation or timeout. Failed previews fall back to the manifest design.

### View API

Only `view.html` receives `window.bohu`.

| Method | Contract |
| --- | --- |
| `info()` | Selected name and marker basename, or a null marker for files |
| `text(path?)` | UTF-8 up to 2 MiB. Omitting the path reads the file or marker. |
| `asset(path?)` | Scoped URL for fetch or a media element. Byte ranges support seeking. |
| `table()` | CSV/TSV headers, rows and optional warning, limited to 262,144 characters and 250,000 padded cells |
| `page(dir?, cursor?)` | Up to 256 direct visible children, a directory revision and a single-use next cursor or null |
| `pages(dir?)` | Async iterable of batches for large directories |
| `list(dir?)` | Collect all pages in memory for small directories |
| `observe(path, callback)` | Poll a selected resource every two seconds and return an unsubscribe function. Use an empty string for the primary file or marker, and / for the project directory. |
| `onVisibility(callback)` | Receive a boolean when the active tab is covered or revealed. Returns an unsubscribe function. |
| `snapshot()` | Read a JSON object marker plus an immutable revision |
| `checkpoint(value, revision)` | Save a private local draft after validating an edit |
| `restore()` and `discard()` | Read or remove the local draft for this resource and package |
| `save(value, revision)` | Request native confirmation to replace the marker, returning the new revision |
| `run(input, options?)` | Invoke the optional logic process with cancellation and progress |

Only folder plugins can read descendant paths. Use slash-separated relative paths. Hidden segments, parent traversal, symlinks and multiply linked files are blocked for file access. Directory cursors expire after 60 seconds idle. Four cursors are retained per guest. Restart on 409 after a directory change. A 429 means the request budget was reached.

### Edits and recovery

Declare `writeMarker: true` to use drafts and saves. The marker must remain a JSON object within 2 MiB. Preserve unknown application fields. Keep the revision associated with each specific draft.

```js
const disk = await bohu.snapshot()
const local = await bohu.restore()
let { value, revision } = local ?? disk
if (revision !== disk.revision) showConflict(local, disk)

async function acceptEdit(next) {
  await bohu.checkpoint(next, revision)
  value = next
}
async function saveFromUserGesture() {
  revision = await bohu.save(value, revision)
}
```

Serialize commands and finish validation before saving. A rejected save leaves the local draft intact. A conflict returns 409, denied access or confirmation returns 403, revocation returns 410 and malformed marker JSON returns 422. Expose reload, comparison or manual reconciliation. The legacy `marker()` or argument-free `text()` plus `save(value)` flow pins the first read. Prefer explicit revisions.

Switching tabs retires the active processes. Checkpoint before acknowledging an edit. The host retains acknowledged drafts under `<userData>/plugin-drafts/`, keyed to the root, resource path and package digest. A new package cannot read another version's draft. Closing the active dirty tab offers keep, save, discard and cancel. A confirmed save clears its draft. Explicit stops, crashes and navigation can interrupt unacknowledged work.

### Logic and process supervision

Set `logic: true` and add `logic.js` implementing `window.run = async (input, { signal, progress }) => result`. The view uses `await bohu.run(input, { signal, progress })`. Use simple objects, arrays and binary buffers. The host relays private messages between isolated renderers. Calls have a four MiB budget including overhead, at most eight in flight and a 15-second execution deadline. Honor `signal.aborted` in long jobs. Progress is a fraction from 0 to 1.

Each role uses an in-memory session, fresh origin, Chromium sandbox, context isolation and no Node integration. The host restricts requests to the active private protocol and denies popups, navigation, downloads and permission requests. The tab header shows resource samples and offers stop and reload. Two consecutive samples above 768 MiB for one editor renderer or 30 seconds of sustained CPU saturation where measurable stop the pair. These are sampled safeguards. They do not impose hard OS quotas. Enabling a package remains a trust decision.

## Verification

Run `npm run typecheck`, `npm test`, `npm run build` and `npm run saas:build`. Then run `node scripts/test-plugins.mjs` on a machine with a display. The smoke test uses a disposable profile, a local Agent fixture and simulated native close choices. It checks real Electron PIDs, communication, timeouts, artwork, editing, draft recovery, sample generation and explicit activation. It does not send a prompt to a live provider.

Run `node --experimental-transform-types --import ./tests/register.mjs scripts/benchmark-plugins.mts` to validate paging across 4,095, 4,096, 4,097 and 50,000 empty assets. The benchmark checks unique entries and cleans up its temporary directory.
