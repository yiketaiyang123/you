/**
 * src/protocol_format.js — 把物品/技能记录渲染成《物品技能生成协议》的「效果行」
 * ============================================================================
 * 为什么放在引擎层：格式规则（对象段 / 时机段 / 词条段 / 持续段、一行最多 2 条词条）
 * 是协议知识，不是 UI 知识。UI 只负责把这两段画出来。
 *
 * 输入：item-keeper 锻造出来的记录 `{slot, quality, base, bonus, lex:[{id,lv}], ...}`
 * 输出：`{ core: ['［攻击：850］'], lines: ['［自身］［常驻］［附加5级破甲］…'] }`
 *
 * 口径（2026-12-13 定）：
 *   · 属性（面板能显示的）只由装备/被动提供，写数值不带等级
 *   · 附加类跟着攻击走，写［常驻］
 *   · 主动技 / 道具的增益一律限时
 *   · 坚固已移出属性，不再作为词条
 */

import { LEXICON_BY_ID, valueAt, EQUIP_ATTR_HOOKS, equipAttrValue } from './lexicon_data.js';

/** 附加类（动词「附加」，装备可常驻）。 */
const STACK_HOOKS = new Set(['flat_dmg', 'true_dmg', 'armor_pen', 'ignore_shield', 'sure_hit']);
/** 属性类（面板显示，装备/被动常驻）。 */
const ATTR_HOOKS = new Set(['check_up', 'hit_up', 'eva_up', 'init_up', 'resist_up']);
/** 状态类（必须时机 + 持续）。 */
const STATE_HOOKS = new Set([
    'heal', 'shield', 'block', 'deflect', 'thorns', 'cover', 'counter', 'assist',
    'guard_shield', 'guard_heal', 'interrupt_action', 'disrupt_attack', 'suppress_both', 'dot_pct',
]);
const QUALITY_LV = { 普通: 1, 优良: 2, 稀有: 3, 史诗: 4, 传说: 5, 神话: 6 };

/** 状态类默认持续（协议：蚀海 2–4 回合；其余按等级给档）。 */
function defaultTurns(e, lv) {
    if (e && e.turns && e.turns[lv]) return e.turns[lv];
    if (lv <= 2) return 2;
    if (lv <= 4) return 3;
    return 4;
}

/** 被动判定：记录上没有 passive 字段时，看标签里有没有「被动」。 */
function isPassiveItem(it) {
    if (!it) return false;
    if (it.passive) return true;
    return /被动/.test((it.tags || []).join(' '));
}

function slotKind(it) {
    const s = String(it && it.slot || '');
    if (s === 'weapon') return 'weapon';
    if (s === 'armor') return 'armor';
    if (s === 'trinket' || s === 'accessory') return 'trinket';
    if (s === 'skill') return 'skill';
    if (s === 'consumable' || s === 'item') return 'consumable';
    return 'other';
}

/** 基础条目：一律绝对值、不带等级。 */
export function coreLines(it) {
    const out = [];
    const b = (it && it.base) || {};
    const bonus = (it && it.bonus) || {};
    const kind = slotKind(it);
    if (kind === 'weapon' && b.atk != null) out.push('［攻击：' + Math.round(b.atk) + '］');
    if (kind === 'armor') {
        if (b.def != null) out.push('［防御：' + Math.round(b.def) + '］');
        if (bonus.hp) out.push('［HP：+' + Math.round(bonus.hp) + '］');
        else if (bonus.mp) out.push('［MP：+' + Math.round(bonus.mp) + '］');
        else if (bonus.sp) out.push('［SP：+' + Math.round(bonus.sp) + '］');
    }
    if (kind === 'trinket' && b.check != null) {
        const label = [it.tags, it.fields?.标签].flat().join(' ').match(/(力量|敏捷|体质|智力|精神)\s*检定/)?.[1];
        const attr = String(label || it.attr || '');
        out.push('［' + attr + '检定：' + (b.check >= 0 ? '+' : '') + Math.round(b.check) + '］');
    }
    if (kind === 'skill') {
        if (b.power != null) out.push('［威力：' + Math.round(b.power) + '］');
        if (b.cost != null) out.push('［消耗：' + Math.round(b.cost) + '］');
    }
    return out;
}

/** 单个词条 → 词条段文本。 */
export function lexSegment(it, lx) {
    const e = LEXICON_BY_ID.get(String(lx && (lx.id || lx)));
    if (!e) return null;
    const lv = Math.min(6, Math.max(1, Number(lx.lv) || 1));
    const kind = slotKind(it);
    const isAttrValue = ATTR_HOOKS.has(e.hook) || e.hook === 'check_down';
    const isStack = STACK_HOOKS.has(e.hook);
    const isState = STATE_HOOKS.has(e.hook) || e.type === 'status';

    // 装备/被动上的属性：写数值、不带等级（方案 B），段仍要方括号
    if (isAttrValue && (kind === 'weapon' || kind === 'armor' || kind === 'trinket' || isPassiveItem(it))) {
        const explicit = Number(lx && lx.value);
        const qLv = QUALITY_LV[String(it && it.quality || '')] || 0;
        const byQuality = EQUIP_ATTR_HOOKS.has(e.hook) ? equipAttrValue(e, qLv) : null;
        const v = Number.isFinite(explicit) && lx && lx.value !== null && lx.value !== ''
            ? explicit
            : (byQuality != null ? byQuality : Number(valueAt(e, lv)) || 0);
        const sign = e.sign === 'neg' ? '-' : '+';
        return '［' + e.name.replace(/[+-]$/, '') + sign + Math.abs(v) + '］';
    }
    const verb = isStack ? '附加' : (e.sign === 'neg' ? '施加' : '获得');
    return '［' + verb + lv + '级' + e.name + '］';
}

/**
 * 效果行：按协议拼「对象段 + 时机段 + 词条段（≤2）+ 持续段」。
 * @returns {string[]}
 */
export function effectLines(it) {
    const lex = Array.isArray(it && it.lex) ? it.lex : [];
    if (!lex.length) return [];
    const kind = slotKind(it);
    const isConsumable = kind === 'consumable';
    const isSkill = kind === 'skill';
    const isPassive = !!isPassiveItem(it);

    // 分类：常驻组（属性/附加）与状态组分开，否则一行里既常驻又限时会打架
    const tail = [];   // 带时机的
    const stay = [];   // 常驻
    lex.forEach(lx => {
        const e = LEXICON_BY_ID.get(String(lx && (lx.id || lx)));
        if (!e) return;
        const seg = lexSegment(it, lx);
        if (!seg) return;
        // 顺序很重要：附加类 / 属性类先归常驻组；剩下的才是真状态
        const isStack = STACK_HOOKS.has(e.hook);
        const isAttr = ATTR_HOOKS.has(e.hook) || e.hook === 'check_down';
        const isState = !isStack && !isAttr && (STATE_HOOKS.has(e.hook) || e.type === 'status');
        if (isState) tail.push({ seg, e, lx });
        else stay.push(seg);
    });

    const lines = [];
    // 常驻组：装备写［自身］［常驻］；道具不会走到这里
    for (let i = 0; i < stay.length; i += 2) {
        const pair = stay.slice(i, i + 2);
        if (isConsumable) lines.push('［自身］［使用后］' + pair.join('') + '［持续2回合］');
        else lines.push('［自身］［常驻］' + pair.join(''));
    }
    // 状态组：先按方向拆（负面打敌方 / 正面给自己），各自配对成行
    const neg = tail.filter(t => t.seg.indexOf('［施加') === 0);
    const pos = tail.filter(t => t.seg.indexOf('［施加') !== 0);
    const pushState = (arr, obj) => {
        for (let i = 0; i < arr.length; i += 2) {
            const pair = arr.slice(i, i + 2);
            const turns = Math.max.apply(null, pair.map(p => defaultTurns(p.e, Number(p.lx.lv) || 1)));
            lines.push(obj + pair.map(p => p.seg).join('') + '［持续' + turns + '回合］');
        }
    };
    if (isConsumable) pushState(neg, '［单体敌方］［使用后］');
    else pushState(neg, '［单体敌方］［命中时］');
    if (isConsumable) pushState(pos, '［自身］［使用后］');
    else pushState(pos, '［自身］［行动时］');
    return lines;
}

/** 一步到位：`{core, lines}`。 */
export function formatItem(it) {
    return { core: coreLines(it), lines: effectLines(it) };
}

export default { formatItem, coreLines, effectLines, lexSegment };
