import assert from 'node:assert/strict';
import {score,contactTime,drawCue,motifs,ramps} from '../ui/battle_choreography.js';
import {createCuePlayer} from '../ui/battle_cue_player.js';
const samples='炽风连斩 熔砂冲阵 重击 雷焰霜行 射线 陨石 地刺 冲击波 裂隙 诅咒 召唤 护盾 治疗 凝霜领域'.split(' ');
assert.equal(samples.length,motifs.length);
let depth=0;
const ctx=new Proxy({save(){depth++},restore(){assert.ok(--depth>=0)},createRadialGradient(){return {addColorStop(){}}}},{
    get(o,k){return o[k]??((...args)=>args.forEach(v=>{if(typeof v==='number')assert.ok(Number.isFinite(v),k)}))}
});
for(const main of Object.keys(ramps)){
    samples.forEach((name,index)=>{
        const s=score(Object.freeze({name,elements:[main],rank:index===13?'领域':''}));
        assert.equal(s.index,index,name);
        assert.equal(s.main,main);
        for(const t of [.05,.3,.63,.8,.99]){
            drawCue(ctx,s,{x:40,y:250},{x:280,y:140},t,.75);
            assert.equal(depth,0);
        }
    });
}
const mix=score({resolvedEffect:{name:'雷焰霜行',elements:[{key:'fire'},'风','水','火']}});
assert.deepEqual(mix.aux,['风','水']);
assert.equal(mix.main,'火');
assert.equal(score({name:'无光权柄'}).tier,0);
for(const [rank,name,tier] of [['领域','凝霜领域',1],['法则','镇界法则',2],['权柄','无光权柄',3]]){
    const s=score({rank,name});
    assert.equal(s.tier,tier);
    assert.equal(s.index,13);
}
assert.equal(contactTime(.62),contactTime(.635));
for(const hits of [[.63],[.45,.63]]){
    let last=0;
    for(let i=0;i<=100;i++){const t=contactTime(i/100,hits);assert.ok(t>=last&&t<=1);last=t}
    assert.ok(last>.999);
}
const player=createCuePlayer();
assert.equal(player.enabled,false);
player.toggle();
assert.equal(player.launch(null),false);
player.dispose();
assert.equal(player.enabled,false);
console.log('五相交锋通过 · 14 模板 × 5 元素、组合、位格、命中时序与释放回收');
