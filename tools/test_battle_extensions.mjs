import assert from 'node:assert/strict';
import C,{normalizeTarget} from '../src/combat-v7.js';
import {resolveElements} from '../src/element_resolver.js';
function battle(skills=[],count=4){
 const u={level:10,hp:{max:100000},attrs:{str:30,agi:5,con:16,int:40,spi:22},hit:60};
 return C.createBattle({seed:'branch',allies:[{...u,id:'a',name:'A',skills,attrs:{...u.attrs,agi:90}},{...u,id:'b',name:'B'}],
 enemies:Array.from({length:count},(_,i)=>({...u,id:'e'+i,name:'E'+i,pos:i+1}))});
}
function cast(b,c,id){const res=C.playCard(b,b.activeId,c,id?[id]:[]);assert.ok(res.ok,res.reason);return res}
assert.ok(C.actionAffix({effectText:'基础词条：［Ⅰ治疗］\n基础词条：［Ⅱ预攻］'}).error);
assert.equal(C.actionAffix({fields:{效果:'基础词条：［Ⅲ治疗］'}}).value,12);
assert.equal(normalizeTarget({target:'twoAllies'}),'twoAllies');
const strike={kind:'atk',name:'刀',target:'enemy',power:150};
for(const [key,values] of Object.entries(C.ACTION_VALUES)){
 for(let lv=1;lv<=6;lv++){
  const b=battle(),[a,t]=b.allies;
  t.hp.cur=30000;
  const friendly=['治疗','援护'].includes(key);
  const c={name:'A'+key,kind:'act',target:friendly?'ally':'self',effectText:'基础词条：［'+' ⅠⅡⅢⅣⅤⅥ'[lv]+key+'］'};
  cast(b,c,friendly?'b':'a');
  assert.equal(a.slots.attack,false);assert.equal(a.slots.action,true);
  const v=values[lv-1];
  if(key==='治疗')assert.equal(t.hp.cur,30000+1000*v);
  if(key==='迅捷')assert.equal(C.statMods(a).init,v);
  if(key==='预攻'){
   const copy=battle();cast(copy,strike,'e0');cast(b,strike,'e0');
   assert.ok(Math.abs((100000-b.enemies[0].hp.cur)-(100000-copy.enemies[0].hp.cur)*(1+v/100))<2);
   assert.ok(!a.status.some(s=>s.preAttack));
  }
  if(key==='援护'||key==='招架'){
   b.activeId='e0';cast(b,strike,key==='援护'?'b':'a');
   if(key==='援护'){assert.ok(a.hp.cur<100000);assert.ok(t.hp.cur<30000)}
   else {assert.ok(!a.status.some(s=>s.parry));assert.ok(b.lines.some(x=>x.includes('招架减伤')))}
  }
 }
}
assert.throws(()=>resolveElements({elements:'Ⅱ风 Ⅲ水',quality:'优良'}),/品质上限/);
const over={...strike,quality:'优良',elements:'Ⅱ风 Ⅲ水',resolvedEffect:resolveElements({elements:'Ⅱ风 Ⅲ水',carrier:'attack',coreFunction:'伤害'})};
assert.equal(C.playCard(battle(),'a',over,['e0']).ok,false);
{
 const b=battle();b.enemies[1].alive=false;b.enemies[1].hp.cur=0;
 cast(b,{...strike,quality:'优良',elements:'Ⅱ风 Ⅱ水'},'e0');
 const hops=b.events.filter(e=>e.source==='bounce');
 assert.deepEqual(hops.map(e=>[e.fromId,e.targetId]),[['e0','e2'],['e2','e3']]);
 assert.equal(-hops[1].value,Math.round(-hops[0].value*.8));
}
{
 const b=battle();b.enemies[0].hp.cur=1;
 cast(b,{...strike,quality:'稀有',elements:'Ⅲ火 Ⅲ风 Ⅲ水'},'e0');
 assert.ok(!b.events.some(e=>e.kind==='prefix-start'));
}
let total=0;
for(const key of '火风土水冥')for(const n of [4,5,6]){
 const c={name:'位格',kind:'act',target:'self',elements:Array.from({length:n},()=>({key,level:n})),rank:['领域','法则','权柄'][n-4],coreFunction:'风土'.includes(key)?'增益':'减益'};
 const opts=C.resolveCardEffect(c).domain.options;
 assert.equal(Object.keys(opts).length,n-3);
 for(let i=0;i<3**(n-3);i++){
  const b=battle([c]),a=b.allies[0],choices={};
  Object.keys(opts).forEach((k,j)=>choices[k]=opts[k][Math.floor(i/3**j)%3].name);
  assert.ok(C.chooseRealm(b,a,c.name,choices));
  const card=C.cardsOf(a)[0];
  cast(b,card);
  assert.equal(C.chooseRealm(b,a,c.name,choices),false);
  const aura=JSON.parse(JSON.stringify(b.auras[0]));
  for(const [k,name] of Object.entries(choices))assert.equal(aura.choice[k].name,name);
  cast(b,{...strike,quality:'稀有',elements:'Ⅲ火 Ⅲ火 Ⅲ火'},'e0');
  for(let j=0;j<26&&!b.over;j++)assert.equal(C.autoAct(b).ok,true);
  assert.ok(C.allFighters(b).every(f=>Number.isFinite(f.hp.cur)&&f.hp.cur>=0));
  C.finish(b,'测试');assert.ok(!b.auras.length);
  total++;
 }
}
console.log('5×6 基础词条、越级缓存、跳空弹射、致死中断、'+total+' 组位格选择与自动流程通过');

