/**
 * 物品类型判定（v2.10）
 *   node tools/test_item_types.mjs
 *
 * 验的是「书籍被识别成食物」这一类问题：
 *   1. 卡里写了类型 → 只按类型判定，绝不退到标签/名字
 *   2. 书籍 / 其它 / 杂物 / 奇物 / 剧情物品 → other（不参与战斗）
 *   3. other 类不生成战斗数值、不抽词条
 *   4. 类型为空时才允许标签 / 名字兜底
 *   5. 战斗细类（单手剑 / 重甲 / 戒指）仍然认
 */
import IK from '../src/item-keeper.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

/* ---------------------------------------------------------------- 1 */
group('[1] 类型原词直映');
{
    eq(IK.slotOf({ 类型: '书籍', 标签: ['食谱', '食物'] }, 'bag', null), 'other', '书籍就是书籍（标签里的「食物」不算数）');
    eq(IK.slotOf({ 类型: '其它' }, 'bag', null), 'other', '其它 → other');
    eq(IK.slotOf({ 类型: '杂物' }, 'bag', null), 'other', '杂物 → other');
    eq(IK.slotOf({ 类型: '奇物' }, 'bag', null), 'other', '奇物 → other');
    eq(IK.slotOf({ 类型: '剧情' }, 'bag', null), 'other', '剧情 → other');
    eq(IK.slotOf({ 类型: '武器' }, 'bag', null), 'weapon', '武器 → weapon');
    eq(IK.slotOf({ 类型: '消耗品' }, 'bag', null), 'consumable', '消耗品 → consumable');
    eq(IK.slotOf({ 类型: '材料' }, 'bag', null), 'material', '材料 → material');
}

/* ---------------------------------------------------------------- 2 */
group('[2] 书名里的「食 / 果」不能再带跑分类');
{
    const cases = [
        { 名称: '魔物处理与烹饪艺术：从史莱姆到巨龙', 类型: '书籍', 标签: ['书籍', '烹饪'] },
        { 名称: '世界果实图鉴', 类型: '书籍', 标签: ['书籍', '图鉴'] },
        { 名称: '论葡萄酒与宴会', 类型: '书籍', 标签: ['哲学'] },
        { 名称: '草药学入门', 类型: '书籍', 标签: ['草药'] },
    ];
    cases.forEach(c => eq(IK.slotOf(c, 'bag', null), 'other', `《${c.名称}》→ other`));
}

/* ---------------------------------------------------------------- 3 */
group('[3] 类型认不出 → other（不退到标签/名字）');
{
    eq(IK.slotOf({ 类型: '某种没见过的类别', 名称: '肉干', 标签: ['食物'] }, 'bag', null), 'other',
        '未知类型原词 → other（不因为名字像肉干就变消耗品）');
    eq(IK.slotOf({ 类型: '宝物', 名称: '铁剑', 标签: ['武器'] }, 'bag', null), 'other',
        '未知类型 + 名字像剑 → 仍然 other');
}

/* ---------------------------------------------------------------- 4 */
group('[4] 类型为空才走标签 / 名字兜底');
{
    eq(IK.slotOf({ 名称: '治疗药水', 标签: ['药水'] }, 'bag', null), 'consumable', '无类型：标签命中消耗品');
    eq(IK.slotOf({ 名称: '精钢长剑' }, 'bag', null), 'weapon', '无类型：名字命中武器');
    eq(IK.slotOf({ 名称: '随便什么' }, 'bag', null), 'other', '无类型又认不出 → other（不再默认材料）');
}

/* ---------------------------------------------------------------- 5 */
group('[5] 战斗细类仍然认');
{
    eq(IK.slotOf({ 类型: '单手剑' }, 'bag', null), 'weapon', '单手剑 → weapon');
    eq(IK.slotOf({ 类型: '重甲' }, 'bag', null), 'armor', '重甲 → armor');
    eq(IK.slotOf({ 类型: '戒指' }, 'bag', null), 'trinket', '戒指 → trinket');
    eq(IK.slotOf({ 类型: '狼牙包铁重骨朵' }, 'bag', null), 'weapon', '名字式类型也认武器（骨朵含「锤」类词）');
}

/* ---------------------------------------------------------------- 6 */
group('[6] other 类不生成战斗数值');
{
    const rec = IK.forge({
        名称: '世界魔物图鉴', 品质: '稀有', 类型: '书籍',
        标签: ['书籍', '图鉴'], 描述: '记录了大陆上已知魔物的生态与弱点',
        效果: { 图鉴: '查阅后获得对应魔物的弱点提示' }, 数量: 1,
    }, 'bag', 's', null);
    eq(rec.slot, 'other', '槽位 = other');
    eq(rec.base, null, '不生成基础数值');
    eq(rec.mods.length, 0, '不抽词条');
    eq(rec.effects.length, 0, '不抽特效');
    eq(rec.desc, '记录了大陆上已知魔物的生态与弱点', '描述保留');
    eq(rec.effectText, '图鉴：查阅后获得对应魔物的弱点提示', '效果原文保留');
    eq(rec.tags.length, 2, '标签保留');
    ok(rec.fields && rec.fields['数量'] === 1, '原始字段快照保留');
}

/* ---------------------------------------------------------------- 7 */
group('[7] 消耗品仍能进战斗卡池（other 不进）');
{
    const sd = {
        主角: {
            背包: {
                治疗药水: { 品质: '优良', 类型: '消耗品', 数量: 2, 效果: { 回春: '恢复 250 点生命' } },
                世界魔物图鉴: { 品质: '稀有', 类型: '书籍', 数量: 1, 描述: '图鉴' },
            },
            装备: {}, 技能: {},
        },
    };
    const cards = IK.consumableCards(sd, {});
    eq(cards.length, 1, '只有药水进卡池');
    eq(cards[0].name, '治疗药水', '书籍不进卡池');
}

/* ---------------------------------------------------------------- 8 */
group('[8] 旧记录槽位纠偏（已存的书籍当场纠正）');
{
    let mem = {};
    const keeper = IK.createKeeper({
        store: { get: () => mem, set: (v) => { mem = v; } },
        salt: 's',
        log: () => {},
    });
    const sd = {
        主角: {
            背包: {
                世界魔物图鉴: { 品质: '稀有', 类型: '书籍', 数量: 1, 描述: '魔物生态与弱点' },
                精钢长剑: { 品质: '优良', 类型: '武器', 数量: 1 },
            },
            装备: {}, 技能: {},
        },
    };
    // 伪造 v2.9 时代的旧记录：书籍被名字/标签带成了消耗品，还带着随机词条
    mem = {
        items: {
            'bag:世界魔物图鉴': {
                name: '世界魔物图鉴', slot: 'consumable', quality: '稀有', unique: false,
                base: null, mods: [{ id: 'flat.add', text: '固定伤害', value: 62, scope: 'self' }],
                effects: [{ id: 'bleed', name: '流血' }], parsed: true,
            },
            'bag:精钢长剑': {
                name: '精钢长剑', slot: 'weapon', quality: '优良', unique: false,
                base: { atk: 120 }, mods: [], effects: [], parsed: true,
            },
        },
        seen: {},
    };
    keeper.reconcile(sd);
    const book = mem.items['bag:世界魔物图鉴'];
    eq(book.slot, 'other', '书籍被纠正为 other');
    eq(book.mods.length, 0, '凭空长出来的词条被清掉');
    eq(book.effects.length, 0, '随机特效被清掉');
    eq(book.desc, '魔物生态与弱点', '描述补上');
    const sword = mem.items['bag:精钢长剑'];
    eq(sword.slot, 'weapon', '战斗类槽位不动');
    eq(sword.base.atk, 120, '武器数值没有被动过');
}

/* ---------------------------------------------------------------- 9 */
group('[9] 背包扣减 / 新增：数组容器与数量别名（生产用）');
{
    // 数组背包 + 英文字段数量
    const sd = {
        主角: {
            背包: [
                { name: '霜铁锭', count: 10, rarity: '优秀' },
                { name: '冰髓', count: 2 },
            ],
            装备: {}, 技能: {},
        },
    };
    const b = IK.readBuckets(sd);
    const r1 = IK.consumeFromBag(b, '霜铁锭', 2);
    eq(r1.ok, true, '扣料成功');
    eq(r1.left, 8, '剩余 8（认 count，不是当成 1）');
    eq(sd.主角.背包[0].count, 8, '数组里的条目被改');
    eq(IK.countOf(sd.主角.背包[0]), 8, 'countOf 读得到别名数量');
    eq(IK.qualityOf(sd.主角.背包[0]), '优秀', 'qualityOf 读得到 rarity');

    // 扣光：必须从数组里 splice，而不是只删归一化 map 的键
    IK.consumeFromBag(b, '冰髓', 5);
    eq(sd.主角.背包.length, 1, '扣光后数组长度减少');
    eq(sd.主角.背包[0].name, '霜铁锭', '剩下的是另一件');

    // 新增：数组 push + 同名累加
    IK.addToBag(b, '霜铁长剑', { 品质: '优秀', 类型: '武器' }, 1);
    eq(sd.主角.背包.length, 2, '新品进了数组');
    eq(sd.主角.背包[1].名称, '霜铁长剑', '写入名称');
    eq(IK.countOf(sd.主角.背包[1]), 1, '数量为 1');
    IK.addToBag(b, '霜铁长剑', {}, 2);
    eq(IK.countOf(sd.主角.背包[1]), 3, '同名累加数量');

    // 对象背包同样可用
    const sd2 = { 主角: { 背包: { 矿石: { 数量: 5 } }, 装备: {}, 技能: {} } };
    const b2 = IK.readBuckets(sd2);
    eq(IK.consumeFromBag(b2, '矿石', 2).left, 3, '对象背包扣减');
    eq(sd2.主角.背包['矿石']['数量'], 3, '对象背包写回');
    IK.addToBag(b2, '成品', { 品质: '普通' }, 2);
    eq(sd2.主角.背包['成品']['数量'], 2, '对象背包新增');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
