/* Presence: where he is and what he is doing, as he last wrote it, plus the time in Tokyo.
   He writes the status himself; the page only shows it. Stored locally:
   'between-presence'      the latest {side:'here'|'there', place, doing, at}
   'between-presence-log'  every status he has written, oldest first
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
const clear=()=>{try{localStorage.removeItem(KEY);localStorage.removeItem(LOG);}catch{}changed();};
// Backup: merge statuses from a file into the log, keep the order by time.
const validate=list=>{if(list===undefined)return [];if(!Array.isArray(list)||list.length>5000)throw new Error('在场记录备份无效');return list.map(x=>{const v=clean(x);if(!v)throw new Error('在场记录备份无效');return v;});};
const restore=list=>{
 const incoming=validate(list);if(!incoming.length)return;
 const key=x=>x.at+'|'+x.side+'|'+x.place+'|'+x.doing,seen=new Set(history().map(key));
 const merged=[...history(),...incoming.filter(x=>!seen.has(key(x)))].sort((a,b)=>a.at.localeCompare(b.at)).slice(-LOG_MAX);
 const latest=merged[merged.length-1],current=get();
 try{localStorage.setItem(LOG,JSON.stringify(merged));if(!current||latest.at>current.at)localStorage.setItem(KEY,JSON.stringify(latest));}catch{throw new Error('在场记录保存失败，请检查本地空间');}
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
function trail(p){
 const earlier=history().filter(x=>!(p&&x.at===p.at&&same(x,p))).reverse();
 const wrap=node('section','presence-trail');wrap.setAttribute('aria-label','他之前写下的');
 const head=node('header','presence-trail-head');head.append(node('span','','EARLIER / 之前'),node('span','',earlier.length?earlier.length+' 条':''));wrap.append(head);
 if(!earlier.length){wrap.append(node('p','presence-empty','还没有更早的。'));return wrap;}
 const list=node('ol','presence-trail-list');let day='';
 earlier.forEach(x=>{
  const d=new Date(x.at),label=dayLabel(d);
  if(label!==day){day=label;list.append(node('li','presence-trail-day',label));}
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
 const draw=()=>{if(!root.isConnected)return;const p=get();root.replaceChildren(node('p','feature-subtitle','他最后写下的在哪儿、在做什么。'),nowCard(p),trail(p));};
 draw();
 const onChange=()=>draw();
 const tick=setInterval(()=>{if(!document.hidden)draw();},30000);
 window.addEventListener('between:presence',onChange);
 return ()=>{clearInterval(tick);window.removeEventListener('between:presence',onChange);};
}

window.betweenPresence={get,set,clear,history,validate,restore,mount};

function render(){const p=get();renderHome(p);renderChat(p);}
render();
window.addEventListener('storage',e=>{if(e.key===KEY||e.key===LOG||e.key===null)changed();});
setInterval(()=>{if(!document.hidden)render();},30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)render();});
})();
