/**
 * tools/preview_character.mjs — 生成角色页离线预览
 *   node tools/preview_character.mjs
 * 输出 docs/preview_character.html（四页并排，可直接在浏览器/手机打开看效果）。
 * 用 mock 数据，不连酒馆；样式直接内联 style.css，保证与插件内一致。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToHTML } from '../ui/character_page.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SNAP = {
    hero: {
        level: 10, tier: '第三层级', tierCoef: 4,
        attrs: { 力量: 20, 敏捷: 12, 体质: 15, 智力: 10, 精神: 8 },
        attrPoints: 2, equipAtk: 176, equipDef: 40, equipCheck: 3,
    },
    pools: {
        hp: { label: 'HP', cur: 1280, max: 1400, extra: 0 },
        mp: { label: 'MP', cur: 300, max: 600, extra: 0 },
        sp: { label: 'SP', cur: 420, max: 520, extra: 0 },
    },
    equip: [
        { name: '霜刃', slot: 'weapon', quality: '稀有', count: 1, base: { atk: 176 }, mods: [{ text: '固定伤害', value: 163 }, { text: '力量检定', value: 1 }], effects: [{ name: '灼烧' }], parsed: true },
        { name: '旧皮甲', slot: 'armor', quality: '优良', count: 1, base: { def: 60 }, mods: [], effects: [], parsed: true },
        { name: '猎手护符', slot: 'trinket', quality: '稀有', count: 1, base: { check: 2 }, mods: [{ text: '命中检定', value: 2 }], effects: [], parsed: true },
    ],
    bag: [
        { name: '备用长剑', slot: 'weapon', quality: '普通', count: 1, base: { atk: 22 }, mods: [], effects: [], parsed: true },
        { name: '治疗药水', slot: 'consumable', quality: '优良', count: 3, base: null, mods: [], effects: [], parsed: true },
        { name: '霜铁锭', slot: 'material', quality: '稀有', count: 4, base: null, mods: [], effects: [], parsed: true },
        { name: '冰髓', slot: 'material', quality: '稀有', count: 2, base: null, mods: [], effects: [], parsed: true },
        { name: '古怪面具', slot: '', quality: '唯一', count: 1, base: null, mods: [], effects: [], parsed: false },
    ],
    skills: [
        { name: '烈焰锤', slot: 'skill', quality: '稀有', base: { power: 420, cost: 300 }, mods: [], effects: [], parsed: true },
    ],
    discovered: { bag: '背包', equip: '装备', skill: '技能', qualityKey: '品质' },
};

const SKILLS = [
    { name: '烈焰锤', type: '主动', passive: false, costText: '300 MP', affordable: true, bonus: { labels: ['力量检定 +2'] } },
    { name: '铁匠之魂', type: '被动', passive: true, costText: '无', affordable: true, bonus: { labels: ['生产检定 +4'] } },
];

const RECIPES = {
    'r1': { name: '霜铁长剑', type: '成品', industry: '锻造', quality: '稀有', materials: [{ name: '霜铁锭', count: 2 }, { name: '冰髓', count: 1 }] },
    'r2': { name: '治疗药膏', type: '半成品', industry: '炼金', quality: '优良', materials: [{ name: '草药', count: 3 }] },
};

const PRE = {
    ok: true, needDC: 21,
    dc: { total: 21, parts: [{ label: '基础', value: 16 }, { label: '材料', value: 5 }] },
    bonus: {
        fixed: 26, attr: '力量', attrVal: 20, attrMod: 2, craftMod: 4,
        parts: [{ label: '力量', value: 20 }, { label: '力量检定', value: 2 }, { label: '生产检定', value: 4 }],
    },
    reachable: true,
    missing: [], short: [], lowQuality: [],
    resources: { need: { hp: 210, mp: 300, sp: 490 }, have: { hp: 1280, mp: 300, sp: 420 }, ok: false, lack: ['SP'], blocked: [] },
};

const ctx = {
    esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    toast: () => {},
    items: { snapshot: () => SNAP, act: async () => ({ ok: true, summary: '' }) },
    craft: {
        skills: () => SKILLS,
        recipes: () => RECIPES,
        recipe: k => RECIPES[k] || null,
        drop: () => true,
        precheck: () => PRE,
        make: async () => ({ ok: true, grade: '精益求精', summary: '我用霜铁锭×2、冰髓×1做成了【霜铁长剑】（稀有），成色极佳，几无瑕疵。' }),
    },
};

const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

const panels = [
    ['装备', renderToHTML(ctx, 'equip')],
    ['背包', renderToHTML(ctx, 'bag')],
    ['生产台', renderToHTML(ctx, 'craft', { pre: PRE, lastRes: { ok: true, grade: '精益求精', summary: '我用霜铁锭×2、冰髓×1做成了【霜铁长剑】（稀有），成色极佳，几无瑕疵。' } })],
    ['配方', renderToHTML(ctx, 'recipes')],
];

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>角色页预览 · 世界优化助手 v1.8</title>
<style>
${css}
body.preview { margin: 0; padding: 18px 14px 40px; background: #EFECE8; }
body.preview.dark { background: #201D1B; }
.pv-wrap { max-width: 1180px; margin: 0 auto; }
.pv-h { font: 700 15px/1.4 ui-sans-serif, system-ui, sans-serif; color: #2B2724; margin: 0 0 4px; }
.pv-sub { font: 400 11.5px/1.6 ui-sans-serif, system-ui, sans-serif; color: #8A827B; margin: 0 0 16px; }
.pv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
.pv-cell { background: #fff; border: 1px solid #E9E3DD; border-radius: 14px; padding: 12px;
           box-shadow: 0 8px 26px rgba(70,48,36,.10); }
.pv-t { font: 700 11px/1 ui-sans-serif, system-ui, sans-serif; color: #A6483F; letter-spacing: .8px;
        text-transform: uppercase; margin: 0 0 9px; padding-left: 2px; }
body.dark .pv-cell { background: #2C2825; border-color: #453E38; }
body.dark .pv-h { color: #F2EDE8; }
body.dark .pv-sub { color: #A89E96; }
</style>
</head>
<body class="preview">
<div class="pv-wrap">
  <h1 class="pv-h">角色页 · 离线预览</h1>
  <p class="pv-sub">四个子页并排展示。样式与插件内完全一致（同一份 style.css）。数据为示例，不连酒馆。</p>
  <div class="pv-grid">
${panels.map(([label, h]) => `    <div class="pv-cell"><div class="pv-t">${label}</div><div class="wx-root">${h}</div></div>`).join('\n')}
  </div>
</div>
<script>
  // 想看一眼暗色：控制台执行 document.body.classList.toggle('dark')
</script>
</body>
</html>
`;

fs.writeFileSync(path.join(ROOT, 'docs/preview_character.html'), html, 'utf8');
console.log('已生成 docs/preview_character.html（' + Math.round(html.length / 1024) + ' KB）');
