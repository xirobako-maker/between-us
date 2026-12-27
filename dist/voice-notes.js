/* His voice messages: a dashed hairline dial that plays his voice (a blue arc runs round it as it plays, like the ring on his
   avatar), a voiceprint ruled on a guide line, a red dot until it has been heard, and his words
   behind a long press (转文字 in the message menu). The sound comes from /api/voice-notes/<message id>
   (server/index.mjs); one plays at a time. Called by renderEntries (chat-settings.js) for entries with `audio`. */
(()=>{
const HEARD='between-voice-heard';
let heard;try{heard=new Set(JSON.parse(localStorage.getItem(HEARD)||'[]'));}catch{heard=new Set();}
const saveHeard=()=>{try{localStorage.setItem(HEARD,JSON.stringify([...heard].slice(-800)));}catch{}};
const audio=new Audio();audio.preload='none';
let current=null,currentMs=0;const shown=new Set();
const bubbles=()=>document.querySelectorAll('#entries .message-bubble.is-voice');
const bubbleOf=id=>[...bubbles()].find(b=>b.dataset.voiceId===id);

const R=12.5,RING=2*Math.PI*R;
const clockOf=ms=>{const s=Math.max(0,Math.round(ms/1000));return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;};
/* As it plays: the arc and its dot go round the dial, the played part of the voiceprint turns blue, the time counts up. */
function paint(){
 const total=Number.isFinite(audio.duration)&&audio.duration>0?audio.duration*1000:currentMs;
 const share=current&&total?Math.min(1,audio.currentTime*1000/total):0;
 for(const b of bubbles()){
  const on=b.dataset.voiceId===current&&!audio.paused,s=on?share:0;
  b.classList.toggle('is-playing',on);
  const bars=b.querySelectorAll('.voice-bar'),k=Math.round(s*bars.length);
  bars.forEach((x,i)=>x.classList.toggle('is-past',i<k));
  b.querySelector('.dial-arc')?.setAttribute('stroke-dashoffset',String(RING*(1-s)));
  const head=b.querySelector('.dial-head');if(head){head.setAttribute('cx',String(15+R*Math.sin(2*Math.PI*s)));head.setAttribute('cy',String(15-R*Math.cos(2*Math.PI*s)));}
  const time=b.querySelector('.voice-time');if(time)time.textContent=on?clockOf(audio.currentTime*1000):clockOf(Number(b.dataset.ms));
 }
 if(current&&!audio.paused)requestAnimationFrame(paint);
}
const stop=()=>{current=null;paint();};
audio.addEventListener('ended',stop);audio.addEventListener('pause',paint);audio.addEventListener('playing',paint);
audio.addEventListener('error',()=>{if(!current)return;stop();if(typeof toast==='function')toast('语音没能播放，稍后再试。');});
function toggle(entry){
 if(current===entry.id&&!audio.paused){audio.pause();stop();return;}
 current=entry.id;currentMs=entry.audio.ms;audio.src='/api/voice-notes/'+encodeURIComponent(entry.id);
 audio.play().catch(stop);
 if(!heard.has(entry.id)){heard.add(entry.id);saveHeard();const b=bubbleOf(entry.id);b?.classList.remove('is-unheard');b?.querySelector('.voice-unheard')?.remove();}
 paint();
}

/* A voiceprint of its own for each message, the same every time it is drawn; longer messages, more bars. Hairlines in the page's blue, on a guide line. */
function heights(id,n){
 let h=2166136261;for(const c of id)h=Math.imul(h^c.charCodeAt(0),16777619);
 const rnd=()=>{h^=h<<13;h^=h>>>17;h^=h<<5;return (h>>>0)/4294967296;};
 const out=[];let level=.5;
 for(let i=0;i<n;i++){level=level*.35+rnd()*.65;const edge=Math.min(1,(i+1)/3,(n-i)/3);out.push(Math.round(3+13*level*(.45+.55*edge)));}
 return out;
}
function fill(bubble,entry,words,searching){
 const seconds=Math.max(1,Math.round(entry.audio.ms/1000)),n=Math.max(14,Math.min(48,Math.round(12+seconds*1.8)));
 bubble.classList.add('is-voice');bubble.dataset.voiceId=entry.id;bubble.dataset.ms=String(entry.audio.ms);
 const play=document.createElement('button');play.type='button';play.className='voice-play';play.setAttribute('aria-label',`播放语音，${seconds} 秒`);
 const dial=document.createElement('span');dial.className='voice-dial';
 dial.innerHTML=`<svg viewBox="0 0 30 30" aria-hidden="true"><circle class="dial-ring" cx="15" cy="15" r="${R}"/><circle class="dial-arc" cx="15" cy="15" r="${R}" stroke-dasharray="${RING}" stroke-dashoffset="${RING}" transform="rotate(-90 15 15)"/><circle class="dial-head" cx="15" cy="${15-R}" r="1.7"/><path class="dial-play" d="M12.7 10.6 18.9 15 12.7 19.4Z"/><path class="dial-pause" d="M12.9 11v8M17.1 11v8"/></svg>`;
 const wave=document.createElement('span');wave.className='voice-wave';wave.setAttribute('aria-hidden','true');
 for(const px of heights(entry.id,n)){const bar=document.createElement('span');bar.className='voice-bar';bar.style.height=px+'px';wave.append(bar);}
 const time=document.createElement('span');time.className='voice-time';time.textContent=clockOf(entry.audio.ms);
 play.append(dial,wave,time);
 // A long press opens the message menu; letting go afterwards is not a tap on play.
 let downAt=0;play.addEventListener('pointerdown',()=>{downAt=Date.now();});
 play.addEventListener('click',ev=>{ev.stopPropagation();if(Date.now()-downAt>450)return;toggle(entry);});
 words.classList.add('voice-words');words.hidden=!(searching||shown.has(entry.id));
 bubble.append(play,words);
 if(!heard.has(entry.id)){bubble.classList.add('is-unheard');const dot=document.createElement('span');dot.className='voice-unheard';dot.setAttribute('aria-label','未听');bubble.append(dot);}
 if(current===entry.id&&!audio.paused)requestAnimationFrame(paint);
}
function toggleWords(id){
 const show=!shown.has(id);if(show)shown.add(id);else shown.delete(id);
 const words=bubbleOf(id)?.querySelector('.voice-words');if(words)words.hidden=!show;
}
window.betweenVoiceNotes={fill,toggleWords,isShown:id=>shown.has(id)};
})();
