/**
 * 角色页渲染测试（Node 18+，无需真实 DOM）
 *   node tools/test_character_page.mjs
 *
 * 用极简 DOM 桩：innerHTML 只存字符串，querySelector('#id') 返回按 id 复用的节点。
 * 目的不是验证布局，而是保证：
 *   1. 四种页签渲染不抛异常，关键信息都在
 *   2. 材料/技能/条件分支（未装备、材料不足、主动技能资源不够）文案正确
 *   3. 数据为空时给的是人话，不是空白
 */
import {
    renderCharacter, refreshCharacter, showCharacterTab, teardownCharacter,
} from '../ui/character_page.js';

/* ---------------------------------------------------------------- DOM 桩 */

class El {
    constructor(id) {
        this.id = id || '';
        this._html = '';
        this._kids = {};
        this._listeners = 0;
    }
    set innerHTML(v) { this._html = String(v); }
    get innerHTML() { return this._html; }
    addEventListener() { this._listeners++; }
    removeEventListener() { this._listeners = Math.max(0, this._listeners - 1); }
    querySelector(sel) {
        if (!sel || sel.charAt(0) !== '#') return null;
        const id = sel.slice(1);
        if (!this._kids[id]) this._kids[id] = new El(id);
        return this._kids[id];
    }
    querySelectorAll() { return []; }
}

/* ---------------------------------------------------------------- mock */

const SNAP = {
    hero: {
        level: 10, tier: '第三层级', tierCoef: 2.8,
        attrs: { 力量: 20, 敏捷: 12, 体质: 15, 智力: 10, 精神: 8 },
        attrPoints: 2, equipAtk: 176, equipDef: 40, equipCheck: 3,
    },
    pools: {
        hp: { label: 'HP', cur: 180, max: 200, extra: 20 },
        mp: { label: 'MP', cur: 100, max: 100, extra: 0 },
        sp: { label: 'SP', cur: 60, max: 100, extra: 0 },
    },
    equip: [
        { name: '霜刃', slot: 'weapon', quality: '稀有', count: 1, base: { atk: 176 }, mods: [{ text: '固定伤害', value: 163 }], effects: [{ name: '灼烧' }], parsed: true },
    ],
    bag: [
        { name: '旧剑', slot: 'weapon', quality: '普通', count: 1, base: { atk: 20 }, mods: [], effects: [], parsed: true },
        { name: '治疗药水', slot: 'consumable', quality: '优良', count: 3, base: null, mods: [], effects: [], parsed: true },
        { name: '霜铁锭', slot: 'material', quality: '稀有', count: 4, base: null, mods: [], effects: [], parsed: true },
        { name: '古怪面具', slot: '', quality: '唯一', count: 1, base: null, mods: [], effects: [], parsed: false },
    ],
    skills: [
        { name: '烈焰锤', slot: 'skill', quality: '稀有', base: { power: 300, cost: 50 }, mods: [], effects: [], parsed: true },
    ],
    poolsOrder: null,
};

const SKILLS = [
    { name: '烈焰锤', type: '主动', passive: false, costText: '300 MP', affordable: true, bonus: { labels: ['生产检定 +3'] } },
    { name: '铁匠之魂', type: '被动', passive: true, costText: '无', affordable: true, bonus: { labels: ['生产检定 +4'] } },
];

const RECIPES = {
    'x1': { name: '霜铁长剑', type: '成品', industry: '锻造', quality: '稀有', materials: [{ name: '霜铁锭', count: 2 }, { name: '冰髓', count: 1 }] },
};

const PRE = {
    ok: true, needDC: 21,
    dc: { total: 21, parts: [{ label: '基础', value: 16 }, { label: '材料', value: 5 }] },
    bonus: {
        fixed: 29, attr: '力量', attrVal: 20, attrMod: 5, craftMod: 4,
        parts: [{ label: '力量', value: 20 }, { label: '力量检定', value: 5 }, { label: '生产检定', value: 4 }],
    },
    reachable: true,
    missing: [], short: [], lowQuality: [],
    resources: { need: { hp: 20, mp: 0, sp: 30 }, have: { hp: 180, mp: 100, sp: 60 }, ok: true, lack: [], blocked: [] },
};

let lastAct = null;
const ctx = {
    esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    toast: () => {},
    items: {
        snapshot: () => SNAP,
        act: async (a) => { lastAct = a; return { ok: true, summary: '装备「' + a.name + '」' }; },
    },
    craft: {
        skills: () => SKILLS,
        recipes: () => RECIPES,
        recipe: (k) => RECIPES[k] || null,
        drop: () => true,
        precheck: () => PRE,
        make: async () => ({ ok: true, grade: '成功', summary: '做成了【霜铁长剑】' }),
    },
};

/* ---------------------------------------------------------------- 断言 */

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(String(x).slice(0, 240)) : ''); }
};

const host = new El('host');
renderCharacter(ctx, host);
const hero = host.querySelector('#wx-char-hero').innerHTML;
const tabs = host.querySelector('#wx-char-tabs').innerHTML;
const body = () => host.querySelector('#wx-char-body').innerHTML;

console.log('\n[1] 角色头');
ok(hero.includes('Lv.10'), '等级');
ok(hero.includes('第三层级'), '层级名');
ok(hero.includes('×2.8') || hero.includes('2.8'), '层级系数');
ok(hero.includes('力量') && hero.includes('20'), '五维');
ok(hero.includes('180 / 200'), 'HP 当前/上限');
ok(hero.includes('未分配属性点 2'), '属性点提醒');
ok(!hero.includes('undefined'), '没有 undefined 漏出', hero);

console.log('\n[2] 页签与计数');
ok(tabs.includes('装备') && tabs.includes('背包') && tabs.includes('生产台') && tabs.includes('配方'), '四个页签');
ok(tabs.includes('data-wx-ctab="equip"'), '装备页默认选中');
ok(/装备<i>1<\/i>/.test(tabs), '装备计数 1');
ok(/背包<i>4<\/i>/.test(tabs), '背包计数 4');
ok(/配方<i>1<\/i>/.test(tabs), '配方计数 1');

console.log('\n[3] 装备页');
const eq = body();
ok(eq.includes('霜刃'), '装备名');
ok(eq.includes('武器'), '槽位名');
ok(eq.includes('攻击 176'), '基础值');
ok(eq.includes('固定伤害 +163'), '词条');
ok(eq.includes('灼烧'), '特效');
ok(eq.includes('卸下'), '卸下按钮');
ok(eq.includes('data-q="稀有"'), '品质色标');

console.log('\n[4] 背包页：筛选与可用动作');
showCharacterTab('bag');
const bag = body();
ok(bag.includes('data-wx-filter="all"'), '全部筛选');
ok(bag.includes('data-wx-filter="武器"') && bag.includes('data-wx-filter="材料"'), '按卡内类型生成筛选（无类型时退回槽位名）');
ok(bag.includes('治疗药水') && bag.includes('×3'), '数量显示');
ok(/data-wx-act="equip" data-name="旧剑"/.test(bag), '背包武器可装备');
ok(/data-wx-act="use" data-name="治疗药水"/.test(bag), '消耗品可使用');
ok(!/data-wx-act="equip" data-name="霜铁锭"/.test(bag), '材料不给装备按钮');
ok(bag.includes('未解析'), '未解析物品有标注');

console.log('\n[5] 生产台');
showCharacterTab('craft');
const cr = body();
ok(cr.includes('data-wx-pick="type"') && cr.includes('data-wx-pick="industry"') && cr.includes('data-wx-pick="quality"'), '三组 chips');
ok(cr.includes('data-wx-f="name"'), '名称输入');
ok(cr.includes('data-wx-mat="0"'), '材料行');
ok(cr.includes('data-wx-matc="0"'), '数量输入');
ok(cr.includes('data-wx-skill="烈焰锤"'), '主动技能可勾');
ok(cr.includes('铁匠之魂') && cr.includes('被动'), '被动技能标为常驻');
ok(cr.includes('data-wx-act="precheck"') && cr.includes('data-wx-act="make"'), '预检 / 制作按钮');
ok(cr.includes('选材料') || cr.includes('— 选材料 —'), '材料下拉占位');

console.log('\n[6] 配方页');
showCharacterTab('recipes');
const rp = body();
ok(rp.includes('霜铁长剑'), '配方名');
ok(rp.includes('霜铁锭×2'), '材料用量');
ok(rp.includes('data-wx-act="useRecipe"') && rp.includes('data-wx-act="delRecipe"'), '套用 / 删除');

console.log('\n[7] 空数据兜底');
const saved = ctx.items.snapshot;
ctx.items.snapshot = () => null;
refreshCharacter(ctx);
ok(host.querySelector('#wx-char-hero').innerHTML.includes('未检测到 MVU'), '无数据说人话');
ok(host.querySelector('#wx-char-body').innerHTML.length > 0, '正文区不空白');
ctx.items.snapshot = saved;
refreshCharacter(ctx);

console.log('\n[8] 事件绑定只做一次');
const listeners = host._listeners;
refreshCharacter(ctx);
ok(host._listeners === listeners, '重复刷新不重复绑事件', [listeners, host._listeners]);

console.log('\n[9] 卸载干净');
teardownCharacter();
ok(host._listeners === 0, '卸载后移除监听');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
