/**
 * test_lexicon_parse.mjs — 协议效果行反查
 * 目标：写得出来，也读得回去；认不出的段不猜。
 */
import { buildNameIndex, parseSegment, parseLine, parseItemProtocol, validateItemProtocol, validateItemBusiness } from '../src/lexicon_parse.js';
import ItemKeeper from '../src/item-keeper.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

const index = buildNameIndex(null);
console.log('\n[1] 单段');
ok(parseSegment('自身', index) === null, '对象段不是词条');
ok(parseSegment('常驻', index) === null, '时机段不是词条');
const flat = parseSegment('附加5级额外固定伤害', index);
ok(flat && flat.id === 'FLAT_DMG' && flat.lv === 5, '附加5级额外固定伤害 → FLAT_DMG 5', flat && { id: flat.id, lv: flat.lv });
const pen = parseSegment('附加4级破甲', index);
ok(pen && pen.id === 'ARMOR_PEN' && pen.lv === 4, '附加4级破甲 → ARMOR_PEN 4', pen && { id: pen.id, lv: pen.lv });
const chk = parseSegment('力量检定+5', index);
ok(chk && chk.id === 'CHECKUP_STR' && chk.lv === 3, '力量检定+5 → CHECKUP_STR 3（值反推等级）', chk && { id: chk.id, lv: chk.lv });
const eva = parseSegment('闪避+2', index);
ok(eva && eva.id === 'EVA_UP' && eva.lv === 3, '闪避+2 → EVA_UP 3（值反推等级）', eva && { id: eva.id, lv: eva.lv });

console.log('\n[2] 整行');
const line = parseLine('［自身］［常驻］［附加5级额外固定伤害］［附加4级破甲］', index);
ok(line.length === 2, '一行两个词条', line.length);
ok(line[0].id === 'FLAT_DMG' && line[1].id === 'ARMOR_PEN', '顺序保持');
const sea = parseLine('［自身］［行动时］［施加6级凝霜蚀海］［持续2回合］', index);
ok(sea.length === 1 && sea[0].id === 'SHIHAI_INT' && sea[0].lv === 6, '凝霜蚀海');

console.log('\n[3] 物品解析');
const it = {
    名称: '霜铁长剑', 品质: '传说', 类型: '单手剑',
    标签: ['攻击: 160'],
    效果: '［自身］［常驻］［附加5级额外固定伤害］［力量检定+5］',
};
const p = parseItemProtocol(it, null);
ok(p.lex.length === 2, '解析出两条词条', p.lex);
ok(p.lex.some(x => x.id === 'FLAT_DMG') && p.lex.some(x => x.id === 'CHECKUP_STR'), 'id 正确');
ok(p.mods.some(m => m.lexId === 'FLAT_DMG') && p.mods.some(m => m.lexId === 'CHECKUP_STR'), '属性/附加进 mods');
ok(p.effects.length === 0, '没有状态词条');
const it2 = { 名称: '蚀海剑', 品质: '史诗', 效果: '［自身］［行动时］［施加6级凝霜蚀海］［持续2回合］' };
const p2 = parseItemProtocol(it2, null);
ok(p2.lex.length === 1 && p2.effects.length === 1 && p2.effects[0].id === 'SHIHAI_INT', '状态词条进 effects');

console.log('\n[4] 不猜');
const p3 = parseItemProtocol({ 名称: '怪东西', 效果: '［自身］［常驻］［某种不存在的能力］' }, null);
ok(p3.lex.length === 0, '未知词条不硬塞');
ok(p3.unknown.indexOf('某种不存在的能力') >= 0, '未知段进入 unknown 供诊断', p3.unknown);

console.log('\n[4.1] 当前世界词表优先');
const custom = buildNameIndex({ effects: [{ id: 'FLAT_DMG', term: '霜伤', alias: ['寒伤'] }] });
const c1 = parseSegment('附加5级霜伤', custom);
const c2 = parseSegment('附加寒伤', custom); // 带别名的写法
ok(c1 && c1.id === 'FLAT_DMG', '自定义主词可反查', c1 && c1.id);
ok(c2 && c2.id === 'FLAT_DMG', '自定义别名可反查', c2 && c2.id);

console.log('\n[4.2] 结构校验：时机 / 持续 / 目标 / 同名');
const validStatus = validateItemProtocol({
    效果: '［自身］［行动时］［获得3级格挡］［持续2回合］',
}, null);
ok(validStatus.ok, '状态类有目标+时机+持续 → 通过', validStatus.issues);

const noTiming = validateItemProtocol({ 效果: '［自身］［获得3级格挡］［持续2回合］' }, null);
ok(noTiming.issues.some(x => x.code === 'missing_timing'), '缺时机要报错', noTiming.issues);

const noDuration = validateItemProtocol({ 效果: '［自身］［行动时］［获得3级格挡］' }, null);
ok(noDuration.issues.some(x => x.code === 'missing_duration'), '缺持续要报错', noDuration.issues);

const noTarget = validateItemProtocol({ 效果: '［行动时］［获得3级格挡］［持续2回合］' }, null);
ok(noTarget.issues.some(x => x.code === 'missing_target'), '缺目标要报错', noTarget.issues);

const dup = validateItemProtocol({
    效果: '［自身］［常驻］［附加3级额外固定伤害］\n［自身］［常驻］［附加5级额外固定伤害］',
}, null);
ok(dup.issues.some(x => x.code === 'duplicate'), '同名跨行要报错', dup.issues);

const attrPersistent = validateItemProtocol({ 效果: '［自身］［常驻］［力量检定+5］' }, null);
ok(attrPersistent.ok, '属性类带常驻 → 通过', attrPersistent.issues);

const attrNoPersistent = validateItemProtocol({ 效果: '［自身］［力量检定+5］' }, null);
ok(attrNoPersistent.issues.some(x => x.code === 'missing_persistent_or_duration'), '属性类缺常驻/限时要报错', attrNoPersistent.issues);

const unknownWord = validateItemProtocol({ 效果: '［自身］［常驻］［不存在的词条］' }, null);
ok(unknownWord.issues.some(x => x.code === 'unknown'), '未知词条要报错', unknownWord.issues);

console.log('\n[4.2.1] 数值段 / 附加类 / 道具限时 / 绝对属性值');
{
  const numeric = validateItemProtocol({
    类型: '主动',
    效果: '对［单体敌方］造成［100%物理伤害］，［自身］［命中时］［获得3级格挡］［持续2次受击］',
  }, null);
  ok(numeric.ok, '百分比伤害数值段不被记成未知词条', numeric.issues);
  const absNumeric = validateItemProtocol({
    类型: '消耗品',
    效果: '对［2名敌方］［使用后］造成［180点冰冷伤害］，［自身］［使用后］［获得1级回复］［持续3回合］',
  }, null);
  ok(!absNumeric.issues.some(x => x.code === 'unknown'), '绝对值伤害数值段不被记成未知词条', absNumeric.issues);

  const attach = validateItemProtocol({ 效果: '［自身］［常驻］［附加4级破甲］' }, null);
  ok(attach.ok, '附加类写常驻，不再要求时机与持续', attach.issues);
  const sure = validateItemProtocol({ 效果: '［自身］［常驻］［附加6级绝对命中］' }, null);
  ok(sure.ok, '绝对命中按附加类处理', sure.issues);

  const itemOk = validateItemProtocol({
    类型: '消耗品',
    效果: '［自身］［使用后］［获得3级护盾］［持续3回合］',
  }, null);
  ok(itemOk.ok, '道具效果：使用后 + 持续', itemOk.issues);
  const itemPersistent = validateItemProtocol({
    类型: '消耗品',
    效果: '［自身］［获得3级护盾］［常驻］',
  }, null);
  ok(itemPersistent.issues.some(x => x.code === 'item_persistent'), '道具写常驻要报错', itemPersistent.issues);
  ok(itemPersistent.issues.some(x => x.code === 'item_missing_timing'), '道具缺时机要报错', itemPersistent.issues);
  const itemUnknownTiming = validateItemProtocol({
    类型: '消耗品',
    效果: '［自身］［行动时］［获得3级护盾］［持续3回合］',
  }, null);
  ok(itemUnknownTiming.issues.some(x => x.code === 'item_use_timing'), '道具必须写使用后', itemUnknownTiming.issues);

  const tooMany = validateItemProtocol({
    效果: '［自身］［常驻］［附加3级额外固定伤害］［附加4级破甲］［力量检定+5］',
  }, null);
  ok(tooMany.issues.some(x => x.code === 'too_many_words'), '一行超过 2 个词缀要报错', tooMany.issues);

  const parsed = parseItemProtocol({
    名称: '测试剑', 品质: '神话', 类型: '单手剑', 标签: '［攻击：2000］',
    效果: '［自身］［常驻］［力量检定+6］',
  }, null);
  ok(parsed.lex.length === 1 && parsed.lex[0].value === 6, '装备绝对属性值不被等级查表覆盖', parsed.lex);
  ok(parsed.lex[0].target === '自身', '词条保留所在行的目标（自身）', parsed.lex);

  const twoTargets = parseItemProtocol({
    效果: '［单体敌方］［命中时］［施加5级命中-］［持续2回合］\n［自身］［行动时］［获得2级坚固］［持续2回合］',
  }, null);
  const hitDown = twoTargets.lex.find(x => x.id === 'HIT_DOWN');
  const fortify = twoTargets.lex.find(x => x.id === 'FORTIFY');
  ok(hitDown && hitDown.target === '单体敌方' && fortify && fortify.target === '自身',
    '多行效果的目标分别带到对应词条', twoTargets.lex);
}

console.log('\n[4.3] 业务校验：品质条数 / 基础值 / 被动目标');
const bizOk = validateItemBusiness({
    品质: '稀有', 类型: '武器', 标签: '攻击: 160',
    效果: '［自身］［常驻］［附加3级额外固定伤害］\n［获得2级力量检定+］［常驻］',
}, null);
ok(bizOk.ok, '稀有武器 1 基础 + 2 词缀 → 通过', bizOk.issues);

const bizCount = validateItemBusiness({
    品质: '稀有', 类型: '武器', 标签: '攻击: 160',
    效果: '［自身］［常驻］［附加3级额外固定伤害］',
}, null);
ok(bizCount.issues.some(x => x.code === 'word_count'), '稀有武器少一条词缀要报错', bizCount.issues);

const bizAttack = validateItemBusiness({
    品质: '稀有', 类型: '武器', 标签: '',
    效果: '［自身］［常驻］［附加3级额外固定伤害］\n［获得2级力量检定+］［常驻］',
}, null);
ok(bizAttack.issues.some(x => x.code === 'missing_base_attack'), '武器缺基础攻击要报错', bizAttack.issues);

const bizPassive = validateItemBusiness({
    品质: '稀有', 类型: '被动', 标签: '被动',
    效果: '［单体敌方］［常驻］［获得3级格挡］',
}, null);
ok(bizPassive.issues.some(x => x.code === 'passive_target_not_self'), '被动打敌方要报错', bizPassive.issues);

console.log('\n[5] 接进 forge：协议优先，不再随机');
const forged = ItemKeeper.forge(it, 'equip', 'x', null, { random: false });
ok(forged.base && forged.base.atk === 160, '基础值仍来自卡面', forged.base);
ok(forged.lex.length === 2 && forged.mods.some(m => m.lexId === 'CHECKUP_STR'), '词条来自协议反查', forged.lex);
ok(forged.parsed === true && forged.prototype === false, '标记已解析');
const protoForged = ItemKeeper.forge(it2, 'equip', 'x', null, { prototypeOnly: true });
ok(protoForged.base === null && protoForged.effects.length === 1, '原型模式也能带回协议状态词条', protoForged);
const noProtocol = ItemKeeper.forge({ 名称: '无数字长剑', 品质: '稀有', 类型: '武器' }, 'equip', 'x', null, { random: false });
ok(noProtocol.base === null && noProtocol.prototype === true, '没协议也没数值 → 原型');

console.log(`\n协议反查：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(x => console.log('  [FAIL]', x)); process.exit(1); }
console.log('✅ 协议效果行可反查到引擎 id/等级，未知段不猜');
