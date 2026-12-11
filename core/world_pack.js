/**
 * core/world_pack.js — 世界规则包的校验、存储与读取
 * ============================================================================
 * 为什么需要这一层：
 *   战斗 / 物品 / 生产三个内核都内置了一张西幻刻度（力量/敏捷/体质/智力/精神、
 *   普通→神话六档、def/(def+2000)）。换一张修仙卡进来，五维全 0、品质全落"普通"，
 *   而且不报错——只是安静地算错。这个模块是唯一的真相源：抽取一次，三家共用。
 *
 * 数据来源：
 *   prompts/world_pack_init.js（世界规则抽取器，v1.1 起含 attrRoles）
 *   由插件 AI 抽取 → 本模块校验 → 存 storage（按 charScope）→ 各内核读
 *
 * 设计原则：
 *   1. 校验失败绝不抛异常，一律降级到内置包并留下可读原因。
 *      —— 插件不能因为"这张卡解析不了"就整个不能玩。
 *   2. 内置包直接复用 item-keeper 的 defaultPack()，不复制第二份。
 *      两份默认值一定是漂移的开始。
 *   3. 只读不写 MVU。这个包住在插件存储里，不进 stat_data。
 */

import { defaultPack as builtinPack } from '../src/item-keeper.js';

/** 引擎内部固定的五个语义槽。卡里的属性名千变万化，这五个不变。 */
export const SEMANTIC_SLOTS = Object.freeze(['str', 'agi', 'con', 'int', 'spi']);

/** 五个装备/物品槽位。 */
export const SLOT_KEYS = Object.freeze(['weapon', 'armor', 'trinket', 'consumable', 'material']);

/** 伤害模型三选一。 */
export const DAMAGE_KINDS = Object.freeze(['attr_scale', 'subtract', 'dice_pool']);

export const PACK_KEY = 'worldpack';
export const PACK_SCHEMA = 1;

/** 语义槽的中文说明，只用于诊断与 UI 提示。 */
export const SLOT_LABEL = Object.freeze({
    str: '物理主属性',
    agi: '敏捷',
    con: '体质',
    int: '智力',
    spi: '精神',
});

/* ------------------------------------------------------------------ 内置包 */

/** 内置回退包（命定之诗 v4.3 刻度）。返回深拷贝，调用方随便改。 */
export function defaultPack() {
    return JSON.parse(JSON.stringify(builtinPack()));
}

/* ------------------------------------------------------------------ 校验 */

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function isInt(v) { return isNum(v) && Math.floor(v) === v; }
function nonEmptyStr(v) { return typeof v === 'string' && v.trim().length > 0; }
function uniq(arr) { return new Set(arr).size === arr.length; }

/**
 * 校验并归一化一份抽取结果。
 * @param {object} raw 插件 AI 输出的 JSON（已 JSON.parse）
 * @returns {{ok:boolean, pack:object|null, errors:string[], warnings:string[]}}
 *   ok=false 时 pack 为 null，调用方应回落 defaultPack()
 */
export function validatePack(raw) {
    const errors = [];
    const warnings = [];

    if (!isObj(raw)) {
        return { ok: false, pack: null, errors: ['不是对象'], warnings };
    }

    const out = {};

    /* --- world --- */
    const w = isObj(raw.world) ? raw.world : {};
    out.world = {
        genre: nonEmptyStr(w.genre) ? w.genre.trim() : '其他',
        powerSystem: nonEmptyStr(w.powerSystem) ? w.powerSystem.trim() : '',
        evidence: typeof w.evidence === 'string' ? w.evidence.slice(0, 80) : '',
    };

    /* --- qualities：后面三张表的键都依赖它，必须先立住 --- */
    const qs = Array.isArray(raw.qualities) ? raw.qualities : [];
    if (qs.length < 3 || qs.length > 8) {
        errors.push('qualities 档数 ' + qs.length + '，要求 3~8');
        return { ok: false, pack: null, errors, warnings };
    }
    const names = [];
    const qualities = [];
    let lastGrade = -1;
    for (let i = 0; i < qs.length; i++) {
        const q = qs[i];
        if (!isObj(q)) { errors.push('qualities[' + i + '] 不是对象'); continue; }
        const name = nonEmptyStr(q.name) ? q.name.trim() : '';
        if (!name) { errors.push('qualities[' + i + '].name 为空'); continue; }
        if (names.indexOf(name) !== -1) { errors.push('qualities 重名：' + name); continue; }
        const mods = isInt(q.mods) && q.mods >= 0 ? q.mods : null;
        const effects = isInt(q.effects) && q.effects >= 0 ? q.effects : null;
        const grade = isInt(q.grade) && q.grade >= 0 ? q.grade : null;
        if (mods === null) { errors.push('qualities[' + i + '].mods 不是非负整数'); continue; }
        if (effects === null) { errors.push('qualities[' + i + '].effects 不是非负整数'); continue; }
        if (grade === null) { errors.push('qualities[' + i + '].grade 不是非负整数'); continue; }
        if (grade < lastGrade) { errors.push('qualities[' + i + '].grade 低于前一档（应单调不减）'); continue; }
        lastGrade = grade;
        names.push(name);
        qualities.push({ name, mods, effects, grade });
    }
    if (errors.length) return { ok: false, pack: null, errors, warnings };
    out.qualities = qualities;

    /* --- 三张数值表：键必须与 qualities 完全一致 --- */
    const table = (key, label) => {
        const src = isObj(raw[key]) ? raw[key] : null;
        if (!src) {
            errors.push(label + ' 缺失');
            return null;
        }
        const keys = Object.keys(src);
        const missing = names.filter(n => keys.indexOf(n) === -1);
        const extra = keys.filter(k => names.indexOf(k) === -1);
        if (missing.length) errors.push(label + ' 缺档：' + missing.join('/'));
        if (extra.length) errors.push(label + ' 有未知档：' + extra.join('/'));
        const res = {};
        names.forEach(n => {
            const v = src[n];
            if (!Array.isArray(v) || v.length !== 2 || !isInt(v[0]) || !isInt(v[1])) {
                errors.push(label + '[' + n + '] 不是 [整数下限, 整数上限]');
                return;
            }
            if (v[0] > v[1]) {
                errors.push(label + '[' + n + '] 下限大于上限');
                return;
            }
            res[n] = [v[0], v[1]];
        });
        return res;
    };
    out.equipValue = table('equipValue', 'equipValue');
    out.skillPower = table('skillPower', 'skillPower');
    out.skillCost = table('skillCost', 'skillCost');
    if (errors.length) return { ok: false, pack: null, errors, warnings };

    /* --- qualityAlias：可空，但值必须落在 qualities 里 --- */
    const alias = {};
    if (isObj(raw.qualityAlias)) {
        Object.keys(raw.qualityAlias).forEach(k => {
            const v = raw.qualityAlias[k];
            if (names.indexOf(v) === -1) {
                warnings.push('qualityAlias["' + k + '"] → "' + v + '" 不在品质表里，已丢弃');
                return;
            }
            alias[k] = v;
        });
    }
    out.qualityAlias = alias;

    /* --- tierCoef --- */
    const tc = Array.isArray(raw.tierCoef) ? raw.tierCoef.filter(isNum) : [];
    if (tc.length < 1) {
        errors.push('tierCoef 为空');
    } else if (tc.length > 8) {
        errors.push('tierCoef 超过 8 档');
    } else if (tc.some(v => v <= 0)) {
        errors.push('tierCoef 含非正数');
    }
    out.tierCoef = tc.slice();
    if (errors.length) return { ok: false, pack: null, errors, warnings };

    /* --- levelsPerTier --- */
    out.levelsPerTier = isInt(raw.levelsPerTier) && raw.levelsPerTier > 0 ? raw.levelsPerTier : 4;
    if (raw.levelsPerTier !== undefined && out.levelsPerTier !== raw.levelsPerTier) {
        warnings.push('levelsPerTier 非法，已按 4 处理');
    }

    /* --- progression（成长规则，v1.2）：缺失给中性默认，不判错 --- */
    const pg = isObj(raw.progression) ? raw.progression : {};
    if (!isObj(raw.progression)) {
        warnings.push('缺少 progression（成长规则），经验按「每级 20 点、无等级差加成」处理');
    }
    out.progression = {
        expSource: nonEmptyStr(pg.expSource) ? pg.expSource.trim().slice(0, 30) : '击败敌人',
        expPerLevel: isNum(pg.expPerLevel) && pg.expPerLevel > 0 ? pg.expPerLevel : 20,
        levelGapBonus: isNum(pg.levelGapBonus) && pg.levelGapBonus >= 0 ? pg.levelGapBonus : 0.1,
        perLevelNeed: isNum(pg.perLevelNeed) && pg.perLevelNeed > 0 ? pg.perLevelNeed : 100,
        maxLevel: isInt(pg.maxLevel) && pg.maxLevel > 0 ? pg.maxLevel : 99,
        pointsPerLevel: isInt(pg.pointsPerLevel) && pg.pointsPerLevel >= 0 ? pg.pointsPerLevel : 0,
        // 制作经验：卡里写了才给；没写就是 null（插件不写「获得经验」这一句）
        craftExp: (function () {
            const ce = pg.craftExp;
            if (isNum(ce) && ce > 0) return Math.round(ce);
            if (isObj(ce)) {
                const o = {};
                Object.keys(ce).forEach(k => {
                    const v = Number(ce[k]);
                    if (Number.isFinite(v) && v > 0) o[k] = Math.round(v);
                });
                return Object.keys(o).length ? o : null;
            }
            return null;
        })(),
    };

    /* --- attrs --- */
    const attrs = Array.isArray(raw.attrs)
        ? raw.attrs.filter(nonEmptyStr).map(s => s.trim())
        : [];
    if (attrs.length < 2 || attrs.length > 8) {
        errors.push('attrs 数量 ' + attrs.length + '，要求 2~8');
    } else if (!uniq(attrs)) {
        errors.push('attrs 有重名');
    }
    out.attrs = attrs;
    if (errors.length) return { ok: false, pack: null, errors, warnings };

    /* --- attrRoles：五键齐全，值取自 attrs 或 null，不许一詞两槽 --- */
    const roles = isObj(raw.attrRoles) ? raw.attrRoles : null;
    const norm = {};
    if (!roles) {
        warnings.push('缺少 attrRoles，五个语义槽全部留空（伤害只按技能威力与武器攻击算，属性不参与）');
        SEMANTIC_SLOTS.forEach(k => { norm[k] = null; });
    } else {
        SEMANTIC_SLOTS.forEach(k => {
            const v = roles[k];
            if (v === null || v === undefined) { norm[k] = null; return; }
            if (!nonEmptyStr(v)) {
                warnings.push('attrRoles.' + k + ' 不是字符串，已置空');
                norm[k] = null;
                return;
            }
            const word = v.trim();
            if (attrs.indexOf(word) === -1) {
                warnings.push('attrRoles.' + k + '="' + word + '" 不在 attrs 里，已置空（防止自造词导致读不到数值）');
                norm[k] = null;
                return;
            }
            norm[k] = word;
        });
        const used = SEMANTIC_SLOTS.map(k => norm[k]).filter(Boolean);
        if (new Set(used).size !== used.length) {
            // 一个词占两个槽会让同一属性被算两次，比缺失更危险
            errors.push('attrRoles 里有同一个属性占了两个槽：' + used.join('/'));
        }
        const unknown = Object.keys(roles).filter(k => SEMANTIC_SLOTS.indexOf(k) === -1);
        if (unknown.length) warnings.push('attrRoles 有未知槽位已忽略：' + unknown.join('/'));
    }
    out.attrRoles = norm;
    if (errors.length) return { ok: false, pack: null, errors, warnings };

    /* --- slots --- */
    const slotsIn = isObj(raw.slots) ? raw.slots : {};
    const slots = {};
    SLOT_KEYS.forEach(k => {
        const arr = Array.isArray(slotsIn[k]) ? slotsIn[k].filter(nonEmptyStr).map(s => s.trim()) : [];
        if (!arr.length) warnings.push('slots.' + k + ' 为空，该槽位将退回按名字正则判定');
        slots[k] = arr;
    });
    out.slots = slots;

    /* --- damageModel --- */
    const dm = isObj(raw.damageModel) ? raw.damageModel : {};
    const kind = DAMAGE_KINDS.indexOf(dm.kind) !== -1 ? dm.kind : 'attr_scale';
    if (dm.kind && DAMAGE_KINDS.indexOf(dm.kind) === -1) {
        warnings.push('damageModel.kind="' + dm.kind + '" 不认识，按 attr_scale 处理');
    }
    out.damageModel = {
        kind,
        attrMultiplier: isNum(dm.attrMultiplier) && dm.attrMultiplier > 0 ? dm.attrMultiplier : 10,
        defenseK: isNum(dm.defenseK) && dm.defenseK >= 0 ? dm.defenseK : 2000,
        rating: [],
    };
    if (Array.isArray(dm.rating)) {
        const rating = dm.rating
            .filter(r => isObj(r) && isNum(r.min) && isNum(r.mult))
            .map(r => ({
                min: r.min,
                mult: r.mult,
                label: nonEmptyStr(r.label) ? r.label.trim() : '',
            }))
            .sort((a, b) => b.min - a.min);
        // 同一 min 出现两次会让查表结果不确定
        const mins = rating.map(r => r.min);
        if (!uniq(mins)) {
            warnings.push('damageModel.rating 有重复的 min，保留先出现的那条');
            const seen = new Set();
            out.damageModel.rating = rating.filter(r => {
                if (seen.has(r.min)) return false;
                seen.add(r.min);
                return true;
            });
        } else {
            out.damageModel.rating = rating;
        }
    }

    /* --- bonusRatio --- */
    const br = isObj(raw.bonusRatio) ? raw.bonusRatio : {};
    out.bonusRatio = {
        armor: isObj(br.armor) ? { hpPerDef: isNum(br.armor.hpPerDef) ? br.armor.hpPerDef : 0 } : { hpPerDef: 0 },
        trinket: isObj(br.trinket) ? { mpPerCheck: isNum(br.trinket.mpPerCheck) ? br.trinket.mpPerCheck : 0 } : { mpPerCheck: 0 },
    };

    /* --- confidence / notes 只做展示，不参与计算 --- */
    out.confidence = isObj(raw.confidence) ? raw.confidence : {};
    out.notes = typeof raw.notes === 'string' ? raw.notes.slice(0, 200) : '';

    return { ok: errors.length === 0, pack: errors.length === 0 ? out : null, errors, warnings };
}

/* ------------------------------------------------------------------ 语义槽读取 */

/**
 * 把卡内原词还原成引擎语义槽的数值。
 * 这是「换卡不崩」的关键：所有内核都应该经过这里，而不是直接摸 attrs 的键。
 *
 * @param {object} pack 世界规则包
 * @param {object} attrsRaw 卡内的属性对象，如 { 根骨: 18, 神识: 9 }
 * @returns {{str:number,agi:number,con:number,int:number,spi:number}} 缺的槽为 0
 */
export function mapAttrs(pack, attrsRaw) {
    const out = { str: 0, agi: 0, con: 0, int: 0, spi: 0 };
    const src = isObj(attrsRaw) ? attrsRaw : {};
    const roles = (pack && isObj(pack.attrRoles)) ? pack.attrRoles : null;
    if (!roles) return out;
    SEMANTIC_SLOTS.forEach(k => {
        const word = roles[k];
        if (!word) return;
        const v = Number(src[word]);
        out[k] = Number.isFinite(v) ? v : 0;
    });
    return out;
}

/**
 * 属性名（卡内原词）→ 语义槽。取不到返回 null。
 * 用于「某件装备给了『神识 +2』，这个加成该落到哪个槽」。
 */
export function slotOfAttrName(pack, name) {
    const word = String(name || '').trim();
    if (!word || !pack || !isObj(pack.attrRoles)) return null;
    for (let i = 0; i < SEMANTIC_SLOTS.length; i++) {
        const k = SEMANTIC_SLOTS[i];
        if (pack.attrRoles[k] === word) return k;
    }
    return null;
}

/* ------------------------------------------------------------------ 存储 */

let rt = {
    getScope: null,   // () => string
    read: null,       // (scope, key) => Promise<any>
    write: null,      // (scope, key, val) => Promise<void>
};

let current = null;   // 已校验的包
let diag = {
    loaded: false,
    source: 'default',   // default | extract | manual
    at: 0,
    errors: [],
    warnings: [],
};

/**
 * @param {object} deps { getScope(), read(scope,key), write(scope,key,val) }
 */
export function installWorldPack(deps = {}) {
    rt.getScope = typeof deps.getScope === 'function' ? deps.getScope : null;
    rt.read = typeof deps.read === 'function' ? deps.read : null;
    rt.write = typeof deps.write === 'function' ? deps.write : null;
    return { ok: !!(rt.getScope && rt.read && rt.write) };
}

function scope() {
    try { return rt.getScope ? String(rt.getScope() || '') : ''; } catch (_) { return ''; }
}

/** 当前生效的包。永远有值：没抽过 / 抽失败都返回内置包。 */
export function getPack() {
    return current || defaultPack();
}

/** 当前包是不是内置（即还没有为本卡抽过）。 */
export function isBuiltinPack() {
    return !current;
}

/**
 * 从存储读回上一轮的包。启动时调用一次，失败不阻断。
 * @returns {Promise<{ok:boolean, from:string}>}
 */
export async function ensurePack() {
    const sc = scope();
    if (!sc || !rt.read) {
        current = null;
        diag = { loaded: false, source: 'default', at: Date.now(), errors: ['未注入存储依赖'], warnings: [] };
        return { ok: false, from: 'default' };
    }
    try {
        const rec = await rt.read(sc, PACK_KEY);
        if (!rec || !rec.raw) {
            current = null;
            diag = { loaded: false, source: 'default', at: Date.now(), errors: [], warnings: [] };
            return { ok: true, from: 'default' };
        }
        const v = validatePack(rec.raw);
        if (!v.ok) {
            // 存储才是真相源：盘上那份坏了，内存里就不能继续拿旧包冒充「已生效」。
            current = null;
            diag = { loaded: false, source: 'default', at: Date.now(), errors: v.errors, warnings: v.warnings };
            console.warn('[WOA] 世界规则包校验失败，回落内置包：' + v.errors.join('；'));
            return { ok: false, from: 'default' };
        }
        current = v.pack;
        diag = { loaded: true, source: rec.source || 'extract', at: rec.at || 0, errors: [], warnings: v.warnings };
        return { ok: true, from: diag.source };
    } catch (e) {
        current = null;
        diag = { loaded: false, source: 'default', at: Date.now(), errors: [String(e && e.message || e)], warnings: [] };
        return { ok: false, from: 'default' };
    }
}

/**
 * 写入一份新的包。校验不过就不落盘、不切换。
 * @param {object} raw 抽取结果
 * @param {string} source 'extract' | 'manual'
 * @returns {{ok:boolean, errors:string[], warnings:string[], pack:object|null}}
 */
export async function setPack(raw, source = 'extract') {
    const v = validatePack(raw);
    if (!v.ok) {
        diag = { loaded: !!current, source: current ? diag.source : 'default', at: Date.now(), errors: v.errors, warnings: v.warnings };
        return { ok: false, errors: v.errors, warnings: v.warnings, pack: null };
    }
    current = v.pack;
    diag = { loaded: true, source, at: Date.now(), errors: [], warnings: v.warnings };

    const sc = scope();
    if (sc && rt.write) {
        try {
            await rt.write(sc, PACK_KEY, { schema: PACK_SCHEMA, at: Date.now(), source, raw, warnings: v.warnings });
        } catch (e) {
            diag.warnings = diag.warnings.concat(['落盘失败：' + String(e && e.message || e)]);
        }
    }
    return { ok: true, errors: [], warnings: v.warnings, pack: v.pack };
}

/** 清空当前包，回到内置。用于换卡或手动重置。 */
export async function clearPack() {
    current = null;
    diag = { loaded: false, source: 'default', at: Date.now(), errors: [], warnings: [] };
    const sc = scope();
    if (sc && rt.write) {
        try { await rt.write(sc, PACK_KEY, null); } catch (_) { /* noop */ }
    }
    return { ok: true };
}

/** 诊断信息（设置页 / 控制台 / selftest 用）。 */
export function getPackDiag() {
    const p = getPack();
    return {
        builtin: !current,
        source: diag.source,
        loaded: diag.loaded,
        at: diag.at,
        errors: diag.errors.slice(),
        warnings: diag.warnings.slice(),
        world: p.world,
        qualities: (p.qualities || []).map(q => q.name),
        attrs: (p.attrs || []).slice(),
        attrRoles: Object.assign({}, p.attrRoles || {}),
        tierCoef: (p.tierCoef || []).slice(),
        levelsPerTier: p.levelsPerTier,
        damageModel: { kind: p.damageModel?.kind, attrMultiplier: p.damageModel?.attrMultiplier, defenseK: p.damageModel?.defenseK, ratingCount: (p.damageModel?.rating || []).length },
    };
}

export default {
    SEMANTIC_SLOTS, SLOT_KEYS, DAMAGE_KINDS, SLOT_LABEL, PACK_KEY, PACK_SCHEMA,
    defaultPack, validatePack, mapAttrs, slotOfAttrName,
    installWorldPack, ensurePack, getPack, isBuiltinPack, setPack, clearPack, getPackDiag,
};
