import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import engine from '../src/combat-v7.js';
import {sampleCards,sampleUnit} from './battle_fixture.mjs';
import './test_battle_neighbors.mjs';

const html=fs.readFileSync(new URL('../outputs/星纹技能牌交互试演·'+(process.argv.includes('--world')?'天穹降临':process.argv.includes('--art')?'星辉交响':'实战规则')+'.html',import.meta.url),'utf8');
const cards=sampleCards(JSON.parse(html.split('id="star-card-data"')[1].replace(/^[^>]*>/,'').split('</script>')[0]));
const roles=vm.runInNewContext(html.slice(html.lastIndexOf('const roles=['),html.lastIndexOf('all.forEach((e,i)=>{\n const [job,'))+';roles');
const roster=Array.from(roles,([job,weapon,coat,charm,book,power,def],i)=>sampleUnit({name:'n'+i,weapon,coat,charm,book,power,def},i,cards));
const embedded=vm.runInNewContext(html.slice(html.indexOf('const V7=(()=>{const mods='),html.indexOf('// Only the standalone rehearsal'))+';V7');
for(const c of cards.slice(0,12)){
 const r=engine.resolveCardEffect(c);
 assert.equal(r.valid,true,c.name);
 assert.equal(r.effectChain.length,c.elements.length-1);
}
for(const size of [6,9])for(const open of ['auto','field','both']){
 function run(C){
    const b=C.createBattle({seed:'ring1543',allies:roster.slice(0,6),enemies:roster.slice(6,6+size)});
    const f=C.currentFighter(b);
    assert.equal(f.id,'unit-0');assert.equal(b.order.length,size+6);
    if(open==='field')assert.ok(C.playCard(b,f,cards[3]).ok);
    if(open==='both'){
       const before=f.mp.cur;
       assert.ok(C.playCard(b,f,cards[1]).ok);
       assert.equal(b.activeId,f.id);
       assert.equal(C.playCard(b,f,cards[1]).ok,false);
       assert.equal(f.mp.cur,before-cards[1].cost.mp);
       assert.ok(C.playCard(b,f,cards[12],['unit-1']).ok);
       assert.notEqual(b.activeId,f.id);
    }
    for(let i=0;i<500&&!b.over;i++)assert.equal(C.autoAct(b).ok,true);
    assert.equal(b.over,true);
    return [b.round,b.outcome,b.events,C.allFighters(b).map(x=>[x.hp.cur,x.mp.cur,x.sp.cur])];
 }
 const expected=run(engine),actual=run(embedded);
 assert.ok(JSON.stringify(expected)===JSON.stringify(actual),'预览与正式引擎不一致');
 console.log(size,open,expected[0],expected[1],expected[2].length,'事件一致');
}
