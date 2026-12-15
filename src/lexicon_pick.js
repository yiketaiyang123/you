/**
 * src/lexicon_pick.js — 从 61 条词条库里抽词缀
 * ============================================================================
 * 生成侧唯一入口：物品/技能要带哪些词条、几级、写什么文本，全部由这里决定。
 * 旧 item-keeper 的 EFFECT_POOL(18) / FLAT_RANGES / CHECK_RANGES 已废，别再回去用。
 *
 * 规则（对齐 `docs/战斗词条表.md` v1.10）：
 *   · 部位白名单（fitsSlot）
 *   · 等级 ≤ 品质等级，且 ≥ ⌈品质等级/2⌉（但不得低于词条 lvMin）
 *   · 同一物品内不得出现同名词条（跨行也不行）
 *   · 镇天不与断江/乱星并存；拒潮与汲川互斥
 *   · 「属性类/加值类」进 mods 位，「状态类/触发类」进 effects 位
 */

import {
    LEXICON, LEXICON_BY_ID, valueAt, fitsSlot, usableAt,
    EQUIP_ATTR_HOOKS, equipAttrRange, equipAttrValue,
} from './lexicon_data.js';

export const QUALITY_LEVEL = { 普通: 1, 优良: 2, 稀有: 3, 史诗: 4, 传说: 5, 神话: 6 };

/** 加值/属性型（占 mods 位）。负面检定（××检定-）是状态，归 effects。 */
const MOD_HOOKS = new Set([
    'check_up', 'hit_up', 'eva_up', 'init_up', 'resist_up',
    'flat_dmg', 'true_dmg', 'armor_pen', 'ignore_shield', 'sure_hit',
]);

/** 状态/触发型（占 effects 位）。 */
const EFF_HOOKS = new Set([
    'heal', 'shield', 'dot_pct', 'block', 'deflect', 'thorns', 'cover',
    'counter', 'assist', 'fortify',
    'guard_shield', 'guard_heal',
    'interrupt_action', 'disrupt_attack', 'suppress_both',
    'check_down', 'hit_down', 'eva_down', 'resist_down',
]);

/** 品质 → 词条等级。等级 = 品质等级，且不得越过该词条的上下限。 */
export function levelFor(entry, qualityLv) {
    if (!entry || qualityLv < entry.lvMin) return null;   // 品质不够，这条抽不到
    const lv = Math.min(entry.lvMax, qualityLv);
    return usableAt(entry, lv) ? lv : null;
}

function isMod(entry) { return MOD_HOOKS.has(entry.hook) || (entry.type === 'attr' && !EFF_HOOKS.has(entry.hook)); }
function isEff(entry) { return EFF_HOOKS.has(entry.hook) || entry.type === 'status'; }

/** 展示文本：短名 + 该等级数值（给 UI / 注入用，不参与结算）。 */
export function textOf(entry, lv, valueOverride) {
    const v = valueOverride != null ? valueOverride : valueAt(entry, lv);
    if (v === null) return entry.name;
    const u = entry.unit === 'pct_hp' ? '% 最大生命'
        : entry.unit === 'pct' ? '%'
        : entry.unit === 'pt' ? ' 点'
        : entry.unit === 'dmg' ? ' 点'
        : '';
    return entry.name + ' ' + v + u;
}

/**
 * 材料特性 → 属性倾向。
 * 协议：成品词条「从主材、副材的特性延伸，体现投入物的元素、性质与用途」。
 * 冰寒 → 智力（凝霜系）· 火炎 → 力量（燎原系）· 风雷 → 敏捷（裂空系）
 * 岩钢 → 体质（撼岳系）· 幽魂 → 精神（幽泉系）
 */
const HINT_MAP = [
    { re: /冰|寒|霜|雪|冷|冻/, attr: 'int' },
    { re: /火|炎|灼|热|焰|燃/, attr: 'str' },
    { re: /雷|风|疾|锐|电|迅/, attr: 'agi' },
    { re: /岩|土|钢|坚|铁|石|厚/, attr: 'con' },
    { re: /魂|幽|暗|冥|影|灵/, attr: 'per' },
];

export function attrHint(traits) {
    const out = new Set();
    (traits || []).forEach(t => {
        const s = String(t || '');
        HINT_MAP.forEach(m => { if (m.re.test(s)) out.add(m.attr); });
    });
    return out;
}

/** 冲突检查（同名词条 / 镇天与断江乱星 / 拒潮与汲川）。 */
function conflictWith(picked, entry) {
    if (picked.some(p => p.name === entry.name)) return true;
    const groups = new Set(picked.map(p => p.__group));
    if (entry.group === 'zhentian' && (groups.has('duanjiang') || groups.has('luanxing'))) return true;
    if ((entry.group === 'duanjiang' || entry.group === 'luanxing') && groups.has('zhentian')) return true;
    if (entry.group === 'juchao' && groups.has('jichuan')) return true;
    if (entry.group === 'jichuan' && groups.has('juchao')) return true;
    return false;
}

/**
 * 组合约束（协议）：同一件物品/技能内不得出现同名词条；镇天不与断江/乱星并存；
 * 拒潮与汲川二选一。
 * 与抽词缀用的是同一套判定（conflictWith），这里只是把它开放给校验与测试，
 * 免得规则有两份实现、两处漂移。
 * @param {Array<string|object>} list 词条 id 或词条对象
 * @returns {string[]} 违规说明（空数组 = 合规）
 */
export function lexiconConflicts(list) {
    const errs = [];
    const picked = [];
    (Array.isArray(list) ? list : []).forEach(it => {
        // 入参可以是 id、{id,lv}（引擎里的词条形状）或词条对象本身
        const e = typeof it === 'string' ? LEXICON_BY_ID.get(it)
            : (it && it.entry) ? it.entry
            : (it && it.id && LEXICON_BY_ID.get(it.id)) ? LEXICON_BY_ID.get(it.id)
            : it;
        if (!e || !e.id || !e.name) return;
        if (picked.some(p => p.name === e.name)) {
            errs.push('同名词条重复：' + e.name);
        } else if (conflictWith(picked, e)) {
            errs.push('词条冲突：' + e.name + '（镇天不与断江/乱星并存；拒潮与汲川二选一）');
        }
        picked.push({ name: e.name, __group: e.group });
    });
    return errs;
}

/**
 * 抽词缀。
 * @param {object} o
 * @param {string|number} o.quality  品质名（普通…神话）或 1–6
 * @param {string} o.slot            weapon | armor | accessory | skill | item
 * @param {number} o.count           要几条
 * @param {function} o.rng           0–1 随机源（注入，便于测试）
 * @param {'mod'|'effect'|'any'} [o.mode='any']
 * @returns {Array<{id,name,lv,text,unit,value,type,hook}>}
 */
export function pickLexicon(o) {
    const op = o || {};
    const qLv = typeof op.quality === 'number' ? op.quality : (QUALITY_LEVEL[op.quality] || 1);
    const slot = String(op.slot || 'skill');
    const mode = op.mode || 'any';
    const count = Math.max(0, Number(op.count) || 0);
    const rng = typeof op.rng === 'function' ? op.rng : Math.random;
    const equipSlot = slot === 'weapon' || slot === 'armor' || slot === 'accessory' || slot === 'trinket';

    let pool = LEXICON.filter(e => {
        if (!fitsSlot(e, slot)) return false;
        if (equipSlot && EQUIP_ATTR_HOOKS.has(e.hook) && !equipAttrRange(e, qLv)) return false;
        if (mode === 'mod' && !isMod(e)) return false;
        if (mode === 'effect' && !isEff(e)) return false;
        return levelFor(e, qLv) !== null;
    });

    // 高明品质优先出高档词条：权重 2^(-|lv - 品质级|)
    const weighted = pool.map(e => {
        const lv = levelFor(e, qLv);
        const boost = (op.hint && op.hint.has(e.attr)) ? 3 : 1;
        return { e, lv, w: Math.pow(2, -Math.abs(lv - qLv)) * boost };
    }).filter(x => x.lv !== null);

    const picked = [];
    while (picked.length < count && weighted.length) {
        let total = 0;
        for (const it of weighted) total += it.w;
        if (total <= 0) break;
        let r = rng() * total, idx = 0;
        for (; idx < weighted.length; idx++) {
            r -= weighted[idx].w;
            if (r <= 0) break;
        }
        if (idx >= weighted.length) idx = weighted.length - 1;
        const cand = weighted.splice(idx, 1)[0];
        if (conflictWith(picked, cand.e)) continue;
        const value = equipSlot && EQUIP_ATTR_HOOKS.has(cand.e.hook)
            ? equipAttrValue(cand.e, qLv)
            : valueAt(cand.e, cand.lv);
        picked.push({
            id: cand.e.id,
            name: cand.e.name,
            lv: cand.lv,
            text: textOf(cand.e, cand.lv, value),
            unit: cand.e.unit,
            value,
            type: cand.e.type,
            hook: cand.e.hook,
            __group: cand.e.group,
        });
    }
    return picked.map(({ __group, ...rest }) => rest);
}

/** 只取给战斗用的最小结构：[{id, lv}]。 */
export function toLexList(picked) {
    return (picked || []).map(p => ({ id: p.id, lv: p.lv }));
}

export default { pickLexicon, toLexList, levelFor, textOf, attrHint, lexiconConflicts, QUALITY_LEVEL };
