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
    'visualId', 'effectChain', 'carrier', 'valid',
]);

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
        lines.push(`${e.tier} ${e.name}｜${e.summary}｜${e.trigger}｜${e.roll}${e.duration ? `｜持续${e.duration}回合` : ''}`);
    });
    if (effect.trigger) lines.push(`触发：${effect.trigger}`);
    if (effect.roll) lines.push(`检定：${effect.roll}`);
    if (effect.duration != null) lines.push(`持续：${effect.duration}回合`);
    return lines;
}

export default { RESOLVED_EFFECT_FIELDS, elementText, resolvedError, createResolvedEffect, validateResolvedEffect, describeResolvedEffect };
