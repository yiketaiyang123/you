/**
 * src/lexicon_build.js — 按《物品技能生成协议》组装技能 / 被动的词条
 * ============================================================================
 * 协议口径（`docs/物品技能生成协议.md` v1.10 · `docs/战斗词条表.md` v1.10）：
 *
 *   1. 词条数 = 品质等级（技能没有「基础条目」，威力/消耗是基础数值，不占词条名额）。
 *      普通 1 / 优良 2 / 稀有 3 / 史诗 4 / 传说 5 / 神话 6。
 *   2. 一条效果行最多 2 条词条 → 效果句数 = ⌈词条数 ÷ 2⌉（神话 6 条 = 3 句）。
 *   3. 词缀等级区间 = [⌈品质等级 ÷ 2⌉, 品质等级]，且不得越过词条自身的 lvMin / lvMax。
 *   4. 同一件物品/技能内不得出现同名词条（跨行也不行）；
 *      镇天不与断江 / 乱星并存；拒潮与汲川二选一。
 *   5. 部位白名单（技能只吃 slots 含 skill 的词条）。
 *   6. 动词：附加（本次攻击跟着走）/ 施加（给敌方挂负面）/ 获得（自身或友方）。
 *      被动技能只能用「获得」与「附加」，禁用一切「施加」，且只能作用［自身］。
 *   7. 主动技上属性类词条也必须写成「获得N级X + 时机 + 持续」，不得常驻。
 *
 * 本模块只做「按规则拼 + 校验 + 产出引擎能直接吃的对象」，不碰 DOM、不碰宿主。
 * 规则不另写一份：等级区间、部位、冲突全部复用 lexicon_data / lexicon_pick。
 */

import {
    LEXICON, LEXICON_BY_ID, valueAt, usableAt, fitsSlot,
    EQUIP_ATTR_HOOKS, equipAttrValue,
} from './lexicon_data.js';
import { lexiconConflicts, QUALITY_LEVEL } from './lexicon_pick.js';

export const QUALITIES = ['普通', '优良', '稀有', '史诗', '传说', '神话'];

/** 协议 §3.1：技能威力区间（动作技不写威力）。 */
export const POWER_RANGE = {
    1: [50, 100], 2: [120, 200], 3: [250, 600],
    4: [800, 1500], 5: [2000, 4000], 6: [5000, 8000],
};
/** 协议 §3.1：技能消耗区间。 */
export const COST_RANGE = {
    1: [10, 100], 2: [50, 500], 3: [200, 1000],
    4: [800, 4000], 5: [2400, 10000], 6: [7200, 25000],
};

/** 「附加」类：跟着本次攻击走，不挂状态。 */
export const ATTACH_HOOKS = new Set(['flat_dmg', 'true_dmg', 'armor_pen', 'ignore_shield', 'sure_hit']);
/** 按次消耗的状态：持续段要写「N 次受击」。 */
export const PER_HIT_HOOKS = new Set(['block', 'deflect']);

export const TARGETS = ['自身', '单体敌方', '2名敌方', '3名敌方', '全体敌方', '单体友方', '全体友方'];
export const DMG_TYPES = ['物理', '灼热', '冰冷', '锐风', '磐岩', '幽冥', '精神'];
/** 领域类技能（§7.1）：领域 4 级 / 法则 5 级 / 权柄 6 级。 */
export const DOMAIN_KINDS = { 领域: 4, 法则: 5, 权柄: 6 };

const ENEMY_TARGETS = new Set(['单体敌方', '2名敌方', '3名敌方', '全体敌方']);
const ALLY_TARGETS = new Set(['自身', '单体友方', '全体友方']);

function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

/** 品质名或 1–6 → 品质等级；认不出按普通。 */
export function qualityLevel(q) {
    if (typeof q === 'number') return clamp(Math.round(q), 1, 6);
    return QUALITY_LEVEL[String(q || '').trim()] || 1;
}

/** 词条总数 = 品质等级。 */
export function lexCount(quality) { return qualityLevel(quality); }

/** 效果句数 = ⌈词条数 ÷ 2⌉。 */
export function lineCount(quality) { return Math.ceil(lexCount(quality) / 2); }

/**
 * 某词条在给定品质下可用的等级区间；完全不可用返回 null。
 * 区间 = [max(lvMin, ⌈L/2⌉), min(lvMax, L)]。
 */
export function levelRange(entry, quality) {
    if (!entry) return null;
    const L = qualityLevel(quality);
    const lo = Math.max(entry.lvMin, Math.ceil(L / 2));
    const hi = Math.min(entry.lvMax, L);
    if (lo > hi) return null;
    for (let lv = lo; lv <= hi; lv++) { if (usableAt(entry, lv)) return [lo, hi]; }
    return null;
}

/** 协议 §5 的动词：附加 / 施加 / 获得。 */
export function verbOf(entry) {
    if (!entry) return '获得';
    if (ATTACH_HOOKS.has(entry.hook)) return '附加';
    if (entry.sign === 'neg') return '施加';
    return '获得';
}

/** 状态类词条的默认持续（与引擎一致：蚀海按等级表，其余 2 回合 / 2 次受击）。 */
export function defaultTurns(entry, lv) {
    if (!entry) return 2;
    const t = entry.turns && entry.turns[lv];
    return t ? Math.max(1, Math.round(num(t, 2))) : 2;
}

/** 展示用：某词条某等级的一句话效果。 */
export function describeValue(entry, lv) {
    const v = valueAt(entry, lv);
    if (v === null) return '';
    switch (entry.unit) {
        case 'pct_hp': return v + '% 最大生命';
        case 'pct': return v + '%';
        case 'pt': return v + ' 点';
        case 'dmg': return v + ' 点伤害';
        case 'flag': return '必定命中';
        default: return String(v);
    }
}

function entryOf(x) {
    if (!x) return null;
    if (typeof x === 'string') return LEXICON_BY_ID.get(x) || null;
    return LEXICON_BY_ID.get(x.id) || (x.entry && x.entry.id ? x.entry : null);
}

/** 一行里词条的动词集合。 */
function verbsOf(line) {
    const set = new Set();
    (line.lex || []).forEach(x => { const e = entryOf(x); if (e) set.add(verbOf(e)); });
    return set;
}

/** 这一行作用在谁身上（协议的对象段）。 */
export function lineTarget(spec, line) {
    const verbs = verbsOf(line);
    const raw = String(spec.target || '单体敌方');
    if (spec.kind === 'passive') return '自身';
    if (verbs.has('施加') || verbs.has('附加')) return ENEMY_TARGETS.has(raw) ? raw : '单体敌方';
    if (spec.kind === 'atk') return '自身';
    return ALLY_TARGETS.has(raw) ? raw : '自身';
}

function timingOf(spec, line) {
    const verbs = verbsOf(line);
    if (spec.kind === 'passive') return (verbs.has('附加')) ? '攻击时' : '受击时';
    if (spec.kind === 'atk') return verbs.has('获得') && !verbs.has('附加') && !verbs.has('施加') ? '行动时' : '命中时';
    return '行动时';
}

function durationText(spec, line, entry, lv) {
    const verb = verbOf(entry);
    if (verb === '附加') return '';
    if (spec.kind === 'passive' && entry.type === 'attr') return '常驻';
    const turns = Math.max(1, Math.round(num(line.turns, defaultTurns(entry, lv))));
    if (PER_HIT_HOOKS.has(entry.hook)) return '持续' + turns + '次受击';
    return '持续' + turns + '回合';
}

/** 生成协议格式的效果行文本（lexicon_parse 能读回去）。 */
export function effectLinesOf(spec) {
    const qLv = qualityLevel(spec.quality);
    const lines = (spec.lines || []).map(line => {
        const segs = [];
        const verbs = verbsOf(line);
        const attachOnly = verbs.size > 0 && Array.from(verbs).every(v => v === '附加');
        const hasStatus = (line.lex || []).some(x => {
            const e = entryOf(x);
            return e && !ATTACH_HOOKS.has(e.hook) && e.type !== 'attr';
        });
        const needsTiming = !attachOnly && (spec.kind !== 'passive' || hasStatus);
        segs.push('［' + lineTarget(spec, line) + '］');
        if (spec.kind === 'atk' && !line.noDamage) {
            const pct = Math.round(num(spec.pct, 1) * 100);
            segs.push('［' + pct + '%' + (spec.dmgType || '物理') + '伤害］');
        }
        if (needsTiming) segs.push('［' + timingOf(spec, line) + '］');
        if (attachOnly) segs.push('［常驻］');
        (line.lex || []).forEach(x => {
            const e = entryOf(x);
            if (!e) return;
            const lv = num(x.lv, e.lvMin);
            const passiveAttr = spec.kind === 'passive' && e.type === 'attr' && !ATTACH_HOOKS.has(e.hook);
            if (passiveAttr) {
                const byQuality = equipAttrValue(e, qLv);
                const v = byQuality != null ? byQuality : Math.abs(num(valueAt(e, lv)));
                const sign = e.sign === 'neg' ? '-' : '+';
                segs.push('［' + e.name.replace(/[+-]$/, '') + sign + v + '］');
            } else {
                segs.push('［' + verbOf(e) + lv + '级' + e.name + '］');
            }
            if (attachOnly) return;
            if (verbOf(e) === '附加') { segs.push('［常驻］'); return; }
            const d = durationText(spec, line, e, lv);
            if (d) segs.push('［' + d + '］');
        });
        return segs.join('');
    });
    return lines;
}

/**
 * 校验一份组装方案。
 * @param {object} spec { name, kind:'atk'|'act'|'passive', quality, slot, target, dmgType,
 *                        pct, power, costMp, costSp, domain, lines:[{lex:[{id,lv}], turns}] }
 * @returns {{ok:boolean, errors:string[], warnings:string[], count:number, need:number, lines:number, needLines:number}}
 */
export function validateBuild(spec = {}) {
    const errors = [];
    const warnings = [];
    const slot = String(spec.slot || 'skill');
    const kind = String(spec.kind || 'atk');
    const qLv = qualityLevel(spec.quality);
    const need = lexCount(qLv);
    const needLines = lineCount(qLv);
    const lines = Array.isArray(spec.lines) ? spec.lines : [];
    const all = [];

    if (!String(spec.name || '').trim()) errors.push('技能要有名字');

    lines.forEach((line, i) => {
        const lex = Array.isArray(line && line.lex) ? line.lex : [];
        if (!lex.length) { errors.push('第 ' + (i + 1) + ' 行没有词条'); return; }
        if (lex.length > 2) errors.push('第 ' + (i + 1) + ' 行有 ' + lex.length + ' 条词条，一条效果行最多 2 条');
        if (line.turns != null && !(Number(line.turns) >= 1)) {
            errors.push('第 ' + (i + 1) + ' 行的持续要写 1 以上的整数');
        }
        const verbs = new Set();
        lex.forEach(x => {
            const e = entryOf(x);
            if (!e) { errors.push('第 ' + (i + 1) + ' 行有认不出的词条：' + String(x && x.id)); return; }
            const lv = Math.round(num(x.lv, e.lvMin));
            all.push({ id: e.id, lv });
            verbs.add(verbOf(e));
            if (kind === 'passive' && EQUIP_ATTR_HOOKS.has(e.hook) && equipAttrValue(e, qLv) == null) {
                errors.push(e.name + ' 在「' + (QUALITIES[qLv - 1] || qLv) + '」不能作为被动属性词条');
            }
            if (!fitsSlot(e, slot)) errors.push(e.name + ' 不能出现在' + (slot === 'skill' ? '技能' : slot) + '上');
            const range = levelRange(e, qLv);
            if (!range) {
                errors.push(e.name + ' 在「' + (QUALITIES[qLv - 1] || qLv) + '」品质下用不了'
                    + '（可用等级 ' + e.lvMin + '–' + e.lvMax + '）');
            } else if (lv < range[0] || lv > range[1]) {
                errors.push(e.name + ' 在「' + (QUALITIES[qLv - 1] || qLv) + '」下只能写 '
                    + range[0] + '–' + range[1] + ' 级，现在写的是 ' + lv + ' 级');
            } else if (!usableAt(e, lv)) {
                errors.push(e.name + ' 没有 ' + lv + ' 级的数值');
            }
            const verb = verbOf(e);
            if (verb === '附加' && kind !== 'atk' && kind !== 'passive') {
                errors.push(e.name + ' 是「附加」类，只能写在攻击技或被动上');
            }
            if (verb === '施加' && kind === 'passive') {
                errors.push('被动技能不能「施加」负面（' + e.name + '）');
            }
        });
        // 一行只有一个对象段：自身/友方侧（获得）与敌方侧（施加/附加）不能混在一行
        const enemySide = verbs.has('施加') || verbs.has('附加');
        if (verbs.has('获得') && enemySide) {
            errors.push('第 ' + (i + 1) + ' 行混了「获得」与「施加/附加」：一行只有一个对象段，拆成两行');
        }
        // 对象侧校验
        const raw = String(spec.target || '单体敌方');
        if (enemySide && kind !== 'passive' && !ENEMY_TARGETS.has(raw)) {
            errors.push('第 ' + (i + 1) + ' 行要打到敌方，但技能目标是「' + raw + '」');
        }
        if (!enemySide && kind !== 'atk' && kind !== 'passive' && !ALLY_TARGETS.has(raw)) {
            errors.push('第 ' + (i + 1) + ' 行是「获得」，目标得是自身或友方，现在写的是「' + raw + '」');
        }
    });

    if (all.length !== need) {
        errors.push('「' + (QUALITIES[qLv - 1] || qLv) + '」要正好 ' + need + ' 条词条，现在 ' + all.length + ' 条');
    }
    if (all.length === need && !packable(all)) {
        errors.push('「获得」与「施加/附加」不能写在同一行：现在两侧条数都是奇数，凑不出 '
            + needLines + ' 句效果（协议：句数 = ⌈条数÷2⌉）。把某一侧换成偶数条，或整条换侧。');
    }
    if (lines.length > needLines) {
        errors.push('「' + (QUALITIES[qLv - 1] || qLv) + '」最多 ' + needLines + ' 句效果，现在 ' + lines.length + ' 句');
    }
    lexiconConflicts(all).forEach(e => errors.push(e));

    // 领域：只能是需要释放的技能（§7.1 / §7.7）
    const domain = String(spec.domain || '').trim();
    if (domain) {
        if (!DOMAIN_KINDS[domain]) errors.push('领域类型只能是 领域 / 法则 / 权柄');
        else if (kind === 'passive') errors.push('领域类技能必须释放，不能是被动');
        else if (!all.length) errors.push('领域技能至少要带 1 条词条');
    }

    // 基础数值区间（越界夹到边界并记警告，协议 §3.1）
    if (kind === 'atk') {
        const r = POWER_RANGE[qLv];
        const p = num(spec.power, 0);
        if (p <= 0) errors.push('攻击技要写威力');
        else if (p < r[0] || p > r[1]) warnings.push('威力 ' + p + ' 超出「' + QUALITIES[qLv - 1] + '」区间 ' + r[0] + '–' + r[1] + '，已夹到边界');
    } else if (num(spec.power, 0) > 0) {
        warnings.push('动作技不写威力，已忽略');
    }
    const cr = COST_RANGE[qLv];
    const cost = Math.max(0, num(spec.costMp, 0) + num(spec.costSp, 0));
    if (cost > 0 && (cost < cr[0] || cost > cr[1])) {
        warnings.push('消耗 ' + cost + ' 超出「' + QUALITIES[qLv - 1] + '」区间 ' + cr[0] + '–' + cr[1] + '，已夹到边界');
    }
    if (kind === 'act' && cost <= 0) warnings.push('动作技一般要写消耗（协议 §3.1）');

    return {
        ok: errors.length === 0,
        errors, warnings,
        count: all.length, need, lines: lines.length, needLines,
        lex: all,
    };
}

/**
 * 产出引擎能直接吃的技能对象（src/combat-v7.js 的 normalizeCard / cardsOf）。
 * 校验不过返回 { ok:false, errors, warnings }，绝不产出半成品。
 * 被动（kind==='passive'）不产出卡，返回 { ok:true, passive:true, lex } 挂到单位身上。
 */
export function buildSkill(spec = {}) {
    const v = validateBuild(spec);
    if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings };
    const kind = String(spec.kind || 'atk');
    const qLv = qualityLevel(spec.quality);
    const quality = QUALITIES[qLv - 1];
    // 词条按行取，行上写的持续原样带给引擎（引擎 normalizeLex 会认 turns）
    const lex = (spec.lines || []).reduce((acc, line) => {
        (line.lex || []).forEach(x => {
            const e = entryOf(x);
            const item = { id: x.id, lv: Math.round(num(x.lv, e ? e.lvMin : 1)) };
            item.target = lineTarget(spec, line);
            if (kind === 'passive' && e && e.type === 'attr' && !ATTACH_HOOKS.has(e.hook)) {
                const byQuality = equipAttrValue(e, qLv);
                const v = byQuality != null ? byQuality : Number(valueAt(e, item.lv));
                if (Number.isFinite(v)) item.value = v;
            }
            const t = Number(line.turns);
            if (Number.isFinite(t) && t >= 1) item.turns = Math.round(t);
            acc.push(item);
        });
        return acc;
    }, []);
    const lines = effectLinesOf(spec);
    const effectText = lines.join('\n');

    if (kind === 'passive') {
        return { ok: true, passive: true, name: String(spec.name).trim(), quality, lex, effectText, warnings: v.warnings };
    }

    const card = {
        name: String(spec.name).trim(),
        kind: kind === 'act' ? 'act' : 'atk',
        quality,
        target: String(spec.target || '单体敌方'),
        lex,
        effectText,
        cd: Math.max(0, Math.round(num(spec.cd, 0))),
        uses: Math.max(0, Math.round(num(spec.uses, 0))),
    };
    if (kind === 'atk') {
        const r = POWER_RANGE[qLv];
        card.power = clamp(Math.round(num(spec.power, r[0])), r[0], r[1]);
        card.pct = Math.max(0, num(spec.pct, 1));
        card.hits = Math.max(1, Math.round(num(spec.hits, 1)));
        card.dmgType = spec.dmgType || '物理';
        card.aoe = String(spec.target || '').includes('全体');
    }
    const cr = COST_RANGE[qLv];
    const mp = Math.max(0, Math.round(num(spec.costMp, 0)));
    const sp = Math.max(0, Math.round(num(spec.costSp, 0)));
    const total = mp + sp;
    if (total > 0) {
        const k = total > cr[1] ? cr[1] / total : (total < cr[0] ? cr[0] / total : 1);
        card.cost = { mp: Math.round(mp * k), sp: Math.round(sp * k) };
    }
    const domain = String(spec.domain || '').trim();
    if (domain && DOMAIN_KINDS[domain]) {
        card.domain = { kind: domain, lv: DOMAIN_KINDS[domain], name: card.name, entries: lex.map(x => ({ id: x.id, lv: x.lv })) };
    }
    return { ok: true, card, lex, effectText, warnings: v.warnings };
}

/** 词条按对象侧分两类：获得（自身/友方）与 施加/附加（敌方）。 */
function sideOfEntry(e) { return verbOf(e) === '获得' ? 'ally' : 'enemy'; }

/**
 * 能否正好凑成 ⌈n/2⌉ 句：一行最多 2 条且必须同侧，
 * 所以两侧各为奇数条时必然多出一句（协议：句数写超会被拒）。
 */
export function packable(lex) {
    let ally = 0, enemy = 0;
    (lex || []).forEach(x => { const e = entryOf(x); if (e) { if (sideOfEntry(e) === 'ally') ally++; else enemy++; } });
    return !(ally % 2 === 1 && enemy % 2 === 1);
}

/**
 * 随机抽一组合法词条：数量 = 品质等级、等级落在区间内、同名/冲突为零，
 * 并且两侧能凑成协议规定的句数（否则重抽）。
 * @returns {Array<{id,lv}>} 抽不到返回空数组（调用方应提示换品质或手选）
 */
export function randomLex(quality, slot = 'skill', rng = Math.random) {
    const qLv = qualityLevel(quality);
    const need = lexCount(qLv);
    const pool = LEXICON.filter(e => fitsSlot(e, slot) && levelRange(e, qLv));
    for (let attempt = 0; attempt < 80; attempt++) {
        const left = pool.slice();
        const picked = [];
        while (picked.length < need && left.length) {
            const idx = Math.min(left.length - 1, Math.floor(rng() * left.length));
            const e = left.splice(idx, 1)[0];
            const range = levelRange(e, qLv);
            const lv = range[0] + Math.min(range[1] - range[0], Math.floor(rng() * (range[1] - range[0] + 1)));
            picked.push({ id: e.id, lv });
        }
        if (picked.length !== need) continue;
        if (!packable(picked)) continue;
        if (lexiconConflicts(picked).length) continue;
        return picked;
    }
    return [];
}

/**
 * 把一维词条列表切成效果行：先按对象侧分组，再每行最多 2 条。
 * 两侧各为奇数条时会比 ⌈n/2⌉ 多一句 —— 那是协议不允许的，由 validateBuild 报错。
 */
export function toLines(lex) {
    const ally = [], enemy = [];
    (lex || []).forEach(x => {
        const e = entryOf(x);
        const item = { id: x.id, lv: x.lv };
        (e && sideOfEntry(e) === 'enemy' ? enemy : ally).push(item);
    });
    const out = [];
    [enemy, ally].forEach(list => {
        for (let i = 0; i < list.length; i += 2) out.push({ lex: list.slice(i, i + 2) });
    });
    return out;
}

/** 给 UI 用的词条选项：只列当前品质下可用的，并带上等级区间。 */
export function optionsFor(quality, slot = 'skill') {
    const qLv = qualityLevel(quality);
    return LEXICON.filter(e => fitsSlot(e, slot)).map(e => {
        const range = levelRange(e, qLv);
        return {
            id: e.id, name: e.name, verb: verbOf(e),
            type: e.type, sign: e.sign, hook: e.hook,
            lvMin: e.lvMin, lvMax: e.lvMax,
            range,                       // null = 这个品质用不了
            note: e.note || '',
        };
    });
}

export default {
    QUALITIES, POWER_RANGE, COST_RANGE, ATTACH_HOOKS, PER_HIT_HOOKS,
    TARGETS, DMG_TYPES, DOMAIN_KINDS,
    qualityLevel, lexCount, lineCount, levelRange, verbOf, defaultTurns, describeValue,
    lineTarget, effectLinesOf, validateBuild, buildSkill, randomLex, toLines, optionsFor, packable,
};
