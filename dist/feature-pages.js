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
 function cleanupTransition(){transitionTL?.kill();transitionTL=null;transitionLayer?.remove();transitionLayer=null;}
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

 // 03 相册转场的浪：油画（照库尔贝《浪》、艾瓦佐夫斯基《第九个浪头》画）。浪线是几组前尖后缓的浪叠起来，往这层要去的方向倾；
 // 浪尖薄处透光，朝光的坡接住天光，往下沉成深蓝；笔触两头收尖、半透明叠色，顺着浪势走；浪头堆碎白，有飞沫和水雾，碎沫往前下方拖开。
 // 每层画成一块 canvas（生成器，每画一小块让一次）。素描版（蓝墨版画）没用上，存在本机另一个文件夹里。
 const tideArt=(()=>{
 const rnd=(a,b)=>a+Math.random()*(b-a),clamp=v=>v<0?0:v>1?1:v;
 const ss=(a,b,v)=>{const t=clamp((v-a)/(b-a));return t*t*(3-2*t);};
 const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
 const rgb=(c,a=1)=>`rgba(${Math.max(0,Math.min(255,c[0]|0))},${Math.max(0,Math.min(255,c[1]|0))},${Math.max(0,Math.min(255,c[2]|0))},${a.toFixed(3)})`;
 const perm=new Uint8Array(512),vals=new Float32Array(256);
 for(let i=0;i<256;i++){perm[i]=i;vals[i]=Math.random();}
 for(let i=255;i>0;i--){const j=Math.random()*(i+1)|0,t=perm[i];perm[i]=perm[j];perm[j]=t;}
 for(let i=0;i<256;i++)perm[i+256]=perm[i];
 const noise=(x,y)=>{const xi=Math.floor(x),yi=Math.floor(y),xf=x-xi,yf=y-yi,X=xi&255,Y=yi&255;
  const a=vals[perm[X+perm[Y]]],b=vals[perm[X+1+perm[Y]]],c=vals[perm[X+perm[Y+1]]],d=vals[perm[X+1+perm[Y+1]]];
  const u=xf*xf*(3-2*xf),v=yf*yf*(3-2*yf);return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;};

 // Crest line: a sum of Gerstner (trochoid) swells, sharp crests and broad troughs, leaning toward where the layer travels.
 function crestLine(LW,BASE,dir,W,STEP){
  const cs=[[rnd(.9,1.1),rnd(12,14.5),.75],[rnd(.44,.54),rnd(6,8),.8],[rnd(.21,.26),rnd(2.6,3.4),.7],[rnd(.095,.12),rnd(.8,1.2),.4]]
   .map(([l,A,Q])=>({k:2*Math.PI/(l*W),A,Q,p:rnd(0,7)}));
  const ek=2*Math.PI/(rnd(1.4,1.9)*W),ep=rnd(0,7),lean=.32*dir,pts=[];
  for(let s=-W*.4;s<=LW+W*.4;s+=1.5){
   const env=.75+.32*Math.sin(ek*s+ep);let X=s,Y=0;
   for(let i=0;i<4;i++){const c=cs[i],th=c.k*s+c.p,A=i<2?c.A*env:c.A;X-=c.Q*A*Math.sin(th);Y+=A*Math.cos(th);}
   pts.push(X+lean*Y,BASE-Y);
  }
  const N=Math.ceil(LW/STEP)+3,ey=new Float32Array(N),M=pts.length/2;let j=0;
  for(let i=0;i<N;i++){const x=(i-1)*STEP;while(j<M-2&&pts[2*j+2]<x)j++;const x0=pts[2*j],y0=pts[2*j+1],x1=pts[2*j+2],y1=pts[2*j+3];ey[i]=y0+(y1-y0)*clamp((x-x0)/((x1-x0)||1));}
  return ey;
 }
 function analyse(ey,STEP){
  const N=ey.length,sl=new Float32Array(N),lit=new Float32Array(N),hh=new Float32Array(N);let lo=1e9,hi=-1e9;
  for(let i=0;i<N;i++){if(ey[i]<lo)lo=ey[i];if(ey[i]>hi)hi=ey[i];}
  for(let i=0;i<N;i++){const s=(ey[Math.min(N-1,i+2)]-ey[Math.max(0,i-2)])/(4*STEP);sl[i]=s;lit[i]=clamp((.8-.6*s)/Math.sqrt(1+s*s));hh[i]=(hi-ey[i])/((hi-lo)||1);}
  const crests=[];
  for(let i=8;i<N-8;i++){if(hh[i]<.6)continue;let top=true;for(let j=i-14;j<=i+14;j++)if(j!==i&&j>=0&&j<N&&(ey[j]<ey[i]||(ey[j]===ey[i]&&j<i))){top=false;break;}if(top)crests.push({i,x:(i-1)*STEP,y:ey[i],f:(hh[i]-.6)/.4});}
  const at=(arr,x)=>{const f=x/STEP+1;let i=Math.floor(f);if(i<0)i=0;if(i>N-2)i=N-2;const t=clamp(f-i);return arr[i]+(arr[i+1]-arr[i])*t;};
  return {sl,lit,hh,crests,at};
 }
 function crestPath(ctx,ey,STEP,bottom,jit=0){ctx.beginPath();ctx.moveTo(-STEP,ey[0]);for(let i=1;i<ey.length;i++)ctx.lineTo((i-1)*STEP,ey[i]+(jit?(noise(i*.37,5.3)-.5)*jit:0));ctx.lineTo((ey.length-2)*STEP,bottom);ctx.lineTo(-STEP,bottom);ctx.closePath();}
 const NAVY=[8,16,70],DEEP=[13,30,130],BLUE=[24,52,212],ULTRA=[56,92,226],SKY=[164,182,236],GLOW=[70,156,232],FOAM=[244,244,240],FOAMSH=[150,166,214],HAZE=[196,206,236];
 return function*(dir,tone,W,H,C){
  const LW=W*1.8,ch=H+C,BASE=64,STEP=2,sc=Math.min(1.5,(devicePixelRatio||1)*.6);
  const cv=document.createElement('canvas');cv.width=Math.round(LW*sc);cv.height=Math.round(ch*sc);cv.className='tide-paint';
  const ctx=cv.getContext('2d');ctx.scale(sc,sc);ctx.lineCap='round';ctx.lineJoin='round';
  const ey=crestLine(LW,BASE,dir,W,STEP),N=ey.length,{sl,lit,hh,crests,at}=analyse(ey,STEP);
  const hz=c=>mix(HAZE,c,tone);
  yield;
  const foamM=(x,d)=>{let m=0;for(const c of crests){const u=(x-c.x)*dir,len=24+44*c.f;if(u<-12||u>len)continue;const w=(u+12)/(len+12),depth=(5+20*c.f)*Math.pow(Math.sin(Math.PI*Math.min(1,w*1.1)),.6)*(.5+1*noise(x/7+c.i*3,d/6));if(d<depth)return 1;}return m;};
  // 参考色：浪尖一带亮，朝光的坡接住天光，前坡浪尖下透光，往下沉成深蓝
  const ref=(x,d)=>{const l=at(lit,x),s=at(sl,x),h=at(hh,x);
   let v=.68-.32*ss(2,64,d)-.1*ss(64,230,d);
   v+=.44*(l-.52)*Math.exp(-d/45);
   v+=.07*Math.sin(d/38+3*noise(x/160,d/300))*ss(90,200,d);
   v+=.14*(noise(x/200,d/180)-.5)*ss(50,260,d)+.1*(noise(x/50,d/28)-.5);
   let c=v<.18?mix(NAVY,DEEP,clamp(v/.18)):v<.42?mix(DEEP,BLUE,(v-.18)/.24):v<.64?mix(BLUE,ULTRA,(v-.42)/.22):mix(ULTRA,SKY,clamp((v-.64)/.3));
   const g=h*clamp(s*dir*2.4)*Math.exp(-(((d-18)/14)**2));if(g>0)c=mix(c,GLOW,clamp(g*.8));
   return c;};
  // 笔势：浪尖顺着浪线，高浪头底下往前下方滑，深处懒懒地横着走
  const flow=(x,d)=>{const s=at(sl,x);let a=Math.atan(s*Math.exp(-d/60)),sp=0;
   for(const c of crests){const u=(x-c.x)*dir;if(u>-10&&u<90)sp=Math.max(sp,c.f*Math.exp(-(((u-24)/32)**2)));}
   return a+dir*.75*sp*ss(4,26,d)*(1-ss(70,160,d))+.5*(noise(x/110+3,d/80)-.5)*ss(60,220,d);};
  const col=(x,d)=>{let c=ref(x,d);const r=Math.random();if(r<.06)c=mix(c,ULTRA,.18);else if(r<.09)c=mix(c,GLOW,.14);else if(r<.12)c=mix(c,NAVY,.16);const k=1+rnd(-.035,.035);return [c[0]*k,c[1]*k,c[2]*k];};
  // 一笔：沿笔势走几段，两头收尖（不是方头），半透明叠色；有的笔留一道亮棱和两道笔毛痕
  const stroke=(x,y,len,wid,c,a,ridge)=>{const n=len>20?5:3,px=new Float32Array(n+1),py=new Float32Array(n+1);let cx=x-Math.cos(flow(x,y-at(ey,x)))*len/2,cy=y-Math.sin(flow(x,y-at(ey,x)))*len/2;px[0]=cx;py[0]=cy;const hl=len/n;
   for(let i=1;i<=n;i++){const ang=flow(cx,cy-at(ey,cx))+rnd(-.05,.05);cx+=Math.cos(ang)*hl;cy+=Math.sin(ang)*hl;px[i]=cx;py[i]=cy;}
   const nxs=new Float32Array(n+1),nys=new Float32Array(n+1);
   for(let i=0;i<=n;i++){const j0=Math.max(0,i-1),j1=Math.min(n,i+1),dx=px[j1]-px[j0],dy=py[j1]-py[j0],l=Math.hypot(dx,dy)||1;nxs[i]=-dy/l;nys[i]=dx/l;}
   const tw=i=>wid/2*Math.pow(Math.sin(Math.PI*(i/n*.9+.05)),.6);
   ctx.fillStyle=rgb(hz(c),a);ctx.beginPath();ctx.moveTo(px[0]+nxs[0]*tw(0),py[0]+nys[0]*tw(0));
   for(let i=1;i<=n;i++)ctx.lineTo(px[i]+nxs[i]*tw(i),py[i]+nys[i]*tw(i));
   for(let i=n;i>=0;i--)ctx.lineTo(px[i]-nxs[i]*tw(i),py[i]-nys[i]*tw(i));ctx.closePath();ctx.fill();
   if(wid>4){ctx.lineCap='round';for(let k=0;k<2;k++){const o=rnd(-.3,.3),t=rnd(-.18,.18);ctx.lineWidth=rnd(.5,1.2);ctx.strokeStyle=rgb(hz(t>0?mix(c,SKY,t):mix(c,NAVY,-t)),a*rnd(.4,.75));ctx.beginPath();const i0=Math.floor(rnd(0,n/2)),i1=Math.ceil(rnd(n/2,n));for(let i=i0;i<=i1;i++){const ww=tw(i)*2*o;i===i0?ctx.moveTo(px[i]+nxs[i]*ww,py[i]+nys[i]*ww):ctx.lineTo(px[i]+nxs[i]*ww,py[i]+nys[i]*ww);}ctx.stroke();}}
   if(ridge){const sgn=nys[0]<0?1:-1;ctx.lineCap='round';ctx.lineWidth=.8;ctx.strokeStyle=rgb(hz(mix(c,SKY,.45)),.5*a);ctx.beginPath();for(let i=1;i<n;i++){const ww=tw(i)*.8*sgn;i===1?ctx.moveTo(px[i]+nxs[i]*ww,py[i]+nys[i]*ww):ctx.lineTo(px[i]+nxs[i]*ww,py[i]+nys[i]*ww);}ctx.stroke();}};
  const dab=(x,y,ang,L,w,c,a)=>{ctx.lineWidth=w;ctx.strokeStyle=rgb(hz(c),a);ctx.beginPath();ctx.moveTo(x-Math.cos(ang)*L/2,y-Math.sin(ang)*L/2);ctx.lineTo(x+Math.cos(ang)*L/2,y+Math.sin(ang)*L/2);ctx.stroke();};
  // 投在身后那层上的软影
  ctx.save();crestPath(ctx,ey,STEP,BASE+60);ctx.shadowColor='rgba(4,12,60,.16)';ctx.shadowBlur=12;ctx.shadowOffsetY=-4;ctx.fillStyle=rgb(hz(DEEP));ctx.fill();ctx.restore();
  ctx.save();crestPath(ctx,ey,STEP,ch+2,1.6);ctx.clip();
  // 底色
  const top=BASE-30,fx=4,fw=Math.ceil((LW+8)/fx)+1,fh=Math.ceil((ch-top)/fx)+1,off=document.createElement('canvas');off.width=fw;off.height=fh;
  const octx=off.getContext('2d'),img=octx.createImageData(fw,fh),D=img.data;
  for(let j=0;j<fw;j++){const x=j*fx-4,e=at(ey,x);for(let k=0;k<fh;k++){const c=hz(ref(x,Math.max(0,top+k*fx-e))),o=(k*fw+j)*4;D[o]=c[0];D[o+1]=c[1];D[o+2]=c[2];D[o+3]=255;}if(j%24===23)yield;}
  octx.putImageData(img,0,0);ctx.imageSmoothingEnabled=true;ctx.drawImage(off,-4,top,fw*fx,fh*fx);
  // 一遍大笔，深处稀
  for(let y=top;y<ch;){const deep=y-BASE>220,dy=deep?17:12,dx=deep?26:17;
   for(let x=-10;x<LW+10;x+=dx){const px=x+rnd(-dx/2,dx/2),py=y+rnd(-dy/2,dy/2),d=py-at(ey,px);if(d<2)continue;
    stroke(px,py,deep?rnd(50,90):rnd(32,56),deep?rnd(10,16):rnd(8,12),col(px,d),rnd(.4,.7),Math.random()<(deep?.1:.22));}
   y+=dy;yield;}
  // 二遍中笔：上面两百来像素
  for(let y=top;y<BASE+210;y+=8){for(let x=-6;x<LW+6;x+=12){const px=x+rnd(-6,6),py=y+rnd(-4,4),d=py-at(ey,px);if(d<1||d>200)continue;
   stroke(px,py,rnd(18,34),rnd(4,7),col(px,d),rnd(.45,.75)*(1-ss(140,200,d)*.5),Math.random()<.25);}yield;}
  // 三遍小笔：浪尖一带
  for(let y=top;y<BASE+60;y+=4){for(let x=-4;x<LW+4;x+=6){const px=x+rnd(-3,3),py=y+rnd(-2,2),d=py-at(ey,px);if(d<.5||d>48)continue;
   stroke(px,py,rnd(9,16),rnd(2,3.4),col(px,d),rnd(.55,.85),Math.random()<.2);}yield;}
  // 朝光的浪背上几点天光
  ctx.lineCap='round';
  for(let k=0;k<LW/390*60;k++){const x=rnd(0,LW),d=Math.pow(Math.random(),2.2)*300+4;if(at(lit,x)<.62&&Math.random()<.85)continue;const y=at(ey,x)+d;dab(x,y,flow(x,d),rnd(3,9),rnd(.7,1.4),mix(SKY,FOAM,rnd(0,.5)),rnd(.25,.6));}
  yield;
  // 浪花往前下方拖出去的碎沫
  for(const c of crests){const len=24+44*c.f;for(let k=0;k<3+6*c.f;k++){let x=c.x+rnd(0,len)*dir,d=rnd(4,10+14*c.f);const n=Math.round(rnd(14,32));
   for(let i=0;i<n;i++){const fade=1-i/n,ang=flow(x,d);if(Math.random()<.8)dab(x+rnd(-2.5,2.5),at(ey,x)+d+rnd(-2,2),ang+rnd(-.5,.5),rnd(2,6)*fade+1,rnd(.8,2.2),mix(FOAM,SKY,rnd(.1,.5)),rnd(.25,.65)*fade);
    const st=rnd(2.5,4.5);x+=Math.cos(ang)*st;d+=Math.abs(Math.sin(ang))*st+rnd(.4,1.4);}}yield;}
  ctx.restore();
  // 浪尖亮边：朝光处
  ctx.lineCap='butt';for(let i=0;i<N-1;i++){const l=lit[i];if(l<.55)continue;const t=(l-.55)/.45;ctx.strokeStyle=rgb(hz(mix(SKY,FOAM,t)),.25+.45*t);ctx.lineWidth=1.1;ctx.beginPath();ctx.moveTo((i-1)*STEP,ey[i]+.5);ctx.lineTo(i*STEP,ey[i+1]+.5);ctx.stroke();}
  yield;
  // 浪头的厚浪花：在浪头的形状里撒笔，下面灰蓝、上面亮白，中间留几处蓝缝
  ctx.lineCap='round';
  for(const c of crests){const len=24+44*c.f,depth=5+20*c.f;
   for(let pass=0;pass<3;pass++){const n=[90,120,14][pass]*c.f+[24,30,3][pass];
    for(let k=0,tries=0;k<n&&tries<n*6;tries++){const u=rnd(-12,len),x=c.x+u*dir,d=rnd(-2,depth*1.5);if(!foamM(x,Math.max(0,d)))continue;k++;
     const y=at(ey,x)+d,ang=flow(x,Math.max(0,d))+rnd(-.7,.7),rel=clamp(d/depth);
     if(pass===0)dab(x,y,ang,rnd(4,10),rnd(2,4.5),mix(FOAMSH,SKY,rnd(0,.5)),rnd(.75,.95));
     else if(pass===1){if(rel>.75&&Math.random()<.6)continue;dab(x-dir*rnd(0,2),y-rnd(0,2),ang,rnd(3,8),rnd(1.6,3.6),mix(FOAM,SKY,rnd(0,.3)*rel),rnd(.8,1));}
     else dab(x,y,ang,rnd(2,5),rnd(1.5,3),mix(FOAMSH,DEEP,rnd(.3,.7)),rnd(.35,.6));}}
   // 水雾和飞沫
   const mx=c.x+12*dir,my=c.y-4,R=18+16*c.f,g=ctx.createRadialGradient(mx,my,0,mx,my,R);g.addColorStop(0,rgb(hz(FOAM),.22*c.f+.06));g.addColorStop(1,rgb(hz(FOAM),0));ctx.fillStyle=g;ctx.beginPath();ctx.arc(mx,my,R,0,7);ctx.fill();
   for(let k=0;k<22*c.f+6;k++){const x=c.x+rnd(-6,26)*dir,h=Math.pow(Math.random(),1.5)*(8+14*c.f);ctx.fillStyle=rgb(hz(FOAM),rnd(.4,.85));ctx.beginPath();ctx.arc(x,at(ey,x)-1-h,rnd(.4,1.3),0,7);ctx.fill();}yield;}
  return cv;
 };
 })();
 // 四层：后面的层淡（空气感），最前一层最浓；一层往右一层往左。
 // 待在首页闲着时（开屏放完、不在转场里）分小段在后台画好，每段 8ms 左右，首页的动画照常走；点开相册时直接拿走，没画完的当场补完。
 // 离开首页（去对话、设置）就扔掉，省内存；回到首页再画一套新的，所以每次打开的浪都不一样。
 const tideSpecs=[{dir:1,tone:.5},{dir:-1,tone:.66},{dir:1,tone:.82},{dir:-1,tone:1}],TIDE_C=130;
 // 节奏：每层晚 gap 秒出发、rise 秒升到顶，盖满后换页；退时最前一层先走，每层晚 back 秒、fall 秒退下。原来四层只差 .06 秒，几乎一起上来，看不出一层压上一层（12/31）
 const TIDE_PACE={gap:.22,rise:1,back:.14,fall:.85};
 const tide={w:0,h:0,r:0,layers:[],gen:null,timer:0,later:0};
 const tideFits=()=>tide.w===innerWidth&&tide.r===(devicePixelRatio||1)&&Math.abs(tide.h-innerHeight)<160;
 function tideReset(){clearTimeout(tide.timer);tide.timer=0;tide.gen=null;tide.layers=[];tide.w=innerWidth;tide.h=innerHeight;tide.r=devicePixelRatio||1;}
 function tideStep(){const s=tideSpecs[tide.layers.length];tide.gen??=tideArt(s.dir,s.tone,tide.w,tide.h,TIDE_C);const r=tide.gen.next();if(r.done){tide.layers.push(r.value);tide.gen=null;}}
 const tideSoon=ms=>{clearTimeout(tide.later);tide.later=setTimeout(tidePrep,ms);};
 function tidePrep(){
  clearTimeout(tide.later);tide.later=0;
  if(tide.timer||!window.gsap||!motionAllowed())return;
  const run=()=>{tide.timer=0;
   if(current!=='home')return;
   if(transitionLayer||document.getElementById('main')?.inert){tideSoon(1500);return;}
   if(!tideFits())tideReset();
   const t=performance.now();
   while(tide.layers.length<tideSpecs.length&&performance.now()-t<8)tideStep();
   if(tide.layers.length<tideSpecs.length)tide.timer=setTimeout(run,12);
  };
  if(!tideFits())tideReset();
  if(tide.layers.length<tideSpecs.length)tide.timer=setTimeout(run,0);
 }
 function tideTake(){clearTimeout(tide.timer);tide.timer=0;clearTimeout(tide.later);tide.later=0;if(!tideFits())tideReset();
  while(tide.layers.length<tideSpecs.length)tideStep();
  const art=tide.layers;tide.layers=[];return art;}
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
   // 03 进相册：四层浪一层从左、一层从右，交替着往上压，盖满整屏后换页，再从最前一层起往各自来的方向退下去。
   // 画一般在首页时已经画好；没画完的要在 tideTake 里当场补完，所以先停住时间线，拿到画再从头放。
   tl.pause();
   const W=innerWidth,H=innerHeight,C=TIDE_C,art=tideTake(),{gap,rise,back,fall}=TIDE_PACE,full=(art.length-1)*gap+rise;
   const layers=art.map(cv=>{const el=htmlNode('div','tide');el.style.top=-C+'px';el.style.height=`calc(100% + ${C}px)`;el.append(cv);layer.append(el);return el;});
   layers.forEach((el,i)=>{const at=i*gap,d=tideSpecs[i].dir;
    tl.fromTo(el,{y:H+C},{y:0,duration:rise,ease:'power2.inOut'},at)
     .fromTo(el,{x:-d*W*.34},{x:0,duration:rise,ease:'power3.out'},at);
   });
   tl.call(commit,[],full+.05);
   layers.slice().reverse().forEach((el,i)=>{const at=full+.12+i*back,d=tideSpecs[layers.length-1-i].dir;
    tl.to(el,{y:H+C,duration:fall,ease:'power2.inOut'},at)
     .to(el,{x:-d*W*.3,duration:fall,ease:'power2.in'},at);
   });
   tl.play(0);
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
 window.addEventListener('between:view',e=>{if(e.detail==='home')tideSoon(1800);else{clearTimeout(tide.later);tide.later=0;tideReset();}});
 window.addEventListener('resize',()=>{if(!tideFits()&&!transitionLayer){tideReset();tideSoon(1500);}});
 document.querySelector('.specimen.echo')?.addEventListener('pointerdown',tidePrep,{passive:true});
 tideSoon(3000);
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
