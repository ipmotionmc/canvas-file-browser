import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CameraBinding, type CameraPort } from '../website/src/player/cameraBinding.ts'
import type { ReplayCamera } from '../src/core/operations.ts'

const frame={width:1200,height:760}
const view={x:600,y:380,zoom:1}
function fixture(){
  let current={...view}, applied=0, reports=0
  const port:CameraPort={applyCamera(next){current={...next};applied++},cameraView(){return {...current}}}
  const binding=new CameraBinding(port,frame,()=>{reports++})
  return {binding,move:(next:ReplayCamera)=>{current={...next}},counts:()=>({applied,reports})}
}

test('host playback never reports a user gesture or pauses itself',()=>{
  const f=fixture()
  f.binding.receive(view,frame,true)
  f.binding.receive({...view,zoom:2},frame,true)
  assert.deepEqual(f.counts(),{applied:2,reports:0})
})

test('the React echo of wheel or animation input is not reapplied to the engine',()=>{
  const f=fixture(); f.binding.receive(view,frame,false)
  for (const zoom of [1.1,1.2,1.3,1.4]){
    const next={...view,zoom}
    f.move(next);f.binding.input();f.binding.receive(next,frame,false)
  }
  assert.deepEqual(f.counts(),{applied:1,reports:4},'echoing the camera would cancel an in-flight zoom')
})

test('resume and seek reclaim the camera even when the last user view matches',()=>{
  const f=fixture();f.binding.receive(view,frame,true)
  const manual={...view,zoom:2};f.move(manual);f.binding.input()
  f.binding.receive(manual,frame,false)
  f.binding.receive(manual,frame,true)
  f.binding.receive(view,frame,true)
  assert.deepEqual(f.counts(),{applied:3,reports:1})
})

test('a changed reference frame is applied instead of mistaken for an echo',()=>{
  const f=fixture();f.binding.receive(view,frame,false);f.binding.input()
  f.binding.receive(view,{width:2000,height:1200},false)
  assert.equal(f.counts().applied,2)
})
