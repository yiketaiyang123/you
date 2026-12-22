// Independently verify the authoritative tables, runtime operations, event values and stale caches.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {DOMAINS,PROMOTIONS,ELEMENT_TO_ATTRIBUTE} from '../src/element_data.js';
import {resolveElements} from '../src/element_resolver.js';
import {createBattle,cardsOf,playCard,refreshBattleElements} from '../src/combat-v7.js';
import {ELEMENT_RULE_VERSION} from '../src/resolved_effect.js';
import {buildStarCard} from '../ui/star_card_model.js';
import {detailHtml} from '../ui/star_card_view.js';
import {score} from '../ui/battle_choreography.js';

const dir=new URL('../docs/技能元素组合表（战斗规整，技能数据与特效权威文档）/',import.meta.url);
execFileSync(process.execPath,[fileURLToPath(new URL('./gen_element_data.mjs',import.meta.url)),'--check']);
const qualities=['','普通','优良','稀有','史诗','传说','神话'];
const roman=['','Ⅰ','Ⅱ','Ⅲ','Ⅳ','Ⅴ','Ⅵ'];
const fixture=(spec,seed='authority')=>createBattle({seed,allies:[{id:'hero',name:'审计',
    attrs:{str:1000,agi:1000,con:1000,int:1000,spi:1000},hp:{cur:1e8,max:1e8},
    mp:{cur:100000,max:100000},sp:{cur:100000,max:100000},hit:1000,skills:[spec]}],
    enemies:[1,2,3].map(i=>({id:'e'+i,name:'敌'+i,attrs:{str:1,agi:1,con:1,int:1,spi:1},hp:{cur:1e8,max:1e8},eva:0,hit:0,def:0}))});
const select=(st,name)=>cardsOf(st.allies[0]).find(c=>c.name===name);

let count=0;
for(const file of readdirSync(dir).filter(f=>/^0[12356]_/.test(f))){
    for(const line of readFileSync(new URL(file,dir),'utf8').split(/\r?\n/)){
        const c=line.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(x=>x.trim());
        if(c.length!==6||!/^\d+$/.test(c[0])||!/^[火风土水冥\s]+$/.test(c[1])||!c[4].startsWith('追加 '))continue;
        const key=c[1].replace(/\s/g,''),tier=key.length,expected=Number(c[4].match(/^追加\s*(\d+)/)[1]);
        const elements=[...key].map(e=>roman[tier]+e).join(' ');
        const spec={name:'审计 '+key,quality:qualities[tier],kind:'atk',power:100,elements,
            attribute:ELEMENT_TO_ATTRIBUTE[key[0]],target:'单体敌方',coreFunction:'伤害'};
        const st=fixture(spec,key),card=select(st,spec.name),entry=card.resolvedEffect.effectChain.at(-1);
        assert.equal(entry.name,c[2],key);
        assert.equal(entry.style,c[3],key);
        assert.equal(entry.numbers.directDamage,expected,key);
        assert.equal(entry.visualDescription,c[5],key);
        const clauses=[...c[4].matchAll(/[①②③④⑤⑥⑦⑧]\s*([^：]+)：([^①②③④⑤⑥⑦⑧]*)/g)];
        assert.deepEqual(entry.ops.map(o=>o.name),clauses.map(m=>m[1].replace(/（[^）]+）/g,'')),key);
        for(const [i,m] of clauses.entries()){
            const op=entry.ops[i],text=m[2];
            if(op.dotFlat!=null)assert.equal(op.dotFlat,Number(text.match(/每回合 (\d+)/)[1]),key);
            if(op.armorPenPct!=null)assert.equal(op.armorPenPct,Number(text.match(/-(\d+)%/)[1]),key);
            if(op.amount!=null)assert.equal(op.amount,Number(text.match(/(\d+) 点/)[1]),key+' '+op.name);
            if(op.turns!=null)assert.equal(op.turns,Number(text.match(/持续 (\d+) 回合/)[1]),key);
            if(op.chill){assert.equal(op.mods.init,-Number(text.match(/-(\d+)/)[1]));assert.equal(op.chillTrigger.threshold,2);}
            if(op.op==='bounce'){assert.equal(op.maxTargets,2);assert.equal(op.decay,.8);}
        }
        assert.equal(playCard(st,st.allies[0],card,['e1']).ok,true,key);
        const event=st.events.find(e=>e.kind==='element-damage'&&e.effectId===entry.effectId&&e.source==='direct'&&e.targetId==='e1');
        assert.equal(event?.value,-expected,key+' actual direct event');
        const cue=st.events.find(e=>e.kind==='prefix-start'&&e.effectId===entry.effectId);
        assert.equal(cue?.visualDescription,c[5],key+' event visual');
        const events=st.events.filter(e=>e.effectId===entry.effectId);
        for(const op of entry.ops){
            if(op.op==='damage')assert.ok(events.some(e=>e.source==='op'&&e.name===op.name&&e.value===-op.amount),key+' '+op.name);
            if(op.op==='bounce')assert.deepEqual(events.filter(e=>e.source==='bounce').map(e=>-e.value),[op.amount,Math.max(1,Math.round(op.amount*op.decay))],key+' bounce');
            if(['status','debuff','dot','buff','control'].includes(op.op)){
                const applied=events.find(e=>e.status?.id===op.id);
                assert.ok(applied,key+' real status '+op.name);
                if(op.dotFlat!=null)assert.equal(applied.status.dotFlat,op.dotFlat,key);
                if(op.armorPenPct!=null)assert.equal(applied.status.armorPenPct,op.armorPenPct,key);
            }
            if(op.op==='resource')assert.ok(events.some(e=>e.kind==='element-resource'),key+' resource event');
        }
        count++;
    }
}
assert.equal(count,441);
for(const [el,d] of Object.entries(DOMAINS)){
    for(const [tier,rank,source] of [[4,'领域',d],[5,'法则',PROMOTIONS[el].law],[6,'权柄',PROMOTIONS[el].authority]]){
        const eff=resolveElements({elements:Array(tier).fill(roman[tier]+el).join(' '),rarity:qualities[tier],carrier:'action',coreFunction:'控制',promotion:rank});
        assert.equal(eff.domain.name,source.name);
        assert.equal(eff.domain.visualDescription,source.visualDescription);
        assert.deepEqual(eff.domain.options[rank==='领域'?'domain':rank==='法则'?'law':'authority'],source.options);
        for(let i=0;i<3;i++){
            const opts={name:source.name,kind:'act',quality:qualities[tier],elements:Array(tier).fill(roman[tier]+el).join(' '),
                attribute:ELEMENT_TO_ATTRIBUTE[el],target:'自身',coreFunction:'控制',promotion:rank,realmChosen:true,
                domainOption:d.options[i].name,
                ...(tier>=5?{lawOption:PROMOTIONS[el].law.options[i].name}:{}),
                ...(tier===6?{authorityOption:PROMOTIONS[el].authority.options[i].name}:{})};
            const battle=fixture(opts),realmCard=select(battle,opts.name);
            assert.equal(playCard(battle,battle.allies[0],realmCard,[]).ok,true,source.name);
            const aura=battle.auras.find(a=>a.elementDomain);
            assert.equal(aura.rank,rank);assert.equal(aura.visualDescription,source.visualDescription);
            assert.equal(aura.choice[rank==='领域'?'domain':rank==='法则'?'law':'authority'].name,source.options[i].name);
            assert.ok(battle.events.some(e=>e.kind==='element-domain'&&e.visualDescription===source.visualDescription));
        }
    }
}
// Mobile reproduction: two cold prefixes must apply real slow, not merely increase the counter.
const spec={name:'岚岳咒',quality:'稀有',kind:'atk',elements:'Ⅲ土 Ⅲ水 Ⅱ火',attribute:'体质',target:'单体敌方',coreFunction:'伤害',power:392};
const st=fixture(spec),card=select(st,spec.name),model=buildStarCard(card,st.allies[0]),detail=detailHtml(model);
assert.ok(detail.includes('135')&&detail.includes('153')&&detail.includes('特效演出'));
assert.ok(!detail.includes('生成小额护盾'));
assert.equal(playCard(st,st.allies[0],card,['e1']).ok,true);
assert.equal(st.enemies[0].status.find(s=>s.id==='elem-chill').stacks,2);
assert.ok(st.enemies[0].status.some(s=>s.id==='elem-slow'));
assert.ok(st.events.some(e=>e.kind==='element-contest'&&e.name==='迟缓'&&e.pass));
assert.equal(st.enemies[0].status.find(s=>s.id==='elem-burn').dotFlat,38);
// A two-target card uses the target coefficient, then applies each prefix per target.
const moveSpec={name:'流锋引',quality:'稀有',kind:'atk',elements:'Ⅰ土 Ⅲ风 Ⅲ风',attribute:'体质',target:'2名敌方',coreFunction:'伤害',power:328};
const multi=fixture(moveSpec),moveCard=select(multi,moveSpec.name);
assert.equal(playCard(multi,multi.allies[0],moveCard,[]).ok,true);
for(const id of ['e1','e2']){
    assert.deepEqual(multi.events.filter(e=>e.kind==='element-damage'&&e.targetId===id).map(e=>-e.value),[17,6,91,32]);
    assert.ok(multi.enemies.find(e=>e.id===id).status.some(s=>s.armorPenPct===4));
}
assert.ok(!multi.allies[0].status.some(s=>s.mods?.hit||s.mods?.eva));
// Cached legacy result is recompiled during restore, without repeating any action.
const saved=JSON.parse(JSON.stringify(fixture(spec)));
delete saved.elementRulesVersion;
const old=saved.allies[0].skills[0].resolvedEffect;
delete old.rulesVersion;old.effectChain[0].summary='旧版生成小额护盾';old.effectChain[0].ops=[];
const events=saved.events.length,hp=saved.enemies[0].hp.cur;
const oldModel=buildStarCard(saved.allies[0].skills[0],saved.allies[0]);
assert.ok(!oldModel.resolved.effectChain[0].summary.includes('旧版'));
refreshBattleElements(saved);
assert.equal(saved.elementRulesVersion,ELEMENT_RULE_VERSION);
assert.equal(saved.allies[0].skills[0].resolvedEffect.effectChain[0].ops[0].name,'寒意');
assert.equal(saved.events.length,events);assert.equal(saved.enemies[0].hp.cur,hp);
const visual=score({resolvedEffect:card.resolvedEffect.effectChain[1]});
assert.equal(visual.main,'火');assert.ok(visual.aux.includes('土')&&visual.aux.includes('水'));
console.log('权威文档核验：441 个普通组合的名称、数值、原子操作、实际追加伤害和视觉事件，15 个位格与45次分支开启，以及寒意和旧存档。');
