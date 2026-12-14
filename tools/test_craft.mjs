/**
 * tools/test_craft.mjs — 生产内核单元测试
 * 全部对着《生产制作协议》《品质效果限定规则》《核心数值总表》的原文数字断言。
 */
import Craft from '../src/craft-keeper.js';
import ItemKeeper from '../src/item-keeper.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => {
    if (cond) { pass++; }
    else { fail++; console.error('  ✗ ' + msg); }
};
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), msg + `  (得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)})`);
const group = (t) => console.log('\n' + t);

/* 固定序列随机源：值域 [0,1) */
function seq(values) {
    let i = 0;
    return () => values[i++ % values.length];
}

/* ---------------------------------------------------------------- 1. DC */

group('1. DC 基准（《生产制作协议》第二阶段·1）');
eq(Craft.BASE_DC['普通'], 6, '普通 DC=6');
eq(Craft.BASE_DC['优良'], 10, '优良 DC=10');
eq(Craft.BASE_DC['稀有'], 16, '稀有 DC=16');
eq(Craft.BASE_DC['史诗'], 22, '史诗 DC=22');
eq(Craft.BASE_DC['传说'], 30, '传说 DC=30');
eq(Craft.BASE_DC['神话'], 40, '神话 DC=40');

group('2. 材料 DC 修正（《品质效果限定规则》）');
const bandOf = (q) => Craft.MAT_DC[q];
eq(bandOf('普通'), [0, 0], '普通材料 +0');
eq(bandOf('稀有'), [3, 5], '稀有材料 +3~5');
eq(bandOf('传说'), [10, 15], '传说材料 +10~15');
eq(bandOf('神话'), [16, 25], '神话材料 +16~25');

const m1 = { name: '霜铁锭', quality: '稀有' };
const d1 = Craft.matDcOf({ ...m1, dc: null });
const d2 = Craft.matDcOf({ ...m1, dc: null });
eq(d1, d2, '同名同品质材料 DC 恒定（不随重开面板漂移）');
ok(d1 >= 3 && d1 <= 5, `稀有材料 DC 落在 3-5（得到 ${d1}）`);

eq(Craft.matDcOf({ name: '普通石', quality: '普通', dc: null }), 0, '普通材料 DC 为 0');
eq(Craft.matDcOf({ name: 'X', quality: '稀有', dc: 7 }), 7, '材料自带 dc 时优先用它');

group('3. 最终 DC = 基础 + Σ材料 − Σ工具');
const specSword = {
    type: '成品', name: '霜铁长剑', industry: '锻造', quality: '稀有',
    materials: [
        { name: '霜铁锭', quality: '稀有', count: 2, dc: 4 },
        { name: '冰髓', quality: '稀有', count: 1, dc: 3 },
    ],
    tools: [{ name: '锻造图纸', dc: 2 }],
};
const dcInfo = Craft.computeDC(specSword);
eq(dcInfo.parts.map(p => p.label).join(','), '基础DC,霜铁锭,冰髓,锻造图纸', 'DC 明细顺序');
eq(dcInfo.total, 16 + 4 + 3 - 2, '最终 DC = 16+4+3-2 = 21');

group('4. 品质要求：需两种同品质投入物');
const oneMat = Craft.computeDC({
    type: '成品', quality: '稀有', name: '试作品',
    materials: [{ name: '霜铁锭', quality: '稀有', count: 3, dc: 4 }],
});
ok(oneMat.downgraded === true, '只有一种同品质材料 → 降级');
eq(oneMat.quality, '优良', '稀有降一档 = 优良');

const twoMat = Craft.computeDC(specSword);
ok(twoMat.downgraded === false, '两种同品质材料 → 不降级');
eq(twoMat.quality, '稀有', '品质保持稀有');

const basic = Craft.computeDC({
    type: '基础加工', quality: '普通', materials: [{ name: '铁矿石', quality: '普通', count: 2 }],
});
ok(basic.downgraded === false, '基础加工不做品质要求');

/* ---------------------------------------------------------------- 2. 骰池 */

group('5. 骰池：层级 vs 品质层级');
eq(Craft.poolMode(4, '稀有'), 'adv', '四层角色做稀有(三层) → 优势');
eq(Craft.poolMode(2, '稀有'), 'dis', '二层角色做稀有(三层) → 劣势');
eq(Craft.poolMode(3, '稀有'), 'normal', '三层角色做稀有(三层) → 1d20');
eq(Craft.poolMode(7, '神话'), 'adv', '七层做神话(六层) → 优势');

/* ---------------------------------------------------------------- 3. 判定 */

group('6. 判定：成功');
const succ = Craft.judge({
    spec: specSword,
    ctx: { attrs: { 力量: 14 }, tier: 4, items: {} },
    rng: seq([0.90, 0.10]),  // 优势取高：d20 = 19
});
eq(succ.d20, 19, '优势取两次高位');
eq(succ.total, 14 + 19, '检定总值 = 属性 + d20');
eq(succ.grade, '成功', '33 ≥ 21 且 < 41 → 成功');

group('7. 判定：精益求精');
const ref = Craft.judge({
    spec: specSword,
    ctx: { attrs: { 力量: 28 }, tier: 4, items: {} },
    rng: seq([0.90, 0.10]),
});
eq(ref.grade, '精益求精', `47 ≥ 21+20=41 → 精益求精`);

group('8. 判定：失败与大失败');
const failJudge = Craft.judge({
    spec: specSword,
    ctx: { attrs: { 力量: 2 }, tier: 2, items: {} },
    rng: seq([0.01]),   // 劣势取低：d20=1
});
ok(failJudge.grade === '失败' || failJudge.grade === '大失败', `低属性+低骰 → 未成功（得到 ${failJudge.grade}）`);
eq(failJudge.grade, '大失败', 'd20=1 且是成品 → 大失败（优先于失败）');

const failNonFinal = Craft.judge({
    spec: { ...specSword, type: '半成品' },
    ctx: { attrs: { 力量: 2 }, tier: 2, items: {} },
    rng: seq([0.01]),
});
eq(failNonFinal.grade, '失败', '半成品 d20=1 不判大失败');

group('9. 基础加工无需检定');
const bj = Craft.judge({
    spec: { type: '基础加工', quality: '普通', materials: [{ name: '铁矿石', quality: '普通', count: 2 }] },
    ctx: { attrs: { 力量: 1 }, tier: 1, items: {} },
});
eq(bj.grade, '成功', '基础加工恒成功');
ok(bj.auto === true, '标记为自动成功');

/* ---------------------------------------------------------------- 4. 损耗与消耗 */

group('10. 投入物损耗');
const cOk = Craft.consumePlan(specSword, '成功', 1);
eq(cOk.map(c => c.lost), [0, 0], '成功不损耗');
const cFail = Craft.consumePlan(specSword, '失败', 1);
eq(cFail.map(c => c.lost), [1, 1], '失败损耗 50%（2 件扣 1、1 件扣 1）');
const cCrit = Craft.consumePlan(specSword, '大失败', 1);
eq(cCrit.map(c => c.lost), [2, 1], '大失败 100% 损毁');
const cBatch = Craft.consumePlan(specSword, '成功', 3);
eq(cBatch.map(c => c.count), [6, 3], '批量 3 件按单件×3 扣材料');

group('11. 资源消耗（《核心数值总表》）');
const rs = Craft.resourceCost(specSword, 1);
eq(rs.total, 700, '稀有制作消耗取区间中位 400-1000 → 700');
ok(rs.hp + rs.mp + rs.sp === rs.total, 'HP/MP/SP 分配后总和等于总量');
eq(Craft.resourceCost({ type: '基础加工', quality: '普通' }, 1).total, 0, '基础加工不消耗资源');

/* ---------------------------------------------------------------- 5. 配方 */

group('12. 配方指纹');
const k1 = Craft.recipeKey(specSword);
const k2 = Craft.recipeKey({
    ...specSword,
    materials: [
        { name: '冰髓', quality: '稀有', count: 1, dc: 3 },
        { name: '霜铁锭', quality: '稀有', count: 2, dc: 4 },
    ],
});
eq(k1, k2, '材料顺序不影响配方指纹');
const k3 = Craft.recipeKey({ ...specSword, quality: '史诗' });
ok(k1 !== k3, '品质不同 → 不同配方');
const k4 = Craft.recipeKey({ ...specSword, materials: [{ name: '霜铁锭', quality: '稀有', count: 3 }] });
ok(k1 !== k4, '材料数量不同 → 不同配方');

/* ---------------------------------------------------------------- 6. 全流程 */

group('13. 全流程：新配方需要锻造');
const newRun = Craft.craft({
    spec: specSword,
    ctx: { attrs: { 力量: 20 }, tier: 4, items: {} },
    known: {},
    rng: seq([0.90, 0.10]),
});
ok(newRun.ok, '成功');
eq(newRun.needsForge, true, '无配方时要求 item-keeper 生成原型');
ok(newRun.ratio >= 0.40 && newRun.ratio <= 0.60, `成功产出比例落在 40-60%（得到 ${newRun.ratio.toFixed(3)}）`);

group('14. 全流程：已有配方直接复用快照');
const snapshot = { name: '霜铁长剑', quality: '稀有', slot: 'weapon', base: { atk: 165 }, mods: [], effects: [] };
const reuse = Craft.craft({
    spec: specSword,
    ctx: { attrs: { 力量: 20 }, tier: 4, items: {} },
    known: { [k1]: { key: k1, output: snapshot, uses: 1 } },
    rng: seq([0.90, 0.10]),
});
eq(reuse.needsForge, false, '有配方 → 不再锻造');
eq(reuse.output.base.atk, 165, '复用配方快照的数值（一模一样）');
eq(reuse.reused, true, '标记 reused');

group('15. 全流程：失败无产物');
const failRun = Craft.craft({
    spec: specSword,
    ctx: { attrs: { 力量: 1 }, tier: 2, items: {} },
    known: {},
    rng: seq([0.01]),
});
eq(failRun.ok, false, '失败 ok=false');
eq(failRun.output, null, '失败无产物');
ok(failRun.consume.some(c => c.lost > 0), '失败要扣掉损耗的材料');

/* ---------------------------------------------------------------- 7. 表达 */

group('17. 修正值：来自装备 / 背包奇物 / 技能');
const mods = Craft.collectMods([
    { name: '工匠手套', bucket: 'equip', item: { 类型: '饰品', 标签: ['生产检定: +3'] } },
    { name: '旧剑', bucket: 'equip', item: { 类型: '武器', 标签: ['攻击: 520'] } },
    { name: '骰子', bucket: 'bag', item: { 类型: '奇物', 标签: ['智力+2'] } },
], { attrs: ['力量', '敏捷', '体质', '智力', '精神'] });
eq(mods.craft, 3, '生产检定 +3 被采集');
eq(mods.attr['智力'], 2, '背包里的骰子（不穿戴也生效）计入智力检定');
ok(mods.attr['力量'] === undefined, '「攻击: 520」不会被误读成属性修正');

const mods2 = Craft.collectMods([
    { name: '匠人符', bucket: 'equip', item: {}, rec: { name: '匠人符', mods: [{ id: 'check.craft', text: '生产检定', value: 4, scope: 'craft' }] } },
], {});
eq(mods2.craft, 4, '插件锻造出的「生产检定」词条被采集');

const attrMods = Craft.collectMods([
    { name: '力戒', bucket: 'equip', item: { 标签: ['力量检定: +2'] } },
], { attrs: ['力量'] });
eq(attrMods.attr['力量'], 2, '「力量检定: +2」解析正确');

/* ---------------------------------------------------------------- 8. 与 item-keeper 的衔接 */

group('18. forge 的 ratio 参数');
const pack = ItemKeeper.defaultPack();
const forgedLow = ItemKeeper.createKeeper({ store: { get: () => ({}), set: () => {} } }).forge(
    { 名称: '霜铁长剑', 品质: '稀有', 类型: '武器' }, 'bag', 'world', pack, { ratio: 0.40, slot: 'weapon' }
);
const forgedHigh = ItemKeeper.createKeeper({ store: { get: () => ({}), set: () => {} } }).forge(
    { 名称: '霜铁长剑', 品质: '稀有', 类型: '武器' }, 'bag', 'world', pack, { ratio: 0.95, slot: 'weapon' }
);
ok(forgedLow.base.atk >= 120 && forgedLow.base.atk <= 180, `40% 比例落在稀有区间下段（得到 ${forgedLow.base.atk}）`);
ok(forgedHigh.base.atk >= 120 && forgedHigh.base.atk <= 180, `95% 比例落在稀有区间上段（得到 ${forgedHigh.base.atk}）`);
ok(forgedHigh.base.atk > forgedLow.base.atk, '精益求精数值高于普通成功');
eq(forgedLow.slot, 'weapon', 'slot 覆盖生效');

group('19. 精益求精产出比例');
const refineRun = Craft.craft({
    spec: { type: '成品', name: '铁匕', industry: '锻造', quality: '普通', slot: 'weapon',
        materials: [{ name: '铁锭', quality: '普通', count: 1, dc: 0 }] },
    ctx: { attrs: { 力量: 20 }, tier: 2, items: {} },
    known: {},
    rng: seq([0.95, 0.95, 0.95]),
});
eq(refineRun.grade, '精益求精', '20+20=40 ≥ 6+20=26 → 精益求精');
ok(refineRun.ratio >= 0.90 && refineRun.ratio <= 1.0, `精益求精比例 ≥90%（得到 ${refineRun.ratio}）`);

group('20. 神话档：不是不可达，而是「没装备没技能时不可达」');
const mythSpec = {
    type: '成品', quality: '神话', name: '神铸',
    materials: [{ name: '神铁', quality: '神话', count: 1, dc: 16 }, { name: '神髓', quality: '神话', count: 1, dc: 16 }],
};
const mythDc = Craft.computeDC(mythSpec);
eq(mythDc.total, 72, '神话 DC = 40 + 16 + 16 = 72');

const bareJudge = Craft.judge({
    spec: mythSpec,
    ctx: { attrs: { 力量: 36 }, tier: 7, mods: Craft.emptyMods() },
    rng: seq([0.99, 0.99]),
});
eq(bareJudge.total, 56, '裸装：五维 36 + 满骰 20 = 56');
eq(bareJudge.grade, '失败', '56 < 72 → 只靠属性搓不出神话（符合卡设定）');

const mythMods = Craft.collectMods([
    { name: '神匠护腕', bucket: 'equip', item: { 标签: ['生产检定: +15'] } },
    { name: '神工锤', bucket: 'equip', item: { 标签: ['生产DC-8', '精益求精阈值降低[6-10]'] } },
], {});
eq(mythMods.craft, 15, '生产检定 +15');
eq(mythMods.dc, 8, '生产加成 DC-8');
eq(mythMods.refine, 6, '精益求精阈值降低 6');

const gearDc = Craft.computeDC(mythSpec, { dcReduce: mythMods.dc });
eq(gearDc.total, 64, 'DC 72 - 8 = 64');

const gearJudge = Craft.judge({
    spec: mythSpec,
    ctx: { attrs: { 力量: 36 }, tier: 7, mods: mythMods },
    dc: gearDc,
    rng: seq([0.99, 0.99]),
});
eq(gearJudge.total, 71, '36 + 生产检定 15 + d20 20 = 71');
eq(gearJudge.grade, '成功', '71 ≥ 64 → 穿上对应装备就能搓出神话');

group('21. 技能消耗解析（卡里写「300 MP」）');
eq(Craft.parseCost('300 MP'), { hp: 0, mp: 300, sp: 0 }, '300 MP');
eq(Craft.parseCost('1200 MP'), { hp: 0, mp: 1200, sp: 0 }, '1200 MP');
eq(Craft.parseCost('无'), { hp: 0, mp: 0, sp: 0 }, '「无」= 不消耗');
eq(Craft.parseCost('30 HP'), { hp: 30, mp: 0, sp: 0 }, '30 HP');

group('22. 技能调度：被动常驻，主动要手动勾');
const skills = {
    '铁匠之魂': { 类型: '被动', 消耗: '无', 标签: ['生产检定: +4'] },
    '烈焰锤': { 类型: '主动', 消耗: '300 MP', 标签: ['力量检定: +3'] },
    '昂贵的仪式': { 类型: '主动', 消耗: '9999 MP', 标签: ['生产检定: +10'] },
};
const plan0 = Craft.planSkills(skills, [], { hp: 100, mp: 1000, sp: 100 });
eq(plan0.used.map(u => u.name), ['铁匠之魂'], '没勾选时只算被动');
ok(plan0.skipped.indexOf('烈焰锤') >= 0, '主动技能未勾选 → 跳过');

const plan1 = Craft.planSkills(skills, ['烈焰锤', '昂贵的仪式'], { hp: 100, mp: 1000, sp: 100 });
eq(plan1.used.map(u => u.name).sort(), ['烈焰锤', '铁匠之魂'].sort(), '勾选后主动技能计入');
eq(plan1.cost.mp, 300, '技能消耗累加（法力 300）');
eq(plan1.blocked.length, 1, '法力不足的技能被拦下');
eq(plan1.blocked[0].name, '昂贵的仪式', '拦下的是耗蓝 9999 的那个');

const planMods = Craft.collectMods(plan1.sources, { attrs: ['力量'] });
eq(planMods.craft, 4, '被动技能的生产检定计入');
eq(planMods.attr['力量'], 3, '主动技能的力量检定计入');

group('23. 装备加成的资源减免与失败保护');
const protMods = Craft.collectMods([
    { name: '匠神围裙', bucket: 'equip', item: { 标签: ['资源消耗 -25%', '损毁降为15%'] } },
], {});
ok(Math.abs(protMods.costReduce - 0.25) < 1e-9, '资源消耗 -25%');
ok(Math.abs(protMods.lossCap - 0.15) < 1e-9, '失败损毁降为 15%');
const cheap = Craft.resourceCost(specSword, 1, { costReduce: protMods.costReduce });
eq(cheap.total, 525, '700 × 75% = 525');
const protectConsume = Craft.consumePlan(specSword, '失败', 1, { lossCap: protMods.lossCap });
eq(protectConsume.map(c => c.lost), [1, 1], '损毁率被压到 15% → 仍只毁 1 件（向上取整）');

group('24. 注入文本：内容（外壳由 injector 统一加）');
const bodyLine = Craft.promptLine(newRun);
ok(bodyLine.indexOf('霜铁长剑') >= 0, '注入文本包含产物名');
ok(bodyLine.indexOf('制作检定') >= 0, '注入文本包含检定值（喂给正文 AI 当既定事实）');
ok(bodyLine.indexOf('DC') >= 0, '注入文本包含 DC');
ok(bodyLine.indexOf('力量') >= 0, '注入文本带修正值明细');
const failLine = Craft.promptLine(failRun);
ok(failLine.indexOf('失败') >= 0 || failLine.indexOf('尽毁') >= 0, '失败文本正确');

group('25. 制作产物跨槽位一致（做成攻 176，装上去不能变 150）');
ItemKeeper.forgetCrafted();
const made = ItemKeeper.forge({ 名称: '试作剑', 品质: '稀有' }, 'bag', 'w', ItemKeeper.defaultPack(), { ratio: 0.95, slot: 'weapon' });
const madeAtk = made.base.atk;
ItemKeeper.registerCrafted(made);
const moved = ItemKeeper.forge({ 名称: '试作剑', 品质: '稀有' }, 'equip', 'w', ItemKeeper.defaultPack());
eq(moved.base.atk, madeAtk, '从背包挪到装备栏，数值不变');
eq(moved.fromCraft, true, '标记为制作产物');

ItemKeeper.forgetCrafted();
const a1 = ItemKeeper.forge({ 名称: '普通剑', 品质: '稀有' }, 'bag', 'w', ItemKeeper.defaultPack());
const a2 = ItemKeeper.forge({ 名称: '普通剑', 品质: '稀有' }, 'equip', 'w', ItemKeeper.defaultPack());
eq(a1.base.atk, a2.base.atk, '没制作过的物品本来就走名字哈希，跨槽位也一致');

/* ---------------------------------------------------------------- 注入行：制作方式与经验 */
console.log('\n[注入] 制作方式必须具体，经验按卡内固定表');
{
    const base = {
        spec: { name: '霜铁长剑', type: '成品', industry: '锻造', quality: '优良', materials: [{ name: '霜铁锭', quality: '优良', count: 1 }, { name: '冰髓', quality: '优良', count: 1 }] },
        ctx: { attrs: { str: 20, agi: 10, con: 10, int: 10, spi: 10 }, tier: 1, mods: {} },
        rng: () => 0.80,
    };
    const withExp = Craft.promptLine(Craft.craft(Object.assign({}, base, { pack: { craftExp: 320 } })));
    const noExp = Craft.promptLine(Craft.craft(Object.assign({}, base, { pack: {} })));
    const noInd = Craft.promptLine(Craft.craft(Object.assign({}, base, {
        spec: Object.assign({}, base.spec, { industry: '' }),
        pack: { craftDomains: ['炼金'] },
    })));
    const tiered = Craft.promptLine(Craft.craft(Object.assign({}, base, {
        pack: { craftExp: { 普通: 10, 优良: 30, 稀有: 80 } },
    })));

    ok(withExp.indexOf('以锻造之法') >= 0, '制作方式带具体行业（锻造）');
    ok(withExp.indexOf('获得经验: 320') >= 0, '卡里有 craftExp 就写经验');
    ok(noExp.indexOf('经验：+120 EXP') >= 0, '卡里没有 craftExp 时使用卡内固定生产经验表');
    ok(noInd.indexOf('以炼金之法') >= 0, '行业缺失时用世界包的行业词补上，不省略制作方式');
    ok(/获得经验: \d+/.test(tiered), '分档 craftExp 也能取到值', tiered);
    ok(withExp.indexOf('[武器]') >= 0, '类型用方括号标签');
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(52)}`);
console.log(`生产内核：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
