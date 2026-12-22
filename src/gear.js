import {gearData} from './gear_data.js';

const order='火风土水冥';
const attributes=['str','agi','con','int','spi'];
const labels=['力量','敏捷','体质','智力','精神'];
const damage=['灼热','锐风','磐岩','冰冷','幽冥'];
export const isGear=c=>['weapon','armor','accessory'].includes(c);
export const gearSlots=(slot,n)=>slot==='armor'?Math.max(1,n-1):n;

export function buildGear(elements,carrier){
    const balls={},checks={},chain=[];
    for(const e of elements){
        const key=damage[order.indexOf(e.key)];
        if(carrier!=='accessory') balls[key]=(balls[key]||0)+e.level;
    }
    const ballText=Object.entries(balls).map(([k,v])=>k+(carrier==='armor'?'减伤':'增伤')+' '+v+'%').join(' · ');
    for(let n=2;n<=elements.length;n++){
        const prefix=elements.slice(0,n), L=prefix.reduce((sum,e)=>sum+e.level,0);
        const keys=prefix.map(e=>e.key);
        const sorted=[...order].filter(k=>keys.includes(k));
        const count=k=>keys.filter(x=>x===k).length;
        const top=[...sorted].sort((a,b)=>count(b)-count(a)).slice(0,2);
        const motif=top.length===1?top[0].repeat(2):sorted.filter(k=>top.includes(k)).join('');
        const {style,traits,skills}=gearData.motifs[motif];
        const pure=top.length===1&&gearData.pure[top[0].repeat(n)];
        const scale=b=>Math.round(b*(4*n+L)/(5*n));
        const compile=effect=>({text:effect.replace(/\{(\d+)\}/g,(_,b)=>scale(b)),value:scale(effect.match(/\d+(?=\})/)[0])});
        const options=sorted.filter(k=>!top.includes(k)).map(key=>{
            const [name,s]=gearData.extra[key];
            return {key,name,...compile(s)};
        });
        // 纯五跳至终阶，纯六集齐四阶时补回被跳过的高阶。
        const selected=n===2?[]:pure?[traits[3],traits[n-5]]:[traits[n-3]];
        if(pure&&n===6)selected.push(traits[2]);
        const parts=selected.map(t=>({id:t.id,name:t.name,...compile(t.effect)}));
        const name=pure?pure[0]:parts[0]?.name||style+'徽记';
        const crown=pure?.[1]||'';
        const summary=n===2?sorted.map(k=>{
            const i=order.indexOf(k),v=1+Math.floor((L-2)/4);
            checks[attributes[i]]=v;
            return labels[i]+'检定 +'+v;
        }).join(' · '):[...parts.map(p=>(pure?p.name+' · ':'')+p.text),crown&&'纯六特权 · '+crown,
            ...options.map(o=>'接续「'+o.name+'」'+o.text)].filter(Boolean).join('。');
        const effectId='gear.'+keys.join('');
        chain.push({effectId,visualId:effectId,name,style,skills,motif,parts,options,crown,summary,
            elements:prefix,levelSum:L,tierIndex:n,tier:['','','检定','初阶','中阶','高阶','终阶'][n],
            numbers:{directDamage:0},ops:[],trigger:n===2?'属性检定':'每轮一次',roll:'按技能判定',duration:0});
    }
    return {version:4,balls,ballText,checks,chain};
}
