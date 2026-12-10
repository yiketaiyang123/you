/**
 * core/st_adapter.js 里 sendUserMessage / isHostGenerating 的 DOM 行为测试
 *   node tools/test_send_message.mjs
 *
 * 为什么单独测这一段：
 *   1.19 的发送按钮是 #send_but（index.html:8122），旧代码找的
 *   #send_butoon / #send_button / #option_send 三个都不存在，
 *   于是一直退化成「模拟回车」——而回车要求输入框处于焦点、且移动端
 *   默认回车是换行。真实表现就是「手机上点路牌/交战牌没反应」，
 *   而且不报错。这类错误只能靠把选择器逐条钉死来防。
 */
let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

/* ---------------------------------------------------------- 假 DOM */
function makeEl(extra) {
    return Object.assign({
        value: '',
        clicked: 0,
        focused: false,
        events: [],
        dispatchEvent(e) { this.events.push(e); return true; },
        addEventListener() { },
        focus() { this.focused = true; },
        classList: { contains: () => false },
        click() { this.clicked++; },
    }, extra || {});
}

const realEvent = globalThis.Event;
const realKeyboard = globalThis.KeyboardEvent;
const realDoc = globalThis.document;
const realGCS = globalThis.getComputedStyle;

globalThis.Event = class { constructor(type, o) { this.type = type; Object.assign(this, o || {}); } };
globalThis.KeyboardEvent = class extends globalThis.Event { };

function installDoc(map) {
    globalThis.document = {
        querySelector(sel) {
            const parts = String(sel).split(',').map(s => s.trim());
            for (const p of parts) if (map[p]) return map[p];
            return null;
        },
        querySelectorAll() { return []; },
    };
    globalThis.getComputedStyle = (el) => (el && el._style) || { display: 'none', visibility: 'visible' };
}

const AREA_SEL = '#send_textarea';

const st = await import('../core/st_adapter.js');

/* ---------------------------------------------------------- 1 按钮路径 */
group('[1] 有 #send_but 时走按钮，不再退回回车');
{
    const area = makeEl();
    const btn = makeEl();
    installDoc({ [AREA_SEL]: area, '#send_form': makeEl(), '#send_but': btn });

    const r = st.sendUserMessage('（战斗结束）');
    eq(r, true, '返回 true');
    eq(area.value, '（战斗结束）', '文本写进了输入框');
    eq(btn.clicked, 1, '真实按钮被点了一次');
    eq(area.focused, false, '没有再走聚焦+回车那条路');
    eq(area.events.filter(e => e.type === 'input').length, 1, '派发了一次 input（宿主自动高度依赖它）');
    eq(area.events.filter(e => e.type === 'keydown').length, 0, '没有派发键盘事件');
}

group('[2] 旧版按钮仍兼容（#send_button / #option_send）');
{
    const area = makeEl();
    const btn = makeEl();
    installDoc({ [AREA_SEL]: area, '#send_button': btn });
    eq(st.sendUserMessage('x'), true, '#send_button 也能发');
    eq(btn.clicked, 1, '#send_button 被点击');

    const area2 = makeEl();
    const btn2 = makeEl();
    installDoc({ [AREA_SEL]: area2, '#option_send': btn2 });
    eq(st.sendUserMessage('y'), true, '#option_send 也能发');
    eq(btn2.clicked, 1, '#option_send 被点击');
}

group('[3] 一个按钮都没有时才退回「聚焦 + 回车」');
{
    const area = makeEl();
    installDoc({ [AREA_SEL]: area });
    const r = st.sendUserMessage('z');
    eq(r, true, '兜底也算发出');
    eq(area.focused, true, '先聚焦（酒馆只认 activeElement 上的 Enter）');
    eq(area.events.filter(e => e.type === 'keydown' && e.key === 'Enter').length, 1, '派发了一次回车');
}

group('[4] 找不到输入框 → false，不假装成功');
{
    installDoc({});
    eq(st.sendUserMessage('x'), false, '没有输入框返回 false');
}

group('[5] 未连接 API 时直接失败，别弹错误提示');
{
    const area = makeEl();
    const btn = makeEl();
    const form = makeEl({ classList: { contains: (c) => c === 'no-connection' } });
    installDoc({ [AREA_SEL]: area, '#send_form': form, '#send_but': btn });
    eq(st.sendUserMessage('（战斗结束）'), false, 'no-connection 时返回 false');
    eq(area.value, '', '不往输入框里写东西（避免留下半截）');
    eq(btn.clicked, 0, '不点按钮');
}

/* ---------------------------------------------------------- 6 生成态 */
group('[6] isHostGenerating 读 #mes_stop');
{
    installDoc({});
    eq(st.isHostGenerating(), false, '没有 #mes_stop → 没在生成');

    const stopFlex = makeEl({ _style: { display: 'flex', visibility: 'visible' } });
    installDoc({ '#mes_stop': stopFlex });
    eq(st.isHostGenerating(), true, 'display:flex → 正在生成');

    const stopNone = makeEl({ _style: { display: 'none', visibility: 'visible' } });
    installDoc({ '#mes_stop': stopNone });
    eq(st.isHostGenerating(), false, 'display:none → 已结束');

    const stopHidden = makeEl({ _style: { display: 'flex', visibility: 'hidden' } });
    installDoc({ '#mes_stop': stopHidden });
    eq(st.isHostGenerating(), false, 'visibility:hidden → 不可见，按未生成算');
}

/* ---------------------------------------------------------- 7 输入框判空 */
group('[7] hasSendTextareaInput 判空');
{
    const area = makeEl();
    installDoc({ [AREA_SEL]: area });
    eq(st.hasSendTextareaInput(), false, '空 → false');
    area.value = '   \n  ';
    eq(st.hasSendTextareaInput(), false, '纯空白 → false');
    area.value = '我要拔剑';
    eq(st.hasSendTextareaInput(), true, '有字 → true');
}

/* ---------------------------------------------------------- 还原 */
globalThis.Event = realEvent;
globalThis.KeyboardEvent = realKeyboard;
globalThis.getComputedStyle = realGCS;
if (realDoc === undefined) delete globalThis.document; else globalThis.document = realDoc;

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
