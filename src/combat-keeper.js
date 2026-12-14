/**
 * src/combat-keeper.js — 战斗数值工具（v2.1 结算内核已彻底清空）
 * ============================================================================
 * 用户 2026-12-13 定：v2.1（配牌三击一轮）整条通道清空，战斗只走 src/combat-v7.js。
 *
 * 这个文件原来有 1500 多行（先攻 / 评级 / 伤害 / 词条补丁 / 配牌 / 战报）。
 * 现在只剩两个被 core/combat_link.js 用到的工具：
 *
 *   TIER_COEF   层级系数表（世界规则包没给 tierCoef 时的兜底）
 *   normAttrs   把任意写法的属性对象归一成 {str,agi,con,int,spi}
 *
 * 结算本身（评级表、伤害公式、61 条词条、光环 / 领域、战报）全部在 combat-v7.js，
 * 两边不许再各算一套。
 */

/** 层级系数（七层是神国区间，普通物品不触及）。与 combat-v7.js 的 tierCoef() 同一张表。 */
const TIER_COEF = [2.0, 2.8, 4.0, 8.0, 15.0, 35.0, 80.0];

const ATTRS = ['str', 'agi', 'con', 'int', 'spi'];
const ATTR_CN = { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' };

/**
 * 属性归一：认语义槽（str/agi/con/int/spi）、中文原词（力量/敏捷/…），
 * 以及词条表用的 per（= 精神）。
 *
 * 换卡不能崩：修仙卡写「根骨/悟性/神识」时，调用方应先经世界规则包的 attrRoles
 * 映射成语义槽再进来；这里只负责「同一个属性的几种写法认成同一个键」。
 *
 * @param {object} a
 * @returns {{str:number, agi:number, con:number, int:number, spi:number}}
 */
function normAttrs(a) {
    const src = a || {};
    const out = {};
    ATTRS.forEach(k => {
        const v = src[k] != null ? src[k] : src[ATTR_CN[k]];
        const n = Number(v);
        out[k] = Number.isFinite(n) ? n : 0;
    });
    // 词条表用 per 表示精神；角色快照 / 卡面也可能直接写 per
    if (!(out.spi > 0) && src.per != null) {
        const n = Number(src.per);
        if (Number.isFinite(n)) out.spi = n;
    }
    return out;
}

export const TIER_COEF_LIST = TIER_COEF;

export default { TIER_COEF, TIER_COEF_LIST, normAttrs };
