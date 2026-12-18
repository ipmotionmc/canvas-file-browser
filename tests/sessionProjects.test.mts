import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectGroups, projectOrder, sessionProject } from '../src/renderer/src/workbench/sessionProjects.ts'
import { useUi } from '../src/renderer/src/ui/store.ts'
import { useAgent, connectAgentStore, draftKey } from '../src/renderer/src/agent/store.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { CLOUD_ROOT } from '../src/core/cloud.ts'
import { Storage, openStore } from '../services/workspace/storage.ts'

test('project ownership survives subdirectory sessions, nested roots and similar folder names', () => {
  const roots = ['/work/alpha', '/work/alpha/edits']
  const cwd = '/work/alpha/edits/raw'
  assert.equal(sessionProject({cwd, projectRoot: roots[0]}, roots), roots[0])
  assert.equal(sessionProject({cwd}, roots), roots[1])
  assert.equal(sessionProject({cwd:'/work/alphabet'}, roots), '/work/alphabet')
  assert.equal(sessionProject({cwd:'C:\\Demo\\scene'}, ['c:\\demo']), 'c:\\demo')
})

test('projects with identical names are independent, searchable and ordered within groups', () => {
  const rows = [
    { id:'1', projectRoot:'/a/demo', title:'第一条', updatedAt:1 },
    { id:'2', projectRoot:'/b/demo', title:'Story', updatedAt:2 },
    { id:'3', projectRoot:'/a/demo', title:'Story 2', updatedAt:3 },
  ]
  const groups = projectGroups(rows, projectOrder([], '/b/demo', ['/empty'], rows), '')
  assert.deepEqual(groups.map(g => g.path), ['/b/demo','/empty','/a/demo'])
  assert.deepEqual(groups.map(g => g.parent), ['/b','','/a'])
  assert.deepEqual(groups[2].rows.map(s => s.id), ['3','1'])
  assert.deepEqual(projectGroups(rows, projectOrder([], '/b/demo', [], rows), 'story').flatMap(g => g.rows.map(s => s.id)), ['2','3'])
  assert.deepEqual(projectGroups(rows, projectOrder([], '/b/demo', [], rows), '/a').map(g => g.path), ['/a/demo'])
})

test('desktop saves project ownership independently of the working directory', async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'cfb-project-')))
  t.after(() => rm(base, {recursive:true,force:true}))
  const project = join(base, 'project'), sub = join(project, 'sub')
  await mkdir(sub, {recursive:true})
  const deps = { directory:base, currentRoot:()=>project, emit:()=>{}, detect:async()=>[] }
  const svc = new AgentService(deps)
  await svc.initialize()
  const session = await svc.create('codex', sub)
  assert.equal(session.cwd, sub)
  const next = new AgentService(deps)
  await next.initialize()
  assert.equal(next.snapshot().sessions[0].projectRoot, project)
})

test('desktop selection and unsent text and attachments are isolated by project', async t => {
  const store = new Map()
  const sessions = [['a','/a'],['b','/b'],['c','/a']].map(([id,projectRoot], i) => ({
    id, projectRoot, cwd:projectRoot + '/sub', updatedAt:i,
  }))
  const globals = globalThis as any
  globals.window = {desktop:{agent:{onEvent:()=>()=>{}, snapshot:async()=>({sessions, installations:[]})}}}
  globals.localStorage = { getItem:(key:string)=>store.get(key), setItem:(key:string,value:string)=>store.set(key,value) }
  const stop = connectAgentStore(()=>{})
  t.after(()=>{stop();delete globals.window;delete globals.localStorage})
  await Promise.resolve()
  const switchTo = (path:string) => useUi.getState().set({root:{id:path, name:path, path, kind:'dir', mtime:0, size:0}})
  const state = useAgent.getState
  switchTo('/a')
  assert.equal(state().activeId,'c')
  state().select('a')
  switchTo('/b')
  state().select('a')
  assert.equal(state().activeId,'b')
  state().select(null)
  state().draft('beta')
  state().reference({path:'/b/note',name:'note',kind:'file'})
  switchTo('/a')
  assert.equal(state().activeId,'a')
  state().select(null)
  assert.equal(state().drafts[draftKey(state())], undefined)
  state().draft('alpha')
  switchTo('/b')
  assert.equal(state().activeId,null)
  assert.equal(state().drafts[draftKey(state())].text, 'beta')
  assert.equal(state().drafts[draftKey(state())].references[0].path, '/b/note')
})

test('cloud project IDs follow renames and prevent cross-project writes', t => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  const a = new Storage(db,'a'), b = new Storage(db,'b')
  a.mkdir(CLOUD_ROOT, 'alpha')
  const root = CLOUD_ROOT + '/alpha'
  const session = a.saveMessage(null,'first',root)
  assert.equal(a.conversations()[0].projectRoot,root)
  assert.throws(()=>a.saveMessage(session.id,'other',CLOUD_ROOT), /不属于/)
  assert.throws(()=>b.saveMessage(session.id,'other',CLOUD_ROOT), /未找到/)
  a.rename(root,'next')
  assert.equal(a.conversations()[0].projectRoot,CLOUD_ROOT + '/next')
  assert.equal(a.saveMessage(session.id,'next',CLOUD_ROOT + '/next').projectRoot,CLOUD_ROOT + '/next')
  assert.equal(a.saveMessage(null,'legacy').projectRoot,CLOUD_ROOT)
  assert.equal(b.conversations().length,0)
})

test('reopening a project discovers externally written sessions without replacing a live chat', async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'cfb-external-')))
  t.after(() => rm(base, {recursive:true,force:true}))
  const root = join(base, '同一项目')
  await mkdir(root)
  const events: string[] = []
  const deps = { currentRoot: () => root, detect: async () => [] }
  const client = new AgentService({...deps,directory:join(base, 'desktop'),emit:e=>events.push(e.session.id)})
  const runner = new AgentService({...deps,directory:join(base, 'runner'),emit:()=>{}})
  await client.initialize()
  const mine = await client.create('codex', root)
  await runner.initialize()
  const external = await runner.create('codex', root)
  await runner.dispose()
  events.length = 0
  await client.openProject(root)
  await client.openProject(root)
  assert.deepEqual(events,[external.id])
  assert.equal(client.snapshot().sessions.length,2)
  assert.equal(client.snapshot().sessions.find(s=>s.id===mine.id),mine)
  await client.dispose()
})

test('desktop search finds older messages and deliverables without surfacing command logs', () => {
  const session = {
    id:'abc', projectRoot:'/a', title:'早饭', updatedAt:1,
    messages:[
      { id:'u', role:'user' as const, at:1, text:'参考门缝的晨光' },
      { id:'a', role:'assistant' as const, at:2, text:'同一位灰衣熟客' },
      { id:'cmd',role:'tool' as const, at:3, text:'private log' },
      { id:'film',role:'tool' as const, at:4, text:'done', assemblyStep:{file:{kind:'file' as const,name:'老周的面.mp4',path:'/a/老周的面.mp4'}} },
      { id:'summary', role:'assistant' as const, at:5, text:'正片已完成 **[观看影片](./老周的面.mp4)**' },
    ],
  }
  const find = (q:string) => projectGroups([session],['/a'],q)[0]?.rows[0]
  assert.equal(find('晨光')?.excerpt,'参考门缝的晨光')
  assert.equal(find('灰衣')?.excerpt,'同一位灰衣熟客')
  assert.equal(find('老周的面.MP4')?.excerpt,'老周的面.mp4')
  assert.equal(find('观看影片')?.excerpt,'正片已完成 观看影片')
  assert.equal(find('正片')?.excerpt,'正片已完成 观看影片')
  assert.equal(find('private'),undefined)
  assert.equal(find(''),session)
})

test('opening a project or selecting a conversation preserves the full unfiltered sidebar order', () => {
  const rows = ['a','b','c'].map((id,i) => ({id, projectRoot:'/'+id, title:id, updatedAt:i}))
  let paths = projectOrder([], '/a', ['/a','/b','/empty'], rows)
  assert.deepEqual(paths, ['/a','/b','/empty','/c'])
  assert.deepEqual(projectGroups(rows, paths, 'c').map(g => g.path), ['/c'])
  const clicked = projectOrder(paths, '/c', ['/c','/a','/b','/empty'], [...rows].reverse())
  assert.equal(clicked, paths)
  paths = projectOrder(clicked, '/new', ['/new','/c','/a','/b','/empty'], rows)
  assert.deepEqual(paths, ['/new','/a','/b','/empty','/c'])
  assert.deepEqual(projectOrder(paths, '/b', ['/b','/new'], rows), ['/new','/a','/b','/c'])
})
