// The arena floor, rune ring, domain layers and sky array share the battle
// stage camera (world X,Y,Z -> screen). Distant scenery (horizon archipelago,
// skyline towers, floating rocks) uses its own fixed backdrop camera built from
// the stage constants, so it never blows up with the gameplay lens and never
// re-flows with the window.
export function createTerrain({bg,S,C,atelier,BAKED_FX,alive,fields,loc,radiance,viewport}){
 const clamp=v=>Math.max(0,Math.min(1,v));
 let W,H,light,over,stage=null,s=1,offX=0,offY=0,RG=1;
 const terrain=document.createElement('canvas'),g=terrain.getContext('2d');
 terrain.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:9';
 bg.style.isolation='isolate';bg.append(terrain);
 const T=2*Math.PI,{cos,sin}=Math,P=(x,y,z)=>S.project([x,y,z]);
 // Backdrop camera in scenery frame: u across the screen, y up, d in front.
 let B=P;
 const seed=i=>{const a=sin(i*443.7+438.6)*27997;return a-Math.floor(a)};
 const smooth=v=>(v=clamp(v),v*v*(3-2*v));
 const colors={
 火:['#1e1024','#40192c','#922d2b','#ff5423','#ffb747','#fff4a7'],
 水:['#101b3d','#173872','#3276b1','#61d1ff','#beffff','#ffffff'],
 土:['#211626','#49302e','#945635','#ef9939','#ffe399','#fffce8'],
 风:['#091b2f','#124258','#218589','#42e8bd','#a2ffdc','#f5fff2'],
 冥:['#090619','#251045','#452078','#9b56fd','#ef9cff','#fbeaff']
 };
 let casting,clock=0,last=0,prev=null,fade=0;
 const fly=new Map();
 const type=k=>atelier.school(k),lv=k=>atelier.degree(k);
 const sheet=BAKED_FX;
 for(const d of Object.values(sheet)){d.img=new Image();d.img.src=d.url}
 function stamp(q,t,s,ctx=C){
   const d=sheet[q];if(!d?.img.naturalWidth)return false;
   const [w,h]=d.frameSize,[x,y]=d.pivot,i=Math.floor(t*d.frames)%d.frames;
   ctx.save();ctx.imageSmoothingEnabled=false;ctx.scale(s,s);ctx.drawImage(d.img,i%d.columns*w,Math.floor(i/d.columns)*h,w,h,-x,-y,w,h);ctx.restore();return true
 }
 function line(points,h,w=1,fill=false){
   if(points.some(p=>p.depth<1))return;
   g.beginPath();for(const p of points)g.lineTo(p.x,p.y);
   if(fill){g.fillStyle=h;g.fill()}else {g.lineWidth=w;g.strokeStyle=h;g.stroke()}
 }
 function bloom(x,y,r,h,a){
   if(r<1)return;
   const b=g.createRadialGradient(x,y,0,x,y,r);b.addColorStop(0,h);b.addColorStop(.4,h+'66');b.addColorStop(1,h+'00');
   g.save();g.globalAlpha*=a;g.globalCompositeOperation='lighter';g.fillStyle=b;g.fillRect(x-r,y-r,r*2,r*2);g.restore()
 }
 // Build a crag from irregular horizontal sections, then shade its faces back to front.
 function crag(pj,x,y,z,r,h,n,p,q,hot,float=false){
   const base=pj(x,y,z);if(base.x<-r*base.scale*2||base.x>W+r*base.scale*2||h<.01)return;
   const ice=q==='水',slope=(seed(n+15)-.5)*h*.48,faces=[];
   const levels=float?[[0,.05],[.62,.86],[1,1]]:[[0,1],[.56,.76],[1,ice?.035:q==='土'?.66:.27]];
   const rings=levels.map(([v,s])=>Array.from({length:7},(_,i)=>{
    const a=i*T/7+n,b=r*s*(.65+seed(n*11+i)*.55);
    return pj(x+b*cos(a)+slope*v,y+v*h*(.88+seed(3*i+n)*.23),z+b*sin(a))
   }));
   for(let j=0;j<2;j++)for(let i=0;i<7;i++){
     const b=(i+1)%7,L=rings[j],U=rings[j+1],f=[L[i],L[b],U[b],U[i]];
     faces.push({d:f.reduce((v,k)=>v+k.depth,0),f,i,j})
   }
   for(const {f,i,j} of faces.sort((a,b)=>b.d-a.d)){
    const sunlight=cos(n+(i+.5)*T/7-2.6),tone=sunlight>.52?2:sunlight>-.3?1:0;
    line(f,p[tone],1,true);
    line([f[0],f[1],f[2]],p[Math.min(3,tone+1)]+(j?'3a':'1e'),1,true);
    if(!light&&j){
     for(let l=1;l<=3;l++){
      const a=l*.21,b=.15+seed(n*i+l)*.72;
      const u={x:f[0].x*(1-a)+f[1].x*a,y:f[0].y*(1-a)+f[1].y*a};
      const v={x:f[3].x*(1-a)+f[2].x*a,y:f[3].y*(1-a)+f[2].y*a};
      line([v,{x:u.x*b+v.x*(1-b),y:u.y*b+v.y*(1-b)}],p[l===1?4:0]+'53',.64)
     }
    }
    if(j&&sunlight>.31)line([f[0],f[3],f[2]],p[ice?4:3]+'a0',.85);
    if(hot&&seed(n+i)>.74)line([f[0],f[3]],p[3]+'ca',1.1)
   }
   line(rings[2],p[hot?3:2],1,true);
   line([...rings[2],rings[2][0]],p[4]+'bf',.85);
   if(hot)bloom(base.x,base.y,base.scale*r*1.8,p[3],.41)
 }
 function stratum(q,d,t,v){
   const p=colors[q],ice=q==='水',cfg=stage?.bg;if(!cfg||!v)return;
   const sky=g.createLinearGradient(0,0,0,H);
   sky.addColorStop(0,p[0]+'ee');sky.addColorStop(.16,p[2]+'9c');sky.addColorStop(.38,p[1]+'55');sky.addColorStop(1,p[0]+'65');
   g.fillStyle=sky;g.fillRect(0,0,W,H);
   bloom(W*.48,H*.13,W*.5,p[3],.17);
   // Horizon archipelago, laid out across the backdrop frame. Rock, ice and
   // suspended land respond to different elements.
   for(let i=0;i<(light?19:33);i++){
    const u=(i-16)*2.6*(light?1.75:1)+(light?16:0),dd=cfg.islD+20-seed(2*i)*6;
    const f=smooth((v-seed(i)*.32)/.68),b=seed(i+82),r=1.4+2.6*seed(i+251);
    const island=q==='风'||q==='冥';
    const h=(.5+b*(ice?4.2:3)+d*.36)*f;
    if(island)crag(B,u,f*(1+2*seed(i)+.42*sin(t+i)),dd,r,h*.6,i,p,q,true,true);
    else crag(B,u,-.6,dd,r,h,i,p,q,d>1)
   }
   for(let i=0;i<18;i++){
    const a=T*(.47+.56*i/17),r=17+4*seed(i),u=r*cos(a),dd=26-r*sin(a);
    if(Math.abs(u)<9)continue;
    const h=(1+seed(i+7)*d*1.15)*smooth(v*1.7-i*.035);
    crag(B,u,-.16,dd,1.3+seed(i+8),h,50+i,p,q,true)
   }
   if(d>=2)for(let i=0;i<9;i++){
    const u=(i%2?1:-1)*(11+5*seed(i)),dd=33-11*seed(44+i),a=B(u,0,dd);
    if(a.x<0||a.x>W)continue;
    crag(B,u,(1.2+seed(i)*3+.4*sin(t+i))*v,dd,.36+seed(i+54)*.83,(.82+1.8*seed(i+7))*v,i+90,p,q,false,true)
   }
   // Branching fissures, always fixed to the world floor (scaled with the ring).
   if(!['火','土'].includes(q))currents(q,p,v,t,d);
   else for(let i=0;i<15;i++){
     const a=i*T/15+.12*sin(i),points=[];
     for(let j=0;j<11;j++){
       const r=(17-j*(.65+d*.12)*v)*RG,b=a+seed(i*11+j)*.093;
       points.push(P(r*cos(b),.02,r*sin(b)))
     }
     line(points,p[0]+'b6',3);line(points,p[3]+'99',1.35);line(points.slice(0,6),p[5]+'ad',.76);
     const b=points[5];bloom(b.x,b.y,27*RG,p[3],.16+.09*cos(t+i))
   }
   if(q==='火'||q==='冥')for(let i=0;i<13;i++){
     const a=i*T/13+1.2,b=P(13*RG*cos(a),.06,13*RG*sin(a));
     bloom(b.x,b.y,(39+10*sin(t*2+i))*RG,p[3],.38)
   }
 }
 function dome(q,d,t,v){
   const p=colors[q],R=17*v*RG,top=(4.3+d*.54)*v*RG;
   const point=(a,l)=>P(R*cos(a)*cos(l),top*sin(l),R*sin(a)*cos(l));
   for(let j=0;j<5;j++){
     const l=j*.276;
     for(let i=0;i<28;i++){
      const a=i*T/28,b=a+T/28;
      if(sin(a)>.32)continue;
      const mesh=[point(a,l),point(b,l),point(b,l+.276),point(a,l+.276)];
      line(mesh,p[3]+(j===0?'16':'08'),1,true);
      line(mesh,p[4]+'39',.78);
      if(j===0)line(mesh.slice(0,2),p[4]+'ad',1.35)
     }
   }
   for(let i=0;i<10;i++){
    const a=i*T/10+t*.028;
    if(sin(a)>.28)continue;
    const b=point(a,0),h=point(a,1.33);
    const points=Array.from({length:25},(_,j)=>point(a,j*.055));
    line(points,p[3]+'38',4);line(points,p[4]+'99',1);
    bloom(b.x,b.y,37,p[3],.26);bloom(h.x,h.y,20,p[4],.21)
   }
 }
 function heavens(q,d,t,v){
  if(!stage)return;
  const p=colors[q],r=(5.4+1.28*d)*v,tilt=stage.heavens.tilt;
  // Suspend the array above the arena. All rings share the same plane; the
  // tilt is a stage constant so the ellipse keeps its shape on every window.
  let low=0,high=23;
  const at=offY+stage.H*s*stage.heavens.at;
  for(let i=0;i<12;i++){
    const mid=(low+high)/2;
    if(P(0,mid,0).y>at)low=mid;else high=mid
  }
  const height=low;
  function point(a,s){return P(r*s*cos(a),height+tilt*r*s*sin(a),r*s*sin(a))}
  function orbit(s,a,b,w,col){line(Array.from({length:81},(_,i)=>point(a+(b-a)*i/80,s)),col,w)}
  if(!v)return;
  const m=P(0,height,0);
  bloom(m.x,m.y,110*s,p[3],.21);
  for(const s of [.29,.34,.67,.84,.92,1]){
    orbit(s,0,T,5,p[3]+'45');orbit(s,0,T,1,p[4]+'dd')
  }
  const n={火:5,水:6,土:8,风:3,冥:7}[q];
  for(let i=0;i<n;i++){
    const a=i*T/n+t*.155;
    line([point(a,.84),point(a+T*(n===3?1:2)/n,.84)],p[5]+'d9',1.1);
    line([point(a,.35),point(a+.1,.65),point(a,.91),point(a-.1,.65),point(a,.35)],p[4],1);
    const b=point(a,.84);bloom(b.x,b.y,21*s,p[3],.4)
  }
  for(let i=0;i<100;i++){
    const a=i*T/100-t*.085;
    line([point(a,.93),point(a,i%5?.976:1.06)],p[5]+'da',i%5?1:2);
  }
  if(d===3){
   for(let i=0;i<4;i++)orbit(1.12,i*T/4+t*.1,i*T/4+1.27+t*.1,2,p[3]);
   for(let i=0;i<6;i++){
     const a=i*T/6+t*.09;
     if(sin(a)>.12)continue;
     const u=point(a,1.12),o=P(r*1.12*cos(a),0,r*1.12*sin(a));
     line([u,o],p[3]+'22',11);line([u,o],p[4]+'a4',1);
     bloom(o.x,o.y,48*s,p[3],.27)
   }
  }
 }
 function particles(q,t,d){
  const p=colors[q],tall=stage?.id==='tall',span=stage?.bg?.span??34;
  for(let i=0;i<(light?22:tall?36:80);i++){
    const speed=.16+.17*seed(i+400),u=(seed(i+700)+t*speed)%1;
    const x=span*(seed(i+87)-.5)+(q==='风'?span*.5*(u-.5):sin(t+i)),z=seed(i+365)*23-14;
    const a=P(x,9*(q==='火'||q==='冥'?u:1-u),z);
    if(a.x<0||a.x>W||a.y<0||a.y>H)continue;
    const s=Math.min(3,Math.max(1,a.scale*.071));
    if(q==='风')line([a,P(x-1.7,9*(1-u)+.14,z)],p[4]+'aa',s*.68);
    else {g.fillStyle=p[i%3?4:3];g.fillRect(a.x,a.y,s,q==='火'?s*2:s);if(i%4===0)bloom(a.x,a.y,8,p[3],.52)}
  }
 }
 // Masonry is laid out on the backdrop frame at the stage's skyline scale;
 // nearer supports move faster than distant ruins but never follow the lens.
 function landmarks(t,f){
   const location=bg.dataset.place||'';
   if(!location||!stage)return;
   const cfg=stage.bg,sea=location.includes('风暴'),tower=location.includes('时钟'),meadow=location.includes('花海');
   const stone=sea?['#132039','#203550','#526479','#9fb9c5']:tower?['#221727','#513239','#8f5a37','#f9c775']:['#171728','#28273a','#444154','#88808a'];
   function block(u,d,y,r,h,cap=r){
     const layer=(l,sc)=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>B(u+sc*a,l,d+sc*b));
     const a=layer(y,r),b=layer(y+h,cap);
     for(const i of [0,u<0?3:1,2,u<0?1:3]){
       const j=(i+1)%4;
       line([a[i],a[j],b[j],b[i]],stone[i===2?1:i===1?2:0],1,true)
     }
     line(b,stone[2],1,true);line([b[2],b[3]],stone[3],.85)
   }
   g.save();g.globalAlpha=.88*f;
   for(const sign of [-1,1])for(let i=0;i<5;i++){
     const d=cfg.towerD0+i*cfg.towerDStep,u=sign*(cfg.towerU+i*cfg.towerUStep),r=.62+.12*(i%3),b=B(u,0,d);
     if(b.x<-48||b.x>W+48)continue;
     if(meadow){
      for(let j=0;j<12;j++){
        const a=u+seed(i+j)*2,c=d+seed(i+j*3)*1.8,h=.24+seed(j)*.53;
        const v=B(a+.14*sin(t+j),h,c);
        line([B(a,0,c),v],'#737646',1.1);
        bloom(v.x,v.y,5,'#ffba72',.48);g.fillStyle=j%2?'#ffb35b':'#d25138';g.fillRect(v.x-2,v.y-1,4,2)
      }
      continue
     }
     const h=.8+(sea?1.5:3.2)*seed(i*75+sign);
     block(u,d,0,r*1.34,.26);block(u,d,.26,r*1.15,.36,r*.87);
     block(u,d,.62,r*.74,h,r*.58);
     block(u,d,.62+h,r*.95,.23);
     if(tower)block(u,d,h+.85,r*.67,1.3,.03);
     if(i%2===0){
       const v=B(u,h+.92,d);bloom(v.x,v.y,16,sea?'#61d6ff':'#ffac4c',.76);
       g.fillStyle=sea?'#aefaff':'#ffe9a2';g.fillRect(v.x-1.5,v.y-3,3,5)
     }
   }
   const rim=(t2,r,h)=>P(r*RG*cos(t2),h,r*RG*sin(t2));
   for(let j=0;j<54;j++){
     const a=j*T/54,b=a+T/55;
     const k=rim(a,14.4,.04);if(k.x<-120||k.x>W+120||k.y>H+70)continue;
     line([rim(a,14.1,.04),rim(a,14.75,.04),rim(b,14.75,.04),rim(b,14.1,.04)],stone[1]+'84',1,true);
     line([rim(a,14.1,.04),rim(b,14.1,.04)],stone[3]+'a8',1.2);
     if(j%3===0)line([rim(a,14.2,.05),rim(a,14.6,.05)],'#ecc181a8',1.45)
   }
   g.restore()
 }
 function currents(q,p,v,t,d){
   // Vortices, tidal ripples and void chasms follow the same ground as the feet.
   for(let i=0;i<9;i++){
     const pts=[],s=i/9,flow=q==='风',dark=q==='冥';
     for(let j=0;j<44;j++){
       const u=j/43,a=i*2.4+u*(flow?2.6:1.5)+t*(flow?.57:dark?-.14:.11);
       const r=(6+s*8+(flow?u*2:sin(u*5+t)*.66))*v*RG;
       pts.push(P(r*cos(a),flow?.24+u*u*(d+.4):.06,r*sin(a)))
     }
     line(pts,dark?'#090716c7':p[3]+'33',dark?9:4);
     line(pts.slice(0,33),p[4]+'a7',1.1);
     if(!light)for(let j=0;j<13;j++){
       const b=pts[j*3];g.fillStyle=p[4]+'a8';g.fillRect(b.x,b.y-3*seed(j+i)*sin(i+t),1.6,1.5)
     }
   }
 }

 function draw(now){
  const vw=viewport();
  W=vw.W;H=vw.H;light=vw.light;over=vw.over;stage=vw.stage||null;s=vw.s||1;offX=vw.offX||0;offY=vw.offY||0;
  RG=stage?.ring||1;
  if(stage?.bg){
    const b=stage.bg,cx=offX+stage.W*s*.5,hy=offY+stage.sky.dy*s;
    B=(u,y,d)=>{const sc=b.f*s/d;return {x:cx+u*sc,y:hy+(b.camY-y)*sc,depth:d,scale:sc}};
  }else B=P;
  const dt=last?Math.min(.06,(now-last)*.001):0;last=now;clock+=dt;
  const ordered=[...fields.values()].sort((a,b)=>lv(b.k)-lv(a.k));
  if(casting&&!ordered.some(a=>a.owner===casting.owner))ordered.push(casting);
  ordered.sort((a,b)=>lv(b.k)-lv(a.k));
  const active=!over&&ordered[0],lead=active||prev;
  const width=Math.max(1,Math.round(W)),height=Math.max(1,Math.round(H));
  if(terrain.width!==width||terrain.height!==height){terrain.width=width;terrain.height=height}
  g.clearRect(0,0,W,H);
  if(active){prev=active;fade=1}else fade=Math.max(0,fade-dt*1.7);
  if(!lead||!fade||over){prev=null;landmarks(clock,1);return}
  const {k,owner}=lead,q=type(k),d=lv(k),p=colors[q],t=light?0:clock;
  const u=casting&&casting.owner===owner?casting.t:1,v=smooth((u-.085)/.56);
  if(!v){landmarks(clock,1);return}
  g.save();g.globalAlpha=fade*clamp(v*2)*.88;
  stratum(q,d,t,v);dome(q,d,t,v);heavens(q,d,t,v);
  landmarks(t,.44);particles(q,t,d);
  for(const other of ordered)if(type(other.k)!==q){g.globalAlpha*=.36;particles(type(other.k),t,1);break}
  g.restore();
  for(const {owner:e,k:id} of fields.values()){
    if(!alive(e))continue;
    const b=loc(e);C.save();C.translate(b.x,b.y);C.scale(1,.32);atelier.seal(type(id),Math.max(20,b.scale*1.08),t*.4,lv(id),false);C.restore()
  }
 }
 function rise(k,e,t){
   casting={k,owner:e,t};
   const d=lv(k),src=S.world(e),base=S.project(src);
   const lift=smooth(t/.29)*(1-smooth((t-.73)/.27));
   const h=lift*Math.min(2.25+d*.82,Math.max(0,(base.y-offY-85*s)/base.scale));
   const p=S.project([src[0],src[1]+h,src[2]]);
   e.style.setProperty('translate',(p.x-base.x)+'px '+(p.y-base.y)+'px','important');
   fly.set(e,p);
   if(t>=1){casting=null;e.style.removeProperty('translate');fly.delete(e)}
 }
 function cast(k,e,t){
   const src=S.world(e),p=fly.get(e)||loc(e),base=S.project(src),h=colors[type(k)];
   const v=smooth(t/.26),pulse=clamp((t-.23)/.55),z=1-smooth((t-.73)/.27);
   C.save();C.globalAlpha=v*z;
   radiance(C,p.x,p.y+5,39,h[3],.26);
   C.strokeStyle=h[4];C.lineWidth=1;
   for(let j=0;j<17;j++){
     const a=j*2.4+t*6,s=(t*3+j*.38)%1;
     C.fillStyle=h[4];C.fillRect(p.x+cos(a)*21,base.y+(p.y-base.y-28)*s,2,2)
   }
   if(pulse>0&&pulse<1){
     C.globalAlpha*=sin(pulse*Math.PI);
     for(let j=0;j<2;j++){
       C.beginPath();
       for(let i=0;i<=80;i++){
         const a=i*T/80,r=(22-j*.65)*pulse*RG;
         const b=P(src[0]+r*cos(a),.12,src[2]+r*sin(a));
         if(b.depth>2)C.lineTo(b.x,b.y)
       }
       C.strokeStyle=h[3+j];C.stroke()
     }
   }
   C.restore()
 }
 return {draw,rise,cast,stamp,fly}
}
