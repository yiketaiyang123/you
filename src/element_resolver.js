import {buildGear,gearSlots,isGear} from './gear.js';
/**
 * src/element_resolver.js — 元素文本 → ResolvedEffect
 * ============================================================================
 * 步骤：解析元素文本 → 校验首元素/槽位/品质 → 归一化组合 → 等级求和 →
 *       查组合名称与流派 → 按核心功能与载体生成效果链 → 组装 ResolvedEffect。
 *
 * 失败不静默：无法识别的组合/非法槽位/首元素不符都抛错，调用方转成
 * ResolvedEffect.valid=false（UI 显示「元素组合未识别」），不允许按普通攻击放行。
 */
import {
    ELEMENT_BY_KEY, ELEMENT_TO_ATTRIBUTE, ELEMENT_ALIAS, ATTRIBUTE_TO_ELEMENT, ATTRIBUTE_KEY_TO_CN,
    RARITY_SLOTS, COMBINATIONS, ELEMENTS,
} from './element_data.js';
import {
    canonicalKey, normalizeCarrier, isNonCombatCarrier, normalizeCoreFunction,
    mechanicsFor, numbersFor, buildOps, buildChainEntry, buildDomainInfo, rankOf,
} from './element_effects.js';
import { createResolvedEffect, elementText, resolvedError, ELEMENT_RULE_VERSION } from './resolved_effect.js';

const LEVELS = Object.freeze({
    'Ⅰ': 1, 'Ⅱ': 2, 'Ⅲ': 3, 'Ⅳ': 4, 'Ⅴ': 5, 'Ⅵ': 6,
    '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6,
    '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6,
});
const LEVEL_CHARS = 'ⅠⅡⅢⅣⅤⅥ一二三四五六1-6';
const KEY_SOURCE = '灼热|锐风|磐岩|冰冷|幽冥|火|风|土|水|冥|fire|wind|earth|water|void';
const TOKEN_RE = new RegExp(`^([${LEVEL_CHARS}]+)?\\s*(${KEY_SOURCE})\\s*([${LEVEL_CHARS}]+)?$`, 'i');
const TOKEN_GLOBAL_RE = new RegExp(`([${LEVEL_CHARS}]+)?\\s*(${KEY_SOURCE})`, 'gi');
const ELEMENT_LINE_RE = new RegExp(`元素\\s*[:：]\\s*((?:[${LEVEL_CHARS}]*\\s*(?:${KEY_SOURCE})\\s*)+)`, 'i');

function num(v, d = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
}
function levelOf(v, fallback = 1) {
    if (v == null || v === '') return fallback;
    if (typeof v === 'number') return v;
    const s = String(v).trim();
    if (LEVELS[s] != null) return LEVELS[s];
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
}
function keyOf(raw) {
    if (raw == null) return '';
    const s = String(raw).trim();
    const lowered = s.toLowerCase();
    return ELEMENT_ALIAS[s] || ELEMENT_ALIAS[lowered] || '';
}

function makeElement(keyRaw, levelRaw) {
    const key = keyOf(keyRaw);
    const level = levelOf(levelRaw, 1);
    if (!key || !ELEMENT_BY_KEY[key]) throw new Error(`元素无效：${keyRaw}`);
    if (!Number.isFinite(level) || level < 1 || level > 6 || Math.round(level) !== level) {
        throw new Error(`元素等级无效：${levelRaw}（只支持Ⅰ–Ⅵ）`);
    }
    return { key, level };
}

function parseElementObject(e) {
    if (!e || typeof e !== 'object') throw new Error('元素项必须是对象或文本');
    const key = e.key || e.element || e.name || e.type || e.elementKey || e.k;
    const level = e.level != null ? e.level : (e.lv != null ? e.lv : (e.grade != null ? e.grade : 1));
    return makeElement(key, level);
}

/**
 * 解析元素文本，支持：
 *   "Ⅲ风 Ⅲ水 Ⅲ水"  "Ⅲ风Ⅲ水Ⅲ水"  "3风 2水"  "风Ⅲ 水Ⅲ"  "3 fire 2 water"
 * 也接受 [{key:'风',level:3}, ...] 或 ['Ⅲ风', ...]。
 */
export function parseElements(input) {
    if (Array.isArray(input)) {
        const out = [];
        input.forEach(item => {
            if (typeof item === 'string') out.push(...parseElements(item));
            else out.push(parseElementObject(item));
        });
        if (!out.length) throw new Error('元素不能为空');
        return out;
    }
    if (input && typeof input === 'object') return [parseElementObject(input)];
    if (typeof input !== 'string' || !input.trim()) throw new Error('元素不能为空');
    let text = input
        .replace(/\\n/g, '\n').replace(/\\r/g, '')
        .replace(/元素\s*[:：]/g, ' ')
        .replace(/[\u3000]/g, ' ')
        .trim();

    const tokens = text.split(/[\s,，、;；/|]+/).filter(Boolean);
    const out = [];
    if (tokens.length > 1) {
        const parsed = tokens.map(tok => {
            const m = tok.match(TOKEN_RE);
            if (!m) return null;
            return makeElement(m[2], m[1] || m[3] || 1);
        });
        if (parsed.every(Boolean)) return parsed;
    }
    // 连写或单个 token：按全局正则找「等级? + 元素名」
    let matched = '';
    let m;
    TOKEN_GLOBAL_RE.lastIndex = 0;
    const remain = text;
    while ((m = TOKEN_GLOBAL_RE.exec(remain))) {
        const level = m[1] || 1;
        out.push(makeElement(m[2], level));
        matched += m[0];
    }
    if (!out.length) throw new Error(`无法解析元素文本：${input}`);
    // 只允许空白/标点残留；其他文字说明文本里混了非元素内容，不能猜。
    const leftover = remain.replace(TOKEN_GLOBAL_RE, '').replace(/[\s,，、;；/|]+/g, '');
    if (leftover) throw new Error(`元素文本包含无法识别的部分：${leftover.slice(0, 20)}`);
    return out;
}

/** 从卡牌/物品的「元素：Ⅲ风 Ⅲ水」行提取元素；没有该行返回 null。 */
export function extractElementsFromText(text) {
    if (text == null) return null;
    const s = String(text).replace(/\\n/g, '\n').replace(/\\r/g, '');
    const m = s.match(ELEMENT_LINE_RE);
    if (!m) return null;
    try { return parseElements(m[1]); } catch (_) { return null; }
}

export function elementsFromFields(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const direct = obj.elements ?? obj.element ?? obj.元素;
    if (direct) {
        try {
            if (Array.isArray(direct)) return parseElements(direct);
            if (typeof direct === 'object') return parseElements(direct);
            if (direct !== '') return parseElements(String(direct));
        } catch (_) { /* 往下尝试文本字段 */ }
    }
    const f = obj.fields && typeof obj.fields === 'object' ? obj.fields : null;
    if (f) {
        const fv = f.元素 ?? f.elements ?? f.element;
        if (fv) {
            try { return parseElements(fv); } catch (_) { /* ignore */ }
        }
    }
    for (const k of ['elementsText', 'effectText', '效果', 'raw', 'desc', '描述']) {
        if (typeof obj[k] === 'string') {
            const r = extractElementsFromText(obj[k]);
            if (r) return r;
        }
    }
    return null;
}

/**
 * 卡牌/物品对象里是否声明了元素。
 * 返回 {has, elements, error}：只要出现「元素：」或 elements 字段就 has=true；
 * 解析失败时 elements=null、error 有原因，调用方必须标成「元素组合未识别」而不是走旧路径。
 */
export function cardElementInfo(obj) {
    if (!obj || typeof obj !== 'object') return { has: false, elements: null, error: null };
    const raw = obj.elements ?? obj.element ?? obj.元素
        ?? (obj.fields && typeof obj.fields === 'object' ? (obj.fields.元素 ?? obj.fields.elements ?? obj.fields.element) : undefined);
    if (raw != null && raw !== '') {
        try {
            return { has: true, elements: parseElements(raw), error: null };
        } catch (err) {
            return { has: true, elements: null, error: err && err.message ? err.message : String(err) };
        }
    }
    const texts = [obj.elementsText, obj.effectText, obj.效果, obj.raw, obj.desc, obj.描述]
        .filter(v => typeof v === 'string');
    for (const t of texts) {
        const s = t.replace(/\\n/g, '\n').replace(/\\r/g, '');
        if (!/元素\s*[:：]/.test(s)) continue;
        const els = extractElementsFromText(s);
        if (els) return { has: true, elements: els, error: null };
        return { has: true, elements: null, error: '元素文本无法解析' };
    }
    // 协议物品/技能的「效果」可能是对象或数组；递归找出里面的「元素：…」行。
    const nested = [];
    const collect = (v, depth = 0) => {
        if (v == null || depth > 4) return;
        if (typeof v === 'string') { nested.push(v.replace(/\\n/g, '\n')); return; }
        if (Array.isArray(v)) { v.forEach(x => collect(x, depth + 1)); return; }
        if (typeof v !== 'object') return;
        for (const k of ['元素', 'elements', 'element', 'elementText']) {
            if (v[k] != null && v[k] !== '') {
                const s = typeof v[k] === 'string' ? v[k] : JSON.stringify(v[k]);
                nested.push(/^\s*元素/.test(s) ? s : `元素：${s}`);
            }
        }
        for (const [k, x] of Object.entries(v)) {
            if (['元素', 'elements', 'element', 'elementText'].includes(k)) continue;
            collect(x, depth + 1);
        }
    };
    [obj.effects, obj.效果, obj.fields].forEach(v => collect(v));
    for (const s of nested) {
        if (!/元素\s*[:：]/.test(s)) continue;
        const els = extractElementsFromText(s);
        if (els) return { has: true, elements: els, error: null };
        return { has: true, elements: null, error: '元素文本无法解析' };
    }
    return { has: false, elements: null, error: null };
}

function normalizeAttributeName(raw) {
    if (raw == null || raw === '') return null;
    const s = String(raw).trim();
    if (ATTRIBUTE_TO_ELEMENT[s]) return s;
    const lower = s.toLowerCase();
    if (ATTRIBUTE_KEY_TO_CN[lower]) return ATTRIBUTE_KEY_TO_CN[lower];
    return null;
}

function targetModeOf(options, coreFunction) {
    const raw = String(options.targetMode || options.target || '').trim();
    const map = {
        self: 'self', ally: 'ally', twoAllies: 'twoAllies', allAllies: 'allAllies', enemy: 'enemy', allEnemies: 'allEnemies',
        twoEnemies: 'twoEnemies', threeEnemies: 'threeEnemies', environment: 'environment',
        自身: 'self', 单体友方: 'ally', 全体友方: 'allAllies', 友方全体: 'allAllies',
        '2名友方': 'twoAllies', '2个友方': 'twoAllies',
        单体敌方: 'enemy', 敌方: 'enemy', 全体敌方: 'allEnemies', 敌方全体: 'allEnemies',
        '2名敌方': 'twoEnemies', '2个敌方': 'twoEnemies', '3名敌方': 'threeEnemies', '3个敌方': 'threeEnemies',
        环境: 'environment',
    };
    if (map[raw]) return map[raw];
    if (options.aoeBuff) return 'allEnemies';
    if (options.teamBuff) return 'allAllies';
    if (options.aoe) return /友|ally/i.test(raw) ? 'allAllies' : 'allEnemies';
    if (coreFunction === '治疗' || coreFunction === '增益') return 'ally';
    return 'enemy';
}

export function targetCountOfMode(mode) {
    if (mode === 'twoEnemies' || mode === 'twoAllies') return 2;
    if (mode === 'threeEnemies') return 3;
    if (mode === 'allEnemies' || mode === 'allAllies') return Infinity;
    return 1;
}
function friendlyMode(mode) {
    return mode === 'self' || mode === 'ally' || mode === 'twoAllies' || mode === 'allAllies';
}

/**
 * 解析元素组合。
 * options:
 *   elements        文本或 [{key,level}]（必填）
 *   attribute       关联属性（力量/敏捷/体质/智力/精神 或 str/agi/con/int/spi）
 *   rarity          品质（普通/优良/稀有/史诗/传说/神话）；给定时元素数必须等于槽位
 *   coreFunction    伤害/治疗/控制/增益/减益/功能（旧「辅助」并到功能）
 *   carrier         attack/action/skill/passive/weapon/armor/accessory/consumable
 *   targetMode      自身/单体友方/全体友方/单体敌方/2名敌方/3名敌方/全体敌方/环境
 *   targetCount     目标数（覆盖由 targetMode 推导的值；全体用 Infinity）
 *   promotion       纯五/六元素晋升标记：true / '法则' / '权柄'
 *   domainOption / lawOption / authorityOption  位格三选一（名称或下标）
 */
export function resolveElements(options = {}) {
    const opts = (typeof options === 'string' || Array.isArray(options)) ? { elements: options } : (options || {});
    let elements = parseElements(opts.elements);
    const slot=normalizeCarrier(opts.carrier || opts.cardKind || opts.kind);
    const rarity = opts.rarity || opts.quality || '';
    // 旧卡按满槽写防具。只在载入旧卡时裁去资源占用的末位，不改原始字段。
    const legacy=opts.readExisting&&slot==='armor'&&elements.length>1&&elements.length===RARITY_SLOTS[rarity];
    if(legacy){
        if(elements.some(e=>e.level>RARITY_SLOTS[rarity]))throw new Error('元素等级超过品质上限');
        elements=elements.slice(0,-1);
    }
    const slotCount = elements.length;
    if (slotCount < 1 || slotCount > 6) throw new Error('元素数量必须为 1–6');

    // 1) 品质槽位：元素数量必须等于品质等级（协议硬规则）

    const expected=gearSlots(slot,RARITY_SLOTS[rarity]);
    if(slot==="armor" && slotCount>5)throw new Error("防具最多 5 个元素");
    if (rarity && RARITY_SLOTS[rarity] != null && slotCount !== expected) {
        throw new Error(`元素槽位数量（${slotCount}）必须等于「${rarity}」品质槽位（${expected}）`);
    }

    if (RARITY_SLOTS[rarity] && elements.some(e=>e.level>RARITY_SLOTS[rarity]))
        throw new Error('元素等级不得超过'+rarity+'品质上限 '+RARITY_SLOTS[rarity]);
    // 2) 首元素必须与关联属性一致
    let attribute = normalizeAttributeName(opts.attribute ?? opts.attr ?? opts.associatedAttribute);
    if (opts.attribute != null && opts.attribute !== '' && !attribute) throw new Error(`未知关联属性：${opts.attribute}`);
    if (attribute) {
        const expected = ATTRIBUTE_TO_ELEMENT[attribute];
        if (elements[0].key !== expected) throw new Error(`首元素必须与${attribute}关联元素${expected}一致`);
    } else {
        attribute = ELEMENT_TO_ATTRIBUTE[elements[0].key];
    }

    // 3) 核心功能 / 载体
    const hasFn = opts.coreFunction != null || opts.core != null;
    let carrier = normalizeCarrier(opts.carrier || opts.cardKind || opts.kind);
    if (!carrier) {
        if (opts.passive) carrier = 'passive';
        else if (opts.item) carrier = 'consumable';
        else carrier = 'skill';
    }
    if (isNonCombatCarrier(carrier)) {
        throw new Error(carrier === 'material' ? '材料不进入战斗' : '半成品不进入战斗');
    }
    let coreFunction = normalizeCoreFunction(opts.coreFunction ?? opts.core ?? '');
    if (!hasFn) coreFunction = (carrier === 'attack' || carrier === 'skill') && slotCount >= 2 ? '伤害' : '功能';
    if (['passive', 'weapon', 'armor', 'accessory'].includes(carrier) && !hasFn) coreFunction = '功能';
    const rankActive = ['attack', 'action', 'skill'].includes(carrier);

    // 4) 位格：领域（4 同元素全Ⅳ）；法则/权柄只接受晋升标记
    const pure = new Set(elements.map(e => e.key)).size === 1;
    const allLevel = lv => elements.every(e => e.level === lv);
    let rank = null;
    if (pure && slotCount === 4 && allLevel(4) && rankActive) rank = '领域';
    if (!isGear(carrier) && pure && slotCount >= 5) {
        const r = rankOf(elements, opts.promotion ?? opts.rank ?? false);
        if (r && r.error) throw new Error(r.error);
        if (r) {
            if (!rankActive) throw new Error(`${r}只能由技能载体生成，该载体不能生成${r}`);
            rank = r;
        }
    }

    const targetMode = targetModeOf(opts, coreFunction);
    let targetCount = opts.targetCount != null ? Math.max(1, Number(opts.targetCount)) : targetCountOfMode(targetMode);
    if (rank) targetCount = Infinity; // 领域/法则/权柄的群体对象
    let friendlyTarget = friendlyMode(targetMode);
    if (rank) friendlyTarget = ['治疗', '增益'].includes(coreFunction) || (coreFunction === '功能' && friendlyMode(targetMode));

    // 5) 逐档生成前缀效果链
    const gear=isGear(carrier)?buildGear(elements,carrier):null;
    const chain=gear?.chain||[];
    if(!gear) for (let tierIndex = 2; tierIndex <= slotCount; tierIndex++) {
        const prefix = elements.slice(0, tierIndex);
        const canonical = canonicalKey(prefix);
        const combo = COMBINATIONS[canonical];
        if (!combo) throw new Error(`元素组合未识别：${elementText(prefix)}（${canonical}）`);
        const levelSum = prefix.reduce((s, e) => s + e.level, 0);
        const style = combo.style;
        const numbers = numbersFor({
            tier: tierIndex, levelSum, style, targetCount, coreFunction, carrier, rank,
        });
        const mechanics = mechanicsFor({ elements: prefix, coreFunction, carrier });
        const ops = buildOps({
            mechanics, numbers, coreFunction, carrier, levelSum, friendlyTarget, rank,
            entryName: combo.name, environment: targetMode === 'environment',
        });
        chain.push(buildChainEntry({
            elements: prefix, tierIndex, combo, numbers, ops, coreFunction, carrier, rank, attribute,
        }));
    }

    const last = chain.length ? chain[chain.length - 1] : null;
    const totalLevelSum = elements.reduce((s, e) => s + e.level, 0);
    const elementStyle = ELEMENT_BY_KEY[elements[0].key].style;
    const baseNumbers = last ? last.numbers : numbersFor({
        tier: 1, levelSum: totalLevelSum, style: elementStyle, targetCount, coreFunction, carrier, rank,
    });
    const domainRank = rank || (pure && slotCount === 4 && allLevel(4) ? '领域' : null);
    const choices = {
        domain: opts.domainChoice ?? opts.domainOption,
        law: opts.lawChoice ?? opts.lawOption,
        authority: opts.authorityChoice ?? opts.authorityOption,
    };
    const domain = (gear&&pure&&slotCount>=4)?{eligible:false,reason:'装备不能生成位格'}:( !gear && pure && (slotCount === 4 || slotCount >= 5))
        ? buildDomainInfo({ elements, rank: domainRank, numbers: last ? last.numbers : baseNumbers, choices, carrier })
        : null;

    const resolved = createResolvedEffect({
        valid: true,
        rulesVersion:ELEMENT_RULE_VERSION,
        effectId: last ? last.effectId : `element.${elements[0].key}.1`,
        name: last ? last.name : '元素基础效果',
        tier: last ? last.tier : '1',
        tierIndex: last ? last.tierIndex : 1,
        elements: elements.map(e => ({ key: e.key, level: e.level })),
        slotCount,
        levelSum: totalLevelSum,
        style: last ? last.style : elementStyle,
        coreFunction,
        ...(gear?{gear:{version:4,legacy:!!legacy,balls:gear.balls,checks:gear.checks,ballText:gear.ballText}}:{}),
        summary: gear?[gear.ballText,...chain.map(e=>e.tier+" · "+e.style+"｜"+e.name+"　"+e.summary)].filter(Boolean).join("\n")||"无组合词条":chain.length
            ? chain.map(e => `${e.tier} ${e.name}：${e.summary}`).join('；')
            : '单元素只提供基础效果，不生成组合效果。',
        numbers: baseNumbers,
        trigger: last ? last.trigger : '使用时',
        roll: last ? last.roll : '无（基础效果）',
        duration: last ? last.duration : 0,
        visualId: last ? last.visualId : `element.${elements[0].key}`,
        visualDescription:domain?.eligible?domain.visualDescription:last?.visualDescription||'',
        effectChain: chain,
        carrier,
        attribute,
        targetMode,
        targetCount: Number.isFinite(targetCount) ? targetCount : 'all',
        friendlyTarget,
        rank: rank || null,
        domain,
        source: 'element',
    });
    return resolved;
}

/** Upgrade persisted compiled data without reusing stale prose or ops. */
export function refreshResolvedEffect(effect){
    if(!effect||effect.valid===false||(effect.rulesVersion===ELEMENT_RULE_VERSION&&(!isGear(effect.carrier)||effect.gear?.version===4)))return effect;
    if(!Array.isArray(effect.elements)||!effect.elements.length)return effect;
    const choice=effect.domain?.choice||{};
    return resolveOrError({
        elements:effect.elements,attribute:effect.attribute,coreFunction:effect.coreFunction,
        carrier:effect.carrier,targetMode:effect.targetMode,
        targetCount:effect.targetCount==='all'?Infinity:effect.targetCount,
        promotion:effect.rank,domainOption:choice.domain?.name,lawOption:choice.law?.name,authorityOption:choice.authority?.name,
    }).effect;
}

/** 不抛错的包装：解析失败返回统一的「元素组合未识别」对象。 */
export function resolveOrError(options) {
    try {
        return { ok: true, effect: resolveElements(options) };
    } catch (err) {
        return { ok: false, effect: resolvedError(err && err.message ? err.message : String(err)) };
    }
}

export { ELEMENTS, ELEMENT_BY_KEY, RARITY_SLOTS };
export default { parseElements, resolveElements, resolveOrError, extractElementsFromText, elementsFromFields, cardElementInfo };
