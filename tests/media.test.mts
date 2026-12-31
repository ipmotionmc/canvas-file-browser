import test from 'node:test'
import { approveGenerations } from './approveGenerations.mts'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MediaService } from '../src/main/media/service.ts'
import { CloudMediaProvider, type GenerationProvider } from '../src/main/media/provider.ts'
import { promptPaths, referencesFor, outputTarget, validateReferences } from '../src/main/media/files.ts'
import { inputIssue, imageSchema, videoSchema, type MediaReference } from '../src/main/media/contracts.ts'
import { cliEnvironment } from '../src/main/agents/discovery.ts'

const scope=(cwd:string,sessionId='session',turnId='turn')=>({cwd,sessionId,turnId})
const image={requestId:'one',prompt:'A little spaceship',outputPath:'images/one.png'}
const fake=():GenerationProvider=>({capabilities:()=>({image:true,video:true,references:true}),image:async()=>({data:Buffer.from('png'),mime:'image/png'}),video:async()=> 'remote-one',poll:async()=>({state:'succeeded',url:'https://media.example/test.mp4'}),download:async()=>Buffer.from('video')})
async function setup(t:Parameters<Parameters<typeof test>[1]>[0]) {
  const root=await fs.realpath(await fs.mkdtemp(join(tmpdir(),'canvas-media-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));const cwd=join(root,'project');await fs.mkdir(cwd);return {root,cwd}
}
test('media schemas restrict duration, modes and unknown credential fields',()=>{
  assert.equal(videoSchema.safeParse({...image,outputPath:'a.mp4',mode:'text',durationSeconds:5}).success,true)
  for(const durationSeconds of [4,15,-1]) assert.equal(videoSchema.safeParse({...image,outputPath:'a.mp4',mode:'frames',durationSeconds}).success,true)
  for(const durationSeconds of [2,61,5.5,0]) assert.equal(videoSchema.safeParse({...image,mode:'text',durationSeconds}).success,false)
  const long=videoSchema.parse({...image,outputPath:'a.mp4',mode:'text',durationSeconds:16})
  assert.match(inputIssue('video',{...long,model:'seedance-2.0'},[])!,/4–15 秒/)
  assert.equal(inputIssue('video',long,[]),undefined,'PixVerse V7, the default, runs up to 60 seconds')
  assert.equal(inputIssue('video',{...long,model:'seedance-2.6'},[]),undefined)
  assert.equal(videoSchema.safeParse({...image,mode:'firstLastFrame',durationSeconds:5}).success,false)
  assert.equal(imageSchema.safeParse({...image,key:'private'}).success,false)
})
test('prompt references preserve order, quotes and Chinese names',()=>{
  assert.deepEqual(promptPaths('参考@山林.png的色调，搭配@音效/风声.wav，@山林.png'), ['山林.png','音效/风声.wav'])
  assert.deepEqual(promptPaths('https://example.org/@user/image.jpg'), [])
  assert.deepEqual(promptPaths('参考@「素材/人物 01.png」的姿态，配合@「风声.wav」'),['素材/人物 01.png','风声.wav'])
  assert.deepEqual(promptPaths('Use `素材/镜头 01.png`, ./refs/clip.mp4 和 “示例”。 Again `素材/镜头 01.png`.'),['素材/镜头 01.png','./refs/clip.mp4'])
})
test('reference and output paths reject traversal and external symlinks',async t=>{
  const {root,cwd}=await setup(t);await fs.writeFile(join(root,'secret.png'),'private');await fs.symlink(root,join(cwd,'escape'))
  await assert.rejects(()=>referencesFor(cwd,'', ['../secret.png']))
  await assert.rejects(()=>referencesFor(cwd,'', ['escape/secret.png']))
  await assert.rejects(()=>outputTarget(cwd,'escape/new/out.png','image'))
  await assert.rejects(()=>outputTarget(cwd,'../out.png','image'))
  await assert.rejects(()=>referencesFor(cwd,'`missing.png`'))
})
test('video references validate type, count and duration',()=>{
  const ref:MediaReference={path:'clip.mp4',relativePath:'clip.mp4',mime:'video/mp4',kind:'video',bytes:20,duration:5}
  assert.doesNotThrow(()=>validateReferences('video',[ref],'reference'))
  assert.throws(()=>validateReferences('video',[ref],'text'))
  assert.throws(()=>validateReferences('video',[{...ref,duration:20}],'reference',undefined,'seedance-2.0'))
  assert.doesNotThrow(()=>validateReferences('video',[{...ref,duration:20}],'reference'),'PixVerse V7 takes clips up to 30 seconds')
  assert.throws(()=>validateReferences('video',[{...ref,duration:31}],'reference'))
  assert.throws(()=>validateReferences('video',[],'reference'))
  assert.throws(()=>validateReferences('image',[ref]))
})
test('duplicate paid submissions use one job, with ownership and durable safe outputs',async t=>{
  const {root,cwd}=await setup(t);let calls=0;const provider=fake();provider.image=async()=>{calls++;return {data:Buffer.from('jpg'),mime:'image/jpeg'}}
  const service=new MediaService(join(root,'state'),provider);await service.initialize();const bridge=service.bridge(scope(cwd))
  const results=await Promise.all([bridge.call('media_generate_image',image),bridge.call('media_generate_image',image)])
  assert.equal(JSON.parse(results[0].text).jobId,JSON.parse(results[1].text).jobId);await service.settle();assert.equal(calls,1)
  const id=JSON.parse(results[0].text).jobId
  const status=JSON.parse((await bridge.call('media_job_status',{jobId:id})).text)
  assert.equal(status.state,'succeeded');assert.equal(status.outputPath,'images/one.jpg');assert.equal(await fs.readFile(join(cwd,status.outputPath),'utf8'),'jpg')
  assert.equal((await service.bridge(scope(cwd,'other')).call('media_job_status',{jobId:id})).success,false)
  assert.equal((await bridge.call('media_generate_image',{...image,prompt:'Changed'})).success,false)
  const restarted=new MediaService(join(root,'state'),provider);await restarted.initialize();await restarted.bridge(scope(cwd)).call('media_generate_image',image);assert.equal(calls,1)
})
test('media errors never expose provider keys, raw errors, signed URLs or headers',async t=>{
  const {root,cwd}=await setup(t);const provider=fake();provider.image=async()=>{throw new Error('Bearer secret-test-key https://secret.example/?signature=secret')}
  const service=new MediaService(join(root,'state'),provider);await service.initialize();const bridge=service.bridge(scope(cwd));const result=await bridge.call('media_generate_image',image);await service.settle()
  const status=await bridge.call('media_job_status',{jobId:JSON.parse(result.text).jobId});const disk=await fs.readFile(join(root,'state/jobs.json'),'utf8')
  for(const value of [result.text,status.text,disk]) assert.doesNotMatch(value,/secret-test-key|secret\.example|signature=/)
})
test('video jobs resume by provider ID after an interrupted poll without another POST',async t=>{
  const {root,cwd}=await setup(t);let submissions=0;const provider=fake();provider.video=async()=>{submissions++;return 'private-provider-id'};provider.poll=async()=>{throw new Error('network error')}
  const service=new MediaService(join(root,'state'),provider);await service.initialize();const bridge=service.bridge(scope(cwd))
  const result=await bridge.call('media_generate_video',{...image,outputPath:'video/out.mp4',mode:'text',durationSeconds:5});await service.settle();const id=JSON.parse(result.text).jobId
  provider.poll=async()=>({state:'succeeded',url:'https://media.example/ok'})
  const resumed=new MediaService(join(root,'state'),provider);await resumed.initialize();const status=await resumed.bridge(scope(cwd)).call('media_job_status',{jobId:id,waitSeconds:1})
  assert.equal(JSON.parse(status.text).state,'succeeded');assert.equal(submissions,1);assert.doesNotMatch(status.text,/private-provider-id/)
})
test('provider image request uses Nano Banana 2 native API and inline references',async()=>{
  let captured:unknown;const provider=new CloudMediaProvider({ppio:'secret-test-key'},async(url,init)=>{
    assert.match(String(url),/gemini-3\.1-flash-image:generateContent$/);assert.equal(new Headers(init?.headers).get('authorization'),'Bearer secret-test-key');captured=JSON.parse(String(init?.body));return Response.json({candidates:[{content:{parts:[{inlineData:{data:Buffer.from('result').toString('base64'),mimeType:'image/png'}}]}}]})
  })
  assert.equal((await provider.image(image,[])).data.toString(),'result')
  assert.deepEqual((captured as {generationConfig:unknown}).generationConfig,{responseModalities:['IMAGE'],candidateCount:1,imageConfig:{aspectRatio:'16:9',imageSize:'1K'}})
})
test('Seedance reference API registers assets, preserves roles and cleans staging',async()=>{
  const bodies:Record<string,unknown>[]=[];let cleaned=0
  const provider=new CloudMediaProvider({novita:'secret-test-key'},async(url,init)=>{
    const body=JSON.parse(String(init?.body));bodies.push(body)
    if(String(url).includes('CreateAsset')) {assert.equal(body.AssetType,'Video');return Response.json({Result:{Id:'asset-one'}})}
    if(String(url).includes('GetAsset')) return Response.json({Result:{Id:'asset-one',Status:'Active'}})
    return Response.json({id:'task-one'})
  },{stage:async()=>({url:'https://storage.example/input?signature=secret',cleanup:async()=>{cleaned++}})})
  assert.equal(await provider.video({...image,prompt:'参考@「clip.mp4」的运动',mode:'reference',durationSeconds:5},[{path:'clip.mp4',relativePath:'clip.mp4',mime:'video/mp4',kind:'video',bytes:10,duration:5,purpose:'镜头运动'}],()=>{}),'task-one')
  const final=bodies.at(-1)!;assert.equal(final.model,'seedance-2.0');assert.equal(final.duration,5);assert.equal(final.resolution,'720p');assert.equal(cleaned,1)
  assert.match((final.content as {text:string}[])[0].text,/参考Video 1的运动/)
  assert.match((final.content as {text:string}[])[0].text,/clip\.mp4 = Video 1 \(镜头运动\)/)
  assert.deepEqual((final.content as unknown[])[1],{type:'video_url',video_url:{url:'asset://asset-one'},role:'reference_video'})
})
test('agent environment strips generation credentials and storage keys',()=>{
  const before=process.env.CANVAS_MEDIA_PPIO_KEY;process.env.CANVAS_MEDIA_PPIO_KEY='secret-test-key'
  try {assert.equal(cliEnvironment('/bin/test',['/bin']).CANVAS_MEDIA_PPIO_KEY,undefined)} finally {if(before===undefined) delete process.env.CANVAS_MEDIA_PPIO_KEY;else process.env.CANVAS_MEDIA_PPIO_KEY=before}
})

test('concurrent admission and normalized output reservations prevent extra paid work',async t=>{
  const {root,cwd}=await setup(t);const provider=fake();let calls=0;let release!:()=>void;const blocked=new Promise<void>(resolve=>{release=resolve})
  provider.image=async()=>{calls++;await blocked;return {data:Buffer.from('image'),mime:'image/png'}}
  const service=new MediaService(join(root,'state'),provider);await service.initialize();const bridge=service.bridge(scope(cwd))
  try {
    const first=await bridge.call('media_generate_image',image);assert.equal(first.success,true)
    const alias=await bridge.call('media_generate_image',{...image,requestId:'alias',outputPath:'./images/one.png'});assert.equal(alias.success,false)
    const second=await bridge.call('media_generate_image',{...image,requestId:'second',outputPath:'images/two.png'});assert.equal(second.success,true)
    const third=await bridge.call('media_generate_image',{...image,requestId:'third',outputPath:'images/three.png'});assert.equal(third.success,false)
    assert.equal(calls,2)
  } finally {release();await service.settle()}
})
test('a credential-containing workspace is refused before any provider call',async t=>{
  const {root,cwd}=await setup(t);const provider=fake();let calls=0;provider.image=async()=>{calls++;throw new Error('must not call')}
  const service=new MediaService(join(root,'state'),provider,{protectedPaths:[join(cwd,'private.env')]});await service.initialize()
  assert.equal((await service.bridge(scope(cwd)).call('media_generate_image',image)).success,false);assert.equal(calls,0)
})
test('failed reference registration cleans staging without a generation POST',async()=>{
  let cleaned=0;let submissions=0
  const provider=new CloudMediaProvider({novita:'private-key'},async(url)=>{
    if(String(url).includes('/generations/tasks')) submissions++
    return new Response('private-key raw provider error',{status:403})
  },{stage:async()=>({url:'https://storage.example/reference',cleanup:async()=>{cleaned++}})})
  await assert.rejects(()=>provider.video({...image,mode:'reference',durationSeconds:5},[{path:'one.png',relativePath:'one.png',mime:'image/png',kind:'image',bytes:10}],()=>{}),error=>!String(error).includes('private-key'))
  assert.equal(cleaned,1);assert.equal(submissions,0)
})

test('background media finishes in the original agent card after a chat turn ends',async t=>{
  const { AgentService }=await import('../src/main/agents/service.ts')
  const {parseMediaJob}=await import('../src/core/media.ts')
  const {root,cwd}=await setup(t);const provider=fake();let release!:()=>void;const pending=new Promise<void>(resolve=>{release=resolve})
  provider.image=async()=>{await pending;return {data:Buffer.from('image'),mime:'image/png'}}
  const media=new MediaService(join(root,'media'),provider);await media.initialize()
  const runner=async(_executable,session,_prompt,sink,_signal,_refs,bridge)=>{
    sink.tool('call','media_generate_image',JSON.stringify(image),'running')
    const result=await bridge.call('media_generate_image',image)
    sink.tool('call','media_generate_image',result.text,'completed')
    sink.tool('poll','media_job_status',result.text,'completed')
    sink.tool('other','mcp__canvas_media__media_generate_video','failed admission','failed')
  }
  const agent=new AgentService({directory:join(root,'agent'),currentRoot:()=>cwd,media,emit:approveGenerations(()=>agent),detect:async()=>[{provider:'codex',available:true,executable:'/not-executed'}],runners:{codex:runner,claude:runner}})
  await agent.initialize();const session=await agent.create('codex',cwd)
  try {
    await agent.send({sessionId:session.id,text:'Generate an image',references:[]})
    for(let i=0;i<100 && session.status!=='completed';i++) await new Promise(r=>setTimeout(r,5))
    assert.equal(session.status,'completed')
    assert.equal(session.messages.filter(m=>parseMediaJob(m.text)).length,1)
    assert.equal(session.messages.filter(m=>m.text==='failed admission').length,1)
    release();await media.settle()
    const cards=session.messages.filter(m=>parseMediaJob(m.text))
    assert.equal(cards.length,1);assert.equal(cards[0].state,'completed');assert.equal(parseMediaJob(cards[0].text)?.state,'succeeded')
  } finally {release();await media.settle();await agent.dispose()}
})
