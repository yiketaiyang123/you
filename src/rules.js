/**
 * src/rules.js — 命定西幻固定规则
 * ============================================================================
 * 这是当前唯一允许的“世界刻度”来源：品质区间、层级系数、五维、生产属性。
 * 不再从角色卡动态解析世界规则包（worldpack），也不再由插件 AI 生成 pack。
 *
 * 以后做模板替换时，由模板导出同样的 shape；本文件只服务“命定西幻”模板。
 */
import { defaultPack } from './item-keeper.js';

export const TEMPLATE_ID = 'poem-of-destiny-4.3';
export const TEMPLATE_NAME = '命定西幻';

/** 出装/技能/生产唯一认的五维；顺序固定，不要从卡里猜。 */
export const FIVE_ATTRS = ['力量', '敏捷', '体质', '智力', '精神'];

export const ATTR_ROLES = {
    str: '力量',
    agi: '敏捷',
    con: '体质',
    int: '智力',
    spi: '精神',
};

/** 训练/生产行业；当前固定四类。 */
export const CRAFT_DOMAINS = ['锻造', '炼金', '烹饪', '裁缝'];

/**
 * 固定刻度。每次返回新对象，避免调用方把共享引用改脏。
 * 注意：defaultPack 里的数值就是《战斗词条表》§1.5 的命定静态表。
 */
export function getFixedPack() {
    const pack = defaultPack();
    pack.id = TEMPLATE_ID;
    pack.templateId = TEMPLATE_ID;
    pack.attrs = FIVE_ATTRS.slice();
    pack.attrRoles = { ...ATTR_ROLES };
    pack.craftDomains = CRAFT_DOMAINS.slice();
    return pack;
}

export default { TEMPLATE_ID, TEMPLATE_NAME, FIVE_ATTRS, ATTR_ROLES, CRAFT_DOMAINS, getFixedPack };
