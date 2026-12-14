/**
 * test_battle_report_page.mjs — 插件面板「战报」页 + 词条表二级切换
 *
 * 不依赖浏览器：用假宿主节点 + 假事件驱动真实的 renderReport()，
 * 验证 ① tab 只记录战报、没有对战入口 ② 二级切换能到词条表
 * ③ 61 条词条全部写出详细效果 ④ 筛选 / 搜索 / 展开 / 清空可用。
 */
import { renderReport, refreshReport, teardownReport } from '../ui/battle_report_page.js';
import { LEXICON } from '../src/lexicon_data.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const handlers = {};
const fakeInput = { value: '', selectionStart: 0, focus() {}, setSelectionRange() {} };
const host = {
    innerHTML: '',
    addEventListener(type, fn) { handlers[type] = fn; },
    querySelector(sel) { return sel === '#wr-q' ? fakeInput : null; },
    querySelectorAll() { return []; },
};
function click(attrs) {
    const el = {
        getAttribute: (k) => (k in attrs ? attrs[k] : null),
        hasAttribute: (k) => k in attrs,
    };
    handlers.click({ target: { closest: () => el } });
}
function type(value) {
    fakeInput.value = value;
    handlers.input({ target: { id: 'wr-q', value, selectionStart: value.length } });
}

const recs = [
    {
        id: 'r1', at: 1700000000000, scene: '霜谷', outcome: '敌方全灭', win: true,
        beats: 12, rounds: 3, alive: 2, total: 2,
        stats: { dealt: 3200, taken: 800, healed: 200, heaviest: 900 },
        pools: [
            { name: '林言', hp: { cur: 900, max: 1200 }, mp: { cur: 100, max: 500 }, sp: { cur: 50, max: 300 } },
            { name: '塞西', hp: { cur: 0, max: 980 }, mp: { cur: 0, max: 300 }, sp: { cur: 0, max: 0 }, down: true },
        ],
        foes: [], exp: 120, loot: [{ name: '霜纹戒指' }],
        report: '第1回合\n林言 造成 900',
    },
    {
        id: 'r2', at: 1700000100000, scene: '雪原', outcome: '我方全灭', win: false,
        beats: 8, rounds: 2, alive: 0, total: 2,
        stats: { dealt: 900, taken: 2400, healed: 0, heaviest: 400 },
        pools: [], foes: ['雪原游魂'], report: '第1回合',
    },
];
let cleared = false;
const ctx = {
    battleRecords: () => (cleared ? [] : recs),
    clearBattleRecords: () => { cleared = true; },
    confirmBox: (text, cb) => { ok(/清空/.test(text), '清空前有二次确认'); cb(); },
};

renderReport(ctx, host);

/* ---------- 1. 战报视图 ---------- */
let html = host.innerHTML;
ok(html.includes('data-wr-view="report"') && html.includes('data-wr-view="lexicon"'), '顶部有「战报 / 词条表」二级切换');
ok(html.includes('这里只记录打过的战斗'), '写明本页只记录战报');
ok(html.includes('设置页「战斗测试」'), '指路：想试手去设置页战斗测试');
ok(html.includes('霜谷') && html.includes('雪原'), '两条战报都列出来了');
ok(html.includes('>胜<') && html.includes('>败<'), '胜 / 败徽标');
ok(!/进入对战|开始战斗|开战/.test(html), '战报页没有任何对战入口');
ok(!html.includes('wr-rec-body'), '默认收起');
click({ 'data-wr-toggle': 'r1' });
ok(host.innerHTML.includes('wr-rec-body'), '单条能展开');
ok(host.innerHTML.includes('林言 造成 900'), '展开后有战报原文');
ok(host.innerHTML.includes('霜纹戒指'), '展开后有战利品');
click({ 'data-wr': 'expandAll' });
ok((host.innerHTML.match(/wr-rec-body/g) || []).length === 2, '全部展开');
click({ 'data-wr': 'expandAll' });
ok(!host.innerHTML.includes('wr-rec-body'), '全部收起');

/* ---------- 2. 词条表 ---------- */
click({ 'data-wr-view': 'lexicon' });
html = host.innerHTML;
ok(html.includes('战斗词条表'), '切到词条表');
ok(html.includes('共 ' + LEXICON.length + ' 条'), '写明词条总数', html.match(/共 \d+ 条/)?.[0]);
ok(LEXICON.every(e => html.includes('data-lex="' + e.id + '"')), '61 条词条全部列出');
ok(LEXICON.every(e => html.includes(e.name)), '61 条词条名全部写出');
ok(html.includes('总则（怎么组词条）'), '有组装总则');
ok(html.includes('词条数 = 品质等级'), '总则写明词条数 = 品质等级');
ok(html.includes('⌈词条数 ÷ 2⌉'), '总则写明句数 = ⌈词条数 ÷ 2⌉');
ok(html.includes('结算：'), '逐条写明引擎结算口径');
ok(/不与.*断江.*乱星/.test(html), '镇天写明不与断江 / 乱星并存');
ok(html.includes('拒潮与汲川二选一'), '拒潮 / 汲川二选一写出来了');
ok(/<span><i>1级<\/i>/.test(html), '逐级数值写出来了');

/* ---------- 3. 筛选 / 搜索 ---------- */
click({ 'data-wr-cat': 'sure' });
ok(host.innerHTML.includes('当前筛出 1 条'), '按「必中」分类筛出 1 条', host.innerHTML.match(/当前筛出 \d+ 条/)?.[0]);
click({ 'data-wr-cat': 'all' });
click({ 'data-wr-verb': '附加' });
ok(/当前筛出 \d+ 条/.test(host.innerHTML) && !host.innerHTML.includes('当前筛出 ' + LEXICON.length + ' 条'),
    '按动词「附加」筛选后变少');
click({ 'data-wr-verb': 'all' });
type('护盾');
ok(/当前筛出 \d+ 条/.test(host.innerHTML), '搜索能筛');
ok(!host.innerHTML.includes('当前筛出 ' + LEXICON.length + ' 条'), '搜索「护盾」后不是全量');
type('这个词条表里根本没有');
ok(host.innerHTML.includes('没有符合条件的词条'), '搜不到时给空态');
type('');
ok(host.innerHTML.includes('当前筛出 ' + LEXICON.length + ' 条'), '清空搜索后回到全量');

/* ---------- 4. 清空 ---------- */
click({ 'data-wr-view': 'report' });
click({ 'data-wr': 'clear' });
ok(cleared, '清空调用了 clearBattleRecords');
ok(host.innerHTML.includes('还没有战报'), '清空后给空态');

/* ---------- 5. 刷新 / 拆装 ---------- */
cleared = false;
refreshReport(ctx, host);
ok(host.innerHTML.includes('霜谷'), 'refreshReport 能重画');
teardownReport();
ok(true, 'teardownReport 可调用');

/* ---------- 6. 面板 tab 改名为「战报」且没有对战 tab ---------- */
const here = dirname(fileURLToPath(import.meta.url));
const shell = readFileSync(join(here, '..', 'ui', 'shell.js'), 'utf8');
ok(/const TABS = \[[^\]]*'report'[^\]]*\]/.test(shell), 'tab 列表里有 report');
ok(!/'combat'/.test(shell), 'tab 列表里没有 combat（面板不再是对战入口）');
ok(shell.includes('战报'), 'tab 文案是「战报」');
ok(!shell.includes('renderCombat'), '主壳不再挂载对战页');

console.log(`战报页 / 词条表：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 战报页只记录战报；词条表把 61 条词条的详细效果全部写出');
