// Rebuild the standalone demo from the approved scene. No test units in the plugin.
import fs from 'node:fs';
import vm from 'node:vm';
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
const prefix='outputs/星纹技能牌交互试演·';
let html=read(prefix+'霜冠与日蚀.html');
const at=html.lastIndexOf('<script>')+8;
let js=html.slice(at,html.lastIndexOf('</script>'));
function edit(old,next){
    if(!js.includes(old))throw Error('Preview source changed: '+old.slice(0,50));
    js=js.replace(old,()=>next);
}
const shared=['battle_choreography','battle_sound'].map(k=>read('ui/'+k+'.js').replace(/^export /gm,'')).join('\n');
edit('const S=state.stage,',shared+'\nconst S=state.stage,');
edit('const palette=[',`const scores=CARDS.map((c,i)=>score({name:c.title,elements:c.elementText.match(/[火风土水冥]/g),rank:ranks[i]?.[0]},i===2?{heal:true}:{}))
const sound=createBattleSound()
const tile=document.createElement('canvas');tile.width=88;tile.height=60
function pixelBolt(c,design,p){
 const ink=tile.getContext('2d');ink.setTransform(.65,0,0,.65,53,30);ink.clearRect(-80,-46,136,94)
 bolt(ink,design,p);c.imageSmoothingEnabled=false;c.drawImage(tile,-53/.65,-30/.65,88/.65,60/.65)
}
const palette=[`)
edit("const results=[],src=U(actor),hits=new Map()",`const results=[],src=U(actor),hits=new Map(),design=scores[k]
 if(!finish&&!skip)sound.cue(design.main)`)
edit('t=v;seal?.update(t)',"t=light?v:contactTime(v,k===7?[.45,.63]:[.63],k===8?.048:.032);seal?.update(t)")
edit("const bend=Math.sin(pi*clamp(t/.46))",`const bend=t<.16?-.48*Math.sin(pi*t/.16):Math.sin(pi*clamp((t-.16)/.32))
 if(t<.3){
 const f=t/.3
 radiance(C,origin.x,origin.y,52,design.color[2],.32*f)
 for(let j=0;j<13;j++){const a=j*2.4+f*2,d=44*(1-f);C.fillStyle=design.color[j%3+2];C.fillRect(origin.x+Math.cos(a)*d,origin.y+Math.sin(a)*d,2,2)}
 }`)
edit('const type=k===1?[1,0,3][i]:k===5?[5,3,4][i]:k===0&&i===1?3:k','const type=k')
edit("if(k===9)paintPixel",`if([0,1,2,5,10].includes(k)){
 const local=clamp((t-.04*i)/(1-.04*i))
 const hub=center(es[0]),split=clamp((t-.44)/.2)
 const mid={x:origin.x+(hub.x-origin.x+(end.x-hub.x)*split)*p,y:origin.y+(hub.y-origin.y+(end.y-hub.y)*split)*p-4*p*(1-p)*(36+(h-36)*split)}
 if(design.index===3&&p>0&&p<1){
 if(i&&!split)return
 const z=Math.min(1.18,Math.max(.68,W/660))*(i?.57*split:1)
 C.save();C.translate(mid.x,mid.y);C.rotate(Math.atan2(dy-4*(1-2*p)*h,dx));C.scale(z,z)
 radiance(C,-8,4,65,design.color[2],.44);pixelBolt(C,design,p);C.restore()
 C.save();C.translate(mid.x,mid.y+24);C.scale(1,.32);radiance(C,0,0,70,design.color[2],.29);C.restore()
 }else if(design.index!==3)drawCue(C,design,origin,end,local,Math.min(1,W/590))
 }else if(k===9)paintPixel`)
edit('else if(p>0&&p<1)missile(type,origin.x+dx*p,origin.y+dy*p-h*4*p*(1-p),Math.atan2(dy-4*h*(1-2*p),dx),p)','')
edit('C.save();C.translate(end.x,end.y);C.globalAlpha=1-f;C.lineWidth=2',`radiance(C,end.x,end.y,69,design.color[3],.42*(1-f))
 C.save();C.translate(end.x,end.y);C.globalAlpha=1-f;C.lineWidth=2`)
edit('firstMsg=apply(k,e,true);','if(!skip&&!finish)sound.cue(design.main,"hit");firstMsg=apply(k,e,true);')
edit('const u=U(e),msg=apply(k,e);',`if(!skip&&!finish){if(i===0)sound.cue(design.main,'hit');traces.push({e,ink:design.color[2],start:performance.now()})}
 const u=U(e),msg=apply(k,e);`)
edit('let anim=null',`const traces=[]
let anim=null`)
edit("if(anim)anim()",`for(let i=traces.length-1;i>=0;i--){
 const {e,start,ink}=traces[i],v=(now-start)/920
 if(v>=1||!alive(e)||light||finish){traces.splice(i,1);continue}
 const p=loc(e);C.save();C.globalAlpha=.55*(1-v);C.translate(p.x,p.y);C.scale(1,.33)
 radiance(C,0,0,38,ink,.5);C.strokeStyle=ink
 for(let j=0;j<6;j++){C.rotate(1.047);C.beginPath();C.moveTo(3,0);C.lineTo(12,j%2?5:-5);C.lineTo(24+j,0);C.stroke()}
 C.restore()
 }
 if(anim)anim()`)
edit('for(const {k,owner} of fields.values()){\n if(!seen.has(k)){weather(k,time,fields.size>1?.59:1);seen.add(k)}',`const ordered=[...fields.values()].sort((a,b)=>[4,11,3].indexOf(a.k)-[4,11,3].indexOf(b.k))
 for(const {k,owner} of ordered){
 if(!seen.has(k)&&seen.size<2){weather(k,time,seen.size?.42:.91,seen.size===0);seen.add(k)}`)
edit('function weather(k,time,amount)','function weather(k,time,amount,skyOn)')
edit('C.fillStyle=sky;C.fillRect(0,0,W,H)','')
edit("B.append(strip)","B.append(strip);const tintLayer=document.createElement('div');tintLayer.style.cssText='position:absolute;inset:0;pointer-events:none;transition:background .3s';bg.querySelector('svg').before(tintLayer)")
edit("strip.replaceChildren()",`strip.replaceChildren()
 const active=[...fields.values()].map(r=>r.k)
 tintLayer.style.background=active.length?'linear-gradient('+(active.includes(4)?'#280e55dc':active.includes(11)?'#cc803e53':'#54baff75')+',transparent 73%)':'none'`)
edit('const [tier,c,chain,rule]=ranks[k],seal=',"if(!skip&&!finish)sound.cue(scores[k].main,'realm');const [tier,c,chain,rule]=ranks[k],seal=")
edit("const arrows=document.createElement('div')",`const voice=document.createElement('button');voice.textContent='音效关'
 voice.onclick=()=>{voice.textContent=sound.toggle()?'音效开':'音效关'}
 document.querySelector('body>header').append(voice)
 document.addEventListener('visibilitychange',()=>{if(document.hidden)sound.clear()})
 window.addEventListener('pagehide',()=>sound.close())
 const arrows=document.createElement('div')`)
edit("if(key==='pause'){","if(key==='pause'){sound.clear();")
edit("if(key==='finish'){","if(key==='finish'){sound.clear();")
edit("b.onclick=()=>inspect(e,true);rail.append(b)",`b.title=U(e).name;b.setAttribute('aria-label',U(e).name)
 const head=document.createElement('canvas');head.width=head.height=24
 const sp=U(e).sp;head.getContext('2d').drawImage(sp,4,0,24,Math.min(24,sp.height),0,0,24,24)
 head.style.cssText='image-rendering:pixelated;vertical-align:middle;width:'+(i?19:25)+'px'
 b.replaceChildren(head);if(!i)b.append(U(e).name)
 b.onclick=()=>inspect(e,true);rail.append(b)`)
edit("blank.textContent=over?tip:busy?tip:state.sel!=null?'':stats(view)",`blank.textContent=over?tip:busy?tip:state.sel!=null?'':U(view).hp+'/'+U(view).max
 if(waitInput&&state.sel==null&&!over)for(const [key,icon] of Object.entries({guard:'◈',slab:'⬡',armor:'⬢',regen:'✚',burn:'♨',frost:'❄',ice:'❄',weak:'↓',fracture:'⟠',mark:'☾',quake:'✦',echo:'◉'})){
 const u=U(view);if(u[key])add(icon+' '+statusList[key].split('｜')[0]+u[key],()=>inspect(view),['guard','armor','slab','regen'].includes(key)?'friend':'foe')
 }`)
edit("const atlas=new Map()",`const atlas=new Map(),lru=new Map()
let pixelsUsed=0`)
edit("const rec=atlas.get(id)",`const rec=atlas.get(id),key=id+':'+i
 lru.delete(key);lru.set(key,[rec,i,w*h])`)
edit("rec.frames[i]=page","rec.frames[i]=page;pixelsUsed+=w*h;while(pixelsUsed>3800000){const old=lru.keys().next().value,[job,f,size]=lru.get(old);lru.delete(old);job.frames[f]=null;pixelsUsed-=size}")

edit("light=false,elapsed=0","light=matchMedia('(prefers-reduced-motion: reduce)').matches,elapsed=0")
edit("cmd('prep').textContent=", "cmd('visuals').textContent=light?'特效 · 精简':'特效 · 标准';cmd('prep').textContent=")
js=js.replace(/function missile\(k,x,y,dir,p\)[\s\S]*?\nconst traces=/,'const traces=')
new vm.Script(js);
fs.writeFileSync(new URL('../'+prefix+'五相交锋.html',import.meta.url),html.slice(0,at).replace('霜冠与日蚀 · 位格演练','五相交锋 · 战斗表现验收')+js+'</script></body></html>');

