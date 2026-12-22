/**
 * tools/test_bridge_combat_prompt.mjs
 * 战斗桥接提示词 v1.3 轻量验收（只读，不改任何文件）：
 *   [1] 源 prompts/source/bridge_combat.txt → 生成物 prompts/bridge_combat.js 版本与正文同步
 *   [2] 原有硬约束保留（战报优先 / 数值归属 / 纯净叙事 / 交手前停笔 / 上限 / appearance / JSON 半角）
 *   [3] 五元素新协议要求写进提示词，旧 61 词缀与旧效果句样例不再出现
 *   [4] 提示词里的 BATTLE_SIGNAL 示例是合法 JSON，且每条技能/装备/道具都符合协议结构
 *   [5] 示例走真实解析链：battle_signal → element_protocol_parse / item-keeper → combat-v7
 *
 * 运行：node tools/test_bridge_combat_prompt.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ASSET_ID, VERSION, PROMPT, FULL } from '../prompts/bridge_combat.js';
import { buildCombatBridgePrompt } from '../prompts/index.js';
import { parseBattleSignal } from '../core/battle_signal.js';
import { createFighter, cardsOf } from '../src/combat-v7.js';
import { adaptElementSkill } from '../src/element_protocol_parse.js';
import { parseElements } from '../src/element_resolver.js';
import { RARITY_SLOTS, ATTRIBUTE_TO_ELEMENT } from '../src/element_data.js';

let pass = 0;
function ok(cond, msg, detail) {
    assert.ok(cond, msg + (detail === undefined ? '' : ' → ' + JSON.stringify(detail)));
    pass++; console.log('  ✓ ' + msg);
}
function eq(a, b, msg) {
    try { assert.deepEqual(a, b); } catch (e) { throw new Error(msg + ' → got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b)); }
    pass++; console.log('  ✓ ' + msg);
}

const srcPath = new URL('../prompts/source/bridge_combat.txt', import.meta.url);
const genPath = new URL('../prompts/bridge_combat.js', import.meta.url);
const src = fs.readFileSync(srcPath, 'utf8');
const genRaw = fs.readFileSync(genPath, 'utf8');
// 提示词里有些短语按行折开（换行 + 行首空格），比对时同时容忍空白折叠。
const flat = PROMPT.replace(/\s+/g, ' ');
const tight = PROMPT.replace(/\s+/g, '');
const has = (k) => PROMPT.includes(k) || flat.includes(k) || tight.includes(k.replace(/\s+/g, ''));

/* ============================ [1] 版本与同步 ============================ */
console.log('[1] 版本、META 与源→生成物同步');
eq(ASSET_ID, 'bridge_combat', '生成物 ASSET_ID');
eq(VERSION, 'v1.3', '生成物 VERSION = v1.3');
ok(/^version\s*:\s*v1\.3\s*$/m.test(src), '源文件 META version = v1.3');
const meta = src.split('<<<END_META>>>')[0];
ok(/changelog\s*:/.test(meta) && meta.includes('v1.3') && meta.includes('物品技能生成协议'), 'META changelog 记录 v1.3 与五元素协议');
ok(!src.startsWith('\uFEFF') && !genRaw.startsWith('\uFEFF'), '源与生成物均为 UTF-8 无 BOM');
ok(genRaw.includes('// Source: prompts/source/bridge_combat.txt  (v1.3)'), '生成物顶注标明 v1.3');
const m = src.match(/<<<PROMPT>>>\r?\n([\s\S]*?)\r?\n<<<PROMPT_END>>>/);
ok(!!m, 'source 里有 PROMPT 注入段');
eq(m[1].replace(/\r\n/g, '\n'), PROMPT, '生成物 PROMPT 与 source 逐字一致（改源后须跑 node tools/build_prompts.mjs）');
ok(FULL.startsWith('<<<PROMPT>>>') && !FULL.includes('<<<META>>>'), 'FULL 已剥离 META');
eq(buildCombatBridgePrompt(), PROMPT.trim(), 'buildCombatBridgePrompt() 返回生成物 PROMPT');

/* ============================ [2] 原有约束保留 ============================ */
console.log('[2] 原有硬约束仍在');
for (const k of [
    '<Combat_Bridge>', '<战斗数据与结果>', '<action_info>', '数值归属', '纯净叙事', '交手前停笔',
    '最多 9 名敌人', '上限 4 个', 'appearance', 'short / long / pony', 'sword / staff / none',
    '半角英文引号与冒号', '键名区分大小写', '状态栏里已有的同伴【不要】写进 friends',
    '不得在正文其他位置提及、解释或复述该信号', '不要只写名字和等级',
]) ok(has(k), '保留：' + k);

/* ============================ [3] 新协议要求与旧口径清退 ============================ */
console.log('[3] 五元素新协议要求写入，旧口径样例清退');
for (const k of [
    '物品技能生成协议·元素组合完整版', '五元素', '火 / 风 / 土 / 水 / 冥',
    '名称、品质、类型、标签、效果、元素、描述', '普通 / 优良 / 稀有 / 史诗 / 传说 / 神话',
    '普通 1 槽/Ⅰ', '神话 6 槽/Ⅵ', '力量→火、敏捷→风、体质→土、智力→水、精神→冥',
    '［攻击：N MP］', '［攻击：N SP］', '［动作：N MP］', '［动作：N SP］',
    '核心功能：伤害', '威力：N', '基础倍率段', '物理 / 灼热 / 冰冷 / 锐风 / 磐岩 / 幽冥',
    '基础词条', '预攻', '援护', '迅捷', '招架', '等级Ⅰ–Ⅵ',
    '［攻击：N］', '［防御：N］', '［HP：+N］', '［X检定：+N］', '徽记：名称',
    '位置', '数量', '绝对值', '饰品检定加值',
    '普通  1     5–25', '神话  6     1400–2500', '5000–12000',
]) ok(has(k), '新协议要点：' + k);
ok(PROMPT.includes('不得写旧版') && PROMPT.includes('61 条词缀'), '明确不得写旧版 61 条词缀');
ok(!/可以继续用旧词缀|继续沿用旧词缀|旧词缀(?:仍|也)可/.test(PROMPT), '没有给旧词缀留口子');
for (const old of ['［命中时］', '［常驻］', '附加1级额外固定伤害', '"攻击: 20 MP"', '恢复 50 点生命', '断骨突刺', '锈骨刀', '获得2级坚固']) {
    ok(!has(old), '旧 v1.2 样例/旧效果句不再出现：' + old);
}

/* ============================ [4] 示例 JSON 静态校验 ============================ */
console.log('[4] 提示词示例：合法 JSON 且符合协议结构');
const sig = PROMPT.match(/<!--\s*BATTLE_SIGNAL:\s*(\{[\s\S]*?\})\s*-->/);
ok(!!sig, '提示词里有可复制的 BATTLE_SIGNAL 示例');
let json = null;
try { json = JSON.parse(sig[1]); } catch (e) { assert.fail('示例不是合法 JSON：' + e.message); }
ok(Array.isArray(json.foes) && json.foes.length === 1, '示例含 foes 数组（1 名敌人）');
const foe = json.foes[0];
ok(foe.name && foe.level === 5 && foe.count === 1, '单位保留 name / level / count');
ok(foe['属性'] && foe['资源'] && Array.isArray(foe['技能']) && Array.isArray(foe['装备']) && Array.isArray(foe['道具']),
    '单位带属性/资源/技能/装备/道具');
ok(foe.appearance && foe.appearance.type === 'skeleton' && foe.appearance.weapon === 'sword', '示例保留 appearance');

const ATTRS = ['力量', '敏捷', '体质', '智力', '精神'];
const ELEMENT_KEYS = new Set(['火', '风', '土', '水', '冥']);
const FIXED = ['名称', '品质', '类型', '标签', '效果', '元素', '描述'];
function checkCarrierFields(obj, label) {
    for (const k of FIXED) ok(Object.prototype.hasOwnProperty.call(obj, k), `${label} 有固定字段「${k}」`);
    ok(Array.isArray(obj['标签']) && Array.isArray(obj['效果']), `${label} 标签/效果为数组`);
    ok(RARITY_SLOTS[obj['品质']] != null, `${label} 品质在六档之内（${obj['品质']}）`);
    const els = parseElements(obj['元素']);
    eq(els.length, RARITY_SLOTS[obj['品质']], `${label} 元素个数 = 品质槽位`);
    ok(els.every(e => e.level <= RARITY_SLOTS[obj['品质']]), `${label} 单元素等级 ≤ 品质上限`);
    ok(els.every(e => ELEMENT_KEYS.has(e.key)), `${label} 元素只用 火/风/土/水/冥`);
    ok(!(els.length >= 5 && new Set(els.map(e => e.key)).size === 1), `${label} 不是五/六连纯元素`);
    const attr = obj['标签'].find(t => ATTRS.includes(t));
    ok(!!attr, `${label} 标签含关联属性（${attr}）`);
    eq(els[0].key, ATTRIBUTE_TO_ELEMENT[attr], `${label} 首元素对应关联属性`);
    return els;
}

const [atkJson, actJson, passiveJson] = foe['技能'];
const atkEls = checkCarrierFields(atkJson, '攻击技能');
eq(atkJson['类型'], '主动', '攻击技能 类型=主动');
ok(/^［攻击：\d+ (MP|SP)］$/.test(atkJson['消耗']), '攻击技能消耗为新协议 ［攻击：N MP/SP］（' + atkJson['消耗'] + '）');
ok(atkJson['标签'].includes('核心功能：伤害'), '攻击技能标签含 核心功能：伤害');
const powerTag = atkJson['标签'].find(t => /^威力：\d+$/.test(t));
ok(!!powerTag, '攻击技能标签含 威力：N（' + powerTag + '）');
const targetTag = atkJson['标签'].find(t => ['单体敌方', '2名敌方', '3名敌方', '全体敌方'].includes(t));
ok(!!targetTag, '攻击技能目标为敌方目标（' + targetTag + '）');
ok(/^对［(单体敌方|2名敌方|3名敌方|全体敌方)］造成［\d+%(物理|灼热|冰冷|锐风|磐岩|幽冥)伤害］$/.test(atkJson['效果'][0]),
    '攻击技能效果首行为基础倍率段', atkJson['效果']);
ok(atkJson['效果'][0].includes('［' + targetTag + '］'), '基础倍率段目标与标签一致');
eq(atkJson['效果'].length, 1, '示例攻击技能只有一行基础倍率段');

const actEls = checkCarrierFields(actJson, '动作技能');
eq(actJson['类型'], '主动', '动作技能 类型=主动');
ok(/^［动作：\d+ (MP|SP)］$/.test(actJson['消耗']), '动作技能消耗为新协议 ［动作：N MP/SP］（' + actJson['消耗'] + '）');
ok(!actJson['标签'].some(t => /^威力/.test(t)), '动作技能不写威力');
ok(actJson['标签'].includes('核心功能：增益'), '动作技能核心功能非伤害');
const affix = actJson['效果'][0].match(/^基础词条：［([ⅠⅡⅢⅣⅤⅥ])(预攻|援护|治疗|迅捷|招架)］$/);
ok(!!affix && actJson['效果'].length === 1, '动作技能效果只有一条基础词条（' + actJson['效果'][0] + '）');
ok('ⅠⅡⅢⅣⅤⅥ'.indexOf(affix[1]) + 1 <= RARITY_SLOTS[actJson['品质']], '基础词条等级不超过载体品质（仅示例自检）');

checkCarrierFields(passiveJson, '被动技能');
eq(passiveJson['类型'], '被动', '被动技能 类型=被动');
ok(passiveJson['标签'].includes('自身') && !passiveJson['标签'].some(t => /核心功能|威力/.test(t)), '被动技能标签只有关联属性与自身');
ok(!Object.prototype.hasOwnProperty.call(passiveJson, '消耗'), '被动技能不写消耗');
eq(passiveJson['效果'], [], '被动技能效果为空数组（只写元素/描述）');

const [weaponJson, armorJson] = foe['装备'];
const weaponEls = checkCarrierFields(weaponJson, '武器');
eq(weaponJson['类型'], '单手剑', '武器类型写法杖具体形态');
eq(weaponJson['标签'], [weaponJson['标签'][0]], '武器标签只写关联属性（无旧攻击词条）');
ok(/^［攻击：\d+］$/.test(weaponJson['效果'][0]) && weaponJson['效果'].length === 1, '武器效果行只写 ［攻击：N］（' + weaponJson['效果'][0] + '）');
const armorEls = checkCarrierFields(armorJson, '防具');
eq(armorJson['类型'], '重甲', '防具类型写具体形态');
ok(/^［防御：\d+］［(HP|MP|SP)：\+\d+］$/.test(armorJson['效果'][0]) || /^［防御：\d+］$/.test(armorJson['效果'][0]),
    '防具效果行只写 ［防御：N］(+一条 HP/MP/SP)（' + armorJson['效果'][0] + '）');
ok(weaponJson['位置'] && armorJson['位置'], '装备对象保留「位置」');

const [itemJson] = foe['道具'];
const itemEls = checkCarrierFields(itemJson, '消耗品');
eq(itemJson['类型'], '消耗品', '道具 类型=消耗品');
ok(Number.isInteger(itemJson['数量']) && itemJson['数量'] >= 1, '道具对象保留正整数「数量」');
ok(itemJson['标签'].includes('核心功能：伤害'), '消耗品标签含核心功能');
ok(/^对［(单体敌方|2名敌方|3名敌方|全体敌方)］造成［\d+点(物理|灼热|冰冷|锐风|磐岩|幽冥)伤害］$/.test(itemJson['效果'][0]),
    '消耗品效果写绝对值伤害行（' + itemJson['效果'][0] + '）');
ok(!Object.prototype.hasOwnProperty.call(itemJson, '消耗'), '消耗品不写消耗');

// 示例数值落在权威协议第 5 节的区间内（只校验用到的两档；协议改了要同步提示词与这里）
const RANGES = { 稀有: { 攻防: [120, 180], 威力: [250, 600], 消耗: [200, 1000] }, 优良: { 攻防: [45, 85], 威力: [120, 200], 消耗: [50, 500], 装备HP: [300, 400], 消耗品伤害: [120, 300] } };
const within = (v, [lo, hi]) => v >= lo && v <= hi;
ok(within(Number(weaponJson['效果'][0].match(/\d+/)[0]), RANGES.稀有.攻防), '示例武器攻击在稀有区间 120–180');
ok(within(Number(armorJson['效果'][0].match(/防御：(\d+)/)[1]), RANGES.优良.攻防), '示例防具防御在优良区间 45–85');
ok(within(Number(armorJson['效果'][0].match(/HP：\+(\d+)/)[1]), RANGES.优良.装备HP), '示例防具 HP+ 在优良区间 300–400');
ok(within(Number(powerTag.match(/\d+/)[0]), RANGES.稀有.威力), '示例技能威力在稀有区间 250–600');
ok(within(Number(atkJson['消耗'].match(/\d+/)[0]), RANGES.稀有.消耗), '示例攻击技能消耗在稀有区间 200–1000');
ok(within(Number(actJson['消耗'].match(/\d+/)[0]), RANGES.优良.消耗), '示例动作技能消耗在优良区间 50–500');
ok(within(Number(itemJson['效果'][0].match(/［(\d+)点/)[1]), RANGES.优良.消耗品伤害), '示例消耗品伤害在优良区间 120–300');
ok(atkEls.length === 3 && actEls.length === 2 && weaponEls.length === 3 && armorEls.length === 2 && itemEls.length === 2, '各载体元素槽位 3/2/3/2/2 与品质吻合');

/* ============================ [5] 示例走真实解析链 ============================ */
console.log('[5] 示例走真实解析链（battle_signal / element_protocol_parse / item-keeper / combat-v7）');
for (const s of foe['技能']) {
    const r = adaptElementSkill(s);
    ok(r.recognized && r.ok && r.status === 'ok', `element_protocol_parse 识别示例技能「${s['名称']}」（${r.ok ? r.card.kind : r.code + ' ' + r.message}）`);
}

const sigText = '<!-- BATTLE_SIGNAL: ' + JSON.stringify(json) + ' -->';
const parsed = parseBattleSignal(sigText);
ok(parsed.ok, 'parseBattleSignal 解析示例成功', parsed.errors);
eq(parsed.errors, [], '无解析错误');
eq(parsed.warnings, [], '无警告（数量/字段均在规则内）');
eq(parsed.enemies.length, 1, '展开后 1 名敌人');
const e = parsed.enemies[0];
eq(e.name, '霜骸守卫', '单位名字');
eq(e.level, 5, '等级保留');
eq(e.attrs, { str: 5, agi: 4, con: 5, int: 3, spi: 3 }, '五维属性读入');
eq(e.hp, { cur: 1200, max: 1200 }, 'HP 读入');
eq(e.mp, { cur: 500, max: 500 }, 'MP 读入');
eq(e.sp, { cur: 700, max: 700 }, 'SP 读入');
eq(e.atk, 160, '武器效果行 ［攻击：160］ 进入单位攻击（不落回旧标签/品质原型）');
eq(e.def, 60, '防具效果行 ［防御：60］ 进入单位防御');
eq(e.appearance, { type: 'skeleton', hair: 'c0d2eb', coat: '5073bf', style: 'short', weapon: 'sword' }, 'appearance 结构化归一');

eq(e.skills.map(s => s.name), ['断骨寒斩', '枯骨战号', '霜骨护体'], '三条技能都进入单位（未因格式被丢）');
eq(e.skills.map(s => s.kind), ['atk', 'act', 'passive'], '技能类型识别为 atk / act / passive');
eq(e.skills[0].power, 360, '攻击技能威力 360');
eq(e.skills[0].cost, { mp: 0, sp: 200 }, '攻击技能消耗 SP 200');
eq(e.skills[0].target, '单体敌方', '攻击技能目标');
eq(e.skills[0].coreFunction, '伤害', '攻击技能核心功能');
eq(e.skills[0].attribute, '敏捷', '攻击技能关联属性');
eq(e.skills[0].baseMultiplierText, '对［单体敌方］造成［100%锐风伤害］', '基础倍率段保留');
eq(e.skills[1].cost, { mp: 120, sp: 0 }, '动作技能消耗 MP 120');
eq(e.skills[1].target, '自身', '动作技能目标');
eq(e.skills[1].attribute, '精神', '动作技能关联属性');
eq(e.skills[1].basicAffix, '［Ⅱ预攻］', '动作技能基础词条保留');
eq(e.skills[1].power, undefined, '动作技能无威力');
eq(e.skills[2].passive, true, '被动技能标记');
eq(e.skills[2].target, '自身', '被动技能目标');
ok(e.skills.every(s => s.protocol === 'element-2026-12-20'), '三条技能都带新协议标记');

const raw = (x, k) => (x && x[k] !== undefined ? x[k] : (x && x.fields ? x.fields[k] : undefined));
eq(e.equipment.length, 2, '两件装备都保留');
eq(e.equipment.map(x => raw(x, '名称') ?? x.name), ['霜纹骨刀', '冻土骨甲'], '装备名称');
eq(e.equipment.map(x => raw(x, '位置')), ['右手', '躯干'], '装备位置保留');
eq(e.equipment.map(x => raw(x, '类型') ?? x.type), ['单手剑', '重甲'], '装备类型保留');
eq(e.equipment.map(x => raw(x, '效果') || x.effectText), [['［攻击：160］'], ['［防御：60］［HP：+320］']], '装备效果行保留（基础数值）');
eq(e.equipment.map(x => raw(x, '品质') ?? x.quality), ['稀有', '优良'], '装备品质保留');
eq(e.equipment.map(x => String(raw(x, '元素') ?? x.elements)), ['Ⅲ风 Ⅲ水 Ⅱ风', 'Ⅱ土 Ⅰ土'], '装备元素行保留');

eq(e.items.length, 1, '道具转成 1 张战斗物品卡');
eq(e.items[0].name, '霜爆瓶', '道具名称');
eq(e.items[0].absoluteDamage, 220, '消耗品绝对伤害 220');
eq(e.items[0].dmgType, '冰冷', '消耗品伤害类型');
eq(e.items[0].target, '2名敌方', '消耗品目标');
eq(e.items[0].uses, 2, '消耗品数量 2');
eq(e.items[0].quality, '优良', '消耗品品质');
eq(e.items[0].elements, 'Ⅱ水 Ⅱ水', '消耗品元素带进卡');

const f = createFighter({ ...e, side: 'enemy' });
eq([f.atk, f.def], [160, 60], 'createFighter 后攻防仍为装备效果行数值 160 / 60');
const cards = cardsOf(f);
const atkCard = cards.find(c => c.name === '断骨寒斩');
ok(!!atkCard && atkCard.kind === 'atk', '攻击技能进入卡池');
ok(!!(atkCard.resolvedEffect && atkCard.resolvedEffect.valid), '攻击技能元素组合解析成功', atkCard.resolvedEffect);
eq(atkCard.resolvedEffect.effectId, 'element.风风水.3', '攻击技能走 3 元素组合（风风水）');
eq(atkCard.resolvedEffect.carrier, 'attack', '攻击技能载体');
eq(atkCard.cost, { mp: 0, sp: 200 }, '卡池攻击技能消耗 SP 200');
eq(atkCard.power, 360, '卡池攻击技能威力 360');
ok(atkCard.lex.length === 0, '新协议技能不叠旧词缀');

const actCard = cards.find(c => c.name === '枯骨战号');
ok(!!actCard && actCard.kind === 'act', '动作技能进入卡池');
ok(!!(actCard.resolvedEffect && actCard.resolvedEffect.valid), '动作技能元素组合解析成功', actCard.resolvedEffect);
eq(actCard.resolvedEffect.effectId, 'element.冥冥.2', '动作技能走 2 元素组合（冥冥）');
ok(actCard.basicAffix && !actCard.basicAffix.error, '动作基础词条被引擎识别', actCard.basicAffix);
eq([actCard.basicAffix.name, actCard.basicAffix.lv, actCard.basicAffix.value], ['预攻', 2, 12], '基础词条 Ⅱ预攻 → 预攻 Lv2 = 12');

const itemCard = cards.find(c => c.name === '霜爆瓶');
ok(!!itemCard, '消耗品进入卡池');
eq(itemCard.absoluteDamage, 220, '卡池消耗品绝对伤害 220');
ok(!!(itemCard.resolvedEffect && itemCard.resolvedEffect.valid), '消耗品元素组合解析成功', itemCard.resolvedEffect);
eq(itemCard.resolvedEffect.effectId, 'element.水水.2', '消耗品走 2 元素组合（水水）');
eq(itemCard.resolvedEffect.carrier, 'consumable', '消耗品载体');

eq(f.passiveSkills.map(s => s.name), ['霜骨护体'], '被动技能进入被动槽（不占手牌）');
ok(!!(f.passiveSkills[0].resolvedEffect && f.passiveSkills[0].resolvedEffect.valid), '被动技能元素组合解析成功', f.passiveSkills[0].resolvedEffect);
eq(f.passiveSkills[0].resolvedEffect.effectId, 'element.土土.2', '被动技能走 2 元素组合（土土）');

eq(f.equip.length, 2, '两件装备进入持有者装备区');
ok(f.equip.every(x => x.resolvedEffect && x.resolvedEffect.valid), '两件装备的元素组合都解析成功', f.equip.map(x => x.resolvedEffect));
eq(f.equip.map(x => x.resolvedEffect.carrier), ['weapon', 'armor'], '装备载体识别为 weapon / armor');
eq(f.equip.map(x => x.resolvedEffect.effectId), ['element.风风水.3', 'element.土土.2'], '装备按元素行生成组合（风风水 / 土土）');

console.log(`\n战斗桥接提示词 v1.3：${pass} 项断言全部通过`);
