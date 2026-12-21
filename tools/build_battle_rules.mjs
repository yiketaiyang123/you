import fs from 'node:fs';
import {slots} from '../ui/battle_positions.js';
import vm from 'node:vm';
const path=s=>new URL('../'+s,import.meta.url);
const read=s=>fs.readFileSync(path(s),'utf8').replace(/\r/g,'');
const name='outputs/星纹技能牌交互试演·';
let html=read(name+'五相交锋.html');
const at=html.lastIndexOf('<script>')+8;
let js=html.slice(at,html.lastIndexOf('</script>'));
function cut(a,b,s=''){
 const x=js.lastIndexOf(a),y=js.indexOf(b,x+a.length);
 if(x<0||y<0)throw Error(a+' .. '+b);
 js=js.slice(0,x)+s+'\n'+js.slice(y);
}
function sub(a,b){
 const x=js.lastIndexOf(a);if(x<0)throw Error(a);
 js=js.slice(0,x)+b+js.slice(x+a.length);
}
// Bundle the exact local ES modules as closures for offline file:// use.
const modules=['core_numbers','lexicon_data','element_combinations','element_data','resolved_effect','element_effects','element_resolver','realm_rules','combat-v7'];
let bundle='const V7=(()=>{const mods={};\n';
for(const id of modules){
 const names=new Set();
 const src=read('src/'+id+'.js').replace(/^(import|export)\s*\{([^}]+)\}\s*from '\.\/(.+?)\.js';/gm,(_,op,list,dep)=>{
  if(op==='export')list.split(',').map(x=>x.trim()).filter(Boolean).forEach(x=>names.add(x));
  return 'const {'+list.replace(/ as /g,':')+'}=mods["'+dep+'"];';
 }).replace(/^export (function|const|class|let) (\w+)/gm,(_,kind,key)=>{names.add(key);return kind+' '+key})
 .replace(/^export default /gm,'const defaultExport=')
 .replace(/^export \{([^}]+)\};/gm,(_,list)=>{list.split(',').map(x=>x.trim()).forEach(x=>names.add(x));return ''});
 bundle+='mods["'+id+'"]=(()=>{\n'+src+'\nreturn {'+[...names].join(',')+'}})();\n';
}
bundle+='return mods["combat-v7"]})();\n';
vm.runInNewContext(bundle);
sub('const S=state.stage,',bundle+read('tools/battle_fixture.mjs').replace(/^export /gm,'')+'\nconst S=state.stage,');
cut('support=k=>k===2','log=[],cmd=',"support=k=>k===2||k===12,single=k=>[6,7,8,13,15].includes(k),");
cut('const cd=[0,0,2','const count=');
cut('const limits=k=>','const st=document.createElement');
cut('const desc=[','function status()');
cut(' if(waitInput&&state.sel==null&&!over)for(const [key,icon]',' blank.hidden=',` if(waitInput&&state.sel==null&&!over){
  const f=unit(actor);blank.textContent='生命 '+f.hp.cur+' / '+f.hp.max+'　MP '+f.mp.cur+'　SP '+f.sp.cur;
  for(const label of badges(actor))add(label,()=>inspect(actor));
 }`);
cut('function hand(){','let returnTo=',read('tools/battle_rules_picker.js')+read('tools/battle_rules_preview.js'));
cut('const ranks={','const isRank=',`const ranks={
3:['领域','#96eaff','凝霜领域','每轮累积寒意，满层后进行冻结对抗。'],
11:['法则','#ffda8a','厚岳领域 → 镇界法则','每轮为友方提供岩甲护盾。'],
4:['权柄','#d4acff','九幽领域 → 轮回法则 → 无光权柄','每轮按负面状态触发灵魂回响。']}`);
cut(' const parts=Object.keys(statusList)',' for(const r of fields.values()',` const f=unit(e);
 const parts=f.status.filter(s=>(s.sign!=='neg')===positive).map(s=>'<div>'+s.name+' · '+(s.turns<100?s.turns+' 轮':'持续')+(s.coverFrom?' · '+V7.findFighter(battle,s.coverFrom).name:'')+'</div>');
 if(positive&&f.guard)parts.push('据守');`);
cut(' <p>威力 +','  <h4>携带技能'.trimStart(),` <p>\${resources(e)}<br>攻击 \${unit(e).atk}　防御 \${unit(e).def}　命中 \${unit(e).hit}　闪避 \${unit(e).eva}<br>力 / 敏 / 体 / 智 / 精　\${['str','agi','con','int','spi'].map(key=>unit(e).attrs[key]).join(' / ')}</p>`);
sub("u.cd[k]?'冷却 '+u.cd[k]", "unit(e).cd[title(k)]>round?'冷却 '+(unit(e).cd[title(k)]-round)");
sub(".join('')\n panel.innerHTML=`<article", ".join('')+(cardAt(12,e)?'<p>援护 · 相邻队友 · 分担 30% · 2 轮</p>':'')\n panel.innerHTML=`<article");
cut('function wound(e,d','function hp(e)');
cut(' if(!support(k)){\n src.weak','const strip=document.createElement', '}');
sub('firstMsg=apply(k,e,true)','firstMsg=impactLabel(k,e,true)');
sub('msg=apply(k,e)','msg=impactLabel(k,e)');
cut('function dissolve(e){','const atlas=new Map()');
sub('bindField(k);','syncFields();');
cut('let acted=new Set()','async function settle()');
sub(' refill()','');
sub('for(const e of [...fields.keys()])dissolve(e);','fields.clear();listFields();');
cut('function queue(){',"shadow.addEventListener('click',ev=>",read('tools/battle_prefix_replay.js')+read('tools/battle_rules_turns.js'));
cut('queue();actor=view=turns.shift();','})();',`state.sel=null;syncUnits();syncFields();next();`);
cut(" if(isRank(k)&&fields.has(actor))return openStar", " state.sel=k;view=actor;", " if(blocked(k))return toast(blocked(k));");
sub('if(state.sel===k)return openStar', "if(state.sel===k&&k>=12)return cancel();if(state.sel===k)return openStar");
sub("if(target.dataset.starCard!=null)openStar","if(target.dataset.starCard!=null&&+target.dataset.starCard<12)openStar");
sub("if(!legal(state.sel).includes(e))return inspect(e)\n play(state.sel,e)","battleTarget(state.sel,e)");
sub('const k=state.sel,c=CARDS[k]',"const k=state.sel,c=CARDS[k]||(k>=12?{title:title(k)}:null)");
sub("if(q('#more'))q('#more').onclick=", "if(k>=12)q('#more')?.remove();else if(q('#more'))q('#more').onclick=");
sub("isRank(k)?'点展开或施法者本人'", "k===14?'点自己据守':isRank(k)?'点展开或施法者本人'");
sub("'点选主目标 · 命中前排全体'","'前排三名 · 点任一确认'");
cut(' const friend=A.includes(el),allowed=friend?', ' if(!friend){el.querySelector',` const friend=A.includes(el);
 const allowed=state.v7Allowed?.(el)??false;
 el.classList.toggle('star-targetable',allowed);`);
sub('const healing=!!CARDS[state.sel]?.use.ally;','');
sub("if(isRank(state.sel))add", "if(state.sel===14)add('确认据守',()=>choose(actor),'friend');else if(isRank(state.sel))add");
sub("hand();renderDock();pool.scrollLeft=x",`hand();renderDock();
 for(const k of [16,12,13,14,15])if(group(k)===state.tab&&cardAt(k))pool.insertAdjacentHTML('beforeend',quickFace(k));
 controls();pool.scrollLeft=x`);
cut(" qa('#dockPool button').forEach(b=>{b.disabled=busy", " qa('#dockTabs button').forEach",` qa('#dockPool button').forEach(b=>{b.disabled=busy||over||auto;const why=blocked(+b.dataset.starCard);if(why&&!busy){b.classList.add('cool');b.dataset.cd=why.replace('本回合该槽已用','已用')}})`);
sub("shadow.append(st)",`st.textContent+='#v7-root .quick{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;border:1px solid #ac8d53;border-radius:13px;background:radial-gradient(#353046,#14151e);color:#ffe7ad;font:19px serif}#v7-root .quick small{font-size:12px;color:#cbc4ab}#v7-root .quick[aria-pressed=true]{box-shadow:inset 0 0 0 3px #fed283}';
 shadow.append(st)`);
cut("+(isRank(index)?'<h2>'","$('#starSideBody').scrollTop",'+card.detailHtml;');
sub("el.innerHTML = CARDS[state.sel].briefHtml;", "el.innerHTML = CARDS[state.sel]?.briefHtml || '';");
sub(".quick{display:flex;",".quick{height:146px;min-width:96px;display:flex;");
sub('S.focus(S.front().indexOf(actor))','S.focus(foes().indexOf(actor))');
if(js.includes('S.front().indexOf(actor)') || js.includes('function wound(')) throw Error('旧规则残留');
sub("for(const k of [16,12,13,14,15])if(group(k)===state.tab&&cardAt(k))pool.insertAdjacentHTML('beforeend'", "for(const k of [16,12,13,14,15])if(group(k)===state.tab&&cardAt(k))pool.insertAdjacentHTML(k===16?'afterbegin':'beforeend'");
sub("const [tier,c,chain,rule]=ranks[k],seal=skip||finish?", "const [tier,c,chain,rule]=ranks[k],seal=skip||finish||k===16?");
sub("if(!seen.has(k)&&seen.size<2)", "if(k!==16&&!seen.has(k)&&seen.size<2)");
sub("const active=[...fields.values()].map(r=>r.k)", "const active=[...fields.values()].map(r=>r.k).filter(k=>k!==16)");
sub("ranks[fields.get(e).k][3]", "ranks[fields.get(e).k][3]+'<br>'+Object.values(matchV7.auras.find(a=>a.ownerId===unit(e).id)?.choice||{}).map(o=>o.name).join(' · ')");
sub("C.stroke(symbols[k]);C.fill(symbols[k])","C.stroke(symbols[k]||symbols[3]);C.fill(symbols[k]||symbols[3])");
sub("if(k===3){\n glyph(k,rad", "if(k===16){for(let i=0;i<=rankNames.indexOf(tier);i++)glyph(k,rad*(1+i*.19),t*(i%2?-1:1));glow(0,0,rad,c,.62)}else if(k===3){\n glyph(k,rad");
// Keep world slots and targeting in sync after displacement.
sub("const living=()=>E.filter((el,i)=>state.enemies[i].hp>0);","const living=()=>E.filter((el,i)=>state.enemies[i].hp>0).sort(state.standing);");
sub("const front=()=>E.filter((el,i)=>state.enemies[i].hp>0).slice(0,3);","const front=()=>living().slice(0,3);");
sub("A.filter((e,i)=>party[i].hp>0).indexOf(el)","A.filter((e,i)=>party[i].hp>0).sort(state.standing).indexOf(el)");
sub("allies=()=>A.filter(alive),foes=()=>E.filter(alive)","allies=()=>A.filter(alive).sort(state.standing),foes=()=>E.filter(alive).sort(state.standing)");
sub("front=e=>side(e).filter(alive).slice(0,3)","front=e=>side(e).filter(alive).sort(state.standing).slice(0,3)");
// Keep the rules reference build reproducible. --art only replaces visual cues.
const worldArt=process.argv.includes('--world');
const art=worldArt||process.argv.includes('--art');
if(art){
 sub("'+title(k)+'</strong><small>", "'+title(k).replace(' · 试演','')+'</strong><small>");
 sub(" shadow.append(st)", " st.textContent+='#v7-root .quick{gap:6px;padding:6px 3px;overflow:hidden}#v7-root .quick strong{font:700 15px serif;white-space:nowrap;text-align:center}#v7-root .quick small{font-size:11px}#v7-root .quick svg{flex:none}';shadow.append(st)");
 sub('const atlas=new Map()',read('tools/battle_atelier.js')+'\nconst atlas=new Map()');
 sub('"><strong>\'+title(k)', '">\'+atelier.medallion(k)+\'<strong>\'+title(k)');
 cut('function sustain(){','async function crown(k){','function sustain(){atelier.scene()}');
 cut(' const rise=clamp(t/.32)',' await tween(k===3?2210:', ' atelier.ascend(k,src,t)\n }');
 sub('k===3?2210:k===11?2380:2650','1750+atelier.degree(k)*300');
 sub("if(t<.45){C.save();C.globalAlpha=1-t/.45;C.lineWidth=2;ring(origin.x+sgn*13,origin.y,10+48*t,palette[k],1.3);C.restore()}",`if(t<.52){
   C.save();C.translate(origin.x+sgn*16,origin.y);C.scale(.6,1);C.globalAlpha=Math.sin(pi*t/.52);
   atelier.seal(design.main,Math.min(45,W*.067)*clamp(t/.18),sgn*t*2,2);C.restore()
 }`);
 cut(' const local=clamp((t-.04*i)', ' const f=clamp((t-(k===7',` if(k===10){
   atelier.shot('火',['土'],{x:end.x+65,y:-55},end,p,1.2,0)
 }else if(k===2){
   atelier.shot('水',['土'],origin,end,p,.56,32)
 }else{
   const split=clamp((p-.45)/.55),hub=center(es[0]);
   const dest={x:hub.x+(end.x-hub.x)*split,y:hub.y+(end.y-hub.y)*split};
   if(!i||split)atelier.shot(design.main,design.aux,origin,dest,p,i?.62*split:1.09,40+(h-40)*split)
 }
 }else if(k===9&&p>0&&p<1){
   C.save();C.translate(end.x,end.y+16);C.scale(1,.36);C.globalAlpha=p;
   atelier.seal('土',40*p,t,1,false);C.restore()
 }else if(k>=6&&k<=8)special(k,t,origin,end,e,i,src,sgn)
 if(k===7&&firstMsg&&t<.63&&u.hp)atelier.hit('火',end,(t-.45)/.18,.64);
 if(!hits.has(e))return
`);
 cut(" const slash=(at,angle,hue)=>"," if(k===8&&t>.57)",` if(k===7)atelier.cutBlade('风',(t-.35)/.22,-.99)
 atelier.cutBlade(scores[k].main,(t-.52)/.26,k===7?.25:-.7)`);
 cut(" radiance(C,end.x,end.y,69,design", " u.sp.style.translate=(support(k)",` if(hits.get(e)!=='失手')atelier.hit(design.main,end,f,1,k===2?'愈':'')
 const n=Math.sin(pi*f)`);
 cut("     const label=played===15?", "     anim=null;",`     let landed=false;
     await tween(played<0?210:played===15?1230:780,t=>{
       if(t>=.64&&!landed&&(played===15||played===13)){impactLabel(played,target);landed=true}
       anim=()=>{
         if(played<0)return;
         const a=center(actor),b=center(target);
         if(played===15){
           if(t<.4){C.save();C.translate(a.x,a.y);C.globalAlpha=Math.sin(t*pi/.4);atelier.seal('水',34,t*3,2);C.restore()}
           atelier.shot('风',['水'],a,b,(t-.14)/.5,1.16,49)
         }else if(played===13){C.save();C.translate(b.x,b.y);atelier.cutBlade('风',(t-.47)/.4,-.81);C.restore()}
         else if(t<.65&&played===12)atelier.shot('土',[],a,b,t/.65,.45,26);
         if(!packet.some(v=>v.kind==='miss'))atelier.hit(played===15?'水':style.main,b,(t-.64)/.36,.85,played===12||played===14?'盾':'')
       }
     });
`);
 cut('       const b=center(e),r=12+t*24;', '     };\n   });\n   anim=null;',`       const b=center(e),originCard=cardAt(indexOfCard(ev.skill)),elements=ev.elements?.length?ev.elements:originCard?.resolvedEffect?.elements;
       const q=from?(elements?.at(-1)?.key||'水'):score({elements:elements||[],name:ev.name||ev.skill}).main;
       if(from)atelier.shot(q,['风'],center(from),b,t/.45,.46,18);
       else if(t<.45){C.save();C.translate(b.x,b.y);C.globalAlpha=Math.sin(t*pi/.45)*.79;atelier.seal(q,14+22*t,t*1.3);C.restore()}
       atelier.hit(q,b,(t-.45)/.55,.67,amount>0?'愈':/盾|护|招架/.test(ev.name)?'盾':'');
      }
`);
 sub('ev.hop?300:Math.max(145,Math.min(350,1350/beats.length))','ev.hop?480:Math.max(230,Math.min(460,1650/beats.length))');
}

if(worldArt){
 sub("atelier.hit(q,b,(t-.45)/.55,.67,", "C.save();C.globalAlpha=points.size>3?.48:.86;atelier.hit(q,b,(t-.45)/.55,points.size>3?.36:.58,");
 sub("test(ev.name)?'盾':'');", "test(ev.name)?'盾':'');C.restore();");
 sub("C.globalAlpha=Math.sin(t*pi/.45)*.79;", "C.globalAlpha=Math.sin(t*pi/.45)*(points.size>3?.28:.64);");
 const sheets={};
 for(const [q,name] of Object.entries({火:'fireball',水:'ice-lance'})){
   const file='tools/field_fx/'+name;
   sheets[q]={...JSON.parse(read(file+'.json')).meta.pixelfx,url:'data:image/png;base64,'+fs.readFileSync(path(file+'.png')).toString('base64')};
 }
 const src=read('ui/battle_terrain.js').replace('export function','function')+'\nconst realmStage=createTerrain({bg,S,C,atelier,BAKED_FX:'+JSON.stringify(sheets)+',alive,fields,loc,radiance,viewport:()=>({W,H,light,over})});';

 cut('const anchors=Object.freeze([[285', '.map(([a,r])=>Object.freeze', 'const anchors=Object.freeze('+JSON.stringify(slots));
 sub('const atlas=new Map()',src+'\nconst atlas=new Map()');
 sub('function sustain(){atelier.scene()}','function sustain(){realmStage.draw(performance.now())}');
 sub('let p=loc(e);return {...p,y:p.y-', 'let p=realmStage.fly.get(e)||loc(e);return {...p,y:p.y-');
 sub('atelier.ascend(k,src,t)','realmStage.cast(k,src,t)');
 sub('t=v;seal?.update(t);if(!bound', 't=v;realmStage.rise(k,src,t);seal?.update(t);if(!bound');
 sub('1750+atelier.degree(k)*300','2300+atelier.degree(k)*430');
 sub("S.travel({...S.pose(),zoom:.94},1150)","S.travel({...S.pose(),zoom:.89,lift:.035},1360)");
 sub('layer.width=W*2;layer.height=H*2;ctx.scale(2,2)',"layer.width=Math.ceil(W*.68);layer.height=Math.ceil(H*.68);layer.style.imageRendering='pixelated'");
 sub('C.setTransform(2,0,0,2,0,0);C.clearRect(0,0,W,H);C.textAlign=',"C.setTransform(layer.width/W,0,0,layer.height/H,0,0);C.clearRect(0,0,W,H);C.textAlign=");
 sub('function core(k,t){',"function core(k,t){if(realmStage.stamp(k,t,k==='火'?1.98:1.44))return;");
 sub('function hit(k,b,t,size=1,mode=\'\'){',`function hit(k,b,t,size=1,mode=''){
    if(t>0&&t<1&&size>.8){
     const id=mode==='盾'?'holy/divine-shield':k==='土'?'nature/earth-spike':k==='水'?'ice/frost-nova':'impacts/hit-spark';
     const ground=k==='土'||k==='水';
     if(mode!=='愈')paintPixel(id,ground?.08+t*.47:t,b.x,b.y+14,Math.min(1.1,W/630)*(ground?.55:.93));
     if(ground&&!mode)return
    }`);
 cut(' if(k===7)atelier.cutBlade',' if(k===8&&t>.57)',` if(k===7)paintPixel('melee/double-slash',(t-.35)/.66,-77,34,1.26);
 else if(k===6)paintPixel('melee/sword-slash',(t-.526)/.53,-80,36,1.42);
 else atelier.cutBlade(scores[k].main,(t-.52)/.26,-.7)`);
 sub("if(!skip&&!finish)sound.cue(scores[k].main,'realm')","if(!skip&&!finish)sound.cue(atelier.school(k),'realm')");
 sub("let t=0,bound=false","let t=0,bound=false");
 sub("const [tier,c,chain,rule]=ranks[k],seal=skip||finish||k===16?null:S.lightSeal(CARDS[k])","const [tier,c,chain,rule]=ranks[k],seal=null");
 sub("layer.style.cssText='position:absolute;", "layer.style.cssText='position:absolute;");
 js+='\n/* PixelFX sprite sheets\n'+read('tools/field_fx/LICENSE')+'\n'+read('tools/field_fx/NOTICE.md')+'*/\n';
}

new vm.Script(js);
fs.writeFileSync(path(name+(worldArt?'天穹降临':art?'星辉交响':'实战规则')+'.html'),html.slice(0,at).replace('五相交锋 · 战斗表现验收',worldArt?'天穹降临 · 战场试演':art?'星辉交响 · 战斗试演':'实战规则 · 双槽演练')+js+'</script></body></html>');

