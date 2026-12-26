/* His inner voice: what went through his head in a turn, written before what he sent. One card a turn.
   A tap on his avatar beside a message opens the card of the turn that message came from; the avatar at the top
   opens the latest one. The server sends them with the state and live ('voice'); they are not kept on the phone.
   Each: {id, at, kind, side:'here'|'there', place, text, messageIds}. */
(()=>{
const SIDES={here:{cn:'此岸',en:'THIS SIDE'},there:{cn:'彼岸',en:'THE OTHER SIDE'}};
const clean=raw=>{
 if(!raw||typeof raw!=='object')return null;
 const text=typeof raw.text==='string'?raw.text.trim().slice(0,3000):'';
 const at=Number.isFinite(Date.parse(raw.at))?new Date(raw.at).toISOString():null;
 const id=typeof raw.id==='string'&&raw.id?raw.id.slice(0,100):null;
 if(!text||!at||!id)return null;
 return {id,at,text,side:raw.side==='there'?'there':'here',place:typeof raw.place==='string'?raw.place.trim().slice(0,60):'',messageIds:Array.isArray(raw.messageIds)?raw.messageIds.filter(x=>typeof x==='string').slice(0,20):[]};
};
let voices=[],byMessage=new Map();
const reindex=()=>{voices.sort((a,b)=>a.at.localeCompare(b.at));byMessage=new Map();for(const v of voices)for(const m of v.messageIds)byMessage.set(m,v);mark();};

const pad=n=>String(n).padStart(2,'0');
const day=d=>`${d.getMonth()+1}月${d.getDate()}日`;
const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
const partnerAvatar=()=>document.querySelector('#open-profile img[data-avatar="partner"]')?.src||'assets/avatar-partner.png';
const partnerName=()=>document.querySelector('[data-partner-name]')?.textContent?.trim()||'他';

const dialog=node('dialog','voice-dialog');dialog.setAttribute('aria-label','他的心声');document.body.append(dialog);
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
let shown=[],index=0;
function show(i){
 dialog.replaceChildren();
 const top=node('div','voice-top');
 const close=node('button','voice-close','关闭');close.type='button';close.onclick=()=>dialog.close();
 top.append(node('span','',shown.length?`${pad(shown.length-i)} / ${pad(shown.length)}`:'心声'),close);
 dialog.append(top);
 if(!shown.length){
  const card=node('article','voice-card');card.tabIndex=-1;card.autofocus=true;
  card.append(head(),node('p','voice-empty','还没有心声。他下一次开口时，会留下那一刻心里想的。'));
  dialog.append(card);return;
 }
 index=Math.max(0,Math.min(shown.length-1,i));
 const v=shown[index],d=new Date(v.at);
 const card=node('article','voice-card'+(v.side==='there'?' is-there':''));
 // When it opens, focus goes to the card (not to 关闭, which would light up a focus ring).
 card.tabIndex=-1;card.autofocus=true;
 card.append(head(),node('p','voice-text',v.text));
 const cap=node('footer','voice-caption');
 const where=node('span','voice-place');where.append(node('b','',SIDES[v.side].cn),document.createTextNode(v.place?` · ${v.place}`:''));
 cap.append(where,node('time','',`${day(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`));
 card.append(cap);
 const nav=node('div','voice-nav');
 const newer=node('button','','← 新一条'),older=node('button','','旧一条 →');newer.type=older.type='button';
 newer.disabled=index>=shown.length-1;older.disabled=index<=0;
 newer.onclick=()=>show(index+1);older.onclick=()=>show(index-1);
 nav.append(newer,older);
 dialog.append(card,nav);
}
function head(){
 const h=node('header','voice-head');
 const face=node('span','voice-face');const img=node('img');img.src=partnerAvatar();img.alt='';face.append(img);
 const t=node('div');t.append(node('b','',partnerName()),node('span','','心の声 · INNER VOICE'));
 h.append(face,t);return h;
}
// Opened again while it is still fading out (ui-polish.js): showModal takes the closing back.
function open(i){shown=voices.slice();show(i);if(!dialog.open||dialog.classList.contains('is-closing'))dialog.showModal();}
const openFor=messageId=>{const v=byMessage.get(messageId);if(!v)return false;open(voices.indexOf(v));return true;};
const openLatest=()=>open(voices.length-1);

// Avatars beside his messages that have a card answer a tap.
function mark(){
 document.querySelectorAll('#entries .message.incoming').forEach(article=>{
  const face=article.querySelector('.message-avatar');if(!face)return;
  const has=byMessage.has(article.dataset.messageId);
  face.classList.toggle('has-voice',has);
  if(has){face.setAttribute('role','button');face.tabIndex=0;face.setAttribute('aria-label','看这时他的心声');}
  else{face.removeAttribute('role');face.removeAttribute('tabindex');face.removeAttribute('aria-label');}
 });
}
const entriesBox=document.getElementById('entries');
if(entriesBox)new MutationObserver(mark).observe(entriesBox,{childList:true});
const fromAvatar=e=>{const face=e.target.closest?.('#entries .message.incoming .message-avatar.has-voice');if(!face)return null;return face.closest('.message')?.dataset.messageId||null;};
document.addEventListener('click',e=>{const id=fromAvatar(e);if(id)openFor(id);});
document.addEventListener('keydown',e=>{if(e.key!=='Enter'&&e.key!==' ')return;const id=fromAvatar(e);if(id){e.preventDefault();openFor(id);}});
// The avatar at the top: his latest card (who is called what lives under ··· now).
const topAvatar=document.getElementById('open-profile');
if(topAvatar){topAvatar.setAttribute('aria-label','看他此刻的心声');topAvatar.addEventListener('click',openLatest);}

window.betweenVoices={
 set(list){voices=(Array.isArray(list)?list:[]).map(clean).filter(Boolean);reindex();},
 add(raw){const v=clean(raw);if(!v||voices.some(x=>x.id===v.id))return;voices.push(v);reindex();if(dialog.open&&index===shown.length-1){shown=voices.slice();show(shown.length-1);}},
 openFor,openLatest,
};
})();
