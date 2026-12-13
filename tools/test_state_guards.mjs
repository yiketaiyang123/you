import { setPendingEncounter, getPendingEncounter } from '../core/battle_signal.js';
import { restorePending } from '../core/combat_link.js';
import { isProtectedEntry, normalizeEntries } from '../core/worldbook.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x === undefined ? '' : ' → ' + JSON.stringify(x))); }
};

console.log('[1] 换聊天清空待战');
setPendingEncounter({ enemies: [{ name: '霜狼', level: 3 }] }, 'old chat');
ok(!!getPendingEncounter(), '旧聊天有待战');
ok(restorePending(null) === false, '新聊天没有待战存档');
ok(getPendingEncounter() === null, '待战内存被清空，旧“进入对战”不会挂到新聊天');

console.log('[2] MVU 变量规则保护');
ok(isProtectedEntry({ name: '[本体][变量][mvu_update]变量输出规则' }), '变量输出规则受保护');
ok(isProtectedEntry({ name: '[本体][变量][mvu_update]变量更新规则' }), '变量更新规则受保护');
ok(!isProtectedEntry({ name: '[本体][额外设定]战斗生产规则' }), '战斗规则不在保护名单');
const rows = normalizeEntries({ entries: {
    6: { uid: 6, comment: '[本体][变量][mvu_update]变量输出规则', disable: false },
    46: { uid: 46, comment: '[本体][额外设定]战斗生产规则', disable: false },
}});
ok(rows.find(x => x.uid === '6').protected === true, 'normalizeEntries 标记受保护');
ok(rows.find(x => x.uid === '46').protected === false, '普通规则不标记');

console.log(`\n换聊天 / MVU 保护：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
