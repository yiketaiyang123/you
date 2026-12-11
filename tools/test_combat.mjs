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
    getBoard, setBoard, hydrateBoard, attemptFlee,
} from '../core/combat_link.js';
import { setPendingEncounter, getPendingEncounter, clearPendingEncounter } from '../core/battle_signal.js';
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
ok(/^回合 \d+$/m.test(Combat.report(a3)), '战报以「回合 N」开头');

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
ok(/^战斗结果:$/m.test(Combat.report(st)) && /^胜 \. .+ · 用时 \d+ 击 · 友方存活 \d+ \/ \d+$/m.test(Combat.report(st)), '战斗结果块格式正确', Combat.report(st));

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
ok(/\d{2}.+对.+使用.+［治疗量 \d+］.+恢复\+\d+点生命，剩余生命值\d+/.test(Combat.report(heal)), '治疗行：恢复+N点生命', Combat.report(heal));
ok(heal.allies[0].hp.cur > 100, '治疗回血生效');

/* ---------------------------------------------------------------- 6 */
group('[6] 战报格式（一击一行）');
const sample = Combat.buildEncounter({
    seed: 'fmt-1',
    allies: [{ name: '卡恩', tier: '三', attrs: { str: 20 }, atk: 200, hit: 30, hp: { cur: 900, max: 900 } }],
    enemies: [{ name: '白骨卫士', tier: '二', attrs: { str: 10 }, atk: 40, def: 100, hit: 5, eva: 0, hp: { cur: 600, max: 600 } }],
});
Combat.round(sample, []);
const lines = Combat.report(sample).split('\n');
ok(/^\d{2}.+对.+使用.+［d20 \d+ \+ 命中 -?\d+ − 闪避 -?\d+ = -?\d+，.+］/.test(lines.filter(l => /^\d{2}/.test(l))[0] || ''), '行式：击号 攻对守 使用招式 ［检定式］', lines);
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
ok(/^战斗结果:$/m.test(fin.report) && /^友方剩余状态$/m.test(fin.report) && /HP \d+\/\d+/.test(fin.report), '战报带结果块与资源行', fin.report);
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

/* ---------------------------------------------------------------- 9 */
group('[9] 世界刻度：评级表 / 层级系数 / 减伤分母 / 属性乘数改从包读');
{
    // 一份「不是西幻」的刻度：评级只有三档、层级系数换刻度、分母 1000、属性 ×20
    const scale = {
        rating: [
            { min: 20, mult: 3.0, label: '大成功' },
            { min: 10, mult: 1.0, label: '成' },
            { min: 0, mult: 0.5, label: '擦' },
        ],
        tierCoef: [3, 7, 15],
        defenseK: 1000,
        attrMultiplier: 20,
    };

    // 9.1 不传刻度 = 原行为（零回归）
    eq(Combat.rate(30).rate, 2.0, '不传刻度仍走 GRADE_TABLE');
    // 9.2 传刻度就按包里的表
    eq(Combat.rate(20, scale).word, '大成功', '包里的评级表生效（≥20 大成功）');
    eq(Combat.rate(15, scale).word, '成', '≥10 成');
    eq(Combat.rate(5, scale).word, '擦', '≥0 擦（包里最低档降到 0）');
    eq(Combat.rate(-3, scale).rate, 0, '低于最低档仍判失手');

    // 9.3 层级系数
    const f = Combat.createFighter({ name: '甲', level: 5, scale, attrs: { str: 10 } });
    eq(f.coef, 7, 'Lv.5 → 第二层 → 包里的 7（不是西幻的 2.8）');
    const f2 = Combat.createFighter({ name: '乙', level: 5 });
    eq(f2.coef, 2.8, '不传刻度时仍是 2.8（零回归）');

    // 9.4 伤害全链路手算：属性 10 × 乘数 20 × 系数 7 + 武器 100 = 1500
    //    d20=20 → 大成功 ×3 = 4500；分母 1000、def 1000 → 减半 = 2250
    const atk = Combat.createFighter({
        name: '攻', level: 5, scale, attrs: { str: 10 }, atk: 100, hit: 0,
    });
    const def = Combat.createFighter({ name: '守', level: 5, scale, attrs: {}, def: 1000 });
    const hit = Combat.strike(atk, def, {}, { d20: () => 20 });
    eq(hit.word, '大成功', '评级用包里的「大成功」');
    eq(hit.dmg, 2250, '伤害 = (10×20×7+100) ×3 × [1−1000/(1000+1000)]');

    // 9.5 同一组人不带刻度，结果必须不同（证明刻度真的在起作用，不是摆设）
    const atk0 = Combat.createFighter({ name: '攻', level: 5, attrs: { str: 10 }, atk: 100, hit: 0 });
    const def0 = Combat.createFighter({ name: '守', level: 5, attrs: {}, def: 1000 });
    const hit0 = Combat.strike(atk0, def0, {}, { d20: () => 20 });
    ok(hit0.dmg !== hit.dmg, '换刻度伤害就变（不是同一套数）', { withScale: hit.dmg, without: hit0.dmg });

    // 9.6 遭遇战把刻度下发到每个战斗者
    installCombatLink({ getPack: () => ({ damageModel: { rating: scale.rating, defenseK: 1000, attrMultiplier: 20 }, tierCoef: [3, 7, 15] }) });
    const st = startBattle({
        name: '试炼',
        enemies: [{ name: '木人', level: 5, attrs: { str: 10 } }],
    });
    ok(st.ok, '开战成功', st);
    const a0 = st.state.allies[0];
    const e0 = st.state.enemies[0];
    ok(!!a0._scale && a0._scale.tierCoef[1] === 7, '我方战斗者拿到包里的层级系数', a0._scale);
    ok(!!e0._scale && e0._scale.defenseK === 1000, '敌方战斗者也拿到（分母 1000）', e0._scale);
    abortBattle();

    // 9.7 旧存档没有 _scale 也不能崩
    installCombatLink({ getPack: () => null });
    eq(Combat.rate(30, null).rate, 2.0, '刻度取不到时回落内置表，不抛错');
}

/* ---------------------------------------------------------------- 10 */
group('[10] 没有可战之身时不许开战（0 血战斗是 bug，不是玩法）');
{
    installCombatLink({
        getPack: () => null,
        snapshot: () => ({
            hero: { level: 1, tier: '一', attrs: { 力量: 0, 敏捷: 0, 体质: 0, 智力: 0, 精神: 0 } },
            pools: { hp: { cur: 0, max: 0 }, mp: { cur: 0, max: 0 }, sp: { cur: 0, max: 0 } },
            skills: [], bag: [], equip: [],
        }),
    });
    eq(heroFighter(), null, 'HP 上限为 0 → 不算有主角');
    const r = startBattle({ enemies: [{ name: '木人', level: 3 }] });
    eq(r.ok, false, '开战被拒');
    eq(r.reason, 'no-hero', '原因是 no-hero');

    eq(heroFighter(), null, 'snapshot 为 null 时也不崩');
    installCombatLink({ snapshot: () => null });
    eq(startBattle({ enemies: [{ name: '木人', level: 3 }] }).reason, 'no-hero', '没有快照同样拒绝');
}

/* ---------------------------------------------------------------- 11 */
group('[11] 战牌持久化 + 没点按钮就发言 = 逃跑检定');
{
    let saved = null;
    installCombatLink({
        boardSave: (v) => { saved = v; },
        pendingSave: () => {},
    });
    hydrateBoard(null);
    eq(getBoard(), null, '起始为空');

    setBoard({ kind: 'result', outcome: '战斗胜利', win: true, report: '战报正文' });
    eq(saved && saved.kind, 'result', '结果牌立即落盘');
    eq(getBoard().outcome, '战斗胜利', '读回一致');

    hydrateBoard({ kind: 'pending', at: 1, enemies: [{ name: '灰骨守卫', level: 3 }] });
    eq(getBoard().kind, 'pending', 'hydrate 能恢复待战（且不触发回写）');

    // 逃跑：公式 d20 + 敏捷 > 12 + 目标敏捷
    installCombatLink({
        snapshot: () => ({
            hero: { level: 5, tier: '二', attrs: { 力量: 10, 敏捷: 12, 体质: 10, 智力: 10, 精神: 10 } },
            pools: { hp: { cur: 500, max: 500 }, mp: { cur: 100, max: 100 }, sp: { cur: 100, max: 100 } },
            skills: [], bag: [], equip: [],
        }),
    });

    clearPendingEncounter();
    eq(attemptFlee().reason, 'no-signal', '没有待战时拒绝');

    setPendingEncounter({ enemies: [{ name: '灰骨守卫', level: 1, attrs: { 敏捷: 1 }, atk: 10, def: 0 }] }, '');
    const realRandom = Math.random;
    Math.random = () => 0.999;                 // d20 = 20 → 必定成功
    const okFlee = attemptFlee();
    Math.random = realRandom;
    eq(okFlee.ok, true, '逃跑检定跑通');
    eq(okFlee.escape, true, '敏捷 12 + d20 20 > DC 13 → 成功');
    ok(/逃跑检定/.test(okFlee.line) && /DC/.test(okFlee.line), '战报行含公式与 DC', okFlee.line);
    eq(getPendingEncounter(), null, '成功后待战作废');
    eq(getBoard().kind, 'result', '成功后落一张结果牌');
    eq(getBoard().escaped, true, '结果牌标记为撤离');

    installCombatLink({
        snapshot: () => ({
            hero: { level: 5, tier: '二', attrs: { 力量: 10, 敏捷: 0, 体质: 10, 智力: 10, 精神: 10 } },
            pools: { hp: { cur: 500, max: 500 }, mp: { cur: 1, max: 1 }, sp: { cur: 1, max: 1 } },
            skills: [], bag: [], equip: [],
        }),
    });
    setPendingEncounter({ enemies: [{ name: '铁卫', level: 5, attrs: { 敏捷: 20 } }] }, '');
    Math.random = () => 0;                     // d20 = 1 → 1 > 32 不成立
    const badFlee = attemptFlee();
    Math.random = realRandom;
    eq(badFlee.escape, false, '敏捷 0 + d20 1 不可能过 DC 32');
    ok(!!getPendingEncounter(), '失败后待战保留（还能进战斗）');
}

/* ---------------------------------------------------------------- 成长规则 → 经验 */
group('[12] 成长规则：经验只从世界规则包来');
{
    // 5 级主角击败 3 级怪：20 × 3 × (1 + 0.1 × (3−5)) = 48
    const mk = (killLevel, outcome) => {
        const st = Combat.buildEncounter({
            seed: 'exp#' + killLevel,
            allies: [{ name: '你', level: 5, hit: 12, eva: 4, attrs: { str: 10, agi: 10, con: 10, int: 8, spi: 8 }, hp: { cur: 900, max: 900 } }],
            enemies: [{ name: '狼', level: killLevel, hit: -9, eva: 0, attrs: { str: 1, agi: 1, con: 1, int: 1, spi: 1 }, hp: { cur: 1, max: 10 } }],
        });
        Combat.plan(st, [{ attack: null, action: null }]);
        Combat.step(st);
        if (outcome) st.outcome = outcome;
        return st;
    };
    const pg = { expPerLevel: 20, levelGapBonus: 0.1 };
    eq(Combat.expFromBattle(mk(3), pg), 48, '低于主角 2 级：48 经验');
    eq(Combat.expFromBattle(mk(5), pg), 100, '同级：20 × 5 = 100');
    eq(Combat.expFromBattle(mk(8), pg), 208, '高于主角 3 级：20 × 8 × 1.3 = 208');
    eq(Combat.expFromBattle(mk(3, '我方全灭'), pg), 0, '败北不给经验');
    ok(Combat.expFromBattle(mk(3), { expPerLevel: 100 }) > 48, '换一套成长规则，经验跟着变（不是写死的）');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
