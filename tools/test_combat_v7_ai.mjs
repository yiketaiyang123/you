/**
 * test_combat_v7_ai.mjs — 敌方意图 / 我方战果统计 / AI 出牌与目标策略
 *
 * 意图设计口径（本次定）：意图是**确定的预告**，敌方攻击槽严格按预告出牌，
 * 随机性只放在目标选择与动作槽。否则玩家看到的意图是假的，意图机制没有意义。
 */
import C from '../src/combat-v7.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

function fighter(id, side, extra = {}) {
    return {
        id, name: id, side, level: 6,
        attrs: { str: 100, agi: 100, con: 100, int: 100, spi: 100 },
        hp: { max: 100000 }, mp: { max: 100000 }, sp: { max: 100000 },
        atk: 100, def: 100, hit: 10, eva: 0, lex: [], ...extra,
    };
}
function active(st, actor) {
    st.activeId = actor.id;
    st.order = [actor].concat(C.allFighters(st, true).filter(x => x !== actor));
    st.turnIndex = 0;
    return actor;
}
const atk = (name, power) => ({ name, kind: 'atk', power, pct: 1, target: '单体敌方' });
const firstSwing = st => st.events.find(e => e.kind === 'hit' || e.kind === 'miss');

/* ================= 1. 敌方意图 ================= */
{
    const st = C.createBattle({
        seed: 'intent',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { skills: [atk('重斩', 300), atk('轻刺', 100)] })],
    });
    const b = C.findFighter(st, 'B');
    ok(b.intent === '重斩', '意图预告威力最高的攻击牌', b.intent);
    ok(b.intentCard === '重斩' && b.intentKind === 'atk', 'intentCard / intentKind 填好', b);
}
{
    // AI 攻击槽严格按预告出牌
    const st = C.createBattle({
        seed: 'intent-follow',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { skills: [atk('重斩', 300), atk('轻刺', 100)] })],
    });
    const b = C.findFighter(st, 'B');
    active(st, b);
    C.autoAct(st);
    const ev = firstSwing(st);
    ok(ev && ev.skill === '重斩', 'AI 攻击槽按意图出牌', ev);
}
{
    // 预告牌冷却中 → 意图改挑下一张（冷却检查只对 card.cd > 0 的牌生效）
    const st = C.createBattle({
        seed: 'intent-cd',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { skills: [{ ...atk('重斩', 300), cd: 2 }, atk('轻刺', 100)] })],
    });
    const b = C.findFighter(st, 'B');
    b.cd['重斩'] = st.round + 2;
    C.refreshIntents(st);
    ok(b.intent === '轻刺', '预告牌冷却中时意图改挑下一张', b.intent);
}
{
    // 没有可用攻击牌 → 待机
    const st = C.createBattle({
        seed: 'intent-idle',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy')],
    });
    const b = C.findFighter(st, 'B');
    // 默认卡池里有「普通攻击」，所以不会是待机；把牌池清空验证
    b.skills = [];
    b.items = [];
    C.refreshIntents(st);
    ok(b.intent === '普通攻击' || b.intent === '待机', '无技能时退回普攻或待机', b.intent);
}
{
    // 每回合重算
    const st = C.createBattle({
        seed: 'intent-reroll',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { skills: [{ ...atk('重斩', 300), cd: 2 }, atk('轻刺', 100)] })],
    });
    const b = C.findFighter(st, 'B');
    ok(b.intent === '重斩', '第 1 回合意图', b.intent);
    b.cd['重斩'] = st.round + 2;        // 冷却跨过下一回合
    C.beginRound(st);
    ok(b.intent !== '重斩', '回合推进后意图重算', b.intent);
}

/* ================= 2. 我方战果统计 ================= */
{
    const st = C.createBattle({ seed: 'stat', allies: [fighter('A', 'ally')], enemies: [fighter('B', 'enemy')] });
    const a = C.findFighter(st, 'A');
    const b = C.findFighter(st, 'B');
    active(st, a);
    C.playCard(st, a, atk('测试斩', 300), [b.id]);
    const s = st.stat;
    ok(s.all === 1 && s.acts === 1, '出手数与出牌数各 +1', s);
    ok(s.dealt > 0, '造成伤害累计', s);
    ok(s.best === s.dealt, '最重一击 = 本次伤害', s);
    ok(s.taken === 0, '我方未受伤时 taken 为 0', s);
}
{
    const st = C.createBattle({ seed: 'stat-taken', allies: [fighter('A', 'ally')], enemies: [fighter('B', 'enemy')] });
    const b = C.findFighter(st, 'B');
    active(st, b);
    C.autoAct(st);
    ok(st.stat.taken > 0, '敌方攻击计入我方承受伤害', st.stat);
    ok(st.stat.dealt === 0, '敌方造成的伤害不计入我方 dealt', st.stat);
}
{
    const st = C.createBattle({ seed: 'stat-heal', allies: [fighter('A', 'ally')], enemies: [fighter('B', 'enemy')] });
    const a = C.findFighter(st, 'A');
    a.hp.cur = 1000;
    active(st, a);
    C.playCard(st, a, { name: '治疗', kind: 'act', target: 'self', lex: [{ id: 'HEAL', lv: 6 }] }, [a.id]);
    ok(st.stat.heal > 0, '治疗量累计', st.stat);
}
{
    // 失手也算一次出手，命中率因此有意义
    const st = C.createBattle({
        seed: 'stat-miss',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { eva: 9999 })],
    });
    const a = C.findFighter(st, 'A');
    const b = C.findFighter(st, 'B');
    active(st, a);
    C.playCard(st, a, atk('测试斩', 300), [b.id]);
    ok(st.stat.all === 1, '失手也计入出手总数', st.stat);
    ok(st.stat.hit === 0, '失手不计入命中', st.stat);
}

/* ================= 3. AI 动作槽策略 ================= */
{
    // 满血不出治疗
    const st = C.createBattle({
        seed: 'ai-heal-full',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { skills: [atk('重斩', 300), { name: '治疗术', kind: 'act', target: 'self', heal: 500 }] })],
    });
    const b = C.findFighter(st, 'B');
    ok(b.hp.cur === b.hp.max, '先确认满血');
    active(st, b);
    C.playCard(st, b, atk('重斩', 300), [C.findFighter(st, 'A').id]);
    const r = C.autoAct(st);
    ok(r.ok, 'AI 动作槽能收尾', r);
    ok(!st.lines.some(x => /治疗术/.test(x)), '满血不出治疗（放弃动作槽）', st.lines.slice(-4));
}
{
    // 受伤了才治疗
    const st = C.createBattle({
        seed: 'ai-heal-hurt',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { skills: [atk('重斩', 300), { name: '治疗术', kind: 'act', target: 'self', heal: 500 }] })],
    });
    const b = C.findFighter(st, 'B');
    b.hp.cur = Math.round(b.hp.max * 0.3);
    active(st, b);
    C.playCard(st, b, atk('重斩', 300), [C.findFighter(st, 'A').id]);
    C.autoAct(st);
    ok(st.lines.some(x => /治疗术/.test(x)), '受伤时出治疗', st.lines.slice(-4));
}
{
    // 同名状态还长着就不重复上
    const st = C.createBattle({
        seed: 'ai-dup',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { skills: [atk('重斩', 300), { name: '铁壁', kind: 'act', target: 'self', lex: [{ id: 'FORTIFY', lv: 3 }] }] })],
    });
    const b = C.findFighter(st, 'B');
    b.status.push({ id: 'lex-FORTIFY', lexId: 'FORTIFY', name: '坚固', lv: 3, turns: 3, t: 3, dmgIn: 8 });
    active(st, b);
    C.playCard(st, b, atk('重斩', 300), [C.findFighter(st, 'A').id]);
    C.autoAct(st);
    ok(!st.lines.some(x => /铁壁/.test(x)), '同名状态剩余 >1 回合时不重复上', st.lines.slice(-4));
}
{
    // 状态快到期了才补
    const st = C.createBattle({
        seed: 'ai-refresh',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { skills: [atk('重斩', 300), { name: '铁壁', kind: 'act', target: 'self', lex: [{ id: 'FORTIFY', lv: 3 }] }] })],
    });
    const b = C.findFighter(st, 'B');
    b.status.push({ id: 'lex-FORTIFY', lexId: 'FORTIFY', name: '坚固', lv: 3, turns: 1, t: 1, dmgIn: 8 });
    active(st, b);
    C.playCard(st, b, atk('重斩', 300), [C.findFighter(st, 'A').id]);
    C.autoAct(st);
    ok(st.lines.some(x => /铁壁/.test(x)), '状态只剩 1 回合时补上', st.lines.slice(-4));
}

/* ================= 4. AI 目标策略 ================= */
{
    // 队友指定支援目标优先于玩家集火
    const st = C.createBattle({
        seed: 'support',
        allies: [fighter('A', 'ally'), fighter('H', 'ally', { skills: [atk('射击', 200)] })],
        enemies: [fighter('B', 'enemy'), fighter('C', 'enemy')],
    });
    const h = C.findFighter(st, 'H');
    st.focusFire = 'B';
    st.support = { H: 'C' };
    active(st, h);
    C.autoAct(st);
    const ev = firstSwing(st);
    ok(ev && ev.targetId === 'C', '队友指定支援目标优先于集火', ev);
}
{
    // 无支援时按集火
    const st = C.createBattle({
        seed: 'focus',
        allies: [fighter('A', 'ally'), fighter('H', 'ally', { skills: [atk('射击', 200)] })],
        enemies: [fighter('B', 'enemy'), fighter('C', 'enemy')],
    });
    const h = C.findFighter(st, 'H');
    st.focusFire = 'C';
    active(st, h);
    C.autoAct(st);
    const ev = firstSwing(st);
    ok(ev && ev.targetId === 'C', '无支援时按集火', ev);
}
{
    // 只在可达窗口（前 3 名存活）里选
    const enemies = ['B', 'C', 'D', 'E'].map((id, i) => fighter(id, 'enemy', { pos: i + 1 }));
    const st = C.createBattle({
        seed: 'window',
        allies: [fighter('H', 'ally', { skills: [atk('射击', 200)] })],
        enemies,
    });
    const e = C.findFighter(st, 'E');
    e.hp.cur = 1;                       // 第 4 名血量最低，AI 若不受限会选它
    const h = C.findFighter(st, 'H');
    active(st, h);
    const r = C.autoAct(st);
    ok(r.ok, 'AI 能出牌', r);
    const ev = firstSwing(st);
    ok(ev && ev.targetId !== 'E', 'AI 不选可达窗口外（第 4 名）的目标', ev);
}
{
    // guard 打血量比例最低；focus 打绝对血量最低
    const run = tactic => {
        const st = C.createBattle({
            seed: 'tactic-' + tactic,
            allies: [fighter('H', 'ally', { skills: [atk('射击', 200)] })],
            enemies: [fighter('B', 'enemy', { hp: { max: 1000 } }), fighter('C', 'enemy', { hp: { max: 100000 } })],
        });
        const b = C.findFighter(st, 'B');
        const c = C.findFighter(st, 'C');
        b.hp.cur = 900;                 // 比例 0.9，绝对 900
        c.hp.cur = 1000;                // 比例 0.01，绝对 1000
        st.tactic = tactic;
        const h = C.findFighter(st, 'H');
        active(st, h);
        C.autoAct(st);
        const ev = firstSwing(st);
        return ev ? ev.targetId : '';
    };
    ok(run('guard') === 'C', 'guard 打血量比例最低的', run('guard'));
    ok(run('focus') === 'B', 'focus 打绝对血量最低的', run('focus'));
}
{
    // 敌方默认打我方血量比例最低的
    const st = C.createBattle({
        seed: 'enemy-target',
        allies: [fighter('A', 'ally', { hp: { max: 100000 } }), fighter('H', 'ally', { hp: { max: 1000 } })],
        enemies: [fighter('B', 'enemy', { skills: [atk('重斩', 300)] })],
    });
    const a = C.findFighter(st, 'A');
    const h = C.findFighter(st, 'H');
    a.hp.cur = 90000;                   // 比例 0.9
    h.hp.cur = 100;                     // 比例 0.1
    const b = C.findFighter(st, 'B');
    active(st, b);
    C.autoAct(st);
    const ev = firstSwing(st);
    ok(ev && ev.targetId === 'H', '敌方打我方血量比例最低的', ev);
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 敌方意图可信、战果统计准确、AI 不浪费动作槽且只在可达窗口选目标');
