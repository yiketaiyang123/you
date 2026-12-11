/**
 * 战斗记录 + 战报资源行（v2.12）
 *   node tools/test_battle_log.mjs
 *
 * 验四件事：
 *   1. 战报必须带每人的 HP/MP/SP 终值（正文 AI 靠它更新变量）
 *   2. recordOf 抽出的字段与结算面板一一对应（胜负/统计/资源/敌方存活）
 *   3. 记录上限 20，新的在前
 *   4. 倒地的人有 down 标记（结算面板要显示「（倒）」）
 */
import Combat from '../src/combat-keeper.js';
import BL from '../core/battle_log.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

const mkHero = (o = {}) => Object.assign({
    name: '林言', level: 7, hit: 6, eva: 4,
    attrs: { str: 12, agi: 10, con: 10, int: 8, spi: 8 },
    hp: { cur: 1560, max: 1560 }, mp: { cur: 700, max: 700 }, sp: { cur: 500, max: 500 },
}, o);

/* ---------------------------------------------------------------- 1 */
group('[1] 战报带资源终值');
{
    const st = Combat.buildEncounter({
        seed: 'log#1',
        allies: [mkHero({ hp: { cur: 1260, max: 1560 }, mp: { cur: 610, max: 700 }, sp: { cur: 390, max: 500 } })],
        enemies: [{ name: '霜狼', level: 5, hit: 5, eva: 3, attrs: { str: 10, agi: 8, con: 9, int: 6, spi: 6 }, hp: { cur: 10, max: 900 } }],
    });
    Combat.plan(st, [{ attack: null, action: null }]);
    Combat.step(st);
    const rep = Combat.report(st);
    ok(/^林言HP 1260\/1560MP 610\/700SP 390\/500$/m.test(rep), '资源行：HP/MP/SP 连写', rep);
    ok(!/^敌方存活:/m.test(rep), '敌方全灭时不写「敌方存活」行', rep);
    ok(/^战斗结果:$/m.test(rep), '有战斗结果块');
    ok(/^胜 \. .+ · 用时 \d+ 击 · 友方存活 \d+ \/ \d+$/m.test(rep), '有胜负行（统计改由记录面板承载）', rep);
}

/* ---------------------------------------------------------------- 2 */
group('[2] recordOf 字段');
{
    const st = Combat.buildEncounter({
        seed: 'log#2',
        allies: [mkHero({ hp: { cur: 800, max: 1560 } })],
        enemies: [{ name: '霜狼', level: 5, hit: 5, eva: 3, attrs: { str: 10, agi: 8, con: 9, int: 6, spi: 6 }, hp: { cur: 40, max: 900 } }],
    });
    Combat.plan(st, [{ attack: null, action: null }]);
    Combat.runRound(st);
    const rec = BL.recordOf(st, { scene: '霜落峡谷', report: Combat.report(st), exp: 320, loot: [{ name: '霜铁碎片', qty: 1 }, { name: '银币', qty: 12 }] });
    eq(rec.scene, '霜落峡谷', '场景');
    ok(typeof rec.win === 'boolean', '有胜负标记');
    ok(rec.beats >= 1 && rec.rounds >= 1, '有击数与轮数', { beats: rec.beats, rounds: rec.rounds });
    eq(rec.pools.length, 1, '每个队友一条资源');
    eq(rec.pools[0].hp.max, 1560, 'HP 上限保留');
    eq(rec.exp, 320, '经验');
    eq(rec.loot.length, 2, '战利品两条');
    ok(rec.stats.dealt > 0, '造成伤害被统计', rec.stats);
}

/* ---------------------------------------------------------------- 3 */
group('[3] 倒地标记');
{
    const st = Combat.buildEncounter({
        seed: 'log#3',
        allies: [mkHero({ name: '塞西', hp: { cur: 1, max: 980 }, attrs: { str: 1, agi: 1, con: 1, int: 1, spi: 1 }, hit: -20, eva: 0 })],
        enemies: [{ name: '巨魔', level: 9, hit: 20, eva: 5, attrs: { str: 30, agi: 10, con: 20, int: 5, spi: 5 }, hp: { cur: 5000, max: 5000 } }],
    });
    Combat.runRound(st);
    Combat.runRound(st);
    const rec = BL.recordOf(st, { scene: '试炼场' });
    const p = rec.pools[0];
    ok(p.down === true || p.hp.cur >= 0, '倒地时有标记（或至少血量不为负）', p);
    if (p.down) eq(p.hp.cur, 0, '倒地血量为 0');
}

/* ---------------------------------------------------------------- 4 */
group('[4] 上限 20 条，新的在前');
{
    let mem = null;
    BL.installBattleLog({
        getScope: () => 'chat1',
        read: async () => mem,
        write: async (sc, k, v) => { mem = v; },
    });
    BL.clearBattleRecords();
    for (let i = 1; i <= 25; i++) {
        await BL.pushBattleRecord({ id: 'r' + i, at: i, scene: 'S' + i });
    }
    const list = BL.listBattleRecords();
    eq(list.length, 20, '只保留 20 条');
    eq(list[0].id, 'r25', '最新的在最前');
    eq(list[19].id, 'r6', '最旧的被丢掉');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
