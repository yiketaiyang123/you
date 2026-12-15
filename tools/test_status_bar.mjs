/**
 * test_status_bar.mjs — 角色状态栏的真实取数
 *   · 卡面写「攻击: 160」时，物品/状态栏/协议条目都用 160，不再随机成 157
 *   · CHECKUP_STR 的 +5 进 derive().equipCheck，顶栏出现「检定 +5」
 *   · 物品行不再出现「攻击: 160 · 攻击 160」这种自相矛盾
 */
import ItemKeeper from '../src/item-keeper.js';
import { formatItem } from '../src/protocol_format.js';
import { renderToHTML } from '../ui/character_v2.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

console.log('\n[1] 卡面数值优先');
const weapon = {
    名称: '月光剑', 品质: '稀有', 类型: '武器',
    标签: ['单手剑', '攻击: 160'],
    描述: '剑身在月光下会发出银色光芒。',
};
const rec = ItemKeeper.forge(weapon, 'equip', '命定之诗与黄昏之歌v4.3');
ok(rec.base && rec.base.atk === 160, '标签「攻击: 160」必须采用', rec.base);
ok(rec.slot === 'weapon' && rec.quality === '稀有', '槽位/品质不变');
ok(rec.parsed === true, '有卡面数值就标记已解析');

const armor = ItemKeeper.forge({ 名称: '锁子甲', 品质: '稀有', 类型: '防具', 标签: ['护甲', '防御: 150'] }, 'equip', 'x');
ok(armor.base && armor.base.def === 150, '防具「防御: 150」必须采用', armor.base);

const skill = ItemKeeper.forge({ 名称: '烈焰锤', 品质: '稀有', 类型: '技能', 标签: ['主动', '威力: 300', '消耗: 50'] }, 'skill', 'x');
ok(skill.base && skill.base.power === 300 && skill.base.cost === 50, '技能威力/消耗采用卡面', skill.base);

const unique = ItemKeeper.forge({ 名称: '无名圣剑', 品质: '唯一', 类型: '武器', 标签: ['攻击: 999'] }, 'equip', 'x');
ok(unique.base && unique.base.atk === 999 && unique.unique === true, '唯一装备也采用卡面数值', unique.base);

const fallback = ItemKeeper.forge({ 名称: '无数字长剑', 品质: '稀有', 类型: '武器', 标签: ['单手剑'] }, 'equip', 'x');
ok(fallback.base && fallback.base.atk > 0, '卡里没写数值才随机', fallback.base);

const protoOnly = ItemKeeper.forge({ 名称: '无数字长剑', 品质: '稀有', 类型: '武器', 标签: ['单手剑'] }, 'bag', 'x', null, { prototypeOnly: true });
ok(protoOnly.base === null && protoOnly.prototype === true, '生产原型不随机基础值', protoOnly.base);
ok(protoOnly.mods.length === 0 && protoOnly.effects.length === 0 && protoOnly.lex.length === 0, '生产原型不抽词条/特效');
ok(protoOnly.parsed === false, '生产原型标记未解析');

console.log('\n[2] 检定加值进 derive');
const statData = {
    主角: {
        等级: 1, 生命层级: '第一层级/普通',
        属性: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 },
        生命值: { 当前: 628, 上限: { _基础: 628, 额外: 0 } },
        法力值: { 当前: 550, 上限: { _基础: 550, 额外: 0 } },
        体力值: { 当前: 550, 上限: { _基础: 550, 额外: 0 } },
        装备: { 月光剑: weapon }, 背包: {}, 技能: {},
    },
};
const items = {
    'equip:月光剑': Object.assign({}, rec, {
        mods: [{ id: 'lex.CHECKUP_STR', lexId: 'CHECKUP_STR', lv: 3, text: '力量检定+ 5 点', value: 5 },
            { id: 'lex.HIT_UP', lexId: 'HIT_UP', lv: 2, text: '命中+ 2 点', value: 2 }],
        lex: [{ id: 'CHECKUP_STR', lv: 3 }],
    }),
};
const d = ItemKeeper.derive(statData, items, null);
ok(d.equipAtk === 160, 'derive 攻击用 160', d.equipAtk);
ok(d.equipCheck === 5, 'derive 检定含 CHECKUP_STR +5', d.equipCheck);
ok(d.checks && d.checks['力量'] === 5, '五维检定按属性名聚合', d.checks);
ok(d.combat && d.combat.hit === 2, '战斗修正聚合命中', d.combat);
ok(d.attrs['力量'] === 5 && d.attrs['精神'] === 5, '五维不被覆盖');

console.log('\n[2.1] 老存档迁移：只改基础值，不重掷词条');
const oldRec = {
    name: '月光剑', slot: 'weapon', quality: '稀有', uid: 'equip:月光剑',
    base: { atk: 157 }, bonus: null,
    mods: [{ id: 'lex.CHECKUP_STR', lexId: 'CHECKUP_STR', lv: 3, text: '力量检定+ 5 点', value: 5 }],
    lex: [{ id: 'CHECKUP_STR', lv: 3 }],
    effects: [], desc: '', type: '武器', tags: ['单手剑', '攻击: 160'], parsed: true,
};
const storeData = {
    items: { 'equip:月光剑': oldRec },
    seen: { bag: {}, equip: { 月光剑: { q: '稀有', t: '武器', n: 1 } }, skill: {} },
};
const keeper = ItemKeeper.createKeeper({ store: { get: () => storeData, set: () => {} }, salt: '命定之诗与黄昏之歌v4.3' });
keeper.reconcile(statData);
const migrated = storeData.items['equip:月光剑'];
ok(migrated.base && migrated.base.atk === 160, '老记录基础值迁移到 160', migrated.base);
ok(migrated.mods && migrated.mods[0] && migrated.mods[0].lexId === 'CHECKUP_STR', '老记录词条不被重掷', migrated.mods);

console.log('\n[3] 状态栏/物品行');
const proto = formatItem(Object.assign({}, rec, {
    tags: ['单手剑', '攻击: 160'],
    mods: items['equip:月光剑'].mods,
    lex: items['equip:月光剑'].lex,
}));
ok(proto.core.indexOf('［攻击：160］') >= 0, '协议基础条目用 160', proto.core);

const snap = {
    hero: {
        level: 1, tier: '第一层级/普通', tierCoef: 2,
        attrs: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 },
        equipAtk: 160, equipDef: 0, equipCheck: 5, checks:{力量:5},
    },
    heroName: '主角',
    pools: {
        hp: { label: 'HP', cur: 628, max: 628, extra: 0 },
        mp: { label: 'MP', cur: 550, max: 550, extra: 0 },
        sp: { label: 'SP', cur: 550, max: 550, extra: 0 },
    },
    equip: [Object.assign({}, rec, {
        tags: ['单手剑', '攻击: 160'],
        mods: items['equip:月光剑'].mods,
        lex: items['equip:月光剑'].lex,
        proto,
        position: '左腰系挂',
        count: 1,
    })],
    bag: [], skills: [], items: [],
};
const ctx = {
    esc: (x) => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    toast: () => {},
    items: { snapshot: () => snap },
};
const html = renderToHTML(ctx, 'character', {});
ok(html.indexOf('628/628') >= 0, 'HP 628/628');
ok(html.indexOf('550/550') >= 0, 'MP/SP 550/550');
ok(html.indexOf('攻击 160') >= 0, '顶栏攻击 160');
ok(html.indexOf('攻击 157') < 0, '不应出现 157');
ok(!html.includes('检定 +5') && html.includes('力量检定 5'), '检定在对应属性展示');
ok(html.indexOf('攻击: 160 · 攻击 160') < 0, '物品行不重复拼攻击');
ok(html.indexOf('wv-hero') >= 0 && html.indexOf('wv-portrait') >= 0, '原型角色头（头像位）存在');
ok(html.indexOf('wv-attr-panel') >= 0, '属性面板存在');
ok(html.indexOf('五维检定') >= 0 && html.indexOf('战斗修正') >= 0 && html.indexOf('状态效果') >= 0, '属性面板三段齐全');
const gearHtml=renderToHTML(ctx,'character',{tab:'gear'});
ok(gearHtml.includes('左腰系挂') && gearHtml.includes('月光剑'), '装备清单显示穿戴位置及全名');
ok(html.indexOf('月光剑') >= 0, '装备名仍在');

console.log(`\n状态栏取数：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  [FAIL]', b)); process.exit(1); }
console.log('✅ 卡面数值优先、检定进状态栏、物品行不矛盾');
