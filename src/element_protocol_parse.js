/**
 * src/element_protocol_parse.js — 新元素协议技能记录 → 引擎/共享星纹卡形（纯适配）
 * ============================================================================
 * 只做一件事：把「物品技能生成协议 · 元素组合完整版（2026-12-20）」的技能记录
 * （纯文本块或已有 MVU 同类键对象）规范成 combat-v7 / 共享星纹能直接消费的结构化卡。
 *
 * 这里不复制任何元素倍率、伤害公式或组合表：
 *   - 元素文本解析与槽位/等级/首元素校验复用 element_resolver.parseElements + element_data；
 *   - 效果链、动作基础词条数值、伤害倍率全部留给 element_resolver / combat-v7。
 *
 * 失败不静默：
 *   - 新协议记录非法 → status:'invalid'，带机器可读 code 与中文 message，card=null；
 *   - 生产技能/非战斗载体 → status:'excluded'，不进入战斗牌池；
 *   - 旧卡（旧词缀/旧效果句，没有新协议标记）→ status:'unrecognized'，由调用方走旧路径。
 *
 * 纯函数：不碰 DOM / MVU / 网络 / 随机。
 */
import { parseElements } from './element_resolver.js';
import {
    RARITY_SLOTS, ATTRIBUTE_TO_ELEMENT, ATTRIBUTE_KEY_TO_CN,
} from './element_data.js';

export const ELEMENT_PROTOCOL_VERSION = '2026-12-20';
export const PROTOCOL_TAG = 'element-2026-12-20';

const ATTRIBUTE_TO_KEY = Object.freeze({
    力量: 'str', 敏捷: 'agi', 体质: 'con', 智力: 'int', 精神: 'spi',
    str: 'str', agi: 'agi', con: 'con', int: 'int', spi: 'spi', per: 'spi',
});
const ATTR_SOURCE = '力量|敏捷|体质|智力|精神';
const TARGET_SOURCE = '单体敌方|2名敌方|3名敌方|全体敌方|单体友方|2名友方|全体友方|自身|环境';
const EN_TARGET_TO_CN = Object.freeze({
    self: '自身', ally: '单体友方', twoAllies: '2名友方', allAllies: '全体友方',
    enemy: '单体敌方', twoEnemies: '2名敌方', threeEnemies: '3名敌方',
    allEnemies: '全体敌方', environment: '环境',
});
const ALLOWED_TARGETS = new Set(Object.values(EN_TARGET_TO_CN));
const ENEMY_TARGETS = new Set(['单体敌方', '2名敌方', '3名敌方', '全体敌方']);
const CORE_FUNCTIONS = new Set(['伤害', '治疗', '控制', '增益', '减益', '功能']);
const DAMAGE_TYPES = new Set(['物理', '灼热', '冰冷', '锐风', '磐岩', '幽冥']);
const ACTION_AFFIX_NAMES = Object.freeze(['预攻', '援护', '治疗', '迅捷', '招架']);
const MULT_LINE_RE = /\d+(?:\.\d+)?\s*%\s*[^\s［］\[\]；;]*\s*伤害/;
const MULT_TYPE_RE = /\d+(?:\.\d+)?\s*%\s*([^\s［］\[\]；;0-9]{1,4})\s*伤害/;
const AFFIX_TOKEN_RE = /[［【\[]?\s*([ⅠⅡⅢⅣⅤⅥ1-6])\s*(预攻|援护|治疗|迅捷|招架)\s*[］】\]]?/g;
const CRAFT_TAGS_RE = /锻造|炼金|烹饪|裁缝/;

function str(v) { return v == null ? '' : String(v); }
function trim(v) { return str(v).trim(); }
function firstDefined(obj, keys) {
    if (!obj || typeof obj !== 'object') return undefined;
    for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
            return obj[key];
        }
    }
    return undefined;
}

/* ============================ 纯文本块 ============================ */

const BLOCK_FIELD_RE = /^(品质|类型|消耗|标签|效果|元素|描述|名称|特性)\s*[:：]\s*([\s\S]*)$/;

/**
 * 解析一个协议文本块，返回原始字段对象（不做元素/动作规则校验）。
 * 支持：
 *   [主动攻击技能 · 稀有 3 槽位]   ← 可省略的标题行
 *   技能名
 *   品质：稀有
 *   类型：主动
 *   消耗：［攻击：260 SP］
 *   标签：［敏捷］［3名敌方］［核心功能：伤害］［威力：320］
 *   效果：
 *   对［3名敌方］造成［100%冰冷伤害］
 *   元素：Ⅲ风 Ⅲ水 Ⅲ水
 *   描述：……
 */
export function parseSkillText(text) {
    const raw = str(text).replace(/\\n/g, '\n').replace(/\r\n?/g, '\n');
    const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
    const record = {
        name: '', quality: '', type: '', cost: '', tags: [], effect: [],
        elements: undefined, desc: '', raw,
    };
    let field = '';
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // 标题行（示例里的 [主动攻击技能 · 稀有 3 槽位]）只是说明，不是字段。
        if (!field && i === 0 && /^[［\[][^］\]]+[］\]]$/.test(line)) continue;
        const m = line.match(BLOCK_FIELD_RE);
        if (m) {
            field = m[1];
            const value = trim(m[2]);
            if (field === '品质') record.quality = value;
            else if (field === '类型') record.type = value;
            else if (field === '消耗') record.cost = value;
            else if (field === '标签') { if (value) record.tags.push(value); }
            else if (field === '效果') { if (value) record.effect.push(value); }
            else if (field === '元素') record.elements = value;
            else if (field === '描述') { record.desc = value; }
            else if (field === '名称') record.name = value;
            continue;
        }
        if (!field) {
            if (!record.name) record.name = line;
            continue;
        }
        if (field === '效果') record.effect.push(line);
        else if (field === '标签') record.tags.push(line);
        else if (field === '描述') record.desc = record.desc ? (record.desc + '\n' + line) : line;
    }
    record.tags = record.tags.join('\n');
    return record;
}

/* ============================ 字段读取 ============================ */

function fieldsOf(input) {
    return (input && typeof input === 'object' && input.fields && typeof input.fields === 'object')
        ? input.fields : {};
}

function pickField(input, f, keys) {
    return firstDefined(input, keys) !== undefined ? firstDefined(input, keys) : firstDefined(f, keys);
}

function normalizeTags(raw) {
    if (raw == null || raw === '') return [];
    const out = [];
    const pushClean = (s) => {
        const t = trim(s).replace(/^[［\[]\s*/, '').replace(/\s*[］\]]$/, '').trim();
        if (t && !out.includes(t)) out.push(t);
    };
    const scan = (value) => {
        if (value == null) return;
        if (Array.isArray(value)) { value.forEach(scan); return; }
        if (typeof value === 'object') return;
        const s = trim(value);
        if (!s) return;
        const brackets = s.match(/[［\[]([^［］\[\]]+)[］\]]/g);
        if (brackets && brackets.length) {
            brackets.forEach(b => pushClean(b));
            return;
        }
        const parts = s.split(/[|,，;；\n]+/).map(x => x.trim()).filter(Boolean);
        if (parts.length > 1) parts.forEach(pushClean);
        else pushClean(s);
    };
    scan(raw);
    return out;
}

function normalizeEffectText(input, f) {
    let raw = pickField(input, f, ['effectText', 'effects', 'effect', '效果', '效果行']);
    if (raw == null || raw === '') return '';
    if (Array.isArray(raw)) {
        return raw.map(x => {
            if (typeof x === 'string') return x;
            if (x && typeof x === 'object') return Object.entries(x).map(([k, v]) => `${k}：${v}`).join('；');
            return str(x);
        }).filter(Boolean).join('\n');
    }
    if (typeof raw === 'object') {
        return Object.entries(raw).map(([k, v]) => `${k}：${v}`).join('\n');
    }
    return str(raw).replace(/\\n/g, '\n').replace(/\r\n?/g, '\n');
}

function parseCostRaw(raw) {
    const out = { mp: undefined, sp: undefined, kind: null, present: false, text: '' };
    if (raw == null || raw === '') return out;
    out.present = true;
    if (typeof raw === 'object' && !Array.isArray(raw)) {
        const mp = firstDefined(raw, ['mp', 'MP', '法力', '法力值', '魔力', '魔力值', '灵力']);
        const sp = firstDefined(raw, ['sp', 'SP', '体力', '体力值', '精力', '精力值']);
        if (mp != null && Number.isFinite(Number(mp))) out.mp = Number(mp);
        if (sp != null && Number.isFinite(Number(sp))) out.sp = Number(sp);
        const kindText = str(firstDefined(raw, ['kind', 'type', '消耗类型', '方式']));
        out.text = kindText;
        if (/攻击/.test(kindText)) out.kind = 'attack';
        else if (/动作/.test(kindText)) out.kind = 'action';
        return out;
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        out.mp = raw;
        return out;
    }
    const text = str(raw);
    out.text = text;
    if (/^\s*[［\[]?\s*攻击\s*[:：]/.test(text) || /攻击\s*[:：]/.test(text)) out.kind = 'attack';
    else if (/^\s*[［\[]?\s*动作\s*[:：]/.test(text) || /动作\s*[:：]/.test(text)) out.kind = 'action';
    const spRe = /(?:SP|体力值?|精力值?)\s*[:：×x]?\s*(\d+)|(\d+)\s*点?\s*(?:SP|体力值?|精力值?)/gi;
    const mpRe = /(?:MP|法力值?|魔力值?|灵力值?)\s*[:：×x]?\s*(\d+)|(\d+)\s*点?\s*(?:MP|法力值?|魔力值?|灵力值?)/gi;
    let m;
    while ((m = spRe.exec(text))) {
        const v = Number(m[1] || m[2]);
        if (Number.isFinite(v)) { out.sp = v; break; }
    }
    while ((m = mpRe.exec(text))) {
        const v = Number(m[1] || m[2]);
        if (Number.isFinite(v)) { out.mp = v; break; }
    }
    if (out.mp === undefined && out.sp === undefined) {
        const bare = text.match(/^\s*(\d+)\s*$/);
        if (bare) out.mp = Number(bare[1]);
        else if (/^\s*[［\[]?\s*无\s*[］\]]?\s*$/.test(text) || /免费|无需消耗/.test(text)) {
            out.mp = 0; out.sp = 0;
        }
    }
    return out;
}

function attrInfoFrom(record, f, tagText) {
    let raw = pickField(record, f, ['attribute', 'associatedAttribute', 'attr', '关联属性', '属性']);
    let cn = '';
    if (raw != null && raw !== '' && typeof raw !== 'object') {
        const s = trim(raw);
        if (ATTRIBUTE_TO_ELEMENT[s]) cn = s;
        else if (ATTRIBUTE_TO_KEY[s.toLowerCase()]) cn = ATTRIBUTE_KEY_TO_CN[ATTRIBUTE_TO_KEY[s.toLowerCase()]];
        else if (ATTRIBUTE_KEY_TO_CN[s.toLowerCase()]) cn = ATTRIBUTE_KEY_TO_CN[s.toLowerCase()];
    }
    if (!cn) {
        const m = tagText.match(new RegExp(ATTR_SOURCE));
        if (m) cn = m[0];
    }
    const key = cn ? ATTRIBUTE_TO_KEY[cn] : '';
    return { raw, cn, key };
}

function targetFrom(record, f, tagText) {
    let raw = pickField(record, f, ['targetMode', 'target', '目标']);
    let target = '';
    if (raw != null && raw !== '' && typeof raw !== 'object') {
        const s = trim(raw);
        if (EN_TARGET_TO_CN[s]) target = EN_TARGET_TO_CN[s];
        else if (ALLOWED_TARGETS.has(s)) target = s;
        else return { target: s, invalid: true, raw };
    }
    if (!target) {
        const m = tagText.match(new RegExp(TARGET_SOURCE));
        if (m) target = m[0];
    }
    return { target, invalid: false, raw };
}

function coreFunctionFrom(record, f, tagText) {
    let raw = pickField(record, f, ['coreFunction', 'core_function', '核心功能']);
    let fn = '';
    if (raw != null && raw !== '') {
        fn = trim(raw);
        if (fn === '辅助') fn = '功能';
        else {
            const m = fn.match(/^(伤害|治疗|控制|增益|减益|功能)/);
            fn = m ? m[1] : fn;
        }
    }
    if (!fn) {
        const m = tagText.match(/核心功能\s*[:：]\s*(伤害|治疗|控制|增益|减益|功能|辅助)/);
        if (m) {
            fn = m[1] === '辅助' ? '功能' : m[1];
        } else {
            const bare = tagText.match(/核心功能\s*[:：]\s*(\S+)/);
            if (bare) fn = bare[1] === '辅助' ? '功能' : bare[1];
        }
    }
    return fn;
}

function powerFrom(record, f, tagText) {
    const direct = pickField(record, f, ['power', '威力', '技能威力']);
    if (direct != null && direct !== '' && typeof direct !== 'object') {
        const n = Number(str(direct).replace(/[^\d.]/g, ''));
        if (Number.isFinite(n)) return n;
    }
    const m = tagText.match(/威力\s*[:：]?\s*(\d+)/);
    return m ? Number(m[1]) : undefined;
}

function elementsRawFrom(record, f, effectText, tagRaw) {
    const direct = pickField(record, f, ['elements', 'element', 'elementText', '元素']);
    if (direct != null && direct !== '') {
        return { value: typeof direct === 'string' ? trim(direct) : direct, source: 'field' };
    }
    const m = effectText.match(/元素\s*[:：]\s*([^\n\r；;]+)/);
    if (m) return { value: trim(m[1]), source: 'effect' };
    if (typeof tagRaw === 'string') {
        const tm = tagRaw.match(/元素\s*[:：]\s*([^\n\r；;]+)/);
        if (tm) return { value: trim(tm[1]), source: 'tag' };
    }
    return null;
}

function isProduction(record, f, tagText, typeText) {
    if (/生产/.test(typeText)) return true;
    const hasProdTag = /(?:^|\s)生产(?:\s|$)/.test(tagText) || /［生产］|\[生产\]/.test(tagText)
        || (Array.isArray(record.tags) && record.tags.some(t => /^生产$/.test(trim(t))));
    const hasCraftTag = CRAFT_TAGS_RE.test(tagText)
        || (Array.isArray(record.tags) && record.tags.some(t => CRAFT_TAGS_RE.test(trim(t))));
    if (hasProdTag && hasCraftTag) return true;
    // 生成技能常见：[生产][锻造][部位：武器]，标签清洗后是三个独立项，tagText 里同时出现生产与锻造。
    if (/生产/.test(tagText) && CRAFT_TAGS_RE.test(tagText)) return true;
    return false;
}

function isNonCombatCarrier(typeText) {
    return /^(?:材料|半成品|消耗品|武器|防具|饰品|装备)(?:$|[·\s])/.test(typeText)
        || (/(?:材料|半成品)/.test(typeText) && !/技能/.test(typeText));
}

/* ============================ 识别 / 结果 ============================ */

function result(partial) {
    return Object.assign({
        protocol: PROTOCOL_TAG,
        version: ELEMENT_PROTOCOL_VERSION,
        recognized: false,
        ok: false,
        status: 'unrecognized',
        card: null,
        code: 'NOT_ELEMENT_PROTOCOL',
        message: null,
        warnings: [],
    }, partial);
}

function fail(code, message, warnings) {
    return result({
        recognized: true, ok: false, status: 'invalid',
        code, message, warnings: warnings || [],
    });
}

function exclude(code, message) {
    return result({
        recognized: true, ok: false, status: 'excluded',
        code, message,
    });
}

/* ============================ 主入口 ============================ */

/**
 * 适配一个技能记录（纯文本块 / 已解析字段对象 / 已带 elements 的 MVU 对象）。
 *
 * @param {string|object} input
 * @param {object} [opts] { name?:string } 调用方提供的稳定名称（map 键）
 * @returns {object} {
 *   protocol, version, recognized, ok, status:'ok'|'invalid'|'excluded'|'unrecognized',
 *   card, code, message, warnings
 * }
 */
export function adaptElementSkill(input, opts = {}) {
    let record;
    if (typeof input === 'string') {
        record = parseSkillText(input);
    } else if (input && typeof input === 'object') {
        record = input;
    } else {
        return result({});
    }
    const f = fieldsOf(record);
    const tagRaw = pickField(record, f, ['tags', 'tag', '标签']);
    const tags = normalizeTags(tagRaw);
    const tagText = tags.join(' ');
    const typeText = trim(pickField(record, f, ['type', '类型']));
    const kindRaw = trim(pickField(record, f, ['kind', 'cardKind'])).toLowerCase();
    const effectText = normalizeEffectText(record, f);
    const costTextRaw = pickField(record, f, ['cost', '消耗', '消耗值']);
    const costFromTag = tags.find(t => /^消耗\s*[:：]/.test(t));
    const costRaw = costTextRaw !== undefined ? costTextRaw : costFromTag;
    const name = trim(firstDefined(record, ['name', '名称', '技能名', '技能名称', 'title'])
        ?? firstDefined(f, ['name', '名称', '技能名', '技能名称', 'title'])
        ?? opts.name ?? '');

    const directElements = pickField(record, f, ['elements', 'element', 'elementText', '元素']);
    const hasElementDeclaration = (directElements != null && directElements !== '')
        || /元素\s*[:：]/.test(effectText)
        || /元素\s*[:：]/.test(tagRaw);
    const hasCoreTag = /核心功能\s*[:：]/.test(tagText);
    const hasBaseAffix = /基础词条\s*[:：]/.test(effectText)
        || pickField(record, f, ['基础词条', 'basicAffix', 'baseAffix']) != null;
    const hasBracketCost = typeof costRaw === 'string' && /[［\[]\s*(?:攻击|动作)\s*[:：]/.test(costRaw);
    const hasNewStyleCost = costRaw && typeof costRaw === 'object' && !Array.isArray(costRaw)
        && (['mp', 'sp', 'MP', 'SP', 'kind', 'type'].some(k => costRaw[k] != null));
    const passiveLikeNew = /被动/.test(typeText) && /自身/.test(tagText)
        && new RegExp(ATTR_SOURCE).test(tagText);
    const activeLikeNew = /主动/.test(typeText)
        && (hasCoreTag || hasBracketCost || hasBaseAffix || hasNewStyleCost);

    // 生产技能：类型生产 / 生产双标签 —— 即使被误分类成主动且写了元素，也不进战斗牌池。
    if (isProduction(record, f, tagText, typeText)) {
        return exclude('PRODUCTION_SKILL', '生产技能不进入战斗牌池');
    }
    if (isNonCombatCarrier(typeText)) {
        return exclude('NON_COMBAT_CARRIER', `非战斗载体（${typeText}）不进入战斗牌池`);
    }

    const recognized = hasElementDeclaration || hasCoreTag || hasBaseAffix || hasBracketCost
        || hasNewStyleCost || passiveLikeNew || activeLikeNew;
    if (!recognized) return result({});

    const warnings = [];

    /* ---- 品质 ---- */
    const quality = trim(pickField(record, f, ['quality', 'q', 'rarity', '品质']));
    if (!RARITY_SLOTS[quality]) {
        return fail('INVALID_QUALITY', `品质无效或缺失：${quality || '（空）'}`, warnings);
    }
    const slots = RARITY_SLOTS[quality];

    /* ---- 元素 ---- */
    const rawElements = elementsRawFrom(record, f, effectText, tagRaw);
    if (!rawElements || rawElements.value == null || rawElements.value === '') {
        return fail('MISSING_ELEMENTS', '缺少元素行或元素字段', warnings);
    }
    let elementList;
    try {
        elementList = parseElements(rawElements.value);
    } catch (err) {
        return fail('ELEMENT_PARSE_ERROR', `元素无法解析：${err && err.message ? err.message : String(err)}`, warnings);
    }
    if (elementList.length !== slots) {
        return fail('SLOT_COUNT_MISMATCH',
            `元素数量（${elementList.length}）必须等于「${quality}」品质槽位（${slots}）`, warnings);
    }
    const over = elementList.find(e => e.level > slots);
    if (over) {
        return fail('ELEMENT_LEVEL_EXCEEDS_QUALITY',
            `元素等级不得超过「${quality}」品质上限 ${slots}（实际：${over.key}${over.level}）`, warnings);
    }

    /* ---- 关联属性 / 首元素 ---- */
    const attr = attrInfoFrom(record, f, tagText);
    if (attr.cn) {
        const expected = ATTRIBUTE_TO_ELEMENT[attr.cn];
        if (expected && elementList[0].key !== expected) {
            return fail('FIRST_ELEMENT_MISMATCH',
                `首元素必须与「${attr.cn}」关联元素${expected}一致（实际：${elementList[0].key}）`, warnings);
        }
    }

    /* ---- 目标 / 核心功能 ---- */
    const targetInfo = targetFrom(record, f, tagText);
    if (targetInfo.invalid) {
        return fail('INVALID_TARGET', `目标无效：${targetInfo.raw}`, warnings);
    }
    const target = targetInfo.target;
    const coreFunction = coreFunctionFrom(record, f, tagText);
    if (coreFunction && !CORE_FUNCTIONS.has(coreFunction)) {
        return fail('INVALID_CORE_FUNCTION', `核心功能无效：${coreFunction}`, warnings);
    }

    /* ---- 消耗 / 威力 / 类型 ---- */
    const cost = parseCostRaw(costRaw);
    const power = powerFrom(record, f, tagText);

    let kind = '';
    if (/被动/.test(typeText) || kindRaw === 'passive') kind = 'passive';
    else if (cost.kind) kind = cost.kind === 'attack' ? 'atk' : 'act';
    else if (kindRaw === 'atk' || kindRaw === 'attack' || kindRaw === 'basic') kind = 'atk';
    else if (kindRaw === 'act' || kindRaw === 'action') kind = 'act';
    else if (/动作|领域|法则|权柄|辅助/.test(typeText + ' ' + tagText)) kind = 'act';
    else if (power > 0 || coreFunction === '伤害' || /攻击|伤害/.test(tagText)) kind = 'atk';
    else if (hasBaseAffix) kind = 'act';
    else kind = 'act';

    if (kind !== 'passive' && kindRaw && cost.kind) {
        const explicit = (kindRaw === 'atk' || kindRaw === 'attack' || kindRaw === 'basic') ? 'atk'
            : (kindRaw === 'act' || kindRaw === 'action') ? 'act' : '';
        const fromCost = cost.kind === 'attack' ? 'atk' : 'act';
        if (explicit && explicit !== fromCost) {
            return fail('COST_KIND_MISMATCH',
                `消耗类型（${cost.kind === 'attack' ? '攻击' : '动作'}）与技能类型（${explicit}）不一致`, warnings);
        }
    }

    /* ---- 效果行：基础倍率 / 基础词条 ---- */
    const effectLines = effectText.split(/\r?\n|；|;/).map(l => l.trim()).filter(Boolean);
    const multiplierLines = effectLines.filter(l => MULT_LINE_RE.test(l));
    const baseMultiplierText = multiplierLines.join('\n');

    // 动作基础词条：直接字段优先，否则扫效果行；同一行多个词条也算多条。
    let affixSources = [];
    const directAffix = pickField(record, f, ['基础词条', 'basicAffix', 'baseAffix']);
    if (directAffix != null && directAffix !== '') {
        if (Array.isArray(directAffix)) affixSources = directAffix.map(trim).filter(Boolean);
        else if (typeof directAffix === 'object') {
            const lv = directAffix.lv ?? directAffix.level;
            const nm = directAffix.name;
            if (lv != null && nm) affixSources = [String(lv) + String(nm)];
        } else affixSources = [trim(directAffix)];
    } else {
        affixSources = effectLines
            .filter(l => /^基础词条\s*[:：]/.test(l))
            .map(l => l.replace(/^基础词条\s*[:：]\s*/, '').trim())
            .filter(Boolean);
    }
    const affixTokens = [];
    for (const src of affixSources) {
        AFFIX_TOKEN_RE.lastIndex = 0;
        let m;
        while ((m = AFFIX_TOKEN_RE.exec(src))) affixTokens.push(m[0].trim());
    }
    const basicAffixText = affixSources.length === 1 && affixTokens.length === 1
        ? affixSources[0] : (affixTokens[0] || '');

    if (target && !ALLOWED_TARGETS.has(target)) {
        return fail('INVALID_TARGET', `目标无效：${target}`, warnings);
    }
    if (kind !== 'passive' && !target) {
        return fail('MISSING_TARGET', '主动技能缺少合法目标标签', warnings);
    }
    if (kind === 'atk' && target && !ENEMY_TARGETS.has(target)) {
        return fail('ATTACK_TARGET_MUST_BE_ENEMY', `攻击技能目标必须为敌方目标（实际：${target}）`, warnings);
    }

    if (kind === 'atk') {
        if (!multiplierLines.length) {
            return fail('ATTACK_MISSING_MULTIPLIER',
                '攻击技能效果第一行必须是基础倍率段（如 对［目标］造成［N%伤害类型］伤害）', warnings);
        }
        for (const line of multiplierLines) {
            const tm = line.match(MULT_TYPE_RE);
            const dt = tm ? tm[1] : '';
            if (dt && !DAMAGE_TYPES.has(dt)) {
                return fail('INVALID_DAMAGE_TYPE',
                    `伤害类型无效：${dt}（只允许 物理/灼热/冰冷/锐风/磐岩/幽冥）`, warnings);
            }
        }
        if (target) {
            const lineTarget = baseMultiplierText.match(new RegExp(TARGET_SOURCE));
            if (lineTarget && lineTarget[0] !== target) {
                return fail('ATTACK_TARGET_MISMATCH',
                    `基础倍率段目标（${lineTarget[0]}）与标签目标（${target}）不一致`, warnings);
            }
        }
        if (affixSources.length) {
            warnings.push({ code: 'ATTACK_HAS_BASE_AFFIX', message: '攻击技能不应写基础词条（已忽略）' });
        }
    }

    if (kind === 'act') {
        const hasDamage = multiplierLines.length > 0
            || /造成\s*[［\[【]?\s*\d+(?:\.\d+)?\s*(?:%|点)?[^\n]*伤害/.test(effectText);
        if ((power != null && power > 0) || hasDamage) {
            return fail('ACTION_DAMAGE_NOT_ALLOWED',
                '动作技能不得写威力、基础倍率或即时伤害（普通攻击不能写成动作）', warnings);
        }
        if (!affixSources.length) {
            return fail('ACTION_MISSING_AFFIX',
                '动作技能必须且只能写一条基础词条（预攻/援护/治疗/迅捷/招架）', warnings);
        }
        if (affixSources.length > 1 || affixTokens.length > 1) {
            return fail('ACTION_MULTIPLE_AFFIX', '动作技能只能有一条基础词条', warnings);
        }
        if (affixTokens.length !== 1) {
            return fail('ACTION_INVALID_AFFIX',
                `基础词条须为一条Ⅰ至Ⅵ级动作词条：${affixSources[0] || '（空）'}`, warnings);
        }
        if (coreFunction === '伤害') {
            warnings.push({ code: 'ACTION_CORE_DAMAGE', message: '动作技能核心功能不应写「伤害」' });
        }
    }

    /* ---- 生成卡形（数值/效果链交给引擎） ---- */
    const card = {
        protocol: PROTOCOL_TAG,
        protocolVersion: ELEMENT_PROTOCOL_VERSION,
        name: name || opts.name || '',
        kind,
        quality,
        elements: rawElements.value,
        elementList,
        tags,
        type: typeText,
        effectText,
        desc: trim(pickField(record, f, ['desc', 'description', '描述'])),
        fields: (input && typeof input === 'object') ? input : {
            名称: name, 品质: quality, 类型: typeText, 消耗: costRaw,
            标签: tags, 效果: effectText, 元素: rawElements.value,
            描述: trim(pickField(record, f, ['desc', 'description', '描述'])),
        },
    };
    if (attr.cn) {
        card.attr = attr.key;
        card.attribute = attr.cn;
        card.attrName = attr.cn;
    }
    if (target) card.target = target;
    if (coreFunction) card.coreFunction = coreFunction;
    if (power != null && Number.isFinite(power)) card.power = power;
    if (cost.present && (cost.mp !== undefined || cost.sp !== undefined)) {
        card.cost = { mp: cost.mp || 0, sp: cost.sp || 0 };
    }
    if (kind === 'passive') card.passive = true;
    if (kind === 'act') {
        card.basicAffix = basicAffixText;
        card.basicAffixText = basicAffixText;
    }
    if (kind === 'atk') {
        card.baseMultiplierText = baseMultiplierText;
    }

    return result({
        recognized: true, ok: true, status: 'ok',
        card, code: null, message: null, warnings,
    });
}

export default {
    ELEMENT_PROTOCOL_VERSION, PROTOCOL_TAG,
    parseSkillText, adaptElementSkill,
    ACTION_AFFIX_NAMES, DAMAGE_TYPES,
};
