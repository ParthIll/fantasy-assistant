// The in-app chat: one self-contained page. Same engine as SMS, so the same
// commands and the same YES-code confirmations work here.
export const WEB_APP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Fantasy Assistant</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#14171c;--muted:#68707d;--me:#1f6feb;--meink:#fff;--line:#e3e6ea;--accent:#0f9d58}
@media (prefers-color-scheme:dark){:root{--bg:#0e1116;--card:#171b22;--ink:#e8ebf0;--muted:#8b93a1;--me:#2f81f7;--meink:#fff;--line:#262c36;--accent:#3fb950}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;height:100dvh;display:flex;flex-direction:column}
header{padding:14px 16px;border-bottom:1px solid var(--line);background:var(--card);display:flex;align-items:center;gap:10px}
header h1{font-size:17px;margin:0;flex:1}
.badge{font-size:12px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:2px 8px}
#log{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px;max-width:720px;width:100%;margin:0 auto}
.msg{max-width:85%;padding:9px 12px;border-radius:16px;white-space:pre-wrap;word-wrap:break-word}
.bot{background:var(--card);border:1px solid var(--line);align-self:flex-start;border-bottom-left-radius:4px}
.me{background:var(--me);color:var(--meink);align-self:flex-end;border-bottom-right-radius:4px}
.msg a{color:inherit}
#chips{display:flex;gap:6px;overflow-x:auto;padding:8px 16px;max-width:720px;width:100%;margin:0 auto}
#chips button{flex:none;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:999px;padding:6px 12px;font:inherit;font-size:14px;cursor:pointer}
form{display:flex;gap:8px;padding:10px 16px calc(10px + env(safe-area-inset-bottom));border-top:1px solid var(--line);background:var(--card)}
form>div{display:flex;gap:8px;max-width:720px;width:100%;margin:0 auto}
input{flex:1;min-width:0;font:inherit;padding:10px 14px;border-radius:999px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}
form button{font:inherit;border:0;border-radius:999px;padding:10px 16px;background:var(--accent);color:#fff;cursor:pointer}
</style>
</head>
<body>
<header><h1>Fantasy Assistant</h1><span class="badge" id="mode">…</span></header>
<div id="log"></div>
<div id="chips"></div>
<form id="f"><div><input id="q" autocomplete="off" placeholder="Ask about your league…" aria-label="Message"><button>Send</button></div></form>
<script>
const log=document.getElementById('log'),q=document.getElementById('q'),mode=document.getElementById('mode');
let pw=null;try{pw=localStorage.getItem('fa_pw')}catch(e){}
function add(text,who){const d=document.createElement('div');d.className='msg '+who;
  d.innerHTML=text.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])).replace(/https:\\/\\/[^\\s)]+/g,u=>'<a href="'+u+'" target="_blank" rel="noopener">'+u+'</a>');
  log.appendChild(d);log.scrollTop=log.scrollHeight}
async function api(path,body){const r=await fetch(path,{method:body?'POST':'GET',headers:{'content-type':'application/json',authorization:'Bearer '+(pw||'')},body:body?JSON.stringify(body):undefined});
  if(r.status===401){askPw();throw new Error('auth')}return r.json()}
function askPw(){pw=prompt('App password');try{localStorage.setItem('fa_pw',pw||'')}catch(e){}}
async function say(t){if(!t.trim())return;add(t,'me');q.value='';
  try{const r=await api('/api/chat',{text:t});add(r.reply||r.error,'bot')}catch(e){if(e.message!=='auth')add('Could not reach the server.','bot')}}
document.getElementById('f').onsubmit=e=>{e.preventDefault();say(q.value)};
for(const c of ['standings','matchup','my team','waivers','trending','trades','help']){const b=document.createElement('button');b.type='button';b.textContent=c;b.onclick=()=>say(c);document.getElementById('chips').appendChild(b)}
(async()=>{if(!pw)askPw();try{const s=await api('/api/status');mode.textContent=s.ai?'AI chat on':'Rules only';
  add('Hi! Ask about your league, find trades, or line up a pickup. I always ask for a YES code before any move.','bot')}catch(e){mode.textContent='Locked'}})();
</script>
</body>
</html>`;
