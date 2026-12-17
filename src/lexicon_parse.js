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
/** 修订版（2026-12-17）：词缀等级改罗马数字 Ⅰ–Ⅵ。旧的「N级」仍要能读。 */
const ROMAN_RE = /^([ⅠⅡⅢⅣⅤⅥ])/;
const ROMAN_MAP = { 'Ⅰ': 1, 'Ⅱ': 2, 'Ⅲ': 3, 'Ⅳ': 4, 'Ⅴ': 5, 'Ⅵ': 6 };
const VALUE_RE = /^(.*?)([+-])(\d+(?:\.\d+)?)$/;

/** 协议里的对象 / 时机 / 持续段：不是词条，但校验要用。 */
const TARGET_RE = /^(自身|单体敌方|敌方|友方|全体敌方|全体友方|全体|2名敌方|3名敌方|2名友方|环境)$/;
const TIMING_RE = /^(使用后|命中时|受击时|行动时|回合开始时|致死时|友方攻击时|友方受击时|下次受击时|攻击时)$/;
/** ［该次攻击］是攻击技能的持续/作用域段（修订版 §4⑤），不是词条。 */
const DURATION_RE = /^(常驻|该次攻击|持续.+)$/;
/** 附加类：跟本次攻击走，不是限时状态。 */
const ATTACH_HOOKS = new Set(['flat_dmg', 'true_dmg', 'ignore_shield', 'armor_pen', 'sure_hit']);
/** 数值段不是词条，不能记成 unknown。 */
const NUMERIC_RES = [
    /^\d+(?:\.\d+)?\s*%\s*(?:物理|灼热|冰冷|锐风|磐岩|幽冥|精神)?\s*伤害$/,
    /^\d+(?:\.\d+)?\s*点\s*(?:物理|灼热|冰冷|锐风|磐岩|幽冥|精神)\s*伤害$/,
    /^恢复\s*\d+\s*点\s*生命$/,
    /^范围\s*[:：]\s*\d+$/,
];
/**
 * 基础条目（修订版 §1.1：写在「效果」行第一行，不算词缀）。
 * 靠**冒号**与词缀区分：基础 `［精神检定：+3］` vs 词缀 `［精神检定+3］`。
 * 这类段既不能当词条解析，也不能记成 unknown。
 */
const BASE_RES = [
    /^攻击\s*[:：]\s*\+?\d+(?:\.\d+)?$/,
    /^防御\s*[:：]\s*\+?\d+(?:\.\d+)?$/,
    /^(?:HP|MP|SP)\s*[:：]\s*[+-]?\d+(?:\.\d+)?$/,
    /^(?:力量|敏捷|体质|智力|精神)\s*检定\s*[:：]\s*[+-]?\d+(?:\.\d+)?$/,
    /^(?:威力|消耗)\s*[:：]\s*\+?\d+(?:\.\d+)?$/,
];

export function classifySegment(raw) {
    const s = normalize(raw).replace(/^［|］$/g, '').trim();
    if (!s) return null;
    if (TARGET_RE.test(s)) return { kind: 'target', raw: s };
    if (TIMING_RE.test(s)) return { kind: 'timing', raw: s };
    if (DURATION_RE.test(s)) return { kind: 'duration', raw: s };
    if (NUMERIC_RES.some(re => re.test(s))) return { kind: 'numeric', raw: s };
    if (BASE_RES.some(re => re.test(s))) return { kind: 'base', raw: s };
    return { kind: 'other', raw: s };
}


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
    const cls = classifySegment(s);
    if (cls && cls.kind !== 'other') return null;

    let verb = '';
    const vm = s.match(/^(附加|施加|获得)/);
    if (vm) { verb = vm[1]; s = s.slice(verb.length).trim(); }

    let lvFromText = null;
    const lm = s.match(LEVEL_RE);
    if (lm) {
        const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
        lvFromText = map[lm[1]] || Number(lm[1]);
        s = s.replace(LEVEL_RE, '').trim();
    } else {
        // 修订版：罗马数字等级（［Ⅲ格挡］）。旧「N级」仍走上面那条。
        const rm = s.match(ROMAN_RE);
        if (rm) {
            lvFromText = ROMAN_MAP[rm[1]] || null;
            s = s.slice(rm[1].length).trim();
        }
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

function effectTextsOf(item) {
    const out = [];
    if (!item || typeof item !== 'object') return out;
    const push = (v) => {
        if (v == null) return;
        if (typeof v === 'string') { out.push(v); return; }
        if (Array.isArray(v)) { v.forEach(push); return; }
        // 卡里的「效果」常见为 { 效果名: "［...］" }，旧版只认字符串，整块被跳过。
        if (typeof v === 'object') Object.keys(v).forEach(k => push(v[k]));
    };
    ['效果', 'effectText', '效果行'].forEach(k => push(item[k]));
    return out;
}

function effectLinesOf(item) {
    const lines = [];
    effectTextsOf(item).forEach(text => {
        String(text).split(/\r?\n/).forEach(line => {
            const s = String(line || '').trim();
            if (s) lines.push(s);
        });
    });
    return lines;
}

function detailLine(line, index) {
    const segs = segmentsOf(line);
    const words = [], targets = [], timings = [], durations = [], numeric = [], bases = [], unknown = [];
    segs.forEach(seg => {
        const c = classifySegment(seg);
        if (!c) return;
        if (c.kind === 'target') targets.push(seg);
        else if (c.kind === 'timing') timings.push(seg);
        else if (c.kind === 'duration') durations.push(seg);
        else if (c.kind === 'numeric') numeric.push(seg);
        else if (c.kind === 'base') bases.push(seg);
        else {
            const p = parseSegment(seg, index);
            if (p) words.push(p);
            else unknown.push(seg);
        }
    });
    return { line, segs, words, targets, timings, durations, numeric, bases, unknown };
}

/**
 * 校验效果行的结构（不只反查词条）：
 *  - 状态类必须同时有「时机 + 持续 + 目标」；
 *  - 属性类要么［常驻］，要么是「主动/道具」的限时状态；
 *  - 同一件物品/技能内不得出现同名（同 id）词条，跨行也算；
 *  - 效果行里认不出的词条段进 unknown，不猜。
 *
 * 注意：只检查「效果/效果行/effectText」，不把物品标签当协议效果行。
 */
export function validateItemProtocol(item, lexicon) {
    const index = buildNameIndex(lexicon);
    const lines = effectLinesOf(item);
    const slot = inferSlot(item);
    const isConsumable = slot === 'consumable';
    // 修订版 §10.5：生产技能 / 材料不做战斗结构校验——它们的「效果」写的是
    // 工坊行为或说明，不是战斗词条行，套战斗规则只会误报。
    if (slot === 'production' || slot === 'material') {
        return { ok: true, issues: [], lines: [], words: [] };
    }
    const issues = [];
    const seen = {};
    const details = [];

    lines.forEach((line, i) => {
        const d = detailLine(line, index);
        details.push(d);
        if (!d.words.length) {
            // 纯基础条目行（修订版：基础条目写在效果第一行）不算问题。
            if (d.unknown.length) {
                d.unknown.forEach(raw => issues.push({ code: 'unknown', line: i, raw }));
            }
            return;
        }
        // 修订版 §2：每行最多 1 个词缀（原来是 2）。
        if (d.words.length > 1) {
            issues.push({ code: 'too_many_words', line: i, count: d.words.length });
        }
        const persistent = d.durations.indexOf('常驻') >= 0;
        const timed = d.timings.length > 0;
        const lasted = d.durations.some(x => x !== '常驻');
        // 修订版 §4③：攻击技能的词缀行用［该次攻击］替代［行动时］，
        // 且「省略对象段时默认继承基础倍率段的对敌数量」——两者都合法，不能误报。
        const onThisAttack = d.durations.indexOf('该次攻击') >= 0;
        const hasTiming = timed || onThisAttack;
        const hasTarget = d.targets.length > 0 || onThisAttack;
        d.words.forEach(p => {
            if (seen[p.id]) {
                issues.push({ code: 'duplicate', line: i, raw: p.raw, id: p.id });
            }
            seen[p.id] = true;

            if (isConsumable) {
                if (persistent) issues.push({ code: 'item_persistent', line: i, raw: p.raw, id: p.id });
                if (!timed) issues.push({ code: 'item_missing_timing', line: i, raw: p.raw, id: p.id });
                if (!lasted) issues.push({ code: 'item_missing_duration', line: i, raw: p.raw, id: p.id });
                if (!d.targets.length) issues.push({ code: 'item_missing_target', line: i, raw: p.raw, id: p.id });
                if (timed && d.timings.indexOf('使用后') < 0) {
                    issues.push({ code: 'item_use_timing', line: i, raw: p.raw, id: p.id });
                }
                return;
            }

            const e = p.entry || {};
            const isAttach = ATTACH_HOOKS.has(e.hook);
            const isStatus = !isAttach && (e.type === 'status' || e.hook === 'dot_pct'
                || e.hook === 'guard_shield' || e.hook === 'guard_heal');
            if (isStatus) {
                if (!hasTiming) issues.push({ code: 'missing_timing', line: i, raw: p.raw, id: p.id });
                if (!lasted) issues.push({ code: 'missing_duration', line: i, raw: p.raw, id: p.id });
                if (!hasTarget) issues.push({ code: 'missing_target', line: i, raw: p.raw, id: p.id });
            } else if (!persistent && !(hasTiming && lasted)) {
                issues.push({ code: 'missing_persistent_or_duration', line: i, raw: p.raw, id: p.id });
            }
        });
        d.unknown.forEach(raw => issues.push({ code: 'unknown', line: i, raw }));
    });

    return {
        ok: issues.length === 0,
        issues,
        lines: details,
        words: details.reduce((a, d) => a.concat(d.words), []),
    };
}

/** 品质→协议等级（当前命定西幻固定六档）。 */
const QUALITY_LEVEL = { 普通: 1, 优良: 2, 稀有: 3, 史诗: 4, 传说: 5, 神话: 6 };

function rawText(item, keys) {
    if (!item || typeof item !== 'object') return '';
    for (const k of keys) {
        const v = item[k];
        if (typeof v === 'string' && v.trim()) return v;
        if (Array.isArray(v) && v.length) return v.map(String).join(' ');
    }
    return '';
}

export function inferSlot(item) {
    if (!item) return '';
    if (item.slot) return String(item.slot);
    const type = String(item['类型'] || item.type || '');
    const tags = rawText(item, ['标签', 'tags']);
    const s = type + ' ' + tags;
    // 修订版 §10.5：生产技能 / 半成品是独立载体，必须先判，否则会被下面的
    // 「技能 / 材料」分支误吞（生产技能带［生产］标签，但不该进战斗面板）。
    if (/生产/.test(type)) return 'production';
    if (/半成品/.test(type)) return 'semi';
    if (/技能/.test(type) || /主动|被动/.test(type) || item['技能'] === true) return 'skill';
    if (/材料/.test(type)) return 'material';
    if (/消耗|药|丹|剂|卷轴|炸弹/.test(type)) return 'consumable';
    if (/武器|剑|刀|斧|锤|枪|矛|戟|弓|弩|杖|棍|鞭|匕|刃|拳套|法器/.test(s)) return 'weapon';
    if (/防具|护甲|甲|衣|袍|服|靴|鞋|盔|帽|盾|护腕|披风|斗篷/.test(s)) return 'armor';
    if (/饰品|戒|项链|吊坠|护符|镯|环|徽章|印记|冠/.test(s)) return 'trinket';
    return '';
}

/**
 * 攻击技能判定（修订版 §8 / §5）：
 * 攻击技能 = 有基础倍率描述段（1 条基础）+ L−1 条词缀；
 * 动作技能 / 被动 = 0 基础 + L 条词缀。
 * 判据：标签里有威力、或效果行出现百分比伤害段、或消耗写［攻击：…］。
 */
function isAttackSkill(item, basic) {
    const tags = rawText(item, ['标签', 'tags']);
    const type = String(item?.['类型'] || item?.type || '');
    if (/被动/.test(type) || /被动/.test(tags)) return false;
    if (/威力\s*[:：]\s*\d/.test(tags)) return true;
    if (/［\s*攻击\s*[:：]/.test(rawText(item, ['消耗', 'cost']))) return true;
    const lines = (basic && basic.lines) || [];
    return lines.some(d => (d.numeric || []).some(n => /%\s*(?:物理|灼热|冰冷|锐风|磐岩|幽冥)?\s*伤害/.test(n)));
}

/**
 * 业务校验（与结构校验分开）：
 *  - 基础条目数 + 词缀数 = L（武器 1+(L−1)，防具 2+(L−2)，饰品 1+(L−1)，
 *    攻击技能 1+(L−1)，动作技能/被动/消耗品 0+L，半成品固定 1 词缀）；
 *  - 武器要有攻击，防具要有防御，饰品要有检定基础；
 *  - 被动技能只能作用自身；
 *  - 同名词条不重复。
 *
 * 返回 businessOk / businessIssues；基本结构问题在 validateItemProtocol 里。
 */
export function validateItemBusiness(item, lexicon) {
    const basic = validateItemProtocol(item, lexicon);
    const issues = [];
    const quality = String(item?.['品质'] || item?.quality || '');
    const level = QUALITY_LEVEL[quality] || 0;
    const slot = inferSlot(item);
    const words = basic.words || [];
    const tags = rawText(item, ['标签', 'tags']);
    // 修订版：基础条目写在「效果」行第一行，靠冒号区分（［精神检定：+3］）。
    // 标签与顶层原生字段仍要兼容——旧卡与插件自造记录还那么写。
    const direct = ['攻击', '攻击力', '防御', '防御力', '威力', '技能威力', '消耗', '检定', 'HP', 'MP', 'SP']
        .map(k => (item && item[k] != null ? k + ':' + item[k] : ''))
        .filter(Boolean).join(' ');
    const baseSegs = (basic.lines || []).reduce((a, d) => a.concat(d.bases || []), []).join(' ');
    const baseText = tags + ' ' + direct + ' ' + baseSegs;

    // 生产技能 / 材料：不占战斗词缀预算，不进战斗面板，不做词缀数校验。
    if (slot === 'production' || slot === 'material') {
        return { ok: issues.length === 0, issues, basic };
    }

    if (level && slot && ['weapon', 'armor', 'trinket', 'skill', 'consumable'].indexOf(slot) >= 0) {
        let expected = level;
        if (slot === 'weapon' || slot === 'trinket') expected = Math.max(0, level - 1);
        if (slot === 'armor') expected = Math.max(0, level - 2);
        // 修订版：攻击技能有 1 条基础（基础倍率描述段），词缀数 = L−1。
        if (slot === 'skill' && isAttackSkill(item, basic)) expected = Math.max(0, level - 1);
        if (words.length !== expected) {
            issues.push({ code: 'word_count', got: words.length, want: expected, slot, quality });
        }
    }
    // 半成品：0 基础 + 固定 1 条词缀（无论品质）。
    if (slot === 'semi' && words.length !== 1) {
        issues.push({ code: 'word_count', got: words.length, want: 1, slot, quality });
    }

    if (slot === 'weapon' && !/攻击\s*[:：]?\s*\+?\d/.test(baseText)) {
        issues.push({ code: 'missing_base_attack' });
    }
    if (slot === 'armor' && !/防御\s*[:：]?\s*\+?\d/.test(baseText)) {
        issues.push({ code: 'missing_base_def' });
    }
    if (slot === 'trinket' && !/检定\s*[:：]?\s*\+?\d/.test(baseText)) {
        issues.push({ code: 'missing_base_check' });
    }
    if (slot === 'skill') {
        if (!/威力\s*[:：]?\s*\+?\d|消耗\s*[:：]?\s*\+?\d/.test(baseText)) {
            issues.push({ code: 'missing_skill_power_or_cost' });
        }
    }
    if (/被动/.test(rawText(item, ['标签', 'tags', '类型', 'type']))) {
        const badTarget = basic.lines.some(d => d.words.length && d.targets.some(t => t !== '自身'));
        if (badTarget) issues.push({ code: 'passive_target_not_self' });
    }

    return { ok: issues.length === 0, issues, basic };
}

/**
 * 物品 → 引擎词条列表。
 * @param {object} item 卡内物品/技能条目
 * @param {object} [lexicon] 当前世界词表（可空，空则只用内置名称）
 * @returns {{lex:Array, mods:Array, effects:Array, unknown:Array, issues:Array, validation:Object, businessIssues:Array, businessOk:boolean}}
 */
export function parseItemProtocol(item, lexicon) {
    const index = buildNameIndex(lexicon);
    const lex = [];
    const unknown = [];
    const seen = {};
    // 修订版 §10.5：生产技能不占战斗词缀预算、不进战斗面板。
    // 它的「效果」写的是工坊行为（下次锻造成功时必定附带…），不是战斗词条，
    // 绝不能被解析成战斗 lex 参与结算。材料同理（无任何词条）。
    const slot0 = inferSlot(item);
    const noCombatLex = slot0 === 'production' || slot0 === 'material';
    if (!noCombatLex) stringsOf(item).forEach(text => {
        // 每行单独处理，才能把这一行的对象段带到词条上。
        // 引擎用 target 判断自身增益与敌方减益；丢了这个字段，
        // 同一个技能的「［自身］获得」会被当成给敌人的效果。
        String(text).split(/\r?\n/).forEach(line => {
            const segs = segmentsOf(line);
            const targetSeg = segs.find(seg => TARGET_RE.test(seg));
            segs.forEach(seg => {
                const p = parseSegment(seg, index);
                if (!p) {
                    // 只把「像词条但没认出来」的段记进 unknown，纯对象/时机段不记
                    const cls = classifySegment(seg);
                    if (!cls || cls.kind === 'other') unknown.push(seg);
                    return;
                }
                const key = p.id + ':' + p.lv;
                if (seen[key]) return;
                seen[key] = true;
                const item = { id: p.id, lv: p.lv, value: p.value, raw: p.raw, entry: p.entry };
                if (targetSeg) item.target = targetSeg;
                lex.push(item);
            });
        });
    });
    const mods = [], effects = [];
    lex.forEach((x) => {
        const e = x.entry;
        if (!e) return;
        const text = e.name + ' ' + (x.value == null ? '' : x.value);
        if (e.type === 'status' || e.hook === 'dot_pct' || e.hook === 'guard_shield' || e.hook === 'guard_heal') {
            effects.push({ id: e.id, lexId: e.id, lv: x.lv, name: e.name, text, value: x.value, target: x.target });
        } else {
            mods.push({ id: 'lex.' + e.id, lexId: e.id, lv: x.lv, text, value: x.value, target: x.target, scope: 'lex' });
        }
    });
    const validation = validateItemProtocol(item, lexicon);
    const business = validateItemBusiness(item, lexicon);
    return {
        lex: lex.map(x => {
            const out = { id: x.id, lv: x.lv, value: x.value };
            if (x.target) out.target = x.target;
            return out;
        }),
        mods, effects, unknown,
        issues: validation.issues,
        validation,
        businessIssues: business.issues,
        businessOk: business.ok,
    };
}

/** 兼容归档里的旧名字：parseByLexicon(item) 与 parseItemProtocol 同义。 */
export const parseByLexicon = parseItemProtocol;

export default { segmentsOf, buildNameIndex, parseSegment, parseLine, parseItemProtocol, parseByLexicon, levelForValue, classifySegment, validateItemProtocol, validateItemBusiness, inferSlot };
