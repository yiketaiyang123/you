import * as E from './combat_lab_elements.js';
import {ATTRS, TALENTS, attrCapOf, levelRangeOfQuality, poolsFor, QUALITY_TIER, EQUIP_CHECK} from '../src/core_numbers.js';

export const quickDefaults={ally:'稀有',enemy:'稀有',friends:3,temps:0,foes:3,groups:0,size:5,atk:2,act:2,passive:1,items:2,gear:3};
const limits={friends:[1,6],temps:[0,4],foes:[1,9],groups:[0,9],size:[2,30],atk:[0,6],act:[0,6],passive:[0,4],items:[0,6],gear:[0,3]};
export function quickOptions(values){
 const out={...quickDefaults};
 for(const k of ['ally','enemy'])if(E.QUALITIES.includes(values[k]))out[k]=values[k];
 for(const [k,[a,b]] of Object.entries(limits)){
  if(Number.isFinite(+values[k]))out[k]=Math.max(a,Math.min(b,Math.round(+values[k])));
 }
 out.groups=Math.min(out.groups,out.foes);
 // The live party and signal adapters both use readSkills, capped at eight.
 out.act=Math.min(out.act,8-out.atk);
 out.passive=Math.min(out.passive,8-out.atk-out.act);
 return out;
}
export function quickHTML(values){
 const v=quickOptions(values);
 function select(k,label){
  const skill=['atk','act','passive'].includes(k);
  const max=skill?Math.min(limits[k][1],8-v.atk-v.act-v.passive+v[k]):k==='groups'?v.foes:limits[k]?.[1];
  const choices=limits[k]?Array.from({length:max-limits[k][0]+1},(_,i)=>limits[k][0]+i):E.QUALITIES;
  return '<label>'+label+'<select data-cl="quick" data-f="'+k+'">'+choices.map(x=>{
   const caption=limits[k]?x:x+' · Lv.'+levelRangeOfQuality(x).join('–');
   return '<option value="'+x+'" '+(v[k]===x?'selected':'')+'>'+caption+'</option>';
  }).join('')+'</select></label>';
 }
 return `<div class="cl-sec cl-quick"><h4>快速模拟</h4>
 <div class="cl-grid">${select('ally','我方品质')}${select('enemy','敌方品质')}</div>
 <div class="cl-grid three">${select('friends','我方含主角')}${select('temps','额外援军')}${select('foes','敌方单位')}
 ${select('groups','其中集群')}${select('size','每群成员')}${select('gear','每人装备')}
 ${select('atk','攻击技能')}${select('act','动作技能')}${select('passive','被动技能')}
 ${select('items','每人道具')}</div>
 <small>每人三类技能合计最多 8 个。集群占一个敌方位置，共用血量，随损耗减少攻击次数。生成会替换当前摆阵，空种子每次重抽。</small>
 <div class="cl-row"><button type="button" class="wx-btn" data-cl="roll">生成并检查</button><button type="button" class="wx-btn primary" data-cl="roll-start">随机开战</button></div></div>`;
}
function allocate(level,talent,rand){
 const tier=Math.ceil(level/4),fixed=tier-1;
 const attrs=Object.fromEntries(ATTRS.map(k=>[k,fixed+1]));
 function distribute(points,cap){
  for(let i=0;i<points;i++){
   const keys=ATTRS.filter(k=>attrs[k]<cap);
   attrs[keys[Math.floor(rand()*keys.length)]]++;
  }
 }
 distribute(talent.total-5,fixed+6);
 distribute(level-1,attrCapOf(level));
 return attrs;
}
export function randomParty(options,seed){
 const q=quickOptions(options);
 const hash=Array.from(String(seed)).reduce((h,c)=>Math.imul(h^c.codePointAt(0),16777619),2166136261);
 const rand=E.seededRandom(hash);
 const int=(a,b)=>a+Math.floor(rand()*(b-a+1));
 const next=()=>int(1,2147483646);
 let uid=0;
 function unit(side,i){
  const quality=q[side],level=int(...levelRangeOfQuality(quality)),tier=QUALITY_TIER[quality];
  const talent=TALENTS[int(1,4)],attrs=allocate(level,talent,rand),p=poolsFor(attrs,level);
  const enemy=side==='enemy',temp=!enemy&&i>=q.friends,isHero=!enemy&&!i;
  const clusterSize=enemy&&i<q.groups?q.size:1;
  const name=isHero?'测试者':temp?'援军 '+(i-q.friends+1):!enemy?'队友 '+(i+1):clusterSize>1?'狼群 '+(i+1):['骨卫','霜狼','法师'][i%3]+' '+(i+1);
  const check=EQUIP_CHECK.hitEva[tier-1]||[0,0];
  // Equipment bonuses are added by collectUnits once the slot selection is final.
  const u={key:side+'-'+(++uid),side,isHero,temp,name,level,attrs,clusterSize,talent:talent.label,
   hpMax:p.hp,mpMax:p.mp,spMax:p.sp,atk:0,def:0,hit:q.gear?int(...check):0,eva:q.gear>=2?int(...check):0,
   skills:[],equipLib:[],equipSel:{weapon:'',armor:'',accessory:''},itemLib:[]};
  const names=new Set();
  function sample(make,resolve,params){
   for(let n=0;n<40;n++){
    const spec=make(next(),{quality,...params});
    if(!spec||names.has(spec.name))continue;
    if(spec.affix)spec.affix.lv=Math.min(tier,spec.affix.lv);
    if(spec.costMp>p.mp||spec.costSp>p.sp)continue;
    const r=resolve(spec);
    if(!r.ok)continue;
    names.add(spec.name);return {spec,card:r.card};
   }
   throw Error(name+' 生成失败，请更换种子');
  }
  for(const kind of ['atk','act','passive'])for(let j=0;j<q[kind];j++){
   const {spec}=sample(E.sampleElementSkillSpec,E.resolveSkillSpec,{kind});
   if(kind==='atk'&&!enemy&&q.groups&&j===0)spec.clusterRange=[2,3,4,5,6,8][tier-1];
   u.skills.push(spec);
  }
  for(const [slot] of E.EQUIP_SLOTS.slice(0,q.gear)){
   const id='eq-'+(++uid);
   u.equipSel[slot]=id;
   u.equipLib.push({id,...sample(E.sampleEquipSpec,E.resolveEquipSpec,{slot})});
  }
  for(let n=0;n<q.items;n++)u.itemLib.push({id:'it-'+(++uid),selected:true,...sample(E.sampleConsumableSpec,E.resolveConsumableSpec,{})});
  return u;
 }
 const allies=Array.from({length:q.friends+q.temps},(_,i)=>unit('ally',i));
 const enemies=Array.from({length:q.foes},(_,i)=>unit('enemy',i));
 return {allies,enemies,uid};
}
