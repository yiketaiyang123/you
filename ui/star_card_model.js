/**
 * ui/star_card_model.js
 * 正式运行时共享星纹：真实技能输入 → 唯一稳定的 StarCard 数据模型。
 *
 * 输入沿用现有引擎/页面的真实结构：
 *   - src/combat-v7.js normalizeCard 产出的战斗卡牌
 *   - ui/battle_v7_page.js normalizeCardLite 产出的角色页卡牌
 *   - core/party.js readSkills / src/character-sheet.js 产出的技能快照
 *
 * 约定：
 *   - 不读演示 STARCARDS，不用数组下标做身份，不按标题推断类型，不写死数量。
 *   - 不使用演示用 `use:{damage,heal,shield,statusNames}`；威力/伤害/治疗只读真实字段。
 *   - `id = ownerId + 技能键`：优先用技能自带稳定键；否则用真实内容签名的稳定哈希，
 *     让同名但不同元素/消耗/效果/描述的技能拥有不同 id。
 *   - 缺字段、旧卡（无元素数据）、未知/非法元素都不抛错，保留真实可选字段并写清降级原因；
 *     解析失败时 resolved.valid=false，不伪装为有效星纹。
 *   - 输出对象可 JSON 序列化，供 postMessage（{type:'show-star', id, card}）传递。
 *
 * 本文件不碰 DOM、不读写状态、不发请求、不改引擎。
 */
import {
    resolveOrError, refreshResolvedEffect,
    cardElementInfo,
    ELEMENT_BY_KEY,
} from '../src/element_resolver.js';
import { ATTRIBUTE_KEY_TO_CN, RARITY_SLOTS } from '../src/element_data.js';
import { normalizeTarget, actionAffix } from '../src/combat-v7.js';

export const STAR_CARD_MODEL_VERSION = 1;

export const ROMAN = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'];

export const STAR_CARD_SLOTS = ['attack', 'action', 'passive', 'production', 'item', 'unknown'];

export const ATTR_LABEL = {
    str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神', per: '精神',
};

export const TARGET_LABEL = {
    self: '自身',
    ally: '单体友方',
    twoAllies: '2 名友方',
    allAllies: '全体友方',
    enemy: '单体敌方',
    allEnemies: '全体敌方',
    twoEnemies: '2 名敌方',
    threeEnemies: '3 名敌方',
    environment: '环境',
};

export const TYPE_DEFS = {
    attack: { label: 'ATTACK', cn: '攻击技能', brief: '主动', cls: 'atk', active: true },
    action: { label: 'ACTION', cn: '动作技能', brief: '主动', cls: 'act', active: true },
    passive: { label: 'PASSIVE', cn: '被动技能', brief: '被动', cls: 'pas', active: false },
    production: { label: 'CRAFT', cn: '生产技能', brief: '生产', cls: 'act', active: false },
    item: { label: 'ITEM', cn: '消耗品', brief: '消耗品', cls: 'act', active: false },
    unknown: { label: 'SKILL', cn: '技能', brief: '', cls: 'act', active: false },
};

const ACTIVE_SLOTS = new Set(['attack', 'action']);
const TARGETED_SLOTS = new Set(['attack', 'action', 'item']);

/* ------------------------------ 基础小工具 ------------------------------ */

function str(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '';
}

function firstStr(...values) {
    for (const value of values) {
        const text = str(value);
        if (text) return text;
    }
    return '';
}

function numOrNull(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function nonNeg(value, fallback = 0) {
    const n = numOrNull(value);
    return n != null && n >= 0 ? n : fallback;
}

/** 深拷成纯 JSON 值，去掉函数/DOM/循环引用，保证可 postMessage。 */
function toPlain(value, depth = 0, seen = new WeakSet()) {
    if (value == null) return value;
    const type = typeof value;
    if (type === 'string' || type === 'boolean') return value;
    if (type === 'number') return Number.isFinite(value) ? value : null;
    if (type !== 'object') return undefined;
    if (depth > 6) return undefined;
    if (seen.has(value)) return undefined;
    seen.add(value);
    try {
        if (Array.isArray(value)) {
            const list = [];
            for (const item of value) {
                const plain = toPlain(item, depth + 1, seen);
                if (plain !== undefined) list.push(plain);
            }
            return list;
        }
        const out = {};
        for (const key of Object.keys(value)) {
            const plain = toPlain(value[key], depth + 1, seen);
            if (plain !== undefined) out[key] = plain;
        }
        return out;
    } finally {
        seen.delete(value);
    }
}

function fnv1a(text) {
    let hash = 0x811c9dc5;
    const source = String(text ?? '');
    for (let i = 0; i < source.length; i++) {
        hash ^= source.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

function safeIdPart(value) {
    return String(value ?? '')
        .trim()
        .replace(/[\s"'`<>&\\]+/g, '_')
        .slice(0, 96);
}

/* ------------------------------ 元素 / 品质 / 类型 ------------------------------ */

function attributeLabel(raw) {
    if (raw == null || raw === '') return '';
    const text = String(raw).trim();
    if (ATTR_LABEL[text.toLowerCase()]) return ATTR_LABEL[text.toLowerCase()];
    if (ATTRIBUTE_KEY_TO_CN[text.toLowerCase()]) return ATTRIBUTE_KEY_TO_CN[text.toLowerCase()];
    if (/^(力量|敏捷|体质|智力|精神)$/.test(text)) return text;
    return '';
}

function romanOf(level) {
    return ROMAN[Number(level)] || str(level);
}

/** 归一化并校验元素数组；未知元素/越级返回 error，不冒充有效。 */
export function normalizeElementList(raw) {
    if (!Array.isArray(raw) || !raw.length) return { list: [], error: '元素数据为空' };
    const list = [];
    for (const item of raw) {
        const obj = item && typeof item === 'object' ? item : { key: item, level: 1 };
        const key = firstStr(obj.key, obj.element, obj.name, obj.type, obj.elementKey, obj.k);
        const levelRaw = obj.level ?? obj.lv ?? obj.grade ?? 1;
        const level = Number(levelRaw);
        if (!key || !ELEMENT_BY_KEY[key]) {
            return { list: [], error: `未知元素：${key || '（空）'}` };
        }
        if (!Number.isInteger(level) || level < 1 || level > 6) {
            return { list: [], error: `元素等级无效：${str(levelRaw) || '（空）'}（只支持Ⅰ–Ⅵ）` };
        }
        list.push({ key, level });
    }
    return { list, error: null };
}

function elementsTextOf(elements) {
    return (Array.isArray(elements) ? elements : [])
        .map((e) => `${romanOf(e.level)}${e.key || ''}`)
        .join(' ');
}

function rawElementsField(skill) {
    if (!skill || typeof skill !== 'object') return '';
    const direct = skill.elements ?? skill.element ?? skill['元素']
        ?? (skill.fields && typeof skill.fields === 'object' ? skill.fields['元素'] ?? skill.fields.elements : undefined);
    if (typeof direct === 'string') return direct.trim();
    if (Array.isArray(direct)) {
        return direct.map((x) => {
            if (typeof x === 'string') return x;
            if (x && typeof x === 'object') return `${str(x.level ?? x.lv ?? '')}${str(x.key ?? x.element ?? '')}`.trim();
            return '';
        }).filter(Boolean).join(' ');
    }
    if (direct && typeof direct === 'object') return safeJson(direct);
    return '';
}

function safeJson(value) {
    try { return JSON.stringify(toPlain(value)); } catch (_) { return ''; }
}

function parseCost(skill) {
    const out = { mp: 0, sp: 0, known: false, mpKnown: false, spKnown: false };
    const raw = skill?.cost != null ? skill.cost
        : (skill?.base && skill.base.cost != null ? skill.base.cost
            : (skill?.fields && skill.fields['消耗'] != null ? skill.fields['消耗'] : skill?.['消耗']));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const mp = numOrNull(raw.mp ?? raw.MP ?? raw['法力'] ?? raw['法力值']);
        const sp = numOrNull(raw.sp ?? raw.SP ?? raw['体力'] ?? raw['体力值']);
        if (mp != null && mp >= 0) { out.mp = mp; out.mpKnown = true; out.known = true; }
        if (sp != null && sp >= 0) { out.sp = sp; out.spKnown = true; out.known = true; }
    } else if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
        out.mp = raw; out.mpKnown = true; out.known = true;
    } else if (typeof raw === 'string' && raw.trim()) {
        const text = raw.replace(/[［］\[\]]/g, ' ').trim();
        const unitRe = /(法力值?|魔力值?|体力值?|MP|SP)\s*[:：×x]?\s*(\d+)|(\d+)\s*点?\s*(法力值?|魔力值?|体力值?|MP|SP)/gi;
        let matched = false;
        for (const m of text.matchAll(unitRe)) {
            const unit = String(m[1] || m[4] || '').toLowerCase();
            const value = Number(m[2] || m[3]);
            if (!Number.isFinite(value) || value < 0) continue;
            if (/体力|sp/.test(unit)) { out.sp = value; out.spKnown = true; }
            else { out.mp = value; out.mpKnown = true; }
            out.known = true;
            matched = true;
        }
        if (!matched && /^(无|免费|无需消耗)$/.test(text)) out.known = true;
    }
    if (skill && skill.mp != null) {
        const mp = numOrNull(skill.mp);
        if (mp != null && mp >= 0) { out.mp = mp; out.mpKnown = true; out.known = true; }
    }
    if (skill && skill.sp != null) {
        const sp = numOrNull(skill.sp);
        if (sp != null && sp >= 0) { out.sp = sp; out.spKnown = true; out.known = true; }
    }
    return out;
}

function extractTags(skill) {
    const raw = skill?.tags ?? skill?.tag ?? skill?.['标签']
        ?? (skill?.fields && typeof skill.fields === 'object' ? skill.fields['标签'] : undefined);
    let list = [];
    if (Array.isArray(raw)) list = raw.map((x) => str(x)).filter(Boolean);
    else if (typeof raw === 'string') list = raw.split(/[|,，;；\n]+/).map((x) => x.trim()).filter(Boolean);
    const out = [];
    for (const item of list) {
        // 协议里常把多个标签写进一个字符串：［力量］［全体敌方］
        if (/^［[^［］]*］(?:［[^［］]*］)+$/.test(item)) {
            const parts = item.match(/［[^［］]*］/g) || [item];
            for (const p of parts) out.push(p.trim());
        } else out.push(item);
    }
    return Array.from(new Set(out));
}

function cleanTag(tag) {
    return String(tag ?? '').replace(/^[［\[]\s*/, '').replace(/\s*[］\]]$/, '').trim();
}

function inferSlot(skill, ctx) {
    const rawKind = firstStr(skill?.kind, skill?.type, skill?.['类型'], skill?.fields?.['类型']);
    const lowerKind = rawKind.toLowerCase();
    const tagText = ctx.tags.map(cleanTag).join(' ');
    const typeText = [rawKind, skill?.type, skill?.['类型'], skill?.fields?.['类型'], tagText].filter(Boolean).join(' ');
    const typeRaw = firstStr(skill?.type, skill?.['类型'], skill?.fields?.['类型'], rawKind);

    if (skill?.passive || /被动/.test(typeText)) return { slot: 'passive', typeRaw, known: true };
    if (skill?.craftOnly || (/生产/.test(typeText) && /锻造|炼金|烹饪|裁缝|生产/.test(typeText))) {
        return { slot: 'production', typeRaw, known: true };
    }
    if (skill?.item || /消耗品/.test(typeText)) return { slot: 'item', typeRaw, known: true };

    if (['atk', 'attack', 'basic'].includes(lowerKind) || /攻击技能|攻击技|攻击牌/.test(typeText)) {
        return { slot: 'attack', typeRaw, known: true };
    }
    if (['act', 'action', 'heal', 'defend', 'flee'].includes(lowerKind) || /动作技能|动作牌/.test(typeText)) {
        return { slot: 'action', typeRaw, known: true };
    }
    // 真实卡牌常省略 kind：按引擎同源的真实字段（威力/基础词条/标签）判断，不看标题。
    if (ctx.power > 0 || ctx.tagsPower > 0) return { slot: 'attack', typeRaw, known: true };
    if (ctx.affix && !ctx.affix.error) return { slot: 'action', typeRaw, known: true };
    if (/动作|领域|法则|权柄|辅助/.test(typeText)) return { slot: 'action', typeRaw, known: true };
    if (/攻击|伤害/.test(typeText)) return { slot: 'attack', typeRaw, known: true };
    if (/主动/.test(typeText)) return { slot: 'unknown', typeRaw, known: true };
    return { slot: 'unknown', typeRaw, known: !!typeRaw };
}

function collectEffectLines(skill) {
    const raw = skill?.effectText ?? skill?.['效果']
        ?? (skill?.fields && typeof skill.fields === 'object' ? skill.fields['效果'] : undefined)
        ?? skill?.effects ?? '';
    let parts = [];
    if (Array.isArray(raw)) {
        for (const item of raw) {
            if (item == null) continue;
            if (typeof item === 'string') parts.push(item);
            else if (typeof item === 'object') parts.push(Object.entries(item).map(([k, v]) => `${k}：${v}`).join('；'));
            else parts.push(String(item));
        }
    } else if (raw && typeof raw === 'object') {
        parts = Object.entries(raw).map(([k, v]) => `${k}：${v}`);
    } else if (typeof raw === 'string') {
        parts = raw.replace(/\\n/g, '\n').split(/\r?\n/);
    }
    const lines = [];
    for (const part of parts) {
        for (const line of String(part).split(/\r?\n/)) {
            const text = line.trim();
            if (!text) continue;
            if (/^效果\s*[:：]?$/.test(text)) continue;
            lines.push(text);
        }
    }
    return lines;
}

function sanitizeResolved(effect) {
    if (!effect || typeof effect !== 'object') return null;
    if (effect.valid === false) {
        return {
            type: 'ResolvedEffect',
            valid: false,
            error: str(effect.error) || str(effect.invalidReason) || '元素组合未识别',
            invalidReason: str(effect.invalidReason) || '元素组合未识别',
            effectChain: [],
        };
    }
    const normalized = normalizeElementList(effect.elements);
    if (normalized.error) {
        return {
            type: 'ResolvedEffect',
            valid: false,
            error: normalized.error,
            invalidReason: '元素组合未识别',
            effectChain: [],
        };
    }
    const chain = (Array.isArray(effect.effectChain) ? effect.effectChain : [])
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry) => {
            const plain = toPlain(entry) || {};
            const entryElements = normalizeElementList(entry.elements);
            if (entryElements.list.length) plain.elements = entryElements.list;
            else delete plain.elements;
            return plain;
        });
    const domain = effect.domain && typeof effect.domain === 'object' ? toPlain(effect.domain) : null;
    return {
        type: 'ResolvedEffect',
        valid: true,
        effectId: str(effect.effectId),
        name: str(effect.name),
        tier: str(effect.tier),
        tierIndex: numOrNull(effect.tierIndex),
        elements: normalized.list,
        slotCount: numOrNull(effect.slotCount) ?? normalized.list.length,
        levelSum: numOrNull(effect.levelSum),
        style: str(effect.style),
        coreFunction: str(effect.coreFunction),
        summary: str(effect.summary),
        rulesVersion:effect.rulesVersion,
        visualDescription:str(effect.visualDescription),
        numbers: toPlain(effect.numbers) || {},
        trigger: str(effect.trigger),
        roll: str(effect.roll),
        duration: effect.duration === 0 ? 0 : (str(effect.duration) || toPlain(effect.duration) || ''),
        visualId: str(effect.visualId),
        effectChain: chain,
        carrier: str(effect.carrier),
        attribute: str(effect.attribute),
        targetMode: str(effect.targetMode),
        targetCount: effect.targetCount === 'all' || !Number.isFinite(Number(effect.targetCount))
            ? 'all' : Number(effect.targetCount),
        friendlyTarget: !!effect.friendlyTarget,
        rank: str(effect.rank) || null,
        domain,
        source: str(effect.source),
        error: null,
    };
}

function carrierOf(slot) {
    if (slot === 'attack') return 'attack';
    if (slot === 'action') return 'action';
    if (slot === 'passive') return 'passive';
    if (slot === 'item') return 'consumable';
    return '';
}

function buildResolveOptions(skill, elements, ctx) {
    const quality = ctx.quality && RARITY_SLOTS[ctx.quality] ? ctx.quality : undefined;
    const rawAttr = skill?.attribute ?? skill?.associatedAttribute ?? skill?.attr
        ?? skill?.fields?.属性 ?? skill?.fields?.关联属性;
    const attr = attributeLabel(rawAttr) || ctx.attrFromTags || undefined;
    const rawCore = skill?.coreFunction ?? skill?.core_function ?? skill?.['核心功能']
        ?? skill?.fields?.['核心功能'] ?? ctx.coreFromTags;
    const rawTarget = skill?.targetMode ?? skill?.target ?? skill?.['目标']
        ?? skill?.fields?.['目标'] ?? ctx.targetFromTags;
    const promotionRaw = skill?.promotion ?? skill?.rank ?? skill?.fields?.晋升 ?? false;
    const promotion = promotionRaw === true || ['法则', '权柄', 'law', 'authority'].includes(promotionRaw)
        ? promotionRaw : undefined;
    const carrier = carrierOf(ctx.slot);
    return {
        elements,
        rarity: quality,
        attribute: attr || undefined,
        coreFunction: rawCore || undefined,
        carrier: carrier || undefined,
        targetMode: rawTarget || undefined,
        targetCount: numOrNull(skill?.targetCount) ?? undefined,
        promotion,
        domainOption: skill?.domainOption ?? skill?.domainChoice ?? skill?.fields?.领域选项,
        lawOption: skill?.lawOption ?? skill?.lawChoice ?? skill?.fields?.法则选项,
        authorityOption: skill?.authorityOption ?? skill?.authorityChoice ?? skill?.fields?.权柄选项,
    };
}

/* ------------------------------ 公开：构建模型 ------------------------------ */

/**
 * 唯一构造入口。返回可序列化的 StarCard；无有效输入时返回 null。
 * @param {object|string} skill 真实技能/卡牌对象（或旧卡名称字符串）
 * @param {object|string} owner 归属角色；用于稳定 id 的 ownerId
 */
export function buildStarCard(skill, owner) {
    let input = skill;
    if (typeof input === 'string') input = { name: input };
    if (!input || typeof input !== 'object') return null;

    const name = firstStr(input.name, input.n, input['名称'], input.fields?.['名称'], input.title) || '未命名技能';
    const nameMissing = !firstStr(input.name, input.n, input['名称'], input.fields?.['名称'], input.title);

    const tags = extractTags(input);
    const tagsClean = tags.map(cleanTag);
    const tagText = tagsClean.join(' ');
    const quality = firstStr(input.quality, input.q, input.rarity, input['品质'], input.fields?.['品质']);
    const desc = firstStr(input.desc, input['描述'], input.fields?.['描述']);
    const effectLines = collectEffectLines(input);
    const effectText = effectLines.join('\n');
    const power = nonNeg(input.power ?? input.base?.power ?? tagsClean.find((t) => /^威力/.test(t))?.replace(/^威力\s*[:：]?\s*/, ''), 0);
    const heal = nonNeg(input.heal ?? input.base?.heal, 0);
    const shield = nonNeg(input.shield, 0);
    const pct = nonNeg(input.pct ?? input.multiplier ?? input.damagePct, 0);
    const hits = nonNeg(input.hits, 1) || 1;
    const range = nonNeg(input.range, 0);
    const cd = nonNeg(input.cd, 0);
    const uses = nonNeg(input.uses, 0);
    const attrFromTags = attributeLabel(tagText.match(/力量|敏捷|体质|智力|精神/)?.[0]);
    const targetFromTags = tagText.match(/单体敌方|[23]名敌方|全体敌方|单体友方|[23]名友方|全体友方|自身|环境/)?.[0] || '';
    const coreFromTags = tagText.match(/核心功能\s*[:：]\s*(伤害|治疗|控制|增益|减益|功能)/)?.[1] || '';
    const powerFromTags = Number(tagText.match(/威力\s*[:：]?\s*(\d+)/)?.[1] || 0) || 0;
    const characteristicTags = [];
    for (const tag of tagsClean) {
        const m = tag.match(/^特性\s*[:：]?\s*(.+)$/);
        if (m && m[1]) characteristicTags.push(m[1].trim());
    }

    const affixRaw = (() => {
        try { return actionAffix(input); } catch (_) { return { error: '基础词条解析异常' }; }
    })();
    const basicAffix = affixRaw && typeof affixRaw === 'object'
        ? (affixRaw.error
            ? { error: str(affixRaw.error) || '基础词条无效' }
            : { name: str(affixRaw.name), lv: Number(affixRaw.lv) || 1, value: numOrNull(affixRaw.value) })
        : null;

    const slotInfo = inferSlot(input, {
        tags,
        tagsPower: powerFromTags,
        power,
        affix: basicAffix,
    });
    const slot = slotInfo.slot;
    const typeDef = TYPE_DEFS[slot] || TYPE_DEFS.unknown;

    const cost = parseCost(input);
    const rawTarget = firstStr(
        input.targetMode, input.target, input['目标'], input.fields?.['目标'], targetFromTags,
    );

    /* ---- 元素 / ResolvedEffect：优先用引擎已解析结果，缺失时才调用正式解析器 ---- */
    const existingResolved = input.resolvedEffect || input.resolved || input.effectResolved || null;
    let resolved=sanitizeResolved(existingResolved);
    if(resolved?.valid)resolved=sanitizeResolved(refreshResolvedEffect(resolved));
    let elements = [];
    let elementSource = 'none';
    let elementError = resolved && resolved.valid === false ? resolved.error : null;
    if (resolved && resolved.valid) {
        elements = resolved.elements;
        elementSource = 'resolved';
    } else if (!resolved) {
        let info = { has: false, elements: null, error: null };
        try { info = cardElementInfo(input) || info; } catch (err) { info = { has: true, elements: null, error: err?.message || String(err) }; }
        if (info.has) {
            if (info.elements) {
                const parsedRaw = normalizeElementList(info.elements);
                if (!parsedRaw.error) elements = parsedRaw.list;
                if (slot === 'production') {
                    resolved = null;
                    elementError = null;
                } else {
                    let result;
                    try {
                        result = resolveOrError(buildResolveOptions(input, info.elements, {
                            quality, slot, attrFromTags, coreFromTags, targetFromTags,
                        }));
                    } catch (err) {
                        result = { ok: false, effect: { error: err?.message || String(err) } };
                    }
                    if (result && result.ok) {
                        resolved = sanitizeResolved(result.effect);
                        if (resolved && resolved.valid) {
                            elements = resolved.elements;
                            elementSource = 'parsed';
                            elementError = null;
                        } else {
                            elementError = resolved?.error || '元素组合未识别';
                        }
                    } else {
                        elementError = str(result?.effect?.error) || '元素组合未识别';
                        resolved = {
                            type: 'ResolvedEffect', valid: false,
                            error: elementError, invalidReason: '元素组合未识别', effectChain: [],
                        };
                    }
                }
            } else {
                elementError = info.error || '元素文本无法解析';
                resolved = {
                    type: 'ResolvedEffect', valid: false,
                    error: elementError, invalidReason: '元素组合未识别', effectChain: [],
                };
            }
        }
    }
    const elementValid = !!(resolved && resolved.valid);
    const legacy = !elementValid;
    if (!elementValid && slot === 'production') elementError = null;

    /* ---- 目标 / 属性 / 核心功能 / 位格：只取真实字段 + 真实解析结果 ---- */
    let targetMode = '';
    let targetKnown = false;
    if (rawTarget) {
        try { targetMode = normalizeTarget({ target: rawTarget, targetMode: rawTarget }) || ''; } catch (_) { targetMode = ''; }
        targetKnown = !!targetMode;
    }
    if (!targetKnown && TARGETED_SLOTS.has(slot) && elementValid && resolved.targetMode) {
        targetMode = resolved.targetMode;
        targetKnown = true;
    }
    const targetText = targetMode ? (TARGET_LABEL[targetMode] || targetMode) : '—';

    const attribute = attributeLabel(
        input.attribute ?? input.associatedAttribute ?? input.attr
        ?? input.fields?.属性 ?? input.fields?.关联属性,
    ) || attrFromTags || (elementValid ? (resolved.attribute || '') : '') || '';

    const coreFunction = firstStr(
        input.coreFunction, input.core_function, input['核心功能'], input.fields?.['核心功能'],
        coreFromTags, elementValid ? resolved.coreFunction : '',
    );

    const rank=elementValid?(resolved.rank||null):null;
    const domainName = elementValid && resolved.domain && resolved.domain.eligible
        ? firstStr(resolved.domain.name, resolved.domain.domainName) : '';

    /* ---- 稳定身份 ---- */
    const ownerId = firstStr(
        typeof owner === 'string' ? owner : (owner?.id ?? owner?.name),
        input.ownerId, 'owner',
    );
    const explicitKey = firstStr(
        input.id, input.key, input.skillId, input.protoId, input.cardId, input.code,
        input.fields?.id, input.fields?.key, input.fields?.编号,
    );
    const rawElementSig = rawElementsField(input);
    const signature = [
        `name=${name}`,
        `slot=${slot}`,
        `quality=${quality}`,
        `elements=${elementValid ? elements.map((e) => `${e.key}${e.level}`).join(',') : rawElementSig}`,
        `cost=${cost.mpKnown ? cost.mp : ''}/${cost.spKnown ? cost.sp : ''}`,
        `cd=${cd}`,
        `uses=${uses}`,
        `target=${rawTarget}`,
        `power=${power}`,
        `heal=${heal}`,
        `shield=${shield}`,
        `pct=${pct}`,
        `hits=${hits}`,
        `range=${range}`,
        `affix=${basicAffix ? (basicAffix.error ? `err:${basicAffix.error}` : `${basicAffix.name}${basicAffix.lv}:${basicAffix.value}`) : ''}`,
        `effect=${effectText}`,
        `resolved=${elementValid ? `${resolved.effectId}|${(resolved.effectChain || []).map((e) => e.name).join('>')}` : ''}`,
        `promo=${str(input.promotion ?? input.rank)}`,
        `desc=${desc}`,
    ].join('\u0001');
    const hash = fnv1a(signature);
    const ownerPart = safeIdPart(ownerId) || 'owner';
    const keyPart = explicitKey ? safeIdPart(explicitKey) : `skill:${hash}`;
    const id = `${ownerPart}:${keyPart}`;

    /* ---- 降级原因：缺字段 / 旧卡 / 非法元素都写清楚 ---- */
    const missing = [];
    const degradeNotes = [];
    const pushMissing = (label, note) => {
        if (!missing.includes(label)) missing.push(label);
        if (note && !degradeNotes.includes(note)) degradeNotes.push(note);
    };
    if (nameMissing) pushMissing('名称', '缺少技能名');
    if (!quality) pushMissing('品质', '缺少品质');
    if (slot === 'unknown') pushMissing('类型', typeRawNote(slotInfo));
    if (ACTIVE_SLOTS.has(slot) && !(cost.known && (cost.mp > 0 || cost.sp > 0))) {
        pushMissing('消耗', '缺少消耗');
    }
    if (TARGETED_SLOTS.has(slot) && !targetKnown) pushMissing('目标', '缺少目标');
    if (!desc) pushMissing('描述', '缺少描述');
    if (slot === 'attack' && !effectLines.length) pushMissing('效果', '缺少攻击基础倍率效果行');
    if (slot === 'action') {
        if (basicAffix && basicAffix.error) {
            pushMissing('基础词条', `基础词条解析失败：${basicAffix.error}`);
        } else if (!basicAffix) {
            pushMissing('基础词条', '缺少动作基础词条');
        }
    }
    if (slot === 'passive' && !effectLines.length) pushMissing('效果', '缺少效果行');
    if (elementError) pushMissing('元素', `元素组合未识别：${elementError}`);
    else if (legacy && slot !== 'production') {
        degradeNotes.push('旧卡：未声明元素，不显示星纹章纹与组合效果链');
    }
    if (slot !== 'attack' && slot !== 'production' && power > 0) {
        // 动作/被动/物品带威力属于数据不一致；保留真实值并提示，不静默改写。
        if (slot === 'action') degradeNotes.push(`动作技能带威力字段：${power}`);
    }

    const card = {
        modelVersion: STAR_CARD_MODEL_VERSION,
        id,
        ownerId,
        key: explicitKey || `skill:${hash}`,
        name,
        quality,
        qualityKnown: !!quality,
        slot,
        slotKnown: slot !== 'unknown',
        typeRaw: slotInfo.typeRaw,
        typeLabel: typeDef.label,
        typeCn: typeDef.cn,
        typeBrief: typeDef.brief,
        typeCls: typeDef.cls,
        active: typeDef.active,
        cost,
        cd,
        uses,
        targetMode,
        targetKnown,
        targetText,
        elements,
        elementText: elementsTextOf(elements),
        elementSource,
        elementError: elementError || null,
        elementValid,
        resolved,
        legacy,
        rank: rank || null,
        promotion: toPlain(input.promotion ?? input.rank ?? (elementValid ? resolved.rank : null)),
        domain: elementValid ? (resolved.domain || null) : null,
        domainName,
        realmChosen:!!input.realmChosen,
        attribute,
        coreFunction,
        tags,
        characteristicTags,
        basicAffix,
        power,
        powerKnown: power > 0,
        heal,
        shield,
        pct,
        hits,
        range,
        attrRaw: firstStr(input.attr),
        desc,
        effectText,
        effectLines,
        missing,
        degradeNotes,
        degraded: degradeNotes.length > 0,
    };
    return card;
}

function typeRawNote(slotInfo) {
    return slotInfo.typeRaw ? `未确认攻击/动作类型（读取到「${slotInfo.typeRaw}」）` : '缺少技能类型';
}

/** 真实技能数组 → StarCard 数组（去重稳定 id，不写死数量）。 */
export function buildStarCards(skills, owner) {
    const list = Array.isArray(skills)
        ? skills
        : (skills && typeof skills === 'object' ? Object.values(skills) : []);
    const seen = new Set();
    const out = [];
    for (const skill of list) {
        const card = buildStarCard(skill, owner);
        if (!card || seen.has(card.id)) continue;
        seen.add(card.id);
        out.push(card);
    }
    return out;
}

/** 按稳定 id 查找卡牌；不使用数组下标。 */
export function findStarCard(cards, id) {
    if (!Array.isArray(cards) || !id) return null;
    return cards.find((card) => card && card.id === id) || null;
}

/** 计算卡牌 ID（不构造完整模型时也可用于定位）。 */
export function starCardId(skill, owner) {
    const card = buildStarCard(skill, owner);
    return card ? card.id : '';
}

/** 真实卡池的分类计数；没有固定 6/2/4。 */
export function countStarCards(cards) {
    const counts = { all: 0, attack: 0, action: 0, passive: 0, production: 0, item: 0, unknown: 0 };
    for (const card of Array.isArray(cards) ? cards : []) {
        if (!card || typeof card !== 'object') continue;
        counts.all++;
        const slot = STAR_CARD_SLOTS.includes(card.slot) ? card.slot : 'unknown';
        counts[slot]++;
    }
    return counts;
}

/**
 * 纯数据状态容器：按稳定 id 管理选中态与资源可用态，筛选/子集变化不会让选中态错位。
 * 不碰 DOM、不写游戏数据。
 */
export function createStarCardState(initialCards = []) {
    let cards = [];
    const availability = new Map();
    let selectedId = null;

    function setCards(list) {
        cards = (Array.isArray(list) ? list : []).filter((card) => card && typeof card === 'object' && card.id);
        const ids = new Set(cards.map((card) => card.id));
        if (selectedId && !ids.has(selectedId)) selectedId = null;
        for (const id of Array.from(availability.keys())) if (!ids.has(id)) availability.delete(id);
        return cards;
    }

    function updateAvailability(items) {
        const list = Array.isArray(items) ? items : (items && typeof items === 'object' ? Object.values(items) : []);
        for (const item of list) {
            if (!item || !item.id) continue;
            const entry = availability.get(item.id) || { disabled: false, reason: '' };
            if ('disabled' in item) entry.disabled = !!item.disabled;
            if ('reason' in item) entry.reason = str(item.reason);
            availability.set(item.id, entry);
        }
        return list.length;
    }

    function setSelected(id) {
        selectedId = id && cards.some((card) => card.id === id) ? id : null;
        return selectedId;
    }

    function visibleCards(slot = 'all') {
        if (!slot || slot === 'all') return cards.slice();
        return cards.filter((card) => (STAR_CARD_SLOTS.includes(card.slot) ? card.slot : 'unknown') === slot);
    }

    function counts() { return countStarCards(cards); }

    setCards(initialCards);

    return {
        setCards,
        getCards: () => cards.slice(),
        getCard: (id) => cards.find((card) => card.id === id) || null,
        updateAvailability,
        getAvailability: (id) => ({ ...(availability.get(id) || { disabled: false, reason: '' }) }),
        isAvailable: (id) => !(availability.get(id)?.disabled),
        unavailableReason: (id) => availability.get(id)?.reason || '',
        setSelected,
        getSelected: () => selectedId,
        getSelectedCard: () => cards.find((card) => card.id === selectedId) || null,
        visibleCards,
        counts,
    };
}

export default {
    buildStarCard,
    buildStarCards,
    findStarCard,
    starCardId,
    countStarCards,
    createStarCardState,
    normalizeElementList,
    STAR_CARD_MODEL_VERSION,
    STAR_CARD_SLOTS,
    TARGET_LABEL,
    ATTR_LABEL,
    TYPE_DEFS,
    ROMAN,
};
