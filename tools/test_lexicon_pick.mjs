import { pickLexicon, toLexList, levelFor, attrHint, QUALITY_LEVEL } from '../src/lexicon_pick.js';
import {
  LEXICON_BY_ID, fitsSlot, usableAt, equipAttrRange, equipAttrValue,
} from '../src/lexicon_data.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m) { if (c) pass++; else { fail++; bad.push(m); } }

/* 1. 各品质 × 各部位都能抽出东西，且等级合法（普通/优良池子本来就小，不强求 5 条） */
const MOD_LIKE = new Set(['check_up', 'hit_up', 'eva_up', 'init_up', 'resist_up',
  'flat_dmg', 'true_dmg', 'armor_pen', 'ignore_shield', 'sure_hit']);
const EFF_LIKE = new Set(['heal', 'shield', 'dot_pct', 'block', 'deflect', 'thorns', 'cover',
  'counter', 'assist', 'fortify', 'guard_shield', 'guard_heal',
  'interrupt_action', 'disrupt_attack', 'suppress_both',
  'check_down', 'hit_down', 'eva_down', 'resist_down']);

for (const q of Object.keys(QUALITY_LEVEL)) {
  for (const slot of ['weapon', 'armor', 'accessory', 'skill']) {
    const got = pickLexicon({ quality: q, slot, count: 5, rng: () => 0.5 });
    if (q === '普通' && slot === 'armor') {
      ok(got.length === 0, '普通防具没有词缀名额，应为空');
    } else {
      ok(got.length > 0, `${q}/${slot} 一条都没抽出来`);
    }
    ok(got.length <= 5, `${q}/${slot} 抽多了：${got.length}`);
    got.forEach(g => {
      const e = LEXICON_BY_ID.get(g.id);
      ok(!!e, `${q}/${slot} 抽出未知词条 ${g.id}`);
      ok(e && fitsSlot(e, slot), `${q}/${slot} 抽到不属于该部位的 ${g.name}`);
      ok(usableAt(e, g.lv), `${q}/${slot} 的 ${g.name} 等级 ${g.lv} 不可用`);
      ok(g.lv <= QUALITY_LEVEL[q], `${q}/${slot} 的 ${g.name} 等级 ${g.lv} 超过品质 ${QUALITY_LEVEL[q]}`);
    });
  }
}

/* 2. 同一次抽取不出现同名词条 */
{
  const got = pickLexicon({ quality: '神话', slot: 'skill', count: 8, rng: () => 0.37 });
  const names = got.map(g => g.name);
  ok(new Set(names).size === names.length, '同一次抽取出现了同名词条：' + names.join('/'));
}

/* 3. 镇天与断江/乱星不共存；拒潮与汲川不共存 */
for (let i = 0; i < 60; i++) {
  const got = pickLexicon({ quality: '神话', slot: 'skill', count: 8, rng: () => (i % 10) / 10 });
  const ids = got.map(g => LEXICON_BY_ID.get(g.id)).filter(Boolean);
  const groups = new Set(ids.map(e => e.group));
  ok(!(groups.has('zhentian') && (groups.has('duanjiang') || groups.has('luanxing'))), '出现 镇天 + 断江/乱星');
  ok(!(groups.has('juchao') && groups.has('jichuan')), '出现 拒潮 + 汲川');
}

/* 4. mod / effect 分流 */
{
  const mods = pickLexicon({ quality: '传说', slot: 'weapon', count: 4, rng: () => 0.2, mode: 'mod' });
  ok(mods.every(m => MOD_LIKE.has(m.hook)), 'mod 位混进了状态类：' + mods.map(m => m.name + '/' + m.hook).join(' '));
  const effs = pickLexicon({ quality: '传说', slot: 'skill', count: 4, rng: () => 0.6, mode: 'effect' });
  ok(effs.every(e => EFF_LIKE.has(e.hook)), 'effect 位混进了属性类：' + effs.map(e => e.name + '/' + e.hook).join(' '));
}

/* 4.1 装备属性按品质表取值，而不是词条等级查表 */
{
  const check = LEXICON_BY_ID.get('CHECKUP_STR');
  const resist = LEXICON_BY_ID.get('RESIST_UP');
  ok(equipAttrRange(check, 1) === null, '普通没有装备检定加成');
  ok(equipAttrRange(check, 3)[0] === 1 && equipAttrRange(check, 3)[1] === 2, '稀有五维检定 +1~2');
  ok(equipAttrValue(check, 5) === 4, '传说五维检定取中位 +4');
  ok(equipAttrValue(resist, 4) === 3, '史诗状态抵抗取中位 +3');
  const got = pickLexicon({ quality: '神话', slot: 'weapon', count: 30, rng: () => 0.31 })
    .filter(e => e.hook === 'check_up' || e.hook === 'hit_up' || e.hook === 'eva_up' || e.hook === 'init_up' || e.hook === 'resist_up');
  ok(got.length > 0 && got.every(e => e.value === equipAttrValue(LEXICON_BY_ID.get(e.id), 6)),
    '抽到的装备属性值使用品质表', got);
}

/* 5. 普通品质只能出 1 级词条（或抽不到 5/6 级专属词条） */
{
  const got = pickLexicon({ quality: '普通', slot: 'skill', count: 6, rng: () => 0.9 });
  got.forEach(g => ok(g.lv === 1, `普通品质出现了 ${g.lv} 级词条 ${g.name}`));
}

/* 6. 低品质不出 5–6 级专属（断江/拒潮/镇天等 lvMin>=4/5） */
for (const q of ['普通', '优良', '稀有']) {
  const got = pickLexicon({ quality: q, slot: 'skill', count: 10, rng: () => 0.4 });
  got.forEach(g => {
    const e = LEXICON_BY_ID.get(g.id);
    ok(e.lvMin <= QUALITY_LEVEL[q], `${q} 抽到了 lvMin=${e.lvMin} 的 ${e.name}`);
  });
}

/* 7. toLexList 只留 {id, lv} */
{
  const got = pickLexicon({ quality: '神话', slot: 'weapon', count: 5, rng: () => 0.5 });
  const list = toLexList(got);
  ok(list.length === got.length && list.every(x => Object.keys(x).length === 2), 'toLexList 结构不对');
}

/* 8. levelFor：不能超品质、不能低于 lvMin */
{
  const dj = LEXICON_BY_ID.get('DUANJIANG_STR');   // lvMin 4
  ok(levelFor(dj, 3) === null, '3 品质不该出断江');
  ok(levelFor(dj, 6) === 6, '6 品质断江应为 6 级');
  ok(levelFor(dj, 4) === 4, '4 品质断江应为 4 级');
}

/* 9. 材料特性 → 词条倾向（协议：成品词条从主材副材特性延伸） */
{
  const mkRng = (seed) => { let x = seed || 1; return () => { x = (x * 16807) % 2147483647; return x / 2147483647; }; };
  const intOf = arr => arr.filter(g => (LEXICON_BY_ID.get(g.id) || {}).attr === 'int').length;
  const strOf = arr => arr.filter(g => (LEXICON_BY_ID.get(g.id) || {}).attr === 'str').length;

  // 30 组抽样统计：带「冰寒」应当明显比不带更偏智力系
  let plain = 0, iced = 0;
  for (let i = 1; i <= 30; i++) {
    plain += intOf(pickLexicon({ quality: '神话', slot: 'skill', count: 10, rng: mkRng(i * 7919) }));
    iced += intOf(pickLexicon({ quality: '神话', slot: 'skill', count: 10, rng: mkRng(i * 7919), hint: attrHint(['冰寒']) }));
  }
  ok(iced > plain * 1.4, '冰寒特性应显著偏智力系（凝霜…）', { 无倾向: plain, 冰寒: iced });

  let fired = 0;
  for (let i = 1; i <= 10; i++) {
    fired += strOf(pickLexicon({ quality: '神话', slot: 'skill', count: 10, rng: mkRng(i * 104729), hint: attrHint(['炽焰']) }));
  }
  ok(fired > 0, '炽焰特性应带出力量系（燎原…）', fired);

  ok(attrHint(['冰寒']).has('int') && attrHint(['磐岩']).has('con') && attrHint(['幽魂']).has('per'),
    '特性到属性的映射不对', [...attrHint(['冰寒', '磐岩', '幽魂'])]);
}

console.log(`词缀抽取测试：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.slice(0, 15).forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 抽取器：部位/品质/等级/去重/冲突 全部守住');
