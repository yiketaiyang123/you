/**
 * test_combat_v7_aura.mjs — 光环 / 领域（docs/战斗词条表.md §7）
 *
 * 规则依据（全部来自协议，不来自原型）：
 *   §7.1 两种光环：装备光环（仅武器、常驻生效、按武器品质取 1/2/3 级）
 *                  技能光环（领域 4 / 法则 5 / 权柄 6 级，需要释放）
 *   §7.4 只有「自身有 1–3 级版本」（起始等级 ≤ 3）的词条能转装备光环
 *   §7.7 领域 / 法则 / 权柄合计只能有 1 个，互斥，已有则拒绝、不提供替换
 *   §7.9 ① 施放/装备时挂到所有受益单位，每条记 auraId
 *        ③ 每击开始前检查载体，失效当场移除该 auraId 全部状态并写战报
 *   §7.10 光环不按回合计时，只认载体；普通驱散驱不掉；装备光环只能替换 1–3 级词条
 */
import C from '../src/combat-v7.js';
import { LEXICON_BY_ID } from '../src/lexicon_data.js';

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
function domainCard(name, entries, kind) {
    return { name, kind: 'act', target: 'self', domain: { name, kind: kind || '领域', entries } };
}
function auraOf(unit, id) {
    return (unit.status || []).find(s => s.aura && (!id || s.lexId === id));
}

/* ---------- 0. 常量 ---------- */
ok(C.DOMAIN_LV['领域'] === 4 && C.DOMAIN_LV['法则'] === 5 && C.DOMAIN_LV['权柄'] === 6,
    '领域/法则/权柄 = 4/5/6 级', C.DOMAIN_LV);
ok(C.EQUIP_AURA_LV['史诗'] === 1 && C.EQUIP_AURA_LV['传说'] === 2 && C.EQUIP_AURA_LV['神话'] === 3,
    '装备光环按武器品质取 1/2/3 级', C.EQUIP_AURA_LV);

/* ---------- 1. 装备光环：开战即生效，全体同侧受益 ---------- */
{
    const st = C.createBattle({
        seed: 'aura-equip',
        allies: [
            fighter('A', 'ally', { auraLex: [{ id: 'BLOCK', lv: 2, src: '霜寂长刃' }] }),
            fighter('H', 'ally'),
        ],
        enemies: [fighter('B', 'enemy')],
    });
    const a = C.findFighter(st, 'A');
    const h = C.findFighter(st, 'H');
    const b = C.findFighter(st, 'B');
    ok(!!auraOf(a, 'BLOCK'), '持有者获得装备光环', a.status);
    ok(!!auraOf(h, 'BLOCK'), '同侧队友也获得装备光环（全体生效）', h.status);
    ok(!auraOf(b), '敌侧不受影响', b.status);
    ok(st.auras.length === 1 && st.auras[0].kind === 'equip', '光环登记在 st.auras 且标记 equip', st.auras);
    ok(/霜寂长刃的光环/.test(st.auras[0].name), '装备光环名带装备实例', st.auras[0].name);
    ok(st.lines.some(x => /霜寂长刃的光环生效/.test(x)), '战报写光环生效', st.lines);
}

/* ---------- 2. 装备光环等级被压到 1–3 ---------- */
{
    const st = C.createBattle({
        seed: 'aura-lv',
        allies: [fighter('A', 'ally', { auraLex: [{ id: 'BLOCK', lv: 6, src: 'x' }] })],
        enemies: [fighter('B', 'enemy')],
    });
    const s = auraOf(C.findFighter(st, 'A'), 'BLOCK');
    ok(s && s.lv === 3, '6 级格挡转装备光环被压到 3 级', s && s.lv);
}

/* ---------- 3. 高阶词条进不了装备光环（§7.4 §7.10 第 3 条） ---------- */
{
    const denied = ['DUANJIANG_INT', 'LUANXING_INT', 'ZHENTIAN_INT', 'TRUE_DMG', 'IGNORE_SHIELD', 'SURE_HIT'];
    denied.forEach(id => {
        const entry = LEXICON_BY_ID.get(id);
        const st = C.createBattle({
            seed: 'aura-deny-' + id,
            allies: [fighter('A', 'ally', { auraLex: [{ id, lv: 1, src: 'x' }] })],
            enemies: [fighter('B', 'enemy')],
        });
        ok(entry && entry.lvMin > 3, '词条起始等级 > 3：' + id, entry && entry.lvMin);
        ok(st.auras.length === 0 && !auraOf(C.findFighter(st, 'A')),
            '高阶词条不能进装备光环：' + id, { auras: st.auras.length });
    });
}

/* ---------- 4. 领域技能：施放即挂全体光环 ---------- */
{
    const st = C.createBattle({
        seed: 'domain',
        allies: [fighter('A', 'ally'), fighter('H', 'ally')],
        enemies: [fighter('B', 'enemy')],
    });
    const a = C.findFighter(st, 'A');
    active(st, a);
    const r = C.playCard(st, a, domainCard('玄武领域', [{ id: 'FORTIFY', lv: 4 }, { id: 'BLOCK', lv: 4 }]), []);
    ok(r.ok, '领域技能能施放', r);
    ok(st.auras.some(x => x.kind === 'skill'), '技能光环登记', st.auras);
    ok(!!auraOf(C.findFighter(st, 'H'), 'FORTIFY'), '队友获得领域词条', C.findFighter(st, 'H').status);
    ok(!!auraOf(a, 'BLOCK'), '施法者自己也有', a.status);
    ok(st.lines.some(x => /展开【玄武领域】/.test(x)), '战报写展开领域', st.lines);
}

/* ---------- 5. 每角色只能 1 个领域，已有则拒绝（§7.7） ---------- */
{
    const st = C.createBattle({
        seed: 'domain-one',
        allies: [fighter('A', 'ally'), fighter('H', 'ally')],
        enemies: [fighter('B', 'enemy')],
    });
    const a = C.findFighter(st, 'A');
    const h = C.findFighter(st, 'H');
    active(st, a);
    C.playCard(st, a, domainCard('领域A', [{ id: 'FORTIFY', lv: 4 }]), []);
    // 同名重复施放：刷新同一个 auraId，不算第二个领域
    a.slots = { attack: false, action: false };
    const again = C.playCard(st, a, domainCard('领域A', [{ id: 'FORTIFY', lv: 4 }]), []);
    ok(again.ok && st.auras.filter(x => x.kind === 'skill').length === 1,
        '同一领域重复施放只刷新，不叠第二个', { again, n: st.auras.length });
    // 换一个领域：必须拒绝
    a.slots = { attack: false, action: false };
    const other = C.playCard(st, a, domainCard('领域B', [{ id: 'BLOCK', lv: 4 }]), []);
    ok(!other.ok && other.reason === '已有领域', '同一角色第二个领域被拒绝', other);
    // 别的角色仍可开自己的领域
    st.activeId = h.id;
    st.order = [h].concat(C.allFighters(st, true).filter(x => x !== h));
    st.turnIndex = 0;
    const theirs = C.playCard(st, h, domainCard('领域C', [{ id: 'SHIELD', lv: 4 }]), []);
    ok(theirs.ok, '别的角色可以开自己的领域', theirs);
    ok(st.auras.filter(x => x.kind === 'skill').length === 2, '两个角色各一个领域', st.auras.map(x => x.name));
}

/* ---------- 6. 载体失效：施法者倒下立即移除并写战报（§7.9 ③ §9 ⑫） ---------- */
{
    const st = C.createBattle({
        seed: 'aura-death',
        allies: [fighter('A', 'ally'), fighter('H', 'ally')],
        enemies: [fighter('B', 'enemy')],
    });
    const a = C.findFighter(st, 'A');
    active(st, a);
    C.playCard(st, a, domainCard('玄武领域', [{ id: 'FORTIFY', lv: 4 }]), []);
    ok(st.auras.length === 1, '先确认光环在', st.auras);
    a.hp.cur = 0;
    a.alive = false;
    const removed = C.checkAuras(st);
    ok(removed === 1 && st.auras.length === 0, '施法者倒下后光环移除', { removed, auras: st.auras.length });
    ok(!auraOf(C.findFighter(st, 'H')), '队友身上的光环状态一并移除', C.findFighter(st, 'H').status);
    ok(st.lines.some(x => /玄武领域 消散 —— 施法者倒下/.test(x)), '战报按 §7.9 行式写消散原因', st.lines.slice(-3));
    ok(st.events.some(e => e.kind === 'aura-end' && e.reason === '施法者倒下'), '产生 aura-end 事件', st.events.slice(-3));
}

/* ---------- 7. 载体失效：装备卸下 ---------- */
{
    const st = C.createBattle({
        seed: 'aura-unequip',
        allies: [fighter('A', 'ally', { auraLex: [{ id: 'BLOCK', lv: 2, src: '霜寂长刃' }] }), fighter('H', 'ally')],
        enemies: [fighter('B', 'enemy')],
    });
    const a = C.findFighter(st, 'A');
    ok(st.auras.length === 1, '先确认装备光环在');
    a.auraOff = true;          // 卸下武器
    C.checkAuras(st);
    ok(st.auras.length === 0, '装备卸下后光环移除', st.auras);
    ok(!auraOf(C.findFighter(st, 'H')), '队友光环状态一并移除');
    ok(st.lines.some(x => /装备已卸下/.test(x)), '战报写「装备已卸下」', st.lines.slice(-3));
}

/* ---------- 8. 光环不按回合计时（§7.10 第 1 条） ---------- */
{
    const st = C.createBattle({
        seed: 'aura-tick',
        allies: [fighter('A', 'ally', { auraLex: [{ id: 'FORTIFY', lv: 2, src: 'x' }] })],
        enemies: [fighter('B', 'enemy')],
    });
    const before = auraOf(C.findFighter(st, 'A'), 'FORTIFY');
    ok(before && before.turns === Infinity, '光环状态 turns 为 Infinity', before && before.turns);
    C.beginRound(st); C.beginRound(st); C.beginRound(st);
    const after = auraOf(C.findFighter(st, 'A'), 'FORTIFY');
    ok(!!after, '三个回合后光环状态仍在', C.findFighter(st, 'A').status);
    ok(after && after.turns === Infinity, '回合推进不减光环持续', after && after.turns);
}

/* ---------- 9. 光环状态不按次消耗（格挡是「持续 N 次受击」，但光环只认载体） ---------- */
{
    const st = C.createBattle({
        seed: 'aura-block',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { auraLex: [{ id: 'BLOCK', lv: 2, src: 'x' }] })],
    });
    const a = C.findFighter(st, 'A');
    const b = C.findFighter(st, 'B');
    active(st, a);
    C.playCard(st, a, { name: '测试斩', kind: 'atk', power: 300, pct: 1, target: 'enemy' }, [b.id]);
    ok(!!auraOf(b, 'BLOCK'), '光环格挡受击一次后仍在（不按次消耗）', b.status);
}

/* ---------- 10. 光环参与真实结算（§7.9 ②） ---------- */
{
    // 同一 seed 下，带光环格挡的目标必须比裸目标少挨打
    const bare = C.createBattle({
        seed: 'aura-calc',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy')],
    });
    const a1 = C.findFighter(bare, 'A');
    active(bare, a1);
    C.playCard(bare, a1, { name: '测试斩', kind: 'atk', power: 300, pct: 1, target: 'enemy' }, [C.findFighter(bare, 'B').id]);
    const bareHit = Math.abs((bare.events.find(e => e.kind === 'hit') || {}).value || 0);

    const aura = C.createBattle({
        seed: 'aura-calc',
        allies: [fighter('A', 'ally')],
        enemies: [fighter('B', 'enemy', { auraLex: [{ id: 'BLOCK', lv: 3, src: 'x' }] })],
    });
    const a2 = C.findFighter(aura, 'A');
    active(aura, a2);
    C.playCard(aura, a2, { name: '测试斩', kind: 'atk', power: 300, pct: 1, target: 'enemy' }, [C.findFighter(aura, 'B').id]);
    const auraHit = Math.abs((aura.events.find(e => e.kind === 'hit') || {}).value || 0);

    ok(auraHit < bareHit, '光环格挡真的降低伤害', { bareHit, auraHit });
}

/* ---------- 11. 战斗结束随存档丢弃（§7.9 ④） ---------- */
{
    const st = C.createBattle({
        seed: 'aura-over',
        allies: [fighter('A', 'ally', { auraLex: [{ id: 'FORTIFY', lv: 2, src: 'x' }] })],
        enemies: [fighter('B', 'enemy')],
    });
    ok(st.auras.length === 1, '开局有光环');
    C.finish(st, '敌方全灭');
    ok(st.over === true, '战斗结束');
    // 光环随 st 一起存档；不主动清空——存档丢弃即丢弃（§7.9 ④）
    ok(Array.isArray(st.auras), 'auras 是可序列化的数组，不会写坏存档');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 光环 / 领域按协议 §7 结算：装备光环常驻、领域需释放、载体失效即解除');
