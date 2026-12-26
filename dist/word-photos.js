/* Photos in words: scenes he chooses to keep, written down instead of photographed.
   He decides when to keep one; the page only shows them, newest first. Stored locally under
   'between-word-photos' as [{id, side:'here'|'there', place, text, at}], oldest first.
   A connected service calls betweenWordPhotos.add({side, place, text}); nothing here writes one. */
(()=>{
const KEY='between-word-photos',MAX=1000;
const SIDES={here:{cn:'此岸',en:'THIS SIDE'},there:{cn:'彼岸',en:'THE OTHER SIDE'}};
const clean=raw=>{
 if(!raw||typeof raw!=='object')return null;
 const side=raw.side==='there'?'there':raw.side==='here'?'here':null;
 const text=typeof raw.text==='string'?raw.text.trim().slice(0,800):'';
 const place=typeof raw.place==='string'?raw.place.trim().slice(0,60):'';
 const at=Number.isFinite(Date.parse(raw.at))?new Date(raw.at).toISOString():null;
 const id=typeof raw.id==='string'&&raw.id?raw.id.slice(0,100):null;
 if(!side||!text||!at||!id)return null;
 return {id,side,place,text,at};
};
const list=()=>{try{const v=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(v)?v.map(clean).filter(Boolean):[];}catch{return [];}};
const save=items=>{try{localStorage.setItem(KEY,JSON.stringify(items.slice(-MAX)));return true;}catch{return false;}};
const changed=()=>window.dispatchEvent(new CustomEvent('between:word-photos'));
const add=raw=>{
 const fallbackSide=window.betweenPresence?.get()?.side;
 const item=clean({id:crypto.randomUUID(),at:new Date().toISOString(),side:fallbackSide,...raw});
 if(!item)return false;
 const items=list();if(items.some(x=>x.id===item.id))return false;
 items.push(item);items.sort((a,b)=>a.at.localeCompare(b.at));
 if(!save(items))return false;changed();return item;
};
const validate=items=>{if(items===undefined)return [];if(!Array.isArray(items)||items.length>5000)throw new Error('文字照片备份无效');return items.map(x=>{const v=clean(x);if(!v)throw new Error('文字照片备份无效');return v;});};
// replace: the server's list is the record, so photos it no longer has go too.
const restore=(items,{replace=false}={})=>{
 const incoming=validate(items);if(!incoming.length&&!replace)return;
 const have=replace?[]:list(),ids=new Set(have.map(x=>x.id));
 const merged=[...have,...incoming.filter(x=>!ids.has(x.id))].sort((a,b)=>a.at.localeCompare(b.at));
 if(!save(merged))throw new Error('文字照片保存失败，请检查本地空间');changed();
};

const pad=n=>String(n).padStart(2,'0');
const day=d=>`${d.getMonth()+1}月${d.getDate()}日`;
const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};

const dialog=node('dialog','word-photo-dialog');dialog.setAttribute('aria-label','文字照片');document.body.append(dialog);
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
let shown=[],index=0;
function showPhoto(i){
 if(!shown.length)return;index=(i+shown.length)%shown.length;const p=shown[index],d=new Date(p.at);
 const top=node('div','word-photo-top');
 const close=node('button','word-photo-close','关闭');close.type='button';close.onclick=()=>dialog.close();
 top.append(node('span','',`${pad(index+1)} / ${pad(shown.length)}`),close);
 const paper=node('figure','word-photo-paper'+(p.side==='there'?' is-there':''));
 const side=node('p','word-photo-side');side.append(node('b','',SIDES[p.side].cn),node('span','',SIDES[p.side].en));
 paper.append(side,node('p','word-photo-text',p.text));
 const cap=node('figcaption','word-photo-caption');
 if(p.place)cap.append(node('span','word-photo-place',p.place));
 cap.append(node('time','',`${day(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`));
 paper.append(cap);
 const nav=node('div','word-photo-nav');
 const prev=node('button','','← 新一张'),next=node('button','','旧一张 →');prev.type=next.type='button';
 prev.onclick=()=>showPhoto(index-1);next.onclick=()=>showPhoto(index+1);prev.disabled=next.disabled=shown.length<2;
 nav.append(prev,next);
 dialog.replaceChildren(top,paper,nav);
}
dialog.addEventListener('keydown',e=>{if(e.key==='ArrowLeft')showPhoto(index-1);if(e.key==='ArrowRight')showPhoto(index+1);});

function mount(root){
 const draw=()=>{
  if(!root.isConnected)return;
  const items=list().reverse(),there=items.filter(x=>x.side==='there').length;
  const bar=node('div','word-toolbar');bar.append(node('span','',items.length+' 张 / PHOTOS IN WORDS'),node('span','',items.length?`此岸 ${items.length-there} · 彼岸 ${there}`:''));
  const grid=node('div','word-grid');
  if(!items.length){const empty=node('p','feature-empty','他还没有记下什么。');empty.append(node('small','','他想留下的画面，会用字写在这里。'));grid.append(empty);}
  items.forEach((p,i)=>{
   const d=new Date(p.at),b=node('button','word-print'+(p.side==='there'?' is-there':''));b.type='button';
   b.setAttribute('aria-label',`${SIDES[p.side].cn}${p.place?'，'+p.place:''}，${day(d)}：${p.text.slice(0,40)}`);
   const paper=node('span','word-print-paper');paper.append(node('span','word-print-side',SIDES[p.side].cn),node('span','word-print-text',p.text));
   const cap=node('span','word-print-caption');cap.append(node('span','word-print-place',p.place||'—'),node('time','',day(d)));
   b.append(paper,cap);b.onclick=()=>{shown=items;showPhoto(i);dialog.showModal();};
   grid.append(b);
  });
  root.replaceChildren(node('p','feature-subtitle','他用文字记下的画面。'),bar,grid);
  if(dialog.open){const id=shown[index]?.id;shown=items;const at=items.findIndex(x=>x.id===id);if(at>=0)showPhoto(at);else dialog.close();}
 };
 draw();
 window.addEventListener('between:word-photos',draw);
 return ()=>{window.removeEventListener('between:word-photos',draw);if(dialog.open)dialog.close();};
}

window.betweenWordPhotos={list,add,validate,restore,mount};
window.addEventListener('storage',e=>{if(e.key===KEY||e.key===null)changed();});
})();
