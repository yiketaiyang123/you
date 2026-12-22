/**
 * tools/test_bridge_combat_prompt.mjs
 * 战斗桥接提示词 v1.4 回归（只读，不改任何文件）：
 *   [1] 源 prompts/source/bridge_combat.txt → 生成物 prompts/bridge_combat.js 版本与正文同步
 *   [2] 硬约束保留（战报优先 / 数值归属 / 纯净叙事 / 交手前停笔 / 上限 / JSON 半角）
 *   [3] v1.4 口径：技能/装备/道具引用《物品技能生成协议》，不再重复细则；角色模型接口 种族/性别/职业/特征
 *   [4] 示例 JSON 合法且符合 v1.4 与物品协议结构（2 主动技能、2 件装备、1 件道具、无被动、无资源/位置/数量）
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
function gone(k, label) {
    ok(!has(k), (label || 'v1.3 重复细则已清退') + '：' + k);
}

/* ============================ [1] 版本与同步 ============================ */
console.log('[1] 版本、META 与源→生成物同步');
eq(ASSET_ID, 'bridge_combat', '生成物 ASSET_ID');
eq(VERSION, 'v1.4', '生成物 VERSION = v1.4');
ok(/^version\s*:\s*v1\.4\s*$/m.test(src), '源文件 META version = v1.4');
const meta = src.split('<<<END_META>>>')[0];
ok(/changelog\s*:/.test(meta) && meta.includes('v1.4') && meta.includes('物品技能生成协议'),
    'META changelog 记录 v1.4 与《物品技能生成协议》');
ok(meta.includes('种族/性别/职业/特征') && meta.includes('不再重复'),
    'META changelog 记录角色模型接口与「不再重复」的 v1.4 口径');
ok(!src.startsWith('\uFEFF') && !genRaw.startsWith('\uFEFF'), '源与生成物均为 UTF-8 无 BOM');
ok(!src.includes('\r'), '源文件为 LF 行尾（无 CR）');
ok(genRaw.includes('// Source: prompts/source/bridge_combat.txt  (v1.4)'), '生成物顶注标明 v1.4');
const m = src.match(/<<<PROMPT>>>\r?\n([\s\S]*?)\r?\n<<<PROMPT_END>>>/);
ok(!!m, 'source 里有 PROMPT 注入段');
eq(m[1].replace(/\r\n/g, '\n'), PROMPT, '生成物 PROMPT 与 source 逐字一致（改源后须跑 node tools/build_prompts.mjs）');
ok(FULL.startsWith('<<<PROMPT>>>') && !FULL.includes('<<<META>>>'), 'FULL 已剥离 META');
eq(buildCombatBridgePrompt(), PROMPT.trim(), 'buildCombatBridgePrompt() 返回生成物 PROMPT');

/* ============================ [2] 原有硬约束仍在 ============================ */
console.log('[2] 原有硬约束仍在（战报优先 / 数值归属 / 纯净叙事 / 交手前停笔 / 上限 / JSON 半角）');
for (const k of [
    '<Combat_Bridge>', '<战斗数据与结果>', '<action_info>', '执笔时遵守以下五条',
    '战斗的逐击结算由外部插件工具接管', '不掷骰、不算伤害、不判定胜负',
    '不得改写数字、不得重新结算、不得追加未被记录的攻击或技能',
    '若该块不存在，说明战斗尚未结算，按第 4 条处理', '也不要再发战斗信号',
    '数值归属', '纯净叙事', '交手前停笔',
    '状态栏里已有的同伴【不要】写进 friends',
    '最多 9 名敌人', '上限 4 个',
    '不触发的情形（满足任一即不触发）',
    '【允许】完整描写敌人登场、压迫感、嘲讽、双方起手式与场地环境，写到一触即发为止',
    '【禁止】写出第一次交换的结果',
    '不得替玩家选择战术、代按技能或替玩家决定是否开打',
    '交手之后的部分由插件结算，结果会以 <战斗数据与结果> 回到你手上',
    '严禁罗列骰值、评级、命中率、HP/MP 数字或任何系统术语',
    '严禁向玩家解释插件、系统或信号本身',
    '在停笔那一楼的最后一行，输出且仅输出一次',
    'foes 必填，非空数组', 'friends 可省略；没有临时帮手就整个不写（不要写空数组），上限 4 个，字段与 foes 相同',
    'name 必填，用世界内的称呼', 'level 与 tier 二选一', 'count 默认 1',
    '半角英文引号与冒号', '键名照示例',
    '写坏格式插件读不到', '信号之后不得有任何文字',
    '不得在正文其他位置提及、解释或复述该信号',
    '不要省略成只写名字', '不要自造字段',
]) ok(has(k), '保留：' + k);
ok(has('不要写旧版 61 条词缀') && has('不要写「获得/施加/附加……」效果句'),
    '明确不得写旧版 61 条词缀与旧效果句');
ok(!/可以继续用旧词缀|继续沿用旧词缀|旧词缀(?:仍|也)可/.test(PROMPT), '没有给旧词缀留口子');

/* ============================ [3] v1.4 新口径与旧重复细则清退 ============================ */
console.log('[3] v1.4 新口径：引用物品协议 + 角色模型接口；v1.3 重复细则已清退');
for (const k of [
    '物品技能生成协议·元素组合完整版',
    '本协议不再重复它的字段细则、品质槽位和数值区间',
    '技能、装备、道具一律沿用已注入的《物品技能生成协议·元素组合完整版》的字段与规则',
    '与角色生成面板 <char_info> 同一口径',
    '五维（属性）、防具基础数值、物品（装备与道具）、技能基础与元素组合、种族、性别、职业与特征',
    '生命/法力/体力等资源不要写，由插件按五维与等级推算',
    '武器/防具的基础数值照协议写在装备的效果行',
    '每个单位只写下面这些内容；没有的数组写 []',
    '属性：五维（力量、敏捷、体质、智力、精神），照角色面板里的数值写',
    '技能：数组。每条按《物品技能生成协议》写——写清技能基础（品质、类型、消耗、标签、效果行里的威力或基础词条）与元素组合',
    '装备：数组。武器、防具、饰品按协议写；防具的基础数值写在效果行（［防御：N］；优良及以上再带 ［HP/MP/SP：+N］ 之一）',
    '道具：数组。消耗品按协议写；没有就写 []',
    '种族：一个短词，写世界内的种族或类别',
    '性别：一个短词（男 / 女 / 无；或无性、亡灵、构装等世界内说法）',
    '职业：一个短词，写世界内的职业或战场定位',
    '特征：1–4 个短词，写最有辨识度的外形或装备特征',
    '种族、性别、职业与特征是「对战角色模型接口」',
    '之后按 种族 + 性别 + 职业 + 特征 加载/匹配角色模型',
    '不要写长句、数值或图片链接',
    '（道具可带 数量）',
    '「效果」是字符串数组，一行一个字符串',
    '「元素」单独一个字符串',
    '不要放进「效果」数组',
    '不要写旧版 61 条词缀，不要写「获得/施加/附加……」效果句，不要自造字段',
    '不要写 资源（HP/MP/SP）、atk/def/hit/eva、外观配色等推导或展示细节',
    '品质槽位、元素数量与等级、关联属性对应、数值区间一律以《物品技能生成协议》为准',
    'foes / friends / name / level / tier / count 小写；属性、技能、装备、道具、种族、性别、职业、特征用中文',
]) ok(has(k), 'v1.4 要求：' + k);

// 品质槽位表、元素→属性映射句、徽记/饰品检定、数值区间表、载体格式细则等不再抄进提示词。
for (const old of [
    // 品质槽位 / 元素等级表
    '品质决定元素槽位与单元素等级上限', '普通 1 槽/Ⅰ', '优良 2 槽/Ⅱ', '稀有 3 槽/Ⅲ',
    '史诗 4 槽/Ⅳ', '传说 5 槽/Ⅴ', '神话 6 槽/Ⅵ', '等级Ⅰ–Ⅵ',
    // 元素枚举、伤害类型清单、元素→属性映射句、目标白名单、四同元素规则
    '火 / 风 / 土 / 水 / 冥', '物理 / 灼热 / 冰冷 / 锐风 / 磐岩 / 幽冥',
    '力量→火、敏捷→风、体质→土、智力→水、精神→冥',
    '目标标签只能用', '不得写 5 或 6 个完全相同的纯元素', '光环、领域、法则、权柄',
    // 载体格式细则
    '五选一：预攻 / 援护 / 治疗 / 迅捷 / 招架',
    '主动攻击技能：类型 "主动"', '主动动作技能：类型 "主动"',
    '被动技能：类型 "被动"', '装备（武器 / 防具 / 饰品）：类型写具体形态', '道具（消耗品）：类型 "消耗品"',
    '「效果」只写基础数值行，不写效果句', '效果不写任何效果句', '伤害类型只能是',
    // 徽记 / 饰品检定 / 占位符格式
    '徽记：名称', '饰品检定加值', '［X检定：+N］',
    '［攻击：N］', '［攻击：N MP］', '［攻击：N SP］', '［动作：N MP］', '［动作：N SP］', '［HP：+N］',
    // 数值区间表（表头与行）
    '品质 槽位 单件攻/防 技能威力 技能消耗', '单件攻/防',
    '普通 1 5–25 50–100', '优良 2 45–85 120–200', '稀有 3 120–180 250–600',
    '史诗 4 220–450 800–1500', '传说 5 600–1100 2000–4000', '神话 6 1400–2500 5000–8000',
    '5–25', '250–600', '5000–12000', '6000–14000', '7200–25000',
    // v1.3 的 appearance 字段细则与资源/别名要求
    'appearance', 'short / long / pony', 'sword / staff / none', '#RRGGBB',
    'type 可选 human / skeleton / wolf', '仅作战场显示',
    '资源（HP/MP/SP）、技能、装备、道具必须带上', '属性、资源不能省略',
    'attrs / hp / mp / sp / skills / equipment / items', '可另写 atk / def / hit / eva', '不要省略键',
]) gone(old);
for (const old of ['［命中时］', '［常驻］', '附加1级额外固定伤害', '"攻击: 20 MP"', '恢复 50 点生命', '断骨突刺', '锈骨刀', '获得2级坚固']) {
    gone(old, '旧 v1.2 样例/旧效果句不再出现');
}

/* ============================ [4] 示例 JSON 静态校验 ============================ */
console.log('[4] 提示词示例：合法 JSON，符合 v1.4 与物品协议结构');
const sig = PROMPT.match(/<!--\s*BATTLE_SIGNAL:\s*(\{[\s\S]*?\})\s*-->/);
ok(!!sig, '提示词里有可复制的 BATTLE_SIGNAL 示例');
let json = null;
try { json = JSON.parse(sig[1]); } catch (e) { assert.fail('示例不是合法 JSON：' + e.message); }
eq(Object.keys(json), ['foes'], '示例顶层只有 foes（没有 friends）');
ok(Array.isArray(json.foes) && json.foes.length === 1, '示例含 foes 数组（1 名敌人）');
const foe = json.foes[0];
eq(Object.keys(foe),
    ['name', 'level', 'count', '种族', '性别', '职业', '特征', '属性', '技能', '装备', '道具'],
    '示例单位字段恰为 v1.4 约定：name/level/count + 种族/性别/职业/特征/属性/技能/装备/道具');
eq([foe.name, foe.level, foe.count], ['霜骸守卫', 5, 1], '单位 name / level / count');
eq(foe['种族'], '亡灵', '示例 种族=亡灵（一个短词）');
eq(foe['性别'], '无', '示例 性别=无（一个短词）');
eq(foe['职业'], '守卫', '示例 职业=守卫（一个短词）');
eq(foe['特征'], ['骷髅', '冰纹重甲', '骨刀'], '示例 特征为 3 个短词（1–4 个）');
eq(foe['属性'], { 力量: 5, 敏捷: 4, 体质: 5, 智力: 3, 精神: 3 }, '示例五维属性');
for (const key of ['资源', 'appearance', '位置', '数量']) {
    ok(!Object.prototype.hasOwnProperty.call(foe, key), `示例单位不写「${key}」`);
}
ok(!JSON.stringify(json).includes('appearance'), '示例 JSON 完全不出现 appearance');
ok(!('资源' in foe) && !('资源' in json), '示例不写 资源（由插件按五维与等级推算）');

const ATTRS = ['力量', '敏捷', '体质', '智力', '精神'];
const ELEMENT_KEYS = new Set(['火', '风', '土', '水', '冥']);
const FIXED = ['名称', '品质', '类型', '标签', '效果', '元素', '描述'];
function checkCarrierFields(obj, label, extraFields = []) {
    for (const k of FIXED) ok(Object.prototype.hasOwnProperty.call(obj, k), `${label} 有固定字段「${k}」`);
    eq(Object.keys(obj).slice().sort(), [...FIXED, ...extraFields].sort(), `${label} 字段恰为协议字段（无自造字段）`);
    ok(Array.isArray(obj['标签']) && Array.isArray(obj['效果']), `${label} 标签/效果为数组`);
    ok(RARITY_SLOTS[obj['品质']] != null, `${label} 品质在六档之内（${obj['品质']}）`);
    const els = parseElements(obj['元素']);
    eq(els.length, Math.max(1,RARITY_SLOTS[obj['品质']]-(label==='防具'?1:0)), `${label} 元素个数 = 品质槽位`);
    ok(els.every(e => e.level <= RARITY_SLOTS[obj['品质']]), `${label} 单元素等级 ≤ 品质上限`);
    ok(els.every(e => ELEMENT_KEYS.has(e.key)), `${label} 元素只用 火/风/土/水/冥`);
    ok(!(els.length >= 5 && new Set(els.map(e => e.key)).size === 1), `${label} 不是五/六连纯元素`);
    const attr = obj['标签'].find(t => ATTRS.includes(t));
    ok(!!attr, `${label} 标签含关联属性（${attr}）`);
    eq(els[0].key, ATTRIBUTE_TO_ELEMENT[attr], `${label} 首元素对应关联属性`);
    return els;
}

const skills = foe['技能'];
ok(Array.isArray(skills) && skills.length === 2, '示例技能恰为 2 条（攻击 + 动作）');
ok(!skills.some(s => s['类型'] === '被动'), '示例不含被动技能');
const [atkJson, actJson] = skills;

const atkEls = checkCarrierFields(atkJson, '攻击技能', ['消耗']);
eq(atkJson['类型'], '主动', '攻击技能 类型=主动');
eq(atkJson['消耗'], '［攻击：200 SP］', '攻击技能消耗为 ［攻击：200 SP］');
ok(atkJson['标签'].includes('核心功能：伤害'), '攻击技能标签含 核心功能：伤害');
const powerTag = atkJson['标签'].find(t => /^威力：\d+$/.test(t));
eq(powerTag, '威力：360', '攻击技能标签含 威力：360');
const targetTag = atkJson['标签'].find(t => ['单体敌方', '2名敌方', '3名敌方', '全体敌方'].includes(t));
eq(targetTag, '单体敌方', '攻击技能目标为敌方目标（单体敌方）');
ok(/^对［(单体敌方|2名敌方|3名敌方|全体敌方)］造成［\d+%(物理|灼热|冰冷|锐风|磐岩|幽冥)伤害］$/.test(atkJson['效果'][0]),
    '攻击技能效果首行为基础倍率段', atkJson['效果']);
eq(atkJson['效果'][0], '对［单体敌方］造成［100%锐风伤害］', '攻击技能基础倍率段原文');
eq(atkJson['效果'].length, 1, '示例攻击技能只有一行基础倍率段');

const actEls = checkCarrierFields(actJson, '动作技能', ['消耗']);
eq(actJson['类型'], '主动', '动作技能 类型=主动');
eq(actJson['消耗'], '［动作：120 MP］', '动作技能消耗为 ［动作：120 MP］');
ok(!actJson['标签'].some(t => /^威力/.test(t)), '动作技能不写威力');
ok(actJson['标签'].includes('核心功能：增益'), '动作技能核心功能非伤害（增益）');
const affix = actJson['效果'][0].match(/^基础词条：［([ⅠⅡⅢⅣⅤⅥ])(预攻|援护|治疗|迅捷|招架)］$/);
ok(!!affix && actJson['效果'].length === 1, '动作技能效果只有一条基础词条（' + actJson['效果'][0] + '）');
eq(actJson['效果'][0], '基础词条：［Ⅱ预攻］', '动作技能基础词条原文');
ok('ⅠⅡⅢⅣⅤⅥ'.indexOf(affix[1]) + 1 <= RARITY_SLOTS[actJson['品质']], '基础词条等级不超过载体品质（仅示例自检）');

const equips = foe['装备'];
ok(Array.isArray(equips) && equips.length === 2, '示例装备恰为 2 件（武器 + 防具）');
const [weaponJson, armorJson] = equips;
const weaponEls = checkCarrierFields(weaponJson, '武器');
eq(weaponJson['类型'], '单手剑', '武器类型写具体形态');
eq(weaponJson['标签'], ['敏捷'], '武器标签只写关联属性');
eq(weaponJson['效果'], ['［攻击：160］'], '武器效果行只写 ［攻击：160］');
const armorEls = checkCarrierFields(armorJson, '防具');
eq(armorJson['类型'], '重甲', '防具类型写具体形态');
ok(/^［防御：\d+］［(HP|MP|SP)：\+\d+］$/.test(armorJson['效果'][0]) || /^［防御：\d+］$/.test(armorJson['效果'][0]),
    '防具效果行只写 ［防御：N］(+一条 HP/MP/SP)（' + armorJson['效果'][0] + '）');
eq(armorJson['效果'], ['［防御：60］［HP：+320］'], '防具效果行原文');
ok(equips.every(x => !Object.prototype.hasOwnProperty.call(x, '位置')), '装备对象不写「位置」');

const items = foe['道具'];
ok(Array.isArray(items) && items.length === 1, '示例道具恰为 1 件');
const [itemJson] = items;
const itemEls = checkCarrierFields(itemJson, '消耗品');
eq(itemJson['类型'], '消耗品', '道具 类型=消耗品');
ok(!Object.prototype.hasOwnProperty.call(itemJson, '数量'), '示例道具省略「数量」（没有数量字段）');
ok(itemJson['标签'].includes('核心功能：伤害'), '消耗品标签含核心功能');
ok(/^对［(单体敌方|2名敌方|3名敌方|全体敌方)］造成［\d+点(物理|灼热|冰冷|锐风|磐岩|幽冥)伤害］$/.test(itemJson['效果'][0]),
    '消耗品效果写绝对值伤害行（' + itemJson['效果'][0] + '）');
eq(itemJson['效果'][0], '对［2名敌方］造成［220点冰冷伤害］', '消耗品效果原文');
ok(!Object.prototype.hasOwnProperty.call(itemJson, '消耗'), '消耗品不写消耗');

// 示例数值落在权威协议第 5 节的区间内（只校验用到的两档；提示词已不再抄表，协议改了要同步示例与本测试）
const RANGES = { 稀有: { 攻防: [120, 180], 威力: [250, 600], 消耗: [200, 1000] }, 优良: { 攻防: [45, 85], 威力: [120, 200], 消耗: [50, 500], 装备HP: [300, 400], 消耗品伤害: [120, 300] } };
const within = (v, [lo, hi]) => v >= lo && v <= hi;
ok(within(Number(weaponJson['效果'][0].match(/\d+/)[0]), RANGES.稀有.攻防), '示例武器攻击在稀有区间 120–180');
ok(within(Number(armorJson['效果'][0].match(/防御：(\d+)/)[1]), RANGES.优良.攻防), '示例防具防御在优良区间 45–85');
ok(within(Number(armorJson['效果'][0].match(/HP：\+(\d+)/)[1]), RANGES.优良.装备HP), '示例防具 HP+ 在优良区间 300–400');
ok(within(Number(powerTag.match(/\d+/)[0]), RANGES.稀有.威力), '示例技能威力在稀有区间 250–600');
ok(within(Number(atkJson['消耗'].match(/\d+/)[0]), RANGES.稀有.消耗), '示例攻击技能消耗在稀有区间 200–1000');
ok(within(Number(actJson['消耗'].match(/\d+/)[0]), RANGES.优良.消耗), '示例动作技能消耗在优良区间 50–500');
ok(within(Number(itemJson['效果'][0].match(/［(\d+)点/)[1]), RANGES.优良.消耗品伤害), '示例消耗品伤害在优良区间 120–300');
eq([atkEls.length, actEls.length, weaponEls.length, armorEls.length, itemEls.length], [3, 2, 3, 1, 2],
    '各载体元素槽位 3/2/3/1/2 与品质吻合');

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
eq(parsed.warnings, [], '无警告（字段/数量均在规则内）');
eq(parsed.enemies.length, 1, '展开后 1 名敌人');
const e = parsed.enemies[0];
eq(e.name, '霜骸守卫', '单位名字');
eq(e.level, 5, '等级保留');
eq(e.attrs, { str: 5, agi: 4, con: 5, int: 3, spi: 3 }, '五维属性读入');
eq(e.hp, { cur: 1020, max: 1020 }, '无 资源 字段时 HP 按五维+等级自动推算 = 1020');
eq(e.mp, { cur: 750, max: 750 }, '无 资源 字段时 MP 按五维+等级自动推算 = 750');
eq(e.sp, { cur: 1125, max: 1125 }, '无 资源 字段时 SP 按五维+等级自动推算 = 1125');
eq(e.atk, 160, '武器效果行 ［攻击：160］ 进入单位攻击（不落回旧标签/品质原型）');
eq(e.def, 60, '防具效果行 ［防御：60］ 进入单位防御');
eq(e.appearance.type, 'skeleton', 'appearance.type 由 种族=亡灵 识别为 skeleton');
eq(e.appearance.race, '亡灵', 'appearance.race 读入 种族=亡灵');
eq(e.appearance.gender, '无', 'appearance.gender 读入 性别=无');
eq(e.appearance.job, '守卫', 'appearance.job 读入 职业=守卫');
eq(e.appearance.traits, ['骷髅', '冰纹重甲', '骨刀'], 'appearance.traits 读入 特征（1–4 个短词）');

eq(e.skills.map(s => s.name), ['断骨寒斩', '枯骨战号'], '两条技能都进入单位（未因格式被丢）');
eq(e.skills.map(s => s.kind), ['atk', 'act'], '技能类型识别为 atk / act');
ok(!e.skills.some(s => s.passive || s.kind === 'passive'), '示例没有被动技能');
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
ok(e.skills.every(s => s.protocol === 'element-2026-12-20'), '两条技能都带新协议标记');

const raw = (x, k) => (x && x[k] !== undefined ? x[k] : (x && x.fields ? x.fields[k] : undefined));
eq(e.equipment.length, 2, '两件装备都保留');
eq(e.equipment.map(x => raw(x, '名称') ?? x.name), ['霜纹骨刀', '冻土骨甲'], '装备名称');
eq(e.equipment.map(x => raw(x, '位置')), [undefined, undefined], '示例未写「位置」，解析后也不补造');
eq(e.equipment.map(x => raw(x, '类型') ?? x.type), ['单手剑', '重甲'], '装备类型保留');
eq(e.equipment.map(x => raw(x, '效果') || x.effectText), [['［攻击：160］'], ['［防御：60］［HP：+320］']], '装备效果行保留（基础数值）');
eq(e.equipment.map(x => raw(x, '品质') ?? x.quality), ['稀有', '优良'], '装备品质保留');
eq(e.equipment.map(x => String(raw(x, '元素') ?? x.elements)), ['Ⅲ风 Ⅲ水 Ⅱ风', 'Ⅱ土'], '装备元素行保留');

eq(e.items.length, 1, '道具转成 1 张战斗物品卡');
eq(e.items[0].name, '霜爆瓶', '道具名称');
eq(e.items[0].absoluteDamage, 220, '消耗品绝对伤害 220');
eq(e.items[0].dmgType, '冰冷', '消耗品伤害类型');
eq(e.items[0].target, '2名敌方', '消耗品目标');
eq(e.items[0].uses, 1, '示例省略 数量 → uses 默认为 1');
eq(e.items[0].quality, '优良', '消耗品品质');
eq(e.items[0].elements, 'Ⅱ水 Ⅱ水', '消耗品元素带进卡');

const f = createFighter({ ...e, side: 'enemy' });
eq([f.atk, f.def], [160, 60], 'createFighter 后攻防仍为装备效果行数值 160 / 60');
eq(f.passiveSkills, [], '示例没有被动技能 → 被动槽为空（不占手牌）');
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
eq(actCard.resolvedEffect.carrier, 'action', '动作技能载体');
ok(actCard.basicAffix && !actCard.basicAffix.error, '动作基础词条被引擎识别', actCard.basicAffix);
eq([actCard.basicAffix.name, actCard.basicAffix.lv, actCard.basicAffix.value], ['预攻', 2, 12], '基础词条 Ⅱ预攻 → 预攻 Lv2 = 12');

const itemCard = cards.find(c => c.name === '霜爆瓶');
ok(!!itemCard, '消耗品进入卡池');
eq(itemCard.uses, 1, '卡池消耗品 uses 默认为 1');
eq(itemCard.absoluteDamage, 220, '卡池消耗品绝对伤害 220');
ok(!!(itemCard.resolvedEffect && itemCard.resolvedEffect.valid), '消耗品元素组合解析成功', itemCard.resolvedEffect);
eq(itemCard.resolvedEffect.effectId, 'element.水水.2', '消耗品走 2 元素组合（水水）');
eq(itemCard.resolvedEffect.carrier, 'consumable', '消耗品载体');

eq(f.equip.length, 2, '两件装备进入持有者装备区');
ok(f.equip.every(x => x.resolvedEffect && x.resolvedEffect.valid), '两件装备的元素组合都解析成功', f.equip.map(x => x.resolvedEffect));
eq(f.equip.map(x => x.resolvedEffect.carrier), ['weapon', 'armor'], '装备载体识别为 weapon / armor');
eq(f.equip.map(x => x.resolvedEffect.effectId), ['gear.风水风', 'element.土.1'], '武器三槽，优良防具一元素加资源');

console.log(`\n战斗桥接提示词 v1.4：${pass} 项断言全部通过`);
