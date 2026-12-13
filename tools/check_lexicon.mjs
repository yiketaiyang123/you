import { LEXICON, HOOKS, assertLexicon, byGroup, valueAt } from '../src/lexicon_data.js';

const errs = assertLexicon();
console.log('词条总数:', LEXICON.length);
console.log('分类:', {
  counter: byGroup('duanjiang').length + byGroup('luanxing').length + byGroup('zhentian').length
         + byGroup('shihai').length + byGroup('juchao').length + byGroup('jichuan').length,
  check: byGroup('check_up').length + byGroup('check_down').length,
  other: LEXICON.filter(e => e.cat === 'other').length,
});
console.log('六组:', ['duanjiang','luanxing','zhentian','shihai','juchao','jichuan']
  .map(g => g + '=' + byGroup(g).length).join(' '));
console.log('结算点(' + HOOKS.length + '):', HOOKS.join(', '));

const dup = new Map();
for (const e of LEXICON) dup.set(e.name, (dup.get(e.name) || 0) + 1);
const dups = [...dup].filter(([, n]) => n > 1);
if (dups.length) console.log('重名:', dups);

if (errs.length) {
  console.log('❌ 自检失败:');
  errs.forEach(e => console.log('  -', e));
  process.exit(1);
}
console.log('✅ 自检通过（61 条 / 值齐备 / 无重复）');
console.log('抽查:');
for (const id of ['DUANJIANG_INT', 'SHIHAI_STR', 'JUCHAO_INT', 'CHECKUP_STR', 'INIT_UP', 'FLAT_DMG', 'SURE_HIT']) {
  const e = LEXICON.find(x => x.id === id);
  console.log(' ', id, e.name, 'Lv' + e.lvMin + '-' + e.lvMax, JSON.stringify(e.values), e.hook);
}
