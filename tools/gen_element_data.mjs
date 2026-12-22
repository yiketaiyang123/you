/** Compile the authoritative combination and realm tables into the runtime registry.
 * Run node tools/gen_element_data.mjs after changing the design documents.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dir=path.join(root,'docs','技能元素组合表（战斗规整，技能数据与特效权威文档）');
const order=['火','风','土','水','冥'];
const styles=['近战爆发','机动连击','重装反制','远程控制','诅咒续航'];
const labels={灼烧:'burn',斩杀:'execute',追击:'followup',残影:'evasion',破甲:'armorPen',
    寒意:'chill','冻结（体质对抗）':'freeze',灵魂印记:'curse',元素汲取:'drain',弹射:'bounce'};
const files={2:'01_二元素组合词条表.md',3:'02_三元素组合词条表.md',4:'03_四元素组合词条表.md',
    5:'05_五元素组合词条表.md',6:'06_六元素组合词条表.md'};
const counts={2:15,3:35,4:70,5:126,6:210};
const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
const cells=line=>line.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(x=>x.trim());
const canonical=key=>[...key].sort((a,b)=>order.indexOf(a)-order.indexOf(b)).join('');
const combos={},domains={},promotions={};

const realms=read('04_领域法则权柄表.md');
let element='',rank='',entry=null;
for(const line of realms.split(/\r?\n/)){
    const group=line.match(/^## ([火风土水冥])系[：:]/);
    if(group){element=group[1];continue;}
    const title=line.match(/^### (.+)（(领域|法则|权柄)）$/);
    if(title){
        rank=title[2];
        if(!element)throw Error('位格缺少元素');
        const name=title[1],tier=rank==='领域'?4:rank==='法则'?5:6;
        entry={name,options:[]};
        if(rank==='领域')domains[element]={...entry,element,key:element.repeat(tier)},entry=domains[element];
        else {
            promotions[element]??={element};
            promotions[element][rank==='法则'?'law':'authority']=entry;
        }
        continue;
    }
    if(!entry)continue;
    const rule=line.match(/^- \*\*(?:基础规则改写|新增第 [45] 条群体效果（[^）]+）)\*\*：(.+)$/);
    if(rule){entry[rank==='领域'?'rule':'effect']=rule[1];continue;}
    const visual=line.match(/^- \*\*演出\*\*：(.+)$/);
    if(visual){entry.visualDescription=visual[1];continue;}
    if(line.startsWith('|')){
        const c=cells(line);
        if(c.length===2&&c[0]!=='选项'&&!/^-+$/.test(c[0])&&c[1]&&!/^-+$/.test(c[1]))entry.options.push({name:c[0],effect:c[1]});
    }
}
for(const [i,el] of order.entries()){
    for(const [tier,data] of [[4,domains[el]],[5,promotions[el]?.law],[6,promotions[el]?.authority]]){
        if(!data?.name||!data.visualDescription||data.options.length!==3||!(data.rule||data.effect))
            throw Error('位格表数据不完整：'+el+' '+tier);
        const key=el.repeat(tier);
        combos[key]={key,tier,name:data.name,style:styles[i],visualDescription:data.visualDescription,rankRule:data.rule||data.effect};
    }
}
for(const [tierText,file] of Object.entries(files)){
    const tier=Number(tierText);
    for(const line of read(file).split(/\r?\n/)){
        if(!line.startsWith('|'))continue;
        const c=cells(line);
        if(c.length!==6||!/^\d+$/.test(c[0])||!/^[火风土水冥\s]+$/.test(c[1]))continue;
        const key=canonical(c[1].replace(/\s/g,''));
        if(key.length!==tier)throw Error(file+'：元素槽数不正确 '+key);
        if(!c[4].startsWith('追加 ')){
            if(!combos[key]?.rankRule||c[5]!==combos[key].visualDescription)
                throw Error('位格行与专属表不一致：'+key);
            continue;
        }
        if(combos[key])throw Error('重复组合：'+key);
        const referenceDamage=Number(c[4].match(/^追加\s*(\d+)\s*点（单体基准）/)[1]);
        const damageMechanics=[...c[4].matchAll(/[①②③④⑤⑥⑦⑧]\s*([^：]+)：/g)].map(m=>{
            if(!labels[m[1]])throw Error('未知机制：'+m[1]+' '+key);
            return labels[m[1]];
        });
        if(!damageMechanics.length||!c[5])throw Error('缺少规则或视觉：'+key);
        combos[key]={key,tier,name:c[2],style:c[3],referenceDamage,damageMechanics,visualDescription:c[5]};
    }
    const count=Object.values(combos).filter(c=>c.tier===tier).length;
    if(count!==counts[tier])throw Error(file+'：应有 '+counts[tier]+'，实际 '+count);
}
// A pure four/five/six prefix without the rank qualification uses its normal
// material pair plus the authoritative tier choreography, never a realm opening.
const tierVisual={};
for(const m of read('07_技能视觉特效设计库.md').matchAll(/（1\.2\.3(?:\.4(?:\.5(?:\.6)?)?)?）[：:]([^\r\n]+)/g)){
    const tier=m[0].slice(0,m[0].indexOf('）')).split('.').length;
    tierVisual[tier]=m[1];
}
for(const entry of Object.values(combos).filter(c=>c.rankRule)){
    if(!tierVisual[entry.tier])throw Error('缺少普通档位演出：'+entry.tier);
    entry.ordinaryVisualDescription=combos[entry.key[0].repeat(2)].visualDescription+tierVisual[entry.tier];
}
const keyIndex=key=>[...key].reduce((n,ch)=>n*5+order.indexOf(ch),0);
const ordered=Object.fromEntries(Object.entries(combos).sort(([a],[b])=>a.length-b.length||keyIndex(a)-keyIndex(b)));
const output='// 自动生成：权威组合表 01–06。修改文档后运行 tools/gen_element_data.mjs。\n'+
    'export const ELEMENT_COMBINATION_COUNTS = Object.freeze('+JSON.stringify(counts)+');\n'+
    'export const COMBINATIONS = Object.freeze('+JSON.stringify(ordered,null,2)+');\n'+
    'export const DOMAINS = Object.freeze('+JSON.stringify(domains,null,2)+');\n'+
    'export const PROMOTIONS = Object.freeze('+JSON.stringify(promotions,null,2)+');\n';
const target=path.join(root,'src','element_combinations.js');
if(process.argv.includes('--check')){
    if(fs.readFileSync(target,'utf8').replace(/\r\n/g,'\n')!==output)throw Error('组合注册表与权威文档不一致，请运行生成器');
}else fs.writeFileSync(target,output);
console.log('权威组合表：'+Object.keys(ordered).length+' 个组合，15 个位格，45 个选项。');
