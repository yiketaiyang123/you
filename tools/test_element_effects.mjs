/**
 * tools/test_element_effects.mjs
 * 效果展开验收：数值公式、核心功能边界、载体 ops、双元素母题与位格预算。
 */
import assert from 'node:assert/strict';
import { resolveElements } from '../src/element_resolver.js';
import {
    COMBINATIONS, ELEMENT_TO_ATTRIBUTE, POINTS, DIRECT_DAMAGE_COEFFICIENT,
    targetCoefficient, styleCoefficient, PAIR_VARIANTS, RARITY_SLOTS,
} from '../src/element_data.js';

const ok = (cond, msg) => assert.ok(cond, msg);
const eq = (a, b, msg) => assert.deepEqual(a, b, msg);
const elementsOf = (key, level = 3) => [...key].map(k => ({ key: k, level }));
const attrOf = key => ELEMENT_TO_ATTRIBUTE[key[0]];

/* ---------- [1] 数值公式对全部组合成立 ---------- */
{
    for (const [key, combo] of Object.entries(COMBINATIONS)) {
        const pure = new Set(key).size === 1;
        const tier = key.length;
        let level = 3, promotion;
        if (pure && tier === 4) level = 4;
        else if (pure && tier === 5) { level = 5; promotion = '法则'; }
        else if (pure && tier === 6) { level = 6; promotion = '权柄'; }
        const r = resolveElements({
            elements: elementsOf(key, level), attribute: attrOf(key), coreFunction: '伤害',
            carrier: 'attack', targetCount: 3, promotion,
        });
        const last = r.effectChain[r.effectChain.length - 1];
        const budget = POINTS[last.levelSum];
        const rankScale = (pure && tier >= 4) ? 0.6 : 1;
        const targetCoef = (pure && tier >= 4) ? targetCoefficient(Infinity) : targetCoefficient(3);
        const expected = Math.round(budget * DIRECT_DAMAGE_COEFFICIENT[tier] * targetCoef * styleCoefficient(last.style) * rankScale);
        eq(last.numbers.budget, budget, key);
        eq(last.numbers.directDamage, expected, `${key} 直接伤害公式`);
        eq(last.numbers.dotTurns, Math.max(2, Math.min(5, 1 + Math.floor(last.levelSum / 12))), key);
        eq(last.numbers.shieldTurns, Math.max(2, Math.min(5, 2 + Math.floor(last.levelSum / 14))), key);
        ok(last.numbers.contestBonus >= -1 && last.numbers.contestBonus <= 8, `${key} 对抗修正必须有界`);
        // 同一张卡内每条前缀都按自己的等级总和算，不沿用整张卡
        r.effectChain.forEach((e, i) => {
            eq(e.levelSum, (i + 2) * level, `${key} ${e.tier} 独立等级总和`);
            eq(e.numbers.budget, POINTS[(i + 2) * level], `${key} ${e.tier} 独立预算`);
        });
    }
}

/* ---------- [2] 动作技能不产生即时攻击伤害 ---------- */
{
    for (const fn of ['伤害', '治疗', '控制', '增益', '减益', '功能']) {
        const r = resolveElements({
            elements: elementsOf('风水', 3), attribute: attrOf('风水'), coreFunction: fn,
            carrier: 'action', targetMode: fn === '治疗' || fn === '增益' ? '单体友方' : '3名敌方',
        });
        for (const e of r.effectChain) {
            eq(e.numbers.directDamage, 0, `动作 ${fn}`);
            ok(!e.ops.some(o => ['damage', 'execute', 'bounce'].includes(o.op)), `动作 ${fn} 不得有即时伤害 op`);
        }
    }
}

/* ---------- [3] 六种核心功能各自覆盖允许的操作 ---------- */
{
    const make = (fn, target = '3名敌方') => resolveElements({
        elements: elementsOf('火水', 3), attribute: attrOf('火水'), coreFunction: fn, carrier: 'action', targetMode: target,
    }).effectChain[0];
    const damage = resolveElements({
        elements: elementsOf('火水', 3), attribute: attrOf('火水'), coreFunction: '伤害', carrier: 'attack', targetMode: '3名敌方',
    }).effectChain[0];
    ok(damage.ops.some(o => o.op === 'dot'), '伤害主题火水应带灼烧');
    ok(damage.numbers.directDamage > 0);
    const heal = make('治疗', '单体友方');
    ok(heal.ops.some(o => o.op === 'heal') && heal.numbers.heal > 0);
    ok(heal.ops.every(o => o.op !== 'damage'));
    const control = make('控制');
    ok(control.ops.some(o => o.op === 'control'));
    const buff = make('增益', '单体友方');
    ok(buff.ops.some(o => o.op === 'shield' || o.op === 'buff' || o.op === 'charge' || o.op === 'resource'));
    const debuff = make('减益');
    ok(debuff.ops.some(o => o.op === 'debuff' || o.op === 'dot'));
    const utility = make('功能');
    ok(utility.ops.some(o => o.op === 'mark' || o.op === 'zone'));
    const envUtility = resolveElements({
        elements: elementsOf('火火', 3), attribute: attrOf('火火'), coreFunction: '功能',
        carrier: 'action', targetMode: '环境',
    }).effectChain[0];
    ok(envUtility.ops.some(o => o.op === 'mark' && o.to === 'self'), '环境牌没有目标对象时，标记落在自身/区域上');
    eq(envUtility.trigger, '使用时');
    eq(control.roll.includes('d20'), true);
    eq(heal.roll, '自动生效（区域内控制另做 d20 属性对抗）');
}

/* ---------- [4] 双元素母题关键机制 ---------- */
{
    const cases = [
        ['火火', '伤害', 'dot', '灼烧'],
        ['风风', '伤害', 'damage', '追击'],
        ['土土', '控制', 'control', '失衡'],
        ['水水', '控制', 'control', '冻结'],
        ['冥冥', '伤害', 'dot', '灵魂印记'],
        ['风水', '伤害', 'bounce', '弹射'],
        ['水冥', '伤害', 'dot', '灵魂印记'],
        ['火冥', '伤害', 'execute', '斩杀'],
        ['火土', '伤害', 'debuff', '破甲'],
        ['风冥', '控制', 'control', '幻惑'],
    ];
    for (const [pair, fn, op, opName] of cases) {
        const r = resolveElements({
            elements: elementsOf(pair, 3), attribute: attrOf(pair), coreFunction: fn,
            carrier: 'attack', targetMode: '单体敌方',
        });
        const chain = r.effectChain[0];
        ok(chain.ops.some(o => o.op === op && o.name === opName), `${pair} ${fn} 应包含 ${opName}`);
    }
    // 火火 增益 = 蓄势 + 命中
    const buff = resolveElements({
        elements: elementsOf('火火', 3), attribute: attrOf('火火'), coreFunction: '增益', carrier: 'action', targetMode: '自身',
    }).effectChain[0];
    ok(buff.ops.some(o => o.op === 'charge' && o.name === '蓄势'));
    ok(buff.ops.some(o => o.op === 'buff' && o.id === 'elem-hit'));
    // 土土 增益 = 护盾
    const shield = resolveElements({
        elements: elementsOf('土土', 3), attribute: attrOf('土土'), coreFunction: '增益', carrier: 'action', targetMode: '自身',
    }).effectChain[0];
    eq(shield.numbers.shield, 488);
    eq(shield.ops.find(o => o.op === 'shield').amount, 488);
}

/* ---------- [5] 载体边界：治疗/护盾/控制/直接伤害 ---------- */
{
    // 单体 vs 全体系数
    const one = resolveElements({ elements: elementsOf('火风', 3), attribute: attrOf('火风'), coreFunction: '伤害', carrier: 'attack', targetCount: 1 }).effectChain[0].numbers.directDamage;
    const two = resolveElements({ elements: elementsOf('火风', 3), attribute: attrOf('火风'), coreFunction: '伤害', carrier: 'attack', targetCount: 2 }).effectChain[0].numbers.directDamage;
    const three = resolveElements({ elements: elementsOf('火风', 3), attribute: attrOf('火风'), coreFunction: '伤害', carrier: 'attack', targetCount: 3 }).effectChain[0].numbers.directDamage;
    const all = resolveElements({ elements: elementsOf('火风', 3), attribute: attrOf('火风'), coreFunction: '伤害', carrier: 'attack', targetCount: Infinity }).effectChain[0].numbers.directDamage;
    ok(one > two && two > three && three > all, '目标系数应递减');
    // 治疗上限 40%
    const heal = resolveElements({ elements: elementsOf('水水', 3), attribute: attrOf('水水'), coreFunction: '治疗', carrier: 'action', targetMode: '单体友方' }).effectChain[0];
    eq(heal.ops.find(o => o.op === 'heal').capPct, 40);
    ok(heal.ops.some(o => o.op === 'healOverTime'));
    // 控制持续：等级总和 6 → 2 回合，18+ → 3 回合
    eq(resolveElements({ elements: elementsOf('水水', 3), attribute: attrOf('水水'), coreFunction: '控制', carrier: 'action', targetMode: '3名敌方' }).effectChain[0].numbers.controlTurns, 2);
    eq(resolveElements({ elements: 'Ⅵ水 Ⅵ水 Ⅵ水 Ⅵ水 Ⅵ水 Ⅵ水', coreFunction: '控制', carrier: 'action', promotion: '权柄', targetMode: '全体敌方' }).effectChain.at(-1).numbers.controlTurns, 3);
    // 消耗品 / 装备 / 被动没有直接伤害，且只产生允许的 when
    for (const carrier of ['consumable', 'weapon', 'armor', 'accessory', 'passive']) {
        const r = resolveElements({ elements: 'Ⅲ火 Ⅲ风', coreFunction: '伤害', carrier });
        for (const e of r.effectChain) {
            eq(e.numbers.directDamage, 0, carrier);
            if (carrier !== 'consumable') ok(e.ops.every(o => o.when && o.when !== 'now'), carrier);
        }
        if (carrier === 'consumable') ok(r.effectChain[0].ops.length > 0, '消耗品也要有一次性动作效果');
        if (carrier === 'armor') ok(r.effectChain[0].ops.some(o => ['shield', 'thorns', 'control'].includes(o.op)), '防具只做护盾/反震/受击反制');
        if (carrier === 'accessory') ok(r.effectChain[0].ops.every(o => o.op === 'buff' || o.op === 'debuff' || o.op === 'resource'), '饰品只做属性/资源/控制类');
    }
    // 动作技能 + 伤害核心功能：有持续伤害但不产生即时伤害
    const actionDamage = resolveElements({
        elements: elementsOf('风水', 3), attribute: attrOf('风水'), coreFunction: '伤害', carrier: 'action', targetMode: '3名敌方',
    });
    eq(actionDamage.effectChain[0].numbers.directDamage, 0);
    ok(actionDamage.effectChain[0].ops.some(o => o.op === 'status' || o.op === 'debuff' || o.op === 'control'));
}

/* ---------- [6] 位格预算：群体 + 直接伤害 60% + 规则旗标 ---------- */
{
    const r = resolveElements({
        elements: 'Ⅳ火 Ⅳ火 Ⅳ火 Ⅳ火', rarity: '史诗', coreFunction: '伤害', carrier: 'attack',
        targetMode: '全体敌方',
    });
    eq(r.effectChain.every(e => e.group), true);
    eq(r.targetCount, 'all');
    // 领域直接伤害采用群体目标系数 × 0.6 的位格预算（逐条按自己的等级总和计算）
    for (const e of r.effectChain) {
        const expect = Math.round(e.numbers.budget * e.numbers.directCoefficient * 0.45 * e.numbers.styleCoefficient * 0.6);
        eq(e.numbers.directDamage, expect, `${e.tier} 领域预算`);
    }
    eq(r.domain.ruleMods.find(x => x.source === 'domain').flag, 'burnSpread');
    eq(r.domain.ruleMods.find(x => x.source === 'domain-option').name, '燎原');
    eq(r.domain.options.domain.map(x => x.name), ['燎原', '熔心', '焚誓']);
    // 冷却/持续：位格持续到施法者死亡，链条目落盘
    for (const e of r.effectChain) eq(e.duration, '施法者存活期间');
    // 五元素法则保留领域三条并在第五条追加；六元素权柄继续追加
    const law = resolveElements({ elements: 'Ⅴ风 Ⅴ风 Ⅴ风 Ⅴ风 Ⅴ风', coreFunction: '伤害', carrier: 'attack', promotion: '法则', targetMode: '全体敌方' });
    eq(law.effectChain.length, 4);
    eq(law.domain.ruleMods.some(x => x.flag === 'windMomentum'), true);
    eq(law.domain.ruleMods.some(x => x.source === 'law' && x.name === '天行法则'), true);
    const auth = resolveElements({ elements: 'Ⅵ土 Ⅵ土 Ⅵ土 Ⅵ土 Ⅵ土 Ⅵ土', coreFunction: '伤害', carrier: 'attack', promotion: '权柄', targetMode: '全体敌方' });
    eq(auth.effectChain.length, 5);
    eq(auth.domain.ruleMods.some(x => x.source === 'authority' && x.name === '山海权柄'), true);
    eq(auth.domain.ruleMods.some(x => x.flag === 'rockArmor'), true);
    // 法则/权柄的对抗修正上限在数据里写明（引擎按位格说明）
    ok(auth.effectChain.every(e => /上限\+2\/\+4/.test(e.roll)), '权柄 roll 应声明对抗上限');
}

/* ---------- [7] 触发、持续、可视化标识 ---------- */
{
    const attack = resolveElements({ elements: elementsOf('风水', 3), attribute: attrOf('风水'), coreFunction: '伤害', carrier: 'attack', targetMode: '3名敌方' }).effectChain[0];
    ok(attack.trigger === '基础命中后');
    ok(attack.roll.includes('共用命中 d20'));
    ok(attack.duration > 0);
    eq(attack.visualId, 'element.风水');
    const action = resolveElements({ elements: elementsOf('风水', 3), attribute: attrOf('风水'), coreFunction: '控制', carrier: 'action', targetMode: '3名敌方' }).effectChain[0];
    eq(action.trigger, '使用时');
    ok(action.ops.some(o => o.op === 'zone'), '风水控制动作应布置区域');
    const zoneOp = action.ops.find(o => o.op === 'zone');
    ok(Array.isArray(zoneOp.ops) && zoneOp.ops.length > 0);
    const equip = resolveElements({ elements: elementsOf('火风', 3), attribute: attrOf('火风'), carrier: 'weapon' }).effectChain[0];
    ok(equip.ops.some(o => o.when === 'onHit') && equip.ops.some(o => o.when === 'static'));
    ok(equip.trigger === '命中时');
    ok(['常驻', '命中时'].includes(equip.duration) || typeof equip.duration === 'number');
    // 套装/双元素变体表完整
    eq(Object.keys(PAIR_VARIANTS).length, 15);
    eq(RARITY_SLOTS['普通'], 1);
}

console.log('元素效果展开测试通过：数值公式、功能边界、载体与位格预算全部覆盖');
