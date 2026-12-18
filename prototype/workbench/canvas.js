// Canvas-only scene. File identities stay in the workbench directory model.
const scene=[
 {x:0,y:39,w:498,h:359,items:[[16,16,302,185],[336,16,146,76],[336,125,146,76],[16,238,146,81],[176,238,146,81],[336,238,146,81]]},
 {x:550,y:167,w:214,h:361,items:[[16,16,182,135],[16,192,182,128]]},
 {x:85,y:475,w:370,h:192,items:[[16,16,169,135],[208,16,146,135]]}
]
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v))
let hand=false,space=false,animation=0,wheelTarget=0,frame=0,miniFrame,gesturePad=0
const touches=new Map()
let pinch=null
function buildScene(){
 map.innerHTML=folders.map(g=>'<section class="group" style="--hue:'+g.hue+'"><div class="grouphead"><button data-dir="'+g.name+'" title="聚焦目录">'+svg('folder')+g.name+' <small>'+g.files.length+' 项</small></button><span class="handle" title="拖动整个目录">'+svg('grip-vertical')+'</span><span class="stretch"></span><button title="文件夹菜单" data-group="'+g.name+'">'+svg('ellipsis')+'</button></div>'+g.files.map(tile).join('')+'</section>').join('')
 folders.forEach((g,i)=>{
  g.el=map.children[i]
  g.nodes=[...g.el.querySelectorAll('.node')]
  resetLayout(g.name)
 })
 const rows=[['视频','评论内容','话题'],['湖畔的清晨','从停车场要走多久？','路线'],['雾中穿行','这条路适合新手吗？','路线'],['追一场日落','下山要带头灯吗？','装备'],['雪线之上','背包的容量多大？','装备'],['秋日山径','几月去颜色最好？','时间']]
 const table=folders[1].nodes[0].querySelector('.preview')
 table.insertAdjacentHTML('beforeend','<table class="fine">'+rows.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</table>')
 const chart=folders[1].nodes[1].querySelector('.preview')
 chart.insertAdjacentHTML('beforeend','<div class="fine chart">'+[['路线',486],['装备',328],['时间',283],['其他',189]].map(([label,value])=>'<div>'+label+'<span><b style="width:'+value/4.86+'%"></b></span>'+value+'</div>').join('')+'</div>')
 const page=folders[2].nodes[0].querySelector('.preview')
 page.insertAdjacentHTML('beforeend','<div class="fine notes"><b>01　第一次徒步，怎么选路线？</b><br>交通、爬升和返程安排<br><b>02　周末轻装出发，带什么？</b><br>背包里的必备装备<br><b>03　怎样赶上山顶日出？</b><br>从日出时间倒推出发时间</div>')
 renderPaintings()
}
function resetLayout(name){
 const i=folders.findIndex(g=>g.name===name),g=folders[i],s=scene[i]
 Object.assign(g,{x:s.x,y:s.y,w:s.w,h:s.h})
 Object.assign(g.el.style,{left:g.x+'px',top:g.y+'px',width:g.w+'px',height:g.h+'px'})
 g.nodes.forEach((n,j)=>{
  const [x,y,w,h]=s.items[j]
  Object.assign(n.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px',zIndex:''})
 })
 if(miniFrame)locate()
}
function bounds(group){
 const list=group?[group]:folders
 const left=Math.min(...list.map(g=>g.x)),right=Math.max(...list.map(g=>g.x+g.w))
 const top=Math.min(...list.map(g=>g.y-39)),bottom=Math.max(...list.map(g=>g.y+g.h))
 return {x:(left+right)/2,y:(top+bottom)/2,w:right-left,h:bottom-top}
}
function measure(){
 const w=vp.clientWidth,h=vp.clientHeight
 base=Math.min((w-64)/764,(h-139)/667,1.5)
 base=Math.max(.13,base)
 return {w,h,cx:w/2,cy:(h-67)/2}
}
function targetFor(name){
 const {w,h}=measure(),box=bounds(folders.find(g=>g.name===name))
 const zoom=Math.min((w-64)/box.w,(h-139)/box.h)/base
 return {x:box.x,y:box.y,z:clamp(name?zoom:Math.min(1,zoom),.04,9)}
}
function context(c,w,h){
 const dpr=Math.min(2,window.devicePixelRatio||1)
 if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){
  c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)
  c.style.width=w+'px';c.style.height=h+'px'
 }
 const ctx=c.getContext('2d')
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);return ctx
}
const dots=$('#dots'),mini=$('#mini canvas')
function drawGrid(w,h,x,y){
 const ctx=context(dots,w,h)
 const step=21*2**(Math.log2(scale)-Math.floor(Math.log2(scale)))
 ctx.fillStyle='#a5b2c2'
 for(const k of [1,2]){
  const d=step/k
  ctx.globalAlpha=k===1 ? .68 : .68*(step/21-1)
  ctx.beginPath()
  for(let i=x%d;i<w;i+=d)for(let j=y%d;j<h;j+=d){
   ctx.moveTo(i+.87,j);ctx.arc(i,j,.87,0,Math.PI*2)
  }
  ctx.fill()
 }
 ctx.globalAlpha=1
}
function drawMini(w,h){
 if(!mini.offsetParent)return
 const ctx=context(mini,119,85),b=bounds()
 const z=Math.min(99/b.w,66/b.h)
 const x=59.5-b.x*z,y=42.5-b.y*z
 miniFrame={x,y,z}
 for(const g of folders){
  ctx.fillStyle=g.hue+'38'
  ctx.beginPath();ctx.roundRect(x+g.x*z,y+g.y*z,g.w*z,g.h*z,3);ctx.fill()
  ctx.fillStyle=g.hue+'9d'
  for(const n of g.nodes)ctx.fillRect(x+(g.x+parseFloat(n.style.left))*z,y+(g.y+parseFloat(n.style.top))*z,parseFloat(n.style.width)*z,parseFloat(n.style.height)*z)
 }
 const W=Math.min(112,w/scale*z),H=Math.min(78,h/scale*z)
 ctx.strokeStyle='#4582e2';ctx.fillStyle='#3372ff08';ctx.lineWidth=1.2
 ctx.beginPath()
 ctx.roundRect(clamp(x+camera.x*z-W/2,3,116-W),clamp(y+camera.y*z-H/2,3,82-H),W,H,4)
 ctx.fill();ctx.stroke()
}
function locate(){
 if(!vp.clientWidth||!camera)return
 const {w,h,cx,cy}=measure()
 scale=base*camera.z
 const x=cx-camera.x*scale,y=cy-camera.y*scale
 map.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')'
 map.style.setProperty('--detail',clamp((scale-.52)*5,0,1))
 map.style.setProperty('--font',clamp(12/scale,7,17)+'px')
 map.style.setProperty('--title',clamp(14/scale,8,32)+'px')
 map.style.setProperty('--icon',clamp(17/scale,10,38)+'px')
 map.classList.toggle('far',scale<.65)
 map.style.setProperty('--fine',clamp((scale-1.15)*3.7,0,1))
 $('#zoom [data-action=fit]').textContent=Math.round(camera.z*100)+'%'
 drawGrid(w,h,x,y);drawMini(w,h)
}
function requestDraw(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;locate()})}
function interrupt(){cancelAnimationFrame(animation);wheelTarget=animation=0}
function fly(to){
 interrupt()
 if(vp.hidden||!vp.clientWidth||reduced.matches){camera={...to};locate();return}
 const start=performance.now(),from={...camera}
 function tick(now){
  const t=clamp((now-start)/340,0,1),e=t*t*(3-2*t),z=from.z*(to.z/from.z)**e
  const p=Math.abs(from.z-to.z)<.0001?e:(1/z-1/from.z)/(1/to.z-1/from.z)
  camera={x:from.x+(to.x-from.x)*p,y:from.y+(to.y-from.y)*p,z}
  if(t===1)camera={...to}
  locate()
  animation=t<1?requestAnimationFrame(tick):0
 }
 animation=requestAnimationFrame(tick)
}
function chooseDir(name,record=true){
 if(record){before.push({dir,camera:{...camera}});after=[]}
 dir=name
 if(vp.hidden){vp.hidden=false;$('#alternative').hidden=true}
 const to=targetFor(dir)
 renderDir();fly(to)
}
function zoom(f,x=vp.clientWidth/2,y=(vp.clientHeight-67)/2,immediate=false){
 const target=clamp((wheelTarget||camera.z)*f,.04,9)
 interrupt();wheelTarget=target
 const {cx,cy}=measure(),anchorX=camera.x+(x-cx)/(camera.z*base),anchorY=camera.y+(y-cy)/(camera.z*base)
 let last=performance.now()-10
 function tick(now){
  const k=immediate||reduced.matches?1:1-Math.exp(-clamp(now-last,4,50)/52)
  last=now
  camera.z*=Math.exp(Math.log(target/camera.z)*k)
  if(Math.abs(camera.z-target)<.0008)camera.z=target
  camera.x=anchorX-(x-cx)/(base*camera.z);camera.y=anchorY-(y-cy)/(base*camera.z)
  if(immediate)requestDraw();else locate()
  if(camera.z!==target)animation=requestAnimationFrame(tick)
  else wheelTarget=animation=0
 }
 if(immediate)tick(last+10);else animation=requestAnimationFrame(tick)
}
function setHand(enabled){
 hand=enabled;vp.classList.toggle('hand',hand||space)
 for(const tool of ['pick','hand'])$('[data-action='+tool+']').setAttribute('aria-pressed',String(hand===(tool==='hand')))
 $('#placement button').innerHTML=(hand?'平移画布':'自由摆放')+svg('chevron-down')
}
vp.addEventListener('wheel',e=>{
 e.preventDefault()
 const r=vp.getBoundingClientRect(),t=performance.now()
 if(!e.ctrlKey&&(e.deltaX||(!Number.isInteger(e.deltaY)||Math.abs(e.deltaY)<38&&e.wheelDeltaY%120!==0)))gesturePad=t+240
 if(t<gesturePad&&!e.ctrlKey&&!e.metaKey){
  interrupt();camera.x+=e.deltaX/scale;camera.y+=e.deltaY/scale;requestDraw()
 }else zoom(Math.exp(-e.deltaY*(e.ctrlKey ? .01 : e.deltaMode ? .034 : .0025)),e.clientX-r.left,e.clientY-r.top,e.ctrlKey)
},{passive:false})
function pair(){
 const [[x,y],[u,v]]=touches.values(),r=vp.getBoundingClientRect()
 return [(x+u)/2-r.left,(y+v)/2-r.top,Math.hypot(x-u,y-v)]
}
vp.onpointerdown=e=>{
 if(e.button>1||e.target.closest('.floating,#placement')||(!space&&!hand&&e.target.closest('button')))return
 interrupt()
 touches.set(e.pointerId,[e.clientX,e.clientY])
 const pan=hand||space||e.button===1
 const n=!pan&&e.target.closest('.node')
 const g=!pan&&e.target.closest('.grouphead')?folders.find(g=>g.el.contains(e.target)):null
 const item=n||g?.el
 ;(item||vp).setPointerCapture(e.pointerId)
 if(touches.size>1){drag=null;pinch=pair();return}
 drag={item,g,x:e.clientX,y:e.clientY,ox:item?parseFloat(item.style.left):camera.x,oy:item?parseFloat(item.style.top):camera.y}
 if(!pan){
  all('#map .node').forEach(el=>el.classList.toggle('active',n===el));selected=n?.dataset.file||''
 }
}
vp.onpointermove=e=>{
 if(!touches.has(e.pointerId))return
 touches.set(e.pointerId,[e.clientX,e.clientY])
 if(pinch&&touches.size>=2){
  const p=pair()
  camera.x-=(p[0]-pinch[0])/(camera.z*base);camera.y-=(p[1]-pinch[1])/(camera.z*base)
  zoom(p[2]/Math.max(1,pinch[2]),p[0],p[1],true);pinch=p;return
 }
 if(!drag)return
 const {item,g,ox,oy}=drag,dx=(e.clientX-drag.x)/scale,dy=(e.clientY-drag.y)/scale
 if(Math.hypot(dx,dy)*scale<3&&!drag.moved)return
 vp.classList.add('dragging');drag.moved=true
 if(item){
  let x=ox+dx,y=oy+dy
  if(g){g.x=x;g.y=y;folders.forEach(f=>f.el.style.zIndex=f===g?'2':'')}
  else{
   const box=item.parentElement
   x=clamp(x,3,box.offsetWidth-item.offsetWidth-3);y=clamp(y,3,box.offsetHeight-item.offsetHeight-26)
   for(const node of box.querySelectorAll('.node'))node.style.zIndex=node===item?'2':''
  }
  item.style.left=x+'px';item.style.top=y+'px'
 }else{camera.x=ox-dx;camera.y=oy-dy}
 requestDraw()
}
vp.onpointerup=vp.onpointercancel=e=>{
 touches.delete(e.pointerId);drag=null;pinch=null;vp.classList.remove('dragging')
}
vp.ondblclick=e=>{
 const n=e.target.closest('.node')
 if(n&&!space&&!hand)openTab(n.dataset.file)
 else if(!e.target.closest('button,.floating,.grouphead'))chooseDir('')
}
window.addEventListener('keydown',e=>{
 if(e.code!=='Space'||e.target.closest('textarea,input')||active!==home||mode!=='canvas')return
 e.preventDefault();space=true;vp.classList.add('hand')
})
function release(){space=false;vp.classList.toggle('hand',hand)}
window.addEventListener('keyup',e=>{if(e.code==='Space')release()})
window.addEventListener('blur',release)
function recenter(e){
 if(!miniFrame)return
 const r=mini.getBoundingClientRect()
 camera.x=(e.clientX-r.left-miniFrame.x)/miniFrame.z
 camera.y=(e.clientY-r.top-miniFrame.y)/miniFrame.z
 requestDraw()
}
mini.onpointerdown=e=>{interrupt();mini.setPointerCapture(e.pointerId);recenter(e)}
mini.onpointermove=e=>{if(mini.hasPointerCapture(e.pointerId))recenter(e)}
buildScene()
camera=targetFor('')
new ResizeObserver(requestDraw).observe(vp)
openTab(home)
