/**
 * tools/test_element_resolver.mjs
 * 元素解析器验收：2–6 元素全组合、首元素/槽位校验、数值公式、位格与载体边界。
 */
import assert from 'node:assert/strict';
import {
    resolveElements, parseElements, resolveOrError, extractElementsFromText, cardElementInfo,
} from '../src/element_resolver.js';
import {
    COMBINATIONS, ELEMENT_COMBINATION_COUNTS, ELEMENTS, ELEMENT_BY_KEY, ELEMENT_TO_ATTRIBUTE,
    POINTS, RARITY_SLOTS, PAIR_VARIANTS,
} from '../src/element_data.js';
import { validateResolvedEffect, describeResolvedEffect } from '../src/resolved_effect.js';

const ok = (cond, msg) => assert.ok(cond, msg);
const eq = (a, b, msg) => assert.deepEqual(a, b, msg);
const throws = (fn, re, msg) => assert.throws(fn, re, msg);
const elementsOf = (key, level = 3) => [...key].map(k => ({ key: k, level }));
const attrOf = key => ELEMENT_TO_ATTRIBUTE[key[0]];

/* ---------- [1] 文本解析 ---------- */
{
    eq(parseElements('Ⅲ风 Ⅲ水 Ⅲ水').map(e => [e.key, e.level]), [['风', 3], ['水', 3], ['水', 3]]);
    eq(parseElements('Ⅲ风Ⅲ水Ⅲ水').map(e => e.level), [3, 3, 3]);
    eq(parseElements('Ⅲ火 2水').map(e => e.level), [3, 2]);
    eq(parseElements('3fire 2water').map(e => e.key), ['火', '水']);
    eq(parseElements(['Ⅲ风', { key: '水', level: 3 }]).map(e => e.key), ['风', '水']);
    eq(parseElements('风Ⅲ 水Ⅲ').map(e => e.level), [3, 3]);
    eq(parseElements('元素：Ⅲ风 Ⅱ水').map(e => e.key), ['风', '水']);
    throws(() => parseElements(''), /元素不能为空/);
    throws(() => parseElements('Ⅶ风'), /无法识别|无法解析/);
    throws(() => parseElements('Ⅲ风 描述文字'), /无法识别/);
    throws(() => parseElements({ key: '火', level: 9 }), /等级无效/);
    eq(extractElementsFromText('效果\n元素：Ⅲ风 Ⅲ水 Ⅲ水\n描述：霜刃').map(e => e.key), ['风', '水', '水']);
    eq(extractElementsFromText('没有元素行'), null);
    eq(cardElementInfo({ effectText: '元素：Ⅱ火 Ⅱ风' }).has, true);
    eq(cardElementInfo({ fields: { 元素: 'Ⅱ火 Ⅱ风' } }).has, true);
    eq(cardElementInfo({ effectText: '元素：Ⅶ火' }).elements, null);
    eq(cardElementInfo({ effectText: '元素：Ⅶ火' }).error != null, true);
    eq(cardElementInfo({ name: '普通物品' }).has, false);
}

/* ---------- [2] 交接方案验收样例 ---------- */
{
    const r = resolveElements({
        attribute: '敏捷', elements: 'Ⅲ风 Ⅲ水 Ⅲ水', coreFunction: '伤害', targetCount: 3,
    });
    eq(r.effectChain.length, 2);
    eq(r.effectChain[0].name, '霜暴');
    eq(r.effectChain[0].tier, '1.2');
    eq(r.effectChain[0].levelSum, 6);
    eq(r.effectChain[0].style, '远程机动');
    eq(r.effectChain[1].name, '霜暴回廊');
    eq(r.effectChain[1].tier, '1.2.3');
    eq(r.effectChain[1].levelSum, 9, 'Ⅲ风+Ⅲ水+Ⅲ水 = 9（交接文档里的 8 是笔误）');
    eq(r.effectChain[1].style, '远程机动');
    eq(r.effectChain[0].numbers.directDamage, 83);
    eq(r.effectChain[1].numbers.directDamage, 108);
    eq(r.effectChain[0].effectId, 'element.风水.2');
    eq(r.effectChain[1].effectId, 'element.风水水.3');
    ok(/d20/.test(r.effectChain[0].roll), 'roll 必须写出 d20 规则');
    ok(r.effectChain[0].trigger && r.effectChain[0].duration > 0 && r.effectChain[0].visualId);
    ok(r.summary.includes('霜暴') && r.summary.includes('霜暴回廊'));
    eq(r.name, '霜暴回廊');
    eq(r.levelSum, 9);
    eq(validateResolvedEffect(r).ok, true);
    ok(describeResolvedEffect(r).some(line => line.includes('霜暴回廊')));
    // 确定性：同样输入两次结果完全一致，不重掷组合
    eq(JSON.parse(JSON.stringify(resolveElements({
        attribute: '敏捷', elements: 'Ⅲ风 Ⅲ水 Ⅲ水', coreFunction: '伤害', targetCount: 3,
    }))), JSON.parse(JSON.stringify(r)));
    // 首元素与关联属性不符
    throws(() => resolveElements({ attribute: '力量', elements: 'Ⅲ风 Ⅲ水' }), /首元素/);
    // 槽位与品质不符
    throws(() => resolveElements({ elements: 'Ⅲ风 Ⅲ水', rarity: '稀有' }), /槽位/);
    // 目标系数：3 名 vs 单体
    const one = resolveElements({ attribute: '敏捷', elements: 'Ⅲ风 Ⅲ水 Ⅲ水', coreFunction: '伤害', targetCount: 1 });
    ok(r.effectChain[0].numbers.directDamage < one.effectChain[0].numbers.directDamage);
    ok(one.effectChain[1].numbers.directDamage > 0);
}

/* ---------- [3] 全部 456 种组合可解析 ---------- */
{
    eq(ELEMENT_COMBINATION_COUNTS, { 2: 15, 3: 35, 4: 70, 5: 126, 6: 210 });
    eq(Object.keys(COMBINATIONS).length, 456);
    let checked = 0;
    for (const [key, combo] of Object.entries(COMBINATIONS)) {
        const pure = new Set(key).size === 1;
        const tier = key.length;
        let level = 3;
        let promotion;
        if (pure && tier === 4) level = 4;            // 纯四Ⅳ = 领域
        else if (pure && tier === 5) { level = 5; promotion = '法则'; }
        else if (pure && tier === 6) { level = 6; promotion = '权柄'; }
        const elements = elementsOf(key, level);
        const r = resolveElements({
            elements, attribute: attrOf(key), coreFunction: '伤害', carrier: 'attack', targetCount: 1, promotion,
        });
        eq(r.valid, true, key);
        eq(r.name, combo.name, `${key} 名称必须来自组合库`);
        eq(r.style, combo.style, `${key} 流派`);
        eq(r.levelSum, level * tier, `${key} 等级总和`);
        eq(r.effectChain.length, tier - 1, `${key} 前缀条数`);
        eq(validateResolvedEffect(r).ok, true, `${key} ResolvedEffect 字段`);
        const chainIds = new Set();
        r.effectChain.forEach((e, i) => {
            eq(e.tierIndex, i + 2, key);
            ok(e.numbers && typeof e.numbers.directDamage === 'number', key);
            ok(e.numbers.directDamage > 0, `${key} ${e.tier} 直接伤害`);
            ok(Array.isArray(e.ops) && e.ops.length > 0, `${key} ${e.tier} 必须有可结算操作`);
            ok(e.summary && e.trigger && e.roll && e.visualId, key);
            ok(!chainIds.has(e.effectId), `同一张卡内 effectId 重复：${e.effectId}`);
            chainIds.add(e.effectId);
        });
        if (pure && tier === 4) {
            eq(r.rank, '领域', key);
            eq(r.domain.eligible, true, key);
            ok(r.effectChain.every(e => e.group === true), key);
        } else if (pure && tier === 5) {
            eq(r.rank, '法则', key);
            ok(r.effectChain.every(e => e.group === true), key);
            ok(r.domain.choice.domain && r.domain.choice.law, key);
        } else if (pure && tier === 6) {
            eq(r.rank, '权柄', key);
            ok(r.domain.choice.domain && r.domain.choice.law && r.domain.choice.authority, key);
        } else {
            eq(r.rank, null, `${key} 复合组合不是位格`);
        }
        checked++;
    }
    eq(checked, 456);
}

/* ---------- [4] 数值曲线与文档缺口 ---------- */
{
    let prev = 0;
    for (let lv = 1; lv <= 36; lv++) {
        ok(POINTS[lv] > prev, `点数曲线必须严格递增，断在 ${lv}`);
        prev = POINTS[lv];
    }
    eq(POINTS[12], 1950);
    eq(POINTS[13], 2100, '12/13 级重复已修正');
    eq(POINTS[6], 750);
    eq(POINTS[36], 56000);
    // 4 元素设计文档漏掉/重复的 3 个规范组合已按同规格补全
    eq(COMBINATIONS['火风土土'].name, '熔砂镇岳');
    eq(COMBINATIONS['火风水水'].name, '蒸霜千羽');
    eq(COMBINATIONS['火土水水'].name, '熔冰守潮');
    eq(COMBINATIONS['火水水冥'].name, '灰潮霜焰');
    eq(COMBINATIONS['风水水冥'].name, '深潮幻境');
    eq(COMBINATIONS['土水水冥'].name, '冰墓潮墙');
    // 纯元素五/六连是晋升专属名
    eq(COMBINATIONS['火火火火火'].name, '炼狱法则');
    eq(COMBINATIONS['火火火火火火'].name, '燎原权柄');
}

/* ---------- [5] 位格门槛与晋升 ---------- */
{
    const domain = resolveElements({
        elements: 'Ⅳ火 Ⅳ火 Ⅳ火 Ⅳ火', rarity: '史诗', coreFunction: '伤害', carrier: 'attack',
        targetMode: '全体敌方', domainOption: '熔心',
    });
    eq(domain.rank, '领域');
    eq(domain.domain.choice.domain.name, '熔心');
    eq(domain.domain.options.domain.length, 3);
    eq(domain.effectChain.every(e => e.group), true);
    eq(domain.targetCount, 'all');
    // 未到 Ⅳ 的纯四不是领域
    const notDomain = resolveElements({ elements: 'Ⅲ火 Ⅲ火 Ⅲ火 Ⅲ火', coreFunction: '伤害', carrier: 'attack' });
    eq(notDomain.rank, null);
    eq(notDomain.domain.eligible, false);
    // 混合四元素不是领域
    const mixed = resolveElements({ elements: 'Ⅳ火 Ⅳ火 Ⅳ火 Ⅳ水', coreFunction: '伤害', carrier: 'attack' });
    eq(mixed.rank, null);
    eq(mixed.domain, null);
    // 武器/防具/饰品/被动/消耗品不能生成领域
    for (const carrier of ['weapon', 'armor', 'accessory', 'passive', 'consumable']) {
        const r = resolveElements({ elements: 'Ⅳ火 Ⅳ火 Ⅳ火 Ⅳ火', coreFunction: '伤害', carrier });
        eq(r.rank, null, carrier);
        eq(r.domain.eligible, false, carrier);
        ok(/不能生成/.test(r.domain.reason), carrier);
    }
    // 纯五/六元素普通生成必须拒绝
    throws(() => resolveElements({ elements: 'Ⅴ火 Ⅴ火 Ⅴ火 Ⅴ火 Ⅴ火', coreFunction: '伤害' }), /晋升|法则/);
    throws(() => resolveElements({ elements: 'Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火', coreFunction: '伤害' }), /晋升|权柄/);
    throws(() => resolveElements({ elements: 'Ⅴ火 Ⅴ火 Ⅴ火 Ⅴ火 Ⅴ火', promotion: '权柄' }), /法则/);
    throws(() => resolveElements({ elements: 'Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火 Ⅵ火', promotion: '法则' }), /权柄/);
    // 法则 / 权柄：保留领域并追加群体效果
    const law = resolveElements({
        elements: 'Ⅴ水 Ⅴ水 Ⅴ水 Ⅴ水 Ⅴ水', rarity: '传说', coreFunction: '伤害', carrier: 'attack',
        targetMode: '全体敌方', promotion: '法则', lawOption: '镜湖律',
    });
    eq(law.rank, '法则');
    eq(law.name, '寒渊法则');
    eq(law.effectChain.length, 4);
    eq(law.effectChain.every(e => e.group), true);
    eq(law.domain.choice.law.name, '镜湖律');
    eq(law.domain.choice.domain.name, '绝对零度', '领域候选默认取第一个');
    ok(law.domain.ruleMods.some(r => r.source === 'law' && r.name === '寒渊法则'));
    const authority = resolveElements({
        elements: 'Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥', rarity: '神话', coreFunction: '增益', carrier: 'action',
        targetMode: '全体友方', promotion: '权柄', authorityOption: '无光敕令',
    });
    eq(authority.rank, '权柄');
    eq(authority.name, '无光权柄');
    eq(authority.effectChain.length, 5);
    eq(authority.effectChain.every(e => e.group), true);
    eq(authority.domain.choice.authority.name, '无光敕令');
    eq(authority.domain.choice.law.name, '魂灯律');
}

/* ---------- [6] 载体边界：动作不产生即时攻击伤害 ---------- */
{
    const actionDamage = resolveElements({
        attribute: '敏捷', elements: 'Ⅲ风 Ⅲ水 Ⅲ水', coreFunction: '伤害', carrier: 'action',
        targetMode: '3名敌方',
    });
    eq(actionDamage.effectChain.every(e => e.numbers.directDamage === 0), true);
    ok(actionDamage.effectChain.some(e => e.ops.length > 0));
    const consumable = resolveElements({ elements: 'Ⅱ火 Ⅱ火', coreFunction: '伤害', carrier: 'consumable' });
    eq(consumable.effectChain.every(e => e.numbers.directDamage === 0), true);
    for (const carrier of ['weapon', 'armor', 'accessory', 'passive']) {
        const r = resolveElements({ elements: 'Ⅱ火 Ⅱ风', coreFunction: '伤害', carrier });
        eq(r.effectChain.every(e => e.numbers.directDamage === 0), true, carrier);
        if(carrier==='passive')ok(r.effectChain[0].ops.length > 0, carrier);
        else eq(r.gear.checks,{str:1,agi:1});
        ok(r.effectChain[0].ops.every(o => o.when && o.when !== 'now'), `${carrier} 只能走常驻/触发`);
    }
    throws(() => resolveElements({ elements: 'Ⅱ火 Ⅱ火', carrier: 'material' }), /材料不进入战斗/);
    throws(() => resolveElements({ elements: 'Ⅱ火 Ⅱ火', carrier: 'half' }), /半成品不进入战斗/);
    // 动作增益 / 治疗 / 控制
    const buff = resolveElements({ elements: 'Ⅲ土 Ⅲ土', coreFunction: '增益', carrier: 'action', targetMode: '自身' });
    ok(buff.effectChain[0].numbers.shield > 0);
    ok(buff.effectChain[0].ops.some(o => o.op === 'shield'));
    eq(buff.effectChain[0].numbers.shield, 488, '750 × 0.65 = 488');
    const heal = resolveElements({ elements: 'Ⅲ水 Ⅲ水', coreFunction: '治疗', carrier: 'action', targetMode: '单体友方' });
    ok(heal.effectChain[0].numbers.heal > 0);
    ok(heal.effectChain[0].ops.some(o => o.op === 'heal'));
    const control = resolveElements({ elements: 'Ⅲ水 Ⅲ水', coreFunction: '控制', carrier: 'action', targetMode: '3名敌方' });
    ok(control.effectChain[0].ops.some(o => o.op === 'control'));
    ok(/d20/.test(control.effectChain[0].roll));
    const twoAllies = resolveElements({ elements: 'Ⅲ土 Ⅲ土', coreFunction: '增益', carrier: 'action', targetMode: '2名友方' });
    eq(twoAllies.targetCount, 2);
    eq(twoAllies.friendlyTarget, true);
    eq(twoAllies.effectChain[0].ops.find(o => o.op === 'shield').to, 'target');
}

/* ---------- [7] 15 种双元素母题的载体变体齐全 ---------- */
{
    const pairs = ['火火', '风风', '土土', '水水', '冥冥', '火风', '火土', '火水', '火冥', '风土', '风水', '风冥', '土水', '土冥', '水冥'];
    eq(Object.keys(PAIR_VARIANTS).length, 15);
    for (const pair of pairs) {
        const v = PAIR_VARIANTS[pair];
        ok(v, pair);
        for (const fn of ['伤害', '控制', '治疗', '增益', '减益', '功能']) {
            ok(Array.isArray(v[fn]) && v[fn].length > 0, `${pair}.${fn}`);
            const r = resolveElements({
                elements: elementsOf(pair, 3), attribute: attrOf(pair), coreFunction: fn,
                carrier: 'action', targetMode: fn === '治疗' || fn === '增益' ? '单体友方' : '3名敌方',
            });
            ok(r.effectChain[0].ops.length > 0, `${pair} 动作 ${fn} 没有生成操作`);
        }
        for (const carrier of ['passive', 'weapon', 'armor', 'accessory']) {
            ok(Array.isArray(v[carrier]) && v[carrier].length > 0, `${pair}.${carrier}`);
            const r = resolveElements({ elements: elementsOf(pair, 3), attribute: attrOf(pair), carrier });
            if(carrier==='passive')ok(r.effectChain[0].ops.length>0);
            else eq(r.effectChain[0].motif,pair);
            ok(r.effectChain[0].ops.every(o => o.when && o.when !== 'now'), `${pair} ${carrier}`);
        }
    }
}

/* ---------- [8] 基础边界与失败占位 ---------- */
{
    eq(resolveOrError({elements:'Ⅲ火',rarity:'普通'}).ok,false);
    const single = resolveElements({ elements: 'Ⅰ火', rarity: '普通', coreFunction: '伤害', carrier: 'attack' });
    eq(single.valid, true);
    eq(single.effectChain.length, 0);
    eq(single.name, '元素基础效果');
    eq(single.effectId, 'element.火.1');
    const bad = resolveOrError({ elements: 'Ⅶ风' });
    eq(bad.ok, false);
    eq(bad.effect.valid, false);
    eq(bad.effect.invalidReason, '元素组合未识别');
    eq(bad.effect.effectChain.length, 0);
    // 目标/载体默认
    const defaultCarrier = resolveElements({ elements: 'Ⅱ火 Ⅱ风', coreFunction: '伤害' });
    eq(defaultCarrier.effectChain[0].numbers.directDamage > 0, true);
    eq(ELEMENTS.fire.style, '近战爆发');
    eq(ELEMENT_BY_KEY['水'].attribute, '智力');
    eq(RARITY_SLOTS['神话'], 6);
}

console.log('元素解析器测试通过：456 种组合、载体边界、位格门槛与数值公式全部覆盖');
