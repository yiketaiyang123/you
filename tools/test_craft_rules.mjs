/**
 * 生产制度补充规则测试：
 * 职业默认值、场景识别、形态选择、两种不同材料、经验与时间。
 */
import Craft from '../src/craft-keeper.js';
import {
    professionEntries, professionModText, sceneContext, CRAFT_FORMS, CRAFT_EXP,
} from '../src/craft-rules.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) {
    if (c) pass++;
    else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); }
}

console.log('[1] 职业解析');
const hero = {
    identity: '非贵族平民 · 锻造协会注册专家（艾瑟嘉德） · 炼金公会登记学徒（艾瑟嘉德）',
};
const entries = professionEntries(hero);
ok(entries.some(e => e.industry === '锻造' && e.rank === '稀有'), '注册专家识别为锻造稀有');
ok(entries.some(e => e.industry === '炼金' && e.rank === '普通'), '登记学徒识别为炼金普通');
ok(professionModText(entries.find(e => e.industry === '锻造')).includes('生产检定 +3'), '锻造专家给生产检定 +3');
ok(professionModText(entries.find(e => e.industry === '炼金')).includes('生产DC -1'), '炼金学徒给生产DC -1');

console.log('[2] 场景识别');
const scene = sceneContext({
    主角: {
        资产: {
            创意工坊: {
                类型: '工坊/厨房',
                标签: ['类型:工坊/厨房'],
                效果: { 小型工坊: '进行任意生产、制作、研究、修理工作时，获得[优势]' },
            },
        },
    },
});
ok(scene.advantage === true, '创意工坊识别为场景优势');
ok(scene.labels.length > 0, '场景带来源文本');
ok(sceneContext({ 主角: { 资产: {} } }).advantage === false, '没有设备时无场景优势');

console.log('[3] 产物形态与两种不同材料');
ok(Array.isArray(CRAFT_FORMS.锻造.武器) && CRAFT_FORMS.锻造.武器.includes('剑'), '锻造有武器形态');
const two = Craft.computeDC({
    type: '成品', industry: '锻造', quality: '稀有',
    materials: [
        { name: '霜铁锭', quality: '稀有', count: 1 },
        { name: '冰髓', quality: '稀有', count: 1 },
    ],
});
const same = Craft.computeDC({
    type: '成品', industry: '锻造', quality: '稀有',
    materials: [
        { name: '霜铁锭', quality: '稀有', count: 2 },
    ],
});
ok(two.downgraded === false, '两种不同材料不降级');
ok(same.downgraded === true, '同一种材料重复不满足两种不同材料');

console.log('[4] 时间与经验');
const time = Craft.craftTime({
    type: '成品', industry: '锻造', quality: '稀有',
    materials: [],
}, 1, { timeReduce: 0.25 });
ok(time.minutes > 0 && time.text.length > 0, '制作时间有文本');
ok(CRAFT_EXP['稀有'] === 400, '卡内稀有生产经验为 400');
const res = Craft.craft({
    spec: {
        type: '成品', industry: '锻造', quality: '稀有', name: '测试剑',
        materials: [{ name: '霜铁锭', quality: '稀有', count: 1 }, { name: '冰髓', quality: '稀有', count: 1 }],
    },
    ctx: { attrs: { 力量: 20 }, tier: 3, sceneAdvantage: true },
    rng: () => 0.5,
    pack: {},
});
ok(res.exp === 400, '制作结果带 400 EXP');
ok(res.time && res.time.minutes > 0, '制作结果带时间');
ok(res.sceneAdvantage === true, '场景优势进入结果');

console.log(`\n生产规则：${pass} 通过 / ${fail} 失败`);
if (fail) bad.forEach(x => console.error('  ✗ ' + x));
if (fail) process.exitCode = 1;
