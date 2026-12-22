import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ITEM_PROTOCOL, PROTOCOL_VERSION } from '../src/protocols.js';
import { getFixedPack, FIVE_ATTRS, TEMPLATE_NAME } from '../src/rules.js';
import { parseItemProtocol, validateItemProtocol } from '../src/lexicon_parse.js';
import { getItemBridgeInfo, isItemBridgeEnabled } from '../core/item_bridge.js';
import { getCraftBridgeInfo, isCraftBridgeEnabled } from '../core/craft_bridge.js';

let pass = 0, fail = 0;
function ok(c, m, d) {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d))); }
}

console.log('[1] 物品/技能协议（元素组合完整版）');
ok(ITEM_PROTOCOL.startsWith('<物品技能生成协议>'), '协议头正确');
ok(ITEM_PROTOCOL.trimEnd().endsWith('</物品技能生成协议>'), '协议尾标记成对');
ok(ITEM_PROTOCOL.includes('五维只有：力量、敏捷、体质、智力、精神'), '五维固定为命定西幻');
ok(!ITEM_PROTOCOL.includes('｛属性一｝'), '不再有属性占位符');
ok(!ITEM_PROTOCOL.includes('属性名用本世界原词'), '不再要求本世界原词');
ok(ITEM_PROTOCOL.includes('首元素映射：力量→火、敏捷→风、体质→土、智力→水、精神→冥'), '首元素按五维映射');
ok(ITEM_PROTOCOL.includes('元素：Ⅲ风 Ⅲ水 Ⅲ水'), '元素行写法示例');
ok(ITEM_PROTOCOL.includes('所有 2–6 元素组合（共 456 种）'), '456 组合由插件查表解析');
ok(ITEM_PROTOCOL.includes('组合效果从左到右按前缀生成'), '组合按前缀生成规则');
ok(ITEM_PROTOCOL.includes('元素数量严格等于品质槽位'), '元素数量 = 品质槽位');
ok(ITEM_PROTOCOL.includes('单个元素的等级不得高于该载体自己的品质等级'), '单元素等级不超过品质');
ok(ITEM_PROTOCOL.includes('纯元素五连、六连'), '纯元素五/六连限制');
ok(ITEM_PROTOCOL.includes('6.1 动作技能基础词条'), '动作技能基础词条章节');
for (const affix of ['预攻', '援护', '治疗', '迅捷', '招架']) {
    ok(ITEM_PROTOCOL.includes(`［Ⅰ${affix}］`), `动作基础词条：${affix}`);
}
ok(ITEM_PROTOCOL.includes('动作技能必须且只能写一条基础词条'), '动作技能基础词条唯一');
ok(ITEM_PROTOCOL.includes('不写旧版 61 条词缀'), '明确不再使用旧 61 条词缀');
ok(!ITEM_PROTOCOL.includes('词缀等级一律用罗马数字 Ⅰ–Ⅵ 书写'), '不再把旧词缀等级规则当当前口径');
ok(!ITEM_PROTOCOL.includes('每行最多 1 个词缀'), '不再把旧「每行最多 1 个词缀」当当前口径');
ok(!ITEM_PROTOCOL.includes('定向锻造'), '不再要求旧生产技能词缀绑定');
ok(ITEM_PROTOCOL.includes('普通   5–25'), '基础数值区间：普通行');
ok(ITEM_PROTOCOL.includes('神话   1400–2500'), '基础数值区间：神话行');
ok(ITEM_PROTOCOL.includes('5000–12000'), '消耗品伤害区间包含 5000–12000');
ok(ITEM_PROTOCOL.includes('10. 材料') && ITEM_PROTOCOL.includes('11. 半成品') && ITEM_PROTOCOL.includes('12. 生产技能'),
    '材料/半成品/生产技能章节齐全');
ok(ITEM_PROTOCOL.includes('材料不可装备、不可使用、不进入战斗'), '材料不进入战斗');
ok(ITEM_PROTOCOL.includes('13. 禁止事项'), '禁止事项章节');
ok(ITEM_PROTOCOL.includes('15. 输出前自检'), '输出前自检章节');
ok(!ITEM_PROTOCOL.includes('**'), '注入段无残留 ** 粗体标记');
ok(ITEM_PROTOCOL.length > 8000 && ITEM_PROTOCOL.length < 12000, '注入段长度符合完整版（8k–12k 字符）', ITEM_PROTOCOL.length);

console.log('[2] 生产协议（已停止注入）');
ok(!('CRAFT_PROTOCOL' in await import('../src/protocols.js')), '不再导出 CRAFT_PROTOCOL');
ok(getCraftBridgeInfo().hasProtocol === false, '生产协议不再注入');
ok(getCraftBridgeInfo().deprecated === true, '生产协议标记为已停用');
ok(isCraftBridgeEnabled({ modules: { ITEM_CRAFT: true }, takeoverActive: true, craftProtocolActive: true }) === false,
    '旧开关不再让生产协议生效');

console.log('[3] 固定规则与桥接状态');
const pack = getFixedPack();
ok(FIVE_ATTRS.join('/') === '力量/敏捷/体质/智力/精神', '五维顺序固定');
ok(pack.attrs.join('/') === FIVE_ATTRS.join('/'), 'pack.attrs 与五维一致');
ok(pack.attrRoles.str === '力量' && pack.attrRoles.spi === '精神', 'attrRoles 固定');
ok(pack.qualities.length === 6, '六档品质', pack.qualities.map(q => q.name));
ok(TEMPLATE_NAME === '命定西幻', '模板名正确');
ok(PROTOCOL_VERSION === '2026-12-22', '协议版本日期（元素组合完整版）');
ok(getItemBridgeInfo().hasProtocol === true, '物品协议可注入');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: true } }) === false, '没接管时物品协议不生效');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: true }, itemProtocolActive: true }) === false, '只开物品开关但没接管也不生效');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: true }, takeoverActive: true, itemProtocolActive: true }) === true, '接管后物品协议生效');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: false }, takeoverActive: true, itemProtocolActive: true }) === false, '模块关闭时物品协议不生效');

console.log('[4] 旧正文 AI 输出回放（旧卡兼容，不作为当前协议口径）');
const real = fs.readFileSync(new URL('./fixtures/real_ai_item_2026-12-13.txt', import.meta.url), 'utf8');
const grab = (re) => { const m = real.match(re); return m ? m[1].trim() : ''; };
const realItem = {
    '名称': grab(/名称\s*[:：]\s*(.+)/),
    '品质': grab(/品质\s*[:：]\s*(普通|优良|稀有|史诗|传说|神话|唯一)/),
    '类型': grab(/类型\s*[:：]\s*(.+)/),
    '标签': grab(/标签\s*[:：]\s*(.+)/),
    '效果': grab(/效果\s*[:：]\s*([\s\S]*?)(?=\n描述|$)/),
    '描述': grab(/描述\s*[:：]\s*([\s\S]*)/),
};
const realParsed = parseItemProtocol(realItem, null);
const realVal = validateItemProtocol(realItem, null);
ok(realItem['名称'] === '鸦羽长剑', '真实输出能抽出名称');
ok(realParsed.lex.some(x => x.id === 'FLAT_DMG' && x.lv === 3), '真实输出能反查固定伤害');
ok(realParsed.lex.some(x => x.id === 'CHECKUP_STR' && x.lv === 2), '真实输出能反查力量检定');
ok(realVal.ok, '真实输出结构校验通过', realVal.issues);

console.log('[5] 生成物漂移与来源');
const NEW_DOC = '../docs/技能元素组合表（战斗规整，技能数据与特效权威文档）/物品技能生成协议_元素组合完整版.md';
const itemDoc = fs.readFileSync(new URL(NEW_DOC, import.meta.url), 'utf8');
const inject = itemDoc.match(/```text\r?\n(<物品技能生成协议>[\s\S]*?<\/物品技能生成协议>)\r?\n```/);
ok(!!inject, '新来源文档里仍有注入段');
ok(inject && inject[1].replace(/\r\n/g,'\n') === ITEM_PROTOCOL, 'src/protocols.js 与完整版文档注入段一致（改文档后要跑 build:protocols）');
const generated = fs.readFileSync(new URL('../src/protocols.js', import.meta.url), 'utf8');
ok(generated.startsWith('// AUTO-GENERATED by tools/build_protocols.mjs'), '生成物带自动生成顶注');
ok(generated.includes('docs/技能元素组合表（战斗规整，技能数据与特效权威文档）/物品技能生成协议_元素组合完整版.md'), '生成物顶注标明新来源');
ok(generated.includes(`export const PROTOCOL_VERSION = '${PROTOCOL_VERSION}';`), '生成物版本标识与导出常量一致');
ok(!generated.includes("PROTOCOL_VERSION = '2026-12-17'"), '生成物不再是旧修订版版本标识');
const legacyDoc = fs.readFileSync(new URL('../docs/物品技能生成协议_修订版.md', import.meta.url), 'utf8');
ok(legacyDoc.length > 1000, '旧修订版文档仍保留（旧卡兼容参考）');
const legacyInject = legacyDoc.match(/```text\r?\n(<物品技能生成协议>[\s\S]*?<\/物品技能生成协议>)\r?\n```/);
ok(!!legacyInject && legacyInject[1] !== ITEM_PROTOCOL, '当前注入正文已不是旧修订版协议');
const craftDoc = fs.readFileSync(new URL('../docs/生产制作协议.md', import.meta.url), 'utf8');
ok(craftDoc.length > 1000, '生产文档仍保留作工坊本地规则参考');

console.log(`\n静态协议：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
