/**
 * src/lexicon_data.js — 战斗词条库（唯一数据源）
 * ============================================================================
 * 口径：`docs/战斗词条表.md` **v1.10 · 61 条**（用户 2026-12-13 定稿）。
 * 旧引擎里的 EFFECT_IDS(13) / MOD_KEYS(12) / FLAT_RANGES / CHECK_RANGES 全部**作废**，
 * 那些是废案，不保留兼容。任何数值只认这份文件。
 *
 *   六类对抗词条  30 条（断江 / 乱星 / 镇天 / 蚀海 / 拒潮 / 汲川，各 5 元素）
 *   检定加值      10 条（五维 检定+ / 检定−）
 *   非五维词条    21 条（伤害穿透 4 · 战斗检定 7 · 生存减伤 7 · 触发 2 · 必中 1）
 *
 * 本文件是纯数据 + 纯函数，不碰宿主、不碰 DOM、不调 AI。
 */

export const LEXICON_VERSION = 'v1.10';

/* ---------------- 两套点数曲线（§2） ---------------- */

/** 层级系数（伤害缩放；七层是神国区间，普通物品不触及）。 */
export const TIER_COEF = [2.0, 2.8, 4.0, 8.0, 15.0, 35.0, 80.0];

/** 伤害点数曲线（§2，直接进伤害）。索引 0 = 1 级。 */
export const DMG_POINTS = [5, 20, 55, 130, 320, 750];

/** 检定点数曲线（§2，d20 加值）。索引 0 = 1 级。 */
export const CHECK_POINTS = [2, 3, 5, 7, 10, 14];

/** 属性 ↔ 元素（§3）。 */
export const ATTR_ELEM = {
    str: { el: '灼热', pre: '燎原', cn: '力量' },
    agi: { el: '锐风', pre: '裂空', cn: '敏捷' },
    con: { el: '磐岩', pre: '撼岳', cn: '体质' },
    int: { el: '冰冷', pre: '凝霜', cn: '智力' },
    per: { el: '幽冥', pre: '幽泉', cn: '精神' },
};

/**
 * 装备/被动属性词条的品质档（《战斗词条表》§1.5.3）。
 * 技能/道具上的同名效果仍按词条等级取 valueAt，不走这张表。
 * 普通/优良没有任何装备检定加成。
 */
export const EQUIP_ATTR_HOOKS = new Set(['check_up', 'hit_up', 'eva_up', 'init_up', 'resist_up']);
const EQUIP_ATTR_BANDS = {
    3: { hit: [1, 2], eva: [1, 2], check: [1, 2], init: [1, 2], resist: [1, 2] },
    4: { hit: [3, 5], eva: [3, 5], check: [1, 3], init: [1, 4], resist: [2, 3] },
    5: { hit: [6, 8], eva: [6, 8], check: [3, 4], init: [3, 7], resist: [4, 5] },
    6: { hit: [8, 10], eva: [8, 10], check: [5, 6], init: [5, 10], resist: [6, 8] },
};
const EQUIP_ATTR_KEYS = {
    check_up: 'check', hit_up: 'hit', eva_up: 'eva', init_up: 'init', resist_up: 'resist',
};

/** 某属性词条在某品质下的装备/被动可用区间；不可用返回 null。 */
export function equipAttrRange(entry, qualityLv) {
    const key = EQUIP_ATTR_KEYS[entry && entry.hook];
    const row = EQUIP_ATTR_BANDS[Number(qualityLv)];
    return key && row && row[key] ? row[key].slice() : null;
}

/** 生成侧用的确定性取值：取区间中位。 */
export function equipAttrValue(entry, qualityLv) {
    const range = equipAttrRange(entry, qualityLv);
    return range ? Math.round((range[0] + range[1]) / 2) : null;
}

/* ---------------- 词条类型 / 符号 ---------------- */

/** attr = 属性类（常驻）· status = 状态类（必须写时机+持续）· stack = 攻击附加（常驻） */
export const TYPES = ['attr', 'status', 'stack'];

/* ============================================================================
   一、六类对抗词条（30 = 6 组 × 5 元素）
   ============================================================================ */

const COUNTER_GROUPS = [
    {
        key: 'duanjiang', name: '断江', hook: 'interrupt_action',
        verb: '敌方执行［动作］时', lvMin: 4, lvMax: 6,
        values: { 4: 500, 5: 1200, 6: 2000 }, unit: 'dmg',
        type: 'status', sign: 'neg',
        note: '敌方尝试执行［动作］行为时，须与施法者进行一次属性对抗。失败则该次动作被打断，并受到一次罚伤。六级额外：对抗检定 +5。',
    },
    {
        key: 'luanxing', name: '乱星', hook: 'disrupt_attack',
        verb: '敌方执行［攻击］时', lvMin: 4, lvMax: 6,
        values: { 4: 500, 5: 1200, 6: 2000 }, unit: 'dmg',
        type: 'status', sign: 'neg', missRate: 0.5,
        note: '敌方尝试执行［攻击］行为时，须与施法者进行一次属性对抗。失败则该次攻击 50% 落空，并受到一次罚伤。六级额外：对抗检定 +5。',
    },
    {
        key: 'zhentian', name: '镇天', hook: 'suppress_both',
        verb: '敌方执行［动作］或［攻击］时', lvMin: 5, lvMax: 6,
        values: { 5: 1200, 6: 2400 }, unit: 'dmg',
        type: 'status', sign: 'neg', missRate: 0.5,
        note: '敌方尝试执行［动作］或［攻击］时，须与施法者进行一次属性对抗。失败：动作被打断（攻击则 50% 落空），并受到一次罚伤。六级额外：对抗检定 +5。约束：镇天不与断江、乱星并存。',
        conflictsWith: ['duanjiang', 'luanxing'],
    },
    {
        key: 'shihai', name: '蚀海', hook: 'dot_pct',
        verb: '命中后持续侵蚀', lvMin: 3, lvMax: 6,
        values: { 3: 5, 4: 7, 5: 10, 6: 14 }, unit: 'pct_hp',
        turns: { 3: 2, 4: 3, 5: 3, 6: 4 },
        type: 'status', sign: 'neg', slots: ['weapon', 'skill'],
        note: '每回合按目标最大生命的百分比持续掉血；持续回合按等级。六级额外：对抗检定 +5。附带的具体负面状态由插件随机。',
    },
    {
        key: 'juchao', name: '拒潮', hook: 'guard_shield',
        verb: '敌方攻击施法者时', lvMin: 5, lvMax: 6,
        values: { 5: 35, 6: 50 }, unit: 'pct_hp',
        type: 'status', sign: 'pos',
        onGuardBuff: { str: '坚固', agi: '闪避+', con: '格挡', int: '偏斜', per: '抵抗+' },
        buffTurns: 2, maxTrigger: 3,
        note: '敌方对施法者发起［攻击］时须对抗；成功则攻击被打断、获得相当于最大生命百分比的护盾、并获得附带正面状态（持续 2 回合）。六级额外：对抗检定 +5。每场最多触发 3 次；只挡攻击不挡动作。',
    },
    {
        key: 'jichuan', name: '汲川', hook: 'guard_heal',
        verb: '敌方攻击施法者时', lvMin: 5, lvMax: 6,
        values: { 5: 28, 6: 40 }, unit: 'pct_hp',
        type: 'status', sign: 'pos',
        onGuardBuff: { str: '坚固', agi: '闪避+', con: '格挡', int: '偏斜', per: '抵抗+' },
        buffTurns: 2, maxTrigger: 3,
        note: '与拒潮同构，把护盾换成真实回复。每场最多触发 3 次；只挡攻击不挡动作。',
    },
];

const ATTR_KEYS = ['str', 'agi', 'con', 'int', 'per'];

const counterEntries = [];
for (const g of COUNTER_GROUPS) {
    for (const attr of ATTR_KEYS) {
        const e = ATTR_ELEM[attr];
        counterEntries.push({
            id: g.key.toUpperCase() + '_' + attr.toUpperCase(),
            name: e.pre + g.name,
            cat: 'counter',
            group: g.key,
            groupName: g.name,
            type: g.type,
            sign: g.sign,
            hook: g.hook,
            slots: g.slots || ['skill'],
            attr,
            vs: attr,
            el: e.el,
            lvMin: g.lvMin,
            lvMax: g.lvMax,
            unit: g.unit,
            values: { ...g.values },
            turns: g.turns ? { ...g.turns } : undefined,
            missRate: g.missRate,
            onGuardBuff: g.onGuardBuff ? g.onGuardBuff[attr] : undefined,
            buffTurns: g.buffTurns,
            maxTrigger: g.maxTrigger,
            conflictsWith: g.conflictsWith ? [...g.conflictsWith] : undefined,
            note: g.note,
            doc: '§4',
        });
    }
}

/* ============================================================================
   二、检定加值（10 = 五维 × 正负）
   ============================================================================ */

const checkEntries = [];
for (const attr of ATTR_KEYS) {
    const cn = ATTR_ELEM[attr].cn;
    checkEntries.push({
        id: 'CHECKUP_' + attr.toUpperCase(),
        name: cn + '检定+',
        cat: 'check', group: 'check_up', groupName: '检定+',
        type: 'attr', sign: 'pos', hook: 'check_up',
        slots: ['weapon', 'skill', 'armor', 'accessory'],
        attr, vs: attr, el: ATTR_ELEM[attr].el,
        lvMin: 2, lvMax: 6, unit: 'pt',
        values: { 2: 3, 3: 5, 4: 7, 5: 10, 6: 14 },
        note: cn + '检定加值（属性类，写［常驻］）。',
        doc: '§5',
    });
    checkEntries.push({
        id: 'CHECKDOWN_' + attr.toUpperCase(),
        name: cn + '检定-',
        cat: 'check', group: 'check_down', groupName: '检定-',
        type: 'status', sign: 'neg', hook: 'check_down',
        slots: ['weapon', 'skill'],
        attr, vs: attr, el: ATTR_ELEM[attr].el,
        lvMin: 3, lvMax: 6, unit: 'pt',
        values: { 3: 5, 4: 7, 5: 10, 6: 14 },
        note: cn + '检定减值（负面状态，必须写时机+持续）。',
        doc: '§5',
    });
}

/* ============================================================================
   三、非五维词条（21 条）
   ============================================================================ */

const otherEntries = [
    /* §6.1 伤害与穿透（4） */
    {
        id: 'FLAT_DMG', name: '额外固定伤害', cat: 'other', group: 'dmg',
        type: 'stack', sign: 'pos', hook: 'flat_dmg',
        slots: ['weapon', 'skill'], lvMin: 1, lvMax: 6, unit: 'pt',
        values: { 1: 5, 2: 20, 3: 55, 4: 130, 5: 320, 6: 750 },
        note: '直接进伤害的固定点数（走伤害点数曲线）。', doc: '§6.1',
    },
    {
        id: 'TRUE_DMG', name: '真实伤害', cat: 'other', group: 'dmg',
        type: 'stack', sign: 'pos', hook: 'true_dmg',
        slots: ['skill'], lvMin: 4, lvMax: 6, unit: 'pt',
        values: { 4: 80, 5: 190, 6: 450 },
        note: '无视减免与抗性的真实伤害。', doc: '§6.1',
    },
    {
        id: 'IGNORE_SHIELD', name: '忽盾', cat: 'other', group: 'dmg',
        type: 'stack', sign: 'pos', hook: 'ignore_shield',
        slots: ['weapon', 'skill'], lvMin: 4, lvMax: 6, unit: 'pct',
        values: { 4: 40, 5: 70, 6: 100 },
        note: '按百分比无视目标护盾。', doc: '§6.1',
    },
    {
        id: 'ARMOR_PEN', name: '破甲', cat: 'other', group: 'dmg',
        type: 'stack', sign: 'pos', hook: 'armor_pen',
        slots: ['weapon', 'skill'], lvMin: 3, lvMax: 6, unit: 'pct',
        values: { 3: 15, 4: 25, 5: 35, 6: 50 },
        note: '按百分比削减目标防御。', doc: '§6.1',
    },

    /* §6.2 战斗检定（7） */
    {
        id: 'HIT_UP', name: '命中+', cat: 'other', group: 'check',
        type: 'attr', sign: 'pos', hook: 'hit_up',
        slots: ['weapon', 'skill'], lvMin: 3, lvMax: 6, unit: 'pt',
        values: { 3: 5, 4: 7, 5: 10, 6: 14 },
        note: '命中检定加值。', doc: '§6.2',
    },
    {
        id: 'HIT_DOWN', name: '命中-', cat: 'other', group: 'check',
        type: 'status', sign: 'neg', hook: 'hit_down',
        slots: ['skill'], lvMin: 3, lvMax: 6, unit: 'pt',
        values: { 3: 5, 4: 7, 5: 10, 6: 14 },
        note: '命中检定减值（负面）。', doc: '§6.2',
    },
    {
        id: 'EVA_UP', name: '闪避+', cat: 'other', group: 'check',
        type: 'attr', sign: 'pos', hook: 'eva_up',
        slots: ['skill', 'armor', 'accessory'], lvMin: 3, lvMax: 6, unit: 'pt',
        values: { 3: 5, 4: 7, 5: 10, 6: 14 },
        note: '闪避检定加值。', doc: '§6.2',
    },
    {
        id: 'EVA_DOWN', name: '闪避-', cat: 'other', group: 'check',
        type: 'status', sign: 'neg', hook: 'eva_down',
        slots: ['weapon', 'skill'], lvMin: 3, lvMax: 6, unit: 'pt',
        values: { 3: 5, 4: 7, 5: 10, 6: 14 },
        note: '闪避检定减值（负面）。', doc: '§6.2',
    },
    {
        id: 'INIT_UP', name: '先攻+', cat: 'other', group: 'check',
        type: 'attr', sign: 'pos', hook: 'init_up',
        slots: ['weapon', 'skill'], lvMin: 3, lvMax: 6, unit: 'pt',
        values: { 3: 5, 4: 7, 5: 10, 6: 14 },
        note: '先攻加值（排序权）。表内没有先攻−词条。', doc: '§6.2',
    },
    {
        id: 'RESIST_UP', name: '抵抗+', cat: 'other', group: 'check',
        type: 'attr', sign: 'pos', hook: 'resist_up',
        slots: ['armor', 'accessory', 'skill'], lvMin: 3, lvMax: 6, unit: 'pt',
        values: { 3: 5, 4: 7, 5: 10, 6: 14 },
        note: '状态抵抗加值。', doc: '§6.2',
    },
    {
        id: 'RESIST_DOWN', name: '抵抗-', cat: 'other', group: 'check',
        type: 'status', sign: 'neg', hook: 'resist_down',
        slots: ['skill'], lvMin: 3, lvMax: 6, unit: 'pt',
        values: { 3: 5, 4: 7, 5: 10, 6: 14 },
        note: '状态抵抗减值（负面）。', doc: '§6.2',
    },

    /* §6.3 生存与减伤（7） */
    {
        id: 'HEAL', name: '回复', cat: 'other', group: 'survive',
        type: 'status', sign: 'pos', hook: 'heal',
        slots: ['skill', 'accessory'], lvMin: 1, lvMax: 6, unit: 'pct_hp',
        values: { 1: 10, 2: 15, 3: 20, 4: 28, 5: 38, 6: 50 },
        note: '按最大生命百分比回复。', doc: '§6.3',
    },
    {
        id: 'SHIELD', name: '护盾', cat: 'other', group: 'survive',
        type: 'status', sign: 'pos', hook: 'shield',
        slots: ['skill'], lvMin: 1, lvMax: 6, unit: 'pct_hp',
        values: { 1: 12, 2: 18, 3: 26, 4: 36, 5: 48, 6: 62 },
        note: '按最大生命百分比生成护盾，先于生命扣除。', doc: '§6.3',
    },
    {
        id: 'FORTIFY', name: '坚固', cat: 'other', group: 'survive',
        type: 'status', sign: 'pos', hook: 'fortify',
        slots: ['skill'], lvMin: 1, lvMax: 6, unit: 'pct',
        values: { 1: 3, 2: 5, 3: 8, 4: 12, 5: 17, 6: 24 },
        note: '限时状态，减伤百分比；装备不得携带。', doc: '§6.3',
    },
    {
        id: 'BLOCK', name: '格挡', cat: 'other', group: 'survive',
        type: 'status', sign: 'pos', hook: 'block',
        slots: ['skill'], lvMin: 2, lvMax: 6, unit: 'pct',
        values: { 2: 45, 3: 55, 4: 65, 5: 72, 6: 80 },
        note: '按次格挡，按百分比减伤；必须写「N 次受击」。', doc: '§6.3',
    },
    {
        id: 'DEFLECT', name: '偏斜', cat: 'other', group: 'survive',
        type: 'status', sign: 'pos', hook: 'deflect',
        slots: ['skill'], lvMin: 2, lvMax: 6, unit: 'pct',
        values: { 2: 45, 3: 55, 4: 65, 5: 72, 6: 80 },
        note: '按次偏斜，按百分比减伤；必须写「N 次受击」。', doc: '§6.3',
    },
    {
        id: 'THORNS', name: '反震', cat: 'other', group: 'survive',
        type: 'status', sign: 'pos', hook: 'thorns',
        slots: ['skill', 'armor'], lvMin: 2, lvMax: 6, unit: 'pct',
        values: { 2: 10, 3: 16, 4: 24, 5: 34, 6: 45 },
        note: '受击时按对方伤害的百分比反弹。', doc: '§6.3',
    },
    {
        id: 'COVER', name: '援护', cat: 'other', group: 'survive',
        type: 'status', sign: 'pos', hook: 'cover',
        slots: ['skill'], lvMin: 3, lvMax: 6, unit: 'pct',
        values: { 3: 20, 4: 30, 5: 40, 6: 50 },
        note: '替存活站序相邻的队友承担伤害的百分比。', doc: '§6.3',
    },

    /* §6.4 触发（2） */
    {
        id: 'COUNTER', name: '反击', cat: 'other', group: 'trigger',
        type: 'status', sign: 'pos', hook: 'counter',
        slots: ['skill'], lvMin: 3, lvMax: 6, unit: 'dmg',
        values: { 3: 55, 4: 130, 5: 320, 6: 750 },
        note: '被攻击后对攻击者进行一次固定点数的反击。', doc: '§6.4',
    },
    {
        id: 'ASSIST', name: '协同', cat: 'other', group: 'trigger',
        type: 'status', sign: 'pos', hook: 'assist',
        slots: ['skill'], lvMin: 3, lvMax: 6, unit: 'dmg',
        values: { 3: 55, 4: 130, 5: 320, 6: 750 },
        note: '同屏友方攻击同一目标时追加固定点数伤害。', doc: '§6.4',
    },

    /* §6.5 必中（1） */
    {
        id: 'SURE_HIT', name: '绝对命中', cat: 'other', group: 'sure',
        type: 'stack', sign: 'pos', hook: 'sure_hit',
        slots: ['skill'], lvMin: 6, lvMax: 6, unit: 'flag',
        values: { 6: 1 },
        note: '该次攻击必定命中，跳过命中检定（等级只有 6）。', doc: '§6.5',
    },
];

/* ============================================================================
   四、汇总与查询
   ============================================================================ */

export const LEXICON = [...counterEntries, ...checkEntries, ...otherEntries];

export const LEXICON_BY_ID = new Map(LEXICON.map(e => [e.id, e]));
export const LEXICON_BY_NAME = new Map(LEXICON.map(e => [e.name, e]));

/** 引擎和卡面共用同一份名称、ID 与等级判定。 */
export function resolveLexRef(input) {
    const key = String(typeof input === 'string' ? input : input?.id || input?.name || '').trim();
    const entry = LEXICON_BY_ID.get(key) || LEXICON_BY_NAME.get(key);
    const lv = Number(input?.lv ?? 1);
    if (!entry || !Number.isInteger(lv) || !usableAt(entry, lv)) return null;
    const out = { id: entry.id, lv };
    const raw = input && typeof input === 'object' ? input.value : undefined;
    const explicit = Number(raw);
    if (raw != null && raw !== '' && Number.isFinite(explicit)) out.value = explicit;
    return out;
}

/** 按组取词条。 */
export function byGroup(group) {
    return LEXICON.filter(e => e.group === group);
}

/** 取某等级的值；该等级无值（未解锁）返回 null。 */
export function valueAt(entry, level) {
    if (!entry || !entry.values) return null;
    const v = entry.values[level];
    return typeof v === 'number' ? v : null;
}

/** 该等级是否可用。 */
export function usableAt(entry, level) {
    return !!entry && level >= entry.lvMin && level <= entry.lvMax && valueAt(entry, level) !== null;
}

/** 该词条能否出现在某部位。 */
export function fitsSlot(entry, slot) {
    if (!entry) return false;
    const s = entry.slots || [];
    return s.includes(slot) || s.includes('any');
}

/** 同一物品内是否冲突（如 镇天 vs 断江）。 */
export function conflicts(a, b) {
    if (!a || !b) return false;
    const list = a.conflictsWith || [];
    return list.includes(b.group);
}

/** 引擎必须实现的结算点（hook）。combat-keeper 缺任一个都算未落地。 */
export const HOOKS = [...new Set(LEXICON.map(e => e.hook))].sort();

/** 自检：数量、区间、值齐备、id 唯一。返回问题数组，空数组即通过。 */
export function assertLexicon() {
    const errs = [];
    const expect = { counter: 30, check: 10, other: 21 };
    const cnt = { counter: 0, check: 0, other: 0 };
    const ids = new Set();
    for (const e of LEXICON) {
        cnt[e.cat] = (cnt[e.cat] || 0) + 1;
        if (ids.has(e.id)) errs.push('重复 id: ' + e.id);
        ids.add(e.id);
        if (!e.name) errs.push('缺 name: ' + e.id);
        if (!TYPES.includes(e.type)) errs.push('type 非法: ' + e.id);
        if (!e.hook) errs.push('缺 hook: ' + e.id);
        if (!(e.lvMin >= 1 && e.lvMax <= 6 && e.lvMin <= e.lvMax)) errs.push('等级区间非法: ' + e.id);
        for (let lv = e.lvMin; lv <= e.lvMax; lv++) {
            if (valueAt(e, lv) === null) errs.push('缺 ' + lv + ' 级值: ' + e.id);
        }
        for (const lv of Object.keys(e.values || {})) {
            const n = Number(lv);
            if (n < e.lvMin || n > e.lvMax) errs.push('值越界: ' + e.id + ' @' + lv);
        }
    }
    for (const k of Object.keys(expect)) {
        if (cnt[k] !== expect[k]) errs.push(k + ' 数量 ' + cnt[k] + ' ≠ ' + expect[k]);
    }
    if (LEXICON.length !== 61) errs.push('总数 ' + LEXICON.length + ' ≠ 61');
    return errs;
}

export default {
    LEXICON_VERSION, LEXICON, LEXICON_BY_ID, LEXICON_BY_NAME, HOOKS,
    TIER_COEF, DMG_POINTS, CHECK_POINTS, ATTR_ELEM, EQUIP_ATTR_HOOKS, equipAttrRange, equipAttrValue,
    byGroup, valueAt, usableAt, fitsSlot, conflicts, assertLexicon,
};
