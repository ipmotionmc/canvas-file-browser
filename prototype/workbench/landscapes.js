function paintLandscape(c,k){
 const g=c.getContext("2d"), W=c.width=800, H=c.height=438
 let seed=111+k*89
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 function grad(a,b,y=0,e=H){let l=g.createLinearGradient(0,y,0,e);l.addColorStop(0,a);l.addColorStop(1,b);return l}
 function rect(color,x=0,y=0,w=W,h=H){g.fillStyle=color;g.fillRect(x,y,w,h)}
 function text(s,x,y,size,color,weight=500,font='Helvetica Neue,Arial,sans-serif'){g.fillStyle=color;g.font=weight+' '+size+'px '+font;g.fillText(s,x,y)}
 function dot(x,y,r,color){g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill()}
 function poly(points,color){g.fillStyle=color;g.beginPath();points.forEach(([x,y])=>g.lineTo(x,y));g.fill()}
 function scenery(i){
 const colors=[
 ['#395465','#e7c7a0','#6c8586','#132b32'],
 ['#668e9e','#ffe3bb','#7b96a0','#092931'],
 ['#28516e','#c3d5db','#7390a2','#192b40'],
 ['#c76a56','#ffcca0','#be644a','#3e2730'],
 ['#8da19c','#dce0cb','#7b9287','#132d2c'],
 ['#335458','#b4c4a8','#547168','#0c2123'],
 ['#e0ac73','#fce4b6','#a0866a','#363829'],
 ['#6f94ab','#f3d7b5','#6f8492','#21343d'],
 ['#101c4b','#8683b5','#3e5474','#0a1936']
 ][i]
 const [sky,light,mist,deep]=colors,water=i===1||i===8||i===0,level=Math.floor(H*.684)
 rect(grad(sky,light,0,H*.49))
 let sunX=W*(i===1?.65:i===3?.38:i===8?.25:.68),sunY=H*(i===3?.27:i===8?.18:.34)
 if(i===8)for(let q=0;q<390;q++)dot(rand()*W,rand()*H*.39,rand()*1.3,'#ffffffbd')
 if(i!==2&&i!==5){
 const halo=g.createRadialGradient(sunX,sunY,0,sunX,sunY,.35*W)
 halo.addColorStop(0,'#fff4ceab');halo.addColorStop(1,'#fff5be00');rect(halo)
 dot(sunX,sunY,H*(i===3?.088:.041),'#fff7dc')
 }
 for(let j=0;j<250;j++){
 let x=rand()*W,y=(.1+rand()*.37)*H
 rect('#fffce411',x,y,W*.12*rand(),rand()*H*.003)
 }
 function tree(x,y,h,col){
 rect(col,x-h*.012,y-h,h*.026,h)
 for(let t=0;t<9;t++){
 const r=h*(t+2)*(.009+.006*rand()),b=y-h+h*t*.09
 poly([[x,b],[x-r,b+h*.196],[x,b+h*.154],[x+r,b+h*.195]],col)
 }
 }
 function ridge(ys,a,col,base,trees,snow){
 let map=new Float32Array(W+1)
 function split(x,y,xx,yy,amp){
 if(xx-x<2){map[x]=y;map[xx]=yy;return}
 const m=(x+xx)>>1,v=(y+yy)/2+(rand()-.5)*amp
 split(x,y,m,v,amp*.59);split(m,v,xx,yy,amp*.59)
 }
 for(let p=1;p<ys.length;p++)split(Math.round((p-1)*W/(ys.length-1)),H*ys[p-1],Math.round(p*W/(ys.length-1)),H*ys[p],a*H)
 g.fillStyle=grad(col,base,Math.min(...ys)*H,.75*H)
 g.beginPath();g.moveTo(0,H);for(let x=0;x<W;x++)g.lineTo(x,map[x]);g.lineTo(W,H);g.fill()
 if(snow){
 for(let x=0;x<W;x++){
 const y=map[x],slope=map[Math.min(W,x+8)]-y
 const len=H*Math.max(0,(i===2?.58:.45)-y/H)*(.11+rand()*.81)
 poly([[x,y],[x+3,y+1],[x-len*(.21+.6*rand()),y+len]],slope<0?'#fff4e581':'#d7e8ef34')
 }
 }
 if(trees)for(let x=0;x<W;x+=2)tree(x,map[x]+6,H*trees*(.14+rand()**2),col)
 }
 if(i===2){
 ridge([.46,.42,.31,.4,.29,.34,.3,.41,.31,.45],.1,'#93a7b2','#d5dfe4')
 ridge([.59,.47,.41,.35,.25,.22,.105,.27,.33,.49,.59],.113,'#2e4760','#aabdc9',0,true)
 ridge([.73,.65,.62,.69,.57,.61,.48],.078,'#213c50','#728b98',.015)
 }else{
 ridge([.41,.33,.36,.24,.37,.29,.42,.35,.43,.37,.3,.4,.28,.31],.097,mist,light,0,i===1||i===8)
 ridge([.37,.44,.39,.47,.43,.51,.49,.42,.46,.38,.31],.072,mist,light)
 ridge([.33,.39,.46,.48,.56,.58,.52,.53,.48,.46,.41],.045,deep,mist,(i>3?.045:.016))
 rect(grad('#fff2cc00','#fff1d35c',H*.43,H*.61))
 }
 if(water){
 ridge([.42,.49,.56,.58,.64,.66,.63,.6,.57,.49,.43],.023,deep,deep,.057)
 g.save();g.translate(0,2*level);g.scale(1,-1);g.drawImage(c,0,0,W,level,0,0,W,level);g.restore()
 rect(grad('#1d434639','#0c3337af',level,H),0,level,W,H-level)
 for(let j=0;j<W*2;j++){
 const y=level+rand()*(H-level),x=rand()*W
 rect(rand()>.54?'#ffdfac32':'#052d3428',x,y,rand()*W*.036,rand()*1.8)
 }
 if(i===1){
 const x=W*.568,y=H*.766
 rect('#10242c99',x-W*.05,y+6,W*.1,3)
 poly([[x-W*.047,y-6],[x+W*.046,y-6],[x+W*.034,y+2],[x-W*.031,y+2]],'#9c3922')
 dot(x,y-24,5,'#202426');rect('#d35d21',x-6,y-20,12,14)
 poly([[x-6,y-17],[x-22,y+5],[x-3,y-15]],'#192832')
 }
 }else{
 ridge([.61,.72,.74,.66,.68,.54],.058,deep,mist,.062)
 ridge([.76,.79,.83,.78,.87,.82],.05,deep,deep,.12)
 }
 if(i===1||i===4||i===5||i===8){
 for(let p=0;p<52;p++){
 const l=rand(),x=(p%2?l*.139:1-l*.092)*W
 tree(x,H*1.04,H*(.08+rand()*.53)*(1-l*.8),'#0b2123')
 }
 }
 if(i===3||i===1)for(let b=0;b<5;b++){
 const x=W*(.19+.21*rand()),y=H*(.12+.11*rand()),r=H*.012
 poly([[x-r,y-3],[x,y],[x+r,y-4],[x,y+2]],'#172731ba')
 }
 }
 scenery(k)
 const pixels=g.getImageData(0,0,W,H),data=pixels.data
 for(let j=0;j<data.length;j+=4){let v=(rand()-.5)*16;data[j]+=v;data[j+1]+=v;data[j+2]+=v}
 g.putImageData(pixels,0,0)
}
