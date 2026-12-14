/**
 * item-keeper 单元测试（Node 18+）
 *   node tools/test_item_keeper.mjs
 *
 * 覆盖：绑定 / 幂等 / 数量 / 归档 / 唯一 / 技能桶 / 穿戴 / 派生 / 上限全量重算 /
 *       字段自动发现 / 使用消耗品 / 属性加点 / 意图文案 / 订阅三级降级
 */
import IK, { createKeeper, discover, derive, equipItem, unequipItem, useItem, addAttrPoint, describeAction } from '../src/item-keeper.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ok', m); } else { fail++; console.log('  [FAIL]', m, x !== undefined ? JSON.stringify(x) : ''); } };
const mkStore = () => { let v = {}; return { get: () => v, set: x => { v = x; } }; };

const K = createKeeper({ store: mkStore(), salt: '命定之诗v4.3' });
const hero = (bag, equip, skill) => ({ 主角: { 背包: bag || {}, 装备: equip || {}, 技能: skill || {} } });

console.log('\n[1] 空背包');
let r = K.reconcile(hero());
ok(r.bound === 0 && Object.keys(r.items).length === 0, '无物品时零绑定');

console.log('\n[2] 新增 稀有单手剑');
r = K.reconcile(hero({ 霜刃: { 品质: '稀有', 类型: '单手剑', 数量: 1, 标签: [], 效果: {}, 描述: '刃上凝霜' } }));
const ice = r.items['bag:霜刃'];
ok(!!ice, '已绑定 霜刃');
ok(ice.slot === 'weapon', '槽位 = weapon', ice.slot);
ok(ice.base && typeof ice.base.atk === 'number', '有基础攻击', ice.base);
ok(ice.mods.length + ice.effects.length === 2, '稀有武器 = 1 基础 + 2 词缀（合计 2）', [ice.mods.length, ice.effects.length]);
ok(ice.effects.length === 1, '稀有 = 1 条状态词缀', ice.effects);
const atk1 = ice.base.atk, eff1 = ice.effects[0].id;

console.log('\n[3] 幂等');
r = K.reconcile(hero({ 霜刃: { 品质: '稀有', 类型: '单手剑', 数量: 1, 标签: [], 效果: {}, 描述: '刃上凝霜' } }));
ok(r.bound === 0 && r.items['bag:霜刃'].base.atk === atk1, '不重复绑定、不重掷');

console.log('\n[4] 数量变化');
r = K.reconcile(hero({ 霜刃: { 品质: '稀有', 类型: '单手剑', 数量: 2, 标签: [], 效果: {}, 描述: '' } }));
ok(r.updated === 1 && r.items['bag:霜刃'].count === 2 && r.items['bag:霜刃'].base.atk === atk1, '只改数量');

console.log('\n[5] 普通材料');
r = K.reconcile(hero({ 铁矿石: { 品质: '普通', 类型: '材料', 数量: 5, 标签: [], 效果: {}, 描述: '' } }));
ok(r.items['bag:铁矿石'].slot === 'material' && r.items['bag:铁矿石'].effects.length === 0, '材料无特效');

console.log('\n[6] 移除归档');
r = K.reconcile(hero({ 铁矿石: { 品质: '普通', 类型: '材料', 数量: 5, 标签: [], 效果: {}, 描述: '' } }));
ok(r.items['bag:霜刃'].archived === true, '移除只标记 archived');

console.log('\n[7] 唯一');
r = K.reconcile(hero({ 观者之瞳: { 品质: '唯一', 类型: '印记', 数量: 1, 标签: [], 效果: { 全知: '可知万物' }, 描述: '' } }));
ok(r.items['bag:观者之瞳'].unique === true && r.items['bag:观者之瞳'].parsed === false, '唯一不参与随机');

console.log('\n[8] 技能桶');
r = K.reconcile(hero({}, {}, { 凛冬命域: { 品质: '神话', 类型: '法则', 消耗: '1次攻击行动', 标签: ['范围:8'], 效果: { 展开: '…' }, 描述: '' } }));
ok(r.items['skill:凛冬命域'].slot === 'skill' && r.items['skill:凛冬命域'].effects.length === 2, '技能 → slot:skill，神话 2 特效');

console.log('\n[9] 确定性');
const K2 = createKeeper({ store: mkStore(), salt: '命定之诗v4.3' });
const r2 = K2.reconcile(hero({ 霜刃: { 品质: '稀有', 类型: '单手剑', 数量: 1, 标签: [], 效果: {}, 描述: '' } }));
ok(r2.items['bag:霜刃'].base.atk === atk1 && r2.items['bag:霜刃'].effects[0].id === eff1, '换环境同输入 → 同输出');
const K3 = createKeeper({ store: mkStore(), salt: '另一张卡' });
const r3 = K3.reconcile(hero({ 霜刃: { 品质: '稀有', 类型: '单手剑', 数量: 1, 标签: [], 效果: {}, 描述: '' } }));
ok(r3.items['bag:霜刃'].base.atk !== atk1 || r3.items['bag:霜刃'].effects[0].id !== eff1, '异盐 → 数值分化');

console.log('\n[10] 字段自动发现（通用性）');
const d1 = discover({ 主角: { 背包: {}, 装备: {}, 技能: {} } });
ok(d1.heroKey === '主角' && d1.buckets.bag.label === '背包' && d1.buckets.equip.label === '装备', '中文卡别名命中', d1);

const d2 = discover({ player: { inventory: { Sword: { quality: 'rare', type: 'sword' } }, equipment: {}, skills: {} } });
ok(d2.heroKey === 'player' && d2.buckets.bag.label === 'inventory', '英文卡别名命中', d2);

const d3 = discover({ 角色: { 行囊: { 草药: { 品质: '普通', 类型: '材料' } }, 身上: { 长剑: { 品质: '稀有', 位置: '右手' } }, 功法: { 御风: { 品质: '优良' } } } });
ok(d3.buckets.bag.label === '行囊', '行囊识别为背包', d3.buckets);
ok(d3.buckets.equip.label === '身上', '带「位置」的容器识别为装备栏', d3.buckets);
ok(d3.buckets.skill.label === '功法', '功法识别为技能栏', d3.buckets);

const r4 = K.reconcile({ 角色: { 行囊: { 草药: { 品质: '普通', 类型: '材料', 数量: 3 } }, 身上: {}, 功法: {} } });
ok(!!r4.items['bag:草药'], '非标准字段名也能绑定');

console.log('\n[11] 使用消耗品');
const sd = () => ({
  主角: {
    等级: 5, 生命层级: '第二层级/中坚', 属性点: 3,
    属性: { 力量: 10, 敏捷: 9, 体质: 11, 智力: 8, 精神: 7 },
    生命值: { 当前: 100, 上限: { _基础: 400, 额外: 0 } },
    法力值: { 当前: 10, 上限: { _基础: 120, 额外: 0 } },
    体力值: { 当前: 80, 上限: { _基础: 90, 额外: 0 } },
    背包: {
      治疗药水: { 品质: '普通', 类型: '药剂', 数量: 2, 标签: [], 效果: { 回复: '恢复 320 点生命' }, 描述: '' },
      无用石: { 品质: '普通', 类型: '材料', 数量: 1, 标签: [], 效果: {}, 描述: '' }
    },
    装备: {}
  }
});
let s = sd();
K.reconcile(s);
let u = useItem(s, K.reconcile(s).items, '治疗药水');
ok(u.ok && u.left === 1, '数量 2 → 1', u);
ok(u.applied.hp === 300, '回血夹到上限（100→400 实际 +300）', u.applied);
ok(s.主角.生命值.当前 === 400, '当前值 = 上限');
u = useItem(s, K.reconcile(s).items, '治疗药水');
ok(u.ok && u.left === 0 && s.主角.背包['治疗药水'] === undefined, '用尽后从背包消失');
ok(!useItem(s, K.reconcile(s).items, '治疗药水').ok, '已用尽后再用失败');

console.log('\n[12] 属性加点');
s = sd();
let a = addAttrPoint(s, '力量', 2);
ok(a.ok && a.before === 10 && a.after === 12 && s.主角.属性点 === 1, '力量 +2，属性点 3→1', a);
ok(!addAttrPoint(s, '力量', 5).ok, '点数不足时拒绝');
ok(!addAttrPoint(s, '运气', 1).ok, '未知属性拒绝');

console.log('\n[13] 穿戴 + 上限全量重算');
s = sd();
s.主角.背包['铁壁铠'] = { 品质: '稀有', 类型: '重甲', 数量: 1, 标签: [], 效果: {}, 描述: '' };
s.主角.背包['霜刃'] = { 品质: '传说', 类型: '长刀', 数量: 1, 标签: [], 效果: {}, 描述: '' };
let items = K.reconcile(s).items;
let e1 = equipItem(s, items, '霜刃');
ok(e1.ok && s.主角.装备['霜刃'] && !s.主角.背包['霜刃'], '装备搬运正确');
let e2 = equipItem(s, items, '铁壁铠');
ok(e2.ok && items['bag:铁壁铠'].bonus === null, '护甲不给资源上限（防御走百分比减伤）');
ok(s.主角.生命值.上限.额外 === 0, '插件不写 上限.额外', s.主角.生命值.上限);
ok(s.主角.生命值.上限._基础 === 400, '_基础 未被动过');
ok(derive(s, items).equipDef > 0, '护甲防御进入 derive.equipDef', derive(s, items).equipDef);

console.log('\n[13b] 别的系统写的 上限.额外 不被插件清零');
s.主角.生命值.上限.额外 = 50;             // 模拟卡自身/ buff 写入
for (let i = 0; i < 5; i++) { unequipItem(s, items, '铁壁铠'); equipItem(s, items, '铁壁铠'); }
ok(s.主角.生命值.上限.额外 === 50, '5 轮穿脱后仍是 50（插件不碰）', s.主角.生命值.上限.额外);
s.主角.生命值.上限.额外 = 0;

console.log('\n[13c] 特效按品质加权');
{
  const seen = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (let i = 0; i < 400; i++) {
    const kk = createKeeper({ store: mkStore(), salt: 'w' + i });
    const rr = kk.reconcile({ 主角: { 背包: { ['测试' + i]: { 品质: '传说', 类型: '长剑', 数量: 1 } }, 装备: {}, 技能: {} } });
    const e = rr.items['bag:测试' + i].effects[0];
    if (e) seen[e.grade] = (seen[e.grade] || 0) + 1;
  }
  const high = (seen[2] + seen[3] + seen[4]) / 400;
  ok(high > 0.6, '传说装备 grade≥2 占比 > 60%（越靠近上限越容易出）', seen);
  ok(seen[1] < 160, '低档仍保留小概率，不是完全排除', seen);
}

console.log('\n[14] 同位置换装');
s = sd();
s.主角.装备['旧剑'] = { 品质: '优良', 类型: '单手剑', 位置: '右手' };
s.主角.背包['新剑'] = { 品质: '史诗', 类型: '单手剑', 数量: 1 };
items = K.reconcile(s).items;
let e3 = equipItem(s, items, '新剑', '右手');
ok(e3.ok && e3.displaced === '旧剑' && s.主角.背包['旧剑'], '旧件自动回背包', e3);

console.log('\n[14b] 武器按主手槽替换，不按位置字符串');
s = sd();
s.主角.装备['旧剑'] = { 品质: '优良', 类型: '单手剑', 位置: '左腰系挂' };
s.主角.背包['新剑'] = { 品质: '史诗', 类型: '单手剑', 数量: 1 };
items = K.reconcile(s).items;
let e4 = equipItem(s, items, '新剑');
ok(e4.ok && e4.displaced === '旧剑', '左腰系挂的旧剑也被主手新剑替换', e4);
ok(!s.主角.装备['旧剑'] && s.主角.背包['旧剑'], '旧剑回背包');
ok(s.主角.装备['新剑'], '新剑进入装备栏');

console.log('\n[15] 派生');
s = sd();
items = K.reconcile(s).items;
let dv = derive(s, items);
ok(dv.tierCoef === 2.8 && dv.attrPoints === 3, '第二层级 2.8、属性点 3');
s.主角.等级 = 9; s.主角.生命层级 = '第三层级/精英';
ok(derive(s, items).tierCoef === 4.0, '只改 stat_data，派生立刻跟上');
ok(items['bag:治疗药水'].base === null, '物品数值不随等级重掷');

console.log('\n[16] 意图文案（不含数字）');
ok(describeAction({ kind: 'equip', name: '霜刃', position: '右手', displaced: '旧剑' }).includes('霜刃'), '装备文案');
const used = describeAction({ kind: 'use', name: '治疗药水', used: 1, left: 1 });
ok(!/\d+\s*点(生命|伤害)/.test(used), '文案里不出现伤害/治疗数值', used);
const attr = describeAction({ kind: 'attr', attr: '力量', add: 2, pointsLeft: 1 });
ok(/力量/.test(attr) && /2/.test(attr), '加点文案');

console.log('\n[17] 订阅三级降级');
// 用假宿主跑 install 的通道选择
const fakeMvu = { getCurrentMvuData: () => ({ stat_data: { 主角: { 背包: {}, 装备: {}, 技能: {} } } }), events: { VARIABLE_UPDATE_ENDED: 'mag_variable_update_ended' } };
let got = null;
const fakeBus = { on: (n, fn) => { if (n === 'mag_variable_update_ended') got = fn; } };
delete globalThis.__WOA_ITEM_KEEPER_INSTALLED__;
IK.install({ Mvu: fakeMvu, bus: fakeBus, store: mkStore(), salt: 'x' });
ok(globalThis.__WOA_ITEM_KEEPER_MODE__.startsWith('bus:'), '无 eventOn 时走总线', globalThis.__WOA_ITEM_KEEPER_MODE__);
ok(typeof got === 'function', '同名事件已精确订阅');
delete globalThis.__WOA_ITEM_KEEPER_INSTALLED__;
let got2 = null;
IK.install({ Mvu: fakeMvu, eventOn: (n, fn) => { got2 = fn; }, store: mkStore() });
ok(globalThis.__WOA_ITEM_KEEPER_MODE__.startsWith('eventOn'), '有 eventOn 时优先用它');

console.log('\n[18] 换一张卡：世界规则包整套替换');
const xiXia = {
  id: 'xianxia/v1',
  qualities: [
    { name: '凡品', mods: 0, effects: 0, grade: 0 },
    { name: '灵品', mods: 1, effects: 0, grade: 0 },
    { name: '宝品', mods: 2, effects: 1, grade: 1 },
    { name: '仙品', mods: 3, effects: 2, grade: 3 }
  ],
  qualityAlias: { '白': '凡品', '绿': '灵品', '蓝': '宝品', '紫': '仙品' },
  equipValue: { '凡品': [1, 10], '灵品': [20, 40], '宝品': [60, 90], '仙品': [200, 300] },
  skillPower: { '凡品': [5, 10], '灵品': [20, 40], '宝品': [60, 90], '仙品': [200, 300] },
  skillCost: { '凡品': [1, 5], '灵品': [5, 20], '宝品': [20, 60], '仙品': [60, 200] },
  tierCoef: [1, 2, 4, 8],
  bonusRatio: { armor: { hpPerDef: 0 }, trinket: { mpPerCheck: 0 } }
};
const KP = createKeeper({ store: mkStore(), salt: 'xianxia', pack: xiXia });
const rp = KP.reconcile({ 主角: { 背包: { 青云剑: { 品质: '蓝', 类型: '剑', 数量: 1 } }, 装备: {}, 技能: {} } });
const qy = rp.items['bag:青云剑'];
ok(qy.slot === 'weapon', '仍能判槽位', qy.slot);
ok(qy.base.atk >= 60 && qy.base.atk <= 90, '走自定义区间（宝品 60-90）', qy.base);
ok(qy.mods.length + qy.effects.length === 2, '自定义品质预算（宝品 = 3 级 → 武器 2 条词缀）', [qy.mods.length, qy.effects.length]);
const dvx = derive({ 主角: { 等级: 20, 生命层级: '第四境', 属性: {}, 生命值: {} } }, rp.items, xiXia);
ok(dvx.tierCoef === 8, '自定义层级表兜底到最后一项', dvx.tierCoef);

const rpT = KP.reconcile({ 主角: { 背包: { 灵草: { 品质: '紫', 类型: '草药', 数量: 2 } }, 装备: {}, 技能: {} } });
ok(rpT.items['bag:灵草'].quality === '紫', '原样保留卡里的品质词');
// v1.10：材料只有「品阶 / 用途域 / 数量」，不写战斗词条（旧口径会塞 2 个特效）
ok(rpT.items['bag:灵草'].effects.length === 0, '材料不写战斗词条（v1.10 §1.6）', rpT.items['bag:灵草'].effects.length);

console.log('\n[19] 固定/自定义类型词表（pack.slots）');
{
  const p2 = JSON.parse(JSON.stringify(xiXia));
  p2.slots = { weapon: ['幡', '印', '剑'], armor: ['袍'], trinket: ['珠'], consumable: ['丹'], material: ['草'] };
  const KP2 = createKeeper({ store: mkStore(), salt: 'x2', pack: p2 });
  const r2 = KP2.reconcile({ 主角: { 背包: {
    玄天幡: { 品质: '宝品', 类型: '幡', 数量: 1 },
    回春丹: { 品质: '灵品', 类型: '丹', 数量: 3 },
    聚灵珠: { 品质: '宝品', 类型: '珠', 数量: 1 }
  }, 装备: {}, 技能: {} } });
  ok(r2.items['bag:玄天幡'].slot === 'weapon', '「幡」按卡内词表判为 weapon', r2.items['bag:玄天幡'].slot);
  ok(r2.items['bag:回春丹'].slot === 'consumable', '「丹」判为 consumable', r2.items['bag:回春丹'].slot);
  ok(r2.items['bag:聚灵珠'].slot === 'trinket', '「珠」判为 trinket', r2.items['bag:聚灵珠'].slot);
}

console.log('\n[20] 默认词表下「幡」落到兜底（对照组）');
{
  const r3 = K.reconcile({ 主角: { 背包: { 玄天幡: { 品质: '稀有', 类型: '幡', 数量: 1 } }, 装备: {}, 技能: {} } });
  ok(r3.items['bag:玄天幡'].slot === 'other', '未知类型原词归「其它」（v2.10 起不再默认材料）', r3.items['bag:玄天幡'].slot);
}

console.log('\n[21] derive 的属性必须按卡里的原词读（换卡不归零）');
{
  // 修仙卡：属性叫根骨/悟性/神识/气运，没有「力量」
  const s2 = { 主角: {
    等级: 6, 生命层级: '第二境', 属性点: 0,
    属性: { 根骨: 12, 悟性: 8, 神识: 15, 气运: 5 },
    生命值: { 当前: 100, 上限: { _基础: 100, 额外: 0 } }, 法力值: {}, 体力值: {},
  } };
  const pk = JSON.parse(JSON.stringify(xiXia));
  pk.attrs = ['根骨', '悟性', '神识', '气运'];
  pk.attrRoles = { str: '根骨', agi: null, con: null, int: '悟性', spi: '神识' };

  const d = derive(s2, {}, pk);
  ok(d.attrs['根骨'] === 12 && d.attrs['神识'] === 15, '按原词读到根骨/神识', d.attrs);
  ok(d.attrs['力量'] === undefined, '不再凭空造出「力量」');
  ok(d.attrs['气运'] === 5, '包里没参与映射的属性也照读（展示用）');
  ok(d.attrSlots.str === 12, '语义槽 str = 根骨');
  ok(d.attrSlots.int === 8, '语义槽 int = 悟性');
  ok(d.attrSlots.spi === 15, '语义槽 spi = 神识');
  ok(d.attrSlots.agi === 0 && d.attrSlots.con === 0, '卡里没有的概念留 0（不猜）');

  // 西幻卡（不传包）：退回内置五维，行为与改动前一致
  const s3 = { 主角: { 等级: 1, 属性: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 }, 生命值: {} } };
  const d3 = derive(s3, {});
  ok(d3.attrs['力量'] === 5 && d3.attrs['精神'] === 5, '不传包时仍读五维（零回归）');
  ok(d3.attrSlots.str === 5 && d3.attrSlots.spi === 5, '不传包时语义槽也按五维兜底');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
