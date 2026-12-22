/**
 * tools/test_element_combat_integration.mjs
 * 元素组合 → combat-v7 的真实接线回归：
 *   1) 原有覆盖：结构化元素技能 → cardsOf → 真实元素组合链
 *   2) 新协议原始中文键装备（未经适配层直达引擎）：品质槽位 / 首元素 / 等级校验；
 *      非法（元素数量≠品质、首元素不符、等级超限）仍被拒且原因可读
 *   3) 原始中文键技能/装备进入真实战斗：出牌扣 SP + 走元素组合结算 + 防具元素常驻编译
 */
import assert from 'node:assert/strict';
import {
    cardsOf, createBattle, createFighter, playCard, resolveCardEffect, resolveSpecToEffect,
} from '../src/combat-v7.js';

const original = cardsOf({ id: 'p', attr: 'agi', skills: [{ name: '霜暴', kind: 'atk', power: 100, elements: 'Ⅲ风 Ⅲ水 Ⅲ水', quality: '稀有' }] });
const oc = original.find(x => x.name === '霜暴');
assert.equal(oc.resolvedEffect.effectChain[1].name, '霜暴回廊');
console.log('combat element card integration passed');

let pass = 0;
function ok(cond, msg, detail) {
    assert.ok(cond, msg + (detail === undefined ? '' : ' → ' + JSON.stringify(detail)));
    pass++; console.log('  ✓ ' + msg);
}
function eq(a, b, msg) { assert.deepEqual(a, b, msg); pass++; console.log('  ✓ ' + msg); }
const clone = v => JSON.parse(JSON.stringify(v));

/* ============================ [1] 中文键装备：有效路径 ============================ */
console.log('[1] 原始中文键装备（未经适配层）→ 引擎校验与载体');
const cloak = { 名称: '磐岳披风', 品质: '史诗', 类型: '披风', 标签: ['［体质］'], 效果: ['［防御：300］［HP：+1750］'], 元素: 'Ⅳ土 Ⅲ土 Ⅳ土 Ⅲ水', 描述: '披风。' };
const blade = { 名称: '霜寂长刃', 品质: '传说', 类型: '单手剑', 标签: ['［力量］'], 效果: ['［攻击：900］'], 元素: 'Ⅴ火 Ⅳ火 Ⅳ风 Ⅳ水 Ⅴ火', 描述: '长刃。' };
const ring = { 名称: '纹霜手镯', 品质: '优良', 类型: '手镯', 标签: ['关联属性：精神'], 效果: ['［精神检定：+2］'], 元素: 'Ⅱ冥 Ⅰ冥', 描述: '手镯。' };
{
    const f = createFighter({ id: 'h', name: '测试者', equip: [blade, cloak, ring] });
    const [b, c, r] = f.equip;
    eq(b.quality, '传说', '中文 品质 → quality');
    eq(b.attribute, '力量', '标签［力量］→ attribute 力量');
    eq(b.name, '霜寂长刃', '中文 名称 → name');
    eq(b.resolvedEffect.valid, true, '传说 5 槽位 / Ⅴ火首元素 → 有效');
    eq(b.resolvedEffect.carrier, 'weapon', '单手剑 → weapon');
    eq(b.resolvedEffect.attribute, '力量', 'resolvedEffect.attribute = 力量');
    eq(b.resolvedEffect.effectChain.length, 4, '传说装备生成 1.2~1.2.3.4.5 四档链');
    eq(c.resolvedEffect.valid, true, '史诗 4 槽位 / Ⅳ土首元素 → 有效');
    eq(c.resolvedEffect.carrier, 'armor', '披风 → armor（不是饰品）');
    eq(c.resolvedEffect.attribute, '体质', '标签［体质］→ attribute 体质');
    eq(c.resolvedEffect.effectChain.length, 3, '史诗装备生成三档链');
    eq(r.resolvedEffect.valid, true, '优良 2 槽位 / Ⅱ冥首元素 → 有效');
    eq(r.resolvedEffect.carrier, 'accessory', '手镯 → accessory');
    eq(r.resolvedEffect.attribute, '精神', '［关联属性：精神］→ attribute 精神');
    // 中文字段的原始对象不被就地改脏（createFighter 只改规范化副本）
    eq(cloak.quality, undefined, '原始中文键对象不被就地改写');
}

/* ============================ [2] 非法仍被拒，原因可读 ============================ */
console.log('[2] 中文 品质/关联属性 校验不放松：非法仍被拒');
{
    const cases = [
        ['元素数量≠品质槽位', { ...cloak, 品质: '史诗', 元素: 'Ⅳ土 Ⅲ土 Ⅳ土' }, /槽位/],
        ['首元素与标签关联属性不符', { ...cloak, 元素: 'Ⅳ水 Ⅲ土 Ⅳ土 Ⅲ水' }, /首元素/],
        ['元素等级超过品质上限', { ...cloak, 品质: '优良', 元素: 'Ⅲ土 Ⅱ土' }, /品质上限|元素等级/],
        ['显式关联属性不符', { ...cloak, 关联属性: '力量', 标签: [] }, /首元素/],
    ];
    for (const [label, raw, re] of cases) {
        const f = createFighter({ id: 'h', name: '测试者', equip: [clone(raw)] });
        const eff = f.equip[0].resolvedEffect;
        ok(eff && eff.valid === false, label + ' → createFighter 判 valid=false', eff);
        ok(re.test(eff.error), label + ' → 中文原因可读：「' + eff.error + '」');
        const re2 = resolveCardEffect(clone(raw));
        ok(re2.valid === false && /元素|首元素|槽位|品质/.test(re2.error || ''), label + ' → resolveCardEffect 同口径拒绝：「' + (re2.error || '') + '」');
    }
    // 直调 resolveSpecToEffect（传入已解析元素数组）也不能借中文键绕过槽位/首元素校验
    const direct = resolveSpecToEffect({ ...cloak, 品质: '史诗' }, null, [{ key: '土', level: 4 }, { key: '土', level: 3 }], 'armor');
    ok(direct.valid === false && /槽位/.test(direct.error), 'resolveSpecToEffect 直调读取中文品质 → 槽位不匹配被拒', direct);
    const directAttr = resolveSpecToEffect({ ...cloak, 元素: 'Ⅳ水 Ⅲ土 Ⅳ土 Ⅲ水' }, null, [{ key: '水', level: 4 }, { key: '土', level: 3 }, { key: '土', level: 4 }, { key: '水', level: 3 }], 'armor');
    ok(directAttr.valid === false && /首元素/.test(directAttr.error), 'resolveSpecToEffect 直调读取标签属性 → 首元素不符被拒', directAttr);
}

/* ============================ [3] 原始中文键技能/装备进入真实战斗 ============================ */
console.log('[3] 中文键技能/装备 → 真实战斗结算');
{
    const armor = { 名称: '岩心披风', 品质: '史诗', 类型: '披风', 标签: ['体质'], 效果: '［防御：320］［HP：+1800］', 元素: 'Ⅳ土 Ⅳ土 Ⅳ土 Ⅳ土', 描述: '岩心披风。' };
    const skill = {
        name: '霜刃回响', kind: 'atk', power: 320, cost: { mp: 0, sp: 260 }, target: '3名敌方',
        品质: '稀有', 标签: ['敏捷', '3名敌方', '核心功能：伤害', '威力：320'],
        效果: '对［3名敌方］造成［100%冰冷伤害］', 元素: 'Ⅲ风 Ⅲ水 Ⅲ水', 描述: '回旋斩。',
    };
    const badSkill = { ...skill, name: '错位水刃', 元素: 'Ⅲ水 Ⅲ水 Ⅲ水' };
    const heroSpec = {
        id: 'hero', name: '测试者', attrs: { str: 100, agi: 1000, con: 100, int: 999, spi: 999 },
        hp: { cur: 500000, max: 500000 }, mp: { cur: 1000, max: 1000 }, sp: { cur: 1000, max: 1000 },
        hit: 1000, eva: 0, skills: [skill, badSkill], equip: [armor],
    };
    const hero0 = createFighter(heroSpec);
    const card0 = cardsOf(hero0).find(c => c.name === '霜刃回响');
    eq(card0.resolvedEffect.valid, true, '中文键原始技能 → resolvedEffect 有效');
    eq(card0.resolvedEffect.carrier, 'attack', '技能载体 attack');
    eq(card0.resolvedEffect.attribute, '敏捷', '标签里的 敏捷 → attribute');
    eq(card0.resolvedEffect.effectChain.map(e => e.name), ['霜暴', '霜暴回廊'], '元素组合链与英文键同源');
    const bad0 = cardsOf(hero0).find(c => c.name === '错位水刃');
    ok(bad0 && bad0.resolvedEffect.valid === false && /首元素/.test(bad0.resolvedEffect.error), '中文键原始技能首元素不符仍被拒', bad0 && bad0.resolvedEffect);
    eq(hero0.equip[0].resolvedEffect.carrier, 'armor', '中文键披风编译为防具');
    ok(hero0.equip[0].resolvedEffect.valid === true, '中文键披风 4 同元素Ⅳ：装备不生成领域，仍为有效常驻效果');
    eq(hero0.equip[0].resolvedEffect.rank, null, '装备不生成领域/法则/权柄');

    const st = createBattle({
        allies: [heroSpec],
        enemies: [{ id: 'e1', name: '木桩', attrs: { str: 1, agi: 1, con: 1, int: 1, spi: 1 }, hp: { cur: 500000, max: 500000 }, eva: 0, hit: 0, def: 0 }],
        seed: 'raw-cn-equip',
    });
    const actor = st.allies[0];
    eq(st.activeId, actor.id, '高敏捷测试者先手');
    const actCard = cardsOf(actor).find(c => c.name === '霜刃回响');
    const beforeHp = st.enemies[0].hp.cur;
    const beforeSp = actor.sp.cur;
    const res = playCard(st, actor, actCard, ['e1']);
    eq(res.ok, true, '元素攻击卡可以真实出牌');
    eq(actor.sp.cur, beforeSp - 260, '真实扣 SP 260');
    ok(st.enemies[0].hp.cur < beforeHp, '真实造成伤害');
    ok(st.events.some(e => e.kind === 'element' && e.effectId === 'element.风水水.3'), '走真实 1.2.3 元素组合结算');
    ok(st.events.some(e => e.kind === 'element-damage' && e.targetId === 'e1'), '元素追加伤害事件产生');
    ok(actor.elementEffects.length > 0, '中文键披风的元素常驻效果已编译', actor.elementEffects);
    ok(actor.elementEffects.some(e => e.carrier === 'armor'), '编译出来的常驻效果载体是 armor', actor.elementEffects.map(e => e.carrier));
}

console.log(`\n新协议中文键装备/技能 → 引擎接线：${pass} 组断言全部通过`);
