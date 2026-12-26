/* 「相见」: inviting him, answering his invitations, the meeting itself and the record of past ones.
   Meetings live on the server (server/meetings.mjs); server-link.js hands them over with setMeetings and the
   live 'meeting' event. Opened from the chat header, the banner under it, or #meet. */
(()=>{
const $=s=>document.querySelector(s);
const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
const zone=()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch{return '';}};
const post=async(path,body)=>{
 const r=await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Time-Zone':zone()},body:JSON.stringify(body)});
 const data=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(data.error||('server '+r.status));
 return data;
};
const fmt=(v,opts)=>{try{return new Intl.DateTimeFormat('zh-CN',{hour12:false,...opts}).format(new Date(v));}catch{return '';}};
const clock=v=>fmt(v,{hour:'2-digit',minute:'2-digit'});
const dayClock=v=>fmt(v,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const sameDay=(a,b)=>new Date(a).toDateString()===new Date(b).toDateString();
const when=v=>Math.abs(new Date(v)-Date.now())<5*60000?'现在':sameDay(v,Date.now())?'今天 '+clock(v):dayClock(v);
const himName=()=>window.prefs?.partnerName||'他';
const ENDED={her:'你离开了',him:'他起身告别',idle:'很久没有动静，这次就到这里',world:'他被带去了那边',absent:'约好的时间过了两个小时，你没有去'};

let meetings=[],link='open',running=false,linked=false,reading=null;
const toasted=new Set();

/* --- the view --- */
const view=node('section','view feature-page meet-page');view.id='meet-view';view.hidden=true;view.setAttribute('aria-labelledby','meet-title');
view.innerHTML='<header class="feature-header meet-header"><div class="feature-topline"><button class="feature-back meet-back" type="button">← 对话</button><span>BETWEEN US / 相见</span></div><div class="feature-lockup meet-lockup"><div class="feature-name"><span class="feature-bracket" aria-hidden="true">[</span><h1 id="meet-title">FACE<br>TO FACE —</h1><p>相见 *</p><span class="feature-close" aria-hidden="true">]</span></div><aside class="feature-marginal"><span>MEET</span><i>Same place,<br>same hour.</i><b aria-hidden="true">●</b></aside></div></header><div class="meet-body"></div>';
$('#main')?.append(view);
const body=view.querySelector('.meet-body');
view.querySelector('.meet-back').addEventListener('click',()=>{if(reading){reading=null;draw();return;}navigate('talk');});

function openMeet(){
 if(!linked){toast?.('连上服务器以后才能相见。');return;}
 reading=null;
 if(current!=='meet'){
  const show=()=>{
   const old=document.getElementById(current+'-view');if(old)old.hidden=true;
   view.hidden=false;view.classList.remove('entering');void view.offsetWidth;view.classList.add('entering');
   current='meet';document.body.dataset.page='meet';history.replaceState(null,'','#meet');
   document.querySelectorAll('[data-page]').forEach(b=>{if(b.dataset.page==='talk')b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
   window.dispatchEvent(new CustomEvent('between:view',{detail:'meet'}));
  };
  if(window.betweenMotion)betweenMotion.swap(show,'forward');else show();
 }
 draw();window.scrollTo(0,0);
 const h=view.querySelector('h1');h.tabIndex=-1;h.focus({preventScroll:true});
}

/* --- entry points on the chat page --- */
const tools=$('.chat-header .header-tools');
const headerButton=node('button','icon-button meet-open');headerButton.type='button';headerButton.id='open-meet';headerButton.setAttribute('aria-label','相见');headerButton.hidden=true;
headerButton.innerHTML='<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="9" cy="12" r="5.2"/><circle cx="15" cy="12" r="5.2"/></svg><i aria-hidden="true"></i>';
headerButton.addEventListener('click',openMeet);
tools?.prepend(headerButton);
const banner=node('button','meet-banner');banner.type='button';banner.hidden=true;banner.addEventListener('click',openMeet);
$('.talk-secondary')?.after(banner);

const active=()=>meetings.find(m=>m.status==='on')||null;
const open=()=>meetings.find(m=>m.status==='invited'||m.status==='set')||null;
const due=m=>m?.status==='set'&&new Date(m.at)-Date.now()<10*60000;
function markEntryPoints(){
 headerButton.hidden=!linked;
 const on=active(),o=open();
 let text='';
 if(on)text=`你们正在相见 · ${on.place} →`;
 else if(o?.from==='him'&&o.status==='invited')text=`${himName()}约你见面 · ${o.place} →`;
 else if(due(o))text=`约好的时间到了 · ${o.place} · 去见${himName()} →`;
 else if(o?.status==='set')text=`约好了 · ${when(o.at)} · ${o.place}`;
 banner.hidden=!text;banner.textContent=text;
 const calling=Boolean(on||(o?.from==='him'&&o.status==='invited')||due(o));
 headerButton.classList.toggle('is-calling',calling);document.body.classList.toggle('meet-calling',calling);
}
setInterval(()=>{markEntryPoints();if(current==='meet'&&open()?.status==='set'&&!reading)draw();},60000);

/* --- drawing --- */
function draw(){
 markEntryPoints();
 if(view.hidden)return;
 // In a meeting that is already on screen only the conversation is redrawn: the box she types in stays.
 const on0=active(),form0=body.querySelector('.meet-composer');
 if(on0&&!reading&&form0&&form0.dataset.id===on0.id){
  // What changed since the last drawing (a new stretch, her line) fades up.
  const old=body.querySelector('.meet-stream'),before=old?[...old.children].map(c=>c.textContent):[];
  const next=stream(on0,true);[...next.children].forEach((c,i)=>{if(c.textContent!==before[i])c.classList.add('is-new');});
  if(old)old.replaceWith(next);
  keepLatestInSight(form0);
  return;
 }
 const keep=body.querySelector('textarea')?.value||'';
 const focused=document.activeElement?.closest?.('.meet-body textarea');
 body.replaceChildren();
 view.classList.remove('is-on','is-reading');
 view.querySelector('.meet-back').textContent=reading?'← 相见':'← 对话';
 if(reading){const m=meetings.find(x=>x.id===reading);if(m){view.classList.add('is-reading');drawReader(m);return;}reading=null;}
 const on=active(),o=open();
 if(on){view.classList.add('is-on');drawMeeting(on,keep,focused);return;}
 if(o)drawOpen(o);else drawInvite();
 drawRecords();
}

function sceneHead(m,label){
 const head=node('div','meet-scene-head');
 head.append(node('p','feature-label',label),node('h2','',m.place));
 if(m.scene)head.append(node('p','meet-scene-note',m.scene));
 return head;
}
function invitationRecap(m){
 const box=node('div','meet-recap');
 if(m.from==='him'){box.append(node('p','meet-recap-who',`${himName()}约你`));if(m.words)box.append(node('p','meet-line',`「${m.words}」`));if(m.reply?.text)box.append(node('p','meet-recap-her',`你：${m.reply.text}`));}
 else{box.append(node('p','meet-recap-who','你约他'));if(m.words)box.append(node('p','meet-recap-her',m.words));if(m.reply?.text)box.append(node('p','meet-line',`「${m.reply.text}」`));}
 return box;
}
function stretch(e){
 const box=node('div','meet-him');
 const spoken=e.lines.filter(l=>l.kind==='say');
 // Stretches from before 12/26 carry the narration written for them then.
 if(e.parts?.length){
  for(const p of e.parts){
   if(p.narration)box.append(node('p','meet-narration',p.narration));
   else if(spoken[p.line-1])box.append(node('p','meet-line',`「${spoken[p.line-1].text}」`));
  }
 }else{
  // What the people there did since his last stretch, then his stretch as he wrote it.
  for(const a of e.around||[])box.append(node('p','meet-around',a));
  for(const l of e.lines)box.append(node('p',l.kind==='say'?'meet-line':'meet-do',l.kind==='say'?`「${l.text}」`:l.text));
 }
 return box;
}
function stream(m,live){
 const list=node('div','meet-stream');if(live)list.setAttribute('aria-live','polite');
 list.append(invitationRecap(m));
 for(const e of m.entries){
  if(e.who==='her'){const her=node('div','meet-her');her.append(node('span','meet-who','你'),node('p','',e.text));list.append(her);}
  else list.append(stretch(e));
 }
 if(live&&running)list.append(node('p','meet-pending','……'));
 if(m.status==='ended')list.append(node('p','meet-end',`— ${clock(m.endedAt)} · ${ENDED[m.endedBy]||'相见结束'} —`));
 return list;
}

function keepLatestInSight(form){
 // Scroll the page only (never the view itself sideways) so the latest stretch sits above the box.
 requestAnimationFrame(()=>{const last=body.querySelector('.meet-stream')?.lastElementChild;if(!last)return;const r=last.getBoundingClientRect(),limit=form.getBoundingClientRect().top-12;if(r.bottom>limit)window.scrollBy(0,r.bottom-limit);});
}
function drawMeeting(m,keep,focused){
 body.append(sceneHead(m,`相见中 · ${clock(m.startedAt)} 起`),stream(m,true));
 const form=node('form','meet-composer');form.dataset.id=m.id;
 form.innerHTML='<label class="sr-only" for="meet-text">你说的话、做的事</label><textarea id="meet-text" rows="3" maxlength="2000" placeholder="写下你说的话、做的事"></textarea><div class="meet-actions"><button type="button" class="meet-leave">离开</button><span class="meet-status" role="status"></span><button type="submit" class="meet-send pill pill-solid pill-small">写下</button></div>';
 const box=form.querySelector('textarea'),status=form.querySelector('.meet-status'),leave=form.querySelector('.meet-leave');
 box.value=keep;
 let typedAt=0;
 box.addEventListener('input',()=>{if(!box.value.trim()||Date.now()-typedAt<3000)return;typedAt=Date.now();fetch('/api/typing',{method:'POST',credentials:'same-origin',keepalive:true}).catch(()=>{});});
 box.addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();form.requestSubmit();}});
 form.addEventListener('submit',async e=>{
  e.preventDefault();const text=box.value.trim();if(!text){box.focus();return;}
  // Cleared at once: the live event for her own line can redraw the page before this request returns.
  const clientId=crypto.randomUUID(),send=form.querySelector('.meet-send');send.disabled=true;status.textContent='';box.value='';
  try{
   const r=await post('/api/meetings/say',{id:m.id,text,clientId});
   const now=meetings.find(x=>x.id===m.id)||m;
   update({...now,entries:[...now.entries.filter(x=>x.id!==r.entry.id),r.entry]},true);
  }catch(error){
   const current=body.querySelector('textarea');if(current&&!current.value)current.value=text;
   const shown=body.querySelector('.meet-composer .meet-status');if(shown)shown.textContent=error.message==='no meeting on'?'相见已经结束了。':'没写上，稍后再试。';
  }
  finally{const b=body.querySelector('.meet-send');if(b)b.disabled=false;send.disabled=false;}
 });
 let armed=null;
 leave.addEventListener('click',async()=>{
  if(!armed){leave.textContent='确定离开？';leave.classList.add('armed');armed=setTimeout(()=>{armed=null;leave.textContent='离开';leave.classList.remove('armed');},4000);return;}
  clearTimeout(armed);leave.disabled=true;
  try{const r=await post('/api/meetings/leave',{id:m.id});update(r.meeting);}catch{status.textContent='没离开成，稍后再试。';leave.disabled=false;}
 });
 body.append(form);
 if(focused)box.focus({preventScroll:true});
 if(!focused)keepLatestInSight(form);
}

function drawOpen(m){
 const card=node('article','meet-card');
 const status=node('p','meet-status');status.setAttribute('role','status');
 const button=(text,cls,fn)=>{const b=node('button',cls,text);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;status.textContent='';try{await fn();}catch(error){status.textContent=error.message==='he is across'?`${himName()}现在在那边。`:error.message==='not yet'?'还没到时间。':'没成功，稍后再试。';}b.disabled=false;});return b;};
 if(m.from==='him'&&m.status==='invited'){
  card.append(sceneHead(m,`${himName()}约你 · ${when(m.at)}`));
  if(m.words)card.append(node('p','meet-line',`「${m.words}」`));
  const reply=node('textarea','meet-reply');reply.rows=2;reply.maxLength=1000;reply.placeholder='回他一句（可以不写）';reply.setAttribute('aria-label','回他一句');
  const actions=node('div','meet-actions');
  actions.append(button('这次不行','meet-secondary',async()=>{const r=await post('/api/meetings/answer',{id:m.id,accept:false,words:reply.value.trim()});update(r.meeting);}),button('好，去','meet-primary pill pill-solid',async()=>{const r=await post('/api/meetings/answer',{id:m.id,accept:true,words:reply.value.trim()});update(r.meeting);}));
  card.append(reply,actions,status);
 }else if(m.status==='invited'){
  card.append(sceneHead(m,`你约了${himName()} · ${when(m.at)}`));
  if(m.words)card.append(node('p','meet-recap-her',m.words));
  card.append(node('p','meet-wait',running?`${himName()}在看你的邀请…`:`等${himName()}回答。他放下手机的时候，要等他拿起来才看得到。`));
  const actions=node('div','meet-actions');actions.append(button('撤回邀请','meet-secondary',async()=>{const r=await post('/api/meetings/withdraw',{id:m.id});update(r.meeting);}));
  card.append(actions,status);
 }else{
  card.append(sceneHead(m,`约好了 · ${when(m.at)}`));
  const said=m.from==='him'?m.words:m.reply?.text;
  if(said)card.append(node('p','meet-line',`「${said}」`));
  const actions=node('div','meet-actions');
  actions.append(button('取消约定','meet-secondary',async()=>{const r=await post('/api/meetings/withdraw',{id:m.id});update(r.meeting);}));
  if(due(m))actions.append(button(`去见${himName()}`,'meet-primary pill pill-solid',async()=>{const r=await post('/api/meetings/arrive',{id:m.id});update(r.meeting);}));
  else card.append(node('p','meet-wait','到时间前十分钟，这里会出现「去见他」。'));
  card.append(actions,status);
 }
 body.append(card);
}

function drawInvite(){
 const last=meetings.filter(m=>m.status!=='on').at(-1);
 if(last?.status==='declined'){
  const note=node('div','meet-card meet-outcome');
  note.append(node('p','feature-label',last.from==='her'?`${himName()}这次去不了 · ${last.place}`:`你回绝了这次 · ${last.place}`));
  if(last.from==='her'&&last.reply?.text)note.append(node('p','meet-line',`「${last.reply.text}」`));
  body.append(note);
 }else if(last?.status==='lapsed')body.append(node('p','meet-wait',`${himName()}去了那边，${last.place}那次没能见成。`));
 const form=node('form','meet-invite');
 form.innerHTML='<p class="feature-subtitle">约他见一面。他会看自己这会儿在做什么、想不想去，再回你。</p><label><span>地点</span><input name="place" maxlength="80" required placeholder="比如：神保町的喫茶店"></label><label><span>想一起做什么</span><textarea name="scene" rows="2" maxlength="400" placeholder="一句话就好"></textarea></label><label><span>对他说的话</span><textarea name="words" rows="2" maxlength="1000" placeholder="邀请他的原话"></textarea></label><fieldset class="meet-when"><legend>什么时候</legend><label><input type="radio" name="when" value="now" checked> 现在</label><label><input type="radio" name="when" value="later"> 定个时间</label><input type="datetime-local" name="at" hidden></fieldset><div class="meet-actions"><span class="meet-status" role="status"></span><button type="submit" class="meet-primary pill pill-solid">发出邀请</button></div>';
 const at=form.querySelector('[name=at]'),status=form.querySelector('.meet-status');
 const local=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
 at.min=local(new Date());at.max=local(new Date(Date.now()+47*3600000));
 form.querySelectorAll('[name=when]').forEach(r=>r.addEventListener('change',()=>{at.hidden=form.when.value!=='later';if(!at.hidden&&!at.value)at.value=local(new Date(Date.now()+3600000));}));
 if(link!=='open'){form.querySelectorAll('input,textarea,button').forEach(el=>el.disabled=true);status.textContent=`${himName()}现在在那边，见不了面。`;}
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  const later=form.when.value==='later'&&at.value;
  const send=form.querySelector('button[type=submit]');send.disabled=true;status.textContent='';
  try{
   const r=await post('/api/meetings',{place:form.place.value.trim(),scene:form.scene.value.trim(),words:form.words.value.trim(),...(later?{at:new Date(at.value).toISOString()}:{})});
   update(r.meeting);
  }catch(error){status.textContent=error.message==='he is across'?`${himName()}现在在那边。`:error.message==='bad time'?'时间要在两天以内。':error.message==='one is already open'?'已经有一个邀请还没结果。':'没发出去，稍后再试。';send.disabled=false;}
 });
 body.append(form);
}

function drawRecords(){
 const past=meetings.filter(m=>m.status==='ended'&&m.entries.length).reverse();
 if(!past.length)return;
 const box=node('section','meet-records');box.append(node('h2','feature-label','相见记录 / RECORD'));
 for(const m of past){
  const b=node('button','meet-record');b.type='button';
  b.append(node('strong','',m.place),node('span','',`${dayClock(m.startedAt)} · ${m.entries.length} 段`));
  b.addEventListener('click',()=>{reading=m.id;draw();window.scrollTo(0,0);});
  box.append(b);
 }
 body.append(box);
}
function drawReader(m){
 body.append(sceneHead(m,`${dayClock(m.startedAt)} — ${clock(m.endedAt)}`),stream(m,false));
}

/* --- data from server-link.js --- */
function update(m,quiet){
 if(!m?.id)return;
 const i=meetings.findIndex(x=>x.id===m.id);
 if(i>=0)meetings[i]=m;else meetings.push(m);
 meetings.sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
 const last=m.entries.at(-1);
 if(!quiet&&current!=='meet'&&last?.who==='him'&&m.status==='on'&&!toasted.has(last.id)){toasted.add(last.id);toast?.(`${himName()}：${(last.lines.find(l=>l.kind==='say')?.text||'……').slice(0,40)}`);}
 draw();
}
window.betweenMeetings={
 set(list,{link:l}={}){linked=true;meetings=(list||[]).filter(m=>m&&m.id);if(l)link=l;draw();if(location.hash==='#meet'&&current!=='meet')openMeet();},
 update,
 setLink(l){if(l){link=l;draw();}},
 setRunning(on){if(running===on)return;running=on;if(current==='meet')draw();},
 open:openMeet,
};
})();
