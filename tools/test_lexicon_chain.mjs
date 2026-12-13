/**
 * test_lexicon_chain.mjs — 词条从生成到战斗的整条链
 * item-keeper(forge) → derive(equipLex) → item_link(快照) → combat_link(spec) → createFighter(lex)
 */
import IK, { createKeeper, derive } from '../src/item-keeper.js';
import keeper from '../src/combat-keeper.js';
import { LEXICON_BY_ID } from '../src/lexicon_data.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }
const mkStore = () => { let v = {}; return { get: () => v, set: x => { v = x; } }; };

const K = createKeeper({ store: mkStore(), salt: 'chain' });

/* 1. 生成就给 lex，而且与 mods/effects 对得上 */
const r = K.reconcile({ 主角: { 背包: { 霜刃: { 品质: '传说', 类型: '单手剑', 数量: 1 } }, 装备: {}, 技能: {} } });
const it = r.items['bag:霜刃'];
ok(Array.isArray(it.lex) && it.lex.length > 0, '生成时应有 lex', it.lex);
ok(it.lex.every(x => LEXICON_BY_ID.get(x.id)), 'lex 里的 id 必须都在 61 条库里', it.lex);
ok(it.lex.every(x => x.lv >= 1 && x.lv <= 6), 'lex 等级越界', it.lex);
const names = it.lex.map(x => LEXICON_BY_ID.get(x.id).name);
ok(new Set(names).size === names.length, '同一件物品出现同名词条：' + names.join('/'));

/* 2. 等级不超过品质（传说 = 5） */
ok(it.lex.every(x => x.lv <= 5), '传说物品出现 6 级词条', it.lex);

/* 3. 装备后 derive 汇总 equipLex */
const data = { 主角: { 背包: {}, 装备: { 霜刃: { 品质: '传说', 类型: '单手剑', 数量: 1 } }, 技能: {} } };
const r2 = K.reconcile(data);
const rec = r2.items['equip:霜刃'] || r2.items['bag:霜刃'];
ok(!!rec && Array.isArray(rec.lex) && rec.lex.length > 0, '装备桶也要有 lex');
const d = derive(data, r2.items, null);
ok(Array.isArray(d.equipLex) && d.equipLex.length === rec.lex.length,
  'derive 应汇总 equipLex', [d.equipLex && d.equipLex.length, rec.lex.length]);

/* 4. 把 equipLex 交给战斗者 → modsFor / lexEntries 立刻读得到 */
const f = keeper.createFighter({
  name: '甲', side: 'ally', level: 20, tier: 5,
  attrs: { str: 20, agi: 20, con: 20, int: 20, spi: 20 },
  hp: { cur: 3000, max: 3000 }, atk: 100, def: 100, hit: 0, eva: 0,
  lex: d.equipLex,
});
ok(keeper.lexEntries(f).length === rec.lex.length, '战斗者身上词条数与装备一致');
const hasAnyBonus = (() => {
  const m = keeper.modsFor(f);
  return m.hit || m.eva || m.init || m.resist || m.dmgIn;
})();
ok(hasAnyBonus || rec.lex.every(x => !['hit_up', 'eva_up', 'init_up', 'resist_up', 'fortify'].includes(LEXICON_BY_ID.get(x.id).hook)),
  '加值类词条没有进 mods');

/* 5. 技能桶同样带 lex */
const rs = K.reconcile({ 主角: { 背包: {}, 装备: {}, 技能: { 裂空斩: { 品质: '神话', 类型: '攻击', 消耗: '1次攻击行动', 效果: {} } } } });
const sk = rs.items['skill:裂空斩'];
ok(Array.isArray(sk.lex) && sk.lex.length > 0, '技能也应有 lex', sk.lex);

console.log(`词条链路测试：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 生成 → 派生 → 快照 → 战斗，词条全程不断链');
