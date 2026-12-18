# Desktop plugins

Bohu resolves file viewers and project folders in the Electron desktop application. The web workspace and replay viewer do not load packages from disk.

## Try the two examples

1. Run `npm ci` and `npm run dev` from the repository root. Open [demo/plugin-workspace](../demo/plugin-workspace) as the workspace. Choose the parent of `Coast.cut` so the project appears as a card.
2. Open the workspace menu (•••) and select **Plugins**. Review the permissions. Choose **Trust and enable** on **CSV reader** and **Cut editor**. Both examples start disabled.
3. Open `Clips.csv` to filter rows. Disable CSV reader to return to the native CSV/TSV editor, including field settings and attachments.
4. Double-click `Coast.cut` or select it and press Enter. A single timeline card replaces the nested directory on the canvas. The actual directory stays intact for file operations. Paths inside the project locate the card.
5. Choose a clip, change the in/out points in seconds, reorder, duplicate or remove clips and select **Play cut**. The two included WebM clips were generated for the demo. Choose **Save timeline** and confirm the exact marker path in the native dialog. Saving changes the sample JSON in your checkout. Use a copy of the demo to keep the checkout clean.

The editor demonstrates non-destructive timeline edits and sequential playback. It does not encode a final movie. Save before switching tabs, reloading, disabling the plugin or leaving the project. These actions unload the active plugin.

## Ask the agent to build a plugin

Choose **Plugins → Build a plugin**. The app prepares a root-level draft using the selected local agent. Describe the extensions or required project marker, thumbnail and interactions. For example, ask for a viewer for `.note` files with live search and a sample file. The build skill provides the package contract to both Codex and Claude Code. It stays selected across turns until removed or replaced. Normal agent approval and filesystem rules still apply.

After the agent writes the package, inspect the files and open **Plugins** from the composer. The panel scans again on open. Use **Rescan** after editing a package by hand. Inspect errors and verify the requested access before enabling it. Agent creation never implies user approval.

## Installation and matching

| Scope | Location | Approval applies to |
| --- | --- | --- |
| Project | `<workspace>/.canvas/plugins/<id>/` | This installation in this project |
| User | `<Electron userData>/plugins/<id>/` | This installation across projects on this profile |
| Bundled examples | [demo/plugins](../demo/plugins) at build time | The included example on this profile |

The panel displays both absolute installation paths. Create missing directories when installing manually. Project metadata may be ignored by Git. Keep a separate copy of the package source if you share or version it.

Bohu checks up to 64 package directories per disk location in lexical order. The first enabled match wins, with project packages before user packages and examples last. Unmatched entries keep their normal viewer. Seed cards and seed slots keep their specialized behavior. The workspace root remains a container. Invalid packages are listed separately and skipped.

The host validates [the v1 manifest](../src/core/plugins.ts) with Zod. It hashes the location, manifest, view and optional logic and keeps approved digests under `<userData>/plugin-approvals.json`. A scan loads a snapshot. Edits on disk do not change the running code. A different digest requires a fresh approval. Disable a package in the panel to revoke its current digest. To remove a package, disable it, remove its directory and rescan.

## Write a package by hand

Create `.canvas/plugins/note-reader/plugin.json` in the workspace.

```json
{
  "apiVersion": 1,
  "id": "note-reader",
  "name": "Note reader",
  "match": { "extensions": [".note"] },
  "thumbnail": { "label": "NOTE", "color": "#186854", "layout": "document" }
}
```

Create `view.html` in that same directory.

```html
<style>body { font: 16px system-ui; margin: 24px } pre { white-space: pre-wrap }</style>
<pre id="note"></pre>
<script type="module">
  const output = document.querySelector('#note')
  try { output.textContent = await bohu.text() }
  catch { output.textContent = 'The file could not be read.' }
</script>
```

The view is a self-contained HTML fragment with inline scripts and styles. Bundle library code locally into the entry point. Treat files and messages as untrusted data. Insert plain text using `textContent`. Never interpolate asset paths or file contents into scripts or HTML.

| Field | Contract |
| --- | --- |
| `apiVersion`, `id`, `name` | Version 1, lowercase ASCII id matching the directory (letter then letters, digits or hyphens, up to 48 characters), display name of 1–60 characters |
| `match.extensions` | 1–16 lowercase suffixes beginning with a dot. Matching ignores filename case. Compound suffixes such as `.story.json` work. |
| `match.marker`, optional `match.suffix` | Use instead of extensions. Require an immediate regular JSON file, optionally restrict the folder suffix. The editor uses `{"marker":"timeline.json","suffix":".cut"}`. |
| `thumbnail` | Label of 1–18 characters and six-digit hex color. Layout is `document`, `table` or `timeline`. The table layout uses native CSV previews at readable canvas zoom. Optional `titleField` names a top-level string from a marker up to 64 KiB. |
| `logic` | Defaults to false. Set true to run `logic.js` in its own sandboxed renderer. |
| `writeMarker` | Defaults to false. Only folder plugins may request saves to their marker. Each save prompts separately. |

Keep `plugin.json` within 8 KiB and each entry point within 512 KiB. Only these files are packaged. Extra keys are rejected. Directory listings never execute plugin code. Matched project directories skip child counting and recursive canvas expansion.

## View API

Only the guest view receives `window.bohu`. Methods return promises except `asset`.

| Method | Result |
| --- | --- |
| `info()` | Selected name and marker basename, or a null marker for files |
| `text(path?)` | UTF-8 text up to 2 MiB. No argument reads the selected file or project marker. |
| `asset(path?)` | A scoped URL for media elements or fetch. Supports byte ranges and video seeking. |
| `table()` | Parsed CSV/TSV headers, rows and optional warning. Limited to 262,144 characters and 250,000 padded cells. |
| `marker()` | The project marker as a JSON object. Validate its application-specific fields. |
| `list(directory?)` | Up to 4,096 visible direct children with name and kind (`file` or `dir`). |
| `save(object)` | Replace the marker with JSON up to 2 MiB after reading it with `marker()` or `text()`. Preserve unknown fields. A refusal returns 403, a conflicting save 409, a revoked view 410. Reload and reconcile conflicts before retrying. |
| `run(input)` | Send structured-cloneable data to the dedicated logic process. A call timeout after 15 seconds stops the plugin. |

Only folder plugins can supply descendant paths. Use forward slashes relative to the selected folder. Hidden segments, parent traversal, symlinks and multiply linked files are blocked. This API does not grant arbitrary external filesystem access.

## Isolation and lifecycle

A presentation plugin uses one sandboxed Electron `WebContentsView`. With `logic: true`, add `logic.js` implementing `window.run = async input => result`. The second renderer receives only a private message port. It has no view API. See [the timeline logic](../demo/plugins/cut-editor/logic.js).

The shell, view and logic run in separate processes. The two guests use separate in-memory sessions and fresh origins, context isolation, no Node integration and a preload that transfers only the port. The host restricts requests to the active private protocol origin and denies navigation, popups, permissions and downloads. Treat enablement as a trust decision. The sandbox does not impose hard CPU or memory quotas.

Only one plugin tab runs per window. Covering it with the manager hides and mutes the view. Switching tabs, closing, disabling, changing roots or losing the shell tears down the guest processes. A crash, unresponsive renderer or startup timeout stops the pair. Use the reload control to retry. Stored workspace tabs retain paths only and are resolved against current approvals on restore.

## Verification

Run `npm test`, `npm run typecheck` and `npm run build`. Then run `node scripts/test-plugins.mjs` on a machine with a display. It uses a temporary Electron profile and sample workspace, checks process IDs, reads and messaging, opens the built workbench, exercises the manager and build-mode controls, decodes video and verifies cleanup. The test supplies a local agent stub and does not send a prompt to a live provider.
