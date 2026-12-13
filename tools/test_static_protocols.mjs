import assert from 'node:assert/strict';
import { ITEM_PROTOCOL, CRAFT_PROTOCOL, PROTOCOL_VERSION } from '../src/protocols.js';
import { getFixedPack, FIVE_ATTRS, TEMPLATE_NAME } from '../src/rules.js';
import { getItemBridgeInfo } from '../core/item_bridge.js';
import { getCraftBridgeInfo } from '../core/craft_bridge.js';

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
ok(ITEM_PROTOCOL.length > 10000, '注入段足够完整', ITEM_PROTOCOL.length);

console.log('[2] 生产协议');
ok(CRAFT_PROTOCOL.startsWith('<生产制作协议>'), '协议头正确');
ok(CRAFT_PROTOCOL.includes('锻造') && CRAFT_PROTOCOL.includes('炼金') && CRAFT_PROTOCOL.includes('烹饪') && CRAFT_PROTOCOL.includes('裁缝'), '四行业齐全');
ok(CRAFT_PROTOCOL.includes('普通 6 / 优良 10 / 稀有 16 / 史诗 22 / 传说 30 / 神话 40'), 'DC 基准齐全');
ok(CRAFT_PROTOCOL.includes('插件只给品质原型'), '产出边界写清');
ok(CRAFT_PROTOCOL.includes('不写进物品/技能效果行'), '生产词条不混入物品协议');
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

console.log(`\n静态协议：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
