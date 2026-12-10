/**
 * core/auto_report.js 的单元测试
 *   node tools/test_auto_report.mjs
 *
 * 这一段决定「收战后插件能不能安全地替玩家发那条消息」。
 * 它必须挡住的三种情况，任何一种放过去都会破坏聊天记录：
 *   - 宿主正在生成 → 插队 / 二次生成
 *   - 输入框里有玩家打的字 → 覆盖他的草稿
 *   - 三秒内重复回调 → 连发两条
 * 而且「不发」必须给出可读理由，不能静默吞掉战报。
 */
import {
    decideAutoReport, autoSendReport, getAutoReportDiag, resetAutoReport,
    AUTO_TEXT, COOLDOWN_MS, REASON_TEXT,
} from '../core/auto_report.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

/* ------------------------------------------------------------ 1 判定表 */
group('[1] 判定表：五种不该发 + 一种该发');
{
    eq(decideAutoReport({ enabled: false, pending: true }).reason, 'off', '关掉开关 → off');
    eq(decideAutoReport({ enabled: true, pending: false }).reason, 'no-pending', '没有待发块 → no-pending');
    eq(decideAutoReport({ pending: true, generating: true }).reason, 'generating', '生成中 → generating');
    eq(decideAutoReport({ pending: true, inputDirty: true }).reason, 'input-dirty', '输入框有字 → input-dirty');
    eq(decideAutoReport({ pending: true, sinceLast: 100 }).reason, 'cooldown', '距上次 100ms → cooldown');
    eq(decideAutoReport({ pending: true, sinceLast: COOLDOWN_MS }).reason, 'ok', '刚好到冷却线 → 可以发');
    eq(decideAutoReport({ pending: true, sinceLast: null }).reason, 'ok', '从未发过 → 可以发');
    eq(decideAutoReport({ pending: true }).go, true, '默认参数（有待发、没在生成、没草稿）→ go');
    eq(decideAutoReport().reason, 'no-pending', '空参数不炸，按无待发改走');
    eq(decideAutoReport(null).reason, 'no-pending', '传 null 也不炸');
}

group('[2] 优先级：越靠前越不该被后面的条件翻案');
{
    // 关掉开关就该彻底闭嘴，哪怕队列里有东西、也没在生成
    eq(decideAutoReport({ enabled: false, pending: true, generating: false, inputDirty: false }).reason, 'off',
        'off 优先于一切');
    // 没有待发块时，不该因为「生成中」而报生成中，否则日志会误导排查
    eq(decideAutoReport({ pending: false, generating: true }).reason, 'no-pending', 'no-pending 优先于 generating');
    eq(decideAutoReport({ pending: true, generating: true, inputDirty: true }).reason, 'generating',
        'generating 优先于 input-dirty（先等生成结束，再看草稿）');
    // 冷却只挡「刚发过」，不挡其它理由
    eq(decideAutoReport({ pending: true, inputDirty: true, sinceLast: 0 }).reason, 'input-dirty',
        'input-dirty 优先于 cooldown');
}

group('[3] 冷却可注入，不被常量写死');
{
    eq(decideAutoReport({ pending: true, sinceLast: 900, cooldownMs: 1000 }).reason, 'cooldown', '自定义 1000ms 内 → cooldown');
    eq(decideAutoReport({ pending: true, sinceLast: 1200, cooldownMs: 1000 }).reason, 'ok', '超过自定义冷却 → ok');
    eq(decideAutoReport({ pending: true, sinceLast: 900, cooldownMs: 0 }).reason, 'ok', '冷却 0 等于不挡');
}

/* ------------------------------------------------------------ 4 执行 */
group('[4] 该发的时候真的发，且带默认文案');
{
    resetAutoReport();
    let got = null;
    const r = autoSendReport({ pending: true, send: (t) => { got = t; return true; } });
    eq(r.ok, true, '发成功返回 ok');
    eq(got, AUTO_TEXT, '发出的是默认文案');
    eq(r.note, REASON_TEXT.ok, '带回可读说明');
    ok(/战斗结束/.test(got), '文案能看出这是战斗收尾');
    ok(AUTO_TEXT.length <= 20, '文案足够短（≤20 字）', AUTO_TEXT.length);
    eq(getAutoReportDiag().lastReason, 'ok', '诊断记为 ok');
    ok(getAutoReportDiag().lastAt > 0, '诊断记下了发送时间');
}

group('[5] 自定义文案优先');
{
    resetAutoReport();
    let got = null;
    autoSendReport({ pending: true, text: '（收刀）', send: (t) => { got = t; return true; } });
    eq(got, '（收刀）', '传了 text 就用它');
    resetAutoReport();
    let got2 = null;
    autoSendReport({ pending: true, text: '', send: (t) => { got2 = t; return true; } });
    eq(got2, AUTO_TEXT, '空串回落到默认文案');
}

group('[6] 不支持发送时不装作发了');
{
    resetAutoReport();
    const r = autoSendReport({ pending: true });
    eq(r.ok, false, '没给 send → 不算成功');
    eq(r.reason, 'send-failed', '理由 send-failed');
    ok(/队列/.test(r.note), '说明里明确战报还在队列', r.note);
    eq(getAutoReportDiag().lastAt, 0, '失败不写发送时间');
}

group('[7] send 返回 false / 抛异常：都算失败，不写冷却');
{
    resetAutoReport();
    const a = autoSendReport({ pending: true, send: () => false });
    eq(a.reason, 'send-failed', '返回 false → send-failed');
    eq(getAutoReportDiag().lastAt, 0, '返回 false 不写时间（否则会被冷却挡住）');

    resetAutoReport();
    const b = autoSendReport({ pending: true, send: () => { throw new Error('发送框被锁'); } });
    eq(b.reason, 'send-failed', '抛异常也是 send-failed，不冒泡');
    ok(getAutoReportDiag().lastError.indexOf('发送框被锁') !== -1, '异常原文进诊断', getAutoReportDiag().lastError);
}

group('[8] 成功之后进入冷却，冷却过后能再发');
{
    resetAutoReport();
    let n = 0;
    let clock = 1000;
    const send = () => { n++; return true; };
    const now = () => clock;

    const r1 = autoSendReport({ pending: true, send, now });
    eq(r1.ok, true, '第一次发成功');
    const r2 = autoSendReport({ pending: true, send, now });
    eq(r2.reason, 'cooldown', '同一时刻第二次被冷却挡住');
    eq(n, 1, '实际只发出一次');

    clock += COOLDOWN_MS + 1;
    const r3 = autoSendReport({ pending: true, send, now });
    eq(r3.ok, true, '冷却过后能再发');
    eq(n, 2, '第二次真的发出');
}

group('[9] 布尔与函数两种入参都认');
{
    resetAutoReport();
    let reads = 0;
    const r = autoSendReport({
        enabled: () => true,
        pending: () => { reads++; return true; },
        generating: () => false,
        inputDirty: () => false,
        send: () => true,
    });
    eq(r.ok, true, '函数形式能跑通');
    eq(reads, 1, 'pending 只求值一次');

    resetAutoReport();
    const r2 = autoSendReport({
        enabled: () => false,
        pending: () => true,
        send: () => { throw new Error('不该被调用'); },
    });
    eq(r2.reason, 'off', 'enabled 函数返回 false → off，且不调用 send');
}

group('[10] 每个理由都有中文说明（不能只留英文码）');
{
    const reasons = ['ok', 'off', 'no-pending', 'generating', 'input-dirty', 'cooldown', 'send-failed'];
    reasons.forEach((k) => {
        const t = REASON_TEXT[k];
        ok(typeof t === 'string' && t.length >= 8, k + ' 有可读说明', t);
        ok(/[\u4e00-\u9fa5]/.test(t || ''), k + ' 是中文', t);
    });
    ok(!REASON_TEXT['no-pending'].includes('队列'), '「没有待发战报」不应提队列（会自相矛盾）');
}

group('[11] reset 清干净，便于测试与重连');
{
    resetAutoReport();
    autoSendReport({ pending: true, send: () => true });
    ok(getAutoReportDiag().lastAt > 0, '先有一条发送记录');
    resetAutoReport();
    const d = getAutoReportDiag();
    eq(d.lastAt, 0, 'lastAt 归零');
    eq(d.lastReason, '', 'lastReason 清空');
    eq(d.lastError, '', 'lastError 清空');
    eq(d.text, AUTO_TEXT, '文案常量不变');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
