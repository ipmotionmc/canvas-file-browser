import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { Readable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { CLOUD_ROOT as root, cloudUrl } from '../src/core/cloud.ts'
import { openStore, Storage } from '../services/workspace/storage.ts'
import { configuredObjects, type MediaObjects } from '../services/workspace/objects.ts'
import { workspaceService } from '../services/workspace/server.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server,'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  return 'http://127.0.0.1:' + addr.port
}

test('S3 adapter streams exact byte ranges through the authenticated workspace and preserves copies', async t => {
  const tmp = await mkdtemp(join(tmpdir(),'cfb-object-test-'))
  const file = join(tmp, 'workspace.sqlite')
  const data = new Map<string,Buffer>()
  const ranges: (string | undefined)[] = []
  let puts = 0, disconnected = false
  const bucket = createServer(async (req,res) => {
    const key = req.url!.split('?')[0]
    if (!req.headers.authorization) return res.writeHead(403).end()
    if (req.method === 'PUT') {
      data.set(key,await buffer(req))
      puts++
      return res.writeHead(200).end()
    }
    if (disconnected) { res.destroy(); return }
    const bytes = data.get(key)
    if (!bytes) return res.writeHead(404).end()
    ranges.push(req.headers.range)
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d+)$/)
    if (range) {
      res.statusCode = 206
      res.setHeader('Content-Range', 'bytes ' + range[1] + '-' + range[2] + '/' + bytes.length)
      res.end(bytes.subarray(+range[1],+range[2]+1))
    } else res.end(bytes)
  })
  const endpoint = await listen(bucket)
  const env = {
    WORKSPACE_OBJECT_ENDPOINT:endpoint, WORKSPACE_OBJECT_BUCKET:'mock-bucket', WORKSPACE_OBJECT_PATH_STYLE:'1',
    WORKSPACE_OBJECT_ACCESS_KEY_ID:'local-test', WORKSPACE_OBJECT_SECRET_ACCESS_KEY:'local-test-only',
  }
  const objects = configuredObjects(env)!
  const a = workspaceService({local:true, file, publicDir:tmp, accounts:{}, objects})
  t.after(async () => {
    if (a.listening) { a.close(); await once(a,'close') }
    bucket.close()
    await once(bucket,'close')
    await rm(tmp,{recursive:true,force:true})
  })
  const base = await listen(a)
  const post = async (op:string, body:string) => {
    const result = await fetch(base + '/api/' + op,{method:'POST', headers:{'X-Workspace':'1'},body})
    assert.ok(result.ok, op + ' ' + result.status)
    return result.json()
  }
  const upload = (name:string) => post('upload?' + new URLSearchParams({dir:root,name}), 'abcdefghij')
  const path = (await upload('媒体.mp4')).path
  assert.equal(data.size,1)
  assert.match([...data.keys()][0],/^\/mock-bucket\/workspace\/v1\/[a-f0-9]{64}\/[a-f0-9]{64}$/)
  const partial = await fetch(base + cloudUrl(path), {headers:{Range:'bytes=2-5'}})
  assert.equal(partial.status,206)
  assert.equal(partial.headers.get('Content-Range'),'bytes 2-5/10')
  assert.equal(await partial.text(),'cdef')
  assert.equal(await (await fetch(base + cloudUrl(path),{headers:{range:'bytes=-2'}})).text(),'ij')
  assert.equal((await fetch(base + cloudUrl(path),{headers:{range:'bytes=10-'}})).status,416)
  assert.deepEqual(ranges,['bytes=2-5','bytes=8-9'])
  const copy = (await post('paste',JSON.stringify([path,root,'copy']))).completed[0].path
  await upload('重复.mp4')
  assert.equal(puts,1)
  const renamed = (await post('rename',JSON.stringify([path,'film.mp4']))).path
  await post('trash',JSON.stringify([renamed]))
  assert.equal((await fetch(base+cloudUrl(renamed))).status,404)
  const [removed] = await post('removed','[]')
  assert.equal(removed.size,10)
  await post('restore',JSON.stringify([removed.id]))
  assert.equal(await (await fetch(base+cloudUrl(renamed))).text(),'abcdefghij')
  assert.equal(await (await fetch(base+cloudUrl(copy))).text(),'abcdefghij')
  assert.equal(puts,1)
  disconnected = true
  const unavailable = await fetch(base+cloudUrl(renamed),{headers:{range:'bytes=2-3'}})
  assert.equal(unavailable.status,503)
  assert.equal(unavailable.headers.get('content-range'),null)
  disconnected = false
  a.close()
  await once(a,'close')
  const db = openStore(file)
  try {
    const usage = db.prepare("SELECT bytes FROM usage WHERE tenant='preview'").get()!
    assert.equal(usage.bytes,30)
    assert.equal(db.prepare('SELECT count(*) AS n FROM entries WHERE content IS NOT NULL').get()?.n,0)
    const again = configuredObjects(env)!
    try {
      const other = new Storage(db,'other',again)
      await other.ingest(root,'other.mp4',Buffer.from('abcdefghij'))
      assert.equal(data.size,2)
      await other.ingest(root, 'table.png', Buffer.from('a,b\n1,2\n'))
      await other.moveForApi(root+'/table.png', undefined, 'table.csv')
      assert.equal(other.readCsv(root+'/table.csv').data.rows[0][1], '2')
      assert.equal(db.prepare("SELECT bytes FROM usage WHERE tenant='other'").get()?.bytes, 18)
      const restored = new Storage(db,'preview',again)
      const entry = restored.resolve(renamed).entry!
      assert.equal((await buffer((await restored.objectStream(entry,0,9))!)).toString(),'abcdefghij')
      const disabled = new Storage(db,'preview')
      await assert.rejects(disabled.objectStream(entry,0,9),/配置对象存储/)
    } finally { again.close?.() }
  } finally { db.close() }
})

test('failed object writes publish no entry and a replaced destination cannot receive a delayed upload', async t => {
  const db = openStore(':memory:')
  t.after(()=>db.close())
  const objects: MediaObjects = {
    async put() { throw Error('unavailable') },
    async read() { return Readable.from([]) },
  }
  const a = new Storage(db,'a',objects)
  const before = a.version()
  await assert.rejects(a.ingest(root,'broken.png',Buffer.from('bytes')), /unavailable/)
  assert.equal(a.version(),before)
  assert.deepEqual(a.list(root),[])
  a.mkdir(root,'dest')
  objects.put = async () => {
    a.rename(root+'/dest','old')
    a.mkdir(root,'dest')
  }
  await assert.rejects(a.ingest(root+'/dest','file.jpg',Buffer.from('bytes')),/目录已变化/)
  assert.equal(a.list(root+'/dest').length,0)
  await a.ingest(root,'text.md',Buffer.from('inline'))
  assert.equal(Buffer.from(a.content(root+'/text.md')).toString(),'inline')
})
