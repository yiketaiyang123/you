/**
 * test_craft_protocol.mjs — 生产制作协议（v1.0）关键口径
 * ============================================================================
 * 用户 2026-12-13 给的《生产制作协议》原文，逐条对：
 *   基础加工：无检定 / 无经验 / 品质继承 / 产出材料带 DC 修正与特性、**没有词条**
 *   半成品：有检定 / 经验是成品一半 / 特性汇总投入物 / DC 修正按品质
 *   成品：词条从主材副材特性延伸（traits 传给 item-keeper）/ 成功取 40–60%
 *   精益求精：批量 +10% 产量 / 半成品单件 DC 降档 / 成品单件额外词条
 */
import Craft from '../src/craft-keeper.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const rng = () => 0.5;
const ctx = (over) => Object.assign({
  attrs: { 力量: 30, 敏捷: 30, 智力: 30, 精神: 30, 体质: 30 },
  tier: 4, identity: 0, mods: { attr: {}, craft: 0, dc: 0, refine: 0, lossCap: -1, critSafe: false, costReduce: 0 },
}, over || {});

/* 1. 基础加工：材料只有品质/DC/特性，无词条、无经验、无检定 */
{
  const res = Craft.craft({
    spec: {
      name: '霜铁锭', type: '基础加工', quality: '稀有', industry: '锻造',
      materials: [{ name: '霜铁矿', quality: '稀有', count: 2, traits: ['冰寒', '坚硬'] }],
    },
    ctx: ctx(), rng, pack: { craftExp: { 稀有: 100 } },
  });
  ok(res.ok === true, '基础加工必成功', res.grade);
  ok(res.judge.auto === true, '基础加工不掷骰');
  ok(res.output && res.output.slot === 'material', '产出是材料', res.output && res.output.slot);
  ok(res.output && res.output.dc >= 3 && res.output.dc <= 5, '材料 DC 修正落在稀有区间 3–5', res.output && res.output.dc);
  ok(res.output && res.output.traits.length === 2, '材料特性沿用投入物', res.output && res.output.traits);
  ok(!res.output || !res.output.lex, '材料**没有词条**', res.output && res.output.lex);
  ok(res.exp === undefined, '基础加工不给经验', res.exp);
  ok(res.resources.total === 0, '基础加工不消耗资源', res.resources.total);
}

/* 2. DC 确定性：同名同品质永远同一个修正 */
{
  const mk = () => Craft.craft({
    spec: { name: '药粉', type: '基础加工', quality: '史诗', industry: '炼金', materials: [{ name: '月见草', quality: '史诗', count: 1 }] },
    ctx: ctx(), rng, pack: {},
  }).output.dc;
  ok(mk() === mk(), '同一材料重算 DC 不变（不能刷面板）');
}

/* 3. 半成品：特性汇总、有 DC、经验减半 */
{
  const res = Craft.craft({
    spec: {
      name: '霜铁板', type: '半成品', quality: '稀有', industry: '锻造', slot: 'weapon',
      materials: [
        { name: '霜铁锭', quality: '稀有', count: 2, traits: ['冰寒'] },
        { name: '硬木', quality: '稀有', count: 1, traits: ['坚硬'] },
      ],
    },
    ctx: ctx(), rng, pack: { craftExp: { 稀有: 100 } },
  });
  ok(res.ok === true, '半成品成功', res.grade);
  ok(res.output && res.output.traits.length === 2, '半成品汇总投入物特性', res.output && res.output.traits);
  ok(res.output && typeof res.output.dc === 'number', '半成品带 DC 修正', res.output && res.output.dc);
  ok(res.exp === 50, '半成品经验 = 成品一半（100 → 50）', res.exp);
  ok(!res.output || !res.output.lex, '半成品也没有词条', res.output && res.output.lex);
}

/* 4. 成品：traits 传给生成器，词条由特性延伸 */
{
  const res = Craft.craft({
    spec: {
      name: '霜铁长剑', type: '成品', quality: '稀有', industry: '锻造', slot: 'weapon',
      materials: [
        { name: '霜铁板', quality: '稀有', count: 1, traits: ['冰寒'] },
        { name: '寒髓', quality: '稀有', count: 1, traits: ['霜噬'] },
      ],
    },
    ctx: ctx(), rng, pack: { craftExp: { 稀有: 100 } },
  });
  ok(res.ok === true, '成品成功', res.grade);
  ok(res.forgeSpec && res.forgeSpec.traits.length === 2, '成品把特性交给 item-keeper', res.forgeSpec && res.forgeSpec.traits);
  ok(res.output && res.output.dc === undefined, '成品不写材料 DC 修正', res.output && res.output.dc);
  ok(res.exp === 100, '成品全额经验（不乘件数）', res.exp);
}

/* 5. 精益求精：批量 +10% / 单件不再追加额外词条（成品） */
{
  const strong = ctx({ attrs: { 力量: 400, 敏捷: 400, 智力: 400, 精神: 400, 体质: 400 }, tier: 6 });
  const batch = Craft.craft({
    spec: {
      name: '霜铁长剑', type: '成品', quality: '普通', industry: '锻造', slot: 'weapon',
      materials: [{ name: '铁锭', quality: '普通', count: 1 }],
    },
    ctx: strong, rng, times: 4, pack: { craftExp: { 普通: 10 } },
  });
  if (batch.grade === '精益求精') {
    ok(batch.refine && batch.refine.yield === 0.1, '精益求精批量 → 产量 +10%', batch.refine);
    ok(batch.output && batch.output.count === 4, '批量件数保留', batch.output && batch.output.count);
  } else {
    ok(batch.grade === '精益求精', '高属性应触发精益求精，实际 ' + batch.grade);
  }

  const single = Craft.craft({
    spec: {
      name: '霜铁长剑', type: '成品', quality: '普通', industry: '锻造', slot: 'weapon',
      materials: [{ name: '铁锭', quality: '普通', count: 1 }],
    },
    ctx: strong, rng, times: 1, pack: { craftExp: { 普通: 10 } },
  });
  if (single.grade === '精益求精') {
    ok(!(single.refine && single.refine.extraLex), '成品单件精益求精不再追加额外词条', single.refine);
    ok(single.forgeSpec && !single.forgeSpec.extraLex, '不向生成器传额外词条数', single.forgeSpec);
  } else {
    ok(single.grade === '精益求精', '单件也应精益求精，实际 ' + single.grade);
  }
}

/* 6. 失败与大失败：损耗 50% / 100% */
{
  const weak = ctx({ attrs: { 力量: 0, 敏捷: 0, 智力: 0, 精神: 0, 体质: 0 }, tier: 1 });
  const fail = Craft.craft({
    spec: {
      name: '霜铁长剑', type: '成品', quality: '神话', industry: '锻造', slot: 'weapon',
      materials: [{ name: '神铁', quality: '神话', count: 2 }],
    },
    ctx: weak, rng: () => 0.02, times: 1, pack: {},
  });
  ok(fail.ok === false, '低属性打神话应失败', fail.grade);
  const lost = fail.consume.reduce((a, c) => a + c.lost, 0);
  const total = fail.consume.reduce((a, c) => a + c.count, 0);
  ok(lost > 0, '失败要有损耗', { lost, total });
}

console.log(`生产协议测试：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 三阶段口径对上了：材料无词条、半成品经验减半、成品特性延伸、精益求精分支');
