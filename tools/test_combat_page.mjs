/**
 * 战斗页渲染 + 交互测试（Node 18+，无需真实 DOM）
 *   node tools/test_combat_page.mjs
 *
 * 用极简 DOM 桩，验证：
 *   1. 敌情屏：房间敌人 / 场景名 / 资源条 / 开战按钮；无敌人时给人话
 *   2. 建档 → 编排屏：3 击 × 2 槽、卡池、战术、开始推演
 *   3. 点卡入槽 / 点槽选中 / 取回 / 自动配牌 / 清空
 *   4. 开始推演 → 对战屏：行动轴、对战记录、控制条；单步推进出战报行
 *   5. 打完 → 收战屏：写入正文把战报推进 battle 组
 *   6. 绑定能挂能卸；teardown 回到准备屏
 *   7. 空角色数据给人话，不是空白
 */
import {
    renderCombat, bindCombat, refreshCombat, teardownCombat, getCombatView, getCombatDebug,
} from '../ui/combat_page.js';
import {
    installCombatLink, startBattle, act, finishBattle, getBattleState, abortBattle,
    heroCards, cardsOfUnit, previewDeck, planBattle, stepBattle, runRoundBattle,
    setTactic, autoDeck, battleReport,
} from '../core/combat_link.js';
import { clearPending, takePending } from '../core/injector.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const head = (t) => console.log('\n' + t);

/* ---------------------------------------------------------------- DOM 桩 */

/** 把 '[data-a],[data-b="1"]' 里每个选择器都当成「这个元素带这个属性」。 */
function matchesAny(attrs, sel) {
    return String(sel).split(',').some(part => {
        const m = part.trim().match(/^\[([^\]]+)\]$/);
        if (!m) return false;
        const key = m[1].split('=')[0].trim();
        return Object.prototype.hasOwnProperty.call(attrs, key);
    });
}

function fakeEl(attrs) {
    const a = attrs || {};
    return {
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(a, k) ? String(a[k]) : null),
        hasAttribute: (k) => Object.prototype.hasOwnProperty.call(a, k),
        closest: (sel) => (matchesAny(a, sel) ? fakeEl(a) : null),
        value: a.value != null ? a.value : '',
    };
}

class El {
    constructor(id) { this.id = id || ''; this._html = ''; this._on = {}; }
    set innerHTML(v) { this._html = String(v); }
    get innerHTML() { return this._html; }
    addEventListener(t, f) { (this._on[t] = this._on[t] || []).push(f); }
    removeEventListener(t, f) {
        const a = this._on[t] || [];
        const i = a.indexOf(f);
        if (i >= 0) a.splice(i, 1);
    }
    get listenerCount() {
        return Object.keys(this._on).reduce((s, k) => s + this._on[k].length, 0);
    }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    /** 模拟一次点击：attrs 就是这个「被点元素」带的 data-*。 */
    fire(type, attrs) {
        const ev = { target: fakeEl(attrs) };
        let out;
        (this._on[type] || []).slice().forEach(f => { out = f(ev); });
        return out;
    }
}

const esc = (x) => String(x == null ? '' : x)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 等演出播完（U.busy 落下）再继续，否则下一步会被 busy 直接吞掉。 */
async function settle() {
    for (let i = 0; i < 400; i++) {
        if (!getCombatDebug().busy) return;
        await new Promise(r => setTimeout(r, 15));
    }
}

/* ---------------------------------------------------------------- mock */

installCombatLink({
    load: () => null,
    save: () => {},
    snapshot: () => ({
        hero: {
            name: '卡恩', level: 10, tier: '三',
            attrs: { 力量: 20, 敏捷: 12, 体质: 15, 智力: 10, 精神: 8 },
            equipAtk: 176, equipDef: 60, equipCheck: 6,
        },
        pools: {
            hp: { label: 'HP', cur: 1280, max: 1400 },
            mp: { label: 'MP', cur: 300, max: 600 },
            sp: { label: 'SP', cur: 420, max: 520 },
        },
        skills: [
            { name: '劈斩', power: 60, cd: 0, cost: 10 },
            { name: '烈火诀', power: 120, cd: 2, cost: 40 },
            { name: '铁壁', kind: 'act', desc: '架起护盾' },
        ],
    }),
    commit: () => {},
});

const ROOM = {
    name: '古石冢 · 列柱陪葬廊',
    hostiles: [
        { name: '灰骨守卫', level_info: 'Lv2', count: 2 },
    ],
};

const ctx = {
    esc,
    combat: {
        mounted: () => true,
        state: () => getBattleState(),
        start: (o) => startBattle(o),
        act: (o) => act(o),
        finish: (o) => finishBattle(o),
        abort: () => abortBattle(),
        preview: () => battleReport(),
        hero: () => ({
            name: '卡恩', level: 10,
            hp: { cur: 1280, max: 1400 },
            mp: { cur: 300, max: 600 },
            sp: { cur: 420, max: 520 },
            atk: 176, def: 60, hit: 6,
        }),
        room: () => ROOM,
        cards: () => heroCards(),
        cardsOf: (id) => cardsOfUnit(id),
        check: (d) => previewDeck(d),
        plan: (d) => planBattle(d),
        step: () => stepBattle(),
        runRound: () => runRoundBattle(),
        tactic: (t) => setTactic(t),
        auto: () => autoDeck(),
    },
};

/* ---------------------------------------------------------------- 1 */

head('[1] 敌情屏');
teardownCombat();
const host = new El('host');
let html = renderCombat(ctx, host);
ok(getCombatView() === 'prep', '处于准备屏');
ok(html.includes('古石冢 · 列柱陪葬廊'), '带当前场所名');
ok(html.includes('灰骨守卫'), '列出房间里的敌人');
ok(html.includes('Lv2'), '带等级');
ok(html.includes('×2'), '带数量');
ok(html.includes('开战'), '有开战按钮');
ok(html.includes('1280 / 1400') || html.includes('1280/1400'), '我方血量显示');
ok(html.includes('HP') && html.includes('MP') && html.includes('SP'), '三条资源都在');
ok(html.includes('176'), '攻击值在');
ok(html.includes('wx-b2'), '用的是 v2.1 的战斗样式族');
ok(host.innerHTML === html, '渲染结果写进了宿主');

head('[2] 读不到房间 → 手动添加兜底');
const ctxNoRoom = { ...ctx, combat: { ...ctx.combat, room: () => ({ name: '', hostiles: [] }) } };
html = renderCombat(ctxNoRoom, new El());
ok(html.includes('当前房间没有登记敌人'), '给人话，不是空白');
ok(html.includes('添加'), '仍可手动添加');

head('[3] 空角色数据');
const ctxNoHero = { ...ctx, combat: { ...ctx.combat, hero: () => null } };
html = renderCombat(ctxNoHero, new El());
ok(html.includes('读不到角色数据'), '缺角色时给人话');

head('[4] 开战 → 编排屏');
teardownCombat();
clearPending();
const host2 = new El('c');
const off = bindCombat(ctx, host2);
renderCombat(ctx, host2);
ok(host2.listenerCount === 3, '挂了 click / change / input 三个监听');
host2.fire('click', { 'data-b2-start': '' });
ok(getBattleState() !== null, '建档成功');
ok(getCombatView() === 'prep', '仍停在准备屏（编排阶段）');
html = host2.innerHTML;
ok(html.includes('出牌编排'), '有编排区');
ok((html.match(/data-b2-slot="/g) || []).length === 6, '3 击 × 2 槽 = 6 个槽位');
ok(html.includes('可用技能'), '有卡池');
ok(html.includes('劈斩') && html.includes('烈火诀') && html.includes('铁壁'), '卡池列出角色技能');
ok(html.includes('集火') && html.includes('分散') && html.includes('护佑'), '战术三选一都在');
ok(html.includes('开始推演'), '有开始推演');

head('[5] 点卡入槽 / 取回');
host2.fire('click', { 'data-b2-card': '0' });
let dbg = getCombatDebug();
ok(dbg.deck[0].attack === '劈斩', '第一击攻槽被填上', dbg.deck);
host2.fire('click', { 'data-b2-card': '1' });
dbg = getCombatDebug();
ok(dbg.deck[1].attack === '烈火诀', '第二张自动落到下一个空攻槽', dbg.deck);
host2.fire('click', { 'data-b2-card': '2' });
dbg = getCombatDebug();
ok(dbg.deck[0].action === '铁壁', '动作牌进动槽', dbg.deck);
host2.fire('click', { 'data-b2-unslot': '0:attack' });
dbg = getCombatDebug();
ok(dbg.deck[0].attack === '', '可取回槽里的牌', dbg.deck);

head('[6] 自动配牌 / 清空');
host2.fire('click', { 'data-b2-auto': '' });
dbg = getCombatDebug();
ok(dbg.deck.filter(b => b.attack).length >= 1, '自动配牌填了攻槽', dbg.deck);
host2.fire('click', { 'data-b2-clear': '' });
dbg = getCombatDebug();
ok(dbg.deck.every(b => !b.attack && !b.action), '清空后 6 槽全空', dbg.deck);
host2.fire('click', { 'data-b2-auto': '' });     // 再配回来：空牌全普攻打不过 Lv8
dbg = getCombatDebug();
ok(dbg.deck.filter(b => b.attack).length >= 2, '自动配牌可反复使用', dbg.deck);

head('[7] 战术切换');
host2.fire('click', { 'data-b2-tactic': 'spread' });
ok(getCombatDebug().tactic === 'spread', '界面记住了战术');
ok((getBattleState() || {}).tactic === 'spread', '战术写进了战斗状态');

head('[8] 开始推演 → 对战屏');
host2.fire('click', { 'data-b2-spd': '4' });
await host2.fire('click', { 'data-b2-launch': '' });
ok(getCombatView() === 'btl', '切到对战屏');
html = host2.innerHTML;
ok(html.includes('行 动'), '有行动轴');
ok(html.includes('对战记录'), '有对战记录');
ok(html.includes('单步一击') && html.includes('推完本轮') && html.includes('自动打完'), '控制条齐');
ok(/第 \d+ 轮/.test(html), '显示第几轮');
ok(html.includes('b2-turn'), '战场有回合标记');
ok(html.includes('灰骨守卫·甲') && html.includes('灰骨守卫·乙'), 'count>1 拆成甲乙两只，id 不撞');

head('[9] 单步推进');
await new Promise(r => setTimeout(r, 420));      // 等入场自动推的那一击起跑
await settle();                                  // 再等它演完
const before = (getBattleState() || { lines: [] }).lines.length;
await host2.fire('click', { 'data-b2-step': '' });
await settle();
const after = (getBattleState() || { lines: [] }).lines.length;
ok(after > before, '战报行增加了', { before, after });
html = host2.innerHTML;
// 打到一半就结束也是正常的：对战屏逐行，收战屏成段，两种都算「玩家看得到战报」
const rowsOk = (html.match(/class="b2-lr"/g) || []).length > 0
    || (getCombatView() === 'end' && /剩余生命值/.test(html));
ok(rowsOk, '战报可读', { view: getCombatView(), len: html.length });

head('[10] 打到结束 → 收战屏');
let guard = 0;
while (getBattleState() && !getBattleState().over && guard++ < 40) {
    await host2.fire('click', { 'data-b2-round': '' });
    await settle();
}
const over = getBattleState();
ok(over && over.over === true, '战斗结束', over && over.outcome);
html = host2.innerHTML;
ok(getCombatView() === 'end', '切到收战屏');
ok(html.includes('写入正文'), '有写入正文按钮');
ok(/用时 <b>\d+<\/b> 回合/.test(html), '显示用时');
ok(html.includes('再打一场'), '可再打一场');

head('[11] 写入正文 → 战报入队');
host2.fire('click', { 'data-b2-commit': '' });
const pend = takePending();
ok(pend.length === 1 && pend[0].group === 'battle', '队列里是 battle 组');
ok(/^战斗结果:$/m.test(pend[0].blocks[0]), '战报带结尾行');
ok(getCombatView() === 'prep', '收战后回到准备屏');
ok(getBattleState() === null, '战斗状态已消费');

head('[12] 绑定与清理');
ok(typeof off === 'function', '返回卸载函数');
off();
ok(host2.listenerCount === 0, '卸载后无残留');

teardownCombat();
ok(getCombatView() === 'prep', 'teardown 回到准备屏');
ok(refreshCombat(ctx, new El()) !== '', 'refreshCombat 能直接重画');

head(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
