/* Sessions own conversation data. Environment files remain in studioProject.
   Store plain data only; never persist or rehydrate conversation HTML. */
(() => {
  const KEY='frame-studio-sessions-v1';
  const environment={id:'last-train',name:'最后一班列车',path:'最后一班列车/',kind:'本地环境'};
  const uid=()=>crypto.randomUUID();
  const make=title=>({id:uid(),title,environmentId:environment.id,draft:'',scope:'selection',selection:null,entries:[],activeTurnId:null,unread:false});
  let data;
  try {data=JSON.parse(localStorage.getItem(KEY)||'null');}catch{}
  if(!data?.sessions?.length||data.version!==1){
    const first=make('雨夜短片制作');first.entries.push({type:'welcome'});
    data={version:1,activeId:first.id,sessions:[first,make('打磨镜头语言'),make('编写合成脚本')]};
  }
  for(const session of data.sessions){
    session.entries ||= [];
    for(const entry of session.entries){
      if(entry.type==='turn'&&entry.status==='running')entry.status='interrupted';
    }
  }
  if(!data.sessions.some(s=>s.id===data.activeId))data.activeId=data.sessions[0].id;
  const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(data));return true;}catch{return false;}};
  window.studioSessions={
    environment, uid, save,
    clear(){localStorage.removeItem(KEY);},
    all:()=>data.sessions,
    active:()=>data.sessions.find(s=>s.id===data.activeId),
    get:id=>data.sessions.find(s=>s.id===id),
    activate(id){if(data.sessions.some(s=>s.id===id)){data.activeId=id;save();}},
    create(){const session=make('新会话');data.sessions.unshift(session);data.activeId=session.id;save();return session;}
  };
  save();
})();
