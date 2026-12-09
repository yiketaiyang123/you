/**
 * 战斗页渲染测试（Node 18+，无需真实 DOM）
 *   node tools/test_combat_page.mjs
 *
 * 用极简 DOM 桩，只验证：
 *   1. 三屏切换：准备 → 战斗 → 结算
 *   2. 关键信息在（敌人、血条、回合数、战报、按钮）
 *   3. 空数据（读不到角色 / 没有敌人）给人话，不是空白
 *   4. bindCombat 能挂能卸，不重复绑定
 */
import {
    renderCombat, bindCombat, refreshCombat, teardownCombat, getCombatView,
} from '../ui/combat_page.js';
import {
    installCombatLink, startBattle, act, finishBattle, getBattleState, abortBattle,
} from '../core/combat_link.js';
import { clearPending, takePending } from '../core/injector.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};

/* ---------------------------------------------------------------- DOM 桩 */

class El {
    constructor(id) { this.id = id || ''; this._html = ''; this._n = 0; }
    set innerHTML(v) { this._html = String(v); }
    get innerHTML() { return this._html; }
    addEventListener() { this._n++; }
    removeEventListener() { this._n = Math.max(0, this._n - 1); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
}

const esc = (x) => String(x == null ? '' : x)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* ---------------------------------------------------------------- mock */

installCombatLink({
    load: () => null,
    save: () => {},
    snapshot: () => ({
        hero: {
            level: 10, tier: '三',
            attrs: { 力量: 20, 敏捷: 12, 体质: 15, 智力: 10, 精神: 8 },
            equipAtk: 176, equipDef: 60, equipCheck: 6,
        },
        pools: {
            hp: { label: 'HP', cur: 1280, max: 1400 },
            mp: { label: 'MP', cur: 300, max: 600 },
            sp: { label: 'SP', cur: 420, max: 520 },
        },
    }),
    commit: () => {},
});

const ROOM = { name: '古石冢 · 列柱陪葬廊', hostiles: [{ name: '灰骨守卫', level_info: 'Lv2', count: 2 }] };

const ctx = {
    esc,
    combat: {
        mounted: () => true,
        state: () => getBattleState(),
        start: (o) => startBattle(o),
        act: (o) => act(o),
        finish: (o) => finishBattle(o),
        abort: () => abortBattle(),
        preview: () => '',
        hero: () => ({
            name: '卡恩', level: 10,
            hp: { cur: 1280, max: 1400 },
            mp: { cur: 300, max: 600 },
            sp: { cur: 420, max: 520 },
            atk: 176, def: 60, hit: 6,
        }),
        room: () => ROOM,
    },
};

/* ---------------------------------------------------------------- 1 */

console.log('\n[1] 准备屏');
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
ok(host.innerHTML === html, '渲染结果写进了宿主');

console.log('\n[2] 读不到房间 → 手动添加兜底');
const ctxNoRoom = { ...ctx, combat: { ...ctx.combat, room: () => ({ name: '', hostiles: [] }) } };
html = renderCombat(ctxNoRoom, new El());
ok(html.includes('当前房间没有登记敌人'), '给人话，不是空白');
ok(html.includes('添加'), '仍可手动添加');

console.log('\n[3] 战斗屏');
clearPending();
const r = startBattle({ enemies: [{ name: '灰骨守卫', level: 2 }, { name: '霜狼', level: 6 }], name: '陪葬廊 · 遭遇' });
ok(r.ok, '建档成功');
html = renderCombat(ctx, host);
ok(getCombatView() === 'btl', '切到战斗屏');
ok(html.includes('第 1 回合'), '显示回合数');
ok(html.includes('灰骨守卫') && html.includes('霜狼'), '双方阵列都在');
ok(html.includes('数据未载入') || html.includes('wx-btl-log'), '有战报区');
ok(html.includes('普通攻击') && html.includes('防御') && html.includes('逃跑'), '指令区齐');

console.log('\n[4] 推进一回合后战报可见');
act([{ actorId: 'hero', targetId: '灰骨守卫', kind: 'attack' }]);
html = renderCombat(ctx, host);
const st = getBattleState();
ok(st.round === 1, '回合 +1');
ok(html.includes('第 1 回合'), '屏上回合同步');
ok(/\[1\]/.test(html), '战报行出现在屏幕上');

console.log('\n[5] 结束屏');
let guard = 0;
while (getBattleState() && !getBattleState().over && guard++ < 30) {
    act([{ actorId: 'hero', targetId: '', kind: 'attack' }]);
}
ok(getBattleState().over === true, '战斗结束');
html = renderCombat(ctx, host);
ok(getCombatView() === 'end', '切到结束屏');
ok(html.includes('写入正文'), '有写入正文按钮');
ok(/用时 \d+ 回合/.test(html), '显示用时');
ok(html.includes('丢弃'), '可丢弃');

console.log('\n[6] 写入正文 → 战报入队');
const fin = ctx.combat.finish();
ok(fin.ok && fin.queued, '收战并入队');
const pend = takePending();
ok(pend.length === 1 && pend[0].group === 'battle', '队列里是 battle 组');
ok(/结 /.test(pend[0].blocks[0]), '战报带结尾行');

console.log('\n[7] 绑定与清理');
const el = new El('b');
const off1 = bindCombat(ctx, el);
ok(el._n === 1, '挂了一个监听');
ok(typeof off1 === 'function', '返回卸载函数');
off1();
ok(el._n === 0, '卸载后无残留');

teardownCombat();
ok(getCombatView() === 'prep', 'teardown 回到准备屏');
ok(getBattleState() === null, '战斗状态已清');

console.log('\n[8] 空角色数据');
const ctxNoHero = { ...ctx, combat: { ...ctx.combat, hero: () => null } };
html = renderCombat(ctxNoHero, new El());
ok(html.includes('读不到角色数据'), '缺角色时给人话');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
