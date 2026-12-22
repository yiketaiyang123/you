/**
 * src/resolved_effect.js — 元素效果的统一可解释对象
 * ============================================================================
 * 卡牌、技能、装备、物品、图鉴、战斗日志都只认这一份 ResolvedEffect。
 * 这里不解析元素、不计算数值，只负责：
 *   - 统一字段结构（createResolvedEffect）
 *   - 解析失败时的统一占位（resolvedError）
 *   - 校验与人类可读的描述行（describeResolvedEffect）
 *
 * 约定：ResolvedEffect 必须可 JSON 序列化（不能带函数、Map、DOM 引用）。
 */

export const RESOLVED_EFFECT_FIELDS = Object.freeze([
    'type', 'effectId', 'name', 'tier', 'tierIndex', 'elements', 'slotCount', 'levelSum',
    'style', 'coreFunction', 'summary', 'numbers', 'trigger', 'roll', 'duration',
    'visualId', 'visualDescription', 'effectChain', 'carrier', 'valid',
]);

export const ELEMENT_RULE_VERSION = 3;
const MOD_LABELS={hit:'命中',eva:'闪避',init:'先攻',resist:'抵抗',str:'力量',agi:'敏捷',con:'体质',int:'智力',spi:'精神',dmgIn:'承伤',dmgOut:'伤害'};
const ATTR_LABELS={str:'力量',agi:'敏捷',con:'体质',int:'智力',spi:'精神'};
const TARGET={self:'自身',target:'目标'};
const DAMAGE_LABELS={火:'灼热',风:'锐风',土:'磐岩',水:'冰冷',冥:'幽冥'};
const WHEN={onHit:'命中后',onAttacked:'受击后',static:'常驻'};

/** Text comes from executable fields, never from the archived design prose. */
export function describeElementOp(op,{includeTarget=true}={}){
    if(!op||typeof op!=='object')return '';
    const bits=[];
    if(includeTarget&&op.to)bits.push(TARGET[op.to]||op.to);
    if(WHEN[op.when])bits.push(WHEN[op.when]);
    if(op.amount!=null){
        const n=op.amount;
        switch(op.op){
            case 'damage': bits.push(n+' 点追加'+(DAMAGE_LABELS[op.element]||'')+'伤害');break;
            case 'execute': bits.push('生命低于 '+op.thresholdPct+'% 时追加 '+n+' 点伤害');break;
            case 'bounce': bits.push('相邻目标首跳 '+n+' 点伤害，最多 '+op.maxTargets+' 次，每跳按前次 ×'+(op.decay??.8));break;
            case 'shield': bits.push('吸收 '+n+' 点伤害');break;
            case 'heal': bits.push('回复 '+n+' 点生命');break;
            case 'healOverTime': bits.push('每回合回复 '+n+' 点生命');break;
            case 'resource': if(op.drain){bits.push('从敌方汲取最多 '+n+' 点资源，优先 SP，最多为自身资源上限20%');break;} bits.push('回复 '+n+' 点'+(op.resource==='mp'?' MP':op.resource==='sp'?' SP':'资源（有SP上限时优先SP，否则MP）')+'，最多为资源上限20%');break;
            case 'charge': bits.push('下次攻击追加 '+n+' 点伤害预算');break;
            default: bits.push(String(n));
        }
    }
    if(op.dotFlat!=null)bits.push('每回合 '+op.dotFlat+' 点'+(DAMAGE_LABELS[op.element]||'')+'伤害');
    if(op.turns!=null&&!op.permanent)bits.push('持续 '+op.turns+' 回合');
    if(op.actions!=null)bits.push('跳过 '+op.actions+' 次行动');
    if(op.armorPenPct!=null)bits.push('目标防御 -'+op.armorPenPct+'%');
    if(op.healReducePct!=null)bits.push('受治疗 -'+op.healReducePct+'%');
    if(op.thornsPct!=null)bits.push('反震 '+op.thornsPct+'% 伤害');
    if(op.counterDmg!=null)bits.push('反击 '+op.counterDmg+' 点伤害');
    if(op.count!=null)bits.push('移除 '+op.count+' 个负面状态');
    if(op.capPct!=null)bits.push('单次上限为最大生命 '+op.capPct+'%');
    const mods=Object.entries(op.mods||{}).map(([key,value])=>(MOD_LABELS[key]||key)+' '+(value>0?'+':'')+value);
    if(mods.length)bits.push(mods.join('、'));
    if(op.resistAttr)bits.push((ATTR_LABELS[op.resistAttr]||op.resistAttr)+'对抗');
    if(op.chillTrigger){
        const trigger=op.chillTrigger;
        bits.push('叠至 '+trigger.threshold+' 层触发迟缓（'+describeElementOp(trigger.effect,{includeTarget:false})+'）');
    }
    if(op.zoneSide)bits.push(op.zoneSide==='enemy'?'敌方区域':'友方区域');
    if(op.ops?.length)bits.push('每回合：'+op.ops.map(o=>(o.name||'效果')+' '+describeElementOp(o,{includeTarget:false})).join('；'));
    return bits.join(' · ');
}
export function describeElementStatus(status){
    if(!status)return '';
    const bits=[];
    if(status.stacks!=null)bits.push(status.stacks+' 层');
    if(status.regen>0)bits.push('每回合回复 '+status.regen+' 点生命');
    if(status.charge>0)bits.push('下一次攻击追加 '+status.charge+' 点伤害预算');
    const text=describeElementOp({...status,actions:status.stunActions||undefined},{includeTarget:false});
    if(text)bits.push(text);
    return bits.join(' · ');
}
export function describeChainEntry(entry){
    const parts=[];
    if(entry.numbers?.directDamage>0)parts.push('命中后追加 '+entry.numbers.directDamage+' 点伤害（每个目标）');
    for(const op of entry.ops||[])parts.push((op.name||'效果')+'：'+describeElementOp(op));
    if(entry.rankRule)parts.push(entry.rankRule);
    return parts.join('；')||'无额外战斗效果';
}

const LEVEL_LABEL = { 1: 'Ⅰ', 2: 'Ⅱ', 3: 'Ⅲ', 4: 'Ⅳ', 5: 'Ⅴ', 6: 'Ⅵ' };

/** 把 [{key,level}] 写成「Ⅲ风 Ⅲ水 Ⅲ水」。 */
export function elementText(elements) {
    return (Array.isArray(elements) ? elements : [])
        .map(e => `${LEVEL_LABEL[e.level] || e.level || 'Ⅰ'}${e.key || e.element || ''}`)
        .join(' ');
}

/** 解析失败时的统一占位。UI 看到 valid:false 必须显示「元素组合未识别」。 */
export function resolvedError(message) {
    return {
        type: 'ResolvedEffect',
        valid: false,
        effectChain: [],
        effectId: '',
        name: '元素组合未识别',
        error: String(message || '未知错误'),
        invalidReason: '元素组合未识别',
    };
}

/** 浅拷贝 + 补齐必需字段，避免调用方各写各的。 */
export function createResolvedEffect(fields = {}) {
    const src = fields || {};
    const out = {
        type: 'ResolvedEffect',
        valid: src.valid !== false,
        effectChain: Array.isArray(src.effectChain) ? src.effectChain : [],
        elements: Array.isArray(src.elements) ? src.elements : [],
        slotCount: src.slotCount ?? (Array.isArray(src.elements) ? src.elements.length : 0),
        ...src,
    };
    if (src.valid === false) out.invalidReason = src.invalidReason || '元素组合未识别';
    return out;
}

/** 校验结构（不重新计算数值）。返回 {ok, missing:[]}。 */
export function validateResolvedEffect(effect) {
    const missing = [];
    if (!effect || typeof effect !== 'object') return { ok: false, missing: ['ResolvedEffect'] };
    for (const key of RESOLVED_EFFECT_FIELDS) {
        if (key === 'valid') continue;
        if (effect[key] === undefined || effect[key] === null) missing.push(key);
    }
    if (effect.valid !== false && effect.effectChain.length) {
        effect.effectChain.forEach((e, i) => {
            for (const key of ['effectId', 'name', 'tier', 'elements', 'levelSum', 'style', 'summary', 'numbers', 'trigger', 'roll', 'visualId']) {
                if (e[key] === undefined || e[key] === null) missing.push(`effectChain[${i}].${key}`);
            }
        });
    }
    if (effect.valid === false) {
        return { ok: false, missing: [], error: effect.error || '元素组合未识别' };
    }
    return { ok: missing.length === 0, missing };
}

/** 给日志 / 详情面板复用的纯文本描述行（不碰 DOM）。 */
export function describeResolvedEffect(effect) {
    if (!effect) return ['元素组合未识别'];
    if (effect.valid === false) return [`元素组合未识别：${effect.error || '解析失败'}`];
    const lines = [];
    if (effect.name) lines.push(`${effect.name}（${effect.tier || ''}）`);
    if (effect.elements && effect.elements.length) lines.push(`元素：${elementText(effect.elements)}`);
    if (effect.style) lines.push(`流派：${effect.style}`);
    if (effect.levelSum != null) lines.push(`等级总和：${effect.levelSum}`);
    if (effect.summary) lines.push(`效果：${effect.summary}`);
    (effect.effectChain || []).forEach(e => {
        lines.push(`${e.tier} ${e.name}｜${describeChainEntry(e)}｜${e.trigger}｜${e.roll}${e.duration ? `｜持续${e.duration}回合` : ''}`);
    });
    if (effect.trigger) lines.push(`触发：${effect.trigger}`);
    if (effect.roll) lines.push(`检定：${effect.roll}`);
    if (effect.duration != null) lines.push(`持续：${effect.duration}回合`);
    return lines;
}

export default { RESOLVED_EFFECT_FIELDS, elementText, resolvedError, createResolvedEffect, validateResolvedEffect, describeResolvedEffect };
