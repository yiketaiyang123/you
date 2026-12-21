// Only the standalone rehearsal imports these sample inputs. No combat formulas here.
export function sampleCards(faces){
    const raw = faces.map((c,i)=>{
        const elements = [...c.elementText.matchAll(/([火风土水冥])\s*([ⅠⅡⅢⅣⅤⅥ])/gu)]
            .map(([,key,lv])=>({key,level:' ⅠⅡⅢⅣⅤⅥ'.indexOf(lv)}));
        const attack=c.type==='attack';
        const rank=({3:'领域',4:'权柄',11:'法则'})[i];
        const coreFunction=c.coreFunction || (attack?'伤害':i===11?'增益':i===9?'控制':'减益');
        const target=rank?'自身':i===2?'单体友方':[6,7,8].includes(i)?'单体敌方':'3名敌方';
        const n=elements.length;
        const basicAffix=({0:'Ⅲ迅捷',2:'Ⅳ治疗',3:'Ⅳ招架',4:'Ⅵ预攻',9:'Ⅲ招架',10:'Ⅴ预攻',11:'Ⅴ招架'})[i];
        return {basicAffix,name:c.title,kind:attack?'atk':'act',target,coreFunction,elements,
            quality:['','普通','优良','稀有','史诗','传说','神话'][n],rank,
            power:attack?[0,0,150,360,980,2500,5200][n]:0,hits:i===7?2:1,pct:i===7?.58:1,
            dmgType:({火:'灼热',土:'磐岩',风:'锐风',水:'冰冷',冥:'幽冥'})[elements[0].key],
            cost:{[attack&&i!==1&&i!==5?'sp':'mp']:[0,0,120,520,1800,4000,8000][n]},cd:rank?3:n>=5?3:i===2?2:0};
    });
    raw.push({name:'援护',kind:'act',target:'单体友方',basicAffix:'Ⅳ援护',cost:{sp:45}});
    return raw;
}
export function sampleUnit(u,i,raw){
    const attrs={str:12+u.power,agi:19+(i*7)%10,con:16+u.def,int:12+u.power,spi:17+u.def};
    const book=[...u.book];
    if([0,2,6,10,12].includes(i))book.push(12);
    const bonus=i===0||i===5||i===7?[{name:'霜暴',kind:'atk',elements:'Ⅱ风 Ⅱ水',quality:'优良',target:'单体敌方',power:180,cost:{mp:150},coreFunction:'伤害'}]:[];
    return {id:'unit-'+i,name:u.name,pos:i<6?i+1:i-5,level:16,attrs,atk:5*u.power,def:30*u.def,
        hit:9,eva:5,skills:[...book.map(k=>raw[k]),...bonus],equip:[{name:u.weapon,slot:'武器'},{name:u.coat,slot:'防具'},{name:u.charm,slot:'饰品'}]};
}
