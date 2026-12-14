/**
 * 工坊页回归：
 *   - 生产类主动/被动技能必须出现在「生产技能」栏
 *   - 普通战斗技能在存在生产技能时不混入生产栏
 *   - 材料、预检、制作、配方入口可用
 *   - 没有生产标记时退回全部技能并给出说明
 */
import { renderToHTML } from '../ui/craft_page.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x === undefined ? '' : ' → ' + JSON.stringify(x))); }
};

const SNAP = {
    bag: [
        { name: '霜铁锭', slot: 'material', type: '材料', quality: '稀有', count: 4, tags: ['锻造'] },
        { name: '冰髓', slot: 'material', type: '材料', quality: '稀有', count: 1, tags: ['锻造'] },
        { name: '火绒草', slot: 'material', type: '材料', quality: '优良', count: 3, tags: ['炼金'] },
        { name: '灰铁剑', slot: 'weapon', type: '武器', quality: '普通', count: 1, tags: ['锻造'] },
    ],
    equip: [],
    skills: [],
    hero: { identity: '锻造师' },
};
const SKILLS = [
    { name: '铁匠之魂', type: '被动', passive: true, costText: '无', quality: '稀有', production: true, affordable: true, bonus: { labels: ['生产检定 +4'] } },
    { name: '精炼淬火', type: '主动', passive: false, costText: '20 SP', quality: '优良', production: true, affordable: true, bonus: { labels: ['生产检定 +2'] } },
    { name: '烈焰锤', type: '主动', passive: false, costText: '300 MP', quality: '史诗', production: false, affordable: true, bonus: { labels: [] } },
];
const RECIPES = [
    { key: 'r1', name: '霜铁长剑', type: '成品', industry: '锻造', quality: '稀有' },
];
const PRE = {
    ok: true, needDC: 20, reachable: true,
    dc: { total: 20, parts: [{ label: '基础', value: 16 }, { label: '材料', value: 4 }] },
    bonus: { fixed: 29, attr: '力量', attrVal: 20, attrMod: 5, craftMod: 4, parts: [{ label: '力量', value: 20 }, { label: '力量检定', value: 5 }, { label: '生产检定', value: 4 }] },
    missing: [], short: [], lowQuality: [],
    outputQuality: '稀有', downgraded: false,
    time: { minutes: 240, text: '4小时' },
    scene: { labels: ['创意工坊'], advantage: true },
    resources: { need: { hp: 20, mp: 0, sp: 30 }, have: { hp: 100, mp: 100, sp: 100 }, ok: true, lack: [], blocked: [] },
};
const ctx = {
    esc: (x) => String(x ?? ''),
    toast: () => {},
    scope: 'craft-test',
    items: { snapshot: () => SNAP },
    craft: {
        tables: () => ({
            types: { BASIC: '基础加工', SEMI: '半成品', FINAL: '成品' },
            industry: { 锻造: {}, 炼金: {}, 烹饪: {}, 裁缝: {} },
            qualities: ['普通', '优良', '稀有', '史诗', '传说', '神话'],
            forms: {
                锻造: { 武器: ['剑', '锤'], 护甲: ['重甲'], 工具: ['铁锤'] },
                炼金: { 药水: ['治疗药剂'] },
                烹饪: { 增益餐食: ['炖菜'] },
                裁缝: { 布皮甲: ['布甲'] },
            },
        }),
        skills: () => SKILLS,
        recipes: () => RECIPES,
        recipe: (k) => RECIPES.find(r => r.key === k) || null,
        drop: () => true,
        precheck: () => PRE,
        make: async () => ({ ok: true, grade: '成功', summary: '做成霜铁长剑。' }),
    },
};

const html = renderToHTML(ctx);
ok(html.includes('锻造') && html.includes('炼金') && html.includes('裁缝'), '工艺方式按钮齐全');
ok(html.includes('身份') && html.includes('锻造师'), '身份职业条读取快照');
ok(html.includes('data-craft-category') && html.includes('剑'), '产物大类与具体形态可选');
ok(!/data-craft-pick="quality"/.test(html), '品质不能由玩家点选');
ok(html.includes('目标品质'), '品质由材料推导并展示');
ok(html.includes('生产技能'), '生产技能栏');
ok(html.includes('铁匠之魂'), '生产被动进入技能栏');
ok(html.includes('精炼淬火'), '生产主动进入技能栏');
ok(!html.includes('烈焰锤'), '普通战斗技能不混入生产栏');
ok(/data-craft-skill="精炼淬火"/.test(html), '生产主动可点选');
ok(/data-craft-skill="铁匠之魂"/.test(html) === false, '被动不能当主动点选');
ok(html.includes('霜铁锭') && html.includes('冰髓'), '当前锻造材料出现在材料库');
ok(!html.includes('火绒草'), '炼金材料不进入锻造材料库');
ok(!html.includes('灰铁剑'), '装备不进入材料库');
ok(html.includes('预检'), '有预检按钮');
ok(html.includes('开始制作'), '有制作按钮');
ok(html.includes('霜铁长剑'), '配方显示');

const fallbackCtx = {
    ...ctx,
    craft: { ...ctx.craft, skills: () => [{ name: '普通剑技', type: '主动', passive: false, production: false, bonus: { labels: [] } }] },
};
const fallback = renderToHTML(fallbackCtx);
ok(!fallback.includes('普通剑技'), '没有生产标记时战斗技能也不进工坊');
ok(fallback.includes('没有生产类技能'), '空生产技能有说明');

console.log(`\n工坊页：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
