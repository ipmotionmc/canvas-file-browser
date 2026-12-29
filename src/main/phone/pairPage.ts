/** All that somebody without a pass gets to see. It carries nothing of the project or the application. */
export const pairPage = (nonce: string) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><link rel="icon" href="data:,"><title>唐伯虎</title>
<style nonce="${nonce}">:root{color-scheme:light dark;--ink:#1f2a30;--dim:#66737b;--bg:#f5f6f8;--card:#fff;--accent:#1d7a63}@media(prefers-color-scheme:dark){:root{--ink:#eceef2;--dim:#9aa3ad;--bg:#16171a;--card:#222327;--accent:#a99cf5}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"PingFang SC",sans-serif}
main{width:min(360px,100%);padding:32px 24px;border-radius:20px;background:var(--card);text-align:center;box-shadow:0 8px 32px #0000001a}h1{margin:0 0 8px;font-size:20px}p{margin:0;color:var(--dim);font-size:15px}
strong{display:block;margin:20px 0;font:600 52px/1 ui-monospace,Menlo,monospace;letter-spacing:.12em;color:var(--accent)}strong:empty{display:none}</style></head>
<body><main aria-live="polite"><h1 id="t"></h1><strong id="n"></strong><p id="d"></p></main>
<script nonce="${nonce}">
const l=navigator.language.toLowerCase(),i=l.startsWith('zh')?(/tw|hk|hant/.test(l)?1:0):2
const w={start:['连接电脑','連接電腦','Connect to your computer'],wait:['在电脑上点「允许」','在電腦上點「允許」','Choose Allow on your computer'],same:['确认电脑上显示的是同一个数字','確認電腦上顯示的是同一個數字','Check that your computer shows the same number'],
none:['请在电脑上打开「设置 → 手机访问」，扫描那里的二维码。','請在電腦上打開「設定 → 手機存取」，掃描那裡的 QR 碼。','On your computer, open Settings → Phone access and scan the code there.'],
denied:['电脑上没有允许','電腦上沒有允許','Not allowed on the computer'],gone:['二维码已失效','QR 碼已失效','This code has expired'],again:['请重新扫描电脑上的二维码。','請重新掃描電腦上的 QR 碼。','Scan the code on your computer again.'],lost:['连不上电脑','連不上電腦','Cannot reach the computer'],net:['确认手机和电脑在同一个 Wi-Fi，且「手机访问」已打开。','確認手機和電腦在同一個 Wi-Fi，且「手機存取」已開啟。','Check that both are on the same Wi-Fi and phone access is on.']}
const show=(t,d,n='')=>{document.getElementById('t').textContent=w[t][i];document.getElementById('d').textContent=w[d][i];document.getElementById('n').textContent=n}
const code=new URLSearchParams(location.hash.slice(1)).get('pair');history.replaceState(null,'','/')
const go=async()=>{if(!code)return show('start','none')
let r;try{r=await fetch('/api/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})})}catch{return show('lost','net')}
if(!r.ok)return show('gone','again');const{id,number}=await r.json();show('wait','same',number)
for(let miss=0;;){await new Promise(f=>setTimeout(f,900));let s;try{s=await(await fetch('/api/pair/'+id,{method:'POST'})).json();miss=0}catch{if(++miss>8)return show('lost','net');continue}
if(s.state==='allowed')return location.replace('/');if(s.state!=='waiting')return show(s.state==='denied'?'denied':'gone','again')}}
addEventListener('hashchange',()=>location.reload())
go()</script></body></html>`
