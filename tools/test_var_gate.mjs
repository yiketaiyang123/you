/**
 * 变量门闸的时序判定（v2.23）
 *   node tools/test_var_gate.mjs
 *
 * 验证的是「快速模式下两个任务必须排在变量更新之后」这条硬约束的判定逻辑：
 *   - 没有 MVU：立刻放行（不干等）
 *   - 更新进行中（started 未 ended）：绝不放行
 *   - ended 但变量还没落到本层：继续等，落盘后才放行
 *   - 正文里有 <UpdateVariable> 却没等到更新：等到超时，不许提前跑
 *   - MVU 在但这轮没有更新：宽限期后放行
 *   - 额外模型解析进行中：继续等
 */
import assert from 'node:assert/strict';

const ctx = { chat: [], eventSource: null, event_types: {} };
globalThis.SillyTavern = { getContext: () => ctx };

const { detectHost, getRawMessage, hasMvuVariables } = await import('../core/st_adapter.js');
const {
    installVarGate, teardownVarGate, waitForVariablesSettled, getVarGateDiag,
} = await import('../core/var_gate.js');

await detectHost();

function makeBus() {
    const map = new Map();
    return {
        on(name, fn) {
            if (!map.has(name)) map.set(name, new Set());
            map.get(name).add(fn);
            return () => map.get(name)?.delete(fn);
        },
        emit(name, ...args) {
            for (const fn of Array.from(map.get(name) ?? [])) fn(...args);
        },
    };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const opts = { quietMs: 60, graceMs: 200, timeoutMs: 1000 };

let pass = 0;
async function t(name, fn) {
    try { await fn(); pass++; console.log('  OK  ' + name); }
    catch (e) { console.log('  FAIL ' + name + '\n       ' + (e?.message ?? e)); process.exitCode = 1; }
}

/**
 * 造一段聊天。mvu=true 时**历史楼层**带变量（说明这张卡有 MVU），
 * 而本轮正文是全新楼层、还没有 variables —— 这正是 MVU 写完之前的样子。
 */
function seed({ mvu = true, text = '正文' } = {}) {
    ctx.chat = [
        { is_user: true, mes: '上一轮输入' },
        { is_user: false, mes: '上一轮正文', swipe_id: 0, variables: mvu ? [{ stat_data: { 主角: {} } }] : undefined },
        { is_user: true, mes: '我往东走' },
        { is_user: false, mes: text, swipe_id: 0 },
    ];
    return 3;   // 本轮正文楼层下标
}
const land = (id) => { ctx.chat[id].variables = [{ stat_data: { 主角: { 生命值: { 当前: 80 } } } }]; };

// ---------------------------------------------------------------------------
await t('没有 MVU：不等，立刻放行', async () => {
    teardownVarGate();
    installVarGate(makeBus());
    const id = seed({ mvu: false });
    assert.equal(hasMvuVariables(), false);
    const t0 = Date.now();
    const r = await waitForVariablesSettled({ ...opts, messageId: id });
    assert.equal(r.reason, 'no-mvu');
    assert.ok(Date.now() - t0 < 600, '不该干等');
});

await t('更新进行中（started 未 ended）：绝不放行', async () => {
    const bus = makeBus();
    teardownVarGate();
    installVarGate(bus);
    const id = seed();
    let done = false;
    const p = waitForVariablesSettled({ ...opts, messageId: id }).then(r => { done = true; return r; });
    bus.emit('mag_variable_update_started', {});
    await sleep(350);
    assert.equal(done, false, '变量还在更新，任务不该启动');
    assert.equal(getVarGateDiag().inFlight, 1);
    land(id);
    bus.emit('mag_variable_update_ended', {}, {});
    const r = await p;
    assert.equal(r.reason, 'updated');
    assert.equal(r.ok, true);
});

await t('ended 但变量还没落到本层：继续等，落盘后才放行', async () => {
    const bus = makeBus();
    teardownVarGate();
    installVarGate(bus);
    const id = seed();
    let done = false;
    const p = waitForVariablesSettled({ ...opts, messageId: id, timeoutMs: 3000 }).then(r => { done = true; return r; });
    bus.emit('mag_variable_update_started', {});
    bus.emit('mag_variable_update_ended', {}, {});
    await sleep(250);
    assert.equal(done, false, '变量没落盘之前不许跑任务');
    land(id);
    const r = await p;
    assert.equal(r.reason, 'updated');
});

await t('正文带 <UpdateVariable> 却没等到更新：等到超时，不许提前跑', async () => {
    teardownVarGate();
    installVarGate(makeBus());
    const id = seed({ text: '正文\n<UpdateVariable>\n_.set("主角.生命值.当前", 80)\n</UpdateVariable>' });
    assert.ok(/<UpdateVariable/i.test(getRawMessage(id).mes));
    const t0 = Date.now();
    const r = await waitForVariablesSettled({ ...opts, messageId: id, timeoutMs: 1000 });
    assert.equal(r.reason, 'timeout');
    assert.equal(r.ok, false);
    assert.ok(Date.now() - t0 >= 900, '必须等到超时');
});

await t('MVU 在但这轮没有更新：宽限期后放行', async () => {
    teardownVarGate();
    installVarGate(makeBus());
    const id = seed();
    const r = await waitForVariablesSettled({ ...opts, messageId: id, graceMs: 200 });
    assert.equal(r.reason, 'idle');
});

await t('额外模型解析进行中：继续等', async () => {
    const bus = makeBus();
    teardownVarGate();
    installVarGate(bus);
    const id = seed();
    globalThis.TavernHelper = { getVariables: () => ({ extra_analysis: true }) };
    let done = false;
    const p = waitForVariablesSettled({ ...opts, messageId: id, timeoutMs: 1500 }).then(r => { done = true; return r; });
    bus.emit('mag_variable_update_started', {});
    bus.emit('mag_variable_update_ended', {}, {});
    land(id);
    await sleep(400);
    assert.equal(done, false, '额外模型解析没结束，变量还没定稿');
    globalThis.TavernHelper = { getVariables: () => ({ extra_analysis: false }) };
    const r = await p;
    assert.equal(r.reason, 'updated');
    delete globalThis.TavernHelper;
});

await t('更新卡死（started 之后一直没有 ended）：不把插件任务一起拖死', async () => {
    const bus = makeBus();
    teardownVarGate();
    installVarGate(bus);
    seed();
    bus.emit('mag_variable_update_started', {});
    assert.equal(getVarGateDiag().inFlight, 1);
    const r = await waitForVariablesSettled({ ...opts, timeoutMs: 1000 });
    assert.equal(r.reason, 'timeout');       // 1 秒超时先到；卡死保护是 20 秒量级
    teardownVarGate();
});

teardownVarGate();
console.log('\n===== ' + pass + ' passed =====');
