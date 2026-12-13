/**
 * core/lexicon_store.js — 物品词表与生成协议的存储 / 校验
 * ============================================================================
 * 存的是「插件 AI 把引擎能力翻成本世界用词」的结果：
 *   { protocol, effects[{id,term,syntax,params,target,alias}], mods[{key,term,syntax}],
 *     attrs[{slot,term,effect}], qualities[{term,grade}], types{}, craftDomains[], world{} }
 *
 * 校验的底线（与《核心原则》一致）：
 *   - protocol 必须存在且够长 —— 否则注入出去是一条空协议，比不注入更糟
 *   - effect.id 必须在引擎清单里 —— 否则就是「协议写了、引擎算不了」
 *   - 术语必须唯一 —— 反查表靠它，重复就会算错
 *   - 五个语义槽必须齐全（值可以为 null，但不能没有键）
 */
import { LEXICON, HOOKS } from '../src/lexicon_data.js';

let rt = { getScope: null, read: null, write: null };
let current = null;
const KEY = 'item_lexicon';

export function installLexiconStore(deps = {}) {
    rt.getScope = typeof deps.getScope === 'function' ? deps.getScope : null;
    rt.read = typeof deps.read === 'function' ? deps.read : null;
    rt.write = typeof deps.write === 'function' ? deps.write : null;
    return { ok: !!(rt.getScope && rt.read && rt.write) };
}

function scope() {
    try { return rt.getScope ? String(rt.getScope() || '') : ''; } catch (_) { return ''; }
}

export function getLexicon() { return current; }

export function isLexiconReady() {
    return !!(current && typeof current.protocol === 'string' && current.protocol.length >= 120);
}

export async function loadLexicon() {
    try {
        const v = rt.read ? await rt.read(scope(), KEY, null) : null;
        current = (v && typeof v === 'object') ? v : null;
    } catch (_) { current = null; }
    return current;
}

/** 反查表：术语（含别名） → 引擎 id。重复术语直接判错，不允许「先到先得」。 */
export function buildReverseMap(lex) {
    const map = {};
    const dup = [];
    const list = (lex && Array.isArray(lex.effects)) ? lex.effects : [];
    list.forEach(e => {
        if (!e) return;
        const id = String(e.id || '');
        const terms = [e.term].concat(Array.isArray(e.alias) ? e.alias : []).map(t => String(t || '').trim()).filter(Boolean);
        terms.forEach(t => {
            if (map[t] && map[t] !== id) { dup.push(t); return; }
            map[t] = id;
        });
    });
    return { map, dup };
}

export function validateLexicon(raw) {
    const errors = [], warnings = [];
    if (!raw || typeof raw !== 'object') return { ok: false, errors: ['返回的不是对象'], warnings };

    const protocol = String(raw.protocol || '');
    if (!protocol) errors.push('protocol 缺失：注入出去会是一条空协议');
    else if (protocol.length < 120) warnings.push('protocol 过短（' + protocol.length + ' 字），可能没按模板填空');

    // v2.18：词表里的 id / 名称必须落在 61 条词条库里（旧 EFFECT_IDS/MOD_KEYS 已废）
    const effIds = new Set(LEXICON.map(e => e.id));
    const effNames = new Set(LEXICON.map(e => e.name));
    const modKeys = new Set(HOOKS);
    const effects = Array.isArray(raw.effects) ? raw.effects : [];
    if (!effects.length) warnings.push('effects 为空：正文 AI 只能写「情境」，不会有可结算词');

    const seen = {};
    effects.forEach((e, i) => {
        const id = String((e && e.id) || '');
        if (!effIds.has(id) && !effNames.has(id)) { warnings.push('特效 id 不在引擎清单，已忽略：' + (id || '(空)')); return; }
        const term = String((e && e.term) || '').trim();
        if (!term) { errors.push('effects[' + i + '] 缺 term'); return; }
        if (seen[term] && seen[term] !== id) errors.push('术语重复：「' + term + '」同时指向 ' + seen[term] + ' 与 ' + id);
        seen[term] = id;
        const syntax = String((e && e.syntax) || '');
        if (syntax && syntax.indexOf('{') < 0) warnings.push('syntax 没有占位符：' + term);
    });

    (Array.isArray(raw.mods) ? raw.mods : []).forEach(m => {
        const k = String((m && m.key) || '');
        if (k && !modKeys.has(k)) warnings.push('词条键不在引擎清单：' + k);
    });

    const attrs = Array.isArray(raw.attrs) ? raw.attrs : [];
    const slots = attrs.map(a => String((a && a.slot) || ''));
    ['str', 'agi', 'con', 'int', 'spi'].forEach(k => {
        if (slots.indexOf(k) < 0) errors.push('attrs 缺语义槽：' + k + '（值可以为 null，但键必须在）');
    });

    const rev = buildReverseMap(raw);
    if (rev.dup.length) errors.push('别名与主术语冲突：' + rev.dup.join(' / '));

    return { ok: errors.length === 0, errors, warnings };
}

export async function setLexicon(raw, source) {
    const v = validateLexicon(raw);
    if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings };
    const rec = Object.assign({}, raw, { schema: 1, source: source || 'extract', at: Date.now() });
    current = rec;
    try {
        if (rt.write) await rt.write(scope(), KEY, rec);
    } catch (e) {
        return { ok: false, errors: ['写入失败：' + String(e && e.message || e)], warnings: v.warnings };
    }
    return { ok: true, lexicon: rec, warnings: v.warnings };
}

export async function clearLexicon() {
    current = null;
    try { if (rt.write) await rt.write(scope(), KEY, null); } catch (_) { /* noop */ }
    return { ok: true };
}

export default { installLexiconStore, getLexicon, loadLexicon, setLexicon, clearLexicon, validateLexicon, buildReverseMap, isLexiconReady };
