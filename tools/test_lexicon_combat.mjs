/**
 * test_lexicon_combat.mjs — 新词条（v1.10 · 61 条）在真实战斗流程里生效
 * ============================================================================
 * 不走「假桩」，全部经 resolveCard / strike 真算：造人 → 出牌 → 看血量、护盾、战报。
 */
import keeper from '../src/combat-keeper.js';

let pass = 0, fail = 0;
const bad = [];
function ok(cond, msg) { if (cond) pass++; else { fail++; bad.push(msg); } }

const R = { d20: () => 20 };       // 命中检定恒 20（够高，确保打得中）
const rngHigh = { d20: () => 20 };

function mk(lex, side = 'enemy', name = '乙') {
  return keeper.createFighter({
    name, side, level: 12, tier: 3,
    attrs: { str: 20, agi: 20, con: 20, int: 20, spi: 20 },
    atk: 100, def: 200, hit: 20, eva: 0,
    hp: { cur: 2000, max: 2000 }, mp: { cur: 500, max: 500 }, sp: { cur: 500, max: 500 },
    lex,
  });
}

function st2(a, b) {
  const st = keeper.buildEncounter({ allies: [], enemies: [], seed: 'test' });
  st.allies.push(a); st.enemies.push(b);
  a.side = 'ally'; b.side = 'enemy';
  return st;
}

/* 1. 额外固定伤害：带 FLAT_DMG Lv6 的卡应该打出更高伤害 */
{
  const A0 = mk([], 'ally', '甲'), B0 = mk([]);
  const base = keeper.strike(A0, B0, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 } }, rngHigh);
  const A1 = mk([], 'ally', '甲'), B1 = mk([]);
  const withFlat = keeper.strike(A1, B1, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 }, lex: [{ id: 'FLAT_DMG', lv: 6 }] }, rngHigh);
  ok(withFlat.dmg === base.dmg + 750, `额外固定伤害应 +750，实际 ${base.dmg} → ${withFlat.dmg}`);
  ok(withFlat.parts.some(p => p.label === '固伤' && p.value === 750), '战报应记「固伤 750」');
}

/* 2. 破甲：削 50% 防御后伤害应更高 */
{
  const A0 = mk([], 'ally', '甲'), B0 = mk([]);
  const base = keeper.strike(A0, B0, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 } }, rngHigh);
  const A1 = mk([], 'ally', '甲'), B1 = mk([]);
  const pen = keeper.strike(A1, B1, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 }, lex: [{ id: 'ARMOR_PEN', lv: 6 }] }, rngHigh);
  ok(pen.dmg > base.dmg, `破甲应提高伤害，实际 ${base.dmg} → ${pen.dmg}`);
}

/* 3. 真实伤害：不受减免 / 抗性影响，直接加 */
{
  const A0 = mk([], 'ally', '甲'), B0 = mk([]);
  const base = keeper.strike(A0, B0, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 } }, rngHigh);
  const A1 = mk([], 'ally', '甲'), B1 = mk([]);
  const tru = keeper.strike(A1, B1, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 }, lex: [{ id: 'TRUE_DMG', lv: 6 }] }, rngHigh);
  ok(tru.dmg === base.dmg + 450, `真实伤害应 +450（不衰减），实际 ${base.dmg} → ${tru.dmg}`);
}

/* 4. 忽盾：100% 穿透护盾池 */
{
  const A = mk([], 'ally', '甲');
  const B = mk([]);
  B.shield = 1000;
  const r = keeper.strike(A, B, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 }, lex: [{ id: 'IGNORE_SHIELD', lv: 6 }] }, rngHigh);
  const absorbed = keeper.absorbShield(B, r.dmg, r.ignoreShieldPct);
  ok(absorbed === 0, `忽盾 100% 时护盾不应吸收，实际吸收 ${absorbed}`);
  ok(r.ignoreShieldPct === 100, '应带 ignoreShieldPct=100');
}

/* 5. 坚固：受击方减伤（经 mods 的 pct.dmgIn） */
{
  const A0 = mk([], 'ally', '甲'), B0 = mk([]);
  const base = keeper.strike(A0, B0, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 } }, rngHigh);
  const A1 = mk([], 'ally', '甲'), B1 = mk([{ id: 'FORTIFY', lv: 6 }]);
  const fort = keeper.strike(A1, B1, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 } }, rngHigh);
  ok(fort.dmg < base.dmg, `坚固 24% 应减伤，实际 ${base.dmg} → ${fort.dmg}`);
}

/* 6. 反震：攻击方被弹伤 */
{
  const A = mk([], 'ally', '甲');
  const B = mk([{ id: 'THORNS', lv: 6 }]);
  const r = keeper.strike(A, B, { name: '斩', kind: 'atk', power: 0, dmgType: { 物理: 1 } }, rngHigh);
  ok((r.thorns || 0) > 0, '反震应产出反弹值');
  const st = st2(A, B);
  const before = A.hp.cur;
  keeper.resolveCard(st, A, { name: '斩', kind: 'atk', basic: true, power: 0, dmgType: { 物理: 1 }, cost: { mp: 0, sp: 0 } }, rngHigh);
  ok(A.hp.cur < before, `反震应让攻击方掉血，实际 ${before} → ${A.hp.cur}`);
}

/* 7. 拒潮：被攻击时挡下并给自己套盾（Lv5 = 35% 最大生命） */
{
  const A = mk([], 'ally', '甲');
  const B = mk([{ id: 'JUCHAO_INT', lv: 5 }]);
  const st = st2(A, B);
  const hpBefore = B.hp.cur;
  keeper.resolveCard(st, A, { name: '斩', kind: 'atk', basic: true, power: 0, dmgType: { 物理: 1 }, cost: { mp: 0, sp: 0 } }, rngHigh);
  ok(B.hp.cur === hpBefore, `拒潮挡下时不应掉血，实际 ${hpBefore} → ${B.hp.cur}`);
  ok(B.shield === 700, `拒潮 Lv5 护盾应为 2000×35% = 700，实际 ${B.shield}`);
  ok(st.lines.some(l => l.includes('拒潮') && l.includes('挡下')), '战报应写「以拒潮挡下」');
}

/* 8. 拒潮触发上限：第 4 次不再挡 */
{
  const A = mk([], 'ally', '甲');
  const B = mk([{ id: 'JUCHAO_INT', lv: 5 }]);
  const st = st2(A, B);
  const card = { name: '斩', kind: 'atk', basic: true, power: 0, dmgType: { 物理: 1 }, cost: { mp: 0, sp: 0 } };
  for (let i = 0; i < 4; i++) keeper.resolveCard(st, A, { ...card }, rngHigh);
  const lex = B.lex.find(x => x.id === 'JUCHAO_INT');
  ok(lex.used === 3, `触发次数应封顶 3，实际 ${lex.used}`);
}

/* 9. 断江：对方用「动作」时被打断并吃罚伤 */
{
  const A = mk([], 'ally', '甲');
  const B = mk([{ id: 'DUANJIANG_INT', lv: 6 }]);
  const st = st2(A, B);
  const hpBefore = A.hp.cur;
  keeper.resolveCard(st, A, { name: '战吼', kind: 'act', power: 0, cost: { mp: 0, sp: 0 } }, rngHigh);
  ok(A.hp.cur === hpBefore - 2000, `断江 Lv6 罚伤 2000，实际掉了 ${hpBefore - A.hp.cur}`);
  ok(st.lines.some(l => l.includes('动作被打断')), '战报应写「动作被打断」');
}

/* 10. 乱星：对方用「攻击」时落空（不掉血） */
{
  const A = mk([], 'ally', '甲');
  const B = mk([{ id: 'LUANXING_AGI', lv: 6 }]);
  const st = st2(A, B);
  const hpBefore = B.hp.cur;
  keeper.resolveCard(st, A, { name: '斩', kind: 'atk', basic: true, power: 0, dmgType: { 物理: 1 }, cost: { mp: 0, sp: 0 } }, rngHigh);
  ok(B.hp.cur === hpBefore, `乱星应让攻击落空，实际 ${hpBefore} → ${B.hp.cur}`);
  ok(st.lines.some(l => l.includes('攻击落空')), '战报应写「攻击落空」');
}

/* 11. 蚀海：命中后挂持续伤害，回合开始掉血 */
{
  const A = mk([], 'ally', '甲');
  const B = mk([]);
  const st = st2(A, B);
  keeper.resolveCard(st, A, { name: '斩', kind: 'atk', basic: true, power: 0, dmgType: { 物理: 1 }, cost: { mp: 0, sp: 0 }, lex: [{ id: 'SHIHAI_STR', lv: 4 }] }, rngHigh);
  const dot = B.status.find(s => String(s.id).startsWith('lex-SHIHAI'));
  ok(!!dot, '蚀海应挂上持续状态');
  ok(dot && dot.dot === Math.round(2000 * 0.07), `蚀海 Lv4 每击应为 140，实际 ${dot && dot.dot}`);
  const before = B.hp.cur;
  keeper.turnStartFor(st, B);
  ok(B.hp.cur < before, '回合开始应扣一次持续伤害');
}

/* 12. 检定加成进 mods（命中+ / 先攻+ / 闪避+） */
{
  const A = mk([{ id: 'HIT_UP', lv: 6 }, { id: 'INIT_UP', lv: 4 }], 'ally', '甲');
  const m = keeper.modsFor(A);
  ok(m.hit === 14, `命中+ Lv6 应为 +14，实际 ${m.hit}`);
  ok(m.init === 7, `先攻+ Lv4 应为 +7，实际 ${m.init}`);
  const B = mk([{ id: 'EVA_UP', lv: 5 }]);
  ok(keeper.modsFor(B).eva === 10, `闪避+ Lv5 应为 +10，实际 ${keeper.modsFor(B).eva}`);
}

/* 13. 五维检定加成（对抗检定用） */
{
  const A = mk([{ id: 'CHECKUP_STR', lv: 4 }], 'ally', '甲');
  ok(keeper.lexAttrOf(A, 'str') === 7, `力量检定+ Lv4 应 +7，实际 ${keeper.lexAttrOf(A, 'str')}`);
  const B = mk([{ id: 'CHECKDOWN_STR', lv: 4 }]);
  ok(keeper.lexAttrOf(B, 'str') === -7, `力量检定- Lv4 应 -7，实际 ${keeper.lexAttrOf(B, 'str')}`);
}

console.log(`词条 × 战斗集成测试：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.slice(0, 20).forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 13 组词条已在真实战斗流程里生效（伤害 / 减伤 / 挡下 / 打断 / 持续 / 加值）');

