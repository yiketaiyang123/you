/**
 * src/lexicon_parse.js — 协议效果行 → 引擎词条（反查）
 * ============================================================================
 * `protocol_format.js` 负责「写得出来」；这里负责「读得回去」。
 *
 * 输入是正文 AI / 角色卡写进物品的协议效果行，例如：
 *   ［自身］［常驻］［附加5级额外固定伤害］［附加4级破甲］
 *   ［自身］［行动时］［获得3级格挡］［持续2回合］
 *   ［力量检定+5］
 *
 * 输出 `{lex:[{id,lv,value,raw}], mods:[], effects:[]}`；不认识的段一律忽略，
 * 不猜、不把「情境描述」硬塞成引擎词条。
 *
 * 纯函数：不碰 DOM / MVU / 网络。
 */

import { LEXICON, LEXICON_BY_ID, valueAt } from './lexicon_data.js';

const LEVEL_RE = /^([1-6一二三四五六])\s*级/;
const VALUE_RE = /^(.*?)([+-])(\d+(?:\.\d+)?)$/;

function normalize(raw) {
    return String(raw == null ? '' : raw)
        .replace(/\[/g, '［')
        .replace(/\]/g, '］')
        .trim();
}

/** 从一段文字里取所有 ［...］ 段；没有方括号就返回空。 */
export function segmentsOf(text) {
    const s = normalize(text);
    const out = [];
    const re = /［([^］]+)］/g;
    let m;
    while ((m = re.exec(s))) out.push(m[1].trim());
    return out.filter(Boolean);
}

/**
 * 词表索引：内置 61 条名称 + 当前世界编译出的 term/alias。
 * 编译词表里指向引擎不存在 id 的项会被忽略。
 */
export function buildNameIndex(lexicon) {
    const map = {};
    function add(name, id) {
        const n = normalize(name);
        if (!n || !LEXICON_BY_ID.has(id)) return;
        if (map[n] && map[n] !== id) return;   // 歧义不猜，留给校验报错
        map[n] = id;
    }
    LEXICON.forEach(e => add(e.name, e.id));
    const list = lexicon && Array.isArray(lexicon.effects) ? lexicon.effects : [];
    list.forEach(e => {
        if (!e || !e.id) return;
        add(e.term, e.id);
        (Array.isArray(e.alias) ? e.alias : []).forEach(a => add(a, e.id));
    });
    return map;
}

/** 把「值」反推成等级：优先精确命中，其次最近一档。 */
export function levelForValue(entry, value) {
    if (!entry || !isFinite(Number(value))) return null;
    const v = Number(value);
    let best = null, bestDiff = Infinity;
    for (let lv = 1; lv <= 6; lv++) {
        const got = valueAt(entry, lv);
        if (got == null) continue;
        const diff = Math.abs(Number(got) - v);
        if (diff < bestDiff) { best = lv; bestDiff = diff; }
        if (diff === 0) return lv;
    }
    return best;
}

/** 解析单个 ［...］ 段；不是词条段就返回 null。 */
export function parseSegment(raw, index) {
    const original = normalize(raw);
    let s = original.replace(/^［|］$/g, '').trim();
    if (!s) return null;
    // 对象/时机/持续段不是词条
    if (/^(自身|单体敌方|敌方|友方|全体|常驻|使用后|命中时|受击时|行动时|回合开始时|致死时|友方攻击时|友方受击时|下次受击时)$/.test(s)) return null;
    if (/^持续/.test(s)) return null;

    let verb = '';
    const vm = s.match(/^(附加|施加|获得)/);
    if (vm) { verb = vm[1]; s = s.slice(verb.length).trim(); }

    let lvFromText = null;
    const lm = s.match(LEVEL_RE);
    if (lm) {
        const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
        lvFromText = map[lm[1]] || Number(lm[1]);
        s = s.replace(LEVEL_RE, '').trim();
    }

    let value = null, sign = '';
    const vm2 = s.match(VALUE_RE);
    if (vm2) {
        s = vm2[1].trim();
        sign = vm2[2];
        value = Number(vm2[3]);
    }

    // 先找原词；再试「带符号后缀」的写法（力量检定+ / 闪避+）
    const candidates = [];
    if (s) candidates.push(s);
    if (sign) candidates.push(s + sign);
    if (s && !/[+-]$/.test(s)) candidates.push(s + '+');
    let id = null;
    for (const c of candidates) {
        if (index[c]) { id = index[c]; break; }
    }
    if (!id) return null;
    const entry = LEXICON_BY_ID.get(id);
    if (!entry) return null;
    let lv = lvFromText;
    if (!lv && value != null) lv = levelForValue(entry, value);
    if (!lv) lv = entry.lvMin || 1;
    lv = Math.max(1, Math.min(6, Number(lv) || 1));
    return {
        id, lv, value: value == null ? valueAt(entry, lv) : value,
        raw: original, verb, sign, entry,
    };
}

/** 解析一行效果行；返回去重后的词条。 */
export function parseLine(line, index) {
    const segs = segmentsOf(line);
    const out = [];
    const seen = {};
    segs.forEach(seg => {
        const p = parseSegment(seg, index);
        if (!p) return;
        const key = p.id + ':' + p.lv;
        if (seen[key]) return;
        seen[key] = true;
        out.push(p);
    });
    return out;
}

function stringsOf(item) {
    const out = [];
    function push(v) {
        if (v == null) return;
        if (typeof v === 'string') { out.push(v); return; }
        if (Array.isArray(v)) { v.forEach(push); return; }
        if (typeof v === 'object') Object.keys(v).forEach(k => push(v[k]));
    }
    if (!item || typeof item !== 'object') return out;
    push(item['效果']);
    push(item['effectText']);
    push(item['效果行']);
    push(item['标签']);
    return out;
}

/**
 * 物品 → 引擎词条列表。
 * @param {object} item 卡内物品/技能条目
 * @param {object} [lexicon] 当前世界词表（可空，空则只用内置名称）
 * @returns {{lex:Array, mods:Array, effects:Array, unknown:Array}}
 */
export function parseItemProtocol(item, lexicon) {
    const index = buildNameIndex(lexicon);
    const lex = [];
    const unknown = [];
    const seen = {};
    stringsOf(item).forEach(text => {
        const segs = segmentsOf(text);
        segs.forEach(seg => {
            const p = parseSegment(seg, index);
            if (!p) {
                // 只把「像词条但没认出来」的段记进 unknown，纯对象/时机段不记
                if (!/^(自身|单体敌方|敌方|友方|全体|常驻|使用后|命中时|受击时|行动时|回合开始时|致死时|持续)/.test(seg)) {
                    unknown.push(seg);
                }
                return;
            }
            const key = p.id + ':' + p.lv;
            if (seen[key]) return;
            seen[key] = true;
            lex.push({ id: p.id, lv: p.lv, value: p.value, raw: p.raw, entry: p.entry });
        });
    });
    const mods = [], effects = [];
    lex.forEach((x) => {
        const e = x.entry;
        if (!e) return;
        const text = e.name + ' ' + (x.value == null ? '' : x.value);
        if (e.type === 'status' || e.hook === 'dot_pct' || e.hook === 'guard_shield' || e.hook === 'guard_heal') {
            effects.push({ id: e.id, lexId: e.id, lv: x.lv, name: e.name, text, value: x.value });
        } else {
            mods.push({ id: 'lex.' + e.id, lexId: e.id, lv: x.lv, text, value: x.value, scope: 'lex' });
        }
    });
    return { lex: lex.map(x => ({ id: x.id, lv: x.lv })), mods, effects, unknown };
}

/** 兼容归档里的旧名字：parseByLexicon(item) 与 parseItemProtocol 同义。 */
export const parseByLexicon = parseItemProtocol;

export default { segmentsOf, buildNameIndex, parseSegment, parseLine, parseItemProtocol, parseByLexicon, levelForValue };
