/**
 * 角色页 v2 的字段抓取回归：
 *   - 装备栏用当前快照，而不是旧的影子空壳
 *   - 药品误进「装备」时不能被标成已装备/不能给装备按钮
 *   - 戒指的 position 必须进戒指槽
 *   - 头部显示玩家 name1，而不是卡里的角色键「主角」
 *   - 列表行对消耗品显示描述
 */
import { renderToHTML, sheetHTML } from '../ui/character_v2.js';
import ItemKeeper from '../src/item-keeper.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x === undefined ? '' : ' → ' + JSON.stringify(x))); }
};

const item = (name, slot, extra = {}) => Object.assign({
    name, slot, quality: '普通', type: slot === 'consumable' ? '消耗品' : slot === 'weapon' ? '武器' : slot === 'trinket' ? '饰品' : '物品',
    tags: [], mods: [], effects: [], lex: [], base: null, bonus: null, count: 1, desc: '', effectText: '', proto: { core: [], lines: [] },
}, extra);

const snap = {
    hero: {
        name: '',
        level: 1, tier: '第一层级/普通', attrPoints: 0,
        attrs: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 },
        attrSlots: { str: 5, agi: 6, con: 6, int: 6, spi: 5 },
        checks: { 力量: 0, 敏捷: 1, 体质: 0, 智力: 0, 精神: 0 },
        combat: { hit: 0, eva: 0, init: 0, resist: 0 },
        equipAtk: 12, equipDef: 0, equipCheck: 1, craftChecks: 0,
    },
    pools: {
        hp: { cur: 628, max: 628, extra: 0 },
        mp: { cur: 500, max: 500, extra: 0 },
        sp: { cur: 600, max: 600, extra: 0 },
    },
    equip: [
        item('灰铁短剑', 'weapon', { position: '左腰系挂', base: { atk: 12 }, tags: ['短剑', '攻击: 12'] }),
        item('粗铜素环', 'trinket', { position: '戒指', base: { check: 1 }, tags: ['戒指', '敏捷检定: +1'] }),
        item('粗制止血膏', 'consumable', { type: '消耗品', desc: '装在厚壁灰陶罐里的暗绿色草药膏体，气味苦涩刺鼻。', effectText: '[自身][使用后][获得1级回复][持续2回合]' }),
    ],
    bag: [],
    skills: [],
    effects: [],
    temporary: [],
};

const staleSheet = {
    identity: { name: '主角' }, attrs: {}, pools: {}, equipment: { list: [], slots: {}, loose: [] },
    bag: [], skills: [], effects: [], temporary: [], craft: {},
};

const ctx = {
    scope: 'chat-test',
    esc: (x) => String(x ?? ''),
    items: { snapshot: () => snap },
    characterSheet: { get: () => staleSheet },
    getCtx: () => ({ name1: '林言' }),
};

const html = renderToHTML(ctx, 'item');
ok(html.includes('林言'), '头部显示玩家名字');
ok(html.includes('2 件'), '装备栏只计可穿戴物，不含药品');
ok(html.includes('粗铜素环'), '饰品出现在物品栏');
ok(html.includes('灰铁短剑'), '武器出现在物品栏');
ok(!/粗制止血膏[\s\S]{0,120}已装备/.test(html), '药品不标已装备');
ok(!html.includes('粗制止血膏') || !/data-wv-act="equip" data-name="粗制止血膏"/.test(html), '药品不给装备按钮');
ok(html.includes('敏捷检定 1'), '五维检定从标签识别');
ok(html.includes('草药膏体') || html.includes('暗绿色'), '消耗品行内显示描述');

const medicineSheet = sheetHTML(snap.equip[2], 'bag');
ok(!medicineSheet.includes('data-wv-act="equip"'), '详情不给药品装备按钮');
ok(medicineSheet.includes('data-wv-act="use"'), '详情保留药品使用按钮');

const statData = {
    主角: {
        属性: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 },
        装备: {
            粗铜素环: { 品质: '普通', 类型: '饰品', 位置: '戒指', 标签: ['敏捷检定: +1'] },
        },
    },
};
const derived = ItemKeeper.derive(statData, {
    'equip:粗铜素环': { slot: 'trinket', quality: '普通', tags: ['敏捷检定: +1'], mods: [], effects: [], lex: [] },
}, { attrs: ['力量', '敏捷', '体质', '智力', '精神'], attrRoles: { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' } });
ok(derived.attrs['敏捷'] === 6, '五维从卡内属性读取');
ok(derived.checks['敏捷'] === 1, '五维检定从装备标签读取');

const medicineInEquip = {
    主角: { 装备: { 粗制止血膏: { 类型: '消耗品', 数量: 2, 描述: '止血。' } } },
};
const used = ItemKeeper.useItem(medicineInEquip, {
    'equip:粗制止血膏': { slot: 'consumable', quality: '普通', count: 2 },
}, '粗制止血膏', 1);
ok(used.ok === true && used.left === 1, '药品误进装备栏也能正常使用/扣数量');

console.log(`\n角色页字段抓取：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
