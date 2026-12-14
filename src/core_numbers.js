/**
 * src/core_numbers.js — 《核心数值总表》单源
 * ============================================================================
 * 用户 2026-12-14 明令：测试页与引擎的换算必须「跟核心数值表一样」。
 *
 * 权威来源（工作区 `命定之诗与黄昏之歌v4.3 (1).json` 世界书）：
 *   - [本体][额外设定]核心数值表   → 层级系数 / 装备值 / 威力 / 消耗 / 层级乘数 / 品质对照
 *   - [本体][额外设定]角色生成     → 五维构成与 HP·MP·SP 公式
 *   - [本体][额外设定]角色辅助指导 → 五维定义与 NPC 层级极值
 * 插件侧镜像：`docs/战斗词条表.md` §1.5（装备区间 / 检定修正）与
 *            `docs/物品技能生成协议.md` §3.1（威力 / 消耗区间）。
 *
 * 这个文件只放「表」和「照表换算的纯函数」，不碰宿主、不碰 DOM、不调 AI。
 * 改数值只改这里 —— 引擎、接线、测试页都从这里读，不许各写一份。
 */

/* ------------------------------------------------------------------ 层级 */

export const ATTRS = ['str', 'agi', 'con', 'int', 'spi'];
export const ATTR_CN = { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' };

/** 层级 ↔ 等级 ↔ 品质（《核心数值总表》「层级/等级/品质对照」）。 */
export const TIERS = [
    { tier: 1, name: '第一层级', label: '普通', lvMin: 1, lvMax: 4 },
    { tier: 2, name: '第二层级', label: '中坚', lvMin: 5, lvMax: 8 },
    { tier: 3, name: '第三层级', label: '精英', lvMin: 9, lvMax: 12 },
    { tier: 4, name: '第四层级', label: '史诗', lvMin: 13, lvMax: 16 },
    { tier: 5, name: '第五层级', label: '传说', lvMin: 17, lvMax: 20 },
    { tier: 6, name: '第六层级', label: '神话', lvMin: 21, lvMax: 24 },
    { tier: 7, name: '第七层级', label: '神祇', lvMin: 25, lvMax: 25 },
];

/** 品质名（技能 / 装备 / 道具共用，六档；七层无品质）。 */
export const QUALITIES = ['普通', '优良', '稀有', '史诗', '传说', '神话'];

/** 品质 → 层级序号（1-6）。 */
export const QUALITY_TIER = { 普通: 1, 优良: 2, 稀有: 3, 史诗: 4, 传说: 5, 神话: 6 };

/** 等级 → 层级序号 1-7。Lv1-4 一层 … Lv25 七层。 */
export function tierOf(level) {
    const lv = Math.max(1, Math.min(99, Math.round(Number(level) || 1)));
    return Math.max(1, Math.min(7, Math.ceil(lv / 4)));
}
/** 等级 → 层级下标 0-6。 */
export function tierIndexOf(level) { return tierOf(level) - 1; }
/** 等级 → 品质名（六层及以下；七层返回空串）。 */
export function qualityOfLevel(level) {
    const t = tierOf(level);
    return t <= 6 ? QUALITIES[t - 1] : '';
}
/** 品质名 → 该品质允许的等级区间 [lo, hi]（七层无品质，返回 null）。 */
export function levelRangeOfQuality(quality) {
    const t = QUALITY_TIER[String(quality || '').trim()];
    if (!t) return null;
    const row = TIERS[t - 1];
    return [row.lvMin, row.lvMax];
}

/* ------------------------------------------------------------------ 乘数 */

/** 战斗层级系数（伤害缩放）：一 2.0 … 七 80.0。 */
export const TIER_COEF = [2.0, 2.8, 4.0, 8.0, 15.0, 35.0, 80.0];

/** HP 乘数（资源计算用）：1 / 2 / 4 / 10 / 20 / 40 / 100。 */
export const HP_MULT = [1, 2, 4, 10, 20, 40, 100];

/** MP·SP 乘数（资源计算用）：1 / 2.5 / 6 / 15 / 35 / 80 / 160。 */
export const MPSP_MULT = [1, 2.5, 6, 15, 35, 80, 160];

/** 属性乘数：基础伤害 = 属性 × 10 × 层级系数 + 威力 + 武器攻击（《战斗协议》）。 */
export const ATTR_MULT = 10;

export function tierCoefOf(level) { return TIER_COEF[tierIndexOf(level)]; }
export function hpMultOf(level) { return HP_MULT[tierIndexOf(level)]; }
export function mpspMultOf(level) { return MPSP_MULT[tierIndexOf(level)]; }

/* ------------------------------------------------------------------ 五维 */

/**
 * 天赋档位（《角色辅助指导》「基础点总和」）：每项上限 6，总和 0-25。
 * 弱小档的体质单独封顶 1（普通无魔力生物）。
 */
export const TALENTS = [
    { key: 'weak', label: '弱小', total: 5, conMax: 1 },
    { key: 'plain', label: '平凡', total: 10, conMax: 6 },
    { key: 'normal', label: '正常', total: 13, conMax: 6 },
    { key: 'good', label: '优良', total: 18, conMax: 6 },
    { key: 'rare', label: '异禀', total: 25, conMax: 6 },
];
/** 天赋每项上限。 */
export const TALENT_PER_CAP = 6;
/** 天赋总和上限。 */
export const TALENT_TOTAL_CAP = 25;

/**
 * NPC 生成层级对应极值（每项上限，不限制 <user>）：
 * 一 8 ｜ 二 10 ｜ 三 12 ｜ 四 14 ｜ 五 16 ｜ 六 18 ｜ 七 20。
 */
export const ATTR_CAP = [8, 10, 12, 14, 16, 18, 20];
/** 单项逻辑硬顶（仅第七层级可达）。 */
export const ATTR_HARD_CAP = 20;

export function attrCapOf(level) { return ATTR_CAP[tierIndexOf(level)]; }

function clampInt(v, lo, hi) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
}

/**
 * 照《角色生成》算某一等级的五维：
 *   五维逐项 = 天赋 B（每项 ≤6，总和 0-25） + 层级固定 (T-1) + 等级额外 D（总和 = Lv-1）
 * 分配策略：天赋与等级额外都平均摊到五项，余数按 str → agi → con → int → spi 依次 +1。
 * 逐项再夹到该层级的 NPC 极值（{@link ATTR_CAP}）。
 *
 * @param {number} level 等级
 * @param {string|object} [talent] 天赋档位 key / label，或 { total, conMax }
 * @returns {{str:number, agi:number, con:number, int:number, spi:number}}
 */
export function attrsForLevel(level, talent = 'normal') {
    const lv = Math.max(1, Math.min(99, Math.round(Number(level) || 1)));
    const T = tierOf(lv);
    const cap = ATTR_CAP[T - 1];
    const t = (typeof talent === 'object' && talent)
        ? talent
        : (TALENTS.find(x => x.key === talent || x.label === talent) || TALENTS[2]);
    const talentTotal = clampInt(t.total, 0, TALENT_TOTAL_CAP);
    const conMax = clampInt(t.conMax != null ? t.conMax : TALENT_PER_CAP, 0, TALENT_PER_CAP);

    const spread = (total) => {
        const per = Math.floor(total / 5);
        const rest = total - per * 5;
        return ATTRS.map((_, i) => per + (i < rest ? 1 : 0));
    };
    const base = spread(talentTotal);
    const extra = spread(Math.max(0, lv - 1));        // 等级额外：总和 = Lv-1
    const fixed = T - 1;                                // 层级固定

    const out = {};
    ATTRS.forEach((k, i) => {
        let v = base[i] + fixed + extra[i];
        v = Math.min(v, TALENT_PER_CAP + fixed + extra[i]);   // 天赋项本身不超过 6
        if (k === 'con') v = Math.min(v, conMax + fixed + extra[i]);
        out[k] = clampInt(v, 0, cap);
    });
    return out;
}

/** 五维总和。 */
export function attrSum(attrs) {
    const a = attrs || {};
    return ATTRS.reduce((s, k) => s + (Number(a[k]) || 0), 0);
}

/** 五维里是否有单项超出该层级 NPC 极值。返回超出的项。 */
export function attrOverflow(attrs, level) {
    const cap = attrCapOf(level);
    const a = attrs || {};
    return ATTRS.filter(k => (Number(a[k]) || 0) > cap)
        .map(k => ({ key: k, name: ATTR_CN[k], value: Number(a[k]) || 0, cap }));
}

/* ------------------------------------------------------------------ 资源 */

/**
 * 照《角色生成》算 HP / MP / SP 上限：
 *   HP = 体质 × 100 × HP乘数 + 五维总和
 *   MP = (智力 + 精神) × 50 × MP/SP乘数
 *   SP = (力量 + 敏捷) × 50 × MP/SP乘数
 *
 * @param {object} attrs {str,agi,con,int,spi}
 * @param {number} level
 * @returns {{hp:number, mp:number, sp:number}}
 */
export function poolsFor(attrs, level) {
    const a = attrs || {};
    const con = Number(a.con) || 0;
    const int = Number(a.int) || 0;
    const spi = Number(a.spi) || 0;
    const str = Number(a.str) || 0;
    const agi = Number(a.agi) || 0;
    const hpM = hpMultOf(level);
    const mpM = mpspMultOf(level);
    return {
        hp: Math.max(1, Math.round(con * 100 * hpM + attrSum(a))),
        mp: Math.max(0, Math.round((int + spi) * 50 * mpM)),
        sp: Math.max(0, Math.round((str + agi) * 50 * mpM)),
    };
}

/* ------------------------------------------------------------------ 装备 */

/**
 * 单件装备的攻 / 防区间（武器点伤、防具防御共用一张表）。
 * 索引 0 = 普通 … 5 = 神话；七层不触及。
 */
export const EQUIP_ATKDEF = [
    [5, 25], [45, 85], [120, 180], [220, 450], [600, 1100], [1400, 2500],
];
/** 装备 HP+ 区间。 */
export const EQUIP_HP = [
    [120, 200], [300, 400], [700, 900], [1600, 2000], [3200, 4000], [6000, 8000],
];
/** 装备 MP+ / SP+ 区间（取 HP 的一半）。 */
export const EQUIP_MPSP = [
    [60, 100], [150, 200], [350, 450], [800, 1000], [1600, 2000], [3000, 4000],
];

/**
 * 装备检定修正（词条表 §1.5.3）。索引 0 = 普通 … 5 = 神话。
 * null = 该品质不给（普通 / 优良 的装备不额外给检定）。
 */
export const EQUIP_CHECK = {
    hitEva: [null, null, [1, 2], [3, 5], [6, 8], [8, 10]],
    attr: [null, null, [1, 2], [1, 3], [3, 4], [5, 6]],
    firstStrike: [null, null, [1, 2], [1, 4], [3, 7], [5, 10]],
    resist: [null, null, [1, 2], [2, 3], [4, 5], [6, 8]],
    craft: [null, null, [2, 4], [5, 7], [8, 10], [11, 15]],
};

/** 饰品基础检定加成（词条表 §1.5.4：普通 / 优良补最低可见档 +1）。 */
export const TRINKET_CHECK = [[1, 1], [1, 1], [1, 2], [1, 3], [3, 4], [5, 6]];

/* ------------------------------------------------------------------ 技能 */

/** 攻击技威力区间（动作技禁写威力）。 */
export const POWER_RANGE = [
    [50, 100], [120, 200], [250, 600], [800, 1500], [2000, 4000], [5000, 8000],
];
/** 技能消耗区间（MP 或 SP）。 */
export const COST_RANGE = [
    [10, 100], [50, 500], [200, 1000], [800, 4000], [2400, 10000], [7200, 25000],
];
/** 普攻威力（《核心数值总表》「攻击技威力」第一档）。 */
export const BASIC_POWER = 20;

/* ------------------------------------------------------------------ 减免 */

/** 护甲减免常数：减免率 = 防御 / (防御 + 2000)。 */
export const DEF_K = 2000;

/**
 * 属性减免（《战斗协议》「各类型伤害属性减免」）。
 * 物理看最终体质，能量与精神看最终精神，真实伤害无视一切减免。
 */
export const ATTR_REDUCE = {
    物理: { attr: 'con', per: 0.0025 },
    能量: { attr: 'spi', per: 0.004 },
    精神: { attr: 'spi', per: 0.008 },
};

/**
 * 伤害类型 → 减伤类别。
 *
 * 协议里两处写法不一致：
 *   - 卡内《战斗协议》的减免只分 物理 / 能量 / 精神 / 真实 四类；
 *   - 《物品技能生成协议》§3.2 的伤害类型是 物理 / 灼热 / 冰冷 / 锐风 / 磐岩 / 幽冥 / 精神。
 * 词条表 §3 把五个元素绑在五维上（力量=灼热 / 敏捷=锐风 / 体质=磐岩 / 智力=冰冷 / 精神=幽冥），
 * 它们都是元素能量伤害，所以归到「能量」一类；精神伤害单独一类；真实伤害由词条结算，不走这里。
 */
export const DMG_TYPE_CLASS = {
    物理: '物理',
    能量: '能量',                                    // 卡内《战斗协议》的写法
    灼热: '能量', 冰冷: '能量', 锐风: '能量', 磐岩: '能量', 幽冥: '能量',
    精神: '精神',
};

/**
 * 属性减免率（0-1）。真实伤害与未知类型返回 0。
 * @param {string} dmgType 伤害类型
 * @param {object} target 目标单位（读 attrs）
 * @returns {number}
 */
export function attrReduceRate(dmgType, target) {
    const cls = DMG_TYPE_CLASS[String(dmgType || '').trim()];
    if (!cls) return 0;
    const rule = ATTR_REDUCE[cls];
    if (!rule) return 0;
    const a = (target && target.attrs) || {};
    const v = Number(a[rule.attr]) || 0;
    return Math.max(0, Math.min(0.95, v * rule.per));
}

/** 护甲减免率（0-1，无上限夹）。 */
export function armorReduceRate(def) {
    const d = Math.max(0, Number(def) || 0);
    return d / (d + DEF_K);
}

export default {
    ATTRS, ATTR_CN, TIERS, QUALITIES, QUALITY_TIER,
    tierOf, tierIndexOf, qualityOfLevel, levelRangeOfQuality,
    TIER_COEF, HP_MULT, MPSP_MULT, ATTR_MULT,
    tierCoefOf, hpMultOf, mpspMultOf,
    TALENTS, TALENT_PER_CAP, TALENT_TOTAL_CAP, ATTR_CAP, ATTR_HARD_CAP,
    attrCapOf, attrsForLevel, attrSum, attrOverflow,
    poolsFor,
    EQUIP_ATKDEF, EQUIP_HP, EQUIP_MPSP, EQUIP_CHECK, TRINKET_CHECK,
    POWER_RANGE, COST_RANGE, BASIC_POWER,
    DEF_K, ATTR_REDUCE, DMG_TYPE_CLASS, attrReduceRate, armorReduceRate,
};
