/**
 * 战斗内核测试（Node 18+）
 *   node tools/test_combat.mjs
 *
 * 验六件事：
 *   1. 评级表边界（30/25/20/11/8/4/≤3）
 *   2. 伤害公式手算对得上（属性×10×系数 + 威力 + 武器，再评级、减免、抗性）
 *   3. 减免与抗性各自独立生效
 *   4. 同 seed 同结果（重抽不改战局）
 *   5. 击倒 / 全灭 / 逃跑 / 治疗
 *   6. 战报格式与注入队列
 */
import Combat from '../src/combat-keeper.js';
import {
    installCombatLink, heroFighter, suggestEnemy, startBattle, act, finishBattle,
    getBattleState, isBattling, abortBattle,
} from '../core/combat_link.js';
import { takePending, clearPending } from '../core/injector.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

/* ---------------------------------------------------------------- 1 */
group('[1] 评级表：命中检定总值 → 倍率');
eq(Combat.rate(30).rate, 2.0, '≥30 → 2.0（伤害翻倍）');
eq(Combat.rate(29).rate, 1.6, '29 → 1.6');
eq(Combat.rate(25).rate, 1.6, '≥25 → 1.6');
eq(Combat.rate(24).rate, 1.3, '24 → 1.3');
eq(Combat.rate(20).rate, 1.3, '≥20 → 1.3');
eq(Combat.rate(19).rate, 1.0, '19 → 1.0');
eq(Combat.rate(11).rate, 1.0, '11 → 1.0');
eq(Combat.rate(10).rate, 0.8, '10 → 0.8');
eq(Combat.rate(8).rate, 0.8, '8 → 0.8');
eq(Combat.rate(7).rate, 0.3, '7 → 0.3');
eq(Combat.rate(4).rate, 0.3, '4 → 0.3');
eq(Combat.rate(3).rate, 0, '3 → 失手');
eq(Combat.rate(-10).rate, 0, '负值 → 失手');
eq(Combat.rate(3).word, '失手', '失手文案');

/* ---------------------------------------------------------------- 2 */
group('[2] 伤害公式：手算对账');
const hero = Combat.createFighter({
    name: '卡恩', tier: '三', attrs: { str: 20, agi: 12, con: 15, int: 10, spi: 8 },
    atk: 176, def: 60, hit: 0, eva: 0, hp: { cur: 1400, max: 1400 },
});
eq(hero.coef, 4.0, '三层系数 4.0');

const dummy = Combat.createFighter({
    name: '木桩', tier: '一', attrs: { str: 0, agi: 0, con: 0, int: 0, spi: 0 },
    def: 0, eva: 0, hp: { cur: 99999, max: 99999 },
});
const fixed = (n) => ({ d20: () => n });

// 基础 = 20×10×4.0 + 0 + 176 = 976；d20=1 → total=1 → 失手
eq(Combat.strike(hero, dummy, { name: '普攻' }, fixed(1)).dmg, 0, 'd20=1 失手，0 伤害');

// d20=15 → total 15 → 1.0 → 976，def 0 → 无减免，抗性 0
const s15 = Combat.strike(hero, dummy, { name: '普攻' }, fixed(15));
eq(s15.total, 15, '检定总值 = d20 + 命中 − 闪避');
eq(s15.dmg, 976, '基础伤害 976（干净目标）');

// d20=30 不可能，但 total 30 需要 d20=30；改用 hit 加值
const heroHit = Combat.createFighter({
    name: '卡恩', tier: '三', attrs: { str: 20 }, atk: 176, hit: 15, def: 60,
    hp: { cur: 1400, max: 1400 },
});
const s30 = Combat.strike(heroHit, dummy, { name: '普攻' }, fixed(15));
eq(s30.total, 30, 'd20 15 + 命中 15 = 30');
eq(s30.dmg, 1952, '评级 2.0 → 976 × 2 = 1952');
eq(s30.word, '暴击', '≥30 文案为暴击');

// 带防御：def 2000 → 减免一半
const tank = Combat.createFighter({
    name: '铁壁', tier: '一', attrs: { str: 0, agi: 0, con: 0, int: 0, spi: 0 },
    def: 2000, eva: 0, hp: { cur: 99999, max: 99999 },
});
eq(Combat.strike(hero, tank, { name: '普攻' }, fixed(15)).dmg, 488, 'def 2000 → 减免 50%');

// 带抗性：con/str/agi 各 20 → 物理抗 60×0.0025 = 15%
const tough = Combat.createFighter({
    name: '硬皮', tier: '一', attrs: { str: 20, agi: 20, con: 20, int: 0, spi: 0 },
    def: 0, eva: 0, hp: { cur: 99999, max: 99999 },
});
eq(Combat.strike(hero, tough, { name: '普攻' }, fixed(15)).dmg, 830, '物理抗 15% → 976 × 0.85 ≈ 830');

/* ---------------------------------------------------------------- 3 */
group('[3] 命中与闪避参与检定，不直接扣血');
const evasive = Combat.createFighter({
    name: '灵猫', tier: '一', attrs: {}, def: 0, eva: 20, hp: { cur: 999, max: 999 },
});
const miss = Combat.strike(hero, evasive, { name: '普攻' }, fixed(5));
eq(miss.total, -15, 'd20 5 − 闪避 20 = −15');
eq(miss.hit, false, '低检定 → 失手');
ok(evasive.hp.cur === 999, '失手不扣血');

/* ---------------------------------------------------------------- 4 */
group('[4] 确定性：同 seed 同结果');
const mk = () => Combat.buildEncounter({
    seed: 'seed-A',
    allies: [{ name: '卡恩', tier: '三', attrs: { str: 20, agi: 12, con: 15, int: 10, spi: 8 }, atk: 176, def: 60, hit: 6, hp: { cur: 1400, max: 1400 } }],
    enemies: [suggestEnemy({ name: '霜狼', level: 6 })],
});
const a1 = mk(); Combat.round(a1, []);
const a2 = mk(); Combat.round(a2, []);
eq(Combat.report(a1), Combat.report(a2), '同 seed 第一回合战报逐字一致');

const a3 = mk(); Combat.round(a3, []);
ok(Combat.report(a3).indexOf('[1]') === 0, '战报行以回合号开头');

/* ---------------------------------------------------------------- 5 */
group('[5] 击倒 / 全灭 / 治疗 / 逃跑');
const st = Combat.buildEncounter({
    seed: 'kill-1',
    allies: [{ name: '卡恩', tier: '三', attrs: { str: 20 }, atk: 9999, hit: 20, def: 60, hp: { cur: 999, max: 999 } }],
    enemies: [{ name: '脆皮', tier: '一', attrs: { str: 1 }, atk: 1, def: 0, hit: 0, eva: 0, hp: { cur: 10, max: 10 } }],
});
Combat.round(st, []);
ok(st.enemies[0].hp.cur === 0, '血量归零');
ok(st.enemies[0].alive === false, '标记阵亡');
ok(/击倒/.test(Combat.report(st)), '战报带「击倒」');
eq(st.over, true, '敌方全灭即结束');
ok(/结 敌方全灭 · 用时 1 回合/.test(Combat.report(st)), '结尾行格式正确');

const heal = Combat.buildEncounter({
    seed: 'heal-1',
    allies: [{
        name: '希尔薇', tier: '二', attrs: { str: 6, agi: 8, con: 8, int: 12, spi: 16 },
        atk: 10, def: 20, hit: 5, hp: { cur: 100, max: 500 },
    }],
    enemies: [{ name: '木桩', tier: '一', attrs: {}, atk: 0, def: 0, hit: 0, eva: 99, hp: { cur: 999, max: 999 } }],
});
Combat.round(heal, [{
    actorId: '希尔薇',
    skill: { name: '灼热药膏', kind: 'heal', power: 40, target: 'self' },
}]);
ok(/治疗 \+/.test(Combat.report(heal)), '治疗行带 +N', Combat.report(heal));
ok(heal.allies[0].hp.cur > 100, '治疗回血生效');

/* ---------------------------------------------------------------- 6 */
group('[6] 战报格式（对照桥接协议 v4）');
const sample = Combat.buildEncounter({
    seed: 'fmt-1',
    allies: [{ name: '卡恩', tier: '三', attrs: { str: 20 }, atk: 200, hit: 30, hp: { cur: 900, max: 900 } }],
    enemies: [{ name: '白骨卫士', tier: '二', attrs: { str: 10 }, atk: 40, def: 100, hit: 5, eva: 0, hp: { cur: 600, max: 600 } }],
});
Combat.round(sample, []);
const lines = Combat.report(sample).split('\n');
ok(/^\[\d+\] .+→.+ .+ (暴击|重击|命中|擦伤|失手)/.test(lines[0]), '行式：[回合] 攻→守 招式 结果', lines[0]);
ok(/^-?\d+$/.test(String(sample.log[0].value)), '日志带数值', sample.log[0]);

/* ---------------------------------------------------------------- 7 */
group('[7] 接线层：建档 → 回合 → 收战入队');
clearPending();
let committed = null;
installCombatLink({
    load: () => null,
    save: () => {},
    snapshot: () => ({
        hero: {
            level: 10, tier: '三', attrs: { 力量: 20, 敏捷: 12, 体质: 15, 智力: 10, 精神: 8 },
            equipAtk: 176, equipDef: 60, equipCheck: 6,
        },
        pools: { hp: { cur: 1400, max: 1400 }, mp: { cur: 300, max: 600 }, sp: { cur: 420, max: 520 } },
    }),
    commit: (allies) => { committed = allies; },
});

const hf = heroFighter();
eq(hf.name, '你', '没名字时用「你」兜底');
eq(hf.atk, 176, '武器攻击接上');
eq(hf.attrs.str, 20, '中文属性键被归一');

const r0 = startBattle({ enemies: [{ name: '霜狼', level: 6 }] });
ok(r0.ok, '建档成功');
eq(r0.state.enemies.length, 1, '一个敌人');
ok(isBattling(), '处于战斗中');

const r1 = act([]);
ok(r1.ok, '推进一回合');
ok(getBattleState().round === 1, '回合数 1');

// 打到底
let guard = 0;
while (isBattling() && guard++ < 20) act([]);
ok(!isBattling(), '若干回合后结束');

const fin = finishBattle();
ok(fin.ok, '收战成功');
ok(/结 /.test(fin.report), '战报带结尾行', fin.report);
eq(fin.queued, true, '战报已入队');
ok(!!committed, '生命写回回调被调用');

const pend = takePending();
eq(pend.length, 1, '队列 1 组');
eq(pend[0].group, 'battle', '归入 battle 组');

eq(getBattleState(), null, '收战后清空战斗状态');
ok(!isBattling(), '不再处于战斗');

/* ---------------------------------------------------------------- 8 */
group('[8] 敌人按等级推导');
const e1 = suggestEnemy({ name: '灰骨守卫', level: 2 });
const e9 = suggestEnemy({ name: '霜狼', level: 9 });
ok(e1.atk < e9.atk, '等级越高攻击越高');
ok(e1.def < e9.def, '等级越高防御越高');
ok(e1.hp.max < e9.hp.max, '等级越高血量越高');
eq(Array.isArray(e1.skills), true, '技能字段是数组');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
