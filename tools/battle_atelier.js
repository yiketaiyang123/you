// Local Canvas art direction. All coordinates use the battle layer's CSS pixels.
const atelier=(()=>{
 const c=C,T=2*Math.PI, sin=Math.sin,cos=Math.cos;
 const inks={火:'#ff8951',水:'#88e4ff',风:'#69ffd8',土:'#ffcb77',冥:'#ca91ff'};
 const tones=k=>score({elements:[k]}).color;
 const marks={
 火:'M0 28C-27 17 -22 -1 -11 -14Q-13 0 -6 2Q6 -11 -4 -31Q13 -22 13 -4L19 -11Q29 14 0 28M0 22Q12 13 3 3Q4 10 -3 10L-6 7Q-10 15 0 22Z',
 水:'M0 -31L17 1L0 29L-17 1ZM0 -18L8 1L0 17L-8 1ZM-22 -7L-29 0L-17 15ZM22 -7L29 0L17 15Z',
 风:'M-30 1Q-20 -8 4 -6C25 -4 18 -25 6 -16C23 -37 38 -4 9 0ZM-24 6L12 4C34 5 20 31 7 19Q21 21 14 11ZM-21 13L4 14L-6 19Z',
 土:'M0 -28L24 -12L24 13L0 29L-24 13L-24 -12ZM0 -20L-17 -8L0 1L17 -8ZM-17 -3L-17 9L-4 18L-4 5ZM17 -3L4 5L4 18L17 9Z',
 冥:'M11 -27A28 28 0 1 0 23 16A24 24 0 0 1 11 -27M11 -17L14 -5L25 0L14 4L11 16L7 4L-3 0L7 -5Z'
 };
 const paths=new Map(),path=d=>{if(!paths.has(d))paths.set(d,new Path2D(d));return paths.get(d)};
 function at(x,y,angle,s,h,fn){c.save();c.translate(x,y);c.rotate(angle);c.scale(s,h);fn();c.restore()}
 function fill(d,col){c.fillStyle=col;c.fill(path(d),'evenodd')}
 function stroke(d,col,w=1){c.strokeStyle=col;c.lineWidth=w;c.stroke(path(d))}
 function arc(r,a,b,col,w=1){c.beginPath();c.arc(0,0,r,a,b);c.strokeStyle=col;c.lineWidth=w;c.stroke()}
 function halo(x,y,r,col,a){
   if(r<=0||a<=0)return;
   const g=c.createRadialGradient(x,y,0,x,y,r);
   g.addColorStop(0,col);g.addColorStop(.32,col+'85');g.addColorStop(1,col+'00');
   c.save();c.globalCompositeOperation='lighter';c.globalAlpha*=a;c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);c.restore()
 }
 const star=(x,y,r,col)=>at(x,y,0,r,r,()=>fill('M0 -1L.13 -.14L.77 0L.13 .14L0 1L-.13 .14L-.77 0L-.13 -.14Z',col));
 function seal(k,r,t,rank=1,icon=true){
  const hue=inks[k],p=tones(k);
  at(0,0,0,r/100,r/100,()=>{
   halo(0,0,118,p[2],.25);
   at(0,0,t,1,1,()=>{
    arc(86,0,T,hue,1.4);arc(79,0,T,p[4]+'82',.85);
    const n={火:5,风:3,水:6,土:4,冥:8}[k];
    for(let i=0;i<n;i++){
      c.rotate(T/n);arc(94,.035,T/n-.035,hue,2);
      stroke('M0 -102L6 -90L0 -78L-6 -90ZM0 -71L13 -37L0 -46L-13 -37Z',p[3],1.4);
      star(0,-90,5,p[4]);
      c.beginPath();c.moveTo(0,-78);c.lineTo(78*sin(T*2/n),-78*cos(T*2/n));c.strokeStyle=hue+'86';c.lineWidth=.9;c.stroke()
    }
   });
   arc(42,0,T,p[4]+'a1',1.1);
   if(rank>1)at(0,0,-t*.61,1,1,()=>{
    for(let j=0;j<48;j++){c.rotate(T/48);c.fillStyle=j%4?hue:'#ffecb8';c.fillRect(-.8,101,1.6,j%4?4:11)}
    arc(108,0,T,hue,1)
   });
   if(rank===3)at(0,0,t*.4,1,1,()=>{for(let i=0;i<6;i++){c.rotate(T/6);stroke('M-48 -98Q0 -112 0 -140Q0 -112 48 -98','#ffdb93',1.3);star(0,-119,10,p[4])}});
   if(icon)fill(marks[k],p[4])
  })
 }
 function core(k,t){
   const p=tones(k),h=inks[k];
   halo(0,0,53,p[2],.65);
   if(k==='水'){
    fill('M-43 0L-22 -14L2 -11L43 0L-12 15L-28 12Z',p[1]);
    fill('M-43 0L-22 -14L43 0L-8 -3Z',p[3]);
    fill('M-8 -3L43 0L-12 15Z',p[2]);
    fill('M-30 0L-22 -14L-8 -3L43 0L-10 3L-12 15L-17 3Z',p[4]);
    stroke('M-43 0L-22 -14L43 0L-12 15L-28 12Z',p[4]);
    for(const z of [-1,1])at(-24,19*z,-z*.22,.7,.7,()=>fill('M-20 0L-7 -4L21 0L-7 4Z',h))
   }else if(k==='风'){
    for(let j=2;j>=0;j--)at(-j*13,0,.17*sin(t*8)-.09*j,1,1-j*.12,()=>{
      c.globalAlpha*=j?.42:1;fill('M-29 -53Q68 -7 -27 54Q14 -5 -29 -53',p[2]);
      fill('M-29 -53Q68 -7 -27 54Q46 -5 -29 -53',p[4]);
      stroke('M-14 -49Q62 -8 -9 46',p[3],1.2);
      if(!j){
        fill('M-29 -53Q6 -23 12 0L-2 -8Z',p[1]+'c2');
        fill('M-27 54L-1 7L12 0Z',p[1]+'a5');
        stroke('M-40 -45Q7 -19 7 -1Q4 25 -43 49M-34 -32Q15 0 -34 30',p[3],.95);
        star(18,0,13,p[4]);star(-24,-48,6,p[4]);
        at(-9,0,t*4,1,1,()=>{arc(11,0,T,p[3],1);arc(15,0,3.7,p[4],.75);star(0,0,8,p[4])})
      }
    })
   }else if(k==='火'){
     for(let i=0;i<3;i++)at(0,0,(i-1)*.39+.12*sin(t*23+i),1+.19*sin(t*28+i),1,()=>fill('M16 2Q8 -24 -29 -16Q-18 -11 -72 -12Q-45 -7 -50 1Q10 27 16 2',i===1?p[3]:p[2]));
     fill('M19 0Q12 -13 -11 -10L-44 -4L-26 0L-41 6Q5 18 19 0',p[4]);halo(0,0,33,p[3],.74)
   }else if(k==='土')at(0,0,3*t,1,1,()=>{
    fill('M-22 -12L0 -24L21 -14L26 8L4 24L-19 16Z',p[0]);fill('M-22 -12L0 -24L21 -14L-3 -4Z',p[3]);fill('M-3 -4L21 -14L26 8L4 24Z',p[2]);
    stroke('M-22 -12L-3 -4L4 24M-3 -4L21 -14',p[4],2);arc(29,0,4,h)
   });else{
     c.fillStyle='#100d20';c.beginPath();c.arc(0,0,23,0,T);c.fill();
     arc(23,t*6,t*6+5,h,3);arc(27,-t*9,3-t*9,p[4]);star(0,0,15,h)
   }
 }
 function shot(k,aux,a,b,t,size=1,lift=42){
  if(t<=0||t>=1)return;
  const dx=b.x-a.x,dy=b.y-a.y;
  // Keep the upper edge of a crescent within the visible stage.
  if(a.y>0)lift=Math.min(lift,Math.max(0,Math.min(a.y,b.y)-46));
  if(k==='风')size*=.73;
  const curve=v=>[a.x+dx*v,a.y+dy*v-4*v*(1-v)*lift+(k==='水'?sin(v*T)*9:0)];
  const u=k==='火'?t**1.28:k==='土'?t*t:t;
  const [x,y]=curve(u),[xx,yy]=curve(u+.002),ang=Math.atan2(yy-y,xx-x);
  const s=size*Math.max(.62,Math.min(1.2,W/665))*(.74+.26*sin(t*Math.PI));
  c.save();c.globalAlpha*=Math.min(1,t*9,(1-t)*14);
  at(x,y+36,0,1,.28,()=>halo(0,0,90*s,inks[k],.39));
  for(let j=0;j<(light?2:5);j++){
    const color=inks[aux[j-1]]||inks[k];
    let prev;
    for(let i=0;i<=16;i++){
      const v=i/16,[px,py]=curve(Math.max(0,u-(1-v)*.39));
      const off=j?sin(v*5+j*1.85+t*6)*17*(1-v)*s:0;
      if(prev){c.beginPath();c.moveTo(...prev);c.lineTo(px,py+off);c.lineWidth=j?1.6*s:18*v*s;c.strokeStyle=color+(j?'df':'46');c.globalAlpha=v*(j?.88:.56);c.stroke()}
      prev=[px,py+off];
      if(j===1&&i%3===0){c.globalAlpha=.85;star(px,py+off,4*v+1,'#fffce1')}
    }
  }
  c.restore();
  at(x,y,ang,s,s,()=>{core(k,t);aux.slice(0,5).forEach((q,j)=>{
    const w=t*T+j*2.4;
    at(-32-j*8,cos(w)*27,w*.17,.29,.29,()=>core(q,t))
  })})
 }
 function hit(k,b,t,size=1,mode=''){
  if(t<=0||t>=1)return;
  const h=inks[k],p=tones(k),v=1-(1-t)**3,z=size*Math.max(.65,Math.min(1.18,W/680));
  at(b.x,b.y,0,z,z,()=>{
   c.globalAlpha*=1-t*t;
   halo(0,0,93,p[2],.65*(1-t));
   if(mode==='盾'){
    at(0,0,0,v,v,()=>{fill('M0 -36L32 -18L28 18L0 38L-28 18L-32 -18Z',h+'49');stroke('M0 -36L32 -18L28 18L0 38L-28 18L-32 -18ZM0 -29L25 -14L21 15L0 30L-21 15L-25 -14Z',p[4],1.4);fill(marks[k],h)})
   }else if(mode==='愈'){
    for(let i=0;i<7;i++)star(cos(i*5)*29,24-v*(38+i*7),5+(i%3)*3,p[4]);
   }else if(k==='风'){
    for(let i=-1;i<2;i++)at(i*7,i*13,-.45+i*.18,v,1-t,()=>{fill('M-78 7Q-10 -10 82 -3Q-12 -2 -78 7',h);stroke('M-70 6Q0 -6 79 -3',p[4],1.7)})
   }else if(k==='冥'){
    for(let i=0;i<3;i++)at(0,0,t*5+i,1,.63,()=>arc(7+50*(1-v)+i*6,0,5.4,h,1.8))
   }else if(k==='水'||k==='土'){
    for(let i=-2;i<=2;i++)at(i*13,19,i*.27,1,v*(1-.25*Math.abs(i)),()=>{
     fill('M-10 0L-12 -26L1 -71L12 -14L8 0Z',p[1]);
     fill('M1 -71L12 -14L8 0L-1 -11Z',h);
     fill('M1 -71L-1 -11L-12 -26Z',p[3]);stroke('M-12 -26L1 -71L12 -14',p[4],1.6)
    })
   }
   if(!mode){
    for(let j=0;j<(light?7:17);j++){
     const r=v*(21+(17*j)%42);
     at(0,0,2.4*j,1,1,()=>at(r,0,0,(1-t)*(k==='火'?1.6:.65),1,()=>fill('M-14 0L2 -1.8L18 0L1 2Z',j%2?h:p[4])))
    }
    star(0,0,51*(1-t)**3,p[4])
   }
   at(0,17,0,1,.28,()=>arc(8+v*46,0,T,h,2*(1-t)))
  })
 }
 function cutBlade(k,t,angle){
  if(t<=0||t>=1)return;
  const p=tones(k);
  at(0,0,angle+.88*t,.56+t*.7,sin(t*Math.PI),()=>{
    halo(0,0,74,p[2],.5);
    fill('M-105 29Q-20 -65 106 9Q-13 -28 -105 29',p[2]);
    fill('M-105 29Q-20 -65 106 9Q-17 -48 -105 29',p[4]);
    stroke('M-90 8Q-19 -64 87 -7',p[3],1.4);
    star(91,1,13,p[4])
  })
 }
 const school=k=>CARDS[k]?.elementText?.match(/[火风土水冥]/)?.[0]||'水';
 const degree=k=>['','领域','法则','权柄'].indexOf(ranks[k][0]);
 function sky(k,time,m,main){
   const q=school(k),h=inks[q],d=degree(k);
   c.save();c.globalAlpha=m;
   if(main){
    let g=c.createLinearGradient(0,0,0,H);
    g.addColorStop(0,tones(q)[0]+'b5');g.addColorStop(.32,h+'29');g.addColorStop(1,'#090e2600');c.fillStyle=g;c.fillRect(0,0,W,H);
    at(W*.54,H*.1,0,1,.48,()=>halo(0,0,W*.43,h,.25));
    if(d===3){
      at(W*.45,H*.115,0,1,1,()=>{
        halo(0,0,54,h,.65);c.fillStyle='#11122b';c.beginPath();c.arc(0,0,19,0,T);c.fill();
        arc(19,0,T,h,1.6);arc(24,time,5+time,h,.8);at(0,0,0,.49,.49,()=>fill(marks[q],h))
      })
    }
   }
   const count=light?9:Math.round((20+d*10)*W/700);
   for(let i=0;i<count;i++){
    const f=(i*37%67)/67,s=.45+f,a=time*(.055+.09*f),x=((i*.618+time*(q==='风'?.23:.016))%1)*W+sin(i+time)*13;
    const y=(q==='火'||q==='冥'?1-(i*.372+a)%1:(i*.372+a)%1)*H;
    c.globalAlpha=m*(.22+.47*f)*sin(Math.PI*y/H);
    if(q==='风')at(x,y,-.29,s,s,()=>stroke('M-40 1Q-20 3 8 0',h,1));
    if(q==='水')star(x,y,2.8*s,'#dbfbff');
    if(q==='火')at(x,y,.3,s,s,()=>{c.fillStyle=h;c.fillRect(-1,-3,2,5);halo(0,0,7,h,.6)});
    if(q==='土')at(x,H*.84-y*.61,time+i,s,s,()=>stroke('M0 -5L3 0L0 5L-3 0Z',h,1));
    if(q==='冥')at(x,y,i+time,s,s,()=>arc(4,0,4,h,1.4))
   }
   c.restore()
 }
 function scene(){
   if(over)return;
   const time=elapsed*.4,seen=new Set();
   for(const {k,owner} of [...fields.values()].sort((a,b)=>degree(b.k)-degree(a.k))){
    const q=school(k),r=degree(k),p=loc(owner),z=Math.max(22,Math.min(38,p.scale*1.2));
    if(!seen.has(q)&&seen.size<2){sky(k,time,seen.size?.45:.93,!seen.size);seen.add(q)}
    at(p.x,p.y,0,1,.37,()=>seal(q,z,time*.34,r,false));
    if(r>1)for(let j=0;j<r;j++)star(p.x+cos(time+j*T/r)*z,p.y-13+sin(time+j*T/r)*7,4,inks[q])
   }
 }
 function ascend(k,src,t){
   const q=school(k),d=degree(k),p=loc(src),h=inks[q],u=clamp(t/.43),f=clamp((1-t)/.26),v=1-(1-u)**3;
   const x=p.x+(.52*W-p.x)*v,y=p.y-18+(H*.48-p.y+18)*v,r=Math.min(H*.235,W*.163)*(.8+.13*d)*v;
   c.save();c.globalAlpha=f*u;
   c.fillStyle='#060b20a6';c.fillRect(0,0,W,H);
   halo(x,y,r*2.15,h,.53);
   if(d>1)at(x,y,0,1,1,()=>{
    for(const m of [-1,1])at(0,0,0,m,1,()=>{
     for(let i=0;i<6;i++)at(r*.65,0,(i-3)*.15,r/96,r/96,()=>{
      stroke('M0 0Q75 -7 153 -36L92 -5L0 0',h+'c2',.9);star(145,-33,6,inks[q])
     })
    })
   });
   at(x,y,0,1,1,()=>{seal(q,r,t*1.7,d);halo(0,0,r*.45,h,.36)});
   if(d===3)for(let i=0;i<6;i++)at(x,y,t+i*T/6,1,1,()=>at(r*1.42,0,Math.PI/2,.18,.18,()=>core(q,t)));
   const w=clamp((t-.43)/.52);
   at(x,y+H*.12,0,1,.38,()=>{c.globalAlpha*=sin(w*Math.PI);seal(q,W*.75*w,t,d,false)});
   c.restore()
 }
 function medallion(k){
  const emblem=({12:'M0 -28L24 -20L22 5Q18 20 0 30Q-18 20 -22 5L-24 -20ZM-5 -15V-5H-15V5H-5V15H5V5H15V-5H5V-15Z',13:'M20 -30L19 -14L-6 10L2 18L-2 22L-11 15L-22 28L-28 22L-16 10L-23 2L-20 -2L-11 5L12 -23Z',15:'M-24 -25Q41 0 -24 25Q14 0 -24 -25M-20 -11L-6 0L-20 11L-30 0Z'})[k];
  const q=({12:'土',13:'风',14:'土',15:'水'})[k]||school(k);
  return '<svg viewBox="-51 -51 102 102" width="65" height="65" aria-hidden="true" style="color:'+inks[q]+';filter:drop-shadow(0 0 6px currentColor)"><g stroke="currentColor" fill="none"><circle r="44" stroke-dasharray="1 3"/><circle r="39"/><circle r="33" opacity=".6"/><path d="M0 -48L40 23H-40ZM0 48L40 -23H-40Z" opacity=".45"/></g><path fill="currentColor" fill-rule="evenodd" transform="scale(.67)" d="'+(emblem||marks[q])+'"/></svg>'
 }
 return {seal,shot,hit,cutBlade,scene,ascend,medallion,degree,school}
})();

