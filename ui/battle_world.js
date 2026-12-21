import {clusterInfo} from '../src/combat-v7.js';
import {readLook,spriteFor,watchLooks,lookKey} from './battle_looks.js';
import {stageFor,fitStage,rigShot,lens,spriteSize,arc} from './battle_camera.js';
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
#v7-root .sky-unit.hit:after{content:'';display:block!important;position:absolute;left:50%;top:50%;width:var(--hit,48px);height:var(--hit,48px);transform:translate(-50%,-50%);pointer-events:auto}
#v7-root .sky-unit .av{all:unset;display:block;width:100%;height:100%;position:relative;filter:drop-shadow(0 3px 2px #000a)}
#v7-root .sky-unit .av:before,#v7-root .sky-unit .av:after,.sky-unit:before,.sky-unit:after{display:none!important}
#v7-root .sky-unit canvas{display:block;width:100%;height:100%;object-fit:contain;object-position:bottom;image-rendering:pixelated;animation:skyBreath 2.1s ease-in-out infinite}
#v7-root .sky-unit .sky-name{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);white-space:nowrap;max-width:72px;overflow:hidden;text-overflow:ellipsis;pointer-events:none}
#v7-root .sky-unit .sky-name{max-width:86px}
#v7-root .sky-unit.act .av{filter:drop-shadow(0 0 4px #ffdf80)}
#v7-root .sky-unit.pick .av{filter:drop-shadow(0 0 3px #76ffe2)}
#v7-root .sky-unit .sky-name b{display:block;overflow:hidden;text-overflow:ellipsis}
#v7-root .sky-unit .sky-name b:empty{display:none}
#v7-root .sky-unit .sky-name .sky-health{margin:2px auto 3px;width:clamp(22px,var(--body),60px)}
#v7-root .sky-unit[data-depth=far] .sky-name b{font-size:10px}
#v7-root .sky-unit[data-depth=far] .sky-name{max-width:var(--label)}
#v7-root .sky-unit[data-depth=far]:not(.act,.link) .sky-name b{font-size:0}
#v7-root .sky-unit[data-depth=far]:not(.act,.link) .sky-name b:before{content:attr(data-slot);font-size:11px}
#v7-root .sky-unit[data-depth=far] .sky-name .sky-health{height:2px}
#v7-root .sky-unit[data-depth=far] .sky-name b:empty:before{display:none}
#v7-root .sky-unit.mute{opacity:.84;filter:saturate(.8) brightness(.9)}
#v7-root .sky-unit.mute .sky-name,#v7-root .sky-unit.mute .pack-count{display:none}
#v7-root .sky-unit.link .sky-name b{color:#9ef5ff}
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
 let w=0,h=0,s=1,offX=0,offY=0,raf=0,last=0,frame=null,disposed=false,pose=null,goal=null,project=null,rawProject=null,cast=null;
 // The battle is laid out on one of two fixed stages (wide side view / tall
 // depth view), chosen once from the battlefield's aspect ratio when the fight
 // opens. From then on the real window only decides a uniform scale and a
 // centring offset: pitch, focal length, sprite size, formation and the rune
 // ring are stage constants. Resizing crops or reveals more around the stage,
 // never re-solves a camera or stretches a texture.
 let stage=null;
 function lockStage(){
   if(stage)return true;
   const r=field.getBoundingClientRect(),W=r.width,H=r.height;
   const vw=W&&H?W:(window.innerWidth||412),vh=W&&H?H:(window.innerHeight||892);
   stage=stageFor(vw,vh);
   pose={...stage.pose};goal=pose;
   return true;
 }
 function fit(){
   const r=field.getBoundingClientRect(),W=r.width,H=r.height;
   if(!W||!H)return false;
   w=W;h=H;
   const f=fitStage(stage,w,h);
   s=f.s;offX=f.offX;offY=f.offY;
   return true;
 }
 const view={W:0,H:0,stage:null,s:1,offX:0,offY:0};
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
  viewport:()=>({W:view.W,H:view.H,over:frame?.over,light:session.reduced(),stage:view.stage,s:view.s,offX:view.offX,offY:view.offY})});
 let key='',shot='',moving=0,origin=null,focus=null,lock=false,moveMs=260;
 function compose(){
   if(!focus||!lockStage())return;
   const next=rigShot(stage,focus.actor,focus.targets);
   const signature=[next.x,next.z,next.height].map(v=>v.toFixed(3)).join(',');
   if(key===signature)return;
   key=signature;
   // Tall stage: rigShot always returns the constant pose (no move at all).
   // Wide stage: a short eased drift toward the acting side, focal locked.
   if(!pose||session.reduced()){pose=next;moving=0;goal=next;return;}
   origin=pose;moving=1;goal=next;
 }
 function frameActor(id,friendly=[]){
   const actor=records.get(String(id));if(!actor)return;
   const enemy=actor.u.side==='enemy';
   const allies=friendly.map(i=>records.get(String(i))).filter(r=>r&&r!==actor&&r.u.side===actor.u.side);
   const support=allies.length>0;
   const line=support?allies:[...records.values()].filter(r=>r.u.side!==actor.u.side&&r.rank<3);
   const targets=line.map(r=>r.target);
   const signature=[id,support,actor.slot,...line.map(r=>r.slot)].join('/');
   if(shot===signature)return;
   shot=signature;focus={actor:actor.target,targets,enemy,support};key='';compose();
 }
 function advance(dt,fast){
   if(moving){
     moving=fast?0:Math.max(0,moving-dt*session.speed()/moveMs);
     const k=1-moving*moving*(3-2*moving);
     pose={};
     for(const field in goal){
       const d=goal[field]-origin[field];
       pose[field]=origin[field]+k*d;
     }
     if(!moving)pose={...goal};
   }
   rawProject=lens(stage.W,stage.H,pose);
   project=p=>{const q=rawProject(p);return {x:q.x*s+offX,y:q.y*s+offY,depth:q.depth,scale:q.scale*s}};
 }
 function floor(t){
  const name=String(session.location()||''),k=locations.findIndex(([,rx])=>rx.test(name));
  bg.dataset.place=locations[k]?.[0]||'';
  g.fillStyle='#171e31';g.fillRect(0,0,w,h);
  if(atlas.naturalWidth&&k>=0){
    // Backdrop tiles are cut at fixed stage-pixel sizes and tiled outwards from
    // the stage centre/edges. Growing the window reveals more scenery tiles and
    // projected rings; shrinking crops them. Nothing is stretched by the window.
    const x=k%2*768+2,y=Math.floor(k/2)*512+2,cut=512*[.321,.311,.295,.318][k];
    const shift=Math.sin(pose.yaw)*.038+pose.x*.002;
    const sx=stage.W*.5*s+offX,top=offY,dy=stage.sky.dy*s,bw=stage.sky.bw*s;
    for(let tx=sx-bw/2;tx<w;tx+=bw)g.drawImage(atlas,x,y,764,cut,Math.round(tx),Math.round(top),Math.ceil(bw)+1,Math.ceil(dy)+1);
    for(let tx=sx-bw/2-bw;tx+bw>0;tx-=bw)g.drawImage(atlas,x,y,764,cut,Math.round(tx),Math.round(top),Math.ceil(bw)+1,Math.ceil(dy)+1);
    const srcH=508-cut,fill=stage.ground.fill;
    const tw=(fill?stage.W:660*stage.ground.scaleX)*s,th=(fill?stage.H-stage.sky.dy:srcH*stage.ground.scaleX)*s;
    const gy=top+dy,gx=offX,srcX=x+52+shift*530;
    for(const step of [1,-1]){
      for(let ty=gy;ty<h;ty+=th){
        const lim=step>0?w:tw;
        for(let tx=step>0?gx:gx-tw;step>0?tx<lim:tx+tw>0;tx+=step*tw)
          g.drawImage(atlas,srcX,y+cut,660,srcH,Math.round(tx),Math.round(ty),Math.ceil(tw)+1,Math.ceil(th)+1);
      }
    }
    g.fillStyle='#070d2490';g.fillRect(0,0,w,h);
  }
  const ring=stage.ring,point=(a,r)=>project([r*ring*Math.cos(a),0,r*ring*Math.sin(a)]);
  function draw(points,color,width=1){
   g.strokeStyle=color;g.lineWidth=width;g.beginPath();for(const p of points){if(p.depth<1)continue;g.lineTo(p.x,p.y)}g.stroke()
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
  if(dt<30&&!cast&&!moving)return;
  last=now;
  if(!lockStage()||!fit())return;
  const cw=Math.max(1,Math.round(w)),ch=Math.max(1,Math.round(h));
  for(const el of [ground,canvas])if(el.width!==cw||el.height!==ch){el.width=cw;el.height=ch}
  compose();
  const fast=session.reduced(),f=fast?1:1-Math.exp(-dt*session.speed()*.012);
  advance(dt,fast);
  view.W=w;view.H=h;view.stage=stage;view.s=s;view.offX=offX;view.offY=offY;
  floor(fast?0:now);c.clearRect(0,0,w,h);
  const opposite=[project([0,0,-10]).x,project([0,0,10]).x];
  for(const {el,point,target,draw,u} of records.values()){
    for(let j=0;j<3;j++)point[j]+=(target[j]-point[j])*f;
    const raw=rawProject(point),p=project(point);
    const r=spriteSize(stage.W,stage.H,raw)*s;
    const {x,y}=p;
    // Sprites keep their true stage size. Interactive units get a transparent
    // finger-sized hit box instead of being drawn larger than their rank.
    const role=el.dataset.role||'';
    const clipped=p.depth<1||x+r*.5<0||x-r*.5>w||y+18<0||y-r-30>h;
    el.style.visibility=clipped?'hidden':'visible';
    el.tabIndex=clipped?-1:0;
    const lift=role==='target'||role==='pick'||role==='link'?200:0;
    Object.assign(el.style,{left:x-r/2+'px',top:y-r+'px',width:r+'px',height:r+'px',zIndex:String(Math.max(3,Math.round(600-p.depth*9))+lift)});
    if(el.classList.contains('hit'))el.style.setProperty('--hit',Math.max(r,48)+'px');
    else el.style.removeProperty('--hit');
    if(clipped)continue;
    draw?.(fast?0:now);
    el.dataset.depth=raw.depth>(stage.id==='wide'?30:52)?'far':'near';
    const friendly=u.side==='ally';
    const dx=(opposite[friendly?0:1]-x)/s;
    if(Math.abs(dx)>stage.W*.06)el.querySelector('.av').style.scale=(friendly?dx<0:dx>0)?'-1 1':'1';
    el.style.setProperty('--body',r*.83+'px');
    el.style.setProperty('--label',Math.max(26,r*1.1)+'px');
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

 function sync(st,allowed,friendly=[]){
   frame=st;
   if(!lockStage())return;
   const form=stage.form;
   const keep=new Set(),aliveSide=list=>list.filter(u=>u.alive).sort((a,b)=>a.pos-b.pos);
   const actorIsEnemy=(st.enemies||[]).some(u=>String(u.id)===String(st.activeId));
   const friends=new Set((friendly||[]).map(String));
   for(const [offset,line] of [[0,aliveSide(st.enemies)],[9,aliveSide(st.allies)]]){
     // Survivors keep their ground. Only the replacement enters a vacant front slot.
     const reserved=new Set(line.slice(0,3).map(u=>records.get(String(u.id))?.slot).filter(i=>i>=offset&&i<offset+3));
     line.forEach((u,i)=>{
       const id=String(u.id);
       let slot=records.get(id)?.slot??offset+i;
       if(i<3 && (!records.has(id)||slot>=offset+3)){
         slot=[offset,offset+1,offset+2].find(n=>!reserved.has(n));reserved.add(slot);
       }
       const target=form[slot];
       keep.add(id);
       if(!records.has(id)){
         const el=document.createElement('button');el.type='button';el.dataset.id=id;el.dataset.chip='';
         el.innerHTML='<span class="sky-name"><b></b><span class="sky-health"><i></i></span></span><span class="av"></span><span class="pack-count"></span>';
         el.querySelector('.av').append(figure(u));field.append(el);
         const start=target;
         const record={el,u,point:start.slice(),target};records.set(id,record);load(record);
       }
       const r=records.get(id),el=r.el;r.target=target;r.slot=slot;r.rank=i;r.u=u;
       const active=st.activeId===u.id,pick=allowed.has(u.id);
       const opposed=(offset===0)!==actorIsEnemy,front=i<3;
       const link=!opposed&&!active&&(friends.has(id)||pick);
       const show=active||(opposed&&front)||pick||link;
       el.className='chip sky-unit '+(offset?'a':'e')+(active?' act cur':'')+(pick?' pick':'')+(link?' link':'')+(show?' hit':' mute');
       el.dataset.role=active?'lead':(opposed&&front?'target':((link||pick)?'link':'mute'));
       el.title=u.name+' · '+Math.round(u.hp.cur)+' / '+u.hp.max+' '+(u.status||[]).map(s=>s.name).join(' ');
       if(u.clusterSize>1){
           const info=clusterInfo(u);
           el.querySelector('.pack-count').textContent='×'+info.alive;
           el.title+=' · 集群 '+info.alive+'/'+u.clusterSize+' · 攻击上限 '+info.attacks;
       }
       el.setAttribute('aria-label',el.title);
       el.querySelector('b').dataset.slot=(opposed&&front)?String(i+1):'';
       el.querySelector('b').textContent=show?((opposed&&front&&!active?(i+1)+' ':'')+u.name):'';
       el.querySelector('i').style.width=Math.max(0,Math.min(100,100*u.hp.cur/u.hp.max))+'%';

     })
   }
   showPortrait();
   for(const [id,{el}] of records)if(!keep.has(id)){if(cast?.el===el)resetCast();el.remove();records.delete(id)}
   if(!lock)frameActor(st.activeId,friendly);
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
 return {sync,dispose,resetCast,
   aim(id,friends){frameActor(id,friends);lock=true},
   release(){lock=false},
   moving:()=>moving>0,
   stage:()=>stage&&stage.id,
   stamp:terrain.stamp,open(a,ms){
   const el=records.get(String(a.ownerId))?.el;
   if(!el||!a.elementDomain||!ramps[a.element]||!ranks.includes(a.rank))return false;
   resetCast();cast={a,ms,el,t:0};return true
 }};
}
