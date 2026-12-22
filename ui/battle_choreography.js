import {pairKeyOf} from '../src/element_effects.js';
// Pure interpretation of a resolved skill. No unit lookups or combat mutations.
export const ramps = {
    火: ['#602337','#b23732','#ff7432','#ffbb53','#fff5c3'],
    水: ['#1b3871','#3269b2','#54c7ff','#a6edff','#f2ffff'],
    风: ['#134456','#20867e','#49e6bc','#a0ffe3','#f1fff4'],
    土: ['#47293b','#8e4930','#d58b48','#ffcf78','#fff4cf'],
    冥: ['#211232','#502575','#9951d9','#d4a2ff','#fff1ff'],
};
export const motifs = ['斩击','突刺','重击','弹道','射线','天降','地涌','环爆','裂隙','附着','显现','防御','治疗','场域'];
const routes = [/连斩|剑|刀|斩击|炽刃|爪/,/冲阵|突进|穿刺|冲锋/,/重击|锤|拳/,null,/射线|光束|吐息|汲取/,/陨|落雷|撼岳天律|冰雹/,/镇界|地裂|地刺|岩刺/,/新星|环爆|冲击波/,/次元|空间切割|裂隙/,/诅咒|印记|侵蚀/,/召唤|幻影|神降/,/防御|屏障|护盾/,/回复|净化|治疗/];
const keys = {fire:'火',ice:'水',water:'水',stone:'土',earth:'土',wind:'风',shadow:'冥',void:'冥'};
export function score(card={}, ev={}) {
    const effect=ev.resolvedEffect||card?.resolvedEffect||card?.resolved||card||{};
    const parts=Array.isArray(effect.elements)?effect.elements:[];
    const order=parts.map(e=>e?.key||e?.element||e?.name||e).map(x=>keys[x]||x).filter(x=>Object.hasOwn(ramps,x));
    const name=[effect.name,card?.name,ev.skill,effect.style,effect.coreFunction].filter(Boolean).join(' ');
    const pair=[...pairKeyOf(order.map(key=>({key})))];
    const documented=!!effect.visualDescription&&pair.length===2&&ev.source!=='dot'&&ev.source!=='regen';
    const main=(documented?pair[0]:ev.element||order[0])||keys[card?.visualElement]||(/霜|雪|水/.test(name)?'水':/风/.test(name)?'风':/岩|土/.test(name)?'土':/魂|冥/.test(name)?'冥':'火');
    const tier=['','领域','法则','权柄'].indexOf(effect.rank||card?.domain?.kind);
    let index=routes.findIndex(re=>re?.test(name));
    if(ev.heal)index=12;
    if(ev.shield||['cover','guard','defend'].includes(ev.kind))index=11;
    if(tier>0||ev.op==='domain')index=13;
    if(index<0||documented&&tier<=0)index=3;
    if(ev.op==='zone')index=13;
    if(ev.source==='dot')index=9;
    if(ev.kind==='element-heal'||ev.heal)index=12;
    if(ev.kind==='element-shield'||ev.shield)index=11;
    const aux=documented?[pair[1],...new Set(order.filter(key=>!pair.includes(key)))]:[...new Set(order.slice(1))].filter(k=>k!==main);
    const satellites=parts.map(e=>({key:keys[e?.key]||e?.key,level:Number(e?.level)||1})).filter(e=>ramps[e.key]);
    const total=effect.levelSum||satellites.reduce((n,e)=>n+e.level,0);
    const intensity=total<=5?0:total<=11?1:total<=17?2:total<=23?3:4;
    return {main,aux,index,tier:Math.max(0,tier),prefixTier:effect.tierIndex||1,documented,
        satellites,particleCount:[8,14,20,28,36][intensity],magnitude:[.8,.9,1,1.15,1.3][intensity],color:ramps[main]||ramps.火};
}
const clamp01=t=>Math.max(0,Math.min(1,t));
// Freeze the effect's local clock at contact. No extra turn timers.
export function contactTime(t, hits=[.63], hold=.037){
    let v=t*(1+hits.length*hold);
    for(const h of hits){if(v<=h)break;v=Math.max(h,v-hold)}
    return clamp01(v);
}
export function radiance(c,x,y,r,color,opacity){
    const g=c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);g.addColorStop(1,color+'00');
    c.save();c.globalCompositeOperation='lighter';c.globalAlpha*=opacity;c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);c.restore();
}
const tau=2*Math.PI;
function loopRing(c,x,y,r,ink,ratio=1){
    c.strokeStyle=ink;c.beginPath();c.ellipse(x,y,r,r*ratio,0,0,tau);c.stroke();
}
function polygon(c,pts,ink){
    c.fillStyle=ink;c.beginPath();for(let i=0;i<pts.length;i+=2)c.lineTo(pts[i],pts[i+1]);c.closePath();c.fill();
}
function shard(c,h,p){
    polygon(c,[-h*.17,0,-h*.2,-h*.36,0,-h,h*.17,-h*.3,h*.14,0],p[1]);
    polygon(c,[-h*.2,-h*.36,0,-h,h*.04,-h*.26,0,0],p[3]);
    polygon(c,[0,-h,h*.17,-h*.3,h*.04,-h*.26],p[4]);
}
function blade(c,r,p){
    for(let i=0;i<4;i++){
        c.beginPath();c.moveTo(-r*.46,-r);
        c.quadraticCurveTo(r*(1.5-i*.12),-r*.1,-r*.62,r);
        c.quadraticCurveTo(r*(.24+i*.23),r*.04,-r*.46,-r);
        c.fillStyle=p[i+1];c.fill()
    }
}
function satellite(c,key,r,p){
    if(key==='风')blade(c,r,p);
    else if(key==='冥'){loopRing(c,0,0,r*.7,p[3]);loopRing(c,0,0,r*.46,p[4]);}
    else if(key==='火'){radiance(c,0,0,r,p[3],.8);polygon(c,[0,-r*.5,r*.45,0,0,r*.5,-r*.45,0],p[4]);}
    else shard(c,r,p);
}
function pairImpact(c,s,t,tail){
    const materials=[s.main,...s.aux],size=32+Math.max(0,s.prefixTier-2)*3;
    for(const [i,key] of materials.entries()){
        const p=ramps[key],v=Math.sin(Math.PI*clamp01((t-.63-i*.016)/.37));
        if(v<=0)continue;
        c.save();c.globalAlpha*=v;c.translate((i-(materials.length-1)/2)*9,0);
        if(key==='火'){radiance(c,0,0,size*1.55,p[2],.6);for(let j=0;j<8;j++){c.rotate(tau/8);polygon(c,[0,-size*v,-5,0,5,0],p[3]);}}
        else if(key==='风'){c.rotate(-.6+i*.4);blade(c,size*v,p);}
        else if(key==='土'){loopRing(c,0,14,size*v,p[3],.32);for(let j=-1;j<=1;j++){c.save();c.translate(j*12,12);c.rotate(j*.35);shard(c,(size-Math.abs(j)*6)*v,p);c.restore();}}
        else if(key==='水'){loopRing(c,0,14,size*v,p[4],.35);for(let j=-1;j<=1;j++){c.save();c.translate(j*13,10);shard(c,(size+10)*v,p);c.restore();}}
        else {loopRing(c,0,0,size*(1-tail)*v,p[3]);loopRing(c,0,0,size*.6*v,p[4]);}
        c.restore();
    }
}
function bolt(c,s,t){
    const p=s.color;
    for(let i=0;i<5;i++){
        const h=14-i*2.6,l=62-i*11,w=Math.sin(t*32+i)*h*.65;
        polygon(c,[19-i*2,0,4,-h,-l*.55,-h*.48+w,-l,w,-l*.4,h*.72+w,2,h],p[i]);
    }
    if(s.main==='水'){c.save();c.rotate(Math.PI/2);shard(c,39,p);c.restore()}
    if(s.main==='风')blade(c,27,p);
    if(s.main==='冥'){loopRing(c,0,0,16,p[3]);loopRing(c,0,0,11,p[4])}
    if(s.main==='土'){for(let j=0;j<5;j++){c.rotate(tau/5);shard(c,21,p)}}
    for(const [i,key] of s.aux.entries()){
        const a=ramps[key];c.save();c.rotate(.25*Math.sin(t*11+i));
        if(key==='风'){c.lineWidth=1.6;for(let j=0;j<2;j++){c.rotate(.47);loopRing(c,-5,0,33+j*3,a[3],.46)}}
        else for(let j=0;j<4;j++){c.rotate(tau/4);c.save();c.rotate(t*6+i);c.translate(0,-16-i*3);shard(c,11,a);c.restore()}
        c.restore();
    }
}
// All positions are in stage pixels, before the final nearest-neighbour upscale.
export function drawCue(c,s,a,b,t,scale=1,miss=false,stamp=null){
    if(t<=0||t>=1)return;
    const p=s.color,k=s.index,dx=b.x-a.x,dy=b.y-a.y,u=clamp01((t-.18)/.45),tail=clamp01((t-.63)/.37);
    const arc=Math.min(42,Math.abs(dx)*.12),x=a.x+dx*u,y=a.y+dy*u-4*u*(1-u)*arc;
    c.save();
    scale*=s.magnitude||1;
    if(s.documented&&s.prefixTier>=5&&t<.95){
        const ratio=c.getTransform().a||1,w=c.canvas.width/ratio,h=c.canvas.height/ratio;
        const haze=c.createRadialGradient(b.x,b.y,70,b.x,b.y,Math.max(w,h));
        haze.addColorStop(0,'#0a071000');haze.addColorStop(1,'#090514');
        c.save();c.globalAlpha=Math.sin(Math.PI*t)*.26;c.fillStyle=haze;c.fillRect(0,0,w,h);c.restore();
    }
    if(t<.28){
        const f=t/.28;
        radiance(c,a.x,a.y,58*scale,p[2],f*.45);
        for(let j=0;j<(s.particleCount||14);j++){const z=j*2.4+f*1.6,r=scale*(1-f)*(18+j*2);c.fillStyle=p[2+j%3];c.fillRect(a.x+r*Math.cos(z),a.y+r*Math.sin(z),2,2)}
    }
    c.translate(b.x,b.y);c.scale(scale,scale);
    if(k===3&&u>0&&u<1){
        c.save();c.translate((x-b.x)/scale,(y-b.y)/scale);c.rotate(Math.atan2(dy-4*(1-2*u)*arc,dx));
        radiance(c,-8,3,63,p[2],.42);
        if(!stamp?.(s.main,u,1.38,c))bolt(c,s.documented?{...s,aux:[]}:s,u);
        if(s.documented)for(const [i,part] of s.satellites.entries()){
            const angle=u*tau*2+i*tau/s.satellites.length;
            c.save();c.translate(-14+Math.cos(angle)*24,Math.sin(angle)*19);
            satellite(c,part.key,part.level<3?12:part.level<5?16:20,ramps[part.key]);c.restore();
        }
        c.restore();
    }
    const v=Math.sin(Math.PI*clamp01((t-.34)/.55)),r=48*v;
    c.save();c.globalAlpha*=v;
    if(k===0){c.rotate(-.85+t*2);blade(c,54,p)}
    if(k===1){c.rotate(Math.atan2(dy,dx));polygon(c,[-110,-2,0,-10,40,0,0,8,-110,3],p[2]);polygon(c,[-105,0,0,-4,38,0,0,4],p[4])}
    if(k===2){c.rotate(-1.2+2*u);c.fillStyle=p[2];c.fillRect(-4,-63,8,54);c.fillStyle=p[4];c.fillRect(-21,-19,42,18);loopRing(c,0,9,r,p[3],.36)}
    if(k===4)for(let i=0;i<3;i++){c.strokeStyle=p[2+i];c.lineWidth=(14-i*6)*v;c.beginPath();c.moveTo(-dx/scale,-dy/scale);c.lineTo(0,0);c.stroke()}
    if(k===5){c.translate((1-u)*52,-(1-u*u)*190);c.rotate(1.83);bolt(c,s,t)}
    if(k===6)for(let j=-2;j<=2;j++){c.save();c.translate(j*15,18);c.rotate(j*.26);shard(c,(62-Math.abs(j)*10)*v,p);c.restore()}
    if(k===7)for(let i=0;i<4;i++)loopRing(c,0,0,4+((t*2+i/4)%1)*54,p[i+1],.6)
    if(k===8){c.rotate(.6);polygon(c,[0,-70,11*v,0,0,70,-11*v,0],p[3]);polygon(c,[0,-68,8*v,0,0,68,-8*v,0],p[0])}
    if(k===9){for(let i=0;i<3;i++){c.rotate(tau/3);loopRing(c,0,-11,15,p[3])}}
    if(k===10){c.translate(0,-55+u*72);shard(c,80,p);c.fillStyle=p[4];c.fillRect(-24,-15,48,4)}
    if(k===11){loopRing(c,0,0,30,p[3]);loopRing(c,0,0,26,p[2]);for(let i=0;i<6;i++){c.rotate(tau/6);shard(c,26,p)}}
    if(k===12)for(let i=0;i<7;i++){c.fillStyle=p[3];const q=Math.sin(i*7)*26,h=22-(t*70+i*11)%62;c.fillRect(q-4,h,9,2);c.fillRect(q,h-4,2,9)}
    if(k===13){for(let i=0;i<8;i++){c.rotate(tau/8);shard(c,54,p)}loopRing(c,0,0,48,p[4])}
    c.restore();
    if(t>=.63&&!miss){
        if(s.documented&&s.index===3){
            pairImpact(c,s,t,tail);
            if(s.prefixTier>=3){const v=Math.sin(Math.PI*tail);loopRing(c,0,11,18+v*25,p[3],.34);}
            if(s.prefixTier>=4)loopRing(c,0,14,16+tail*(s.prefixTier===6?135:72),p[4],.38);
            if(s.prefixTier>=5)for(let i=0;i<5;i++){
                c.save();c.globalAlpha*=.24*(1-tail);c.translate(-dx/scale*i/6,-dy/scale*i/6);loopRing(c,0,0,12,p[2],.32);c.restore();
            }
        }
        radiance(c,0,0,75,p[3],.65*(1-tail));c.globalAlpha*=1-tail;
        loopRing(c,0,12,10+tail*40,p[3],.34);
        for(let i=0;i<16;i++){
            c.save();c.rotate(i*2.4);c.translate(0,-tail*(21+i*2));shard(c,4+i%8,ramps[s.aux[i%s.aux.length]]||p);c.restore()
        }
    }
    c.restore();
}

