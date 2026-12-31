/** All that somebody without a pass gets to see. It carries nothing of the project or the application. */
export const pairPage = (nonce: string, /** Was let in to a plugin before. */ guest = false) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><link rel="icon" href="data:,"><title>唐伯虎</title>
<style nonce="${nonce}">:root{color-scheme:light dark;--ink:#1f2a30;--dim:#66737b;--bg:#f5f6f8;--card:#fff;--accent:#1d7a63}@media(prefers-color-scheme:dark){:root{--ink:#eceef2;--dim:#9aa3ad;--bg:#16171a;--card:#222327;--accent:#a99cf5}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"PingFang SC",sans-serif}
main{width:min(360px,100%);padding:32px 24px;border-radius:20px;background:var(--card);text-align:center;box-shadow:0 8px 32px #0000001a}h1{margin:0 0 8px;font-size:20px}p{margin:0;color:var(--dim);font-size:15px}
strong{display:block;margin:20px 0;font:600 52px/1 ui-monospace,Menlo,monospace;letter-spacing:.12em;color:var(--accent)}strong:empty,[hidden]{display:none!important}form{display:grid;gap:12px;margin-top:20px}input,button{width:100%;height:46px;padding:0 14px;border:1px solid color-mix(in srgb,var(--dim) 40%,transparent);border-radius:12px;background:none;color:var(--ink);font:inherit}button{border:0;background:var(--accent);color:#fff;font-weight:600;cursor:pointer}@media(prefers-color-scheme:dark){button{color:#16171a}}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}</style></head>
<body><main aria-live="polite"><h1 id="t"></h1><strong id="n"></strong><p id="d"></p><form id="f" hidden><input id="m" maxlength="20" autocomplete="name" required><button></button></form></main>
<script nonce="${nonce}">
const l=navigator.language.toLowerCase(),i=l.startsWith('zh')?(/tw|hk|hant/.test(l)?1:0):2
const w={start:['连接电脑','連接電腦','Connect to your computer'],wait:['在电脑上点「允许」','在電腦上點「允許」','Choose Allow on your computer'],same:['确认电脑上显示的是同一个数字','確認電腦上顯示的是同一個數字','Check that your computer shows the same number'],
none:['请在电脑上打开「设置 → 手机访问」，扫描那里的二维码。','請在電腦上打開「設定 → 手機存取」，掃描那裡的 QR 碼。','On your computer, open Settings → Phone access and scan the code there.'],
denied:['电脑上没有允许','電腦上沒有允許','Not allowed on the computer'],gone:['二维码已失效','QR 碼已失效','This code has expired'],again:['请重新扫描电脑上的二维码。','請重新掃描電腦上的 QR 碼。','Scan the code on your computer again.'],lost:['连不上电脑','連不上電腦','Cannot reach the computer'],who:['你的名字','你的名字','Your name'],enter:['请求进入','請求進入','Ask to come in'],join:['请填写你的名字','請填寫你的名字','What is your name?'],seen:['主人会看到它，你的改动也会记在这个名字下。','主人會看到它，你的改動也會記在這個名字下。','The owner sees it, and your changes are recorded under it.'],owner:['等主人点「允许」','等主人點「允許」','Waiting for the owner to allow it'],tell:['请告诉主人这个数字，和对方电脑上的核对。','請告訴主人這個數字，和對方電腦上的核對。','Tell the owner this number, to compare with the one on their computer.'],refused:['主人没有允许','主人沒有允許','The owner did not allow it'],left:['分享已停止','分享已停止','Sharing was stopped'],ended:['链接已失效','連結已失效','This link has expired'],fresh:['请向主人要一个新链接。','請向主人要一個新連結。','Ask the owner for a new link.'],away:['确认和主人的电脑在同一个网络，且对方的唐伯虎开着。','確認和主人的電腦在同一個網路，且對方的唐伯虎開著。','Check that you are on the same network and that Bohu is running on the owner’s computer.'],
net:['确认手机和电脑在同一个 Wi-Fi，且「手机访问」已打开。','確認手機和電腦在同一個 Wi-Fi，且「手機存取」已開啟。','Check that both are on the same Wi-Fi and phone access is on.']}
const show=(t,d,n='')=>{document.getElementById('t').textContent=w[t][i];document.getElementById('d').textContent=w[d][i];document.getElementById('n').textContent=n}
const hash=new URLSearchParams(location.hash.slice(1)),code=hash.get('pair'),join=hash.get('join');if(code)history.replaceState(null,'','/')
const enter=()=>{const f=document.getElementById('f'),m=document.getElementById('m');show('join','seen');f.hidden=false;m.placeholder=m.ariaLabel=w.who[i];f.querySelector('button').textContent=w.enter[i];m.focus()
f.onsubmit=async e=>{e.preventDefault();const name=m.value.trim();if(!name)return;f.hidden=true;show('owner','tell')
let r;try{r=await fetch('/api/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:join,name})})}catch{return show('lost','away')}
if(!r.ok)return show('ended','fresh');const{id,number}=await r.json();show('owner','tell',number)
for(let miss=0;;){await new Promise(f=>setTimeout(f,900));let s;try{s=await(await fetch('/api/join/'+id,{method:'POST'})).json();miss=0}catch{if(++miss>8)return show('lost','away');continue}
if(s.state==='allowed')return location.replace('/');if(s.state!=='waiting')return show(s.state==='denied'?'refused':'ended','fresh')}}}
const go=async()=>{if(join)return enter();if(!code)return ${guest ? "show('left','fresh')" : "show('start','none')"}
let r;try{r=await fetch('/api/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})})}catch{return show('lost','net')}
if(!r.ok)return show('gone','again');const{id,number}=await r.json();show('wait','same',number)
for(let miss=0;;){await new Promise(f=>setTimeout(f,900));let s;try{s=await(await fetch('/api/pair/'+id,{method:'POST'})).json();miss=0}catch{if(++miss>8)return show('lost','net');continue}
if(s.state==='allowed')return location.replace('/');if(s.state!=='waiting')return show(s.state==='denied'?'denied':'gone','again')}}
addEventListener('hashchange',()=>location.reload())
go()</script></body></html>`
