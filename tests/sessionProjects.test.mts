import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectGroups, sessionProject } from '../src/renderer/src/workbench/sessionProjects.ts'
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
  const groups = projectGroups(rows, '/b/demo', ['/empty'], '')
  assert.deepEqual(groups.map(g => g.path), ['/b/demo','/empty','/a/demo'])
  assert.deepEqual(groups.map(g => g.parent), ['/b','','/a'])
  assert.deepEqual(groups[2].rows.map(s => s.id), ['3','1'])
  assert.deepEqual(projectGroups(rows, '/b/demo', [], 'story').flatMap(g => g.rows.map(s => s.id)), ['2','3'])
  assert.deepEqual(projectGroups(rows, '/b/demo', [], '/a').map(g => g.path), ['/a/demo'])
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
