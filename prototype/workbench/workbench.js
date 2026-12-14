const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)]
const svg=name=>'<svg class="'+name+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>'
const markup=s=>s.replace(/@([a-z0-9-]+)/g,(_,name)=>svg(name))
$('#workbench').innerHTML=markup($('#workbench').innerHTML)
const main=$('#workbench'),historyPanel=$('#history'),initialChat=historyPanel.innerHTML
const projects=[
 ['山野来信',['视频评论分析','刚刚'],['户外博主选题库','昨天'],['整理拍摄素材','周三']],
 ['北境影集',['短片脚本与分镜','周二'],['海报设计方向','周一']],
 ['画布开发',['目录视图交互','12/04'],['文件预览优化','12/02']]
]
$('#tree').innerHTML=projects.map(([p,...threads],i)=>'<button class="project">'+svg('folder-closed')+p+svg('chevron-down')+'</button><div>'+threads.map(([title,date],j)=>'<button class="thread '+(!i&&!j?'active':'')+'"><span>'+title+'</span><time>'+date+'</time></button>').join('')+'</div>').join('')
const clips=['湖畔的清晨','雾中穿行','追一场日落','雪线之上','秋日山径','星空下露营'].map(s=>s+'.mp4')
const times=['03:42','05:18','04:26','06:12','03:54','08:15']
const folders=[
 {name:'视频样本',files:clips,hue:'#5595ed'},
 {name:'评论数据',files:['评论明细.csv','话题分布.csv'],hue:'#3aae8a'},
 {name:'内容策划',files:['选题建议.md','拍摄手册.pdf'],hue:'#e8a142'}
]
const modes=[['canvas','画布','scan'],['grid','网格','layout-grid'],['list','列表','list'],['gallery','图片墙','images']]
const paintings=[1,5,3,2,6,8].map(k=>{const c=document.createElement('canvas');paintLandscape(c,k);return c})
function renderPaintings(){all('canvas[data-id]').forEach(c=>{if(c.width===800)return;c.width=800;c.height=438;c.getContext('2d').drawImage(paintings[+c.dataset.id],0,0)})}
function tile(name){
 const i=clips.indexOf(name)
 let html
 if(i>=0)html='<div class="art"><canvas data-id="'+i+'"></canvas><span class="duration">'+svg('play')+times[i]+'</span></div>'
 else if(name==='拍摄手册.pdf') html='<div class="art cover"><strong>FIELD<br>NOTES.</strong><div class="hills"></div></div>'
 else if(name==='选题建议.md')html='<div class="art preview"><strong>选题建议</strong>'+[68,92,85,49,0,56,90,80].map((a,i)=>'<div class="lines" style="width:'+a+'%;background:'+(i%5===0?'#7394ba':'#dde1e7')+'"></div>').join('')+'</div>'
 else if(name==='话题分布.csv')html='<div class="art preview"><strong>话题分布</strong><div class="bars">'+[60,38,76,48,62,100,80,42,29,54].map(a=>'<b style="height:'+a+'%"></b>').join('')+'</div></div>'
 else html='<div class="art preview"><strong>评论明细</strong>'+('<div class="tinyrow"><b></b><b></b><b></b></div>').repeat(6)+'</div>'
 return '<div class="node" data-file="'+name+'">'+html+'<label>'+name+'</label></div>'
}
const map=$('#map'),vp=$('#viewport'),reader=$('#reader')
const home='山野来信',web='浏览器',csv='评论明细.csv',report='选题建议.md'
let tabs=[home,web,csv],active=home,mode='canvas',dir='',before=[],after=[],camera=null,selected='',drag,scale=1,base=1,timer
const fileIcon=n=>n===home?'folder':n===web?'globe':n.endsWith('.csv')?'sheet':n.endsWith('.mp4')?'film':'file-text'
function toast(msg){$('#toast').textContent=msg;$('#toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('#toast').hidden=true,2200)}
function renderTabs(){
 $('#tabs').innerHTML=tabs.map(n=>'<div class="tab '+(active===n?'active':'')+'" data-open="'+n+'">'+svg(fileIcon(n))+n+(n===home?'':'<button title="关闭标签" data-close="'+n+'">'+svg('x')+'</button>')+'</div>').join('')
 $('.tab.active').scrollIntoView({inline:'nearest',block:'nearest'})
}
function openTab(name){
 main.classList.remove('right-off')
 active=name;if(!tabs.includes(name))tabs.push(name)
 renderTabs()
 $('#directory').hidden=name!==home;reader.hidden=name===home
 if(name===home){renderDir();return}
 let title='<h2>'+name+'</h2>',html=''
 if(name===web){
 html='<div class="row" style="background:#f3f5f7;padding:10px;border-radius:12px;gap:9px">'+svg('globe')+' <span>山野来信 / 主页</span><span class="stretch"></span>网页示例</div><h2>山野来信</h2><p>记录徒步、露营和沿途的风景。</p><div class="grid gallery">'+clips.map(tile).join('')+'</div>'
 }else if(name===csv||name==='话题分布.csv'){
 let rows=name===csv?[['视频','评论内容','话题'],['湖畔的清晨','从停车场走到湖边要多久？','路线'],['雾中穿行','这条路线适合新手吗？','路线'],['追一场日落','下山要准备头灯吗？','装备'],['雪线之上','想知道背包的容量。','装备'],['秋日山径','几月份去颜色最好？','时间'],['星空下露营','营地可以直接开车到吗？','路线']]:[['话题','条数'],['路线',486],['装备',328],['时间',283],['其他',189]]
 html=title+'<p>山野来信 / 评论数据　·　示例数据节选</p><table>'+rows.map((r,i)=>'<tr>'+r.map(v=>i?'<td>'+v+'</td>':'<th>'+v+'</th>').join('')+'</tr>').join('')+'</table>'
 }else if(name===report)html=title+'<article>'+new DOMParser().parseFromString(initialChat,'text/html').querySelector('article').innerHTML+'</article>'
 else if(clips.includes(name))html=title+'<div class="hero"><canvas data-id="'+clips.indexOf(name)+'"></canvas></div><p>封面预览 · '+times[clips.indexOf(name)]+'</p>'
 else html=title+'<div class="cover art" style="height:340px;width:250px;padding:24px"><strong style="font-size:54px">FIELD<br>NOTES.</strong><div class="hills"></div></div>'
 reader.innerHTML=html;reader.scrollTop=0;renderPaintings()
}
function renderDir(){
 $('#views').innerHTML=modes.map(([key,label,icon])=>'<button data-mode="'+key+'" title="'+label+'" class="'+(key===mode?'current':'')+'">'+svg(icon)+'<span>'+label+'</span></button>').join('')
 $('#path').innerHTML='<button data-action="project">博主调研</button>'+svg('chevron-right')+'<button data-dir="">'+home+'</button>'+(dir?svg('chevron-right')+'<button data-dir="'+dir+'">'+dir+'</button>':'')
 $('[data-action=back]').disabled=!before.length;$('[data-action=next]').disabled=!after.length
 const alt=$('#alternative')
 vp.hidden=mode!=='canvas';alt.hidden=!vp.hidden
 if(!vp.hidden)locate()
 else{
 let group=folders.find(g=>g.name===dir)
 let items=group?group.files:folders.map(g=>g.name)
 if(mode==='gallery'&&!group)items=clips
 alt.className=mode==='list'?'':'grid'+(mode==='gallery'?' gallery':'')
 alt.innerHTML=items.map(n=>{
 const g=folders.find(g=>g.name===n)
 if(mode==='list')return '<button class="fileline" '+(g?'data-dir':'data-open')+'="'+n+'">'+svg(g?'folder':fileIcon(n))+n+'<small>'+(g?g.files.length+' 项':n.split('.').pop().toUpperCase())+'</small></button>'
 return g?'<div class="node" data-dir="'+n+'"><div class="foldertile">'+svg('folder')+'</div><label>'+n+'</label></div>':tile(n)
 }).join('')
 }
 renderPaintings()
}
function menu(button,items,search=false){
 const el=$('#menu');el.innerHTML=search?'<input placeholder="搜索会话">':''
 for(const [text,fn] of items){const b=document.createElement('button');b.textContent=text;b.onclick=()=>{el.hidden=true;fn()};el.append(b)}
 el.hidden=false;const r=button.getBoundingClientRect()
 el.style.left=Math.max(8,Math.min(innerWidth-el.offsetWidth-10,r.left))+'px'
 el.style.top=(r.bottom+el.offsetHeight<innerHeight-5?r.bottom+5:r.top-el.offsetHeight-5)+'px'
 if(search){let input=el.firstChild;input.focus();input.oninput=()=>{all('#menu button').forEach(b=>b.hidden=!b.textContent.includes(input.value))}}
}
function pickThread(b){
 all('.thread').forEach(t=>t.classList.toggle('active',t===b))
 $('#subject').textContent=b?b.firstChild.textContent:'新建会话'
 historyPanel.innerHTML=b===all('.thread')[0]?initialChat:'<h3>'+$('#subject').textContent+'</h3><p>这是界面原型，尚未连接真实会话。</p>'
 historyPanel.scrollTop=0
}
function action(k,b){
 if(k==='sidebar')main.classList.toggle(innerWidth<=980?'drawer':'left-off')
 if(k==='workspace')main.classList.toggle('right-off')
 if(k==='expand')b.innerHTML=svg(main.classList.toggle('wide')?'minimize-2':'maximize-2')
 if(k==='minus'||k==='plus')zoom(k==='plus'?1.25:.8)
 if(k==='fit')chooseDir('')
 if(k==='pick'||k==='hand')setHand(k==='hand')
 if(k==='next'||k==='back'){
 let [a,d]=k==='next'?[after,before]:[before,after]
 if(!a.length)return
 d.push({dir,camera:{...camera}});const last=a.pop();dir=last.dir;fly(last.camera);renderDir()
 }
 if(k==='activity')$('#log').hidden=!$('#log').hidden
 if(k==='new')pickThread(null)
 if(['threads','search'].includes(k))menu(b,all('.thread').map(t=>[t.firstChild.textContent,()=>pickThread(t)]),k==='search')
 if(k==='model')menu(b,['Codex','Claude Code'].map(n=>[n,()=>b.innerHTML=n+svg('chevron-down')]))
 if(k==='add')menu(b,[home,web,csv,report].map(n=>[n,()=>openTab(n)]))
 if(k==='copy')navigator.clipboard?.writeText($('article').innerText).then(()=>toast('已复制回答')).catch(()=>toast('请手动复制文字'))
 if(k==='like'||k==='dislike')toast('反馈示例 · 未提交')
 if(k==='place')menu(b,[['自由摆放 · 只调整布局',()=>setHand(false)],['平移画布',()=>setHand(true)],['移动文件 · 原型中已停用',()=>toast('原型不操作真实磁盘')]])
 if(k==='dirMenu'||k==='project')menu(b,[['山野来信',()=>{openTab(home);chooseDir('')}],...folders.map(g=>[g.name,()=>{openTab(home);chooseDir(g.name)}])])
 if(k==='attach')menu(b,[selected,csv,report].filter(Boolean).map(n=>[n,()=>{$('textarea').value+='「'+n+'」';$('textarea').focus()}]))
 if(['settings','local','send','more'].includes(k))toast('原型演示 · 未连接本地服务')
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button,[data-open],[data-dir],.node')
 if(e.target.closest('#menu'))return
 $('#menu').hidden=true
 if(!b)return
 const a=b.dataset
 if(a.close){tabs=tabs.filter(n=>n!==a.close);if(active===a.close)openTab(home);else renderTabs()}
 else if(a.open)openTab(a.open)
 else if(a.mode){mode=a.mode;renderDir()}
 else if(a.dir!==undefined)chooseDir(a.dir)
 else if(a.group)menu(b,[['进入'+a.group,()=>chooseDir(a.group)],['恢复初始排布',()=>{resetLayout(a.group)}]])
 else if(a.file&&!vp.contains(b))openTab(a.file)
 else if(b.classList.contains('project')){const n=b.nextElementSibling;n.hidden=!n.hidden;b.lastChild.outerHTML=svg(n.hidden?'chevron-right':'chevron-down')}
 else if(b.classList.contains('thread'))pickThread(b)
 else if(a.action)action(a.action,b)
})
document.onkeydown=e=>{
 if(e.key==='Escape'){
 if(!$('#menu').hidden)$('#menu').hidden=true
 else if(active!==home)openTab(home)
 else if(dir)chooseDir('')
 else if(main.classList.contains('wide'))$('[data-action=expand]').click()
 }
 if(e.target.matches('textarea,input'))return
 if(e.key==='Enter'&&selected&&active===home)openTab(selected)
 if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();$('[data-action=search]').click()}
}
