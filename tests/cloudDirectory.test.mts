import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUD_ROOT as root } from '../src/core/cloud.ts'
import { emptyLayout } from '../src/core/directoryLayout.ts'
import { openStore, Storage } from '../services/workspace/storage.ts'
import { workspaceService } from '../services/workspace/server.ts'
import { readDirectoryStream } from '../src/renderer/src/sources/directoryStream.ts'

async function database(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), 'cfb-directory-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  return join(tmp, 'workspace.sqlite')
}

function legacy(file: string) {
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE entries (
    tenant TEXT NOT NULL, path TEXT NOT NULL, id TEXT NOT NULL, parent TEXT NOT NULL,
    kind TEXT NOT NULL, mtime INTEGER NOT NULL, content BLOB, layout TEXT, rev TEXT,
    csv TEXT, csvRev TEXT, original TEXT, PRIMARY KEY(tenant,path), UNIQUE(tenant,id)
  );
  CREATE INDEX by_parent ON entries(tenant,parent);
  CREATE TABLE seed_refs(tenant TEXT, hash TEXT, content BLOB, PRIMARY KEY(tenant,hash));
  INSERT INTO seed_refs VALUES('a','hash',x'0123');`)
  const insert = db.prepare(`INSERT INTO entries(tenant,path,id,parent,kind,mtime,content,original)
    VALUES(?,?,?,?,?,1,?,?)`)
  for (const tenant of ['a','b']) {
    insert.run(tenant, root, 'home', '', 'dir', null, null)
    insert.run(tenant, root + '/🎥', 'project', root, 'dir', null, null)
    insert.run(tenant, root + '/🎥/图.png', 'file', root + '/🎥', 'file', Buffer.from(tenant), null)
    insert.run(tenant, '/.removed/bin', 'bin', '/.removed', 'dir', null, root + '/旧')
    insert.run(tenant, '/.removed/bin/a', 'trash', '/.removed/bin', 'file', Buffer.from('ab'), null)
  }
  db.prepare("UPDATE entries SET layout=?,rev='saved' WHERE id='project'").run(JSON.stringify(emptyLayout()))
  db.close()
}

test('migration preserves account boundaries, trash, layout, content, counters and IDs after restart', async t => {
  const file = await database(t)
  legacy(file)
  for (let i = 0; i < 2; i++) {
    const db = openStore(file)
    try {
      const a = new Storage(db,'a'), b = new Storage(db,'b')
      assert.equal(a.root().childCount, 1)
      assert.equal(a.locate('trash'), null)
      assert.equal(a.readLayout(root + '/🎥').revision, 'saved')
      assert.equal(a.locate('file')?.path, root + '/🎥/图.png')
      assert.equal(Buffer.from(b.content(root + '/🎥/图.png')).toString(), 'b')
      assert.deepEqual({...db.prepare("SELECT items,bytes FROM usage WHERE tenant='a'").get()}, { items:5, bytes:5 })
      assert.deepEqual({...db.prepare("SELECT items,bytes FROM usage WHERE tenant='b'").get()}, { items:5, bytes:3 })
      if (i === 1) {
        a.restore('bin')
        assert.equal(a.locate('trash')?.path, root + '/旧/a')
        assert.equal(b.locate('trash'), null)
        a.saveMessage(null,'分镜',root + '/🎥')
        a.move(root + '/🎥',root + '/旧','项目')
        assert.equal(a.conversations()[0].projectRoot, root + '/旧/项目')
        assert.equal(a.locate('file')?.path, root + '/旧/项目/图.png')
        assert.equal(a.readLayout(root + '/旧/项目').revision, 'saved')
        a.paste(root + '/旧',root,'copy')
        const copy = a.list(root).find(e => e.name !== '旧')!
        assert.equal(copy.childCount, 2)
        const child = a.list(copy.path + '/项目')[0]
        assert.notEqual(child.id, 'file')
        assert.equal(Buffer.from(a.content(child.path)).toString(), 'a')
        assert.deepEqual({...db.prepare("SELECT items,bytes FROM usage WHERE tenant='a'").get()}, { items:9, bytes:8 })
      }
    } finally { db.close() }
  }
})

test('orphaned legacy entries roll back the table swap instead of disappearing', async t => {
  const file = await database(t)
  legacy(file)
  const corrupt = new DatabaseSync(file)
  corrupt.exec("DELETE FROM entries WHERE id='project' AND tenant='a'")
  corrupt.close()
  assert.throws(() => openStore(file))
  const db = new DatabaseSync(file)
  assert.equal(db.prepare("SELECT path FROM entries WHERE tenant='a' AND id='file'").get()?.path, root + '/🎥/图.png')
  db.close()
})

test('page boundaries, case ties, literal prefix, invalidation and version retention', t => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  const a = new Storage(db,'a'), b = new Storage(db,'b')
  const dir = root + '/素材'
  a.mkdir(root,'素材')
  a.mkdir(root,'其他')
  for (let i=0;i<511;i++) a.upload(dir, '0'+i+'.jpg', Buffer.alloc(0))
  for (const name of ['A.jpg','a.jpg','样片%_1','样片XX1']) a.upload(dir,name,Buffer.alloc(0))
  const page = a.listPage(dir)
  assert.equal(page.items.length, 512)
  assert.equal(page.next?.name, 'A.jpg')
  assert.equal(a.complete(dir + '/0').items.length, 50)
  assert.deepEqual(a.complete(dir + '/样片%_').items,[{ name:'样片%_1',dir:false }])
  assert.deepEqual(a.complete(dir + '/a').items,[{ name:'a.jpg',dir:false }])
  assert.throws(() => a.complete(root + '/../x'))
  b.mkdir(root,'素材')
  assert.ok(b.listPage(dir,page.next).stale)
  a.mkdir(root + '/其他','新建')
  assert.deepEqual([...page.items,...a.listPage(dir,page.next).items],a.list(dir))
  const v = a.version()
  a.rename(dir + '/a.jpg','新.jpg')
  assert.equal(a.listPage(dir,page.next).stale,true)
  assert.deepEqual(a.changesSince(v).paths,[dir,root])
  assert.equal(a.changesSince(0).paths,null)
  assert.deepEqual(a.changesSince(a.version()).paths,[])
  assert.equal(db.prepare("SELECT count(*) AS n FROM directory_changes WHERE tenant='a'").get()?.n,128)
  assert.deepEqual(a.readBranch(dir,dir+'/A.jpg'),[])
  assert.throws(() => a.readBranch(dir,root+'/其他/x'))
})

test('nested moves preserve descendants and enforce depth even for leaf files', t => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  const a = new Storage(db,'a')
  let current = root
  for (let i=0;i<93;i++) {
    a.mkdir(current,'d')
    current += '/d'
  }
  a.upload(current,'end.txt',Buffer.from('end'))
  const snapshots = a.readBranch(root,current+'/end.txt')
  assert.equal(snapshots.length,94)
  assert.equal(snapshots.at(-1)?.entries[0].name,'end.txt')
  a.mkdir(root,'项目')
  const v = a.version()
  assert.throws(() => a.move(root+'/d',root+'/项目'),/路径超出/)
  assert.throws(() => a.move(root+'/d',root+'/d/d'),/自身/)
  assert.equal(a.version(),v)
  assert.equal(a.resolve(current+'/end.txt').exists,true)
  db.exec(`CREATE TRIGGER guard BEFORE UPDATE ON entries WHEN old.name='end.txt'
    BEGIN SELECT RAISE(ABORT, 'rewrote descendant'); END;`)
  a.rename(root+'/d','D')
  assert.equal(a.resolve(current.replace('/d','/D')+'/end.txt').exists,true)
})

test('HTTP streaming delivers a complete ordered snapshot and a usable first page', async t => {
  const file = await database(t)
  const db = openStore(file)
  const a = new Storage(db,'preview')
  a.mkdir(root,'🎬')
  a.upload(root,'电影.seed.json',Buffer.from('invalid'))
  for (let i=0;i<600;i++) a.upload(root,'镜头'+i+'.jpg',Buffer.alloc(0))
  const expected = JSON.parse(JSON.stringify(a.list(root)))
  db.close()
  const server = workspaceService({file,local:true,accounts:{},publicDir:tmpdir()})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try {
    const addr = server.address()
    assert.ok(addr && typeof addr !== 'string')
    const request = (op:string,...args:unknown[]) => fetch('http://127.0.0.1:'+addr.port+'/api/'+op,{
      method:'POST',headers:{'X-Workspace':'1','Accept-Encoding':'gzip'},body:JSON.stringify(args),
    })
    const response = await request('listStream',root)
    assert.equal(response.headers.get('content-encoding'),'gzip')
    let first = 0
    const items = await readDirectoryStream(response.body!,page => { first = page.length })
    assert.equal(first,512)
    assert.deepEqual(items,expected)
    assert.equal((await (await request('listPage',root)).json()).total,602)
    assert.equal((await request('listStream',root+'/../')).status,400)
    assert.equal((await request('readBranch',root,root+'/🎬')).status,200)
    assert.equal((await request('changesSince',0)).status,200)
  } finally {
    server.close()
    await once(server,'close')
  }
})

test('a split Unicode name, a stale cursor and a truncated response are distinguished', async () => {
  const stream = (text: string) => new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const page = { path:root, total:1, more:false, items:[['id','风景🌲.jpg',2,5,'image']] }
  const items = await readDirectoryStream(stream(JSON.stringify(page)+'\n'))
  assert.equal(items?.[0].path,root+'/风景🌲.jpg')
  const partial = JSON.stringify({ ...page, more:true }) + '\n'
  assert.equal(await readDirectoryStream(stream(partial + '{"stale":true}\n')),null)
  await assert.rejects(readDirectoryStream(stream(partial)),/中断/)
  await assert.rejects(readDirectoryStream(stream(JSON.stringify(page))),/中断/)
})

test('viewport slices match local month grouping, including time zones, case ties and version invalidation', async t => {
  const { group } = await import('../src/renderer/src/canvas/buckets.ts')
  const db = openStore(':memory:')
  t.after(() => db.close())
  const a = new Storage(db,'a')
  a.mkdir(root, '子目录')
  const stamp = Date.parse('2026-01-31T17:00:00Z')
  const insert = db.prepare(`INSERT INTO entries(tenant,id,parentId,name,nameUnits,kind,mtime,content)
    VALUES('a',?,?,?,?,'file',?,x'')`)
  const parent = a.root().id
  for (let i=0;i<1099;i++) {
    const name = (i%2 ? 'A' : 'a') + Math.floor(i/2) + '.jpg'
    insert.run(String(i),parent,name,name.length,i<500 ? stamp : stamp + 12*3600000)
  }
  const all = a.list(root)
  const expected = group(all)
  const view = a.canvasOverview(root, Intl.DateTimeFormat().resolvedOptions().timeZone)!
  assert.deepEqual(view.entries, expected.direct)
  assert.deepEqual(view.index.buckets.map(b=>b.name),expected.buckets.map(b=>b.name))
  assert.equal(a.canvasOverview(root,'Asia/Singapore')!.index.buckets[0].name,'2026-02 (1/6)')
  assert.equal(a.canvasOverview(root,'UTC')!.index.buckets.at(-1)!.name,'2026-01 (3/3)')
  const {directory,version,buckets} = view.index
  for (const [i,range] of buckets.entries()) {
    const items = a.canvasFiles(root,directory,version,range)!
    assert.deepEqual(items, expected.buckets[i].items)
    assert.equal(a.canvasPosition(items[0].path,directory,version),range.offset)
    assert.equal(a.canvasPosition(items.at(-1)!.path,directory,version),range.offset+items.length-1)
  }
  assert.throws(()=>a.canvasFiles(root,directory,version,{offset:0,count:201}))
  a.upload(root,'new.seed.json',Buffer.from('invalid'))
  assert.equal(a.canvasFiles(root,directory,version,buckets[0]),null)
  assert.equal(a.canvasOverview(root,'UTC'),null)
  a.trash(root+'/new.seed.json')
  a.saveLayouts([{path:root,document:emptyLayout(),expectedRevision:null}])
  assert.equal(a.canvasOverview(root,'UTC'),null)
})
