import wp from 'file:///D:/世界优化助手开发/you/prompts/world_pack_init.js';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  PASS ' + m); } else { fail++; console.log('  FAIL ' + m); } };

console.log('== 版本与字段 ==');
ok(wp.VERSION === 'v1.3', 'VERSION = v1.3（实际 ' + wp.VERSION + '）');
const S = wp.SYSTEM;
const cnt = (S.match(/attrRoles/g) || []).length;
ok(cnt >= 6, 'SYSTEM 里 attrRoles 出现 ' + cnt + ' 次（定义/约束/两处示例/confidence）');
ok(S.includes('"attrRoles": { "str": "力量"'), 'schema 里有 attrRoles 定义');
ok(S.includes('值必须逐字取自 attrs 数组'), '字段约束写明「逐字取自 attrs」');
ok(S.includes('不许同一个原词占两个槽'), '字段约束禁止一词占两槽');
ok(S.includes('str  物理主属性'), '五个语义槽有中文释义');

console.log('== 示例 JSON 合法性 ==');
const lines = S.split('\n');
const jsonLines = lines.filter(l => l.trim().startsWith('{"world"'));
ok(jsonLines.length === 2, '找到 2 个示例 JSON（实际 ' + jsonLines.length + '）');
jsonLines.forEach((l, i) => {
    let obj = null, err = '';
    try { obj = JSON.parse(l.trim()); } catch (e) { err = e.message; }
    ok(!!obj, '示例 ' + (i === 0 ? 'A' : 'B') + ' 可解析' + (err ? '（' + err + '）' : ''));
    if (!obj) return;
    const r = obj.attrRoles || {};
    const keys = Object.keys(r).sort().join(',');
    ok(keys === 'agi,con,int,spi,str', '示例 ' + (i === 0 ? 'A' : 'B') + ' attrRoles 键齐全（' + keys + '）');
    const bad = Object.keys(r).filter(k => r[k] !== null && !(obj.attrs || []).includes(r[k]));
    ok(bad.length === 0, '示例 ' + (i === 0 ? 'A' : 'B') + ' 映射值都来自 attrs' + (bad.length ? '（越界：' + bad.join(',') + '）' : ''));
    const vals = Object.keys(r).map(k => r[k]).filter(Boolean);
    ok(new Set(vals).size === vals.length, '示例 ' + (i === 0 ? 'A' : 'B') + ' 没有一詞占两槽');
    ok(obj.confidence && obj.confidence.attrRoles, '示例 ' + (i === 0 ? 'A' : 'B') + ' confidence 含 attrRoles');
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
