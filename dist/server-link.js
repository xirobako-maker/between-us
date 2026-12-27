/* Server link. When the page is served by server/index.mjs, the conversation, his status and his text
   photos come from the server and stay live. Served by the plain static server (or opened as a file)
   /api/status is missing and nothing on the page changes.
   Uses the shared globals of chat-settings.js: entries, prefs, demoMode, writeEntries, renderEntries, scrollLatest. */
(()=>{
const OUTBOX='between-outbox',BEFORE='between-entries-before-server';
const $=s=>document.querySelector(s);
const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
const readJSON=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return fallback;}};
let linked=false,source=null,status=null,flushing=false;
/* His clock follows hers: the server is told her phone's time zone with every request. */
const zone=()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch{return '';}};

const api=async(path,options={})=>{
 const response=await fetch(path,{credentials:'same-origin',...options,headers:{'Content-Type':'application/json','X-Time-Zone':zone(),...(options.headers||{})}});
 if(response.status===401){showLogin();throw new Error('login required');}
 if(!response.ok)throw new Error('server '+response.status);
 return response.json();
};
const setDraftStatus=text=>{const el=$('#draft-status');if(el)el.textContent=text;};

/* --- messages --- */
const toEntry=m=>({id:String(m.id),role:m.role==='assistant'?'assistant':'user',text:String(m.text).slice(0,4000),date:new Date(m.date).toISOString(),edited:false,...(m.role==='assistant'&&m.audio&&Number(m.audio.ms)>0?{audio:{ms:Math.round(Number(m.audio.ms))}}:{})});
function syncMessages(list){
 const server=list.map(toEntry),ids=new Set(server.map(e=>e.id));
 const outbox=readJSON(OUTBOX,[]),waiting=outbox.filter(e=>!ids.has(e.id)).map(toEntry);
 // Whatever was written on this device before it was linked is kept aside once, not thrown away.
 const localOnly=entries.filter(e=>!ids.has(e.id)&&!outbox.some(o=>o.id===e.id));
 if(localOnly.length&&!localStorage.getItem(BEFORE)){try{localStorage.setItem(BEFORE,JSON.stringify(localOnly));}catch{}}
 const next=[...server,...waiting].sort((a,b)=>a.date.localeCompare(b.date));
 if(writeEntries(next)){if(next.length)demoMode=false;renderEntries();scrollLatest();}
}
function addLive(m){
 if(entries.some(e=>e.id===m.id))return;
 const next=[...entries,toEntry(m)].sort((a,b)=>a.date.localeCompare(b.date));
 if(!writeEntries(next))return;
 demoMode=false;renderEntries();
 const onChat=document.body.dataset.page==='talk'&&!document.hidden;
 if(onChat)scrollLatest();
 else if(m.role==='assistant')toast(`${prefs.partnerName||'他'}：${m.audio?'[语音]':m.text.slice(0,40)}`);
}
async function flush(){
 if(!linked||flushing)return;flushing=true;
 const pending=readJSON(OUTBOX,[]);
 try{
  for(const item of pending){
   await api('/api/messages',{method:'POST',body:JSON.stringify({id:item.id,text:item.text})});
   localStorage.setItem(OUTBOX,JSON.stringify(readJSON(OUTBOX,[]).filter(x=>x.id!==item.id)));
  }
  if(pending.length)setDraftStatus('已送出');
 }catch(error){if(error.message!=='login required')setDraftStatus('还没送出去 · 连上后会自动补发');}
 finally{flushing=false;}
}
// Called by chat-settings.js right after a new message of hers is saved on this device.
function send(entry){
 if(!linked)return false;
 const outbox=readJSON(OUTBOX,[]);
 if(!outbox.some(x=>x.id===entry.id))outbox.push({id:entry.id,text:entry.text,date:entry.date});
 try{localStorage.setItem(OUTBOX,JSON.stringify(outbox));}catch{}
 setDraftStatus('送出中…');flush();return true;
}

/* --- typing --- */
const typing=node('div','messages typing-slot');typing.hidden=true;typing.setAttribute('aria-hidden','true');
{const a=node('article','message incoming typing-indicator'),face=node('img','message-avatar'),c=node('div','message-content'),b=node('div','message-bubble');
 face.dataset.avatar='partner';face.alt='';b.append(node('span','typing-dot'),node('span','typing-dot'),node('span','typing-dot'));c.append(b);a.append(face,c);typing.append(a);}
$('#entries')?.after(typing);
function showTyping(on){
 typing.hidden=!on;
 if(on){const face=typing.querySelector('img'),src=document.querySelector('[data-avatar="partner"]:not(.typing-slot img)')?.src;if(src)face.src=src;if(document.body.dataset.page==='talk')scrollLatest();}
}

/* --- live events --- */
function open(){
 source?.close();
 source=new EventSource('/api/events');
 source.addEventListener('hello',async()=>{try{await refresh();flush();}catch{}});
 source.addEventListener('message',e=>addLive(JSON.parse(e.data)));
 source.addEventListener('presence',e=>{try{window.betweenPresence?.restore([JSON.parse(e.data)]);}catch{}});
 source.addEventListener('word-photo',e=>{try{window.betweenWordPhotos?.restore([JSON.parse(e.data)]);}catch{}});
 source.addEventListener('voice',e=>{try{window.betweenVoices?.add(JSON.parse(e.data));}catch{}});
 source.addEventListener('world',e=>{try{window.betweenPresence?.setWorld(JSON.parse(e.data));}catch{}});
 source.addEventListener('mail',e=>{try{const m=JSON.parse(e.data);setMails([...mails.filter(x=>x.id!==m.id),m]);}catch{}});
 source.addEventListener('meeting',e=>{try{window.betweenMeetings?.update(JSON.parse(e.data));}catch{}});
 source.addEventListener('round',e=>{
  const r=JSON.parse(e.data);
  showTyping(Boolean(r.running&&r.kind==='reply'));
  window.betweenMeetings?.setRunning(Boolean(r.running));
  if(r.link)window.betweenMeetings?.setLink(r.link);
  if(!r.running&&r.error)setDraftStatus('这一轮没接通 · 稍后会自动再试');
 });
 source.onerror=async()=>{showTyping(false);try{const s=await (await fetch('/api/status',{credentials:'same-origin'})).json();if(!s.authed){source.close();showLogin();}}catch{}};
}
async function refresh(){
 const state=await api('/api/state');
 syncMessages(state.messages||[]);
 try{window.betweenPresence?.restore(state.presence||[],{replace:true});}catch{}
 try{window.betweenWordPhotos?.restore(state.wordPhotos||[],{replace:true});}catch{}
 try{window.betweenVoices?.set(state.voices||[]);}catch{}
 try{if(Array.isArray(state.world))window.betweenPresence?.setWorld(state.world,{replace:true});}catch{}
 setMails(state.mails||[]);
 try{window.betweenMeetings?.set(state.meetings||[],{link:state.link});window.betweenMeetings?.setRunning(Boolean(state.running));}catch{}
 showTyping(Boolean(state.running));
 if(state.lastError&&!state.running)setDraftStatus('上一轮没接通 · 稍后会自动再试');
}
async function connect(){
 linked=true;document.body.classList.add('server-linked');
 const label=$('#demo-label');if(label)label.textContent='示例片段';
 const note=$('#link-note');if(note)note.textContent='已连上服务器：对话、他的在场和文字照片都存在服务器上，这台设备留一份副本。'+(status?.memory?'记忆页可以看他记得的事（只读）。':'');
 setDraftStatus('已连接');
 markRows();setupPush();reportSeen();
 await refresh();open();flush();
 // A room opened before the link came up (straight from #piece-…) gets its server parts now.
 const letters=document.querySelector('.feature-within .feature-body');if(letters&&!letters.querySelector('.mail-tabs'))decorateLetterRoom(letters);
 const memory=document.querySelector('.feature-touch .feature-body');if(memory&&!memory.querySelector('.memory-source'))decorateMemoryRoom(memory);
}

/* --- settings: what is connected --- */
function markRows(){
 const rows=[...document.querySelectorAll('section[aria-labelledby="home-heading"] .connection-row:not(.push-row)')];
 const set=(row,text)=>{const s=row?.querySelector('span:last-child');if(s){s.className='online';s.innerHTML='<i></i>';s.append(text);}};
 set(rows[0],'已接入');set(rows[1],status?.memory?'已接入':'世界已接入 · 记忆未接入');
}

/* --- her page in front: his messages are not pushed while she is looking --- */
let seenTimer=null;
function reportSeen(){
 const tell=()=>{if(!linked)return;fetch('/api/seen',{method:'POST',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({visible:document.visibilityState==='visible'})}).catch(()=>{});};
 if(seenTimer)return;tell();
 // While she types, the server holds his reply (she may be writing the next one). One ping every 3 s at most.
 let typedAt=0;
 document.getElementById('message')?.addEventListener('input',e=>{
  if(!linked||!e.target.value.trim()||Date.now()-typedAt<3000)return;
  typedAt=Date.now();
  fetch('/api/typing',{method:'POST',credentials:'same-origin',keepalive:true}).catch(()=>{});
 });
 document.addEventListener('visibilitychange',tell);window.addEventListener('pagehide',()=>{if(linked)fetch('/api/seen',{method:'POST',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json'},body:'{"visible":false}'}).catch(()=>{});});
 seenTimer=setInterval(()=>{if(document.visibilityState==='visible')tell();},30000);
}

/* --- notifications (Web Push). On iPhone only from the Home Screen app. --- */
const pushRow=node('div','connection-row push-row');
const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const ios=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const b64ToBytes=b=>{const s=atob(b.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-b.length%4)%4));return Uint8Array.from(s,c=>c.charCodeAt(0));};
async function registration(){return navigator.serviceWorker.register('/sw.js',{scope:'/'}).then(()=>navigator.serviceWorker.ready);}
function pushButtons(label,buttons,note){
 pushRow.replaceChildren(node('span','',label));
 const box=node('span','push-actions');
 for(const [text,fn] of buttons){const b=node('button','push-button',text);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await fn();}catch(e){toast?.(e.message||'没开成');}b.disabled=false;});box.append(b);}
 if(!buttons.length)box.append(node('span','offline',note||''));
 pushRow.append(box);
 const n=$('#push-note');if(n)n.textContent=buttons.length&&note?note:'';
}
async function setupPush(){
 const section=$('#link-note');if(!section)return;
 if(!pushRow.isConnected){section.before(pushRow);const n=node('p','section-note','');n.id='push-note';pushRow.after(n);}
 if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)){
  pushButtons('通知',[],ios()&&!standalone()?'先添加到主屏幕':'这个浏览器不支持');
  const n=$('#push-note');if(n)n.textContent=ios()&&!standalone()?'iPhone 上要先在 Safari 里点「分享 → 添加到主屏幕」，再从主屏幕打开，才能收到他的消息通知。':'';
  return;
 }
 if(Notification.permission==='denied'){pushButtons('通知',[],'被关掉了');const n=$('#push-note');if(n)n.textContent=ios()?'通知被系统关掉了：到 iPhone「设置 → 通知 → BETWEEN US」里打开，再回来。':'通知被浏览器拦下了：到浏览器的网站设置里允许这个网站的通知，再回来。';return;}
 const reg=await registration();
 const sub=await reg.pushManager.getSubscription();
 let known=false;
 if(sub){try{known=(await api('/api/push?endpoint='+encodeURIComponent(sub.endpoint))).subscribed;}catch{}}
 if(sub&&known)pushButtons('通知 · 已开启',[['试一条',testPush],['关闭',turnOff]],'他发消息时，这台设备会收到通知（你正看着页面时不会）。');
 else pushButtons('通知',[['开启',turnOn]],'他发消息时提醒你。');
}
async function turnOn(){
 const permission=await Notification.requestPermission();
 if(permission!=='granted'){await setupPush();return;}
 const reg=await registration();
 const {publicKey}=await api('/api/push');
 let sub=await reg.pushManager.getSubscription();
 if(sub){const key=sub.options?.applicationServerKey;const same=key&&new Uint8Array(key).join()===b64ToBytes(publicKey).join();if(!same){await sub.unsubscribe();sub=null;}}
 sub||=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64ToBytes(publicKey)});
 await api('/api/push/subscribe',{method:'POST',body:JSON.stringify({subscription:sub.toJSON(),title:prefs?.partnerName||''})});
 toast?.('通知已开启');await setupPush();
}
async function turnOff(){
 const reg=await registration();const sub=await reg.pushManager.getSubscription();
 if(sub){await api('/api/push/unsubscribe',{method:'POST',body:JSON.stringify({endpoint:sub.endpoint})}).catch(()=>{});await sub.unsubscribe().catch(()=>{});}
 toast?.('通知已关闭');await setupPush();
}
async function testPush(){
 const r=await api('/api/push/test',{method:'POST',body:'{}'});
 toast?.(r.results?.includes('sent')?'已发出，锁屏看看':'没发出去，稍后再试');
}

/* --- login --- */
const login=node('dialog','server-login');login.setAttribute('aria-labelledby','server-login-title');
login.innerHTML='<form method="dialog"><p class="server-login-kicker">BETWEEN US</p><h2 id="server-login-title">输入密码</h2><p class="server-login-copy">这台服务器上的对话需要密码。</p><input class="feature-field" type="password" autocomplete="current-password" required aria-label="密码"><p class="server-login-error" role="alert"></p><div class="confirm-actions"><button type="submit" class="pill pill-solid">进入</button></div></form>';
document.body.append(login);
login.addEventListener('cancel',e=>e.preventDefault());
login.querySelector('form').addEventListener('submit',async e=>{
 e.preventDefault();const input=login.querySelector('input'),error=login.querySelector('.server-login-error');error.textContent='';
 try{
  const r=await fetch('/api/login',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:input.value})});
  if(!r.ok){error.textContent=r.status===401?'密码不对。':'暂时连不上服务器。';input.select();return;}
  input.value='';login.close();await connect();
 }catch{error.textContent='暂时连不上服务器。';}
});
function showLogin(){linked=false;source?.close();if(!login.open)login.showModal();setTimeout(()=>login.querySelector('input').focus(),50);}

/* --- his memories (read-only) on the 02 page --- */
function decorateMemoryRoom(root){
 if(!status?.memory||!root)return;
 const own=[...root.children];
 const tabs=node('div','memory-source');tabs.setAttribute('role','tablist');
 const mine=node('button','',"我记下的"),his=node('button','',"他记得的");
 const panel=node('div','his-memories');panel.hidden=true;
 for(const b of [mine,his]){b.type='button';b.setAttribute('role','tab');tabs.append(b);}
 const select=showHis=>{mine.setAttribute('aria-selected',String(!showHis));his.setAttribute('aria-selected',String(showHis));own.forEach(el=>el.hidden=showHis);panel.hidden=!showHis;if(showHis)loadHis(panel);};
 mine.onclick=()=>select(false);his.onclick=()=>select(true);
 root.prepend(tabs);root.append(panel);select(false);
}
async function loadHis(panel){
 panel.replaceChildren(node('p','feature-subtitle','他自己留下的记忆。这里只能看。'),node('p','feature-empty','正在翻找…'));
 try{
  const r=await api('/api/memories');
  panel.lastChild.remove();
  if(!r.memories?.length){const empty=node('p','feature-empty','他还没有留下记忆。');panel.append(empty);return;}
  for(const m of r.memories){
   const card=node('article','memory-card his-memory'+(m.pinned?' pinned':''));
   const meta=[m.created?.slice(0,10),m.domain].filter(Boolean).join(' · ');
   if(meta)card.append(node('time','',meta));
   if(m.title)card.append(node('h2','',m.title));
   card.append(node('p','',m.text||''));
   panel.append(card);
  }
 }catch(error){panel.lastChild.textContent=error.message==='login required'?'请先登录。':'记忆库暂时连不上。';}
}

// LETTERS — the mailbox: mail from him and from people in his world, her own mail, and (from before) letters
// sealed on this device. Mail lives on the server; sealed letters stay local.
let mails=[],mailView=null;
const himName=()=>prefs?.partnerName||'他';
const who=x=>x==='him'?himName():x==='her'?'我':x;
const when=v=>{try{return new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v));}catch{return '';}};
function setMails(list){
 mails=list.filter(m=>m&&m.id).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 document.body.classList.toggle('has-unread-mail',mails.some(m=>m.to==='her'&&!m.readAt));
 mailView?.draw();
}
const mailDialog=node('dialog','letter-read-dialog mail-read-dialog');document.body.append(mailDialog);
function decorateLetterRoom(root){
 if(!linked||!root)return;
 const own=[...root.children];
 const tabs=node('div','memory-source mail-tabs');tabs.setAttribute('role','tablist');
 const names={inbox:'收件',sent:'已发送',sealed:'未寄出'},buttons={};
 for(const k of Object.keys(names)){const b=node('button','',names[k]);b.type='button';b.setAttribute('role','tab');b.onclick=()=>select(k);buttons[k]=b;tabs.append(b);}
 const panel=node('div','mailbox');
 const bar=node('div','letter-intro');bar.append(node('span','','MAIL / BETWEEN US'));
 const write=node('button','pill','写一封邮件');write.type='button';write.onclick=()=>compose();bar.append(write);
 const form=node('form','letter-form mail-form');form.hidden=true;
 form.innerHTML='<label class="mail-to-row"><span>收件人</span><select id="mail-to"></select></label><label class="sr-only" for="mail-subject">主题</label><input id="mail-subject" maxlength="120" placeholder="主题"><label class="sr-only" for="mail-body">内容</label><textarea id="mail-body" maxlength="10000" placeholder="想写的话。"></textarea><div class="letter-stamp"><button type="button" class="mail-cancel">先不写了</button><button type="submit" class="pill pill-solid">寄出</button></div>';
 const list=node('div','letter-list mail-list'),note=node('p','feature-status');note.setAttribute('role','status');
 panel.append(bar,form,list,note);
 let tab='inbox',replyTo=null;
 function compose(to='him',subject='',reply=null){
  const select=form.querySelector('#mail-to');select.replaceChildren();
  const people=[...new Set(mails.filter(m=>m.to==='her'&&m.from!=='him').map(m=>m.from))];
  for(const v of ['him',...people]){const o=node('option','',who(v));o.value=v;select.append(o);}
  select.value=to;form.querySelector('#mail-subject').value=subject;replyTo=reply;form.hidden=false;
  form.querySelector(subject?'#mail-body':'#mail-subject').focus();
 }
 form.querySelector('.mail-cancel').onclick=()=>{form.reset();form.hidden=true;replyTo=null;};
 form.onsubmit=async e=>{
  e.preventDefault();
  const text=form.querySelector('#mail-body').value.trim();if(!text){form.querySelector('#mail-body').focus();return;}
  const send=form.querySelector('button[type=submit]');send.disabled=true;
  try{
   const r=await api('/api/mail',{method:'POST',body:JSON.stringify({id:crypto.randomUUID(),to:form.querySelector('#mail-to').value,subject:form.querySelector('#mail-subject').value.trim(),text,replyTo})});
   setMails([...mails.filter(x=>x.id!==r.mail.id),r.mail]);form.reset();form.hidden=true;replyTo=null;select('sent');note.textContent='已寄出。';
  }catch{note.textContent='没寄出去，稍后再试。';}
  finally{send.disabled=false;}
 };
 function open(m){
  mailDialog.replaceChildren();
  mailDialog.append(node('p','feature-label',`${who(m.from)} → ${who(m.to)} · ${when(m.date)}`),node('h2','',m.subject||'（无主题）'),node('p','letter-read-body',m.text));
  const actions=node('div','feature-actions');
  if(m.to==='her'){const b=node('button','pill pill-small','回信');b.type='button';b.onclick=()=>{mailDialog.close();select('inbox');compose(m.from,/^re:/i.test(m.subject||'')?m.subject:`Re: ${m.subject||''}`.trim(),m.id);};actions.append(b);}
  const close=node('button','feature-button','合上');close.type='button';close.onclick=()=>mailDialog.close();actions.append(close);
  mailDialog.append(actions);mailDialog.showModal();
  if(m.to==='her'&&!m.readAt){setMails(mails.map(x=>x.id===m.id?{...x,readAt:new Date().toISOString()}:x));api('/api/mail/read',{method:'POST',body:JSON.stringify({ids:[m.id]})}).catch(()=>{});}
 }
 function draw(){
  const unread=mails.filter(m=>m.to==='her'&&!m.readAt).length;
  buttons.inbox.textContent=unread?`收件 · ${unread}`:'收件';
  if(tab==='sealed')return;
  const rows=mails.filter(m=>tab==='inbox'?m.to==='her':m.from==='her').reverse();
  list.replaceChildren();
  if(!rows.length){list.append(node('p','feature-empty',tab==='inbox'?'还没有收到邮件。':'还没有寄出过邮件。'));return;}
  for(const m of rows){
   const b=node('button','sealed-letter mail-row'+(m.to==='her'&&!m.readAt?' unread':''));b.type='button';b.onclick=()=>open(m);
   b.append(node('strong','',m.subject||'（无主题）'),node('span','',`${tab==='inbox'?'来自 '+who(m.from):'寄给 '+who(m.to)} · ${when(m.date)}`));
   list.append(b);
  }
 }
 function select(k){tab=k;for(const [key,b] of Object.entries(buttons))b.setAttribute('aria-selected',String(key===k));own.forEach(el=>el.hidden=k!=='sealed');panel.hidden=k==='sealed';note.textContent='';draw();}
 root.prepend(tabs);root.append(panel);
 mailView={draw,get alive(){return root.isConnected;}};
 select('inbox');
}

window.betweenServer={send,decorateMemoryRoom,decorateLetterRoom,get linked(){return linked;}};

(async()=>{
 try{
  const r=await fetch('/api/status',{credentials:'same-origin'});
  if(!r.ok||!(r.headers.get('content-type')||'').includes('application/json'))return;
  status=await r.json();
  if(!status.authed){showLogin();return;}
  await connect();
 }catch{}
})();
window.addEventListener('online',flush);
})();

// Japanese text gets lang="ja", so kanji and kana come from the same Japanese font. The page is lang="zh-CN":
// without this, phones without the Chinese serif fill kanji from a Chinese font and kana from a Japanese one.
(()=>{
 const KANA=/[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/;
 const SKIP=new Set(['SCRIPT','STYLE','svg','path','TEXTAREA','INPUT']);
 // Only the element whose own text has kana: never a container (body once got marked by a passing toast).
 const ownKana=el=>[...el.childNodes].some(n=>n.nodeType===3&&KANA.test(n.data));
 const mark=el=>{
  if(!el||SKIP.has(el.tagName)||el===document.body||el===document.documentElement)return;
  const ja=ownKana(el);
  if(ja&&el.lang!=='ja'){el.lang='ja';el.dataset.autoLang='1';}
  else if(!ja&&el.dataset.autoLang){el.removeAttribute('lang');delete el.dataset.autoLang;}
 };
 const scan=root=>{
  if(root.nodeType===3){mark(root.parentElement);return;}
  if(root.nodeType!==1)return;
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:n=>KANA.test(n.data)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT});
  for(let n=walker.nextNode();n;n=walker.nextNode())mark(n.parentElement);
 };
 scan(document.body);
 new MutationObserver(list=>{
  for(const m of list){
   if(m.type==='characterData'){mark(m.target.parentElement);continue;}
   m.addedNodes.forEach(scan);
   if(m.target.nodeType===1&&m.target.dataset?.autoLang)mark(m.target);
  }
 }).observe(document.body,{childList:true,subtree:true,characterData:true});
 // What she types: Japanese while she writes Japanese.
 document.addEventListener('input',e=>{const t=e.target;if(t.matches?.('textarea,input[type="text"],input:not([type])')){if(KANA.test(t.value))t.lang='ja';else t.removeAttribute('lang');}});
})();

// iOS keyboard on the chat: WebKit pans the whole page up to show the box while fitChatViewport (scenes.js)
// shrinks the chat to the visible height, so the screen jumps. While the keyboard is up on the chat, keep the page
// at the top, pin the chat to what is visible (header at the top, box on the keyboard) and keep the latest line in sight.
(()=>{
 const vv=window.visualViewport,view=document.getElementById('talk-view'),box=document.getElementById('message');
 if(!vv||!view||!box)return;
 const stream=()=>view.querySelector('.chat-stream');
 let atBottom=true;
 const remember=()=>{const s=stream();atBottom=!s||s.scrollHeight-s.scrollTop-s.clientHeight<48;};
 box.addEventListener('pointerdown',remember);box.addEventListener('focus',remember);
 const pin=()=>{
  const on=document.body.classList.contains('chat-keyboard')&&document.body.dataset.page==='talk';
  document.documentElement.classList.toggle('keyboard-pinned',on);
  if(!on){view.style.removeProperty('transform');return;}
  if(window.scrollY)window.scrollTo(0,0);
  if(vv.offsetTop)view.style.transform=`translateY(${vv.offsetTop}px)`;else view.style.removeProperty('transform');
  if(atBottom){const s=stream();if(s)s.scrollTop=s.scrollHeight;}
 };
 const soon=()=>requestAnimationFrame(pin);
 vv.addEventListener('resize',soon);vv.addEventListener('scroll',soon);
 window.addEventListener('scroll',()=>{if(document.documentElement.classList.contains('keyboard-pinned'))soon();},{passive:true});
 box.addEventListener('blur',()=>setTimeout(pin,150));
})();

// Home Screen app on iOS: once the keyboard has been up, WebKit leaves the page shorter than the screen by the status
// bar's height until the app is closed (WebKit bug 313800; on her iPhone 797 of 844 after the keyboard). Hiding and
// showing the app to make it measure again does not help on iOS 27. The strip below shows the page's paper
// (server-link.css), and the home indicator sits in it, so while the page is short the bottom bar drops the room it
// keeps for the indicator (html.vp-short) and the chat takes that room back.
(()=>{
 const root=document.documentElement;
 const homeApp=()=>root.classList.contains('home-app');
 const typing=()=>{const a=document.activeElement;return !!a&&a!==document.body&&!!a.matches?.('textarea,input,select,[contenteditable="true"]');};
 let timers=[];
 const check=()=>{
  if(!homeApp())return;
  if(!typing()){
   const gap=screen.height-innerHeight,portrait=innerHeight>innerWidth;
   const short=portrait&&gap>=20&&gap<=120;
   if(short!==root.classList.contains('vp-short')){root.classList.toggle('vp-short',short);if(typeof fitChatViewport==='function')fitChatViewport();}
  }
 };
 const soon=(...ms)=>{timers.forEach(clearTimeout);timers=ms.map(t=>setTimeout(check,t));};
 soon(300);
 addEventListener('resize',()=>soon(150,500,1200));
 window.visualViewport?.addEventListener('resize',()=>soon(150,500,1200));
 document.addEventListener('focusout',()=>soon(150,500,1200,2500));
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)soon(300,1000);});
 addEventListener('pageshow',()=>soon(300,1000));
})();
