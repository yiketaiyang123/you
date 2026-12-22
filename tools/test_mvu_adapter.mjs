/**
 * MVU 变量适配器的单元测试
 *   node tools/test_mvu_adapter.mjs
 *
 * 为什么单独测这一段：在拿不到 Mvu 对象时，插件会退到酒馆助手的变量 API。
 * 这个适配器一旦「把空变量当成读到了」，下游 getSnapshot() 会拿到一个空壳 hero，
 * 表现是面板全是 0、还能开出一场 0 血的战斗 —— 没有任何报错。
 */
import fs from 'node:fs';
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

/* ============================================================ 收战写回
 * 真实酒馆 1.19.1（酒馆助手变量适配器）实测：收战后最新楼变量的 stat_data 整层丢失、
 * HP 当前值没写成 0。根因：index.js commitCombatPools 里 replaceCurrentMvuData(sd)
 * 只传了 stat_data 子树；MVU bundle / 适配器都把入参原样交给 replaceVariables，
 * 要的是完整变量对象 data（{ stat_data, schema, ... }）。
 * 这里守住两件事：① 契约本身（只传 sd 一定丢 stat_data 层）② 实际写回函数传的是完整 data。
 */
group('[7] 收战写回：replaceCurrentMvuData 必须收到含 stat_data 的完整变量对象');
{
    // 与真实宿主同形的假 TavernHelper：replaceVariables 整包替换（不会自动包回 stat_data）
    function fakeHelper(initial) {
        let stored = initial;
        const calls = [];
        return {
            calls,
            getVariables(o) { calls.push(['get', o]); return stored; },
            replaceVariables(v, o) { calls.push(['replace', v, o]); stored = v; return Promise.resolve(true); },
        };
    }
    const initialVars = () => ({
        stat_data: {
            主角: {
                等级: 5,
                生命值: { 当前: 628, 上限: { _基础: 628, 额外: 0 } },
                法力值: { 当前: 550, 上限: { _基础: 550, 额外: 0 } },
                体力值: { 当前: 550, 上限: { _基础: 550, 额外: 0 } },
            },
        },
        schema: { 主角: { 生命值: 'number' } },
        display_data: { 主题: '霜谷' },
        其它系统: { 标记: 1 },
    });
    const op = { type: 'message', message_id: 'latest' };

    // ① 契约：适配器把入参原样当整包替换 —— 只传 sd 必然丢掉 stat_data 层（复现原 Bug）
    {
        const th = fakeHelper(initialVars());
        const adapter = makeVarAdapter(th, { getVariables: true, replaceVariables: true });
        const data = adapter.getCurrentMvuData();
        const sd = data.stat_data;
        sd.主角.生命值.当前 = 0;
        adapter.replaceCurrentMvuData(sd);              // 错误旧写法：只传 stat_data 子树
        const latest = th.getVariables(op);
        ok(!latest || latest.stat_data === undefined, '对照复现：只传 stat_data 子树 → 最新楼变量没有 stat_data 层（原 Bug）', latest && Object.keys(latest).slice(0, 4));
    }

    // ② 正确写法：传完整 data → stat_data / schema / 其它顶层键都在，HP 当前值写成 0
    {
        const th = fakeHelper(initialVars());
        const adapter = makeVarAdapter(th, { getVariables: true, replaceVariables: true });
        const data = adapter.getCurrentMvuData();
        data.stat_data.主角.生命值.当前 = 0;
        adapter.replaceCurrentMvuData(data);
        const latest = th.getVariables(op);
        ok(!!(latest && latest.stat_data && latest.stat_data.主角.生命值.当前 === 0), '对照正例：传完整 data → stat_data 保留且 HP 当前值写成 0', latest);
        ok(!!(latest.schema && latest.display_data && latest.其它系统), '对照正例：schema 与其它顶层键不被冲掉', Object.keys(latest));
    }

    // ③ 实际写回函数：用 index.js 真实导出 + 假适配器 / 假 MVU bundle 各跑一遍
    {
        const savedWindow = globalThis.window;
        const savedDocument = globalThis.document;
        globalThis.window = globalThis;
        globalThis.document = {
            readyState: 'loading', addEventListener() {},
            querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
        };
        let writeFn = null, importErr = null;
        try {
            ({ writeCombatPoolsToMvu: writeFn } = await import('../index.js'));
        } catch (e) { importErr = e; }
        if (savedWindow === undefined) delete globalThis.window; else globalThis.window = savedWindow;
        if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument;
        ok(typeof writeFn === 'function', 'index.js 导出可测的收战写回函数 writeCombatPoolsToMvu', importErr && String(importErr));

        if (typeof writeFn === 'function') {
            const hero = { id: 'hero', side: 'ally', hp: { cur: 0, max: 628 }, mp: { cur: 12, max: 550 }, sp: { cur: 33, max: 550 } };
            const mate = { id: 'ally:塞西', side: 'ally', name: '塞西', hp: { cur: 1, max: 800 }, mp: { cur: 0, max: 300 } };

            // 3a. 假适配器（酒馆助手变量 API 路径）
            {
                const th = fakeHelper(initialVars());
                const adapter = makeVarAdapter(th, { getVariables: true, replaceVariables: true });
                const ret = writeFn(adapter, [hero, mate]);
                eq(ret, true, '变量适配器路径：写回返回 true');
                const rep = th.calls.find(c => c[0] === 'replace');
                ok(!!(rep && rep[2] && rep[2].type === 'message' && rep[2].message_id === 'latest'), 'replaceVariables 仍写最新楼 message/latest', rep && rep[2]);
                const passed = rep && rep[1];
                ok(!!(passed && typeof passed === 'object' && passed.stat_data && typeof passed.stat_data === 'object'), '传给 replaceVariables 的是含 stat_data 的完整对象', passed);
                ok(!!(passed.schema && passed.display_data && passed.其它系统 && passed.其它系统.标记 === 1), '完整对象保留 schema / display_data / 其它顶层键', passed && Object.keys(passed));
                const p = passed.stat_data.主角;
                eq(p.生命值.当前, 0, '主角 HP 当前值写成 0');
                eq(p.法力值.当前, 12, '主角 MP 当前值写成 12');
                eq(p.体力值.当前, 33, '主角 SP 当前值写成 33');
                eq(p.生命值.上限._基础, 628, 'HP 上限 _基础 不动');
                eq(p.生命值.上限.额外, 0, 'HP 上限 额外 不动');
                eq(p.法力值.上限._基础, 550, 'MP 上限不动');
                eq(p.体力值.上限._基础, 550, 'SP 上限不动');
                ok(!('塞西' in passed.stat_data) && !('ally:塞西' in passed.stat_data) && !('队友' in passed.stat_data), '不写队友、不造幽灵字段', Object.keys(passed.stat_data));
                eq(Object.keys(passed.stat_data).join(','), '主角', 'stat_data 顶层键不变（只有原主角层）');
                // 宿主读回：最新楼变量仍可被下一次 getCurrentMvuData 读到，HP 不会回弹 628
                const after = adapter.getCurrentMvuData();
                eq(after && after.stat_data.主角.生命值.当前, 0, '宿主最新楼变量读回 HP=0');
            }

            // 3b. 假 MVU bundle（同步 replaceCurrentMvuData；入参必须是同一份 data）
            {
                const data = initialVars();
                const calls = [];
                const bundle = {
                    getCurrentMvuData: () => data,
                    replaceCurrentMvuData: (e) => { calls.push(e); return Promise.resolve(); },
                };
                const ret = writeFn(bundle, [hero, mate]);
                eq(ret, true, 'MVU bundle 路径：写回返回 true');
                eq(calls.length, 1, 'replaceCurrentMvuData 恰好调用一次');
                ok(calls[0] === data, '传给 MVU bundle 的就是 getCurrentMvuData() 返回的完整 data（同一引用）', calls[0] && Object.keys(calls[0]));
                ok(!!(calls[0] && calls[0].stat_data && calls[0].stat_data.主角.生命值.当前 === 0), 'bundle 收到的对象含 stat_data 且 HP=0', calls[0]);
                ok(!!(calls[0].schema && calls[0].其它系统), 'bundle 收到的对象保留其它顶层键');
            }

            // 3c. 异步 replaceVariables 返回 thenable 时挂 catch（不抛同步异常、不产生未处理拒绝）
            {
                let caught = false;
                const thenable = { then() { return thenable; }, catch(fn) { caught = true; return thenable; } };
                const data = initialVars();
                const weird = { getCurrentMvuData: () => data, replaceCurrentMvuData: () => thenable };
                let threw = false, r = false;
                try { r = writeFn(weird, [hero]); } catch (_) { threw = true; }
                ok(!threw && r === true && caught, '异步写回返回 thenable 时挂了 catch（不产生未处理拒绝）', { threw, r, caught });
            }

            // 3d. 边界：没有主角 / 没有 stat_data / 没有 Mvu 都不发写请求
            {
                let n = 0;
                const spy = { getCurrentMvuData: () => ({ stat_data: { 主角: { 生命值: { 当前: 628 } } } }), replaceCurrentMvuData: () => { n++; } };
                eq(writeFn(spy, [{ id: 'e1', side: 'enemy', hp: { cur: 1 } }]), false, '没有我方单位（hero/ally）→ 不写');
                eq(writeFn({ getCurrentMvuData: () => ({}), replaceCurrentMvuData: () => { n++; } }, [hero]), false, '缺 stat_data → 不写');
                eq(writeFn(null, [hero]), false, 'Mvu 为空 → 不写');
                eq(n, 0, '以上边界都没有调用 replaceCurrentMvuData');
            }
        }

        // ④ 源码守卫：防止有人把调用改回 sd（不用启动 index.js 也能抓到）
        {
            const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
            ok(!/replaceCurrentMvuData\s*\(\s*sd\s*\)/.test(src), '源码守卫：index.js 不再出现 replaceCurrentMvuData(sd)');
            const start = src.indexOf('export function writeCombatPoolsToMvu');
            const end = src.indexOf('\nfunction commitCombatPools', start);
            const body = start >= 0 && end > start ? src.slice(start, end) : '';
            ok(body.length > 0, '源码守卫：找到 writeCombatPoolsToMvu 函数体');
            ok(/const data = Mvu\.getCurrentMvuData\(\)/.test(body), '源码守卫：先取完整变量对象 data');
            ok(/Mvu\.replaceCurrentMvuData\(data\)/.test(body), '源码守卫：写回时传的是 data（完整变量对象）');
            ok(!/\[\s*['"]上限['"]\s*\]/.test(body), '源码守卫：写回不碰任何 上限 字段');
            ok(/who\['生命值'\]\['当前'\]\s*=/.test(body) && /who\['法力值'\]\['当前'\]\s*=/.test(body) && /who\['体力值'\]\['当前'\]\s*=/.test(body), '源码守卫：只写主角 生命/法力/体力 的 当前 值');
            ok(/function commitCombatPools\(allies\)\s*\{\s*return writeCombatPoolsToMvu\(getMvu\(\), allies\);/.test(src), '源码守卫：运行时入口 commitCombatPools 仍走同一个可测函数');
            ok(/commit:\s*\(allies\)\s*=>\s*\{\s*try\s*\{\s*commitCombatPools\(allies\)/.test(src), '源码守卫：combat_link 的 commit 回调仍调 commitCombatPools');
        }
    }
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
