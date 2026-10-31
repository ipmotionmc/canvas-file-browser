/* Session navigation and turns are independent of the shared file environment.
   The adapter is simulated. Persistent conversation records are plain data. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
  const project=window.studioProject, store=window.studioSessions, adapter=window.demoAgentAdapter;
  const {esc,icon}=project;
  let current=null, follow=false, lastTarget=null, changingSession=false;
  const active=()=>store.active();
  const turns=s=>s.entries.filter(e=>e.type==='turn');
  const selectedTurn=()=>turns(active()).find(t=>t.id===active().activeTurnId)||turns(active()).at(-1);
  const statusText={running:'执行中',done:'已完成',cancelled:'已停止',failed:'失败',interrupted:'已中断'};
  const dateTime=timestamp=>new Date(timestamp).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'});

  function setView(view) {
    const before=project.viewport();document.body.dataset.workspaceView=view;
    document.body.classList.remove('hide-agent','narrow-agent-open','sessions-open');
    $$('[data-studio-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.studioView===view)));
    requestAnimationFrame(()=>project.reflow(before));
  }
  function home(){setView('agent');}
  function revealCanvas(){if(matchMedia('(max-width:1000px)').matches)setView('canvas');}
  function environmentView(view,reveal=true){
    active().environmentView=view;
    $('.workspace').dataset.environmentView=view;
    $('#environment-changes').hidden=view!=='changes';
    $('.environment-canvas').inert=view!=='canvas';
    $$('[data-environment-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.environmentTab===view)));
    if(reveal)revealCanvas();renderChanges();store.save();
  }
  function locate(target,path){
    environmentView('canvas');
    requestAnimationFrame(()=>path?project.focusFile(path,target):project.focus(target));
  }
  function status(text,state='idle'){
    $('#canvas-agent-label').textContent=text;$('#canvas-agent-status').dataset.state=state;
  }
  function saveActive(){active().draft=$('#prompt-input').value;active().selection=project.captureSelection();store.save();}
  function renderSidebar(){
    $('#session-count').textContent=store.all().length;
    $('#session-list').innerHTML=store.all().map(s=>{
      const last=turns(s).at(-1),busy=current?.sessionId===s.id;
      const label=busy?'执行中':s.draft?'草稿':last?statusText[last.status]:s.entries.length?'准备就绪':'尚未开始';
      return '<button class="session-item '+(s.id===active().id?'selected':'')+'" data-session="'+s.id+'" aria-current="'+(s.id===active().id?'true':'false')+'"><span class="session-item-title">'+esc(s.title)+'</span><span class="session-item-meta"><i class="session-state '+(busy?'busy':s.unread?'unread':'')+'"></i>'+label+(last?' · '+dateTime(last.createdAt):'')+'</span></button>';
    }).join('');
  }
  function renderContext(){
    const selection=project.getSelection(),scope=active().scope;
    const label=scope==='project'?'最后一班列车':selection.artifact?.name||selection.image||selection.filename;
    const detail=scope==='project'?'整个环境':selection.artifact?'当前文件':selection.image?'参考图片':selection.ids.join(' · ')||'整个文件';
    $('#selection-context').innerHTML=icon(scope==='project'?'folder':selection.artifact?.kind==='code'?'code':selection.image?'image':'table')+'<span>'+esc(label)+' <b>'+esc(detail)+'</b></span><button data-action="clear-selection" aria-label="清除选择">×</button>';
    $('#scope-label').textContent=scope==='project'?'整个环境':'当前选择';
    $('.canvas-ask span').textContent=selection.artifact?'在当前会话中修改这个文件':selection.image?'把这张图带入当前会话':selection.ids.length?'让当前会话处理 '+selection.ids.length+' 个镜头':'把当前文件带入会话';
  }
  function updateContext(){
    if(!changingSession)active().selection=project.captureSelection();renderContext();store.save();
  }
  function renderComposer(){
    const own=current?.sessionId===active().id;
    $('#prompt-input').readOnly=own;
    $('#prompt-input').placeholder=own?'Agent 正在工作，可随时停止。':current?'可以先写下要求，环境中的任务完成后再发送…':'继续这个会话，或引用环境里的文件…';
    $('#send-button').classList.toggle('stop',own);$('#send-button').innerHTML=own?'■':icon('arrow');
    $('#send-button').setAttribute('aria-label',own?'停止当前任务':'发送');
    const last=turns(active()).at(-1);
    $('#agent-ready').textContent=own?'执行中':current?'环境忙碌':last?.status==='done'?'已完成':'就绪';
    $('#agent-ready').dataset.state=own?'running':'idle';
  }
  function welcome(){
    const selection=project.getSelection();
    return '<div class="assistant-message"><div class="message-author">'+icon('spark')+'<b>创作 Agent</b></div><p>这个会话使用「最后一班列车」环境。故事、分镜和素材都在目录画布里，可以继续创作。</p><div class="agent-artifacts"><button data-focus="sheet">'+icon('table')+'<span><b>'+esc(selection.filename)+'</b><small>查看环境中的分镜文件</small></span>'+icon('chevron')+'</button><button data-focus="reference"><span class="artifact-thumb film-still still-1"></span><span><b>角色与场景参考</b><small>在目录画布中浏览</small></span>'+icon('chevron')+'</button></div><div class="agent-result-actions"><button data-agent-task="video">制作镜头</button><button data-agent-task="camera">完善运镜</button><button data-agent-task="code">编写脚本</button></div></div>';
  }
  function artifactButtons(entry){
    return '<div class="agent-artifacts">'+entry.changes.map((c,i)=>'<button data-delivery="'+entry.id+':'+i+'" title="在画布查看 '+esc(c.path)+'">'+(c.type==='video'?'<span class="artifact-thumb film-still still-'+c.still+'"></span>':icon(c.type==='code'?'code':'table'))+'<span><b>'+esc(c.name)+'</b><small>'+esc(c.detail||(c.operation==='added'?'新增演示片段':'已修改'))+'</small></span>'+icon('chevron')+'</button>').join('')+'</div>';
  }
  function turnHTML(entry){
    let body='';
    if(entry.status==='running'){
      body='<div class="run-title"><span class="spinner"></span>'+esc(entry.title)+'<span class="demo-badge">演示</span></div><ol class="agent-plan">'+entry.steps.map((step,i)=>'<li data-state="'+(i<entry.index?'done':i===entry.index?'active':'pending')+'"><span>'+(i<entry.index?icon('check'):i+1)+'</span>'+esc(step.label)+'</li>').join('')+'</ol><div class="run-progress"><span style="width:'+Math.round(entry.index/entry.steps.length*100)+'%"></span></div><div class="run-bottom"><span>步骤 '+(entry.index+1)+' / '+entry.steps.length+'</span><button data-action="stop">停止任务</button></div>';
    }else if(entry.status==='done'){
      body='<div class="run-title">'+icon('check')+'本轮已完成<span class="demo-badge">演示</span></div><p class="run-outcome">'+(entry.changes.length?'环境中有 '+entry.changes.length+' 个文件发生变化。':'检查已完成，本轮没有文件变化。')+'</p>'+artifactButtons(entry)+'<div class="agent-result-actions"><button data-review-turn="'+entry.id+'">查看本轮修改'+(entry.changes.length?' · '+entry.changes.length:'')+'</button>'+(entry.changes.length?'<button data-delivery="'+entry.id+':0">在画布查看</button>':'')+'</div>';
    }else{
      body='<div class="run-title">'+statusText[entry.status]+'</div><p class="run-outcome">'+(entry.status==='interrupted'?'页面刷新中断了演示执行；会话和已有文件已保留。':entry.status==='failed'?'交付遇到问题，请检查环境后再试。':'任务已停止，本轮没有交付修改。')+'</p><div class="agent-result-actions"><button data-agent-task="'+entry.kind+'">重新开始</button></div>';
    }
    return '<div class="assistant-message turn-message" id="turn-'+entry.id+'"><div class="message-author">'+icon('spark')+'<b>创作 Agent</b><span class="turn-time">'+dateTime(entry.createdAt)+'</span></div><div class="run-card">'+body+'</div>'+(entry.status==='done'?'<p class="result-note">'+(entry.kind==='video'?'演示片段为图片动效，没有生成真实 MP4。':entry.kind==='code'?'示例脚本尚未执行或渲染。':'本轮使用固定的演示修改。')+'</p>':'')+'</div>';
  }
  function renderMessages(){
    const entries=active().entries;
    $('#messages').innerHTML=entries.length?entries.map(entry=>entry.type==='welcome'?welcome():entry.type==='user'?'<div class="user-message">'+esc(entry.text)+(entry.context?'<div class="request-context">引用：'+esc(entry.context)+'</div>':'')+'</div>':entry.type==='turn'?turnHTML(entry):'<div class="assistant-message"><div class="message-author">'+icon('spark')+'<b>创作 Agent</b></div><p>'+esc(entry.text)+'</p><div class="agent-result-actions"><button data-agent-task="video">制作镜头</button><button data-agent-task="camera">完善运镜</button><button data-agent-task="code">编写脚本</button></div></div>').join(''):welcome();
    project.scrollMessages();
  }
  function renderSession(){
    $('#session-title').textContent=active().title;
    $('#prompt-input').value=active().draft||'';
    renderSidebar();renderMessages();renderContext();renderComposer();
    environmentView(active().environmentView||'canvas',false);
    project.clearMarks();const turn=selectedTurn();turn?.changes?.forEach(c=>project.markFile(c.path,c.target));
    if(current)status('环境执行中 · '+store.get(current.sessionId).title,'running');
    else status('环境 · 最后一班列车 / '+active().title);
  }
  function switchSession(id){
    if(id===active().id){home();return;}
    saveActive();changingSession=true;store.activate(id);active().unread=false;
    project.restoreSelection(active().selection);changingSession=false;
    renderSession();home();store.save();
  }
  function newChat(){
    saveActive();changingSession=true;store.create();project.restoreSelection(null);changingSession=false;
    renderSession();home();$('#prompt-input').focus();
  }
  function changeBody(change){
    const locateButton='<button class="subtle-btn" data-change-path="'+esc(change.path)+'" data-change-target="'+change.target+'">'+icon('grid')+'在画布查看</button>';
    let content='';
    if(change.type==='csv')content='<div class="change-field">字段 <code>'+esc(change.field)+'</code></div><table class="change-table"><thead><tr><th>镜头</th><th>修改前</th><th>修改后</th></tr></thead><tbody>'+(change.rows||[]).map(r=>'<tr><td>'+esc(r.id)+'</td><td>'+esc(r.before||'空')+'</td><td>'+esc(r.after||'空')+'</td></tr>').join('')+'</tbody></table>';
    else if(change.type==='code')content='<div class="code-comparison"><div><span>修改前</span><pre>'+esc(change.before||'空文件')+'</pre></div><div><span>修改后</span><pre>'+esc(change.after||'')+'</pre></div></div>';
    else content='<div class="change-media"><div class="film-still still-'+change.still+'"></div><span>图片动效示例 · 非真实 MP4</span></div>';
    return '<article class="change-file change-'+change.type+'"><header><span class="change-kind '+change.operation+'">'+(change.operation==='added'?'+ 新增':'~ 修改')+'</span><b>'+esc(change.name)+'</b>'+locateButton+'</header><p class="change-path">'+esc(change.path)+'</p>'+content+'</article>';
  }
  function renderChanges(){
    const all=turns(active()),entry=selectedTurn(),changes=entry?.changes||[];
    $('#changes-count').textContent=changes.length;
    let html='<div class="changes-heading"><div><span class="eyebrow">当前会话 · '+esc(active().title)+'</span><h2>本轮修改</h2></div>'+(all.length?'<select id="turn-select" aria-label="选择执行轮次">'+all.map((t,i)=>'<option value="'+t.id+'" '+(t===entry?'selected':'')+'>第 '+(i+1)+' 轮 · '+esc(t.title)+' · '+statusText[t.status]+'</option>').join('')+'</select>':'')+'</div>';
    if(!entry)html+='<div class="changes-empty">'+icon('code')+'<h3>这个会话还没有修改环境</h3><p>Agent 执行后，新增文件与修改前后对比会出现在这里。<br>环境中的已有文件可以随时在目录画布查看。</p><button class="subtle-btn" data-environment-tab="canvas">浏览目录画布</button></div>';
    else if(entry.status==='running')html+='<div class="changes-empty"><span class="spinner"></span><h3>这一轮正在执行</h3><p>完成后记录实际产生的文件变化。</p></div>';
    else if(!changes.length)html+='<div class="changes-empty">'+icon('check')+'<h3>本轮没有文件变化</h3><p>'+statusText[entry.status]+' · 已有项目文件继续保留。</p><button class="subtle-btn" data-environment-tab="canvas">浏览目录画布</button></div>';
    else html+='<div class="changes-summary"><span>'+changes.filter(c=>c.operation==='added').length+' 新增</span><span>'+changes.filter(c=>c.operation==='modified').length+' 修改</span><span>第 '+(all.indexOf(entry)+1)+' 轮 · '+dateTime(entry.createdAt)+'</span></div><p class="changes-explainer">以下保留本轮完成时的变更记录；目录画布显示文件的当前状态。</p><div class="change-files">'+changes.map(changeBody).join('')+'</div>';
    $('#environment-changes').innerHTML=html;
  }
  function updateRun(run){
    store.save();renderSidebar();renderComposer();renderChanges();
    if(active().id===run.sessionId){const el=$('#turn-'+run.id);if(el)el.outerHTML=turnHTML(run.entry);project.scrollMessages();}
  }
  function step(run,index){
    run.entry.index=index;run.progress=Math.round(index/run.steps.length*100);lastTarget=run.steps[index].target;
    status(store.get(run.sessionId).title+' · '+run.steps[index].label,'running');project.mark(lastTarget,'running');
    updateRun(run);if(follow&&active().id===run.sessionId)locate(lastTarget);
  }
  function finish(run){
    const changes=project.finish(run);current=null;run.entry.status='done';run.entry.changes=changes;
    const owner=store.get(run.sessionId);owner.unread=owner.id!==active().id;
    project.clearMarks();if(owner.id===active().id)changes.forEach(c=>project.markFile(c.path,c.target));
    status(owner.title+' · 本轮 '+changes.length+' 个文件变化','done');updateRun(run);
    if(follow&&owner.id===active().id&&changes[0])locate(changes[0].target,changes[0].path);
  }
  function stopped(run,failed=false){
    project.cancel(run,failed?'失败':'已停止');current=null;run.entry.status=failed?'failed':'cancelled';run.entry.changes=[];
    project.clearMarks();status('环境任务'+(failed?'失败':'已停止')+' · 文件已保留');updateRun(run);
  }
  function codeSource(snapshot){
    const field=(row,key)=>row[snapshot.headers.indexOf(key)]||'';
    const clips=snapshot.rows.filter(r=>field(r,'selected_video')).map(r=>({file:field(r,'selected_video').replace(/^\.\.\//,''),seconds:Number(field(r,'duration_seconds'))||4}));
    return "import { AbsoluteFill, Sequence, Video, staticFile } from 'remotion';\n\n// 示例脚本：素材需要放入 Remotion 工程的 public/ 目录。\n// 本演示不会执行或渲染脚本。\nconst fps = 24;\nconst clips = "+JSON.stringify(clips,null,2)+";\n\nexport const Film = () => {\n  let cursor = 0;\n  return <AbsoluteFill style={{background: '#10151b'}}>\n    {clips.map((clip, index) => {\n      const from = cursor;\n      const duration = Math.round(clip.seconds * fps);\n      cursor += duration;\n      return <Sequence key={index} from={from} durationInFrames={duration}>\n        <Video src={staticFile(clip.file)} />\n      </Sequence>;\n    })}\n  </AbsoluteFill>;\n};\n";
  }
  function start(kind,prompt){
    if(current){project.notify('环境正在由「'+store.get(current.sessionId).title+'」执行任务，请完成或停止后再开始。');return;}
    const snapshot=project.snapshot(active().scope);
    if(!snapshot.storyboard||!snapshot.rows.length){project.notify('此演示需要带 shot_id 和 description 字段的分镜 CSV。');return;}
    const ids=snapshot.indices.map(i=>snapshot.rows[i][snapshot.headers.indexOf('shot_id')]||'第 '+(i+1)+' 行');
    const title=kind==='video'?'制作 '+ids.length+' 个镜头':kind==='camera'?'完善 '+ids.length+' 个镜头运镜':'编写合成脚本';
    const text=prompt||(kind==='video'?'根据参考图制作 '+ids.join('、')+' 的视频片段。':kind==='camera'?'完善 '+ids.join('、')+' 的运镜描述。':'根据分镜和现有片段编写合成脚本。');
    const selection=project.getSelection(),context=snapshot.artifact?snapshot.artifact.path:kind==='code'?'环境中的分镜与已关联片段':snapshot.filename+' · '+ids.join(' / ')+(snapshot.image!==null?' · '+selection.image:'');
    const entry={type:'turn',id:store.uid(),kind,title,ids,status:'running',index:0,steps:adapter.plan(kind),changes:[],createdAt:Date.now()};
    if(active().title==='新会话')active().title=text.slice(0,20);
    active().entries.push({type:'user',text,context},entry);active().activeTurnId=entry.id;active().draft='';
    const run={id:entry.id,sessionId:active().id,kind,title,ids,indices:[...snapshot.indices],snapshot,steps:entry.steps,entry,progress:0};
    if(kind==='code')run.source=codeSource(snapshot);
    current=run;project.clearMarks();home();$('#prompt-input').value='';renderSession();project.begin(run);store.save();
    run.handle=adapter.start({id:run.id,kind,prompt:text,context:snapshot},event=>{
      if(current!==run||event.runId!==run.id)return;
      if(event.type==='step')step(run,event.index);
      else if(event.type==='completed'){try{finish(run);}catch(error){console.error(error);stopped(run,true);}}
      else if(event.type==='cancelled'||event.type==='failed')stopped(run,event.type==='failed');
    });
  }
  function stop(){current?.handle.cancel();}
  function send(prompt){
    prompt=prompt.trim();if(!prompt)return;
    if(current){project.notify('环境正在执行「'+store.get(current.sessionId).title+'」的任务，草稿已保留。');return;}
    if(/代码|脚本|合成|tsx/i.test(prompt)){start('code',prompt);return;}
    const artifact=active().scope==='project'?null:project.getSelection().artifact;
    if(artifact){start(artifact.kind==='code'?'code':'video',prompt);return;}
    if(/生成|视频|制作|片段/.test(prompt)){start('video',prompt);return;}
    if(/运镜|补充|描述|修改|完善/.test(prompt)){start('camera',prompt);return;}
    if(active().title==='新会话')active().title=prompt.slice(0,20);
    active().entries.push({type:'user',text:prompt},{type:'assistant',text:'当前支持演示制作镜头、完善运镜和编写脚本。正式接入本地 Agent 后，可以处理自由请求。'});
    active().draft='';store.save();renderSession();
  }
  function submit(){if(current?.sessionId===active().id)stop();else send($('#prompt-input').value);}
  function attach(){
    project.showModal(icon('plus')+'引用环境内容','<p class="modal-subtitle">引用随这一条消息发送；浏览环境不会改变已发出的任务。</p><div class="agent-artifacts"><button data-agent-attach="selection">'+icon('table')+'<span><b>当前文件与选中内容</b><small>图片、片段或 CSV 行</small></span>'+icon('chevron')+'</button><button data-agent-attach="project">'+icon('folder')+'<span><b>整个环境</b><small>最后一班列车 / 本地目录</small></span>'+icon('chevron')+'</button></div>');
  }
  function showHistory(){environmentView('changes');}
  document.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.session){switchSession(b.dataset.session);return;}
    if(b.dataset.studioView){setView(b.dataset.studioView);return;}
    if(b.dataset.environmentTab){environmentView(b.dataset.environmentTab);return;}
    if(b.dataset.agentTask){start(b.dataset.agentTask);return;}
    if(b.dataset.agentAttach){active().scope=b.dataset.agentAttach;project.closeModal();updateContext();home();$('#prompt-input').focus();return;}
    if(b.dataset.reviewTurn){active().activeTurnId=b.dataset.reviewTurn;environmentView('changes');return;}
    if(b.dataset.delivery){const [id,index]=b.dataset.delivery.split(':'),entry=turns(active()).find(t=>t.id===id),change=entry?.changes[Number(index)];if(change){active().activeTurnId=id;locate(change.target,change.path);project.markFile(change.path,change.target);}return;}
    if(b.dataset.changePath){locate(b.dataset.changeTarget,b.dataset.changePath);return;}
    const action=b.dataset.agentAction;
    if(action==='home')home();
    if(action==='environment'){environmentView('canvas');}
    if(action==='toggle-sessions')document.body.classList.toggle('sessions-open');
    if(action==='scope'){active().scope=active().scope==='project'?'selection':'project';updateContext();}
    if(action==='ask-selection'){active().scope='selection';updateContext();home();$('#prompt-input').focus();}
    if(action==='download-code')project.downloadCode();
    if(action==='download-csv')project.exportCSV();
    if(action==='follow'){follow=!follow;b.setAttribute('aria-pressed',String(follow));project.notify(follow?'环境画布将跟随当前会话的执行步骤。':'已保留当前环境视野。');if(follow&&lastTarget)locate(lastTarget);}
  });
  document.addEventListener('change',e=>{if(e.target.id==='turn-select'){active().activeTurnId=e.target.value;renderChanges();store.save();}});
  $('#prompt-input').addEventListener('input',()=>{active().draft=$('#prompt-input').value;store.save();renderSidebar();});
  window.agentWorkspace={start,stop,send,submit,newChat,showHistory,updateContext,attach,home,setView,revealCanvas:()=>environmentView('canvas')};
  if(!active().selection)active().selection=project.captureSelection();
  changingSession=true;project.restoreSelection(active().selection);changingSession=false;
  renderSession();store.save();
})();
