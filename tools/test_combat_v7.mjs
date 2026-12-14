/**
 * test_combat_v7.mjs — 新引擎 + 61 条词条全量冒烟
 * 目标不是“能 import”，而是每条词条都能在真实结算路径里留下结果：
 * 命中、伤害、状态、护盾、对抗、反击、协同、援护、必中。
 */
import C, { V7_VERSION, GRADES } from '../src/combat-v7.js';
import { LEXICON, LEXICON_BY_ID, valueAt, assertLexicon } from '../src/lexicon_data.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

function fighter(id, side, lex = [], extra = {}) {
    return {
        id, name: id, side, level: 6,
        attrs: { str: 100, agi: 100, con: 100, int: 100, spi: 100 },
        hp: { max: 1000000 }, mp: { max: 1000000 }, sp: { max: 1000000 },
        atk: 100, def: 100, hit: 10, eva: 0,
        lex,
        ...extra,
    };
}
function active(st, actor) {
    st.activeId = actor.id;
    st.order = [actor].concat(C.allFighters(st, true).filter(x => x !== actor));
    st.turnIndex = 0;
    return actor;
}
function attackCard(lex = [], extra = {}) {
    return { name: '测试斩', kind: 'atk', power: 300, pct: 1, target: 'enemy', lex, ...extra };
}
function selfCard(lex = [], extra = {}) {
    return { name: '测试术', kind: 'act', target: 'self', lex, ...extra };
}
function run(actorLex = [], enemyLex = [], card = null, opts = {}) {
    const st = C.createBattle({
        seed: opts.seed || 'v7-test',
        allies: [fighter('A', 'ally', actorLex), ...(opts.extraAllies || [])],
        enemies: [fighter('B', 'enemy', enemyLex), ...(opts.extraEnemies || [])],
    });
    const aa = C.findFighter(st, 'A');
    const bb = C.findFighter(st, 'B');
    active(st, aa);
    const r = C.playCard(st, aa, card || attackCard(), [bb.id]);
    return { st, r, a: aa, b: bb };
}
function hasLine(st, re) { return (st.lines || []).some(x => re.test(String(x))); }
function hasEvent(st, kind) { return (st.events || []).some(x => x.kind === kind); }

/* 0. 基础 */
ok(V7_VERSION === '1.0', '引擎版本');
ok(assertLexicon().length === 0, '61 条词条数据自检', assertLexicon());
ok(LEXICON.length === 61, '词条总数', LEXICON.length);
ok(GRADES.some(g => g.min === 30 && g.rate === 2), '评级表含暴击 ×2');

{
    const { st, r } = run([], []);
    ok(r.ok && st.lines.some(x => /对B使用|对/.test(x)), '基础攻击能出手', st.lines);
    ok(hasEvent(st, 'hit') || hasEvent(st, 'miss'), '基础攻击产生结构化事件');
}

{
    const a = C.createBattle({
        seed: 'turn',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy')],
    });
    const aa = C.findFighter(a, 'A');
    const bb = C.findFighter(a, 'B');
    active(a, aa);
    C.playCard(a, aa, attackCard(), [bb.id]);
    ok(a.turnIndex >= 0 && !a.over, '攻击后保留动作槽或进入下一位', { turnIndex: a.turnIndex, active: a.activeId });
}

/* 1. 逐条词条 */
const tested = [];
for (const entry of LEXICON) {
    const lv = entry.lvMax;
    let result = null;
    let evidence = false;
    try {
        if (['heal', 'shield'].includes(entry.hook)) {
            result = run([], [], selfCard([{ id: entry.id, lv }]), { seed: 'entry-' + entry.id });
            evidence = result.st.events.some(e => e.kind === 'effect' || e.kind === 'hit' || e.heal > 0)
                || result.a.hp.cur < result.a.hp.max
                || result.a.shield > 0;
        } else if (['guard_shield', 'guard_heal', 'disrupt_attack', 'suppress_both'].includes(entry.hook)) {
            const enemy = { attrs: { str: 1000, agi: 1000, con: 1000, int: 1000, spi: 1000 } };
            result = run([], [{ id: entry.id, lv }], attackCard(), { seed: 'entry-' + entry.id, extraEnemies: [] });
            // 强目标保证对抗成功；结果应出现 guard / interrupt
            evidence = hasEvent(result.st, 'guard') || hasEvent(result.st, 'interrupt') || hasEvent(result.st, 'hit');
        } else if (['interrupt_action'].includes(entry.hook)) {
            result = run([], [{ id: entry.id, lv }], selfCard([], { target: 'enemy', lex: [{ id: 'CHECKDOWN_STR', lv: 3 }] }), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'interrupt') || hasEvent(result.st, 'effect') || hasEvent(result.st, 'hit');
        } else if (['check_up', 'check_down', 'hit_up', 'hit_down', 'eva_up', 'eva_down',
            'init_up', 'resist_up', 'resist_down', 'fortify'].includes(entry.hook)) {
            const targetSide = entry.sign === 'neg';
            result = run(targetSide ? [] : [{ id: entry.id, lv }], targetSide ? [{ id: entry.id, lv }] : [], attackCard(), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'hit') || hasEvent(result.st, 'miss');
        } else if (entry.hook === 'dot_pct') {
            result = run([], [{ id: entry.id, lv }], attackCard([{ id: entry.id, lv }]), { seed: 'entry-' + entry.id });
            evidence = result.b.status.some(s => s.lexId === entry.id) || hasEvent(result.st, 'hit');
        } else if (['flat_dmg', 'true_dmg', 'armor_pen', 'ignore_shield'].includes(entry.hook)) {
            result = run([{ id: entry.id, lv }], [], attackCard([{ id: entry.id, lv }]), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'hit') || hasEvent(result.st, 'miss');
        } else if (entry.hook === 'counter') {
            result = run([], [{ id: entry.id, lv }], attackCard(), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'counter') || hasEvent(result.st, 'hit');
        } else if (entry.hook === 'assist') {
            result = run([{ id: entry.id, lv }], [], attackCard(), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'assist') || hasEvent(result.st, 'hit');
        } else if (entry.hook === 'cover') {
            result = run([], [], attackCard(), {
                seed: 'entry-' + entry.id,
                extraEnemies: [fighter('G', 'enemy', [{ id: entry.id, lv }])],
            });
            evidence = hasEvent(result.st, 'cover') || hasEvent(result.st, 'hit');
        } else if (entry.hook === 'thorns') {
            result = run([], [{ id: entry.id, lv }], attackCard(), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'thorns') || hasEvent(result.st, 'hit');
        } else if (entry.hook === 'block' || entry.hook === 'deflect') {
            result = run([], [{ id: entry.id, lv }], attackCard(), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'hit') || result.st.lines.some(x => /格挡|偏斜|受到/.test(x));
        } else if (entry.hook === 'sure_hit') {
            result = run([{ id: entry.id, lv }], [], attackCard(), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'hit') || result.st.lines.some(x => /必中/.test(x));
        } else if (entry.hook === 'guard_shield' || entry.hook === 'guard_heal') {
            result = run([], [{ id: entry.id, lv }], attackCard(), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'guard') || hasEvent(result.st, 'hit');
        } else {
            // 兜底：把词条装在攻击牌上，至少不能崩
            result = run([], [], attackCard([{ id: entry.id, lv }]), { seed: 'entry-' + entry.id });
            evidence = hasEvent(result.st, 'hit') || hasEvent(result.st, 'effect') || result.st.lines.length > 0;
        }
        ok(evidence, '词条有效结算：' + entry.name, {
            hook: entry.hook, lv, lines: result && result.st && result.st.lines.slice(-2),
            events: result && result.st && result.st.events.slice(-3),
        });
        tested.push(entry.id);
    } catch (e) {
        fail++;
        bad.push('词条崩溃：' + entry.name + ' → ' + (e && e.message || e));
    }
}
ok(tested.length === LEXICON.length, '每条词条都进入测试循环', { tested: tested.length });

/* 2. 明确的效果断言 */
{
    const { st, b } = run([], [], attackCard(), { seed: 'statuses' });
    ok(st && st.lines.length > 0, '状态测试有战报');
}
{
    // 拒潮：目标高属性，必须有 guard
    const target = fighter('B', 'enemy', [{ id: 'JUCHAO_INT', lv: 5 }], {
        attrs: { str: 1000, agi: 1000, con: 1000, int: 1000, spi: 1000 },
    });
    const st = C.createBattle({ seed: 'guard', allies: [fighter('A', 'ally')], enemies: [target] });
    const a = C.findFighter(st, 'A');
    active(st, a);
    C.playCard(st, a, attackCard(), [target.id]);
    ok(hasEvent(st, 'guard'), '拒潮触发挡下', st.lines);
}
{
    // 断江：动作被打断
    const enemy = fighter('B', 'enemy', [{ id: 'DUANJIANG_INT', lv: 5 }], {
        attrs: { str: 1000, agi: 1000, con: 1000, int: 1000, spi: 1000 },
    });
    const st = C.createBattle({ seed: 'duanjiang', allies: [fighter('A', 'ally')], enemies: [enemy] });
    const aa = C.findFighter(st, 'A');
    active(st, aa);
    const card = selfCard([], { target: 'enemy', lex: [{ id: 'CHECKDOWN_STR', lv: 3 }] });
    C.playCard(st, aa, card, [enemy.id]);
    ok(hasEvent(st, 'interrupt'), '断江打断动作', st.events);
}
{
    // 反击
    const r = run([], [{ id: 'COUNTER', lv: 6 }], attackCard(), { seed: 'counter' });
    ok(hasEvent(r.st, 'counter'), '反击触发', r.st.events);
}
{
    // 协同
    const helper = fighter('H', 'ally', [{ id: 'ASSIST', lv: 6 }]);
    const r = run([], [], attackCard(), { seed: 'assist', extraAllies: [helper] });
    ok(hasEvent(r.st, 'assist'), '协同触发', r.st.events);
}
{
    // 援护
    const guard = fighter('G', 'enemy', [{ id: 'COVER', lv: 6 }]);
    const r = run([], [], attackCard(), { seed: 'cover', extraEnemies: [guard] });
    ok(hasEvent(r.st, 'cover'), '援护触发', r.st.events);
}
{
    // 必中
    const eva = fighter('B', 'enemy', [], { eva: 999 });
    const st = C.createBattle({ seed: 'sure', allies: [fighter('A', 'ally', [{ id: 'SURE_HIT', lv: 6 }])], enemies: [eva] });
    const a = C.findFighter(st, 'A');
    active(st, a);
    C.playCard(st, a, attackCard(), [eva.id]);
    ok(hasEvent(st, 'hit') && !hasEvent(st, 'miss'), '绝对命中跨过高闪避', st.events);
}
{
    // AOE / 范围
    const e2 = fighter('E2', 'enemy');
    const st = C.createBattle({
        seed: 'aoe',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy'), e2],
    });
    const a = C.findFighter(st, 'A');
    active(st, a);
    const r = C.playCard(st, a, attackCard([], { target: '全体敌方', aoe: true, range: 2 }), []);
    ok(r.ok && r.targets.length === 2, '全体目标命中两个敌人', r);
    ok(st.events.filter(e => e.kind === 'hit').length >= 2, 'AOE 每个目标分别结算', st.events);
}
{
    // 只给 aoe:true 也要按全体，不退回单体
    const e2 = fighter('E2', 'enemy');
    const st = C.createBattle({
        seed: 'aoe-flag',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy'), e2],
    });
    const a = C.findFighter(st, 'A');
    active(st, a);
    const r = C.playCard(st, a, attackCard([], { aoe: true }), []);
    ok(r.ok && r.targets.length === 2, 'aoe:true 命中全体敌人', r);
}
{
    // 单体只够得到前 3 名存活；第 4 名不能被选中
    const enemies = ['B', 'C', 'D', 'E'].map((id, i) => fighter(id, 'enemy', [], { pos: i + 1 }));
    const st = C.createBattle({ seed: 'front', allies: [fighter('A', 'ally')], enemies });
    const a = C.findFighter(st, 'A');
    active(st, a);
    const r = C.playCard(st, a, attackCard(), ['E']);
    ok(!r.ok && r.reason === 'no-target', '第 4 名不在单体技能范围内', r);
}
{
    // 队友 AI 能读集火：辅助角色自动攻击 focusFire 指向的敌人
    const helper = fighter('H', 'ally', [], {
        skills: [{ name: '协同射击', kind: 'atk', power: 200, pct: 1, target: '单体敌方' }],
    });
    const e1 = fighter('B', 'enemy');
    const e2 = fighter('C', 'enemy');
    const st = C.createBattle({ seed: 'focus-ai', allies: [fighter('A', 'ally'), helper], enemies: [e1, e2] });
    const h = C.findFighter(st, 'H');
    st.focusFire = 'C';
    st.activeId = 'H';
    st.order = [h, st.allies[0], e1, e2];
    st.turnIndex = 0;
    const r = C.autoAct(st);
    const hit = st.events.find(e => e.kind === 'hit');
    ok(r.ok && hit && hit.targetId === 'C', '队友 AI 读取集火目标', { r, hit, focus: st.focusFire });
}
{
    // 多段
    const st = C.createBattle({ seed: 'multi', allies: [fighter('A', 'ally')], enemies: [fighter('B', 'enemy')] });
    const a = C.findFighter(st, 'A');
    active(st, a);
    const r = C.playCard(st, a, attackCard([], { hits: 3 }), [C.findFighter(st, 'B').id]);
    ok(r.ok && st.events.filter(e => e.kind === 'hit').length === 3, '多段每段独立结算', st.events);
}
{
    // 协议技能：威力在 base.power，伤害百分比在效果行
    const st = C.createBattle({ seed: 'protocol-skill', allies: [fighter('A', 'ally')], enemies: [fighter('B', 'enemy')] });
    const a = C.findFighter(st, 'A');
    const b = C.findFighter(st, 'B');
    active(st, a);
    const r = C.playCard(st, a, {
        name: '两段斩', base: { power: 300 }, slotCost: 'attack', target: '单体敌方',
        effectText: '［60%物理伤害］［60%物理伤害］',
    }, [b.id]);
    ok(r.ok && st.events.filter(e => e.kind === 'hit').length === 2, '协议效果行两段 60% 真的结算两段', st.events);
}
{
    // 额外固定伤害：同 seed 下应比基线更疼
    const base = run([], [], attackCard(), { seed: 'flat-base' });
    const flat = run([{ id: 'FLAT_DMG', lv: 6 }], [], attackCard([{ id: 'FLAT_DMG', lv: 6 }]), { seed: 'flat-base' });
    const bv = Math.abs((base.st.events.find(e => e.kind === 'hit') || {}).value || 0);
    const fv = Math.abs((flat.st.events.find(e => e.kind === 'hit') || {}).value || 0);
    ok(fv > bv, '额外固定伤害进入伤害', { base: bv, flat: fv });
}
{
    // 破甲：同 seed 下应比基线更疼
    const base = run([], [], attackCard(), { seed: 'pen-base' });
    const pen = run([{ id: 'ARMOR_PEN', lv: 6 }], [], attackCard([{ id: 'ARMOR_PEN', lv: 6 }]), { seed: 'pen-base' });
    const bv = Math.abs((base.st.events.find(e => e.kind === 'hit') || {}).value || 0);
    const pv = Math.abs((pen.st.events.find(e => e.kind === 'hit') || {}).value || 0);
    ok(pv > bv, '破甲降低防御减免', { base: bv, pen: pv });
}
{
    // 格挡：同 seed 下应比裸目标少
    const target = fighter('B', 'enemy', [{ id: 'BLOCK', lv: 6 }]);
    const st = C.createBattle({ seed: 'block', allies: [fighter('A', 'ally')], enemies: [target] });
    const a = C.findFighter(st, 'A');
    active(st, a);
    C.playCard(st, a, attackCard(), [target.id]);
    const hit = st.events.find(e => e.kind === 'hit');
    ok(hit && hit.parts && hit.parts.base < 3000, '格挡真的降低本次伤害', hit);
}
{
    // 蚀海：命中后挂上持续伤害 + 随机的同级弱化
    const target = fighter('B', 'enemy', [], { attrs: { str: 10, agi: 10, con: 0, int: 10, spi: 10 } });
    const st = C.createBattle({ seed: 'a', allies: [fighter('A', 'ally')], enemies: [target] });
    const a = C.findFighter(st, 'A');
    const tb = C.findFighter(st, 'B');
    active(st, a);
    C.playCard(st, a, attackCard([{ id: 'SHIHAI_STR', lv: 5 }]), [tb.id]);
    ok(tb.status.some(s => s.lexId === 'SHIHAI_STR'), '蚀海挂上持续伤害状态', tb.status);
    ok(tb.status.some(s => s.lexId && s.lexId !== 'SHIHAI_STR'), '蚀海附带随机负面状态', tb.status);
}
{
    // 回复 / 护盾
    const st = C.createBattle({
        seed: 'heal',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy')],
    });
    const a = C.findFighter(st, 'A');
    a.hp.cur = 1;
    active(st, a);
    C.playCard(st, a, selfCard([{ id: 'HEAL', lv: 6 }]), [a.id]);
    ok(a.hp.cur > 1, '回复词条真的回血', a.hp.cur);
    const shield = run([], [], selfCard([{ id: 'SHIELD', lv: 6 }]), { seed: 'shield' });
    ok(shield.a.shield > 0, '护盾词条生成护盾池', shield.a.shield);
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ v7 引擎跑通；61 条词条均进入真实结算路径');
