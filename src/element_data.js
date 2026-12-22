/**
 * src/element_data.js — 元素组合战斗系统的数据层
 * ============================================================================
 * 单一来源：
 *   - 组合名称 / 流派 / 伤害型机制 / 视觉文案来自 docs/技能元素组合表（战斗规整，技能数据与特效权威文档）/01–06，
 *     由 tools/gen_element_data.mjs 编译为 src/element_combinations.js。
 *   - 数值曲线见同目录 00_总览与设计指南.md；权威表满级数值由回归测试逐条核对。
 *   - 15 种双元素母题的载体变体（攻击 / 动作 / 被动 / 武器 / 防具 / 饰品）
 *     定义在 PAIR_VARIANTS 中，供 element_effects 生成原子操作。
 *
 * 本文件保持纯数据：不读 DOM、不碰存档、不掷骰。
 */

export {
    ELEMENT_COMBINATION_COUNTS,
    COMBINATIONS,
    DOMAINS,
    PROMOTIONS,
} from './element_combinations.js';

/** 五维 → 首元素 → 伤害类型。 */
export const ELEMENTS = Object.freeze({
    fire: { key: '火', name: '灼热', attribute: '力量', attrKey: 'str', style: '近战爆发', damageType: '灼热' },
    wind: { key: '风', name: '锐风', attribute: '敏捷', attrKey: 'agi', style: '机动连击', damageType: '锐风' },
    earth: { key: '土', name: '磐岩', attribute: '体质', attrKey: 'con', style: '重装反制', damageType: '磐岩' },
    water: { key: '水', name: '冰冷', attribute: '智力', attrKey: 'int', style: '远程控制', damageType: '冰冷' },
    void: { key: '冥', name: '幽冥', attribute: '精神', attrKey: 'spi', style: '诅咒续航', damageType: '幽冥' },
});
export const ELEMENT_BY_KEY = Object.freeze(Object.fromEntries(Object.values(ELEMENTS).map(e => [e.key, e])));
export const ATTRIBUTE_TO_ELEMENT = Object.freeze(Object.fromEntries(Object.values(ELEMENTS).map(e => [e.attribute, e.key])));
export const ELEMENT_TO_ATTRIBUTE = Object.freeze(Object.fromEntries(Object.values(ELEMENTS).map(e => [e.key, e.attribute])));
export const ELEMENT_ORDER = Object.freeze(['火', '风', '土', '水', '冥']);
export const ELEMENT_ALIAS = Object.freeze({
    火: '火', 风: '风', 土: '土', 水: '水', 冥: '冥',
    灼热: '火', 锐风: '风', 磐岩: '土', 冰冷: '水', 幽冥: '冥',
    fire: '火', wind: '风', earth: '土', water: '水', void: '冥',
});
export const ELEMENT_STYLE = Object.freeze(Object.fromEntries(Object.values(ELEMENTS).map(e => [e.key, e.style])));
export const ATTRIBUTE_KEY_TO_CN = Object.freeze({ str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神', per: '精神' });

/** 品质 → 元素槽位（普通 1 / 优良 2 / 稀有 3 / 史诗 4 / 传说 5 / 神话 6）。 */
export const RARITY_SLOTS = Object.freeze({ 普通: 1, 优良: 2, 稀有: 3, 史诗: 4, 传说: 5, 神话: 6 });
export const RARITY_TIER = Object.freeze({ 普通: 1, 优良: 2, 稀有: 3, 史诗: 4, 传说: 5, 神话: 6 });

/** 前缀效果档位：2 个元素 → 1.2，3 个元素 → 1.2.3 …… */
export const PREFIXES = Object.freeze({ 2: '1.2', 3: '1.2.3', 4: '1.2.3.4', 5: '1.2.3.4.5', 6: '1.2.3.4.5.6' });

/**
 * 等级总和 → 组合预算点数。1–6 级保留核心表，7–36 级按数值表延伸。
 * 2026-12-18 修正：原表 12、13 级同为 1,950，这里把 13 级补成 2,100，保持严格递增。
 */
export const POINTS = Object.freeze({
    1: 5, 2: 20, 3: 55, 4: 130, 5: 320, 6: 750,
    7: 950, 8: 1150, 9: 1400, 10: 1650, 11: 1850, 12: 1950, 13: 2100,
    14: 2300, 15: 2700, 16: 3150, 17: 3650, 18: 4250, 19: 4950, 20: 5750,
    21: 6650, 22: 7700, 23: 8900, 24: 10200, 25: 18400, 26: 20600, 27: 23000,
    28: 25600, 29: 28400, 30: 31500, 31: 34900, 32: 38600, 33: 42500,
    34: 46700, 35: 51200, 36: 56000,
});

/** 前缀档位直接伤害系数（元素数量 = 2..6）。 */
export const DIRECT_DAMAGE_COEFFICIENT = Object.freeze({ 2: 0.20, 3: 0.14, 4: 0.09, 5: 0.055, 6: 0.035 });

/** 目标系数（数值表 §3.1）。targetCount 为 Infinity / >=4 时按全体 0.45。 */
export const TARGET_COEFFICIENT = Object.freeze({ 1: 1.00, 2: 0.72, 3: 0.58, 4: 0.45 });
export function targetCoefficient(targetCount) {
    const n = Number(targetCount);
    if (!Number.isFinite(n)) return TARGET_COEFFICIENT[4];
    if (n >= 4) return TARGET_COEFFICIENT[4];
    return TARGET_COEFFICIENT[Math.max(1, Math.floor(n))] ?? TARGET_COEFFICIENT[1];
}

/** 流派伤害系数（数值表 §3.1）。复合流派按关键词归并，未知流派按 0.95。 */
export function styleCoefficient(style) {
    const s = String(style || '');
    if (/诅咒/.test(s)) return 0.75;
    if (/重装|防守|反制/.test(s)) return 0.90;
    if (/近战/.test(s)) return /爆发|重击|破防/.test(s) ? 1.10 : 0.95;
    if (/爆发/.test(s)) return 0.95;
    if (/机动|远程|法术|控制/.test(s)) return 0.95;
    return 0.95;
}
/** 属性对抗的流派修正，固定 -1..+2（数值表 §5.2）。 */
export function styleContestModifier(style) {
    const s = String(style || '');
    let v = 0;
    if (/爆发/.test(s)) v = 2;
    else if (/机动|远程|控制/.test(s)) v = 1;
    else if (/重装|防守|反制|诅咒/.test(s)) v = 0;
    const n = Number(v);
    return Math.max(-1, Math.min(2, Number.isFinite(n) ? n : 0));
}

/** 领域/法则/权柄的规则旗标（领域规则由战斗引擎按元素执行）。 */
export const DOMAIN_RULES = Object.freeze({
    火: { flag: 'burnSpread', label: '灼烧传播与治疗压制' },
    风: { flag: 'windMomentum', label: '命中/闪避后获得风势' },
    土: { flag: 'rockArmor', label: '承伤时获得岩甲并震击' },
    水: { flag: 'chillOnAction', label: '敌方行动积累寒意，满层冻结' },
    冥: { flag: 'soulEcho', label: '负面状态结束时转为灵魂回响' },
});
export const RANK_BY_TIER = Object.freeze({ 4: '领域', 5: '法则', 6: '权柄' });
export const RANK_CONTEST_CAP = Object.freeze({ 领域: 2, 法则: 2, 权柄: 4 });

/**
 * 15 种双元素母题在六种核心功能与四类常驻载体下的原子机制清单。
 * 机制名不是效果文案：它由 element_effects 展开为具体操作与数值。
 * 说明：攻击技能也会用「伤害/控制/……」的机制清单，动作技能不能出直接伤害。
 */
export const PAIR_VARIANTS = Object.freeze({
    火火: {
        伤害: ['burn', 'execute'], 控制: ['suppress', 'slow'], 治疗: ['heal', 'cleanse'],
        增益: ['charge', 'hitBuff'], 减益: ['burn', 'healReduce'], 功能: ['mark', 'charge'],
        passive: ['onHitBurn', 'staticHit'], weapon: ['onHitBurn', 'execute'],
        armor: ['onAttackedShield', 'staticThorns'], accessory: ['staticHit', 'staticInit'],
    },
    风风: {
        伤害: ['followup', 'evasion'], 控制: ['slow', 'suppress'], 治疗: ['heal', 'evasion'],
        增益: ['evasion', 'hitBuff'], 减益: ['hitDown', 'slow'], 功能: ['mark', 'evasion'],
        passive: ['onHitFollowup', 'staticEva'], weapon: ['onHitFollowup', 'staticHit'],
        armor: ['staticEva', 'onAttackedShield'], accessory: ['staticInit', 'staticEva'],
    },
    土土: {
        伤害: ['armorPen', 'execute'], 控制: ['stagger', 'slow'], 治疗: ['heal', 'shield'],
        增益: ['shield', 'thorns'], 减益: ['armorPen', 'hitDown'], 功能: ['mark', 'shield'],
        passive: ['onAttackedShield', 'staticThorns'], weapon: ['onHitArmorPen', 'execute'],
        armor: ['onAttackedShield', 'staticThorns', 'onAttackedStagger'], accessory: ['staticResist', 'staticInit'],
    },
    水水: {
        伤害: ['chill', 'freeze'], 控制: ['freeze', 'slow'], 治疗: ['heal', 'cleanse', 'resource'],
        增益: ['shield', 'cleanse', 'resource'], 减益: ['chill', 'resistDown'], 功能: ['zone', 'resource'],
        passive: ['onHitChill', 'staticResist'], weapon: ['onHitChill', 'onHitSlow'],
        armor: ['onAttackedShield', 'onAttackedChill'], accessory: ['staticResist', 'staticInit'],
    },
    冥冥: {
        伤害: ['curse', 'drain'], 控制: ['confuse', 'slow'], 治疗: ['heal', 'drain'],
        增益: ['drain', 'charge'], 减益: ['curse', 'resistDown', 'healReduce'], 功能: ['mark', 'drain'],
        passive: ['onHitCurse', 'staticResist'], weapon: ['onHitCurse', 'execute'],
        armor: ['onAttackedCurse', 'staticThorns'], accessory: ['staticResist', 'staticEva'],
    },
    火风: {
        伤害: ['burn', 'followup'], 控制: ['suppress', 'slow'], 治疗: ['heal', 'hitBuff'],
        增益: ['charge', 'hitBuff', 'evasion'], 减益: ['burn', 'hitDown'], 功能: ['mark', 'charge'],
        passive: ['onHitBurn', 'onHitFollowup'], weapon: ['onHitBurn', 'onHitFollowup', 'staticHit'],
        armor: ['onAttackedShield', 'onAttackedBurn'], accessory: ['staticHit', 'staticInit'],
    },
    火土: {
        伤害: ['armorPen', 'burn'], 控制: ['stagger', 'armorPen'], 治疗: ['heal', 'shield'],
        增益: ['shield', 'thorns'], 减益: ['armorPen', 'burn'], 功能: ['mark', 'shield', 'zone'],
        passive: ['onHitArmorPen', 'onHitBurn'], weapon: ['onHitArmorPen', 'onHitBurn', 'execute'],
        armor: ['onAttackedShield', 'staticThorns', 'onAttackedStagger'], accessory: ['staticResist', 'staticHit'],
    },
    火水: {
        伤害: ['burn', 'chill', 'bounce'], 控制: ['healReduce', 'slow'], 治疗: ['heal', 'cleanse'],
        增益: ['shield', 'hitBuff'], 减益: ['burn', 'healReduce'], 功能: ['zone', 'mark'],
        passive: ['onHitBurn', 'onHitHealReduce'], weapon: ['onHitBurn', 'onHitChill'],
        armor: ['onAttackedShield', 'onAttackedBurn'], accessory: ['staticHit', 'staticResist'],
    },
    火冥: {
        伤害: ['execute', 'burn', 'curse'], 控制: ['suppress', 'confuse'], 治疗: ['heal', 'drain'],
        增益: ['drain', 'charge'], 减益: ['curse', 'healReduce', 'resistDown'], 功能: ['mark', 'drain'],
        passive: ['onHitBurn', 'onHitCurse'], weapon: ['onHitBurn', 'onHitCurse', 'execute'],
        armor: ['staticThorns', 'onAttackedCurse'], accessory: ['staticHit', 'staticResist'],
    },
    风土: {
        伤害: ['followup', 'armorPen'], 控制: ['stagger', 'slow'], 治疗: ['heal', 'evasion'],
        增益: ['evasion', 'shield'], 减益: ['armorPen', 'hitDown'], 功能: ['zone', 'mark'],
        passive: ['onHitFollowup', 'onAttackedShield'], weapon: ['onHitFollowup', 'onHitArmorPen'],
        armor: ['onAttackedShield', 'staticEva', 'onAttackedStagger'], accessory: ['staticInit', 'staticEva'],
    },
    风水: {
        伤害: ['chill', 'bounce', 'followup'], 控制: ['freeze', 'slow', 'zone'], 治疗: ['heal', 'cleanse'],
        增益: ['shield', 'evasion'], 减益: ['chill', 'hitDown'], 功能: ['zone', 'resource'],
        passive: ['onHitChill', 'onHitFollowup'], weapon: ['onHitChill', 'onHitFollowup'],
        armor: ['onAttackedShield', 'onAttackedChill'], accessory: ['staticHit', 'staticInit'],
    },
    风冥: {
        伤害: ['followup', 'curse'], 控制: ['confuse', 'slow'], 治疗: ['heal', 'evasion', 'drain'],
        增益: ['evasion', 'drain'], 减益: ['curse', 'resistDown', 'hitDown'], 功能: ['mark', 'evasion'],
        passive: ['onHitFollowup', 'onHitCurse'], weapon: ['onHitFollowup', 'onHitCurse'],
        armor: ['staticEva', 'onAttackedCurse', 'onAttackedShield'], accessory: ['staticEva', 'staticInit'],
    },
    土水: {
        伤害: ['chill', 'armorPen'], 控制: ['slow', 'stagger', 'freeze'], 治疗: ['heal', 'shield', 'cleanse'],
        增益: ['shield', 'cleanse'], 减益: ['chill', 'armorPen'], 功能: ['zone', 'shield'],
        passive: ['onAttackedShield', 'onHitChill'], weapon: ['onHitChill', 'onHitArmorPen'],
        armor: ['onAttackedShield', 'onAttackedChill', 'staticThorns'], accessory: ['staticResist', 'staticInit'],
    },
    土冥: {
        伤害: ['curse', 'armorPen'], 控制: ['stagger', 'confuse'], 治疗: ['heal', 'shield'],
        增益: ['shield', 'drain'], 减益: ['curse', 'armorPen', 'resistDown'], 功能: ['mark', 'shield'],
        passive: ['onAttackedShield', 'onHitCurse'], weapon: ['onHitCurse', 'onHitArmorPen', 'execute'],
        armor: ['staticThorns', 'onAttackedCurse', 'onAttackedShield'], accessory: ['staticResist', 'staticHit'],
    },
    水冥: {
        伤害: ['curse', 'chill', 'drain'], 控制: ['freeze', 'confuse', 'slow'], 治疗: ['heal', 'drain', 'cleanse'],
        增益: ['resource', 'heal', 'cleanse'], 减益: ['curse', 'resistDown', 'healReduce'], 功能: ['resource', 'zone', 'mark'],
        passive: ['onHitCurse', 'onHitChill', 'staticResist'], weapon: ['onHitCurse', 'onHitChill'],
        armor: ['onAttackedShield', 'onAttackedCurse'], accessory: ['staticResist', 'staticEva'],
    },
});

/** 组合里「额外元素」补充的核心功能机制（与 PAIR_VARIANTS 合并、去重、限量）。 */
export const ELEMENT_FUNCTION_MECHANICS = Object.freeze({
    火: { 伤害: ['burn'], 控制: ['suppress'], 治疗: ['heal'], 增益: ['charge', 'hitBuff'], 减益: ['burn', 'healReduce'], 功能: ['mark'] },
    风: { 伤害: ['followup'], 控制: ['slow'], 治疗: ['evasion'], 增益: ['evasion', 'hitBuff'], 减益: ['hitDown'], 功能: ['mark'] },
    土: { 伤害: ['armorPen'], 控制: ['stagger'], 治疗: ['shield'], 增益: ['shield'], 减益: ['armorPen'], 功能: ['shield', 'zone'] },
    水: { 伤害: ['chill'], 控制: ['freeze', 'slow'], 治疗: ['cleanse', 'resource'], 增益: ['cleanse', 'resource'], 减益: ['chill', 'resistDown'], 功能: ['zone', 'resource'] },
    冥: { 伤害: ['curse'], 控制: ['confuse'], 治疗: ['drain'], 增益: ['drain'], 减益: ['curse', 'resistDown'], 功能: ['mark', 'drain'] },
});
export const ELEMENT_PASSIVE_MECHANICS = Object.freeze({
    火: ['onHitBurn'], 风: ['staticEva'], 土: ['staticThorns'], 水: ['onHitChill'], 冥: ['onHitCurse'],
});

/** 允许携带元素组合的载体。材料/半成品不进入战斗。 */
export const CARRIERS = Object.freeze(['attack', 'action', 'passive', 'weapon', 'armor', 'accessory', 'consumable', 'skill']);
export const PASSIVE_CARRIERS = Object.freeze(['passive', 'weapon', 'armor', 'accessory']);
export const NON_COMBAT_CARRIERS = Object.freeze(['material', 'half', 'half_product', '半成品', '材料']);
