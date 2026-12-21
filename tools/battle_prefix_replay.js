// Project base hits separately. One timeline per reached prefix, simultaneous targets share a beat.
function projectHP(e,delta){
 const u=U(e);
 u.hp=Math.max(0,Math.min(u.max,u.hp+delta));
 hp(e);
}
function impactLabel(k,e,first=false){
 const events=packet.filter(v=>v.targetId===unit(e).id);
 const hits=events.filter(v=>v.kind==='hit');
 if(events.some(v=>v.kind==='miss'))return '失手';
 const start=U(e).hp;
 const slice=first?hits.slice(0,1):hits.slice(k===7?1:0);
 const amount=slice.reduce((v,h)=>v+h.value,0)+(!first?events.filter(v=>v.kind==='effect').reduce((v,h)=>v+(h.heal||0),0):0);
 projectHP(e,amount);
 return [slice[0]?.word,amount>0?'+'+amount:amount||(!start?'':'生效'),!U(e).hp?'倒下':''].filter(Boolean).join(' ');
}
function stepsOf(list){
 const groups=new Map();
 for(const ev of list){
  const id=ev.kind==='cover'?ev.actorId:ev.targetId;
  if(!byId.has(id))continue;
  const pre=ev.kind==='prefix-start';
  const extra=['element-damage','element-heal','element-shield','element-contest','element-status','element-buff','element-cleanse','element-charge','element-resource','assist','counter','thorns','cover','realm-rule','action-affix'].includes(ev.kind);
  if(!pre&&!extra)continue;
  const key=(ev.effectId||ev.kind)+(ev.hop||0);
  if(!groups.has(key))groups.set(key,{ev,points:new Map()});
  const group=groups.get(key);
  if(pre)group.ev=ev;
  if(!group.points.has(id))group.points.set(id,{e:byId.get(id),amount:0,words:new Set(),from:byId.get(ev.fromId)});
  const p=group.points.get(id);
  if(['element-damage','element-heal','thorns','assist','counter','cover','action-affix'].includes(ev.kind)||ev.hpChange)p.amount+=ev.value||0;
  if(!pre&&ev.name)p.words.add(ev.pass===false?'抵抗':ev.name);
 }
 return [...groups.values()];
}
async function replay(list){
 const beats=stepsOf(list);
 for(const {ev,points} of beats){
   if(skip||finish)break;
   const ink=score({elements:ev.elements||[],name:ev.name||ev.skill}).color;
   const names=[...new Set([...points.values()].flatMap(p=>[...p.words]))].filter(n=>n!==ev.name);
   tip=[ev.tier,ev.hop?'弹射 '+ev.hop:ev.name||ev.skill,...names].filter(Boolean).join(' · ');
   status();
   let fired=false;
   await tween(ev.hop?300:Math.max(145,Math.min(350,1350/beats.length)),t=>{
     if(!fired&&t>=.45){
       fired=true;
       for(const p of points.values())if(p.amount)projectHP(p.e,p.amount);
     }
     anim=()=>{
      for(const {e,amount,from} of points.values()){
       const b=center(e),r=12+t*24;
       C.save();C.globalAlpha=Math.sin(Math.PI*t);C.lineWidth=1.8;
       if(from){
        const a=center(from),v=Math.min(1,t/.45);
        C.strokeStyle=ink[3];C.beginPath();C.moveTo(a.x,a.y);C.lineTo(a.x+(b.x-a.x)*v,a.y+(b.y-a.y)*v);C.stroke();
       }
       ring(b.x,b.y,r,ink[2],.54);radiance(C,b.x,b.y,r*1.5,ink[3],.48);
       if(fired&&amount)text(b.x,b.y-12-18*t,(amount>0?'+':'')+amount,amount>0?'#88ffc4':'#fff3cd');
       C.restore();
      }
     };
   });
   anim=null;
 }
}

