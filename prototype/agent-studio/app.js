/* FRAME prototype: ordinary files, multiple views, local-agent interaction. */
(() => {
  'use strict';
  const $ = (s, root = document) => window.directoryRuntime.query(s,root);
  const $$ = (s, root = document) => window.directoryRuntime.queryAll(s,root);
  const icon = name => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const headers = ['shot_id', 'description', 'camera', 'duration_seconds', 'reference_image', 'selected_video'];
  const defaults = [
    ['S001','雨夜，海边的小站只剩一盏灯。','远景 · 缓慢推进','5','../02_参考素材/海边车站.png',''],
    ['S002','她走进站台，攥紧手里的信。','中景 · 跟随','4','../02_参考素材/角色设定/女主角_定妆.png',''],
    ['S003','雨滴落在信封上，字迹慢慢晕开。','特写 · 固定机位','4','../02_参考素材/一封来信.png',''],
    ['S004','远处的灯光亮起，列车穿过雨幕。','远景 · 横向跟拍','6','../02_参考素材/末班列车.png',''],
    ['S005','她抬起头，终于露出一点笑容。','近景 · 缓慢推近','4','../02_参考素材/角色设定/女主角_定妆.png',''],
    ['S006','列车驶离。空站台上，雨还在下。','全景 · 缓慢拉远','7','../02_参考素材/海边车站.png','']
  ];
  const STORE = 'frame-studio-design-v1';
  let saved;
  try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch {}
  const state = {
    headers: saved?.headers || [...headers],
    rows: saved?.rows || structuredClone(defaults),
    filename: saved?.filename || '分镜.csv',
    selected: new Set([2,3]),
    view:'table', editing:false,
    outputs: saved?.outputs || [],
    groupPositions: saved?.layoutVersion === 3 ? saved.groupPositions || {} : {},
    nodePositions: saved?.layoutVersion === 3 ? saved.nodePositions || {} : {},
    hand:false, space:false, running:null, taskHistory:saved?.taskHistory || [], selectedImage:null, selectedArtifact:null, scriptSource:saved?.scriptSource || '',
    camera:{x:0,y:0,scale:1}, focusedGroup:null, navigationHistory:[], layoutUndo:[]
  };
  const stage = $('#stage'), world = $('#world');
  let toastTimer, transitionTimer, previewFrame, returnFocus, undoTimer, generatedCounter = 0;
  const imageNames = ['海边车站.png','女主角_定妆.png','一封来信.png','末班列车.png'];
  const imageLabels = ['海边车站 · 场景参考','女主角 · 角色参考','一封来信 · 道具参考','末班列车 · 场景参考'];
  const isStoryboard = () => state.headers.includes('shot_id') && state.headers.includes('description');
  const value = (row, field) => row[state.headers.indexOf(field)] || '';
  const selectedRows = () => [...state.selected].filter(i => state.rows[i]).sort((a,b) => a-b);
  const rowId = i => value(state.rows[i] || [], 'shot_id') || '第 ' + (i+1) + ' 行';
  const stillIndex = row => {
    const ref = value(row,'reference_image');
    return ref.includes('定妆') ? 1 : ref.includes('来信') ? 2 : ref.includes('列车') ? 3 : 0;
  };
  function notify(message) {
    $('#toast').textContent = message; $('#toast').classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3200);
  }
  function persist() {
    const data = {headers:state.headers,rows:state.rows,filename:state.filename,outputs:state.outputs,scriptSource:state.scriptSource,taskHistory:state.taskHistory,layoutVersion:3,groupPositions:state.groupPositions,nodePositions:state.nodePositions};
    try {localStorage.setItem(STORE,JSON.stringify(data));$('#save-status').innerHTML='<span class="tiny-dot"></span>演示更改已保存';}
    catch { $('#save-status').textContent='当前页面内保存'; }
  }
  function csvText() {
    const cell = s => /[",\r\n]/.test(String(s)) ? '"' + String(s).replace(/"/g,'""') + '"' : String(s);
    return [state.headers,...state.rows].map(row => row.map(cell).join(',')).join('\r\n');
  }
  function download(name, data, type) {
    const url = URL.createObjectURL(new Blob([data],{type}));
    const a = document.createElement('a');a.href=url;a.download=name;a.click();
    setTimeout(() => URL.revokeObjectURL(url),1500);
  }
  function setCamera(x,y,scale,animate=false) {
    state.camera={x,y,scale:Math.max(.25,Math.min(2.4,scale))};
    if(animate){world.classList.add('animating');clearTimeout(transitionTimer);transitionTimer=setTimeout(()=>world.classList.remove('animating'),400);}
    else world.classList.remove('animating');
    world.style.transform='translate('+x+'px,'+y+'px) scale('+state.camera.scale+')';
    $$('.zoom-readout').forEach(el=>el.textContent=Math.round(state.camera.scale*100)+'%');
    stage.style.backgroundSize=(20*state.camera.scale)+'px '+(20*state.camera.scale)+'px';
    stage.style.backgroundPosition=x+'px '+y+'px';
    updateMinimap();
    window.directoryRuntime.update();
  }
  function localRect(el) {
    return {x:parseFloat(el.style.left)||0,y:parseFloat(el.style.top)||0,width:el.offsetWidth,height:el.offsetHeight};
  }
  function union(rects) {
    const left=Math.min(...rects.map(r=>r.x)),top=Math.min(...rects.map(r=>r.y));
    const right=Math.max(...rects.map(r=>r.x+r.width)),bottom=Math.max(...rects.map(r=>r.y+r.height));
    return {x:left,y:top,width:right-left,height:bottom-top};
  }
  function parentGroup(group) { return group.parentElement?.closest('.folder-group'); }
  function groupPosition(group) {
    let x=0,y=0;
    for(let g=group;g;g=parentGroup(g)){x+=parseFloat(g.style.left)||0;y+=parseFloat(g.style.top)||0;}
    return {x,y};
  }
  function directoryBounds(group) {
    const nodes=$$('[data-node],.output-placeholder,.generating-card,.reference-note',group).filter(n=>n.closest('.folder-group')===group);
    const nested=$$('.folder-group',group).filter(g=>parentGroup(g)===group).map(g=>{
      const r=directoryBounds(g);return {...r,x:r.x+parseFloat(g.style.left),y:r.y+parseFloat(g.style.top)};
    });
    const title=$('.group-title',group);
    const r=union([{x:0,y:-39,width:title.offsetWidth,height:28},...nodes.map(n=>{
      const rect=localRect(n);
      if(n.classList.contains('reference-note')||n.classList.contains('output-placeholder')){rect.x=n.offsetLeft;rect.y=n.offsetTop;}
      return rect;
    }),...nested]);
    return {x:r.x-22,y:r.y-17,width:r.width+44,height:r.height+39};
  }
  function worldDirectoryBounds(group) {
    const r=directoryBounds(group),p=groupPosition(group);return {...r,x:r.x+p.x,y:r.y+p.y};
  }
  function sceneBounds() {
    return union([{x:48,y:20,width:420,height:95},...$$('.folder-group').filter(g=>!parentGroup(g)).map(worldDirectoryBounds)]);
  }
  function applyNodeLayout(root=document) {
    $$('[data-node]',root).forEach(n=>{
      const pos=state.nodePositions[n.dataset.node];
      n.style.left=(pos?.x??Number(n.dataset.x))+'px';
      n.style.top=(pos?.y??Number(n.dataset.y))+'px';
      n.title=n.closest('.folder-group').dataset.path+' / '+(n.id==='sheet-document'?state.filename:n.dataset.path);
    });
    refreshSpatialBounds();
  }
  function refreshSpatialBounds() {
    $$('.folder-group').forEach(g=>{
      const r=directoryBounds(g);
      g.style.setProperty('--area-x',r.x+'px');
      g.style.setProperty('--area-y',r.y+'px');
      g.style.setProperty('--area-width',r.width+'px');
      g.style.setProperty('--area-height',r.height+'px');
    });
    updateMinimap();
    window.directoryRuntime.refresh();
  }
  function updateMinimap() {
    const bounds=sceneBounds(),scale=Math.min(83/(bounds.width+60),55/(bounds.height+60));
    const ox=(99-bounds.width*scale)/2-bounds.x*scale,oy=(72-bounds.height*scale)/2-bounds.y*scale;
    $('#map-nodes').innerHTML=$$('[data-node]').map(n=>{
      const g=n.closest('.folder-group'),r=localRect(n),p=groupPosition(g);
      return '<span class="map-node '+g.dataset.group+'" style="left:'+((r.x+p.x)*scale+ox)+'px;top:'+((r.y+p.y)*scale+oy)+'px;width:'+Math.max(2,r.width*scale)+'px;height:'+Math.max(2,r.height*scale)+'px"></span>';
    }).join('');
    const c=state.camera,map=$('#map-viewport');
    const left=Math.max(2,Math.min(96,ox-c.x/c.scale*scale)),top=Math.max(2,Math.min(69,oy-c.y/c.scale*scale));
    map.style.left=left+'px';map.style.top=top+'px';
    map.style.width=Math.max(1,Math.min(97-left,stage.clientWidth/c.scale*scale))+'px';
    map.style.height=Math.max(1,Math.min(70-top,stage.clientHeight/c.scale*scale))+'px';
  }
  function fitAll(animate=true,remember=false) {
    if(remember&&state.focusedGroup)rememberView();
    state.focusedGroup=null;
    const r=sceneBounds();
    const scale=Math.min((stage.clientWidth-76)/(r.width+24),(stage.clientHeight-100)/(r.height+28),1.08);
    setCamera((stage.clientWidth-r.width*scale)/2-r.x*scale,22-r.y*scale,scale,animate);
    updateNavigation();
    $$('.nav-item').forEach(el=>el.classList.toggle('active',el.dataset.action==='overview'));
  }
  function focusRect(r) {
    const scale=Math.min((stage.clientWidth-70)/r.width,(stage.clientHeight-112)/r.height,1.45);
    setCamera((stage.clientWidth-r.width*scale)/2-r.x*scale,(stage.clientHeight-64-r.height*scale)/2-r.y*scale,scale,true);
  }
  function focusGroup(name,remember=true) {
    if(remember&&name!==state.focusedGroup)rememberView();
    state.focusedGroup=name;
    const group=$('#group-'+(name==='sheet'?'script':name));if(!group)return;
    const r=name==='sheet'?localRect($('#sheet-document')):directoryBounds(group);
    const p=groupPosition(group);
    focusRect({...r,x:r.x+p.x,y:r.y+p.y});
    updateNavigation();
  }
  function rememberView() {
    const entry={group:state.focusedGroup,camera:{...state.camera}};
    const last=state.navigationHistory.at(-1);
    if(last&&last.group===entry.group&&JSON.stringify(last.camera)===JSON.stringify(entry.camera))return;
    state.navigationHistory.push(entry);
    if(state.navigationHistory.length>24)state.navigationHistory.shift();
  }
  function updateNavigation() {
    const name=state.focusedGroup==='sheet'?'script':state.focusedGroup;
    const group=name?$('#group-'+name):null;
    const ancestors=[];for(let g=group;g;g=parentGroup(g))ancestors.unshift(g);
    $('#crumb-label').innerHTML=ancestors.length?ancestors.map(g=>'<button data-focus="'+g.dataset.group+'">'+esc($('.group-title strong',g).textContent)+'</button>').join('<span class="path-separator">/</span>'):'<span>项目目录</span>';
    $('[data-action="view-back"]').disabled=!state.navigationHistory.length;
    $$('.folder-group').forEach(g=>{g.classList.toggle('is-active',g===group);g.classList.toggle('is-ancestor',ancestors.includes(g)&&g!==group);});
  }
  function returnView() {
    const previous=state.navigationHistory.pop();if(!previous)return;
    state.focusedGroup=previous.group;
    const c=previous.camera;setCamera(c.x,c.y,c.scale,true);updateNavigation();
  }
  function zoomAt(factor, px=stage.clientWidth/2,py=stage.clientHeight/2) {
    const c=state.camera,s=Math.max(.25,Math.min(2.4,c.scale*factor));
    setCamera(px-(px-c.x)*s/c.scale,py-(py-c.y)*s/c.scale,s);
  }
  function renderTable() {
    $('#document-name').textContent=state.filename;$('#sheet-document').dataset.path=state.filename;
    $('#row-count').textContent=state.rows.length;
    $('.sheet-tools>span').innerHTML='<span class="tiny-dot"></span>'+(isStoryboard()?'分镜表 <span class="quiet">字段已识别</span>':'CSV 表格 <span class="quiet">普通文件</span>');
    $$('.segmented button').forEach(b=>{b.classList.toggle('active',b.dataset.view===state.view);b.disabled=b.dataset.view==='cards'&&!isStoryboard();});
    $('#sheet-content').classList.toggle('editing',state.editing);
    if(state.view==='raw') {
      $('#sheet-content').innerHTML='<pre class="raw-csv">'+esc(csvText())+'</pre>';
    } else if(state.view==='cards' && isStoryboard()) {
      $('#sheet-content').innerHTML='<div class="storyboard-cards">'+state.rows.map((r,i)=>
        '<button class="storyboard-card '+(state.selected.has(i)?'selected':'')+'" data-row-card="'+i+'"><div class="film-still still-'+stillIndex(r)+'"></div><div><b>'+esc(rowId(i))+'</b>'+esc(value(r,'description'))+'</div></button>'
      ).join('')+'</div>';
    } else if (isStoryboard()) {
      $('#sheet-content').innerHTML='<table class="csv-table"><thead><tr><th class="col-check"><input type="checkbox" class="row-check" id="select-all" aria-label="选择全部镜头" '+(state.selected.size===state.rows.length?'checked':'')+'></th><th class="col-id">镜头</th><th class="col-desc">画面描述</th><th class="col-camera">运镜</th><th class="col-duration">时长</th><th class="col-ref">参考图</th><th class="col-status">片段</th></tr></thead><tbody>'+
        state.rows.map((r,i)=>'<tr data-row="'+i+'" class="'+(state.selected.has(i)?'selected':'')+'"><td class="col-check"><input type="checkbox" class="row-check" data-select-row="'+i+'" aria-label="选择 '+esc(rowId(i))+'" '+(state.selected.has(i)?'checked':'')+'></td><td class="cell-id">'+esc(rowId(i))+'</td><td><div class="cell-description editable-cell" '+editAttributes(i,'description')+'>'+esc(value(r,'description'))+'</div></td><td><div class="cell-camera editable-cell" '+editAttributes(i,'camera')+'>'+esc(value(r,'camera'))+'</div></td><td><div class="cell-duration editable-cell" '+editAttributes(i,'duration_seconds')+'>'+esc(value(r,'duration_seconds'))+(state.editing?'':'s')+'</div></td><td><button class="cell-ref film-still still-'+stillIndex(r)+'" data-image="'+stillIndex(r)+'" aria-label="预览 '+esc(value(r,'reference_image'))+'"></button></td><td>'+statusCell(i)+'</td></tr>').join('')+'</tbody></table>';
    } else {
      $('#sheet-content').innerHTML='<table class="csv-table generic-table"><thead><tr><th class="col-check"></th>'+state.headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+
        state.rows.map((r,i)=>'<tr><td><input type="checkbox" class="row-check" data-select-row="'+i+'" aria-label="选择第 '+(i+1)+' 行" '+(state.selected.has(i)?'checked':'')+'></td>'+
        state.headers.map((h,j)=>'<td><div class="editable-cell" data-row-edit="'+i+'" data-col-edit="'+j+'" contenteditable="'+state.editing+'">'+esc(r[j]||'')+'</div></td>').join('')+'</tr>').join('')+'</tbody></table>';
    }
    updateSelection();
  }
  function editAttributes(i,key) {return 'data-row-edit="'+i+'" data-col-edit="'+state.headers.indexOf(key)+'" contenteditable="'+state.editing+'" spellcheck="false"';}
  function statusCell(i) {
    if(state.running?.indices.includes(i))return '<span class="status-label running">'+(state.running.kind==='video'?'生成中':'处理中')+'</span>';
    if(value(state.rows[i],'selected_video'))return '<span class="status-label ready">已就绪</span>';
    return '<span class="status-label">待生成</span>';
  }
  function updateSelection() {
    const ids=selectedRows().map(rowId);
    $('#sheet-document').classList.toggle('node-selected',ids.length>0&&state.selectedImage===null);
    $$('.asset-card[data-node]').forEach(n=>n.classList.toggle('node-selected',Number(n.dataset.image)===state.selectedImage));
    $('#selection-label').textContent=ids.length?'已选择 '+ids.join('、'):'点击复选框选择镜头';
    $('#selection-context').innerHTML=icon(state.selectedImage!==null?'image':'table')+'<span>'+esc(state.selectedImage!==null?imageNames[state.selectedImage]:state.filename)+' <b>'+esc(state.selectedImage!==null?'参考素材':ids.join(' · ')||'整个文件')+'</b></span><button data-action="clear-selection" aria-label="清除选择">×</button>';
    const button=$('.sheet-footer button');button.disabled=!ids.length||!isStoryboard()||!!state.running;
    const suggestion=$('.next-step>button');
    if(suggestion){suggestion.innerHTML=(ids.length?'制作选中的 '+ids.length+' 个镜头':'制作项目镜头')+' '+icon('arrow');suggestion.disabled=!isStoryboard()||!!state.running;}
    $$('#sheet-content tr[data-row]').forEach(row=>row.classList.toggle('selected',state.selected.has(Number(row.dataset.row))));
    $$('#sheet-content [data-select-row]').forEach(input=>input.checked=state.selected.has(Number(input.dataset.selectRow)));
    const selectAll=$('#select-all');if(selectAll)selectAll.checked=state.selected.size===state.rows.length;
    window.agentWorkspace?.updateContext();
  }
  function selectRow(index, additive=false) {
    state.selectedImage=null;state.selectedArtifact=null;
    if(additive){if(state.selected.has(index))state.selected.delete(index);else state.selected.add(index);}
    else state.selected=new Set([index]);
    renderTable();
  }
  function setView(view) {
    state.editing=false;$('#edit-sheet').innerHTML=icon('table')+'编辑内容';$('#edit-sheet').classList.remove('editing');
    state.view=view;renderTable();
  }
  function addUser(message) {
    const el=document.createElement('div');el.className='user-message';el.textContent=message;$('#messages').append(el);scrollMessages();
  }
  function addAssistant(html) {
    const el=document.createElement('div');el.className='assistant-message';
    el.innerHTML='<div class="message-author">'+icon('spark')+'<b>创作 Agent</b></div>'+html;$('#messages').append(el);scrollMessages();return el;
  }
  function scrollMessages() {$('#messages').scrollTop=$('#messages').scrollHeight;}
  function renderOutputs() {
    const outputs=state.outputs;
    $('#output-count').textContent=outputs.length+' 个演示片段';
    if(!outputs.length&&state.running?.kind!=='video')return;
    $('#output-content').innerHTML='<div class="output-grid">'+outputs.map((o,i)=>
      '<button class="video-card is-new spatial-node" data-node="output-'+esc(o.name)+'" data-path="'+esc(o.name)+'" data-x="'+((i%2)*286)+'" data-y="'+(Math.floor(i/2)*238+(i%2===1?35:0))+'" data-output="'+i+'"><div class="video-poster film-still still-'+o.still+'"><span class="play-circle">'+icon('play')+'</span><span>'+esc(o.duration)+'s</span></div><div class="video-meta"><strong>'+esc(o.name)+'</strong><span>演示片段 · '+esc(o.id)+' · v'+o.version+'</span></div></button>').join('')+
      (state.running?.kind==='video'?'<div class="generating-card" style="left:'+((outputs.length%2)*286)+'px;top:'+(Math.floor(outputs.length/2)*238+(outputs.length%2===1?35:0))+'px"><span class="spinner"></span><strong>镜头正在生成</strong><small>'+state.running.indices.map(rowId).join(' · ')+'</small></div>':'')+'</div>';
    applyNodeLayout($('#output-content'));
  }
  function startGeneration(prompt) { window.agentWorkspace.start('video',prompt); }
  function stopGeneration() { window.agentWorkspace?.stop(); }
  function resetSend() {
    $('#task-count').textContent='0';$('#send-button').classList.remove('stop');
    $('#send-button').innerHTML=icon('arrow');$('#send-button').setAttribute('aria-label','发送');
  }
  function resetEmptyOutput() {
    $('#output-count').textContent='0 个文件';
    $('#output-content').innerHTML='<div class="output-placeholder"><span class="placeholder-icon">'+icon('film')+'</span><strong>下一个镜头，从这里开始。</strong><p>选中分镜，让 Agent 生成片段。</p><button class="subtle-btn" data-action="generate">'+icon('spark')+'生成选中镜头</button></div>';
    refreshSpatialBounds();
  }
  function sendPrompt(prompt) { window.agentWorkspace.send(prompt); }
  function showModal(title,html) {
    cancelAnimationFrame(previewFrame);returnFocus=document.activeElement;
    $('#modal-title').innerHTML=title;$('#modal-content').innerHTML=html;
    if(!$('#modal').open)$('#modal').showModal();
  }
  function closeModal() {cancelAnimationFrame(previewFrame);$('#modal').close();returnFocus?.focus?.();}
  function showImage(index) {
    showModal(icon('image')+esc(imageNames[index]),'<div class="large-still film-still still-'+index+'"></div><p class="modal-subtitle">'+imageLabels[index]+' · AI 制作的虚构示例素材</p><div class="modal-actions"><button class="subtle-btn" data-action="close-modal">关闭</button><button class="primary-button" data-use-image="'+index+'">'+icon('plus')+'引用到对话</button></div>');
  }
  function showOutput(index) {
    const o=state.outputs[index];if(!o)return;
    showModal(icon('film')+esc(o.name),'<div class="preview-motion" id="motion-preview"><div class="large-still film-still still-'+o.still+'"></div><span class="preview-motion-label">图片动效预览 · 非生成视频</span></div><div class="preview-controls"><button data-action="toggle-play" id="preview-play" aria-label="暂停预览">Ⅱ</button><span id="preview-time">00:00</span><div class="progress-track"><span id="preview-progress"></span></div><span>00:'+String(o.duration).padStart(2,'0')+'</span></div><p class="modal-subtitle">交互演示：'+esc(o.id)+' 的片段回到本地项目。正式版本在这里播放实际视频文件。</p><div class="modal-actions"><button class="primary-button" data-use-output="'+index+'">'+icon('spark')+'让 Agent 修改这个片段</button></div>');
    const started=performance.now(),duration=(Number(o.duration)||4)*1000;
    let last=started,elapsed=0;
    const tick=now=>{if(!$('#modal').open||!$('#motion-preview'))return;const paused=$('#motion-preview').classList.contains('paused');if(!paused)elapsed+=now-last;last=now;const n=elapsed%duration;$('#preview-progress').style.width=n/duration*100+'%';$('#preview-time').textContent='00:'+String(Math.floor(n/1000)).padStart(2,'0');previewFrame=requestAnimationFrame(tick);};
    previewFrame=requestAnimationFrame(tick);
  }
  function showDocument(type) {
    if(type==='code'&&state.scriptSource){showModal(icon('code')+'compose.tsx','<pre class="modal-code">'+esc(state.scriptSource)+'</pre><p class="modal-subtitle">演示脚本，尚未运行或渲染。</p><div class="modal-actions"><button class="primary-button" data-agent-action="download-code">下载 TSX</button></div>');return;}
    if(type==='code')showModal(icon('code')+'compose.tsx','<pre class="modal-code">'+esc("import { AbsoluteFill, Sequence, Video } from 'remotion';\nimport { readCSV } from './lib/csv';\n\n// 示例制作脚本：读取选中的镜头与时长。\nconst shots = readCSV('./01_剧本与分镜/分镜.csv');\nconst fps = 24;\n\nexport const Film = () => {\n  let cursor = 0;\n  return (\n    <AbsoluteFill style={{ background: '#10151b' }}>\n      {shots.filter(shot => shot.selected_video).map(shot => {\n        const from = cursor;\n        const duration = Number(shot.duration_seconds) * fps;\n        cursor += duration;\n        return (\n          <Sequence key={shot.shot_id} from={from}\n            durationInFrames={duration}>\n            <Video src={shot.selected_video} />\n          </Sequence>\n        );\n      })}\n    </AbsoluteFill>\n  );\n};")+'</pre><p class="modal-subtitle">设计示意代码，仅供阅读。本原型不执行脚本。</p>');
    else showModal(icon('doc')+'故事.md','<article class="modal-document"><h2>最后一班列车</h2><p>一个雨夜，一封迟到的信。</p><p>她回到海边的小站时，雨已经下了一整天。站台尽头的灯忽明忽暗，广播里只剩沙沙的电流声。</p><p>信封在手心里被攥得发皱。她曾经以为，有些话永远也不用说出口。</p><p>远处，一束暖黄的灯光穿过雨幕。</p><p>“如果今晚能赶上最后一班列车……”</p><p>她抬起头，把信放进口袋。门打开了。</p><hr><p>时长：30 秒<br>风格：冷青色雨夜、暖色灯光、35mm 胶片质感<br>人物：一位穿米色雨衣的年轻女子<br>场景：海边小站、末班列车</p></article>');
  }
  function exportLayout() {
    const directories=$$('.folder-group').map(g=>({
      path:g.dataset.path,parent:parentGroup(g)?.dataset.path||null,x:parseFloat(g.style.left),y:parseFloat(g.style.top),
      files:$$('[data-node]',g).filter(n=>n.closest('.folder-group')===g).map(n=>({path:n.id==='sheet-document'?state.filename:n.dataset.path,...localRect(n)}))
    }));
    download('.canvas.json',JSON.stringify({version:3,project:'最后一班列车',directories,camera:state.camera},null,2),'application/json');
    notify('已导出目录和文件的位置。文件坐标相对于所属目录。');
  }
  function resetLayout() {
    const positions={script:[48,182],reference:[812,104],output:[134,838],code:[934,824],character:[304,208]};
    $$('.folder-group').forEach(g=>{const p=positions[g.dataset.group];g.style.left=p[0]+'px';g.style.top=p[1]+'px';});
    state.groupPositions={};state.nodePositions={};applyNodeLayout();persist();fitAll();
  }
  function showSettings() {
    showModal(icon('sliders')+'外观与布局','<div class="setting-row"><div><b>界面密度</b><small>比较宽松与紧凑的侧栏布局</small></div><button data-action="density">'+(document.body.classList.contains('compact')?'紧凑':'标准')+'</button></div><div class="setting-row"><div><b>专注画布</b><small>在 Agent 工作台与专注画布之间切换</small></div><button data-action="toggle-agent">'+(document.body.dataset.workspaceView==='canvas'?'显示 Agent':'专注画布')+'</button></div><div class="setting-row"><div><b>群组布局</b><small>容器内自由排布；拖动目录标题移动整组，放大后按需展开</small></div><button data-action="reset-layout">恢复默认</button></div><div class="setting-row"><div><b>重新体验</b><small>清除本原型的修改与模拟生成结果</small></div><button data-action="reset-demo">重置 Demo</button></div>');
  }
  function showHelp() {
    showModal('体验这个设计 Demo','<div class="help-grid"><div><strong>01 · 直接看文件</strong><p>CSV 就在画布中。切换表格、分镜、原文；点击“编辑内容”修改，再下载普通 CSV。</p></div><div><strong>02 · 用缩放探索</strong><p>滚轮缩放，拖动空白处平移。双击群组标题聚焦，点击底部适合画布返回全览。</p></div><div><strong>03 · 让 Agent 接着做</strong><p>勾选镜头后点击生成。模拟任务结束后，结果出现在下方，CSV 输出列同步更新。</p></div><div><strong>04 · 布局可以带走</strong><p>拖动文件自由摆放，拖动目录标题移动整组；导出布局 JSON。也可以导入自己的小型 CSV 体验表格。</p></div></div><p class="modal-subtitle">这是本地 HTML 原型。Agent 对话和视频生成均为模拟；表格编辑、CSV 导入导出、布局保存与缩放可以实际操作。</p>');
  }
  function showFileSearch() {
    showModal(icon('search')+'在目录画布中查找','<input id="canvas-file-search" class="canvas-file-search" placeholder="输入文件名或目录名…" aria-label="查找画布中的文件" autocomplete="off"><div class="canvas-file-matches" id="canvas-file-matches"></div>');
    renderFileMatches('');$('#canvas-file-search').focus();
  }
  function renderFileMatches(query) {
    const q=query.trim().toLowerCase();
    const files=$$('[data-node]').map(n=>({name:n.dataset.path,path:n.closest('.folder-group').dataset.path+'/'+n.dataset.path,target:n.closest('.folder-group').dataset.group}));
    const matches=q?files.filter(f=>f.path.toLowerCase().includes(q)):[];
    $('#canvas-file-matches').innerHTML=q?(matches.length?'<p class="modal-subtitle">'+matches.length+' 个匹配 · 点击在目录画布定位</p>'+matches.map(f=>'<button data-locate-path="'+esc(f.path)+'" data-target="'+f.target+'">'+icon('doc')+'<span><b>'+esc(f.name)+'</b><small>'+esc(f.path)+'</small></span>'+icon('chevron')+'</button>').join(''):'<p class="modal-subtitle">没有匹配的文件，换一个名称试试。</p>'):'<p class="modal-subtitle">按文件名或所属目录检索，结果直接定位到画布中的原位置。</p>';
  }
  function parseCSV(text) {
    text=text.replace(/^\uFEFF/,'');const result=[];let row=[],cell='',quoted=false;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else if(quoted){quoted=false;}else if(cell===''){quoted=true;}else{cell+=c;}}
      else if(c===','&&!quoted){row.push(cell);cell='';}
      else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);result.push(row);row=[];cell='';}
      else cell+=c;
    }
    if(quoted)throw new Error('有未闭合的引号，请检查 CSV。');
    if(cell!==''||row.length){row.push(cell);result.push(row);}
    while(result.length && result[result.length-1].every(v=>v===''))result.pop();
    if(!result.length)throw new Error('CSV 是空文件。');
    const columns=result[0].length;
    if(result.slice(1).some(r=>r.length!==columns))throw new Error('有数据行的列数与表头不同，请检查逗号和引号。');
    if(result[0].some((h,i,all)=>!h.trim()||all.indexOf(h)!==i))throw new Error('表头需要非空且不重复。');
    return result;
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.image!==undefined){showImage(Number(b.dataset.image));return;}
    if(b.dataset.output!==undefined){showOutput(Number(b.dataset.output));return;}
    if(b.dataset.useImage!==undefined){state.selectedImage=Number(b.dataset.useImage);state.selectedArtifact=null;closeModal();updateSelection();window.agentWorkspace?.home();$('#prompt-input').focus();notify('参考图已加入对话上下文。');return;}
    if(b.dataset.useOutput!==undefined){const o=state.outputs[Number(b.dataset.useOutput)];if(o){state.selectedArtifact={name:o.name,path:'03_生成片段/'+o.name,kind:'video',id:o.id};state.selectedImage=null;state.selected=new Set(state.rows.map((r,i)=>rowId(i)===o.id?i:-1).filter(i=>i>=0));closeModal();updateSelection();window.agentWorkspace.home();$('#prompt-input').focus();}return;}
    if(b.dataset.file){showDocument(b.dataset.file);return;}
    if(b.dataset.locatePath){closeModal();window.agentWorkspace.revealCanvas();window.studioProject.focusFile(b.dataset.locatePath,b.dataset.target);return;}
    if(b.dataset.focus){window.agentWorkspace?.revealCanvas();focusGroup(b.dataset.focus);return;}
    if(b.dataset.view){setView(b.dataset.view);return;}
    if(b.dataset.rowCard!==undefined){selectRow(Number(b.dataset.rowCard),e.metaKey||e.shiftKey);return;}
    if(b.dataset.prompt){sendPrompt(b.dataset.prompt);return;}
    const action=b.dataset.action;
    if(!action)return;
    const actions={
      overview:()=>{window.agentWorkspace?.revealCanvas();fitAll(true,true);}, 'view-back':returnView, 'undo-layout':undoLayout, 'zoom-in':()=>zoomAt(1.2), 'zoom-out':()=>zoomAt(1/1.2),
      'reset-zoom':()=>zoomAt(1/state.camera.scale),
      'focus-group':()=>{window.agentWorkspace?.revealCanvas();focusGroup(b.dataset.target);},
      pointer:()=>{state.hand=false;stage.classList.remove('hand');updateTool();},
      hand:()=>{state.hand=true;stage.classList.add('hand');updateTool();},
      photos:()=>{window.agentWorkspace?.revealCanvas();focusGroup('reference');$$('.nav-item').forEach(el=>el.classList.toggle('active',el.dataset.action==='photos'));},
      generate:()=>startGeneration(),
      'show-results':()=>{window.agentWorkspace?.revealCanvas();focusGroup('output');},
      'edit-sheet':()=>{if(state.running){notify('当前任务完成后即可编辑；你仍然可以查看文件。');return;}if(state.view!=='table')setView('table');state.editing=!state.editing;b.classList.toggle('editing',state.editing);b.innerHTML=icon(state.editing?'check':'table')+(state.editing?'完成编辑':'编辑内容');renderTable();if(state.editing)focusGroup('sheet');else{persist();notify('表格修改已保存在演示中，可下载 CSV。');}},
      'export-csv':()=>{download(state.filename,'\uFEFF'+csvText(),'text/csv;charset=utf-8');notify('已下载普通 CSV 文件。');},
      'export-layout':exportLayout,
      import:()=>{if(state.running){notify('请先停止当前演示任务，再导入 CSV。');return;}$('#csv-picker').click();},
      'clear-selection':()=>{state.selected.clear();state.selectedImage=null;state.selectedArtifact=null;renderTable();},
      attach:()=>window.agentWorkspace.attach(),
      'close-modal':closeModal,
      'toggle-play':()=>{const el=$('#motion-preview');el.classList.toggle('paused');b.textContent=el.classList.contains('paused')?'▶':'Ⅱ';b.setAttribute('aria-label',el.classList.contains('paused')?'播放预览':'暂停预览');},
      stop:stopGeneration,
      settings:showSettings,
      help:showHelp,
      'find-files':showFileSearch,
      'toggle-narrow-agent':()=>window.agentWorkspace.home(),
      density:()=>{document.body.classList.toggle('compact');showSettings();requestAnimationFrame(()=>fitAll());},
      'toggle-agent':()=>{closeModal();window.agentWorkspace.setView(document.body.dataset.workspaceView==='canvas'?'agent':'canvas');},
      'reset-layout':()=>{resetLayout();closeModal();notify('已恢复默认布局。');},
      'reset-demo':()=>{stopGeneration();try{localStorage.removeItem(STORE);window.studioSessions?.clear();}catch{}location.reload();},
      'new-chat':()=>window.agentWorkspace.newChat(),
      connection:()=>showModal(icon('spark')+'本地 Codex 接入示意','<div class="modal-document"><p>正式客户端将连接本机的 Codex 进程，使用当前项目目录作为工作范围。</p><p>本原型没有启动 Codex，也没有发送任何模型请求。Agent 工作台用于体验上下文引用、执行进度与结果回到画布。</p></div><div class="file-reference">'+icon('folder')+'最后一班列车 / 当前项目</div>'),
      projects:()=>showModal('项目','<button class="project-option" data-action="close-modal"><span class="project-initial">末</span><span><strong>最后一班列车</strong><small>当前演示项目 · 6 个镜头 · 4 张参考图</small></span></button><p class="modal-subtitle">本轮先体验一个完整的创作项目。可通过“导入”替换 CSV 文件。</p>'),
      tasks:()=>window.agentWorkspace.showHistory()
    };
    actions[action]?.();
  });
  function updateTool(){$$('[data-action="pointer"],[data-action="hand"]').forEach(el=>el.classList.toggle('active',(el.dataset.action==='hand')===state.hand));}
  $('#sheet-content').addEventListener('change',e=>{
    if(e.target.id==='select-all'){state.selected=new Set(e.target.checked?state.rows.map((_,i)=>i):[]);state.selectedImage=null;state.selectedArtifact=null;renderTable();}
    else if(e.target.dataset.selectRow!==undefined){const i=Number(e.target.dataset.selectRow);if(e.target.checked)state.selected.add(i);else state.selected.delete(i);state.selectedImage=null;state.selectedArtifact=null;updateSelection();}
  });
  $('#sheet-content').addEventListener('input',e=>{
    const cell=e.target.closest('[data-row-edit]');if(!cell)return;
    const i=Number(cell.dataset.rowEdit),j=Number(cell.dataset.colEdit);
    if(j<0)return;state.rows[i][j]=cell.innerText.replace(/\n$/,'');persist();
  });
  $('#chat-form').addEventListener('submit',e=>{e.preventDefault();window.agentWorkspace.submit();});
  $('#prompt-input').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('#chat-form').requestSubmit();}});
  document.addEventListener('input',e=>{
    if(e.target.id==='canvas-file-search')renderFileMatches(e.target.value);
  });
  $('#csv-picker').addEventListener('change',async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
      const parsed=parseCSV(await file.text());
      state.headers=parsed[0];state.rows=parsed.slice(1);state.filename=file.name;
      state.selected=new Set();state.outputs=[];state.selectedImage=null;state.view='table';state.editing=false;
      $('#edit-sheet').classList.remove('editing');$('#edit-sheet').innerHTML=icon('table')+'编辑内容';
      resetEmptyOutput();renderTable();persist();focusGroup('sheet');notify('已载入 '+file.name+'，原始文件不会被修改。');
    }catch(error){notify(error.message||'CSV 读取失败。');}
    e.target.value='';
  });
  stage.addEventListener('wheel',e=>{
    if($('#modal').open)return;
    const content=e.target.closest('#sheet-content');
    if(content&&!e.ctrlKey&&!e.metaKey){return;}
    e.preventDefault();
    const rect=stage.getBoundingClientRect();zoomAt(Math.exp(-e.deltaY*.0015),e.clientX-rect.left,e.clientY-rect.top);
  },{passive:false});
  function clearGuides() { $('#guide-x').hidden=true;$('#guide-y').hidden=true; }
  function snapNode(node,x,y,free) {
    clearGuides();if(free)return {x,y,snapped:false};
    const group=node.closest('.folder-group'),origin=groupPosition(group);
    const others=$$('[data-node]',group).filter(n=>n!==node&&n.closest('.folder-group')===group).map(localRect);
    const own=localRect(node),threshold=6/state.camera.scale;
    const choose=(axis,position,size)=>{
      let best=null;
      for(const other of others){
        const start=other[axis],length=other[axis==='x'?'width':'height'];
        for(const edge of [start,start+length/2,start+length])for(const offset of [0,size/2,size]){
          const delta=edge-(position+offset);
          if(position+delta>=0&&Math.abs(delta)<threshold&&(!best||Math.abs(delta)<Math.abs(best.delta)))best={delta,edge,other};
        }
      }
      return best;
    };
    const sx=choose('x',x,own.width),sy=choose('y',y,own.height);
    if(sx){
      x+=sx.delta;const line=$('#guide-x');line.hidden=false;
      const top=Math.min(y,sx.other.y)-14,bottom=Math.max(y+own.height,sx.other.y+sx.other.height)+14;
      line.style.left=(origin.x+sx.edge)+'px';line.style.top=(origin.y+top)+'px';line.style.height=(bottom-top)+'px';
    }
    if(sy){
      y+=sy.delta;const line=$('#guide-y');line.hidden=false;
      const left=Math.min(x,sy.other.x)-14,right=Math.max(x+own.width,sy.other.x+sy.other.width)+14;
      line.style.left=(origin.x+left)+'px';line.style.top=(origin.y+sy.edge)+'px';line.style.width=(right-left)+'px';
    }
    world.style.setProperty('--guide-width',(1/state.camera.scale)+'px');
    return {x,y,snapped:!!(sx||sy)};
  }
  function undoLayout() {
    const move=state.layoutUndo.pop();if(!move)return;
    const el=move.type==='node'?$$('[data-node]').find(n=>n.dataset.node===move.key):$('#group-'+move.key);
    if(!el)return;
    el.style.left=move.from.x+'px';el.style.top=move.from.y+'px';
    if(move.type==='node')state.nodePositions[move.key]=move.from;else state.groupPositions[move.key]=move.from;
    persist();refreshSpatialBounds();$('[data-action="undo-layout"]').hidden=true;notify('已撤销这次移动。');
  }
  let drag=null,suppressClickUntil=0;
  stage.addEventListener('click',e=>{
    if(performance.now()<suppressClickUntil&&(e.target===stage||world.contains(e.target))){e.preventDefault();e.stopImmediatePropagation();}
  },true);
  stage.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    const title=e.target.closest('.group-title'),node=e.target.closest('[data-node]');
    const interactive=e.target.closest('button,input,textarea,[contenteditable="true"]');
    const onBackground=e.target===stage||e.target===world||e.target.closest('.project-caption,.directory-surface');
    const base={startX:e.clientX,startY:e.clientY,pointerId:e.pointerId,moved:false};
    if(state.space||state.hand||onBackground){
      drag={...base,type:'pan',x:state.camera.x,y:state.camera.y};
    }else if(title&&!interactive){
      const group=title.closest('.folder-group');
      drag={...base,type:'group',el:group,...localRect(group)};
    }else if(node&&(node.tagName==='BUTTON'||(e.target.closest('.document-heading')&&!interactive))){
      drag={...base,type:'node',el:node,...localRect(node)};
    }
  });
  stage.addEventListener('pointermove',e=>{
    if(!drag||drag.pointerId!==e.pointerId)return;
    const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
    if(!drag.moved){
      if(Math.hypot(dx,dy)<5)return;
      drag.moved=true;stage.setPointerCapture(e.pointerId);world.classList.remove('animating');
      if(drag.type==='pan')stage.classList.add('panning');
      else {drag.el.classList.add('dragging');drag.el.closest('.folder-group').classList.add('group-dragging');}
    }
    e.preventDefault();
    if(drag.type==='pan')setCamera(drag.x+dx,drag.y+dy,state.camera.scale);
    else {
      let x=drag.x+dx/state.camera.scale,y=drag.y+dy/state.camera.scale,snapped=false;
      if(drag.type==='node')({x,y,snapped}=snapNode(drag.el,Math.max(0,x),Math.max(0,y),e.altKey));
      drag.el.style.left=x+'px';drag.el.style.top=y+'px';
      const feedback=$('#drag-feedback');feedback.hidden=false;
      feedback.textContent=(drag.el.dataset.path||'目录')+' · '+(snapped?'已对齐':'自由摆放')+' · ⌥ 暂停吸附';
      refreshSpatialBounds();
    }
  });
  function endDrag(cancel=false){
    if(drag?.moved){
      suppressClickUntil=performance.now()+350;
      if(drag.type!=='pan'){
        const el=drag.el,from={x:drag.x,y:drag.y};
        if(cancel){el.style.left=from.x+'px';el.style.top=from.y+'px';}
        else {
          const pos={x:parseFloat(el.style.left),y:parseFloat(el.style.top)},key=drag.type==='node'?el.dataset.node:el.dataset.group;
          if(drag.type==='node')state.nodePositions[key]=pos;else state.groupPositions[key]=pos;
          state.layoutUndo.push({type:drag.type,key,from});
          if(state.layoutUndo.length>30)state.layoutUndo.shift();
          const undo=$('[data-action="undo-layout"]');undo.hidden=false;
          $('span',undo).textContent='已移动 '+(el.dataset.path?.split('/').at(-1)||'目录');
          clearTimeout(undoTimer);undoTimer=setTimeout(()=>undo.hidden=true,6500);
          persist();
        }
        el.classList.remove('dragging');el.closest('.folder-group').classList.remove('group-dragging');
        refreshSpatialBounds();
      }else if(cancel)setCamera(drag.x,drag.y,state.camera.scale);
    }
    if(drag&&stage.hasPointerCapture(drag.pointerId))stage.releasePointerCapture(drag.pointerId);
    drag=null;stage.classList.remove('panning');clearGuides();$('#drag-feedback').hidden=true;
  }
  stage.addEventListener('pointerup',()=>endDrag());stage.addEventListener('pointercancel',()=>endDrag(true));
  stage.addEventListener('dblclick',e=>{const target=e.target.closest('.group-title,.directory-surface');if(target&&!e.target.closest('button'))focusGroup(target.closest('.folder-group').dataset.group);});
  document.addEventListener('keydown',e=>{
    const editing=e.target.closest('input,textarea,[contenteditable="true"]');
    if(editing)return;
    if(e.code==='Space'&&!$('#modal').open){state.space=true;stage.classList.add('space');e.preventDefault();}
    if(e.key==='Escape'&&!$('#modal').open){if(drag)endDrag(true);else returnView();state.hand=false;updateTool();stage.classList.remove('hand');}
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&!$('#modal').open){e.preventDefault();undoLayout();}
    if((e.metaKey||e.ctrlKey)&&e.key==='1'){e.preventDefault();window.agentWorkspace?.revealCanvas();fitAll();}
    if(e.key==='/'&&!$('#modal').open){e.preventDefault();showFileSearch();}
    if(e.key==='0'&&!$('#modal').open){window.agentWorkspace?.revealCanvas();fitAll();}
  });
  document.addEventListener('keyup',e=>{if(e.code==='Space'){state.space=false;stage.classList.remove('space');}});
  window.addEventListener('blur',()=>{state.space=false;stage.classList.remove('space');endDrag(true);});
  $('#modal').addEventListener('click',e=>{if(e.target===$('#modal')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal();}});
  $('#modal').addEventListener('close',()=>cancelAnimationFrame(previewFrame));
  Object.entries(state.groupPositions).forEach(([key,p])=>{const group=$('#group-'+key);if(group){group.style.left=p.x+'px';group.style.top=p.y+'px';}});
  state.selected=new Set([...state.selected].filter(i=>i<state.rows.length));
  renderTable();if(state.outputs.length)renderOutputs();
  if(state.scriptSource)$('pre',$('.code-card')).textContent=state.scriptSource;
  applyNodeLayout();
  window.directoryRuntime.init({stage,getCamera:()=>state.camera,getBounds:worldDirectoryBounds});
  requestAnimationFrame(()=>{fitAll(false);world.classList.add('ready');});
  let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>state.focusedGroup?focusGroup(state.focusedGroup,false):fitAll(false),120);});
  window.studioProject = {
    notify, esc, icon, addUser, addAssistant, scrollMessages, showModal, closeModal,
    captureSelection:()=>({selected:[...state.selected],image:state.selectedImage,artifact:state.selectedArtifact}),
    restoreSelection(selection) {
      state.selected=new Set((selection?.selected||[]).filter(i=>state.rows[i]));
      state.selectedImage=selection?.image??null;state.selectedArtifact=selection?.artifact??null;renderTable();
    },
    getSelection:()=>({filename:state.filename,ids:selectedRows().map(rowId),image:state.selectedImage!==null?imageNames[state.selectedImage]:null,artifact:state.selectedArtifact}),
    snapshot(scope) {
      const indices=scope==='project'?state.rows.map((_,i)=>i):selectedRows();
      return {filename:state.filename,headers:[...state.headers],rows:structuredClone(state.rows),
        indices:indices.length?indices:state.rows.map((_,i)=>i),image:scope==='project'?null:state.selectedImage,artifact:scope==='project'?null:state.selectedArtifact,
        storyboard:isStoryboard(),outputs:structuredClone(state.outputs),scriptSource:state.scriptSource||$('pre',$('.code-card')).textContent};
    },
    begin(run) {
      state.running=run;state.editing=false;renderTable();
      if(run.kind==='video')renderOutputs();
      $('#edit-sheet').classList.remove('editing');$('#edit-sheet').innerHTML=icon('table')+'编辑内容';
      $('#task-count').textContent='1';$('#send-button').classList.add('stop');
      $('#send-button').innerHTML='■';$('#send-button').setAttribute('aria-label','停止当前任务');
    },
    finish(run) {
      state.running=null;const changes=[];
      if(run.kind==='video'){
        let col=state.headers.indexOf('selected_video');
        if(col<0){col=state.headers.length;state.headers.push('selected_video');state.rows.forEach(r=>r.push(''));}
        run.indices.forEach(i=>{
          const row=run.snapshot.rows[i],id=value(row,'shot_id')||'S'+String(i+1).padStart(3,'0');
          const version=state.outputs.filter(o=>o.id===id).length+1,name=id+'_v'+String(version).padStart(2,'0')+'.mp4';
          state.outputs.push({id,name,version,still:run.snapshot.image??stillIndex(row),duration:value(row,'duration_seconds')||'4'});
          state.rows[i][col]='../03_生成片段/'+name;
          changes.push({name,path:'03_生成片段/'+name,target:'output',type:'video',operation:'added',still:run.snapshot.image??stillIndex(row)});
        });
        changes.push({name:state.filename,path:'01_剧本与分镜/'+state.filename,target:'sheet',type:'csv',operation:'modified',detail:run.indices.length+' 行关联已更新',field:'selected_video',rows:run.indices.map(i=>({id:rowId(i),before:run.snapshot.rows[i][run.snapshot.headers.indexOf('selected_video')]||'',after:state.rows[i][col]}))});
      }else if(run.kind==='camera'){
        let col=state.headers.indexOf('camera');
        if(col<0){col=state.headers.length;state.headers.push('camera');state.rows.forEach(r=>r.push(''));}
        run.indices.forEach((i,n)=>state.rows[i][col]=n%2?'缓慢横移 · 跟随主体':'缓慢推近 · 浅景深');
        const rows=run.indices.map(i=>({id:rowId(i),before:run.snapshot.rows[i][run.snapshot.headers.indexOf('camera')]||'',after:state.rows[i][col]})).filter(r=>r.before!==r.after);
        if(rows.length)changes.push({name:state.filename,path:'01_剧本与分镜/'+state.filename,target:'sheet',type:'csv',operation:'modified',detail:rows.length+' 行运镜已更新',field:'camera',rows});
      }else if(run.kind==='code'){
        state.scriptSource=run.source;$('pre',$('.code-card')).textContent=run.source;
        if(run.snapshot.scriptSource!==run.source)changes.push({name:'compose.tsx',path:'04_制作脚本/compose.tsx',target:'code',type:'code',operation:'modified',detail:'合成脚本 · 尚未运行',before:run.snapshot.scriptSource,after:run.source});
      }
      state.taskHistory.push({title:run.title,state:'已完成',sessionId:run.sessionId,runId:run.id,count:run.indices.length,ids:run.ids.join('、'),changes});
      resetSend();renderTable();if(state.outputs.length)renderOutputs();refreshSpatialBounds();persist();return changes;
    },
    cancel(run,status='已停止') {
      state.running=null;state.taskHistory.push({title:run.title,state:status,sessionId:run.sessionId,runId:run.id,count:run.indices.length,ids:run.ids.join('、'),changes:[]});
      resetSend();renderTable();if(state.outputs.length)renderOutputs();else resetEmptyOutput();persist();
    },
    history:()=>state.taskHistory,
    focus(target) {focusGroup(target);},
    focusFile(path,target) {
      const name=path.split('/').at(-1),node=$$('[data-node]').find(n=>n.dataset.path===name);
      const output=state.outputs.find(o=>o.name===name);state.selectedImage=null;state.selectedArtifact=output?{name,path,kind:'video',id:output.id}:target==='code'?{name,path,kind:'code'}:null;
      if(output)state.selected=new Set(state.rows.map((r,i)=>rowId(i)===output.id?i:-1).filter(i=>i>=0));updateSelection();
      if(!node){focusGroup(target);return;}
      rememberView();const group=node.closest('.folder-group'),p=groupPosition(group),r=localRect(node);
      state.focusedGroup=group.dataset.group;
      focusRect({x:r.x+p.x-35,y:r.y+p.y-55,width:r.width+70,height:r.height+95});updateNavigation();
    },
    markFile(path,target) {
      const node=$$('[data-node]').find(n=>n.dataset.path===path.split('/').at(-1));
      if(node)node.classList.add('agent-file-touched');this.mark(target,'done');
    },
    mark(target,kind) {
      $$('.folder-group').forEach(g=>g.classList.remove('agent-working'));
      const g=$('#group-'+(target==='sheet'?'script':target));if(g)g.classList.add(kind==='done'?'agent-touched':'agent-working');
    },
    clearMarks() {$$('.folder-group').forEach(g=>g.classList.remove('agent-working','agent-touched'));$$('.agent-file-touched').forEach(n=>n.classList.remove('agent-file-touched'));},
    viewport:()=>({width:stage.clientWidth,height:stage.clientHeight}),
    reflow(before) {const c=state.camera;setCamera(c.x+(stage.clientWidth-before.width)/2,c.y+(stage.clientHeight-before.height)/2,c.scale);},
    downloadCode(){if(state.scriptSource)download('compose.tsx',state.scriptSource,'text/plain;charset=utf-8');},
    exportCSV(){download(state.filename,'\ufeff'+csvText(),'text/csv;charset=utf-8');}
  };
  // Read-only diagnostic access for prototype verification.
  window.frameDemo={getState:()=>structuredClone({...state,selected:[...state.selected],running:state.running?{indices:state.running.indices,progress:state.running.progress}:null}),parseCSV,csvText};
})();
