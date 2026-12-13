import { LEXICON, valueAt } from '../src/lexicon_data.js';
import { applyEntry, onGuard, checkCombination } from '../src/lexicon_engine.js';

let pass = 0, fail = 0;
const bad = [];
function ok(cond, msg) {
  if (cond) pass++;
  else { fail++; bad.push(msg); }
}

const self = { attrs: { str: 12, agi: 14, con: 11, int: 10, per: 9, spi: 9 }, maxHp: 1000, hp: 1000, name: '甲' };
const foe = { attrs: { str: 10, agi: 10, con: 10, int: 10, per: 10, spi: 10 }, maxHp: 800, hp: 800, name: '乙' };
const low = () => 0.0;   // d20 恒 1
const high = () => 0.99; // d20 恒 20

/* 1. 61 条全部能在最低级与最高级结算 */
for (const e of LEXICON) {
  for (const lv of [e.lvMin, e.lvMax]) {
    const r = applyEntry({ entry: e, level: lv, self, foe, rng: () => 0.5 });
    ok(r.ok === true, `${e.id} Lv${lv} 未跑通`);
    ok(r.log && r.log.length > 0, `${e.id} Lv${lv} 无结算说明`);
    ok(r.value !== null, `${e.id} Lv${lv} 无取值`);
  }
}

/* 2. 低于最低级必须判不可用 */
for (const e of LEXICON) {
  if (e.lvMin <= 1) continue;
  const r = applyEntry({ entry: e, level: e.lvMin - 1, self, foe });
  ok(r.ok === false, `${e.id} 在 Lv${e.lvMin - 1} 应不可用`);
}

/* 3. 断江：对抗成功 → 打断 + 罚伤 */
{
  const e = LEXICON.find(x => x.id === 'DUANJIANG_STR');
  const r = applyEntry({ entry: e, level: 4, self, foe, rng: high });   // 我方 20+12 > 对方 1+10
  ok(r.patch.stop === true, '断江应打断');
  ok(r.patch.punish === 500, '断江 Lv4 罚伤应为 500，实为 ' + r.patch.punish);
  const r2 = applyEntry({ entry: e, level: 4, self: { ...self, attrs: { ...self.attrs, str: 0 } }, foe, rng: low });
  ok(r2.patch.stop === false, '对抗失败不应打断');
}

/* 4. 乱星：50% 落空标记 */
{
  const e = LEXICON.find(x => x.id === 'LUANXING_AGI');
  const r = applyEntry({ entry: e, level: 6, self, foe, rng: high });
  ok(r.patch.stop === true && r.patch.miss === true, '乱星应打断并标记落空');
  ok(r.patch.punish === 2000, '乱星 Lv6 罚伤应为 2000');
}

/* 5. 镇天：Lv5 = 1200 */
{
  const e = LEXICON.find(x => x.id === 'ZHENTIAN_INT');
  const r = applyEntry({ entry: e, level: 5, self, foe, rng: high });
  ok(r.patch.punish === 1200, '镇天 Lv5 罚伤应为 1200');
}

/* 6. 蚀海：Lv4 每回合 7%，3 回合 */
{
  const e = LEXICON.find(x => x.id === 'SHIHAI_STR');
  const r = applyEntry({ entry: e, level: 4, self, foe });
  ok(r.patch.dotPct === 7, '蚀海 Lv4 应 7%');
  ok(r.patch.dotTurns === 3, '蚀海 Lv4 应持续 3 回合');
}

/* 7. 拒潮：挡下 → 护盾 35%（Lv5）/ 50%（Lv6）；触发上限 3 次 */
{
  const e = LEXICON.find(x => x.id === 'JUCHAO_INT');
  const g5 = onGuard(e, 5, self, foe, high, { used: 0 });
  ok(g5.blocked === true && g5.shield === 350, '拒潮 Lv5 护盾应为 350，实为 ' + g5.shield);
  ok(g5.buff === '偏斜', '智力拒潮应附带偏斜，实为 ' + g5.buff);
  const g6 = onGuard(e, 6, self, foe, high, { used: 0 });
  ok(g6.shield === 500, '拒潮 Lv6 护盾应为 500');
  const over = onGuard(e, 5, self, foe, high, { used: 3 });
  ok(over.blocked === false && over.reason === 'trigger-limit', '拒潮超过 3 次应不再触发');
}

/* 8. 汲川：回复 28% / 40%，不产生护盾 */
{
  const e = LEXICON.find(x => x.id === 'JICHUAN_PER');
  const strongPer = { ...self, attrs: { ...self.attrs, per: 20 } };   // 精神占优才挡得住
  const g = onGuard(e, 5, strongPer, foe, high, { used: 0 });
  ok(g.heal === 280 && g.shield === 0, '汲川 Lv5 应回复 280 且无护盾，实为 ' + g.heal + '/' + g.shield);
  ok(g.buff === '抵抗+', '精神汲川应附带抵抗+，实为 ' + g.buff);
}

/* 9. 检定加成方向 */
{
  const up = applyEntry({ entry: 'CHECKUP_STR', level: 4, self, foe });
  ok(up.patch.attr.str === 7, '力量检定+ Lv4 应为 +7');
  const down = applyEntry({ entry: 'CHECKDOWN_STR', level: 4, self, foe });
  ok(down.patch.attr.str === -7, '力量检定- Lv4 应为 -7');
  const init = applyEntry({ entry: 'INIT_UP', level: 6, self, foe });
  ok(init.patch.init === 14, '先攻+ Lv6 应为 +14');
}

/* 10. 伤害侧点数 */
{
  const flat = applyEntry({ entry: 'FLAT_DMG', level: 6, self, foe });
  ok(flat.patch.flat === 750, '额外固定伤害 Lv6 应为 750');
  const pen = applyEntry({ entry: 'ARMOR_PEN', level: 5, self, foe });
  ok(pen.patch.armorPenPct === 35, '破甲 Lv5 应为 35%');
  const ign = applyEntry({ entry: 'IGNORE_SHIELD', level: 6, self, foe });
  ok(ign.patch.ignoreShieldPct === 100, '忽盾 Lv6 应为 100%');
  const tru = applyEntry({ entry: 'TRUE_DMG', level: 4, self, foe });
  ok(tru.patch.trueDmg === 80, '真实伤害 Lv4 应为 80');
}

/* 11. 生存侧 */
{
  const heal = applyEntry({ entry: 'HEAL', level: 3, self, foe });
  ok(heal.patch.heal === 200, '回复 Lv3 应 20% = 200');
  const sh = applyEntry({ entry: 'SHIELD', level: 6, self, foe });
  ok(sh.patch.shield === 620, '护盾 Lv6 应 62% = 620');
  const fort = applyEntry({ entry: 'FORTIFY', level: 5, self, foe });
  ok(fort.patch.reducePct === 17, '坚固 Lv5 应 17%');
  const sure = applyEntry({ entry: 'SURE_HIT', level: 6, self, foe });
  ok(sure.patch.sureHit === true, '绝对命中应置 sureHit');
}

/* 12. 组合约束 */
{
  const a = checkCombination(['ZHENTIAN_STR', 'DUANJIANG_STR']);
  ok(a.some(x => x.includes('镇天')), '镇天 + 断江 应报冲突');
  const b = checkCombination(['JUCHAO_STR', 'JICHUAN_STR']);
  ok(b.some(x => x.includes('拒潮')), '拒潮 + 汲川 应报冲突');
  const c = checkCombination(['FLAT_DMG', 'FLAT_DMG']);
  ok(c.some(x => x.includes('同名')), '同名词条应报重复');
  const d = checkCombination(['DUANJIANG_STR', 'LUANXING_STR']);
  ok(d.length === 0, '断江 + 乱星 可以共存');
}

console.log(`词条结算测试：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.slice(0, 20).forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 61 条词条全部可结算（最低级 / 最高级各跑一次）');
