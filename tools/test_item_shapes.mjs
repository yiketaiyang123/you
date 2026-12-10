/**
 * 背包形状兼容测试（A1：结构无关读取）
 *   node tools/test_item_shapes.mjs
 *
 * 验的是「换一张卡就读不到物品」这一类问题：
 *   1. 命定式 map（键=名字、条目带品质）—— 不能回归
 *   2. map 但没有品质（只有数量/描述）
 *   3. 数组形态（[{名称,数量,描述}]）
 *   4. 英文字段（name / rarity / category / count）
 *   5. 根上不叫「主角」（角色数据 / 玩家信息）
 *   6. 嵌套一层（物品.背包）
 *   7. 假容器必须排除（状态效果 / 任务列表）
 *   8. 写入：扣数量（数组要 splice、map 要 delete）、穿装备跨桶迁移
 */
import IK from '../src/item-keeper.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

const keys = (o) => Object.keys(o || {});

/* ---------------------------------------------------------------- 1 */
group('[1] 命定式：map + 品质（回归基线）');
{
    const sd = {
        主角: {
            背包: { 月光剑: { 品质: '稀有', 类型: '武器', 标签: ['单手剑', '攻击: 160'], 描述: '剑身发光' } },
            装备: {}, 技能: {},
        },
    };
    const b = IK.readBuckets(sd);
    eq(keys(b.bag).length, 1, '读到 1 件');
    eq(keys(b.bag)[0], '月光剑', '名字取 map 的键');
    eq(IK.slotOf(b.bag['月光剑'], 'bag', null), 'weapon', '「武器」+名字 → 武器槽');
}

/* ---------------------------------------------------------------- 2 */
group('[2] map 但没有品质（只有数量 + 描述）');
{
    const sd = {
        主角: {
            背包: {
                干粮: { 数量: 5, 描述: '耐储的黑面包与肉干，恢复少量饥饿值' },
                亚麻绷带: { 数量: 3, 描述: '简易包扎用品' },
            },
            装备: {}, 技能: {},
        },
    };
    const b = IK.readBuckets(sd);
    eq(keys(b.bag).length, 2, '没品质也认（旧规则这里会读出 0 件）');
    eq(IK.useItem(sd, {}, '干粮', 2).left, 3, '用掉 2 个后剩 3');
    eq(sd.主角.背包['干粮']['数量'], 3, '数量写回了 stat_data');
    const r = IK.useItem(sd, {}, '干粮', 3);
    eq(r.left, 0, '第三次用光');
    eq(sd.主角.背包['干粮'], undefined, 'map 桶用光后键被删掉');
}

/* ---------------------------------------------------------------- 3 */
group('[3] 数组形态的知识');
{
    const sd = {
        主角: {
            背包: [
                { 名称: '干粮', 数量: 5, 描述: '恢复 30 点生命' },
                { 名称: '火绒盒', 数量: 1, 描述: '打火石与火绒' },
            ],
            装备: [], 技能: [],
        },
    };
    const b = IK.readBuckets(sd);
    eq(keys(b.bag).length, 2, '数组被归一成 2 件（旧规则直接 0）');
    eq(keys(b.bag)[0], '干粮', '名字取「名称」字段');
    IK.useItem(sd, {}, '干粮', 2);
    eq(sd.主角.背包[0]['数量'], 3, '数组里的数量写回原对象');
    IK.useItem(sd, {}, '干粮', 3);
    eq(sd.主角.背包.length, 1, '用光的从数组里 splice 掉（不是只删 map 键）');
    eq(sd.主角.背包[0]['名称'], '火绒盒', '剩下的是另一件');
}

/* ---------------------------------------------------------------- 4 */
group('[4] 英文字段别名');
{
    const sd = {
        主角: {
            背包: { MoonBlade: { rarity: 'rare', category: '单手剑', count: 1, description: 'glows' } },
            装备: {}, 技能: {},
        },
    };
    const b = IK.readBuckets(sd);
    eq(keys(b.bag).length, 1, '英文键的背包也读得到');
    eq(IK.slotOf(b.bag.MoonBlade, 'bag', null), 'weapon', 'category 认成类型 → 武器槽');
    const rec = IK.forge({ ...b.bag.MoonBlade, 名称: 'MoonBlade' }, 'bag', 'salt', null);
    eq(rec.quality, 'rare', 'rarity 当品质读取');
}

/* ---------------------------------------------------------------- 5 */
group('[5] 根上不叫「主角」');
{
    const sd = { 角色数据: { 背包: { 铁剑: { 品质: '普通', 类型: '武器' } }, 装备: {}, 技能: {} } };
    const d = IK.discover(sd);
    eq(d.heroKey, '角色数据', '靠「里面装着背包」认出角色层');
    eq(keys(IK.readBuckets(sd).bag).length, 1, '背包读得到');
}

/* ---------------------------------------------------------------- 6 */
group('[6] 嵌套一层（物品.背包）');
{
    const sd = { 主角: { 物品: { 背包: { 铁剑: { 品质: '普通', 类型: '武器' } } }, 装备: {}, 技能: {} } };
    const d = IK.discover(sd);
    ok(d.buckets.bag && Array.isArray(d.buckets.bag.path), '发现路径 物品.背包', d.buckets.bag);
    eq(keys(IK.readBuckets(sd).bag).length, 1, '嵌套背包读得到');
}

/* ---------------------------------------------------------------- 7 */
group('[7] 假容器必须排除');
{
    const sd = {
        主角: {
            状态效果: { 中毒: { 层数: 1, 描述: '每回合掉血' } },
            任务列表: { 主线: { 描述: '去镇上' } },
            背包: { 铁剑: { 品质: '普通', 类型: '武器' } },
            装备: {}, 技能: {},
        },
    };
    const d = IK.discover(sd);
    eq(d.buckets.bag.label, '背包', '背包没被 状态效果/任务列表 抢走');
    eq(keys(IK.readBuckets(sd).bag).length, 1, '只读到真正的背包');
}

/* ---------------------------------------------------------------- 8 */
group('[8] 穿装备：跨桶迁移（数组两边都要动）');
{
    const sd = {
        主角: {
            背包: [{ 名称: '皮甲', 数量: 1, 类型: '重甲', 品质: '优良' }],
            装备: [],
            技能: [],
        },
    };
    const r = IK.equipItem(sd, {}, '皮甲', '躯干');
    eq(r.ok, true, '穿装备成功');
    eq(sd.主角.背包.length, 0, '背包数组里移除');
    eq(sd.主角.装备.length, 1, '装备数组里新增');
    eq(sd.主角.装备[0]['位置'], '躯干', '写入位置字段');
    const b = IK.readBuckets(sd);
    eq(keys(b.equip).length, 1, '装备桶读得到 1 件');
    const u = IK.unequipItem(sd, {}, '皮甲');
    eq(u.ok, true, '卸下成功');
    eq(sd.主角.背包.length, 1, '回到背包');
    eq(sd.主角.装备.length, 0, '装备数组清空');
}

/* ---------------------------------------------------------------- 9 */
group('[9] 记录里保留卡内字段（描述/类型/标签）');
{
    const rec = IK.forge({ 名称: '干粮', 品质: '普通', 类型: '消耗品', 描述: '恢复 30 点生命', 标签: ['食物', '耐储'] }, 'bag', 's', null);
    eq(rec.slot, 'consumable', '类型=消耗品 → 消耗品槽');
    eq(rec.desc, '恢复 30 点生命', '描述写进记录（UI 要靠它显示）');
    eq(rec.type, '消耗品', '类型原名写进记录');
    eq(rec.tags.length, 2, '标签写进记录');
    const uniq = IK.forge({ 名称: '无归之钥', 品质: '唯一', 类型: '奇物', 描述: '打不开的门' }, 'bag', 's', null);
    eq(uniq.unique, true, '唯一品质走 unique 分支');
    eq(uniq.desc, '打不开的门', 'unique 分支也保留描述');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
