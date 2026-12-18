import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { Entry, Resolved } from '../src/core/types.ts'
import { useUi, workspaceReference } from '../src/renderer/src/ui/store.ts'
import { connectProjectMemory, readProject, resolveTabs, saveProject } from '../src/renderer/src/workbench/projectMemory.ts'

const root: Entry = { path: '/work', name: 'work', id: 'root', kind: 'dir', mtime: 1, size: 0 }
const file = (path: string): Entry => ({ ...root, id: path, path, name: path.split('/').at(-1)!, kind: 'file', fileType: 'video' })
const result = (path: string): Resolved => ({path, inRoot:true, exists:true, hidden:false, entry:file(path)})
function memory() {
  const map = new Map<string,string>()
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => map.set(k,v) }
}
const clip = file('/work/剪辑/1.mp4'), other = file('/work/2.mp4')
const camera = { path:root.path, id:root.id, x:.25, y:.4, zoom:3 }
const state = () => ({...useUi.getInitialState(), root, tabs:[clip,other], preview:{files:[clip], index:0}, mode:'list' as const})

test('project memory is bounded, scoped to a root and never stores file contents or prompts', () => {
  const store = memory()
  saveProject(store, {...state(), tabs: [
    {...clip, secret:'private prompt'} as Entry, ...Array.from({length:30}, (_, i) => file('/work/' + i)),
    file('/work2/secret'), file('/work/../secret'), file('/work/.hidden'),
  ]}, camera)
  const saved = readProject(store, root)!
  assert.equal(saved.tabs.length, 24)
  assert.equal(saved.active, clip.path)
  assert.deepEqual(saved.camera, camera)
  assert.equal(saved.mode, 'list')
  assert.doesNotMatch(JSON.stringify(saved), /secret|private prompt|hidden/)
  assert.equal(readProject(store, {...root, id:'new'}), null)
  assert.deepEqual(readProject(store, {...root, path:'/work2'})?.tabs, [])
  assert.equal(readProject({...store,getItem:()=>'{broken'}, root), null)
})

test('resolve tabs independently, dropping deleted, superseded and hidden paths', async () => {
  const files = await resolveTabs(['lost','hidden','replaced','gone','outside',clip.path,other.path], async path => {
    if (path === 'lost') throw Error('unavailable')
    const r = result(path)
    if (path === 'hidden') r.hidden = true
    if (path === 'gone') r.exists = false
    if (path === 'outside') r.inRoot = false
    if (path === 'replaced') r.entry = root
    return r
  })
  assert.deepEqual(files,[clip,other])
})

test('reload restores a paused preview and immediate exit remembers closed tabs', async t => {
  Object.assign(globalThis, { window:new EventTarget() })
  const storage = memory()
  saveProject(storage, state(), camera)
  let restored: unknown
  useUi.setState(useUi.getInitialState())
  const connection = connectProjectMemory({bookmark:()=>camera, restoreBookmark:async view=>{restored=view}}, storage, async path=>result(path))
  t.after(()=>connection.dispose())
  useUi.getState().set({root})
  await delay(0)
  const ui = useUi.getState()
  assert.deepEqual(restored,camera)
  assert.deepEqual(ui.tabs,[clip,other])
  assert.equal(ui.preview?.files[0].path,clip.path)
  assert.equal(ui.preview?.restored,true)
  assert.equal(ui.mode,'list')
  ui.set({tabs:[other],preview:null})
  window.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(readProject(storage,root)?.tabs,[other.path])
  assert.equal(readProject(storage,root)?.active,undefined)
})

test('slow restoration never replaces a newly opened file or follows a switch to another project', async t => {
  Object.assign(globalThis, { window:new EventTarget() })
  const storage = memory()
  const pending = Promise.withResolvers<void>()
  saveProject(storage, state(), camera)
  useUi.setState(useUi.getInitialState())
  const connection = connectProjectMemory({bookmark:()=>camera, restoreBookmark:async()=>{}}, storage, async path=>{
    await pending.promise
    return result(path)
  })
  t.after(()=>connection.dispose())
  const ui = useUi.getState()
  ui.set({root})
  await delay(0)
  const fresh = file('/work/new.mp4')
  ui.open([fresh],0)
  pending.resolve()
  await delay(0)
  assert.deepEqual(useUi.getState().tabs,[fresh])
  assert.equal(useUi.getState().preview?.files[0].path,fresh.path)
  ui.set({root:{...root, path:'/new', id:'new'}})
  await delay(0)
  assert.deepEqual(useUi.getState().tabs,[])
  assert.deepEqual(readProject(storage,root)?.tabs,[fresh.path])
})

test('agent references follow the visible tab, not a stale canvas selection', () => {
  const ui = {...state(), selected:other}
  assert.equal(workspaceReference(ui),clip)
  assert.equal(workspaceReference({...ui, preview:null}),other)
  assert.equal(workspaceReference({...ui, browser:'visible'}),null)
})

test('only folders with an active plugin can restore as tabs', async () => {
  const folder: Entry = { ...root, path: '/work/Film', name: 'Film',
    plugin: { id: 'cut', name: 'Cut', digest: 'v1', thumbnail: { label: 'CUT', color: '#442211', layout: 'timeline' } } }
  const resolve = async (path: string) => ({ ...result(path), entry: folder })
  assert.deepEqual(await resolveTabs([folder.path], resolve), [folder])
  delete folder.plugin
  assert.deepEqual(await resolveTabs([folder.path], resolve), [])
})
