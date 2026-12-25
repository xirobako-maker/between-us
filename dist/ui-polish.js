// Motion shared by every screen (styles in ui-polish.css). Loaded last; uses app.js's `current` and `navigate`.
// Nothing moves when the phone asks for reduced motion or 页面过渡 is off in settings.
(()=>{
 const reduce=matchMedia('(prefers-reduced-motion: reduce)');
 const motionOK=()=>!reduce.matches&&!document.body.classList.contains('reduced-motion');
 let booted=false;
 window.addEventListener('load',()=>setTimeout(()=>{booted=true;},400));
 // iPhone Safari only shows :active on a tap when something listens for touches.
 document.addEventListener('touchstart',()=>{},{passive:true});

 /* --- page changes ---
    Showing a page stays synchronous (code right after navigate() expects the new page): a still copy of
    the page that was there is laid over it and fades out while the new page comes in. */
 const ORDER={home:0,talk:1,settings:2},DEEP=new Set(['module','meet','scene']);
 function direction(from,to){
  if(DEEP.has(to)&&!DEEP.has(from))return 'forward';
  if(DEEP.has(from)&&!DEEP.has(to))return 'back';
  if(from in ORDER&&to in ORDER)return ORDER[to]>ORDER[from]?'forward':'back';
  return 'fade';
 }
 function ghost(view){
  const r=view.getBoundingClientRect();
  if(!r.width||!r.height||r.bottom<=0||r.top>=innerHeight)return null;
  const g=view.cloneNode(true);
  // A copied radio would take the checked state from the real one; copies are never focusable or read out.
  g.querySelectorAll('input,textarea,select').forEach(e=>{e.removeAttribute('name');e.tabIndex=-1;});
  const fields=view.querySelectorAll('textarea,input');g.querySelectorAll('textarea,input').forEach((e,i)=>{if(fields[i]&&e.type!=='file')e.value=fields[i].value;});
  g.classList.remove('entering','view-fresh','list-refresh');g.classList.add('view-ghost');
  g.setAttribute('aria-hidden','true');g.inert=true;g.hidden=false;
  Object.assign(g.style,{position:'fixed',left:r.left+'px',top:Math.max(r.top,0)+'px',width:r.width+'px',height:(Math.min(r.bottom,innerHeight)-Math.max(r.top,0))+'px',margin:'0',zIndex:'60',pointerEvents:'none',overflow:'hidden'});
  document.body.append(g);
  if(r.top<0)g.scrollTop=-r.top;
  // Keep inner scrolling (the chat) where it was.
  const a=view.querySelectorAll('*'),b=g.querySelectorAll('*');
  for(let i=0;i<a.length&&i<b.length;i++){if(a[i].scrollTop)b[i].scrollTop=a[i].scrollTop;}
  return g;
 }
 function leave(g,dir){
  const x=dir==='forward'?-16:dir==='back'?16:0;
  const done=()=>g.remove();
  try{const anim=g.animate([{opacity:1,transform:'translate3d(0,0,0)'},{opacity:0,transform:`translate3d(${x}px,-4px,0)`}],{duration:280,easing:'cubic-bezier(.4,0,.2,1)',fill:'forwards'});anim.onfinish=done;anim.oncancel=done;}catch{done();}
  setTimeout(done,700);
 }
 function fresh(view){
  if(!view||!motionOK())return;
  view.classList.remove('view-fresh');void view.offsetWidth;view.classList.add('view-fresh');
  clearTimeout(view._freshTimer);view._freshTimer=setTimeout(()=>view.classList.remove('view-fresh'),1200);
 }
 function swap(change,dir){
  const from=current,old=document.getElementById(from+'-view');
  const g=booted&&motionOK()&&old&&!old.hidden?ghost(old):null;
  if(dir)document.documentElement.dataset.navDir=dir;
  try{change();}finally{
   if(g){if(current!==from)leave(g,dir);else g.remove();}
  }
  if(current!==from)fresh(document.getElementById(current+'-view'));
 }
 const plainNavigate=window.navigate;
 if(typeof plainNavigate==='function'){
  window.navigate=function(page,...rest){
   if(page===current||!(page in ORDER))return plainNavigate.call(this,page,...rest);
   let out;swap(()=>{out=plainNavigate.call(this,page,...rest);},direction(current,page));return out;
  };
 }
 window.betweenMotion={swap,fresh,motionOK};

 /* --- a tab that swaps a list: its rows come in again --- */
 document.addEventListener('click',e=>{
  const tab=e.target.closest?.('[role=tab]');if(!tab||!motionOK())return;
  const room=tab.closest('.view');if(!room)return;
  room.classList.remove('list-refresh');void room.offsetWidth;room.classList.add('list-refresh');
  clearTimeout(room._refreshTimer);room._refreshTimer=setTimeout(()=>room.classList.remove('list-refresh'),900);
 });

 /* --- chat: only bubbles that were not there before come in (not the whole history on a redraw) --- */
 const plainRender=window.renderEntries;
 if(typeof plainRender==='function'){
  const seen=new Set();let primed=false;
  window.renderEntries=function(...a){
   const out=plainRender.apply(this,a);
   const items=[...document.querySelectorAll('#entries .message')];
   const added=items.filter(x=>!seen.has(x.dataset.messageId));
   items.forEach(x=>seen.add(x.dataset.messageId));
   if(primed&&added.length&&added.length<=4&&motionOK()&&!document.getElementById('talk-view')?.hidden)
    added.forEach((x,i)=>{x.classList.add('is-arriving');x.style.setProperty('--arrive-delay',i*110+'ms');});
   primed=true;
   return out;
  };
 }

 /* --- dialogs: closing waits for its short fade ---
    Opening again while it is still fading out keeps it open. Escape and form submits close at once. */
 const D=window.HTMLDialogElement?.prototype;
 if(D){
  const nativeClose=D.close,nativeShow=D.showModal;
  D.close=function(...a){
   if(!this.open||this.classList.contains('is-closing')||!motionOK()||!this.isConnected)return nativeClose.apply(this,a);
   this.classList.add('is-closing');
   this._closeTimer=setTimeout(()=>{if(!this.classList.contains('is-closing'))return;this.classList.remove('is-closing');if(this.open)nativeClose.apply(this,a);},210);
  };
  D.showModal=function(...a){
   if(this.classList.contains('is-closing')){clearTimeout(this._closeTimer);this.classList.remove('is-closing');if(this.open)return;}
   return nativeShow.apply(this,a);
  };
 }

 /* --- bottom bar: the ring is drawn by stroke length --- */
 document.querySelectorAll('.bottom-nav svg path').forEach(p=>p.setAttribute('pathLength','1'));
})();
