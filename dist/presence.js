/* Presence: where he is and what he is doing, as he last wrote it, plus the time in Tokyo.
   He writes the status himself; the page only shows it. Stored locally:
   'between-presence'      the latest {side:'here'|'there', place, doing, at}
   'between-presence-log'  every status he has written, oldest first
   'between-world-log'     what reached him from the people around him, what he said and sent (from the server)
   'here' is this side (the real world), 'there' the other side.
   A connected service calls betweenPresence.set({...}); nothing on this page makes one up. */
(()=>{
const KEY='between-presence',LOG='between-presence-log',LOG_MAX=500;
const SIDES={here:{cn:'此岸',en:'THIS SIDE'},there:{cn:'彼岸',en:'THE OTHER SIDE'}};
const clean=raw=>{
 if(!raw||typeof raw!=='object')return null;
 const side=raw.side==='there'?'there':raw.side==='here'?'here':null;
 const place=typeof raw.place==='string'?raw.place.trim().slice(0,60):'';
 const doing=typeof raw.doing==='string'?raw.doing.trim().slice(0,120):'';
 const at=Number.isFinite(Date.parse(raw.at))?new Date(raw.at).toISOString():null;
 if(!side||!(place||doing)||!at)return null;
 return {side,place,doing,at};
};
const readJSON=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return fallback;}};
const get=()=>clean(readJSON(KEY,null));
const history=()=>{const list=readJSON(LOG,[]);return Array.isArray(list)?list.map(clean).filter(Boolean):[];};
const same=(a,b)=>a&&b&&a.side===b.side&&a.place===b.place&&a.doing===b.doing;
// The world around him, as the server shows it to her: what reached him there or by phone, what he said and sent.
const WORLD='between-world-log',WORLD_MAX=500,WORLD_KINDS=['around','said','sent','to_him'];
const cleanWorld=raw=>{
 if(!raw||typeof raw!=='object'||!WORLD_KINDS.includes(raw.kind))return null;
 const at=Number.isFinite(Date.parse(raw.at))?new Date(raw.at).toISOString():null;
 const text=typeof raw.text==='string'?raw.text.trim().slice(0,800):'';
 const id=typeof raw.id==='string'&&raw.id?raw.id.slice(0,160):null;
 if(!at||!text||!id)return null;
 const name=v=>typeof v==='string'?v.trim().slice(0,40):'';
 return {id,at,kind:raw.kind,who:name(raw.who),to:name(raw.to),from:name(raw.from),text,toHim:raw.toHim===true};
};
const world=()=>{const list=readJSON(WORLD,[]);return Array.isArray(list)?list.map(cleanWorld).filter(Boolean):[];};
// replace: the server's full list (lines it no longer has go too); otherwise new lines are added.
const setWorld=(list,{replace=false}={})=>{
 if(!Array.isArray(list))return;
 const byId=new Map(replace?[]:world().map(w=>[w.id,w]));
 list.map(cleanWorld).filter(Boolean).forEach(w=>byId.set(w.id,w));
 const merged=[...byId.values()].sort((a,b)=>a.at.localeCompare(b.at)).slice(-WORLD_MAX);
 try{localStorage.setItem(WORLD,JSON.stringify(merged));}catch{}
 changed();
};
const changed=()=>{render();window.dispatchEvent(new CustomEvent('between:presence'));};
const set=raw=>{
 const value=clean({at:new Date().toISOString(),...raw});if(!value)return false;
 const log=history(),last=log[log.length-1];
 // The same status written again keeps the time he first wrote it.
 if(same(last,value)){const current=get();if(same(current,last)&&current.at===last.at)return true;value.at=last.at;}
 else log.push(value);
 try{localStorage.setItem(KEY,JSON.stringify(value));localStorage.setItem(LOG,JSON.stringify(log.slice(-LOG_MAX)));}catch{return false;}
 changed();return true;
};
const clear=()=>{try{localStorage.removeItem(KEY);localStorage.removeItem(LOG);localStorage.removeItem(WORLD);}catch{}changed();};
// Backup: merge statuses from a file into the log, keep the order by time.
const validate=list=>{if(list===undefined)return [];if(!Array.isArray(list)||list.length>5000)throw new Error('在场记录备份无效');return list.map(x=>{const v=clean(x);if(!v)throw new Error('在场记录备份无效');return v;});};
// replace: the server's list is the record, so lines it no longer has go too (a full page keeps the older local lines).
const restore=(list,{replace=false}={})=>{
 const incoming=validate(list);if(!incoming.length&&!replace)return;
 const key=x=>x.at+'|'+x.side+'|'+x.place+'|'+x.doing;
 const oldest=incoming.reduce((m,x)=>!m||x.at<m?x.at:m,'');
 const base=replace?(incoming.length>=LOG_MAX?history().filter(x=>x.at<oldest):[]):history(),seen=new Set(base.map(key));
 const merged=[...base,...incoming.filter(x=>!seen.has(key(x)))].sort((a,b)=>a.at.localeCompare(b.at)).slice(-LOG_MAX);
 const latest=merged[merged.length-1],current=get();
 try{
  localStorage.setItem(LOG,JSON.stringify(merged));
  if(!latest)localStorage.removeItem(KEY);
  else if(replace||!current||latest.at>current.at)localStorage.setItem(KEY,JSON.stringify(latest));
 }catch{throw new Error('在场记录保存失败，请检查本地空间');}
 changed();
};

const tokyo=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:false});
const tokyoNow=()=>{const p=Object.fromEntries(tokyo.formatToParts(new Date()).map(x=>[x.type,x.value]));return `${p.month}月${p.day}日（${p.weekday}）${p.hour}:${p.minute}`;};
const pad=n=>String(n).padStart(2,'0');
const clock=d=>pad(d.getHours())+':'+pad(d.getMinutes());
const dayLabel=d=>`${d.getMonth()+1}月${d.getDate()}日`;
const since=iso=>{
 const t=Date.parse(iso),min=Math.floor((Date.now()-t)/60000);
 if(min<1)return '刚刚';if(min<60)return min+' 分钟前';
 const h=Math.floor(min/60);if(h<24)return h+' 小时前';
 const d=new Date(t);return dayLabel(d)+' '+clock(d);
};
const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};

// Home: the dashed box beside 01 shows the status and opens the 在场 page; with none it keeps its own line.
const quote=document.querySelector('#home-view .quote');
const quoteLine=quote?.querySelector('p');
const quoteOriginal=quoteLine?.innerHTML;
const hit=node('button','presence-hit');hit.type='button';hit.setAttribute('aria-label','进入在场：看他此刻在哪儿');
hit.addEventListener('click',()=>{if(typeof showScene==='function')showScene('signal');});
quote?.append(hit);
function renderHome(p){
 if(!quote||!quoteLine)return;
 quote.classList.toggle('has-presence',!!p);
 if(!p){quoteLine.innerHTML=quoteOriginal;return;}
 quoteLine.replaceChildren(node('b','presence-side',SIDES[p.side].en),node('span','presence-place',p.place||p.doing),node('small','presence-since',since(p.at)));
}

// Chat header: the line under his name.
const sub=document.querySelector('#talk-view .contact-title small');
const subOriginal=sub?.textContent;
function renderChat(p){if(sub)sub.textContent=p?`${SIDES[p.side].cn} · ${p.place||p.doing}`:subOriginal;}

// The 在场 page (room 01): the latest status, the time in Tokyo, and what he wrote before.
function nowCard(p){
 const box=node('section','presence-card');box.setAttribute('aria-label','他此刻');
 const head=node('header','presence-head');head.append(node('span','presence-label','NOW / 此刻'),node('time','presence-tokyo','東京 '+tokyoNow()));box.append(head);
 if(!p){box.append(node('p','presence-empty','他还没有写下现在在哪儿。'));return box;}
 const side=node('p','presence-side-line');side.append(node('b','',SIDES[p.side].cn),node('span','',SIDES[p.side].en));
 box.append(side);
 if(p.place)box.append(node('h2','presence-where',p.place));
 if(p.doing)box.append(node('p','presence-doing',p.doing));
 box.append(node('small','presence-since',since(p.at)));
 return box;
}
const WORLD_LABELS={around:'身边',said:'当面',sent:'手机 · 发出',to_him:'手机 · 收到'};
function worldItem(w,d){
 const item=node('li','presence-world-item is-'+w.kind.replace('_','-'));
 const meta=node('p','presence-trail-meta');
 meta.append(node('time','',clock(d)),node('b','',WORLD_LABELS[w.kind]+(w.kind==='around'&&w.toHim?' · 对他':'')));
 const who=w.kind==='around'?w.who:w.kind==='to_him'?`${w.from||'?'} → 他`:`他 → ${w.to||'?'}`;
 if(who)meta.append(node('span','presence-world-who',who));
 item.append(meta,node('p','presence-world-text',w.kind==='around'?w.text:'「'+w.text+'」'));
 return item;
}
function trail(p){
 const earlier=history().filter(x=>!(p&&x.at===p.at&&same(x,p)));
 const lines=[...earlier.map(x=>({at:x.at,status:x})),...world().map(w=>({at:w.at,world:w}))].sort((a,b)=>b.at.localeCompare(a.at));
 const wrap=node('section','presence-trail');wrap.setAttribute('aria-label','他之前写下的，和他身边的事');
 const head=node('header','presence-trail-head');head.append(node('span','','EARLIER / 之前'),node('span','',lines.length?lines.length+' 条':''));wrap.append(head);
 if(!lines.length){wrap.append(node('p','presence-empty','还没有更早的。'));return wrap;}
 const list=node('ol','presence-trail-list');let day='';
 lines.forEach(line=>{
  const d=new Date(line.at),label=dayLabel(d);
  if(label!==day){day=label;list.append(node('li','presence-trail-day',label));}
  if(line.world){list.append(worldItem(line.world,d));return;}
  const x=line.status;
  const item=node('li','presence-trail-item'+(x.side==='there'?' is-there':''));
  const meta=node('p','presence-trail-meta');meta.append(node('time','',clock(d)),node('b','',SIDES[x.side].cn));
  item.append(meta);
  if(x.place)item.append(node('h3','',x.place));
  if(x.doing)item.append(node('p','presence-trail-doing',x.doing));
  list.append(item);
 });
 wrap.append(list);return wrap;
}
function mount(root){
 const draw=()=>{if(!root.isConnected)return;const p=get();root.replaceChildren(node('p','feature-subtitle','他最后写下的在哪儿、在做什么，和他身边的人。'),nowCard(p),trail(p));};
 draw();
 const onChange=()=>draw();
 const tick=setInterval(()=>{if(!document.hidden)draw();},30000);
 window.addEventListener('between:presence',onChange);
 return ()=>{clearInterval(tick);window.removeEventListener('between:presence',onChange);};
}

window.betweenPresence={get,set,clear,history,validate,restore,mount,world,setWorld};

function render(){const p=get();renderHome(p);renderChat(p);}
render();
window.addEventListener('storage',e=>{if(e.key===KEY||e.key===LOG||e.key===WORLD||e.key===null)changed();});
setInterval(()=>{if(!document.hidden)render();},30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)render();});
})();
