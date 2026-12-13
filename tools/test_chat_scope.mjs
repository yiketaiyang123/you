/**
 * test_chat_scope.mjs — 切聊天复位
 * 只验证接线层可复位、可重装；真实双聊天串味要再用浏览器验。
 */
import { installItemLink, resetItemLink, isReady, getItemLinkDiag } from '../core/item_link.js';
import { installCraftLink, resetCraftLink, isCraftReady } from '../core/craft_link.js';
import { installCombatLink, resetCombatLink } from '../core/combat_link.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const Mvu = {
    getCurrentMvuData: () => ({ stat_data: { 主角: { 背包: {}, 装备: {}, 技能: {}, 生命值: { 当前: 1, 上限: { _基础: 1, 额外: 0 } } } } }),
    replaceCurrentMvuData: () => {},
};
const store = { get: () => ({}), set: () => {} };

console.log('\n[1] 物品接线可复位重装');
resetItemLink();
const a = installItemLink({ Mvu, store, getSalt: () => 'chat-A' });
ok(a.ok === true && isReady(), '第一次挂载成功', a);
ok(getItemLinkDiag().salt === 'chat-A', 'salt 是 chat-A');
const resetA = resetItemLink();
ok(resetA.ok === true && !isReady(), 'reset 后不再 ready');
const b = installItemLink({ Mvu, store, getSalt: () => 'chat-B' });
ok(b.ok === true && isReady(), 'reset 后可重新挂载', b);
ok(getItemLinkDiag().salt === 'chat-B', '新 salt 生效，不是旧闭包', getItemLinkDiag().salt);

console.log('\n[2] 生产接线可复位重装');
resetCraftLink();
const c1 = installCraftLink({ Mvu, keeper: globalThis.__WOA_ITEM_KEEPER__, salt: 'chat-A', load: () => ({}), save: () => {} });
ok(c1.ok === true && isCraftReady(), '第一次生产挂载成功', c1);
resetCraftLink();
ok(!isCraftReady(), 'reset 后生产不再 ready');
const c2 = installCraftLink({ Mvu, keeper: globalThis.__WOA_ITEM_KEEPER__, salt: 'chat-B', load: () => ({}), save: () => {} });
ok(c2.ok === true && isCraftReady(), 'reset 后可重新挂载', c2);

console.log('\n[3] 战斗接线可复位');
resetCombatLink();
const c3 = installCombatLink({ load: () => null, save: () => {}, snapshot: () => null, getPack: () => null });
ok(c3.ok === true, '第一次战斗挂载成功', c3);
resetCombatLink();
ok(true, 'reset 不抛异常');

console.log(`\n切聊天复位：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  [FAIL]', b)); process.exit(1); }
console.log('✅ 接线层可复位、可重装，salt 不再沿用旧闭包');
