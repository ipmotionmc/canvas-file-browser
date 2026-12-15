import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { binary } from '../src/main/media/ffmpeg.ts'
import { workspaceService } from '../services/workspace/server.ts'
import { CLOUD_ROOT } from '../src/core/cloud.ts'
import type { Entry } from '../src/core/types.ts'
import { ThumbnailCache } from '../services/workspace/thumbnailCache.ts'

const ffmpeg = await binary('ffmpeg').catch(() => null)
const probe = await binary('ffprobe').catch(() => null)

test('private thumbnail endpoint uses a single object read for concurrent posters and survives restart', {
  skip: !ffmpeg || !probe,
}, async t => {
  const tmp = await mkdtemp(join(tmpdir(),'cfb-preview-test-'))
  const objects = new Map<string, Buffer>()
  let reads = 0
  const options = {
    file:join(tmp,'db.sqlite'), publicDir:tmp,
    accounts:{a:'preview-account-alpha', b:'preview-account-bravo'},
    objects:{
      async put(key:string,bytes:Uint8Array) { objects.set(key, Buffer.from(bytes)) },
      async read(key:string) { reads++; return Readable.from(objects.get(key)!) },
    },
  }
  let server = workspaceService(options)
  const start = async () => {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    return 'http://127.0.0.1:' + address.port + '/api/'
  }
  const stop = async () => { server.close(); await once(server,'close') }
  t.after(async () => {
    if (server.listening) await stop()
    await rm(tmp,{recursive:true,force:true})
  })
  let base = await start()
  const post = (op:string, body:string | Buffer, cookie='') => fetch(base+op,{
    method:'POST',headers:{'X-Workspace':'1',cookie},body,
  })
  const login = async (key:string) => {
    const result = await post('login',key)
    await result.text()
    return result.headers.get('set-cookie')!.split(';')[0]
  }
  let a = await login(options.accounts.a)
  const b = await login(options.accounts.b)
  const root = await post('root', '[]', a)
  assert.equal(root.headers.get('X-Workspace-Thumbnails'), '1')
  await root.json()
  const file = async (name:string, size:string) => {
    const path = join(tmp,name)
    execFileSync(ffmpeg!,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size='+size+':duration=1',
      ...(name.endsWith('.mp4') ? ['-c:v','mpeg4'] : ['-frames:v','1']), path])
    const result = await post('upload?'+new URLSearchParams({dir:CLOUD_ROOT,name}),await readFile(path),a)
    assert.equal(result.status,201)
    const uploaded = await result.json()
    return (await (await post('resolve',JSON.stringify([uploaded.path]),a)).json()).entry as Entry
  }
  const request = (e:Entry,edge:number,cookie=a) => fetch(base+'thumbnail?'+new URLSearchParams({
    entry:e.id, mtime:String(e.mtime),size:String(e.size),edge:String(edge),
  }),{headers:{cookie}})
  const dimensions = async (res:Response) => {
    assert.equal(res.status,200)
    assert.equal(res.headers.get('Content-Type'),'image/jpeg')
    const bytes = Buffer.from(await res.arrayBuffer())
    const size = execFileSync(probe!,['-v','error','-show_entries','stream=width,height','-of','csv=p=0:s=x','-i','pipe:0'],{input:bytes}).toString().trim()
    return {size, bytes:bytes.length}
  }
  const video = await file('test.mp4','1920x1080')
  assert.equal((await request(video,320,'')).status,401)
  assert.equal((await request(video,320,b)).status,404)
  assert.equal((await request(video,333)).status,400)
  assert.equal((await request({...video,mtime:video.mtime+1},320)).status,404)
  assert.equal(reads,0)
  const version = async () => (await post('version','[]',a)).json()
  const before = await version()
  const results = await Promise.all([320,128,768,320].map(edge=>request(video,edge).then(dimensions)))
  assert.deepEqual(results.map(r=>r.size),['320x180','128x72','768x432','320x180'])
  assert.equal(reads,1)
  assert.equal(await version(),before)
  const picture = await file('portrait.png','2160x3840')
  const previews = []
  for (const size of [2048,768,320,128]) previews.push(await dimensions(await request(picture,size)))
  assert.deepEqual(previews.map(p=>p.size),['1152x2048','432x768','180x320','72x128'])
  assert.equal(reads,2)
  t.diagnostic(JSON.stringify({video:video.size,posters:results,picture:picture.size,previews}))
  await stop()
  server = workspaceService(options)
  base = await start()
  a = await login(options.accounts.a)
  assert.equal((await dimensions(await request(video,320))).size,'320x180')
  assert.equal(reads,2)
  assert.ok((await (await post('trash',JSON.stringify([video.path]),a)).json()).ok)
  assert.equal((await request(video,320)).status,404)
})

test('disk cache evicts cold previews first under byte pressure', () => {
  const cache = new ThumbnailCache(':memory:',100)
  try {
    for (let i=0;i<10;i++) cache.write([{key:String(i),data:Buffer.alloc(10)}])
    assert.ok(cache.get('0'))
    cache.write([{key:'new',data:Buffer.alloc(10)}])
    assert.equal(cache.get('1'),null)
    assert.ok(cache.get('0'))
    assert.ok(cache.get('new'))
  } finally { cache.close() }
})

test('inline blobs span chunks and reject a stale revision', async t => {
  const { openStore, Storage } = await import('../services/workspace/storage.ts')
  const db = openStore(':memory:')
  t.after(() => db.close())
  const store = new Storage(db, 'inline')
  const data = Buffer.alloc(8 * 1024 ** 2 + 17, 113)
  data[data.length - 1] = 42
  await store.ingest(CLOUD_ROOT, 'big.png', data)
  const entry = store.resolve(CLOUD_ROOT + '/big.png').entry!
  const parts = []
  for await (const chunk of store.inlineChunks(entry)) parts.push(chunk)
  assert.ok(parts.length > 1)
  assert.ok(data.equals(Buffer.concat(parts)))
  await assert.rejects(store.inlineChunks({ ...entry, mtime: entry.mtime + 1 }).next(), /文件已变化/)
})
