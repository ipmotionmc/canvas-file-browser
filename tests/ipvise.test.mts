import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ipviseProject } from '../src/core/ipviseRoute.ts'
import { readIpviseSelection } from '../src/core/ipvise.ts'
import { parseDirectoryLayout } from '../src/core/directoryLayout.ts'
import { exportIpvise } from '../src/main/ipvise/export.ts'

const project = '12345678-0000-4000-8000-123456789abc'
const page = 'https://app.ipvise.ai/project/' + project
const node = (clientId: string, type = 'text', x = 0, y = 0, parentId?: string) => ({
  clientId, type, parentId, position: {x,y}, dimensions: {width: 180, height: 100}, data: {},
})
const edge = (source: string, target: string) => ({clientId: 'e-' + target, type:'default', source, target})
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=', 'base64')
const noop = () => {}

test('IPvise exports are restricted to canonical project pages', () => {
  assert.equal(ipviseProject(page + '/?ref=foo#bar'), project)
  for (const url of [page.replace('https', 'http'), page.replace('ai/', 'ai.invalid/'),
    page.replace('//', '//user@'), page + '/more', page + 'x', 'file:///project/' + project]) {
    assert.equal(ipviseProject(url), undefined)
  }
})

test('IPvise snapshot validates ids, hierarchy, coordinates and link targets', () => {
  const parse = (nodes: unknown[], edges: unknown[] = []) => readIpviseSelection(JSON.stringify({nodes,edges}))
  assert.throws(() => parse([node('x'), node('x')]), /重复/)
  assert.throws(() => parse([node('x','group',0,0,'y'),node('y','group',0,0,'x')]), /分组/)
  assert.throws(() => parse([node('x','text',0,0,'gone')]), /分组/)
  assert.throws(() => parse([node('x')],[edge('x','y')]), /目标/)
  assert.throws(() => parse([node('../x')]))
  assert.throws(() => parse([node('x','text',1e12)]))
  assert.throws(() => parse([]))
  assert.throws(() => readIpviseSelection('{'))
  assert.throws(() => readIpviseSelection(' '.repeat(8*1024*1024+1)), /过大/)
})

test('IPvise copied graph becomes a standalone, repeatable directory with local coordinates and limited metadata', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'canvas-export-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  const nodes = [
    {...node('group','group',-100,100), label:'分组'},
    {...node('sub','group',-80,110,'group'), label:'镜头'},
    {...node('script','text',-45,155,'sub'), label:'文稿', data:{text:'# 第一幕\n\n晴天'}},
    {...node('photo','image',0,0), label:'参考', itemId:'a'},
    {...node('movie','video'), label:'参考', data:{secret:'private-token', initialInputDrafts:[
      {surface:'node', draft:{kind:'video',currentMode:'generate_video',modeStates:{
        generate_video:{model:'video-model',prompt:'推镜头',connectedRefOrder:['photo'], extra:'private-token'},
      }}},
    ]}},
    {...node('escape','image'),label:'../../.canvas/恶意:文件\\name'},
    ...Array.from({length:10}, (_,i) => ({...node('n'+i,'image'), label:'参考'})),
  ]
  const edges = [edge('outside','movie'), ...nodes.slice(6).map(n => edge('photo',n.clientId))]
  const raw = JSON.stringify({nodes, edges, session:'private-token'})
  let running = 0, peak = 0
  const source = {check:noop, progress:noop, async read(id?:string) {
    if (!id) return raw
    peak = Math.max(peak, ++running)
    await new Promise(resolve => setTimeout(resolve, 1))
    running--
    return id === 'photo' ? png : Buffer.from('<html>login required</html>')
  }}
  const save = () => exportIpvise(project, 'copied', async () => dir, source)
  const first = await save()
  assert.ok(first)
  assert.equal(peak, 3)
  const {path,...counts} = first
  assert.deepEqual(counts, {nodes:16,edges:11,notes:12,originals:0,previews:1,drafts:1,unresolved:1})
  const layout = async (sub='') => parseDirectoryLayout(JSON.parse(await readFile(join(path,sub,'.canvas/layout.json'),'utf8')))
  assert.equal((await layout()).items['01 分组'].x, -100)
  assert.equal((await layout('01 分组')).items['02 镜头'].x, 20)
  assert.deepEqual((await layout('01 分组/02 镜头')).items['03 文稿.md'],{x:35,y:45,width:180,height:100,z:2})
  assert.equal(await readFile(join(path,'01 分组/02 镜头/03 文稿.md'),'utf8'), '# 第一幕\n\n晴天')
  assert.deepEqual(await readFile(join(path,'04 参考 · 预览.png')),png)
  assert.match(await readFile(join(path,'05 参考 · 节点.md'),'utf8'),/推镜头/)
  const manifest = await readFile(join(path,'.canvas/ipvise.json'),'utf8')
  assert.doesNotMatch(manifest,/private-token/)
  const index = JSON.parse(manifest)
  assert.deepEqual(index.edges, edges)
  assert.equal(index.scope,'copied')
  assert.equal(index.nodes[3].content,'preview')
  assert.deepEqual(index.nodes[4].drafts[0].connectedRefOrder,['photo'])
  assert.doesNotMatch(index.nodes[5].path, /[\\/:]/)
  assert.notEqual((await save())?.path, path)
  assert.equal((await readdir(dir)).length,2)
})

test('IPvise checks the snapshot before the picker, and removes partial outputs on cancel', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'canvas-cancel-'))
  t.after(() => rm(dir, {recursive:true,force:true}))
  const choose = async () => dir
  const source = {check:noop, progress:noop, read:async () => JSON.stringify({nodes:[node('a'),node('b')],edges:[]})}
  await assert.rejects(exportIpvise(project,'copied',async () => assert.fail('unexpected picker'),{
    ...source,read:async () => undefined,
  }),/框选/)
  assert.equal(await exportIpvise(project,'loaded',async () => undefined,source),null)
  let checks = 0
  await assert.rejects(exportIpvise(project,'loaded',choose,{...source,check(){
    if (++checks === 9) throw Error('取消')
  }}),/取消/)
  assert.deepEqual(await readdir(dir),[])
})
