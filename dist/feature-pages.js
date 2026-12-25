/* Local rooms: his presence, memories, his photos in words, and unsent letters.
   Presence and photos in words are written by him (presence.js, word-photos.js); this page only shows them.
   No cloud endpoints or model credentials are involved. */
(() => {
 const ids=['signal','touch','echo','within'];
 const room={signal:{en:'HERE /<br>THERE —',cn:'在场',label:'Presence / 在场',tag:'PRESENCE'},touch:{en:'MEMORY<br>VAULT —',cn:'记忆库',label:'Memory / 记忆库',tag:'MEMORY VAULT'},echo:{en:'PHOTO —<br>IN WORDS',cn:'相册',label:'Album / 相册',tag:'PHOTOS IN WORDS'},within:{en:'LETTERS<br>& MAIL —',cn:'信箱',label:'Letters / 信箱',tag:'LETTERS / MAIL'}};
 ids.forEach(id=>{definitions[id].cn=room[id].cn;MODULES[id].title=room[id].label;const b=document.querySelector(`.specimen.${id} .module-enter`);if(b){const svg=b.querySelector('svg');b.replaceChildren(document.createTextNode(room[id].label+' '));if(svg)b.append(svg);b.setAttribute('aria-label','进入'+room[id].cn);}});
 const read=(key,fallback)=>{try{const v=JSON.parse(localStorage.getItem(key)||'null');return v??fallback;}catch{return fallback;}};
 let memories=read('between-memories',[]),letters=read('between-letters',[]);
 if(!Array.isArray(memories))memories=[];if(!Array.isArray(letters))letters=[];
 const persist=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{toast('本地空间不足，请先导出内容。');return false;}};
 const uid=()=>crypto.randomUUID();
 const dateLabel=v=>{try{return new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(v));}catch{return '—';}};
 const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
 const htmlNode=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
 const button=(text,fn,cls='feature-button')=>{const b=htmlNode('button',cls,text);b.type='button';b.addEventListener('click',fn);return b;};
 function downloadLocal(name,data,type='application/json'){const url=URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}
 let activeCleanup=()=>{},transitionTL=null,transitionLayer=null,committing=false;
 function cleanupTransition(){transitionLayer?._roll?.kill();transitionTL?.kill();transitionTL=null;transitionLayer?.remove();transitionLayer=null;}
 function pageShell(id){const d=room[id],n=String(ids.indexOf(id)+1).padStart(2,'0');return `<header class="feature-header"><div class="feature-topline"><button class="feature-back">← 主菜单</button><span>BETWEEN US / ${n}*</span></div><div class="feature-lockup"><div class="feature-name"><span class="feature-bracket" aria-hidden="true">[</span><h1>${d.en}</h1><p>${d.cn} *</p><span class="feature-close" aria-hidden="true">]</span></div><aside class="feature-marginal"><span>${d.tag}</span><i>A trace<br>of us.</i><b aria-hidden="true">●</b></aside></div></header><div class="feature-body"></div>`;}
 function commitRoom(id){
  activeCleanup();activeCleanup=()=>{};
  const old=document.getElementById(current+'-view');if(old)old.hidden=true;scene.hidden=false;scene.className='view feature-page feature-'+(id==='signal'?'presence':id);scene.innerHTML=pageShell(id);current='module';activeScene=id;document.body.dataset.page='module';history.replaceState(null,'','#piece-'+id);window.scrollTo(0,0);
  document.querySelectorAll('[data-page]').forEach(b=>{if(b.dataset.page==='home')b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  scene.querySelector('.feature-back').addEventListener('click',()=>navigate('home'));
  ({signal:presenceRoom,touch:memoryRoom,echo:wordRoom,within:letterRoom})[id](scene.querySelector('.feature-body'));
  const h=scene.querySelector('h1');h.tabIndex=-1;h.focus({preventScroll:true});
  window.betweenMotion?.fresh(scene);
 }
 function transitionRoom(id){
  if(!room[id]||transitionLayer)return;
  if(!window.gsap||!motionAllowed()){commitRoom(id);return;}
  const layer=document.createElement('div');layer.className='feature-transition';layer.setAttribute('aria-hidden','true');document.body.append(layer);transitionLayer=layer;
  const paper=htmlNode('div','transition-paper');layer.append(paper);
  const tl=gsap.timeline({defaults:{ease:'power2.inOut'},onComplete:()=>{transitionLayer?.remove();transitionLayer=null;transitionTL=null;}});transitionTL=tl;
  const commit=()=>{committing=true;commitRoom(id);committing=false;};
  if(id==='signal'){
   const a=ASSETS.bird;const birds=[];
   for(let i=0;i<9;i++){const b=htmlNode('div','flight-bird');b.style.top=(18+i*7)+'%';b.style.width=(23+(i%3)*11)+'px';b.innerHTML=`<svg viewBox="${a.box.join(' ')}"><image href="assets/${a.file}" width="${a.size[0]}" height="${a.size[1]}"/></svg>`;layer.append(b);birds.push(b);}
   tl.to(paper,{opacity:1,duration:.25},.2).call(commit,[],.48).to(paper,{opacity:0,duration:.45},.54);
   birds.forEach((b,i)=>tl.fromTo(b,{x:-60,y:14,rotation:12},{x:innerWidth+100,y:-45-i*2,rotation:-9,duration:.9,delay:0,ease:'power2.inOut'},i*.035));
  }else if(id==='touch'){
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 390 844');svg.setAttribute('preserveAspectRatio','none');svg.classList.add('weave-lines');for(let i=0;i<18;i++){const p=document.createElementNS(svg.namespaceURI,'path');const y=80+i*39;p.setAttribute('d',`M-20 ${y}C110 ${y-65} 270 ${y+65} 410 ${y}`);svg.append(p);}layer.append(svg);
   tl.fromTo(svg.children,{drawSVG:0},{drawSVG:'100%',stagger:.016,duration:.45},0).to(paper,{opacity:1,duration:.2},.27).call(commit,[],.55).to(paper,{opacity:0,duration:.38},.57).to(svg.children,{drawSVG:'100% 100%',stagger:.01,duration:.4},.58);
  }else if(id==='echo'){
   // 03 进相册：蓝色潮水从底下涨满整屏，换页，再退下去
   const wave='<svg class="tide-wave" viewBox="0 0 780 60" preserveAspectRatio="none"><path d="M0 30Q97.5 4 195 30T390 30T585 30T780 30V60H0Z"/></svg>';
   const tides=['tide tide-back','tide tide-front'].map(c=>{const t=htmlNode('div',c);t.innerHTML=wave+'<div class="tide-body"></div>';layer.append(t);return t;});
   const crests=tides.map(t=>t.querySelector('.tide-wave'));
   const roll=gsap.to(crests,{xPercent:-50,duration:1.1,ease:'none',repeat:-1});layer._roll=roll;
   tl.eventCallback('onComplete',()=>{roll.kill();transitionLayer?.remove();transitionLayer=null;transitionTL=null;});
   tl.fromTo(tides[0],{yPercent:104},{yPercent:0,duration:.8,ease:'sine.inOut'},0)
    .fromTo(tides[1],{yPercent:108},{yPercent:0,duration:.8,ease:'sine.inOut'},.1)
    .call(commit,[],.92)
    .to(tides[1],{yPercent:108,duration:.7,ease:'sine.inOut'},1)
    .to(tides[0],{yPercent:104,duration:.7,ease:'sine.inOut'},1.08);
  }else{
   // 04 进未寄信：中缝咬合的两片纸盖上来，拉头从上往下拉开成 V，再往两边分开
   const L=htmlNode('div','zip-half zip-l'),R=htmlNode('div','zip-half zip-r'),pull=htmlNode('div','zip-pull');
   const edge=document.createElementNS('http://www.w3.org/2000/svg','svg');edge.setAttribute('viewBox','0 0 100 100');edge.setAttribute('preserveAspectRatio','none');edge.classList.add('zip-edge');
   const line=document.createElementNS(edge.namespaceURI,'path');edge.append(line);layer.append(L,R,edge,pull);
   const z={s:0},draw=()=>{const s=z.s,w=s*34,y=s*100;
    L.style.clipPath=`polygon(0 0,${50-w}% 0,50% ${y}%,50% 100%,0 100%)`;R.style.clipPath=`polygon(${50+w}% 0,100% 0,100% 100%,50% 100%,50% ${y}%)`;
    line.setAttribute('d',`M${50-w} 0L50 ${y}L${50+w} 0`);pull.style.top=`calc(${y}% - 9px)`;};
   draw();
   tl.fromTo([L,R],{autoAlpha:0},{autoAlpha:1,duration:.22,ease:'power1.out'},0)
    .fromTo(pull,{autoAlpha:0,scale:.4},{autoAlpha:1,scale:1,duration:.2,ease:'back.out(2)'},.12)
    .call(commit,[],.26)
    .to(z,{s:1,duration:.85,ease:'power2.inOut',onUpdate:draw},.32)
    .to(L,{xPercent:-55,autoAlpha:0,duration:.45,ease:'power2.in'},1.12)
    .to(R,{xPercent:55,autoAlpha:0,duration:.45,ease:'power2.in'},1.12)
    .to([edge,pull],{autoAlpha:0,duration:.25},1.1);
  }
 }
 showScene=transitionRoom;
 window.addEventListener('between:view',()=>{if(!committing){cleanupTransition();activeCleanup();activeCleanup=()=>{};}});
// PRESENCE — the 在场 page: his latest status, the time in Tokyo, and his earlier statuses.
 function presenceRoom(root){activeCleanup=window.betweenPresence?.mount(root)||(()=>{});}
 // PHOTOS IN WORDS — scenes he kept in writing.
 function wordRoom(root){activeCleanup=window.betweenWordPhotos?.mount(root)||(()=>{});}
 // MEMORY VAULT — dates, notes, search, pins and reversible removal.
 function memoryRoom(root){
  root.innerHTML='<p class="feature-subtitle">记住的不是大事，是想再靠近一次的片刻。</p><div class="memory-tools"><input id="memory-search" class="feature-field" type="search" placeholder="找一段记忆…" aria-label="搜索记忆"><button id="memory-add" class="pill">留下一刻</button></div><form class="memory-form" hidden><label for="memory-title">这一刻的名字</label><input id="memory-title" class="feature-field" maxlength="60" required placeholder="例如：一起听雨的晚上"><label for="memory-date">日期</label><input id="memory-date" class="feature-field" type="date" required><label for="memory-body">想记住的细节</label><textarea id="memory-body" class="feature-field" maxlength="2000" rows="3" required placeholder="把小小的细节也写下来。"></textarea><div class="feature-actions"><button class="feature-button pill pill-solid" type="submit">留在记忆里</button><button class="feature-button memory-cancel" type="button">收起</button></div></form><div class="memory-list"></div><button class="memory-undo" hidden>撤销移除</button><p class="feature-status" role="status"></p>';
  const form=root.querySelector('form'),list=root.querySelector('.memory-list'),status=root.querySelector('.feature-status');let removed=null;
  root.querySelector('#memory-date').value=today();root.querySelector('#memory-add').onclick=()=>{form.hidden=false;root.querySelector('#memory-title').focus();};root.querySelector('.memory-cancel').onclick=()=>form.hidden=true;
  const draw=()=>{const query=root.querySelector('#memory-search').value.toLocaleLowerCase();const rows=memories.filter(x=>(x.title+' '+x.body).toLocaleLowerCase().includes(query)).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.date.localeCompare(a.date));list.replaceChildren();if(!rows.length){const empty=htmlNode('p','feature-empty',query?'这一句，还没找到。':'有些片刻很轻，却值得留很久。');empty.append(htmlNode('small','',query?'换一个词再试试。':'从「留下一刻」开始。'));list.append(empty);return;}rows.forEach(m=>{const card=htmlNode('article','memory-card'+(m.pinned?' pinned':''));const time=htmlNode('time','',m.date+(m.pinned?' / 置顶':''));const footer=document.createElement('footer');footer.append(button(m.pinned?'取消置顶':'置顶',()=>{const next=memories.map(x=>x.id===m.id?{...x,pinned:!x.pinned}:x);if(persist('between-memories',next)){memories=next;draw();}}),button('移除',()=>{const next=memories.filter(x=>x.id!==m.id);if(persist('between-memories',next)){removed=m;memories=next;root.querySelector('.memory-undo').hidden=false;draw();}}));card.append(time,htmlNode('h2','',m.title),htmlNode('p','',m.body),footer);list.append(card);});};
  form.onsubmit=e=>{e.preventDefault();const title=root.querySelector('#memory-title').value.trim(),body=root.querySelector('#memory-body').value.trim(),date=root.querySelector('#memory-date').value;if(!title||!body||!date)return;const next=[...memories,{id:uid(),title,body,date,pinned:false}];if(persist('between-memories',next)){memories=next;form.reset();root.querySelector('#memory-date').value=today();form.hidden=true;status.textContent='这一刻，记住了。';draw();}};
  root.querySelector('.memory-undo').onclick=()=>{if(removed){const next=[...memories,removed];if(persist('between-memories',next)){memories=next;removed=null;root.querySelector('.memory-undo').hidden=true;draw();}}};root.querySelector('#memory-search').addEventListener('input',draw);draw();
  window.betweenServer?.decorateMemoryRoom(root);
 }
 // UNSENT LETTERS — autosaved draft and local sealed envelopes.
 const letterDialog=document.createElement('dialog');letterDialog.className='letter-read-dialog';document.body.append(letterDialog);
 function letterRoom(root){root.innerHTML='<p class="feature-subtitle">有些话，可以先不寄出。</p><div class="letter-intro"><span>UNSENT / PRIVATE</span><button id="letter-new" class="pill">写一封信</button></div><form class="letter-form" hidden><p class="letter-to"></p><label class="sr-only" for="letter-title">信的标题</label><input id="letter-title" maxlength="80" placeholder="给这一封信起个名字"><label class="sr-only" for="letter-body">信的内容</label><textarea id="letter-body" maxlength="10000" placeholder="想对你说的话，慢慢写。"></textarea><div class="letter-stamp"><span class="letter-draft-status">草稿只在本机</span><button type="submit" class="pill pill-solid">封存这封信</button></div></form><div class="letter-list"></div><p class="feature-status" role="status"></p>';
  const form=root.querySelector('form'),list=root.querySelector('.letter-list');let draft=read('between-letter-draft',{title:'',body:''});root.querySelector('.letter-to').textContent='To '+prefs.partnerName;root.querySelector('#letter-title').value=draft.title||'';root.querySelector('#letter-body').value=draft.body||'';if(draft.body||draft.title)form.hidden=false;
  const showLetter=letter=>{letterDialog.replaceChildren();letterDialog.append(htmlNode('p','feature-label',dateLabel(letter.date)+' / 仅在本机封存'),htmlNode('h2','',letter.title),htmlNode('p','letter-read-body',letter.body));const actions=htmlNode('div','feature-actions');actions.append(button('导出这封信',()=>downloadLocal(letter.title+'.txt',letter.title+'\n\n'+letter.body,'text/plain;charset=utf-8')),button('合上',()=>letterDialog.close()));letterDialog.append(actions,button('移除这封信',async()=>{letterDialog.close();if(!await confirmAction('移除这封信？','会从本机移除这封已封存的信。建议先导出需要保留的内容。','移除'))return;const next=letters.filter(x=>x.id!==letter.id);if(persist('between-letters',next)){letters=next;draw();toast('已移除这封信。');}}));letterDialog.showModal();};
  const draw=()=>{list.replaceChildren();if(!letters.length)list.append(htmlNode('p','feature-empty','暂时没有封存的信。写下来，也是一种靠近。'));[...letters].reverse().forEach(l=>{const b=button('',()=>showLetter(l),'sealed-letter');b.append(htmlNode('strong','',l.title),htmlNode('span','',dateLabel(l.date)+' / 给 '+l.to+' / 已封存于本机'));list.append(b);});};
  root.querySelector('#letter-new').onclick=()=>{form.hidden=false;root.querySelector('#letter-body').focus();};
  const saveDraft=()=>{const next={title:root.querySelector('#letter-title').value,body:root.querySelector('#letter-body').value};if(persist('between-letter-draft',next))root.querySelector('.letter-draft-status').textContent='草稿已保存';};root.querySelector('#letter-title').addEventListener('input',saveDraft);root.querySelector('#letter-body').addEventListener('input',saveDraft);
  form.onsubmit=e=>{e.preventDefault();const body=root.querySelector('#letter-body').value.trim(),title=root.querySelector('#letter-title').value.trim()||'一封未寄出的信';if(!body){root.querySelector('#letter-body').focus();return;}const next=[...letters,{id:uid(),title,body,to:prefs.partnerName,date:new Date().toISOString()}];if(persist('between-letters',next)){letters=next;localStorage.removeItem('between-letter-draft');form.reset();form.hidden=true;root.querySelector('.feature-status').textContent='已封存于本机，没有发送给任何人。';draw();}};draw();
  window.betweenServer?.decorateLetterRoom(root);
 }
 // Shared backup hook: text only. Old photo/audio files stay in this browser and are excluded.
 window.betweenFeatures={exportData:()=>({memories,letters,letterDraft:read('between-letter-draft',{title:'',body:''}),wordPhotos:window.betweenWordPhotos?.list()||[],presence:window.betweenPresence?.history()||[]}),validate(raw){if(!raw||!Array.isArray(raw.memories)||!Array.isArray(raw.letters)||raw.memories.length>5000||raw.letters.length>5000)throw new Error('片段备份无效');const ms=raw.memories.map(m=>{if(!m||typeof m.id!=='string'||typeof m.title!=='string'||m.title.length>60||typeof m.body!=='string'||m.body.length>2000||!/^\d{4}-\d{2}-\d{2}$/.test(m.date))throw new Error('记忆备份无效');return {id:m.id.slice(0,100),title:m.title,body:m.body,date:m.date,pinned:m.pinned===true};});const ls=raw.letters.map(l=>{if(!l||typeof l.id!=='string'||typeof l.title!=='string'||l.title.length>80||typeof l.body!=='string'||l.body.length>10000||Number.isNaN(Date.parse(l.date)))throw new Error('信件备份无效');return {id:l.id.slice(0,100),title:l.title,body:l.body,date:new Date(l.date).toISOString(),to:typeof l.to==='string'?l.to.slice(0,24):'你'};});return {memories:ms,letters:ls,wordPhotos:window.betweenWordPhotos?window.betweenWordPhotos.validate(raw.wordPhotos):[],presence:window.betweenPresence?window.betweenPresence.validate(raw.presence):[]};},restore(raw){const data=this.validate(raw),mi=new Set(memories.map(x=>x.id)),li=new Set(letters.map(x=>x.id));const ms=[...memories,...data.memories.filter(x=>!mi.has(x.id))],ls=[...letters,...data.letters.filter(x=>!li.has(x.id))];if(!persist('between-memories',ms)||!persist('between-letters',ls))throw new Error('部分片段保存失败，请检查本地空间');memories=ms;letters=ls;window.betweenWordPhotos?.restore(data.wordPhotos);window.betweenPresence?.restore(data.presence);}};
 window.addEventListener('pagehide',cleanupTransition);
 // Tint only the dark anatomical strokes revealed inside the opening, not the outer torso.
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.classList.add('motion-svg-defs');svg.innerHTML='<defs><filter id="bone-blue-ink" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 .094 0 0 0 0 .204 0 0 0 0 .831 -.2126 -.7152 -.0722 0 1"/><feComposite in2="SourceAlpha" operator="in"/></filter></defs>';document.body.prepend(svg);
 const back=$('[data-art="within"]');if(back){const tint=document.createElement('div');tint.className='within-pigment';tint.innerHTML='<svg viewBox="0 0 1254 1254" aria-hidden="true"><image href="assets/back-open.png" width="1254" height="1254" filter="url(#bone-blue-ink)"/></svg>';back.append(tint);}
 if(location.hash.startsWith('#piece-')&&room[location.hash.slice(7)])commitRoom(location.hash.slice(7));
})();
