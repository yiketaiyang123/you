/**
 * test_character_sheet.mjs — 插件角色数据模型（纯函数）
 * 目标：原型需要的字段形状稳定；MVU 缺字段时给空值，不编数值。
 */
import {
    SHEET_VERSION, SLOT_DEFS, emptySheet, importFromSnapshot, mergeSheet, validateSheet, slotKeyOf,
} from '../src/character-sheet.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const SNAP = {
    hero: {
        level: 1, tier: '第一层级/普通', tierCoef: 2,
        attrs: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 },
        attrSlots: { str: 5, agi: 6, con: 6, int: 6, spi: 5 },
        equipAtk: 160, equipDef: 0, equipCheck: 5, attrPoints: 0,
    },
    heroName: '主角',
    pools: {
        hp: { cur: 628, max: 628, extra: 0 },
        mp: { cur: 550, max: 550, extra: 0 },
        sp: { cur: 550, max: 550, extra: 0 },
    },
    equip: [
        { name: '月光剑', slot: 'weapon', quality: '稀有', type: '武器', position: '左腰系挂', base: { atk: 160 }, tags: ['单手剑', '攻击: 160'], mods: [], effects: [], lex: [], proto: { core: ['［攻击：160］'], lines: [] }, count: 1, parsed: true },
        { name: '锁子甲', slot: 'armor', quality: '稀有', type: '防具', position: '躯干', base: { def: 150 }, tags: ['护甲'], mods: [], effects: [], lex: [], count: 1, parsed: true },
        { name: '黄玉戒指', slot: 'trinket', quality: '优良', type: '饰品', position: '戒指', base: { check: 2 }, tags: ['戒指'], mods: [], effects: [], lex: [], count: 1, parsed: true },
    ],
    bag: [{ name: '治疗药水', slot: 'consumable', quality: '优良', type: '药剂', count: 3, base: null, mods: [], effects: [], lex: [], parsed: true }],
    skills: [{ name: '烈焰锤', slot: 'skill', quality: '稀有', type: '技能', base: { power: 300, cost: 50 }, mods: [], effects: [], lex: [], count: 1, parsed: true }],
    effects: [{ name: '祝福', type: '增益', remain: 2 }],
    temporary: [{ name: '临时佣兵', hp: 100 }],
    party: [],
};

console.log('\n[1] 空表与校验');
const empty = emptySheet();
ok(empty.v === SHEET_VERSION, '版本号');
ok(validateSheet(empty).ok, '空表应通过结构校验');
ok(SLOT_DEFS.length === 11, '原型 11 个细分槽');
ok(empty.equipment.slots.main.length === 0, '空槽是空数组');
ok(validateSheet(null).ok === false, 'null 应校验失败');

console.log('\n[2] 从 MVU 快照导入');
const sh = importFromSnapshot(SNAP, { now: 123, scope: 'chat-1', heroKey: '主角' });
ok(sh.identity.level === 1, '等级');
ok(sh.identity.tier === '第一层级/普通', '层级');
ok(sh.identity.name === '主角', '名字来自 hero.name/heroName');
ok(sh.attrs['力量'] === 5 && sh.attrs['精神'] === 5, '五维原词');
ok(sh.pools.hp.cur === 628 && sh.pools.hp.max === 628, 'HP');
ok(sh.pools.mp.max === 550 && sh.pools.sp.max === 550, 'MP/SP');
ok(sh.derived.atk === 160 && sh.derived.check === 5, '攻击/检定');
ok(sh.equipment.list.length === 3, '装备原列表');
ok(sh.equipment.slots.main.length === 1 && sh.equipment.slots.main[0].name === '月光剑', '武器进主槽');
ok(sh.equipment.slots.body[0].name === '锁子甲', '防具进身槽');
ok(sh.equipment.slots.ring[0].name === '黄玉戒指', '戒指进戒指槽');
ok(sh.bag.length === 1 && sh.skills.length === 1, '背包/技能');
ok(sh.effects.length === 1, '状态效果');
ok(sh.temporary.length === 1, '临时角色在插件会话态');
ok(sh.source.importedAt === 123 && sh.source.scope === 'chat-1', '来源信息');
ok(validateSheet(sh).ok, '导入表应通过校验');

console.log('\n[3] 槽位判定与合并');
ok(slotKeyOf({ slot: 'weapon', position: '左手' }) === 'off', '左手武器进副槽');
ok(slotKeyOf({ slot: 'armor', position: '头部' }) === 'head', '头盔进头槽');
ok(slotKeyOf({ slot: 'trinket', position: '项链' }) === 'neck', '项链进项链槽');
ok(slotKeyOf({ slot: 'material' }) === 'other', '材料落其它');
const merged = mergeSheet(sh, { identity: { name: '林言' }, pools: { hp: { cur: 600 } } });
ok(merged.identity.name === '林言', '合并且保留旧字段');
ok(merged.pools.hp.cur === 600 && merged.pools.hp.max === 628, '资源合并');
ok(merged.attrs['力量'] === 5, '合并不丢五维');

console.log('\n[4] 缺数据不编造');
const bare = importFromSnapshot({});
ok(bare.attrs && Object.keys(bare.attrs).length === 0, '没有属性就空对象');
ok(bare.pools.hp.max === 0 && bare.pools.hp.cur === 0, '没有资源就 0');
ok(bare.equipment.list.length === 0 && bare.temporary.length === 0, '没有装备/临时角色就空');
ok(validateSheet(bare).ok, '空快照也能渲染');

console.log('\n[5] 误入装备栏的消耗品');
const stray = importFromSnapshot({ equip: [{ name: '草药膏', slot: 'consumable', type: '消耗品', count: 1 }], bag: [] });
ok(stray.equipment.list.length === 0, '消耗品不占装备位');
ok(stray.bag.length === 1 && stray.bag[0].name === '草药膏', '消耗品回到背包');
ok(validateSheet(stray).ok, '修正后结构仍合法');

console.log(`\n角色数据模型：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  [FAIL]', b)); process.exit(1); }
console.log('✅ CharacterSheet 形状稳定，MVU 缺字段不编造');
