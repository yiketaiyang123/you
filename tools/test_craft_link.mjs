/**
 * tools/test_craft_link.mjs — 接线层测试（mock MVU，不依赖酒馆）
 *
 * 覆盖用户点名的三件事：
 *   1. 修正值来自装备 + 背包奇物（不装备也生效）
 *   2. 背包里的武器/护甲不穿不算（必须真正装备）
 *   3. 主动技能要手动勾选，且真扣资源
 */
import ItemKeeper from '../src/item-keeper.js';
import { installCraftLink, precheck, craftNow, listSkills } from '../core/craft_link.js';
import { takePending, clearPending } from '../core/injector.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) pass++; else { fail++; console.error('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + '  (得到 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + ')');

function makeWorld(over) {
    const base = {
        stat_data: {
            主角: {
                等级: 10,
                生命层级: '第三层级',
                属性: { 力量: 20, 敏捷: 12, 体质: 15, 智力: 10, 精神: 8 },
                生命值: { 当前: 9000, 上限: { _基础: 9000, 额外: 0 } },
                法力值: { 当前: 8000, 上限: { _基础: 8000, 额外: 0 } },
                体力值: { 当前: 8000, 上限: { _基础: 8000, 额外: 0 } },
                背包: {
                    霜铁锭: { 品质: '稀有', 类型: '材料', 数量: 6 },
                    冰髓: { 品质: '稀有', 类型: '材料', 数量: 6 },
                    幸运骰子: { 品质: '优良', 类型: '奇物', 数量: 1, 标签: ['智力+2'] },
                    备用长剑: { 品质: '稀有', 类型: '武器', 数量: 1, 标签: ['力量检定: +6'] },
                },
                装备: {
                    匠人手套: { 品质: '稀有', 类型: '饰品', 标签: ['生产检定: +3'], 位置: '手部' },
                },
                技能: {
                    铁匠之魂: { 品质: '稀有', 类型: '被动', 消耗: '无', 标签: ['[生产]', '[锻造]', '生产检定: +4'] },
                    精炼淬火: { 品质: '优良', 类型: '主动', 消耗: '300 MP', 标签: ['[生产]', '[锻造]', '生产检定: +2'] },
                    烈焰锤: { 品质: '史诗', 类型: '主动', 消耗: '300 MP', 标签: ['力量检定: +3'] },
                },
            },
        },
    };
    return over ? JSON.parse(JSON.stringify(over)) : base;
}

let live = makeWorld();
let recipes = {};
const Mvu = {
    getCurrentMvuData: () => JSON.parse(JSON.stringify(live)),
    replaceCurrentMvuData: (d) => { live = d; },
};
const keeper = ItemKeeper.createKeeper({ store: { get: () => ({}), set: () => { } } });
installCraftLink({ Mvu, keeper, salt: 'test', reportMode: 'queue', load: () => recipes, save: (v) => { recipes = v; } });

const spec = {
    type: '成品', name: '霜铁长剑', industry: '锻造', quality: '稀有', slot: 'weapon',
    materials: [
        { name: '霜铁锭', quality: '稀有', count: 2, dc: 4 },
        { name: '冰髓', quality: '稀有', count: 1, dc: 3 },
    ],
};

console.log('[1] 修正值来源');
const p0 = precheck(spec);
eq(p0.bonus.attrVal, 20, '核心属性 力量 20');
eq(p0.bonus.attrMod, 0, '力量检定 0（背包里的剑没穿，不算）');
eq(p0.bonus.craftMod, 7, '生产检定 3(手套) + 4(被动技能) = 7');
eq(p0.needDC, 23, 'DC = 16 + 4 + 3');

const sources = p0.bonus.detail.map(d => d.from);
ok(sources.indexOf('幸运骰子') >= 0, '背包里的骰子被采集（不装备也生效）');
ok(sources.indexOf('备用长剑') < 0, '背包里的武器没穿 → 不算');
ok(sources.indexOf('匠人手套') >= 0, '装备栏的饰品算');

console.log('[1.5] 身份职业生产加成');
const profWorld = makeWorld();
profWorld.stat_data.主角.身份 = ['锻造协会注册专家'];
live = profWorld;
const profPre = precheck(spec);
eq(profPre.bonus.craftMod, 10, '锻造注册专家 +3 进入生产检定');
eq(profPre.needDC, 19, '锻造专家生产DC -4 进入最终 DC');
ok(profPre.profession.some(x => x.industry === '锻造' && x.rank === '稀有'), '职业条识别锻造专家');

const sceneWorld = makeWorld();
sceneWorld.stat_data.主角.资产 = {
    创意工坊: { 类型: '工坊/厨房', 标签: ['类型:工坊/厨房'], 效果: { 小型工坊: '进行任意生产、制作时获得[优势]' } },
};
live = sceneWorld;
const scenePre = precheck(spec);
ok(scenePre.scene && scenePre.scene.advantage === true, '场景设备进入预检');
ok(scenePre.scene.labels.length > 0, '场景预检带来源');
live = makeWorld();

console.log('[2] 主动技能：手动勾选 + 扣资源');
const skills = listSkills();
const fire = skills.find(s => s.name === '烈焰锤');
ok(!!fire && fire.type === '主动', '烈焰锤识别为主动技能');
eq(fire.cost, { hp: 0, mp: 300, sp: 0 }, '消耗 300 MP');
ok(fire.production === false, '没有双标签的战斗主动技能不标记为生产技能');
const prod = skills.find(s => s.name === '精炼淬火');
ok(!!prod && prod.production === true, '双标签主动生产技能进入生产标记');
const smithSoul = skills.find(s => s.name === '铁匠之魂');
ok(!!smithSoul && smithSoul.production === true, '生产被动技能进入生产标记');

const before = precheck(spec);
eq(before.bonus.attrMod, 0, '不勾选时力量检定 0');
const after = precheck(spec, { useSkills: ['精炼淬火'] });
eq(after.bonus.attrMod, 0, '生产主动技能不提供力量检定');
eq(after.resources.need.mp, 300, '资源预检含技能消耗 300 MP');

console.log('[3] 资源不足要拦下');
const poor = makeWorld();
poor.stat_data.主角.法力值.当前 = 100;
live = poor;
const bad = precheck(spec, { useSkills: ['精炼淬火'] });
ok(bad.resources.ok === false, '法力 100 < 300 → 资源不足');
const blockedRun = await craftNow({ spec, useSkills: ['精炼淬火'], rng: () => 0.5 });
eq(blockedRun.reason, 'resources', 'craftNow 直接拒绝，不改数据');

console.log('[4] 制作：扣料 + 扣资源 + 入队');
live = makeWorld();
clearPending();
const r1 = await craftNow({ spec, useSkills: ['精炼淬火'], rng: () => 0.55 });
ok(r1.ok, '制作成功');
eq(live.stat_data.主角.背包['霜铁锭'].数量, 4, '霜铁锭 6-2=4');
eq(live.stat_data.主角.背包['冰髓'].数量, 5, '冰髓 6-1=5');
ok(live.stat_data.主角.法力值.当前 < 8000, '法力被扣（技能 + 炼金分摊）');
ok(!!live.stat_data.主角.背包['霜铁长剑'], '产物进背包');
const blocks = takePending();
eq(blocks.length, 1, '注入队列 1 组');
eq(blocks[0].group, 'craft', '归入生产组');
const craftBody = blocks[0].blocks[0];
ok(craftBody.indexOf('{{user}}消耗') === 0, '第三人称陈述，{{user}} 指代玩家', craftBody);
ok(craftBody.indexOf('制作检定') > 0, '带检定明细');
ok(craftBody.indexOf('材料消耗：') > 0, '注入附带消耗材料');
ok(craftBody.indexOf('资源消耗：') > 0, '注入附带 SP/MP 资源消耗');
ok(craftBody.indexOf('经验：') > 0, '注入附带经验');
ok(craftBody.indexOf('制作时间：') > 0, '注入附带制作时间');
eq(r1.exp, 400, '稀有成品按卡内生产经验表给 400 EXP');
ok(r1.time && r1.time.minutes > 0, '制作时间有默认值');

console.log('[5] 配方复用：一模一样');
ok(r1.output.base === null, '生产产物只出品质原型，不随机基础值');
ok(r1.output.prototype === true, '标记为原型，等正文 AI 完善');
const r2 = await craftNow({ spec, rng: () => 0.55 });
ok(r2.reused === true, '第二次命中配方');
eq(r2.output.base, null, '复用配方仍是同一个原型');
takePending();

console.log('[6] 重开存档也不会变');
const forged = ItemKeeper.forge({ 名称: '霜铁长剑', 品质: '稀有' }, 'equip', 'test', ItemKeeper.defaultPack());
eq(forged.base, null, '换到装备栏仍是原型（CRAFTED 表命中）');

console.log('[7] 技能清单可读');
ok(skills.length === 3, '三个技能');
ok(skills.every(s => typeof s.costText === 'string'), '每个都带消耗文本');

console.log(`\n${'─'.repeat(46)}`);
console.log(`接线层：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
