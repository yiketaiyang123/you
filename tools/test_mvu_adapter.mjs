/**
 * MVU 变量适配器的单元测试
 *   node tools/test_mvu_adapter.mjs
 *
 * 为什么单独测这一段：在拿不到 Mvu 对象时，插件会退到酒馆助手的变量 API。
 * 这个适配器一旦「把空变量当成读到了」，下游 getSnapshot() 会拿到一个空壳 hero，
 * 表现是面板全是 0、还能开出一场 0 血的战斗 —— 没有任何报错。
 */
import { makeVarAdapter, probeMvu } from '../core/item_link.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

function fakeTh(vars, opts = {}) {
    const calls = [];
    return {
        calls,
        getVariables: (o) => { calls.push(['get', o]); return vars; },
        replaceVariables: opts.noReplace ? undefined : (v, o) => { calls.push(['replace', v, o]); return true; },
        updateVariables: opts.noUpdate ? undefined : (v, o) => { calls.push(['update', v, o]); return true; },
    };
}

group('[1] 读：拿不到真变量时必须返回 null');
{
    const caps = { getVariables: true, replaceVariables: true };
    eq(makeVarAdapter({ getVariables: () => ({}) }, caps).getCurrentMvuData(), null, '空对象 → null');
    eq(makeVarAdapter({ getVariables: () => null }, caps).getCurrentMvuData(), null, 'null → null');
    eq(makeVarAdapter({ getVariables: () => 'x' }, caps).getCurrentMvuData(), null, '字符串 → null');
    eq(makeVarAdapter({ getVariables: () => ({ stat_data: {} }) }, caps).getCurrentMvuData(), null,
        'stat_data 是空对象 → null（空壳会被下游当成有角色）');
    eq(makeVarAdapter({ getVariables: () => ({ 别的系统: 1 }) }, caps).getCurrentMvuData(), null,
        '没有 stat_data → null（不是这张卡的变量）');
}

group('[2] 读：拿到 stat_data 就返回整包');
{
    const vars = { stat_data: { 主角: { 等级: 3 } } };
    const a = makeVarAdapter(fakeTh(vars), { getVariables: true });
    const d = a.getCurrentMvuData();
    ok(!!d && d.stat_data['主角'].等级 === 3, '原样返回，不复制不改写', d);
    eq(a.__woaAdapter, 'tavern-variables', '带适配器标记');
}

group('[3] 写：优先 replaceVariables，退 updateVariables，都没有则不动');
{
    const th = fakeTh({ stat_data: { a: 1 } });
    const a = makeVarAdapter(th, { getVariables: true, replaceVariables: true });
    a.replaceCurrentMvuData({ stat_data: { a: 2 } });
    ok(th.calls.some(c => c[0] === 'replace'), '走 replaceVariables');
    ok(th.calls.filter(c => c[0] === 'get').length === 0, '写不触发读');

    const th2 = fakeTh({ stat_data: {} }, { noReplace: true });
    const a2 = makeVarAdapter(th2, { getVariables: true, replaceVariables: false, updateVariables: true });
    a2.replaceCurrentMvuData({ stat_data: { b: 1 } });
    ok(th2.calls.some(c => c[0] === 'update'), '没有 replace 时退 updateVariables');

    const th3 = fakeTh({ stat_data: {} }, { noReplace: true, noUpdate: true });
    const a3 = makeVarAdapter(th3, { getVariables: true });
    let threw = false;
    try { a3.replaceCurrentMvuData({ stat_data: { c: 1 } }); } catch (_) { threw = true; }
    ok(!threw, '两个写 API 都没有时不抛异常');
}

group('[4] 没有 getVariables 就不造适配器');
{
    eq(makeVarAdapter({}, { getVariables: false }), null, '没有 getVariables → null');
    eq(makeVarAdapter(null, { getVariables: true }), null, '没有 TavernHelper → null');
    eq(makeVarAdapter({ getVariables: () => ({}) }, {}), null, 'caps 未声明 → null');
}

group('[5] 读时带 message/latest 选项（变量在最新一楼）');
{
    const th = fakeTh({ stat_data: { a: 1 } });
    makeVarAdapter(th, { getVariables: true }).getCurrentMvuData();
    const call = th.calls.find(c => c[0] === 'get');
    ok(call && call[1] && call[1].type === 'message' && call[1].message_id === 'latest',
        '选项是 {type:message, message_id:latest}', call && call[1]);
}

/* ============================================================ 对象在≠读得到
 * 手机 TT 上出现过「MVU 命中：window.Mvu」与「未检测到 MVU 变量」同时出现：
 * window.Mvu 只是个空壳（函数在、返回 null），旧代码只看函数存在就认定命中，
 * 于是既不回落变量 API，也不启动等待。
 */
group('[6] 有 Mvu 对象但读不到变量时，必须回落 / 不算命中');

const realWindow = globalThis.window;
const realDocument = globalThis.document;
function setEnv(win) {
    globalThis.window = win;
    // scanFrames 在 node 里找不到 document，给个最小桩
    globalThis.document = { querySelectorAll: () => [], querySelector: () => null, getElementById: () => null };
}

{
    setEnv({
        Mvu: { getCurrentMvuData: () => null },
        TavernHelper: { getVariables: () => ({ stat_data: { 生命值: { 当前: 10 } } }) },
    });
    const r = probeMvu();
    eq(r.hit, 'tavern-variables', '空壳 Mvu 不再算命中，回落到变量 API');
    ok(r.emptyHits.includes('window.Mvu'), '诊断要写清「对象在但读不到」', r.emptyHits);
    eq(r.thApi, 'getVariables', '命中路径也要带上酒馆助手的 API 能力', r.thApi);
}

{
    setEnv({ Mvu: { getCurrentMvuData: () => ({ stat_data: {} }) } });
    const r = probeMvu();
    eq(r.hit, null, '空 stat_data 不算命中');
    ok(r.emptyHits.includes('window.Mvu'), 'emptyHits 仍要记录', r.emptyHits);
}

{
    setEnv({ Mvu: { getCurrentMvuData: () => ({ stat_data: { 生命值: { 当前: 5 } } }) } });
    const r = probeMvu();
    eq(r.hit, 'window.Mvu', '真能读到变量时照常命中');
    eq(r.th, '无', '诊断仍给出酒馆助手有无', r.th);
}

globalThis.window = realWindow;
if (realDocument === undefined) delete globalThis.document; else globalThis.document = realDocument;

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
