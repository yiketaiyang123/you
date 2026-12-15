import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ITEM_PROTOCOL, CRAFT_PROTOCOL, PROTOCOL_VERSION } from '../src/protocols.js';
import { getFixedPack, FIVE_ATTRS, TEMPLATE_NAME } from '../src/rules.js';
import { parseItemProtocol, validateItemProtocol } from '../src/lexicon_parse.js';
import { getItemBridgeInfo, isItemBridgeEnabled } from '../core/item_bridge.js';
import { getCraftBridgeInfo, isCraftBridgeEnabled } from '../core/craft_bridge.js';

let pass = 0, fail = 0;
function ok(c, m, d) {
    if (c) { pass++; console.log('  ✓ ' + m); }
    else { fail++; console.log('  ✗ ' + m + (d === undefined ? '' : ' → ' + JSON.stringify(d))); }
}

console.log('[1] 物品/技能协议');
ok(ITEM_PROTOCOL.startsWith('<物品技能生成协议>'), '协议头正确');
ok(ITEM_PROTOCOL.includes('力量、敏捷、体质、智力、精神'), '五维固定为命定西幻');
ok(!ITEM_PROTOCOL.includes('｛属性一｝'), '不再有属性占位符');
ok(!ITEM_PROTOCOL.includes('属性名用本世界原词'), '不再要求本世界原词');
ok(ITEM_PROTOCOL.includes('［N级力量检定+］'), '检定词缀示例是具体属性');
ok(ITEM_PROTOCOL.includes('属性词条（写绝对值，不带等级）'), '装备/被动属性写绝对值');
ok(ITEM_PROTOCOL.includes('装备不得携带坚固'), '坚固不再作为装备属性');
ok(ITEM_PROTOCOL.length > 10000, '注入段足够完整', ITEM_PROTOCOL.length);

console.log('[2] 生产协议');
ok(CRAFT_PROTOCOL.startsWith('<生产制作协议>'), '协议头正确');
ok(CRAFT_PROTOCOL.includes('锻造') && CRAFT_PROTOCOL.includes('炼金') && CRAFT_PROTOCOL.includes('烹饪') && CRAFT_PROTOCOL.includes('裁缝'), '四行业齐全');
ok(CRAFT_PROTOCOL.includes('普通 6 / 优良 10 / 稀有 16 / 史诗 22 / 传说 30 / 神话 40'), 'DC 基准齐全');
ok(CRAFT_PROTOCOL.includes('插件只给品质原型'), '产出边界写清');
ok(CRAFT_PROTOCOL.includes('生产技能必须同时带'), '生产技能双标签约束');
ok(CRAFT_PROTOCOL.includes('叙事必须带') && CRAFT_PROTOCOL.includes('消耗材料')
    && CRAFT_PROTOCOL.includes('获得经验') && CRAFT_PROTOCOL.includes('制作时间'),
    '叙事材料/经验/时间约束');
ok(CRAFT_PROTOCOL.length > 800, '生产协议不是空壳', CRAFT_PROTOCOL.length);

console.log('[3] 固定规则与桥接状态');
const pack = getFixedPack();
ok(FIVE_ATTRS.join('/') === '力量/敏捷/体质/智力/精神', '五维顺序固定');
ok(pack.attrs.join('/') === FIVE_ATTRS.join('/'), 'pack.attrs 与五维一致');
ok(pack.attrRoles.str === '力量' && pack.attrRoles.spi === '精神', 'attrRoles 固定');
ok(pack.qualities.length === 6, '六档品质', pack.qualities.map(q => q.name));
ok(TEMPLATE_NAME === '命定西幻', '模板名正确');
ok(PROTOCOL_VERSION === '2026-12-13', '协议版本日期');
ok(getItemBridgeInfo().hasProtocol === true, '物品协议可注入');
ok(getCraftBridgeInfo().hasProtocol === true, '生产协议可注入');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: true } }) === false, '没接管时物品协议不生效');
ok(isCraftBridgeEnabled({ modules: { ITEM_CRAFT: true } }) === false, '没接管时生产协议不生效');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: true }, itemProtocolActive: true }) === false, '只开物品开关但没接管也不生效');
ok(isCraftBridgeEnabled({ modules: { ITEM_CRAFT: true }, craftProtocolActive: true }) === false, '只开生产开关但没接管也不生效');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: true }, takeoverActive: true, itemProtocolActive: true }) === true, '接管后物品协议生效');
ok(isCraftBridgeEnabled({ modules: { ITEM_CRAFT: true }, takeoverActive: true, craftProtocolActive: true }) === true, '接管后生产协议生效');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: true }, takeoverActive: true, craftProtocolActive: true }) === false, '只开生产不会误开物品协议');
ok(isCraftBridgeEnabled({ modules: { ITEM_CRAFT: true }, takeoverActive: true, itemProtocolActive: true }) === false, '只开物品不会误开生产协议');
ok(isItemBridgeEnabled({ modules: { ITEM_CRAFT: false }, takeoverActive: true, itemProtocolActive: true }) === false, '模块关闭时物品协议不生效');

console.log('[4] 真实正文 AI 输出回放');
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

console.log('[5] 生成物漂移');
const itemDoc = fs.readFileSync(new URL('../docs/物品技能生成协议.md', import.meta.url), 'utf8');
const inject = itemDoc.match(/```text\r?\n(<物品技能生成协议>[\s\S]*?<\/物品技能生成协议>)\r?\n```/);
ok(!!inject, '文档里仍有注入段');
ok(inject && inject[1] === ITEM_PROTOCOL, 'src/protocols.js 与文档注入段一致（改文档后要跑 build:protocols）');
const craftDoc = fs.readFileSync(new URL('../docs/生产制作协议.md', import.meta.url), 'utf8');
const craftInject = craftDoc.match(/```text\r?\n(<生产制作协议>[\s\S]*?<\/生产制作协议>)\r?\n```/);
ok(!!craftInject, '生产文档里仍有注入段');
ok(craftInject && craftInject[1] === CRAFT_PROTOCOL, 'src/protocols.js 与生产文档注入段一致（改文档后要跑 build:protocols）');

console.log(`\n静态协议：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
