// The in-app messenger: one self-contained page that works like a texting app
// on a phone (and can be added to the home screen). Same engine as SMS, so the
// same commands and YES-code confirmations work here, with tap-to-confirm buttons.

export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#0f7b4b"/><g transform="rotate(-35 256 256)"><ellipse cx="256" cy="256" rx="178" ry="104" fill="#8a4b22"/><path d="M118 256h276" stroke="#fff" stroke-width="14" stroke-linecap="round"/><path d="M196 226v60M226 226v60M256 226v60M286 226v60M316 226v60" stroke="#fff" stroke-width="12" stroke-linecap="round"/></g></svg>`;

export const MANIFEST = JSON.stringify({
  name: "Fantasy Assistant",
  short_name: "Fantasy",
  start_url: "/",
  display: "standalone",
  background_color: "#0b0d10",
  theme_color: "#0f7b4b",
  icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }],
});

export const WEB_APP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="theme-color" content="#0f7b4b">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Fantasy">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg">
<link rel="apple-touch-icon" href="/icon.svg">
<title>Fantasy Assistant</title>
<style>
:root{
  --bg:#f2f3f5;--surface:#fff;--ink:#121418;--muted:#6b7280;--line:#e4e6ea;
  --me:#0f7b4b;--me-ink:#fff;--bot:#fff;--accent:#0f7b4b;--accent-soft:#e3f3ea;--warn:#b45309;--danger:#b91c1c;
}
@media (prefers-color-scheme:dark){:root{
  --bg:#0b0d10;--surface:#14171c;--ink:#e9ecf1;--muted:#8c94a3;--line:#242a33;
  --me:#16a34a;--me-ink:#fff;--bot:#1b1f26;--accent:#22c55e;--accent-soft:#12301f;--warn:#f59e0b;--danger:#ef4444;
}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{height:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;flex-direction:column;height:100dvh;overflow:hidden}
button{font:inherit;cursor:pointer}
.wrap{max-width:720px;width:100%;margin:0 auto}
header{background:var(--surface);border-bottom:1px solid var(--line);padding:calc(10px + env(safe-area-inset-top)) 16px 10px}
header .wrap{display:flex;align-items:center;gap:12px}
.avatar{width:40px;height:40px;border-radius:50%;flex:none;background:url(/icon.svg) center/cover}
.who{flex:1;min-width:0}
.who b{display:block;font-size:16px}
.who span{display:block;font-size:13px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.iconbtn{border:0;background:none;color:var(--muted);padding:8px;border-radius:8px;font-size:14px}
#log{flex:1;overflow-y:auto;padding:12px 16px 8px;overscroll-behavior:contain}
#log .wrap{display:flex;flex-direction:column;gap:4px}
.day{align-self:center;font-size:12px;color:var(--muted);margin:10px 0 4px}
.msg{max-width:82%;padding:8px 12px;border-radius:18px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:15.5px}
.bot{background:var(--bot);border:1px solid var(--line);align-self:flex-start;border-bottom-left-radius:6px}
.me{background:var(--me);color:var(--me-ink);align-self:flex-end;border-bottom-right-radius:6px}
.me + .bot,.bot + .me{margin-top:6px}
.time{font-size:11px;color:var(--muted);margin:0 6px 4px}
.time.r{align-self:flex-end}.time.l{align-self:flex-start}
.linkbtn{display:inline-block;margin-top:8px;padding:7px 12px;border-radius:999px;background:var(--accent-soft);color:var(--accent);text-decoration:none;font-weight:600;font-size:14px}
.card{align-self:flex-start;max-width:82%;background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:12px;margin-top:4px}
.card .k{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--warn);font-weight:700}
.card .s{margin:4px 0 10px;font-weight:600}
.card .row{display:flex;gap:8px}
.card button{flex:1;border:0;border-radius:12px;padding:10px;font-weight:600}
.ok{background:var(--accent);color:#fff}.no{background:var(--bg);color:var(--ink);border:1px solid var(--line)!important}
.card .t{font-size:12px;color:var(--muted);margin-top:8px}
.card.done{opacity:.6}.card.done .row{display:none}
.typing{align-self:flex-start;background:var(--bot);border:1px solid var(--line);border-radius:18px;padding:10px 14px;display:flex;gap:4px;align-items:center}
.typing i{width:7px;height:7px;border-radius:50%;background:var(--muted);animation:b 1.2s infinite}
.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}
.typing small{margin-left:8px;color:var(--muted)}
@keyframes b{0%,60%,100%{opacity:.3;transform:none}30%{opacity:1;transform:translateY(-3px)}}
#chips{padding:6px 16px 0}
#chips .wrap{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding-bottom:6px}
#chips .wrap::-webkit-scrollbar{display:none}
#chips button{flex:none;border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:7px 13px;font-size:14px}
footer{background:var(--surface);border-top:1px solid var(--line);padding:8px 12px calc(8px + env(safe-area-inset-bottom))}
footer .wrap{display:flex;gap:8px;align-items:flex-end}
.credit{font-size:11px;color:var(--muted);text-align:center;padding-top:6px}
.credit a{color:inherit}
textarea{flex:1;min-width:0;resize:none;max-height:120px;font:inherit;font-size:16px;line-height:1.35;padding:9px 14px;border-radius:20px;border:1px solid var(--line);background:var(--bg);color:var(--ink);outline:none}
textarea:focus{border-color:var(--accent)}
#send{flex:none;width:40px;height:40px;border-radius:50%;border:0;background:var(--accent);color:#fff;display:grid;place-items:center}
#send:disabled{opacity:.4}
#lock{position:fixed;inset:0;background:var(--bg);display:none;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center}
#lock.on{display:flex}
#lock .avatar{width:72px;height:72px}
#lock h1{margin:0;font-size:22px}
#lock p{margin:0;color:var(--muted);max-width:300px}
#lock form{display:flex;flex-direction:column;gap:10px;width:100%;max-width:300px}
#lock input{font:inherit;font-size:16px;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:var(--surface);color:var(--ink)}
#lock button{border:0;border-radius:12px;padding:12px;background:var(--accent);color:#fff;font-weight:600}
#lock .err{color:var(--danger);font-size:14px;min-height:1em}
</style>
</head>
<body>
<header><div class="wrap">
  <div class="avatar" aria-hidden="true"></div>
  <div class="who"><b>Fantasy Assistant</b><span id="sub">Connecting…</span></div>
  <button class="iconbtn" id="clear" title="Clear conversation">Clear</button>
</div></header>
<main id="log" aria-live="polite"><div class="wrap" id="msgs"></div></main>
<nav id="chips"><div class="wrap"></div></nav>
<footer><form id="f" class="wrap">
  <textarea id="q" rows="1" placeholder="Message" aria-label="Message" enterkeyhint="send"></textarea>
  <button id="send" aria-label="Send"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
</form><div class="credit">Trade values from <a href="https://fantasycalc.com" target="_blank" rel="noopener">FantasyCalc.com</a>. Stats and projections from Sleeper and nflverse.</div></footer>
<div id="lock"><div class="avatar"></div><h1>Fantasy Assistant</h1><p>Enter the app password you set on Render.</p>
  <form id="lf"><input id="pw" type="password" autocomplete="current-password" placeholder="Password" aria-label="Password"><button>Unlock</button><div class="err" id="err"></div></form></div>
<script>
const $=id=>document.getElementById(id);
const msgs=$('msgs'),log=$('log'),q=$('q'),send=$('send'),sub=$('sub');
const store={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
let pw=store.get('fa_pw',''),history=store.get('fa_hist',[]),busy=false;

function esc(s){return s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function fmtTime(t){return new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}
function fmtDay(t){const d=new Date(t),n=new Date();return d.toDateString()===n.toDateString()?'Today':d.toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'})}
function scroll(){log.scrollTop=log.scrollHeight}
let lastDay=null;
function render(m){
  const day=fmtDay(m.t);if(day!==lastDay){lastDay=day;const d=document.createElement('div');d.className='day';d.textContent=day;msgs.appendChild(d)}
  if(m.who==='card')return renderCard(m);
  const el=document.createElement('div');el.className='msg '+m.who;
  const links=[];
  let html=esc(m.text).replace(/\\s*https:\\/\\/[^\\s)]+/g,u=>{links.push(u.trim());return ''});
  el.innerHTML=html;
  for(const u of links){const a=document.createElement('a');a.className='linkbtn';a.href=u;a.target='_blank';a.rel='noopener';a.textContent=u.includes('sleeper.com')?'Open in Sleeper ↗':'Open link ↗';el.appendChild(document.createElement('br'));el.appendChild(a)}
  msgs.appendChild(el);
  const tm=document.createElement('div');tm.className='time '+(m.who==='me'?'r':'l');tm.textContent=(m.tag?m.tag+' · ':'')+fmtTime(m.t);msgs.appendChild(tm);
}
function renderCard(m){
  const c=document.createElement('div');c.className='card'+(m.done||Date.now()>m.p.expiresAt?' done':'');
  c.innerHTML='<div class="k">'+(m.p.kind==='trade'?'Trade offer':'Waiver move')+' · needs your OK</div><div class="s">'+esc(m.p.summary)+'</div><div class="row"><button class="ok">Confirm</button><button class="no">Cancel</button></div><div class="t"></div>';
  const t=c.querySelector('.t');
  const tick=()=>{const left=m.p.expiresAt-Date.now();if(m.done){t.textContent=m.done;return}
    if(left<=0){t.textContent='Expired';c.classList.add('done');return}
    t.textContent='Expires in '+Math.ceil(left/60000)+' min · code '+m.p.code;setTimeout(tick,15000)};
  tick();
  c.querySelector('.ok').onclick=()=>{finish(m,'Confirmed');say('YES '+m.p.code)};
  c.querySelector('.no').onclick=()=>{finish(m,'Cancelled');say('no')};
  msgs.appendChild(c);
}
function finish(m,label){m.done=label;save();msgs.innerHTML='';lastDay=null;history.forEach(render);scroll()}
function save(){history=history.slice(-200);store.set('fa_hist',history)}
function push(m){history.push(m);save();render(m);scroll()}

let typingEl=null,slowTimer=null;
function typing(on){
  if(on){typingEl=document.createElement('div');typingEl.className='typing';typingEl.innerHTML='<i></i><i></i><i></i>';msgs.appendChild(typingEl);scroll();
    const note=(t)=>{if(!typingEl)return;let s=typingEl.querySelector('small');if(!s){s=document.createElement('small');typingEl.appendChild(s)}s.textContent=t;scroll()};
    slowTimer=setTimeout(()=>{note('Thinking…');slowTimer=setTimeout(()=>note('Still working. The server may be waking up…'),20000)},4000)}
  else{clearTimeout(slowTimer);typingEl&&typingEl.remove();typingEl=null}
}
async function api(path,body){
  const r=await fetch(path,{method:body?'POST':'GET',headers:{'content-type':'application/json',authorization:'Bearer '+pw},body:body?JSON.stringify(body):undefined});
  if(r.status===401){lock('Wrong password, try again.');throw new Error('auth')}
  if(!r.ok)throw new Error('http '+r.status);
  return r.json();
}
async function say(text){
  text=text.trim();if(!text||busy)return;
  busy=true;send.disabled=true;q.value='';grow();
  // Any older open card is replaced by whatever comes next.

  push({who:'me',text,t:Date.now()});typing(true);
  try{const r=await api('/api/chat',{text});typing(false);
    let reply=r.reply||r.error||'(no answer)';
    // A new move replaces an older open card.
    for(const m of history)if(m.who==='card'&&!m.done&&(!r.pending||m.p.code!==r.pending.code))m.done=/^yes/i.test(text)?'Confirmed':/^no$/i.test(text)?'Cancelled':'Replaced';
    if(r.pending)reply=reply.replace(/\\n?Reply YES [A-Z]{4}[^\\n]*$/,'').trim(); // the card has the buttons
    const tag=r.ai&&r.source==='fallback'?'AI unavailable · basic answer':r.ai&&r.source==='rules'?'Quick answer':'';
    if(r.source==='fallback')reply=reply.replace(/^\\(AI is unavailable[^\\n]*\\)\\n/,'');
    push({who:'bot',text:reply,tag,t:Date.now()});
    // Show a card once per staged move (the AI may also stage one from a normal question).
    const shown=history.some(m=>m.who==='card'&&m.p.code===(r.pending&&r.pending.code));
    if(r.pending&&!shown)push({who:'card',p:r.pending,t:Date.now()});
  }catch(e){typing(false);if(e.message!=='auth')push({who:'bot',text:'I couldn\\'t reach the server. Check your connection and try again.',t:Date.now()})}
  busy=false;send.disabled=false;
}
function grow(){q.style.height='auto';q.style.height=Math.min(q.scrollHeight,120)+'px'}
q.addEventListener('input',grow);
q.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();say(q.value)}});
$('f').onsubmit=e=>{e.preventDefault();say(q.value)};
$('clear').onclick=()=>{if(!history.length)return;history=[];save();msgs.innerHTML='';lastDay=null;greet()};
const chips=[['Standings','standings'],['My matchup','matchup'],['My team','my team'],['Waivers','waivers'],['Trending','trending'],['Trade ideas','trades'],['Help','help']];
for(const [label,cmd] of chips){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=()=>say(cmd);document.querySelector('#chips .wrap').appendChild(b)}

function lock(msg){$('lock').classList.add('on');$('err').textContent=msg||'';$('pw').focus()}
$('lf').onsubmit=async e=>{e.preventDefault();pw=$('pw').value;store.set('fa_pw',pw);$('lock').classList.remove('on');start()};
function greet(){push({who:'bot',text:'Hey! Ask about your league, find trades, or line up a pickup. Tap a button below or type something like "pick up Jaylen Warren drop Zay Jones". I always ask you to confirm before any move.',t:Date.now()})}
async function start(){
  sub.textContent='Connecting…';
  try{const s=await api('/api/status');
    sub.textContent=[s.league,s.team].filter(Boolean).join(' · ')+(s.ai?' · AI on':'');
    msgs.innerHTML='';lastDay=null;history.forEach(render);if(!history.length)greet();scroll();
  }catch(e){if(e.message!=='auth')sub.textContent='Offline, retrying…',setTimeout(start,4000)}
}
if(!pw)lock();else start();
</script>
</body>
</html>`;
