import {cardElementInfo,resolveElements} from '../src/element_resolver.js';
import {elementText} from '../src/resolved_effect.js';

export function gearDetail(effect,esc,open=false){
    if(!effect?.gear)return '';
    const entries=effect.effectChain;
    const last=entries.at(-1);
    const lines=entries.map(e=>`<div class="wx-gear-row">
        <small>${esc(e.tier)} · ${esc(elementText(e.elements))} · 等级和 ${e.levelSum}</small>
        <div><b>${esc(e.name)}</b>　${esc(e.style)}</div>
        ${e.parts.length?e.parts.map(p=>`<div>${e.parts.length>1?esc(p.name)+' · ':''}${esc(p.text)}</div>`).join(''):esc(e.summary)}
        ${e.crown?'<div>纯六特权 · '+esc(e.crown)+'</div>':''}
        ${e.options.length?'<small>下次主动技能 · 首个匹配项生效</small>'+e.options.map(o=>'<div>↳ '+esc(o.name)+' · '+esc(o.text)+'</div>').join(''):''}
        </div>`).join('');
    return `<details class="wx-gear" ${open?'open':''}>
        <summary>装备详情 · ${esc(last?.style||'单元素')} · ${entries.length} 条</summary>
        ${effect.gear.legacy?'<small>旧版防具 · 末槽已用于资源属性</small>':''}<div>${esc(elementText(effect.elements))} ｜ ${effect.slotCount} 槽 · 等级和 ${effect.levelSum}</div>
        ${effect.gear.ballText?'<b>'+esc(effect.gear.ballText)+'</b>':''}
        ${last?.parts.length?'<div>推荐搭配 · '+esc(last.skills)+'</div><small>同名器技每人每轮一次，重复取强。临时盾与属性修正持续 2 回合。</small>':''}
        ${lines}</details>`;
}

export function itemGear(it,esc,open=false){
    const carrier=it.slot==='trinket'?'accessory':it.slot;
    if(!['weapon','armor','accessory'].includes(carrier))return '';
    const info=cardElementInfo(it);
    if(!info.has)return '';
    try{
        if(info.error)throw Error(info.error);
        const attribute=it.fields?.关联属性||it.tags?.find(t=>['体质','精神','力量','敏捷','智力'].includes(t));
        return gearDetail(resolveElements({carrier,elements:info.elements,attribute,rarity:it.quality,readExisting:true}),esc,open);
    }catch(err){return '<div class="wx-item-extra">装备解析 · '+esc(err.message)+'</div>';}
}
