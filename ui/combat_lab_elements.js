import {gearSlots} from '../src/gear.js';
export {gearSlots};
/**
 * ui/combat_lab_elements.js — 战斗测试台的「元素组合」纯逻辑
 * ============================================================================
 * 只做四件事，全部不碰 DOM / 存档 / 网络：
 *   1. 协议范围表（品质槽位、元素等级上限、基础数值区间）——区间全部取自
 *      《物品技能生成协议_元素组合完整版》与 src/core_numbers.js（单源，不另造数值）。
 *   2. 合法样例生成（随机填充 / 生成合法示例），保证产出的 spec 一定能过校验。
 *   3. 字段校验：元素与载体的组合一律调用正式 resolveElements（src/element_resolver.js），
 *      协议里的载体约束（攻击/动作/被动/装备/消耗品的目标、基础词条、基础数值区间）
 *      在这里补齐可读原因；失败不提交。
 *   4. 把校验通过的 spec 组装成引擎能直接吃的卡形（技能卡 / equip 数组 / items 数组），
 *      字段映射与 src/combat-v7.js 的 createFighter / normalizeCard / actionAffix 对齐。
 *
 * 边界（现有引擎能力，如实列出，不伪造）：
 *   · 动作基础词条走引擎 actionAffix（名称预攻/援护/治疗/迅捷/招架 + 等级Ⅰ–Ⅵ）。
 *   · 装备基础数值由测试台折算进角色基础攻防/资源（引擎本身不吃 equip 的攻防字段，
 *     只吃 fighter.atk / def / hp.max / mp.max / sp.max 与 lex）；
 *     饰品五维检定走引擎已有的 check_up 词条（CHECKUP_*，显式 value 优先于查表）。
 *   · 消耗品基础数值只支持引擎真实可结算的三类：伤害（kind:'atk' + absoluteDamage）、
 *     HP 回复（kind:'heal' + heal）、MP 回复（kind:'heal' + mp）；纯功能 = kind:'act'。
 *     引擎没有 SP 回复字段，SP 回复消耗品会被明确拒绝，不代表整份协议已全部落地。
 *   · 元素组合不会为消耗品追加直接攻击伤害（resolveElements 的 carrier=consumable 已保证）。
 */
import {
    RARITY_SLOTS, RARITY_TIER, ELEMENT_BY_KEY, ATTRIBUTE_TO_ELEMENT,
} from '../src/element_data.js';
import { resolveElements } from '../src/element_resolver.js';
import {
    QUALITIES, EQUIP_ATKDEF, EQUIP_HP, EQUIP_MPSP, TRINKET_CHECK,
    POWER_RANGE, COST_RANGE, ATTR_CN,
} from '../src/core_numbers.js';

/* ------------------------------------------------------------------ 协议范围表 */

export const ROMAN = Object.freeze(['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ']);
export const ELEMENT_KEYS = Object.freeze(['火', '风', '土', '水', '冥']);
export const ATTR_LIST = Object.freeze([
    ['str', '力量'], ['agi', '敏捷'], ['con', '体质'], ['int', '智力'], ['spi', '精神'],
]);
export const ATTR_ELEMENT = Object.freeze({ str: '火', agi: '风', con: '土', int: '水', spi: '冥' });

export const SKILL_KINDS = Object.freeze([['atk', '攻击'], ['act', '动作'], ['passive', '被动']]);
export const CARRIER_OF_KIND = Object.freeze({ atk: 'attack', act: 'action', passive: 'passive' });
export const CORE_FUNCTIONS = Object.freeze(['伤害', '治疗', '控制', '增益', '减益', '功能']);
export const ENEMY_TARGETS = Object.freeze(['单体敌方', '2名敌方', '3名敌方', '全体敌方']);
export const FRIENDLY_TARGETS = Object.freeze(['自身', '单体友方', '2名友方', '全体友方']);
export const ALL_TARGETS = Object.freeze([...FRIENDLY_TARGETS, ...ENEMY_TARGETS, '环境']);
export const TARGETS_OF_KIND = Object.freeze({
    atk: ENEMY_TARGETS,
    act: ALL_TARGETS,
    passive: Object.freeze(['自身']),
});
export const AFFIX_NAMES = Object.freeze(['预攻', '援护', '治疗', '迅捷', '招架']);
/** 协议 §6.1：单体治疗与援护写［单体友方］；其余按各自标签。 */
export const AFFIX_TARGETS = Object.freeze({
    援护: Object.freeze(['单体友方']),
    治疗: Object.freeze(['自身', '单体友方', '2名友方', '全体友方']),
});
export const DAMAGE_TYPES = Object.freeze(['物理', '灼热', '冰冷', '锐风', '磐岩', '幽冥']);

export const EQUIP_SLOTS = Object.freeze([['weapon', '武器'], ['armor', '防具'], ['accessory', '饰品']]);
export const EQUIP_SLOT_LABEL = Object.freeze({ weapon: '武器', armor: '防具', accessory: '饰品' });
export const EQUIP_FORMS = Object.freeze({
    weapon: Object.freeze(['单手剑', '巨斧', '法杖', '弓', '匕首', '枪', '锤']),
    armor: Object.freeze(['重甲', '轻甲', '披风', '盾', '头盔', '靴']),
    accessory: Object.freeze(['戒指', '项链', '护符', '徽章', '手镯']),
});
export const ARMOR_RESOURCE_KINDS = Object.freeze([['hp', 'HP'], ['mp', 'MP'], ['sp', 'SP']]);
export const HEAL_RESOURCE_KINDS = Object.freeze([['hp', 'HP'], ['mp', 'MP']]);
export const UNSUPPORTED_HEAL_RESOURCE = 'SP';

/* 消耗品单次伤害 / 单次回复（协议 §5 表；引擎按绝对值直接结算） */
export const CONSUMABLE_DAMAGE_RANGE = Object.freeze([
    [50, 150], [120, 300], [250, 900], [800, 2250], [2000, 6000], [5000, 12000],
]);
export const CONSUMABLE_HEAL_RANGE = Object.freeze([
    [60, 180], [150, 400], [300, 1000], [900, 2500], [2400, 7000], [6000, 14000],
]);

export { QUALITIES };

export function qualityIndex(quality) {
    const t = RARITY_TIER[String(quality || '').trim()];
    return t ? t - 1 : -1;
}
export function slotsOfQuality(quality) { return RARITY_SLOTS[quality] || 1; }
export function levelCapOfQuality(quality) { return RARITY_TIER[quality] || 1; }
export function midOf(range) { return Array.isArray(range) ? Math.round((range[0] + range[1]) / 2) : 0; }

/** 引擎攻击技能的伤害类型由关联属性映射（协议：关联属性映射的元素名称就是伤害类型）。 */
export function damageTypeOfAttribute(attrKey) {
    const el = ATTR_ELEMENT[attrKey];
    return el && ELEMENT_BY_KEY[el] ? ELEMENT_BY_KEY[el].damageType : '物理';
}

export function skillRanges(quality) {
    const qi = qualityIndex(quality);
    if (qi < 0) return null;
    return { power: POWER_RANGE[qi], cost: COST_RANGE[qi] };
}
export function equipRanges(slot, quality) {
    const qi = qualityIndex(quality);
    if (qi < 0) return null;
    if (slot === 'weapon') return { atk: EQUIP_ATKDEF[qi] };
    if (slot === 'armor') {
        return { def: EQUIP_ATKDEF[qi], resource: qi === 0 ? null : { hp: EQUIP_HP[qi], mp: EQUIP_MPSP[qi], sp: EQUIP_MPSP[qi] } };
    }
    if (slot === 'accessory') return { check: TRINKET_CHECK[qi] };
    return null;
}
export function consumableRanges(quality) {
    const qi = qualityIndex(quality);
    if (qi < 0) return null;
    return { damage: CONSUMABLE_DAMAGE_RANGE[qi], heal: CONSUMABLE_HEAL_RANGE[qi] };
}

/* ------------------------------------------------------------------ 小工具 */

function num(v, d = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
}
function intOrNaN(v) {
    if (v === '' || v == null) return NaN;
    const n = Number(v);
    if (!Number.isFinite(n) || Math.round(n) !== n) return NaN;
    return n;
}
function text(v) { return String(v == null ? '' : v).trim(); }
function fail(errors) {
    const list = errors.filter(Boolean);
    return { ok: false, errors: list, error: list[0] || '校验失败' };
}
function parseAttrKey(raw) {
    const s = text(raw);
    if (ATTR_CN[s]) return s;
    for (const [k, cn] of ATTR_LIST) if (cn === s) return k;
    return '';
}
function parseRomanOrNumber(raw) {
    const s = text(raw);
    const i = ROMAN.indexOf(s);
    if (i >= 0) return i + 1;
    const n = Number(s);
    return Number.isInteger(n) ? n : NaN;
}
export function elementTextOf(elements) {
    return (Array.isArray(elements) ? elements : [])
        .map(e => `${ROMAN[Math.max(0, Math.min(5, (Number(e && e.level) || 1) - 1))]}${e && e.key ? e.key : ''}`)
        .join(' ');
}
export function normalizeElements(elements) {
    if (!Array.isArray(elements)) return [];
    return elements.map(e => ({
        key: text(e && e.key),
        level: Math.max(1, Math.min(6, Math.round(num(e && e.level, 1)))),
    }));
}
/** 品质变化时重排元素槽：多退少补，已有槽的等级原样保留（便于暴露「等级超品质」并给出原因）。 */
export function resizeElements(elements, quality, attribute) {
    const n = slotsOfQuality(quality);
    const cur = (Array.isArray(elements) ? elements : []).slice(0, n).map(e => ({ key: e.key, level: e.level }));
    const firstKey = ATTR_ELEMENT[parseAttrKey(attribute)] || ELEMENT_KEYS[0];
    while (cur.length < n) cur.push({ key: firstKey, level: 1 });
    return cur;
}

/* 随机（确定性 LCG，便于测试复现） */
export function seededRandom(seed) {
    let s = (Number(seed) || 1) >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}
function pick(rand, arr) { return arr[Math.min(arr.length - 1, Math.floor(rand() * arr.length))]; }
function intIn(rand, lo, hi) {
    const a = Math.max(0, Math.ceil(Number(lo) || 0));
    const b = Math.max(a, Math.floor(Number(hi) || a));
    return a + Math.floor(rand() * (b - a + 1));
}
const NAME_A = ['赤', '青', '霜', '磐', '幽', '流', '寂', '岚', '曜', '玄'];
const NAME_B = ['锋', '潮', '阵', '息', '环', '岳', '刃', '雾', '星', '骨'];
const NAME_C = ['击', '术', '式', '咒', '斩', '守', '律', '引'];

function sampleElements(rand, quality, attrKey) {
    const n = slotsOfQuality(quality);
    const cap = levelCapOfQuality(quality);
    const first = ATTR_ELEMENT[attrKey] || '火';
    const out = [{ key: first, level: intIn(rand, 1, cap) }];
    for (let i = 1; i < n; i++) out.push({ key: pick(rand, ELEMENT_KEYS), level: intIn(rand, 1, cap) });
    // 传说 / 神话的五、六个元素至少包含两种不同元素（协议硬规则；resolveElements 也会拒）
    if (n >= 5 && out.every(e => e.key === out[0].key)) {
        const others = ELEMENT_KEYS.filter(k => k !== first);
        out[n - 1] = { key: pick(rand, others), level: intIn(rand, 1, cap) };
    }
    return out;
}

/* ------------------------------------------------------------------ 技能 */

function parseSpecAffix(spec) {
    // 支持：spec.affix = {name, lv}；spec.affixName/affixLv；spec.affixText/basicAffix 文本
    const errors = [];
    let name = '';
    let lv = NaN;
    let count = 0;
    if (spec.affix && typeof spec.affix === 'object') {
        name = text(spec.affix.name);
        lv = parseRomanOrNumber(spec.affix.lv);
        count = name ? 1 : 0;
    }
    if (!name) {
        name = text(spec.affixName);
        if (name) count = 1;
    }
    if (!Number.isFinite(lv)) {
        lv = parseRomanOrNumber(spec.affixLv);
    }
    const rawText = spec.affixText != null && spec.affixText !== '' ? spec.affixText : spec.basicAffix;
    if (rawText != null && rawText !== '') {
        const line = typeof rawText === 'object'
            ? `${text(rawText.lv != null ? rawText.lv : rawText.level)}${text(rawText.name)}`
            : String(rawText);
        const found = line.match(/[ⅠⅡⅢⅣⅤⅥ1-6一二三四五六]\s*(预攻|援护|治疗|迅捷|招架)/g) || [];
        if (found.length > 1) {
            errors.push('动作技能只能有一条基础词条（现在写了 ' + found.length + ' 条）');
            count = found.length;
        } else if (found.length === 1 && !name) {
            const m = found[0].match(/^([ⅠⅡⅢⅣⅤⅥ1-6一二三四五六])\s*(预攻|援护|治疗|迅捷|招架)$/);
            if (m) {
                const table = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
                lv = table[m[1]] || parseRomanOrNumber(m[1]);
                name = m[2];
                count = 1;
            }
        } else if (found.length === 1 && name) {
            count = Math.max(count, 1);
        }
    }
    if (Array.isArray(spec.affixes) && spec.affixes.length > 1) {
        errors.push('动作技能只能有一条基础词条（现在写了 ' + spec.affixes.length + ' 条）');
    }
    return { name, lv, count, errors };
}

function targetProblem(kind, coreFunction, target, affixName) {
    if (kind === 'passive') return target === '自身' ? '' : '被动技能的目标只能是自身';
    if (!ALL_TARGETS.includes(target)) return '目标只能是：' + ALL_TARGETS.join(' / ');
    if (kind === 'atk') {
        if (!ENEMY_TARGETS.includes(target)) return '攻击技能只能用敌方目标（' + ENEMY_TARGETS.join(' / ') + '）';
        return '';
    }
    // kind === 'act'
    if (!CORE_FUNCTIONS.includes(coreFunction)) return '核心功能只能是：' + CORE_FUNCTIONS.join(' / ');
    if (coreFunction === '伤害') return '动作技能的核心功能不要写「伤害」（治疗 / 控制 / 增益 / 减益 / 功能）';
    if (['治疗', '增益'].includes(coreFunction) && !FRIENDLY_TARGETS.includes(target)) {
        return `${coreFunction}动作技能的目标须为友方（${FRIENDLY_TARGETS.join(' / ')}）`;
    }
    if (['控制', '减益'].includes(coreFunction) && !ENEMY_TARGETS.includes(target)) {
        return `${coreFunction}动作技能的目标须为敌方（${ENEMY_TARGETS.join(' / ')}）`;
    }
    if (affixName && AFFIX_TARGETS[affixName] && !AFFIX_TARGETS[affixName].includes(target)) {
        return `基础词条「${affixName}」的目标须为 ${AFFIX_TARGETS[affixName].join(' / ')}`;
    }
    return '';
}

/**
 * 校验并组装元素技能卡（攻击 / 动作 / 被动）。
 * @returns {{ok:boolean, card?:object, effect?:object, errors:string[], error?:string}}
 */
export function resolveSkillSpec(spec = {}) {
    const errors = [];
    const name = text(spec.name);
    if (!name) errors.push('技能要有名称');
    const kind = text(spec.kind);
    if (!['atk', 'act', 'passive'].includes(kind)) errors.push('技能类型必须是 攻击 / 动作 / 被动');
    const quality = text(spec.quality);
    if (!QUALITIES.includes(quality)) errors.push('品质必须是 普通 / 优良 / 稀有 / 史诗 / 传说 / 神话');
    const attrKey = parseAttrKey(spec.attribute);
    if (!attrKey) errors.push('关联属性必须是 力量 / 敏捷 / 体质 / 智力 / 精神');
    const elements = normalizeElements(spec.elements);
    const rawTarget = text(spec.target);
    const target = kind === 'passive' ? '自身' : rawTarget;
    let coreFunction = text(spec.coreFunction);
    if (errors.length) return fail(errors);
    if (kind === 'passive' && rawTarget && rawTarget !== '自身') {
        errors.push('被动技能的目标只能是自身');
    }

    const qi = qualityIndex(quality);
    const power = num(spec.power, 0);
    const costMp = num(spec.costMp, 0);
    const costSp = num(spec.costSp, 0);

    // 核心功能 / 目标 / 基础词条
    if (kind === 'passive') {
        if (coreFunction) errors.push('被动技能不写核心功能（由引擎生成常驻/触发效果）');
        if (power > 0 || costMp > 0 || costSp > 0) errors.push('被动技能不写消耗、威力');
        coreFunction = '功能';
    } else {
        if (!CORE_FUNCTIONS.includes(coreFunction)) errors.push('核心功能只能是：' + CORE_FUNCTIONS.join(' / '));
    }

    const affixParsed = parseSpecAffix(spec);
    errors.push(...affixParsed.errors);
    let affix = null;
    if (kind === 'act') {
        const aName = affixParsed.name;
        const aLv = affixParsed.lv;
        const hasAny = !!aName || (affixParsed.count > 0);
        if (!hasAny) errors.push('动作技能必须且只能写一条基础词条（预攻 / 援护 / 治疗 / 迅捷 / 招架）');
        else if (!AFFIX_NAMES.includes(aName)) errors.push('基础词条名称只能是：' + AFFIX_NAMES.join(' / '));
        else if (!Number.isInteger(aLv) || aLv < 1 || aLv > 6) errors.push('基础词条等级只能是Ⅰ–Ⅵ');
        else if (affixParsed.count === 1) affix = { name: aName, lv: aLv };
    } else if (affixParsed.name || affixParsed.count > 0) {
        errors.push('只有动作技能写基础词条（攻击 / 被动不写）');
    }

    if (kind === 'atk') {
        const pr = POWER_RANGE[qi];
        if (!(power >= pr[0] && power <= pr[1])) {
            errors.push(`攻击技能威力 ${power} 不在「${quality}」区间 ${pr[0]}–${pr[1]}`);
        }
    } else if (kind === 'act' && power > 0) {
        errors.push('动作技能不写威力');
    }
    if (kind === 'atk' || kind === 'act') {
        const paid = (costMp > 0 ? 1 : 0) + (costSp > 0 ? 1 : 0);
        const cr = COST_RANGE[qi];
        if (paid !== 1) errors.push('主动技能消耗只能写 MP 或 SP 二选一');
        else {
            const val = costMp > 0 ? costMp : costSp;
            if (!(val >= cr[0] && val <= cr[1])) {
                errors.push(`技能消耗 ${val} 不在「${quality}」区间 ${cr[0]}–${cr[1]}`);
            }
        }
        const tp = targetProblem(kind, coreFunction, target, affix ? affix.name : '');
        if (tp) errors.push(tp);
    }

    let effect = null;
    try {
        effect = resolveElements({
            elements,
            rarity: quality,
            attribute: ATTR_CN[attrKey],
            coreFunction,
            carrier: CARRIER_OF_KIND[kind],
            targetMode: kind === 'passive' ? '自身' : target,
        });
    } catch (err) {
        errors.push('元素校验未通过：' + (err && err.message ? err.message : String(err)));
    }
    if (effect && effect.valid === false) errors.push(effect.error || '元素组合未识别');
    if (errors.length) return fail(errors);

    const dmgType = damageTypeOfAttribute(attrKey);
    const card = {
        family: 'element',
        template: 'skill',
        name,
        kind,
        quality,
        attribute: ATTR_CN[attrKey],
        attr: attrKey,
        elements: elementTextOf(elements),
        coreFunction,
        target: kind === 'passive' ? '自身' : target,
        tags: [
            ATTR_CN[attrKey],
            kind === 'passive' ? '自身' : target,
            ...(kind === 'passive' ? [] : [`核心功能：${coreFunction}`]),
            ...(kind === 'atk' ? [`威力：${power}`] : []),
        ],
        resolvedEffect: effect,
        hasElementData: true,
        power: kind === 'atk' ? power : 0,
        mp: Math.max(0, costMp),
        sp: Math.max(0, costSp),
        costMp: Math.max(0, costMp),
        costSp: Math.max(0, costSp),
        cd: Math.max(0, num(spec.cd, 0)),
        uses: Math.max(0, num(spec.uses, 0)),
    };
    if (kind === 'atk') {
        card.pct = 1;
        card.hits = 1;
        card.dmgType = dmgType;
        card.effectText = `对［${target}］造成［100%${dmgType}伤害］`;
    }
    if (kind === 'act') {
        const affixText = `${ROMAN[affix.lv - 1]}${affix.name}`;
        card.basicAffix = affixText;
        card.basicAffixText = affixText;
        card.affixName = affix.name;
        card.affixLv = affix.lv;
        card.effectText = `基础词条：［${affixText}］`;
        card.dmgType = null;
    }
    if (kind === 'passive') card.passive = true;
    return { ok: true, card, effect, errors: [] };
}

/* ------------------------------------------------------------------ 装备 */

export function defaultEquipBase(slot, quality) {
    const qi = qualityIndex(quality);
    if (qi < 0) return {};
    if (slot === 'weapon') return { atk: midOf(EQUIP_ATKDEF[qi]) };
    if (slot === 'armor') {
        return {
            def: midOf(EQUIP_ATKDEF[qi]),
            resourceKind: qi === 0 ? '' : 'hp',
            resourceVal: qi === 0 ? 0 : midOf(EQUIP_HP[qi]),
        };
    }
    if (slot === 'accessory') return { checkAttr: 'str', checkVal: midOf(TRINKET_CHECK[qi]) };
    return {};
}

/**
 * 校验并组装装备卡（equip 数组用）。不生成领域/法则/权柄，也不生成额外技能。
 * spec: {name, slot:'weapon'|'armor'|'accessory', form, quality, attribute, elements,
 *        atk | def + resourceKind + resourceVal | checkAttr + checkVal}
 */
export function resolveEquipSpec(spec = {}) {
    const errors = [];
    const name = text(spec.name);
    if (!name) errors.push('装备要有名称');
    const slot = text(spec.slot);
    if (!EQUIP_SLOT_LABEL[slot]) errors.push('装备槽位必须是 武器 / 防具 / 饰品');
    const form = text(spec.form || spec.type);
    if (slot && EQUIP_SLOT_LABEL[slot] && !(EQUIP_FORMS[slot] || []).includes(form)) {
        errors.push(`装备形态须为「${EQUIP_SLOT_LABEL[slot]}」可识别形态：${(EQUIP_FORMS[slot] || []).join(' / ')}`);
    }
    const quality = text(spec.quality);
    if (!QUALITIES.includes(quality)) errors.push('品质必须是 普通 / 优良 / 稀有 / 史诗 / 传说 / 神话');
    const attrKey = parseAttrKey(spec.attribute);
    if (!attrKey) errors.push('关联属性必须是 力量 / 敏捷 / 体质 / 智力 / 精神');
    if (text(spec.coreFunction) || text(spec.target) || num(spec.power, 0) > 0
        || num(spec.costMp, 0) > 0 || num(spec.costSp, 0) > 0) {
        errors.push('装备不写消耗 / 目标 / 核心功能 / 威力');
    }
    if (errors.length) return fail(errors);

    const qi = qualityIndex(quality);
    const elements = normalizeElements(spec.elements);
    let base = {};
    let baseText = '';
    if (slot === 'weapon') {
        const range = EQUIP_ATKDEF[qi];
        const atk = intOrNaN(spec.atk);
        if (!Number.isFinite(atk) || atk < range[0] || atk > range[1]) {
            errors.push(`武器攻击须为整数且在「${quality}」区间 ${range[0]}–${range[1]}`);
        } else {
            base = { atk };
            baseText = `［攻击：${atk}］`;
        }
    } else if (slot === 'armor') {
        const range = EQUIP_ATKDEF[qi];
        const def = intOrNaN(spec.def);
        if (!Number.isFinite(def) || def < range[0] || def > range[1]) {
            errors.push(`防具防御须为整数且在「${quality}」区间 ${range[0]}–${range[1]}`);
        }
        const rKind = text(spec.resourceKind);
        const rVal = intOrNaN(spec.resourceVal);
        if (qi === 0) {
            if (rKind || (Number.isFinite(rVal) && rVal > 0)) errors.push('普通防具只写［防御：N］，不写 HP / MP / SP');
            else if (Number.isFinite(def)) { base = { def }; baseText = `［防御：${def}］`; }
        } else if (!['hp', 'mp', 'sp'].includes(rKind)) {
            errors.push('优良及以上防具必须写一条 HP / MP / SP 基础（三选一）');
        } else {
            const rr = rKind === 'hp' ? EQUIP_HP[qi] : EQUIP_MPSP[qi];
            if (!Number.isFinite(rVal) || rVal < rr[0] || rVal > rr[1]) {
                errors.push(`防具 ${rKind.toUpperCase()} 基础须为整数且在「${quality}」区间 ${rr[0]}–${rr[1]}`);
            } else if (Number.isFinite(def)) {
                base = { def, [rKind]: rVal };
                baseText = `［防御：${def}］［${rKind.toUpperCase()}：+${rVal}］`;
            }
        }
    } else if (slot === 'accessory') {
        const range = TRINKET_CHECK[qi];
        const checkAttr = parseAttrKey(spec.checkAttr);
        if (!checkAttr) errors.push('饰品检定必须写明具体五维（力量 / 敏捷 / 体质 / 智力 / 精神）');
        const checkVal = intOrNaN(spec.checkVal);
        if (!Number.isFinite(checkVal) || checkVal < range[0] || checkVal > range[1]) {
            errors.push(`饰品检定须为整数且在「${quality}」区间 +${range[0]}~+${range[1]}`);
        }
        if (checkAttr && Number.isFinite(checkVal)) {
            base = { check: checkVal, checkAttr, checkName: ATTR_CN[checkAttr] };
            baseText = `［${ATTR_CN[checkAttr]}检定：+${checkVal}］`;
        }
    }
    if (errors.length) return fail(errors);

    let effect = null;
    try {
        effect = resolveElements({
            elements,
            rarity: quality,
            attribute: ATTR_CN[attrKey],
            carrier: slot,
            targetMode: 'self',
        });
    } catch (err) {
        errors.push('元素校验未通过：' + (err && err.message ? err.message : String(err)));
    }
    if (effect && effect.valid === false) errors.push(effect.error || '元素组合未识别');
    if (effect && (effect.rank || (effect.domain && effect.domain.eligible))) {
        errors.push('装备不生成领域 / 法则 / 权柄');
    }
    if (errors.length) return fail(errors);

    const card = {
        family: 'element',
        template: 'equip',
        name,
        slot,
        type: form,
        form,
        quality,
        attribute: ATTR_CN[attrKey],
        attr: attrKey,
        tags: [ATTR_CN[attrKey]],
        elements: elementTextOf(elements),
        base,
        baseText,
        desc: baseText+'\n'+effect.summary,
        resolvedEffect: effect,
        hasElementData: true,
    };
    if (slot === 'weapon') { card.atk = base.atk; }
    if (slot === 'armor') {
        card.def = base.def;
        if (base.hp != null) card.hp = base.hp;
        if (base.mp != null) card.mp = base.mp;
        if (base.sp != null) card.sp = base.sp;
    }
    if (slot === 'accessory') {
        card.check = base.check;
        card.checkAttr = base.checkAttr;
        card.checkName = base.checkName;
    }
    return { ok: true, card, effect, errors: [] };
}

/**
 * 已选装备卡的合计：基础攻防/资源 + 饰品五维检定（check_up 词条，显式 value）。
 * 与引擎口径一致：check_up 走 attrBonus；武器攻击/防具防御与 HP·MP·SP 由测试台折算进单位字段。
 */
export function equipBonusOf(cards) {
    const out = { atk: 0, def: 0, hp: 0, mp: 0, sp: 0, lex: [], lines: [] };
    (Array.isArray(cards) ? cards : []).forEach(card => {
        if (!card) return;
        if (card.slot === 'weapon' && num(card.atk) > 0) {
            out.atk += num(card.atk);
            out.lines.push(`${card.name} 攻击 +${num(card.atk)}`);
        } else if (card.slot === 'armor') {
            if (num(card.def) > 0) { out.def += num(card.def); out.lines.push(`${card.name} 防御 +${num(card.def)}`); }
            ['hp', 'mp', 'sp'].forEach(k => {
                if (num(card[k]) > 0) { out[k] += num(card[k]); out.lines.push(`${card.name} ${k.toUpperCase()} +${num(card[k])}`); }
            });
        } else if (card.slot === 'accessory' && num(card.check) > 0) {
            const key = card.checkAttr;
            const lexId = 'CHECKUP_' + (key === 'spi' ? 'PER' : String(key).toUpperCase());
            out.lex.push({ id: lexId, lv: 2, value: Math.round(num(card.check)) });
            out.lines.push(`${card.name} ${ATTR_CN[key] || key}检定 +${num(card.check)}`);
        }
    });
    return out;
}

/* ------------------------------------------------------------------ 道具（消耗品） */

function consumableKindOf(coreFunction) {
    if (coreFunction === '伤害') return 'damage';
    if (coreFunction === '治疗') return 'heal';
    return 'none';
}
function consumableTargetProblem(coreFunction, target) {
    if (!ALL_TARGETS.includes(target)) return '目标只能是：' + ALL_TARGETS.join(' / ');
    if (['伤害', '控制', '减益'].includes(coreFunction) && !ENEMY_TARGETS.includes(target)) {
        return `${coreFunction}消耗品的目标须为敌方（${ENEMY_TARGETS.join(' / ')}）`;
    }
    if (['治疗', '增益'].includes(coreFunction) && !FRIENDLY_TARGETS.includes(target)) {
        return `${coreFunction}消耗品的目标须为友方（${FRIENDLY_TARGETS.join(' / ')}）`;
    }
    return '';
}

/**
 * 校验并组装道具（消耗品）卡（items 数组用）。
 * spec: {name, quality, attribute, target, coreFunction, elements,
 *        damageType?, amount?, healKind?, uses, qty}
 * 纯功能（控制/增益/减益/功能）不写基础数值。
 */
export function resolveConsumableSpec(spec = {}) {
    const errors = [];
    const name = text(spec.name);
    if (!name) errors.push('道具要有名称');
    const quality = text(spec.quality);
    if (!QUALITIES.includes(quality)) errors.push('品质必须是 普通 / 优良 / 稀有 / 史诗 / 传说 / 神话');
    const attrKey = parseAttrKey(spec.attribute);
    if (!attrKey) errors.push('关联属性必须是 力量 / 敏捷 / 体质 / 智力 / 精神');
    const coreFunction = text(spec.coreFunction);
    if (!CORE_FUNCTIONS.includes(coreFunction)) errors.push('核心功能只能是：' + CORE_FUNCTIONS.join(' / '));
    const target = text(spec.target);
    const uses = intOrNaN(spec.uses == null || spec.uses === '' ? 1 : spec.uses);
    if (!Number.isFinite(uses) || uses < 1) errors.push('本场使用次数须为 ≥1 的整数');
    const qty = intOrNaN(spec.qty == null || spec.qty === '' ? 1 : spec.qty);
    if (!Number.isFinite(qty) || qty < 1) errors.push('数量须为 ≥1 的整数');
    if (errors.length) return fail(errors);

    const tp = consumableTargetProblem(coreFunction, target);
    if (tp) errors.push(tp);
    const qi = qualityIndex(quality);
    const kind = consumableKindOf(coreFunction);
    const elements = normalizeElements(spec.elements);
    let amount = 0;
    let damageType = '';
    let healKind = '';
    if (kind === 'damage') {
        const range = CONSUMABLE_DAMAGE_RANGE[qi];
        damageType = text(spec.damageType) || damageTypeOfAttribute(attrKey);
        if (!DAMAGE_TYPES.includes(damageType)) errors.push('伤害类型只能是：' + DAMAGE_TYPES.join(' / '));
        const v = intOrNaN(spec.amount);
        if (!Number.isFinite(v) || v < range[0] || v > range[1]) {
            errors.push(`消耗品单次伤害须为整数且在「${quality}」区间 ${range[0]}–${range[1]}`);
        } else amount = v;
    } else if (kind === 'heal') {
        const range = CONSUMABLE_HEAL_RANGE[qi];
        healKind = text(spec.healKind) || 'hp';
        if (healKind === UNSUPPORTED_HEAL_RESOURCE) {
            errors.push('现有战斗引擎没有 SP 回复字段：消耗品暂不支持 SP 回复（HP / MP 可真实结算）');
        } else if (!['hp', 'mp'].includes(healKind)) {
            errors.push('回复类型只能是 HP 或 MP（SP 现有引擎无字段）');
        }
        const v = intOrNaN(spec.amount);
        if (!Number.isFinite(v) || v < range[0] || v > range[1]) {
            errors.push(`消耗品单次回复须为整数且在「${quality}」区间 ${range[0]}–${range[1]}`);
        } else amount = v;
    } else {
        if (num(spec.amount, 0) > 0) errors.push('纯功能消耗品不写数值效果行（元素组合生成效果）');
    }

    let effect = null;
    try {
        effect = resolveElements({
            elements,
            rarity: quality,
            attribute: ATTR_CN[attrKey],
            coreFunction,
            carrier: 'consumable',
            targetMode: target,
        });
    } catch (err) {
        errors.push('元素校验未通过：' + (err && err.message ? err.message : String(err)));
    }
    if (effect && effect.valid === false) errors.push(effect.error || '元素组合未识别');
    if (effect && (effect.rank || (effect.domain && effect.domain.eligible))) {
        errors.push('消耗品不生成领域 / 法则 / 权柄');
    }
    if (errors.length) return fail(errors);

    const card = {
        family: 'element',
        template: 'consumable',
        name,
        item: true,
        quality,
        attribute: ATTR_CN[attrKey],
        attr: attrKey,
        elements: elementTextOf(elements),
        coreFunction,
        target,
        tags: [ATTR_CN[attrKey], target, `核心功能：${coreFunction}`],
        uses,
        qty,
        count: qty,
        mp: 0,
        sp: 0,
        resolvedEffect: effect,
        hasElementData: true,
    };
    if (kind === 'damage') {
        card.kind = 'atk';
        card.absoluteDamage = amount;
        card.dmgType = damageType;
        card.pct = 1;
        card.hits = 1;
        card.effectText = `对［${target}］造成［${amount}点${damageType}伤害］`;
    } else if (kind === 'heal') {
        card.kind = 'heal';
        card.amount = amount;
        card.healKind = healKind;
        if (healKind === 'hp') card.heal = amount;
        if (healKind === 'mp') card.mp = amount;
        card.effectText = `恢复［${amount}点${healKind === 'hp' ? '生命' : 'MP'}］`;
    } else {
        card.kind = 'act';
        card.effectText = '纯功能（元素组合生成效果）';
    }
    return { ok: true, card, effect, errors: [] };
}

/* ------------------------------------------------------------------ 合法样例 */

function trySample(build, check, seed, attempts = 12) {
    let last = null;
    for (let k = 0; k < attempts; k++) {
        const spec = build(seed + k * 7919);
        const r = check(spec);
        if (r.ok) return { spec, result: r };
        last = { spec, result: r };
    }
    return last || { spec: null, result: null };
}

function buildSkillSample(seed, overrides = {}) {
    const rand = seededRandom(seed);
    const quality = QUALITIES.includes(overrides.quality) ? overrides.quality : pick(rand, QUALITIES);
    const kind = ['atk', 'act', 'passive'].includes(overrides.kind) ? overrides.kind : pick(rand, ['atk', 'act', 'passive']);
    const attrKey = parseAttrKey(overrides.attribute) || pick(rand, ['str', 'agi', 'con', 'int', 'spi']);
    const qi = qualityIndex(quality);
    const elements = sampleElements(rand, quality, attrKey);
    const name = text(overrides.name) || (pick(rand, NAME_A) + pick(rand, NAME_B) + pick(rand, NAME_C));
    const spec = {
        family: 'element', template: 'skill', name, kind, quality, attribute: attrKey,
        coreFunction: '', target: '', power: 0, costMp: 0, costSp: 0,
        elements, cd: 0, uses: 0,
    };
    if (kind === 'atk') {
        spec.coreFunction = pick(rand, ['伤害', '伤害', '伤害', '控制', '增益', '减益', '功能']);
        spec.target = pick(rand, ENEMY_TARGETS);
        spec.power = intIn(rand, POWER_RANGE[qi][0], POWER_RANGE[qi][1]);
        if (rand() < 0.5) spec.costMp = intIn(rand, COST_RANGE[qi][0], COST_RANGE[qi][1]);
        else spec.costSp = intIn(rand, COST_RANGE[qi][0], COST_RANGE[qi][1]);
    } else if (kind === 'act') {
        const affixName = pick(rand, AFFIX_NAMES);
        spec.affix = { name: affixName, lv: intIn(rand, 1, 6) };
        spec.coreFunction = pick(rand, ['治疗', '控制', '增益', '减益', '功能']);
        if (affixName === '援护') spec.target = '单体友方';
        else if (affixName === '治疗') spec.target = pick(rand, FRIENDLY_TARGETS);
        else if (['治疗', '增益'].includes(spec.coreFunction)) spec.target = pick(rand, FRIENDLY_TARGETS);
        else if (['控制', '减益'].includes(spec.coreFunction)) spec.target = pick(rand, ENEMY_TARGETS);
        else spec.target = pick(rand, ALL_TARGETS);
        if (rand() < 0.5) spec.costMp = intIn(rand, COST_RANGE[qi][0], COST_RANGE[qi][1]);
        else spec.costSp = intIn(rand, COST_RANGE[qi][0], COST_RANGE[qi][1]);
    } else {
        spec.coreFunction = '';
        spec.target = '自身';
    }
    return spec;
}

/** 生成一条合法元素技能 spec；overrides 可固定 quality / kind / attribute / name。 */
export function sampleElementSkillSpec(seed, overrides = {}) {
    const t = trySample(s => buildSkillSample(s, overrides), resolveSkillSpec, Number(seed) || 1);
    return t.spec;
}

function buildEquipSample(seed, overrides = {}) {
    const rand = seededRandom(seed);
    const slot = EQUIP_SLOT_LABEL[overrides.slot] ? overrides.slot : pick(rand, ['weapon', 'armor', 'accessory']);
    const quality = QUALITIES.includes(overrides.quality) ? overrides.quality : pick(rand, QUALITIES);
    const attrKey = parseAttrKey(overrides.attribute) || pick(rand, ['str', 'agi', 'con', 'int', 'spi']);
    const qi = qualityIndex(quality);
    const form = EQUIP_FORMS[slot][Math.floor(rand() * EQUIP_FORMS[slot].length)];
    const elements = sampleElements(rand, quality, attrKey).slice(0,gearSlots(slot,qi+1));
    const name = text(overrides.name) || (pick(rand,['白鸦骑士的','雾港的','圣堂守卫的','黑蔷薇的','暮钟修院的']) + form);
    const spec = {
        family: 'element', template: 'equip', name, slot, form, quality, attribute: attrKey, elements,
    };
    if (slot === 'weapon') {
        spec.atk = intIn(rand, EQUIP_ATKDEF[qi][0], EQUIP_ATKDEF[qi][1]);
    } else if (slot === 'armor') {
        spec.def = intIn(rand, EQUIP_ATKDEF[qi][0], EQUIP_ATKDEF[qi][1]);
        if (qi > 0) {
            const rKind = pick(rand, ['hp', 'mp', 'sp']);
            spec.resourceKind = rKind;
            const rr = rKind === 'hp' ? EQUIP_HP[qi] : EQUIP_MPSP[qi];
            spec.resourceVal = intIn(rand, rr[0], rr[1]);
        }
    } else {
        spec.checkAttr = pick(rand, ['str', 'agi', 'con', 'int', 'spi']);
        spec.checkVal = intIn(rand, TRINKET_CHECK[qi][0], TRINKET_CHECK[qi][1]);
    }
    return spec;
}

export function sampleEquipSpec(seed, overrides = {}) {
    const t = trySample(s => buildEquipSample(s, overrides), resolveEquipSpec, Number(seed) || 1);
    return t.spec;
}

function buildConsumableSample(seed, overrides = {}) {
    const rand = seededRandom(seed);
    const quality = QUALITIES.includes(overrides.quality) ? overrides.quality : pick(rand, QUALITIES);
    const attrKey = parseAttrKey(overrides.attribute) || pick(rand, ['str', 'agi', 'con', 'int', 'spi']);
    const qi = qualityIndex(quality);
    const elements = sampleElements(rand, quality, attrKey);
    const coreFunction = CORE_FUNCTIONS.includes(overrides.coreFunction)
        ? overrides.coreFunction : pick(rand, CORE_FUNCTIONS);
    const name = text(overrides.name) || (pick(rand, NAME_A) + pick(rand, NAME_B) + pick(rand, NAME_C));
    const spec = {
        family: 'element', template: 'consumable', name, quality, attribute: attrKey,
        coreFunction, target: '', elements, uses: 1, qty: 1,
    };
    if (coreFunction === '伤害') {
        spec.damageType = damageTypeOfAttribute(attrKey);
        spec.amount = intIn(rand, CONSUMABLE_DAMAGE_RANGE[qi][0], CONSUMABLE_DAMAGE_RANGE[qi][1]);
        spec.target = pick(rand, ENEMY_TARGETS);
    } else if (coreFunction === '治疗') {
        spec.healKind = pick(rand, ['hp', 'mp']);
        spec.amount = intIn(rand, CONSUMABLE_HEAL_RANGE[qi][0], CONSUMABLE_HEAL_RANGE[qi][1]);
        spec.target = pick(rand, ['自身', '自身', '单体友方', '全体友方']);
    } else {
        if (['控制', '减益'].includes(coreFunction)) spec.target = pick(rand, ENEMY_TARGETS);
        else if (coreFunction === '增益') spec.target = pick(rand, FRIENDLY_TARGETS);
        else spec.target = pick(rand, ALL_TARGETS);
    }
    return spec;
}

export function sampleConsumableSpec(seed, overrides = {}) {
    const t = trySample(s => buildConsumableSample(s, overrides), resolveConsumableSpec, Number(seed) || 1);
    return t.spec;
}

export default {
    QUALITIES, ROMAN, ELEMENT_KEYS, ATTR_LIST, ATTR_ELEMENT, SKILL_KINDS, CARRIER_OF_KIND, CORE_FUNCTIONS,
    ENEMY_TARGETS, FRIENDLY_TARGETS, ALL_TARGETS, TARGETS_OF_KIND, AFFIX_NAMES, AFFIX_TARGETS,
    DAMAGE_TYPES, EQUIP_SLOTS, EQUIP_SLOT_LABEL, EQUIP_FORMS, ARMOR_RESOURCE_KINDS,
    HEAL_RESOURCE_KINDS, CONSUMABLE_DAMAGE_RANGE, CONSUMABLE_HEAL_RANGE,
    qualityIndex, slotsOfQuality, levelCapOfQuality, midOf, damageTypeOfAttribute,
    skillRanges, equipRanges, consumableRanges, elementTextOf, normalizeElements, resizeElements,
    defaultEquipBase, resolveSkillSpec, resolveEquipSpec, resolveConsumableSpec, equipBonusOf,
    sampleElementSkillSpec, sampleEquipSpec, sampleConsumableSpec, seededRandom,
};
