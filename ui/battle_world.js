import {clusterInfo} from '../src/combat-v7.js';
import {readLook,spriteFor,watchLooks,lookKey} from './battle_looks.js';
import {anchors,compactAnchors,camera} from './battle_positions.js';
import {figure} from './battle_figures.js';
import {createTerrain} from './battle_terrain.js';
import {radiance,ramps} from './battle_choreography.js';

// A passive view of the page snapshot. No timers for actions, loot or AI.
const styleText=`
#v7-root .sky-mode>.line{display:none!important}
#v7-root .sky-mode .mid{min-height:220px;flex:1 1 auto}
#v7-root .sky-mode #field{isolation:isolate;overflow:hidden;background:#121622;border:none}
#v7-root .sky-mode #field>:not(.sky-ground,.sky-unit,.sky-fx){display:none!important}
#v7-root .sky-mode .sky-ground,#v7-root .sky-mode .sky-fx,#v7-root .sky-ground canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#v7-root .sky-mode .sky-fx{z-index:2}
#v7-root .sky-mode .sky-unit{all:unset;box-sizing:border-box;display:block;position:absolute;cursor:pointer;text-align:center;color:#fff4d0;font:700 11px/14px system-ui;text-shadow:0 1px 3px black,1px 0 2px black;touch-action:manipulation}
#v7-root .sky-unit .av{all:unset;display:block;width:100%;height:100%;position:relative;filter:drop-shadow(0 3px 2px #000a)}
#v7-root .sky-unit .av:before,#v7-root .sky-unit .av:after,.sky-unit:before,.sky-unit:after{display:none!important}
#v7-root .sky-unit canvas{display:block;width:100%;height:100%;object-fit:contain;object-position:bottom;image-rendering:pixelated;animation:skyBreath 2.1s ease-in-out infinite}
#v7-root .sky-unit .sky-name{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);white-space:nowrap;max-width:72px;overflow:hidden;text-overflow:ellipsis;pointer-events:none}
#v7-root .sky-mode #field{container-type:inline-size}
@container (max-width:760px){
 #v7-root .sky-unit.e:not(.act) .sky-name b{font-size:0}
 #v7-root .sky-unit.e:not(.act) .sky-name b:before{content:attr(data-slot);font-size:10px}
 #v7-root .sky-unit .sky-health{max-width:21px}
}
@container (max-width:480px){
 #v7-root .sky-unit.a .sky-name b{display:none}
 #v7-root .sky-unit.act .av{filter:drop-shadow(0 0 4px #ffdf80)}
 #v7-root .sky-unit .sky-name b{font-size:10px}
 #v7-root .sky-unit .sky-name{max-width:48px}
 #v7-root .sky-unit.e .sky-name b{font-size:0}
 #v7-root .sky-unit.e .sky-name b:before{content:attr(data-slot);font-size:10px}
 #v7-root .sky-unit.e .sky-name{bottom:-3px;left:0;overflow:visible}
 #v7-root .sky-unit.e .sky-name b{position:absolute;left:-6px;bottom:4px}
 #v7-root .sky-unit.e .sky-health{position:absolute;bottom:0;left:1px;margin:0;height:2px;width:18px}
}
#v7-root .sky-unit .sky-health{display:block;margin:1px auto 3px;height:3px;background:#111621;width:30px;box-shadow:0 0 0 1px #090a15;border-radius:3px;overflow:hidden}
#v7-root .sky-health i{display:block;height:100%;background:#65ebb9}
#v7-root .e .sky-health i{background:#fe9870}
#v7-root .sky-unit.act{color:#ffda76}
#v7-root .sky-unit:is(.pick,.tgt,:focus-visible,:hover) .av{filter:drop-shadow(0 0 3px #fff2b2) brightness(1.24)}
#v7-root .sky-unit:focus-visible{outline:1px solid gold}
#v7-root .sky-mode .fieldlog{bottom:3px;right:4px;top:auto;max-height:55px;width:42%;padding:0;mask-image:none;overflow:auto;pointer-events:auto}
#v7-root .sky-mode .fieldlog:not(:hover){opacity:.8}
#v7-root .sky-mode .fieldlog:not(:hover)>*:not(:last-child){display:none}
#v7-root .sky-mode .fieldlog:hover{max-height:42%;background:#101322dc;justify-content:flex-start;padding:5px}
#v7-root .sky-caption{position:absolute;right:8px;top:6px;font-size:11px;pointer-events:none;color:#fff3c7;text-shadow:0 1px 2px black;z-index:3}
#v7-root .sky-unit .pack-count{position:absolute;top:calc(100% + 3px);left:50%;transform:translateX(-50%);background:#261d22ef;color:#ffdc8d;border-radius:4px;font:700 10px system-ui;padding:0 2px;pointer-events:none}
#v7-root .sky-unit .pack-count:empty{display:none}
@keyframes skyBreath{50%{translate:0 -1px}}
@media(prefers-reduced-motion:reduce){#v7-root .sky-unit canvas{animation:none}}
`;
const atlasURL=new URL('../assets/battle/places.png',import.meta.url).href;
const locations=[['红叶镇·古战场花海',/红叶镇|古战场|废弃魔导巨炮/],['时钟塔城',/时钟塔城|苍律时计塔/],['风暴堡',/风暴堡|怒涛海峡/],['诸王陵寝',/诸王陵寝|王陵入口/]];
const ranks=['领域','法则','权柄'];
const tau=Math.PI*2;
export function mountWorld(field,session){
 const board=field.closest('.btl'),bg=document.createElement('div'),sheet=document.createElement('style');
 const ground=document.createElement('canvas'),canvas=document.createElement('canvas'),caption=document.createElement('div');
 const g=ground.getContext('2d'),c=canvas.getContext('2d');
 if(!g||!c)return null;
 const atlas=new Image();atlas.src=atlasURL;
 sheet.textContent=styleText;bg.className='sky-ground';canvas.className='sky-fx';caption.className='sky-caption';
 bg.append(ground,caption);field.append(bg,canvas);board.append(sheet);board.classList.add('sky-mode');
 let w=0,h=0,raf=0,last=0,frame=null,disposed=false,angle=.08,goal=.08,project=camera(1,1,angle),cast=null;
 const records=new Map(),fields=new Map();
 const portrait=document.createElement('img');
 portrait.style.cssText='position:absolute;bottom:0;right:0;width:23%;height:43%;object-fit:contain;object-position:bottom right;pointer-events:none;mask-image:linear-gradient(transparent,#000 20%,#000 80%,transparent)';
 bg.append(portrait);
 function showPortrait(){
   const active=records.get(String(frame?.activeId));
   const src=active?.u.side==='ally'&&frame?.lab?.portraits!==false&&active?.look?.portrait;
   portrait.hidden=!src;
   if(src&&portrait.getAttribute('src')!==src)portrait.src=src;
 }
 async function load(r){
   const version=r.version=(r.version||0)+1;
   try{
     const look=await readLook(r.u.name);
     if(!look)return;
     const sprite=await spriteFor(r.u,look);
     if(disposed||r.version!==version||!r.el.isConnected)return;
     r.el.querySelector('.av').replaceChildren(sprite.canvas);
     r.draw=sprite.draw;r.look=look;showPortrait();
   }catch{/* Keep the generated sprite when storage or decoding fails. */}
 }
 const unwatch=watchLooks(e=>{for(const r of records.values())if(lookKey(r.u.name)===e.detail)load(r)});
 const loc=e=>project(records.get(e.dataset.id).point);
 const alive=e=>records.has(e.dataset.id);
 function seal(a,r,t,d){
   c.save();c.strokeStyle=ramps[a][3];c.rotate(t);c.lineWidth=1.5;
   for(let i=0;i<d;i++){c.beginPath();c.arc(0,0,r+i*4,0,tau);c.stroke()}
   c.beginPath();for(let i=0;i<=5;i++)c.lineTo(r*Math.cos(i*tau*.4),r*Math.sin(i*tau*.4));c.stroke();c.restore()
 }
 const terrain=createTerrain({bg,C:c,S:{project:p=>project(p),world:e=>records.get(e.dataset.id)?.point||[0,0,0]},
  atelier:{degree:a=>ranks.indexOf(a.rank)+1,school:a=>a.element,seal},BAKED_FX:{
    火:{url:new URL('../assets/battle/fireball.png',import.meta.url).href,frames:36,columns:4,frameSize:[136,56],pivot:[112,28]},
    水:{url:new URL('../assets/battle/ice-lance.png',import.meta.url).href,frames:24,columns:3,frameSize:[176,64],pivot:[146,32]}
  },alive,fields,loc,radiance,
  viewport:()=>({W:w,H:h,over:frame?.over,light:session.reduced()})});
 function floor(t){
  const name=String(session.location()||''),k=locations.findIndex(([,rx])=>rx.test(name));
  bg.dataset.place=locations[k]?.[0]||'';
  g.fillStyle='#171e31';g.fillRect(0,0,w,h);
  if(atlas.naturalWidth&&k>=0){
    const x=k%2*768+2,y=Math.floor(k/2)*512+2,cut=512*[.321,.311,.295,.318][k],dy=h*(w<560&&h>w*.75?.29:.18);
    g.drawImage(atlas,x,y,764,cut,0,0,w,dy);
    g.drawImage(atlas,x,y+cut,764,508-cut,0,dy,w,h-dy);
    g.fillStyle='#070d2490';g.fillRect(0,0,w,h);
  }
  const point=(a,r)=>project([r*Math.cos(a),0,r*Math.sin(a)]);
  function draw(points,color,width=1){
   g.strokeStyle=color;g.lineWidth=width;g.beginPath();for(const p of points)g.lineTo(p.x,p.y);g.stroke()
  }
  for(const r of [3.4,7.6,10,10.25,11.1,12.9,13.12])draw(Array.from({length:97},(_,i)=>point(i*tau/96,r)),'#e7bd6d57');
  for(let i=0;i<96;i++){
   const a=i*tau/96+t*.000016;
   draw([point(a,11.6),point(a,i%4?11.83:12.5)],'#ffdf9d8c',1.25);
   if(i%12===0)draw([point(a,10),point(a+tau*3/8,10),point(a+.04,10)],'#ffd68355')
  }
 }
 function draw(now){
  if(disposed)return;
  raf=requestAnimationFrame(draw);
  if(!field.isConnected){dispose();return}
  if(!frame||session.paused()||document.hidden){last=now;return}
  const dt=Math.min(55,now-last);
  if(dt<30&&!cast)return;
  last=now;
  if(w!==field.clientWidth||h!==field.clientHeight){
   w=field.clientWidth;h=field.clientHeight;
   for(const el of [ground,canvas]){el.width=w;el.height=h}
  }
  if(!w||!h)return;
  const fast=session.reduced(),f=fast?1:1-Math.exp(-dt*session.speed()*.009);
  angle+=(goal-angle)*f;
  const compact=w<560 && h>w*.75;
  project=camera(w,h,angle,.94,-.015,compact?.025:-.035);
  floor(fast?0:now);c.clearRect(0,0,w,h);
  for(const {el,point,target,draw,slot} of records.values()){
    const destination=compact?compactAnchors[slot]:target;
    draw?.(fast?0:now);
    for(let j=0;j<3;j++)point[j]+=(destination[j]-point[j])*f;
    const p=project(point),r=Math.max(compact?20:24,Math.min(64,p.scale*(el.classList.contains('e')?1.62:1.49)));
    const x=Math.max(r/2,Math.min(w-r/2,p.x)),y=Math.max(r+17,Math.min(h-3,p.y));
    Object.assign(el.style,{left:x-r/2+'px',top:y-r+'px',width:r+'px',height:r+'px',zIndex:String(Math.round(500-p.depth*5))});
    c.fillStyle='#0807199c';c.beginPath();c.ellipse(x,y,r*.39,r*.105,0,0,tau);c.fill();
    if(el.matches('.act,.pick,.tgt')){
      c.lineWidth=1.6;c.strokeStyle=el.matches('.tgt,.pick')?'#aaffd0':'#ffdc84';c.stroke()
    }
  }
  if(cast){
    cast.t=Math.min(1,cast.t+dt*session.speed()/cast.ms);
    terrain.rise(cast.a,cast.el,cast.t);terrain.cast(cast.a,cast.el,cast.t);
    if(cast.t===1)cast=null
  }
  terrain.draw(now)
 }

 function sync(st,allowed){
   frame=st;
   const keep=new Set(),aliveSide=list=>list.filter(u=>u.alive).sort((a,b)=>a.pos-b.pos);
   for(const [offset,line] of [[0,aliveSide(st.enemies)],[9,aliveSide(st.allies)]]){
     line.forEach((u,i)=>{
       const id=String(u.id),target=anchors[offset+i]||anchors[offset+8];
       keep.add(id);
       if(!records.has(id)){
         const el=document.createElement('button');el.type='button';el.dataset.id=id;el.dataset.chip='';
         el.innerHTML='<span class="sky-name"><b></b><span class="sky-health"><i></i></span></span><span class="av"></span><span class="pack-count"></span>';
         el.querySelector('.av').append(figure(u));field.append(el);
         const start=field.clientWidth<560&&field.clientHeight>field.clientWidth*.75?compactAnchors[offset+i]:target;
         const record={el,u,point:start.slice(),target};records.set(id,record);load(record);
       }
       const r=records.get(id),el=r.el;r.target=target;r.slot=offset+i;
       const active=st.activeId===u.id,pick=allowed.has(u.id);
       el.className='chip sky-unit '+(offset?'a':'e')+(active?' act cur':'')+(pick?' pick':'');
       el.title=u.name+' · '+Math.round(u.hp.cur)+' / '+u.hp.max+' '+(u.status||[]).map(s=>s.name).join(' ');
       if(u.clusterSize>1){
           const info=clusterInfo(u);
           el.querySelector('.pack-count').textContent='×'+info.alive;
           el.title+=' · 集群 '+info.alive+'/'+u.clusterSize+' · 攻击上限 '+info.attacks;
       }
       el.setAttribute('aria-label',el.title);
       el.querySelector('b').dataset.slot=i<3?String(i+1):'';
       el.querySelector('b').textContent=(active||i<3||pick)?((!offset&&i<3?i+1+' ':'')+u.name):'';
       el.querySelector('i').style.width=Math.max(0,Math.min(100,100*u.hp.cur/u.hp.max))+'%';
       if(active)goal=(offset?.065:-.03)+target[2]*.005;
     })
   }
   showPortrait();
   for(const [id,{el}] of records)if(!keep.has(id)){if(cast?.el===el)resetCast();el.remove();records.delete(id)}
   fields.clear();
   for(const a of st.auras||[]){
     const el=records.get(String(a.ownerId))?.el;
     if(a.elementDomain&&el&&ramps[a.element]&&ranks.includes(a.rank))fields.set(el,{owner:el,k:a})
   }
   caption.textContent=[...fields.values()].map(r=>r.k.name).join(' · ')||String(session.location()||'').split('-').pop();
   if(!raf)draw(performance.now())
 }
 function resetCast(){
   if(cast){terrain.rise(cast.a,cast.el,1);cast=null}
 }
 function dispose(){
   disposed=true;cancelAnimationFrame(raf);resetCast();
   board.classList.remove('sky-mode');sheet.remove();bg.remove();canvas.remove();
   unwatch();
   records.forEach(r=>r.el.remove());records.clear();fields.clear()
 }
 return {sync,dispose,resetCast,stamp:terrain.stamp,open(a,ms){
   const el=records.get(String(a.ownerId))?.el;
   if(!el||!a.elementDomain||!ramps[a.element]||!ranks.includes(a.rank))return false;
   resetCast();cast={a,ms,el,t:0};return true
 }};
}

