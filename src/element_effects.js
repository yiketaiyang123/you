/**
 * src/element_effects.js — 元素组合从「组合名称」展开为可结算效果
 * ============================================================================
 * 输入：解析后的元素数组、核心功能、载体、目标数。
 * 输出：数值对象（numbers）+ 原子操作列表（ops）。
 *
 * 分工：
 *   element_resolver.js   校验、归一化、查表、组装 ResolvedEffect
 *   element_effects.js    算数值、按核心功能/载体生成 ops（本文件）
 *   combat-v7.js          真正掷骰、扣血、挂状态、写日志
 *
 * ops 的 op 字段由战斗引擎解释：
 *   dot / debuff / control / buff / shield / heal / healOverTime /
 *   cleanse / resource / charge / mark / damage / execute / bounce / zone / thorns / counter
 * when 字段：now（立即）/ static（常驻）/ onHit（命中时）/ onAttacked（受击时）。
 */
import {
    ELEMENT_BY_KEY, ELEMENT_STYLE, ELEMENT_ORDER, COMBINATIONS, DOMAINS, PROMOTIONS,
    DIRECT_DAMAGE_COEFFICIENT, POINTS, PREFIXES, RARITY_SLOTS,
    targetCoefficient, styleCoefficient, styleContestModifier,
    PAIR_VARIANTS, ELEMENT_FUNCTION_MECHANICS, ELEMENT_PASSIVE_MECHANICS,
    PASSIVE_CARRIERS, DOMAIN_RULES,
} from './element_data.js';
import {describeChainEntry} from './resolved_effect.js';

function num(v, d = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function normalizeText(s) { return String(s == null ? '' : s).trim(); }

export const CORE_FUNCTIONS = Object.freeze(['伤害', '治疗', '控制', '增益', '减益', '功能']);

/** 核心功能归一：旧代码的「辅助」并入「功能」。 */
export function normalizeCoreFunction(fn) {
    const s = normalizeText(fn);
    if (s === '辅助' || s === '其他' || !s) return '功能';
    return CORE_FUNCTIONS.includes(s) ? s : '功能';
}

/**
 * 载体归一。返回 null 表示非战斗载体（材料/半成品），由解析器拒绝。
 */
export function normalizeCarrier(carrier) {
    const s = normalizeText(carrier);
    if (!s) return null;
    const map = {
        attack: 'attack', atk: 'attack', 攻击: 'attack', 攻击技能: 'attack',
        action: 'action', act: 'action', 动作: 'action', 动作技能: 'action',
        heal: 'action', 治疗: 'action',
        skill: 'skill', 技能: 'skill', active: 'skill',
        passive: 'passive', 被动: 'passive', 被动技能: 'passive',
        weapon: 'weapon', 武器: 'weapon',
        armor: 'armor', 防具: 'armor', 护甲: 'armor', 装备: 'armor',
        accessory: 'accessory', 饰品: 'accessory', equipment: 'accessory',
        consumable: 'consumable', 消耗品: 'consumable', item: 'consumable',
        material: 'material', 材料: 'material',
        half: 'half', half_product: 'half', 半成品: 'half',
    };
    const k = map[s.toLowerCase ? s.toLowerCase() : s] || map[s];
    return k || null;
}
export function isNonCombatCarrier(carrier) {
    return carrier === 'material' || carrier === 'half';
}

export function canonicalKey(elements) {
    return (Array.isArray(elements) ? elements : [])
        .map(e => e && (e.key || e.element))
        .filter(Boolean)
        .sort((a, b) => ELEMENT_ORDER.indexOf(a) - ELEMENT_ORDER.indexOf(b))
        .join('');
}

export function elementCounts(elements) {
    const out = {};
    (elements || []).forEach(e => {
        const k = e.key || e.element;
        if (k) out[k] = (out[k] || 0) + 1;
    });
    return out;
}

/** 按数量占比推导的复合流派（火风土水冥固定顺序打破并列）。 */
export function styleForElements(elements) {
    const counts = elementCounts(elements);
    const distinct = Object.keys(counts).sort((a, b) => (counts[b] - counts[a]) || (ELEMENT_ORDER.indexOf(a) - ELEMENT_ORDER.indexOf(b)));
    if (!distinct.length) return '';
    const main = ELEMENT_STYLE[distinct[0]] || '';
    const second = distinct[1] ? (ELEMENT_STYLE[distinct[1]] || '') : '';
    return second ? `${main}·${second}` : main;
}

/** 取数量最多的两个「不同元素」；只有一个元素时重复自身。 */
export function topPairKeys(elements) {
    const counts = elementCounts(elements);
    const distinct = Object.keys(counts).sort((a, b) => (counts[b] - counts[a]) || (ELEMENT_ORDER.indexOf(a) - ELEMENT_ORDER.indexOf(b)));
    if (!distinct.length) return [];
    if (distinct.length === 1) return [distinct[0], distinct[0]];
    return [distinct[0], distinct[1]];
}
export function pairKeyOf(elements) {
    const pair = topPairKeys(elements);
    if (!pair.length) return '';
    return canonicalKey(pair.map(k => ({ key: k })));
}
export function extraElementKeys(elements) {
    const top = new Set(topPairKeys(elements));
    const extras = [];
    (elements || []).forEach(e => {
        const k = e.key || e.element;
        if (k && !top.has(k) && !extras.includes(k)) extras.push(k);
    });
    return extras;
}

/** 按核心功能/载体选原子机制清单。 */
export function mechanicsFor({ elements, coreFunction, carrier }) {
    const passive = PASSIVE_CARRIERS.includes(carrier);
    const documented=COMBINATIONS[canonicalKey(elements)]?.damageMechanics;
    if(!passive&&normalizeCoreFunction(coreFunction)==='伤害'&&documented)return [...documented];
    const pairKey = pairKeyOf(elements);
    const pair = PAIR_VARIANTS[pairKey];
    if (!pair) throw new Error(`没有对应的双元素母题：${pairKey}`);
    const list = [];
    if (passive) {
        list.push(...(pair[carrier] || []));
        for (const el of extraElementKeys(elements)) {
            list.push(...(ELEMENT_PASSIVE_MECHANICS[el] || []));
        }
    } else {
        const fn = normalizeCoreFunction(coreFunction);
        list.push(...(pair[fn] || pair['功能'] || []));
        for (const el of extraElementKeys(elements)) {
            const sig = (ELEMENT_FUNCTION_MECHANICS[el] && ELEMENT_FUNCTION_MECHANICS[el][fn]) || [];
            for (const m of sig) {
                if (list.length >= 5) break;
                list.push(m);
            }
        }
    }
    const out = [];
    for (const m of list) {
        if (m && !out.includes(m)) out.push(m);
        if (out.length >= 6) break;
    }
    return out;
}

/**
 * 数值计算（数值表 §3–§6）。
 * 组合点数 = POINTS[等级总和]；直接伤害只在「攻击/技能载体 + 核心功能伤害」时产生。
 */
export function numbersFor({ tier, levelSum, style, targetCount, coreFunction, carrier, rank }) {
    const budget = POINTS[levelSum] || 0;
    const targetCoef = targetCoefficient(targetCount);
    const styleCoef = styleCoefficient(style);
    const directCoef = DIRECT_DAMAGE_COEFFICIENT[tier] || 0;
    const directAllowed = (carrier === 'attack' || carrier === 'skill') && normalizeCoreFunction(coreFunction) === '伤害';
    const domainScale = rank ? 0.6 : 1;
    const directDamage = directAllowed ? Math.round(budget * directCoef * targetCoef * styleCoef * domainScale) : 0;
    const dotPerTurn = budget > 0 ? Math.max(1, Math.round(budget * 0.035 * styleCoef)) : 0;
    const dotTurns = clamp(1 + Math.floor(levelSum / 12), 2, 5);
    const armorPenPct = clamp(4 + Math.floor(levelSum / 8), 4, 24);
    const shield = Math.round(budget * 0.65 * targetCoef);
    const shieldTurns = clamp(2 + Math.floor(levelSum / 14), 2, 5);
    const heal = Math.round(budget * 0.45 * targetCoef);
    const healOverTime = Math.round(budget * 0.10);
    const controlTurns = levelSum <= 5 ? 1 : (levelSum <= 17 ? 2 : 3);
    const contestBonus = clamp(Math.floor(levelSum / 12) + styleContestModifier(style), -1, rank ? (rank==='权柄'?4:2) : 8);
    const resource = Math.round(budget * 0.20);
    const charge = Math.round(budget * 0.18);
    const markTurns = 2 + Math.floor(levelSum / 12);
    const triggerDamage = Math.max(1, Math.round(budget * 0.10 * styleCoef));
    const hitBonus = Math.max(1, Math.floor(levelSum / 4));
    const evaBonus = Math.max(1, Math.floor((levelSum + 1) / 5));
    const initBonus = Math.max(1, Math.floor(levelSum / 5));
    const resistBonus = Math.max(1, Math.floor(levelSum / 6));
    const slowValue = Math.max(1, Math.floor(levelSum / 4));
    return {
        budget,
        levelSum,
        directCoefficient: directCoef,
        targetCoefficient: targetCoef,
        styleCoefficient: styleCoef,
        directDamage,
        dotPerTurn,
        dotTurns,
        armorPenPct,
        shield,
        shieldTurns,
        heal,
        healOverTime,
        controlTurns,
        contestBonus,
        resource,
        charge,
        markTurns,
        triggerDamage,
        hitBonus,
        evaBonus,
        initBonus,
        resistBonus,
        slowValue,
        thornsPct: clamp(8 + levelSum, 8, 40),
        rulePower: Math.max(1, Math.round(budget * 0.20 * styleCoef)),
        optionPower: Math.max(1, Math.round(budget * 0.15 * styleCoef)),
    };
}

/* ============================ 原子操作构造 ============================ */

function pickTo(ctx, friendly) {
    return friendly ? 'target' : 'self';
}

function activeOpsFor(mech, ctx) {
    const n = ctx.numbers;
    const toSupport = pickTo(ctx, ctx.friendlyTarget);
    const canDeal = (ctx.carrier === 'attack' || ctx.carrier === 'skill') && normalizeCoreFunction(ctx.coreFunction) === '伤害';
    const target = ctx.friendlyTarget ? toSupport : 'target';
    const now = { when: 'now' };
    switch (mech) {
        case 'burn':
            return [{ op: 'dot', id: 'elem-burn', name: '灼烧', element: '火', sign: 'neg', ...now,
                dotFlat: n.dotPerTurn, turns: n.dotTurns, to: 'target' }];
        case 'execute':
            if (!canDeal) return [];
            return [{ op: 'execute', id: 'elem-execute', name: '斩杀', ...now, to: 'target',
                amount: Math.max(1, Math.round(n.directDamage * 0.6)), thresholdPct: 30 }];
        case 'followup':
            if (canDeal) return [{ op: 'damage', id: 'elem-followup', name: '追击', element:'风', ...now, to: 'target',
                amount: Math.max(1, Math.round(n.directDamage * 0.35)) }];
            return [{ op: 'buff', id: 'elem-followup-buff', name: '追击蓄势', ...now, to: toSupport,
                mods: { hit: n.hitBonus }, turns: Math.min(2, n.dotTurns) }];
        case 'evasion':
            return [{ op: 'buff', id: 'elem-eva', name: '残影', ...now, to: toSupport,
                mods: { eva: n.evaBonus }, turns: n.dotTurns }];
        case 'hitBuff':
            return [{ op: 'buff', id: 'elem-hit', name: '蓄锐', ...now, to: toSupport,
                mods: { hit: n.hitBonus }, turns: n.dotTurns }];
        case 'suppress':
            return [{ op: 'control', id: 'elem-suppress', name: '压制', controlKind: 'suppress', ...now, to: 'target',
                resistAttr: 'spi', turns: n.controlTurns, mods: { hit: -n.slowValue, resist: -n.slowValue } }];
        case 'slow':
            return [{ op: 'control', id: 'elem-slow', name: '迟缓', controlKind: 'slow', ...now, to: 'target',
                resistAttr: 'agi', turns: n.controlTurns, mods: { init: -n.slowValue, eva: -n.slowValue } }];
        case 'freeze':
            return [{ op: 'control', id: 'elem-freeze', name: '冻结', controlKind: 'freeze', ...now, to: 'target',
                resistAttr: 'con', turns: n.controlTurns, actions: 1 }];
        case 'stagger':
            return [{ op: 'control', id: 'elem-stagger', name: '失衡', controlKind: 'stagger', ...now, to: 'target',
                resistAttr: 'con', turns: n.controlTurns, mods: { hit: -n.slowValue, eva: -n.slowValue } }];
        case 'confuse':
            return [{ op: 'control', id: 'elem-confuse', name: '幻惑', controlKind: 'confuse', ...now, to: 'target',
                resistAttr: 'spi', turns: n.controlTurns, mods: { hit: -n.slowValue } }];
        case 'chill':
            return [{ op: 'status', id: 'elem-chill', name: '寒意', element: '水', sign: 'neg', ...now, to: 'target',
                chill: true, turns: n.dotTurns,
                mods: { init: -Math.max(1, Math.floor(n.slowValue / 2)), eva: -Math.max(1, Math.floor(n.slowValue / 2)) } }];
        case 'curse':
            return [{ op: 'dot', id: 'elem-curse', name: '灵魂印记', element: '冥', sign: 'neg', ...now, to: 'target',
                dotFlat: Math.max(1, Math.round(n.dotPerTurn * 0.8)), turns: n.dotTurns }];
        case 'armorPen':
            return [{ op: 'debuff', id: 'elem-armorpen', name: '破甲', sign: 'neg', ...now, to: 'target',
                armorPenPct: n.armorPenPct, turns: 2 }];
        case 'healReduce':
            return [{ op: 'debuff', id: 'elem-healreduce', name: '治疗衰减', sign: 'neg', ...now, to: 'target',
                healReducePct: clamp(10 + ctx.levelSum, 10, 50), turns: 2 }];
        case 'resistDown':
            return [{ op: 'debuff', id: 'elem-resistdown', name: '抵抗削弱', sign: 'neg', ...now, to: 'target',
                mods: { resist: -Math.max(1, Math.floor(ctx.levelSum / 4)) }, turns: 2 }];
        case 'hitDown':
            return [{ op: 'debuff', id: 'elem-hitdown', name: '命中下降', sign: 'neg', ...now, to: 'target',
                mods: { hit: -n.hitBonus }, turns: 2 }];
        case 'shield':
            return [{ op: 'shield', id: 'elem-shield', name: '元素护盾', ...now, to: toSupport,
                amount: n.shield, turns: n.shieldTurns }];
        case 'heal':
            return [
                { op: 'heal', id: 'elem-heal', name: '元素治疗', ...now, to: toSupport, amount: n.heal, capPct: 40 },
                { op: 'healOverTime', id: 'elem-regen', name: '持续治疗', ...now, to: toSupport,
                    amount: Math.max(1, n.healOverTime), turns: 2 },
            ];
        case 'cleanse':
            return [{ op: 'cleanse', id: 'elem-cleanse', name: '净化', ...now, to: toSupport, count: 2 }];
        case 'resource':
            return [{ op: 'resource', id: 'elem-resource', name: '元素回能', ...now, to: toSupport,
                resource: 'auto', amount: n.resource }];
        case 'charge':
            return [{ op: 'charge', id: 'elem-charge', name: '蓄势', ...now, to: toSupport, amount: n.charge }];
        case 'mark':
            return [{ op: 'mark', id: 'elem-mark', name: '元素标记', ...now,
                to: (ctx.coreFunction === '功能' && (ctx.friendlyTarget || ctx.environment)) || ctx.rank ? toSupport : 'target',
                turns: n.markTurns }];
        case 'drain':
            return [{ op: 'resource', id: 'elem-drain', name: '元素汲取', ...now, to: toSupport,
                resource: 'auto', amount: n.resource, drain: true }];
        case 'bounce':
            if (!canDeal) return [];
            return [{ op: 'bounce', id: 'elem-bounce', name: '弹射', ...now, to: 'target',
                amount: Math.max(1, Math.round(n.directDamage * 0.5)), maxTargets: 2 }];
        case 'zone': {
            const payload = zonePayload(ctx);
            return [{ op: 'zone', id: 'elem-zone', name: `${ctx.entryName || '元素'}区域`, ...now,
                turns: n.markTurns, zoneSide: ['治疗', '增益'].includes(normalizeCoreFunction(ctx.coreFunction)) ? 'ally' : 'enemy',
                ops: payload }];
        }
        case 'thorns':
            return [{ op: 'buff', id: 'elem-thorns', name: '反震', ...now, to: 'self',
                thornsPct: n.thornsPct, turns: n.dotTurns }];
        case 'counter':
            return [{ op: 'buff', id: 'elem-counter', name: '反击', ...now, to: 'self',
                counterDmg: n.triggerDamage, turns: n.dotTurns }];
        default:
            return [];
    }
}

function zonePayload(ctx) {
    const n = ctx.numbers;
    const fn = normalizeCoreFunction(ctx.coreFunction);
    switch (fn) {
        case '控制':
            return [{ op: 'control', id: 'elem-zone-slow', name: '区域迟缓', controlKind: 'slow', resistAttr: 'agi',
                turns: 1, mods: { init: -n.slowValue, eva: -n.slowValue }, requiresContest: true }];
        case '减益':
            return [{ op: 'debuff', id: 'elem-zone-hitdown', name: '区域压制', sign: 'neg',
                turns: 1, mods: { hit: -n.hitBonus } }];
        case '增益':
            return [{ op: 'buff', id: 'elem-zone-eva', name: '区域护佑', turns: 1, mods: { eva: n.evaBonus } }];
        case '治疗':
            return [{ op: 'healOverTime', id: 'elem-zone-regen', name: '区域回春', turns: 1, amount: Math.max(1, n.healOverTime) }];
        default:
            return [{ op: 'mark', id: 'elem-zone-mark', name: '区域标记', turns: 1 }];
    }
}

function passiveOpsFor(mech, ctx) {
    const n = ctx.numbers;
    const hit = { when: 'onHit', to: 'target' };
    const attacked = { when: 'onAttacked', to: 'target' };
    const self = { when: 'onAttacked', to: 'self' };
    const stat = { when: 'static', to: 'self', permanent: true };
    switch (mech) {
        case 'onHitBurn':
            return [{ op: 'dot', id: 'elem-burn', name: '灼烧', element: '火', sign: 'neg', ...hit, dotFlat: n.dotPerTurn, turns: n.dotTurns }];
        case 'onHitFollowup':
            return [{ op: 'damage', id: 'elem-followup', name: '追击', element:'风', ...hit, amount: n.triggerDamage }];
        case 'onHitChill':
            return [{ op: 'status', id: 'elem-chill', name: '寒意', element: '水', sign: 'neg', ...hit, chill: true, turns: n.dotTurns,
                mods: { init: -Math.max(1, Math.floor(n.slowValue / 2)), eva: -Math.max(1, Math.floor(n.slowValue / 2)) } }];
        case 'onHitCurse':
            return [{ op: 'dot', id: 'elem-curse', name: '灵魂印记', element: '冥', sign: 'neg', ...hit,
                dotFlat: Math.max(1, Math.round(n.dotPerTurn * 0.8)), turns: n.dotTurns }];
        case 'onHitArmorPen':
            return [{ op: 'debuff', id: 'elem-armorpen', name: '破甲', sign: 'neg', ...hit, armorPenPct: n.armorPenPct, turns: 2 }];
        case 'onHitHealReduce':
            return [{ op: 'debuff', id: 'elem-healreduce', name: '治疗衰减', sign: 'neg', ...hit, healReducePct: clamp(10 + ctx.levelSum, 10, 50), turns: 2 }];
        case 'onHitSlow':
            return [{ op: 'control', id: 'elem-slow', name: '迟缓', controlKind: 'slow', ...hit, resistAttr: 'agi', turns: n.controlTurns,
                mods: { init: -n.slowValue, eva: -n.slowValue } }];
        case 'onHitStagger':
            return [{ op: 'control', id: 'elem-stagger', name: '失衡', controlKind: 'stagger', ...hit, resistAttr: 'con', turns: n.controlTurns,
                mods: { hit: -n.slowValue, eva: -n.slowValue } }];
        case 'onHitConfuse':
            return [{ op: 'control', id: 'elem-confuse', name: '幻惑', controlKind: 'confuse', ...hit, resistAttr: 'spi', turns: n.controlTurns, mods: { hit: -n.slowValue } }];
        case 'execute':
            return [{ op: 'execute', id: 'elem-execute', name: '斩杀', ...hit, amount: n.triggerDamage, thresholdPct: 30 }];
        case 'onAttackedShield':
            return [{ op: 'shield', id: 'elem-shield', name: '元素护盾', ...self, amount: n.shield, turns: n.shieldTurns }];
        case 'onAttackedBurn':
            return [{ op: 'dot', id: 'elem-burn', name: '灼烧', element: '火', sign: 'neg', ...attacked, dotFlat: n.dotPerTurn, turns: n.dotTurns }];
        case 'onAttackedChill':
            return [{ op: 'status', id: 'elem-chill', name: '寒意', element: '水', sign: 'neg', ...attacked, chill: true, turns: n.dotTurns,
                mods: { init: -Math.max(1, Math.floor(n.slowValue / 2)), eva: -Math.max(1, Math.floor(n.slowValue / 2)) } }];
        case 'onAttackedCurse':
            return [{ op: 'dot', id: 'elem-curse', name: '灵魂印记', element: '冥', sign: 'neg', ...attacked,
                dotFlat: Math.max(1, Math.round(n.dotPerTurn * 0.8)), turns: n.dotTurns }];
        case 'onAttackedStagger':
            return [{ op: 'control', id: 'elem-stagger', name: '失衡', controlKind: 'stagger', ...attacked, resistAttr: 'con', turns: n.controlTurns,
                mods: { hit: -n.slowValue, eva: -n.slowValue } }];
        case 'staticHit':
            return [{ op: 'buff', id: 'elem-hit', name: '元素命中', ...stat, mods: { hit: n.hitBonus } }];
        case 'staticEva':
            return [{ op: 'buff', id: 'elem-eva', name: '元素闪避', ...stat, mods: { eva: n.evaBonus } }];
        case 'staticInit':
            return [{ op: 'buff', id: 'elem-init', name: '元素先攻', ...stat, mods: { init: n.initBonus } }];
        case 'staticResist':
            return [{ op: 'buff', id: 'elem-resist', name: '元素抵抗', ...stat, mods: { resist: n.resistBonus } }];
        case 'staticThorns':
            return [{ op: 'buff', id: 'elem-thorns', name: '元素反震', ...stat, thornsPct: n.thornsPct }];
        case 'counter':
            return [{ op: 'buff', id: 'elem-counter', name: '元素反击', ...stat, counterDmg: n.triggerDamage }];
        default:
            // 防御性：载体写成被动但机制是主动名时，直接忽略，不把主动伤害塞进常驻。
            return [];
    }
}

/** 生成 ops（带 when）。 */
export function buildOps({ mechanics, numbers, coreFunction, carrier, levelSum, friendlyTarget, rank, entryName, environment }) {
    const passive = PASSIVE_CARRIERS.includes(carrier);
    const ctx = {
        numbers, coreFunction, carrier, levelSum, friendlyTarget: !!friendlyTarget,
        rank: rank || null, entryName: entryName || '', environment: !!environment,
    };
    const ops = [];
    const seen = new Set();
    const push = (op) => {
        const key = [op.op, op.id, op.when, op.to, op.slot || ''].join('|');
        if (seen.has(key)) return;
        seen.add(key);
        ops.push(op);
    };
    for (const m of (mechanics || [])) {
        const produced = passive ? passiveOpsFor(m, ctx) : activeOpsFor(m, ctx);
        produced.forEach(op=>{
            if(op.chill)op.chillTrigger={threshold:2,effect:{
                op:'control',id:'elem-slow',name:'迟缓',controlKind:'slow',to:'target',when:'now',
                resistAttr:'agi',turns:numbers.controlTurns,mods:{init:-numbers.slowValue,eva:-numbers.slowValue},
            }};
            if(op.op==='bounce')op.decay=.8;
            push(op);
        });
    }
    return ops;
}

/* ============================ 时机 / 持续 / 领域 ============================ */

function timingOf(ops, { carrier, coreFunction, rank }) {
    const fn = normalizeCoreFunction(coreFunction);
    const passive = PASSIVE_CARRIERS.includes(carrier);
    const hasControl=ops.some(o=>o.op==='control'||o.chillTrigger?.effect?.op==='control'||o.ops?.some(x=>x.op==='control'));
    const hasOnHit = ops.some(o => o.when === 'onHit');
    const hasOnAttacked = ops.some(o => o.when === 'onAttacked');
    const hasStatic = ops.some(o => o.when === 'static');
    let trigger = '使用时';
    let roll = '自动生效';
    if (rank) {
        trigger = `${rank}生效时（群体）`;
        roll = hasControl
            ? '属性对抗：d20+施法者关联属性+组合修正 vs d20+目标属性+抵抗修正（上限+2/+4）'
            : '自动生效；控制/反制类另做 d20 属性对抗（上限+2/+4）';
    } else if (passive) {
        trigger = hasOnAttacked ? '受击时' : hasOnHit ? '命中时' : '常驻';
        roll = hasControl ? '触发时属性对抗（d20）' : '触发时自动生效';
    } else if (carrier === 'attack' || carrier === 'skill') {
        trigger = fn === '伤害' ? '基础命中后' : '命中后';
        if (fn === '伤害') {
            roll = hasControl
                ? '共用命中 d20；控制另做属性对抗'
                : '共用命中 d20：d20+命中+修正-闪避-修正';
        } else {
            roll = hasControl
                ? '先做命中 d20，控制类另做属性对抗'
                : '命中 d20 后生效';
        }
    } else {
        trigger = '使用时';
        roll = hasControl
            ? '属性对抗：d20+施法者关联属性+组合修正 vs d20+目标属性+抵抗修正'
            : '自动生效（区域内控制另做 d20 属性对抗）';
    }
    return { trigger, roll };
}

function durationOf(ops, { carrier, rank }) {
    if (rank) return '施法者存活期间';
    const active = (ops || []).filter(o => o.when !== 'static');
    const turns = active.flatMap(o=>[num(o.turns,0),num(o.chillTrigger?.effect?.turns,0)]).filter(v=>v>0);
    if (!turns.length) {
        if ((ops || []).some(o => o.when === 'static')) return '常驻';
        return 0;
    }
    return Math.max(...turns);
}

/** 单个前缀档位的 ResolvedEffect 条目。 */
export function buildChainEntry({ elements, tierIndex, combo, numbers, ops, coreFunction, carrier, rank, attribute }) {
    const canonical = canonicalKey(elements);
    const style = String(combo.style || styleForElements(elements));
    const fn = normalizeCoreFunction(coreFunction);
    const { trigger, roll } = timingOf(ops, { carrier, coreFunction: fn, rank });
    const levelSum = (elements || []).reduce((sum, e) => sum + num(e.level), 0);
    return {
        type: 'ResolvedEffect',
        effectId: `element.${canonical}.${tierIndex}`,
        name: String(combo.name || canonical)+(combo.rankRule&&!rank?'（未成位格）':''),
        tier: PREFIXES[tierIndex],
        tierIndex,
        elements: (elements || []).map(e => ({ key: e.key, level: e.level })),
        composition: canonical,
        levelSum,
        style,
        coreFunction: fn,
        summary: describeChainEntry({numbers,ops,rankRule:rank&&combo.rankRule?combo.rankRule:''}),
        rankRule:rank?combo.rankRule||'':'',
        visualDescription:(!rank&&combo.ordinaryVisualDescription)||combo.visualDescription||'',
        numbers,
        ops: ops || [],
        trigger,
        roll,
        duration: durationOf(ops, { carrier, rank }),
        visualId: `element.${canonical}`,
        carrier,
        rank: rank || null,
        group: !!rank,
        attribute: attribute || null,
        valid: true,
    };
}

function chooseOption(list, value) {
    if (!Array.isArray(list) || !list.length) return null;
    let out = list[0];
    if (typeof value === 'number' && Number.isFinite(value)) {
        out = list[Math.max(0, Math.min(list.length - 1, Math.floor(value)))] || list[0];
    } else if (typeof value === 'string' && value.trim()) {
        const name = value.trim();
        out = list.find(o => o.name === name || String(o.name).includes(name)) || list[0];
    }
    return { name: out.name, effect: out.effect || '' };
}

/**
 * 领域/法则/权柄数据。只在纯元素、合适位格时返回 eligible:true。
 * 位格决定可见的候选：领域 → 领域三选一；法则 → 领域 + 法则；权柄 → 领域 + 法则 + 权柄。
 */
export function buildDomainInfo({ elements, rank, numbers, choices = {}, carrier }) {
    const pure = elements.length > 0 && new Set(elements.map(e => e.key)).size === 1;
    if (!pure) return null;
    const el = elements[0].key;
    const domain = DOMAINS[el];
    const promo = PROMOTIONS[el];
    if (!domain || !promo) return null;
    if ((rank === '领域' || rank === '法则' || rank === '权柄')
        && !['attack', 'action', 'skill'].includes(carrier)) {
        return {
            eligible: false,
            rank,
            element: el,
            domainName: domain.name,
            reason: '该载体不能生成领域/法则/权柄',
            group: false,
        };
    }
    if (!rank) {
        return {
            eligible: false,
            element: el,
            domainName: domain.name,
            options: domain.options,
            reason: '未达到位格条件（需四个同元素且全部为Ⅳ，或由领域逐级晋升）',
            group: false,
        };
    }
    const options = { domain: domain.options || [] };
    const choice = { domain: chooseOption(options.domain, choices.domain ?? choices.domainOption) };
    const ruleMods = [{
        flag: DOMAIN_RULES[el].flag,
        name: `${domain.name}·基础规则`,
        effect: domain.rule,
        power: numbers.rulePower,
        source: 'domain',
    }, {
        flag: 'domainOption',
        name: choice.domain ? choice.domain.name : '',
        effect: choice.domain ? choice.domain.effect : '',
        power: numbers.optionPower,
        source: 'domain-option',
    }];
    if (rank === '法则' || rank === '权柄') {
        options.law = promo.law.options || [];
        choice.law = chooseOption(options.law, choices.law ?? choices.lawOption);
        ruleMods.push({
            flag: 'lawRule',
            name: promo.law.name,
            effect: promo.law.effect,
            power: numbers.rulePower,
            source: 'law',
        }, {
            flag: 'lawOption',
            name: choice.law ? choice.law.name : '',
            effect: choice.law ? choice.law.effect : '',
            power: numbers.optionPower,
            source: 'law-option',
        });
    }
    if (rank === '权柄') {
        options.authority = promo.authority.options || [];
        choice.authority = chooseOption(options.authority, choices.authority ?? choices.authorityOption);
        ruleMods.push({
            flag: 'authorityRule',
            name: promo.authority.name,
            effect: promo.authority.effect,
            power: numbers.rulePower,
            source: 'authority',
        }, {
            flag: 'authorityOption',
            name: choice.authority ? choice.authority.name : '',
            effect: choice.authority ? choice.authority.effect : '',
            power: numbers.optionPower,
            source: 'authority-option',
        });
    }
    return {
        eligible: true,
        rank,
        element: el,
        name: rank === '领域' ? domain.name : (rank === '法则' ? promo.law.name : promo.authority.name),
        domainName: domain.name,
        lawName: promo.law.name,
        authorityName: promo.authority.name,
        ruleMods,
        options,
        choice,
        duration: '施法者存活期间',
        group: true,
        carrier,
        visualId: `domain.${el}`,
        visualDescription: (rank==='领域'?domain:rank==='法则'?promo.law:promo.authority).visualDescription,
    };
}

/** 位格判定：领域 Ⅳ×4；法则 Ⅴ×5（需晋升标记）；权柄 Ⅵ×6（需晋升标记）。 */
export function rankOf(elements, promotion) {
    const tier = elements.length;
    if (!tier) return null;
    const pure = new Set(elements.map(e => e.key)).size === 1;
    if (!pure) return null;
    const allLevel = lv => elements.every(e => num(e.level) === lv);
    if (tier === 4 && allLevel(4)) return '领域';
    if (tier === 5 && allLevel(5)) {
        if (promotion === true || promotion === '法则' || promotion === 'law') return '法则';
        return { error: '五元素纯系只能由同元素领域晋升为法则' };
    }
    if (tier === 6 && allLevel(6)) {
        if (promotion === true && !elements.every(e => num(e.level) === 6)) return { error: '权柄晋升需要全部为Ⅵ元素' };
        if (promotion === true || promotion === '权柄' || promotion === 'authority') return '权柄';
        return { error: '六元素纯系只能由同元素法则晋升为权柄' };
    }
    if (tier === 5 && pure) return { error: '纯元素五连只能通过同元素领域晋升获得法则' };
    if (tier === 6 && pure) return { error: '纯元素六连只能通过同元素法则晋升获得权柄' };
    return null;
}

export { styleContestModifier, targetCoefficient, styleCoefficient, clamp };
