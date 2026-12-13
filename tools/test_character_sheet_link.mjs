/**
 * test_character_sheet_link.mjs — 角色影子状态的分聊天存储
 */
import {
    installCharacterLink, resetCharacterLink, loadCharacterSheet, refreshCharacterSheet,
    updateCharacterSheet, getCharacterSheet, getCharacterSheetDiag,
} from '../core/character_sheet_link.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const SNAP = {
    hero: { level: 1, tier: '第一层级/普通', attrs: { 力量: 5 }, equipAtk: 160, equipCheck: 5 },
    heroName: '主角',
    pools: { hp: { cur: 628, max: 628 }, mp: { cur: 550, max: 550 }, sp: { cur: 550, max: 550 } },
    equip: [{ name: '月光剑', slot: 'weapon', quality: '稀有', base: { atk: 160 }, mods: [], effects: [], lex: [], count: 1 }],
    bag: [], skills: [], effects: [], temporary: [],
};

console.log('\n[1] 首次载入：由 MVU 导入并落盘');
const store = {};
let current = SNAP;
resetCharacterLink();
installCharacterLink({
    scope: 'chat-A',
    load: async () => store.sheet || null,
    save: async (v) => { store.sheet = v; },
    snapshot: () => current,
});
const a = await loadCharacterSheet();
ok(a && a.v === 1, '载入了 CharacterSheet', a && a.v);
ok(a.attrs['力量'] === 5 && a.derived.atk === 160, '五维/攻击来自快照');
ok(store.sheet && store.sheet.identity.name === '主角', '首次载入已落盘');
ok(getCharacterSheetDiag().ready === true, '诊断 ready');

console.log('\n[2] 插件动作写回并持久化');
const b = await updateCharacterSheet({ identity: { name: '林言' }, pools: { hp: { cur: 600 } } });
ok(b.identity.name === '林言', '写回名字');
ok(b.pools.hp.cur === 600 && b.pools.hp.max === 628, '资源合并');
ok(store.sheet.identity.name === '林言', '写回后已落盘');

console.log('\n[3] 重装：读回上一份，不重新编造');
resetCharacterLink();
installCharacterLink({
    scope: 'chat-A',
    load: async () => store.sheet || null,
    save: async (v) => { store.sheet = v; },
    snapshot: () => current,
});
const c = await loadCharacterSheet();
ok(c.identity.name === '林言' && c.pools.hp.cur === 600, '重装读回插件写过的值');

console.log('\n[4] 坏存档：回落快照并修复');
store.sheet = { v: 999, broken: true };
resetCharacterLink();
installCharacterLink({
    scope: 'chat-A',
    load: async () => store.sheet || null,
    save: async (v) => { store.sheet = v; },
    snapshot: () => current,
});
const d = await loadCharacterSheet();
ok(d.v === 1 && d.attrs['力量'] === 5, '坏存档被快照替换');
ok(store.sheet.v === 1, '修复后的表已落盘');

console.log('\n[5] MVU 刷新：补新字段，保留插件写回');
await updateCharacterSheet({ identity: { name: '林言' } });
const SNAP2 = JSON.parse(JSON.stringify(SNAP));
SNAP2.hero.equipAtk = 170;
current = SNAP2;
const e = await refreshCharacterSheet();
ok(e.derived.atk === 170, '刷新后新攻击值生效');
ok(e.identity.name === '林言', '刷新保留插件写回的名字');

resetCharacterLink();
console.log(`\n角色影子状态：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(x => console.log('  [FAIL]', x)); process.exit(1); }
console.log('✅ CharacterSheet 分聊天存储、写回、坏档回落可用');
