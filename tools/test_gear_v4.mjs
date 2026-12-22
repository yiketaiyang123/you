import assert from 'node:assert/strict';
import {resolveElements} from '../src/element_resolver.js';
import {createBattle,cardsOf,playCard} from '../src/combat-v7.js';
import {gearDetail,itemGear} from '../ui/gear_detail.js';
import {gearData} from '../src/gear_data.js';

const keys='火风土水冥';
const elements=(s,level=1)=>[...s].map(key=>({key,level}));
const resolve=(s,level=1)=>resolveElements({carrier:'weapon',elements:elements(s,level)});
let count=0,variants=0;
const ids=new Set();
function check(prefix='',index=0){
    if(prefix.length>=2){
        const r=resolve(prefix),last=r.effectChain.at(-1),max=resolve(prefix,6).effectChain.at(-1);
        count++;
        assert.equal(r.effectChain.length,prefix.length-1);
        assert.equal(r.rank,null);
        assert.ok(!r.domain?.eligible);
        if(last.options.length)variants++;
        assert.ok(gearDetail(r,String,true).includes(last.name));
        for(const [i,p] of last.parts.entries()){
            ids.add(p.id);
            assert.equal(max.parts[i].value,p.value*2);
            assert.ok(!/[{}]|undefined|NaN/.test(p.text));
        }
    }
    if(prefix.length<6)for(let i=index;i<5;i++)check(prefix+keys[i],i);
}
check();
assert.deepEqual([count,variants,ids.size],[456,281,60]);
assert.equal(resolve('火风火水').effectChain.at(-1).name,'红帆快艇');
assert.equal(resolve('火水火风').effectChain.at(-1).name,'红帆快艇');
assert.equal(resolve('火水火风').effectChain[1].name,'黄铜冷凝管');
assert.equal(resolve('火水水风').effectChain.at(-1).name,'沸腾的烧瓶');
assert.match(itemGear({slot:'armor',quality:'稀有',fields:{元素:'Ⅱ土 Ⅱ土 Ⅱ水'}},String),/末槽/);
assert.throws(()=>resolveElements({carrier:'armor',rarity:'稀有',elements:elements('土土水')}),/槽位/);
const unit={attrs:{str:1,agi:1,con:1,int:1,spi:1},hp:{cur:100000,max:100000},mp:{cur:100,max:100},sp:{cur:100,max:100},def:0,eva:0};
function fight(eq,pair,pre=()=>{},fn='伤害'){
    const skill={name:'测试',kind:fn==='伤害'?'atk':'act',power:100,target:'单体敌方',coreFunction:fn,elements:elements(pair),dmgType:'灼热'};
    const equip=eq?[{name:'测试武器',slot:'weapon',elements:elements(eq)}]:[];
    const st=createBattle({seed:'gear',allies:[{...unit,id:'hero',name:'骑士',attrs:{...unit.attrs,agi:999},hit:1000,equip,skills:[skill]}],
        enemies:[1,2].map(i=>({...unit,id:'e'+i,name:'敌'+i}))});
    const a=st.allies[0],v=st.enemies[0];
    pre(a,v);
    const c=cardsOf(a).find(c=>c.name==='测试');
    assert.ok(c?.resolvedEffect?.valid);
    assert.ok(playCard(st,a,c,['e1']).ok);
    return {a,v,st,procs:st.events.filter(e=>e.kind==='gear').map(e=>e.name)};
}
const fire={id:'elem-burn',sign:'neg',turns:2,dotFlat:100,name:'灼烧'};
const prime=(_,v)=>v.status.push({...fire});
const spread=fight('火风火水','火风',prime);
assert.ok(spread.procs.includes('红帆快艇'));
assert.equal(spread.a.gearNext.options[0].key,'水');
assert.ok(spread.st.enemies[1].status.some(s=>s.id==='elem-burn'));
// 接续跨存档可用，技能本身没有护盾，圣泉在无负面时提供护盾。
const restored=JSON.parse(JSON.stringify(spread.st));
const owner=restored.allies[0];
const cure={name:'急救',kind:'act',target:'自身',elements:elements('水水'),tags:['智力','自身','核心功能：治疗']};
owner.skills.push(cure);
assert.ok(playCard(restored,owner,cardsOf(owner).find(c=>c.name==='急救'),[owner.id]).ok);
assert.equal(owner.shield,4000);
assert.equal(owner.gearNext,null);
assert.ok(restored.events.some(e=>e.kind==='gear'&&e.name==='圣泉'));
const heat=fight('火水火水火水','火风',(_,v)=>v.status.push({...fire},{id:'elem-chill',stacks:1,turns:2}));
assert.ok(heat.procs.includes('破裂的压力阀'));
assert.equal(heat.st.enemies[1].hp.cur,99915);
assert.ok(!heat.v.status.some(s=>s.id==='elem-chill'));
const pure=fight('火火火火火火','火火火',prime);
assert.equal(pure.procs.filter(n=>n==='最后的火刑台').length,1);
assert.equal(pure.procs.filter(n=>n==='夜巡火把').length,1);
const drain=fight('冥冥冥','冥冥',a=>a.sp.cur=0);
assert.ok(drain.v.sp.cur<100&&drain.a.sp.cur>0);
const hit=r=>r.st.events.find(e=>e.kind==='hit').parts.base;
assert.ok(hit(fight('火火','火风'))>hit(fight('','火风')));
for(const pair of Object.keys(gearData.motifs)){
    for(const fn of ['伤害','控制','减益'])fight(pair.repeat(3),pair,prime,fn);
}
console.log('装备 v4 · 456 组合 / 281 接续组合 / 60 器技 · 实战验证通过');
